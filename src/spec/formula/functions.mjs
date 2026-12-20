/**
 * DG-596: the function list of the Atlas formula language, version 1: the one source for the
 * checker, the editors' help, the documentation and MCP. Only these functions exist; the names in
 * `NOT_AVAILABLE` are known and refused with a reason. Pure data, React free.
 */

/**
 * @typedef {"number"|"text"|"date"|"boolean"|"any"|"list"|"condition"|"column"} ParamKind
 *   `condition` takes a yes-or-no value; `column` takes a name in braces, as `ALLROWS({Cost})`.
 * @typedef {"chart"|"table"|"document"|"story"|"whiteboard"} AssetKind
 * @typedef {{ name: string, kind: ParamKind, optional?: boolean, repeat?: boolean }} Param
 *   A `repeat` parameter and the `repeat` parameters after it are written again and again as a
 *   group (`IFS(condition1, value1, [condition2, value2], …)`).
 * @typedef {{
 *   name: string, group: string, signature: string, params: Param[], minArgs: number,
 *   maxArgs: number, meaning: string, example: string,
 *   returns: ParamKind, availableIn: AssetKind[], pairs?: boolean
 * }} FormulaFunction
 *   `pairs`: the repeating arguments come as whole groups (an even count for `IFS`).
 */

/** @type {readonly AssetKind[]} */
export const ASSET_KINDS = Object.freeze([
  "chart",
  "table",
  "document",
  "story",
  "whiteboard",
]);

/**
 * `"name:kind"` per parameter, `?` after it when optional, `...` when it repeats.
 * @returns {FormulaFunction}
 */
function define(name, group, spec, meaning, example, returns, options = {}) {
  /** @type {Param[]} */
  const params = spec
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const repeat = part.endsWith("...");
      const bare = repeat ? part.slice(0, -3) : part;
      const optional = bare.endsWith("?");
      const [paramName, kind] = (optional ? bare.slice(0, -1) : bare).split(
        ":",
      );
      /** @type {Param} */
      const param = { name: paramName, kind: /** @type {ParamKind} */ (kind) };
      if (optional) param.optional = true;
      if (repeat) param.repeat = true;
      return param;
    });
  const firstRepeat = params.findIndex((param) => param.repeat);
  const required = params.filter((param) => !param.optional).length;
  const repeating = firstRepeat >= 0;
  const maxArgs = repeating ? Infinity : params.length;
  const shown = (param, number) =>
    param.repeat && number ? `${param.name}${number}` : param.name;
  const parts = [];
  params.forEach((param, index) => {
    if (repeating && index >= firstRepeat) return;
    parts.push(param.optional ? `[${shown(param)}]` : shown(param));
  });
  if (repeating) {
    const group = params.slice(firstRepeat);
    parts.push(group.map((param) => shown(param, 1)).join(", "));
    parts.push(`[${group.map((param) => shown(param, 2)).join(", ")}]`, "…");
  }
  return {
    name,
    group,
    signature: options.signature ?? `${name}(${parts.join(", ")})`,
    params,
    minArgs: options.minArgs ?? required,
    maxArgs,
    meaning,
    example,
    returns,
    availableIn: options.availableIn ?? [...ASSET_KINDS],
    ...(options.pairs ? { pairs: true } : {}),
  };
}

const IN_TABLES = ["chart", "table"];
const IN_CHARTS = ["chart"];

/**
 * DG-583: the functions `to-sql.mjs` translates to PostgreSQL, each proven to give the JavaScript
 * answer on the conformance fixtures (scripts/integration/formula-to-sql-conformance.test.mjs).
 */
const SQL_FUNCTIONS = new Set([
  "IF",
  "IFS",
  "AND",
  "OR",
  "NOT",
  "ISBLANK",
  "SUM",
  "AVERAGE",
  "MIN",
  "MAX",
  "COUNT",
  "COUNTA",
  "ROUND",
  "ROUNDUP",
  "ROUNDDOWN",
  "INT",
  "ABS",
  "MOD",
  "POWER",
  "CONCAT",
  "LEFT",
  "RIGHT",
  "MID",
  "LEN",
  "UPPER",
  "LOWER",
  "TRIM",
  "SUBSTITUTE",
  "TODAY",
  "DATE",
  "YEAR",
  "MONTH",
  "DAY",
  "DAYS",
  "EDATE",
  "ALLROWS",
]);

