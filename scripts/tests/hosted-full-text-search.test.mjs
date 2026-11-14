/**
 * DG-111 step 6: the browser side of hosted full-text search. The server's hits (authorized per
 * result in the server) become the document results of sidebar search, Home search and the ⌘K
 * palette, rendered with local search's evidence rows; loaded titles stand in only while the
 * answer is pending. The shared matcher finds node ids, references and icons and bounds every
 * snippet.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
};
globalThis.window = {
  location: { hash: "#home", pathname: "/", search: "" },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }),
  localStorage: globalThis.localStorage,
};
const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/hosted-search-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const team = { id: id(90), name: "Team", parentId: null };
const hit = (n, title, matches = [], folderId = team.id) => ({
  id: id(n),
  title,
  kind: "diagram",
  folderId,
  source: "publication",
  titleMatch: matches.length === 0,
  titleRanges: [],
  matches,
});
const yaml = [
  'diagram: "1"',
  "title: Lakehouse",
  "description: Raw data lands in S3",
  "nodes:",
  "  - id: orders-db",
  "    ref: catalog/aws/databases/rds",
  "    title: Orders",
  "  - id: monitor",
  "    icon: lucide/activity",
  `    description: ${"x".repeat(300)} needle ${"y".repeat(300)}`,
  "",
].join("\n");

test("the shared matcher finds node ids, references, icons and descriptions, with bounded snippets", () => {
  const field = (query) =>
    ui
      .matchDocumentText({ title: "Lakehouse", text: yaml, query })
      ?.reasons.map((r) => r.field);
  assert.deepEqual(field("orders-db"), ["id"]);
  assert.deepEqual(field("databases/rds"), ["ref"]);
  assert.deepEqual(field("lucide/activity"), ["icon"]);
  assert.deepEqual(field("lands"), ["description"]);
  assert.equal(
    ui.matchDocumentText({
      title: "Lakehouse",
      text: yaml,
      query: "lake nowhere",
    }),
    null,
  );
  assert.equal(
    ui.matchDocumentText({ title: "Lakehouse", text: yaml, query: "lakehouse" })
      .titleMatch,
    true,
  );
  const [needle] = ui.matchDocumentText({
    title: "Lakehouse",
    text: yaml,
    query: "needle",
  }).reasons;
  assert.ok(needle.text.length <= ui.SNIPPET_MAX + 2, needle.text.length);
  const [range] = needle.ranges;
  assert.equal(needle.text.slice(range.start, range.end), "needle");
  assert.ok(needle.text.startsWith("…") && needle.text.endsWith("…"));
  // Unreadable YAML still matches its title and never throws.
  assert.equal(
    ui.matchDocumentText({ title: "Broken", text: "a: [", query: "broken" })
      .titleMatch,
    true,
  );
});

/** Process CPU milliseconds (user + system) spent by `fn`: unlike wall time, not inflated by
 * other processes on a loaded machine. */
function cpuMs(fn) {
  const before = process.cpuUsage();
  const value = fn();
  const spent = process.cpuUsage(before);
  return { value, ms: (spent.user + spent.system) / 1000 };
}

/**
 * The least CPU of `runs` calls. A loaded machine (other processes, GC helper threads) only
 * ever adds time, so the minimum is the stable estimate of the work itself.
 */
function bestCpuMs(fn, runs = 3) {
  let best = cpuMs(fn);
  for (let i = 1; i < runs; i += 1) {
    const next = cpuMs(fn);
    if (next.ms < best.ms) best = next;
  }
  return best;
}

