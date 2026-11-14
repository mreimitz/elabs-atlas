/**
 * DG-94 P4c — the canvas half of dragging a process step under `layout: manual`. A step slides
 * across its lane, inside its cell and between its in-row neighbours, and keeps its row along the
 * flow (`process-drag-rule.ts`; the family attaches each step's range as `geometry.drag`). Every
 * pointer move is clamped to that range, so the step never leaves its cell and the preview is the
 * drop; on release one text edit writes only that step's `position` (`processPositionEdit`), so
 * one drag is one undo step. Escape during a drag puts the step back and writes nothing. While a
 * step is dragged or nudged its edges are hidden (their routes still lead to its old place) until
 * the re-place that follows the edit (`replaceKey`, `useDiagramLayout`) draws them re-routed,
 * without moving the camera. A selection drag of one step is a drag of that step; a drag of
 * several steps is refused from its start (they stay put, "Drag one step at a time.").
 *
 * P4e: a gesture is the start event React Flow passes (a selection drag sends a node start and a
 * selection start with the same event), and it ends with its stop, or else when its pointer is
 * released or a step it drags is removed: React Flow aborts a drag on a second touch or when the
 * dragged node goes away and then sends no stop. Such a gesture is ended quietly, everything put
 * back, so the next drag starts afresh and the Esc listener never outlives the gesture.
 *
 * Keyboard: Alt + arrow across the flow nudges the focused step by `NUDGE` px, one edit (one undo
 * step) and one announcement per press, as Alt + arrow reorders a marketecture tile; a held key's
 * repeats are ignored. A plain arrow does nothing on a step (React Flow's own 5 px move would not
 * be kept).
 *
 * Under auto layout the first drag or nudge asks "Switch to manual layout?" (the shared prompt,
 * answered through `layoutBridge`): Switch writes `layout: manual` and that step's position in
 * one edit; Put it back returns the step to its place. Registered only while the canvas is
 * editable, so read-only views (view mode, presenting, a locked lens, the live view, a
 * drill-down, the published viewer) never drag: there `nodesDraggable` is false and no handler
 * is wired.
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type KeyboardEvent,
} from "react";
import { useSyncExternalStore } from "react";
import { useReactFlow, type Node } from "../compat/flow";
// P4: library gap — flow does not re-export `useStoreApi` (verified-apis.md → flow, "Not
// re-exported by flow"); read straight from the engine, as use-diagram-layout.ts does. P4e: a
// gesture watches the node lookup for its steps being removed mid-drag.
import { useStoreApi } from "@xyflow/react";
import { focusCanvasElement } from "../interaction/focus-canvas";
import type { ProcLayoutDirection } from "../spec/flow-spec/process-layout";
import { PROC_STEP_TYPE, type ProcStepData } from "../spec/flow-spec/process";
import { procStepName } from "../nodes/process/process-data";
import { createStore } from "../state/create-store";
import { diagramStore, editActions } from "../state/diagram-store";
import { layoutBridge } from "./layout-bridge";
import { processPositionEdit } from "./layout-edits";
import {
  acrossAxis,
  clampToRange,
  writtenPosition,
  type ProcPosition,
  type StepDragRange,
} from "./process-drag-rule";

/** How far one Alt + arrow press moves a step across the flow, in drawing px. */
export const NUDGE = 16;

const ARROWS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]);

const isManual = () => diagramStore.get().compiled.ast?.layout === "manual";

/** The live region's text (one polite region in the canvas pane, `ProcessDragStatus`). `key`
 * changes with every announcement, so the region re-announces a repeated message. */
export const processDragStatus = createStore<{ text: string; key: number }>({
  text: "",
  key: 0,
});
const say = (text: string) =>
  processDragStatus.set((s) => ({ text, key: s.key + 1 }));

export function useProcessDragStatus(): { text: string; key: number } {
  return useSyncExternalStore(
    processDragStatus.subscribe,
    processDragStatus.get,
  );
}

type StepNode = Node & {
  data: ProcStepData & { geometry?: { drag?: StepDragRange } };
};
const isStep = (node: Node | undefined): node is StepNode =>
  node?.type === PROC_STEP_TYPE;
const rangeOf = (node: StepNode): StepDragRange | undefined =>
  node.data.geometry?.drag;

interface Change {
  id: string;
  /** What the text gets (cell-relative, across the flow). */
  coords: { x?: number; y?: number };
  /** The announcement once it is written. */
  text: string;
}

