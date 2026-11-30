// DG-94 P4c — dragging a process step within its lane: the step `position` key (normalize,
// validate, schema, completions, compile, publish), its text edit, the switch back to Auto, the
// drag rule (cell, row, in-row neighbours) through the family on real scenes, and the canvas
// defaults. (Its local-mode browser proof was retired with that mode.)
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { parse } from "yaml";
import { randomProcess } from "./fixtures/random-process.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
// ssrLoadModule: the family loads elkjs lazily, which needs a module runner that stays open.
const server = await ssrTestServer(root);
after(() => server.close());
const m = await server.ssrLoadModule(
  join(root, "scripts/tests/fixtures/process-drag-entry.ts"),
);
const catalog = m.bundledCatalog();
const check = (text) => m.checkText(text, m.ICON_NAMES, { catalog });
const SALES = await readFile(
  join(root, "workspace/starters/process/sales-handoff.yaml"),
  "utf8",
);
const withLayout = (text, dir, layout = "manual") =>
  text
    .replace(/^direction: \w+\n/m, "")
    .replace(
      /^kind: process$/m,
      `kind: process\ndirection: ${dir}${layout ? `\nlayout: ${layout}` : ""}`,
    );
const errorsOf = (r) =>
  r.issues
    .filter((i) => i.severity === "error")
    .map((i) => `${i.code}@${i.path}`);
const THREE = [
  "# three lanes",
  'diagram: "2"',
  "kind: process",
  "title: Three lanes",
  "layout: manual",
  "lanes:",
  "  - { id: req, title: Requester }",
  "  - { id: rev, title: Reviewer }",
  "  - { id: app, title: Approver }",
  "steps:",
  "  - { id: start, type: start, title: Request, lane: req }",
  "  # the review step, as a block",
  "  - id: review",
  "    title: Review the request # keep",
  "    lane: rev",
  "  - { id: ok, type: decision, title: Approved?, lane: app }",
  "  - { id: done, type: end, title: Done, lane: req }",
  "  - { id: fix, title: Fix the request, lane: req }",
  "next:",
  "  - start -> review",
  "  - review -> ok",
  '  - ok -> done: "Yes"',
  '  - ok -> fix: "No"',
  "  - fix -> review",
  "",
].join("\n");

/** The family's layout of `text` (as the canvas, the live view and the viewer run it). */
async function family(text) {
  const r = check(text);
  const { spec } = m.compileProcess(r.ast);
  const scene = m.toReactFlow(spec, m.PROCESS_DEFINITIONS);
  const result = await m.swimlaneLayeredFamily.layout(scene, new Map(), {
    direction: spec.layout.direction,
    collapse: [],
  });
  const steps = Object.fromEntries(
    result.nodes
      .filter((n) => n.type === "proc/step")
      .map((n) => [n.id, { position: n.position, ...n.data.geometry }]),
  );
  const errors = m
    .checkProcessGeometry(result.process, spec)
    .filter((i) => i.severity === "error")
    .map((i) => `${i.code}: ${i.message}`);
  return { spec, result, steps, errors };
}
/** `text` with step `id`'s flow-map line given `position: { <axis>: value }`. */
function placed(text, id, axis, value) {
  const re = new RegExp(`^( {2}- \\{ id: ${id},.*?)( \\})$`, "m");
  assert.match(text, re, id);
  return text.replace(re, `$1, position: { ${axis}: ${value} }$2`);
}

// ── The key ─────────────────────────────────────────────────────────────────────────

test("position: read under layout: manual, reported under auto, carried into the scene", () => {
  const manualText = placed(withLayout(SALES, "TB"), "discovery", "x", 40);
  const r = check(manualText);
  assert.deepEqual(errorsOf(r), []);
  const step = r.ast.process.steps.find((s) => s.id === "discovery");
  assert.deepEqual(step.position, { x: 40 });
  const { spec } = m.compileProcess(r.ast);
  const node = spec.nodes.find((n) => n.id === "discovery");
  assert.deepEqual(node.data.position, { x: 40 });
  for (const n of spec.nodes)
    if (n.id !== "discovery") assert.equal("position" in n.data, false, n.id);
  // Under auto: position-without-manual (an error, as for a node), and the scene has none.
  const autoText = placed(withLayout(SALES, "TB", null), "discovery", "x", 40);
  const a = check(autoText);
  assert.deepEqual(errorsOf(a), ["position-without-manual@steps[1].position"]);
  assert.match(
    a.issues.find((i) => i.code === "position-without-manual").message,
    /only read under "layout: manual"/,
  );
  const autoNode = m
    .compileProcess(a.ast)
    .spec.nodes.find((n) => n.id === "discovery");
  assert.equal("position" in autoNode.data, false);
  // Both coordinates are read; an empty mapping places nothing; a wrong type is reported.
  const both = check(
    withLayout(SALES, "TB").replace(
      "lane: sales, phase: qualify }",
      "lane: sales, phase: qualify, position: { x: 4, y: 9 } }",
    ),
  );
  assert.deepEqual(both.ast.process.steps[0].position, { x: 4, y: 9 });
  const empty = check(
    placed(withLayout(SALES, "TB"), "discovery", "x", 1).replace(
      "position: { x: 1 }",
      "position: {}",
    ),
  );
  // R1-8: an empty position is kept (so Auto removes it) and reported; it places nothing.
  assert.deepEqual(
    empty.ast.process.steps.find((s) => s.id === "discovery").position,
    {},
  );
  assert.deepEqual(errorsOf(empty), ["missing-prop@steps[1].position"]);
  const wrong = check(
    placed(withLayout(SALES, "TB"), "discovery", "x", 1).replace(
      "position: { x: 1 }",
      'position: { x: "left" }',
    ),
  );
  assert.ok(errorsOf(wrong).some((e) => e.includes("steps[1].position")));
});

