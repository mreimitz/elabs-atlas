// DG-243 (owner decision 2026-10-25): flow animation styles. The dialect keys (schema,
// completions, guide write, not-for-kind, the `animated` alias), the resolved motion per flow
// (data pulses by default, every other kind is still, the schedule picks the frequency), the
// beam draw plan (no sprite, path-normalised timing, direction) and canvas/viewer/export parity.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}src/${path}`);
const { checkDiagramResolved } = await load("server-surface.ts");
const { compileText } = await load("state/compile-text.ts");
const { sanitizePublishedText } = await load("viewer/manifest.ts");
const { schemasAt } = await load("editor/yaml-schema.ts");
const motion = await load("particles/profiles.ts");
const { resolveDash } = await load("edges/edge-style.ts");
const { startParticles, readParticleStats, BEAM_SEGMENTS } = await load(
  "particles/engine.ts",
);
const { createParticleCanvas, particlesRun } = await load(
  "particles/particle-layer.tsx",
);

const checked = async (text) => checkDiagramResolved(text, async () => null);
const diagram = (flows, nodes = ["a", "b"]) =>
  `diagram: "1"\ntitle: Motion\ndirection: LR\nnodes:\n${nodes.map((id) => `  - { id: ${id} }\n`).join("")}flows:\n${flows}`;
const KINDS = ["data", "request", "access", "control", "network"];

test("animation and frequency are valid flow keys; a bad value is not-in-enum", async () => {
  const ok = await checked(
    diagram("  - { from: a, to: b, animation: continuous, frequency: fast }\n"),
  );
  assert.deepEqual(ok.issues, []);
  assert.equal(ok.ok, true);
  const edge = ok.spec.edges[0];
  assert.equal(edge.data.animation, "continuous");
  assert.equal(edge.data.frequency, "fast");
  for (const [key, value] of [
    ["animation", "bubbles"],
    ["frequency", "often"],
  ]) {
    const bad = await checked(
      diagram(`  - { from: a, to: b, ${key}: ${value} }\n`),
    );
    assert.deepEqual(
      bad.issues.map((i) => [i.code, i.path]),
      [["not-in-enum", `flows[0].${key}`]],
      key,
    );
  }
});

test("animated stays an alias: true is continuous, false is none, animation wins", async () => {
  const result = await checked(
    diagram(
      `  - { from: a, to: b, animated: true }
  - { from: b, to: a, animated: false }
  - { from: a, to: c, kind: request, animated: true, animation: pulse }
  - { from: c, to: a, kind: access }
`,
      ["a", "b", "c"],
    ),
  );
  assert.deepEqual(result.issues, []);
  assert.deepEqual(
    result.spec.edges.map((e) => e.data.animation),
    ["continuous", "none", "pulse", undefined],
  );
  assert.deepEqual(
    result.spec.edges.map(
      (e) => motion.flowMotionAttributes(e.data)["data-motion"],
    ),
    ["continuous", undefined, "pulse", undefined],
  );
});

test("not-for-kind: animation or frequency on an element of any other kind", async () => {
  const cases = {
    process: `diagram: "2"
kind: process
steps:
  - { id: s, title: Step, animation: pulse, frequency: fast }
`,
    sequence: `diagram: "2"
kind: sequence
participants:
  - { id: a, title: A }
  - { id: b, title: B }
messages:
  - { from: a, to: b, label: Go, animation: pulse, frequency: fast }
`,
    erd: `diagram: "2"
kind: erd
entities:
  - { id: e, title: E, animation: pulse, frequency: fast }
`,
    tree: `diagram: "2"
kind: tree
nodes:
  - { id: r, title: Root, animation: pulse, frequency: fast }
`,
    marketecture: `diagram: "2"
kind: marketecture
title: Pillars
regions:
  - type: row
    children:
      - { id: one, label: One }
      - { id: two, label: Two }
arrows:
  - { from: one, to: two, animation: pulse, frequency: fast }
`,
    illustration: `diagram: "2"
kind: illustration
projection: flat
title: Figure
elements:
  - { id: heading, type: caption, text: A figure, at: [160, 32], animation: pulse, frequency: fast }
`,
  };
  for (const [kind, text] of Object.entries(cases)) {
    const issues = (await checked(text)).issues.filter((i) =>
      /\.(animation|frequency)$/.test(i.path),
    );
    assert.deepEqual(
      issues.map((i) => i.code),
      ["not-for-kind", "not-for-kind"],
      `${kind}: ${JSON.stringify(issues)}`,
    );
  }
});

