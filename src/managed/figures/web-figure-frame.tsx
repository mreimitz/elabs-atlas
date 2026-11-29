/**
 * DG-374 (RS-33 contract 2, sections 2, 3 and 5): the figure frame of the Web presentation. Only
 * a figure standing in a Web block (`useWebBlock`, never on paper) draws it; everywhere else the
 * figure keeps today's drawing.
 *
 * - The frame: a 1 px border, a 10 px radius, the muted surface, 28 px of padding (18 in the
 *   lane), the picture centred. `frame=card` is this frame.
 * - The size: a figure the author did not size (`width`, `align`, `crop`) takes the size class its
 *   natural size earns on the frame of the pane it is in (`sizeFigure`) and reports it to its
 *   block (`data-size`); never drawn above natural size nor above the height cap.
 * - The reserved box: until it is drawn the frame keeps the box `reserveFigure` gives, from the
 *   size this request was last drawn at (`figure-size-memory.ts`) or the directive's default
 *   ratio, so a repeat visit does not grow the page after its first paint.
 * - The caption line under the frame ("Figure N · caption"), the provenance line (kind,
 *   publication number, "changed since approval", "Open in Atlas"), the status badge in the
 *   frame's top start corner (draft, withdrawn) and the controls, visible at rest.
 */
import {
  useEffect,
  useLayoutEffect,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import { LayoutGrid, Maximize2, Network } from "lucide-react";
import {
  Badge,
  IconButton,
  Text,
  ToggleGroup,
  ToggleGroupItem,
  TooltipProvider,
  cn,
} from "@elabs-ai/components-ui";
import { WithTooltip } from "../../shell/with-tooltip";
import { SurfaceLink } from "../../interaction/surface-link";
import {
  reserveFigure,
  sizeFigure,
  DEFAULT_RATIO,
  type FigureDirective,
  type FigureSize,
  type FigureTrack,
  type ReservedFigure,
  type SizedFigure,
} from "../document-web/figure-rules";
import {
  rememberFigureSize,
  rememberedFigureSize,
} from "../document-web/figure-size-memory";
import { resolveFrame } from "../document-web/reader-frame";
import { useWebBlock } from "../document-web/web-block-context";
import { DOCUMENT_EMBED_LABELS, FIGURE_LABELS } from "./embed-placeholder";
import type { EmbedEntry } from "../document-embeds";
import type { DiagramFrame } from "./diagram-frame";
import { FIGURE_LIGHTBOX_LABELS, type WebFigure } from "./figure-lightbox";

export const WEB_FIGURE_LABELS = {
  draft: "Draft, only you see this",
  withdrawn: "Withdrawn",
  publication: (n: number | string) => `Publication ${n}`,
  separator: " · ",
  lens: "Lens",
  technical: "Technical view",
  visual: "Visual view",
} as const;

/** A figure's controls at rest: reduced contrast, full on hover or focus, never printed. */
const AT_REST =
  "rounded-lg border border-border bg-background opacity-70 transition-opacity duration-fast motion-reduce:transition-none group-hover/figure:opacity-100 focus-within:opacity-100 print:hidden";

/** The pane a figure is drawn in: the Web presentation's container (`atlas-web`). */
const PANE = '[data-slot="markdown-preview"][data-presentation="web"]';

interface Measure {
  pane: number;
  viewport: number;
  /** The figure stands in a lane group's stack: the only place the lane is drawn. */
  stacked: boolean;
}

/** The pane's width and the viewport's height, read before paint and on every resize. */
function useMeasure(
  ref: RefObject<Element | null>,
  enabled: boolean,
): Measure | null {
  const [measure, setMeasure] = useState<Measure | null>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    const pane = enabled ? element?.closest(PANE) : null;
    if (!element || !pane) return;
    const read = () => {
      const next = {
        pane: pane.clientWidth,
        viewport: window.innerHeight,
        stacked: element.closest("[data-web-lane-stack]") !== null,
      };
      setMeasure((now) =>
        now &&
        now.pane === next.pane &&
        now.viewport === next.viewport &&
        now.stacked === next.stacked
          ? now
          : next,
      );
    };
    read();
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    observer?.observe(pane);
    window.addEventListener("resize", read);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", read);
    };
  }, [ref, enabled]);
  return measure;
}