const REFUSE = "Drag one step at a time.";

/** One pointer gesture (P4e: identified by its start event, `sameGesture`). */
interface Gesture {
  /** The start event React Flow passed with the first start handler call. */
  event: unknown;
  /** The ids of the steps it drags, sorted and joined. */
  ids: string;
  refused: boolean;
  cancelled: null | "announce" | "quiet";
  /** "Move cancelled." was said already (a cancel the stop handler did not finish at once). */
  announced: boolean;
  /** Where its steps were: what a refused or cancelled gesture holds them at. */
  start: Map<string, ProcPosition>;
}

const idsOf = (nodes: readonly Node[]) =>
  nodes
    .map((n) => n.id)
    .sort()
    .join("\n");

/**
 * Whether a start handler call belongs to the gesture in flight: the same start event (a selection
 * drag calls the node and the selection start handler with one event), or, with no event, the same
 * steps. Any other start is a new gesture, even of the same step: React Flow aborts a drag (a
 * second touch, the dragged node removed) without a stop, so a gesture still set is stale.
 */
export function sameGesture(
  current: { event: unknown; ids: string },
  event: unknown,
  nodes: readonly Node[],
): boolean {
  return event !== undefined && event !== null
    ? current.event === event
    : current.ids === idsOf(nodes);
}

