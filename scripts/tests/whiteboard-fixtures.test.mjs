// DG-532 S1: regenerate both whiteboard fixtures from their seeds and compare to the checked-in
// bytes, so a silent generator change fails. To write a new version after a deliberate change,
// add a `-v3` file (keep `-v2` until no test reads it); never overwrite `-v2` to make this pass.
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { loadWhiteboard } from "../../src/spec/whiteboard-source.mjs";
import { WB_SMALL } from "../../src/whiteboard-study/sample-board.ts";
import {
  assertBoard,
  assertFinalShape,
  boardObject,
  boardYaml,
  fixtureFile,
  SEEDS,
  whiteboardYaml,
} from "./fixtures/whiteboard-boards.mjs";

const dir = fileURLToPath(
  new URL("../../tests/fixtures/whiteboards/", import.meta.url),
);
const count = (b, type) => b.objects.filter((o) => o.type === type).length;

test("S1: representative-v2 regenerates to the checked-in bytes", async () => {
  const onDisk = await readFile(dir + fixtureFile("representative"), "utf8");
  assert.equal(fixtureFile("representative"), "representative-v2.yaml");
  assert.equal(boardYaml("representative"), onDisk);
  assert.deepEqual(parse(onDisk), boardObject("representative"));
  assert.equal(
    boardYaml("representative"),
    boardYaml("representative"),
    "deterministic",
  );
  assertBoard(parse(onDisk));
  assertFinalShape(parse(onDisk));
});

test("S1: stress-v2 regenerates to the checked-in bytes", async () => {
  const onDisk = await readFile(dir + fixtureFile("stress"), "utf8");
  assert.equal(fixtureFile("stress"), "stress-v2.yaml");
  assert.equal(boardYaml("stress"), onDisk);
  assert.deepEqual(parse(onDisk), boardObject("stress"));
  assert.equal(boardYaml("stress"), boardYaml("stress"), "deterministic");
  assertBoard(parse(onDisk));
  assertFinalShape(parse(onDisk));
});

/** The DG-533 parser's diagnostics for `text`, as `path: message` lines (empty when it loads). */
const problems = (text) =>
  loadWhiteboard(text).diagnostics.map((d) => `${d.path}: ${d.message}`);

test("S1: each checked-in fixture loads with the DG-533 parser without errors", async () => {
  for (const name of ["representative", "stress"]) {
    const onDisk = await readFile(dir + fixtureFile(name), "utf8");
    assert.deepEqual(problems(onDisk), [], fixtureFile(name));
    assert.equal(
      loadWhiteboard(onDisk).board?.objects.length,
      parse(onDisk).objects.length,
    );
  }
});

test("each generated board and the study's wb-small load with the DG-533 parser", () => {
  for (const name of ["representative", "stress", "wb-small"])
    assert.deepEqual(problems(boardYaml(name)), [], name);
  assert.deepEqual(problems(whiteboardYaml(WB_SMALL)), [], "study wb-small");
  // The check is not vacuous: derived content on a placement (invariant 6) is refused.
  const derived = structuredClone(boardObject("representative"));
  derived.objects.find((o) => o.type === "placement").title = "Copy";
  assert.notDeepEqual(problems(whiteboardYaml(derived)), []);
});

test("generated boards follow the final source shape", () => {
  for (const name of ["representative", "stress", "wb-small"])
    assertFinalShape(boardObject(name));
});

test("placements carry no title, preview or text (invariant 6)", () => {
  for (const name of ["representative", "stress", "wb-small"])
    for (const o of boardObject(name).objects.filter(
      (x) => x.type === "placement",
    ))
      for (const k of ["title", "preview", "text"])
        assert.equal(k in o, false, `${o.id} stores ${k}`);
});

test("ink strokes are anchored at an origin with relative points", () => {
  const inks = boardObject("representative").objects.filter(
    (o) => o.type === "ink",
  );
  assert.equal(inks.length, 4);
  for (const o of inks) {
    assert.ok(Number.isFinite(o.at.x) && Number.isFinite(o.at.y));
    assert.deepEqual(o.points[0].slice(0, 2), [0, 0]);
  }
});

test("assertFinalShape rejects the old draft shape", () => {
  const good = () => structuredClone(boardObject("representative"));
  const ink = good();
  delete ink.objects.find((o) => o.type === "ink").at;
  assert.throws(() => assertFinalShape(ink), /lacks at/);
  const colour = good();
  colour.objects.find((o) => o.color).color = "neutral-1";
  assert.throws(() => assertFinalShape(colour), /outside the roles/);
  const bound = good();
  bound.objects.find((o) => o.type === "connector").from.anchor = "middle";
  assert.throws(() => assertFinalShape(bound), /needs an anchor/);
  const derived = good();
  derived.objects.find((o) => o.type === "placement").title = "Copy";
  assert.throws(() => assertFinalShape(derived), /unknown key title|derived/);
  const arrow = good();
  arrow.objects.find((o) => o.type === "connector").arrow = "left";
  assert.throws(() => assertFinalShape(arrow), /bad arrow/);
  const twice = good();
  const frames = twice.objects.filter((o) => o.type === "frame");
  frames[1].members.push(frames[0].members[0]);
  assert.throws(() => assertFinalShape(twice), /two frames/);
  const name = good();
  name.areas[1].name = name.areas[0].name;
  assert.throws(() => assertFinalShape(name), /duplicate area name/);
  const title = good();
  delete title.title;
  assert.throws(() => assertFinalShape(title), /needs a title/);
  const key = good();
  key.objects[0].extra = 1;
  assert.throws(() => assertFinalShape(key), /unknown key/);
});

