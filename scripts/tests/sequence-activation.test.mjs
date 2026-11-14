// DG-92 S4a1 — the sequence kind switched on end to end: the scene → React Flow projection
// (sequence registry + provisional geometry), the structure key and patch path, stories over
// messages, the story camera frame, and the publish sanitizer.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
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
const { compileText } = await load("src/state/compile-text.ts");
const { structureKey, patchGraph } = await load("src/state/pipeline.ts");
const story = await load("src/story/sequence-story.ts");
const { sanitizePublishedText } = await load("src/viewer/manifest.ts");
const { createViewerSnapshot } = await load("src/viewer/create-snapshot.ts");
const { checkSequenceGeometry, layoutSequence } = await load(
  "src/layout/families/sequence.ts",
);
const { SEQ_PORTS } = await load("src/spec/flow-spec/sequence.ts");
const { familyFor, layoutWithFamily } = await load(
  "src/layout/families/index.ts",
);
const { FragmentNode } = await load("src/nodes/sequence/fragment-node.tsx");

const fixture = (name) =>
  readFile(`${root}/src/spec/dialect/__fixtures__/${name}`, "utf8");
const full = await fixture("valid-sequence-full.yaml");
const byType = (graph, type) => graph.nodes.filter((n) => n.type === type);

test("a sequence file compiles to a drawable React Flow graph", () => {
  const compiled = compileText(full);
  assert.equal(compiled.ok, true);
  assert.deepEqual(compiled.issues, []);
  assert.ok(compiled.sequence, "the sequence pipeline ran");
  const { graph, view } = compiled;
  assert.equal(byType(graph, "seq/participant").length, 4);
  assert.equal(byType(graph, "seq/fragment").length, 6);
  assert.equal(byType(graph, "seq/note").length, 3);
  assert.equal(graph.edges.length, 15);
  // React Flow flags the renderers rely on.
  for (const node of byType(graph, "seq/participant")) {
    assert.equal(node.draggable, false, node.id);
    assert.equal(node.zIndex, 0, node.id);
    assert.equal(node.style.pointerEvents, "none", node.id);
  }
  for (const node of byType(graph, "seq/fragment")) {
    assert.equal(node.selectable, false, node.id);
    assert.equal(node.focusable, false, node.id);
    assert.equal(node.zIndex, 1, node.id);
  }
  for (const node of byType(graph, "seq/note")) {
    assert.equal(node.draggable, false, node.id);
    assert.equal(node.zIndex, 2, node.id);
  }
  // Accessible names.
  const client = graph.nodes.find((n) => n.id === "client");
  assert.equal(client.ariaLabel, "Browser, actor participant");
  const worker = graph.nodes.find((n) => n.id === "worker");
  assert.equal(
    worker.ariaLabel,
    "worker, control participant, created at message 11, destroyed at message 13",
  );
  assert.equal(
    graph.nodes.find((n) => n.id === "note:1").ariaLabel,
    "Note over Browser and Web server: TLS 1.3 handshake",
  );
  assert.equal(
    graph.nodes.find((n) => n.id === "frag:0").ariaLabel,
    "Alternatives fragment: ticket valid",
  );
  const hello = graph.edges.find((e) => e.id === "hello");
  assert.equal(
    hello.ariaLabel,
    "Browser to Web server: ClientHello, sync, TLS 1.3, secured by TLS, walkthrough step 1",
  );
  // Handles are the participant ports the compiled edges name.
  for (const edge of graph.edges) {
    const spec = compiled.spec.edges.find((e) => e.id === edge.id);
    assert.equal(edge.sourceHandle, spec.sourcePort, edge.id);
    assert.equal(edge.targetHandle, spec.targetPort, edge.id);
    assert.ok(edge.sourceHandle in SEQ_PORTS && edge.targetHandle in SEQ_PORTS);
    assert.equal(edge.zIndex, 3);
    assert.equal(edge.focusable, true);
  }
  // Drawable before the first layout: every node and edge carries geometry.
  for (const node of graph.nodes) {
    assert.ok(node.data.geometry, node.id);
    assert.ok(node.width > 0 && node.height > 0, node.id);
  }
  for (const edge of graph.edges) assert.ok(edge.data.route.points.length >= 2);
  // The kind-neutral view the panes read.
  assert.deepEqual(view.collapsed, []);
  assert.deepEqual(view.noteAnchors, {});
  assert.equal(view.legend, "auto");
  assert.equal(view.story.explicit, true);
  assert.equal(familyFor("sequence").id, "sequence");
});

