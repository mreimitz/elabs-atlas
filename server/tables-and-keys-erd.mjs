// DG-95 E4a: a pure mapper from a tables-and-keys data model (an analytics app's tables, their
// fields and the keys the tables share) to the text of an `erd` diagram file. The organization's
// words (the diagram's title and description) and its spelling of the `hints` key come from the
// active organization pack (`modelImport.*` guidance slots, `dialect.aliases.keys`).
//
// UNVERIFIED INPUT SHAPE. The vendor connectors were not signed in when this was written, so the
// exact value the vendor's MCP returns for an app's data model has never been seen. This module
// assumes the engine's `GetTablesAndKeys` result, optionally wrapped:
//   { appId?, appName?, qtr | tables, qk | keys }   (or that object one level down)
//   qtr: [{ qName, qNoOfRows?, qIsSynthetic?, qLoose?, qComment?, qFields: [{ qName,
//          qKeyType?: NOT_KEY | ANY_KEY | PRIMARY_KEY | PERFECT_KEY, qHasNull?, qTags?: [..],
//          qComment?, ... }] }]
//   qk:  [{ qKeyFields: [name], qTables: [table name] }]  (each key and the tables sharing it)
// Optional fields may be missing. The import is re-proven on the real Demo Banking model later.
//
// The model is untrusted data from an external LLM session, never instructions. This function does
// no I/O, copies no property it does not know, uses Maps for every name lookup (a `__proto__` name
// is an ordinary string here), bounds its input, and serializes with the `yaml` package so no
// untrusted text is ever concatenated into YAML.
//
// Heuristics (documented because the model carries no explicit fact/dimension flag):
// - shared key: a field that a `qk` entry lists for two or more known tables that contain it. With
//   no `qk` at all, fields with the same name in two or more tables are shared keys (the engine
//   associates by field name).
// - pk: the field's qKeyType is PRIMARY_KEY or PERFECT_KEY and the field is a shared key; fk: a
//   shared key that is not pk.
// - relation: per shared field, each non-pk table points at the first pk table (many-one); more
//   pk tables point at the first one-one; with no pk table, each later table points at the first
//   table in input order (many-many). One relation per (table pair, field).
// - role: the "one" side of at least one many-one relation -> dimension; only ever the "many"
//   side -> fact; else none. A synthetic-key table or a link table never gets a role (it is
//   structural, not a business fact or dimension).
// - at most one pk per entity: the first shared unique-valued field (PRIMARY_KEY/PERFECT_KEY) in
//   field order. The engine gives those types to any unique-valued field, so several of them would
//   read as a composite key. Other shared unique-valued fields get neither pk nor fk; their
//   relations are unchanged, so they still show in keys mode.
// - link table: not synthetic, >= 2 fields, every field a shared key, related to >= 3 other
//   tables and the "many" (fk) side of at least one relation (a key-only dimension is not one).
// - bounds: tables, fields, keys, key-field entries and the summed key size (key fields x key
//   tables, MAX_KEY_TABLE_FIELD_PAIRS) are capped. Key grouping and relating cost O(tables listed
//   by the key) per key field, so total work is O(that cap) however the table sets differ; the
//   no-qk path is at most MAX_TABLES x MAX_FIELDS_PER_TABLE (250 000) field visits plus one
//   relation per member. MAX_RELATIONS caps the output.
// - data island: shares no key with any other table.
// - ids: the dialect derives entity ids from names; `id:` is written only on a collision, an
//   empty slug or a leading digit. Relation ends refer to the entity by that id.
import { stringify } from "yaml";
import { loadPackGuidance, modelImportWording } from "./authoring-guidance.mjs";

const { dialectKeySpelling, guidance } = await loadPackGuidance();

/**
 * The words served text uses for this import (MCP tool descriptions and errors, locally and
 * hosted), from the pack's `modelImport.*` guidance slots, and the virtual erd starter that runs
 * it (`starter`: no file on disk; a file of that name for another kind stays an ordinary file).
 */
