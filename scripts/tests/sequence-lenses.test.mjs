// DG-92 S4a2 — the Compact lens of the `sequence` family, the message-kind legend, the sequence
// lens store and the story rule. Pure and Node-only; the browser half is tests/sequence-lenses.mjs.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { module: m } = await runnerImport(
  join(root, "scripts/tests/fixtures/sequence-lenses-entry.ts"),
  { root, configFile: false, logLevel: "error" },
);
const K = m.SEQ_METRICS;
const read = (path) => readFile(join(root, path), "utf8");

function compile(text) {
  const { ast, issues } = m.checkText(text, m.ICON_NAMES);
  const bad = issues.filter((i) => i.code !== "kind-not-implemented");
  assert.deepEqual(
    bad.map((i) => `${i.code}: ${i.message}`).slice(0, 3),
    [],
    "test input is valid",
  );
  const { spec, view } = m.compileSequence(ast);
  return { scene: spec, view };
}
const lay = (text, lens) => {
  const { scene, view } = compile(text);
  return m.layoutSequence(scene, view, m.estimateMeasure, { lens });
};
const seq = (body) => `diagram: "2"\nkind: sequence\n${body}`;
const returns = (scene) =>
  scene.edges.filter((e) => e.data.kind === "return").length;

function longSequence(count) {
  const lines = ["participants:", "  - id: a", "  - id: b", "messages:"];
  for (let i = 0; i < count; i++)
    lines.push(`  - a ${i % 2 ? "-->" : "->"} b: step ${i}`);
  lines.push("fragments:", "  - type: loop", "    from: 2", "    to: 25");
  return seq(lines.join("\n"));
}

const inputs = {
  full: await read("src/spec/dialect/__fixtures__/valid-sequence-full.yaml"),
  https: await read("workspace/starters/sequence/https-handshake.yaml"),
  long: longSequence(80),
};

test("full is the default: the lens option changes nothing for it", () => {
  for (const [name, text] of Object.entries(inputs)) {
    const { scene, view } = compile(text);
    const plain = m.layoutSequence(scene, view, m.estimateMeasure);
    const full = m.layoutSequence(scene, view, m.estimateMeasure, {
      lens: "full",
    });
    assert.deepEqual(full, plain, name);
  }
});

test("compact: no returns, no bars, rows close up, geometry clean in both lenses", () => {
  for (const [name, text] of Object.entries(inputs)) {
    const { scene } = compile(text);
    const full = lay(text, "full");
    const compact = lay(text, "compact");
    const hidden = returns(scene);
    assert.ok(hidden > 0, `${name} has returns`);
    assert.equal(compact.messages.length, full.messages.length - hidden, name);
    assert.equal(compact.activations.length, 0, name);
    assert.ok(full.activations.length > 0, name);
    assert.ok(compact.height < full.height, `${name} is shorter`);
    for (const g of compact.messages)
      assert.notEqual(
        scene.edges.find((e) => e.id === g.id).data.kind,
        "return",
      );
    // Rows are still in order and still do not overlap.
    const rows = [...compact.messages].sort((a, b) => a.rowTop - b.rowTop);
    rows.forEach((g, i) => {
      if (i > 0) assert.ok(g.rowTop >= rows[i - 1].rowBottom - 0.01, name);
    });
    assert.deepEqual(m.checkSequenceGeometry(full), [], `${name} full`);
    assert.deepEqual(m.checkSequenceGeometry(compact), [], `${name} compact`);
  }
});

test("compact: a message end sits on its lifeline, as no bar covers it", () => {
  const compact = lay(inputs.https, "compact");
  for (const g of compact.messages) {
    const ends = [g.points[0], g.points.at(-1)];
    for (const p of ends) {
      const near = compact.participants.some(
        (q) =>
          Math.abs(q.x - p.x) < 0.6 ||
          (p.y >= q.header.y && p.y <= q.header.y + q.header.height + 0.6) ||
          q.destroyY !== undefined,
      );
      assert.ok(near, g.id);
    }
  }
});

