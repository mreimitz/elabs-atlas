/**
 * Sidebar search (maintainer request 2026-09-28: "it should search and filter the entire
 * workspace"), by NAMES AND CONTENTS — a diagram is found by its title, its file name or its
 * folder path, and also by what is drawn inside it: box names, ids, icons, descriptions.
 *
 * Built from the workspace tree plus one read per file, cached by mtime so a rebuild after a
 * change reads only what changed (Home's own search was cut before it shipped in favour of this
 * sidebar filter — `docs/findings/DG-23-home.md`). Every file is parsed
 * TOLERANTLY with the `yaml` library: `buildEntry` never throws, whatever the dialect (the v0
 * zones/nodes shape, or a v1 file with `ref:`/`component:`) — a box is anything, anywhere in
 * the document, carrying an `id`, `title`, `subtitle`, `description`, `icon`, `ref` or
 * `component` string, found by walking every object generically rather than assuming a
 * particular schema. React-free: `workspace-tree.tsx` reads `indexStore` with
 * `useSyncExternalStore` and starts it with `activateSearchIndex` (`search-store.ts`).
 */
import { parseDocument } from "yaml";
import { asString, searchFieldsOfRoot, type IndexedBox } from "../spec/search-fields";
import { createStore } from "../state/create-store";
import { extractShape, type DiagramShape } from "./diagram-shape";
import { readFile, type WorkspaceFile, type WorkspaceTree } from "./client";
import { workspaceStore } from "./workspace-store";

// ── One file's index entry ───────────────────────────────────────────────────────────────

export interface IndexEntry {
  path: string;
  /** `landscape.yaml`. */
  fileName: string;
  /** `landscape.yaml` without its extension. */
  stem: string;
  /** Workspace-relative; `""` is the root. */
  folder: string;
  /** The YAML `title:`, else the file name. */
  title: string;
  /** The YAML `description:`, else `""`. */
  description: string;
  /** Root documentation contains text; full Markdown stays in the file until opened. */
  hasDocumentation: boolean;
  mtime: number;
  boxes: IndexedBox[];
  /** DG-85: the drawing's structure for a fingerprint cover; absent when the YAML is unreadable. */
  shape?: DiagramShape;
}

// ── DG-85: the shape a cover is composed from (`diagram-shape.ts`, shared with the managed Home)

export {
  SHAPE_MAX_MARKS,
  SHAPE_MAX_ZONES,
  extractShape,
  shapeOfYaml,
  type DiagramShape,
  type ShapeMark,
  type ShapeZone,
} from "./diagram-shape";

/** Bumped when `buildEntry` learns a new field, so cached entries from an older build rebuild. */
const INDEX_VERSION = 2;

function baseName(path: string): string {
  return path.split("/").pop() ?? path;
}

function folderOf(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash < 0 ? "" : path.slice(0, slash);
}

function stemOf(name: string): string {
  return name.replace(/\.ya?ml$/i, "");
}

/** One file's entry from its text. Never throws: a YAML error leaves title/name/folder only. */
export function buildEntry(file: WorkspaceFile, text: string): IndexEntry {
  const fileName = baseName(file.path);
  let boxes: IndexedBox[] = [];
  let description = "";
  let hasDocumentation = false;
  let shape: DiagramShape | undefined;
  try {
    const document = parseDocument(text);
    const parsed: unknown = document.toJS();
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      const root = parsed as Record<string, unknown>;
      hasDocumentation = document.errors.length === 0 && asString(root.documentation) !== undefined;
      ({ description, boxes } = searchFieldsOfRoot(root));
      shape = extractShape(root);
    }
  } catch {
    // Tolerant by design: any dialect, any mistake — the tree's own fields still search.
  }
  return {
    path: file.path,
    fileName,
    stem: stemOf(fileName),
    folder: folderOf(file.path),
    title: file.title?.trim() || stemOf(fileName),
    description,
    hasDocumentation,
    mtime: file.mtime,
    boxes,
    ...(shape ? { shape } : {}),
  };
}

// ── The whole index, cached by mtime ─────────────────────────────────────────────────────

export type ReadText = (path: string) => Promise<{ text: string; mtime: number }>;

