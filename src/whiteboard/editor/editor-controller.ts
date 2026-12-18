/**
 * DG-534: the editor's gestures and keys, React free. The component turns DOM events into calls
 * here (points already in board units), and this module keeps the gesture in progress, shows its
 * geometry through the store's preview (no commit per frame), and ends every gesture in exactly
 * one edit command and one history step.
 *
 * Tools (`setTool`, the letters V H N T R C F D X): Select and Hand, and the creation tools, which
 * make one object by a click (default size), a drag (its box) or Enter (`place`: the view's
 * centre, or the selection for a frame and a connector), select it and hand back Select.
 * Text editing (`beginText`, `finishText`) is one history step per typing session. Keys reach
 * `onKey` only while the canvas itself has focus (the component checks), so a letter typed into
 * a text field never reaches it; E, P, L and `/` are never used here and stay the shell's.
 *
 * Pen and Eraser (DG-535) stay on until another tool is picked. `InkSession` holds the stroke in
 * progress; a finished stroke is one command. A mouse, a pen and, until a pen was used on this
 * board, one finger draw; after that one finger pans. Two fingers always pan and zoom.
 *
 * Camera memory: only a person's gesture (pointer, wheel, keys) reports the camera to
 * `host.onCameraMoved`; an automatic fit does not, so a board filled after it was first seen
 * fits again.
 *
 * Touch and stylus (item "Pointer, touch and stylus"): a tap selects (on release, so a tap that
 * becomes a pinch selects nothing), a drag on an object moves it, a one-finger drag on empty
 * canvas pans (or draws the marquee when the tool row's toggle is on), two fingers pan and
 * pinch-zoom, and a finger resting `LONG_PRESS_MS` opens the context menu (`host.openMenu`). A
 * second finger cancels whatever the first one started; fingers left down after a pinch or a
 * long-press do nothing until all are lifted. A press becomes a drag past `DRAG_THRESHOLD` (4 px)
 * with a mouse or a pen and `TOUCH_DRAG_THRESHOLD` (8 px) with a finger. A pen is a mouse; while
 * one is in range, touches are a resting palm and are ignored.
 *
 * Context menu (`menuTargetAt`, `menuApplies`, `menuRun`): what a right-click, a long-press or
 * Shift+F10 acts on, and its entries; an entry with a key runs that key's own path here, so the
 * two cannot differ and each is one history step.
 */
import type { ResizeHandle } from "../../spec/whiteboard-geometry.mjs";
import type { EditOptions, EditResult } from "../../spec/whiteboard-edit.mjs";
import {
  addGuide,
  arrange,
  connect,
  declaredIds,
  frame as frameCommand,
  group,
  insertObjects,
  removeGuide,
  setValueName as setValueNameCommand,
  ungroup,
  updateObjects,
  VALUE_TYPES,
  type ArrangeTarget,
  type ConnectEnd,
  type NewObject,
} from "../../spec/whiteboard-edit.mjs";
import { replaceCalc } from "../../spec/whiteboard-formulas.mjs";
import {
  boundsOf,
  scaleObjects,
  topmostAt,
  unitBounds,
  unitOf,
} from "../../spec/whiteboard-geometry.mjs";
import { declaredThings } from "../../spec/whiteboard-ids.mjs";
import { eraseWhiteboardStrokes } from "../../spec/whiteboard-ink.mjs";
import {
  WHITEBOARD_STROKE_LIMIT,
  addStroke,
  convertStrokes,
  eraseStrokes,
  erasableStrokes,
  strokeCount,
  type InkObject,
  type InkStyle,
} from "../../spec/whiteboard-ink-edit.mjs";
import {
  WHITEBOARD_LIMITS,
  type LayoutKind,
  type Point,
  type Rect,
  type ShapeKind,
  type WhiteboardBoard,
  type WhiteboardGuide,
  type WhiteboardObject,
} from "../../spec/whiteboard-source.mjs";
import {
  addLayout,
  changeLayout,
  emptyCells,
  fillCell,
  removeLayout,
} from "../../spec/whiteboard-layout-edit.mjs";
import { cellAt, cellBounds } from "../../spec/whiteboard-layout.mjs";
import {
  splitStickies,
  stickiesSpan,
  stickyObjects,
} from "../../spec/whiteboard-stickies.mjs";
import { fieldBreaks, labelBox } from "../board-text";
import { createHistory, type History } from "../history";
import type { RemovedPart } from "../part-uses";
import { pickLabel } from "../pick-label";
import { noteThings } from "../returned-things";
import {
  fitTransform,
  glideAt,
  panBy,
  revealTransform,
  pinchTransform,
  wheelFactor,
  zoomAt,
  ZOOM_STEP,
  type ViewTransform,
} from "../view-transform";
import {
  DEFAULT_SIZE,
  bindTargetAt,
  connectableBox,
  creationBox,
  frameAround,
  frameFor,
  freeBox,
  isCreationTool,
  isInkTool,
  textFieldOf,
  textObjectAt,
  TOOLS,
  type CreationTool,
  type EditorTool,
} from "./editor-tools";
// The row's tools and the shape menu, for the tests that read them through the controller.
export { SHAPE_KINDS, TOOLS } from "./editor-tools";
import {
  ARROW_FINE,
  ARROW_STEP,
  DRAG_THRESHOLD,
  LONG_PRESS_MS,
  TOUCH_DRAG_THRESHOLD,
  allSelection,
  aspectFor,
  clickSelection,
  dragRect,
  duplicateCommand,
  marqueeMode,
  marqueeSelection,
  moveCommand,
  movePatches,
  movePlan,
  outlineUnits,
  removeCommand,
  resizeCommand,
  resizePlan,
  type ResizePlan,
} from "./editor-commands";
import {
  Channel,
  ERASER_RADIUS,
  InkSession,
  type PenSample,
} from "../ink/ink-session";
import {
  cropView,
  movedWindow,
  sizedWindow,
  storedCrop,
  type CropView,
} from "../picture-crop";
import { sceneOfText, type SceneItem } from "../scene";
import { WalkthroughSession } from "./walkthrough-session";
import type { TilePicture } from "../tiles/tile-model";
import type { BoardTiles } from "../tiles/tiles-context";
import type { BoardAssets } from "./board-assets";
import {
  addConnectedShape,
  applyTidy,
  canTidySelection,
  prepareTidyMotion,
  type ConnectedDirection,
  type TidyPlan,
} from "./editor-arranging";
import { EDITOR_LABELS } from "./editor-labels";
import {
  cellBeside,
  cellHolding,
  cellTarget,
  clampLayoutBox,
  membersOf,
  presetBox,
  soleLayout,
  trackDrag,
  type CellDirection,
  type CellRef,
  type TrackAxis,
} from "./editor-layouts";
import {
  createSnapContext,
  parseGeometryValue,
  snapCreationBox,
  snapMove,
  snapResize,
  typedResizeBox,
  visibleSnapContext,
  type GeometryField,
  type SnapContext,
} from "./editor-precision";
import {
  freePoint,
  pastedTextSize,
  spanOfBoxes,
  tileRow,
  tileSize,
  type PlacedAsset,
} from "./placement";
import {
  canStyle,
  editBoardStroke,
  type StrokeField,
  type StrokeValue,
} from "./editor-stroke";
import type { CellMark, EditingSnapshot, EditorStore } from "./editor-store";
import { versionPatches, type VersionCommand } from "./placement-version";

const CONNECTED_KEYS: Partial<Record<string, ConnectedDirection>> = {
  ArrowLeft: "left",
  ArrowRight: "right",
  ArrowUp: "up",
  ArrowDown: "down",
};

/** One pointer event as the controller reads it. */
export interface PointerInput {
  /** Where the pointer is, in board units. */
  point: Point;
  /** Where the pointer is, in screen pixels relative to the canvas. */
  screen: Point;
  button: number;
  shift: boolean;
  /** Command on a Mac, Control elsewhere. */
  mod: boolean;
  alt: boolean;
  /** This canvas enables snapping for moves and resizes. */
  snap?: boolean;
  /** The resize handle under the pointer, when the press starts on one. */
  handle?: ResizeHandle | null;
  /** DG-538: the line between two tracks of the selected layout, when the press starts on one. */
  track?: { axis: TrackAxis; index: number } | null;
  /** `mouse` (when absent), `pen` or `touch`, as the DOM's `pointerType` says. */
  pointerType?: string;
  /** The DOM's `pointerId` (fingers are told apart by it); 1 when absent. */
  pointerId?: number;
  /** A pen's pressure, 0 to 1. */
  pressure?: number;
  /** DG-535: every position since the last event, this one last; absent, this one alone. */
  samples?: readonly PenSample[];
  /** Where the browser expects the pointer next: drawn, never kept. */
  predicted?: readonly PenSample[];
}

export interface KeyInput {
  key: string;
  code?: string;
  shift: boolean;
  mod: boolean;
  alt: boolean;
}

export interface EditorHost {
  /** The new source text after a command (the save loop takes it). */
  onChange(text: string): void;
  /**
   * The server's highest deleted ID per prefix: new IDs are numbered above them. Only avoided,
   * never validated: in a save conflict they are the other person's, and the text here may still
   * hold one.
   */
  retiredIds?(): Iterable<string>;
  /** How long a lock badge shows; the timer is the host's (tests pass their own). */
  later?(callback: () => void, ms: number): unknown;
  /** A person moved the camera (pointer, wheel or key): the session remembers it. */
  onCameraMoved?(camera: ViewTransform): void;
  /**
   * The size in pixels of the canvas's visible part, from its top-left corner (the Outline panel
   * takes the rest): fit, the outline's pick, 100 %, key zoom and Enter's placing use it.
   */
  viewport?(): { width: number; height: number } | undefined;
  /** Milliseconds a zoom-to-fit animates (`--t-slow`), 0 under reduced motion. */
  fitMs?(): number;
  /** The board's base motion timing, absent when motion is reduced. */
  tidyMotion?(): { duration: number; ease(progress: number): number } | null;
  openTidy?(selection: readonly string[]): void;
  openLineStyle?(selection: readonly string[]): void;
  /** DG-538: G asks for the menu of layouts. */
  openLayoutMenu?(): void;
  /** Opens the menu of an empty cell's plus: what to add to it. */
  openCellMenu?(cell: CellRef): void;
  /** DG-538: whether to keep the content of layout `id`, which is to be removed. */
  askRemoveLayout?(id: string): void;
  /**
   * DG-541: `remove` would take these frames and layouts away. The host runs it, after a question
   * when other documents show one of them. DG-539: a walkthrough step too.
   */
  beforeRemoval?(parts: readonly RemovedPart[], remove: () => void): void;
  /** DG-596: opens the card to name an object as a value or to change one of its calculations. */
  openValueCard?(card: ValueCard): void;
  /** DG-535: Smart assist made a shape of a stroke; `keepStroke` gives the stroke back. */
  strokeFitted?(kind: "line" | "shape"): void;
  /** The board changed after that: the offer to keep the stroke ends. */
  strokeSettled?(): void;
  /** One animation frame; tests and hosts without frames may omit it (the move is then instant). */
  frame?(callback: (now: number) => void): unknown;
  /** Calls `callback` after `ms` unless the returned stop runs first (the long-press timer). */
  timer?(callback: () => void, ms: number): () => void;
  /** A long-press asks for the context menu at `screen` (canvas pixels), over board `point`. */
  openMenu?(screen: Point, point: Point): void;
  /** DG-537: what is known about the Atlas assets on the board. */
  assets?: BoardAssets;
  /** DG-537: the board's tiles, which know what this person may read; null where nothing loads them. */
  tiles?:
    | (Pick<BoardTiles, "canOpen" | "openAsset" | "kindOf"> &
        Partial<Pick<BoardTiles, "hasApproved" | "pictureOf">>)
    | null;
  /** DG-537: opens the asset picker (`assets.Picker`) for `request`. */
  openPicker?(request: PickerRequest): void;
  /** DG-536: asks for image files for board point `at`; absent where the board takes none. */
  readonly chooseImages?: (at: Point | null) => void;
  /** DG-536: asks for an image's link for board point `at`; absent where the board takes none. */
  readonly askImageLink?: (at: Point | null) => void;
  /** DG-536: pastes what the clipboard holds at board point `at` (null: the view's centre). */
  paste?(request: { at: Point | null; stickies: boolean }): void;
  /** DG-542: puts the objects `ids` on the clipboard, to paste on this board or another. */
  copy?(ids: readonly string[]): void;
  /** DG-542: opens the "Export whiteboard" dialog on the objects `ids`. */
  exportSelection?(ids: readonly string[]): void;
}

/** The menu's entries that make something new where it was opened: on empty canvas only. */
const INSERTS = /^(add-|select-all$|fit$)/;
const SHAPE_COMMAND = /^add-shape-/;

/** DG-537: an asset to place at a board point (null: the view's centre), or a story's scene. */
export type PickerRequest =
  { kind: "add"; at: Point | null } | { kind: "scene"; id: string };

type Gesture =
  | {
      kind: "press";
      start: Point;
      startScreen: Point;
      unit: string | null;
      additive: boolean;
      startSelection: readonly string[];
      /** A finger: the selection waits for the release (a tap) or the drag. */
      touch: boolean;
      /** DG-538: the layout that was selected alone already: a click goes in to its cell. */
      inside: string | null;
      /** Locked objects under a finger's press, flashed when the tap ends. */
      lockedHit: readonly string[];
    }
  | {
      kind: "move";
      start: Point;
      movable: string[];
      locked: string[];
      startSelection: readonly string[];
      dx: number;
      dy: number;
      snapContext: SnapContext;
      last: PointerInput | null;
    }
  | {
      kind: "marquee";
      start: Point;
      additive: boolean;
      startSelection: readonly string[];
      units: readonly string[];
      lockedIds: readonly string[];
    }
  | {
      kind: "resize";
      start: Point;
      handle: ResizeHandle;
      units: readonly string[];
      plan: ResizePlan | null;
      snapContext: SnapContext;
      last: PointerInput | null;
      /** A finger's resize waits for `TOUCH_DRAG_THRESHOLD` px (a tap on a handle writes nothing). */
      waitFrom: Point | null;
    }
  | {
      kind: "track";
      start: Point;
      layout: string;
      axis: TrackAxis;
      index: number;
      sizes: number[] | null;
      waitFrom: Point | null;
    }
  | { kind: "pan"; last: Point }
  | {
      /** DG-536: the crop window in hand, by a handle or (null) as a whole. */
      kind: "crop";
      start: Point;
      handle: ResizeHandle | null;
      from: CropView;
      waitFrom: Point | null;
    }
  | { kind: "ink" }
  | {
      kind: "erase";
      strokes: readonly { ink: InkObject; box: Rect }[];
      ids: Set<string>;
      last: Point;
    }
  | {
      kind: "pinch";
      start: ViewTransform;
      a: { id: number; at: Point };
      b: { id: number; at: Point };
    }
  | {
      kind: "create";
      tool: CreationTool;
      start: Point;
      startScreen: Point;
      end: Point | null;
      box: Rect | null;
      snapContext: SnapContext;
      last: PointerInput | null;
      slop: number;
    }
  | {
      /** DG-539: picking what a walkthrough step shows. */
      kind: "area";
      start: Point;
      startScreen: Point;
      box: Rect | null;
      slop: number;
    };

