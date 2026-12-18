// DG-293 deliverable a: the story structure operations (src/spec/story-ops/story-ops.ts) that the
// studio and the DG-227 MCP tools share. Every expectation is exact bytes or exact lines: the
// fixture set under tests/fixtures/story-ops/ (before / operations / after, byte-exact) is the
// authoring-parity set an MCP test replays (criterion 12), and the gate tests below check the
// changed lines themselves, so a test cannot pass on "something changed".
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parsePresentation } from "../../server/managed/story-source.mjs";
import { compileStory } from "../../server/managed/story-envelope.mjs";
import {
  compilePresentation,
  compileStorySections,
} from "../../server/managed/story-compile.mjs";
import contract from "../../tests/fixtures/presentation-contract/corporate.mjs";
import { insertSection } from "../../src/spec/story-ops/scene-ops.ts";
import {
  readTestFixture,
  testFixtureEntries,
} from "./helpers/dialect-fixtures.mjs";
import {
  STORY_OPERATIONS,
  applyStoryOperation,
  applyStoryOperations,
  addStop,
  createConnection,
  createRoute,
  createSection,
  deleteRoute,
  deleteConnection,
  insertScene,
  layoutMove,
  markStopEssential,
  markStopOptional,
  moveStop,
  previewStoryOperation,
  removeScene,
  removeStop,
  renameRoute,
  retargetConnection,
  sectionBoundary,
  setDefaultRoute,
  setRouteAudience,
  ungroupSection,
} from "../../src/spec/story-ops/story-ops.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFile(join(root, path), "utf8");
const FIXTURES = "tests/fixtures/story-ops/";
const MIXED = "tests/fixtures/stories/minimal-mixed.md";
const ASSET = "ws/00000000-0000-4000-8000-000000000001";
const mixed = await read(MIXED);
const empty = await read(`${FIXTURES}empty.md`);

const storyOf = (text) => compileStory(text, parsePresentation(text).slides);
/** Connections without their line numbers: what they connect, not where they are written. */
const topology = (text) =>
  storyOf(text).story.connections.map(({ line: _line, ...rest }) => rest);
const key = (d) => `${d.code}|${d.slide}|${d.element}|${d.message}`;
/** The story-stage diagnostics (and envelope shape errors) the compiler reports on a save. */
const storyDiagnostics = (text) =>
  compilePresentation(text, contract, undefined, {
    purpose: "save",
  }).diagnostics.filter((d) => d.stage === "story" || d.code === "L-001");
/** The codes of the story diagnostics `after` reports and `before` did not. */
function newCodes(before, after) {
  const old = new Set(storyDiagnostics(before).map(key));
  return storyDiagnostics(after)
    .filter((d) => !old.has(key(d)))
    .map((d) => d.code);
}

/**
 * A line diff (longest common subsequence): the 1-based numbers of `a`'s removed lines and the
 * text of `b`'s added lines, in order. Lines keep their line breaks.
 */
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

// The base cases and the active pack's (pack/<id>/checks/fixtures/story-ops/), whose `before`
// and `after` name the repository path the layered lookup resolves.
const fixtures = await Promise.all(
  testFixtureEntries(FIXTURES)
    .filter(({ name }) => name.endsWith(".json"))
    .map(async ({ name, file }) => ({
      name,
      ...JSON.parse(await readFile(file, "utf8")),
    })),
);

test("every operation fixture replays to its after source, byte for byte, with its previews", async () => {
  assert.ok(fixtures.length >= 19, `${fixtures.length} fixtures`);
  for (const fixture of fixtures) {
    const before = await readTestFixture(fixture.before);
    const after = await readTestFixture(fixture.after);
    const result = applyStoryOperations(before, fixture.operations);
    assert.equal(result.ok, true, `${fixture.name}: ${result.message}`);
    assert.equal(result.text, after, fixture.name);
    assert.deepEqual(result.previews, fixture.previews, fixture.name);
    // The input is never touched: the caller's kept copy is the exact undo.
    assert.equal(before, await readTestFixture(fixture.before));
  }
});

test("the fixture set covers every operation the module accepts", () => {
  const used = new Set(fixtures.flatMap((f) => f.operations.map((o) => o.op)));
  assert.deepEqual([...STORY_OPERATIONS].sort(), [...used].sort());
});

test("after every fixture operation the source compiles with only the story diagnostics the fixture expects", async () => {
  for (const fixture of fixtures) {
    let text = await readTestFixture(fixture.before);
    const start = text;
    for (const operation of fixture.operations) {
      const result = applyStoryOperation(text, operation);
      assert.equal(result.ok, true, `${fixture.name} ${operation.op}`);
      assert.notEqual(storyOf(result.text).story, null, fixture.name);
      text = result.text;
    }
    assert.deepEqual(
      newCodes(start, text),
      fixture.newStoryDiagnostics,
      fixture.name,
    );
  }
});

test("applying a fixture's last operation again writes nothing (no-op or refusal)", async () => {
  for (const fixture of fixtures) {
    const after = await readTestFixture(fixture.after);
    const again = applyStoryOperation(after, fixture.operations.at(-1));
    if (fixture.repeat === "no-op") {
      assert.equal(again.ok, true, fixture.name);
      assert.equal(again.changed, null, fixture.name);
      assert.equal(again.text, after, fixture.name);
    } else {
      assert.equal(again.ok, false, fixture.name);
      assert.equal(again.reason, fixture.repeat, fixture.name);
    }
  }
});

test("the expected diagnostics are the deliberate ones: L-404 for a loop, L-402 for a kept dangling connection", () => {
  const byName = Object.fromEntries(fixtures.map((f) => [f.name, f]));
  assert.deepEqual(byName["connection-cycle.json"].newStoryDiagnostics, [
    "L-404",
  ]);
  assert.deepEqual(byName["scene-remove-dangling.json"].newStoryDiagnostics, [
    "L-402",
  ]);
  for (const name of [
    "gate1-insert-three.json",
    "gate4-reorder-route.json",
    "gate6-full-stage-asset.json",
    "gate11-routes.json",
    "connection-create.json",
    "section-create.json",
    "scene-remove.json",
  ])
    assert.deepEqual(byName[name].newStoryDiagnostics, [], name);
});

