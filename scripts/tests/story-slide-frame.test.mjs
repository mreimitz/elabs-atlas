// DG-429 (RS-37 contract F1-F4): the slide frame a corporate deck needs. A design region sets
// its own weight, ink and alignment, and the weight reaches the heading the compiler makes in a
// title or subtitle (which otherwise keeps the browser's bold); an unknown token names the
// nearest; the Design area's preview reads the same keys; a footnote zone beside a logo zone
// carries the slide's footnote; the neutral design has a mirrored section divider and room for
// 24 boxes; and a design or story without the new keys renders byte for byte as before.
// Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/story-slide-frame.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  contractFromManifest,
  parseTemplate,
  validateTemplate,
} from "../../server/managed/story-template.mjs";
import {
  presentationStylesheet,
  renderSlide,
} from "../../server/managed/story-render.mjs";
import { compilePresentation } from "../../server/managed/story-compile.mjs";
import { regionLook } from "../../server/managed/story-look.mjs";
import { sampleDesign } from "./helpers/presentation-brand.mjs";
import {
  renderDigest,
  withoutDg430Rules,
  withoutDg464Rules,
  withoutDg549Typeface,
} from "./helpers/story-render-digest.mjs";

const root = new URL("../../", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");
const sample = await sampleDesign();
const copy = (value) => JSON.parse(JSON.stringify(value));
const NEUTRAL =
  "pack/neutral/workspace/templates/corporate.story-template.yaml";

/** The last rule body of a stylesheet with this exact selector (the one that wins). */
function ruleOf(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const matches = [
    ...css.matchAll(new RegExp(`(?:^|\\n)\\s*${escaped} \\{ ([^}]*) \\}`, "g")),
  ];
  return matches.length ? matches[matches.length - 1][1] : null;
}

const story = (header, lines) =>
  [
    "---",
    "kind: customer-pitch",
    "template: corporate",
    "title: Slide frame",
    'customer: "Sample"',
    "---",
    "",
    `--- {#s-a ${header}}`,
    ...lines,
    "",
  ].join("\n");
const compile = (design, header, lines) =>
  compilePresentation(
    story(header, lines),
    contractFromManifest(design, {}),
    null,
  );
const errors = (result) =>
  result.diagnostics.filter((d) => d.severity === "error");

/** The sample design with type keys on the title-content layout's title and subtitle. */
function typedDesign() {
  const design = copy(sample);
  const regions = design.layouts["title-content"].regions;
  regions.title = { ...regions.title, weight: 500, valign: "bottom" };
  regions.subtitle = {
    ...regions.subtitle,
    weight: "regular",
    ink: "accent",
    align: "center",
  };
  return design;
}

const TITLE = '.pr-slide[data-layout="title-content"] > [data-region="title"]';
const SUBTITLE =
  '.pr-slide[data-layout="title-content"] > [data-region="subtitle"]';

// ---- F2 region type keys --------------------------------------------------------------------

test("F2: a region's weight, ink, align and valign become that layout's region rule", () => {
  const css = presentationStylesheet(typedDesign());
  const subtitle = ruleOf(css, SUBTITLE);
  assert.match(subtitle, /font-weight: 400;/);
  assert.match(subtitle, /color: var\(--pr-accent\);/);
  assert.match(subtitle, /text-align: center;/);
  const title = ruleOf(css, TITLE);
  assert.match(title, /font-weight: 500;/);
  assert.match(title, /justify-content: flex-end;/);
  // Only the layout that sets them: another layout's title keeps the engine's rule.
  assert.equal(
    ruleOf(
      css,
      '.pr-slide[data-layout="section"] > [data-region="title"]',
    )?.includes("font-weight"),
    false,
  );
});

test("F2: the weight reaches the heading the compiler makes, and wins over the engine's rule", () => {
  const design = typedDesign();
  const css = presentationStylesheet(design);
  assert.equal(
    ruleOf(css, `${SUBTITLE} > :is(h1, h2, h3)`),
    "font-weight: inherit;",
  );
  assert.equal(
    ruleOf(css, `${TITLE} > :is(h1, h2, h3)`),
    "font-weight: inherit;",
  );
  // The layout rule comes after the engine's title and subtitle rules, at a higher specificity.
  assert.ok(
    css.lastIndexOf(`${SUBTITLE} {`) >
      css.indexOf('.pr-slide > [data-region="subtitle"] {'),
  );
  // The heading sits directly in the region, so the inherit rule reaches it.
  const result = compile(design, "layout=title-content", [
    "# A title",
    "## A subtitle",
    "Body text.",
  ]);
  assert.deepEqual(errors(result), []);
  const html = renderSlide(result.tree.slides[0], design);
  assert.match(html, /data-region="subtitle"[^>]*>\s*<h2/);
  assert.match(html, /data-region="title"[^>]*>\s*<h1/);
});

test("F2: a region without the keys issues no type rule and no heading rule", () => {
  const css = presentationStylesheet(sample);
  assert.equal(css.includes(":is(h1, h2, h3)"), false);
  for (const [id, layout] of Object.entries(sample.layouts))
    for (const name of Object.keys(layout.regions ?? {})) {
      const body = ruleOf(
        css,
        `.pr-slide[data-layout="${id}"] > [data-region="${name}"]`,
      );
      if (body)
        assert.doesNotMatch(
          body,
          /font-weight|text-align|justify-content|color:/,
          `${id}/${name}`,
        );
    }
});

test("F2: the design checks the keys: an unknown token names the nearest, a weight must exist", async () => {
  const text = await read(NEUTRAL);
  const at = "valign: bottom";
  const near = parseTemplate(text.replace(at, `${at}, ink: acent`));
  assert.equal(near.manifest, null);
  assert.deepEqual(
    near.diagnostics.map((d) => [d.path, d.message]),
    [
      [
        "/layouts/section-mirrored/regions/title/ink",
        "Token acent is not defined. Did you mean accent?",
      ],
    ],
  );
  const far = parseTemplate(text.replace(at, `${at}, ink: zzzzzz`));
  assert.equal(far.diagnostics[0].message, "Token zzzzzz is not defined.");
  const unnamed = parseTemplate(
    text
      .replace(
        "weights: { light: 300, regular: 400, medium: 500, bold: 600 }",
        "weights: { regular: 400, bold: 600 }",
      )
      .replace(at, `${at}, weight: light`),
  );
  assert.deepEqual(
    unnamed.diagnostics.map((d) => [d.path, d.message]),
    [
      [
        "/layouts/section-mirrored/regions/title/weight",
        "Weight light is not in fonts.weights.",
      ],
    ],
  );
  const schema = parseTemplate(text.replace(at, "valign: low"));
  assert.equal(schema.diagnostics[0].code, "template-schema");
  const fine = parseTemplate(
    text.replace(at, `${at}, weight: 300, ink: accent, align: end`),
  );
  assert.deepEqual(fine.diagnostics, []);
});

test("F2: a region's scale sizes it over the engine's step for its name; a step must exist", () => {
  const KICKER = '.pr-slide[data-layout="section"] > [data-region="kicker"]';
  // Without the key the kicker keeps the engine's step (lead, 44px here).
  assert.match(
    ruleOf(presentationStylesheet(sample), KICKER),
    /font-size: 44px;/,
  );
  const design = copy(sample);
  design.layouts.section.regions.kicker.scale = "subtitle";
  assert.match(
    ruleOf(presentationStylesheet(design), KICKER),
    /font-size: 48px;/,
  );
  const kicker = design.layouts.section.regions.kicker;
  assert.equal(regionLook(design, "section", "kicker", kicker).size, 48);
  // The step is checked against the design's scale and names the nearest one.
  assert.deepEqual(
    validateTemplate({
      ...design,
      layouts: {
        ...design.layouts,
        section: {
          ...design.layouts.section,
          regions: {
            ...design.layouts.section.regions,
            kicker: { ...kicker, scale: "subtitel" },
          },
        },
      },
    }).map((d) => [d.path, d.message]),
    [
      [
        "/layouts/section/regions/kicker/scale",
        "Scale step subtitel is not defined. Did you mean subtitle?",
      ],
    ],
  );
});

test("F2: the Design area's preview reads the region's weight and ink", () => {
  const design = typedDesign();
  const subtitle = design.layouts["title-content"].regions.subtitle;
  const look = regionLook(design, "title-content", "subtitle", subtitle);
  assert.equal(look.weight, 400);
  assert.equal(look.colour, "accent");
  const title = design.layouts["title-content"].regions.title;
  assert.equal(regionLook(design, "title-content", "title", title).weight, 500);
  // Without the keys the preview is unchanged: headings bold at the engine's weight.
  const plain = sample.layouts["title-content"].regions.subtitle;
  const before = regionLook(sample, "title-content", "subtitle", plain);
  assert.equal(before.weight, 700);
  assert.notEqual(before.colour, "accent");
});

// ---- F1 footnote beside the logo --------------------------------------------------------------

test("F1: a slide's footnote fills the design's footnote zone beside the logo zone", () => {
  const result = compile(
    sample,
    'layout=title-content footnote="Source: a sample survey."',
    ["# A title", "Body text."],
  );
  assert.deepEqual(errors(result), []);
  const html = renderSlide(result.tree.slides[0], sample);
  assert.match(html, /data-zone="logo"/);
  assert.match(
    html,
    /data-zone="footnote"[^>]*>[^<]*Source: a sample survey\./,
  );
  const css = presentationStylesheet(sample);
  const logo = ruleOf(css, ".pr-fixed-logo");
  const footnote = ruleOf(css, ".pr-fixed-footnote");
  // The footnote starts right of the logo, on the same bottom band.
  const left = (body) => Number(/left: (\d+)px/.exec(body)[1]);
  const width = (body) => Number(/width: (\d+)px/.exec(body)[1]);
  assert.ok(left(footnote) >= left(logo) + width(logo));
});

// ---- F3 mirrored section and F4 box budget in the neutral design -------------------------------

const neutral = parseTemplate(await read(NEUTRAL)).manifest;

test("F3: the neutral design's mirrored section puts the art left and the text bottom-right", () => {
  const layout = neutral.layouts["section-mirrored"];
  assert.deepEqual(layout.artwork, ["section-bars-left"]);
  assert.equal(neutral.artwork["section-bars-left"].anchor, "left");
  assert.equal(neutral.artwork["section-bars-left"].flip, true);
  const { title, kicker } = layout.regions;
  assert.ok(title.at.x >= neutral.canvas.width / 2);
  assert.equal(kicker.at.x, title.at.x);
  assert.equal(title.valign, "bottom");
  const result = compile(neutral, "layout=section-mirrored", [
    "# A section title that runs over two or three lines",
    "::slot{name=kicker}",
    "A kicker that flows under the title.",
  ]);
  assert.deepEqual(errors(result), []);
  const html = renderSlide(result.tree.slides[0], neutral);
  assert.match(
    html,
    /data-artwork="section-bars-left"[^>]*data-anchor="left"[^>]*data-flip="true"/,
  );
  const css = presentationStylesheet(neutral);
  const at =
    '.pr-slide[data-layout="section-mirrored"] > [data-region="title"]';
  assert.match(ruleOf(css, at), /justify-content: flex-end;/);
  // The kicker flows under the title (RS-36 B10), so a three-line title pushes it down.
  assert.match(
    ruleOf(css, `${at} ~ [data-region="kicker"]`),
    /position: relative;/,
  );
  // The section layout is unchanged.
  assert.deepEqual(neutral.layouts.section.artwork, [
    "section-bars",
    "section-ring",
  ]);
});

test("F4: the neutral content layouts allow 24 boxes; 12 boxes raise no box warning", () => {
  for (const [id, region] of [
    ["title-content", "content"],
    ["title-content-light", "content"],
    ["title-2-content", "left"],
    ["title-2-content", "right"],
    ["freeform", "canvas"],
  ])
    assert.equal(
      neutral.layouts[id].regions[region].maxBoxes,
      24,
      `${id}/${region}`,
    );
  assert.equal(
    neutral.layouts["title-content-image"].regions.content.maxBoxes,
    8,
  );
  const boxes = Array.from({ length: 12 }, (_, n) => [
    `:::box{x=${(n % 4) * 25} y=${Math.floor(n / 4) * 30} w=20 h=20}`,
    `Box ${n + 1}`,
    ":::",
  ]).flat();
  const result = compile(neutral, "layout=title-content", [
    "# A title",
    ...boxes,
  ]);
  assert.deepEqual(errors(result), []);
  assert.equal(
    result.diagnostics.some((d) => d.code === "L-008"),
    false,
    JSON.stringify(result.diagnostics),
  );
});

// ---- Additive ------------------------------------------------------------------------------

test("additive: the existing story fixtures render byte for byte as before DG-429", async () => {
  const stored = JSON.parse(
    await read("tests/fixtures/story-render/dg429-base-digest.json"),
  );
  // DG-430 adds rules to every design's stylesheet; without them it is the one stored here.
  const now = await renderDigest(
    root,
    {},
    {
      stylesheet: (css) =>
        withoutDg549Typeface(withoutDg430Rules(withoutDg464Rules(css))),
    },
  );
  assert.ok(Object.keys(stored).length > 40);
  assert.deepEqual(now, stored);
});
