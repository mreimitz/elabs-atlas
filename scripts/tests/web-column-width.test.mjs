/**
 * The Web view's columns. RS-33 contract 1 (DG-372, decision D1) replaced the one shared column
 * of DG-247 and issue #22 (68ch to 64rem, every block on the same left and right edge) with the
 * reader's frame. The owner-approved correction centres the 632 px text and wider content on
 * one axis, without reserved columns (`tests/fixtures/document-reader/frame/tracks.cases.json`).
 * Issue #22's complaint (a 1259 px column at a 1570 px pane) cannot come back: the text stops at
 * 632 px at every width.
 *
 * The values are read from `web-grid.css` as applied by JSDOM for a container width
 * (`helpers/reader-frame-css.mjs`). JSDOM has no layout: drawn pixels at the acceptance widths
 * are the hosted walk's (`webPresentationWalk`). It would fail on DG-247's one column, if the
 * product and project pages' column (DG-311) followed the document's frame (RS-33 contract 1
 * section 7: they keep their measure), or if a full-track block lost its way back to the tracks.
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
import { cssFrame } from "./helpers/reader-frame-css.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const CSS = readFileSync(
  `${root}src/managed/document-web/web-grid.css`,
  "utf8",
);
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;

function styled(markup) {
  const dom = new JSDOM(
    `<!doctype html><html><head><style>${CSS}</style></head><body>${markup}</body></html>`,
  );
  return {
    document: dom.window.document,
    style: (element) => dom.window.getComputedStyle(element),
  };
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
  };
}

const CASES = JSON.parse(
  readFileSync(
    `${root}tests/fixtures/document-reader/frame/tracks.cases.json`,
    "utf8",
  ),
);

test("the Web text track stops at 632 px and the edges are the frame's at the acceptance widths", () => {
  // RS-33 D1 (DG-372) replaced DG-247's one column of 68ch to 64rem (issue #22: 1024 px from a
  // 1280 px pane): the text is at most 632 px wide at every width.
  for (const pane of [1718, 1392, 1208, 1040, 800, 390]) {
    const expected = CASES.find((entry) => entry.pane === pane);
    assert.ok(expected, `${pane}px is a fixture width`);
    const drawn = cssFrame(CSS, pane);
    assert.equal(drawn.textStart, expected.textStart, `${pane}px: text start`);
    assert.equal(drawn.textEnd, expected.textEnd, `${pane}px: text end`);
    assert.equal(drawn.wideEnd, expected.wideEnd, `${pane}px: wide end`);
    assert.ok(drawn.text <= 632, `${pane}px: the text is at most 632 px`);
  }
  assert.equal(
    cssFrame(CSS, 1570).text,
    632,
    "issue #22's 1570 px pane: 632 px of text",
  );
});

test("body and wide share one centre; wide extends symmetrically beyond the text", () => {
  // The tracks have distinct edges and equal centres, independent of navigation panels.
  for (const pane of [
    390, 632, 640, 759, 760, 959, 960, 1039, 1040, 1207, 1208, 1718,
  ]) {
    const drawn = cssFrame(CSS, pane);
    assert.equal(
      drawn.wideStart + drawn.wideEnd,
      drawn.textStart + drawn.textEnd,
      `${pane}px: one centre`,
    );
    if (pane >= 760)
      assert.ok(drawn.wideEnd > drawn.textEnd, `${pane}px: wide past the text`);
  }
  const phone = cssFrame(CSS, 390);
  assert.equal(
    phone.wideEnd,
    phone.textEnd,
    "390px: body and wide are one track",
  );
  assert.deepEqual(
    [phone.textStart, 390 - phone.textEnd],
    [20, 20],
    "390px: 20 px gutters",
  );
});

test("the product and project pages keep their own gutter and measure", () => {
  // RS-33 contract 1 section 7 (DG-372): the pages (DG-311) no longer share the document's
  // grid; they keep the measure and gutter they had, declared for them alone.
  const { grid, product, project } = tokens();
  const PAGE = {
    measure: "clamp(68ch, 80cqw, 64rem)",
    gutter: "clamp(1rem, 4cqw, 2.5rem)",
  };
  assert.deepEqual(product, PAGE, "product page");
  assert.deepEqual(project, PAGE, "project page");
  assert.deepEqual(
    grid,
    { measure: "", gutter: "" },
    "the document's grid does not read the pages' measure",
  );
  assert.equal(
    CSS.match(/--atlas-web-measure:/g)?.length,
    1,
    "the measure is declared once, for the pages",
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
   * and keeps its text on the body column (subgrid), a hero pads its text to the wide track, stat
   * tiles and a gallery take the wide column. Anything else on the full track would run past
   * the shared edges.
   */
  const backToColumn = {
    "atlas-band": "grid-column: body;",
    "atlas-quote": "grid-column: body;",
    // RS-33 (DG-372): the hero pads to the frame's wide track, not to DG-247's measure.
    "atlas-web-hero":
      "padding-inline: var(--atlas-reader-pad-start) var(--atlas-reader-pad-end);",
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
