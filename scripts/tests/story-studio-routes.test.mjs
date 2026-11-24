/**
 * DG-293 S5: the route plans and the connection panel (mounted in jsdom over a page text store).
 *
 * - Criterion 11 (through the route plans; DG-413 milestone 7 removed the panel's list editor):
 *   a second named route that shares four scenes with the default route, essential and optional
 *   stops, set as the main path and back; the source differs only in the route list and the
 *   default flag lines.
 * - The connection panel edits a connection's kind and label; an Explore connection needs a label,
 *   said in plain words, and kind and label are written together.
 * - DG-365 (RS-32 D6): no Save. A kind clicked is written at once; kinds walked with the arrow keys
 *   are written once, on leaving the kinds or on Enter; the label on leaving it or on Enter; Escape
 *   puts the label back; going away writes a label still typed; read only writes nothing.
 * - The connection panel: keyboard reachable, labelled, no ids in the text, disabled and labelled
 *   when the reader cannot edit. Route names: never an id.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { after, afterEach, test } from "node:test";
import { installDom } from "./helpers/story-studio-dom.mjs";

installDom();
const { ssrTestServer } = await import("./helpers/vite-server.mjs");
const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root, {
  plugins: [
    {
      name: "routes-no-css",
      enforce: "pre",
      resolveId: (id) => (id.endsWith(".css") ? "\0routes-css" : null),
      load: (id) => (id === "\0routes-css" ? "export default '';" : null),
    },
  ],
});
after(() => server.close());
const { act, createElement: h, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");
const {
  addableStops,
  addStopPlan,
  mainPathPlan,
  moveStopPlan,
  newRoutePlan,
  optionalPlan,
  ROUTE_LABELS,
  routeOnlySteps,
  routeRows,
  stopRows,
} = await server.ssrLoadModule("/src/story-studio/route-model.ts");
const { STUDIO_TABS } = await server.ssrLoadModule(
  "/src/story-studio/story-studio.tsx",
);
const { ConnectionPanel, connectionPanel, withConnectionPanel } =
  await server.ssrLoadModule("/src/story-studio/connection-panel.tsx");
const { readStudio } = await server.ssrLoadModule(
  "/src/story-studio/studio-model.ts",
);
const { applyStoryOperations } = await server.ssrLoadModule(
  "/src/spec/story-ops/story-ops.ts",
);
const { slotDrop } = await server.ssrLoadModule(
  "/src/story-studio/map-drop.ts",
);

const MIXED = readFileSync(
  new URL("../../tests/fixtures/stories/minimal-mixed.md", import.meta.url),
  "utf8",
);
const SLIDES_ONLY = readFileSync(
  new URL("../../tests/fixtures/stories/slides-only.md", import.meta.url),
  "utf8",
);
const ID = /\b(?:rt|s|sc|se|cn|bt)-[a-z0-9]/;

let mounted = null;
afterEach(async () => {
  if (mounted) {
    await act(async () => mounted.unmount());
    mounted.host.remove();
    mounted = null;
  }
});

/** Mounts `Panel` over a text store; every applied change is kept in `page.writes`. */
async function mount(Panel, text, { selection = null, editable = true } = {}) {
  const page = { text, writes: [], said: [] };
  function Host() {
    const [current, setCurrent] = useState(text);
    page.text = current;
    const context = {
      path: "/stories/routes",
      text: current,
      model: readStudio(current),
      editable,
      selection,
      apply(operations) {
        const result = applyStoryOperations(page.text, operations);
        if (!result.ok) return false;
        page.writes.push(result.text);
        setCurrent(result.text);
        return true;
      },
      propose: () => false,
      select() {},
      open() {},
      announce: (message) => page.said.push(message),
    };
    return h(Panel, { context });
  }
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      h(ThemeProvider, { storageKey: null, motionStorageKey: null }, h(Host)),
    ),
  );
  mounted = root;
  mounted.host = host;
  return { page, host };
}

// jsdom lacks the pointer-capture and scroll calls Radix Select makes.
for (const name of ["hasPointerCapture"])
  window.HTMLElement.prototype[name] ??= () => false;
for (const name of ["setPointerCapture", "releasePointerCapture"])
  window.HTMLElement.prototype[name] ??= () => {};

