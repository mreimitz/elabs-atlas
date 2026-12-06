/**
 * DG-377 (RS-33 contract 4 sections 1, 2 and 4): the hub blocks and the reference archetype as
 * the real renderer draws them (the body extensions, the hub blocks, the Web layout) with the real
 * stylesheets applied in JSDOM. Directory rows sit on the one template and show their count; a
 * link the reader may not open keeps its words and is no link; the meta shows the resolved state
 * and date; routes are cards; a dropped label heading keeps its id at its place; tables with
 * equal headers share one template; the asset icon shows in rows and routes only; the reference
 * body is 15/24 (DG-568: the reader's one body size; it was 17/27) with chapter and section numbers. It fails on the old styles, or if a selector no
 * longer matches what the renderer draws. Rendered pixels and focus order are the browser walk's.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { createElement as h, forwardRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { flatten } from "./helpers/reader-frame-css.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;
const read = (file) => readFileSync(`${root}${file}`, "utf8");
const OWN_CSS = read("src/managed/document-web/web-archetypes.css");
const CSS = [
  ".text-body { font-size: 0.875rem; line-height: 1.25rem; }",
  read("src/managed/document-web/web-grid.css"),
  OWN_CSS,
].join("\n");
const ws = (n) => `ws/00000000-0000-4000-8000-00000000000${n}`;
const px = (value) =>
  value.endsWith("rem") ? `${parseFloat(value) * 16}px` : value;

const HUB = `---
title: Hub
reader: hub
---
# Start here

- **New here:** [Intro](${ws(1)}) → [Guide](${ws(2)})
- **Building:** [Guide](${ws(2)}) → [API](${ws(3)})

## Files {#files}

- [Intro](${ws(1)}) - what it is
- [Guide](${ws(2)}) - how to start
- [Gone](${ws(9)}) - a document the reader may not open

# Tables

| Doc | Purpose |
| --- | --- |
| [Intro](${ws(1)}) | what it is |
| [API](${ws(3)}) | the calls |

| Name | Meaning |
| --- | --- |
| a | short |

| Name | Meaning |
| --- | --- |
| a much longer name | x |

See [Intro](${ws(1)}) in running text.
`;

const REFERENCE = `---
title: Reference
reader: reference
---
Opening words.

## Before

Words before any chapter.

# One

Words.

## A

Words.

## B

# Two

## C

Words.
`;

const READS = {
  1: { publicationId: "p1", updatedAt: "2026-11-01T10:00:00.000Z" },
  2: { publicationId: null, updatedAt: "2026-10-02T10:00:00.000Z" },
  3: { publicationId: "p3", updatedAt: "2026-09-03T10:00:00.000Z" },
};

const entry = () => load("scripts/tests/helpers/web-archetypes-entry.ts");

/** The hosted app's link layer, reduced to an anchor that draws the asset icon. */
const LayerLink = forwardRef(function LayerLink({ href, children }, ref) {
  return h(
    "a",
    { href, ref, "data-layer-link": "" },
    h("svg", { "data-slot": "link-icon", "data-link-icon": "asset" }),
    children,
  );
});

async function page(text, { pane = 1200, archetype } = {}) {
  const e = await entry();
  e.provideLinkLayer(LayerLink);
  e.configureManaged({
    client: {
      getDocument: async (id) => {
        const n = id.slice(-1);
        if (!READS[n]) throw new Error("not readable");
        return { value: { id, ...READS[n] }, etag: "e" };
      },
      getPublishedDocument: async () => {
        throw new Error("not readable");
      },
    },
  });
  e.clearDirectoryMetaCache();
  await Promise.all(
    [1, 2, 3, 9].map((n) =>
      e.readDirectoryMeta(`00000000-0000-4000-8000-00000000000${n}`),
    ),
  );
  const chosen = archetype ?? e.documentArchetype(text).archetype;
  let markup;
  try {
    markup = renderToStaticMarkup(
      h(e.DocumentationMarkdown, {
        text,
        variant: "document",
        extensions: [
          ...e.bodyExtensionsOf(text, null, { images: null }),
          e.documentLinksExtension,
          e.hubBlocksExtension(text, chosen),
          e.webLayoutExtension(text),
        ],
      }),
    );
  } finally {
    e.provideLinkLayer(null);
  }
  const dom = new JSDOM(
    `<!doctype html><html><head><style>${flatten(CSS, pane)}</style></head><body><div data-slot="markdown-preview" data-presentation="web" data-archetype="${chosen}">${markup}</div></body></html>`,
  );
  return {
    e,
    archetype: chosen,
    document: dom.window.document,
    style: (element) => dom.window.getComputedStyle(element),
  };
}