// ---------------------------------------------------------------------------------------------
// Review gate 1

test("gate 1: empty, add a slide, insert a diagram after it, a slide between; three scenes in order, only inserted lines", () => {
  const steps = [
    {
      op: "insertScene",
      after: null,
      scene: {
        kind: "slide",
        id: "s-intro",
        layout: "cover",
        title: "Introduction",
      },
    },
    {
      op: "insertScene",
      after: "s-intro",
      scene: {
        kind: "asset",
        id: "sc-arch",
        type: "diagram",
        ref: ASSET,
        title: "The architecture",
      },
    },
    {
      op: "insertScene",
      after: "s-intro",
      scene: {
        kind: "slide",
        id: "s-why",
        layout: "title-content",
        title: "Why it matters",
      },
    },
  ];
  const expectedAdded = [
    ["\n", "--- {#s-intro layout=cover}\n", "# Introduction\n"],
    [
      "story:\n",
      "  scenes:\n",
      "    - type: diagram\n",
      "      id: sc-arch\n",
      '      title: "The architecture"\n',
      `      ref: ${ASSET}\n`,
      "  routes:\n",
      "    - id: rt-default\n",
      '      title: "Main"\n',
      "      default: true\n",
      "      stops:\n",
      "        - s-intro\n",
      "        - sc-arch\n",
    ],
    [
      // The new block is "--- {#s-why…}", "# Why it matters" and a blank line before the next
      // header; the line diff aligns the blank line first, the same insertion.
      "        - s-why\n",
      "\n",
      "--- {#s-why layout=title-content}\n",
      "# Why it matters\n",
    ],
  ];
  let text = empty;
  steps.forEach((step, index) => {
    const result = applyStoryOperation(text, step);
    assert.equal(result.ok, true, result.message);
    const diff = lineDiff(text, result.text);
    assert.deepEqual(diff.removed, [], `step ${index + 1} removed no line`);
    assert.deepEqual(diff.added, expectedAdded[index], `step ${index + 1}`);
    text = result.text;
  });
  const { story } = storyOf(text);
  assert.equal(story.defaultRoute, "rt-default");
  assert.deepEqual(
    story.routes.find((r) => r.id === story.defaultRoute).stops,
    ["s-intro", "s-why", "sc-arch"],
  );
  assert.deepEqual(
    story.scenes.map((s) => [s.id, s.type]),
    [
      ["s-intro", "slide"],
      ["s-why", "slide"],
      ["sc-arch", "diagram"],
    ],
  );
  assert.deepEqual(newCodes(empty, text), []);
  // Undo of the last step by its inverse gives back the exact previous bytes.
  const previous = applyStoryOperations(empty, steps.slice(0, 2)).text;
  assert.equal(removeScene(text, { id: "s-why" }).text, previous);
});

// ---------------------------------------------------------------------------------------------
// Review gate 4

test("gate 4: a drop onto a route slot previews the exact change, changes only the stops line, and moving back restores the bytes", () => {
  const result = moveStop(mixed, { route: "rt-tech", stop: "sc-demo", to: 1 });
  assert.equal(result.ok, true);
  assert.equal(
    result.preview,
    'Route "Technical" (rt-tech): "The live app" (sc-demo) moves from stop 3 to stop 2 (after "A minimal mixed story" (s-open), before "The architecture" (sc-arch)). ' +
      'Before: "A minimal mixed story" (s-open) → "The architecture" (sc-arch) → "The live app" (sc-demo) → "Thank you" (s-end). ' +
      'After: "A minimal mixed story" (s-open) → "The live app" (sc-demo) → "The architecture" (sc-arch) → "Thank you" (s-end). Connections are unchanged.',
  );
  assert.deepEqual(lineDiff(mixed, result.text), {
    removed: [66],
    added: ["      stops: [s-open, sc-demo, sc-arch, s-end]\n"],
  });
  const { story } = storyOf(result.text);
  assert.deepEqual(story.routes.find((r) => r.default).stops, [
    "s-open",
    "sc-demo",
    "sc-arch",
    "s-end",
  ]);
  // Connections are byte-identical: the topology did not move with the route.
  assert.deepEqual(story.connections, storyOf(mixed).story.connections);
  const undo = moveStop(result.text, {
    route: "rt-tech",
    stop: "sc-demo",
    to: 2,
  });
  assert.equal(undo.text, mixed);
  // The preview is available before applying and is the same text.
  assert.deepEqual(
    previewStoryOperation(mixed, {
      op: "moveStop",
      route: "rt-tech",
      stop: "sc-demo",
      to: 1,
    }),
    { ok: true, preview: result.preview },
  );
});

// ---------------------------------------------------------------------------------------------
// Review gate 6 (full-stage half; the inside-a-slide half is story-ops-embed.test.mjs)

test("gate 6: a full-stage Atlas asset is a reference by id in the envelope, never a copy", () => {
  const result = insertScene(mixed, {
    route: "rt-tech",
    after: "sc-arch",
    scene: {
      kind: "asset",
      id: "sc-flow",
      type: "diagram",
      ref: ASSET,
      title: "Data flow",
      lens: "visual",
    },
  });
  assert.equal(result.ok, true);
  assert.deepEqual(lineDiff(mixed, result.text), {
    removed: [66],
    added: [
      "    - type: diagram\n",
      "      id: sc-flow\n",
      '      title: "Data flow"\n',
      `      ref: ${ASSET}\n`,
      "      lens: visual\n",
      "      stops: [s-open, sc-arch, sc-flow, sc-demo, s-end]\n",
    ],
  });
  const scene = storyOf(result.text).story.scenes.find(
    (s) => s.id === "sc-flow",
  );
  assert.deepEqual(scene.entry, { ref: ASSET, lens: "visual" });
  // Undo by the inverse: removing the scene gives back the exact bytes.
  assert.equal(removeScene(result.text, { id: "sc-flow" }).text, mixed);
});

