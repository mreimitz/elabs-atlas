/**
 * The table source format, version 1 (DG-584; RS-45 contract section 3). Parse and validate a
 * table, workbook or form written as YAML. Pure and React free (no Node APIs, no I/O), so the
 * server, MCP and the browser can share it. It never throws on user input and treats the source
 * as data. Constants and limits are in table-schema.mjs; the published JSON Schema is
 * table-json-schema.mjs and states the shape only.
 *
 * - `parseTable(text)` `{ value, diagnostics }`: the YAML read, `value` null on a syntax error.
 * - `validateTable(value)` the diagnostics of a plain value.
 * - `loadTable(text)` `{ source, kind, diagnostics }`: both; `source` null when any diagnostic
 *   is reported. `kind` is `table`, `workbook` or `form` (null when it cannot be told).
 *
 * A diagnostic is `{ kind, code, subject, path, message }`. `kind` is `shape` (what the JSON
 * Schema also refuses) or `rule` (what only this validator knows). `subject` is the column key,
 * view id or colour key it concerns, or `""`. `message` is a plain sentence for a person.
 *
 * Formulas (DG-583): a formula column's formula is checked by the Atlas formula language (DG-596)
 * in the table's context (table-formula.mjs): its names are the table's column keys, `RUNNING`,
 * `PREVIOUS` and `FIRSTVALUE` are `order-function`, and a formula that needs itself, directly or
 * through other formula columns, is a `circle`. A reference to no column is `unknown-column`
 * (the contract's code, section 10); every other problem keeps DG-596's code.
 */
import { isMap as isYamlMap, isSeq as isYamlSeq, parse } from "yaml";
import {
  COLOUR_SCOPES,
  COLOUR_TONES,
  COLUMN_KEYS,
  COLUMN_TYPES,
  DATE_PATTERN,
  FILTER_OPS,
  FORM_AFTER,
  FORM_NAMES,
  KEY_PATTERN,
  REF_PATTERN,
  ROLLUP_AGGREGATES,
  ROW_RIGHTS,
  TABLE_LIMITS as L,
  TABLE_VERSION,
  TOTALS,
  VIEW_KINDS,
} from "./table-schema.mjs";
import { parse as parseFormula } from "./formula/parse.mjs";
import { formulaReads, tableFormulaChecks } from "./table-formula.mjs";

const isMap = (v) => typeof v === "object" && v !== null && !Array.isArray(v);

export function parseTable(text) {
  try {
    const value = parse(String(text ?? ""), { maxAliasCount: 0 });
    if (!isMap(value))
      return {
        value: null,
        diagnostics: [
          shape("wrong-type", "", "", "A table is a YAML mapping at the top."),
        ],
      };
    return { value, diagnostics: [] };
  } catch (error) {
    return {
      value: null,
      diagnostics: [
        shape("syntax", "", "", `The YAML could not be read: ${error.message}`),
      ],
    };
  }
}

function shape(code, path, subject, message) {
  return { kind: "shape", code, path, subject, message };
}
function rule(code, path, subject, message) {
  return { kind: "rule", code, path, subject, message };
}

/** The shape checks of one mapping: allowed keys, required keys. */
function keys(out, value, path, allowed, required, subject = "") {
  for (const k of Object.keys(value))
    if (!allowed.includes(k))
      out.push(
        shape(
          "unknown-prop",
          `${path}${k}`,
          subject,
          `${k} is not a known key here.`,
        ),
      );
  for (const k of required)
    if (value[k] === undefined)
      out.push(
        shape("missing-prop", `${path}${k}`, subject, `${k} is required here.`),
      );
}

function text(out, v, path, max, subject = "", min = 0) {
  if (v === undefined) return;
  if (typeof v !== "string")
    out.push(shape("wrong-type", path, subject, `${path} must be text.`));
  else if (v.length > max || v.length < min)
    out.push(
      shape(
        "out-of-range",
        path,
        subject,
        `${path} must be ${min > 0 ? "1" : "0"} to ${max} characters.`,
      ),
    );
}
function pattern(out, v, path, re, what, subject = "") {
  if (v === undefined) return;
  if (typeof v !== "string" || !re.test(v))
    out.push(shape("bad-value", path, subject, `${path} is not ${what}.`));
}
function oneOf(out, v, path, list, subject = "") {
  if (v !== undefined && !list.includes(v))
    out.push(
      shape(
        "bad-value",
        path,
        subject,
        `${path} must be one of ${list.join(", ")}.`,
      ),
    );
}
function bool(out, v, path, subject = "") {
  if (v !== undefined && typeof v !== "boolean")
    out.push(
      shape("wrong-type", path, subject, `${path} must be true or false.`),
    );
}
function list(out, v, path, { min = 0, max }, subject = "") {
  if (v === undefined) return false;
  if (!Array.isArray(v)) {
    out.push(shape("wrong-type", path, subject, `${path} must be a list.`));
    return false;
  }
  if (v.length < min || v.length > max) {
    out.push(
      shape(
        "out-of-range",
        path,
        subject,
        `${path} must have ${min} to ${max} entries.`,
      ),
    );
  }
  return true;
}
const label = (out, v, path, subject) =>
  text(out, v, path, L.label, subject, 1);
