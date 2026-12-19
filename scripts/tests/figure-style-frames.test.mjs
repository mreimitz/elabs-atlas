/**
 * DG-476 slice 2 (lead calls 2026-12-19): a shader-style figure (dots, pencil, walls) in a
 * document or story embed shows the engine's frame, drawn once into the off-screen picture at
 * the request's density, one frame at a time per page, on one stage (one WebGL context) at most.
 * A frame that cannot be drawn leaves the line still; the note saying so is for paper only, and
 * the render service logs one line per such frame.
 *
 * - `frameScale`: the density, capped so the frame's longest side stays within the limit.
 * - `figureDensity`, `densityKey`, `figureKey`: a density of 1 adds no key segment.
 * - `drawEngineFrames` (fake engine): frames drawn and placed in order, at most one mount and one
 *   held stage at a time across concurrent batches, failure leaves the still, over the budget is
 *   placed and reported, an aborted batch rejects.
 * - `frameNote`, `frameLogNotes`, `noteFigureStyles`, `figureStyleNotes`: the note names the
 *   style only, and the log carries only known words.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  frameScale,
  printScale,
  PRINT_MAX_SIDE,
} from "../../src/illustration/live/print-scale.mjs";
import { figureStyleNotes } from "../../services/render/service.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const renderer = await load("src/managed/figures/figure-renderer.ts");
const frames = await load("src/managed/figures/engine-frames.ts");
const notes = await load("src/managed/figures/frame-note.ts");
const signal = await load("src/story-player/print/render-signal.ts");

test("frameScale: the density, capped so the longest side stays within the limit", () => {
  assert.equal(frameScale(400, 300, 2), 2);
  assert.equal(frameScale(400, 300, 300 / 96), 300 / 96);
  assert.equal(frameScale(400, 300, Number.NaN), 1);
  assert.equal(frameScale(400, 300, -1), 1);
  assert.equal(frameScale(4000, 1000, 4), PRINT_MAX_SIDE / 4000);
  // a smaller renderbuffer limit wins
  assert.equal(frameScale(1000, 500, 4, 2048), 2048 / 1000);
  // print keeps its 300 dpi rule
  assert.equal(printScale(400, 300), 300 / 96);
});

test("figureDensity and densityKey: 1 to 4, two decimals; no segment at 1", () => {
  assert.equal(renderer.figureDensity(undefined), 1);
  assert.equal(renderer.figureDensity(0.5), 1);
  assert.equal(renderer.figureDensity(9), 4);
  assert.equal(renderer.figureDensity(300 / 96), 3.13);
  assert.equal(renderer.densityKey(1), "");
  assert.equal(renderer.densityKey(2), "px:2");
  assert.equal(renderer.PAPER_DENSITY, 300 / 96);
  const request = {
    part: { documentId: "d", revisionId: "r", publicationId: null },
    lens: "technical",
  };
  const plain = renderer.figureKey(request, "light");
  assert.equal(renderer.figureKey({ ...request, density: 1 }, "light"), plain);
  const dense = renderer.figureKey({ ...request, density: 2 }, "light");
  assert.notEqual(dense, plain);
  assert.ok(dense.includes("px:2"));
});

test("renderer: a picture with no engine frame is drawn once for every density", async () => {
  const draws = [];
  let n = 0;
  const make = (framed) =>
    renderer.createFigureRenderer({
      load: async () => ({ kind: "source" }),
      draw: async (_source, request) => {
        draws.push(request.density);
        return {
          svg: `<svg/>`,
          width: 10,
          height: 5,
          ...(framed ? { frames: [{ style: "dots", state: "drawn" }] } : {}),
        };
      },
      theme: () => "light",
      createUrl: () => `blob:fake-${(n += 1)}`,
      revokeUrl: () => {},
    });
  const request = (density) => ({
    part: { documentId: "d", revisionId: "r", publicationId: null },
    lens: "technical",
    ...(density === undefined ? {} : { density }),
  });
  const plain = make(false);
  const screen = await plain.render(request());
  assert.equal(plain.peek(request(renderer.PAPER_DENSITY)), screen);
  assert.equal(await plain.render(request(2)), screen);
  assert.deepEqual(draws, [1], "drawn once, at the screen's density");
  // drawn first on paper, a plain picture serves the screen too
  draws.length = 0;
  const paperFirst = make(false);
  const paper = await paperFirst.render(request(renderer.PAPER_DENSITY));
  assert.equal(await paperFirst.render(request(1)), paper);
  assert.deepEqual(draws, [3.13]);
  // a picture with a frame is drawn again at another density
  draws.length = 0;
  const framed = make(true);
  const one = await framed.render(request(1));
  assert.equal(framed.peek(request(2)), undefined);
  const two = await framed.render(request(2));
  assert.notEqual(two, one);
  assert.equal(framed.peek(request(2)), two);
  assert.equal(framed.peek(request(1)), one);
  assert.deepEqual(draws, [1, 2]);
});

/** A container and a still, enough of the DOM for `drawEngineFrames` to place a frame. */
function entry(style, name = style) {
  const placed = [];
  const container = {
    name,
    placed,
    style: { position: "" },
    ownerDocument: {
      createElement: () => ({
        src: "",
        alt: "",
        dataset: {},
        style: {},
        attributes: {},
        setAttribute(key, value) {
          this.attributes[key] = value;
        },
      }),
    },
    append(child) {
      placed.push(child);
    },
  };
  const still = {
    ownerDocument: { defaultView: null },
    style: { visibility: "", getPropertyValue: () => "" },
  };
  return {
    container,
    still,
    model: { name },
    display: { style, hero: "accent-line" },
    dark: false,
  };
}