export interface FigureBox {
  /** The track the figure's size earns; null until the pane is measured or when author-sized. */
  track: FigureTrack | null;
  /** The drawn size, once the natural size is known. */
  sized: SizedFigure | null;
  /** The box kept until then. */
  reserved: ReservedFigure | null;
  /** The width of the track it takes (the text, wide or lane width); null until measured. */
  room: number | null;
}

/**
 * The size class and box of a Web figure. `natural`: its natural size once drawn. `sizeKey`: the
 * memory key of its request (`figureSizeKey`). `own`: the author did not size it.
 */
export function useFigureBox(
  ref: RefObject<Element | null>,
  {
    directive,
    natural,
    sizeKey,
    own,
    pending = true,
    report: reports = true,
    known: given,
  }: {
    directive: FigureDirective;
    natural: FigureSize | null;
    sizeKey: string | null;
    /**
     * The size to reserve when the caller knows it better than the memory under `sizeKey` (a
     * story chapter's remembered box); undefined: the remembered size of `sizeKey`.
     */
    known?: FigureSize | null;
    own: boolean;
    /** Not drawn yet: the reserved box holds its place (false once drawn without a size). */
    pending?: boolean;
    /**
     * Whether this figure reports its size class to its block (default true). A figure that
     * draws several pictures in one block (a story chapter) reports through its first one only.
     */
    report?: boolean;
  },
): FigureBox {
  const web = useWebBlock();
  const measure = useMeasure(ref, web !== null && own);
  const frame = measure
    ? {
        ...resolveFrame(measure.pane),
        ...(measure.stacked ? {} : { lane: false }),
      }
    : null;
  const sized =
    frame && natural?.width && natural.height
      ? sizeFigure(natural, frame, measure!.viewport)
      : null;
  const reserved =
    frame && !sized && pending
      ? reserveFigure(
          {
            directive,
            known: given !== undefined ? given : rememberedFigureSize(sizeKey),
          },
          frame,
          measure!.viewport,
        )
      : null;
  const track = sized?.track ?? reserved?.track ?? null;
  const report = web?.size;
  useLayoutEffect(() => {
    if (own && reports) report?.(track);
  }, [report, track, own, reports]);
  const naturalWidth = natural?.width;
  const naturalHeight = natural?.height;
  useEffect(() => {
    if (own && naturalWidth && naturalHeight)
      rememberFigureSize(sizeKey, {
        width: naturalWidth,
        height: naturalHeight,
      });
  }, [own, sizeKey, naturalWidth, naturalHeight]);
  const room =
    frame && track
      ? track === "wide"
        ? frame.wide
        : track === "margin"
          ? frame.laneWidth
          : frame.text
      : null;
  return {
    track: own ? track : null,
    sized,
    reserved,
    room: own ? room : null,
  };
}

/** The picture's own box in the frame: its drawn width, centred, never wider than the frame. */
export function pictureBox(box: FigureBox): CSSProperties | undefined {
  return box.sized
    ? { width: `${box.sized.drawnWidth}px`, maxWidth: "100%", height: "auto" }
    : undefined;
}

/** The box a figure keeps before it is drawn: the reserved size, else its default ratio. */
export function reservedBox(
  box: FigureBox,
  directive: FigureDirective,
): CSSProperties {
  const ratio = box.reserved
    ? `${box.reserved.width} / ${box.reserved.height}`
    : `${DEFAULT_RATIO[directive]}`;
  return {
    width: box.reserved ? `${box.reserved.width}px` : "100%",
    maxWidth: "100%",
    aspectRatio: ratio,
  };
}

