/**
 * DG-96 T4 — the canvas half of reordering a tree's siblings under `layout: manual`: drag a card
 * to a new place among its siblings, or press Alt + arrow on a focused card. Every gesture ends in
 * one text edit (`treeReorderEdit`, `spec/dialect/tree-edit.ts`: the order of one `children` list,
 * or of the root `nodes`, never a position), so one gesture is one undo step. Under auto layout
 * the same gesture first asks "Switch to manual layout?" (the shared prompt, answered through
 * `layoutBridge`), as the sequence, marketecture and process kinds do; nothing is written until
 * the author confirms.
 *
 * Dragging uses React Flow's own node drag, held to the siblings' axis (`treeDragClamp`: along x in
 * a top-to-bottom tree, along y left to right, round the ring in a radial one), so a card never
 * travels towards another parent. A bar shows where it would land (`treeGuide`, drawn by
 * `TreeReorderGuide`); the card's own links and cross links are hidden while it moves (their
 * routes lead to its old place). On release the card is put back where the layout has it, then the
 * order is written and the layout draws the new order. A drag of several cards is refused. Alt +
 * arrow along the siblings' axis moves the focused card one place (`←` `→` in a top-to-bottom
 * tree, `↑` `↓` left to right, any of them in a radial one: `→` `↓` clockwise); a held key's
 * repeats are ignored, and a plain arrow does nothing on a card (React Flow's own 5 px move would
 * not be kept). In edit mode every Alt + arrow on a focused card is claimed (`preventDefault`),
 * whatever it does, by the canvas pane (`claimCardAltArrow`, `src/interaction/card-keys.ts`), so
 * the browser never reads it as History Back or Forward; anywhere a card cannot be reordered the
 * key stays the browser's. Each change, or why it was not written, is announced in one polite live
 * region (`TreeReorderStatus`, through `writeTreeChange`).
 *
 * Each write names the order the canvas showed and the order it wants (`TreeReorderChange`); the
 * edit refuses when the text's order has moved on (a second Alt + arrow before the first one's
 * layout landed), so a stale drawing never moves the wrong card.
 *
 * Registered only while the canvas is editable, so read-only views (view mode, presenting, a
 * locked lens, the live view, a drill-down, the published viewer) never reorder: there
 * `nodesDraggable` is false and no handler is wired. A gesture under way when the canvas stops
 * being editable (E or Escape pressed mid-drag; L does nothing on a tree, which has no visual lens)
 * or unmounts is ended there: the card goes back, its
 * links come back, the bar goes, and the card is put back once more when the pointer is released
 * or cancelled (React Flow keeps the drag, following the pointer, until then; a blur does not end
 * it, so it ends nothing here either). A card always goes back to where the layout has it now
 * (`cardsPutBack`: its `geometry`), never to a place read before the canvas was laid out again;
 * a card not laid out yet goes back to where the gesture found it. Only the gesture's own cards
 * are put back, so a rename or move of the file mid-drag (same canvas) changes nothing, and a
 * load (a new canvas: `loadCount` keys the React Flow provider, so this hook mounts afresh) never
 * reaches the next document's nodes. The release listeners go with the first release or cancel,
 * the next gesture or unmount. The bar belongs to the document it was drawn for (`guideFor`), so
 * it never shows on the next one. The first-drag prompt's "Put it back" writes nothing; the card
 * has already been put back.
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type KeyboardEvent,
} from "react";
import { useReactFlow, type Node } from "../compat/flow";
import { focusCanvasElement } from "../interaction/focus-canvas";
import { TREE_NODE_TYPE } from "../spec/flow-spec/tree";
import { cardOf } from "../interaction/card-keys";
import { createStore } from "../state/create-store";
import {
  diagramStore,
  editActions,
  type TextEditFn,
} from "../state/diagram-store";
import { layoutBridge } from "./layout-bridge";
import { treeReorderEdit, type TreeReorderChange } from "./layout-edits";
import {
  treeDragClamp,
  treeDropIndex,
  treeGuide,
  treeMoveAnnouncement,
  treeNudge,
  treeOrder,
  treeSlots,
  type TreeGuide,
  type TreePlanPoint,
  type TreeSiblings,
} from "./tree-reorder-plan";

const ARROWS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]);

/**
 * The window events that end a pointer gesture cut short: the pointer released or cancelled.
 * Never a blur or `visibilitychange`: a blur (L making the pane inert, Tab, Escape, the system
 * taking focus) does not end React Flow's drag (d3-drag's window listeners outlive it), so the card
 * would follow the pointer again after being put back and stay where the real release left it.
 */
