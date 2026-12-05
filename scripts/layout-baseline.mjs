#!/usr/bin/env node
// DG-91 D2 — frozen layout snapshot for the LayoutFamily registry. Every input of D1's frozen
// corpus (scripts/fixtures/kind-baseline/corpus/) and every valid dialect fixture
// (src/spec/dialect/__fixtures__/valid-*.yaml) is laid out in both directions (LR and TB, the
// authored direction overridden) and both lenses:
//   technical  the ELK path (layoutDiagram, or layoutManual for `layout: manual`) over the nodes
//              and edges toReactFlow builds, with a deterministic node-size stub;
//   visual     layoutVisualLens + buildVisualGraph (lane layout; it takes no direction, so the
//              two directions record the same value by construction).
// Each entry stores a SHA-256 of the canonical JSON of node positions and sizes (containers
// included), edge handles and ELK routes (technical) or the visual graph (visual).
//
// Node sizes come from the DOM in the browser. Here every node gets a fixed size from its type and
// title length, identical before and after any change. Edge labels and zone headers use the
// probe's no-DOM fallback (measureProbe returns undefined in Node). No handle anchors are passed
// (they are measured from rendered handles). Nothing is rounded: the output is float-deterministic.
//
// The committed layout.json was captured from the code BEFORE the LayoutFamily registry existed
// (main at 81d4e1c); every later difference is a reviewed line in a later `--update` commit.
// The entries of inputs the active organization pack keeps (kind-baseline.mjs) live in that
// pack's `checks/fixtures/layout-baseline/layout.json`, layered over this one by name.
//
//   node scripts/layout-baseline.mjs            check; exit 1 and name the drifted entries
//   node scripts/layout-baseline.mjs --update   rewrite layout.json (refused when CI is set)
import "./register-css-test-loader.mjs"; // ssrLoadModule reaches component CSS; `pnpm test` registers the same loader
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "../test-kit/vite-server.mjs";
import {
  canonical,
  frozenCatalog,
  inputs as kindInputs,
  loadFile,
  splitByOrigin,
} from "./kind-baseline.mjs";
import { packFixturesPath } from "../test-kit/fixtures/layers.mjs";
import { dataRoot } from "../test-kit/data.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
/** scripts/fixtures/layout-baseline/, or the builder image's staged copy (test-kit/data.mjs). */
export const layoutBaselineDir = dataRoot("layout-baseline");
const baselineFile = join(layoutBaselineDir, "layout.json");
const packBaselineFile = packFixturesPath("layout-baseline/layout.json");
export const DIRECTIONS = ["LR", "TB"];
export const LENSES = ["technical", "visual"];