/**
 * DG-536: what stands on the board without being part of it, until `keepPending` or `dropPending`.
 * Nothing of it is in the board's text, its history or a save.
 */
export type Pending = PendingStickies | PendingCrop;

export interface PendingStickies {
  readonly kind: "stickies";
  /** The new objects as they would be drawn. */
  readonly items: readonly SceneItem[];
  /** Writes them on the board as it is then. */
  readonly keep: () => void;
  /** What was selected before. */
  readonly before: readonly string[];
}

/** The crop of one image: it stays selected, and its box is shown as the window. */
export interface PendingCrop {
  readonly kind: "crop";
  readonly id: string;
  readonly picture: TilePicture;
  readonly view: CropView;
  /** The view the crop began with. */
  readonly first: CropView;
}

/** The keys of commands a pending content leaves unused, which the browser must not take either. */
const HELD_KEYS = new Set(["a", "d", "g", "[", "]"]);

const tooLong = (source: string) =>
  new TextEncoder().encode(source).length > WHITEBOARD_LIMITS.bytes;

/** What the context menu acts on (`menuTargetAt`). */
export interface BoardMenuTarget {
  kind: "board-object" | "board-selection" | "board-canvas";
  /** The units the entries act on: the selection, or the one locked object pressed. */
  ids: readonly string[];
  /** Where the menu opened, in board units: what it pastes or adds goes there. */
  point: Point;
  /** The pressed object is locked: the menu offers Unlock only. */
  locked: boolean;
}

/** A card the host shows over an object: its value name, or one calculation in its text. */
export type ValueCard =
  { mode: "name"; id: string } | { mode: "calc"; id: string; index: number };

/** The context menu's entries (`EDITOR_LABELS.menu` names them, `BOARD_MENU` orders them). */
export type BoardMenuCommand =
  | "edit-text"
  | "use-as-value"
  | "open-asset"
  | "crop"
  | "choose-scene"
  | VersionCommand
  | "copy"
  | "export"
  | "duplicate"
  | "delete"
  | "group"
  | "tidy"
  | "line-style"
  | "ungroup"
  | "forward"
  | "backward"
  | "front"
  | "back"
  | "lock"
  | "unlock"
  | "add-sticky"
  | "add-text"
  | "add-asset"
  | "add-image"
  | "add-image-link"
  | `add-shape-${ShapeKind}`
  | "add-frame"
  | "paste"
  | "paste-stickies"
  | "select-all"
  | "fit";

/** The key each keyed entry runs through `onKey` (the keyboard map's own path). */
const MENU_KEYS: Partial<Record<BoardMenuCommand, KeyInput>> = {
  duplicate: { key: "d", shift: false, mod: true, alt: false },
  delete: { key: "Delete", shift: false, mod: false, alt: false },
  group: { key: "g", shift: false, mod: true, alt: false },
  ungroup: { key: "g", shift: true, mod: true, alt: false },
  forward: { key: "]", shift: false, mod: false, alt: false },
  backward: { key: "[", shift: false, mod: false, alt: false },
  front: { key: "]", shift: false, mod: true, alt: false },
  back: { key: "[", shift: false, mod: true, alt: false },
  "select-all": { key: "a", shift: false, mod: true, alt: false },
  fit: { key: "0", shift: false, mod: true, alt: false },
};

const defaultTimer = (callback: () => void, ms: number) => {
  const handle = setTimeout(callback, ms);
  return () => clearTimeout(handle);
};

export type { EditorTool };

/** How long a lock badge flashes: `--t-slow`. */
export const FLASH_MS = 200;

const union = (a: readonly string[], b: readonly string[]) => [
  ...new Set([...a, ...b]),
];

export class EditorController {
  readonly history: History = createHistory();
  private held: Gesture | null = null;
  /** What waits for the gesture in progress to end (`whenIdle`). */
  private waiting: (() => void)[] = [];
  /** Reads the open text field (`readTyped`). */
  private typed: (() => string | null) | null = null;
  /** Locked units the last marquee or Select all left out (they are named after a move). */
  private leftLocked: readonly string[] = [];
  /** Every ID any text in this session declared (`declaredIds`): new IDs never reuse one. */
  private seen = new Set<string>();
  /** Fingers down, by pointer ID, at their last canvas point. */
  private touches = new Map<number, Point>();
  /** The pointer driving the one-pointer gesture in progress. */
  private owner: number | null = null;
  private ownerTouch = false;
  /** A pen hovers or touches the canvas: touches are a palm. */
  private penNear = false;
  /** Fingers left down after a pinch or a long-press do nothing until all are lifted. */
  private spent = false;
  private stopLongPress: (() => void) | null = null;
  private tidyRun: object | null = null;
  /** DG-535: a pen was used on this board: from then on one finger pans while a pen tool is on. */
  private penSeen = false;
  /** DG-536: what waits for its place to be confirmed. */
  readonly pending = new Channel<Pending | null>(null);
  /** DG-539: the walkthrough's chosen step, its typed words and the picking of what it shows. */
  readonly walk = new WalkthroughSession(this);
  /** The text Smart assist wrote last, while nothing has changed since. */
  private fittedText: string | null = null;

  constructor(
    readonly store: EditorStore,
    private host: EditorHost,
    readonly ink = new InkSession(),
  ) {}

  setHost(host: EditorHost): void {
    this.host = host;
  }

  /** The gesture in progress. */
  private get gesture(): Gesture | null {
    return this.held;
  }

  private set gesture(next: Gesture | null) {
    this.held = next;
    // In a microtask: the gesture's own command is written first.
    if (!next && this.waiting.length > 0) queueMicrotask(() => this.settle());
  }

  private settle(): void {
    while (!this.held && this.waiting.length > 0) this.waiting.shift()!();
  }

  /**
   * Runs `callback` now, or once the gesture in progress has ended: a change to the board that no
   * hand asked for at this moment (an upload that finished) never takes a drag out of it.
   */
  whenIdle(callback: () => void): void {
    if (this.held) this.waiting.push(callback);
    else callback();
  }

  /** DG-537: what is known about the Atlas assets on the board (the host's). */
  get assets(): BoardAssets | undefined {
    return this.host.assets;
  }

  // ── Tools ────────────────────────────────────────────────────────────────

  /** The active tool (the store's tool channel holds it for the tool row and the cursor). */
  get tool(): EditorTool {
    return this.store.getTool().tool;
  }

  /** Picks a tool; `kind` also picks the shape or layout that tool makes from now on. */
  setTool(tool: "layout", kind?: LayoutKind): void;
  setTool(tool: EditorTool, kind?: ShapeKind): void;
  setTool(tool: EditorTool, kind?: ShapeKind | LayoutKind): void {
    this.cancel();
    this.ink.mark.set(null);
    if (tool === "pen" && this.strokesFull) {
      this.store.setStatus(EDITOR_LABELS.ink.tooMany);
      return;
    }
    if (isInkTool(tool)) this.select([]);
    this.store.setTool({
      tool,
      ...(kind && (tool === "layout" ? { layout: kind as LayoutKind } : {})),
      ...(kind && (tool === "shape" ? { shape: kind as ShapeKind } : {})),
    });
    if (tool !== "select") this.store.setHover(null);
  }

  /** DG-535: a stroke is being drawn or erased, so every sample counts. */
  get inking(): boolean {
    return this.gesture?.kind === "ink" || this.gesture?.kind === "erase";
  }

  /** The board takes no more strokes. */
  get strokesFull(): boolean {
    const { board } = this.store;
    return !!board && strokeCount(board) >= WHITEBOARD_STROKE_LIMIT;
  }

  /** Space held or let go: the Hand acts while it is down, whatever the tool. */
  setSpaceHand(down: boolean): void {
    this.store.setTool({ spaceHand: down });
  }

  // ── Text ─────────────────────────────────────────────────────────────────

  /**
   * Takes a text from outside (the first load, the server, "Use theirs", a restored version). The
   * text the editor already shows is ignored: that is how its own edit comes back from the host.
   * Any other text is taken, also one this editor wrote earlier, and clears the history, since an
   * undo must never write back over someone else's revision.
   */
  load(text: string): void {
    if (text === this.store.text) return;
    this.cancelGesture();
    this.history.clear();
    if (this.fittedText !== null) {
      this.fittedText = null;
      this.host.strokeSettled?.();
    }
    this.take(text);
  }

  /** The store reads `text`; its IDs are remembered, and what they name (returned-things.ts). */
  private take(text: string): void {
    if (this.store.setText(text))
      noteThings(text, declaredThings(this.store.board));
    this.rememberIds(declaredIds(this.store.board));
    this.reshowCrop();
  }

  /** New IDs never reuse one of `ids`. */
  rememberIds(ids: Iterable<string>): void {
    for (const id of ids) this.seen.add(id);
  }

  options(): EditOptions {
    return {
      avoidIds: [...this.seen, ...(this.host.retiredIds?.() ?? [])],
    };
  }

  /**
   * Applies one command result as one history step. A refusal shows its line in the status and
   * changes nothing. Returns whether the text changed.
   */
  run(label: string, result: EditResult, select?: readonly string[]): boolean {
    if (!result.ok) {
      this.store.setStatus(result.detail);
      return false;
    }
    if (!result.changed) return false;
    this.stopTidyMotion();
    const before = this.store.text;
    this.history.record({ label, before, after: result.text });
    this.commit(result.text);
    // What arrives during a crop (an upload) leaves the cropped image selected.
    if (select && this.pending.get()?.kind !== "crop")
      this.store.setSelection(select);
    return true;
  }

  private commit(text: string): void {
    if (this.fittedText !== null && text !== this.fittedText) {
      this.fittedText = null;
      this.host.strokeSettled?.();
    }
    this.take(text);
    this.host.onChange(text);
  }

  undo(): void {
    // The last thing done is the preview: the first undo takes that back.
    if (this.dropPending()) return;
    this.cancel();
    const entry = this.history.undo();
    if (!entry) {
      this.store.setStatus(EDITOR_LABELS.nothingToUndo);
      return;
    }
    this.commit(entry.before);
    this.store.setStatus(EDITOR_LABELS.undone(entry.label));
  }

  redo(): void {
    this.cancel();
    const entry = this.history.redo();
    if (!entry) {
      this.store.setStatus(EDITOR_LABELS.nothingToRedo);
      return;
    }
    this.commit(entry.after);
    this.store.setStatus(EDITOR_LABELS.redone(entry.label));
  }

  // ── Selection ────────────────────────────────────────────────────────────

  select(units: readonly string[]): void {
    const pending = this.pending.get();
    // The window's handles are the selection's: another selection (the outline) ends the crop.
    if (
      pending?.kind === "crop" &&
      (units.length > 1 || units[0] !== pending.id)
    )
      this.dropPending();
    this.leftLocked = [];
    this.store.setSelection(units);
  }

  selectAll(): void {
    const board = this.store.board;
    if (!board) return;
    const result = allSelection(board);
    this.store.setSelection(result.ids);
    this.leftLocked = result.excluded
      .filter((e) => e.reason === "locked")
      .map((e) => e.id);
    this.flash(this.leftLocked);
  }

  private flash(ids: readonly string[]): void {
    if (ids.length === 0) return;
    this.store.setFlash(ids);
    const later = this.host.later ?? ((cb, ms) => setTimeout(cb, ms));
    later(() => this.store.setFlash([]), FLASH_MS);
  }

  // ── Camera ───────────────────────────────────────────────────────────────

  /** The camera that shows the whole board in `width` by `height`; null without a board. */
  private fitted(width: number, height: number): ViewTransform | null {
    const board = this.store.view;
    if (!board || width <= 0 || height <= 0) return null;
    const items = this.store.drawnItems();
    const home =
      board.overview ?? (items.length > 0 ? boundsOfItems(this.store) : null);
    return fitTransform(home, width, height);
  }

  /** The automatic fit on open: instant, and not remembered (it is no person's choice). */
  fit(width: number, height: number): void {
    const camera = this.fitted(width, height);
    if (camera) this.store.setCamera(camera);
  }

  /** A camera a person asked for: shown and remembered. */
  private moveCamera(camera: ViewTransform): void {
    this.animation += 1;
    this.store.setCamera(camera);
    const active = this.geometryGesture();
    if (active?.last?.snap)
      this.pointerMove({
        ...active.last,
        point: this.toBoard(active.last.screen),
      });
    this.host.onCameraMoved?.(camera);
  }

  private animation = 0;

  /**
   * Mod+0: the board fits, the viewport animating over `--t-slow` (instant under reduced motion
   * or without animation frames). The end camera is remembered. What takes the camera stops it:
   * the wheel, a zoom key or button, another glide, the Hand's or a finger's pan and a pinch. A
   * press, a drag, a marquee and the middle button's pan do not.
   */
  zoomToFit(): void {
    const size = this.host.viewport?.();
    const target = size ? this.fitted(size.width, size.height) : null;
    if (target) this.glideTo(target);
  }

  /**
   * D2c-2: the outline's pick. The object's unit (its outermost group, as a click selects) becomes
   * the selection and the camera glides to show it (`revealTransform`: no move when it is in view
   * already; instant under reduced motion). A locked unit is not selectable: its lock badge
   * flashes, the selection stays, and the camera still shows it. Returns the selected unit.
   */
  reveal(id: string): string | null {
    const board = this.store.board;
    if (!board) return null;
    const unit = unitOf(board, id) ?? id;
    const selectable = allSelection(board).ids.includes(unit);
    if (selectable) this.select([unit]);
    else this.flash([unit]);
    this.show(board, unit);
    return selectable ? unit : null;
  }

