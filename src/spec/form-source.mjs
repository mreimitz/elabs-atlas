/**
 * DG-590: the form source, version 1 (RS-45 contract section 3.3; docs/form-format.md). A form is
 * a door to a table: it names columns of one table as questions. Pure and React free, so the
 * server, MCP and the browser share it. The shape is checked by the table family's validator
 * (table-source.mjs), so a form cannot mean two things; this module adds what only a form needs.
 *
 * - `parseFormSource(text)` `{ form, problems }`: `form` null when there is any problem.
 * - `formTableProblems(form, table)`: what the form asks that its table cannot give.
 * - `questionsOf(form, table)`: the questions as published. A deleted column takes its question
 *   out (forms paper, section 3).
 * - `changeForm(yaml, set)`: one change to the text; everything not named stays as written.
 * - `isFormOpen`, `showsTotals`, `startingCells`: rules the server asks.
 *
 * A problem is a TableDiagnostic: `{ kind, code, subject, path, message }`.
 */
import { Document, Pair, isMap, isScalar, isSeq, parseDocument } from "yaml";
import { parseTable, validateTable } from "./table-source.mjs";
import { DATE_PATTERN } from "./table-schema.mjs";

export const FORM_LIMITS = Object.freeze({
  /** The whole source, in characters. */
  source: 65_536,
  /** The problems one answer names. */
  problems: 50,
});
/** Answers a form that hides names needs before it shows totals while open (item DG-590). */
export const HIDDEN_NAMES_ANSWERS = 5;
/** The keys of a form, in the order they are written. */
export const FORM_KEYS = Object.freeze([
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
]);
/** What a form does where its source is silent. */
export const FORM_DEFAULTS = Object.freeze({
  after: "own",
  once: true,
  hideNames: false,
});
/** The column types a form can ask; the others are worked out. */
export const ASKED_TYPES = Object.freeze([
  "text",
  "number",
  "date",
  "check",
  "choice",
  "person",
  "link",
]);

const problem = (kind, code, path, subject, message) => ({
  kind,
  code,
  path,
  subject,
  message,
});

function isRealDate(text) {
  if (typeof text !== "string" || !DATE_PATTERN.test(text)) return false;
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(+date) && date.toISOString().slice(0, 10) === text;
}

/** The problems of a form as plain data. */
function problemsOf(value) {
  if (value.form === undefined)
    return [
      problem("shape", "wrong-kind", "form", "", "A form starts with form: 1."),
    ];
  const out = validateTable(value);
  if (Array.isArray(value.questions)) {
    const seen = new Set();
    value.questions.forEach((key, at) => {
      if (typeof key === "string" && seen.has(key))
        out.push(
          problem(
            "rule",
            "duplicate-question",
            `questions[${at}]`,
            key,
            `The form asks ${key} twice.`,
          ),
        );
      seen.add(key);
    });
  }
  // A closes that is no date at all is already a shape problem.
  if (DATE_PATTERN.test(String(value.closes)) && !isRealDate(value.closes))
    out.push(
      problem(
        "rule",
        "bad-date",
        "closes",
        "",
        `${value.closes} is not a day in the calendar.`,
      ),
    );
  return out.slice(0, FORM_LIMITS.problems);
}

/** The text as plain data, before its rules are checked: `{ value, problems }`. */
function read(text) {
  if (text.length > FORM_LIMITS.source)
    return {
      value: null,
      problems: [
        problem(
          "rule",
          "too-large",
          "",
          "",
          `A form's source is at most ${FORM_LIMITS.source.toLocaleString("en-US")} characters.`,
        ),
      ],
    };
  const { value, diagnostics } = parseTable(text);
  return {
    value,
    problems: diagnostics.map((d) =>
      d.code === "wrong-type"
        ? { ...d, message: "A form is a YAML mapping at the top." }
        : d,
    ),
  };
}

export function parseFormSource(text) {
  const { value, problems } = read(String(text ?? ""));
  if (!value) return { form: null, problems };
  const found = problemsOf(value);
  return { form: found.length ? null : value, problems: found };
}

/** What the form does, with the defaults where its source is silent. */
export function formSettings(form) {
  return {
    after: form.after ?? FORM_DEFAULTS.after,
    once: form.once ?? FORM_DEFAULTS.once,
    hideNames: form.hideNames ?? FORM_DEFAULTS.hideNames,
    closes: form.closes ?? null,
  };
}

const columnsOf = (table) =>
  Array.isArray(table?.columns) ? table.columns : [];
const isAsked = (column) => ASKED_TYPES.includes(column?.type);
const workedOut = ({ key, label }) =>
  `${label ?? key} is worked out from other values, so a form cannot ask for it.`;

