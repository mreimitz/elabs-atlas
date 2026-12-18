import assert from "node:assert/strict";
import { test } from "node:test";
import { StoreError } from "../../server/managed/store-errors.mjs";
import {
  anchorExists,
  anchorKinds,
  readSource,
  validateAnchor,
} from "../../server/managed/comment-anchors.mjs";
import {
  DOCUMENT_ANCHOR_HOOK,
  DOCUMENT_ANCHOR_KINDS,
  reanchorDocumentThread,
} from "../../server/managed/comment-anchors-document.mjs";
import {
  documentAnchorsOf,
  normalizeQuote,
  quoteInWords,
} from "../../server/managed/document-sections.mjs";
import { revisionHookNames } from "../../server/managed/revision-hooks.mjs";

/**
 * DG-208: the document anchors (text, block, chart, embed) without a
 * database: their exact shapes, where their targets are found in a
 * document's Markdown, and what a revision does to a thread on them. The
 * database suite (scripts/integration/managed-document-comments.test.mjs)
 * proves the re-anchoring against PostgreSQL through real saves.
 */

const refused = (fn) =>
  assert.throws(
    fn,
    (error) => error instanceof StoreError && error.code === "invalid-input",
  );

const FIGURE = "ws/0b3a8a52-6a43-4c55-9a0b-1fb8e0b2e7a1";
const DOC = [
  "---",
  "title: Review",
  "---",
  "Before any heading.",
  "",
  "# Overview {#intro}",
  "",
  "Atlas keeps *every* diagram as [YAML](https://example.com/yaml). It",
  "renders them in two lenses.",
  "",
  "## Numbers {#data}",
  "",
  ':::chart{type=bar title="Sales"}',
  "Region,Sales,Cost",
  "North,10,4",
  '"South, far",7,3',
  ":::",
  "",
  `::diagram{ref=${FIGURE} caption="Flow"}`,
  "",
  "## Untitled",
  "",
  "Text under a heading without an id.",
  "",
].join("\n");

const source = (text) => readSource("doc", Buffer.from(text));

test("document anchor kinds are registered after the DG-203 kinds, with their hook", () => {
  assert.deepEqual(anchorKinds(), [
    "element",
    "rect",
    "story",
    "entry",
    ...DOCUMENT_ANCHOR_KINDS,
  ]);
  assert.deepEqual(DOCUMENT_ANCHOR_KINDS, ["text", "block", "chart", "embed"]);
  assert.ok(revisionHookNames().includes(DOCUMENT_ANCHOR_HOOK));
});