const RELEASE_EVENTS = [
  "pointerup",
  "pointercancel",
  "mouseup",
  "touchend",
  "touchcancel",
] as const;

/** What `watchRelease` listens on. */
interface ListenTarget {
  addEventListener: (type: string, fn: () => void, capture: boolean) => void;
  removeEventListener: (type: string, fn: () => void, capture: boolean) => void;
}

/**
 * Call `onRelease` once, on the first of `RELEASE_EVENTS` on `win` (capture, so a handler that
 * stops the event further down cannot hide it), and stop listening then. Returns the function
 * that stops listening without calling it (the next gesture, unmount).
 */
export function watchRelease(
  win: ListenTarget,
  onRelease: () => void,
): () => void {
  let on = true;
  const off = () => {
    if (!on) return;
    on = false;
    for (const type of RELEASE_EVENTS)
      win.removeEventListener(type, once, true);
  };
  function once() {
    if (!on) return;
    off();
    onRelease();
  }
  for (const type of RELEASE_EVENTS) win.addEventListener(type, once, true);
  return off;
}

const isManual = () => diagramStore.get().compiled.ast?.layout === "manual";

/** Which document a bar was drawn for: its workspace path and how many loads the store has seen. */
export const treeDocKey = (state: {
  path: string | null;
  loadCount: number;
}): string => `${state.path ?? ""}#${state.loadCount}`;

export interface TreeReorderState {
  /** The insertion bar while a card is dragged, and the document it was drawn for. */
  guide: { doc: string; rect: TreeGuide } | null;
  /** The live region's text; `key` changes with every announcement, so a repeat is read again. */
  text: string;
  key: number;
}

/** What the canvas draws for a reorder. */
export const treeReorder = createStore<TreeReorderState>({
  guide: null,
  text: "",
  key: 0,
});

/** The bar to draw on document `doc`'s canvas: none when it was drawn for another document. */
export const guideFor = (
  state: TreeReorderState,
  doc: string,
): TreeGuide | null =>
  state.guide && state.guide.doc === doc ? state.guide.rect : null;

const say = (text: string) =>
  treeReorder.set((s) => ({ ...s, text, key: s.key + 1 }));

export function useTreeReorderState<T>(
  select: (state: TreeReorderState) => T,
): T {
  return useSyncExternalStore(treeReorder.subscribe, () =>
    select(treeReorder.get()),
  );
}

/**
 * The edit-mode description a tree card is read with (React Flow's node description), in place of
 * the generic one that promises arrow-key moves a tree card does not make.
 */
export function treeCardDescription(
  radial: boolean,
  direction: string,
): string {
  const keys = radial
    ? "Alt and an arrow key (Right or Down: clockwise)"
    : direction === "LR"
      ? "Alt and the Up or Down arrow"
      : "Alt and the Left or Right arrow";
  return `Press Enter or Space to select this card. Press ${keys} to move it one place among its siblings. Press ? to show its details. Press Escape to cancel.`;
}

/**
 * The id of the tree card a key event is on (the card itself, or anything in it but a text field
 * or a widget with its own keys: `cardOf`), or null. `typeOf` reads a canvas node's type.
 */
export function treeCardOf(
  target: unknown,
  typeOf: (id: string) => string | undefined,
): string | null {
  const id = cardOf(target);
  return id !== null && typeOf(id) === TREE_NODE_TYPE ? id : null;
}

/** A canvas node as far as a put-back reads it. */
interface PutBackNode {
  id: string;
  type?: string;
  position: { x: number; y: number };
  zIndex?: number;
  data?: unknown;
}

/** Where a gesture found each of its cards: its position and its z-index. */
export interface PutBackStart {
  cards: ReadonlyMap<
    string,
    { position: { x: number; y: number }; zIndex: number | undefined }
  >;
}

