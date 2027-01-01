/**
 * DG-322: the story design editor (concept §5.1). The master's fixed zones and each layout's
 * regions are boxes on the 1920 × 1080 canvas: drag to move, the corner to resize, snapping to
 * the canvas and the other boxes (`snapBox`, the slide editor's rule). Keyboard (§6): arrows move
 * 1 px, Shift 10, Alt with arrows resizes, Escape cancels a drag (or, at rest, clears the
 * selection and keeps focus on the part). "Duplicate layout" adds `<name>-copy` after the
 * original. A Source split shows the YAML and reads edits back.
 *
 * Undo (§6, `useUndoHistory`): a drag, a geometry field, Duplicate layout and Add a layout are
 * one step each; a run of arrow nudges on one part is one step until focus leaves the part or
 * the keys pause for `undoPause()`; source edits group the same way. Undo puts back the layout
 * and the part that were selected.
 */
import { CodeEditor } from "@elabs-ai/components-editor";
import { InspectorPanel } from "@elabs-ai/components-flow";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Input,
  Kbd,
  Label,
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
  Skeleton,
  StatePanel,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Toggle,
  cn,
} from "@elabs-ai/components-ui";
import {
  CircleCheck,
  Code2,
  Copy,
  FileCode2,
  GitCompare,
  ImageIcon,
  Info,
  LayoutTemplate,
  Plus,
  RotateCcw,
  TriangleAlert,
} from "lucide-react";
import {
  createContext,
  createElement,
  useContext,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type Ref,
} from "react";
import {
  designLogoSrc,
  designSrc,
} from "../../server/managed/design-files.mjs";
import {
  storyStage,
  type StageBackground,
  type StageTransition,
} from "../spec/story-stage.mjs";
import {
  setStageBackground,
  setStageTransition,
} from "../spec/story-stage-edit.mjs";
import {
  StoryPresentationSettings,
  type PresentationMotion,
} from "./story-presentation-settings";
import type { NavMeaning } from "../story-player/stage/transition-resolve";
import { meaningSplice } from "./transition-model";
import { DesignWaitingScreen } from "./story-waiting-screen";
import {
  setWaitingScreen,
  removeWaitingScreen,
} from "../spec/story-waiting-screen-edit.mjs";
import {
  ARTWORK_PLACEMENT,
  COVER_GROUND,
} from "../../server/managed/story-look.mjs";
import {
  duplicateLayout as spliceDuplicateLayout,
  rectPath,
  removeEntry,
  resetStoryToken,
  setRect,
  setStoryFont,
  setStoryToken,
  type RectTarget,
  type SpliceReason,
  type SpliceResult,
  type StoryFontKey,
} from "../spec/design-splice.mjs";
import { popTopLayer } from "../shell/layer-stack";
import { WithTooltip } from "../shell/with-tooltip";
import { RectLayer, type LayerRect } from "../story-editor/rect-layer";
import { HEX_EXAMPLE, ROLES, type StoryDesignSummary } from "./design-fixtures";
import { useDesignData } from "./design-data";
import { themeArtworkOf } from "./design-model";
import { storyArtworkUrl } from "../managed/story-artwork";
import {
  CANVAS,
  changeSummary,
  clampRect,
  duplicateLayout,
  moveZone,
  draftVersions,
  shortVersion,
  clampGeometry,
  fitScale,
  isHex,
  normalizeHex,
  plural,
  storyChangeCount,
  themeVariables,
  type Rect,
  type StoryDesignModel,
  type ArtworkAnchor,
  type PlacedArtwork,
  type StoryLayout,
  type Zone,
} from "./design-model";
import {
  BlockedAction,
  DesignBar,
  type DesignCrumb,
  DesignError,
  PartError,
  PersonLine,
  PersonName,
  ProposeDialog,
  ReadOnlyNotice,
  TabLabelSkeleton,
  RestrictedNotice,
  SuggestDialog,
  Swatch,
  TextSkeleton,
  UndoRedoButtons,
  useDesignView,
  useLastGood,
  useReturnFocus,
  useUndoHistory,
} from "./design-shared";
import { storyDesignOfDraft, type DesignDraftSource } from "./design-draft";
import { humanize } from "./design-source";
import {
  hiddenParts,
  placesOwn,
  rectKey,
  rectPlan,
  resetPlan,
  sourcePlace,
  storyTextFacts,
  valueAt,
  type Share,
  type StoryTextFacts,
} from "./story-design-text.mjs";
import { RowCheck, useRowChecks } from "./row-checks";
import { layoutMark } from "./row-checks-model";

type Scope = "master" | string;

/**
 * What one undo step puts back: the draft (a draft page's text, or the prototype's model), and
 * the layout and part that were selected.
 */
interface Snapshot {
  text?: string;
  model?: StoryDesignModel;
  scope: Scope;
  selected: string | null;
}

const SAMPLE: Partial<Record<Zone["kind"], string>> = {
  title: "What changed this quarter",
  subtitle: "Business review, October",
  footer: "Q3 business review",
  confidentiality: "Internal",
  "page-number": "4",
};

/**
 * The sample copy of a layout's text slots (the cover's presenter and date, the quote and its
 * attribution, the closing call to action and contact line), so a layout reads as a slide. A
 * slot no sample covers shows its name.
 */
const TEXT_SAMPLE: Readonly<Record<string, string>> = {
  presenter: "Alex Morgan, Solutions",
  date: "12 November",
  cta: "Let’s talk",
  contact: "alex.morgan@example.com",
  quote:
    "Two regions moved in a quarter, and support never noticed the day it happened.",
  attribution: "Alex Morgan, Solutions",
};

const BODY_SAMPLE = [
  "Two regions moved to the new platform",
  "Support answers within a day",
  "Costs down by a fifth",
];

/**
 * A rule of the slide engine's stylesheet (`ARTWORK_PLACEMENT`, shared with `story-render.mjs`)
 * as a style: the canvas places artwork by the very declarations the engine writes.
 */
function declarations(css: string): CSSProperties {
  const style: Record<string, string> = {};
  for (const declaration of css.split(";")) {
    const [name, value] = declaration.split(":").map((part) => part.trim());
    if (name && value)
      style[name.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())] =
        value;
  }
  return style as CSSProperties;
}

/** A stored piece's place: the engine's rules for its anchor, flip and own shape. */
function placement(
  anchor: ArtworkAnchor,
  flip: boolean | undefined,
  shape?: string,
) {
  return {
    ...declarations(ARTWORK_PLACEMENT.anchored),
    ...declarations(ARTWORK_PLACEMENT[anchor]),
    ...(flip ? declarations(ARTWORK_PLACEMENT.flip) : {}),
    ...(shape ? declarations(shape) : {}),
  };
}

/** A stored piece's file: the page's artwork list, else the release's file. */
const StoryArtworkContext = createContext<
  Record<string, Record<string, unknown> | null>
>({});

function useStoredSrc(slug: string): string | undefined {
  const { artwork } = useDesignData();
  const scoped = useContext(StoryArtworkContext);
  if (Object.hasOwn(scoped, slug))
    return (
      storyArtworkUrl(`design/${slug}`, {
        theme: "design-preview",
        artwork: scoped,
      }) ?? undefined
    );
  return artwork.find((piece) => piece.id === slug)?.src ?? designSrc(slug);
}

/**
 * The picture an art zone draws: the stored piece it names (DG-325, `zone.artwork`) where the
 * slide engine places it, or the prototype's wash for a zone that names none (the DG-322
 * fixtures).
 */
function ArtZone({ zone }: { zone: Zone }) {
  const stored = useStoredSrc(zone.artwork ?? "");
  return (
    <img
      alt=""
      src={zone.artwork ? stored : "/icons/design/wash-corner.svg"}
      className={zone.anchor ? undefined : "size-full object-cover"}
      style={zone.anchor ? placement(zone.anchor, zone.flip) : undefined}
      draggable={false}
      data-zone-art={zone.artwork ?? "sample"}
    />
  );
}

/** A layout's stored artwork variant, beneath its regions (the engine's artwork layer). */
function LayoutArtwork({
  piece,
  ground,
}: {
  piece: PlacedArtwork;
  ground: string;
}) {
  const src = useStoredSrc(piece.slug);
  return (
    <div style={declarations(ARTWORK_PLACEMENT.layer)} data-layer="artwork">
      <img
        alt=""
        src={src}
        style={
          piece.anchor
            ? placement(piece.anchor, piece.flip, piece.shape)
            : undefined
        }
        draggable={false}
        data-layout-art={piece.slug}
      />
      {piece.cover ? (
        <div
          style={
            {
              ...declarations(piece.cover),
              [COVER_GROUND]: ground,
            } as CSSProperties
          }
          data-layout-art-cover=""
        />
      ) : null}
    </div>
  );
}

function LogoZone({
  zone,
  layout,
  dark,
}: {
  zone: Zone;
  layout: StoryLayout | null;
  dark: boolean;
}) {
  const piece = layout?.logo;
  const stored = useStoredSrc(piece?.slug ?? "");
  const anchor = piece?.anchor ?? zone.anchor;
  return (
    <img
      alt=""
      src={piece ? stored : (designLogoSrc(dark) ?? undefined)}
      className={anchor ? undefined : "size-full object-contain"}
      style={anchor ? placement(anchor, piece?.flip ?? zone.flip) : undefined}
      draggable={false}
    />
  );
}

/** A zone's stored type as a style, else the prototype's fixed style (the DG-322 fixtures). */
function typeStyle(zone: Zone, fallback: CSSProperties): CSSProperties {
  const { look } = zone;
  if (!look) return fallback;
  return {
    ...(look.size ? { fontSize: look.size } : {}),
    lineHeight: look.leading,
    fontWeight: look.weight,
    ...(look.colour ? { color: `var(--atlas-brand-${look.colour})` } : {}),
    ...(look.align ? { textAlign: look.align } : {}),
  };
}

