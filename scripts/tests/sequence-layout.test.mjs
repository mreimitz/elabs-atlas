// DG-92 S2 — the `sequence` layout family: order, column widths, rows, activations, fragments,
// notes, create/destroy, paging, determinism, the geometry check and the registry path.
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { module: m } = await runnerImport(
  join(root, "scripts/tests/fixtures/sequence-layout-entry.ts"),
  { root, configFile: false, logLevel: "error" },
);
const K = m.SEQ_METRICS;
const fixtureDir = join(root, "src/spec/dialect/__fixtures__");
const fixture = (name) => readFile(join(fixtureDir, name), "utf8");

/** text -> { scene, view } (the scene is the compiled FlowSpec). */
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
const lay = (text, measure) => {
  const { scene, view } = compile(text);
  return m.layoutSequence(scene, view, measure);
};
const seq = (body) => `diagram: "2"\nkind: sequence\n${body}`;
const p = (layout, id) => layout.participants.find((x) => x.id === id);
const msg = (layout, index) => layout.messages.find((x) => x.index === index);
const frag = (layout, id) => layout.fragments.find((x) => x.id === id);
const within = (inner, outer) =>
  inner.x >= outer.x &&
  inner.y >= outer.y &&
  inner.x + inner.width <= outer.x + outer.width &&
  inner.y + inner.height <= outer.y + outer.height;

test("order: authored participants keep their order; inferred ones follow first appearance", () => {
  const authored = lay(
    seq(
      "participants:\n  - id: b\n  - id: a\n  - id: c\nmessages:\n  - a -> b: x\n  - c -> a: y\n",
    ),
  );
  assert.deepEqual(
    authored.participants.map((x) => x.id),
    ["b", "a", "c"],
  );
  assert.ok(p(authored, "b").x < p(authored, "a").x);
  assert.ok(p(authored, "a").x < p(authored, "c").x);
  const inferred = lay(seq("messages:\n  - z -> y: x\n  - x -> z: y\n"));
  assert.deepEqual(
    inferred.participants.map((x) => x.id),
    ["z", "y", "x"],
  );
  assert.deepEqual(
    inferred.participants.map((x) => x.order),
    [0, 1, 2],
  );
});

test("a long label widens the gap it crosses and nothing else", () => {
  const short = lay(seq("messages:\n  - a -> b: hi\n  - b -> c: ok\n"));
  const long = lay(
    seq(
      `messages:\n  - a -> b: hi\n  - b -> c: ${"a long message label ".repeat(8)}\n`,
    ),
  );
  const gap = (l, i, j) => l.participants[j].x - l.participants[i].x;
  assert.equal(gap(long, 0, 1), gap(short, 0, 1));
  assert.ok(gap(long, 1, 2) > gap(short, 1, 2));
  const box = msg(long, 1).labelBox;
  assert.ok(
    box.width <= K.LABEL_MAX + 40,
    "the text wraps at the maximum width",
  );
  assert.ok(box.height > K.LINE_H * 2, "a long label wraps onto several lines");
  assert.ok(gap(long, 1, 2) >= box.width + 40);
  assert.ok(long.participants.every((x) => x.columnWidth >= x.header.width));
});

test("rows are cumulative, ordered and non-overlapping; the line sits under its label", () => {
  const l = lay(
    seq("messages:\n  - a -> b: one\n  - b -> a: two\n  - a ->> b\n"),
  );
  for (let i = 0; i < l.messages.length; i++) {
    const g = l.messages[i];
    assert.ok(g.rowTop < g.y && g.y < g.rowBottom);
    if (i > 0) assert.ok(g.rowTop >= l.messages[i - 1].rowBottom);
    if (g.labelBox) assert.ok(g.labelBox.y + g.labelBox.height <= g.y);
  }
  assert.equal(msg(l, 2).labelBox, undefined);
  assert.equal(l.sheets.length, 1);
  assert.equal(l.sheets[0].headerHeight, 0);
});

