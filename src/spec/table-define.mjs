import { isMap, isSeq, parseDocument } from "yaml";
import { readFormula, showFormula } from "./formula/labels.mjs";
import { serialToIso } from "./formula/values.mjs";
import {
  evaluateTableFormulas,
  formulaReads,
  HIDDEN_SOURCE,
  tableFormulaChecks,
  tableFormulaKinds,
  tableFormulaPlan,
} from "./table-formula.mjs";
import { parse } from "./formula/parse.mjs";
import { loadTable } from "./table-source.mjs";

/**
 * DG-583 (assistant parity): a table definition's column change as the MCP
 * `table` facade's verb `define` makes it. Pure: the YAML text in, the
 * changed text out, through the YAML document model, so comments, the order
 * of untouched columns and every untouched line stay as they were. Formulas
 * are written with labels (`{Day rate} * 2`) and stored with keys
 * (`{day_rate} * 2`), DG-596's label reader. The save itself, its rights,
 * revision and conflict check are the content services', as diagram_write's.
 * DG-585 adds removing and hiding a column, "Only for us" (`internal`) and
 * the views (add, set, remove; grid or board). Colour rules are DG-586's.
 * DG-585 moved it here from server/managed/ (which re-exports it), so the
 * table page's column card and views make the same change by the same rules.
 */

/** The fields a column operation may set (key and type are a column's identity). */
export const DEFINE_FIELDS = Object.freeze([
  "label",
  "type",
  "unit",
  "options",
  "about",
  "formula",
  "internal",
]);
/** Fields setColumn may clear with null (internal: false clears it too). */
const CLEARABLE = new Set(["label", "unit", "options", "about", "internal"]);
/** DG-585: the fields a view operation may set (id is a view's identity). */
export const VIEW_FIELDS = Object.freeze([
  "name",
  "kind",
  "filters",
  "sort",
  "group",
  "hidden",
]);
/** DG-585: a view's look, which changes what everyone sees (forEveryone). */
export const VIEW_LOOK = Object.freeze(["filters", "sort", "group", "hidden"]);
/** Operations one define call takes. */
export const DEFINE_OPERATIONS_MAX = 20;
/** DG-585: the operations of define, columns then views. */
export const DEFINE_OPS = Object.freeze([
  "addColumn",
  "setColumn",
  "removeColumn",
  "hideColumn",
  "addView",
  "setView",
  "removeView",
]);
/** The formula diagnostics' codes (DG-596) a save names under the column's key. */
const FORMULA_CODES = new Set([
  "bad-formula",
  "unknown-function",
  "not-available",
  "unknown-column",
  "order-function",
  "circle",
  "wrong-arguments",
]);

/** A refused operation: `{index, reason}`, said in plain words. */
export class DefineError extends Error {
  constructor(index, reason) {
    super(`changes[${index}]: ${reason}`);
    this.name = "DefineError";
    this.index = index;
  }
}

const plain = (value) =>
  value && typeof value === "object"
    ? JSON.parse(JSON.stringify(value))
    : value;

/** The `{key}` names a formula reads, or none when it does not parse. */
function readsOf(formula) {
  if (typeof formula !== "string") return [];
  try {
    const { ast } = parse(formula);
    return ast ? formulaReads(ast) : [];
  } catch {
    return [];
  }
}

/**
 * DG-585: what stops working when the column `key` goes or changes its type,
 * as the column card lists it ("This uses it and stops working"): each
 * formula column reading it, each view filtering, sorting or grouping by it,
 * and each colour rule on it. A view that only hides it is not listed.
 * `{column, what: "column"|"view"|"colour", id, name, how}`.
 */
export function usesOf(doc, key) {
  const out = [];
  const js = doc.toJS() ?? {};
  for (const c of Array.isArray(js.columns) ? js.columns : [])
    if (
      c?.key !== key &&
      c?.type === "formula" &&
      readsOf(c.formula).includes(key)
    )
      out.push({
        column: key,
        what: "column",
        id: c.key,
        name: c.label ?? c.key,
        how: "reads it",
      });
  for (const v of Array.isArray(js.views) ? js.views : []) {
    const at = { column: key, what: "view", id: v?.id, name: v?.name ?? v?.id };
    if ((v?.filters ?? []).some((f) => f?.key === key))
      out.push({ ...at, how: "filters by it" });
    if (v?.sort?.key === key) out.push({ ...at, how: "sorts by it" });
    if (v?.group === key) out.push({ ...at, how: "groups by it" });
  }
  (Array.isArray(js.colours) ? js.colours : []).forEach((r, i) => {
    if (r?.key === key)
      out.push({
        column: key,
        what: "colour",
        id: i,
        name: `Colour rule ${i + 1}`,
        how: "colours by it",
      });
  });
  return out;
}

