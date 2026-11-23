/**
 * DG-94 P4d — process subprocess references (docs/dialect-v2.md §9.11): a subprocess with
 * `ref: ws/…` and no `expand` is a drill-in (any kind, navigation only: two-way links are no
 * cycle); with `expand: true` naming a process it is drawn inline with prefixed, read-only ids in
 * the host's lane and phase (terminals not drawn, host kept as the entry); another kind with
 * `expand: true` draws in a read-only frame and still opens (DG-116; it was `expand-kind`); an
 * expansion loop is `ref-cycle`; publishing keeps an expansion and a drill-in (embedded).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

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
const { bundledCatalog } = await load("src/catalog/catalog-bundle.ts");
const { diagramRefsOf } = await load("src/spec/dialect/ids.ts");
const { buildComponentTable } = await load("src/spec/compose/resolver.ts");
const { resolveDrillTarget } = await load("src/interaction/drill-target.ts");
const { sanitizePublishedText, validateSnapshotContent } = await load(
  "src/viewer/manifest.ts",
);
const { createViewerSnapshot } = await load("src/viewer/create-snapshot.ts");
const { ICON_NAMES } = await load("src/icons/icon-names.ts");

const catalog = bundledCatalog();
const file = (text) => ({ text, mtime: 1 });
const lines = (...rows) => [...rows, ""].join("\n");

const CHILD = lines(
  'diagram: "2"',
  "kind: process",
  "title: Contract review",
  "description: Legal reads the contract and signs or sends it back.",
  "lanes:",
  "  - { id: legal, title: Legal }",
  "  - { id: finance, title: Finance }",
  "steps:",
  "  - { id: begin, type: start, title: Contract in, lane: legal }",
  "  - { id: read, title: Read the contract, lane: legal }",
  "  - { id: ok, type: decision, title: Acceptable?, lane: legal }",
  "  - { id: sign, title: Sign, lane: finance }",
  "  - { id: signed, type: end, title: Signed, lane: finance }",
  "  - { id: back, type: end, title: Sent back, lane: legal }",
  "  - { type: annotation, title: Two days at most, at: read }",
  "next:",
  "  - begin -> read",
  "  - read -> ok",
  "  - ok -> sign: Yes",
  "  - ok -> back: No",
  "  - sign -> signed",
  "story:",
  "  steps:",
  "    - { title: Read, targets: [read] }",
);
const ARCH = lines(
  "diagram: '1'",
  "title: Billing service",
  "nodes:",
  "  - { id: api, type: service, title: API }",
);
const host = (step, more = "") =>
  lines(
    'diagram: "2"',
    "kind: process",
    "title: Deal",
    "lanes:",
    "  - { id: sales, title: Sales }",
    "  - { id: ops, title: Operations }",
    "phases:",
    "  - { id: close, title: Close }",
    "steps:",
    "  - { id: won, type: start, title: Deal won, lane: sales, phase: close }",
    `  - ${step}`,
    "  - { id: bill, title: Send the invoice, lane: ops, phase: close }",
    "  - { id: lost, type: end, title: Lost, lane: ops, phase: close }",
    "next:",
    "  - won -> review",
    more || "  - review -> bill",
    "  - bill -> lost",
  );
const LOOP_A = lines(
  'diagram: "2"',
  "kind: process",
  "title: Loop A",
  "steps:",
  "  - { id: a1, title: A one }",
  "  - { id: tob, type: subprocess, title: To B, ref: ws/proc/loop-b, expand: true }",
  "next:",
  "  - a1 -> tob",
);
const LOOP_B = LOOP_A.replaceAll("Loop A", "Loop B")
  .replaceAll("ws/proc/loop-b", "ws/proc/loop-a")
  .replaceAll("tob", "toa");
const FILES = new Map([
  ["proc/child.yaml", file(CHILD)],
  ["proc/arch.yaml", file(ARCH)],
  ["proc/loop-a.yaml", file(LOOP_A)],
  ["proc/loop-b.yaml", file(LOOP_B)],
]);
const compile = (text, files = FILES) => compileText(text, { catalog, files });
const codes = (r) =>
  r.issues.map((i) => `${i.code}@${i.range?.start.line}:${i.range?.start.col}`);
const stepIds = (r) =>
  r.spec.nodes.filter((n) => n.type === "proc/step").map((n) => n.id);
const edges = (r) =>
  r.spec.edges
    .filter((e) => e.type === "proc/next")
    .map(
      (e) =>
        `${e.source}->${e.target}${e.data.label ? `:${e.data.label}` : ""}`,
    );

const DRILL =
  "{ id: review, type: subprocess, title: Contract review, ref: ws/proc/child, lane: ops, phase: close }";
const EXPAND = DRILL.replace(" }", ", expand: true }");

test("a subprocess ws/ ref joins the resolver's file list", () => {
  const r = compile(host(DRILL));
  assert.deepEqual(diagramRefsOf(r.ast), ["proc/child.yaml"]);
});

test("drill-in: the node opens the referenced process; the scene is unchanged", () => {
  const plain = compile(host(DRILL), new Map());
  const r = compile(host(DRILL));
  assert.deepEqual(codes(r), []);
  assert.deepEqual(r.spec, plain.spec, "a drill-in never changes the scene");
  const node = r.graph.nodes.find((n) => n.id === "review");
  assert.equal(node.data.component, "proc/child.yaml");
  assert.equal(node.data.componentKind, "process");
  assert.equal(node.data.componentTitle, "Contract review");
  assert.match(
    node.ariaLabel,
    /^Subprocess: Contract review, Operations lane, Close phase; opens the process diagram “Contract review”\. Press Enter or double-click to open it read-only\.$/,
  );
  // Any kind opens: an architecture document too.
  const arch = compile(host(DRILL.replace("ws/proc/child", "ws/proc/arch")));
  assert.deepEqual(codes(arch), []);
  const card = arch.graph.nodes.find((n) => n.id === "review");
  assert.equal(card.data.componentKind, "architecture");
  assert.match(
    card.ariaLabel,
    /opens the architecture diagram “Billing service”/,
  );
});

test("drill-ins may point both ways: navigation is never a cycle", () => {
  const a = lines(
    'diagram: "2"',
    "kind: process",
    "title: A",
    "steps:",
    "  - { id: x, type: subprocess, ref: ws/proc/b }",
  );
  const b = a.replace("title: A", "title: B").replace("ws/proc/b", "ws/proc/a");
  const files = new Map([
    ["proc/a.yaml", file(a)],
    ["proc/b.yaml", file(b)],
  ]);
  const r = compile(a, files);
  assert.deepEqual(codes(r), []);
  assert.equal(
    r.graph.nodes.find((n) => n.id === "x").data.component,
    "proc/b.yaml",
  );
});

test("inline expansion: prefixed, read-only steps in the host's lane and phase; terminals not drawn", () => {
  const r = compile(host(EXPAND));
  assert.deepEqual(codes(r), []);
  assert.deepEqual(stepIds(r), [
    "won",
    "review",
    "review.read",
    "review.ok",
    "review.sign",
    "review.two-days-at-most",
    "bill",
    "lost",
  ]);
  const node = (id) => r.spec.nodes.find((n) => n.id === id);
  assert.equal(node("review").data.expanded, true);
  for (const id of [
    "review.read",
    "review.ok",
    "review.sign",
    "review.two-days-at-most",
  ]) {
    const data = node(id).data;
    assert.equal(data.expandedFrom, "review", id);
    assert.equal(data.inner, true, id);
    assert.equal(data.lane, "ops", `${id} takes the host's lane`);
    assert.equal(data.phase, "close", `${id} takes the host's phase`);
  }
  assert.deepEqual(edges(r), [
    "won->review",
    "review->review.read",
    "review.read->review.ok",
    "review.ok->review.sign:Yes",
    // The "Sent back" end's step and the "Signed" end's step lead where the host led.
    "review.ok->bill:No",
    "review.sign->bill",
    "bill->lost",
  ]);
  // Every id unique, every order dense; the host edge keeps its id on its first drawn edge.
  const ids = [...r.spec.nodes, ...r.spec.edges].map((x) => x.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const type of ["proc/step", "proc/next", "proc/association"]) {
    const orders = [...r.spec.nodes, ...r.spec.edges]
      .filter((x) => x.type === type)
      .map((x) => x.data.order);
    assert.deepEqual(
      orders,
      orders.map((_, i) => i),
      type,
    );
  }
  assert.ok(r.spec.edges.some((e) => e.id === "review->bill"));
  assert.ok(r.spec.edges.some((e) => e.id === "review->bill#2"));
  // The child's association comes along; its story numbers do not.
  assert.ok(
    r.spec.edges.some(
      (e) =>
        e.type === "proc/association" &&
        e.source === "review.two-days-at-most" &&
        e.target === "review.read" &&
        e.data.inner,
    ),
  );
  // Imported entries have no editor origin; authored ones keep theirs.
  const index = (id) => r.spec.nodes.findIndex((n) => n.id === id);
  assert.equal(r.origin[`nodes[${index("review.read")}]`], undefined);
  assert.equal(r.origin[`nodes[${index("review")}]`], "steps[1]");
  assert.equal(r.origin[`nodes[${index("bill")}]`], "steps[2]");
  // The expanded host is not a drill-in; imported steps say whose they are and never move.
  const graphNode = (id) => r.graph.nodes.find((n) => n.id === id);
  assert.equal(graphNode("review").data.component, undefined);
  assert.match(graphNode("review").ariaLabel, /expanded inline/);
  assert.match(
    graphNode("review.read").ariaLabel,
    /^Task: Read the contract, Operations lane, Close phase; part of the expanded subprocess “Contract review”, read-only$/,
  );
  assert.equal(graphNode("review.read").draggable, false);
});

test("a host edge whose label names an end leaves only from that end's steps", () => {
  const r = compile(
    host(EXPAND, "  - review -> bill: Signed\n  - review -> lost: Sent back"),
  );
  assert.deepEqual(codes(r), []);
  assert.deepEqual(
    edges(r).filter((e) => !e.startsWith("won") && !e.startsWith("bill")),
    [
      "review->review.read",
      "review.read->review.ok",
      "review.ok->review.sign:Yes",
      "review.sign->bill:Signed",
      "review.ok->lost:Sent back",
    ],
  );
});

test("another kind with expand: true draws in a frame and still opens", () => {
  // DG-116 (was: expand-kind, a drill-in only): the step keeps its place and draws the
  // architecture diagram read-only in a frame; its steps are not imported.
  const r = compile(host(EXPAND.replace("ws/proc/child", "ws/proc/arch")));
  assert.deepEqual(codes(r), []);
  assert.deepEqual(stepIds(r), ["won", "review", "bill", "lost"]);
  const review = r.graph.nodes.find((n) => n.id === "review");
  assert.equal(review.data.component, "proc/arch.yaml");
  assert.equal(review.data.frame?.kind, "architecture");
  assert.equal(review.data.frame?.path, "proc/arch.yaml");
});

test("an expansion loop is ref-cycle and draws the plain step", () => {
  const r = compile(LOOP_A);
  assert.deepEqual(codes(r), ["ref-cycle@6:52"]);
  assert.deepEqual(stepIds(r), ["a1", "tob"]);
  const node = r.graph.nodes.find((n) => n.id === "tob");
  assert.equal(node.data.component, undefined, "not a drill-in either");
  assert.equal(node.data.expanded, undefined);
});

test("a missing file is ref-missing on the ref; nested expansions prefix twice", () => {
  const missing = compile(
    host(EXPAND.replace("ws/proc/child", "ws/proc/nope")),
    new Map([...FILES, ["proc/nope.yaml", null]]),
  );
  assert.deepEqual(codes(missing), ["ref-missing@11:66"]);
  assert.deepEqual(stepIds(missing), ["won", "review", "bill", "lost"]);
  const outer = lines(
    'diagram: "2"',
    "kind: process",
    "title: Outer",
    "steps:",
    "  - { id: go, title: Go }",
    "  - { id: inner, type: subprocess, title: Inner, ref: ws/proc/child, expand: true }",
    "next:",
    "  - go -> inner",
  );
  const files = new Map([...FILES, ["proc/outer.yaml", file(outer)]]);
  const r = compile(
    host(EXPAND.replace("ws/proc/child", "ws/proc/outer")),
    files,
  );
  assert.deepEqual(codes(r), []);
  assert.ok(stepIds(r).includes("review.inner.read"));
  const deep = r.spec.nodes.find((n) => n.id === "review.inner.read");
  assert.equal(deep.data.expandedFrom, "review.inner");
  assert.equal(deep.data.lane, "ops");
});

test("drill targets resolve through process steps and through an expanded host", () => {
  const r = compile(
    host(EXPAND.replace("ws/proc/child", "ws/proc/outer")),
    new Map([
      ...FILES,
      [
        "proc/outer.yaml",
        file(
          lines(
            'diagram: "2"',
            "kind: process",
            "title: Outer",
            "steps:",
            "  - { id: d, type: subprocess, ref: ws/proc/arch }",
          ),
        ),
      ],
    ]),
  );
  // The drill-in inside the expansion is `review.d`; the `&into=` chain reads it as two hops.
  const node = r.graph.nodes.find((n) => n.id === "review.d");
  assert.equal(node.data.component, "proc/arch.yaml");
  const files = new Map([
    ...FILES,
    [
      "proc/outer.yaml",
      file(
        lines(
          'diagram: "2"',
          "kind: process",
          "title: Outer",
          "steps:",
          "  - { id: d, type: subprocess, ref: ws/proc/arch }",
        ),
      ),
    ],
  ]);
  const target = resolveDrillTarget(r.ast, files, catalog, ICON_NAMES, [
    "review",
    "d",
  ]);
  assert.equal(target.path, "proc/arch.yaml");
  assert.deepEqual(
    target.crumbs.map((c) => c.title),
    ["Contract review", "Billing service"],
  );
  const direct = resolveDrillTarget(
    compile(host(DRILL)).ast,
    FILES,
    catalog,
    ICON_NAMES,
    ["review"],
  );
  assert.equal(direct.path, "proc/child.yaml");
});

test("publishing keeps an expansion (embedded) and a drill-in (embedded, without expand)", async () => {
  // The judge is the canvas's decision by step path: steps[1] expands, so it keeps its ref and
  // expand. DG-115 (owner 2026-10-27, was: dropped): the drill-in at steps[2] keeps its ref and
  // gets its derived id written.
  const text = host(EXPAND).replace(
    "  - { id: bill,",
    "  - { type: subprocess, ref: ws/proc/arch, lane: ops, phase: close }\n  - { id: bill,",
  );
  const keep = (path) => path === "steps[1]";
  const published = sanitizePublishedText(text, new Map(), keep);
  assert.match(published, /ref: ws\/proc\/child/);
  assert.equal(published.match(/expand: true/g).length, 1);
  assert.match(published, /ref: ws\/proc\/arch/);
  assert.match(published, /id: arch/, "the drill-in's derived id is written");
  assert.equal(
    sanitizePublishedText(published, new Map(), keep),
    published,
    "idempotent",
  );
  // A judge that refuses the step keeps the expansion's ref, as a drill-in's, without its expand.
  const refused = sanitizePublishedText(text, new Map(), () => false);
  assert.match(refused, /ref: ws\/proc\/child/);
  assert.match(refused, /ref: ws\/proc\/arch/);
  assert.doesNotMatch(refused, /expand:/);
  // Without a judge nothing is kept (P4a's rule).
  assert.equal(sanitizePublishedText(text), refused);
  const snapshot = await createViewerSnapshot({
    text: text.replace("  - arch", ""),
    theme: "light",
    catalog: [...catalog.values()],
    iconNames: new Set(ICON_NAMES),
    loadDocument: async (path) => {
      const found = FILES.get(path);
      if (!found) throw new Error(`missing ${path}`);
      return found.text;
    },
    loadIcon: async () => ({
      label: "x",
      src: "data:image/svg+xml;base64,PHN2Zy8+",
    }),
  });
  // DG-115: the drill-in's document is embedded too (was: only the expansion's).
  assert.deepEqual(Object.keys(snapshot.documents), [
    "published.yaml",
    "embedded/component-1.yaml",
    "embedded/component-2.yaml",
  ]);
  assert.match(
    snapshot.documents["published.yaml"],
    /ref: ws\/embedded\/component-1\.yaml\n {4}expand: true\n/,
  );
  assert.match(
    snapshot.documents["published.yaml"],
    /ref: ws\/embedded\/component-2\.yaml\n {2}- /,
  );
  assert.doesNotMatch(snapshot.documents["published.yaml"], /ws\/proc/);
  validateSnapshotContent(snapshot);
  // The viewer compiles the published file with the same expansion as the canvas.
  const viewerFiles = new Map(
    Object.entries(snapshot.documents).map(([path, t]) => [path, file(t)]),
  );
  const viewer = compileText(snapshot.documents["published.yaml"], {
    catalog: new Map(snapshot.catalog.map((e) => [e.name, e])),
    files: viewerFiles,
  });
  const canvas = compile(text);
  assert.deepEqual(stepIds(viewer), stepIds(canvas));
  assert.deepEqual(edges(viewer), edges(canvas));
  // DG-115 (was: no drill-in published): the drill-in opens its embedded document.
  assert.deepEqual(
    viewer.graph.nodes
      .filter((n) => n.data.component)
      .map((n) => [n.id, n.data.component, n.data.componentKind]),
    [["arch", "embedded/component-2.yaml", "architecture"]],
  );
  // Another kind with expand: true draws in a frame on the canvas: DG-116 (was: a drill-in,
  // published without its expand) kept embedded with its expand, so the page draws the frame.
  const wrong = await createViewerSnapshot({
    text: host(EXPAND.replace("ws/proc/child", "ws/proc/arch")),
    theme: "light",
    catalog: [...catalog.values()],
    iconNames: new Set(ICON_NAMES),
    loadDocument: async (path) => FILES.get(path).text,
    loadIcon: async () => ({
      label: "x",
      src: "data:image/svg+xml;base64,PHN2Zy8+",
    }),
  });
  assert.deepEqual(Object.keys(wrong.documents), [
    "published.yaml",
    "embedded/component-1.yaml",
  ]);
  assert.match(
    wrong.documents["published.yaml"],
    /ref: ws\/embedded\/component-1\.yaml\n {4}expand: true\n/,
  );
});

test("a published expansion without an id keeps the id its ref derived", async () => {
  const text = host(EXPAND.replace("id: review, ", ""))
    .replace("won -> review", "won -> child")
    .replace("review -> bill", "child -> bill");
  assert.deepEqual(codes(compile(text)), []);
  const keep = (path) => path === "steps[1]";
  const published = sanitizePublishedText(text, new Map(), keep);
  assert.match(published, /id: child/, "the derived id is written");
  assert.match(published, /ref: ws\/proc\/child/);
  assert.equal(
    sanitizePublishedText(published, new Map(), keep),
    published,
    "idempotent",
  );
  // The snapshot renames the ref (`ws/embedded/component-1.yaml`); the id stays.
  const snapshot = await createViewerSnapshot({
    text: text
      .replaceAll("won -> review", "won -> child")
      .replaceAll("review -> bill", "child -> bill"),
    theme: "light",
    catalog: [...catalog.values()],
    iconNames: new Set(ICON_NAMES),
    loadDocument: async (path) => FILES.get(path).text,
    loadIcon: async () => ({
      label: "x",
      src: "data:image/svg+xml;base64,PHN2Zy8+",
    }),
  });
  assert.match(snapshot.documents["published.yaml"], /id: child/);
});

// ── Refine round 1: nested, branching and fallback wiring; publishing shares the canvas's
// decision. Each test reproduces a code-review finding (numbered as in the review).
const flow = (title, steps, next) =>
  lines(
    'diagram: "2"',
    "kind: process",
    `title: ${title}`,
    "steps:",
    ...steps.map((s) => `  - ${s}`),
    "next:",
    ...next.map((n) => `  - ${n}`),
  );
const sub = (id, file) =>
  `{ id: ${id}, type: subprocess, title: ${id.toUpperCase()}, ref: ws/proc/${file}, expand: true }`;
const START = "{ id: s, type: start, title: In }";
const ROOT = flow(
  "Root",
  ["{ id: r1, title: R one }", sub("h", "mid"), "{ id: r2, title: R two }"],
  ["r1 -> h", "h -> r2"],
);
const midOf = (file) =>
  flow(
    "Mid",
    ["{ id: m1, title: M one }", sub("c", file), "{ id: m2, title: M two }"],
    ["m1 -> c", "c -> m2"],
  );
const NESTED = new Map([
  ...FILES,
  ["proc/mid.yaml", file(midOf("leaf"))],
  [
    "proc/leaf.yaml",
    file(
      flow(
        "Leaf",
        [
          START,
          "{ id: a, title: Approve }",
          "{ id: b, title: Decline }",
          "{ id: e1, type: end, title: Done }",
          "{ id: e2, type: end, title: Dropped }",
        ],
        ["s -> a", "s -> b", "a -> e1", "b -> e2"],
      ),
    ),
  ],
  [
    "proc/one-end.yaml",
    file(
      flow(
        "One end",
        [
          START,
          "{ id: a, title: A }",
          "{ id: b, title: B }",
          "{ id: e, type: end, title: Done }",
        ],
        ["s -> a", "s -> b", "a -> e", "b -> e"],
      ),
    ),
  ],
  [
    "proc/terminals.yaml",
    file(
      flow(
        "Terminals",
        [START, "{ id: e, type: end, title: Out }"],
        ["s -> e"],
      ),
    ),
  ],
  [
    "proc/simple.yaml",
    file(
      flow(
        "Simple",
        [START, "{ id: a, title: A }", "{ id: e, type: end, title: Out }"],
        ["s -> a", "a -> e"],
      ),
    ),
  ],
]);
const withMid = (leaf) =>
  new Map([...NESTED, ["proc/mid.yaml", file(midOf(leaf))]]);
const nextIds = (r) =>
  r.spec.edges.filter((e) => e.type === "proc/next").map((e) => e.id);

test("nested and branching: root → mid → leaf with two ends and a host next edge", () => {
  const r = compile(ROOT, NESTED);
  assert.deepEqual(codes(r), [], "no flow-spec duplicate-id either");
  assert.deepEqual(stepIds(r), [
    "r1",
    "h",
    "h.m1",
    "h.c",
    "h.c.a",
    "h.c.b",
    "h.m2",
    "r2",
  ]);
  assert.deepEqual(edges(r), [
    "r1->h",
    "h->h.m1",
    "h.m1->h.c",
    "h.c->h.c.a",
    "h.c->h.c.b",
    "h.c.a->h.m2",
    "h.c.b->h.m2",
    "h.m2->r2",
  ]);
  const ids = [...r.spec.nodes, ...r.spec.edges].map((x) => x.id);
  assert.equal(new Set(ids).size, ids.length);
  // Finding 10: a nested host is imported and expanded, and its name says both.
  const nested = r.graph.nodes.find((n) => n.id === "h.c");
  assert.match(
    nested.ariaLabel,
    /; part of the expanded subprocess “H”, read-only; expanded inline: its steps follow it$/,
  );
});

test("finding 1: a nested host fanning out to two exits draws unique edge ids", () => {
  const r = compile(ROOT, withMid("one-end"));
  assert.deepEqual(codes(r), []);
  const ids = nextIds(r);
  assert.ok(
    ids.includes("h.c->m2") && ids.includes("h.c->m2#2"),
    ids.join(" "),
  );
  assert.equal(new Set(ids).size, ids.length);
});

test("finding 2: the host edge's default, label and condition fill in what the child's end edge lacks", () => {
  const text = flow(
    "Defaults",
    [sub("h", "simple"), "{ id: x, title: X }", "{ id: y, title: Y }"],
    ["{ from: h, to: x, default: true, condition: in stock }", "h -> y: Later"],
  );
  const r = compile(text, NESTED);
  assert.deepEqual(codes(r), []);
  const edge = (id) => r.spec.edges.find((e) => e.id === id);
  assert.deepEqual(
    [
      edge("h->x").source,
      edge("h->x").data.default,
      edge("h->x").data.condition,
    ],
    ["h.a", true, "in stock"],
  );
  assert.deepEqual(
    [edge("h->y").source, edge("h->y").data.default, edge("h->y").data.label],
    ["h.a", undefined, "Later"],
  );
});

test("finding 5: a nested terminal-only expansion keeps the outer wiring", () => {
  const r = compile(ROOT, withMid("terminals"));
  assert.deepEqual(codes(r), []);
  assert.deepEqual(edges(r), [
    "r1->h",
    "h->h.m1",
    "h.m1->h.c",
    "h.c->h.c.s",
    "h.c.s->h.c.e",
    "h.c.e->h.m2",
    "h.m2->r2",
  ]);
});

test("finding 6: a skip path stays; unconnected starts and unreachable ends fall back to sources and sinks", () => {
  const files = new Map([
    ...NESTED,
    [
      "proc/skip.yaml",
      file(
        flow(
          "Skip",
          [START, "{ id: a, title: A }", "{ id: e, type: end, title: Out }"],
          ["s -> a", "a -> e", "s -> e: Not needed"],
        ),
      ),
    ],
    [
      "proc/loose-start.yaml",
      file(
        flow(
          "Loose",
          [
            START,
            "{ id: a, title: A }",
            "{ id: b, title: B }",
            "{ id: e, type: end, title: Out }",
          ],
          ["a -> b", "b -> e"],
        ),
      ),
    ],
    [
      "proc/lost-end.yaml",
      file(
        flow(
          "Lost",
          [
            START,
            "{ id: a, title: A }",
            "{ id: b, title: B }",
            "{ id: e, type: end, title: Out }",
          ],
          ["s -> a", "a -> b"],
        ),
      ),
    ],
  ]);
  const host = (child) =>
    flow("Host", [sub("h", child), "{ id: q, title: Q }"], ["h -> q"]);
  const skip = compile(host("skip"), files);
  assert.deepEqual(codes(skip), []);
  assert.deepEqual(edges(skip), ["h->h.a", "h.a->q", "h->q:Not needed"]);
  assert.deepEqual(nextIds(skip), ["h.s->a", "h->q", "h->q#2"]);
  assert.deepEqual(edges(compile(host("loose-start"), files)), [
    "h->h.a",
    "h.a->h.b",
    "h.b->q",
  ]);
  assert.deepEqual(edges(compile(host("lost-end"), files)), [
    "h->h.a",
    "h.a->h.b",
    "h.b->q",
  ]);
});

test("finding 14: expand-limit comes from the compile's one expansion, positioned", () => {
  const huge = flow(
    "Huge",
    Array.from({ length: 600 }, (_, i) => `{ id: t${i}, title: T ${i} }`),
    Array.from({ length: 599 }, (_, i) => `t${i} -> t${i + 1}`),
  );
  const r = compile(
    flow("Over", [sub("h", "huge"), "{ id: q, title: Q }"], ["h -> q"]),
    new Map([...NESTED, ["proc/huge.yaml", file(huge)]]),
  );
  assert.deepEqual(codes(r), ["expand-limit@5:69"]);
  assert.deepEqual(stepIds(r), ["h", "q"]);
});

// A missing document fails as the workspace client does: an error with status 404.
const snapshotOf = (text, files, reads = []) =>
  createViewerSnapshot({
    text,
    theme: "light",
    catalog: [...catalog.values()],
    iconNames: new Set(ICON_NAMES),
    loadDocument: async (path) => {
      reads.push(path);
      const found = files.get(path);
      if (!found)
        throw Object.assign(new Error(`no such document: ${path}`), {
          status: 404,
        });
      return found.text;
    },
    loadIcon: async () => ({
      label: "x",
      src: "data:image/svg+xml;base64,PHN2Zy8+",
    }),
  });
const viewerCompile = (snapshot, path) =>
  compileText(snapshot.documents[path], {
    catalog: new Map(snapshot.catalog.map((e) => [e.name, e])),
    files: new Map(
      Object.entries(snapshot.documents).map(([p, t]) => [p, file(t)]),
    ),
  });

test("findings 3 and 12: a process embedded through an architecture node keeps its expansion", async () => {
  const arch = lines(
    "diagram: '1'",
    "title: Landscape",
    "nodes:",
    "  - { id: card, title: Flow, ref: ws/proc/p }",
  );
  const p = flow(
    "P",
    [
      "{ id: r1, title: R one }",
      sub("h", "simple"),
      "{ id: r2, title: R two }",
    ],
    ["r1 -> h", "h -> r2"],
  );
  const files = new Map([...NESTED, ["proc/p.yaml", file(p)]]);
  const snapshot = await snapshotOf(arch, files);
  const embedded = Object.keys(snapshot.documents).find(
    (path) =>
      /ws\/embedded/.test(snapshot.documents[path]) &&
      path !== "published.yaml",
  );
  assert.ok(embedded, "the process keeps its expansion ref");
  assert.deepEqual(
    stepIds(viewerCompile(snapshot, embedded)),
    stepIds(compile(p, files)),
  );
  assert.deepEqual(stepIds(compile(p, files)), ["r1", "h", "h.a", "r2"]);
  // An over-limit expansion is not drawn on the canvas, so it is not published either. DG-115
  // (owner 2026-10-27, was: ref dropped, nothing embedded): it stays a drill-in, embedded.
  const huge = flow(
    "Huge",
    Array.from({ length: 600 }, (_, i) => `{ id: t${i}, title: T ${i} }`),
    Array.from({ length: 599 }, (_, i) => `t${i} -> t${i + 1}`),
  );
  const over = await snapshotOf(
    flow("Over", [sub("h", "huge"), "{ id: q, title: Q }"], ["h -> q"]),
    new Map([...NESTED, ["proc/huge.yaml", file(huge)]]),
  );
  assert.deepEqual(Object.keys(over.documents), [
    "published.yaml",
    "embedded/component-1.yaml",
  ]);
  assert.match(
    over.documents["published.yaml"],
    /ref: ws\/embedded\/component-1\.yaml/,
  );
  assert.doesNotMatch(over.documents["published.yaml"], /expand/);
});

test("findings 4 and 7: a missing or unreadable expansion target refuses the publish", async () => {
  const missing = flow(
    "M",
    [sub("h", "nope"), "{ id: q, title: Q }"],
    ["h -> q"],
  );
  // Refine 2, finding 7: the refusal is the canvas's own `ref-missing` text.
  assert.deepEqual(
    codes(compile(missing, new Map([...NESTED, ["proc/nope.yaml", null]]))),
    ["ref-missing@5:47"],
  );
  await assert.rejects(
    snapshotOf(missing, NESTED),
    // DG-115 (owner 2026-10-27, was: ended at the reason): it names the linking diagram and
    // says what to do.
    /^Error: Cannot embed referenced diagram "proc\/nope\.yaml": ws\/proc\/nope does not exist \(proc\/nope\.yaml\)\. It is linked from this diagram\. Fix or remove the link and publish again\.$/,
  );
  const alias = lines(
    'diagram: "2"',
    "kind: process",
    "title: Alias",
    "x: &a [*a]",
  );
  await assert.rejects(
    snapshotOf(
      missing.replace("ws/proc/nope", "ws/proc/alias"),
      new Map([...NESTED, ["proc/alias.yaml", file(alias)]]),
    ),
    /^Error: Cannot embed referenced diagram "proc\/alias\.yaml": /,
  );
  // The nested fixture publishes, and the viewer draws what the canvas draws.
  const snapshot = await snapshotOf(ROOT, NESTED);
  assert.equal(Object.keys(snapshot.documents).length, 3, "root, mid and leaf");
  const viewer = viewerCompile(snapshot, "published.yaml");
  const canvas = compile(ROOT, NESTED);
  assert.deepEqual(stepIds(viewer), stepIds(canvas));
  assert.deepEqual(edges(viewer), edges(canvas));
  assert.deepEqual(codes(viewer), []);
});

test("an architecture file's references are resolved exactly as before", () => {
  const arch = lines(
    "diagram: '1'",
    "title: Host",
    "nodes:",
    "  - { id: c, ref: ws/proc/child }",
    "  - { id: a, ref: ws/proc/arch, expand: true }",
  );
  const r = compile(arch);
  const table = buildComponentTable(r.ast, FILES, {
    catalog,
    iconNames: ICON_NAMES,
  });
  assert.equal(table.get("proc/child.yaml").kind, "process");
  assert.equal(table.get("proc/arch.yaml").status, "ok");
});

// ── Refine round 2 ──────────────────────────────────────────────────────────────────────

/** Mulberry32: a small seeded generator, so the fuzz is the same on every run. */
const seeded = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
/**
 * A random valid process: 0–2 starts, 1–4 tasks, 0–2 ends and, when `child` is given, a
 * subprocess `x` expanding it; every step but an end gets 1–2 next edges to non-start steps, at
 * most one of them `default: true` (so the document itself is valid).
 */
