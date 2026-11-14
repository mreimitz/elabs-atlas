// DG-119 B — the label budget: `labelMode: inline | short | numbered` at the root and per flow.
// Dialect (validation, the flow's key wins), the cut (`edges/label-budget.ts`), the compiled
// edge data, the probe the canvas measures and the DOM-free estimate the layout report uses
// (one rule), the legend's numbered list, label-driven rank growth on the answers-peers fixture
// (pack/<id>/checks/fixtures/layout-quality/answers-peers.yaml) and the labels.growth advisory's patch.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";
const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}src/${path}`);
const { checkDiagramResolved } = await load("server-surface.ts");
const budget = await load("edges/label-budget.ts");
const { estimateLabelCluster } = await load("layout/node-size-estimate.ts");
const { labelClusterProbe, CLUSTER_CLASS } = await load(
  "edges/edge-label-size.ts",
);
const { visualTextWidth } = await load("layout/text-width.ts");
const { buildLegend } = await load("chrome/build-legend.ts");
const { layoutGuide } = await load("spec/dialect/layout-guide.ts");

const checked = (text) => checkDiagramResolved(text, async () => null);
const edgesOf = (result) =>
  Object.fromEntries(result.spec.edges.map((e) => [e.id, e.data]));
const SMALL = `diagram: "1"
title: Label modes
labelMode: numbered
nodes:
  - { id: a, title: A }
  - { id: b, title: B }
  - { id: c, title: C }
  - { id: d, title: D }
flows:
  - a -> b: Reads the nightly export of every order
  - b -> c: { label: Writes, labelMode: short }
  - c -> d: { label: Writes the curated tables back, labelMode: inline }
  - a -> c: Reads the nightly export of every order
  - b -> d: Publishes
  - a -> d
`;

// ---------------------------------------------------------------- dialect

test("validation accepts labelMode at the root and on a flow, in v1 and v2", async () => {
  const v1 = await checked(SMALL);
  assert.equal(v1.ok, true);
  assert.deepEqual(
    v1.issues.map((i) => i.code),
    [],
  );
  assert.equal(v1.ast.labelMode, "numbered");
  assert.equal(v1.ast.flows[1].labelMode, "short");
  assert.equal("labelMode" in v1.ast.flows[0], false, "only when written");
  const v2 = await checked(
    SMALL.replace('diagram: "1"', 'diagram: "2"\nkind: architecture'),
  );
  assert.equal(v2.ok, true);
  assert.deepEqual(
    v2.issues.map((i) => i.code),
    [],
  );
});

test("validation rejects an unknown labelMode, at the root and on a flow", async () => {
  const root = await checked(
    SMALL.replace("labelMode: numbered", "labelMode: none"),
  );
  assert.equal(root.ok, false);
  assert.ok(
    root.issues.some((i) => i.severity === "error" && /labelMode/.test(i.path)),
    JSON.stringify(root.issues),
  );
  assert.equal(root.ast.labelMode, undefined);
  const flow = await checked(
    SMALL.replace("labelMode: short", "labelMode: tiny"),
  );
  assert.equal(flow.ok, false);
  assert.ok(
    flow.issues.some(
      (i) => i.severity === "error" && i.path === "flows[1].labelMode",
    ),
    JSON.stringify(flow.issues),
  );
});

test("a kind without architecture flows rejects a root labelMode", async () => {
  const sequence = await checked(`diagram: "2"
kind: sequence
labelMode: short
participants:
  - { id: a, title: A }
  - { id: b, title: B }
messages:
  - a -> b: Hello