const key = (out, v, path, subject) =>
  pattern(
    out,
    v,
    path,
    KEY_PATTERN,
    "a key (a letter, then letters, digits or _; at most 64)",
    subject,
  );

function checkFilter(out, f, path, subject, extra = []) {
  if (!isMap(f))
    return out.push(
      shape("wrong-type", path, subject, `${path} must be a mapping.`),
    );
  keys(
    out,
    f,
    `${path}.`,
    ["key", "op", "value", ...extra],
    ["key", "op"],
    subject,
  );
  key(out, f.key, `${path}.key`, subject);
  oneOf(out, f.op, `${path}.op`, FILTER_OPS, subject);
  text(out, f.value, `${path}.value`, Infinity, subject);
}

function checkColumn(out, c, path) {
  if (!isMap(c))
    return out.push(
      shape("wrong-type", path, "", `${path} must be a mapping.`),
    );
  const s = typeof c.key === "string" ? c.key : "";
  keys(out, c, `${path}.`, COLUMN_KEYS, ["key", "label", "type"], s);
  key(out, c.key, `${path}.key`, s);
  label(out, c.label, `${path}.label`, s);
  oneOf(out, c.type, `${path}.type`, COLUMN_TYPES, s);
  text(out, c.about, `${path}.about`, L.about, s);
  text(out, c.unit, `${path}.unit`, L.unit, s);
  oneOf(out, c.total, `${path}.total`, TOTALS, s);
  bool(out, c.internal, `${path}.internal`, s);
  bool(out, c.many, `${path}.many`, s);
  if (
    c.width !== undefined &&
    !(
      Number.isInteger(c.width) &&
      c.width >= L.widthMin &&
      c.width <= L.widthMax
    )
  )
    out.push(
      shape(
        "out-of-range",
        `${path}.width`,
        s,
        `${path}.width must be a whole number from ${L.widthMin} to ${L.widthMax}.`,
      ),
    );
  if (list(out, c.options, `${path}.options`, { min: 1, max: L.options }, s))
    c.options.forEach((o, i) => label(out, o, `${path}.options[${i}]`, s));
  for (const k of ["list", "via", "column", "link"])
    key(out, c[k], `${path}.${k}`, s);
  pattern(
    out,
    c.table,
    `${path}.table`,
    REF_PATTERN,
    "a table reference (ws/<id>)",
    s,
  );
  oneOf(out, c.agg, `${path}.agg`, ROLLUP_AGGREGATES, s);
  if (c.where !== undefined) {
    if (!isMap(c.where))
      out.push(
        shape(
          "wrong-type",
          `${path}.where`,
          s,
          `${path}.where must be a mapping.`,
        ),
      );
    else {
      keys(
        out,
        c.where,
        `${path}.where.`,
        ["key", "value"],
        ["key", "value"],
        s,
      );
      key(out, c.where.key, `${path}.where.key`, s);
      text(out, c.where.value, `${path}.where.value`, Infinity, s);
    }
  }
  text(out, c.formula, `${path}.formula`, L.formulaLength, s, 1);
  const need = {
    choice: [["options"], ["list"]],
    link: [["table"]],
    lookup: [["via"], ["column"]],
    rollup: [["table"], ["link"], ["agg"]],
    formula: [["formula"]],
  }[c.type];
  if (need) {
    const missing = need.map((n) => n[0]).filter((k) => c[k] === undefined);
    const ok = c.type === "choice" ? missing.length < 2 : missing.length === 0;
    if (!ok)
      out.push(
        shape(
          "missing-prop",
          path,
          s,
          `A ${c.type} column needs ${need.map((n) => n[0]).join(c.type === "choice" ? " or " : ", ")}.`,
        ),
      );
  }
}

