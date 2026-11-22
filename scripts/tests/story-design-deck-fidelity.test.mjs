// DG-418 (RS-36 contract B1-B5): a story design adds its own colour tokens, issues outline and
// arrow classes, lets free slide HTML place an icon from its own sets, and qualifies an allowed
// contrast pair by text size and weight. Every addition is optional: the sample design without
// them issues what it issued before, in the same order.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  contractFromManifest,
  requiredBump,
  templateVocabulary,
  validateTemplate,
} from "../../server/managed/story-template.mjs";
import {
  presentationStylesheet,
  renderSlide,
  slideIconRefs,
} from "../../server/managed/story-render.mjs";
import { compilePresentation } from "../../server/managed/story-compile.mjs";
import { sanitizeHtml } from "../../server/managed/story-html.mjs";
import { sampleDesign, sampleIcon } from "./helpers/presentation-brand.mjs";

const sample = await sampleDesign();
const copy = (value) => JSON.parse(JSON.stringify(value));

/** The sample design with the RS-36 F4 design patch: four added tokens, fills, outlines, a qualified pair. */
function deckDesign() {
  const design = copy(sample);
  Object.assign(design.tokens, {
    "surface-panel": "#123A63",
    infra: "#2C5C91",
    "infra-deep": "#1D4D80",
    line: "#3B6A9E",
  });
  design.contrast.allowed.push(
    {
      ink: ["ink-inverse"],
      on: ["surface-panel", "infra", "infra-deep", "line"],
    },
    {
      ink: ["ink-inverse"],
      on: ["highlight", "muted"],
      minPx: 22,
      weight: "bold",
    },
  );
  Object.assign(design.vocabulary.fills, {
    "surface-panel": "ink-inverse",
    infra: "ink-inverse",
    "infra-deep": "ink-inverse",
    line: "ink-inverse",
  });
  design.vocabulary.outlines = ["line", "ink-inverse"];
  design.vocabulary.grid = [2, 3, 4, 5];
  return design;
}

const errorsOf = (design) => validateTemplate(design);
const messages = (design) => errorsOf(design).map((d) => d.message);

/** One rule body of the vocabulary CSS, by its exact selector. */
function ruleOf(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?:^|\\n)\\s*${escaped} \\{ ([^}]*) \\}`).exec(css);
  return match ? match[1] : null;
}

const story = (body, surface = "dark") =>
  [
    "---",
    "kind: customer-pitch",
    "template: corporate",
    "title: Deck fidelity",
    'customer: "Sample"',
    "---",
    "",
    `--- {#s-a layout=title-content surface=${surface}}`,
    "# Title",
    "",
    body,
    "",
  ].join("\n");
const iconInventory = { "sample-line": ["bulb", "coin", "stack"] };
const compile = (design, body, surface) =>
  compilePresentation(
    story(body, surface),
    contractFromManifest(design, { icons: iconInventory }),
    null,
  );
const codes = (result, code) =>
  result.diagnostics.filter((d) => d.code === code);

// ---- B1 custom tokens ---------------------------------------------------------------------