  /**
   * The outline's Shift+Enter and Shift+click: the object's unit joins the selection as its last
   * (the order of picking is the direction Enter draws a connector in) and is brought into view,
   * or leaves the selection. A locked unit does what `reveal` does with it.
   */
  toggle(id: string): void {
    const board = this.store.board;
    if (!board) return;
    const unit = unitOf(board, id) ?? id;
    const selection = this.store.getSelection();
    if (selection.includes(unit)) {
      this.select(selection.filter((other) => other !== unit));
      return;
    }
    if (allSelection(board).ids.includes(unit))
      this.select([...selection, unit]);
    else this.flash([unit]);
    this.show(board, unit);
  }

  /** Brings `unit` into view; no move when the visible canvas shows it already. */
  private show(board: WhiteboardBoard, unit: string): void {
    this.showRect(unitBounds(this.store.view ?? board, unit));
  }

  /** Brings a rectangle of the board into view; no move when it is. */
  showRect(bounds: Rect | null): void {
    const size = this.host.viewport?.();
    if (!bounds || !size || size.width <= 0 || size.height <= 0) return;
    const camera = this.store.getCamera();
    const target = revealTransform(camera, bounds, size.width, size.height);
    if (target !== camera) this.glideTo(target);
  }

  /** A camera move a person asked for, gliding over `--t-slow` (instant without frames). */
  glideTo(target: ViewTransform): void {
    const ms = this.host.fitMs?.() ?? 0;
    const frame = this.host.frame;
    if (ms <= 0 || !frame) {
      this.moveCamera(target);
      return;
    }
    const from = this.store.getCamera();
    const run = (this.animation += 1);
    this.host.onCameraMoved?.(target);
    let start: number | null = null;
    const step = (now: number) => {
      if (run !== this.animation) return;
      start ??= now;
      const t = Math.min(1, (now - start) / ms);
      this.store.setCamera(glideAt(from, target, t));
      if (t < 1) frame(step);
    };
    frame(step);
  }

  /** Mod+1 (100 %) and Mod+plus and minus: zoom about the canvas's centre. */
  zoomBy(factor: number | "actual"): void {
    const size = this.host.viewport?.();
    if (!size) return;
    const camera = this.store.getCamera();
    const centre = { x: size.width / 2, y: size.height / 2 };
    this.moveCamera(
      zoomAt(camera, centre, factor === "actual" ? 1 / camera.k : factor),
    );
  }

  /** The wheel pans; with Mod (or a trackpad pinch, which arrives as Control) it zooms at `at`. */
  wheel(dx: number, dy: number, mod: boolean, at: Point): void {
    const camera = this.store.getCamera();
    this.moveCamera(
      mod ? zoomAt(camera, at, wheelFactor(dy)) : panBy(camera, -dx, -dy),
    );
    // The pen's dot is as wide as its ink at the old zoom.
    if (this.ink.mark.get()?.kind === "dot") this.ink.mark.set(null);
  }

  /** The middle of the visible canvas, in board units. */
  viewCentre(): Point {
    const size = this.host.viewport?.() ?? { width: 0, height: 0 };
    return this.toBoard({ x: size.width / 2, y: size.height / 2 });
  }

  toBoard(screen: Point): Point {
    const { x, y, k } = this.store.getCamera();
    return { x: (screen.x - x) / k, y: (screen.y - y) / k };
  }

  // ── Pointer ──────────────────────────────────────────────────────────────

  get busy(): boolean {
    return this.gesture !== null;
  }

  pointerDown(input: PointerInput): void {
    this.stopTidyMotion();
    this.store.setGuideSelection(null);
    const board = this.store.board;
    if (!board) return;
    const id = input.pointerId ?? 1;
    const touch = input.pointerType === "touch";
    if (input.pointerType === "pen") {
      this.penNear = true;
      this.penSeen = true;
      // A palm that landed before the pen: what it started is undone.
      if (this.touches.size > 0) this.dropTouches();
    }
    if (touch) {
      if (this.penNear) return;
      this.store.setTool({ touch: true });
      this.touches.set(id, input.screen);
      if (this.touches.size === 2 && !this.spent) {
        this.startPinch();
        return;
      }
      if (this.touches.size > 1 || this.spent) return;
    } else if (this.gesture && this.owner !== id) return;
    this.owner = id;
    this.ownerTouch = touch;
    if (input.button === 1) {
      // As for the Hand below: a zoom-to-fit still gliding stops here.
      this.animation += 1;
      this.gesture = { kind: "pan", last: input.screen };
      return;
    }
    if (input.button !== 0) return;
    const { tool, spaceHand } = this.store.getTool();
    if (tool === "hand" || spaceHand) {
      // A pan takes the camera: a zoom-to-fit still gliding stops here.
      this.animation += 1;
      this.gesture = { kind: "pan", last: input.screen };
      this.store.setTool({ panning: true });
      return;
    }
    const pending = this.pending.get();
    if (pending) {
      if (
        pending.kind === "crop" &&
        (input.handle || within(pending.view.window, input.point))
      ) {
        this.gesture = {
          kind: "crop",
          start: input.point,
          handle: input.handle ?? null,
          from: pending.view,
          waitFrom: touch ? input.screen : null,
        };
        return;
      }
      // Else only the view moves while something waits.
      if (!touch) return;
      this.animation += 1;
      this.gesture = { kind: "pan", last: input.screen };
      return;
    }
    if (this.walk.picking) {
      this.store.setHover(null);
      this.gesture = {
        kind: "area",
        start: input.point,
        startScreen: input.screen,
        box: null,
        slop: touch ? TOUCH_DRAG_THRESHOLD : DRAG_THRESHOLD,
      };
      return;
    }
    if (isInkTool(tool)) {
      if (touch && this.penSeen) {
        // The pen draws; a finger moves the board.
        this.animation += 1;
        this.gesture = { kind: "pan", last: input.screen };
        this.store.setTool({ panning: true });
      } else if (tool === "pen") this.startInk(input);
      else this.startErasing(board, input);
      return;
    }
    if (isCreationTool(tool)) {
      this.store.setHover(null);
      this.gesture = {
        kind: "create",
        tool,
        start: input.point,
        startScreen: input.screen,
        end: null,
        box: null,
        snapContext: createSnapContext(board, []),
        last: null,
        slop: touch ? TOUCH_DRAG_THRESHOLD : DRAG_THRESHOLD,
      };
      return;
    }
    const selection = this.store.getSelection();
    const layout = soleLayout(board, selection);
    if (input.track && layout && !layout.locked) {
      this.gesture = {
        kind: "track",
        start: input.point,
        layout: layout.id,
        ...input.track,
        sizes: null,
        waitFrom: touch ? input.screen : null,
      };
      this.store.setTrackDrag(input.track);
      this.store.setTransforming(true);
      return;
    }
    if (input.handle && selection.length > 0) {
      this.gesture = {
        kind: "resize",
        start: input.point,
        handle: input.handle,
        units: selection,
        plan: null,
        snapContext: createSnapContext(board, selection),
        last: null,
        waitFrom: touch ? input.screen : null,
      };
      this.store.setTransforming(true);
      return;
    }
    const additive = !touch && (input.shift || input.mod);
    const hit = clickSelection(board, input.point);
    const unit = hit.ids[0] ?? null;
    const lockedHit = unit ? [] : hit.excluded.map((e) => e.id);
    // A finger's selection waits for the tap or the drag: a press that becomes a pinch or a
    // long-press must not have changed it.
    if (!touch) {
      this.flash(lockedHit);
      if (unit) {
        if (additive)
          this.select(
            selection.includes(unit)
              ? selection.filter((id) => id !== unit)
              : union(selection, [unit]),
          );
        else if (!selection.includes(unit)) this.select([unit]);
      }
    }
    this.gesture = {
      kind: "press",
      start: input.point,
      startScreen: input.screen,
      unit,
      additive,
      startSelection: selection,
      touch,
      inside: !additive && layout && layout.id === unit ? unit : null,
      lockedHit,
    };
    if (touch) this.armLongPress();
  }

  pointerMove(input: PointerInput): void {
    const board = this.store.board;
    const id = input.pointerId ?? 1;
    const touch = input.pointerType === "touch";
    if (input.pointerType === "pen") this.penNear = this.penSeen = true;
    if (!board) return;
    if (touch) {
      if (this.penNear || !this.touches.has(id)) return;
      this.touches.set(id, input.screen);
      if (this.gesture?.kind === "pinch") {
        this.pinchMove();
        return;
      }
      if (this.spent) return;
    }
    const gesture = this.gesture;
    if (!gesture) {
      if (touch || this.pending.get()) return;
      const { tool, spaceHand } = this.store.getTool();
      if (isInkTool(tool)) {
        if (spaceHand) this.ink.mark.set(null);
        else if (tool === "eraser") this.ink.eraserAt(input.screen);
        else if (input.pointerType === "pen")
          this.ink.hover(input.screen, this.store.getCamera().k);
        return;
      }
      if (tool !== "select" || spaceHand) return;
      const hit = clickSelection(board, input.point).ids[0] ?? null;
      this.store.setHover(
        hit && !this.store.getSelection().includes(hit) ? hit : null,
      );
      const cell = cellTarget(board, [], input.point);
      // Only where the layout itself is under the pointer, not something that lies on it.
      this.store.setCellHover(
        cell && !cell.full && cell.layout === hit ? cell : null,
      );
      return;
    }
    if (this.owner !== null && id !== this.owner) return;
    switch (gesture.kind) {
      case "pinch":
        return;
      case "ink":
        if (
          this.ink.move(
            input.samples ?? [penSample(input)],
            input.predicted ?? [],
            this.timer,
          )
        ) {
          this.gesture = null;
          this.owner = null;
          this.finishInk();
          this.store.setStatus(EDITOR_LABELS.ink.full);
        }
        return;
      case "erase":
        this.eraseAlong(gesture, input);
        return;
      case "pan": {
        const camera = this.store.getCamera();
        this.store.setCamera(
          panBy(
            camera,
            input.screen.x - gesture.last.x,
            input.screen.y - gesture.last.y,
          ),
        );
        gesture.last = input.screen;
        return;
      }
      case "area": {
        const distance = Math.hypot(
          input.screen.x - gesture.startScreen.x,
          input.screen.y - gesture.startScreen.y,
        );
        if (!gesture.box && distance < gesture.slop) return;
        gesture.box = dragRect(gesture.start, input.point);
        this.store.setDraft(gesture.box);
        return;
      }
      case "create": {
        const distance = Math.hypot(
          input.screen.x - gesture.startScreen.x,
          input.screen.y - gesture.startScreen.y,
        );
        if (gesture.end === null && distance < gesture.slop) return;
        gesture.end = input.point;
        if (gesture.tool === "connector") {
          this.store.setDraft(null, { from: gesture.start, to: input.point });
        } else {
          gesture.last = input;
          const result = snapCreationBox(
            this.visibleSnap(gesture.snapContext),
            creationBox(gesture.tool, gesture.start, input.point),
            gesture.start,
            input.point,
            this.store.getCamera().k,
            !input.snap || input.alt,
          );
          gesture.box = result.box;
          this.store.setDraft(
            result.box,
            null,
            result.guides,
            !!input.snap && input.alt,
          );
        }
        return;
      }
      case "press": {
        const distance = Math.hypot(
          input.screen.x - gesture.startScreen.x,
          input.screen.y - gesture.startScreen.y,
        );
        if (distance < (gesture.touch ? TOUCH_DRAG_THRESHOLD : DRAG_THRESHOLD))
          return;
        this.clearLongPress();
        this.store.setHover(null);
        this.store.setCellHover(null);
        if (gesture.touch && gesture.unit) {
          // A finger dragging an object: it is selected now, then moved.
          if (!this.store.getSelection().includes(gesture.unit))
            this.select([gesture.unit]);
        } else if (gesture.touch && !this.store.getTool().touchMarquee) {
          // A finger on empty canvas pans, from where it touched down.
          this.animation += 1;
          this.gesture = { kind: "pan", last: gesture.startScreen };
          this.store.setTool({ panning: true });
          this.pointerMove(input);
          return;
        }
        if (gesture.unit && this.store.getSelection().includes(gesture.unit)) {
          const plan = movePlan(board, this.store.getSelection());
          this.gesture = {
            kind: "move",
            start: gesture.start,
            movable: plan.movable,
            locked: union(plan.locked, this.leftLocked),
            startSelection: gesture.startSelection,
            dx: 0,
            dy: 0,
            snapContext: createSnapContext(board, plan.movable),
            last: null,
          };
          this.store.setTransforming(true);
          this.store.setLifted(movePatches(board, plan.movable, 0, 0).keys());
        } else {
          this.gesture = {
            kind: "marquee",
            start: gesture.start,
            additive: gesture.additive,
            startSelection: gesture.startSelection,
            units: [],
            lockedIds: [],
          };
        }
        this.pointerMove(input);
        return;
      }
      case "move": {
        gesture.last = input;
        const move = snapMove(
          this.visibleSnap(gesture.snapContext),
          {
            x: input.point.x - gesture.start.x,
            y: input.point.y - gesture.start.y,
          },
          this.store.getCamera().k,
          !input.snap || input.alt,
        );
        gesture.dx = move.delta.x;
        gesture.dy = move.delta.y;
        this.store.preview(
          movePatches(board, gesture.movable, gesture.dx, gesture.dy),
          move.guides,
          !!input.snap && input.alt,
        );
        const target = cellTarget(board, gesture.movable, input.point);
        this.store.setCellTarget(
          target && !this.holds(target, gesture.movable[0]) ? target : null,
        );
        return;
      }
      case "track": {
        if (
          gesture.waitFrom &&
          Math.hypot(
            input.screen.x - gesture.waitFrom.x,
            input.screen.y - gesture.waitFrom.y,
          ) < TOUCH_DRAG_THRESHOLD
        )
          return;
        gesture.waitFrom = null;
        const layout = soleLayout(board, [gesture.layout]);
        const delta =
          gesture.axis === "columns"
            ? input.point.x - gesture.start.x
            : input.point.y - gesture.start.y;
        const drag =
          layout &&
          trackDrag(board, layout, gesture.axis, gesture.index, delta);
        gesture.sizes = drag && drag.sizes;
        this.store.preview(drag && drag.patches);
        return;
      }
      case "crop": {
        if (
          gesture.waitFrom &&
          Math.hypot(
            input.screen.x - gesture.waitFrom.x,
            input.screen.y - gesture.waitFrom.y,
          ) < TOUCH_DRAG_THRESHOLD
        )
          return;
        gesture.waitFrom = null;
        const { from, handle, start } = gesture;
        const delta = {
          x: input.point.x - start.x,
          y: input.point.y - start.y,
        };
        this.showCrop(
          handle ? sizedWindow(from, handle, delta) : movedWindow(from, delta),
        );
        return;
      }
      case "marquee": {
        const rect = dragRect(gesture.start, input.point);
        const result = marqueeSelection(board, rect, marqueeMode(input.alt));
        gesture.units = gesture.additive
          ? union(gesture.startSelection, result.ids)
          : result.ids;
        gesture.lockedIds = result.excluded
          .filter((e) => e.reason === "locked")
          .map((e) => e.id);
        this.store.setMarquee(rect, gesture.units);
        return;
      }
      case "resize": {
        if (gesture.waitFrom) {
          const distance = Math.hypot(
            input.screen.x - gesture.waitFrom.x,
            input.screen.y - gesture.waitFrom.y,
          );
          if (distance < TOUCH_DRAG_THRESHOLD) return;
          gesture.waitFrom = null;
        }
        const delta = {
          x: input.point.x - gesture.start.x,
          y: input.point.y - gesture.start.y,
        };
        gesture.last = input;
        const snapped = snapResize(
          this.visibleSnap(gesture.snapContext),
          gesture.handle,
          delta,
          aspectFor(board, gesture.units, input.shift, this.kindOf),
          this.store.getCamera().k,
          !input.snap || input.alt,
        );
        const from = gesture.snapContext.from;
        const layout = soleLayout(board, gesture.units);
        const to =
          snapped && layout
            ? clampLayoutBox(layout, snapped.box, gesture.handle)
            : snapped?.box;
        gesture.plan =
          from && to
            ? {
                from,
                to,
                patches: scaleObjects(board, gesture.units, from, to),
              }
            : null;
        this.store.preview(
          gesture.plan?.patches ?? null,
          snapped?.guides,
          !!input.snap && input.alt,
        );
        return;
      }
    }
  }

