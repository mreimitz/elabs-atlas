/**
 * DG-137: a heading id (`{#s-vmc}`) is drawn nowhere, in every place a document body is drawn
 * (`DOCUMENT_BODY_EXTENSIONS`), while the guidance block (DG-140) still draws. Rendering only.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { DocumentationMarkdown, PrintHeadingIdentityContext } = await load(
  "src/documentation/documentation-markdown.tsx",
);
const { DOCUMENT_BODY_EXTENSIONS } = await load(
  "src/managed/document-guidance-extension.tsx",
);
const { parseMarkdown } =
  await import("@elabs-ai/components-editor/markdown/parse");

const draw = (text) =>
  renderToStaticMarkup(
    h(DocumentationMarkdown, { text, extensions: DOCUMENT_BODY_EXTENSIONS }),
  );

test("a generated id is not drawn and the heading keeps its words", () => {
  const html = draw("## Parts of this design {#s-vmc}\n\nBody.");
  assert.doesNotMatch(html, /\{#/);
  assert.doesNotMatch(html, /s-vmc/);
  assert.match(html, />Parts of this design</);
});

test("a hand-written valid id is removed too, with no element id in its place", () => {
  const html = draw("# Overview {#root}\n\nText.\n\nSetext {#a-b}\n---");
  assert.doesNotMatch(html, /\{#/);
  assert.doesNotMatch(html, /root"|id="|href=/);
  assert.match(html, />Overview</);
  assert.match(html, />Setext</);
});

test("native print retains the validated identity without drawing it as heading text", () => {
  const html = renderToStaticMarkup(
    h(
      PrintHeadingIdentityContext.Provider,
      { value: true },
      h(DocumentationMarkdown, {
        text: "## Parts of this design {#s-vmc}",
        extensions: DOCUMENT_BODY_EXTENSIONS,
      }),
    ),
  );
  assert.match(html, /data-document-heading="s-vmc"/);
  assert.doesNotMatch(html, /\{#/);
  assert.match(html, />Parts of this design<\/h4>/);
  assert.doesNotMatch(html, /\sid="|href=/);
});

test("an invalid id, a mid-heading id and braces in other blocks stay as typed", () => {
  const html = draw(
    [
      "## Bad {#Bad}",
      "",
      "## Middle {#s-abc} tail",
      "",
      "Paragraph {#x}",
      "",
      "- item {#x}",
      "",
      "```",
      "code {#x}",
      "```",
      "",
      "## With `code {#s-in}`",
    ].join("\n"),
  );
  assert.match(html, /Bad \{#Bad\}/);
  assert.match(html, /Middle \{#s-abc\} tail/);
  assert.match(html, /Paragraph \{#x\}/);
  assert.match(html, /item \{#x\}/);
  assert.match(html, /code \{#x\}/);
  // The id sits inside code, so the line does not end with it: the parser reads no id there.
  assert.match(html, /code \{#s-in\}/);
});

test("the parsed tree is left as it was and the text is never changed", () => {
  const text = "## Parts {#s-vmc}";
  const tree = parseMarkdown(text);
  const before = JSON.stringify(tree);
  const out = DOCUMENT_BODY_EXTENSIONS.reduce(
    (t, e) => (e.transform ? e.transform(t) : t),
    tree,
  );
  assert.equal(JSON.stringify(tree), before);
  assert.notEqual(out, tree);
  assert.equal(text, "## Parts {#s-vmc}");
});

test("a guidance block still draws next to a heading with an id", () => {
  const html = draw(
    "# Summary {#s-sum}\n\n:::guidance\nState the goal.\n:::\n",
  );
  assert.doesNotMatch(html, /\{#/);
  assert.match(html, /State the goal\./);
  assert.match(html, />Summary</);
});
