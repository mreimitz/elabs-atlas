import { isMap, isNode, isSeq, parseDocument } from "yaml";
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
import {
  columnUses,
  dropColumnMentions,
  loadTable,
  totalChoices,
} from "./table-source.mjs";
import { ROW_RIGHTS } from "./table-schema.mjs";

/**
 * DG-583 (assistant parity): a table definition's column change as the MCP
 * `table` facade's verb `define` makes it. Pure: the YAML text in, the
 * changed text out, through the YAML document model, so comments, the order
 * of untouched columns and every untouched line stay as they were. Formulas
 * are written with labels (`{Day rate} * 2`) and stored with keys
 * (`{day_rate} * 2`), DG-596's label reader. The save itself, its rights,
 * revision and conflict check are the content services', as diagram_write's.
 * DG-585 adds removing and hiding a column, "Only for us" (`internal`) and
 * the views (add, set, remove; grid or board). DG-586 adds the colour rules (setColours).
 * DG-585 moved it here from server/managed/ (which re-exports it), so the
 * table page's column card and views make the same change by the same rules.
 * DG-585 ("Save for everyone" of the layout, design A) adds a column's
 * `width` and `moveColumn`: the column order is the order of the columns
 * list, and the width the column's own, so the table's text holds both.
 */

/**
 * A new value node that takes the place of `old` keeps what the author wrote
 * around the value: its comments and, for a list or map, its flow form
 * (`[Open, Blocked] # kept` stays one line with its comment).
 */
function replacing(old, node) {
  if (!isNode(old) || !isNode(node)) return node;
  if (old.commentBefore) node.commentBefore = old.commentBefore;
  if (old.comment) node.comment = old.comment;
  if ((isSeq(old) || isMap(old)) && (isSeq(node) || isMap(node)) && old.flow)
    node.flow = true;
  return node;
}

/** The fields a column operation may set (key and type are a column's identity). */
export const DEFINE_FIELDS = Object.freeze([
  "label",
  "type",
  "unit",
  "options",
  "about",
  "formula",
  "internal",
  "total",
  "width",
  // DG-586: a link, a lookup ("Show from") and a rollup ("Add up").
  "table",
  "many",
  "via",
  "column",
  "link",
  "agg",
  "where",
]);
/** DG-586: the fields only these types take; a change of type drops the others. */
const TYPE_FIELDS = Object.freeze({
  link: ["table", "many"],
  lookup: ["via", "column"],
  rollup: ["table", "link", "column", "agg", "where"],
});
const LINKED_FIELDS = Object.freeze([
  ...new Set(Object.values(TYPE_FIELDS).flat()),
]);
/** Fields setColumn may clear with null (internal: false clears it too). */
const CLEARABLE = new Set([
  "label",
  "unit",
  "options",
  "about",
  "internal",
  "total",
  "width",
  "many",
  // A rollup that counts reads no column.
  "column",
  "where",
]);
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
  "moveColumn",
  "hideColumn",
  "addView",
  "setView",
  "removeView",
  "renameOption",
  "setColours",
  "setRights",
]);
/** DG-585: the longest word a choice option may be renamed to (a label's bound). */
export const OPTION_CHARS = 200;
/** DG-586: the fields of a colour rule, in the order they are written. */
const COLOUR_FIELDS = Object.freeze(["key", "op", "value", "tone", "scope"]);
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

/**
 * DG-585: what stops working when the column `key` goes or changes its type
 * (`columnUses` in src/spec/table-source.mjs, which the column card reads
 * too), on the table text as `doc` holds it now.
 */
export function usesOf(doc, key) {
  return columnUses(doc.toJS() ?? {}, key);
}

/**
 * A new item in `seq`, in the flow style of the items already there: last,
 * or right after the item `after` when one is given (DG-585).
 */
function pushItem(doc, seq, value, after) {
  const node = doc.createNode(value);
  const last = seq.items.filter((item) => isMap(item)).at(-1);
  if (last?.flow) node.flow = true;
  const at = after ? seq.items.indexOf(after) : -1;
  if (at < 0) seq.items.push(node);
  else seq.items.splice(at + 1, 0, node);
}

/** `value`'s fields named in `fields` that are given (not undefined or null). */
const given = (value, fields) =>
  Object.fromEntries(
    fields
      .filter((field) => value[field] !== undefined && value[field] !== null)
      .map((field) => [field, plain(value[field])]),
  );