test("schema, editor completions and guide write name both keys", async () => {
  for (const file of [
    "arch-diagram.v1.schema.json",
    "arch-diagram.v2.schema.json",
  ]) {
    const schema = JSON.parse(readFileSync(join(root, "schema", file), "utf8"));
    const flow = schema.$defs.flowObject.properties;
    assert.deepEqual(
      flow.animation.enum,
      ["none", "pulse", "continuous"],
      file,
    );
    assert.deepEqual(flow.frequency.enum, ["slow", "medium", "fast"], file);
    assert.match(flow.animated.description, /alias of animation/, file);
  }
  const text = diagram("  - { from: a, to: b, animation: pulse }\n");
  const values = (key) =>
    schemasAt(["flows", 0, key], text).flatMap((s) => s.enum ?? []);
  assert.deepEqual(values("animation"), ["none", "pulse", "continuous"]);
  assert.deepEqual(values("frequency"), ["slow", "medium", "fast"]);
  const guide = await import("../../server/managed/mcp/dialect-guide.mjs");
  assert.match(guide.DIALECT_RULES.join("\n"), /\banimation, frequency\b/);
  const rules = guide.MOTION_RULES.join("\n");
  for (const pattern of [
    /none \(still\), pulse .* continuous/,
    /data flow pulses and every other kind/,
    /slow, medium or fast/,
    /real-time or stream fast, hourly medium, nightly, daily or batch slow, anything else medium/,
    /animated: true means animation: continuous, false means none/,
    /not-for-kind/,
  ])
    assert.match(rules, pattern);
  // DG-333: guide verb write (guide.mjs) serves the rules.
  const tools = readFileSync(
    join(root, "server/managed/mcp/guide.mjs"),
    "utf8",
  );
  assert.match(tools, /motion: MOTION_RULES/);
});

test("resolved motion per flow: kind x schedule x authored style", () => {
  const schedules = {
    "real-time": "fast",
    "Stream via Kafka": "fast",
    hourly: "medium",
    "nightly 02:00": "slow",
    daily: "slow",
    "batch upload": "slow",
    "on demand": "medium",
    "": "medium",
  };
  for (const kind of KINDS)
    for (const [schedule, frequency] of Object.entries(schedules)) {
      assert.deepEqual(
        motion.resolveFlowMotion({ kind, schedule }),
        { animation: kind === "data" ? "pulse" : "none", frequency },
        `${kind} ${schedule}`,
      );
      for (const animation of ["none", "pulse", "continuous"])
        assert.deepEqual(
          motion.resolveFlowMotion({
            kind,
            schedule,
            animation,
            frequency: "slow",
          }),
          { animation, frequency: "slow" },
          `${kind} ${schedule} ${animation}`,
        );
    }
  // The compiled diagram resolves the same way: only the data flow moves by default.
  const result = compileText(
    diagram(
      KINDS.map(
        (kind) => `  - { from: a, to: b, kind: ${kind}, schedule: hourly }\n`,
      ).join(""),
    ),
  );
  assert.equal(result.ok, true);
  assert.deepEqual(
    result.graph.edges.map((e) => motion.flowMotionAttributes(e.data)),
    [{ "data-motion": "pulse", "data-frequency": "medium" }, {}, {}, {}, {}],
  );
});

