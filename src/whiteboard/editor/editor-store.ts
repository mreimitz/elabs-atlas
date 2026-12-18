/**
 * DG-534: the whiteboard editor's external store. React free; components read it through
 * `useSyncExternalStore` with per-ID selectors (`use-editor-store.ts`), so a change reaches only
 * the components it concerns:
 *
 * - each drawn object has its own channel (its scene item and whether it is lifted); a selection,
 *   a hover or a marquee never notifies an object;
 * - the object layer's channel is the z-ordered list of drawn IDs, which changes only when an
 *   object is added, removed or reordered;
 * - the overlay channel carries the selection, marquee, hover, lock badges and camera (one
 *   persistent overlay draws them all);
 * - the status channel carries the one status line; the scene channel tells the paper to repaint.
 *
 * Scene items are cached by ID: a new text (or a drag preview) reuses the previous item object when
 * the item is unchanged, so its component's snapshot stays identical and it does not render.
 * Connectors are items like any other, their ends computed from the model (`scene.ts`).
 *
 * The tool channel carries the active tool, the shape it makes and whether the hand is held (the
 * tool row and the cursor read it); the editing channel the one object whose text is being typed.
 * Neither reaches an object, except the edited one (it hides its own text under the field).
 * The drop channel (DG-537) carries the outline of a drag from outside the canvas, which one layer
 * of its own draws: a drag over the board renders no object and not the overlay.
 */
import type { SnapGuide } from "../../spec/whiteboard-snap.mjs";
import {
  boundsOf as boundsOfIds,
  unitBounds,
  withPatches,
  type GeometryPatch,
} from "../../spec/whiteboard-geometry.mjs";
import {
  loadWhiteboard,
  type Rect,
  type WhiteboardBoard,
} from "../../spec/whiteboard-source.mjs";
import type {
  LayoutKind,
  Point,
  ShapeKind,
} from "../../spec/whiteboard-source.mjs";
import { cellBounds, layoutCells } from "../../spec/whiteboard-layout.mjs";
import { sceneOf, type BoardFormulas, type SceneItem } from "../scene";
import { IDENTITY, type ViewTransform } from "../view-transform";
import { resizePlan } from "./editor-commands";
import type { DropPreview } from "./board-drop";
import {
  membersOf,
  sizesAt,
  soleLayout,
  trackLines,
  type CellRef,
  type TrackAxis,
  type TrackLine,
} from "./editor-layouts";
import type { EditorTool, TextField } from "./editor-tools";

/** DG-538: the one selected layout, as the overlay draws it. */
export interface LayoutOverlay {
  readonly id: string;
  /** Cells without content: they show a dotted outline. */
  readonly empty: readonly Rect[];
  /** The selected cell. */
  readonly cell: Rect | null;
  /** The lines between its tracks; none on a locked layout or one that gives cell boxes. */
  readonly lines: readonly TrackLine[];
  /** The line being dragged and the sizes beside it. */
  readonly dragged: {
    readonly line: TrackLine;
    readonly sizes: readonly [number, number];
  } | null;
}

/** DG-538: a cell the pointer is over: where a drag would place, or an empty one to fill. */
export interface CellMark extends CellRef {
  readonly box: Rect;
  /** It has content already: a drop is refused. */
  readonly full: boolean;
}

