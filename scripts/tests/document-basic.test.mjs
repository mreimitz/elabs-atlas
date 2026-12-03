import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { JSDOM } from "jsdom";
import { parseDocumentBody } from "../../server/managed/document-references.mjs";
import { validateDocumentDesign } from "../../server/managed/document-design.mjs";
import {
  documentChosenDesign,
  documentDesignOf,
  designDiagnostic,
} from "../../server/managed/document-kinds.mjs";
const root = fileURLToPath(new URL("../../", import.meta.url));
const M = (
  await runnerImport(
    `${root}/scripts/tests/helpers/document-designs-entry.ts`,
    { root, configFile: false, logLevel: "error" },
  )
).module;
const Z = (
  await runnerImport(
    `${root}/scripts/tests/helpers/document-design-zones-entry.ts`,
    { root, configFile: false, logLevel: "error" },
  )
).module;
const manifest = {
  design: "brand-basic",
  version: "1.0.0",
  theme: "brand-new",
  family: "basic",
  contents: false,
  typography: { "body-size": 11, "body-leading": 16.5 },
  frame: {
    margin: { top: 22, right: 20, bottom: 24, left: 20 },
    "page-number-offset": 0,
  },
};

test("custom published design identity survives the front-matter and default choice", () => {
  assert.equal(
    documentChosenDesign({
      design: "brand-basic",
      kind: "product-description",
    }),
    "brand-basic",
  );
  assert.equal(documentDesignOf({}, "brand-basic"), "brand-basic");
  assert.equal(
    designDiagnostic("brand-basic", { published: ["brand-basic"] }),
    null,
  );
  assert.equal(
    designDiagnostic("brand-basic", { published: [] }).code,
    "not-in-enum",
  );
});
test("basic manifest controls family, contents, A4 margins and numbering without changing legacy families", () => {
  assert.deepEqual(validateDocumentDesign(manifest), []);
  const basic = M.resolvedDocumentDesign("brand-basic", manifest);
  assert.equal(basic.id, "basic");
  assert.equal(basic.name, "brand-basic");
  assert.equal(basic.cover, false);
  assert.equal(basic.contents, false);
  assert.equal(basic.variables["--basic-body-size"], "11pt");
  assert.equal(basic.variables["--basic-body-leading"], "16.5pt");
  assert.match(M.pageFrameCss(basic), /22mm 20mm 24mm 20mm/);
  assert.match(M.pageFrameCss(basic), /@page :first/);
  assert.equal(M.pageLabel(1, basic.frame["page-number-offset"]), "1");
  assert.equal(M.pageLabel(1), "");
  assert.equal(M.pageLabel(2), "1");
  assert.match(M.pageFrameCss(M.PLAIN_DESIGN), /20mm 18mm 20mm 18mm/);
  assert.equal(
    M.resolvedDocumentDesign("custom-white", {
      family: "whitepaper",
      contents: false,
    }).contents,
    false,
  );
  assert.ok(
    validateDocumentDesign({
      ...manifest,
      frame: { margin: { left: "1mm; color:red" } },
    }).length,
  );
  assert.ok(
    validateDocumentDesign({ ...manifest, frame: { "page-number-offset": -1 } })
      .length,
  );
});
test("every-page art and theme logo zones respect bounded physical pages and preserve exact centres", () => {
  const zones = {
    art: {
      content: { art: "page-art" },
      on: "every",
      rect: { x: 0, y: 0, w: 1, h: 1 },
      "start-page": 2,
      "end-page": 3,
    },
    logo: {
      content: { logo: "primary" },
      on: "every",
      rect: { x: 0.1, y: 0.02, w: 0.15, h: 0.05 },
    },
  };
  assert.deepEqual(validateDocumentDesign({ ...manifest, zones }), []);
  const rules = Z.zonePlacements(zones, { primary: "brand-logo" });
  assert.deepEqual(
    M.everyPagePlacements(1, rules).map((x) => x.art),
    ["design/brand-logo"],
  );
  assert.deepEqual(
    M.everyPagePlacements(2, rules).map((x) => x.art),
    ["design/page-art", "design/brand-logo"],
  );
  assert.deepEqual(
    M.everyPagePlacements(4, rules).map((x) => x.art),
    ["design/brand-logo"],
  );
  assert.equal(rules[0].x, 0.5);
  assert.equal(rules[0].y, 0.5);
  assert.ok(
    validateDocumentDesign({
      ...manifest,
      zones: { ...zones, art: { ...zones.art, "end-page": 1 } },
    }).some((x) => x.keyword === "zone-pages"),
  );
  assert.ok(
    validateDocumentDesign({
      ...manifest,
      zones: { ...zones, art: { ...zones.art, on: "cover" } },
    }).some((x) => x.keyword === "zone-pages"),
  );
});