test("DG-558: a saved chart is inserted as a scene that holds its reference and no beats", () => {
  const result = insertScene(mixed, {
    route: "rt-tech",
    after: "sc-arch",
    scene: {
      kind: "asset",
      id: "sc-chart",
      type: "chart",
      ref: ASSET,
      title: "On time",
    },
  });
  assert.equal(result.ok, true);
  assert.deepEqual(lineDiff(mixed, result.text).added, [
    "    - type: chart\n",
    "      id: sc-chart\n",
    '      title: "On time"\n',
    `      ref: ${ASSET}\n`,
    "      stops: [s-open, sc-arch, sc-chart, sc-demo, s-end]\n",
  ]);
  const scene = storyOf(result.text).story.scenes.find(
    (s) => s.id === "sc-chart",
  );
  assert.deepEqual(scene.entry, { ref: ASSET });
  assert.equal(removeScene(result.text, { id: "sc-chart" }).text, mixed);
});

test("DG-539: a saved whiteboard is inserted as a scene that holds its reference and no beats", () => {
  const result = insertScene(mixed, {
    route: "rt-tech",
    after: "sc-arch",
    scene: {
      kind: "asset",
      id: "sc-board",
      type: "whiteboard",
      ref: ASSET,
      title: "Ingest tour",
    },
  });
  assert.equal(result.ok, true);
  assert.deepEqual(lineDiff(mixed, result.text).added, [
    "    - type: whiteboard\n",
    "      id: sc-board\n",
    '      title: "Ingest tour"\n',
    `      ref: ${ASSET}\n`,
    "      stops: [s-open, sc-arch, sc-board, sc-demo, s-end]\n",
  ]);
  const scene = storyOf(result.text).story.scenes.find(
    (s) => s.id === "sc-board",
  );
  assert.deepEqual(scene.entry, { ref: ASSET });
  assert.equal(removeScene(result.text, { id: "sc-board" }).text, mixed);
});

// ---------------------------------------------------------------------------------------------
// Criterion 11: route editor

test("criterion 11: a second route sharing four scenes, set as default and back; only the route list and default lines change", () => {
  const created = createRoute(mixed, {
    id: "rt-arch",
    title: "Architecture deep dive",
    audience: "Architects",
    stops: ["s-open", "sc-arch", "sc-detail", "sc-demo", "s-end"],
  });
  assert.equal(created.ok, true);
  const createdDiff = lineDiff(mixed, created.text);
  assert.deepEqual(createdDiff.removed, []);
  assert.equal(createdDiff.added.length, 9);
  const routes = storyOf(created.text).story.routes;
  const shared = routes[2].stops.filter((s) => routes[0].stops.includes(s));
  assert.deepEqual(shared, ["s-open", "sc-arch", "sc-demo", "s-end"]);

  const flipped = setDefaultRoute(created.text, { route: "rt-arch" });
  const lines = created.text.split("\n");
  assert.equal(lines[64], "      default: true", "rt-tech's flag is line 65");
  assert.deepEqual(lineDiff(created.text, flipped.text), {
    removed: [65],
    added: ["      default: true\n"],
  });
  assert.ok(
    flipped.text.includes(
      '      audience: "Architects"\n      default: true\n      stops:\n        - s-open',
    ),
  );
  assert.equal(storyOf(flipped.text).story.defaultRoute, "rt-arch");
  assert.deepEqual(newCodes(mixed, flipped.text), []);

  const back = setDefaultRoute(flipped.text, { route: "rt-tech" });
  assert.equal(back.text, created.text);
  assert.equal(setDefaultRoute(back.text, { route: "rt-tech" }).changed, null);
});

test("criterion 11: a stop marked optional and essential again; only the route's optional lines change", () => {
  // A block-style route: the optional list follows in block style, after the stops.
  const created = createRoute(mixed, {
    id: "rt-arch",
    title: "Architecture deep dive",
    stops: ["s-open", "sc-arch", "sc-detail", "sc-demo", "s-end"],
  }).text;
  const optional = markStopOptional(created, {
    route: "rt-arch",
    stop: "sc-detail",
  });
  assert.equal(optional.ok, true);
  assert.deepEqual(lineDiff(created, optional.text), {
    removed: [],
    added: ["      optional:\n", "        - sc-detail\n"],
  });
  const route = (text, id) =>
    storyOf(text).story.routes.find((r) => r.id === id);
  assert.deepEqual(route(created, "rt-arch").optional, []);
  assert.deepEqual(route(optional.text, "rt-arch").optional, ["sc-detail"]);
  assert.deepEqual(
    route(optional.text, "rt-arch").stops,
    route(created, "rt-arch").stops,
  );
  assert.deepEqual(newCodes(created, optional.text), []);
  // The second optional stop joins the list in stop order; essential again removes it.
  const two = markStopOptional(optional.text, {
    route: "rt-arch",
    stop: "sc-arch",
  }).text;
  assert.deepEqual(route(two, "rt-arch").optional, ["sc-arch", "sc-detail"]);
  assert.equal(
    markStopEssential(two, { route: "rt-arch", stop: "sc-arch" }).text,
    optional.text,
  );
  const essential = markStopEssential(optional.text, {
    route: "rt-arch",
    stop: "sc-detail",
  });
  assert.equal(essential.text, created, "the empty list goes with its key");
  assert.equal(
    markStopOptional(optional.text, { route: "rt-arch", stop: "sc-detail" })
      .changed,
    null,
  );
  assert.equal(
    markStopEssential(created, { route: "rt-arch", stop: "sc-detail" }).changed,
    null,
  );

  // A flow-style route: one flow line after the stops; removing the stop removes it from the list.
  const flow = markStopOptional(mixed, { route: "rt-tech", stop: "sc-demo" });
  assert.deepEqual(lineDiff(mixed, flow.text), {
    removed: [],
    added: ["      optional: [sc-demo]\n"],
  });
  assert.deepEqual(route(flow.text, "rt-tech").optional, ["sc-demo"]);
  const removed = removeStop(flow.text, { route: "rt-tech", stop: "sc-demo" });
  assert.deepEqual(route(removed.text, "rt-tech").optional, []);
  assert.equal(
    removed.text,
    removeStop(mixed, { route: "rt-tech", stop: "sc-demo" }).text,
  );
});

