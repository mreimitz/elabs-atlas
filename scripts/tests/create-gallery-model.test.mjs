/**
 * DG-580: what the Create window's gallery shows for each type, and the one search over all five
 * (src/home/create/gallery-model.ts).
 */
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { readPasted } from "../../src/chart/chart-create-model.mjs";
import { chartForm } from "../../src/spec/chart-schema.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;

const TYPES = ["diagram", "document", "story", "whiteboard", "chart", "table"];
const start = (id, label, more = {}) => ({
  id,
  label,
  description: "",
  origin: "starter",
  path: `${id}.yaml`,
  text: "diagram: x",
  builtIn: false,
  unreadable: false,
  ...more,
});

let galleryGroups, searchGallery, OFFERED_CHART_FORMS, data;

before(async () => {
  ({ galleryGroups, searchGallery } = await load(
    "src/home/create/gallery-model.ts",
  ));
  ({ OFFERED_CHART_FORMS } = await load("src/home/create/chart-forms.ts"));
  data = {
    types: TYPES,
    starts: {
      architecture: [
        start("blank", "Blank"),
        start("web-application", "Web application"),
        start("broken", "Web of broken files", { unreadable: true }),
      ],
      erd: [
        start("blank", "Blank"),
        start("t-7", "Order to cash", { origin: "template" }),
      ],
    },
    whiteboardTemplates: [],
    chartTemplates: [],
    tableTemplates: [],
    profile: null,
    storyRefusal: () => null,
  };
});

const keys = (groups) => groups.flatMap((g) => g.tiles.map((t) => t.key));
const tiles = (groups) => groups.flatMap((g) => g.tiles);

test("diagram: one group of the seven kinds, each with its line", () => {
  const groups = galleryGroups("diagram", data);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].label, null);
  assert.equal(groups[0].tiles.length, 7);
  assert.equal(groups[0].tiles[0].key, "diagram:architecture");
  assert.ok(groups[0].tiles.every((tile) => tile.line));
});

test("document: the blank document comes first, every kind has a line", () => {
  const found = tiles(galleryGroups("document", data));
  assert.equal(found[0].key, "document:blank");
  assert.ok(found.some((tile) => tile.key === "document:solution-design"));
  assert.equal(new Set(found.map((tile) => tile.key)).size, found.length);
  assert.ok(found.every((tile) => tile.line));
});

test("story: a starter the design cannot draw stays, with the reason as its line", () => {
  const refusing = {
    ...data,
    storyRefusal: (id) => (id === "demo-story" ? "Needs a demo slide." : null),
  };
  const found = tiles(galleryGroups("story", refusing));
  assert.equal(found.length, 3);
  const demo = found.find((tile) => tile.id === "demo-story");
  assert.equal(demo.refusal, "Needs a demo slide.");
  assert.equal(demo.line, "Needs a demo slide.");
  assert.equal(found[0].refusal, null);
});

test("whiteboard: the built-in boards, then the Public templates under their heading", () => {
  assert.deepEqual(keys(galleryGroups("whiteboard", data)), [
    "whiteboard:blank",
    "whiteboard:architecture-review",
    "whiteboard:decision-board",
  ]);
  const template = { id: "w1", title: "Retro", text: "whiteboard: x" };
  const groups = galleryGroups("whiteboard", {
    ...data,
    whiteboardTemplates: [template],
  });
  assert.equal(groups.at(-1).label, "Templates");
  assert.equal(groups.at(-1).tiles[0].key, "whiteboard:template:w1");
  assert.equal(groups.at(-1).tiles[0].template, template);
});

test("chart: exactly the offered forms, under their questions, then the house templates", () => {
  const groups = galleryGroups("chart", data);
  assert.deepEqual(
    new Set(keys(groups)),
    new Set(OFFERED_CHART_FORMS.map((form) => `chart:${form.id}`)),
  );
  assert.equal(groups[0].label, "How did it change?");
  assert.ok(groups.every((group) => group.tiles.length > 0));
  const template = { id: "c1", title: "House bars", text: "chart: x" };
  const withTemplate = galleryGroups("chart", {
    ...data,
    chartTemplates: [template],
  });
  assert.equal(withTemplate.at(-1).label, "Templates");
  assert.deepEqual(keys([withTemplate.at(-1)]), ["chart:template:c1"]);
});