test("document anchors: exact shapes, everything else refused", () => {
  assert.deepEqual(
    validateAnchor({ kind: "text", blockId: "intro", quote: "two lenses" }),
    { kind: "text", blockId: "intro", quote: "two lenses" },
  );
  assert.deepEqual(
    validateAnchor({
      kind: "text",
      blockId: "s-ab12",
      quote: "two",
      prefix: "in ",
      suffix: "",
    }),
    {
      kind: "text",
      blockId: "s-ab12",
      quote: "two",
      prefix: "in ",
      suffix: "",
    },
  );
  assert.deepEqual(validateAnchor({ kind: "block", blockId: "intro" }), {
    kind: "block",
    blockId: "intro",
  });
  assert.deepEqual(
    validateAnchor({ kind: "block", blockId: "intro", quote: "old words" }),
    { kind: "block", blockId: "intro", quote: "old words" },
  );
  assert.deepEqual(
    validateAnchor({
      kind: "chart",
      blockId: "data",
      series: "Sales",
      category: "North",
    }),
    { kind: "chart", blockId: "data", series: "Sales", category: "North" },
  );
  assert.deepEqual(validateAnchor({ kind: "chart", blockId: "data" }), {
    kind: "chart",
    blockId: "data",
  });
  assert.deepEqual(
    validateAnchor({ kind: "embed", blockId: "data", ref: FIGURE }),
    { kind: "embed", blockId: "data", ref: FIGURE },
  );
  for (const anchor of [
    { kind: "text", blockId: "b" },
    { kind: "text", blockId: "Intro", quote: "x" },
    { kind: "text", blockId: "-x", quote: "x" },
    { kind: "text", blockId: "intro", quote: "" },
    { kind: "text", blockId: "intro", quote: " *_ " },
    { kind: "text", blockId: "intro", quote: "x".repeat(1001) },
    { kind: "text", blockId: "intro", quote: "a\0b" },
    { kind: "text", blockId: "intro", quote: 7 },
    { kind: "text", blockId: "intro", quote: "x", prefix: "p".repeat(65) },
    { kind: "text", blockId: "intro", quote: "x", extra: 1 },
    { kind: "block" },
    { kind: "block", blockId: "intro", quote: "" },
    { kind: "chart", blockId: "data", series: "" },
    { kind: "chart", blockId: "data", category: "c".repeat(201) },
    { kind: "chart", directiveId: "c" },
    { kind: "embed", blockId: "data", ref: FIGURE, series: "" },
    { kind: "embed", blockId: "data", ref: FIGURE, category: 1 },
    { kind: "embed", blockId: "data", ref: FIGURE, chartId: "c" },
    { kind: "embed", blockId: "data" },
    { kind: "embed", blockId: "data", ref: "catalog/aws/s3" },
    { kind: "embed", blockId: "data", ref: `${FIGURE}#x` },
  ])
    refused(() => validateAnchor(anchor));
});

test("a quote is found by its words: markup, punctuation, case and line breaks aside", () => {
  assert.equal(
    normalizeQuote("  *Every*  diagram,\nas YAML. "),
    "every diagram as yaml",
  );
  assert.equal(normalizeQuote("[YAML](https://x.test/a)"), "yaml");
  assert.equal(normalizeQuote("![a plan](asset:1) next"), "a plan next");
  const blocks = documentAnchorsOf(DOC);
  assert.deepEqual([...blocks.keys()], ["_opening", "intro", "data"]);
  const intro = blocks.get("intro").words;
  // The selection reads as rendered text: no asterisks, no link address.
  assert.ok(quoteInWords(intro, "Atlas keeps every diagram as YAML."));
  assert.ok(quoteInWords(intro, "YAML. It renders them"));
  assert.ok(quoteInWords(intro, "Overview"));
  assert.ok(!quoteInWords(intro, "example.com"));
  assert.ok(!quoteInWords(intro, "intro"));
  assert.ok(!quoteInWords(intro, "Before any heading"));
  assert.ok(!quoteInWords(intro, "Numbers"));
  // A heading without an id ends the block before it and starts none.
  assert.ok(!quoteInWords(blocks.get("data").words, "without an id"));
  // A chart's CSV and a directive line are not text.
  assert.ok(!quoteInWords(blocks.get("data").words, "North"));
  assert.ok(!quoteInWords(blocks.get("data").words, "caption"));
});