// DG-92: the snapshot guards the layered (architecture) family. A fixture of another kind
// (`kind: sequence`, …) belongs to its own family's tests and is left out.
const OTHER_KIND = /^kind:\s*["']?(?!architecture\b)[a-z]/m;

export async function layoutInputs() {
  return (await kindInputs()).filter(
    (i) =>
      (i.name.startsWith("corpus/") ||
        /^fixtures\/valid-.*\.yaml$/.test(i.name)) &&
      !OTHER_KIND.test(i.text),
  );
}

/** Fixed box per node type, wider for longer titles; a collapsed zone is sized by the layout. */
export function stubSize(node) {
  const title = String(node.data?.title ?? node.id);
  if (node.type === "arch/zone") return { width: 400, height: 300 };
  if (node.type === "arch/note") return { width: 180, height: 80 };
  return {
    width: Math.min(260, 96 + 6 * title.length),
    height: node.type === "arch/composite" ? 120 : 72,
  };
}

const sha = (value) =>
  createHash("sha256").update(canonical(value)).digest("hex");

const sizeNodes = (nodes) =>
  nodes.map((node) => {
    const { width, height } = stubSize(node);
    return { ...node, width, height, measured: { width, height } };
  });

const pick = (node) => ({
  id: node.id,
  parentId: node.parentId ?? null,
  position: node.position,
  width: node.width ?? null,
  height: node.height ?? null,
  hidden: node.hidden ?? false,
});
const pickEdge = (edge) => ({
  id: edge.id,
  sourceHandle: edge.sourceHandle ?? null,
  targetHandle: edge.targetHandle ?? null,
  hidden: edge.hidden ?? false,
  route: edge.data?.route ?? null,
});

export async function loadModules() {
  const server = await ssrTestServer(root);
  const load = (path) => server.ssrLoadModule(`${root}src/${path}`);
  return {
    close: () => server.close(),
    api: await load("server-surface.ts"),
    layout: await load("layout/layout-from-spec.ts"),
    families: await load("layout/families/index.ts"),
    types: await load("spec/dialect/types.ts"),
    flow: await load("spec/flow-spec/index.ts"),
    arch: await load("spec/compile/arch-definitions.ts"),
    resolver: await load("spec/compose/resolver.ts"),
    resolveVisual: (await load("visual/resolve-visual.ts")).resolveVisual,
    lane: await load("visual/lens-lane-grid.ts"),
    build: await load("visual/build-visual-graph.ts"),
  };
}

/**
 * The ELK path: `direct` calls layoutDiagram as the baseline was captured; `family` goes through
 * the LayoutFamily registry for the file's kind. Both must hash the same.
 */
function elk(m, via, kind, nodes, edges, options) {
  if (via === "direct") return m.layout.layoutDiagram(nodes, edges, options);
  return m.families.layoutWithFamily(
    m.families.familyFor(kind),
    { nodes, edges },
    options,
    () => undefined,
  );
}

/** One input → { technical: {LR, TB}, visual: {LR, TB} } of { shape, hash } records. */
async function snapshotInput(m, catalog, text, via) {
  const checked = await m.api.checkDiagramResolved(text, loadFile, catalog);
  if (!checked.ast || !checked.spec)
    return { skipped: "does not compile to a diagram" };
  const out = { technical: {}, visual: {} };
  for (const direction of DIRECTIONS) {
    const spec = {
      ...checked.spec,
      layout: { ...checked.spec.layout, direction },
    };
    const graph = m.flow.toReactFlow(spec, m.arch.ARCH_DEFINITIONS);
    const nodes = sizeNodes(graph.nodes);
    const options = {
      direction,
      noteAnchors: checked.view.noteAnchors,
      collapse: checked.view.collapsed,
    };
    const result =
      spec.layout.engine === "none"
        ? m.layout.layoutManual(nodes, graph.edges, options)
        : await elk(
            m,
            via,
            m.types.diagramKind(checked.spec),
            nodes,
            graph.edges,
            options,
          );
    const record = {
      engine: result.engine,
      nodes: result.nodes.map(pick),
      edges: result.edges.map(pickEdge),
    };
    out.technical[direction] = {
      engine: result.engine,
      nodes: record.nodes.length,
      edges: record.edges.length,
      hash: sha(record),
    };
  }
  const files = await m.resolver.loadComponentFiles(checked.ast, loadFile);
  const lookup = m.api.catalogLookupOf(catalog);
  const components = m.resolver.buildComponentTable(checked.ast, files, {
    catalog: lookup,
    iconNames: m.api.ICON_NAMES,
  });
  const lens = m.resolveVisual(checked.ast, {
    catalog: lookup,
    components,
  }).lens;
  const layout = m.lane.layoutVisualLens(lens);
  const built = m.build.buildVisualGraph(lens, layout);
  const record = { layout, nodes: built.nodes, edges: built.edges };
  const entry = {
    nodes: built.nodes.length,
    edges: built.edges.length,
    hash: sha(record),
  };
  for (const direction of DIRECTIONS) out.visual[direction] = entry;
  return out;
}

/** name → { technical|visual → { LR|TB → record } }. */
export async function snapshotAll(modules, via = "direct") {
  const m = modules ?? (await loadModules());
  try {
    const catalog = await frozenCatalog();
    const files = {};
    for (const { name, text } of await layoutInputs())
      files[name] = await snapshotInput(m, catalog, text, via);
    return files;
  } finally {
    if (!modules) await m.close();
  }
}

/** `corpus/x.yaml · technical · LR` → record, for diffs and counting. */
export function flatten(files) {
  const out = new Map();
  for (const [name, entry] of Object.entries(files)) {
    if (entry.skipped) {
      out.set(`${name} · skipped`, { skipped: entry.skipped });
      continue;
    }
    for (const lens of LENSES)
      for (const direction of DIRECTIONS)
        out.set(`${name} · ${lens} · ${direction}`, entry[lens][direction]);
  }
  return out;
}

export function diffSnapshots(expected, actual) {
  const a = flatten(expected);
  const b = flatten(actual);
  const lines = [];
  for (const key of [...new Set([...a.keys(), ...b.keys()])].sort()) {
    if (!a.has(key)) lines.push(`${key}: not in the baseline (new input)`);
    else if (!b.has(key)) lines.push(`${key}: in the baseline but gone`);
    else if (canonical(a.get(key)) !== canonical(b.get(key))) {
      const x = a.get(key);
      const y = b.get(key);
      const shape =
        x.nodes !== y.nodes || x.edges !== y.edges
          ? ` (nodes ${x.nodes} -> ${y.nodes}, edges ${x.edges} -> ${y.edges})`
          : x.engine !== y.engine
            ? ` (engine ${x.engine} -> ${y.engine})`
            : " (same shape: a position, size, handle or route moved)";
      lines.push(`${key}: layout changed${shape}`);
    }
  }
  return lines;
}

/** The committed snapshots: the base file's entries with the active pack's layered over them. */
export async function readBaseline() {
  const base = JSON.parse(await readFile(baselineFile, "utf8"));
  const pack = existsSync(packBaselineFile)
    ? JSON.parse(await readFile(packBaselineFile, "utf8"))
    : { files: {} };
  return { ...base, files: { ...base.files, ...pack.files } };
}

function serialize(files) {
  const lines = Object.keys(files)
    .sort()
    .map(
      (name) => `    ${JSON.stringify(name)}: ${JSON.stringify(files[name])}`,
    );
  return `{\n  "version": 1,\n  "files": {\n${lines.join(",\n")}\n  }\n}\n`;
}

export async function main(
  argv,
  env = process.env,
  out = (s) => process.stdout.write(s),
) {
  for (const arg of argv)
    if (arg !== "--update") throw new Error(`Unknown argument: ${arg}`);
  const update = argv.includes("--update");
  if (update && env.CI) {
    out(
      "Refusing to rewrite the layout baseline: CI is set. Update it deliberately on a developer machine.\n",
    );
    return 2;
  }
  const actual = await snapshotAll();
  if (update) {
    const [base, pack] = await splitByOrigin(actual, await layoutInputs());
    await mkdir(layoutBaselineDir, { recursive: true });
    await writeFile(baselineFile, serialize(base));
    if (Object.keys(pack).length || existsSync(packBaselineFile)) {
      await mkdir(join(packBaselineFile, ".."), { recursive: true });
      await writeFile(packBaselineFile, serialize(pack));
    }
    out(
      `Wrote ${flatten(actual).size} layout snapshots to ${relative(root, baselineFile)}.\n`,
    );
    return 0;
  }
  const lines = diffSnapshots((await readBaseline()).files, actual);
  if (lines.length === 0) {
    out(`${flatten(actual).size} layout snapshots match.\n`);
    return 0;
  }
  out(`${lines.join("\n")}\n`);
  out(
    "The layout changed. Registry work must not move a node. If the change is intended, run node scripts/layout-baseline.mjs --update and explain it in the commit.\n",
  );
  return 1;
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
) {
  process.exitCode = await main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    return 2;
  });
}
