/**
 * DG-92 S4c — the canvas half of reordering a sequence diagram's participants. Under
 * `layout: manual` a header drag or Alt+←/→ writes the participant order (and only that:
 * `spec/dialect/sequence-edit.ts`); under auto layout the same gesture first asks "Switch to
 * manual layout?" (the architecture first-drag prompt, answered through `layoutBridge`).
 * Positions are never written. Registered only while the canvas is editable, so read-only views
 * never reorder (`nodes/sequence/reorder-store.ts`).
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type KeyboardEvent,
} from "react";
import { useReactFlow } from "../compat/flow";
import {
  moveAnnouncement,
  registerReorderHost,
  reorderActions,
  sequenceReorder,
  type ReorderSlot,
} from "../nodes/sequence/reorder-store";
import { focusCanvasElement } from "../interaction/focus-canvas";
import { SEQ_PARTICIPANT_TYPE } from "../spec/flow-spec/sequence";
import { reorderEdit } from "../spec/dialect/sequence-edit";
import { diagramStore, editActions } from "../state/diagram-store";
import { layoutBridge } from "./layout-bridge";

export interface SequenceReorder {
  /** The first-drag prompt was confirmed: write `layout: manual` and the order. */
  keep: () => void;
  /** The first-drag prompt was cancelled: nothing was written. */
  undo: () => void;
  /** Alt+←/→ on a focused participant. */
  onKeyDownCapture: (event: KeyboardEvent) => void;
}

const isManual = () => diagramStore.get().compiled.ast?.layout === "manual";

/** `enabled`: a sequence file on a canvas that may be edited. */
export function useSequenceReorder(enabled: boolean): SequenceReorder {
  const { getNodes, getViewport } = useReactFlow();
  // A first drag's order, written if the prompt is confirmed.
  const pending = useRef<{ order: string[]; id: string } | null>(null);

  const slots = useCallback((): ReorderSlot[] => {
    const out: (ReorderSlot & { order: number })[] = [];
    for (const node of getNodes()) {
      if (node.type !== SEQ_PARTICIPANT_TYPE) continue;
      const data = node.data as {
        title?: string;
        order?: number;
        geometry?: {
          x: number;
          header: { x: number; width: number };
        };
      };
      const g = data.geometry;
      if (!g) continue;
      out.push({
        id: node.id,
        title: data.title ?? node.id,
        center: g.x,
        left: g.header.x,
        right: g.header.x + g.header.width,
        order: data.order ?? out.length,
      });
    }
    return out.sort((a, b) => a.order - b.order);
  }, [getNodes]);

  const write = useCallback(
    (order: string[], id: string, switchToManual: boolean) => {
      const before = slots();
      if (!editActions.applyEdit(reorderEdit(order, switchToManual))) return;
      sequenceReorder.set({
        announcement: { id, text: moveAnnouncement(before, order, id) },
      });
      // The node re-renders with the new layout; keep focus with the moved participant.
      if (document.activeElement?.closest(".react-flow__node"))
        focusCanvasElement(id);
    },
    [slots],
  );

  useEffect(() => {
    if (!enabled) return;
    const unregister = registerReorderHost({
      slots,
      zoom: () => getViewport().zoom || 1,
      commit: (order, id) => {
        if (isManual()) {
          write(order, id, false);
          return;
        }
        pending.current = { order, id };
        layoutBridge.ask("first-drag");
      },
    });
    return () => {
      pending.current = null;
      unregister();
    };
  }, [enabled, slots, getViewport, write]);

  const keep = useCallback(() => {
    const result = pending.current;
    pending.current = null;
    if (result) write(result.order, result.id, true);
  }, [write]);
  const undo = useCallback(() => {
    pending.current = null;
    sequenceReorder.set({ drag: null });
  }, []);
  const onKeyDownCapture = useCallback((event: KeyboardEvent) => {
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
      return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    const target = event.target instanceof Element ? event.target : null;
    const id =
      target?.closest<HTMLElement>(".react-flow__node")?.dataset.id ?? null;
    if (target === null || id === null) return;
    // Only the node itself has the keys, not a control inside it.
    if (
      !target.classList.contains("react-flow__node") &&
      target.closest("input, textarea, [contenteditable]")
    )
      return;
    if (reorderActions.nudge(id, event.key === "ArrowLeft" ? -1 : 1)) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, []);

  // One object for as long as `write` is the same: the canvas hook lists it as a dependency
  // of its handler registration and its props, so a fresh object per render would re-register
  // every canvas (architecture too).
  return useMemo(
    () => ({ keep, undo, onKeyDownCapture }),
    [keep, undo, onKeyDownCapture],
  );
}
