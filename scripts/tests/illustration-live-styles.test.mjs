/**
 * DG-476 milestones 1 to 3: a live figure's display (style and hero drawing) and its print frame,
 * on the real reference engine in a stand-in browser and stage (no GPU). Checked:
 * - the engine's query names a shader style only once its file is in (its own loader imports by a
 *   URL the build does not keep), walls under the engine's name, and the page's accent as hex;
 * - a style's file loads once; a failed load answers false and is tried again; line and accent
 *   need no file;
 * - the hero the engine is given: the solid accent for accent, the chosen line hero for line,
 *   none for a shader style;
 * - the print frame's scale: 300 dpi of the plate, its longest side held within 8192 and the
 *   GPU's limit;
 * - the dots file, once in, adds an extension to every figure on the page that writes its own
 *   accent tones over the plate's; a line figure mounted before and one mounted after keep
 *   Atlas's tones (the fix: Atlas puts its tones back and paints again);
 * - a figure in a shader style draws in it once its file is in, and in line when it failed;
 * - print (the runtime): a shader figure's frame goes into the plate on beforeprint and leaves on
 *   afterprint; a line figure prints its still; a frame over the budget is printed as it is and
 *   announced; a frame that cannot be drawn leaves the still and is announced.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import YAML from "yaml";
import { TOKENS } from "../../src/illustration/kit/tokens.mjs";
import { loadLiveFigures } from "../../src/illustration/live/load.mjs";
import { startLiveFigure } from "../../src/illustration/live/runtime.mjs";
import { installDom, stageMaker } from "./helpers/live-figure-dom.mjs";

const MODELS = new URL(
  "../../src/illustration/figure/models/",
  import.meta.url,
);
const model = (name) =>
  YAML.parse(readFileSync(new URL(`${name}.figure.yaml`, MODELS), "utf8"))
    .figure;
const tokens = Object.fromEntries(TOKENS.map((t) => [t, `rgb(1, 2, 3)`]));

async function setup(t) {
  const dom = installDom();
  const mounted = [];
  t.after(() => {
    for (const m of mounted) m.dispose();
    dom.restore();
  });
  const stages = stageMaker();
  const lib = await loadLiveFigures();
  const plate = () => {
    const el = document.createElement("div");
    document.body.appendChild(el);
    return el;
  };
  const mount = (el, extra = {}) => {
    const m = lib.mountLiveFigure(el, model("line-compute-store"), {
      tokens,
      theme: "light",
      createStage: stages.make,
      ...extra,
    });
    if (m.ok) mounted.push(m);
    return m;
  };
  return { lib, stages, mount, plate };
}

// first: the loads below are the module's, for the whole file
test("a shader style whose file is not in draws in line", async (t) => {
  const { mount, plate } = await setup(t);
  const el = plate();
  const m = mount(el, { display: { style: "pencil" } });
  assert.ok(m.ok);
  assert.equal(m.style, "line");
  assert.equal(el.dataset.style, "lineart");
});

test("the engine's query names a loaded shader style only, and the accent as hex", async () => {
  const { engineQuery, loadFigureStyle } = await loadLiveFigures();
  assert.equal(engineQuery({ style: "pencil" }), "", "not loaded: no style");
  assert.equal(engineQuery({ style: "line" }), "");
  assert.equal(engineQuery({ style: "accent" }), "");
  assert.equal(engineQuery({ brand: "#12abef" }), "brand=%2312abef");
  assert.equal(engineQuery({ brand: "rgba(1, 2, 3, 0.5)" }), "");
  assert.equal(
    await loadFigureStyle("walls", { walls: async () => ({}) }),
    true,
  );
  assert.equal(engineQuery({ style: "walls" }), "style=readout");
});

test("a style's file loads once; a failed load answers false and is tried again", async () => {
  const { loadFigureStyle, figureStyleReady } = await loadLiveFigures();
  let calls = 0;
  const failing = {
    dots: async () => {
      calls += 1;
      throw new Error("offline");
    },
  };
  const warn = console.warn;
  console.warn = () => {};
  try {
    assert.equal(await loadFigureStyle("dots", failing), false);
    assert.equal(figureStyleReady("dots"), false);
    assert.equal(await loadFigureStyle("dots", failing), false);
    assert.equal(calls, 2, "a failed load is forgotten");
  } finally {
    console.warn = warn;
  }
  let loads = 0;
  const once = { pencil: async () => (loads += 1) };
  await Promise.all([
    loadFigureStyle("pencil", once),
    loadFigureStyle("pencil", once),
  ]);
  assert.equal(loads, 1);
  assert.equal(await loadFigureStyle("line", {}), true);
  assert.equal(await loadFigureStyle("accent", {}), true);
  assert.equal(figureStyleReady("accent"), true);
});

test("the hero the engine is given follows the display", async () => {
  const { displayHero } = await loadLiveFigures();
  assert.equal(displayHero(undefined), undefined);
  assert.equal(displayHero({ style: "line", hero: "accent-line" }), undefined);
  assert.equal(displayHero({ style: "line", hero: "dark-line" }), "dark-line");
  assert.equal(displayHero({ style: "accent" }), "solid-accent");
  assert.equal(displayHero({ style: "dots", hero: "dark-line" }), undefined);
  assert.equal(displayHero({ style: "walls" }, "dark-line"), "dark-line");
});

test("the print frame is 300 dpi of the plate, its longest side within the cap", async () => {
  const { printScale, PRINT_BUDGET_BYTES } = await loadLiveFigures();
  assert.equal(printScale(600, 480), 300 / 96);
  assert.equal(printScale(4000, 3200), 8192 / 4000);
  assert.equal(printScale(4000, 3200, 4096), 4096 / 4000);
  assert.equal(printScale(400, 320, 16384), 300 / 96, "never above 300 dpi");
  assert.equal(PRINT_BUDGET_BYTES, 50 * 1024 * 1024);
});

test("after the dots file is in, line figures keep Atlas's tones", async (t) => {
  const { lib, mount, plate } = await setup(t);
  const before = plate();
  const a = mount(before);
  assert.ok(a.ok);
  assert.equal(before.style.getPropertyValue("--glow-alpha"), "0");
  assert.equal(await lib.loadFigureStyle("dots"), true, "the real dots file");
  // the add-on's extension attached to the figure already up and repainted it
  assert.equal(
    before.style.getPropertyValue("--glow-alpha"),
    "0",
    "a figure up before the load keeps Atlas's glow",
  );
  const after = plate();
  const b = mount(after);
  assert.ok(b.ok);
  assert.equal(
    after.style.getPropertyValue("--glow-alpha"),
    "0",
    "a figure mounted after the load keeps Atlas's glow",
  );
  b.retheme(tokens, "dark");
  assert.equal(
    after.style.getPropertyValue("--glow-alpha"),
    "0",
    "a retheme keeps Atlas's glow",
  );
  const dots = plate();
  const c = mount(dots, { display: { style: "dots" } });
  assert.ok(c.ok);
  assert.equal(c.style, "dots");
  assert.equal(dots.dataset.style, "dots", "the engine draws in dots");
  assert.equal(b.style, "line");
});

/**
 * The runtime's print swap, on the real engine with the figure's print frame stood in (the stand-in
 * stage has no GPU): a figure drawn as `style` whose `printFrame` reports `bytes` as its PNG size.
 */