const track = (over = {}) => ({
  animation: "pulse",
  frequency: "medium",
  direction: "forward",
  length: 400,
  offset: 0,
  ...over,
});
const planAt = (t, time) => {
  const out = new Float32Array(motion.MAX_BEAMS_PER_TRACK * motion.BEAM_STRIDE);
  const count = motion.beamPlan(t, time, out);
  return Array.from({ length: count }, (_, i) => ({
    tail: out[i * 3],
    head: out[i * 3 + 1],
    alpha: out[i * 3 + 2],
  }));
};

test("draw plan: pulse sends one beam per interval, crossing in a time independent of length", () => {
  for (const frequency of ["slow", "medium", "fast"]) {
    const travel = motion.TRAVEL_MS[frequency];
    const interval = motion.PULSE_INTERVAL_MS[frequency];
    assert.ok(travel < interval, frequency);
    for (const length of [60, 600, 6000]) {
      const t = track({ frequency, length });
      assert.equal(planAt(t, 1).length, 1, `${frequency} ${length} leaves`);
      assert.equal(planAt(t, travel - 1).length, 1);
      assert.equal(planAt(t, travel + 1).length, 0, "gone after its travel");
      assert.equal(
        planAt(t, interval - 1).length,
        0,
        "still until the next interval",
      );
      assert.equal(planAt(t, interval + 1).length, 1, "the next beam");
      // Halfway through the travel the beam is halfway along the (normalised) route.
      const [mid] = planAt(t, travel / 2);
      assert.ok(mid.head > mid.tail, "forward: head leads towards the to end");
      assert.ok(Math.abs((mid.head + mid.tail) / 2 - 0.5) < 1e-3, `${length}`);
      assert.ok(Math.abs(mid.alpha - motion.PULSE_ALPHA) < 1e-6);
    }
  }
});

test("draw plan: continuous is a steady, softly breathing stream; back reverses, both goes each way", () => {
  for (const frequency of ["slow", "medium", "fast"]) {
    const t = track({ animation: "continuous", frequency });
    const counts = new Set();
    const alphas = [];
    for (let time = 0; time < 6000; time += 97) {
      const beams = planAt(t, time);
      counts.add(beams.length);
      for (const b of beams) alphas.push(b.alpha);
    }
    const n = motion.STREAM_BEAMS[frequency];
    assert.ok(
      [...counts].every((c) => c >= n - 1 && c <= n),
      `${frequency}: ${[...counts]}`,
    );
    assert.ok(Math.min(...alphas) >= motion.STREAM_ALPHA.low - 1e-6);
    assert.ok(Math.max(...alphas) <= motion.STREAM_ALPHA.high + 1e-6);
    assert.ok(Math.max(...alphas) - Math.min(...alphas) > 0.2, "it breathes");
    assert.ok(Math.max(...alphas) < motion.PULSE_ALPHA, "softer than a pulse");
  }
  const [back] = planAt(track({ direction: "back" }), 900);
  assert.ok(back.head < back.tail, "back: the head leads towards the from end");
  const both = planAt(track({ direction: "both", frequency: "fast" }), 300);
  assert.equal(both.length, 2);
  assert.ok(
    both.some((b) => b.head > b.tail) && both.some((b) => b.head < b.tail),
  );
  const stream = planAt(
    track({ direction: "both", animation: "continuous" }),
    500,
  );
  assert.ok(
    stream.some((b) => b.head > b.tail) && stream.some((b) => b.head < b.tail),
  );
});

/** A recording canvas context: every call by name, with the alpha and paint at the time. */
function recorder() {
  const calls = [];
  const ctx = new Proxy(
    { globalAlpha: 1, strokeStyle: "", fillStyle: "", lineWidth: 1 },
    {
      get(target, name) {
        if (name in target) return target[name];
        return (...args) =>
          calls.push({
            name,
            args,
            alpha: target.globalAlpha,
            stroke: target.strokeStyle,
          });
      },
      set(target, name, value) {
        target[name] = value;
        return true;
      },
    },
  );
  return { ctx, calls };
}

