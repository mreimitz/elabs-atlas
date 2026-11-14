/**
 * DG-286 M3 — the element edit modal's writes on a marketecture (docs/dialect-v2.md §8): a
 * region's, tile's, caption's or badge's own keys, an arrow's keys (`setFlowKeys`, its ends
 * never), and a delete. A text edit like every write-back: comments, quotes and untouched entries
 * keep their characters.
 *
 * - `setMkEntryKeys(text, path, patch)`: a bare string tile (`- Web`) whose label alone changes
 *   stays a string; any other key turns it into a flow map `{ label: … }` first (the label's own
 *   characters kept, as the reorder's `patchEntries` does).
 * - `planMkDelete` / `applyMkDelete`: a region goes with everything inside it, the arrows that
 *   touch any entry of it and the notes on one; a tile, caption or badge with its arrows and
 *   notes; an arrow alone. A flow list (`children: [a, b]`) of bare tiles is written again
 *   without the entry.
 * - **Ids never change** (§8.5, the reorder's rule): a derived id follows the title or label, and
 *   a repeat takes `-2`, `-3` in document order, so a new label or a delete could hand an entry
 *   another entry's id and break an arrow, a note or a story step. Every entry whose id would
 *   change gets its old id written as `id:`; the result is read again and refused if one still
 *   moves. An arrow's derived id (`a->b`, `#2` for a repeat) cannot be written as an `id`, so it
 *   is not pinned.
 *
 * React-free; the input is never modified, and `null` means the write could not be exact.
 */
import { patchEntries, viewOf, type MkEditView } from "./marketecture-edit";
import type { MarketectureSpec, MkChildSpec } from "./types";
import {
  removeEntries,
  setEntryKeys,
  valueAt,
  yamlScalar,
  type EntryPatch,
} from "./write-back";

/** YAML's own white space and line breaks. */
const YAML_BLANK = /[ \t\r\n]/;

/**
 * Each entry of `before` whose id differs in `next` (its path there given by `remap`; `null` for
 * an entry that is gone) gets its old id written; `null` when one cannot be kept.
 */
function keepIds(
  before: MkEditView,
  next: string,
  remap: (path: string) => string | null,
): string | null {
  const moved = (now: MkEditView) =>
    before.entries.filter((entry) => {
      const path = remap(entry.child.path);
      if (path === null) return false;
      const found = now.entries.find((e) => e.child.path === path);
      return found?.child.id !== entry.child.id;
    });
  const after = viewOf(next);
  if (typeof after === "string") return null;
  const changed = moved(after);
  if (changed.length === 0) return next;
  const pinned = patchEntries(
    next,
    changed.map((entry) => ({
      path: remap(entry.child.path)!,
      patch: { id: entry.child.id },
    })),
  );
  if (pinned === null) return null;
  const again = viewOf(pinned);
  if (typeof again === "string" || moved(again).length > 0) return null;
  return pinned;
}

/** The written range of the scalar at `path`, without YAML's trailing blanks. */
function scalarRange(
  text: string,
  view: MkEditView,
  path: string,
): readonly [number, number] | null {
  const range = view.sourceMap.values.get(path);
  if (!range) return null;
  let end = range[1];
  while (end > range[0] && YAML_BLANK.test(text[end - 1] ?? "")) end -= 1;
  // A block or folded label (`- |`) is not rewritten in place.
  if (/^[|>]/.test(text.slice(range[0], end))) return null;
  return [range[0], end];
}