test("gate 5: a map move writes only layout lines; topology and routes stay byte-identical, moving back restores the bytes", () => {
  /** What the story is, without where it is written or drawn. */
  const shape = (text) => {
    const { layout: _layout, ...story } = storyOf(text).story;
    return JSON.parse(
      JSON.stringify(story, (k, v) => (k === "line" ? undefined : v)),
    );
  };
  /** The front matter without its layout block: the authored topology and routes, as bytes. */
  const withoutLayout = (text) =>
    text.replace(/^ {2}layout:\n(?: {4}.*\n)*/m, "");

  // The first move creates the layout block at the end of the envelope.
  const first = layoutMove(mixed, { id: "sc-arch", x: 120, y: 40 });
  assert.equal(first.ok, true);
  assert.deepEqual(lineDiff(mixed, first.text), {
    removed: [],
    added: ["  layout:\n", "    sc-arch: {x: 120, y: 40}\n"],
  });
  // A second id adds one line.
  const second = layoutMove(first.text, { id: "sc-demo", x: 360, y: 40 });
  assert.deepEqual(lineDiff(first.text, second.text), {
    removed: [],
    added: ["    sc-demo: {x: 360, y: 40}\n"],
  });
  // Moving a placed id changes its one line.
  const lines = second.text.split("\n");
  assert.equal(lines[71], "    sc-arch: {x: 120, y: 40}", "sc-arch is line 72");
  const third = layoutMove(second.text, { id: "sc-arch", x: 200, y: -40.5 });
  assert.deepEqual(lineDiff(second.text, third.text), {
    removed: [72],
    added: ["    sc-arch: {x: 200, y: -40.5}\n"],
  });
  assert.deepEqual(storyOf(third.text).story.layout, {
    "sc-arch": { x: 200, y: -40.5 },
    "sc-demo": { x: 360, y: 40 },
  });
  // Moving back gives the exact bytes; the same position again writes nothing.
  assert.equal(
    layoutMove(third.text, { id: "sc-arch", x: 120, y: 40 }).text,
    second.text,
  );
  assert.equal(
    layoutMove(third.text, { id: "sc-arch", x: 200, y: -40.5 }).changed,
    null,
  );

  // Topology and routes: identical as compiled, identical as bytes, and no new diagnostic.
  for (const moved of [first.text, second.text, third.text]) {
    assert.deepEqual(shape(moved), shape(mixed));
    assert.equal(withoutLayout(moved), mixed);
    assert.deepEqual(newCodes(mixed, moved), []);
  }

  // An empty layout written by hand becomes the block in its place.
  const emptyLayout = mixed.replace("  routes:\n", "  layout: {}\n  routes:\n");
  assert.deepEqual(
    lineDiff(
      emptyLayout,
      layoutMove(emptyLayout, { id: "sc-arch", x: 1, y: 2 }).text,
    ),
    {
      removed: [61],
      added: ["  layout:\n", "    sc-arch: {x: 1, y: 2}\n"],
    },
  );

  // A section id is a place on the map too.
  const sectioned = createSection(mixed, {
    id: "se-core",
    title: "The core",
    members: ["sc-arch", "sc-demo"],
    crossing: { "cn-arch": "map", "cn-detail": "include", "cn-end": "leave" },
  }).text;
  const placed = layoutMove(sectioned, { id: "se-core", x: 0, y: 0 });
  assert.equal(placed.ok, true);
  assert.deepEqual(storyOf(placed.text).story.layout, {
    "se-core": { x: 0, y: 0 },
  });
  assert.equal(withoutLayout(placed.text), sectioned);
});

test("route stops: add, remove and reorder change only the stops line of that route", () => {
  const added = addStop(mixed, { route: "rt-exec", stop: "sc-demo", at: 1 });
  assert.deepEqual(lineDiff(mixed, added.text), {
    removed: [70],
    added: ["      stops: [s-open, sc-demo, s-end]\n"],
  });
  assert.equal(
    removeStop(added.text, { route: "rt-exec", stop: "sc-demo" }).text,
    mixed,
  );
  const reordered = moveStop(added.text, {
    route: "rt-exec",
    stop: "s-end",
    to: 0,
  });
  assert.deepEqual(lineDiff(added.text, reordered.text).added, [
    "      stops: [s-end, s-open, sc-demo]\n",
  ]);
});

// ---------------------------------------------------------------------------------------------
// Connections, sections, undo by inverse

test("a connection created and deleted again gives back the exact bytes; each preview names the change", () => {
  const created = createConnection(mixed, {
    id: "cn-back",
    from: "sc-detail",
    to: "sc-arch",
    meaning: "goto",
    label: "Back to the architecture",
  });
  assert.equal(
    created.preview,
    'New Go to connection cn-back from "Detail: lineage" (sc-detail) to "The architecture" (sc-arch), labelled "Back to the architecture".',
  );
  const deleted = deleteConnection(created.text, { id: "cn-back" });
  assert.equal(deleted.text, mixed);
  assert.equal(
    deleted.preview,
    'Go to connection cn-back from "Detail: lineage" (sc-detail) to "The architecture" (sc-arch) is removed.',
  );
  const retarget = retargetConnection(mixed, {
    id: "cn-detail",
    to: "sc-demo",
  });
  assert.equal(
    retarget.preview,
    'Explore and return connection cn-detail from "The architecture" (sc-arch) to "Detail: lineage" (sc-detail) will lead to "The live app" (sc-demo) instead.',
  );
  assert.equal(
    retargetConnection(retarget.text, { id: "cn-detail", to: "sc-detail" })
      .text,
    mixed,
  );
});

