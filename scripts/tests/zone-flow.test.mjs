// DG-122 A — the zone key `flow: along | across` (the flow axis relative to the parent's
// effective direction), the one effective-direction rule every layout pass reads
// (src/layout/zone-direction.ts), and the text upgrader `flowFromDirectionText` that rewrites a
// legacy nested `direction` into the `flow` that draws the same under the file's own root
// direction. Covers diagnostics, compiled data, the mapping table, the published viewer's key
// list, and a round trip over every fixture and corpus file with a nested zone `direction`:
// same issues, same geometry as written, every converted zone turning with the root.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  packFixturesPath,
  testFixtureEntries,
} from "./helpers/dialect-fixtures.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { stubSize } from "../layout-baseline.mjs";
import {
  canonical,
  corpusDir,
  frozenCatalog,
  inputs as kindInputs,
} from "../kind-baseline.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}src/${path}`);
const api = await load("server-surface.ts");
const { checkDiagram, flowFromDirectionText } = api;
const { layoutDiagram } = await load("layout/layout-from-spec.ts");
const { zoneDirections } = await load("layout/layout-plan.ts");
const { toReactFlow } = await load("spec/flow-spec/index.ts");
const { ARCH_DEFINITIONS } = await load("spec/compile/arch-definitions.ts");
const { effectiveZoneDirection, flowForDirection } = await load(
  "layout/zone-direction.ts",
);
const graphOf = (spec, direction) =>
  toReactFlow(
    { ...spec, layout: { ...spec.layout, direction } },
    ARCH_DEFINITIONS,
  );

const sizeNodes = (nodes) =>
  nodes.map((node) => {
    const { width, height } = stubSize(node);
    return { ...node, width, height, measured: { width, height } };
  });

const issuesOf = (text) =>
  checkDiagram(text).issues.map((i) => ({
    code: i.code,
    path: i.path,
    severity: i.severity,
    message: i.message,
  }));

// ── Diagnostics and compiled data ──────────────────────────────────────────────────────

const one = (zoneKeys, root = "LR") => `diagram: "1"
title: Flow
direction: ${root}
zones:
  - id: outer
    title: Outer
    owner: customer
${zoneKeys}    children:
      - { id: a, title: A }
      - { id: b, title: B }
flows:
  - a -> b
`;

test("flow along and across are valid; anything else is not-in-enum", () => {
  assert.deepEqual(issuesOf(one("    flow: across\n")), []);
  assert.deepEqual(issuesOf(one("    flow: along\n")), []);
  const [bad] = issuesOf(one("    flow: sideways\n"));
  assert.equal(bad.code, "not-in-enum");
  assert.equal(bad.path, "zones[0].flow");
});

test("a zone with both flow and direction follows flow and warns on direction", () => {
  const text = one("    flow: across\n    direction: LR\n");
  assert.deepEqual(issuesOf(text), [
    {
      code: "direction-with-flow",
      path: "zones[0].direction",
      severity: "warning",
      message:
        '"outer" writes both "flow: across" and "direction: LR"; flow wins, so remove "direction".',
    },
  ]);
  const zone = checkDiagram(text).spec.nodes.find((n) => n.id === "outer");
  assert.equal(zone.data.flow, "across");
  assert.equal(zone.data.direction, undefined, "flow wins: direction dropped");
  const range = checkDiagram(text).issues[0].range;
  assert.ok(range, "the warning has a range");
});

test("flow is compiled onto the zone, and only when written", () => {
  const spec = checkDiagram(one("    flow: across\n")).spec;
  assert.equal(spec.nodes.find((n) => n.id === "outer").data.flow, "across");
  const plain = checkDiagram(one("")).spec;
  assert.equal("flow" in plain.nodes.find((n) => n.id === "outer").data, false);
});

test("a children entry with only flow is a zone", () => {
  const text = `diagram: "1"
title: Nested
zones:
  - id: outer
    owner: customer
    children:
      - id: inner
        flow: across
        children:
          - { id: a, title: A }
`;
  assert.deepEqual(issuesOf(text), []);
  const inner = checkDiagram(text).spec.nodes.find((n) => n.id === "inner");
  assert.equal(inner.type, "arch/zone");
});

test("zones (and so flow) belong to the architecture kind", () => {
  const text = `diagram: "2"
kind: process
title: Not here
zones:
  - { id: z, flow: across }
`;
  const issues = issuesOf(text);
  assert.ok(
    issues.some((i) => i.code === "not-for-kind" && i.path === "zones"),
    JSON.stringify(issues),
  );
});