const TRASH_PREFIX = "_trash/";
const isTrash = (path: string) => path === "_trash" || path.startsWith(TRASH_PREFIX);

const cache = new Map<string, IndexEntry & { version?: number }>();

/** The whole index; unchanged files (same mtime) come from the cache. `_trash/` is skipped. */
export async function buildIndex(
  tree: WorkspaceTree,
  read: ReadText,
  options: { signal?: AbortSignal; onReadError?: (path: string) => void } = {},
): Promise<IndexEntry[]> {
  const files = tree.files.filter((file) => !isTrash(file.path));
  const live = new Set(files.map((file) => file.path));
  for (const path of cache.keys()) if (!live.has(path)) cache.delete(path);
  const entries: IndexEntry[] = new Array(files.length);
  let cursor = 0;
  // Local reads and YAML parses are bounded even for a large workspace. The cache still
  // prevents a second read when an unchanged tree is indexed again.
  const workers = Array.from({ length: Math.min(8, files.length) }, async () => {
    while (!options.signal?.aborted && cursor < files.length) {
      const index = cursor++;
      const file = files[index]!;
      const hit = cache.get(file.path);
      if (hit && hit.mtime === file.mtime && hit.version === INDEX_VERSION) {
        entries[index] = hit;
        continue;
      }
      let text = "";
      let readOk = true;
      try {
        text = (await read(file.path)).text;
      } catch {
        // Unreadable (gone between /tree and the read, or a transient error): a name-only entry
        // for this build, and NOT cached — the next rebuild retries the read rather than
        // repeating this failure until the file's mtime happens to change.
        readOk = false;
        options.onReadError?.(file.path);
      }
      const entry = buildEntry(file, text);
      if (readOk && !options.signal?.aborted)
        cache.set(file.path, { ...entry, version: INDEX_VERSION });
      entries[index] = entry;
    }
  });
  await Promise.all(workers);
  return entries.filter((entry): entry is IndexEntry => entry !== undefined);
}

// ── Matching and ranking (shared with hosted search: `src/spec/search-fields.ts`) ─────────

export {
  matchEntry,
  normalizeText,
  queryWords,
  type EntryMatch,
  type FieldMatch,
  type IndexedBox,
  type MatchField,
  type MatchRange,
} from "../spec/search-fields";

// ── The index for the live workspace tree ────────────────────────────────────────────────

export const indexStore = createStore<{
  entries: readonly IndexEntry[];
  ready: boolean;
  errors: readonly string[];
}>({
  entries: [],
  ready: false,
  errors: [],
});

let building: WorkspaceTree | null = null;
let buildController: AbortController | null = null;

/** Rebuild for `tree` (the latest call wins). */
export async function refreshSearchIndex(tree: WorkspaceTree): Promise<void> {
  building = tree;
  buildController?.abort();
  const controller = new AbortController();
  buildController = controller;
  indexStore.set({ ready: false, errors: [] });
  const errors: string[] = [];
  const entries = await buildIndex(tree, readFile, {
    signal: controller.signal,
    onReadError: (path) => errors.push(path),
  });
  if (building === tree && !controller.signal.aborted)
    indexStore.set({ entries, ready: true, errors });
}

let active = false;
let lastTree: WorkspaceTree | null = null;

function refreshIfNeeded(): void {
  const tree = workspaceStore.get().tree;
  if (!active || !tree || tree === lastTree) return;
  lastTree = tree;
  void refreshSearchIndex(tree);
}

// Live reload replaces the workspace store's `tree` on every disk event (`live-reload.ts`); a
// module-level subscription (not a component effect keyed on the tree) keeps the index fresh
// for as long as `activateSearchIndex` has been called at least once.
workspaceStore.subscribe(refreshIfNeeded);

/**
 * Start indexing (idempotent, one-shot): `search-store.ts` calls this the moment a query first
 * becomes non-empty or the "/" shortcut fires, so a session that never searches never reads a
 * single workspace file. `indexStore` is a plain vanilla store; the shell reads it with
 * `useSyncExternalStore` (`workspace-tree.tsx`) — this module stays React-free.
 */
export function activateSearchIndex(): void {
  if (active) return;
  active = true;
  refreshIfNeeded();
}
