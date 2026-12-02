/**
 * DG-484 step 4 (RS-38 contract 4 section 6a): a tab added behind the search by "Open tab"
 * keeps its first finding (the link Open would go to, with `&find=`, and the words) until that
 * tab is first shown; then the finding is applied as Open applies it and forgotten. In memory
 * only: a reload restores the tab without it, and closing the tab forgets it.
 *
 * React-free. `watch` takes the source of the shown tab and the strip (the route and the mode
 * store in the app, a fake in the tests) and applies a finding when its tab becomes the shown
 * one; a finding set for the tab already shown waits until that tab is shown again.
 */
export interface PendingFinding {
  /** Where Open would go: the part's link with `&find=`. */
  link: string;
  /** The folded words the destination marks. */
  words: readonly string[];
  /**
   * DG-486: a comment thread's Open tab: the tab lands on this thread (its link is `link`), not
   * on marked words.
   */
  thread?: { documentId: string; threadId: string };
}

/** Where the shown tab and the strip are read, and told of a change. */
export interface ShownTabSource {
  shownPath(): string | null;
  openPaths(): readonly string[];
  subscribe(listener: () => void): () => void;
}

export interface PendingFindings {
  set(path: string, finding: PendingFinding): void;
  /** The tab's finding, removed; `null` when it has none. */
  take(path: string): PendingFinding | null;
  /** The tab's finding, left in place. */
  peek(path: string): PendingFinding | null;
  /** Apply each finding the first time its tab is shown; forget those of closed tabs. */
  watch(
    source: ShownTabSource,
    apply: (path: string, finding: PendingFinding) => void,
  ): () => void;
}

export function createPendingFindings(): PendingFindings {
  const byPath = new Map<string, PendingFinding>();
  const take = (path: string) => {
    const finding = byPath.get(path) ?? null;
    byPath.delete(path);
    return finding;
  };
  return {
    set: (path, finding) => {
      byPath.set(path, finding);
    },
    take,
    peek: (path) => byPath.get(path) ?? null,
    watch(source, apply) {
      let shown = source.shownPath();
      return source.subscribe(() => {
        const open = source.openPaths();
        for (const path of [...byPath.keys()])
          if (!open.includes(path)) byPath.delete(path);
        const now = source.shownPath();
        if (now === shown) return;
        shown = now;
        if (now === null) return;
        const finding = take(now);
        if (finding) apply(now, finding);
      });
    },
  };
}

/** The app's one set of pending findings. */
export const pendingFindings = createPendingFindings();
