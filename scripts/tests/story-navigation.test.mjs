/**
 * DG-289a, the story navigation controller (src/story-player/navigation.ts) over manifests
 * compiled from the RS-26 study 2 stories (tests/fixtures/stories/nav/*.manifest.json):
 *
 * - the concept §14 cases that are the controller's (resource lifecycle, permission loss and
 *   demo failure need the scene runtime and are in story-navigation-adapter.test.mjs);
 * - the authoring §7 cases (same section twice, two origins, source scene deleted, nested stack
 *   bounded);
 * - acceptance 2 to 5, and the study 2 walks ported from scripts/spikes/story-nav/.
 *
 * Run: node --test scripts/tests/story-navigation.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const {
  MAX_FRAMES,
  MAX_HISTORY,
  DETOUR_LIMIT_MESSAGE,
  STORY_KEYS,
  UNAVAILABLE_TITLE,
  MANIFEST_RECHECK_MS,
  applyRefetchedManifest,
  createNavigator,
  defaultRouteOrder,
  dropCaptures,
  operationForKey,
  recheckDue,
  validateManifest,
} = (
  await runnerImport(`${root}src/story-player/navigation.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const manifest = (name) =>
  JSON.parse(
    readFileSync(
      `${root}tests/fixtures/stories/nav/${name}.manifest.json`,
      "utf8",
    ),
  );
const navOf = (name) => createNavigator(manifest(name));

const deepFreeze = (value) => {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
};

/**
 * Runs scripted steps. Each step names an operation, an optional argument and capture, and what
 * must hold afterwards: `node`, `beat`, `stack` (origins, innermost last), `restore`, and the
 * Continue `label` shown before a `next`.
 */
function walk(nav, steps) {
  let s = null;
  const states = [];
  steps.forEach((step, index) => {
    const where = `step ${index + 1} (${step.do}${step.arg ? ` ${step.arg}` : ""})`;
    if (step.label) assert.equal(nav.successor(s).label, step.label, where);
    const options = { capture: step.capture };
    if (step.do === "start") s = nav.start(step.arg);
    else if (step.do === "next") s = nav.next(s, options);
    else if (step.do === "explore") s = nav.explore(s, step.arg, options);
    else if (step.do === "return") s = nav.return(s, options);
    else if (step.do === "back") s = nav.back(s);
    else if (step.do === "jump") s = nav.jump(s, step.arg, options);
    else if (step.do === "goTo") s = nav.goTo(s, step.arg, options);
    else if (step.do === "continueMain") s = nav.continueMain(s, options);
    else throw new Error(`unknown step ${step.do}`);
    deepFreeze(s);
    assert.equal(s.node, step.node, where);
    if (step.beat != null) assert.equal(s.beat, step.beat, where);
    if (step.stack)
      assert.deepEqual(
        s.stack.map((f) => f.origin),
        step.stack,
        where,
      );
    if ("restore" in step) assert.deepEqual(s.restore, step.restore, where);
    states.push(s);
  });
  return states;
}

// ---------------------------------------------------------------- concept §14 cases

test("concept §14 linear path: the six main scenes by Continue only, no detail forced", () => {
  const nav = navOf("concept");
  const states = walk(nav, [
    { do: "start", node: "s-open", stack: [] },
    { do: "next", label: "Next scene", node: "s-overview" },
    { do: "next", node: "s-value" },
    { do: "next", node: "s-demo" },
    { do: "next", node: "s-evidence" },
    { do: "next", node: "s-next" },
  ]);
  const end = states.at(-1);
  assert.equal(nav.successor(end).kind, "end");
  assert.equal(nav.next(end), end, "Continue is disabled at the story end");
  assert.ok(!nav.available(end).some((o) => o.op === "continue"));
  assert.deepEqual(nav.progress(end), { visited: 6, total: 6 });
  // The overview offers its details, but only as Explore; Continue never enters them.
  const overview = states[1];
  assert.deepEqual(
    nav.exploreChoices(overview).map((c) => c.edgeId),
    ["cn-arch", "cn-engine"],
  );
  assert.equal(nav.successor(overview).to, "s-value");
});

test("concept §14 nested detail: overview → architecture → security → Return → architecture → Return → overview restores the state", () => {
  const nav = navOf("concept");
  const overviewView = { camera: { x: 10, y: 4, zoom: 1.5 } };
  const archView = { camera: { x: -2, y: 0, zoom: 2 } };
  walk(nav, [
    { do: "start", node: "s-open" },
    { do: "next", node: "s-overview" },
    {
      do: "explore",
      arg: "cn-arch",
      capture: overviewView,
      node: "s-arch",
      stack: ["s-overview"],
    },
    {
      do: "explore",
      arg: "cn-security",
      capture: archView,
      node: "s-security",
      stack: ["s-overview", "s-arch"],
    },
    { do: "return", node: "s-arch", stack: ["s-overview"], restore: archView },
    { do: "return", node: "s-overview", stack: [], restore: overviewView },
    { do: "next", label: "Next scene", node: "s-value" },
  ]);
});

