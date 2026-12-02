/**
 * DG-111 step 6: the browser side of hosted full-text search. The server's hits (authorized per
 * result in the server) become the document results of the explorer's tree filter and Home
 * search, rendered with local search's evidence rows and, since DG-482, in the search window's
 * order; loaded titles stand in only while the answer is pending. The shared matcher finds node ids, references and icons and bounds every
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

test("Home search lists the answer's hits in the answer's order (DG-482, filter in place)", () => {
  // The search window ranks "Lake notes" above "Lake"; Home's own title score would put the
  // exact title first. The answer's order holds, so Home and the search window agree.
  const items = ui.withServerHits(
    [],
    [hit(2, "Lake notes"), hit(1, "Lake"), hit(3, "Old lake")],
    [team],
    null,
  );
  assert.deepEqual(
    ui.searchBrowseItems(items, "lake").map((one) => one.item.title),
    ["Lake notes", "Lake", "Old lake"],
  );
  // Without an answer (pending or failed) the loaded titles stand in, ranked as before.
  const loaded = items.map((item) => ({
    ...item,
    serverMatch: undefined,
    serverRank: undefined,
  }));
  assert.deepEqual(
    ui.searchBrowseItems(loaded, "lake").map((one) => one.item.title),
    ["Lake", "Lake notes", "Old lake"],
  );
  // A workspace item without a rank never ties the answer's top hit: it follows every hit,
  // even when its own title would score higher.
  const unranked = { ...loaded[1], id: "workspace:unranked" };
  assert.deepEqual(
    ui
      .searchBrowseItems([unranked, ...items], "lake")
      .map((one) => one.item.title),
    ["Lake notes", "Lake", "Old lake", "Lake"],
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

test("DG-486: a comment hit's ranked details reach the browser, checked and optional", () => {
  const page = { items: [hit(1, "A")], nextCursor: null };
  const details = {
    snippetRanges: [{ start: 4, end: 8 }],
    part: { type: "element", id: "orders", label: "Orders" },
    updatedAt: "2026-10-27T10:00:00.000Z",
    link: `#m/doc/${id(7)}&comment=${id(201)}`,
    stage: "any",
    missing: ["latency"],
    folderId: id(70),
  };
  const parsed = ui.parseSearchResponse({
    ...page,
    comments: [commentHit(1, details)],
  });
  assert.deepEqual(parsed.comments, [commentHit(1, details)]);
  // Each detail is optional (an older server sends none); a null part is an unanchored thread.
  assert.deepEqual(
    ui.parseSearchResponse({
      ...page,
      comments: [
        commentHit(1, { part: null, stage: "corrected", corrected: "prod" }),
      ],
    }).comments[0].part,
    null,
  );
  // A folder the caller cannot read is null.
  assert.equal(
    ui.parseSearchResponse({
      ...page,
      comments: [commentHit(1, { folderId: null })],
    }).comments[0].folderId,
    null,
  );
  for (const bad of [
    { folderId: "team" },
    { folderId: 7 },
    { snippetRanges: [{ start: 4, end: 161 }] },
    { snippetRanges: [{ start: 8, end: 4 }] },
    { part: { type: "folder", id: null, label: null } },
    { part: { type: "element", id: "", label: null } },
    { part: { type: "element", id: "x" } },
    { link: "https://elsewhere.example/#m/doc/x" },
    { link: `#m/doc/${id(7)}&comment=${id(201)}&x=1` },
    { stage: "none" },
    { updatedAt: "yesterday" },
    { missing: Array.from({ length: 17 }, (_, n) => `w${n}`) },
    { corrected: "" },
  ])
    assert.throws(
      () => ui.parseSearchResponse({ ...page, comments: [commentHit(1, bad)] }),
      JSON.stringify(bad),
    );
});

test("DG-480: the ranked search answer reaches the browser, checked", () => {
  const ranked = {
    ...hit(1, "Cloud gateway"),
    tier: 1,
    updatedAt: "2026-11-02T10:00:00.000Z",
    createdAt: "2026-01-02T10:00:00.000Z",
    state: "published",
    parts: [
      {
        type: "element",
        id: "gw",
        label: "Gateway",
        labelRanges: [{ start: 0, end: 7 }],
        snippet: { text: "routes calls", ranges: [{ start: 0, end: 6 }] },
        link: `#m/doc/${id(1)}&focus=gw`,
      },
      {
        type: "section",
        id: null,
        label: "Intro",
        labelRanges: [],
        link: `#m/doc/${id(1)}`,
      },
    ],
    more: 2,
  };
  const page = {
    items: [ranked],
    nextCursor: null,
    stage: "corrected",
    corrected: "cloud gateway",
    capped: true,
    counts: { all: 3, byKind: { diagram: 2, story: 1 } },
    timeline: {
      unit: "month",
      start: "2025-12-01T00:00:00.000Z",
      end: "2026-12-01T00:00:00.000Z",
      updated: [0, 1, 2],
      created: [3, 0, 0],
      // DG-514: the same series per kind.
      byKind: {
        diagram: { updated: [0, 1, 1], created: [2, 0, 0] },
        story: { updated: [0, 0, 1], created: [1, 0, 0] },
      },
    },
    tagCounts: [{ tag: "Edge", count: 2 }],
    indexed: true,
  };
  const parsed = ui.parseSearchResponse(page);
  assert.deepEqual(parsed, page);
  // The old page guard stays strict.
  assert.throws(() => ui.parseSearchPage(page));
  for (const bad of [
    { capped: false },
    { partial: false },
    { stage: "fuzzy" },
    { counts: { all: 1 } },
    { counts: { all: 1, byKind: { Bad_Kind: 1 } } },
    {
      counts: {
        all: 1,
        byKind: Object.fromEntries(
          Array.from({ length: 65 }, (_, n) => [`k${n}`, 1]),
        ),
      },
    },
    { timeline: { ...page.timeline, updated: Array(37).fill(0) } },
    { timeline: { ...page.timeline, byKind: [] } },
    {
      timeline: {
        ...page.timeline,
        byKind: { Bad_Kind: { updated: [], created: [] } },
      },
    },
    { timeline: { ...page.timeline, byKind: { doc: { updated: [1] } } } },
    {
      timeline: {
        ...page.timeline,
        byKind: { doc: { updated: [], created: [], total: 1 } },
      },
    },
    {
      timeline: {
        ...page.timeline,
        byKind: { doc: { updated: Array(37).fill(0), created: [] } },
      },
    },
    {
      timeline: {
        ...page.timeline,
        byKind: Object.fromEntries(
          Array.from({ length: 65 }, (_, n) => [
            `k${n}`,
            { updated: [], created: [] },
          ]),
        ),
      },
    },
    { items: [{ ...ranked, tier: 6 }] },
    { items: [{ ...ranked, state: "deleted" }] },
    { items: [{ ...ranked, parts: Array(4).fill(ranked.parts[0]) }] },
    {
      items: [
        { ...ranked, parts: [{ ...ranked.parts[0], link: "https://x" }] },
      ],
    },
    { items: [{ ...ranked, parts: [{ ...ranked.parts[0], type: "page" }] }] },
  ])
    assert.throws(
      () => ui.parseSearchResponse({ ...page, ...bad }),
      JSON.stringify(bad).slice(0, 80),
    );
});

// DG-478 (RS-38 findings F1 and F2): text the index left out. Each word below occurs only in
// the field the case names; `matchDocumentText` must find it with the document's kind and
// `searchIndexText` must hold it (DG-245: a folded word is in the index text exactly when the
// matcher finds it in a field). The helper entry re-exports these functions, so the file
// starts one vite runner, not two.
const fields = ui;

/** The field `word` is found in, after asserting the matcher and the index agree on it. */
function foundOnlyInContent({ title, text, kind }, word) {
  const match = fields.matchDocumentText({ title, text, query: word, kind });
  assert.ok(match, `${word}: the matcher finds it`);
  assert.equal(match.titleMatch, false, `${word}: not in the title`);
  assert.ok(
    fields
      .searchIndexText(text, kind)
      .split("\n")
      .some((line) => line.includes(fields.normalizeText(word))),
    `${word}: the index text holds it`,
  );
  return match.reasons.map((reason) => reason.field);
}