function randomProcess(rand, title, child) {
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const starts = Array.from(
    { length: Math.floor(rand() * 3) },
    (_, i) => `s${i}`,
  );
  const tasks = Array.from(
    { length: 1 + Math.floor(rand() * 4) },
    (_, i) => `t${i}`,
  );
  const ends = Array.from(
    { length: Math.floor(rand() * 3) },
    (_, i) => `e${i}`,
  );
  if (child) tasks.push("x");
  const steps = [
    ...starts.map((id) => `{ id: ${id}, type: start, title: ${id} }`),
    ...tasks.map((id) =>
      id === "x"
        ? `{ id: x, type: subprocess, title: X, ref: ws/fuzz/${child}, expand: true }`
        : `{ id: ${id}, title: ${id} }`,
    ),
    ...ends.map((id) => `{ id: ${id}, type: end, title: ${id} }`),
  ];
  const next = [];
  for (const from of [...starts, ...tasks]) {
    const targets = [
      ...new Set([pick([...tasks, ...ends]), pick([...tasks, ...ends])]),
    ]
      .slice(0, 1 + Math.floor(rand() * 2))
      .filter((to) => to !== from);
    targets.forEach((to, i) => {
      const extra = [
        i === 0 && rand() < 0.5 ? "default: true" : "",
        rand() < 0.3 ? `label: L${Math.floor(rand() * 3)}` : "",
      ].filter(Boolean);
      next.push(
        `{ from: ${from}, to: ${to}${extra.length ? `, ${extra.join(", ")}` : ""} }`,
      );
    });
  }
  return flow(title, steps, next.length ? next : ["t0 -> t0"]);
}

