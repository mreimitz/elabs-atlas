// DG-94 P2 — the `swimlane-layered` layout family: lanes, phases, TB and LR, no lanes, phases
// only, decisions and merges, gateways, loops, annotations, wrapping, subprocesses, P4c
// overrides, determinism, the geometry check (clean and deliberately broken layouts), the sales
// hand-off probe that P4b turns into the starter, and the registry path.
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { loadavg, availableParallelism } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { randomProcess } from "./fixtures/random-process.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
// ssrLoadModule, not runnerImport: the family loads elkjs lazily (a dynamic import at layout
// time), which needs a module runner that stays open.
const server = await ssrTestServer(root);
after(() => server.close());
const m = await server.ssrLoadModule(
  join(root, "scripts/tests/fixtures/swimlane-layout-entry.ts"),
);
// The whole family module (same module graph): helpers the entry fixture does not list.
const fam = await server.ssrLoadModule(
  join(root, "src/layout/families/swimlane-layered.ts"),
);
// The router module itself (same module graph): `assignLines`, and the router internals the P2c
// attempt, closed-state and escape tests watch.
const rt = await server.ssrLoadModule(
  join(root, "src/layout/families/swimlane-layered-route.ts"),
);
const K = m.PROC_METRICS;
const catalog = m.bundledCatalog();
const fixtureDir = join(root, "src/spec/dialect/__fixtures__");
const fixture = (name) => readFile(join(fixtureDir, name), "utf8");

/** Rewrites (or adds) `direction:` so one text lays out in either direction. */
const withDirection = (text, dir) =>
  text
    .replace(/^direction: \w+\n/m, "")
    .replace(/^kind: process$/m, `kind: process\ndirection: ${dir}`);

/** text -> { spec, view } (the compiled process scene). */
function compile(text) {
  const { ast, issues } = m.checkText(text, m.ICON_NAMES, { catalog });
  const bad = issues.filter(
    (i) => i.code !== "kind-not-implemented" && i.severity === "error",
  );
  assert.deepEqual(
    bad.map((i) => `${i.code}: ${i.message}`).slice(0, 3),
    [],
    "test input is valid",
  );
  return m.compileProcess(ast);
}
async function lay(text, dir, overrides) {
  const { spec, view } = compile(dir ? withDirection(text, dir) : text);
  const layout = await m.layoutProcess(spec, view, undefined, overrides);
  return { spec, view, layout };
}
const proc = (body) => `diagram: "2"\nkind: process\n${body}`;
const errors = (layout, spec) =>
  m
    .checkProcessGeometry(layout, spec)
    .filter((i) => i.severity === "error")
    .map((i) => `${i.code}: ${i.message}`);
const step = (layout, id) => layout.steps.find((s) => s.id === id);
const next = (layout, id) => layout.next.find((n) => n.id === id);
const within = (inner, outer, slack = 0.5) =>
  inner.x >= outer.x - slack &&
  inner.y >= outer.y - slack &&
  inner.x + inner.width <= outer.x + outer.width + slack &&
  inner.y + inner.height <= outer.y + outer.height + slack;
const overlaps = (a, b) =>
  a.x < b.x + b.width &&
  b.x < a.x + a.width &&
  a.y < b.y + b.height &&
  b.y < a.y + a.height;
const orthogonal = (points) =>
  points.every(
    (p, k) => k === 0 || p.x === points[k - 1].x || p.y === points[k - 1].y,
  );
const centre = (r) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });

// ── The sales hand-off probe (P4b turns it into the starter) ────────────────────────

const SALES_HANDOFF = `diagram: "2"
kind: process
title: Sales hand-off
description: From a new opportunity to a live customer, across sales, solution engineering and delivery.
direction: TB
lanes:
  - { id: sales, title: Sales }
  - { id: se, title: Solution engineering }
  - { id: delivery, title: Delivery }
phases:
  - { id: qualify, title: Qualify }
  - { id: propose, title: Propose }
  - { id: deliver, title: Deliver }
steps:
  - { id: opportunity, type: start, title: Opportunity created, lane: sales, phase: qualify }
  - { id: discovery, title: Discovery call, lane: sales, phase: qualify }
  - { id: qualified, type: decision, title: Qualified?, lane: sales, phase: qualify }
  - { id: lost, type: end, title: Closed lost, lane: sales, phase: qualify }
  - { id: tech-discovery, title: Technical discovery, lane: se, phase: qualify }
  - { id: design, title: Solution design and demo, lane: se, phase: propose }
  - { id: merge, type: gateway, lane: sales, phase: propose }
  - { id: proposal, type: document, title: Proposal and statement of work, lane: sales, phase: propose }
  - { id: accepted, type: decision, title: Customer accepts?, lane: sales, phase: propose }
  - { id: revise, title: Revise the scope, lane: se, phase: propose }
  - { id: contract, title: Sign the contract, lane: sales, phase: deliver }
  - { id: account-plan, type: data, title: Account plan, lane: sales, phase: deliver }
  - { id: handoff, type: subprocess, title: Hand-off meeting, lane: delivery, phase: deliver }
  - { id: provision, title: Provision the tenant, lane: delivery, phase: deliver }
  - { id: kickoff, title: Kick-off workshop, lane: delivery, phase: deliver }
  - { id: live, type: end, title: Customer live, lane: delivery, phase: deliver }
  - { type: annotation, title: SE joins every deal over 50k, at: tech-discovery }
next:
  - opportunity -> discovery
  - discovery -> qualified
  - qualified -> tech-discovery: Yes
  - qualified -> lost: No
  - tech-discovery -> design
  - design -> merge
  - merge -> proposal
  - proposal -> accepted
  - accepted -> contract: Yes
  - accepted -> revise: No
  - revise -> merge
  - contract -> handoff
  - contract -> account-plan
  - handoff -> provision
  - provision -> kickoff
  - kickoff -> live
`;

// ── Fixtures and the geometry check ─────────────────────────────────────────────────

test("every valid process fixture lays out with zero geometry errors in TB and LR", async () => {
  const names = (await readdir(fixtureDir)).filter((n) =>
    /^valid-process.*\.yaml$/.test(n),
  );
  assert.ok(names.length >= 3, names.join());
  for (const name of names) {
    const text = await fixture(name);
    for (const dir of ["TB", "LR"]) {
      const { spec, layout } = await lay(text, dir);
      assert.deepEqual(errors(layout, spec), [], `${name} ${dir}`);
      assert.equal(layout.direction, dir);
      const stepIds = spec.nodes
        .filter((n) => n.type === "proc/step")
        .map((n) => n.id);
      assert.deepEqual(
        layout.steps.map((s) => s.id).sort(),
        [...stepIds].sort(),
      );
      assert.equal(
        layout.next.length,
        spec.edges.filter((e) => e.type === "proc/next").length,
      );
    }
  }
});

test("the sales hand-off probe: zero geometry errors in TB and LR, one reported loop", async () => {
  for (const dir of ["TB", "LR"]) {
    const { spec, layout } = await lay(SALES_HANDOFF, dir);
    assert.deepEqual(errors(layout, spec), [], dir);
    // The only info items: the loop, reported as such; no two routes cross.
    const info = m
      .checkProcessGeometry(layout, spec)
      .filter((i) => i.severity === "info");
    assert.deepEqual(
      info.map((i) => `${i.code}:${i.ids}`),
      ["back-edge:revise->merge"],
      dir,
    );
    // Both decisions branch from distinct sides with their labels at the origin.
    for (const d of ["qualified", "accepted"]) {
      const outs = layout.next.filter((n) => n.id.startsWith(`${d}->`));
      assert.equal(outs.length, 2);
      assert.notEqual(outs[0].sourceSide, outs[1].sourceSide, `${d} ${dir}`);
      assert.deepEqual(outs.map((o) => o.label?.lines.join(" ")).sort(), [
        "No",
        "Yes",
      ]);
    }
    // The merge takes both paths in: the forward one at its top.
    assert.equal(
      next(layout, "design->merge").targetSide,
      dir === "TB" ? "top" : "left",
    );
    assert.equal(next(layout, "revise->merge").points.length >= 3, true);
  }
});

test("geometry check: catches each kind of broken layout", async () => {
  const { spec, layout } = await lay(SALES_HANDOFF, "TB");
  const codes = (broken) =>
    new Set(m.checkProcessGeometry(broken, spec).map((i) => i.code));
  const clone = () => structuredClone(layout);

  // A step outside its cell, and overlapping another step.
  let b = clone();
  const s = step(b, "discovery");
  s.rect = { ...s.rect, x: s.cell.x + s.cell.width + 40 };
  assert.ok(codes(b).has("step-outside-cell"));
  b = clone();
  step(b, "discovery").rect = { ...step(b, "opportunity").rect };
  assert.ok(codes(b).has("step-overlap"));

  // A diagonal segment.
  b = clone();
  const e = next(b, "opportunity->discovery");
  e.points = [e.points[0], { x: e.points[0].x + 30, y: e.points.at(-1).y }];
  assert.ok(codes(b).has("non-orthogonal"));

  // An edge through a shape that is not its own end.
  b = clone();
  const through = next(b, "kickoff->live");
  const target = step(b, "opportunity").rect;
  through.points = [
    through.points[0],
    { x: through.points[0].x, y: target.y + target.height / 2 },
    { x: target.x - 10, y: target.y + target.height / 2 },
  ];
  assert.ok(codes(b).has("edge-crosses-step"));

  // A forward edge running against the flow.
  b = clone();
  const fwd = next(b, "discovery->qualified");
  const a0 = fwd.points[0];
  fwd.points = [
    a0,
    { x: a0.x, y: a0.y + 6 },
    { x: a0.x + 300, y: a0.y + 6 },
    { x: a0.x + 300, y: a0.y - 40 },
    { x: a0.x + 300, y: fwd.points.at(-1).y - 14 },
    { x: fwd.points.at(-1).x, y: fwd.points.at(-1).y - 14 },
    fwd.points.at(-1),
  ];
  assert.ok(codes(b).has("against-flow"));

  // Labels: over a shape, over another label, over a band header.
  b = clone();
  const yes = next(b, "qualified->tech-discovery");
  yes.label.box = { ...step(b, "discovery").rect };
  assert.ok(codes(b).has("label-overlap"));
  b = clone();
  next(b, "accepted->contract").label.box = {
    ...next(b, "accepted->revise").label.box,
  };
  assert.ok(codes(b).has("label-overlap"));
  b = clone();
  next(b, "accepted->contract").label.box = { ...b.lanes[0].header };
  assert.ok(codes(b).has("label-overlap"));

  // Headers: overlapping each other, leaving their band.
  b = clone();
  b.phases[0].header = { ...b.lanes[0].header };
  assert.ok(codes(b).has("header-collision"));

  // A route that does not start on its source.
  b = clone();
  const off = next(b, "handoff->provision");
  off.points[0] = { x: off.points[0].x, y: off.points[0].y - 3 };
  off.points[1] = { x: off.points[1].x, y: off.points[1].y };
  assert.ok(codes(b).has("bad-endpoint"));

  // The clean layout reports none of them.
  assert.deepEqual(errors(layout, spec), []);
});

// ── Lanes, phases, directions ───────────────────────────────────────────────────────

test("three lanes: every step lies inside its lane content and phase content; cross-lane edges stay orthogonal", async () => {
  for (const dir of ["TB", "LR"]) {
    const { spec, layout } = await lay(SALES_HANDOFF, dir);
    const lanes = new Map(layout.lanes.map((l) => [l.id, l]));
    const phases = new Map(layout.phases.map((p) => [p.id, p]));
    assert.deepEqual([...lanes.keys()], ["sales", "se", "delivery"]);
    for (const node of spec.nodes.filter((n) => n.type === "proc/step")) {
      const g = step(layout, node.id);
      assert.ok(
        within(g.rect, lanes.get(node.data.lane).content),
        `${node.id} ${dir}`,
      );
      assert.ok(
        within(g.rect, phases.get(node.data.phase).content),
        `${node.id} ${dir}`,
      );
      assert.ok(within(g.rect, g.cell), `${node.id} ${dir}`);
    }
    const laneOf = new Map(
      spec.nodes
        .filter((n) => n.type === "proc/step")
        .map((n) => [n.id, n.data.lane]),
    );
    const cross = spec.edges.filter(
      (e) =>
        e.type === "proc/next" && laneOf.get(e.source) !== laneOf.get(e.target),
    );
    assert.ok(cross.length >= 4);
    for (const e of cross)
      assert.ok(orthogonal(next(layout, e.id).points), e.id);
    // Lanes are columns left to right (TB) or rows top to bottom (LR), in order, side by side.
    const ls = layout.lanes;
    for (let k = 1; k < ls.length; k++) {
      if (dir === "TB")
        assert.equal(ls[k].rect.x, ls[k - 1].rect.x + ls[k - 1].rect.width);
      else assert.equal(ls[k].rect.y, ls[k - 1].rect.y + ls[k - 1].rect.height);
    }
    assert.ok(
      ls.every((l) => l.orientation === (dir === "TB" ? "column" : "row")),
    );
    // Headers: TB on top of each column; LR at the left of each row; the corner stays empty.
    for (const l of ls) {
      assert.ok(within(l.header, l.rect));
      assert.ok(within(l.title.box, l.header), l.id);
      if (dir === "TB") assert.equal(l.header.y, 0);
      else assert.equal(l.header.x, 0);
    }
    for (const p of layout.phases) {
      assert.ok(within(p.title.box, p.header), p.id);
      for (const l of ls)
        assert.ok(!overlaps(p.header, l.header), `${p.id}/${l.id}`);
    }
  }
});

test("phases: layers are monotonic across phases and the bands follow the flow", async () => {
  for (const dir of ["TB", "LR"]) {
    const { spec, layout } = await lay(SALES_HANDOFF, dir);
    const phaseOrder = new Map(layout.phases.map((p, i) => [p.id, i]));
    const phaseOf = new Map(
      spec.nodes
        .filter((n) => n.type === "proc/step")
        .map((n) => [n.id, n.data.phase]),
    );
    for (const a of layout.steps)
      for (const b of layout.steps)
        if (
          phaseOrder.get(phaseOf.get(a.id)) < phaseOrder.get(phaseOf.get(b.id))
        )
          assert.ok(
            a.layer < b.layer,
            `${a.id} (${a.layer}) before ${b.id} (${b.layer})`,
          );
    const along = (r) => (dir === "TB" ? r.y : r.x);
    const extent = (r) => (dir === "TB" ? r.height : r.width);
    const ps = layout.phases;
    for (let k = 1; k < ps.length; k++)
      assert.equal(
        along(ps[k].rect),
        along(ps[k - 1].rect) + extent(ps[k - 1].rect),
      );
    assert.ok(
      ps.every((p) => p.orientation === (dir === "TB" ? "row" : "column")),
    );
    // A phase spans every lane.
    for (const p of ps) {
      if (dir === "TB") {
        assert.equal(p.rect.x, 0);
        assert.equal(p.rect.width, layout.size.width);
      } else {
        assert.equal(p.rect.y, 0);
        assert.equal(p.rect.height, layout.size.height);
      }
    }
    // Every forward next edge runs with the flow.
    const issues = m.checkProcessGeometry(layout, spec);
    assert.ok(!issues.some((i) => i.code === "against-flow"));
  }
});