/** What the persistent overlay draws; a new object whenever any part changes. */
export interface OverlaySnapshot {
  /** Selected units (IDs from the geometry module), in z order. */
  readonly selection: readonly string[];
  /** The union of the selected units' bounds on the shown board; null without a selection. */
  readonly selectionBounds: Rect | null;
  /** The marquee in board units while one is drawn. */
  readonly marquee: Rect | null;
  /** The units the marquee would select now, and their bounds. */
  readonly marqueeUnits: readonly string[];
  readonly marqueeBounds: readonly Rect[];
  /** The unit under the pointer (not selected), and its bounds. */
  readonly hover: string | null;
  readonly hoverBounds: Rect | null;
  /** Locked units whose badge flashes, with their bounds. */
  readonly flash: readonly { id: string; box: Rect }[];
  readonly camera: ViewTransform;
  /** True while a gesture changes geometry (move or resize): the overlay hides its handles. */
  readonly transforming: boolean;
  readonly snapGuides: readonly SnapGuide[];
  readonly snapBypassed: boolean;
  /**
   * Whether a resize of the selection would change anything: false for a selection made only of
   * connectors bound at both ends, which keeps its outline but shows no handles.
   */
  readonly resizable: boolean;
  /** The box a creation drag is drawing, in board units. */
  readonly draft: Rect | null;
  /** The line a connector drag is drawing, in board units. */
  readonly draftLine: { readonly from: Point; readonly to: Point } | null;
  readonly layout: LayoutOverlay | null;
  /** The cell a drag would fill. */
  readonly cellTarget: CellMark | null;
  /** The empty cell under the pointer, which offers a plus. */
  readonly cellHover: CellMark | null;
  /** The full cell that just refused a drop. */
  readonly cellFlash: Rect | null;
}

/** What the tool row and the cursor read. */
export interface ToolSnapshot {
  readonly tool: EditorTool;
  /** The shape the Shape tool makes: the last one picked. */
  readonly shape: ShapeKind;
  /** The layout the Layout tool makes: the last one picked. */
  readonly layout: LayoutKind;
  /** Space is held: the Hand acts whatever the tool. */
  readonly spaceHand: boolean;
  /** A pan is in progress (the grabbing cursor). */
  readonly panning: boolean;
  /** A touch screen is in use: the tool row shows the area-select toggle, handles grow to 44 px. */
  readonly touch: boolean;
  /** On touch, a one-finger drag on empty canvas draws the marquee instead of panning. */
  readonly touchMarquee: boolean;
  readonly snapping: boolean;
}

/** The object whose text is being typed, and which of its keys. */
export interface EditingSnapshot {
  readonly id: string;
  readonly field: TextField;
  /** The text when typing began. */
  readonly initial: string;
}

/**
 * Test seam for carry-over d (the drag preview's cost): when set, every scene computation reports
 * how many objects it covered. Null in the product.
 */
export const sceneProbe: { on: ((objects: number) => void) | null } = {
  on: null,
};

type Listener = () => void;

const EMPTY: readonly string[] = Object.freeze([]);
const NO_GUIDES: readonly SnapGuide[] = Object.freeze([]);

function sameItem(a: SceneItem, b: SceneItem): boolean {
  if (a.kind === "ink" && b.kind === "ink") {
    if (!samePoints(a.points, b.points)) return false;
    const { points: _a, ...one } = a;
    const { points: _b, ...other } = b;
    return JSON.stringify(one) === JSON.stringify(other);
  }
  return JSON.stringify(a) === JSON.stringify(b);
}

/** A long stroke is compared number by number: as text it would cost a frame on a full board. */
function samePoints(a: readonly number[][], b: readonly number[][]): boolean {
  return (
    a === b ||
    (a.length === b.length &&
      a.every((point, i) => {
        const other = b[i] as number[];
        return (
          point.length === other.length &&
          point.every((value, k) => value === other[k])
        );
      }))
  );
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}

const sameMark = (a: CellMark | null, b: CellMark | null) =>
  a === b ||
  (!!a &&
    !!b &&
    a.cell === b.cell &&
    a.layout === b.layout &&
    a.full === b.full);

export class EditorStore {
  /** The committed source text: what the history and the save loop hold. */
  text = "";
  /** The committed board, null while the text is not a valid board. */
  board: WhiteboardBoard | null = null;
  /** The board as shown: the committed board with a gesture's preview patches. */
  view: WhiteboardBoard | null = null;
  /** Problems of the last text that was not a valid board. */
  problems: readonly string[] = EMPTY;