/**
 * `operations` applied to the table text `yaml` (an addColumn goes last, or
 * right after the column its `after` names; a moveColumn goes right after
 * its `after`, or first for null): `{yaml, columns, views, changed,
 * changedViews, stops}`: `changed` the keys of the columns added, set,
 * moved, removed or hidden, each once; `changedViews` the ids of the views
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
  const before = JSON.stringify(doc.toJS() ?? {});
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
  const renamed = [];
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
        // DG-585: `after` places the column right after another (the card's "Add column after").
        const after = operation.after ?? null;
        if (after !== null && removed.has(after))
          throw new DefineError(
            index,
            `the column ${after} goes in this call, so nothing can be added after it.`,
          );
        const anchor = after === null ? undefined : find(after);
        if (after !== null && !anchor)
          throw new DefineError(
            index,
            `the table has no column ${after} to add after.`,
          );
        const value = given(column, ["key", ...DEFINE_FIELDS]);
        if (value.internal === false) delete value.internal;
        if (value.many === false) delete value.many;
        pushItem(doc, seq, value, anchor);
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
          if (
            value === null ||
            (["internal", "many"].includes(field) && value === false)
          ) {
            if (!CLEARABLE.has(field))
              throw new DefineError(index, `${field} cannot be cleared.`);
            item.delete(field);
          } else
            item.set(
              field,
              replacing(item.get(field, true), doc.createNode(plain(value))),
            );
        }
        // A type other than formula, with no formula given, drops the old one.
        if (
          Object.hasOwn(set, "type") &&
          set.type !== "formula" &&
          !Object.hasOwn(set, "formula")
        )
          item.delete("formula");
        // DG-585: a type that takes no total, with no total given, drops the old one.
        if (
          Object.hasOwn(set, "type") &&
          !totalChoices(set.type).length &&
          !Object.hasOwn(set, "total")
        )
          item.delete("total");
        // DG-586: what only another type takes goes with that type.
        if (Object.hasOwn(set, "type"))
          for (const field of LINKED_FIELDS)
            if (
              !(TYPE_FIELDS[set.type] ?? []).includes(field) &&
              !Object.hasOwn(set, field)
            )
              item.delete(field);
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
        dropColumnMentions(doc, operation.key);
        touched.delete(operation.key);
        removed.add(operation.key);
        changed.add(operation.key);
        return;
      }
      case "moveColumn": {
        // DG-585: the column goes right after `after` (null: first); the
        // list's order is the table's column order.
        const item = find(operation.key);
        if (!item)
          throw new DefineError(
            index,
            `the table has no column ${operation.key}.`,
          );
        const after = operation.after ?? null;
        if (after === operation.key)
          throw new DefineError(
            index,
            `a column cannot go after itself (${after}).`,
          );
        const anchor = after === null ? undefined : find(after);
        if (after !== null && !anchor)
          throw new DefineError(
            index,
            `the table has no column ${after} to move after.`,
          );
        const rest = seq.items.filter((each) => each !== item);
        const at = anchor ? rest.indexOf(anchor) + 1 : 0;
        rest.splice(at, 0, item);
        seq.items = rest;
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
          } else
            view.set(
              field,
              replacing(
                view.get(field, true),
                doc.createNode(plain(set[field])),
              ),
            );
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
      case "renameOption": {
        // DG-585 (lead call 2026-12-20): one option of a choice column with
        // its own options gets another word, and the views' filters and the
        // colour rules naming the old word on that column follow, in this
        // revision. The rows follow in the save's own transaction (the save
        // input's `renameOptions`, content-services.mjs). Options compare as
        // the row store compares them: exactly (table-rows.mjs `cellValue`).
        const reason = renameRefusal(find(operation.key), operation);
        if (reason) throw new DefineError(index, reason);
        const options = find(operation.key).get("options", true);
        options.set(
          options.items.findIndex((o) => (o?.value ?? o) === operation.from),
          operation.to,
        );
        changed.add(operation.key);
        for (const id of rewriteMentions(doc, operation).views)
          changedViews.add(id);
        renamed.push({
          key: operation.key,
          from: operation.from,
          to: operation.to,
        });
        return;
      }
      case "setColours": {
        // DG-586: the whole list, in order (the first rule that holds decides). A rule that
        // stays keeps its place in the text with its comments; no rules take the key away.
        writeColours(doc, operation.colours ?? []);
        return;
      }
      case "setRights": {
        // DG-588: who may change the rows; "only their own rows" stays as it is.
        writeRights(doc, operation, index);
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
  const js = doc.toJS() ?? {};
  // Operations that leave the table as it was give the text back as it was:
  // the serializer re-spaces untouched lines (`[Open, Done]` comes out as
  // `[ Open, Done ]`), and a save of an unchanged look must save nothing.
  const text =
    JSON.stringify(js) === before
      ? String(yaml)
      : doc.toString({ lineWidth: 0, indentSeq });
  return {
    yaml: text,
    columns: js.columns,
    views: Array.isArray(js.views) ? js.views : [],
    colours: Array.isArray(js.colours) ? js.colours : [],
    changed: [...changed],
    changedViews: [...changedViews],
    stops,
    renamed,
  };
}

/**
 * DG-588: `rows.change` becomes the operation's `rows`, and `rows.people` the
 * people it names (only for "chosen", where one at least is needed).
 */