/**
 * DG-585: drops the column `key` from every view and colour rule, so the
 * definition stays loadable where it can: a view's hidden entry, filter,
 * sort and a grid's group by it, and a colour rule on it. A board keeps its
 * group (a board must group by a column: `board-needs-choice` until the same
 * call changes or removes the board), and a formula column reading it keeps
 * its formula (`unknown-column`); both are in the column's `stops`.
 */
function dropMentions(doc, key) {
  const views = doc.get("views", true);
  for (const view of isSeq(views) ? views.items : []) {
    if (!isMap(view)) continue;
    for (const field of ["hidden", "filters"]) {
      const list = view.get(field, true);
      if (!isSeq(list)) continue;
      list.items = list.items.filter((item) =>
        field === "hidden"
          ? (item?.value ?? item) !== key
          : !(isMap(item) && item.get("key") === key),
      );
      if (!list.items.length) view.delete(field);
    }
    const sort = view.get("sort", true);
    if (isMap(sort) && sort.get("key") === key) view.delete("sort");
    if (view.get("group") === key && view.get("kind") !== "board")
      view.delete("group");
  }
  const colours = doc.get("colours", true);
  if (isSeq(colours)) {
    colours.items = colours.items.filter(
      (item) => !(isMap(item) && item.get("key") === key),
    );
    if (!colours.items.length) doc.delete("colours");
  }
}

/** A new item in `seq`, in the flow style of the items already there. */
function pushItem(doc, seq, value) {
  const node = doc.createNode(value);
  const last = seq.items.filter((item) => isMap(item)).at(-1);
  if (last?.flow) node.flow = true;
  seq.items.push(node);
}

/** `value`'s fields named in `fields` that are given (not undefined or null). */
const given = (value, fields) =>
  Object.fromEntries(
    fields
      .filter((field) => value[field] !== undefined && value[field] !== null)
      .map((field) => [field, plain(value[field])]),
  );

/**
 * `operations` applied to the table text `yaml`: `{yaml, columns, views,
 * changed, changedViews, stops}`: `changed` the keys of the columns added,
 * set, removed or hidden, each once; `changedViews` the ids of the views
 * added, set or removed; `stops` (DG-585) what stops working for each column
 * removed or given another type (`usesOf`, at the moment of its operation).
 * A formula is read from labels to keys against the columns as they are
 * after the change. A setColumn giving a type other than formula drops the
 * column's formula (a formula column turned back into a plain one). A key
 * removed in this call is never added again in it (a key never comes back;
 * the save refuses one removed by an earlier save, table-keys.mjs). Throws
 * DefineError naming the operation it cannot apply (for a column's final
 * state, the last operation that touched it).
 */