  private items = new Map<string, SceneItem>();
  /** DG-596: the board's calculations; a change recalculates only what depends on it. */
  private formulas: BoardFormulas | undefined;
  private order: readonly string[] = EMPTY;
  private lifted = new Set<string>();
  private erasing = new Set<string>();
  /** Connectors bound to an object (a layout: to any of its cells), by the object's ID. */
  private boundTo = new Map<string, string[]>();
  /** The layout of every cell: a connector on a cell is drawn again with its layout. */
  private layoutOf = new Map<string, string>();
  private previewIds = new Set<string>();
  private snapGuides = NO_GUIDES;
  private snapBypassed = false;

  private selection: readonly string[] = EMPTY;
  private selectedGuide: string | null = null;
  private marquee: Rect | null = null;
  private marqueeUnits: readonly string[] = EMPTY;
  private hover: string | null = null;
  private flash: readonly string[] = EMPTY;
  private camera: ViewTransform = IDENTITY;
  private transforming = false;
  private overlaySnapshot: OverlaySnapshot | null = null;
  private draft: Rect | null = null;
  private draftLine: { from: Point; to: Point } | null = null;
  private cell: CellRef | null = null;
  private trackDrag: { axis: TrackAxis; index: number } | null = null;
  private cellTarget: CellMark | null = null;
  private cellHover: CellMark | null = null;
  private cellFlash: CellRef | null = null;
  private resizableFor: {
    board: WhiteboardBoard | null;
    selection: readonly string[];
    value: boolean;
  } | null = null;
  private status = "";
  /** How long the status line shows the present status. */
  statusMs = 5000;
  private toolSnapshot: ToolSnapshot = {
    tool: "select",
    shape: "rect",
    layout: "grid",
    spaceHand: false,
    panning: false,
    touch: false,
    touchMarquee: false,
    snapping: true,
  };
  private editing: EditingSnapshot | null = null;
  private drop: DropPreview | null = null;
  /** Objects just created: each fades in once when it mounts. */
  private fresh = new Set<string>();

  private itemListeners = new Map<string, Set<Listener>>();
  private orderListeners = new Set<Listener>();
  private overlayListeners = new Set<Listener>();
  private statusListeners = new Set<Listener>();
  private sceneListeners = new Set<Listener>();
  private cameraListeners = new Set<Listener>();
  private toolListeners = new Set<Listener>();
  private editingListeners = new Set<Listener>();
  private boardListeners = new Set<Listener>();
  private dropListeners = new Set<Listener>();

  // ── Subscriptions ────────────────────────────────────────────────────────

  subscribeItem(id: string, listener: Listener): () => void {
    let set = this.itemListeners.get(id);
    if (!set) this.itemListeners.set(id, (set = new Set()));
    set.add(listener);
    return () => {
      set.delete(listener);
      if (set.size === 0) this.itemListeners.delete(id);
    };
  }
  subscribeOrder = (listener: Listener) => add(this.orderListeners, listener);
  subscribeOverlay = (listener: Listener) =>
    add(this.overlayListeners, listener);
  subscribeStatus = (listener: Listener) => add(this.statusListeners, listener);
  subscribeScene = (listener: Listener) => add(this.sceneListeners, listener);
  subscribeCamera = (listener: Listener) => add(this.cameraListeners, listener);
  subscribeTool = (listener: Listener) => add(this.toolListeners, listener);
  /** D2c-2: the committed board changed (the outline reads it; a gesture's preview does not). */
  subscribeBoard = (listener: Listener) => add(this.boardListeners, listener);
  subscribeEditing = (listener: Listener) =>
    add(this.editingListeners, listener);
  /** DG-537: what a drag from outside the canvas would drop changed. */
  subscribeDrop = (listener: Listener) => add(this.dropListeners, listener);

  // ── Snapshots ────────────────────────────────────────────────────────────

  item(id: string): SceneItem | undefined {
    return this.items.get(id);
  }
  isLifted(id: string): boolean {
    return this.lifted.has(id);
  }

