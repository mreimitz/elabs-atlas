/**
 * DG-77 and DG-213 history UI: autosave sessions collapse by kind (display only), the timeline
 * is cut into days, a 250-entry history pages without loss, the filter and search reach the
 * server's query, the compare bar keeps two ticks, the client rejects a malformed page, and
 * invalid historical YAML shows its diagnostics instead of crashing the preview.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { revision } from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/managed-history-entry.ts`, {
    root,
  })
).module;

const T0 = Date.parse("2026-10-01T09:00:00.000Z");
const MIN = 60_000;
const ME = "11111111-1111-4111-8111-111111111111";
const YOU = "22222222-2222-4222-8222-222222222222";
const DOC = "33333333-3333-4333-8333-333333333333";
let serial = 0;
const id = () =>
  `44444444-4444-4444-8444-${String(++serial).padStart(12, "0")}`;
/** UTC days keep the day tests independent of the machine's time zone. */
const utcDay = (iso) => iso.slice(0, 10);

/** A history entry (DG-212 `HistoryEntry`) `minutes` before T0; an autosave unless overridden. */
function rev(minutes, overrides = {}) {
  return {
    id: id(),
    documentId: DOC,
    parentRevisionId: null,
    restoredFromRevisionId: null,
    actorId: ME,
    createdAt: new Date(T0 - minutes * MIN).toISOString(),
    kind: "autosave",
    summary: ui.AUTOSAVE_SUMMARY,
    summaryEdited: false,
    digest: null,
    valid: true,
    contentHash: `sha256:${"a".repeat(64)}`,
    publications: [],
    resolvedThreadCount: 0,
    orphanedThreadCount: 0,
    ...overrides,
  };
}

const shape = (entries) =>
  entries.map((e) => (e.kind === "group" ? `g${e.revisions.length}` : "r"));

test("consecutive autosaves by one author group; the rest stay standalone", () => {
  const head = rev(0);
  const list = [
    head, // current draft: never grouped
    rev(1),
    rev(2),
    rev(3),
    rev(4, { actorId: YOU }), // another author breaks the run
    rev(5, { actorId: YOU }),
    rev(6, { kind: "edit", summary: "Tidied the layout" }), // explicit summary
    rev(7),
    rev(8, { kind: "restore", restoredFromRevisionId: head.id }), // restore
    rev(100), // alone after a gap
  ];
  const entries = ui.groupRevisions(list, head.id);
  assert.deepEqual(shape(entries), ["r", "g3", "g2", "r", "r", "r", "r"]);
  const flat = entries.flatMap((e) =>
    e.kind === "group" ? e.revisions : [e.revision],
  );
  assert.deepEqual(
    flat.map((r) => r.id),
    list.map((r) => r.id),
    "grouping neither drops nor reorders a revision",
  );
  const group = entries[1];
  assert.equal(group.newestAt, list[1].createdAt);
  assert.equal(group.oldestAt, list[3].createdAt);
  assert.equal(group.id, `group-${list[1].id}`);
});

test("DG-213: sessions collapse by kind, never by summary; published and invalid stay rows", () => {
  const list = [
    // An edit that happens to read like an autosave is not one.
    rev(1, { kind: "edit" }),
    rev(2, { kind: "edit" }),
    // An autosave whose summary was edited afterwards still is one.
    rev(3, { summary: "Renamed the checkout flow", summaryEdited: true }),
    rev(4),
    rev(5, { publications: [{ id: id(), number: 1 }] }), // published: own row
    rev(6),
    rev(7, { valid: false }), // has problems: own row
    rev(8, { kind: "mcp", summary: ui.AUTOSAVE_SUMMARY }),
    rev(9, { kind: "import" }),
  ];
  assert.deepEqual(shape(ui.groupRevisions(list, null)), [
    "r",
    "r",
    "g2",
    "r",
    "r",
    "r",
    "r",
    "r",
  ]);
});

test("a gap longer than the session window splits a run", () => {
  const list = [rev(0), rev(1), rev(2), rev(120), rev(121)];
  const entries = ui.groupRevisions(list, null);
  assert.deepEqual(
    entries.map((e) => (e.kind === "group" ? e.revisions.length : 1)),
    [3, 2],
  );
});

test("DG-213: the timeline is cut into days, newest first, and a session never spans two", () => {
  // T0 is 09:00 UTC: 8 h 59 min before is 00:01 the same day, 9 h 01 min before is the day before.
  const list = [
    rev(0, { kind: "edit" }),
    rev(538), // 00:02
    rev(539), // 00:01
    rev(541), // 23:59 the day before: within the window, but another day
    rev(542),
    rev(60 * 24 * 3, { kind: "edit" }),
  ];
  const days = ui.groupByDay(list, list[0].id, ui.SESSION_WINDOW_MS, utcDay);
  assert.deepEqual(
    days.map((d) => [d.day, shape(d.entries)]),
    [
      ["2026-10-01", ["r", "g2"]],
      ["2026-09-30", ["g2"]],
      ["2026-09-28", ["r"]],
    ],
  );
  assert.equal(
    days.flatMap((d) => d.entries).length,
    ui.groupRevisions(list, list[0].id, ui.SESSION_WINDOW_MS, utcDay).length,
    "days only cut the timeline; they add and drop nothing",
  );
  assert.equal(ui.localDayKey("2026-10-01T12:00:00"), "2026-10-01");
});