test("the boundary of a selection lists every crossing connection with its direction", () => {
  assert.deepEqual(sectionBoundary(mixed, ["sc-arch", "sc-demo"]), {
    ok: true,
    crossing: [
      {
        connection: "cn-arch",
        meaning: "continue",
        direction: "in",
        inside: "sc-arch",
        outside: "s-open",
      },
      {
        connection: "cn-detail",
        meaning: "explore",
        direction: "out",
        inside: "sc-arch",
        outside: "sc-detail",
      },
      {
        connection: "cn-end",
        meaning: "continue",
        direction: "out",
        inside: "sc-demo",
        outside: "s-end",
      },
    ],
  });
  const refused = createSection(mixed, {
    id: "se-core",
    title: "The core",
    members: ["sc-arch", "sc-demo"],
    crossing: { "cn-arch": "map" },
  });
  assert.deepEqual(refused, {
    ok: false,
    reason: "undecided-crossing",
    message:
      "Decide for each crossing connection whether to include, map or leave it out: cn-detail, cn-end.",
  });
  // Leaving a link out keeps it exactly as written: no connection is erased.
  const left = createSection(mixed, {
    id: "se-core",
    title: "The core",
    members: ["sc-arch", "sc-demo"],
    crossing: { "cn-arch": "leave", "cn-detail": "leave", "cn-end": "leave" },
  });
  assert.deepEqual(topology(left.text), topology(mixed));
  assert.deepEqual(lineDiff(mixed, left.text).removed, []);
});

test("ungroupSection puts a grouped section's scenes back in its stop and gives back the exact bytes", () => {
  const grouping = [
    {
      op: "createSection",
      id: "se-group",
      title: "Section 1",
      members: ["sc-arch", "sc-demo"],
      crossing: { "cn-arch": "leave", "cn-detail": "leave", "cn-end": "leave" },
    },
    { op: "addStop", route: "rt-tech", stop: "se-group", at: 1 },
    { op: "removeStop", route: "rt-tech", stop: "sc-arch" },
    { op: "removeStop", route: "rt-tech", stop: "sc-demo" },
  ];
  const grouped = applyStoryOperations(mixed, grouping).text;
  assert.deepEqual(storyOf(grouped).story.routes[0].stops, [
    "s-open",
    "se-group",
    "s-end",
  ]);
  const placed = layoutMove(grouped, { id: "se-group", x: 10, y: 20 }).text;
  const optional = markStopOptional(placed, {
    route: "rt-tech",
    stop: "se-group",
  }).text;
  const back = ungroupSection(optional, { id: "se-group" });
  assert.equal(back.ok, true, back.message);
  const story = storyOf(back.text).story;
  assert.deepEqual(story.routes[0].stops, [
    "s-open",
    "sc-arch",
    "sc-demo",
    "s-end",
  ]);
  // An optional section's scenes stay optional; its layout entry and block go.
  assert.deepEqual(story.routes[0].optional, ["sc-arch", "sc-demo"]);
  assert.deepEqual(story.sections, []);
  assert.deepEqual(story.layout, {});
  assert.equal(ungroupSection(grouped, { id: "se-group" }).text, mixed);

  // Refusals write nothing: a section a link or an exit still names, an id that is no section.
  const linked = createConnection(grouped, {
    id: "cn-into",
    from: "sc-detail",
    to: "se-group",
    meaning: "goto",
  }).text;
  assert.equal(ungroupSection(linked, { id: "se-group" }).reason, "in-use");
  const exit = grouped.replace(
    "      to: s-end\n      meaning: continue\n",
    "      exit: done\n      meaning: continue\n",
  );
  assert.notEqual(exit, grouped);
  assert.equal(
    ungroupSection(exit, { id: "se-group" }).reason,
    "exit-connection",
  );
  assert.equal(
    ungroupSection(mixed, { id: "se-group" }).reason,
    "unknown-scene",
  );
  assert.equal(
    ungroupSection(mixed, { id: "sc-arch" }).reason,
    "unknown-scene",
  );
  // Review R6: a missing or non-string id says what the id is for.
  for (const id of [undefined, 7, ""]) {
    const refused = ungroupSection(grouped, { id });
    assert.equal(refused.ok, false);
    assert.equal(refused.reason, "invalid-value");
    assert.equal(refused.message, "An id names the section to ungroup.");
  }
});

test("a CRLF source keeps CRLF line endings in every written line", () => {
  const crlf = mixed.replace(/\n/g, "\r\n");
  const results = [
    insertScene(crlf, {
      route: "rt-tech",
      after: "sc-arch",
      scene: {
        kind: "asset",
        id: "sc-flow",
        type: "image",
        ref: ASSET,
        alt: "Flow",
      },
    }),
    createRoute(crlf, {
      id: "rt-two",
      title: "Two",
      stops: ["s-open"],
      default: true,
    }),
    createConnection(crlf, {
      id: "cn-two",
      from: "sc-demo",
      to: "sc-detail",
      meaning: "explore",
    }),
    insertScene(crlf, {
      route: "rt-tech",
      after: "s-open",
      scene: {
        kind: "slide",
        id: "s-two",
        layout: "title-content",
        title: "Two",
      },
    }),
  ];
  for (const result of results) {
    assert.equal(result.ok, true, result.message);
    assert.doesNotMatch(result.text, /[^\r]\n/);
  }
});

// ---------------------------------------------------------------------------------------------
// DG-360: renaming and deleting a route from the story page

test("DG-360: renaming a route changes only its title line", () => {
  const renamed = renameRoute(mixed, {
    route: "rt-exec",
    title: "Leadership",
  });
  assert.equal(renamed.ok, true, renamed.message);
  assert.deepEqual(lineDiff(mixed, renamed.text), {
    removed: [68],
    added: ['      title: "Leadership"\n'],
  });
  assert.equal(
    renamed.preview,
    'Route "Executive" (rt-exec) is renamed "Leadership".',
  );
});

