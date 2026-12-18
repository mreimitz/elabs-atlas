/**
 * DG-596 M4 (decision 48): the chart formula conversion job. Every saved chart's HEAD revision
 * whose formulas are written in the chart language of DG-559 (`revenue / total(revenue, month)`,
 * src/spec/chart-formula-dg559.mjs) gets ONE new revision with the same text but those formulas in
 * the Atlas formula language: the plain conversion (`convertChartFormula`) when it gives the old
 * values on the chart's current data, else the form the editor stores for an old formula
 * (`storedFormulaFor` of src/spec/chart-formula.mjs: the conversion wrapped for empty cells and
 * errors; the chart is then listed as wrapped), message
 * `CONVERSION_MESSAGE`. Nothing else is written: no published revision, no pin, no publication,
 * no other document, no new table.
 *
 * Rules, each proved in scripts/tests/chart-formula-conversion.test.mjs (stub port) and
 * scripts/integration/managed-chart-formula-conversion.test.mjs (PostgreSQL):
 *
 * - Head only. A chart is read at its head revision and written with `documents.append`, which
 *   checks under the document row lock that the head and version are still the ones read (a save
 *   in between: the chart is left as it is and listed, `changed-during-run`), and runs the
 *   revision hooks every save runs (search text, history digest, editing lock, block pins).
 * - Authorship (DG-596 M4 review rounds 1 and 2): the conversion is a proven value-preserving
 *   format move, not an edit, so the new revision keeps the old head's author (the author can
 *   still propose the chart; an owned chart's delivery still finds the author's revision); its
 *   review target and base are the ones `documents.append` derives for a save without an
 *   explicit base: the head's own base is kept, and a chart linked to a public copy is reviewed
 *   against the copy's current publication. The audit row (`chart.formulas.convert`) records the
 *   administrator who ran it.
 * - Never under an editing lock: a chart anyone holds open, its author too, is left as it is
 *   and listed (`locked`); the next run tries it again.
 * - Which formulas are old. A formula is in the old language when the old checker
 *   (`formulaProblems` of chart-formula-dg559.mjs) accepts it among the chart's columns: every
 *   head the old server stored passed that check. A formula the old checker refuses that the new
 *   grammar (`parse`) reads is already new and is never touched. One neither reads is a failure.
 *   The two overlap only on formulas of numbers, operators and value functions (`1 + 2`), which
 *   `storedFormulaFor` keeps as they are; the stored text of a converted formula is never old
 *   again, so a second run finds nothing to do (idempotent with no marker and no table).
 * - Proof before every write, on the chart's current data. BEFORE: the old language
 *   (chart-formula-dg559.mjs `computeRows`). AFTER: the chart's own reading of the new text
 *   (chart-formula.mjs `computeRows`, the new language evaluating the stored formulas). Equal:
 *   numbers equal (to 15 significant digits, the precision both languages keep), texts equal, both
 *   empty, or both errors (any code or words; an old empty cell the old language reported in
 *   `errors` counts as an error). A new error against an old value or a silent empty differs, as
 *   does an old error against a new value. Anything else fails the chart (`values-differ`, with the
 *   first differing cells); it keeps its old formulas. The dry run (`apply: false`) does exactly
 *   the same and writes nothing.
 * - A stored formula past the chart format's limit (`CHART_LIMITS.formula`) fails the chart
 *   (`too-long`).
 * - The new text keeps the old text byte for byte except the formula values, each replaced by a
 *   double-quoted YAML string; it must read back as the old data with only those formulas
 *   changed and pass the chart format. Otherwise the chart fails.
 * - Resumable: one transaction per chart, so a crash leaves each chart fully old or fully new;
 *   a re-run skips what is new and retries what failed.
 *
 * Pure apart from the port: the database side is `createChartConversionPort(store)`.
 */