test("DG-213: day headers say Today and Yesterday, then the date", () => {
  const now = new Date(2026, 9, 26, 12, 0);
  assert.equal(ui.dayLabel("2026-10-26", now), "Today");
  assert.equal(ui.dayLabel("2026-10-25", now), "Yesterday");
  const older = ui.dayLabel("2026-10-20", now);
  assert.notEqual(older, "Today");
  assert.match(older, /20/);
});

test("a 250-revision history pages through to the end with every revision once", async () => {
  const all = Array.from({ length: 250 }, (_, i) => rev(i * 2));
  const calls = [];
  const pager = ui.createPager(async (cursor) => {
    const start = cursor ? Number(cursor) : 0;
    calls.push(start);
    const end = start + ui.REVISION_PAGE_LIMIT;
    return {
      items: all.slice(start, end),
      nextCursor: end < all.length ? String(end) : null,
    };
  });
  await pager.load();
  let guard = 0;
  while (pager.store.get().cursor && guard++ < 100) await pager.load(true);
  const state = pager.store.get();
  assert.equal(ui.REVISION_PAGE_LIMIT, 50, "DG-213 pages 50 entries at a time");
  assert.equal(state.items.length, 250);
  assert.equal(new Set(state.items.map((r) => r.id)).size, 250);
  assert.equal(state.cursor, null);
  assert.equal(calls.length, Math.ceil(250 / ui.REVISION_PAGE_LIMIT));
  const entries = ui.groupRevisions(state.items, state.items[0].id);
  const count = entries.reduce(
    (n, e) => n + (e.kind === "group" ? e.revisions.length : 1),
    0,
  );
  assert.equal(count, 250, "grouping keeps every loaded revision reachable");
});

// ── DG-213: filters and search reach the server ─────────────────────────────────────────

/** A fetch double that records each request and answers from `respond`. */
function recorder(respond) {
  const calls = [];
  const fetcher = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    const { status = 200, body } = await respond(String(url), init, calls);
    return new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  };
  return { calls, fetcher };
}

test("DG-213: the filter, the search and the cursor are sent as the history query", async () => {
  assert.equal(ui.historyQuery({}), "limit=50");
  assert.equal(
    ui.historyQuery({ filter: "all", q: "   " }),
    "limit=50",
    "All and an empty search add nothing",
  );
  assert.equal(
    ui.historyQuery({ cursor: "abc", filter: "published" }),
    "cursor=abc&limit=50&filter=published",
  );
  for (const filter of ["published", "comments", "mine"])
    assert.match(ui.historyQuery({ filter }), new RegExp(`filter=${filter}`));
  assert.equal(ui.historySearchText("  check\u0007out\n "), "check out");
  assert.equal(ui.historySearchText("x".repeat(300)).length, 200);

  const page = { items: [rev(1)], nextCursor: "next" };
  const { calls, fetcher } = recorder(() => ({ body: page }));
  const client = ui.createHistoryClient(fetcher);
  const result = await client.list(DOC, {
    filter: "comments",
    q: " checkout ",
    cursor: "c1",
  });
  assert.equal(
    calls[0].url,
    `/api/v1/documents/${DOC}/history?cursor=c1&limit=50&filter=comments&q=checkout`,
  );
  assert.equal(calls[0].init.cache, "no-store");
  assert.equal(result.nextCursor, "next");
  assert.equal(result.items[0].id, page.items[0].id);
});