export function defineTable(yaml, operations) {
  const doc = parseDocument(String(yaml ?? ""), { maxAliasCount: 0 });
  if (doc.errors.length)
    throw new DefineError(0, "the table text does not load.");
  const seq = doc.get("columns", true);
  if (!isSeq(seq)) throw new DefineError(0, "the table has no columns list.");
  const items = () => seq.items.filter((item) => isMap(item));
  const find = (key) => items().find((item) => item.get("key") === key);
  const viewSeq = () => doc.get("views", true);
  const findView = (id) => {
    const views = viewSeq();
    return isSeq(views)
      ? views.items.find((item) => isMap(item) && item.get("id") === id)
      : undefined;
  };
  // Each added or set key with the last operation that touched it.
  const touched = new Map();
  const changed = new Set();
  const changedViews = new Set();
  const removed = new Set();
  const stops = [];
  operations.forEach((operation, index) => {
    switch (operation.op) {
      case "addColumn": {
        const column = operation.column ?? {};
        if (removed.has(column.key))
          throw new DefineError(
            index,
            `the key ${column.key} belongs to the column this call removes; a key never comes back. Give the new column another key.`,
          );
        if (find(column.key))
          throw new DefineError(
            index,
            `a column ${column.key} exists; use setColumn.`,
          );
        const value = given(column, ["key", ...DEFINE_FIELDS]);
        if (value.internal === false) delete value.internal;
        pushItem(doc, seq, value);
        touched.set(column.key, index);
        changed.add(column.key);
        return;
      }
      case "setColumn": {
        const item = find(operation.key);
        if (!item)
          throw new DefineError(
            index,
            `the table has no column ${operation.key}.`,
          );
        const set = operation.set ?? {};
        if (Object.hasOwn(set, "type") && set.type !== item.get("type"))
          stops.push(...usesOf(doc, operation.key));
        for (const field of DEFINE_FIELDS) {
          if (!Object.hasOwn(set, field)) continue;
          const value = set[field];
          if (value === null || (field === "internal" && value === false)) {
            if (!CLEARABLE.has(field))
              throw new DefineError(index, `${field} cannot be cleared.`);
            item.delete(field);
          } else item.set(field, doc.createNode(plain(value)));
        }
        // A type other than formula, with no formula given, drops the old one.
        if (
          Object.hasOwn(set, "type") &&
          set.type !== "formula" &&
          !Object.hasOwn(set, "formula")
        )
          item.delete("formula");
        touched.set(operation.key, index);
        changed.add(operation.key);
        return;
      }
      case "removeColumn": {
        const item = find(operation.key);
        if (!item)
          throw new DefineError(
            index,
            `the table has no column ${operation.key}.`,
          );
        stops.push(...usesOf(doc, operation.key));
        seq.items = seq.items.filter((each) => each !== item);
        dropMentions(doc, operation.key);
        touched.delete(operation.key);
        removed.add(operation.key);
        changed.add(operation.key);
        return;
      }
      case "hideColumn": {
        if (!find(operation.key))
          throw new DefineError(
            index,
            `the table has no column ${operation.key}.`,
          );
        const view = findView(operation.id);
        if (!view)
          throw new DefineError(
            index,
            `the table has no view ${operation.id}.`,
          );
        const hidden = view.get("hidden", true);
        if (isSeq(hidden)) {
          if (!hidden.items.some((h) => (h?.value ?? h) === operation.key))
            hidden.items.push(doc.createNode(operation.key));
        } else {
          const node = doc.createNode([operation.key]);
          if (view.flow) node.flow = true;
          view.set("hidden", node);
        }
        changed.add(operation.key);
        changedViews.add(operation.id);
        return;
      }
      case "addView": {
        const view = operation.view ?? {};
        if (findView(view.id))
          throw new DefineError(
            index,
            `a view ${view.id} exists; use setView.`,
          );
        const views = viewSeq();
        if (!isSeq(views))
          throw new DefineError(index, "the table has no views list.");
        pushItem(doc, views, given(view, ["id", ...VIEW_FIELDS]));
        changedViews.add(view.id);
        return;
      }
      case "setView": {
        const view = findView(operation.id);
        if (!view)
          throw new DefineError(
            index,
            `the table has no view ${operation.id}.`,
          );
        const set = operation.set ?? {};
        for (const field of VIEW_FIELDS) {
          if (!Object.hasOwn(set, field)) continue;
          if (set[field] === null) {
            if (!VIEW_LOOK.includes(field))
              throw new DefineError(index, `${field} cannot be cleared.`);
            view.delete(field);
          } else view.set(field, doc.createNode(plain(set[field])));
        }
        changedViews.add(operation.id);
        return;
      }
      case "removeView": {
        const view = findView(operation.id);
        if (!view)
          throw new DefineError(
            index,
            `the table has no view ${operation.id}.`,
          );
        const views = viewSeq();
        views.items = views.items.filter((each) => each !== view);
        changedViews.add(operation.id);
        return;
      }
      default:
        throw new DefineError(index, `unknown operation ${operation.op}.`);
    }
  });
  // A formula as written with labels, stored with keys (every column's label as it is now).
  const names = items().map((item) => ({
    key: item.get("key"),
    ...(typeof item.get("label") === "string"
      ? { label: item.get("label") }
      : {}),
  }));
  for (const key of touched.keys()) {
    const item = find(key);
    const formula = item?.get("formula");
    if (item.get("type") === "formula" && typeof formula !== "string")
      throw new DefineError(
        touched.get(key),
        `${key} is a formula column and needs a formula.`,
      );
    if (formula !== undefined && item.get("type") !== "formula")
      throw new DefineError(
        touched.get(key),
        `only a column of type formula takes a formula (${key} is ${item.get("type")}).`,
      );
    if (typeof formula === "string")
      item.set("formula", readFormula(formula, names));
  }
  const indentSeq = !/^columns:[ \t]*\r?\n-/m.test(String(yaml));
  const text = doc.toString({ lineWidth: 0, indentSeq });
  const js = doc.toJS() ?? {};
  return {
    yaml: text,
    columns: js.columns,
    views: Array.isArray(js.views) ? js.views : [],
    changed: [...changed],
    changedViews: [...changedViews],
    stops,
  };
}

