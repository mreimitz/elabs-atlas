/**
 * DG-228 D2: the Story step of the Create dialog. The three narrative starters are offered, each
 * start validates as a story (DG-287) with its scenes, the walkthrough names one detour route,
 * the placeholders are listed as information (the story's own apart from the slides'), and Create
 * sends the preview's exact text to the story create. Scripted data, static markup, no server.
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

const designData = (storyDesigns, documentDesigns = []) => ({
  storyDesigns,
  documentDesigns,
  themes: [{ name: "corporate", label: "Corporate" }],
});
const listedDesign = (name, label, isDefault = false) => ({
  name,
  label,
  isDefault,
  theme: "corporate",
  model: { layouts: [] },
});

test("the design cards read default first, then by label, whatever order they were listed in", () => {
  const listed = [
    listedDesign("summit", "Summit"),
    listedDesign("zebra", "Zebra", true),
    listedDesign("anchor", "Anchor"),
  ];
  assert.deepEqual(
    ui.designCards(designData(listed), "story").map((card) => card.name),
    ["zebra", "anchor", "summit"],
  );
  assert.deepEqual(
    ui.designCards(designData([], listed), "document").map((card) => card.name),
    ["zebra", "anchor", "summit"],
  );
});

test("a document design with no PDF look stays listed and says it prints Plain; a story design never does", () => {
  const cards = ui.designCards(
    designData(
      [listedDesign("corporate", "Corporate")],
      [
        listedDesign("plain", "Plain", true),
        listedDesign("whitepaper", "Whitepaper"),
        listedDesign("northwind", "Northwind report"),
      ],
    ),
    "document",
  );
  assert.deepEqual(
    cards.map((card) => [card.name, card.printNote]),
    [
      ["plain", null],
      ["northwind", "PDF prints Plain for now."],
      ["whitepaper", null],
    ],
  );
  assert.equal(
    ui.designCards(
      designData([listedDesign("northwind", "Northwind report")]),
      "story",
    )[0].printNote,
    null,
  );
});