const $ = (host, selector) => host.querySelector(selector);
const all = (host, selector) => [...host.querySelectorAll(selector)];
async function click(target) {
  await act(async () => {
    target.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true }),
    );
  });
}
async function type(field, value) {
  await act(async () => {
    const proto =
      field.tagName === "SELECT"
        ? window.HTMLSelectElement.prototype
        : window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(field, value);
    field.dispatchEvent(
      new Event(field.tagName === "SELECT" ? "change" : "input", {
        bubbles: true,
      }),
    );
  });
}
async function key(target, name) {
  await act(async () => {
    target.focus();
    target.dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key: name,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  // Radix moves the focus (and checks the radio) on a later tick.
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
}
/** Leaves a control: React's onBlur listens to focusout; nothing inside takes the focus. */
async function leave(target) {
  await act(async () => {
    target.dispatchEvent(
      new window.FocusEvent("focusout", { bubbles: true, relatedTarget: null }),
    );
  });
}

/** Lines that differ between two sources (longest common subsequence), plus the first change. */
function lineDiff(before, after_) {
  const a = before.split("\n");
  const b = after_.split("\n");
  const table = Array.from({ length: a.length + 1 }, () =>
    new Array(b.length + 1).fill(0),
  );
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      table[i][j] =
        a[i] === b[j]
          ? table[i + 1][j + 1] + 1
          : Math.max(table[i + 1][j], table[i][j + 1]);
  const removed = [];
  const added = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      i++;
      j++;
    } else if (
      j < b.length &&
      (i === a.length || table[i][j + 1] >= table[i + 1][j])
    )
      added.push(b[j++]);
    else removed.push(a[i++]);
  }
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  return { start, removed, added };
}
const routeOf = (text, id) =>
  readStudio(text).story.routes.find((r) => r.id === id);
const accessibleName = (el) =>
  el.getAttribute("aria-label") ||
  el.textContent.trim() ||
  (el.id && document.querySelector(`label[for="${el.id}"]`)?.textContent) ||
  el.closest("label")?.textContent.trim() ||
  "";

// DG-413 milestone 7: the panel's list editor is gone (routes are built on the map). Its criterion
// 11 tests keep every assertion about the source; their entry point is now the route plans the
// panel ran (`route-model.ts`), each applied as one change, as the panel applied it.

/** A text store driven by route plans: each plan is one apply (one Undo), then its sentence. */
function plans(text) {
  const page = { text, writes: [], said: [] };
  page.model = () => readStudio(page.text);
  page.run = (plan) => {
    assert.ok(plan && typeof plan === "object", `a plan, not ${plan}`);
    const result = applyStoryOperations(page.text, plan.operations);
    assert.equal(result.ok, true, "the plan applies");
    page.text = result.text;
    page.writes.push(result.text);
    page.said.push(plan.done);
  };
  return page;
}
const routeIdOf = (model, name) =>
  routeRows(model).find((r) => r.name === name)?.id;
const stopIdOf = (model, routeId, title) =>
  stopRows(model, routeId).find((s) => s.title === title)?.id;