  private visibleSnap(context: SnapContext): SnapContext {
    return visibleSnapContext(
      context,
      this.store.getCamera(),
      this.host.viewport?.(),
    );
  }

  private geometryGesture() {
    const gesture = this.gesture;
    if (gesture?.kind === "move" || gesture?.kind === "resize") return gesture;
    if (gesture?.kind === "create" && gesture.box) return gesture;
    return null;
  }

  /** Alt can change the preview before the next pointer movement. */
  setSnapBypass(alt: boolean): boolean {
    const gesture = this.geometryGesture();
    if (!gesture) return false;
    if (gesture.last?.snap && gesture.last.alt !== alt)
      this.pointerMove({ ...gesture.last, alt });
    return true;
  }

  /** A pointer lifted (`input` names which; absent, the mouse). */
  pointerUp(input?: Pick<PointerInput, "pointerType" | "pointerId">): void {
    const id = input?.pointerId ?? 1;
    if (input?.pointerType === "touch") {
      if (!this.touches.delete(id)) return;
      if (this.gesture?.kind === "pinch") {
        this.gesture = null;
        this.spent = this.touches.size > 0;
        this.host.onCameraMoved?.(this.store.getCamera());
        return;
      }
      if (this.touches.size === 0) this.spent = false;
    }
    if (this.gesture && this.owner !== null && id !== this.owner) return;
    this.clearLongPress();
    this.owner = null;
    const gesture = this.gesture;
    this.gesture = null;
    if (!gesture) return;
    switch (gesture.kind) {
      case "pinch":
      case "crop":
        return;
      case "pan":
        this.store.setTool({ panning: false });
        this.host.onCameraMoved?.(this.store.getCamera());
        return;
      case "ink":
        this.finishInk();
        return;
      case "erase":
        if (input?.pointerType === "touch") this.ink.mark.set(null);
        if (gesture.ids.size > 0)
          this.run(
            EDITOR_LABELS.ink.erase(gesture.ids.size),
            eraseStrokes(this.store.text, [...gesture.ids], this.options()),
          );
        this.store.setErasing([]);
        return;
      case "area":
        this.store.setDraft(null);
        if (gesture.box) this.walk.takeArea(gesture.box);
        else this.walk.takeAt(gesture.start);
        return;
      case "create":
        this.store.setDraft(null);
        this.create(
          gesture.tool,
          gesture.start,
          gesture.end,
          gesture.box ?? undefined,
        );
        return;
      case "press": {
        if (gesture.touch) {
          // A tap: the object under it alone, or nothing (a locked one flashes its badge).
          this.flash(gesture.lockedHit);
          if (!this.enterCellAt(gesture.inside, gesture.start)) {
            this.select(gesture.unit ? [gesture.unit] : []);
            if (gesture.unit) this.openCalcCard(gesture.unit);
          }
          return;
        }
        if (this.enterCellAt(gesture.inside, gesture.start)) return;
        if (gesture.additive) return;
        if (!gesture.unit) this.select([]);
        else if (this.store.getSelection().length > 1)
          this.select([gesture.unit]);
        if (gesture.unit) this.openCalcCard(gesture.unit);
        return;
      }
      case "move":
        this.finishMove(
          gesture.movable,
          gesture.locked,
          gesture.dx,
          gesture.dy,
          gesture.last?.point,
        );
        return;
      case "track": {
        this.store.setTransforming(false);
        this.store.setTrackDrag(null);
        if (
          !gesture.sizes ||
          !this.run(
            EDITOR_LABELS.trackResize,
            changeLayout(
              this.store.text,
              gesture.layout,
              gesture.axis === "columns"
                ? { columns: gesture.sizes }
                : { rows: gesture.sizes },
              this.options(),
            ),
          )
        )
          this.store.preview(null);
        return;
      }
      case "marquee": {
        this.store.setMarquee(null);
        this.store.setSelection(gesture.units);
        this.leftLocked = gesture.lockedIds;
        this.flash(gesture.lockedIds);
        return;
      }
      case "resize": {
        this.store.setTransforming(false);
        const plan = gesture.plan;
        if (!plan) return;
        const result = resizeCommand(
          this.store.text,
          plan.patches,
          this.options(),
        );
        if (!this.run(EDITOR_LABELS.resize(plan.patches.size), result))
          this.store.preview(null);
        return;
      }
    }
  }

  /**
   * The browser took a pointer back (a system gesture, a palm it rejects): its own gesture ends as
   * Escape ends it. Another pointer's gesture goes on, so a rejected palm never takes the pen's stroke.
   */
  pointerCancel(input?: Pick<PointerInput, "pointerType" | "pointerId">): void {
    const id = input?.pointerId ?? 1;
    const gesture = this.gesture;
    const takes =
      gesture?.kind === "pinch"
        ? gesture.a.id === id || gesture.b.id === id
        : !gesture || this.owner === null || this.owner === id;
    if (input?.pointerType === "touch") this.touches.delete(id);
    if (takes) this.cancelGesture();
    if (this.touches.size === 0) this.spent = false;
  }

  /** The pen left the canvas's range: fingers count again. */
  penLeave(): void {
    this.penNear = false;
  }

  // ── Ink ──────────────────────────────────────────────────────────────────

  private get timer() {
    return this.host.timer ?? defaultTimer;
  }

  private startInk(input: PointerInput): void {
    if (this.strokesFull) {
      this.setTool("select");
      this.store.setStatus(EDITOR_LABELS.ink.tooMany);
      return;
    }
    this.gesture = { kind: "ink" };
    this.ink.begin(penSample(input), this.timer);
  }

  /**
   * One finished stroke is one command. A shape Smart assist made is two history steps and one
   * change of the text: the first undo gives the stroke back, the second takes it away.
   */
  private finishInk(): void {
    const drawn = this.ink.finish();
    if (!drawn) return;
    const before = this.store.text;
    const { samples, style, fit } = drawn;
    const result = addStroke(before, samples, style, {
      ...this.options(),
      assist: fit !== null,
    });
    const raw = result.ok ? result.raw : undefined;
    if (fit && result.ok && raw?.ok) {
      this.stopTidyMotion();
      const { draw, convert } = EDITOR_LABELS.ink;
      this.history.record({ label: draw, before, after: raw.text });
      this.history.record({
        label: convert(1),
        before: raw.text,
        after: result.text,
      });
      this.rememberIds(raw.ids ?? []);
      this.commit(result.text);
      this.fittedText = result.text;
      this.host.strokeFitted?.(fit);
    } else this.run(EDITOR_LABELS.ink.draw, result);
    this.ink.clear();
    if (this.tool === "pen" && this.strokesFull) {
      this.setTool("select");
      this.store.setStatus(EDITOR_LABELS.ink.tooMany);
    }
  }

  /** "Keep my stroke": one undo, while the shape is still the last change. */
  keepStroke(): boolean {
    if (this.fittedText === null || this.store.text !== this.fittedText)
      return false;
    this.undo();
    return true;
  }

  /** The strokes of `ids` (the selection) a person may restyle. */
  strokesOf(ids: readonly string[] = this.store.getSelection()): InkObject[] {
    return (
      this.store.board?.objects.filter(
        (object): object is InkObject =>
          object.type === "ink" && !object.locked && ids.includes(object.id),
      ) ?? []
    );
  }

  setSelectedInk(set: Partial<InkStyle>): boolean {
    const strokes = this.strokesOf();
    if (strokes.length === 0) return false;
    return this.run(
      EDITOR_LABELS.ink.edit,
      updateObjects(
        this.store.text,
        strokes.map(({ id }) => ({ id, set })),
        this.options(),
      ),
    );
  }

  /** Smart assist on the selected strokes; the result stays selected. */
  fitSelectedInk(): boolean {
    const strokes = this.strokesOf();
    if (strokes.length === 0) return false;
    const before = this.store.text;
    const result = convertStrokes(
      before,
      strokes.map(({ id }) => id),
      this.options(),
    );
    if (result.ok && !result.changed) {
      this.store.setStatus(EDITOR_LABELS.ink.noFit);
      return false;
    }
    const old = new Set(strokes.map(({ id }) => id));
    const rest = this.store.getSelection().filter((id) => !old.has(id));
    return this.run(
      EDITOR_LABELS.ink.convert(strokes.length),
      result,
      result.ok ? [...rest, ...(result.ids ?? [])] : undefined,
    );
  }

  private startErasing(board: WhiteboardBoard, input: PointerInput): void {
    const strokes = erasableStrokes(board).flatMap((ink) => {
      const box = unitBounds(board, ink.id);
      return box ? [{ ink, box }] : [];
    });
    const gesture = {
      kind: "erase" as const,
      strokes,
      ids: new Set<string>(),
      last: input.point,
    };
    this.gesture = gesture;
    this.eraseAlong(gesture, input);
  }

  private eraseAlong(
    gesture: Extract<Gesture, { kind: "erase" }>,
    input: PointerInput,
  ): void {
    this.ink.eraserAt(input.screen);
    const path = [
      gesture.last,
      ...(input.samples ?? [penSample(input)]).map(({ point }) => point),
    ];
    gesture.last = path.at(-1)!;
    const radius = ERASER_RADIUS / this.store.getCamera().k;
    const swept = spanOf(path)!;
    const near = gesture.strokes.flatMap(({ ink, box }) =>
      !gesture.ids.has(ink.id) &&
      box.x <= swept.x + swept.w + radius &&
      swept.x - radius <= box.x + box.w &&
      box.y <= swept.y + swept.h + radius &&
      swept.y - radius <= box.y + box.h
        ? [ink]
        : [],
    );
    if (near.length === 0) return;
    for (const id of eraseWhiteboardStrokes(near, path, radius))
      gesture.ids.add(id);
    this.store.setErasing(gesture.ids);
  }

  /** The area-select toggle of the tool row (touch only): a finger's drag draws the marquee. */
  setTouchMarquee(on: boolean): void {
    this.store.setTool({ touchMarquee: on });
  }

  /** Two fingers: the one-finger gesture is undone and the camera follows both. */
  private startPinch(): void {
    this.clearLongPress();
    this.cancelGesture();
    const [a, b] = [...this.touches];
    this.animation += 1;
    this.owner = null;
    this.gesture = {
      kind: "pinch",
      start: this.store.getCamera(),
      a: { id: a![0], at: a![1] },
      b: { id: b![0], at: b![1] },
    };
  }

  private pinchMove(): void {
    const gesture = this.gesture;
    if (gesture?.kind !== "pinch") return;
    const a = this.touches.get(gesture.a.id);
    const b = this.touches.get(gesture.b.id);
    if (!a || !b) return;
    this.store.setCamera(
      pinchTransform(gesture.start, gesture.a.at, gesture.b.at, a, b),
    );
  }

  /** A palm's touches before a pen: whatever they started is undone, and they are forgotten. */
  private dropTouches(): void {
    if (this.ownerTouch || this.gesture?.kind === "pinch") this.cancelGesture();
    this.touches.clear();
    this.spent = false;
  }

  private armLongPress(): void {
    this.clearLongPress();
    const timer = this.host.timer ?? defaultTimer;
    this.stopLongPress = timer(() => {
      this.stopLongPress = null;
      const gesture = this.gesture;
      if (gesture?.kind !== "press" || !gesture.touch) return;
      this.gesture = null;
      this.owner = null;
      this.spent = true;
      this.host.openMenu?.(gesture.startScreen, gesture.start);
    }, LONG_PRESS_MS);
  }

  private clearLongPress(): void {
    this.stopLongPress?.();
    this.stopLongPress = null;
  }

  private finishMove(
    movable: string[],
    locked: readonly string[],
    dx: number,
    dy: number,
    /** Where a drag ended; absent for the arrow keys. */
    dropped?: Point,
  ): void {
    this.store.setLifted([]);
    this.store.setTransforming(false);
    this.store.setCellTarget(null);
    if (locked.length > 0) {
      this.store.setStatus(EDITOR_LABELS.lockedNotMoved(locked.length));
      this.flash(locked);
    }
    if (movable.length === 0 || (dx === 0 && dy === 0)) {
      this.store.preview(null);
      return;
    }
    const target = dropped && cellTarget(this.store.board!, movable, dropped);
    if (target && this.dropInCell(target, movable[0]!)) return;
    if (
      !this.run(
        EDITOR_LABELS.move(movable.length),
        this.movedOut(movable, dx, dy, !!dropped),
      )
    )
      this.store.preview(null);
  }

  /**
   * Escape, and the start of anything else: the gesture in progress, what waits for its place
   * (`pending`) and the picking of a step's target all end, and nothing is written.
   */
  cancel(): boolean {
    const ended = this.cancelGesture();
    const picked = this.walk.endPicking();
    return this.dropPending() || picked || ended;
  }

