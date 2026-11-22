// DG-421 (RS-36 contract B8, B10, B11): slide rendering fixes. A GFM table in a content region
// renders as a table in the design's roles; a section title that wraps past its box pushes the
// kicker down instead of running into it; a type-scale class on a grid wrapper reaches its
// cells when blank lines separate them. Stories without these constructs render as before.
// B9 (an excerpt scene's embeds resolve) is in scripts/tests/story-media-adapter.test.mjs.
// Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/story-slide-rendering-fixes.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { contractFromManifest } from "../../server/managed/story-template.mjs";
import {
  presentationStylesheet,
  renderSlide,
} from "../../server/managed/story-render.mjs";
import { compilePresentation } from "../../server/managed/story-compile.mjs";
import { sampleDesign } from "./helpers/presentation-brand.mjs";

const sample = await sampleDesign();
const copy = (value) => JSON.parse(JSON.stringify(value));

/** The sample design with a four-column grid issued (the RS-36 deck patch). */
function gridDesign() {
  const design = copy(sample);
  design.vocabulary.grid = [2, 3, 4, 5];
  return design;
}

/** The last rule body of a stylesheet with this exact selector (the one that wins). */
function ruleOf(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const matches = [
    ...css.matchAll(new RegExp(`(?:^|\\n)\\s*${escaped} \\{ ([^}]*) \\}`, "g")),
  ];
  return matches.length ? matches[matches.length - 1][1] : null;
}
/** The first rule body with this exact selector. */
function firstRuleOf(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?:^|\\n)\\s*${escaped} \\{ ([^}]*) \\}`).exec(css);
  return match ? match[1] : null;
}

const story = (layout, lines) =>
  [
    "---",
    "kind: customer-pitch",
    "template: corporate",
    "title: Rendering fixes",
    'customer: "Sample"',
    "---",
    "",
    `--- {#s-a layout=${layout}}`,
    ...lines,
    "",
  ].join("\n");

const compile = (design, layout, lines) =>
  compilePresentation(
    story(layout, lines),
    contractFromManifest(design, {}),
    null,
  );
const errors = (result) =>
  result.diagnostics.filter((d) => d.severity === "error");
const rendered = (design, result) => renderSlide(result.tree.slides[0], design);

// ---- B8 Markdown tables -------------------------------------------------------------------

test("B8: a GFM table in a content region renders as a table with its alignment", () => {
  const result = compile(sample, "title-content", [
    "# Title",
    "",
    "| Name | Value | Note |",
    "| :--- | ---: | :---: |",
    "| Alpha | 1 | **first** |",
    "| Beta \\| two | 2 |",
  ]);
  assert.deepEqual(errors(result), []);
  const html = rendered(sample, result);
  assert.match(
    html,
    /<table data-block="table" data-table="markdown"><thead><tr><th data-align="left">Name<\/th><th data-align="right">Value<\/th><th data-align="center">Note<\/th><\/tr><\/thead><tbody>/,
  );
  assert.match(
    html,
    /<tr><td data-align="left">Alpha<\/td><td data-align="right">1<\/td><td data-align="center"><strong>first<\/strong><\/td><\/tr>/,
  );
  // An escaped pipe stays in its cell; a short row is padded to the header's width.
  assert.match(
    html,
    /<tr><td data-align="left">Beta \| two<\/td><td data-align="right">2<\/td><td data-align="center"><\/td><\/tr><\/tbody><\/table>/,
  );
  assert.doesNotMatch(html, /\| --- \||:---/, "no raw table text");
});