test("concept §14 shared destination (acceptance 2): the demo entered from Architecture returns to Architecture, entered on the main route it continues to Evidence", () => {
  const nav = navOf("concept");
  const states = walk(nav, [
    { do: "start", node: "s-open" },
    { do: "next", node: "s-overview" },
    { do: "explore", arg: "cn-arch", node: "s-arch", stack: ["s-overview"] },
    {
      do: "explore",
      arg: "cn-see-demo",
      capture: { arch: "zoomed" },
      node: "s-demo",
      stack: ["s-overview", "s-arch"],
    },
  ]);
  const asDetour = states.at(-1);
  assert.equal(nav.successor(asDetour).label, "Return to Architecture");
  const back = nav.next(asDetour);
  assert.equal(back.node, "s-arch");
  assert.deepEqual(back.restore, { arch: "zoomed" });

  const onRoute = walk(nav, [
    { do: "start", node: "s-open" },
    { do: "next", node: "s-overview" },
    { do: "next", node: "s-value" },
    { do: "next", node: "s-demo", stack: [] },
  ]).at(-1);
  assert.equal(nav.successor(onRoute).label, "Next scene");
  assert.equal(nav.next(onRoute).node, "s-evidence");
  // The same scene, two visits, two different continuations.
  assert.equal(asDetour.node, onRoute.node);
  assert.notEqual(nav.next(asDetour).node, nav.next(onRoute).node);
});

test("concept §14 actual history (acceptance 3): Back after a Go to restores the previous scene, its detour context and its native capture unchanged", () => {
  const nav = navOf("origins");
  const bView = { camera: { x: 3, zoom: 1.25 }, open: ["panel"] };
  const sideView = { scroll: 120, selection: { id: "n-7" } };
  let s = walk(nav, [
    { do: "start", node: "s-a" },
    { do: "next", node: "s-b" },
    {
      do: "explore",
      arg: "cn-b-side",
      capture: bView,
      node: "s-side",
      stack: ["s-b"],
    },
  ]).at(-1);
  s = nav.goTo(s, "cn-side-end", { capture: sideView });
  assert.equal(s.node, "s-end");
  assert.deepEqual(s.stack, [], "Go to leaves the detour");
  assert.ok(!nav.available(s).some((o) => o.op === "return"));
  assert.ok(nav.available(s).some((o) => o.op === "back"));
  s = nav.back(s);
  assert.equal(s.node, "s-side");
  assert.equal(
    s.restore,
    sideView,
    "the captured object is handed back, not a copy",
  );
  assert.deepEqual(
    s.stack.map((f) => f.origin),
    ["s-b"],
  );
  assert.equal(s.stack[0].capture, bView);
  s = nav.return(s);
  assert.equal(s.node, "s-b");
  assert.equal(s.restore, bView);
});

test("concept §14 deep link (acceptance 4): a detail scene opens with no stack, no history, and only overview and start-main-route", () => {
  for (const [name, hash] of [
    ["branch", "#story/branch/sc-lineage"],
    ["concept", "#story/concept/s-security"],
  ]) {
    const nav = navOf(name);
    const s = nav.enterDeepLink(hash);
    assert.deepEqual([s.stack, s.history, s.entry], [[], [], "deep-link"]);
    assert.deepEqual(
      nav.available(s).map((o) => o.op),
      ["overview", "start-main-route"],
      hash,
    );
    assert.equal(nav.back(s), s, "Back has nowhere to go");
    assert.equal(nav.return(s), s, "Return has nowhere to go");
  }
  // The form is #story/<id>/<scene-id>[/<beat>]; a foreign story or a beat out of range is refused.
  const nav = navOf("branch");
  assert.deepEqual(nav.parseDeepLink("#story/branch/sc-arch/1"), {
    node: "sc-arch",
    beat: 1,
  });
  assert.deepEqual(nav.parseDeepLink("#story/branch/sc-arch/beat-1"), {
    node: "sc-arch",
    beat: 1,
  });
  assert.equal(nav.parseDeepLink("#story/branch/sc-arch/2"), null);
  assert.equal(nav.parseDeepLink("#story/other/sc-arch"), null);
  assert.equal(nav.parseDeepLink("#present/branch/sc-arch"), null);
  assert.equal(nav.parseDeepLink("#story/branch//sc-arch"), null);
  assert.equal(
    nav.hashFor(nav.enterDeepLink("#story/branch/sc-arch/1")),
    "#story/branch/sc-arch/1",
  );
  // Instance paths resolve, and Continue walks the section, then the route.
  const host = navOf("host");
  let s = host.enterDeepLink("#story/host/in-recap/s-why");
  assert.deepEqual(
    host.available(s).map((o) => o.op),
    ["continue", "overview", "start-main-route"],
  );
  s = host.next(host.next(s));
  assert.equal(s.node, "s-close");
  assert.equal(
    host.hashFor({ ...s, node: "in-plat/in-pgov/s-how", beat: 0 }),
    "#story/host/in-plat/in-pgov/s-how",
  );
});

