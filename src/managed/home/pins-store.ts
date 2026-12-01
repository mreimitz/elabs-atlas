/**
 * DG-493: the person's pins, held once in the browser so every menu knows whether an item is
 * pinned and Home draws the same list. One read per page (`ensureLoaded`); every change is one
 * `PUT /me/pins` of the whole ordered list, and the server's answer replaces what is held (a
 * target the person cannot read any more is gone from it). Read-only boundary: the pins are the
 * person's own; nothing here touches the pinned document or folder.
 */
import { useSyncExternalStore } from "react";
import { toast } from "@elabs-ai/components-ui";
import { createStore } from "../../state/create-store";
import type { PinRow } from "../guards";
import { managedClient } from "../store";
import {
  PIN_LABELS,
  canPinMore,
  isPinned,
  togglePin,
  toRef,
  type PinRef,
} from "./pins-model";

export interface PinsState {
  status: "idle" | "loading" | "ready" | "error";
  items: PinRow[];
}

export const pinsStore = createStore<PinsState>({
  status: "idle",
  items: [],
});

export function usePins(): PinsState {
  return useSyncExternalStore(
    pinsStore.subscribe,
    pinsStore.get,
    pinsStore.get,
  );
}

let loading: Promise<void> | null = null;

export const pinsActions = {
  /** Reads the list once; a failed read may be asked again. */
  ensureLoaded(): Promise<void> {
    const { status } = pinsStore.get();
    if (status === "ready") return Promise.resolve();
    if (loading) return loading;
    pinsStore.set({ status: "loading" });
    loading = managedClient()
      .getMyPins()
      .then(
        ({ items }) => pinsStore.set({ status: "ready", items }),
        () => pinsStore.set({ status: "error" }),
      )
      .finally(() => {
        loading = null;
      });
    return loading;
  },

  /** Reads the list again (Home shows what the server holds now). */
  reload(): Promise<void> {
    pinsStore.set({ status: "idle" });
    return pinsActions.ensureLoaded();
  },

  /** Replaces the whole list; rejects with the request's error, the held list unchanged. */
  async save(list: readonly PinRef[]): Promise<void> {
    const { items } = await managedClient().setMyPins(list.map(toRef));
    pinsStore.set({ status: "ready", items });
  },

  /** The menu entry's action: pin the item, or unpin it. A failure is said in a toast. */
  async toggle(ref: PinRef): Promise<void> {
    const change = togglePin(pinsStore.get().items, ref);
    if (!change.ok) {
      toast.error(change.message);
      return;
    }
    try {
      await pinsActions.save(change.list);
    } catch {
      toast.error(PIN_LABELS.saveFailed);
    }
  },
};

/** What a menu entry says about `ref`, once the list is known. */
export type PinEntryState =
  | { phase: "unknown" }
  | { phase: "pinned" }
  | { phase: "pinnable" }
  | { phase: "full" };

export function pinEntryState(state: PinsState, ref: PinRef): PinEntryState {
  if (state.status !== "ready") return { phase: "unknown" };
  if (isPinned(state.items, ref)) return { phase: "pinned" };
  return canPinMore(state.items) ? { phase: "pinnable" } : { phase: "full" };
}