`);
  assert.ok(
    sequence.issues.some((i) => i.code === "not-for-kind"),
    JSON.stringify(sequence.issues),
  );
});

test("the layout guide lists labelMode at the root and on a flow", () => {
  const keys = layoutGuide("architecture").keys.filter(
    (k) => k.key === "labelMode",
  );
  assert.deepEqual(
    keys.map((k) => [k.element, k.values, k.default ?? null]),
    [
      ["diagram", ["inline", "short", "numbered"], "inline"],
      ["flow", ["inline", "short", "numbered"], null],
    ],
  );
});

// ---------------------------------------------------------------- compile

test("the flow's labelMode wins over the root's; inline adds no key", async () => {
  const edges = edgesOf(await checked(SMALL));
  assert.equal(edges["b->c"].labelMode, "short");
  assert.equal(edges["b->c"].labelIndex, undefined);
  assert.equal(
    "labelMode" in edges["c->d"],
    false,
    "inline written on the flow",
  );
  assert.equal(edges["a->b"].labelMode, "numbered");
  const plain = edgesOf(
    await checked(SMALL.replace("labelMode: numbered\n", "")),
  );
  assert.equal("labelMode" in plain["a->b"], false, "default inline: no key");
  assert.equal("labelIndex" in plain["a->b"], false);
  assert.equal(plain["b->c"].labelMode, "short");
});

test("numbered indices follow flow order, one per distinct text; no index without a label", async () => {
  const edges = edgesOf(await checked(SMALL));
  assert.equal(edges["a->b"].labelIndex, 1);
  assert.equal(edges["a->c"].labelIndex, 1, "equal text shares its number");
  assert.equal(edges["b->d"].labelIndex, 2);
  assert.equal(edges["a->d"].labelIndex, undefined);
  assert.equal(edges["a->d"].labelMode, undefined);
  // Stable: inserting an unlabelled flow first changes nothing.
  const shifted = edgesOf(
    await checked(SMALL.replace("flows:\n", "flows:\n  - d -> a\n")),
  );
  assert.equal(shifted["a->b"].labelIndex, 1);
  assert.equal(shifted["b->d"].labelIndex, 2);
});

test("a flow whose label a story step marker replaces takes no number", async () => {
  const edges = edgesOf(
    await checked(
      SMALL.replace(
        "  - a -> b: Reads the nightly export of every order\n",
        "  - a -> b: { label: Reads the nightly export of every order, step: 1 }\n",
      ),
    ),
  );
  assert.equal(edges["a->b"].labelIndex, undefined);
  assert.equal(edges["a->c"].labelIndex, 1);
  assert.equal(edges["b->d"].labelIndex, 2);
});

test("the legend lists numbered labels by number, once each", async () => {
  const result = await checked(SMALL);
  const edges = result.spec.edges.map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    type: e.type,
    data: e.data,
  }));
  const legend = buildLegend([], edges, "auto");
  assert.deepEqual(legend.labels, [
    { index: 1, label: "Reads the nightly export of every order" },
    { index: 2, label: "Publishes" },
  ]);
  assert.equal(buildLegend([], edges, ["owners"]).labels, undefined);
  const inline = await checked(SMALL.replace("labelMode: numbered\n", ""));
  assert.equal(
    buildLegend([], inline.spec.edges, "auto").labels,
    undefined,
    "no numbered label, no section",
  );
});

// ---------------------------------------------------------------- the cut

test("short: two lines of at most 16 characters, whole words, ellipsis when cut", () => {
  const { shortLabelLines, SHORT_LABEL_CHARS, SHORT_LABEL_LINES } = budget;
  assert.equal(SHORT_LABEL_CHARS, 16);
  assert.equal(SHORT_LABEL_LINES, 2);
  assert.deepEqual(shortLabelLines("Writes"), {
    lines: ["Writes"],
    truncated: false,
  });
  assert.deepEqual(shortLabelLines("Analysis package"), {
    lines: ["Analysis package"],
    truncated: false,
  });
  assert.deepEqual(shortLabelLines("Relevant measures and dimensions"), {
    lines: ["Relevant", "measures and…"],
    truncated: true,
  });
  assert.deepEqual(
    shortLabelLines(
      "Analysis package with expressions and output specification",
    ),
    { lines: ["Analysis package", "with expression…"], truncated: true },
  );
  // Exact cases.
  assert.deepEqual(
    shortLabelLines("Collected results with their source citations"),
    {
      lines: ["Collected", "results with…"],
      truncated: true,
    },
  );
  assert.deepEqual(shortLabelLines("Filterable fields and glossary terms"), {
    lines: ["Filterable", "fields and…"],
    truncated: true,
  });
  assert.deepEqual(shortLabelLines("Help articles"), {
    lines: ["Help articles"],
    truncated: false,
  });
  assert.deepEqual(shortLabelLines("Two words  spaced\n out"), {
    lines: ["Two words spaced", "out"],
    truncated: false,
  });
  // A word longer than a line breaks every 16 characters.
  assert.deepEqual(shortLabelLines("x".repeat(40)), {
    lines: ["x".repeat(16), `${"x".repeat(15)}…`],
    truncated: true,
  });
  // A full second line loses its last character to the ellipsis.
  assert.deepEqual(shortLabelLines("abcdefghijklmnop qrstuvwxyzabcdef ghi"), {
    lines: ["abcdefghijklmnop", "qrstuvwxyzabcde…"],
    truncated: true,
  });
  for (const text of [
    "Relevant measures and dimensions",
    "Analysis package with expressions and output specification",
    "Answer and sources for a reviewer to accept",
    "ab".repeat(30),
  ]) {
    const { lines } = shortLabelLines(text);
    assert.ok(lines.length <= 2, text);
    for (const line of lines) assert.ok([...line].length <= 16, line);
  }
  // Code points, not UTF-16 units.
  assert.deepEqual(shortLabelLines("🙂".repeat(16)).lines, ["🙂".repeat(16)]);
});

test("the full text stays in the edge data for hover; numbered needs an index", () => {
  const long = "Analysis package with expressions and output specification";
  const short = budget.labelBudget({ label: long, labelMode: "short" });
  assert.equal(short.mode, "short");
  assert.equal(short.full, long);
  assert.equal(short.truncated, true);
  const numbered = budget.labelBudget({
    label: long,
    labelMode: "numbered",
    labelIndex: 3,
  });
  assert.deepEqual(numbered, { mode: "numbered", index: 3, full: long });
  assert.equal(budget.labelBudget({ label: long }), undefined);
  assert.equal(
    budget.labelBudget({ label: long, labelMode: "numbered" }),
    undefined,
  );
  assert.equal(
    budget.labelBudget({ label: "   ", labelMode: "short" }),
    undefined,
  );
});

// ------------------------------------------- one rule: probe (DOM) and estimate

const labelRowText = (spec) => {
  const row = spec.children[0];
  const text = row.children.find(
    (c) => typeof c === "object" && c.className !== "block size-3 shrink-0",
  );
  return text;
};

test("the canvas probe and the DOM-free estimate cut the label by the same rule", () => {
  const long = "Collected results with their source citations";
  // short: the probe's label row holds exactly the cut lines, one non-wrapping row each.
  const probe = labelClusterProbe({ label: long, labelMode: "short" });
  const text = labelRowText(probe.spec);
  assert.equal(text.className, CLUSTER_CLASS.short);
  assert.deepEqual(
    text.children.map((c) => [c.className, c.children]),
    budget
      .shortLabelLines(long)
      .lines.map((l) => [CLUSTER_CLASS.shortLine, [l]]),
  );
  assert.match(CLUSTER_CLASS.shortLine, /whitespace-nowrap/);
  // The estimate: the widest cut line, one 16 px line per line.
  const lines = budget.shortLabelLines(long).lines;
  const estimate = estimateLabelCluster({ label: long, labelMode: "short" });
  assert.equal(estimate.width, Math.max(...lines.map(visualTextWidth)));
  assert.equal(estimate.height, 2 * (lines.length * 16) + 2 * 2);
  assert.ok(estimate.width <= 16 * 10);
  const inline = estimateLabelCluster({ label: long });
  assert.ok(estimate.width < inline.width);

  // numbered: the probe draws the circled index; the estimate is its 16 px circle.
  const numberedProbe = labelClusterProbe({
    label: long,
    labelMode: "numbered",
    labelIndex: 7,
  });
  const index = labelRowText(numberedProbe.spec);
  assert.equal(index.className, CLUSTER_CLASS.index);
  assert.deepEqual(index.children, ["7"]);
  assert.match(CLUSTER_CLASS.index, /\bsize-4\b/);
  assert.equal(budget.LABEL_INDEX_SIZE, 16);
  assert.deepEqual(
    estimateLabelCluster({ label: long, labelMode: "numbered", labelIndex: 7 }),
    { width: 16, height: 2 * 16 + 2 * 2 },
  );
  // An access flow keeps its glyph before the index.
  assert.equal(
    estimateLabelCluster({
      label: long,
      kind: "access",
      labelMode: "numbered",
      labelIndex: 7,
    }).width,
    12 + 4 + 16,
  );
  // The probe's cache key tells the modes apart.
  assert.notEqual(probe.key, labelClusterProbe({ label: long }).key);
  assert.notEqual(numberedProbe.key, probe.key);
  // Inline is unchanged: the whole text.
  assert.deepEqual(labelRowText(labelClusterProbe({ label: long }).spec), {
    className: "",
    children: [long],
  });
});
