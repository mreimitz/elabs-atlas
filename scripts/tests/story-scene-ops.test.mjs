// DG-293 milestone 2, gate 6 and the chooser's operations: the scene operations of
// src/spec/story-ops/scene-ops.ts. Every expectation is exact bytes or exact lines. The fixture
// set under tests/fixtures/story-ops/scene-ops/ uses the story-ops fixture format (before /
// operations / after, byte-exact; criterion 12's authoring-parity set an MCP test replays), and
// its operations run through one table of both modules, as the dispatch module registers them.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parsePresentation } from "../../server/managed/story-source.mjs";
import { compileStory } from "../../server/managed/story-envelope.mjs";
import {
  compilePresentation,
  presentationReferences,
} from "../../server/managed/story-compile.mjs";
import contract from "../../tests/fixtures/presentation-contract/corporate.mjs";
import {
  readTestFixture,
  testFixtureEntries,
} from "./helpers/dialect-fixtures.mjs";
import {
  STORY_OPERATIONS,
  applyStoryOperation,
} from "../../src/spec/story-ops/story-ops.ts";
import {
  SCENE_OPERATIONS,
  SCENE_OPERATION_NAMES,
  insertSection,
  insertSlideAsset,
  setSceneEntry,
  setSceneExplanation,
  setSceneFallback,
  setSceneNotes,
} from "../../src/spec/story-ops/scene-ops.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFile(join(root, path), "utf8");
const FIXTURES = "tests/fixtures/story-ops/scene-ops/";
const mixed = await read("tests/fixtures/stories/minimal-mixed.md");
const empty = await read("tests/fixtures/story-ops/empty.md");
const A1 = "ws/00000000-0000-4000-8000-000000000001";
const A2 = "ws/00000000-0000-4000-8000-000000000002";

/** One operation by name from either table: what the dispatch module does. */
function run(text, operation) {
  const { op, ...args } = operation;
  const scene = SCENE_OPERATIONS[op];
  return scene ? scene(text, args) : applyStoryOperation(text, operation);
}

const storyOf = (text) => compileStory(text, parsePresentation(text).slides);
const key = (d) => `${d.code}|${d.slide}|${d.element}|${d.message}`;
const storyDiagnostics = (text) =>
  compilePresentation(text, contract, undefined, {
    purpose: "save",
  }).diagnostics.filter((d) => d.stage === "story" || d.code === "L-001");
function newCodes(before, after) {
  const old = new Set(storyDiagnostics(before).map(key));
  return storyDiagnostics(after)
    .filter((d) => !old.has(key(d)))
    .map((d) => d.code);
}

/** A line diff (longest common subsequence): `a`'s removed line numbers, `b`'s added lines. */
function lineDiff(a, b) {
  const x = a.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const y = b.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const lcs = Array.from({ length: x.length + 1 }, () =>
    new Array(y.length + 1).fill(0),
  );
  for (let i = x.length - 1; i >= 0; i--)
    for (let j = y.length - 1; j >= 0; j--)
      lcs[i][j] =
        x[i] === y[j]
          ? lcs[i + 1][j + 1] + 1
          : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  const removed = [];
  const added = [];
  let i = 0;
  let j = 0;
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) {
      i++;
      j++;
    } else if (
      j < y.length &&
      (i === x.length || lcs[i][j + 1] >= lcs[i + 1][j])
    )
      added.push(y[j++]);
    else removed.push(++i);
  }
  return { removed, added };
}
const lineAt = (text, n) => text.split("\n")[n - 1] + "\n";

// The base cases and the active pack's (pack/<id>/checks/fixtures/story-ops/scene-ops/), whose
// `before` and `after` name the repository path the layered lookup resolves.
const fixtures = await Promise.all(
  testFixtureEntries(FIXTURES)
    .filter(({ name }) => name.endsWith(".json"))
    .map(async ({ name, file }) => ({
      name,
      ...JSON.parse(await readFile(file, "utf8")),
    })),
);