test("DG-213: the client accepts only the closed history shape", () => {
  const good = rev(1, {
    digest: {
      version: 1,
      added: 1,
      changed: 0,
      removed: 0,
      items: [{ kind: "node", change: "added", id: "api", name: "API" }],
      headings: [],
      truncated: false,
    },
  });
  assert.equal(ui.parseHistoryEntry(good).id, good.id);
  assert.deepEqual(ui.parseHistoryPage({ items: [good], nextCursor: null }), {
    items: [ui.parseHistoryEntry(good)],
    nextCursor: null,
  });
  const bad = [
    { ...good, extra: true },
    { ...good, kind: "draft" },
    { ...good, resolvedThreadCount: -1 },
    { ...good, publications: [{ id: id(), number: 0 }] },
    { ...good, digest: { ...good.digest, version: 2 } },
    { ...good, id: "not-a-uuid" },
  ];
  for (const value of bad)
    assert.throws(
      () => ui.parseHistoryEntry(value),
      undefined,
      JSON.stringify(value),
    );
  // DG-213: the additive author and edit flag; an author must be the entry's actor.
  const named = {
    ...good,
    author: { id: good.actorId, displayName: "Ann", markerColor: 2 },
    canEditSummary: false,
  };
  assert.deepEqual(ui.parseHistoryEntry(named).author, named.author);
  assert.equal(ui.parseHistoryEntry(named).canEditSummary, false);
  assert.equal(ui.parseHistoryEntry({ ...good, author: null }).author, null);
  assert.equal("author" in ui.parseHistoryEntry(good), false);
  for (const value of [
    { ...named, author: { ...named.author, id: id() } },
    { ...named, author: { ...named.author, markerColor: 6 } },
    { ...named, author: { ...named.author, email: "a@b" } },
    { ...named, canEditSummary: "yes" },
  ])
    assert.throws(
      () => ui.parseHistoryEntry(value),
      undefined,
      JSON.stringify(value),
    );
  assert.throws(() => ui.parseHistoryPage({ items: [good] }));
  assert.throws(() =>
    ui.parseHistoryPage({
      items: Array.from({ length: 101 }, () => good),
      nextCursor: null,
    }),
  );
});

test("DG-213: a malformed page, a refusal and a lost network become managed errors", async () => {
  const malformed = ui.createHistoryClient(
    recorder(() => ({ body: { items: [{ id: "x" }], nextCursor: null } }))
      .fetcher,
  );
  await assert.rejects(malformed.list(DOC), (error) => {
    assert.ok(error instanceof ui.ManagedApiError);
    assert.equal(error.code, "invalid-response");
    return true;
  });
  const refused = ui.createHistoryClient(
    recorder(() => ({
      status: 403,
      body: { error: "Not allowed", code: "forbidden", requestId: "r1" },
    })).fetcher,
  );
  await assert.rejects(refused.list(DOC), (error) => {
    assert.equal(error.status, 403);
    assert.equal(error.code, "forbidden");
    return true;
  });
  const offline = ui.createHistoryClient(async () => {
    throw new TypeError("Failed to fetch");
  });
  await assert.rejects(offline.list(DOC), (error) => {
    assert.equal(error.code, "network");
    return true;
  });
});

test("DG-213: a summary edit sends PATCH with the CSRF token and retries once on csrf-invalid", async () => {
  const saved = rev(1, { summary: "Checkout flow", summaryEdited: true });
  const token = "t".repeat(40);
  let refusedOnce = false;
  const { calls, fetcher } = recorder((url, init) => {
    if (url === "/api/auth/csrf") return { body: { token } };
    if (!refusedOnce) {
      refusedOnce = true;
      return {
        status: 403,
        body: { error: "Stale", code: "csrf-invalid", requestId: "r2" },
      };
    }
    assert.equal(init.method, "PATCH");
    return { body: saved };
  });
  const client = ui.createHistoryClient(fetcher);
  const result = await client.editSummary(DOC, saved.id, "Checkout flow");
  assert.equal(result.summary, "Checkout flow");
  const patches = calls.filter((c) => c.init.method === "PATCH");
  assert.equal(patches.length, 2);
  assert.equal(patches[1].url, `/api/v1/documents/${DOC}/history/${saved.id}`);
  assert.equal(patches[1].init.headers["X-CSRF-Token"], token);
  assert.deepEqual(JSON.parse(patches[1].init.body), {
    summary: "Checkout flow",
  });
  assert.equal(calls.filter((c) => c.url === "/api/auth/csrf").length, 2);
});

// ── DG-213: compare selection ───────────────────────────────────────────────────────────

test("DG-213: two ticks are kept; a third tick replaces the oldest; unticking removes one", () => {
  let ticks = [];
  ticks = ui.tickSelection(ticks, "a", true);
  ticks = ui.tickSelection(ticks, "b", true);
  assert.deepEqual(ticks, ["a", "b"]);
  ticks = ui.tickSelection(ticks, "c", true);
  assert.deepEqual(ticks, ["b", "c"], "the third tick drops the oldest tick");
  ticks = ui.tickSelection(ticks, "b", true);
  assert.deepEqual(
    ticks,
    ["c", "b"],
    "ticking again refreshes, never duplicates",
  );
  ticks = ui.tickSelection(ticks, "c", false);
  assert.deepEqual(ticks, ["b"]);
  assert.deepEqual(ui.tickSelection(ticks, "z", false), ["b"]);
});

test("DG-213: the older version is compared from, the newer to; Swap flips them", () => {
  const newer = { id: "n", createdAt: "2026-10-02T10:00:00.000Z", index: 0 };
  const older = { id: "o", createdAt: "2026-10-01T10:00:00.000Z", index: 5 };
  assert.deepEqual(ui.comparePairOf(newer, older), { from: "o", to: "n" });
  assert.deepEqual(ui.comparePairOf(older, newer), { from: "o", to: "n" });
  assert.deepEqual(ui.comparePairOf(newer, older, true), {
    from: "n",
    to: "o",
  });
  const sameTime = { ...newer, id: "later-listed", index: 3 };
  assert.deepEqual(ui.comparePairOf(newer, sameTime), {
    from: "later-listed",
    to: "n",
  });
});

