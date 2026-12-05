#!/usr/bin/env node
// Layout QUALITY harness. scripts/layout-baseline.mjs hashes geometry to detect drift; this
// measures how good the technical (ELK) layout is, so an engine change can be judged and not only
// detected. Every input is laid out in LR and TB (the authored direction overridden exactly like
// layout-baseline.mjs) with the same deterministic node-size stub, and reduced to metrics:
//   engine, elkCalls      "elk" is expected; anything else means ELK failed and a fallback ran
//   liftedEdges           ELK edges re-targeted from a leaf to a zone border: an end that is a
//                         compound node, not a port, and not the authored edge's own (zone) end
//   unroutedEdges         visible authored edges that came back without route points
//   elkUnrouted           visible authored edges ELK itself left unrouted, before any repair
//                         router redraws them: no ELK edge for it, an edge or segment (`id#n`)
//                         without sections, or segments that neither meet nor line up
//   bentBridges           bridges (a segment index skipped at a bridged parallel zone) whose
//                         two ends do not line up, i.e. that collectRoutes draws with elbows
//   routedEdges           visible authored edges drawn with a route of their own (a flow another
//                         flow draws on one crosscut route, `route.crosscut.drawnBy`, is none)
//   bends, routeLength    over all routed edges, orthogonal
//   width, height, aspect, fill   canvas bbox; fill = leaf node area / canvas area, in percent
//   segmentsThroughNodes  route segments crossing a leaf box that is not one of that edge's ends
//   bands                 per pair of sibling zones: connected (a flow between any descendants),
//                         allUnconnected (no pair under that parent is connected, the band case),
//                         stacked across the flow axis, and the difference of their leading
//                         borders and of their extents
//   labelRankGrowth       DG-119: extent along the flow (width LR, height TB) with edge labels
//                         minus the same layout with every label sized 0x0 (one extra run),
//                         as px and ratio, for the canvas and per zone (lblGrow: px/percent)
//   portCornerDistance    DG-235: route ends closer than 8 px to a corner of their box (corner)
//   perpendicularExit     DG-235: route ends that do not leave their side at a right angle (perp)
//   labelStrokeGap        DG-235: labels off their line with a gap outside 6-10 px (lblGap), on
//                         the run with estimated label sizes
// DG-117: unroutedEdges, bends, routeLength, the canvas metrics, segmentsThroughNodes, bands
// and the three DG-235 port metrics are computed by src/layout/layout-metrics.ts, shared with the layout report. The metrics that
// need ELK's raw graphs (elkCalls, liftedEdges, elkUnrouted, bentBridges) stay here.
//
//   node scripts/layout-quality.mjs [--json] [files...]
//
// With no files: every input of layoutInputs() plus every YAML in fixtures/layout-quality/.
import "./register-css-test-loader.mjs"; // ssrLoadModule reaches component CSS
import { createRequire } from "node:module";
import { readdir, readFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "../test-kit/vite-server.mjs";
import { dataRoot } from "../test-kit/data.mjs";
import { corpusDir, frozenCatalog } from "./kind-baseline.mjs";
import {
  DIRECTIONS,
  layoutInputs,
  loadModules,
  stubSize,
} from "./layout-baseline.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const OTHER_KIND = /^kind:\s*["']?(?!architecture\b)[a-z]/m;
/** scripts/fixtures/layout-quality/, or the builder image's staged copy (test-kit/data.mjs). */
export const qualityFixturesDir = dataRoot("layout-quality");
const ELK = createRequire(join(root, "package.json"))(
  "elkjs/lib/elk.bundled.js",
);

/** The shared metric module (`src/layout/layout-metrics.ts`) and a `close` for its loader. */
async function loadMetrics() {
  const server = await ssrTestServer(root);
  try {
    const metrics = await server.ssrLoadModule(
      join(root, "src/layout/layout-metrics.ts"),
    );
    const estimate = await server.ssrLoadModule(
      join(root, "src/layout/node-size-estimate.ts"),
    );
    return {
      metrics: {
        ...metrics,
        estimateLabelCluster: estimate.estimateLabelCluster,
      },
      close: () => server.close(),
    };
  } catch (error) {
    await server.close();
    throw error;
  }
}

/**
 * Lay `fn` out while recording every graph handed to ELK (a copy) and every graph it returned
 * (the object itself: runElk's later passes merge into it); the patch is always restored.
 */
async function recordingElk(fn) {
  const original = ELK.prototype.layout;
  const inputs = [];
  const outputs = [];
  ELK.prototype.layout = function (graph, ...rest) {
    inputs.push(structuredClone(graph));
    const done = original.call(this, graph, ...rest);
    done.then(
      (out) => outputs.push(out),
      () => {},
    );
    return done;
  };
  try {
    return { value: await fn(), inputs, outputs };
  } finally {
    ELK.prototype.layout = original;
  }
}

/**
 * The authored edges ELK left unrouted in any returned graph, and the bridges it left bent
 * (see the header). `authored`: visible edges with their ends.
 */
function elkRouting(outputs, authored) {
  const unrouted = new Set();
  let bent = 0;
  const near = (a, b) => Math.abs(a - b) <= 0.5;
  const points = (edge) => {
    const s = edge.sections ?? [];
    return s.length ? [s[0].startPoint, s.at(-1).endPoint] : undefined;
  };
  for (const graph of outputs) {
    const parent = new Map();
    const owner = new Map();
    const zones = new Map();
    const edges = [...(graph.edges ?? [])];
    const visit = (node) => {
      for (const c of node.children ?? []) {
        parent.set(c.id, node.id);
        zones.set(c.id, c);
        for (const p of c.ports ?? []) owner.set(p.id, c.id);
        edges.push(...(c.edges ?? []));
        visit(c);
      }
    };
    visit(graph);
    const ancestors = (id) => {
      const out = [];
      for (let p = parent.get(id); p !== undefined; p = parent.get(p))
        out.push(p);
      return out;
    };
    const byEdge = new Map();
    for (const e of edges) {
      if (e.id.startsWith("__layout")) continue;
      const m = /^(.*)#(\d+)#*$/.exec(e.id);
      const key = authored.has(e.id) ? e.id : m?.[1];
      if (!authored.has(key)) continue;
      const list = byEdge.get(key) ?? [];
      list.push({ e, n: authored.has(e.id) ? -1 : Number(m[2]) });
      byEdge.set(key, list);
    }
    for (const [id, { source, target }] of authored) {
      if (!parent.has(source) || !parent.has(target)) continue;
      if (
        ancestors(source).includes(target) ||
        ancestors(target).includes(source)
      )
        continue;
      const list = (byEdge.get(id) ?? []).sort((a, b) => a.n - b.n);
      if (!list.length || list.some(({ e }) => !points(e))) {
        unrouted.add(id);
        continue;
      }
      if (list[0].n === -1) continue;
      // Skipped indices are bridges at bridged parallel zones: each skipped index is one
      // zone level between the two ends' owners (a port's node, or the leaf itself).
      const endOf = (end) => owner.get(end) ?? end;
      const depthBetween = (inner, outer) =>
        ancestors(inner).indexOf(outer) + 1;
      const first = endOf(list[0].e.sources[0]);
      const last = endOf(list.at(-1).e.targets[0]);
      let ok =
        [source, target].some((x) =>
          list[0].n === 0 ? x === first : ancestors(x)[list[0].n - 1] === first,
        ) &&
        [source, target].some((x) => x === last || ancestors(x).includes(last));
      for (let i = 1; ok && i < list.length; i++) {
        const [pa, pb] = [points(list[i - 1].e)[1], points(list[i].e)[0]];
        const gap = list[i].n - list[i - 1].n;
        // In line is enough: a zone ELK grew after routing its content moved its port on.
        if (gap === 1) {
          ok = near(pa.x, pb.x) || near(pa.y, pb.y);
          continue;
        }
        const a = endOf(list[i - 1].e.targets[0]);
        const b = endOf(list[i].e.sources[0]);
        ok = depthBetween(a, b) === gap - 1 || depthBetween(b, a) === gap - 1;
        const outer = depthBetween(a, b) > 0 ? b : a;
        const placed =
          zones.get(outer)?.layoutOptions?.["elk.portConstraints"] ===
          "FIXED_POS";
        if (ok && placed && !near(pa.x, pb.x) && !near(pa.y, pb.y)) bent++;
      }
      if (!ok) unrouted.add(id);
    }
  }
  return { elkUnrouted: unrouted.size, bentBridges: bent };
}

function elkEdgesOf(inputs) {
  const edges = new Map();
  const visit = (node) => {
    for (const e of node.edges ?? []) edges.set(e.id, e);
    for (const c of node.children ?? []) visit(c);
  };
  for (const graph of inputs) visit(graph);
  return [...edges.values()].filter((e) => !e.id.startsWith("__layout"));
}

function portIdsOf(inputs) {
  const ids = new Set();
  const visit = (node) => {
    for (const p of node.ports ?? []) ids.add(p.id);
    for (const c of node.children ?? []) visit(c);
  };
  for (const graph of inputs) visit(graph);
  return ids;
}

/** The authored edge an ELK edge stands for: itself, or the edge a segment `id#n` splits. */
const authoredOf = (ends, id) =>
  ends.get(id) ?? ends.get(id.replace(/#\d+#*$/, ""));

function compoundIdsOf(inputs) {
  const ids = new Set();
  const visit = (node) => {
    if (node.children?.length) ids.add(node.id);
    for (const c of node.children ?? []) visit(c);
  };
  for (const graph of inputs) visit(graph);
  return ids;
}

/**
 * Open the compile + layout harness. `analyze(text, direction)` returns the metrics of one YAML
 * laid out in one direction; `close()` stops the Vite server.
 */
export async function openHarness(modules) {
  const m = modules ?? (await loadModules());
  const { metrics, close: closeMetrics } = await loadMetrics();
  const catalog = await frozenCatalog();
  const loadFile = async (path) => {
    try {
      return { text: await readFile(join(corpusDir, path), "utf8"), mtime: 1 };
    } catch {
      return null;
    }
  };
  async function analyze(text, direction) {
    // DG-121: a marketecture (or another kind's) fixture is laid out by its own family, not ELK
    // (the same rule as layout-baseline.mjs); its quality checks live with that family's tests.
    if (OTHER_KIND.test(text))
      return { skipped: "another kind, laid out by its own family" };
    const checked = await m.api.checkDiagramResolved(text, loadFile, catalog);
    if (!checked.ast || !checked.spec)
      return { skipped: "does not compile to a diagram" };
    const spec = {
      ...checked.spec,
      layout: { ...checked.spec.layout, direction },
    };
    const graph = m.flow.toReactFlow(spec, m.arch.ARCH_DEFINITIONS);
    const nodes = graph.nodes.map((node) => {
      const { width, height } = stubSize(node);
      return { ...node, width, height, measured: { width, height } };
    });
    const options = {
      direction,
      noteAnchors: checked.view.noteAnchors,
      collapse: checked.view.collapsed,
    };
    const {
      value: result,
      inputs,
      outputs,
    } = await recordingElk(async () =>
      spec.layout.engine === "none"
        ? m.layout.layoutManual(nodes, graph.edges, options)
        : m.families.layoutWithFamily(
            m.families.familyFor(m.types.diagramKind(spec)),
            { nodes, edges: graph.edges },
            options,
            () => undefined,
          ),
    );
    // DG-119: the layout with estimated label sizes (what the report uses; the run above has
    // none without a DOM) against the same layout with every label 0x0. Not recorded.
    const lay = (measureLabel) =>
      spec.layout.engine === "none"
        ? null
        : m.families.layoutWithFamily(
            m.families.familyFor(m.types.diagramKind(spec)),
            { nodes, edges: graph.edges },
            { ...options, measureLabel },
            () => undefined,
          );
    const withLabels = await lay(metrics.estimateLabelCluster);
    const bare = withLabels && (await lay(() => undefined));
    const compound = compoundIdsOf(inputs);
    const ports = portIdsOf(inputs);
    const authoredEnds = new Map(
      graph.edges.map((e) => [e.id, new Set([e.source, e.target])]),
    );
    // A hierarchical port (`zone::in:edge`) is how an edge crosses a separately laid-out
    // zone's border, and an authored zone end is the edge's own: neither is a lift.
    const lifts = (e, end) =>
      end !== undefined &&
      !ports.has(end) &&
      compound.has(end) &&
      !authoredOf(authoredEnds, e.id)?.has(end);
    const liftedEdges = elkEdgesOf(inputs).filter(
      (e) => lifts(e, e.sources?.[0]) || lifts(e, e.targets?.[0]),
    ).length;
    const geo = metrics.layoutGeometry(result.nodes);
    const canvas = metrics.canvasMetrics(geo);
    if (!canvas) return { skipped: "no visible nodes" };
    const route = metrics.routeMetrics(result.edges, geo);
    // DG-235: port checks on this run; the label gap on the run with estimated label sizes
    // (this one places none without a DOM), when there is one.
    const portChecks = metrics.portMetrics(result.edges, geo);
    const labelGap = withLabels
      ? metrics.portMetrics(
          withLabels.edges,
          metrics.layoutGeometry(withLabels.nodes),
        ).labelStrokeGap
      : portChecks.labelStrokeGap;
    const labelGrowth = bare
      ? metrics.labelRankGrowth(
          metrics.layoutGeometry(withLabels.nodes),
          metrics.layoutGeometry(bare.nodes),
          direction,
        )
      : null;
    const elk = elkRouting(
      outputs,
      new Map(
        result.edges
          // DG-232: a flow lifted to a crosscut bar is drawn outside ELK (`crosscut.ts`).
          .filter((e) => !e.hidden && !e.data?.route?.crosscut)
          .map((e) => [e.id, { source: e.source, target: e.target }]),
      ),
    );
    return {
      direction,
      engine: result.engine,
      elkCalls: inputs.length,
      liftedEdges,
      unroutedEdges: route.unroutedEdges,
      routedEdges: result.edges.filter(
        (e) =>
          !e.hidden &&
          !e.data?.route?.crosscut?.drawnBy &&
          (e.data?.route?.points?.length ?? 0) >= 2,
      ).length,
      elkUnrouted: elk.elkUnrouted,
      bentBridges: elk.bentBridges,
      bends: route.bends,
      routeLength: Math.round(route.routeLength),
      width: canvas.width,
      height: canvas.height,
      aspect: canvas.aspect,
      fill: canvas.fill,
      segmentsThroughNodes: route.segmentsThroughNodes,
      bands: metrics.bandMetrics(graph.edges, geo, direction),
      portCornerDistance: portChecks.portCornerDistance,
      perpendicularExit: portChecks.perpendicularExit,
      labelStrokeGap: labelGap,
      labelRankGrowth: labelGrowth ?? {
        extent: direction === "LR" ? canvas.width : canvas.height,
        base: direction === "LR" ? canvas.width : canvas.height,
        px: 0,
        ratio: 0,
        zones: {},
      },
    };
  }
  return {
    analyze,
    close: async () => {
      await closeMetrics();
      await m.close();
    },
  };
}

/** Metrics of one YAML string in one direction (opens and closes its own harness). */
export async function measureYaml(text, direction = "LR") {
  const harness = await openHarness();
  try {
    return await harness.analyze(text, direction);
  } finally {
    await harness.close();
  }
}

/** The default corpus: the layout-baseline inputs plus the quality fixtures. */
export async function qualityInputs() {
  const fixtures = (await readdir(qualityFixturesDir))
    .filter((f) => f.endsWith(".yaml"))
    .sort();
  return [
    ...(await layoutInputs()).map(({ name, text }) => ({ name, text })),
    ...(await Promise.all(
      fixtures.map(async (f) => ({
        name: `layout-quality/${f}`,
        text: await readFile(join(qualityFixturesDir, f), "utf8"),
      })),
    )),
  ];
}

export async function measureAll(inputs, harness) {
  const rows = [];
  for (const { name, text } of inputs)
    for (const direction of DIRECTIONS)
      rows.push({ name, ...(await harness.analyze(text, direction)) });
  return rows;
}

const COLUMNS = [
  ["input", (r) => r.name],
  ["dir", (r) => r.direction],
  ["engine", (r) => r.engine],
  ["elk", (r) => r.elkCalls],
  ["lifted", (r) => r.liftedEdges],
  ["unrouted", (r) => r.unroutedEdges],
  ["elkUnr", (r) => r.elkUnrouted],
  ["bent", (r) => r.bentBridges],
  ["bends", (r) => r.bends],
  ["length", (r) => r.routeLength],
  ["w", (r) => r.width],
  ["h", (r) => r.height],
  ["aspect", (r) => r.aspect],
  ["fill%", (r) => r.fill],
  ["thru", (r) => r.segmentsThroughNodes],
  ["corner", (r) => r.portCornerDistance],
  ["perp", (r) => r.perpendicularExit],
  ["lblGap", (r) => r.labelStrokeGap],
  [
    "lblGrow",
    (r) =>
      `${r.labelRankGrowth.px}/${Math.round(r.labelRankGrowth.ratio * 100)}%`,
  ],
  [
    "bands",
    (r) => {
      const shown = r.bands.filter((b) => b.allUnconnected);
      if (shown.length === 0) return "-";
      const text = shown
        .slice(0, 2)
        .map(
          (b) =>
            `${b.a}/${b.b}:${b.stacked ? "stacked" : "not-stacked"} lead${b.leadingDiff} ext${b.extentDiff}`,
        )
        .join("; ");
      return shown.length > 2 ? `${text}; +${shown.length - 2} more` : text;
    },
  ],
];

export function formatTable(rows) {
  const ok = rows.filter((r) => !r.skipped);
  const cells = ok.map((r) => COLUMNS.map(([, f]) => String(f(r))));
  const widths = COLUMNS.map(([h], i) =>
    Math.max(h.length, ...cells.map((c) => c[i].length)),
  );
  const line = (c) => c.map((v, i) => v.padEnd(widths[i])).join("  ");
  return [
    line(COLUMNS.map(([h]) => h)),
    line(widths.map((w) => "-".repeat(w))),
    ...cells.map(line),
    ...rows.filter((r) => r.skipped).map((r) => `${r.name}: ${r.skipped}`),
  ].join("\n");
}

export async function main(argv, out = (s) => process.stdout.write(s)) {
  const json = argv.includes("--json");
  const files = argv.filter((a) => !a.startsWith("--"));
  for (const a of argv)
    if (a.startsWith("--") && a !== "--json")
      throw new Error(`Unknown argument: ${a}`);
  const inputs = files.length
    ? await Promise.all(
        files.map(async (f) => ({
          name: basename(f),
          text: await readFile(resolve(f), "utf8"),
        })),
      )
    : await qualityInputs();
  const harness = await openHarness();
  try {
    const rows = await measureAll(inputs, harness);
    out(json ? `${JSON.stringify(rows, null, 2)}\n` : `${formatTable(rows)}\n`);
  } finally {
    await harness.close();
  }
  return 0;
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