function harness(paths) {
  const globals = [
    "document",
    "window",
    "requestAnimationFrame",
    "cancelAnimationFrame",
    "ResizeObserver",
    "MutationObserver",
    "getComputedStyle",
  ];
  const previous = Object.fromEntries(
    globals.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]),
  );
  const frames = new Map();
  const mutations = [];
  let serial = 0;
  const { ctx, calls } = recorder();
  const canvas = { width: 0, height: 0, style: {}, getContext: () => ctx };
  const sampled = [];
  const pane = {
    getBoundingClientRect: () => ({ width: 800, height: 600 }),
    // Only paths that name a motion are asked for; a still flow is never sampled.
    querySelectorAll: (selector) => {
      assert.match(selector, /\[data-motion\]/);
      return paths.filter((p) => p.dataset.motion);
    },
    addEventListener() {},
    removeEventListener() {},
  };
  Object.assign(globalThis, {
    document: {
      hidden: false,
      documentElement: {},
      addEventListener() {},
      removeEventListener() {},
    },
    window: { devicePixelRatio: 1 },
    requestAnimationFrame: (f) => {
      frames.set(++serial, f);
      return serial;
    },
    cancelAnimationFrame: (id) => frames.delete(id),
    getComputedStyle: (el) => ({
      color: el.style.color === "var(--primary)" ? "rgb(0, 150, 80)" : "black",
    }),
    MutationObserver: class {
      constructor(f) {
        this.callback = f;
        mutations.push(this);
      }
      observe() {}
      disconnect() {}
    },
    ResizeObserver: class {
      observe() {}
      disconnect() {}
    },
  });
  const tick = (t) => {
    const queued = [...frames.values()];
    frames.clear();
    calls.length = 0;
    for (const f of queued) f(t);
  };
  const restore = () => {
    for (const key of globals) {
      if (previous[key]) Object.defineProperty(globalThis, key, previous[key]);
      else delete globalThis[key];
    }
  };
  return { canvas, pane, tick, calls, restore, sampled, mutations };
}

const flowPath = (id, dataset) => ({
  dataset,
  isConnected: true,
  getAttribute: () => `M0 0L400 0 ${id}`,
  getTotalLength: () => 400,
  getPointAtLength: (l) => ({ x: l, y: 0 }),
  closest: () => ({ dataset: { id } }),
});

test("engine draw plan: a gradient beam in the accent along the line, no sprite, still flows untouched", () => {
  const data = flowPath("a->b", {
    kind: "data",
    motion: "pulse",
    frequency: "fast",
    direction: "forward",
  });
  const access = flowPath("u->a", { kind: "access", direction: "forward" });
  const h = harness([data, access]);
  try {
    const dispose = startParticles({
      canvas: h.canvas,
      pane: h.pane,
      viewport: () => [0, 0, 1],
    });
    // Find a frame in which the data flow's beam is on the line.
    let time = 16;
    h.tick(time);
    while (!h.calls.some((c) => c.name === "stroke") && time < 4000)
      h.tick((time += 16));
    const stats = readParticleStats(h.canvas);
    assert.equal(stats.cachedEdges, 1, "only the moving data flow is a track");
    assert.equal(stats.draws, 1, "one pulse beam");
    const names = new Set(h.calls.map((c) => c.name));
    for (const sprite of [
      "arc",
      "fill",
      "fillRect",
      "closePath",
      "translate",
      "rotate",
      "drawImage",
    ])
      assert.equal(names.has(sprite), false, `no sprite: ${sprite}`);
    const strokes = h.calls.filter((c) => c.name === "stroke");
    assert.ok(strokes.length >= 2 && strokes.length <= BEAM_SEGMENTS);
    assert.ok(
      strokes.every((c) => c.stroke === "rgb(0, 150, 80)"),
      "theme accent",
    );
    // Alpha rises towards the head, which leads in the flow's direction (+x here).
    const starts = h.calls.filter((c) => c.name === "moveTo");
    for (let i = 1; i < strokes.length; i++) {
      assert.ok(
        strokes[i].alpha > strokes[i - 1].alpha,
        "fades in towards the head",
      );
      assert.ok(
        starts[i].args[0] > starts[i - 1].args[0],
        "travels from to to",
      );
    }
    // A theme switch repaints in the new accent; back reverses the travel.
    globalThis.getComputedStyle = () => ({ color: "rgb(1, 2, 3)" });
    h.mutations[1].callback();
    data.dataset.direction = "back";
    h.mutations[0].callback();
    let back = [];
    for (let t = time; t < time + 4000 && back.length < 2; t += 16) {
      h.tick(t);
      back = h.calls.filter((c) => c.name === "stroke");
    }
    assert.ok(back.every((c) => c.stroke === "rgb(1, 2, 3)"));
    const backStarts = h.calls.filter((c) => c.name === "moveTo");
    assert.ok(
      backStarts.at(-1).args[0] < backStarts[0].args[0],
      "back: travels from to to from",
    );
    // An authored none (no data-motion) removes the track.
    delete data.dataset.motion;
    h.mutations[0].callback();
    h.tick(time + 5000);
    assert.equal(readParticleStats(h.canvas).cachedEdges, 0);
    assert.equal(h.calls.filter((c) => c.name === "stroke").length, 0);
    dispose();
  } finally {
    h.restore();
  }
});