test("the fixture set covers every scene operation", () => {
  const used = new Set(fixtures.flatMap((f) => f.operations.map((o) => o.op)));
  for (const name of SCENE_OPERATION_NAMES) assert.ok(used.has(name), name);
});

test("scene operation names never collide with story operation names", () => {
  for (const name of SCENE_OPERATION_NAMES)
    assert.equal(STORY_OPERATIONS.includes(name), false, name);
});

test("after every scene fixture the source compiles with no new story diagnostics", async () => {
  for (const fixture of fixtures) {
    const before = await readTestFixture(fixture.before);
    const after = await readTestFixture(fixture.after);
    assert.notEqual(storyOf(after).story, null, fixture.name);
    assert.deepEqual(
      newCodes(before, after),
      fixture.newStoryDiagnostics,
      fixture.name,
    );
  }
});

test("applying a scene fixture's last operation again writes nothing (no-op or refusal)", async () => {
  for (const fixture of fixtures) {
    const after = await readTestFixture(fixture.after);
    const again = run(after, fixture.operations.at(-1));
    if (fixture.repeat === "no-op") {
      assert.equal(again.ok, true, fixture.name);
      assert.equal(again.text, after, fixture.name);
      assert.equal(again.changed, null, fixture.name);
    } else {
      assert.equal(again.ok, false, fixture.name);
      assert.equal(again.reason, fixture.repeat, fixture.name);
    }
  }
});

test("story-ops never imports scene-ops (no import cycle)", async () => {
  const source = await read("src/spec/story-ops/story-ops.ts");
  assert.doesNotMatch(source, /scene-ops/);
  const scene = await read("src/spec/story-ops/scene-ops.ts");
  // scene-ops takes only types from story-ops.
  for (const match of scene.matchAll(
    /^import ([^;]+?) from "\.\/story-ops";/gms,
  ))
    assert.match(match[1], /^type /, match[1]);
  assert.doesNotMatch(scene, /from "react"/);
});

// --- Milestone 2: native scene editing changes only the intended lines ----------------------

test("milestone 2: explanation, notes, fallback and entry state each change exactly one line", () => {
  const cases = [
    [
      setSceneExplanation(mixed, { id: "sc-demo", explanation: "Try it." }),
      [],
      ['      explanation: "Try it."\n'],
    ],
    [
      setSceneExplanation(mixed, { id: "sc-arch", explanation: "New." }),
      [16],
      ['      explanation: "New."\n'],
    ],
    [
      setSceneNotes(mixed, { id: "sc-arch", notes: "Pause here." }),
      [],
      ['      notes: "Pause here."\n'],
    ],
    [
      setSceneFallback(mixed, { id: "sc-detail", fallback: "A picture" }),
      [],
      ['      fallback: "A picture"\n'],
    ],
    [
      setSceneEntry(mixed, { id: "sc-arch", lens: "visual" }),
      [15],
      ["      lens: visual\n"],
    ],
    [
      setSceneEntry(mixed, { id: "sc-demo", ref: "https://example.invalid/b" }),
      [28],
      ["      ref: https://example.invalid/b\n"],
    ],
  ];
  for (const [result, removed, added] of cases) {
    assert.equal(result.ok, true, result.message);
    assert.deepEqual(lineDiff(mixed, result.text), { removed, added });
  }
  // The compiled scene reads what was written; the asset's reference is untouched.
  const lens = setSceneEntry(mixed, { id: "sc-arch", lens: "visual" });
  const arch = storyOf(lens.text).story.scenes.find((s) => s.id === "sc-arch");
  assert.equal(arch.entry.lens, "visual");
  assert.equal(arch.entry.ref, "ws/fixture-til-layers");
  const notes = setSceneNotes(mixed, { id: "sc-arch", notes: "Two\nlines" });
  assert.equal(
    storyOf(notes.text).story.scenes.find((s) => s.id === "sc-arch").notes,
    "Two\nlines",
  );
  assert.deepEqual(lineDiff(mixed, notes.text).added, [
    '      notes: "Two\\nlines"\n',
  ]);
});