function checkTable(src, out) {
  keys(
    out,
    src,
    "",
    [
      "table",
      "title",
      "one",
      "about",
      "columns",
      "rows",
      "views",
      "colours",
      "examples",
    ],
    ["table", "title", "one", "columns", "views"],
  );
  if (src.table !== TABLE_VERSION)
    out.push(shape("bad-value", "table", "", "table must be 1."));
  label(out, src.title, "title");
  label(out, src.one, "one");
  text(out, src.about, "about", L.about);
  if (list(out, src.columns, "columns", { min: 1, max: L.columns }))
    src.columns.forEach((c, i) => checkColumn(out, c, `columns[${i}]`));
  if (src.rows !== undefined) {
    if (!isMap(src.rows))
      out.push(shape("wrong-type", "rows", "", "rows must be a mapping."));
    else {
      keys(out, src.rows, "rows.", ["change", "own", "people"], []);
      oneOf(out, src.rows.change, "rows.change", ROW_RIGHTS);
      bool(out, src.rows.own, "rows.own");
      if (list(out, src.rows.people, "rows.people", { max: L.people }))
        src.rows.people.forEach((p, i) => {
          if (typeof p !== "string")
            out.push(
              shape(
                "wrong-type",
                `rows.people[${i}]`,
                "",
                "A person is a text id.",
              ),
            );
        });
    }
  }
  if (list(out, src.views, "views", { min: 1, max: L.views }))
    src.views.forEach((v, i) => {
      const p = `views[${i}]`;
      if (!isMap(v))
        return out.push(shape("wrong-type", p, "", `${p} must be a mapping.`));
      const s = typeof v.id === "string" ? v.id : "";
      keys(
        out,
        v,
        `${p}.`,
        ["id", "name", "kind", "filters", "sort", "group", "hidden"],
        ["id", "name", "kind"],
        s,
      );
      key(out, v.id, `${p}.id`, s);
      label(out, v.name, `${p}.name`, s);
      oneOf(out, v.kind, `${p}.kind`, VIEW_KINDS, s);
      if (list(out, v.filters, `${p}.filters`, { max: L.filters }, s))
        v.filters.forEach((f, j) =>
          checkFilter(out, f, `${p}.filters[${j}]`, s),
        );
      if (v.sort !== undefined) {
        if (!isMap(v.sort))
          out.push(
            shape("wrong-type", `${p}.sort`, s, `${p}.sort must be a mapping.`),
          );
        else {
          keys(out, v.sort, `${p}.sort.`, ["key", "desc"], ["key"], s);
          key(out, v.sort.key, `${p}.sort.key`, s);
          bool(out, v.sort.desc, `${p}.sort.desc`, s);
        }
      }
      key(out, v.group, `${p}.group`, s);
      if (list(out, v.hidden, `${p}.hidden`, { max: Infinity }, s))
        v.hidden.forEach((h, j) => key(out, h, `${p}.hidden[${j}]`, s));
    });
  if (list(out, src.colours, "colours", { max: L.colours }))
    src.colours.forEach((r, i) => {
      const p = `colours[${i}]`;
      const s = isMap(r) && typeof r.key === "string" ? r.key : "";
      checkFilter(out, r, p, s, ["tone", "scope"]);
      if (isMap(r)) {
        for (const k of ["tone", "scope"])
          if (r[k] === undefined)
            out.push(
              shape("missing-prop", `${p}.${k}`, s, `${k} is required here.`),
            );
        oneOf(out, r.tone, `${p}.tone`, COLOUR_TONES, s);
        oneOf(out, r.scope, `${p}.scope`, COLOUR_SCOPES, s);
      }
    });
  if (list(out, src.examples, "examples", { max: L.examples }))
    src.examples.forEach((e, i) => {
      if (!isMap(e))
        out.push(
          shape(
            "wrong-type",
            `examples[${i}]`,
            "",
            "An example row is a mapping.",
          ),
        );
    });
}