  /** The start geometry and selection come back. */
  private cancelGesture(): boolean {
    const gesture = this.gesture;
    const stoppedTidy = this.stopTidyMotion();
    this.clearLongPress();
    if (!gesture) return stoppedTidy;
    this.gesture = null;
    this.owner = null;
    // Fingers still down do nothing more until they are lifted.
    if (this.touches.size > 0) this.spent = true;
    this.store.preview(null);
    this.store.setLifted([]);
    this.store.setTransforming(false);
    this.store.setMarquee(null);
    this.store.setDraft(null);
    this.store.setCellTarget(null);
    this.store.setTrackDrag(null);
    if (gesture.kind === "pan") this.store.setTool({ panning: false });
    if (gesture.kind === "ink") this.ink.cancel();
    if (gesture.kind === "erase") this.store.setErasing([]);
    // A move keeps what the press selected (the object in hand); a marquee gives back the old set.
    if (gesture.kind === "marquee")
      this.store.setSelection(gesture.startSelection);
    this.reshowCrop(gesture.kind === "crop" ? gesture.from.window : undefined);
    return true;
  }

  // ── Layouts (DG-538) ─────────────────────────────────────────────────────

  private holds({ layout, cell }: CellRef, id: string | undefined): boolean {
    const object = soleLayout(this.store.board, [layout]);
    return !!object && !!id && membersOf(object, cell).includes(id);
  }

  /** A click on the layout that was selected already: its cell there, or the layout in a gap. */
  private enterCellAt(id: string | null, point: Point): boolean {
    const layout = id ? soleLayout(this.store.board, [id]) : null;
    if (!layout) return false;
    const cell = cellAt(layout, point);
    if (cell) this.enterCell({ layout: layout.id, cell });
    else this.store.setCell(null);
    return true;
  }

  /** Selects a cell and says which one it is. */
  enterCell({ layout, cell }: CellRef): void {
    const object = soleLayout(this.store.board, [layout]);
    const index = object?.cells.findIndex(({ id }) => id === cell) ?? -1;
    if (!object || index < 0) return;
    this.store.setCell({ layout, cell });
    this.store.setStatus(
      EDITOR_LABELS.cellName(
        index + 1,
        object.cells.length,
        object.cells[index]!.members.length > 0,
      ),
    );
  }

  /** The selected cell while nothing is in it: what a new object fills. */
  private emptyCell(): (CellRef & { box: Rect }) | null {
    const ref = this.store.getCell();
    const layout = ref && soleLayout(this.store.board, [ref.layout]);
    const box = layout && !layout.locked && cellBounds(layout, ref.cell);
    return box && membersOf(layout, ref.cell).length === 0
      ? { ...ref, box }
      : null;
  }

  /** Where a new object goes without a pointer: the selected empty cell, else the view's centre. */
  private home(): Point {
    const cell = this.emptyCell();
    return cell ? centreOf(cell.box) : this.viewCentre();
  }

  /** A drag ended over a cell. False when nothing in the cell changes hands: it is a plain move. */
  private dropInCell(target: CellRef & { full: boolean }, id: string): boolean {
    if (!target.full && !this.holds(target, id)) {
      const { layout, cell } = target;
      const filled = fillCell(
        this.store.text,
        layout,
        cell,
        id,
        this.options(),
      );
      if (!this.run(EDITOR_LABELS.cellFill, filled)) this.store.preview(null);
      return true;
    }
    // Back where it was: its own cell, or refused by a full one.
    this.store.preview(null);
    if (target.full) {
      this.store.setStatus(EDITOR_LABELS.cellFull);
      this.store.setCellFlash(target);
      const later = this.host.later ?? ((cb, ms) => setTimeout(cb, ms));
      later(() => this.store.setCellFlash(null), FLASH_MS);
    }
    return true;
  }

  /**
   * The move of `ids`, as one result. What was dragged out of its cell leaves it and joins the
   * frame it lands in; the arrow keys adjust content inside its cell until its middle is outside.
   */
  private movedOut(
    ids: readonly string[],
    dx: number,
    dy: number,
    dragged: boolean,
  ): EditResult {
    const board = this.store.board!;
    const leaving = ids.filter((id) => {
      const ref = cellHolding(board, id);
      if (!ref) return false;
      if (dragged) return true;
      const layout = soleLayout(board, [ref.layout]);
      const box = boundsOf(board, [id]);
      if (!layout || !box) return false;
      const { x, y } = centreOf(box);
      return cellAt(layout, { x: x + dx, y: y + dy }) !== ref.cell;
    });
    const staying = ids.filter((id) => !leaving.includes(id));
    const moved = [...ids];
    let result: EditResult = {
      ok: true,
      text: this.store.text,
      changed: false,
    };
    if (staying.length > 0 || leaving.length === 0)
      result = moveCommand(this.store.text, staying, dx, dy, this.options());
    for (const id of leaving) {
      if (!result.ok) return result;
      const box = boundsOf(board, [id]);
      const frame =
        box && frameFor(board, { ...box, x: box.x + dx, y: box.y + dy });
      result = emptyCells(result.text, [id], {
        ...this.options(),
        dx,
        dy,
        ...(frame ? { frame } : {}),
      });
    }
    return result.ok && leaving.length > 0 ? { ...result, ids: moved } : result;
  }

  /** The gap of a layout's tracks, from its Properties field. */
  setLayoutGap(id: string, text: string): boolean {
    const layout = soleLayout(this.store.board, [id]);
    const gap = parseGeometryValue(text, "x");
    if (!layout || layout.locked || gap === null || gap < 0) return false;
    if (layout.gap === gap) return true;
    return this.run(
      EDITOR_LABELS.layoutChange,
      changeLayout(this.store.text, id, { gap }, this.options()),
    );
  }

  /** Removes a layout; one with content asks first whether to keep it. */
  askRemoveLayout(id: string): void {
    const layout = soleLayout(this.store.board, [id]);
    if (!layout || this.busy) return;
    const ask = this.host.askRemoveLayout;
    const full = layout.cells.some((cell) => cell.members.length > 0);
    this.beforeRemoval([id], () => {
      if (full && ask) ask(id);
      else this.removeLayout(id, true);
    });
  }

  /** Deletes `units`; what was in a cell leaves that cell selected. */
  private removeUnits(units: readonly string[], cell?: CellRef): void {
    this.beforeRemoval(units, (result) => {
      const select = cell ? undefined : [];
      this.run(EDITOR_LABELS.remove(units.length), result, select);
      if (cell) this.enterCell(cell);
    });
  }

  /** Runs `remove`, through the host when it takes a frame or a layout with it (DG-541). */
  private beforeRemoval(
    units: readonly string[],
    remove: (result: EditResult) => void,
  ): void {
    const removal = () => removeCommand(this.store.text, units, this.options());
    const result = removal();
    const gone = new Set(result.ok ? result.ids : []);
    const parts = (this.store.board?.objects ?? []).flatMap(({ id, type }) =>
      gone.has(id) && (type === "frame" || type === "layout")
        ? [{ type, id }]
        : [],
    );
    if (parts.length > 0 && this.host.beforeRemoval)
      // The board may have changed before the answer.
      this.host.beforeRemoval(parts, () => remove(removal()));
    else remove(result);
  }

  /** Runs `remove`, after the host's question when other documents show one of `parts`. */
  askRemoval(parts: readonly RemovedPart[], remove: () => void): void {
    if (this.host.beforeRemoval) this.host.beforeRemoval(parts, remove);
    else remove();
  }

  /** Removes a layout, with or without what is in its cells. */
  removeLayout(id: string, keepContent: boolean): boolean {
    const result = keepContent
      ? removeLayout(this.store.text, id, this.options())
      : removeCommand(this.store.text, [id], this.options());
    const kept = result.ok && "kept" in result ? (result.kept as string[]) : [];
    return this.run(EDITOR_LABELS.layoutRemove, result, kept);
  }

  /** The empty cell a new object dropped at `point` would fill; null over a full cell. */
  emptyCellAt(point: Point): CellMark | null {
    const board = this.store.board;
    const target = board && cellTarget(board, [], point);
    return target && !target.full ? target : null;
  }

  /** Fills an empty cell from its plus: a new object, an image file or an Atlas asset. */
  addToCell(ref: CellRef, what: CellAddition): void {
    // Not announced, and what was said of the cell goes: "empty" would stay on the screen while
    // the content is drawn.
    this.store.setCell(ref);
    this.store.setStatus("");
    const cell = this.emptyCell();
    if (!cell) return;
    const at = centreOf(cell.box);
    if (what === "image") this.host.chooseImages?.(at);
    else if (what === "asset") this.addAsset(at);
    else this.place(what);
  }

  /** The keys of a selected cell; null when the key is not one of them. */
  private cellKey(key: string, arrow: boolean): boolean | null {
    const ref = this.store.getCell();
    const layout = ref && soleLayout(this.store.board, [ref.layout]);
    if (!ref || !layout) return null;
    const content = membersOf(layout, ref.cell);
    if (arrow) {
      const next = cellBeside(layout, ref.cell, CELL_ARROWS[key]!);
      if (next) this.enterCell({ layout: layout.id, cell: next });
      return true;
    }
    if (key === "Enter" || key === "F2" || key === "Tab") {
      if (content.length === 0) {
        if (key === "Tab") return null;
        if (!layout.locked) this.host.openCellMenu?.(ref);
        return true;
      }
      this.select([content[0]!]);
      this.show(this.store.board!, content[0]!);
      return true;
    }
    if (key === "Delete" || key === "Backspace") {
      if (content.length > 0) {
        this.removeUnits(content, ref);
      }
      return true;
    }
    return null;
  }

  private layoutIn(board: WhiteboardBoard, box: Rect) {
    const preset = this.store.getTool().layout;
    const room = presetBox(preset, box);
    const frame = frameFor(board, room);
    return addLayout(
      this.store.text,
      { preset, box: room },
      { ...this.options(), ...(frame ? { frame } : {}) },
    );
  }

  // ── Creation ─────────────────────────────────────────────────────────────

  /**
   * One creation gesture ends: a click (`end` null) or a drag from `start` to `end`. The new
   * object is selected and fades in, the tool goes back to Select, and a sticky, a text or a
   * frame opens for typing. Returns the new object's ID, or null when the command refused.
   */
  create(
    tool: CreationTool,
    start: Point,
    end: Point | null,
    box = creationBox(tool, start, end),
  ): string | null {
    const board = this.store.board;
    if (!board) return null;
    const result =
      tool === "connector"
        ? this.connectorFrom(board, start, end)
        : tool === "frame"
          ? this.frameAt(board, box)
          : tool === "layout"
            ? this.layoutIn(board, box)
            : this.objectAt(board, tool, box);
    return this.created(tool, result);
  }

  /**
   * Enter with a creation tool on: one object without a pointer, finished as a click's is. A
   * sticky, a text and a shape go to the view's centre, past any object already there. A frame
   * goes around the selection, else to the view's centre, and takes in what the same box drawn
   * with the pointer would; it comes into view with its title open for typing. A connector runs from the first selected object to the second, from
   * the only one to a free point on its right, else free across the view's centre; its ends bind
   * by ID, so an object lying over the selected one never takes the binding.
   */
  place(tool: CreationTool): string | null {
    const board = this.store.board;
    if (!board) return null;
    const centre = this.viewCentre();
    if (tool === "connector")
      return this.created(tool, this.connectorBetween(board, centre));
    if (tool === "frame") {
      const around = boundsOf(board, this.store.getSelection());
      const box = around
        ? frameAround(around)
        : creationBox(tool, centre, null);
      const id = this.created(tool, this.frameAt(board, box));
      if (id) this.showRect(box);
      return id;
    }
    if (tool === "layout") {
      const box = freeBox(board, tool, centre);
      const id = this.created(tool, this.layoutIn(board, box));
      if (id) this.showRect(box);
      return id;
    }
    const cell = this.emptyCell();
    const box = cell
      ? creationBox(tool, centreOf(cell.box), null)
      : freeBox(board, tool, centre);
    return this.created(tool, this.objectAt(board, tool, box));
  }

  /** The end of every creation: one history step, selected, back to Select, open for typing. */
  private created(tool: CreationTool, result: EditResult): string | null {
    const id = result.ok ? (result.ids?.[0] ?? null) : null;
    this.store.setTool({ tool: "select" });
    // Marked before the commit draws it: its first render fades it in.
    if (id) this.store.markFresh([id]);
    if (!this.run(EDITOR_LABELS.create(tool), result, id ? [id] : undefined))
      return null;
    if (!id) return null;
    if (tool === "sticky" || tool === "text" || tool === "frame")
      this.beginText(id);
    return id;
  }

  /**
   * A double-click with the Select tool: on an object with a text, that text opens for typing;
   * on empty canvas (or a frame's body), a sticky is placed there, open for typing.
   */
  doubleClick(point: Point): void {
    const board = this.store.board;
    if (!board || this.tool !== "select" || this.gesture || this.pending.get())
      return;
    const target = this.textTargetAt(point);
    if (target) {
      this.beginText(target);
      return;
    }
    // An Atlas asset opens its source; it has no text of its own to type.
    // In a group the double-click is the group's, as Enter is.
    const asset = topmostAt(board, point, { labelBox });
    const grouped = board.objects.some(
      (o) => o.type === "group" && o.members.some((id) => id === asset),
    );
    if (asset && !grouped && this.openAsset(asset)) return;
    const hit = clickSelection(board, point);
    const unit = hit.ids[0];
    const empty =
      hit.excluded.length === 0 &&
      (!unit || board.objects.find((o) => o.id === unit)?.type === "frame");
    if (empty) this.create("sticky", point, null);
  }

  private objectAt(
    board: WhiteboardBoard,
    tool: "sticky" | "text" | "shape",
    box: Rect,
  ) {
    const object: NewObject =
      tool === "shape"
        ? { type: "shape", shape: this.store.getTool().shape, box }
        : tool === "text"
          ? { type: "text", box, text: "" }
          : { type: "sticky", box };
    return this.inserted(board, [object], box);
  }

  /**
   * New objects that take up `box` together; the unlocked frame that holds it whole takes them.
   * DG-538: one object whose middle is over an empty cell fills that cell. Over a full cell it
   * stays free: what a person adds is never refused for where it landed.
   */
  private inserted(
    board: WhiteboardBoard,
    objects: readonly NewObject[],
    box: Rect,
  ): EditResult {
    const cell =
      objects.length === 1 ? cellTarget(board, [], centreOf(box)) : null;
    if (cell && !cell.full)
      return fillCell(
        this.store.text,
        cell.layout,
        cell.cell,
        objects[0]!,
        this.options(),
      );
    const frame = frameFor(board, box);
    return insertObjects(this.store.text, objects, {
      ...this.options(),
      ...(frame ? { frame } : {}),
    });
  }