const wrapperOf = (element) => element.closest("[data-web-block]");
const words = (element) => element.textContent.replace(/\s+/g, " ").trim();

test("directory rows share the one template, show their count and the resolved meta", async () => {
  const { e, archetype, document, style } = await page(HUB);
  assert.equal(archetype, "hub");
  const directories = [
    ...document.querySelectorAll('[data-slot="atlas-directory"]'),
  ];
  assert.equal(directories.length, 2, "the list and the two-column table");
  assert.deepEqual(
    directories.map((d) => words(d.querySelector('[data-part="count"]'))),
    [e.HUB_LABELS.rows(3), e.HUB_LABELS.rows(2)],
  );
  for (const directory of directories) {
    // DG-568 contract change: a directory stands on the text track (it was wide).
    assert.equal(wrapperOf(directory).getAttribute("data-track"), "body");
    assert.equal(
      style(directory).getPropertyValue("--atlas-directory-columns").trim(),
      e.DIRECTORY_COLUMNS,
    );
    for (const row of directory.querySelectorAll(
      '[data-slot="atlas-directory-row"]',
    )) {
      const s = style(row);
      assert.equal(s.display, "grid");
      assert.equal(s.gridTemplateColumns, "var(--atlas-directory-columns)");
      // DG-568 contract change: dense rows are 14/22 under the 15/24 body (they were 16/26).
      assert.equal(px(s.fontSize), "14px", "rows are dense text");
      assert.equal(px(s.lineHeight), "22px");
      assert.deepEqual(
        [...row.children].map((c) => c.getAttribute("data-part")),
        ["title", "purpose", "meta"],
      );
    }
  }
  const rows = [
    ...directories[0].querySelectorAll('[data-slot="atlas-directory-row"]'),
  ];
  assert.deepEqual(
    rows.map((row) => [
      words(row.querySelector('[data-part="title"]')),
      words(row.querySelector('[data-part="purpose"]')),
      row.getAttribute("data-meta"),
      row.querySelector('[data-part="meta"] [data-state]')?.textContent ?? "",
    ]),
    [
      ["Intro", "what it is", "ready", e.HUB_LABELS.published],
      ["Guide", "how to start", "ready", e.HUB_LABELS.draft],
      ["Gone", "a document the reader may not open", "restricted", ""],
    ],
  );
  assert.equal(
    rows[0].querySelector("time").getAttribute("datetime"),
    READS[1].updatedAt,
  );
  // A link the reader may not open: its words, no link, no meta.
  assert.equal(rows[2].querySelector("a"), null);
  assert.equal(
    words(rows[2].querySelector('[data-part="restricted"]')),
    "Gone",
  );
  assert.equal(rows[2].querySelector('[data-part="meta"]').children.length, 0);
  assert.match(
    rows[0].querySelector('[data-part="title"] a').getAttribute("href"),
    /^#/,
  );
});

test("below 640 px a row stacks title, purpose and meta in one column", async () => {
  const { document, style } = await page(HUB, { pane: 600 });
  const row = document.querySelector('[data-slot="atlas-directory-row"]');
  assert.equal(style(row).gridTemplateColumns, "minmax(0, 1fr)");
});

test("routes are cards: label linking the chain's first document, N documents, the chain", async () => {
  const { e, document } = await page(HUB);
  const routes = document.querySelector('ul[data-slot="atlas-routes"]');
  assert.ok(routes, "the routes list is drawn as cards");
  // DG-568 contract change: route cards stand on the text track (they were wide).
  assert.equal(wrapperOf(routes).getAttribute("data-track"), "body");
  const cards = [...routes.querySelectorAll('[data-slot="atlas-route-card"]')];
  assert.deepEqual(
    cards.map((card) => [
      words(card.querySelector('[data-part="label"]')),
      words(card.querySelector('[data-part="count"]')),
      card.querySelectorAll('[data-part="chain"] a').length,
    ]),
    [
      ["New here", e.HUB_LABELS.rows(2), 2],
      ["Building", e.HUB_LABELS.rows(2), 2],
    ],
  );
  const label = cards[0].querySelector('[data-part="label"] a');
  const first = cards[0].querySelector('[data-part="chain"] a');
  assert.equal(label.getAttribute("href"), first.getAttribute("href"));
});

