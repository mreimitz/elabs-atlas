// DG-116 criterion 10 — a story step that targets a host drawing another kind's diagram in a
// frame fits the whole frame in the camera (`storyStepFrame`, the camera's own rule), for the
// row-framed kinds (sequence, process, tree) and for a plain host box.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";
const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}${path}`);
const api = await load("src/server-surface.ts");
const { storyStepFrame } = await load("src/story/step-frame.ts");
const { withProvisionalGeometry } = await load("src/state/sequence-graph.ts");
const { layoutProcess } = await load("src/layout/families/swimlane-layered.ts");
const { layoutTree } = await load("src/layout/families/tree.ts");

const files = new Map([
  [
    "edge.yaml",
    {
      text: 'diagram: "2"\nnodes:\n  - {id: lb}\n  - {id: api}\nflows: ["lb -> api"]\n',
      mtime: 1,
    },
  ],
]);
const compile = (text) => {
  const result = api.checkText(text, api.ICON_NAMES, { files });
  assert.equal(result.ok, true, JSON.stringify(result.issues));
  return result;
};
const step = (nodeIds, edgeIds = []) => ({
  nodeIds,
  edgeIds,
  callouts: [],
  parts: [],
});
/** Geometry from nodes that carry an absolute position and size. */
const geometryOf = (nodes) => ({
  nodes,
  edges: [],
  box(id) {
    const node = nodes.find((n) => n.id === id);
    return node && node.width
      ? {
          x: node.position.x,
          y: node.position.y,
          width: node.width,
          height: node.height,
        }
      : undefined;
  },
  flowBox: () => undefined,
});
const holds = (outer, inner) =>
  outer.x <= inner.x &&
  outer.y <= inner.y &&
  outer.x + outer.width >= inner.x + inner.width &&
  outer.y + outer.height >= inner.y + inner.height;

test("sequence: a step on the participant fits its frame", () => {
  const result = compile(
    'diagram: "2"\nkind: sequence\nparticipants:\n  - {id: u}\n  - {id: g, ref: ws/edge, expand: true}\nmessages:\n  - u -> g: hi\n',
  );
  const graph = withProvisionalGeometry(result.spec, result.sequence);
  const host = graph.nodes.find((n) => n.id === "g");
  const frame = host.data.frame;
  const header = host.data.geometry.header;
  // The frame hangs under the title row inside the header (`SEQ_METRICS.HEADER_H` above it).
  const drawn = {
    x: header.x + (header.width - frame.width) / 2,
    y: header.y + header.height - frame.height,
    width: frame.width,
    height: frame.height,
  };
  const box = storyStepFrame(step(["g"]), geometryOf(graph.nodes));
  assert.ok(box && holds(box, drawn), JSON.stringify({ box, drawn }));
});

test("process: a step on the subprocess fits its frame", async () => {
  const result = compile(
    'diagram: "2"\nkind: process\nlanes:\n  - {id: l1, title: Ops}\nsteps:\n  - {id: s, type: start, lane: l1}\n  - {id: sub, type: subprocess, lane: l1, ref: ws/edge, expand: true, title: Sub}\n  - {id: e, type: end, lane: l1}\nnext: ["s -> sub", "sub -> e"]\n',
  );
  const layout = await layoutProcess(result.spec, { direction: "LR" });
  const placed = layout.steps.find((s) => s.id === "sub");
  const nodes = result.spec.nodes.map((node) => {
    const at = layout.steps.find((s) => s.id === node.id);
    return at
      ? {
          ...node,
          position: { x: at.rect.x, y: at.rect.y },
          width: at.rect.width,
          height: at.rect.height,
          data: { ...node.data, geometry: at },
        }
      : node;
  });
  const box = storyStepFrame(step(["sub"]), {
    ...geometryOf(nodes),
    edges: [],
  });
  assert.ok(placed.frame);
  assert.ok(
    box && holds(box, placed.frame),
    JSON.stringify({ box, frame: placed.frame }),
  );
});

test("tree: a step on the card fits its frame", () => {
  const result = compile(
    'diagram: "2"\nkind: tree\nnodes:\n  - id: root\n    children:\n      - {id: br, ref: ws/edge, expand: true}\n      - x\n',
  );
  const layout = layoutTree(result.spec);
  const nodes = result.spec.nodes.map((node) => {
    const at = layout.nodes.find((n) => n.id === node.id);
    return at
      ? {
          ...node,
          position: { x: at.rect.x, y: at.rect.y },
          width: at.rect.width,
          height: at.rect.height,
          data: { ...node.data, geometry: at },
        }
      : node;
  });
  const host = nodes.find((n) => n.id === "br");
  const frame = host.data.frame;
  // The frame sits at the bottom of the card, inside its padding.
  const drawn = {
    x: host.position.x,
    y: host.position.y + host.height - frame.height,
    width: frame.width,
    height: frame.height,
  };
  const box = storyStepFrame(step(["br"]), geometryOf(nodes));
  assert.ok(box && holds(box, drawn), JSON.stringify({ box, drawn }));
});
