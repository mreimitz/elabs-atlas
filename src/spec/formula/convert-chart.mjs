/**
 * DG-596 (decision 48): the old chart formulas of DG-559 (`revenue / total(revenue, month)`) in
 * the Atlas formula language (`{revenue} / SUM(ALLROWS({revenue}, {month}))`). Pure and React
 * free. The old formula is read by the old language's own checker (`formulaProblems` of
 * `chart-formula-dg559.mjs`, kept for this and for charts not yet converted), then rewritten token
 * by token, keeping the author's spacing.
 */
import { formulaProblems } from "../chart-formula-dg559.mjs";
import { operatorOf, tokenize } from "./tokens.mjs";

/** The old functions of a column: the new function and whether `ALLROWS(…)` wraps the columns. */
const OF_COLUMN = {
  total: ["SUM", true],
  average: ["AVERAGE", true],
  running: ["RUNNING", false],
  previous: ["PREVIOUS", false],
  first: ["FIRSTVALUE", false],
};
const OF_VALUES = { round: "ROUND", abs: "ABS", min: "MIN", max: "MAX" };

/** A key no formula can contain, so a column of this name never clashes with it. */
const PROBE = "\u0001probe";

/**
 * @typedef {{ formula: string, exact: boolean, reason?: string, reads: string[] }} Converted
 *   `reads`: the columns the formula reads for its own row, in order; an empty cell in one of them
 *   used to make the result empty (see `wrapForEmpties`). The column of `running(x[, g])` is one:
 *   the old running sum was empty in a row whose own x was empty.
 */

/**
 * The formula in the new language. `exact` is false when the result may differ: an empty cell in
 * a column read for the row used to make the result empty and now counts as 0; the reason says
 * so. A formula the old language cannot read comes back unchanged with `exact: false`.
 * @param {string} old
 * @returns {Converted}
 */
export function convertChartFormula(old) {
  const text = String(old ?? "");
  const problem = formulaProblems([
    { key: PROBE, type: "number", formula: text },
  ]).find((item) => item.code === "bad-formula");
  if (problem)
    return {
      formula: text,
      exact: false,
      reason: `The old formula cannot be read: ${problem.message}`,
      reads: [],
    };
  const tokens = tokenize(text);
  /** @type {{ close: string, round: boolean, commas: number }[]} */
  const stack = [];
  const reads = [];
  let out = "";
  let at = 0;
  for (const token of tokens) {
    // The `(` of a call stands right after its name, whatever the author left between them.
    const pending = token.type === "open" && stack.at(-1)?.pending;
    if (!pending) out += text.slice(at, token.from);
    at = token.to;
    const inColumnCall = stack.length > 0 && stack.at(-1).column;
    if (token.type === "function") {
      const [name, wraps] = OF_COLUMN[token.text] ?? [];
      out += name ? (wraps ? `${name}(ALLROWS` : name) : OF_VALUES[token.text];
      stack.push({
        close: wraps ? ")" : "",
        round: token.text === "round",
        // `running(x)` was empty where this row's x is: x is read for the row, like a column.
        running: token.text === "running",
        commas: 0,
        column: Boolean(name),
        pending: true,
      });
      continue;
    }
    if (token.type === "open") {
      // The `(` of a call was announced by its function token.
      const top = stack.at(-1);
      if (top?.pending) top.pending = false;
      else
        stack.push({
          close: "",
          round: false,
          commas: 0,
          column: false,
          pending: false,
        });
      out += token.text;
      continue;
    }
    if (token.type === "close") {
      const top = stack.pop();
      if (top?.round && top.commas === 0) out += ", 0";
      out += `)${top?.close ?? ""}`;
      continue;
    }
    if (token.type === "comma") {
      if (stack.length > 0) stack.at(-1).commas += 1;
      out += token.text;
      continue;
    }
    if (token.type === "name") {
      out += `{${token.text}}`;
      const ownRow =
        !inColumnCall || (stack.at(-1).running && stack.at(-1).commas === 0);
      if (ownRow && !reads.includes(token.text)) reads.push(token.text);
      continue;
    }
    out += token.type === "operator" ? operatorOf(token.text) : token.text;
  }
  out += text.slice(at);
  const exact = reads.length === 0;
  return exact
    ? { formula: out, exact, reads }
    : {
        formula: out,
        exact,
        reads,
        reason:
          "An empty cell in a column the formula reads used to make the result empty; now it counts as 0. Wrap the formula for the empties to keep the old result.",
      };
}

/**
 * The formula wrapped to give an empty result where the old language did. One column alone:
 * `IF(ISBLANK({a}), "", formula)`. More tests: `IF(OR({a} = "", {b} = "", …), "", formula)`, where
 * a comparison passes an error on, so an error in any of them comes before an empty cell in
 * another, as in the old language. `guards`: further tests in the language (a whole column's
 * value that found nothing, say), joined after the columns'. Nothing to test: the formula
 * unchanged.
 * @param {string} formula  in the new language
 * @param {string[]} columnKeys
 * @param {string[]} [guards]
 * @returns {string}
 */
export function wrapForEmpties(formula, columnKeys, guards = []) {
  const keys = [...new Set(columnKeys)];
  const tests = [...keys.map((key) => `{${key}} = ""`), ...guards];
  if (tests.length === 0) return formula;
  if (tests.length === 1)
    return `IF(${keys.length === 1 ? `ISBLANK({${keys[0]}})` : tests[0]}, "", ${formula})`;
  return `IF(OR(${tests.join(", ")}), "", ${formula})`;
}
