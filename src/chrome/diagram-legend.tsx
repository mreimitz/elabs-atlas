import {
  useId,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
// P4: library gap — flow does not re-export `useNodes`/`useEdges` (only
// `useNodesState`/`useEdgesState`); both are read straight from the engine, which the app
// already depends on directly (verified-apis.md → flow, "Not re-exported by flow").
import { useEdges, useNodes } from "@xyflow/react";
import {
  ChevronDown,
  ChevronUp,
  KeyRound,
  Link2,
  Table2,
  Eye,
} from "lucide-react";
import { MarkerType, Panel } from "../compat/flow";
import { ServiceLogo } from "@elabs-ai/components-icons";
import {
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Text,
  cn,
} from "@elabs-ai/components-ui";
import {
  MESSAGE_KIND_LABEL,
  buildLegendForKind,
  type LegendLane,
  type LegendMode,
  type LegendSymbol,
} from "./build-legend";
import { endMarks, marksPath, marksRing } from "../edges/erd-end-marks";
import { stepOutline, STEP_STROKE } from "../nodes/process/step-shape";
import { CROSS_DASH } from "../nodes/tree/tree-paths";
import { ArchMark } from "../nodes/arch-mark"; // DG-94 P4a
import type { MessageKind } from "../spec/dialect/types"; // DG-92 S4a2
import {
  MESSAGE_LOOK,
  arrowHead,
  polylinePath,
} from "../edges/message-edge-style";
import { MessageHeadShape } from "../edges/message-edge";
import type { DiagramKind } from "../spec/dialect/types";
import { STORY_MARKER_CLASS } from "../edges/edge-story-markers";
import type { FlowKind, FlowSecure } from "../edges/data-flow-edge-data";
import { CALM_LINE } from "../edges/calm-ink"; // DG-244
import { CLUSTER_CLASS } from "../edges/edge-label-size";
import type { NumberedLabel } from "../edges/label-budget";
import {
  KIND_GLYPH,
  KIND_LABEL,
  KIND_STROKE,
  KIND_STROKE_WIDTH,
  MARKER_TYPE,
  SECURE_GLYPH,
  SECURE_WORDS,
  resolveDash,
  resolveLineStyle,
} from "../edges/edge-style";
import { ICON_INDEX } from "../icons/register-packs";
import { OWNER_LABEL } from "../nodes/zone-node";
import {
  zoneBodyVariants,
  zoneFill,
  zoneVariants,
} from "../nodes/zone-variants";
import type { ZoneOwner } from "../nodes/zone-data";

export interface DiagramLegendProps {
  mode: LegendMode;
  interactive?: boolean;
  /** DG-91 D3: the diagram's kind; default `architecture`. */
  kind?: DiagramKind;
}

/**
 * The floating-surface look (flow's own `Legend` shape), one rung lighter since DG-20
 * (defect 12): `shadow-ring-xs` and `p-2.5`.
 */
const FLOATING_SURFACE =
  "rounded-lg bg-surface-elevated/90 p-2.5 text-meta shadow-ring-xs backdrop-blur";

/** Every fixed UI string in one place (`conventions/i18n-strings`). */
const LABELS = {
  trigger: "Legend",
  sheetDescription: "What the marks, lines and colours in this diagram mean.",
  owners: "Owners",
  edges: "Edges",
  messages: "Messages",
  providers: "Providers",
  lanes: "Lanes",
  numberedStep: "Numbered step",
  labels: "Labels",
  symbols: "Symbols",
} as const;

/**
 * `ICON_INDEX`'s label is generated from the vendor pack's own file name (`aws/aws` →
 * "Aws", `k8s/k8s` → "K8s") — right for most vendors, wrong for the two that are
 * initialisms/proper nouns the generator cannot know. `docs/findings/DG-08-legend.md`
 * records this as the index's gap, not this component's.
 */
const PROVIDER_LABEL_OVERRIDE: Record<string, string> = {
  aws: "AWS",
  k8s: "Kubernetes",
};

/**
 * The legend's one control: RS-24's labelled 32 px row, 44 px under a coarse pointer (DG-285).
 */
// DG-164 S5: the trigger is the gray plate (`secondary`), the panel's labelled header row.
const TRIGGER_CLASS =
  "focus-ring-inset flex h-8 w-full shrink-0 items-center justify-between gap-1.5 rounded-none px-2.5 py-0 text-meta font-medium [@media(pointer:coarse)]:h-11";

/** Wave-2 review M1: the user's own open/closed choice, kept for the browser session. */
const OPEN_KEY = "diagram-legend-open";
/**
 * DG-285 (RS-24 "Canvas composition"): on a phone the open legend is a bottom sheet rather than
 * rows grown over the nodes.
 */
export const LEGEND_SHEET_QUERY = "(max-width: 39.99rem)";

function subscribeSheetQuery(onChange: () => void) {
  if (typeof window === "undefined" || !window.matchMedia) return () => {};
  const query = window.matchMedia(LEGEND_SHEET_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}
function sheetQueryMatches(): boolean {
  return (
    typeof window !== "undefined" &&
    Boolean(window.matchMedia?.(LEGEND_SHEET_QUERY).matches)
  );
}

/** The user's open/closed choice this session, or `null` if they made none. */
function keptOpen(): boolean | null {
  try {
    const kept = sessionStorage.getItem(OPEN_KEY);
    if (kept !== null) return kept === "true";
  } catch {
    // Storage blocked: no kept choice.
  }
  return null;
}

function keepOpen(open: boolean) {
  try {
    sessionStorage.setItem(OPEN_KEY, String(open));
  } catch {
    // Storage blocked: the choice lasts until the legend remounts.
  }
}

function providerLabel(provider: string): string {
  const override = PROVIDER_LABEL_OVERRIDE[provider];
  if (override) return override;
  return ICON_INDEX[`${provider}/${provider}`]?.label ?? provider;
}

/**
 * A 16 px owner swatch: the zone frame (`zoneVariants`) with a top-level zone's fill rung
 * (`zoneFill`, DG-20) around a body carrying the SaaS hatch.
 */
function OwnerSwatch({ owner }: { owner: ZoneOwner }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        zoneVariants({ owner, kind: "generic", ...zoneFill(0, owner) }),
        "inline-block size-4 shrink-0",
      )}
    >
      <span
        className={cn("block h-full w-full", zoneBodyVariants({ owner }))}
      />
    </span>
  );
}

