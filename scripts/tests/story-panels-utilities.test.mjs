// DG-430 (RS-37 contract P1-P4): a design panel draws its own fill, ink and border and issues a
// header label class; every design issues layout and weight utilities after the arrows; text in
// an arrow is a small label at the line's middle; an empty `u-legend` lists the slide's
// `data-legend` elements. A design and a story without them render as before.
// Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/story-panels-utilities.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  contractFromManifest,
  templateVocabulary,
  validateTemplate,
} from "../../server/managed/story-template.mjs";
import {
  presentationStylesheet,
  renderSlide,
} from "../../server/managed/story-render.mjs";
import { compilePresentation } from "../../server/managed/story-compile.mjs";
import { sampleDesign } from "./helpers/presentation-brand.mjs";
import {
  renderDigest,
  withoutDg430Rules,
  withoutDg464Rules,
  withoutDg549Typeface,
} from "./helpers/story-render-digest.mjs";

const root = new URL("../../", import.meta.url);
const sample = await sampleDesign();
const copy = (value) => JSON.parse(JSON.stringify(value));

/** The last rule body with this exact selector (the one that wins), or null. */
function ruleOf(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const matches = [
    ...css.matchAll(new RegExp(`(?:^|\\n)\\s*${escaped} \\{ ([^}]*) \\}`, "g")),
  ];
  return matches.length ? matches[matches.length - 1][1] : null;
}
const at = (css, selector) => css.indexOf(`  ${selector} {`);

/** The sample design with a group panel that has a fill, an ink, a border and a label. */
function panelDesign(extra = {}) {
  const design = copy(sample);
  design.vocabulary.panels.group = {
    padding: 3,
    gap: 2,
    radius: 12,
    fill: "surface-alt",
    ink: "ink-strong",
    border: "muted",
    label: { scale: "small", weight: "bold", ink: "contrast", caps: true },
    ...extra,
  };
  return design;
}

const story = (lines, surface = "light") =>
  [
    "---",
    "kind: customer-pitch",
    "template: corporate",
    "title: Panels",
    'customer: "Sample"',
    "---",
    "",
    `--- {#s-a layout=title-content surface=${surface}}`,
    "# A title",
    "",
    ...lines,
    "",
  ].join("\n");
const compile = (design, lines, surface) =>
  compilePresentation(
    story(lines, surface),
    contractFromManifest(design, {}),
    null,
  );
const errors = (result) =>
  result.diagnostics.filter((d) => d.severity === "error");
const codes = (result) => errors(result).map((d) => d.code);
const slideHtml = (design, lines, surface) => {
  const result = compile(design, lines, surface);
  assert.deepEqual(errors(result), []);
  return renderSlide(result.tree.slides[0], design);
};

// ---- P1 panel frame and label -----------------------------------------------------------------

test("P1: a panel's fill, ink and border are a rule printed before every written class", () => {
  const css = templateVocabulary(panelDesign()).css;
  const rules = [...css.matchAll(/^ {2}\.pr-group \{ ([^}]*) \}$/gm)].map(
    (m) => m[1],
  );
  assert.deepEqual(rules, [
    "background-color: var(--pr-surface-alt); color: var(--pr-ink-strong); box-sizing: border-box; border: 1px solid var(--pr-muted);",
    "display: flex; flex-direction: column; gap: 16px; padding: 24px; border-radius: 12px;",
  ]);
  // A written fill, ink or outline on the panel comes later, so it wins.
  for (const written of [
    ".pr-fill-accent",
    ".u-ink-accent",
    ".pr-surface-dark",
  ])
    assert.ok(at(css, ".pr-group") < at(css, written), written);
  const two = templateVocabulary(panelDesign({ borderWidth: 2 })).css.match(
    /border: (\d)px solid var\(--pr-muted\)/,
  );
  assert.equal(two[1], "2");
});

test("P1: a panel with a label issues pr-<panel>-label at the panel's top left", () => {
  const vocabulary = templateVocabulary(panelDesign());
  assert.ok(vocabulary.issued.includes("pr-group-label"));
  assert.equal(
    ruleOf(vocabulary.css, ".pr-group-label"),
    "font-size: 24px; font-weight: 600; color: var(--pr-contrast); text-transform: uppercase; letter-spacing: 0.04em; align-self: flex-start;",
  );
  // The label rule sits with the panel rules, so a written t-*, u-bold or u-ink-* wins.
  for (const written of [".t-micro", ".u-bold", ".u-ink-muted"])
    assert.ok(
      at(vocabulary.css, ".pr-group-label") < at(vocabulary.css, written),
      written,
    );
  const html = slideHtml(panelDesign(), [
    '<div class="pr-group"><div class="pr-group-label">Platform</div><p>Body text.</p></div>',
  ]);
  assert.match(
    html,
    /<div class="pr-group"><div class="pr-group-label">Platform<\/div>/,
  );
  // A panel without a label issues no label class.
  assert.equal(
    templateVocabulary(sample).issued.includes("pr-card-label"),
    false,
  );
});

