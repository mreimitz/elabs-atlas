/**
 * DG-92 S4c — the participant reorder gesture, between the participant header (which draws the
 * ghost and the insertion line and takes the pointer and keys) and the canvas hook
 * (`layout/use-sequence-reorder.ts`, which knows the nodes, the zoom, the layout mode and writes
 * the edit). The hook is the only place that sets `enabled` and registers the host, and it does
 * so only while the canvas can be edited: a read-only canvas (view mode, presenting, a locked
 * lens), the live view, the published viewer and an export never register, so a header there has
 * nothing to drag. Pure planning (`planReorder`, `nudgeOrder`) lives here too, React-free.
 */
import { useSyncExternalStore } from "react";
import { createStore } from "../../state/create-store";

/** One column as the gesture sees it, in drawing coordinates (zoom 1). */
export interface ReorderSlot {
  id: string;
  title: string;
  /** Lifeline centre x. */
  center: number;
  /** The header card's left and right edges. */
  left: number;
  right: number;
}

/** What a header drag shows: the ghost's offset and where the dragged column would land. */
export interface ReorderDrag {
  id: string;
  /** Pointer travel since the press, in drawing pixels. */
  dx: number;
  /** The index the participant takes when dropped here (0 = leftmost). */
  targetIndex: number;
  /** x of the insertion line, in drawing coordinates. */
  boundary: number;
}

export interface SequenceReorderState {
  enabled: boolean;
  drag: ReorderDrag | null;
  /** The last keyboard move, for the moved participant's live region. */
  announcement: { id: string; text: string } | null;
}

export const sequenceReorder = createStore<SequenceReorderState>({
  enabled: false,
  drag: null,
  announcement: null,
});

/** A slice of the reorder state (the selector must return a stable value). */
export function useSequenceReorderState<T>(
  select: (state: SequenceReorderState) => T,
): T {
  return useSyncExternalStore(sequenceReorder.subscribe, () =>
    select(sequenceReorder.get()),
  );
}

/** What the canvas hook provides while the canvas is editable. */
export interface ReorderHost {
  /** The columns left to right. */
  slots: () => ReorderSlot[];
  /** The canvas zoom (a pointer pixel is `1 / zoom` drawing pixels). */
  zoom: () => number;
  /** Ask for the new order (writes it, or asks the first-drag question under auto layout). */
  commit: (order: string[], movedId: string) => void;
}

let host: ReorderHost | null = null;

/** Called by the canvas hook; the returned function unregisters. */
export function registerReorderHost(next: ReorderHost): () => void {
  host = next;
  sequenceReorder.set({ enabled: true });
  return () => {
    if (host === next) {
      host = null;
      sequenceReorder.set({ enabled: false, drag: null, announcement: null });
    }
  };
}

const GAP = 14;

/** Where `id` lands when its header is carried `dx` and dropped. `null`: not a participant. */
export function planReorder(
  slots: readonly ReorderSlot[],
  id: string,
  dx: number,
): (ReorderDrag & { order: string[] }) | null {
  const me = slots.find((slot) => slot.id === id);
  if (!me) return null;
  const others = slots.filter((slot) => slot.id !== id);
  const at = me.center + dx;
  const targetIndex = others.filter((slot) => slot.center < at).length;
  const before = others[targetIndex - 1];
  const after = others[targetIndex];
  const boundary =
    before && after
      ? (before.right + after.left) / 2
      : after
        ? after.left - GAP
        : before
          ? before.right + GAP
          : me.left;
  const order = others.map((slot) => slot.id);
  order.splice(targetIndex, 0, id);
  return { id, dx, targetIndex, boundary, order };
}

/** The order with `id` moved one place left (`-1`) or right (`1`); `null` at the end. */
export function nudgeOrder(
  slots: readonly ReorderSlot[],
  id: string,
  delta: -1 | 1,
): string[] | null {
  const order = slots.map((slot) => slot.id);
  const from = order.indexOf(id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= order.length) return null;
  order.splice(from, 1);
  order.splice(to, 0, id);
  return order;
}

/** "Browser moved to position 2 of 4, after Web server." */
export function moveAnnouncement(
  slots: readonly ReorderSlot[],
  order: readonly string[],
  id: string,
): string {
  const title = (key: string) => slots.find((s) => s.id === key)?.title ?? key;
  const at = order.indexOf(id);
  const neighbour =
    at > 0
      ? `, after ${title(order[at - 1]!)}`
      : order.length > 1
        ? `, before ${title(order[1]!)}`
        : "";
  return `${title(id)} moved to position ${at + 1} of ${order.length}${neighbour}.`;
}

/** The header's pointer and key actions. All are no-ops while no host is registered. */
export const reorderActions = {
  /** The drag's current plan for a pointer travel of `clientDx` screen pixels. */
  drag(id: string, clientDx: number): void {
    if (!host) return;
    const plan = planReorder(host.slots(), id, clientDx / host.zoom());
    if (!plan) return;
    const { order: _order, ...drag } = plan;
    sequenceReorder.set({ drag });
  },
  /** The pointer was released: write the new order when the participant changed place. */
  drop(id: string, clientDx: number): void {
    sequenceReorder.set({ drag: null });
    if (!host) return;
    const slots = host.slots();
    const plan = planReorder(slots, id, clientDx / host.zoom());
    if (!plan) return;
    if (plan.order.some((key, i) => key !== slots[i]?.id))
      host.commit(plan.order, id);
  },
  cancel(): void {
    sequenceReorder.set({ drag: null });
  },
  /** Alt+←/→ on a focused participant. `true` when the key was this gesture's. */
  nudge(id: string, delta: -1 | 1): boolean {
    if (!host) return false;
    const slots = host.slots();
    if (!slots.some((slot) => slot.id === id)) return false;
    const order = nudgeOrder(slots, id, delta);
    if (order) host.commit(order, id);
    else
      sequenceReorder.set({
        announcement: {
          id,
          text: `${slots.find((s) => s.id === id)!.title} is already ${delta < 0 ? "first" : "last"}.`,
        },
      });
    return true;
  },
};
