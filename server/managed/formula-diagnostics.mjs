/**
 * DG-596 (M7): the formula problems of a text, as the MCP answers report them. Pure; never
 * throws.
 *
 * Documents and stories (`:value`, `:calc` in Markdown) and whiteboards (`:calc` in a sticky,
 * text or shape, `name` on them) are checked as their editors check them: the same reader
 * (`analyzeText`, `calculateBoard`) and the same checker. A problem is a warning, never an
 * error: a save with a broken calculation goes through, as the browser's does, and the reader
 * sees "—" where its result belongs. The warnings live only in MCP answers; nothing stores them,
 * so the API's diagnostic codes stay as they are.
 */
import { analyzeText } from "../../src/spec/document-formulas.mjs";
import {
  calcNames,
  calculateBoard,
  dependsOnName,
  findCalcs,
} from "../../src/spec/whiteboard-formulas.mjs";
import {
  isOldFormula,
  oldFormulaSuggestion,
} from "../../src/spec/chart-formula.mjs";
import { checkText } from "../../src/spec/formula/index.mjs";

/** Which key of each whiteboard object type holds the text a calculation sits in. */
const TEXT_KEY = Object.freeze({
  sticky: "text",
  text: "text",
  shape: "label",
});

/** At most this many formula warnings for one text; the rest are counted out. */
export const FORMULA_WARNINGS_MAX = 50;

const fold = (name) => String(name).trim().toLowerCase();

const has = (text) =>
  typeof text === "string" &&
  (text.includes(":calc[") || text.includes(":value["));

/**
 * The formula warnings of a document's or a story's Markdown (`kind` "document" or "story"):
 * `{ stage: "dialect", code, severity: "warning", path: "", message, range: [from, to] }`, the
 * shape of the document diagnostics (`range` offsets into `markdown`).
 */
export function markdownFormulaWarnings(markdown, kind = "document") {
  if (!has(markdown)) return [];
  try {
    const { diagnostics } = analyzeText(markdown, { kind });
    return diagnostics.slice(0, FORMULA_WARNINGS_MAX).map((item) => ({
      stage: "dialect",
      code: item.code,
      severity: "warning",
      path: "",
      message: item.message,
      range: [item.from, item.to],
    }));
  } catch {
    return [];
  }
}

/** The line (1-based) and column of `offset` in `text`. */
function lineAndColumn(text, offset) {
  const before = text.slice(0, Math.max(0, offset));
  const lines = before.split("\n");
  return { line: lines.length, column: lines.at(-1).length + 1 };
}

/**
 * The formula warnings of a story's Markdown in the story diagnostics' shape:
 * `{ code, severity: "warn", stage: "dialect", slide: null, region: null, element: null,
 * range: {line, column}, message }`.
 */
export function storyFormulaWarnings(markdown) {
  return markdownFormulaWarnings(markdown, "story").map((item) => ({
    code: item.code,
    severity: "warn",
    stage: "dialect",
    slide: null,
    region: null,
    element: null,
    range: lineAndColumn(markdown, item.range[0]),
    message: item.message,
  }));
}

/**
 * The formula warnings of a whiteboard's objects (the board `loadWhiteboard` read): every
 * `:calc[...]` checked with the names the board offers, as the board's calculation card checks
 * it, in the whiteboard diagnostics' shape `{ code, severity: "warning", path, message }`
 * (`path` the object's text key, `objects[3].text`).
 */
export function whiteboardFormulaWarnings(objects) {
  if (!Array.isArray(objects)) return [];
  try {
    const out = [];
    let model = null;
    // The board's names once (an object's own name is dropped per object below).
    let boardNames = null;
    let boardKnown = null;
    for (const [index, object] of objects.entries()) {
      const key = TEXT_KEY[object?.type];
      const text = key ? object[key] : undefined;
      if (typeof text !== "string" || !text.includes(":calc[")) continue;
      model ??= calculateBoard(objects);
      const self =
        typeof object.name === "string" && object.name.trim() !== ""
          ? object.name
          : undefined;
      boardNames ??= calcNames(objects);
      boardKnown ??= new Set(boardNames.map(({ key }) => fold(key)));
      const own = self === undefined ? null : fold(self.trim());
      const names =
        own === null
          ? boardNames
          : boardNames.filter(({ key }) => fold(key) !== own);
      // The board reads a name case-insensitively (`{rate}` reads Rate), so only a name no
      // object holds is unknown.
      const isKnown = (name) => name !== own && boardKnown.has(name);
      const context = {
        kind: "whiteboard",
        names,
        self,
        dependsOn: self
          ? (name) => dependsOnName(model, name, self)
          : undefined,
      };
      for (const calc of findCalcs(text)) {
        const { diagnostics } = checkText(calc.formula, context);
        const errors = diagnostics.filter(
          (item) =>
            item.severity === "error" &&
            !(
              item.code === "unknown-reference" &&
              isKnown(
                fold(
                  calc.formula
                    .slice(item.from, item.to)
                    .replace(/^\{|\}$/g, ""),
                ),
              )
            ),
        );
        const problems =
          calc.formula.trim() === ""
            ? [{ code: "empty-formula", message: "The calculation is empty." }]
            : errors;
        for (const problem of problems) {
          out.push({
            code: problem.code,
            severity: "warning",
            path: `objects[${index}].${key}`,
            message: problem.message,
          });
          if (out.length >= FORMULA_WARNINGS_MAX) return out;
        }
      }
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * The warnings of a chart's column formulas (the chart `loadChart` read): one
 * `old-formula-syntax` for each formula written in the DG-559 language, which still draws until
 * the stored charts are converted, so a whole `text` carrying one is not refused. It carries
 * `suggestion`, the same calculation in the formula language, when that reads the chart's columns.
 * `{ code, severity: "warning", path, message, suggestion? }`; never stored.
 */
export function chartFormulaWarnings(chart) {
  const columns = chart?.data?.columns;
  if (!Array.isArray(columns)) return [];
  try {
    const out = [];
    for (const [index, column] of columns.entries()) {
      if (typeof column?.formula !== "string" || !isOldFormula(column.formula))
        continue;
      const suggestion = oldFormulaSuggestion(column.formula, columns, index);
      out.push({
        code: "old-formula-syntax",
        severity: "warning",
        path: `data.columns[${index}].formula`,
        message:
          suggestion === null
            ? "The formula is written in the old chart language; formulas now use the Atlas formula language (Excel syntax, columns in braces). It still draws until converted."
            : `The formula is written in the old chart language; formulas now use the Atlas formula language (Excel syntax, columns in braces). It still draws until converted; ${JSON.stringify(suggestion)} is the same calculation (suggestion).`,
        ...(suggestion === null ? {} : { suggestion }),
      });
    }
    return out;
  } catch {
    return [];
  }
}
