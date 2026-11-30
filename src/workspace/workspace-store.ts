/**
 * DG-21 — the workspace store (plan V5, §3): the local workspace's tree and the recents list.
 * `recents` is the only state kept in the browser (localStorage).
 *
 * DG-113 slice 7: hosted Atlas opens, saves and moves documents through the managed stores
 * (`src/managed/`); the local open/save/conflict/version state that lived here is gone. The
 * tree readers stay until the next slice removes the local workspace client and its callers.
 */
import { useSyncExternalStore } from "react";
import { createStore } from "../state/create-store";
import { withoutStarters } from "./starters-core"; // DG-91
import { getTree, type WorkspaceTree } from "./client";

/** localStorage key of the recents list. */
export const RECENTS_KEY = "atlas.workspace.recents";
/** How many recent paths are kept. */
export const RECENTS_LIMIT = 12;

export type SaveStatus = "idle" | "saving" | "saved" | "error";

export interface WorkspaceState {
  /** `null` until the first `refreshTree`. */
  tree: WorkspaceTree | null;
  /** DG-22 review: why the last `refreshTree` failed; `null` once one succeeds. */
  treeError: string | null;
  /** Last paths opened, newest first. */
  recents: string[];
}

function readRecents(): string[] {
  try {
    const value: unknown = JSON.parse(
      localStorage.getItem(RECENTS_KEY) ?? "[]",
    );
    return Array.isArray(value)
      ? value
          .filter((item): item is string => typeof item === "string")
          .slice(0, RECENTS_LIMIT)
      : [];
  } catch {
    return [];
  }
}

export const workspaceStore = createStore<WorkspaceState>({
  tree: null,
  treeError: null, // DG-22 review
  recents: readRecents(),
});

/** Read one slice (a field or a primitive, never a new object: see `useDiagram`). */
export function useWorkspace<T>(select: (state: WorkspaceState) => T): T {
  return useSyncExternalStore(workspaceStore.subscribe, () =>
    select(workspaceStore.get()),
  );
}

/** `customers/acme/landscape.yaml` → `customers/acme`; a root file → `""`. */
export function folderOf(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash < 0 ? "" : path.slice(0, slash);
}

/** The folder a new or imported local diagram goes to: the root (no local file is ever open). */
export function currentFolder(): string {
  return "";
}

export const workspaceActions = {
  /** Fetch the tree again (DG-22 renders it). */
  async refreshTree(): Promise<WorkspaceTree> {
    // DG-22 review: a failure is kept in `treeError` (the tree shows it with Retry), not only
    // thrown to a caller that may ignore it.
    try {
      // DG-91 D4: `starters/` is the Create dialog's data, not library content (like `_trash/`).
      const tree = withoutStarters(await getTree());
      workspaceStore.set({ tree, treeError: null });
      return tree;
    } catch (error) {
      workspaceStore.set({
        treeError: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  },
};
