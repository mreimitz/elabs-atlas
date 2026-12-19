/**
 * DG-476 slice 3 (lead decision 2026-12-19, option A): the offline page carries the frames of its
 * figures in a shader style, drawn at publish time at paper density, within a 20 MB page budget
 * and the 50 MB frame cap.
 *
 * - `FrameBudget`: frames taken in reading order until the budget is used; every later one is left
 *   out, whatever its size; a failed or over-cap frame is left out with its reason; one per key.
 * - `validateFigureFrames` / `readFigureFrames`: only PNG data URLs under well-formed keys, within
 *   the cap and the budget; the viewer reads an invalid set as none.
 * - `viewerHtml`: the frames go in their own JSON element, outside the snapshot, under the same
 *   policy and the same one script; a page without frames is written as before; a bad set is
 *   refused.
 * - `publishFigureFrames` (a stand-in stage): reading order, paper density, a line or accent
 *   figure never drawn and adding nothing, a failed draw left out, a page over 20 MB kept within
 *   it with every figure past it left out (never drawn).
 * - `framesLeftOutText`: the author's count, with its reasons.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { PRINT_BUDGET_BYTES } from "../../src/illustration/live/print-scale.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const FIGURE_TEXT = readFileSync(
  resolve(root, "src/illustration/figure/models/line-crate.figure.yaml"),
  "utf8",
);
const MARK = "{ face: front, rrect: [-24, 16, 24, 34], r: 2 }";
/**
 * The fixture in `style`, titled `title`; the label plate's corner radius set from the title's
 * first letter, so each title is its own figure (its own model, its own frame key).
 */
const styled = (style, title = style) => {
  let text = FIGURE_TEXT.replace(/^title: .*$/m, `title: ${title}`).replace(
    MARK,
    MARK.replace("r: 2", `r: ${1 + (title.charCodeAt(0) % 5)}`),
  );
  if (style !== "line")
    text = text.replace(/^figure:/m, `display:\n  style: ${style}\nfigure:`);
  return text;
};
/** The title of each compiled document, for the stand-in stage. */
const titles = new WeakMap();
const compile = (path, text) => {
  const compiled = M.compileText(text);
  titles.set(compiled, text.match(/^title: (.*)$/m)[1]);
  return compiled;
};
const MB = 1024 * 1024;
/** A PNG data URL whose file is `bytes` long (a multiple of 3). */
const png = (bytes) =>
  `data:image/png;base64,${"A".repeat(Math.ceil(bytes / 3) * 4)}`;
const TEMPLATE = { code: "console.log('viewer')", css: "body{}" };

let M;
before(async () => {
  M = (
    await runnerImport("virtual:offline-figure-frames-test", {
      root,
      configFile: false,
      logLevel: "error",
      plugins: [
        atlasPack(),
        {
          name: "entry",
          enforce: "pre",
          resolveId(id) {
            if (id === "virtual:offline-figure-frames-test")
              return "\0offline-figure-frames-test";
            return null;
          },
          load(id) {
            if (id !== "\0offline-figure-frames-test") return null;
            return [
              `export * from "${root}src/viewer/figure-frames.ts";`,
              `export { publishFigureFrames, shaderFigureKeys } from "${root}src/io/publish-figure-frames.ts";`,
              `export { viewerHtml } from "${root}src/viewer/html.ts";`,
              `export { createViewerSnapshot } from "${root}src/viewer/create-snapshot.ts";`,
              `export { compileText } from "${root}src/state/compile-text.ts";`,
              `export { PAPER_DENSITY } from "${root}src/managed/figures/figure-renderer.ts";`,
            ].join("\n");
          },
        },
      ],
    })
  ).module;
});

/** A page snapshot as the publisher makes it, of one document. */
const pageSnapshot = (text) =>
  M.createViewerSnapshot({
    text,
    theme: "light",
    catalog: [],
    iconNames: new Set(),
    loadDocument: async () => {
      throw Error("Missing");
    },
    loadIcon: async () => {
      throw Error("Missing");
    },
  });

const snapshotOf = (documents, root = Object.keys(documents)[0]) => ({
  version: 1,
  root,
  theme: "light",
  style: {},
  documents,
  catalog: [],
  icons: {},
});