test("DG-360: renaming the implicit route of a slides-only story writes it out, titled, as the default", async () => {
  const slidesOnly = await read("tests/fixtures/stories/slides-only.md");
  const renamed = renameRoute(slidesOnly, {
    route: "rt-default",
    title: "The pitch",
  });
  assert.equal(renamed.ok, true, renamed.message);
  const [route] = storyOf(renamed.text).story.routes;
  assert.equal(route.implicit, false);
  assert.equal(route.title, "The pitch");
  assert.equal(route.default, true);
  assert.deepEqual(route.stops, ["s-first", "s-second"]);
  assert.deepEqual(newCodes(slidesOnly, renamed.text), []);
});

test("DG-360: a route rename without a title, with a line break or for an unknown route is refused", () => {
  for (const [args, reason] of [
    [{ route: "rt-exec", title: "  " }, "invalid-value"],
    [{ route: "rt-exec", title: "a\nb" }, "invalid-value"],
    [{ route: "rt-nope", title: "X" }, "unknown-route"],
  ]) {
    const result = renameRoute(mixed, args);
    assert.equal(result.ok, false);
    assert.equal(result.reason, reason);
  }
});

test("DG-360: deleting a route removes only its entry; the main route is refused until another is main", () => {
  const deleted = deleteRoute(mixed, { route: "rt-exec" });
  assert.equal(deleted.ok, true, deleted.message);
  assert.deepEqual(lineDiff(mixed, deleted.text), {
    removed: [67, 68, 69, 70],
    added: [],
  });
  const before = storyOf(mixed).story;
  const after = storyOf(deleted.text).story;
  assert.deepEqual(
    after.scenes.map((s) => s.id),
    before.scenes.map((s) => s.id),
  );
  assert.deepEqual(topology(deleted.text), topology(mixed));

  const main = deleteRoute(mixed, { route: "rt-tech" });
  assert.equal(main.ok, false);
  assert.equal(main.reason, "in-use");
  const flipped = setDefaultRoute(mixed, { route: "rt-exec" });
  const now = deleteRoute(flipped.text, { route: "rt-tech" });
  assert.equal(now.ok, true, now.message);
  assert.deepEqual(
    storyOf(now.text).story.routes.map((r) => r.id),
    ["rt-exec"],
  );
  assert.equal(
    deleteRoute(mixed, { route: "rt-nope" }).reason,
    "unknown-route",
  );
});

// ---------------------------------------------------------------------------------------------
// DG-361: a route's audience, edited on the story page

test("DG-361: setting a route's audience changes only its audience line; null removes it", async () => {
  const set = setRouteAudience(mixed, { route: "rt-exec", audience: "Board" });
  assert.equal(set.ok, true, set.message);
  assert.deepEqual(lineDiff(mixed, set.text), {
    removed: [69],
    added: ['      audience: "Board"\n'],
  });
  assert.equal(
    set.preview,
    'Route "Executive" (rt-exec): the audience changes from "Executives" to "Board".',
  );
  const removed = setRouteAudience(mixed, { route: "rt-exec", audience: null });
  assert.equal(removed.ok, true, removed.message);
  assert.deepEqual(lineDiff(mixed, removed.text), { removed: [69], added: [] });
  assert.equal(storyOf(removed.text).story.routes[1].audience ?? null, null);
  // A route without an audience gets one after its title.
  const back = setRouteAudience(removed.text, {
    route: "rt-exec",
    audience: "Investors",
  });
  assert.equal(back.ok, true, back.message);
  assert.equal(storyOf(back.text).story.routes[1].audience, "Investors");
  assert.deepEqual(topology(back.text), topology(mixed));
  // Through the dispatch table, as story verb write sends it.
  assert.ok(STORY_OPERATIONS.includes("setRouteAudience"));
  const viaTable = applyStoryOperation(mixed, {
    op: "setRouteAudience",
    route: "rt-tech",
    audience: "",
  });
  assert.equal(viaTable.ok, true, viaTable.message);
  assert.equal(storyOf(viaTable.text).story.routes[0].audience ?? null, null);
});

test("DG-361: an audience with a line break, an unknown route or the implicit route is refused", async () => {
  for (const [args, reason] of [
    [{ route: "rt-exec", audience: "a\nb" }, "invalid-value"],
    [{ route: "rt-exec", audience: 3 }, "invalid-value"],
    [{ route: "rt-nope", audience: "X" }, "unknown-route"],
  ]) {
    const result = setRouteAudience(mixed, args);
    assert.equal(result.ok, false);
    assert.equal(result.reason, reason);
  }
  const slidesOnly = await read("tests/fixtures/stories/slides-only.md");
  const implicit = setRouteAudience(slidesOnly, {
    route: "rt-default",
    audience: "X",
  });
  assert.equal(implicit.ok, false);
  assert.equal(implicit.reason, "implicit-route");
});

// ---------------------------------------------------------------------------------------------
// DG-411 D1: a scene added into an owned section (insertScene with `section`)

const SECTIONED = [
  "---",
  "kind: customer-pitch",
  "template: corporate",
  'title: "Sections"',
  "story:",
  "  scenes:",
  "    - type: diagram",
  "      id: sc-arch",
  '      title: "The architecture"',
  `      ref: ${ASSET}`,
  "  sections:",
  "    # The problem, told in order.",
  "    - id: se-problem",
  '      title: "The problem"',
  "      scenes:",
  "        - s-why",
  "        - sc-arch",
  "      exits: [done]",
  "    - id: in-gov",
  "      link: govlib#se-gov",
  "      exits:",
  "        done: s-end",
  "  routes:",
  "    - id: rt-main",
  "      title: Main",
  "      default: true",
  "      stops: [s-open, se-problem, in-gov, s-end]",
  "---",
  "",
  "--- {#s-open}",
  "# Opening",
  "",
  "--- {#s-why}",
  "# Why",
  "",
  "--- {#s-end}",
  "# End",
  "",
].join("\n");
const NEW_SLIDE = {
  kind: "slide",
  id: "s-cost",
  layout: "title-content",
  title: "Cost",
};
const l501 = (text) =>
  compileStorySections(text)
    .diagnostics.filter((d) => d.code === "L-501")
    .map((d) => d.message);