test("reduced motion and pause stop every beam; the canvas never reaches an export", () => {
  assert.equal(particlesRun(true, { paused: false, reduced: false }), true);
  assert.equal(particlesRun(true, { paused: true, reduced: false }), false);
  assert.equal(particlesRun(true, { paused: false, reduced: true }), false);
  assert.equal(particlesRun(false, { paused: false, reduced: false }), false);
  const { document } = new JSDOM("<!doctype html><body></body>").window;
  const canvas = createParticleCanvas(document);
  assert.equal(canvas.matches('[data-diagram-export="exclude"]'), true);
  assert.equal(canvas.getAttribute("aria-hidden"), "true");
  // The export leaves out exactly that marker (src/io/export.ts LEFT_OUT).
  const exporter = readFileSync(join(root, "src/io/export.ts"), "utf8");
  assert.match(exporter, /\[data-diagram-export="exclude"\]/);
  // The line itself never moves: an animated solid flow keeps a solid line, no march.
  assert.equal(resolveDash("solid", true), undefined);
  const edge = readFileSync(join(root, "src/edges/data-flow-edge.tsx"), "utf8");
  assert.doesNotMatch(edge, /dashdraw/);
});

test("parity: the published view resolves the same motion per flow as the canvas", () => {
  const text = diagram(`  - { from: a, to: b, schedule: real-time }
  - { from: b, to: a, kind: access }
  - { from: a, to: b, kind: request, animation: continuous, frequency: slow }
  - { from: b, to: a, animation: none }
  - { from: a, to: b, animated: true, direction: both }
`);
  const motionOf = (graph) =>
    graph.edges.map((e) => [e.id, motion.flowMotionAttributes(e.data)]);
  const canvas = compileText(text);
  const published = compileText(sanitizePublishedText(text));
  assert.equal(canvas.ok, true);
  assert.equal(published.ok, true);
  assert.deepEqual(motionOf(published.graph), motionOf(canvas.graph));
  assert.deepEqual(
    motionOf(canvas.graph).map(([, m]) => m["data-motion"] ?? "none"),
    ["pulse", "none", "continuous", "none", "continuous"],
  );
});

test("the #edges gallery's moving cases draw the motion their captions name", async () => {
  const { edgeGalleryEdges } = await load("fixtures/edge-gallery.ts");
  for (const edge of edgeGalleryEdges)
    assert.equal(edge.data.animated, undefined, edge.id);
  const drawn = (key) => {
    const edge = edgeGalleryEdges.find((e) => e.id === key);
    assert.ok(edge, key);
    return motion.flowMotionAttributes({
      kind: edge.data.kind,
      schedule: edge.data.schedule,
      animation: edge.data.animation,
      frequency: edge.data.frequency,
      edgeAnimated: edge.animated,
    })["data-motion"];
  };
  assert.equal(drawn("continuous-solid"), "continuous");
  assert.equal(drawn("pulse-dashed"), "pulse");
});

