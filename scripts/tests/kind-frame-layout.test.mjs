// DG-116 criterion 3 — each host keeps its own layout around a frame holding another kind's
// diagram: compared with the same document collapsed (`expand: false`), the host grows to hold
// the frame and the rest of its kind's layout re-spaces around it.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";
const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}${path}`);
const api = await load("src/server-surface.ts");
const { layoutSequence, checkSequenceGeometry } = await load(
  "src/layout/families/sequence.ts",
);
const { layoutTree, checkTreeGeometry } = await load(
  "src/layout/families/tree.ts",
);
const { layoutErd, checkErdGeometry } = await load(
  "src/layout/families/erd-layered.ts",
);
const { layoutLaneGridScene } = await load("src/layout/families/lane-grid.ts");
const { checkLaneGridGeometry } = await load(
  "src/layout/families/lane-grid-check.ts",
);
const { layoutProcess, checkProcessGeometry } = await load(
  "src/layout/families/swimlane-layered.ts",
);

const file = (text) => ({ text, mtime: 1 });
const files = new Map([
  [
    "edge.yaml",
    file(
      'diagram: "2"\nnodes:\n  - {id: lb}\n  - {id: api}\nflows: ["lb -> api"]\n',
    ),
  ],
]);
/** The same document with the host expanded and collapsed. */
function pair(text) {
  const out = {};
  for (const expand of [true, false]) {
    const result = api.checkText(
      text.replaceAll("EXPAND", String(expand)),
      api.ICON_NAMES,
      { files },
    );
    assert.equal(result.ok, true, JSON.stringify(result.issues));
    out[expand ? "open" : "shut"] = result;
  }
  return out;
}
const frameOf = (result, id) =>
  result.spec.nodes.find((node) => node.id === id).data.frame;
const inside = (inner, outer) =>
  inner.x >= outer.x &&
  inner.y >= outer.y &&
  inner.x + inner.width <= outer.x + outer.width &&
  inner.y + inner.height <= outer.y + outer.height;
const errors = (issues) => issues.filter((issue) => issue.severity === "error");

test("sequence: the participant's column widens and its lifeline starts below the frame", () => {
  const { open, shut } = pair(
    'diagram: "2"\nkind: sequence\nparticipants:\n  - {id: u}\n  - {id: g, ref: ws/edge, expand: EXPAND}\n  - {id: w}\nmessages:\n  - u -> g: hi\n  - g -> w: on\n',
  );
  const frame = frameOf(open, "g");
  assert.ok(frame);
  const a = layoutSequence(open.spec, open.sequence);
  const b = layoutSequence(shut.spec, shut.sequence);
  const host = a.participants.find((p) => p.id === "g");
  const before = b.participants.find((p) => p.id === "g");
  assert.ok(host.header.width >= frame.width, "the header holds the frame");
  assert.ok(host.header.width > before.header.width, "the column widens");
  assert.ok(
    host.lifelineTop >= host.header.y + frame.height,
    "the lifeline starts below the frame",
  );
  for (const message of a.messages)
    assert.ok(
      message.y > host.lifelineTop,
      `${message.id} sits on the lifeline`,
    );
  // The neighbour moves aside, never under the frame.
  const right = a.participants.find((p) => p.id === "w");
  assert.ok(right.header.x >= host.header.x + host.header.width);
  if (checkSequenceGeometry)
    assert.deepEqual(errors(checkSequenceGeometry(a, open.spec)), []);
});

test("tree: the host card holds the frame and its siblings re-space around it", () => {
  const { open, shut } = pair(
    'diagram: "2"\nkind: tree\nnodes:\n  - id: root\n    children:\n      - {id: br, ref: ws/edge, expand: EXPAND}\n      - {id: x}\n',
  );
  const frame = frameOf(open, "br");
  const a = layoutTree(open.spec);
  const b = layoutTree(shut.spec);
  const host = a.nodes.find((n) => n.id === "br").rect;
  const before = b.nodes.find((n) => n.id === "br").rect;
  assert.ok(host.width >= frame.width && host.height > frame.height);
  assert.ok(host.height > before.height);
  const sibling = a.nodes.find((n) => n.id === "x").rect;
  assert.ok(
    sibling.x >= host.x + host.width || sibling.x + sibling.width <= host.x,
    "the sibling does not overlap the framed card",
  );
  // The other card at that depth keeps its own size.
  assert.deepEqual(
    [sibling.width, sibling.height],
    [
      b.nodes.find((n) => n.id === "x").rect.width,
      b.nodes.find((n) => n.id === "x").rect.height,
    ],
  );
  assert.deepEqual(
    checkTreeGeometry(a, open.spec).filter((i) => i.code.includes("overlap")),
    [],
  );
});

test("ERD: the header, columns and anchors are unchanged; the frame sits below the last column inside the outline", async () => {
  const { open, shut } = pair(
    'diagram: "2"\nkind: erd\nentities:\n  - name: customers\n    ref: ws/edge\n    expand: EXPAND\n    columns:\n      - {name: id, type: int, pk: true}\n      - {name: name, type: text}\n  - name: orders\n    columns:\n      - {name: id, type: int, pk: true}\n      - {name: customer_id, type: int, fk: true}\nrelations:\n  - orders.customer_id -> customers.id\n',
  );
  const a = (await layoutErd(open.spec.nodes, open.spec.edges)).erd;
  const b = (await layoutErd(shut.spec.nodes, shut.spec.edges)).erd;
  const host = a.entities.find((e) => e.id === "customers");
  const before = b.entities.find((e) => e.id === "customers");
  assert.ok(host.frame, "the frame is placed");
  const rel = (r, e) => ({ ...r, x: r.x - e.rect.x, y: r.y - e.rect.y });
  assert.equal(host.header.height, before.header.height);
  assert.deepEqual(
    host.rows.map((r) => [r.column, rel(r.rect, host).y, r.rect.height]),
    before.rows.map((r) => [r.column, rel(r.rect, before).y, r.rect.height]),
  );
  const last = host.rows.at(-1).rect;
  assert.ok(host.frame.y >= last.y + last.height, "below the last column");
  assert.ok(inside(host.frame, host.rect), "inside the outline");
  // The relation still meets the column it names, not the frame.
  const relation = a.relations[0];
  const ends = [relation.points?.[0], relation.points?.at(-1)].filter(Boolean);
  if (ends.length)
    assert.ok(
      ends.every((p) => !inside({ ...p, width: 0, height: 0 }, host.frame)),
      "no relation end lands in the frame",
    );
  assert.deepEqual(errors(checkErdGeometry(a, open.spec)), []);
});

function laneScene(result) {
  return {
    nodes: result.spec.nodes.map(({ parent, ...n }) => ({
      ...n,
      ...(parent && { parentId: parent }),
      position: { x: 0, y: 0 },
    })),
    edges: result.spec.edges,
  };
}

test("marketecture: a tile takes the frame's space in its row", () => {
  const { open, shut } = pair(
    'diagram: "2"\nkind: marketecture\nregions:\n  - id: main\n    type: panel\n    children:\n      - {id: t, label: Tile, ref: ws/edge, expand: EXPAND}\n      - {id: u, label: Other}\n',
  );
  const a = layoutLaneGridScene(laneScene(open));
  const b = layoutLaneGridScene(laneScene(shut));
  const tile = a.tiles.find((t) => t.id === "t");
  const before = b.tiles.find((t) => t.id === "t");
  assert.ok(tile.frame && inside(tile.frame, tile.rect));
  assert.ok(tile.rect.height > before.rect.height);
  const other = a.tiles.find((t) => t.id === "u");
  assert.ok(
    other.rect.y >= tile.rect.y + tile.rect.height ||
      other.rect.x >= tile.rect.x + tile.rect.width ||
      other.rect.x + other.rect.width <= tile.rect.x,
    "the other tile is not under the frame",
  );
  assert.deepEqual(errors(checkLaneGridGeometry(a)), []);
});

test("marketecture: a region takes the frame's space below its children", () => {
  const { open, shut } = pair(
    'diagram: "2"\nkind: marketecture\nregions:\n  - id: side\n    type: panel\n    title: Side\n    ref: ws/edge\n    expand: EXPAND\n    children:\n      - {id: s1, label: Inside}\n  - id: next\n    type: panel\n    children:\n      - {id: n1, label: Next}\n',
  );
  const a = layoutLaneGridScene(laneScene(open));
  const b = layoutLaneGridScene(laneScene(shut));
  const region = a.regions.find((r) => r.id === "side");
  const before = b.regions.find((r) => r.id === "side");
  assert.ok(region.frame && inside(region.frame, region.rect));
  assert.ok(region.rect.height > before.rect.height);
  const child = a.tiles.find((t) => t.id === "s1").rect;
  assert.ok(region.frame.y >= child.y + child.height, "below the children");
  assert.deepEqual(errors(checkLaneGridGeometry(a)), []);
});

test("process: a cross-kind subprocess grows to hold its frame like a same-kind one", async () => {
  const { open, shut } = pair(
    'diagram: "2"\nkind: process\nlanes:\n  - {id: l1, title: Ops}\nsteps:\n  - {id: s, type: start, lane: l1}\n  - {id: sub, type: subprocess, lane: l1, ref: ws/edge, expand: EXPAND, title: Sub}\n  - {id: e, type: end, lane: l1}\nnext: ["s -> sub", "sub -> e"]\n',
  );
  const a = await layoutProcess(open.spec, { direction: "LR" });
  const b = await layoutProcess(shut.spec, { direction: "LR" });
  const step = a.steps.find((s) => s.id === "sub");
  const before = b.steps.find((s) => s.id === "sub");
  assert.ok(
    step.frame && inside(step.frame, step.rect),
    "the frame is in the step",
  );
  assert.ok(step.rect.width > before.rect.width);
  assert.ok(step.rect.height > before.rect.height);
  assert.deepEqual(
    errors(checkProcessGeometry(a, open.spec)).map((i) => i.code),
    [],
  );
});
