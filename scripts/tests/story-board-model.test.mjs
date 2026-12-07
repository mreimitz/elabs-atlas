// DG-411 (RS-32 v2): the pure functions behind the story board
// (`src/story-player/explore/story-board-model.ts`): the use line of a scene, the grouping on
// the Scenes tab, the title fallback, route rows, the find filters and the line's pager, and the
// edit helpers (a drop, Alt with an arrow, a scene's place on each route, the Edit label, the
// in-place prompt).
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const rootPath = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(rootPath);
after(() => server.close());
const {
  BOARD_LABELS,
  boardHead,
  checkSelection,
  pageProblems,
  dropPlan,
  editSceneLabel,
  filterGroups,
  filterRows,
  formatUpdated,
  hasTemplateToken,
  linePager,
  needsPrompt,
  nudgePlan,
  plural,
  routeMeta,
  routeRows,
  sceneGroups,
  sceneTitle,
  sceneUse,
  sceneTotal,
} = await server.ssrLoadModule(
  `${rootPath}src/story-player/explore/story-board-model.ts`,
);
const { ownSceneGroups } = await server.ssrLoadModule(
  `${rootPath}src/story-player/explore/explore-model.ts`,
);

const scene = (key, extra = {}) => ({
  key,
  title: key.toUpperCase(),
  type: "slide",
  steps: 1,
  sectionTitle: null,
  ...extra,
});
const column = (key, index, extra = {}) => ({
  key,
  index,
  kind: "scene",
  title: key.toUpperCase(),
  type: "slide",
  restricted: false,
  sceneCount: 1,
  ...extra,
});
const route = (id, stops, extra = {}) => ({
  id,
  title: `Route ${id}`,
  audience: null,
  main: false,
  stops,
  scenes: stops.length,
  ...extra,
});
const detour = (from, to, fromColumn, extra = {}) => ({
  connection: `${from}>${to}`,
  from,
  to,
  fromColumn,
  restricted: false,
  ...extra,
});
const model = (scenes, extra = {}) => ({
  title: "A story",
  promise: null,
  scenes,
  ...extra,
});
const mapOf = (routes, columns, detours = []) => ({
  routes,
  columns,
  detours,
});

test("use line: On n of m routes, On all n routes, On no route and Detour of", () => {
  assert.equal(BOARD_LABELS.onRoutes(7, 8), "On 7 of 8 routes");
  assert.equal(BOARD_LABELS.onRoutes(8, 8), "On all 8 routes");
  assert.equal(BOARD_LABELS.onRoutes(2, 2), "On all 2 routes");
  assert.equal(BOARD_LABELS.onRoutes(0, 8), "On no route");
  assert.equal(BOARD_LABELS.onRoutes(0, 0), "On no route");
  assert.equal(BOARD_LABELS.detourOf("Security"), "Detour of “Security”");
});

test("the Scenes tab states each scene's use from the routes: all, some, a detour, none", () => {
  const scenes = ["a", "b", "c", "d"].map((k) => scene(k));
  const routes = [
    route("r1", ["a", "b"]),
    route("r2", ["a", "c"]),
    route("r3", ["a"]),
  ];
  const map = mapOf(
    routes,
    ["a", "b", "c"].map((k, i) => column(k, i)),
    [detour("c", "d", 2)],
  );
  const card = (key) =>
    sceneGroups(model(scenes), map)
      .flatMap((g) => g.cards)
      .find((c) => c.key === key);
  assert.equal(card("a").use, "On all 3 routes");
  assert.equal(card("b").use, "On 1 of 3 routes");
  assert.equal(card("d").use, "Detour of “C”");
  assert.equal(card("d").detourOf, "C");
  const none = sceneGroups(model([...scenes, scene("e")]), map)
    .flatMap((g) => g.cards)
    .find((c) => c.key === "e");
  assert.equal(none.use, "On no route");
});

