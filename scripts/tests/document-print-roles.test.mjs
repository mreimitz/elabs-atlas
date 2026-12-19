// DG-571: the Basic family's print roles (descriptor and contents-row weight and colour, a light
// aside drawn as a border, a fixed cover line, the cover title's top and width). Each role adds
// only its own CSS and variables; a design that sets none prints exactly as before (W2).
import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  parseDocumentDesign,
  validateDocumentDesign,
} from "../../server/managed/document-design.mjs";
import {
  DOCUMENT_PRINT_COLOUR_ROLES,
  documentPrintVariables,
} from "../../server/managed/document-print-metrics.mjs";
import { SHIPPED_DOCUMENT_DESIGNS } from "../../src/themes/corporate/document-designs.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const M = (
  await runnerImport(`${root}scripts/tests/helpers/document-designs-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
const fixture = async (name) =>
  parseDocumentDesign(
    await readFile(
      new URL(
        `../../tests/fixtures/design/${name}.document-design.yaml`,
        import.meta.url,
      ),
      "utf8",
    ),
  ).manifest;

const BASE = {
  design: "example-roles",
  version: "1.0.0",
  theme: "base",
  family: "basic",
};
const ROLES = {
  ...BASE,
  "cover-line": 'Draft "A" \\ for review',
  layout: {
    "descriptor-weight": "semibold",
    "descriptor-colour": "accent",
    "contents-row-weight": "medium",
    "contents-row-colour": "muted",
    "light-aside": "border",
    "light-aside-stroke": "rule",
    "cover-title-top": 180,
    "cover-title-width": 320,
  },
};

/** The page frame CSS and custom properties the paged view and its PDF are laid out with. */
const printInput = (manifest, name = manifest?.design) => {
  const design = M.resolvedDocumentDesign(name, manifest);
  return { css: M.pageFrameCss(design), variables: M.designVariables(design) };
};
const digest = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);
/**
 * DG-549 part 2: the Basic family's font declarations before DG-549. A theme with its own font
 * files draws through `--atlas-typeface-<role>` on the content root, so each Basic declaration
 * `font-family: var(--atlas-brand-fonts-<role>);` became
 * `font-family: var(--atlas-typeface-<role>, var(--atlas-brand-fonts-<role>)), var(--atlas-brand-fonts-<role>);`.
 * Without the property (every theme without font files) both compute to the brand font, as before.
 * Set back, the page frame CSS must be byte for byte what it was.
 */
const withoutDg549Typeface = (css) =>
  css.replace(
    /font-family:\s+var\(--atlas-typeface-([a-z]+), (var\(--atlas-brand-fonts-\1\))\),\s+\2;/g,
    "font-family: $2;",
  );
/**
 * DG-598: the one rule the closing band adds to the shared frame (`print.css`): only a band marked
 * `data-atlas-closing` matches it, so it changes no existing design's page until a document has a
 * closing band with closing art. Taken out (it must be there exactly once), the page frame CSS
 * must be byte for byte what it was.
 */
const DG598_CLOSING_CLIP =
  /\n\/\* DG-598: the closing band \(`page-art\.ts` `insertClosingArt`\) clips its art to itself, wherever\n \* it lands on the page: cut at its top and bottom, its side bleed \(the 18mm box-shadow\) kept\. \*\/\n\[data-print-bleed="band"\]\[data-atlas-closing\] \{\n {2}clip-path: inset\(0 -18mm\);\n\}\n/g;
const withoutDg598ClosingClip = (css) => {
  assert.equal(css.match(DG598_CLOSING_CLIP)?.length, 1, "DG-598 clip rule");
  return css.replace(DG598_CLOSING_CLIP, "");
};
/** The page frame CSS as it was before DG-549 and DG-598. */
const frameBefore = (css) => withoutDg598ClosingClip(withoutDg549Typeface(css));

test("print roles: a design with every role validates and emits bounded variables", () => {
  assert.deepEqual(validateDocumentDesign(ROLES), []);
  const variables = documentPrintVariables(ROLES);
  assert.equal(variables["--basic-descriptor-weight"], "600");
  assert.equal(
    variables["--basic-descriptor-colour"],
    "var(--atlas-brand-brand-accent)",
  );
  assert.equal(variables["--basic-contents-row-weight"], "500");
  assert.equal(
    variables["--basic-contents-row-colour"],
    "var(--atlas-brand-brand-muted)",
  );
  assert.equal(
    variables["--basic-light-aside-stroke"],
    "var(--atlas-brand-brand-rule)",
  );
  assert.equal(variables["--basic-cover-title-top"], "180pt");
  assert.equal(variables["--basic-cover-title-width"], "320pt");
  assert.equal(
    variables["--basic-cover-line"],
    '"Draft \\"A\\" \\\\ for review"',
  );
  for (const value of Object.values(DOCUMENT_PRINT_COLOUR_ROLES))
    assert.match(value, /^var\(--atlas-brand-(?:brand|document)-[a-z0-9-]+\)$/);
});

test("print roles: unknown choices, CSS text, bad lines and out-of-range measures are refused and emit nothing", () => {
  const refused = [
    { layout: { "descriptor-weight": "900" } },
    { layout: { "descriptor-colour": "red" } },
    { layout: { "contents-row-colour": "var(--x)" } },
    { layout: { "contents-row-weight": "bold;color:red" } },
    { layout: { "light-aside": "dashed" } },
    { layout: { "light-aside-stroke": "#ff0000" } },
    { layout: { "cover-title-top": -1 } },
    { layout: { "cover-title-top": 601 } },
    { layout: { "cover-title-width": 35 } },
    { layout: { "cover-title-width": "320pt" } },
    { "cover-line": "" },
    { "cover-line": "two\nlines" },
    { "cover-line": "tab\tstop" },
    { "cover-line": "x".repeat(161) },
    { "cover-line": 42 },
  ];
  for (const change of refused) {
    const manifest = { ...BASE, ...change };
    assert.ok(
      validateDocumentDesign(manifest).length,
      `refused: ${JSON.stringify(change)}`,
    );
    assert.deepEqual(
      documentPrintVariables(manifest),
      {},
      `no variables: ${JSON.stringify(change)}`,
    );
    assert.equal(
      M.resolvedDocumentDesign(BASE.design, manifest).css,
      M.DOCUMENT_DESIGNS.basic.css,
      `no CSS: ${JSON.stringify(change)}`,
    );
  }
  assert.deepEqual(
    validateDocumentDesign({ ...BASE, "cover-line": "x".repeat(160) }),
    [],
  );
});

test("print roles: each role adds only its own rule to the Basic family's CSS", () => {
  const family = M.DOCUMENT_DESIGNS.basic.css;
  const roleCss = (change) =>
    M.resolvedDocumentDesign(BASE.design, { ...BASE, ...change }).css.slice(
      family.length,
    );
  const cases = [
    [
      { layout: { "descriptor-weight": "bold" } },
      /descriptor"\] \{\n {2}font-weight: var\(--basic-descriptor-weight\)/,
    ],
    [
      { layout: { "descriptor-colour": "ink" } },
      /descriptor"\] \{\n {2}color: var\(--basic-descriptor-colour\)/,
    ],
    [
      { layout: { "contents-row-weight": "bold" } },
      /\[data-native-contents\] \[data-print-page-of\] \{\n {2}font-weight/,
    ],
    [
      { layout: { "contents-row-colour": "ink" } },
      /\[data-native-contents\] \[data-print-page-of\] \{\n {2}color/,
    ],
    [
      { layout: { "light-aside": "border" } },
      /\[data-tone="light"\] \{\n {2}background: transparent;\n {2}border: 1pt solid var\(--basic-light-aside-stroke, var\(--atlas-sidebar-title\)\)/,
    ],
    [
      { layout: { "cover-title-top": 120 } },
      /\.pagedjs_first_page .* > h3:first-child \{\n {2}margin-top: calc\(var\(--basic-cover-title-top\) - var\(--basic-opening-space, 0pt\)\)/,
    ],
    [
      { layout: { "cover-title-width": 300 } },
      /max-width: var\(--basic-cover-title-width\)/,
    ],
    [
      { "cover-line": "Neutral line" },
      /@page :first \{\n {2}@bottom-left \{\n {4}content: var\(--basic-cover-line\)/,
    ],
  ];
  for (const [change, rule] of cases) {
    const css = roleCss(change);
    assert.match(css, /^\n/, JSON.stringify(change));
    assert.match(css, rule, JSON.stringify(change));
    for (const [other, otherRule] of cases)
      if (other !== change)
        assert.doesNotMatch(css, otherRule, `${JSON.stringify(change)} alone`);
  }
  // `light-aside: fill` is today's look: it adds no rule.
  assert.equal(roleCss({ layout: { "light-aside": "fill" } }), "");
  // Every role scoped to the Basic print root or its first page.
  for (const block of roleCss(ROLES)
    .trim()
    .split(/\n(?=\S)/))
    assert.match(
      block,
      /^(?:\[data-slot="document-print"\]\[data-design="basic"\]|\.pagedjs_first_page |\.pagedjs_page\.pagedjs_first_page\[data-atlas-design="basic"\] |@page :first \{| {2}|\})/,
      block,
    );
  // Paged.js rewrites `:first-of-type` (and its kin) against the unpaged source, where a
  // `.pagedjs_*` page class matches nothing, so such a rule would never apply in Pages or the PDF.
  assert.doesNotMatch(roleCss(ROLES), /:(?:first|last|nth)-of-type/);
  // Only the Basic family reads the roles.
  for (const family of ["plain", "whitepaper"])
    assert.equal(
      M.resolvedDocumentDesign(BASE.design, { ...ROLES, family }).css,
      M.DOCUMENT_DESIGNS[family].css,
    );
});

test("print roles W3: a long cover title wraps inside its width and stops after three lines", () => {
  const css = M.resolvedDocumentDesign(BASE.design, ROLES).css;
  const rule = css.slice(
    css.lastIndexOf("max-width: var(--basic-cover-title-width)"),
  );
  for (const declaration of [
    "max-width: var(--basic-cover-title-width);",
    "-webkit-line-clamp: 3;",
    "line-clamp: 3;",
    "overflow: hidden;",
  ])
    assert.ok(rule.includes(declaration), declaration);
  assert.doesNotMatch(rule.split("}")[0], /white-space: nowrap/);
});

test("print roles W2: existing designs give byte-identical page frame CSS and variables", async () => {
  const designs = {
    "fixture:native-print": await fixture("native-print"),
    "fixture:whitepaper": await fixture("whitepaper"),
    "legacy:basic": { ...BASE, typography: { "body-size": 11 } },
    ...Object.fromEntries(
      SHIPPED_DOCUMENT_DESIGNS.map((design) => [
        `shipped:${design.design}`,
        design,
      ]),
    ),
  };
  const digests = {};
  for (const [key, manifest] of Object.entries(designs)) {
    const input = printInput(manifest);
    digests[key] = digest({ ...input, css: frameBefore(input.css) });
    assert.equal(
      M.resolvedDocumentDesign(manifest.design, manifest).css,
      M.documentDesign(manifest.family).css,
      key,
    );
    assert.ok(
      !Object.keys(input.variables).some((name) =>
        /^--basic-(?:descriptor-weight|descriptor-colour|contents-row-weight|contents-row-colour|light-aside|light-aside-stroke|cover-title-top|cover-title-width|cover-line)$/.test(
          name,
        ),
      ),
      key,
    );
  }
  for (const id of ["basic", "plain", "whitepaper"]) {
    const input = printInput(null, id);
    digests[`family:${id}`] = digest({
      ...input,
      css: frameBefore(input.css),
    });
  }
  // The Basic family's four font declarations are the only ones set back.
  const basic = printInput(null, "basic").css;
  assert.equal(
    basic.match(/var\(--atlas-typeface-[a-z]+,/g)?.length,
    4,
    "the Basic family names the typeface property in four declarations",
  );
  assert.doesNotMatch(withoutDg549Typeface(basic), /--atlas-typeface-/);
  // Measured on the commit before DG-571 (3c6c937cc) with this same test: the page frame CSS and
  // variables of every existing design, unchanged.
  assert.deepEqual(digests, EXISTING_DIGESTS);
});

const EXISTING_DIGESTS = {
  "family:basic": "d2bba945d626314b",
  "family:plain": "72bed71a29759f3c",
  "family:whitepaper": "72cfca72cbeb6ece",
  "fixture:native-print": "048b18cf7919c170",
  "fixture:whitepaper": "72cfca72cbeb6ece",
  "legacy:basic": "30e2dc03a8629b27",
  "shipped:plain": "72bed71a29759f3c",
  "shipped:whitepaper": "72cfca72cbeb6ece",
};