/** A fake engine: counts live mounts and held stages, logs what happened in order. */
function fakeEngine({
  budget = 50 * 1024 * 1024,
  bytes = 300,
  refuse = [],
  unloaded = [],
  fallsBack = [],
  throws = [],
} = {}) {
  const state = { mounts: 0, maxMounts: 0, held: 0, maxHeld: 0, log: [] };
  const engine = {
    PRINT_BUDGET_BYTES: budget,
    async loadFigureStyle(style) {
      await Promise.resolve();
      return !unloaded.includes(style);
    },
    holdStage() {
      state.held += 1;
      state.maxHeld = Math.max(state.maxHeld, state.held);
      state.log.push("hold");
      return () => {
        state.held -= 1;
        state.log.push("release");
      };
    },
    mountLiveFigure(el, figure, options) {
      if (refuse.includes(figure.name)) return { ok: false };
      state.mounts += 1;
      state.maxMounts = Math.max(state.maxMounts, state.mounts);
      state.log.push(`mount ${figure.name}`);
      assert.equal(options.reduced, true);
      assert.equal(options.intro, "none");
      return {
        ok: true,
        style: fallsBack.includes(figure.name) ? "line" : options.display.style,
        printFrame(_into, density) {
          if (throws.includes(figure.name)) throw new Error("context lost");
          state.log.push(`frame ${figure.name} @${density}`);
          const canvas = {
            width: 10,
            height: 5,
            toDataURL: () =>
              `data:image/png;base64,${"A".repeat(Math.ceil((bytes * 4) / 3))}`,
          };
          return { canvas, width: 10 * density, height: 5 * density };
        },
        dispose() {
          state.mounts -= 1;
          state.log.push(`dispose ${figure.name}`);
        },
      };
    },
  };
  return { engine, state, load: async () => engine };
}

const live = () => new AbortController().signal;

test("drawEngineFrames: each frame drawn at the density and laid over its still, in order", async () => {
  const { state, load: engine } = fakeEngine();
  const entries = [
    entry("dots", "a"),
    entry("pencil", "b"),
    entry("walls", "c"),
  ];
  const reports = await frames.drawEngineFrames(entries, {
    density: 2,
    signal: live(),
    engine,
  });
  assert.deepEqual(
    reports.map((r) => [r.style, r.state, r.width, r.height]),
    [
      ["dots", "drawn", 20, 10],
      ["pencil", "drawn", 20, 10],
      ["walls", "drawn", 20, 10],
    ],
  );
  for (const one of entries) {
    assert.equal(one.container.placed.length, 1);
    const image = one.container.placed[0];
    assert.ok(image.src.startsWith("data:image/png;base64,"));
    assert.equal(image.dataset.engineFrame, one.display.style);
    assert.equal(image.attributes["aria-hidden"], "true");
    assert.equal(one.still.style.visibility, "hidden");
  }
  assert.equal(state.maxMounts, 1, "one live figure at a time");
  assert.equal(state.maxHeld, 1, "one stage for the batch");
  assert.equal(state.held, 0, "the stage is let go after the batch");
  assert.deepEqual(state.log, [
    "mount a",
    "hold",
    "frame a @2",
    "dispose a",
    "mount b",
    "frame b @2",
    "dispose b",
    "mount c",
    "frame c @2",
    "dispose c",
    "release",
  ]);
});

