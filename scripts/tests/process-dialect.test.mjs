// DG-94 P1 — the process vocabulary: lanes, phases, steps and next edges, derived ids, the
// next-edge sugar, catalog supply, positioned diagnostics, the v2 schema branch, editor
// completions, the scene compiler and its contract, and the single pipeline switch (on since P4a).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import { runnerImport } from "vite";
import { parse } from "yaml";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import { NO_STAND_IN, STAND_IN } from "./fixtures/stand-in-kind.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));

// The icon a base catalog part draws under the active pack: the base entry, overlaid by the pack's
// own part file of the same vendor (a pack may give the base people its own icon set).
const PACK_PART_FILES = Object.entries(loadOrganizationPack().files)
  .filter(([key]) => key.startsWith("catalog.parts."))
  .map(([, file]) => file);
function partIcon(vendor, slug) {
  let icon = parse(
    readFileSync(join(root, `catalog/parts/${vendor}.yaml`), "utf8"),
  )?.[slug]?.icon;
  for (const file of PACK_PART_FILES)
    if (basename(file) === `${vendor}.yaml`)
      icon = parse(readFileSync(file, "utf8"))?.[slug]?.icon ?? icon;
  assert.ok(icon, `${vendor}/${slug} has an icon`);
  return icon;
}
const { module: m } = await runnerImport(
  join(root, "scripts/tests/fixtures/process-entry.ts"),
  { root, configFile: false, logLevel: "error" },
);
const catalog = m.bundledCatalog();
const check = (text, sources = { catalog }) =>
  m.checkText(text, m.ICON_NAMES, sources);
const proc = (body) => `diagram: "2"\nkind: process\n${body}`;
const label = (i) => `${i.code} @ ${i.range?.start.line}:${i.range?.start.col}`;
/** Issues as `code@line:col`; a kind-not-implemented (raised only with the switch off) is left out. */
const codes = (result) =>
  result.issues
    .filter((i) => i.code !== "kind-not-implemented")
    .map((i) => `${i.code}@${i.range?.start.line}:${i.range?.start.col}`);
const fixturesDir = join(root, "src/spec/dialect/__fixtures__");
const fixture = (name) => readFile(join(fixturesDir, name), "utf8");
const processFixtures = async (prefix = "") =>
  (await readdir(fixturesDir)).filter((n) =>
    new RegExp(`^${prefix}.*process.*\\.yaml$`).test(n),
  );
const T = m.processContract;

