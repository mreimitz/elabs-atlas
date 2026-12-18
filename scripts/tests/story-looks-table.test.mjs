// DG-431 (RS-37 contract L and T): a design gives a primitive named looks that a story selects
// with `look=<name>` (fill, ink, border, radius, title type, an inline icon, a marker dot, a
// kicker colour, chevron step headers), callout and band may declare a `kicker` and step a
// `date`, and `vocabulary.table` styles Markdown tables. A design and a story without them
// render as before.
// Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/story-looks-table.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  contractFromManifest,
  requiredBump,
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

const GREY = {
  fill: "surface-alt",
  ink: "ink",
  border: "muted",
  radius: 4,
  titleInk: "accent",
  titleWeight: "bold",
  titleScale: "card-title",
  bodyWeight: "regular",
  icon: "inline",
  iconSize: "sm",
  marker: "accent-2",
};

/** The sample design with a card look, a callout kicker, a step date and chevron steps. */
function lookDesign({ card = {}, chevron = {}, table } = {}) {
  const design = copy(sample);
  design.primitives.card.looks = { grey: { ...GREY, ...card } };
  design.primitives.callout.attributes.kicker = { type: "string", max: 40 };
  design.primitives.callout.looks = { note: { kickerInk: "accent" } };
  design.primitives.step.attributes.date = { type: "string", max: 20 };
  design.primitives["step-list"].looks = {
    chevrons: {
      header: "chevron",
      headerFill: "surface-dark",
      headerInk: "ink-inverse",
      lastFill: "accent",
      bodyFill: "surface-alt",
      bodyInk: "ink",
      ...chevron,
    },
  };
  if (table) design.vocabulary.table = table;
  return design;
}

const story = (lines) =>
  [
    "---",
    "kind: customer-pitch",
    "template: corporate",
    "title: Looks",
    'customer: "Sample"',
    "---",
    "",
    "--- {#s-a layout=title-content}",
    "# A title",
    "",
    ...lines,
    "",
  ].join("\n");
const compile = (design, lines) =>
  compilePresentation(story(lines), contractFromManifest(design, {}), null);
const errors = (result) =>
  result.diagnostics.filter((d) => d.severity === "error");
const slideHtml = (design, lines) => {
  const result = compile(design, lines);
  assert.deepEqual(errors(result), []);
  return renderSlide(result.tree.slides[0], design);
};
const messages = (design) =>
  validateTemplate(design).map((d) => [d.path, d.message]);

// ---- L looks ---------------------------------------------------------------------------------

test("L: the contract adds look as an enum of the design's looks; a design without looks keeps its attributes", () => {
  const design = lookDesign();
  assert.deepEqual(validateTemplate(design), []);
  const primitives = Object.fromEntries(
    contractFromManifest(design, {}).primitives.map((p) => [p.id, p]),
  );
  assert.deepEqual(primitives.card.attributes.look, {
    type: "enum",
    values: ["grey"],
  });
  assert.equal("looks" in primitives.card, false);
  assert.deepEqual(primitives["step-list"].attributes.look.values, [
    "chevrons",
  ]);
  const before = Object.fromEntries(
    contractFromManifest(sample, {}).primitives.map((p) => [p.id, p]),
  );
  assert.equal("look" in before.card.attributes, false);
  assert.deepEqual(primitives.stat, before.stat);
});

