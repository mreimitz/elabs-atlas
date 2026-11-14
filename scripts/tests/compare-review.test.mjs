/**
 * DG-214 compare review: word-level highlights, hunk-only text with folded runs, tiles that
 * equal the Structured tab's counts, the compare link, and J and K order.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/compare-review-entry.ts`, {
    root,
  })
).module;

const FROM = "11111111-1111-4111-8111-111111111111";
const TO = "22222222-2222-4222-8222-222222222222";
const DOC = "33333333-3333-4333-8333-333333333333";

test("word segments mark only the words that differ", () => {
  const { before, after } = ui.wordSegments(
    "label: Load orders now",
    "label: Load invoices now",
  );
  assert.deepEqual(
    before.filter((s) => s.changed).map((s) => s.text),
    ["orders"],
  );
  assert.deepEqual(
    after.filter((s) => s.changed).map((s) => s.text),
    ["invoices"],
  );
  assert.equal(before.map((s) => s.text).join(""), "label: Load orders now");
  assert.equal(after.map((s) => s.text).join(""), "label: Load invoices now");
});

test("an added-only line has no word marks to pair", () => {
  const rows = ui.hunkRows({
    oldStart: 1,
    oldLines: 1,
    newStart: 1,
    newLines: 2,
    section: null,
    lines: [" a", "+b"],
  });
  assert.equal(rows[1].segments, null);
  assert.deepEqual(
    rows.map((r) => [r.sign, r.oldNumber, r.newNumber]),
    [
      [" ", 1, 1],
      ["+", null, 2],
    ],
  );
});

const AFTER = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`);
AFTER[9] = "line ten changed";
AFTER[29] = "line thirty changed";
const hunks = [
  {
    oldStart: 8,
    oldLines: 5,
    newStart: 8,
    newLines: 5,
    section: "alpha",
    lines: [
      " line 8",
      " line 9",
      "-line 10",
      "+line ten changed",
      " line 11",
      " line 12",
    ],
  },
  {
    oldStart: 28,
    oldLines: 5,
    newStart: 28,
    newLines: 5,
    section: "beta",
    lines: [
      " line 28",
      " line 29",
      "-line 30",
      "+line thirty changed",
      " line 31",
      " line 32",
    ],
  },
];

test("unchanged runs between hunks fold and carry their lines to expand", () => {
  const items = ui.hunkLayout(hunks, AFTER.join("\n"));
  assert.deepEqual(
    items.map((i) => (i.kind === "gap" ? `gap${i.count}` : `hunk${i.index}`)),
    ["gap7", "hunk0", "gap15", "hunk1", "gap8"],
  );
  const middle = items[2];
  assert.equal(middle.lines[0], "line 13");
  assert.equal(middle.lines.length, 15);
});

test("a truncated list leaves no trailing gap", () => {
  const items = ui.hunkLayout(hunks, AFTER.join("\n"), { complete: false });
  assert.equal(items.at(-1).kind, "hunk");
});

test("the Text view shows only hunks, marks words and folds the rest", () => {
  const html = renderToStaticMarkup(
    h(ui.HunkDiff, { hunks, after: AFTER.join("\n"), label: "YAML changes" }),
  );
  assert.match(html, /data-word-change/);
  assert.match(html, /15 unchanged lines/);
  assert.match(html, /aria-expanded="false"/);
  assert.doesNotMatch(html, /line 20/, "a folded line is not drawn");
  assert.match(html, /data-slot="hunk"/);
  assert.doesNotMatch(html, /no structural comparison/);
  assert.equal((html.match(/data-slot="hunk"/g) ?? []).length, 2);
});

const structured = [
  {
    kind: "flow",
    change: "changed",
    id: "f1",
    name: "f1",
    label: "Flow label changed: Ingest → Load",
    fields: [],
  },
  {
    kind: "node",
    change: "added",
    id: "n1",
    name: "API",
    label: "Node API added",
    fields: [],
  },
  {
    kind: "node",
    change: "removed",
    id: "n2",
    name: "DB",
    label: "Node DB removed",
    fields: [],
  },
  {
    kind: "setting",
    change: "changed",
    id: null,
    name: "direction",
    label: "Setting direction: LR → TB",
    fields: [],
  },
];

test("tiles count exactly what the Structured tab lists", () => {
  const counts = ui.tileCounts({ structured, resolvedThreads: [{}, {}] });
  assert.deepEqual(counts, { added: 1, changed: 2, removed: 1, resolved: 2 });
  const listed = ui.groupStructured(structured).flatMap((g) => g.entries);
  for (const kind of ["added", "changed", "removed"])
    assert.equal(counts[kind], listed.filter((e) => e.change === kind).length);
  const html = renderToStaticMarkup(
    h(ui.StructuredTab, {
      structured,
      filter: null,
      onFilter() {},
      available: true,
      truncated: false,
      current: 1,
    }),
  );
  assert.match(html, /Flow label changed: Ingest → Load/);
  assert.match(html, /Setting direction: LR → TB/);
  assert.equal((html.match(/data-change-item/g) ?? []).length, 4);
  const tiles = renderToStaticMarkup(
    h(ui.SummaryTiles, { counts, filter: null, onFilter() {} }),
  );
  assert.match(tiles, /data-tile="changed" data-count="2"/);
  assert.match(tiles, /data-tile="resolved" data-count="2"/);
  // Owner decision 2026-11-07: changed is amber in every compare, its count too (compare-marks).
  const tone = (kind) =>
    tiles.match(
      new RegExp(`data-tile="${kind}"[^]*?<span class="([^"]*)"`),
    )?.[1];
  assert.match(tone("changed"), /\btext-warning-text\b/);
  assert.match(tone("added"), /\btext-success-text\b/);
  assert.doesNotMatch(tone("changed"), /primary|success/);
});

test("a tile filter narrows the Structured list", () => {
  assert.deepEqual(
    ui.filterStructured(structured, "changed").map((e) => e.kind),
    ["flow", "setting"],
  );
});

test("marks: changed on both sides, added after, removed before", () => {
  const marks = [
    { elementId: "a", change: "added", side: "after" },
    { elementId: "b", change: "changed", side: "after" },
    { elementId: "c", change: "removed", side: "before" },
  ];
  assert.deepEqual(
    ui.marksForSide(marks, "before").map((m) => m.elementId),
    ["b", "c"],
  );
  assert.deepEqual(
    ui.marksForSide(marks, "after").map((m) => m.elementId),
    ["a", "b"],
  );
});

test("the compare link round-trips through the address", () => {
  const pair = { from: FROM, to: TO };
  assert.equal(ui.formatComparePair(pair), `${FROM}..${TO}`);
  assert.deepEqual(ui.parseComparePair(`${FROM}..${TO}`), pair);
  assert.equal(ui.parseComparePair(`${FROM}..nope`), null);
  assert.equal(ui.parseComparePair(`${FROM}..${TO}..${TO}`), null);
  assert.deepEqual(ui.swapPair(pair), { from: TO, to: FROM });
  ui.setManagedRoutes(true);
  const hash = ui.compareHash(DOC, pair);
  assert.equal(hash, `#m/doc/${DOC}&compare=${FROM}..${TO}`);
  const route = ui.parseRoute(hash);
  assert.equal(route.kind, "doc");
  assert.deepEqual(route.compare, pair);
  assert.equal(ui.toHash(route), hash);
  assert.equal(ui.parseRoute(`#m/doc/${DOC}&compare=bad`).compare, undefined);
  ui.setManagedRoutes(false);
});

test("J moves forward and K back through the changes, stopping at the ends", () => {
  let at = -1;
  const order = [];
  for (const delta of [1, 1, 1, 1, 1, -1, -1, -1, -1, -1]) {
    at = ui.stepChange(at, delta, 3);
    order.push(at);
  }
  assert.deepEqual(order, [0, 1, 2, 2, 2, 1, 0, 0, 0, 0]);
  assert.equal(ui.stepChange(-1, -1, 3), 2, "K first lands on the last change");
  assert.equal(ui.stepChange(-1, 1, 0), -1);
});

test("J and K are keys only when nothing is being typed", () => {
  const press = (key, extra = {}) =>
    ui.stepForKey({
      key,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      target: { tagName: "DIV" },
      ...extra,
    });
  assert.equal(press("j"), 1);
  assert.equal(press("K"), -1);
  assert.equal(press("x"), null);
  assert.equal(press("j", { ctrlKey: true }), null);
  assert.equal(press("j", { target: { tagName: "INPUT" } }), null);
  assert.equal(
    press("j", { target: { tagName: "DIV", isContentEditable: true } }),
    null,
  );
});

test("the response parser accepts the contract shape and refuses extras", () => {
  const body = {
    fromRevisionId: FROM,
    toRevisionId: TO,
    semanticStatus: "available",
    summary: {
      added: 1,
      changed: 0,
      removed: 0,
      linesAdded: 1,
      linesRemoved: 0,
      resolvedThreads: 0,
    },
    structured: [structured[1]],
    structuredTruncated: false,
    hunks,
    hunksTruncated: false,
    visual: {
      before: FROM,
      after: TO,
      marks: [{ elementId: "n1", change: "added", side: "after" }],
    },
    resolvedThreads: [],
  };
  assert.equal(
    ui.parseHistoryCompare(body).structured[0].label,
    "Node API added",
  );
  assert.throws(() => ui.parseHistoryCompare({ ...body, extra: 1 }));
  assert.throws(() =>
    ui.parseHistoryCompare({
      ...body,
      summary: { ...body.summary, added: -1 },
    }),
  );
});

test("the revision preview uses the reproduction wording (DG-77 step 3)", () => {
  const text = ui.PREVIEW_LABELS.pinned(1);
  assert.match(text, /today's renderer/);
  assert.match(text, /exact YAML/);
  assert.match(text, /not from today's content/);
});

test("changed entries render from kind, name and fields, one row per entry", () => {
  const entries = [
    {
      kind: "flow",
      change: "changed",
      id: "f1",
      name: "app -> store",
      label: "server wording is not used",
      fields: [{ name: "label", before: "Ingest", after: "Load" }],
    },
    {
      kind: "node",
      change: "changed",
      id: "n1",
      name: "Billing",
      label: "server wording is not used",
      fields: [{ name: "ref", before: "catalog/a", after: "catalog/b" }],
    },
    {
      kind: "setting",
      change: "changed",
      id: null,
      name: "direction",
      label: "server wording is not used",
      fields: [{ name: "direction", before: "LR", after: "TB" }],
    },
    {
      kind: "node",
      change: "changed",
      id: "n2",
      name: "API",
      label: "x",
      fields: [
        { name: "title", before: "A", after: "B" },
        { name: "status", before: null, after: "live" },
      ],
    },
  ];
  assert.deepEqual(ui.structuredLines(entries[0]), [
    "Flow label changed: Ingest → Load",
  ]);
  assert.deepEqual(ui.structuredLines(entries[1]), [
    "Reference Billing changed: catalog/a → catalog/b",
  ]);
  assert.deepEqual(ui.structuredLines(entries[2]), [
    "Setting direction changed: LR → TB",
  ]);
  assert.equal(ui.structuredLines(entries[3]).length, 2);
  const html = renderToStaticMarkup(
    h(ui.StructuredTab, {
      structured: entries,
      filter: null,
      onFilter() {},
      available: true,
      truncated: false,
      current: -1,
    }),
  );
  assert.match(html, /Flow label changed: Ingest → Load/);
  assert.match(html, /Reference Billing changed: catalog\/a → catalog\/b/);
  assert.match(html, /Setting direction changed: LR → TB/);
  assert.doesNotMatch(html, /server wording is not used/);
  assert.equal((html.match(/data-change-item/g) ?? []).length, 4);
});