function writeRights(doc, { rows: change, people }, index) {
  if (!ROW_RIGHTS.includes(change))
    throw new DefineError(index, `rows takes ${ROW_RIGHTS.join(", ")}.`);
  const named = [...new Set(people ?? [])];
  if (change === "chosen" && named.length === 0)
    throw new DefineError(
      index,
      "chosen needs the people who may change rows.",
    );
  if (change !== "chosen" && named.length > 0)
    throw new DefineError(index, "people goes with rows: chosen only.");
  const held = doc.get("rows", true);
  const map = isMap(held) ? held : doc.createNode({});
  const was = map.toJSON() ?? {};
  if (was.change !== change)
    map.set(
      "change",
      replacing(map.get("change", true), doc.createNode(change)),
    );
  if (change !== "chosen") map.delete("people");
  else if (JSON.stringify(was.people) !== JSON.stringify(named))
    map.set(
      "people",
      replacing(map.get("people", true), doc.createNode(named)),
    );
  if (!isMap(held)) doc.set("rows", map);
}

/**
 * DG-586: the table's colour rules become `rules`. A rule equal to one already there is that
 * one, comments and all; one that takes a changed rule's place is written into it.
 */
function writeColours(doc, rules) {
  const seq = doc.get("colours", true);
  const old = isSeq(seq) ? seq.items.filter((item) => isMap(item)) : [];
  if (rules.length === 0) {
    doc.delete("colours");
    return;
  }
  const next = rules.map((rule) => given(rule, COLOUR_FIELDS));
  const same = (item, rule) =>
    COLOUR_FIELDS.every((field) => item.get(field) === rule[field]);
  const free = new Set(old);
  const kept = next.map((rule) => {
    const item = [...free].find((each) => same(each, rule)) ?? null;
    if (item) free.delete(item);
    return item;
  });
  const nodes = next.map((rule, i) => {
    if (kept[i]) return kept[i];
    const item = old[i];
    if (!item || !free.delete(item)) {
      const node = doc.createNode(rule);
      if (old.at(-1)?.flow) node.flow = true;
      return node;
    }
    for (const field of COLOUR_FIELDS)
      if (rule[field] === undefined) item.delete(field);
      else if (item.get(field) !== rule[field])
        item.set(
          field,
          replacing(item.get(field, true), doc.createNode(rule[field])),
        );
    return item;
  });
  if (isSeq(seq)) seq.items = nodes;
  else {
    const made = doc.createNode([]);
    made.items = nodes;
    doc.set("colours", made);
  }
}

/**
 * DG-585: why the option `from` of column `item` cannot become `to`, in
 * words, or null. `item` is the column's map node (undefined: no column).
 */
function renameRefusal(item, { key, from, to }) {
  if (!item) return `the table has no column ${key}.`;
  if (item.get("type") !== "choice")
    return `${key} is not a choice column (it is ${item.get("type")}); only a choice has options to rename.`;
  if (item.get("list") !== undefined)
    return `${key} uses the shared list ${item.get("list")}; rename the option where the list is kept, in the workbook.`;
  const options = item.get("options", true);
  const words = isSeq(options)
    ? options.items.map((o) => (o && typeof o === "object" ? o.value : o))
    : [];
  if (typeof from !== "string" || !words.includes(from))
    return `${key} has no option ${JSON.stringify(from)}; its options are ${words.map((w) => JSON.stringify(w)).join(", ")}.`;
  if (typeof to !== "string" || to.trim() === "")
    return `the new word for ${JSON.stringify(from)} is empty.`;
  if (to !== to.trim())
    return `the new word ${JSON.stringify(to)} starts or ends with a space.`;
  if ([...to].length > OPTION_CHARS)
    return `the new word is longer than ${OPTION_CHARS} characters.`;
  if (words.includes(to))
    return `${key} already has the option ${JSON.stringify(to)}; renaming onto it would merge two options. Remove one with setColumn instead.`;
  return null;
}