test("a scene inside a linked section counts as on the routes that stop on the section", () => {
  const map = mapOf(
    [route("r1", ["in-gov"]), route("r2", ["x"])],
    [
      column("in-gov", 0, { kind: "linked-section", sceneCount: 2 }),
      column("x", 1),
    ],
  );
  const cards = sceneGroups(
    model([scene("in-gov/why"), scene("in-gov/how"), scene("x")]),
    map,
  ).flatMap((g) => g.cards);
  assert.equal(
    cards.find((c) => c.key === "in-gov/why").use,
    "On 1 of 2 routes",
  );
});

test("grouping: the story's own sections, unsectioned scenes under Scenes, unused ones last", () => {
  const scenes = [
    scene("a"),
    scene("b"),
    scene("c", { sectionTitle: "Linked section" }),
    scene("d"),
    scene("e"),
  ];
  const map = mapOf(
    [route("r1", ["a", "b", "c", "d"])],
    ["a", "b", "c", "d"].map((k, i) => column(k, i)),
  );
  const groups = sceneGroups(
    model(scenes, { groups: [{ title: "Opening", scenes: ["a", "b"] }] }),
    map,
  );
  assert.deepEqual(
    groups.map((g) => [g.title, g.unused, g.cards.map((c) => c.key)]),
    [
      ["Opening", false, ["a", "b"]],
      ["Linked section", false, ["c"]],
      ["Scenes", false, ["d"]],
      ["Not on any route", true, ["e"]],
    ],
  );
  assert.equal(sceneTotal(groups), 5);
  // With no own sections, everything on a route is one "Scenes" group; unused still last.
  const flat = sceneGroups(
    model([scene("a"), scene("z")]),
    mapOf([route("r", ["a"])], [column("a", 0)]),
  );
  assert.deepEqual(
    flat.map((g) => g.title),
    ["Scenes", "Not on any route"],
  );
  // Nothing unused: no trailing group.
  assert.equal(
    sceneGroups(
      model([scene("a")]),
      mapOf([route("r", ["a"])], [column("a", 0)]),
    ).some((g) => g.unused),
    false,
  );
});

test("the Scenes tab lists each group in story order, a detour right after its scene", () => {
  // Manifest grouped by kind (detours last and reversed, s3 before s2); the map's columns are
  // story order, and the detours keep their authored order.
  const scenes = [
    scene("s3", { sectionTitle: "Target" }),
    scene("s1", { sectionTitle: "Problem" }),
    scene("s2", { sectionTitle: "Target" }),
    scene("s4", { sectionTitle: "Target" }),
    scene("d2", { sectionTitle: "Target" }),
    scene("d1", { sectionTitle: "Target" }),
  ];
  const map = mapOf(
    [route("r1", ["s1", "s2", "s3", "s4"], { main: true })],
    ["s1", "s2", "s3", "s4"].map((k, i) => column(k, i)),
    [detour("s2", "d1", 1), detour("s2", "d2", 1)],
  );
  assert.deepEqual(
    sceneGroups(model(scenes), map).map((g) => [
      g.title,
      g.cards.map((c) => c.key),
    ]),
    [
      ["Problem", ["s1"]],
      ["Target", ["s2", "d1", "d2", "s3", "s4"]],
    ],
  );
});

test("a restricted scene shows the restricted words, never its title", () => {
  const map = mapOf([route("r", ["a"])], [column("a", 0)]);
  const [group] = sceneGroups(model([scene("a", { title: null })]), map);
  assert.notEqual(group.cards[0].title, "A");
  assert.equal(group.cards[0].title, "Content unavailable");
  assert.equal(group.cards[0].restricted, true);
  assert.equal(group.cards[0].kind, "");
});

test("a template token never becomes a title: it falls back to the kind, or the document name", () => {
  assert.equal(hasTemplateToken("{{ title }}"), true);
  assert.equal(hasTemplateToken("Real {{x}} title"), true);
  assert.equal(hasTemplateToken("Real title"), false);
  assert.equal(hasTemplateToken(null), false);
  assert.equal(sceneTitle("{{ title }}", "diagram"), "Diagram");
  assert.equal(sceneTitle("  Padded  ", "slide"), "Padded");
  assert.equal(sceneTitle("", "demo"), "Web demo");
  const head = (title, documentName) =>
    boardHead(
      model([], { title, byline: documentName ? { documentName } : undefined }),
      [],
    );
  assert.equal(head("{{ story.title }}", "Q3 review").title, "Q3 review");
  assert.equal(head("Real title", "Q3 review").title, "Real title");
  assert.equal(
    head("{{ story.title }}", null).title,
    BOARD_LABELS.untitledStory,
  );
  assert.equal(
    head("{{ story.title }}", "{{ name }}").title,
    BOARD_LABELS.untitledStory,
  );
});

