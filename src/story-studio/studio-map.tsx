/**
 * DG-293 S1: the story map on the brand-ui flow canvas (`src/compat/flow`, as the diagram canvas
 * composes it). One card per scene, collapsed sections as cards with three miniatures and a count,
 * expanded sections as frames, edges labelled by meaning with a glyph, route-only transitions
 * dashed. Drag moves a card (`layoutMove`: only its layout entry changes); while a card is
 * dragged, explicit slot markers between the default route's stops are the drop targets (React
 * Flow has no drop target of its own): dropping a stop onto one proposes a reorder (`moveStop`)
 * with its preview instead, and any other card is refused there with the reason at the target,
 * an announcement and "Move to…" (S2 map). A selected card's ports draw a new connection (right
 * continues, down explores) and an edge's arrow end retargets it, each previewed before it
 * applies (`map-drop.ts` decides). Read-only on a phone and for a reader: pan and zoom only.
 *
 * Design review (story design critic, studio @ 91b82065): the map opens fitted (`fitViewport`);
 * edges draw as the diagram flows do (one thin gray line, a small open circle where it leaves, a
 * small arrowhead, kinds told by head and dash, green only for the selected one), and only the
 * meaningful ones carry a label (explore, go-to, an author's label); a detour runs on its own
 * lane under the row with its label by its source (`detourLanes`). A card keeps one height:
 * Open is a double-click or Enter on the selected card (the scene panel's Edit slide too). The
 * cards and edges are one Tab stop with arrow keys between them (`rovingOrder`); a selected
 * card's arrow keys move it and the move is saved when the key is let go; Enter on a port
 * connects from the keyboard (arrow keys choose the card, Enter connects, Escape cancels).
 */