test("B1: a design adds tokens and issues fills and inks in them", () => {
  const design = deckDesign();
  design.vocabulary.ink.push("line");
  assert.deepEqual(errorsOf(design), []);
  const vocabulary = templateVocabulary(design);
  assert.ok(vocabulary.issued.includes("pr-fill-infra"));
  assert.ok(vocabulary.issued.includes("u-ink-line"));
  assert.deepEqual(vocabulary.fill["pr-fill-infra"], {
    background: "infra",
    ink: "ink-inverse",
  });
  assert.equal(
    ruleOf(vocabulary.css, ".pr-fill-infra"),
    "background-color: var(--pr-infra); color: var(--pr-ink-inverse);",
  );
  // The token reaches the stylesheet as its own role variable.
  assert.match(presentationStylesheet(design), /--pr-infra: #2C5C91;/i);
  // A surface may stand on an added token.
  design.surfaces.panel = { background: "surface-panel", ink: "ink-inverse" };
  assert.deepEqual(errorsOf(design), []);
});

test("B1: a reference to a token the design does not define is an error", () => {
  for (const [patch, path] of [
    [
      (d) => (d.vocabulary.fills.nope = "ink-inverse"),
      "/vocabulary/fills/nope",
    ],
    [(d) => (d.vocabulary.fills.infra = "nope"), "/vocabulary/fills/infra"],
    [(d) => d.vocabulary.ink.push("nope"), "/vocabulary/ink/8"],
    [(d) => d.vocabulary.outlines.push("nope"), "/vocabulary/outlines/2"],
    [(d) => (d.surfaces.dark.subtitle = "nope"), "/surfaces/dark/subtitle"],
    [
      (d) => d.contrast.forbidden[0].on.push("nope"),
      "/contrast/forbidden/0/on/2",
    ],
  ]) {
    const design = deckDesign();
    patch(design);
    const problems = errorsOf(design);
    assert.equal(problems.length, 1, JSON.stringify(problems));
    assert.equal(problems[0].code, "template-reference");
    assert.equal(problems[0].path, path);
    assert.match(problems[0].message, /Token nope is not defined/);
  }
});

test("B1: added token names follow the pattern, avoid engine names and stop at 24", () => {
  const bad = deckDesign();
  bad.tokens.Infra = "#2C5C91";
  assert.ok(errorsOf(bad).some((d) => d.keyword === "propertyNames"));
  const literal = deckDesign();
  literal.tokens.infra = "blue";
  assert.ok(errorsOf(literal).some((d) => d.code === "template-schema"));
  for (const name of ["icon-base", "r-title", "dashed-line"]) {
    const reserved = deckDesign();
    reserved.tokens[name] = "#2C5C91";
    assert.match(messages(reserved).join("\n"), new RegExp(`Token ${name}`));
  }
  const many = copy(sample);
  for (let i = 0; i < 24; i++) many.tokens[`extra-${i}`] = "#2C5C91";
  assert.deepEqual(errorsOf(many), []);
  many.tokens["extra-24"] = "#2C5C91";
  assert.ok(errorsOf(many).some((d) => d.keyword === "maxProperties"));
});

test("B1: the sample design without additions issues what it issued, in the same order", () => {
  const vocabulary = templateVocabulary(sample);
  const added = new Set(
    vocabulary.issued.filter((name) => name.startsWith("u-arrow-")),
  );
  assert.equal(added.size, 6);
  // The arrows follow every class issued before them; only DG-430's utilities (RS-37 P2-P4)
  // come after the arrows.
  const first = vocabulary.issued.indexOf("u-arrow-right");
  assert.deepEqual(
    vocabulary.issued.slice(first, first + 6),
    [...added],
    "the arrow utilities follow every class issued before",
  );
  assert.deepEqual(vocabulary.issued.slice(first + 6), [
    "u-fill",
    "u-stretch",
    "u-middle",
    "u-span-2",
    "u-span-3",
    "u-span-4",
    "u-regular",
    "u-light",
    "u-legend",
  ]);
  assert.ok(!vocabulary.issued.some((name) => name.startsWith("pr-outline-")));
});

// ---- B2 outlines --------------------------------------------------------------------------

test("B2: each outline token issues a solid and a dashed border class", () => {
  const vocabulary = templateVocabulary(deckDesign());
  for (const token of ["line", "ink-inverse"]) {
    assert.equal(
      ruleOf(vocabulary.css, `.pr-outline-${token}`),
      `box-sizing: border-box; border: 2px solid var(--pr-${token});`,
    );
    assert.equal(
      ruleOf(vocabulary.css, `.pr-outline-dashed-${token}`),
      `box-sizing: border-box; border: 2px dashed var(--pr-${token});`,
    );
  }
  // An outline sets no background, so it stands alone or beside a fill.
  assert.doesNotMatch(ruleOf(vocabulary.css, ".pr-outline-line"), /background/);
  const result = compile(
    deckDesign(),
    '<div class="pr-card pr-fill-surface-panel pr-outline-line">Consumers</div><div class="pr-card pr-outline-dashed-ink-inverse">Workflow automation</div>',
  );
  assert.deepEqual(
    result.diagnostics.filter((d) => d.severity === "error"),
    [],
  );
});

test("B2: a panel cannot take an outline class's name", () => {
  const design = deckDesign();
  design.vocabulary.panels["outline-line"] = { padding: 3, gap: 2, radius: 0 };
  assert.match(messages(design).join("\n"), /Panel outline-line collides/);
});

// ---- B3 arrows ----------------------------------------------------------------------------

test("B3: six arrow utilities, drawn in CSS with the text colour", () => {
  const vocabulary = templateVocabulary(sample);
  const names = ["right", "left", "down", "up", "both", "both-v"].map(
    (d) => `u-arrow-${d}`,
  );
  for (const name of names) {
    assert.ok(vocabulary.issued.includes(name), name);
    const body = ruleOf(vocabulary.css, `.${name}`);
    assert.ok(body, name);
    assert.match(body, /linear-gradient\(currentColor, currentColor\)/);
    assert.match(body, /min-(?:width|height): 32px/);
    assert.doesNotMatch(body, /url\(|svg|#[0-9a-f]{3}/i);
  }
  // Heads are pseudo-elements drawn with borders in currentColor.
  assert.match(
    vocabulary.css,
    /\.u-arrow-right::after \{[^}]*border-left: 10px solid currentColor/,
  );
  assert.match(
    vocabulary.css,
    /\.u-arrow-both::before \{[^}]*border-right: 10px solid currentColor/,
  );
  assert.match(
    vocabulary.css,
    /\.u-arrow-down::after \{[^}]*border-top: 10px solid currentColor/,
  );
  // An arrow takes its colour from an ink class.
  const result = compile(
    sample,
    '<div class="u-row"><span class="u-arrow-both u-ink-highlight"></span></div>',
  );
  assert.deepEqual(codes(result, "L-102"), []);
});

// ---- B4 icons in free HTML -----------------------------------------------------------------

test("B4: an icon span names an icon of the design's sets", () => {
  const ok = compile(
    sample,
    '<div class="u-row"><span data-icon="sample-line/bulb" class="ic-md" aria-label="Idea"></span> Ideas</div>',
  );
  assert.deepEqual(
    ok.diagnostics.filter((d) => d.severity === "error"),
    [],
  );
  const near = compile(
    sample,
    '<span data-icon="sample-line/bulbs" class="ic-md"></span>',
  );
  assert.equal(codes(near, "L-105").length, 1);
  assert.match(codes(near, "L-105")[0].message, /sample-line\/bulbs/);
  assert.match(
    codes(near, "L-105")[0].message,
    /Did you mean sample-line\/bulb\?/,
  );
  const set = compile(sample, '<span data-icon="other/bulb"></span>');
  assert.match(
    codes(set, "L-105")[0].message,
    /other is not one of the design's icon sets/,
  );
  // Only class, data-icon and aria-label on an icon span; data-icon only on a span.
  const extra = compile(
    sample,
    '<span data-icon="sample-line/bulb" title="x"></span><div data-icon="sample-line/bulb"></div><span aria-label="x"></span>',
  );
  assert.equal(
    codes(extra, "L-101").length,
    3,
    JSON.stringify(extra.diagnostics),
  );
});

test("B4: without the icon check the sanitizer removes data-icon as before", () => {
  const result = sanitizeHtml('<span data-icon="sample-line/bulb"></span>', {
    vocabulary: { pattern: /^x$/, issued: new Set() },
  });
  assert.deepEqual(
    result.problems.map((p) => p.code),
    ["L-101"],
  );
  assert.equal(result.html, "<span></span>");
});

test("B4: the renderer draws the icon as primitives do, sized by its ic- class", async () => {
  const svg = await sampleIcon("sample-line/bulb");
  const compiled = compile(
    sample,
    '<div class="u-row"><span data-icon="sample-line/bulb" class="ic-lg" aria-label="Idea"></span><span data-icon="sample-line/coin"></span></div>',
  );
  const slide = compiled.tree.slides[0];
  const html = renderSlide(slide, sample, {
    icon: (ref) =>
      ref === "sample-line/bulb" || ref === "sample-line/coin" ? svg : null,
  });
  assert.match(
    html,
    /<span class="ic-lg" data-icon="sample-line\/bulb" role="img" aria-label="Idea"><svg[^>]*>/,
  );
  // An icon span without a size takes the design's md size; one without a label is decoration.
  assert.match(
    html,
    /<span class="ic-md" data-icon="sample-line\/coin" aria-hidden="true"><svg/,
  );
  // Colours come from the surface's stroke roles, never a literal.
  const icon = /data-icon="sample-line\/bulb"[^>]*>(<svg.*?<\/svg>)/s.exec(
    html,
  )[1];
  assert.match(icon, /var\(--pr-icon-(?:base|accent)\)/);
  assert.doesNotMatch(icon, /#[0-9a-f]{3,6}\b|style=/i);
  // The layouts layer sizes the svg to the span, and leaves the span's size to ic-*.
  const css = presentationStylesheet(sample);
  assert.match(
    css,
    /\.pr-slide span\[data-icon\]:not\(\[data-part\]\) svg \{ width: 100%; height: 100%; \}/,
  );
});

test("B4: hosts read the icons of free HTML before drawing, so none draws as missing", async () => {
  // The player and editor fetch only the icons `slideIconRefs` names, then render with a lookup
  // that knows nothing else. Free HTML stays a sanitized string in the tree, so a host that only
  // read primitive `icon` fields drew these spans as missing (found in the RS-36 F4 browser check).
  const svg = await sampleIcon("sample-line/bulb");
  const compiled = compile(
    sample,
    '<div class="u-row"><span data-icon="sample-line/bulb" class="ic-lg" aria-label="Idea"></span><span data-icon="sample-line/coin"></span></div>',
  );
  const slide = compiled.tree.slides[0];
  const refs = slideIconRefs(slide);
  assert.deepEqual([...refs].sort(), ["sample-line/bulb", "sample-line/coin"]);
  assert.deepEqual([...slideIconRefs(compiled.tree)].sort(), [
    "sample-line/bulb",
    "sample-line/coin",
  ]);
  const read = new Map(refs.map((ref) => [ref, svg]));
  const html = renderSlide(slide, sample, {
    icon: (ref) => read.get(ref) ?? null,
  });
  assert.doesNotMatch(html, /data-icon="[^"]*"[^>]*data-missing/);
  assert.equal(
    html.match(/data-icon="sample-line\/(?:bulb|coin)"[^>]*><svg/g)?.length,
    2,
  );
  // Primitive icons are still named, and nothing is named twice.
  assert.deepEqual(slideIconRefs({ a: { icon: "x/y" }, b: { icon: "x/y" } }), [
    "x/y",
  ]);
  assert.deepEqual(slideIconRefs(null), []);
});

// ---- B5 size-qualified contrast -------------------------------------------------------------

test("B5: a qualified pair holds only for text of the size and weight it names", () => {
  const design = deckDesign();
  const contrast = (body) => codes(compile(design, body), "L-109");
  // ink-inverse on highlight is below the minimum, so the qualification decides.
  assert.deepEqual(
    contrast(
      '<div class="pr-card pr-fill-highlight t-small u-bold">Data pipelines</div>',
    ),
    [],
  );
  assert.deepEqual(
    contrast(
      '<div class="pr-card pr-fill-highlight"><strong class="t-micro">Data</strong></div>',
    ),
    [],
  );
  const small = contrast(
    '<div class="pr-card pr-fill-highlight t-small">Data pipelines</div>',
  );
  assert.equal(small.length, 1);
  assert.match(small[0].message, /ink-inverse on highlight/);
  assert.match(small[0].message, /22px/);
  assert.match(small[0].message, /bold/);
  // Size inherits from an ancestor, and a child that shrinks its text loses the allowance.
  assert.deepEqual(
    contrast(
      '<div class="pr-card pr-fill-highlight t-small u-bold"><span>Data</span></div>',
    ),
    [],
  );
  assert.equal(
    contrast(
      '<div class="pr-card pr-fill-highlight t-card-title"><span class="t-micro u-bold">Data</span> <span class="t-small">x</span></div>',
    ).length,
    1,
  );
  // Text without a scale class has no size the check can rely on.
  assert.equal(
    contrast(
      '<div class="pr-card pr-fill-highlight u-bold">Data pipelines</div>',
    ).length,
    1,
  );
  // A numeric weight compares with the design's weights.
  const heavy = deckDesign();
  heavy.contrast.allowed.at(-1).weight = 700;
  assert.equal(
    codes(
      compile(
        heavy,
        '<div class="pr-card pr-fill-highlight t-small u-bold">Data</div>',
      ),
      "L-109",
    ).length,
    1,
    "u-bold is 600 in the sample design",
  );
  heavy.contrast.allowed.at(-1).weight = 600;
  assert.deepEqual(
    codes(
      compile(
        heavy,
        '<div class="pr-card pr-fill-highlight t-small u-bold">Data</div>',
      ),
      "L-109",
    ),
    [],
  );
});

test("B5: a met qualification lets large bold text past a forbidden pair", () => {
  const design = deckDesign();
  design.contrast.forbidden.push({ ink: ["ink-inverse"], on: ["highlight"] });
  const contrast = (body) => codes(compile(design, body), "L-109");
  assert.deepEqual(
    contrast(
      '<div class="pr-card pr-fill-highlight t-small u-bold">Data</div>',
    ),
    [],
  );
  const small = contrast(
    '<div class="pr-card pr-fill-highlight t-small">Data</div>',
  );
  assert.equal(small.length, 1);
  assert.match(small[0].message, /may not sit on highlight/);
  assert.match(small[0].message, /22px/);
});

test("B5: the schema takes minPx and weight on allowed pairs", () => {
  const design = deckDesign();
  design.contrast.allowed.at(-1).weight = "heavy";
  assert.ok(errorsOf(design).length);
  const tiny = deckDesign();
  tiny.contrast.allowed.at(-1).minPx = 0;
  assert.ok(errorsOf(tiny).length);
});

test("B5: narrowing a qualification is a major release, widening a minor one", () => {
  const before = deckDesign();
  const stricter = deckDesign();
  stricter.contrast.allowed.at(-1).minPx = 28;
  stricter.version = "2.0.0";
  assert.equal(requiredBump(before, stricter).bump, "major");
  const looser = deckDesign();
  delete looser.contrast.allowed.at(-1).weight;
  const reasons = requiredBump(before, looser).reasons.filter(
    (r) => r.path === "/contrast/allowed",
  );
  assert.ok(reasons.length > 0);
  assert.ok(
    reasons.every((r) => r.bump === "minor"),
    JSON.stringify(reasons),
  );
});

// ---- F4: the deck slide as a whole ----------------------------------------------------------

test("F4: the deck's architecture row compiles clean on the patched design", () => {
  const body = `<div class="u-row u-gap-3">
  <div class="pr-card pr-fill-surface-panel pr-outline-line u-grid-5 u-gap-2">
    <div class="pr-card pr-fill-infra t-small u-bold">Consumers and channels</div>
    <div class="pr-card pr-fill-accent t-small u-bold">Analytics hub in the browser</div>
    <div class="pr-card pr-fill-accent t-small u-bold">Embedded apps and APIs</div>
    <div class="pr-card pr-fill-infra t-small u-bold">Mobile alerts (new)</div>
    <div class="pr-card pr-fill-contrast t-small u-bold">AI agents through MCP</div>
  </div>
  <div class="pr-card pr-fill-highlight u-ink-ink-strong t-small u-bold">Data pipelines</div>
  <div class="pr-card pr-outline-dashed-ink-inverse t-small u-bold">Workflow automation</div>
  <span class="u-arrow-both"></span>
  <span data-icon="sample-line/stack" class="ic-md"></span>
</div>`;
  const result = compile(deckDesign(), body);
  assert.deepEqual(
    result.diagnostics.filter((d) => d.severity === "error"),
    [],
  );
});