const story = [
  "---",
  "kind: customer-pitch",
  "template: corporate",
  "title: Quarterly review",
  "story:",
  "  scenes:",
  "    - type: demo",
  "      id: sc-demo",
  "      title: Live console",
  "      ref: https://example.com/demo",
  "  routes:",
  "    - id: rt-main",
  "      title: Main",
  "      stops: [s-cover, sc-demo, s-plan]",
  "---",
  "",
  "--- {#s-cover layout=cover}",
  "# Opening {#h-open}",
  "## The promise",
  "",
  "--- {#s-plan layout=title-content}",
  "# The roadmap",
  "We migrate the **ledger** to the Zanzibar cluster.",
  "",
  ":::guidance",
  "Keep it short.",
  ":::",
  "::notes",
  "Mention the Quokka rollout before questions.",
  "::",
  "",
].join("\n");

test("DG-478: a story is found by a word in a slide's body", () => {
  const doc = { title: "Quarterly review", text: story, kind: "story" };
  assert.deepEqual(foundOnlyInContent(doc, "zanzibar"), ["description"]);
  // The slide's heading and id are fields of their own.
  assert.deepEqual(foundOnlyInContent(doc, "roadmap"), ["boxTitle"]);
  assert.deepEqual(foundOnlyInContent(doc, "s-plan"), ["id"]);
  // The envelope the YAML read indexed before (scene and route ids and titles) stays.
  assert.deepEqual(foundOnlyInContent(doc, "console"), ["boxTitle"]);
  assert.deepEqual(foundOnlyInContent(doc, "rt-main"), ["id"]);
});

