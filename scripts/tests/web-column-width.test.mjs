/**
 * Issue #22 (owner, 2026-11-06: "The web layout is now a bit too wide"): the Web view's one
 * shared column (owner decision 2026-10-28, DG-247: every block on the same left and right edge)
 * stops growing at 64rem, 1024px. It had grown to 90rem, so a 1570px pane (an 1880px window with
 * the sidebar open) drew a 1259px column whose hero picture ran twice as wide as the title above
 * it. Below a 1280px pane the column is what it was (80% of the pane, 68ch at least, the
 * gutters always kept).
 *
 * The values are read from `web-grid.css` as applied by JSDOM, then resolved for a pane width
 * the way the browser does. JSDOM has no layout and no container queries: drawn pixels at 1880
 * and 390 px are the hosted walk's (`webPresentationWalk`). It would fail on the 90rem cap, or
 * if the product and project pages' column (DG-311, the Web view's gutter and measure) took a
 * measure of its own again.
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
const CSS = readFileSync(
  `${root}src/managed/document-web/web-grid.css`,
  "utf8",
);
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;

const REM = 16;
/** Body text is 16 px; a `ch` of the Web body face is about half of it. */
const CH = 8;

function styled(markup) {
  const dom = new JSDOM(
    `<!doctype html><html><head><style>${CSS}</style></head><body>${markup}</body></html>`,
  );
  return {
    document: dom.window.document,
    style: (element) => dom.window.getComputedStyle(element),
  };
}

/** One length of a `clamp()` argument, for a container `pane` px wide. */
function px(length, pane) {
  const match = /^([\d.]+)(ch|cqw|rem)$/.exec(length.trim());
  assert.ok(match, `a length the test can resolve: ${length}`);
  const value = Number(match[1]);
  return match[2] === "ch"
    ? value * CH
    : match[2] === "rem"
      ? value * REM
      : (value * pane) / 100;
}
function clamp(expression, pane) {
  const match = /^clamp\((.+),(.+),(.+)\)$/.exec(expression.trim());
  assert.ok(match, `a clamp() the test can resolve: ${expression}`);
  const [low, preferred, high] = match.slice(1).map((part) => px(part, pane));
  return Math.max(low, Math.min(preferred, high));
}

const DOCUMENT_GRID =
  '<div data-slot="markdown-preview" data-presentation="web"><div data-slot="documentation-prose" data-variant="document"><p>Text</p></div></div>';

function tokens() {
  const { document, style } = styled(
    `${DOCUMENT_GRID}<div data-slot="product-page"><div data-slot="profile-column" data-width="document"></div></div><div data-slot="project-page"><div data-slot="profile-column" data-width="document"></div></div>`,
  );
  const read = (element) => ({
    measure: style(element).getPropertyValue("--atlas-web-measure").trim(),
    gutter: style(element).getPropertyValue("--atlas-web-gutter").trim(),
  });
  return {
    grid: read(document.querySelector('[data-slot="documentation-prose"]')),
    product: read(
      document.querySelector(
        '[data-slot="product-page"] [data-slot="profile-column"]',
      ),
    ),
    project: read(
      document.querySelector(
        '[data-slot="project-page"] [data-slot="profile-column"]',
      ),
    ),
    columns: style(
      document.querySelector('[data-slot="documentation-prose"]'),
    ).getPropertyValue("grid-template-columns"),
  };
}

/** The shared column's width in a pane: the measure, never past the two gutters. */
function column({ measure, gutter }, pane) {
  return Math.min(clamp(measure, pane), pane - 2 * clamp(gutter, pane));
}

