/**
 * DG-554: a story places a saved chart on a slide with
 * `::chart-asset{ref=ws/<id> title description caption}` (documents' grammar). The story
 * compiler reads it as an embed leaf: its reference is named for loading and pinning, its
 * attributes are its own, and the save's pin projection keeps its line.
 */
import assert from "node:assert/strict";
import test from "node:test";
import contract from "../../tests/fixtures/presentation-contract/corporate.mjs";
import {
  compilePresentation,
  presentationReferences,
} from "../../server/managed/story-compile.mjs";
import { storyInlineReferenceText } from "../../server/managed/story-embeds.mjs";
import { EMBED_LEAVES } from "../../server/managed/story-source.mjs";

const CHART = "00000000-0000-4000-8000-000000000554";
const line = `::chart-asset{#e-chart ref=ws/${CHART} title="Delivery" description="By region" caption="Source: ops"}`;
const text = `---\nkind: customer-pitch\ntemplate: corporate\ntitle: "A chart story"\ncustomer: ""\n---\n\n--- {#s-one}\n# One\n\n${line}\n`;

test("a saved chart is an embed leaf whose reference is named", () => {
  assert.ok(EMBED_LEAVES.includes("chart-asset"));
  assert.deepEqual(presentationReferences(text), [
    { ref: `ws/${CHART}`, directive: "chart-asset", slide: "s-one", line: 11 },
  ]);
});

test("::chart-asset takes documents' attributes, description included", () => {
  const { diagnostics, tree } = compilePresentation(text, contract);
  assert.deepEqual(
    diagnostics
      .filter((d) => d.severity === "error")
      .map((d) => `${d.code} ${d.message}`),
    [],
  );
  const json = JSON.stringify(tree);
  assert.match(json, /"name":"chart-asset"/);
  assert.match(json, /"description":"By region"/);
  assert.match(json, /"caption":"Source: ops"/);
});

test("description stays refused on other embeds", () => {
  const other = text.replace(
    line,
    `::diagram{#e-chart ref=ws/${CHART} description="x"}`,
  );
  const { diagnostics } = compilePresentation(other, contract);
  assert.ok(
    diagnostics.some(
      (d) =>
        d.code === "L-006" &&
        d.message === "::diagram has no attribute description.",
    ),
  );
});

test("the save's pin projection keeps the chart line's identity", () => {
  const projected = storyInlineReferenceText(text);
  assert.equal(projected.length, text.length);
  const kept = projected.split("\n")[10];
  assert.match(kept, new RegExp(`^::chart-asset\\{.*ref=ws/${CHART}`));
  assert.doesNotMatch(kept, /title=/);
});

test("a chart with only a draft warns on save, refuses approval (L-301)", () => {
  const resolver = {
    self: null,
    resolve: () => ({ kind: "chart", status: "draft" }),
  };
  const saved = compilePresentation(text, contract, resolver, {
    purpose: "save",
  });
  assert.deepEqual(
    saved.diagnostics.filter((d) => d.code === "L-301").map((d) => d.severity),
    ["warn"],
  );
  const approved = compilePresentation(text, contract, resolver);
  assert.deepEqual(
    approved.diagnostics
      .filter((d) => d.code === "L-301")
      .map((d) => d.severity),
    ["error"],
  );
  const published = compilePresentation(text, contract, {
    self: null,
    resolve: () => ({ kind: "chart", status: "published" }),
  });
  assert.deepEqual(
    published.diagnostics.filter((d) => d.code.startsWith("L-30")),
    [],
  );
});

test("the story tool's replaceEmbed puts a chart in an embed's place", async () => {
  const { replaceEmbedDirective } =
    await import("../../src/story-editor/embed-source.ts");
  const before = text.replace(line, `::image{#e-chart ref=ws/${CHART}}`);
  const edited = replaceEmbedDirective(
    before,
    "s-one",
    "e-chart",
    `::chart-asset{ref="ws/${CHART}"}`,
  );
  assert.equal(edited.ok, true, JSON.stringify(edited));
  assert.match(edited.text, /^::chart-asset\{#e-chart ref="ws\/0{8}-/m);
});

// DG-562: a slide places a chart without its headline and subheader with `heading=false`.
test("::chart-asset takes heading=true|false; other values and other embeds are refused", () => {
  const withHeading = (attribute) =>
    compilePresentation(
      text.replace(
        line,
        `::chart-asset{#e-chart ref=ws/${CHART} ${attribute}}`,
      ),
      contract,
    );
  const errors = (result) =>
    result.diagnostics
      .filter((d) => d.severity === "error")
      .map((d) => `${d.code} ${d.message}`);
  const bare = withHeading("heading=false");
  assert.deepEqual(errors(bare), []);
  assert.match(JSON.stringify(bare.tree), /"heading":"false"/);
  assert.deepEqual(errors(withHeading("heading=true")), []);
  assert.deepEqual(errors(withHeading("heading=maybe")), [
    'L-006 ::chart-asset heading: "maybe" is not one of true, false.',
  ]);
  const diagram = compilePresentation(
    text.replace(line, `::diagram{#e-chart ref=ws/${CHART} heading=false}`),
    contract,
  );
  assert.ok(
    errors(diagram).includes("L-006 ::diagram has no attribute heading."),
  );
});