test("P1: the panel's fill counts for contrast like a fill class", () => {
  // Inherited body ink on the panel's highlight fill is below 4.5:1.
  const design = panelDesign({ fill: "highlight", ink: undefined });
  delete design.vocabulary.panels.group.ink;
  const contract = contractFromManifest(design, {});
  assert.deepEqual(contract.classes.fill["pr-group"], {
    background: "highlight",
  });
  const low = compile(design, ['<div class="pr-group"><p>Text</p></div>']);
  assert.deepEqual(codes(low), ["L-109"]);
  // With the panel's own ink the pair holds.
  const fine = compile(
    panelDesign({ fill: "surface-dark", ink: "ink-inverse" }),
    ['<div class="pr-group"><p>Text</p></div>'],
  );
  assert.deepEqual(codes(fine), []);
});

test("P1: the design checks a panel's tokens, label step, weight and border width", () => {
  const messages = (design) =>
    validateTemplate(design).map((d) => [d.path, d.message]);
  assert.deepEqual(messages(panelDesign({ fill: "surfac-alt" })), [
    [
      "/vocabulary/panels/group/fill",
      "Token surfac-alt is not defined. Did you mean surface-alt?",
    ],
  ]);
  assert.deepEqual(messages(panelDesign({ label: { scale: "smal" } })), [
    [
      "/vocabulary/panels/group/label/scale",
      "Scale step smal is not defined. Did you mean small?",
    ],
  ]);
  const noLight = panelDesign({ label: { scale: "small", weight: "light" } });
  noLight.fonts.weights = { regular: 400, bold: 600 };
  assert.deepEqual(messages(noLight), [
    [
      "/vocabulary/panels/group/label/weight",
      "Weight light is not in fonts.weights.",
    ],
  ]);
  const bare = panelDesign({ borderWidth: 2 });
  delete bare.vocabulary.panels.group.border;
  assert.deepEqual(messages(bare), [
    [
      "/vocabulary/panels/group/borderWidth",
      "A border width needs a border token.",
    ],
  ]);
  const clash = panelDesign();
  clash.vocabulary.panels["group-label"] = { padding: 1, gap: 1, radius: 0 };
  assert.deepEqual(messages(clash), [
    [
      "/vocabulary/panels/group/label",
      "Panel group-label collides with the label class of panel group.",
    ],
  ]);
  assert.equal(
    validateTemplate(panelDesign({ borderWidth: 3 }))[0].code,
    "template-schema",
  );
  assert.deepEqual(validateTemplate(panelDesign()), []);
});

// ---- P2 layout and weight utilities ---------------------------------------------------------

test("P2: every design issues the layout and weight utilities after the arrows", () => {
  const vocabulary = templateVocabulary(sample);
  const css = vocabulary.css;
  assert.equal(
    ruleOf(css, ".u-fill"),
    "flex: 1 1 0; min-width: 0; min-height: 0;",
  );
  assert.equal(
    ruleOf(css, ".u-stretch"),
    "align-self: stretch; align-items: stretch;",
  );
  assert.equal(ruleOf(css, ".u-stretch > *"), "align-self: stretch;");
  assert.equal(ruleOf(css, ".u-middle"), "align-items: center;");
  assert.equal(
    ruleOf(css, ".u-col.u-middle"),
    "justify-content: center; align-items: stretch;",
  );
  for (const n of [2, 3, 4])
    assert.equal(ruleOf(css, `.u-span-${n}`), `grid-column: span ${n};`);
  assert.equal(ruleOf(css, ".u-regular"), "font-weight: 400;");
  assert.equal(ruleOf(css, ".u-light"), "font-weight: 300;");
  // A design without a light weight issues no u-light.
  const design = copy(sample);
  delete design.fonts.weights.light;
  delete design.fonts.weights.medium;
  assert.equal(templateVocabulary(design).issued.includes("u-light"), false);
  assert.ok(templateVocabulary(design).issued.includes("u-regular"));
  // The written weight rules come after u-bold, so u-regular on a bold element wins.
  assert.ok(at(css, ".u-bold") < at(css, ".u-regular"));
});

test("P2: u-regular and u-light count for a size-and-weight contrast allowance", () => {
  const design = copy(sample);
  // ink-inverse on highlight is allowed only for bold text of 22px or more.
  design.contrast.allowed.push({
    ink: ["ink-inverse"],
    on: ["highlight"],
    minPx: 22,
    weight: "bold",
  });
  const tile = (classes) => [
    `<div class="pr-fill-highlight"><strong class="t-small${classes}">Two-line tile</strong></div>`,
  ];
  assert.deepEqual(codes(compile(design, tile(""))), []);
  assert.deepEqual(codes(compile(design, tile(" u-regular"))), ["L-109"]);
  assert.deepEqual(codes(compile(design, tile(" u-light"))), ["L-109"]);
  assert.deepEqual(codes(compile(design, tile(" u-bold u-regular"))), [
    "L-109",
  ]);
});