/** The badge a draft or withdrawn part shows on its frame (never on paper: the caller asks). */
export function figureStatus(
  entry: EmbedEntry | null | undefined,
): string | null {
  if (entry?.state === "draft") return WEB_FIGURE_LABELS.draft;
  if (entry?.state === "withdrawn") return WEB_FIGURE_LABELS.withdrawn;
  return null;
}

/**
 * The frame. `controls`: the expand control (and a lens switch), in the top end corner, visible
 * at rest; `status`: the badge in the top start corner. `rootProps` make the frame the lightbox's
 * figure (`figureRootProps`). The contract's 10 px corner and 18 px lane padding are drawn from the
 * theme's scales: `rounded-xl` (`--radius` + 4px, 8px at decoration 0, squaring up with the dial)
 * and `p-4.5` (18px at comfortable density, scaling with it).
 */
export function WebFigureFrame({
  track,
  frame = "card",
  status,
  controls,
  rootProps,
  className,
  children,
}: {
  track: FigureTrack | null;
  /**
   * DG-467: the frame a diagram embed chose (`diagram-frame.ts`). `card`, the default: the frame
   * above. `plain`: the hairline border and radius with the padding, no fill. `none`: no padding,
   * fill or border; the picture stands in the column and the badge and controls lie over it.
   */
  frame?: DiagramFrame;
  status?: string | null;
  controls?: ReactNode;
  rootProps?: Record<string, unknown>;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      data-slot="web-figure-frame"
      data-track={track ?? undefined}
      data-figure-frame={frame}
      {...rootProps}
      className={cn(
        "group/figure relative flex min-w-0 items-center justify-center",
        frame === "card" && "rounded-xl border border-border bg-muted",
        frame === "plain" && "rounded-xl border border-border",
        frame !== "none" && (track === "margin" ? "p-4.5" : "p-7"),
        className,
      )}
    >
      {status ? (
        <Badge
          data-slot="web-figure-status"
          variant="outline"
          className="absolute start-2 top-2 z-[5] bg-background"
        >
          {status}
        </Badge>
      ) : null}
      {controls}
      {children}
    </div>
  );
}

/**
 * The expand control of a Web figure: in the frame's top end corner, visible at rest at reduced
 * contrast, full on hover or focus; never printed. (A product page's figures keep the faint
 * corner control, `FigureExpandControl`.)
 */
export function WebFigureExpand({
  figure,
  placed = true,
}: {
  figure: WebFigure | null | undefined;
  /** In the frame's top end corner on its own (false: inside `WebFigureControls`). */
  placed?: boolean;
}) {
  if (!figure) return null;
  return (
    <div
      data-slot="figure-expand"
      data-at-rest=""
      className={cn(placed && "absolute end-2 top-2 z-[5]", AT_REST)}
    >
      <IconButton
        variant="ghost"
        size="icon-sm"
        icon={<Maximize2 aria-hidden="true" />}
        label={FIGURE_LIGHTBOX_LABELS.expand}
        className="pointer-coarse:size-11"
        onClick={(event) => {
          event.stopPropagation();
          figure.open();
        }}
      />
    </div>
  );
}

/** Several controls in the frame's top end corner, side by side. */
export function WebFigureControls({ children }: { children: ReactNode }) {
  return (
    <div
      data-slot="web-figure-controls"
      className="absolute end-2 top-2 z-[5] flex items-start gap-1"
    >
      {children}
    </div>
  );
}

export type WebFigureLensValue = "technical" | "visual";

/**
 * The lens switch of a Web figure (Technical | Visual), the toolbar's segmented control: it
 * changes the lens this figure is drawn in, in this reader and for this visit only; the
 * document's text is never touched. Visible at rest at reduced contrast, never printed.
 */
