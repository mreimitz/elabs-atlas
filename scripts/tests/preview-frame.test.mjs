import assert from "node:assert/strict";
import { test, after } from "node:test";
import { testViteServer } from "./helpers/vite-server.mjs";
const server = await testViteServer({
  configFile: false,
  logLevel: "error",
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: "custom",
});
after(() => server.close());
const { previewFrame } = await server.ssrLoadModule(
  "/src/interaction/preview-frame.ts",
);
const nodes = [
  { id: "one", position: { x: 0, y: 0 }, width: 100, height: 60, data: {} },
];
const limits = { minZoom: 0.001, maxZoom: 1 };
test("preview includes returning routes and labels outside node bounds", () => {
  const edges = [
    {
      id: "return",
      data: {
        route: {
          points: [
            { x: 100, y: 30 },
            { x: 140, y: 30 },
            { x: 140, y: 100 },
            { x: 0, y: 100 },
          ],
          label: { box: { x: -20, y: 80, width: 90, height: 30 } },
        },
      },
    },
  ];
  assert.deepEqual(previewFrame(nodes, limits, edges).bounds, {
    x: -20,
    y: 0,
    width: 160,
    height: 110,
  });
});
test("hidden edges and nonfinite geometry do not shrink or break preview fit", () => {
  const edges = [
    { hidden: true, data: { route: { points: [{ x: -500, y: -500 }] } } },
    { data: { route: { points: [{ x: NaN, y: Infinity }] } } },
  ];
  assert.deepEqual(previewFrame(nodes, limits, edges).bounds, {
    x: 0,
    y: 0,
    width: 100,
    height: 60,
  });
  assert.equal(previewFrame([], limits, edges), null);
});