async function startForPrint(t, { style, bytes = 1024, fails = false }) {
  const dom = installDom();
  const handles = [];
  t.after(() => {
    for (const h of handles) h.dispose();
    dom.restore();
  });
  document.defaultView = globalThis;
  const stages = stageMaker();
  const lib = await loadLiveFigures();
  const frames = [];
  const load = async () => ({
    ...lib,
    mountLiveFigure(el, figure, options) {
      const made = lib.mountLiveFigure(el, figure, options);
      if (!made.ok) return made;
      return {
        ...made,
        style,
        printFrame(into) {
          if (fails) throw new Error("context lost");
          into.toBlob = (done) => done({ size: bytes });
          frames.push(into);
          return { canvas: into, width: 1875, height: 1500, scale: 300 / 96 };
        },
      };
    },
  });
  const el = document.createElement("div");
  el.appendChild(document.createElement("svg"));
  document.body.appendChild(el);
  const said = [];
  const reports = [];
  const h = startLiveFigure(el, model("line-compute-store"), {
    tokens,
    theme: "light",
    createStage: stages.make,
    load,
    announce: (text) => said.push(text),
    onPrintFrame: (report) => reports.push(report),
  });
  handles.push(h);
  assert.equal(await h.ready, "live");
  const printFrame = () =>
    el.children.find((c) => c.hasAttribute?.("data-print-frame"));
  return { el, said, reports, frames, printFrame };
}

test("print: a shader figure is swapped for its frame before printing, and back after", async (t) => {
  const f = await startForPrint(t, { style: "dots" });
  dispatchEvent({ type: "beforeprint" });
  assert.equal(f.frames.length, 1, "the frame is drawn in beforeprint");
  assert.ok(f.printFrame(), "the frame is in the plate");
  assert.equal(f.printFrame().getAttribute("aria-hidden"), "true");
  assert.equal(f.el.dataset.printFrame, "drawn");
  assert.deepEqual(f.reports, [
    { state: "drawn", bytes: 1024, width: 1875, height: 1500, scale: 300 / 96 },
  ]);
  assert.deepEqual(f.said, [], "a frame within the budget is not announced");
  dispatchEvent({ type: "beforeprint" });
  assert.equal(
    f.el.children.filter((c) => c.hasAttribute?.("data-print-frame")).length,
    1,
    "a second print replaces the frame",
  );
  dispatchEvent({ type: "afterprint" });
  assert.equal(f.printFrame(), undefined, "afterprint drops the frame");
  assert.equal(f.el.dataset.printFrame, undefined);
});

test("print: a line figure prints its still, with no frame", async (t) => {
  const f = await startForPrint(t, { style: "line" });
  dispatchEvent({ type: "beforeprint" });
  assert.equal(f.frames.length, 0);
  assert.equal(f.printFrame(), undefined);
  assert.equal(f.el.dataset.printFrame, undefined);
});

test("print: a frame over the budget is printed as it is and reported", async (t) => {
  const bytes = 60 * 1024 * 1024;
  const f = await startForPrint(t, { style: "walls", bytes });
  dispatchEvent({ type: "beforeprint" });
  assert.ok(f.printFrame(), "never reduced: the frame stays");
  assert.equal(f.el.dataset.printFrame, "over-budget");
  assert.equal(f.reports[0].state, "over-budget");
  assert.equal(f.reports[0].bytes, bytes);
  assert.match(f.said.join(" "), /60 MB, over the 50 MB budget/);
});

test("print: a frame that cannot be drawn leaves the still and is reported", async (t) => {
  const f = await startForPrint(t, { style: "pencil", fails: true });
  dispatchEvent({ type: "beforeprint" });
  assert.equal(f.printFrame(), undefined);
  assert.equal(f.el.dataset.printFrame, "failed");
  assert.equal(f.reports[0].state, "failed");
  assert.match(f.said.join(" "), /could not be drawn for print/);
});
