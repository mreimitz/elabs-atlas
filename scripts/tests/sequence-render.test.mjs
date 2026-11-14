import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}/${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const style = await load("src/edges/message-edge-style.ts");
const data = await load("src/nodes/sequence/sequence-data.ts");
const { FragmentNode } = await load("src/nodes/sequence/fragment-node.tsx");
const { MessageHeadShape } = await load("src/edges/message-edge.tsx");
const fixture = await load("src/galleries/sequence-gallery-fixture.ts");
const { SEQ_PORTS } = await load("src/spec/flow-spec/sequence.ts");

test("each message kind has its UML head and dash", () => {
  const want = {
    sync: ["filled", undefined],
    async: ["open", undefined],
    return: ["open", "6 4"],
    create: ["open", "6 4"],
    destroy: ["filled", undefined],
    self: ["filled", undefined],
  };
  assert.deepEqual(
    Object.keys(style.MESSAGE_LOOK).sort(),
    Object.keys(want).sort(),
  );
  for (const [kind, [head, dash]] of Object.entries(want)) {
    assert.equal(style.MESSAGE_LOOK[kind].head, head, kind);
    assert.equal(style.MESSAGE_LOOK[kind].dash, dash, kind);
  }
  assert.match(style.MESSAGE_LOOK.create.cue, /create/);
  // Only create carries a cue.
  assert.deepEqual(
    Object.entries(style.MESSAGE_LOOK)
      .filter(([, look]) => look.cue)
      .map(([kind]) => kind),
    ["create"],
  );
});

test("the arrowhead sits on the last point and points along the last segment", () => {
  const [a, tip, b] = style.arrowHead([
    { x: 0, y: 10 },
    { x: 100, y: 10 },
  ]);
  assert.deepEqual(tip, { x: 100, y: 10 });
  assert.equal(a.x, 90);
  assert.equal(b.x, 90);
  assert.equal(a.y + b.y, 20);
  // Leftward: the barbs are to the right of the tip.
  const [l] = style.arrowHead([
    { x: 100, y: 0 },
    { x: 0, y: 0 },
  ]);
  assert.equal(l.x, 10);
  assert.equal(style.arrowHead([{ x: 1, y: 1 }]), undefined);
  assert.equal(
    style.arrowHead([
      { x: 1, y: 1 },
      { x: 1, y: 1 },
    ]),
    undefined,
  );
});

test("polyline path keeps the four points of a self loop", () => {
  assert.equal(
    style.polylinePath([
      { x: 1, y: 2 },
      { x: 3, y: 2 },
      { x: 3, y: 4 },
      { x: 1, y: 4 },
    ]),
    "M1 2 L3 2 L3 4 L1 4",
  );
});

test("message edges are named endpoints, text, kind, then chips as words", () => {
  assert.equal(
    style.messageAriaLabel("client", "server", {
      kind: "sync",
      label: "ClientHello",
    }),
    "client to server: ClientHello, sync",
  );
  assert.equal(
    style.messageAriaLabel("a", "b", { kind: "return" }),
    "a to b: return",
  );
  assert.equal(
    style.messageAriaLabel("a", "b", {
      kind: "async",
      label: "x",
      protocol: "Kafka",
      security: "vpn",
      step: 2,
    }),
    "a to b: x, async, Kafka, secured by VPN, walkthrough step 2",
  );
  assert.equal(
    style.messageAriaLabel("a", "b", { kind: "sync", security: "none" }),
    "a to b: sync",
  );
});

test("participants are named with their stereotype and lifecycle", () => {
  assert.equal(
    data.participantAriaLabel({ title: "Client", type: "actor" }),
    "Client, actor participant",
  );
  assert.equal(
    data.participantAriaLabel({
      title: "Job",
      type: "control",
      createdAt: 2,
      destroyedAt: 4,
    }),
    "Job, control participant, created at message 3, destroyed at message 5",
  );
});

test("fragment frame draws the tab operator, guards and one separator per operand", () => {
  const frag = fixture.sequenceGalleryFragments[0];
  const html = renderToStaticMarkup(
    createElement(FragmentNode, { data: frag.data }),
  );
  assert(html.includes(">alt<"));
  assert(html.includes("[stock available]"));
  assert(html.includes("[out of stock]"));
  assert.equal(
    (html.match(/data-slot="seq-fragment-separator"/g) ?? []).length,
    1,
  );
  assert(html.includes('role="group"'));
  assert(
    html.includes(
      "alt fragment, Alternatives, [stock available], then [out of stock]",
    ),
  );
  const par = renderToStaticMarkup(
    createElement(FragmentNode, {
      data: fixture.sequenceGalleryFragments[1].data,
    }),
  );
  assert(par.includes(">par<"));
  assert(par.includes("[audit]"));
});

test("the fixture is in the attachment shape and meets the port contract", () => {
  const kinds = new Set(fixture.sequenceGalleryEdges.map((e) => e.data.kind));
  assert.deepEqual([...kinds].sort(), [
    "async",
    "create",
    "destroy",
    "return",
    "self",
    "sync",
  ]);
  for (const edge of fixture.sequenceGalleryEdges) {
    assert(edge.sourceHandle in SEQ_PORTS, edge.id);
    assert(edge.targetHandle in SEQ_PORTS, edge.id);
    assert.equal(SEQ_PORTS[edge.sourceHandle].direction, "output");
    assert.equal(SEQ_PORTS[edge.targetHandle].direction, "input");
    assert.equal(
      edge.data.route.points.length,
      edge.data.kind === "self" ? 4 : 2,
    );
    assert(edge.ariaLabel.includes(" to "));
  }
  for (const node of fixture.sequenceGalleryParticipants) {
    const g = node.data.geometry;
    assert.equal(node.position.x, g.x - g.columnWidth / 2);
    assert.equal(node.position.y, g.header.y);
    assert.equal(node.height, g.lifelineTop + g.lifelineHeight - g.header.y);
    assert(node.ariaLabel.includes("participant"));
  }
  // Every node JSON round-trips (the data is serialisable).
  for (const node of fixture.sequenceGalleryNodes) {
    assert.deepEqual(JSON.parse(JSON.stringify(node.data)), node.data);
  }
  assert.equal(
    fixture.sequenceGalleryParticipants
      .flatMap((n) => n.data.geometry.activations)
      .filter((a) => a.depth === 2).length,
    1,
  );
});

test("open heads are polylines, filled heads are filled polygons", () => {
  const head = style.arrowHead([
    { x: 0, y: 0 },
    { x: 50, y: 0 },
  ]);
  for (const [kind, look] of Object.entries(style.MESSAGE_LOOK)) {
    const html = renderToStaticMarkup(
      createElement(MessageHeadShape, {
        head,
        look: look.head,
        stroke: "var(--flow-edge)",
        width: 1.5,
      }),
    );
    if (look.head === "open") {
      assert(html.startsWith("<polyline"), kind);
      assert(!html.includes("<polygon"), kind);
      assert(html.includes('fill="none"'), kind);
    } else {
      assert(html.startsWith("<polygon"), kind);
      assert(html.includes('fill="var(--flow-edge)"'), kind);
    }
  }
});
