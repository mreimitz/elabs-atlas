/**
 * DG-93 D2c — the two text edits a marketecture canvas makes under `layout: manual`: put one
 * region's children (or the file's top-level regions) in a new order, and set one entry's
 * `weight:`. Nothing else is ever written, and never a position (owner decision 2026-10-04;
 * docs/dialect-v2.md §8). Text edits like every write-back (`write-back.ts`): each entry keeps
 * its exact characters, comments, flow/block style and the file's line endings.
 *
 * - `reorderChildren(text, regionId, order)`: the entries of that region's `children:` list (the
 *   root `regions:` list for `MK_ROOT_ID`) trade places. Block list: whole entries with the
 *   comments that lead into them; flow list: the item texts between their separators.
 * - **Derived ids stay put.** A derived id depends on document order only for repeats
 *   (`sync`, `sync-2`, §8.5), so a reorder could hand two same-named tiles each other's id and
 *   break an arrow, note or story that names one. After the move every entry's id is compared
 *   with its id before; each one that would change gets its old id written as an `id:` (a bare
 *   string tile becomes `{ label, id }`), and the result is checked again. An entry whose id was
 *   already authored never changes, and a file without repeats gains no `id:` at all.
 * - `setWeight(text, itemId, weight)`: writes or updates that entry's `weight:` only (a bare
 *   string tile becomes `{ label, weight }`).
 *
 * Every result is re-parsed and compared with the original: the entries, their parents and every
 * root key but `regions` must be the same, and only the order (or the weight, or the explicit
 * ids above) may differ. Anything else is refused, as is an unknown id, an incomplete order or
 * text that does not parse; the input is never modified. React-free.
 */
import { MK_ROOT_ID } from "../flow-spec/marketecture";
import { deepEqual, itemPath, permuteListText } from "./list-edit";
import { normalizeArch } from "./normalize";
import { parseArchYaml } from "./parse";
import type { SourceMap } from "./source-map";
import type { ArchDiagram, MkChildSpec, MkRegionSpec } from "./types";
import {
  setEntriesKeys,
  valueAt,
  yamlScalar,
  type EntryKeysPatch,
} from "./write-back";

export type MarketectureEditResult = { text: string } | { error: string };

const fail = (error: string): MarketectureEditResult => ({ error });

// ── The document as the edit sees it ─────────────────────────────────────────────────

export interface MkEditEntry {
  child: MkChildSpec;
  /** Containing region id (`MK_ROOT_ID` for a top-level region). */
  parent: string;
  /** Position in the containing list. */
  index: number;
}

/** The marketecture as an edit reads it (DG-286: the element edit modal reads it too). */
export interface MkEditView {
  raw: Record<string, unknown>;
  sourceMap: SourceMap;
  ast: ArchDiagram;
  /** Every entry in document order. */
  entries: MkEditEntry[];
  byId: Map<string, MkEditEntry>;
  /** The lists as the AST read them: region id → child entries in order. */
  lists: Map<string, MkChildSpec[]>;
}

export function viewOf(text: string): MkEditView | string {
  const { raw, sourceMap } = parseArchYaml(text);
  if (raw === undefined || raw === null || typeof raw !== "object")
    return "The text is not valid YAML.";
  const ast = normalizeArch(raw, sourceMap).ast;
  const marketecture = ast?.marketecture;
  if (!ast || !marketecture) return "This file is not a marketecture.";
  const entries: MkEditEntry[] = [];
  const lists = new Map<string, MkChildSpec[]>();
  lists.set(MK_ROOT_ID, marketecture.regions);
  const visit = (parent: string, children: readonly MkChildSpec[]) => {
    children.forEach((child, index) => {
      entries.push({ child, parent, index });
      if (child.item === "region") {
        lists.set(child.id, child.children);
        visit(child.id, child.children);
      }
    });
  };
  visit(MK_ROOT_ID, marketecture.regions);
  const byId = new Map<string, MkEditEntry>();
  for (const entry of entries)
    if (!byId.has(entry.child.id)) byId.set(entry.child.id, entry);
  return {
    raw: raw as Record<string, unknown>,
    sourceMap,
    ast,
    entries,
    byId,
    lists,
  };
}

/** The entry's own fields, without what text position or children carry. */
function fieldsOf(child: MkChildSpec): unknown {
  // `form`: a bare string tile that took an `id` or `weight` is a mapping now, the same tile.
  const { path: _path, idWritten: _written, ...rest } = child;
  void _path;
  void _written;
  if (rest.item === "tile") {
    const { form: _form, ...tile } = rest;
    void _form;
    return tile;
  }
  if (rest.item === "region") {
    const { children: _children, ...own } = rest;
    void _children;
    return own;
  }
  return rest;
}

/** The list's own path in the text and the path of item `index` of it. */
const listPath = (region: MkRegionSpec | null) =>
  region ? `${region.path}.children` : "regions";

