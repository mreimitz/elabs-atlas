/**
 * DG-286 M3 — the element edit modal's writes on a tree diagram (docs/dialect-v2.md §11): a
 * node's own keys, a cross link's keys (`setFlowKeys`, its ends never), and a delete. A text edit
 * like every write-back: comments, quotes and untouched entries keep their characters.
 *
 * - `setTreeNodeKeys(text, path, patch)`: a string entry (`- Title`) whose title alone changes
 *   stays a string; any other key turns it into a flow map `{ title: … }` first (the title's own
 *   characters kept, as the reorder's `pinIds` does).
 * - `planTreeDelete` / `applyTreeDelete`: a node goes with its subtree (its `children`), the cross
 *   links that touch any node of it and the notes on one; a cross link goes alone. A flow list
 *   (`children: [a, b]`) of plain titles is written again without the entry.
 * - **Ids never change** (§11.4, the reorder's rule): a derived id follows the title, and a repeat
 *   takes `-2`, `-3` in preorder, so a new title or a delete could hand a node another node's id
 *   and break a cross link, a note or a story step. Every node whose id would change gets its old
 *   id written as `id:`; the result is read again and refused if one still moves.
 *
 * React-free; the input is never modified, and `null` means the write could not be exact.
 */
import type { TreeSpec } from "./types";
import { pinIds, readTree, type TreeEditView } from "./tree-edit";
import {
  removeEntries,
  setEntryKeys,
  valueAt,
  yamlScalar,
  type EntryPatch,
} from "./write-back";

/** YAML's own white space and line breaks (a no-break space is part of a plain title). */
const YAML_BLANK = /[ \t\r\n]/;

/**
 * Each node of `before` whose id differs in `next` (its path there given by `remap`; `null` for
 * a node that is gone) gets its old id written; `null` when one cannot be kept.
 */
function keepIds(
  before: TreeEditView,
  next: string,
  remap: (path: string) => string | null,
): string | null {
  const moved = (now: TreeEditView) =>
    before.nodes.filter((node) => {
      const path = remap(node.path);
      return path !== null && now.byPath.get(path)?.id !== node.id;
    });
  const after = readTree(next);
  if (typeof after === "string") return null;
  const changed = moved(after);
  if (changed.length === 0) return next;
  const pinned = pinIds(
    next,
    after,
    changed.map((node) => ({ path: remap(node.path)!, id: node.id })),
  );
  if (pinned === null) return null;
  const again = readTree(pinned);
  if (typeof again === "string" || moved(again).length > 0) return null;
  return pinned;
}

/** `text` with the string entry at `path` written as `title` (still a string), or `null`. */
function retitleScalar(
  text: string,
  view: TreeEditView,
  path: string,
  title: string,
): string | null {
  const range = view.sourceMap.values.get(path);
  if (!range) return null;
  let end = range[1];
  while (end > range[0] && YAML_BLANK.test(text[end - 1] ?? "")) end -= 1;
  // A block or folded title (`- |`) is rewritten through the flow map instead.
  if (/^[|>]/.test(text.slice(range[0], end))) return null;
  return `${text.slice(0, range[0])}${yamlScalar(title)}${text.slice(end)}`;
}

/** Set or remove the keys of the tree node at `path`, keeping every node's id. */
export function setTreeNodeKeys(
  text: string,
  path: string,
  patch: EntryPatch,
): string | null {
  const view = readTree(text);
  if (typeof view === "string") return null;
  const node = view.byPath.get(path);
  if (!node) return null;
  const keys = Object.keys(patch);
  if (keys.length === 0) return text;
  let next: string | null = null;
  if (node.form === "string") {
    const title = patch.title;
    if (keys.length === 1 && typeof title === "string" && title !== "")
      next = retitleScalar(text, view, path, title);
    if (next === null) {
      // Into `{ title: … }` (the entry keeps its list slot), then the keys as for any map.
      const mapped = pinIds(text, view, [{ path }]);
      if (mapped === null) return null;
      next = setEntryKeys(mapped, path, patch);
    }
  } else {
    next = setEntryKeys(text, path, patch);
  }
  return next === null ? null : keepIds(view, next, (p) => p);
}