import {
  isMap,
  isScalar,
  isSeq,
  parse as parseYaml,
  parseDocument,
} from "yaml";
import * as dg559 from "../../src/spec/chart-formula-dg559.mjs";
import {
  computeRows as newComputeRows,
  storedFormulaFor,
} from "../../src/spec/chart-formula.mjs";
import { CHART_LIMITS } from "../../src/spec/chart-schema.mjs";
import { loadChart } from "../../src/spec/chart-source.mjs";
import {
  convertChartFormula,
  parse as parseFormula,
} from "../../src/spec/formula/index.mjs";
import { StoreError } from "./store-errors.mjs";
// The revision hooks the hosted server runs on every save, registered for a process that writes
// through this job alone (the CLI): search text, editing lock, history digest and block pins.
// The repositories register the comment anchors and search hooks themselves.
import "./search-text.mjs";
import { refuseLockedRevision } from "./lock-services.mjs";
import "./revision-digest.mjs";
import "./block-pins.mjs";

/** The message of the one revision each converted chart gets. */
export const CONVERSION_MESSAGE =
  "Formulas moved to the Atlas formula language";
/** The audit action of that revision's write. */
export const CONVERSION_AUDIT_ACTION = "chart.formulas.convert";
/** Charts read per page while listing them. */
export const CONVERSION_PAGE = 200;
/** Differing cells listed per failed chart. */
const LISTED_CELLS = 10;

export class ConversionError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const isRecord = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
/** A computed column, as the old language and the chart format read one. */
const hasFormula = (column) =>
  isRecord(column) && column.formula !== undefined && column.formula !== null;

// ── Reading the stored chart ──────────────────────────────────────────────

/** `data` of the chart text as plain values, or null when the text holds none to convert. */
function readData(text) {
  let value;
  try {
    value = parseYaml(text, { prettyErrors: false });
  } catch {
    return null;
  }
  const data = isRecord(value) ? value.data : null;
  if (!isRecord(data) || !Array.isArray(data.columns)) return null;
  return {
    columns: data.columns,
    rows: Array.isArray(data.rows) ? data.rows : [],
  };
}

/**
 * Each column's formula sorted into `old` (the old checker accepts it), `new` (only the new
 * grammar reads it) or `unreadable` (neither does), with the old checker's words.
 */
function classify(columns) {
  const problems = new Map();
  for (const problem of dg559.formulaProblems(columns))
    if (!problems.has(problem.index)) problems.set(problem.index, problem);
  return columns.flatMap((column, index) => {
    if (!hasFormula(column)) return [];
    const formula = column.formula;
    if (typeof formula !== "string")
      return [
        {
          index,
          key: column.key,
          formula,
          state: "unreadable",
          why: "A formula is text.",
        },
      ];
    const problem = problems.get(index);
    if (!problem) return [{ index, key: column.key, formula, state: "old" }];
    if (parseFormula(formula).diagnostics.length === 0)
      return [{ index, key: column.key, formula, state: "new" }];
    return [
      {
        index,
        key: column.key,
        formula,
        state: "unreadable",
        why: problem.message,
      },
    ];
  });
}

// ── Writing the new text ──────────────────────────────────────────────────

/** The formula value nodes of `data.columns`, by column index. */
function formulaNodes(document) {
  const data = isMap(document.contents)
    ? document.contents.get("data", true)
    : null;
  const columns = isMap(data) ? data.get("columns", true) : null;
  const nodes = new Map();
  if (!isSeq(columns)) return nodes;
  columns.items.forEach((item, index) => {
    const node = isMap(item) ? item.get("formula", true) : null;
    if (node) nodes.set(index, node);
  });
  return nodes;
}

/**
 * `text` with the formula of each column index in `formulas` replaced in place by a
 * double-quoted YAML string (JSON's escapes are YAML's), everything else byte for byte; null
 * when it cannot be done safely (a formula that is no plain scalar, or a text that would not
 * read back as the same data with only those formulas changed).
 */
