/**
 * DG-285 (RS-24 "Document reader"): the Web presentation's type scale and rhythm, read from the
 * real renderer's markup (the whitepaper fixture through the body extensions and the Web
 * layout) with `web-grid.css` applied in JSDOM. Wide pane values: title 40/44 at 600 and -0.02em,
 * chapter (`#`, drawn as h3) 28/34 with 32 px over the grid's 16 px gap, section 22/28 and
 * subsection 18/24 with 8 px, 12 px from a heading to its text, body 16/26, technical tables
 * 14/21, figures 24 px around. JSDOM has no container queries, so the narrow values below 40rem
 * are checked as written in the stylesheet; rendered pixels at 1718/1024/390 are the walk's.
 * It would fail on the scale before this change (24/20/17/15 px headings, 14 px body) or if a
 * selector no longer matched what the renderer draws.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;
const CSS = readFileSync(
  `${root}src/managed/document-web/web-grid.css`,
  "utf8",
);
/**
 * The prose components' own 14 px `text-body` role (`ProseText`, `ProseList`,
 * `ProseBlockquote` of the published UI package), which the app's stylesheet gives every
 * paragraph, list and quote: the Web body has to win over it, not only over inheritance.
 */
const TEXT_BODY_ROLE = ".text-body { font-size: 0.875rem; }\n";
const TEXT = `${readFileSync(
  `${root}scripts/tests/fixtures/web-document-contract/05-tracks-whitepaper.md`,
  "utf8",
)}

# A chapter to measure

Some prose with \`inline code\` in it.

## A section to measure

More prose.

- A listed point
- Another listed point

### A subsection to measure

The last words.
`;

async function page() {
  const { DocumentationMarkdown } = await load(
    "src/documentation/documentation-markdown.tsx",
  );
  const { bodyExtensionsOf } = await load(
    "src/managed/use-document-references.ts",
  );
  const { webLayoutExtension } = await load(
    "src/managed/document-web/web-layout-extension.tsx",
  );
  const markup = renderToStaticMarkup(
    h(DocumentationMarkdown, {
      text: TEXT,
      variant: "document",
      extensions: [
        ...bodyExtensionsOf(TEXT, null, { images: null }),
        webLayoutExtension(TEXT),
      ],
    }),
  );
  const dom = new JSDOM(
    `<!doctype html><html><head><style>${TEXT_BODY_ROLE}${CSS}</style></head><body><div data-slot="markdown-preview" data-presentation="web">${markup}</div></body></html>`,
  );
  const { document } = dom.window;
  const style = (element) => dom.window.getComputedStyle(element);
  const heading = (tag, text) =>
    [...document.querySelectorAll(tag)].find(
      (node) => node.textContent === text,
    );
  return { document, style, heading };
}

test("Web headings: chapter, section and subsection sizes, weights and spacing", async () => {
  const { style, heading } = await page();
  const expected = [
    ["h3", "A chapter to measure", "28px", "34px", "32px"],
    ["h4", "A section to measure", "22px", "28px", "8px"],
    ["h5", "A subsection to measure", "18px", "24px", "8px"],
  ];
  for (const [tag, text, size, leading, top] of expected) {
    const node = heading(tag, text);
    assert.ok(node, `${text} is drawn as ${tag}`);
    assert.ok(
      node.parentElement.hasAttribute("data-web-block"),
      `${text} sits in its block's wrapper`,
    );
    const s = style(node);
    const px = (rem) => `${parseFloat(rem) * 16}px`;
    assert.equal(px(s.fontSize), size, `${text}: size`);
    assert.equal(px(s.lineHeight), leading, `${text}: line height`);
    assert.equal(s.fontWeight, "600", `${text}: weight`);
    assert.equal(px(s.marginTop), top, `${text}: space above over the gap`);
    assert.equal(
      px(s.marginBottom),
      "-4px",
      `${text}: 12 px to its text with the 16 px gap`,
    );
  }
});

test("Web body, table, code and figure rhythm", async () => {
  const { document, style } = await page();
  const prose = document.querySelector(
    '[data-slot="documentation-prose"][data-variant="document"]',
  );
  assert.equal(style(prose).fontSize, "1rem", "body 16 px");
  assert.equal(style(prose).lineHeight, "1.625rem", "body leading 26 px");
  assert.equal(style(prose).rowGap || style(prose).gap, "1rem", "16 px apart");
  const p = prose.querySelector("p");
  assert.equal(style(p).lineHeight, "1.625rem", "a paragraph keeps 26 px");
  const body = prose.querySelector(":scope > [data-web-block] > p");
  assert.ok(body?.classList.contains("text-body"), "drawn with the 14 px role");
  assert.equal(style(body).fontSize, "1rem", "a paragraph is 16 px, not 14");
  const list = prose.querySelector(":scope > [data-web-block] > :is(ul, ol)");
  assert.ok(list, "the text has a list");
  assert.equal(style(list).fontSize, "1rem", "a list is 16 px, not 14");
  const table = prose.querySelector("table");
  assert.ok(table, "the fixture has a table");
  assert.equal(style(table).fontSize, "0.875rem", "table 14 px");
  assert.equal(style(table).lineHeight, "1.3125rem", "table leading 21 px");
  const code = [...prose.querySelectorAll("code")].find(
    (node) => node.textContent === "inline code",
  );
  assert.ok(code, "inline code drawn");
  assert.equal(style(code).fontSize, "0.9em", "inline code 0.9em");
  const figure = prose.querySelector('[data-web-block][data-role="diagram"]');
  assert.ok(figure, "the fixture's diagram has a wrapper with its role");
  // JSDOM keeps the logical shorthand unexpanded.
  assert.equal(
    style(figure).marginBlock,
    "0.5rem",
    "24 px above and below a figure",
  );
});

test("Web title and the narrow pane's values as written", () => {
  const rule = (selectorEnd, body) =>
    assert.ok(
      CSS.includes(selectorEnd) && CSS.includes(body),
      `${selectorEnd} carries ${body}`,
    );
  rule('[data-part="title"] {\n  font-size: 2.5rem;', "line-height: 2.75rem;");
  rule("letter-spacing: -0.02em;", "font-weight: 600;");
  const narrow = CSS.split("@container atlas-web (width < 40rem)").slice(1);
  const all = narrow.join("\n");
  for (const value of [
    "font-size: 2rem;\n    line-height: 2.25rem;",
    "font-size: 1.5rem;\n    line-height: 1.875rem;\n    margin-top: 1rem;",
    "font-size: 1.25rem;\n    line-height: 1.625rem;",
    "line-height: 1.5625rem;",
  ])
    assert.ok(
      all.includes(value),
      `below 40rem: ${value.replace(/\n\s*/g, " ")}`,
    );
  assert.match(
    CSS,
    /@container atlas-web \(width >= 40rem\) \{\n {2}\[data-presentation="web"\] \.atlas-web-hero \{\n {4}padding-block: 2\.5rem 2rem;/,
    "the hero has 40 px above and 32 px below on a wide pane",
  );
});