test("activations: nested sync, return closing LIFO, self one deeper, destroy closing all, async none", () => {
  const l = lay(
    seq(
      [
        "messages:",
        "  - a -> b: outer", // 0 opens b d0
        "  - b -> b: inner self", // 1 self bar d1
        "  - b -> c: call", // 2 opens c d0
        "  - c --> b: back", // 3 closes c
        "  - a ->> b: fire", // 4 async
        "  - b --> a: done", // 5 closes b d0
        "  - a -> c:", // 6
        "      kind: destroy",
      ].join("\n"),
    ),
  );
  const bar = (id, from) =>
    l.activations.find((a) => a.participant === id && a.from === from);
  const outer = bar("b", 0);
  assert.equal(outer.depth, 0);
  assert.equal(outer.to, 5);
  assert.equal(bar("b", 1).depth, 1, "a self message is one level deeper");
  assert.equal(bar("b", 1).rect.height, K.LOOP_H, "a self bar covers its loop");
  assert.equal(bar("b", 1).rect.y, msg(l, 1).y);
  assert.equal(
    bar("b", 1).rect.x - outer.rect.x,
    K.BAR_STEP,
    "a nested bar is offset by the depth step",
  );
  assert.equal(bar("c", 2).to, 3, "the return closes the bar it answers");
  assert.ok(
    l.activations.every((a) => a.from !== 4),
    "async opens no bar",
  );
  assert.equal(outer.rect.y + outer.rect.height, msg(l, 5).y + K.BAR_PAD);
  assert.ok(outer.rect.y <= msg(l, 0).y);
  assert.equal(p(l, "c").destroyY, msg(l, 6).y);
  assert.equal(p(l, "c").lifelineTop + p(l, "c").lifelineHeight, msg(l, 6).y);
  assert.equal(
    msg(l, 0).points[1].x,
    outer.rect.x,
    "a rightward sync lands on the new bar's left edge",
  );
  assert.equal(
    msg(l, 5).points[0].x,
    outer.rect.x,
    "a leftward return leaves the closing bar's left edge",
  );
});

test("destroy closes every open bar on its target at the destroy row", () => {
  const l = lay(
    seq(
      "messages:\n  - a -> b: one\n  - a -> b: two\n  - a -> b:\n      kind: destroy\n",
    ),
  );
  const bars = l.activations.filter((a) => a.participant === "b");
  assert.equal(bars.length, 2);
  for (const b of bars) {
    assert.equal(b.to, 2);
    assert.equal(b.rect.y + b.rect.height, msg(l, 2).y, "closed at the X");
  }
  assert.deepEqual(
    bars.map((b) => b.depth),
    [0, 1],
  );
});

test("self messages add loop height and a right-hand label", () => {
  const plain = lay(seq("messages:\n  - a -> b: x\n"));
  const self = lay(seq("messages:\n  - a -> a: think hard\n  - a -> b: x\n"));
  const g = msg(self, 0);
  assert.equal(g.points.length, 4);
  assert.deepEqual(g.loop, { width: K.LOOP_W, height: K.LOOP_H });
  assert.ok(g.rowBottom - g.rowTop >= K.LOOP_H + 16);
  assert.ok(g.labelBox.x >= g.points[1].x, "the label sits right of the loop");
  assert.ok(self.height > plain.height);
  assert.equal(g.points[0].x, g.points[3].x);
  assert.equal(g.points[0].y, g.y);
  assert.equal(g.points[3].y, g.y + K.LOOP_H);
});