/** The functions of version 1, by group, in the order the function list shows them. */
export const FORMULA_FUNCTIONS = Object.freeze(
  [
    // Logic
    define(
      "IF",
      "Logic",
      "condition:condition, value_if_true:any, value_if_false:any?",
      "One value when the condition is true, another when it is not.",
      'IF({Status} = "Done", "✓", "")',
      "any",
    ),
    define(
      "IFS",
      "Logic",
      "condition:condition..., value:any...",
      "The value of the first condition that is true.",
      'IFS({Risk} >= 3, "High", {Risk} = 2, "Medium", TRUE, "Low")',
      "any",
      { pairs: true },
    ),
    define(
      "AND",
      "Logic",
      "condition:condition...",
      "True when every condition is true.",
      'AND({Due} < TODAY(), {Status} <> "Done")',
      "boolean",
    ),
    define(
      "OR",
      "Logic",
      "condition:condition...",
      "True when at least one condition is true.",
      'OR({Status} = "Blocked", {Risk} >= 3)',
      "boolean",
    ),
    define(
      "NOT",
      "Logic",
      "condition:condition",
      "True becomes false and false becomes true.",
      'NOT({Status} = "Done")',
      "boolean",
    ),
    define(
      "XOR",
      "Logic",
      "condition:condition...",
      "True when an odd number of conditions are true.",
      "XOR({A} > 0, {B} > 0)",
      "boolean",
    ),
    define(
      "SWITCH",
      "Logic",
      "expression:any, value:any..., result:any...",
      "The result next to the first value that equals the expression; a last single value is the answer when none does.",
      'SWITCH({Size}, "S", 1, "M", 2, 0)',
      "any",
      {
        signature:
          "SWITCH(expression, value1, result1, [value2, result2], …, [default])",
        minArgs: 3,
      },
    ),
    define(
      "IFERROR",
      "Logic",
      "value:any, value_if_error:any",
      "The value, or another one when it is an error such as #DIV/0!.",
      "IFERROR({Spent} / {Budget}, 0)",
      "any",
    ),
    define(
      "IFNA",
      "Logic",
      "value:any, value_if_na:any",
      "The value, or another one when it is #N/A.",
      'IFNA({Match}, "none")',
      "any",
    ),
    define(
      "ISBLANK",
      "Logic",
      "value:any",
      "True when the value is empty.",
      "ISBLANK({Due})",
      "boolean",
    ),
    define(
      "ISNUMBER",
      "Logic",
      "value:any",
      "True when the value is a number.",
      "ISNUMBER({Rate})",
      "boolean",
    ),
    define(
      "ISTEXT",
      "Logic",
      "value:any",
      "True when the value is text.",
      "ISTEXT({Name})",
      "boolean",
    ),
    define(
      "ISERROR",
      "Logic",
      "value:any",
      "True when the value is an error such as #DIV/0!.",
      "ISERROR({Spent} / {Budget})",
      "boolean",
    ),
    // Numbers
    define(
      "SUM",
      "Numbers",
      "number:number...",
      "Adds numbers and lists of numbers.",
      "SUM({Day rate})",
      "number",
    ),
    define(
      "AVERAGE",
      "Numbers",
      "number:number...",
      "The mean of the numbers.",
      "AVERAGE(ALLROWS({Day rate}))",
      "number",
    ),
    define(
      "MIN",
      "Numbers",
      "number:number...",
      "The smallest number.",
      "MIN({A}, {B}, 10)",
      "number",
    ),
    define(
      "MAX",
      "Numbers",
      "number:number...",
      "The largest number.",
      "MAX({A}, {B}, 10)",
      "number",
    ),
    define(
      "COUNT",
      "Numbers",
      "value:any...",
      "How many numbers there are.",
      "COUNT(ALLROWS({Cost}))",
      "number",
    ),
    define(
      "COUNTA",
      "Numbers",
      "value:any...",
      "How many values are not empty.",
      "COUNTA(ALLROWS({Status}))",
      "number",
    ),
    define(
      "COUNTBLANK",
      "Numbers",
      "range:list",
      "How many values of the list are empty.",
      "COUNTBLANK(ALLROWS({Due}))",
      "number",
    ),
    define(
      "MEDIAN",
      "Numbers",
      "number:number...",
      "The middle number: half are smaller, half larger.",
      "MEDIAN(ALLROWS({Cost}))",
      "number",
    ),
    define(
      "PRODUCT",
      "Numbers",
      "number:number...",
      "Multiplies numbers and lists of numbers.",
      "PRODUCT({A}, {B})",
      "number",
    ),
    define(
      "SUMIF",
      "Numbers",
      "range:list, criterion:any, sum_range:list?",
      'Adds the numbers whose row meets the criterion, such as "Done" or ">3".',
      'SUMIF(ALLROWS({Status}), "Done", ALLROWS({Cost}))',
      "number",
    ),
    define(
      "COUNTIF",
      "Numbers",
      "range:list, criterion:any",
      'How many values of the list meet the criterion, such as "Done" or ">3".',
      'COUNTIF(ALLROWS({Status}), "Done")',
      "number",
    ),
    define(
      "AVERAGEIF",
      "Numbers",
      "range:list, criterion:any, average_range:list?",
      "The mean of the numbers whose row meets the criterion.",
      'AVERAGEIF(ALLROWS({Region}), "North", ALLROWS({Cost}))',
      "number",
    ),
    define(
      "ROUND",
      "Numbers",
      "number:number, digits:number",
      "Rounded to so many decimals.",
      "ROUND({Rate} * 1.081, 2)",
      "number",
    ),
    define(
      "ROUNDUP",
      "Numbers",
      "number:number, digits:number",
      "Rounded away from zero.",
      "ROUNDUP({Rate}, 0)",
      "number",
    ),
    define(
      "ROUNDDOWN",
      "Numbers",
      "number:number, digits:number",
      "Rounded toward zero.",
      "ROUNDDOWN({Rate}, 0)",
      "number",
    ),
    define(
      "INT",
      "Numbers",
      "number:number",
      "Rounded down to a whole number.",
      "INT({Rate})",
      "number",
    ),
    define(
      "ABS",
      "Numbers",
      "number:number",
      "The number without its sign.",
      "ABS({Revenue} - {Cost})",
      "number",
    ),
    define(
      "MOD",
      "Numbers",
      "number:number, divisor:number",
      "What is left after dividing.",
      "MOD({Day}, 7)",
      "number",
    ),
    define(
      "POWER",
      "Numbers",
      "number:number, power:number",
      "The number raised to a power.",
      "POWER({Side}, 2)",
      "number",
    ),
    define(
      "SQRT",
      "Numbers",
      "number:number",
      "The square root.",
      "SQRT({Area})",
      "number",
    ),
    define(
      "CEILING",
      "Numbers",
      "number:number, significance:number",
      "Rounded up to a multiple of the significance.",
      "CEILING({Hours}, 0.5)",
      "number",
    ),
    define(
      "FLOOR",
      "Numbers",
      "number:number, significance:number",
      "Rounded down to a multiple of the significance.",
      "FLOOR({Hours}, 0.5)",
      "number",
    ),
    // Text
    define(
      "CONCAT",
      "Text",
      "text:text...",
      "Joins texts.",
      'CONCAT({First}, " ", {Last})',
      "text",
    ),
    define(
      "TEXTJOIN",
      "Text",
      "separator:text, ignore_empty:boolean, text:text...",
      "Joins texts with a separator between them.",
      'TEXTJOIN(", ", TRUE, ALLROWS({Supplier}))',
      "text",
    ),
    define(
      "LEFT",
      "Text",
      "text:text, count:number?",
      "The first characters.",
      "LEFT({Code}, 3)",
      "text",
    ),
    define(
      "RIGHT",
      "Text",
      "text:text, count:number?",
      "The last characters.",
      "RIGHT({Code}, 2)",
      "text",
    ),
    define(
      "MID",
      "Text",
      "text:text, start:number, count:number",
      "Characters from the middle.",
      "MID({Code}, 2, 3)",
      "text",
    ),
    define(
      "LEN",
      "Text",
      "text:text",
      "How many characters.",
      "LEN({Name})",
      "number",
    ),
    define(
      "UPPER",
      "Text",
      "text:text",
      "In capitals.",
      "UPPER({Name})",
      "text",
    ),
    define(
      "LOWER",
      "Text",
      "text:text",
      "In small letters.",
      "LOWER({Name})",
      "text",
    ),
    define(
      "PROPER",
      "Text",
      "text:text",
      "Each word starting with a capital.",
      "PROPER({Name})",
      "text",
    ),
    define(
      "TRIM",
      "Text",
      "text:text",
      "Without spaces at the ends and doubled inside.",
      "TRIM({Name})",
      "text",
    ),
    define(
      "SUBSTITUTE",
      "Text",
      "text:text, old_text:text, new_text:text, instance:number?",
      "Replaces a text inside another by name.",
      'SUBSTITUTE({Name}, "-", " ")',
      "text",
    ),
    define(
      "REPLACE",
      "Text",
      "text:text, start:number, count:number, new_text:text",
      "Replaces characters at a place.",
      'REPLACE({Code}, 1, 2, "XX")',
      "text",
    ),
    define(
      "FIND",
      "Text",
      "find:text, within:text, start:number?",
      "Where a text starts in another, respecting case; #VALUE! when it is not there.",
      'FIND("-", {Code})',
      "number",
    ),
    define(
      "SEARCH",
      "Text",
      "find:text, within:text, start:number?",
      "Where a text starts in another, ignoring case; #VALUE! when it is not there.",
      'SEARCH("-", {Code})',
      "number",
    ),
    define(
      "TEXT",
      "Text",
      "value:any, format:text",
      "A value written in a format.",
      'TEXT({Due}, "yyyy-mm-dd")',
      "text",
    ),
    define(
      "VALUE",
      "Text",
      "text:text",
      "A number read from text.",
      'VALUE("12.5")',
      "number",
    ),
    define(
      "REPT",
      "Text",
      "text:text, count:number",
      "A text repeated.",
      'REPT("★", {Stars})',
      "text",
    ),
    define(
      "EXACT",
      "Text",
      "text1:text, text2:text",
      "True when two texts are equal, respecting case.",
      "EXACT({A}, {B})",
      "boolean",
    ),
    // Dates
    define(
      "TODAY",
      "Dates",
      "",
      "Today's date in your organization's time zone.",
      "TODAY()",
      "date",
    ),
    define(
      "DATE",
      "Dates",
      "year:number, month:number, day:number",
      "A date from its parts.",
      "DATE(2027, 1, 8)",
      "date",
    ),
    define(
      "YEAR",
      "Dates",
      "date:date",
      "The year of a date.",
      "YEAR({Due})",
      "number",
    ),
    define(
      "MONTH",
      "Dates",
      "date:date",
      "The month of a date, 1 to 12.",
      "MONTH({Due})",
      "number",
    ),
    define(
      "DAY",
      "Dates",
      "date:date",
      "The day of the month.",
      "DAY({Due})",
      "number",
    ),
    define(
      "WEEKDAY",
      "Dates",
      "date:date, type:number?",
      "The day of the week, 1 (Sunday) to 7 by default.",
      "WEEKDAY({Due})",
      "number",
    ),
    define(
      "WEEKNUM",
      "Dates",
      "date:date, type:number?",
      "The week of the year.",
      "WEEKNUM({Due})",
      "number",
    ),
    define(
      "DAYS",
      "Dates",
      "end_date:date, start_date:date",
      "Whole days from the start to the end.",
      "DAYS({Due}, TODAY())",
      "number",
    ),
    define(
      "DATEDIF",
      "Dates",
      "start_date:date, end_date:date, unit:text",
      'The time between two dates in "Y", "M" or "D".',
      'DATEDIF({Start}, TODAY(), "M")',
      "number",
    ),
    define(
      "EDATE",
      "Dates",
      "date:date, months:number",
      "The same day so many months later.",
      "EDATE({Start}, 3)",
      "date",
    ),
    define(
      "EOMONTH",
      "Dates",
      "date:date, months:number",
      "The last day of the month, so many months later.",
      "EOMONTH({Start}, 0)",
      "date",
    ),
    define(
      "WORKDAY",
      "Dates",
      "start_date:date, days:number, holidays:list?",
      "The date so many working days later.",
      "WORKDAY({Start}, 10)",
      "date",
    ),
    define(
      "NETWORKDAYS",
      "Dates",
      "start_date:date, end_date:date, holidays:list?",
      "How many working days between two dates, both included.",
      "NETWORKDAYS({Start}, {Due})",
      "number",
    ),
    // Atlas
    define(
      "ALLROWS",
      "Atlas",
      "column:column, group:column?",
      "The whole column as a list; with a group, only the rows with this row's value of the group.",
      "{Cost} / SUM(ALLROWS({Cost})) * 100",
      "list",
      { availableIn: IN_TABLES },
    ),
    define(
      "RUNNING",
      "Atlas",
      "column:column, group:column?",
      "The sum up to this row (charts only).",
      "RUNNING({Revenue}, {Region})",
      "number",
      { availableIn: IN_CHARTS },
    ),
    define(
      "PREVIOUS",
      "Atlas",
      "column:column, group:column?",
      "The value one row up (charts only).",
      "{Revenue} - PREVIOUS({Revenue}, {Region})",
      "any",
      { availableIn: IN_CHARTS },
    ),
    define(
      "FIRSTVALUE",
      "Atlas",
      "column:column, group:column?",
      "The first filled value (charts only).",
      "FIRSTVALUE({Cost}, {Region})",
      "any",
      { availableIn: IN_CHARTS },
    ),
  ].map((fn) =>
    Object.freeze(SQL_FUNCTIONS.has(fn.name) ? { ...fn, sql: true } : fn),
  ),
);

