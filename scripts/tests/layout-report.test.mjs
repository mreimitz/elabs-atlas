// DG-117 — the layout report (`src/layout/layout-report.ts`) and its advisories
// (`src/layout/layout-advisories.ts`): canvas, zones with their plan trace, the shared quality
// metrics, deterministic advisories with patches, and the summary line, with no browser.
// Fixture: pack/<id>/checks/fixtures/layout-quality/answers-peers.yaml (the AI answers formulation
// shape, RS-09 §1.1), which also feeds the quality harness.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}src/${path}`);
const { checkDiagramResolved } = await load("server-surface.ts");
const { layoutReport } = await load("layout/layout-report.ts");
const { shortenLabel, layoutAdvisories } = await load(
  "layout/layout-advisories.ts",
);

async function checked(text) {
  const result = await checkDiagramResolved(text, async () => null);
  assert.ok(result.spec, "compiles to a diagram");
  return result;
}
const reportOf = async (text, options) =>
  layoutReport(await checked(text), options);
// The advisory on a synthetic scene: unequal peers the automatic band left alone.
const zoneNode = (id, parentId, width, data = {}) => ({
  id,
  type: "arch/zone",
  ...(parentId && { parentId }),
  width,
  height: 100,
  position: { x: 0, y: 0 },
  data,
});
const step = (id, parentId, x) => ({
  id,
  type: "arch/node",
  parentId,
  width: 100,
  height: 60,
  position: { x, y: 20 },
  data: {},
});
const scene = (parent = {}, b = {}) => [
  zoneNode("group", undefined, 1100, { arrangement: "parallel", ...parent }),
  zoneNode("a", "group", 1000),
  step("a1", "a", 0),
  step("a2", "a", 400),
  step("a3", "a", 800),
  zoneNode("b", "group", 400, b),
  step("b1", "b", 0),
  step("b2", "b", 250),
];
const advise = (nodes, edges = []) =>
  new Map(
    layoutAdvisories({ direction: "LR", nodes, edges, labelSizes: {} }).map(
      (a) => [a.id, a],
    ),
  );

test("peers.unequal: two chains along the flow get a peers compare patch", () => {
  const found = advise(scene()).get("peers.unequal:group");
  assert.ok(found);
  assert.equal(found.severity, "warn");
  assert.deepEqual(found.patch, [
    { op: "set", target: "group", key: "peers", value: "compare" },
  ]);
  assert.match(found.message, /`a` 1000 px and `b` 400 px/);
  assert.match(found.message, /`peers: compare`/);
  // The same with no arrangement on the parent.
  const loose = scene();
  delete loose[0].data.arrangement;
  assert.ok(advise(loose).has("peers.unequal:group"));
});

test("peers.unequal: a peer flowing across gets peers equal; written peers, sequence and joins get none", () => {
  const across = advise(scene({}, { direction: "TB" })).get(
    "peers.unequal:group",
  );
  assert.deepEqual(across.patch, [
    { op: "set", target: "group", key: "peers", value: "equal" },
  ]);
  for (const peers of ["equal", "compare", "free"])
    assert.equal(advise(scene({ peers })).size, 0, peers);
  assert.equal(advise(scene({ arrangement: "sequence" })).size, 0);
  const joined = [{ id: "e", source: "a3", target: "b1" }];
  assert.equal(advise(scene(), joined).size, 0);
});

test("peers.unequal: a one-step peer beside a chain keeps its own extent, as the band rule does", () => {
  const nodes = scene().filter((n) => n.id !== "b2");
  assert.equal(advise(nodes).size, 0);
});

test("peers.unequal: a support child leaves no patch", () => {
  const nodes = scene();
  nodes.push({ ...step("idp", "group", 0), data: { layoutRole: "support" } });
  const found = advise(nodes).get("peers.unequal:group");
  assert.ok(found);
  assert.equal(found.patch, undefined);
  assert.match(found.message, /no patch/);
});