// DG-243 (owner decision 2026-10-25): with no beam, a moving flow draws its line in the accent.
const STILL_DOM = `<!doctype html><body>
  <div class="react-flow" data-flow-motion="still"><svg>
    <g class="react-flow__edge"><path id="moving" data-slot="data-flow-edge" data-motion="pulse" style="stroke: var(--flow-edge)"/></g>
    <g class="react-flow__edge"><path id="still" data-slot="data-flow-edge" style="stroke: var(--flow-edge)"/></g>
    <g class="react-flow__edge"><path id="muted" data-slot="data-flow-edge" data-motion="continuous" data-muted="true" style="stroke: var(--flow-edge-weak)"/></g>
    <g class="react-flow__edge selected"><path id="selected" data-slot="data-flow-edge" data-motion="pulse" style="stroke: var(--ring)"/></g>
  </svg></div></body>`;

test("a still export paints a moving flow --primary and leaves a still flow gray", () => {
  const { document } = new JSDOM(STILL_DOM).window;
  motion.stillFlows(document);
  const stroke = (id) => document.getElementById(id).style.stroke;
  assert.equal(stroke("moving"), "var(--primary)");
  assert.equal(motion.BEAM_COLOR, "var(--primary)");
  assert.equal(stroke("still"), "var(--flow-edge)");
  assert.equal(stroke("muted"), "var(--flow-edge-weak)");
  // The export runs it after the resting look (unselect resets a selected flow's stroke).
  const exporter = readFileSync(join(root, "src/io/export.ts"), "utf8");
  const reset = exporter.indexOf("unselect(stage, options.keepViewState);");
  const still = exporter.indexOf("stillFlows(stage);");
  assert.ok(reset > 0 && still > reset, "stillFlows runs after unselect");
});

test("paused or reduced, the canvas rule paints only moving, unselected, unmuted flows --primary", () => {
  const css = readFileSync(join(root, "src/index.css"), "utf8");
  const accent = /stroke:\s*var\(--primary\)\s*!important/;
  const selectors = [
    ...css.matchAll(
      /([^{}]*\[data-slot="data-flow-edge"\]\[data-motion\][^{}]*)\{([^}]*)\}/g,
    ),
  ]
    .filter((rule) => accent.test(rule[2]))
    .map((rule) => rule[1].replace(/\/\*[\s\S]*?\*\//g, "").trim());
  // One rule for the pause control and data-motion-pref, one under the reduced-motion query.
  assert.equal(selectors.length, 2, JSON.stringify(selectors));
  assert.match(
    css,
    /@media \(prefers-reduced-motion: reduce\)\s*\{\s*:root:not\(\[data-motion-pref="full"\]\)/,
  );
  const { document } = new JSDOM(STILL_DOM).window;
  const painted = (selector) =>
    ["moving", "still", "muted", "selected"].filter((id) =>
      document.getElementById(id).matches(selector),
    );
  assert.deepEqual(painted(selectors[0]), ["moving"]);
  document.querySelector(".react-flow").removeAttribute("data-flow-motion");
  assert.deepEqual(painted(selectors[0]), [], "playing: the line stays gray");
  document.documentElement.setAttribute("data-motion-pref", "reduced");
  assert.deepEqual(painted(selectors[0]), ["moving"]);
  document.documentElement.removeAttribute("data-motion-pref");
  assert.deepEqual(painted(selectors[1]), ["moving"], "OS reduced motion");
  document.documentElement.setAttribute("data-motion-pref", "full");
  assert.deepEqual(painted(selectors[1]), [], "motion opted in");
  // The pause control marks the pane; the layer sets and clears that marker.
  const layer = readFileSync(
    join(root, "src/particles/particle-layer.tsx"),
    "utf8",
  );
  assert.match(layer, /pane\.dataset\.flowMotion = "still"/);
  assert.match(layer, /delete pane\.dataset\.flowMotion/);
});