/** The AST read the same entries as the raw list holds (none skipped as invalid). */
function listIsWhole(
  view: MkEditView,
  list: string,
  entries: MkChildSpec[],
): boolean {
  const rawList = valueAt(view.raw, list);
  return (
    Array.isArray(rawList) &&
    rawList.length === entries.length &&
    entries.every((child, i) => child.path === itemPath(list, i))
  );
}

// ── Reorder ──────────────────────────────────────────────────────────────────────────

/** `next`'s entries and root keys must be `before`'s, reordered as asked and nothing else. */
function sameExceptOrder(
  before: MkEditView,
  after: MkEditView,
  region: string,
  order: readonly string[],
): boolean {
  const { regions: _a, ...restBefore } = before.raw;
  const { regions: _b, ...restAfter } = after.raw;
  void _a;
  void _b;
  if (!deepEqual(restBefore, restAfter)) return false;
  if (before.entries.length !== after.entries.length) return false;
  for (const entry of before.entries) {
    const found = after.byId.get(entry.child.id);
    if (!found || found.parent !== entry.parent) return false;
    if (!deepEqual(fieldsOf(entry.child), fieldsOf(found.child))) return false;
  }
  for (const [parent, list] of before.lists) {
    const now = (after.lists.get(parent) ?? []).map((child) => child.id);
    const was = list.map((child) => child.id);
    if (!deepEqual(now, parent === region ? order : was)) return false;
  }
  return true;
}