  /** DG-535: the eraser in hand has touched this stroke; it goes on release. */
  isErasing(id: string): boolean {
    return this.erasing.has(id);
  }
  getOrder = (): readonly string[] => this.order;
  getBoard = (): WhiteboardBoard | null => this.board;
  /** DG-596: what the board's calculations came to (for the calculation card). */
  getFormulas = (): BoardFormulas | undefined => this.formulas;
  getStatus = (): string => this.status;
  getCamera = (): ViewTransform => this.camera;
  getSelection(): readonly string[] {
    return this.selection;
  }
  getTool = (): ToolSnapshot => this.toolSnapshot;
  getEditing = (): EditingSnapshot | null => this.editing;
  getDrop = (): DropPreview | null => this.drop;
  isEditing(id: string): boolean {
    return this.editing?.id === id;
  }
  /** Whether `id` was just created; true once, so only its first mount fades in. */
  takeFresh(id: string): boolean {
    return this.fresh.delete(id);
  }
  /** Every drawn item, in z order (the paper's halo reads it). */
  drawnItems(): SceneItem[] {
    const out: SceneItem[] = [];
    for (const id of this.order) {
      const item = this.items.get(id);
      if (item) out.push(item);
    }
    return out;
  }
  getOverlay = (): OverlaySnapshot => {
    if (this.overlaySnapshot) return this.overlaySnapshot;
    const view = this.view;
    const bounds = (id: string) => (view ? unitBounds(view, id) : null);
    const marqueeBounds: Rect[] = [];
    for (const id of this.marqueeUnits) {
      const box = bounds(id);
      if (box) marqueeBounds.push(box);
    }
    const flash: { id: string; box: Rect }[] = [];
    for (const id of this.flash) {
      const box = bounds(id);
      if (box) flash.push({ id, box });
    }
    this.overlaySnapshot = {
      selection: this.selection,
      selectionBounds:
        view && this.selection.length > 0
          ? boundsOfIds(view, this.selection)
          : null,
      marquee: this.marquee,
      marqueeUnits: this.marqueeUnits,
      marqueeBounds,
      hover: this.hover,
      // A selected object shows its selection, not a hover outline (Select all under the pointer).
      hoverBounds:
        this.hover && !this.selection.includes(this.hover)
          ? bounds(this.hover)
          : null,
      flash,
      camera: this.camera,
      transforming: this.transforming,
      snapGuides: this.snapGuides,
      snapBypassed: this.snapBypassed,
      resizable: this.resizable(),
      draft: this.draft,
      draftLine: this.draftLine,
      layout: this.layoutOverlay(),
      cellTarget: this.cellTarget,
      cellHover: this.cellHover,
      cellFlash: this.cellFlash && this.cellBox(this.cellFlash),
    };
    return this.overlaySnapshot;
  };

  private layoutOverlay(): LayoutOverlay | null {
    const layout = soleLayout(this.view, this.selection);
    if (!layout) return null;
    const lines = layout.locked ? [] : trackLines(layout);
    const drag = this.trackDrag;
    const line =
      drag && lines.find((l) => l.axis === drag.axis && l.index === drag.index);
    const sizes = drag && sizesAt(layout, drag.axis, drag.index);
    return {
      id: layout.id,
      empty: layoutCells(layout)
        .filter(({ id }) => membersOf(layout, id).length === 0)
        .map(({ box }) => box),
      cell: this.cell && cellBounds(layout, this.cell.cell),
      lines,
      dragged: line && sizes ? { line, sizes } : null,
    };
  }

  private cellBox({ layout, cell }: CellRef): Rect | null {
    const object = soleLayout(this.view, [layout]);
    return object && cellBounds(object, cell);
  }

  /** Cached per committed board and selection: a camera frame never plans a resize. */
  private resizable(): boolean {
    const board = this.board;
    const selection = this.selection;
    const cached = this.resizableFor;
    if (cached && cached.board === board && cached.selection === selection)
      return cached.value;
    const value =
      !!board &&
      selection.length > 0 &&
      (resizePlan(board, selection, "se", { x: 8, y: 8 }, false)?.patches
        .size ?? 0) > 0;
    this.resizableFor = { board, selection, value };
    return value;
  }