test("fragments: nested padding, tab space and the else separator", () => {
  const l = lay(
    seq(
      [
        "messages:",
        "  - a -> b: one",
        "  - b -> c: two",
        "  - c -> a: three",
        "  - a -> b: four",
        "fragments:",
        "  - type: alt",
        "    title: ok",
        "    from: 1",
        "    to: 4",
        "    else:",
        "      - at: 3",
        "        title: failed",
        "    fragments:",
        "      - type: opt",
        "        from: 2",
        "        to: 2",
      ].join("\n"),
    ),
  );
  const alt = frag(l, "frag:0");
  const opt = frag(l, "frag:1");
  assert.ok(
    within(opt.rect, alt.rect),
    "the nested frame sits inside its parent",
  );
  assert.ok(opt.rect.x > alt.rect.x && opt.rect.width < alt.rect.width);
  assert.ok(alt.rect.y <= msg(l, 0).rowTop - K.TAB_H, "tab space above row 0");
  assert.ok(alt.rect.y + alt.rect.height >= msg(l, 3).rowBottom + K.END_PAD);
  assert.equal(alt.separators.length, 1);
  const sep = alt.separators[0];
  assert.ok(
    sep.y >= msg(l, 1).rowBottom && sep.y + K.SEP_H <= msg(l, 2).rowTop,
    "separator between rows 1 and 2",
  );
  assert.ok(sep.titleAnchor.y > sep.y);
  assert.deepEqual(alt.tab, {
    x: alt.rect.x,
    y: alt.rect.y,
    width: alt.tab.width,
    height: K.TAB_H,
  });
  assert.ok(alt.titleAnchor.x >= alt.tab.x + alt.tab.width);
});

test("fragments starting on one row stack their tabs; ones ending on a row nest their padding", () => {
  const l = lay(
    seq(
      "messages:\n  - a -> b: x\n  - a -> b: y\nfragments:\n  - type: loop\n    from: 1\n    to: 2\n    fragments:\n      - type: opt\n        from: 1\n        to: 2\n",
    ),
  );
  const outer = frag(l, "frag:0");
  const inner = frag(l, "frag:1");
  assert.ok(
    inner.rect.y >= outer.rect.y + K.TAB_H,
    "inner tab below outer tab",
  );
  assert.ok(
    inner.rect.y + inner.rect.height < outer.rect.y + outer.rect.height,
  );
  assert.ok(within(inner.rect, outer.rect));
});

test("par uses its `and` operands as separators", () => {
  const l = lay(
    seq(
      "messages:\n  - a -> b: x\n  - a -> b: y\nfragments:\n  - type: par\n    from: 1\n    to: 2\n    and:\n      - at: 2\n        title: second\n",
    ),
  );
  const par = frag(l, "frag:0");
  assert.equal(par.separators.length, 1);
  assert.ok(par.separators[0].y >= msg(l, 0).rowBottom);
  assert.ok(par.separators[0].y < msg(l, 1).rowTop);
});

test("notes: a note takes its own band below `after`, or above row 0 without it", () => {
  const l = lay(
    seq(
      [
        "participants:",
        "  - id: a",
        "  - id: b",
        "messages:",
        "  - a -> b: one",
        "  - b -> a: two",
        "notes:",
        "  - at: a",
        "    text: before everything",
        "  - at: [a, b]",
        "    text: after the first call",
        "    after: 1",
        "  - at: b",
        "    side: right",
        "    text: beside",
        "    after: 2",
      ].join("\n"),
    ),
  );
  const [first, second, third] = l.notes;
  assert.ok(first.rect.y + first.rect.height <= msg(l, 0).rowTop);
  assert.ok(
    second.rect.y >= msg(l, 0).rowBottom &&
      second.rect.y + second.rect.height <= msg(l, 1).rowTop,
  );
  const a = p(l, "a").x;
  const b = p(l, "b").x;
  assert.ok(
    second.rect.x < a && second.rect.x + second.rect.width > b,
    "over both spans both lifelines",
  );
  assert.ok(third.rect.x >= b, "a right note sits right of its lifeline");
  assert.ok(third.rect.y >= msg(l, 1).rowBottom);
  assert.deepEqual(m.checkSequenceGeometry(l), []);
});

test("create places the header at its row; destroy ends the lifeline", async () => {
  const l = lay(await fixture("valid-sequence-full.yaml"));
  const worker = p(l, "worker");
  const create = msg(l, 10);
  assert.equal(worker.header.y + worker.header.height / 2, create.y);
  assert.equal(worker.lifelineTop, worker.header.y + worker.header.height);
  assert.ok(worker.header.y > p(l, "server").header.y);
  assert.equal(worker.destroyY, msg(l, 12).y);
  assert.equal(worker.lifelineHeight, msg(l, 12).y - worker.lifelineTop);
  assert.equal(
    create.points[1].x,
    worker.header.x,
    "a rightward create lands on the header's left edge",
  );
  const critical = l.fragments.find(
    (f) =>
      f.depth === 0 &&
      f.rect.y < worker.header.y &&
      f.rect.y + f.rect.height > worker.header.y,
  );
  assert.ok(
    critical &&
      critical.rect.x + critical.rect.width >=
        worker.header.x + worker.header.width,
    "a frame holds the header created inside it",
  );
  const top = p(l, "client");
  assert.equal(top.header.y, K.HEADER_TOP);
  assert.equal(
    top.lifelineTop + top.lifelineHeight,
    l.height - K.MARGIN,
    "lifelines run to the bottom",
  );
});

