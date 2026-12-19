// Draft of RS-45: checks the table, workbook and form format of the draft contract against its schema
// and the rules that cross fields. Run from the repository root:
//   node planning/Research/RS-45-user-tables/outputs/2026-12-18-contract-check.mjs
// Each fixture says whether it must pass and, if not, which rule must name it.
import { readFileSync } from "node:fs";
import Ajv2020 from "ajv/dist/2020.js";
import { parse } from "yaml";

const schema = JSON.parse(readFileSync(new URL("./2026-12-18-table-format.schema.json", import.meta.url)));
const ajv = new Ajv2020({ allErrors: true, strict: false });
const shape = ajv.compile(schema);
const ORDER = /\b(running|previous|first)\s*\(/i;
const FUNCTIONS = new Set("if and or not round abs min max sum count average today days add_days year month join upper lower left contains blank".split(" "));

/** The rules the schema cannot say: references between columns, formulas, choices, circles. */
function rules(src) {
  const out = [];
  if (src.form) {
    for (const k of src.required ?? []) if (!src.questions.includes(k)) out.push(`required-not-asked:${k}`);
    for (const k of Object.keys(src.names ?? {})) if (!src.questions.includes(k)) out.push(`names-not-asked:${k}`);
    return out;
  }
  if (!src.table) return out;
  const cols = new Map();
  for (const c of src.columns) { if (cols.has(c.key)) out.push(`duplicate-key:${c.key}`); cols.set(c.key, c); }
  const labels = new Set();
  for (const c of src.columns) { const l = c.label.toLowerCase(); if (labels.has(l)) out.push(`duplicate-label:${c.label}`); labels.add(l); }
  for (const c of src.columns) {
    if (c.type === "lookup") { const v = cols.get(c.via); if (!v || v.type !== "link") out.push(`lookup-needs-link:${c.key}`); }
    if (c.type === "formula") {
      if (ORDER.test(c.formula)) out.push(`order-function:${c.key}`);
      for (const m of c.formula.matchAll(/\{([^}]+)\}/g)) if (!cols.has(m[1])) out.push(`unknown-column:${c.key}`);
      for (const m of c.formula.matchAll(/([a-z_]+)\s*\(/gi)) if (!FUNCTIONS.has(m[1].toLowerCase()) && !ORDER.test(m[0])) out.push(`unknown-function:${c.key}`);
      if ((c.formula.match(/\(/g) || []).length !== (c.formula.match(/\)/g) || []).length) out.push(`bad-formula:${c.key}`);
    }
    if (c.many && c.type !== "link") out.push(`many-only-on-link:${c.key}`);
    if (c.total && !["number", "formula", "rollup"].includes(c.type)) out.push(`total-needs-number:${c.key}`);
  }
  // A formula that needs itself, through other formulas of this table.
  const deps = (k, seen = []) => { const c = cols.get(k); if (!c || c.type !== "formula") return false; if (seen.includes(k)) return true; return [...c.formula.matchAll(/\{([^}]+)\}/g)].some((m) => deps(m[1], [...seen, k])); };
  for (const c of src.columns) if (c.type === "formula" && deps(c.key)) out.push(`circle:${c.key}`);
  for (const v of src.views) {
    for (const f of v.filters ?? []) if (!cols.has(f.key)) out.push(`view-unknown-column:${v.id}`);
    if (v.sort && !cols.has(v.sort.key)) out.push(`view-unknown-column:${v.id}`);
    if (v.kind === "board" && (!v.group || !["choice", "person", "link"].includes(cols.get(v.group)?.type))) out.push(`board-needs-choice:${v.id}`);
  }
  for (const r of src.colours ?? []) if (!cols.has(r.key)) out.push(`colour-unknown-column:${r.key}`);
  if (new Set(src.views.map((v) => v.id)).size !== src.views.length) out.push("duplicate-view-id");
  return out;
}