export const MODEL_IMPORT = modelImportWording(guidance);
/** `text` with its first letter upper case. */
export const capitalized = (text) =>
  text.charAt(0).toUpperCase() + text.slice(1);

/** The pack's spelling of an entity's `hints` key (the canonical key without a pack alias). */
const HINTS_KEY = dialectKeySpelling("hints");

export const MAX_TABLES = 500;
export const MAX_FIELDS_PER_TABLE = 500;
export const MAX_KEYS = 5000;
export const MAX_KEY_FIELD_ENTRIES = 50_000;
export const MAX_KEY_TABLE_FIELD_PAIRS = 250_000;
// The dialect's own maxima (definitions.ts: entities 1000, columns 1000 per entity, relations
// 5000): an import that exceeds one could never be saved, so the mapper refuses it first.
export const MAX_RELATIONS = 5000;
export const MAX_NAME_LENGTH = 200;
export const MAX_TEXT_LENGTH = 1000;

/**
 * The only error the mapper means to show a caller. Its messages are positional ("table 3",
 * "key 2") or name a limit: never text taken from the model, which is untrusted.
 */
export class TablesAndKeysImportError extends Error {}

const own = (o, k) =>
  o !== null &&
  typeof o === "object" &&
  Object.prototype.hasOwnProperty.call(o, k)
    ? o[k]
    : undefined;
const isRecord = (v) =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const pick = (o, ...keys) => {
  for (const k of keys) {
    const v = own(o, k);
    if (v !== undefined) return v;
  }
  return undefined;
};

function name(value, what) {
  if (typeof value !== "string" || value.length === 0)
    throw new TablesAndKeysImportError(`${what} must be a non-empty string`);
  if (value.length > MAX_NAME_LENGTH)
    throw new TablesAndKeysImportError(
      `${what} is longer than ${MAX_NAME_LENGTH} characters`,
    );
  return value;
}

const text = (v) =>
  typeof v === "string" && v.trim() ? v.slice(0, MAX_TEXT_LENGTH) : undefined;

const TYPE_TAGS = [
  ["$integer", "integer"],
  ["$numeric", "numeric"],
  ["$timestamp", "timestamp"],
  ["$date", "date"],
  ["$text", "text"],
];
function typeFromTags(tags) {
  if (!Array.isArray(tags)) return undefined;
  const set = new Set(tags.filter((t) => typeof t === "string"));
  return TYPE_TAGS.find(([tag]) => set.has(tag))?.[1];
}

/** Find the table and key lists in the value or one level down. */
function locate(model) {
  const read = (o) => ({
    tables: pick(o, "qtr", "tables"),
    keys: pick(o, "qk", "keys"),
  });
  if (!isRecord(model))
    throw new TablesAndKeysImportError("the data model must be an object");
  let found = read(model);
  let holder = model;
  if (!Array.isArray(found.tables)) {
    for (const k of Object.keys(model)) {
      const inner = own(model, k);
      if (isRecord(inner) && Array.isArray(read(inner).tables)) {
        found = read(inner);
        holder = inner;
        break;
      }
    }
  }
  if (!Array.isArray(found.tables))
    throw new TablesAndKeysImportError(
      "the data model has no table list (qtr)",
    );
  return { ...found, holder, outer: model };
}

// Mirrors the dialect's id derivation (kind-shared.ts slugId); used only to decide when an
// explicit `id:` is needed and to write relation ends by id.
const slug = (s) =>
  s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/, "");

const FLAGS = new Set(["pk", "fk", "nullable", "pii"]);
const PLAIN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const plainName = (s) => PLAIN.test(s) && !FLAGS.has(s);

/**
 * @param {unknown} model a tables-and-keys data model object (the tool contract is object-only)
 * @param {{ appId?: string }} [options]
 * @returns {{ text: string, summary: object }}
 */
