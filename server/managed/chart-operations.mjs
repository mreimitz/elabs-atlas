import {
  NEW_PART_WIDTHS,
  heightParts,
  landPart,
  partRows,
} from "../../src/chart/chart-arrange.mjs";
import {
  addPart,
  addStep,
  editFailed,
  movePart,
  moveSizeRow,
  moveStep,
  newPart,
  partWidths,
  removePart,
  removeStep,
  renameStep,
  resetSize,
  setPart,
  setParts,
  setSizeRow,
  setStepNarration,
  setStepState,
  setTextShown,
  setTextSlot,
} from "../../src/chart/chart-edit.mjs";
import { editChartText } from "../../src/chart/chart-text.mjs";
import { CHART_SIZES, PART_HEIGHTS } from "../../src/spec/chart-schema.mjs";
import { isCardChart, loadChart } from "../../src/spec/chart-source.mjs";

/**
 * DG-562 (MCP slice): structured changes to one chart text, applied in order to the text of the
 * revision the caller read. Pure: no store, no actor. Every operation calls the edit the chart
 * editor makes (src/chart/chart-edit.mjs, and chart-arrange.mjs for a place among the parts), so
 * a client and a person get the same result and the same refusals, and the result is written
 * into the text as the editor writes it (comments and untouched lines stay).
 *
 * The chart is valid after every operation; the first that cannot be applied refuses the whole
 * list and nothing changes. Operations (at most CHART_OPERATIONS_MAX; numbers count from 0):
 *
 * - `{op: "setText", slot, text?, show?}`: a frame text (headline, subheader, note, source,
 *   byline, description) and whether it shows; `download` and `logo` take `show` only.
 * - `{op: "addPart", part, row?, at?, index?}`: a new part, `part` as the format writes it
 *   (`kind` required, `text` for a text part, `id` optional). In a drawn chart `row` puts it in a
 *   row of its own above that row (below the last when `row` is the number of rows), `row` with
 *   `at` into that row before its part number `at`; without a row it goes where the editor adds
 *   it. In a card chart `index` is its place in the list (last when absent).
 * - `{op: "setPart", id, set}`: fields of a part; null takes back `form` or `series`, and
 *   `height` is the height of its whole row.
 * - `{op: "movePart", id, row, at?}` (drawn) or `{op: "movePart", id, index}` (cards).
 * - `{op: "removePart", id}`.
 * - `{op: "setSizeRow", size, id, fit}`: at the size `column` or `phone`, the row of the part
 *   `beside`, `stacked` or `auto`. `{op: "moveSizeRow", size, id, by}`: that row one place up
 *   (-1) or down (1). `{op: "resetSize", size}`: the automatic arrangement again.
 * - `{op: "addStep", step, index?}`, `{op: "setStep", id, set}`: `title`, `narration`, `marks`,
 *   `emphasis`, `panels`, `focus`, `series` and `period` of a step (null: as the chart has it; no
 *   focus; all of the data). A step of a card chart has `title`, `narration` and `focus`.
 * - `{op: "moveStep", id, index}`, `{op: "removeStep", id}`.
 */

/** The most operations one write or validate applies. */
export const CHART_OPERATIONS_MAX = 32;
/** What each operation takes besides `op`; the keys are the operation names. */
export const CHART_OPERATION_ARGUMENTS = Object.freeze({
  setText: ["slot", "text", "show"],
  addPart: ["part", "row", "at", "index"],
  setPart: ["id", "set"],
  movePart: ["id", "row", "at", "index"],
  removePart: ["id"],
  setSizeRow: ["size", "id", "fit"],
  moveSizeRow: ["size", "id", "by"],
  resetSize: ["size"],
  addStep: ["step", "index"],
  setStep: ["id", "set"],
  moveStep: ["id", "index"],
  removeStep: ["id"],
});
/** The operation names, in the order the contract lists them. */
export const CHART_OPERATION_NAMES = Object.freeze(
  Object.keys(CHART_OPERATION_ARGUMENTS),
);
/** What a row can be set to at a narrow size. */
export const CHART_ROW_FITS = Object.freeze(["auto", "beside", "stacked"]);
/** Diagnostics listed with an operation the format refuses. */
const DIAGNOSTICS_MAX = 10;

const STEP_STATE = Object.freeze([
  "marks",
  "emphasis",
  "panels",
  "focus",
  "series",
  "period",
]);
const STEP_FIELDS = Object.freeze(["title", "narration", ...STEP_STATE]);
const CARD_STEP_FIELDS = Object.freeze(["title", "narration", "focus"]);

const isPlainObject = (value) =>
  value !== null &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  Object.getPrototypeOf(value) === Object.prototype;