test("DG-213: the compare bar shows from one tick and enables Compare at two", () => {
  const props = (count) => ({
    count,
    fromLabel: count === 2 ? "1 Oct" : null,
    toLabel: count === 2 ? "2 Oct" : null,
    onCompare() {},
    onSwap() {},
  });
  assert.equal(renderToStaticMarkup(h(ui.CompareBar, props(0))), "");
  const one = renderToStaticMarkup(h(ui.CompareBar, props(1)));
  assert.match(one, /1 selected · tick one more/);
  assert.match(one, /data-slot="history-compare"[^>]*disabled/);
  const two = renderToStaticMarkup(h(ui.CompareBar, props(2)));
  assert.match(two, /2 selected/);
  assert.match(two, /From 1 Oct to 2 Oct/);
  assert.doesNotMatch(two, /data-slot="history-compare"[^>]*disabled/);
});

// ── DG-213: one entry ───────────────────────────────────────────────────────────────────

test("DG-213: digest chips, dots and change links read as the item specifies", () => {
  assert.deepEqual(ui.digestChips(null), []);
  const digest = {
    version: 1,
    added: 2,
    changed: 1,
    removed: 1,
    items: [
      { kind: "node", change: "added", id: "a", name: "A" },
      { kind: "node", change: "added", id: "b", name: "B" },
      { kind: "flow", change: "changed", id: "f", name: "F" },
      { kind: "figure", change: "removed", id: "g", name: "G" },
    ],
    headings: [],
    truncated: false,
  };
  assert.deepEqual(ui.digestChips(digest), [
    "+2 nodes",
    "1 flow changed",
    "−1 figure",
  ]);
  assert.deepEqual(ui.digestChips({ ...digest, added: 12, truncated: true }), [
    "+2 nodes",
    "1 flow changed",
    "−1 figure",
    "10 more",
  ]);
  assert.equal(ui.entryDot(rev(1, { valid: false }), true), "invalid");
  assert.equal(ui.entryDot(rev(1), true), "current");
  assert.equal(
    ui.entryDot(rev(1, { publications: [{ id: id(), number: 2 }] }), false),
    "published",
  );
  assert.equal(ui.entryDot(rev(1), false), "autosave");
  assert.equal(ui.entryDot(rev(1, { kind: "edit" }), false), "saved");
  assert.equal(ui.canOpenChange("diagram", digest.items[0]), true);
  assert.equal(ui.canOpenChange("diagram", digest.items[3]), false);
  assert.equal(ui.canOpenChange("doc", digest.items[0]), false);
  const heading = {
    kind: "heading",
    change: "changed",
    id: "scope",
    name: "Scope",
    heading: "Scope",
  };
  assert.equal(ui.canOpenChange("doc", heading), true);
  assert.equal(
    ui.canOpenChange("doc", { ...heading, change: "removed" }),
    false,
  );
  assert.equal(ui.canOpenChange("doc", { ...heading, id: null }), false);
  assert.equal(
    ui.canOpenChange("doc", { ...heading, kind: "paragraph", id: null }),
    false,
  );
});

function entryHtml(entry, overrides = {}) {
  return renderToStaticMarkup(
    h(
      ui.TimelineRoot,
      { variant: "plain" },
      h(ui.TimelineEntry, {
        entry,
        document: { id: DOC, kind: "diagram", ownerId: ME },
        current: false,
        subjectId: ME,
        expanded: true,
        onExpandedChange() {},
        checked: false,
        onCheckedChange() {},
        canEditSummary: true,
        onSummarySaved() {},
        onComparePrevious() {},
        onOpenElement() {},
        onCopyLink() {},
        ...overrides,
      }),
    ),
  );
}

test("DG-213: an entry shows its publication, resolved and orphaned threads and its chips", () => {
  const entry = rev(1, {
    kind: "edit",
    summary: "Checkout flow",
    publications: [{ id: id(), number: 1 }],
    resolvedThreadCount: 2,
    orphanedThreadCount: 2,
    parentRevisionId: id(),
    digest: {
      version: 1,
      added: 1,
      changed: 0,
      removed: 0,
      items: [{ kind: "node", change: "added", id: "api", name: "API" }],
      headings: [],
      truncated: false,
    },
  });
  const html = entryHtml(entry);
  assert.match(html, /data-slot="history-published"[^>]*>[^<]*Published as v1/);
  assert.match(html, /Resolved 2 comments/);
  assert.match(html, /2 threads lost their anchor/);
  assert.match(html, /\+1 node/);
  assert.match(html, /data-slot="history-compare-previous"/);
  assert.match(html, /data-slot="history-copy-link"/);
  assert.match(html, /data-slot="history-change-open"/);
  const single = entryHtml(
    rev(2, { orphanedThreadCount: 1, resolvedThreadCount: 1 }),
  );
  assert.match(single, /1 thread lost its anchor/);
  assert.match(single, /Resolved 1 comment</);
  assert.doesNotMatch(
    entryHtml(rev(3)),
    /history-published|history-resolved|history-orphaned/,
    "an entry without them shows none of the pills",
  );
  assert.doesNotMatch(html, /Pending/, "a plain timeline item has no status");
});