/**
 * A 28×12 edge sample: the kind's stroke + width + dash + arrowhead, exactly as `DataFlowEdge`
 * paints it, and (DG-242) the small open circle where every flow leaves. Exported for the
 * DG-242 test that holds the legend to the edge's own maps.
 */
export function EdgeKindSwatch({ kind }: { kind: FlowKind }) {
  const stroke = KIND_STROKE[kind];
  const width = KIND_STROKE_WIDTH[kind];
  const lineStyle = resolveLineStyle(kind, undefined);
  const dash = resolveDash(lineStyle, false);
  const marker = MARKER_TYPE[kind];
  return (
    <svg
      aria-hidden="true"
      className="shrink-0"
      data-slot="diagram-legend-flow-swatch"
      data-kind={kind}
      data-line-style={lineStyle}
      height={12}
      overflow="visible"
      width={28}
    >
      <line
        stroke={stroke}
        strokeDasharray={dash}
        strokeLinecap="round"
        strokeWidth={width}
        x1={5}
        x2={marker ? 20 : 26}
        y1={6}
        y2={6}
      />
      <circle
        cx={3}
        cy={6}
        data-slot="diagram-legend-source-dot"
        fill="var(--surface-elevated)"
        r={2.5}
        stroke={stroke}
        strokeWidth={width}
      />
      {marker === MarkerType.ArrowClosed ? (
        <path d="M 19 2 L 26 6 L 19 10 Z" fill={stroke} />
      ) : marker === MarkerType.Arrow ? (
        <path
          d="M 19 2 L 26 6 L 19 10"
          fill="none"
          stroke={stroke}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={width}
        />
      ) : null}
    </svg>
  );
}

