/**
 * DG-96 T4 — the one text edit a tree canvas makes under `layout: manual`: put one node's
 * `children` (or the file's root `nodes`) in a new order. Nothing else is ever written, and never
 * a position (docs/dialect-v2.md §11.7, as the marketecture reorder of §8.9). A text edit like
 * every write-back: each entry moves whole with its exact characters, comments, quotes, flow
 * (`children: [a, b, c]`) or block style, a string shorthand stays a string, and the file keeps its
 * line endings (`list-edit.ts`, shared with `marketecture-edit.ts`).
 *
 * - `reorderTreeChildren(source, parentId, order, expected?)`: the entries of node `parentId`'s
 *   `children` list (the root `nodes` list for `null`) trade places; `order` names every entry
 *   once. What the canvas writes after a drop or an Alt + arrow, with `expected` the order it
 *   drew: when the text has moved on since (its drawing lagged), the move is refused, never
 *   applied to a list it was not made for. `source` is the text, or the view `readTree` read from
 *   it (`treeReorderText` checks `layout: manual` on that view, so the text is parsed once).
 * - **Ids never change.** A derived id depends on document order only for repeats (two "Settings"
 *   are `settings` and `settings-2` in preorder, §11.4), so a reorder could hand two nodes, at any
 *   depth below the moved entries, each other's id and break a cross link, a story step or a note
 *   that names one. After the move every node's id is compared with its id before; each one that
 *   would change gets its old id written as an `id:` (a string entry becomes `{ title, id }`,
 *   keeping the title's own characters, and a comment on a block scalar's indicator line stays on
 *   that line), and the result is checked again. This is the marketecture rule (§8.9); a file
 *   without repeated titles gains no `id:` at all.
 *
 * Every result is re-parsed and compared with the original: the same nodes with the same fields
 * under the same parents, the same cross links with the same ids, every root key but `nodes` the
 * same and the same comments; only the order of that one list (and the explicit ids above) may
 * differ. Anything else is refused, as is an unknown id, a node that is not drawn, a list holding
 * an entry the tree does not draw (a repeated id, an invalid entry), an incomplete order or text
 * that does not parse; the input is never modified. React-free.
 */
import { Lexer } from "yaml";
import { normalizeArch } from "./normalize";
import { parseArchYaml } from "./parse";
import type { SourceMap } from "./source-map";
import type { TreeNodeSpec } from "./types";
import { deepEqual, itemPath, permuteListText } from "./list-edit";
import { setEntriesKeys, valueAt, yamlScalar } from "./write-back";

export type TreeEditResult = { text: string } | { error: string };

const fail = (error: string): TreeEditResult => ({ error });

// ── The document as the edit sees it ─────────────────────────────────────────────────

/** A tree file as the edit reads it (`readTree`). */
export interface TreeEditView {
  /** The text it was read from. */
  text: string;
  raw: Record<string, unknown>;
  sourceMap: SourceMap;
  /** Every node in document preorder (`TreeSpec.nodes`). */
  nodes: TreeNodeSpec[];
  /** Node path → node. */
  byPath: Map<string, TreeNodeSpec>;
  /** Cross-link ids in authored order. */
  cross: string[];
}

/** `text` read as a tree, or why it cannot be. */
export function readTree(text: string): TreeEditView | string {
  const { raw, sourceMap } = parseArchYaml(text);
  if (raw === undefined || raw === null || typeof raw !== "object")
    return "The text is not valid YAML.";
  const tree = normalizeArch(raw, sourceMap).ast?.tree;
  if (!tree) return "This file is not a tree.";
  return {
    text,
    raw: raw as Record<string, unknown>,
    sourceMap,
    nodes: tree.nodes,
    byPath: new Map(tree.nodes.map((node) => [node.path, node])),
    cross: tree.cross.map((link) => link.id),
  };
}

/** The path of the list that holds `node` (`nodes`, `nodes[0].children`). */
const listOf = (node: TreeNodeSpec) => node.path.replace(/\[\d+\]$/, "");

/** The list's entries as the tree read them, in order. */
const entriesOf = (view: TreeEditView, list: string): TreeNodeSpec[] =>
  view.nodes.filter((node) => listOf(node) === list);

/** The drawn node with id `id` (the first, as the tree draws it), if any. */
const drawnNode = (view: TreeEditView, id: string) =>
  view.nodes.find((node) => node.id === id && node.hidden === undefined);

/**
 * A node's own fields, without what its text position, its form or its id's provenance carry
 * (`path`, `form`, `idWritten`, `idFrom`), with its parent named by id rather than by index.
 */
