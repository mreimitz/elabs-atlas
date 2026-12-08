/**
 * DG-228 D2: the hosted target offers the Story type of the Create window. What a story starts
 * from and the text it writes are tested in create-draft-model.test.mjs and create-window.test.mjs.
 * The cases that read the organization pack's story design and starters are its pack check
 * (pack/<id>/checks/story-create-start.test.mjs).
 * Run: node --test scripts/tests/story-create-start.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
};
globalThis.window = {
  location: { hash: "#home", pathname: "/", replace() {} },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({ matches: false }),
};
const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/story-create-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

test("the hosted target offers the Story step, and the story kind is creatable", () => {
  assert.equal(ui.assetKind("story").creatable, true);
  assert.equal(ui.assetKind("story-template").creatable, false);
  assert.equal(typeof ui.managedCreateTarget.stories?.create, "function");
  assert.equal(typeof ui.managedCreateTarget.stories?.load, "function");
});
