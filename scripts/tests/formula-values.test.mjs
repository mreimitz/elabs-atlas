/**
 * DG-596: the values of the Atlas formula language (src/spec/formula/values.mjs): dates as Excel
 * serial day numbers, reading a typed value from text, the type of a formula's result, and
 * showing a value as text.
 *
 * Run: node --test scripts/tests/formula-values.test.mjs
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  dateToSerial,
  formatValue,
  inferType,
  isFormulaError,
  parse,
  readValue,
  serialToIso,
  todaySerial,
} from "../../src/spec/formula/index.mjs";

test("dates are Excel serial day numbers of the 1900 date system", () => {
  // Excel's own serials for these days.
  assert.equal(dateToSerial("1900-03-01"), 61);
  assert.equal(dateToSerial("2000-01-01"), 36526);
  assert.equal(dateToSerial("2026-12-17"), 46373);
  assert.equal(dateToSerial("2026-12-22"), 46378);
  assert.equal(dateToSerial("2027-01-08"), 46395);
  assert.equal(dateToSerial("9999-12-31"), 2958465);
  // Before 1900-03-01 Excel's made-up 1900-02-29 makes serials differ; those days are refused.
  assert.ok(Number.isNaN(dateToSerial("1900-02-28")));
  for (const bad of ["2026-02-30", "2026-13-01", "26-12-17", "", "today"])
    assert.ok(Number.isNaN(dateToSerial(bad)), bad);
  assert.ok(Number.isNaN(dateToSerial(/** @type {any} */ (null))));
});

test("a serial reads back as its calendar day", () => {
  for (const iso of ["1900-03-01", "2000-02-29", "2026-12-17", "9999-12-31"])
    assert.equal(serialToIso(dateToSerial(iso)), iso);
  // A time of day is dropped.
  assert.equal(serialToIso(46373.75), "2026-12-17");
  for (const bad of [60, 0, -1, Number.NaN, Infinity, 3e6])
    assert.equal(serialToIso(bad), "", String(bad));
  assert.equal(serialToIso(/** @type {any} */ ("46373")), "");
});

test("today is the local calendar day, whatever the hour", () => {
  assert.equal(todaySerial(new Date(2026, 11, 17, 0, 0)), 46373);
  assert.equal(todaySerial(new Date(2026, 11, 17, 23, 59)), 46373);
  assert.equal(todaySerial(new Date(2026, 11, 18, 0, 0)), 46374);
  assert.equal(typeof todaySerial(), "number");
  assert.ok(Number.isInteger(todaySerial()));
});

test("readValue reads what an author writes, with its type", () => {
  const cases = [
    ["1000", 1000, "number"],
    ["1,000", 1000, "number"],
    ["-3.5", -3.5, "number"],
    [" 42 ", 42, "number"],
    ["19 %", 0.19, "percent"],
    ["19%", 0.19, "percent"],
    ["0.5%", 0.005, "percent"],
    ["2026-12-22", 46378, "date"],
    ["CHF 1,190", 1190, "currency"],
    ["1,190 CHF", 1190, "currency"],
    ["$5", 5, "currency"],
    ["TRUE", true, "boolean"],
    ["false", false, "boolean"],
  ];
  for (const [text, value, type] of cases)
    assert.deepEqual(readValue(text), { value, type }, text);
  // Anything else stays the text it is.
  for (const text of ["hello", "1,2", "2026-02-30", "", "CHF", "12 apples"])
    assert.deepEqual(readValue(text), { value: text, type: "text" }, text);
  assert.deepEqual(readValue(/** @type {any} */ (7)), {
    value: 7,
    type: "number",
  });
});

const typeOf = (types) => (key) => types[key];
const infer = (text, types = {}) => inferType(parse(text).ast, typeOf(types));

