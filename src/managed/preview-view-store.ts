/**
 * DG-163: how a person reads a document's preview: as one continuous page or as the pages the PDF
 * produces (`paged-view.tsx`), with the paged view's zoom. DG-247: or as the Web presentation
 * (`document-web/`), the default. DG-252 (owner decision 2026-10-25): the Continuous view is
 * retired now that the Web view draws heroes, metrics, FAQs and galleries; a stored choice of it,
 * old or new, reads as Web. Remembered per account (`account-storage.ts`), like the editing mode. DG-184: whether the reading view's
 * contents panel is shown, remembered with them (shown until the reader hides it).
 *
 * DG-194 (owner decision 2026-10-27, later the same day): the view is switched only in the top
 * bar's result view and the zoom only in the paged view's cluster, in edit mode as outside it;
 * the document editor's own bar has neither, as they are not editing tools.
 */
import { useSyncExternalStore } from "react";
import { createStore } from "../state/create-store";
import {
  onStorageAccount,
  readAccountValue,
  writeAccountValue,
} from "./account-storage";
import type { ZoomMode } from "./paged-view";

export type PreviewView = "web" | "paged";
/** DG-252: the retired view, still accepted in a stored value (it reads as Web). */
type StoredView = PreviewView | "continuous";
type StoredPreferences = Omit<PreviewPreferences, "view"> & {
  view: StoredView;
};

export interface PreviewPreferences {
  view: PreviewView;
  zoom: ZoomMode;
  /** DG-184: false once the reader hid the contents panel; absent in values stored before. */
  contents?: boolean;
  /** DG-247: present in every value stored since the Web view exists. */
  web?: true;
}

const STORAGE = "document-preview";
/** The paged view's zoom cluster's controls. */
export const ZOOM_LABELS = {
  zoomIn: "Zoom in",
  zoomOut: "Zoom out",
  fit: "Fit page",
  /** DG-284: the paged view's other fit mode. */
  fitWidth: "Fit width",
} as const;
export const ZOOM_MIN = 0.25;
export const ZOOM_MAX = 2;
/** One zoom step, as the canvas's zoom buttons step (d3-zoom: ×1.2). */
export const ZOOM_STEP = 1.2;

export function clampZoom(zoom: number): number {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(zoom * 1000) / 1000));
}

/** The zoom one step in or out from `factor`. */
export function steppedZoom(factor: number, direction: 1 | -1): number {
  return clampZoom(direction === 1 ? factor * ZOOM_STEP : factor / ZOOM_STEP);
}
const DEFAULTS: PreviewPreferences = { view: "web", zoom: "fit-width" };

function valid(value: unknown): value is StoredPreferences {
  if (typeof value !== "object" || value === null) return false;
  const { view, zoom, contents, web } = value as StoredPreferences;
  const zoomOk =
    zoom === "fit-width" ||
    zoom === "fit-page" ||
    (typeof zoom === "number" && zoom >= ZOOM_MIN && zoom <= ZOOM_MAX);
  return (
    (view === "web" || view === "continuous" || view === "paged") &&
    zoomOk &&
    (contents === undefined || typeof contents === "boolean") &&
    (web === undefined || web === true)
  );
}

/**
 * The account's preferences, every field present: the store merges what it is given, so an
 * absent field would keep the previous account's choice.
 */
function read(): Required<PreviewPreferences> {
  const stored = readAccountValue<StoredPreferences>(STORAGE, valid, DEFAULTS);
  const view = stored.view === "continuous" ? "web" : stored.view;
  return { contents: true, ...stored, view, web: true };
}

export const previewViewStore = createStore<PreviewPreferences>(read());

onStorageAccount(() => {
  previewViewStore.set(read());
});

export const previewViewActions = {
  setView(view: PreviewView): void {
    previewViewStore.set((state) => {
      const next = { ...state, view };
      writeAccountValue(STORAGE, next);
      return next;
    });
  },
  setContents(contents: boolean): void {
    previewViewStore.set((state) => {
      const next = { ...state, contents };
      writeAccountValue(STORAGE, next);
      return next;
    });
  },
  setZoom(zoom: ZoomMode): void {
    previewViewStore.set((state) => {
      const next = { ...state, zoom };
      writeAccountValue(STORAGE, next);
      return next;
    });
  },
};

export function usePreviewPreferences(): PreviewPreferences {
  return useSyncExternalStore(
    previewViewStore.subscribe,
    previewViewStore.get,
    previewViewStore.get,
  );
}