  /** A new frame takes the unlocked top-level units its box holds whole. */
  private frameAt(board: WhiteboardBoard, box: Rect) {
    const members = clickFreeUnits(board, box);
    return frameCommand(this.store.text, { box, members }, this.options());
  }

  /** A connector from the object (or point) at `start` to the one at `end`. */
  private connectorFrom(
    board: WhiteboardBoard,
    start: Point,
    end: Point | null,
  ) {
    const to = end ?? {
      x: start.x + DEFAULT_SIZE.connector.w,
      y: start.y,
    };
    const fromId = bindTargetAt(board, start);
    let toId = bindTargetAt(board, to);
    if (toId === fromId) toId = null;
    const endOf = (id: string | null, point: Point): ConnectEnd =>
      id ?? { point };
    return connect(
      this.store.text,
      { from: endOf(fromId, start), to: endOf(toId, to) },
      this.options(),
    );
  }

  /** Enter's connector: between the selected objects, else free across `centre`. */
  private connectorBetween(board: WhiteboardBoard, centre: Point) {
    const length = DEFAULT_SIZE.connector.w;
    const cell = this.store.getCell();
    const selection = cell ? [cell.cell] : this.store.getSelection();
    const boxes = selection.map((id) => connectableBox(board, id));
    const [first, second] = selection;
    const [box, other] = boxes;
    let ends: { from: ConnectEnd; to: ConnectEnd };
    if (selection.length === 2 && box && other)
      ends = { from: first!, to: second! };
    else if (selection.length === 1 && box)
      ends = {
        from: first!,
        to: { point: { x: box.x + box.w + length, y: box.y + box.h / 2 } },
      };
    else
      ends = {
        from: { point: { x: centre.x - length / 2, y: centre.y } },
        to: { point: { x: centre.x + length / 2, y: centre.y } },
      };
    return connect(this.store.text, ends, this.options());
  }

  // ── Atlas assets (DG-537) ────────────────────────────────────────────────

  /**
   * Puts one Atlas asset on the board, its tile centred on `at` (board units). The drag and the
   * picker both come here (the drag through `placeAssets`), so they write the same fields. `at`
   * null is the view's centre; there, and with `free`, the tile steps past one that already has
   * its exact place. Returns the new placement's ID, or null when it was refused.
   */
  placeAsset({
    at,
    free = at === null,
    ...item
  }: PlacedAsset & { at: Point | null; free?: boolean }): string | null {
    const board = this.store.board;
    if (!board) return null;
    const inCell = at === null && this.emptyCell() !== null;
    const centre = at ?? this.home();
    const point =
      free && !inCell
        ? freePoint(board, [this.tileSizeOf(item)], centre)
        : centre;
    return this.placeAssets([item], point)[0] ?? null;
  }

  /**
   * Puts `items` on the board in a row centred on `at`, as one history step: the one insert path
   * for Atlas assets. Each is a live placement. The row joins the unlocked frame that holds it
   * whole, as any new object does; the new tiles are selected and the tool goes back to Select.
   * Past the limit, or with the board itself among them, nothing is placed and the status says why.
   * A text still open is written first, so the first undo takes back the tiles.
   * `select` false leaves the tool and the selection alone.
   */
  placeAssets(
    items: readonly PlacedAsset[],
    at: Point,
    { select = true }: { select?: boolean } = {},
  ): string[] {
    if (items.length === 0) return [];
    this.cancel();
    this.finishText(this.typed?.() ?? null);
    const board = this.store.board;
    if (!board) return [];
    const { assets } = this.host;
    if (assets?.selfId && items.some((i) => i.assetId === assets.selfId)) {
      this.store.setStatus(EDITOR_LABELS.placeSelf);
      return [];
    }
    const have = board.objects.filter((o) => o.type === "placement").length;
    const limit = WHITEBOARD_LIMITS.placements;
    if (have + items.length > limit) {
      this.store.setStatus(EDITOR_LABELS.placeLimit(have, limit));
      return [];
    }
    const boxes = tileRow(
      items.map((item) => this.tileSizeOf(item)),
      at,
    );
    const result = this.inserted(
      board,
      items.map(({ assetId, part }, i): NewObject => ({
        type: "placement",
        asset: assetId,
        ...(part ? { part } : {}),
        resolution: "live",
        box: boxes[i]!,
      })),
      spanOfBoxes(boxes),
    );
    const ids = result.ok ? [...(result.ids ?? [])] : [];
    if (select) this.store.setTool({ tool: "select" });
    this.store.markFresh(ids);
    return this.run(
      EDITOR_LABELS.placeAssets(items.length),
      result,
      select ? ids : undefined,
    )
      ? ids
      : [];
  }

  private kindOf = (object: WhiteboardObject) =>
    this.host.tiles?.kindOf(object) ?? null;

  private tileSizeOf({ assetId, kind }: PlacedAsset) {
    return tileSize(kind, this.host.assets?.aspectOf(assetId) ?? null);
  }

  /** The placement with this ID on the committed board, or null for any other object. */
  placementOf(id: string) {
    const object = this.store.board?.objects.find((o) => o.id === id);
    return object?.type === "placement" ? object : null;
  }

  /** The canvas's visible part, as the host measures it. */
  get viewport(): { width: number; height: number } | undefined {
    return this.host.viewport?.();
  }

  /** Whether the host has the asset picker. */
  get canAddImage(): boolean {
    return !!this.host.chooseImages;
  }

  /** Pastes the clipboard at the view's centre: the touch screen's button, which has no keys. */
  get paste(): (() => void) | undefined {
    const { paste } = this.host;
    return paste && (() => paste({ at: null, stickies: false }));
  }

  /** Chooses image files for the view's centre; absent where images cannot be stored. */
  get chooseImages(): (() => void) | undefined {
    const { chooseImages } = this.host;
    return chooseImages && (() => chooseImages(null));
  }

  get canPick(): boolean {
    return !!this.host.openPicker && !!this.host.assets?.Picker;
  }

  /** "Add Atlas asset": the picker, then the chosen asset at `at` (null: the view's centre). */
  addAsset(at: Point | null): boolean {
    if (!this.canPick) return false;
    this.cancel();
    this.host.openPicker?.({ kind: "add", at });
    return true;
  }

  /** Whether `id` is an unlocked story on the board that this person may read. */
  canChooseScene(id: string): boolean {
    const placement = this.placementOf(id);
    return (
      this.canPick &&
      !!placement &&
      !placement.locked &&
      this.kindOf(placement) === "story"
    );
  }

  /** "Choose scene…": the picker at that story alone; `setScene` takes the answer. */
  chooseScene(id: string): boolean {
    if (!this.canChooseScene(id)) return false;
    this.cancel();
    this.host.openPicker?.({ kind: "scene", id });
    return true;
  }

  /** Shows one scene of a placed story (null: the whole story), as one history step. */
  setScene(id: string, scene: string | null): boolean {
    const placement = this.placementOf(id);
    if (!placement || (placement.part ?? null) === scene) return false;
    const result = updateObjects(
      this.store.text,
      [{ id, set: { part: scene } }],
      this.options(),
    );
    return this.run(EDITOR_LABELS.changeScene, result, [id]);
  }

  /** What "Use approved version" or "Use latest version" changes of `ids`; null: not offered. */
  private versionPatches(command: VersionCommand, ids: readonly string[]) {
    const objects = ids.flatMap(
      (id) => this.store.board?.objects.find((o) => o.id === id) ?? [],
    );
    return versionPatches(
      command,
      objects,
      (object) => this.host.tiles?.hasApproved?.(object) ?? false,
    );
  }

  /** Opens a placed asset's source (Enter, a double-click, "Open asset"); false when it cannot. */
  openAsset(id: string): boolean {
    const placement = this.placementOf(id);
    return !!placement && !!this.host.tiles?.openAsset(placement);
  }

  // ── Pasted text (DG-536) ─────────────────────────────────────────────────

  /**
   * Puts `pasted` on the board as one text object centred on `at` (null: the view's centre), as one
   * history step, selected; Enter opens it for typing. Its words are kept as they are, with tabs and
   * line breaks. Text of spaces alone adds nothing; text the board has no room for is refused whole
   * and the status says why. Returns the new object's ID, or null.
   */
  placeText(
    pasted: string,
    at: Point | null,
    { select = true }: { select?: boolean } = {},
  ): string | null {
    const text = fieldBreaks(pasted);
    if (text.trim() === "") return null;
    this.cancel();
    this.finishText(this.typed?.() ?? null);
    const board = this.store.board;
    if (!board) return null;
    const refuse = () => {
      this.store.setStatus(EDITOR_LABELS.pasteTooLong);
      return null;
    };
    // Before its lines are measured: this one can have any length.
    if (tooLong(text)) return refuse();
    const size = pastedTextSize(text);
    const centre =
      at === null && this.emptyCell()
        ? this.home()
        : freePoint(board, [size], at ?? this.viewCentre());
    const box = tileRow([size], centre)[0]!;
    const result = this.inserted(board, [{ type: "text", box, text }], box);
    if (result.ok && tooLong(result.text)) return refuse();
    const id = result.ok ? (result.ids?.[0] ?? null) : null;
    if (select) this.store.setTool({ tool: "select" });
    if (id) this.store.markFresh([id]);
    return this.run(
      EDITOR_LABELS.pasteText,
      result,
      id && select ? [id] : undefined,
    )
      ? id
      : null;
  }

  // ── Paste as stickies (DG-536) ───────────────────────────────────────────

  /**
   * Shows the sticky notes `pasted` makes (`splitStickies`) where they would go, their grid centred
   * on `at` (null: the view's centre) as any paste is, until Place or Cancel. Returns false, with
   * the reason in the status, when they cannot be added. Pasting again replaces the preview.
   */
  previewStickies(pasted: string, at: Point | null): boolean {
    this.cancel();
    this.finishText(this.typed?.() ?? null);
    const board = this.store.board;
    if (!board) return false;
    const split = splitStickies(pasted);
    if (!split.ok) {
      this.store.setStatus(split.detail);
      return false;
    }
    const { notes, columns } = split;
    const span = stickiesSpan(notes, columns);
    const centre =
      at === null && notes.length === 1 && this.emptyCell()
        ? this.home()
        : freePoint(board, [span], at ?? this.viewCentre());
    const box = tileRow([span], centre)[0]!;
    const objects = stickyObjects(notes, box);
    const written = (on: WhiteboardBoard): EditResult => {
      const result = this.inserted(on, objects, box);
      return result.ok && tooLong(result.text)
        ? {
            ok: false,
            reason: "invalid",
            detail: EDITOR_LABELS.pasteTooLong,
            diagnostics: [],
          }
        : result;
    };
    // Written once for the preview, so what is shown is what Place writes, and a board that
    // cannot take the notes says so now.
    const tried = written(board);
    const drawn = tried.ok ? sceneOfText(tried.text) : null;
    if (!tried.ok || !drawn?.ok) {
      this.store.setStatus(
        tried.ok ? EDITOR_LABELS.pasteTooLong : tried.detail,
      );
      return false;
    }
    const ids = new Set(tried.ids);
    const before = this.store.getSelection();
    this.setPending([], {
      kind: "stickies",
      before,
      items: drawn.scene.items.filter(({ id }) => ids.has(id)),
      keep: () => {
        const now = this.store.board;
        if (!now) return;
        const result = written(now);
        const made = result.ok ? [...(result.ids ?? [])] : [];
        this.store.markFresh(made);
        this.run(EDITOR_LABELS.pasteStickies(notes.length), result, made);
      },
    });
    return true;
  }

  private setPending(selection: readonly string[], next: Pending): void {
    this.store.setTool({ tool: "select" });
    this.store.setHover(null);
    this.store.setCellHover(null);
    this.select(selection);
    this.pending.set(next);
  }

  /** The bar's second button or Enter: what waits is written as one history step. */
  keepPending(): boolean {
    const pending = this.pending.get();
    if (!pending) return false;
    this.cancelGesture();
    this.pending.set(null);
    if (pending.kind === "crop") this.keepCrop(pending);
    else pending.keep();
    return true;
  }

  /** "Cancel" or Escape: it goes, and what was selected before it is selected again. */
  dropPending(): boolean {
    const pending = this.pending.get();
    if (!pending) return false;
    this.pending.set(null);
    if (pending.kind === "crop") {
      this.endCrop();
      return true;
    }
    const board = this.store.board;
    if (this.store.getSelection().length === 0)
      this.select(
        pending.before.filter((id) => board?.objects.some((o) => o.id === id)),
      );
    return true;
  }

  // ── Crop (DG-536) ────────────────────────────────────────────────────────

  /** The image `id` with its picture, when it can be cropped: unlocked, and its picture is there. */
  private croppable(id: string | undefined) {
    const object = this.store.board?.objects.find((o) => o.id === id);
    if (object?.type !== "image" || object.locked) return null;
    const picture = this.host.tiles?.pictureOf?.(object);
    return picture ? { object, picture } : null;
  }

  /**
   * Shows the whole picture around an image, and the image's box as the window on it, until Apply or
   * Cancel: a drag or the arrow keys move the window, a handle or Mod and the arrow keys size it.
   */
  beginCrop(id: string): boolean {
    this.cancel();
    this.finishText(this.typed?.() ?? null);
    const found = this.croppable(id);
    if (!found) return false;
    const { object, picture } = found;
    const view = cropView(object.box, object.crop, picture);
    this.setPending([id], { kind: "crop", id, picture, view, first: view });
    this.showCrop(view.window);
    return true;
  }

  /** The crop window as it is now: the image is drawn with it, nothing is written. */
  private showCrop(window: Rect): void {
    const pending = this.pending.get();
    if (pending?.kind !== "crop") return;
    const { whole } = pending.view;
    const view =
      window === pending.view.window ? pending.view : { whole, window };
    if (view !== pending.view) this.pending.set({ ...pending, view });
    const { box, crop } = storedCrop(view);
    this.store.setTransforming(true);
    this.store.preview(
      new Map([[pending.id, { box, crop: crop ?? undefined }]]),
    );
  }

  /** After the board or a gesture has changed under a crop: shown again, or over with its image. */
  private reshowCrop(window?: Rect): void {
    const pending = this.pending.get();
    if (pending?.kind !== "crop") return;
    if (this.croppable(pending.id))
      this.showCrop(window ?? pending.view.window);
    else this.dropPending();
  }