test("security review: one search request's matching work is bounded", async (t) => {
  const { SEARCH_MATCH_BUDGET } =
    await import("../../server/managed/read-services.mjs");
  // A repeated word is matched once.
  assert.deepEqual(ui.queryWords(Array(16).fill("a").join(" ")), ["a"]);
  assert.deepEqual(ui.queryWords("Lake lake LAKE house"), ["lake", "house"]);
  // A page matches at most SEARCH_MATCH_BUDGET UTF-16 units of authorized text (one maximum-size
  // revision's worth; read-services.mjs), so the worst case of one request is the matching
  // CPU of that much text in the worst shape. Each document below fills the whole budget.
  const room = SEARCH_MATCH_BUDGET - 100;
  const doc = (body) => `diagram: "1"\ntitle: T\n${body}`;
  const fill = (unit) => unit.repeat(Math.floor(room / unit.length));
  const letters = "abcdefghijklmnop".split("");
  const shapes = {
    // The review's measurement: 7.7 s for one 1.9 MB document before the fix.
    "review: description of 'a' per 20 chars": doc(
      `description: ${fill("a bcdefghijklmnopqr ")}\n`,
    ),
    "description of 'a a a'": doc(`description: ${fill("a ")}\n`),
    "accented description (per-character fold)": doc(
      `description: ${fill("aé bcdefghijklmnopq ")}\n`,
    ),
    "many boxes, each matching one word": doc(
      `nodes:\n${Array.from(
        { length: Math.floor(room / 34) },
        (_, i) => `  - id: ${letters[i % 16]}${i}\n    title: é${i}\n`,
      ).join("")}`,
    ),
    "flow-style boxes (YAML parse floor)": doc(
      `nodes: [${Array.from(
        { length: Math.floor(room / 8) },
        (_, i) => `{id: ${letters[i % 16]}}`,
      ).join(",")}]\n`,
    ),
  };
  const queries = [Array(16).fill("a").join(" "), letters.join(" ")];
  let worst = 0;
  for (const [name, text] of Object.entries(shapes)) {
    assert.ok(text.length <= SEARCH_MATCH_BUDGET, name);
    // The parse floor: a one-word query that matches nothing.
    const floor = bestCpuMs(() =>
      ui.matchDocumentText({ title: "T", text, query: "zzz" }),
    ).ms;
    for (const query of queries) {
      const { value, ms } = bestCpuMs(() =>
        ui.matchDocumentText({ title: "T", text, query }),
      );
      for (const reason of value?.reasons ?? [])
        assert.ok(reason.ranges.length <= ui.MAX_FIELD_RANGES, name);
      t.diagnostic(
        `${name}: ${(text.length / 1e6).toFixed(2)}M units, ${query.split(" ").length} words: ${ms.toFixed(0)} ms CPU (parse floor ${floor.toFixed(0)} ms)`,
      );
      worst = Math.max(worst, ms);
      // The query never multiplies the work: at most the YAML parse (the cost of reading the
      // document at all, as opening it does) plus a linear pass. Before the fix a 16-word query
      // cost 16 passes; the margin tolerates a loaded machine, not a per-word multiplier.
      assert.ok(
        ms < 3 * floor + 1000,
        `${name}: ${ms} ms vs floor ${floor} ms`,
      );
      // The review's own case, 7.7 s before the fix, is now tens of milliseconds.
      if (name.startsWith("review") || name.startsWith("description"))
        assert.ok(ms < 2000, `${name}: ${ms} ms CPU`);
    }
  }
  // The remaining worst case is the YAML parse of one maximum-size flow-style document (about
  // 2 s of CPU on a 2026 laptop under load); reported, not asserted, as machines differ.
  t.diagnostic(`worst case per request: ${worst.toFixed(0)} ms CPU`);
});