test("representative-v2 holds the counts of DG-532", () => {
  const b = boardObject("representative");
  const c = (t) => count(b, t);
  assert.deepEqual(
    [
      c("sticky"),
      c("shape"),
      c("text"),
      c("connector"),
      c("frame"),
      c("group"),
      c("ink"),
    ],
    [40, 20, 15, 15, 4, 2, 4],
  );
  assert.equal(b.objects.length, 120, "100 objects plus 20 placements");
  const pl = b.objects.filter((o) => o.type === "placement");
  assert.equal(pl.length, 20);
  assert.equal(
    pl.filter((o) => o.asset.startsWith("asset-diagram-")).length,
    8,
  );
  assert.equal(
    pl.filter((o) => o.asset.startsWith("asset-document-") && o.part).length,
    6,
  );
  assert.equal(pl.filter((o) => o.asset.startsWith("asset-image-")).length, 4);
  assert.equal(
    pl.filter((o) => o.asset.startsWith("asset-story-") && o.part === "cover")
      .length,
    2,
  );
  assert.equal(b.steps.length, 8);
  const boxes = b.objects.filter((o) => o.box).map((o) => o.box);
  assert.ok(boxes.some((x) => x.x < 0) && boxes.some((x) => x.x > 0));
  assert.ok(boxes.some((x) => x.y < 0) && boxes.some((x) => x.y > 0));
});

test("stress-v2 holds the counts of DG-532", () => {
  const b = boardObject("stress");
  assert.equal(b.objects.length, 500);
  assert.equal(count(b, "image"), 50);
  assert.equal(count(b, "connector"), 80);
  assert.equal(count(b, "group"), 10);
  const frames = b.objects.filter((o) => o.type === "frame");
  assert.equal(frames.length, 3);
  const nested = frames.filter((f) =>
    f.members.some((m) => frames.some((g) => g.id === m)),
  );
  assert.equal(nested.length, 2, "fr1 holds fr2 and fr2 holds fr3");
  const lines = new Set(b.objects.map((o) => o.line).filter(Boolean));
  assert.deepEqual([...lines].sort(), ["clean", "sketch"]);
});

test("wb-small: 12 objects, 2 frames, valid", () => {
  const b = boardObject("wb-small");
  assert.equal(b.objects.length, 12);
  assert.equal(count(b, "frame"), 2);
  assertBoard(b);
});

test("assertBoard rejects broken boards", () => {
  const good = () => structuredClone(boardObject("wb-small"));
  const dup = good();
  dup.objects[1].id = dup.objects[0].id;
  assert.throws(() => assertBoard(dup), /duplicate id/);
  const mem = good();
  mem.objects.find((o) => o.type === "frame").members.push("nope");
  assert.throws(() => assertBoard(mem), /missing/);
  const coord = good();
  coord.objects.find((o) => o.box).box.x = 1.234;
  assert.throws(() => assertBoard(coord), /bad coordinate/);
  const step = good();
  step.steps[0].view = { frame: "nope" };
  assert.throws(() => assertBoard(step), /frame missing/);
});

test("fixture seeds: representative is 40 and stress is 41", () => {
  assert.equal(SEEDS.representative, 40);
  assert.equal(SEEDS.stress, 41);
});

test("every board in the fixture folder loads with the DG-533 parser", async () => {
  const files = (await readdir(dir)).filter((f) => f.endsWith(".yaml")).sort();
  assert.ok(files.includes("study-x.yaml") && files.length >= 4, String(files));
  for (const file of files)
    assert.deepEqual(problems(await readFile(dir + file, "utf8")), [], file);
});

// DG-544 S5: the paired study's two content sets differ only in words, so neither editor gets
// an easier board. Ids, types, boxes, colors, members and connector ends must match exactly.
test("study content sets X and Y share every id, type, box and link", async () => {
  const words = new Set(["title", "text", "label"]);
  const shapeOf = (board) =>
    JSON.parse(JSON.stringify(board, (k, v) => (words.has(k) ? undefined : v)));
  const [x, y] = await Promise.all(
    ["study-x.yaml", "study-y.yaml"].map(async (f) =>
      parse(await readFile(dir + f, "utf8")),
    ),
  );
  assert.deepEqual(shapeOf(x), shapeOf(y));
  assert.notEqual(x.title, y.title);
  const texts = (b) =>
    b.objects.filter((o) => o.type === "sticky").map((o) => o.text);
  assert.equal(texts(x).length, 11);
  assert.equal(new Set([...texts(x), ...texts(y)]).size, 22, "words differ");
  for (const b of [x, y]) {
    const wrong = b.objects.find((o) => o.id === "t4-wrong");
    assert.equal(wrong.to.object, "t4-c", "task 4 starts on the wrong target");
    const group = b.objects.find((o) => o.type === "group");
    assert.equal(group.members.length, 4);
  }
});
