/**
 * DG-591: what the Download button, the menu entry and the window share (slice 591-D2): which
 * window is open, the saved view a table shows, and the owner's switch having changed. No React.
 */
import { createStore } from "../../state/create-store";
import type { DownloadKind } from "./download-client";

export interface OpenDownload {
  readonly kind: DownloadKind;
  readonly id: string;
  /** Where focus returns once the window closes. */
  readonly opener: HTMLElement | null;
}

export const downloadStore = createStore<{
  open: OpenDownload | null;
  /** The saved view shown, by table id. */
  views: Readonly<Record<string, string>>;
  /** Counts the changes of the owner's switch made here, so it is asked again. */
  switched: number;
}>({ open: null, views: {}, switched: 0 });

export const openDownload = (open: OpenDownload) => downloadStore.set({ open });
export const closeDownload = () => downloadStore.set({ open: null });

export function noteShownView(tableId: string, viewId: string): void {
  if (downloadStore.get().views[tableId] === viewId) return;
  downloadStore.set((state) => ({
    views: { ...state.views, [tableId]: viewId },
  }));
}

export const shownView = (tableId: string): string | undefined =>
  Object.hasOwn(downloadStore.get().views, tableId)
    ? downloadStore.get().views[tableId]
    : undefined;

export const noteSwitchChanged = () =>
  downloadStore.set((state) => ({ switched: state.switched + 1 }));
