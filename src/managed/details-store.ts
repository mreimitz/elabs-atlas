/**
 * DG-190: which Details panel is open, on which tab, and the one action every menu opens it
 * with (`openDetails`). Pure, no React components: the title menu (`document-chrome.tsx`), the
 * Explorer row and the Home card import this, not the panel.
 */
import { useSyncExternalStore } from "react";
import { createStore } from "../state/create-store";
import type { DocumentKind } from "./guards";

export const DETAILS_TABS = [
  "details",
  "versions",
  "published",
  "used-in",
  // DG-217: views, readers and comment counts over 30 days, for every kind.
  "activity",
  "access",
] as const;
export type DetailsTab = (typeof DETAILS_TABS)[number];

// ── The store every menu opens it through ──────────────────────────────────────────────

interface DetailsState {
  /** The document the panel shows; `null`: closed. */
  documentId: string | null;
  tab: DetailsTab;
  /** Where keyboard focus goes when the panel closes (the menu it was opened from). */
  onClosed: (() => void) | null;
  /** Bumped on every `open`, so a repeated choice of the same tab focuses it again. */
  opened: number;
}

export const detailsPanelStore = createStore<DetailsState>({
  documentId: null,
  tab: "details",
  onClosed: null,
  opened: 0,
});

export interface OpenDetailsOptions {
  /** Focus goes here when the panel closes (the title menu: `focusFileMenu`). */
  onClosed?: () => void;
}

export const detailsPanelActions = {
  open(documentId: string, tab: DetailsTab, options: OpenDetailsOptions = {}) {
    detailsPanelStore.set((state) => ({
      documentId,
      tab,
      onClosed: options.onClosed ?? null,
      opened: state.opened + 1,
    }));
  },
  setTab(tab: DetailsTab) {
    detailsPanelStore.set({ tab });
  },
  /** Closes the panel and hands focus back to where it was opened from. */
  close() {
    const { documentId, onClosed } = detailsPanelStore.get();
    if (documentId === null) return;
    detailsPanelStore.set({ documentId: null, onClosed: null });
    onClosed?.();
  },
  /** The page for `documentId` left: its panel closes without moving focus. */
  closeFor(documentId: string) {
    if (detailsPanelStore.get().documentId !== documentId) return;
    detailsPanelStore.set({ documentId: null, onClosed: null });
  },
  /**
   * A page for `documentId` shows now; the returned function says it left. When the last page
   * for it leaves, its panel closes (`closeFor`), but only after the current task's microtasks:
   * React's development double mount leaves and shows a page again at once, and a panel a Home
   * card or Explorer row opened just before navigating there must survive that.
   */
  shownOn(documentId: string): () => void {
    pagesShowing.set(documentId, (pagesShowing.get(documentId) ?? 0) + 1);
    return () => {
      pagesShowing.set(documentId, (pagesShowing.get(documentId) ?? 1) - 1);
      queueMicrotask(() => {
        if (pagesShowing.get(documentId)) return;
        pagesShowing.delete(documentId);
        detailsPanelActions.closeFor(documentId);
      });
    };
  },
};

/** How many pages show each document now (`shownOn`). */
const pagesShowing = new Map<string, number>();

/**
 * Opens the Details panel for `documentId` on `tab`. The one entry point for every menu: the
 * title menu's History, Published versions and Used in, and (a later DG-190 step) the Explorer
 * row and the Home card.
 */
export function openDetails(
  documentId: string,
  tab: DetailsTab,
  options?: OpenDetailsOptions,
): void {
  detailsPanelActions.open(documentId, tab, options);
}

export function useDetailsPanel<T>(select: (state: DetailsState) => T): T {
  const read = () => select(detailsPanelStore.get());
  return useSyncExternalStore(detailsPanelStore.subscribe, read, read);
}

// ── Which tabs a document has ──────────────────────────────────────────────────────────

/**
 * The tabs offered, in their one order: the same rules as the title menu's entries (History
 * where it may be read, Used in for the kinds the server indexes for uses).
 */
export function detailsTabsFor({
  kind,
  history,
}: {
  kind: DocumentKind;
  history: boolean;
}): DetailsTab[] {
  return DETAILS_TABS.filter((tab) => {
    if (tab === "versions") return history;
    if (tab === "used-in")
      return (
        kind === "diagram" ||
        kind === "component" ||
        kind === "doc" ||
        kind === "image" ||
        kind === "project" ||
        kind === "product"
      );
    return true;
  });
}

/** The tab shown: the one asked for when it is offered, else the first. */
export function shownTab(
  asked: DetailsTab,
  offered: readonly DetailsTab[],
): DetailsTab {
  return offered.includes(asked) ? asked : (offered[0] ?? "details");
}
