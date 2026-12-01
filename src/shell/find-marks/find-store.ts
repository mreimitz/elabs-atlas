/**
 * DG-484 step 6 (RS-38 contract 4 section 6a): the findings each open tab shows, by tab path.
 * A finding starts when Open (or a link with `&find=`) lands on an asset, lives while its tab is
 * open (leaving the tab keeps it), and ends on Escape, the find bar's clear, the first edit, or
 * closing the tab. In memory only. React-free apart from the read hook.
 */
import { useSyncExternalStore } from "react";
import { createStore } from "../../state/create-store";

export interface FindSession {
  /** The folded words marked. */
  words: readonly string[];
  /** Bumped on each start, so a new landing runs even for the same words. */
  serial: number;
  /** The current finding's index once landed; `null` before the landing. */
  current: number | null;
}

export const findStore = createStore<{
  byPath: Readonly<Record<string, FindSession>>;
}>({ byPath: {} });

let serial = 0;

export const findActions = {
  /** Mark `words` in the tab at `path` and land on the first finding. */
  start(path: string, words: readonly string[]): void {
    if (words.length === 0) return;
    serial += 1;
    const byPath = findStore.get().byPath;
    findStore.set({
      byPath: {
        ...byPath,
        [path]: { words: [...words], serial, current: null },
      },
    });
  },
  /** The current finding of the tab at `path` (the landing, or a step). */
  setCurrent(path: string, current: number): void {
    const session = findStore.get().byPath[path];
    if (!session || session.current === current) return;
    findStore.set({
      byPath: { ...findStore.get().byPath, [path]: { ...session, current } },
    });
  },
  /** Remove the marks of the tab at `path`. */
  clear(path: string): void {
    const byPath = findStore.get().byPath;
    if (!(path in byPath)) return;
    const next = { ...byPath };
    delete next[path];
    findStore.set({ byPath: next });
  },
  /** Forget the findings of tabs that were closed. */
  forget(paths: readonly string[]): void {
    const byPath = findStore.get().byPath;
    const gone = paths.filter((path) => path in byPath);
    if (gone.length === 0) return;
    const next = { ...byPath };
    for (const path of gone) delete next[path];
    findStore.set({ byPath: next });
  },
};

/** The same words, in the same order. */
export function sameWords(
  a: readonly string[] | undefined,
  b: readonly string[] | undefined,
): boolean {
  return (
    a !== undefined &&
    b !== undefined &&
    a.length === b.length &&
    a.every((word, index) => word === b[index])
  );
}

/** The finding of the tab at `path`, or `null`. */
export function useFindSession(path: string | null): FindSession | null {
  return useSyncExternalStore(findStore.subscribe, () =>
    path === null ? null : (findStore.get().byPath[path] ?? null),
  );
}