// ---- P3 arrow labels --------------------------------------------------------------------------

test("P3: text in an arrow is a label at the line's middle; an empty arrow is unchanged", () => {
  const html = slideHtml(sample, [
    '<div class="u-row"><div class="u-arrow-right">Data flow</div><div class="u-arrow-down">Sync</div><div class="u-arrow-left"></div></div>',
  ]);
  assert.match(
    html,
    /<div class="u-arrow-right"><span data-arrow-label>Data flow<\/span><\/div>/,
  );
  assert.match(
    html,
    /<div class="u-arrow-down"><span data-arrow-label>Sync<\/span><\/div>/,
  );
  assert.match(html, /<div class="u-arrow-left"><\/div>/);
  const css = presentationStylesheet(sample);
  const horizontal = ruleOf(css, ".u-arrow-right > [data-arrow-label]");
  assert.match(horizontal, /bottom: calc\(50% \+ 4px\);/);
  assert.match(horizontal, /font-size: 22px;/); // the smallest step: the sample has no caption
  const vertical = ruleOf(css, ".u-arrow-both-v > [data-arrow-label]");
  assert.match(vertical, /left: calc\(50% \+ 10px\);/);
  assert.match(
    ruleOf(css, ".u-arrow-right:has(> [data-arrow-label])"),
    /min-height: \d+px;/,
  );
});

test("P3: an arrow label longer than 16 characters or holding an element is an error", () => {
  const long = compile(sample, [
    '<div class="u-arrow-right">A label far too long</div>',
  ]);
  assert.deepEqual(codes(long), ["L-111"]);
  assert.match(errors(long)[0].message, /20 characters; at most 16/);
  const child = compile(sample, [
    '<div class="u-arrow-right"><strong>Flow</strong></div>',
  ]);
  assert.deepEqual(codes(child), ["L-111"]);
  assert.deepEqual(
    codes(compile(sample, ['<div class="u-arrow-up">Sixteen chars ok</div>'])),
    [],
  );
});

// ---- P4 generated legend -----------------------------------------------------------------------

test("P4: an empty u-legend lists the slide's data-legend elements in first-use order", () => {
  const design = copy(sample);
  design.tokens.line = "#3B6A9E";
  design.vocabulary.outlines = ["line"];
  const html = slideHtml(
    design,
    [
      '<div class="u-row"><div class="pr-fill-accent" data-legend="Managed service">A</div><div class="pr-outline-dashed-line" data-legend="Planned">B</div><div class="pr-fill-accent" data-legend="Managed service">C</div><span data-legend="Plain">D</span></div>',
      '<div class="u-legend"></div>',
    ],
    "dark",
  );
  const legend = /<div class="u-legend">(.*?)<\/div>/.exec(html)[1];
  assert.equal(
    legend,
    '<span data-legend-entry><span data-legend-swatch class="pr-fill-accent" aria-hidden="true"></span><span>Managed service</span></span>' +
      '<span data-legend-entry><span data-legend-swatch class="pr-outline-dashed-line" aria-hidden="true"></span><span>Planned</span></span>' +
      '<span data-legend-entry><span data-legend-swatch aria-hidden="true"></span><span>Plain</span></span>',
  );
  // The labelled elements keep their attribute and draw nothing extra.
  assert.match(
    html,
    /<div class="pr-fill-accent" data-legend="Managed service">A<\/div>/,
  );
  // No data-legend on the slide: the legend stays empty.
  assert.match(
    slideHtml(sample, ['<div class="u-legend"></div>']),
    /<div class="u-legend"><\/div>/,
  );
});

test("P4: a legend with content or a data-legend over 40 characters is an error", () => {
  assert.deepEqual(
    codes(compile(sample, ['<div class="u-legend">Key</div>'])),
    ["L-111"],
  );
  const long = compile(sample, [
    `<div class="pr-fill-accent" data-legend="${"x".repeat(41)}">A</div>`,
  ]);
  assert.deepEqual(codes(long), ["L-111"]);
  assert.doesNotMatch(renderSlide(long.tree.slides[0], sample), /data-legend=/);
});

// ---- Additive ----------------------------------------------------------------------------------

test("additive: stories render byte for byte as before, the stylesheet only gains DG-430's rules", async () => {
  const stored = JSON.parse(
    await readFile(
      new URL("tests/fixtures/story-render/dg429-base-digest.json", root),
      "utf8",
    ),
  );
  const stripped = await renderDigest(
    root,
    {},
    {
      stylesheet: (css) =>
        withoutDg549Typeface(withoutDg430Rules(withoutDg464Rules(css))),
    },
  );
  assert.deepEqual(stripped, stored);
  // The rules the strip removes are there: the unstripped stylesheet differs.
  const full = await renderDigest(root);
  assert.notEqual(full["sample/stylesheet"], stored["sample/stylesheet"]);
  // A panel without the new keys prints one rule, as before.
  const css = presentationStylesheet(sample);
  assert.equal([...css.matchAll(/^ {2}\.pr-card \{/gm)].length, 1);
});