class OperationRefusal extends Error {
  constructor(reason, message, diagnostics) {
    super(message);
    this.reason = reason;
    this.diagnostics = diagnostics;
  }
}

const refuse = (reason, message) => {
  throw new OperationRefusal(reason, message);
};

/** The edited chart, or the refusal with what the format says about it. */
function done(result) {
  if (!editFailed(result)) return result.chart;
  throw new OperationRefusal(
    "invalid",
    result.diagnostics[0].message,
    result.diagnostics.slice(0, DIAGNOSTICS_MAX),
  );
}

const quoted = (value) => JSON.stringify(String(value).slice(0, 64));

/** The place of the part or step `id` in its list. */
function find(chart, list, id) {
  const index = chart[list].findIndex((item) => item.id === id);
  if (typeof id !== "string" || index < 0)
    refuse(
      "not-found",
      `the chart has no ${list === "parts" ? "part" : "step"} ${quoted(id)}.`,
    );
  return index;
}

function oneOf(name, value, allowed) {
  if (!allowed.includes(value))
    refuse("bad-argument", `${name} must be one of ${allowed.join(", ")}.`);
  return value;
}

function wholeNumber(name, value, max) {
  if (!Number.isInteger(value) || value < 0 || value > max)
    refuse("bad-argument", `${name} must be a whole number from 0 to ${max}.`);
  return value;
}

/** A mapping with at least one field, every one of them in `allowed` (when given). */
function fields(name, value, allowed) {
  if (!isPlainObject(value) || Object.keys(value).length === 0)
    refuse("bad-argument", `${name} must be a mapping with the fields to set.`);
  const stray = allowed && Object.keys(value).find((k) => !allowed.includes(k));
  if (stray !== undefined)
    refuse(
      "bad-argument",
      `${name} has no field ${quoted(stray)}; it takes ${allowed.join(", ")}.`,
    );
  return value;
}

/** A new ID the caller chose: not in use yet (its shape is the format's to check). */
function newId(chart, id) {
  if (typeof id !== "string") refuse("bad-argument", "id must be a text.");
  const taken = [...chart.marks, ...chart.parts, ...chart.steps];
  if (taken.some((item) => item.id === id))
    refuse("duplicate-id", `the chart already uses the ID ${quoted(id)}.`);
  return id;
}

// ---------------------------------------------------------------- parts

/** The place `row` and `at` name in a drawn chart; null when neither is given. */
function placeOf(chart, op) {
  if (op.index !== undefined)
    refuse("bad-argument", "a drawn chart takes row (and at), not index.");
  if (op.row === undefined) {
    if (op.at !== undefined) refuse("bad-argument", "at needs row.");
    return null;
  }
  const rows = partRows(chart.parts);
  if (op.at === undefined)
    return { kind: "row", row: wholeNumber("row", op.row, rows.length) };
  const row = wholeNumber("row", op.row, rows.length - 1);
  return {
    kind: "beside",
    row,
    at: wholeNumber("at", op.at, rows[row].length),
  };
}

function cardIndex(op, max) {
  if (op.row !== undefined || op.at !== undefined)
    refuse("bad-argument", "a card chart takes index, not row and at.");
  return op.index === undefined
    ? undefined
    : wholeNumber("index", op.index, max);
}

/** The parts with `part` at `place`, as the editor lands it. */
function landed(chart, place, part) {
  const parts = landPart(chart.parts, place, part);
  if (!parts)
    refuse(
      "no-room",
      "the part cannot stand there: it is there already, or the row or the chart has no room (six parts in three rows).",
    );
  return done(setParts(chart, parts));
}

/** Fields of a part, as setPart and a new part take them; `height` goes to the whole row. */
function withFields(chart, id, set) {
  const { height, ...patch } = set;
  let next = chart;
  if (Object.keys(patch).length > 0) next = done(setPart(next, id, patch));
  if (height === undefined) return next;
  if (next.parts.find((part) => part.id === id).kind !== "chart")
    refuse("bad-argument", "only a chart part has a height.");
  oneOf("height", height, PART_HEIGHTS);
  return done(setParts(next, heightParts(next.parts, id, height)));
}

/** A new part of a drawn chart, before its fields besides the width are set. */
function drawnPart(chart, op, kind, width) {
  const place = placeOf(chart, op);
  if (place) {
    const start =
      width ?? NEW_PART_WIDTHS[kind][place.kind === "row" ? "row" : "beside"];
    const part = newPart(chart, kind, start);
    return { next: landed(chart, place, part), id: part.id };
  }
  const before = new Set(chart.parts.map((part) => part.id));
  if (width === undefined || kind === "chart") {
    const next = done(addPart(chart, kind, { width }));
    return { next, id: next.parts.find((part) => !before.has(part.id)).id };
  }
  // A width of its own: the part goes to the editor's place and nothing makes room for it.
  const first = chart.parts.findIndex((part) => part.kind === "chart");
  const part = newPart(chart, kind, width);
  const next = done(
    setParts(
      chart,
      chart.parts.toSpliced(kind === "figure" ? first : first + 1, 0, part),
    ),
  );
  return { next, id: part.id };
}