function checkWorkbook(src, out) {
  keys(
    out,
    src,
    "",
    ["workbook", "title", "about", "lists", "tables"],
    ["workbook", "title"],
  );
  if (src.workbook !== TABLE_VERSION)
    out.push(shape("bad-value", "workbook", "", "workbook must be 1."));
  label(out, src.title, "title");
  text(out, src.about, "about", L.about);
  if (src.lists !== undefined) {
    if (!isMap(src.lists))
      return out.push(
        shape("wrong-type", "lists", "", "lists must be a mapping."),
      );
    for (const [name, l] of Object.entries(src.lists)) {
      const p = `lists.${name}`;
      key(out, name, p, name);
      if (!isMap(l)) {
        out.push(shape("wrong-type", p, name, `${p} must be a mapping.`));
        continue;
      }
      keys(out, l, `${p}.`, ["options"], ["options"], name);
      if (
        list(out, l.options, `${p}.options`, { min: 1, max: L.options }, name)
      )
        l.options.forEach((o, i) => label(out, o, `${p}.options[${i}]`, name));
    }
  }
  if (src.tables !== undefined) checkTemplateTables(src.tables, out);
}

/** How a template's table names another of the same template: `ws/<orders>`. */
const TEMPLATE_KEY = /^[a-z]{1,40}$/;

/**
 * DG-587: the tables a template holds (`tables: { <key>: a table }`), each a whole definition
 * with its example rows. They connect only to each other: a table that exists has no place in a
 * template, so what is made from one is never tied to where it came from.
 */
function checkTemplateTables(tables, out) {
  if (!isMap(tables))
    return out.push(
      shape("wrong-type", "tables", "", "tables must be a mapping."),
    );
  const names = Object.keys(tables);
  if (names.length < 1 || names.length > L.tablesPerWorkbook)
    out.push(
      shape(
        "too-many",
        "tables",
        "",
        `A template has 1 to ${L.tablesPerWorkbook} tables.`,
      ),
    );
  for (const name of names) {
    const p = `tables.${name}`;
    const own = tables[name];
    if (!TEMPLATE_KEY.test(name))
      out.push(
        shape(
          "bad-value",
          p,
          name,
          `${p} must be 1 to 40 small letters a to z.`,
        ),
      );
    if (!isMap(own)) {
      out.push(shape("wrong-type", p, name, `${p} must be a mapping.`));
      continue;
    }
    const found = [];
    checkTable(own, found);
    if (!found.length) tableRules(own, found);
    for (const d of found)
      out.push({ ...d, path: d.path ? `${p}.${d.path}` : p });
    (Array.isArray(own.columns) ? own.columns : []).forEach((c, i) => {
      const to = isMap(c) ? c.table : undefined;
      if (typeof to !== "string") return;
      const key = /^ws\/<([a-z]+)>$/.exec(to)?.[1];
      if (key === undefined || !Object.hasOwn(tables, key))
        out.push(
          shape(
            "template-link",
            `${p}.columns[${i}].table`,
            c.key ?? "",
            "A template's table connects only to a table of the same template, written ws/<its key>.",
          ),
        );
    });
    if (own.rows !== undefined)
      out.push(
        shape(
          "unknown-prop",
          `${p}.rows`,
          name,
          "A template does not say who may change rows.",
        ),
      );
  }
}

function checkForm(src, out) {
  keys(
    out,
    src,
    "",
    [
      "form",
      "title",
      "intro",
      "table",
      "questions",
      "required",
      "names",
      "after",
      "once",
      "hideNames",
      "closes",
    ],
    ["form", "title", "table", "questions"],
  );
  if (src.form !== TABLE_VERSION)
    out.push(shape("bad-value", "form", "", "form must be 1."));
  label(out, src.title, "title");
  text(out, src.intro, "intro", L.intro);
  pattern(out, src.table, "table", REF_PATTERN, "a table reference (ws/<id>)");
  if (list(out, src.questions, "questions", { min: 1, max: L.questions }))
    src.questions.forEach((q, i) => key(out, q, `questions[${i}]`, ""));
  if (list(out, src.required, "required", { max: Infinity }))
    src.required.forEach((q, i) => key(out, q, `required[${i}]`, ""));
  if (src.names !== undefined) {
    if (!isMap(src.names))
      out.push(shape("wrong-type", "names", "", "names must be a mapping."));
    else
      for (const [k, v] of Object.entries(src.names)) {
        key(out, k, `names.${k}`, k);
        oneOf(out, v, `names.${k}`, FORM_NAMES, k);
      }
  }
  oneOf(out, src.after, "after", FORM_AFTER);
  bool(out, src.once, "once");
  bool(out, src.hideNames, "hideNames");
  pattern(out, src.closes, "closes", DATE_PATTERN, "a date (YYYY-MM-DD)");
}

