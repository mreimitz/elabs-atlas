// DG-225 (binding design: "undo is the source editor's"): a story's document bar offers no
// diagram Undo/Redo; every other kind's controls stay as they were (src/shell/bar-controls.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { barControls } = (
  await runnerImport(`${root}src/shell/bar-controls.ts`, {
    server: { fs: { strict: false } },
  })
).module;

test("a story's bar has no diagram Undo/Redo, no drawing view controls (owner 2026-11-12) and no Source or Inspector toggle (owner 2026-11-19); every other kind keeps its controls", () => {
  assert.deepEqual(
    { ...barControls("story") },
    {
      diagram: true,
      export: true,
      history: false,
      canvasView: false,
      sidePanels: false,
    },
  );
  const all = {
    diagram: true,
    export: true,
    history: true,
    canvasView: true,
    sidePanels: true,
  };
  const none = {
    diagram: false,
    export: false,
    history: false,
    canvasView: false,
    sidePanels: false,
  };
  for (const kind of ["diagram", "component", "catalog-entry", null, undefined])
    assert.deepEqual({ ...barControls(kind) }, all, String(kind));
  for (const kind of ["doc", "image", "project", "product"])
    assert.deepEqual({ ...barControls(kind) }, none, kind);
});