test("the provisional geometry is the pure layout, and it has no overlap", () => {
  const compiled = compileText(full);
  const layout = layoutSequence(compiled.graph, compiled.sequence);
  assert.deepEqual(checkSequenceGeometry(layout), []);
  const client = compiled.graph.nodes.find((n) => n.id === "client");
  const geometry = layout.participants.find((p) => p.id === "client");
  assert.deepEqual(client.position, {
    x: geometry.x - geometry.columnWidth / 2,
    y: geometry.header.y,
  });
});

test("every word of a sequence is structure; comments are not", () => {
  const key = structureKey(compileText(full));
  assert.notEqual(key, "");
  assert.equal(structureKey(compileText(`${full}\n# a comment\n`)), key);
  assert.notEqual(
    structureKey(compileText(full.replace("ClientHello", "ClientHello v2"))),
    key,
  );
  assert.notEqual(
    structureKey(
      compileText(
        full.replace("  - client -> server: SYN", "  - client ->> server: SYN"),
      ),
    ),
    key,
    "a message kind moves activations",
  );
});

test("a patch keeps the laid-out geometry and route", () => {
  const compiled = compileText(full);
  const laid = {
    nodes: compiled.graph.nodes.map((n) => ({
      ...n,
      data: { ...n.data, geometry: { ...n.data.geometry, laid: true } },
    })),
    edges: compiled.graph.edges.map((e) => ({
      ...e,
      data: { ...e.data, route: { ...e.data.route, laid: true } },
    })),
  };
  const again = compileText(`${full}\n# same words\n`).graph;
  const patched = patchGraph(laid.nodes, laid.edges, again);
  assert.equal(patched.nodes, laid.nodes, "nothing changed: same arrays");
  assert.equal(patched.edges, laid.edges);
});

test("an authored story steps through messages and participants in written order", () => {
  const { view } = compileText(full);
  const [handshake, first] = view.story.steps;
  assert.equal(view.story.steps.length, 2);
  assert.equal(handshake.title, "Handshake");
  assert.deepEqual(handshake.edgeIds, ["hello", "resumed"]);
  assert.deepEqual(handshake.nodeIds, ["client", "server"]);
  assert.equal(handshake.camera, "fit");
  assert.deepEqual(first.edgeIds, []);
  assert.deepEqual(first.nodeIds, ["client", "server"]);
  assert.deepEqual(first.callouts, [
    { at: "server", text: "Serves the page." },
  ]);
});

test("without a story, step: on messages is the walk-through", () => {
  const text = [
    `diagram: "2"`,
    "kind: sequence",
    "messages:",
    "  - a -> b:",
    "      label: second",
    "      step: 2",
    "  - b --> a",
    "  - a -> b:",
    "      step: 1",
    "  - b -> c:",
    "      label: third",
    "      step: 3",
    "",
  ].join("\n");
  const { view, issues } = compileText(text);
  assert.deepEqual(issues, []);
  assert.equal(view.story.explicit, false);
  assert.deepEqual(
    view.story.steps.map((s) => [s.id, s.title, s.edgeIds]),
    [
      ["step:1", "a → b", ["msg:2"]],
      ["step:2", "second", ["msg:0"]],
      ["step:3", "third", ["msg:3"]],
    ],
  );
  assert.deepEqual(view.story.steps[2].nodeIds, ["b", "c"]);
});

test("the story camera frames the message rows of a step", () => {
  const { graph, view } = compileText(full);
  const step = view.story.steps[0];
  const frame = story.sequenceStepFrame(step.edgeIds, graph.edges);
  const rows = graph.edges
    .filter((e) => step.edgeIds.includes(e.id))
    .map((e) => e.data.route);
  assert.equal(frame.y, Math.min(...rows.map((r) => r.rowTop)));
  assert.equal(
    frame.y + frame.height,
    Math.max(...rows.map((r) => r.rowBottom)),
  );
  for (const r of rows)
    for (const p of r.points)
      assert.ok(p.x > frame.x && p.x < frame.x + frame.width);
  assert.equal(story.sequenceStepFrame([], graph.edges), null);
  assert.equal(
    story.sequenceStepFrame(view.story.steps[1].edgeIds, graph.edges),
    null,
    "a participant-only step frames its participants instead",
  );
});