/**
 * DG-92 S4a2 - a 28x14 message sample drawn from the renderer's own look table: the same dash,
 * the same head shape (filled polygon or open V), and for a self message the loop.
 */
function MessageKindSwatch({ kind }: { kind: MessageKind }) {
  const look = MESSAGE_LOOK[kind];
  // DG-242 with DG-244 (owner decision 2026-10-25): the other kinds' lines are one calm gray.
  const stroke = CALM_LINE;
  const width = KIND_STROKE_WIDTH.data;
  const points =
    kind === "self"
      ? [
          { x: 2, y: 2 },
          { x: 15, y: 2 },
          { x: 15, y: 12 },
          { x: 4, y: 12 },
        ]
      : [
          { x: 2, y: 7 },
          { x: 24, y: 7 },
        ];
  const head = arrowHead(points, 7, 3.5);
  return (
    <svg
      aria-hidden="true"
      className="shrink-0"
      data-slot="diagram-legend-message-swatch"
      data-kind={kind}
      data-head={look.head}
      data-line-style={look.dash ? "dashed" : "solid"}
      data-self-loop={kind === "self" ? "" : undefined}
      height={14}
      overflow="visible"
      width={28}
    >
      <path
        d={polylinePath(points)}
        fill="none"
        stroke={stroke}
        strokeDasharray={look.dash}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={width}
      />
      {head ? (
        <MessageHeadShape
          head={head}
          look={look.head}
          stroke={stroke}
          width={width}
        />
      ) : null}
    </svg>
  );
}