test("concept §14 native interaction: keys stay local while a text field, media, an active canvas or a frame owns focus", () => {
  const arrows = ["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp"];
  const others = [" ", "m", "j", "Home"];
  for (const owner of ["text-field", "media", "frame"])
    for (const key of [...arrows, ...others])
      assert.equal(operationForKey({ key }, owner), null, `${owner} ${key}`);
  // DG-412 reading rule 5: an active canvas (a diagram) lets the four arrows move the story and
  // keeps every other key.
  for (const key of arrows)
    assert.equal(
      operationForKey({ key }, "canvas"),
      operationForKey({ key }, "stage"),
      `canvas ${key}`,
    );
  for (const key of others)
    assert.equal(operationForKey({ key }, "canvas"), null, `canvas ${key}`);
  assert.equal(
    operationForKey({ key: "ArrowRight", altKey: true }, "canvas"),
    null,
  );
  assert.equal(operationForKey({ key: "ArrowRight" }, "stage"), "continue");
  assert.equal(operationForKey({ key: "ArrowRight" }, "chrome"), "continue");
  // A frame keeps Escape as its way out, never the only one (the chrome keeps a visible control).
  assert.equal(operationForKey({ key: "Escape" }, "frame"), "leave-frame");
  assert.equal(operationForKey({ key: "Escape" }, "chrome"), null);
});

test("concept §14 reader comprehension: every scene has an explanation and no presenter note reaches the reader", () => {
  const m = manifest("concept");
  const nav = createNavigator(m);
  assert.deepEqual(validateManifest(m), []);
  for (const scene of m.scenes) {
    const text = nav.describe(scene.id);
    assert.ok(text.explanation.length > 10, scene.id);
    assert.equal(text.explanation, scene.explanation);
    assert.ok(scene.notes, `fixture has notes for ${scene.id}`);
    const shown = JSON.stringify([
      text,
      nav.available(nav.jump(nav.start(), scene.id)),
    ]);
    for (const note of m.scenes.map((x) => x.notes))
      assert.equal(shown.includes(note), false, `${scene.id} shows "${note}"`);
  }
  // A scene without an explanation is reported, so a stale manifest is visible.
  const bare = manifest("host");
  assert.ok(
    validateManifest(bare).some(
      (p) => p.code === "explanation-missing" && p.key === "s-open",
    ),
  );
  // A placeholder explains itself with the author's fallback, never the source's text.
  const restricted = {
    ...m,
    scenes: m.scenes.map((s) =>
      s.id === "s-arch"
        ? { id: "s-arch", status: "restricted", fallback: "Ask for access." }
        : s,
    ),
  };
  assert.deepEqual(createNavigator(restricted).describe("s-arch"), {
    title: UNAVAILABLE_TITLE,
    explanation: "Ask for access.",
    unavailable: true,
  });
});

test("concept §14 stable session: a re-fetched manifest after a republish changes nothing; only access is taken from it", () => {
  const session = deepFreeze(manifest("concept"));
  const republished = structuredClone(session);
  const demo = republished.scenes.find((s) => s.id === "s-demo");
  demo.title = "Demo (v2)";
  demo.revisionId = "demo-r2";
  republished.routes[0].stops = ["s-open", "s-value"];
  republished.connections = [];
  const same = applyRefetchedManifest(session, republished);
  assert.deepEqual(same.revoked, []);
  assert.deepEqual(same.manifest, session);
  const nav = createNavigator(same.manifest);
  assert.equal(nav.title("s-demo"), "Demo");
  assert.equal(nav.next(nav.start()).node, "s-overview");
  // A restriction in the same re-fetch is applied.
  const both = structuredClone(republished);
  both.scenes = both.scenes.map((s) =>
    s.id === "s-value"
      ? { id: "s-value", status: "restricted", fallback: "" }
      : s,
  );
  const applied = applyRefetchedManifest(session, both);
  assert.deepEqual(applied.revoked, ["s-value"]);
  assert.equal(
    applied.manifest.scenes.find((s) => s.id === "s-demo").title,
    "Demo",
  );
});

