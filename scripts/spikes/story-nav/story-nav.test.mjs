/**
 * RS-26 study 2 spike test: the navigation prototype's scripted walks. Model A (explicit
 * return stack) must reach the expected scene at every step; model B (derived from the path
 * and structure) is run over the same walks and its first wrong step is asserted, as the
 * comparison evidence. Run: node --test scripts/spikes/story-nav/story-nav.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_INSTANCE_DEPTH } from "./compile.mjs";
import { MAX_FRAMES, createNavigator } from "./navigation.mjs";
import { WALKS, compileFixture, runWalk } from "./walks.mjs";

const walk = (name, model, options = {}) => {
  const m = compileFixture(WALKS[name].story);
  return runWalk(createNavigator(m, { model, ...options }), WALKS[name].steps);
};

const assertWalk = (name) => {
  const rows = walk(name, "stack");
  WALKS[name].steps.forEach((step, index) => {
    const row = rows[index];
    const where = `${name} step ${row.n} (${row.op})`;
    assert.equal(row.error, null, where);
    assert.equal(row.node, step.expect.node, where);
    if (step.expect.beat != null)
      assert.equal(row.beat, step.expect.beat, where);
    if (step.expect.stack)
      assert.deepEqual(row.stack, step.expect.stack, where);
    if (step.expect.restore)
      assert.deepEqual(row.restore, step.expect.restore, where);
    if (step.label) assert.equal(row.label, step.label, where);
  });
  return rows;
};

const firstMiss = (rows) => rows.find((r) => !r.ok);

const deepFreeze = (value) => {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
};

const OFF_ROUTE_HOST = `---
title: Off-route
story:
  sections:
    - link: govlib#se-gov
      id: in-x
      title: "Governance (off the route)"
      exits:
        done: s-close
  connections:
    - id: cn-jump
      from: s-open
      to: in-x
      meaning: goto
      label: "Straight to governance"
  routes:
    - title: Short
      id: rt-short
      default: true
      stops: [s-open, s-close]
---

--- {#s-open}
# Opening

--- {#s-close}
# Close
`;

const PING = `---
title: Ping
story:
  connections:
    - { id: cn-ab, from: s-a, to: s-b, meaning: explore, label: "To B" }
    - { id: cn-ba, from: s-b, to: s-a, meaning: explore, label: "To A" }
  routes:
    - { title: Main, id: rt-m, default: true, stops: [s-a] }
---

--- {#s-a}
# A

--- {#s-b}
# B
`;

// d0 links d1's section, which links d2's, … : instance path depth `levels`.
const chain = (levels) => {
  const out = {};
  for (let n = 0; n <= levels; n++) {
    const inner = n < levels ? `in-${n + 1}` : null;
    out[`d${n}`] = `---
title: Level ${n}
story:
  sections:
    - title: Level ${n}
      id: se-l
      scenes: [s-l${n}${inner ? `, ${inner}` : ""}]
      exits: [done]
${inner ? `    - link: d${n + 1}#se-l\n      id: ${inner}\n      title: Level ${n + 1}\n` : ""}  routes:
    - title: Main
      id: rt-m
      default: true
      stops: [${n === 0 ? "in-1" : "se-l"}]
---

--- {#s-l${n}}
# Level ${n}
`;
  }
  return out;
};

test("a shared section used twice returns each detour to its own instance, captures kept apart", () => {
  const rows = assertWalk("twice");
  assert.deepEqual(rows[4].restore, { cam: "first" });
  assert.deepEqual(rows[13].restore, { cam: "recap" });
  // Model B: the shared demo scene has three incoming Explore connections; Return takes the
  // first, so the recap detour lands in the first instance and the walk replays the story.
  const miss = firstMiss(walk("twice", "derived"));
  assert.equal(miss.n, 14);
  assert.equal(miss.node, "in-first/s-how");
});

test("nesting two linked levels deep: three frames, two Returns, then Continue returns the last", () => {
  const rows = assertWalk("nested");
  assert.equal(Math.max(...rows.map((r) => r.stack.length)), 3);
  assert.equal(Math.max(...rows.map((r) => r.node.split("/").length - 1)), 2);
  const miss = firstMiss(walk("nested", "derived"));
  assert.equal(miss.n, 12);
  assert.equal(miss.node, "in-first/s-how");
});

test("concept §5: the demo returns to Architecture as a detour and continues to Evidence on the route", () => {
  assertWalk("concept");
  const miss = firstMiss(walk("concept", "derived"));
  assert.equal(miss.n, 7);
  assert.equal(miss.node, "s-evidence");
});

test("explore with return, go to and continue: beats, a Map jump and Back over actual history", () => {
  assertWalk("branch");
  // Model B returns to the scene but loses the beat and the captured state.
  const miss = firstMiss(walk("branch", "derived"));
  assert.equal(miss.n, 7);
  assert.equal(miss.beat, 0);
  assert.equal(miss.restore, undefined);

  const m = compileFixture("branch");
  const nav = createNavigator(m);
  let s = nav.start();
  // Go to: no implied return, the stack is empty, Back still works.
  s = nav.goTo(s, "cn-2", { capture: { slide: "cover" } });
  assert.equal(s.node, "s-end");
  assert.deepEqual(s.stack, []);
  assert.ok(!nav.available(s).some((o) => o.op === "return"));
  s = nav.back(s);
  assert.equal(s.node, "s-cover");
  assert.deepEqual(s.restore, { slide: "cover" });
  // The active route decides Continue: Executive skips the architecture the connection names.
  s = nav.switchRoute(s, "rt-1");
  assert.equal(nav.next(s).node, "s-end");
  // A route switch inside a detour clears the stack.
  s = nav.explore(nav.next(nav.next(nav.start())));
  assert.equal(s.stack.length, 1);
  s = nav.switchRoute(s, "rt-1");
  assert.deepEqual([s.node, s.stack], ["s-cover", []]);
});

test("section exit mapping: per instance, nested exits land in the enclosing section, mismatches are diagnosed", () => {
  const host = compileFixture("host");
  assert.deepEqual(host.diagnostics, []);
  const exits = host.edges.filter((e) => e.via).map((e) => [e.from, e.to]);
  assert.deepEqual(exits, [
    ["in-first/s-how", "sc-demo"],
    ["in-plat/in-pgov/s-how", "in-plat/s-p-live"],
    ["in-recap/s-how", "sc-demo"],
    ["in-plat/s-p-live", "sc-demo"],
  ]);

  // Study 1's host maps the recap's completion back to s-close, behind it on the route.
  const study1 = compileFixture("study1");
  assert.deepEqual(
    study1.diagnostics.map((d) => [d.code, d.key]),
    [
      ["cycle", "in-loop/in-again"],
      ["exit-route-mismatch", "in-recap"],
    ],
  );
  const chainOf = (completion) => {
    const nav = createNavigator(study1, { completion });
    let s = nav.start("rt-main");
    const seen = [s.node];
    for (let n = 0; n < 20 && nav.successor(s).kind !== "end"; n++)
      seen.push((s = nav.next(s)).node);
    return seen;
  };
  // Sequence first: the route decides, the story ends.
  assert.deepEqual(chainOf("sequence-first"), [
    "s-open",
    "in-first/s-why",
    "in-first/s-how",
    "s-close",
    "in-recap/s-why",
    "in-recap/s-how",
  ]);
  // Mapping first: Continue never ends (a cycle an innocent Next traps the presenter in).
  const looping = chainOf("mapping-first");
  assert.equal(looping.length, 21);
  assert.deepEqual(looping.slice(3, 9), [
    "s-close",
    "in-recap/s-why",
    "in-recap/s-how",
    "s-close",
    "in-recap/s-why",
    "in-recap/s-how",
  ]);

  // Off the route, completion follows the instance's map; an unmapped exit offers no Explore.
  const off = compileFixture("off", { off: OFF_ROUTE_HOST });
  assert.deepEqual(off.diagnostics, [
    { code: "exit-unmapped", key: "in-x", exit: "deep" },
  ]);
  const nav = createNavigator(off);
  let s = nav.goTo(nav.start(), "cn-jump");
  assert.deepEqual([s.node, s.routeIndex], ["in-x/s-why", null]);
  s = nav.next(s);
  assert.deepEqual(nav.available(s), [
    { op: "continue", label: "Finish Governance (off the route)" },
    { op: "back", label: "Back" },
  ]);
  s = nav.next(s);
  assert.deepEqual([s.node, s.routeIndex], ["s-close", 1]);
  assert.equal(nav.successor(s).kind, "end");
});

test("deep links: no invented history, instance paths and beats resolve, a reload restores the stack", () => {
  const branch = compileFixture("branch");
  const nav = createNavigator(branch);
  const detail = nav.enterDeepLink("#story/branch/sc-lineage");
  assert.deepEqual([detail.stack, detail.history], [[], []]);
  assert.deepEqual(
    nav.available(detail).map((o) => o.op),
    ["overview", "start-main-route"],
  );
  // Model B invents a way back the reader never took.
  const derived = createNavigator(branch, { model: "derived" });
  assert.ok(
    derived
      .available(derived.enterDeepLink("#story/branch/sc-lineage"))
      .some((o) => o.op === "return"),
  );
  assert.equal(nav.enterDeepLink("#story/branch/sc-arch/1").beat, 1);
  assert.equal(nav.enterDeepLink("#story/branch/sc-arch/7"), null);
  assert.equal(nav.enterDeepLink("#story/other/sc-arch"), null);

  const host = compileFixture("host");
  const hnav = createNavigator(host);
  let s = hnav.enterDeepLink("#story/host/in-recap/s-why");
  assert.deepEqual(
    hnav.available(s).map((o) => o.op),
    ["continue", "overview", "start-main-route"],
  );
  s = hnav.next(hnav.next(s));
  assert.equal(s.node, "s-close");

  // Reload in the middle of the nested walk, three frames deep.
  const rows = walk("nested", "stack");
  const before = rows[9].state;
  const saved = hnav.serialize(before);
  assert.equal(saved.hash, "#story/host/s-detail");
  const fresh = createNavigator(compileFixture("host"));
  let r = fresh.restore(saved.hash, saved.session);
  assert.deepEqual(
    r.stack.map((f) => f.origin),
    ["in-plat/in-pgov/s-how", "in-plat/s-p-live", "sc-demo"],
  );
  r = fresh.return(fresh.return(r));
  r = fresh.next(r);
  assert.deepEqual([r.node, r.restore], ["in-plat/in-pgov/s-how", { zoom: 2 }]);
  const nestedHash = fresh.serialize(rows[6].state).hash;
  assert.equal(nestedHash, "#story/host/in-plat/in-pgov/s-how");
  assert.equal(fresh.parseDeepLink(nestedHash).node, "in-plat/in-pgov/s-how");

  // A corrupt or stale tab entry is discarded: the scene opens as a deep link with a notice.
  for (const session of [
    "{not json",
    saved.session.replace("in-plat/s-p-live", "in-gone/s-x"),
  ]) {
    const back = fresh.restore(saved.hash, session);
    assert.deepEqual(
      [back.node, back.stack, back.history, back.notice],
      ["s-detail", [], [], "session-discarded"],
    );
  }
});

test("bounds: the stack refuses a ninth detour, nesting beyond the include budget is refused", () => {
  const m = compileFixture("ping", { ping: PING });
  const nav = createNavigator(m);
  let s = nav.start();
  for (let n = 0; n < MAX_FRAMES; n++) s = nav.explore(s);
  assert.equal(s.stack.length, MAX_FRAMES);
  assert.ok(!nav.available(s).some((o) => o.op === "explore"));
  assert.throws(() => nav.explore(s), /detour limit/);
  const bytes = Buffer.byteLength(nav.serialize(s).session);
  assert.ok(bytes < 8192, `session entry ${bytes} bytes`);

  const ok = compileFixture("d0", chain(MAX_INSTANCE_DEPTH));
  assert.deepEqual(ok.diagnostics, []);
  assert.ok(ok.nodes.has("in-1/in-2/in-3/s-l3"));
  const deep = compileFixture("d0", chain(MAX_INSTANCE_DEPTH + 1));
  assert.deepEqual(
    deep.diagnostics.map((d) => [d.code, d.key]),
    [["depth", "in-1/in-2/in-3/in-4"]],
  );
});

test("operations are pure: a frozen state is never written to", () => {
  const m = compileFixture("host");
  const nav = createNavigator(m);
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
});