test("every process fixture reports exactly its expected, positioned issues", async () => {
  const names = await processFixtures();
  assert.equal(names.length, 8);
  for (const name of names) {
    const text = await fixture(name);
    const expected = [...text.matchAll(/^# expect: (.+)$/gm)]
      .map((x) => x[1].trim())
      .sort();
    const r = m.checkArchYaml(text, m.ICON_NAMES, { catalog });
    assert.deepEqual(r.issues.map(label).sort(), expected, name);
    for (const i of r.issues) assert.ok(i.range, `${name}: ${i.code} unplaced`);
    for (const [, at, want] of text.matchAll(
      /^# expect-suggestion: (\S+ @ \S+) = (.+)$/gm,
    ))
      assert.equal(
        r.issues.find((i) => label(i) === at)?.suggestion,
        want.trim(),
        `${name}: ${at}`,
      );
    // The process pipeline (switched on since P4a) produces no flow-spec issue for them.
    assert.deepEqual(
      check(text).issues.filter((i) => i.stage === "flow-spec"),
      [],
      name,
    );
  }
});

test("the vocabulary exists only under diagram 2 + kind process", (t) => {
  // DG-96: a kind without its own vocabulary, derived (fixtures/stand-in-kind.mjs), stands in
  // beside a v1 file.
  if (!STAND_IN) t.diagnostic(NO_STAND_IN);
  const heads = [
    'diagram: "1"\n',
    ...(STAND_IN ? [`diagram: "2"\nkind: ${STAND_IN}\n`] : []),
  ];
  for (const head of heads) {
    const r = check(
      `${head}lanes: [{ id: a }]\nphases: [{ id: p }]\nsteps: [{ id: s }]\nnext: [s -> s]\n`,
    );
    assert.deepEqual(
      r.issues
        .filter((i) => i.code !== "kind-not-implemented")
        .map((i) => [i.code, i.path]),
      [
        ["unknown-prop", "lanes"],
        ["unknown-prop", "phases"],
        ["unknown-prop", "steps"],
        ["unknown-prop", "next"],
      ],
      head,
    );
    assert.equal(Object.hasOwn(r.ast, "process"), false, head);
    assert.equal(r.ast.direction, "LR", head);
  }
  const r = check(proc("steps: [{ id: s }]\n"));
  assert.deepEqual(codes(r), []);
  assert.equal(r.ast.process.steps[0].type, "task");
  assert.equal(r.ast.direction, "TB");
  // Shared root keys stay valid.
  const shared = check(
    proc(
      "title: T\ndescription: D\ndocumentation: Doc\ntheme: acme\nlegend: none\nlayout: manual\nstyles: {}\ncomponent: { description: A process }\nsteps: [{ id: s }]\nnotes: [{ at: s, text: N }]\nstory: { steps: [{ title: One, targets: [s] }] }\n",
    ),
  );
  assert.deepEqual(codes(shared), []);
  assert.equal(shared.ast.layout, "manual");
});

test("derived ids: from ref, title or type; de-duplicated; never an authored id, edge ids included", () => {
  const r = check(
    proc(
      'lanes:\n  - ref: catalog/generic/data-engineer\n  - title: Sales team\n  - {}\nphases:\n  - title: Close\n  - {}\nsteps:\n  - type: start\n  - title: Review\n  - title: Review\n  - { id: review-2, title: Authored }\n  - "title": "9 lives"\n  - type: gateway\n  - type: gateway\n  - title: "→"\n  - { title: Ship, ref: catalog/generic/administrator }\nnext:\n  - { id: close-2, from: start, to: review }\n  - start -> review\n  - start -> review\n',
    ),
  );
  // Lanes and phases are declared but these steps name none: only the missing-prop errors.
  assert.deepEqual(
    codes(r).filter((c) => !c.startsWith("missing-prop")),
    [],
  );
  const p = r.ast.process;
  assert.deepEqual(
    [...p.lanes, ...p.phases, ...p.steps].map((e) => e.id),
    [
      "data-engineer",
      "sales-team",
      "lane",
      "close",
      "phase",
      "start",
      "review",
      "review-3",
      "review-2",
      "task-9-lives",
      "gateway",
      "gateway-2",
      "task",
      "administrator",
    ],
  );
  assert.deepEqual(
    p.next.map((e) => e.id),
    ["close-2", "start->review", "start->review#2"],
  );
  // Deterministic for a given text.
  const again = check(
    proc(
      "phases:\n  - title: Close\n  - title: Close\nnext:\n  - { id: close-2, from: a, to: b }\n",
    ),
  );
  assert.deepEqual(
    again.ast.process.phases.map((x) => x.id),
    ["close", "close-3"],
  );
});

test("next sugar: string, shorthand label or mapping, and the map form; positioned ends", () => {
  const r = check(
    proc(
      "steps: [{ id: a, type: decision }, { id: b }, { id: c }]\nnext:\n  - a -> b\n  - a -> c: Yes\n  - b -> c: 42\n  - a ->b:\n      label: No\n      condition: x > 1\n      default: true\n      step: 2\n  - c -> a:\n  - { id: back, from: c, to: b, label: Again }\n",
    ),
  );
  assert.deepEqual(codes(r), []);
  assert.deepEqual(
    r.ast.process.next.map((e) => [e.form, e.id, e.from, e.to, e.label]),
    [
      ["string", "a->b", "a", "b", undefined],
      ["shorthand", "a->c", "a", "c", "Yes"],
      ["shorthand", "b->c", "b", "c", "42"],
      ["shorthand", "a->b#2", "a", "b", "No"],
      ["shorthand", "c->a", "c", "a", undefined],
      ["object", "back", "c", "b", "Again"],
    ],
  );
  const mapped = r.ast.process.next[3];
  assert.equal(mapped.condition, "x > 1");
  assert.equal(mapped.default, true);
  assert.equal(mapped.step, 2);
  const bad = check(
    proc(
      "steps: [{ id: a }, { id: b }]\nnext:\n  - a => b\n  - a -> b: { from: a }\n  - a -> b: [x]\n  - a -> bb\n",
    ),
  );
  assert.deepEqual(codes(bad), [
    "bad-next@5:5",
    "bad-next@6:5",
    "bad-next@7:5",
    "unknown-endpoint@8:10",
  ]);
  assert.equal(bad.issues.at(-1).suggestion, "b");
});

test("catalog supply: a persona lane and a step take the title and icon they do not write", () => {
  const r = check(
    proc(
      'lanes:\n  - ref: catalog/generic/data-engineer\n  - { id: s, ref: catalog/generic/business-user, title: Sales, icon: lucide/users }\n  - { id: n, ref: catalog/generic/administrator, title: }\n  - { id: e, ref: catalog/generic/administrator, title: "" }\nsteps:\n  - { id: x, ref: catalog/generic/users, lane: s }\n  - { id: y, type: subprocess, ref: ws/starters/process/approval, lane: s }\n',
    ),
  );
  assert.deepEqual(codes(r), []);
  const [lane, sales, nulled, empty] = r.ast.process.lanes;
  assert.deepEqual(
    [lane.id, lane.title, lane.icon, lane.catalogEntry],
    [
      "data-engineer",
      "Data engineer",
      partIcon("generic", "data-engineer"),
      "generic/people/data-engineer",
    ],
  );
  assert.deepEqual([sales.title, sales.icon], ["Sales", "lucide/users"]);
  assert.equal(
    nulled.title,
    "Administrator",
    "title: with no value is unwritten",
  );
  assert.equal(empty.title, "", "an explicit empty title wins");
  const [x, y] = r.ast.process.steps;
  assert.deepEqual([x.title, x.icon], ["Users", partIcon("generic", "users")]);
  assert.equal(y.title, undefined, "a ws/ ref supplies nothing yet");
  assert.equal(y.ref, "ws/starters/process/approval");
  assert.deepEqual(m.catalogRefsOf(r.ast), [
    "generic/data-engineer",
    "generic/business-user",
    "generic/administrator",
    "generic/users",
  ]);
  // DG-94 P4d: a subprocess's ws/ ref joins the resolver's file list.
  assert.deepEqual(m.diagramRefsOf(r.ast), ["starters/process/approval.yaml"]);
  const missing = check(
    proc("lanes: [{ ref: catalog/generic/data-enginer }]\n"),
  );
  assert.deepEqual(codes(missing), ["ref-missing@3:16"]);
  assert.equal(
    missing.issues.at(-1).suggestion,
    "catalog/generic/data-engineer",
  );
});

test("type-specific keys: gateway, expand and at belong to one step type each", () => {
  const r = check(
    proc(
      "steps:\n  - { id: g, type: gateway }\n  - { id: p, type: gateway, gateway: parallel }\n  - { id: s, type: subprocess, ref: ws/a/b, expand: true }\n  - { id: d, type: subprocess, ref: ws/a/b }\n  - { id: n, type: annotation, at: [g, g, p] }\n",
    ),
  );
  assert.deepEqual(codes(r), []);
  const [g, p, s, d, n] = r.ast.process.steps;
  assert.equal(g.gateway, "exclusive");
  assert.equal(p.gateway, "parallel");
  assert.equal(s.expand, true);
  assert.equal(d.expand, undefined);
  // `at` keeps the authored list and paths; a repeated target is linked once.
  assert.deepEqual(n.at, [
    { id: "g", path: "steps[4].at[0]" },
    { id: "g", path: "steps[4].at[1]" },
    { id: "p", path: "steps[4].at[2]" },
  ]);
  assert.deepEqual(
    m
      .compileProcess(r.ast)
      .spec.edges.map((e) => [e.id, e.data.order, e.target]),
    [
      ["assoc:n->g", 0, "g"],
      ["assoc:n->p", 1, "p"],
    ],
  );
  const bad = check(
    proc(
      "steps:\n  - { id: t, gateway: parallel, expand: false, at: x }\n  - { id: c, type: subprocess, ref: catalog/generic/users, expand: true }\n",
    ),
  );
  assert.deepEqual(codes(bad), [
    "bad-step@4:14",
    "bad-step@4:33",
    "bad-step@4:48",
    "bad-step@5:60",
  ]);
  assert.equal(bad.ast.process.steps[0].gateway, undefined, "never kept");
  assert.equal(bad.ast.process.steps[1].expand, undefined, "never kept");
});

test("lanes and phases: every drawn step sits in one when they are declared", () => {
  const r = check(
    proc(
      "lanes: [{ id: a }, { id: b }]\nphases: [{ id: p1 }, { id: p2 }]\nsteps:\n  - { id: x, lane: b, phase: p2 }\n  - { id: y, lane: nope, phase: p1 }\n  - { id: z }\n  - { id: note, type: annotation, at: x }\n  - { id: free, type: annotation }\n",
    ),
  );
  assert.deepEqual(codes(r), [
    "unknown-lane@7:20",
    "missing-prop@8:5",
    "missing-prop@8:5",
    "missing-prop@10:5",
    "missing-prop@10:5",
  ]);
  const scene = m.compileProcess(r.ast);
  const step = (id) => scene.spec.nodes.find((n) => n.id === id).data;
  assert.deepEqual([step("x").lane, step("x").phase], ["b", "p2"]);
  assert.deepEqual(
    [step("y").lane, step("y").phase],
    ["a", "p1"],
    "unknown lane: the first",
  );
  assert.deepEqual(
    [step("z").lane, step("z").phase],
    ["a", "p1"],
    "missing: the first",
  );
  assert.deepEqual(
    [step("note").lane, step("note").phase],
    ["b", "p2"],
    "follows its target",
  );
  assert.deepEqual([step("free").lane, step("free").phase], ["a", "p1"]);
  const none = m.compileProcess(check(proc("steps: [{ id: x }]\n")).ast);
  assert.equal("lane" in none.spec.nodes[0].data, false);
  assert.equal("phase" in none.spec.nodes[0].data, false);
});

test("the scene of every valid fixture follows the contract", async () => {
  for (const name of await processFixtures("valid-")) {
    const r = check(await fixture(name));
    const { spec, view, origin } = m.compileProcess(r.ast);
    assert.deepEqual(m.validateFlowSpec(spec, m.PROCESS_DEFINITIONS), [], name);
    assert.equal(spec.kind, "process", name);
    assert.equal(spec.flow, "1", name);
    assert.deepEqual(
      spec.layout,
      { engine: "elk", direction: view.direction },
      name,
    );
    const types = new Set(Object.values(T.PROCESS_TYPE_KEYS));
    const ids = new Set();
    for (const n of spec.nodes) {
      assert.ok(types.has(n.type), `${name}: ${n.type}`);
      assert.equal(n.parent, undefined, `${name}: no containment`);
      assert.equal(n.position, undefined, `${name}: no positions`);
      assert.ok(!ids.has(n.id), `${name}: ${n.id} twice`);
      ids.add(n.id);
    }
    for (const e of spec.edges) {
      assert.ok(!ids.has(e.id), `${name}: edge ${e.id} clashes`);
      ids.add(e.id);
      assert.deepEqual([e.sourcePort, e.targetPort], ["out", "in"]);
    }
    const nodesOf = (type) => spec.nodes.filter((n) => n.type === type);
    const lanes = nodesOf(T.PROC_LANE_TYPE);
    const phases = nodesOf(T.PROC_PHASE_TYPE);
    const steps = nodesOf(T.PROC_STEP_TYPE);
    // Lanes, then phases, then steps, each in authored order.
    assert.deepEqual(
      spec.nodes.map((n) => n.type),
      [...lanes, ...phases, ...steps].map((n) => n.type),
      name,
    );
    assert.deepEqual(
      view.lanes,
      lanes.map((n) => n.id),
      name,
    );
    assert.deepEqual(
      view.phases,
      phases.map((n) => n.id),
      name,
    );
    assert.deepEqual(
      lanes.map((n) => n.data.order),
      lanes.map((_, i) => i),
    );
    assert.deepEqual(
      phases.map((n) => n.data.order),
      phases.map((_, i) => i),
    );
    assert.deepEqual(
      steps.map((n) => n.data.order),
      [...steps.map((n) => n.data.order)].sort((a, b) => a - b),
    );
    for (const s of steps) {
      assert.ok(m.STEP_TYPES.includes(s.data.stepType), name);
      if (lanes.length)
        assert.ok(view.lanes.includes(s.data.lane), `${name}: ${s.id} lane`);
      else assert.equal(s.data.lane, undefined);
      if (phases.length)
        assert.ok(view.phases.includes(s.data.phase), `${name}: ${s.id} phase`);
      if (s.data.gateway !== undefined)
        assert.equal(s.data.stepType, "gateway");
      if (s.data.expand !== undefined)
        assert.equal(s.data.stepType, "subprocess");
      if (!["start", "end", "gateway"].includes(s.data.stepType))
        assert.equal(typeof s.data.title, "string", `${name}: ${s.id} title`);
    }
    const stepIds = new Map(steps.map((s) => [s.id, s.data.stepType]));
    for (const e of spec.edges) {
      if (e.type === T.PROC_NEXT_TYPE) {
        assert.ok(stepIds.has(e.source) && stepIds.has(e.target), e.id);
        assert.notEqual(stepIds.get(e.source), "annotation");
        assert.notEqual(stepIds.get(e.target), "annotation");
      } else {
        assert.equal(e.type, T.PROC_ASSOCIATION_TYPE);
        assert.equal(stepIds.get(e.source), "annotation");
        assert.ok(e.id.startsWith(T.PROC_ASSOCIATION_PREFIX));
      }
    }
    // Every scene entry points back to its dialect entry.
    for (const i of spec.nodes.keys()) assert.ok(origin[`nodes[${i}]`], name);
    for (const i of spec.edges.keys()) assert.ok(origin[`edges[${i}]`], name);
    // React Flow projection works with the process definitions.
    const rf = m.toReactFlow(spec, m.PROCESS_DEFINITIONS);
    assert.equal(rf.nodes.length, spec.nodes.length);
    assert.equal(rf.edges.length, spec.edges.length);
  }
});

test("the full fixture's scene: lanes from personas, phases, every step type, branches, merges", async () => {
  const r = check(await fixture("valid-process-full.yaml"));
  const { spec, view } = m.compileProcess(r.ast);
  assert.deepEqual(view, {
    layout: "auto",
    direction: "TB",
    lanes: ["sales", "administrator", "delivery"],
    phases: ["qualify", "close", "deliver"],
  });
  const node = (id) => spec.nodes.find((n) => n.id === id);
  assert.deepEqual(node("administrator").data, {
    title: "Administrator",
    icon: partIcon("generic", "administrator"),
    ref: "catalog/generic/administrator",
    catalogEntry: "generic/people/administrator",
    order: 1,
  });
  assert.deepEqual(
    [
      ...new Set(
        spec.nodes
          .filter((n) => n.type === T.PROC_STEP_TYPE)
          .map((n) => n.data.stepType),
      ),
    ].sort(),
    [...m.STEP_TYPES].sort(),
  );
  assert.deepEqual(node("split").data.gateway, "parallel");
  assert.deepEqual(node("merge").data.gateway, "exclusive");
  assert.equal(node("merge").data.title, undefined);
  assert.deepEqual(
    [node("review").data.ref, node("review").data.expand],
    ["ws/starters/process/approval", undefined],
  );
  assert.deepEqual(
    [node("onboard").data.ref, node("onboard").data.expand],
    ["ws/starters/process/swimlanes", true],
  );
  const edge = (id) => spec.edges.find((e) => e.id === id);
  assert.deepEqual(edge("no-fit").data, {
    label: "No",
    condition: "budget below 10k",
    default: true,
    order: 3,
  });
  assert.deepEqual(edge("fit->proposal").data, { label: "Yes", order: 2 });
  assert.deepEqual(edge("merge->review").data, { step: 1, order: 6 });
  // A merge: two edges into one gateway.
  assert.equal(spec.edges.filter((e) => e.target === "merge").length, 2);
  assert.equal(spec.edges.filter((e) => e.target === "join").length, 2);
  assert.deepEqual(
    spec.edges
      .filter((e) => e.type === T.PROC_ASSOCIATION_TYPE)
      .map((e) => [e.id, e.target]),
    [["assoc:legal-answers-within-two-days->review", "review"]],
  );
});

test("reported entries are left out of the scene, once", () => {
  const r = check(
    proc(
      "lanes: [{ id: t }]\nsteps:\n  - { id: a, lane: t }\n  - { id: a, lane: t }\n  - { id: n, type: annotation, at: [a, ghost] }\n  - { id: b, lane: t }\nnext:\n  - a -> b: { default: true }\n  - a -> b: { default: true }\n  - a -> n\n  - a -> ghost\n  - { id: b, from: a, to: b }\n",
    ),
  );
  const { spec } = m.compileProcess(r.ast);
  assert.deepEqual(
    spec.nodes.map((n) => n.id),
    ["t", "a", "n", "b"],
  );
  assert.deepEqual(
    spec.edges.map((e) => [e.id, e.data.default ?? false]),
    [
      ["a->b", true],
      ["a->b#2", false],
      ["assoc:n->a", false],
    ],
  );
});

test("the pipeline switch is on (P4a): a process file compiles to its own scene; taken out, it falls back", async () => {
  const text = await fixture("valid-process-full.yaml");
  // DG-94 P4a: IMPLEMENTED_KINDS includes "process".
  assert.ok(m.IMPLEMENTED_KINDS.includes("process"));
  const on = check(text);
  assert.equal(m.compilesAsProcess(on.ast), true);
  assert.equal(on.view, null);
  assert.deepEqual(on.process.lanes, ["sales", "administrator", "delivery"]);
  assert.deepEqual(on.issues, [], "no kind-not-implemented any more");
  assert.equal(on.ok, true);
  assert.deepEqual(on.spec, m.compileProcess(on.ast).spec);
  // An architecture file never takes the process path.
  const arch = check('diagram: "1"\nnodes: [{id: a}]\n');
  assert.equal(m.compilesAsProcess(arch.ast), false);
  // Taking the kind out of the table is still the whole switch back.
  const at = m.IMPLEMENTED_KINDS.indexOf("process");
  m.IMPLEMENTED_KINDS.splice(at, 1);
  try {
    const off = check(text);
    assert.equal(m.compilesAsProcess(off.ast), false);
    assert.equal(off.process, undefined);
    assert.notEqual(off.view, null, "compiled through compileArch");
    assert.deepEqual(off.spec.nodes, [], "no zones or nodes to draw");
    assert.ok(off.issues.some((i) => i.code === "kind-not-implemented"));
  } finally {
    m.IMPLEMENTED_KINDS.splice(at, 0, "process");
  }
  assert.equal(m.compilesAsProcess(check(text).ast), true);
});

// The byte-identical kind baseline was recorded from the default pack's content: that check
// lives in the default pack's checks (checks/process-dialect.test.mjs).

test("the v2 schema's process branch accepts the valid fixtures and rejects the wrong keys", async () => {
  const ajv = new Ajv2020({ strict: true, allErrors: true });
  const schema = JSON.parse(
    await readFile(join(root, "schema/arch-diagram.v2.schema.json"), "utf8"),
  );
  const v2 = ajv.compile(schema);
  for (const name of await processFixtures("valid-"))
    assert.ok(
      v2(parse(await fixture(name))),
      `${name}: ${JSON.stringify(v2.errors)}`,
    );
  assert.equal(
    v2(parse(await fixture("invalid-process-arch-keys.yaml"))),
    false,
  );
  const branch = schema.oneOf.find(
    (b) => b.properties.kind?.const === "process",
  );
  assert.deepEqual(
    Object.keys(branch.properties)
      .filter((k) =>
        ["lanes", "phases", "steps", "next", "direction"].includes(k),
      )
      .sort(),
    ["direction", "lanes", "next", "phases", "steps"],
  );
  for (const key of m.NOT_FOR_KIND.process)
    assert.equal(key in branch.properties, false, key);
  assert.equal(schema.$defs.rootProcessDirection.default, "TB");
  const ok = (doc) => v2({ diagram: "2", kind: "process", ...doc });
  assert.ok(ok({ steps: [{ type: "gateway", gateway: "parallel" }] }));
  assert.ok(
    ok({ steps: [{ type: "subprocess", ref: "ws/a/b", expand: true }] }),
  );
  assert.ok(ok({ steps: [{ type: "annotation", at: ["a", "b"] }] }));
  assert.ok(
    ok({
      next: [
        "a -> b",
        { "a -> b": "Yes" },
        { "a -> b": { default: true } },
        { from: "a", to: "b", condition: "x" },
      ],
    }),
  );
  assert.equal(
    ok({ steps: [{ gateway: "parallel" }] }),
    false,
    "gateway on a task",
  );
  assert.equal(
    ok({ steps: [{ type: "task", at: "a" }] }),
    false,
    "at on a task",
  );
  assert.equal(
    ok({ steps: [{ type: "subprocess", expand: true }] }),
    false,
    "expand without a ref",
  );
  assert.equal(
    ok({
      steps: [
        { type: "subprocess", ref: "catalog/generic/users", expand: true },
      ],
    }),
    false,
  );
  assert.equal(
    ok({ steps: [{ ref: "ws/a/b" }] }),
    false,
    "a ws/ ref on a task",
  );
  assert.equal(
    ok({ lanes: [{ ref: "ws/a/b" }] }),
    false,
    "a ws/ ref on a lane",
  );
  assert.equal(ok({ steps: [{ type: "decison" }] }), false);
  assert.equal(ok({ next: ["a ->> b"] }), false);
});

test("editor completions: process keys only in process files, step keys by step type", () => {
  const keys = (path, text) =>
    m.schemasAt(path, text).flatMap((s) => Object.keys(s.properties ?? {}));
  const root = keys([], 'diagram: "2"\nkind: process\n');
  for (const key of [
    "lanes",
    "phases",
    "steps",
    "next",
    "direction",
    "title",
    "story",
    "notes",
  ])
    assert.ok(root.includes(key), key);
  for (const key of m.NOT_FOR_KIND.process) assert.ok(!root.includes(key), key);
  for (const text of [
    'diagram: "2"\n',
    'diagram: "2"\nkind: sequence\n',
    'diagram: "1"\n',
  ])
    for (const key of ["lanes", "phases", "steps", "next"])
      assert.ok(!keys([], text).includes(key), `${text} ${key}`);
  const at = (step) =>
    keys(["steps", 0], `diagram: "2"\nkind: process\nsteps:\n  - ${step}\n`);
  const own = ["gateway", "expand", "at"];
  assert.deepEqual(
    own.filter((k) => at("{ type: gateway }").includes(k)),
    ["gateway"],
  );
  assert.deepEqual(
    own.filter((k) => at("{ type: subprocess }").includes(k)),
    ["expand"],
  );
  assert.deepEqual(
    own.filter((k) => at("{ type: annotation }").includes(k)),
    ["at"],
  );
  assert.deepEqual(
    own.filter((k) => at("{ title: A task }").includes(k)),
    [],
  );
  assert.ok(at("{ title: A task }").includes("lane"));
  assert.deepEqual(
    m
      .schemasAt(
        ["steps", 0, "type"],
        'diagram: "2"\nkind: process\nsteps:\n  - { type: task }\n',
      )
      .flatMap((s) => s.enum ?? []),
    [...m.STEP_TYPES],
  );
  assert.ok(
    keys(
      ["lanes", 0],
      'diagram: "2"\nkind: process\nlanes:\n  - {}\n',
    ).includes("ref"),
  );
  assert.ok(
    keys(["next", 0], 'diagram: "2"\nkind: process\nnext:\n  - {}\n').includes(
      "condition",
    ),
  );
  // `ref:` completion hides catalog entries the kind cannot place (DG-93 D4a): personas carry no
  // usableIn, so a process offers them; protocols are architecture and sequence only.
  assert.equal(m.editorKind('diagram: "2"\nkind: process\n'), "process");
  assert.equal(m.editorKind('diagram: "1"\nkind: process\n'), "architecture");
  const usable = [...catalog.values()].filter(
    (e) => !e.usableIn || e.usableIn.includes("process"),
  );
  assert.ok(usable.some((e) => e.name === "generic/people/data-engineer"));
  assert.ok(!usable.some((e) => e.kind === "protocol"));
});

// DG-115 (owner 2026-10-27): a lane takes ws/ refs, so its malformed ref is kept like a
// participant's or a subprocess's (the grammar issue is the one report; nothing loads it).
test("a malformed ws/ ref on a lane or a task is reported once; only the task drops it", () => {
  const r = check(
    proc(
      "lanes: [{ id: l, ref: ws/_trash/x }]\nsteps: [{ id: t, ref: ws/_trash/x, lane: l }]\n",
    ),
  );
  assert.deepEqual(
    r.issues
      .filter((i) => i.code !== "kind-not-implemented")
      .map((i) => [i.code, i.path]),
    [
      ["bad-ref", "lanes[0].ref"],
      ["bad-ref", "steps[0].ref"],
    ],
  );
  assert.equal(r.ast.process.lanes[0].ref, "ws/_trash/x");
  assert.deepEqual(m.diagramRefsOf(r.ast), [], "a malformed ref names no file");
  assert.equal(r.ast.process.steps[0].ref, undefined);
});

// ── P1 refine round 1 (code review): one test per finding ────────────────────────────

/** `code@line:col` of every issue but the expected kind-not-implemented, with its path. */
const placed = (result) =>
  result.issues
    .filter((i) => i.code !== "kind-not-implemented")
    .map((i) => [
      i.code,
      i.path,
      `${i.range?.start.line}:${i.range?.start.col}`,
    ]);

test("refine 1: annotation targets keep their authored index for issues, fixes and links", () => {
  const text = proc(
    "steps:\n  - { id: a }\n  - { id: bee }\n  - { id: n, type: annotation, at: [a, a, bea] }\n",
  );
  const r = check(text);
  assert.deepEqual(placed(r), [["unknown-endpoint", "steps[2].at[2]", "6:43"]]);
  assert.equal(r.issues.at(-1).suggestion, "bee");
  // The quick fix replaces exactly the element written: `bea`, at 6:43.
  assert.equal(text.split("\n")[5].slice(42, 45), "bea");
  const scene = m.compileProcess(r.ast);
  const index = scene.spec.edges.findIndex(
    (e) => e.type === T.PROC_ASSOCIATION_TYPE,
  );
  assert.equal(
    scene.spec.edges.length,
    1,
    "a target named twice is linked once",
  );
  assert.equal(scene.origin[`edges[${index}]`], "steps[2].at[0]");
});

test("refine 2: a band of the other kind is named even when no phase survives its duplicate id", () => {
  const r = check(
    proc(
      "lanes: [{ id: x }]\nphases: [{ id: x }]\nsteps: [{ id: s, lane: x, phase: x }]\n",
    ),
  );
  assert.deepEqual(
    r.issues
      .filter((i) => i.code !== "kind-not-implemented")
      .map((i) => [i.code, i.path, i.message]),
    [
      [
        "duplicate-id",
        "phases[0].id",
        'The id "x" is used twice; ids must be unique.',
      ],
      ["unknown-phase", "steps[0].phase", '"x" is a lane, not a phase.'],
    ],
  );
  // No phase is drawn, so the step has none (the contract: phase whenever a phase node exists).
  const scene = m.compileProcess(r.ast);
  assert.equal(
    scene.spec.nodes.find((n) => n.id === "s").data.phase,
    undefined,
  );
  assert.deepEqual(scene.view.phases, []);
  // A file that writes no phases still says so.
  assert.match(
    check(proc("steps: [{ id: s, phase: p }]\n")).issues.at(-1).message,
    /declares no phases/,
  );
});

test("refine 3: an unknown step type is reported once, never again through its type's keys", () => {
  for (const step of [
    "{ id: s, type: gatway, gateway: parallel }",
    "{ id: s, type: subproces, ref: ws/x/y }",
    "{ id: s, type: anotation, at: a }",
    "{ id: s, type: subproces, ref: ws/x/y, expand: true }",
  ]) {
    const r = check(proc(`steps:\n  - { id: a }\n  - ${step}\n`));
    assert.deepEqual(
      placed(r).map(([code, path]) => [code, path]),
      [["not-in-enum", "steps[1].type"]],
      step,
    );
    const s = r.ast.process.steps[1];
    assert.equal(s.type, "task", step);
    for (const key of ["gateway", "expand", "at", "ref"])
      assert.equal(s[key], undefined, `${step}: ${key} not kept`);
  }
});

test("refine 4: a rootless ref on a catalog-only holder suggests catalog/… or nothing, never ws/…; a lane takes ws/ (DG-115)", () => {
  const issueAt = (r, path) => r.issues.find((i) => i.path === path);
  const r = check(
    proc(
      "lanes:\n  - { id: l, ref: components/foo }\n  - { id: v, ref: generic/users }\nsteps:\n  - { id: t, ref: components/foo, lane: l }\n  - { id: u, type: subprocess, ref: components/foo, lane: l }\n",
    ),
  );
  // DG-115: a lane takes ws/ refs, so badRef's own fix stands there, as on a subprocess.
  const lane = issueAt(r, "lanes[0].ref");
  assert.equal(lane.code, "bad-ref");
  assert.equal(lane.suggestion, "ws/components/foo");
  const vendor = issueAt(r, "lanes[1].ref");
  assert.equal(vendor.suggestion, "catalog/generic/users");
  const task = issueAt(r, "steps[0].ref");
  assert.equal(task.suggestion, undefined);
  assert.match(task.message, /only a subprocess opens a ws\/… diagram/);
  // A subprocess takes ws/ refs, so badRef's own fix stands there.
  assert.equal(issueAt(r, "steps[1].ref").suggestion, "ws/components/foo");
});

test("refine 5: an association id never equals another scene id, even an authored bad one", () => {
  const text = proc(
    "steps:\n  - { id: a }\n  - { id: n, type: annotation, at: a }\nnext:\n  - { id: 'assoc:n->a', from: a, to: a }\n",
  );
  const r = check(text);
  assert.deepEqual(
    placed(r).map(([code, path]) => [code, path]),
    [["bad-id", "next[0].id"]],
  );
  const { spec } = m.compileProcess(r.ast);
  assert.deepEqual(
    spec.edges.map((e) => [e.type, e.id]),
    [
      [T.PROC_NEXT_TYPE, "assoc:n->a"],
      [T.PROC_ASSOCIATION_TYPE, "assoc:n->a#2"],
    ],
  );
  assert.deepEqual(m.validateFlowSpec(spec, m.PROCESS_DEFINITIONS), []);
  const ids = [...spec.nodes, ...spec.edges].map((x) => x.id);
  assert.equal(new Set(ids).size, ids.length);
});

test("refine 7: an annotation naming an annotation is marked on the value, in either form", () => {
  const text = proc(
    "steps:\n  - { id: a }\n  - { id: g, type: annotation, at: a }\n  - { id: h, type: annotation, at: g }\n  - { id: k, type: annotation, at: [a, g] }\n",
  );
  const r = check(text);
  const lines = text.split("\n");
  const marks = r.issues
    .filter((i) => i.code === "bad-annotation")
    .map((i) =>
      lines[i.range.start.line - 1].slice(
        i.range.start.col - 1,
        i.range.end.col - 1,
      ),
    );
  assert.deepEqual(marks, ["g", "g"]);
});

test("refine 10: every scene edge carries its order, associations included", async () => {
  const { spec } = m.compileProcess(
    check(await fixture("valid-process-full.yaml")).ast,
  );
  for (const type of [T.PROC_NEXT_TYPE, T.PROC_ASSOCIATION_TYPE]) {
    const orders = spec.edges
      .filter((e) => e.type === type)
      .map((e) => e.data.order);
    assert.deepEqual(
      orders,
      orders.map((_, i) => i),
      type,
    );
  }
  assert.equal(
    m.PROCESS_DEFINITIONS.get(T.PROC_ASSOCIATION_TYPE).fields.order.required,
    true,
  );
});

// ── P1 refine round 2 ─────────────────────────────────────────────────────────────────

test("refine2 1: a step of unknown type gets no ws/ quick fix for a rootless ref", () => {
  const r = check(
    proc("steps:\n  - { id: s, type: tsk, ref: components/foo }\n"),
  );
  const [type, ref] = r.issues.filter((i) => i.code !== "kind-not-implemented");
  assert.deepEqual([type.code, type.suggestion], ["not-in-enum", "task"]);
  assert.equal(ref.code, "bad-ref");
  assert.equal(ref.suggestion, undefined);
  assert.match(ref.message, /only a subprocess opens a ws\/… diagram/);
  // Applying the type fix leaves no new error behind a ref fix.
  const fixed = check(
    proc("steps:\n  - { id: s, type: task, ref: components/foo }\n"),
  );
  assert.deepEqual(
    fixed.issues
      .filter((i) => i.code !== "kind-not-implemented")
      .map((i) => [i.code, i.suggestion]),
    [["bad-ref", undefined]],
  );
});

test("refine2 8: the schema judges type-owned step keys only on a known type, like normalize", async () => {
  const ajv = new Ajv2020({ strict: true, allErrors: true });
  ajv.addSchema(
    JSON.parse(
      await readFile(join(root, "schema/arch-diagram.v2.schema.json"), "utf8"),
    ),
    "v2",
  );
  const step = ajv.compile({ $ref: "v2#/$defs/procStep" });
  // Where the errors are (Ajv adds a companion `if` entry at the root for each failed `then`).
  const errorsAt = (doc) =>
    step(doc)
      ? []
      : [
          ...new Set(
            step.errors
              .filter((e) => e.keyword !== "if")
              .map((e) => e.instancePath),
          ),
        ];
  // An unknown type is one error, on `type`: its owned keys and a ws/ ref are not judged.
  for (const doc of [
    { type: "gatway", gateway: "parallel" },
    { type: "subproces", ref: "ws/a/b", expand: true },
    { type: "anotation", at: "a" },
  ])
    assert.deepEqual(errorsAt(doc), ["/type"], JSON.stringify(doc));
  // A known other type (or none: a task) is refused on the key.
  assert.deepEqual(errorsAt({ gateway: "parallel" }), ["/gateway"]);
  assert.deepEqual(errorsAt({ type: "task", at: "a" }), ["/at"]);
  assert.deepEqual(errorsAt({ type: "task", ref: "ws/a/b" }), ["/ref"]);
  assert.deepEqual(errorsAt({ type: "subprocess", expand: true }), [""]);
  // The owner's own keys pass.
  for (const doc of [
    { type: "gateway", gateway: "parallel" },
    { type: "subprocess", ref: "ws/a/b", expand: true },
    { type: "annotation", at: ["a"] },
    { ref: "catalog/generic/users" },
  ])
    assert.deepEqual(errorsAt(doc), [], JSON.stringify(doc));
});

test("refine2 9: every order is the dense position among that type's scene entries", () => {
  const r = check(
    proc(
      "steps: [{ id: a }, { id: a }, { id: b }, { id: n, type: annotation, at: [a, ghost, b] }]\nnext:\n  - a -> ghost\n  - { id: a, from: a, to: b }\n  - a -> b\n  - b -> a\n",
    ),
  );
  const { spec } = m.compileProcess(r.ast);
  const orders = (pick) =>
    [...spec.nodes, ...spec.edges]
      .filter((x) => x.type === pick)
      .map((x) => [x.id, x.data.order]);
  assert.deepEqual(orders(T.PROC_STEP_TYPE), [
    ["a", 0],
    ["b", 1],
    ["n", 2],
  ]);
  assert.deepEqual(orders(T.PROC_NEXT_TYPE), [
    ["a->b", 0],
    ["b->a", 1],
  ]);
  assert.deepEqual(orders(T.PROC_ASSOCIATION_TYPE), [
    ["assoc:n->a", 0],
    ["assoc:n->b", 1],
  ]);
});
