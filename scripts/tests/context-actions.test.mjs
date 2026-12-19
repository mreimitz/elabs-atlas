// DG-206: the right-click menu's registry orders the groups edit, comment, link and hides the
// actions whose `when` is false; the resolver names diagram elements by their rendered id; and
// `&focus=<elementId>` is part of a diagram's address.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
globalThis.localStorage = {
  getItem: () => null,
  setItem() {},
  removeItem() {},
};
globalThis.window = {
  location: { hash: "#home", pathname: "/", search: "" },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({ matches: false }),
};
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const actions = await load("src/interaction/context-actions.ts");
const targets = await load("src/interaction/context-targets.ts");
const hash = await load("src/routes/use-hash.ts");

const node = { kind: "node", id: "api", label: "API" };
const sheet = { kind: "sheet", label: "Sheet" };
const action = (id, group, extra = {}) => ({
  id,
  group,
  label: id,
  run() {},
  ...extra,
});

test("groups are drawn in the order edit, comment, link, whatever the registration order", () => {
  const grouped = actions.groupContextActions(
    [
      action("copy", "link"),
      action("comment", "comment"),
      action("rename", "edit"),
      action("mark", "comment"),
    ],
    node,
  );
  assert.deepEqual(
    grouped.map((entry) => [entry.group, entry.actions.map((a) => a.id)]),
    [
      ["edit", ["rename"]],
      ["comment", ["comment", "mark"]],
      ["link", ["copy"]],
    ],
  );
});

test("an action whose `when` is false is hidden, and a group left empty disappears", () => {
  const grouped = actions.groupContextActions(
    [
      action("copy", "link", { when: (t) => t.id !== undefined }),
      action("comment", "comment", { when: () => false }),
      action("always", "edit"),
    ],
    sheet,
  );
  assert.deepEqual(
    grouped.map((entry) => entry.group),
    ["edit"],
  );
  assert.deepEqual(
    actions
      .groupContextActions(
        [action("copy", "link", { when: (t) => t.id !== undefined })],
        node,
      )
      .map((entry) => entry.group),
    ["link"],
  );
});

test("registering adds an action, the same id replaces it, and the removal takes it out", () => {
  const off = actions.registerContextAction(action("x", "comment"));
  actions.registerContextAction(action("x", "link"));
  assert.deepEqual(
    actions.contextActionsFor(node).map((entry) => entry.group),
    ["link"],
  );
  off();
  // Removing the replaced action is a no-op: the replacement stays registered.
  assert.equal(actions.contextActionsFor(node).length, 1);
});

const dom = new JSDOM(`<body>
<div class="react-flow__node react-flow__node-arch/zone" data-id="vpc"><span id="zone-inner"></span>
  <div class="react-flow__node" data-id="api"><b id="api-inner"></b></div></div>
<div class="react-flow__edge" data-id="f1"><path id="edge-path"></path></div>
<div data-slot="edge-label-cluster" data-edge-id="f1"><button id="edge-label"></button></div>
<div class="react-flow__pane" id="pane"></div></body>`);
const at = (id) => dom.window.document.getElementById(id);
const lookup = (id, edge) =>
  ({
    vpc: { type: "arch/zone", label: "VPC" },
    api: { type: "arch/service", label: "API" },
    f1: { type: "arch/flow", label: "API → DB" },
  })[id] ?? (edge ? undefined : undefined);

test("a node, a flow and a zone resolve by their rendered element id, with their label", () => {
  assert.deepEqual(targets.resolveDiagramTarget(at("api-inner"), lookup), {
    kind: "node",
    id: "api",
    label: "API",
  });
  assert.deepEqual(targets.resolveDiagramTarget(at("edge-path"), lookup), {
    kind: "flow",
    id: "f1",
    label: "API → DB",
  });
  // The flow's label is HTML above the lines and names the same flow.
  assert.equal(targets.resolveDiagramTarget(at("edge-label"), lookup).id, "f1");
  assert.deepEqual(targets.resolveDiagramTarget(at("zone-inner"), lookup), {
    kind: "zone",
    id: "vpc",
    label: "VPC",
  });
  assert.equal(targets.resolveDiagramTarget(at("pane"), lookup).kind, "sheet");
  assert.equal(targets.resolveDiagramTarget(null, lookup).kind, "sheet");
});