/** The columns of a table a form can ask, and those it cannot, with the reason. */
export function askableColumns(table) {
  const askable = [];
  const refused = [];
  for (const column of columnsOf(table)) {
    const { key, label, type } = column;
    if (isAsked(column)) askable.push({ key, label, type });
    else
      refused.push({
        key,
        label,
        type,
        code: "worked-out",
        message: workedOut(column),
      });
  }
  return { askable, refused };
}

/** What a sound form asks that this table (plain data) cannot give. */
export function formTableProblems(form, table) {
  const columns = new Map(columnsOf(table).map((c) => [c.key, c]));
  const out = [];
  form.questions.forEach((key, at) => {
    const column = columns.get(key);
    const path = `questions[${at}]`;
    if (!column)
      out.push(
        problem(
          "rule",
          "unknown-column",
          path,
          key,
          `The table has no column ${key}.`,
        ),
      );
    else if (!isAsked(column))
      out.push(problem("rule", "worked-out", path, key, workedOut(column)));
  });
  for (const key of Object.keys(form.names ?? {})) {
    const column = columns.get(key);
    if (column && isAsked(column) && column.type !== "link")
      out.push(
        problem(
          "rule",
          "names-not-link",
          `names.${key}`,
          key,
          `${column.label} does not take its names from another table, so fixed or typed says nothing about it.`,
        ),
      );
  }
  return out;
}

/**
 * The questions of a sound form as published, in the form's order; what `formTableProblems`
 * refuses is not among them. The first question is always required (item DG-590, "Form view").
 * `lists` are the shared choice lists of the table's workbook, for a choice column that names a
 * list and carries no choices itself.
 */
export function questionsOf(form, table, lists = {}) {
  const columns = new Map(columnsOf(table).map((c) => [c.key, c]));
  return form.questions
    .map((key) => columns.get(key))
    .filter(isAsked)
    .map((column, at) => {
      const { key, label, type, unit } = column;
      const options =
        type === "choice"
          ? (column.options ??
            (Object.hasOwn(lists, column.list ?? "")
              ? lists[column.list].options
              : undefined))
          : undefined;
      const names =
        type === "link" && Object.hasOwn(form.names ?? {}, key)
          ? form.names[key]
          : undefined;
      return {
        key,
        label,
        type,
        ...(options ? { options: [...options] } : {}),
        ...(unit ? { unit } : {}),
        required: at === 0 || (form.required ?? []).includes(key),
        ...(type === "link" && column.many ? { many: true } : {}),
        ...(names ? { names } : {}),
      };
    });
}

/**
 * What a new answer's row starts with beside the answer: a "Status" (the choice column `status`)
 * nobody was asked begins with its first choice (forms paper, section 4).
 */
export function startingCells(form, table, lists = {}) {
  const [status] = questionsOf(
    { questions: ["status"] },
    { columns: columnsOf(table).filter((c) => c.type === "choice") },
    lists,
  );
  return status?.options?.length && !form.questions.includes("status")
    ? { status: status.options[0] }
    : {};
}

/**
 * Whether the form takes answers on `day` (`YYYY-MM-DD`, the organization's date). `closes` is
 * the last day it does. `closed` is the owner's "Close form", which is not in the source.
 */
export function isFormOpen(form, day, { closed = false } = {}) {
  if (!isRealDate(day)) throw new TypeError(`${day} is not a day.`);
  return !closed && (form.closes === undefined || day <= form.closes);
}

/**
 * Whether people who answered may see the totals: only when the form shows them, and with hidden
 * names only from 5 answers on or after closing.
 */
export function showsTotals(form, { answers, open }) {
  const { after, hideNames } = formSettings(form);
  if (after !== "totals") return false;
  return !hideNames || !open || answers >= HIDDEN_NAMES_ANSWERS;
}

// ── Changing the text ──────────────────────────────────────────────────────

