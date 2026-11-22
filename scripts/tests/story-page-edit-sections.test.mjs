// DG-411 D1: the story page in Edit (src/managed/story-page-edit.tsx) over a story whose routes
// stop at its own (owned) sections. The reader's manifest (story-resolution `members`) gives an
// owned section's place on a route to its scenes; Edit built its manifest with the section id as
// one stop, so the board filed every member under "Not on any route" and drew the section as one
// "Section · n scenes" frame. Edit must show the same groups, counts and stations as reading, and
// a move or a drop on such a route must reach the authored stops, or be refused in words.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { installDom } from "./helpers/story-studio-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

installDom();
const rootPath = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(rootPath);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${rootPath}${path}`);
const {
  editManifest,
  readingStops,
  authoredMove,
  authoredAt,
  placesLeftOf,
  ownedSectionOfGroup,
} = await load("src/managed/story-page-edit.tsx");
const { readStudio } = await load("src/story-studio/studio-model.ts");
const { gapInsertPoint } = await load("src/story-studio/page-plans.ts");
const { dispatchStoryOperation: applyStoryOperation } = await load(
  "src/spec/story-ops/dispatch.ts",
);
const { openingModel } = await load(
  "src/story-player/explore/explore-model.ts",
);
const { routeMapModel } = await load(
  "src/story-player/explore/route-map-model.ts",
);
const { sceneGroups, routeRows, dropPlan, nudgePlan } = await load(
  "src/story-player/explore/story-board-model.ts",
);

const story = (routes) =>
  [
    "---",
    "kind: customer-pitch",
    "template: corporate",
    'title: "Sections on routes"',
    "story:",
    "  scenes:",
    ...["s-open", "s-why", "s-hurt", "s-goal", "s-plan", "s-deep", "s-end"]
      .concat("s-spare")
      .flatMap((id) => ["    - type: slide", `      id: ${id}`]),
    "  sections:",
    '    - { id: se-problem, title: "The problem", scenes: [s-why, s-hurt] }',
    '    - { id: se-target, title: "The target", scenes: [s-goal, s-plan], details: [s-deep] }',
    "  connections:",
    '    - { id: cn-deep, from: s-goal, to: s-deep, meaning: explore, label: "Deep" }',
    "  routes:",
    ...routes,
    "---",
    "",
    ...[
      ["s-open", "Opening"],
      ["s-why", "Why"],
      ["s-hurt", "Where it hurts"],
      ["s-goal", "Goal"],
      ["s-plan", "Plan"],
      ["s-deep", "In depth"],
      ["s-end", "End"],
      ["s-spare", "Spare"],
    ].flatMap(([id, title]) => [`--- {#${id}}`, `# ${title}`, ""]),
  ].join("\n");

/** The routes stop at the sections themselves. */
const AT_SECTIONS = story([
  "    - id: full",
  "      title: Full",
  "      default: true",
  "      stops: [s-open, se-problem, se-target, s-end]",
  "    - id: short",
  "      title: Short",
  "      stops: [se-problem, s-end]",
]);
/** The routes stop at the sections' scenes (the acceptance story's shape). */
const AT_MEMBERS = story([
  "    - id: full",
  "      title: Full",
  "      default: true",
  "      stops: [s-open, s-why, s-hurt, s-goal, s-plan, s-end]",
  "    - id: short",
  "      title: Short",
  "      stops: [s-why, s-hurt, s-end]",
]);

/** What the page in Edit draws: the manifest and info StoryPageEditor builds, then the board. */
function editBoard(text, head = null) {
  const studio = readStudio(text);
  assert.ok(studio.story, "the fixture reads as a story");
  const manifest = editManifest(
    "st-1",
    "Sections on routes",
    studio.story,
    studio.slideNames,
    studio.parent,
    head,
  );
  // As StoryPageEditor's info: the story's own sections group the Scenes tab.
  const info = {
    groups: studio.story.sections.flatMap((section) =>
      section.kind === "owned" && section.title
        ? [
            {
              id: section.id,
              title: section.title,
              scenes: [...section.scenes, ...section.details],
            },
          ]
        : [],
    ),
  };
  const model = openingModel(manifest, info);
  const map = routeMapModel(manifest, info);
  return {
    studio,
    map,
    rows: routeRows(model, map),
    groups: sceneGroups(model, map),
  };
}