test("publishing keeps the sequence vocabulary, notes included (owner decision 2026-10-04)", () => {
  const published = sanitizePublishedText(
    full.replace(
      "    text: Opens a TCP connection first.",
      "    text: Opens a TCP connection first.\n    private: SECRET_NOTE_FIELD",
    ),
  );
  assert.match(published, /^kind: sequence$/m);
  assert.match(published, /^notes:/m);
  assert.doesNotMatch(
    published,
    /SECRET_NOTE_FIELD/,
    "unknown note keys stay out",
  );
  const before = compileText(full);
  const after = compileText(published);
  assert.equal(after.ok, true, JSON.stringify(after.issues));
  // The same scene, notes and their rows included: the viewer draws what the canvas draws.
  assert.deepEqual(
    after.graph.nodes.map((n) => [n.id, n.type, n.data, n.position]),
    before.graph.nodes.map((n) => [n.id, n.type, n.data, n.position]),
  );
  assert.deepEqual(
    after.graph.edges.map((e) => [e.id, e.data]),
    before.graph.edges.map((e) => [e.id, e.data]),
  );
  assert.equal(
    after.graph.nodes.filter((n) => n.type === "seq/note").length,
    3,
  );
  assert.deepEqual(after.view.story, before.view.story);
  // A v1 file never gains a kind it did not read.
  assert.doesNotMatch(
    sanitizePublishedText(`diagram: "1"\nkind: sequence\nnodes: [{id: a}]\n`),
    /kind:/,
  );
});

test("architecture note words are still left out of a published file", () => {
  const text = [
    `diagram: "1"`,
    "nodes:",
    "  - { id: a, title: Start }",
    "  - { id: b, title: Finish }",
    "  - { id: n, type: note, title: SECRET_NOTE_NODE }",
    "notes: [{ at: a, text: SECRET_NOTE_COLLECTION }]",
    "flows: [a -> b]",
    "",
  ].join("\n");
  const published = sanitizePublishedText(text);
  assert.doesNotMatch(published, /SECRET_NOTE/);
  // The note's words stay private; only an invisible placeholder keeps its room so the
  // viewer lays out what the editor did (viewer-layout-parity.test.mjs).
  const compiled = compileText(published);
  assert.equal(compiled.ok, true);
  assert.deepEqual(
    compiled.graph.nodes
      .filter((n) => n.type !== "arch/note")
      .map((n) => n.id)
      .sort(),
    ["a", "b"],
  );
  assert.deepEqual(
    compiled.graph.nodes.filter((n) => n.type === "arch/note").map((n) => n.id),
    ["note:0"],
  );
  // The same file written as v2 architecture keeps the rule too.
  const v2 = sanitizePublishedText(
    text.replace(`diagram: "1"`, `diagram: "2"\nkind: architecture`),
  );
  assert.match(v2, /^kind: architecture$/m);
  assert.doesNotMatch(v2, /SECRET_NOTE/);
});

test("a shorthand async message with a mapping stays async, in the scene and its name", async () => {
  const text = [
    `diagram: "2"`,
    "kind: sequence",
    "participants:",
    "  - { id: a, title: Browser, type: actor }",
    "  - { id: b, title: Web server }",
    "messages:",
    "  - a ->> b:",
    "      label: SYN",
    "      protocol: TCP",
    "  - a ->> b: { label: ACK }",
    "",
  ].join("\n");
  const compiled = compileText(text);
  assert.deepEqual(compiled.issues, []);
  assert.deepEqual(
    compiled.graph.edges.map((e) => [e.data.kind, e.ariaLabel]),
    [
      ["async", "Browser to Web server: SYN, async, TCP"],
      ["async", "Browser to Web server: ACK, async"],
    ],
  );
  // The HTTPS starter opens the same way.
  const https = compileText(
    await readFile(
      `${root}/workspace/starters/sequence/https-handshake.yaml`,
      "utf8",
    ),
  );
  assert.equal(https.graph.edges[0].data.kind, "async");
  assert.equal(
    https.graph.edges[0].ariaLabel,
    "Browser to Web server: SYN, async, TCP",
  );
});

test("fragment tabs and guards are never under a lifeline or bar: the stacking order", async () => {
  // The defect this pins: frames were drawn at z -1, under the participants (z 0), so an
  // activation bar crossing a tab cut its operator ("opt" read "pt").
  const compiled = compileText(full);
  const laid = await layoutWithFamily(
    familyFor("sequence"),
    compiled.graph,
    { direction: "TB", collapse: [] },
    () => undefined,
  );
  for (const graph of [compiled.graph, laid]) {
    const z = (type) =>
      graph.nodes.filter((n) => n.type === type).map((n) => n.zIndex);
    const frames = z("seq/fragment");
    const highestFrame = Math.max(...frames);
    assert.ok(
      Math.min(...frames) - Math.max(...z("seq/participant")) >= 1,
      "frames over lifelines and bars",
    );
    assert.ok(
      Math.min(...z("seq/note")) - highestFrame >= 1,
      "notes over frames",
    );
    assert.ok(
      Math.min(...graph.edges.map((e) => e.zIndex)) - highestFrame >= 1,
      "messages over frames",
    );
  }
  // The frame is see-through and takes no pointer; the tab and the guards are opaque.
  const frag = laid.nodes.find((n) => n.id === "frag:0");
  const html = renderToStaticMarkup(
    createElement(FragmentNode, { data: frag.data }),
  );
  const after = (slot) =>
    html
      .split(`data-slot="${slot}" `)
      .slice(1)
      .map((chunk) => chunk.slice(0, 240));
  const [frame] = after("seq-fragment");
  assert.ok(frame.includes("bg-transparent"), frame);
  assert.ok(frame.includes("pointer-events-none"), frame);
  assert.ok(after("seq-fragment-tab")[0].includes("fill-card"));
  const guards = after("seq-fragment-guard");
  assert.ok(guards.length >= 2, "title and separator guards");
  for (const guard of guards) assert.ok(guard.includes("bg-background"), guard);
});