test("security review: snippets and titles stay inside the SearchHit schema", async () => {
  const { validateManagedModel } =
    await import("../../server/managed/projections.mjs");
  const asHit = (title, match) =>
    validateManagedModel("SearchHit", {
      id: id(1),
      title: ui.searchDisplayText(title),
      kind: "diagram",
      folderId: null,
      source: "head",
      titleMatch: match.titleMatch,
      titleRanges: (match.titleRanges ?? []).slice(0, 32),
      matches: (match.reasons ?? []).slice(0, 16),
    });
  // 80 occurrences inside one short field: at most 64 ranges.
  const short = ui.matchDocumentText({
    title: "T",
    text: `diagram: "1"\ntitle: T\ndescription: ${"a ".repeat(79)}a\n`,
    query: "a",
  });
  assert.equal(short.reasons[0].ranges.length, ui.MAX_FIELD_RANGES);
  asHit("T", short);
  // About a million occurrences: no RangeError from spreading them into one push.
  const huge = ui.matchDocumentText({
    title: "T",
    text: `diagram: "1"\ntitle: T\ndescription: ${"a ".repeat(950000)}\n`,
    query: Array(16).fill("a").join(" "),
  });
  assert.ok(huge.reasons[0].ranges.length <= ui.MAX_FIELD_RANGES);
  asHit("T", huge);
  // A YAML "\0" escape and other control characters never reach a snippet.
  const nul = ui.matchDocumentText({
    title: "T",
    text: 'diagram: "1"\ntitle: T\ndescription: "nul\\0word\\u0085 \\ttab"\n',
    query: "word",
  });
  const [reason] = nul.reasons;
  // NUL, NEL (C1) and TAB each become one space.
  assert.equal(reason.text, "nul word   tab");
  assert.equal(
    reason.text.slice(reason.ranges[0].start, reason.ranges[0].end),
    "word",
  );
  asHit("T", nul);
  // Titles: one replacement unit per bad unit, so title ranges still point at the words.
  assert.equal(
    ui.searchDisplayText("a\u0000b\ud800c\udc00\ud83d\ude00\n"),
    "a b\ufffdc\ufffd\ud83d\ude00 ",
  );
  const title = "Plan\u0000\ud800 alpha";
  const titled = ui.matchDocumentText({
    title,
    text: 'diagram: "1"\n',
    query: "alpha",
  });
  const hitTitle = asHit(title, titled).title;
  const [range] = titled.titleRanges;
  assert.equal(hitTitle.slice(range.start, range.end), "alpha");
  // A snippet cut through a surrogate pair leaves no lone surrogate.
  const emoji = ui.matchDocumentText({
    title: "T",
    text: `diagram: "1"\ntitle: T\ndescription: "${"\u{1F600}".repeat(200)} needle"\n`,
    query: "needle",
  });
  assert.doesNotMatch(
    emoji.reasons[0].text,
    /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/,
  );
});

test("a superseded search is aborted; a shared one only when its last view lets go", async () => {
  ui.resetHostedSearch();
  const signals = [];
  const pending = {
    searchDocuments({ signal }) {
      signals.push(signal);
      return new Promise((_, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason)),
      );
    },
  };
  // Sidebar and palette wait for the same query: one request.
  const sidebar = ui.shareSearch("lake", pending);
  const palette = ui.shareSearch("lake", pending);
  assert.equal(signals.length, 1);
  sidebar.release();
  sidebar.release(); // idempotent
  assert.equal(signals[0].aborted, false, "the palette still waits");
  palette.release();
  assert.equal(signals[0].aborted, true, "nobody waits: aborted");
  await assert.rejects(sidebar.result);
  // An aborted search is forgotten: the same query asks again.
  const again = ui.shareSearch("lake", pending);
  assert.equal(signals.length, 2);
  again.release();
  assert.equal(signals[1].aborted, true);
  // A settled answer is cached and never aborted.
  let calls = 0;
  const answered = {
    async searchDocuments({ signal }) {
      calls++;
      signals.push(signal);
      return { items: [hit(1, "Lake")], nextCursor: null };
    },
  };
  const first = ui.shareSearch("done", answered);
  assert.equal((await first.result).hits.length, 1);
  first.release();
  assert.equal(signals.at(-1).aborted, false);
  const cachedAnswer = ui.shareSearch("done", answered);
  assert.equal((await cachedAnswer.result).hits.length, 1);
  assert.equal(calls, 1);
  cachedAnswer.release();
  ui.resetHostedSearch();
});