test("TB and LR mirror each other: the flow runs down or right", async () => {
  const text = await fixture("valid-process-min.yaml");
  const tb = (await lay(text, "TB")).layout;
  const lr = (await lay(text, "LR")).layout;
  const ids = ["start", "order", "end"];
  for (let k = 1; k < ids.length; k++) {
    assert.ok(
      centre(step(tb, ids[k]).rect).y > centre(step(tb, ids[k - 1]).rect).y,
    );
    assert.equal(
      centre(step(tb, ids[k]).rect).x,
      centre(step(tb, ids[k - 1]).rect).x,
    );
    assert.ok(
      centre(step(lr, ids[k]).rect).x > centre(step(lr, ids[k - 1]).rect).x,
    );
    assert.equal(
      centre(step(lr, ids[k]).rect).y,
      centre(step(lr, ids[k - 1]).rect).y,
    );
  }
  assert.deepEqual(
    tb.next.map((n) => `${n.sourceSide}>${n.targetSide}`),
    ["bottom>top", "bottom>top"],
  );
  assert.deepEqual(
    lr.next.map((n) => `${n.sourceSide}>${n.targetSide}`),
    ["right>left", "right>left"],
  );
  // Straight chain: two-point routes.
  assert.ok(tb.next.every((n) => n.points.length === 2));
  assert.ok(lr.next.every((n) => n.points.length === 2));
  // Without `direction:` a process is TB.
  const plain = await lay(text);
  assert.equal(plain.layout.direction, "TB");
});

test("no lanes: plain layered, no lane geometry, every cell is the whole drawing", async () => {
  const text = await fixture("valid-process-nolanes.yaml");
  for (const dir of ["TB", "LR"]) {
    const { spec, layout } = await lay(text, dir);
    assert.deepEqual(layout.lanes, []);
    assert.deepEqual(layout.phases, []);
    const whole = { x: 0, y: 0, ...layout.size };
    for (const s of layout.steps) {
      assert.deepEqual(s.cell, whole);
      assert.ok(within(s.rect, whole));
    }
    assert.deepEqual(errors(layout, spec), []);
    // Ranks follow the flow.
    assert.ok(step(layout, "submitted").layer < step(layout, "check").layer);
    assert.ok(step(layout, "merge").layer < step(layout, "pay").layer);
  }
});

test("phases only: phase bands span the whole width, steps sit in their phase", async () => {
  const text = proc(`phases:
  - { id: plan, title: Plan }
  - { id: build, title: Build }
  - { id: empty, title: An empty phase still draws }
steps:
  - { id: a, type: start, title: Start, phase: plan }
  - { id: b, title: Write the plan, phase: plan }
  - { id: c, title: Build it, phase: build }
  - { id: d, type: end, title: Done, phase: build }
next:
  - a -> b
  - b -> c
  - c -> d
`);
  for (const dir of ["TB", "LR"]) {
    const { spec, layout } = await lay(text, dir);
    assert.deepEqual(layout.lanes, []);
    assert.deepEqual(
      layout.phases.map((p) => p.id),
      ["plan", "build", "empty"],
    );
    for (const p of layout.phases) {
      if (dir === "TB") assert.equal(p.rect.width, layout.size.width);
      else assert.equal(p.rect.height, layout.size.height);
      assert.ok((dir === "TB" ? p.rect.height : p.rect.width) >= K.EMPTY_PHASE);
    }
    const phase = new Map(layout.phases.map((p) => [p.id, p]));
    for (const [id, ph] of [
      ["a", "plan"],
      ["b", "plan"],
      ["c", "build"],
      ["d", "build"],
    ]) {
      assert.ok(
        within(step(layout, id).rect, phase.get(ph).content),
        `${id} ${dir}`,
      );
      assert.deepEqual(step(layout, id).cell, phase.get(ph).content);
    }
    assert.deepEqual(errors(layout, spec), []);
  }
});

// ── Branches, merges, gateways, loops ───────────────────────────────────────────────

test("a decision branches Yes/No to distinct sides with labels at the origin; the merge takes both in at one side", async () => {
  const text = await fixture("valid-process-nolanes.yaml");
  for (const dir of ["TB", "LR"]) {
    const { spec, layout } = await lay(text, dir);
    const yes = next(layout, "check->auto");
    const no = next(layout, "check->manager");
    assert.notEqual(yes.sourceSide, no.sourceSide, dir);
    const forwardSide = dir === "TB" ? "bottom" : "right";
    const sides = new Set([yes.sourceSide, no.sourceSide]);
    // Left/right (TB) or top/bottom (LR), or one continues with the flow.
    const across = dir === "TB" ? ["left", "right"] : ["top", "bottom"];
    assert.ok(
      [...sides].every((s) => across.includes(s) || s === forwardSide),
      [...sides].join(),
    );
    assert.equal(yes.label.lines.join(" "), "Yes");
    assert.equal(no.label.lines.join(" "), "No");
    // The label sits at the origin: within a label's reach of the first point, clear of every shape.
    for (const r of [yes, no]) {
      const p = r.points[0];
      const box = r.label.box;
      const dx = Math.max(box.x - p.x, 0, p.x - (box.x + box.width));
      const dy = Math.max(box.y - p.y, 0, p.y - (box.y + box.height));
      assert.ok(
        dx <= K.LABEL_GAP + 1 && dy <= K.LABEL_GAP + 1,
        `${r.id} ${dir} ${dx},${dy}`,
      );
      for (const s of layout.steps)
        assert.ok(!overlaps(box, s.rect), `${r.id} over ${s.id}`);
    }
    assert.ok(!overlaps(yes.label.box, no.label.box));
    // The merge: both paths in at the same side and point.
    const ins = layout.next.filter((n) => n.id.endsWith("->merge"));
    assert.equal(ins.length, 2);
    assert.equal(ins[0].targetSide, ins[1].targetSide);
    assert.deepEqual(ins[0].points.at(-1), ins[1].points.at(-1));
    assert.deepEqual(errors(layout, spec), []);
  }
});

test("side-assignment rule: an aligned branch continues with the flow, the other leaves by its side; a default edge gets its mark", async () => {
  const text = proc(`steps:
  - { id: s, type: start }
  - { id: q, type: decision, title: In stock? }
  - { id: ship, title: Ship it }
  - { id: order, title: Order from the supplier }
  - { id: e, type: end }
next:
  - s -> q
  - q -> ship: Yes
  - { from: q, to: order, label: No, default: true }
  - ship -> e
  - order -> e
`);
  const { layout } = await lay(text, "TB");
  const yes = next(layout, "q->ship");
  const no = next(layout, "q->order");
  const q = centre(step(layout, "q").rect);
  for (const r of [yes, no]) {
    const t = centre(step(layout, r.id.split("->")[1]).rect);
    const expected =
      Math.abs(t.x - q.x) <= 4 ? "bottom" : t.x < q.x ? "left" : "right";
    if (r.sourceSide !== "bottom") assert.equal(r.sourceSide, expected, r.id);
  }
  assert.notEqual(yes.sourceSide, no.sourceSide);
  assert.ok(no.defaultMark, "default edge has its slash mark");
  assert.ok(!yes.defaultMark);
  const [a, b] = no.points;
  const mark = no.defaultMark.at;
  assert.ok(
    (mark.x === a.x &&
      mark.y > Math.min(a.y, b.y) - 0.01 &&
      mark.y < Math.max(a.y, b.y) + 0.01) ||
      (mark.y === a.y &&
        mark.x > Math.min(a.x, b.x) - 0.01 &&
        mark.x < Math.max(a.x, b.x) + 0.01),
    "the mark sits on the first segment",
  );
});

test("a parallel gateway splits to distinct sides and the join takes every branch in at its top", async () => {
  const text = proc(`steps:
  - { id: s, type: start }
  - { id: fork, type: gateway, gateway: parallel }
  - { id: a, title: Provision the tenant }
  - { id: b, title: Train the users }
  - { id: c, title: Migrate the data }
  - { id: join, type: gateway, gateway: parallel }
  - { id: e, type: end }
next:
  - s -> fork
  - fork -> a
  - fork -> b
  - fork -> c
  - a -> join
  - b -> join
  - c -> join
  - join -> e
`);
  for (const dir of ["TB", "LR"]) {
    const { spec, layout } = await lay(text, dir);
    const outs = layout.next.filter((n) => n.id.startsWith("fork->"));
    assert.equal(new Set(outs.map((o) => o.sourceSide)).size, 3, dir);
    const ins = layout.next.filter((n) => n.id.endsWith("->join"));
    assert.ok(
      ins.every((n) => n.targetSide === (dir === "TB" ? "top" : "left")),
    );
    assert.equal(
      new Set(ins.map((n) => JSON.stringify(n.points.at(-1)))).size,
      1,
    );
    // The three branches share a layer.
    assert.equal(
      new Set(["a", "b", "c"].map((id) => step(layout, id).layer)).size,
      1,
    );
    assert.deepEqual(errors(layout, spec), []);
  }
});

test("a loop back edge is reported as such, leaves by a side and never crosses a shape; a self loop has four segments", async () => {
  const text = proc(`steps:
  - { id: s, type: start }
  - { id: draft, title: Draft the text }
  - { id: review, title: Review }
  - { id: ok, type: decision, title: Approved? }
  - { id: e, type: end }
next:
  - s -> draft
  - draft -> review
  - review -> ok
  - ok -> e: Yes
  - ok -> draft: No
  - review -> review: again
`);
  for (const dir of ["TB", "LR"]) {
    const { spec, layout } = await lay(text, dir);
    const issues = m.checkProcessGeometry(layout, spec);
    assert.deepEqual(
      issues
        .filter((i) => i.code === "back-edge")
        .map((i) => i.ids[0])
        .sort(),
      ["ok->draft", "review->review"],
    );
    assert.deepEqual(errors(layout, spec), [], dir);
    const loop = next(layout, "ok->draft");
    const across = dir === "TB" ? ["left", "right"] : ["top", "bottom"];
    assert.ok(across.includes(loop.sourceSide), loop.sourceSide);
    assert.equal(loop.label.lines.join(" "), "No");
    const self = next(layout, "review->review");
    assert.ok(
      self.points.length >= 5,
      "a self loop has at least four segments",
    );
    assert.ok(orthogonal(self.points));
    assert.equal(self.label.lines.join(" "), "again");
  }
});

// ── Annotations, text, subprocess ───────────────────────────────────────────────────

test("an annotation sits beside its target, inside the target's cell, with a straight association", async () => {
  for (const dir of ["TB", "LR"]) {
    const { spec, layout } = await lay(SALES_HANDOFF, dir);
    const link = spec.edges.find((e) => e.type === "proc/association");
    const note = step(layout, link.source);
    const target = step(layout, link.target);
    assert.deepEqual(note.cell, target.cell);
    assert.ok(within(note.rect, target.cell));
    assert.equal(note.layer, target.layer);
    const nc = centre(note.rect);
    const tc = centre(target.rect);
    if (dir === "TB") {
      assert.equal(nc.y, tc.y);
      assert.ok(note.rect.x >= target.rect.x + target.rect.width);
    } else {
      assert.equal(nc.x, tc.x);
      assert.ok(note.rect.y >= target.rect.y + target.rect.height);
    }
    const route = layout.associations.find((a) => a.id === link.id);
    assert.equal(route.points.length, 2);
    // From the annotation to its step.
    const [from, to] = route.points;
    assert.ok(dir === "TB" ? from.x === note.rect.x : from.y === note.rect.y);
    assert.ok(
      dir === "TB"
        ? to.x === target.rect.x + target.rect.width
        : to.y === target.rect.y + target.rect.height,
    );
  }
});

test("a long title wraps inside its shape; a decision's text fits inside the diamond", async () => {
  const long =
    "Collect every signed approval from finance, legal and the regional sales director";
  const text = proc(`steps:
  - { id: s, type: start }
  - { id: t, title: "${long}" }
  - { id: d, type: decision, title: Is the customer a strategic account? }
  - { id: e, type: end }
next:
  - s -> t
  - t -> d
  - d -> e: Yes
  - d -> t: No
`);
  const { spec, layout } = await lay(text, "TB");
  const t = step(layout, "t");
  assert.ok(t.label.lines.length >= 3, t.label.lines.join("|"));
  assert.equal(t.label.lines.join(" "), long);
  for (const line of t.label.lines)
    assert.ok(m.estimateProcMeasure("step", line) <= K.TASK_TEXT_MAX, line);
  assert.ok(within(t.label.box, t.rect));
  assert.equal(t.label.fontSize, m.PROC_TEXT.step.fontSize);
  assert.equal(t.label.lineHeight, m.PROC_TEXT.step.lineHeight);
  assert.equal(t.label.box.height, t.label.lines.length * t.label.lineHeight);
  const d = step(layout, "d");
  const box = d.label.box;
  // A centred box fits a rhombus when w/W + h/H <= 1.
  assert.ok(
    box.width / d.rect.width + box.height / d.rect.height <= 1,
    JSON.stringify(d),
  );
  assert.deepEqual(centre(box).x.toFixed(0), centre(d.rect).x.toFixed(0));
  assert.deepEqual(errors(layout, spec), []);
});

test("every step type gets its shape; small shapes carry their text beside them", async () => {
  const text = proc(`steps:
  - { id: s, type: start, title: Begin }
  - { id: t, title: Task }
  - { id: g, type: gateway, title: Route by region }
  - { id: doc, type: document, title: Invoice }
  - { id: data, type: data, title: Ledger }
  - { id: ev, type: event, title: Payment received }
  - { id: sub, type: subprocess, title: Collect the payment }
  - { id: e, type: end }
next:
  - s -> t
  - t -> g
  - g -> doc
  - doc -> data
  - data -> ev
  - ev -> sub
  - sub -> e
`);
  for (const dir of ["TB", "LR"]) {
    const { spec, layout } = await lay(text, dir);
    assert.deepEqual(errors(layout, spec), [], dir);
    assert.equal(step(layout, "g").rect.width, K.GATEWAY_SIZE);
    assert.equal(step(layout, "ev").rect.width, K.EVENT_SIZE);
    assert.equal(step(layout, "e").rect.width, K.TERMINAL_BARE_W);
    assert.equal(step(layout, "e").label, undefined);
    for (const id of ["g", "ev"]) {
      const g = step(layout, id);
      assert.ok(!overlaps(g.label.box, g.rect), `${id} text beside its shape`);
      assert.ok(within(g.label.box, g.cell));
    }
    // The event's text sits on the cross-axis side: right in TB, below in LR.
    const ev = step(layout, "ev");
    if (dir === "TB") assert.ok(ev.label.box.x >= ev.rect.x + ev.rect.width);
    else assert.ok(ev.label.box.y >= ev.rect.y + ev.rect.height);
    // A subprocess keeps room for its marker below the text.
    const sub = step(layout, "sub");
    assert.ok(
      sub.rect.y + sub.rect.height - (sub.label.box.y + sub.label.box.height) >=
        K.SUBPROCESS_MARKER_H,
    );
    for (const id of ["t", "doc", "data", "sub", "s"])
      assert.ok(within(step(layout, id).label.box, step(layout, id).rect), id);
  }
});

test("a subprocess step lays out like a task with its marker room and stays in its cell", async () => {
  const text = await fixture("valid-process-full.yaml");
  for (const dir of ["TB", "LR"]) {
    const { layout } = await lay(text, dir);
    for (const id of ["review", "onboard"]) {
      const s = step(layout, id);
      assert.ok(within(s.rect, s.cell), id);
      assert.ok(s.rect.height >= K.TASK_MIN_H + 0);
      assert.ok(within(s.label.box, s.rect));
    }
    // The lane icon gets room in its header.
    const delivery = layout.lanes.find((l) => l.id === "delivery");
    assert.ok(delivery.icon);
    assert.ok(within(delivery.icon, delivery.header));
    assert.ok(!overlaps(delivery.icon, delivery.title.box));
    // The step icon too.
    const provision = step(layout, "provision");
    assert.ok(provision.icon && within(provision.icon, provision.rect));
    assert.ok(!overlaps(provision.icon, provision.label.box));
  }
});

// ── Overrides (P4c) ─────────────────────────────────────────────────────────────────