test("lanes, steps and messages are told from nodes and flows by their type", () => {
  assert.equal(targets.nodeKind("proc/lane"), "lane");
  assert.equal(targets.nodeKind("proc/step"), "step");
  assert.equal(targets.edgeKind("seq/message"), "message");
  assert.equal(targets.edgeKind("arch/flow"), "flow");
});

test("&focus=<elementId> is read from and written to a diagram's address", () => {
  const id = "11111111-1111-4111-8111-111111111111";
  hash.setManagedRoutes(true);
  const route = hash.parseRoute(`#m/doc/${id}&focus=api%20gw`);
  assert.equal(route.focus, "api gw");
  assert.equal(
    hash.toHash({ kind: "doc", path: route.path, focus: "api gw" }),
    `#m/doc/${id}&focus=api%20gw`,
  );
  assert.equal(hash.parseRoute(`#m/doc/${id}`).focus, undefined);
});

// DG-484 (RS-38 contract 3 section 4): `&find=<words>` beside `focus` and `section`.
test("&find=<words> round-trips on a document and a story address", () => {
  const id = "11111111-1111-4111-8111-111111111111";
  hash.setManagedRoutes(true);
  const doc = hash.parseRoute(
    `#m/doc/${id}&section=overview&find=disaster+recovery`,
  );
  assert.deepEqual(doc.find, ["disaster", "recovery"]);
  assert.equal(doc.section, "overview");
  assert.deepEqual(hash.parseRoute(hash.toHash(doc)), doc);
  const focus = hash.parseRoute(`#m/doc/${id}&focus=api&find=gate%2Bway`);
  assert.deepEqual(focus.find, ["gate+way"]);
  assert.match(hash.toHash(focus), /&find=gate%2Bway$/);
  const story = hash.parseRoute(`#story/${id}/intro&find=sovereign`);
  assert.equal(story.kind, "story");
  assert.deepEqual(story.find, ["sovereign"]);
  assert.equal(hash.toHash(story), `#story/${id}/intro&find=sovereign`);
  // Folded as the search folds: case and accents go.
  assert.deepEqual(hash.parseRoute(`#m/doc/${id}&find=Caf%C3%A9`).find, [
    "cafe",
  ]);
});

test("&find= keeps its bounds: 16 words, 200 characters; malformed is dropped, the link opens", () => {
  const id = "11111111-1111-4111-8111-111111111111";
  hash.setManagedRoutes(true);
  const sixteen = Array.from({ length: 16 }, (_, i) => `w${i}`).join("+");
  assert.equal(hash.parseRoute(`#m/doc/${id}&find=${sixteen}`).find.length, 16);
  for (const bad of [
    `${sixteen}+w16`, // 17 words
    "a".repeat(201), // over 200 characters
    "%E0%A4%A", // not decodable
    "a++b", // an empty word
    "", // nothing
  ]) {
    const route = hash.parseRoute(`#m/doc/${id}&focus=api&find=${bad}`);
    assert.equal(route.kind, "doc", bad);
    assert.equal(route.path, `atlas:managed:${id}`, bad);
    assert.equal(route.focus, "api", bad);
    assert.equal(route.find, undefined, bad);
  }
  assert.equal(
    hash.parseRoute(`#m/doc/${id}&find=${"a".repeat(200)}`).find[0].length,
    200,
  );
  // A route whose words break a bound writes no `find` at all.
  const many = Array.from({ length: 17 }, (_, i) => `w${i}`);
  assert.equal(
    hash.toHash({ kind: "doc", path: `atlas:managed:${id}`, find: many }),
    `#m/doc/${id}`,
  );
});

test("a link without &find= is unchanged and carries no words", () => {
  const id = "11111111-1111-4111-8111-111111111111";
  hash.setManagedRoutes(true);
  for (const link of [
    `#m/doc/${id}`,
    `#m/doc/${id}&focus=api%20gw`,
    `#m/doc/${id}&section=overview`,
    `#story/${id}/intro`,
  ]) {
    const route = hash.parseRoute(link);
    assert.equal(route.find, undefined, link);
    assert.equal(hash.toHash(route), link);
  }
});

// A link's selection and frame are reset again after the first apply (document navigation, a
// layout re-run): the focus settler re-applies until both held for two frames in a row.
const focusOnOpen = await load("src/interaction/use-focus-on-open.ts");