/**
 * DG-585: the views' filters and the colour rules on `key` whose value is
 * exactly `from` now say `to`. A filter holding only part of the word (a
 * `has` on a few letters) is left as it was: it still finds what its letters
 * find. Answers `{ views, any }`: the ids of the views changed, and whether
 * anything was.
 */
export function rewriteMentions(doc, { key, from, to }) {
  const changed = [];
  const rewrite = (rules) => {
    let any = false;
    if (!isSeq(rules)) return any;
    for (const rule of rules.items)
      if (
        isMap(rule) &&
        rule.get("key") === key &&
        rule.get("value") === from
      ) {
        rule.set("value", to);
        any = true;
      }
    return any;
  };
  const views = doc.get("views", true);
  if (isSeq(views))
    for (const view of views.items)
      if (isMap(view) && rewrite(view.get("filters", true)))
        changed.push(view.get("id"));
  const colours = rewrite(doc.get("colours", true));
  return { views: changed, any: colours || changed.length > 0 };
}

/**
 * DG-585: why the save of `nextYaml` over `headYaml` cannot carry the
 * renames `renames` ([{key, from, to}], in order) into the rows, or null.
 * Each rename must fit the head as the earlier ones left it (renameRefusal),
 * and the saved text must hold each renamed option's final word on its
 * column: the rows are rewritten to the words the definition holds, never to
 * a word it does not. The content services ask it before a save whose input
 * names `renameOptions`.
 */
export function renamesFit(headYaml, nextYaml, renames) {
  if (!Array.isArray(renames) || renames.length === 0)
    return "no option is renamed.";
  const doc = parseDocument(String(headYaml ?? ""), { maxAliasCount: 0 });
  const seq = doc.get("columns", true);
  if (doc.errors.length || !isSeq(seq)) return "the table text does not load.";
  const find = (key) =>
    seq.items.find((item) => isMap(item) && item.get("key") === key);
  for (const rename of renames) {
    const reason = renameRefusal(find(rename.key), rename);
    if (reason) return reason;
    const options = find(rename.key).get("options", true);
    options.set(
      options.items.findIndex((o) => (o?.value ?? o) === rename.from),
      rename.to,
    );
  }
  const next = loadTable(String(nextYaml ?? ""));
  const columns =
    next?.kind === "table" && next.source ? next.source.columns : null;
  if (!columns) return "the saved table text does not load.";
  // Each rename's final word: a later rename of the same column may carry it on.
  for (const [index, rename] of renames.entries()) {
    let word = rename.to;
    for (const later of renames.slice(index + 1))
      if (later.key === rename.key && later.from === word) word = later.to;
    const saved = columns.find((column) => column.key === rename.key);
    if (
      !saved ||
      !Array.isArray(saved.options) ||
      !saved.options.includes(word)
    )
      return `the saved text has no option ${JSON.stringify(word)} on ${rename.key}.`;
  }
  return null;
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
  // Columns a define cannot work out for one row: links, lookups and rollups
  // (DG-586), whose values come from other tables' rows.
  const elsewhere = new Set();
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
      elsewhere.add(c.key);
  const plan = tableFormulaPlan(columns);
  const kinds = tableFormulaKinds(columns);
  const touches = (key, closed, seen = new Set()) => {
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
    return ast
      ? formulaReads(ast).some((read) => touches(read, closed, seen))
      : false;
  };
  const wanted = keys.filter((key) => byKey.get(key)?.type === "formula");
  const [worked = {}] = evaluateTableFormulas({
    columns,
    rows: [{ cells: row?.cells ?? {} }],
    hidden: new Set([...closed, ...elsewhere]),
    only: wanted,
    today,
  });
  return Object.fromEntries(
    wanted.map((key) => {
      if (touches(key, closed)) return [key, { ...HIDDEN_SOURCE }];
      if (touches(key, elsewhere))
        return [
          key,
          { note: "Reads another table's rows. Save, then read the row." },
        ];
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