const groupsOf = (groups) =>
  Object.fromEntries(
    groups.map((g) => [
      g.title,
      g.cards.map((c) => `${c.key}: ${c.use}`).sort(),
    ]),
  );
const stationsOf = (rows) =>
  Object.fromEntries(
    rows.map((row) => [
      row.id,
      row.frames.map(
        (f) => `${f.number} ${f.key}${f.linked ? " (section)" : ""}`,
      ),
    ]),
  );

test("Scenes tab in Edit: a route that stops at an owned section counts its scenes as on that route", () => {
  const { groups } = editBoard(AT_SECTIONS);
  assert.deepEqual(groupsOf(groups), {
    Scenes: ["s-end: On all 2 routes", "s-open: On 1 of 2 routes"],
    "The problem": ["s-hurt: On all 2 routes", "s-why: On all 2 routes"],
    "The target": [
      "s-deep: Detour of “Goal”",
      "s-goal: On 1 of 2 routes",
      "s-plan: On 1 of 2 routes",
    ],
    "Not on any route": ["s-spare: On no route"],
  });
});

test("Routes tab in Edit: an owned section's scenes are numbered stations, as reading draws them", () => {
  const { rows } = editBoard(AT_SECTIONS);
  assert.deepEqual(stationsOf(rows), {
    full: [
      "1 s-open",
      "2 s-why",
      "3 s-hurt",
      "4 s-goal",
      "5 s-plan",
      "6 s-end",
    ],
    short: ["1 s-why", "2 s-hurt", "3 s-end"],
  });
  const full = rows.find((r) => r.id === "full");
  assert.equal(full.scenes, 6);
  assert.deepEqual(
    full.frames.find((f) => f.key === "s-goal").detours.map((d) => d.key),
    ["s-deep"],
  );
});

test("a story whose routes stop at the sections' scenes reads the same as before", () => {
  const { rows, groups } = editBoard(AT_MEMBERS);
  assert.deepEqual(groupsOf(groups), groupsOf(editBoard(AT_SECTIONS).groups));
  assert.deepEqual(stationsOf(rows), stationsOf(editBoard(AT_SECTIONS).rows));
});

/** The board's move plan on `route`, translated and applied as the page does. */
function moved(text, plan) {
  const studio = readStudio(text);
  const move = authoredMove(studio.story, plan.route, plan.stop, plan.to);
  if (move === null || "section" in move) return move;
  const result = applyStoryOperation(text, {
    op: "moveStop",
    route: plan.route,
    stop: plan.stop,
    to: move.to,
  });
  assert.equal(result.ok, true, result.message);
  return readStudio(result.text).story.routes.find((r) => r.id === plan.route)
    .stops;
}

test("a drag along a route that stops at a section moves the authored stop, past the whole section", () => {
  const { rows } = editBoard(AT_SECTIONS);
  // End dropped before Why (station 2): it lands before The problem.
  assert.deepEqual(
    moved(
      AT_SECTIONS,
      dropPlan(rows, { route: "full", key: "s-end" }, "full", "s-why"),
    ),
    ["s-open", "s-end", "se-problem", "se-target"],
  );
  // Opening dropped before Plan, inside The target's run while moving later: after The target.
  assert.deepEqual(
    moved(
      AT_SECTIONS,
      dropPlan(rows, { route: "full", key: "s-open" }, "full", "s-plan"),
    ),
    ["se-problem", "se-target", "s-open", "s-end"],
  );
});

test("Alt with an arrow steps a stop over a whole section, and one place on a route of scenes", () => {
  const { rows } = editBoard(AT_SECTIONS);
  const full = rows.find((r) => r.id === "full");
  assert.deepEqual(moved(AT_SECTIONS, nudgePlan(full, "s-end", -1)), [
    "s-open",
    "se-problem",
    "s-end",
    "se-target",
  ]);
  assert.deepEqual(moved(AT_SECTIONS, nudgePlan(full, "s-open", 1)), [
    "se-problem",
    "s-open",
    "se-target",
    "s-end",
  ]);
  // On a route that stops at the scenes themselves the places are the authored ones.
  const plain = editBoard(AT_MEMBERS).rows.find((r) => r.id === "full");
  assert.deepEqual(moved(AT_MEMBERS, nudgePlan(plain, "s-end", -1)), [
    "s-open",
    "s-why",
    "s-hurt",
    "s-goal",
    "s-end",
    "s-plan",
  ]);
});