/** What a tree delete removes. */
export interface TreeDeletePlan {
  /** The node's or the cross link's path. */
  path: string;
  /** A node: the nodes inside its subtree. */
  nested: number;
  /** Cross links that touch the deleted nodes (a cross link's own delete: none). */
  cross: string[];
  /** Notes on a deleted node. */
  notes: string[];
}

/** The plan for deleting the node or cross link at `path`; `null` when `path` is neither. */
export function planTreeDelete(
  tree: TreeSpec,
  notes: readonly { path: string; at: string }[],
  path: string,
): TreeDeletePlan | null {
  if (tree.cross.some((link) => link.path === path))
    return { path, nested: 0, cross: [], notes: [] };
  const node = tree.nodes.find((item) => item.path === path);
  if (!node) return null;
  const inside = tree.nodes.filter((item) => item.path.startsWith(`${path}.`));
  const gone = new Set([node.id, ...inside.map((item) => item.id)]);
  return {
    path,
    nested: inside.length,
    cross: tree.cross
      .filter((link) => gone.has(link.from) || gone.has(link.to))
      .map((link) => link.path),
    notes: notes.filter((note) => gone.has(note.at)).map((note) => note.path),
  };
}

const ITEM = /^(.*)\[(\d+)\]$/;

/**
 * The text with the list entry at `path` removed. A block list goes through `removeEntries`; a
 * flow list of plain strings (`children: [a, b]`, `nodes: [a, b]`) is written again without it.
 */
function removeNodeEntry(
  text: string,
  raw: unknown,
  path: string,
): string | null {
  const removed = removeEntries(text, [path]);
  if (removed !== null) return removed;
  const match = ITEM.exec(path);
  if (!match) return null;
  const list = match[1]!;
  const index = Number(match[2]);
  const items = valueAt(raw, list);
  if (!Array.isArray(items) || !items.every((item) => typeof item === "string"))
    return null;
  const rest = (items as string[]).filter((_, i) => i !== index);
  const owner = list === "nodes" ? "" : list.replace(/\.children$/, "");
  const key = list === "nodes" ? "nodes" : "children";
  return setEntryKeys(text, owner, {
    [key]: rest.length > 0 ? rest : undefined,
  });
}

/** Apply a tree delete; `null` when it cannot be written exactly. */
export function applyTreeDelete(
  text: string,
  plan: TreeDeletePlan,
): string | null {
  const view = readTree(text);
  if (typeof view === "string") return null;
  const isNode = view.byPath.has(plan.path);
  // The cross links and notes first: their lists are not the node's, so no path moves.
  let next: string | null = text;
  const others = isNode ? [...plan.cross, ...plan.notes] : [plan.path];
  if (others.length > 0) next = removeEntries(next, others);
  if (next === null) return null;
  if (!isNode) return keepIds(view, next, (p) => p);
  const now = readTree(next);
  if (typeof now === "string") return null;
  next = removeNodeEntry(next, now.raw, plan.path);
  if (next === null) return null;
  // Where a node's text now sits: gone with the subtree, one slot up after the entry, or as was.
  const match = ITEM.exec(plan.path)!;
  const prefix = `${match[1]}[`;
  const index = Number(match[2]);
  const remap = (path: string): string | null => {
    if (path === plan.path || path.startsWith(`${plan.path}.`)) return null;
    if (!path.startsWith(prefix)) return path;
    const close = path.indexOf("]", prefix.length);
    const at = Number(path.slice(prefix.length, close));
    return at > index ? `${prefix}${at - 1}${path.slice(close)}` : path;
  };
  return keepIds(view, next, remap);
}