/** The rules the shape cannot state: references between columns, formulas, choices, circles. */
function formRules(src, out) {
  const asked = Array.isArray(src.questions) ? src.questions : [];
  for (const k of Array.isArray(src.required) ? src.required : [])
    if (!asked.includes(k))
      out.push(
        rule(
          "required-not-asked",
          "required",
          k,
          `${k} is required but the form does not ask it.`,
        ),
      );
  for (const k of Object.keys(isMap(src.names) ? src.names : {}))
    if (!asked.includes(k))
      out.push(
        rule(
          "names-not-asked",
          "names",
          k,
          `${k} has a names rule but the form does not ask it.`,
        ),
      );
}

function tableRules(src, out) {
  const cols = new Map();
  for (const c of src.columns) {
    if (cols.has(c.key))
      out.push(
        rule(
          "duplicate-key",
          "columns",
          c.key,
          `Two columns have the key ${c.key}; a key is unique and never changes.`,
        ),
      );
    cols.set(c.key, c);
  }
  const labels = new Set();
  for (const c of src.columns) {
    const l = c.label.toLowerCase();
    if (labels.has(l))
      out.push(
        rule(
          "duplicate-label",
          "columns",
          c.label,
          `Two columns are labelled ${c.label}.`,
        ),
      );
    labels.add(l);
  }
  let formulas = 0;
  for (const c of src.columns) {
    if (c.type === "lookup") {
      const v = cols.get(c.via);
      if (!v || v.type !== "link")
        out.push(
          rule(
            "lookup-needs-link",
            "columns",
            c.key,
            `Column ${c.key} takes a value from a linked table, so via must name a link column.`,
          ),
        );
    }
    if (c.type === "formula") formulas += 1;
    if (c.many && c.type !== "link")
      out.push(
        rule(
          "many-only-on-link",
          "columns",
          c.key,
          `Only a link column can hold several rows; ${c.key} is not one.`,
        ),
      );
    if (c.total && !totalChoices(c.type).length)
      out.push(
        rule(
          "total-needs-number",
          "columns",
          c.key,
          `${c.key} has a total but is not a number.`,
        ),
      );
  }
  if (formulas > L.formulas)
    out.push(
      rule(
        "too-many-formulas",
        "columns",
        "",
        `A table has at most ${L.formulas} formula columns.`,
      ),
    );
  const checks = tableFormulaChecks(src.columns);
  for (const c of src.columns) {
    if (c.type !== "formula" || !Object.hasOwn(checks, c.key)) continue;
    // One diagnostic a code and column: the formula editor shows every place, the save names
    // what is wrong.
    const seen = new Set();
    for (const d of checks[c.key]) {
      const code = d.code === "unknown-reference" ? "unknown-column" : d.code;
      if (seen.has(code)) continue;
      seen.add(code);
      out.push(
        rule(
          code,
          "columns",
          c.key,
          `The formula of ${c.key}: ${d.message.replace(/\.?$/, ".")}`,
        ),
      );
    }
  }
  for (const v of src.views) {
    for (const f of v.filters ?? [])
      if (!cols.has(f.key))
        out.push(
          rule(
            "view-unknown-column",
            "views",
            v.id,
            `View ${v.id} names a column, ${f.key}, that does not exist.`,
          ),
        );
    if (v.sort && !cols.has(v.sort.key))
      out.push(
        rule(
          "view-unknown-column",
          "views",
          v.id,
          `View ${v.id} sorts by a column, ${v.sort.key}, that does not exist.`,
        ),
      );
    if (
      v.kind === "board" &&
      (!v.group ||
        !["choice", "person", "link"].includes(cols.get(v.group)?.type))
    )
      out.push(
        rule(
          "board-needs-choice",
          "views",
          v.id,
          `Board ${v.id} must group by a choice, person or link column.`,
        ),
      );
  }
  for (const r of src.colours ?? [])
    if (!cols.has(r.key))
      out.push(
        rule(
          "colour-unknown-column",
          "colours",
          r.key,
          `A colour rule names a column, ${r.key}, that does not exist.`,
        ),
      );
  if (new Set(src.views.map((v) => v.id)).size !== src.views.length)
    out.push(
      rule("duplicate-view-id", "views", "", "Two views have the same id."),
    );
}

/** A form has a `table` key of its own, so the form is looked for first. */
function kindOf(src) {
  if (!isMap(src)) return null;
  return (
    ["form", "workbook", "table"].find((k) => src[k] !== undefined) ?? null
  );
}