  // ── Changes ──────────────────────────────────────────────────────────────

  /** Takes a new committed text; false (and the board kept) when it is not a valid board. */
  setText(text: string): boolean {
    this.text = text;
    const loaded = loadWhiteboard(text);
    if (!loaded.board) {
      this.problems = loaded.diagnostics.map((d) => d.message);
      return false;
    }
    this.problems = EMPTY;
    this.board = loaded.board;
    this.view = loaded.board;
    this.previewIds.clear();
    this.snapGuides = NO_GUIDES;
    this.snapBypassed = false;
    this.indexBindings(loaded.board);
    this.refresh(loaded.board);
    const live = new Set(loaded.board.objects.map((o) => o.id));
    const kept = this.selection.filter((id) => live.has(id));
    if (kept.length !== this.selection.length) this.selection = kept;
    if (
      this.selectedGuide &&
      !loaded.board.guides.some(({ id }) => id === this.selectedGuide)
    )
      this.selectedGuide = null;
    if (this.hover && !live.has(this.hover)) this.hover = null;
    if (
      this.cell &&
      !(kept.includes(this.cell.layout) && this.cellBox(this.cell))
    )
      this.cell = null;
    this.cellHover = null;
    if (this.editing && !live.has(this.editing.id)) this.setEditing(null);
    this.touchOverlay();
    for (const listener of this.boardListeners) listener();
    return true;
  }

  /**
   * Shows a gesture's geometry without committing it: the committed board with `patches`
   * merged. Only the patched objects and the connectors bound to them are recomputed and
   * notified. `null` returns to the committed board.
   */
  preview(
    patches: ReadonlyMap<string, GeometryPatch> | null,
    guides: readonly SnapGuide[] = NO_GUIDES,
    bypassed = false,
  ): void {
    const board = this.board;
    if (!board) return;
    this.snapGuides = guides;
    this.snapBypassed = bypassed;
    const affected = new Set(this.previewIds);
    this.previewIds.clear();
    if (patches && patches.size > 0) {
      for (const id of patches.keys()) {
        affected.add(id);
        this.previewIds.add(id);
        for (const connector of this.boundTo.get(id) ?? []) {
          affected.add(connector);
          this.previewIds.add(connector);
        }
      }
      this.view = withPatches(board, patches);
    } else this.view = board;
    this.refreshSome(this.view, affected);
    this.touchOverlay();
  }

  /** Marks the objects a move lifts (they draw a soft shadow); notifies only those that change. */
  setLifted(ids: Iterable<string>): void {
    const next = new Set(ids);
    const changed: string[] = [];
    for (const id of this.lifted) if (!next.has(id)) changed.push(id);
    for (const id of next) if (!this.lifted.has(id)) changed.push(id);
    if (changed.length === 0) return;
    this.lifted = next;
    for (const id of changed) this.emitItem(id);
  }

  /** The strokes the eraser in hand has touched; notifies only those that change. */
  setErasing(ids: Iterable<string>): void {
    const next = new Set(ids);
    const changed = [...this.erasing, ...next].filter(
      (id) => next.has(id) !== this.erasing.has(id),
    );
    if (changed.length === 0) return;
    this.erasing = next;
    for (const id of changed) this.emitItem(id);
  }

  setSelection(ids: readonly string[]): void {
    const same = sameList(ids, this.selection);
    if (same && !this.selectedGuide) return;
    if (!same) {
      this.selection = ids.length === 0 ? EMPTY : [...ids];
      this.cell = null;
    }
    this.selectedGuide = null;
    this.touchOverlay();
  }

  getGuideSelection = () => this.selectedGuide;

  setGuideSelection(id: string | null): void {
    if (id === this.selectedGuide) return;
    this.selectedGuide = id;
    if (id) {
      this.selection = EMPTY;
      this.cell = null;
    }
    this.touchOverlay();
  }

  getCell = (): CellRef | null => this.cell;

