/**
 * DG-326: History's comparison of a design draft. A design's file has no picture of its own, so
 * a version reads as its exact text and the comparison opens on Text, never drawn as a diagram.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { RevisionPreview } = await load("src/managed/revision-preview.tsx");
const { opensOnText } = await load("src/history/compare/compare-model.ts");

const YAML = "schema: design\nversion: 1.1.0\n";
const preview = (kind, extra = {}) =>
  renderToStaticMarkup(
    createElement(RevisionPreview, {
      documentId: "33333333-3333-4333-8333-333333333333",
      kind,
      name: "After",
      revision: {
        id: "22222222-2222-4222-8222-222222222222",
        yaml: YAML,
        diagnostics: [],
        createdAt: "2026-11-09T10:00:00.000Z",
      },
      ...extra,
    }),
  );

for (const kind of ["theme", "story-template", "document-design"]) {
  test(`a ${kind}'s version reads as its text, never as a diagram`, () => {
    for (const html of [preview(kind), preview(kind, { bare: true })]) {
      assert.match(html, new RegExp(`data-preview="${kind}"`));
      assert.match(html, /version: 1\.1\.0/);
    }
    assert.match(preview(kind), /After: the design file/);
    assert.equal(opensOnText(kind), true);
  });
}

test("a diagram still opens on its picture", () => {
  assert.equal(opensOnText("diagram"), false);
  assert.doesNotMatch(preview("diagram"), /version: 1\.1\.0/);
});