/** Set or remove the keys of the region, tile, caption or badge at `path`, keeping every id. */
export function setMkEntryKeys(
  text: string,
  path: string,
  patch: EntryPatch,
): string | null {
  const view = viewOf(text);
  if (typeof view === "string") return null;
  if (!view.entries.some((entry) => entry.child.path === path)) return null;
  const keys = Object.keys(patch);
  if (keys.length === 0) return text;
  let next: string | null;
  const value = valueAt(view.raw, path);
  if (typeof value === "string") {
    const range = scalarRange(text, view, path);
    if (!range) return null;
    const label = patch.label;
    const written = text.slice(range[0], range[1]);
    if (keys.length === 1 && typeof label === "string" && label !== "") {
      // The label alone: still a bare string (quoted where a flow list would read it otherwise).
      next = `${text.slice(0, range[0])}${yamlScalar(label, true)}${text.slice(range[1])}`;
    } else {
      // Into `{ label: … }` (the entry keeps its list slot), then the keys as for any map.
      const own = /^["']/.test(written) ? written : yamlScalar(value, true);
      const mapped = `${text.slice(0, range[0])}{ label: ${own} }${text.slice(range[1])}`;
      next = setEntryKeys(mapped, path, patch);
    }
  } else {
    next = setEntryKeys(text, path, patch);
  }
  return next === null ? null : keepIds(view, next, (p) => p);
}

/** What a marketecture delete removes. */
export interface MkDeletePlan {
  /** The entry's or the arrow's path. */
  path: string;
  /** A region: the entries inside it. */
  nested: number;
  /** Arrows that touch the deleted entries (an arrow's own delete: none). */
  arrows: string[];
  /** Notes on a deleted entry. */
  notes: string[];
}

/** Every entry of the marketecture, in document order. */
function entriesOf(marketecture: MarketectureSpec): MkChildSpec[] {
  const out: MkChildSpec[] = [];
  const visit = (children: readonly MkChildSpec[]) => {
    for (const child of children) {
      out.push(child);
      if (child.item === "region") visit(child.children);
    }
  };
  visit(marketecture.regions);
  return out;
}

/** The plan for deleting the entry or arrow at `path`; `null` when `path` is neither. */
export function planMkDelete(
  marketecture: MarketectureSpec,
  notes: readonly { path: string; at: string }[],
  path: string,
): MkDeletePlan | null {
  if (marketecture.arrows.some((arrow) => arrow.path === path))
    return { path, nested: 0, arrows: [], notes: [] };
  const all = entriesOf(marketecture);
  const entry = all.find((item) => item.path === path);
  if (!entry) return null;
  const inside = all.filter((item) => item.path.startsWith(`${path}.`));
  const gone = new Set([entry.id, ...inside.map((item) => item.id)]);
  return {
    path,
    nested: inside.length,
    arrows: marketecture.arrows
      .filter((arrow) => gone.has(arrow.from) || gone.has(arrow.to))
      .map((arrow) => arrow.path),
    notes: notes.filter((note) => gone.has(note.at)).map((note) => note.path),
  };
}

const ITEM = /^(.*)\[(\d+)\]$/;

/**
 * The text with the list entry at `path` removed. A block list goes through `removeEntries`; a
 * flow list of bare tiles (`children: [a, b]`) is written again without it.
 */
function removeListEntry(
  text: string,
  raw: unknown,
  path: string,
): string | null {
  const removed = removeEntries(text, [path]);
  if (removed !== null) return removed;
  const match = ITEM.exec(path);
  if (!match || !match[1]!.endsWith(".children")) return null;
  const list = match[1]!;
  const index = Number(match[2]);
  const items = valueAt(raw, list);
  if (!Array.isArray(items) || !items.every((item) => typeof item === "string"))
    return null;
  const rest = (items as string[]).filter((_, i) => i !== index);
  return setEntryKeys(text, list.replace(/\.children$/, ""), {
    children: rest.length > 0 ? rest : undefined,
  });
}

/** Apply a marketecture delete; `null` when it cannot be written exactly. */
export function applyMkDelete(text: string, plan: MkDeletePlan): string | null {
  const view = viewOf(text);
  if (typeof view === "string") return null;
  const isEntry = view.entries.some((entry) => entry.child.path === plan.path);
  // The arrows and notes first: their lists are not the entry's, so no entry path moves.
  const others = isEntry ? [...plan.arrows, ...plan.notes] : [plan.path];
  let next: string | null =
    others.length > 0 ? removeEntries(text, others) : text;
  if (next === null) return null;
  if (!isEntry) return keepIds(view, next, (p) => p);
  const now = viewOf(next);
  if (typeof now === "string") return null;
  next = removeListEntry(next, now.raw, plan.path);
  if (next === null) return null;
  // Where an entry's text now sits: gone with the region, one slot up after it, or as was.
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