  /** DG-538: selects a cell, and with it the layout it is in; null goes back to the layout. */
  setCell(cell: CellRef | null): void {
    if (cell) this.setSelection([cell.layout]);
    if (cell?.cell === this.cell?.cell && cell?.layout === this.cell?.layout)
      return;
    this.cell = cell;
    this.touchOverlay();
  }

  setTrackDrag(drag: { axis: TrackAxis; index: number } | null): void {
    if (!drag && !this.trackDrag) return;
    this.trackDrag = drag;
    this.touchOverlay();
  }

  setCellTarget(mark: CellMark | null): void {
    if (sameMark(mark, this.cellTarget)) return;
    this.cellTarget = mark;
    this.touchOverlay();
  }

  setCellHover(mark: CellMark | null): void {
    if (sameMark(mark, this.cellHover)) return;
    this.cellHover = mark;
    this.touchOverlay();
  }
  getCellHover = (): CellMark | null => this.cellHover;

  setCellFlash(cell: CellRef | null): void {
    if (!cell && !this.cellFlash) return;
    this.cellFlash = cell;
    this.touchOverlay();
  }

  setMarquee(rect: Rect | null, units: readonly string[] = EMPTY): void {
    this.marquee = rect;
    this.marqueeUnits = units;
    this.touchOverlay();
  }

  setHover(id: string | null): void {
    if (id === this.hover) return;
    this.hover = id;
    this.touchOverlay();
  }

  setFlash(ids: readonly string[]): void {
    if (sameList(ids, this.flash)) return;
    this.flash = ids;
    this.touchOverlay();
  }

  setTransforming(on: boolean): void {
    if (on === this.transforming) return;
    this.transforming = on;
    this.touchOverlay();
  }

  setCamera(camera: ViewTransform): void {
    if (
      camera.x === this.camera.x &&
      camera.y === this.camera.y &&
      camera.k === this.camera.k
    )
      return;
    this.camera = camera;
    for (const listener of [...this.cameraListeners]) listener();
    this.touchOverlay();
  }

  /** Shows `status` for `ms`; a confirmation goes sooner than a refusal, which takes reading. */
  /** Says `status` for `ms`; 0 says it until something else is said. */
  setStatus(status: string, ms = 5000): void {
    if (status === this.status) return;
    this.status = status;
    this.statusMs = ms;
    for (const listener of [...this.statusListeners]) listener();
  }

  setTool(change: Partial<ToolSnapshot>): void {
    const next = { ...this.toolSnapshot, ...change };
    const now = this.toolSnapshot;
    if (
      next.tool === now.tool &&
      next.shape === now.shape &&
      next.layout === now.layout &&
      next.spaceHand === now.spaceHand &&
      next.panning === now.panning &&
      next.touch === now.touch &&
      next.touchMarquee === now.touchMarquee &&
      next.snapping === now.snapping
    )
      return;
    this.toolSnapshot = next;
    for (const listener of [...this.toolListeners]) listener();
  }

  /** Starts or ends typing into one object; only that object (and the old one) is notified. */
  setEditing(editing: EditingSnapshot | null): void {
    const before = this.editing;
    if (
      before?.id === editing?.id &&
      before?.field === editing?.field &&
      before?.initial === editing?.initial
    )
      return;
    this.editing = editing;
    if (before && before.id !== editing?.id) this.emitItem(before.id);
    if (editing && editing.id !== before?.id) this.emitItem(editing.id);
    for (const listener of [...this.editingListeners]) listener();
  }

  /** DG-537: what a drop would do now; null when nothing is dragged over the canvas. */
  setDrop(drop: DropPreview | null): void {
    if (drop === this.drop) return;
    this.drop = drop;
    for (const listener of [...this.dropListeners]) listener();
  }

  markFresh(ids: Iterable<string>): void {
    for (const id of ids) this.fresh.add(id);
  }

