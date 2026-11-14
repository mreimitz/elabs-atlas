import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { JSDOM } from "jsdom";
const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(root + path, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const markers = await load("src/story/node-markers.ts");
const runtime = await load("src/illustration/runtime/attach.ts");
const M = await load("scripts/tests/helpers/illustration-kind-entry.ts");
test("illustration story markers retain their actual part target", () => {
  const story = {
    explicit: true,
    steps: [
      {
        id: "story:0",
        title: "Model",
        nodeIds: ["figure"],
        edgeIds: [],
        parts: { figure: ["model"] },
        callouts: [],
        follow: [],
      },
    ],
  };
  const result = markers.nodeStepMarkers(
    story,
    [
      {
        id: "figure",
        type: "illustration/figure",
        position: { x: 0, y: 0 },
        data: {},
      },
    ],
    [],
  );
  assert.equal(result[0].partId, "model");
});
test("opening leaves a small overlap above the focused surface", () => {
  const dom = new JSDOM(
    '<svg xmlns="http://www.w3.org/2000/svg"><g data-part="stack" data-role="group"><g data-part="a" data-role="slab" data-axis="z" data-hover="lift"><path/></g><g data-part="b" data-role="slab" data-axis="z" data-hover="lift"><path/></g></g></svg>',
  );
  const svg = dom.window.document.querySelector("svg");
  [...svg.querySelectorAll("path")].forEach(
    (el, i) =>
      (el.getBBox = () => ({ x: 0, y: -i * 80, width: 500, height: 296 })),
  );
  const handle = runtime.attachIllustrationRuntime(svg);
  handle.highlight(["a"]);
  const layer = svg.querySelector('[data-part="b"]');
  assert.equal(layer.style.getPropertyValue("--stack-offset"), "-160px");
  assert.ok(layer.hasAttribute("data-stack-muted"));
  handle.dispose();
});
test("stack plates have rounded perimeter geometry", () => {
  const spec = {
    diagram: "2",
    kind: "illustration",
    projection: "iso",
    elements: [
      {
        id: "engine",
        type: "stack",
        at: [0, 0, 0],
        size: [10, 8],
        gap: 5,
        layers: [{ id: "load" }, { id: "model" }],
      },
    ],
  };
  const checked = M.checkText(JSON.stringify(spec), M.ICON_NAMES);
  const drawn = M.renderIllustration(checked.ast.illustration, {
    title: "Layers",
  });
  const doc = new JSDOM(drawn.svg, { contentType: "image/svg+xml" }).window
    .document;
  const plate = doc.querySelector('[data-part="load"]');
  assert.ok(
    plate.querySelectorAll(":scope > path").length > 4,
    "rounded sides replace the four sharp box faces",
  );
});

test("surface titles sit behind solids and stack bounds reserve story controls, not opening headroom", () => {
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
          layers: [{ id: "load" }, { id: "app" }],
        },
        {
          id: "title",
          type: "label",
          at: [2, -1, 5],
          for: "stack",
          text: "App, sheets & charts",
          textPlane: "top",
          width: 280,
        },
        { id: "panel", type: "panel", at: [1, 1, 5], size: [7, 8] },
      ],
    }),
    M.ICON_NAMES,
  );
  assert.equal(checked.issues.filter((i) => i.severity === "error").length, 0);
  const drawn = M.renderIllustration(checked.ast.illustration, {
    title: "Layers",
  });
  const doc = new JSDOM(drawn.svg, { contentType: "image/svg+xml" }).window
    .document;
  const children = [...doc.querySelector('[data-part="app"]').children]
    .map((e) => e.getAttribute("data-part"))
    .filter(Boolean);
  assert.ok(
    children.indexOf("title") < children.indexOf("panel"),
    "solid hides the surface title",
  );
  // Plate right tip is 10 cells along the x axis. Reserve the bubble and its gap.
  assert.ok(
    drawn.meta.viewBox[0] + drawn.width >= 10 * 32 * 0.866 + 48,
    "story bubble is inside the SVG bounds",
  );
  // Highest artwork is the upright panel: (1+1)*16 - 5*16 - 8*16 = -176.
  assert.ok(
    drawn.meta.viewBox[1] >= -200,
    "no blank opening allowance above the artwork",
  );
});