/** One drawn part on the canvas; content in the theme's slide roles, or its stored type. */
function ZoneContent({
  zone,
  layout,
  dark,
}: {
  zone: Zone;
  layout: StoryLayout | null;
  dark: boolean;
}) {
  const ink = dark
    ? "var(--atlas-brand-slide-dark-title)"
    : "var(--atlas-brand-slide-title)";
  const body = dark
    ? "var(--atlas-brand-ink-inverse)"
    : "var(--atlas-brand-slide-body)";
  const footer = dark
    ? "var(--atlas-brand-ink-inverse)"
    : "var(--atlas-brand-slide-footer)";
  switch (zone.kind) {
    case "logo":
      return <LogoZone zone={zone} layout={layout} dark={dark} />;
    case "art":
      return <ArtZone zone={zone} />;
    case "text":
      return (
        <span
          className={zone.id === "quote" ? "block" : "block truncate"}
          style={typeStyle(zone, {
            color: body,
            fontSize: Math.max(16, Math.min(36, Math.round(zone.rect.h * 0.7))),
            lineHeight: 1.2,
          })}
          data-zone-text={zone.id}
        >
          {TEXT_SAMPLE[zone.id] ?? zone.label}
        </span>
      );
    case "title":
      return (
        <span
          className={zone.look ? "block" : undefined}
          style={typeStyle(zone, {
            color: ink,
            fontSize: 64,
            fontWeight: 600,
            lineHeight: 1.1,
          })}
          data-zone-text={zone.id}
        >
          {zone.label === "Section title" ? "Results" : SAMPLE.title}
        </span>
      );
    case "subtitle":
      return (
        <span
          className={zone.look ? "block" : undefined}
          style={typeStyle(zone, { color: body, fontSize: 36 })}
          data-zone-text={zone.id}
        >
          {SAMPLE.subtitle}
        </span>
      );
    case "body":
      // A stored region's sample is a list as the engine draws one; the fixtures keep the
      // prototype's bullets.
      if (zone.look?.list) {
        const List = zone.look.list === "decimal" ? "ol" : "ul";
        return (
          <List
            style={{
              ...typeStyle(zone, {}),
              ...declarations(zone.look.listRule ?? ""),
              listStyleType: zone.look.list,
            }}
            data-zone-text={zone.id}
          >
            {BODY_SAMPLE.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </List>
        );
      }
      return (
        <span
          className="flex flex-col gap-6 pt-2"
          style={typeStyle(zone, { color: body, fontSize: 32 })}
          data-zone-text={zone.id}
        >
          {BODY_SAMPLE.map((line) => (
            <span key={line} className="flex items-center gap-4">
              <span
                style={{
                  background: "var(--atlas-brand-accent)",
                  width: 14,
                  height: 14,
                  borderRadius: 7,
                }}
              />
              {line}
            </span>
          ))}
        </span>
      );
    case "media":
      return (
        <span
          className="grid size-full place-items-center border-4 border-dashed"
          style={{
            borderColor: "var(--atlas-brand-muted)",
            color: "var(--atlas-brand-muted)",
          }}
          data-media-slot=""
        >
          <ImageIcon aria-hidden="true" style={{ width: 48, height: 48 }} />
        </span>
      );
    default:
      return (
        <span
          className={zone.look ? "block truncate" : undefined}
          style={typeStyle(zone, { color: footer, fontSize: 22 })}
          data-zone-text={zone.id}
        >
          {SAMPLE[zone.kind] ?? zone.label}
        </span>
      );
  }
}

/** A drawn part's key: the layer's id for it, and its element's `data-part`. */
const partKey = (zone: Zone, inMaster: boolean) =>
  `${inMaster ? "fixed" : "region"}:${zone.id}`;

/**
 * The canvas at a scale. It draws the parts only; moving and resizing them is the rectangle
 * layer's (`RectLayer`), handed in as `overlay` over the slide. `guided` parts carry the dashed
 * part guide that says they can be placed; while editing a layout, the master's parts it cannot
 * place show dimmed.
 */
function SlideCanvas({
  model,
  scope,
  scale,
  interactive,
  guided,
  overlay,
  rootRef,
  variables,
  omitEmpty,
}: {
  model: StoryDesignModel;
  scope: Scope;
  scale: number;
  interactive: boolean;
  guided?: ReadonlySet<string>;
  overlay?: ReactNode;
  rootRef?: Ref<HTMLDivElement>;
  variables: Record<string, string>;
  /** A card's picture: an empty slot draws nothing, as on a real slide. */
  omitEmpty?: boolean;
}) {
  const layout =
    scope === "master"
      ? null
      : (model.layouts.find((entry) => entry.name === scope) ?? null);
  const dark = layout?.dark ?? false;
  const fixed = model.master
    .filter((zone) => !layout?.fixed?.[zone.id]?.hidden)
    .map((zone) => {
      const change = layout?.fixed?.[zone.id];
      return { zone: change ? { ...zone, ...change } : zone, inMaster: true };
    });
  const regions = (layout?.regions ?? [])
    .filter((zone) => !(omitEmpty && zone.kind === "media"))
    .map((zone) => ({ zone, inMaster: false }));
  const ground = layout?.background
    ? `var(--atlas-brand-${layout.background})`
    : dark
      ? "var(--atlas-brand-slide-dark-background)"
      : "var(--atlas-brand-slide-background)";
  // A stored layout paints as the engine does: regions, then the fixed zones over them.
  const parts: { zone: Zone; inMaster: boolean }[] = layout?.background
    ? [...regions, ...fixed]
    : [...fixed, ...regions];
  return (
    <div
      ref={rootRef}
      className="relative"
      style={{
        width: CANVAS.width * scale,
        height: CANVAS.height * scale,
        ...(variables as CSSProperties),
      }}
      data-canvas={scope}
      data-slide-ground={dark ? "dark" : "light"}
    >
      <div className="absolute inset-0 overflow-hidden">
        <div
          className="absolute left-0 top-0 origin-top-left"
          style={{
            width: CANVAS.width,
            height: CANVAS.height,
            transform: `scale(${scale})`,
            // A part's guide stays a full screen pixel however far the canvas is scaled down.
            // The browser floors an outline to whole canvas units, so this rounds up.
            ["--design-part-guide-width" as string]: `${Math.ceil(1 / scale)}px`,
            background: ground,
            ...(model.fontFamily
              ? {
                  fontFamily: `${JSON.stringify(model.fontFamily)}, sans-serif`,
                }
              : {}),
          }}
        >
          {layout?.artwork ? (
            <LayoutArtwork piece={layout.artwork} ground={ground} />
          ) : null}
          {parts.map(({ zone, inMaster }) => {
            const key = partKey(zone, inMaster);
            const guide = interactive && Boolean(guided?.has(key));
            return (
              <div
                key={key}
                className={cn(
                  "absolute overflow-hidden",
                  // A region at the bottom or middle of its box (`valign`) sits there, as on a slide.
                  zone.look?.valign && "flex flex-col",
                  zone.look?.valign === "bottom" && "justify-end",
                  zone.look?.valign === "middle" && "justify-center",
                  interactive &&
                    scope !== "master" &&
                    inMaster &&
                    !guide &&
                    "opacity-60",
                  guide &&
                    "outline-offset-0 [outline-style:dashed] [outline-width:var(--design-part-guide-width)] [outline-color:var(--design-part-guide)]",
                  // The layer's frame over the part takes the pointer; it marks its guide.
                  guide &&
                    "data-[hover]:[outline-color:var(--design-part-guide-hover)]",
                )}
                style={{
                  left: zone.rect.x,
                  top: zone.rect.y,
                  width: zone.rect.w,
                  height: zone.rect.h,
                }}
                aria-hidden="true"
                data-zone-box={zone.id}
                data-guide={guide ? "" : undefined}
                data-part={key}
              >
                <ZoneContent zone={zone} layout={layout} dark={dark} />
              </div>
            );
          })}
        </div>
      </div>
      {overlay}
    </div>
  );
}

/** Marks the guide of the frame under the pointer (`data-hover`), and only that one. */
function markHoveredGuide(
  root: HTMLElement | null,
  target: EventTarget | null,
) {
  if (!root) return;
  const frame =
    target instanceof Element
      ? target.closest<HTMLElement>("[data-box-frame]")
      : null;
  const id = frame?.dataset.boxFrame ?? null;
  for (const guide of root.querySelectorAll<HTMLElement>("[data-hover]"))
    if (guide.dataset.part !== id) delete guide.dataset.hover;
  if (id)
    root
      .querySelector<HTMLElement>(`[data-part="${CSS.escape(id)}"]`)
      ?.setAttribute("data-hover", "");
}

/**
 * The size of an element, followed through re-mounts: a callback ref re-observes whenever the
 * node changes (the canvas moves into the source split's panel, and must measure that pane).
 */
function useSize<T extends HTMLElement>() {
  const observer = useRef<ResizeObserver | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const ref = useCallback((node: T | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!node) return;
    // Now, in the commit: an observer's first report comes after a frame has painted unmeasured.
    setSize({ width: node.clientWidth, height: node.clientHeight });
    const next = new ResizeObserver(([entry]) => {
      if (entry)
        setSize({
          width: entry.contentRect.width,
          height: entry.contentRect.height,
        });
    });
    next.observe(node);
    observer.current = next;
  }, []);
  return [ref, size] as const;
}

/**
 * One geometry value in canvas pixels. Typing commits on Enter or when focus leaves; ArrowUp and
 * ArrowDown step 1 (Shift 10). A value the slide cannot take is kept on it, and the field says
 * which range it allows.
 */
function GeometryField({
  label,
  value,
  onCommit,
}: {
  label: string;
  value: number;
  /** Returns the allowed range when the value had to be kept on the slide. */
  onCommit: (
    value: number,
    how: "typed" | "stepped",
  ) => { min: number; max: number } | null;
}) {
  const [text, setText] = useState(String(value));
  const [hint, setHint] = useState<{ min: number; max: number } | null>(null);
  // Synced before the next key event, so a quick second arrow press steps from the new value.
  useLayoutEffect(() => setText(String(value)), [value]);
  const id = `geometry-${label.toLowerCase().replace(/\s+/g, "-")}`;
  const send = (next: number, how: "typed" | "stepped") => {
    const clamped = onCommit(next, how);
    setHint(clamped);
  };
  const commit = () => {
    const next = Number(text);
    if (!Number.isFinite(next) || text.trim() === "") {
      setText(String(value));
      return;
    }
    if (next !== value) send(next, "typed");
    else setHint(null);
  };
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id} className="text-caption">
        {label}
      </Label>
      <Input
        id={id}
        inputMode="numeric"
        value={text}
        className="tabular-nums"
        aria-describedby={hint ? `${id}-hint` : undefined}
        data-geometry-field={label}
        onChange={(event) => setText(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") commit();
          if (event.key === "Escape") {
            setText(String(value));
            setHint(null);
          }
          if (event.key === "ArrowUp" || event.key === "ArrowDown") {
            event.preventDefault();
            const base = Number(text);
            const from = Number.isFinite(base) ? base : value;
            const step =
              (event.shiftKey ? 10 : 1) * (event.key === "ArrowUp" ? 1 : -1);
            send(from + step, "stepped");
          }
        }}
      />
      {hint ? (
        <p
          id={`${id}-hint`}
          className="text-caption text-muted-foreground"
          data-geometry-hint=""
          role="status"
        >
          Kept on the slide: {hint.min} to {hint.max}.
        </p>
      ) : null}
    </div>
  );
}

/**
 * The labels of the tab row the editor lands with (DG-619): Layouts (an editor's Edit, about as
 * wide), Presentation, the Atlas waiting screen on the organization's default story design,
 * Preview, and Versions once the design has one.
 */
function storyTabLabels({
  edit,
  waiting,
  versions,
}: {
  edit: boolean;
  waiting: boolean;
  versions: boolean;
}): string[] {
  return [
    edit ? "Edit" : "Layouts",
    "Presentation",
    ...(waiting ? ["Atlas waiting screen"] : []),
    "Preview",
    ...(versions ? ["Versions"] : []),
  ];
}
/**
 * Before anything is read the design is not known: the row a reader lands with on the default
 * story design, the one an organization's stories open with, so the tab count does not shift there.
 */
