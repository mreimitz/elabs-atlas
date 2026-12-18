/**
 * DG-596 (M5): values and calculations in Markdown (`src/spec/document-formulas.mjs`): the
 * item's example, names, circles, formats and what is left alone (code).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  analyzeText,
  findDirectives,
  labelOfNodes,
  resolveFormulas,
} from "../../src/spec/document-formulas.mjs";

const OFFER = [
  "# Offer",
  "",
  'Net :value[1000]{name="Net"} and VAT :value[19 %]{name="VAT"}.',
  "Gross :calc[{Net} * (1 + {VAT})]{format=currency:CHF}.",
].join("\n");

const codes = (analysis) => analysis.diagnostics.map((d) => d.code);

test("the item's example shows CHF 1,190", () => {
  const { results, diagnostics } = analyzeText(OFFER);
  assert.deepEqual(diagnostics, []);
  assert.equal(results.length, 3);
  assert.equal(results[2].kind, "calc");
  assert.equal(results[2].text, "CHF 1,190");
  assert.equal(results[2].error, null);
  assert.equal(results[0].value, 1000);
  assert.equal(results[1].value, 0.19);
});

test("changing a value changes the calculation, and an earlier text keeps its own answer", () => {
  const before = analyzeText(OFFER).results[2].text;
  const head = analyzeText(OFFER.replace("1000", "2000")).results[2].text;
  assert.equal(before, "CHF 1,190");
  assert.equal(head, "CHF 2,380");
  // The old text is pure: asking again gives the old answer.
  assert.equal(analyzeText(OFFER).results[2].text, "CHF 1,190");
});

test("a value is shown in its own type, a date as a date, text as typed", () => {
  const { results } = analyzeText(
    ':value[19 %]{name="VAT"} :value[2026-12-22]{name="Start"} :value[Basel]{name="City"}',
  );
  assert.equal(results[0].text, "19%");
  assert.match(results[1].text, /2026/);
  assert.equal(results[2].text, "Basel");
});

test("a formula is stored with keys: a label in any case reads the value", () => {
  const { results, diagnostics } = analyzeText(
    ':value[2]{name="Net"} :calc[= {net} × 3]{format=number}',
  );
  assert.deepEqual(diagnostics, []);
  assert.equal(results[1].text, "6");
});

test("duplicate-name on the second one, and the first still answers", () => {
  const analysis = analyzeText(
    ':value[1]{name="Net"} :value[2]{name="net"} :calc[{Net}]{format=number}',
  );
  assert.deepEqual(codes(analysis), ["duplicate-name"]);
  assert.equal(analysis.diagnostics[0].from, analysis.results[1].from);
  assert.equal(analysis.results[2].text, "1");
});

test("circle: a calculation that uses itself, and two that use each other", () => {
  const self = analyzeText(':calc[{A} + 1]{name="A"}');
  assert.ok(codes(self).includes("circle"));
  assert.match(self.results[0].text, /uses itself/);
  const pair = analyzeText(':calc[{B} + 1]{name="A"} :calc[{A} + 1]{name="B"}');
  assert.ok(codes(pair).includes("circle"));
  assert.ok(pair.results.every((r) => r.error));
});

test("a calculation may read another named calculation", () => {
  const { results, diagnostics } = analyzeText(
    ':value[10]{name="X"} :calc[{X} * 2]{name="Y"} :calc[{Y} + 1]{format=number}',
  );
  assert.deepEqual(diagnostics, []);
  assert.equal(results[1].text, "20");
  assert.equal(results[2].text, "21");
});

test("checker codes reach the document with the place in the text", () => {
  const text = "Total :calc[{Nope} + 1]{format=number}";
  const { diagnostics, results } = analyzeText(text);
  assert.deepEqual(codes({ diagnostics }), ["unknown-reference"]);
  assert.equal(text.slice(diagnostics[0].from, diagnostics[0].to), "{Nope}");
  assert.match(results[0].text, /Nothing here is called/);
  const bad = analyzeText(":calc[SUMM(1)]");
  assert.ok(codes(bad).includes("unknown-function"));
});

test("a division by zero shows its words, not a number", () => {
  const { results } = analyzeText(":calc[1 / 0]");
  assert.equal(results[0].error !== null, true);
  assert.equal(results[0].text, results[0].error);
});

test("format and decimals are read and refused with a word", () => {
  const ok = analyzeText(":calc[2 / 3]{format=number decimals=3}");
  assert.equal(ok.results[0].text, "0.667");
  assert.deepEqual(codes(analyzeText(":calc[1]{format=roman}")), [
    "bad-format",
  ]);
  assert.deepEqual(codes(analyzeText(":calc[1]{decimals=9}")), [
    "bad-decimals",
  ]);
  assert.deepEqual(codes(analyzeText(":value[1]")), ["missing-name"]);
  assert.deepEqual(codes(analyzeText(":calc[]")), ["empty-formula"]);
});

test("directives in code spans, fences and indented code are left alone", () => {
  const text = [
    'Inline `:value[1]{name="X"}` and ``a :calc[1]`` here.',
    "",
    "```",
    ':value[2]{name="Y"}',
    "```",
    "",
    '    :value[3]{name="Z"}',
    "",
    "Prose 10:30 and an unclosed :calc[1 + 2 stays text, and \\:calc[1] too.",
    'Real :value[4]{name="Q"}',
  ].join("\n");
  const found = findDirectives(text);
  assert.equal(found.length, 1);
  assert.equal(found[0].attrs.name, "Q");
  assert.deepEqual(analyzeText(text).diagnostics, []);
});

test("brackets inside a formula and an attribute with a quote are read whole", () => {
  const [d] = findDirectives(':calc[IF(1 > 0, "a[b]", "c")]{name="It\\"s"}');
  assert.equal(d.label, 'IF(1 > 0, "a[b]", "c")');
  assert.equal(d.attrs.name, 'It"s');
});

test("labelOfNodes writes emphasis a parser took apart back as typed", () => {
  assert.equal(
    labelOfNodes([
      { type: "text", value: "a" },
      { type: "emphasis", children: [{ type: "text", value: "b" }] },
      { type: "text", value: "c" },
    ]),
    "a*b*c",
  );
});

test("resolveFormulas writes the results into a piece, other pieces' values included", () => {
  const whole =
    ':value[2]{name="N"}\n\nTwice :calc[{N} * 2]{format=number} `:calc[1]`.';
  const piece = whole.split("\n\n")[1];
  assert.equal(resolveFormulas(whole)(piece), "Twice 4 `:calc[1]`.");
  assert.equal(resolveFormulas("no directives")("plain"), "plain");
});