/** The z-index a dragged card is lifted to while it moves. */
const LIFT = 100;

/**
 * `live` with every card of a gesture back where the layout has it now: its laid-out box
 * (`data.geometry.rect`), so a canvas laid out again mid-gesture (E to view mode, another layout)
 * is never undone by a stale place; a card with no box yet (dragged before its first layout) goes
 * back to where the gesture found it. A card still lifted drops back to its z-index. Only tree
 * cards move: a reload from disk keeps the canvas (no `loadCount` bump) and can turn an id into
 * another kind's node, which is never touched. Every other node is left as it is, and when nothing
 * moves `live` itself comes back (no new array, so React Flow sees no change).
 */
export function cardsPutBack<N extends PutBackNode>(
  live: N[],
  start: PutBackStart,
): N[] {
  let changed = false;
  const next = live.map((node) => {
    const was = start.cards.get(node.id);
    if (!was || node.type !== TREE_NODE_TYPE) return node;
    const rect = (
      node.data as { geometry?: { rect?: { x: number; y: number } } } | null
    )?.geometry?.rect;
    const at = rect ?? was.position;
    const zIndex = node.zIndex === LIFT ? was.zIndex : node.zIndex;
    if (
      node.position.x === at.x &&
      node.position.y === at.y &&
      zIndex === node.zIndex
    )
      return node;
    changed = true;
    return { ...node, position: { x: at.x, y: at.y }, zIndex };
  });
  return changed ? next : live;
}

interface Change extends TreeReorderChange {
  id: string;
  text: string;
}

/**
 * Write `change` through `apply` (the store's `applyEdit`, one undo step) and say what happened in
 * the live region: where the card went, or "That change could not be written." with the reason
 * the edit gave. True when written.
 */
export function writeTreeChange(
  change: TreeReorderChange & { text: string },
  switchOn: boolean,
  apply: (edit: TextEditFn) => boolean = (edit) => editActions.applyEdit(edit),
): boolean {
  let reason = "";
  const written = apply(
    treeReorderEdit(change, switchOn, (why) => {
      reason = why;
    }),
  );
  say(
    written
      ? change.text
      : reason
        ? `That change could not be written. ${reason}`
        : "That change could not be written.",
  );
  return written;
}

/**
 * A pointer gesture in flight: where it found its cards (`PutBackStart`), the links it hid, the
 * siblings (one card).
 */
interface Gesture extends PutBackStart {
  hidden: string[];
  /** Read once when the drag of one card begins, not on every pointer move. */
  siblings: TreeSiblings | null;
}

export interface TreeReorder {
  /** The first-drag prompt was confirmed: write `layout: manual` and the order. */
  keep: () => void;
  /** The first-drag prompt was cancelled: nothing was written. */
  undo: () => void;
  /** CanvasShell props for a tree canvas. */
  props: {
    onNodeDragStart: (event: unknown, node: Node, nodes: Node[]) => void;
    onNodeDrag: (event: unknown, node: Node, nodes: Node[]) => void;
    onNodeDragStop: (event: unknown, node: Node, nodes: Node[]) => void;
    onSelectionDragStart: (event: unknown, nodes: Node[]) => void;
    onSelectionDrag: (event: unknown, nodes: Node[]) => void;
    onSelectionDragStop: (event: unknown, nodes: Node[]) => void;
    onKeyDownCapture: (event: KeyboardEvent) => void;
  };
}