const STORY_TABS = storyTabLabels({
  edit: false,
  waiting: true,
  versions: true,
});
const STORY_NOTICE =
  "Published versions never change. A new draft starts from the latest version.";

const PHONE_RAIL_NOTE =
  "Arrange layouts on a larger screen. Here you can look through them.";

/** A rail entry before it has read anything: its thumbnail and its caption. */
function RailEntrySkeleton({ phone }: { phone: boolean }) {
  return (
    <div
      className={cn(
        "flex max-w-full flex-col gap-1.5 p-1.5",
        phone ? "-mx-1.5 w-[calc(100%+0.75rem)] max-w-none" : "w-fit",
      )}
    >
      <Skeleton
        className={cn("aspect-video", phone ? "w-full" : "w-[202px]")}
        data-skeleton-thumbnail=""
      />
      <Skeleton className="h-5 w-24" />
    </div>
  );
}

/**
 * The story design editor before it has read anything; only the trail is known. It draws the
 * panes the editor lands on: rail, heading and slide, inspector; on a phone the note and the rail.
 * `notice` draws the read-only notice's block, for a screen where that notice is certain to land;
 * `tabs` the labels of the tab row once the design is known, so the row lands with as many tabs.
 */
export function StoryDesignEditorSkeleton({
  trail,
  notice = false,
  tabs = STORY_TABS,
}: {
  trail: DesignCrumb[];
  notice?: boolean;
  tabs?: readonly string[];
}) {
  const { phone } = useDesignView();
  const rail = (
    <div className="flex min-h-0 flex-col gap-3">
      <RailEntrySkeleton phone={phone} />
      <div className={cn("flex items-center", !phone && "px-1.5")}>
        <Skeleton className="h-4 w-14" />
      </div>
      <div className="flex flex-col gap-1">
        {Array.from({ length: 4 }, (_, index) => (
          <RailEntrySkeleton key={index} phone={phone} />
        ))}
      </div>
    </div>
  );
  const placeholder = (
    <ReadOnlyNotice version="1.0" placeholder>
      {STORY_NOTICE}
    </ReadOnlyNotice>
  );
  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      aria-busy="true"
      data-editor-skeleton=""
    >
      <DesignBar trail={trail} />
      {notice && !phone ? (
        <div className="flex flex-col gap-3 px-4 pt-3">{placeholder}</div>
      ) : null}
      {/* The tab row every state of this editor has, so the panes start where they will stay.
          The theme's tab style decides its shape as it does the landed row's (DG-619): segmented
          tabs stand 36 px, centred, with no rule; underlined ones 49 px from the row's start, on
          a hairline that runs the screen's width. Each label is padded as its tab is. */}
      <div
        className="mt-2 flex h-9 shrink-0 justify-center-safe px-4 tabs-underline:h-[49px] tabs-underline:justify-start tabs-underline:border-b tabs-underline:border-rule"
        data-skeleton-tab-row=""
      >
        <div
          className="flex h-full min-w-0 items-center"
          data-skeleton-tabs=""
          data-skeleton-first={notice ? undefined : ""}
        >
          {tabs.map((label) => (
            <span
              key={label}
              className="flex min-w-0 justify-center px-3 tabs-underline:px-4"
            >
              <TabLabelSkeleton>{label}</TabLabelSkeleton>
            </span>
          ))}
        </div>
      </div>
      {phone ? (
        <div className="relative flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4 [&>*]:shrink-0">
          {notice ? placeholder : null}
          <TextSkeleton className="text-caption">
            {PHONE_RAIL_NOTE}
          </TextSkeleton>
          {rail}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1">
          <div className="flex w-60 shrink-0 flex-col overflow-hidden border-r border-border p-2">
            {rail}
          </div>
          <div className="h-full min-h-0 min-w-0 flex-1 overflow-hidden p-4">
            {/* Fitted to its pane as the slide is, with the heading's row (as tall as its
                button, with its gap) above it, so both land at the slide's size and left edge. */}
            <div className="h-full [container-type:size]">
              <div className="mx-auto flex w-[min(100cqw,calc((100cqh-var(--spacing)*11)*16/9))] flex-col gap-3">
                <div className="flex min-h-8 items-center">
                  <Skeleton
                    className="h-5 w-48 max-w-full"
                    data-skeleton-heading=""
                  />
                </div>
                <Skeleton
                  className="aspect-video w-full"
                  data-skeleton-canvas=""
                />
              </div>
            </div>
          </div>
          <div
            className="flex w-64 shrink-0 flex-col border-l border-border bg-card"
            data-skeleton-inspector=""
          >
            <div className="flex h-12 items-center border-b border-border bg-(--surface-muted) px-4">
              {/* A step off the band, which is the muted fill a skeleton takes by default. */}
              <Skeleton
                className="h-4 w-24 bg-border/60"
                data-skeleton-inspector-label=""
              />
            </div>
            <div className="flex flex-col gap-2 p-4">
              <Skeleton
                className="h-4 w-full"
                data-skeleton-inspector-line=""
              />
              <Skeleton className="h-4 w-2/3" data-skeleton-inspector-line="" />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** A part the canvas can place: what it draws, where it sits in the text, how it was drawn. */
interface Part {
  /** `partKey`: the layer's id and the drawn element's `data-part`. */
  key: string;
  zone: Zone;
  /** A master part (drawn on a layout, placed there by the layout's override). */
  inMaster: boolean;
  target: RectTarget;
}

/** The parts a scope draws and may place, in the order the canvas paints them. */
function partsOf(model: StoryDesignModel, scope: Scope): Part[] {
  if (scope === "master")
    return model.master.map((zone) => ({
      key: partKey(zone, true),
      zone,
      inMaster: true,
      target: { zone: zone.id },
    }));
  const layout = model.layouts.find((entry) => entry.name === scope);
  if (!layout) return [];
  const fixed: Part[] = model.master
    .filter((zone) => !layout.fixed?.[zone.id]?.hidden)
    .map((zone) => {
      const change = layout.fixed?.[zone.id];
      const drawn = change ? { ...zone, ...change } : zone;
      return {
        key: partKey(drawn, true),
        zone: drawn,
        inMaster: true,
        target: { layout: layout.name, zone: zone.id },
      };
    });
  const regions: Part[] = layout.regions.map((zone) => ({
    key: partKey(zone, false),
    zone,
    inMaster: false,
    target: { layout: layout.name, region: zone.id },
  }));
  return layout.background ? [...regions, ...fixed] : [...fixed, ...regions];
}

const sameRect = (a: Rect, b: Rect) =>
  a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

/** A refusal of the draft's text, as the inspector words it (`data-splice-note`). */
interface SpliceNote {
  reason: SpliceReason;
  /** Where "Open in Source" puts the cursor. */
  path: readonly string[] | null;
}

const NOTE_TEXT: Record<SpliceReason, string> = {
  changed:
    "This part changed in the source meanwhile. The Form drew it again as saved; nothing was overwritten.",
  "source-only":
    "The Form cannot write this change: the source writes this part in a way only the source can change. Change it in Source.",
  invalid:
    "The source does not read as a story design, so the Form changes nothing. Fix it in Source.",
};

/** The short line the canvas shows for a refused move (the inspector says the rest). */
const CANVAS_NOTE: Record<SpliceReason, string> = {
  changed: "Changed in the source meanwhile; nothing was overwritten.",
  "source-only": "Only the source can change this part.",
  invalid: "The source does not read; nothing changed.",
};

/** Names a list the way the inspector says it: "Title, Subtitle and Content". */
function listed(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** The slide's margin, a line parts snap to (as the slide editor's). */
const MARGIN_TARGET = [
  {
    kind: "region" as const,
    id: "margin",
    rect: { x: 96, y: 56, w: CANVAS.width - 192, h: CANVAS.height - 112 },
  },
];

const FONT_WEIGHTS = [
  ["light", "Light"],
  ["regular", "Regular"],
  ["medium", "Medium"],
  ["bold", "Bold"],
] as const;

/**
 * A value a person types and commits on Enter or when focus leaves; Escape puts the shown value
 * back. `check` answers why a value cannot be taken, or `null`.
 */
function CommitField({
  id,
  label,
  value,
  editable,
  check,
  onCommit,
  className,
  inputMode,
}: {
  id: string;
  label: string;
  value: string;
  editable: boolean;
  check: (text: string) => string | null;
  onCommit: (text: string) => void;
  className?: string;
  inputMode?: "numeric" | "text";
}) {
  const [text, setText] = useState(value);
  const [problem, setProblem] = useState<string | null>(null);
  useLayoutEffect(() => setText(value), [value]);
  const commit = () => {
    if (text === value) {
      setProblem(null);
      return;
    }
    const why = check(text);
    setProblem(why);
    if (!why) onCommit(text);
  };
  if (!editable)
    return (
      <span className="tabular-nums text-body text-foreground" id={id}>
        {value}
      </span>
    );
  return (
    <span className="flex min-w-0 flex-col gap-1">
      <Input
        id={id}
        aria-label={label}
        value={text}
        inputMode={inputMode}
        className={cn("h-8 tabular-nums", className)}
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? `${id}-problem` : undefined}
        onChange={(event) => setText(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") commit();
          if (event.key === "Escape") {
            setText(value);
            setProblem(null);
          }
        }}
      />
      {problem ? (
        <span
          id={`${id}-problem`}
          role="status"
          className="text-caption text-muted-foreground"
        >
          {problem}
        </span>
      ) : null}
    </span>
  );
}

/**
 * DG-327: the design's own colours (`tokens`) and type (`fonts`), under the master. A colour
 * the theme also holds may go back to the theme's; a stored value only the source can change
 * (an alias) is refused with the inspector's note, as a part's move is.
 */
function StoryTokens({
  plain,
  theme,
  editable,
  onToken,
  onFont,
}: {
  plain: Record<string, unknown>;
  /** The theme's values, by token name: what a reset colour draws. */
  theme: Record<string, string>;
  editable: boolean;
  onToken: (role: string, value: string | null, read: string) => void;
  onFont: (
    key: StoryFontKey,
    value: string | number,
    read: string | number | undefined,
  ) => void;
}) {
  const tokens = Object.entries(
    (valueAt(plain, ["tokens"]) ?? {}) as Record<string, unknown>,
  ).filter((entry): entry is [string, string] => typeof entry[1] === "string");
  const family = valueAt(plain, ["fonts", "family"]);
  const weights = (key: string) => valueAt(plain, ["fonts", "weights", key]);
  return (
    <div className="flex flex-col gap-4" data-story-tokens="">
      {tokens.length ? (
        <section
          className="flex flex-col gap-2"
          aria-labelledby="story-colours"
        >
          <h3
            id="story-colours"
            className="text-caption font-medium text-muted-foreground"
          >
            Colours
          </h3>
          <ul className="flex flex-col gap-2">
            {tokens.map(([role, value]) => (
              <li
                key={role}
                className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-2"
                data-token={role}
              >
                <Swatch value={value} className="mt-1.5" />
                <span className="flex min-w-0 flex-col gap-1">
                  <Label
                    htmlFor={`token-${role}`}
                    className="truncate text-caption text-foreground"
                  >
                    {humanize(role)}
                  </Label>
                  <CommitField
                    id={`token-${role}`}
                    label={`${humanize(role)} colour`}
                    value={value}
                    editable={editable}
                    check={(text) =>
                      isHex(text)
                        ? null
                        : `A colour is # and six hex digits, like ${HEX_EXAMPLE}.`
                    }
                    onCommit={(text) =>
                      onToken(role, normalizeHex(text), value)
                    }
                  />
                </span>
                {editable && theme[role] ? (
                  <WithTooltip label="Use the theme’s colour">
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      className="mt-6"
                      aria-label={`Use the theme’s colour for ${humanize(role)}`}
                      data-token-reset={role}
                      onClick={() => onToken(role, null, value)}
                    >
                      <RotateCcw aria-hidden="true" />
                    </Button>
                  </WithTooltip>
                ) : (
                  <span />
                )}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {typeof family === "string" ? (
        <section className="flex flex-col gap-2" aria-labelledby="story-type">
          <h3
            id="story-type"
            className="text-caption font-medium text-muted-foreground"
          >
            Type
          </h3>
          <div className="flex flex-col gap-1">
            <Label htmlFor="font-family" className="text-caption">
              Font
            </Label>
            <CommitField
              id="font-family"
              label="Font"
              value={family}
              editable={editable}
              check={(text) => (text.trim() ? null : "Name a font.")}
              onCommit={(text) => onFont("family", text.trim(), family)}
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            {FONT_WEIGHTS.map(([key, label]) => {
              const read = weights(key);
              if (typeof read !== "number") return null;
              return (
                <div key={key} className="flex flex-col gap-1">
                  <Label htmlFor={`font-${key}`} className="text-caption">
                    {label}
                  </Label>
                  <CommitField
                    id={`font-${key}`}
                    label={`${label} weight`}
                    value={String(read)}
                    editable={editable}
                    inputMode="numeric"
                    check={(text) =>
                      /^\d+$/.test(text.trim()) &&
                      Number(text) >= 1 &&
                      Number(text) <= 1000
                        ? null
                        : "A weight from 1 to 1000, like 400."
                    }
                    onCommit={(text) => onFont(key, Number(text), read)}
                  />
                </div>
              );
            })}
          </div>
        </section>
      ) : null}
    </div>
  );
}

/**
 * The prototype's source for a fixture design (DG-322, the Design area's fixtures only): one
 * flow mapping per rectangle. A stored design's source is its text, on its draft's page.
 */
function fixtureSource(design: StoryDesignSummary, model: StoryDesignModel) {
  const flow = (rect: Rect) =>
    `{x: ${rect.x}, y: ${rect.y}, w: ${rect.w}, h: ${rect.h}}`;
  const lines = [
    `template: ${design.name}`,
    `version: ${design.version}`,
    `label: ${design.label}`,
    `theme: ${design.theme}`,
    "canvas: {width: 1920, height: 1080}",
    "master:",
    ...model.master.map(
      (zone) => `  ${zone.id}: {kind: ${zone.kind}, rect: ${flow(zone.rect)}}`,
    ),
    "layouts:",
  ];
  for (const layout of model.layouts) {
    lines.push(`  ${layout.name}:`);
    lines.push(`    title: ${layout.title}`);
    if (layout.dark) lines.push("    surface: dark");
    lines.push("    regions:");
    for (const region of layout.regions)
      lines.push(
        `      ${region.id}: {kind: ${region.kind}, rect: ${flow(region.rect)}}`,
      );
  }
  return `${lines.join("\n")}\n`;
}

/**
 * DG-327: `draft` is a story design draft on its document page: the editor draws the draft's
 * text (`storyModelOf`), its controls follow `draft.editable`, and the page's bar stands for the
 * editor's own (`DesignView.embedded`), with the page's Form/Source switch for its Source.
 * `name` is then the page's title, the label a text without one draws with.
 *
 * Every change on a draft is one span splice of its text (`design-splice.mjs`) handed to the
 * page (`draft.apply`, so autosave saves it): a move or resize is `setRect` with the snapshot of
 * what the editor drew, Duplicate layout `duplicateLayout`, a colour or font `setStoryToken` /
 * `setStoryFont`, a reset `removeEntry`. A splice that refuses changes nothing and says why in
 * the inspector: "changed" (the text moved on; the editor draws it again), "source-only" (the
 * part is shared through an anchor or hidden; Open in Source), "invalid" (the text does not
 * read). Undo steps are the text before each change, put back through `draft.apply`; a change
 * from elsewhere (the page's Source, a reload) clears them, so an undo never overwrites it.
 */
export function StoryDesignEditor({
  name,
  draft: draftSource,
}: {
  name: string;
  draft?: DesignDraftSource;
}) {
  const { state, canEdit: viewCanEdit, phone } = useDesignView();
  // DG-652: the imported layouts still marked Check this.
  const rowMarks = useRowChecks()?.marks ?? [];
  const {
    storyDesigns: STORY_DESIGNS,
    themes: THEMES,
    conflictBy,
  } = useDesignData();
  const draftText = draftSource?.text;
  const drafted = useLastGood(
    useMemo(
      () =>
        draftText === undefined
          ? null
          : storyDesignOfDraft(STORY_DESIGNS, draftText, name),
      [STORY_DESIGNS, draftText, name],
    ),
  );
  /** The draft's text as the splices read it; `null` while it does not read. */
  const facts = useMemo(
    () => (draftText === undefined ? null : storyTextFacts(draftText)),
    [draftText],
  );
  const design = draftSource
    ? (drafted ?? undefined)
    : STORY_DESIGNS.find((entry) => entry.name === name);
  /** A draft whose text does not read: the editor draws what it read last and changes nothing. */
  const broken = Boolean(draftSource) && facts === null;
  const globalWaitingDesign = STORY_DESIGNS.some(
    (entry) => entry.isDefault && entry.name === design?.name,
  );
  const waitingSource = draftText ?? design?.source;
  const canEdit = draftSource ? draftSource.editable : viewCanEdit;
  const readOnly = state === "readonly";
  const editable = canEdit && !readOnly && !phone;
  const writable = editable && !broken;
  /** What the draft started from: the published version (no layouts in the empty state). */
  const baseline = useMemo<StoryDesignModel>(
    () =>
      design
        ? state === "empty" && !draftSource
          ? { master: design.model.master, layouts: [] }
          : design.model
        : { master: [], layouts: [] },
    [design, state, draftSource],
  );
  // The Design area's prototype keeps its draft here; a draft's page keeps it in its text.
  const [localModel, setLocalModel] = useState<StoryDesignModel>(() =>
    !draftSource && (state === "conflict" || state === "part-error")
      ? seededDraft(baseline, openingScope(design, baseline))
      : baseline,
  );
  const model = draftSource ? baseline : localModel;
  const [scope, setScope] = useState<Scope>(() =>
    state === "empty" && !draftSource
      ? "master"
      : openingScope(design, baseline),
  );
  // A layout the text no longer holds (an undo of Duplicate layout, a Source edit) shows the
  // layout the design opens on.
  const shownScope: Scope =
    scope === "master" || model.layouts.some((entry) => entry.name === scope)
      ? scope
      : openingScope(design, model);
  const [selected, setSelected] = useState<string | null>(null);
  const [note, setNote] = useState<SpliceNote | null>(null);
  const [showSource, setShowSource] = useState(false);
  const [tab, setTab] = useState("edit");
  const [compareOpen, setCompareOpen] = useState(false);
  const [resolved, setResolved] = useState(false);
  const [proposeOpen, setProposeOpen] = useState(false);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [sent, setSent] = useState(false);
  const [sendFailed, setSendFailed] = useState(state === "part-error");
  const focus = useReturnFocus();
  const [canvasRef, canvasSize] = useSize<HTMLDivElement>();
  const slideRef = useRef<HTMLDivElement>(null);

  // The text the editor last wrote, and the text it last drew from: a text that differs from
  // both came from elsewhere.
  const latestText = useRef(draftText);
  const expected = useRef(draftText);
  // A new text from the page replaces the latest; a render before the page has taken the
  // editor's own write (its store updates apart from this state) keeps that write.
  const seenText = useRef(draftText);
  if (seenText.current !== draftText) {
    seenText.current = draftText;
    latestText.current = draftText;
  }

  const themeColours = useMemo(
    () => themeVariables(ROLES, THEMES, design?.theme ?? "corporate", "light"),
    [THEMES, design?.theme],
  );
  // The design's own colour tokens draw over the theme's roles of the same name, as on a slide.
  const variables = useMemo(() => {
    if (!model.tokens) return themeColours;
    const drawn = { ...themeColours };
    for (const [role, value] of Object.entries(model.tokens))
      drawn[`--atlas-brand-${role}`] = value;
    return drawn;
  }, [themeColours, model.tokens]);
  const themeByToken = useMemo(() => {
    const out: Record<string, string> = {};
    for (const [variable, value] of Object.entries(themeColours))
      if (variable.startsWith("--atlas-brand-"))
        out[variable.slice("--atlas-brand-".length)] = value;
    return out;
  }, [themeColours]);
  // The canvas sits in a 1 px border; fit the drawing inside it.
  const scale = fitScale(
    { width: canvasSize.width - 2, height: canvasSize.height - 2 },
    phone,
  );
  const changes = draftSource ? 0 : storyChangeCount(baseline, model);

  const history = useUndoHistory<Snapshot>({
    snapshot: () => ({
      ...(draftSource ? { text: latestText.current } : { model: localModel }),
      scope: shownScope,
      selected,
    }),
    restore: (snapshot) => {
      if (draftSource && snapshot.text !== undefined) {
        if (snapshot.text !== latestText.current) {
          expected.current = snapshot.text;
          latestText.current = snapshot.text;
          draftSource.apply(snapshot.text);
        }
      } else if (snapshot.model) setLocalModel(snapshot.model);
      setScope(snapshot.scope);
      setSelected(snapshot.selected);
      setNote(null);
      setSent(false);
    },
    reveal: (current, target) => ({
      ...current,
      scope: target.scope,
      selected: target.selected,
    }),
    enabled: writable,
    // On a draft's page the app's diagram undo listens too; the Form's steps come first there.
    capture: Boolean(draftSource),
  });

  // A text from elsewhere (the page's Source, a reload after a conflict): the editor draws it,
  // and forgets its steps, so an undo never puts back what that change replaced.
  const { clear } = history;
  useEffect(() => {
    if (draftText === undefined || draftText === expected.current) return;
    expected.current = draftText;
    clear();
    setNote(null);
  }, [draftText, clear]);

  /** The text's facts as the next splice reads them: the latest text this editor wrote. */
  const currentFacts = (): StoryTextFacts | null =>
    latestText.current === draftText
      ? facts
      : latestText.current === undefined
        ? null
        : storyTextFacts(latestText.current);

  /**
   * One change of the draft's text: `make` answers the splice for the latest text and its facts.
   * Returns the canvas's short refusal, or nothing when the text changed.
   */
  const writeText = (
    group: string | null,
    path: readonly string[] | null,
    make: (text: string, read: StoryTextFacts) => SpliceResult | null,
  ): string | void => {
    if (!draftSource) return;
    const text = latestText.current;
    const read = currentFacts();
    if (text === undefined || !read) {
      setNote({ reason: "invalid", path: null });
      return CANVAS_NOTE.invalid;
    }
    const result = make(text, read);
    if (!result) return;
    if (!result.ok) {
      setNote({ reason: result.reason, path });
      return CANVAS_NOTE[result.reason];
    }
    history.record(group);
    expected.current = result.text;
    latestText.current = result.text;
    draftSource.apply(result.text);
    setNote(null);
    setSent(false);
  };

  const parts = partsOf(model, shownScope);
  /** The parts this scope places: on a draft every drawn part; the prototype's a layout's own. */
  const placeable = parts.filter(
    (part) => draftSource || shownScope === "master" || !part.inMaster,
  );
  const part =
    placeable.find((entry) => entry.key === selected) ??
    parts.find((entry) => entry.key === selected) ??
    null;
  const zone = part?.zone ?? null;
  const layoutTitle = (layout: string) =>
    model.layouts.find((entry) => entry.name === layout)?.title ?? layout;
  const shareOf = (target: RectTarget): Share | undefined =>
    facts?.shared[rectKey(target)];

  /** Moves a part to `next` (canvas px): one splice on a draft, one model step in the prototype. */
  const placePart = (
    target: Part,
    next: Rect,
    group: string | null,
  ): string | void => {
    const rect = clampRect(next);
    const drawn = target.zone.rect;
    if (sameRect(rect, drawn)) return;
    if (!draftSource) {
      history.record(group);
      setLocalModel(moveZone(model, shownScope, target.zone.id, rect));
      setSent(false);
      return;
    }
    const path = rectPath(target.target);
    return writeText(group, path, (text, read) => {
      const plan = rectPlan(read.plain, target.target, rect, drawn);
      return plan ? setRect(text, plan) : null;
    });
  };

  const resetPart = (target: Part) => {
    const layout = target.target.layout;
    const zoneId = target.target.zone;
    if (!layout || !zoneId) return;
    const path = ["layouts", layout, "fixed", zoneId];
    writeText(null, path, (text, read) => {
      let result: SpliceResult | null = null;
      let next = text;
      for (const op of resetPlan(read.plain, layout, zoneId)) {
        result = removeEntry(next, op);
        if (!result.ok) return result;
        next = result.text;
      }
      return result;
    });
  };

  const setToken = (role: string, value: string | null, read: string) =>
    writeText(null, ["tokens", role], (text) =>
      value === null
        ? resetStoryToken(text, { role, read })
        : setStoryToken(text, { role, value, read }),
    );

  const changeStageBackground = (background: StageBackground) => {
    if (!writable) return;
    if (!draftSource) {
      history.record();
      setLocalModel({ ...model, stage: { ...storyStage(model), background } });
      setSent(false);
      return;
    }
    const read = facts
      ? valueAt(facts.plain, ["stage", "background"])
      : undefined;
    writeText(null, ["stage", "background"], (text) =>
      setStageBackground(text, { background, read }),
    );
  };

  /** The design's `motion` block from the draft's text; none in the prototype (every name offered). */
  const motion = useMemo<PresentationMotion | undefined>(() => {
    const block = facts ? valueAt(facts.plain, ["motion"]) : undefined;
    return block && typeof block === "object"
      ? (block as PresentationMotion)
      : facts
        ? {}
        : undefined;
  }, [facts]);

  /** DG-367: the transition the design plays for one kind of step (`motion.meaning.<step>`). */
  const changeMeaning = (meaning: NavMeaning, next: StageTransition | null) => {
    if (!writable || !draftSource) return;
    writeText(null, ["motion", "meaning", meaning], (text, now) =>
      meaningSplice(text, now.plain, meaning, next),
    );
  };

  const changeStageTransition = (transition: StageTransition) => {
    if (!writable) return;
    if (!draftSource) {
      history.record();
      setLocalModel({ ...model, stage: { ...storyStage(model), transition } });
      setSent(false);
      return;
    }
    const read = facts
      ? valueAt(facts.plain, ["stage", "transition"])
      : undefined;
    writeText(null, ["stage", "transition"], (text) =>
      setStageTransition(text, { transition, read }),
    );
  };

  const setFont = (
    key: StoryFontKey,
    value: string | number,
    read: string | number | undefined,
  ) =>
    writeText(
      null,
      key === "family" ? ["fonts", "family"] : ["fonts", "weights", key],
      (text) =>
        key === "family"
          ? setStoryFont(text, {
              key,
              value: String(value),
              read: typeof read === "string" ? read : undefined,
            })
          : setStoryFont(text, {
              key,
              value: Number(value),
              read: typeof read === "number" ? read : undefined,
            }),
    );

  const openSource = (path: readonly string[] | null) => {
    const text = latestText.current;
    if (!draftSource?.reveal || text === undefined) return;
    draftSource.reveal(path ? sourcePlace(text, path) : { line: 1, col: 1 });
  };

  if (!design)
    // A draft whose text has never read here (saved so and opened, or broken in Source and
    // then the Form chosen again, which mounts it anew) is the source's to fix, not a store
    // that failed to answer.
    return draftSource && facts === null ? (
      <div
        className="flex w-full justify-center p-4 md:p-6"
        data-source-broken="unread"
      >
        <StatePanel
          kind="error"
          className="w-full max-w-xl"
          title="The source does not read"
          description="The Form draws this story design once its source reads as one. Nothing was changed."
          actions={
            draftSource.reveal ? (
              <Button
                variant="outline"
                onClick={() => openSource(null)}
                data-open-source=""
              >
                <FileCode2 aria-hidden="true" />
                Fix it in Source
              </Button>
            ) : undefined
          }
        />
      </div>
    ) : (
      <DesignError what="This story design" />
    );
  // Once Sam has published the next number (the conflict state), the draft proposes the one after.
  const versions = draftVersions(design.version, state === "conflict");
  const proposed = shortVersion(versions.proposed);
  const theirs = versions.theirs ? shortVersion(versions.theirs) : proposed;
  const trail = [
    { label: "Design", route: { surface: "overview" as const } },
    { label: "Story designs", route: { surface: "stories" as const } },
    { label: design.label },
  ];

  if (state === "loading")
    return (
      <StoryDesignEditorSkeleton
        trail={trail}
        tabs={storyTabLabels({
          edit: !draftSource && editable,
          waiting: globalWaitingDesign && Boolean(waitingSource),
          versions: design.versions.length > 0,
        })}
      />
    );
  if (state === "error")
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <DesignBar trail={trail} />
        <DesignError what={design.label} />
      </div>
    );

  const duplicate = () => {
    if (shownScope === "master") return;
    if (!draftSource) {
      const result = duplicateLayout(model, shownScope);
      if (!result) return;
      history.record();
      setLocalModel(result.model);
      setSent(false);
      setScope(result.name);
      setSelected(null);
      return;
    }
    const made: { name?: string } = {};
    writeText(null, ["layouts", shownScope], (text, read) => {
      const result = spliceDuplicateLayout(text, {
        layout: shownScope,
        read: valueAt(read.plain, ["layouts", shownScope]),
      });
      if (result.ok) made.name = result.name;
      return result;
    });
    // The copy opens, as in the prototype: the next render draws it from the new text.
    if (made.name !== undefined) {
      setScope(made.name);
      setSelected(null);
    }
  };

  const layoutButton = (target: Scope, label: string, layout?: StoryLayout) => {
    const active = shownScope === target;
    return (
      <li key={target}>
        <button
          type="button"
          aria-current={active ? "true" : undefined}
          data-layout={target}
          onClick={() => {
            setScope(target);
            setSelected(null);
            setNote(null);
          }}
          className={cn(
            "focus-ring flex max-w-full flex-col gap-1.5 rounded-sm p-1.5 text-start",
            // A phone's rail is one column: each thumbnail runs its full width,
            // and the button's 6 px padding hangs into the gutter so the card
            // lines up with the caption above it.
            phone ? "-mx-1.5 w-[calc(100%+0.75rem)] max-w-none" : "w-fit",
            active ? "bg-muted" : "hover:bg-muted/60",
          )}
        >
          <RailThumbnail
            model={model}
            scope={target}
            variables={variables}
            active={active}
            fill={phone}
          />
          <span className="flex items-center justify-between gap-2">
            <span className="truncate text-caption text-foreground">
              {label}
            </span>
            {layout?.dark ? (
              <span className="text-meta text-muted-foreground">Dark</span>
            ) : null}
            {/* A phone draws no layout heading: its mark is here, without a button. */}
            {phone && layout ? (
              <RowCheck mark={layoutMark(rowMarks, layout.name)} name={label} />
            ) : null}
          </span>
        </button>
      </li>
    );
  };

  const rail = (
    <nav
      aria-label="Master and layouts"
      className="flex min-h-0 flex-col gap-3"
    >
      <ul className="flex flex-col gap-1">
        {layoutButton("master", "Master")}
      </ul>
      <div
        className={cn(
          "flex items-center justify-between gap-2",
          // As wide as a layout's entry, so the count ends with its thumbnail.
          !phone && "w-[214px] px-1.5",
        )}
      >
        <h3 className="text-caption font-medium text-muted-foreground">
          Layouts
        </h3>
        <span className="text-meta tabular-nums text-muted-foreground">
          {model.layouts.length}
        </span>
      </div>
      {model.layouts.length ? (
        <ul className="flex flex-col gap-1">
          {model.layouts.map((layout) =>
            layoutButton(layout.name, layout.title, layout),
          )}
        </ul>
      ) : (
        <p className="px-1.5 text-caption text-muted-foreground">
          No layouts yet.
        </p>
      )}
    </nav>
  );

  // What a layout leaves to the source: the master parts it hides, and the parts it shares
  // with other layouts through an anchor (the Form cannot move one without the others).
  const hiddenIds =
    draftSource && facts && shownScope !== "master"
      ? hiddenParts(facts.plain, shownScope)
      : [];
  const hidden = hiddenIds.map(
    (id) =>
      model.master.find((entry) => entry.id === id)?.label ?? humanize(id),
  );
  const sharedHere = placeable
    .map((entry) => ({ entry, share: shareOf(entry.target) }))
    .filter(
      (found): found is { entry: Part; share: Share } =>
        found.share !== undefined,
    );
  const sharedWith = [
    ...new Set(
      sharedHere.flatMap(({ share }) =>
        share.layouts.map((owner) =>
          owner === "master" ? "the master" : layoutTitle(owner),
        ),
      ),
    ),
  ];
  const sharedHint = sharedWith.length
    ? `Shared with ${listed(sharedWith)} in the source. Change it in Source.`
    : "Shared with other layouts in the source. Change it in Source.";
  const copyBlocked =
    draftSource && shownScope !== "master"
      ? facts?.copyBlocked[shownScope]
      : undefined;

  const openInSource = (path: readonly string[] | null, label: string) =>
    draftSource?.reveal ? (
      <Button
        size="sm"
        variant="outline"
        className="self-start"
        onClick={() => openSource(path)}
        data-open-source=""
      >
        <FileCode2 aria-hidden="true" />
        {label}
      </Button>
    ) : null;

  // The refusal of the last change, worded in full, with the way to the source where it helps.
  const spliceNote = note ? (
    <div
      role="status"
      className="flex flex-col gap-2 rounded-md border border-border bg-(--surface-muted) p-3 text-caption text-foreground"
      data-splice-note={note.reason}
    >
      <p className="flex gap-2">
        {note.reason === "changed" ? (
          <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
        ) : (
          <TriangleAlert
            className="mt-0.5 size-3.5 shrink-0"
            aria-hidden="true"
          />
        )}
        <span>{NOTE_TEXT[note.reason]}</span>
      </p>
      {note.reason === "changed"
        ? null
        : openInSource(note.path, "Open in Source")}
    </div>
  ) : null;

  const sourceNotes =
    writable && !zone ? (
      <>
        {hidden.length ? (
          <div className="flex flex-col gap-2" data-hidden-note="">
            <p>
              Hidden on this layout: {listed(hidden)}. Show{" "}
              {hidden.length === 1 ? "it" : "them"} again in Source.
            </p>
            {openInSource(
              // The cursor lands on the (first) hidden part itself.
              ["layouts", shownScope, "fixed", hiddenIds[0] ?? ""],
              "Open in Source",
            )}
          </div>
        ) : null}
        {sharedHere.length ? (
          <div className="flex flex-col gap-2" data-shared-note="">
            <p>
              {listed(sharedHere.map(({ entry }) => entry.zone.label))}{" "}
              {sharedHere.length === 1 ? "is" : "are"} shared with{" "}
              {sharedWith.length ? listed(sharedWith) : "other layouts"} in the
              source, so the Form leaves{" "}
              {sharedHere.length === 1 ? "it" : "them"} in place. Change{" "}
              {sharedHere.length === 1 ? "it" : "them"} in Source.
            </p>
            {openInSource(
              rectPath(sharedHere[0]!.entry.target),
              "Open in Source",
            )}
          </div>
        ) : null}
      </>
    ) : null;

  const placesItself =
    draftSource &&
    facts &&
    part?.inMaster &&
    part.target.layout !== undefined &&
    part.target.zone !== undefined &&
    placesOwn(facts.plain, part.target.layout, part.target.zone);

  // The canvas names the layout; the inspector names what is selected, never the same twice.
  const inspector = (
    <InspectorPanel
      title={
        zone ? zone.label : shownScope === "master" ? "Master parts" : "Layout"
      }
      hasSelection
      selectionKey={part?.key ?? shownScope}
      width="16rem"
    >
      <div className="flex flex-col gap-4">
        {spliceNote}
        {zone && part ? (
          editable ? (
            <div className="grid grid-cols-2 gap-3" data-geometry="">
              {(
                [
                  ["Left edge", "x"],
                  ["Top edge", "y"],
                  ["Width", "w"],
                  ["Height", "h"],
                ] as const
              ).map(([label, key]) => (
                <GeometryField
                  key={key}
                  label={label}
                  value={zone.rect[key]}
                  onCommit={(value, how) => {
                    const { rect, clamped } = clampGeometry(
                      zone.rect,
                      key,
                      value,
                    );
                    // A typed value is one step; arrow steps in one field group like nudges.
                    placePart(
                      part,
                      rect,
                      how === "stepped"
                        ? `field:${shownScope}:${part.key}:${key}`
                        : null,
                    );
                    return clamped;
                  }}
                />
              ))}
              <p className="col-span-2 text-caption text-muted-foreground">
                Canvas pixels on the 1920 × 1080 slide.
              </p>
              {draftSource && part.inMaster && shownScope !== "master" ? (
                <div
                  className="col-span-2 flex flex-col gap-2 text-caption text-muted-foreground"
                  data-override=""
                >
                  <p>
                    {placesItself
                      ? "A master part this layout places itself."
                      : "A master part. Moving it here places it on this layout only."}
                  </p>
                  {placesItself && writable ? (
                    <Button
                      size="sm"
                      variant="outline"
                      className="self-start"
                      onClick={() => resetPart(part)}
                      data-reset-part=""
                    >
                      <RotateCcw aria-hidden="true" />
                      Use the master’s place
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : (
            <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-body tabular-nums">
              {(
                [
                  ["Left edge", zone.rect.x],
                  ["Top edge", zone.rect.y],
                  ["Width", zone.rect.w],
                  ["Height", zone.rect.h],
                ] as const
              ).map(([label, value]) => (
                <div key={label}>
                  <dt className="text-caption text-muted-foreground">
                    {label}
                  </dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          )
        ) : (
          <div className="flex flex-col gap-3 text-caption text-muted-foreground">
            <p data-inspector-note="">
              {editable
                ? "Select a part on the canvas to place it exactly."
                : readOnly
                  ? "Published versions are read-only. A part’s place shows here in the draft."
                  : draftSource
                    ? // A draft's page: the page to read, a phone or a reader of someone else's draft.
                      draftSource.mayEdit && !phone
                      ? "Choose Edit to place parts."
                      : "Only this draft’s editors place parts."
                    : "Only design owners place parts. Ask one of them to change this layout."}
            </p>
            {editable ? (
              <ul className="flex flex-col gap-1.5">
                <li>
                  <Kbd>←</Kbd> <Kbd>→</Kbd> <Kbd>↑</Kbd> <Kbd>↓</Kbd> move 1 px
                </li>
                <li>
                  <Kbd>Shift</Kbd> with arrows: 10 px
                </li>
                <li>
                  <Kbd>Alt</Kbd> with arrows: resize
                </li>
                <li>
                  <Kbd>Esc</Kbd> cancels a drag
                </li>
              </ul>
            ) : null}
            {sourceNotes}
            {draftSource && facts && shownScope === "master" ? (
              <StoryTokens
                plain={facts.plain}
                theme={themeByToken}
                editable={writable}
                onToken={setToken}
                onFont={setFont}
              />
            ) : null}
          </div>
        )}
      </div>
    </InspectorPanel>
  );

  const layerRects: LayerRect[] = placeable
    .map((entry) => ({
      id: entry.key,
      rect: entry.zone.rect,
      label: `${entry.zone.label}: left ${entry.zone.rect.x}, top ${entry.zone.rect.y}, ${entry.zone.rect.w} by ${entry.zone.rect.h}`,
      locked: Boolean(draftSource && shareOf(entry.target)),
      data: { "data-zone": entry.zone.id } as Record<`data-${string}`, string>,
    }))
    // The larger part lies under the smaller, so each stays in reach of the pointer.
    .sort((a, b) => b.rect.w * b.rect.h - a.rect.w * a.rect.h);
  const guided = new Set(
    writable
      ? layerRects.filter((entry) => !entry.locked).map((entry) => entry.id)
      : [],
  );

  /** Draws a part's live place while it is dragged (by ref: no render per pointer move). */
  const preview = (id: string, rect: Rect | null) => {
    const element = slideRef.current?.querySelector<HTMLElement>(
      `[data-part="${CSS.escape(id)}"]`,
    );
    const shown = rect ?? parts.find((entry) => entry.key === id)?.zone.rect;
    if (!element || !shown) return;
    element.style.left = `${shown.x}px`;
    element.style.top = `${shown.y}px`;
    element.style.width = `${shown.w}px`;
    element.style.height = `${shown.h}px`;
  };

  const layer = (
    <RectLayer
      rects={layerRects}
      frame={CANVAS}
      scale={scale}
      offset={{ left: 0, top: 0 }}
      selectedId={part && placeable.includes(part) ? part.key : null}
      onSelect={(id) => {
        setSelected(id);
        setNote(null);
      }}
      onCommit={(id, rect, change) => {
        const target = placeable.find((entry) => entry.key === id);
        if (!target) return;
        // A run of nudges on one part is one undo step (sealed on blur or after a pause).
        return placePart(
          target,
          rect,
          change.handle === "nudge" ? `nudge:${shownScope}:${id}` : null,
        );
      }}
      onPreview={preview}
      editable={writable}
      extraTargets={MARGIN_TARGET}
      lockedHint={sharedHint}
      help="Drag to move, or a handle to resize. Arrow keys move it by 1 px, with Shift by 10; Alt and an arrow key resizes it. Escape cancels a drag."
      layerId="story-design-selection"
    />
  );

  const canvas = (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-3",
        // A phone's tab is one scroller (round 7): the canvas is read-only content inside it.
        phone ? "" : "h-full min-h-0 flex-1 overflow-auto p-4",
      )}
    >
      {/* A wide, short pane fits the slide by its height and centres it: the heading and its
          action stay with the slide they name. */}
      <div
        className={cn(
          "flex min-w-0 flex-col gap-3",
          !phone && "max-w-full self-center",
        )}
        style={
          !phone && canvasSize.width > 0
            ? { width: CANVAS.width * scale + 2 }
            : undefined
        }
        data-canvas-heading=""
      >
        {/* As tall as its button in every mode, so the slide never moves between View and Edit. */}
        <div className="flex min-h-8 flex-wrap items-center justify-between gap-2">
          <span className="flex min-w-0 flex-wrap items-center gap-2">
            <h2 className="text-subtitle text-foreground">
              {shownScope === "master" ? "Master" : layoutTitle(shownScope)}
            </h2>
            {shownScope === "master" ? null : (
              <RowCheck
                mark={layoutMark(rowMarks, shownScope)}
                name={layoutTitle(shownScope)}
              />
            )}
          </span>
          <span className="flex items-center gap-2">
            {editable && shownScope !== "master" ? (
              copyBlocked || broken ? (
                <BlockedAction
                  reason={
                    broken
                      ? "The source does not read. Fix it in Source first."
                      : `This layout shares parts with ${
                          listed(copyBlocked!.layouts.map(layoutTitle)) ||
                          "other layouts"
                        } in the source. Copy it in Source.`
                  }
                >
                  <Button size="sm" variant="outline" disabled>
                    <Copy aria-hidden="true" />
                    Duplicate layout
                  </Button>
                </BlockedAction>
              ) : (
                <Button size="sm" variant="outline" onClick={duplicate}>
                  <Copy aria-hidden="true" />
                  Duplicate layout
                </Button>
              )
            ) : null}
          </span>
        </div>
        {broken ? (
          <Alert variant="warning" data-source-broken="">
            <TriangleAlert aria-hidden="true" />
            <AlertTitle>The source does not read</AlertTitle>
            <AlertDescription>
              <p>
                The Form shows the design as it last read and changes nothing
                until the source reads again.
              </p>
              {draftSource?.reveal ? (
                <Button
                  size="sm"
                  variant="outline"
                  className="mt-2"
                  onClick={() => openSource(null)}
                  data-open-source=""
                >
                  <FileCode2 aria-hidden="true" />
                  Fix it in Source
                </Button>
              ) : null}
            </AlertDescription>
          </Alert>
        ) : null}
        {shownScope === "master" ? (
          <p className="text-caption text-muted-foreground">
            The master’s parts appear on every slide. Layouts place their own
            parts around them.
          </p>
        ) : null}
      </div>
      <div
        ref={canvasRef}
        className={cn(
          "w-full",
          // The slide sits right under its heading, centred across only (round 3, finding 2).
          phone ? "" : "grid min-h-0 flex-1 content-start justify-items-center",
        )}
        data-canvas-pane=""
      >
        <div
          className="rounded-sm border border-border"
          onBlurCapture={history.seal}
          // Escape at rest clears the selection (the layer's `useLayer`), here as well as where
          // no shell keymap runs (the Design area's prototype page). The layer stack takes the
          // key once: whichever listener pops it marks it used, and the other leaves it.
          onKeyDown={(event) => {
            if (event.key === "Escape" && part) popTopLayer(event.nativeEvent);
          }}
          // A hovered frame steps its part's guide up (the frame lies over the guide, so the
          // guide's own :hover never fires). Set on the element: no render per pointer move.
          onPointerOver={(event) =>
            markHoveredGuide(slideRef.current, event.target)
          }
          onPointerLeave={() => markHoveredGuide(slideRef.current, null)}
        >
          <SlideCanvas
            model={model}
            scope={shownScope}
            scale={scale}
            interactive={writable}
            guided={guided}
            overlay={layer}
            rootRef={slideRef}
            variables={variables}
          />
        </div>
      </div>
    </div>
  );

  const sourcePane = (
    <div className="flex h-full min-h-0 flex-col" data-source-pane="">
      <div className="min-h-0 flex-1">
        <CodeEditor
          language="yaml"
          value={fixtureSource(design, model)}
          height="100%"
          ariaLabel="Story design source"
          options={{
            readOnly: true,
            wordWrap: "on",
            wrappingIndent: "indent",
            minimap: { enabled: false },
          }}
        />
      </div>
    </div>
  );

  const editBody =
    state === "empty" &&
    !model.layouts.length &&
    shownScope !== "master" ? null : (
      <div className="flex min-h-0 flex-1">
        {phone ? null : (
          <aside className="flex w-60 shrink-0 flex-col overflow-y-auto border-r border-border p-2">
            {rail}
          </aside>
        )}
        {showSource && editable && !draftSource ? (
          <ResizablePanelGroup
            direction="horizontal"
            className="min-h-0 flex-1"
          >
            <ResizablePanel id="canvas" order={1} defaultSize={58} minSize={35}>
              {canvas}
            </ResizablePanel>
            <ResizableHandle withHandle aria-label="Resize the source" />
            <ResizablePanel id="source" order={2} defaultSize={42} minSize={25}>
              {sourcePane}
            </ResizablePanel>
          </ResizablePanelGroup>
        ) : (
          canvas
        )}
        {phone || (showSource && !draftSource) ? null : (
          <div className="flex shrink-0" data-inspector-slot="">
            {inspector}
          </div>
        )}
      </div>
    );

  // A sentence read once: on a phone it scrolls away with each tab, and keeps the screen for it.
  const readOnlyNotice =
    state === "readonly" ? (
      <ReadOnlyNotice version={shortVersion(design.version)}>
        {STORY_NOTICE}
      </ReadOnlyNotice>
    ) : null;
  const phoneTabNotice =
    phone && readOnlyNotice ? (
      <div className="mb-4">{readOnlyNotice}</div>
    ) : null;
  // Versions keep a column for a note only when one of them has a note to put there.
  const anyNote = design.versions.some((version) => version.note);

  return createElement(
    StoryArtworkContext.Provider,
    { value: themeArtworkOf(THEMES, design.theme) },
    <div
      className="flex min-h-0 min-w-0 flex-1 flex-col"
      data-surface="story-design-editor"
    >
      <DesignBar
        trail={trail}
        status={
          <>
            {design.isDefault && !readOnly ? (
              <Badge variant="secondary">Default</Badge>
            ) : null}
            {readOnly ? (
              <Badge variant="outline">
                Published {shortVersion(design.version)}
              </Badge>
            ) : sent ? (
              <Badge variant="info">In review · {proposed}</Badge>
            ) : editable ? (
              <Badge variant="outline" data-draft-badge="">
                Draft {proposed} · {changeSummary(changes)}
              </Badge>
            ) : (
              <Badge variant="outline">
                Version {shortVersion(design.version)}
              </Badge>
            )}
          </>
        }
        actions={
          editable ? (
            <>
              <UndoRedoButtons controls={history} />
              <Toggle
                size="sm"
                variant="outline"
                pressed={showSource}
                onPressedChange={setShowSource}
                aria-label="Show source"
              >
                <Code2 aria-hidden="true" />
                Source
              </Toggle>
              {changes && !sent ? (
                state === "conflict" && !resolved ? (
                  <BlockedAction
                    reason={`Compare your layouts with version ${theirs} first`}
                  >
                    <Button size="sm" disabled>
                      Propose version {proposed}
                    </Button>
                  </BlockedAction>
                ) : (
                  <Button
                    size="sm"
                    onClick={() => {
                      focus.remember();
                      setProposeOpen(true);
                    }}
                  >
                    Propose version {proposed}
                  </Button>
                )
              ) : null}
            </>
          ) : null
        }
      />
      <div className="flex flex-col gap-3 px-4 pt-3 empty:hidden">
        {state === "restricted" ? (
          <RestrictedNotice
            onPropose={() => {
              focus.remember();
              setSuggestOpen(true);
            }}
          />
        ) : null}
        {sendFailed && !sent ? (
          <PartError
            title={`Version ${proposed} was not sent for review`}
            description="Atlas could not reach the design store. Your layouts are kept here; nothing was lost."
            onRetry={() => {
              setSendFailed(false);
              setSent(true);
            }}
          />
        ) : null}
        {sent ? (
          <Alert variant="success">
            <CircleCheck aria-hidden="true" />
            <AlertTitle>Version {proposed} is waiting for review</AlertTitle>
            <AlertDescription>
              Nothing changes for stories until it is published.
            </AlertDescription>
          </Alert>
        ) : null}
        {phone ? null : readOnlyNotice}
        {state === "conflict" && !resolved ? (
          <Alert variant="warning" data-design-notice="conflict">
            <TriangleAlert aria-hidden="true" />
            <AlertTitle>
              {conflictBy?.stories ? (
                <>
                  <PersonName
                    person={conflictBy.stories}
                    line={`Published version ${theirs}`}
                  />{" "}
                  published version {theirs} while you were editing
                </>
              ) : (
                <>Version {theirs} was published while you were editing</>
              )}
            </AlertTitle>
            <AlertDescription>
              <p>
                Your changes will be proposed as {proposed}. They are kept;
                compare them with {theirs} before you propose.
              </p>
              <Button
                size="sm"
                variant="outline"
                className="mt-2"
                onClick={() => {
                  focus.remember();
                  setCompareOpen(true);
                }}
              >
                <GitCompare aria-hidden="true" />
                Compare versions
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}
      </div>
      <Tabs
        value={tab}
        onValueChange={setTab}
        className="flex min-h-0 flex-1 flex-col"
      >
        {/* DG-327 (critic round 2): the page's bar has no Undo of its own, so on a draft's page the
            Form's sits at the end of the tab row, where the theme editor puts its own. The row
            draws the tabs' rule, so it runs under Undo too. */}
        <div className="mt-2 flex min-w-0 items-center gap-1 tabs-underline:border-b tabs-underline:border-rule">
          <TabsList
            className="w-full min-w-0 max-w-full flex-1 px-4! tabs-underline:-mb-px"
            aria-label="Story design views"
          >
            {/* On a draft's page the bar's Edit and Done name the mode; the tab keeps its name. */}
            <TabsTrigger value="edit">
              {draftSource || !editable ? "Layouts" : "Edit"}
            </TabsTrigger>
            <TabsTrigger value="presentation">Presentation</TabsTrigger>
            {globalWaitingDesign && waitingSource ? (
              <TabsTrigger value="waiting">Atlas waiting screen</TabsTrigger>
            ) : null}
            <TabsTrigger value="preview">Preview</TabsTrigger>
            {/* A draft of a design never published has no versions yet: no empty tab. */}
            {design.versions.length ? (
              <TabsTrigger value="versions">Versions</TabsTrigger>
            ) : null}
          </TabsList>
          {draftSource && writable ? (
            <span className="shrink-0 pr-4">
              <UndoRedoButtons controls={history} />
            </span>
          ) : null}
        </div>
        <TabsContent value="edit" className="mt-0 flex min-h-0 flex-1 flex-col">
          {phone && !(state === "empty" && !model.layouts.length) ? (
            <div
              className="relative flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4 [&>*]:shrink-0"
              data-phone-edit=""
            >
              {readOnlyNotice}
              <p className="text-caption text-muted-foreground">
                {/* A draft's page says it in View too: Edit changes nothing on a phone. */}
                {draftSource && !draftSource.mayEdit
                  ? "Only this draft’s editors arrange layouts."
                  : PHONE_RAIL_NOTE}
              </p>
              {rail}
            </div>
          ) : phone ? (
            <div className="overflow-x-auto px-4 pt-3">{rail}</div>
          ) : null}
          {phone &&
          !(state === "empty" && !model.layouts.length) ? null : state ===
              "empty" && !model.layouts.length ? (
            <div className="flex min-h-0 flex-1">
              <aside className="hidden w-60 shrink-0 flex-col border-r border-border p-2 md:flex">
                {rail}
              </aside>
              <div
                className="grid flex-1 place-items-center p-6"
                data-design-empty=""
              >
                <EmptyState
                  icon={<LayoutTemplate aria-hidden="true" />}
                  title="This story design has no layouts yet"
                  description="A layout places the title, text and pictures on a slide. Start from the master’s parts."
                  actions={
                    editable ? (
                      <Button
                        onClick={() => {
                          const first =
                            design.model.layouts[1] ?? design.model.layouts[0];
                          if (!first) return;
                          const next = { ...model, layouts: [first] };
                          history.record();
                          setLocalModel(next);
                          setSent(false);
                          setScope(first.name);
                        }}
                      >
                        <Plus aria-hidden="true" />
                        Add a layout
                      </Button>
                    ) : undefined
                  }
                />
              </div>
            </div>
          ) : (
            editBody
          )}
        </TabsContent>
        <TabsContent
          value="presentation"
          className="relative mt-0 min-h-0 flex-1 overflow-y-auto p-4 sm:p-6"
        >
          {phoneTabNotice}
          <StoryPresentationSettings
            model={model}
            artwork={themeArtworkOf(THEMES, design.theme)}
            variables={variables}
            editable={writable}
            notice={spliceNote}
            onBackground={changeStageBackground}
            onTransition={changeStageTransition}
            motion={motion}
            onMeaning={draftSource ? changeMeaning : undefined}
            preview={
              model.layouts[0] ? (
                <PreviewSlide
                  model={model}
                  layout={
                    model.layouts.find((entry) => entry.name === shownScope) ??
                    model.layouts[0]
                  }
                  variables={variables}
                />
              ) : (
                <StoryCover
                  model={model}
                  variables={variables}
                  label="Master slide preview"
                />
              )
            }
          />
        </TabsContent>
        {globalWaitingDesign && waitingSource ? (
          <TabsContent
            value="waiting"
            className="mt-0 flex min-h-0 flex-1 flex-col"
          >
            <DesignWaitingScreen
              text={waitingSource}
              editable={Boolean(draftSource) && writable}
              phone={phone}
              contentTheme={{
                name: design.theme,
                light: variables,
                dark: variables,
              }}
              onChange={(source) => {
                if (!writable || !draftSource) return;
                writeText(null, ["waitingScreen"], (text, read) =>
                  source === null
                    ? removeWaitingScreen(text, {
                        read: read.plain.waitingScreen,
                      })
                    : setWaitingScreen(text, {
                        source,
                        read: read.plain.waitingScreen,
                      }),
                );
              }}
            />
            {spliceNote}
          </TabsContent>
        ) : null}
        <TabsContent
          value="preview"
          className="relative mt-0 min-h-0 flex-1 overflow-y-auto p-4"
        >
          {phoneTabNotice}
          <ul
            className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))] gap-5"
            aria-label="Every layout"
          >
            {model.layouts.map((layout) => (
              <li key={layout.name} className="flex flex-col gap-1.5">
                <PreviewSlide
                  model={model}
                  layout={layout}
                  variables={variables}
                />
                <span className="text-caption text-muted-foreground">
                  {layout.title}
                </span>
              </li>
            ))}
          </ul>
        </TabsContent>
        <TabsContent
          value="versions"
          className="relative mt-0 min-h-0 flex-1 overflow-y-auto p-4"
        >
          {phoneTabNotice}
          <ol className="flex max-w-3xl flex-col divide-y divide-border">
            {design.versions.map((entry, index) => (
              <li
                key={entry.version}
                className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3"
              >
                <span className="order-1 font-medium sm:w-14 tabular-nums text-foreground">
                  {entry.version}
                </span>
                {entry.note ? (
                  <span className="order-3 min-w-0 shrink grow basis-full text-body sm:order-2 sm:basis-0">
                    {entry.note}
                  </span>
                ) : anyNote ? (
                  <span
                    className="hidden sm:order-2 sm:block sm:grow"
                    aria-hidden="true"
                  />
                ) : null}
                <span className="order-4 sm:order-3 sm:w-60 sm:shrink-0">
                  <PersonLine
                    person={entry.by}
                    detail={entry.when}
                    // `by` is the design's owner; who published it is not known here.
                    place="owner"
                    line="Owner"
                  />
                </span>
                {/* One slot per row, so the person column lines up whether or not a badge shows. */}
                <span
                  className={cn(
                    "order-2 sm:order-4 sm:block sm:w-16",
                    index === 0 ? "" : "hidden",
                  )}
                >
                  {index === 0 ? (
                    <Badge variant="secondary">Latest</Badge>
                  ) : null}
                </span>
              </li>
            ))}
          </ol>
        </TabsContent>
      </Tabs>
      <ProposeDialog
        open={proposeOpen}
        onOpenChange={setProposeOpen}
        onCloseAutoFocus={focus.onCloseAutoFocus}
        version={proposed}
        placeholder="A wider footer so the event name fits."
        changes={changeLines(baseline, model).map((line) => (
          <li
            key={line.name}
            className="flex items-center justify-between gap-3 px-3 py-2"
          >
            <span className="text-body">{line.title}</span>
            <span className="text-caption text-muted-foreground">
              {line.detail}
            </span>
          </li>
        ))}
        onSend={() => {
          setSent(true);
          setSendFailed(false);
          setProposeOpen(false);
        }}
      />
      <SuggestDialog
        open={suggestOpen}
        onOpenChange={setSuggestOpen}
        subject={design.label}
        noun="story design"
        placeholder="The section title sits too close to the footer."
        onCloseAutoFocus={focus.onCloseAutoFocus}
      />
      <Dialog open={compareOpen} onOpenChange={setCompareOpen}>
        <DialogContent
          className="sm:max-w-3xl"
          onCloseAutoFocus={focus.onCloseAutoFocus}
        >
          <DialogHeader>
            <DialogTitle>
              Compare your layouts with version {theirs}
            </DialogTitle>
            <DialogDescription>
              Both versions side by side. Keeping yours applies your changes on
              top of {theirs}; nothing is lost either way.
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="grid gap-4 sm:grid-cols-2">
            {(
              [
                ["Yours", model],
                [
                  `Version ${theirs}`,
                  {
                    ...model,
                    master: model.master.map((entry) =>
                      entry.id === "footer"
                        ? { ...entry, rect: { ...entry.rect, w: 1080 } }
                        : entry,
                    ),
                  },
                ],
              ] as const
            ).map(([label, entry]) => (
              <figure key={label} className="m-0 flex flex-col gap-1.5">
                <figcaption className="text-caption text-muted-foreground">
                  {label}
                </figcaption>
                <div className="overflow-hidden rounded-sm border border-border">
                  <SlideCanvas
                    model={entry}
                    scope={shownScope}
                    scale={0.17}
                    interactive={false}
                    variables={variables}
                  />
                </div>
              </figure>
            ))}
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setCompareOpen(false)}>
              Decide later
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                setResolved(true);
                setCompareOpen(false);
              }}
            >
              Take version {theirs}
            </Button>
            <Button
              onClick={() => {
                setResolved(true);
                setCompareOpen(false);
              }}
            >
              Keep mine on top of {theirs}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>,
  );
}

/**
 * DG-325: a story design's cover as its stored layouts draw it, for the Story designs cards and
 * the overview: its first layout (the cover) over the master, at the card's width.
 */
export function StoryCover({
  model,
  variables,
  label,
}: {
  model: StoryDesignModel;
  variables: Record<string, string>;
  label: string;
}) {
  const [ref, size] = useSize<HTMLSpanElement>();
  const scope = model.layouts[0]?.name ?? "master";
  return (
    <span
      ref={ref}
      className="block aspect-video overflow-hidden"
      role={label ? "img" : undefined}
      aria-label={label || undefined}
      aria-hidden={label ? undefined : true}
      data-story-cover={scope}
    >
      {size.width > 0 ? (
        <SlideCanvas
          model={model}
          scope={scope}
          scale={size.width / CANVAS.width}
          interactive={false}
          variables={variables}
          omitEmpty
        />
      ) : null}
    </span>
  );
}

/** A layout's thumbnail in the rail: 200 px wide, or the column's full width on a phone. */
function RailThumbnail({
  model,
  scope,
  variables,
  active,
  fill,
}: {
  model: StoryDesignModel;
  scope: Scope;
  variables: Record<string, string>;
  active: boolean;
  fill: boolean;
}) {
  const [ref, size] = useSize<HTMLSpanElement>();
  const width = fill ? size.width : 200;
  return (
    <span
      ref={ref}
      data-rail-thumbnail=""
      className={cn(
        "block overflow-hidden rounded-sm border",
        fill && "aspect-video w-full",
        active ? "border-primary" : "border-border",
      )}
    >
      {width > 0 ? (
        <SlideCanvas
          model={model}
          scope={scope}
          scale={width / CANVAS.width}
          interactive={false}
          variables={variables}
        />
      ) : null}
    </span>
  );
}

/** One layout of a story design, drawn as wide as its box (also the review's preview, DG-552). */
export function PreviewSlide({
  model,
  layout,
  variables,
  omitEmpty,
}: {
  model: StoryDesignModel;
  layout: StoryLayout;
  variables: Record<string, string>;
  /** A layout's picture (the Slides page, DG-606): an empty slot draws nothing, as on a card. */
  omitEmpty?: boolean;
}) {
  const [ref, size] = useSize<HTMLDivElement>();
  return (
    <div ref={ref} className="overflow-hidden rounded-sm border border-border">
      <SlideCanvas
        model={model}
        scope={layout.name}
        scale={size.width > 0 ? size.width / CANVAS.width : 0.15}
        interactive={false}
        variables={variables}
        omitEmpty={omitEmpty}
      />
    </div>
  );
}

/**
 * The layout a read screen opens on: the one the design names (`opensOn`, the prototype's
 * fixtures), else its first layout, else the master.
 */
function openingScope(
  design: StoryDesignSummary | undefined,
  model: StoryDesignModel,
): Scope {
  const named = design?.opensOn;
  if (named && model.layouts.some((layout) => layout.name === named))
    return named;
  return model.layouts[0]?.name ?? "master";
}

/** The conflict and part-failure states open on a draft that already moved one part. */
function seededDraft(model: StoryDesignModel, scope: Scope): StoryDesignModel {
  const layout = model.layouts.find((entry) => entry.name === scope);
  const zone = layout?.regions[0];
  if (!layout || !zone) return model;
  return moveZone(model, layout.name, zone.id, {
    ...zone.rect,
    y: zone.rect.y + 24,
  });
}

/** One line per master or layout the draft changed, for the Propose dialog. */
function changeLines(before: StoryDesignModel, after: StoryDesignModel) {
  const lines: { name: string; title: string; detail: string }[] = [];
  const beforeStage = storyStage(before);
  const afterStage = storyStage(after);
  if (JSON.stringify(beforeStage) !== JSON.stringify(afterStage))
    lines.push({
      name: "presentation",
      title: "Presentation",
      detail: "Background or slide transition changed",
    });
  const master = storyChangeCount(
    { master: before.master, layouts: [] },
    { master: after.master, layouts: [] },
  );
  if (master)
    lines.push({
      name: "master",
      title: "Master",
      detail: plural(master, "part moved", "parts moved"),
    });
  for (const layout of after.layouts) {
    const old = before.layouts.find((entry) => entry.name === layout.name);
    if (!old) {
      lines.push({ name: layout.name, title: layout.title, detail: "Added" });
      continue;
    }
    const count = storyChangeCount(
      { master: [], layouts: [old] },
      { master: [], layouts: [layout] },
    );
    if (count)
      lines.push({
        name: layout.name,
        title: layout.title,
        detail: plural(count, "part moved", "parts moved"),
      });
  }
  for (const layout of before.layouts)
    if (!after.layouts.some((entry) => entry.name === layout.name))
      lines.push({ name: layout.name, title: layout.title, detail: "Removed" });
  return lines;
}
