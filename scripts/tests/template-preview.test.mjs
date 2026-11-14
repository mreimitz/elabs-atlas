/**
 * DG-222 hardened check 7, the client side: the template asset's preview. The page model turns
 * the manifest text into the static preview page with the design catalog's artwork and the
 * catalog's icons of the template's own sets; the document page's preview side shows it for a
 * brand template only. Static markup only: no server, no browser (the hosted walk opens the page).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
      // DG-348: the release design family with the active organization pack's pieces.
      plugins: [atlasPack()],
    })
  ).module;
const model = await load("src/managed/template-preview-model.ts");

test("a manifest that does not validate is reported, not drawn", () => {
  const broken = model.templateOf("template: x\n");
  assert.equal(broken.manifest, null);
  assert.ok(broken.diagnostics.length > 0);
});

test("the preview side draws the template preview for a brand template only", async () => {
  const { TemplatePreviewContext, DocumentPreview } = await load(
    "src/managed/markdown-document-workspace.tsx",
  );
  const shown = renderToStaticMarkup(
    h(TemplatePreviewContext.Provider, { value: true }, h(DocumentPreview, {})),
  );
  assert.match(shown, /Opening the template preview/);
  const plain = renderToStaticMarkup(h(DocumentPreview, {}));
  assert.doesNotMatch(plain, /template preview/i);
  // The document page sets it from the kind. DG-327: a story design's draft page is drawn by
  // the Design area's story design editor instead, so a draft is not a template preview.
  const view = readFileSync(`${root}/src/managed/document-view.tsx`, "utf8");
  assert.match(
    view,
    /template=\{document\.kind === "story-template" && !designDraft\}/,
  );
});

test("a brand template's page asks neither the references route nor the visit (both answer 404)", async () => {
  const { asksReferences } = await load("src/managed/image-asset-page.ts");
  assert.equal(asksReferences("story-template"), false);
  assert.equal(asksReferences("doc"), true);
  // The reader-marks visit reads the page's parts, so it follows the same rule.
  const view = readFileSync(`${root}/src/managed/document-view.tsx`, "utf8");
  assert.match(
    view,
    /useReaderVisit\(\s*pageVisit\(\s*session,\s*documentId &&\s*headId &&\s*documentKind !== undefined &&\s*asksReferences\(documentKind\) &&/,
  );
});
