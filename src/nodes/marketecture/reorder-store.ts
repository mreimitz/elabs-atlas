/**
 * DG-93 D2c — the marketecture reorder gesture, between what draws it (the region renderer: the
 * insertion bar, the weight handles in the gaps, the live region) and the canvas hook
 * (`layout/use-marketecture-reorder.ts`, which knows the nodes, the zoom and the layout mode and
 * writes the edit). The hook is the only place that sets `enabled` and registers the host, and
 * it does so only while the canvas can be edited: view mode, presenting, a locked lens, the live
 * view, the published viewer and an export never register, so a region there draws no handle
 * and has nothing to drag. React-free but for the one selector hook.
 */
import { useSyncExternalStore } from "react";
import type { PlanRect } from "../../layout/marketecture-plan";
import { createStore } from "../../state/create-store";

export interface MkGuide {
  /** The region that draws it (the moved child's parent). */
  region: string;
  kind: "insert" | "weight";
  /** Drawing coordinates. */
  rect: PlanRect;
}

export interface MkReorderState {
  enabled: boolean;
  guide: MkGuide | null;
  /** The last change, for the live region of the region `host`. */
  announcement: { host: string; text: string } | null;
}

const IDLE: MkReorderState = {
  enabled: false,
  guide: null,
  announcement: null,
};

export const mkReorder = createStore<MkReorderState>(IDLE);

/** What region `id`'s live region says: the announcement, only on the region that hosts it. */
export const liveText = (state: MkReorderState, id: string): string =>
  state.announcement?.host === id ? state.announcement.text : "";

/** A slice of the reorder state (the selector must return a stable value). */
export function useMkReorderState<T>(select: (state: MkReorderState) => T): T {
  // Rendered on a server (the published viewer's static markup), nothing is being reordered.
  return useSyncExternalStore(
    mkReorder.subscribe,
    () => select(mkReorder.get()),
    () => select(IDLE),
  );
}

/** What the canvas hook provides while the canvas is editable: the weight handle's gesture. */
export interface MkReorderHost {
  /** The canvas zoom (a pointer pixel is `1 / zoom` drawing pixels). */
  zoom: () => number;
  /** Show the guide for a handle dragged `delta` drawing px. */
  previewWeights: (region: string, gap: number, delta: number) => void;
  /** Write it (or ask the first-drag question under auto layout). */
  commitWeights: (region: string, gap: number, delta: number) => void;
}

let host: MkReorderHost | null = null;

/** Called by the canvas hook; the returned function unregisters. */
export function registerMkReorderHost(next: MkReorderHost): () => void {
  host = next;
  mkReorder.set({ enabled: true });
  return () => {
    if (host === next) {
      host = null;
      mkReorder.set({ enabled: false, guide: null, announcement: null });
    }
  };
}

/** The weight handle's pointer actions. All are no-ops while no host is registered. */
export const mkReorderActions = {
  drag(region: string, gap: number, clientDelta: number): void {
    if (host) host.previewWeights(region, gap, clientDelta / host.zoom());
  },
  drop(region: string, gap: number, clientDelta: number): void {
    mkReorder.set({ guide: null });
    if (host) host.commitWeights(region, gap, clientDelta / host.zoom());
  },
  cancel(): void {
    mkReorder.set({ guide: null });
  },
};
