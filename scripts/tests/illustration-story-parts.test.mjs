import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}src/${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const api = await load("server-surface.ts");
const { resolveStory } = await load("story/resolve-story.ts");
const { storyPartsOf } = await load("illustration/runtime/story-parts.ts");
const check = (text, sources = {}) =>
  api.checkText(text, api.ICON_NAMES, sources);
const doc = (targets) =>
  `diagram: "1"\nnodes: [{id: figure}, {id: b}]\nflows:\n  - figure -> b\nstory: ${JSON.stringify({ steps: [{ title: "S", targets }] })}\n`;
const errors = (r) => r.issues.filter((i) => i.severity === "error");

test("an element#part target resolves to the element and carries the part", () => {
  const result = check(doc(["figure#layer-3", "figure#layer-1", "b"]));
  assert.deepEqual(errors(result), []);
  const step = resolveStory(result.ast).steps[0];
  assert.deepEqual(step.nodeIds, ["figure", "b"]);
  assert.deepEqual(step.parts, { figure: ["layer-3", "layer-1"] });
  assert.equal(step.camera, "fit");
  const map = storyPartsOf(step);
  assert.deepEqual([...map.get("figure")], ["layer-3", "layer-1"]);
  assert.equal(storyPartsOf({}), null);
});

test("steps without part targets carry no parts and arrows are unaffected", () => {
  const result = check(doc(["figure -> b"]));
  assert.deepEqual(errors(result), []);
  const step = resolveStory(result.ast).steps[0];
  assert.equal("parts" in step, false);
  assert.equal(step.camera, "follow");
});

test("a part on an unknown element or a deeper dotted path is still an error", () => {
  for (const target of ["nope#layer-1", "figure#a#b", "figure#1bad"]) {
    const result = check(doc([target]));
    assert.ok(
      errors(result).some((i) => i.code === "unknown-story-target"),
      target,
    );
  }
});

test("part targets also resolve in callouts without error", () => {
  const text = `${doc(["figure"])}`.replace(
    '"targets":["figure"]',
    '"targets":["figure"],"callouts":[{"at":"figure#layer-2","text":"Here"}]',
  );
  const result = check(text);
  assert.deepEqual(errors(result), []);
});