test("the schemas, the Layout guide and the viewer carry flow", () => {
  for (const file of [
    "schema/arch-diagram.v1.schema.json",
    "schema/arch-diagram.v2.schema.json",
  ]) {
    const schema = readFileSync(join(root, file), "utf8");
    assert.match(schema, /"flow": \{[^}]*"enum": \["along", "across"\]/s, file);
  }
  const source = readFileSync(join(root, "src/viewer/manifest.ts"), "utf8");
  const zoneKeys = /const ZONE_KEYS =\s*"([^"]+)"/.exec(source)[1].split(" ");
  assert.ok(zoneKeys.includes("flow"));
});

// ── The mapping table ────────────────────────────────────────────────────────────────────

/** A chain root → z1 → z2 → z3; `keys[i]` is z(i+1)'s `{ flow }` / `{ direction }` / `{}`. */
const chain = (keys) =>
  new Map(
    keys.map((data, i) => [
      `z${i + 1}`,
      { parentId: i === 0 ? undefined : `z${i}`, data },
    ]),
  );
const cross = (d) => (d === "LR" ? "TB" : "LR");

test("mapping table: root direction × along/across × depth 2 and 3, legacy mixed in", () => {
  const rows = [
    // keys at depth 1..3                                   expected per depth, root LR
    [
      [{}, { flow: "across" }],
      ["LR", "TB"],
    ],
    [
      [{ flow: "along" }, { flow: "across" }],
      ["LR", "TB"],
    ],
    [
      [{ flow: "across" }, { flow: "across" }],
      ["TB", "LR"],
    ],
    [
      [{ flow: "across" }, { flow: "along" }, { flow: "across" }],
      ["TB", "TB", "LR"],
    ],
    [
      [{ flow: "across" }, {}, { flow: "across" }],
      ["TB", "TB", "LR"],
    ],
    // legacy absolute in the middle: what is below it is relative to IT, not to the root
    [
      [{ direction: "TB" }, { flow: "across" }],
      ["TB", "LR"],
    ],
    [
      [{ flow: "across" }, { direction: "TB" }, { flow: "along" }],
      ["TB", "TB", "TB"],
    ],
    [
      [{ direction: "LR" }, { direction: "TB" }, { flow: "across" }],
      ["LR", "TB", "LR"],
    ],
  ];
  for (const [keys, lr] of rows) {
    const byId = chain(keys);
    keys.forEach((_, i) => {
      const id = `z${i + 1}`;
      assert.equal(
        effectiveZoneDirection(byId, id, "LR"),
        lr[i],
        `LR ${JSON.stringify(keys)} ${id}`,
      );
      // Root TB: a zone turns with the root unless it, or a zone above it, is legacy.
      const legacyAbove = keys.slice(0, i + 1).some((k) => k.direction);
      const tb = effectiveZoneDirection(byId, id, "TB");
      if (legacyAbove) assert.equal(tb, lr[i], `TB keeps legacy ${id}`);
      else assert.equal(tb, cross(lr[i]), `TB turns ${id}`);
    });
  }
  assert.equal(effectiveZoneDirection(new Map(), undefined, "TB"), "TB");
  // The translation a legacy direction gets: the parent's axis is along.
  assert.equal(flowForDirection("LR", "LR"), "along");
  assert.equal(flowForDirection("TB", "LR"), "across");
  assert.equal(flowForDirection("TB", "TB"), "along");
  assert.equal(flowForDirection("LR", "TB"), "across");
});

test("the layout reads flow from the compiled zones (zoneDirections)", async () => {
  const text = `diagram: "1"
title: Depth
direction: LR
zones:
  - id: z1
    owner: customer
    flow: across
    children:
      - id: z2
        flow: across
        children:
          - id: z3
            direction: LR
            children:
              - id: z4
                flow: across
                children:
                  - { id: a, title: A }
`;
  const spec = checkDiagram(text).spec;
  for (const [rootDir, expected] of [
    ["LR", { z1: "TB", z2: "LR", z3: "LR", z4: "TB" }],
    ["TB", { z1: "LR", z2: "TB", z3: "LR", z4: "TB" }],
  ]) {
    const graph = toReactFlow(
      { ...spec, layout: { ...spec.layout, direction: rootDir } },
      ARCH_DEFINITIONS,
    );
    assert.deepEqual(
      Object.fromEntries(zoneDirections(graph.nodes, rootDir)),
      expected,
      rootDir,
    );
  }
});