test("finding 1: no source ever has two default branches (a child with two defaulted starts, and 500 random three-level graphs)", () => {
  const twoStarts = flow(
    "Two starts",
    [
      START,
      "{ id: s2, type: start, title: Also in }",
      "{ id: a, title: A }",
      "{ id: b, title: B }",
    ],
    ["{ from: s, to: a, default: true }", "{ from: s2, to: b, default: true }"],
  );
  const r = compile(
    flow("Host", [sub("h", "two"), "{ id: q, title: Q }"], ["h -> q"]),
    new Map([...NESTED, ["proc/two.yaml", file(twoStarts)]]),
  );
  assert.deepEqual(codes(r), []);
  const defaults = (graph) =>
    graph.spec.edges
      .filter((e) => e.type === "proc/next" && e.data.default)
      .map((e) => e.source);
  assert.deepEqual(defaults(r), ["h"], "the first default from h only");
  const rand = seeded(94);
  const broken = [];
  for (let n = 0; n < 500; n++) {
    const files = new Map([
      ["fuzz/mid.yaml", file(randomProcess(rand, "Mid", "leaf"))],
      ["fuzz/leaf.yaml", file(randomProcess(rand, "Leaf"))],
    ]);
    const root = randomProcess(rand, "Root", "mid");
    const g = compile(root, files);
    const sources = defaults(g);
    const ids = [...g.spec.nodes, ...g.spec.edges].map((x) => x.id);
    if (
      new Set(sources).size !== sources.length ||
      new Set(ids).size !== ids.length ||
      g.issues.some((i) => i.severity === "error")
    )
      broken.push(n);
  }
  assert.deepEqual(
    broken,
    [],
    "cases with two defaults from one step, a repeated id or an error",
  );
});

