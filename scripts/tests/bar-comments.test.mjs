// DG-541: a whiteboard's bar draws the Comments toggle, as an Image asset's and a Markdown
// document's do: its read view has no other way to open the comment list after a reload
// (src/shell/bar-controls.ts, `barComments`).
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { barComments } = (
  await runnerImport(`${root}src/shell/bar-controls.ts`, {
    server: { fs: { strict: false } },
  })
).module;

test("DG-541: an image, a document and a whiteboard draw the bar's Comments toggle; a diagram (its own controls), a story and a chart do not", () => {
  for (const kind of ["image", "doc", "whiteboard"])
    assert.equal(barComments(kind), true, kind);
  for (const kind of ["diagram", "story", "chart", "project", null, undefined])
    assert.equal(barComments(kind), false, String(kind));
});
