/**
 * DG-284 (RS-24 §4, acceptance A01): the Pages contents panel lists what the Web section menu
 * lists, from the same heading index: a section inside columns once and at its true level, the
 * title and a faq's question never, a whole-document include one chapter with its own chapters
 * under it, `::menu` renames honoured. A passage the pages split over a page break still lists
 * its chapters.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = (path) =>
  runnerImport(`${root}${path}`, { server: { fs: { strict: false } } }).then(
    (result) => result.module,
  );
const { indexedContents, contentsHeadings } = await load(
  "src/managed/document-contents.ts",
);
const { deriveWebMenu } = await load("src/managed/document-web/web-menu.ts");

const TEXT = [
  "# API reference",
  "",
  "## 1 Overview",
  "",
  "Intro.",
  "",
  "## 2 Access",
  ":::columns",
  "::::column",
  "### 2.1 Keys {#keys}",
  "::::",
  "::::column",
  "### 2.2 Scopes",
  "::::",
  ":::",
  "",
  "## 3 Endpoints",
  '::menu{title="3 Endpoint list"}',
  "",
  ":::faq",
  "### Is there a sandbox?",
  "Yes.",
  ":::",
  "",
  "### 3.1 Documents",
  "",
  "::include{ref=ws/0f3c1a2b-0000-4000-8000-00000000000a}",
  "",
].join("\n");

/** The pages as the print layout draws them: every heading, the include as a passage. */
const PAGES = `<div id="pages">
  <section data-slot="document-print-cover"><h1>API reference</h1></section>
  <h1>API reference</h1>
  <h2>1 Overview</h2>
  <h2>2 Access</h2>
  <div class="columns"><h3>2.1 Keys</h3><h3>2.2 Scopes</h3></div>
  <h2>3 Endpoints</h2>
  <details><summary><h3>Is there a sandbox?</h3></summary></details>
  <h3>3.1 Documents</h3>
  <div data-embed-offset="OFFSET"><h2>Install</h2><p>Steps.</p><h2>Use</h2></div>
</div>`;

test("the pages' contents follow the heading index, not the drawn heading ranks", () => {
  const offset = TEXT.indexOf("::include");
  const menu = deriveWebMenu(
    TEXT,
    ({ offset: at }) =>
      at === offset
        ? { title: "Guide", text: "## Install\n\nSteps.\n\n## Use\n" }
        : null,
    "api",
  );
  const dom = new JSDOM(PAGES.replace("OFFSET", String(offset)));
  const pages = dom.window.document.getElementById("pages");
  const listed = indexedContents(pages, menu).map(({ level, text }) => [
    level,
    text,
  ]);
  assert.deepEqual(listed, [
    [1, "1 Overview"],
    [1, "2 Access"],
    [2, "2.1 Keys"],
    [2, "2.2 Scopes"],
    [1, "3 Endpoint list"],
    [2, "3.1 Documents"],
    [1, "Guide"],
    [2, "Install"],
    [2, "Use"],
  ]);
  // The rank rule it replaces lists the title heading, and never a renamed chapter's name.
  const ranks = contentsHeadings(pages).map(({ text }) => text);
  assert.ok(ranks.includes("API reference"));
  assert.ok(!ranks.includes("3 Endpoint list"));
});

test("an include the pages split over a page break still lists its own chapters", () => {
  // Paged.js draws a passage that runs over a page break as one piece per page, each carrying
  // the passage's offset; the first piece may hold none of its headings (seen 2026-11-01: the
  // piece on page 5 was empty, Install and Use sat in the piece on page 6).
  const offset = TEXT.indexOf("::include");
  const menu = deriveWebMenu(
    TEXT,
    ({ offset: at }) =>
      at === offset
        ? { title: "Guide", text: "## Install\n\nSteps.\n\n## Use\n" }
        : null,
    "api",
  );
  const split = PAGES.replace(
    '<div data-embed-offset="OFFSET"><h2>Install</h2><p>Steps.</p><h2>Use</h2></div>',
    '<div class="page"><div data-embed-offset="OFFSET"></div></div>' +
      '<div class="page"><div data-embed-offset="OFFSET"><h2>Install</h2><p>Steps.</p><h2>Use</h2></div></div>',
  );
  assert.notEqual(split, PAGES);
  const dom = new JSDOM(split.replaceAll("OFFSET", String(offset)));
  const pages = dom.window.document.getElementById("pages");
  const listed = indexedContents(pages, menu);
  assert.deepEqual(
    listed.slice(-3).map(({ level, text }) => [level, text]),
    [
      [1, "Guide"],
      [2, "Install"],
      [2, "Use"],
    ],
  );
  // The chapter goes to where the passage starts: its first piece.
  assert.equal(
    listed.at(-3).element,
    pages.querySelectorAll("[data-embed-offset]")[0],
  );
});