import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Skeleton,
  TooltipProvider,
  cn,
} from "@elabs-ai/components-ui";
import {
  ArrowRight,
  ChartLine,
  CornerDownRight,
  Ellipsis,
  Minus,
  Pencil,
  GripVertical,
  Link2,
  PenLine,
  Plus,
  PanelRightOpen,
  LogOut,
  TriangleAlert,
  X,
  FileText,
  Forward,
  Image as ImageIcon,
  Layers,
  Maximize2,
  Minimize2,
  MonitorPlay,
  Presentation,
  Route as RouteIcon,
  Shapes,
  Video,
  Workflow,
  Crosshair,
  CircleDot,
} from "lucide-react";
import {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type FocusEvent as ReactFocusEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import {
  CanvasShell,
  FLOW_EDGE_DEFAULTS,
  FlowEdgeLabel,
  FlowEdgePath,
  FlowNodeCard,
  FlowPlaceholderCard,
  Handle,
  Position,
  ZoomControls,
  getSmoothStepPath,
  useReactFlow,
  type Edge,
  type EdgeChange,
  type EdgeProps,
  type CanvasShellProps,
  type Node,
  type NodeChange,
  type NodeProps,
} from "../compat/flow";
import {
  EdgeCommentPin,
  MapCommentMenu,
  MapCommentPin,
  mapCardTarget,
  mapEdgeTarget,
  useThreadPlace,
} from "../comments/story-comments";
import {
  connectionAnchorOf,
  isStoryId,
  sceneAnchorOf,
} from "../comments/story-anchors";
import type { ContextTarget } from "../interaction/context-targets";
import type {
  StoryScene,
  StorySceneType,
  StorySection,
} from "../../server/managed/story-envelope.mjs";
import {
  parsePresentation,
  type PresentationSourceSlide,
} from "../../server/managed/story-source.mjs";
import { DASH, FLOW_STROKE, edgeMarkers } from "../edges/edge-style";
import { useStore, ViewportPortal } from "@xyflow/react";
import { flushSync } from "react-dom";
import type { FlowKind } from "../edges/data-flow-edge-data";
import { FlowSourceDot } from "../edges/flow-source-dot";
import { applyStoryOperations } from "../spec/story-ops/story-ops";
import { motionMs, prefersReducedMotion } from "../motion";
import { DotGround } from "../ground/dot-ground";
import {
  OWNERSHIP_NAMES,
  sceneFace,
  sectionFace,
  type CardFace,
  type CardOwnership,
} from "./card-preview";
import { CardSchematic } from "./card-schematic";
import type {
  StudioContext,
  StudioExtensions,
  StudioInsertPoint,
  StudioIssue,
} from "./extensions";
import {
  cardIssues,
  panToShow,
  connectDrop,
  detourLanes,
  emptyViewport,
  fitViewport,
  blockDrop,
  gapShift,
  GLIDE_FRAME_MS,
  GLIDE_RUNG,
  glideEase,
  type GlideClock,
  handoverAt,
  type Handover,
  insertGaps,
  leavesRoute,
  leavesRouteWords,
  onRoute,
  portPoint,
  reconnectDrop,
  tickGlide,
  RESTRICTED_NAME,
  rovingOrder,
  slotDrop,
  type MapDecision,
} from "./map-drop";
import { WithTooltip } from "../shell/with-tooltip";
import {
  FLOW_SCENE_MIME,
  flowDrop,
  flowDropTarget,
  flowLink,
  flowMove,
  flowRemoveStop,
  flowToggleOptional,
  type FlowDropTarget,
} from "./flow-route";
import { deleteConnection } from "./connection-panel";
import { connectionView } from "./route-model";
import {
  FLOW,
  FLOW_ZOOM,
  NAVIGATOR,
  flowSlotAt,
  flowViewport,
  navigatorGraph,
  navigatorLayout,
  navigatorViewport,
  stopBox,
  type StationGeometry,
  type NavigatorDetour,
  type NavigatorLayout,
  type NavigatorStop,
} from "./navigator-layout";
import {
  CARD,
  CARD_ROWS,
  COMPACT_ZOOM,
  EDGE_NAMES,
  FRAME,
  SCENE_TYPE_NAMES,
  ancestorsOf,
  gotoLane,
  mapGraph,
  nearestSlot,
  lockProps,
  routeName,
  routeSlots,
  slotTarget,
  titleOf,
  type EdgeKind,
  type MapCard,
  type MapEdge,
  type MapFrame,
  type MapGraph,
  type MapView,
  type RouteSlot,
} from "./studio-model";
import {
  refusalSentence,
  STUDIO_MESSAGES,
  studioActions,
  studioState,
  useStudioState,
} from "./studio-store";
import { studioRefusedToast, studioUndoToast } from "./studio-toast";
import { isOwnedSection } from "./section-model";
import {
  FRAME_HANDLE,
  FrameMenu,
  FrameTitle,
  GroupBarNode,
  GroupProvider,
  SectionFocusHandover,
  dragPoint,
  draggedId,
  sectionPress,
  useFrameMotion,
  useSectionGroups,
  type SectionPress,
} from "./studio-groups";
import "./studio-groups.css";

export const STUDIO_MAP_LABELS = {
  region: "Story map",
  /** DG-413: a navigator stop's station, read after its name (the number is drawn, not read). */
  station: (n: number) => `stop ${n}`,
  /** DG-413: a navigator stop's place on the route, read after its station (the reader's words). */
  stationState: {
    current: "current",
    visited: "visited",
    ahead: "not visited",
  } as const,
  open: "Open",
  details: "Details",
  after: "After",
  addAfter: "Add a stop after this one",
  expand: "Expand section",
  collapse: "Collapse section",
  focus: "Focus section",
  count: (n: number) => (n === 1 ? "1 stop" : `${n} stops`),
  /** DG-613: the story a scene or a route of another story plays from, after its count. */
  fromStory: (story: string) => `· from ${story}`,
  hidden: "Hidden",
  optional: "Optional",
  detail: "Detail",
  restricted: RESTRICTED_NAME,
  local: "Local",
  shared: "Shared section",
  slot: (n: number) => `Move to stop ${n}`,
  /** The one line above an open gap: where the card lands, or why it cannot. */
  slotShort: (n: number, of: number) => `Drop here · stop ${n} of ${of}`,
  slotRefused: "Cannot move here",
  stop: (n: number) => `Stop ${n}`,
  readOnly: "Open on a larger screen to arrange the map.",
  section: "Section",
  moveTo: "Move to\u2026",
  dismiss: "Dismiss",
  remove: "Remove stop",
  keep: "Keep stop",
  restrictedChoice: "Keep this stop as it is or remove it.",
  restrictedOpen:
    "Content unavailable: this stop cannot be opened with your access.",
  restrictedKept: "Kept the unavailable stop; it stays in the story.",
  restrictedRemove: "Delete the unavailable stop",
  restrictedRemoved: "Deleted the unavailable stop.",
  restrictedRemovePreview: (at: string) =>
    `Delete this unavailable stop${at}, with its connections.`,
  continuePort: "Drag or press Enter to continue to another card",
  /** The right port's name and tooltip (critic round 2, finding 14): a detail scene's onward link. */
  onwardPort: "Draw a link to another stop",
  explorePort: "Drag or press Enter to explore another card",
  linkStart: (port: "right" | "bottom") =>
    `${port === "right" ? "Continue" : "Explore"}: choose the card with the arrow keys and press Enter. Escape cancels.`,
  linkCancelled: "No connection made.",
  more: (n: number) => `${n} more`,
  moveToOutline: (title: string) =>
    `${title} is selected in the outline: use Move earlier or Move later (Alt+Up, Alt+Down) to move it.`,
  moveRestrictedCard: "Move the unavailable card on the map",
  insertHere: (after: string) => `Add a stop after ${after}`,
  addFirst: "Add first stop",
  emptyTitle: "This story has no stops yet",
} as const;

export { SCENE_TYPE_NAMES };

const TYPE_GLYPHS: Record<StorySceneType | "section", typeof Presentation> = {
  slide: Presentation,
  diagram: Workflow,
  illustration: Shapes,
  chart: ChartLine,
  whiteboard: Shapes,
  "document-excerpt": FileText,
  image: ImageIcon,
  demo: MonitorPlay,
  video: Video,
  section: Layers,
};

export function TypeGlyph({
  type,
  className,
}: {
  type: StorySceneType | "section";
  className?: string;
}) {
  const Icon = TYPE_GLYPHS[type] ?? Presentation;
  return (
    <Icon aria-hidden="true" className={cn("size-4 shrink-0", className)} />
  );
}

const EDGE_GLYPHS: Record<EdgeKind, typeof ArrowRight> = {
  continue: ArrowRight,
  explore: CornerDownRight,
  goto: Forward,
  route: RouteIcon,
};

/** What a map node draws with: the studio context and the extensions. */
interface MapContextValue {
  context: StudioContext;
  extensions: StudioExtensions;
  readOnly: boolean;
  navigation: boolean;
  currentScene?: string;
  view: MapView;
  /** L-402 and L-404 as plain sentences, by the card or frame that shows them. */
  issues: ReadonlyMap<string, readonly StudioIssue[]>;
  /** The restricted scenes the author chose to keep (their Remove or Keep choice is answered). */
  kept: ReadonlySet<string>;
  onToggle(section: string, collapsed: boolean, press?: SectionPress): void;
  onFocus(section: string, press?: SectionPress): void;
  onOpen(id: string): void;
  /** Details on a card: selects it, opens its panel and moves focus to the panel's heading. */
  onDetails(id: string): void;
  /** "+ After" on a card: the insertion after it. */
  onInsertAfter(id: string): void;
  /** At low zoom a card shows its type, title and ownership only (`COMPACT_ZOOM`). */
  compact: boolean;
  /** The story's slides, for a slide card's schematic. */
  slides: readonly PresentationSourceSlide[];
  onRemoveRestricted(id: string): void;
  onKeepRestricted(id: string): void;
  onMoveTo(target: string | null, card: string): void;
  onDismissNote(): void;
  /** Enter on a selected card's port: a connection chosen with the keyboard. */
  onStartLink(from: string, port: "right" | "bottom"): void;
  /** DG-413: the navigator's stops and detours by id, when the map draws as one. */
  navigator: NavigatorPlaces | null;
}

interface NavigatorPlaces {
  layout: NavigatorLayout;
  stops: ReadonlyMap<string, NavigatorStop>;
  detours: ReadonlyMap<string, NavigatorDetour>;
  /** The drawing's sizes: `NAVIGATOR`, or `FLOW` for the Flow route (milestone 7). */
  geometry: StationGeometry;
}

const MapContext = createContext<MapContextValue | null>(null);
const useMap = () => useContext(MapContext)!;

type SceneNodeData = { card: MapCard; lifted?: boolean };
type FrameNodeData = { frame: MapFrame; selected: boolean };
type SlotNodeData = {
  slot: RouteSlot;
  active: boolean;
  /** The active slot's meaning in words: the reorder it proposes, or why it refuses the card. */
  hint: string | null;
  /** The hint's one short line above the gap (critic round 2, finding 9). */
  short: string | null;
  refused: boolean;
  /** The gap is open here: the slot is drawn as the card-sized place the card lands in. */
  ghost: boolean;
  /** A gap is open elsewhere: this caret is not drawn (the gap is the cue). */
  muted: boolean;
};
type NoteNodeData = {
  reason: string;
  card: string;
  moveTo: string | null;
  /** A refused drop offers "Move to…"; a refused connection only its reason. */
  move: boolean;
};

function stateBadges(card: MapCard): string[] {
  const out: string[] = [];
  if (card.scene?.hidden) out.push(STUDIO_MAP_LABELS.hidden);
  if (card.optional) out.push(STUDIO_MAP_LABELS.optional);
  if (card.detail) out.push(STUDIO_MAP_LABELS.detail);
  return out;
}

function SectionBadge({ section }: { section: StorySection }) {
  const { extensions, context } = useMap();
  if (extensions.sectionBadge)
    return <>{extensions.sectionBadge(section, context)}</>;
  return (
    <OwnershipBadge
      ownership={section.kind === "linked" ? "shared" : "local"}
    />
  );
}

function SectionInputs({ section }: { section: StorySection }) {
  const { extensions, context } = useMap();
  const inputs = extensions.sectionInputs?.(section, context);
  if (!inputs) return null;
  return <div data-slot="studio-section-inputs">{inputs}</div>;
}

/** The sentences on a card or frame: broken (L-402, L-404) and unfinished (the surface's). */
function CardIssues({ id, overlay }: { id: string; overlay?: boolean }) {
  const { issues } = useMap();
  const list = issues.get(id);
  if (!list?.length) return null;
  return (
    <ul
      className={cn(
        "flex flex-col gap-1",
        // On a card the sentences sit over the bottom of its preview band, so the card keeps its
        // size; on a frame they are a row under its header.
        overlay && "absolute inset-x-2 bottom-2 rounded-sm bg-card",
      )}
      data-slot="studio-card-issues"
    >
      {list.map(({ sentence, tone }) => (
        <li
          key={sentence}
          data-slot="studio-card-issue"
          data-tone={tone}
          className={cn(
            "flex items-start gap-1.5 rounded-sm px-1.5 py-1 text-foreground text-meta",
            tone === "warning" ? "bg-warning/10" : "bg-destructive/10",
          )}
        >
          <TriangleAlert
            aria-hidden="true"
            className={cn(
              "mt-0.5 size-3.5 shrink-0",
              tone === "warning" ? "text-warning-text" : "text-destructive",
            )}
          />
          <span className="line-clamp-2">{sentence}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * The side anchors sit at a fixed height (half a card), not at the middle of the drawn card: a
 * card with an issue or a restricted choice is taller, and a middle anchor would move with it and
 * bend the edges along its row at their labels (review carry-over). Ports (`ports`): the selected card's
 * right (continue) and bottom (explore) handles start a connection; every card's left and top
 * handles take one.
 */
function Handles({ id, ports }: { id: string; ports: boolean }) {
  const { onStartLink, readOnly } = useMap();
  // Owner review 2026-11-07: a card's ports show on hover too, so a line can be drawn from any
  // card (a detail scene's onward link among them) without selecting it first. The keyboard
  // still reaches them on the selected card (`ports`).
  const editable = !readOnly;
  const side = { top: CARD.height / 2 };
  /** A port is a button for the keyboard too: Enter or Space starts a connection from it. */
  const keys = (port: "right" | "bottom") =>
    ports
      ? {
          role: "button",
          tabIndex: 0,
          onKeyDown: (event: ReactKeyboardEvent<HTMLDivElement>) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            event.stopPropagation();
            onStartLink(id, port);
          },
        }
      : {};
  const still = prefersReducedMotion();
  // z-10: a port straddles the card's edge, and the card's own positioned bands (the picture) would
  // otherwise paint over its inner half and take its pointer events.
  const port = (visible: boolean) =>
    cn(
      "z-10",
      // A held card draws its ports in: beside a line passing under it, one would claim a
      // connection it does not have (critic r8).
      "in-[.studio-lifted]:!opacity-0",
      !still && editable && "transition-opacity duration-fast ease-standard",
      visible
        ? "!size-3 !border-2 !border-primary !bg-background focus-ring"
        : editable
          ? cn(
              // Critic round 2, finding 14: a card focused from the keyboard shows its ports too.
              // (Not `.react-flow__node` in the variant: Tailwind reads its underscores as spaces.)
              "!size-3 !border-2 !border-primary !bg-background opacity-0 group-hover/card:opacity-100 in-[[data-id]:focus-visible]:opacity-100",
            )
          : "opacity-0",
    );
  return (
    <>
      <Handle
        type="target"
        id="left"
        position={Position.Left}
        isConnectable={ports}
        isConnectableStart={false}
        style={side}
        className="opacity-0"
      />
      <Handle
        type="target"
        id="top"
        position={Position.Top}
        isConnectable={ports}
        isConnectableStart={false}
        className="opacity-0"
      />
      {/* The onward-link port (critic round 2, finding 14): named and with a tooltip whenever
          it can draw, hovered or not, so a detail scene's onward link is discoverable; the
          keyboard instructions are its description. */}
      {editable ? (
        <WithTooltip label={STUDIO_MAP_LABELS.onwardPort} side="right">
          <Handle
            type="source"
            id="right"
            position={Position.Right}
            isConnectable
            isConnectableEnd={false}
            style={side}
            data-slot="studio-port"
            data-port="right"
            aria-description={STUDIO_MAP_LABELS.continuePort}
            className={port(ports)}
            {...keys("right")}
          />
        </WithTooltip>
      ) : (
        <Handle
          type="source"
          id="right"
          position={Position.Right}
          isConnectable={false}
          isConnectableEnd={false}
          style={side}
          data-port="right"
          className={port(false)}
        />
      )}
      <Handle
        type="source"
        id="bottom"
        position={Position.Bottom}
        isConnectable={editable}
        isConnectableEnd={false}
        data-slot={editable ? "studio-port" : undefined}
        data-port="bottom"
        aria-label={ports ? STUDIO_MAP_LABELS.explorePort : undefined}
        title={ports ? STUDIO_MAP_LABELS.explorePort : undefined}
        className={port(ports)}
        {...keys("bottom")}
      />
      <Handle
        type="source"
        id="top-out"
        position={Position.Top}
        isConnectable={false}
        className="opacity-0"
      />
      <Handle
        type="target"
        id="bottom-in"
        position={Position.Bottom}
        isConnectable={false}
        className="opacity-0"
      />
    </>
  );
}

/**
 * Selection and keyboard focus look different (design review): a selected card has a flush 2px
 * green edge; the focus ring stands 2px off the card (`--focus-ring-offset`), so a focused card
 * shows a gap of the canvas between card and ring, and a focused selected card shows both.
 */
/** How far a lifted card draws in (M3). */
const LIFTED_SCALE = 0.94;

const CARD_RING = (selected: boolean | undefined) =>
  cn(
    "group/card flex flex-col p-0 [--focus-ring-offset:2px] hover:shadow-md",
    // A dragged card lifts off the paper (critic round 2, finding 10): the tokens' floating
    // shadow rung, eased on the fast rung; lifted, its scale eases on the same rung (M3). The
    // node is named by `data-id`: Tailwind reads the underscores of `.react-flow__node` as
    // spaces, and the pointer stays over the card, so the shadow outranks `hover:shadow-md`. The
    // grabbing cursor is React Flow's on the node, which the card inherits; its head asks for its
    // own (CardHead).
    "transition-[box-shadow,scale] duration-fast ease-standard motion-reduce:transition-none in-[[data-id].dragging]:!shadow-lg in-[.studio-lifted]:!shadow-lg",
    selected && "border-primary ring-1 ring-primary",
  );

/** The source a card's content comes from, as an icon and its name (spec §3), never colour alone. */
function OwnershipBadge({ ownership }: { ownership: CardOwnership }) {
  const Icon = ownership === "local" ? PenLine : Link2;
  return (
    <span
      data-slot="studio-card-ownership"
      data-ownership={ownership}
      className="flex items-center gap-1 text-muted-foreground"
    >
      <Icon aria-hidden="true" className="size-3" />
      {OWNERSHIP_NAMES[ownership]}
    </span>
  );
}

/**
 * A card's head strip (36px): the drag grip, the type glyph and name, the route stop number
 * (the map's order, as before the card redesign), the ownership.
 */
function CardHead({
  type,
  name,
  owner,
  stop = null,
  current = false,
}: {
  type: StorySceneType | "section";
  name: string;
  owner: ReactNode;
  stop?: number | null;
  current?: boolean;
}) {
  const { readOnly } = useMap();
  return (
    <div
      data-slot="studio-card-head"
      className={cn(
        "flex shrink-0 items-center gap-1.5 border-b px-3 text-meta",
        !readOnly && "cursor-grab in-[[data-id].dragging]:cursor-grabbing",
      )}
      style={{ height: CARD_ROWS.head }}
    >
      {!readOnly ? (
        <GripVertical
          aria-hidden="true"
          className="size-3.5 shrink-0 text-muted-foreground"
        />
      ) : null}
      <TypeGlyph type={type} className="size-3.5 text-muted-foreground" />
      <span className="min-w-0 truncate" data-slot="studio-card-type">
        {name}
      </span>
      {stop !== null ? (
        <span
          className="shrink-0 text-muted-foreground"
          data-slot="studio-card-stop"
        >
          · {STUDIO_MAP_LABELS.stop(stop + 1)}
        </span>
      ) : null}
      {current ? (
        <span
          data-slot="studio-current-scene"
          className="ml-auto inline-flex shrink-0 items-center gap-1 text-primary"
        >
          <CircleDot aria-hidden="true" className="size-3.5" />
          Current
        </span>
      ) : (
        <span className="ml-auto shrink-0">{owner}</span>
      )}
    </div>
  );
}

/**
 * The preview band (164px, 16:9, muted): a DG-226 thumbnail when one is given, else the
 * schematic. At compact zoom it takes the whole card below the head (`fill`).
 */
function PreviewBand({
  face,
  scene,
  fill = false,
  children,
}: {
  face: CardFace;
  scene: StoryScene | undefined;
  fill?: boolean;
  children?: ReactNode;
}) {
  const { context, extensions } = useMap();
  const thumbnail =
    scene && !face.restricted
      ? (extensions.sceneThumbnail?.(scene, context) ?? null)
      : null;
  return (
    <div
      data-slot="studio-card-preview"
      data-loading={thumbnail === "loading" || undefined}
      className={
        fill
          ? "relative min-h-0 flex-1 overflow-hidden bg-muted"
          : "relative shrink-0 overflow-hidden border-b bg-muted"
      }
      style={fill ? undefined : { height: CARD_ROWS.preview }}
    >
      <CardSchematic preview={face.preview} />
      {thumbnail === "loading" ? (
        <Skeleton
          data-slot="studio-card-skeleton"
          className="absolute inset-3 rounded-sm"
        />
      ) : thumbnail !== null ? (
        <div className="absolute inset-0">{thumbnail}</div>
      ) : null}
      {children}
    </div>
  );
}

/** The copy block (74px): the title in two lines at most, one summary line. */
function CardCopy({
  title,
  caption,
}: {
  title: ReactNode;
  caption: ReactNode;
}) {
  return (
    <div
      data-slot="studio-card-copy"
      // Clip, not hidden: a hidden row is a scroll box, and focusing a phone's tall inputs button
      // scrolled the card's title out of it. On a phone that target reaches past the row.
      className="shrink-0 overflow-clip px-3.5 pt-3 pb-1 max-sm:overflow-visible"
      style={{ height: CARD_ROWS.copy }}
    >
      {title}
      <div
        data-slot="studio-card-caption"
        className="mt-1 truncate text-caption text-muted-foreground max-sm:overflow-visible"
      >
        {caption}
      </div>
    </div>
  );
}

/** The action row: always there, at a fixed height, so no state grows the card. */
function CardActions({ children }: { children?: ReactNode }) {
  return (
    <div
      data-slot="studio-card-actions"
      className="flex min-h-0 flex-1 items-center justify-between gap-1 px-1.5 pb-1"
    >
      {children}
    </div>
  );
}

/**
 * Compact zoom (spec §3 "Card states", reversed by the owner 2026-11-15: "when zooming out you
 * hide the preview and show the footer, it should be the exact oposit"): the head and the preview
 * only, the preview taking the rest of the card, the card's size unchanged. The title stays for
 * assistive technology.
 */
function CompactTitle({ title }: { title: string }) {
  return (
    <span data-slot="studio-card-compact" className="sr-only">
      {title}
    </span>
  );
}

/**
 * A title still being read (a linked section's source on its way, N3): a skeleton bar, never a
 * fallback name; screen readers hear the place's kind. Still under reduced motion.
 */
export function ReadingTitle({
  title,
  className,
}: {
  title: string;
  className?: string;
}) {
  return (
    <span className="block min-w-0" data-slot="studio-title-reading">
      <Skeleton
        aria-hidden="true"
        className={cn("block motion-reduce:animate-none", className)}
      />
      <span className="sr-only">{title}</span>
    </span>
  );
}

const SceneNode = memo(function SceneNode({
  data,
  selected,
}: NodeProps<Node<SceneNodeData>>) {
  const { card, lifted } = data;
  const {
    context,
    extensions,
    readOnly,
    navigation,
    currentScene,
    kept,
    compact,
    slides,
    onToggle,
    onOpen,
    onDetails,
    onInsertAfter,
    onRemoveRestricted,
    onKeepRestricted,
  } = useMap();
  const ports = Boolean(selected) && !readOnly;
  // Lifted (held, or carried in a held block), the card draws in to 0.94 (the map's stack-enter
  // 0.96, one step further) so the ghost's dashed edge shows round it (M3); eased by CARD_RING.
  const size: CSSProperties = {
    width: card.width,
    height: card.height,
    scale: lifted ? LIFTED_SCALE : undefined,
  };
  if (card.kind === "section" && card.section) {
    const section = card.section;
    // A linked instance draws its source as this session resolves it (DG-294 `linkedSection`):
    // its title and first scenes, or a state that shows neither.
    const linked =
      section.kind === "linked"
        ? (extensions.linkedSection?.(section, context) ?? null)
        : null;
    const face = sectionFace(context.model, section, card.count ?? 0, linked);
    const reading = face.reading === true;
    const shown =
      linked?.state === "available"
        ? {
            ...card,
            miniatures: linked.scenes.slice(0, 3),
            count: linked.scenes.length,
          }
        : card;
    const hidden = linked !== null && linked.state !== "available" && !reading;
    return (
      <FlowNodeCard
        selected={selected}
        data-slot="studio-section-card"
        data-section-id={card.id}
        data-source-state={linked?.state}
        data-compact={compact || undefined}
        className={CARD_RING(selected)}
        style={size}
      >
        <Handles id={card.id} ports={ports} />
        <CardHead
          type="section"
          name={STUDIO_MAP_LABELS.section}
          stop={card.stop}
          owner={<SectionBadge section={section} />}
        />
        <div
          className={
            compact
              ? "relative min-h-0 flex-1 overflow-hidden bg-muted"
              : "relative shrink-0 overflow-hidden border-b bg-muted"
          }
          data-slot="studio-card-preview"
          style={compact ? undefined : { height: CARD_ROWS.preview }}
        >
          {reading ? null : hidden ? (
            <CardSchematic preview={face.preview} />
          ) : (
            <SectionMiniatures
              card={shown}
              slides={
                linked?.state === "available"
                  ? (linked.slides ?? [])
                  : undefined
              }
            />
          )}
          <CardIssues id={card.id} overlay />
        </div>
        {compact ? (
          <CompactTitle title={face.title} />
        ) : (
          <>
            <CardCopy
              title={
                reading ? (
                  <ReadingTitle title={face.title} className="h-4 w-3/4" />
                ) : (
                  <div
                    className="line-clamp-2 font-medium text-body leading-tight"
                    data-slot="studio-section-title"
                  >
                    {face.title}
                  </div>
                )
              }
              caption={
                <span className="flex items-center gap-1">
                  {reading ? (
                    <span
                      className="text-caption text-muted-foreground"
                      data-slot="studio-section-reading"
                    >
                      {face.caption}
                    </span>
                  ) : hidden ? null : (
                    <span data-slot="studio-section-count">
                      {STUDIO_MAP_LABELS.count(shown.count ?? 0)}
                    </span>
                  )}
                  {linked?.state === "available" && linked.source ? (
                    <span
                      className="min-w-0 truncate"
                      data-slot="studio-section-source"
                    >
                      {STUDIO_MAP_LABELS.fromStory(linked.source)}
                    </span>
                  ) : null}
                  <SectionInputs section={section} />
                </span>
              }
            />
            <CardActions>
              {/* Expand shows the section in place; its frame offers Focus and Collapse. */}
              {section.kind === "owned" ? (
                <Button
                  size="sm"
                  variant="ghost"
                  className="nodrag"
                  data-slot="studio-section-expand"
                  onClick={(event) =>
                    onToggle(card.id, false, sectionPress(event))
                  }
                >
                  <Maximize2 aria-hidden="true" />
                  {STUDIO_MAP_LABELS.expand}
                </Button>
              ) : navigation ? null : (
                <DetailsButton id={card.id} onDetails={onDetails} />
              )}
              <AddAfterButton
                id={card.id}
                readOnly={readOnly}
                onInsertAfter={onInsertAfter}
              />
            </CardActions>
          </>
        )}
      </FlowNodeCard>
    );
  }
  const scene = card.scene;
  const type = scene?.type ?? "slide";
  const restricted = Boolean(
    scene && extensions.sceneAccess?.(scene) === "restricted",
  );
  const face = scene
    ? sceneFace(context.model, slides, scene, restricted)
    : missingFace(card.id, context);
  const badges = stateBadges(card);
  const choosing = restricted && !readOnly && !kept.has(card.id);
  return (
    <FlowNodeCard
      selected={selected || currentScene === card.id}
      data-slot="studio-scene-card"
      data-scene-id={card.id}
      aria-current={currentScene === card.id ? "step" : undefined}
      data-scene-type={type}
      data-restricted={restricted || undefined}
      data-compact={compact || undefined}
      className={CARD_RING(selected || currentScene === card.id)}
      style={size}
      onDoubleClick={navigation ? undefined : () => onOpen(card.id)}
    >
      <Handles id={card.id} ports={ports} />
      {/* DG-229: the scene's comment pin, over the card's top right corner. */}
      <MapCommentPin anchor={sceneAnchorOf(card)} />
      <CardHead
        type={type}
        current={currentScene === card.id}
        name={face.typeName}
        stop={card.stop}
        owner={
          face.ownership ? <OwnershipBadge ownership={face.ownership} /> : null
        }
      />
      <PreviewBand face={face} scene={scene} fill={compact}>
        {badges.length ? (
          <div className="absolute top-2 left-2 flex flex-wrap items-center gap-1">
            {badges.map((b) => (
              <Badge key={b} variant="secondary" data-slot="studio-scene-state">
                {b}
              </Badge>
            ))}
          </div>
        ) : null}
        <CardIssues id={card.id} overlay />
      </PreviewBand>
      {compact ? (
        <CompactTitle title={face.title} />
      ) : (
        <>
          <CardCopy
            title={
              <div
                className="line-clamp-2 font-medium text-body leading-tight"
                data-slot="studio-scene-title"
              >
                {face.title}
              </div>
            }
            caption={face.caption}
          />
          <CardActions>
            {choosing ? (
              <div
                role="group"
                aria-label={STUDIO_MAP_LABELS.restrictedChoice}
                data-slot="studio-restricted-choice"
                className="flex items-center gap-1"
              >
                <Button
                  size="sm"
                  variant="outline"
                  className="nodrag"
                  data-slot="studio-restricted-keep"
                  onClick={() => onKeepRestricted(card.id)}
                >
                  {STUDIO_MAP_LABELS.keep}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="nodrag"
                  data-slot="studio-restricted-remove"
                  onClick={() => onRemoveRestricted(card.id)}
                >
                  {STUDIO_MAP_LABELS.remove}
                </Button>
              </div>
            ) : navigation ? null : (
              <DetailsButton id={card.id} onDetails={onDetails} />
            )}
            <AddAfterButton
              id={card.id}
              readOnly={readOnly}
              onInsertAfter={onInsertAfter}
            />
          </CardActions>
        </>
      )}
    </FlowNodeCard>
  );
});

/**
 * Add after: the insertion every entry point opens, after this card or section. A reader has no
 * insertion, so the row keeps only Details (as the head drops its grip).
 */
function AddAfterButton({
  id,
  readOnly,
  onInsertAfter,
}: {
  id: string;
  readOnly: boolean;
  onInsertAfter(id: string): void;
}) {
  if (readOnly) return null;
  return (
    <Button
      size="sm"
      variant="ghost"
      tabIndex={-1}
      data-slot="studio-card-add-after"
      aria-label={STUDIO_MAP_LABELS.addAfter}
      title={STUDIO_MAP_LABELS.addAfter}
      className="nodrag text-muted-foreground"
      onClick={() => onInsertAfter(id)}
    >
      <Plus aria-hidden="true" />
      {STUDIO_MAP_LABELS.after}
    </Button>
  );
}

/** A card whose scene the story no longer has (mid-removal): its kind-and-position name. */
function missingFace(id: string, context: StudioContext): CardFace {
  return {
    type: "slide",
    typeName: SCENE_TYPE_NAMES.slide,
    ownership: null,
    preview: { kind: "unavailable" },
    title: titleOf(context.model, id),
    caption: "",
    restricted: false,
  };
}

/**
 * Details: selects the card and opens its panel (the scene panel; the card stays on the map), with
 * focus on the panel's heading. It always answers: when the panel already shows the card, the panel
 * pulses once (DG-385; the name and the panel icon say what it opens, RS-34 D7).
 */
function DetailsButton({
  id,
  onDetails,
}: {
  id: string;
  onDetails(id: string): void;
}) {
  return (
    <Button
      size="sm"
      variant="ghost"
      tabIndex={-1}
      className="nodrag"
      data-slot="studio-card-details"
      onClick={() => onDetails(id)}
    >
      <PanelRightOpen aria-hidden="true" />
      {STUDIO_MAP_LABELS.details}
    </Button>
  );
}

/**
 * A collapsed section's band: one mini preview per member scene up to three (its own schematic,
 * scaled down, and its title); with more members, two and a "+N" tile, so the tiles always add up
 * to the count the card states. A restricted member shows nothing of its content.
 */
function SectionMiniatures({
  card,
  slides: own,
}: {
  card: MapCard;
  /** A shared section's source slides: its scenes are not this story's. */
  slides?: readonly PresentationSourceSlide[];
}) {
  const { context, extensions, slides: story } = useMap();
  const slides = own ?? story;
  const count = card.count ?? 0;
  const all = card.miniatures ?? [];
  const shown = count > 3 ? all.slice(0, 2) : all;
  const rest = count - shown.length;
  // A tile is a third of the band less its gaps; the schematic is drawn at the card's size and
  // scaled to it.
  const tile = (CARD.width - 24 - 16) / 3;
  const scale = tile / CARD.width;
  // Two members fill the band as three do (critic 2026-11-08: two tiles in three columns left a
  // third of it empty); their tiles are wider, the schematic keeps its proportions.
  const columns = Math.min(
    3,
    Math.max(1, shown.length + (count > 3 && rest > 0 ? 1 : 0)),
  );
  return (
    <ul
      className="grid h-full content-center gap-2 px-3"
      style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
      data-slot="studio-miniatures"
    >
      {shown.map((scene) => {
        const face = sceneFace(
          context.model,
          slides,
          scene,
          extensions.sceneAccess?.(scene) === "restricted",
        );
        return (
          <li
            key={scene.id}
            data-slot="studio-miniature"
            data-scene-type={scene.type}
            className="flex min-w-0 flex-col gap-1"
            title={face.title}
          >
            <div
              aria-hidden="true"
              className="relative min-h-0 flex-auto overflow-hidden rounded-sm border bg-muted"
              style={{ height: "auto" }}
            >
              {/* The schematic is laid out at three times the tile and scaled to a third, so it
                  fills the band's height whole, in the tile's own proportions (C5). */}
              <div
                className="absolute top-0 left-0 origin-top-left"
                style={{
                  width: "300%",
                  height: "300%",
                  transform: "scale(calc(1 / 3))",
                }}
              >
                <CardSchematic preview={face.preview} />
              </div>
            </div>
            <span className="flex min-w-0 items-center gap-1 text-caption text-muted-foreground">
              <TypeGlyph type={scene.type} className="size-3" />
              <span className="min-w-0 truncate leading-tight">
                {face.title}
              </span>
            </span>
          </li>
        );
      })}
      {count > 3 && rest > 0 ? (
        <li
          data-slot="studio-miniatures-more"
          title={STUDIO_MAP_LABELS.more(rest)}
          className="flex items-center justify-center self-start rounded-sm border bg-card text-muted-foreground text-meta tabular-nums"
          style={{ height: CARD_ROWS.preview * scale }}
        >
          +{rest}
        </li>
      ) : null}
    </ul>
  );
}

const FrameNode = memo(function FrameNode({
  data,
}: NodeProps<Node<FrameNodeData>>) {
  const { frame, selected } = data;
  const { context, onToggle, onFocus, onOpen, navigation, view } = useMap();
  const focused = view.focus === frame.id;
  const motion = useFrameMotion(frame.id);
  const title = titleOf(context.model, frame.id);
  const owned = isOwnedSection(context.model, frame.id);
  return (
    <div
      data-slot="studio-section-frame"
      data-section-id={frame.id}
      data-focused={focused || undefined}
      data-selected={selected || undefined}
      data-motion={motion}
      className="studio-section-frame rounded-lg border border-dashed border-border bg-muted/40"
      style={
        {
          width: frame.width,
          height: frame.height,
          // Collapse closes the frame onto its first card's place, where the stack then stands
          // (studio-groups.css, studio-group-frame-out).
          "--stack-top": `${FRAME.top}px`,
          "--stack-left": `${FRAME.pad}px`,
          "--stack-right": `${Math.max(0, frame.width - FRAME.pad - CARD.width)}px`,
          "--stack-bottom": `${Math.max(0, frame.height - FRAME.top - CARD.height)}px`,
        } as CSSProperties
      }
    >
      {/* DG-293: the header is the frame's drag handle (studio-groups.tsx moves the group). It takes
          focus from the pointer, as a card does when held, so the keyboard's Undo works straight
          after a drop; the Tab order passes it by, and it draws no ring. */}
      <div
        data-slot={FRAME_HANDLE}
        tabIndex={-1}
        className="studio-section-frame-handle flex items-center gap-2 px-3 py-2 text-body outline-none"
      >
        <TypeGlyph type="section" className="text-muted-foreground" />
        {navigation ? (
          <WithTooltip label={`Go to section: ${title}`}>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              data-slot="studio-section-navigate"
              className="pointer-events-auto nodrag min-w-0"
              onClick={() => onOpen(frame.id)}
            >
              <ArrowRight aria-hidden="true" />
              <span className="truncate">{title}</span>
            </Button>
          </WithTooltip>
        ) : (
          <FrameTitle id={frame.id} title={title} />
        )}
        <SectionBadge section={frame.section} />
        {/* A frame is neither selectable nor draggable, so React Flow turns its pointer events
            off; its buttons take them back. */}
        <span className="pointer-events-auto ml-auto flex gap-1">
          {!focused ? (
            <Button
              size="sm"
              variant="ghost"
              className="nodrag"
              data-slot="studio-section-focus"
              onClick={(event) => onFocus(frame.id, sectionPress(event))}
            >
              <Crosshair aria-hidden="true" />
              {STUDIO_MAP_LABELS.focus}
            </Button>
          ) : null}
          {!focused ? (
            <Button
              size="sm"
              variant="ghost"
              className="nodrag"
              data-slot="studio-section-collapse"
              onClick={(event) => onToggle(frame.id, true, sectionPress(event))}
            >
              <Minimize2 aria-hidden="true" />
              {STUDIO_MAP_LABELS.collapse}
            </Button>
          ) : null}
          {owned ? <FrameMenu id={frame.id} title={title} /> : null}
        </span>
      </div>
      <div className="pointer-events-auto flex flex-col gap-1 px-3">
        <CardIssues id={frame.id} />
        <SectionInputs section={frame.section} />
      </div>
    </div>
  );
});

/**
 * A route slot while a stop is dragged. At rest it is a thin insertion caret between two stops
 * (not a round port). Over the slot whose gap opens (critic round 2, finding 8) it is the place
 * the card lands in: a card-sized ghost with the card's radius, a dashed outline and a faint
 * fill, fading and growing in on the tokens' rung. Its meaning is one short line above the gap
 * (finding 9); the whole sentence stays its accessible description and the status announcement.
 */
/** The room kept between a slot's hint and the map's edge, in screen pixels. */
const HINT_EDGE = 8;
/** Over every node: a held frame is lifted to 1000 and more. */
const SLOT_HINT_Z = 3000;

/**
 * Focus never falls to the page in the studio (critic r11): Cmd+Z and the next Tab go on from where
 * it stands. React Flow's own Escape takes it off what the key was pressed on: a node's handler
 * blurs it a frame later (and selects it, if it was not selected), an edge's blurs it at once. Here
 * Escape only closes something (`story-studio.tsx`), so a node sits this one key out through React
 * Flow's `nokey`, and an edge, which reads no such class, takes its focus straight back.
 *
 * Any key but a Cmd or Ctrl chord also turns `:focus-visible` on for what the pointer focused
 * (Chromium, before the key's first event). A click and Escape should not draw the keyboard's ring
 * and a card's ports, so what took focus without a ring takes it again without one.
 */
const holdEscape = (target: Element) => {
  target.closest(".react-flow__node")?.classList.add("nokey");
};
const releaseEscape = (target: HTMLElement, ringless: boolean) => {
  target.closest(".react-flow__node")?.classList.remove("nokey");
  if (document.activeElement !== target && !target.matches(".react-flow__edge"))
    return;
  if (ringless) target.blur();
  if (document.activeElement !== target)
    target.focus({ preventScroll: true, focusVisible: !ringless });
};

/**
 * A start dot mounts when its card is deselected, with the pointer or focus still on the card and
 * its port still drawn: it takes the mark its card already holds, before it ever paints.
 */
const seatStartDot = (dot: SVGGElement | null) => {
  const id = dot?.dataset.startDot;
  if (!dot || !id) return;
  for (const way of ["hover", "focus"]) {
    const card = `data-port-${way}-card`;
    if (dot.closest(`[${card}]`)?.getAttribute(card) === id)
      dot.setAttribute(`data-port-${way}`, "");
  }
};

/**
 * A card's ports show on hover and on keyboard focus (`port()`), half over the start dots of its
 * lines, so those dots fade out as the ports fade in (critic r8; a selected card's lines draw none
 * at all). Set on the dots rather than through the edge list, which a hover must not rebuild. The
 * card under the pointer is read at every mouseover: one removed under it, by an expand, never
 * says it was left.
 */
function useStartDots(readOnly: boolean) {
  return useMemo(() => {
    const mark = (map: Element, way: "hover" | "focus", id: string | null) => {
      const card = `data-port-${way}-card`;
      if (map.getAttribute(card) === id) return;
      if (id === null) map.removeAttribute(card);
      else map.setAttribute(card, id);
      map.querySelectorAll<SVGGElement>("[data-start-dot]").forEach((dot) => {
        dot.toggleAttribute(
          `data-port-${way}`,
          id !== null && dot.dataset.startDot === id,
        );
      });
    };
    return {
      onMouseOver: (event: ReactMouseEvent<HTMLElement>) => {
        if (readOnly) return;
        const card = (event.target as Element)
          .closest(".group\\/card")
          ?.closest(".react-flow__node");
        mark(
          event.currentTarget,
          "hover",
          card?.getAttribute("data-id") ?? null,
        );
      },
      onMouseLeave: (event: ReactMouseEvent<HTMLElement>) =>
        mark(event.currentTarget, "hover", null),
      onFocusCapture: (event: ReactFocusEvent<HTMLElement>) => {
        if (readOnly) return;
        const target = event.target as Element;
        mark(
          event.currentTarget,
          "focus",
          target.matches(".react-flow__node:focus-visible")
            ? target.getAttribute("data-id")
            : null,
        );
      },
      onBlurCapture: (event: ReactFocusEvent<HTMLElement>) =>
        mark(event.currentTarget, "focus", null),
    };
  }, [readOnly]);
}

const SlotNode = memo(function SlotNode({
  data,
  positionAbsoluteX,
  positionAbsoluteY,
  width,
}: NodeProps<Node<SlotNodeData>>) {
  const [entered, setEntered] = useState(false);
  // B3: the hint stays inside the map's visible edge, never clipped by the pane (or the outline
  // beside it) when the slot sits at the edge: the first slot of a first view, most often.
  const hintRef = useRef<HTMLDivElement>(null);
  const [hintWidth, setHintWidth] = useState(0);
  const hasHint = Boolean(data.active && data.short);
  useLayoutEffect(() => {
    setHintWidth(hasHint ? (hintRef.current?.offsetWidth ?? 0) : 0);
  }, [hasHint, data.short]);
  const hintShift = useStore(
    useCallback(
      (s: { transform: [number, number, number]; width: number }) => {
        if (!hintWidth) return 0;
        const [tx, , zoom] = s.transform;
        const centre = tx + (positionAbsoluteX + (width ?? 0) / 2) * zoom;
        const half = (hintWidth * zoom) / 2;
        const left = HINT_EDGE - (centre - half);
        if (left > 0) return left / zoom;
        const right = s.width - HINT_EDGE - (centre + half);
        return right < 0 ? Math.max(right, -s.width) / zoom : 0;
      },
      [hintWidth, positionAbsoluteX, width],
    ),
  );
  useEffect(() => {
    if (!data.ghost) {
      setEntered(false);
      return;
    }
    const frame = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(frame);
  }, [data.ghost]);
  const still = prefersReducedMotion();
  const tone = data.refused ? "destructive" : "primary";
  return (
    <div className="relative size-full">
      <div
        data-slot="studio-route-slot"
        data-slot-index={data.slot.index}
        data-active={data.active || undefined}
        data-refused={(data.active && data.refused) || undefined}
        data-ghost={data.ghost || undefined}
        data-muted={data.muted || undefined}
        aria-label={STUDIO_MAP_LABELS.slot(data.slot.index + 1)}
        aria-description={data.active && data.hint ? data.hint : undefined}
        className={cn(
          "size-full",
          data.ghost
            ? cn(
                "rounded-lg border-2 border-dashed border-primary/60 bg-primary/5",
                !still &&
                  "transition-[opacity,scale] duration-base ease-standard",
                entered || still
                  ? "scale-100 opacity-100"
                  : "scale-95 opacity-0",
              )
            : cn(
                "rounded-full",
                data.active
                  ? tone === "destructive"
                    ? "bg-destructive"
                    : "bg-primary"
                  : "bg-primary/35",
                data.muted && "opacity-0",
              ),
        )}
      />
      {data.active && data.short ? (
        // React Flow lifts a selected node by 1000, so a held frame stands over this slot and its
        // translucent fill paled the hint to 1.69:1 (critic r6). The caret stays in the node, under
        // the lines' pills; its words stand in the layer above every node.
        <ViewportPortal>
          <div
            ref={hintRef}
            data-slot="studio-slot-hint"
            title={data.hint ?? undefined}
            style={{
              position: "absolute",
              left: positionAbsoluteX + (width ?? 0) / 2,
              top: positionAbsoluteY,
              zIndex: SLOT_HINT_Z,
              // On a ghost's top edge, as its legend: above it the hint grazed the line that passes
              // over the gap and read as that line's label (critic r8). Over a caret it stays clear.
              translate: `calc(-50% + ${hintShift}px) ${data.ghost ? "-50%" : "-100%"}`,
            }}
            className={cn(
              "whitespace-nowrap rounded-full border bg-background px-2.5 py-0.5 text-caption font-medium shadow-sm",
              !data.ghost && "-mt-2",
              data.refused
                ? "border-destructive text-destructive-text"
                : "text-foreground",
            )}
          >
            {data.short}
          </div>
        </ViewportPortal>
      ) : null}
      {data.active && data.hint ? (
        <span className="sr-only" data-slot="studio-slot-sentence">
          {data.hint}
        </span>
      ) : null}
    </div>
  );
});

/** A refused gesture's reason at its target, with "Move to…" as the way on. */
const NoteNode = memo(function NoteNode({
  data,
}: NodeProps<Node<NoteNodeData>>) {
  const { onMoveTo, onDismissNote } = useMap();
  return (
    <div
      data-slot="studio-drop-note"
      className="nodrag nopan pointer-events-auto flex w-72 flex-col gap-2 rounded-md border border-destructive bg-background p-3 text-body shadow-md"
    >
      <div className="flex items-start gap-2">
        <TriangleAlert
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0 text-destructive"
        />
        <span className="min-w-0 flex-1" data-slot="studio-drop-reason">
          {data.reason}
        </span>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={STUDIO_MAP_LABELS.dismiss}
          data-slot="studio-drop-dismiss"
          onClick={onDismissNote}
        >
          <X />
        </Button>
      </div>
      {data.move ? (
        <Button
          size="sm"
          variant="outline"
          className="self-start"
          data-slot="studio-drop-move-to"
          onClick={() => onMoveTo(data.moveTo, data.card)}
        >
          {STUDIO_MAP_LABELS.moveTo}
        </Button>
      ) : null}
    </div>
  );
});

type StudioEdgeData = {
  kind: EdgeKind;
  label: string | null;
  /** A go-to along its row: the y of its own lane above the row. */
  lane: number | null;
  /** A detour (`isDetour`): the y of its own lane under the row (`detourLanes`). */
  detour: number | null;
  /** A go-to that leaves the default route: the words that say so ("leaves Main"). */
  leaves: string | null;
  /** A continue from a place off the default route (a detail's onward link): it shows its pill. */
  offRoute: boolean;
  /**
   * The target's name, said by an off-route continue the author did not name, as the route's pills
   * name where they lead (critic 2026-11-08).
   */
  target?: string | null;
  /** The line leaves with its cards: a section closing onto its stack (studio-groups.css). */
  leaving?: boolean;
  /**
   * The line comes in with its cards, a section opening: the later card's place in it (its
   * entry delay, studio-groups.css `--group-index`); null otherwise.
   */
  entering?: number | null;
  /** How long a handed-over line waits for the card it travels to (`enterDelayMs`). */
  delay?: number;
  /** Which of a handed-over line's ends is on a card inside the section. */
  inside?: "source" | "target";
  /** The clock of the transition handing it over (`sectionMotion`). */
  clock?: GlideClock | null;
  /** Its source card shows its ports: the card's port stands where its start dot would. */
  portShown?: boolean;
  /**
   * A line whose lane moves as a section trades places with its stack: from the lane of the side
   * left to the lane of the side arrived at, on that transition's clock (`useLaneGlide`).
   */
  laneGlide?: { from: number; to: number; clock: GlideClock } | null;
  /**
   * A line that crosses the edge of a section closing onto its stack or opening from it
   * (`handover`): the cards it is drawn to (an end that is not handed over keeps the edge's
   * own), while React Flow holds it on the cards it has measured. Its ends travel there.
   */
  drawn?: { source: string; target: string } | null;
  /**
   * While cards are held in a drag: a line with one end held is not drawn (its old pill would
   * peek from under the held card, critic 2026-11-08); a line inside the held group keeps its pill
   * above the dragged frame's fill (the line itself rides its cards' layer).
   */
  held?: "hidden" | "raised" | null;
  /**
   * The + on a line between two stops of the default route (`insertGaps`): its accessible name
   * and the insertion it opens; null on every other line and while a card is dragged.
   */
  insert: { name: string; run(): void } | null;
  onSelect(): void;
};

/**
 * Each map kind drawn as the diagram flow kind with the same head and dash (`src/edges/`,
 * DG-242): continue as `data` (solid, closed head), go-to as `request` (solid, open head),
 * explore as `access` (dashed, open head), a route-only transition as `control` (dotted, closed
 * head). One gray stroke for all; the kind's words and glyph sit in the label.
 */
export const EDGE_FLOW_KIND: Record<EdgeKind, FlowKind> = {
  continue: "data",
  goto: "request",
  explore: "access",
  route: "control",
};
const EDGE_DASH: Record<EdgeKind, string | undefined> = {
  continue: DASH.solid,
  goto: DASH.solid,
  explore: DASH.dashed,
  route: DASH.dotted,
};

/**
 * A path along its own `lane` (above the row for a go-to, under it for a detour): out of the
 * source to the lane, across, and back into the target, its corners rounded.
 */
function lanePath(
  sx: number,
  sy: number,
  tx: number,
  ty: number,
  lane: number,
): string {
  const v = lane >= sy ? 1 : -1;
  const r = Math.max(
    0,
    Math.min(
      12,
      Math.abs(lane - sy) / 2,
      Math.abs(lane - ty) / 2,
      Math.abs(tx - sx) / 2,
    ),
  );
  const dir = tx >= sx ? 1 : -1;
  return [
    `M ${sx} ${sy}`,
    `L ${sx} ${lane - v * r}`,
    `Q ${sx} ${lane} ${sx + dir * r} ${lane}`,
    `L ${tx - dir * r} ${lane}`,
    `Q ${tx} ${lane} ${tx} ${lane - v * r}`,
    `L ${tx} ${ty}`,
  ].join(" ");
}

/**
 * How far along its lane from the source a lane's label stands (a go-to above the row, a detour
 * under it), so it shows by the card it leaves, not halfway along a long jump where it may lie
 * off screen (design review).
 */
const DETOUR_LABEL_RUN = 96;

/**
 * Only an edge that means more than "next" carries a label (design review): an explore, a go-to,
 * or a continue the author named. A plain continue and a route-only transition show no label;
 * their name stays on the edge for assistive technology and in the panel when selected.
 */
export function edgeHasLabel(
  kind: EdgeKind,
  label: string | null,
  offRoute = false,
): boolean {
  if (kind === "route") return false;
  // A continue off the default route (a detail scene's onward link, owner review 2026-11-07) is
  // not the main line's "next": it says what it is.
  return kind !== "continue" || Boolean(label) || offRoute;
}

/** How far above its line the + stands when the line carries a pill, so both stay readable. */
const INSERT_ABOVE_LABEL = 28;

/**
 * The + on the line between two stops (owner review 2026-11-07): shown while the pointer is on
 * the line or on the + itself, or while the line or the + has keyboard focus, fading and scaling
 * in (no motion when motion is reduced). The line is the map's roving Tab stop; while it is
 * focused the + is the next Tab stop, so Tab then Enter inserts from the keyboard. It is the
 * flow package's `FlowButtonEdge` button, placed on the studio's own line.
 */
/** How long an edge's + stays after the pointer leaves the line. */
const INSERT_LINGER_MS = 600;

function EdgeInsert({
  x,
  y,
  hovered,
  focused,
  insert,
}: {
  x: number;
  y: number;
  hovered: boolean;
  focused: boolean;
  insert: { name: string; run(): void };
}) {
  const [over, setOver] = useState(false);
  const [own, setOwn] = useState(false);
  const shown = hovered || focused || over || own;
  const still = prefersReducedMotion();
  return (
    <FlowEdgeLabel x={x} y={y} className="z-20">
      <button
        type="button"
        data-slot="studio-edge-insert"
        data-shown={shown || undefined}
        aria-label={insert.name}
        title={insert.name}
        tabIndex={focused || own ? 0 : -1}
        onPointerEnter={() => setOver(true)}
        onPointerLeave={() => setOver(false)}
        onFocus={() => setOwn(true)}
        onBlur={() => setOwn(false)}
        onClick={(event) => {
          event.stopPropagation();
          insert.run();
        }}
        className={cn(
          "nodrag nopan flex size-6 items-center justify-center rounded-full border border-flow-group-border bg-flow-node text-flow-node-foreground shadow-sm hover:bg-accent hover:text-accent-foreground focus-ring",
          !still &&
            "transition-[opacity,scale,background-color] duration-fast ease-standard",
          shown
            ? "pointer-events-auto scale-100 opacity-100"
            : "pointer-events-none scale-75 opacity-0",
        )}
      >
        <Plus className="size-3.5" aria-hidden="true" />
      </button>
    </FlowEdgeLabel>
  );
}

/**
 * The size of each port React Flow has measured (by side and id), for a card it has not measured
 * yet: its ports are the same size as every other card's, so its lines start where they will stay
 * (critic r4: an opened section's lines sat 5 px off for two frames under reduced motion).
 */
const PORT_SIZES = new Map<string, { width: number; height: number }>();

/**
 * A line's two ends from its cards' current places (`portPoint`): where React Flow has them
 * (dragged, gliding, stepped aside), the side's middle by the card's size, never a port's
 * measured box. A string, so the edge draws again only when an end moves.
 */
function usePortEnds(
  source: string,
  target: string,
  sourceHandle: string | null | undefined,
  targetHandle: string | null | undefined,
): { sx: number; sy: number; tx: number; ty: number } | null {
  const key = useStore(
    useCallback(
      (s: {
        nodeLookup: Map<
          string,
          {
            internals: {
              positionAbsolute: { x: number; y: number };
              handleBounds?: {
                source?:
                  | { id?: string | null; width: number; height: number }[]
                  | null;
                target?:
                  | { id?: string | null; width: number; height: number }[]
                  | null;
              };
            };
            measured: { width?: number; height?: number };
          }
        >;
      }) => {
        const a = s.nodeLookup.get(source);
        const b = s.nodeLookup.get(target);
        if (!a || !b || !sourceHandle || !targetHandle) return null;
        const end = (
          n: NonNullable<typeof a>,
          handle: string,
          side: "source" | "target",
        ) => {
          const port = n.internals.handleBounds?.[side]?.find(
            (h) => h.id === handle,
          );
          const size = `${side}:${handle}`;
          if (port)
            PORT_SIZES.set(size, { width: port.width, height: port.height });
          return portPoint(
            {
              ...n.internals.positionAbsolute,
              width: n.measured.width ?? CARD.width,
              height: n.measured.height ?? CARD.height,
            },
            handle,
            port ?? PORT_SIZES.get(size),
          );
        };
        const p = end(a, sourceHandle, "source");
        const q = end(b, targetHandle, "target");
        return `${p.x} ${p.y} ${q.x} ${q.y}`;
      },
      [source, target, sourceHandle, targetHandle],
    ),
  );
  if (!key) return null;
  const [sx, sy, tx, ty] = key.split(" ").map(Number) as [
    number,
    number,
    number,
    number,
  ];
  return { sx, sy, tx, ty };
}

type LineEnds = { sx: number; sy: number; tx: number; ty: number };

/**
 * A line handed between a section's stack and its cards (review 2026-11-08 r3: its end jumped
 * about 209 px in one frame as the stack took over): when the cards it is drawn to change during
 * a hand-over (`drawn`), its ends travel from where they show to the new cards' ports over the
 * tokens' base rung on `--ease-standard` (`GLIDE_RUNG`, `handoverAt`), following those ports as
 * they move; at once when motion is reduced. Opening, its end inside the section (`inside`) waits
 * for the card it travels to (`delay`, that card's entry delay), so it lands with its card (critic
 * r4); its other end stays on its own card. Any other change of ends is drawn as it is. Its time is
 * the transition's own clock (`clock`, `sectionMotion`), so it stays with the section's fades
 * however long the frames are (review r6).
 */
function useHandover(
  to: LineEnds | null,
  cards: string,
  handingOver: boolean,
  delay: number,
  inside: "source" | "target",
  clock: GlideClock | null,
): LineEnds | null {
  const shown = useRef<LineEnds | null>(null);
  const before = useRef(cards);
  const glide = useRef<(Handover & { clock: GlideClock }) | null>(null);
  const [frame, setFrame] = useState(0);
  const ms = motionMs(GLIDE_RUNG);
  if (cards !== before.current) {
    before.current = cards;
    glide.current =
      handingOver && clock && ms > 0 && shown.current
        ? { from: shown.current, delay, inside, outerAt: to, clock }
        : null;
  }
  if (!handingOver) glide.current = null;
  let out = to;
  let done = false;
  if (glide.current) {
    const step = handoverAt(glide.current, to, glide.current.clock.elapsed, ms);
    out = step.at;
    done = step.done;
  }
  if (out) shown.current = out;
  // A trip over stays known while it is handed over: a reversed expand runs it back.
  const moving =
    glide.current !== null && (!done || glide.current.clock.back === true);
  useEffect(() => {
    if (!moving) return;
    const next = requestAnimationFrame(() => setFrame((f) => f + 1));
    return () => cancelAnimationFrame(next);
  }, [moving, frame]);
  return out;
}

/**
 * A lane on its way between a section's two states (critic r7: a go-to and its pill jumped 38 px
 * in one frame on every toggle, as the lane above the row follows the row's tallest card): over the
 * base rung on `--ease-standard`, on the transition's own clock, so it runs back with the rest. No
 * time when motion is reduced.
 */
function useLaneGlide(
  lane: number | null,
  glide: StudioEdgeData["laneGlide"],
): number | null {
  const [frame, setFrame] = useState(0);
  const ms = motionMs(GLIDE_RUNG);
  const t = glide && ms > 0 ? glideEase(glide.clock.elapsed / ms) : 1;
  const moving = Boolean(glide) && (t < 1 || glide?.clock.back === true);
  useEffect(() => {
    if (!moving) return;
    const next = requestAnimationFrame(() => setFrame((f) => f + 1));
    return () => cancelAnimationFrame(next);
  }, [moving, frame]);
  return glide ? glide.from + (glide.to - glide.from) * t : lane;
}

function StudioEdge({
  id,
  source,
  target,
  sourceHandleId,
  targetHandleId,
  sourcePosition,
  targetPosition,
  selected,
  markerEnd,
  data,
  ...measured
}: EdgeProps<Edge<StudioEdgeData>>) {
  // Routed from the cards' places (critic f6, C7): React Flow's own ends are only the fallback.
  const drawn = data?.drawn ?? null;
  const ends = useHandover(
    usePortEnds(
      drawn?.source ?? source,
      drawn?.target ?? target,
      sourceHandleId,
      targetHandleId,
    ),
    `${drawn?.source ?? source}>${drawn?.target ?? target}`,
    drawn !== null,
    data?.delay ?? 0,
    data?.inside ?? "target",
    data?.clock ?? null,
  );
  const sourceX = ends?.sx ?? measured.sourceX;
  const sourceY = ends?.sy ?? measured.sourceY;
  const targetX = ends?.tx ?? measured.targetX;
  const targetY = ends?.ty ?? measured.targetY;
  const kind = data?.kind ?? "continue";
  const lane = useLaneGlide(
    data?.lane ?? data?.detour ?? null,
    data?.laneGlide ?? null,
  );
  const [smooth, smoothX, smoothY] = getSmoothStepPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    borderRadius: 12,
  });
  const path =
    lane === null ? smooth : lanePath(sourceX, sourceY, targetX, targetY, lane);
  const dir = targetX >= sourceX ? 1 : -1;
  const labelX =
    lane === null
      ? smoothX
      : sourceX +
        dir * Math.min(DETOUR_LABEL_RUN, Math.abs(targetX - sourceX) / 2);
  const labelY = lane === null ? smoothY : lane;
  const leaves = data?.leaves ?? null;
  const Glyph = leaves ? LogOut : EDGE_GLYPHS[kind];
  const name = leaves ? `${EDGE_NAMES[kind]}, ${leaves}` : EDGE_NAMES[kind];
  const label = data?.label && kind !== "route" ? data.label : null;
  const stroke = selected ? FLOW_EDGE_DEFAULTS.selectedStroke : FLOW_STROKE;
  // The edge itself is the keyboard stop and its pill sits in another layer, so the pill
  // follows the edge's focus through this anchor (design review: keyboard users must see the
  // pill's whole meaning, "leaves Main" too).
  const anchor = useRef<SVGGElement>(null);
  const [focused, setFocused] = useState(false);
  // The pointer on the line: the + between two stops shows (owner review 2026-11-07).
  const [hovered, setHovered] = useState(false);
  // The + may sit above the edge's pill, off the line: it stays a moment after the pointer
  // leaves the line or the pill, so the pointer can reach it (and the + then keeps itself shown).
  const linger = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const hover = useMemo(
    () => ({
      enter: () => {
        clearTimeout(linger.current);
        setHovered(true);
      },
      leave: () => {
        clearTimeout(linger.current);
        linger.current = setTimeout(() => setHovered(false), INSERT_LINGER_MS);
      },
    }),
    [],
  );
  useEffect(() => {
    const edge = anchor.current?.closest(".react-flow__edge");
    if (!edge) return;
    const on = () => setFocused(edge.matches(":focus-visible"));
    const off = () => setFocused(false);
    edge.addEventListener("focus", on);
    edge.addEventListener("blur", off);
    edge.addEventListener("pointerenter", hover.enter);
    edge.addEventListener("pointerleave", hover.leave);
    return () => {
      edge.removeEventListener("focus", on);
      edge.removeEventListener("blur", off);
      edge.removeEventListener("pointerenter", hover.enter);
      edge.removeEventListener("pointerleave", hover.leave);
      clearTimeout(linger.current);
    };
  }, [hover]);
  const expanded = Boolean(selected) || focused;
  const offRoute = data?.offRoute ?? false;
  const pill = edgeHasLabel(kind, label, offRoute);
  const text = label ?? (offRoute ? (data?.target ?? null) : null);
  const insert = data?.insert ?? null;
  // Opening, a line inside the section comes in with the later of its cards (studio-groups.css).
  const entering = data?.entering ?? null;
  const enter =
    entering === null
      ? undefined
      : ({ "--group-index": entering } as CSSProperties);
  return (
    <>
      <g ref={anchor} aria-hidden="true" />
      <g
        data-slot="studio-edge-line"
        data-entering={entering === null ? undefined : true}
        style={enter}
      >
        <FlowEdgePath
          id={id}
          path={path}
          stroke={FLOW_STROKE}
          selected={selected}
          strokeDasharray={EDGE_DASH[kind]}
          markerEnd={markerEnd}
          data-edge-kind={kind}
        />
        {/* A top-out port stays unseen: a go-to keeps its dot on a selected card too. */}
        {data?.portShown && sourceHandleId !== "top-out" ? null : (
          <g
            // Held, the card's port is drawn in: the dot stays, whatever the pointer is over.
            ref={data?.held === "raised" ? undefined : seatStartDot}
            data-start-dot={sourceHandleId === "top-out" ? undefined : source}
          >
            <FlowSourceDot at={{ x: sourceX, y: sourceY }} stroke={stroke} />
          </g>
        )}
      </g>
      {/* DG-229: the connection's comment pin, below its label point. */}
      <EdgeCommentPin
        anchor={
          kind !== "route" && isStoryId(id)
            ? connectionAnchorOf({ connection: { id } })
            : null
        }
        x={labelX}
        y={labelY}
      />
      {insert ? (
        <EdgeInsert
          x={labelX}
          y={pill ? labelY - INSERT_ABOVE_LABEL : labelY}
          hovered={hovered}
          focused={focused}
          insert={insert}
        />
      ) : null}
      {pill ? (
        <FlowEdgeLabel
          x={labelX}
          y={labelY}
          onPointerEnter={insert ? hover.enter : undefined}
          onPointerLeave={insert ? hover.leave : undefined}
          className={cn(
            "hover:z-10 focus-within:z-10",
            // Above the dragged frame (4) and its cards' fill, below the held cards (5+).
            data?.held === "raised" && "z-5",
          )}
        >
          {/* At rest the pill fits the gap between its two cards (--pill-room: STEP.x 501
              less CARD.width 292 less PILL_INSET each side), so a row edge's pill never covers
              its cards; a longer label is cut there, its full text the accessible name and
              tooltip, and shown in full on hover and in the panel when the edge is selected. The edge
              itself is the keyboard stop (one Tab stop for the map), so the label is a pointer
              target only; on touch it has a 44px hit area. */}
          <button
            type="button"
            tabIndex={-1}
            style={
              {
                "--pill-room": `${Math.max(
                  PILL_MIN_ROOM,
                  Math.abs(targetX - sourceX) - 2 * PILL_INSET,
                )}px`,
                ...enter,
              } as CSSProperties
            }
            data-slot="studio-edge-label"
            data-edge-kind={kind}
            data-edge-id={id}
            data-leaving={data?.leaving || undefined}
            data-entering={entering === null ? undefined : true}
            data-held={data?.held ?? undefined}
            data-leaves-route={leaves ? true : undefined}
            data-expanded={expanded || undefined}
            aria-label={text ? `${name}: ${text}` : name}
            aria-pressed={selected ?? false}
            title={text ? `${name} · ${text}` : name}
            onClick={() => data?.onSelect()}
            className={cn(
              "group pointer-events-auto relative inline-flex items-center gap-0.5 rounded-full border bg-background px-1.5 py-0.5 text-meta font-normal tracking-normal text-muted-foreground outline-none hover:max-w-80 focus-visible:max-w-80 focus-ring",
              // Critic round 2, finding 17: a pill is as wide as the room its line has. A down
              // edge and a lane (a go-to above the row, a detour under it) have the gap between
              // two rows (256px); a row edge has the gap between its two cards less 3px each
              // side, so a label that fits there ("Continue · See it live") shows whole. A longer
              // one is cut at rest, whole on hover and focus, its full text the tooltip.
              // The label is 12px (meta size) at the caption weight, with a 6px inset and a 2px gap
              // (owner 2026-11-23): at caption size "Continue · The architecture" was cut by 5px;
              // now it shows whole (181px) and clears both cards by 12px.
              sourcePosition === "bottom" || lane !== null
                ? "max-w-64"
                : "max-w-(--pill-room)",
              "pointer-coarse:before:absolute pointer-coarse:before:inset-x-0 pointer-coarse:before:top-1/2 pointer-coarse:before:h-11 pointer-coarse:before:min-w-11 pointer-coarse:before:-translate-y-1/2 pointer-coarse:before:content-['']",
              selected && "border-primary text-foreground",
            )}
          >
            <Glyph aria-hidden="true" className="size-3 shrink-0" />
            {/* "leaves Main" would take the room the destination needs at rest, so it shows on
                hover, while its edge is focused or selected, and always on touch, where there is
                no hover (it stays in the accessible name and the tooltip). Inside the meaning's
                span, so the comma follows "Go to" with no gap. */}
            <span className="shrink-0" data-slot="studio-edge-meaning">
              {EDGE_NAMES[kind]}
              {leaves ? (
                <span
                  className={cn(
                    "group-hover:inline group-focus-visible:inline pointer-coarse:inline",
                    expanded ? "inline" : "hidden",
                  )}
                  data-slot="studio-edge-leaves"
                >
                  , {leaves}
                </span>
              ) : null}
            </span>
            {text ? (
              <span className="min-w-0 truncate" data-slot="studio-edge-text">
                · {text}
              </span>
            ) : null}
          </button>
        </FlowEdgeLabel>
      ) : null}
    </>
  );
}

/**
 * Right continues, down explores (S3): an explore edge, or any edge to a card below and not to
 * the right of its source, leaves the bottom and enters the top; a go-to along its row runs on
 * its own lane above the row (clear of the explore labels below it); a detour (`isDetour`: an
 * explore that does not go down, a jump back or past the next card along the row) leaves the
 * bottom and enters the target's bottom on its own lane under the row; a line up to a row above
 * enters the target's bottom; the rest run left to right.
 */
function handlesOf(
  kind: EdgeKind,
  source: MapCard | undefined,
  target: MapCard | undefined,
  lane: number | null,
  detour: number | null,
): { sourceHandle: string; targetHandle: string } {
  const down = { sourceHandle: "bottom", targetHandle: "top" };
  if (detour !== null)
    return { sourceHandle: "bottom", targetHandle: "bottom-in" };
  if (kind === "explore") return down;
  if (kind === "goto" && lane !== null)
    return { sourceHandle: "top-out", targetHandle: "top" };
  if (!source || !target)
    return { sourceHandle: "right", targetHandle: "left" };
  if (
    target.y >= source.y + source.height &&
    target.x <= source.x + source.width
  )
    return down;
  // Critic round 2, finding 15: a line up to a card on a row above (a detail scene's onward
  // link back to the main line) enters that card's bottom, so it never runs along the row into
  // the card's left side, where the row's own line and its label pill are.
  if (target.y + target.height <= source.y)
    return { sourceHandle: "right", targetHandle: "bottom-in" };
  return { sourceHandle: "right", targetHandle: "left" };
}

/** Each line's own lane: a go-to's above its row (`gotoLane`), a detour's under it (`detourLanes`). */
function edgeLanes(graph: MapGraph): {
  lanes: Map<string, number | null>;
  detours: Map<string, number | null>;
} {
  const lanes = new Map(
    graph.edges.map((edge) => [
      edge.id,
      edge.kind === "goto" ? gotoLane(graph, edge.source, edge.target) : null,
    ]),
  );
  const onLane = new Set(
    [...lanes].filter(([, lane]) => lane !== null).map(([id]) => id),
  );
  return { lanes, detours: detourLanes(graph, onLane) };
}

/** A section's stack while it trades places with its cards: the map laid out with it closed. */
type Stacked = {
  graph: MapGraph;
  stack: MapCard;
  lanes: Map<string, number | null>;
  detours: Map<string, number | null>;
};

/**
 * A line that crosses the edge of a section trading places with its stack (`handover`): one end on
 * a card inside the section, the other outside. Its counterpart on the closed map (the same
 * connection, or the same kind of line between the stack and the same outside card) gives the
 * stack's end. Closing, React Flow holds it on the cards and it is drawn as the closed map draws
 * it; opening, React Flow holds it on the stack (fading out) and it is drawn to the cards, under
 * its counterpart's id (`as`): a line only the route draws has another id once the section is
 * open (route:se-x>next, route:<last card>>next), and as a new line it was drawn afresh at the
 * cards' port, a jump (review r4). `inside` is its end on a card inside the section. Null for
 * any other line.
 */
function handedOver(
  edge: MapEdge,
  stacked: Stacked | null,
  way: "close" | "open" | undefined,
  here: {
    byId: Map<string, MapCard>;
    lane: number | null;
    detour: number | null;
  },
): {
  held: { source: string; target: string };
  drawn: { source: string; target: string };
  handles: { sourceHandle: string; targetHandle: string };
  lane: number | null;
  detour: number | null;
  as: string;
  inside: string;
  closedLane: number | null;
} | null {
  if (!stacked || !way) return null;
  const closed = new Map(stacked.graph.cards.map((card) => [card.id, card]));
  const outside = [closed.has(edge.source), closed.has(edge.target)];
  if (outside[0] === outside[1]) return null;
  const stack = stacked.stack.id;
  const other =
    stacked.graph.edges.find((e) => e.id === edge.id) ??
    stacked.graph.edges.find(
      (e) =>
        e.kind === edge.kind &&
        e.source === (outside[0] ? edge.source : stack) &&
        e.target === (outside[1] ? edge.target : stack),
    );
  if (!other) return null;
  const ends = (e: MapEdge) => ({ source: e.source, target: e.target });
  const inside = outside[0] ? edge.target : edge.source;
  if (way === "close") {
    const lane = stacked.lanes.get(other.id) ?? null;
    const detour = stacked.detours.get(other.id) ?? null;
    return {
      held: ends(edge),
      drawn: ends(other),
      handles: handlesOf(
        other.kind,
        closed.get(other.source),
        closed.get(other.target),
        lane,
        detour,
      ),
      lane,
      detour,
      as: edge.id,
      inside,
      closedLane: lane ?? detour,
    };
  }
  return {
    held: ends(other),
    drawn: ends(edge),
    handles: handlesOf(
      edge.kind,
      here.byId.get(edge.source),
      here.byId.get(edge.target),
      here.lane,
      here.detour,
    ),
    lane: here.lane,
    detour: here.detour,
    as: other.id,
    inside,
    closedLane:
      stacked.lanes.get(other.id) ?? stacked.detours.get(other.id) ?? null,
  };
}

type EmptyNodeData = {
  /** The chooser for the first scene, or null when this author cannot insert (locked). */
  onActivate: (() => void) | null;
};

/**
 * An empty story's map (owner review 2026-11-07): one card-sized "Add first scene" placeholder
 * with the empty state's sentence inside it, the same wording the outline's empty state uses
 * (critic round 2, finding 11). It is the flow package's placeholder through the compat bridge
 * (`FlowPlaceholderCard`, finding 13): its label in the foreground colour at medium weight with a
 * clear + (finding 12), named, and locked for a reader (`lockProps`), with no DOM patching.
 * Clicking it, or Enter or Space on it, opens the insertion (the chooser when one is plugged
 * in); the first scene replaces it.
 */
const EmptyNode = memo(function EmptyNode({
  data,
}: NodeProps<Node<EmptyNodeData>>) {
  const locked = !data.onActivate;
  const { title, ...lock } = lockProps(locked);
  return (
    <div data-slot="studio-empty" className="size-full">
      <FlowPlaceholderCard
        data-slot="studio-add-first"
        title={STUDIO_MAP_LABELS.addFirst}
        caption={STUDIO_MAP_LABELS.emptyTitle}
        tooltip={title}
        onActivate={data.onActivate ?? undefined}
        {...lock}
      />
    </div>
  );
});

/**
 * DG-413: what a navigator node reads after its name: a stop's station and its place on the route
 * (current, visited, not visited); a detour only says it is the current scene.
 */
function navigatorPlaceLabel(
  navigator: NavigatorPlaces,
  id: string,
  currentScene: string | null | undefined,
): string {
  const stop = navigator.stops.get(id);
  if (stop)
    return `, ${STUDIO_MAP_LABELS.station(stop.index + 1)}, ${STUDIO_MAP_LABELS.stationState[stop.state]}`;
  return currentScene === id
    ? `, ${STUDIO_MAP_LABELS.stationState.current}`
    : "";
}

/**
 * DG-413 milestone 7: what the Flow route's stations offer while the story is edited (RS-32 v2
 * `flow-tab.html`, target-14 to target-17): the tools on a frame, the "+" between two stations,
 * the selection the host's inspector shows. Absent (null) on the navigator and read-only Flow.
 */
interface FlowEdit {
  selection: string | null;
  onSelect(id: string | null): void;
  onEdit(id: string): void;
  onRemove(id: string): void;
  onToggleOptional(id: string): void;
  /** The "+" between a station and the next one; null when the story takes no insertion. */
  onInsertAfter: ((id: string) => void) | null;
  onAdd: (() => void) | null;
}

const FlowEditContext = createContext<FlowEdit | null>(null);
/** The Flow route's selection, read-only too (a link's arc, a station's frame). */
const FlowSelectionContext = createContext<string | null>(null);

/** The Flow canvas's words (RS-32 v2 `flow-tab.html`). */
export const FLOW_MAP_LABELS = {
  more: "More",
  remove: "Remove from route",
  optional: "Optional stop",
  essential: "Stop",
  insertHere: "Add a scene here",
  insertAfter: (title: string) => `Add a scene after ${title}`,
  add: "Add scene",
  link: "Drag to a scene to link it",
  zoomOut: "Zoom out",
  zoomIn: "Zoom in",
  fit: "Fit the route",
  zoom: "Zoom",
  detour: "Detour",
  optionalKind: "optional",
} as const;

/** A frame's Edit tool, by the scene's kind ("Edit slide"), as the story page's frames say it. */
function editSceneWords(type: StoryScene["type"] | undefined): string {
  switch (type) {
    case "slide":
      return "Edit slide";
    case "diagram":
      return "Edit diagram";
    case "demo":
      return "Edit demo";
    case "document-excerpt":
      return "Edit excerpt";
    case "illustration":
      return "Edit illustration";
    case "chart":
      return "Edit chart";
    case "whiteboard":
      return "Edit whiteboard";
    case "image":
      return "Edit image";
    case "video":
      return "Edit video";
    default:
      return "Edit scene";
  }
}

/** DG-413 milestone 7: a station's Edit and More tools, top right on its frame, edit only. */
function FlowStationTools({
  id,
  type,
  frameWidth,
  routeStop,
  optional,
  selected,
  edit,
}: {
  id: string;
  type: StoryScene["type"] | undefined;
  frameWidth: number;
  /** Whether the scene is a stop of the route on its own (not drawn from a section). */
  routeStop: boolean | null;
  optional: boolean;
  selected: boolean;
  edit: FlowEdit;
}) {
  const label = editSceneWords(type);
  return (
    <div
      data-slot="flow-station-tools"
      className={cn(
        "nodrag nopan absolute flex items-center gap-0.5 rounded-md bg-background/90 transition-opacity duration-fast ease-standard motion-reduce:transition-none",
        selected
          ? "opacity-100"
          : "opacity-0 group-hover/station:opacity-100 focus-within:opacity-100",
      )}
      style={{
        top: 6,
        right: undefined,
        left: frameWidth - 6 - (routeStop === null ? 28 : 58),
      }}
    >
      <WithTooltip label={label}>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="size-7"
          data-flow-action="edit"
          onClick={(event) => {
            event.stopPropagation();
            edit.onEdit(id);
          }}
        >
          <Pencil aria-hidden />
        </Button>
      </WithTooltip>
      {routeStop === null ? null : (
        <DropdownMenu modal={false}>
          <WithTooltip label={FLOW_MAP_LABELS.more}>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="size-7"
                data-flow-action="more"
                onClick={(event) => event.stopPropagation()}
              >
                <Ellipsis aria-hidden />
              </Button>
            </DropdownMenuTrigger>
          </WithTooltip>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuItem
              data-flow-action="optional"
              disabled={!routeStop}
              onSelect={() => edit.onToggleOptional(id)}
            >
              {optional ? FLOW_MAP_LABELS.essential : FLOW_MAP_LABELS.optional}
            </DropdownMenuItem>
            <DropdownMenuItem
              data-flow-action="remove"
              disabled={!routeStop}
              onSelect={() => edit.onRemove(id)}
            >
              {FLOW_MAP_LABELS.remove}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

/**
 * DG-413 milestone 1: a scene on the navigator (RS-32 v2 target-21, target-24 to target-26). A
 * stop is its thumbnail, its station on the route's line (the number; visited filled, current
 * accent) and its title; a detour is a smaller thumbnail and its title, on the dashed branch its
 * stop draws. No header row, kind tag, buttons or handles to drag from: a click goes there.
 *
 * Milestone 7 draws the Flow route with the same node at the Flow geometry (`FLOW`): numbered
 * stations on a solid line, an optional stop's station hollow, a title and kind under the
 * station, a detour's words beside it, and in edit the tools, the "+" and the link handle.
 */
const StationNode = memo(function StationNode({
  data,
}: NodeProps<Node<SceneNodeData>>) {
  const { card } = data;
  const { context, extensions, currentScene, slides, navigator } = useMap();
  const edit = useContext(FlowEditContext);
  const flowSelection = useContext(FlowSelectionContext);
  const flow = navigator?.geometry === FLOW;
  const stop = navigator?.stops.get(card.id) ?? null;
  const scene = card.scene;
  const restricted = Boolean(
    scene && extensions.sceneAccess?.(scene) === "restricted",
  );
  const face = scene
    ? sceneFace(context.model, slides, scene, restricted)
    : missingFace(card.id, context);
  const current = currentScene === card.id;
  const selected = flow && flowSelection === card.id;
  const geometry = navigator?.geometry ?? NAVIGATOR;
  const frame = stop ? geometry.frame : geometry.detourFrame;
  const { station } = geometry;
  const layout = navigator?.layout;
  const last = layout ? layout.stops[layout.stops.length - 1] : undefined;
  const lowest = stop?.detours.length
    ? navigator?.detours.get(stop.detours[stop.detours.length - 1]!)
    : undefined;
  const stationTop = frame.height + station.gap;
  const optional = Boolean(stop?.optional);
  const kind = SCENE_TYPE_NAMES[scene?.type ?? "slide"];
  const title = restricted ? STUDIO_MAP_LABELS.restricted : face.title;
  return (
    <div
      data-slot="studio-scene-card"
      data-variant="station"
      data-scene-id={card.id}
      data-scene-type={scene?.type ?? "slide"}
      data-restricted={restricted || undefined}
      data-station={stop ? stop.index + 1 : undefined}
      data-station-state={flow ? undefined : stop?.state}
      data-optional={flow && optional ? true : undefined}
      data-selected={selected || undefined}
      data-detour={stop ? undefined : true}
      aria-current={current ? "step" : undefined}
      className="group/station relative"
      style={{ width: card.width, height: card.height }}
    >
      {/* The ends a link's arc is drawn between: never a port to drag from. */}
      <Handle
        type="source"
        id="link-out"
        position={Position.Top}
        isConnectable={false}
        className="opacity-0"
      />
      <Handle
        type="target"
        id="link-in"
        position={Position.Top}
        isConnectable={false}
        className="opacity-0"
      />
      {stop && last && stop.id !== last.id ? (
        <div
          aria-hidden="true"
          data-slot="studio-station-line"
          data-visited={
            (!flow && stop.index < layout!.currentStop) || undefined
          }
          className={cn(
            "absolute h-0.5",
            flow || stop.index < layout!.currentStop
              ? "bg-muted-foreground"
              : "bg-border",
          )}
          style={{
            left: station.inset,
            top: stationTop + station.size / 2 - 1,
            width: geometry.pitch,
          }}
        />
      ) : null}
      {stop && lowest ? (
        <div
          aria-hidden="true"
          data-slot="studio-station-branch"
          className="absolute border-l-[1.5px] border-dashed border-muted-foreground"
          style={{
            left: station.inset - 0.75,
            top: stationTop + station.size,
            height:
              lowest.y +
              geometry.detourFrame.height / 2 -
              (stationTop + station.size),
          }}
        />
      ) : null}
      {stop ? null : (
        // The dashed branch's tick into this detour's picture (target-21, target-24 to -26).
        <div
          aria-hidden="true"
          data-slot="studio-station-tick"
          className="absolute border-t-[1.5px] border-dashed border-muted-foreground"
          style={{
            left: station.inset - geometry.detour.indent,
            top: frame.height / 2 - 0.75,
            width: geometry.detour.indent - station.inset,
          }}
        />
      )}
      <div
        data-slot="studio-station-frame"
        className={cn(
          "relative flex overflow-hidden rounded-lg border bg-muted transition-[border-color,box-shadow] duration-fast ease-standard motion-reduce:transition-none",
          "in-[[data-id]:focus-visible]:outline-2 in-[[data-id]:focus-visible]:outline-offset-2 in-[[data-id]:focus-visible]:outline-ring",
          selected
            ? "border-foreground ring-2 ring-foreground"
            : current
              ? "border-foreground ring-1 ring-foreground"
              : "border-border hover:border-muted-foreground",
        )}
        style={{ width: frame.width, height: frame.height }}
      >
        <PreviewBand face={face} scene={scene} fill />
      </div>
      {edit ? (
        <FlowStationTools
          id={card.id}
          type={scene?.type}
          frameWidth={frame.width}
          routeStop={stop ? stop.stop === card.id : null}
          optional={optional}
          selected={selected}
          edit={edit}
        />
      ) : null}
      {edit ? (
        // The handle on the frame's right edge: dropped on another scene, a link (go-to).
        <WithTooltip label={FLOW_MAP_LABELS.link}>
          <Handle
            type="source"
            id="flow-link"
            position={Position.Right}
            isConnectable
            data-slot="flow-link-handle"
            className="size-3! rounded-full! border-2! border-background! bg-muted-foreground! opacity-0 transition-opacity group-hover/station:opacity-100 focus-visible:opacity-100 motion-reduce:transition-none"
            style={{ left: frame.width, right: "auto", top: frame.height / 2 }}
          />
        </WithTooltip>
      ) : null}
      {stop ? (
        <span
          data-slot="studio-station"
          aria-hidden="true"
          className={cn(
            "absolute flex items-center justify-center rounded-full font-semibold text-meta leading-none tabular-nums",
            flow
              ? selected
                ? "bg-primary text-primary-foreground"
                : optional
                  ? "bg-background text-muted-foreground ring-[1.5px] ring-muted-foreground ring-inset"
                  : "bg-foreground text-background"
              : stop.state === "current"
                ? "bg-primary text-primary-foreground ring-1 ring-foreground"
                : stop.state === "visited"
                  ? "bg-muted-foreground text-background"
                  : "border border-border bg-background text-muted-foreground",
          )}
          style={{
            left: station.inset - station.size / 2,
            top: stationTop,
            width: station.size,
            height: station.size,
          }}
        >
          {stop.index + 1}
        </span>
      ) : null}
      {stop && edit?.onInsertAfter && last && stop.id !== last.id ? (
        <WithTooltip label={FLOW_MAP_LABELS.insertHere}>
          <button
            type="button"
            data-slot="flow-insert"
            aria-label={FLOW_MAP_LABELS.insertAfter(title)}
            className="nodrag nopan absolute flex items-center justify-center rounded-full bg-background text-muted-foreground opacity-0 transition-opacity hover:text-foreground focus-visible:opacity-100 group-hover/station:opacity-100 motion-reduce:transition-none"
            style={{
              left: station.inset + geometry.pitch / 2 - 10,
              top: stationTop + station.size / 2 - 10,
              width: 20,
              height: 20,
            }}
            onClick={(event) => {
              event.stopPropagation();
              edit.onInsertAfter?.(card.id);
            }}
          >
            <Plus aria-hidden className="size-3.5" />
          </button>
        </WithTooltip>
      ) : null}
      {flow ? (
        <div
          data-slot="studio-scene-title"
          className="absolute"
          style={
            stop
              ? { top: stationTop + station.size + 6, left: 0, right: 0 }
              : { top: 0, left: frame.width + 8, right: 0 }
          }
        >
          <span className="line-clamp-2 font-medium text-foreground text-sm leading-snug">
            {title}
          </span>
          <span
            data-slot="flow-scene-kind"
            className="block truncate text-meta text-muted-foreground"
          >
            {stop
              ? `${kind}${optional ? ` · ${FLOW_MAP_LABELS.optionalKind}` : ""}`
              : `${FLOW_MAP_LABELS.detour} · ${kind}`}
          </span>
        </div>
      ) : (
        <div
          data-slot="studio-scene-title"
          className="absolute inset-x-0 truncate text-meta text-muted-foreground"
          style={{
            top: stop ? stationTop + station.size + 2 : frame.height + 2,
          }}
        >
          {title}
        </div>
      )}
    </div>
  );
});

/** DG-413 milestone 7: the Flow route's Add scene tile, after its last station (edit only). */
const FlowAddNode = memo(function FlowAddNode() {
  const edit = useContext(FlowEditContext);
  if (!edit?.onAdd) return null;
  return (
    <WithTooltip label={FLOW_MAP_LABELS.add}>
      <button
        type="button"
        data-slot="flow-add"
        className="nodrag nopan flex items-center justify-center rounded-lg border border-border border-dashed text-muted-foreground transition-colors hover:border-muted-foreground hover:text-foreground motion-reduce:transition-none"
        style={{ width: FLOW.frame.width, height: FLOW.frame.height }}
        onClick={(event) => {
          event.stopPropagation();
          edit.onAdd?.();
        }}
      >
        <Plus aria-hidden className="size-5" />
      </button>
    </WithTooltip>
  );
});

/**
 * DG-413: a link on the navigator, a dotted arc over the line with its label. On the Flow route
 * (milestone 7) it ends in an arrowhead, its label is a pill with the link's icon, and a click on
 * it or the pill selects it (edit), drawn darker while selected.
 */
function LinkArc({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  data,
}: EdgeProps<Edge<{ label: string | null }>>) {
  const { navigator } = useMap();
  const edit = useContext(FlowEditContext);
  const selection = useContext(FlowSelectionContext);
  const geometry = navigator?.geometry ?? NAVIGATOR;
  const flow = geometry === FLOW;
  const selected = flow && selection === id;
  const top = Math.min(sourceY, targetY) - (geometry.linkRoom - 14);
  const r = 6;
  const dir = targetX >= sourceX ? 1 : -1;
  const d = [
    `M ${sourceX} ${sourceY}`,
    `L ${sourceX} ${top + r}`,
    `Q ${sourceX} ${top} ${sourceX + dir * r} ${top}`,
    `L ${targetX - dir * r} ${top}`,
    `Q ${targetX} ${top} ${targetX} ${top + r}`,
    `L ${targetX} ${targetY}`,
  ].join(" ");
  const stroke = selected ? "stroke-foreground" : "stroke-muted-foreground";
  const pill = flow ? (
    <>
      <Link2 aria-hidden className="size-3" />
      {data?.label ? <span>{data.label}</span> : null}
    </>
  ) : null;
  return (
    <>
      <path
        data-slot="studio-link-arc"
        data-selected={selected || undefined}
        d={d}
        className={cn("fill-none", stroke)}
        strokeWidth={selected ? 1.5 : 1}
        strokeDasharray="1 3"
        strokeLinecap="round"
      />
      {flow ? (
        <>
          <path
            data-slot="studio-link-arrow"
            d={`M ${targetX - 4} ${targetY - 7} L ${targetX} ${targetY} L ${targetX + 4} ${targetY - 7}`}
            className={cn("fill-none", stroke)}
            strokeWidth={selected ? 1.5 : 1}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {/* The arc's reach for a pointer: wider than its dots. */}
          <path
            d={d}
            className="react-flow__edge-interaction fill-none"
            strokeOpacity={0}
            strokeWidth={14}
          />
        </>
      ) : null}
      {flow ? (
        <FlowEdgeLabel x={(sourceX + targetX) / 2} y={top}>
          {edit ? (
            <button
              type="button"
              data-slot="studio-link-label"
              data-selected={selected || undefined}
              tabIndex={-1}
              className={cn(
                "nodrag nopan pointer-events-auto inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-meta",
                selected
                  ? "bg-foreground text-background"
                  : "bg-muted text-muted-foreground hover:text-foreground",
              )}
              onClick={(event) => {
                event.stopPropagation();
                edit.onSelect(id);
              }}
            >
              {pill}
            </button>
          ) : (
            <span
              data-slot="studio-link-label"
              className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-meta text-muted-foreground"
            >
              {pill}
            </span>
          )}
        </FlowEdgeLabel>
      ) : data?.label ? (
        <FlowEdgeLabel x={(sourceX + targetX) / 2} y={top}>
          <span
            data-slot="studio-link-label"
            className="bg-background px-1.5 text-meta text-muted-foreground"
          >
            {data.label}
          </span>
        </FlowEdgeLabel>
      ) : null}
    </>
  );
}

/**
 * DG-413 milestone 2: the navigator opens on the current scene at its readable zoom (never a
 * fit-all) and follows it as it changes: the current station second from the left, or the whole
 * route from its start when it fits (`navigatorViewport`). Reduced motion moves without a glide.
 */
function NavigatorView({
  layout,
  inset,
}: {
  layout: NavigatorLayout;
  inset?: number;
}) {
  const flow = useReactFlow();
  const width = useStore((s) => s.width);
  const placed = useRef(false);
  const latest = useRef(layout);
  latest.current = layout;
  const at = `${layout.route}|${layout.currentStop}|${layout.stops.length}|${layout.links.length}`;
  useEffect(() => {
    if (width <= 0) return;
    // The next frame: React Flow's pan and zoom are attached by then.
    const frame = requestAnimationFrame(() => {
      const first = !placed.current;
      placed.current = true;
      void flow.setViewport(
        navigatorViewport(latest.current, width, 1, inset),
        {
          duration: first ? 0 : motionMs(GLIDE_RUNG),
          ease: glideEase,
        },
      );
    });
    return () => cancelAnimationFrame(frame);
  }, [at, width, flow, inset]);
  return null;
}

const NODE_TYPES = {
  "studio-card": SceneNode,
  "studio-station": StationNode,
  "studio-flow-add": FlowAddNode,
  "studio-frame": FrameNode,
  "studio-slot": SlotNode,
  "studio-note": NoteNode,
  "studio-empty": EmptyNode,
  "studio-group-bar": GroupBarNode,
};
const EDGE_TYPES = { "studio-edge": StudioEdge, "studio-link": LinkArc };
const MULTI_PICK_KEYS = ["Meta", "Control", "Shift"];

/** Frames a card when the store asks (outline selection, return from the slide editor). */
function FrameOnRequest({ path, graph }: { path: string; graph: MapGraph }) {
  const flow = useReactFlow();
  const { frame, selection, camera } = useStudioState(path);
  const width = useStore((s) => s.width);
  const height = useStore((s) => s.height);
  // A request made before the map mounted is not replayed: the stored camera is the view (gate 2's
  // return keeps it); the selected card only takes focus. Presenter follow requests are replayed.
  const done = useRef(frame?.follow ? 0 : (frame?.request ?? 0));
  useEffect(() => {
    if (!selection || frame?.follow) return;
    const id = requestAnimationFrame(() =>
      document
        .querySelector<HTMLElement>(
          `.react-flow__node[data-id="${CSS.escape(selection)}"]`,
        )
        ?.focus({ preventScroll: true }),
    );
    return () => cancelAnimationFrame(id);
    // Mount only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!frame || frame.request === done.current) return;
    const card = graph.cards.find((c) => c.id === frame.id);
    if (!card) return;
    // Presenter follow waits for the studio opening fit and a measured pane. A request made
    // before initial layout stays pending; subsequent beat/timer renders do not replay it.
    if (frame.follow && (camera === null || width <= 0 || height <= 0)) return;
    // A pane with no size yet (before its first layout) is not panned, as in `OpeningView` and
    // `PanToFocus`: d3's animated zoom divides by the pane's size and would leave a NaN view.
    const pane = document
      .querySelector<HTMLElement>(
        `[data-slot="studio-map"][data-path="${CSS.escape(path)}"]`,
      )
      ?.getBoundingClientRect();
    if (frame.follow && (!pane || pane.width <= 0 || pane.height <= 0)) return;
    done.current = frame.request;
    if (pane && pane.width > 0 && pane.height > 0) {
      // The camera moves on the glide's token rung and curve (critic round 2, finding 7).
      const moving = { duration: motionMs(GLIDE_RUNG), ease: glideEase };
      // Editor requests (the outline, a panel, the chooser) move the map only as far as it takes
      // to show the card whole, so the row stays where the person left it and no blank band
      // opens above it (critic round 2, N4); a card already in view does not move the map.
      const viewport = flow.getViewport();
      const to = frame.follow
        ? {
            x: pane.width / 2 - (card.x + card.width / 2) * viewport.zoom,
            y: pane.height / 2 - (card.y + card.height / 2) * viewport.zoom,
          }
        : panToShow(card, viewport, pane);
      if (to) void flow.setViewport({ ...to, zoom: viewport.zoom }, moving);
    }
    // Presentation follows the live card without interrupting the operator's keyboard focus.
    if (frame.follow) return;
    // Focus follows the card when the request says so (a scene added from the toolbar or the map)
    // or when focus is already inside the map (Enter on a card that opens in the panel). A
    // request from the outline, the chooser or a panel pans the map and leaves focus where it is:
    // the outline row keeps it (tree pattern, design review).
    const element = document.querySelector<HTMLElement>(
      `.react-flow__node[data-id="${CSS.escape(card.id)}"]`,
    );
    const map = element?.closest('[data-slot="studio-map"]');
    if (map?.contains(document.activeElement))
      element?.focus({ preventScroll: true });
    if (!frame.focus) return;
    // A card just added is drawn a frame later: focus it once it is there.
    // Not cancelled by the cleanup: the graph changing again must not drop the request. React
    // Flow keeps a new card hidden until it has measured it, and a hidden element takes no
    // focus, so ask again each frame until the card has it.
    let tries = 0;
    const focusCard = () => {
      const node = document.querySelector<HTMLElement>(
        `.react-flow__node[data-id="${CSS.escape(card.id)}"]`,
      );
      node?.focus({ preventScroll: true });
      if (document.activeElement !== node && ++tries < 30)
        requestAnimationFrame(focusCard);
    };
    requestAnimationFrame(focusCard);
  }, [frame, graph, flow, path, camera, width, height]);
  return null;
}

/**
 * The selected card stays in view when the map's pane narrows (critic round 2, P11): the panel
 * opens in the same render as its toggle, the map pane loses the panel's width, and no selection
 * request follows, so a card near the right edge would sit behind the panel. The smallest move
 * that shows it, on the glide's rung, as a request does.
 */
function KeepSelectionShown({
  path,
  graph,
}: {
  path: string;
  graph: MapGraph;
}) {
  const flow = useReactFlow();
  const { selection } = useStudioState(path);
  const latest = useRef({ selection, graph });
  latest.current = { selection, graph };
  useEffect(() => {
    const pane = document.querySelector<HTMLElement>(
      `[data-slot="studio-map"][data-path="${CSS.escape(path)}"]`,
    );
    if (!pane || typeof ResizeObserver === "undefined") return;
    let width = pane.getBoundingClientRect().width;
    const observer = new ResizeObserver(() => {
      const box = pane.getBoundingClientRect();
      const narrower = box.width < width - 1;
      width = box.width;
      if (!narrower || box.height <= 0) return;
      const { selection: id, graph: now } = latest.current;
      const card = id ? now.cards.find((c) => c.id === id) : undefined;
      if (!card) return;
      const viewport = flow.getViewport();
      const to = panToShow(card, viewport, box);
      if (to)
        void flow.setViewport(
          { ...to, zoom: viewport.zoom },
          { duration: motionMs(GLIDE_RUNG), ease: glideEase },
        );
    });
    observer.observe(pane);
    return () => observer.disconnect();
  }, [flow, path]);
  return null;
}

/**
 * The first view without a stored camera (design review: fit on first open): the whole map when
 * it fits at the studio's readable zoom (`STUDIO_READABLE_ZOOM`, 0.8) or more, otherwise that
 * zoom with the route's first stop at the left edge (`fitViewport`). Stored as the camera, so it
 * is chosen once and the saved camera is kept after.
 */
function OpeningView({
  path,
  model,
  graph,
}: {
  path: string;
  model: StudioContext["model"];
  graph: MapGraph;
}) {
  const flow = useReactFlow();
  useEffect(() => {
    // The next frame: React Flow's pan and zoom are attached by then.
    const frame = requestAnimationFrame(() => place());
    return () => cancelAnimationFrame(frame);
    // Once, on the first mount without a camera.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  function place() {
    const pane = document
      .querySelector<HTMLElement>(
        `[data-slot="studio-map"][data-path="${CSS.escape(path)}"]`,
      )
      ?.getBoundingClientRect();
    if (!pane || pane.width <= 0 || pane.height <= 0) return;
    const viewport =
      graph.cards.length || graph.frames.length
        ? fitViewport(model, graph, pane.width, pane.height)
        : emptyViewport(pane.width, pane.height, CARD);
    void flow.setViewport(viewport, { duration: 0 });
    studioActions.setCamera(path, viewport);
  }
  return null;
}

interface PanRequest {
  id: string;
  n: number;
  control?: HTMLElement;
  /** `id` names a section whose whole frame is to show. */
  frame?: boolean;
}
/** How far to move what spans `low` to `high` to clear a pane's edges; too large, its start shows. */
const PAN_MARGIN = 16;
const nudge = (low: number, high: number, size: number) => {
  if (low < PAN_MARGIN || high - low > size - PAN_MARGIN * 2)
    return PAN_MARGIN - low;
  return high > size - PAN_MARGIN ? size - PAN_MARGIN - high : 0;
};
/** Brings a card the arrow keys focused into view when it lies outside it (no pan otherwise). */
function PanToFocus({
  path,
  graph,
  request,
}: {
  path: string;
  graph: MapGraph;
  request: PanRequest | null;
}) {
  const flow = useReactFlow();
  const revealed = useRef(0);
  useEffect(() => {
    if (!request) return;
    const pane = document
      .querySelector<HTMLElement>(
        `[data-slot="studio-map"][data-path="${CSS.escape(path)}"]`,
      )
      ?.getBoundingClientRect();
    // A new group: the smallest move that shows its frame, once the graph holds it. Asked once, as
    // below.
    if (request.frame) {
      const frame = graph.frames.find((f) => f.id === request.id);
      if (!frame || !pane || pane.width <= 0) return;
      if (request.n === revealed.current) return;
      revealed.current = request.n;
      const { x, y, zoom } = flow.getViewport();
      const left = frame.x * zoom + x;
      const top = frame.y * zoom + y;
      const dx = nudge(left, left + frame.width * zoom, pane.width);
      const dy = nudge(top, top + frame.height * zoom, pane.height);
      if (!dx && !dy) return;
      void flow.setViewport(
        { x: x + dx, y: y + dy, zoom },
        { duration: motionMs(GLIDE_RUNG), ease: glideEase },
      );
      return;
    }
    // What focus was handed to: the smallest move that shows it. Asked once: the graph changing
    // later must not bring the camera back to it.
    if (request.control) {
      if (!pane || pane.width <= 0 || request.n === revealed.current) return;
      revealed.current = request.n;
      const { control } = request;
      const { x, y, zoom } = flow.getViewport();
      // A card where it will stand: the commit that draws an Undo has not moved the cards yet.
      const drawn = graph.cards.find((c) => c.id === control.dataset.id);
      const box = control.getBoundingClientRect();
      const left = drawn ? drawn.x * zoom + x : box.left - pane.left;
      const top = drawn ? drawn.y * zoom + y : box.top - pane.top;
      const right = drawn ? left + drawn.width * zoom : box.right - pane.left;
      const dx = nudge(left, right, pane.width);
      // What reaches under the zoom controls stops above them: "+ After" stands in a card's corner.
      const controls = document
        .querySelector(
          `[data-slot="studio-map"][data-path="${CSS.escape(path)}"] [data-slot="zoom-controls"]`,
        )
        ?.getBoundingClientRect();
      const floor =
        controls && right + dx > controls.left - pane.left
          ? controls.top - pane.top
          : pane.height;
      const dy = nudge(
        top,
        drawn ? top + drawn.height * zoom : box.bottom - pane.top,
        floor,
      );
      if (!dx && !dy) return;
      void flow.setViewport(
        { x: x + dx, y: y + dy, zoom },
        // The camera moves on the glide's token rung and curve (critic round 2, finding 7).
        { duration: motionMs(GLIDE_RUNG), ease: glideEase },
      );
      return;
    }
    const card = graph.cards.find((c) => c.id === request.id);
    if (!card || !pane || pane.width <= 0) return;
    // Asked once, as above: a hand's pan since then stands when the document changes.
    if (request.n === revealed.current) return;
    revealed.current = request.n;
    const { x, y, zoom } = flow.getViewport();
    const left = card.x * zoom + x;
    const top = card.y * zoom + y;
    const inside =
      left >= 0 &&
      top >= 0 &&
      left + card.width * zoom <= pane.width &&
      top + card.height * zoom <= pane.height;
    if (inside) return;
    // The smallest move that shows it, as a request from the outline does (N4).
    const to = panToShow(card, { x, y, zoom }, pane);
    if (to)
      void flow.setViewport(
        { ...to, zoom },
        // The camera moves on the glide's token rung and curve (critic round 2, finding 7).
        { duration: motionMs(GLIDE_RUNG), ease: glideEase },
      );
  }, [request, graph, flow, path]);
  return null;
}

/** A route slot at rest while a stop is dragged: a thin caret between two stops, in map units. */
/** A row pill's clearance from each card (finding 17), and its least width on a short line. */
const PILL_INSET = 3;
const PILL_MIN_ROOM = 96;

const SLOT_CARET = { width: 6, height: 48 } as const;

const ARROWS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]);

export interface StudioMapProps {
  path: string;
  context: StudioContext;
  extensions: StudioExtensions;
  /** Pan and zoom only: a phone, a reader. */
  readOnly: boolean;
  /** Read-only navigation: click or Enter selects a scene/section without opening the editor. */
  onNavigate?(id: string): void;
  currentScene?: string;
  /** Authorized parsed slides when the reader has no editable source text. */
  parsedSlides?: readonly PresentationSourceSlide[];
  /** A note over the map (the phone's "Open on a larger screen"). */
  notice?: ReactNode;
  /** A card's "+ After": the shell's insertion (the chooser when one is plugged in). */
  onInsert?(at: StudioInsertPoint): void;
  /**
   * Whether the story takes insertions here even when the map itself is read-only (a phone's
   * map still offers an empty story's "Add first scene", as the outline inserts there).
   * Defaults to `!readOnly`.
   */
  canInsert?: boolean;
  /** The studio's Undo (the toolbar's): the Undo in a reorder's message calls it. */
  onUndo?(): void;
  /**
   * DG-413: outside edit the map is the story's navigator (RS-32 v2 target-21, target-24 to
   * target-26): `route` drawn as a line of compact scenes (thumbnail, station number, title)
   * with its detours under their stop and its links as dotted arcs, opened on `currentScene` at
   * a readable zoom and following it. Read-only maps only; edit never draws this way.
   */
  navigator?: boolean;
  /** The route the navigator draws (the one being played or selected); the model's when unset. */
  route?: string | null;
  /**
   * The navigator's room from the pane's sides to its frames; `NAVIGATOR.margin` when unset. The
   * presenter's is `NAVIGATOR.flush`: its frames line up with the scene's left edge (target-24).
   */
  navigatorInset?: number;
  /**
   * DG-413 milestone 7: the Flow tab's canvas. `route` drawn as one line at the Flow geometry
   * (numbered stations, optional stops hollow, detours open on a dashed branch, links as arcs
   * above), on the dotted ground with its own zoom. Read-only or edited (`readOnly`); edited it
   * builds the route (tools, "+", Add scene, drag along the line, link handle, drops of
   * `FLOW_SCENE_MIME`). It renders no inspector: the host shows one from `context.selection`.
   */
  flow?: boolean;
}

/**
 * Cards glide to their new places (owner review 2026-11-07: "all of this interactions must be
 * nicely animated"): when a node's place changes while it is not being dragged or moved with the
 * keys (`frozen`), it moves there over the tokens' base rung on `--ease-standard` (`GLIDE_RUNG`,
 * `glideEase`), from wherever it shows
 * now; edges follow, as React Flow draws them from the same places. Nothing glides when motion is
 * reduced (`prefersReducedMotion`), and a node that appears shows in place. A glide's clock starts
 * at the first animation frame after the render that saw its new place (the node held at `from`
 * until then) and moves on at most one nominal frame per frame (`tickGlide`), so a long frame costs
 * time instead of a jump (review 2026-11-08 r5: an expanded section's mount and measuring held the
 * frames back, and the cards after it covered about two thirds of their way in one frame). It runs
 * no more than the base rung behind the wall (`tickGlide`'s slack, review r6).
 *
 * While an expand is reversed on the way (`back`) each node goes back down the curve it came up,
 * to its closed place, level with the line ends that run back on the section's clock. Retargeted
 * forward, the same cards would start the curve's fast part as the lines finish its slow one. One
 * that had already landed waits on that clock's time until the lines have come back that far.
 */
function useGlide(
  nodes: Node[],
  frozen: ReadonlySet<string>,
  back: {
    places: ReadonlyMap<string, { x: number; y: number }>;
    clock: GlideClock;
  } | null,
): Node[] {
  type At = { x: number; y: number };
  const targets = useRef(new Map<string, At>());
  const shown = useRef(new Map<string, At>());
  const glides = useRef(
    new Map<string, GlideClock & { from: At; to: At; drawn?: number }>(),
  );
  const [, setFrame] = useState(0);
  // Each drawn step is one frame's: a render that falls behind a frame must not take two at once.
  const drawing = useRef(false);
  drawing.current = false;
  const ms = motionMs(GLIDE_RUNG);
  const still = ms <= 0;
  const turned = useRef(false);
  // Arrived: a node that ran back stands at the place it set out from, in the commit that closes
  // the section (critic r7: its clock lands a frame after the stack's, and it restarted a glide
  // from there). One still on its way there glides on from where it set out. The closing is what
  // says so: `back` also goes when another section's expand takes the slot (review r8).
  if (!back)
    for (const node of nodes) {
      const glide = glides.current.get(node.id);
      if (
        glide?.back &&
        glide.from.x === node.position.x &&
        glide.from.y === node.position.y
      ) {
        shown.current.set(node.id, glide.from);
        glides.current.delete(node.id);
      }
    }
  if (back && !turned.current && !still)
    for (const node of nodes) {
      const place = back.places.get(node.id);
      const to = targets.current.get(node.id);
      // A node this section does not move: a glide it has is another section's, and runs on.
      if (!place || !to || frozen.has(node.id)) continue;
      if (place.x === to.x && place.y === to.y) continue;
      const glide = glides.current.get(node.id);
      if (glide) {
        glide.back = true;
        glide.elapsed = glide.drawn ?? glide.elapsed;
        continue;
      }
      // No glide: it has landed, or it never set out, as the expand was clicked before the close
      // moved it and it stands where the expand would send it. That one is not on the way back's
      // curve, and put there it would jump: it stays, and glides on when the section closes.
      const at = shown.current.get(node.id);
      const ahead =
        back.clock.start === null
          ? 0
          : glideEase((back.clock.elapsed + GLIDE_FRAME_MS) / ms);
      if (
        !at ||
        Math.hypot(
          at.x - (place.x + (to.x - place.x) * ahead),
          at.y - (place.y + (to.y - place.y) * ahead),
        ) > 0.5
      )
        continue;
      glides.current.set(node.id, {
        from: place,
        to,
        start: back.clock.start,
        last: back.clock.last,
        elapsed: back.clock.elapsed,
        back: true,
      });
    }
  turned.current = back !== null;
  const out = nodes.map((node) => {
    const to = node.position;
    const before = targets.current.get(node.id);
    targets.current.set(node.id, to);
    if (still || frozen.has(node.id)) {
      glides.current.delete(node.id);
      shown.current.set(node.id, to);
      return node;
    }
    if (before && (before.x !== to.x || before.y !== to.y)) {
      const from = shown.current.get(node.id) ?? before;
      // Run all the way back it stands at the place it is sent to: nothing left to glide.
      if (from.x === to.x && from.y === to.y) glides.current.delete(node.id);
      else
        glides.current.set(node.id, {
          from,
          to,
          start: null,
          last: 0,
          elapsed: 0,
        });
    }
    const glide = glides.current.get(node.id);
    if (!glide) {
      shown.current.set(node.id, to);
      return node;
    }
    glide.drawn = glide.elapsed;
    const t = glide.start === null ? 0 : glideEase(glide.elapsed / ms);
    if (t >= 1 && !glide.back) {
      glides.current.delete(node.id);
      shown.current.set(node.id, to);
      return node;
    }
    const at = {
      x: glide.from.x + (to.x - glide.from.x) * t,
      y: glide.from.y + (to.y - glide.from.y) * t,
    };
    shown.current.set(node.id, at);
    return { ...node, position: at };
  });
  const ids = new Set(nodes.map((n) => n.id));
  for (const map of [targets.current, shown.current, glides.current])
    for (const id of [...map.keys()]) if (!ids.has(id)) map.delete(id);
  const moving = glides.current.size > 0;
  useEffect(() => {
    if (!moving) return;
    let next = 0;
    const tick = () => {
      next = requestAnimationFrame(tick);
      if (drawing.current) return;
      const at = performance.now();
      // A frame that only starts clocks moves nothing: no render for it (review r5: that render
      // landed in the frame an expanded section mounts in and lengthened it).
      let moved = false;
      for (const glide of glides.current.values()) {
        if (glide.start !== null) moved = true;
        tickGlide(glide, at, motionMs(GLIDE_RUNG));
      }
      if (moved) {
        drawing.current = true;
        // Running back, each step reaches the screen in its own frame: React Flow takes its nodes in
        // a passive effect, which on a slow machine waits for the next render, and two steps of the
        // curve's fast part arrive as one (critic r6's jump, at the end of the reversal).
        const draw = () => setFrame((f) => f + 1);
        if ([...glides.current.values()].some((g) => g.back)) flushSync(draw);
        else draw();
      }
    };
    next = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(next);
  }, [moving]);
  return out;
}

/** A refused gesture's reason, shown at its target in map units until dismissed or replaced. */
interface MapNote {
  x: number;
  y: number;
  reason: string;
  card: string;
  moveTo: string | null;
  move: boolean;
}

type ConnectEnd = NonNullable<CanvasShellProps["onConnectEnd"]>;

/** The scene or section card under a pointer event's end, if any (not a frame, slot or note). */
function cardUnder(event: MouseEvent | TouchEvent): string | null {
  const point =
    "changedTouches" in event ? event.changedTouches[0] : (event as MouseEvent);
  if (!point) return null;
  for (const el of document.elementsFromPoint(point.clientX, point.clientY)) {
    const node = el.closest<HTMLElement>(
      ".react-flow__node-studio-card, .react-flow__node-studio-station",
    );
    if (node?.dataset.id) return node.dataset.id;
  }
  return null;
}

function EditMap({
  path,
  context: given,
  extensions,
  readOnly,
  notice,
  onInsert,
  canInsert = !readOnly,
  onNavigate,
  currentScene,
  parsedSlides,
  onUndo,
  navigator: asNavigator = false,
  navigatorInset,
  route,
}: StudioMapProps) {
  // The map's context: the one of the last change to anything but the selection, so a click on a
  // card hands the other cards and the map's handlers nothing new (DG-293 S3: a select drew every
  // card again). A card shows its selection through `selected`; the map reads the selection from
  // the store (`state.selection`, `studioState`), never from `context.selection`.
  const lastContext = useRef(given);
  if (
    (Object.keys(given) as (keyof StudioContext)[]).some(
      (key) => key !== "selection" && lastContext.current[key] !== given[key],
    )
  )
    lastContext.current = given;
  const context = lastContext.current;
  const { model } = context;
  const state = useStudioState(path);
  // A card's data keeps its identity while its card and its lift do: the memoised card then draws
  // again only when its own `selected` changes (DG-293 S3).
  const cardData = useRef(new Map<string, SceneNodeData>());
  const view = useMemo<MapView>(
    () => ({
      collapsed: state.collapsed,
      focus: state.focus[state.focus.length - 1] ?? null,
    }),
    [state.collapsed, state.focus],
  );
  // Edit never draws as the navigator: its cards keep their header, buttons and handles.
  const navigating = asNavigator && readOnly;
  const navigator = useMemo<NavigatorPlaces | null>(() => {
    if (!navigating) return null;
    const layout = navigatorLayout(model, route, currentScene);
    return {
      layout,
      stops: new Map(layout.stops.map((s) => [s.id, s])),
      detours: new Map(layout.detours.map((d) => [d.id, d])),
      geometry: NAVIGATOR,
    };
  }, [navigating, model, route, currentScene]);
  const graph = useMemo(
    () =>
      navigator
        ? navigatorGraph(model, navigator.layout)
        : mapGraph(model, view),
    [navigator, model, view],
  );
  const slots = useMemo(() => routeSlots(model, graph), [model, graph]);
  const sceneIssues = extensions.sceneIssues;
  const issues = useMemo(
    () => cardIssues(model, view, sceneIssues),
    [model, view, sceneIssues],
  );
  const gaps = useMemo(() => insertGaps(model, graph), [model, graph]);
  // The card being dragged and where it is, until it is dropped.
  const [drag, setDrag] = useState<{ id: string; x: number; y: number } | null>(
    null,
  );
  // A card the arrow keys move, until the key is let go (then the move is saved).
  const [nudge, setNudge] = useState<{
    id: string;
    x: number;
    y: number;
  } | null>(null);
  const keyMove = useRef(false);
  // A connection started from a port with the keyboard, until a card is chosen or Escape.
  const [linking, setLinking] = useState<{
    from: string;
    port: "right" | "bottom";
  } | null>(null);
  // The map's one Tab stop (roving tabindex): the card or edge focused last.
  const [active, setActive] = useState<string | null>(null);
  const startDots = useStartDots(readOnly);
  const [panTo, setPanTo] = useState<PanRequest | null>(null);
  const revealControl = useCallback((control: HTMLElement) => {
    setPanTo((p) => ({ id: "", n: (p?.n ?? 0) + 1, control }));
  }, []);
  const revealFrame = useCallback((id: string) => {
    setPanTo((p) => ({ id, n: (p?.n ?? 0) + 1, frame: true }));
  }, []);
  const order = useMemo(() => rovingOrder(graph), [graph]);
  const tabStop =
    active && order.includes(active)
      ? active
      : state.selection && order.includes(state.selection)
        ? state.selection
        : (order[0] ?? null);
  const [note, setNote] = useState<MapNote | null>(null);
  const [kept, setKept] = useState<ReadonlySet<string>>(() => new Set());
  const stops = useMemo(() => model.route?.stops ?? [], [model.route]);
  const isRestricted = useCallback(
    (id: string) => {
      const scene = model.story?.scenes.find((s) => s.id === id);
      return Boolean(scene && extensions.sceneAccess?.(scene) === "restricted");
    },
    [model, extensions],
  );
  // A card's spoken name: a restricted scene's placeholder, a shared section's name as its face
  // shows it (the source's title, or its unavailable state, never the copied local title).
  const nameOf = useCallback(
    (id: string) => {
      if (isRestricted(id)) return STUDIO_MAP_LABELS.restricted;
      const section = model.story?.sections.find((s) => s.id === id);
      if (section?.kind === "linked") {
        const linked = extensions.linkedSection?.(section, context) ?? null;
        if (linked) return sectionFace(model, section, 0, linked).title;
      }
      return titleOf(model, id);
    },
    [model, extensions, context, isRestricted],
  );
  // DG-229 slice 3: a thread opened in the panel selects its card (brought into view) or its
  // connection on the map.
  useThreadPlace(context.text, (place) => {
    const id = place.mapId;
    if (id === null || readOnly) return;
    if (graph.cards.some((card) => card.id === id))
      studioActions.select(path, id, true);
    else if (graph.edges.some((edge) => edge.id === id))
      studioActions.select(path, id);
  });
  // DG-229: which card or connection a right-click or the menu key is on, for a comment there.
  const commentTargetOf = (element: Element): ContextTarget | null => {
    const edgeId =
      element.closest("[data-edge-id]")?.getAttribute("data-edge-id") ??
      element.closest(".react-flow__edge")?.getAttribute("data-id");
    const edge = edgeId
      ? graph.edges.find((entry) => entry.id === edgeId)
      : undefined;
    if (edge) return mapEdgeTarget(edge, edge.label);
    const cardId = element
      .closest(".react-flow__node")
      ?.getAttribute("data-id");
    const card = cardId
      ? graph.cards.find((entry) => entry.id === cardId)
      : undefined;
    return card ? mapCardTarget(card, nameOf(card.id)) : null;
  };
  // Several picked cards held by one of them move as one block (groups builder B1): the held
  // card's move carries the others, the block's first card finds the slot, and the gap opens to
  // the block's width. Set when the drag starts; null for one card or a frame.
  const [block, setBlock] = useState<readonly string[] | null>(null);
  const held = drag ? graph.cards.find((c) => c.id === drag.id) : undefined;
  const carried = useMemo(() => {
    if (!block || !drag || !held) return null;
    const dx = drag.x - held.x;
    const dy = drag.y - held.y;
    const cards = graph.cards.filter((c) => block.includes(c.id));
    const left = Math.min(...cards.map((c) => c.x));
    const right = Math.max(...cards.map((c) => c.x + c.width));
    const lead = [...cards].sort((a, b) => a.x - b.x || a.y - b.y)[0]!;
    return {
      dx,
      dy,
      width: right - left,
      at: {
        x: lead.x + dx + lead.width / 2,
        y: lead.y + dy + lead.height / 2,
      },
    };
  }, [block, drag, held, graph]);
  // DG-293: a dragged frame finds its slot by its first card's place, and stands for its section.
  const dragAt = carried ? carried.at : drag ? dragPoint(drag) : null;
  const activeSlot =
    dragAt && slots.length ? nearestSlot(slots, dragAt.x, dragAt.y) : null;
  const dragId = drag ? draggedId(drag.id) : null;
  const dragging = dragId !== null;
  const slotIndex = activeSlot?.index ?? null;
  const draggedFrame = drag?.id.startsWith("frame:")
    ? (graph.frames.find((f) => f.id === dragId) ?? null)
    : null;
  // The dragged box: a frame's size, a block's width, or a card (critic f6, C6).
  const boxWidth = draggedFrame?.width ?? carried?.width ?? CARD.width;
  const boxHeight = draggedFrame?.height ?? CARD.height;
  const dragBox = useMemo(
    () => ({ width: boxWidth, height: boxHeight }),
    [boxWidth, boxHeight],
  );
  // What dropping here would do, said at the slot while the card is over it.
  const slotDecision = useMemo<MapDecision | null>(
    () =>
      dragId !== null && slotIndex !== null
        ? block && carried
          ? blockDrop(model, context.text, block, slotIndex, isRestricted)
          : slotDrop(model, context.text, dragId, slotIndex, isRestricted)
        : null,
    [model, context.text, dragId, slotIndex, isRestricted, block, carried],
  );
  const showNote = useCallback(
    (decision: Extract<MapDecision, { kind: "refuse" }>, at: MapNote) => {
      // DG-413 milestone 7: a card on no route has nowhere to move to here (routes are built on
      // the Flow tab), so its note offers no "Move to…".
      setNote({
        ...at,
        reason: decision.reason,
        moveTo: decision.moveTo,
        move: at.move && decision.moveTo !== null,
      });
      studioActions.announce(path, decision.reason);
    },
    [path],
  );
  /**
   * A change that once waited in the shell's preview bar for Confirm (a drawn line, a moved arrow
   * end, an unavailable stop's removal): DG-365 (RS-32 D6) makes it at once, said in a message
   * with Undo, as the reorder below is.
   */
  const propose = useCallback(
    (decision: Extract<MapDecision, { kind: "propose" }>) => {
      if (readOnly) return;
      if (!context.apply(decision.operations, decision.label)) return;
      studioActions.announce(path, decision.done);
      studioUndoToast({ path, message: decision.done, undo: onUndo });
    },
    [path, readOnly, context, onUndo],
  );
  /** A decision at a target card or point: proposed, refused there, or "nothing changed". */
  const decide = useCallback(
    (decision: MapDecision, at: Omit<MapNote, "reason" | "moveTo">) => {
      if (decision.kind === "propose") propose(decision);
      else if (decision.kind === "refuse")
        showNote(decision, { ...at, reason: "", moveTo: null });
      else studioActions.announce(path, decision.message);
    },
    [propose, showNote, path],
  );
  const noteAtCard = useCallback(
    (id: string, move: boolean) => {
      const card = graph.cards.find((c) => c.id === id);
      return {
        x: card ? card.x : 0,
        y: card ? card.y + card.height + 12 : 0,
        card: id,
        move,
      };
    },
    [graph],
  );
  // Each stop's drawn box: its frame when the section is open, otherwise its card.
  const stopBoxes = useMemo(
    () =>
      new Map<string, MapCard | MapFrame>([
        ...graph.cards.map((c) => [c.id, c] as const),
        ...graph.frames.map((f) => [f.id, f] as const),
      ]),
    [graph],
  );
  // The gap a dragged stop opens over the slot it would move to (owner review 2026-11-07), as
  // wide as what is dragged, pushing on along the row so nothing displaced overlaps (C6).
  // Where the dragged box sits when its drag point is on the slot: the drag point is a card's
  // centre, a block's first card's, or a frame's first card's (studio-groups.tsx dragPoint).
  const lead = draggedFrame ? FRAME.pad + CARD.width / 2 : CARD.width / 2;
  const slotX = activeSlot?.x ?? null;
  const slotY = activeSlot?.y ?? null;
  const landing = useMemo(
    () =>
      slotX === null || slotY === null
        ? null
        : {
            left: slotX - lead,
            right: slotX - lead + dragBox.width,
            y: slotY,
          },
    [slotX, slotY, lead, dragBox],
  );
  const gap = useMemo(
    () =>
      dragId !== null &&
      slotIndex !== null &&
      landing &&
      slotDecision?.kind === "propose"
        ? gapShift(
            model,
            slotIndex,
            block ?? dragId,
            dragBox.width,
            stopBoxes,
            landing,
          )
        : null,
    [
      model,
      dragId,
      slotIndex,
      slotDecision,
      block,
      dragBox,
      stopBoxes,
      landing,
    ],
  );
  /** How far a card or frame steps aside: its own stop's shift, or the open frame's around it. */
  const asideOf = useCallback(
    (id: string): number => {
      if (!gap) return 0;
      const own = gap.get(id);
      if (own !== undefined) return own;
      for (const outer of ancestorsOf(model, id)) {
        const shift = gap.get(outer);
        if (shift !== undefined) return shift;
      }
      return 0;
    },
    [gap, model],
  );
  const emptyStory = !graph.cards.length && !graph.frames.length;
  const insertFirst = useCallback(() => {
    if (!canInsert || !onInsert) return;
    onInsert({ after: null, route: model.route?.id ?? null, origin: "empty" });
  }, [canInsert, onInsert, model.route]);
  // DG-293: grouping scenes into a section, the frame's drag, name, menu and motion. The map's
  // own collapse is defined below, so it is reached through a ref.
  const toggleRef = useRef<(section: string, collapsed: boolean) => void>(
    () => {},
  );
  const groups = useSectionGroups({
    path,
    context,
    model,
    graph,
    reveal: revealControl,
    revealFrame,
    readOnly,
    slots,
    drag,
    isRestricted,
    onToggle: useCallback(
      (section: string, collapsed: boolean) =>
        toggleRef.current(section, collapsed),
      [],
    ),
    decide,
  });
  const grabbed = useRef<string | null>(null);
  // While a section closes or opens (`handover`), its stack is laid out and mounted unseen at its
  // place, so React Flow has measured its ports whenever a line that crosses the section's edge
  // is held on it: a stack new to the map drew none of its lines for its first frames, a blink of
  // those lines (critic 2026-11-08 r2), and so did the cards of a section just opened (review r3).
  const handover = groups.handover;
  const stacked = useMemo(() => {
    const id = handover?.section;
    if (!id || graph.cards.some((c) => c.id === id)) return null;
    const closed = mapGraph(model, {
      ...view,
      collapsed: { ...view.collapsed, [id]: true },
    });
    const stack = closed.cards.find((c) => c.id === id);
    return stack ? { graph: closed, stack, ...edgeLanes(closed) } : null;
  }, [handover?.section, graph, model, view]);
  const closingStack = stacked?.stack ?? null;
  const preparing = groups.preparing;
  const preparedCards = useMemo(() => {
    if (!preparing || !graph.cards.some((c) => c.id === preparing)) return [];
    return mapGraph(model, {
      ...view,
      collapsed: { ...view.collapsed, [preparing]: false },
    }).cards.filter((c) => ancestorsOf(model, c.id).includes(preparing));
  }, [preparing, graph, model, view]);
  const nodes = useMemo<Node[]>(() => {
    const out: Node[] = graph.frames.map((frame) =>
      groups.frameNode(frame, {
        id: `frame:${frame.id}`,
        type: "studio-frame",
        // An open frame beside the gap steps aside with its scenes (critic f6, C6).
        position: { x: frame.x + asideOf(frame.id), y: frame.y },
        // In the data, not the node's `selected`: React Flow would lift the frame over its cards.
        data: {
          frame,
          selected:
            state.selection === frame.id || groups.picked.includes(frame.id),
        },
        draggable: false,
        selectable: false,
        focusable: false,
        zIndex: -10 + frame.depth,
        style: { width: frame.width, height: frame.height },
        // Its box from the first render, as a card's (below): React Flow hid a frame new to the
        // map until it had measured it, so an opened section's cards stood without their frame
        // for two frames under reduced motion (critic r4).
        measured: { width: frame.width, height: frame.height },
      }),
    );
    const kept = new Map<string, SceneNodeData>();
    for (const card of graph.cards) {
      // A picked card the held one carries (B1): the same move, so the block keeps its shape.
      const inBlock =
        carried && block?.includes(card.id) && drag?.id !== card.id
          ? { x: card.x + carried.dx, y: card.y + carried.dy }
          : null;
      const moved =
        drag?.id === card.id
          ? drag
          : (inBlock ?? (nudge?.id === card.id ? nudge : null));
      const hidden = card.kind === "scene" && isRestricted(card.id);
      const aside = moved ? 0 : asideOf(card.id);
      const lifted = drag?.id === card.id || Boolean(inBlock);
      const prior = cardData.current.get(card.id);
      const data =
        prior?.card === card && prior.lifted === lifted
          ? prior
          : { card, lifted };
      kept.set(card.id, data);
      out.push(
        groups.cardNode(card, {
          id: card.id,
          type: navigator ? "studio-station" : "studio-card",
          position: moved
            ? { x: moved.x, y: moved.y }
            : { x: card.x + aside, y: card.y },
          // Held, or carried in a held block: lifted (M3).
          ...(drag?.id === card.id || inBlock
            ? { className: "studio-lifted" }
            : {}),
          domAttributes: { tabIndex: card.id === tabStop ? 0 : -1 },
          // The card's box, which it draws at exactly (CardNode's width and height). React Flow
          // drops a node's measured ports whenever it is handed that node without `measured`,
          // and only measures again when the node's mounted state changes: a card new to the
          // map (a section collapsed in this session) handed over twice in one frame kept no
          // ports and drew none of its lines until reload (critic BLOCK, 2026-11-08). Given its
          // size from the first render, the ports React Flow measures are never dropped.
          measured: { width: card.width, height: card.height },
          data,
          selected:
            state.selection === card.id || groups.picked.includes(card.id),
          draggable: !readOnly,
          ariaLabel: `${SCENE_TYPE_NAMES[card.scene?.type ?? (card.kind === "section" ? "section" : "slide")]}: ${hidden ? STUDIO_MAP_LABELS.restricted : nameOf(card.id)}${navigator ? navigatorPlaceLabel(navigator, card.id, currentScene) : ""}`,
        }),
      );
    }
    cardData.current = kept;
    // Reduced motion, opening: the section's cards, mounted unseen at the places they will stand
    // in, so that frame, cards and lines all arrive in the one frame the section opens in.
    for (const card of preparedCards)
      out.push({
        id: card.id,
        type: "studio-card",
        position: { x: card.x, y: card.y },
        className: "studio-section-pending",
        domAttributes: { tabIndex: -1, "aria-hidden": true },
        measured: { width: card.width, height: card.height },
        data: { card },
        draggable: false,
        selectable: false,
        focusable: false,
      });
    if (closingStack)
      out.push({
        id: closingStack.id,
        type: "studio-card",
        position: { x: closingStack.x, y: closingStack.y },
        // Closing, fading in as the frame and the cards fade out (critic r8: it stood whole in one
        // frame), unseen under reduced motion until it takes the frame's place; opening, fading
        // out as the cards fade in (critic r4: the section's place was blank for 3-4 frames).
        className:
          handover?.way === "open"
            ? cn(
                "studio-stack-leaving",
                handover.sliding && "studio-group-stack-enter",
              )
            : handover?.instant
              ? "studio-stack-pending"
              : "studio-stack-arriving",
        // Nothing on it can be reached before it stands: until the frame's button has done.
        domAttributes: {
          tabIndex: -1,
          "aria-hidden": true,
          inert: handover?.way !== "open",
        },
        measured: { width: closingStack.width, height: closingStack.height },
        data: { card: closingStack },
        // Its ring and ports fade with it (critic r7: they popped on after the fade).
        selected:
          state.selection === closingStack.id ||
          groups.picked.includes(closingStack.id),
        draggable: false,
        selectable: false,
        focusable: false,
      });
    // The Group bar waits while the picks are dragged: it would stand at their old place.
    if (!drag) out.push(...groups.extraNodes);
    if (drag)
      for (const slot of slots) {
        const active = activeSlot?.index === slot.index;
        // The open gap's ghost: card-sized, centred between the stepped-aside neighbours (one
        // neighbour at the route's ends: GAP_MARGIN clear of it).
        const ghost = active && gap !== null;
        // The ghost is the landing box itself: the gap opens around it (gapShift).
        const centre =
          ghost && landing ? (landing.left + landing.right) / 2 : slot.x;
        // The place the dragged box lands: a card's size, a block's width, or the frame's
        // size with its scenes on the row (critic f6, C6).
        const size = ghost ? dragBox : SLOT_CARET;
        const top = draggedFrame
          ? slot.y - CARD.height / 2 - (dragId ? FRAME.top : 0)
          : slot.y - size.height / 2;
        const decision = active ? slotDecision : null;
        out.push({
          id: `slot:${slot.index}`,
          type: "studio-slot",
          position: {
            x: (ghost ? centre : slot.x) - size.width / 2,
            y: ghost ? top : slot.y - size.height / 2,
          },
          data: {
            slot,
            active,
            ghost,
            hint: decision
              ? decision.kind === "propose"
                ? decision.preview
                : decision.kind === "refuse"
                  ? decision.reason
                  : decision.message
              : null,
            // Over the card's own place the held card covers the caret, so no line shows above
            // it (review 2026-11-08 r3); the sentence is still its description and announced.
            short: decision
              ? decision.kind === "propose"
                ? STUDIO_MAP_LABELS.slotShort(
                    (block
                      ? stops
                          .slice(0, slot.index)
                          .filter((id) => !block.includes(id)).length
                      : (slotTarget(stops, dragId ?? drag.id, slot.index) ??
                        0)) + 1,
                    stops.length,
                  )
                : decision.kind === "refuse"
                  ? STUDIO_MAP_LABELS.slotRefused
                  : null
              : null,
            refused: active && slotDecision?.kind === "refuse",
            // Once a gap is open the gap is the cue: the other carets would stand over the
            // stepped-aside cards (critic 2026-11-08).
            muted: !active && gap !== null,
          } satisfies SlotNodeData,
          draggable: false,
          selectable: false,
          focusable: false,
          // The ghost lies under the dragged card. A caret that proposes a move and its hint stand
          // over everything; the own-place caret (no hint line, see `short`) and a resting caret lie under
          // the cards, the held ones too, and under the lines' pills, which they would cut through
          // (critic 2026-11-08 r2); over the frames' fill (-10 and up).
          zIndex: ghost || !active || slotDecision?.kind === "stay" ? -1 : 10,
          style: { ...size, pointerEvents: "none" },
        });
      }
    if (emptyStory)
      out.push({
        id: "empty:first",
        type: "studio-empty",
        position: { x: 0, y: 0 },
        data: {
          onActivate: canInsert && onInsert ? insertFirst : null,
        } satisfies EmptyNodeData,
        draggable: false,
        selectable: false,
        focusable: false,
        // Neither selectable nor draggable, React Flow lets the pointer through the node; its
        // button must take the click.
        style: { width: CARD.width, height: CARD.height, pointerEvents: "all" },
      });
    if (note)
      out.push({
        id: "note:drop",
        type: "studio-note",
        position: { x: note.x, y: note.y },
        data: {
          reason: note.reason,
          card: note.card,
          moveTo: note.moveTo,
          move: note.move,
        },
        draggable: false,
        selectable: false,
        focusable: false,
        zIndex: 20,
      });
    return out;
  }, [
    graph,
    drag,
    nudge,
    asideOf,
    block,
    carried,
    dragBox,
    dragId,
    draggedFrame,
    landing,
    tabStop,
    slots,
    activeSlot,
    slotDecision,
    note,
    state.selection,
    readOnly,
    isRestricted,
    nameOf,
    gap,
    emptyStory,
    canInsert,
    onInsert,
    insertFirst,
    stops,
    groups,
    closingStack,
    preparedCards,
    handover?.way,
    handover?.instant,
    handover?.sliding,
    navigator,
    currentScene,
  ]);
  // Held cards follow the pointer without a glide: the one held, a block's other picks (B1),
  // and the scenes a dragged frame carries (C6: they never trail behind their frame).
  const frozen = useMemo(
    () =>
      new Set(
        [
          drag?.id,
          nudge?.id,
          ...(drag && block ? block : []),
          ...(draggedFrame
            ? graph.cards
                .filter((c) =>
                  ancestorsOf(model, c.id).includes(draggedFrame.id),
                )
                .map((c) => c.id)
            : []),
        ].filter((id): id is string => Boolean(id)),
      ),
    [drag, nudge?.id, block, draggedFrame, graph, model],
  );
  const backTo = useMemo(() => {
    const clock = handover?.clock;
    if (!handover?.back || !clock || !stacked) return null;
    const places = new Map<string, { x: number; y: number }>();
    for (const c of stacked.graph.cards) places.set(c.id, { x: c.x, y: c.y });
    for (const f of stacked.graph.frames)
      places.set(`frame:${f.id}`, { x: f.x, y: f.y });
    return { places, clock };
  }, [handover, stacked]);
  const shownNodes = useGlide(nodes, frozen, backTo);
  const edgeLeaves = groups.edgeLeaves;
  const edgeEnters = groups.edgeEnters;
  const enterDelay = groups.enterDelay;
  // The cards a pointer drag holds (not a key move): their lines are hidden or raised.
  const holding = drag ? frozen : null;
  const picked = groups.picked;
  const edges = useMemo<Edge[]>(() => {
    const byId = new Map(graph.cards.map((card) => [card.id, card]));
    const leaving = leavesRouteWords(model);
    const { lanes, detours } = edgeLanes(graph);
    const cardName = nameOf;
    return graph.edges.map((edge) => {
      const closing = edgeLeaves(edge.source, edge.target);
      // A line that crosses the edge of a section trading places with its stack: React Flow
      // holds it on the cards it has measured (the cards closing, the stack opening), and it is
      // drawn, laid out and routed as on the side arrived at (the stack closing, the cards
      // opening), its ends travelling there (StudioEdge, useHandover).
      // Closing under reduced motion the swap takes no time, so the lines stay on the cards
      // until the stack stands.
      const handed =
        closing || (handover?.way === "close" && handover.instant)
          ? null
          : handedOver(edge, stacked, handover?.way, {
              byId,
              lane: lanes.get(edge.id) ?? null,
              detour: detours.get(edge.id) ?? null,
            });
      const lane = handed ? handed.lane : (lanes.get(edge.id) ?? null);
      const detour = handed ? handed.detour : (detours.get(edge.id) ?? null);
      // The lane on either side of the section's transition, when it has one on both.
      const openLane = lanes.get(edge.id) ?? detours.get(edge.id) ?? null;
      const closedLane = handed
        ? handed.closedLane
        : (stacked?.lanes.get(edge.id) ??
          stacked?.detours.get(edge.id) ??
          null);
      const laneClock = handover?.instant ? null : (handover?.clock ?? null);
      const laneGlide =
        laneClock &&
        !closing &&
        openLane !== null &&
        closedLane !== null &&
        openLane !== closedLane
          ? {
              from: handover?.way === "open" ? closedLane : openLane,
              to: handover?.way === "open" ? openLane : closedLane,
              clock: laneClock,
            }
          : null;
      const leaves = leavesRoute(model, edge) ? leaving : null;
      const selected = state.selection === edge.id;
      const name = leaves
        ? `${EDGE_NAMES[edge.kind]}, ${leaves}`
        : EDGE_NAMES[edge.kind];
      // Only a connection's arrow end is dragged elsewhere: a route-only transition is the
      // route's order (reordered on a slot), and an exit is the linking section's to map.
      const retargetable =
        !readOnly &&
        Boolean(edge.connection?.id) &&
        edge.connection?.exit === null;
      const gapAt =
        !readOnly && onInsert && !dragging ? gaps.get(edge.id) : null;
      const ends = holding
        ? Number(holding.has(edge.source)) + Number(holding.has(edge.target))
        : 0;
      const heldAs = ends === 2 ? "raised" : ends === 1 ? "hidden" : null;
      return {
        id: handed?.as ?? edge.id,
        source: handed?.held.source ?? edge.source,
        target: handed?.held.target ?? edge.target,
        type: "studio-edge",
        ...(closing ? { className: "studio-edge-leaving" } : {}),
        ...(heldAs === "hidden" ? { className: "studio-edge-held" } : {}),
        ...(handed
          ? handed.handles
          : handlesOf(
              edge.kind,
              byId.get(edge.source),
              byId.get(edge.target),
              lane,
              detour,
            )),
        selected,
        reconnectable: retargetable ? ("target" as const) : false,
        markerEnd: edgeMarkers(EDGE_FLOW_KIND[edge.kind], "forward", {
          focal: selected,
        }).markerEnd,
        data: {
          kind: edge.kind,
          // A label names where the line goes: a card that hides its name hides this too.
          label: isRestricted(edge.target) ? null : edge.label,
          lane,
          detour,
          leaves,
          offRoute: edge.kind === "continue" && !onRoute(model, edge.source),
          target:
            edge.kind === "continue" &&
            !(edge.label && !isRestricted(edge.target)) &&
            !onRoute(model, edge.source)
              ? isRestricted(edge.target)
                ? STUDIO_MAP_LABELS.restricted
                : nameOf(edge.target)
              : null,
          leaving: closing,
          // Its fade would outrank the rule that hides a line with one end held.
          entering:
            heldAs === "hidden" ? null : edgeEnters(edge.source, edge.target),
          delay:
            handed && handover?.way === "open" ? enterDelay(handed.inside) : 0,
          inside: handed?.inside === edge.source ? "source" : "target",
          clock: handed ? (handover?.clock ?? null) : null,
          laneGlide,
          // Held, the port is drawn in, so a line inside the held block keeps its dot.
          portShown:
            !readOnly &&
            !heldAs &&
            (state.selection === edge.source || picked.includes(edge.source)),
          drawn: handed?.drawn ?? null,
          held: heldAs,
          insert: gapAt
            ? {
                name: STUDIO_MAP_LABELS.insertHere(
                  isRestricted(gapAt.after)
                    ? STUDIO_MAP_LABELS.restricted
                    : nameOf(gapAt.after),
                ),
                run: () =>
                  onInsert?.({
                    after: gapAt.after,
                    route: gapAt.route,
                    origin: "edge",
                  }),
              }
            : null,
          onSelect: () => studioActions.select(path, edge.id),
        },
        // An edge is reached with the arrow keys from its source card (roving tabindex); Enter
        // selects it.
        focusable: true,
        ariaLabel: `${name} from ${cardName(edge.source)} to ${cardName(edge.target)}${edge.label && edge.kind !== "route" && !isRestricted(edge.target) ? `: ${edge.label}` : ""}`,
        domAttributes: { tabIndex: edge.id === tabStop ? 0 : -1 },
      };
    });
  }, [
    model,
    graph,
    path,
    state.selection,
    readOnly,
    nameOf,
    tabStop,
    gaps,
    onInsert,
    dragging,
    isRestricted,
    edgeLeaves,
    holding,
    stacked,
    handover,
    edgeEnters,
    enterDelay,
    picked,
  ]);
  // DG-413: the navigator's links, as dotted arcs over the line between their two stops.
  const navigatorEdges = useMemo<Edge[]>(
    () =>
      (navigator?.layout.links ?? []).map((link) => ({
        id: link.id,
        source: link.from,
        target: link.to,
        sourceHandle: "link-out",
        targetHandle: "link-in",
        type: "studio-link",
        data: { label: link.label },
        selectable: false,
        focusable: false,
        ariaLabel: `${EDGE_NAMES.goto} from ${nameOf(link.from)} to ${nameOf(link.to)}${link.label ? `: ${link.label}` : ""}`,
      })),
    [navigator, nameOf],
  );
  const onEdgesChange = useCallback(
    (changes: EdgeChange[]) => {
      for (const change of changes)
        if (change.type === "select" && change.selected)
          studioActions.select(path, change.id);
    },
    [path],
  );
  const onNodesChange = useCallback(
    (changes: NodeChange[]) => {
      for (const change of changes) {
        if (change.type === "position" && change.position && change.dragging) {
          // Picked cards move together in React Flow; the map follows the one held.
          if (grabbed.current && change.id !== grabbed.current) continue;
          setNote(null);
          setDrag({
            id: change.id,
            x: change.position.x,
            y: change.position.y,
          });
        }
        // A selected card moved with the arrow keys (React Flow moves it without a drag): shown
        // where it is now, saved when the key is let go (`onKeyUp`).
        if (
          change.type === "position" &&
          change.position &&
          !change.dragging &&
          keyMove.current
        )
          setNudge({
            id: change.id,
            x: change.position.x,
            y: change.position.y,
          });
      }
      // Picking: one card, or two or more for Group (studio-groups.tsx).
      groups.onSelectChanges(changes);
    },
    [groups],
  );
  /** A card's new place on the map, written to its layout entry (P14: positions live in the source). */
  const commitMove = useCallback(
    (id: string, px: number, py: number) => {
      const card = graph.cards.find((c) => c.id === id);
      if (!card || readOnly) return;
      const x = Math.round(px);
      const y = Math.round(py);
      if (x === card.x && y === card.y) return;
      context.apply(
        [{ op: "layoutMove", id: card.id, x, y }],
        isRestricted(card.id)
          ? STUDIO_MAP_LABELS.moveRestrictedCard
          : `Move the card ${nameOf(card.id)} on the map`,
      );
    },
    [graph, readOnly, context, isRestricted, nameOf],
  );
  /**
   * A stop dropped on a route slot: the reorder is made at once (owner decision 2026-11-07, in
   * place of Gate 4's preview and Confirm) and said in a message with Undo. That Undo is the
   * studio's own, and only while this reorder is still the last change: after another change it
   * undoes nothing and says so (the toolbar's Undo stays the way back).
   */
  const reorder = useCallback(
    (decision: Extract<MapDecision, { kind: "propose" }>) => {
      if (readOnly) return;
      if (!context.apply(decision.operations, decision.label)) return;
      studioActions.announce(path, decision.done);
      // Bottom centre, clear of the zoom controls; its Undo only while this is the last change.
      studioUndoToast({
        path,
        message: decision.done,
        undo: onUndo,
        what: "move",
        id: `studio-reorder:${path}`,
      });
    },
    [readOnly, context, path, onUndo],
  );
  /**
   * Several picked cards dropped together (B1): on a route slot, one reorder of the whole block
   * with one Undo; anywhere else, one layout move of every pick, kept in one change.
   */
  const dropBlock = useCallback(
    (picks: readonly string[], held: MapCard, at: { x: number; y: number }) => {
      const dx = at.x - held.x;
      const dy = at.y - held.y;
      const cards = graph.cards.filter((c) => picks.includes(c.id));
      const lead = [...cards].sort((a, b) => a.x - b.x || a.y - b.y)[0]!;
      const slot = nearestSlot(
        slots,
        lead.x + dx + lead.width / 2,
        lead.y + dy + lead.height / 2,
      );
      if (slot) {
        const decision = blockDrop(
          model,
          context.text,
          picks,
          slot.index,
          isRestricted,
        );
        if (decision.kind === "propose") {
          reorder(decision);
          return;
        }
        decide(decision, {
          x: slot.x - 144,
          y: slot.y + 28,
          card: held.id,
          move: true,
        });
        return;
      }
      const moves = cards
        .map((c) => ({
          op: "layoutMove" as const,
          id: c.id,
          x: Math.round(c.x + dx),
          y: Math.round(c.y + dy),
        }))
        .filter((m, i) => m.x !== cards[i]!.x || m.y !== cards[i]!.y);
      if (!moves.length) return;
      context.apply(
        moves,
        cards.some((c) => isRestricted(c.id))
          ? STUDIO_MAP_LABELS.moveRestrictedCard
          : `Move ${cards.length} cards on the map`,
      );
    },
    [graph, slots, model, context, isRestricted, reorder, decide],
  );
  const onNodeDragStop = useCallback(
    (_: unknown, node: Node) => {
      setDrag(null);
      grabbed.current = null;
      const picks = block;
      setBlock(null);
      if (readOnly) return;
      // A frame or a collapsed section: the whole group moves (studio-groups.tsx).
      if (groups.onDragStop(node)) return;
      const card = graph.cards.find((c) => c.id === node.id);
      if (!card) return;
      if (picks && picks.length > 1 && picks.includes(card.id)) {
        dropBlock(picks, card, node.position);
        return;
      }
      const centre = {
        x: node.position.x + card.width / 2,
        y: node.position.y + card.height / 2,
      };
      // Dropped onto a route slot: a route change (or its refusal), never a layout move. The
      // card is drawn from the source, so a refused or unchanged drop returns it to its place.
      const slot = nearestSlot(slots, centre.x, centre.y);
      if (slot) {
        const decision = slotDrop(
          model,
          context.text,
          card.id,
          slot.index,
          isRestricted,
        );
        // Owner review 2026-11-07: a reorder drop applies at once, with Undo in its message.
        if (decision.kind === "propose") {
          reorder(decision);
          return;
        }
        decide(decision, {
          x: slot.x - 144,
          y: slot.y + 28,
          card: card.id,
          move: true,
        });
        return;
      }
      commitMove(card.id, node.position.x, node.position.y);
    },
    [
      graph,
      slots,
      model,
      context.text,
      readOnly,
      decide,
      reorder,
      isRestricted,
      commitMove,
      groups,
      block,
      dropBlock,
    ],
  );
  // React Flow calls onConnectEnd for a moved arrow end too, from the line's fixed end and before
  // onReconnectEnd: that is not a new line. While a proposal waited for Confirm the later one
  // replaced it; made at once (DG-365) it would add a stray connection.
  const reconnecting = useRef(false);
  const onReconnectStart = useCallback(() => {
    reconnecting.current = true;
  }, []);
  const onConnectEnd = useCallback<ConnectEnd>(
    (event, connection) => {
      if (readOnly || reconnecting.current) return;
      const from = connection.fromNode?.id;
      const port = connection.fromHandle?.id;
      if (!from || (port !== "right" && port !== "bottom")) return;
      const to = connection.toNode?.id ?? cardUnder(event);
      if (!to || !graph.cards.some((c) => c.id === to)) return;
      decide(
        connectDrop(model, context.text, from, to, port, isRestricted),
        noteAtCard(to, false),
      );
    },
    [readOnly, graph, model, context.text, decide, noteAtCard, isRestricted],
  );
  const onReconnectEnd = useCallback(
    (
      event: MouseEvent | TouchEvent,
      edge: Edge,
      _handle: unknown,
      connection: Parameters<ConnectEnd>[1],
    ) => {
      reconnecting.current = false;
      if (readOnly) return;
      const mapEdge = graph.edges.find((e) => e.id === edge.id);
      const id = mapEdge?.connection?.id;
      if (!id) return;
      const to = connection.toNode?.id ?? cardUnder(event);
      if (!to || !graph.cards.some((c) => c.id === to)) return;
      decide(
        reconnectDrop(model, context.text, id, to, isRestricted),
        noteAtCard(to, false),
      );
    },
    [readOnly, graph, model, context.text, decide, noteAtCard, isRestricted],
  );
  const onToggle = useCallback(
    (section: string, collapsed: boolean) => {
      studioActions.setCollapsed(path, section, collapsed);
      const selected = studioState(path).selection;
      // A selected child hidden by the collapse: the section is selected instead.
      if (
        collapsed &&
        selected &&
        ancestorsOf(model, selected).includes(section)
      )
        studioActions.select(path, section);
      studioActions.announce(
        path,
        `${collapsed ? "Collapsed" : "Expanded"} section ${nameOf(section)}.`,
      );
    },
    [path, model, nameOf],
  );
  toggleRef.current = onToggle;
  const { focusCards } = groups;
  const onFocus = useCallback(
    (section: string, press?: SectionPress) => {
      focusCards(section, press);
      studioActions.focus(path, [...ancestorsOf(model, section), section]);
      studioActions.announce(path, `Focused section ${nameOf(section)}.`);
    },
    [path, model, nameOf, focusCards],
  );
  /** Opens a card, unless its content is unavailable to this author: then it says so. */
  const onOpen = useCallback(
    (id: string) => {
      // React Flow prefixes expanded frame ids; navigation uses the authored section key.
      const target = onNavigate && id.startsWith("frame:") ? id.slice(6) : id;
      if (isRestricted(target)) {
        // Said on screen too: a double-click that opens nothing otherwise looks like a miss.
        studioRefusedToast(
          { path, announce: (said) => studioActions.announce(path, said) },
          STUDIO_MAP_LABELS.restrictedOpen,
        );
        return;
      }
      if (onNavigate) onNavigate(target);
      else context.open(id);
    },
    [isRestricted, context, path, onNavigate],
  );
  const onDetails = useCallback(
    (id: string) => studioActions.details(path, id),
    [path],
  );
  const onInsertAfter = useCallback(
    (id: string) => {
      if (readOnly || !onInsert) return;
      onInsert({ after: id, route: model.route?.id ?? null, origin: "card" });
    },
    [readOnly, onInsert, model.route],
  );
  const slides = useMemo(
    () => parsedSlides ?? parsePresentation(context.text).slides,
    [context.text, parsedSlides],
  );
  const [compact, setCompact] = useState(false);
  const onRemoveRestricted = useCallback(
    (id: string) => {
      if (readOnly) return;
      const operations = [{ op: "removeScene" as const, id }];
      const dry = applyStoryOperations(context.text, operations);
      if (!dry.ok) {
        // The removal's own reason (its route's last stop, a section's exit leads to it), never
        // the access sentence: Remove is not Open (critic round 4, FIX 1). No reason names it.
        studioRefusedToast(
          { path, announce: (said) => studioActions.announce(path, said) },
          STUDIO_MESSAGES.refused(refusalSentence(dry)),
        );
        return;
      }
      // Its title is never named, not even in the preview (the shell's sentence would name it).
      const stop = stops.indexOf(id);
      const at =
        stop >= 0 && model.route
          ? ` (stop ${stop + 1} of ${routeName(model, model.route)})`
          : "";
      propose({
        kind: "propose",
        operations,
        label: STUDIO_MAP_LABELS.restrictedRemove,
        preview: STUDIO_MAP_LABELS.restrictedRemovePreview(at),
        done: STUDIO_MAP_LABELS.restrictedRemoved,
      });
    },
    [readOnly, context.text, path, stops, model, propose],
  );
  const onKeepRestricted = useCallback(
    (id: string) => {
      setKept((s) => new Set(s).add(id));
      studioActions.announce(path, STUDIO_MAP_LABELS.restrictedKept);
    },
    [path],
  );
  /**
   * "Move to…" after a refused drop: the outline's own move path for the stop that holds the card
   * (selected there, its row focused, Move earlier / Move later on it). A card on no route gets no
   * "Move to…" (DG-413 milestone 7: routes are built on the Flow tab); it is only selected.
   */
  const onMoveTo = useCallback(
    (target: string | null, card: string) => {
      setNote(null);
      if (target === null) {
        studioActions.select(path, card);
        return;
      }
      studioActions.setOutlineOpen(path, true);
      studioActions.select(path, target, true);
      studioActions.announce(
        path,
        STUDIO_MAP_LABELS.moveToOutline(nameOf(target)),
      );
      requestAnimationFrame(() =>
        requestAnimationFrame(() =>
          document
            .querySelector<HTMLElement>(
              `[data-slot="studio-outline"] [data-outline-id="${CSS.escape(target)}"]`,
            )
            ?.focus(),
        ),
      );
    },
    [path, nameOf],
  );
  const onDismissNote = useCallback(() => setNote(null), []);
  /** Focuses a card or edge of this map (the roving Tab stop follows), bringing a card into view. */
  const focusItem = useCallback(
    (id: string) => {
      const map = document.querySelector<HTMLElement>(
        `[data-slot="studio-map"][data-path="${CSS.escape(path)}"]`,
      );
      const el = map?.querySelector<HTMLElement | SVGElement>(
        `.react-flow__node[data-id="${CSS.escape(id)}"], .react-flow__edge[data-id="${CSS.escape(id)}"]`,
      );
      if (!el) return false;
      setActive(id);
      el.focus({ preventScroll: true });
      if (graph.cards.some((c) => c.id === id))
        setPanTo((p) => ({ id, n: (p?.n ?? 0) + 1 }));
      return true;
    },
    [path, graph],
  );
  const cardOrder = useMemo(
    () => order.filter((id) => graph.cards.some((c) => c.id === id)),
    [order, graph],
  );
  /** Enter on a selected card's port: the arrow keys choose the card, Enter connects. */
  const onStartLink = useCallback(
    (from: string, port: "right" | "bottom") => {
      if (readOnly) return;
      setLinking({ from, port });
      setNote(null);
      studioActions.announce(path, STUDIO_MAP_LABELS.linkStart(port));
      const at = cardOrder.indexOf(from);
      const next = cardOrder[at + 1] ?? cardOrder.find((id) => id !== from);
      if (next) focusItem(next);
    },
    [readOnly, path, cardOrder, focusItem],
  );
  // What holds focus without the keyboard's ring, until a key other than Escape lights it.
  const ringless = useRef<Element | null>(null);
  const onMapKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement;
      // Shift alone picks cards (a Shift click), as Cmd does, and must look as Cmd does; only Shift
      // lights the ring on what the pointer focused, so it takes focus again without it. Not a port,
      // which would open its tooltip again by taking focus.
      if (
        event.key === "Shift" &&
        ringless.current === target &&
        !target.matches('[data-slot="studio-port"]')
      ) {
        target.blur();
        target.focus({ preventScroll: true, focusVisible: false });
      } else if (event.key !== "Escape" && target.matches(":focus-visible"))
        ringless.current = null;
      const item = target.matches(".react-flow__node, .react-flow__edge")
        ? ((target as HTMLElement).dataset.id ?? target.getAttribute("data-id"))
        : null;
      const card = item !== null && target.matches(".react-flow__node");
      // The next item in `list` the key points to that is drawn (an edge React Flow has not
      // drawn yet is passed over).
      const roving = (list: readonly string[], from: string | null) => {
        const at = from === null ? -1 : list.indexOf(from);
        const back = event.key === "ArrowLeft" || event.key === "ArrowUp";
        const start =
          event.key === "Home"
            ? 0
            : event.key === "End"
              ? list.length - 1
              : at + (back ? -1 : 1);
        const step = event.key === "End" || back ? -1 : 1;
        for (let i = start; i >= 0 && i < list.length; i += step)
          if (list[i] === from || focusItem(list[i]!)) return;
      };
      if (linking) {
        if (
          ARROWS.has(event.key) ||
          event.key === "Home" ||
          event.key === "End"
        ) {
          event.preventDefault();
          event.stopPropagation();
          roving(cardOrder, card ? item : null);
          return;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          const from = linking.from;
          setLinking(null);
          studioActions.announce(path, STUDIO_MAP_LABELS.linkCancelled);
          focusItem(from);
          return;
        }
        if ((event.key === "Enter" || event.key === " ") && card && item) {
          event.preventDefault();
          event.stopPropagation();
          const { from, port } = linking;
          setLinking(null);
          decide(
            connectDrop(model, context.text, from, item, port, isRestricted),
            noteAtCard(item, false),
          );
        }
        return;
      }
      if (event.key === "Escape" && !target.matches("input"))
        holdEscape(target);
      if (item === null) return;
      // Enter on the selected card opens it (React Flow's Enter selects one that is not).
      if (
        event.key === "Enter" &&
        card &&
        (onNavigate || state.selection === item)
      ) {
        event.preventDefault();
        event.stopPropagation();
        onOpen(item);
        return;
      }
      // DG-413: on the navigator the four arrows are the story's (the reader's and presenter's
      // two-direction rule), never a roving focus: they reach the story keys unhandled.
      if (navigator && ARROWS.has(event.key)) return;
      // DG-413 milestone 5: Delete (or Backspace) on a selected connection deletes it, as its
      // inspector's delete control does: one undoable step, then its source scene is selected.
      if (
        (event.key === "Delete" || event.key === "Backspace") &&
        !card &&
        !readOnly &&
        state.selection === item
      ) {
        const connection = connectionView(model, item)?.connection;
        if (connection && connection.from) {
          event.preventDefault();
          event.stopPropagation();
          if (deleteConnection(context, { id: item, from: connection.from }))
            focusItem(connection.from);
          return;
        }
      }
      // A selected card's arrow keys move it (React Flow); everywhere else they move the focus.
      if (
        ARROWS.has(event.key) &&
        card &&
        state.selection === item &&
        !readOnly
      ) {
        keyMove.current = true;
        return;
      }
      if (
        ARROWS.has(event.key) ||
        event.key === "Home" ||
        event.key === "End"
      ) {
        event.preventDefault();
        event.stopPropagation();
        roving(order, item);
      }
    },
    [
      linking,
      cardOrder,
      order,
      focusItem,
      path,
      decide,
      model,
      isRestricted,
      noteAtCard,
      state.selection,
      readOnly,
      onOpen,
      onNavigate,
      navigator,
      context,
    ],
  );
  /** The keyboard move ends when its arrow key is let go: the new place is saved once. */
  const onMapKeyUp = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (!ARROWS.has(event.key) || !keyMove.current) return;
      keyMove.current = false;
      const moved = nudge;
      setNudge(null);
      if (moved) commitMove(moved.id, moved.x, moved.y);
    },
    [nudge, commitMove],
  );
  const mapContext = useMemo<MapContextValue>(
    () => ({
      context,
      extensions,
      readOnly,
      navigation: Boolean(onNavigate),
      currentScene,
      view,
      issues,
      kept,
      onToggle: groups.toggle,
      onFocus,
      onOpen,
      onDetails,
      onInsertAfter,
      compact,
      slides,
      onRemoveRestricted,
      onKeepRestricted,
      onMoveTo,
      onDismissNote,
      onStartLink,
      navigator,
    }),
    [
      context,
      extensions,
      readOnly,
      onNavigate,
      currentScene,
      view,
      issues,
      kept,
      groups.toggle,
      onFocus,
      onOpen,
      onDetails,
      onInsertAfter,
      compact,
      slides,
      onRemoveRestricted,
      onKeepRestricted,
      onMoveTo,
      onDismissNote,
      onStartLink,
      navigator,
    ],
  );
  const camera = state.camera;
  // The map mounts its own tooltip provider: it renders outside the toolbar's (the onward
  // port's tooltip, critic round 2 finding 14).
  return (
    <MapContext.Provider value={mapContext}>
      <TooltipProvider>
        <GroupProvider value={groups.api}>
          <div
            data-slot="studio-map"
            data-path={path}
            data-read-only={readOnly || undefined}
            data-navigator={navigator ? "" : undefined}
            data-navigator-inset={
              navigator ? (navigatorInset ?? NAVIGATOR.margin) : undefined
            }
            data-linking={linking ? linking.port : undefined}
            className="relative h-full min-h-0 w-full"
            onKeyDownCapture={onMapKeyDown}
            onKeyUp={onMapKeyUp}
            onMouseOver={startDots.onMouseOver}
            onMouseLeave={startDots.onMouseLeave}
            onBlurCapture={startDots.onBlurCapture}
            onFocusCapture={(event) => {
              startDots.onFocusCapture(event);
              const target = event.target as Element;
              ringless.current = target.matches(":focus-visible")
                ? null
                : target;
              if (!target.matches(".react-flow__node, .react-flow__edge"))
                return;
              const id = target.getAttribute("data-id");
              if (id && order.includes(id) && id !== active) setActive(id);
            }}
            onKeyDown={(event) => {
              const target = event.target as HTMLElement;
              if (
                event.key === "Escape" &&
                event.currentTarget.contains(target)
              ) {
                const noRing = ringless.current === target;
                if (!target.matches('[data-slot="studio-port"]'))
                  releaseEscape(target, noRing);
                else {
                  // A port goes with its card's selection, so its Escape hands focus to the card;
                  // the Escape its tooltip took (the first, if open) closes only that. It takes no
                  // focus again itself, which would open its tooltip again.
                  const card = target.closest<HTMLElement>(".react-flow__node");
                  card?.classList.remove("nokey");
                  if (!event.defaultPrevented)
                    card?.focus({ preventScroll: true, focusVisible: !noRing });
                }
              }
              groups.onKeyDown(event);
              // Escape closes the refused drop's note first (the shell's Escape cancels a proposal).
              if (event.key === "Escape" && note) {
                event.stopPropagation();
                setNote(null);
              }
            }}
          >
            {/* The map's own surface takes focus from a click on its empty ground, so the studio's
                keys go on working from there. The Tab order passes it by, and as the map's ground
                it draws no ring. */}
            <CanvasShell
              aria-label={STUDIO_MAP_LABELS.region}
              tabIndex={-1}
              // The navigator has no paper of its own: its frames sit on the page (presenter) or
              // the flow panel (reader), as the target draws them; no grey box around them.
              className={navigator ? "bg-transparent" : undefined}
              nodes={shownNodes}
              edges={navigator ? navigatorEdges : edges}
              nodeTypes={NODE_TYPES}
              edgeTypes={EDGE_TYPES}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onNodeDragStart={(_, node) => {
                grabbed.current = node.id;
                // Several picked cards, held by one of them, move as one block (B1).
                const picks = groups.picked;
                setBlock(
                  !readOnly && picks.length > 1 && picks.includes(node.id)
                    ? picks.filter((id) => graph.cards.some((c) => c.id === id))
                    : null,
                );
              }}
              onNodeClick={(event, node) => {
                if (!onNavigate || !readOnly) return;
                const target = event.target as HTMLElement;
                if (target.closest("button, a, input")) return;
                onOpen(node.id);
              }}
              onNodeDragStop={onNodeDragStop}
              // B3: over a route slot the map holds still, so the first slot at the pane's edge
              // (inside React Flow's auto-pan band) never pans away under the pointer.
              autoPanOnNodeDrag={activeSlot === null}
              // Shift or Cmd/Ctrl click picks cards together (Group); Shift drag picks by a box.
              multiSelectionKeyCode={MULTI_PICK_KEYS}
              onPaneClick={() => {
                setNote(null);
                setLinking(null);
                studioActions.select(path, null);
              }}
              nodesDraggable={!readOnly}
              nodesConnectable={!readOnly}
              onConnectEnd={onConnectEnd}
              // The change is made on the source in onReconnectEnd, at once; React Flow
              // needs a handler to draw the arrow ends as draggable.
              onReconnect={RECONNECT_NOOP}
              onReconnectStart={onReconnectStart}
              onReconnectEnd={onReconnectEnd}
              edgesReconnectable={false}
              elementsSelectable
              defaultViewport={camera ?? { x: 0, y: 0, zoom: 1 }}
              // The first view is OpeningView's fit (`fitViewport`, never below the readable zoom);
              // CanvasShell's own fit would run on every mount and override the saved camera.
              fitView={false}
              onEdgeClick={(_, edge) => studioActions.select(path, edge.id)}
              minZoom={0.2}
              maxZoom={1.5}
              onMoveEnd={(_, viewport) =>
                studioActions.setCamera(path, viewport)
              }
              elevateNodesOnSelect={false}
              autoPanOnNodeFocus={false}
              proOptions={{ hideAttribution: true }}
              // The paper is the canvas's `DotGround` halo around the cards (owner review
              // 2026-11-07), as the diagram canvas draws it; not the shell's full-bleed grid.
              background={false}
            >
              {navigator ? null : <DotGround />}
              {navigator ? (
                // The navigator has no zoom controls in the target; it opens on and follows the
                // current scene itself.
                <NavigatorView
                  layout={navigator.layout}
                  inset={navigatorInset}
                />
              ) : (
                <>
                  <ZoomControls />
                  <CompactWatch onChange={setCompact} />
                  <FrameOnRequest path={path} graph={graph} />
                  <KeepSelectionShown path={path} graph={graph} />
                </>
              )}
              <SectionFocusHandover settle={groups.settleFocus} />
              <PanToFocus path={path} graph={graph} request={panTo} />
              {camera === null && !navigator ? (
                <OpeningView path={path} model={model} graph={graph} />
              ) : null}
            </CanvasShell>
            {navigator ? null : <MapCommentMenu targetOf={commentTargetOf} />}
            {notice ? (
              <div
                data-slot="studio-map-notice"
                className="pointer-events-none absolute inset-x-0 top-2 flex justify-center"
              >
                {/* A plain muted line (design review), not a pill over the map. */}
                <span
                  data-slot="studio-map-notice-text"
                  className="px-3 py-1 text-muted-foreground text-sm"
                >
                  {notice}
                </span>
              </div>
            ) : null}
          </div>
        </GroupProvider>
      </TooltipProvider>
    </MapContext.Provider>
  );
}

/** The Add scene tile's node id: never a scene's (ids in a story have no spaces). */
const FLOW_ADD_ID = "flow add";

interface FlowZoomActions {
  zoomIn(): void;
  zoomOut(): void;
  fit(): void;
}

/**
 * DG-413 milestone 7: the Flow canvas's zoom, bottom right as the picture draws it: bare icons
 * for zoom out and in, the zoom between them, and Fit the route (`flowViewport` down to
 * `FLOW_ZOOM.min`). The keys + − 0 do the same from anywhere on the canvas (`actions`).
 */
function FlowZoom({
  layout,
  extra,
  actions,
}: {
  layout: NavigatorLayout;
  extra: number;
  actions: { current: FlowZoomActions | null };
}) {
  const flow = useReactFlow();
  const zoom = useStore((s) => s.transform[2]);
  const width = useStore((s) => s.width);
  const height = useStore((s) => s.height);
  const zoomBy = useCallback(
    (factor: number) =>
      void flow.zoomTo(
        Math.min(FLOW_ZOOM.max, Math.max(FLOW_ZOOM.min, zoom * factor)),
        { duration: motionMs(GLIDE_RUNG) },
      ),
    [flow, zoom],
  );
  const fit = useCallback(
    () =>
      void flow.setViewport(
        flowViewport(layout, width, height, FLOW_ZOOM.min, extra),
        { duration: motionMs(GLIDE_RUNG), ease: glideEase },
      ),
    [flow, layout, width, height, extra],
  );
  useEffect(() => {
    actions.current = {
      zoomIn: () => zoomBy(FLOW_ZOOM.step),
      zoomOut: () => zoomBy(1 / FLOW_ZOOM.step),
      fit,
    };
  }, [actions, zoomBy, fit]);
  const control = (
    label: string,
    shortcut: string,
    which: string,
    icon: ReactNode,
    run: () => void,
  ) => (
    <WithTooltip label={label} shortcut={shortcut} side="top">
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="size-7"
        data-flow-zoom={which}
        onClick={run}
      >
        {icon}
      </Button>
    </WithTooltip>
  );
  return (
    <div
      data-slot="flow-zoom"
      className="nodrag nopan absolute right-3 bottom-3 z-10 flex items-center gap-0.5 rounded-md bg-background/90 text-muted-foreground"
    >
      {control(FLOW_MAP_LABELS.zoomOut, "−", "out", <Minus aria-hidden />, () =>
        zoomBy(1 / FLOW_ZOOM.step),
      )}
      <span
        data-slot="flow-zoom-level"
        className="min-w-10 text-center text-meta tabular-nums"
      >
        {Math.round(zoom * 100)}%
      </span>
      {control(FLOW_MAP_LABELS.zoomIn, "+", "in", <Plus aria-hidden />, () =>
        zoomBy(FLOW_ZOOM.step),
      )}
      {control(FLOW_MAP_LABELS.fit, "0", "fit", <Maximize2 aria-hidden />, fit)}
    </div>
  );
}

/**
 * DG-413 milestone 7: the Flow canvas opens on its route's start at a readable zoom (the whole
 * route when it fits, never under `FLOW_ZOOM.open`), and again when another route is drawn. It
 * follows no current scene: the author pans.
 */
function FlowOpening({
  layout,
  extra,
}: {
  layout: NavigatorLayout;
  extra: number;
}) {
  const flow = useReactFlow();
  const width = useStore((s) => s.width);
  const height = useStore((s) => s.height);
  const placed = useRef<string | null | undefined>(undefined);
  const latest = useRef(layout);
  latest.current = layout;
  const route = layout.route;
  useEffect(() => {
    if (width <= 0 || height <= 0 || placed.current === route) return;
    const frame = requestAnimationFrame(() => {
      placed.current = route;
      void flow.setViewport(
        flowViewport(latest.current, width, height, FLOW_ZOOM.open, extra),
      );
    });
    return () => cancelAnimationFrame(frame);
  }, [route, width, height, flow, extra]);
  return null;
}

/** Hands the map the canvas's screen-to-canvas conversion, for drops from outside it. */
function FlowScreen({
  toFlow,
}: {
  toFlow: {
    current:
      ((point: { x: number; y: number }) => { x: number; y: number }) | null;
  };
}) {
  const { screenToFlowPosition } = useReactFlow();
  useEffect(() => {
    toFlow.current = screenToFlowPosition;
  }, [toFlow, screenToFlowPosition]);
  return null;
}

/**
 * Where a dragged stop or a scene from the shelf would land: a bar between two stations, or a
 * dashed place under a stop for a detour.
 */
function FlowDropIndicator({
  layout,
  target,
}: {
  layout: NavigatorLayout;
  target: FlowDropTarget | null;
}) {
  if (!target) return null;
  const gap = FLOW.pitch - FLOW.frame.width;
  if (target.kind === "line") {
    const n = layout.stops.length;
    const x =
      target.at < n
        ? layout.stops[target.at]!.x - gap / 2
        : n
          ? layout.stops[n - 1]!.x + FLOW.frame.width + gap / 2
          : 0;
    return (
      <ViewportPortal>
        <div
          data-slot="flow-drop-indicator"
          data-kind="line"
          data-at={target.at}
          aria-hidden="true"
          className="pointer-events-none absolute top-0 left-0 w-0.5 rounded-full bg-primary"
          style={{
            transform: `translate(${x - 1}px, 0px)`,
            height: stopBox(FLOW).height - FLOW.title,
          }}
        />
      </ViewportPortal>
    );
  }
  const stop = layout.stops.find((s) => s.id === target.under);
  if (!stop) return null;
  const y =
    stopBox(FLOW).height +
    FLOW.detour.gap +
    stop.detours.length * FLOW.detour.pitch;
  return (
    <ViewportPortal>
      <div
        data-slot="flow-drop-indicator"
        data-kind="detour"
        data-under={target.under}
        aria-hidden="true"
        className="pointer-events-none absolute top-0 left-0 rounded-lg border-2 border-primary border-dashed"
        style={{
          transform: `translate(${stop.x + FLOW.detour.indent}px, ${y}px)`,
          width: FLOW.detourFrame.width,
          height: FLOW.detourFrame.height,
        }}
      />
    </ViewportPortal>
  );
}

const sameTarget = (a: FlowDropTarget | null, b: FlowDropTarget | null) =>
  a === b ||
  (a !== null &&
    b !== null &&
    (a.kind === "line"
      ? b.kind === "line" && a.at === b.at
      : b.kind === "detour" && a.under === b.under));

const NO_ISSUES: ReadonlyMap<string, readonly StudioIssue[]> = new Map();
const NO_KEPT: ReadonlySet<string> = new Set();
const NOTHING = () => undefined;

/**
 * DG-413 milestone 7: the Flow tab's canvas (RS-32 v2 `flow-tab.html`, target-14 to target-17).
 * One route (`route`) drawn as a line with the navigator's layout, station node and link arcs
 * at the Flow geometry, on the dotted ground, with its own zoom and no current scene to follow.
 * Read-only, a click goes to `onNavigate`. Edited, a station is selected with a click (the host
 * shows its inspector from `context.selection`), moved along the line by dragging or with the
 * arrow keys, given tools, a "+" after it and a link handle; the shelf's scenes drop onto the
 * line (a stop) or under a stop (a detour). Every change names its route and is one step through
 * `context.apply` or `context.propose`; nothing writes the edit map's layout (`layoutMove`).
 */
function FlowMap({
  path,
  context,
  extensions,
  readOnly,
  notice,
  onInsert,
  canInsert = !readOnly,
  onNavigate,
  parsedSlides,
  onUndo,
  route,
}: StudioMapProps) {
  const { model } = context;
  const state = useStudioState(path);
  const editable = !readOnly && context.editable;
  const selection = context.selection;
  const navigator = useMemo<NavigatorPlaces>(() => {
    const layout = navigatorLayout(model, route, null, FLOW);
    return {
      layout,
      stops: new Map(layout.stops.map((s) => [s.id, s])),
      detours: new Map(layout.detours.map((d) => [d.id, d])),
      geometry: FLOW,
    };
  }, [model, route]);
  const { layout } = navigator;
  const routeId = layout.route;
  const graph = useMemo(
    () => navigatorGraph(model, layout, FLOW),
    [model, layout],
  );
  const slides = useMemo(
    () => parsedSlides ?? parsePresentation(context.text).slides,
    [context.text, parsedSlides],
  );
  const isRestricted = useCallback(
    (id: string) => {
      const scene = model.story?.scenes.find((s) => s.id === id);
      return Boolean(scene && extensions.sceneAccess?.(scene) === "restricted");
    },
    [model, extensions],
  );
  const nameOf = useCallback(
    (id: string) =>
      isRestricted(id) ? STUDIO_MAP_LABELS.restricted : titleOf(model, id),
    [model, isRestricted],
  );
  /** A decision made at once (one undoable step), refused in words, or "nothing changed". */
  const act = useCallback(
    (decision: MapDecision, what: "move" | "step" = "step") => {
      if (!editable) return;
      if (decision.kind === "refuse") {
        studioRefusedToast(
          { path, announce: (said) => studioActions.announce(path, said) },
          decision.reason,
        );
        return;
      }
      if (decision.kind === "stay") {
        studioActions.announce(path, decision.message);
        return;
      }
      if (!context.apply(decision.operations, decision.label)) return;
      studioActions.announce(path, decision.done);
      studioUndoToast({
        path,
        message: decision.done,
        undo: onUndo,
        what,
        ...(what === "move" ? { id: `studio-reorder:${path}` } : {}),
      });
    },
    [editable, path, context, onUndo],
  );
  const inserts = editable && canInsert && Boolean(onInsert);
  const lastStop = layout.stops[layout.stops.length - 1]?.id ?? null;
  const flowEdit = useMemo<FlowEdit | null>(
    () =>
      editable
        ? {
            selection,
            onSelect: (id) => context.select(id),
            onEdit: (id) => context.open(id),
            onRemove: (id) =>
              act(
                flowRemoveStop(model, context.text, routeId, id, isRestricted),
              ),
            onToggleOptional: (id) =>
              act(
                flowToggleOptional(
                  model,
                  context.text,
                  routeId,
                  id,
                  isRestricted,
                ),
              ),
            onInsertAfter: inserts
              ? (id) =>
                  onInsert?.({ after: id, route: routeId, origin: "edge" })
              : null,
            onAdd: inserts
              ? () =>
                  onInsert?.({
                    after: lastStop,
                    route: routeId,
                    origin: "card",
                  })
              : null,
          }
        : null,
    [
      editable,
      selection,
      context,
      act,
      model,
      routeId,
      isRestricted,
      inserts,
      onInsert,
      lastStop,
    ],
  );
  const extra = inserts ? 1 : 0;
  // A stop dragged along the line, and a scene from outside dragged over the canvas.
  const [drag, setDrag] = useState<{ id: string; x: number } | null>(null);
  const [dropAt, setDropAt] = useState<FlowDropTarget | null>(null);
  const indicator: FlowDropTarget | null = drag
    ? { kind: "line", at: flowSlotAt(layout, drag.x + FLOW.frame.width / 2) }
    : dropAt;
  const nodes = useMemo<Node[]>(() => {
    const out: Node[] = graph.cards.map((card) => {
      const stop = navigator.stops.get(card.id);
      const held = drag?.id === card.id;
      const place = stop
        ? `, ${STUDIO_MAP_LABELS.station(stop.index + 1)}${stop.optional ? `, ${FLOW_MAP_LABELS.optionalKind}` : ""}`
        : `, ${FLOW_MAP_LABELS.detour.toLowerCase()}`;
      return {
        id: card.id,
        type: "studio-station",
        position: held ? { x: drag.x, y: card.y } : { x: card.x, y: card.y },
        ...(held ? { className: "studio-lifted" } : {}),
        measured: { width: card.width, height: card.height },
        data: { card },
        selected: selection === card.id,
        // Only a stop of the route on its own moves along it (a section's scene moves inside it).
        draggable: editable && stop?.stop === card.id,
        ariaLabel: `${SCENE_TYPE_NAMES[card.scene?.type ?? "slide"]}: ${nameOf(card.id)}${place}`,
      };
    });
    if (inserts)
      out.push({
        id: FLOW_ADD_ID,
        type: "studio-flow-add",
        position: { x: layout.stops.length * FLOW.pitch, y: 0 },
        measured: { width: FLOW.frame.width, height: FLOW.frame.height },
        data: {},
        draggable: false,
        selectable: false,
        focusable: false,
      });
    return out;
  }, [graph, navigator, drag, selection, editable, nameOf, inserts, layout]);
  const edges = useMemo<Edge[]>(
    () =>
      layout.links.map((link) => ({
        id: link.id,
        source: link.from,
        target: link.to,
        sourceHandle: "link-out",
        targetHandle: "link-in",
        type: "studio-link",
        data: { label: link.label },
        selectable: editable,
        focusable: editable,
        selected: selection === link.id,
        ariaLabel: `${EDGE_NAMES.goto} from ${nameOf(link.from)} to ${nameOf(link.to)}${link.label ? `: ${link.label}` : ""}`,
      })),
    [layout, editable, selection, nameOf],
  );
  const onNodesChange = useCallback((changes: NodeChange[]) => {
    for (const change of changes)
      if (change.type === "position" && change.position && change.dragging)
        setDrag({ id: change.id, x: change.position.x });
  }, []);
  const moveStop = useCallback(
    (id: string, at: number) =>
      act(flowMove(model, context.text, routeId, id, at, isRestricted), "move"),
    [act, model, context.text, routeId, isRestricted],
  );
  const onNodeDragStop = useCallback(
    (_: unknown, node: Node) => {
      setDrag(null);
      if (!editable || !navigator.stops.has(node.id)) return;
      moveStop(
        node.id,
        flowSlotAt(layout, node.position.x + FLOW.frame.width / 2),
      );
    },
    [editable, navigator, layout, moveStop],
  );
  const onConnectEnd = useCallback<ConnectEnd>(
    (event, connection) => {
      if (!editable) return;
      const from = connection.fromNode?.id;
      if (!from || connection.fromHandle?.id !== "flow-link") return;
      const to = connection.toNode?.id ?? cardUnder(event);
      if (!to || !graph.cards.some((c) => c.id === to)) return;
      act(flowLink(model, context.text, from, to, isRestricted));
    },
    [editable, graph, act, model, context.text, isRestricted],
  );
  const zoom = useRef<FlowZoomActions | null>(null);
  const toFlow = useRef<
    ((point: { x: number; y: number }) => { x: number; y: number }) | null
  >(null);
  const order = useMemo(() => layout.stops.map((s) => s.id), [layout]);
  const onKeyDownCapture = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      target.closest(
        'input, textarea, select, [contenteditable="true"], [role="menu"], [role="menuitem"]',
      )
    )
      return;
    const zoomKey =
      event.key === "+" || event.key === "="
        ? zoom.current?.zoomIn
        : event.key === "-" || event.key === "−"
          ? zoom.current?.zoomOut
          : event.key === "0"
            ? zoom.current?.fit
            : undefined;
    if (zoomKey) {
      event.preventDefault();
      event.stopPropagation();
      zoomKey();
      return;
    }
    const focused = target.matches(".react-flow__node-studio-station")
      ? target.getAttribute("data-id")
      : null;
    if (event.key === "Enter" && focused) {
      event.preventDefault();
      event.stopPropagation();
      if (editable) context.select(focused);
      else onNavigate?.(focused);
      return;
    }
    if (!editable) return;
    if (event.key === "Escape" && selection) {
      event.preventDefault();
      event.stopPropagation();
      context.select(null);
      return;
    }
    if ((event.key === "Delete" || event.key === "Backspace") && selection) {
      const link = layout.links.find((l) => l.id === selection);
      if (!link) return;
      event.preventDefault();
      event.stopPropagation();
      deleteConnection(context, { id: link.id, from: link.from });
      return;
    }
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    const back = event.key === "ArrowLeft";
    const stop = selection ? navigator.stops.get(selection) : undefined;
    if (stop && selection && (!focused || focused === selection)) {
      // A selected stop's arrows move it one place along the line, on this route.
      event.preventDefault();
      event.stopPropagation();
      const at = back ? stop.index - 1 : stop.index + 2;
      if (at >= 0 && at <= order.length) moveStop(selection, at);
      return;
    }
    if (!focused) return;
    // Otherwise the arrows move the focus along the line.
    const i = order.indexOf(focused);
    const next = i < 0 ? undefined : order[back ? i - 1 : i + 1];
    event.preventDefault();
    event.stopPropagation();
    if (next)
      event.currentTarget
        .querySelector<HTMLElement>(
          `.react-flow__node[data-id="${CSS.escape(next)}"]`,
        )
        ?.focus();
  };
  const dropTarget = (event: React.DragEvent) => {
    const at = toFlow.current?.({ x: event.clientX, y: event.clientY });
    return at ? flowDropTarget(layout, at) : null;
  };
  const view = useMemo<MapView>(
    () => ({ collapsed: state.collapsed, focus: null }),
    [state.collapsed],
  );
  const mapContext = useMemo<MapContextValue>(
    () => ({
      context,
      extensions,
      readOnly: !editable,
      navigation: !editable && Boolean(onNavigate),
      currentScene: undefined,
      view,
      issues: NO_ISSUES,
      kept: NO_KEPT,
      onToggle: NOTHING,
      onFocus: NOTHING,
      onOpen: (id) => (editable ? context.open(id) : onNavigate?.(id)),
      onDetails: (id) => context.select(id),
      onInsertAfter: NOTHING,
      compact: false,
      slides,
      onRemoveRestricted: NOTHING,
      onKeepRestricted: NOTHING,
      onMoveTo: NOTHING,
      onDismissNote: NOTHING,
      onStartLink: NOTHING,
      navigator,
    }),
    [context, extensions, editable, onNavigate, view, slides, navigator],
  );
  return (
    <MapContext.Provider value={mapContext}>
      <FlowEditContext.Provider value={flowEdit}>
        <FlowSelectionContext.Provider value={selection}>
          <TooltipProvider>
            <div
              data-slot="studio-map"
              data-path={path}
              data-read-only={!editable || undefined}
              data-flow=""
              data-route={routeId ?? undefined}
              className="relative h-full min-h-0 w-full"
              onKeyDownCapture={onKeyDownCapture}
              onDragOver={(event) => {
                if (
                  !editable ||
                  !event.dataTransfer?.types.includes(FLOW_SCENE_MIME)
                )
                  return;
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
                const next = dropTarget(event);
                setDropAt((was) => (sameTarget(was, next) ? was : next));
              }}
              onDragLeave={(event) => {
                if (
                  !event.currentTarget.contains(
                    event.relatedTarget as globalThis.Node | null,
                  )
                )
                  setDropAt(null);
              }}
              onDrop={(event) => {
                if (!editable) return;
                const scene = event.dataTransfer?.getData(FLOW_SCENE_MIME);
                if (!scene) return;
                event.preventDefault();
                const target = dropTarget(event);
                setDropAt(null);
                if (target)
                  act(
                    flowDrop(
                      model,
                      context.text,
                      routeId,
                      scene,
                      target,
                      isRestricted,
                    ),
                  );
              }}
            >
              <CanvasShell
                aria-label={STUDIO_MAP_LABELS.region}
                tabIndex={-1}
                nodes={nodes}
                edges={edges}
                nodeTypes={NODE_TYPES}
                edgeTypes={EDGE_TYPES}
                onNodesChange={onNodesChange}
                onNodeDragStop={onNodeDragStop}
                onNodeClick={(event, node) => {
                  const target = event.target as HTMLElement;
                  if (node.type !== "studio-station") return;
                  if (target.closest("button, a, input, [role='menuitem']"))
                    return;
                  if (editable) context.select(node.id);
                  else onNavigate?.(node.id);
                }}
                onEdgeClick={(_, edge) => {
                  if (editable) context.select(edge.id);
                }}
                // A link chosen with the keyboard (Tab to it, Enter) is selected as a click does.
                onEdgesChange={(changes) => {
                  if (!editable) return;
                  for (const change of changes)
                    if (change.type === "select" && change.selected)
                      context.select(change.id);
                }}
                onPaneClick={() => {
                  if (editable && selection) context.select(null);
                }}
                onConnectEnd={onConnectEnd}
                nodesDraggable={editable}
                nodesConnectable={editable}
                elementsSelectable={editable}
                // Delete is the map's own (a selected link); React Flow removes nothing.
                deleteKeyCode={null}
                defaultViewport={flowViewport(
                  layout,
                  0,
                  0,
                  FLOW_ZOOM.open,
                  extra,
                )}
                fitView={false}
                minZoom={FLOW_ZOOM.min}
                maxZoom={FLOW_ZOOM.max}
                elevateNodesOnSelect={false}
                autoPanOnNodeFocus={false}
                proOptions={{ hideAttribution: true }}
                background={false}
              >
                <DotGround />
                <FlowZoom layout={layout} extra={extra} actions={zoom} />
                <FlowOpening layout={layout} extra={extra} />
                <FlowScreen toFlow={toFlow} />
                <FlowDropIndicator layout={layout} target={indicator} />
              </CanvasShell>
              {notice ? (
                <div
                  data-slot="studio-map-notice"
                  className="pointer-events-none absolute inset-x-0 top-2 flex justify-center"
                >
                  <span
                    data-slot="studio-map-notice-text"
                    className="px-3 py-1 text-muted-foreground text-sm"
                  >
                    {notice}
                  </span>
                </div>
              ) : null}
            </div>
          </TooltipProvider>
        </FlowSelectionContext.Provider>
      </FlowEditContext.Provider>
    </MapContext.Provider>
  );
}

/**
 * The story's map: the edit map (cards, sections, route slots), the navigator outside edit
 * (`navigator`), or the Flow route (`flow`, DG-413 milestone 7). Switching between the edit map
 * and the Flow route mounts the other one afresh.
 */
export function StudioMap(props: StudioMapProps) {
  return props.flow ? <FlowMap {...props} /> : <EditMap {...props} />;
}

const RECONNECT_NOOP = () => undefined;

/**
 * Tells the map when the zoom crosses into or out of the compact card (spec §3 "Compact zoom"),
 * with hysteresis (`COMPACT_ZOOM`: in below `enter`, out above `leave`) so the cards do not
 * flicker at the threshold.
 */
function CompactWatch({ onChange }: { onChange(compact: boolean): void }) {
  const zoom = useStore((s) => s.transform[2]);
  const compact = useRef(false);
  useEffect(() => {
    const next = compact.current
      ? zoom < COMPACT_ZOOM.leave
      : zoom < COMPACT_ZOOM.enter;
    if (next === compact.current) return;
    compact.current = next;
    onChange(next);
  }, [zoom, onChange]);
  return null;
}