test("inferType gives the type a result is shown as", () => {
  const types = {
    Net: "number",
    VAT: "percent",
    Price: "currency",
    Due: "date",
    Start: "date",
    Status: "text",
    Many: "list",
  };
  const cases = [
    ["1 + 2", "number"],
    ['"a" & 1', "text"],
    ["{Net} > 1", "boolean"],
    ["19%", "percent"],
    ["{VAT}", "percent"],
    ["{Price} * (1 + {VAT})", "currency"],
    ["{Price} / {Price}", "number"],
    ["{Due} + 7", "date"],
    ["{Due} - {Start}", "number"],
    ["{Due} - 7", "date"],
    ["{Net} * (1 + {VAT})", "number"],
    ["SUM(ALLROWS({Price}))", "currency"],
    ["ROUND({Price}, 0)", "currency"],
    ["COUNT(ALLROWS({Price}))", "number"],
    ["TODAY()", "date"],
    ["TODAY() + 7", "date"],
    ["DAYS({Due}, TODAY())", "number"],
    ['IF({Net} > 1, "Soon", "")', "text"],
    ["IF({Net} > 1, {Price}, 0)", "any"],
    ["IFERROR({Price} / {Net}, {Price})", "currency"],
    ["RUNNING({Price})", "currency"],
    ["UPPER({Status})", "text"],
    ["{Many}", "any"],
    ["{Nobody}", "any"],
    ["NOPE(1)", "any"],
  ];
  for (const [text, type] of cases)
    assert.equal(infer(text, types), type, text);
  assert.equal(inferType(null, typeOf(types)), "any");
  assert.equal(inferType(parse("{Net}").ast, /** @type {any} */ (null)), "any");
});

test("formatValue shows values as the format or the type asks", () => {
  assert.equal(formatValue(1190, { format: "currency:CHF" }), "CHF 1,190");
  assert.equal(formatValue(1190.5, { format: "currency:chf" }), "CHF 1,190.5");
  assert.equal(
    formatValue(1190, { format: "currency:CHF", decimals: 2 }),
    "CHF 1,190.00",
  );
  assert.equal(formatValue(0.19, { format: "percent" }), "19%");
  assert.equal(formatValue(0.195, { format: "percent" }), "19.5%");
  assert.equal(formatValue(46378, { format: "date" }), "2026-12-22");
  assert.equal(
    formatValue(46378, { format: "date", locale: "en-US" }),
    "Dec 22, 2026",
  );
  assert.equal(formatValue(1234.5, { format: "number" }), "1,234.5");
  // Default decimals: the value's own, at most 2, no trailing zeros.
  assert.equal(formatValue(1 / 3), "0.33");
  assert.equal(formatValue(2), "2");
  assert.equal(formatValue(2.5), "2.5");
  assert.equal(formatValue(1 / 3, { decimals: 4 }), "0.3333");
  assert.equal(formatValue(2, { decimals: 2 }), "2.00");
  assert.equal(formatValue(-0.001), "0");
  // Out-of-range decimals fall back to the default.
  assert.equal(formatValue(1 / 3, { decimals: 9 }), "0.33");
  // No format: by type.
  assert.equal(formatValue(46378, { type: "date" }), "2026-12-22");
  assert.equal(formatValue(0.19, { type: "percent" }), "19%");
  assert.equal(formatValue("Soon"), "Soon");
  assert.equal(formatValue(true), "TRUE");
  assert.equal(formatValue(false), "FALSE");
  // Empty and errors.
  assert.equal(formatValue(null), "");
  assert.equal(formatValue(undefined), "");
  assert.equal(
    formatValue({ error: "#DIV/0!", message: "Divided by zero" }),
    "Divided by zero",
  );
  // A locale changes the separators (the character is the runtime's ICU data).
  const swiss = new Intl.NumberFormat("de-CH", {
    maximumFractionDigits: 2,
  }).format(1234567.891);
  assert.notEqual(swiss, "1,234,567.89");
  assert.equal(formatValue(1234567.891, { locale: "de-CH" }), swiss);
  // A text asked for as a number that is none stays as it is.
  assert.equal(formatValue("abc", { format: "number" }), "abc");
  assert.equal(formatValue([1, 2.5]), "1, 2.5");
});

test("isFormulaError tells errors from other values", () => {
  assert.equal(isFormulaError({ error: "#N/A", message: "No value" }), true);
  for (const value of [null, 0, "", "#N/A", [], { error: 1 }, { message: "x" }])
    assert.equal(isFormulaError(value), false, JSON.stringify(value));
});