test("a sequence whose participant has a ws/ ref publishes self-contained, the same picture", async () => {
  // Review round 2: the ref was kept, but nothing embedded the file it names (only node refs are
  // walked), so publishing threw "A required reference was not embedded."
  const text = full.replace(
    "  - id: client\n    title: Browser\n",
    "  - id: client\n    ref: ws/private-customer/browser\n    title: Browser\n",
  );
  assert.deepEqual(compileText(text).issues, [], "the canvas draws it");
  const snapshot = await createViewerSnapshot({
    text,
    theme: "light",
    catalog: [],
    iconNames: new Set(["lucide/box", "lucide/server"]),
    // DG-115 (owner 2026-10-27, was: the ref dropped, nothing read): the participant keeps
    // its ref, renamed to an embedded copy of the file it names.
    loadDocument: async (path) => {
      assert.equal(path, "private-customer/browser.yaml");
      return "diagram: '1'\ntitle: Browser\nnodes:\n  - { id: a, title: A }\n";
    },
    loadIcon: async () => ({
      label: "x",
      src: "data:image/svg+xml;base64,PHN2Zy8+",
    }),
  });
  assert.deepEqual(Object.keys(snapshot.documents), [
    "published.yaml",
    "embedded/component-1.yaml",
  ]);
  const published = snapshot.documents["published.yaml"];
  assert.doesNotMatch(
    published,
    /private-customer/,
    "the ref names no unpublished file",
  );
  assert.match(published, /ref: ws\/embedded\/component-1\.yaml/);
  const before = compileText(text);
  const after = compileText(published);
  assert.equal(after.ok, true, JSON.stringify(after.issues));
  const withoutRef = ({ ref: _ref, ...data }) => data;
  assert.deepEqual(
    after.graph.nodes.map((n) => [
      n.id,
      withoutRef(n.data),
      n.position,
      n.ariaLabel,
    ]),
    before.graph.nodes.map((n) => [
      n.id,
      withoutRef(n.data),
      n.position,
      n.ariaLabel,
    ]),
  );
  assert.deepEqual(
    after.graph.edges.map((e) => [e.id, e.data, e.ariaLabel]),
    before.graph.edges.map((e) => [e.id, e.data, e.ariaLabel]),
  );
});

test("the story camera frame includes every callout pin, however far its column", () => {
  // Review round 2: the frame was the messages' span only, so a callout on a column further
  // right put its pin out of view.
  const text = full.replace(
    /^story:\n(?:[ ].*\n)*/m,
    [
      "story:",
      "  steps:",
      "    - title: Far pin",
      "      targets: [hello]",
      "      callouts:",
      "        - { at: cache, text: Holds the ticket. }",
      "",
    ].join("\n"),
  );
  const { graph, view, issues } = compileText(text);
  assert.deepEqual(issues, []);
  const step = view.story.steps[0];
  const cache = graph.nodes.find((n) => n.id === "cache");
  const pinX = cache.position.x + cache.width / 2;
  const rows = story.sequenceStepFrame(step.edgeIds, graph.edges);
  assert.ok(
    rows.x + rows.width < pinX,
    "the message rows alone end left of the pin",
  );
  const frame = story.sequenceCameraFrame(step, graph.edges, () => pinX);
  const pin = {
    left: pinX - story.CALLOUT_PIN_HALF_WIDTH,
    right: pinX + story.CALLOUT_PIN_HALF_WIDTH,
    top: rows.y - story.CALLOUT_PIN_HEIGHT,
  };
  assert.ok(
    frame.x <= pin.left - 16,
    `frame left ${frame.x} vs pin ${pin.left}`,
  );
  assert.ok(
    frame.x + frame.width >= pin.right + 16,
    "frame reaches past the pin",
  );
  assert.ok(frame.y <= pin.top, "frame includes the pin height");
  assert.ok(
    frame.x <= rows.x && frame.y + frame.height >= rows.y + rows.height,
    "and the rows",
  );
  // No callout: the rows exactly.
  assert.deepEqual(
    story.sequenceCameraFrame(
      { ...step, callouts: [] },
      graph.edges,
      () => pinX,
    ),
    rows,
  );
});