  /** The box or line a creation drag shows; null clears both. */
  setDraft(
    draft: Rect | null,
    line: { from: Point; to: Point } | null = null,
    guides: readonly SnapGuide[] = NO_GUIDES,
    bypassed = false,
  ): void {
    if (
      draft === this.draft &&
      line === this.draftLine &&
      guides === this.snapGuides &&
      bypassed === this.snapBypassed
    )
      return;
    this.draft = draft;
    this.draftLine = line;
    this.snapGuides = guides;
    this.snapBypassed = bypassed;
    this.touchOverlay();
  }

  // ── Internals ────────────────────────────────────────────────────────────

  private indexBindings(board: WhiteboardBoard): void {
    this.boundTo.clear();
    this.layoutOf.clear();
    for (const object of board.objects)
      if (object.type === "layout")
        for (const cell of object.cells) this.layoutOf.set(cell.id, object.id);
    for (const object of board.objects) {
      if (object.type !== "connector") continue;
      for (const end of [object.from, object.to]) {
        if (!("object" in end)) continue;
        const target = this.layoutOf.get(end.object) ?? end.object;
        const list = this.boundTo.get(target);
        if (list) list.push(object.id);
        else this.boundTo.set(target, [object.id]);
      }
    }
  }

  /**
   * A gesture frame's recompute (carry-over d): scene items for `ids` only, from those objects
   * and the objects their connectors are bound to (an end's place needs its target's box). The
   * z-order does not change during a gesture.
   */
  private refreshSome(board: WhiteboardBoard, ids: ReadonlySet<string>) {
    if (ids.size === 0) return;
    const byId = new Map<string, WhiteboardBoard["objects"][number]>();
    for (const object of board.objects) byId.set(object.id, object);
    const subset = new Set<string>();
    for (const id of ids) {
      const object = byId.get(id);
      if (!object) continue;
      subset.add(id);
      if (object.type === "connector")
        for (const end of [object.from, object.to])
          if ("object" in end)
            subset.add(this.layoutOf.get(end.object) ?? end.object);
    }
    const objects = board.objects.filter((object) => subset.has(object.id));
    sceneProbe.on?.(objects.length);
    const changed: string[] = [];
    for (const item of sceneOf(
      { ...board, objects },
      { formulas: this.formulas },
    ).items) {
      if (!ids.has(item.id)) continue;
      const previous = this.items.get(item.id);
      if (previous && sameItem(previous, item)) continue;
      this.items.set(item.id, item);
      changed.push(item.id);
    }
    for (const id of changed) this.emitItem(id);
    if (changed.length > 0)
      for (const listener of [...this.sceneListeners]) listener();
  }

  /** Recomputes every scene item and notifies the ones that changed. */
  private refresh(board: WhiteboardBoard) {
    sceneProbe.on?.(board.objects.length);
    const scene = sceneOf(board, { previous: this.formulas });
    this.formulas = scene.formulas;
    const changed: string[] = [];
    const nextOrder: string[] = [];
    const seen = new Set<string>();
    for (const item of scene.items) {
      nextOrder.push(item.id);
      seen.add(item.id);
      const previous = this.items.get(item.id);
      if (previous && sameItem(previous, item)) continue;
      this.items.set(item.id, item);
      changed.push(item.id);
    }
    for (const id of [...this.items.keys()])
      if (!seen.has(id)) {
        this.items.delete(id);
        changed.push(id);
      }
    for (const id of [...this.lifted])
      if (!seen.has(id)) this.lifted.delete(id);
    for (const id of [...this.erasing])
      if (!seen.has(id)) this.erasing.delete(id);
    if (!sameList(nextOrder, this.order)) {
      this.order = nextOrder;
      for (const listener of [...this.orderListeners]) listener();
    }
    for (const id of changed) this.emitItem(id);
    if (changed.length > 0)
      for (const listener of [...this.sceneListeners]) listener();
  }

  private emitItem(id: string): void {
    const set = this.itemListeners.get(id);
    if (set) for (const listener of [...set]) listener();
  }

  private touchOverlay(): void {
    this.overlaySnapshot = null;
    for (const listener of [...this.overlayListeners]) listener();
  }
}

function add(set: Set<Listener>, listener: Listener): () => void {
  set.add(listener);
  return () => set.delete(listener);
}
