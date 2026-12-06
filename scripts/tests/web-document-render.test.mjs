/**
 * DG-247: the Web presentation as the renderer draws it. The body's extensions run first and
 * the Web layout last (`web-layout-extension.tsx`); each block's wrapper names the track the
 * layout gave it, a band's children are placed again inside it, and a node the layout has no
 * block for is left unwrapped. DG-249: a body without a main hero opens with the synthesised one
 * (`hero#main`), and the fixture's opening band gives it its lead (contract P3), so `band#0` is
 * drawn as the hero's dek and its decoration stays as a loose, unwrapped marker.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { styledAt } from "./helpers/reader-frame-css.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;
const TEXT = readFileSync(
  `${root}scripts/tests/fixtures/web-document-contract/05-tracks-whitepaper.md`,
  "utf8",
);

async function draw(text) {
  const { DocumentationMarkdown } = await load(
    "src/documentation/documentation-markdown.tsx",
  );
  const { bodyExtensionsOf } = await load(
    "src/managed/use-document-references.ts",
  );
  const { webLayoutExtension } = await load(
    "src/managed/document-web/web-layout-extension.tsx",
  );
  return renderToStaticMarkup(
    h(DocumentationMarkdown, {
      text,
      variant: "document",
      extensions: [
        ...bodyExtensionsOf(text, null, { images: null }),
        webLayoutExtension(text),
      ],
    }),
  );
}

/** The opening tag of the wrapper of `block`. */
const wrapperOf = (markup, block) =>
  markup.match(new RegExp(`<div data-web-block="${block}"[^>]*>`))?.[0];

// DG-568 contract change: the hero, columns, features, diagram and wide table were wide; every
// block that is not a full fill stands on the text track, and no R2 line fires on the fixture.
test("each top-level block of the whitepaper fixture is wrapped on its track", async () => {
  const markup = await draw(TEXT);
  const expected = {
    "hero#main": "body",
    "pagebreak#0": "none",
    "heading s-vp7": "body",
    "columns#0": "body",
    "features#0": "body",
    "features#1": "body",
    "band#1": "full",
    "diagram#2": "body",
    "table#0": "body",
    "table#1": "body",
    "quote#0": "full",
    "quote#1": "body",
    "band#2": "full",
  };
  for (const [block, track] of Object.entries(expected)) {
    const tag = wrapperOf(markup, block);
    assert.ok(tag, `${block} has a wrapper`);
    assert.match(tag, new RegExp(`data-track="${track}"`), block);
  }
  // No breakout run: the table is on the text track by the table, and no block is exempt.
  assert.match(wrapperOf(markup, "table#0"), /data-rule="table"/);
  assert.doesNotMatch(markup, /data-exempt/);
  assert.match(wrapperOf(markup, "columns#0"), /data-flags="figureFirst"/);
});

test("a band is drawn inside its wrapper and its children are placed again", async () => {
  const markup = await draw(TEXT);
  assert.match(
    markup,
    /<div data-web-block="band#1"[^>]*><section data-slot="atlas-band"/,
  );
  assert.equal(wrapperOf(markup, "band#0"), undefined, "merged into the hero");
  // Its decoration marker is kept, loose, for the layers that place the art.
  assert.match(markup, /data-src="design\/streak-on-dark"/);
  // The teal band's diagram is a child of a full block, so it keeps its own track: the text
  // track (DG-568 contract change; it was wide).
  assert.match(wrapperOf(markup, "diagram#1"), /data-track="body"/);
});

// DG-568 contract change: that one track is the text track (it was wide).
test("a metrics row of four keeps the one column at every width (owner decision 2026-10-30)", async () => {
  const text = [
    ":::metrics{columns=4}",
    ":::metric{value=1}",
    "A",
    ":::",
    ":::",
    "",
  ].join("\n");
  const tag = wrapperOf(await draw(text), "metrics#0");
  assert.ok(tag);
  assert.match(tag, /data-track="body"/);
  // It had `data-wide-track="full"`: across the full track it ran past the text.
  assert.doesNotMatch(tag, /data-wide-track/);
});

test("front matter and text with no block of its own are not wrapped", async () => {
  const markup = await draw("---\ntitle: T\n---\nOne paragraph.\n");
  // The paragraph and the synthesised main hero (DG-249).
  assert.equal((markup.match(/data-web-block=/g) ?? []).length, 2);
  assert.match(wrapperOf(markup, "paragraph#0"), /data-track="body"/);
});