/** Two values as text to compare; the order of a mapping's keys does not count. */
const stable = (value) =>
  JSON.stringify(value, (_, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : v,
  );

/** `old` holding `value`: entries that stay keep their comments, a scalar its quotes. */
function holding(doc, old, value) {
  if (isSeq(old) && Array.isArray(value)) {
    old.items = value.map(
      (v) =>
        old.items.find((item) => isScalar(item) && item.value === v) ??
        doc.createNode(v),
    );
    return old;
  }
  if (isMap(old) && value && typeof value === "object") {
    old.items = old.items.filter((p) =>
      Object.hasOwn(value, p.key?.value ?? p.key),
    );
    for (const [key, v] of Object.entries(value)) old.set(key, v);
    return old;
  }
  if (isScalar(old) && (value === null || typeof value !== "object")) {
    old.value = value;
    return old;
  }
  const node = doc.createNode(value);
  if (isSeq(node) || isMap(node)) node.flow = true;
  return node;
}

/** One line (or block) `key: value`, without its last line break. */
function renderPair(key, node, { indentSeq, padded }) {
  const doc = new Document({});
  doc.contents.items.push(new Pair(doc.createNode(key), node));
  return doc
    .toString({ lineWidth: 0, indentSeq, flowCollectionPadding: padded })
    .replace(/\n$/, "");
}

/** `text` with the values of `changes` (`[key, value | undefined]`), touching only their lines. */
function withValues(text, changes) {
  const doc = parseDocument(text, { maxAliasCount: 0 });
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const edits = [];
  let added = "";
  let splices = isMap(doc.contents) && !doc.contents.flow;
  for (const [key, value] of changes) {
    const pair = doc.contents.items.find((p) => p.key?.value === key);
    if (!pair) {
      const node = holding(doc, null, value);
      added +=
        renderPair(key, node, { indentSeq: true, padded: isMap(node) }) + "\n";
      doc.set(key, node);
      continue;
    }
    const old = pair.value;
    if (!old?.range || !pair.key.range) splices = false;
    if (value === undefined) {
      if (splices) edits.push([pair.key.range[0], old.range[2], ""]);
      doc.delete(key);
      continue;
    }
    const block = (isSeq(old) || isMap(old)) && !old.flow;
    const [from, valueEnd, nodeEnd] = old?.range ?? [0, 0, 0];
    const source = text.slice(from, valueEnd);
    const node = holding(doc, old, value);
    pair.value = node;
    if (!splices) continue;
    // After a value on one line its comment stays in the text; a block is written whole.
    const { comment } = node;
    if (!block) node.comment = undefined;
    const line = renderPair(key, node, {
      indentSeq: from !== text.lastIndexOf("\n", from - 1) + 1,
      padded: isMap(node) ? !/^\{\S/.test(source) : /^\[\s/.test(source),
    });
    node.comment = comment;
    const to = block ? nodeEnd : valueEnd;
    const breaks = to > 0 && text[to - 1] === "\n";
    edits.push([pair.key.range[0], to, line + (breaks ? "\n" : "")]);
  }
  let out = text;
  for (const [from, to, line] of edits.sort((a, b) => b[0] - a[0]))
    out = out.slice(0, from) + line.replace(/\r?\n/g, eol) + out.slice(to);
  if (added)
    out +=
      (out === "" || out.endsWith("\n") ? "" : eol) + added.replace(/\n/g, eol);
  return {
    spliced: splices ? out : null,
    whole: () => doc.toString({ lineWidth: 0 }).replace(/\n/g, eol),
  };
}

/**
 * `yaml` with the keys of `set` changed (null takes a key away): `{ yaml, problems }`. A question
 * taken out goes from `required` and `names` too, unless `set` gives them. Comments, quotes, line
 * endings and every line not concerned stay; an unusual layout is written anew with its values and
 * comments. With any problem the text comes back unchanged.
 */
export function changeForm(yaml, set) {
  const text = String(yaml ?? "");
  const { value, problems } = read(text);
  if (!value) return { yaml: text, problems };
  const next = { ...value };
  for (const [key, v] of Object.entries(set)) {
    if (v === undefined) continue;
    if (v === null) delete next[key];
    // Defined, not assigned: a `__proto__` key must stay a key, so that it is refused as unknown.
    else
      Object.defineProperty(next, key, {
        value: v,
        configurable: true,
        enumerable: true,
        writable: true,
      });
  }
  if (Array.isArray(set.questions)) {
    const asked = (key) => set.questions.includes(key);
    if (set.required === undefined && Array.isArray(next.required)) {
      next.required = next.required.filter(asked);
      if (!next.required.length) delete next.required;
    }
    if (set.names === undefined && next.names) {
      next.names = Object.fromEntries(
        Object.entries(next.names).filter(([key]) => asked(key)),
      );
      if (!Object.keys(next.names).length) delete next.names;
    }
  }
  const found = problemsOf(next);
  if (found.length) return { yaml: text, problems: found };
  const changes = [...new Set([...Object.keys(value), ...Object.keys(next)])]
    .filter((key) => stable(value[key]) !== stable(next[key]))
    .map((key) => [key, next[key]]);
  if (!changes.length) return { yaml: text, problems: [] };
  const { spliced, whole } = withValues(text, changes);
  const holds = (candidate) =>
    candidate !== null && stable(parseTable(candidate).value) === stable(next);
  const written = holds(spliced) ? spliced : whole();
  const { form, problems: left } = parseFormSource(written);
  return form
    ? { yaml: written, problems: [] }
    : { yaml: text, problems: left };
}