test("concept §14 authoring parity (authoring side is DG-227's): the controller reads only the manifest's structure, so the same graph in another order walks the same and the same invalid graph is refused the same way", () => {
  const m = manifest("host");
  const shuffled = {
    ...m,
    scenes: [...m.scenes].reverse(),
    sections: [...m.sections].reverse(),
    connections: [...m.connections].reverse(),
  };
  const chain = (nav) => {
    let s = nav.start();
    const seen = [s.node];
    while (nav.successor(s).kind !== "end") seen.push((s = nav.next(s)).node);
    return seen;
  };
  assert.deepEqual(chain(createNavigator(shuffled)), chain(createNavigator(m)));
  const broken = (base) => ({
    ...base,
    connections: [
      ...base.connections,
      {
        id: "cn-x",
        from: "s-open",
        to: "s-gone",
        meaning: "explore",
        label: "x",
      },
      {
        id: "cn-c1",
        from: "s-mid",
        to: "s-close",
        meaning: "continue",
        label: "a",
      },
      {
        id: "cn-c2",
        from: "s-mid",
        to: "s-open",
        meaning: "continue",
        label: "b",
      },
    ],
  });
  const sort = (list) =>
    [...list].sort((a, b) =>
      `${a.code}${a.key}`.localeCompare(`${b.code}${b.key}`),
    );
  const problems = sort(validateManifest(broken(m))).filter(
    (p) => p.code !== "explanation-missing",
  );
  assert.deepEqual(problems, [
    { code: "two-continues", key: "s-mid" },
    { code: "unknown-key", key: "s-gone" },
  ]);
  assert.deepEqual(
    sort(validateManifest(broken(shuffled))),
    sort(validateManifest(broken(m))),
  );
});

test("concept §14 device and accessibility: every key in the keyboard map reaches its operation, modifiers and other owners do not", () => {
  assert.deepEqual(
    STORY_KEYS.map((row) => [row.key, row.op]),
    [
      ["ArrowRight", "continue"],
      [" ", "continue"],
      ["ArrowDown", "explore"],
      ["ArrowUp", "return"],
      ["ArrowLeft", "back"],
      ["j", "link"],
      ["J", "link"],
      ["m", "map"],
      ["M", "map"],
      ["Home", "overview"],
    ],
  );
  for (const { key, op } of STORY_KEYS) {
    assert.equal(operationForKey({ key }, "chrome"), op, key);
    assert.equal(operationForKey({ key, ctrlKey: true }, "chrome"), null);
    assert.equal(operationForKey({ key, metaKey: true }, "chrome"), null);
    assert.equal(operationForKey({ key, altKey: true }, "chrome"), null);
  }
  // In the map, M and Escape close it. DG-413: the map is the story's navigator, not a dialog,
  // so the four arrows still move the story; its other keys stay with it.
  assert.equal(operationForKey({ key: "Escape" }, "map"), "close-map");
  assert.equal(operationForKey({ key: "m" }, "map"), "close-map");
  assert.equal(operationForKey({ key: "ArrowRight" }, "map"), "continue");
  assert.equal(operationForKey({ key: "ArrowLeft" }, "map"), "back");
  assert.equal(operationForKey({ key: "ArrowDown" }, "map"), "explore");
  assert.equal(operationForKey({ key: "ArrowUp" }, "map"), "return");
  assert.equal(operationForKey({ key: " " }, "map"), null);
  assert.equal(operationForKey({ key: "j" }, "map"), null);
  assert.equal(operationForKey({ key: "Home" }, "map"), null);
  assert.equal(
    operationForKey({ key: "ArrowRight", ctrlKey: true }, "map"),
    null,
  );
});

test("concept §14 handout order: the default route order equals the Continue chain from the entry scene", () => {
  for (const name of ["concept", "host", "branch", "study1", "origins"]) {
    const m = manifest(name);
    const nav = createNavigator(m);
    let s = nav.start();
    const chain = [s.node];
    for (let n = 0; n < 50; n++) {
      const step = nav.successor(s, { skipBeats: true });
      if (step.kind === "end") break;
      s = nav.next({ ...s, beat: nav.beatsOf(s.node) - 1 });
      chain.push(s.node);
    }
    assert.deepEqual(defaultRouteOrder(m), chain, name);
  }
  assert.deepEqual(defaultRouteOrder(manifest("host")), [
    "s-open",
    "in-first/s-why",
    "in-first/s-how",
    "s-mid",
    "in-plat/s-p-intro",
    "in-plat/in-pgov/s-why",
    "in-plat/in-pgov/s-how",
    "in-plat/s-p-wrap",
    "in-recap/s-why",
    "in-recap/s-how",
    "s-close",
  ]);
});