test("the text before the first heading is the _opening block, the Markdown unchanged", async () => {
  // Owner decision 2026-10-27 (5): the opening text is commentable without
  // adding a heading or an id to the file. `_opening` can never be a heading
  // id: those start with a letter.
  assert.deepEqual(
    validateAnchor({ kind: "text", blockId: "_opening", quote: "Before" }),
    { kind: "text", blockId: "_opening", quote: "Before" },
  );
  for (const blockId of ["_intro", "_", "_Opening", "opening_"])
    refused(() => validateAnchor({ kind: "block", blockId }));
  const blocks = documentAnchorsOf(DOC);
  const opening = blocks.get("_opening").words;
  assert.equal(opening, "before any heading");
  // The front matter is not text, and the block ends at the first heading.
  assert.ok(!quoteInWords(opening, "title"));
  assert.ok(!quoteInWords(opening, "Overview"));
  const doc = await source(DOC);
  assert.ok(
    anchorExists(doc, {
      kind: "text",
      blockId: "_opening",
      quote: "Before any heading.",
    }),
  );
  assert.ok(anchorExists(doc, { kind: "block", blockId: "_opening" }));
  // Without a heading the whole body is the opening block; a chart and a
  // figure in it are targets too.
  const flat = [
    "Only text, no heading.",
    "",
    ':::chart{type=bar title="T"}',
    "K,V",
    "a,1",
    ":::",
    "",
    `::diagram{ref=${FIGURE}}`,
    "",
  ].join("\n");
  const only = documentAnchorsOf(flat);
  assert.deepEqual([...only.keys()], ["_opening"]);
  const flatDoc = await source(flat);
  assert.ok(
    anchorExists(flatDoc, { kind: "chart", blockId: "_opening", series: "V" }),
  );
  assert.ok(
    anchorExists(flatDoc, { kind: "embed", blockId: "_opening", ref: FIGURE }),
  );
  // A document that starts with its heading has no opening block.
  assert.deepEqual(
    [...documentAnchorsOf("---\ntitle: T\n---\n# A {#a}\n\nx\n").keys()],
    ["a"],
  );
});

test("text, block, chart and embed anchors exist only where their target is", async () => {
  const doc = await source(DOC);
  const yes = (anchor) =>
    assert.ok(anchorExists(doc, anchor), JSON.stringify(anchor));
  const no = (anchor) =>
    assert.ok(!anchorExists(doc, anchor), JSON.stringify(anchor));
  yes({ kind: "text", blockId: "intro", quote: "two lenses" });
  no({ kind: "text", blockId: "intro", quote: "three lenses" });
  no({ kind: "text", blockId: "data", quote: "two lenses" });
  no({ kind: "text", blockId: "gone", quote: "two lenses" });
  yes({ kind: "block", blockId: "intro" });
  yes({ kind: "block", blockId: "data", quote: "anything" });
  no({ kind: "block", blockId: "gone" });
  yes({ kind: "chart", blockId: "data" });
  yes({ kind: "chart", blockId: "data", series: "Sales" });
  yes({
    kind: "chart",
    blockId: "data",
    series: "Cost",
    category: "South, far",
  });
  no({ kind: "chart", blockId: "data", series: "Region" });
  no({ kind: "chart", blockId: "data", category: "West" });
  no({ kind: "chart", blockId: "intro", series: "Sales" });
  yes({ kind: "embed", blockId: "data", ref: FIGURE });
  no({ kind: "embed", blockId: "intro", ref: FIGURE });
  // Not a document: no block is ever there.
  const diagram = {
    kind: "diagram",
    value: {},
    elementIds: new Set(["intro"]),
  };
  assert.ok(!anchorExists(diagram, { kind: "block", blockId: "intro" }));
});