test("DG-411: a slide added to a section lands after its last member, its block after the last slide member, and no route changes", () => {
  const result = insertScene(SECTIONED, {
    section: "se-problem",
    after: "sc-arch",
    scene: NEW_SLIDE,
  });
  assert.equal(result.ok, true, result.message);
  assert.deepEqual(lineDiff(SECTIONED, result.text), {
    removed: [],
    added: [
      "        - s-cost\n",
      "--- {#s-cost layout=title-content}\n",
      "# Cost\n",
      "\n",
    ],
  });
  // Bytes outside the edit: the comment above the section stays, the slide block follows s-why.
  assert.ok(
    result.text.includes(
      "    # The problem, told in order.\n    - id: se-problem",
    ),
  );
  assert.ok(
    result.text.includes(
      "# Why\n\n--- {#s-cost layout=title-content}\n# Cost\n\n--- {#s-end}",
    ),
  );
  const { story } = storyOf(result.text);
  const section = story.sections.find((s) => s.id === "se-problem");
  assert.deepEqual(section.scenes, ["s-why", "sc-arch", "s-cost"]);
  assert.deepEqual(story.routes[0].stops, [
    "s-open",
    "se-problem",
    "in-gov",
    "s-end",
  ]);
  assert.deepEqual(newCodes(SECTIONED, result.text), []);
  // Through the dispatch table, as story verb write sends it.
  const viaTable = applyStoryOperation(SECTIONED, {
    op: "insertScene",
    section: "se-problem",
    after: "sc-arch",
    scene: NEW_SLIDE,
  });
  assert.equal(viaTable.text, result.text);
});

test("DG-411: an asset added first in a section, and a slide into an empty section, stay one connected set (L-501)", () => {
  const first = insertScene(SECTIONED, {
    section: "se-problem",
    after: null,
    scene: {
      kind: "asset",
      id: "sc-flow",
      type: "diagram",
      ref: ASSET,
      title: "Flow",
    },
  });
  assert.equal(first.ok, true, first.message);
  assert.deepEqual(
    storyOf(first.text).story.sections.find((s) => s.id === "se-problem")
      .scenes,
    ["sc-flow", "s-why", "sc-arch"],
  );
  assert.deepEqual(l501(first.text), []);
  // The check is live: the same scene as a detail with no connection is an island.
  const island = SECTIONED.replace(
    "      exits: [done]\n    - id: in-gov",
    "      details: [sc-flow]\n      exits: [done]\n    - id: in-gov",
  ).replace(
    "  sections:",
    `    - type: diagram\n      id: sc-flow\n      ref: ${ASSET}\n  sections:`,
  );
  assert.equal(l501(island).length, 1);

  // A section with no scenes yet (as insertSection writes it): `scenes: []` takes the id.
  const emptySection = SECTIONED.replace(
    "      scenes:\n        - s-why\n        - sc-arch\n",
    "      scenes: []\n",
  );
  const into = insertScene(emptySection, {
    section: "se-problem",
    after: null,
    scene: NEW_SLIDE,
  });
  assert.equal(into.ok, true, into.message);
  assert.ok(into.text.includes("      scenes: [s-cost]\n"));
  // No slide member before or after it: the block goes at the end of the body.
  assert.ok(
    into.text.endsWith("# End\n\n--- {#s-cost layout=title-content}\n# Cost\n"),
  );
  assert.deepEqual(l501(into.text), []);
});