export function rewriteFormulas(text, formulas) {
  let document;
  try {
    document = parseDocument(text, { prettyErrors: false });
  } catch {
    return null;
  }
  if (document.errors.length > 0) return null;
  const nodes = formulaNodes(document);
  const edits = [];
  for (const [index, formula] of formulas) {
    const node = nodes.get(index);
    if (!isScalar(node) || !Array.isArray(node.range)) return null;
    if (node.type === "BLOCK_LITERAL" || node.type === "BLOCK_FOLDED")
      return null;
    edits.push({
      from: node.range[0],
      to: node.range[1],
      text: JSON.stringify(formula),
    });
  }
  edits.sort((a, b) => b.from - a.from);
  let out = text;
  for (const edit of edits)
    out = out.slice(0, edit.from) + edit.text + out.slice(edit.to);
  // Proof of the edit: the new text reads as the old data with exactly these formulas changed.
  let before, after;
  try {
    before = parseYaml(text, { prettyErrors: false });
    after = parseYaml(out, { prettyErrors: false });
  } catch {
    return null;
  }
  if (!isRecord(before?.data) || !Array.isArray(before.data.columns))
    return null;
  const expected = structuredClone(before);
  for (const [index, formula] of formulas)
    expected.data.columns[index].formula = formula;
  return JSON.stringify(after) === JSON.stringify(expected) ? out : null;
}

// ── The proof ─────────────────────────────────────────────────────────────

/** A number as both languages keep it: 15 significant digits, -0 as 0. */
const settled = (value) => Number(value.toPrecision(15)) + 0;

/** One computed cell of a table: `{ value, error }` (`error` true for a reported cell). */
const cellAt = (table, reported, row, at) => ({
  value: table.rows[row]?.[at] ?? null,
  error: reported.has(`${row}:${at}`),
});
const reportedOf = (errors) =>
  new Set(errors.map(({ row, column }) => `${row}:${column}`));

/** Whether the new cell keeps the old one (see the module's rules). */
function sameCell(before, after) {
  if (before.error || after.error) return Boolean(before.error && after.error);
  if (before.value === null || after.value === null)
    return before.value === after.value;
  if (typeof before.value === "number" && typeof after.value === "number")
    return settled(before.value) === settled(after.value);
  return before.value === after.value;
}

const shown = (cell) => (cell.error ? "(error)" : cell.value);

/**
 * The computed cells whose new value differs from the old one, row by row:
 * `{ differ: [{ column, row, before, after }], errorCells }` (`errorCells`: the old reported
 * cells, each a new error now).
 */
export function proofOf(columns, newColumns, rows) {
  const old = dg559.computeRows(columns, rows);
  const now = newComputeRows(newColumns, rows);
  const oldReported = reportedOf(old.errors);
  const newReported = reportedOf(now.errors);
  const differ = [];
  let errorCells = 0;
  rows.forEach((_, r) => {
    columns.forEach((column, at) => {
      if (!hasFormula(column)) return;
      const before = cellAt(old, oldReported, r, at);
      const after = cellAt(now, newReported, r, at);
      if (before.error && after.error) errorCells += 1;
      if (!sameCell(before, after))
        differ.push({
          column: column.key,
          row: r,
          before: shown(before),
          after: shown(after),
        });
    });
  });
  return { differ, errorCells };
}

// ── One chart ─────────────────────────────────────────────────────────────

/**
 * What the job does with one chart's head text: `{ action, ... }`.
 *
 * - `skip` (`reason`: `no-formulas`, `already-new` or `unchanged`): nothing to write.
 * - `fail` (`reason`, `message`, `columns`, `differ?`): left unchanged and listed.
 * - `convert`: `text` is the new head; `columns: [{ key, before, after, wrapped }]` (the
 *   changed ones; `wrapped` true where the chart's current data needs the stored form to guard
 *   empties or errors beyond the plain conversion, which is tried first), `wrapped` the keys of
 *   those, `errorCells` the old reported cells that are errors now.
 */