test("DG-557: a version Atlas wrote itself names Atlas, not the person it is saved as", () => {
  const saved = rev(1, { kind: "edit", summary: "Charts moved" });
  const owner = { id: saved.actorId, displayName: "Ann", markerColor: 2 };
  const entry = { ...saved, author: owner };
  const converted = { ...entry, converted: true };
  const document = { ownerId: owner.id, owner };
  assert.equal(ui.entryAuthor(entry, null, document), "Ann");
  assert.equal(ui.entryAuthor(entry, owner.id, document), "You");
  for (const reader of [null, owner.id])
    assert.equal(ui.entryAuthor(converted, reader, document), "Atlas");
  assert.match(entryHtml(converted), />Atlas</);
  assert.doesNotMatch(entryHtml(converted), />(Ann|You)</);
  assert.equal(ui.parseHistoryEntry(converted).converted, true);
  assert.equal("converted" in ui.parseHistoryEntry(entry), false);
  assert.throws(() => ui.parseHistoryEntry({ ...entry, converted: "yes" }));
});

test("DG-213: only a caller who may edit a summary sees the edit control", () => {
  const entry = rev(1, { kind: "edit", summary: "Checkout flow" });
  assert.match(entryHtml(entry), /data-slot="history-summary-edit"/);
  assert.doesNotMatch(
    entryHtml(entry, { canEditSummary: false }),
    /data-slot="history-summary-edit"/,
  );
});

test("DG-213: arrow keys, Home and End move between entries", () => {
  assert.equal(ui.nextNavIndex("ArrowDown", 0, 3), 1);
  assert.equal(ui.nextNavIndex("ArrowDown", 2, 3), 2);
  assert.equal(ui.nextNavIndex("ArrowUp", 0, 3), 0);
  assert.equal(ui.nextNavIndex("ArrowUp", 2, 3), 1);
  assert.equal(ui.nextNavIndex("Home", 2, 3), 0);
  assert.equal(ui.nextNavIndex("End", 0, 3), 2);
  assert.equal(ui.nextNavIndex("Enter", 0, 3), null);
  assert.equal(ui.nextNavIndex("ArrowDown", 0, 0), null);
});

test("DG-213: a history link opens the document on that version", () => {
  const rid = id();
  ui.setManagedRoutes(true);
  assert.equal(ui.historyHash(DOC, rid), `#m/doc/${DOC}&history=${rid}`);
  assert.equal(
    ui.historyUrl({ origin: "https://atlas.test", pathname: "/" }, DOC, rid),
    `https://atlas.test/#m/doc/${DOC}&history=${rid}`,
  );
  const route = ui.parseRoute(ui.historyHash(DOC, rid));
  assert.equal(route.kind, "doc");
  assert.equal(route.history, rid);
  assert.equal(ui.toHash(route), ui.historyHash(DOC, rid));
  assert.equal(ui.parseRoute(`#m/doc/${DOC}&history=nope`).history, undefined);
});

test("invalid historical YAML shows its diagnostics instead of a drawing", () => {
  const bad = revision({
    actorId: ME,
    createdAt: new Date(T0 - MIN).toISOString(),
    valid: false,
    yaml: "diagram: [unclosed\n  nodes: {",
    diagnostics: [{ severity: "error", message: "YAML could not be parsed" }],
  });
  const html = renderToStaticMarkup(
    h(ui.RevisionBody, { title: "Before", revision: bad }),
  );
  assert.match(html, /YAML could not be parsed/);
  assert.match(html, /cannot be drawn/);
});

// ── DG-146 step 7: a research bundle compared part by part ──────────────────────────────────

const TOPIC = [
  "---",
  "kind: research",
  "type: Research Topic",
  "title: Payments research",
  "status: active",
  "---",
  "# Scope {#scope}",
  "",
  "Topic words.",
  "",
  "",
].join("\n");
const bundlePart = (path, title, body) =>
  `::part{path="${path}"}\n---\ntitle: ${title}\n---\n${body}`;
const NOTE_BEFORE = bundlePart(
  "notes/interviews",
  "Interviews",
  "# Findings {#findings}\n\nOld findings.\n\n## Detail\n\nDetail words.\n\n",
);
const NOTE_AFTER = NOTE_BEFORE.replace("Old findings.", "New findings.");
const SOURCE = bundlePart(
  "sources/survey",
  "Survey",
  "# Survey\n\nSurvey words.\n\n",
);
const OUTPUT = bundlePart(
  "outputs/report",
  "Report",
  "# Report\n\nReport words.\n\n",
);
// A note changed, a source removed, an output added; the topic is unchanged.
const BEFORE = TOPIC + NOTE_BEFORE + SOURCE;
const AFTER = TOPIC + NOTE_AFTER + OUTPUT;

