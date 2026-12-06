/**
 * DG-372 (RS-33 contract 1 section 3): the Web presentation's type scale and spacing, read from
 * the real renderer's markup (the whitepaper fixture through the body extensions and the Web
 * layout) with `web-grid.css` applied in JSDOM for a 1392 px and a 390 px container
 * (`helpers/reader-frame-css.mjs` evaluates the container queries). Every expected value is
 * `tests/fixtures/document-reader/frame/tokens.json`'s. DG-568 (contract change: the reader's
 * smaller scale) set them to: title 30/36, chapter (`#`, drawn as h2 in the Web presentation)
 * 24/30 at -0.012em with 72 px above, section (h3) 19/26 with 48 px, subsection (h4) 16/24 with
 * 32 px, 12 px from a heading to its content, body 15/24, tables 14/22, captions 13/18, 20 px
 * between paragraphs, 8 px between list items, 40 px above a figure and 20 px below; below 640 px
 * title 26/32, chapter 22/28, section 18/24, body 15/24 (the one body size). Headings take the
 * strong foreground token. These replace RS-33's (title 36/42, chapter 28/34, body 18/29, tables
 * 16/26, captions 14/20), which had replaced DG-285's. Rendered pixels at 1718/1392/390 are the
 * walk's.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { length, styledAt, substitute } from "./helpers/reader-frame-css.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;
const CSS = readFileSync(
  `${root}src/managed/document-web/web-grid.css`,
  "utf8",
);
const TOKENS = JSON.parse(
  readFileSync(
    `${root}tests/fixtures/document-reader/frame/tokens.json`,
    "utf8",
  ),
);
const PROSE = '[data-slot="documentation-prose"][data-variant="document"]';
const WIDE = 1392;
const PHONE = 390;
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

Another paragraph.

## A section to measure

More prose.

- A listed point
- Another listed point

### A subsection to measure

The last words.
`;

let markup;
async function page(pane) {
  if (!markup) {
    const { DocumentationMarkdown } = await load(
      "src/documentation/documentation-markdown.tsx",
    );
    const { bodyExtensionsOf } = await load(
      "src/managed/use-document-references.ts",
    );
    const { webLayoutExtension } = await load(
      "src/managed/document-web/web-layout-extension.tsx",
    );
    markup = renderToStaticMarkup(
      h(DocumentationMarkdown, {
        text: TEXT,
        variant: "document",
        extensions: [
          ...bodyExtensionsOf(TEXT, null, { images: null }),
          webLayoutExtension(TEXT),
        ],
      }),
    );
  }
  const { document, style } = styledAt(
    `${TEXT_BODY_ROLE}${CSS}`,
    pane,
    `<div data-slot="markdown-preview" data-presentation="web">${markup}</div>`,
  );
  const heading = (tag, text) =>
    [...document.querySelectorAll(tag)].find(
      (node) => node.textContent === text,
    );
  /** A property in px: rem, em of nothing, and variables resolved. */
  const px = (element, property) =>
    length(
      substitute(style(element).getPropertyValue(property), style(element)),
      pane,
    );
  /** [size, line height] in px. */
  const type = (element) => [
    px(element, "font-size"),
    px(element, "line-height"),
  ];
  return { document, style, heading, px, type };
}

test("Web headings: chapter h2, section h3, subsection h4 at the tokens' sizes and spacing", async () => {
  const { wide, phone, weights, tracking } = TOKENS.type;
  const { spacing } = TOKENS;
  const expected = [
    [
      "h2",
      "A chapter to measure",
      "chapter",
      wide.chapter,
      phone.chapter,
      spacing.beforeChapter,
    ],
    [
      "h3",
      "A section to measure",
      "section",
      wide.section,
      phone.section,
      spacing.beforeSection,
    ],
    [
      "h4",
      "A subsection to measure",
      "subsection",
      wide.subsection,
      wide.subsection,
      spacing.beforeSubsection,
    ],
  ];
  for (const pane of [WIDE, PHONE]) {
    const { style, heading, px, type } = await page(pane);
    for (const [tag, text, role, wideType, phoneType, before] of expected) {
      const node = heading(tag, text);
      assert.ok(node, `${text} is drawn as ${tag}`);
      assert.ok(
        node.parentElement.hasAttribute("data-web-block"),
        `${text} sits in its block's wrapper`,
      );
      assert.deepEqual(
        type(node),
        pane === WIDE ? wideType : phoneType,
        `${pane}px ${text}`,
      );
      assert.equal(
        style(node).fontWeight,
        String(weights[role]),
        `${text}: weight`,
      );
      assert.equal(
        style(node).color,
        "var(--foreground-1)",
        `${text}: strong foreground`,
      );
      assert.equal(
        px(node, "margin-block-start"),
        before,
        `${text}: space above`,
      );
      assert.equal(
        px(node.parentElement, "margin-block-start"),
        0,
        `${text}: its wrapper adds none`,
      );
      // 12 px from the heading to its content.
      assert.equal(
        px(node.parentElement.nextElementSibling, "margin-block-start"),
        spacing.headingToContent,
        `${text}: to its content`,
      );
    }
    const chapter = heading("h2", "A chapter to measure");
    assert.equal(style(chapter).letterSpacing, tracking.chapter);
    // Owner 2026-11-29: no hairline above a chapter, so no room kept for one.
    assert.equal(style(chapter).getPropertyValue("padding-block-start"), "");
    assert.equal(style(chapter).getPropertyValue("border-block-start"), "");
  }
});