export function planChartConversion(text) {
  const data = readData(text);
  if (!data) return { action: "skip", reason: "no-formulas" };
  const { columns, rows } = data;
  const formulas = classify(columns);
  if (formulas.length === 0) return { action: "skip", reason: "no-formulas" };
  const fail = (reason, message, extra = {}) => ({
    action: "fail",
    reason,
    message,
    columns: formulas.map(({ key, formula, state }) => ({
      key,
      formula,
      state,
    })),
    ...extra,
  });
  const unreadable = formulas.find((item) => item.state === "unreadable");
  if (unreadable)
    return fail(
      "unreadable-formula",
      `Neither the old nor the new formula language reads the formula of ${unreadable.key}: ${unreadable.why}`,
    );
  const old = formulas.filter((item) => item.state === "old");
  const stored = old.map((item) => ({
    ...item,
    after: storedFormulaFor(item.formula),
  }));
  const notStored = stored.find((item) => item.after === null);
  if (notStored)
    return fail(
      "unreadable-formula",
      `The formula of ${notStored.key} has no form in the new language.`,
    );
  if (!stored.some((item) => item.after !== item.formula))
    return {
      action: "skip",
      reason: old.length === formulas.length ? "unchanged" : "already-new",
    };
  if (old.length !== formulas.length)
    return fail(
      "mixed-formulas",
      "The chart holds formulas in the old and the new language; convert it by hand.",
    );
  // The plain conversion first: it is what a person would write, and Excel's empties apply from
  // now on. Only when the chart's current data needs it (an empty cell the old language left
  // empty, an error it reported first) is the wrapped form stored, and the chart is listed.
  const plain = attempt(
    old.map((item) => ({
      ...item,
      after: convertChartFormula(item.formula).formula,
    })),
  );
  if (plain.action === "convert") return plain;
  return attempt(stored);

  function attempt(candidates) {
    const changed = candidates.filter((item) => item.after !== item.formula);
    const long = changed.find(
      (item) => item.after.length > CHART_LIMITS.formula,
    );
    if (long)
      return fail(
        "too-long",
        `The formula of ${long.key} in the new language has ${long.after.length} characters; the limit is ${CHART_LIMITS.formula}.`,
        { proposed: [{ key: long.key, formula: long.after }] },
      );
    const newText = rewriteFormulas(
      text,
      new Map(changed.map(({ index, after }) => [index, after])),
    );
    if (newText === null)
      return fail(
        "text-rewrite",
        "The formulas cannot be replaced in the text without changing anything else.",
      );
    const problems = loadChart(newText).diagnostics;
    if (problems.length > 0)
      return fail(
        "invalid-result",
        `The converted chart does not pass the chart format: ${problems
          .slice(0, 3)
          .map((p) => `${p.path ? `${p.path}: ` : ""}${p.message}`)
          .join(" ")}`,
      );
    const after = new Map(changed.map(({ index, after }) => [index, after]));
    const newColumns = columns.map((column, index) =>
      after.has(index) ? { ...column, formula: after.get(index) } : column,
    );
    let proof;
    try {
      proof = proofOf(columns, newColumns, rows);
    } catch (error) {
      return fail("proof-failed", error?.message ?? String(error));
    }
    const { differ, errorCells } = proof;
    if (differ.length > 0)
      return fail(
        "values-differ",
        `${differ.length} computed cell${differ.length === 1 ? "" : "s"} would change; the first is row ${differ[0].row + 1} of ${differ[0].column}.`,
        {
          proposed: changed.map(({ key, after: formula }) => ({
            key,
            formula,
          })),
          differ: differ.slice(0, LISTED_CELLS),
          differing: differ.length,
        },
      );
    const columnsOut = changed.map(({ key, formula, after: storedText }) => ({
      key,
      before: formula,
      after: storedText,
      wrapped: storedText !== convertChartFormula(formula).formula,
    }));
    return {
      action: "convert",
      text: newText,
      columns: columnsOut,
      wrapped: columnsOut.filter((c) => c.wrapped).map((c) => c.key),
      errorCells,
    };
  }
}

// ── The run ───────────────────────────────────────────────────────────────

/** The store's refusals that mean the chart moved on while the job read it. */
const RETRY_CODES = new Map([
  ["conflict", "changed-during-run"],
  ["precondition-failed", "changed-during-run"],
  ["locked", "locked"],
]);

/**
 * Runs the conversion over every chart through `port` (`createChartConversionPort`, or a stub):
 * `apply` writes, otherwise nothing is written (the proof run). `actorId` (an active Atlas
 * administrator) is required to write; the audit rows carry it, each revision its old head's author. Returns the
 * report (see `emptyReport`). `progress(entry)` is told each chart's outcome.
 */