test("the title block: promise, owner, updated date and the main route's title", () => {
  const rows = [
    { main: false, title: "Other" },
    { main: true, title: "Main one" },
  ];
  const head = boardHead(
    model([], {
      promise: "In ten minutes",
      byline: { owner: "Ada Lovelace", updated: "2026-11-21T10:00:00Z" },
    }),
    rows,
  );
  assert.deepEqual(head, {
    title: "A story",
    promise: "In ten minutes",
    owner: "Ada Lovelace",
    updated: "21 Nov 2026",
    mainRoute: "Main one",
  });
  assert.equal(formatUpdated("not a date"), null);
  assert.equal(formatUpdated(null), null);
  assert.equal(boardHead(model([]), []).mainRoute, null);
});

test("route rows: one per route with numbered frames, collapsed-detour counts and the optional stops", () => {
  const scenes = ["a", "b", "x", "y"].map((k) => scene(k));
  const map = mapOf(
    [route("r1", ["a", "b"], { main: true, audience: "Business leads" })],
    [column("a", 0), column("b", 1)],
    [
      detour("a", "x", 0),
      detour("a", "y", 0),
      detour("b", "x", 1, { restricted: true }),
    ],
  );
  const [row] = routeRows(model(scenes, { optional: { r1: ["b"] } }), map);
  assert.equal(row.main, true);
  assert.deepEqual(
    row.frames.map((f) => [f.key, f.number, f.optional, f.detours.length]),
    [
      ["a", 1, false, 2],
      ["b", 2, true, 1],
    ],
  );
  assert.equal(row.detours, 3);
  assert.equal(row.frames[1].kind, "Slide · optional");
  assert.equal(row.frames[1].detours[0].restricted, true);
  assert.equal(routeMeta(row), "For business leads · 2 scenes · 3 detours");
  assert.equal(routeMeta({ audience: null, scenes: 1, detours: 0 }), "1 scene");
  const [bare] = routeRows(
    model(scenes),
    mapOf([route("r", ["a"], { title: "{{ route }}" })], [column("a", 0)]),
  );
  assert.equal(bare.title, BOARD_LABELS.untitledRoute);
  const [shared] = routeRows(
    model(scenes),
    mapOf(
      [route("r", ["a"])],
      [column("a", 0, { kind: "linked-section", sceneCount: 2 })],
    ),
  );
  assert.equal(shared.frames[0].linked, true);
  assert.equal(shared.frames[0].kind, "Section · 2 scenes");
});

test("find: every word must match; routes by name or audience, scenes by title or kind", () => {
  const rows = [
    { title: "Board update", audience: "Steering committee" },
    { title: "Deep dive", audience: null },
  ];
  assert.deepEqual(filterRows(rows, "").length, 2);
  assert.deepEqual(
    filterRows(rows, "  board steering ").map((r) => r.title),
    ["Board update"],
  );
  assert.deepEqual(filterRows(rows, "zzz"), []);
  assert.deepEqual(
    filterRows(rows, "board dive"),
    [],
    "each word must match the same row, not any row",
  );
  const groups = [
    {
      title: "G1",
      unused: false,
      cards: [
        { title: "Alpha", kind: "Slide" },
        { title: "Beta", kind: "Diagram" },
      ],
    },
    { title: "G2", unused: true, cards: [{ title: "Gamma", kind: "Slide" }] },
  ];
  assert.equal(filterGroups(groups, "").length, 2);
  assert.deepEqual(
    filterGroups(groups, "diagram").map((g) => [g.title, g.cards.length]),
    [["G1", 1]],
    "an empty group drops out",
  );
  assert.deepEqual(filterGroups(groups, "alpha diagram"), []);
  assert.deepEqual(
    filterGroups(groups, "slide").map((g) => g.title),
    ["G1", "G2"],
  );
});

