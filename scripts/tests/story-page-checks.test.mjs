/**
 * DG-363 validation on the story page (RS-32 D8, motion contract section 7): hidden=true in a
 * story with routes raises L-413, which the page says as a plain sentence with its fix (the eye
 * control, setSceneVisibility on every route, off); the fix writes the fixture's bytes, and the
 * scene it leaves on no route is a backup scene (L-405), never counted as a problem.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const studio = await load("src/story-studio/studio-model.ts");
const { dispatchStoryOperations } = await load(
  "src/spec/story-ops/dispatch.ts",
);

const read = (path) => readFileSync(`${root}${path}`, "utf8");
const expected = JSON.parse(
  read("tests/fixtures/stories-rework/motion/hidden-retired.expected.json"),
);
const ROUTED = read(expected.routed.source);

test("L-413 reads as a sentence that names the slide and its fix, never the code", () => {
  const model = studio.readStudio(ROUTED);
  const found = model.diagnostics.filter((d) => d.code === "L-413");
  assert.equal(found.length, 1);
  assert.equal(found[0].sceneId, expected.routed.diagnostics[0].slide);
  const sentence = studio.plainDiagnostic(model, found[0]);
  assert.doesNotMatch(sentence, /\bL-\d{3}\b/);
  assert.doesNotMatch(sentence, /s-security/, "no id, the slide's title");
  assert.match(sentence, /eye control/);
  assert.match(sentence, /every route/);
  assert.notEqual(
    sentence,
    "The story has a problem in its source.",
    "L-413 has its own sentence",
  );
});

test("the page's fix for L-413 is the fixture's operation and writes its bytes", async () => {
  const model = studio.readStudio(ROUTED);
  const diagnostic = model.diagnostics.find((d) => d.code === "L-413");
  const fix = studio.diagnosticFix(diagnostic);
  assert.ok(fix);
  assert.deepEqual(fix.operations, expected.routed.fix);
  const result = dispatchStoryOperations(ROUTED, fix.operations);
  assert.equal(result.ok, true);
  assert.equal(result.text, read(expected.routed.fixedSource));
  // Fixed: no L-413; the slide is a backup scene (L-405), which is not a problem on the page.
  // The page's model loads here only, so the other tests in this file run against a tree
  // without it.
  const { NOT_A_PROBLEM } = await load(
    "src/story-player/explore/storyline-model.ts",
  );
  const after = studio.readStudio(result.text);
  assert.ok(!after.diagnostics.some((d) => d.code === "L-413"));
  const left = after.diagnostics.filter((d) => !NOT_A_PROBLEM.has(d.code));
  assert.ok(after.diagnostics.some((d) => d.code === "L-405"));
  assert.deepEqual(
    left.map((d) => d.code),
    [],
    "a backup scene is listed, not counted",
  );
});

test("other diagnostics offer no in-place fix", () => {
  assert.equal(
    studio.diagnosticFix({ code: "L-405", sceneId: "s-x", severity: "warn" }),
    null,
  );
  assert.equal(studio.diagnosticFix({ code: "L-413", severity: "warn" }), null);
});