test("drawEngineFrames: concurrent pictures on a page take turns, one stage at a time", async () => {
  const { state, load: engine } = fakeEngine();
  const batches = [0, 1, 2, 3].map((n) =>
    frames.drawEngineFrames(
      [entry("dots", `${n}a`), entry("pencil", `${n}b`)],
      {
        density: 1,
        signal: live(),
        engine,
      },
    ),
  );
  const all = await Promise.all(batches);
  assert.ok(all.flat().every((r) => r.state === "drawn"));
  assert.equal(state.maxMounts, 1);
  assert.equal(state.maxHeld, 1, "never two stages (WebGL contexts) at once");
  // each batch finishes (its stage let go) before the next mounts
  const order = state.log.filter(
    (step) => step.startsWith("mount") || step === "release",
  );
  assert.deepEqual(order, [
    "mount 0a",
    "mount 0b",
    "release",
    "mount 1a",
    "mount 1b",
    "release",
    "mount 2a",
    "mount 2b",
    "release",
    "mount 3a",
    "mount 3b",
    "release",
  ]);
});

test("drawEngineFrames: a frame that cannot be drawn leaves the still and is reported failed", async () => {
  const { state, load: engine } = fakeEngine({
    refuse: ["no-webgl"],
    unloaded: ["walls"],
    fallsBack: ["fell"],
    throws: ["lost"],
  });
  const entries = [
    entry("dots", "no-webgl"),
    entry("walls", "unloaded"),
    entry("pencil", "fell"),
    entry("dots", "lost"),
    entry("pencil", "fine"),
  ];
  const reports = await frames.drawEngineFrames(entries, {
    density: 1,
    signal: live(),
    engine,
  });
  assert.deepEqual(
    reports.map((r) => r.state),
    ["failed", "failed", "failed", "failed", "drawn"],
  );
  for (const one of entries.slice(0, 4)) {
    assert.equal(one.container.placed.length, 0, `${one.model.name}: no frame`);
    assert.equal(
      one.still.style.visibility,
      "",
      `${one.model.name}: still shown`,
    );
  }
  assert.equal(state.mounts, 0, "every mount let go");
  assert.equal(state.held, 0);
});

test("drawEngineFrames: an engine that does not load reports every frame failed", async () => {
  const entries = [entry("dots"), entry("pencil")];
  const reports = await frames.drawEngineFrames(entries, {
    density: 1,
    signal: live(),
    engine: async () => {
      throw new Error("no module");
    },
  });
  assert.deepEqual(reports, [
    { style: "dots", state: "failed" },
    { style: "pencil", state: "failed" },
  ]);
  assert.ok(entries.every((one) => one.container.placed.length === 0));
});

test("drawEngineFrames: a frame over the budget is placed as it is and reported", async () => {
  const { load: engine } = fakeEngine({ budget: 100, bytes: 300 });
  const one = entry("pencil");
  const [report] = await frames.drawEngineFrames([one], {
    density: 1,
    signal: live(),
    engine,
  });
  assert.equal(report.state, "over-budget");
  assert.ok(report.bytes > 100);
  assert.equal(one.container.placed.length, 1, "placed, never reduced");
});

test("drawEngineFrames: an aborted picture rejects and lets the stage go", async () => {
  const { state, load: engine } = fakeEngine();
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    frames.drawEngineFrames([entry("dots")], {
      density: 1,
      signal: controller.signal,
      engine,
    }),
    { name: "AbortError" },
  );
  assert.equal(state.held, 0);
  // no entries: nothing loads, nothing is drawn
  assert.deepEqual(
    await frames.drawEngineFrames([], { density: 1, signal: live(), engine }),
    [],
  );
});

test("createFrameRegistry: entries in the order they came; a removed one is gone", () => {
  const registry = frames.createFrameRegistry();
  const a = entry("dots", "a");
  const b = entry("pencil", "b");
  const removeA = registry.add(a);
  registry.add(b);
  assert.deepEqual(registry.entries(), [a, b]);
  removeA();
  assert.deepEqual(registry.entries(), [b]);
});