test("a scene the route reaches through its section is refused a move of its own, naming the section", () => {
  const { rows } = editBoard(AT_SECTIONS);
  const full = rows.find((r) => r.id === "full");
  assert.deepEqual(moved(AT_SECTIONS, nudgePlan(full, "s-hurt", 1)), {
    section: "se-problem",
  });
  assert.deepEqual(
    moved(
      AT_SECTIONS,
      dropPlan(rows, { route: "full", key: "s-why" }, "full", "s-end"),
    ),
    { section: "se-problem" },
  );
});

test("a frame dropped onto another route lands at the authored place: inside a section's run, after it", () => {
  const { studio, rows } = editBoard(AT_SECTIONS);
  // Opening dropped onto Short before Where it hurts (station 2, inside The problem).
  const plan = dropPlan(
    rows,
    { route: "full", key: "s-open" },
    "short",
    "s-hurt",
  );
  assert.equal(plan.kind, "add");
  const at = authoredAt(studio.story, "short", plan.at);
  const result = applyStoryOperation(AT_SECTIONS, {
    op: "setSceneVisibility",
    id: "s-open",
    route: "short",
    state: "stop",
    at,
  });
  assert.equal(result.ok, true, result.message);
  assert.deepEqual(
    readStudio(result.text).story.routes.find((r) => r.id === "short").stops,
    ["se-problem", "s-open", "s-end"],
  );
});

test("“+” after a station finds the route's stop whether it names the scene or its section", () => {
  for (const [text, after] of [
    [AT_SECTIONS, "se-problem"],
    [AT_MEMBERS, "s-hurt"],
  ]) {
    const { studio, map, rows } = editBoard(text);
    const hurt = rows
      .find((r) => r.id === "full")
      .frames.find((f) => f.key === "s-hurt");
    assert.deepEqual(
      gapInsertPoint(
        studio,
        "full",
        placesLeftOf(studio, map.columns, hurt.column + 1),
      ),
      { after, route: "full" },
    );
  }
});

test("two sections that share a title stay two Scenes groups, each adding into its own section", () => {
  const twins = AT_SECTIONS.replace(
    'title: "The target"',
    'title: "The problem"',
  );
  const { studio, groups } = editBoard(twins);
  const named = groups.filter((g) => g.title === "The problem");
  assert.deepEqual(
    named.map((g) => [g.id, g.cards.map((c) => c.key).sort()]),
    [
      ["se-problem", ["s-hurt", "s-why"]],
      ["se-target", ["s-deep", "s-goal", "s-plan"]],
    ],
  );
  assert.deepEqual(
    named.map((g) => ownedSectionOfGroup(studio.story, g)),
    ["se-problem", "se-target"],
  );
  assert.equal(ownedSectionOfGroup(studio.story, { id: null }), null);
});

test("a move that changes nothing answers null; a section met twice on one line is read once", () => {
  const { studio } = editBoard(AT_SECTIONS);
  // Opening to place 0 and End to the last place are where they already are.
  assert.equal(authoredMove(studio.story, "full", "s-open", 0), null);
  assert.equal(authoredMove(studio.story, "full", "s-end", 5), null);
  assert.deepEqual(
    readingStops(studio.story, ["se-problem", "s-open", "se-problem"]),
    ["s-why", "s-hurt", "s-open"],
  );
});

test("a frame's caption in Edit counts its steps from the head's manifest, as reading does", () => {
  // Visual review 2026-11-22 (target-06): Edit dropped "· 3 steps", because the page's manifest
  // is built from the text and only the compiler counts a scene's steps.
  const head = {
    story: "st-1",
    title: "Sections on routes",
    resolvedAt: "",
    scenes: [
      { id: "s-why", status: "ok", type: "slide", title: "Why", beats: 3 },
    ],
    sections: [],
    connections: [],
    routes: [],
  };
  const { rows } = editBoard(AT_MEMBERS, head);
  const full = rows.find((r) => r.id === "full");
  assert.equal(
    full.frames.find((f) => f.key === "s-why").kind,
    "Slide · 3 steps",
  );
  assert.equal(full.frames.find((f) => f.key === "s-hurt").kind, "Slide");
});