test("compact: a fragment that only spanned returns is gone; one that kept a row shrinks", () => {
  const text = seq(
    [
      "participants:",
      "  - id: a",
      "  - id: b",
      "messages:",
      "  - a -> b: call",
      "  - b --> a: back one",
      "  - b --> a: back two",
      "  - a -> b: again",
      "fragments:",
      "  - type: opt",
      "    title: only returns",
      "    from: 2",
      "    to: 3",
      "  - type: loop",
      "    title: calls and a return",
      "    from: 1",
      "    to: 2",
    ].join("\n"),
  );
  const full = lay(text, "full");
  const compact = lay(text, "compact");
  assert.equal(full.fragments.length, 2);
  assert.equal(compact.fragments.length, 1, "the opt had no row left");
  const loopFull = full.fragments.find((f) => f.depth === 0 && f.rect.height);
  assert.ok(loopFull);
  const loop = compact.fragments[0];
  const loopFullBox = full.fragments.at(-1);
  assert.ok(loop.rect.height < loopFullBox.rect.height, "the loop shrank");
  assert.deepEqual(m.checkSequenceGeometry(compact), []);
  // A nested dead child does not widen its live parent.
  const nested = seq(
    [
      "participants:",
      "  - id: a",
      "  - id: b",
      "  - id: c",
      "messages:",
      "  - a -> b: call",
      "  - c --> a: far return",
      "  - a -> b: again",
      "fragments:",
      "  - type: loop",
      "    from: 1",
      "    to: 3",
      "    fragments:",
      "      - type: opt",
      "        from: 2",
      "        to: 2",
    ].join("\n"),
  );
  const parent = lay(nested, "compact").fragments[0];
  const cx = lay(nested, "compact").participants.find((p) => p.id === "c").x;
  assert.ok(parent.rect.x + parent.rect.width < cx, "frame stays off c");
});

test("compact paging: fewer rows, so no more sheets than full, each still between rows", () => {
  const full = lay(inputs.long, "full");
  const compact = lay(inputs.long, "compact");
  assert.ok(full.sheets.length > 1);
  assert.ok(compact.sheets.length <= full.sheets.length);
  assert.equal(compact.sheets.at(-1).bottom, compact.height);
  for (const s of compact.sheets)
    for (const g of compact.messages)
      assert.ok(!(g.rowTop < s.top && g.rowBottom > s.top), "no straddle");
});

test("the family hides returns and dead fragments in compact and restores them in full", async () => {
  const { scene } = compile(inputs.full);
  const sizes = new Map();
  const options = { direction: "LR", noteAnchors: {}, collapse: [] };
  const compact = await m.sequenceFamily.layout(
    { nodes: scene.nodes, edges: scene.edges },
    sizes,
    { ...options, sequenceLens: "compact" },
  );
  const hiddenEdges = compact.edges.filter((e) => e.hidden);
  assert.equal(hiddenEdges.length, returns(scene));
  for (const e of hiddenEdges) assert.equal(e.data.kind, "return");
  for (const e of compact.edges.filter((x) => !x.hidden))
    assert.ok(e.data.route, "a drawn message has its route");
  assert.equal(compact.sequence.activations.length, 0);
  for (const n of compact.nodes.filter((x) => x.type === "seq/participant"))
    assert.equal(n.data.geometry.activations.length, 0);
  // The canvas feeds the compact result back in when the lens returns to full.
  const full = await m.sequenceFamily.layout(
    { nodes: compact.nodes, edges: compact.edges },
    sizes,
    { ...options, sequenceLens: "full" },
  );
  assert.equal(full.edges.filter((e) => e.hidden).length, 0);
  assert.equal(full.nodes.filter((n) => n.hidden).length, 0);
  const plain = await m.sequenceFamily.layout(
    { nodes: scene.nodes, edges: scene.edges },
    sizes,
    options,
  );
  assert.deepEqual(
    full.sequence.messages.map((g) => g.points),
    plain.sequence.messages.map((g) => g.points),
    "full after compact is exactly full",
  );
});