function cardPart(chart, op, kind, measure) {
  const index = cardIndex(op, chart.parts.length);
  const next = done(
    addPart(chart, kind, measure === undefined ? {} : { measure }),
  );
  const part = next.parts.at(-1);
  if (index === undefined) return { next, id: part.id };
  return {
    next: done(movePart(next, part.id, index - (next.parts.length - 1))),
    id: part.id,
  };
}

// ---------------------------------------------------------------- steps

/** The fields of a step, checked as far as the edits need; the format checks the rest. */
function stepFields(chart, name, value, extra = []) {
  const set = fields(name, value, [
    ...extra,
    ...(isCardChart(chart) ? CARD_STEP_FIELDS : STEP_FIELDS),
  ]);
  for (const key of ["title", "narration", "focus"])
    if (
      set[key] !== undefined &&
      set[key] !== null &&
      typeof set[key] !== "string"
    )
      refuse("bad-argument", `${key} must be a text.`);
  const { marks, emphasis, panels, series, period } = set;
  if (
    (marks ?? null) !== null &&
    !(Array.isArray(marks) && marks.every((id) => typeof id === "string"))
  )
    refuse("bad-argument", "marks must be a list of mark IDs.");
  if ((emphasis ?? null) !== null && !isPlainObject(emphasis))
    refuse("bad-argument", "emphasis must be a mapping with a mode.");
  if ((panels ?? null) !== null && panels !== "off" && !isPlainObject(panels))
    refuse("bad-argument", 'panels must be a mapping or "off".');
  if (
    (series ?? null) !== null &&
    !(Array.isArray(series) && series.every((key) => typeof key === "string"))
  )
    refuse("bad-argument", "series must be a list of series names.");
  if ((period ?? null) !== null && !isPlainObject(period))
    refuse("bad-argument", "period must be a mapping with from, to or both.");
  const state = Object.fromEntries(
    STEP_STATE.filter((key) => set[key] !== undefined).map((key) => [
      key,
      set[key],
    ]),
  );
  return { set, state };
}