test("concept §14 pilot review (the review itself is DG-230's): overview, an unplanned technical detour, resume, the demo on the route, then a shared link for an independent reader", () => {
  const nav = navOf("concept");
  let s = walk(nav, [
    { do: "start", node: "s-open" },
    { do: "next", node: "s-overview" },
    {
      do: "explore",
      arg: "cn-engine",
      node: "s-engine",
      stack: ["s-overview"],
    },
    {
      do: "explore",
      arg: "cn-query",
      node: "s-query",
      stack: ["s-overview", "s-engine"],
    },
  ]).at(-1);
  assert.equal(
    nav.available(s).find((o) => o.op === "continue-main").label,
    "Continue main story",
  );
  s = nav.continueMain(s);
  assert.deepEqual([s.node, s.stack], ["s-value", []]);
  s = nav.next(s);
  assert.equal(s.node, "s-demo");
  s = nav.next(s);
  assert.equal(s.node, "s-evidence");
  // Revisits do not inflate progress: overview counted once, details not at all.
  assert.deepEqual(nav.progress(s), { visited: 5, total: 6 });
  const shared = nav.hashFor(s);
  assert.equal(shared, "#story/concept/s-evidence");
  const reader = navOf("concept").enterDeepLink(shared);
  assert.deepEqual(
    [reader.node, reader.history, reader.stack],
    ["s-evidence", [], []],
  );
  assert.equal(navOf("concept").next(reader).node, "s-next");
});

// ---------------------------------------------------------------- authoring §7 cases

test("authoring §7 same section twice (acceptance 5): two instances and one instance visited twice keep separate return points, captures never cross", () => {
  // Two instances of one section (in-first, in-recap), each with a detour to the shared demo.
  const host = navOf("host");
  const first = { cam: "first" };
  const recap = { cam: "recap" };
  const states = walk(host, [
    { do: "start", node: "s-open", stack: [] },
    { do: "next", node: "in-first/s-why" },
    { do: "next", node: "in-first/s-how" },
    {
      do: "explore",
      capture: first,
      node: "sc-demo",
      stack: ["in-first/s-how"],
    },
    { do: "return", node: "in-first/s-how", stack: [], restore: first },
    { do: "next", label: "Finish Governance (first pass)", node: "s-mid" },
    { do: "next", node: "in-plat/s-p-intro" },
    { do: "next", node: "in-plat/in-pgov/s-why" },
    { do: "next", node: "in-plat/in-pgov/s-how" },
    {
      do: "next",
      label: "Finish Governance inside the platform",
      node: "in-plat/s-p-wrap",
    },
    { do: "next", label: "Finish Platform essentials", node: "in-recap/s-why" },
    { do: "next", node: "in-recap/s-how" },
    {
      do: "explore",
      capture: recap,
      node: "sc-demo",
      stack: ["in-recap/s-how"],
    },
    {
      do: "next",
      label: "Return to How it works",
      node: "in-recap/s-how",
      stack: [],
      restore: recap,
    },
    { do: "next", label: "Finish Governance (recap)", node: "s-close" },
    { do: "next", label: "End", node: "s-close" },
  ]);
  assert.equal(states[4].restore, first);
  assert.equal(states[13].restore, recap);
  assert.notEqual(states[13].restore, first);

  // One instance (in-gov) visited twice, from two origins: each visit returns its own capture.
  const nav = navOf("origins");
  const fromA = { cam: "a" };
  const fromB = { cam: "b" };
  const visits = walk(nav, [
    { do: "start", node: "s-a" },
    {
      do: "explore",
      arg: "cn-a-gov",
      capture: fromA,
      node: "in-gov/s-why",
      stack: ["s-a"],
    },
    { do: "next", node: "in-gov/s-how" },
    {
      do: "next",
      label: "Return to Scene A",
      node: "s-a",
      stack: [],
      restore: fromA,
    },
    { do: "next", node: "s-b" },
    {
      do: "explore",
      arg: "cn-b-gov",
      capture: fromB,
      node: "in-gov/s-why",
      stack: ["s-b"],
    },
    { do: "next", node: "in-gov/s-how" },
    {
      do: "next",
      label: "Return to Scene B",
      node: "s-b",
      stack: [],
      restore: fromB,
    },
  ]);
  assert.equal(visits[3].restore, fromA);
  assert.equal(visits[7].restore, fromB);
  // No frame of the second visit holds the first visit's capture.
  assert.ok(visits[5].stack.every((f) => f.capture !== fromA));
});