test("plural and the line's pager: range, the ends and when a line fits", () => {
  assert.equal(plural(1, "detour"), "1 detour");
  assert.equal(plural(3, "scene"), "3 scenes");
  const fits = linePager({
    scrollLeft: 0,
    clientWidth: 1000,
    scrollWidth: 900,
    pitch: 250,
    count: 3,
  });
  assert.equal(fits.fits, true);
  // A line exactly as wide as its box (or one pixel over, a rounding) fits.
  const exact = { scrollLeft: 0, clientWidth: 1000, pitch: 250, count: 4 };
  assert.equal(linePager({ ...exact, scrollWidth: 1000 }).fits, true);
  assert.equal(linePager({ ...exact, scrollWidth: 1001 }).fits, true);
  assert.equal(linePager({ ...exact, scrollWidth: 1002 }).fits, false);
  const start = linePager({
    scrollLeft: 0,
    clientWidth: 1000,
    scrollWidth: 2500,
    pitch: 250,
    count: 10,
  });
  assert.deepEqual(
    [
      start.fits,
      start.first,
      start.last,
      start.atStart,
      start.atEnd,
      start.label,
      start.step,
    ],
    [false, 1, 4, true, false, "1–4 of 10", 1000],
  );
  const end = linePager({
    scrollLeft: 1500,
    clientWidth: 1000,
    scrollWidth: 2500,
    pitch: 250,
    count: 10,
  });
  assert.deepEqual(
    [end.first, end.last, end.atStart, end.atEnd, end.label],
    [7, 10, false, true, "7–10 of 10"],
  );
});

/** Two routes over five scenes: r1 stops at a, b, c, d; r2 stops at c only. */
function editRows() {
  const scenes = ["a", "b", "c", "d", "e"].map((k) => scene(k));
  return routeRows(
    model(scenes),
    mapOf(
      [
        route("r1", ["a", "b", "c", "d"], { main: true }),
        route("r2", ["c"], { title: "Short" }),
      ],
      ["a", "b", "c", "d"].map((k, i) => column(k, i)),
    ),
  );
}

test("a drop along its own line moves the stop to the index before the target", () => {
  const rows = editRows();
  const from = (key) => ({ route: "r1", key });
  assert.deepEqual(dropPlan(rows, from("a"), "r1", "c"), {
    kind: "move",
    route: "r1",
    stop: "a",
    to: 1,
  });
  assert.deepEqual(dropPlan(rows, from("d"), "r1", "b"), {
    kind: "move",
    route: "r1",
    stop: "d",
    to: 1,
  });
  assert.deepEqual(
    dropPlan(rows, from("a"), "r1", null),
    { kind: "move", route: "r1", stop: "a", to: 3 },
    "on the add tile: to the end",
  );
  assert.equal(dropPlan(rows, from("b"), "r1", "b"), null, "onto itself");
  assert.equal(
    dropPlan(rows, from("b"), "r1", "c"),
    null,
    "before its own next stop: no change",
  );
  assert.equal(dropPlan(rows, from("d"), "r1", null), null, "last to the end");
  assert.equal(dropPlan(rows, from("a"), "r1", "z"), null, "an unknown target");
  assert.equal(dropPlan(rows, from("a"), "r9", null), null, "an unknown route");
  assert.equal(
    dropPlan(rows, { route: "r1", key: "z" }, "r1", "a"),
    null,
    "a stop the line does not have",
  );
});

test("a drop onto another route adds the scene there, unless that route already stops at it", () => {
  const rows = editRows();
  assert.deepEqual(dropPlan(rows, { route: "r1", key: "a" }, "r2", "c"), {
    kind: "add",
    route: "r2",
    key: "a",
    at: 0,
  });
  assert.deepEqual(dropPlan(rows, { route: "r1", key: "d" }, "r2", null), {
    kind: "add",
    route: "r2",
    key: "d",
    at: 1,
  });
  assert.equal(
    dropPlan(rows, { route: "r2", key: "c" }, "r1", "a"),
    null,
    "r1 already stops at c",
  );
  assert.equal(dropPlan(rows, { route: "r1", key: "a" }, "r2", "z"), null);
});