test("the sequence lens table and the architecture guard", () => {
  assert.deepEqual([...m.KIND_LENSES.sequence], ["full", "compact"]);
  assert.equal(m.kindHasSequenceLens("sequence"), true);
  assert.equal(m.kindHasSequenceLens("architecture"), false);
  assert.equal(m.kindHasDiagramControls("sequence"), false);
});

test("stories: a selected step always draws Full, the choice returns after", () => {
  assert.equal(m.effectiveSequenceLens("compact", null), "compact");
  assert.equal(m.effectiveSequenceLens("compact", 0), "full");
  assert.equal(m.effectiveSequenceLens("compact", 4), "full");
  assert.equal(m.effectiveSequenceLens("full", null), "full");
  m.sequenceLensActions.set("compact");
  assert.equal(m.sequenceLensStore.get().lens, "compact");
  m.sequenceLensActions.toggle();
  assert.equal(m.sequenceLensStore.get().lens, "full");
});

const edgeOf = (id, index, kind, hidden) => ({
  id,
  source: "a",
  target: "b",
  type: "seq/message",
  ...(hidden && { hidden: true }),
  data: { kind, index },
});

test("the legend lists exactly the message kinds drawn, in message order", () => {
  const edges = [
    edgeOf("m2", 2, "return"),
    edgeOf("m0", 0, "sync"),
    edgeOf("m1", 1, "async"),
    edgeOf("m3", 3, "sync"),
    edgeOf("m4", 4, "self"),
  ];
  const spec = m.buildLegendForKind("sequence", [], edges, "auto");
  assert.deepEqual(spec.messageKinds, ["sync", "async", "return", "self"]);
  assert.deepEqual(spec.owners, []);
  assert.deepEqual(spec.edgeKinds, []);
  // Compact hides the return edge, so the legend does not name it.
  const compact = edges.map((e) =>
    e.data.kind === "return" ? { ...e, hidden: true } : e,
  );
  assert.deepEqual(
    m.buildLegendForKind("sequence", [], compact, "auto").messageKinds,
    ["sync", "async", "self"],
  );
});

test("the legend follows legend modes: none, an explicit list, auto", () => {
  const edges = [edgeOf("m0", 0, "sync"), edgeOf("m1", 1, "create")];
  assert.equal(m.buildLegendForKind("sequence", [], edges, "none"), null);
  assert.deepEqual(
    m.buildLegendForKind("sequence", [], edges, ["edges"]).messageKinds,
    ["sync", "create"],
  );
  assert.deepEqual(
    m.buildLegendForKind("sequence", [], edges, ["owners", "providers"])
      .messageKinds,
    [],
    "a list that does not name edges lists no kind",
  );
  assert.deepEqual(
    m.buildLegendForKind("sequence", [], [], "auto").messageKinds,
    [],
  );
});

test("every message kind has a legend label and a look the renderer shares", () => {
  for (const kind of Object.keys(m.MESSAGE_LOOK)) {
    assert.ok(m.MESSAGE_KIND_LABEL[kind], kind);
    assert.ok(["filled", "open"].includes(m.MESSAGE_LOOK[kind].head));
  }
  assert.equal(m.MESSAGE_LOOK.sync.head, "filled");
  assert.equal(m.MESSAGE_LOOK.async.head, "open");
  assert.equal(m.MESSAGE_LOOK.return.dash !== undefined, true);
  assert.equal(m.MESSAGE_LOOK.sync.dash, undefined);
});

test("layoutSequenceScene gives the export the same sheets the canvas layout has", () => {
  const { scene, view } = compile(inputs.long);
  const direct = m.layoutSequence(scene, view, m.estimateMeasure);
  const viaScene = m.layoutSequenceScene(scene, "full", m.estimateMeasure);
  assert.deepEqual(viaScene.sheets, direct.sheets);
  assert.ok(viaScene.sheets.length > 1);
  assert.equal(K.SHEET_HEADER_BAND, viaScene.sheets[1].headerHeight);
});
