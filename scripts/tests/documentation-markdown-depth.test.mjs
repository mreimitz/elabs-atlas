/**
 * DG-139, finding F1 of the sanitisation review: deep nesting must never make the safe Markdown
 * renderer throw. 2,000 nested `>` overflowed the stack while drawing, and 10,000 overflow the
 * library's parser itself; the document, publication and review pages then drew nothing. The
 * renderer now draws content nested deeper than `MAX_MARKDOWN_DEPTH` as its plain text, and the
 * text's paragraphs as plain text when the parser gives up. Ordinary documents are unchanged
 * (`documentation-markdown-extensions.test.mjs` holds the golden).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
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
const { DocumentationMarkdown, MAX_MARKDOWN_DEPTH } = await load(
  "src/documentation/documentation-markdown.tsx",
);
const { createBodyExtensions } = await load(
  "src/managed/use-document-references.ts",
);

const draw = (text, extensions) =>
  renderToStaticMarkup(
    createElement(DocumentationMarkdown, { text, extensions }),
  );
const count = (html, tag) => html.split(`<${tag}`).length - 1;

test("2,000 nested block quotes draw, capped, with their text", () => {
  const html = draw(`${">".repeat(2000)} deepest words`);
  assert.match(html, /deepest words/);
  assert.ok(count(html, "blockquote") < MAX_MARKDOWN_DEPTH);
  assert.ok(count(html, "blockquote") > 10);
});

test("2,000 nested block quotes draw through the document page's own extensions", () => {
  const text = `# Title\n\n${">".repeat(2000)} deepest words\n\nAfter.`;
  const html = draw(text, createBodyExtensions()(text, null));
  assert.match(html, /deepest words/);
  assert.match(html, /After\./);
});

test("10,000 nested block quotes, which the parser cannot read, draw as plain text", () => {
  const text = `Before.\n\n${">".repeat(10000)} deepest words\n\nAfter.`;
  const html = draw(text);
  assert.match(html, /deepest words/);
  assert.match(html, /Before\./);
  assert.match(html, /After\./);
  assert.equal(count(html, "blockquote"), 0);
  const extended = draw(text, createBodyExtensions()(text, null));
  assert.match(extended, /deepest words/);
});

test("a list nested past the cap keeps every item's text and no bare text in a list", () => {
  const depth = 120;
  const text = Array.from(
    { length: depth },
    (_, i) => `${"  ".repeat(i)}- item${i}`,
  ).join("\n");
  const html = draw(text);
  for (let i = 0; i < depth; i += 1)
    assert.match(html, new RegExp(`item${i}\\b`), `item${i} is drawn`);
  // Every list's direct content is a list item, never text.
  assert.doesNotMatch(html, /<ul[^>]*>[^<]/);
  assert.doesNotMatch(html, /<\/li>[^<]+<\/ul>/);
});

test("blocks that only the Atlas grammar keeps open never nest past the cap", () => {
  // The parser closes each `:::internal` at `::::`, so it reads flat blocks; the page's own
  // extensions then nest them, because the Atlas grammar keeps them open. Review finding.
  const depth = 1900;
  const text = `${":::internal\n::::\n".repeat(depth)}deepest words\n\n${":::\n".repeat(depth)}`;
  const html = draw(text, createBodyExtensions()(text, null));
  assert.match(html, /deepest words/);
});

test("a table near the cap keeps its rows and cells, never bare text", () => {
  for (let quotes = 95; quotes <= 99; quotes += 1) {
    const prefix = `${">".repeat(quotes)} `;
    const text = ["| head | other |", "| --- | --- |", "| cellA | cellB |"]
      .map((line) => prefix + line)
      .join("\n");
    const html = draw(text);
    assert.match(html, /cellA/, `${quotes} quotes`);
    assert.doesNotMatch(html, /<(tr|tbody|thead|table)[^>]*>[^<]/);
  }
});

test("nesting below the cap is drawn in full", () => {
  const depth = 40;
  const html = draw(`${">".repeat(depth)} inner`);
  assert.equal(count(html, "blockquote"), depth);
  assert.match(html, /inner/);
});