test("L: look=grey on a card is a data-look flag and its rules restyle the card", () => {
  const design = lookDesign();
  const html = slideHtml(design, [
    ':::card{title="Grey card" look=grey tone=neutral}',
    "Body text.",
    ":::",
  ]);
  assert.match(
    html,
    /<div data-primitive="card"[^>]*data-look="grey"[^>]*><div data-part="title">Grey card<\/div><div data-part="body">/,
  );
  // A look is never a part of its own.
  assert.doesNotMatch(html, /data-part="look"/);
  const css = presentationStylesheet(design);
  const at = '[data-primitive="card"][data-look="grey"]';
  assert.equal(
    ruleOf(css, at),
    "background-color: var(--pr-surface-alt); color: var(--pr-ink); --pr-icon-base: var(--pr-ink); border: 1px solid var(--pr-muted); border-radius: 4px; display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; column-gap: 16px; row-gap: 16px;",
  );
  assert.equal(
    ruleOf(css, `${at} > [data-part="title"]`),
    "color: var(--pr-accent); font-weight: 600; font-size: 32px;",
  );
  assert.match(
    ruleOf(css, `${at} > [data-part="title"]::before`),
    /border-radius: 50%;.*background-color: var\(--pr-accent-2\);$/,
  );
  assert.equal(ruleOf(css, `${at} > [data-part="body"]`), "font-weight: 400;");
  assert.equal(
    ruleOf(css, `${at} > [data-part="icon"]`),
    "width: 32px; height: 32px;",
  );
  assert.equal(ruleOf(css, `${at} > *`), "grid-column: 1 / -1;");
  assert.equal(
    ruleOf(css, `${at} > [data-part="icon"] + [data-part="title"]`),
    "grid-column: 2;",
  );
  // The look follows the tone rules, so at the same specificity it wins.
  assert.ok(
    css.indexOf(`${at} {`) >
      css.indexOf('[data-primitive][data-tone="neutral"] {'),
  );
  // border: none removes the border.
  assert.match(
    ruleOf(
      presentationStylesheet(lookDesign({ card: { border: "none" } })),
      at,
    ),
    /border: none;/,
  );
});

test("L: fit: box makes a look fill its positioned box; without it the primitive keeps its content height", () => {
  const at = '[data-primitive="card"][data-look="grey"]';
  const fitted = presentationStylesheet(lookDesign({ card: { fit: "box" } }));
  assert.equal(
    ruleOf(fitted, `[data-box] > ${at}`),
    "flex: 1 1 auto; min-height: 0; align-content: start;",
  );
  assert.equal(
    ruleOf(presentationStylesheet(lookDesign()), `[data-box] > ${at}`),
    null,
  );
  assert.equal(
    validateTemplate(lookDesign({ card: { fit: "stretch" } }))[0].code,
    "template-schema",
  );
});

test("L: bodyScale sizes the body and the parts that share the primitive's size; without it no size is set", () => {
  const at = '[data-primitive="callout"][data-look="note"]';
  const design = lookDesign();
  design.primitives.callout.looks.note.bodyScale = "micro";
  const css = presentationStylesheet(design);
  assert.match(ruleOf(css, at), /font-size: 22px;/);
  assert.equal(ruleOf(css, `${at} > [data-part="body"]`), "font-size: 22px;");
  const plain = presentationStylesheet(lookDesign());
  assert.doesNotMatch(ruleOf(plain, at) ?? "", /font-size/);
  assert.equal(ruleOf(plain, `${at} > [data-part="body"]`), null);
  assert.deepEqual(messages(lookDesign({ card: { bodyScale: "micr" } })), [
    [
      "/primitives/card/looks/grey/bodyScale",
      "Scale step micr is not defined. Did you mean micro?",
    ],
  ]);
});

test("L: a look the design does not define is refused by the compiler", () => {
  // A defined look compiles; the same name on a design without looks does not.
  assert.deepEqual(
    errors(
      compile(lookDesign(), [
        ':::card{title="Card" look=grey}',
        "Body.",
        ":::",
      ]),
    ),
    [],
  );
  const result = compile(lookDesign(), [
    ':::card{title="Card" look=shiny}',
    "Body.",
    ":::",
  ]);
  assert.ok(errors(result).length > 0);
  // Without looks the attribute is unknown.
  assert.ok(
    errors(compile(sample, [':::card{title="Card" look=grey}', "Body.", ":::"]))
      .length > 0,
  );
});