test("criterion 11: a second route sharing four scenes, optional stops, main path set and back; only the route lines change", () => {
  const page = plans(MIXED);
  assert.deepEqual(
    routeRows(page.model()).map((r) => r.name),
    ["Technical", "Executive"],
  );

  page.run(newRoutePlan(page.text, page.model(), "Deep dive"));
  assert.equal(page.writes.length, 1, "creating a route is one change");
  const created = page.text;
  const diff = lineDiff(MIXED, created);
  assert.deepEqual(diff.removed, [], "creating removes no line");
  assert.ok(diff.added.length > 0);
  const routesLine = MIXED.split("\n").indexOf("  routes:");
  assert.ok(diff.start > routesLine, "every new line is in the route list");
  const firstRoute = routeOf(created, "rt-tech");
  const second = readStudio(created).story.routes.find(
    (r) => r.title === "Deep dive",
  );
  assert.equal(
    second.stops.filter((s) => firstRoute.stops.includes(s)).length,
    4,
    "the new route shares four scenes with the default route",
  );
  assert.equal(second.default, false);

  // Add the detail to the new route, mark it optional.
  const deep = routeIdOf(page.model(), "Deep dive");
  const detail = addableStops(page.model(), deep).find(
    (s) => s.title === "Detail: lineage",
  );
  assert.ok(detail, "the detail can be added");
  page.run(addStopPlan(page.model(), deep, detail.id));
  let route = readStudio(page.text).story.routes.find(
    (r) => r.title === "Deep dive",
  );
  assert.equal(route.stops.length, 5);
  assert.equal(
    stopIdOf(page.model(), deep, "Detail: lineage"),
    "sc-detail",
    "each stop is named for its scene",
  );
  page.run(optionalPlan(page.model(), deep, "sc-detail", true));
  route = readStudio(page.text).story.routes.find(
    (r) => r.title === "Deep dive",
  );
  assert.deepEqual(route.optional, ["sc-detail"]);
  const withOptional = page.text;
  page.run(optionalPlan(page.model(), deep, "sc-detail", false));
  assert.deepEqual(
    readStudio(page.text).story.routes.find((r) => r.title === "Deep dive")
      .optional,
    [],
    "essential again",
  );
  page.run(optionalPlan(page.model(), deep, "sc-detail", true));
  assert.equal(page.text, withOptional, "optional again is byte-identical");

  // Main path and back.
  const before = page.text;
  page.run(mainPathPlan(page.model(), deep));
  const flipped = page.text;
  assert.equal(readStudio(flipped).story.defaultRoute, second.id);
  const flip = lineDiff(before, flipped);
  assert.deepEqual(flip.removed, ["      default: true"]);
  assert.deepEqual(flip.added, ["      default: true"]);
  assert.match(page.said.at(-1), /^Deep dive is now the default route\.$/);

  page.run(mainPathPlan(page.model(), "rt-tech"));
  assert.equal(
    page.text,
    before,
    "setting the old main path again restores the bytes",
  );

  // Everything outside the route list is as it was: the whole edit is one insertion in it.
  const total = lineDiff(MIXED, page.text);
  assert.deepEqual(total.removed, []);
  assert.ok(total.start > routesLine);
  assert.equal(
    page.text.split("\n").slice(0, routesLine).join("\n"),
    MIXED.split("\n").slice(0, routesLine).join("\n"),
    "the source above the route list is untouched",
  );
});

test("criterion 11 and map round 2 M2: a default-route stop moved earlier writes a map drop's bytes, the main line follows; moving back restores the bytes", () => {
  const page = plans(MIXED);
  const start = MIXED;
  const model = page.model();
  const demo = stopIdOf(model, "rt-tech", "The live app");
  assert.ok(demo, "found by the scene title");
  assert.equal(
    moveStopPlan(
      model,
      "rt-tech",
      stopIdOf(model, "rt-tech", "A minimal mixed story"),
      -1,
      start,
    ),
    null,
    "no earlier at the first stop",
  );
  assert.equal(
    moveStopPlan(
      model,
      "rt-tech",
      stopIdOf(model, "rt-tech", "Thank you"),
      1,
      start,
    ),
    null,
    "no later at the last stop",
  );
  page.run(moveStopPlan(model, "rt-tech", demo, -1, page.text));
  assert.equal(page.writes.length, 1, "one undo step");
  const after = readStudio(page.text).story;
  assert.deepEqual(after.routes.find((r) => r.id === "rt-tech").stops, [
    "s-open",
    "sc-demo",
    "sc-arch",
    "s-end",
  ]);
  // M2: the bytes a map drop of The live app into stop 2 writes (map-drop.ts slotDrop, which
  // follows the main line), so a move by plan and the map never disagree.
  const drop = slotDrop(readStudio(start), start, "sc-demo", 1);
  assert.equal(drop.kind, "propose");
  assert.equal(page.text, applyStoryOperations(start, drop.operations).text);
  // The main line stays solid: each consecutive pair of the default route is one continue.
  const stops = ["s-open", "sc-demo", "sc-arch", "s-end"];
  for (let i = 0; i + 1 < stops.length; i += 1)
    assert.ok(
      after.connections.some(
        (c) =>
          c.meaning === "continue" &&
          c.from === stops[i] &&
          c.to === stops[i + 1],
      ),
      `${stops[i]} continues to ${stops[i + 1]}`,
    );
  // The lines changed are the stops and the main line's connections, nothing else.
  const diff = lineDiff(start, page.text);
  assert.ok(
    diff.removed.includes("      stops: [s-open, sc-arch, sc-demo, s-end]"),
  );
  assert.ok(
    diff.added.includes("      stops: [s-open, sc-demo, sc-arch, s-end]"),
  );
  for (const line of [...diff.removed, ...diff.added])
    assert.match(line, /^ {6}(stops|to|label): /, line);
  assert.match(page.said.at(-1), /^Moved The live app to stop 2 of 4\.$/);
  page.run(moveStopPlan(page.model(), "rt-tech", demo, 1, page.text));
  assert.equal(page.text, start, "moving back restores the exact bytes");
});