  private endCrop(): void {
    this.store.preview(null);
    this.store.setTransforming(false);
  }

  private keepCrop({ id, view, first }: PendingCrop): void {
    this.endCrop();
    if (view === first) return;
    const { box, crop } = storedCrop(view);
    this.run(
      EDITOR_LABELS.crop.name,
      updateObjects(
        this.store.text,
        [{ id, set: { box, crop } }],
        this.options(),
      ),
      [id],
    );
  }

  private cropKey({ key, shift, mod, alt }: KeyInput): boolean {
    const pending = this.pending.get();
    const arrow = ARROWS[key];
    if (pending?.kind !== "crop" || !arrow || alt) return false;
    const by = shift ? ARROW_FINE : ARROW_STEP;
    const delta = { x: arrow[0] * by, y: arrow[1] * by };
    this.showCrop(
      mod
        ? sizedWindow(pending.view, "se", delta)
        : movedWindow(pending.view, delta),
    );
    return true;
  }

  // ── Images (DG-536) ──────────────────────────────────────────────────────

  /**
   * Puts one stored picture on the board in `box`, as one history step, and returns null; or
   * changes nothing and returns the sentence that says why. `refuse` sees the distinct pictures the
   * board would show.
   *
   * It comes when an upload ends, not when a hand asks for it, so it takes nothing away: the tool,
   * the selection, the focus and an open text field stay. What is typed there so far is written
   * first, as its own step. `select` selects the picture, when nothing else is in hand.
   * Call it from `whenIdle`.
   */
  placeImage(
    { media, alt, box }: { media: string; alt: string; box: Rect },
    {
      refuse,
      select = false,
    }: {
      refuse?: (media: ReadonlySet<string>) => string | null;
      select?: boolean;
    } = {},
  ): string | null {
    this.keepTyped();
    const board = this.store.board;
    if (!board) return EDITOR_LABELS.imagesUnreadable;
    const result = this.inserted(
      board,
      [{ type: "image", media, box, alt }],
      box,
    );
    if (!result.ok) return result.detail;
    const shown = new Set([media]);
    for (const object of board.objects)
      if (object.type === "image") shown.add(object.media);
    const refused = refuse?.(shown) ?? null;
    if (refused !== null) return refused;
    const free =
      select &&
      this.tool === "select" &&
      !this.store.getEditing() &&
      this.store.getSelection().length === 0;
    this.run(EDITOR_LABELS.addImage, result, free ? result.ids : undefined);
    return null;
  }

  setBoardStroke(field: StrokeField, value: StrokeValue): boolean {
    if (!this.store.board) return false;
    return this.run(
      EDITOR_LABELS.editStroke,
      editBoardStroke(this.store.text, field, value),
    );
  }

  private changeSelectionStroke(set: Record<string, unknown>): boolean {
    const selected = new Set(this.store.getSelection());
    const objects =
      this.store.board?.objects.filter(
        (object) => selected.has(object.id) && canStyle(object),
      ) ?? [];
    if (objects.length === 0) return false;
    const result = updateObjects(
      this.store.text,
      objects.map(({ id }) => ({ id, set })),
      this.options(),
    );
    return this.run(EDITOR_LABELS.editStroke, result);
  }

  setSelectionStroke(field: StrokeField, value: StrokeValue): boolean {
    return this.changeSelectionStroke({ [field]: value });
  }

  followBoardStroke(): boolean {
    return this.changeSelectionStroke({ line: null, pattern: null });
  }

  pickGuide(id: string): void {
    if (this.busy || !this.store.board?.guides.some((guide) => guide.id === id))
      return;
    this.keepTyped();
    this.store.setGuideSelection(id);
  }

  addRulerGuide(axis: WhiteboardGuide["axis"], coordinate: number): boolean {
    if (this.busy || !Number.isFinite(coordinate)) return false;
    this.keepTyped();
    const at = Number(coordinate.toFixed(2)) || 0;
    const result = addGuide(this.store.text, { axis, at }, this.options());
    if (!this.run(EDITOR_LABELS.guideAdded, result) || !result.ok) return false;
    this.store.setGuideSelection(result.ids?.[0] ?? null);
    return true;
  }

  removeRulerGuide(id: string): boolean {
    return this.run(
      EDITOR_LABELS.guideRemoved,
      removeGuide(this.store.text, id, this.options()),
    );
  }

  setGeometryValue(id: string, field: GeometryField, text: string): boolean {
    const board = this.store.board;
    const selection = this.store.getSelection();
    if (!board || selection.length !== 1 || selection[0] !== id) return false;
    const object = board.objects.find((item) => item.id === id);
    const value = parseGeometryValue(text, field);
    if (value === null || !object || object.locked || !("box" in object))
      return false;
    if (object.box[field] === value) return true;
    if (field === "x" || field === "y") {
      const delta = value - object.box[field];
      return this.run(
        EDITOR_LABELS.geometryChanged,
        moveCommand(
          this.store.text,
          [id],
          field === "x" ? delta : 0,
          field === "y" ? delta : 0,
          this.options(),
        ),
      );
    }
    const typed = typedResizeBox(
      object.box,
      field,
      value,
      aspectFor(board, [id], false, this.kindOf),
    );
    const target =
      typed && object.type === "layout"
        ? clampLayoutBox(object, typed, "se")
        : typed;
    // Smaller than the layout's smallest size, and it already has that size.
    if (
      target &&
      (["x", "y", "w", "h"] as const).every((k) => target[k] === object.box[k])
    )
      return true;
    return (
      !!target &&
      this.run(
        EDITOR_LABELS.geometryChanged,
        resizeCommand(
          this.store.text,
          scaleObjects(board, [id], object.box, target),
          this.options(),
        ),
      )
    );
  }

  private openTidy(): boolean {
    const board = this.store.board;
    const selection = this.store.getSelection();
    if (
      !board ||
      this.tool !== "select" ||
      this.store.getEditing() ||
      this.store.getOverlay().transforming ||
      !canTidySelection(board, selection) ||
      !this.host.openTidy
    )
      return false;
    this.host.openTidy(selection);
    return true;
  }

  commitTidySelection(plan: TidyPlan): boolean {
    if (this.store.board !== plan.board) {
      this.store.setStatus(EDITOR_LABELS.tidyChanged);
      return false;
    }
    const changed = this.run(
      EDITOR_LABELS.tidy,
      applyTidy(this.store.text, plan, this.options()),
    );
    if (changed) this.animateTidy(plan);
    if (plan.lockedIds.length) {
      this.store.setStatus(EDITOR_LABELS.lockedNotMoved(plan.lockedIds.length));
      this.flash(plan.lockedIds);
    }
    return changed;
  }

  private animateTidy(plan: TidyPlan): void {
    const timing = this.host.tidyMotion?.();
    const frame = this.host.frame;
    if (!timing || timing.duration <= 0 || !frame) return;
    const at = prepareTidyMotion(plan);
    const run = (this.tidyRun = {});
    this.store.setTransforming(true);
    this.store.preview(at(0));
    let start: number | undefined;
    const step = (now: number) => {
      if (this.tidyRun !== run) return;
      start ??= now;
      const progress = (now - start) / timing.duration;
      if (progress >= 1) {
        this.stopTidyMotion();
        return;
      }
      this.store.preview(at(timing.ease(progress)));
      frame(step);
    };
    frame(step);
  }

  private stopTidyMotion(): boolean {
    if (!this.tidyRun) return false;
    this.tidyRun = null;
    this.store.preview(null);
    this.store.setTransforming(false);
    return true;
  }

  addConnected(direction: ConnectedDirection): boolean {
    this.keepTyped();
    const board = this.store.board;
    const selection = this.store.getSelection();
    if (!board || selection.length !== 1) return false;
    const connected = addConnectedShape(
      this.store.text,
      board,
      selection[0]!,
      direction,
      this.options(),
    );
    if (!connected) return false;
    if (!this.run(EDITOR_LABELS.addConnected, connected.edit, [connected.id]))
      return false;
    this.beginText(connected.id);
    return true;
  }

  // ── Text editing ─────────────────────────────────────────────────────────

  /**
   * The open text field says how to read it: its text as typed so far, or null while it is as it
   * was opened. Returns the function that takes the reader away.
   */
  readTyped(read: () => string | null): () => void {
    this.typed = read;
    return () => {
      if (this.typed === read) this.typed = null;
    };
  }

  /** Writes what is typed so far as its own history step; the field stays open and goes on. */
  private keepTyped(): void {
    const editing = this.store.getEditing();
    const value = editing ? (this.typed?.() ?? null) : null;
    if (!editing || value === null) return;
    if (this.writeText(editing, value))
      this.store.setEditing({ ...editing, initial: value });
  }

  private writeText({ id, field }: EditingSnapshot, value: string): boolean {
    const result = updateObjects(
      this.store.text,
      [{ id, set: { [field]: value } }],
      this.options(),
    );
    return this.run(EDITOR_LABELS.editText, result, [id]);
  }

  /** The object whose text a double-click at `point` edits, or null. */
  textTargetAt(point: Point): string | null {
    const board = this.store.board;
    return board ? textObjectAt(board, point) : null;
  }

  /**
   * Opens an object's text for typing (Enter with the Select tool, F2, a double-click, a new
   * sticky). A locked object, or one without a text, does not open. The object is selected.
   */
  beginText(id: string): boolean {
    const board = this.store.board;
    const object = board?.objects.find((o) => o.id === id);
    const field = textFieldOf(object);
    if (!object || !field || object.locked) return false;
    this.finishText(null);
    this.cancel();
    const initial = String((object as Record<string, unknown>)[field] ?? "");
    if (this.store.getSelection().join() !== id) this.select([id]);
    this.store.setEditing({ id, field, initial });
    return true;
  }

  /**
   * Leaves the text field: `value` is written as one history step when it differs (null leaves
   * without writing). The object stays selected.
   */
  finishText(value: string | null): void {
    const editing = this.store.getEditing();
    if (!editing) return;
    this.store.setEditing(null);
    if (value === null || value === editing.initial) return;
    this.writeText(editing, value);
  }

  // ── Context menu ─────────────────────────────────────────────────────────

  /**
   * What the context menu opened at `point` (board units) acts on: an object (selected first, as
   * a right-click selects), the selection it belongs to, a locked object (Unlock only), or empty
   * canvas. Without a point (Shift+F10, the Menu key) it is the selection, else the canvas at the
   * view's centre.
   */
  menuTargetAt(point: Point | null): BoardMenuTarget {
    this.cancel();
    const board = this.store.board;
    const selection = this.store.getSelection();
    const unitsTarget = (
      ids: readonly string[],
      at: Point,
    ): BoardMenuTarget => ({
      kind: ids.length > 1 ? "board-selection" : "board-object",
      ids,
      point: at,
      locked: false,
    });
    if (point && board) {
      const hit = clickSelection(board, point);
      const unit = hit.ids[0] ?? null;
      if (unit) {
        if (!selection.includes(unit)) this.select([unit]);
        return unitsTarget(this.store.getSelection(), point);
      }
      const locked = hit.excluded.find((e) => e.reason === "locked");
      if (locked)
        return { kind: "board-object", ids: [locked.id], point, locked: true };
      return { kind: "board-canvas", ids: [], point, locked: false };
    }
    const bounds = this.store.getOverlay().selectionBounds;
    if (selection.length > 0 && bounds)
      return unitsTarget(selection, { x: bounds.x, y: bounds.y + bounds.h });
    return {
      kind: "board-canvas",
      ids: [],
      point: this.viewCentre(),
      locked: false,
    };
  }

  /** Where a keyboard-opened menu shows, in canvas pixels: under the target's left edge. */
  menuAnchor(target: BoardMenuTarget): Point {
    const { x, y, k } = this.store.getCamera();
    const bounds =
      target.ids.length > 0 ? this.store.getOverlay().selectionBounds : null;
    if (!bounds)
      return { x: target.point.x * k + x, y: target.point.y * k + y };
    const w = bounds.w * k;
    return {
      x: bounds.x * k + x + Math.min(w / 2, 24),
      y: (bounds.y + bounds.h) * k + y,
    };
  }

  /** A plain click on a sticky, text or shape that draws a calculation opens its card. */
  private openCalcCard(id: string): void {
    if (this.tool !== "select" || !this.host.openValueCard) return;
    const object = this.store.board?.objects.find((o) => o.id === id);
    if (!object || object.locked || !VALUE_TYPES.includes(object.type)) return;
    const drawn = this.store.getFormulas()?.drawn.get(id);
    if (drawn && drawn.calcs.length > 0)
      this.host.openValueCard({ mode: "calc", id, index: 0 });
  }

  /** Names an object as a value (or stops, with null): one history step. */
  setValueName(id: string, name: string | null): boolean {
    return this.run(
      name ? EDITOR_LABELS.valueNamed(name) : EDITOR_LABELS.valueUnnamed,
      setValueNameCommand(this.store.text, id, name, this.options()),
      [id],
    );
  }

  /** Writes calculation `index` of an object's text as `formula`: one history step. */
  setCalcFormula(id: string, index: number, formula: string): boolean {
    const object = this.store.board?.objects.find((o) => o.id === id);
    const field = textFieldOf(object);
    if (!object || !field) return false;
    const text = String((object as Record<string, unknown>)[field] ?? "");
    const next = replaceCalc(text, index, formula);
    if (next === text) return true;
    return this.run(
      EDITOR_LABELS.calcChanged,
      updateObjects(
        this.store.text,
        [{ id, set: { [field]: next } }],
        this.options(),
      ),
      [id],
    );
  }

  /** The header of the menu: the object's words or kind, the count, or the board. */
  menuLabel(target: BoardMenuTarget): string {
    return pickLabel(this.store.board, target.ids);
  }