function longSequence(count) {
  const lines = ["participants:", "  - id: a", "  - id: b", "messages:"];
  for (let i = 0; i < count; i++)
    lines.push(`  - a ${i % 2 ? "-->" : "->"} b: step ${i}`);
  lines.push(
    "fragments:",
    "  - type: loop",
    "    from: 2",
    `    to: ${Math.min(count, 25)}`,
  );
  lines.push(
    "notes:",
    "  - at: a",
    "    text: mid note",
    `    after: ${Math.min(count, 30)}`,
  );
  return seq(lines.join("\n"));
}

test("a long sequence pages between rows only; a short one stays on one sheet", () => {
  const l = lay(longSequence(80));
  assert.ok(l.sheets.length > 1);
  assert.equal(l.sheets[0].top, 0);
  assert.equal(l.sheets.at(-1).bottom, l.height);
  l.sheets.forEach((s, i) => {
    assert.equal(s.index, i);
    assert.equal(s.headerHeight, i === 0 ? 0 : K.SHEET_HEADER_BAND);
    if (i > 0)
      assert.equal(s.top, l.sheets[i - 1].bottom, "sheets tile the drawing");
    if (i < l.sheets.length - 1)
      assert.ok(s.bottom - s.top <= K.SHEET_BUDGET + 120);
  });
  for (const s of l.sheets) {
    for (const g of l.messages) {
      assert.ok(
        !(g.rowTop < s.top && g.rowBottom > s.top),
        `message ${g.index} straddles a break`,
      );
      if (s.index > 0)
        assert.ok(
          !(g.rowTop >= s.top && g.rowTop < s.top + s.headerHeight),
          "row inside a header band",
        );
    }
    if (s.top === 0) continue;
    for (const n of l.notes)
      assert.ok(!(n.rect.y < s.top && n.rect.y + n.rect.height > s.top));
    for (const f of l.fragments)
      assert.ok(!(f.tab.y < s.top && f.tab.y + f.tab.height > s.top));
  }
  assert.equal(
    l.messages.filter((g) => g.sheet >= 0 && g.sheet < l.sheets.length).length,
    80,
  );
  for (const s of l.sheets) {
    const own = l.messages.filter((g) => g.sheet === s.index);
    assert.equal(s.firstMessage, own[0].index);
    assert.equal(s.lastMessage, own.at(-1).index);
  }
  const short = lay(longSequence(8));
  assert.equal(short.sheets.length, 1);
  assert.equal(short.sheets[0].bottom, short.height);
});

test("the same input lays out byte-identically", async () => {
  const text = await fixture("valid-sequence-full.yaml");
  assert.equal(JSON.stringify(lay(text)), JSON.stringify(lay(text)));
});

test("checkSequenceGeometry: zero issues on every valid sequence fixture", async () => {
  const names = (await readdir(fixtureDir)).filter((n) =>
    /^valid-sequence-.*\.yaml$/.test(n),
  );
  assert.ok(names.length >= 2);
  for (const name of names) {
    const l = lay(await fixture(name));
    assert.deepEqual(m.checkSequenceGeometry(l), [], name);
  }
  assert.deepEqual(m.checkSequenceGeometry(lay(longSequence(80))), []);
});

