import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}src/editor/formula/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;

const { formulaLanguage: lang } = await load("formula-language.ts");
const service = await load("formula-service.ts");

const names = [
  { key: "day_rate", label: "Day rate", type: "number", sample: "800" },
  { key: "days", label: "Days", type: "number" },
  { key: "total", label: "Total", type: "number" },
];
const context = (kind = "table", extra = {}) => ({ kind, names, ...extra });
const diagnose = (text, kind, extra) =>
  service.diagnose(lang, text, context(kind, extra));

test("the function list and the never list come from the language", () => {
  assert.ok(lang.functions.some((f) => f.name === "SUM"));
  const sum = lang.functions.find((f) => f.name === "SUM");
  assert.ok(sum.availableIn.includes("table"));
  assert.match(lang.notAvailable.VLOOKUP, /Connect the two tables instead/);
  assert.equal(
    service.functionsFor(lang, "table").some((f) => f.name === "RUNNING"),
    false,
  );
  assert.equal(
    service.functionsFor(lang, "chart").some((f) => f.name === "RUNNING"),
    true,
  );
});

test("tokens name the braces so completion can start after {", () => {
  const tokens = lang.tokenize("{Da");
  assert.equal(tokens[0].type, "ref");
  assert.equal(tokens[0].closed, false);
  assert.equal(tokens[0].from, 0);
});

test("a name that does not exist is refused and fixed to the nearest label", () => {
  const found = diagnose("{Dayrate} * {Days}", "table");
  assert.equal(found.length, 1);
  assert.equal(found[0].code, "unknown-reference");
  assert.equal(
    service.applyFix("{Dayrate} * {Days}", found[0].fix),
    "{Day rate} * {Days}",
  );
});

test("a good formula has no diagnostics", () => {
  assert.deepEqual(diagnose("{Day rate} * {Days}", "table"), []);
  assert.deepEqual(diagnose("", "table"), []);
});

test("VLOOKUP is not available and says to connect the tables", () => {
  const found = diagnose("VLOOKUP({Days}, {Total}, 2)", "table");
  const d = found.find((x) => x.code === "not-available");
  assert.ok(d);
  assert.match(d.message, /Connect the two tables instead/);
  assert.equal(service.hasErrors(found), true);
});

test("RUNNING in a table is an order function", () => {
  const found = diagnose("RUNNING({Days})", "table");
  assert.equal(found[0].code, "order-function");
  assert.deepEqual(diagnose("RUNNING({Days})", "chart"), []);
});

test("a misspelt function gets a fix", () => {
  const found = diagnose("SUMM({Days}, {Total})", "table");
  assert.equal(found[0].code, "unknown-function");
  assert.equal(
    service.applyFix("SUMM({Days}, {Total})", found[0].fix),
    "SUM({Days}, {Total})",
  );
});

test("an incomplete formula is reported by the parser", () => {
  const found = diagnose("SUM({Days}", "table");
  assert.equal(found[0].code, "bad-formula");
});

test("a calculation that uses itself is a circle, also through another", () => {
  const direct = diagnose("{Total} + 1", "table", { self: "total" });
  assert.equal(direct[0].code, "circle");
  const through = diagnose("{Days} + 1", "table", {
    self: "total",
    dependsOn: (key) => key === "days",
  });
  assert.equal(through[0].code, "circle");
  assert.deepEqual(
    diagnose("{Days} + 1", "table", { self: "total", dependsOn: () => false }),
    [],
  );
});

test("a three-step chain a, b, c, a is a circle when the host answers transitively", () => {
  const chain = [
    { key: "a", label: "A", type: "number" },
    { key: "b", label: "B", type: "number" },
    { key: "c", label: "C", type: "number" },
  ];
  // a reads b, b reads c, c reads a: every key reaches a.
  const reaches = new Set(["b", "c"]);
  const found = service.diagnose(lang, "{B} + 1", {
    kind: "table",
    names: chain,
    self: "a",
    dependsOn: (key) => reaches.has(key),
  });
  assert.equal(found[0].code, "circle");
});

test("labels and keys round trip", () => {
  const stored = lang.readFormula("={day rate} × {Days}", names);
  assert.equal(stored, "{day_rate} * {days}");
  assert.equal(lang.showFormula(stored, names), "{Day rate} * {Days}");
  // Renaming the label changes no stored formula.
  const renamed = names.map((n) =>
    n.key === "day_rate" ? { ...n, label: "Rate per day" } : n,
  );
  assert.equal(lang.showFormula(stored, renamed), "{Rate per day} * {Days}");
});