function MessageKindsSection({ kinds }: { kinds: MessageKind[] }) {
  const headingId = useId();
  return (
    <div data-slot="diagram-legend-messages">
      <Text as="div" id={headingId} tone="muted" variant="eyebrow">
        {LABELS.messages}
      </Text>
      <ul aria-labelledby={headingId} className="mt-1 flex flex-col gap-0.5">
        {kinds.map((kind) => (
          <li
            key={kind}
            data-kind={kind}
            className="flex items-center gap-2 text-muted-foreground"
          >
            <MessageKindSwatch kind={kind} />
            <span>{MESSAGE_KIND_LABEL[kind]}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * DG-94 P4a - the lanes of a process, in lane order: the icon and title each lane header shows.
 * Lane names identify responsibilities; no color key is implied for uncolored lanes.
 */
function LanesSection({ lanes }: { lanes: LegendLane[] }) {
  const headingId = useId();
  return (
    <div data-slot="diagram-legend-lanes">
      <Text as="div" id={headingId} tone="muted" variant="eyebrow">
        {LABELS.lanes}
      </Text>
      <ul aria-labelledby={headingId} className="mt-1 flex flex-col gap-0.5">
        {lanes.map((lane) => (
          <li
            key={lane.id}
            data-lane={lane.id}
            className="flex items-center gap-2 text-muted-foreground"
          >
            {lane.icon ? (
              <span
                aria-hidden="true"
                className="flex size-4 shrink-0 items-center justify-center text-foreground"
              >
                <ArchMark icon={lane.icon} size={16} />
              </span>
            ) : null}
            <span>{lane.title}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Samples follow the drawing's line conventions; colour is never the only key. */
function SymbolSwatch({ symbol }: { symbol: LegendSymbol }) {
  if (
    symbol.shape === "pk" ||
    symbol.shape === "fk" ||
    symbol.shape === "table" ||
    symbol.shape === "view"
  ) {
    const Icon =
      symbol.shape === "pk"
        ? KeyRound
        : symbol.shape === "fk"
          ? Link2
          : symbol.shape === "view"
            ? Eye
            : Table2;
    // DG-242 with DG-244 (owner decision 2026-10-25): key icons are told apart by shape, not hue.
    return (
      <span
        aria-hidden="true"
        className="flex w-7 shrink-0 justify-center text-muted-foreground"
      >
        <Icon size={14} />
      </span>
    );
  }
  if (symbol.shape === "artifact" || symbol.shape === "replicas") {
    // DG-236: the node's chip (name bar left, version bar right) and badge, in miniature.
    return (
      <svg
        aria-hidden="true"
        className="shrink-0 text-muted-foreground"
        width={28}
        height={16}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.25}
      >
        {symbol.shape === "artifact" ? (
          <>
            <rect x={2} y={3} width={24} height={10} rx={2} />
            <path d="M6 8H13M19 8H22" />
          </>
        ) : (
          <>
            <rect x={5} y={3} width={18} height={10} rx={5} />
            <path d="M10.5 6.5L13 9.5M13 6.5L10.5 9.5M16 9.5V6.5" />
          </>
        )}
      </svg>
    );
  }
  if (symbol.shape === "step" && symbol.stepType) {
    const outline = stepOutline(symbol.stepType, 80, 44);
    return (
      <svg
        aria-hidden="true"
        className="shrink-0 text-muted-foreground"
        width={28}
        height={16}
        viewBox="0 0 80 44"
        fill="none"
        stroke="currentColor"
        strokeWidth={STEP_STROKE[symbol.stepType] * 2}
      >
        {outline.kind === "path" ? (
          <path d={outline.d} />
        ) : (
          <ellipse
            cx={outline.cx}
            cy={outline.cy}
            rx={outline.rx}
            ry={outline.ry}
          />
        )}
        {symbol.stepType === "event" ? (
          <ellipse cx={40} cy={22} rx={28} ry={12} />
        ) : null}
        {symbol.stepType === "subprocess" ? (
          <path d="M34 27H46V39H34ZM36 33H44M40 29V37" />
        ) : null}
      </svg>
    );
  }
  if (symbol.shape === "cardinality" && symbol.cardinality) {
    const marks = endMarks({ x: 2, y: 8 }, "right", symbol.cardinality, 0.8);
    const ring = marksRing(marks);
    return (
      <svg
        aria-hidden="true"
        className="shrink-0"
        width={28}
        height={16}
        fill="none"
        stroke={CALM_LINE}
        strokeWidth={1.5}
      >
        <path d="M2 8H28" />
        <path d={marksPath(marks)} />
        {ring ? <circle {...ring} fill="var(--surface-elevated)" /> : null}
      </svg>
    );
  }
  const line = [
    "hierarchy",
    "cross",
    "arrow",
    "association",
    "identifying",
  ].includes(symbol.shape);
  const arrow = symbol.shape === "cross" || symbol.shape === "arrow";
  // DG-242 with DG-244 (owner decision 2026-10-25): every symbol line is the one calm gray; the
  // tree's cross link is told apart by its dash and head, not by blue.
  return (
    <svg
      aria-hidden="true"
      className="shrink-0"
      width={28}
      height={16}
      fill="none"
      stroke={CALM_LINE}
      strokeWidth={symbol.shape === "identifying" ? 2.5 : 1.25}
    >
      {line ? (
        <>
          <path
            d="M2 8H25"
            strokeDasharray={
              symbol.shape === "cross"
                ? CROSS_DASH
                : symbol.shape === "association"
                  ? "5 4"
                  : undefined
            }
          />
          {arrow ? <path d="M20 4L26 8L20 12Z" fill="currentColor" /> : null}
        </>
      ) : symbol.shape === "branch" ? (
        <>
          <circle cx={14} cy={8} r={7} />
          <path d="M10 8H18M14 4V12" />
        </>
      ) : (
        <>
          <rect
            x={3}
            y={2}
            width={22}
            height={12}
            rx={symbol.shape === "group" ? 1 : 0}
          />
          {symbol.shape === "group" ? <path d="M3 6H25" /> : null}
        </>
      )}
    </svg>
  );
}

/** First under the panel's "Legend" header, so it needs no heading of its own (owner, 2026-10-11). */
function SymbolsSection({ symbols }: { symbols: LegendSymbol[] }) {
  return (
    <div data-slot="diagram-legend-symbols">
      <ul aria-label={LABELS.symbols} className="flex flex-col gap-1">
        {symbols.map((symbol) => (
          <li
            key={symbol.id}
            data-symbol={symbol.id}
            className="flex items-center gap-2 text-muted-foreground"
          >
            <SymbolSwatch symbol={symbol} />
            <span>{symbol.label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function OwnersSection({ owners }: { owners: ZoneOwner[] }) {
  const headingId = useId();
  return (
    <div data-slot="diagram-legend-owners">
      <Text as="div" id={headingId} tone="muted" variant="eyebrow">
        {LABELS.owners}
      </Text>
      <ul aria-labelledby={headingId} className="mt-1 flex flex-col gap-0.5">
        {owners.map((owner) => (
          <li
            key={owner}
            className="flex items-center gap-2 text-muted-foreground"
          >
            <OwnerSwatch owner={owner} />
            {OWNER_LABEL[owner]}
          </li>
        ))}
      </ul>
    </div>
  );
}

function EdgesSection({
  edgeKinds,
  secure,
  hasSteps,
}: {
  edgeKinds: FlowKind[];
  secure: Exclude<FlowSecure, "none">[];
  hasSteps: boolean;
}) {
  const headingId = useId();
  return (
    <div data-slot="diagram-legend-edges">
      <Text as="div" id={headingId} tone="muted" variant="eyebrow">
        {LABELS.edges}
      </Text>
      <ul aria-labelledby={headingId} className="mt-1 flex flex-col gap-0.5">
        {edgeKinds.map((kind) => {
          const KindGlyph = KIND_GLYPH[kind];
          return (
            <li
              key={kind}
              className="flex items-center gap-2 text-muted-foreground"
            >
              <EdgeKindSwatch kind={kind} />
              {KindGlyph ? (
                <KindGlyph aria-hidden="true" className="shrink-0" size={12} />
              ) : null}
              <span>{KIND_LABEL[kind]}</span>
            </li>
          );
        })}
        {secure.map((value) => {
          const SecureGlyph = SECURE_GLYPH[value];
          return (
            <li
              key={value}
              className="flex items-center gap-2 text-muted-foreground"
            >
              <SecureGlyph aria-hidden="true" className="shrink-0" size={12} />
              <span>{SECURE_WORDS[value]}</span>
            </li>
          );
        })}
        {hasSteps ? (
          <li className="flex items-center gap-2 text-muted-foreground">
            <span className={STORY_MARKER_CLASS}>1</span>
            <span>{LABELS.numberedStep}</span>
          </li>
        ) : null}
      </ul>
    </div>
  );
}

/** DG-119 B: the text of each numbered label, by its circled index (as drawn on the line). */
function LabelsSection({ labels }: { labels: NumberedLabel[] }) {
  const headingId = useId();
  return (
    <div data-slot="diagram-legend-labels">
      <Text as="div" id={headingId} tone="muted" variant="eyebrow">
        {LABELS.labels}
      </Text>
      <ol aria-labelledby={headingId} className="mt-1 flex flex-col gap-0.5">
        {labels.map(({ index, label }) => (
          <li
            key={index}
            className="flex items-start gap-2 text-foreground"
            data-label-index={index}
          >
            <span aria-hidden="true" className={CLUSTER_CLASS.index}>
              {index}
            </span>
            <span className="sr-only">{index}. </span>
            <span className="min-w-0 break-words">{label}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function ProvidersSection({ providers }: { providers: string[] }) {
  const headingId = useId();
  return (
    <div data-slot="diagram-legend-providers">
      <Text as="div" id={headingId} tone="muted" variant="eyebrow">
        {LABELS.providers}
      </Text>
      <ul aria-labelledby={headingId} className="mt-1 flex flex-col gap-0.5">
        {providers.map((provider) => (
          <li
            key={provider}
            className="flex items-center gap-2 text-muted-foreground"
          >
            <ServiceLogo
              decorative
              name={`${provider}/${provider}`}
              size={16}
            />
            <span>{providerLabel(provider)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The title block's width while its documentation is open, so the legend under it lines up
 * with it (owner, 2026-10-11); `undefined` otherwise. Read from the DOM: the two are sibling
 * panels of one canvas.
 */
function useReadingWidth(panel: HTMLElement | null): number | undefined {
  const [width, setWidth] = useState<number>();
  useLayoutEffect(() => {
    const chrome = panel?.closest<HTMLElement>(".react-flow");
    if (!chrome) return;
    let title: HTMLElement | null = null;
    const measure = () => {
      const next = chrome.querySelector<HTMLElement>(
        '[data-slot="diagram-title"]',
      );
      if (next !== title) {
        if (title) resize.unobserve(title);
        title = next;
        if (title) resize.observe(title);
      }
      setWidth(
        title?.dataset.mode === "documentation"
          ? Math.round(title.getBoundingClientRect().width)
          : undefined,
      );
    };
    const resize = new ResizeObserver(measure);
    const mutation = new MutationObserver(measure);
    mutation.observe(chrome, {
      childList: true,
      subtree: true,
      attributeFilter: ["data-mode"],
    });
    measure();
    return () => {
      resize.disconnect();
      mutation.disconnect();
    };
  }, [panel]);
  return width;
}

/**
 * DG-08 — the spec-driven legend: owners (DG-06's `zoneVariants`), providers
 * (`ServiceLogo`/`ICON_INDEX`) and edge kinds (DG-07's `edge-style.ts`), read live off the
 * canvas via `buildLegend`. D9: a React Flow `Panel`, not app chrome, so it is inside the
 * exported picture.
 *
 * One panel (owner, 2026-10-11): its "Legend" header row is the toggle, and opening it grows
 * the same panel upward; while the title block reads documentation, it takes that width.
 *
 * **Verified limitation** (`docs/verified-apis.md` → flow, `docs/findings/DG-08-legend.md`):
 * flow's own `Legend` only draws a colour dot per item (`items: {label,color}[]`); owners
 * are told apart by border STYLE and edge kinds by marker/dash, which a colour swatch
 * cannot show, so this component builds its rows from `ui` parts instead of `Legend`.
 */
export function DiagramLegend({
  mode,
  interactive = true,
  kind = "architecture",
}: DiagramLegendProps) {
  const nodes = useNodes();
  const edges = useEdges();
  // Every example load remounts the canvas and this legend; the session keeps the choice.
  const [choice, setChoice] = useState(keptOpen);
  const sheet = useSyncExternalStore(
    subscribeSheetQuery,
    sheetQueryMatches,
    () => false,
  );
  const [sheetOpen, setSheetOpen] = useState(false);
  const [panel, setPanel] = useState<HTMLDivElement | null>(null);
  const readingWidth = useReadingWidth(interactive ? panel : null);
  const onOpenChange = (next: boolean) => {
    setChoice(next);
    keepOpen(next);
  };
  const spec = useMemo(
    () => buildLegendForKind(kind, nodes, edges, mode),
    [kind, nodes, edges, mode],
  );

  if (!spec) return null;
  const hasOwners = spec.owners.length > 0;
  const hasProviders = spec.providers.length > 0;
  const hasEdges =
    spec.edgeKinds.length > 0 || spec.secure.length > 0 || spec.hasSteps;
  const messageKinds = spec.messageKinds ?? [];
  const hasMessages = messageKinds.length > 0;
  const lanes = spec.lanes ?? []; // DG-94 P4a
  const hasLanes = lanes.length > 0;
  const symbols = spec.symbols ?? [];
  const hasSymbols = symbols.length > 0;
  const numbered = spec.labels ?? []; // DG-119 B
  const hasLabels = numbered.length > 0;
  if (
    !hasOwners &&
    !hasEdges &&
    !hasProviders &&
    !hasMessages &&
    !hasLanes &&
    !hasSymbols &&
    !hasLabels
  )
    return null;
  // DG-285 (RS-24 "Canvas composition"): closed until the person opens it; the session's own
  // choice wins. On a phone it never grows over the nodes: it opens as a sheet, and a kept
  // choice never opens a sheet by itself. Derived, no effect.
  const open = !sheet && (choice ?? false);
  const sections = (
    <>
      {hasSymbols ? <SymbolsSection symbols={symbols} /> : null}
      {hasOwners ? <OwnersSection owners={spec.owners} /> : null}
      {hasEdges ? (
        <EdgesSection
          edgeKinds={spec.edgeKinds}
          hasSteps={spec.hasSteps}
          secure={spec.secure}
        />
      ) : null}
      {hasLabels ? <LabelsSection labels={numbered} /> : null}
      {hasMessages ? <MessageKindsSection kinds={messageKinds} /> : null}
      {hasLanes ? <LanesSection lanes={lanes} /> : null}
      {hasProviders ? <ProvidersSection providers={spec.providers} /> : null}
    </>
  );

  if (!interactive)
    return (
      <Panel
        data-slot="diagram-legend"
        position="bottom-left"
        className={FLOATING_SURFACE}
      >
        <Text variant="meta" className="font-medium">
          {LABELS.trigger}
        </Text>
        <div className="mt-2 flex flex-col gap-3">{sections}</div>
      </Panel>
    );
  return (
    <Panel
      ref={setPanel}
      data-slot="diagram-legend"
      data-open={open || undefined}
      data-reading-width={readingWidth || undefined}
      position="bottom-left"
      // Story playback sets the lift when an open or widened legend would leave it too
      // little room: the panel then sits a row higher and playback keeps the whole row.
      style={{
        bottom: "var(--story-legend-lift, 0px)",
        width: readingWidth || undefined,
      }}
      // Never wider than the row beside the navigation corner (96px, 150px wide).
      className={cn(
        "pointer-events-none flex flex-col",
        readingWidth
          ? "max-w-[calc(100%-134px)] @3xl:max-w-[calc(100%-188px)]"
          : open
            ? "w-max min-w-52 max-w-[min(320px,calc(100%-134px))]"
            : "w-[84px]",
      )}
    >
      <Collapsible
        className="pointer-events-auto flex min-h-0 flex-col overflow-hidden rounded-lg bg-surface-elevated/90 text-meta shadow-ring-xs backdrop-blur"
        open={open}
        onOpenChange={onOpenChange}
      >
        {sheet ? (
          <Button
            aria-expanded={sheetOpen}
            aria-haspopup="dialog"
            className={TRIGGER_CLASS}
            data-slot="diagram-legend-trigger"
            size="sm"
            variant="secondary"
            onClick={() => setSheetOpen(true)}
          >
            {LABELS.trigger}
            <span data-diagram-export="exclude" className="flex">
              <ChevronUp aria-hidden="true" size={14} />
            </span>
          </Button>
        ) : (
          <CollapsibleTrigger asChild>
            <Button
              className={TRIGGER_CLASS}
              data-slot="diagram-legend-trigger"
              size="sm"
              variant="secondary"
            >
              {LABELS.trigger}
              {/* The panel grows upward: up opens it, down folds it back to this row. */}
              <span data-diagram-export="exclude" className="flex">
                {open ? (
                  <ChevronDown aria-hidden="true" size={14} />
                ) : (
                  <ChevronUp aria-hidden="true" size={14} />
                )}
              </span>
            </Button>
          </CollapsibleTrigger>
        )}
        <CollapsibleContent
          data-slot="diagram-legend-content"
          className="flex max-h-[min(60vh,420px)] flex-col gap-3 overflow-y-auto px-2.5 pb-2.5"
        >
          {sections}
        </CollapsibleContent>
      </Collapsible>
      {sheet ? (
        <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
          <SheetContent
            side="bottom"
            data-slot="diagram-legend-sheet"
            className="max-h-[70dvh] gap-3 overflow-y-auto bg-surface-elevated p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-meta"
          >
            <SheetHeader className="p-0">
              <SheetTitle>{LABELS.trigger}</SheetTitle>
              <SheetDescription className="sr-only">
                {LABELS.sheetDescription}
              </SheetDescription>
            </SheetHeader>
            <div className="flex flex-col gap-3">{sections}</div>
          </SheetContent>
        </Sheet>
      ) : null}
    </Panel>
  );
}