test("dataUrlBytes: the PNG's size from its base64 body", () => {
  assert.equal(frames.dataUrlBytes("data:image/png;base64,AAAA"), 3);
  assert.equal(frames.dataUrlBytes("data:image/png;base64,AAA="), 2);
  assert.equal(frames.dataUrlBytes("data:image/png;base64,AA=="), 1);
});

test("frameNote: names the style, never the cause; none when every frame was drawn", () => {
  assert.equal(notes.frameNote(undefined), null);
  assert.equal(notes.frameNote([{ style: "dots", state: "drawn" }]), null);
  assert.equal(
    notes.frameNote([{ style: "pencil", state: "failed" }]),
    "Shown as a line drawing instead of the Pencil style.",
  );
  assert.equal(
    notes.frameNote([{ style: "walls", state: "over-budget", bytes: 9 }]),
    "The Walls style makes a large image here.",
  );
  // one sentence per style and outcome
  assert.equal(
    notes.frameNote([
      { style: "dots", state: "failed" },
      { style: "dots", state: "failed" },
    ]),
    "Shown as a line drawing instead of the Dots style.",
  );
  const said = notes.frameNote([{ style: "dots", state: "failed" }]);
  assert.doesNotMatch(said, /webgl|error|fail/i);
  // an unknown style is not named
  assert.equal(notes.frameNote([{ style: "<b>", state: "failed" }]), null);
});

test("frameLogNotes: one note per frame not drawn, with a fixed reason word", () => {
  assert.deepEqual(
    notes.frameLogNotes("doc-1", [
      { style: "dots", state: "drawn" },
      { style: "pencil", state: "failed" },
      { style: "walls", state: "over-budget", bytes: 60 },
    ]),
    [
      { figure: "doc-1", style: "pencil", reason: "draw-failed" },
      { figure: "doc-1", style: "walls", reason: "over-50MB" },
    ],
  );
  assert.deepEqual(notes.frameLogNotes("doc-1", undefined), []);
});

test("noteFigureStyles: the page offers its notes to the render service, bounded", () => {
  const dataset = {};
  globalThis.document = { documentElement: { dataset } };
  try {
    signal.noteFigureStyles([]);
    assert.equal(dataset.renderFigureNotes, undefined);
    signal.noteFigureStyles([
      { figure: "doc-1", style: "pencil", reason: "draw-failed", extra: "x" },
    ]);
    signal.noteFigureStyles([
      { figure: "doc-2", style: "dots", reason: "over-50MB" },
    ]);
    assert.deepEqual(JSON.parse(dataset.renderFigureNotes), [
      { figure: "doc-1", style: "pencil", reason: "draw-failed" },
      { figure: "doc-2", style: "dots", reason: "over-50MB" },
    ]);
    signal.noteFigureStyles(
      Array.from({ length: 40 }, () => ({
        figure: "doc-3",
        style: "dots",
        reason: "draw-failed",
      })),
    );
    assert.equal(
      JSON.parse(dataset.renderFigureNotes).length,
      signal.MAX_FIGURE_NOTES,
    );
    signal.clearRenderState();
    assert.equal(dataset.renderFigureNotes, undefined);
  } finally {
    delete globalThis.document;
  }
});

test("figureStyleNotes: the service keeps only known words and id-shaped figures", () => {
  assert.deepEqual(figureStyleNotes(""), []);
  assert.deepEqual(figureStyleNotes("not json"), []);
  assert.deepEqual(figureStyleNotes('{"figure":"a"}'), []);
  assert.deepEqual(
    figureStyleNotes(
      JSON.stringify([
        {
          figure: "3f2a-b",
          style: "pencil",
          reason: "draw-failed",
          text: "secret",
        },
        { figure: "x y", style: "dots", reason: "draw-failed" },
        { figure: "a", style: "line", reason: "draw-failed" },
        { figure: "a", style: "dots", reason: "because" },
        { figure: "b", style: "walls", reason: "over-50MB" },
      ]),
    ),
    [
      { figure: "3f2a-b", style: "pencil", reason: "draw-failed" },
      { figure: "b", style: "walls", reason: "over-50MB" },
    ],
  );
  const many = JSON.stringify(
    Array.from({ length: 50 }, () => ({
      figure: "a",
      style: "dots",
      reason: "draw-failed",
    })),
  );
  assert.equal(figureStyleNotes(many).length, 20);
  assert.deepEqual(figureStyleNotes("x".repeat(9000)), []);
});