test("searchHosted follows cursors with the same query, bounded, each hit once", async () => {
  const calls = [];
  const client = {
    async searchDocuments(options) {
      calls.push(options);
      const n = calls.length;
      return {
        items: [hit(n, `Doc ${n}`), hit(1, "Doc 1")],
        nextCursor: n < 10 ? `c${n}` : null,
      };
    },
  };
  const result = await ui.searchHosted(client, "lake", undefined);
  assert.equal(calls.length, ui.SEARCH_MAX_PAGES);
  assert.equal(result.complete, false);
  assert.deepEqual(
    result.hits.map((h) => h.title),
    ["Doc 1", "Doc 2", "Doc 3", "Doc 4"],
  );
  assert.ok(calls.every((c) => c.query === "lake"));
  assert.deepEqual(
    calls.map((c) => c.cursor),
    [undefined, "c1", "c2", "c3"],
  );
  assert.equal(ui.searchText("  lake   house "), "lake house");
  assert.equal(ui.searchText("x".repeat(257)), "");
  assert.equal(ui.searchText(Array(17).fill("w").join(" ")), "");
  // The page guard accepts the contract shape and refuses anything else.
  assert.equal(
    ui.parseSearchPage({ items: [hit(1, "A")], nextCursor: null }).items.length,
    1,
  );
  assert.throws(() =>
    ui.parseSearchPage({
      items: [{ ...hit(1, "A"), yaml: "secret" }],
      nextCursor: null,
    }),
  );
});

test("sidebar search: server hits are the document results, titles only while pending", () => {
  const evidence = [
    { field: "id", text: "orders-db", ranges: [{ start: 0, end: 6 }] },
  ];
  const loaded = [
    { id: id(5), title: "Orders overview", folderId: team.id, kind: "diagram" },
  ];
  const input = { folders: [team], documents: loaded, catalog: [] };
  // Pending: loaded titles stand in.
  assert.deepEqual(
    ui.searchManaged("orders", input).map((h) => h.label),
    ["Orders overview"],
  );
  // Answered: exactly the server's hits, with their evidence and folder name.
  const hits = ui.searchManaged("orders", {
    ...input,
    serverHits: [hit(7, "Lakehouse", evidence), hit(8, "Elsewhere", [], null)],
  });
  assert.deepEqual(
    hits.map((h) => [h.label, h.detail]),
    [
      ["Lakehouse", "Team"],
      ["Elsewhere", ""],
    ],
  );
  assert.deepEqual(hits[0].match.reasons, evidence);
  // The same evidence row local search renders.
  const html = renderToStaticMarkup(h(ui.MatchLine, { reason: evidence[0] }));
  assert.match(html, /ID:/);
  assert.match(html, /<strong[^>]*>orders<\/strong>/);
});

test("Home search: server hits replace the loaded items and keep their evidence", () => {
  const path = ui.managedPath(id(5));
  const listed = {
    id: `workspace:${path}`,
    source: "workspace",
    kind: "diagram",
    title: "Orders overview",
    description: "",
    path,
    folder: "Team",
    mtime: 0,
    file: {
      path,
      title: "Orders overview",
      kind: "diagram",
      mtime: 0,
      size: 0,
      hasThumb: false,
    },
  };
  assert.deepEqual(ui.withServerHits([listed], null, [team], null), [listed]);
  const evidence = [
    {
      field: "ref",
      text: "catalog/aws/databases/rds",
      ranges: [{ start: 12, end: 21 }],
    },
  ];
  const items = ui.withServerHits(
    [listed],
    [hit(7, "Lakehouse", evidence)],
    [team],
    null,
  );
  assert.deepEqual(
    items.map((i) => i.title),
    ["Lakehouse"],
  );
  const [result] = ui.searchBrowseItems(items, "databases");
  assert.deepEqual(result.match.reasons, evidence);
});

test("palette: a server hit passes the palette filter by its matched snippets", () => {
  const docs = ui.paletteDocuments({
    recent: [],
    documents: {},
    folders: [team],
    hits: [
      {
        id: id(7),
        title: "Lakehouse",
        folderId: team.id,
        matched: ["orders-db"],
      },
    ],
  });
  assert.deepEqual(
    docs.map((d) => [d.title, d.detail, d.matched]),
    [["Lakehouse", "Team", ["orders-db"]]],
  );
  const entry = ui.documentEntry({
    path: docs[0].path,
    title: docs[0].title,
    doc: docs[0],
    folders: [team],
    runOpen() {},
  });
  assert.deepEqual(entry.keywords, ["orders-db"]);
  assert.ok(!entry.id.includes("atlas:managed"));
  // "orders" sits in the hit's text, not its title: its matched snippet keeps the row listed.
  const [group] = ui.paletteGroups([entry], "orders");
  assert.deepEqual(
    group.rows.map((row) => row.entry.title),
    ["Lakehouse"],
  );
});