test("Web body, list, table, caption, code and figure spacing", async () => {
  const { wide, phone, weights } = TOKENS.type;
  const { spacing } = TOKENS;
  for (const pane of [WIDE, PHONE]) {
    const { document, style, px, type } = await page(pane);
    const body = pane === WIDE ? wide.body : phone.body;
    const prose = document.querySelector(
      '[data-slot="documentation-prose"][data-variant="document"]',
    );
    assert.deepEqual(type(prose), body, `${pane}px: body`);
    assert.equal(style(prose).getPropertyValue("gap"), "0", "no uniform gap");
    const paragraphs = [
      ...prose.querySelectorAll(":scope > [data-web-block] > p"),
    ];
    const p = paragraphs.find(
      (node) => node.textContent === "Another paragraph.",
    );
    assert.ok(p?.classList.contains("text-body"), "drawn with the 14 px role");
    assert.deepEqual(
      type(p),
      body,
      `${pane}px: a paragraph is body, not 14 px`,
    );
    assert.equal(
      style(p).fontWeight === "" ? 400 : Number(style(p).fontWeight),
      weights.body,
    );
    assert.equal(
      px(p.parentElement, "margin-block-start"),
      spacing.paragraph,
      "between paragraphs",
    );
    const list = prose.querySelector(":scope > [data-web-block] > :is(ul, ol)");
    assert.ok(list, "the text has a list");
    assert.deepEqual(type(list), body, `${pane}px: a list is body`);
    const item = list.querySelector(":scope > li + li");
    assert.equal(
      px(item, "margin-block-start"),
      spacing.listItem,
      "between list items",
    );
    const table = prose.querySelector("table");
    assert.ok(table, "the fixture has a table");
    for (const cell of [
      table,
      table.querySelector("th"),
      table.querySelector("td"),
    ])
      assert.deepEqual(type(cell), wide.dense, `${pane}px: table text 14/22`);
    const code = [...prose.querySelectorAll("code")].find(
      (node) => node.textContent === "inline code",
    );
    assert.ok(code, "inline code drawn");
    assert.equal(style(code).fontSize, "0.9em", "inline code 0.9em");
    const figure = [
      ...prose.querySelectorAll(
        ':scope > [data-web-block][data-role="diagram"]',
      ),
    ].find(
      (node) =>
        node.previousElementSibling?.getAttribute("data-role") !== "heading",
    );
    assert.ok(figure, "the fixture's diagram has a wrapper with its role");
    // R1 (a breakout right after a breakout) adds one paragraph step to the 40 px.
    assert.equal(
      px(figure, "margin-block-start"),
      spacing.figureAbove +
        (figure.hasAttribute("data-gap") ? spacing.paragraph : 0),
      "above a figure",
    );
    const after = figure.nextElementSibling;
    assert.equal(px(figure, "margin-block-end"), 0);
    assert.equal(
      px(after, "margin-block-start") -
        (after.hasAttribute("data-gap") ? 20 : 0) >=
        spacing.figureBelow,
      true,
      "below a figure",
    );
  }
  // A caption under its figure (`figcaption[of wide]` left the role table, DG-372).
  const drawn = styledAt(
    CSS,
    WIDE,
    '<div data-slot="markdown-preview" data-presentation="web"><div data-slot="documentation-prose" data-variant="document"><div data-web-block="image#0" data-role="image"><figure><img alt=""><figcaption>A caption</figcaption></figure></div></div></div>',
  );
  const caption = drawn.document.querySelector("figcaption");
  const captionPx = (property) =>
    length(
      substitute(
        drawn.style(caption).getPropertyValue(property),
        drawn.style(caption),
      ),
      WIDE,
    );
  assert.deepEqual(
    [captionPx("font-size"), captionPx("line-height")],
    wide.caption,
    "caption 13/18",
  );
  assert.equal(
    captionPx("margin-block-start"),
    spacing.captionAbove,
    "10 px above a caption",
  );
});
test("Web main title by its data-part hook, and the reading pane on the card surface", () => {
  const { wide, phone, weights, tracking } = TOKENS.type;
  const hero = (tag) =>
    `<div data-slot="markdown-preview" data-presentation="web"><div data-slot="documentation-prose" data-variant="document"><div data-web-block="hero#0" data-role="hero"><header class="atlas-web-hero" data-position="main"><div data-part="text"><${tag} data-part="title">Title</${tag}></div></header></div></div></div><div data-slot="product-page"><div data-slot="profile-header"><h1 data-part="title">Product</h1></div></div>`;
  for (const tag of ["p", "h1"])
    for (const pane of [WIDE, PHONE]) {
      const { document, style } = styledAt(CSS, pane, hero(tag));
      const title = document.querySelector(
        '.atlas-web-hero [data-part="title"]',
      );
      const s = style(title);
      const rem = (value) => parseFloat(value) * 16;
      assert.deepEqual(
        [rem(s.fontSize), rem(s.lineHeight)],
        pane === WIDE ? wide.title : phone.title,
        `${tag} title at ${pane}px`,
      );
      assert.equal(s.fontWeight, String(weights.title));
      assert.equal(s.letterSpacing, tracking.title);
      assert.equal(s.color, "var(--foreground-1)");
      const reading = style(
        document.querySelector('[data-slot="markdown-preview"]'),
      );
      assert.equal(
        reading.backgroundColor,
        "var(--card)",
        "the reading pane is the card surface",
      );
      // The product page's name keeps DG-311's size (RS-33 contract 1 section 7).
      const product = style(
        document.querySelector(
          '[data-slot="product-page"] [data-part="title"]',
        ),
      );
      assert.equal(product.fontSize, pane === WIDE ? "2.5rem" : "2rem");
    }
});