// Regression guard (passes on the base too): the default-route fix must leave other routes
// writing only their own stop lines.
test("criterion 11: a stop moved on a route that is not the default changes only that route's stop lines", () => {
  const page = plans(MIXED);
  const start = MIXED;
  const exec = routeIdOf(page.model(), "Executive");
  const end = stopIdOf(page.model(), exec, "Thank you");
  page.run(moveStopPlan(page.model(), exec, end, -1, page.text));
  assert.equal(page.writes.length, 1, "one undo step");
  const diff = lineDiff(start, page.text);
  assert.deepEqual(diff.removed, ["      stops: [s-open, s-end]"]);
  assert.deepEqual(diff.added, ["      stops: [s-end, s-open]"]);
  page.run(moveStopPlan(page.model(), exec, end, 1, page.text));
  assert.equal(page.text, start, "moving back restores the exact bytes");
});

test("routes: a step between stops with no connection is a route step", () => {
  assert.equal(
    routeOnlySteps(readStudio(MIXED), "rt-tech").size,
    0,
    "all steps are connected",
  );
  const cut = applyStoryOperations(MIXED, [
    { op: "deleteConnection", id: "cn-demo" },
  ]);
  assert.equal(cut.ok, true);
  assert.deepEqual(
    [...routeOnlySteps(readStudio(cut.text), "rt-tech")],
    [1],
    "after the second stop, between the architecture and the live app",
  );
  assert.equal(ROUTE_LABELS.routeStep, "Route step, no connection on the map");
});

test("routes: Main for the default route, never an id", () => {
  const rows = routeRows(readStudio(MIXED));
  for (const row of rows) assert.doesNotMatch(row.name, ID);
  assert.ok(rows.find((r) => r.main && r.name === "Technical"));
  // The default route without a title is called Main.
  const untitled = routeRows(
    readStudio(MIXED.replace("      title: Technical\n", "")),
  );
  assert.equal(untitled.find((r) => r.main).name, "Main");
  for (const row of untitled) assert.doesNotMatch(row.name, /rt-/);
});

test("routes: a slides-only story's route is made by the compiler; a missing name is explained", () => {
  const model = readStudio(SLIDES_ONLY);
  assert.ok(routeRows(model).every((r) => r.implicit));
  assert.match(newRoutePlan(SLIDES_ONLY, model, ""), /Give the route a name/);
});

test("routes: a duplicate name is refused in words", () => {
  assert.match(
    newRoutePlan(MIXED, readStudio(MIXED), "executive"),
    /already has this name/,
  );
});

