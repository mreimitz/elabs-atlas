/**
 * DG-596 (M7): `guide` verb `formulas`, the Atlas formula language for an assistant: how a
 * formula is written and stored, where it applies, the checker's codes, and the function list.
 * The function list is the language's own export (`FORMULA_FUNCTIONS`), never a copy, so the
 * guide, the editors' help, `docs/formula-language.md` and the chart contract list one set.
 */
import {
  FORMULA_FUNCTIONS,
  NOT_AVAILABLE,
} from "../../../src/spec/formula/index.mjs";

/** The language in sentences: the stored form, references, operators, errors, places. */
const RULES = Object.freeze([
  "One formula language serves charts (computed columns), documents and stories (:calc) and whiteboards (:calc in a sticky, text or shape). It is Excel's syntax: English function names in capitals, `,` between arguments, `.` for decimals, no leading `=`.",
  "References are names in braces. In a chart `{revenue}` is this row's value of the column with that key; `ALLROWS({revenue})` is the whole column as a list, `ALLROWS({revenue}, {region})` the rows with this row's region. In a document or story `{VAT}` is a `:value[19 %]{name=\"VAT\"}` or a named `:calc` of the same document; on a whiteboard it is a named sticky, text or shape (its `name`) whose text is a number, a date or a single :calc. Names match case-insensitively.",
  'Operators, tightest first: unary -, % (postfix, 50% is 0.5), ^, * /, + -, & (joins text), comparisons = <> < > <= >=. Literals: numbers, "text" (a quote inside is written ""), TRUE and FALSE.',
  'In Markdown (documents, stories) and whiteboard text: `:calc[{Net} * (1 + {VAT})]{name="Gross" format=currency:CHF decimals=2}`; `:value[19 %]{name="VAT"}` names a typed value. Inside the brackets write `[`, `]` and `\\` with a backslash. A label stays on one line.',
  'Empty cells are 0 in arithmetic and "" in text, as in Excel. Dates are dates: a date plus a number is a date, a date minus a date is days. A list where one value is expected is #VALUE!.',
  "Errors are values (#DIV/0!, #VALUE!, #NUM!, #N/A, #NAME?, #REF!): a chart draws an error as an empty point and lists it in errors; a document, story or whiteboard shows — with the reason. A formula that cannot be read is reported, never thrown.",
  "Checker codes: bad-formula (cannot be read), unknown-function (not in the list; the message names the nearest), not-available (a name under notAvailable, with why), unknown-reference (a name in braces the place does not offer), order-function (RUNNING, PREVIOUS, FIRSTVALUE outside a chart; ALLROWS where there are no rows), circle (the calculation uses itself), wrong-arguments (too few or too many). Documents, stories and whiteboards add duplicate-name, missing-name, bad-name, bad-format, bad-decimals and empty-formula. document_validate, document_write, story and whiteboard report them as warnings; the save goes through and the calculation shows —.",
  "Chart formulas (chart write, addColumn and setColumn set.formula) are at most 1,000 characters. A formula in the old chart language (`revenue - cost`, `total(revenue)`) is refused with reason old-formula-syntax and the converted formula in suggestion: send the suggestion (given only when it reads the chart's columns and passes the column's own rules). A chart that holds an old formula, sent as a whole text or changed by operations, is saved with an old-formula-syntax warning instead.",
  "Only the functions below exist; `availableIn` says where each one works. Every other name is unknown-function.",
]);

export const FORMULA_GUIDE = Object.freeze({
  rules: RULES,
  functions: Object.freeze(
    FORMULA_FUNCTIONS.map(({ name, group, signature, meaning, availableIn }) =>
      Object.freeze({ name, group, signature, meaning, availableIn }),
    ),
  ),
  notAvailable: NOT_AVAILABLE,
});