/**
 * A stand-in for the figure stage: announces each figure of the compiled document, draws what
 * `select` keeps as `outcome(style, title)` says, and records every call.
 */
function stage(outcome) {
  const calls = [];
  const draw = async (compiled, look, signal, { select, onFrame }) => {
    const title = titles.get(compiled);
    const entries = compiled.graph.nodes
      .filter((node) => node.type === "illustration/figure")
      .map((node) => ({
        model: node.data.illustration.figure.model,
        display: node.data.illustration.figure.display,
      }));
    const chosen = select(entries);
    calls.push({ title, density: look.density, theme: look.theme });
    return chosen.map((entry) => {
      const result = outcome(entry.display.style, title);
      if (result === "failed")
        return {
          entry,
          report: { style: entry.display.style, state: "failed" },
        };
      onFrame(entry, result);
      return { entry, report: { style: entry.display.style, state: "drawn" } };
    });
  };
  return { calls, draw };
}

const signal = new AbortController().signal;

test("the frame cap is the engine's own per-frame budget; the page budget is 20 MB", () => {
  assert.equal(M.FIGURE_FRAME_CAP, PRINT_BUDGET_BYTES);
  assert.equal(M.FIGURE_FRAME_PAGE_BUDGET, 20 * MB);
});

test("figureFrameKey: the same model and display give the same key, another style another", () => {
  const model = { a: 1, parts: [{ id: "x" }] };
  const a = M.figureFrameKey(model, { style: "dots", hero: "accent-line" });
  assert.match(a, /^f[0-9a-f]{14}$/);
  assert.equal(
    a,
    M.figureFrameKey(structuredClone(model), {
      style: "dots",
      hero: "accent-line",
    }),
  );
  assert.notEqual(
    a,
    M.figureFrameKey(model, { style: "pencil", hero: "accent-line" }),
  );
});

test("FrameBudget: reading order until the budget is used; every later frame left out, whatever its size", () => {
  const budget = new M.FrameBudget(1000, 600);
  assert.equal(
    budget.offer({ key: "fa", state: "drawn", url: png(450) }),
    null,
  );
  assert.equal(
    budget.offer({ key: "fb", state: "drawn", url: png(900) }),
    "over-50MB",
  );
  assert.equal(budget.offer({ key: "fc", state: "failed" }), "draw-failed");
  assert.equal(
    budget.offer({ key: "fd", state: "drawn", url: png(450) }),
    null,
  );
  assert.equal(budget.exhausted, false);
  // 900 + 300 > 1000: the budget is used, and a small frame after it is left out too
  assert.equal(
    budget.offer({ key: "fe", state: "drawn", url: png(300) }),
    "over-page-budget",
  );
  assert.equal(budget.exhausted, true);
  assert.equal(
    budget.offer({ key: "ff", state: "drawn", url: png(3) }),
    "over-page-budget",
  );
  budget.skip("fg");
  // one per key: an offered key again changes nothing
  assert.equal(
    budget.offer({ key: "fa", state: "drawn", url: png(450) }),
    null,
  );
  budget.skip("fa");
  assert.deepEqual(Object.keys(budget.frames), ["fa", "fd"]);
  assert.deepEqual(budget.leftOut(), {
    count: 5,
    reasons: { "over-50MB": 1, "draw-failed": 1, "over-page-budget": 3 },
  });
  // not a PNG data URL: a failed frame
  const other = new M.FrameBudget();
  assert.equal(
    other.offer({
      key: "fa",
      state: "drawn",
      url: "data:image/svg+xml,<svg/>",
    }),
    "draw-failed",
  );
});