test("DG-411: a shared section, an unknown section, a non-member after or a route with a section is refused, and nothing changes", () => {
  for (const [args, reason, says] of [
    [{ section: "in-gov", after: null }, "invalid-value", /shared section/],
    [
      { section: "se-nope", after: null },
      "unknown-section",
      /no section se-nope/,
    ],
    [
      { section: "se-problem", after: "s-open" },
      "invalid-value",
      /not one of the scenes/,
    ],
    [
      { section: "se-problem", after: null, route: "rt-main" },
      "invalid-value",
      /not both/,
    ],
    [{ section: "", after: null }, "invalid-value", /Name the section/],
  ]) {
    const result = insertScene(SECTIONED, { ...args, scene: NEW_SLIDE });
    assert.equal(result.ok, false, JSON.stringify(args));
    assert.equal(result.reason, reason);
    assert.match(result.message, says);
  }
  // A slides-only story has no sections.
  const result = insertScene(empty, {
    section: "se-problem",
    after: null,
    scene: NEW_SLIDE,
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "unknown-section");
});

test("DG-411: the page's New section (insertSection, then insertScene into it) ends the route with a section holding one new slide", () => {
  // As the page sends it: two operations, the second on the first's text.
  const made = insertSection(SECTIONED, {
    id: "se-new",
    title: "New section",
    after: "s-end",
  });
  assert.equal(made.ok, true, made.message);
  const result = insertScene(made.text, {
    section: "se-new",
    after: null,
    scene: NEW_SLIDE,
  });
  assert.equal(result.ok, true, result.message);
  const { story } = storyOf(result.text);
  assert.deepEqual(story.sections.find((s) => s.id === "se-new").scenes, [
    "s-cost",
  ]);
  assert.deepEqual(story.routes[0].stops, [
    "s-open",
    "se-problem",
    "in-gov",
    "s-end",
    "se-new",
  ]);
  assert.ok(result.text.includes("    # The problem, told in order.\n"));
  assert.deepEqual(newCodes(SECTIONED, result.text), []);
  assert.deepEqual(l501(result.text), []);
});

/** A slides-only story whose second and fourth slides are hidden (DG-462). */
const HIDDEN = `---
kind: customer-pitch
template: corporate
title: "Hidden slides"
customer: ""
---

--- {#s-open layout=cover}
# Open

--- {#s-spare layout=title-content hidden=true}
# Spare

--- {#s-main layout=title-content}
# Main

--- {#s-extra hidden=true layout=title-content}
# Extra
`;

/** The routes of a story, without where they are written. */
const routesOf = (text) =>
  storyOf(text).story.routes.map(({ id, title, default: main, stops }) => ({
    id,
    title,
    default: main,
    stops,
  }));

test("DG-462: the first envelope puts a slides-only story's hidden slides on a Backup route, without L-413 or L-405", async () => {
  for (const [name, written] of [
    ["layoutMove", layoutMove(HIDDEN, { id: "s-open", x: 120, y: 40 })],
    [
      "insertSection",
      insertSection(HIDDEN, { id: "se-new", title: "New", after: "s-main" }),
    ],
  ]) {
    assert.equal(written.ok, true, `${name}: ${written.message}`);
    assert.doesNotMatch(written.text, /hidden=/, `${name} keeps hidden`);
    assert.ok(
      written.text.includes("--- {#s-spare layout=title-content}\n"),
      `${name}: the header loses only hidden=true`,
    );
    assert.ok(
      written.text.includes("--- {#s-extra layout=title-content}\n"),
      `${name}: the header loses only hidden=true`,
    );
    const [main, backup, ...rest] = routesOf(written.text);
    assert.equal(main.id, "rt-default", name);
    assert.equal(main.default, true, name);
    assert.deepEqual(main.stops.slice(0, 2), ["s-open", "s-main"], name);
    assert.deepEqual(
      backup,
      {
        id: "rt-backup",
        title: "Backup",
        default: false,
        stops: ["s-spare", "s-extra"],
      },
      name,
    );
    assert.deepEqual(rest, [], name);
    const codes = storyDiagnostics(written.text).map((d) => d.code);
    assert.ok(!codes.includes("L-413"), `${name}: ${codes}`);
    assert.ok(!codes.includes("L-405"), `${name}: ${codes}`);
    assert.deepEqual(newCodes(HIDDEN, written.text), [], name);
    // The reported span holds every edit: outside it the bytes are the input's.
    const { from, to } = written.changed;
    assert.equal(written.text.slice(0, from), HIDDEN.slice(0, from), name);
    assert.equal(
      written.text.slice(to),
      HIDDEN.slice(HIDDEN.length - (written.text.length - to)),
      name,
    );
  }
  // Without hidden slides the first envelope writes no Backup route.
  const slidesOnly = await read("tests/fixtures/stories/slides-only.md");
  const moved = layoutMove(slidesOnly, { id: "s-first", x: 0, y: 0 });
  assert.equal(moved.ok, true, moved.message);
  assert.deepEqual(
    routesOf(moved.text).map((r) => r.id),
    ["rt-default"],
  );
});

test("DG-462: a slides-only story that already uses the id rt-backup is refused, and nothing is written", () => {
  const taken = HIDDEN.replace("#s-main", "#rt-backup");
  for (const written of [
    layoutMove(taken, { id: "s-open", x: 120, y: 40 }),
    insertSection(taken, { id: "se-new", title: "New", after: "s-open" }),
  ]) {
    assert.equal(written.ok, false);
    assert.equal(written.reason, "duplicate-id");
    assert.match(written.message, /rt-backup/);
  }
});

test("DG-462: a new route or section may not take an id the first envelope writes; nothing is written", async () => {
  const slidesOnly = await read("tests/fixtures/stories/slides-only.md");
  for (const [name, text, id] of [
    ["hidden slides", HIDDEN, "rt-backup"],
    ["hidden slides", HIDDEN, "rt-default"],
    ["no hidden slide", slidesOnly, "rt-default"],
  ])
    for (const [op, written] of [
      ["createRoute", createRoute(text, { id, title: "Extra" })],
      ["insertSection", insertSection(text, { id, title: "Extra" })],
    ]) {
      const label = `${op} ${id}, ${name}`;
      assert.equal(written.ok, false, label);
      assert.equal(written.reason, "duplicate-id", label);
      assert.match(written.message, new RegExp(id), label);
      assert.equal(written.text, undefined, label);
    }
  // Without hidden slides rt-backup stays free: the envelope writes no such route.
  const made = createRoute(slidesOnly, {
    id: "rt-backup",
    title: "Extra",
    stops: ["s-first"],
  });
  assert.equal(made.ok, true, made.message);
  assert.deepEqual(
    routesOf(made.text).map((r) => r.id),
    ["rt-default", "rt-backup"],
  );
});

test("DG-462: a hidden slide without an id gets one from the id pass and goes on the Backup route", () => {
  const unnamed = HIDDEN.replace(
    "--- {#s-extra hidden=true layout=title-content}",
    "--- {hidden=true layout=title-content}",
  );
  for (const [name, run] of [
    ["layoutMove", (t) => layoutMove(t, { id: "s-open", x: 120, y: 40 })],
    [
      "insertSection",
      (t) => insertSection(t, { id: "se-new", title: "New", after: "s-main" }),
    ],
  ]) {
    const written = run(unnamed);
    assert.equal(written.ok, true, `${name}: ${written.message}`);
    assert.deepEqual(run(unnamed), written, `${name} is deterministic`);
    assert.doesNotMatch(written.text, /hidden=/, name);
    const header =
      /\n--- \{#(s-[a-z0-9]{3,8}) layout=title-content\}\n# Extra\n/.exec(
        written.text,
      );
    assert.ok(header, `${name}: the slide gains an id`);
    const backup = routesOf(written.text).find((r) => r.id === "rt-backup");
    assert.deepEqual(backup?.stops, ["s-spare", header[1]], name);
    const codes = storyDiagnostics(written.text).map((d) => d.code);
    assert.ok(!codes.includes("L-413"), `${name}: ${codes}`);
    assert.ok(!codes.includes("L-405"), `${name}: ${codes}`);
  }
});