test("DG-413 milestone 7: the studio has no Routes panel; the list editor is gone", () => {
  assert.equal(
    existsSync(
      new URL("../../src/story-studio/route-editor.tsx", import.meta.url),
    ),
    false,
    "the route editor panel is deleted",
  );
  assert.ok(!STUDIO_TABS.includes("routes"), "the shell has no Routes tab");
  const hosted = readFileSync(
    new URL("../../src/managed/story-studio-extensions.tsx", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(hosted, /routesPanel|route-editor/, "none registered");
});

// ---------------------------------------------------------------------------------------------
// The connection panel

test("connection panel: the kind and the label of an Explore connection change; the source differs in those lines only", async () => {
  const { host, page } = await mount(ConnectionPanel, MIXED, {
    selection: "cn-detail",
  });
  assert.match(host.textContent, /From The architecture to Detail: lineage/);
  assert.doesNotMatch(host.textContent, ID);
  const radios = all(host, '[data-slot="connection-kind"] [role="radio"]');
  assert.deepEqual(
    radios.map((r) => r.value),
    ["continue", "explore", "goto"],
  );
  assert.equal(radios[1].getAttribute("aria-checked"), "true");
  assert.deepEqual(
    all(host, '[data-slot="connection-kind"] label').map(
      (l) => l.querySelector("span").textContent,
    ),
    ["Continue", "Explore", "Go to"],
  );
  await click(radios[2]);
  assert.equal(
    page.writes.length,
    1,
    "DG-365: choosing a kind is one change, made at once",
  );
  assert.deepEqual(lineDiff(MIXED, page.text), {
    start: lineDiff(MIXED, page.text).start,
    removed: ["      meaning: explore"],
    added: ["      meaning: goto"],
  });
  assert.match(page.said.at(-1), /now Go to/);

  const field = $(host, "input[id]");
  await type(field, "Where the data comes from");
  assert.equal(page.writes.length, 1, "typing writes nothing yet");
  await key(field, "Enter");
  assert.equal(page.writes.length, 2, "Enter writes the label as one change");
  const diff = lineDiff(MIXED, page.text);
  assert.equal(diff.removed.length, 2);
  assert.equal(diff.added.length, 2);
  assert.match(
    page.text,
    /label: Where the data comes from|label: "Where the data comes from"/,
  );
});

test("connection panel: arrow keys through the kinds commit nothing; leaving the kinds or Enter commits once", async () => {
  const { host, page } = await mount(ConnectionPanel, MIXED, {
    selection: "cn-detail",
  });
  const radios = all(host, '[data-slot="connection-kind"] [role="radio"]');
  await key(radios[1], "ArrowDown");
  await key(document.activeElement, "ArrowDown");
  await key(document.activeElement, "ArrowUp");
  assert.equal(page.writes.length, 0, "arrow keys create no undo step");
  await key(document.activeElement, "ArrowDown");
  const picked = all(host, '[data-slot="connection-kind"] [role="radio"]').find(
    (r) => r.getAttribute("aria-checked") === "true",
  );
  assert.equal(picked.value, "continue");
  assert.equal(page.writes.length, 0);
  await leave(document.activeElement);
  assert.equal(
    page.writes.length,
    1,
    "leaving the kinds is exactly one undo step",
  );
  assert.equal(
    readStudio(page.text).story.connections.find((c) => c.id === "cn-detail")
      .meaning,
    "continue",
  );
  await key(document.activeElement, "ArrowDown");
  assert.equal(page.writes.length, 1, "an arrow key writes nothing");
  await key(document.activeElement, "Enter");
  assert.equal(page.writes.length, 2, "Enter is exactly one undo step");
  assert.equal(
    readStudio(page.text).story.connections.find((c) => c.id === "cn-detail")
      .meaning,
    "explore",
  );
});

test("connection panel: an Explore connection needs a label; kind and label are written together", async () => {
  const { host, page } = await mount(ConnectionPanel, MIXED, {
    selection: "cn-end",
  });
  const explore = all(host, '[data-slot="connection-kind"] [role="radio"]')[1];
  await click(explore);
  assert.equal(page.writes.length, 0, "nothing is written without a label");
  const alert = $(host, '[role="alert"]');
  assert.match(alert.textContent, /needs a label/);
  assert.doesNotMatch(alert.textContent, ID);
  const field = $(host, "input[id]");
  assert.equal(field.getAttribute("aria-invalid"), "true");
  assert.ok(field.getAttribute("aria-describedby"));
  await type(field, "A short detour");
  await leave(field);
  assert.equal(page.writes.length, 1, "one change for kind and label");
  const connection = readStudio(page.text).story.connections.find(
    (c) => c.id === "cn-end",
  );
  assert.equal(connection.meaning, "explore");
  assert.equal(connection.label, "A short detour");
  const diff = lineDiff(MIXED, page.text);
  assert.deepEqual(diff.removed, ["      meaning: continue"]);
  assert.equal($(host, '[role="alert"]'), null);
});

test("connection panel: clearing the label of an Explore connection is refused, of a Go to connection allowed", async () => {
  const { host, page } = await mount(ConnectionPanel, MIXED, {
    selection: "cn-detail",
  });
  const field = $(host, "input[id]");
  await type(field, "");
  await leave(field);
  assert.match($(host, '[role="alert"]').textContent, /needs a label/);
  assert.equal(page.writes.length, 0);
  await act(async () => mounted.unmount());
  mounted.host.remove();
  mounted = null;
  const goto = await mount(ConnectionPanel, MIXED, { selection: "cn-short" });
  await type($(goto.host, "input[id]"), "");
  await key($(goto.host, "input[id]"), "Enter");
  assert.equal(goto.page.writes.length, 1);
  assert.doesNotMatch(goto.page.text, /Skip to the summary/);
});

test("connection panel: labelled, keyboard reachable, read-only is disabled and says so, route lines are explained", async () => {
  const { host } = await mount(ConnectionPanel, MIXED, {
    selection: "cn-detail",
  });
  for (const el of all(host, 'button, input:not([aria-hidden="true"])')) {
    assert.ok(accessibleName(el), el.outerHTML.slice(0, 80));
  }
  assert.ok(
    $(host, '[role="radiogroup"][aria-label="Kind of connection"]'),
    "the kinds are a named group",
  );
  assert.equal(
    $(host, "h3").textContent,
    "Connection",
    "the panel has a title",
  );
  assert.equal(
    all(host, 'button[type="submit"]').length,
    0,
    "DG-365: no Save button",
  );
  assert.equal(
    all(host, "button").filter((b) =>
      ["Save", "Save changes", "Discard"].includes(b.textContent.trim()),
    ).length,
    0,
    "no Save or Discard",
  );
  await act(async () => mounted.unmount());
  mounted.host.remove();
  const ro = await mount(ConnectionPanel, MIXED, {
    selection: "cn-detail",
    editable: false,
  });
  assert.match(ro.host.textContent, /view this story but not change it/);
  for (const radio of all(
    ro.host,
    '[data-slot="connection-kind"] [role="radio"]',
  ))
    assert.equal(radio.getAttribute("aria-disabled"), "true");
  assert.equal($(ro.host, "input[id]").readOnly, true);
  assert.equal($(ro.host, 'button[type="submit"]'), null);
  await act(async () => mounted.unmount());
  mounted.host.remove();
  const edge = await mount(ConnectionPanel, MIXED, {
    selection: "route:s-open>sc-arch",
  });
  assert.match(edge.host.textContent, /order of the route, not a connection/);
  assert.equal($(edge.host, "input"), null);
});

test("DG-365: Escape in the label puts its text back and writes nothing; going away writes a label still typed", async () => {
  const first = await mount(ConnectionPanel, MIXED, {
    selection: "cn-detail",
  });
  const field = $(first.host, "input[id]");
  const was = field.value;
  await type(field, "Not this");
  await key(field, "Escape");
  assert.equal(field.value, was, "the label is back");
  await leave(field);
  assert.equal(
    first.page.writes.length,
    0,
    "Escape then leaving writes nothing",
  );
  await type(field, "Where the data comes from");
  assert.equal(first.page.writes.length, 0);
  await act(async () => mounted.unmount());
  mounted.host.remove();
  mounted = null;
  assert.equal(first.page.writes.length, 1, "going away writes the label");
  assert.equal(
    readStudio(first.page.writes[0]).story.connections.find(
      (c) => c.id === "cn-detail",
    ).label,
    "Where the data comes from",
  );
  const ro = await mount(ConnectionPanel, MIXED, {
    selection: "cn-detail",
    editable: false,
  });
  await leave($(ro.host, "input[id]"));
  await key($(ro.host, "input[id]"), "Enter");
  await leave(all(ro.host, '[data-slot="connection-kind"] [role="radio"]')[0]);
  assert.equal(ro.page.writes.length, 0, "read only writes nothing");
});

test("panels: id scene; the scene tab falls back to the base panel for a scene", async () => {
  assert.equal(connectionPanel.id, "scene");
  const base = {
    id: "scene",
    label: "Scene",
    render: () => h("p", { "data-base": "" }, "Scene panel"),
  };
  const composed = withConnectionPanel(base);
  const Panel = ({ context }) => composed.render(context);
  const onScene = await mount(Panel, MIXED, { selection: "sc-arch" });
  assert.ok($(onScene.host, "[data-base]"));
  await act(async () => mounted.unmount());
  mounted.host.remove();
  const onEdge = await mount(Panel, MIXED, { selection: "cn-detail" });
  assert.equal($(onEdge.host, "[data-base]"), null);
  assert.ok($(onEdge.host, '[data-slot="connection-panel"]'));
});