export async function runChartFormulaConversion({
  port,
  apply = false,
  actorId = null,
  runId,
  progress = () => {},
  now = () => new Date(),
}) {
  if (typeof runId !== "string" || runId.length === 0)
    throw new ConversionError("usage", "runId is required.");
  if (apply) {
    if (typeof actorId !== "string" || !(await port.isAdministrator(actorId)))
      throw new ConversionError(
        "administrator-required",
        "--actor must be an active Atlas administrator (an Atlas administrator grant, not suspended).",
      );
  }
  const report = emptyReport({ apply, runId, startedAt: now().toISOString() });
  let after = null;
  for (;;) {
    const ids = await port.chartIds({ after, limit: CONVERSION_PAGE });
    for (const id of ids) {
      const entry = await convertOne({
        port,
        apply,
        actorId,
        runId,
        id,
      });
      record(report, entry);
      progress(entry);
    }
    if (ids.length < CONVERSION_PAGE) break;
    after = ids.at(-1);
  }
  report.finishedAt = now().toISOString();
  return report;
}

async function convertOne({ port, apply, actorId, runId, id }) {
  const head = await port.head(id);
  if (!head) return { id, outcome: "skipped", reason: "gone" };
  const base = { id, title: head.title, deleted: head.deleted };
  let plan;
  try {
    plan = planChartConversion(head.text);
  } catch (error) {
    plan = {
      action: "fail",
      reason: "plan-failed",
      message: error?.message ?? String(error),
    };
  }
  if (plan.action === "skip")
    return { ...base, outcome: "skipped", reason: plan.reason };
  if (plan.action === "fail")
    return { ...base, outcome: "failed", ...withoutAction(plan) };
  const converted = {
    ...base,
    outcome: "converted",
    fromRevisionId: head.revisionId,
    columns: plan.columns,
    wrapped: plan.wrapped,
    errorCells: plan.errorCells,
  };
  if (!apply) return converted;
  try {
    const revisionId = await port.appendHead({
      id,
      expectedRevisionId: head.revisionId,
      expectedVersion: head.version,
      text: plan.text,
      schemaVersion: head.schemaVersion,
      rendererVersion: head.rendererVersion,
      actorId,
      authorId: head.authorId,
      requestId: `chart-formula-conversion:${runId}`,
    });
    return { ...converted, revisionId };
  } catch (error) {
    const code =
      error instanceof StoreError || typeof error?.code === "string"
        ? error.code
        : null;
    const reason = RETRY_CODES.get(code) ?? "write-failed";
    return {
      ...base,
      outcome: "failed",
      reason,
      message:
        reason === "write-failed"
          ? `The revision could not be written (${code ?? "error"}).`
          : "The chart changed or is being edited; the next run tries it again.",
      columns: plan.columns,
    };
  }
}

const withoutAction = ({ action: _action, ...rest }) => rest;

/** The report of a run before any chart. */
export function emptyReport({ apply, runId, startedAt }) {
  return {
    run: runId,
    mode: apply ? "apply" : "dry-run",
    message: CONVERSION_MESSAGE,
    startedAt,
    finishedAt: null,
    counts: { charts: 0, converted: 0, wrapped: 0, skipped: 0, failed: 0 },
    skipped: { "no-formulas": 0, "already-new": 0, unchanged: 0, gone: 0 },
    errorCells: 0,
    converted: [],
    wrapped: [],
    failed: [],
  };
}

function record(report, entry) {
  report.counts.charts += 1;
  if (entry.outcome === "skipped") {
    report.counts.skipped += 1;
    report.skipped[entry.reason] = (report.skipped[entry.reason] ?? 0) + 1;
    return;
  }
  if (entry.outcome === "failed") {
    report.counts.failed += 1;
    const { outcome: _outcome, ...rest } = entry;
    report.failed.push(rest);
    return;
  }
  report.counts.converted += 1;
  report.errorCells += entry.errorCells;
  report.converted.push({
    id: entry.id,
    ...(entry.revisionId ? { revisionId: entry.revisionId } : {}),
    fromRevisionId: entry.fromRevisionId,
  });
  if (entry.wrapped.length > 0) {
    report.counts.wrapped += 1;
    report.wrapped.push({
      id: entry.id,
      title: entry.title,
      columns: entry.columns.filter((column) => column.wrapped),
    });
  }
}