test("DG-253, DG-372: asides and a margin callout are notes on the body track without a lane, and carry the margin track for a frame with one", async () => {
  const text = readFileSync(
    `${root}scripts/tests/fixtures/web-document-contract/07-rhythm.md`,
    "utf8",
  );
  const markup = await draw(text);
  for (const block of ["aside#0", "aside#1", "aside#2"]) {
    const wrapper = wrapperOf(markup, block);
    assert.match(wrapper, /data-track="body"/, block);
    assert.match(wrapper, /data-rule="fallback"/, block);
    // RS-33 contract 1 section 4 (DG-372): with a lane the margin track exists; the stylesheet
    // puts a block marked so on it only where the frame has a lane.
    assert.match(wrapper, /data-lane-track="margin"/, block);
  }
  assert.doesNotMatch(markup, /data-track="margin"|data-pushed/);
  assert.match(
    markup,
    /<aside data-slot="atlas-aside" class="atlas-wp atlas-aside">/,
  );
  const callout = await draw(
    ':::callout{icon="acme-generic/ai" placement=margin}\nBeside.\n:::\n',
  );
  assert.match(wrapperOf(callout, "callout#0"), /data-track="body"/);
  assert.match(wrapperOf(callout, "callout#0"), /data-lane-track="margin"/);
  assert.match(
    callout,
    /data-placement="margin"[^>]*class="atlas-wp atlas-callout"/,
  );
});

test("DG-372, DG-378: the footnotes list is the role table's footnotes block, on the body track at every width; its inline copy stays hidden and the note remains in the list", async () => {
  const markup = await draw("A claim.[^n]\n\n[^n]: The note.\n");
  const wrapper = wrapperOf(markup, "footnotes#0");
  assert.match(wrapper ?? "", /data-role="footnotes"/);
  assert.match(wrapper ?? "", /data-track="body"/);
  // DG-378 (RS-33 contract 4 section 5): the list is the end matter's notes, on the text track
  // with the lane beside it; it no longer takes the margin track.
  assert.doesNotMatch(wrapper ?? "", /data-lane-track/);
  assert.doesNotMatch(markup, /data-track="margin"/);
  const css = ["web-grid.css", "web-end-matter.css"]
    .map((file) =>
      readFileSync(`${root}src/managed/document-web/${file}`, "utf8"),
    )
    .join("\n");
  // DG-374 (RS-33 contract 2 section 4): the lane group. With a lane the note's copy stands in the
  // stack of a group spanning text and lane, beside the paragraph that refers to it; without one
  // neither box draws and the copy is not drawn. The list is on the body track at every width.
  for (const [pane, lane] of [
    [800, false],
    [1000, false],
    [1100, false],
    [1600, false],
  ]) {
    const { document, style } = styledAt(
      css,
      pane,
      `<div data-presentation="web">${markup}</div>`,
    );
    const prose = document.querySelector(
      '[data-slot="documentation-prose"][data-variant="document"]',
    );
    const copy = document.querySelector("[data-web-footnote-copy]");
    const item = Array.from(prose.children).find((child) =>
      child.contains(copy),
    );
    assert.equal(item.getAttribute("data-web-lane-group"), "paragraph#0");
    const stack = item.querySelector(":scope > [data-web-lane-stack]");
    assert.ok(stack?.contains(copy), `${pane}px: the note's copy is stacked`);
    assert.equal(copy.textContent, "The note.");
    const footnotes = document.querySelector('[data-web-block="footnotes#0"]');
    assert.equal(footnotes.closest("[data-web-lane-stack]"), null);
    assert.equal(style(footnotes).gridColumn, "body", `${pane}px: the list`);
    if (lane) {
      assert.equal(style(item).display, "grid", `${pane}px`);
      assert.equal(
        style(item).gridColumn,
        "body-start / lane-end",
        `${pane}px`,
      );
      assert.equal(style(item).gridTemplateColumns, "subgrid", `${pane}px`);
      assert.equal(style(stack).gridColumn, "lane", `${pane}px`);
      assert.equal(style(copy).display, "block", `${pane}px`);
    } else {
      assert.equal(style(item).display, "contents", `${pane}px`);
      assert.equal(style(stack).display, "contents", `${pane}px`);
      assert.equal(style(copy).display, "none", `${pane}px`);
    }
    assert.equal(
      style(document.querySelector('[data-web-block="paragraph#0"]'))
        .gridColumn,
      "body",
      `${pane}px: the paragraph`,
    );
  }
});
