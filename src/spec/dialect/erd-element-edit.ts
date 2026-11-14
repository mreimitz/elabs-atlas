/**
 * DG-286 M3 — the element edit modal's writes on a data model (docs/dialect-v2.md §10): a
 * schema's, table's or view's own keys, a relation's keys (`setFlowKeys`, its ends never), and a
 * delete. A text edit like every write-back: comments, quotes and untouched entries keep their
 * characters.
 *
 * - `setErdEntryKeys(text, path, patch)`: a schema, table or view's keys. Its `name` (what
 *   relation ends and `schema:` name) and its place (`schema:`) are not written here.
 * - `setRelationKeys(text, relation, patch)`: a relation in any of its three forms; a shorthand's
 *   plain value is its cardinality (`- a.x -> b.y: one-many`), not a label.
 * - `planErdDelete` / `applyErdDelete`: a schema goes with the tables and views in it; a table
 *   or view with the relations drawn to it and the notes on it (and root `center` when it names
 *   it); a relation alone.
 * - **Ids never change** (§10.6): a derived id follows the name, and a repeat takes `-2`, `-3`
 *   (tables and views first, then schemas), so a delete could hand an entry another entry's id
 *   and break a relation end, a note or a story step. Every entry whose id would change gets its
 *   old id written as `id:`; the result is read again and refused if one still moves. A
 *   relation's derived id (`a->b`, `#2` for a repeat) cannot be written as an `id`, so it is not
 *   pinned.
 *
 * React-free; the input is never modified, and `null` means the write could not be exact.
 */
import { normalizeArch } from "./normalize";
import { parseArchYaml } from "./parse";
import type { ErdRelationSpec, ErdSpec } from "./types";
import { resolveErd } from "./validate-erd";
import {
  removeEntries,
  setEntriesKeys,
  setEntryKeys,
  setFlowKeys,
  type EntryPatch,
} from "./write-back";

/** `text` read as a data model; `null` when it is not one. */
function readErd(text: string): ErdSpec | null {
  const { raw, sourceMap } = parseArchYaml(text);
  if (raw === undefined || raw === null || typeof raw !== "object") return null;
  return normalizeArch(raw, sourceMap).ast?.erd ?? null;
}

/** The id of every schema, table and view, by its path. */
const idsOf = (erd: ErdSpec): Map<string, string> =>
  new Map(
    [...erd.schemas, ...erd.entities].map((item) => [item.path, item.id]),
  );

/**
 * Each entry of `before` whose id differs in `next` (its path there given by `remap`; `null` for
 * an entry that is gone) gets its old id written; `null` when one cannot be kept.
 */
function keepIds(
  before: ErdSpec,
  next: string,
  remap: (path: string) => string | null,
): string | null {
  const moved = (now: ErdSpec) => {
    const ids = idsOf(now);
    return [...idsOf(before)].filter(([path, id]) => {
      const at = remap(path);
      return at !== null && ids.get(at) !== id;
    });
  };
  const after = readErd(next);
  if (!after) return null;
  const changed = moved(after);
  if (changed.length === 0) return next;
  const pinned = setEntriesKeys(
    next,
    changed.map(([path, id]) => ({ path: remap(path)!, patch: { id } })),
  );
  if (pinned === null) return null;
  const again = readErd(pinned);
  if (!again || moved(again).length > 0) return null;
  return pinned;
}

/** Set or remove the keys of the schema, table or view at `path`, keeping every id. */
export function setErdEntryKeys(
  text: string,
  path: string,
  patch: EntryPatch,
): string | null {
  const erd = readErd(text);
  if (!erd || !idsOf(erd).has(path)) return null;
  if (Object.keys(patch).length === 0) return text;
  const next = setEntryKeys(text, path, patch);
  return next === null ? null : keepIds(erd, next, (p) => p);
}

/** Set or remove the keys of a relation; its shorthand's plain value is its cardinality. */
export function setRelationKeys(
  text: string,
  relation: Pick<ErdRelationSpec, "path" | "form">,
  patch: EntryPatch,
): string | null {
  return setFlowKeys(text, relation, patch, "cardinality");
}

/** What a data-model delete removes. */
export interface ErdDeletePlan {
  /** The schema's, entity's or relation's path. */
  path: string;
  /** A schema: the tables and views in it. */
  entities: string[];
  /** Relations drawn to a deleted table or view (a relation's own delete: none). */
  relations: string[];
  /** Notes on a deleted entry. */
  notes: string[];
  /** Root `center` names a deleted table or view: it goes too. */
  center: boolean;
}

/** The plan for deleting the schema, table, view or relation at `path`; `null` otherwise. */
export function planErdDelete(
  erd: ErdSpec,
  notes: readonly { path: string; at: string }[],
  path: string,
): ErdDeletePlan | null {
  const none = { entities: [], relations: [], notes: [], center: false };
  if (erd.relations.some((relation) => relation.path === path))
    return { path, ...none };
  const schema = erd.schemas.find((item) => item.path === path);
  const entity = erd.entities.find((item) => item.path === path);
  if (!schema && !entity) return null;
  const resolved = resolveErd(erd);
  const inside = schema
    ? resolved.entities
        .filter((item) => item.schema === schema.id)
        .map((item) => item.spec)
    : [];
  const entities = entity ? [entity] : inside;
  const entityIds = new Set(entities.map((item) => item.id));
  const gone = new Set([...entityIds, ...(schema ? [schema.id] : [])]);
  const center = erd.center;
  const named =
    center === undefined
      ? undefined
      : (erd.entities.find((item) => item.id === center) ??
        erd.entities.find((item) => item.name === center));
  return {
    path,
    entities: inside.map((item) => item.path),
    relations: resolved.relations
      .filter((item) => entityIds.has(item.from) || entityIds.has(item.to))
      .map((item) => item.spec.path),
    notes: notes.filter((note) => gone.has(note.at)).map((note) => note.path),
    center: named !== undefined && entityIds.has(named.id),
  };
}

const ITEM = /^([A-Za-z]+)\[(\d+)\]$/;

/** Apply a data-model delete; `null` when it cannot be written exactly. */
export function applyErdDelete(
  text: string,
  plan: ErdDeletePlan,
): string | null {
  const erd = readErd(text);
  if (!erd) return null;
  const paths = [plan.path, ...plan.entities, ...plan.relations, ...plan.notes];
  let next = removeEntries(text, paths);
  if (next === null) return null;
  if (plan.center) {
    next = setEntryKeys(next, "", { center: undefined });
    if (next === null) return null;
  }
  // Where a schema's, table's or view's text now sits: gone, or up by the entries removed
  // before it in its own list.
  const removed = paths.flatMap((path) => {
    const match = ITEM.exec(path);
    return match ? [{ list: match[1]!, index: Number(match[2]) }] : [];
  });
  const remap = (path: string): string | null => {
    const match = ITEM.exec(path);
    if (!match) return path;
    const list = match[1]!;
    const index = Number(match[2]);
    const before = removed.filter((item) => item.list === list);
    if (before.some((item) => item.index === index)) return null;
    const shift = before.filter((item) => item.index < index).length;
    return `${list}[${index - shift}]`;
  };
  return keepIds(erd, next, remap);
}