test("authoring §7 section reached from two origins: Return restores the actual entry, not one stored on the shared section", () => {
  const nav = navOf("origins");
  let s = nav.start();
  s = nav.next(s);
  s = nav.explore(s, "cn-b-gov");
  // Return from inside the section, mid-way, goes to B, the origin actually taken.
  assert.equal(
    nav.available(s).find((o) => o.op === "return").label,
    "Return to Scene B",
  );
  assert.equal(nav.return(s).node, "s-b");
  // The same scene key entered from A returns to A.
  let a = nav.explore(nav.start(), "cn-a-gov");
  assert.equal(a.node, s.node);
  a = nav.return(a);
  assert.equal(a.node, "s-a");
});

test("authoring §7 source scene deleted: a published deep link shows the unavailable scene with the section's entry, never a guess by position", () => {
  const nav = navOf("host");
  const s = nav.enterDeepLink("#story/host/in-recap/s-gone");
  assert.equal(s.node, "in-recap/s-gone");
  assert.deepEqual(nav.describe(s.node), {
    title: UNAVAILABLE_TITLE,
    explanation: "",
    unavailable: true,
  });
  assert.deepEqual(nav.available(s), [
    {
      op: "section-entry",
      label: "Start Governance (recap)",
      to: "in-recap/s-why",
    },
    { op: "overview", label: "Story overview" },
    { op: "start-main-route", label: "Start the main route" },
  ]);
  assert.equal(nav.successor(s).kind, "end", "Continue guesses nothing");
  const entered = nav.sectionEntry(s);
  assert.equal(entered.node, "in-recap/s-why");
  assert.equal(nav.next(nav.next(entered)).node, "s-close");
  // A deleted scene outside any known section is refused outright.
  assert.equal(nav.enterDeepLink("#story/host/s-gone"), null);
  assert.equal(nav.enterDeepLink("#story/host/in-gone/s-why"), null);
});

test("authoring §7 nested instance stack bounded: the ninth side trip is refused with a message, and instance depth beyond 3 is reported", () => {
  const nav = navOf("ping");
  let s = nav.start();
  for (let n = 0; n < MAX_FRAMES; n++) s = nav.explore(s);
  assert.equal(MAX_FRAMES, 8);
  assert.equal(s.stack.length, 8);
  assert.ok(!nav.available(s).some((o) => o.op === "explore"));
  const refused = nav.explore(deepFreeze(s));
  assert.deepEqual(refused.notice, {
    code: "detour-limit",
    message: DETOUR_LIMIT_MESSAGE,
  });
  assert.equal(refused.node, s.node);
  assert.equal(refused.stack, s.stack, "the oldest way back is never dropped");
  assert.equal(refused.history, s.history);
  // Returning makes room again; the next step clears the notice.
  const back = nav.return(refused);
  assert.equal(back.stack.length, 7);
  assert.equal(back.notice, undefined);
  assert.equal(nav.explore(back).stack.length, 8);

  const m = manifest("host");
  const deep = {
    ...m,
    scenes: [
      ...m.scenes,
      { id: "a/b/c/d/s-x", status: "ok", type: "slide", title: "X" },
    ],
  };
  assert.ok(
    validateManifest(deep).some(
      (p) => p.code === "depth" && p.key === "a/b/c/d/s-x",
    ),
  );
  assert.ok(!validateManifest(m).some((p) => p.code === "depth"));
});

test("a placeholder section may sit one level below the bound (the producer's refused instance), never two", () => {
  const m = manifest("host");
  const withSection = (id, status) => ({
    ...m,
    sections: [...m.sections, { id, status, fallback: "" }],
  });
  const depthKeys = (manifest) =>
    validateManifest(manifest)
      .filter((p) => p.code === "depth")
      .map((p) => p.key);
  // Depth 4: the `too-deep` placeholder DG-288 emits for an instance inside a depth-3 section.
  assert.deepEqual(depthKeys(withSection("a/b/c/d", "too-deep")), []);
  assert.deepEqual(depthKeys(withSection("a/b/c/d", "cycle")), []);
  // Depth 5: nothing produces it; a stale or forged manifest is reported.
  assert.deepEqual(depthKeys(withSection("a/b/c/d/e", "too-deep")), [
    "a/b/c/d/e",
  ]);
  assert.deepEqual(depthKeys(withSection("a/b/c/d/e", "restricted")), [
    "a/b/c/d/e",
  ]);
  // A readable section keeps the bound of three.
  const readable = {
    ...m,
    sections: [
      ...m.sections,
      {
        id: "a/b/c/d",
        status: "ok",
        title: "D",
        parent: "a/b/c",
        scenes: ["s-open"],
        details: [],
        complete: null,
        documentId: "x",
        revisionId: "y",
      },
    ],
  };
  assert.ok(depthKeys(readable).includes("a/b/c/d"));
});