function fakeEnv(overrides = {}) {
  const state = {
    time: 0,
    selected: null,
    framed: false,
    applied: 0,
    input: -Infinity,
  };
  const graph = {
    nodes: [{ id: "browser" }],
    edges: [{ id: "a->b", source: "a", target: "b" }],
  };
  const env = {
    now: () => state.time,
    graph: () => graph,
    layoutReady: () => true,
    selectedId: () => state.selected,
    framed: () => state.framed,
    apply: () => {
      state.applied += 1;
      state.selected = "browser";
      state.framed = true;
    },
    lastInput: () => state.input,
    ...overrides,
  };
  return { env, state };
}

test("the focus settler applies again when the selection is reset after the first apply", () => {
  const { env, state } = fakeEnv();
  const step = focusOnOpen.createFocusSettler("browser", env);
  assert.equal(step(), "wait"); // applied
  assert.equal(state.applied, 1);
  state.selected = null; // settleForDocument / a layout re-run undoes it
  state.framed = false;
  assert.equal(step(), "wait");
  assert.equal(state.applied, 2, "applied a second time");
  assert.equal(step(), "wait"); // held one frame
  assert.equal(step(), "done"); // held two frames
  assert.equal(state.applied, 2);
});

test("the focus settler waits for an id the graph does not have yet, by time not frames", () => {
  let present = false;
  const { env, state } = fakeEnv({
    graph: () => ({ nodes: present ? [{ id: "browser" }] : [], edges: [] }),
  });
  const step = focusOnOpen.createFocusSettler("browser", env);
  for (let frame = 0; frame < 2000; frame++) {
    state.time += 1; // 2 s of thousands of frames: still inside the budget
    assert.equal(step(), "wait");
  }
  present = true;
  step();
  assert.equal(state.applied, 1);
  assert.equal(step(), "wait");
  assert.equal(step(), "done");
});

test("the focus settler gives up for an id that never appears", () => {
  const { env, state } = fakeEnv({ graph: () => ({ nodes: [], edges: [] }) });
  const step = focusOnOpen.createFocusSettler("missing", env, 100);
  assert.equal(step(), "wait");
  state.time = 101;
  assert.equal(step(), "gave-up");
  assert.equal(state.applied, 0);
});

// Review fix (DG-206 log, 2026-10-25): a person's click inside the settle window changes the
// selection the way a reset does; the settler must stop on it and leave the person's change.
test("the focus settler stops on a person's click after the first apply and keeps their change", () => {
  const { env, state } = fakeEnv();
  const step = focusOnOpen.createFocusSettler("browser", env);
  assert.equal(step(), "wait"); // applied at time 0
  assert.equal(state.applied, 1);
  state.time = 5;
  state.input = 5; // the person clicks the empty sheet: the selection goes, as in a reset
  state.selected = null;
  state.framed = false;
  assert.equal(step(), "stopped");
  assert.equal(state.applied, 1, "not applied again over the person's click");
  assert.equal(state.selected, null);
});

test("input before the first apply does not stop the settler", () => {
  const { env, state } = fakeEnv();
  state.input = 0; // the click that opened the link, or one while the diagram loads
  state.time = 1;
  const step = focusOnOpen.createFocusSettler("browser", env);
  assert.equal(step(), "wait");
  assert.equal(state.applied, 1);
  assert.equal(step(), "wait");
  assert.equal(step(), "done");
});

test("DG-229: a story entry applies to story targets only, and no other entry applies to them", () => {
  const list = [
    action("copy-link", "link"),
    action("mark-area", "comment"),
    action("board-comment", "comment", { board: true }),
    action("story-comment", "comment", { story: true }),
  ];
  const ids = (target) =>
    actions
      .groupContextActions(list, target)
      .flatMap((entry) => entry.actions.map((a) => a.id));
  for (const kind of [
    "story-slide",
    "story-element",
    "story-scene",
    "story-connection",
  ]) {
    assert.equal(targets.isStoryTarget({ kind }), true, kind);
    assert.deepEqual(ids({ kind, label: "Scene" }), ["story-comment"], kind);
  }
  assert.deepEqual(ids(node), ["mark-area", "copy-link"]);
  assert.deepEqual(ids({ kind: "board-canvas", label: "Board" }), [
    "board-comment",
  ]);
  assert.equal(targets.isStoryTarget(node), false);
});