test("finding 2: a nested missing target stays collapsed on the canvas; DG-115: publishing it is refused", async () => {
  const p1 = flow(
    "P1",
    ["{ id: a, title: A }", sub("n", "nope"), "{ id: b, title: B }"],
    ["a -> n", "n -> b"],
  );
  const root = flow(
    "Root",
    ["{ id: r1, title: R one }", sub("h", "p1"), "{ id: r2, title: R two }"],
    ["r1 -> h", "h -> r2"],
  );
  const files = new Map([...NESTED, ["proc/p1.yaml", file(p1)]]);
  const canvas = compile(root, new Map([...files, ["proc/nope.yaml", null]]));
  assert.deepEqual(codes(canvas), [], "the root canvas reports nothing");
  assert.deepEqual(stepIds(canvas), ["r1", "h", "h.a", "h.n", "h.b", "r2"]);
  // DG-115 (owner 2026-10-27: no reference is dropped silently; was: published without the
  // ref): P1's drill-in is kept, so its missing target refuses the publish, as a missing
  // expansion target does (findings 4 and 7).
  await assert.rejects(
    snapshotOf(root, files),
    /^Error: Cannot embed referenced diagram "proc\/nope\.yaml": /,
  );
  // With the target present the published page draws what the canvas draws and embeds it.
  const nope = flow("Nope", ["{ id: z, title: Z }"], ["z -> z"]);
  const whole = new Map([...files, ["proc/nope.yaml", file(nope)]]);
  const snapshot = await snapshotOf(root, whole);
  assert.equal(
    Object.keys(snapshot.documents).length,
    3,
    "root, P1 and its drill-in target",
  );
  const viewer = viewerCompile(snapshot, "published.yaml");
  const drawn = compile(root, whole);
  assert.deepEqual(stepIds(viewer), stepIds(drawn));
  assert.deepEqual(edges(viewer), edges(drawn));
});