const BY_NAME = new Map(FORMULA_FUNCTIONS.map((fn) => [fn.name, fn]));

/** The function of this name (any case), or undefined. */
export function functionByName(name) {
  return BY_NAME.get(String(name).toUpperCase());
}

/** The parameter an argument at this position (0-based) fills; repeating groups cycle. */
export function paramAt(fn, index) {
  const first = fn.params.findIndex((param) => param.repeat);
  if (first < 0 || index < first) return fn.params[index];
  const group = fn.params.slice(first);
  return group[(index - first) % group.length];
}

const CONNECT = "Connect the two tables instead";

/** Names Atlas leaves out, each with the reason shown to the author. */
export const NOT_AVAILABLE = Object.freeze({
  NOW: "Use TODAY(): a time of day would change the result every second.",
  RAND: "A random number would differ for every reader.",
  RANDBETWEEN: "A random number would differ for every reader.",
  INDIRECT: "Atlas formulas name columns and values directly.",
  OFFSET: "Atlas formulas name columns and values directly.",
  CELL: "Not available in Atlas.",
  INFO: "Not available in Atlas.",
  WEBSERVICE: "Atlas formulas never reach the internet.",
  FILTERXML: "Atlas formulas never reach the internet.",
  HYPERLINK: "A formula answers with a value, not a link.",
  VLOOKUP: CONNECT,
  HLOOKUP: CONNECT,
  XLOOKUP: CONNECT,
  INDEX: CONNECT,
  MATCH: CONNECT,
});
