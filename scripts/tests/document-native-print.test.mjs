import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { JSDOM } from "jsdom";
import {
  parseDocumentDesign,
  validateDocumentDesign,
} from "../../server/managed/document-design.mjs";
import {
  DOCUMENT_TYPOGRAPHY_METRICS,
  documentPrintVariables,
} from "../../server/managed/document-print-metrics.mjs";
import { parseDocumentBody } from "../../server/managed/document-references.mjs";
import { validateDocumentPrint } from "../../test-kit/index.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const M = (
  await runnerImport(`${root}scripts/tests/helpers/document-designs-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
const designText = await readFile(
  new URL(
    "../../tests/fixtures/design/native-print.document-design.yaml",
    import.meta.url,
  ),
  "utf8",
);
const documentText = await readFile(
  new URL("../../tests/fixtures/design/native-print.md", import.meta.url),
  "utf8",
);
const { manifest } = parseDocumentDesign(designText);

test("native print contract: independent metrics and sidebar roles validate through the public kit", async () => {
  const result = await validateDocumentPrint({ designText, documentText });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.design.manifest.typography["list-size"], 10);
  assert.equal(result.design.variables["--basic-lead-large-size"], "17pt");
  assert.deepEqual(result.document.diagnostics, []);
});

test("native print contract: numeric bounds, named choices and colour validation refuse unsafe controls", () => {
  assert.ok(manifest);
  for (const name of Object.keys(manifest.typography)) {
    const bounds = DOCUMENT_TYPOGRAPHY_METRICS[name];
    for (const value of [
      "12pt",
      Infinity,
      bounds.minimum - 0.01,
      bounds.maximum + 0.01,
    ]) {
      assert.ok(
        validateDocumentDesign({ ...manifest, typography: { [name]: value } })
          .length,
        `${name}: ${value}`,
      );
      assert.deepEqual(
        documentPrintVariables({ typography: { [name]: value } }),
        {},
        `${name}: no CSS emitted`,
      );
    }
  }
  for (const layout of [
    { "descriptor-align": "left; color:red" },
    { "contents-leaders": "dashes" },
    { "unordered-list-markers": "url(https://example.com)" },
  ])
    assert.ok(validateDocumentDesign({ ...manifest, layout }).length);
  assert.ok(
    validateDocumentDesign({
      ...manifest,
      overrides: { document: { "sidebar-light-paper": "red;display:none" } },
    }).length,
  );
  assert.ok(
    validateDocumentDesign({
      ...manifest,
      typography: { "unrecognised-size": 12 },
    }).length,
  );
});

test("native print grammar: contents is a top-level leaf and aside tone is bounded", () => {
  for (const text of [
    ':::aside{tone="sepia"}\nWords\n:::',
    '::contents{depth="0"}',
    '::contents{depth="7"}',
    '::contents{style="color:red"}',
    ":::contents\nWords\n:::",
    ":::lead\n::contents\n:::",
  ])
    assert.ok(
      parseDocumentBody(text).diagnostics.some((d) => d.severity === "error"),
      text,
    );
  for (const tone of ["light", "dark"])
    assert.deepEqual(
      parseDocumentBody(`:::aside{tone="${tone}"}\nWords\n:::`).diagnostics,
      [],
    );
});

test("native print compatibility: omitted controls emit no new variables or contents treatment", () => {
  assert.deepEqual(documentPrintVariables(null), {});
  const legacy = {
    design: "example-basic",
    version: "1.0.0",
    theme: "base",
    family: "basic",
    typography: { "body-size": 11 },
  };
  assert.deepEqual(validateDocumentDesign(legacy), []);
  const resolved = M.resolvedDocumentDesign(legacy.design, legacy);
  assert.deepEqual(resolved.variables, { "--basic-body-size": "11pt" });
  assert.equal(resolved.nativeContents, false);
  for (const family of [M.PLAIN_DESIGN, M.WHITEPAPER_DESIGN]) {
    assert.deepEqual(
      M.resolvedDocumentDesign(family.id, null).variables,
      family.variables,
    );
    assert.equal(
      M.resolvedDocumentDesign(family.id, null).contents,
      family.contents,
    );
  }
});

test("native contents: chapter order, duplicate labels, existing IDs and post-layout page numbers remain native", () => {
  const { document } = new JSDOM(`<article>
    <h3 id="cover">Cover</h3>
    <div data-slot="atlas-contents" data-contents-key="marker" data-contents-depth="1"><h2>Contents</h2></div>
    <h4 data-document-heading="one">Repeated title</h4><h5 id="sub">Detail</h5>
    <aside data-slot="atlas-aside"><h4 id="side">Side note</h4></aside>
    <h4 id="two">Repeated title</h4>
    <figure><h4>Figure title</h4></figure>
    <h4 id="three">Final chapter</h4>
  </article>`).window;
  const body = document.querySelector("article");
  const before = [...body.querySelectorAll("[id]")].map((node) => node.id);
  const headings = M.printHeadings(body);
  const found = M.authoredContentsOf(body, headings);
  assert.deepEqual(
    found.marker.map((entry) => entry.id),
    ["one", "two", "three"],
  );
  assert.deepEqual(
    found.marker.map((entry) => entry.text),
    ["Repeated title", "Repeated title", "Final chapter"],
  );
  assert.deepEqual(
    [...body.querySelectorAll("[id]")].map((node) => node.id),
    before,
  );
  body.querySelector("[data-contents-depth]").dataset.contentsDepth = "2";
  assert.deepEqual(
    M.authoredContentsOf(body, headings).marker.map((entry) => entry.id),
    ["one", "sub", "two", "three"],
  );
});

test("native contents IDs: authored names survive generated-name collisions", () => {
  const { document } = new JSDOM(
    '<article><h4>No authored ID</h4><h4 data-document-heading="print-h-1">Authored chapter</h4><h4 data-document-heading="chapter">Later chapter</h4></article>',
  ).window;
  assert.deepEqual(
    M.printHeadings(document.querySelector("article")).map((h) => h.id),
    ["print-h-2", "print-h-1", "chapter"],
  );
});

test("native default sidebars keep body and title text at AA contrast in both schemes", async () => {
  const { CORPORATE_THEME } =
    await import("../../src/themes/corporate/corporate-theme.mjs");
  const { SHIPPED_BASE, designLayer, mergeThemeLayers } =
    await import("../../src/spec/theme-resolution.mjs");
  const { measureContrast, CONTRAST_PAIRS } =
    await import("../../src/spec/colour-contrast.mjs");
  const theme = mergeThemeLayers(
    [
      {
        origin: "theme:corporate",
        layer: designLayer("theme", CORPORATE_THEME),
      },
    ],
    SHIPPED_BASE,
    { name: "corporate" },
  );
  for (const scheme of ["light", "dark"])
    for (const tone of ["light", "dark"])
      for (const part of ["ink", "title"]) {
        const ink = `document.sidebar-${tone}-${part}`,
          paper = `document.sidebar-${tone}-paper`;
        const ratio = measureContrast(
          theme[scheme].roles[ink],
          theme[scheme].roles[paper],
        );
        assert.ok(
          typeof ratio === "number" && ratio >= 4.5,
          `${scheme} ${ink}: ${ratio}`,
        );
        assert.ok(
          CONTRAST_PAIRS.some((pair) => pair.role === ink && pair.on === paper),
          `${ink}: included in shared contrast reporting`,
        );
      }
});