test("DG-115: the refusal names every missing document and the diagram that links to it", async () => {
  // Owner 2026-10-27: refuse with a clear message. A drill-in from the root and a drill-in inside
  // an embedded document are both missing; one refusal names both, each with its linking diagram.
  const p1 = flow(
    "P1",
    ["{ id: a, title: A }", sub("n", "nope"), "{ id: b, title: B }"],
    ["a -> n", "n -> b"],
  );
  const root = flow(
    "Root",
    [
      "{ id: r1, title: R one }",
      sub("h", "p1"),
      "{ id: d, type: subprocess, title: D, ref: ws/proc/gone }",
    ],
    ["r1 -> h", "h -> d"],
  );
  const files = new Map([...NESTED, ["proc/p1.yaml", file(p1)]]);
  await assert.rejects(snapshotOf(root, files), {
    message:
      'Cannot embed referenced diagram "proc/gone.yaml": it does not exist. It is linked from ' +
      'this diagram. Cannot embed referenced diagram "proc/nope.yaml": it does not exist. It is ' +
      'linked from "proc/p1.yaml". Fix or remove each link and publish again.',
  });
});

test("finding 3: publishing reads expansion and drill-in targets once each, at most MAX_DOCUMENTS", async () => {
  // DG-115 (was: a drill-in target is never read): the expansion target and the drill-in
  // target are read, each once.
  const root = flow(
    "Reads",
    [
      sub("h", "simple"),
      "{ id: d, type: subprocess, title: D, ref: ws/proc/child }",
      "{ id: q, title: Q }",
    ],
    ["h -> d", "d -> q"],
  );
  const reads = [];
  await snapshotOf(root, NESTED, reads);
  assert.deepEqual(reads, ["proc/simple.yaml", "proc/child.yaml"]);
  // An architecture node's reference is embedded, and so is its drill-in's (DG-115, was: only
  // the node's).
  const archReads = [];
  await snapshotOf(
    lines(
      "diagram: '1'",
      "title: L",
      "nodes:",
      "  - { id: c, ref: ws/proc/p1 }",
    ),
    new Map([
      ...NESTED,
      [
        "proc/p1.yaml",
        file(
          flow(
            "P1",
            [
              "{ id: a, title: A }",
              "{ id: d, type: subprocess, title: D, ref: ws/proc/child }",
            ],
            ["a -> d"],
          ),
        ),
      ],
    ]),
    archReads,
  );
  assert.deepEqual(archReads, ["proc/p1.yaml", "proc/child.yaml"]);
  // 100 expansion targets exceed the document cap.
  const many = new Map(
    Array.from({ length: 100 }, (_, i) => [
      `proc/m${i}.yaml`,
      file(flow(`M${i}`, ["{ id: a, title: A }"], ["a -> a"])),
    ]),
  );
  await assert.rejects(
    snapshotOf(
      flow(
        "Many",
        Array.from({ length: 100 }, (_, i) => sub(`h${i}`, `m${i}`)),
        ["h0 -> h1"],
      ),
      many,
    ),
    /^Error: The diagram exceeds the embedded reference limit\.$/,
  );
  // DG-115: drill-in targets count too; over the cap the publish fails, nothing is dropped.
  await assert.rejects(
    snapshotOf(
      flow(
        "Many drill-ins",
        Array.from(
          { length: 100 },
          (_, i) =>
            `{ id: d${i}, type: subprocess, title: D, ref: ws/proc/m${i} }`,
        ),
        ["d0 -> d1"],
      ),
      many,
    ),
    /^Error: The diagram exceeds the embedded reference limit\.$/,
  );
});
