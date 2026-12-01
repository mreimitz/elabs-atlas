/**
 * DG-482: what the search modal lists, from the ranked answer (RS-38 contracts 3 and 4): its
 * kind tabs with counts, its sections for every stage of the ladder, Recent and Actions, the
 * wrapping selection, the part walk, the Enter hint and the key hints. The answers are shaped
 * like `tests/fixtures/search/cases.json` documents (d01 Hybrid architecture, d04 the
 * sovereign pitch, d03 the lakehouse diagram, d10 a product) and the server's `SearchPage`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const model = (
  await runnerImport(`${root}/src/shell/search-modal/model.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const range = (start, end) => ({ start, end });
const part = (type, id, label, extra = {}) => ({
  type,
  id,
  label,
  labelRanges: [],
  link: `#m/doc/x&focus=${id}`,
  ...extra,
});
const hit = (id, kind, title, tier, extra = {}) => ({
  id,
  title,
  kind,
  folderId: null,
  source: "publication",
  titleMatch: tier <= 1,
  titleRanges: [],
  matches: [],
  tier,
  state: "published",
  ...extra,
});
const answer = (items, extra = {}) => ({ items, nextCursor: null, ...extra });
const comment = (threadId, extra = {}) => ({
  threadId,
  entryId: `${threadId}-e`,
  documentId: "d01",
  documentTitle: "Hybrid architecture",
  documentKind: "doc",
  anchorLabel: null,
  status: "open",
  author: null,
  snippet: "disaster recovery?",
  createdAt: "2026-11-20T09:00:00Z",
  ...extra,
});
const ids = (section) => section.rows.map((row) => row.key);

// The answer of "disaster recovery" (stage all): a titled hit, then text hits, a catalog entry,
// a comment.
const dr = answer(
  [
    hit("d01", "doc", "Hybrid architecture", 0, { state: "published" }),
    hit("d06", "doc", "Hybrid architecture", 3, {
      state: "copy",
      parts: [
        part("section", "s-dr", "Disaster recovery", {
          snippet: { text: "rehearsed every quarter", ranges: [range(0, 8)] },
        }),
        part("section", "s-plan", "Plan"),
      ],
      more: 1,
    }),
    hit("d04", "story", "Customer pitch: sovereign cloud", 3, {
      parts: [part("slide", "s-promise", "The promise")],
    }),
    hit("c1", "catalog-entry", "Disaster vault", 1),
    hit("d03", "diagram", "Lakehouse on AWS", 2, {
      parts: [part("flow", "salesforce -> s3-landing", "nightly batch load")],
    }),
  ],
  {
    stage: "all",
    comments: [comment("t1")],
    counts: {
      all: 5,
      byKind: { doc: 2, story: 1, "catalog-entry": 1, diagram: 1 },
    },
  },
);

test("tabs: All first, then only the kinds the answer holds, in the contract's order", () => {
  const tabs = model.tabsOf(dr);
  const ids = tabs.map((tab) => tab.id);
  assert.deepEqual(
    ids,
    ["all", "doc", "diagram", "story", "catalog-entry", "comment"],
    "every kind with hits has its tab, in the contract's order",
  );
  const byId = Object.fromEntries(tabs.map((tab) => [tab.id, tab]));
  assert.equal(byId.all.count, 6, "All counts the comment too");
  assert.equal(byId.doc.count, 2);
  assert.equal(byId.comment.count, 1);
  assert.ok(
    tabs.every((tab) => tab.id === "all" || tab.count > 0),
    "a kind without hits has no tab",
  );
  assert.equal(byId.component, undefined);
  assert.equal(byId.doc.label, "Documents");
});

test("tabs: no answer yet lists All only", () => {
  assert.deepEqual(
    model.tabsOf(null).map((tab) => tab.id),
    ["all"],
  );
});

test("tabs: a capped answer reads 1,000+ on a tab at the bound", () => {
  const capped = answer([hit("d01", "doc", "A", 0)], {
    stage: "all",
    capped: true,
    counts: { all: 1000, byKind: { doc: 1000, diagram: 12 } },
  });
  const byId = Object.fromEntries(
    model.tabsOf(capped).map((tab) => [tab.id, tab]),
  );
  assert.equal(byId.all.shown, "1,000+");
  assert.equal(byId.doc.shown, "1,000+");
  assert.equal(byId.diagram.shown, "12");
});

test("All: titles and headings, the text, then the catalog, then comments", () => {
  const sections = model.sectionsOf(dr, "all");
  assert.deepEqual(
    sections.map((section) => [section.id, section.label, section.count]),
    [
      ["titles", "Titles and headings", 2],
      ["text", "In the text", 2],
      ["catalog", "Catalog", 1],
      ["comments", "Comments", 1],
    ],
  );
  assert.deepEqual(ids(sections[0]), ["hit:d01", "hit:d03"]);
  assert.deepEqual(ids(sections[1]), ["hit:d06", "hit:d04"]);
  assert.deepEqual(ids(sections[2]), ["hit:c1"]);
  assert.deepEqual(ids(sections[3]), ["comment:t1"]);
});

test('"warehouse": a catalog row never sits above an asset row', () => {
  const sections = model.sectionsOf(
    answer(
      [
        hit("c2", "catalog-entry", "Snowflake warehouse", 0),
        hit("d03", "diagram", "Lakehouse on AWS", 2),
      ],
      { stage: "all" },
    ),
    "all",
  );
  const flat = sections.flatMap((section) => section.rows.map((r) => r.key));
  assert.deepEqual(flat, ["hit:d03", "hit:c2"]);
});

test("a kind tab lists that kind's hits only, in the answer's order; no request is needed", () => {
  const docs = model.sectionsOf(dr, "doc");
  assert.deepEqual(
    docs.flatMap((section) => ids(section)),
    ["hit:d01", "hit:d06"],
  );
  assert.deepEqual(
    model.sectionsOf(dr, "catalog-entry").map((section) => section.id),
    ["catalog"],
  );
  const comments = model.sectionsOf(dr, "comment");
  assert.deepEqual(
    comments.map((section) => [section.id, ids(section)]),
    [["comments", ["comment:t1"]]],
  );
  assert.deepEqual(model.sectionsOf(dr, "component"), []);
});

test("stage infix: fragments are one section named so", () => {
  const sections = model.sectionsOf(
    answer([hit("d09", "doc", "Reference architectures", 5)], {
      stage: "infix",
    }),
    "all",
  );
  assert.deepEqual(
    sections.map((section) => [section.id, section.label]),
    [["fragments", "Fragments"]],
  );
});

test("stage any: closest matches in one section, missing words kept on the row", () => {
  const sections = model.sectionsOf(
    answer([hit("d07", "doc", "Plan", 4, { missing: ["zebrafinch"] })], {
      stage: "any",
    }),
    "all",
  );
  assert.deepEqual(
    sections.map((section) => section.label),
    ["Closest matches"],
  );
  assert.deepEqual(sections[0].rows[0].hit.missing, ["zebrafinch"]);
});

test("stage corrected: the sections are the ordinary ones, the notice names the word", () => {
  const corrected = answer([hit("d01", "doc", "Sovereign deployment", 0)], {
    stage: "corrected",
    corrected: "sovereign",
  });
  assert.deepEqual(
    model.sectionsOf(corrected, "all").map((section) => section.id),
    ["titles"],
  );
  assert.deepEqual(model.noticeOf(corrected, "soverign"), {
    kind: "corrected",
    word: "sovereign",
    typed: "soverign",
  });
});

test("stage none: no section, an empty state with the typed words", () => {
  const none = answer([], { stage: "none", counts: { all: 0, byKind: {} } });
  assert.deepEqual(model.sectionsOf(none, "all"), []);
  assert.deepEqual(model.emptyOf(none, "  zebra  ", { filtered: false }), {
    typed: "zebra",
    filtered: false,
  });
  assert.deepEqual(model.emptyOf(none, "zebra", { filtered: true }), {
    typed: "zebra",
    filtered: true,
  });
  assert.equal(model.emptyOf(dr, "disaster", { filtered: false }), null);
  assert.equal(model.statusOf(none, "zebra"), "No results");
});

test("one notice at a time: partial, then corrected, any, capped", () => {
  assert.equal(model.noticeOf(dr, "disaster recovery"), null);
  assert.equal(model.noticeOf(answer([], { stage: "any" }), "a b").kind, "any");
  assert.equal(
    model.noticeOf(
      answer([], { stage: "any", capped: true, partial: true }),
      "a b",
    ).kind,
    "partial",
  );
  assert.equal(
    model.noticeOf(
      answer([], { stage: "corrected", corrected: "x", capped: true }),
      "y",
    ).kind,
    "corrected",
  );
  assert.equal(
    model.noticeOf(answer([hit("a", "doc", "A", 0)], { capped: true }), "a")
      .kind,
    "capped",
  );
});

test("status text: the count of the shown tab, or no results", () => {
  assert.equal(model.statusOf(dr, "disaster", "all"), "6 results");
  assert.equal(model.statusOf(dr, "disaster", "story"), "1 result");
  assert.equal(model.statusOf(null, "disaster"), "");
});

test("Recent: the recent assets, then the actions; nothing else", () => {
  const sections = model.recentSections(
    [
      { id: "d01", title: "Hybrid architecture", kind: "doc" },
      { id: "d04", title: "Customer pitch", kind: "story" },
    ],
    [{ id: "action:settings", title: "Settings" }],
  );
  assert.deepEqual(
    sections.map((section) => [section.id, section.label, ids(section)]),
    [
      ["recent", "Recent", ["recent:d01", "recent:d04"]],
      ["actions", "Actions", ["action:action:settings"]],
    ],
  );
  const none = model.recentSections([], []);
  assert.deepEqual(none, []);
});

test("Recent shows at most five assets and four actions", () => {
  const recent = Array.from({ length: 9 }, (_, n) => ({
    id: `r${n}`,
    title: `Asset ${n}`,
    kind: "doc",
  }));
  const actions = Array.from({ length: 9 }, (_, n) => ({
    id: `a${n}`,
    title: `Action ${n}`,
  }));
  const sections = model.recentSections(recent, actions);
  assert.equal(sections[0].rows.length, 5);
  assert.equal(sections[1].rows.length, 4);
});

test("Actions after >: only the actions, filtered by the words after the >", () => {
  const actions = [
    { id: "new-diagram", title: "New diagram", keywords: ["create"] },
    { id: "settings", title: "Settings", keywords: ["preferences"] },
    { id: "theme", title: "Switch theme", keywords: ["dark", "light"] },
  ];
  assert.equal(model.actionQuery("> sett"), "sett");
  assert.equal(model.actionQuery(">"), "");
  assert.equal(model.actionQuery("sett"), null);
  assert.equal(model.actionQuery("  >x"), "x");
  const all = model.actionSections(actions, "");
  assert.deepEqual(all.map((s) => ids(s)).flat(), [
    "action:new-diagram",
    "action:settings",
    "action:theme",
  ]);
  const some = model.actionSections(actions, "pref");
  assert.deepEqual(some.map((s) => ids(s)).flat(), ["action:settings"]);
  assert.deepEqual(model.actionSections(actions, "zzz"), []);
});

test("selection wraps: Down from the last row goes to the first, Up from the first to the last", () => {
  const rows = [{}, {}, {}];
  assert.equal(model.nextSelection(rows, 0, "ArrowDown"), 1);
  assert.equal(model.nextSelection(rows, 2, "ArrowDown"), 0);
  assert.equal(model.nextSelection(rows, 0, "ArrowUp"), 2);
  assert.equal(model.nextSelection(rows, -1, "ArrowDown"), 0);
  assert.equal(model.nextSelection(rows, -1, "ArrowUp"), 2);
  assert.equal(model.nextSelection(rows, 1, "Home"), 0);
  assert.equal(model.nextSelection(rows, 1, "End"), 2);
  assert.equal(model.nextSelection([], 0, "ArrowDown"), -1);
  assert.equal(model.nextSelection(rows, 1, "x"), 1);
});

test("Alt+Up and Alt+Down walk the parts of the selected asset and wrap", () => {
  const h = dr.items[1];
  assert.equal(model.nextPart(h, 0, "down"), 1);
  assert.equal(model.nextPart(h, 1, "down"), 0);
  assert.equal(model.nextPart(h, 0, "up"), 1);
  assert.equal(model.nextPart(dr.items[0], 0, "down"), 0, "no parts: stays");
  assert.equal(model.nextPart(dr.items[2], 0, "down"), 0, "one part: stays");
});

test("Enter opens a part's link for tiers 2 to 5 and the document for tiers 0 and 1", () => {
  assert.equal(model.linkOf(dr.items[1], 0), "#m/doc/x&focus=s-dr");
  assert.equal(model.linkOf(dr.items[1], 1), "#m/doc/x&focus=s-plan");
  assert.equal(model.linkOf(dr.items[0], 0), "#m/doc/d01");
  assert.equal(
    model.linkOf(dr.items[3], 0),
    "#m/doc/c1",
    "tier 1: the document",
  );
  // A tier-3 hit whose answer holds no part (an old server): the document.
  assert.equal(model.linkOf(hit("d77", "doc", "No parts", 3), 0), "#m/doc/d77");
});

test("the Enter hint says what Enter does for the selected row", () => {
  const row = (r) => ({ list: "answer", row: r });
  const hitRow = (h) => ({ type: "hit", key: `hit:${h.id}`, hit: h });
  assert.equal(model.enterHint(row(hitRow(dr.items[1]))), "open at match");
  assert.equal(model.enterHint(row(hitRow(dr.items[0]))), "open");
  assert.equal(
    model.enterHint(row({ type: "comment", key: "comment:t1", comment: {} })),
    "open",
  );
  assert.equal(
    model.enterHint({
      list: "recent",
      row: { type: "recent", key: "recent:d01", item: {} },
    }),
    "open",
  );
  assert.equal(
    model.enterHint({
      list: "actions",
      row: { type: "action", key: "action:x", action: {} },
    }),
    "run",
  );
  assert.equal(model.enterHint({ list: "empty" }), null);
});

test("key hints show only the keys that apply", () => {
  const hitRow = (h) => ({ type: "hit", key: `hit:${h.id}`, hit: h });
  const labels = (hints) => hints.map((h) => h.label);
  // A content hit with two parts and an editable kind.
  const full = model.keyHints({
    list: "answer",
    rows: 5,
    row: hitRow(dr.items[1]),
  });
  assert.deepEqual(labels(full), [
    "move",
    "open at match",
    "edit",
    "match inside",
    "close",
  ]);
  assert.deepEqual(full[0].keys, ["↑", "↓"]);
  assert.deepEqual(full[2].keys, ["Mod", "↵"]);
  assert.deepEqual(full[3].keys, ["Alt", "↑", "↓"]);
  // A title hit of a catalog entry: no edit, no part walk.
  assert.deepEqual(
    labels(
      model.keyHints({ list: "answer", rows: 5, row: hitRow(dr.items[3]) }),
    ),
    ["move", "open", "close"],
  );
  // One row: nothing to move through.
  assert.deepEqual(
    labels(
      model.keyHints({ list: "answer", rows: 1, row: hitRow(dr.items[2]) }),
    ),
    ["open at match", "edit", "close"],
  );
  // Actions run; Recent opens; an empty list only closes.
  assert.deepEqual(
    labels(
      model.keyHints({
        list: "actions",
        rows: 3,
        row: { type: "action", key: "a", action: {} },
      }),
    ),
    ["move", "run", "close"],
  );
  assert.deepEqual(labels(model.keyHints({ list: "empty", rows: 0 })), [
    "close",
  ]);
});

test("a row is editable when it is a document, diagram, component, story or product hit", () => {
  assert.equal(model.canEdit(dr.items[0]), true);
  assert.equal(model.canEdit(dr.items[2]), true);
  assert.equal(model.canEdit(dr.items[3]), false);
});

test("joinRanges joins ranges that only whitespace separates, and nothing else", () => {
  assert.deepEqual(
    model.joinRanges("sovereign data platform", [range(0, 9), range(10, 14)]),
    [{ start: 0, end: 14 }],
  );
  assert.deepEqual(
    model.joinRanges("sovereign, data", [range(0, 9), range(11, 15)]),
    [range(0, 9), range(11, 15)],
  );
  assert.deepEqual(model.joinRanges("abc", [range(2, 2), range(0, 1)]), [
    range(0, 1),
  ]);
});

test("referenceLine writes the picker's directive by kind, none for the catalog", () => {
  assert.equal(
    model.referenceLine({ id: "d1", kind: "doc" }),
    '::include{ref="ws/d1"}',
  );
  assert.equal(
    model.referenceLine({ id: "d2", kind: "diagram" }),
    '::diagram{ref="ws/d2"}',
  );
  assert.equal(
    model.referenceLine({ id: "p", kind: "product" }),
    '::product{ref="ws/p"}',
  );
  assert.equal(model.referenceLine({ id: "c", kind: "catalog-entry" }), null);
});

test("outlineOf shows at most eight parts and counts the rest, the answer's own more included", () => {
  const parts = Array.from({ length: 10 }, (_, i) =>
    part("section", `s${i}`, `S${i}`),
  );
  const outline = model.outlineOf({
    ...hit("a", "doc", "A", 3),
    parts,
    more: 2,
  });
  assert.equal(outline.parts.length, 8);
  assert.equal(outline.hidden, 4);
});

test("figureOf: the slide picture only for a story's slide; a scene or any other part is a sheet", () => {
  assert.equal(model.figureOf("story", { type: "slide" }), "slide");
  assert.equal(model.figureOf("story", { type: "scene" }), "sheet");
  assert.equal(model.figureOf("story", { type: "route" }), "sheet");
  assert.equal(model.figureOf("doc", { type: "slide" }), "sheet");
});

test("idEvidence: a part matched only by its id shows the id; a marked part shows none", () => {
  const range = [{ start: 0, end: 1 }];
  assert.equal(
    model.idEvidence({ id: "e2eglacierledger", labelRanges: [] }),
    "e2eglacierledger",
  );
  assert.equal(model.idEvidence({ id: null, labelRanges: [] }), null);
  assert.equal(
    model.idEvidence({ id: "Ledger", label: "Ledger", labelRanges: [] }),
    null,
    "an id that is the shown label adds nothing",
  );
  assert.equal(
    model.idEvidence({ id: "e2e-ledger", label: "Ledger", labelRanges: [] }),
    "e2e-ledger",
  );
  assert.equal(model.idEvidence({ id: "a", labelRanges: range }), null);
  assert.equal(
    model.idEvidence({ id: "a", labelRanges: [], snippet: { ranges: range } }),
    null,
  );
  assert.equal(
    model.idEvidence({ id: "a", labelRanges: [], snippet: { ranges: [] } }),
    "a",
  );
});

test("isSearching: no answer yet, or the next one slow while an older one is drawn", () => {
  assert.equal(model.isSearching(true, false, false), true);
  assert.equal(model.isSearching(true, true, true), true, "stale answer, slow");
  assert.equal(
    model.isSearching(true, true, false),
    false,
    "stale answer, still quick: no flicker",
  );
  assert.equal(model.isSearching(false, true, true), false);
});