/** The diagnostics of a plain value (what `parseTable` returns as `value`). */
export function validateTable(src) {
  const out = [];
  if (!isMap(src))
    return [
      shape("wrong-type", "", "", "A table is a YAML mapping at the top."),
    ];
  const kind = kindOf(src);
  if (!kind)
    return [
      shape(
        "wrong-kind",
        "",
        "",
        "A source starts with table: 1, workbook: 1 or form: 1.",
      ),
    ];
  ({ table: checkTable, workbook: checkWorkbook, form: checkForm })[kind](
    src,
    out,
  );
  // The rules below read the shape; they run only when the shape is sound.
  if (out.length === 0)
    (kind === "table" ? tableRules : kind === "form" ? formRules : () => {})(
      src,
      out,
    );
  return out;
}

export function loadTable(text) {
  const parsed = parseTable(text);
  if (parsed.diagnostics.length > 0)
    return { source: null, kind: null, diagnostics: parsed.diagnostics };
  const diagnostics = validateTable(parsed.value);
  const kind =
    ["table", "workbook", "form"].find((k) => parsed.value[k] !== undefined) ??
    null;
  return {
    source: diagnostics.length ? null : parsed.value,
    kind,
    diagnostics,
  };
}

/** The `{key}` names a stored formula reads, or none when it does not parse. */
function readsOf(formula) {
  if (typeof formula !== "string") return [];
  try {
    const { ast } = parseFormula(formula);
    return ast ? formulaReads(ast) : [];
  } catch {
    return [];
  }
}

/** DG-585: the column types that may carry a total (`total: sum | average`). */
const TOTALLED_TYPES = new Set(["number", "formula", "rollup"]);

/**
 * DG-585: the totals a column of `type` may show at the bottom of the grid, as the column card's
 * "At the bottom" field offers them and the `total-needs-number` rule allows them: sum and average
 * for a number, formula or rollup column, none for any other type. A formula of another kind than
 * number is allowed by the format; the grid then totals only the numbers it holds.
 */
export function totalChoices(type) {
  return TOTALLED_TYPES.has(type) ? TOTALS : [];
}

/**
 * DG-585: what stops working when the column `key` goes or changes its type, as the column card
 * lists it ("This uses it and stops working") and MCP `table define` answers it (`stops`): each
 * formula column reading it, each lookup through it (DG-586), each view filtering, sorting or grouping by it, and each colour rule
 * on it. A view that only hides it is not listed. `source` is the table as plain data (a parsed
 * source). `{column, what: "column"|"view"|"colour", id, name, how}`.
 */
export function columnUses(source, key) {
  const out = [];
  const js = isMap(source) ? source : {};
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
    // DG-586: a column showing something from the table this one points to.
    else if (c?.key !== key && c?.type === "lookup" && c.via === key)
      out.push({
        column: key,
        what: "column",
        id: c.key,
        name: c.label ?? c.key,
        how: "shows a value through it",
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
 * DG-585: drops the column `key` from every view and colour rule of the YAML document `doc`, so the
 * definition stays loadable where it can: a view's hidden entry, filter,
 * sort and a grid's group by it, and a colour rule on it. A board keeps its
 * group (a board must group by a column: `board-needs-choice` until the same
 * call changes or removes the board), and a formula column reading it keeps
 * its formula (`unknown-column`); both are in the column's `stops`.
 */
export function dropColumnMentions(doc, key) {
  const views = doc.get("views", true);
  for (const view of isYamlSeq(views) ? views.items : []) {
    if (!isYamlMap(view)) continue;
    for (const field of ["hidden", "filters"]) {
      const list = view.get(field, true);
      if (!isYamlSeq(list)) continue;
      list.items = list.items.filter((item) =>
        field === "hidden"
          ? (item?.value ?? item) !== key
          : !(isYamlMap(item) && item.get("key") === key),
      );
      if (!list.items.length) view.delete(field);
    }
    const sort = view.get("sort", true);
    if (isYamlMap(sort) && sort.get("key") === key) view.delete("sort");
    if (view.get("group") === key && view.get("kind") !== "board")
      view.delete("group");
  }
  const colours = doc.get("colours", true);
  if (isYamlSeq(colours)) {
    colours.items = colours.items.filter(
      (item) => !(isYamlMap(item) && item.get("key") === key),
    );
    if (!colours.items.length) doc.delete("colours");
  }
}