test("DG-478: a story is found by a word in a slide's speaker notes", () => {
  const doc = { title: "Quarterly review", text: story, kind: "story" };
  assert.deepEqual(foundOnlyInContent(doc, "quokka"), ["description"]);
  // A story that is no story at all still matches its title and never throws.
  for (const text of ["", "---\n: [\n---\n", "::notes\n", "--- {#}\n:::\n"])
    assert.equal(
      fields.matchDocumentText({
        title: "Odd",
        text,
        query: "odd",
        kind: "story",
      }).titleMatch,
      true,
    );
});

test("DG-478: a diagram is found by a word in a story step's text", () => {
  const text = [
    'diagram: "1"',
    "title: Orders",
    "nodes:",
    "  - id: orders-db",
    "  - id: cdc",
    "flows:",
    "  - orders-db -> cdc",
    "story:",
    "  steps:",
    "    - title: Capture an order",
    "      id: st-2m1",
    "      targets: [orders-db, cdc]",
    "      text: The **Orders DB** publishes changes to the Wombat connector.",
    "    - title: Second step",
    "      targets: [cdc]",
    "",
  ].join("\n");
  const doc = { title: "Orders", text, kind: "diagram" };
  assert.deepEqual(foundOnlyInContent(doc, "wombat"), ["description"]);
  assert.deepEqual(foundOnlyInContent(doc, "capture"), ["boxTitle"]);
  assert.deepEqual(foundOnlyInContent(doc, "st-2m1"), ["id"]);
  // The step is one box: its title, id and text explain one hit together.
  const index = fields.searchIndexText(text, "diagram").split("\n");
  assert.equal(index.filter((line) => line === "st-2m1").length, 1);
  // A story key of the wrong shape adds nothing and never throws.
  for (const wrong of ["story: 4", "story: { steps: x }", "story: [1, 2]"])
    assert.equal(
      fields.matchDocumentText({
        title: "Orders",
        text: `diagram: "1"\n${wrong}\n`,
        query: "orders",
        kind: "diagram",
      }).titleMatch,
      true,
    );
});

test("DG-478: a diagram is found by a word in a flow label", () => {
  // The flow forms of dialect v0 §5, the first as the starter lakehouse-aws.yaml writes it.
  const text = [
    'diagram: "1"',
    "title: Lakehouse",
    "flows:",
    "  - dbx-workspace -> dbx-jobs: { label: Schedule and run, kind: control }",
    "  - dbx-jobs <- s3-curated: Platypus load",
    "  - { from: snow-wh, to: bi, label: Narwhal query }",
    "  - snow-db -> snow-wh",
    "  - 7",
    "  - not an arrow: Ignored label",
    "",
  ].join("\n");
  const doc = { title: "Lakehouse", text, kind: "diagram" };
  assert.deepEqual(foundOnlyInContent(doc, "schedule"), ["boxTitle"]);
  assert.deepEqual(foundOnlyInContent(doc, "platypus"), ["boxTitle"]);
  assert.deepEqual(foundOnlyInContent(doc, "narwhal"), ["boxTitle"]);
  assert.deepEqual(foundOnlyInContent(doc, "dbx-workspace->dbx-jobs"), ["id"]);
  assert.deepEqual(foundOnlyInContent(doc, "snow-wh->bi"), ["id"]);
  // An unlabelled flow and a key that is no arrow add nothing.
  const index = fields.searchIndexText(text, "diagram");
  assert.equal(index.includes("snow-db->snow-wh"), false);
  assert.equal(index.includes("ignored"), false);
  assert.equal(
    fields.matchDocumentText({ title: "Lakehouse", text, query: "ignored" }),
    null,
  );
});

test("DG-478: an image is found by a word in its alt text, caption or credit", () => {
  const text = [
    `asset: "sha256:${"a".repeat(64)}"`,
    'title: "Harbour"',
    'alt: "A heron on the Kestrel pier"',
    'caption: "Morning fog over Lyngen"',
    'credit: "Photo: Ingrid Solberg"',
    "",
  ].join("\n");
  const doc = { title: "Harbour", text, kind: "image" };
  assert.deepEqual(foundOnlyInContent(doc, "kestrel"), ["description"]);
  assert.deepEqual(foundOnlyInContent(doc, "lyngen"), ["description"]);
  assert.deepEqual(foundOnlyInContent(doc, "solberg"), ["description"]);
  // The content hash is no text a reader searches for.
  assert.equal(fields.searchIndexText(text, "image").includes("sha256"), false);
});