test("validateFigureFrames and readFigureFrames: PNG data URLs under keys, within cap and budget", () => {
  const key = M.figureFrameKey({}, {});
  M.validateFigureFrames({});
  M.validateFigureFrames({ [key]: png(30) });
  for (const bad of [
    null,
    [],
    "x",
    { "../x": png(3) },
    { [key]: "data:image/svg+xml;base64,AAAA" },
    { [key]: "data:image/png;base64,<script>" },
    { [key]: 7 },
    Object.assign(Object.create({ polluted: true }), { [key]: png(3) }),
  ])
    assert.throws(() => M.validateFigureFrames(bad), /figure frames/);
  assert.throws(
    () => M.validateFigureFrames({ [key]: png(30) }, 1000, 20),
    /over the size/,
  );
  assert.throws(
    () =>
      M.validateFigureFrames(
        { [key]: png(600), [M.figureFrameKey(1, 1)]: png(600) },
        1000,
        900,
      ),
    /over its budget/,
  );
  const page = (text) => ({
    getElementById: (id) =>
      id === M.FIGURE_FRAMES_ELEMENT && text !== null
        ? { textContent: text }
        : null,
  });
  assert.equal(M.readFigureFrames(page(null)).size, 0);
  assert.equal(M.readFigureFrames(page("{nope")).size, 0);
  assert.equal(
    M.readFigureFrames(page(JSON.stringify({ [key]: "javascript:1" }))).size,
    0,
  );
  assert.equal(
    M.readFigureFrames(page(JSON.stringify({ [key]: png(30) }))).get(key),
    png(30),
  );
});