test("the existing native columns grammar accepts an editable two-to-one body with an icon-free aside", () => {
  const parsed = parseDocumentBody(
    ':::columns{ratio="2:1"}\n:::column\nBody\n:::\n:::column\n:::aside\n### Note\nEditable words\n:::\n:::\n:::\n',
    0,
  );
  assert.deepEqual(parsed.diagnostics, []);
});

test("a closing band's inset moves its paint without overflowing Paged.js's content flow", () => {
  const doc = new JSDOM(
    `<div id="page"><div class="pagedjs_pagebox"><div class="pagedjs_area"><div class="pagedjs_page_content"><div data-slot="document-print" data-design="basic"><section data-print-bleed="band" style="background:navy">Editable closing text</section></div></div></div></div></div>`,
  ).window.document;
  const page = doc.querySelector("#page"),
    box = page.querySelector(".pagedjs_pagebox"),
    content = page.querySelector(".pagedjs_page_content"),
    band = page.querySelector("section");
  const rect = (top, bottom) => ({
    top,
    bottom,
    left: 0,
    right: 794,
    width: 794,
    height: bottom - top,
    x: 0,
    y: top,
  });
  box.getBoundingClientRect = () => rect(0, 1122);
  content.getBoundingClientRect = () => rect(164, 1026);
  band.getBoundingClientRect = () => rect(164, 304);
  M.paintPageArt(page, [], {}, 10.5);
  assert.equal(band.style.marginTop, "722px", "flow stops at content bottom");
  assert.match(
    band.style.transform,
    /translateY\(56\.314/,
    "paint extends only to the explicit physical-page inset",
  );
  assert.equal(band.dataset.atlasStuck, "bottom");
  band.style.marginTop = "";
  band.style.transform = "";
  M.paintPageArt(page, [], {});
  assert.equal(band.style.marginTop, "722px");
  assert.equal(
    band.style.transform,
    "",
    "existing families retain content-bottom anchoring",
  );
});

test("Basic closing copy accepts bounded point size and negative tracking", () => {
  const exact = {
    ...manifest,
    typography: { "closing-size": 9, "closing-tracking": -0.1 },
  };
  assert.deepEqual(validateDocumentDesign(exact), []);
  const basic = M.resolvedDocumentDesign("brand-basic", exact);
  assert.equal(basic.variables["--basic-closing-size"], "9pt");
  assert.equal(basic.variables["--basic-closing-tracking"], "-0.1pt");
  assert.match(basic.css, /font-size: var\(--basic-closing-size, 10pt\)/);
  assert.match(
    basic.css,
    /letter-spacing: var\(--basic-closing-tracking, 0pt\)/,
  );
  for (const typography of [
    { "closing-size": 0 },
    { "closing-tracking": -2.01 },
    { "closing-tracking": 2.01 },
    { "closing-tracking": "-0.1pt" },
    { "heading-tracking": -0.1 },
  ])
    assert.ok(validateDocumentDesign({ ...manifest, typography }).length > 0);
  assert.equal(
    M.resolvedDocumentDesign("brand-basic", {
      ...manifest,
      typography: { "closing-tracking": -2.01 },
    }).variables["--basic-closing-tracking"],
    undefined,
  );
});

test("Basic layouts keep company measurements in each saved design, with neutral defaults", () => {
  const first = {
    ...manifest,
    layout: {
      "descriptor-position": "above",
      "descriptor-top": -48,
      "footer-offset": -7,
      "footer-title-align": "end",
      "ordered-list-markers": "tabbed",
      "legal-code-position": "end",
      "column-aside-before": 18,
    },
    typography: { "legal-size": 7, "closing-leading": 14 },
  };
  const second = {
    ...manifest,
    layout: {
      "descriptor-position": "flow",
      "footer-offset": 2,
      "footer-title-align": "start",
      "ordered-list-markers": "native",
      "legal-code-position": "flow",
      "column-aside-before": 0,
    },
    typography: { "legal-size": 9, "closing-leading": 18 },
  };
  for (const saved of [first, second])
    assert.deepEqual(validateDocumentDesign(saved), []);
  const a = M.resolvedDocumentDesign("first-layout", first),
    b = M.resolvedDocumentDesign("second-layout", second);
  assert.equal(a.variables["--basic-descriptor-top"], "-48pt");
  assert.equal(a.variables["--basic-footer-offset"], "-7pt");
  assert.equal(a.variables["--basic-legal-code-position"], "absolute");
  assert.equal(a.variables["--basic-ordered-marker-display"], "block");
  assert.ok(
    Object.values(a.variables).every((value) => !value.includes("attr(")),
    "inherited variables must not resolve list-item attributes on the ancestor",
  );
  assert.match(a.css, /content: attr\(data-print-step\) "\."/);
  assert.match(a.css, /display: var\(--basic-ordered-marker-display, none\)/);
  assert.equal(b.variables["--basic-legal-code-position"], "static");
  assert.equal(b.variables["--basic-ordered-list-markers"], "decimal");
  assert.equal(b.variables["--basic-legal-size"], "9pt");
  assert.equal(b.variables["--basic-closing-leading"], "18pt");
  assert.equal(b.variables["--basic-footer-title-align"], "start");
  const spaced = M.resolvedDocumentDesign("spaced", {
    ...manifest,
    typography: { "paragraph-before": 4, "heading-before": 13 },
  });
  assert.equal(spaced.variables["--basic-paragraph-before"], "4pt");
  assert.equal(spaced.variables["--basic-heading-before"], "13pt");
  assert.match(spaced.css, /margin-top: var\(--basic-paragraph-before, 0pt\)/);
  assert.match(spaced.css, /margin: var\(--basic-heading-before, 10pt\)/);
  const defaults = M.documentDesign("basic");
  assert.deepEqual(defaults.frame.margin, {
    top: 20,
    right: 20,
    bottom: 20,
    left: 20,
  });
  assert.match(
    defaults.css,
    /position: var\(--basic-legal-code-position, static\)/,
  );
  assert.match(defaults.css, /translateY\(var\(--basic-footer-offset, 0pt\)\)/);
  assert.match(
    defaults.css,
    /list-style: var\(--basic-ordered-list-markers, decimal\)/,
  );
  assert.deepEqual(
    M.resolvedDocumentDesign("minimal", { family: "basic" }).variables,
    {},
  );
});

test("print controls reject arbitrary CSS, unknown properties and out-of-range measurements", () => {
  for (const layout of [
    { "footer-offset": "0; color:red" },
    { "footer-offset": 201 },
    { "aside-padding": -1 },
    { "unknown-padding": 1 },
    { "footer-title-align": "right; background:red" },
    { "legal-code-position": "fixed" },
  ]) {
    assert.ok(validateDocumentDesign({ ...manifest, layout }).length > 0);
    assert.deepEqual(
      M.resolvedDocumentDesign("invalid", { family: "basic", layout })
        .variables,
      {},
    );
  }
  assert.deepEqual(
    M.resolvedDocumentDesign("invalid", {
      family: "basic",
      typography: { "unknown-property": 10, "legal-size": Infinity },
    }).variables,
    {},
  );
});