test("L: a callout kicker renders before the body in the look's colour; a step date between title and body", () => {
  const design = lookDesign();
  const html = slideHtml(design, [
    ':::callout{kicker="Why it matters" look=note}',
    "The point.",
    ":::",
    "",
    ":::step-list{look=chevrons}",
    ':::step{title="Plan" date="Week 1"}',
    "Scope.",
    ":::",
    ':::step{title="Build" date="Week 2"}',
    "Make.",
    ":::",
    ':::step{title="Run" date="Week 3"}',
    "Operate.",
    ":::",
    ":::",
  ]);
  assert.match(
    html,
    /data-primitive="callout"[^>]*><div data-part="kicker">Why it matters<\/div><div data-part="body">/,
  );
  assert.match(
    html,
    /data-primitive="step"[^>]*><div data-part="title">Plan<\/div><div data-part="date">Week 1<\/div><div data-part="body">/,
  );
  const css = presentationStylesheet(design);
  assert.equal(
    ruleOf(
      css,
      '[data-primitive="callout"][data-look="note"] > [data-part="kicker"]',
    ),
    "color: var(--pr-accent);",
  );
  assert.equal(
    ruleOf(css, '[data-primitive="callout"] > [data-part="kicker"]'),
    "font-weight: 600;",
  );
  const kicked = '[data-primitive="callout"]:has(> [data-part="kicker"])';
  assert.match(ruleOf(css, kicked), /^display: grid;/);
  assert.equal(
    ruleOf(css, `${kicked} > [data-part="icon"]`),
    "grid-column: 1; grid-row: 1 / span 2;",
  );
  assert.equal(
    ruleOf(css, `${kicked} > [data-part="icon"] ~ *`),
    "grid-column: 2;",
  );
});

test("L: header chevron draws each step's title and date on one filled chevron, the body on a panel under it", () => {
  const css = presentationStylesheet(
    lookDesign({ chevron: { border: "accent", radius: 4 } }),
  );
  const at = '[data-primitive="step-list"][data-look="chevrons"]';
  const child = `${at} > [data-part="body"] > [data-primitive]`;
  assert.match(
    ruleOf(css, child),
    /^display: grid; grid-template-columns: minmax\(0, 1fr\); grid-template-rows: auto auto \d+px auto 1fr; border-top: none;/,
  );
  assert.match(
    ruleOf(css, `${child}::before`),
    /^content: ""; grid-row: 1 \/ 3; grid-column: 1; background-color: var\(--pr-surface-dark\); clip-path: polygon\(0 0, calc\(100% - \d+px\) 0, 100% 50%, calc\(100% - \d+px\) 100%, 0 100%\);$/,
  );
  assert.equal(
    ruleOf(css, `${child}:last-child::before`),
    "background-color: var(--pr-accent);",
  );
  assert.match(
    ruleOf(css, `${child} > [data-part="title"]`),
    /^grid-row: 1; grid-column: 1; position: relative; font-weight: \d+; padding: .* color: var\(--pr-ink-inverse\);$/,
  );
  assert.equal(
    ruleOf(css, `${child}:has(> [data-part="date"]) > [data-part="title"]`),
    "padding-bottom: 0;",
  );
  assert.match(
    ruleOf(css, `${child} > [data-part="date"]`),
    /^grid-row: 2; grid-column: 1; position: relative; .* color: var\(--pr-ink-inverse\);$/,
  );
  assert.equal(
    ruleOf(css, `${child}::after`),
    'content: ""; grid-row: 4 / 6; grid-column: 1; background-color: var(--pr-surface-alt); border: 1px solid var(--pr-accent); border-radius: 4px;',
  );
  assert.match(
    ruleOf(css, `${child} > [data-part="body"]`),
    /^grid-row: 5; grid-column: 1; position: relative; padding: \d+px; color: var\(--pr-ink\);$/,
  );
  assert.equal(ruleOf(css, at), "border: none; border-radius: 0;");
  assert.match(
    ruleOf(css, `${at} > [data-part="body"]`),
    /^gap: \d+px; flex: 1 1 auto;$/,
  );
});