test("a hub drops the Files label over one directory and keeps its id at its place", async () => {
  const { document } = await page(HUB);
  const headings = [...document.querySelectorAll("h2, h3, h4")].map(words);
  assert.ok(!headings.includes("Files"), `no Files heading: ${headings}`);
  const anchor = document.getElementById("files");
  assert.ok(anchor, "the dropped heading's id stays");
  assert.equal(anchor.getAttribute("data-slot"), "atlas-dropped-heading");
  assert.equal(
    Number(wrapperOf(anchor).getAttribute("data-offset")),
    HUB.indexOf("## Files"),
    "at the heading's own offset, where section links go",
  );
  // Outside a hub the heading is drawn.
  const article = await page(HUB, { archetype: "article" });
  assert.ok(
    [...article.document.querySelectorAll("h3")].some(
      (node) => words(node) === "Files",
    ),
  );
});

test("tables with equal headers share one template; a directory table and a lone table do not", async () => {
  const { document, style } = await page(HUB);
  const shared = [
    ...document.querySelectorAll('[data-slot="atlas-shared-table"]'),
  ];
  assert.equal(shared.length, 2);
  assert.equal(
    shared[0].getAttribute("style"),
    shared[1].getAttribute("style"),
  );
  assert.match(
    shared[0].getAttribute("style"),
    /--atlas-table-col-1:\s*[\d.]+%/,
  );
  for (const wrapper of shared) {
    assert.equal(style(wrapper.querySelector("table")).tableLayout, "fixed");
    assert.equal(
      style(wrapper.querySelector("th")).width,
      "var(--atlas-table-col-1, auto)",
    );
  }
  assert.equal(
    document.querySelector('[data-slot="atlas-directory"] table'),
    null,
    "the directory table is drawn as rows",
  );
});

test("the asset icon shows in directory rows and routes, never in running text", async () => {
  const { document, style } = await page(HUB);
  const icon = (scope) =>
    [...document.querySelectorAll(`${scope} [data-slot="link-icon"]`)].map(
      (node) => style(node).display,
    );
  const running = [...document.querySelectorAll("p")].find((p) =>
    words(p).startsWith("See"),
  );
  assert.ok(running.querySelector('[data-slot="link-icon"]'));
  assert.equal(
    style(running.querySelector('[data-slot="link-icon"]')).display,
    "none",
  );
  for (const scope of [
    '[data-slot="atlas-directory"]',
    '[data-slot="atlas-routes"]',
  ]) {
    const shown = icon(scope);
    assert.ok(shown.length > 0, scope);
    assert.ok(
      shown.every((d) => d !== "none"),
      `${scope}: ${shown}`,
    );
  }
});

// DG-568 contract change: the reader has one body size, 15/24, the reference included (it was
// 17/27 for a reference and 18/29 for the others); the narrow and reference scales match.
test("the reference body is 15/24 at every width, with no lead size, as other archetypes (DG-568)", async () => {
  for (const pane of [1200, 600]) {
    const { document, style } = await page(REFERENCE, { pane });
    const prose = document.querySelectorAll(
      '[data-slot="documentation-prose"] > [data-web-block] > p',
    );
    assert.ok(prose.length >= 3);
    for (const p of prose) {
      assert.equal(px(style(p).fontSize), "15px", `${pane}: ${words(p)}`);
      assert.equal(px(style(p).lineHeight), "24px", `${pane}: ${words(p)}`);
    }
  }
  const article = await page(REFERENCE, { archetype: "article" });
  const p = article.document.querySelector(
    '[data-slot="documentation-prose"] > [data-web-block] > p',
  );
  assert.equal(px(article.style(p).fontSize), "15px");
  assert.equal(px(article.style(p).lineHeight), "24px");
});

test("a reference numbers its chapters and the sections after the first chapter", async () => {
  const { document } = await page(REFERENCE);
  const dom = new JSDOM(`<!doctype html><style>${OWN_CSS}</style>`);
  const numbered = { chapter: [], section: [] };
  for (const rule of dom.window.document.styleSheets[0].cssRules) {
    if (!rule.selectorText?.includes("::before")) continue;
    const content = rule.style.getPropertyValue("content");
    const kind = content.includes("atlas-section") ? "section" : "chapter";
    const selector = rule.selectorText.replace(/::before/g, "");
    numbered[kind].push(...[...document.querySelectorAll(selector)].map(words));
    if (kind === "chapter")
      assert.match(content, /counter\(atlas-chapter, decimal-leading-zero\)/);
    else
      assert.match(
        content,
        /counter\(atlas-chapter\) "\." counter\(atlas-section\)/,
      );
  }
  assert.deepEqual(numbered.chapter, ["One", "Two"]);
  assert.deepEqual(numbered.section, ["A", "B", "C"], "not Before");
  // No other archetype numbers sections.
  const article = await page(REFERENCE, { archetype: "article" });
  for (const rule of dom.window.document.styleSheets[0].cssRules) {
    if (!rule.selectorText?.includes("::before")) continue;
    assert.equal(
      article.document.querySelectorAll(
        rule.selectorText.replace(/::before/g, ""),
      ).length,
      0,
    );
  }
});