/**
 * DG-374's lane groups wrap the body blocks a margin block stands beside (an aside, the
 * footnotes after the last paragraph): those paragraphs and lists are still the body (DG-568:
 * 15/24 at every width; it was 19/31 and 17/28 below 640 px), never the prose components'
 * 14 px role. The reader walk's last
 * paragraph before the footnotes was drawn 14 px.
 * DG-378 (contract change): RS-33 contract 4 section 5, item 1: "Notes: the footnotes. On a
 * container with a lane each footnote is also drawn in the lane beside the paragraph that refers
 * to it". The list of footnotes stands on the text track and no longer groups the last paragraph;
 * the last paragraph refers to its own note, whose lane copy stands beside it.
 */
test("Web body in a lane group: the paragraphs and lists beside a margin block or a footnote's lane copy are body", async () => {
  const { wide, phone } = TOKENS.type;
  const text = `# A chapter

The anchor paragraph.[^1]

:::aside
A note beside it.
:::

- A listed point beside the note
- Another listed point

## A section

The last paragraph, which its own note stands beside.[^2]

[^1]: The footnote.
[^2]: The last paragraph's footnote.
`;
  const { DocumentationMarkdown } = await load(
    "src/documentation/documentation-markdown.tsx",
  );
  const { bodyExtensionsOf } = await load(
    "src/managed/use-document-references.ts",
  );
  const { webLayoutExtension } = await load(
    "src/managed/document-web/web-layout-extension.tsx",
  );
  const drawn = renderToStaticMarkup(
    h(DocumentationMarkdown, {
      text,
      variant: "document",
      extensions: [
        ...bodyExtensionsOf(text, null, { images: null }),
        webLayoutExtension(text),
      ],
    }),
  );
  for (const pane of [WIDE, PHONE]) {
    const { document, style } = styledAt(
      `${TEXT_BODY_ROLE}${CSS}`,
      pane,
      `<div data-slot="markdown-preview" data-presentation="web">${drawn}</div>`,
    );
    const px = (element, property) =>
      length(
        substitute(style(element).getPropertyValue(property), style(element)),
        pane,
      );
    const type = (element) => [
      px(element, "font-size"),
      px(element, "line-height"),
    ];
    const body = pane === WIDE ? wide.body : phone.body;
    const grouped = [
      ...document.querySelectorAll(
        `${PROSE} > [data-web-lane-group] > [data-web-block] > :is(p, ul, ol)`,
      ),
    ];
    const text = (node) => node.textContent.replace(/\s+/g, " ").trim();
    const anchor = grouped.find((n) => text(n).startsWith("The anchor"));
    const list = grouped.find((n) => n.matches("ul, ol"));
    const last = grouped.find((n) => text(n).startsWith("The last paragraph"));
    assert.ok(
      anchor && list && last,
      "the anchor, the list and the last paragraph stand in lane groups",
    );
    for (const node of [anchor, list, last, list.querySelector("li")])
      assert.deepEqual(
        type(node),
        body,
        `${pane}px: "${text(node).slice(0, 24)}" is body, not 14 px`,
      );
    assert.equal(
      px(list.querySelector(":scope > li + li"), "margin-block-start"),
      TOKENS.spacing.listItem,
      "between list items in a group",
    );
  }
});