test("milestone 2: setting then clearing an explanation, notes or fallback restores the source byte for byte", () => {
  for (const [op, args] of [
    [setSceneExplanation, { id: "sc-demo", explanation: "x" }],
    [setSceneNotes, { id: "sc-detail", notes: "x" }],
    [setSceneFallback, { id: "sc-detail", fallback: "x" }],
    [setSceneExplanation, { id: "s-end", explanation: "x" }],
  ]) {
    const set = op(mixed, args);
    assert.equal(set.ok, true);
    const field = Object.keys(args).find((k) => k !== "id");
    const cleared = op(set.text, { ...args, [field]: null });
    assert.equal(cleared.ok, true);
    assert.equal(cleared.text, mixed, `${op.name} ${args.id}`);
  }
});

test("milestone 2: refusals change nothing and say why in a sentence", () => {
  const refusals = [
    [
      setSceneFallback(mixed, { id: "sc-demo", fallback: null }),
      "invalid-value",
    ],
    [
      setSceneFallback(mixed, { id: "sc-detail", fallback: "a\nb" }),
      "invalid-value",
    ],
    [setSceneEntry(mixed, { id: "sc-arch", alt: "x" }), "invalid-value"],
    [setSceneEntry(mixed, { id: "sc-arch", lens: "pretty" }), "invalid-value"],
    [
      setSceneEntry(mixed, { id: "sc-demo", ref: "has space" }),
      "invalid-value",
    ],
    [
      setSceneExplanation(mixed, { id: "sc-nope", explanation: "x" }),
      "unknown-scene",
    ],
    [
      insertSection(mixed, {
        id: "sc-arch",
        title: "X",
        after: null,
        route: "rt-tech",
      }),
      "duplicate-id",
    ],
    [
      insertSection(mixed, {
        id: "se-x",
        title: "",
        after: null,
        route: "rt-tech",
      }),
      "invalid-value",
    ],
    [
      insertSection(mixed, {
        id: "se-x",
        title: "X",
        after: "sc-detail",
        route: "rt-tech",
      }),
      "not-on-route",
    ],
    [
      insertSlideAsset(mixed, {
        slide: "sc-arch",
        directive: "diagram",
        ref: A1,
      }),
      "unknown-scene",
    ],
    [
      insertSlideAsset(mixed, {
        slide: "s-end",
        directive: "diagram",
        ref: 'ws/x"}',
      }),
      "invalid-value",
    ],
    [
      insertSlideAsset(mixed, { slide: "s-end", directive: "embed", ref: A1 }),
      "invalid-value",
    ],
  ];
  for (const [result, reason] of refusals) {
    assert.equal(result.ok, false);
    assert.equal(result.reason, reason, result.message);
    assert.match(result.message, /^\S.* .*\.$/);
  }
});

test("scene operations keep CRLF line endings", () => {
  const crlf = mixed.replace(/\n/g, "\r\n");
  const result = setSceneNotes(crlf, { id: "sc-arch", notes: "N" });
  assert.equal(result.ok, true);
  assert.equal(
    result.text,
    setSceneNotes(mixed, { id: "sc-arch", notes: "N" }).text.replace(
      /\n/g,
      "\r\n",
    ),
  );
  const asset = insertSlideAsset(crlf, {
    slide: "s-end",
    directive: "diagram",
    ref: A1,
  });
  assert.equal(
    asset.text.replace(/\r\n/g, "\n").split("\n").length,
    mixed.split("\n").length + 1,
  );
  assert.doesNotMatch(asset.text.replace(/\r\n/g, ""), /\n/);
});