/** The server's whole-file diff of two texts ending in a newline (one hunk, every line). */
function wholeDiff(before, after, names = ["before.md", "after.md"]) {
  const lines = (text) =>
    text === "" ? [] : text.replace(/\n$/, "").split("\n");
  const [b, a] = [lines(before), lines(after)];
  const range = (n) => `${n ? 1 : 0},${n}`;
  return [
    `--- ${names[0]}`,
    `+++ ${names[1]}`,
    `@@ -${range(b.length)} +${range(a.length)} @@`,
    ...b.map((line) => `-${line}`),
    ...a.map((line) => `+${line}`),
    "",
  ].join("\n");
}
const documentCompare = (exactYamlDiff) => ({
  exactYamlDiff,
  changes: [{ kind: "metadata", path: "$", change: "changed" }],
  semanticStatus: "unavailable",
});

/** Every element of a React element tree, without calling components. */
function* elements(node) {
  if (Array.isArray(node)) {
    for (const child of node) yield* elements(child);
    return;
  }
  if (!node || typeof node !== "object" || !("props" in node)) return;
  yield node;
  yield* elements(node.props.children);
}
const findAll = (tree, test) => [...elements(tree)].filter(test);
const ofType = (tree, type) => findAll(tree, (node) => node.type === type);

const PARTS = ui.partDiff(BEFORE, AFTER);
/** The bundle compare view's tree (hook-free: called as a function, so its props can be read). */
function bundleView(
  picked,
  onPick = () => {},
  {
    announce = false,
    phone = false,
    parts = PARTS,
    whole = [BEFORE, AFTER],
  } = {},
) {
  const props = {
    parts,
    marks: ui.partDiffMarks(parts),
    whole: { before: whole[0], after: whole[1] },
    picked,
    announce,
    onPick,
    phone,
  };
  return {
    tree: ui.BundleCompare(props),
    html: renderToStaticMarkup(h(ui.BundleCompare, props)),
  };
}
/** What the diff editor shows: [before, after, language]. */
function shownDiff(tree) {
  const [diff, ...more] = ofType(tree, ui.YamlDiff);
  assert.equal(more.length, 0, "one diff editor");
  return [diff.props.before, diff.props.after, diff.props.language];
}
/** The diff editor's accessible name. */
const diffName = (tree) => ofType(tree, ui.YamlDiff)[0].props.label;
/** The polite status region's text ("" when empty); exactly one is mounted. */
function statusOf(html) {
  const found = [
    ...html.matchAll(
      /<span role="status" aria-live="polite" class="sr-only">([^<]*)<\/span>/g,
    ),
  ];
  assert.equal(found.length, 1, "one status region");
  return found[0][1];
}
/** The selected row's text up to its own label: no other row in between. */
const selectedRow = (label) =>
  new RegExp(
    `aria-selected="true"[^>]*>(?:(?!role="treeitem")[\\s\\S])*?>${label}<`,
  );
const wholeButtons = (tree) =>
  findAll(
    tree,
    (node) => node.props.children === ui.HISTORY_LABELS.wholeDocument,
  );
const MARKED = [
  ["changed", "Changed", "Interviews"],
  ["removed", "Removed", "Survey"],
  ["added", "Added", "Report"],
];

test("a bundle comparison shows the parts list with its marks beside the whole diff, nothing picked", () => {
  const html = renderToStaticMarkup(
    h(ui.CompareResult, {
      compare: documentCompare(wholeDiff(BEFORE, AFTER)),
      kind: "doc",
    }),
  );
  // The structured changes and the diff's heading are as for any document.
  assert.match(html, /Structured changes/);
  assert.match(html, /no structural comparison/);
  assert.match(html, /Exact Markdown difference/);
  // The diff first, the list on its right with the document page's classes.
  const diffAt = html.indexOf('data-slot="managed-diff"');
  const listAt = html.indexOf('data-slot="bundle-parts"');
  assert.ok(diffAt !== -1 && listAt > diffAt, "the list follows the diff");
  assert.match(
    html,
    /data-slot="bundle-compare" class="flex h-full min-h-0 w-full min-w-0 flex-row"/,
  );
  assert.match(
    html,
    /data-slot="bundle-parts" class="shrink-0 overflow-auto bg-background p-2 max-h-\[min\(60dvh,36rem\)\] w-64 border-s"/,
  );
  // The same list (the published Tree, named Parts), each part marked in words.
  assert.match(html, /role="tree"/);
  assert.match(html, /aria-label="Parts"/);
  for (const [mark, words, title] of MARKED)
    assert.match(
      html,
      new RegExp(`>${title}</span><[^>]*data-mark="${mark}"[^>]*>${words}<`),
      mark,
    );
  assert.equal(
    (html.match(/data-mark=/g) ?? []).length,
    3,
    "the unchanged topic has no mark",
  );
  assert.match(html, />Payments research</);
  // Nothing picked: no row selected, no way back needed, the whole texts in the editor.
  assert.doesNotMatch(html, /aria-selected="true"/);
  assert.doesNotMatch(html, new RegExp(ui.HISTORY_LABELS.wholeDocument));
  const { tree } = bundleView(null);
  assert.deepEqual(shownDiff(tree), [BEFORE, AFTER, "markdown"]);
  assert.equal(ofType(tree, ui.BundlePartsList)[0].props.selected, null);
  assert.equal(wholeButtons(tree).length, 0);
  // The diff editor keeps its name; the status is mounted and says nothing yet.
  assert.equal(diffName(tree), ui.HISTORY_LABELS.markdownDiffEditorLabel);
  assert.equal(statusOf(html), "");
  // A pick never scrolls the dialog or tab around the list.
  assert.equal(ofType(tree, ui.BundlePartsList)[0].props.reveal, false);
});

