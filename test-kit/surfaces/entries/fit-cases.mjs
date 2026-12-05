// DG-94 P4a refine 2 — inputs for the chrome-fit identity test (scripts/tests/fit-identity.test.mjs):
// laid-out graphs of the kinds that must fit exactly as before (architecture, sequence,
// marketecture) and stand-in panes, with and without panels. A pane here is the minimum
// `chromeFitPadding` reads: its box, its panels' boxes and classes, and no DOM nodes (so the
// edge-less path finds no rendered paths, as before a paint).

/** A stand-in `.react-flow` pane of `width` x `height` px with `panels` (pane-relative boxes). */
export function makePane({ width, height, panels = [] }) {
  const element = ({ x, y, w, h, at, slot }) => ({
    getBoundingClientRect: () => ({
      left: x,
      top: y,
      width: w,
      height: h,
      right: x + w,
      bottom: y + h,
    }),
    classList: { contains: (name) => at.split(" ").includes(name) },
    dataset: slot ? { slot } : {},
    querySelector: () => null,
    children: [],
    parentElement: { closest: () => null },
  });
  const list = panels.map(element);
  return {
    getBoundingClientRect: () => ({
      left: 0,
      top: 0,
      width,
      height,
      right: width,
      bottom: height,
    }),
    querySelectorAll: (selector) =>
      selector.split(",").includes(".react-flow__panel") ? list : [],
    closest: () => null,
  };
}

/** Every panel paints a surface (the title card, the legend, the navigation). */
export function stubComputedStyle() {
  globalThis.getComputedStyle = () => ({
    backgroundColor: "rgb(255, 255, 255)",
    boxShadow: "none",
  });
}

export const PANES = {
  desk: { width: 1200, height: 800 },
  deskChrome: {
    width: 1200,
    height: 800,
    panels: [
      { x: 16, y: 16, w: 420, h: 150, at: "top left" },
      { x: 16, y: 700, w: 150, h: 84, at: "bottom left" },
      { x: 1030, y: 640, w: 154, h: 144, at: "bottom right" },
    ],
  },
  phone: {
    width: 390,
    height: 844,
    panels: [{ x: 12, y: 12, w: 366, h: 170, at: "top left" }],
  },
};

/** An architecture-shaped graph: a zone with a child, a loop above the nodes, a placed label. */
export function architectureGraph() {
  return {
    nodes: [
      {
        id: "z",
        type: "zone",
        position: { x: 0, y: 0 },
        width: 400,
        height: 300,
        data: { title: "Zone" },
      },
      {
        id: "a",
        type: "service",
        parentId: "z",
        position: { x: 20, y: 40 },
        width: 120,
        height: 60,
        data: {},
      },
      {
        id: "b",
        type: "service",
        position: { x: 500, y: 100 },
        width: 120,
        height: 60,
        data: {},
      },
    ],
    edges: [
      {
        id: "a->b",
        source: "a",
        target: "b",
        type: "flow",
        data: {
          route: {
            points: [
              { x: 140, y: 70 },
              { x: 700, y: 70 },
              { x: 700, y: -80 },
              { x: 560, y: -80 },
              { x: 560, y: 100 },
            ],
            label: { x: 600, y: -120, width: 80, height: 24 },
          },
        },
      },
    ],
  };
}

/**
 * The laid-out graphs, by name, from frozen dialect fixtures only (kind-baseline guards their
 * bytes): `compileText` gives a sequence and a marketecture their layout. A fixture is found as
 * the pack test kit's fixtures find a dialect fixture (test-kit/fixtures/layers.mjs): the carried
 * base fixture (its staged copy in the builder image), else the active pack's
 * pack/<id>/checks/fixtures/dialect/ one. `root` is kept for the callers' signature; fixtures are
 * not read below it.
 */
export async function fitGraphs(load, root, names) {
  const { readFile } = await import("node:fs/promises");
  const { dialectFixturePath } = await import("../../fixtures/layers.mjs");
  const { compileText } = await load("src/state/compile-text.ts");
  const graph = async (name, edit = (t) => t) => {
    const text = await readFile(dialectFixturePath(name), "utf8");
    const { graph } = compileText(edit(text));
    return { nodes: graph.nodes, edges: graph.edges };
  };
  const builders = {
    architecture: async () => architectureGraph(),
    "sequence-full": () => graph("valid-sequence-full.yaml"),
    // The fit numbers were captured on the original drawing, so this case keeps `classic`.
    "marketecture-full": () =>
      graph("valid-marketecture-full.yaml", (t) =>
        t.replace("kind: marketecture", "kind: marketecture\nitems: classic"),
      ),
    "sequence-min": () => graph("valid-sequence-min.yaml"),
  };
  // DG-353: `names` picks cases; the marketecture fixture is the active pack's.
  const graphs = {};
  for (const name of names ?? Object.keys(builders))
    graphs[name] = await builders[name]();
  return graphs;
}
