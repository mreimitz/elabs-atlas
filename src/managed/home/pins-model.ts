/**
 * DG-493: the pure part of Pins. A pin is a folder or a document the person keeps on Home
 * (`PinRef`), at most eight, in the order they chose. This file decides what pinning, unpinning,
 * reordering and removing do to that list; the store (`pins-store.ts`) sends the result to the
 * server and the Pinned row and the Edit pins dialog draw it. No React, no request.
 */
import { PIN_LIMIT, type PinType } from "../guards";

export { PIN_LIMIT };

/** What a pin points at: the part the server stores. */
export interface PinRef {
  type: PinType;
  id: string;
}

/** The words of Pins, in one place (`conventions/i18n-strings`). */
export const PIN_LABELS = {
  pin: "Pin to Home",
  unpin: "Unpin from Home",
  /** The tooltip of the menu entry once eight are pinned (owner may reword, DG-493 brief 9e). */
  full: "You can pin up to eight. Remove one in Edit pins.",
  title: "Pinned",
  edit: "Edit pins",
  dialogTitle: "Edit pins",
  dialogDescription: "Drag a pin to reorder it, or use its arrows.",
  save: "Save",
  remove: (name: string) => `Remove ${name}`,
  moveUp: (name: string) => `Move ${name} up`,
  moveDown: (name: string) => `Move ${name} down`,
  dragHandle: (name: string) => `Drag ${name} to reorder`,
  saveFailed: "Your pins could not be saved.",
  loadFailed: "Could not load Pinned.",
  refused: `You can pin up to ${PIN_LIMIT}.`,
} as const;

export const pinKey = (ref: PinRef): string => `${ref.type}:${ref.id}`;

export function toRef({ type, id }: PinRef): PinRef {
  return { type, id };
}

export function isPinned(list: readonly PinRef[], ref: PinRef): boolean {
  return list.some((pin) => pin.type === ref.type && pin.id === ref.id);
}

/** Whether one more may be pinned. */
export function canPinMore(list: readonly PinRef[]): boolean {
  return list.length < PIN_LIMIT;
}

export type PinChange =
  | { ok: true; list: PinRef[] }
  | { ok: false; reason: "limit"; message: string };

/**
 * Pin `ref` at the end of the list, or take it out when it is pinned. The ninth pin is refused
 * with its message and the list is left as it was.
 */
export function togglePin(list: readonly PinRef[], ref: PinRef): PinChange {
  if (isPinned(list, ref))
    return {
      ok: true,
      list: list.filter((pin) => pinKey(pin) !== pinKey(ref)).map(toRef),
    };
  if (!canPinMore(list))
    return { ok: false, reason: "limit", message: PIN_LABELS.refused };
  return { ok: true, list: [...list.map(toRef), toRef(ref)] };
}

/** The list without the pin at `index`. */
export function removePinAt<T>(list: readonly T[], index: number): T[] {
  return list.filter((_, at) => at !== index);
}

/** Move the pin at `from` so it sits at `to` (both clamped into the list); a new array. */
export function movePin<T>(list: readonly T[], from: number, to: number): T[] {
  if (from < 0 || from >= list.length) return [...list];
  const target = Math.max(0, Math.min(list.length - 1, to));
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(target, 0, item as T);
  return next;
}

/** The keyboard's Move up or Move down: one step, and none past either end. */
export function nudgePin<T>(
  list: readonly T[],
  index: number,
  direction: "up" | "down",
): T[] {
  return movePin(list, index, index + (direction === "up" ? -1 : 1));
}
