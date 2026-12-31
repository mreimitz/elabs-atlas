/**
 * Owner report 2026-11-02 (after DG-310): the Pages view of an open tab, kept as it was last
 * laid out, so a tab shown again shows its pages at once instead of "Laying the pages out…".
 * `remembered-documents.ts` keeps the document; this keeps the pages Paged.js made from it
 * (`layoutPrintDocument`'s `PrintLayout`, its pages node included) with the inputs they were
 * laid out from. The paged view adopts them on mount; when the inputs have changed meanwhile (a
 * newer head, a design change) the kept pages show while the new ones are laid out quietly.
 *
 * In memory only, for one signed-in account: another account (and sign-out) finds nothing and
 * every kept layout is taken down. An entry goes, its layout cleaned up, when its tab closes,
 * when the page finds the document gone or trashes it, when a newer layout of the same tab
 * replaces it, and past `limit` the oldest goes first. A layout on screen is never taken down
 * under the view showing it: it goes once that view does. A kept layout's page styles are
 * global (`@page` rules), so they are off while no view shows it. The view is chosen for every
 * tab at once (`preview-view-store.ts`): with the Web view chosen no tab shows its pages, so
 * none are kept and a page shown in Web holds neither their pages nor their styles. React-free.
 */
import { managedPath } from "../state/managed-path";
import { modeStore } from "../shell/mode-store";
import { currentStorageAccount, onStorageAccount } from "./account-storage";
import { previewViewStore } from "./preview-view-store";
import type { DocumentReferences } from "./document-embeds";
import type { AssetSource } from "./document-assets";
import type { PrintLayout } from "./document-export/print-document";
import type { ApprovalSource } from "./document-export/designs/zones";

/** How many tabs' pages are kept at most; more open tabs lay the oldest out again. */
export const REMEMBERED_PAGES_LIMIT = 12;

/** What a layout was made from, comparable without the objects' identity. */
export interface PagedInputs {
  text: string;
  /** The references and the pictures' source, as JSON (null and null without references). */
  references: string;
  /** The name, owner, publication number and stored design version, as JSON. */
  rest: string;
}

const NO_REFERENCES = JSON.stringify([null, null]);

export function pagedInputsOf(
  input: {
    text: string;
    name: string;
    references: DocumentReferences | null;
    images: AssetSource | null;
    ownerName?: string | null;
    publicationNumber?: number | null;
    approval?: ApprovalSource | null;
    convertedCharts?: ReadonlyMap<string, string>;
  },
  designVersion: number,
): PagedInputs {
  return {
    text: input.text,
    references: JSON.stringify([input.references, input.images]),
    rest: JSON.stringify([
      input.name,
      input.ownerName ?? null,
      input.publicationNumber ?? null,
      designVersion,
      // DG-326: another approval record may hold the design on another major.
      input.approval ?? null,
      // DG-557: two revisions can share a converted text and differ only in a chart's text.
      ...(input.convertedCharts?.size ? [[...input.convertedCharts]] : []),
    ]),
  };
}

/**
 * Whether pages laid out from `shown` still show `next`. References not known yet (a page shown
 * again reads them again, `useDocumentReferences`) are not a change: the pages keep the ones
 * they were laid out with until the answer arrives.
 */
export function samePagedInputs(
  shown: PagedInputs | null,
  next: PagedInputs,
): boolean {
  if (!shown) return false;
  if (shown.text !== next.text || shown.rest !== next.rest) return false;
  return (
    shown.references === next.references || next.references === NO_REFERENCES
  );
}

export interface KeptPages {
  layout: PrintLayout;
  inputs: PagedInputs;
}