test("Alt with an arrow moves the stop one place, never past either end", () => {
  const [r1, r2] = editRows();
  assert.deepEqual(nudgePlan(r1, "b", 1), {
    kind: "move",
    route: "r1",
    stop: "b",
    to: 2,
  });
  assert.deepEqual(nudgePlan(r1, "b", -1), {
    kind: "move",
    route: "r1",
    stop: "b",
    to: 0,
  });
  assert.equal(nudgePlan(r1, "a", -1), null, "first stop, earlier");
  assert.equal(nudgePlan(r1, "d", 1), null, "last stop, later");
  assert.equal(nudgePlan(r1, "e", 1), null, "not on the line");
  assert.equal(nudgePlan(r2, "c", 1), null, "a route's only stop");
});

test("a scene's use: its 1-based place on each route, and a route's only stop", () => {
  const rows = editRows();
  assert.deepEqual(sceneUse(rows, "c"), [
    { route: "r1", title: "Route r1", position: 3, only: false },
    { route: "r2", title: "Short", position: 1, only: true },
  ]);
  assert.deepEqual(sceneUse(rows, "a"), [
    { route: "r1", title: "Route r1", position: 1, only: false },
    { route: "r2", title: "Short", position: null, only: false },
  ]);
  assert.deepEqual(
    sceneUse(rows, "e").map((use) => use.position),
    [null, null],
    "a scene on no route",
  );
});

test("the Edit label names the scene's kind; a linked section is Edit section", () => {
  assert.deepEqual(
    [
      "slide",
      "diagram",
      "demo",
      "document-excerpt",
      "illustration",
      "chart",
      "image",
      "video",
      null,
    ].map((type) => editSceneLabel(type)),
    [
      "Edit slide",
      "Edit diagram",
      "Edit demo",
      "Edit excerpt",
      "Edit illustration",
      "Edit chart",
      "Edit image",
      "Edit video",
      "Edit scene",
    ],
  );
  assert.equal(editSceneLabel("slide", true), "Edit section");
  assert.equal(editSceneLabel(null, true), "Edit section");
});

test("the in-place prompt shows for an empty text or a raw template token, never for real text", () => {
  for (const value of [null, undefined, "", "   ", "{{ title }}", "{{title}}"])
    assert.equal(needsPrompt(value), true, JSON.stringify(value));
  for (const value of ["From data to decisions", "A story about {braces}"])
    assert.equal(needsPrompt(value), false, value);
});

test("page checks as Done's problems: the sentence is the message, the code stays data, L-001 is the workspace's, and the page supersedes the saved story-stage copies", () => {
  const fix = { label: "Take it off every route", run() {} };
  const checks = [
    {
      id: "a",
      code: "L-413",
      sentence: "Intro is hidden.",
      sceneId: "s1",
      fix,
    },
    {
      id: "b",
      code: "L-007",
      sentence: "A transition is not offered.",
      sceneId: null,
      fix: null,
      severity: "error",
    },
    {
      id: "c",
      code: "L-001",
      sentence: "Front matter.",
      sceneId: null,
      fix: null,
    },
  ];
  const page = pageProblems(checks);
  assert.deepEqual(
    page.issues.map((i) => [i.code, i.message, i.severity, i.range]),
    [
      ["L-413", "Intro is hidden.", "warning", undefined],
      ["L-007", "A transition is not offered.", "error", undefined],
    ],
  );
  assert.equal(page.checkOf(page.issues[0]), checks[0]);
  assert.equal(
    page.checkOf({ ...page.issues[0] }),
    undefined,
    "by identity only",
  );
  const saved = (code) => ({
    stage: "dialect",
    path: "",
    code,
    message: "x",
    severity: "warning",
  });
  assert.equal(
    page.supersedes(saved("L-402")),
    true,
    "the story stage is the page's",
  );
  assert.equal(page.supersedes(saved("L-007")), true, "a code the page shows");
  assert.equal(
    page.supersedes(saved("L-001")),
    false,
    "front matter is the workspace's",
  );
  assert.equal(
    page.supersedes(saved("L-312")),
    false,
    "a slide's reference check stays",
  );
  assert.equal(page.supersedes(page.issues[0]), false, "never its own");
});