export function WebFigureLens({
  lens,
  onLens,
}: {
  lens: WebFigureLensValue;
  onLens: (lens: WebFigureLensValue) => void;
}) {
  const L = WEB_FIGURE_LABELS;
  const items = [
    { value: "technical", label: L.technical, Icon: Network },
    { value: "visual", label: L.visual, Icon: LayoutGrid },
  ] as const;
  return (
    <div
      data-slot="figure-lens"
      data-at-rest=""
      className={AT_REST}
      // A choice here is not a click on the picture (which opens the lightbox).
      onClick={(event) => event.stopPropagation()}
    >
      <TooltipProvider>
        <ToggleGroup
          type="single"
          variant="segmented"
          size="sm"
          aria-label={L.lens}
          value={lens}
          onValueChange={(value) => {
            if (value) onLens(value as WebFigureLensValue);
          }}
        >
          {items.map(({ value, label, Icon }) => (
            <WithTooltip key={value} label={label} side="top">
              <ToggleGroupItem
                value={value}
                data-lens={value}
                className="pointer-coarse:size-11"
              >
                <Icon aria-hidden="true" />
              </ToggleGroupItem>
            </WithTooltip>
          ))}
        </ToggleGroup>
      </TooltipProvider>
    </div>
  );
}

/** The line under the frame: "Figure N · caption". */
export function WebFigureCaption({
  id,
  label,
  children,
}: {
  id?: string;
  label: string | null;
  children?: ReactNode;
}) {
  const text = children ?? null;
  if (!label && !text) return null;
  return (
    <figcaption
      id={id}
      data-slot="web-figure-caption"
      className="m-0 min-w-0 text-[14px]/[20px] text-foreground"
    >
      {label ? (
        <span data-slot="web-figure-number" className="font-medium">
          {label}
        </span>
      ) : null}
      {label && text ? WEB_FIGURE_LABELS.separator : null}
      {text}
    </figcaption>
  );
}

/** The kind a figure names: its part's kind, else the directive's name. */
export function figureKind(entry: EmbedEntry): string {
  const L = DOCUMENT_EMBED_LABELS;
  return entry.target
    ? (L.kinds[entry.target.kind as keyof typeof L.kinds] ??
        L.names[entry.directive])
    : L.names[entry.directive];
}

/** The provenance line: the part's kind, its publication, a change since approval, its page. */
export function WebFigureProvenance({
  entry,
  href,
  describedBy,
}: {
  entry: EmbedEntry;
  href: string | null;
  describedBy?: string;
}) {
  const L = DOCUMENT_EMBED_LABELS;
  const kind = figureKind(entry);
  const publication = entry.target?.publicationNumber;
  const parts: ReactNode[] = [
    <span key="kind">{kind}</span>,
    publication !== undefined && publication !== null ? (
      <span key="publication">
        {WEB_FIGURE_LABELS.publication(publication)}
      </span>
    ) : null,
    entry.target?.changedSinceApproval ? (
      <span key="changed" data-slot="web-figure-changed">
        {L.changedSinceApproval}
      </span>
    ) : null,
    href ? (
      <SurfaceLink key="open" href={href} aria-describedby={describedBy}>
        {FIGURE_LABELS.openInAtlas}
      </SurfaceLink>
    ) : null,
  ].filter(Boolean);
  return (
    <Text
      as="div"
      data-slot="web-figure-provenance"
      className="flex min-w-0 flex-wrap items-baseline gap-x-1 text-caption text-muted-foreground"
    >
      {parts.flatMap((part, k) =>
        k === 0
          ? [part]
          : [
              <span key={`s${k}`} aria-hidden="true">
                {WEB_FIGURE_LABELS.separator}
              </span>,
              part,
            ],
      )}
    </Text>
  );
}

/** What a figure shows in its reserved box until it is drawn: the part's title and kind. */
export function WebFigurePlaceholder({
  style,
  title,
  kind,
  busy,
}: {
  style: CSSProperties;
  title?: string;
  kind?: string;
  busy: boolean;
}) {
  return (
    <div
      data-slot="web-figure-placeholder"
      aria-busy={busy || undefined}
      className="flex flex-col items-center justify-center gap-1 text-center"
      style={style}
    >
      {title ? (
        <Text as="span" className="font-medium break-words">
          {title}
        </Text>
      ) : null}
      {kind ? (
        <Text as="span" className="text-caption text-muted-foreground">
          {kind}
        </Text>
      ) : null}
    </div>
  );
}