test("schema and completions: position on a step under layout: manual only", async () => {
  const ajv = new Ajv2020({ strict: true, allErrors: true });
  const schema = JSON.parse(
    await readFile(join(root, "schema/arch-diagram.v2.schema.json"), "utf8"),
  );
  const v2 = ajv.compile(schema);
  const manualText = placed(withLayout(SALES, "TB"), "discovery", "x", 40);
  assert.ok(v2(parse(manualText)), JSON.stringify(v2.errors));
  assert.equal(
    v2(parse(placed(withLayout(SALES, "TB", null), "discovery", "x", 40))),
    false,
    "rejected without layout: manual",
  );
  assert.ok(v2(parse(withLayout(SALES, "TB", null))), "auto without positions");
  assert.deepEqual(
    Object.keys(schema.$defs.procStep.properties.position.properties),
    ["x", "y"],
  );
  assert.equal("position" in schema.$defs.procStepAuto.properties, false);
  const keys = (text) =>
    m
      .schemasAt(["steps", 0], text)
      .flatMap((s) => Object.keys(s.properties ?? {}));
  const head = 'diagram: "2"\nkind: process\n';
  assert.ok(
    keys(`${head}layout: manual\nsteps:\n  - id: a\n`).includes("position"),
  );
  assert.equal(keys(`${head}steps:\n  - id: a\n`).includes("position"), false);
  // The v1 schema file has no process and no change.
  const v1 = await readFile(
    join(root, "schema/arch-diagram.v1.schema.json"),
    "utf8",
  );
  assert.doesNotMatch(v1, /procStep/);
});