test("a picked part's diff shows only that part's texts; Whole document returns", () => {
  const picks = [];
  const onPick = (pick) => picks.push(pick);
  const { tree, html } = bundleView({ part: "notes/interviews" }, onPick);
  assert.deepEqual(shownDiff(tree), [NOTE_BEFORE, NOTE_AFTER, "markdown"]);
  const [list] = ofType(tree, ui.BundlePartsList);
  assert.deepEqual(list.props.selected, {
    part: "notes/interviews",
    chapter: null,
  });
  assert.equal(
    list.props.onPick,
    onPick,
    "a pick in the list is the view's pick",
  );
  assert.match(html, selectedRow("Interviews"));
  // The check is strict: the chapter row below the selected part is not the selected one.
  assert.match(html, />Detail</);
  assert.doesNotMatch(html, selectedRow("Detail"));
  // The diff editor names the part; the status says so once a pick was made.
  assert.equal(diffName(tree), "Markdown before and after: Interviews");
  assert.equal(statusOf(html), "");
  assert.equal(
    statusOf(
      bundleView({ part: "notes/interviews" }, onPick, { announce: true }).html,
    ),
    "Comparing Interviews only",
  );
  // A removed part shows its old text against nothing, an added one the reverse, the topic both.
  assert.deepEqual(shownDiff(bundleView({ part: "sources/survey" }).tree), [
    SOURCE,
    "",
    "markdown",
  ]);
  assert.deepEqual(shownDiff(bundleView({ part: "outputs/report" }).tree), [
    "",
    OUTPUT,
    "markdown",
  ]);
  assert.deepEqual(shownDiff(bundleView({ part: null }).tree), [
    TOPIC,
    TOPIC,
    "markdown",
  ]);
  // "Whole document" is shown while a part is picked, and picks nothing.
  const [back, ...more] = wholeButtons(tree);
  assert.equal(more.length, 0);
  assert.match(html, />Whole document</);
  back.props.onClick({ currentTarget: { parentElement: null } });
  assert.deepEqual(picks, [null]);
  // The focus moves to the list's current row, else (hidden in a closed branch) its first row.
  const focused = [];
  const row = (name) => ({ focus: () => focused.push(name) });
  const rows = (current) => ({
    querySelector: (selector) =>
      selector === '[role="treeitem"][tabindex="0"]'
        ? current
        : selector === '[role="treeitem"]'
          ? row("first")
          : null,
  });
  back.props.onClick({
    currentTarget: { parentElement: rows(row("current")) },
  });
  back.props.onClick({ currentTarget: { parentElement: rows(null) } });
  assert.deepEqual(focused, ["current", "first"]);
  assert.deepEqual(picks, [null, null, null]);
  // Back on the whole text after a pick: its usual name, and the status says so.
  const returned = bundleView(null, onPick, { announce: true });
  assert.equal(
    diffName(returned.tree),
    ui.HISTORY_LABELS.markdownDiffEditorLabel,
  );
  assert.equal(statusOf(returned.html), "Comparing the whole document");
  // A pick that names no entry (another comparison) shows the whole texts.
  const stale = bundleView({ part: "notes/gone" });
  assert.deepEqual(shownDiff(stale.tree), [BEFORE, AFTER, "markdown"]);
  assert.equal(wholeButtons(stale.tree).length, 0);
});