const OPERATIONS = {
  setText(chart, op) {
    oneOf("slot", op.slot, Object.keys(chart.text));
    if (op.text === undefined && op.show === undefined)
      refuse("bad-argument", "give text, show or both.");
    if (op.text !== undefined && typeof op.text !== "string")
      refuse("bad-argument", "text must be a text.");
    if (op.show !== undefined && typeof op.show !== "boolean")
      refuse("bad-argument", "show must be true or false.");
    let next = chart;
    if (op.text !== undefined) next = done(setTextSlot(next, op.slot, op.text));
    if (op.show !== undefined)
      next = done(setTextShown(next, op.slot, op.show));
    return next;
  },

  addPart(chart, op) {
    const { kind, id, ...set } = fields("part", op.part);
    const cards = isCardChart(chart);
    oneOf(
      "part.kind",
      kind,
      cards ? ["card", "text"] : ["figure", "chart", "text"],
    );
    if (set.width !== undefined)
      oneOf("part.width", set.width, partWidths(kind));
    if (kind === "text" && typeof set.text !== "string")
      refuse("bad-argument", "a text part needs its text.");
    const wanted = id === undefined ? undefined : newId(chart, id);
    const { width, ...rest } = set;
    const made = cards
      ? cardPart(chart, op, kind, set.measure)
      : drawnPart(chart, op, kind, width);
    // A figure the caller chose is about the first series unless it names one.
    if (kind === "figure" && rest.value !== undefined) rest.series ??= null;
    const next = withFields(made.next, made.id, cards ? set : rest);
    return wanted === undefined
      ? next
      : done(
          setParts(
            next,
            next.parts.map((part) =>
              part.id === made.id ? { ...part, id: wanted } : part,
            ),
          ),
        );
  },

  setPart(chart, op) {
    find(chart, "parts", op.id);
    return withFields(chart, op.id, fields("set", op.set));
  },

  movePart(chart, op) {
    const from = find(chart, "parts", op.id);
    if (isCardChart(chart)) {
      const index = cardIndex(op, chart.parts.length - 1);
      if (index === undefined) refuse("bad-argument", "give index.");
      return done(movePart(chart, op.id, index - from));
    }
    const place = placeOf(chart, op);
    if (!place) refuse("bad-argument", "give row, and at for a place in it.");
    return landed(chart, place, chart.parts[from]);
  },

  removePart(chart, op) {
    find(chart, "parts", op.id);
    return done(removePart(chart, op.id));
  },

  setSizeRow(chart, op) {
    oneOf("size", op.size, CHART_SIZES);
    find(chart, "parts", op.id);
    oneOf("fit", op.fit, CHART_ROW_FITS);
    return done(
      setSizeRow(chart, op.size, op.id, op.fit === "auto" ? null : op.fit),
    );
  },

  moveSizeRow(chart, op) {
    oneOf("size", op.size, CHART_SIZES);
    find(chart, "parts", op.id);
    oneOf("by", op.by, [-1, 1]);
    const next = done(moveSizeRow(chart, op.size, op.id, op.by));
    if (JSON.stringify(next.sizes) === JSON.stringify(chart.sizes))
      refuse("no-room", "the row is already first or last at that size.");
    return next;
  },

  resetSize(chart, op) {
    oneOf("size", op.size, CHART_SIZES);
    return done(resetSize(chart, op.size));
  },

  addStep(chart, op) {
    const { set, state } = stepFields(chart, "step", op.step, ["id"]);
    const last = chart.steps.length;
    const index =
      op.index === undefined ? last : wholeNumber("index", op.index, last);
    const next = done(
      addStep(chart, state, {
        title: set.title ?? undefined,
        narration: set.narration ?? undefined,
        id: set.id === undefined ? undefined : newId(chart, set.id),
      }),
    );
    return index === last
      ? next
      : done(moveStep(next, next.steps.at(-1).id, index - last));
  },

  setStep(chart, op) {
    find(chart, "steps", op.id);
    const { set, state } = stepFields(chart, "set", op.set);
    let next = chart;
    if (set.title !== undefined)
      next = done(renameStep(next, op.id, set.title ?? ""));
    if (set.narration !== undefined)
      next = done(setStepNarration(next, op.id, set.narration ?? ""));
    if (Object.keys(state).length > 0)
      next = done(setStepState(next, op.id, state));
    return next;
  },

  moveStep(chart, op) {
    const from = find(chart, "steps", op.id);
    const to = wholeNumber("index", op.index, chart.steps.length - 1);
    return done(moveStep(chart, op.id, to - from));
  },

  removeStep(chart, op) {
    find(chart, "steps", op.id);
    return done(removeStep(chart, op.id));
  },
};

const refused = (reason, message) => ({
  ok: false,
  index: null,
  op: null,
  reason,
  message,
});

/**
 * `operations` applied in order to the chart `text`: `{ok: true, text}`, or `{ok: false, index,
 * op, reason, message, diagnostics?}` for the first that cannot be applied. Reasons: `unknown-op`,
 * `bad-argument`, `not-found`, `duplicate-id`, `no-room`, `invalid` (the format refuses the chart
 * it would leave, with its `diagnostics`) and `unreadable` (the text is no valid chart). Never
 * throws on user input.
 */
export function applyChartOperations(text, operations) {
  if (!Array.isArray(operations) || operations.length === 0)
    return refused(
      "bad-argument",
      "operations must be a list of at least one operation.",
    );
  if (operations.length > CHART_OPERATIONS_MAX)
    return refused(
      "bad-argument",
      `At most ${CHART_OPERATIONS_MAX} operations per call.`,
    );
  const { chart: before } = loadChart(text);
  if (!before)
    return refused(
      "unreadable",
      "The revision's text is not a valid chart: send the whole text instead.",
    );
  let chart = before;
  for (const [index, op] of operations.entries()) {
    const name = isPlainObject(op) ? op.op : undefined;
    try {
      if (typeof name !== "string" || !Object.hasOwn(OPERATIONS, name))
        refuse(
          "unknown-op",
          `op must be one of ${CHART_OPERATION_NAMES.join(", ")}.`,
        );
      const { op: _op, ...given } = op;
      const takes = CHART_OPERATION_ARGUMENTS[name];
      const stray = Object.keys(given).find((key) => !takes.includes(key));
      if (stray !== undefined)
        refuse(
          "bad-argument",
          `${name} has no argument ${quoted(stray)}; it takes ${takes.join(", ")}.`,
        );
      chart = OPERATIONS[name](chart, op);
    } catch (error) {
      if (!(error instanceof OperationRefusal)) throw error;
      return {
        ok: false,
        index,
        op: typeof name === "string" ? name.slice(0, 64) : null,
        reason: error.reason,
        message: `Operation ${index}: ${error.message}`,
        ...(error.diagnostics ? { diagnostics: error.diagnostics } : {}),
      };
    }
  }
  return {
    ok: true,
    text: editChartText(text, before, chart, { loaded: true }),
  };
}