test("a revision keeps, falls back, orphans and restores document threads", async () => {
  const doc = await source(DOC);
  const open = (anchor, orphaned = false) => ({
    anchor,
    status: "open",
    orphaned,
  });
  const text = { kind: "text", blockId: "intro", quote: "two lenses" };
  // Still there: nothing changes.
  assert.equal(reanchorDocumentThread(doc, open(text)), null);
  // Another sentence edited: the quote is still found.
  const edited = await source(
    DOC.replace("Atlas keeps *every* diagram", "Atlas stores each diagram"),
  );
  assert.equal(reanchorDocumentThread(edited, open(text)), null);
  // The quoted sentence deleted: the thread falls back to its block, quote kept.
  const cut = await source(
    DOC.replace("renders them in two lenses.", "draws."),
  );
  assert.deepEqual(reanchorDocumentThread(cut, open(text)), {
    anchor: { kind: "block", blockId: "intro", quote: "two lenses" },
    orphaned: false,
  });
  // The block deleted: orphaned, anchor unchanged.
  const noBlock = await source(
    DOC.replace("# Overview {#intro}", "# Overview"),
  );
  assert.deepEqual(reanchorDocumentThread(noBlock, open(text)), {
    anchor: text,
    orphaned: true,
  });
  const block = { kind: "block", blockId: "intro" };
  assert.deepEqual(reanchorDocumentThread(noBlock, open(block)), {
    anchor: block,
    orphaned: true,
  });
  // Already orphaned and still gone: no change. Back again: restored.
  assert.equal(reanchorDocumentThread(noBlock, open(text, true)), null);
  assert.deepEqual(reanchorDocumentThread(doc, open(text, true)), {
    anchor: text,
    orphaned: false,
  });
  // Back without its quote: restored on the block.
  assert.deepEqual(reanchorDocumentThread(cut, open(text, true)), {
    anchor: { kind: "block", blockId: "intro", quote: "two lenses" },
    orphaned: false,
  });
  // A chart part or a figure gone from its block: orphaned; back: restored.
  const bar = {
    kind: "chart",
    blockId: "data",
    series: "Cost",
    category: "North",
  };
  const noCost = await source(
    DOC.replace("Region,Sales,Cost", "Region,Sales,Margin"),
  );
  assert.equal(reanchorDocumentThread(doc, open(bar)), null);
  assert.deepEqual(reanchorDocumentThread(noCost, open(bar)), {
    anchor: bar,
    orphaned: true,
  });
  assert.deepEqual(reanchorDocumentThread(doc, open(bar, true)), {
    anchor: bar,
    orphaned: false,
  });
  const figure = { kind: "embed", blockId: "data", ref: FIGURE };
  const noFigure = await source(
    DOC.replace(`::diagram{ref=${FIGURE} caption="Flow"}`, ""),
  );
  assert.deepEqual(reanchorDocumentThread(noFigure, open(figure)), {
    anchor: figure,
    orphaned: true,
  });
  // Resolved threads stay as they are; other kinds are not this hook's.
  assert.equal(
    reanchorDocumentThread(cut, {
      anchor: text,
      status: "resolved",
      orphaned: false,
    }),
    null,
  );
  assert.equal(
    reanchorDocumentThread(
      noBlock,
      open({ kind: "element", elementId: "api" }),
    ),
    null,
  );
});

/**
 * DG-268 (owner decision 2026-11-02): a section with two charts that share
 * their series names. A comment names its chart by its hidden name
 * (`chartId`), or by its place (`chartIndex`) while it has none.
 */
const chartDirective = (attributes, csv) =>
  [`:::chart{type=bar ${attributes}}`, ...csv, ":::", ""].join("\n");
const twoCharts = ({
  first = 'id=chart-east title="East"',
  second = 'id=chart-west title="West"',
  order = "first-second",
  before = "",
} = {}) => {
  const a = chartDirective(first, ["Region,Sales", "North,10"]);
  const b = chartDirective(second, ["Region,Sales", "South,7"]);
  return [
    "# Numbers {#data}",
    "",
    before,
    ...(order === "first-second" ? [a, b] : [b, a]),
    "# Notes {#notes}",
    "",
    "Text.",
    "",
  ].join("\n");
};

test("DG-268: a chart anchor names its chart by id or place, never both", () => {
  assert.deepEqual(
    validateAnchor({
      kind: "chart",
      blockId: "data",
      chartId: "chart-west",
      series: "Sales",
    }),
    { kind: "chart", blockId: "data", chartId: "chart-west", series: "Sales" },
  );
  assert.deepEqual(
    validateAnchor({ kind: "chart", blockId: "data", chartIndex: 2 }),
    { kind: "chart", blockId: "data", chartIndex: 2 },
  );
  for (const anchor of [
    { kind: "chart", blockId: "data", chartId: "chart-a", chartIndex: 1 },
    { kind: "chart", blockId: "data", chartId: "Chart-A" },
    { kind: "chart", blockId: "data", chartId: "" },
    { kind: "chart", blockId: "data", chartId: 7 },
    { kind: "chart", blockId: "data", chartIndex: 0 },
    { kind: "chart", blockId: "data", chartIndex: 1.5 },
    { kind: "chart", blockId: "data", chartIndex: "1" },
    { kind: "chart", blockId: "data", chartIndex: 10001 },
  ])
    refused(() => validateAnchor(anchor));
});

