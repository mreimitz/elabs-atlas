import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { JSDOM } from "jsdom";
const root = fileURLToPath(new URL("../../", import.meta.url));
const { module: M } = await runnerImport("virtual:layer-focus", {
  root,
  configFile: false,
  logLevel: "error",
  plugins: [
    {
      name: "layer-focus",
      resolveId: (id) =>
        id === "virtual:layer-focus" ? "\0layer-focus" : null,
      load: (id) =>
        id === "\0layer-focus"
          ? `export * from '${root}scripts/tests/helpers/illustration-kind-entry.ts'; export {storyStepFrame} from '${root}src/story/step-frame.ts'; export {attachIllustrationRuntime} from '${root}src/illustration/runtime/attach.ts'; export {storyFrameViewport} from '${root}src/story/frame-math.ts';`
          : null,
    },
  ],
});
const checked = M.checkText(
  JSON.stringify({
    diagram: "2",
    kind: "illustration",
    projection: "iso",
    elements: [
      {
        id: "stack",
        type: "stack",
        at: [0, 0, 0],
        size: [10, 8],
        gap: 5,
        layers: [{ id: "base" }, { id: "middle" }, { id: "top" }],
      },
      {
        id: "table",
        type: "block",
        at: [1, 1, 5],
        size: [3, 4],
        height: 2,
        rounded: true,
        details: { top: [{ label: "North 120", at: [8, 20], size: 12 }] },
      },
      {
        id: "screen",
        type: "panel",
        at: [1, 7, 5],
        size: [6, 8],
        details: [{ label: "Sales 200", at: [10, 20], size: 12 }],
      },
      {
        id: "upper",
        type: "block",
        at: [1, 1, 10],
        size: [3, 4],
        height: 3,
        rounded: true,
      },
    ],
  }),
  M.ICON_NAMES,
);
assert.equal(checked.issues.filter((x) => x.severity === "error").length, 0);
const spec = checked.ast.illustration;
const drawn = M.renderIllustration(spec, { title: "Layers" });

test("a story frames its target surface, zooming closer than the full figure", () => {
  const node = {
    id: "figure",
    type: "illustration/figure",
    position: { x: 30, y: 40 },
    data: { title: "Layers", illustration: spec },
  };
  const whole = { x: 30, y: 40, width: drawn.width, height: drawn.height };
  const frame = M.storyStepFrame(
    {
      nodeIds: ["figure"],
      edgeIds: [],
      callouts: [],
      parts: { figure: ["middle"] },
    },
    { nodes: [node], edges: [], box: () => whole, flowBox: () => undefined },
  );
  assert.ok(
    frame.height < whole.height * 0.7,
    JSON.stringify({ frame, whole }),
  );
  const pane = { width: 1200, height: 800 },
    insets = { left: 20, right: 20, top: 20, bottom: 180 };
  const close = M.storyFrameViewport([frame], pane, insets, {
    minZoom: 0.05,
    maxZoom: 2,
  });
  const overview = M.storyFrameViewport([whole], pane, insets, {
    minZoom: 0.05,
    maxZoom: 2,
  });
  assert.ok(close.zoom > overview.zoom * 1.25);
});
test("panels belong to their layer by floor footprint, not upright height", () => {
  const doc = new JSDOM(drawn.svg, { contentType: "image/svg+xml" }).window
    .document;
  assert.equal(
    doc
      .querySelector('[data-part="screen"]')
      .parentElement.getAttribute("data-part"),
    "middle",
  );
  assert.ok(drawn.growth.screen);
  assert.match(drawn.svg, /North 120/);
});
test("objects rest flat, rise only on the active layer, and print at full height", () => {
  const dom = new JSDOM(drawn.svg, { contentType: "image/svg+xml" });
  const svg = dom.window.document.documentElement;
  const p = () => svg.querySelector('[data-part="table"] path');
  const original = p().getAttribute("d");
  const runtime = M.attachIllustrationRuntime(svg, {
    growth: drawn.growth,
    reducedMotion: true,
  });
  const flat = p().getAttribute("d");
  assert.notEqual(flat, original);
  runtime.highlight(["middle"]);
  assert.equal(p().getAttribute("d"), original);
  runtime.highlight(["top"]);
  assert.equal(p().getAttribute("d"), flat);
  dom.window.dispatchEvent(new dom.window.Event("beforeprint"));
  assert.equal(p().getAttribute("d"), original);
  dom.window.dispatchEvent(new dom.window.Event("afterprint"));
  assert.equal(p().getAttribute("d"), flat);
  runtime.dispose();
  assert.equal(p().getAttribute("d"), original);
});

test("surface text shares the top-face projection while existing labels stay upright", () => {
  const elements = [
    {
      id: "name",
      type: "label",
      at: [2, -1, 0],
      text: "Layer title",
      textPlane: "top",
    },
    {
      id: "card",
      type: "card",
      at: [1, 2, 0],
      size: [4, 1],
      title: "Excluded",
      textPlane: "top",
    },
    {
      id: "hex",
      type: "hexagon",
      at: [2, 4, 0],
      radius: 1,
      title: "North",
      textPlane: "top",
    },
    { id: "legacy", type: "label", at: [1, 7, 0], text: "Upright" },
  ];
  const checked = M.checkText(
    JSON.stringify({
      diagram: "2",
      kind: "illustration",
      projection: "iso",
      elements,
    }),
    M.ICON_NAMES,
  );
  assert.equal(checked.issues.length, 0);
  const scene = M.renderIllustration(checked.ast.illustration, {
    title: "Surface labels",
  });
  const doc = new JSDOM(scene.svg, { contentType: "image/svg+xml" }).window
    .document;
  for (const id of ["name", "card", "hex"]) {
    const transform = doc
      .querySelector(`[data-part="${id}"] text`)
      .getAttribute("transform");
    const matrix = transform.match(/[-\d.]+/g).map(Number);
    assert.ok(matrix[1] > 0 && matrix[2] < 0 && matrix[3] > 0, transform);
  }
  assert.equal(
    doc.querySelector('[data-part="legacy"] text').hasAttribute("transform"),
    false,
  );
  elements[0].textPlane = "arbitrary";
  assert.ok(
    M.checkText(
      JSON.stringify({
        diagram: "2",
        kind: "illustration",
        projection: "iso",
        elements,
      }),
      M.ICON_NAMES,
    ).issues.some((x) => x.severity === "error"),
  );
});