/** Where ELK puts a and b (children of `outer`) when the root flows `direction`. */
async function placed(text, direction) {
  const checked = checkDiagram(text);
  const graph = graphOf(checked.spec, direction);
  const result = await layoutDiagram(sizeNodes(graph.nodes), graph.edges, {
    direction,
    noteAnchors: checked.view.noteAnchors,
    collapse: checked.view.collapsed,
  });
  const at = (id) => result.nodes.find((n) => n.id === id).position;
  return { a: at("a"), b: at("b") };
}
/** The axis a -> b runs along: LR when b sits to the right of a, TB when below. */
const axisOf = ({ a, b }) =>
  Math.abs(b.x - a.x) > Math.abs(b.y - a.y) ? "LR" : "TB";

test("ELK lays a flow zone's children across its parent, and turns them with the root", async () => {
  const across = one("    flow: across\n");
  assert.equal(axisOf(await placed(across, "LR")), "TB");
  assert.equal(axisOf(await placed(across, "TB")), "LR");
  const along = one("    flow: along\n");
  assert.equal(axisOf(await placed(along, "LR")), "LR");
  assert.equal(axisOf(await placed(along, "TB")), "TB");
  // A legacy direction stays absolute.
  const legacy = one("    direction: TB\n");
  assert.equal(axisOf(await placed(legacy, "LR")), "TB");
  assert.equal(axisOf(await placed(legacy, "TB")), "TB");
});

// ── The upgrader ─────────────────────────────────────────────────────────────────────────