function fieldsOf(view: TreeEditView, node: TreeNodeSpec): unknown {
  const {
    path: _path,
    form: _form,
    idWritten: _written,
    idFrom: _from,
    parent,
    ...rest
  } = node;
  void _path;
  void _form;
  void _written;
  void _from;
  return {
    ...rest,
    parent: parent === undefined ? null : view.nodes[parent]!.id,
  };
}

/**
 * Every comment of `text` (its own characters, trailing blanks dropped), sorted: a reorder moves
 * comments with their entries but never adds, drops or rewrites one.
 */
function commentsOf(text: string): string[] {
  const comments: string[] = [];
  for (const token of new Lexer().lex(text))
    if (token.startsWith("#")) comments.push(token.replace(/[ \t\r\n]+$/, ""));
  return comments.sort();
}

// ── Reorder ──────────────────────────────────────────────────────────────────────────

/** YAML's own white space and line breaks; a no-break or em space is part of a plain scalar. */
const YAML_BLANK = /[ \t\r\n]/;

/** A block or folded scalar's indicator line: `|`, `>-`, `|2+` …, then an optional comment. */
const BLOCK_HEADER = /^[|>](?:[1-9][-+]?|[-+][1-9]?)?[ \t]*(#[^\r\n]*)?/;

/**
 * `text` with node `id`'s entry written with an explicit `id:` at `path` (a string entry becomes
 * `{ title, id }`, keeping a quoted title's own characters), for each `{ path, id }`; or null.
 * Without an `id` (DG-286: before the edit modal sets another key), a string entry becomes
 * `{ title }` alone and a map entry is left as it is.
 */
export function pinIds(
  text: string,
  view: TreeEditView,
  pins: readonly { path: string; id?: string }[],
): string | null {
  const scalars: {
    at: readonly [number, number];
    value: unknown;
    id: string | undefined;
  }[] = [];
  const maps: { path: string; patch: { id: string } }[] = [];
  for (const { path, id } of pins) {
    const value = valueAt(view.raw, path);
    if (value !== null && typeof value === "object") {
      if (id !== undefined) maps.push({ path, patch: { id } });
      continue;
    }
    const range = view.sourceMap.values.get(path);
    if (!range) return null;
    // A block or folded scalar's range runs through its last line break: keep the break (and
    // any trailing blank lines) in the text, so the next entry stays on its own line. Only YAML's
    // own blanks: a no-break space ending a plain title is part of the title.
    let end = range[1];
    while (end > range[0] && YAML_BLANK.test(text[end - 1] ?? "")) end -= 1;
    scalars.push({ at: [range[0], end], value, id });
  }
  // String entries: the scalar becomes a flow map that keeps the title's own characters. A
  // quoted title, a number or a boolean (the tree reads `title: 2024` as written) and a plain
  // title that reads back the same inside `{ … }` stay exactly as written; any other plain title
  // is quoted (a comma, a colon, `#` or a leading indicator would read differently there). A
  // block or folded title is quoted too, and a comment on its indicator line (`- | # note`)
  // follows the flow map on that line.
  let out = text;
  for (const { at, value, id } of [...scalars].sort(
    (a, b) => b.at[0] - a.at[0],
  )) {
    const written = out.slice(at[0], at[1]);
    const comment = /^[|>]/.test(written)
      ? BLOCK_HEADER.exec(written)?.[1]
      : undefined;
    const title =
      typeof value !== "string" ||
      /^["']/.test(written) ||
      yamlScalar(value, true) === written
        ? written
        : yamlScalar(value, true);
    const idKey = id === undefined ? "" : `, id: ${yamlScalar(id, true)}`;
    out = `${out.slice(0, at[0])}{ title: ${title}${idKey} }${comment ? ` ${comment}` : ""}${out.slice(at[1])}`;
  }
  if (maps.length === 0) return out;
  // The map entries' paths are unchanged: the replaced scalars kept their list slots.
  return setEntriesKeys(out, maps);
}

/**
 * `text` with the children of node `parentId` (`null`: the root `nodes`) in `order` (every child
 * id once), or why it cannot be written. With `expected`, the order the text draws must be exactly
 * that (the order the canvas showed when the gesture was made): a gesture computed from a drawing
 * that lags the text (a second Alt + arrow before the first one's layout lands) is refused rather
 * than applied to a list it was not made for. A list the tree cannot reorder (a repeated id, an
 * invalid entry) is refused for that reason first, so a retry is never asked for in vain.
 * `source` is the text, or the view `readTree` already read from it (the text it carries is the
 * one edited, so the two can never disagree).
 */
export function reorderTreeChildren(
  source: string | TreeEditView,
  parentId: string | null,
  order: readonly string[],
  expected?: readonly string[],
): TreeEditResult {
  const view = typeof source === "string" ? readTree(source) : source;
  if (typeof view === "string") return fail(view);
  const { text } = view;
  let list = "nodes";
  if (parentId !== null) {
    const parent = drawnNode(view, parentId);
    if (!parent) return fail(`"${parentId}" is not a node of this tree.`);
    list = `${parent.path}.children`;
  }
  const children = entriesOf(view, list);
  const ids = children.map((child) => child.id);
  if (ids.length === 0)
    return fail(
      parentId === null
        ? "This tree has no root nodes."
        : `"${parentId}" has no children.`,
    );
  // What makes the list impossible to reorder comes first: retrying would never help.
  if (new Set(ids).size !== ids.length || new Set(order).size !== order.length)
    return fail("An id appears twice.");
  // Every entry of the list is drawn and read: what the canvas shows is what the text holds, so
  // from here `ids` is exactly the cards the canvas drew.
  const rawList = valueAt(view.raw, list);
  if (
    !Array.isArray(rawList) ||
    rawList.length !== children.length ||
    children.some(
      (child, i) => child.path !== itemPath(list, i) || child.hidden,
    )
  )
    return fail("Every entry needs to be valid before it can be reordered.");
  if (expected && !deepEqual([...expected], ids))
    return fail(
      "The order changed before this move was written; nothing was moved. Try again.",
    );
  const unknown = order.find((id) => !ids.includes(id));
  if (unknown !== undefined)
    return fail(
      parentId === null
        ? `"${unknown}" is not a root of this tree.`
        : `"${unknown}" is not a child of "${parentId}".`,
    );
  if (order.length !== ids.length)
    return fail("The new order must list every child once.");
  if (order.every((id, i) => id === ids[i])) return { text };

  const pick = order.map((id) => ids.indexOf(id));
  let next = permuteListText(text, view.sourceMap, list, ids.length, pick);
  if (next === null) return fail("This list cannot be reordered in place.");

  // Where an old node's text now sits: its list slot, or the slot of the entry it is inside.
  const prefix = `${list}[`;
  const remap = (path: string): string => {
    if (!path.startsWith(prefix)) return path;
    const close = path.indexOf("]", prefix.length);
    const old = Number(path.slice(prefix.length, close));
    return `${prefix}${pick.indexOf(old)}${path.slice(close)}`;
  };
  const idsMoved = (now: TreeEditView) =>
    view.nodes.filter(
      (node) => now.byPath.get(remap(node.path))?.id !== node.id,
    );

  let after = readTree(next);
  if (typeof after === "string") return fail("Reordering broke the file.");
  const changed = idsMoved(after);
  if (changed.length > 0) {
    // Pin every id the new order would hand to another node: write the old one down.
    const pinned = pinIds(
      next,
      after,
      changed.map((node) => ({ path: remap(node.path), id: node.id })),
    );
    if (pinned === null) return fail("A node's id could not be kept.");
    next = pinned;
    after = readTree(next);
    if (typeof after === "string") return fail("Reordering broke the file.");
    if (idsMoved(after).length > 0)
      return fail("Reordering would change a node's id.");
  }
  if (!deepEqual(commentsOf(text), commentsOf(next)))
    return fail("Reordering would lose or change a comment.");
  if (!sameExceptOrder(view, after, list, order, remap))
    return fail("Reordering would change more than the children's order.");
  return { text: next };
}

/** `after` holds `before`'s nodes and keys, with only list `list` in `order`. */
function sameExceptOrder(
  before: TreeEditView,
  after: TreeEditView,
  list: string,
  order: readonly string[],
  remap: (path: string) => string,
): boolean {
  const { nodes: _a, ...restBefore } = before.raw;
  const { nodes: _b, ...restAfter } = after.raw;
  void _a;
  void _b;
  if (!deepEqual(restBefore, restAfter)) return false;
  if (!deepEqual(before.cross, after.cross)) return false;
  if (before.nodes.length !== after.nodes.length) return false;
  for (const node of before.nodes) {
    const now = after.byPath.get(remap(node.path));
    if (!now || !deepEqual(fieldsOf(before, node), fieldsOf(after, now)))
      return false;
  }
  return deepEqual(
    entriesOf(after, list).map((node) => node.id),
    order,
  );
}