// ---------------------------------------------------------------- study 2 walks and owner rules

test("study 2 nested walk: two linked levels, three frames, two Returns, then Continue returns the last", () => {
  const nav = navOf("host");
  const states = walk(nav, [
    { do: "start", node: "s-open" },
    { do: "next", node: "in-first/s-why" },
    { do: "next", node: "in-first/s-how" },
    { do: "next", node: "s-mid" },
    { do: "next", node: "in-plat/s-p-intro" },
    { do: "next", node: "in-plat/in-pgov/s-why" },
    { do: "next", node: "in-plat/in-pgov/s-how" },
    {
      do: "explore",
      capture: { zoom: 2 },
      node: "in-plat/s-p-live",
      stack: ["in-plat/in-pgov/s-how"],
    },
    {
      do: "explore",
      node: "sc-demo",
      stack: ["in-plat/in-pgov/s-how", "in-plat/s-p-live"],
    },
    {
      do: "explore",
      node: "s-detail",
      stack: ["in-plat/in-pgov/s-how", "in-plat/s-p-live", "sc-demo"],
    },
    {
      do: "return",
      node: "sc-demo",
      stack: ["in-plat/in-pgov/s-how", "in-plat/s-p-live"],
    },
    {
      do: "return",
      node: "in-plat/s-p-live",
      stack: ["in-plat/in-pgov/s-how"],
    },
    {
      do: "next",
      label: "Return to How it works",
      node: "in-plat/in-pgov/s-how",
      stack: [],
      restore: { zoom: 2 },
    },
    { do: "next", node: "in-plat/s-p-wrap" },
    { do: "next", node: "in-recap/s-why" },
  ]);
  assert.equal(Math.max(...states.map((s) => s.stack.length)), 3);
});

test("study 2 branch walk: beats, Explore, a Map jump and Back over actual history", () => {
  const nav = navOf("branch");
  walk(nav, [
    { do: "start", node: "s-cover" },
    { do: "next", node: "sc-arch", beat: 0 },
    { do: "next", label: "Next reveal", node: "sc-arch", beat: 1 },
    {
      do: "explore",
      capture: { camera: "engine" },
      node: "sc-lineage",
      stack: ["sc-arch"],
    },
    { do: "jump", arg: "s-end", node: "s-end", stack: [] },
    { do: "back", node: "sc-lineage", stack: ["sc-arch"] },
    {
      do: "return",
      node: "sc-arch",
      beat: 1,
      stack: [],
      restore: { camera: "engine" },
    },
    { do: "next", node: "sc-demo" },
    { do: "next", node: "s-end" },
  ]);
  // The active route decides Continue; a route switch inside a detour clears the stack.
  let s = nav.explore(nav.next(nav.next(nav.start())));
  assert.equal(s.stack.length, 1);
  s = nav.switchRoute(s, "rt-1");
  assert.deepEqual([s.node, s.stack], ["s-cover", []]);
  assert.equal(nav.next(s).node, "s-end");
});

test("owner rule: a shared section that ends as a stop of the main path carries on along it; off the path its exit applies", () => {
  // study1's recap maps its completion back to s-close, behind it on the route: the route wins.
  const nav = navOf("study1");
  let s = nav.start("rt-main");
  const seen = [s.node];
  for (let n = 0; n < 20 && nav.successor(s).kind !== "end"; n++)
    seen.push((s = nav.next(s)).node);
  assert.deepEqual(seen, [
    "s-open",
    "in-first/s-why",
    "in-first/s-how",
    "s-close",
    "in-recap/s-why",
    "in-recap/s-how",
  ]);
  // Reached by Go to (off the route), Continue follows the section's completion exit.
  const off = navOf("off");
  let o = off.goTo(off.start(), "cn-jump");
  assert.deepEqual([o.node, o.routeIndex], ["in-x/s-why", null]);
  o = off.next(o);
  assert.deepEqual(off.available(o), [
    {
      op: "continue",
      label: "Finish Governance (off the route)",
      to: "s-close",
    },
    { op: "back", label: "Back" },
  ]);
  o = off.next(o);
  assert.deepEqual([o.node, o.routeIndex], ["s-close", 1]);
  assert.equal(off.successor(o).kind, "end");
});

