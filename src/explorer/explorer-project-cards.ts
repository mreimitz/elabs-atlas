/**
 * DG-261 (owner 2026-10-27): in the Explorer's grid a project folder is drawn as its project
 * card, the card the Projects board draws. The cards come from one `listProjects` read per grid
 * view, never one read per folder: `scope: "all"`, and `scope: "mine"` too inside Personal (the
 * caller's drafts are only there), each with `archived: true` so an archived project still finds
 * its folder. A card is matched to its folder tile by `folderId`.
 *
 * While the read runs, when it fails, and for a project folder without a matching card, the
 * folder keeps its ordinary tile. Each read is one page of at most `PROJECT_CARDS_LIMIT` cards
 * (the server's page cap), newest activity first: a folder whose project falls past it keeps its
 * tile too.
 */
import { useEffect, useSyncExternalStore } from "react";
import type { ListProjectsQuery } from "../managed/client";
import type { ProjectCard } from "../managed/project/project-guards";
import { inPersonalTree, managedClient, useManagedNav } from "../managed/store";
import { createStore } from "../state/create-store";
import type { ExplorerItem } from "./explorer-items";

/** One page per read: the server's own cap for `limit`. */
export const PROJECT_CARDS_LIMIT = 100;

const NONE: ReadonlyMap<string, ProjectCard> = new Map();

/** Whether the item is a project folder (a folder carrying a `project` profile). */
export function isProjectFolder(item: ExplorerItem): boolean {
  return item.kind === "folder" && item.folder.profile?.kind === "project";
}

/**
 * What one grid view reads its cards for: the folder shown, whether it lies in Personal, and the
 * project folders it lists (a project folder added or removed reads again). `null` when the view
 * lists no project folder: then nothing is read.
 */
export function projectCardsKey(
  folderId: string,
  personal: boolean,
  items: readonly ExplorerItem[],
): string | null {
  const ids = items.filter(isProjectFolder).map((item) => item.id);
  if (ids.length === 0) return null;
  return [folderId, personal ? "personal" : "shared", ...ids.sort()].join(" ");
}

/** The reads for one grid view: every project, and the caller's own drafts inside Personal. */
export function projectCardQueries(personal: boolean): ListProjectsQuery[] {
  const one = (scope: "all" | "mine"): ListProjectsQuery => ({
    scope,
    archived: true,
    limit: PROJECT_CARDS_LIMIT,
  });
  return personal ? [one("all"), one("mine")] : [one("all")];
}

/** The cards by their project folder; a folder listed twice keeps its first card. */
export function projectCardsByFolder(
  lists: readonly (readonly ProjectCard[])[],
): ReadonlyMap<string, ProjectCard> {
  const byFolder = new Map<string, ProjectCard>();
  for (const list of lists)
    for (const card of list)
      if (!byFolder.has(card.folderId)) byFolder.set(card.folderId, card);
  return byFolder;
}

/** The card a grid item draws, or `null`: the item's own tile (not a project folder, no card). */
export function cardForItem(
  item: ExplorerItem,
  cards: ReadonlyMap<string, ProjectCard>,
): ProjectCard | null {
  if (!isProjectFolder(item)) return null;
  return cards.get(item.id) ?? null;
}

interface GridProjectCards {
  /** The view the cards were read for (`projectCardsKey`). */
  key: string | null;
  cards: ReadonlyMap<string, ProjectCard>;
}

/** The last grid view's cards; a view draws them only when they were read for it. */
export const gridProjectCardsStore = createStore<GridProjectCards>({
  key: null,
  cards: NONE,
});

/**
 * The project cards of the grid view showing `folderId` with `items`, by folder id. Empty until
 * the view's read returns, when it fails, and when `enabled` is false (the list and columns).
 */
export function useGridProjectCards(
  folderId: string,
  items: readonly ExplorerItem[],
  enabled: boolean,
): ReadonlyMap<string, ProjectCard> {
  const personal = useManagedNav((state) => inPersonalTree(state, folderId));
  const key = enabled ? projectCardsKey(folderId, personal, items) : null;
  const read = useSyncExternalStore(
    gridProjectCardsStore.subscribe,
    gridProjectCardsStore.get,
    gridProjectCardsStore.get,
  );
  useEffect(() => {
    if (key === null) return;
    const controller = new AbortController();
    const client = managedClient();
    void Promise.allSettled(
      projectCardQueries(personal).map((query) =>
        client
          .listProjects({ ...query, signal: controller.signal })
          .then((page) => page.items),
      ),
    ).then((results) => {
      if (controller.signal.aborted) return;
      const lists = results.flatMap((result) =>
        result.status === "fulfilled" ? [result.value] : [],
      );
      // Every read failed: the tiles stay as they are.
      if (lists.length === 0) return;
      gridProjectCardsStore.set({ key, cards: projectCardsByFolder(lists) });
    });
    return () => controller.abort();
  }, [key, personal]);
  return key !== null && read.key === key ? read.cards : NONE;
}