/** A patch that sets keys on an entry, turning a bare string tile into `{ label, … }` first. */
export function patchEntries(
  text: string,
  patches: readonly { path: string; patch: Record<string, string | number> }[],
): string | null {
  const view = viewOf(text);
  if (typeof view === "string") return null;
  const strings: {
    path: string;
    at: readonly [number, number];
    label: string;
  }[] = [];
  const plain: EntryKeysPatch[] = [];
  for (const { path, patch } of patches) {
    const value = valueAt(view.raw, path);
    if (typeof value === "string") {
      const at = view.sourceMap.values.get(path);
      if (!at) return null;
      strings.push({ path, at, label: value });
    } else plain.push({ path, patch });
  }
  // Bare strings: replace the scalar by a flow map that keeps the label's own text.
  let out = text;
  for (const { path, at, label } of [...strings].sort(
    (a, b) => b.at[0] - a.at[0],
  )) {
    const patch = patches.find((p) => p.path === path)!.patch;
    const keys = Object.entries(patch)
      .map(([key, value]) => `${key}: ${value}`)
      .join(", ");
    // A quoted label keeps its own text; a plain one is quoted when YAML would read it as
    // something else inside a flow map (a comma, a colon, `#`, a leading quote or indicator).
    const raw = out.slice(at[0], at[1]);
    const written = /^["']/.test(raw) ? raw : yamlScalar(label, true);
    out = `${out.slice(0, at[0])}{ label: ${written}, ${keys} }${out.slice(at[1])}`;
  }
  if (plain.length === 0) return out;
  // Paths of the plain entries are unchanged: the replaced strings kept their list slots.
  return setEntriesKeys(out, plain);
}

/**
 * `text` with the children of region `regionId` (`MK_ROOT_ID`: the top-level regions) in
 * `order` (every child id once), or why it cannot be written.
 */
export function reorderChildren(
  text: string,
  regionId: string,
  order: readonly string[],
): MarketectureEditResult {
  const view = viewOf(text);
  if (typeof view === "string") return fail(view);
  const children = view.lists.get(regionId);
  if (!children) return fail(`"${regionId}" is not a region.`);
  const ids = children.map((child) => child.id);
  if (new Set(ids).size !== ids.length || new Set(order).size !== order.length)
    return fail("An id appears twice.");
  const unknown = order.find((id) => !ids.includes(id));
  if (unknown !== undefined)
    return fail(`"${unknown}" is not in this region's children.`);
  if (order.length !== ids.length)
    return fail("The new order must list every child once.");
  if (order.every((id, i) => id === ids[i])) return { text };
  const region =
    regionId === MK_ROOT_ID
      ? null
      : (view.byId.get(regionId)?.child as MkRegionSpec);
  const list = listPath(region);
  if (!listIsWhole(view, list, children))
    return fail("Every entry needs to be valid before it can be reordered.");

  const byId = new Map(ids.map((id, i) => [id, i]));
  const pick = order.map((id) => byId.get(id)!);
  let next = permuteListText(text, view.sourceMap, list, ids.length, pick);
  if (next === null) return fail("This list cannot be reordered in place.");

  // Where an old entry's text now sits, to compare ids entry by entry.
  const remap = (path: string): string => {
    const prefix = `${list}[`;
    if (!path.startsWith(prefix)) return path;
    const close = path.indexOf("]", prefix.length);
    const old = Number(path.slice(prefix.length, close));
    return `${list}[${pick.indexOf(old)}${path.slice(close)}`;
  };
  const idsMoved = (now: MkEditView): MkEditEntry[] =>
    view.entries.filter((entry) => {
      const at = now.entries.find(
        (e) => e.child.path === remap(entry.child.path),
      );
      return at === undefined || at.child.id !== entry.child.id;
    });

  let after = viewOf(next);
  if (typeof after === "string") return fail("Reordering broke the file.");
  const changed = idsMoved(after);
  if (changed.length > 0) {
    // Pin every id that the new order would hand to another entry: write the old one down.
    const patches = changed.map((entry) => {
      return {
        path: remap(entry.child.path),
        patch: { id: entry.child.id } as Record<string, string | number>,
      };
    });
    const pinned = patchEntries(next, patches);
    if (pinned === null) return fail("An id could not be kept in place.");
    next = pinned;
    after = viewOf(next);
    if (typeof after === "string") return fail("Reordering broke the file.");
    if (idsMoved(after).length > 0)
      return fail("Reordering would change an entry's id.");
  }
  if (!sameExceptOrder(view, after, regionId, order))
    return fail("Reordering would change more than the children's order.");
  return { text: next };
}

// ── Weight ───────────────────────────────────────────────────────────────────────────

/** `text` with entry `itemId`'s `weight:` set to `weight` (≥ 0), or why it cannot be written. */
export function setWeight(
  text: string,
  itemId: string,
  weight: number,
): MarketectureEditResult {
  if (!Number.isFinite(weight) || weight < 0)
    return fail("A weight is a number of at least 0.");
  const view = viewOf(text);
  if (typeof view === "string") return fail(view);
  const entry = view.byId.get(itemId);
  if (!entry)
    return fail(`"${itemId}" is not a region, tile, caption or badge.`);
  if (entry.child.weight === weight) return { text };
  const list = listPath(
    entry.parent === MK_ROOT_ID
      ? null
      : (view.byId.get(entry.parent)!.child as MkRegionSpec),
  );
  if (!listIsWhole(view, list, view.lists.get(entry.parent)!))
    return fail("Every entry needs to be valid before it can be resized.");
  const next = patchEntries(text, [
    { path: entry.child.path, patch: { weight } },
  ]);
  if (next === null) return fail("This entry cannot take a weight in place.");
  const after = viewOf(next);
  if (typeof after === "string")
    return fail("Writing the weight broke the file.");
  const { regions: _a, ...restBefore } = view.raw;
  const { regions: _b, ...restAfter } = after.raw;
  void _a;
  void _b;
  const same =
    deepEqual(restBefore, restAfter) &&
    view.entries.length === after.entries.length &&
    view.entries.every((was, i) => {
      const now = after.entries[i]!;
      const expected = { ...(fieldsOf(was.child) as object) } as Record<
        string,
        unknown
      >;
      if (was.child.id === itemId) expected.weight = weight;
      return (
        was.child.id === now.child.id &&
        was.parent === now.parent &&
        deepEqual(expected, fieldsOf(now.child))
      );
    });
  if (!same)
    return fail("Writing the weight would change more than the weight.");
  return { text: next };
}

// ── Text edits for the canvas ────────────────────────────────────────────────────────

/** `layout: manual` after the header keys the text has (the first-drag question answered). */
function withManual(text: string): string | null {
  const { raw } = parseArchYaml(text);
  const keys = raw !== null && typeof raw === "object" ? Object.keys(raw) : [];
  const after = [
    "legend",
    "nodeStyle",
    "direction",
    "description",
    "title",
    "kind",
    "diagram",
  ].find((key) => keys.includes(key));
  return setEntriesKeys(text, [
    { path: "", patch: { layout: "manual" }, options: { after } },
  ]);
}

/** One reorder as a canvas edit, optionally after `layout: manual` is written: one undo step. */
export function reorderEdit(
  regionId: string,
  order: readonly string[],
  switchToManual: boolean,
): (text: string) => string | null {
  return (text) => {
    const base = switchToManual ? withManual(text) : text;
    if (base === null) return null;
    const result = reorderChildren(base, regionId, order);
    return "text" in result ? result.text : null;
  };
}

/** One weight change (the two neighbours of a gap) as a canvas edit: one undo step. */
export function weightsEdit(
  weights: Readonly<Record<string, number>>,
  switchToManual: boolean,
): (text: string) => string | null {
  return (text) => {
    let next = switchToManual ? withManual(text) : text;
    for (const [id, weight] of Object.entries(weights)) {
      if (next === null) return null;
      const result = setWeight(next, id, weight);
      if (!("text" in result)) return null;
      next = result.text;
    }
    return next;
  };
}