export interface ProcessDrag {
  /** The first-drag prompt was confirmed: write `layout: manual` and the step's position. */
  keep: () => void;
  /** The first-drag prompt was cancelled: put the step back; nothing was written. */
  undo: () => void;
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

/** `enabled`: a process file on a canvas that may be edited. */
export function useProcessDrag(
  enabled: boolean,
  direction: ProcLayoutDirection,
): ProcessDrag {
  const { getNode, getEdges, setNodes, setEdges } = useReactFlow();
  const flowStore = useStoreApi();
  // Where the dragged steps were and which edges the gesture hid ("put it back" restores both).
  const before = useRef<{
    positions: Map<string, ProcPosition>;
    hidden: string[];
  } | null>(null);
  const pending = useRef<Change | null>(null);
  // The pointer gesture in flight (one per drag, however many start events React Flow sends): a
  // drag of several steps is refused from its start, the steps held where they were; a cancel
  // (Esc announces it, leaving edit mode does not) puts everything back at once and holds it there
  // until the gesture's real stop.
  const gesture = useRef<Gesture | null>(null);
  // Removes the gesture's window listeners and its node-lookup subscription.
  const stopEscape = useRef<(() => void) | null>(null);
  const last = useRef<{ x: number; y: number } | null>(null);

  /** "the Sales lane", "the Qualify phase", or "the drawing": what the offset is measured in. */
  const whereOf = useCallback(
    (node: StepNode) => {
      const title = (id: string | undefined) =>
        id === undefined
          ? undefined
          : (getNode(id)?.data as { title?: string } | undefined)?.title;
      const lane = title(node.data.lane);
      if (lane !== undefined) return `the ${lane} lane`;
      const phase = title(node.data.phase);
      return phase !== undefined ? `the ${phase} phase` : "the drawing";
    },
    [getNode],
  );

  const describe = useCallback(
    (node: StepNode, at: ProcPosition, range: StepDragRange) => {
      const v = acrossAxis(direction);
      const offset = Math.round(at[v] - range.cell[v]);
      return `${procStepName(node.data)} moved: ${offset} px from the ${v === "x" ? "left" : "top"} of ${whereOf(node)}.`;
    },
    [direction, whereOf],
  );

  const moveTo = useCallback(
    (positions: ReadonlyMap<string, ProcPosition>) =>
      setNodes((live) =>
        live.map((n) => {
          const at = positions.get(n.id);
          return at ? { ...n, position: { ...at } } : n;
        }),
      ),
    [setNodes],
  );

  /**
   * Hide the edges of `ids` (their routes lead to the old place) and return which: read now from
   * the edges on the canvas, so a write in the same event can show them again (React Flow runs a
   * `setEdges` updater later).
   */
  const hideEdges = useCallback(
    (ids: ReadonlySet<string>): string[] => {
      const hidden = getEdges()
        .filter((e) => !e.hidden && (ids.has(e.source) || ids.has(e.target)))
        .map((e) => e.id);
      if (hidden.length === 0) return hidden;
      const hide = new Set(hidden);
      setEdges((live) =>
        live.map((e) => (hide.has(e.id) ? { ...e, hidden: true } : e)),
      );
      return hidden;
    },
    [getEdges, setEdges],
  );

  const showEdges = useCallback(
    (ids: readonly string[]) => {
      if (ids.length === 0) return;
      const hidden = new Set(ids);
      setEdges((live) =>
        live.map((e) => (hidden.has(e.id) ? { ...e, hidden: false } : e)),
      );
    },
    [setEdges],
  );

  /** Put every moved step back and show the edges the gesture hid. */
  const restore = useCallback(() => {
    const start = before.current;
    before.current = null;
    if (!start) return;
    moveTo(start.positions);
    showEdges(start.hidden);
  }, [moveTo, showEdges]);

  const write = useCallback(
    (change: Change, switchOn: boolean) => {
      const focused =
        document.activeElement?.closest(".react-flow__node") !== null;
      // Computed once, against the text `applyEdit` will hand it (it flushes a pending compile
      // but never changes the text first).
      const { text, compiled } = diagramStore.get();
      const next = processPositionEdit(
        change.id,
        change.coords,
        switchOn,
      )(text, compiled);
      if (next === text) {
        // The text already says it (a nudge while an undo's layout is still landing): no empty
        // undo step; the edges come back now, the step stays where the text puts it.
        showEdges(before.current?.hidden ?? []);
        before.current = null;
        return;
      }
      if (
        next === null ||
        !editActions.applyEdit((current) => (current === text ? next : null))
      ) {
        restore();
        say("That move could not be written.");
        return;
      }
      // The edges stay hidden until the re-place (`replaceKey`) draws their new routes; the
      // compile's patch keeps them hidden, the re-place replaces them.
      before.current = null;
      say(change.text);
      if (focused) focusCanvasElement(change.id);
    },
    [restore, showEdges],
  );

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

  const endEscape = useCallback(() => {
    stopEscape.current?.();
    stopEscape.current = null;
  }, []);

  /** The gesture is over (dropped, refused or cancelled): stop listening for Esc. */
  const endGesture = useCallback(() => {
    gesture.current = null;
    endEscape();
  }, [endEscape]);

  /**
   * P4e: end a gesture React Flow will not stop (an aborted drag): quietly, with everything put
   * back where the text has it.
   */
  const abandon = useCallback(
    (stale: Gesture) => {
      if (gesture.current !== stale) return;
      endGesture();
      moveTo(stale.start);
      restore();
    },
    [endGesture, moveTo, restore],
  );

  /**
   * End the pointer drag in flight and put everything back. React Flow has no drag cancel, so a
   * mouse drag is ended with the mouse-up its drag handler listens for: React Flow applies its last
   * position and calls the stop handler, which sees `cancelled` and restores after it. A touch
   * drag does not listen for the mouse (nor does a canvas whose stop handler is no longer wired,
   * as after leaving edit mode): then this puts everything back now, and the gesture stays,
   * cancelled, holding its steps there (`drag`) until its real stop restores them once more (P4e).
   * `endNow`: no stop will reach this hook (the canvas is read-only now), so end it here.
   */
  const cancelDrag = useCallback(
    (announce: boolean, endNow = false) => {
      const current = gesture.current;
      if (!current) return;
      if (!current.cancelled) {
        current.cancelled = announce ? "announce" : "quiet";
        const at = last.current;
        window.dispatchEvent(
          new MouseEvent("mouseup", {
            bubbles: true,
            view: window,
            button: 0,
            clientX: at?.x ?? 0,
            clientY: at?.y ?? 0,
          }),
        );
        if (gesture.current !== current) return; // the stop handler finished it
        moveTo(current.start);
        restore();
        if (announce) {
          current.announced = true;
          say("Move cancelled.");
        }
      }
      if (endNow) endGesture();
    },
    [endGesture, moveTo, restore],
  );

  const begin = useCallback(
    (event: unknown, nodes: Node[]) => {
      if (!enabled) return;
      const current = gesture.current;
      if (current && sameGesture(current, event, nodes)) {
        // The same gesture again (a selection drag sends a node start and a selection start):
        // only a wider set of steps changes it, from one step to a refused drag of several.
        for (const n of nodes)
          if (!current.start.has(n.id))
            current.start.set(n.id, { ...(getNode(n.id) ?? n).position });
        if (!current.refused && current.start.size > 1) {
          current.refused = true;
          if (before.current) {
            showEdges(before.current.hidden);
            before.current.hidden = [];
          }
          say(REFUSE);
        }
        return;
      }
      // A gesture React Flow never stopped: end it before this one starts (P4e).
      if (current) abandon(current);
      pending.current = null;
      const refused = nodes.length > 1;
      const start = new Map(
        nodes.map((n) => [n.id, { ...(getNode(n.id) ?? n).position }]),
      );
      const next: Gesture = {
        event,
        ids: idsOf(nodes),
        refused,
        cancelled: null,
        announced: false,
        start,
      };
      gesture.current = next;
      before.current = {
        positions: start,
        hidden: refused ? [] : hideEdges(new Set(nodes.map((n) => n.id))),
      };
      if (refused) say(REFUSE);
      // Esc ends the gesture and puts everything back (`cancelDrag`), refused or not.
      endEscape();
      /** A step of this gesture was removed (the dragged node deleted mid-drag). */
      const lost = () =>
        [...next.start.keys()].some(
          (id) => !flowStore.getState().nodeLookup.has(id),
        );
      const onKey = (key: globalThis.KeyboardEvent) => {
        if (key.key !== "Escape" || gesture.current !== next) return;
        if (lost()) {
          abandon(next); // nothing left to put back: the key is the app's
          return;
        }
        key.preventDefault();
        key.stopPropagation();
        cancelDrag(true);
      };
      const onMove = (move: MouseEvent) => {
        last.current = { x: move.clientX, y: move.clientY };
      };
      // The pointer's real release (never the mouse-up `cancelDrag` dispatches): React Flow's stop,
      // if it comes, runs in the same event; a gesture still set after it was aborted.
      const onRelease = (up: Event) => {
        if (!up.isTrusted) return;
        if (typeof TouchEvent !== "undefined" && up instanceof TouchEvent)
          if (up.touches.length > 0) return; // a finger is still down
        setTimeout(() => abandon(next), 0);
      };
      const unwatch = flowStore.subscribe(() => {
        if (gesture.current === next && lost()) abandon(next);
      });
      window.addEventListener("keydown", onKey, true);
      window.addEventListener("mousemove", onMove, true);
      window.addEventListener("mouseup", onRelease, true);
      window.addEventListener("touchend", onRelease, true);
      window.addEventListener("touchcancel", onRelease, true);
      stopEscape.current = () => {
        unwatch();
        window.removeEventListener("keydown", onKey, true);
        window.removeEventListener("mousemove", onMove, true);
        window.removeEventListener("mouseup", onRelease, true);
        window.removeEventListener("touchend", onRelease, true);
        window.removeEventListener("touchcancel", onRelease, true);
      };
    },
    [
      enabled,
      getNode,
      hideEdges,
      showEdges,
      endEscape,
      cancelDrag,
      abandon,
      flowStore,
    ],
  );

  /** Every pointer move: one step is clamped to its range; several are held in place. */
  const drag = useCallback(
    (nodes: Node[]) => {
      const current = gesture.current;
      if (!enabled || !current) return;
      // Refused, or cancelled while React Flow still drags (touch): held where they were.
      if (current.refused || current.cancelled) {
        moveTo(current.start);
        return;
      }
      const node = nodes[0];
      const live = node ? getNode(node.id) : undefined;
      const range = isStep(live) ? rangeOf(live) : undefined;
      if (node && range)
        moveTo(new Map([[node.id, clampToRange(node.position, range)]]));
    },
    [enabled, getNode, moveTo],
  );

  const stop = useCallback(
    (nodes: Node[]) => {
      const current = gesture.current;
      if (!current) return; // already finished (the second stop event of a selection drag)
      endGesture();
      if (current.cancelled) {
        // React Flow applied its last drag position before this: back where they were.
        moveTo(current.start);
        restore();
        if (current.cancelled === "announce" && !current.announced)
          say("Move cancelled.");
        return;
      }
      if (!enabled || current.refused) {
        moveTo(current.start);
        restore();
        return;
      }
      const node = nodes[0];
      const live = node ? getNode(node.id) : undefined;
      const range = isStep(live) ? rangeOf(live) : undefined;
      const was = node ? current.start.get(node.id) : undefined;
      if (!node || !isStep(live) || !range || !was) {
        restore();
        return;
      }
      const at = clampToRange(node.position, range);
      if (at.x === Math.round(was.x) && at.y === Math.round(was.y)) {
        restore();
        return;
      }
      moveTo(new Map([[node.id, at]]));
      settle({
        id: node.id,
        coords: writtenPosition(at, range, direction),
        text: describe(live, at, range),
      });
    },
    [
      enabled,
      endGesture,
      restore,
      getNode,
      moveTo,
      settle,
      direction,
      describe,
    ],
  );

  // Leaving edit mode (or the canvas becoming read-only) mid-gesture ends the drag quietly and
  // puts everything back; a first-drag question left open puts its step back too.
  useEffect(() => {
    if (enabled) return;
    if (gesture.current) cancelDrag(false, true);
    else if (pending.current) restore();
    pending.current = null;
  }, [enabled, restore, cancelDrag]);
  useEffect(() => endEscape, [endEscape]);

  const keep = useCallback(() => {
    const change = pending.current;
    pending.current = null;
    if (change) write(change, true);
  }, [write]);
  const undo = useCallback(() => {
    pending.current = null;
    restore();
  }, [restore]);

  const onKeyDownCapture = useCallback(
    (event: KeyboardEvent) => {
      if (!enabled || !ARROWS.has(event.key) || event.ctrlKey || event.metaKey)
        return;
      const target = event.target instanceof Element ? event.target : null;
      const element = target?.closest<HTMLElement>(".react-flow__node") ?? null;
      const id = element?.dataset.id ?? null;
      if (target === null || element === null || id === null) return;
      if (
        !target.classList.contains("react-flow__node") &&
        target.closest("input, textarea, [contenteditable]")
      )
        return;
      const node = getNode(id);
      if (!isStep(node)) return;
      // An arrow alone would move the step 5 px (React Flow) and the move would not be kept.
      event.stopPropagation();
      if (!event.altKey) return;
      event.preventDefault();
      // DG-94 P4d: a step an expansion imported is read-only, drawn from its own file.
      if (node.data.inner) {
        if (!event.repeat)
          say(
            `${procStepName(node.data)} is part of an expanded subprocess: move it in its own diagram.`,
          );
        return;
      }
      // A held key repeats: one press, one move, one undo step (as the shell keymap ignores
      // repeats); release and press again to move further.
      if (event.repeat) return;
      const range = rangeOf(node);
      if (!range) return;
      const v = acrossAxis(direction);
      const alongV =
        v === "x"
          ? event.key === "ArrowLeft" || event.key === "ArrowRight"
          : event.key === "ArrowUp" || event.key === "ArrowDown";
      const name = procStepName(node.data);
      if (!alongV) {
        say(
          `${name} keeps its place along the flow; move it across ${whereOf(node)}.`,
        );
        return;
      }
      const sign =
        event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1;
      const from = node.position;
      const at = clampToRange(
        { ...from, [v]: from[v] + sign * NUDGE } as ProcPosition,
        range,
      );
      if (at[v] === Math.round(from[v])) {
        say(`${name} is as far as it can go in ${whereOf(node)}.`);
        return;
      }
      before.current = {
        positions: new Map([[id, { ...from }]]),
        hidden: hideEdges(new Set([id])),
      };
      moveTo(new Map([[id, at]]));
      settle({
        id,
        coords: writtenPosition(at, range, direction),
        text: describe(node, at, range),
      });
    },
    [enabled, getNode, direction, whereOf, hideEdges, moveTo, settle, describe],
  );

  return useMemo(
    () => ({
      keep,
      undo,
      props: {
        onNodeDragStart: (event: unknown, _node: Node, nodes: Node[]) =>
          begin(event, nodes),
        onNodeDrag: (_event: unknown, node: Node, nodes: Node[]) =>
          drag(nodes.length > 1 ? nodes : [node]),
        onNodeDragStop: (_event: unknown, node: Node, nodes: Node[]) =>
          stop(nodes.length > 1 ? nodes : [node]),
        onSelectionDragStart: (event: unknown, nodes: Node[]) =>
          begin(event, nodes),
        onSelectionDrag: (_event: unknown, nodes: Node[]) => drag(nodes),
        onSelectionDragStop: (_event: unknown, nodes: Node[]) => stop(nodes),
        onKeyDownCapture,
      },
    }),
    [keep, undo, begin, drag, stop, onKeyDownCapture],
  );
}