test("a reference's chapter and section numbers are in the headings' accessible names", () => {
  // A counter in generated content is drawn but left out of the accessible name (Chromium reads
  // `.Scope` for `1.1 Scope`); the alternative text after `/` names the number, then a space. An
  // engine without alternative text keeps the declaration before it, so the drawing is the same.
  const body = OWN_CSS.replace(/\/\*[\s\S]*?\*\//g, "");
  const numbered = [...body.matchAll(/([^{}]*::before)\s*\{([^}]*)\}/g)].filter(
    ([, , rules]) => rules.includes("counter(atlas-"),
  );
  assert.equal(numbered.length, 2, "the chapter and the section number");
  for (const [, selector, rules] of numbered) {
    const contents = [...rules.matchAll(/(?<![-\w])content:\s*([^;]+);/g)].map(
      ([, value]) => value.replace(/\s+/g, " ").trim(),
    );
    assert.equal(contents.length, 2, selector);
    const [drawn, named] = contents;
    assert.ok(!drawn.includes("/"), `${selector}: ${drawn}`);
    assert.equal(named, `${drawn} / ${drawn} " "`, selector);
  }
});

test("the stylesheet is Web only, from theme tokens, without !important or an html prefix", () => {
  const dom = new JSDOM(`<!doctype html><style>${OWN_CSS}</style>`);
  const selectors = [];
  const walk = (rules) => {
    for (const rule of rules) {
      if (rule.cssRules && !rule.selectorText) walk(rule.cssRules);
      else if (rule.selectorText) selectors.push(rule.selectorText);
    }
  };
  walk(dom.window.document.styleSheets[0].cssRules);
  assert.ok(selectors.length > 10);
  for (const selector of selectors)
    for (const part of selector.split(/,(?![^(]*\))/))
      assert.match(part.trim(), /^\[data-presentation="web"\]/, part);
  const body = OWN_CSS.replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(body, /!important/);
  assert.doesNotMatch(body, /(^|[\s,])html\b/);
  assert.doesNotMatch(body, /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|oklch\(/i);
  assert.ok(
    body.includes("minmax(0, 5fr) minmax(0, 7fr) 132px"),
    "the directory template",
  );
});

// DG-378 (contract change): RS-33 contract 4 section 5, item 1: "Notes: the footnotes. On a
// container with a lane each footnote is also drawn in the lane beside the paragraph that refers
// to it". The list of footnotes stands on the text track and no longer groups the last paragraph;
// the last paragraph refers to its own note, whose lane copy stands beside it.
// DG-568 contract change: 15/24 (it was 17/27).
test("a reference's paragraphs and lists in a lane group (beside a note or a footnote's lane copy) are 15/24 too", async () => {
  const text = `---
title: Reference
reader: reference
---
# One

Words beside a note.[^1]

:::aside
A note.
:::

- A point beside the note
- Another point

## A

The last words, beside their own note.[^2]

[^1]: The footnote.
[^2]: The last words' footnote.
`;
  for (const pane of [1200, 600]) {
    const { archetype, document, style } = await page(text, { pane });
    assert.equal(archetype, "reference");
    const grouped = [
      ...document.querySelectorAll(
        '[data-slot="documentation-prose"] > [data-web-lane-group] > [data-web-block] > :is(p, ul)',
      ),
    ];
    assert.ok(
      grouped.some((n) => n.matches("ul")) &&
        grouped.some((n) => words(n).startsWith("The last words")),
      "a list and the last paragraph stand in lane groups",
    );
    for (const node of [
      ...grouped,
      ...grouped.flatMap((n) => [...n.querySelectorAll("li")]),
    ]) {
      assert.equal(px(style(node).fontSize), "15px", `${pane}: ${words(node)}`);
      assert.equal(
        px(style(node).lineHeight),
        "24px",
        `${pane}: ${words(node)}`,
      );
    }
  }
});