test("the publisher keeps a step's position", () => {
  const text = placed(withLayout(SALES, "TB"), "discovery", "x", 40);
  const published = m.sanitizePublishedText(text);
  assert.match(published, /position:\s*\{?\s*x: 40/);
  assert.match(published, /layout: manual/);
});

// ── The text edit ───────────────────────────────────────────────────────────────────

test("setStepPosition writes one step's position and nothing else", () => {
  // A flow-map step gains it inside its braces.
  const r1 = m.setStepPosition(THREE, "done", { x: 40 });
  assert.ok("text" in r1, r1.error);
  const added = r1.text
    .split("\n")
    .filter((l) => !THREE.split("\n").includes(l));
  assert.deepEqual(added, [
    "  - { id: done, type: end, title: Done, lane: req, position: { x: 40 } }",
  ]);
  // A block step gains a line; its comments stay.
  const r2 = m.setStepPosition(THREE, "review", { x: 12 });
  assert.ok("text" in r2);
  assert.match(
    r2.text,
    /- id: review\n {4}title: Review the request # keep\n {4}lane: rev\n {4}position: \{ x: 12 \}\n/,
  );
  assert.match(r2.text, /^# three lanes\n/);
  assert.match(r2.text, / {2}# the review step, as a block\n/);
  // An existing position changes in place and keeps the coordinate the drag did not set.
  const both = r2.text.replace(
    "position: { x: 12 }",
    "position: { x: 12, y: 7 } # mine",
  );
  const r3 = m.setStepPosition(both, "review", { x: 30 });
  assert.match(r3.text, /position: \{ x: 30, y: 7 \} # mine\n/);
  const block = THREE.replace(
    "    lane: rev\n",
    "    lane: rev\n    position:\n      y: 5 # along\n",
  );
  const r4 = m.setStepPosition(block, "review", { x: 9 });
  assert.match(r4.text, /position:\n {6}y: 5 # along\n {6}x: 9\n/);
  // CRLF line endings stay CRLF.
  const crlf = THREE.replace(/\n/g, "\r\n");
  const r5 = m.setStepPosition(crlf, "done", { x: 3 });
  assert.equal(
    r5.text.replace(/\r\n/g, "").length +
      (r5.text.match(/\r\n/g) ?? []).length * 2,
    r5.text.length,
  );
  assert.doesNotMatch(r5.text.replace(/\r\n/g, ""), /\n/);
  // Refusals: unknown step, no coordinate, a fraction, not a process.
  assert.ok("error" in m.setStepPosition(THREE, "nope", { x: 1 }));
  assert.ok("error" in m.setStepPosition(THREE, "done", {}));
  assert.ok("error" in m.setStepPosition(THREE, "done", { x: 1.5 }));
  assert.ok(
    "error" in m.setStepPosition('diagram: "2"\ntitle: x\n', "a", { x: 1 }),
  );
});

test("processPositionEdit: one edit switches to manual and writes the position; Auto removes both", () => {
  const auto = withLayout(SALES, "TB", null).replace(/^direction: TB\n/m, "");
  const compiled = { ast: check(auto).ast };
  const switched = m.processPositionEdit(
    "discovery",
    { x: 40 },
    true,
  )(auto, compiled);
  const added = switched
    .split("\n")
    .filter((l) => !auto.split("\n").includes(l));
  assert.equal(added.length, 2);
  assert.equal(added[0], "layout: manual");
  assert.match(
    switched,
    /^description: .*\nlayout: manual\n/m,
    "where Manual puts it",
  );
  assert.match(added[1], /id: discovery, .*position: \{ x: 40 \} \}$/);
  // Without the switch only the position is written.
  const manualText = withLayout(SALES, "TB");
  const one = m.processPositionEdit(
    "proposal",
    { x: 8 },
    false,
  )(manualText, { ast: check(manualText).ast });
  assert.equal(
    one.split("\n").filter((l) => !manualText.split("\n").includes(l)).length,
    1,
  );
  // writtenPositions lists the dragged steps, so Auto asks and removes them with the layout line.
  const twice = placed(
    placed(manualText, "discovery", "x", 40),
    "kickoff",
    "x",
    4,
  );
  const c = { ast: check(twice).ast };
  assert.deepEqual(
    m.writtenPositions(c.ast).map((e) => e.path),
    ["steps[1]", "steps[14]"],
  );
  assert.equal(m.positionsToRemove(c), true);
  assert.equal(m.positionsToRemove({ ast: check(manualText).ast }), false);
  assert.equal(
    m.autoEdit(twice, c),
    SALES.replace(/^direction: \w+\n/m, "").replace(
      /^kind: process$/m,
      "kind: process\ndirection: TB",
    ),
  );
});

// ── The drag rule through the family ────────────────────────────────────────────────

test("a written position is honoured across the flow, inside the cell, in the step's row", async () => {
  for (const dir of ["TB", "LR"]) {
    const v = dir === "TB" ? "x" : "y";
    const u = dir === "TB" ? "y" : "x";
    const base = await family(withLayout(SALES, dir));
    assert.deepEqual(base.errors, []);
    let moved = 0;
    for (const [id, s] of Object.entries(base.steps)) {
      if (
        !/^ {2}- \{ id: /m.test(SALES) ||
        !new RegExp(`\\{ id: ${id},`).test(SALES)
      )
        continue;
      for (const pointer of [-5000, -40, 25, 5000]) {
        // The canvas: clamp the pointer to the range, write the cell-relative offset.
        const at = m.clampToRange(
          {
            ...s.position,
            [v]: s.position[v] + pointer,
            [u]: s.position[u] + 300,
          },
          s.drag,
        );
        assert.equal(
          at[u],
          s.position[u],
          `${id}: the row is kept while dragging`,
        );
        const coords = m.writtenPosition(at, s.drag, dir);
        assert.deepEqual(
          Object.keys(coords),
          [v],
          "only the across-flow coordinate",
        );
        const next = await family(
          placed(withLayout(SALES, dir), id, v, coords[v]),
        );
        const got = next.steps[id];
        assert.deepEqual(
          got.position,
          at,
          `${dir} ${id} ${pointer}: the drop is the preview`,
        );
        assert.ok(
          got.rect.x >= got.cell.x &&
            got.rect.x + got.rect.width <= got.cell.x + got.cell.width,
          "inside the cell",
        );
        assert.ok(
          got.rect.y >= got.cell.y &&
            got.rect.y + got.rect.height <= got.cell.y + got.cell.height,
          "inside the cell",
        );
        for (const [other, o] of Object.entries(next.steps))
          if (other !== id)
            assert.deepEqual(
              o.position,
              base.steps[other].position,
              `${other} stays`,
            );
        assert.deepEqual(next.errors, [], `${dir} ${id} ${pointer}`);
        if (at[v] !== s.position[v]) moved += 1;
      }
    }
    assert.ok(moved > 40, `${dir}: ${moved} drops moved a step`);
  }
});

test("the upward-arrow rule: a step never leaves its row, so no forward edge turns against the flow", async () => {
  // A hand-written along-flow coordinate is not read: the step stays in its row.
  const base = await family(withLayout(SALES, "TB"));
  const up = await family(
    withLayout(SALES, "TB").replace(
      "{ id: qualified, type: decision, title: Qualified?, lane: sales, phase: qualify }",
      "{ id: qualified, type: decision, title: Qualified?, lane: sales, phase: qualify, position: { y: 0 } }",
    ),
  );
  assert.deepEqual(up.steps.qualified.position, base.steps.qualified.position);
  // Free placement inside the cell would put it above its predecessor: against-flow and overlap.
  const auto = await m.layoutProcess(base.spec, { direction: "TB" });
  const cell = auto.steps.find((s) => s.id === "qualified").cell;
  const free = await m.layoutProcess(
    base.spec,
    { direction: "TB" },
    undefined,
    {
      positions: {
        qualified: {
          x: auto.steps.find((s) => s.id === "qualified").rect.x,
          y: cell.y,
        },
      },
    },
  );
  const codes = m
    .checkProcessGeometry(free, base.spec)
    .filter((i) => i.severity === "error")
    .map((i) => i.code);
  assert.ok(
    codes.includes("against-flow") || codes.includes("step-overlap"),
    codes.join(),
  );
  // Through the rule the same drag lands in the row with no error.
  assert.deepEqual(base.errors, []);
});

test("in-row neighbours block each other; written positions that collide never overlap", async () => {
  const base = await family(THREE);
  const done = base.steps.done;
  const fix = base.steps.fix;
  assert.equal(
    done.rect.y + done.rect.height > fix.rect.y &&
      fix.rect.y + fix.rect.height > done.rect.y,
    true,
    "one row",
  );
  // done (left of fix) dragged far right stops short of fix.
  const at = m.clampToRange({ x: 1e5, y: done.position.y }, done.drag);
  assert.ok(at.x + done.rect.width < fix.position.x, "stops short of fix");
  const next = await family(
    placed(THREE, "done", "x", m.writtenPosition(at, done.drag, "TB").x),
  );
  assert.deepEqual(next.steps.done.position, at);
  assert.deepEqual(next.errors, []);
  // Both written onto the same spot: resolved in order, no overlap, no error.
  const clash = placed(placed(THREE, "done", "x", 150), "fix", "x", 150);
  const r = await family(clash);
  const d = r.steps.done.rect;
  const f = r.steps.fix.rect;
  assert.ok(d.x + d.width <= f.x, "no overlap");
  assert.deepEqual(r.errors, []);
  // The step's own automatic place is always in its range.
  for (const s of Object.values(base.steps))
    assert.ok(
      s.drag.min.x <= s.position.x &&
        s.position.x <= s.drag.max.x &&
        s.drag.min.y === s.position.y,
    );
});

test("random processes: a drop anywhere through the rule has no geometry error", async () => {
  let drops = 0;
  const bad = [];
  for (let seed = 0; seed < 6; seed++)
    for (const dir of ["TB", "LR"]) {
      const v = dir === "TB" ? "x" : "y";
      const text = randomProcess(seed, 10 + (seed % 7), {
        loops: seed % 3,
        notes: seed % 2,
        lanes: 1 + (seed % 3),
      });
      const manualText = withLayout(text, dir);
      const r = check(manualText);
      const { spec, view } = m.compileProcess(r.ast);
      const auto = await m.layoutProcess(spec, view);
      const rule = m.dragModel(auto, dir);
      const ranges = m.stepDragRanges(rule, auto);
      for (const s of auto.steps.slice(0, 6)) {
        const range = ranges.get(s.id);
        const wanted = new Map([[s.id, { [v]: range.max[v] - range.cell[v] }]]);
        const positions = m.resolveStepPositions(rule, wanted);
        const laid = await m.layoutProcess(spec, view, undefined, {
          positions: Object.fromEntries(positions),
        });
        drops += 1;
        const errs = m
          .checkProcessGeometry(laid, spec)
          .filter((i) => i.severity === "error");
        if (errs.length) bad.push(`${seed} ${dir} ${s.id}: ${errs[0].message}`);
      }
    }
  assert.ok(drops > 50);
  assert.deepEqual(bad, []);
});

// ── The canvas ──────────────────────────────────────────────────────────────────────

test("steps leave draggable to the canvas; the canvas wires the process drag", async () => {
  assert.equal("draggable" in m.PROC_NODE_DEFAULTS.step, false);
  assert.equal(m.PROC_NODE_DEFAULTS.lane.draggable, false);
  const hook = await readFile(
    join(root, "src/layout/use-manual-layout.ts"),
    "utf8",
  );
  assert.match(hook, /useProcessDrag\(\s*kind === "process" && writable/);
  const pane = await readFile(join(root, "src/panes/canvas-pane.tsx"), "utf8");
  assert.match(pane, /<ProcessDragStatus \/>/);
  for (const file of [
    "src/panes/live-view.tsx",
    "src/interaction/drill-down-view.tsx",
  ])
    assert.match(
      await readFile(join(root, file), "utf8"),
      /nodesDraggable=\{false\}/,
      file,
    );
});

// ── Refine round 1 ──────────────────────────────────────────────────────────────────

test("R1-1: a written position is not structure; the positions key carries it", () => {
  const base = withLayout(SALES, "TB");
  const moved = placed(base, "discovery", "x", 40);
  const a = m.compileText(base);
  const b = m.compileText(moved);
  assert.equal(
    m.structureKey(b),
    m.structureKey(a),
    "a drag is no new layout (and no fit)",
  );
  assert.notEqual(m.processPositionsKey(b), m.processPositionsKey(a));
  assert.equal(m.processPositionsKey(a), "[]");
  assert.equal(
    m.processPositionsKey(b),
    JSON.stringify([["discovery", { x: 40 }]]),
  );
  // A title edit is still structure; any other kind has no positions key.
  assert.notEqual(
    m.structureKey(m.compileText(moved.replace("Discovery call", "Discovery"))),
    m.structureKey(b),
  );
  assert.equal(
    m.processPositionsKey(m.compileText('diagram: "1"\ntitle: x\n')),
    "",
  );
});

test("R1-7: colliding written positions are packed, never stacked", () => {
  // The repro: TB, one 450 px cell, three 100 px steps in one row, written x 300 / 310 / 330.
  const cell = { x: 0, y: 40, width: 450, height: 200 };
  const step = (id, x) => ({
    id,
    rect: { x, y: 100, width: 100, height: 40 },
    cell,
    layer: 1,
  });
  const steps = [step("a", 20), step("b", 170), step("c", 320)];
  const gap = 8;
  const model = {
    axes: {
      u: "y",
      v: "x",
      su: "height",
      sv: "width",
      low: "left",
      high: "right",
    },
    steps: new Map(steps.map((s) => [s.id, s])),
    order: steps,
    box: new Map(
      steps.map((s) => [
        s.id,
        { min: { x: 8, y: 100 }, max: { x: 342, y: 100 } },
      ]),
    ),
    below: new Map([
      ["a", []],
      ["b", [{ id: "a", gap }]],
      ["c", [{ id: "b", gap }]],
    ]),
    above: new Map([
      ["a", [{ id: "b", gap }]],
      ["b", [{ id: "c", gap }]],
      ["c", []],
    ]),
  };
  const resolve = (written) =>
    m.resolveStepPositions(model, new Map(Object.entries(written)));
  const xs = (written) =>
    [...resolve(written)].map(([id, p]) => `${id}:${p.x}`);
  assert.deepEqual(xs({ a: { x: 300 }, b: { x: 310 }, c: { x: 330 } }), [
    "a:126",
    "b:234",
    "c:342",
  ]);
  for (const written of [
    { a: { x: 200 }, b: { x: 200 }, c: { x: 200 } },
    { a: { x: 0 }, b: { x: 0 }, c: { x: 0 } },
    { a: { x: 9999 }, b: { x: 9999 }, c: { x: 9999 } },
    { a: { x: 400 }, b: { x: 0 } },
    { b: { x: 330 } },
    { b: { x: 0 } },
  ]) {
    const got = resolve(written);
    const at = new Map(steps.map((s) => [s.id, got.get(s.id)?.x ?? s.rect.x]));
    const note = JSON.stringify([written, [...at]]);
    assert.ok(at.get("a") + 100 + gap <= at.get("b"), note);
    assert.ok(at.get("b") + 100 + gap <= at.get("c"), note);
    assert.ok(at.get("a") >= 8 && at.get("c") <= 342, note);
  }
  // Positions that do not collide land exactly as written.
  assert.deepEqual(xs({ a: { x: 10 }, b: { x: 150 }, c: { x: 300 } }), [
    "a:10",
    "b:150",
    "c:300",
  ]);
  // A step without a written place never moves: b stays at 170, a and c stay on their sides.
  assert.deepEqual(xs({ a: { x: 300 }, c: { x: 0 } }), ["a:62", "c:278"]);
});

test("R1-7: three steps written onto one spot of a real row land side by side, no error", async () => {
  const fork = [
    'diagram: "2"',
    "kind: process",
    "title: Fork",
    "layout: manual",
    "lanes:",
    "  - { id: one, title: One lane }",
    "steps:",
    "  - { id: s, type: start, title: Start, lane: one }",
    "  - { id: g, type: gateway, gateway: parallel, lane: one }",
    "  - { id: a, title: Alpha, lane: one }",
    "  - { id: b, title: Bravo, lane: one }",
    "  - { id: c, title: Charlie, lane: one }",
    "  - { id: j, type: gateway, gateway: parallel, lane: one }",
    "  - { id: e, type: end, title: End, lane: one }",
    "next:",
    "  - s -> g",
    "  - g -> a",
    "  - g -> b",
    "  - g -> c",
    "  - a -> j",
    "  - b -> j",
    "  - c -> j",
    "  - j -> e",
    "",
  ].join("\n");
  const base = await family(fork);
  assert.deepEqual(base.errors, []);
  const row = ["a", "b", "c"].map((id) => base.steps[id]);
  assert.ok(
    row.every((s) => s.rect.y === row[0].rect.y),
    "one row",
  );
  for (const spot of [0, 60, 120, 9999]) {
    let text = fork;
    for (const id of ["a", "b", "c"]) text = placed(text, id, "x", spot);
    const r = await family(text);
    const [a, b, c] = ["a", "b", "c"].map((id) => r.steps[id].rect);
    assert.ok(
      a.x + a.width < b.x && b.x + b.width < c.x,
      `spot ${spot}: ${a.x}/${b.x}/${c.x}`,
    );
    assert.deepEqual(r.errors, [], `spot ${spot}`);
  }
});

test("R1-8: position: {} is reported, and Auto removes it", async () => {
  const empty = withLayout(SALES, "TB").replace(
    "{ id: discovery, title: Discovery call, lane: sales, phase: qualify }",
    "{ id: discovery, title: Discovery call, lane: sales, phase: qualify, position: {} }",
  );
  const r = check(empty);
  assert.deepEqual(errorsOf(r), ["missing-prop@steps[1].position"]);
  assert.match(
    r.issues.find((i) => i.code === "missing-prop").message,
    /needs x or y/,
  );
  const c = { ast: r.ast };
  assert.deepEqual(
    m.writtenPositions(c.ast).map((e) => e.path),
    ["steps[1]"],
  );
  assert.equal(m.positionsToRemove(c), true, "Back to Auto asks");
  assert.equal(
    m.autoEdit(empty, c),
    withLayout(SALES, "TB", null),
    "and leaves nothing behind",
  );
  // Under auto: position-without-manual, once.
  const auto = check(empty.replace("layout: manual\n", ""));
  assert.deepEqual(errorsOf(auto), [
    "position-without-manual@steps[1].position",
  ]);
  // A position that is not a mapping is a type error and is removed too.
  const five = check(empty.replace("position: {}", "position: 5"));
  assert.ok(
    errorsOf(five).some((e) => e.startsWith("wrong-type@steps[1].position")),
    errorsOf(five).join(),
  );
  assert.deepEqual(
    m.writtenPositions(five.ast).map((e) => e.path),
    ["steps[1]"],
  );
  // The schema rejects an empty position under manual too.
  const ajv = new Ajv2020({ strict: true, allErrors: true });
  const v2 = ajv.compile(
    JSON.parse(
      await readFile(join(root, "schema/arch-diagram.v2.schema.json"), "utf8"),
    ),
  );
  assert.equal(v2(parse(empty)), false);
  assert.ok(v2(parse(empty.replace("position: {}", "position: { y: 3 }"))));
});

test("R1-10/11: the Settings list names the process keys; read-only views lock every drag handler", async () => {
  // The keymap module needs a browser (its store reads the location), so its source is read.
  const keymap = await readFile(join(root, "src/shell/keymap.ts"), "utf8");
  const list = /export const SHORTCUTS[\s\S]*?\n\];/.exec(keymap)?.[0] ?? "";
  assert.match(
    list,
    /id: "process-nudge",\s*keys: \["Alt", "←", "→"\],\s*label:\s*"Slide the focused process step 16 px across its lane/,
  );
  assert.match(
    list,
    /id: "process-drag-cancel",\s*keys: \["Esc"\],\s*label: "While dragging a process step: put it back/,
  );
  const doc = await readFile(join(root, "docs/keyboard.md"), "utf8");
  assert.match(doc, /Slide the focused process step 16 px across its lane/);
  const pane = await readFile(join(root, "src/panes/canvas-pane.tsx"), "utf8");
  const locked =
    /const READ_ONLY_PROPS = \{([\s\S]*?)\} as const satisfies CanvasProps;/.exec(
      pane,
    )?.[1] ?? "";
  for (const handler of [
    "onNodeDragStart",
    "onNodeDrag",
    "onNodeDragStop",
    "onSelectionDragStart",
    "onSelectionDrag",
    "onSelectionDragStop",
  ])
    assert.match(
      locked,
      new RegExp(`\\b${handler}: \\(\\) => \\{\\}`),
      handler,
    );
});

test("R1-12: placeProcessWith gives placeProcess's two layouts from one sizing", async () => {
  for (const dir of ["TB", "LR"]) {
    const r = check(withLayout(SALES, dir));
    const { spec, view } = m.compileProcess(r.ast);
    const model = m.buildProcessModel(spec, view, m.estimateProcMeasure);
    const ranks = await m.rankProcess(model);
    const overrides = { positions: { discovery: { x: 1e5, y: 1e5 } } };
    let seen;
    const both = m.placeProcessWith(model, ranks, (auto) => {
      seen = auto;
      return overrides;
    });
    assert.deepEqual(both.auto, m.placeProcess(model, ranks), `${dir}: auto`);
    assert.equal(seen, both.auto);
    assert.deepEqual(
      both.layout,
      m.placeProcess(model, ranks, overrides),
      `${dir}: with overrides`,
    );
    const none = m.placeProcessWith(model, ranks, () => undefined);
    assert.equal(none.layout, none.auto, "no override: one layout");
    // The drag facts stay a null-prototype object the rule reads directly.
    assert.equal(Object.getPrototypeOf(both.auto.dragFacts), null);
  }
});

// ── Refine round 2 ──────────────────────────────────────────────────────────────────

test("R2-11: a position-only change re-places from the prepared sizing, equal to a full layout", async () => {
  for (const dir of ["TB", "LR"]) {
    const base = withLayout(SALES, dir);
    const v = dir === "TB" ? "x" : "y";
    const sceneOf = (text) => {
      const { spec } = m.compileProcess(check(text).ast);
      return m.toReactFlow(spec, m.PROCESS_DEFINITIONS);
    };
    const moved = placed(base, "discovery", v, 60);
    // Nothing prepared for this scene yet: the caller lays it out in full.
    const fresh = withLayout(
      SALES.replace("Discovery call", `Discovery call fresh ${dir}`),
      dir,
    );
    assert.equal(await m.replaceProcess(sceneOf(fresh), dir), null);
    // Laid out once, the same structure with other positions re-places in one round.
    const options = { direction: dir, collapse: [] };
    await m.swimlaneLayeredFamily.layout(sceneOf(base), new Map(), options);
    const t0 = performance.now();
    const quick = await m.replaceProcess(sceneOf(moved), dir);
    const replaceMs = performance.now() - t0;
    assert.ok(quick, "prepared");
    const full = await m.swimlaneLayeredFamily.layout(
      sceneOf(moved),
      new Map(),
      options,
    );
    assert.deepEqual(quick.process, full.process, `${dir}: the same layout`);
    assert.deepEqual(
      quick.nodes.map((n) => [n.id, n.position, n.data.geometry?.drag]),
      full.nodes.map((n) => [n.id, n.position, n.data.geometry?.drag]),
    );
    assert.deepEqual(
      quick.edges.map((e) => [e.id, e.data.route]),
      full.edges.map((e) => [e.id, e.data.route]),
    );
    // Other text (a title) is another structure: nothing prepared for it.
    assert.equal(
      await m.replaceProcess(
        sceneOf(moved.replace("Discovery call", "Discovery")),
        dir,
      ),
      null,
    );
    assert.ok(replaceMs < 1000, `${replaceMs} ms`);
  }
});

test("R2-11: prepareProcess places overrides exactly as placeProcess does", async () => {
  const r = check(withLayout(SALES, "TB"));
  const { spec, view } = m.compileProcess(r.ast);
  const model = m.buildProcessModel(spec, view, m.estimateProcMeasure);
  const ranks = await m.rankProcess(model);
  const prepared = m.prepareProcess(model, ranks);
  assert.deepEqual(prepared.auto, m.placeProcess(model, ranks));
  for (const positions of [
    { discovery: { x: 1e5 } },
    { discovery: { x: -1e5 }, kickoff: { x: 1e5 } },
  ])
    assert.deepEqual(
      prepared.place({ positions }),
      m.placeProcess(model, ranks, { positions }),
    );
  assert.equal(prepared.place({ positions: {} }), prepared.auto);
});

test("R2-1/2: a layout run reads the positions of the text it starts for", () => {
  const nodes = [
    { id: "a", type: "proc/step", data: { title: "A", position: { x: 1 } } },
    { id: "b", type: "proc/step", data: { title: "B" } },
    {
      id: "c",
      type: "proc/step",
      data: { title: "C", inner: true, position: { x: 9 } },
    },
    { id: "lane", type: "proc/lane", data: { title: "L" } },
  ];
  const key = JSON.stringify([["b", { x: 40 }]]);
  const out = m.withPositions(nodes, key);
  assert.deepEqual(
    out.map((n) => n.data.position),
    [undefined, { x: 40 }, undefined, undefined],
  );
  assert.equal(out[3], nodes[3], "untouched nodes stay the same objects");
  assert.deepEqual(
    m.withPositions(nodes, ""),
    nodes,
    "not a process: as they are",
  );
  // An imported (P4d inner) step brings no position into the key.
  assert.equal(m.positionsKeyOf(nodes), JSON.stringify([["a", { x: 1 }]]));
});

test("R2-10: position: (no value) is kept, reported and removed by Auto", () => {
  const nul = withLayout(SALES, "TB").replace(
    "{ id: discovery, title: Discovery call, lane: sales, phase: qualify }",
    "{ id: discovery, title: Discovery call, lane: sales, phase: qualify, position: }",
  );
  const r = check(nul);
  assert.deepEqual(
    errorsOf(r),
    ["wrong-type@steps[1].position"],
    "reported once",
  );
  const c = { ast: r.ast };
  assert.deepEqual(
    m.writtenPositions(c.ast).map((e) => e.path),
    ["steps[1]"],
  );
  assert.equal(m.positionsToRemove(c), true, "Back to Auto asks");
  assert.equal(
    m.autoEdit(nul, c),
    withLayout(SALES, "TB", null),
    "and removes it",
  );
  const auto = check(nul.replace("layout: manual\n", ""));
  assert.deepEqual(errorsOf(auto).sort(), [
    "position-without-manual@steps[1].position",
    "wrong-type@steps[1].position",
  ]);
});

test("R2-P4d: a step an expansion imported never drags", () => {
  const { nodes } = m.decorateProcessGraph(
    [
      {
        id: "host",
        type: "proc/step",
        position: { x: 0, y: 0 },
        data: {
          stepType: "subprocess",
          title: "Host",
          order: 0,
          expanded: true,
        },
      },
      {
        id: "host.a",
        type: "proc/step",
        position: { x: 0, y: 0 },
        data: {
          stepType: "task",
          title: "A",
          order: 1,
          expandedFrom: "host",
          inner: true,
        },
      },
    ],
    [],
  );
  assert.equal(
    "draggable" in nodes[0],
    false,
    "the host leaves it to the canvas",
  );
  assert.equal(nodes[1].draggable, false, "an imported step never drags");
});

// ── Refine round 3 (P4e) ────────────────────────────────────────────────────────────

const sceneOfText = (text) => {
  const { spec } = m.compileProcess(check(text).ast);
  return m.toReactFlow(spec, m.PROCESS_DEFINITIONS);
};

test("P4e-1/2: a re-place only for a position-only change of a process on the laid-out structure", () => {
  const now = {
    ready: true,
    busy: false,
    manual: false,
    source: "S",
    kind: "process",
    positions: '[["a",{"x":2}]]',
    shown: '[["a",{"x":1}]]',
  };
  const laid = { source: "S", kind: "process" };
  assert.equal(m.replaceWanted(now, laid), true, "positions alone changed");
  // Finding 1: a compile that changes the structure and the positions together restages the
  // canvas in the same commit; its nodes are still the old ones, so the full layout owns it.
  assert.equal(
    m.replaceWanted({ ...now, source: "S2" }, laid),
    false,
    "a new structure (deleted, restored, renamed or pasted step)",
  );
  // Finding 2: a process edited into another kind (its positions key becomes "") or back.
  assert.equal(
    m.replaceWanted({ ...now, kind: "architecture", positions: "" }, laid),
    false,
    "process → architecture",
  );
  assert.equal(
    m.replaceWanted(now, { source: "S", kind: "architecture" }),
    false,
    "the last full layout drew another kind",
  );
  assert.equal(
    m.replaceWanted({ ...now, positions: "" }, laid),
    false,
    "no positions key: not a process scene",
  );
  for (const [label, change] of [
    ["the canvas shows these positions", { shown: now.positions }],
    ["nothing laid out yet", { shown: null }],
    ["a run in flight", { busy: true }],
    ["a full layout due", { ready: false }],
    ["an architecture manual layout", { manual: true }],
  ])
    assert.equal(m.replaceWanted({ ...now, ...change }, laid), false, label);
  assert.equal(m.replaceWanted(now, null), false, "no full layout applied");
});

test("P4e-4: removing an empty position never leaves a stray colon (flow and block, architecture and process)", () => {
  const remove = (text, path) =>
    m.setEntriesKeys(text, [{ path, patch: { position: undefined } }]);
  const arch = (lines) => `diagram: "1"\nlayout: manual\nnodes:\n${lines}\n`;
  // [written, now, main's output where it differs]. Main (before P4c) gave the same text for
  // every form here except an empty value closing a flow map, where it also took the space
  // before `}`: `{ id: a, title: A}`. The space is kept now (the step or node reads as written),
  // and both parse to the same data.
  const cases = [
    ["  - { id: a, position : , title: A }", "  - { id: a, title: A }"],
    ["  - { id: a, position:, title: A }", "  - { id: a, title: A }"],
    ["  - { id: a, position: , title: A }", "  - { id: a, title: A }"],
    [
      "  - { id: a, title: A, position : }",
      "  - { id: a, title: A }",
      "  - { id: a, title: A}",
    ],
    [
      "  - { id: a, title: A, position: }",
      "  - { id: a, title: A }",
      "  - { id: a, title: A}",
    ],
    ["  - id: a\n    position :\n    title: A", "  - id: a\n    title: A"],
    ["  - id: a\n    position:\n    title: A", "  - id: a\n    title: A"],
    ["  - id: a\n    position: \n    title: A", "  - id: a\n    title: A"],
    ["  - id: a\n    title: A\n    position :", "  - id: a\n    title: A"],
    ["  - id: a\n    title: A\n    position: ", "  - id: a\n    title: A"],
    ["  - position :\n    id: a", "  - id: a"],
  ];
  for (const [written, now, main = now] of cases) {
    const out = remove(arch(written), "nodes[0]");
    assert.equal(out, arch(now), `architecture: ${JSON.stringify(written)}`);
    assert.deepEqual(parse(out), parse(arch(main)), "the data main gives");
    assert.doesNotThrow(() => parse(out));
  }
  // A process step, through Back to Auto (the caller that removes a step's position).
  const fix = "  - { id: fix, title: Fix the request, lane: req }";
  const auto = THREE.replace("layout: manual\n", "");
  for (const written of [
    "  - { id: fix, title: Fix the request, lane: req, position : }",
    "  - { id: fix, title: Fix the request, lane: req, position: }",
    "  - { id: fix, position : , title: Fix the request, lane: req }",
    "  - { id: fix, position:, title: Fix the request, lane: req }",
    "  - { id: fix, position: , title: Fix the request, lane: req }",
  ]) {
    const text = THREE.replace(fix, written);
    assert.notEqual(text, THREE);
    const out = m.autoEdit(text, { ast: check(text).ast });
    assert.equal(
      out,
      auto.replace(fix, "  - { id: fix, title: Fix the request, lane: req }"),
      `process flow: ${written}`,
    );
  }
  for (const written of ["    position :", "    position:", "    position: "]) {
    const text = THREE.replace(
      "    lane: rev\n",
      `    lane: rev\n${written}\n`,
    );
    const out = m.autoEdit(text, { ast: check(text).ast });
    assert.equal(out, auto, `process block: ${JSON.stringify(written)}`);
  }
});

test("P4e-6: a failed re-place retries from a fresh sizing, never from the entry that failed", async () => {
  const fam = m.swimlaneLayeredFamily;
  const options = { direction: "TB", collapse: [] };
  const text = placed(
    withLayout(SALES.replace("Discovery call", "Discovery call retry"), "TB"),
    "discovery",
    "x",
    60,
  );
  const scene = sceneOfText(text);
  const want = await m.layoutWithFamily(fam, scene, options, undefined);
  const entry = m.preparedProcessFor(scene, "TB");
  assert.ok(entry, "prepared by the full layout");
  // Fault injection: the prepared placement throws once.
  const place = entry.placement.place;
  let calls = 0;
  entry.placement.place = (...args) => {
    calls += 1;
    if (calls === 1) throw new Error("injected fault");
    return place(...args);
  };
  await assert.rejects(
    m.replaceOrLayoutWithFamily(fam, scene, options, undefined, false),
    /injected fault/,
    "the re-place fails",
  );
  const retried = await m.replaceOrLayoutWithFamily(
    fam,
    scene,
    options,
    undefined,
    true,
  );
  assert.equal(calls, 1, "the retry does not place from the failed entry");
  assert.notEqual(m.preparedProcessFor(scene, "TB"), entry, "prepared afresh");
  assert.deepEqual(retried.process, want.process, "the same layout");
  assert.deepEqual(
    retried.nodes.map((n) => [n.id, n.position, n.data.geometry?.drag]),
    want.nodes.map((n) => [n.id, n.position, n.data.geometry?.drag]),
  );
});

test("P4e-7: the scene being dragged stays prepared while other scenes are laid out", async () => {
  const fam = m.swimlaneLayeredFamily;
  const options = { direction: "TB", collapse: [] };
  const variant = (label) =>
    withLayout(
      SALES.replace("Discovery call", `Discovery call ${label}`),
      "TB",
    );
  // A replace hit refreshes recency: a drag after six other prepares still re-places.
  const dragged = variant("lru dragged");
  await fam.layout(sceneOfText(dragged), new Map(), options);
  for (let k = 0; k < 6; k++) {
    assert.ok(
      await m.replaceProcess(
        sceneOfText(placed(dragged, "discovery", "x", 20 + k)),
        "TB",
      ),
      `drag ${k}`,
    );
    await fam.layout(
      sceneOfText(variant(`lru other ${k}`)),
      new Map(),
      options,
    );
  }
  assert.ok(
    await m.replaceProcess(
      sceneOfText(placed(dragged, "discovery", "x", 99)),
      "TB",
    ),
    "still prepared: the drag re-places",
  );
  // Storing an entry under a key it had (new text widths) moves it last too.
  const resized = variant("lru resized");
  await fam.layout(sceneOfText(resized), new Map(), options);
  for (let k = 0; k < 5; k++)
    await fam.layout(sceneOfText(variant(`lru more ${k}`)), new Map(), options);
  const widths = new Map([["p4e-probe", { width: 1, height: 1 }]]);
  await fam.layout(sceneOfText(resized), widths, options);
  await fam.layout(sceneOfText(variant("lru last")), new Map(), options);
  assert.ok(
    m.preparedProcessFor(sceneOfText(resized), "TB"),
    "re-stored, so not the first evicted",
  );
});