export interface PageMemory {
  /** The pages kept for tab `key` (a document path) for the signed-in account, if its tab is open. */
  recall(key: string): KeptPages | null;
  /**
   * Keeps `kept` as tab `key`'s pages, shown by the calling view (`hide` when it goes); a
   * layout it replaces is cleaned up. False when there is no signed-in account: the caller
   * then owns the layout.
   */
  keep(key: string, kept: KeptPages): boolean;
  /** A view shows `layout` (adopted from `recall`): its styles are on. */
  show(layout: PrintLayout): void;
  /**
   * The view showing `layout` goes. True when the memory keeps it (its styles go off while no
   * view shows it); false when it is not kept, and the caller cleans it up.
   */
  hide(layout: PrintLayout): boolean;
  /** Whether `layout` is kept. */
  holds(layout: PrintLayout): boolean;
  /** Drops what is kept for tab `key`. */
  forget(key: string): void;
  /**
   * Drops every kept tab not open any more (every one no view shows while Pages is not the
   * chosen view) and the oldest past the limit.
   */
  prune(): void;
  clear(): void;
}

interface Entry extends KeptPages {
  /** How many views show it now. */
  shown: number;
}

export function createPageMemory({
  openPaths,
  account,
  paged = () => true,
  limit = REMEMBERED_PAGES_LIMIT,
}: {
  /** The open tabs' paths (`mode-store.ts`). */
  openPaths: () => readonly string[];
  /** The signed-in account (`account-storage.ts`), null when there is none. */
  account: () => string | null;
  /** Whether Pages is the chosen view (`preview-view-store.ts`); pages are kept only then. */
  paged?: () => boolean;
  limit?: number;
}): PageMemory {
  const kept = new Map<string, Entry>();
  let owner: string | null = null;

  const drop = (key: string) => {
    const entry = kept.get(key);
    if (!entry) return;
    kept.delete(key);
    entry.layout.cleanup();
  };
  const entryOf = (layout: PrintLayout) => {
    for (const entry of kept.values())
      if (entry.layout === layout) return entry;
    return null;
  };
  const prune = () => {
    const open = paged() ? new Set(openPaths()) : new Set<string>();
    for (const [key, entry] of [...kept])
      if (entry.shown === 0 && !open.has(key)) drop(key);
    for (const [key, entry] of [...kept]) {
      if (kept.size <= limit) break;
      if (entry.shown === 0) drop(key);
    }
  };
  const clear = () => {
    for (const key of [...kept.keys()]) drop(key);
    owner = null;
  };

  return {
    recall(key) {
      const who = account();
      if (who === null || who !== owner) return null;
      if (!openPaths().includes(key)) return null;
      const entry = kept.get(key);
      return entry ? { layout: entry.layout, inputs: entry.inputs } : null;
    },
    keep(key, next) {
      const who = account();
      if (who === null) return false;
      if (owner !== who) clear();
      owner = who;
      const previous = kept.get(key);
      kept.delete(key);
      if (previous && previous.layout !== next.layout)
        previous.layout.cleanup();
      next.layout.showStyles(true);
      kept.set(key, {
        ...next,
        shown: previous?.layout === next.layout ? previous.shown : 1,
      });
      prune();
      return true;
    },
    show(layout) {
      const entry = entryOf(layout);
      if (!entry) return;
      entry.shown += 1;
      layout.showStyles(true);
    },
    hide(layout) {
      const entry = entryOf(layout);
      if (!entry) return false;
      entry.shown = Math.max(0, entry.shown - 1);
      if (entry.shown === 0) layout.showStyles(false);
      prune();
      return true;
    },
    holds: (layout) => entryOf(layout) !== null,
    forget: drop,
    prune,
    clear,
  };
}

/**
 * The app's memory, pruned against the tab strip and the chosen view, emptied when the account
 * changes.
 */
export const rememberedPages = createPageMemory({
  openPaths: () => modeStore.get().openPaths,
  account: currentStorageAccount,
  paged: () => previewViewStore.get().view === "paged",
});

modeStore.subscribe(() => rememberedPages.prune());
previewViewStore.subscribe(() => rememberedPages.prune());
onStorageAccount(() => rememberedPages.clear());

/** The kept pages of document `id`'s tab go (it is gone or trashed). */
export function forgetRememberedPages(id: string): void {
  rememberedPages.forget(managedPath(id));
}