/** DG-583's name for `defineTable` (columns only then). */
export const defineColumns = defineTable;

/**
 * The problems of the changed table: every formula column's (DG-596's codes,
 * place and fix, positions in the stored `formula`) and the table format's
 * other refusals (loadTable), each `{column?, code, message, ...}`.
 */
export function defineDiagnostics(yaml, columns) {
  const checks = tableFormulaChecks(columns);
  const names = columns.map((c) => ({ key: c.key, label: c.label }));
  const out = [];
  for (const column of columns) {
    if (column?.type !== "formula") continue;
    for (const d of checks[column.key] ?? [])
      out.push({
        column: column.key,
        code: d.code,
        message: d.message,
        from: d.from,
        to: d.to,
        severity: d.severity ?? "error",
        formula: column.formula,
        shown: showFormula(column.formula, names),
        ...(d.fix ? { fix: d.fix } : {}),
      });
  }
  const formulaKeys = new Set(
    columns.filter((c) => c?.type === "formula").map((c) => c.key),
  );
  for (const d of loadTable(yaml).diagnostics ?? []) {
    if (formulaKeys.has(d.subject) && FORMULA_CODES.has(d.code)) continue;
    out.push({
      ...(d.subject ? { column: d.subject } : {}),
      code: d.code,
      message: d.message,
      severity: "error",
      ...(d.path ? { path: d.path } : {}),
    });
  }
  return out;
}

/** Each formula column as people read it: key, the stored formula, its labels form, its kind. */
export function formulaColumns(columns) {
  const list = Array.isArray(columns) ? columns : [];
  const names = list.map((c) => ({ key: c.key, label: c.label }));
  const kinds = tableFormulaKinds(list);
  return Object.fromEntries(
    list
      .filter((c) => c?.type === "formula" && typeof c.formula === "string")
      .map((c) => [
        c.key,
        {
          formula: showFormula(c.formula, names),
          kind: kinds[c.key] ?? "text",
        },
      ]),
  );
}

/**
 * The changed formula columns' values for one row read through the row
 * services (its `cells`, and `hidden`, the page's hiddenColumns): a formula
 * reading a column this person may not open answers hidden-source and is
 * never worked out; one reading the whole table (ALLROWS) answers a note,
 * since one row cannot show it. Never throws.
 */
export function sampleValues({ columns, keys, row, hidden = [], today }) {
  const byKey = new Map(columns.map((c) => [c.key, c]));
  const closed = new Set(hidden);
  // Columns a define cannot work out for one row: links, lookups and rollups (DG-586).
  for (const c of columns)
    if (
      ![
        "formula",
        "text",
        "number",
        "date",
        "check",
        "choice",
        "person",
      ].includes(c.type)
    )
      closed.add(c.key);
  const plan = tableFormulaPlan(columns);
  const kinds = tableFormulaKinds(columns);
  const touches = (key, seen = new Set()) => {
    if (seen.has(key)) return false;
    seen.add(key);
    const column = byKey.get(key);
    if (column?.type !== "formula") return closed.has(key);
    if (closed.has(key)) return true;
    let ast;
    try {
      ast = parse(column.formula).ast;
    } catch {
      return false;
    }
    return ast ? formulaReads(ast).some((read) => touches(read, seen)) : false;
  };
  const wanted = keys.filter((key) => byKey.get(key)?.type === "formula");
  const [worked = {}] = evaluateTableFormulas({
    columns,
    rows: [{ cells: row?.cells ?? {} }],
    hidden: closed,
    only: wanted,
    today,
  });
  return Object.fromEntries(
    wanted.map((key) => {
      if (touches(key)) return [key, { ...HIDDEN_SOURCE }];
      if (plan.wholeTable.has(key))
        return [
          key,
          {
            note: "Reads the whole table (ALLROWS); one row cannot show it. Save, then read.",
          },
        ];
      const value = worked[key];
      if (value === undefined) return [key, null];
      if (kinds[key] === "date" && typeof value === "number")
        return [key, serialToIso(value) || value];
      return [key, value];
    }),
  );
}