test("DG-268: the section's charts carry their id and place", () => {
  const charts = documentAnchorsOf(twoCharts({ second: 'title="West"' })).get(
    "data",
  ).charts;
  assert.deepEqual(
    charts.map(({ id, index }) => ({ id, index })),
    [
      { id: "chart-east", index: 1 },
      { id: null, index: 2 },
    ],
  );
  // A malformed id is no id; a chart without a CSV header still has its place.
  const odd = documentAnchorsOf(
    [
      "# N {#data}",
      "",
      chartDirective("id=Bad", []),
      chartDirective("id=chart-b", ["K,V", "a,1"]),
    ].join("\n"),
  ).get("data").charts;
  assert.deepEqual(
    odd.map(({ id, index }) => ({ id, index })),
    [{ id: "chart-b", index: 2 }],
  );
});

test("DG-268: a comment stays on its chart through reorders, retitles, inserts and moves", async () => {
  const open = (anchor, orphaned = false) => ({
    anchor,
    status: "open",
    orphaned,
  });
  const west = { kind: "chart", blockId: "data", chartId: "chart-west" };
  const westBar = { ...west, series: "Sales", category: "South" };
  const doc = await source(twoCharts());
  assert.ok(anchorExists(doc, westBar));
  // The part is the other chart's: not on this one.
  assert.ok(!anchorExists(doc, { ...west, category: "North" }));
  assert.equal(reanchorDocumentThread(doc, open(westBar)), null);
  // Reordered, retitled, a chart inserted before it: still there, unchanged.
  for (const text of [
    twoCharts({ order: "second-first" }),
    twoCharts({ second: 'id=chart-west title="West, renamed"' }),
    twoCharts({
      before: chartDirective('id=chart-new title="New"', [
        "Region,Sales",
        "South,1",
      ]),
    }),
  ]) {
    const next = await source(text);
    assert.ok(anchorExists(next, westBar), text);
    assert.equal(reanchorDocumentThread(next, open(westBar)), null, text);
  }
  // Moved to another section: the thread follows it there.
  const moved = await source(
    [
      "# Numbers {#data}",
      "",
      chartDirective('id=chart-east title="East"', [
        "Region,Sales",
        "North,10",
      ]),
      "# Notes {#notes}",
      "",
      chartDirective('id=chart-west title="West"', ["Region,Sales", "South,7"]),
    ].join("\n"),
  );
  assert.ok(!anchorExists(moved, westBar));
  assert.deepEqual(reanchorDocumentThread(moved, open(westBar)), {
    anchor: { ...westBar, blockId: "notes" },
    orphaned: false,
  });
  // Deleted: orphaned; back: restored.
  const gone = await source(twoCharts({ second: 'id=chart-other title="W"' }));
  assert.deepEqual(reanchorDocumentThread(gone, open(westBar)), {
    anchor: westBar,
    orphaned: true,
  });
  assert.deepEqual(reanchorDocumentThread(doc, open(westBar, true)), {
    anchor: westBar,
    orphaned: false,
  });
});