/** The report as lines an operator reads; the JSON report holds every detail. */
export function formatConversionReport(report) {
  const { counts } = report;
  const lines = [
    `${report.mode === "apply" ? "Chart formula conversion" : "Chart formula conversion proof (dry run, nothing written)"}: run ${report.run}`,
    `Charts ${counts.charts}: converted ${counts.converted}, wrapped ${counts.wrapped}, skipped ${counts.skipped}, failed ${counts.failed}.`,
    `Skipped: ${Object.entries(report.skipped)
      .map(([reason, n]) => `${reason} ${n}`)
      .join(", ")}. Old reported cells now error values: ${report.errorCells}.`,
  ];
  for (const chart of report.wrapped)
    lines.push(
      `  wrapped ${chart.id}: ${chart.columns.map((c) => c.key).join(", ")}`,
    );
  for (const chart of report.failed)
    lines.push(`  failed ${chart.id}: ${chart.reason}: ${chart.message}`);
  return lines.join("\n");
}

// ── The database ──────────────────────────────────────────────────────────

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * The job's reads and its one write on the managed store (`createPostgresStore`). Every chart
 * document counts, in the Trash too (restoring one must not bring back the old language).
 */
export function createChartConversionPort(store) {
  return {
    async isAdministrator(actorId) {
      if (!UUID.test(actorId)) return false;
      return store.read(async (tx) => {
        const { rows } = await tx.query(
          "SELECT 1 FROM subjects WHERE id=$1 AND atlas_administrator AND suspended_at IS NULL AND eligibility_revoked_at IS NULL",
          [actorId],
        );
        return rows.length === 1;
      });
    },
    async chartIds({ after, limit }) {
      return store.read(async (tx) => {
        const { rows } = await tx.query(
          "SELECT id FROM documents WHERE kind='chart' AND ($1::uuid IS NULL OR id>$1) ORDER BY id LIMIT $2",
          [after, limit],
        );
        return rows.map((row) => row.id);
      });
    },
    async head(id) {
      return store.read(async (tx) => {
        const { rows } = await tx.query(
          "SELECT d.version::text AS version,d.head_revision_id,left(d.title,200) AS title,d.deleted_at IS NOT NULL AS deleted,r.source_bytes,r.schema_version,r.renderer_version,r.actor_id FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1 AND d.kind='chart'",
          [id],
        );
        const row = rows[0];
        if (!row) return null;
        return {
          revisionId: row.head_revision_id,
          version: row.version,
          title: row.title,
          deleted: row.deleted,
          text: Buffer.from(row.source_bytes).toString("utf8"),
          schemaVersion: row.schema_version,
          rendererVersion: row.renderer_version,
          authorId: row.actor_id,
        };
      });
    },
    async appendHead({
      id,
      expectedRevisionId,
      expectedVersion,
      text,
      schemaVersion,
      rendererVersion,
      actorId,
      authorId,
      requestId,
    }) {
      return store.transaction(async (tx) => {
        // The save's own lock hook spares the revision's actor, here the author; the conversion
        // waits for every live lock, the author's too (StoreError `locked`). The row lock first,
        // so no editing lock can be taken between the check and the append.
        await tx.documents.lockIds([id]);
        await refuseLockedRevision(tx, { documentId: id, actorId });
        const d = await tx.documents.append({
          documentId: id,
          expectedHeadRevisionId: expectedRevisionId,
          expectedVersion,
          revision: {
            sourceBytes: Buffer.from(text, "utf8"),
            // The old head's author (module header, Authorship). No review base: append derives
            // target and base as for any save without one.
            actorId: authorId,
            schemaVersion,
            rendererVersion,
            summary: CONVERSION_MESSAGE,
            kind: "edit",
            valid: true,
            diagnostics: [],
            dependencies: [],
          },
          audit: {
            actorId,
            action: CONVERSION_AUDIT_ACTION,
            requestId,
          },
        });
        return d.headRevisionId;
      });
    },
  };
}