const T = (cols, more = "") => `table: 1\ntitle: Orders\none: order\ncolumns:\n${cols}\nviews:\n  - { id: all, name: All, kind: grid }\n${more}`;
const BASE = `  - { key: no, label: Order, type: text }
  - { key: sup, label: Supplier, type: link, table: "ws/<suppliers>", many: true }
  - { key: rate, label: Day rate, type: lookup, via: sup, column: rate }
  - { key: days, label: Days, type: number, unit: days, total: sum }
  - { key: price, label: Price, type: formula, formula: "sum({rate}) × {days}", total: sum }
  - { key: status, label: Status, type: choice, options: [Open, Delivered, Paid] }
  - { key: due, label: Due, type: date }
  - { key: soon, label: Soon, type: formula, formula: 'if(and({due} < add_days(today(), 7), {status} <> "Paid"), "Soon", "")' }
  - { key: notes, label: Notes, type: text, internal: true }`;
const FIXTURES = [
  ["full table", T(BASE, `  - { id: board, name: Board, kind: board, group: status }\ncolours:\n  - { key: due, op: before, value: today, tone: attention, scope: row }\nrows: { change: contributors }`), []],
  ["workbook", "workbook: 1\ntitle: Purchasing 2027\nlists:\n  status: { options: [Open, Delivered, Paid] }", []],
  ["form", 'form: 1\ntitle: Report an open point\ntable: "ws/<rollout readiness>"\nquestions: [point, area, supplier]\nrequired: [point]\nnames: { supplier: fixed }\nafter: totals\nonce: true', []],
  ["unknown key is refused", T(BASE, "colour: red"), ["shape"]],
  ["choice without options", T("  - { key: s, label: Status, type: choice }"), ["shape"]],
  ["a free colour is refused", T(BASE, "colours:\n  - { key: due, op: before, value: today, tone: '#ff0000', scope: row }"), ["shape"]],
  ["six colour rules", T(BASE, "colours:\n" + "  - { key: due, op: empty, tone: note, scope: row }\n".repeat(6)), ["shape"]],
  ["lookup without a link", T("  - { key: a, label: A, type: text }\n  - { key: b, label: B, type: lookup, via: a, column: x }"), ["lookup-needs-link:b"]],
  ["row-order function", T("  - { key: a, label: A, type: number }\n  - { key: b, label: B, type: formula, formula: 'running({a})' }"), ["order-function:b"]],
  ["unknown column in a formula", T("  - { key: a, label: A, type: number }\n  - { key: b, label: B, type: formula, formula: '{a} + {zz}' }"), ["unknown-column:b"]],
  ["a circle", T("  - { key: a, label: A, type: formula, formula: '{b} + 1' }\n  - { key: b, label: B, type: formula, formula: '{a} + 1' }"), ["circle:a", "circle:b"]],
  ["several on a text column", T("  - { key: a, label: A, type: text, many: true }"), ["many-only-on-link:a"]],
  ["board grouped by text", T("  - { key: a, label: A, type: text }", "  - { id: b, name: B, kind: board, group: a }"), ["board-needs-choice:b"]],
  ["same label twice", T("  - { key: a, label: Name, type: text }\n  - { key: b, label: name, type: text }"), ["duplicate-label:name"]],
  ["form requires an unasked question", 'form: 1\ntitle: F\ntable: "ws/<t>"\nquestions: [a]\nrequired: [b]', ["required-not-asked:b"]],
];

let bad = 0;
for (const [name, text, expect] of FIXTURES) {
  const src = parse(text);
  const got = shape(src) ? rules(src) : ["shape"];
  const ok = expect.length === got.length && expect.every((e) => got.includes(e));
  if (!ok) bad++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` :: expected ${JSON.stringify(expect)}, got ${JSON.stringify(got)}${shape.errors ? " " + JSON.stringify(shape.errors.slice(0, 2)) : ""}`}`);
}
console.log(`${FIXTURES.length - bad}/${FIXTURES.length}`);
process.exit(bad ? 1 : 0);
