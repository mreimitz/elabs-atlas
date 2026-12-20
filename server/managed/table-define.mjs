import { isMap, isSeq, parseDocument } from "yaml";
import { readFormula, showFormula } from "../../src/spec/formula/labels.mjs";
import { serialToIso } from "../../src/spec/formula/values.mjs";
import {
  evaluateTableFormulas,
  formulaReads,
  HIDDEN_SOURCE,
  tableFormulaChecks,
  tableFormulaKinds,
  tableFormulaPlan,
} from "../../src/spec/table-formula.mjs";
import { parse } from "../../src/spec/formula/parse.mjs";
import { loadTable } from "../../src/spec/table-source.mjs";

/**
 * DG-583 (assistant parity): a table definition's column change as the MCP
 * `table` facade's verb `define` makes it. Pure: the YAML text in, the
 * changed text out, through the YAML document model, so comments, the order
 * of untouched columns and every untouched line stay as they were. Formulas
 * are written with labels (`{Day rate} * 2`) and stored with keys
 * (`{day_rate} * 2`), DG-596's label reader. The save itself, its rights,
 * revision and conflict check are the content services', as diagram_write's.
 * Views, colours and removing a column are DG-585's.
 */

/** The fields a column operation may set (key and type are a column's identity). */
export const DEFINE_FIELDS = Object.freeze([
  "label",
  "type",
  "unit",
  "options",
  "about",
  "formula",
]);
/** Fields setColumn may clear with null. */
const CLEARABLE = new Set(["label", "unit", "options", "about"]);
/** Operations one define call takes. */
export const DEFINE_OPERATIONS_MAX = 20;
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
 * `operations` applied to the table text `yaml`: `{yaml, columns, changed}`,
 * `changed` the keys of the columns added or set, each once. A formula is
 * read from labels to keys against the columns as they are after the change.
 * A setColumn giving a type other than formula drops the column's formula
 * (a formula column turned back into a plain one). Throws DefineError naming
 * the operation it cannot apply (for a column's final state, the last
 * operation that touched it).
 */
export function defineColumns(yaml, operations) {
  const doc = parseDocument(String(yaml ?? ""), { maxAliasCount: 0 });
  if (doc.errors.length)
    throw new DefineError(0, "the table text does not load.");
  const seq = doc.get("columns", true);
  if (!isSeq(seq)) throw new DefineError(0, "the table has no columns list.");
  const items = () => seq.items.filter((item) => isMap(item));
  const find = (key) => items().find((item) => item.get("key") === key);
  // Each changed key with the last operation that touched it.
  const touched = new Map();
  operations.forEach((operation, index) => {
    if (operation.op === "addColumn") {
      const column = operation.column ?? {};
      if (find(column.key))
        throw new DefineError(
          index,
          `a column ${column.key} exists; use setColumn.`,
        );
      const node = doc.createNode(
        Object.fromEntries(
          ["key", ...DEFINE_FIELDS]
            .filter(
              (field) => column[field] !== undefined && column[field] !== null,
            )
            .map((field) => [field, plain(column[field])]),
        ),
      );
      const last = items().at(-1);
      if (last?.flow) node.flow = true;
      seq.items.push(node);
      touched.set(column.key, index);
      return;
    }
    const item = find(operation.key);
    if (!item)
      throw new DefineError(index, `the table has no column ${operation.key}.`);
    for (const field of DEFINE_FIELDS) {
      if (!Object.hasOwn(operation.set ?? {}, field)) continue;
      const value = operation.set[field];
      if (value === null) {
        if (!CLEARABLE.has(field))
          throw new DefineError(index, `${field} cannot be cleared.`);
        item.delete(field);
      } else item.set(field, doc.createNode(plain(value)));
    }
    // A type other than formula, with no formula given, drops the old one.
    if (
      Object.hasOwn(operation.set ?? {}, "type") &&
      operation.set.type !== "formula" &&
      !Object.hasOwn(operation.set, "formula")
    )
      item.delete("formula");
    touched.set(operation.key, index);
  });
  const changed = [...touched.keys()];
  // A formula as written with labels, stored with keys (every column's label as it is now).
  const names = items().map((item) => ({
    key: item.get("key"),
    ...(typeof item.get("label") === "string"
      ? { label: item.get("label") }
      : {}),
  }));
  for (const key of changed) {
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
  return { yaml: text, columns: doc.toJS().columns, changed };
}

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