test("L: the design checks a look's tokens, weights, scale step, icon size, chevron and the look attribute", () => {
  assert.deepEqual(messages(lookDesign({ card: { fill: "surfac-alt" } })), [
    [
      "/primitives/card/looks/grey/fill",
      "Token surfac-alt is not defined. Did you mean surface-alt?",
    ],
  ]);
  assert.deepEqual(messages(lookDesign({ card: { iconSize: "md2" } })), [
    [
      "/primitives/card/looks/grey/iconSize",
      "Icon size md2 is not defined. Did you mean md?",
    ],
  ]);
  assert.deepEqual(messages(lookDesign({ card: { titleScale: "smal" } })), [
    [
      "/primitives/card/looks/grey/titleScale",
      "Scale step smal is not defined. Did you mean small?",
    ],
  ]);
  const noLight = lookDesign({ card: { titleWeight: "light" } });
  delete noLight.fonts.weights.light;
  assert.deepEqual(messages(noLight), [
    [
      "/primitives/card/looks/grey/titleWeight",
      "Weight light is not in fonts.weights.",
    ],
  ]);
  assert.deepEqual(messages(lookDesign({ card: { header: "chevron" } })), [
    [
      "/primitives/card/looks/grey/header",
      "A chevron header draws the children's titles; primitive card has no children.",
    ],
  ]);
  assert.deepEqual(messages(lookDesign({ card: { headerFill: "accent" } })), [
    [
      "/primitives/card/looks/grey/headerFill",
      "headerFill needs header: chevron.",
    ],
  ]);
  const reserved = lookDesign();
  reserved.primitives.card.attributes.look = { type: "string", max: 10 };
  assert.deepEqual(messages(reserved), [
    [
      "/primitives/card/attributes/look",
      "Attribute look is reserved for the primitive's looks.",
    ],
  ]);
  assert.equal(
    validateTemplate(lookDesign({ card: { radius: 60 } }))[0].code,
    "template-schema",
  );
  const many = lookDesign();
  for (let n = 0; n < 8; n += 1)
    many.primitives.card.looks[`l${n}`] = { fill: "accent" };
  assert.equal(validateTemplate(many)[0].code, "template-schema");
});

test("L: adding a look is a minor release, changing one a patch, removing one a major", () => {
  const bumps = (previous, next) =>
    requiredBump(previous, next).reasons.map((r) => `${r.bump} ${r.message}`);
  const base = lookDesign();
  assert.ok(
    bumps(sample, base).includes("minor Primitive card: look grey was added."),
  );
  const changed = lookDesign({ card: { fill: "accent" } });
  assert.ok(
    bumps(base, changed).includes("patch Primitive card: look grey changed."),
  );
  assert.ok(
    bumps(base, sample).includes(
      "major Primitive card: look grey was removed.",
    ),
  );
});

// ---- T table ---------------------------------------------------------------------------------

const TABLE = {
  header: { fill: "surface-dark", ink: "ink-inverse", weight: "bold" },
  stripe: "surface-alt",
  firstColumn: { weight: "medium", ink: "ink-strong" },
  body: { weight: "regular" },
  rule: "muted",
  note: "micro",
};

test("T: vocabulary.table styles Markdown tables after the engine's rules", () => {
  const design = lookDesign({ table: TABLE });
  assert.deepEqual(validateTemplate(design), []);
  const css = presentationStylesheet(design);
  const at = '.pr-slide table[data-table="markdown"]';
  assert.equal(
    ruleOf(css, `${at} th`),
    "background-color: var(--pr-surface-dark); color: var(--pr-ink-inverse); font-weight: 600;",
  );
  assert.ok(css.lastIndexOf(`${at} th {`) > css.indexOf(`${at} th {`));
  assert.equal(
    ruleOf(css, `${at} tbody tr:nth-child(even)`),
    "background-color: var(--pr-surface-alt);",
  );
  assert.equal(
    ruleOf(css, `${at} tbody td:first-child`),
    "font-weight: 500; color: var(--pr-ink-strong);",
  );
  assert.equal(ruleOf(css, `${at} td`), "font-weight: 400;");
  assert.equal(
    ruleOf(css, `${at} :is(th, td)`),
    "border-bottom-color: var(--pr-muted);",
  );
  assert.equal(ruleOf(css, `${at} + p`), "font-size: 22px; margin-top: 8px;");
  // The note is the paragraph straight after the table.
  const html = slideHtml(design, [
    "| Item | Value |",
    "| --- | --- |",
    "| One | 1 |",
    "| Two | 2 |",
    "",
    "Source: sample data.",
  ]);
  assert.match(html, /<\/table><p[^>]*>Source: sample data\.<\/p>/);
  // Without it no table rule is added.
  const plain = presentationStylesheet(sample);
  for (const selector of [
    `${at} tbody tr:nth-child(even)`,
    `${at} + p`,
    `${at} td`,
  ])
    assert.equal(ruleOf(plain, selector), null, selector);
});