test("viewerHtml: frames in their own JSON element, same policy and one script; none, as before; a bad set refused", async () => {
  const snapshot = await pageSnapshot(styled("dots"));
  const before = await M.viewerHtml(snapshot, TEMPLATE, "Title");
  assert.equal(
    await M.viewerHtml(snapshot, TEMPLATE, "Title", undefined, {}),
    before,
  );
  const key = M.figureFrameKey({}, {});
  const html = await M.viewerHtml(snapshot, TEMPLATE, "Title", undefined, {
    [key]: png(30),
  });
  const element = html.match(
    /<script id="atlas-figure-frames" type="application\/json">([^<]*)<\/script>/,
  );
  assert.ok(element, "the frames are in their own element");
  assert.deepEqual(JSON.parse(element[1]), { [key]: png(30) });
  const policy = (page) =>
    page.match(/Content-Security-Policy" content="([^"]*)"/)[1];
  assert.equal(policy(html), policy(before));
  assert.deepEqual(
    [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].length,
    1,
  );
  // the snapshot element is unchanged
  const snap = (page) =>
    page.match(
      /<script id="atlas-snapshot" type="application\/json">([^<]*)<\/script>/,
    )[1];
  assert.equal(snap(html), snap(before));
  await assert.rejects(
    M.viewerHtml(snapshot, TEMPLATE, "Title", undefined, {
      [key]: "data:text/html;base64,AAAA",
    }),
    /figure frames/,
  );
});

test("publish: frames in reading order at paper density; a line or accent figure is never drawn and adds nothing", async () => {
  const snapshot = snapshotOf({
    "published.yaml": styled("dots", "Root dots"),
    "b.yaml": styled("line", "B line"),
    "c.yaml": styled("accent", "C accent"),
    "d.yaml": styled("pencil", "D pencil"),
    // the same figure again: one frame for both
    "e.yaml": styled("dots", "Root dots"),
    "f.yaml": 'diagram: "1"\ntitle: Plain\nnodes:\n  - {id: a, title: A}\n',
  });
  const { calls, draw } = stage(() => png(300));
  const result = await M.publishFigureFrames(snapshot, {
    compile,
    signal,
    draw,
  });
  assert.deepEqual(
    calls.map((call) => call.title),
    ["Root dots", "D pencil"],
  );
  assert.ok(calls.every((call) => call.density === M.PAPER_DENSITY));
  assert.ok(calls.every((call) => call.theme === "light"));
  assert.equal(Object.keys(result.frames).length, 2);
  assert.deepEqual(result.leftOut, { count: 0, reasons: {} });
  // only lines and accents: nothing drawn, nothing added
  const lines = stage(() => png(300));
  const plain = await M.publishFigureFrames(
    snapshotOf({
      "published.yaml": styled("line"),
      "b.yaml": styled("accent"),
    }),
    { compile, signal, draw: lines.draw },
  );
  assert.equal(lines.calls.length, 0);
  assert.deepEqual(plain, { frames: {}, leftOut: { count: 0, reasons: {} } });
  // the frame's key is the one the viewer's figure node computes from the same compile
  const node = M.compileText(styled("dots", "Root dots")).graph.nodes[0];
  assert.deepEqual(
    M.shaderFigureKeys(M.compileText(styled("dots", "Root dots"))),
    [
      M.figureFrameKey(
        node.data.illustration.figure.model,
        node.data.illustration.figure.display,
      ),
    ],
  );
  assert.ok(
    Object.hasOwn(
      result.frames,
      M.shaderFigureKeys(M.compileText(styled("dots", "Root dots")))[0],
    ),
  );
});

test("the page's copy of a figure keeps its display, so the viewer reaches the publisher's frame key", async () => {
  for (const style of ["dots", "pencil", "walls"]) {
    const text = styled(style, `Kept ${style}`);
    const snapshot = await pageSnapshot(text);
    const copy = snapshot.documents[snapshot.root];
    assert.match(copy, new RegExp(`style: ${style}`), style);
    const keys = M.shaderFigureKeys(M.compileText(copy));
    assert.equal(keys.length, 1, `${style}: the copy is a shader figure`);
    assert.deepEqual(keys, M.shaderFigureKeys(M.compileText(text)), style);
  }
});

test("publish: a failed frame is left out as draw-failed; a stage that throws fails its figures", async () => {
  const { draw } = stage((style) => (style === "pencil" ? "failed" : png(300)));
  const result = await M.publishFigureFrames(
    snapshotOf({
      "published.yaml": styled("dots", "A"),
      "b.yaml": styled("pencil", "B"),
    }),
    { compile, signal, draw },
  );
  assert.equal(Object.keys(result.frames).length, 1);
  assert.deepEqual(result.leftOut, { count: 1, reasons: { "draw-failed": 1 } });
  const thrown = await M.publishFigureFrames(
    snapshotOf({ "published.yaml": styled("walls", "W") }),
    {
      compile,
      signal,
      draw: async () => {
        throw new Error("The layout did not finish.");
      },
    },
  );
  assert.deepEqual(thrown, {
    frames: {},
    leftOut: { count: 1, reasons: { "draw-failed": 1 } },
  });
});

test("publish: a page whose frames go over 20 MB stays within it; every figure past it is left out, never drawn", async () => {
  // 8 MB, 8 MB, then 8 MB does not fit (24 > 20): it and the 1 MB one after it are left out
  const sizes = { A: 8 * MB, B: 8 * MB, C: 8 * MB, D: 1 * MB };
  const { calls, draw } = stage((style, title) => png(sizes[title]));
  const result = await M.publishFigureFrames(
    snapshotOf({
      "published.yaml": styled("dots", "A"),
      "b.yaml": styled("pencil", "B"),
      "c.yaml": styled("walls", "C"),
      "d.yaml": styled("dots", "D"),
    }),
    { compile, signal, draw },
  );
  const total = Object.values(result.frames).reduce(
    (sum, url) => sum + M.pngDataUrlBytes(url),
    0,
  );
  assert.ok(total <= M.FIGURE_FRAME_PAGE_BUDGET, `${total} bytes`);
  assert.equal(Object.keys(result.frames).length, 2);
  assert.deepEqual(result.leftOut, {
    count: 2,
    reasons: { "over-page-budget": 2 },
  });
  // the figure past the used budget is not drawn at all
  assert.deepEqual(
    calls.map((call) => call.title),
    ["A", "B", "C"],
  );
  // and the page writer accepts what was kept
  await M.viewerHtml(
    await pageSnapshot(styled("dots", "A")),
    TEMPLATE,
    "Title",
    undefined,
    result.frames,
  );
});

test("framesLeftOutText: the author's count, with its reasons; nothing when none was left out", () => {
  assert.equal(M.framesLeftOutText(undefined), null);
  assert.equal(M.framesLeftOutText({ count: 0, reasons: {} }), null);
  assert.equal(
    M.framesLeftOutText({ count: 1, reasons: { "draw-failed": 1 } }),
    "1 figure shows a line drawing without WebGL: the style could not be drawn (1).",
  );
  assert.equal(
    M.framesLeftOutText({
      count: 3,
      reasons: { "draw-failed": 1, "over-page-budget": 2 },
    }),
    "3 figures show a line drawing without WebGL: the page's 20 MB for style images is used up (2); the style could not be drawn (1).",
  );
});