test("B8: the table is ruled in the design's roles, never a literal colour", () => {
  const css = presentationStylesheet(sample);
  assert.equal(
    ruleOf(css, '.pr-slide table[data-table="markdown"]'),
    "border-collapse: collapse; width: 100%;",
  );
  const cell = ruleOf(
    css,
    '.pr-slide table[data-table="markdown"] :where(th, td)',
  );
  assert.match(cell, /border-bottom: 1px solid var\(--pr-muted\);/);
  const head = ruleOf(css, '.pr-slide table[data-table="markdown"] th');
  assert.match(head, /color: var\(--pr-r-title\);/);
  assert.match(head, /border-bottom: 2px solid var\(--pr-accent\);/);
  for (const body of [cell, head]) assert.doesNotMatch(body, /#[0-9a-f]{3}/i);
  assert.equal(
    ruleOf(css, '.pr-slide table[data-table="markdown"] [data-align="right"]'),
    "text-align: right;",
  );
});

test("B8: text with pipes but no delimiter row stays a paragraph", () => {
  const result = compile(sample, "title-content", [
    "# Title",
    "",
    "Choose a | b, then go on.",
  ]);
  const html = rendered(sample, result);
  assert.match(
    html,
    /<p data-block="paragraph">Choose a \| b, then go on\.<\/p>/,
  );
  assert.doesNotMatch(html, /<table/);
});

// ---- B10 section title and kicker -----------------------------------------------------------

test("B10: on the section layout the kicker flows below the title in the same column", () => {
  const css = presentationStylesheet(sample);
  const { title, kicker } = sample.layouts.section.regions;
  assert.equal(title.at.x, kicker.at.x);
  const gap = kicker.at.y - title.at.y - title.at.h;
  assert.ok(gap >= 0);
  assert.equal(
    ruleOf(css, '.pr-slide[data-layout="section"] > [data-region="title"]'),
    `position: relative; left: auto; top: auto; height: auto; min-height: ${title.at.h}px; margin: ${title.at.y}px 0 0 ${title.at.x}px;`,
  );
  assert.equal(
    ruleOf(
      css,
      '.pr-slide[data-layout="section"] > [data-region="title"] ~ [data-region="kicker"]',
    ),
    `position: relative; left: auto; top: auto; height: auto; min-height: ${kicker.at.h}px; margin: ${gap}px 0 0 ${kicker.at.x}px;`,
  );
  // The absolute geometry stays (the title keeps its width and size from it); the flow rule
  // comes after it, so it wins in the same layer.
  assert.equal(
    firstRuleOf(
      css,
      '.pr-slide[data-layout="section"] > [data-region="title"]',
    ),
    `left: ${title.at.x}px; top: ${title.at.y}px; width: ${title.at.w}px; height: ${title.at.h}px; font-size: ${sample.scale.display}px;`,
  );
  const placed = css.indexOf(
    `.pr-slide[data-layout="section"] > [data-region="kicker"] { left: ${kicker.at.x}px;`,
  );
  const flowed = css.indexOf(
    '.pr-slide[data-layout="section"] > [data-region="title"] ~ [data-region="kicker"]',
  );
  assert.ok(placed !== -1 && flowed > placed);
  // The slide renders the title before the kicker, so the sibling rule holds.
  const html = rendered(
    sample,
    compile(sample, "section", [
      "# A section title that wraps to three lines here",
      "",
      "A kicker under it",
    ]),
  );
  assert.ok(
    html.indexOf('data-region="title"') < html.indexOf('data-region="kicker"'),
  );
});

test("B10: a layout whose regions are not stacked in one column keeps its geometry", () => {
  const css = presentationStylesheet(sample);
  for (const [id, layout] of Object.entries(sample.layouts)) {
    if (id === "section") continue;
    assert.equal(
      ruleOf(
        css,
        `.pr-slide[data-layout="${id}"] > [data-region="title"] ~ [data-region="kicker"]`,
      ),
      null,
      id,
    );
    if (layout.regions?.title?.at)
      assert.match(
        ruleOf(css, `.pr-slide[data-layout="${id}"] > [data-region="title"]`),
        /^left: \d+px; top: \d+px;/,
        id,
      );
  }
  const moved = copy(sample);
  moved.layouts.section.regions.kicker.at.x += 10;
  assert.equal(
    ruleOf(
      presentationStylesheet(moved),
      '.pr-slide[data-layout="section"] > [data-region="title"] ~ [data-region="kicker"]',
    ),
    null,
  );
});

// ---- B11 type scale on a grid wrapper -----------------------------------------------------

test("B11: cells separated from their grid wrapper by blank lines stay inside it and take its size", () => {
  const design = gridDesign();
  const result = compile(design, "title-content", [
    "# Title",
    "",
    '<div class="u-grid-4 t-small">',
    "",
    "<div>Alpha</div>",
    "",
    "<div>Beta</div>",
    "",
    "</div>",
  ]);
  assert.deepEqual(errors(result), []);
  const html = rendered(design, result);
  assert.match(
    html,
    /<div class="u-grid-4 t-small">\s*<div>Alpha<\/div>\s*<div>Beta<\/div>\s*<\/div>/,
  );
  assert.doesNotMatch(html, /<div class="u-grid-4 t-small"><\/div>/);
});

test("B11: the contrast check sees the cells inherit the wrapper's size and weight", () => {
  const design = gridDesign();
  // ink-inverse on highlight only for text 24px (t-small) or larger and bold.
  design.contrast.allowed.push({
    ink: ["ink-inverse"],
    on: ["highlight"],
    minPx: 24,
    weight: "bold",
  });
  const contrast = (lines) =>
    compile(design, "title-content", [
      "# Title",
      "",
      ...lines,
    ]).diagnostics.filter((d) => d.code === "L-109");
  assert.deepEqual(
    contrast([
      '<div class="u-grid-4 t-small u-bold">',
      "",
      '<div class="pr-card pr-fill-highlight">Data</div>',
      "",
      "</div>",
    ]),
    [],
  );
  // A cell that shrinks its own text (t-micro, 22px) still loses the allowance.
  assert.equal(
    contrast([
      '<div class="u-grid-4 t-small u-bold">',
      "",
      '<div class="pr-card pr-fill-highlight t-micro">Data</div>',
      "",
      "</div>",
    ]).length,
    1,
  );
});

test("B11: a wrapper written without blank lines renders as before", () => {
  const design = gridDesign();
  const html = rendered(
    design,
    compile(design, "title-content", [
      "# Title",
      "",
      '<div class="u-grid-4 t-small">',
      "<div>Alpha</div>",
      "<div>Beta</div>",
      "</div>",
    ]),
  );
  assert.match(
    html,
    /<div class="u-grid-4 t-small">\s*<div>Alpha<\/div>\s*<div>Beta<\/div>\s*<\/div>/,
  );
});

test("B11: a problem inside a joined chunk reports its own line; Markdown between ends the join", () => {
  const design = gridDesign();
  const lines = [
    "# Title",
    "",
    '<div class="u-grid-4 t-small">',
    "",
    '<div class="not-a-class">Alpha</div>',
    "",
    "</div>",
  ];
  const result = compile(design, "title-content", lines);
  const unknown = result.diagnostics.find((d) =>
    String(d.message).includes("not-a-class"),
  );
  assert.ok(unknown, "the unknown class is reported");
  // The story's line of the cell: front matter (6), a blank, the header, then the slide lines.
  assert.equal(
    unknown.range.line,
    8 + lines.indexOf('<div class="not-a-class">Alpha</div>') + 1,
  );
  // A Markdown paragraph between the wrapper and its close is not joined into the HTML.
  const mixed = rendered(
    design,
    compile(design, "title-content", [
      "# Title",
      "",
      '<div class="u-grid-4 t-small">',
      "",
      "Plain *words*.",
      "",
      "</div>",
    ]),
  );
  assert.match(mixed, /<p data-block="paragraph">Plain <em>words<\/em>\.<\/p>/);
});