test("checkSequenceGeometry catches broken layouts", async () => {
  const text = await fixture("valid-sequence-full.yaml");
  const labels = (l) => l.messages.filter((g) => g.labelBox);
  const codes = (l) => new Set(m.checkSequenceGeometry(l).map((i) => i.code));

  let l = lay(text);
  const [x, y] = labels(l);
  y.labelBox = { ...x.labelBox };
  assert.ok(codes(l).has("label-overlap"));

  l = lay(text);
  l.participants[1].header = { ...l.participants[0].header };
  assert.ok(codes(l).has("header-overlap"));

  l = lay(text);
  l.activations[0].rect.x += 40;
  assert.ok(codes(l).has("activation-gap"));

  l = lay(text);
  l.notes[0].rect = { ...labels(l)[0].labelBox };
  assert.ok(codes(l).has("note-label-overlap"));

  l = lay(text);
  labels(l)[0].labelBox = { ...l.fragments[0].tab };
  assert.ok(codes(l).has("label-fragment-overlap"));
});

test("the family, registered explicitly, fills the attachment contract", async () => {
  const text = await fixture("valid-sequence-full.yaml");
  const { scene, view } = compile(text);
  const nodes = scene.nodes.map((n) => ({ ...n, position: { x: 0, y: 0 } }));
  const edges = scene.edges.map((e) => ({ ...e }));
  // DG-92 S4a: registered by default since the kind shipped.
  assert.equal(m.familyFor("sequence"), m.sequenceFamily);
  const undo = m.registerFamily("sequence", m.sequenceFamily);
  try {
    assert.equal(m.familyFor("sequence").id, "sequence");
    assert.equal(m.sequenceFamily.manual, "reorder");
    assert.deepEqual(m.sequenceFamily.axes, { direction: false });
    const out = await m.layoutWithFamily(
      m.familyFor("sequence"),
      { nodes, edges },
      { direction: "TB", collapse: [] },
      () => undefined,
    );
    const direct = m.layoutSequence(scene, view);
    assert.deepEqual(
      out.sequence,
      direct,
      "the family returns the pure layout",
    );
    assert.deepEqual(
      out.nodes.map((n) => n.id),
      scene.nodes.map((n) => n.id),
    );
    assert.deepEqual(
      out.edges.map((e) => e.id),
      scene.edges.map((e) => e.id),
    );
    for (const node of out.nodes) {
      if (node.type === "seq/participant") {
        const g = node.data.geometry;
        assert.deepEqual(node.position, {
          x: g.x - g.columnWidth / 2,
          y: g.header.y,
        });
        assert.equal(node.width, g.columnWidth);
        assert.equal(
          node.height,
          g.lifelineTop + g.lifelineHeight - g.header.y,
        );
        assert.ok(g.activations.every((a) => a.participant === node.id));
        assert.equal(
          node.data.title,
          scene.nodes.find((n) => n.id === node.id).data.title,
        );
      } else if (node.type === "seq/fragment") {
        const g = node.data.geometry;
        assert.deepEqual(node.position, { x: g.rect.x, y: g.rect.y });
        assert.equal(node.width, g.rect.width);
        assert.equal(node.height, g.rect.height);
        assert.equal(node.zIndex, 1, "frames above lifelines and bars (SEQ_Z)");
      } else if (node.type === "seq/note") {
        const g = node.data.geometry;
        assert.deepEqual(node.position, { x: g.rect.x, y: g.rect.y });
        assert.equal(node.zIndex, 2, "notes above frames (SEQ_Z)");
      }
    }
    for (const edge of out.edges) {
      const { id, index, ...route } = direct.messages.find(
        (x) => x.id === edge.id,
      );
      assert.equal(id, edge.id);
      assert.deepEqual(edge.data.route, route);
      assert.equal(edge.data.index, index, "the original data is kept");
    }
    assert.equal(out.engine, "none");
    assert.ok(
      nodes.every((n) => !("geometry" in n.data)),
      "inputs not mutated",
    );
    assert.deepEqual(m.checkSequenceGeometry(out.sequence), []);
  } finally {
    undo();
    m.resetFamilies();
  }
  assert.equal(
    m.familyFor("sequence"),
    m.sequenceFamily,
    "the shipped default",
  );
});