test("DG-622: setSceneEntry open tab writes one line, frame removes it, and a bad value is refused", () => {
  const tab = setSceneEntry(mixed, { id: "sc-demo", open: "tab" });
  assert.equal(tab.ok, true, tab.message);
  assert.deepEqual(lineDiff(mixed, tab.text), {
    removed: [],
    added: ["      open: tab\n"],
  });
  const demo = storyOf(tab.text).story.scenes.find((s) => s.id === "sc-demo");
  assert.equal(demo.entry.open, "tab");
  assert.equal(demo.entry.ref, "https://example.invalid/app");
  assert.deepEqual(newCodes(mixed, tab.text), []);
  // Setting tab again changes nothing; frame is the default, so it removes the key.
  const again = setSceneEntry(tab.text, { id: "sc-demo", open: "tab" });
  assert.equal(again.ok, true);
  assert.equal(again.text, tab.text);
  const frame = setSceneEntry(tab.text, { id: "sc-demo", open: "frame" });
  assert.equal(frame.ok, true, frame.message);
  assert.equal(frame.text, mixed);
  const already = setSceneEntry(mixed, { id: "sc-demo", open: "frame" });
  assert.equal(already.ok, true);
  assert.equal(already.text, mixed);
  for (const [result, reason] of [
    [setSceneEntry(mixed, { id: "sc-demo", open: "window" }), "invalid-value"],
    [setSceneEntry(mixed, { id: "sc-arch", open: "tab" }), "invalid-value"],
    [
      setSceneEntry(mixed, {
        id: "sc-demo",
        open: "tab",
        ref: "https://example.invalid/b",
      }),
      "invalid-value",
    ],
  ]) {
    assert.equal(result.ok, false);
    assert.equal(result.reason, reason, result.message);
    assert.match(result.message, /^\S.* .*\.$/);
  }
});

// --- Gate 6: references, never copies --------------------------------------------------------

test("gate 6: a full-stage Atlas asset and an asset inside a slide are references with the asset's id; nothing else changes", async () => {
  const fixture = fixtures.find((f) => f.name === "scene-gate6-both.json");
  const after = await readTestFixture(fixture.after);
  const diff = lineDiff(mixed, after);
  assert.deepEqual(diff.removed, [66]);
  assert.deepEqual(diff.added, [
    "    - type: diagram\n",
    "      id: sc-flow\n",
    '      title: "Data flow"\n',
    `      ref: ${A1}\n`,
    "      stops: [s-open, sc-arch, sc-flow, sc-demo, s-end]\n",
    `::include{ref="${A2}"}\n`,
  ]);
  assert.equal(
    lineAt(mixed, 66),
    "      stops: [s-open, sc-arch, sc-demo, s-end]\n",
  );
  // The full-stage scene holds the reference; the slide holds the reference as a directive.
  const scene = storyOf(after).story.scenes.find((s) => s.id === "sc-flow");
  assert.equal(scene.entry.ref, A1);
  const refs = presentationReferences(after);
  const inSlide = refs.find((r) => r.ref === A2);
  assert.deepEqual(
    { ref: inSlide.ref, directive: inSlide.directive, slide: inSlide.slide },
    { ref: A2, directive: "include", slide: "s-end" },
  );
  assert.equal(
    after.length - mixed.length,
    diff.added.join("").length - lineAt(mixed, 66).length,
  );
});

// --- An empty owned section ------------------------------------------------------------------

test("an empty section compiles as an owned section with no scenes and its completion exit, on the route", async () => {
  const after = await read(`${FIXTURES}scene-section-insert.after.md`);
  const { story } = storyOf(after);
  const section = story.sections.find((s) => s.id === "se-more");
  assert.equal(section.kind, "owned");
  assert.equal(section.title, "More detail");
  assert.deepEqual(section.scenes, []);
  assert.deepEqual(section.exits, [{ name: "done", to: null }]);
  assert.deepEqual(story.routes.find((r) => r.id === "rt-tech").stops, [
    "s-open",
    "sc-arch",
    "se-more",
    "sc-demo",
    "s-end",
  ]);
  const fromEmpty = await read(`${FIXTURES}scene-section-empty.after.md`);
  assert.deepEqual(storyOf(fromEmpty).story.routes[0].stops, ["se-first"]);
  assert.equal(fromEmpty.slice(0, empty.length - 4), empty.slice(0, -4));
});