test("upgrader: renames each nested direction in place, comments and order kept", () => {
  const text = `# yaml-language-server: $schema=../schema/arch-diagram.v1.schema.json
diagram: "1"
title: Commented
direction: LR # the root stays absolute
zones:
  - id: cloud
    owner: customer
    # the cloud runs top to bottom
    direction: TB # keep this comment
    arrangement: sequence
    children:
      - { id: inner, direction: TB, children: [{ id: a, title: A }] }
      - id: side
        direction: "LR"
        children:
          - { id: b, title: B }
flows:
  - a -> b
  - from: b
    to: a
    direction: back
`;
  const result = flowFromDirectionText(text);
  assert.equal(result.changed, true);
  assert.deepEqual(
    result.changes.map((c) => [c.id, c.direction, c.flow]),
    [
      ["cloud", "TB", "across"],
      ["inner", "TB", "along"],
      ["side", "LR", "across"],
    ],
  );
  assert.equal(
    result.text,
    text
      .replace(
        "    direction: TB # keep this comment",
        "    flow: across # keep this comment",
      )
      .replace("{ id: inner, direction: TB,", "{ id: inner, flow: along,")
      .replace('        direction: "LR"', "        flow: across"),
  );
  assert.match(result.text, /^direction: LR # the root stays absolute$/m);
  assert.match(
    result.text,
    /^ {4}direction: back$/m,
    "a flow's direction is untouched",
  );
  assert.deepEqual(issuesOf(result.text), issuesOf(text));
  // Idempotent: the second run changes nothing.
  const again = flowFromDirectionText(result.text);
  assert.equal(again.changed, false);
  assert.equal(again.text, result.text);
  assert.deepEqual(again.changes, []);
});

test("upgrader: computed under the authored root direction (TB root)", () => {
  const text = one("    direction: TB\n", "TB").replace(
    "      - { id: a, title: A }\n",
    "      - { id: a, title: A }\n      - id: deep\n        direction: TB\n        children:\n          - { id: c, title: C }\n",
  );
  const result = flowFromDirectionText(text);
  assert.deepEqual(
    result.changes.map((c) => [c.id, c.flow]),
    [
      ["outer", "along"],
      ["deep", "along"],
    ],
  );
});

test("upgrader: a zone set with parent: is relative to that parent", () => {
  const text = `diagram: "1"
title: Flat
direction: LR
zones:
  - { id: a, owner: customer, direction: TB }
  - { id: b, parent: a, direction: LR }
nodes:
  - { id: n, parent: b, title: N }
`;
  const result = flowFromDirectionText(text);
  assert.deepEqual(
    result.changes.map((c) => [c.id, c.flow]),
    [
      ["a", "across"],
      ["b", "across"],
    ],
  );
  assert.deepEqual(issuesOf(result.text), []);
});

test("upgrader: both keys, anchors and files without a nested direction are left as written", () => {
  const both = one("    flow: across\n    direction: LR\n");
  const kept = flowFromDirectionText(both);
  assert.equal(kept.changed, false);
  assert.equal(kept.text, both);
  assert.deepEqual(kept.kept, [
    { id: "outer", path: "zones[0]", reason: "flow-written" },
  ]);

  const anchored = `diagram: "1"
title: Anchored
zones:
  - { id: a, owner: customer, direction: &axis TB, children: [{ id: x }] }
  - { id: b, owner: customer, direction: *axis, children: [{ id: y }] }
`;
  const left = flowFromDirectionText(anchored);
  assert.equal(left.changed, false);
  assert.equal(left.text, anchored);
  assert.deepEqual(
    left.kept.map((k) => [k.id, k.reason]),
    [
      ["a", "anchored"],
      ["b", "anchored"],
    ],
  );

  const plain = one("");
  const none = flowFromDirectionText(plain);
  assert.equal(none.changed, false);
  assert.equal(none.text, plain);
  assert.equal(flowFromDirectionText("not: [a diagram").reason, "yaml-error");
  assert.equal(
    flowFromDirectionText("title: no version\n").reason,
    "not-a-diagram",
  );
  const process = `diagram: "2"
kind: process
title: P
direction: LR
lanes:
  - { id: l, title: L }
steps:
  - { id: s, lane: l, title: S }
`;
  assert.equal(flowFromDirectionText(process).text, process);
});

test("upgrader: a dialect 0 file converts too, with no new issues", () => {
  const text = one("    direction: TB\n").replace(
    'diagram: "1"',
    'diagram: "0"',
  );
  const result = flowFromDirectionText(text);
  assert.equal(result.changed, true, result.reason);
  assert.deepEqual(issuesOf(result.text), issuesOf(text));
});

test("upgrader is exported for the hosted save path", () => {
  const entry = readFileSync(
    join(root, "server/managed/content-engine-entry.ts"),
    "utf8",
  );
  assert.match(entry, /flowFromDirectionText/);
  assert.equal(typeof flowFromDirectionText, "function");
});

// ── Round trip over the corpus ───────────────────────────────────────────────────────────

const sha = (value) =>
  createHash("sha256").update(canonical(value)).digest("hex");
const loadFile = async (path) => {
  try {
    return { text: await readFile(join(corpusDir, path), "utf8"), mtime: 1 };
  } catch {
    return null;
  }
};
const catalog = await frozenCatalog();

/** Geometry hash of a compiled spec laid out in `direction` (as layout-baseline does). */
async function geometry(checked, direction, edit = (spec) => spec) {
  const spec = edit({
    ...checked.spec,
    layout: { ...checked.spec.layout, direction },
  });
  const graph = toReactFlow(spec, ARCH_DEFINITIONS);
  const result = await layoutDiagram(sizeNodes(graph.nodes), graph.edges, {
    direction,
    noteAnchors: checked.view.noteAnchors,
    collapse: checked.view.collapsed,
  });
  return sha({
    nodes: result.nodes.map((n) => ({
      id: n.id,
      parentId: n.parentId ?? null,
      position: n.position,
      width: n.width ?? null,
      height: n.height ?? null,
    })),
    edges: result.edges.map((e) => ({
      id: e.id,
      sourceHandle: e.sourceHandle ?? null,
      targetHandle: e.targetHandle ?? null,
      route: e.data?.route ?? null,
    })),
  });
}

/**
 * Every frozen corpus file, dialect fixture and probe, and every layout-quality fixture (the
 * base's and the active pack's, pack/<id>/checks/fixtures/layout-quality/).
 */
const roundTripInputs = async () => [
  ...(await kindInputs()),
  ...testFixtureEntries("scripts/fixtures/layout-quality/")
    .filter(({ name }) => name.endsWith(".yaml"))
    .map(({ name, file }) => ({
      name: `layout-quality/${name}`,
      text: readFileSync(file, "utf8"),
    })),
];

// The files of the round trip with a nested zone direction: the base's, plus those the active
// pack's own content adds (pack/<id>/checks/fixtures/zone-flow/nested-direction-files.json, the
// names of its corpus components and layout-quality fixtures that write one).
const PACK_NESTED = packFixturesPath("zone-flow/nested-direction-files.json");
const NESTED_DIRECTION_FILES = [
  "corpus/examples/clickhouse-cloud-stack.yaml",
  ...(existsSync(PACK_NESTED)
    ? JSON.parse(readFileSync(PACK_NESTED, "utf8"))
    : []),
].sort();

test("round trip: every fixture with a nested direction upgrades, draws the same as written and turns with the root", async () => {
  const inputs = await roundTripInputs();
  const names = [];
  /** Files whose drawing under the other root differs from the legacy one's. */
  const turned = [];
  for (const input of inputs) {
    const result = flowFromDirectionText(input.text);
    if (result.changes.length === 0 && result.kept.length === 0) continue;
    names.push(input.name);
    assert.equal(result.changed, true, `${input.name}: ${result.reason}`);
    assert.deepEqual(result.kept, [], input.name);
    // Only the converted lines differ.
    const before = input.text.split("\n");
    const afterLines = result.text.split("\n");
    assert.equal(afterLines.length, before.length, input.name);
    const diff = before.flatMap((line, i) =>
      line === afterLines[i] ? [] : [[line, afterLines[i]]],
    );
    assert.equal(diff.length, result.changes.length, input.name);
    diff.forEach(([was, now], i) =>
      assert.equal(
        now,
        was.replace(
          /direction:\s*["']?(?:LR|TB)["']?/,
          `flow: ${result.changes[i].flow}`,
        ),
        `${input.name}: line ${i} only renames the key`,
      ),
    );
    const original = await api.checkDiagramResolved(
      input.text,
      loadFile,
      catalog,
    );
    const upgraded = await api.checkDiagramResolved(
      result.text,
      loadFile,
      catalog,
    );
    assert.ok(upgraded.spec, input.name);
    assert.deepEqual(
      upgraded.issues.map((i) => `${i.code}@${i.path}`),
      original.issues.map((i) => `${i.code}@${i.path}`),
      `${input.name}: no new issues`,
    );
    const authored = original.spec.layout.direction === "TB" ? "TB" : "LR";
    const flipped = authored === "LR" ? "TB" : "LR";
    assert.equal(
      await geometry(upgraded, authored),
      await geometry(original, authored),
      `${input.name}: same geometry under the authored ${authored}`,
    );
    // Rotating the root turns every converted zone: the upgraded file under the other root
    // equals the original with its root AND every zone direction turned.
    const converted = new Set(result.changes.map((c) => c.id));
    const turnedLegacy = (spec) => ({
      ...spec,
      nodes: spec.nodes.map((n) =>
        converted.has(n.id) &&
        (n.data.direction === "LR" || n.data.direction === "TB")
          ? { ...n, data: { ...n.data, direction: cross(n.data.direction) } }
          : n,
      ),
    });
    assert.equal(
      await geometry(upgraded, flipped),
      await geometry(original, flipped, turnedLegacy),
      `${input.name}: turns consistently under ${flipped}`,
    );
    if (
      (await geometry(upgraded, flipped)) !==
      (await geometry(original, flipped))
    )
      turned.push(input.name);
    // ... while the legacy file does not turn its zones.
    const legacyAxes = zoneDirections(
      toReactFlow(
        {
          ...original.spec,
          layout: { ...original.spec.layout, direction: flipped },
        },
        ARCH_DEFINITIONS,
      ).nodes,
      flipped,
    );
    const flowAxes = zoneDirections(
      toReactFlow(
        {
          ...upgraded.spec,
          layout: { ...upgraded.spec.layout, direction: flipped },
        },
        ARCH_DEFINITIONS,
      ).nodes,
      flipped,
    );
    const authoredAxes = zoneDirections(
      toReactFlow(original.spec, ARCH_DEFINITIONS).nodes,
      authored,
    );
    for (const id of converted) {
      if (!authoredAxes.has(id)) continue; // a zone of a referenced diagram is not drawn here
      assert.equal(
        legacyAxes.get(id),
        authoredAxes.get(id),
        `${input.name} ${id} legacy stays`,
      );
      assert.equal(
        flowAxes.get(id),
        cross(authoredAxes.get(id)),
        `${input.name} ${id} flow turns`,
      );
    }
    // Idempotent.
    const again = flowFromDirectionText(result.text);
    assert.equal(again.changed, false, input.name);
    assert.equal(again.text, result.text, input.name);
  }
  assert.deepEqual(names.sort(), NESTED_DIRECTION_FILES);
  assert.deepEqual(
    turned.sort(),
    names,
    "every file draws differently once its zones turn",
  );
});

test("round trip: a file without a nested zone direction is byte-identical", async () => {
  let count = 0;
  for (const input of await kindInputs()) {
    const result = flowFromDirectionText(input.text);
    if (result.changes.length > 0) continue;
    assert.equal(result.text, input.text, input.name);
    assert.equal(result.changed, false, input.name);
    count++;
  }
  assert.ok(count > 50, `checked ${count}`);
});