/** `enabled`: a tree file on a canvas that may be edited; `direction`: its tidy depth axis. */
export function useTreeReorder(
  enabled: boolean,
  direction: string,
): TreeReorder {
  const { getNodes, getEdges, setNodes, setEdges } = useReactFlow();
  const gesture = useRef<Gesture | null>(null);
  const pending = useRef<Change | null>(null);

  const siblingsOf = useCallback(
    (id: string) => treeSlots(getNodes(), id, direction),
    [getNodes, direction],
  );

  // The listeners that put a cut-short gesture's card back on release, and whether we are mounted.
  const release = useRef<(() => void) | null>(null);
  const mounted = useRef(true);
  const disarm = useCallback(() => {
    const off = release.current;
    release.current = null;
    off?.();
  }, []);

  /** Every card of `start` back where the layout has it now. */
  const putBack = useCallback(
    (start: Gesture) => setNodes((live) => cardsPutBack(live, start)),
    [setNodes],
  );

  /** End the gesture: put every dragged card back, show the edges it hid, drop the bar. */
  const restore = useCallback(() => {
    const start = gesture.current;
    gesture.current = null;
    treeReorder.set((s) => (s.guide ? { ...s, guide: null } : s));
    if (!start) return null;
    putBack(start);
    if (start.hidden.length > 0) {
      const hidden = new Set(start.hidden);
      setEdges((live) =>
        live.map((e) => (hidden.has(e.id) ? { ...e, hidden: false } : e)),
      );
    }
    return start;
  }, [putBack, setEdges]);

  // The canvas stops being editable (E or Escape mid-drag swaps the drag handlers out) or goes
  // away: end a gesture under way now, and put its card back again once the pointer is released
  // or cancelled (React Flow's drag keeps moving it until then, whatever takes focus). The
  // listeners go with that release, the next gesture or unmount.
  useEffect(() => {
    if (!enabled) return;
    return () => {
      pending.current = null;
      const start = restore();
      if (!start || !mounted.current) return;
      disarm();
      release.current = watchRelease(window, () => {
        release.current = null;
        requestAnimationFrame(() => {
          if (mounted.current) putBack(start);
        });
      });
    };
  }, [enabled, restore, putBack, disarm]);

  // Declared after the effect above, so on unmount its cleanup runs second and removes whatever
  // that one armed (and if not, `mounted` stops it arming at all).
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      disarm();
    };
  }, [disarm]);

  /** Remember where the cards are, lift them, and hide their links while they move. */
  const begin = useCallback(
    (ids: readonly string[]) => {
      // A new gesture: a cut-short one's release listeners are no longer wanted.
      disarm();
      if (gesture.current) return;
      const moving = new Set(ids);
      const hidden = getEdges()
        .filter(
          (e) => !e.hidden && (moving.has(e.source) || moving.has(e.target)),
        )
        .map((e) => e.id);
      gesture.current = {
        cards: new Map(
          getNodes()
            .filter((node) => moving.has(node.id))
            .map((node) => [
              node.id,
              { position: { ...node.position }, zIndex: node.zIndex },
            ]),
        ),
        hidden,
        siblings: ids.length === 1 ? siblingsOf(ids[0]!) : null,
      };
      setNodes((live) =>
        live.map((node) =>
          moving.has(node.id) ? { ...node, zIndex: LIFT } : node,
        ),
      );
      if (hidden.length > 0) {
        const hide = new Set(hidden);
        setEdges((live) =>
          live.map((e) => (hide.has(e.id) ? { ...e, hidden: true } : e)),
        );
      }
    },
    [getNodes, getEdges, setNodes, setEdges, siblingsOf, disarm],
  );

  const write = useCallback((change: Change, switchOn: boolean) => {
    const focused =
      document.activeElement?.closest(".react-flow__node") !== null;
    if (writeTreeChange(change, switchOn) && focused)
      focusCanvasElement(change.id);
  }, []);

  /** Write a change, or ask the first-drag question under auto layout. */
  const settle = useCallback(
    (change: Change) => {
      if (!isManual()) {
        pending.current = change;
        layoutBridge.ask("first-drag");
        return;
      }
      write(change, false);
    },
    [write],
  );

  /** The change that moves card `id` to `index` among `siblings`. */
  const changeOf = useCallback(
    (siblings: TreeSiblings, id: string, index: number): Change => {
      const order = treeOrder(siblings, id, index);
      return {
        id,
        parent: siblings.parent,
        was: siblings.slots.map((slot) => slot.id),
        order,
        text: treeMoveAnnouncement(siblings, order, id),
      };
    },
    [],
  );

  /** The drag's plan for card `id` at React Flow's proposed `position`. */
  const plan = useCallback((id: string, position: TreePlanPoint) => {
    const siblings = gesture.current?.siblings;
    if (!siblings) return null;
    const at = treeDragClamp(siblings, id, position);
    const me = siblings.slots.find((slot) => slot.id === id);
    if (!me) return null;
    const centre = {
      x: at.x + me.rect.width / 2,
      y: at.y + me.rect.height / 2,
    };
    const index = treeDropIndex(siblings, id, centre) ?? 0;
    return { siblings, at, index };
  }, []);

  /** Several cards are dragged: hold them where they were until the drop refuses the gesture. */
  const hold = useCallback(() => {
    const start = gesture.current;
    if (start) putBack(start);
  }, [putBack]);

  const onDrag = useCallback(
    (_event: unknown, node: Node, nodes: Node[]) => {
      if (nodes.length > 1) {
        hold();
        return;
      }
      const planned = plan(node.id, node.position);
      if (!planned) return;
      const { siblings, at, index } = planned;
      setNodes((live) =>
        live.map((n) => (n.id === node.id ? { ...n, position: at } : n)),
      );
      const rect = treeGuide(siblings, node.id, index);
      const doc = treeDocKey(diagramStore.get());
      treeReorder.set((s) => ({ ...s, guide: rect ? { doc, rect } : null }));
    },
    [plan, setNodes, hold],
  );

  const onDragStop = useCallback(
    (_event: unknown, node: Node, nodes: Node[]) => {
      const planned = nodes.length > 1 ? null : plan(node.id, node.position);
      restore();
      if (nodes.length > 1) {
        say("Drag one card at a time to reorder.");
        return;
      }
      if (!planned) return;
      const { siblings, index } = planned;
      const now = siblings.slots.findIndex((slot) => slot.id === node.id);
      if (index === now) return;
      settle(changeOf(siblings, node.id, index));
    },
    [plan, restore, settle, changeOf],
  );

  const keep = useCallback(() => {
    const change = pending.current;
    pending.current = null;
    gesture.current = null;
    if (change) write(change, true);
  }, [write]);
  const undo = useCallback(() => {
    pending.current = null;
    restore();
  }, [restore]);

  // ── Keyboard ──────────────────────────────────────────────────────────────────────

  const onKeyDownCapture = useCallback(
    (event: KeyboardEvent) => {
      if (!enabled || !ARROWS.has(event.key) || event.ctrlKey || event.metaKey)
        return;
      const id = treeCardOf(
        event.target,
        (card) => getNodes().find((n) => n.id === card)?.type,
      );
      if (id === null) return;
      // An arrow key alone would nudge a selected card 5 px (React Flow): nothing here is free.
      // In edit mode the canvas pane claims Alt + arrow (never History Back): `claimCardAltArrow`.
      event.stopPropagation();
      if (!event.altKey || event.shiftKey || event.repeat) return;
      const siblings = siblingsOf(id);
      if (!siblings) return;
      const back = event.key === "ArrowLeft" || event.key === "ArrowUp";
      const alongX = event.key === "ArrowLeft" || event.key === "ArrowRight";
      // The other axis is not this gesture's key (a radial tree takes all four).
      if (siblings.axis === "x" && !alongX) return;
      if (siblings.axis === "y" && alongX) return;
      const slot = siblings.slots.find((s) => s.id === id)!;
      const index = treeNudge(siblings, id, back ? -1 : 1);
      if (index === null) {
        say(`${slot.title} is already ${back ? "first" : "last"}.`);
        return;
      }
      settle(changeOf(siblings, id, index));
    },
    [enabled, getNodes, siblingsOf, settle, changeOf],
  );

  return useMemo(
    () => ({
      keep,
      undo,
      props: {
        onNodeDragStart: (_event: unknown, _node: Node, nodes: Node[]) =>
          begin(nodes.map((n) => n.id)),
        onNodeDrag: onDrag,
        onNodeDragStop: onDragStop,
        onSelectionDragStart: (_event: unknown, nodes: Node[]) =>
          begin(nodes.map((n) => n.id)),
        onSelectionDrag: (_event: unknown, nodes: Node[]) => {
          if (nodes.length > 0) hold();
        },
        onSelectionDragStop: (_event: unknown, nodes: Node[]) => {
          restore();
          if (nodes.length > 1) say("Drag one card at a time to reorder.");
        },
        onKeyDownCapture,
      },
    }),
    [keep, undo, begin, onDrag, onDragStop, restore, hold, onKeyDownCapture],
  );
}