test("a chapter pick shows its part's diff and selects the chapter's row", () => {
  const note = PARTS.find((entry) => entry.path === "notes/interviews");
  const [detail] = note.chapters[0].children;
  assert.equal(detail.text, "Detail");
  const { offset, line, id, key } = detail;
  const { tree, html } = bundleView({
    part: "notes/interviews",
    chapter: { offset, line, id, key },
  });
  assert.deepEqual(shownDiff(tree), [NOTE_BEFORE, NOTE_AFTER, "markdown"]);
  assert.deepEqual(ofType(tree, ui.BundlePartsList)[0].props.selected, {
    part: "notes/interviews",
    chapter: offset,
  });
  assert.match(html, selectedRow("Detail"));
  assert.equal(wholeButtons(tree).length, 1);
  // The part is named, never the chapter.
  assert.equal(diffName(tree), "Markdown before and after: Interviews");
  const said = bundleView(
    { part: "notes/interviews", chapter: { offset, line, id, key } },
    () => {},
    { announce: true },
  );
  assert.equal(statusOf(said.html), "Comparing Interviews only");
});

test("an untitled part is named as its list row is and an untitled topic as Topic; a phone puts the list below", () => {
  const before = "---\nkind: research\n---\n# Notes\n\nWords.\n";
  const after = `${before}\n::part{path="notes/raw"}\n---\ndescription: No title.\n---\nRaw words.\n`;
  const parts = ui.partDiff(before, after);
  const options = { parts, whole: [before, after], announce: true };
  // The list titles an untitled part by its path's last name; the diff and status say the same.
  const raw = bundleView({ part: "notes/raw" }, () => {}, options);
  assert.match(raw.html, />raw</);
  assert.equal(diffName(raw.tree), "Markdown before and after: raw");
  assert.equal(statusOf(raw.html), "Comparing raw only");
  const topic = bundleView({ part: null }, () => {}, options);
  assert.equal(diffName(topic.tree), "Markdown before and after: Topic");
  assert.equal(statusOf(topic.html), "Comparing Topic only");
  // A titled topic is named by its title.
  assert.equal(
    diffName(bundleView({ part: null }).tree),
    "Markdown before and after: Payments research",
  );
  // On a phone the list sits below the diff with a height bound of its own.
  const { html } = bundleView(null, () => {}, { phone: true });
  assert.match(
    html,
    /data-slot="bundle-compare" class="flex h-full min-h-0 w-full min-w-0 flex-col"/,
  );
  assert.match(
    html,
    /data-slot="bundle-parts" class="shrink-0 overflow-auto bg-background p-2 max-h-\[40dvh\] border-t"/,
  );
});

test("a diagram, a document without parts and a diff without both texts compare as before", () => {
  const unlisted = (html) => {
    assert.doesNotMatch(
      html,
      /bundle-compare|bundle-parts|role="tree"|data-mark=/,
    );
    assert.doesNotMatch(html, /Whole document/);
  };
  // A diagram's texts are never read as a bundle, even when they would be one.
  const diagram = renderToStaticMarkup(
    h(ui.CompareResult, {
      compare: documentCompare(
        wholeDiff(BEFORE, AFTER, ["before.yaml", "after.yaml"]),
      ),
      kind: "diagram",
    }),
  );
  unlisted(diagram);
  assert.match(diagram, /Exact YAML difference/);
  assert.match(
    diagram,
    /data-slot="managed-diff" class="overflow-hidden rounded-md border border-border"/,
  );
  // A Markdown document without parts.
  const plain =
    "---\nkind: solution-design\ntitle: X\n---\n# Design\n\nWords.\n";
  const markdown = renderToStaticMarkup(
    h(ui.CompareResult, {
      compare: documentCompare(
        wholeDiff(plain, plain.replace("Words", "More words")),
      ),
      kind: "doc",
    }),
  );
  unlisted(markdown);
  assert.match(
    markdown,
    /data-slot="managed-diff" class="overflow-hidden rounded-md border border-border"/,
  );
  // A diff that is not one whole-file hunk: its raw lines, no list.
  const partial = renderToStaticMarkup(
    h(ui.CompareResult, {
      compare: documentCompare(
        '--- before.md\n+++ after.md\n@@ -12,1 +12,1 @@\n-::part{path="notes/a"}\n+::part{path="notes/b"}\n',
      ),
      kind: "doc",
    }),
  );
  unlisted(partial);
  assert.match(partial, /data-diff="add"/);
  // Two identical texts still say so.
  const identical = renderToStaticMarkup(
    h(ui.CompareResult, { compare: documentCompare(""), kind: "doc" }),
  );
  unlisted(identical);
  assert.match(identical, /identical text/);
});

test("DG-213: an entry names its author from the server, else falls back", () => {
  const doc = { ownerId: null, owner: null };
  const other = rev(1);
  assert.equal(ui.entryAuthor(other, YOU, doc), "Another author");
  assert.equal(
    ui.entryAuthor(
      {
        ...other,
        author: { id: other.actorId, displayName: "Ann", markerColor: null },
      },
      YOU,
      doc,
    ),
    "Ann",
  );
  assert.equal(
    ui.entryAuthor({ ...other, author: null }, YOU, doc),
    "Another author",
  );
  assert.equal(ui.entryAuthor(rev(2, { actorId: YOU }), YOU, doc), "You");
});