test("activations, fragments, notes and messages match the compiled scene one to one", async () => {
  const { scene, view } = compile(await fixture("valid-sequence-full.yaml"));
  const l = m.layoutSequence(scene, view);
  assert.equal(l.activations.length, view.activations.length);
  view.activations.forEach((a, i) => {
    assert.equal(l.activations[i].participant, a.participant);
    assert.equal(l.activations[i].depth, a.depth);
  });
  const count = (type) => scene.nodes.filter((n) => n.type === type).length;
  assert.equal(l.participants.length, count("seq/participant"));
  assert.equal(l.fragments.length, count("seq/fragment"));
  assert.equal(l.notes.length, count("seq/note"));
  assert.equal(l.messages.length, scene.edges.length);
});

// ── refine round 1: three layout bugs, each reproduced by a direct layoutSequence call ──

const parts3 = "participants:\n  - id: a\n  - id: b\n  - id: c\n";
const right = (r) => r.x + r.width;
const issueCodes = (l) => m.checkSequenceGeometry(l).map((i) => i.code);

test("a create label stays clear of the created header", () => {
  const l = lay(
    seq(
      "participants:\n  - id: a\n  - id: b\nmessages:\n  - a -> b:\n      kind: create\n      label: spawn a long-running background worker\n",
    ),
  );
  const g = msg(l, 0);
  const header = p(l, "b").header;
  assert.ok(
    right(g.labelBox) <= header.x,
    `label ends at ${right(g.labelBox)}, header starts at ${header.x}`,
  );
  assert.ok(g.labelBox.x >= g.points[0].x, "and starts right of the sender");
  assert.deepEqual(issueCodes(l), []);
});

test("every node box and the margins fit the drawing, even with long labels", () => {
  const l = lay(
    seq(
      `${parts3}messages:\n  - a -> b: ${"a very long first label ".repeat(6)}\n  - b -> c: ${"another very long second label ".repeat(6)}\n`,
    ),
  );
  assert.equal(
    l.participants[0].header.x,
    K.MARGIN,
    "the first header starts at the margin",
  );
  const last = l.participants.at(-1);
  assert.ok(right(last.header) + K.MARGIN <= l.width);
  for (const q of l.participants) {
    assert.ok(q.x - q.columnWidth / 2 >= 0, `${q.id} box starts inside`);
    assert.ok(q.x + q.columnWidth / 2 <= l.width, `${q.id} box ends inside`);
  }
  assert.deepEqual(issueCodes(l), []);
});

test("a nested self message's label stays clear of the next lifeline and its bar", () => {
  const l = lay(
    seq(
      `${parts3}messages:\n  - a -> c: open c\n  - a -> b: open b\n  - b -> b: ${"think about it for a while ".repeat(3)}\n  - c --> a: done\n`,
    ),
  );
  const self = msg(l, 2);
  assert.equal(
    l.activations.find((a) => a.participant === "b" && a.from === 2).depth,
    1,
    "the self bar is nested",
  );
  const cBar = l.activations.find((a) => a.participant === "c" && a.from === 0);
  assert.ok(
    right(self.labelBox) <= cBar.rect.x,
    `label ends at ${right(self.labelBox)}, c's bar starts at ${cBar.rect.x}`,
  );
  assert.deepEqual(issueCodes(l), []);
});

test("the geometry check flags a label on a header, a box outside the drawing and a label across a lifeline", async () => {
  const text = await fixture("valid-sequence-full.yaml");
  const labelled = (l) => l.messages.filter((g) => g.labelBox);
  const codes = (l) => new Set(issueCodes(l));

  let l = lay(text);
  labelled(l)[0].labelBox = { ...p(l, "worker").header };
  assert.ok(codes(l).has("label-header-overlap"));

  l = lay(text);
  l.width -= 40;
  assert.ok(codes(l).has("box-outside-drawing"));

  l = lay(text);
  for (const q of l.participants) q.header.x += 20;
  assert.ok(codes(l).has("box-outside-drawing"), "the margin is MARGIN");

  l = lay(text);
  const g = l.messages.find((x) => x.labelBox && x.index === 0);
  g.labelBox = { ...g.labelBox, x: p(l, "cache").x - 10 };
  assert.ok(codes(l).has("label-crosses-lifeline"));
});