test("chart: added data puts the forms that fit first, and keeps the rest", () => {
  const { profile } = readPasted("Region,2024\nNorth,120\nSouth,90");
  const groups = galleryGroups("chart", { ...data, profile });
  assert.equal(groups[0].label, "Fits your data");
  assert.ok(keys([groups[0]]).includes("chart:bars"));
  assert.ok(!keys([groups[0]]).includes("chart:line"));
  assert.ok(keys(groups.slice(1)).includes("chart:line"));
});

test("chart: a form with two questions is one choice in two groups, and once in search", () => {
  const twice = OFFERED_CHART_FORMS.find((form) => form.questions.length > 1);
  assert.ok(twice, "an offered form has two questions");
  const key = `chart:${twice.id}`;
  assert.equal(
    keys(galleryGroups("chart", data)).filter((k) => k === key).length,
    twice.questions.length,
  );
  assert.equal(
    keys(searchGallery(twice.label, data)).filter((k) => k === key).length,
    1,
  );
});

test("search finds a chart by its name, by another common name and by its question", () => {
  assert.equal(
    searchGallery("waterfall", data)[0].tiles[0].key,
    "chart:waterfall",
  );
  assert.equal(
    searchGallery("  Bridge ", data)[0].tiles[0].key,
    "chart:waterfall",
  );
  const asked = keys(searchGallery("how did it change", data));
  assert.ok(asked.includes("chart:line"));
  assert.ok(chartForm("line").questions.includes("change"));
});

test("search ranks an exact name, then starts-with, then contains, then a line", () => {
  const starts = {
    erd: [
      start("a", "The order book"),
      start("b", "Order to cash"),
      start("c", "Order"),
    ],
  };
  const found = searchGallery("order", { ...data, starts });
  const diagram = found.find((group) => group.id === "diagram");
  assert.deepEqual(
    diagram.tiles.slice(0, 3).map((tile) => tile.label),
    ["Order", "Order to cash", "The order book"],
  );
  // "Steps and decisions" is the process kind's line; "Decision board" starts with the word.
  const decision = searchGallery("decision", data);
  assert.equal(decision[0].id, "whiteboard");
  assert.equal(decision[0].label, "Whiteboard");
  assert.ok(keys(decision).includes("diagram:process"));
});

test("a hit on a diagram start chooses its kind and that start", () => {
  const hit = searchGallery("order to cash", data)[0].tiles[0];
  assert.equal(hit.key, "diagram:erd/t-7");
  assert.equal(hit.id, "erd");
  assert.equal(hit.startId, "t-7");
  assert.equal(hit.line, "Data model");
  // Neither a blank start nor one that cannot be read is a hit.
  assert.ok(!keys(searchGallery("blank", data)).includes("diagram:erd/blank"));
  assert.ok(
    !keys(searchGallery("web", data)).includes("diagram:architecture/broken"),
  );
});

test("a template of a house is found by its title", () => {
  const found = searchGallery("house", {
    ...data,
    chartTemplates: [{ id: "c1", title: "House bars", text: "chart: x" }],
  });
  assert.equal(found[0].tiles[0].key, "chart:template:c1");
});

test("nothing found is an empty list, and so is an empty query", () => {
  assert.deepEqual(searchGallery("zzzz", data), []);
  assert.deepEqual(searchGallery("   ", data), []);
});

test("a type the target does not offer is in neither the gallery nor search", () => {
  const without = { ...data, types: ["diagram", "document"] };
  assert.deepEqual(galleryGroups("chart", without), []);
  assert.deepEqual(searchGallery("waterfall", without), []);
});

test("table: a blank one or a sheet drawn wide, then one table, then several, then house templates", () => {
  const template = { id: "t1", title: "Stock list", text: "table: 1" };
  const groups = galleryGroups("table", {
    ...data,
    tableTemplates: [template],
  });
  assert.deepEqual(keys(groups), [
    "table:blank",
    "table:sheet",
    "table:tasks",
    "table:risks",
    "table:decisions",
    "table:orders",
    "table:plan",
    "table:landscape",
    "table:template:t1",
  ]);
  assert.deepEqual(
    groups.map(({ wide }) => wide === true),
    [true, false, false, false],
  );
  assert.ok(tiles(groups.slice(0, 3)).every((tile) => tile.line));
});