test("DG-268: a place anchor, or one written before DG-268, takes its chart's id", async () => {
  const open = (anchor) => ({ anchor, status: "open", orphaned: false });
  const unnamed = await source(
    twoCharts({ first: 'title="East"', second: 'title="West"' }),
  );
  const second = { kind: "chart", blockId: "data", chartIndex: 2 };
  // By place: the second chart, not the first, though both have Sales.
  assert.ok(anchorExists(unnamed, { ...second, category: "South" }));
  assert.ok(!anchorExists(unnamed, { ...second, category: "North" }));
  assert.equal(reanchorDocumentThread(unnamed, open(second)), null);
  // The chart edited in the visual editor, so it has its id now.
  const named = await source(
    twoCharts({ first: 'title="East"', second: 'id=chart-west title="West"' }),
  );
  assert.deepEqual(reanchorDocumentThread(named, open(second)), {
    anchor: { kind: "chart", blockId: "data", chartId: "chart-west" },
    orphaned: false,
  });
  // Written before DG-268: on any chart of the block that has the part, and
  // named once exactly one named chart fits.
  const old = { kind: "chart", blockId: "data", category: "South" };
  assert.ok(anchorExists(unnamed, old));
  assert.equal(reanchorDocumentThread(unnamed, open(old)), null);
  assert.deepEqual(reanchorDocumentThread(named, open(old)), {
    anchor: { ...old, chartId: "chart-west" },
    orphaned: false,
  });
  // Two charts fit (both have Sales): it stays as it was.
  const both = { kind: "chart", blockId: "data", series: "Sales" };
  assert.equal(
    reanchorDocumentThread(await source(twoCharts()), open(both)),
    null,
  );
});

test("DG-268: a chart is found only in the anchor's own block (no chart or block leaks to a reader)", async () => {
  // The reader's copy of an anchor follows the current one only where the
  // published text has it (DG-238 `anchorExists`): a chart id in another
  // block of that text is not there, though the anchor's block has a chart.
  const published = await source(
    [
      "# Numbers {#data}",
      "",
      chartDirective('id=chart-east title="East"', ["Region,Sales", "North,3"]),
      "# Notes {#notes}",
      "",
      chartDirective('id=chart-west title="West"', ["Region,Sales", "South,7"]),
    ].join("\n"),
  );
  assert.ok(
    !anchorExists(published, {
      kind: "chart",
      blockId: "data",
      chartId: "chart-west",
    }),
  );
  assert.ok(
    anchorExists(published, {
      kind: "chart",
      blockId: "notes",
      chartId: "chart-west",
    }),
  );
  assert.ok(
    !anchorExists(published, { kind: "chart", blockId: "data", chartIndex: 2 }),
  );
  assert.ok(
    anchorExists(published, {
      kind: "chart",
      blockId: "data",
      chartId: "chart-east",
    }),
  );
});

test("DG-557: a comment on a placed chart may name a part, and follows the chart to another section", async () => {
  const open = (anchor, orphaned = false) => ({
    anchor,
    status: "open",
    orphaned,
  });
  const placed = { kind: "embed", blockId: "data", ref: FIGURE };
  const value = { ...placed, series: "Sales", category: "North" };
  assert.deepEqual(validateAnchor(value), value);
  const text = (blockId, name = "chart-asset") =>
    source(
      [
        "# Numbers {#data}",
        "",
        ...(blockId === "data" ? [`::${name}{ref=${FIGURE}}`, ""] : []),
        "# Notes {#notes}",
        "",
        ...(blockId === "notes" ? [`::${name}{ref=${FIGURE}}`, ""] : []),
      ].join("\n"),
    );
  const doc = await text("data");
  assert.ok(anchorExists(doc, placed));
  assert.ok(anchorExists(doc, value));
  assert.equal(reanchorDocumentThread(doc, open(value)), null);
  const moved = await text("notes");
  assert.deepEqual(reanchorDocumentThread(moved, open(value)), {
    anchor: { ...value, blockId: "notes" },
    orphaned: false,
  });
  // Gone: orphaned; back: restored.
  const gone = await text("nowhere");
  assert.deepEqual(reanchorDocumentThread(gone, open(value)), {
    anchor: value,
    orphaned: true,
  });
  assert.deepEqual(reanchorDocumentThread(doc, open(value, true)), {
    anchor: value,
    orphaned: false,
  });
  // A diagram has no series, and a comment on its placement stays with its section.
  const diagram = await text("data", "diagram");
  assert.ok(anchorExists(diagram, placed));
  assert.ok(!anchorExists(diagram, value));
  assert.deepEqual(
    reanchorDocumentThread(await text("notes", "diagram"), open(placed)),
    { anchor: placed, orphaned: true },
  );
});