test("overrides: a dragged step is clamped into its cell, other steps keep their place, edges re-route", async () => {
  for (const dir of ["TB", "LR"]) {
    const base = (await lay(SALES_HANDOFF, dir)).layout;
    const moved = step(base, "provision");
    const far = { x: moved.rect.x + 5000, y: moved.rect.y - 5000 };
    const { spec, layout } = await lay(SALES_HANDOFF, dir, {
      positions: { provision: far },
    });
    const p = step(layout, "provision");
    assert.ok(within(p.rect, p.cell), "clamped into the cell");
    assert.deepEqual(p.cell, moved.cell);
    // P2b: the drag footprint keeps its escapes in too, so the helper P4c calls decides.
    const expected = fam.dragClamp(base, "provision", far);
    assert.deepEqual({ x: p.rect.x, y: p.rect.y }, expected);
    for (const s of base.steps)
      if (s.id !== "provision")
        assert.deepEqual(step(layout, s.id).rect, s.rect, s.id);
    assert.deepEqual(layout.lanes, base.lanes);
    assert.deepEqual(layout.phases, base.phases);
    // Its edges were re-routed to its new place and still attach to its sides.
    for (const id of ["handoff->provision", "provision->kickoff"]) {
      assert.notDeepEqual(next(layout, id).points, next(base, id).points, id);
      assert.ok(orthogonal(next(layout, id).points), id);
    }
    const issues = m.checkProcessGeometry(layout, spec);
    assert.ok(
      !issues.some((i) =>
        ["bad-endpoint", "non-orthogonal", "step-outside-cell"].includes(
          i.code,
        ),
      ),
    );
  }
  // The pure clamp P4c calls while dragging.
  const cell = { x: 100, y: 50, width: 300, height: 200 };
  const size = { width: 120, height: 40 };
  assert.deepEqual(m.clampStepPosition({ x: 0, y: 0 }, size, cell), {
    x: 100,
    y: 50,
  });
  assert.deepEqual(m.clampStepPosition({ x: 999, y: 999 }, size, cell), {
    x: 280,
    y: 210,
  });
  assert.deepEqual(m.clampStepPosition({ x: 150.4, y: 60.6 }, size, cell), {
    x: 150,
    y: 61,
  });
  assert.deepEqual(
    m.clampStepPosition({ x: 5, y: 5 }, { width: 400, height: 10 }, cell),
    { x: 100, y: 50 },
  );
});

// ── Determinism and the registry ────────────────────────────────────────────────────

test("determinism: the same input gives byte-identical output", async () => {
  for (const text of [SALES_HANDOFF, await fixture("valid-process-full.yaml")])
    for (const dir of ["TB", "LR"]) {
      const a = JSON.stringify((await lay(text, dir)).layout);
      const b = JSON.stringify((await lay(text, dir)).layout);
      assert.equal(a, b);
    }
});

test("registry: registered for process it attaches the contract shapes; undo restores the previous registration", async () => {
  // Independent of the default registration (P4a registers the family for `process` at
  // switch-on): register explicitly, assert, then restore whatever was registered before.
  const before = m.familyFor("process");
  const fam = m.swimlaneLayeredFamily;
  assert.equal(fam.id, "swimlane-layered");
  assert.equal(fam.manual, "free");
  assert.deepEqual(fam.axes, { direction: true });
  const undo = m.registerFamily("process", fam);
  try {
    assert.equal(m.familyFor("process"), fam);
    const { spec, view } = compile(await fixture("valid-process-full.yaml"));
    const scene = m.toReactFlow(spec, m.PROCESS_DEFINITIONS);
    const result = await m.layoutWithFamily(
      m.familyFor("process"),
      scene,
      { direction: view.direction, noteAnchors: {}, collapse: [] },
      () => undefined,
    );
    assert.equal(result.engine, "elk");
    assert.ok(result.process);
    assert.deepEqual(result.process, await m.layoutProcess(spec, view));
    const byId = new Map(result.nodes.map((n) => [n.id, n]));
    for (const lane of result.process.lanes) {
      const n = byId.get(lane.id);
      assert.equal(n.zIndex, -1);
      assert.deepEqual(n.position, { x: lane.rect.x, y: lane.rect.y });
      assert.equal(n.width, lane.rect.width);
      assert.equal(n.data.geometry.orientation, "column");
      assert.equal(
        n.data.title,
        spec.nodes.find((x) => x.id === lane.id).data.title,
      );
      assert.equal(n.data.geometry.id, undefined);
    }
    for (const phase of result.process.phases) {
      const n = byId.get(phase.id);
      assert.equal(n.zIndex, -2);
      assert.equal(n.height, phase.rect.height);
    }
    for (const s of result.process.steps) {
      const n = byId.get(s.id);
      assert.deepEqual(n.position, { x: s.rect.x, y: s.rect.y });
      assert.equal(n.width, s.rect.width);
      assert.equal(n.height, s.rect.height);
      assert.deepEqual(n.data.geometry.cell, s.cell);
      assert.equal(typeof n.data.stepType, "string");
    }
    const edges = new Map(result.edges.map((e) => [e.id, e]));
    for (const r of result.process.next) {
      const e = edges.get(r.id);
      assert.deepEqual(e.data.route.points, r.points);
      assert.equal(typeof e.data.order, "number");
    }
    for (const r of result.process.associations)
      assert.deepEqual(edges.get(r.id).data.route.points, r.points);
    // measure records the widths the layout reads.
    const sizes = fam.measure(scene, () => ({ width: 50, height: 18 }));
    assert.ok([...sizes.keys()].some((k) => k.includes("Lead received")));
    assert.ok([...sizes.values()].every((s) => s.width === 50));
  } finally {
    undo();
  }
  assert.equal(m.familyFor("process"), before);
});

// ── Refine round 1: one failing-first test per review finding ────────────────────────

const allLabels = (layout) => [
  ...layout.next
    .filter((n) => n.label)
    .map((n) => ({ id: n.id, box: n.label.box })),
  ...layout.steps
    .filter((s) => s.label && !within(s.label.box, s.rect))
    .map((s) => ({ id: s.id, box: s.label.box })),
];
/** Whether a horizontal or vertical segment enters the open interior of `r`. */
const hits = (a, b, r, inset = 0.5) => {
  const x0 = r.x + inset;
  const x1 = r.x + r.width - inset;
  const y0 = r.y + inset;
  const y1 = r.y + r.height - inset;
  if (a.y === b.y)
    return (
      a.y > y0 && a.y < y1 && Math.max(a.x, b.x) > x0 && Math.min(a.x, b.x) < x1
    );
  return (
    a.x > x0 && a.x < x1 && Math.max(a.y, b.y) > y0 && Math.min(a.y, b.y) < y1
  );
};
const routeThrough = (points, r) =>
  points.some((p, k) => k > 0 && hits(points[k - 1], p, r));
const codesOf = (layout, spec) =>
  m.checkProcessGeometry(layout, spec).map((i) => i.code);

test("F1: a tall isolated step never merges two layers of another component", async () => {
  const text = proc(`steps:
  - { id: a, type: start, title: A }
  - { id: b, title: B }
  - { id: c, title: C }
  - { id: d, type: end, title: D }
  - { id: lone, type: subprocess, title: "An isolated subprocess whose long title wraps over four lines of text in the box" }
next:
  - a -> b
  - b -> c
  - c -> d
`);
  for (const dir of ["TB", "LR"]) {
    const { spec, layout } = await lay(text, dir);
    const L = (id) => step(layout, id).layer;
    assert.ok(
      L("a") < L("b") && L("b") < L("c") && L("c") < L("d"),
      `${dir}: ${["a", "b", "c", "d"].map(L)}`,
    );
    assert.ok(!codesOf(layout, spec).includes("back-edge"), dir);
    assert.deepEqual(errors(layout, spec), []);
  }
});

test("F2: forward edges never run against the flow (random graphs with loops)", async () => {
  let checked = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const n = 12 + (seed % 14);
    const text = randomProcess(seed, n, {
      loops: 2 + (seed % 4),
      selfLoops: seed % 3,
    });
    for (const dir of ["TB", "LR"]) {
      const { spec, layout } = await lay(text, dir);
      const against = m
        .checkProcessGeometry(layout, spec)
        .filter((i) => i.code === "against-flow");
      assert.deepEqual(
        against.map((i) => i.message),
        [],
        `seed ${seed} ${dir}`,
      );
      checked++;
    }
  }
  for (const [n, loops] of [
    [60, 20],
    [100, 30],
  ]) {
    const big = randomProcess(n + loops, n, { loops });
    for (const dir of ["TB", "LR"]) {
      const { spec, layout } = await lay(big, dir);
      const against = codesOf(layout, spec).filter((c) => c === "against-flow");
      assert.equal(against.length, 0, `${n}+${loops} ${dir}`);
    }
  }
  assert.equal(checked, 80);
});

test("F2/F4/F7/F8/F9: random graphs lay out with zero geometry errors", async () => {
  const failures = [];
  let near = 0;
  const shared = [];
  for (let seed = 100; seed < 160; seed++) {
    const text = randomProcess(seed, 12 + (seed % 14), {
      loops: 1 + (seed % 3),
      notes: seed % 3,
      selfLoops: seed % 2,
    });
    for (const dir of ["TB", "LR"]) {
      const { spec, layout } = await lay(text, dir);
      const e = errors(layout, spec);
      if (e.length)
        failures.push(`seed ${seed} ${dir}: ${e.slice(0, 2).join("; ")}`);
      near += tightParallels(layout, spec).length;
      for (const i of m.checkProcessGeometry(layout, spec))
        if (i.code === "edge-overlap") shared.push(`${seed}${dir} ${i.ids}`);
    }
  }
  assert.deepEqual(failures, []);
  // Parallel runs of unrelated routes closer than a track (P2b refine A: at most the 7 counted
  // before the compaction).
  assert.ok(near <= 7, `${near} near-parallel runs`);
  // Pairs of routes drawn on top of each other along one line (`edge-overlap`, info): the
  // router still leaves such runs (P2c: 79; the P2b refine 2 code, with its stale track
  // assignments, 81; counted per segment pair, forks and merges by source or target side). May
  // only go down.
  assert.ok(shared.length <= 79, `${shared.length} shared runs`);
});

test("F3: performance budgets and a deterministic work budget", async () => {
  const time = async (text, dir) => {
    const { spec, view } = compile(withDirection(text, dir));
    const t0 = performance.now();
    const layout = await m.layoutProcess(spec, view);
    return { ms: performance.now() - t0, layout, spec };
  };
  await time(randomProcess(3, 20), "TB"); // warm ELK and the JIT
  const mid = randomProcess(11, 100, { loops: 30 });
  const large = randomProcess(12, 200, { loops: 30, notes: 60 });
  // A wall-clock budget only means something with cores to spare. Parallel gates pushed the
  // load past 60 on 16 cores and failed this test on unchanged code, so past twice the core
  // count the times are reported, not asserted.
  const busy = loadavg()[0] > 2 * availableParallelism();
  for (const dir of ["TB", "LR"]) {
    const a = await time(mid, dir);
    const b = await time(large, dir);
    console.log(
      `# perf ${dir}: 100+30 ${a.ms.toFixed(0)} ms, 200+30+60 ${b.ms.toFixed(0)} ms` +
        (busy ? ` (load ${loadavg()[0].toFixed(0)}: not asserted)` : ""),
    );
    if (busy) continue;
    // Budgets: 0.5 s and 2 s on the dev host; three times that here so a slow CI box passes.
    assert.ok(
      a.ms < 1500,
      `100 steps + 30 loops ${dir}: ${a.ms.toFixed(0)} ms`,
    );
    assert.ok(
      b.ms < 6000,
      `200 steps + 30 loops + 60 notes ${dir}: ${b.ms.toFixed(0)} ms`,
    );
  }
  // The router gives up after a fixed number of expansions, never after a wall-clock time.
  const line = (at) => ({ at });
  const grid = {
    xs: [0, 50, 100, 150, 200].map(line),
    ys: [0, 50, 100, 150, 200].map(line),
    obstacles: [{ x: 60, y: 60, width: 80, height: 80 }],
    bounds: { x: 0, y: 0, width: 200, height: 200 },
  };
  const request = {
    start: { x: 0, y: 100 },
    startSide: "right",
    startEscape: 10,
    end: { x: 200, y: 100 },
    endSide: "left",
    endEscape: 10,
  };
  assert.ok(m.routeOrthogonal(grid, request));
  assert.equal(m.routeOrthogonal(grid, { ...request, budget: 3 }), null);
});

test("F4: a +u branch label stays clear of an event's beside text", async () => {
  const text = proc(`steps:
  - { id: s, type: start }
  - { id: ev, type: event, title: Payment received from the customer bank }
  - { id: t, title: Book it }
  - { id: e, type: end }
next:
  - s -> ev
  - ev -> t: Paid
  - t -> e
`);
  for (const dir of ["TB", "LR"]) {
    const { spec, layout } = await lay(text, dir);
    const ev = step(layout, "ev");
    assert.ok(ev.label.lines.length >= 2);
    assert.ok(!overlaps(next(layout, "ev->t").label.box, ev.label.box), dir);
    assert.deepEqual(errors(layout, spec), [], dir);
  }
});

test("F5: the crossing penalty is charged for routes lying on grid lines", () => {
  const line = (at) => ({ at });
  const grid = {
    xs: [0, 50, 100].map(line),
    ys: [0, 50, 100].map(line),
    obstacles: [],
    bounds: { x: 0, y: 0, width: 100, height: 100 },
  };
  const request = {
    start: { x: 0, y: 50 },
    startSide: "right",
    startEscape: 10,
    end: { x: 100, y: 50 },
    endSide: "left",
    endEscape: 10,
    source: "p",
    target: "q",
  };
  const free = m.routeOrthogonal(grid, request);
  const crossed = m.routeOrthogonal(grid, {
    ...request,
    existing: [
      { a: { x: 50, y: 0 }, b: { x: 50, y: 100 }, source: "x", target: "y" },
    ],
  });
  assert.equal(crossed.cost - free.cost, K.CROSS_COST);
});

test("F6: two labelled self loops on one step get separate labels", async () => {
  const text = proc(`steps:
  - { id: s, type: start }
  - { id: t, title: Try it }
  - { id: e, type: end }
next:
  - s -> t
  - t -> t: again
  - t -> t: once more
  - t -> e
`);
  for (const dir of ["TB", "LR"]) {
    const { spec, layout } = await lay(text, dir);
    const a = next(layout, "t->t").label.box;
    const b = next(layout, "t->t#2").label.box;
    assert.ok(!overlaps(a, b), dir);
    assert.deepEqual(errors(layout, spec), [], dir);
  }
});

test("F7: self loops stay clear of their label, a gateway's text and the lane header", async () => {
  const text = proc(`lanes:
  - { id: a, title: Lane A }
  - { id: b, title: Lane B }
steps:
  - { id: t, title: First step, lane: a }
  - { id: g, type: gateway, title: Route by region, lane: a }
  - { id: e, type: end, lane: b }
next:
  - t -> t: retry after a short wait
  - t -> t: again
  - t -> t: and again
  - t -> g
  - g -> g: loop
  - g -> e
`);
  for (const dir of ["TB", "LR"]) {
    const { spec, layout } = await lay(text, dir);
    const g = step(layout, "g");
    for (const r of layout.next) {
      for (const l of allLabels(layout))
        assert.ok(
          !routeThrough(r.points, l.box),
          `${dir} ${r.id} through label of ${l.id}`,
        );
      assert.ok(
        !routeThrough(r.points, g.label.box),
        `${dir} ${r.id} gateway text`,
      );
      for (const lane of layout.lanes)
        assert.ok(
          !routeThrough(r.points, lane.header),
          `${dir} ${r.id} through ${lane.id} header`,
        );
    }
    assert.deepEqual(errors(layout, spec), [], dir);
  }
});

test("F8: an association never runs through its event's beside text", async () => {
  const text = proc(`steps:
  - { id: s, type: start }
  - { id: ev, type: event, title: Payment received }
  - { id: e, type: end }
  - { type: annotation, title: Usually within a day, at: ev }
next:
  - s -> ev
  - ev -> e
`);
  for (const dir of ["TB", "LR"]) {
    const { spec, layout } = await lay(text, dir);
    const ev = step(layout, "ev");
    for (const a of layout.associations)
      assert.ok(!routeThrough(a.points, ev.label.box), dir);
    assert.deepEqual(errors(layout, spec), [], dir);
  }
});