test("T: table scale sizes every cell; without it the table keeps the region's text size", () => {
  const at = '.pr-slide table[data-table="markdown"]';
  const design = lookDesign({ table: { ...TABLE, scale: "micro" } });
  assert.deepEqual(validateTemplate(design), []);
  assert.equal(ruleOf(presentationStylesheet(design), at), "font-size: 22px;");
  // The engine's own table rule stays first; the design's size is a separate, later rule.
  assert.equal(
    ruleOf(presentationStylesheet(lookDesign({ table: TABLE })), at),
    "border-collapse: collapse; width: 100%;",
  );
  assert.deepEqual(
    messages(lookDesign({ table: { ...TABLE, scale: "micr" } })),
    [
      [
        "/vocabulary/table/scale",
        "Scale step micr is not defined. Did you mean micro?",
      ],
    ],
  );
});

test("T: table padding and valign set every cell's spacing step and vertical place; without them the engine's cell rule stands", () => {
  const at = '.pr-slide table[data-table="markdown"]';
  const design = lookDesign({
    table: { ...TABLE, padding: 2, valign: "middle" },
  });
  assert.deepEqual(validateTemplate(design), []);
  const css = presentationStylesheet(design);
  const cells = [
    ...css.matchAll(
      /(?:^|\n)\s*\.pr-slide table\[data-table="markdown"\] :is\(th, td\) \{ ([^}]*) \}/g,
    ),
  ].map((m) => m[1]);
  assert.ok(
    cells.includes(
      "padding-top: 16px; padding-bottom: 16px; vertical-align: middle;",
    ),
    cells.join(" | "),
  );
  const plain = presentationStylesheet(lookDesign({ table: TABLE }));
  assert.equal(
    /vertical-align: middle|padding-top/.test(
      [...plain.matchAll(/:is\(th, td\) \{ ([^}]*) \}/g)]
        .map((m) => m[1])
        .join(" "),
    ),
    false,
  );
  assert.equal(
    validateTemplate(lookDesign({ table: { ...TABLE, valign: "bottom" } }))[0]
      .code,
    "template-schema",
  );
});

test("T: the design checks the table's tokens, weights and note step", () => {
  assert.deepEqual(
    messages(lookDesign({ table: { ...TABLE, stripe: "surfac-alt" } })),
    [
      [
        "/vocabulary/table/stripe",
        "Token surfac-alt is not defined. Did you mean surface-alt?",
      ],
    ],
  );
  assert.deepEqual(
    messages(lookDesign({ table: { ...TABLE, note: "micr" } })),
    [
      [
        "/vocabulary/table/note",
        "Scale step micr is not defined. Did you mean micro?",
      ],
    ],
  );
  assert.deepEqual(
    messages(lookDesign({ table: { ...TABLE, body: { weight: "heavy" } } }))
      .length,
    1,
  );
  assert.equal(
    validateTemplate(lookDesign({ table: { header: { colour: "accent" } } }))[0]
      .code,
    "template-schema",
  );
  assert.ok(
    requiredBump(lookDesign(), lookDesign({ table: TABLE })).reasons.some(
      (r) => r.bump === "patch" && r.message === "The table styling changed.",
    ),
  );
});

// ---- Additive --------------------------------------------------------------------------------

test("additive: stories and designs without looks, kickers or table styling render as before", async () => {
  const stored = JSON.parse(
    await (
      await import("node:fs/promises")
    ).readFile(
      new URL("tests/fixtures/story-render/dg429-base-digest.json", root),
      "utf8",
    ),
  );
  assert.deepEqual(
    await renderDigest(
      root,
      {},
      {
        stylesheet: (css) =>
          withoutDg549Typeface(withoutDg430Rules(withoutDg464Rules(css))),
      },
    ),
    stored,
  );
});
