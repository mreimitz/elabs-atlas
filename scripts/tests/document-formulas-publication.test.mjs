/**
 * DG-596 (M5): a publication keeps its numbers (the text of a published revision never changes)
 * and `TODAY()` in it is the day it was published; the head uses the real day. Story slides draw
 * values and calculations through the same resolver.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { installEditorDom } from "./helpers/editor-dom.mjs";
import { analyzeText } from "../../src/spec/document-formulas.mjs";
import { dateToSerial } from "../../src/spec/formula/index.mjs";
import { compilePresentation } from "../../server/managed/story-compile.mjs";
import contract from "../../tests/fixtures/presentation-contract/corporate.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;

let window;
let entry;
before(async () => {
  window = installEditorDom();
  entry = await load("scripts/tests/helpers/document-highlight-entry.ts");
});
after(() => window?.close());

const TEXT = "Today is :calc[TODAY()]{format=date}.";

test("the same text gives a different TODAY for the head and for an earlier day", () => {
  const early = dateToSerial("2024-03-05");
  const head = analyzeText(TEXT, { today: dateToSerial("2026-12-18") });
  const published = analyzeText(TEXT, { today: early });
  assert.notEqual(head.results[0].text, published.results[0].text);
  assert.match(published.results[0].text, /2024/);
  assert.match(head.results[0].text, /2026/);
});

test("a publication draws TODAY() as its publication day, the head as the real day", () => {
  const today = entry.publicationToday.publicationDay(
    "2024-03-05T10:00:00.000Z",
  );
  const draw = (references) =>
    renderToStaticMarkup(
      h(entry.DocumentationMarkdown, {
        text: TEXT,
        extensions: entry.bodyExtensionsOf(TEXT, references, { images: null }),
      }),
    );
  const published = draw({ publicationId: "pub-early", today });
  const head = draw(null);
  assert.match(published, /2024/);
  assert.doesNotMatch(head, /2024/);
  assert.match(head, new RegExp(String(new Date().getFullYear())));
});

test("a publication's text gives the same numbers after the head changed", () => {
  const published =
    ':value[1000]{name="Net"} :value[19 %]{name="VAT"} :calc[{Net} * (1 + {VAT})]{format=currency:CHF}';
  assert.equal(analyzeText(published).results[2].text, "CHF 1,190");
  const head = published.replace("1000", "2000");
  assert.equal(analyzeText(head).results[2].text, "CHF 2,380");
  assert.equal(analyzeText(published).results[2].text, "CHF 1,190");
});

test("a story slide draws a value and a calculation as their results", () => {
  const base = readFileSync(
    `${root}tests/fixtures/presentations/lint/valid-minimal.md`,
    "utf8",
  );
  const text = base.replace(
    "Body",
    ':value[1000]{name="Net"} costs :calc[{Net} * 2]{format=currency:CHF}',
  );
  const plain = compilePresentation(base, contract);
  const compiled = compilePresentation(text, contract);
  const shown = JSON.stringify(compiled.tree ?? compiled);
  assert.match(shown, /CHF 2,000/);
  assert.ok(!shown.includes(":calc["));
  assert.ok(!shown.includes(":value["));
  const errors = (r) => r.diagnostics.filter((d) => d.severity === "error");
  assert.equal(errors(compiled).length, errors(plain).length);
});

test("a value text and an unknown name pass through a story slide harmless", () => {
  const base = readFileSync(
    `${root}tests/fixtures/presentations/lint/valid-minimal.md`,
    "utf8",
  );
  const text = base.replace(
    "Body",
    ':value[<img src=x onerror=alert(1)>]{name="Evil"} then {Evil} and :calc[{<b>x</b>}]',
  );
  const compiled = compilePresentation(text, contract);
  const shown = JSON.stringify(compiled.tree ?? compiled);
  // The sanitiser runs after the substitution: the handler and the tag are reported and removed.
  const codes = compiled.diagnostics.map((d) => `${d.code}:${d.message}`);
  assert.ok(codes.some((c) => /^L-101:Attribute onerror removed/.test(c)));
  assert.ok(codes.some((c) => /^L-101:<b> is not an allowed tag/.test(c)));
  assert.ok(!/onerror/i.test(shown), "no event handler is left in the slide");
  assert.ok(!/"<b>|<b>x/.test(shown), "no tag from the name is left");
});