test("the Web column stops at 1024px and keeps its width below a 1280px pane", () => {
  const { grid } = tokens();
  assert.equal(grid.measure, "clamp(68ch, 80cqw, 64rem)");
  const expected = [
    // pane, column: 80% of the pane up to 1280px, then 1024px however wide the window.
    [900, 720],
    [1100, 880],
    [1280, 1024],
    [1570, 1024], // the owner's 1880px window with the sidebar open; 1256px before
    [1689, 1024],
    [2400, 1024],
  ];
  for (const [pane, width] of expected)
    assert.equal(
      Math.round(column(grid, pane)),
      width,
      `a ${pane}px pane draws a ${width}px column`,
    );
  // The narrowest grid pane (40rem; below it the phone rule takes over) is on the 68ch floor,
  // inside its two gutters (the walk measured 541px with the real face).
  assert.equal(Math.round(column(grid, 640)), 68 * CH);
  assert.ok(column(grid, 640) < 640 - 2 * clamp(grid.gutter, 640));
});

test("body and wide are one column with the same edges, between the two gutters", () => {
  const { columns } = tokens();
  const tracks = columns.replace(/\s+/g, " ").trim();
  assert.equal(
    tracks,
    "[full-start] minmax(var(--atlas-web-gutter), 1fr) [wide-start body-start] var(--atlas-web-column) [body-end wide-end] minmax(var(--atlas-web-gutter), 1fr) [full-end]",
  );
  const phone = CSS.split("@container atlas-web (width < 40rem)")[1];
  assert.match(
    phone,
    /\[wide-start body-start\] minmax\(0, 1fr\)\s+\[body-end wide-end\]/,
    "below 40rem body and wide are still one column",
  );
});

test("the product and project pages take the document's gutter and measure", () => {
  const { grid, product, project } = tokens();
  assert.deepEqual(product, grid, "product page");
  assert.deepEqual(project, grid, "project page");
  assert.equal(
    CSS.match(/--atlas-web-measure:/g)?.length,
    1,
    "the measure is declared once, for the grid and the pages together",
  );
});

test("every full-track block of the contract documents is brought back to the column", async () => {
  const { DocumentationMarkdown } = await load(
    "src/documentation/documentation-markdown.tsx",
  );
  const { bodyExtensionsOf } = await load(
    "src/managed/use-document-references.ts",
  );
  const { webLayoutExtension } = await load(
    "src/managed/document-web/web-layout-extension.tsx",
  );
  /**
   * What a full-track block's drawn child does with the full width: a band or a quote fills it
   * and keeps its text on the body column (subgrid), a hero pads its text to the measure, stat
   * tiles and a gallery take the wide column. Anything else on the full track would run past
   * the shared edges.
   */
  const backToColumn = {
    "atlas-band": "grid-column: body;",
    "atlas-quote": "grid-column: body;",
    "atlas-web-hero": "(100cqw - var(--atlas-web-measure)) / 2",
    "atlas-metrics": "grid-column: wide;",
    "document-gallery": "grid-column: wide;",
  };
  const fixtures = [
    "01-roles-parse",
    "03-hero-heading-rule",
    "05-tracks-whitepaper",
    "06-gallery-sequences",
    "07-rhythm",
  ];
  const seen = new Set();
  for (const name of fixtures) {
    const text = readFileSync(
      `${root}scripts/tests/fixtures/web-document-contract/${name}.md`,
      "utf8",
    );
    const markup = renderToStaticMarkup(
      h(DocumentationMarkdown, {
        text,
        variant: "document",
        extensions: [
          ...bodyExtensionsOf(text, null, { images: null }),
          webLayoutExtension(text),
        ],
      }),
    );
    const { document } = styled(markup);
    for (const block of document.querySelectorAll(
      '[data-web-block]:is([data-track="full"], [data-wide-track="full"])',
    )) {
      const slot = block.firstElementChild?.getAttribute("data-slot") ?? "";
      assert.ok(
        slot in backToColumn,
        `${name}: ${block.getAttribute("data-web-block")} (${slot}) on the full track keeps the column's edges`,
      );
      assert.ok(CSS.includes(backToColumn[slot]), `${slot}: its rule exists`);
      seen.add(slot);
    }
  }
  assert.ok(seen.size >= 3, `the fixtures reach the full track: ${[...seen]}`);
});