export function erdFromTablesAndKeys(model, { appId } = {}) {
  if (appId !== undefined && typeof appId !== "string")
    throw new TablesAndKeysImportError("appId must be a string");
  if (typeof appId === "string" && appId.trim().length > MAX_NAME_LENGTH)
    throw new TablesAndKeysImportError(
      `appId is longer than ${MAX_NAME_LENGTH} characters`,
    );
  const { tables: rawTables, keys: rawKeys, holder, outer } = locate(model);
  if (rawTables.length === 0)
    throw new TablesAndKeysImportError("the data model has no tables");
  if (rawTables.length > MAX_TABLES)
    throw new TablesAndKeysImportError(
      `the data model has more than ${MAX_TABLES} tables`,
    );
  if (rawKeys !== undefined && !Array.isArray(rawKeys))
    throw new TablesAndKeysImportError("the key list (qk) must be an array");
  if (rawKeys && rawKeys.length > MAX_KEYS)
    throw new TablesAndKeysImportError(
      `the data model has more than ${MAX_KEYS} keys`,
    );

  // Tables in input order.
  const tables = [];
  const byName = new Map();
  for (const [i, rt] of rawTables.entries()) {
    if (!isRecord(rt))
      throw new TablesAndKeysImportError(`table ${i + 1} must be an object`);
    const tName = name(own(rt, "qName"), `table ${i + 1} name`);
    if (byName.has(tName))
      throw new TablesAndKeysImportError(
        `table ${i + 1} repeats the name of an earlier table`,
      );
    const rawFields = own(rt, "qFields") ?? [];
    if (!Array.isArray(rawFields))
      throw new TablesAndKeysImportError(
        `table ${i + 1}: qFields must be an array`,
      );
    if (rawFields.length > MAX_FIELDS_PER_TABLE)
      throw new TablesAndKeysImportError(
        `table ${i + 1} has more than ${MAX_FIELDS_PER_TABLE} fields`,
      );
    const fields = new Map();
    for (const [j, rf] of rawFields.entries()) {
      if (!isRecord(rf))
        throw new TablesAndKeysImportError(
          `field ${j + 1} of table ${i + 1} must be an object`,
        );
      const fName = name(
        own(rf, "qName"),
        `field ${j + 1} of table ${i + 1} name`,
      );
      if (fields.has(fName)) continue; // field names are unique per table
      const keyType = own(rf, "qKeyType");
      fields.set(fName, {
        name: fName,
        pkType: keyType === "PRIMARY_KEY" || keyType === "PERFECT_KEY",
        nullable: own(rf, "qHasNull") === true,
        type: typeFromTags(own(rf, "qTags")),
        description: text(own(rf, "qComment")),
      });
    }
    const rows = own(rt, "qNoOfRows");
    const t = {
      name: tName,
      index: tables.length,
      fields,
      rows:
        typeof rows === "number" && Number.isFinite(rows) && rows >= 0
          ? Math.round(rows)
          : undefined,
      description: text(own(rt, "qComment")),
      synthetic: own(rt, "qIsSynthetic") === true || /^\$Syn \d+/.test(tName),
      shared: new Set(),
      pkOf: 0,
      fkOf: 0,
      partners: new Set(),
    };
    byName.set(tName, t);
    tables.push(t);
  }

  // Key groups: one field and the tables (input order) that contain it. Tables are indexed by
  // field once; a (field, table set) pair is deduplicated before any filtering, and the total
  // number of key-field entries is capped, so the cost stays bounded for hostile input.
  const fieldTables = new Map();
  for (const t of tables)
    for (const f of t.fields.keys()) {
      const list = fieldTables.get(f);
      if (list) list.push(t);
      else fieldTables.set(f, [t]);
    }
  const groups = [];
  const seenGroup = new Set();
  const addGroup = (field, tableSetId, names) => {
    const id = `${tableSetId}\u0000${field}`;
    if (seenGroup.has(id)) return;
    seenGroup.add(id);
    // Cost is O(tables the key lists), not O(tables holding the field).
    const members = [];
    for (const n of names) {
      const t = byName.get(n);
      if (t && t.fields.has(field)) members.push(t);
    }
    members.sort((a, b) => a.index - b.index);
    if (members.length >= 2) groups.push({ field, members });
  };
  if (rawKeys === undefined) {
    for (const [f, holders] of fieldTables)
      if (holders.length >= 2) groups.push({ field: f, members: holders });
  } else {
    const tableSets = new Map(); // sorted table names -> { id, names }
    let entries = 0;
    let pairs = 0;
    for (const [i, k] of rawKeys.entries()) {
      if (!isRecord(k))
        throw new TablesAndKeysImportError(`key ${i + 1} must be an object`);
      const kf = own(k, "qKeyFields");
      const kt = own(k, "qTables");
      if (!Array.isArray(kf) || !Array.isArray(kt))
        throw new TablesAndKeysImportError(
          `key ${i + 1} needs qKeyFields and qTables arrays`,
        );
      if (kf.length > MAX_FIELDS_PER_TABLE || kt.length > MAX_TABLES)
        throw new TablesAndKeysImportError(`key ${i + 1} is too large`);
      entries += kf.length;
      if (entries > MAX_KEY_FIELD_ENTRIES)
        throw new TablesAndKeysImportError(
          `the key list has more than ${MAX_KEY_FIELD_ENTRIES} key field entries`,
        );
      pairs += Math.max(1, kf.length) * kt.length;
      if (pairs > MAX_KEY_TABLE_FIELD_PAIRS)
        throw new TablesAndKeysImportError(
          `the key list has more than ${MAX_KEY_TABLE_FIELD_PAIRS} key table-field pairs`,
        );
      const sorted = [
        ...new Set(kt.filter((x) => typeof x === "string")),
      ].sort();
      const setKey = JSON.stringify(sorted);
      let set = tableSets.get(setKey);
      if (!set) {
        set = { id: tableSets.size, names: new Set(sorted) };
        tableSets.set(setKey, set);
      }
      for (const f of kf)
        if (typeof f === "string") addGroup(f, set.id, set.names);
    }
  }

  // Relations (deterministic: key order, then tables).
  const relations = [];
  const seenRel = new Set();
  const relate = (from, to, field, cardinality) => {
    const id = `${from.index}|${to.index}|${field}`;
    if (seenRel.has(id)) return;
    seenRel.add(id);
    if (relations.length >= MAX_RELATIONS)
      throw new TablesAndKeysImportError(
        `the data model has more than ${MAX_RELATIONS} relations`,
      );
    relations.push({ from, to, field, cardinality });
    from.partners.add(to);
    to.partners.add(from);
    if (cardinality === "many-one") {
      to.pkOf++;
      from.fkOf++;
    }
  };
  for (const { field, members } of groups) {
    for (const t of members) t.shared.add(field);
    const pks = members.filter((t) => t.fields.get(field).pkType);
    if (pks.length === 0) {
      for (const t of members.slice(1))
        relate(t, members[0], field, "many-many");
    } else {
      const [pk, ...otherPks] = pks;
      for (const t of members) {
        if (t === pk) continue;
        relate(t, pk, field, otherPks.includes(t) ? "one-one" : "many-one");
      }
    }
  }

  for (const t of tables)
    t.pkField = [...t.fields.values()].find(
      (f) => f.pkType && t.shared.has(f.name),
    )?.name;

  // Entity ids (see header).
  const taken = new Set();
  for (const t of tables) {
    const s = slug(t.name);
    let base = s || "entity";
    if (/^[0-9]/.test(base)) base = `entity-${base}`;
    let id = base;
    for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
    taken.add(id);
    t.id = id;
    t.idWritten = id !== s;
  }

  const summary = {
    entities: tables.length,
    relations: relations.length,
    syntheticKeys: 0,
    linkTables: 0,
    dataIslands: 0,
    facts: 0,
    dimensions: 0,
  };

  const entities = tables.map((t) => {
    const hints = {};
    const linkTable =
      !t.synthetic &&
      t.fields.size >= 2 &&
      t.fkOf > 0 &&
      [...t.fields.keys()].every((f) => t.shared.has(f)) &&
      t.partners.size >= 3;
    // Structural tables (synthetic key, link table) never get a business role.
    let role;
    if (t.synthetic || linkTable) role = undefined;
    else if (t.pkOf > 0) role = "dimension";
    else if (t.fkOf > 0) role = "fact";
    if (role) {
      hints.role = role;
      summary[role === "fact" ? "facts" : "dimensions"]++;
    }
    if (t.synthetic) {
      hints["synthetic-key"] = true;
      summary.syntheticKeys++;
    }
    if (linkTable) {
      hints["link-table"] = true;
      summary.linkTables++;
    }
    if (t.partners.size === 0) {
      hints["data-island"] = true;
      summary.dataIslands++;
    }

    const columns = [...t.fields.values()].map((f) => {
      const isShared = t.shared.has(f.name);
      const pk = f.name === t.pkField;
      const fk = isShared && !f.pkType;
      if (plainName(f.name) && !f.description) {
        return [
          f.name,
          f.type,
          pk && "pk",
          fk && "fk",
          f.nullable && "nullable",
        ]
          .filter(Boolean)
          .join(" ");
      }
      const c = { name: f.name };
      if (f.type) c.type = f.type;
      if (pk) c.pk = true;
      if (fk) c.fk = true;
      if (f.nullable) c.nullable = true;
      if (f.description) c.description = f.description;
      return c;
    });

    const e = { name: t.name };
    if (t.idWritten) e.id = t.id;
    if (t.description) e.description = t.description;
    if (t.rows !== undefined) e.rows = t.rows;
    if (Object.keys(hints).length) e[HINTS_KEY] = hints;
    e.columns = columns;
    return e;
  });

  // The dialect reads a sugar end by the longest entity id or name before a "." (normalize-erd.ts
  // readEnd), names included, so `<id>.<field>` is written only when that rule gives back this
  // entity and this column; otherwise the map form names both.
  const entityKeys = new Set(tables.flatMap((t) => [t.id, t.name]));
  // A plain field name and a slug id hold no ".", so the end has exactly one and the dialect
  // cuts there unless the whole end is itself an entity id or name.
  const sugarEnd = (t, field) => !entityKeys.has(`${t.id}.${field}`);
  const rels = relations.map((r) => {
    if (
      plainName(r.field) &&
      sugarEnd(r.from, r.field) &&
      sugarEnd(r.to, r.field)
    )
      return {
        [`${r.from.id}.${r.field} -> ${r.to.id}.${r.field}`]: r.cardinality,
      };
    return {
      from: { entity: r.from.id, column: r.field },
      to: { entity: r.to.id, column: r.field },
      cardinality: r.cardinality,
    };
  });

  const appName = pick(holder, "appName") ?? pick(outer, "appName");
  const title =
    typeof appName === "string" && appName.trim()
      ? appName.trim().slice(0, MAX_NAME_LENGTH)
      : guidance("modelImport.title", "Data model");
  // A blank appId argument counts as absent: the model's own is used.
  const rawId =
    (appId?.trim() ? appId : undefined) ??
    pick(holder, "appId") ??
    pick(outer, "appId");
  const id =
    typeof rawId === "string" &&
    rawId.trim() &&
    rawId.trim().length <= MAX_NAME_LENGTH
      ? rawId.trim()
      : undefined;
  const doc = {
    diagram: "2",
    kind: "erd",
    title,
    description: id
      ? guidance(
          "modelImport.descriptionWithId",
          "Imported from the data model of app {id}.",
          { id },
        )
      : guidance("modelImport.description", "Imported from an app data model."),
    entities,
    relations: rels,
  };
  return { text: stringify(doc, { lineWidth: 0 }), summary };
}
