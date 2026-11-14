/**
 * DG-234 — the technical lens's detail level: Faithful | Balanced | Simplified.
 *
 * View state only: never written to the file, no undo entry. It lives in the page's query
 * (`?detail=balanced` or `?detail=simplified`; absent is `faithful`), which survives the hash
 * routes and the lens part (`&lens=visual`, `lens-store.ts`), so a link opens at its level and
 * a lens round trip keeps it. The published viewer starts from the same query, else from the
 * level the snapshot was published at (`ViewerSnapshot.detail`).
 *
 * The canvas compiles the architecture text at this level (`compileArch`'s `detail`,
 * `spec/compile/detail-level.ts`); the visual lens ignores it.
 */
import { useSyncExternalStore } from "react";
import { createStore } from "../state/create-store";
import {
  DETAIL_LEVELS,
  isDetailLevel,
  type DetailLevel,
} from "../spec/compile/detail-level";

export { DETAIL_LEVELS, type DetailLevel };

/** The query parameter that carries the level. */
export const DETAIL_PARAM = "detail";

/** The level a query string names, or undefined when it names none (or an unknown one). */
export function detailLevelOfSearch(search: string): DetailLevel | undefined {
  const value = new URLSearchParams(search).get(DETAIL_PARAM);
  return isDetailLevel(value) ? value : undefined;
}

/** `search` with the level set (`faithful` removes the parameter); other parameters kept. */
export function searchWithDetailLevel(
  search: string,
  level: DetailLevel,
): string {
  const params = new URLSearchParams(search);
  if (level === "faithful") params.delete(DETAIL_PARAM);
  else params.set(DETAIL_PARAM, level);
  const out = params.toString();
  return out ? `?${out}` : "";
}

const initial = (): DetailLevel =>
  (typeof window !== "undefined" &&
    detailLevelOfSearch(window.location.search)) ||
  "faithful";

export const detailLevelStore = createStore<{ level: DetailLevel }>({
  level: initial(),
});

export const detailLevelActions = {
  /** Show `level` and keep it in the address (replacing the entry: no history step). */
  set(level: DetailLevel) {
    if (detailLevelStore.get().level === level) return;
    detailLevelStore.set({ level });
    if (typeof window === "undefined") return;
    const search = searchWithDetailLevel(window.location.search, level);
    if (search === window.location.search) return;
    window.history.replaceState(
      window.history.state,
      "",
      `${window.location.pathname}${search}${window.location.hash}`,
    );
  },
  /** The published viewer's start: the address's level, else the snapshot's. */
  start(published: DetailLevel | undefined) {
    const fromUrl =
      typeof window !== "undefined"
        ? detailLevelOfSearch(window.location.search)
        : undefined;
    detailLevelStore.set({ level: fromUrl ?? published ?? "faithful" });
  },
};

/** The level drawn now (for the publisher, which reads it once). */
export const currentDetailLevel = (): DetailLevel =>
  detailLevelStore.get().level;

export function useDetailLevel(): DetailLevel {
  return useSyncExternalStore(
    detailLevelStore.subscribe,
    () => detailLevelStore.get().level,
    () => detailLevelStore.get().level,
  );
}