const MARKETECTURE = `diagram: "2"
kind: marketecture
title: Three pillars
regions:
  - id: pillars
    type: row
    children:
      - id: first
        type: column
        title: First pillar
        children:
          - { label: Capability one, size: card }
      - id: second
        type: column
        title: Second pillar
        children:
          - { label: Capability two, size: card }
  - id: base
    type: band
    title: Shared base
    justify: between
    children:
      - { label: Governance, size: chip }
      - { label: Security, size: chip }
`;

test("marketecture: regions as zones with the lane-grid trace", async () => {
  const report = await reportOf(MARKETECTURE);
  assert.equal(report.kind, "marketecture");
  assert.equal(report.direction, null);
  assert.equal(report.engine, "none");
  assert.deepEqual(
    report.zones.map((z) => z.id),
    ["pillars", "first", "second", "base"],
  );
  const base = report.zones.find((z) => z.id === "base");
  assert.equal(base.title, "Shared base");
  assert.equal(base.children.length, 2);
  assert.ok(
    base.trace.some((entry) => entry.rule === "justify.authored"),
    JSON.stringify(base.trace),
  );
  assert.ok(report.trace.length > 0, "the root stack's trace");
  assert.ok(report.canvas.width > 0 && report.canvas.height > 0);
  assert.deepEqual(report.advisories, []);
  assert.match(
    report.summary,
    /^\d+×\d+ \(\d+(\.\d+)?:1\), 4 regions, 0 unrouted, 0 advisories$/,
  );
  assert.deepEqual(await reportOf(MARKETECTURE), report);
  assert.deepEqual(JSON.parse(JSON.stringify(report)), report);
});

test("another kind is refused with a plain error", async () => {
  const text = `diagram: "2"
kind: sequence
title: Login
participants:
  - id: user
  - id: app
messages:
  - user -> app: Sign in
`;
  const result = await checkDiagramResolved(text, async () => null);
  assert.ok(result.spec, JSON.stringify(result.issues));
  await assert.rejects(
    layoutReport(result),
    /covers architecture and marketecture diagrams, not sequence/,
  );
});

test("shortenLabel: whole words, line budget, no trailing function word", () => {
  assert.equal(shortenLabel("Analysis package", 16, 1), "Analysis package");
  assert.equal(
    shortenLabel("Analysis package with expressions", 16, 1),
    "Analysis package",
  );
  assert.equal(
    shortenLabel("Collected results with their source citations", 16, 2),
    "Collected results",
  );
  assert.equal(shortenLabel("Short   label", 16, 2), "Short label");
  assert.equal(
    shortenLabel("Supercalifragilisticexpialidocious", 16, 1),
    "Supercalifragil…",
  );
});

/** Static (value) imports reachable from `entry`, as repository-relative paths. */
function staticImports(entry) {
  const seen = new Set();
  const visit = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = readFileSync(join(root, file), "utf8");
    for (const m of text.matchAll(
      /^\s*(?:import|export)\s+(?!type\b)(?:[^;'"]*?\sfrom\s+)?["']([^"']+)["']/gm,
    )) {
      const spec = m[1];
      if (!spec.startsWith(".")) continue;
      const base = resolve(root, dirname(file), spec);
      for (const candidate of [
        base,
        `${base}.ts`,
        `${base}.tsx`,
        join(base, "index.ts"),
      ]) {
        try {
          if (!/\.(ts|tsx)$/.test(candidate)) continue;
          readFileSync(candidate);
          visit(candidate.slice(root.length));
          break;
        } catch {
          // try the next form
        }
      }
    }
  };
  visit(entry);
  return seen;
}

test("the report never statically imports the diagram store or the component preview", () => {
  // The walk sees a direct import (guards the guard).
  assert.ok(
    staticImports("src/layout/use-manual-layout.ts").has(
      "src/state/diagram-store.ts",
    ),
  );
  const reached = staticImports("src/layout/layout-report.ts");
  assert.ok(reached.has("src/layout/layout-from-spec.ts"));
  assert.ok(reached.has("src/layout/layout-metrics.ts"));
  assert.equal(reached.has("src/state/diagram-store.ts"), false);
  assert.equal(reached.has("src/interaction/component-preview.tsx"), false);
  assert.equal(reached.has("src/layout/families/index.ts"), false);
});