  /** Whether `command` is offered for `target` (a locked object offers Unlock only). */
  menuApplies(command: BoardMenuCommand, target: BoardMenuTarget): boolean {
    const board = this.store.board;
    if (!board) return false;
    if (target.locked) return command === "unlock";
    if (command === "paste" || command === "paste-stickies")
      return !!this.host.paste;
    if (command === "copy")
      return target.kind !== "board-canvas" && !!this.host.copy;
    if (command === "export")
      return target.kind !== "board-canvas" && !!this.host.exportSelection;
    if (INSERTS.test(command))
      return (
        target.kind === "board-canvas" &&
        (command !== "add-asset" || this.canPick) &&
        (command !== "add-image" || !!this.host.chooseImages) &&
        (command !== "add-image-link" || !!this.host.askImageLink)
      );
    const objects = target.ids
      .map((id) => board.objects.find((o) => o.id === id))
      .filter((o) => o !== undefined);
    if (target.kind === "board-canvas" || objects.length === 0) return false;
    switch (command) {
      case "edit-text":
        return objects.length === 1 && textFieldOf(objects[0]) !== null;
      case "use-as-value":
        return objects.length === 1 && VALUE_TYPES.includes(objects[0]!.type);
      case "open-asset": {
        const placement =
          objects.length === 1 ? this.placementOf(objects[0]!.id) : null;
        return !!placement && !!this.host.tiles?.canOpen(placement);
      }
      case "choose-scene":
        return objects.length === 1 && this.canChooseScene(objects[0]!.id);
      case "crop":
        return objects.length === 1 && this.croppable(objects[0]!.id) !== null;
      case "use-approved":
      case "use-latest":
        return this.versionPatches(command, target.ids) !== null;
      case "group":
        return objects.length >= 2;
      case "tidy":
        return canTidySelection(board, target.ids);
      case "line-style":
        return objects.some(canStyle) || this.strokesOf(target.ids).length > 0;
      case "ungroup":
        return objects.some((o) => o.type === "group");
      case "unlock":
        return false;
      default:
        return true;
    }
  }

  /**
   * Runs a menu entry on `target`: an entry with a key runs that key (one history step, the same
   * path); Edit text opens the text as Enter does; Lock and Unlock are one step each; a sticky
   * note, a text, a shape and a frame are placed where the menu opened, as the tools' click does,
   * and a paste goes there too.
   */
  menuRun(command: BoardMenuCommand, target: BoardMenuTarget): boolean {
    if (!this.menuApplies(command, target)) return false;
    if (target.kind !== "board-canvas" && !target.locked)
      this.select(target.ids);
    const key = MENU_KEYS[command];
    if (key) return this.onKey(key);
    switch (command) {
      case "edit-text":
        return this.beginText(target.ids[0]!);
      case "use-as-value":
        if (!this.host.openValueCard) return false;
        this.host.openValueCard({ mode: "name", id: target.ids[0]! });
        return true;
      case "tidy":
        return this.openTidy();
      case "line-style":
        if (this.tool !== "select" || this.busy || !this.host.openLineStyle)
          return false;
        this.host.openLineStyle(this.store.getSelection());
        return true;
      case "open-asset":
        return this.openAsset(target.ids[0]!);
      case "choose-scene":
        return this.chooseScene(target.ids[0]!);
      case "crop":
        return this.beginCrop(target.ids[0]!);
      case "use-approved":
      case "use-latest":
        return this.run(
          command === "use-approved"
            ? EDITOR_LABELS.useApproved
            : EDITOR_LABELS.useLatest,
          updateObjects(
            this.store.text,
            this.versionPatches(command, target.ids) ?? [],
            this.options(),
          ),
          target.ids,
        );
      case "add-asset":
        return this.addAsset(target.point);
      case "add-image":
        this.host.chooseImages?.(target.point);
        return true;
      case "add-image-link":
        this.host.askImageLink?.(target.point);
        return true;
      case "lock":
      case "unlock": {
        const on = command === "lock";
        const result = updateObjects(
          this.store.text,
          target.ids.map((id) => ({ id, set: { locked: on } })),
          this.options(),
        );
        // A locked object cannot stay selected; an unlocked one is.
        return this.run(
          EDITOR_LABELS.lock(on, target.ids.length),
          result,
          on ? [] : target.ids,
        );
      }
      case "add-sticky":
        return this.create("sticky", target.point, null) !== null;
      case "add-text":
        return this.create("text", target.point, null) !== null;
      case "add-frame":
        return this.create("frame", target.point, null) !== null;
      case "copy":
        this.host.copy?.(this.store.getSelection());
        return true;
      case "export":
        this.host.exportSelection?.(this.store.getSelection());
        return true;
      case "paste":
      case "paste-stickies":
        this.host.paste?.({
          at: target.point,
          stickies: command === "paste-stickies",
        });
        return true;
      default:
        if (!SHAPE_COMMAND.test(command)) return false;
        // R picks it again, as after a choice in the tool row.
        this.store.setTool({
          shape: command.replace(SHAPE_COMMAND, "") as ShapeKind,
        });
        return this.create("shape", target.point, null) !== null;
    }
  }

  // ── Keys ─────────────────────────────────────────────────────────────────

  /** One key on the focused canvas; true when the editor used it (the caller prevents default). */
  onKey(input: KeyInput): boolean {
    const board = this.store.board;
    if (!board) return false;
    const { key, shift, mod, alt } = input;
    const selection = this.store.getSelection();
    if (key === "Escape") {
      if (this.cancel()) return true;
      if (this.store.getGuideSelection()) {
        this.store.setGuideSelection(null);
        return true;
      }
      if (this.tool !== "select") {
        this.setTool("select");
        return true;
      }
      if (this.store.getCell()) {
        this.store.setCell(null);
        return true;
      }
      if (selection.length === 0) return false;
      this.select([]);
      return true;
    }
    if (this.gesture) return false;
    if (this.pending.get()) {
      if (key === "Enter" && !mod && !alt && !shift) return this.keepPending();
      if (mod && !alt && !shift && key.toLowerCase() === "z")
        return this.dropPending();
      return (
        this.cropKey(input) ||
        this.zoomKey(input) ||
        (mod && !alt && HELD_KEYS.has(key.toLowerCase()))
      );
    }
    if (this.walk.picking && key === "Enter" && !mod && !alt && !shift)
      return this.walk.takeView();
    const guide = this.store.getGuideSelection();
    if (
      guide &&
      !mod &&
      !alt &&
      !shift &&
      (key === "Delete" || key === "Backspace")
    )
      return this.removeRulerGuide(guide);
    if (!mod && alt && shift) {
      if (input.code === "KeyT") return this.openTidy();
      const direction = CONNECTED_KEYS[key];
      if (direction) return this.addConnected(direction);
    }
    const lower = key.toLowerCase();
    if (!mod && !alt && !shift) {
      const tool = TOOL_KEYS[lower];
      if (tool === "layout" && this.host.openLayoutMenu) {
        this.host.openLayoutMenu();
        return true;
      }
      if (tool) {
        this.setTool(tool);
        return true;
      }
      const width =
        this.tool === "pen" &&
        (/^(?:Digit|Numpad)([1-4])$/.exec(input.code ?? "") ??
          /^([1-4])$/.exec(key));
      if (width) {
        this.ink.pickWidth(Number(width[1]));
        return true;
      }
      if (key === "Enter" && isCreationTool(this.tool)) {
        this.place(this.tool);
        return true;
      }
      const inCell = this.cellKey(key, key in CELL_ARROWS);
      if (inCell !== null) return inCell;
      const layout = soleLayout(board, selection);
      if (key === "Enter" && layout) {
        this.enterCell({ layout: layout.id, cell: layout.cells[0]!.id });
        return true;
      }
      if (layout && (key === "Delete" || key === "Backspace")) {
        this.askRemoveLayout(layout.id);
        return true;
      }
      if (key === "Enter" || key === "F2") {
        const only = selection.length === 1 ? selection[0]! : null;
        if (!only) return false;
        return (
          this.beginText(only) || (key === "Enter" && this.openAsset(only))
        );
      }
    }
    if (!mod && !alt && shift && lower === "d" && this.tool === "pen") {
      this.ink.nextBrush();
      return true;
    }
    if (this.zoomKey(input)) return true;
    if (mod && !alt && lower === "g") {
      if (shift) {
        const groups = selection.filter(
          (id) => board.objects.find((o) => o.id === id)?.type === "group",
        );
        if (groups.length === 0) return true;
        const result = ungroup(this.store.text, groups, this.options());
        this.run(
          EDITOR_LABELS.ungroup(groups.length),
          result,
          result.ok ? (result.ids ?? []) : undefined,
        );
        return true;
      }
      if (selection.length < 2) return true;
      const result = group(this.store.text, selection, this.options());
      this.run(
        EDITOR_LABELS.group(selection.length),
        result,
        result.ok ? (result.ids ?? []) : undefined,
      );
      return true;
    }
    if (!alt && (key === "]" || key === "[")) {
      if (selection.length === 0) return true;
      const to: ArrangeTarget =
        key === "]" ? (mod ? "front" : "forward") : mod ? "back" : "backward";
      const result = arrange(this.store.text, selection, to, this.options());
      this.run(EDITOR_LABELS.arrange(to), result, selection);
      return true;
    }
    if (mod && !alt && lower === "z") {
      if (shift) this.redo();
      else this.undo();
      return true;
    }
    if (mod && !alt && !shift && lower === "y") {
      this.redo();
      return true;
    }
    if (mod && !alt && !shift && lower === "a") {
      this.selectAll();
      return true;
    }
    if (mod && !alt && !shift && lower === "d") {
      if (selection.length === 0) return true;
      const result = duplicateCommand(
        this.store.text,
        selection,
        this.options(),
      );
      const copies = result.ok ? (result.copies ?? {}) : {};
      this.run(
        EDITOR_LABELS.duplicate(selection.length),
        result,
        selection.map((id) => copies[id]).filter((id): id is string => !!id),
      );
      return true;
    }
    if (!mod && !alt && (key === "Delete" || key === "Backspace")) {
      if (selection.length === 0) return false;
      this.removeUnits(selection);
      return true;
    }
    if (!mod && !alt && key === "Tab") return this.step(shift ? -1 : 1);
    const arrow = ARROWS[key];
    if (arrow && mod && !alt) {
      if (selection.length === 0) return false;
      const by = shift ? ARROW_FINE : ARROW_STEP;
      const plan = resizePlan(
        board,
        selection,
        "se",
        { x: arrow[0] * by, y: arrow[1] * by },
        // Shift is the fine step here, so a picture of an asset always keeps its shape.
        selection.length === 1 &&
          !!this.placementOf(selection[0]!) &&
          aspectFor(board, selection, false, this.kindOf),
      );
      if (!plan || plan.patches.size === 0) return true;
      const layout = soleLayout(board, selection);
      const patches = layout
        ? scaleObjects(
            board,
            selection,
            plan.from,
            clampLayoutBox(layout, plan.to, "se"),
          )
        : plan.patches;
      const result = resizeCommand(this.store.text, patches, this.options());
      this.run(EDITOR_LABELS.resize(patches.size), result);
      return true;
    }
    if (arrow && !mod && !alt) {
      if (selection.length === 0) return false;
      const by = shift ? ARROW_FINE : ARROW_STEP;
      const plan = movePlan(board, selection);
      this.finishMove(
        plan.movable,
        union(plan.locked, this.leftLocked),
        arrow[0] * by,
        arrow[1] * by,
      );
      return true;
    }
    return false;
  }

  private zoomKey({ key, shift, mod, alt }: KeyInput): boolean {
    if (!mod || alt) return false;
    if (key === "0" && !shift) this.zoomToFit();
    else if (key === "1" && !shift) this.zoomBy("actual");
    else if (key === "=" || key === "+") this.zoomBy(ZOOM_STEP);
    else if (key === "-" || key === "_") this.zoomBy(1 / ZOOM_STEP);
    else return false;
    return true;
  }

  /**
   * Tab and Shift+Tab: the next or previous unit in outline order, brought into view; past the end,
   * focus leaves.
   */
  private step(direction: 1 | -1): boolean {
    const board = this.store.board;
    if (!board) return false;
    const order = outlineUnits(board);
    if (order.length === 0) return false;
    const selection = this.store.getSelection();
    const current =
      selection.length > 0
        ? order.indexOf(
            direction > 0 ? selection[selection.length - 1]! : selection[0]!,
          )
        : -1;
    const next =
      current === -1 ? (direction > 0 ? 0 : -1) : current + direction;
    if (next < 0 || next >= order.length) return false;
    const unit = order[next]!;
    this.select([unit]);
    this.show(board, unit);
    return true;
  }
}

const penSample = ({ point, screen, pressure }: PointerInput): PenSample =>
  pressure === undefined ? { point, screen } : { point, screen, pressure };

/** The tool letters, from the tool row's own list. */
const TOOL_KEYS: Record<string, EditorTool> = Object.fromEntries(
  TOOLS.map(({ tool, key }) => [key.toLowerCase(), tool]),
);

/**
 * The top-level units a new frame's box holds whole, unlocked and not yet in a frame: what a
 * frame drawn around objects takes in.
 */
function clickFreeUnits(board: WhiteboardBoard, box: Rect): string[] {
  const framed = new Set<string>();
  for (const object of board.objects)
    if (object.type === "frame")
      for (const id of object.members) framed.add(id);
  return marqueeSelection(board, box, "enclosing").ids.filter((id) => {
    const object = board.objects.find((o) => o.id === id);
    return (
      object && object.type !== "frame" && !object.locked && !framed.has(id)
    );
  });
}

/** What an empty cell's plus adds. */
export type CellAddition = "sticky" | "text" | "shape" | "image" | "asset";

const CELL_ARROWS: Partial<Record<string, CellDirection>> = {
  ArrowLeft: "left",
  ArrowRight: "right",
  ArrowUp: "up",
  ArrowDown: "down",
};

const within = ({ x, y, w, h }: Rect, point: Point): boolean =>
  point.x >= x && point.x <= x + w && point.y >= y && point.y <= y + h;

const centreOf = ({ x, y, w, h }: Rect): Point => ({
  x: x + w / 2,
  y: y + h / 2,
});

const ARROWS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

function boundsOfItems(store: EditorStore): Rect | null {
  const view = store.view;
  if (!view) return null;
  let rect: Rect | null = null;
  for (const item of store.drawnItems()) {
    const box =
      item.kind === "connector" ? spanOf([item.from, item.to]) : item.box;
    if (!box) continue;
    rect = rect ? unite(rect, box) : box;
  }
  return rect;
}

function spanOf(points: readonly Point[]): Rect | null {
  if (points.length === 0) return null;
  // A loop: an ink stroke may have more points than a call takes arguments.
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { x, y } of points) {
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x);
    bottom = Math.max(bottom, y);
  }
  return { x: left, y: top, w: right - left, h: bottom - top };
}

function unite(a: Rect, b: Rect): Rect {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    w: Math.max(a.x + a.w, b.x + b.w) - x,
    h: Math.max(a.y + a.h, b.y + b.h) - y,
  };
}

export type { ViewTransform };