test("operations are pure, history is bounded, and a story without routes starts nowhere", () => {
  const nav = navOf("host");
  let s = deepFreeze(nav.start());
  for (const op of [
    (x) => nav.next(x),
    (x) => nav.next(x),
    (x) => nav.explore(x, null, { capture: { a: 1 } }),
    (x) => nav.return(x),
    (x) => nav.jump(x, "s-close"),
    (x) => nav.back(x),
    (x) => nav.continueMain(x),
  ])
    s = deepFreeze(op(s));
  assert.equal(s.node, "s-mid");

  const ping = navOf("ping");
  let p = ping.start();
  for (let n = 0; n < MAX_HISTORY + 20; n++)
    p = n % 2 ? ping.return(p) : ping.explore(p);
  assert.equal(p.history.length, MAX_HISTORY);

  const empty = { ...manifest("ping"), routes: [] };
  assert.equal(createNavigator(empty).start(), null);
  assert.ok(validateManifest(empty).some((x) => x.code === "no-route"));
});

test("owner decision U3: a revoked scene's captures are dropped everywhere, and the browser recheck is due at 10 minutes", () => {
  const session = manifest("concept");
  const nav = createNavigator(session);
  const arch = { cam: "arch" };
  let s = nav.explore(nav.next(nav.start()), "cn-arch", {
    capture: { cam: "overview" },
  });
  s = nav.explore(s, "cn-security", { capture: arch });
  const refetched = structuredClone(session);
  refetched.scenes = refetched.scenes.map((x) =>
    x.id === "s-arch"
      ? { id: "s-arch", status: "restricted", fallback: "Ask." }
      : x,
  );
  const { manifest: next, revoked } = applyRefetchedManifest(
    session,
    refetched,
  );
  assert.deepEqual(revoked, ["s-arch"]);
  assert.deepEqual(
    next.scenes.find((x) => x.id === "s-arch"),
    {
      id: "s-arch",
      status: "restricted",
      fallback: "Ask.",
    },
  );
  const cleaned = dropCaptures(s, revoked);
  assert.equal(cleaned.stack[1].capture, undefined);
  assert.deepEqual(cleaned.stack[0].capture, { cam: "overview" });
  assert.ok(
    cleaned.history.every(
      (h) => h.node !== "s-arch" || h.capture === undefined,
    ),
  );
  const nav2 = createNavigator(next);
  const back = nav2.return(cleaned);
  assert.deepEqual([back.node, back.restore], ["s-arch", undefined]);
  assert.equal(nav2.isPlaceholder("s-arch"), true);
  assert.equal(nav2.title("s-arch"), UNAVAILABLE_TITLE);

  assert.equal(MANIFEST_RECHECK_MS, 600000);
  assert.equal(recheckDue(0, MANIFEST_RECHECK_MS - 1), false);
  assert.equal(recheckDue(0, MANIFEST_RECHECK_MS), true);
});

test("owner decision U3: a shared section turned restricted revokes its scenes but keeps the session's structure, so the route still walks past it", () => {
  const session = manifest("host");
  const refetched = structuredClone(session);
  refetched.sections = refetched.sections.map((x) =>
    x.id === "in-recap"
      ? { id: "in-recap", status: "restricted", fallback: "Recap is private." }
      : x,
  );
  // The producer's view of a restricted section has no scenes or exits left in it.
  refetched.scenes = refetched.scenes.filter(
    (x) => !x.id.startsWith("in-recap/"),
  );
  refetched.connections = refetched.connections.filter(
    (c) => !c.from.startsWith("in-recap/"),
  );
  const { manifest: next, revoked } = applyRefetchedManifest(
    session,
    refetched,
  );
  assert.deepEqual(revoked.sort(), ["in-recap/s-how", "in-recap/s-why"]);
  for (const key of revoked)
    assert.deepEqual(
      next.scenes.find((x) => x.id === key),
      {
        id: key,
        status: "restricted",
        fallback: "Recap is private.",
      },
    );
  const section = next.sections.find((x) => x.id === "in-recap");
  assert.equal(section.title, UNAVAILABLE_TITLE);
  assert.deepEqual(section.scenes, ["in-recap/s-why", "in-recap/s-how"]);
  assert.deepEqual(next.connections, session.connections);
  const nav = createNavigator(next);
  let s = nav.start();
  while (s.node !== "in-plat/s-p-wrap") s = nav.next(s);
  assert.equal(nav.successor(s).label, "Finish Platform essentials");
  s = nav.next(s);
  assert.deepEqual(
    [s.node, nav.isPlaceholder(s.node)],
    ["in-recap/s-why", true],
  );
  s = nav.next(nav.next(s));
  assert.equal(s.node, "s-close");
});