test("choosing a check selects its scene: on the main route, else the first route with it, else its Scenes card", () => {
  const rows = [
    { id: "r1", main: false, frames: [{ key: "a" }, { key: "b" }] },
    { id: "r2", main: true, frames: [{ key: "b" }] },
  ];
  const groups = [{ cards: [{ key: "a" }, { key: "b" }, { key: "spare" }] }];
  assert.deepEqual(checkSelection(rows, groups, "b"), {
    tab: "routes",
    route: "r2",
    key: "b",
  });
  assert.deepEqual(checkSelection(rows, groups, "a"), {
    tab: "routes",
    route: "r1",
    key: "a",
  });
  assert.deepEqual(checkSelection(rows, groups, "spare"), {
    tab: "scenes",
    route: null,
    key: "spare",
  });
  assert.equal(checkSelection(rows, groups, "gone"), null);
  assert.equal(checkSelection(rows, groups, null), null);
});

test("Done's one list: every publisher of a document, each issue once, revealed and fixed by its own publisher", async () => {
  const { mergeProblems } = await server.ssrLoadModule(
    `${rootPath}src/shell/edit-problems-store.ts`,
  );
  const issue = (code, message) => ({
    stage: "dialect",
    path: "",
    code,
    message,
    severity: "warning",
  });
  const front = issue("L-001", "front");
  const stale = issue("L-413", "stale");
  const live = issue("L-413", "live");
  const calls = [];
  const workspace = {
    path: "/s",
    issues: [front, stale],
    reveal: (i) => calls.push(["ws", i.message]),
  };
  const fix = { label: "Fix", run() {} };
  const page = {
    path: "/s",
    issues: [live],
    reveal: (i) => calls.push(["page", i.message]),
    fixOf: (i) => (i === live ? fix : null),
    supersedes: (i) => i !== live && i.code === "L-413",
  };
  assert.equal(mergeProblems([]), null);
  assert.equal(mergeProblems([workspace]), workspace, "one publisher as it is");
  const merged = mergeProblems([workspace, page]);
  assert.deepEqual(merged.issues, [front, live]);
  merged.reveal(front);
  merged.reveal(live);
  assert.deepEqual(calls, [
    ["ws", "front"],
    ["page", "live"],
  ]);
  assert.equal(merged.fixOf(live), fix);
  assert.equal(merged.fixOf(front), null);
});

test("a route's audience line lowers its first letter, but not an acronym's", () => {
  const meta = (audience) => routeMeta({ audience, scenes: 2, detours: 0 });
  assert.equal(meta("Steering committee"), "For steering committee · 2 scenes");
  assert.equal(meta("CFO"), "For CFO · 2 scenes");
  assert.equal(meta("IT team"), "For IT team · 2 scenes");
  assert.equal(meta("A"), "For a · 2 scenes");
});

test("reading and Edit group the Scenes tab by section id: two sections sharing a title stay two", () => {
  const sections = [
    {
      kind: "owned",
      id: "sec-a",
      title: "Context",
      scenes: ["a"],
      details: ["b"],
    },
    { kind: "linked", id: "sec-l", title: "Shared" },
    {
      kind: "owned",
      id: "sec-c",
      title: "Context",
      scenes: ["c"],
      details: [],
    },
    { kind: "owned", id: "sec-u", title: null, scenes: ["d"], details: [] },
  ];
  const groups = ownSceneGroups(sections);
  assert.deepEqual(groups, [
    { id: "sec-a", title: "Context", scenes: ["a", "b"] },
    { id: "sec-c", title: "Context", scenes: ["c"] },
  ]);
  const map = mapOf(
    [route("r", ["a", "b", "c"])],
    [column("a", 0), column("b", 1), column("c", 2)],
  );
  const drawn = sceneGroups(
    model(
      ["a", "b", "c"].map((k) => scene(k)),
      { groups },
    ),
    map,
  ).filter((g) => g.title === "Context");
  assert.deepEqual(
    drawn.map((g) => g.cards.map((c) => c.key)),
    [["a", "b"], ["c"]],
  );
});