const commentHit = (n, extra = {}) => ({
  threadId: id(200 + n),
  entryId: id(300 + n),
  documentId: id(7),
  documentTitle: "Lakehouse",
  documentKind: "diagram",
  anchorLabel: "Orders",
  status: "open",
  author: { id: id(400), displayName: "Eve", markerColor: 0 },
  snippet: "The prod endpoint is slow.",
  createdAt: "2026-10-26T10:00:00.000Z",
  ...extra,
});

test("DG-216: the search page's first-page comment hits reach the browser, checked", async () => {
  const page = { items: [hit(1, "A")], nextCursor: null };
  // The existing page guard stays strict; the response guard takes `comments` too.
  assert.throws(() =>
    ui.parseSearchPage({ ...page, comments: [commentHit(1)] }),
  );
  const parsed = ui.parseSearchResponse({ ...page, comments: [commentHit(1)] });
  assert.equal(parsed.items.length, 1);
  assert.deepEqual(parsed.comments, [commentHit(1)]);
  assert.equal("comments" in ui.parseSearchResponse(page), false);
  assert.deepEqual(
    ui.parseSearchResponse({
      ...page,
      comments: [commentHit(2, { author: null, anchorLabel: null })],
    }).comments[0].author,
    null,
  );
  for (const bad of [
    { body: "secret" },
    { snippet: "x".repeat(161) },
    { status: "deleted" },
    { documentKind: "folder" },
    { author: { id: id(1), displayName: "Eve" } },
    { createdAt: "yesterday" },
  ])
    assert.throws(
      () => ui.parseSearchResponse({ ...page, comments: [commentHit(1, bad)] }),
      JSON.stringify(bad),
    );
  assert.throws(() =>
    ui.parseSearchResponse({
      ...page,
      comments: Array.from({ length: 21 }, (_, n) => commentHit(n)),
    }),
  );

  // searchHosted keeps the first page's comments only (later pages carry none).
  const calls = [];
  const result = await ui.searchHosted(
    {
      async searchDocuments(options) {
        calls.push(options);
        return calls.length === 1
          ? {
              items: [hit(1, "A")],
              nextCursor: "c1",
              comments: [commentHit(1)],
            }
          : { items: [hit(2, "B")], nextCursor: null };
      },
    },
    "endpoint",
  );
  assert.equal(calls.length, 2);
  assert.deepEqual(
    result.comments.map((c) => c.threadId),
    [id(201)],
  );
  // A server without comment search: none.
  const plain = await ui.searchHosted(
    {
      async searchDocuments() {
        return page;
      },
    },
    "endpoint",
  );
  assert.deepEqual(plain.comments, []);
});

test("DG-216: a comment hit is a Comments row, Comment by <name> on <asset>, opening its thread", () => {
  const ran = [];
  const entry = ui.commentEntry(commentHit(1), (open) => ran.push(open));
  assert.equal(entry.group, "comments");
  assert.equal(entry.title, "Comment by Eve on Lakehouse");
  assert.equal(entry.snippet, "The prod endpoint is slow.");
  assert.equal(entry.location, "Lakehouse · Orders");
  assert.equal(entry.edit, undefined);
  assert.equal(
    ui.commentEntry(
      commentHit(2, { author: null, anchorLabel: null }),
      () => {},
    ).title,
    "Comment by someone on Lakehouse",
  );
  // The server matched the thread's text: the row is listed though its title lacks the word.
  const [group] = ui.paletteGroups([entry], "endpoint");
  assert.equal(group.id, "comments");
  assert.deepEqual(
    group.rows.map((row) => row.entry.id),
    [`comment:${id(201)}`],
  );

  // Enter, another asset showing: the thread's link (DG-207) opens asset, panel and thread.
  window.location.hash = "#home";
  entry.open();
  assert.equal(ran.length, 1);
  ran[0]();
  assert.equal(window.location.hash, `#m/doc/${id(7)}&comment=${id(201)}`);
});