test("F9: back-edge and self-loop labels are obstacles for every other route", async () => {
  const texts = [SALES_HANDOFF];
  for (let seed = 200; seed < 260; seed++)
    texts.push(
      randomProcess(seed, 14 + (seed % 10), {
        loops: 3 + (seed % 3),
        selfLoops: 1 + (seed % 2),
      }),
    );
  const failures = [];
  for (const text of texts)
    for (const dir of ["TB", "LR"]) {
      const { layout } = await lay(text, dir);
      for (const r of [...layout.next, ...layout.associations])
        for (const l of allLabels(layout))
          if (routeThrough(r.points, l.box))
            failures.push(`${dir} ${r.id} through ${l.id}`);
    }
  assert.deepEqual(failures.slice(0, 5), []);
});

test("F10: the geometry check covers labels, beside texts, headers, bounds, cells and crossings", async () => {
  const { spec, layout } = await lay(SALES_HANDOFF, "TB");
  const clone = () => structuredClone(layout);
  const through = (b, id, r) => {
    const e = next(b, id);
    const c = { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    const [p0, pn] = [e.points[0], e.points.at(-1)];
    // Across `r` along its centre line, to beyond its far edge.
    const far = p0.x > c.x ? r.x - 10 : r.x + r.width + 10;
    e.points = [
      p0,
      { x: p0.x, y: c.y },
      { x: far, y: c.y },
      { x: far, y: pn.y - 30 },
      { x: pn.x, y: pn.y - 30 },
      pn,
    ];
  };
  // A route through another edge's label.
  let b = clone();
  through(b, "kickoff->live", next(b, "qualified->lost").label.box);
  assert.ok(codesOf(b, spec).includes("edge-crosses-label"));
  // A route through a band header.
  b = clone();
  through(b, "kickoff->live", b.lanes[1].header);
  assert.ok(codesOf(b, spec).includes("edge-crosses-header"));
  // A route leaving the drawing.
  b = clone();
  const k = next(b, "kickoff->live");
  k.points = [
    k.points[0],
    { x: k.points[0].x, y: k.points[0].y + 10 },
    { x: -40, y: k.points[0].y + 10 },
    { x: -40, y: k.points.at(-1).y - 20 },
    { x: k.points.at(-1).x, y: k.points.at(-1).y - 20 },
    k.points.at(-1),
  ];
  assert.ok(codesOf(b, spec).includes("out-of-bounds"));
  // A branch label outside its step's cell.
  b = clone();
  next(b, "accepted->revise").label.box.x += 2000;
  assert.ok(codesOf(b, spec).includes("label-outside-cell"));
  // A cell that is not lane content ∩ phase content.
  b = clone();
  step(b, "discovery").cell = { x: 0, y: 0, ...b.size };
  assert.ok(codesOf(b, spec).includes("bad-cell"));
  // An association with more than one bend is reported (info).
  b = clone();
  const assoc = b.associations[0];
  const [p, q] = [assoc.points[0], assoc.points.at(-1)];
  assoc.points = [
    p,
    { x: p.x, y: p.y + 30 },
    { x: (p.x + q.x) / 2, y: p.y + 30 },
    { x: (p.x + q.x) / 2, y: q.y },
    q,
  ];
  const info = m
    .checkProcessGeometry(b, spec)
    .filter((i) => i.severity === "info")
    .map((i) => i.code);
  assert.ok(info.includes("association-bends"));
  // Edge–edge crossings are counted (info).
  b = clone();
  const h = next(b, "handoff->provision");
  const v = next(b, "contract->handoff");
  const at = {
    x: (h.points[0].x + h.points.at(-1).x) / 2,
    y: (h.points[0].y + h.points.at(-1).y) / 2,
  };
  v.points = [
    { x: at.x - 60, y: at.y },
    { x: at.x + 60, y: at.y },
  ];
  const crossing = m
    .checkProcessGeometry(b, spec)
    .find((i) => i.code === "edge-crossing");
  assert.ok(crossing, "a crossing is reported");
  assert.equal(crossing.severity, "info");
  assert.match(crossing.message, /\d/);
  // A beside text outside its cell, and a route through a beside text.
  const ev = await lay(
    proc(
      "lanes:\n  - { id: a }\n  - { id: b }\nsteps:\n  - { id: s, type: start, lane: a }\n  - { id: ev, type: event, title: Payment received, lane: a }\nnext:\n  - s -> ev\n",
    ),
    "TB",
  );
  b = structuredClone(ev.layout);
  step(b, "ev").label.box.x += 3000;
  assert.ok(codesOf(b, ev.spec).includes("label-outside-cell"));
  b = structuredClone(ev.layout);
  through(b, "s->ev", step(b, "ev").label.box);
  assert.ok(codesOf(b, ev.spec).includes("edge-crosses-label"));
  assert.deepEqual(errors(layout, spec), []);
});

test("F11: placeProcess is pure: the same model placed twice gives the same layout", async () => {
  const { spec, view } = compile(
    proc(`steps:
  - { id: s, type: start }
  - { id: t, title: Try }
  - { id: e, type: end }
next:
  - s -> t
  - t -> t: again
  - t -> e
`),
  );
  const model = m.buildProcessModel(spec, view);
  const ranks = await m.rankProcess(model);
  const a = m.placeProcess(model, ranks);
  const b = m.placeProcess(model, ranks);
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  assert.deepEqual(a, await m.layoutProcess(spec, view));
});

test("F12: a blocked aligned target never continues with the flow", () => {
  const sides = (branches, blocked) =>
    Object.fromEntries(m.branchSides(branches, blocked));
  // Aligned but blocked (a step stands between), plus a target to the right: one side.
  let s = sides([
    { id: "blocked", dv: 0, layers: 3, clear: false },
    { id: "right", dv: 200, layers: 1, clear: true },
  ]);
  assert.notEqual(s.blocked, "+u");
  assert.notEqual(s.blocked, s.right);
  // Aligned and clear continues; the blocked one takes a side.
  s = sides([
    { id: "near", dv: 0, layers: 1, clear: true },
    { id: "far", dv: 0, layers: 3, clear: false },
  ]);
  assert.equal(s.near, "+u");
  assert.ok(["-v", "+v"].includes(s.far));
  // A blocked side is never given out.
  s = sides(
    [
      { id: "left", dv: -100, layers: 1, clear: true },
      { id: "right", dv: 100, layers: 1, clear: true },
    ],
    ["+v"],
  );
  assert.equal(s.left, "-v");
  assert.equal(s.right, "+u");
});

test("F13: an association not beside its target is straight or single-bend when clear", async () => {
  const text = proc(`lanes:
  - { id: a }
  - { id: b }
steps:
  - { id: s, type: start, lane: a }
  - { id: t, title: Review, lane: a }
  - { id: e, type: end, lane: a }
  - { id: n, type: annotation, title: Legal reviews this, lane: b, at: t }
next:
  - s -> t
  - t -> e
`);
  for (const dir of ["TB", "LR"]) {
    const { spec, layout } = await lay(text, dir);
    const a = layout.associations[0];
    assert.ok(a.points.length <= 3, `${dir}: ${JSON.stringify(a.points)}`);
    assert.deepEqual(errors(layout, spec), [], dir);
    assert.ok(!codesOf(layout, spec).includes("association-bends"));
  }
});

test("F14: a dragged step keeps its whole footprint in its cell; non-finite coordinates are ignored", async () => {
  const text = proc(`lanes:
  - { id: a }
  - { id: b }
steps:
  - { id: s, type: start, lane: a }
  - { id: ev, type: event, title: Payment received, lane: a }
  - { id: e, type: end, lane: b }
next:
  - s -> ev
  - ev -> e
`);
  for (const dir of ["TB", "LR"]) {
    const base = (await lay(text, dir)).layout;
    const far = await lay(text, dir, {
      positions: { ev: { x: 99999, y: 99999 } },
    });
    const ev = step(far.layout, "ev");
    assert.ok(within(ev.label.box, ev.cell), `${dir}: text in its cell`);
    assert.ok(
      within(ev.label.box, far.layout.lanes[0].content),
      `${dir}: text in lane a`,
    );
    const placement = codesOf(far.layout, far.spec).filter((c) =>
      ["step-outside-cell", "label-outside-cell", "bad-cell"].includes(c),
    );
    assert.deepEqual(placement, [], dir);
    const nan = await lay(text, dir, {
      positions: { ev: { x: NaN, y: Infinity } },
    });
    assert.deepEqual(step(nan.layout, "ev").rect, step(base, "ev").rect, dir);
    const half = await lay(text, dir, {
      positions: { ev: { x: NaN, y: step(base, "ev").rect.y + 5 } },
    });
    assert.equal(step(half.layout, "ev").rect.x, step(base, "ev").rect.x);
    // `footprintReserve` measures one drawing (previews use `dragClamp`, see P2b-5): with
    // `clampStepPosition` it keeps the beside text and loops of that drawing in the cell.
    const g = step(base, "ev");
    const reserve = m.footprintReserve(base, "ev");
    const to = m.clampStepPosition(
      { x: 99999, y: 99999 },
      g.rect,
      g.cell,
      reserve,
    );
    assert.ok(
      to.x + g.rect.width + reserve.right <= g.cell.x + g.cell.width + 0.5,
    );
    assert.ok(
      to.y + g.rect.height + reserve.bottom <= g.cell.y + g.cell.height + 0.5,
    );
    assert.deepEqual(
      m.clampStepPosition(
        { x: NaN, y: NaN },
        { width: 10, height: 10 },
        g.cell,
      ),
      { x: g.cell.x, y: g.cell.y },
    );
  }
});

test("P3 observations: final segments are at least 24 px and routes keep 16 px from band rules", async () => {
  for (const dir of ["TB", "LR"]) {
    const { layout } = await lay(SALES_HANDOFF, dir);
    for (const r of layout.next) {
      const [a, b] = r.points.slice(-2);
      const len = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
      assert.ok(len >= 24, `${dir} ${r.id} last segment ${len}`);
    }
    const rulesX = new Set();
    const rulesY = new Set();
    for (const band of [...layout.lanes, ...layout.phases]) {
      rulesX
        .add(band.rect.x)
        .add(band.rect.x + band.rect.width)
        .add(band.content.x);
      rulesY
        .add(band.rect.y)
        .add(band.rect.y + band.rect.height)
        .add(band.content.y);
    }
    for (const r of layout.next)
      for (let k = 1; k < r.points.length; k++) {
        const [a, b] = [r.points[k - 1], r.points[k]];
        if (a.x === b.x && a.y !== b.y)
          for (const x of rulesX)
            assert.ok(
              Math.abs(a.x - x) >= 16,
              `${dir} ${r.id} runs ${Math.abs(a.x - x)} px from x=${x}`,
            );
        if (a.y === b.y && a.x !== b.x)
          for (const y of rulesY)
            assert.ok(
              Math.abs(a.y - y) >= 16,
              `${dir} ${r.id} runs ${Math.abs(a.y - y)} px from y=${y}`,
            );
      }
  }
});

// ── Refine round 2 ───────────────────────────────────────────────────────────────────

/** Segments of a route as [a, b] pairs, with its ends. */
const segmentsOf = (r, source, target) =>
  r.points
    .slice(1)
    .map((p, k) => ({ a: r.points[k], b: p, source, target, id: r.id }));
const endsOf = (spec) => new Map(spec.edges.map((e) => [e.id, e]));
/** Pairs of parallel segments of unrelated edges that overlap and sit closer than TRACK. */
function tightParallels(layout, spec) {
  const ends = endsOf(spec);
  const segs = [...layout.next, ...layout.associations].flatMap((r) => {
    const e = ends.get(r.id);
    return segmentsOf(r, e?.source, e?.target);
  });
  const out = [];
  for (let i = 0; i < segs.length; i++)
    for (let j = i + 1; j < segs.length; j++) {
      const s = segs[i];
      const t = segs[j];
      if (s.id === t.id || s.source === t.source || s.target === t.target)
        continue;
      const sh = s.a.y === s.b.y;
      const th = t.a.y === t.b.y;
      if (sh !== th) continue;
      const d = sh ? Math.abs(s.a.y - t.a.y) : Math.abs(s.a.x - t.a.x);
      if (d === 0 || d >= K.TRACK) continue;
      const [s0, s1] = sh
        ? [Math.min(s.a.x, s.b.x), Math.max(s.a.x, s.b.x)]
        : [Math.min(s.a.y, s.b.y), Math.max(s.a.y, s.b.y)];
      const [t0, t1] = sh
        ? [Math.min(t.a.x, t.b.x), Math.max(t.a.x, t.b.x)]
        : [Math.min(t.a.y, t.b.y), Math.max(t.a.y, t.b.y)];
      const shared = Math.min(s1, t1) - Math.max(s0, t0);
      if (shared > 2) out.push(`${s.id}/${t.id} ${d}px over ${shared}px`);
    }
  return out;
}
const lastSegment = (r) => {
  const [a, b] = r.points.slice(-2);
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
};

test("R1: a dragged step keeps grid escapes on its own ports (no blind fallback routes)", async () => {
  const text = proc(`steps:
  - { id: s, type: start }
  - { id: q, type: decision, title: Which way? }
  - { id: a, title: Yes path }
  - { id: b, title: No path }
  - { id: c, title: Maybe path }
  - { id: e, type: end }
next:
  - s -> q
  - q -> a: Yes
  - q -> b: No
  - q -> c: Maybe
  - a -> e
  - b -> e
  - c -> e
`);
  for (const dir of ["TB", "LR"]) {
    const base = (await lay(text, dir)).layout;
    const q = step(base, "q").rect;
    const moved =
      dir === "TB" ? { x: q.x, y: q.y + 6 } : { x: q.x + 6, y: q.y };
    const { spec, layout } = await lay(text, dir, { positions: { q: moved } });
    for (const r of layout.next)
      for (const p of r.points)
        assert.ok(
          Number.isInteger(p.x) && Number.isInteger(p.y),
          `${dir} ${r.id} ${JSON.stringify(p)}`,
        );
    assert.deepEqual(
      codesOf(layout, spec).filter(
        (c) => c === "edge-crosses-step" || c === "edge-crosses-label",
      ),
      [],
      dir,
    );
  }
});

test("R2: a search that reached its end keeps that route when the budget runs out", () => {
  const line = (at) => ({ at });
  const grid = {
    xs: [0, 10, 30, 90, 100].map(line),
    ys: [20, 50, 100, 150].map(line),
    obstacles: [{ x: 40, y: 60, width: 45, height: 80 }],
    bounds: { x: 0, y: 0, width: 100, height: 150 },
  };
  const request = {
    start: { x: 0, y: 20 },
    startSide: "right",
    startEscape: 10,
    end: { x: 100, y: 100 },
    endSide: "left",
    endEscape: 10,
  };
  const full = m.routeOrthogonal(grid, request);
  assert.ok(full && full.expansions > 1);
  let minimal = Infinity;
  for (let b = 1; b <= full.expansions; b++)
    if (m.routeOrthogonal(grid, { ...request, budget: b })) {
      minimal = b;
      break;
    }
  assert.ok(minimal < full.expansions, `${minimal} vs ${full.expansions}`);
});

test("R3/R12: final segments keep END_ESCAPE (24 px) where there is room, never under ESCAPE", async () => {
  const short = [];
  for (let seed = 100; seed < 140; seed++) {
    const text = randomProcess(seed, 12 + (seed % 14), {
      loops: 1 + (seed % 3),
      notes: seed % 3,
      selfLoops: seed % 2,
    });
    for (const dir of ["TB", "LR"]) {
      const { layout } = await lay(text, dir);
      for (const r of layout.next)
        if (lastSegment(r) < K.END_ESCAPE)
          short.push(`${seed} ${dir} ${r.id} ${lastSegment(r)}`);
    }
  }
  assert.deepEqual(short.slice(0, 6), []);
});

test("R4/R10: parallel segments of unrelated routes are at least TRACK apart (self loops included)", async () => {
  const found = [];
  for (const text of [
    SALES_HANDOFF,
    ...[101, 105, 110, 120, 130].map((seed) =>
      randomProcess(seed, 12 + (seed % 14), {
        loops: 1 + (seed % 3),
        notes: seed % 3,
        selfLoops: 1 + (seed % 2),
      }),
    ),
  ])
    for (const dir of ["TB", "LR"]) {
      const { spec, layout } = await lay(text, dir);
      found.push(...tightParallels(layout, spec).map((t) => `${dir} ${t}`));
    }
  assert.deepEqual(found.slice(0, 6), []);
});

test("R5: the blocked-side rule is mirror-symmetric", () => {
  const sides = (branches, blocked) =>
    Object.fromEntries(m.branchSides(branches, blocked));
  const left = sides(
    [
      { id: "a", dv: -50, layers: 1, clear: true },
      { id: "b", dv: 0, layers: 1, clear: true },
    ],
    ["-v"],
  );
  const right = sides(
    [
      { id: "a", dv: 50, layers: 1, clear: true },
      { id: "b", dv: 0, layers: 1, clear: true },
    ],
    ["+v"],
  );
  assert.deepEqual(right, { a: "-v", b: "+u" });
  assert.deepEqual(left, { a: "+v", b: "+u" });
});

test("R7: the drag preview and the laid-out position agree", async () => {
  const text = proc(`lanes:
  - { id: a }
  - { id: b }
steps:
  - { id: s, type: start, lane: a }
  - { id: ev, type: event, title: Payment received, lane: a }
  - { id: e, type: end, lane: b }
next:
  - s -> ev
  - ev -> e: Paid
  - ev -> ev: retry
`);
  for (const dir of ["TB", "LR"]) {
    const { layout: base } = await lay(text, dir);
    const g = step(base, "ev");
    for (const pos of [
      { x: 99999, y: 99999 },
      { x: -99999, y: -99999 },
      { x: g.rect.x + 7, y: g.rect.y - 5 },
    ]) {
      // P2b: the preview is `dragClamp` (P2b-5 covers previews read off a dragged layout).
      const preview = fam.dragClamp(base, "ev", pos);
      const { layout } = await lay(text, dir, { positions: { ev: pos } });
      const r = step(layout, "ev").rect;
      assert.deepEqual(
        { x: r.x, y: r.y },
        preview,
        `${dir} ${JSON.stringify(pos)}`,
      );
    }
  }
});

test("R8: labels of back edges that fall back to +u get reserved room inside the cell", async () => {
  // Both sides of `ev` are taken (its text, its self loop), so every back edge leaves by +u;
  // the phase ends right below it, so stacked labels past the reserved room leave the cell.
  const text = proc(`lanes:
  - { id: l0 }
phases:
  - { id: p1 }
  - { id: p2 }
steps:
  - { id: s, type: start, lane: l0, phase: p1 }
  - { id: a, title: Check, lane: l0, phase: p1 }
  - { id: b, title: Fix, lane: l0, phase: p1 }
  - { id: ev, type: event, title: Payment received, lane: l0, phase: p1 }
  - { id: e, type: end, lane: l0, phase: p2 }
next:
  - s -> a
  - a -> b
  - b -> ev
  - ev -> e
  - ev -> ev: again
  - { id: back1, from: ev, to: a, label: retry the check }
  - { id: back2, from: ev, to: b, label: fix it again }
  - { id: back3, from: ev, to: s, label: start over }
`);
  for (const dir of ["TB", "LR"]) {
    const { spec, layout } = await lay(text, dir);
    assert.deepEqual(errors(layout, spec), [], dir);
  }
});

test("R(drag): a step dragged above its predecessor is still reported against the flow", async () => {
  const text = proc(`steps:
  - { id: s, type: start }
  - { id: a, title: First }
  - { id: b, title: Second }
next:
  - s -> a
  - a -> b
`);
  const base = (await lay(text, "TB")).layout;
  const a = step(base, "a").rect;
  const { spec, layout } = await lay(text, "TB", {
    positions: { b: { x: a.x + 200, y: a.y - 80 } },
  });
  assert.ok(codesOf(layout, spec).includes("against-flow"));
});

test("R15: coinciding grid lines keep the lighter weight (a straight drop costs its length)", () => {
  const grid = {
    xs: [{ at: 0 }, { at: 50 }, { at: 50, weight: K.TIGHT_LINE }, { at: 100 }],
    ys: [0, 50, 100].map((at) => ({ at })),
    obstacles: [],
    bounds: { x: 0, y: 0, width: 100, height: 100 },
  };
  const r = m.routeOrthogonal(grid, {
    start: { x: 50, y: 0 },
    startSide: "bottom",
    startEscape: 10,
    end: { x: 50, y: 100 },
    endSide: "top",
    endEscape: 10,
  });
  assert.equal(r.cost, 100);
});

// ── P2b: the follow-up review (one failing-first test per finding) ──────────────────

test("P2b-1: labels on the middle (+u) branches of a wide decision get reserved room", async () => {
  // Five forward branches: the outer two take the sides, the three labelled middles share +u.
  const text = proc(`phases:
  - { id: p1 }
  - { id: p2 }
steps:
  - { id: s, type: start, phase: p1 }
  - { id: q, type: decision, title: Which one?, phase: p1 }
  - { id: a, title: First, phase: p2 }
  - { id: b, title: Second, phase: p2 }
  - { id: c, title: Third, phase: p2 }
  - { id: d, title: Fourth, phase: p2 }
  - { id: f, title: Fifth, phase: p2 }
next:
  - s -> q
  - q -> a
  - q -> b: the second way
  - q -> c: the third way
  - q -> d: the fourth way
  - q -> f
`);
  for (const dir of ["TB", "LR"]) {
    const { spec, layout } = await lay(text, dir);
    assert.deepEqual(errors(layout, spec), [], dir);
  }
  // The count itself: the worst case over every number of sides the forward branches take.
  // (forward, labelled forward, back, labelled back, free sides)
  assert.equal(fam.plusULabels(5, 3, 0, 0, 2), 3);
  assert.equal(fam.plusULabels(1, 1, 0, 0, 2), 1);
  assert.equal(fam.plusULabels(2, 2, 0, 0, 2), 1);
  assert.equal(fam.plusULabels(2, 2, 0, 0, 0), 2);
  assert.equal(fam.plusULabels(2, 0, 2, 2, 2), 2);
  assert.equal(fam.plusULabels(2, 1, 1, 1, 2), 1);
  assert.equal(fam.plusULabels(0, 0, 1, 1, 2), 0);
  assert.equal(fam.plusULabels(0, 0, 3, 3, 2), 1);
});

test("P2b-2: labelled back edges pushed to +u by two side branches get reserved room", async () => {
  // q's two forward branches take both sides, so both labelled back edges leave by +u.
  const text = proc(`lanes:
  - { id: L }
  - { id: M }
  - { id: R }
steps:
  - { id: s, type: start, lane: M }
  - { id: w, title: Work on it, lane: M }
  - { id: q, type: decision, title: Done?, lane: M }
  - { id: a, title: Left path, lane: L }
  - { id: b, title: Right path, lane: R }
  - { id: e, type: end, lane: M }
next:
  - s -> w
  - w -> q
  - q -> a
  - q -> b
  - a -> e
  - b -> e
  - { id: back1, from: q, to: w, label: rework the item }
  - { id: back2, from: q, to: s, label: start again }
`);
  for (const dir of ["TB", "LR"]) {
    const { spec, layout } = await lay(text, dir);
    assert.deepEqual(errors(layout, spec), [], dir);
  }
});

/** The random recipe the review used for drags: 1–4 lanes, loops, notes, self loops. */
const dragRecipe = (seed) =>
  randomProcess(seed, 10 + (seed % 16), {
    loops: seed % 4,
    notes: seed % 3,
    selfLoops: seed % 3,
    lanes: 1 + (seed % 4),
  });
const CORNERS = [
  { x: 1e5, y: 1e5 },
  { x: -1e5, y: -1e5 },
  { x: 1e5, y: -1e5 },
  { x: -1e5, y: 1e5 },
];
/**
 * What a drag must never do to the dragged step's own footprint: a text or label leaving its cell
 * or the drawing; one of its routes through a band header; a self loop closer than CLEAR to its
 * cell's rules; a side stub (its first ESCAPE px) closer than CLEAR to them. (A step dragged onto
 * another step, or above its predecessor, still reports `step-overlap` or `against-flow`: that is
 * where the user put it, not the clamp's doing.)
 */
function footprintProblems(layout, spec, id) {
  const out = [];
  const g = step(layout, id);
  const cell = g.cell;
  const inset = (p) =>
    Math.min(
      p.x - cell.x,
      cell.x + cell.width - p.x,
      p.y - cell.y,
      cell.y + cell.height - p.y,
    );
  const ends = endsOf(spec);
  const touches = (rid) => {
    const e = ends.get(rid);
    return e && (e.source === id || e.target === id);
  };
  for (const i of m.checkProcessGeometry(layout, spec))
    if (
      i.severity === "error" &&
      (["label-outside-cell", "out-of-bounds"].includes(i.code) ||
        (i.code === "edge-crosses-header" && touches(i.ids[0])))
    )
      out.push(`${i.code}: ${i.message}`);
  const flowY = layout.direction === "TB";
  for (const r of layout.next) {
    const e = ends.get(r.id);
    if (e.source !== id) continue;
    if (e.target === id) {
      const d = Math.min(...r.points.map(inset));
      if (d < K.CLEAR - 0.5)
        out.push(`self loop ${r.id} ${d} px from the rule`);
      continue;
    }
    const sideways = flowY
      ? r.sourceSide === "left" || r.sourceSide === "right"
      : r.sourceSide === "top" || r.sourceSide === "bottom";
    if (!sideways) continue;
    const [a, b] = r.points;
    const len = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
    const t = Math.min(len, K.ESCAPE) / (len || 1);
    const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    if (inset(p) < K.CLEAR - 0.5)
      out.push(`side stub ${r.id} ${inset(p)} px from the rule`);
  }
  return out;
}

test("P2b-3: a dragged step keeps its whole reserved footprint (stubs, loops, labels) in its cell", async () => {
  const problems = [];
  const drag = async (seed, dir, id, pos) => {
    const { spec, view } = compile(withDirection(dragRecipe(seed), dir));
    const layout = await m.layoutProcess(spec, view, undefined, {
      positions: { [id]: pos },
    });
    for (const p of footprintProblems(layout, spec, id))
      problems.push(`seed ${seed} ${dir} ${id} ${JSON.stringify(pos)}: ${p}`);
  };
  // The review's reproductions: a self loop's outer leg on the lane rule, a side stub past it,
  // a label leaving the drawing.
  for (const seed of [13, 20, 28, 43]) {
    const n = 10 + (seed % 16);
    for (let k = 1; k < n - 1; k++)
      await drag(seed, "TB", `s${k}`, { x: 1e5, y: 1e5 });
  }
  for (const seed of [9, 14, 45]) {
    const n = 10 + (seed % 16);
    for (let k = 1; k < n - 1; k++)
      await drag(seed, "TB", `s${k}`, { x: -1e5, y: 1e5 });
  }
  await drag(47, "LR", "s5", { x: 1e5, y: 1e5 });
  // The sweep: two steps per seed, every corner, both directions.
  for (let seed = 0; seed < 24; seed++) {
    const n = 10 + (seed % 16);
    for (const id of [
      `s${1 + (seed % (n - 2))}`,
      `s${1 + ((seed * 7) % (n - 2))}`,
    ])
      for (const dir of ["TB", "LR"])
        for (const pos of CORNERS) await drag(seed, dir, id, pos);
  }
  assert.deepEqual(problems.slice(0, 8), [], `${problems.length} problems`);
});

test("P2b-5: dragClamp agrees with the drop, whichever layout of the scene the preview reads", async () => {
  const failures = [];
  for (let seed = 0; seed < 16; seed++) {
    const text = dragRecipe(seed);
    const n = 10 + (seed % 16);
    for (const dir of ["TB", "LR"]) {
      const { spec, view } = compile(withDirection(text, dir));
      const auto = await m.layoutProcess(spec, view);
      const a = `s${1 + (seed % (n - 2))}`;
      const b = `s${1 + ((seed * 5 + 3) % (n - 2))}`;
      // The displayed layout after a first drop of `a`; then `a` again and `b` are dragged.
      const first = m.clampStepPosition(
        { x: 1e5, y: -1e5 },
        step(auto, a).rect,
        step(auto, a).cell,
      );
      const shown = await m.layoutProcess(spec, view, undefined, {
        positions: { [a]: first },
      });
      for (const id of [a, b])
        for (const pos of [
          ...CORNERS,
          { x: step(auto, id).rect.x + 13, y: step(auto, id).rect.y - 9 },
        ]) {
          const previewShown = fam.dragClamp(shown, id, pos);
          const previewAuto = fam.dragClamp(auto, id, pos);
          const positions = id === a ? { [a]: pos } : { [a]: first, [id]: pos };
          const dropped = step(
            await m.layoutProcess(spec, view, undefined, { positions }),
            id,
          ).rect;
          const tag = `seed ${seed} ${dir} ${id} ${JSON.stringify(pos)}`;
          if (
            previewShown.x !== dropped.x ||
            previewShown.y !== dropped.y ||
            previewAuto.x !== dropped.x ||
            previewAuto.y !== dropped.y
          )
            failures.push(
              `${tag}: shown ${JSON.stringify(previewShown)} auto ${JSON.stringify(previewAuto)} dropped ${dropped.x},${dropped.y}`,
            );
        }
    }
  }
  assert.deepEqual(
    failures.slice(0, 6),
    [],
    `${failures.length} disagreements`,
  );
});

test("P2b-6: an end whose 24 px escape line is reachable only from its port side falls back to 14 px", () => {
  // Target port (100, 200) on a top side: its END_ESCAPE node (100, 176) sits in a slot whose
  // walls end 20 px above the target and whose top is closed, so a route could reach it only
  // from below, folding back into a final segment shorter than 24 px.
  const line = (at) => ({ at });
  const grid = {
    xs: [0, 10, 50, 100, 150, 200].map(line),
    ys: [100, 120, 200].map(line),
    obstacles: [
      { x: 20, y: 150, width: 75, height: 30 },
      { x: 105, y: 150, width: 95, height: 30 },
      { x: 90, y: 135, width: 20, height: 30 },
    ],
    bounds: { x: 0, y: 0, width: 200, height: 200 },
  };
  const request = {
    start: { x: 0, y: 120 },
    startSide: "right",
    startEscape: 10,
    end: { x: 100, y: 200 },
    endSide: "top",
    endEscape: K.END_ESCAPE,
    endMinEscape: K.ESCAPE,
  };
  const r = m.routeOrthogonal(grid, request);
  assert.ok(r, "routed");
  const [a, b] = r.points.slice(-2);
  assert.deepEqual(b, { x: 100, y: 200 });
  assert.deepEqual(a, { x: 100, y: 200 - K.ESCAPE });
  // Where the 24 px node is reachable from above, the final segment keeps at least 24 px.
  const open = m.routeOrthogonal(
    { ...grid, obstacles: grid.obstacles.slice(0, 2) },
    request,
  );
  assert.ok(lastSegment({ points: open.points }) >= K.END_ESCAPE);
});

test("P2b-9: a long edge whose source escape passes the next channel routes directly, with the flow", async () => {
  // a -> c spans two layers. `a` is dragged down until its +u escape lies past the channel
  // before `c`: the corridor would start below where it ends.
  const text = proc(`lanes:
  - { id: L }
  - { id: R }
steps:
  - { id: s, type: start, lane: L }
  - { id: a, title: Prepare, lane: L }
  - { id: b, title: Review, lane: R }
  - { id: c, title: Approve, lane: L }
  - { id: e, type: end, lane: L }
next:
  - s -> a
  - a -> b
  - b -> c
  - c -> e
  - a -> c
`);
  for (const dir of ["TB", "LR"]) {
    const base = (await lay(text, dir)).layout;
    const TB = dir === "TB";
    const u = (r) => (TB ? r.y : r.x);
    const su = (r) => (TB ? r.height : r.width);
    const a = step(base, "a").rect;
    const b = step(base, "b").rect;
    const c = step(base, "c").rect;
    // The channel before `c` runs END_ESCAPE above it (`b` sits in the other lane). `a` ends
    // just over two escapes above `c`: its escape lies past that channel, and both escapes
    // still fit between the two.
    void b;
    const channel = u(c) - K.END_ESCAPE;
    const at = u(c) - 2 * K.ESCAPE - 2 - su(a);
    const pos = TB ? { x: a.x, y: at } : { x: at, y: a.y };
    const { spec, layout } = await lay(text, dir, { positions: { a: pos } });
    const moved = step(layout, "a").rect;
    assert.ok(
      u(moved) + su(moved) + K.ESCAPE > channel,
      `${dir}: escape past the channel`,
    );
    const issues = m
      .checkProcessGeometry(layout, spec)
      .filter((i) => i.severity === "error" && i.ids.includes("a->c"))
      .map((i) => i.message);
    assert.deepEqual(issues, [], dir);
  }
});

// ── P2b continuation: compactness, findings 4, 10, 12 ──────────────────────────────────

test("P2b-C: the sales hand-off starter stays within its compactness targets with zero errors", async () => {
  const text = await readFile(
    join(root, "workspace/starters/process/sales-handoff.yaml"),
    "utf8",
  );
  const tb = await lay(text, "TB");
  const lr = await lay(text, "LR");
  assert.deepEqual(errors(tb.layout, tb.spec), [], "TB");
  assert.deepEqual(errors(lr.layout, lr.spec), [], "LR");
  // Fitted into a 1440 × 900 window (a canvas of about 1392 × 804) the text stays readable.
  assert.ok(tb.layout.size.height <= 1350, `TB ${tb.layout.size.height}`);
  assert.ok(lr.layout.size.width <= 2500, `LR ${lr.layout.size.width}`);
  for (const { layout } of [tb, lr])
    for (const r of layout.next)
      assert.ok(lastSegment(r) >= K.END_ESCAPE, `${r.id} ${lastSegment(r)}`);
});

test("P2b-C2: a decision is as short along the flow as its text allows; LR text wraps narrower", () => {
  const data = { stepType: "decision", title: "Customer accepts?" };
  const tb = m.stepShape(data, m.estimateProcMeasure, "TB");
  const lr = m.stepShape(data, m.estimateProcMeasure, "LR");
  for (const s of [tb, lr]) {
    // The centred text box (with its padding) fits inside the rhombus.
    const tw = s.text.width + 2 * K.DECISION_PAD;
    const th = s.text.height + 2 * K.DECISION_PAD;
    assert.ok(tw / s.width + th / s.height <= 1, JSON.stringify(s));
  }
  // TB: flatter than the smallest rhombus (2tw × 2th), within DECISION_FLAT_W.
  assert.ok(tb.height < 2 * (tb.text.height + 2 * K.DECISION_PAD));
  assert.ok(tb.width <= K.DECISION_FLAT_W + 2, `${tb.width}`);
  // LR: the extent along the flow (width) is the smallest that fits the text.
  assert.ok(lr.width <= tb.width, `${lr.width} vs ${tb.width}`);
  const task = {
    stepType: "task",
    title: "Proposal and statement of work",
  };
  const wide = m.stepShape(task, m.estimateProcMeasure, "TB");
  const narrow = m.stepShape(task, m.estimateProcMeasure, "LR");
  for (const line of narrow.text.lines)
    assert.ok(m.estimateProcMeasure("step", line) <= K.FLOW_RIGHT_TEXT_MAX);
  assert.ok(narrow.width < wide.width && narrow.height > wide.height);
  // The default stays the TB shape.
  assert.deepEqual(m.stepShape(task, m.estimateProcMeasure), wide);
});

test("P2b-L: a step dragged to where the automatic layout put it stays there", async () => {
  const moved = [];
  for (let seed = 0; seed < 16; seed++)
    for (const dir of ["TB", "LR"]) {
      const { spec, view } = compile(withDirection(dragRecipe(seed), dir));
      const auto = await m.layoutProcess(spec, view);
      for (const s of auto.steps) {
        const at = fam.dragClamp(auto, s.id, {
          x: s.rect.x,
          y: s.rect.y,
        });
        if (at.x !== s.rect.x || at.y !== s.rect.y)
          moved.push(`seed ${seed} ${dir} ${s.id} -> ${JSON.stringify(at)}`);
      }
    }
  assert.deepEqual(moved.slice(0, 6), [], `${moved.length} steps move`);
});

test("P2b-4: tracks stay inside their line's range: centred, shifted, closed up only when they cannot fit", () => {
  const line = (at, lo, hi) => ({ orientation: "h", at, lo, hi });
  assert.deepEqual(fam.trackPlacement(line(100, 90, 120), 3), {
    first: 90,
    spacing: K.TRACK,
  });
  assert.deepEqual(fam.trackPlacement(line(100, 95, 125), 3), {
    first: 95,
    spacing: K.TRACK,
  });
  assert.deepEqual(fam.trackPlacement(line(100, 100, 110), 3), {
    first: 100,
    spacing: 5,
  });
  assert.deepEqual(fam.trackPlacement({ orientation: "h", at: 100 }, 2), {
    first: 95,
    spacing: K.TRACK,
  });
  // Three unrelated routes on one channel sized for fewer tracks: every track stays in range.
  const routes = [0, 1, 2].map((k) => ({
    id: `r${k}`,
    source: `a${k}`,
    target: `b${k}`,
    sourceSide: "bottom",
    targetSide: "top",
    points: [
      { x: 10 + k * 40, y: 50 },
      { x: 10 + k * 40, y: 100 },
      { x: 400 - k * 40, y: 100 },
      { x: 400 - k * 40, y: 150 },
    ],
  }));
  fam.nudgeRoutes(routes, [line(100, 96, 110)]);
  const ys = routes.map((r) => r.points[1].y).sort((a, b) => a - b);
  assert.equal(new Set(ys).size, 3, ys.join());
  for (const y of ys) assert.ok(y >= 96 && y <= 110, ys.join());
  for (const r of routes) assert.ok(orthogonal(r.points), JSON.stringify(r));
});

test("P2b-10: an obstacle freed with disableObstacle is free for the router and reported as freed", () => {
  const line = (at) => ({ at });
  const grid = {
    xs: [0, 20, 50, 80, 100].map(line),
    ys: [0, 30, 50, 70, 100].map(line),
    obstacles: [{ x: 40, y: 40, width: 20, height: 20 }],
    bounds: { x: 0, y: 0, width: 100, height: 100 },
  };
  const router = new fam.OrthogonalRouter(grid);
  const search = {
    starts: [{ port: { x: 50, y: 0 }, side: "bottom", escape: 0 }],
    ends: [{ port: { x: 50, y: 100 }, side: "top", escape: 0 }],
  };
  assert.equal(router.isDisabled(0), false);
  assert.ok(router.route(search).points.length > 2, "detours the obstacle");
  // The layout's fixed-path check for associations (`pathClear`) reads the same flag.
  router.disableObstacle(0);
  assert.equal(router.isDisabled(0), true);
  assert.deepEqual(router.route(search).points, [
    { x: 50, y: 0 },
    { x: 50, y: 100 },
  ]);
});

test("P2b-12: a phase without steps is as thick as EMPTY_PHASE or its header needs", async () => {
  const text = proc(`phases:
  - { id: plan, title: Plan }
  - { id: gap, title: Gap }
  - { id: build, title: Build }
steps:
  - { id: a, type: start, phase: plan }
  - { id: b, title: Draft, phase: plan }
  - { id: c, title: Ship, phase: build }
  - { id: d, type: end, phase: build }
next:
  - a -> b
  - b -> c
  - c -> d
`);
  for (const dir of ["TB", "LR"]) {
    const { spec, layout } = await lay(text, dir);
    assert.deepEqual(errors(layout, spec), [], dir);
    const gap = layout.phases.find((p) => p.id === "gap");
    const extent = dir === "TB" ? gap.rect.height : gap.rect.width;
    const need =
      dir === "TB"
        ? gap.title.box.height + 2 * K.HEADER_PAD_Y
        : gap.title.box.width + 2 * K.HEADER_PAD_X;
    assert.equal(extent, Math.max(K.EMPTY_PHASE, need), dir);
    // The edge across the empty phase keeps a full final segment into the next band.
    assert.ok(lastSegment(next(layout, "b->c")) >= K.END_ESCAPE, dir);
  }
});

// ── P2b refine round 1 ─────────────────────────────────────────────────────────────────

/** The P2b-6 slot: the target's 24 px node is reachable only from its port side. */
const slotGrid = () => {
  const line = (at) => ({ at });
  return {
    xs: [0, 10, 50, 100, 150, 200].map(line),
    ys: [100, 120, 200].map(line),
    obstacles: [
      { x: 20, y: 150, width: 75, height: 30 },
      { x: 105, y: 150, width: 95, height: 30 },
      { x: 90, y: 135, width: 20, height: 30 },
    ],
    bounds: { x: 0, y: 0, width: 200, height: 200 },
  };
};
const slotRequest = {
  start: { x: 0, y: 120 },
  startSide: "right",
  startEscape: 10,
  end: { x: 100, y: 200 },
  endSide: "top",
  endEscape: K.END_ESCAPE,
  endMinEscape: K.ESCAPE,
};

test("P2b-R1: the shorter-escape retry stays inside the search's budget", () => {
  const full = m.routeOrthogonal(slotGrid(), slotRequest);
  assert.ok(full, "routed");
  const over = [];
  for (let budget = 1; budget <= full.expansions + 5; budget++) {
    const r = m.routeOrthogonal(slotGrid(), { ...slotRequest, budget });
    if (r && r.expansions > budget) over.push(`${budget}: ${r.expansions}`);
  }
  assert.deepEqual(over, []);
});

test("P2b-R6: the retry shortens ends only; a start keeps its escape", () => {
  // The start's escape runs 50 px (past a stacked label, say); its 10 px fallback would turn
  // before it.
  const r = m.routeOrthogonal(slotGrid(), {
    ...slotRequest,
    startEscape: 50,
    startMinEscape: 10,
  });
  assert.ok(r, "routed");
  const [a, b] = r.points;
  assert.ok(Math.abs(b.x - a.x) + Math.abs(b.y - a.y) >= 50, `${b.x}`);
  assert.deepEqual(r.points.at(-2), { x: 100, y: 200 - K.ESCAPE });
});

test("P2b-R2: running beside a drawn route costs in the searches without penalties too", () => {
  // A wall between the ends reaches past the first (penalised) window, so the route comes from
  // a later attempt. Over the wall: y = 60 runs 5 px from a drawn route, y = 40 is clear.
  const line = (at) => ({ at });
  const grid = {
    xs: [0, 110, 290, 400].map(line),
    ys: [40, 60, 300, 500].map(line),
    obstacles: [{ x: 150, y: 150, width: 100, height: 850 }],
    bounds: { x: 0, y: 0, width: 400, height: 1000 },
  };
  const r = m.routeOrthogonal(grid, {
    start: { x: 100, y: 500 },
    startSide: "right",
    startEscape: 10,
    end: { x: 300, y: 500 },
    endSide: "left",
    endEscape: 10,
    existing: [
      { a: { x: 0, y: 65 }, b: { x: 400, y: 65 }, source: "o", target: "p" },
    ],
  });
  assert.ok(r, "routed");
  const top = Math.min(...r.points.map((p) => p.y));
  assert.equal(top, 40, JSON.stringify(r.points));
});

test("P2b-R3/R7: dragClamp reads the footprint from the layout, not from the scene", async () => {
  const failures = [];
  for (const seed of [1, 2, 13, 20]) {
    const n = 10 + (seed % 16);
    for (const dir of ["TB", "LR"]) {
      const { spec, view } = compile(withDirection(dragRecipe(seed), dir));
      const auto = await m.layoutProcess(spec, view);
      for (let k = 1; k < n - 1; k += 2) {
        const id = `s${k}`;
        for (const pos of CORNERS) {
          // A stale scene (nothing in it) previews exactly what the drop does.
          const preview = fam.dragClamp(
            { nodes: [], edges: [] },
            auto,
            id,
            pos,
          );
          const dropped = step(
            await m.layoutProcess(spec, view, undefined, {
              positions: { [id]: pos },
            }),
            id,
          ).rect;
          if (preview.x !== dropped.x || preview.y !== dropped.y)
            failures.push(
              `seed ${seed} ${dir} ${id} ${JSON.stringify(pos)}: ${JSON.stringify(preview)} vs ${dropped.x},${dropped.y}`,
            );
        }
      }
    }
  }
  assert.deepEqual(failures.slice(0, 6), [], `${failures.length}`);
  // An id the layout does not know: non-finite coordinates stay non-finite, never 0.
  const { spec, view } = compile(withDirection(dragRecipe(1), "TB"));
  const auto = await m.layoutProcess(spec, view);
  const lost = fam.dragClamp(auto, "nope", { x: NaN, y: 12.4 });
  assert.ok(Number.isNaN(lost.x));
  assert.equal(lost.y, 12);
  // Without drag facts (a layout not made by layoutProcess) the shape alone stays in its cell.
  const bare = structuredClone(auto);
  delete bare.dragFacts;
  const g = step(bare, "s3");
  const clamped = fam.dragClamp(bare, "s3", { x: 1e5, y: 1e5 });
  assert.deepEqual(
    clamped,
    m.clampStepPosition({ x: 1e5, y: 1e5 }, g.rect, g.cell),
  );
});

test("P2b-R4: a missing coordinate keeps the automatic one, in the preview and on drop", async () => {
  const failures = [];
  for (const seed of [3, 7, 11]) {
    const n = 10 + (seed % 16);
    for (const dir of ["TB", "LR"]) {
      const { spec, view } = compile(withDirection(dragRecipe(seed), dir));
      const id = `s${1 + (seed % (n - 2))}`;
      // The layout on screen after an earlier drop of the same step.
      const shown = await m.layoutProcess(spec, view, undefined, {
        positions: { [id]: { x: 1e5, y: 1e5 } },
      });
      const r = step(shown, id).rect;
      for (const pos of [
        { y: r.y - 7 },
        { x: NaN, y: r.y - 7 },
        { x: r.x - 9 },
        { x: r.x - 9, y: Infinity },
      ]) {
        const preview = fam.dragClamp(shown, id, pos);
        const dropped = step(
          await m.layoutProcess(spec, view, undefined, {
            positions: { [id]: pos },
          }),
          id,
        ).rect;
        if (preview.x !== dropped.x || preview.y !== dropped.y)
          failures.push(
            `seed ${seed} ${dir} ${id} ${JSON.stringify(pos)}: ${JSON.stringify(preview)} vs ${dropped.x},${dropped.y}`,
          );
      }
    }
  }
  assert.deepEqual(failures, []);
});

test("P2b-R8: a drop never resizes the bands: every other step keeps its automatic place", async () => {
  const moved = [];
  for (const seed of [4, 9, 14, 21, 33]) {
    const n = 10 + (seed % 16);
    for (const dir of ["TB", "LR"]) {
      const { spec, view } = compile(withDirection(dragRecipe(seed), dir));
      const auto = await m.layoutProcess(spec, view);
      const id = `s${1 + (seed % (n - 2))}`;
      const dropped = await m.layoutProcess(spec, view, undefined, {
        positions: { [id]: { x: 1e5, y: -1e5 } },
      });
      assert.deepEqual(dropped.size, auto.size, `${seed} ${dir}`);
      for (const s of auto.steps)
        if (
          s.id !== id &&
          JSON.stringify(step(dropped, s.id).rect) !== JSON.stringify(s.rect)
        )
          moved.push(`seed ${seed} ${dir} ${s.id}`);
    }
  }
  assert.deepEqual(moved, []);
});

// ── P2b refine round 2 ─────────────────────────────────────────────────────────────────

test("P2b-S1/S2: a route's own jog keeps its direction when its two segments take tracks", () => {
  // TB: one route with two segments on one channel line, joined by a jog going down.
  const route = {
    id: "r",
    source: "a",
    target: "b",
    sourceSide: "bottom",
    targetSide: "top",
    points: [
      { x: 50, y: 0 },
      { x: 50, y: 98 },
      { x: 150, y: 98 },
      { x: 150, y: 103 },
      { x: 250, y: 103 },
      { x: 250, y: 200 },
    ],
  };
  fam.nudgeRoutes([route], [{ orientation: "h", at: 100, lo: 60, hi: 140 }]);
  const p = route.points;
  assert.ok(orthogonal(p), JSON.stringify(p));
  for (let k = 1; k < p.length; k++)
    assert.ok(p[k].y >= p[k - 1].y, `against the flow: ${JSON.stringify(p)}`);
});

test("P2b-S3: an end reachable only by a short final segment is found, whatever lines lie near it", () => {
  // The P2b-R1 slot with an extra vertical line inside it, the flow running down.
  const grid = slotGrid();
  grid.xs = [...grid.xs, { at: 98 }];
  const r = m.routeOrthogonal(grid, { ...slotRequest, flow: { axis: "y" } });
  assert.ok(r, "routed");
  assert.deepEqual(r.points.slice(-2), [
    { x: 100, y: 200 - K.ESCAPE },
    { x: 100, y: 200 },
  ]);
});

test("P2b-S4: a greedy search returns a path whose cost is the reported cost, no point repeated", () => {
  // Random mazes, the penalised attempt greedy (a route drawn far away switches it on).
  let seed = 7;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  const bad = [];
  for (let n = 0; n < 300; n++) {
    const coords = [0, 40, 80, 120, 160, 200, 240, 280, 320];
    const line = (at) => ({ at });
    const obstacles = [];
    for (let k = 0; k < 7; k++) {
      const x = 20 + Math.floor(rand() * 7) * 40;
      const y = 20 + Math.floor(rand() * 7) * 40;
      obstacles.push({ x, y, width: rand() < 0.5 ? 40 : 80, height: 40 });
    }
    const r = m.routeOrthogonal(
      {
        xs: coords.map(line),
        ys: coords.map(line),
        obstacles,
        bounds: { x: 0, y: 0, width: 320, height: 320 },
      },
      {
        start: { x: 0, y: 0 },
        startSide: "right",
        startEscape: 40,
        end: { x: 320, y: 320 },
        endSide: "left",
        endEscape: 40,
        existing: [
          {
            a: { x: -9000, y: -9000 },
            b: { x: -8000, y: -9000 },
            source: "o",
            target: "p",
          },
        ],
      },
      { greed: 1.5 },
    );
    if (!r) continue;
    const pts = r.points;
    let length = 0;
    for (let k = 1; k < pts.length; k++)
      length +=
        Math.abs(pts[k].x - pts[k - 1].x) + Math.abs(pts[k].y - pts[k - 1].y);
    const cost = length + (pts.length - 2) * K.BEND_COST;
    const keys = pts.map((p) => `${p.x},${p.y}`);
    if (Math.abs(cost - r.cost) > 1e-6 || new Set(keys).size !== keys.length)
      bad.push(`${n}: cost ${r.cost} vs ${cost} ${keys.join(" ")}`);
  }
  assert.deepEqual(bad.slice(0, 4), [], `${bad.length} bad`);
});

test("P2b-S6: a step named __proto__ previews its drop, also from a cloned layout", async () => {
  const text = proc(`steps:
  - { id: s, type: start }
  - { id: __proto__, title: Check the order }
  - { id: e, type: end }
next:
  - s -> __proto__
  - __proto__ -> __proto__: Again
  - __proto__ -> e
`);
  for (const dir of ["TB", "LR"]) {
    const { spec, view, layout } = await lay(text, dir);
    assert.ok(Object.hasOwn(layout.dragFacts, "__proto__"), dir);
    const shown = structuredClone(layout);
    for (const pos of CORNERS) {
      const preview = fam.dragClamp(shown, "__proto__", pos);
      const dropped = step(
        await m.layoutProcess(spec, view, undefined, {
          positions: { ["__proto__"]: pos },
        }),
        "__proto__",
      ).rect;
      assert.deepEqual(
        preview,
        { x: dropped.x, y: dropped.y },
        `${dir} ${JSON.stringify(pos)}`,
      );
    }
  }
});

test("P2b-S10: dragClamp takes (layout, id, position); the older (scene, layout, id, position) still works", async () => {
  const { spec, view } = compile(withDirection(dragRecipe(5), "TB"));
  const layout = await m.layoutProcess(spec, view);
  const pos = { x: 1e5, y: -1e5 };
  assert.deepEqual(
    fam.dragClamp(layout, "s3", pos),
    fam.dragClamp(spec, layout, "s3", pos),
  );
});

// ── P2c (review of the P2b refine round 2) ──────────────────────────────────────────────

/** Collinear runs longer than 0.5 px that two different routes share. */
function sharedRuns(routes) {
  const segs = routes.flatMap((r) =>
    r.points.slice(1).map((b, k) => ({ a: r.points[k], b, id: r.id })),
  );
  const out = [];
  for (let i = 0; i < segs.length; i++)
    for (let j = i + 1; j < segs.length; j++) {
      const [s, t] = [segs[i], segs[j]];
      if (s.id === t.id) continue;
      const sh = s.a.y === s.b.y;
      if (sh !== (t.a.y === t.b.y)) continue;
      if (sh ? s.a.y !== t.a.y : s.a.x !== t.a.x) continue;
      const span = (q) =>
        sh
          ? [Math.min(q.a.x, q.b.x), Math.max(q.a.x, q.b.x)]
          : [Math.min(q.a.y, q.b.y), Math.max(q.a.y, q.b.y)];
      const [s0, s1] = span(s);
      const [t0, t1] = span(t);
      const shared = Math.min(s1, t1) - Math.max(s0, t0);
      if (shared > 0.5) out.push(`${s.id}/${t.id} ${shared}px`);
    }
  return out;
}

test("P2c-1: each spread line is assigned after the nudges before it (two lines that interact)", () => {
  // TB. A channel line at y = 300 holds three nets and puts A's segment on its 310 track, which
  // stretches A's gutter segment on x = 10 from [100, 300] to [100, 310]; B's gutter segment is
  // [306, 500]. Before the channel nudge one gutter track holds both; after it they overlap.
  const make = () => [
    {
      id: "A",
      source: "a",
      target: "z",
      sourceSide: "bottom",
      targetSide: "top",
      points: [
        { x: 60, y: 80 },
        { x: 60, y: 100 },
        { x: 10, y: 100 },
        { x: 10, y: 300 },
        { x: 200, y: 300 },
        { x: 200, y: 420 },
      ],
    },
    {
      id: "B",
      source: "b",
      target: "y",
      sourceSide: "left",
      targetSide: "top",
      points: [
        { x: 40, y: 306 },
        { x: 10, y: 306 },
        { x: 10, y: 500 },
        { x: 60, y: 500 },
        { x: 60, y: 520 },
      ],
    },
    {
      id: "C",
      source: "c",
      target: "x",
      sourceSide: "bottom",
      targetSide: "bottom",
      points: [
        { x: 150, y: 250 },
        { x: 150, y: 300 },
        { x: 250, y: 300 },
        { x: 250, y: 260 },
      ],
    },
    {
      id: "D",
      source: "d",
      target: "w",
      sourceSide: "bottom",
      targetSide: "bottom",
      points: [
        { x: 80, y: 250 },
        { x: 80, y: 300 },
        { x: 180, y: 300 },
        { x: 180, y: 250 },
      ],
    },
  ];
  const lines = [
    { orientation: "h", at: 300, lo: 280, hi: 320 },
    { orientation: "v", at: 10, lo: 0, hi: 20 },
  ];
  // Both ways in: the default assignment, and one computed beforehand (as the layout shares it
  // with `trackDemand`).
  for (const shared of [false, true]) {
    const routes = make();
    if (shared) rt.nudgeRoutes(routes, lines, rt.assignLines(routes, lines));
    else rt.nudgeRoutes(routes, lines);
    const [A, B] = routes;
    assert.deepEqual(A.points.slice(2, 5), [
      { x: 5, y: 100 },
      { x: 5, y: 310 },
      { x: 200, y: 310 },
    ]);
    assert.deepEqual(B.points.slice(1, 3), [
      { x: 15, y: 306 },
      { x: 15, y: 500 },
    ]);
    assert.deepEqual(sharedRuns(routes), [], `shared ${shared}`);
  }
});

test("P2c-1b: the geometry check reports a run that two unrelated routes share", async () => {
  const { spec, layout } = await lay(SALES_HANDOFF, "TB");
  const overlaps = (l) =>
    m.checkProcessGeometry(l, spec).filter((i) => i.code === "edge-overlap");
  assert.deepEqual(overlaps(layout), []);
  // Two edges with no end in common; the second made to run along the first's middle segment.
  const ends = endsOf(spec);
  const x = layout.next.find((r) => r.points.length >= 4);
  const ex = ends.get(x.id);
  const y = layout.next.find((r) => {
    const e = ends.get(r.id);
    return e.source !== ex.source && e.target !== ex.target;
  });
  const b = structuredClone(layout);
  const [p, q] = [x.points[1], x.points[2]];
  next(b, y.id).points = [
    { x: p.x, y: p.y - 40 },
    p,
    q,
    { x: q.x, y: q.y + 40 },
  ];
  const found = overlaps(b);
  assert.equal(found.length, 1, JSON.stringify(found));
  assert.deepEqual(found[0].ids.toSorted(), [x.id, y.id].toSorted());
  assert.match(found[0].message, /share/);
});

test("P2c-2: a short-end route found over the whole grid is kept, whatever budget is left", () => {
  const full = m.routeOrthogonal(slotGrid(), slotRequest);
  assert.ok(full, "routed");
  // One finished search over the whole grid, not the same search three times.
  assert.ok(full.expansions < 100, `${full.expansions} expansions`);
  const lost = [];
  for (let budget = full.expansions; budget <= 240; budget++) {
    const r = m.routeOrthogonal(slotGrid(), { ...slotRequest, budget });
    if (!r || JSON.stringify(r.points) !== JSON.stringify(full.points))
      lost.push(budget);
  }
  assert.deepEqual(lost, []);
});

test("P2c-3: a window that reached only a short end is not exhausted: the geometry attempt at its margin runs", () => {
  // The slot open at the top, twelve drawn routes across its mouth (crossing all of them costs
  // more than SHORT_END_COST, so the penalised attempt takes the short end), far lines so the
  // near window does not cover the grid.
  const line = (at) => ({ at });
  const router = new rt.OrthogonalRouter({
    xs: [0, 10, 50, 100, 150, 200, 2000, 2100].map(line),
    ys: [100, 120, 176, 186, 200, 2000, 2100].map(line),
    obstacles: slotGrid().obstacles.slice(0, 2),
    bounds: { x: 0, y: 0, width: 2100, height: 2100 },
  });
  for (let k = 0; k < 12; k++)
    router.commit(
      [
        { x: 60, y: 122 + 2 * k },
        { x: 140, y: 122 + 2 * k },
      ],
      `o${k}`,
      `p${k}`,
    );
  const attempts = [];
  const search = router.search;
  router.search = function (...args) {
    const r = search.apply(this, args);
    const [, , , win, , penalties] = args;
    const what = r.result
      ? r.short
        ? "short end"
        : "route"
      : r.exhausted
        ? "exhausted"
        : "nothing";
    const bounds = [win.ia, win.ib, win.ja, win.jb].join(",");
    attempts.push(`${bounds}${penalties ? " penalised" : ""}: ${what}`);
    return r;
  };
  const r = router.route({
    starts: [{ port: { x: 0, y: 120 }, side: "right", escape: 10 }],
    ends: [
      {
        port: { x: 100, y: 200 },
        side: "top",
        escape: K.END_ESCAPE,
        minEscape: K.ESCAPE,
      },
    ],
  });
  assert.ok(r, "routed");
  // The near window (margin 200: every line but the farthest two) both times.
  assert.deepEqual(attempts, [
    "0,6,0,5 penalised: short end",
    "0,6,0,5: route",
  ]);
  // The full escape: down through the slot's mouth.
  assert.ok(lastSegment(r) >= K.END_ESCAPE, JSON.stringify(r.points));
});

test("P2c-4/R11: a move into a closed state is dropped before its obstacle scan and its cost", () => {
  const line = (at) => ({ at });
  const coords = [0, 40, 80, 120, 160, 200, 240, 280, 320];
  const router = new rt.OrthogonalRouter({
    xs: coords.map(line),
    ys: coords.map(line),
    // A wall from the top edge down: the route detours below it.
    obstacles: [{ x: 100, y: -20, width: 40, height: 260 }],
    bounds: { x: 0, y: 0, width: 320, height: 320 },
  });
  router.commit(
    [
      { x: 0, y: 280 },
      { x: 320, y: 280 },
    ],
    "o",
    "p",
  );
  let scans = 0;
  let closedScans = 0;
  let unblocked = 0;
  let costed = 0;
  const blocked = router.moveBlocked;
  router.moveBlocked = function (h, at, lo, hi) {
    scans += 1;
    // Every window covers this 9 × 9 grid: a state is ((j * 9) + i) * 4 + heading. A move whose
    // target is closed whichever way it runs is certainly a move into a closed state.
    const closed = (i, j, d) =>
      this.done[(j * 9 + i) * 4 + d] === this.generation;
    const k = (h ? this.xi : this.yi).get(lo);
    if (
      h
        ? closed(k + 1, at, 0) && closed(k, at, 1)
        : closed(at, k + 1, 2) && closed(at, k, 3)
    )
      closedScans += 1;
    const r = blocked.call(this, h, at, lo, hi);
    if (!r) unblocked += 1;
    return r;
  };
  const alongside = router.alongside;
  router.alongside = function (...args) {
    costed += 1;
    return alongside.apply(this, args);
  };
  const r = router.route({
    starts: [{ port: { x: 0, y: 0 }, side: "right", escape: 40 }],
    ends: [{ port: { x: 320, y: 160 }, side: "left", escape: 40 }],
  });
  assert.ok(r, "routed");
  assert.ok(scans > 0);
  assert.equal(closedScans, 0, `${closedScans} of ${scans} scans`);
  // Every move that passed its scan is costed: none is dropped after it.
  assert.equal(costed, unblocked);
});

test("P2c-5: a route's reported cost never includes SHORT_END_COST; routeOrthogonal adds the escapes used", () => {
  const r = m.routeOrthogonal(slotGrid(), slotRequest);
  assert.ok(r, "routed");
  assert.deepEqual(r.points.at(-2), { x: 100, y: 200 - K.ESCAPE });
  let length = 0;
  for (let k = 1; k < r.points.length; k++)
    length +=
      Math.abs(r.points[k].x - r.points[k - 1].x) +
      Math.abs(r.points[k].y - r.points[k - 1].y);
  // Every line weighs 1 and nothing is drawn: the cost is the length plus the bends.
  assert.equal(r.cost, length + (r.points.length - 2) * K.BEND_COST);
});

test("P2c-7: an end's shorter escape is found without scanning the obstacles again", () => {
  const router = new rt.OrthogonalRouter({
    ...slotGrid(),
    ys: [...slotGrid().ys, { at: 200 - K.END_ESCAPE }, { at: 200 - K.ESCAPE }],
  });
  let scans = 0;
  const blocked = router.segmentBlocked;
  router.segmentBlocked = function (...args) {
    scans += 1;
    return blocked.apply(this, args);
  };
  const r = router.route({
    starts: [{ port: slotRequest.start, side: "right", escape: 10 }],
    ends: [
      {
        port: slotRequest.end,
        side: "top",
        escape: K.END_ESCAPE,
        minEscape: K.ESCAPE,
      },
    ],
  });
  assert.ok(r, "routed");
  // The start's escape and the end's full escape: the shorter escape lies on the full one's clear
  // stub, so it needs no scan of its own.
  assert.equal(scans, 2);
});

test("P2c-8: dragClamp(layout, id, position) with a trailing argument is still the new form", async () => {
  const { spec, view } = compile(withDirection(dragRecipe(5), "TB"));
  const layout = await m.layoutProcess(spec, view);
  const pos = { x: 1e5, y: -1e5 };
  const want = fam.dragClamp(layout, "s3", pos);
  assert.deepEqual(fam.dragClamp(layout, "s3", pos, undefined), want);
  assert.deepEqual(fam.dragClamp(layout, "s3", pos, { extra: true }), want);
  assert.deepEqual(fam.dragClamp(spec, layout, "s3", pos), want);
});

// ── P2c refine round 1 ───────────────────────────────────────────────────────────────

/** The P2c-1 routes and lines; `gutter`: the gutter line's range. */
function interacting(gutter = { lo: 0, hi: 20 }) {
  const routes = [
    {
      id: "A",
      source: "a",
      target: "z",
      sourceSide: "bottom",
      targetSide: "top",
      points: [
        { x: 60, y: 80 },
        { x: 60, y: 100 },
        { x: 10, y: 100 },
        { x: 10, y: 300 },
        { x: 200, y: 300 },
        { x: 200, y: 420 },
      ],
    },
    {
      id: "B",
      source: "b",
      target: "y",
      sourceSide: "left",
      targetSide: "top",
      points: [
        { x: 40, y: 306 },
        { x: 10, y: 306 },
        { x: 10, y: 500 },
        { x: 60, y: 500 },
        { x: 60, y: 520 },
      ],
    },
    {
      id: "C",
      source: "c",
      target: "x",
      sourceSide: "bottom",
      targetSide: "bottom",
      points: [
        { x: 150, y: 250 },
        { x: 150, y: 300 },
        { x: 250, y: 300 },
        { x: 250, y: 260 },
      ],
    },
    {
      id: "D",
      source: "d",
      target: "w",
      sourceSide: "bottom",
      targetSide: "bottom",
      points: [
        { x: 80, y: 250 },
        { x: 80, y: 300 },
        { x: 180, y: 300 },
        { x: 180, y: 250 },
      ],
    },
  ];
  const lines = [
    { orientation: "h", at: 300, lo: 280, hi: 320 },
    { orientation: "v", at: 10, ...gutter },
  ];
  return { routes, lines };
}

test("P2c-R1: nudgeRoutes reports the tracks it used, so a reassigned line can overflow its range", () => {
  // The gutter only 6 px wide: before the nudge it holds one track, after the channel nudge two.
  const { routes, lines } = interacting({ lo: 7, hi: 13 });
  const assigned = rt.assignLines(routes, lines);
  assert.equal(rt.trackDemand(routes, lines, assigned).get(lines[1]), 1);
  const used = rt.nudgeRoutes(routes, lines, assigned);
  assert.equal(used.get(lines[0]), 3);
  assert.equal(used.get(lines[1]), 2);
  // What the layout tests for its third sizing round: two tracks do not fit a track apart.
  const { lo, hi } = lines[1];
  assert.ok((used.get(lines[1]) - 1) * K.TRACK > hi - lo, "overflows");
  assert.deepEqual(
    [routes[0].points[2].x, routes[1].points[1].x],
    [7, 13],
    "closed up inside the range",
  );
});

test("P2c-R2: the geometry check reports a route without points instead of throwing", async () => {
  const { spec, layout } = await lay(SALES_HANDOFF, "TB");
  const b = structuredClone(layout);
  b.next[0].points = [];
  b.associations.push({ id: "empty-note-link", points: [] });
  let issues;
  assert.doesNotThrow(() => (issues = m.checkProcessGeometry(b, spec)));
  const bad = issues.filter((i) => i.code === "non-orthogonal");
  assert.deepEqual(
    bad.map((i) => i.ids[0]).toSorted(),
    [b.next[0].id, "empty-note-link"].toSorted(),
  );
});

test("P2c-R3: competing exit sides rank a full final escape before a cheaper short one", () => {
  // Target port (100, 200) on a top side inside a slot: its full escape node (100, 176) is reached
  // only from straight above, its short one (100, 186) from the strip below the walls. Exit spot
  // A, in that strip, can reach only the short one (no line above the walls lets it turn back
  // down); spot B lies straight above, far off, so its full-escape route costs more.
  const line = (at) => ({ at });
  const router = new rt.OrthogonalRouter({
    xs: [0, 10, 100, 150, 200].map(line),
    ys: [-290, 176, 186, 190, 200].map(line),
    obstacles: [
      { x: 0, y: 150, width: 95, height: 30 },
      { x: 105, y: 150, width: 95, height: 30 },
    ],
    bounds: { x: 0, y: -300, width: 200, height: 500 },
  });
  const end = {
    port: { x: 100, y: 200 },
    side: "top",
    escape: K.END_ESCAPE,
    minEscape: K.ESCAPE,
  };
  const spots = [
    { port: { x: 0, y: 190 }, side: "right", escape: 10 },
    { port: { x: 100, y: -300 }, side: "bottom", escape: 10 },
  ];
  // One search per exit spot, as the layout routes a back edge.
  const ranks = spots.map((start) => {
    const r = router.route({
      starts: [start],
      ends: [end],
      source: "s",
      target: "t",
    });
    assert.ok(r, "routed");
    return {
      crossings: router.crossings(r.points, "s", "t"),
      short: r.endEscape < end.escape,
      cost: r.cost,
    };
  });
  const [a, b] = ranks;
  assert.deepEqual(
    [a.crossings, a.short, b.crossings, b.short],
    [0, true, 0, false],
  );
  assert.ok(a.cost < b.cost, "cost alone would pick the short escape");
  assert.ok(rt.routeBefore(b, a), "the full escape wins");
  assert.ok(!rt.routeBefore(a, b));
  // Crossings still come first.
  assert.ok(rt.routeBefore({ ...a, crossings: 0 }, { ...b, crossings: 1 }));
});

test("P2c-R4: a search out of budget keeps the route it reached, a short-end one included", () => {
  const full = m.routeOrthogonal(slotGrid(), slotRequest);
  const routedAt = [];
  for (let budget = 1; budget <= full.expansions; budget++)
    if (m.routeOrthogonal(slotGrid(), { ...slotRequest, budget }))
      routedAt.push(budget);
  // Once a budget lets the search reach the short end, every larger budget routes too, and
  // that happens well before the search could finish (it keeps looking for the full escape).
  assert.ok(routedAt.length, "routed below the finishing budget");
  const first = routedAt[0];
  assert.equal(routedAt.length, full.expansions - first + 1, `from ${first}`);
  assert.ok(first < full.expansions, `${first} of ${full.expansions}`);
  const early = m.routeOrthogonal(slotGrid(), {
    ...slotRequest,
    budget: first,
  });
  assert.deepEqual(early.points.at(-2), { x: 100, y: 200 - K.ESCAPE });
});

test("P2c-R5: a route call never repeats a search identical to one that finished", () => {
  // The P2b-R1 slot (only the short end is reachable) with far lines: the near window misses
  // them, and margin 800 adds no line to it. Nothing drawn: penalised and geometry costs agree.
  const line = (at) => ({ at });
  const grid = slotGrid();
  const router = new rt.OrthogonalRouter({
    ...grid,
    xs: [...grid.xs, ...[2000, 2100].map(line)],
    ys: [
      ...grid.ys,
      ...[200 - K.END_ESCAPE, 200 - K.ESCAPE, 2000, 2100].map(line),
    ],
    bounds: { x: 0, y: 0, width: 2100, height: 2100 },
  });
  const keys = [];
  const search = router.search;
  router.search = function (...args) {
    const [, , , win, , penalties] = args;
    keys.push(
      `${[win.ia, win.ib, win.ja, win.jb].join(",")}:${penalties && this.drawn}`,
    );
    return search.apply(this, args);
  };
  const r = router.route({
    starts: [{ port: slotRequest.start, side: "right", escape: 10 }],
    ends: [
      {
        port: slotRequest.end,
        side: "top",
        escape: K.END_ESCAPE,
        minEscape: K.ESCAPE,
      },
    ],
  });
  assert.ok(r, "routed");
  assert.equal(new Set(keys).size, keys.length, keys.join(" | "));
  // The near window, then the whole grid (which accepts the short end).
  assert.equal(keys.length, 2, keys.join(" | "));
});

test("P2c-R6: small touches never add up to an edge-overlap", async () => {
  const { spec, layout } = await lay(SALES_HANDOFF, "TB");
  const ends = endsOf(spec);
  const x = layout.next.find((r) => {
    const [p, q] = [r.points[1], r.points[2]];
    return r.points.length >= 4 && p.y === q.y && Math.abs(q.x - p.x) >= 40;
  });
  assert.ok(x, "a route with a long horizontal middle segment");
  const ex = ends.get(x.id);
  const y = layout.next.find((r) => {
    const e = ends.get(r.id);
    return e.source !== ex.source && e.target !== ex.target;
  });
  const b = structuredClone(layout);
  const [p, q] = [x.points[1], x.points[2]];
  const dir = Math.sign(q.x - p.x);
  // Three touches of 1.5 px on x's segment: 4.5 px in all, no run over 2 px.
  const pts = [{ x: p.x + dir * 2, y: p.y - 30 }];
  for (let k = 0; k < 3; k++) {
    const x0 = p.x + dir * (2 + 12 * k);
    pts.push(
      { x: x0, y: p.y },
      { x: x0 + dir * 1.5, y: p.y },
      { x: x0 + dir * 1.5, y: p.y - 10 },
      { x: x0 + dir * 12, y: p.y - 10 },
    );
  }
  pts.push({ x: pts.at(-1).x, y: p.y - 30 });
  next(b, y.id).points = pts;
  const overlaps = m
    .checkProcessGeometry(b, spec)
    .filter((i) => i.code === "edge-overlap");
  assert.deepEqual(overlaps, []);
});

test("P2c-R7: dragClamp(layout, id, position) with an id that is not a string is still the new form", async () => {
  const { spec, view } = compile(withDirection(dragRecipe(5), "TB"));
  const layout = await m.layoutProcess(spec, view);
  const pos = { x: 12.4, y: 30.6 };
  // Not a step of the layout: finite coordinates come back rounded.
  assert.deepEqual(fam.dragClamp(layout, 7, pos), { x: 12, y: 31 });
  assert.deepEqual(fam.dragClamp(layout, undefined, pos), { x: 12, y: 31 });
  assert.deepEqual(
    fam.dragClamp(spec, layout, "s3", pos),
    fam.dragClamp(layout, "s3", pos),
  );
});

test("P2c-R8: routes that leave one step by different sides are not one fork for edge-overlap", async () => {
  const { spec, layout } = await lay(SALES_HANDOFF, "TB");
  const x = layout.next.find((r) => r.points.length >= 4);
  const ends = endsOf(spec);
  const ex = ends.get(x.id);
  const y = layout.next.find(
    (r) => r.id !== x.id && ends.get(r.id).target !== ex.target,
  );
  // y leaves x's source too, and its first middle segment runs along x's.
  const scene = {
    ...spec,
    edges: spec.edges.map((e) =>
      e.id === y.id ? { ...e, source: ex.source } : e,
    ),
  };
  // y runs along x's first middle segment, 15 px past both its ends (its legs clear of x's).
  const [p, q] = [x.points[1], x.points[2]];
  const u = { x: Math.sign(q.x - p.x), y: Math.sign(q.y - p.y) };
  const at = (o, along, across) => ({
    x: o.x + u.x * along + u.y * across,
    y: o.y + u.y * along + u.x * across,
  });
  const overlaps = (side) => {
    const b = structuredClone(layout);
    const yb = next(b, y.id);
    yb.sourceSide = side;
    yb.points = [at(p, -15, -40), at(p, -15, 0), at(q, 15, 0), at(q, 15, 40)];
    return m
      .checkProcessGeometry(b, scene)
      .filter((i) => i.code === "edge-overlap")
      .map((i) => i.ids.toSorted().join("/"));
  };
  const other = x.sourceSide === "left" ? "right" : "left";
  assert.deepEqual(overlaps(other), [[x.id, y.id].toSorted().join("/")]);
  // The same side: one fork, sharing by design.
  assert.deepEqual(overlaps(x.sourceSide), []);
});

test("P2c-R12: a grid line weighs at least 1", () => {
  const line = (at, weight) => ({ at, weight });
  const grid = {
    xs: [0, 100, 200].map((at) => line(at)),
    ys: [0, 100, 200].map((at) => line(at, at === 100 ? 0.25 : undefined)),
    obstacles: [],
    bounds: { x: 0, y: 0, width: 200, height: 200 },
  };
  const r = m.routeOrthogonal(grid, {
    start: { x: 0, y: 100 },
    startSide: "right",
    startEscape: 0,
    end: { x: 200, y: 100 },
    endSide: "left",
    endEscape: 0,
  });
  assert.ok(r, "routed");
  assert.equal(r.cost, 200);
});

test("P2c-R15: a nudge never pushes a segment or its legs into a keep-out rect", () => {
  const { routes, lines } = interacting();
  // A rect where A's channel segment would go (its 310 track), clear of where it is now.
  const keepOut = [{ x: 100, y: 305, width: 20, height: 10 }];
  rt.nudgeRoutes(routes, lines, undefined, keepOut);
  const [A, , C, D] = routes;
  assert.ok(
    A.points.some((p, k) => k > 0 && p.y === 300 && A.points[k - 1].y === 300),
    `A keeps its place: ${JSON.stringify(A.points)}`,
  );
  assert.ok(C.points.some((p) => p.y === 300));
  assert.ok(
    D.points.some((p) => p.y === 290),
    "the others still spread",
  );
  for (const r of routes)
    for (let k = 1; k < r.points.length; k++)
      assert.ok(
        !rt.segmentHitsRect(r.points[k - 1], r.points[k], keepOut[0]),
        `${r.id} enters the rect`,
      );
});

test("P2c-R16: a dragged step's branch label stays clear of nudged tracks (P4c: random seed 4 TB, s9)", async () => {
  // s9 dropped left of its automatic place: its "No" label sits in the lane's gutter, where the
  // nudge used to put another route's track.
  const { spec, view } = compile(withDirection(dragRecipe(4), "TB"));
  const layout = await m.layoutProcess(spec, view, undefined, {
    positions: { s9: { x: 38, y: 863 } },
  });
  const crossing = m
    .checkProcessGeometry(layout, spec)
    .filter((i) => i.code === "edge-crosses-label")
    .map((i) => i.message);
  assert.deepEqual(crossing, []);
});

test("early terminal branches stay near their decision without crossing authored phases", async () => {
  const text = proc(`direction: TB
phases:
  - { id: work, title: Work }
  - { id: final, title: Final }
steps:
  - { id: start, type: start, phase: work }
  - { id: choose, type: decision, title: Accept?, phase: work }
  - { id: reject, type: end, title: Rejected, phase: work }
  - { id: a, type: task, title: Prepare, phase: work }
  - { id: b, type: task, title: Execute, phase: work }
  - { id: done, type: end, title: Done, phase: final }
next:
  - { from: start, to: choose }
  - { from: choose, to: reject, label: No }
  - { from: choose, to: a, label: Yes }
  - { from: a, to: b }
  - { from: b, to: done }
`);
  const { spec, layout } = await lay(text);
  assert(step(layout, "reject").rect.y < step(layout, "b").rect.y);
  assert(step(layout, "done").rect.y > step(layout, "b").rect.y);
  assert.deepEqual(errors(layout, spec), []);
});
