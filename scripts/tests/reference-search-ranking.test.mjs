/**
 * DG-331 and DG-481: the find facade's `search` verb with a query, over
 * fake route adapters standing in for the ranked search (contract 3
 * section 5). One test per rule: the kind filter and the ranked arguments
 * reach the search service (and so its SQL) instead of filtering a fetched
 * page; a page the read budget left empty is followed, so no page is empty
 * with a cursor while matches follow; the catalog contributes to page one
 * and comes after every document of its tier or a better one; each item
 * says how it matched, with its facts and at most two evidence parts
 * inside the owner's token budget (2026-12-01); a hint says what ran
 * whenever the stage is not `all`; `partTypes` lists parts; `folder` scopes
 * the documents and leaves the catalog out; `comments: true` (DG-486) adds
 * the first page's comment hits, bounded; `indexed: false` reports the
 * old search; the cursor walks every match once, keeps its page size and
 * is bound to its arguments. DG-481 removed the title pass (DG-284 Q7):
 * the ranked search orders title hits first itself, so its cases became
 * the tier cases here. No network, no DB; the statement cost is measured
 * against PostgreSQL in scripts/integration/managed-mcp-call-cost.test.mjs.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createCursorCodec,
  createCursorPagination,
} from "../../server/managed/cursors.mjs";
import {
  classifyMessage,
  createMcpProtocol,
} from "../../server/managed/mcp/protocol.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import * as documentTools from "../../server/managed/mcp/document-tools.mjs";

// Read tolerantly so the tests also run (and fail) on a tree without them.
const { documentKindsFor } = documentTools;
const FOLLOW_EMPTY = documentTools.FOLLOW_EMPTY ?? 3;
const catalogTier = documentTools.catalogTier ?? (() => NaN);
const FIND_HINTS = documentTools.FIND_HINTS ?? {};

const TENANT = "11111111-1111-4111-8111-111111111111";
const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const now = Date.now();
const ACTOR = {
  id: ID(100),
  tenantId: TENANT,
  objectId: ID(900),
  sessionId: ID(901),
  sessionVersion: "1",
  identityVersion: "1",
  verifiedAt: now - 1,
  expiresAt: now + 3600000,
  writableUntil: now + 3600000,
  eligible: true,
  complete: true,
  groupIds: [],
};

/**
 * A ranked search service over `hits` (in rank order, each a SearchHit:
 * `{ id, title, kind, tier, ... }`, or with objective `reference` a
 * SearchReference). `empty` positions stop at the read budget, as the real
 * service's scan does: they hold no hit and still return a next position.
 * `answer` adds the answer's fields (stage, corrected, capped, partial,
 * timeline), `indexed` the old search's flag; `folderPaths` asks for the
 * paths in `paths`, by folder id.
 */
function world({
  hits = [],
  entries = [],
  indexed = true,
  answer = { stage: "all" },
  empty = new Set(),
  reads = {},
  paths,
  comments,
} = {}) {
  const calls = [];
  const pagination = createCursorPagination(
    createCursorCodec({
      keys: [{ id: "unit", key: Buffer.alloc(32, 7) }],
      clock: Date.now,
    }),
  );
  const proposals = {
    pagination,
    tenantId: TENANT,
    searchDocuments: async ({ filters, position, limit }) => {
      calls.push({ filters, position, limit });
      const facts = {
        policyVersion: "7",
        ...(indexed === undefined ? {} : { indexed }),
        ...(indexed === false ? {} : answer),
      };
      // Each budget-stopped position yields nothing and moves on by one.
      const at = position ?? 0;
      if (empty.has(at))
        return { items: [], nextPosition: at + 1, exhausted: false, ...facts };
      const start = Math.max(0, at - empty.size);
      const listed = hits.filter(
        (hit) => !filters.kinds || filters.kinds.includes(hit.kind),
      );
      const items = listed.slice(start, start + limit);
      const next =
        start + limit < listed.length ? empty.size + start + limit : null;
      return {
        items,
        nextPosition: next,
        exhausted: next === null,
        ...facts,
        ...(paths && filters.folderPaths === true
          ? { folderPaths: { ...paths } }
          : {}),
        // DG-486: the route's first page carries the comment hits unless
        // asked not to.
        ...(comments && position === null && filters.withoutComments !== true
          ? { comments }
          : {}),
      };
    },
  };
  const stub = {};
  const protocol = createMcpProtocol({
    tools: createManagedTools({
      reads: { pagination, tenantId: TENANT, ...reads },
      writes: stub,
      history: stub,
      deletions: stub,
      personal: stub,
      proposals,
      moves: stub,
      catalog: {
        readAll: async () => ({ entries, problems: [] }),
      },
      references: {
        revisionReferences: async () => ({}),
        publicationReferences: async () => ({}),
      },
    }),
  });
  const call = async (args) => {
    const body = {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "find",
        arguments: { verb: "search", ...args },
      },
    };
    const response = await protocol.request(classifyMessage(body), {
      actor: ACTOR,
      requestId: "req-1",
      logger: () => {},
      bodyBytes: Buffer.byteLength(JSON.stringify(body)),
      era: "legacy",
    });
    assert.ok(response.result, JSON.stringify(response));
    return {
      ok: response.result.isError !== true,
      value: JSON.parse(response.result.content[0].text),
    };
  };
  return { call, calls };
}

const hit = (n, title, kind = "diagram", extra = {}) => ({
  id: ID(n),
  title,
  kind,
  folderId: ID(1),
  source: "head",
  titleMatch: (extra.tier ?? 0) <= 1,
  tier: 0,
  state: "draft",
  updatedAt: "2026-11-30T10:00:00.000Z",
  createdAt: "2026-11-01T10:00:00.000Z",
  owner: { id: ID(100), displayName: "Ada Example" },
  parts: [],
  more: 0,
  ...extra,
});
const names = (items) =>
  items.map((item) => item.title ?? item.id ?? item.reference);

/** Every page of one search, following nextCursor to its end. */
async function walk(call, args) {
  const pages = [];
  let cursor;
  do {
    const { ok, value } = await call({
      ...args,
      ...(cursor ? { cursor } : {}),
    });
    assert.ok(ok, JSON.stringify(value));
    pages.push(value);
    cursor = value.nextCursor;
  } while (cursor && pages.length < 20);
  assert.equal(cursor, null);
  return pages;
}

test("the kind filter and the ranked search's flags reach the search service", async () => {
  const { call, calls } = world({
    hits: [hit(10, "Shop note", "doc"), hit(11, "Shop diagram", "diagram")],
  });
  for (const want of ["diagram", "include", "any"]) {
    calls.length = 0;
    const { ok, value } = await call({ query: "shop", kind: want });
    assert.ok(ok, JSON.stringify(value));
    assert.deepEqual(calls[0].filters.kinds, documentKindsFor(want), want);
  }
  // DG-481: one ranked search, without its comment search, with the
  // folder paths; no title pass and no id exclusion.
  for (const { filters } of calls) {
    assert.equal(filters.query, "shop");
    assert.equal(filters.ranked, true);
    assert.equal(filters.withoutComments, true);
    assert.equal(filters.folderPaths, true);
    for (const gone of ["titleOnly", "withoutTitleHits", "excludeIds"])
      assert.equal(Object.hasOwn(filters, gone), false, gone);
  }
  // A page of diagrams is not filled from a page of other kinds: with
  // limit 1 the one diagram comes first, past the note before it.
  const pages = await walk(call, { query: "shop", kind: "diagram", limit: 1 });
  assert.deepEqual(names(pages[0].items), ["Shop diagram"]);
  assert.deepEqual(
    pages.flatMap((page) => names(page.items)),
    ["Shop diagram"],
  );
  for (const page of pages.slice(0, -1)) assert.ok(page.items.length > 0);
});

test("a page the read budget left empty is followed: no empty page with a cursor while matches follow", async () => {
  const empty = new Set(
    Array.from({ length: FOLLOW_EMPTY }, (_, index) => index),
  );
  const { call, calls } = world({ hits: [hit(10, "Ledger")], empty });
  const { ok, value } = await call({ query: "ledger", kind: "diagram" });
  assert.ok(ok, JSON.stringify(value));
  // Page one followed FOLLOW_EMPTY empty scans, then found the match.
  assert.deepEqual(names(value.items), ["Ledger"]);
  assert.equal(calls.length, FOLLOW_EMPTY + 1);
  assert.equal(value.nextCursor, null);
  assert.equal(Object.hasOwn(value, "hint"), false);
  // Past FOLLOW_EMPTY empty scans a page stops, empty, with a cursor and
  // the hint that says to follow it; the next page holds the match.
  const longer = world({
    hits: [hit(10, "Ledger")],
    empty: new Set(Array.from({ length: FOLLOW_EMPTY + 1 }, (_, n) => n)),
  });
  const first = await longer.call({ query: "ledger", kind: "diagram" });
  assert.deepEqual(first.value.items, []);
  assert.ok(first.value.nextCursor);
  assert.equal(first.value.hint, FIND_HINTS.emptyMore);
  assert.equal(longer.calls.length, FOLLOW_EMPTY + 1);
  const pages = await walk(longer.call, { query: "ledger", kind: "diagram" });
  assert.deepEqual(
    pages.flatMap((page) => names(page.items)),
    ["Ledger"],
  );
});

test("the catalog contributes to page one while documents still match", async () => {
  const hits = Array.from({ length: 10 }, (_, index) =>
    hit(10 + index, `Postgres replica ${index}`, "diagram", { tier: 1 }),
  );
  const { call, calls } = world({
    hits,
    entries: [
      { name: "aws/database/rds", label: "RDS", aliases: ["postgres"] },
      { name: "azure/database/pg", label: "Azure Postgres" },
    ],
  });
  const { ok, value } = await call({ query: "postgres", limit: 4 });
  assert.ok(ok, JSON.stringify(value));
  // The documents' share of page one: the page less the catalog's half;
  // the entries come after the documents of their tier.
  assert.equal(calls[0].limit, 2);
  assert.deepEqual(
    value.items.map((item) => item.source),
    ["ws", "ws", "catalog", "catalog"],
  );
  assert.ok(value.nextCursor);
});

test("a page keeps the search's order and puts each catalog entry after every document of its tier or a better one", async () => {
  // The search's order, by tier: an exact title, a title, a named part,
  // body text.
  const { call } = world({
    hits: [
      hit(13, "Payments", "diagram", { tier: 0 }),
      hit(12, "Payments flow", "diagram", { tier: 1 }),
      hit(11, "Runbook", "doc", { tier: 2 }),
      hit(10, "Notes", "doc", { tier: 3 }),
    ],
    entries: [
      { name: "vendor/misc/ledger", label: "Ledger", tags: ["payments"] },
      { name: "vendor/finance/payments", label: "Pay" },
      { name: "vendor/finance/card", label: "Card", aliases: ["payments-api"] },
    ],
  });
  const pages = await walk(call, { query: "payments", limit: 20 });
  assert.equal(pages.length, 1);
  assert.deepEqual(
    pages[0].items.map((item) => [
      item.source === "catalog" ? item.id : item.title,
      item.match,
    ]),
    [
      ["Payments", "title"],
      ["vendor/finance/payments", "title"],
      ["Payments flow", "title"],
      ["vendor/finance/card", "title"],
      ["Runbook", "named"],
      ["vendor/misc/ledger", "named"],
      ["Notes", "text"],
    ],
  );
  // Stage `all`: no hint.
  assert.equal(pages[0].stage, "all");
  assert.equal(Object.hasOwn(pages[0], "hint"), false);
});

test("catalogTier: the query as the name, its last segment or the label; inside a name, label or alias; a tag only", () => {
  assert.equal(catalogTier({ name: "aws/compute/ec2", label: "X" }, "ec2"), 0);
  assert.equal(catalogTier({ name: "a/b/c", label: "EC2" }, "ec2"), 0);
  assert.equal(catalogTier({ name: "a/b/c", label: "X" }, "a/b/c"), 0);
  assert.equal(
    catalogTier({ name: "a/b/c", label: "X", aliases: ["Instance"] }, "inst"),
    1,
  );
  assert.equal(catalogTier({ name: "a/b/gateway-1", label: "X" }, "gate"), 1);
  assert.equal(catalogTier({ name: "a/b/c", label: "Big EC2" }, "ec2"), 1);
  assert.equal(
    catalogTier({ name: "a/b/c", label: "X", tags: ["vm"] }, "vm"),
    2,
  );
});

test("each item says how it matched: its tier's match, and the words it lacks", async () => {
  const { call } = world({
    answer: { stage: "any" },
    hits: [
      hit(10, "Edge", "diagram", { tier: 4, missing: ["mesh"] }),
      hit(11, "Edges", "diagram", { tier: 5 }),
    ],
  });
  const { value } = await call({ query: "edge mesh", kind: "diagram" });
  assert.deepEqual(
    value.items.map((item) => [item.match, item.missing]),
    [
      ["partial", ["mesh"]],
      ["fragment", undefined],
    ],
  );
  assert.deepEqual(documentTools.MATCH_OF_TIER, [
    "title",
    "title",
    "named",
    "text",
    "partial",
    "fragment",
  ]);
});

test("a hint says what ran whenever the stage is not `all`", async () => {
  const one = [hit(10, "Edge", "diagram", { tier: 3 })];
  const page = async (answer, hits = one, args = {}) => {
    const { ok, value } = await world({ answer, hits }).call({
      query: "edge",
      kind: "diagram",
      ...args,
    });
    assert.ok(ok, JSON.stringify(value));
    return value;
  };
  const all = await page({ stage: "all" });
  assert.equal(all.stage, "all");
  assert.equal(Object.hasOwn(all, "hint"), false);
  for (const stage of ["any", "infix"]) {
    const value = await page({ stage });
    assert.equal(value.stage, stage);
    assert.equal(value.hint, FIND_HINTS[stage]);
  }
  const none = await page({ stage: "none" }, []);
  assert.equal(none.stage, "none");
  assert.equal(none.hint, FIND_HINTS.none);
  assert.deepEqual(none.items, []);
  const noneAny = await page({ stage: "none" }, [], { mode: "any" });
  assert.equal(noneAny.hint, FIND_HINTS.noneAny);
  const corrected = await page({ stage: "corrected", corrected: "edge" });
  assert.equal(corrected.corrected, "edge");
  assert.equal(corrected.hint, FIND_HINTS.corrected("edge"));
  assert.match(corrected.hint, /"edge"/);
  // A corrected spelling only comes with stage `corrected`.
  const stray = await page({ stage: "all", corrected: "edge" });
  assert.equal(Object.hasOwn(stray, "corrected"), false);
  // An empty page at stage `all`, a capped and a partial answer say so too.
  const empty = await page({ stage: "all" }, []);
  assert.equal(empty.hint, FIND_HINTS.empty);
  // DG-514: a range never moves the stage, so an empty ranged page says the
  // range holds nothing rather than describing the stage's items.
  for (const stage of ["all", "infix", "any"]) {
    const ranged = await page({ stage }, [], { from: "2001-01-01" });
    assert.equal(ranged.stage, stage);
    assert.equal(ranged.hint, FIND_HINTS.emptyRange);
  }
  const rangedTo = await page({ stage: "all" }, [], { to: "2001-01-02" });
  assert.equal(rangedTo.hint, FIND_HINTS.emptyRange);
  const rangedNone = await page({ stage: "none" }, [], { from: "2001-01-01" });
  assert.equal(rangedNone.hint, FIND_HINTS.none);
  const rangedHits = await page({ stage: "infix" }, one, {
    from: "2001-01-01",
  });
  assert.equal(rangedHits.hint, FIND_HINTS.infix);
  const capped = await page({ stage: "any", capped: true });
  assert.equal(capped.capped, true);
  assert.equal(capped.hint, `${FIND_HINTS.any} ${FIND_HINTS.capped}`);
  const partial = await page({ stage: "all", partial: true });
  assert.equal(partial.partial, true);
  assert.equal(partial.hint, FIND_HINTS.partial);
  // Every hint is fixed text: only a corrected spelling is the search's.
  for (const text of Object.values(FIND_HINTS))
    if (typeof text === "string") assert.doesNotMatch(text, /\$\{/);
});

/** A part as the ranked search answers it. */
const part = (type, id, label, snippet) => ({
  type,
  id,
  label,
  labelRanges: [],
  snippet: { text: snippet, ranges: [[0, 4]] },
  link: `/d/x#${id}`,
});

test("the owner's evidence budget (2026-12-01): two parts add at most 120 tokens to an item, ten items at most 1,500", async () => {
  const long = `${'Quoted "words" and \\ slashes, '.repeat(20)}end`;
  const hits = Array.from({ length: 10 }, (_, index) =>
    hit(10 + index, `Payments service ${index}`, "doc", {
      tier: 3,
      tags: ["payments", "platform"],
      parts: [
        part(
          "section",
          `payments-and-settlements-${index}`,
          "A".repeat(90),
          long,
        ),
        part("element", "api", "API gateway for the payment rails", long),
        part("slide", "s1", "Third part", long),
      ],
      more: 4,
    }),
  );
  const { call } = world({ hits });
  const shown = await call({ query: "payments", limit: 10 });
  const bare = await call({
    query: "payments",
    limit: 10,
    snippets: false,
  });
  assert.ok(shown.ok, JSON.stringify(shown.value));
  assert.ok(bare.ok, JSON.stringify(bare.value));
  assert.equal(shown.value.items.length, 10);
  const tokens = (value) => JSON.stringify(value).length / 4;
  let total = 0;
  for (const [index, item] of shown.value.items.entries()) {
    const without = bare.value.items[index];
    assert.equal(without.id, item.id);
    assert.equal(Object.hasOwn(without, "parts"), false);
    // snippets: false drops the parts only.
    const { parts, ...rest } = item;
    assert.deepEqual(rest, without);
    const added = tokens(item) - tokens(without);
    assert.ok(added <= 120, `item ${index} adds ${added} tokens`);
    total += added;
    assert.ok(parts.length >= 1 && parts.length <= documentTools.FIND_PARTS);
    for (const evidence of parts) {
      assert.ok(
        evidence.snippet === undefined || evidence.snippet.length <= 160,
      );
      assert.deepEqual(
        Object.keys(evidence).filter(
          (key) =>
            !["type", "id", "title", "snippet", "directive"].includes(key),
        ),
        [],
      );
    }
    assert.ok(parts[0].snippet.length > 0);
  }
  assert.ok(total <= 1500, `ten items add ${total} tokens`);
  // Short parts keep both snippets and a directive where one inserts them.
  const short = world({
    hits: [
      hit(10, "Payments", "doc", {
        parts: [
          part("element", "api", "API", "The payments API."),
          part("step", "st-abc1", "Pay", "Pay the invoice."),
        ],
      }),
    ],
  });
  const { value } = await short.call({ query: "payments" });
  assert.deepEqual(value.items[0].parts, [
    {
      type: "element",
      id: "api",
      title: "API",
      snippet: "The payments API.",
      directive: `::element{ref="ws/${ID(10)}" node="api"}`,
    },
    {
      type: "step",
      id: "st-abc1",
      title: "Pay",
      snippet: "Pay the invoice.",
      directive: `::story{ref="ws/${ID(10)}" step="st-abc1"}`,
    },
  ]);
  // A part no directive inserts (a slide, a nested element) has none.
  const none = world({
    hits: [
      hit(10, "Payments", "doc", {
        parts: [
          part("slide", "s1", "Pay", "Pay."),
          part("element", "group.api", "API", "API."),
        ],
      }),
    ],
  });
  const plain = await none.call({ query: "payments" });
  assert.ok(plain.value.items[0].parts.every((p) => !("directive" in p)));
});

test("partTypes lists parts: objective reference, one item per part, no catalog entry", async () => {
  const reference = (n, documentN, partId, usedIn) =>
    hit(documentN, "Payments", "diagram", {
      part: part("element", partId, `Box ${partId}`, "The payments box."),
      reference: `ws/${ID(documentN)}`,
      usedIn,
      tier: undefined,
      titleMatch: undefined,
      parts: undefined,
      more: undefined,
    });
  const { call, calls } = world({
    hits: [reference(1, 10, "api", 2), reference(2, 10, "db", 0)],
    entries: [{ name: "vendor/finance/payments", label: "Payments" }],
  });
  const { ok, value } = await call({
    query: "payments",
    partTypes: ["element"],
  });
  assert.ok(ok, JSON.stringify(value));
  assert.equal(calls[0].filters.objective, "reference");
  assert.deepEqual(calls[0].filters.partTypes, ["element"]);
  // The same document twice, once per part; the catalog is not read.
  assert.deepEqual(
    value.items.map((item) => [item.id, item.parts[0].id, item.usedIn]),
    [
      [ID(10), "api", 2],
      [ID(10), "db", 0],
    ],
  );
  assert.ok(value.items.every((item) => item.source === "ws"));
  assert.equal(
    value.items[0].parts[0].directive,
    `::element{ref="ws/${ID(10)}" node="api"}`,
  );
});

test("the ranked arguments reach the search as given; a date or tag filter leaves the catalog out", async () => {
  const entries = [{ name: "vendor/finance/payments", label: "Payments" }];
  const args = {
    mode: "any",
    dateField: "updated",
    from: "2026-01-01",
    to: "2026-12-01",
    area: "shared",
    tags: ["payments"],
  };
  for (const [key, given] of Object.entries(args)) {
    const { call, calls } = world({ hits: [hit(10, "Payments")], entries });
    const { ok, value } = await call({ query: "payments", [key]: given });
    assert.ok(ok, `${key}: ${JSON.stringify(value)}`);
    assert.deepEqual(calls[0].filters[key], given, key);
    // `mode` ranks documents differently; the others narrow documents only.
    assert.equal(
      value.items.some((item) => item.source === "catalog"),
      key === "mode",
      key,
    );
  }
});

test("the ranked arguments need a query and are refused with kind catalog", async () => {
  const { call, calls } = world({ hits: [hit(10, "Payments")] });
  const catalogOnly = /catalog entries are not ranked documents/;
  for (const [args, said] of [
    [{ mode: "any" }, /mode: give a query too/],
    [{ snippets: false }, /snippets: give a query too/],
    [{ timeline: true }, /timeline: give a query too/],
    [{ tags: ["payments"] }, /tags: give a query too/],
    [{ query: "payments", kind: "catalog", mode: "any" }, catalogOnly],
    [
      { query: "payments", kind: "catalog", partTypes: ["element"] },
      catalogOnly,
    ],
    [{ query: "payments", kind: "catalog", snippets: false }, catalogOnly],
    [{ query: "payments", kind: "catalog", timeline: true }, catalogOnly],
  ]) {
    const refused = await call(args);
    assert.equal(refused.ok, false, JSON.stringify(args));
    assert.equal(refused.value.code, "invalid-request", JSON.stringify(args));
    assert.match(
      JSON.stringify(refused.value.issues),
      said,
      JSON.stringify(args),
    );
  }
  // Unknown values are refused by the input schema.
  const unknown = await call({ query: "payments", mode: "some" });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.value.code, "invalid-request");
  assert.equal(calls.length, 0);
});

test("indexed: false says the old search answered: no stage, a match from the title", async () => {
  const hits = [
    hit(10, "Shop", "diagram", { tier: undefined, titleMatch: true }),
    hit(11, "Notes", "diagram", { tier: undefined, titleMatch: false }),
  ];
  const fallback = await world({
    hits,
    indexed: false,
    answer: { stage: "corrected", corrected: "shop" },
  }).call({ query: "shop" });
  assert.ok(fallback.ok, JSON.stringify(fallback.value));
  assert.equal(fallback.value.indexed, false);
  for (const key of ["stage", "corrected", "hint"])
    assert.equal(Object.hasOwn(fallback.value, key), false, key);
  assert.deepEqual(
    fallback.value.items.map((item) => item.match),
    ["title", "text"],
  );
  const ranked = await world({ hits, indexed: true }).call({ query: "shop" });
  assert.ok(ranked.ok, JSON.stringify(ranked.value));
  assert.equal(Object.hasOwn(ranked.value, "indexed"), false);
  assert.equal(ranked.value.stage, "all");
});

test("the timeline comes only when asked for", async () => {
  // DG-514: the search's own timeline, its per-kind series included, passes
  // through unchanged, also when the range keeps no item.
  const timeline = {
    unit: "month",
    start: "2026-10-01",
    end: "2026-11-30",
    updated: [1, 2],
    created: [0, 3],
    byKind: {
      diagram: { updated: [1, 0], created: [0, 1] },
      story: { updated: [0, 2], created: [0, 2] },
    },
  };
  const { call } = world({
    hits: [hit(10, "Payments")],
    answer: { stage: "all", timeline },
  });
  const plain = await call({ query: "payments" });
  assert.equal(Object.hasOwn(plain.value, "timeline"), false);
  const asked = await call({ query: "payments", timeline: true });
  assert.deepEqual(asked.value.timeline, timeline);
  const empty = await world({
    hits: [],
    answer: { stage: "all", timeline },
  }).call({ query: "payments", timeline: true, from: "2001-01-01" });
  assert.ok(empty.ok, JSON.stringify(empty.value));
  assert.deepEqual(empty.value.items, []);
  assert.equal(empty.value.hint, FIND_HINTS.emptyRange);
  assert.deepEqual(empty.value.timeline, timeline);
});

test("the cursor walks every match once, keeps its page size and is bound to its arguments", async () => {
  const hits = Array.from({ length: 7 }, (_, index) =>
    hit(10 + index, `Gateway ${index}`, "diagram", { tier: 1 }),
  );
  const entries = Array.from({ length: 5 }, (_, index) => ({
    name: `vendor/net/gateway-${index}`,
    label: `Gateway ${index}`,
  }));
  const { call } = world({ hits, entries });
  const seen = [];
  let cursor;
  let pages = 0;
  do {
    const { ok, value } = await call({
      query: "gateway",
      ...(cursor ? { cursor } : { limit: 3 }),
    });
    assert.ok(ok, JSON.stringify(value));
    assert.ok(value.items.length > 0 || value.nextCursor === null);
    assert.ok(value.items.length <= 3);
    seen.push(...value.items.map((item) => item.reference));
    cursor = value.nextCursor;
    pages++;
    if (pages === 1) {
      for (const other of [
        { query: "gateway", cursor, limit: 5 },
        { query: "gate", cursor },
        { query: "gateway", cursor, mode: "any" },
        { query: "gateway", cursor, kind: "diagram" },
      ]) {
        const refused = await call(other);
        assert.equal(refused.ok, false, JSON.stringify(other));
        assert.equal(refused.value.code, "invalid-cursor");
      }
      // The old cursor (with carried title hits) is refused.
      const head = cursor.slice(
        0,
        cursor.indexOf(".", cursor.indexOf(".") + 1),
      );
      const old = await call({ query: "gateway", cursor: `${head}.3~-~-~` });
      assert.equal(old.ok, false);
      assert.equal(old.value.code, "invalid-cursor");
    }
  } while (cursor && pages < 10);
  assert.equal(cursor, null);
  assert.equal(new Set(seen).size, seen.length);
  assert.equal(seen.length, 12);
});

test("folder keeps the documents in a folder's tree, with their folder paths, and leaves the catalog out", async () => {
  const FOLDER = ID(5);
  const asked = [];
  const getFolder = async ({ folderId }) => {
    asked.push(folderId);
    if (folderId !== FOLDER) {
      const error = new Error("not found");
      error.name = "StoreError";
      error.code = "not-found";
      throw error;
    }
    return { value: { id: FOLDER }, etag: "e" };
  };
  const { call, calls } = world({
    hits: [hit(10, "Gateway", "diagram", { tags: ["edge"] })],
    entries: [{ name: "vendor/net/gateway", label: "Gateway" }],
    paths: { [ID(1)]: "Personal/Plans\u0007 east" },
    reads: { getFolder },
  });
  const { ok, value } = await call({ query: "gateway", folder: FOLDER });
  assert.ok(ok, JSON.stringify(value));
  assert.deepEqual(asked, [FOLDER]);
  assert.equal(value.nextCursor, null);
  // No catalog entry: catalog entries are not in folders. The item carries
  // the hit's facts (the owner as a display name) and how it matched.
  assert.deepEqual(value.items, [
    {
      source: "ws",
      id: ID(10),
      kind: "diagram",
      title: "Gateway",
      folderId: ID(1),
      folderPath: "Personal/Plans east",
      reference: `ws/${ID(10)}`,
      directive: `::diagram{ref="ws/${ID(10)}"}`,
      state: "draft",
      updatedAt: "2026-11-30T10:00:00.000Z",
      createdAt: "2026-11-01T10:00:00.000Z",
      owner: "Ada Example",
      tags: ["edge"],
      match: "title",
    },
  ]);
  assert.ok(calls.every((entry) => entry.filters.withinFolderId === FOLDER));
  assert.ok(calls.every((entry) => entry.filters.folderPaths === true));
  // Without folder the catalog comes back, and the search is not scoped.
  calls.length = 0;
  const all = await call({ query: "gateway" });
  assert.deepEqual(
    all.value.items.map((item) => item.source),
    ["ws", "catalog"],
  );
  assert.ok(calls.every((entry) => !("withinFolderId" in entry.filters)));
  // A folder the person may not read, or no folder at all: not-found.
  const hidden = await call({ query: "gateway", folder: ID(6) });
  assert.equal(hidden.ok, false);
  assert.equal(hidden.value.code, "not-found");
  // A folder holds no catalog entry, and lists nothing without a query.
  for (const args of [
    { query: "gateway", folder: FOLDER, kind: "catalog" },
    { folder: FOLDER },
    { query: "gateway", folder: "not-a-uuid" },
  ]) {
    const refused = await call(args);
    assert.equal(refused.ok, false, JSON.stringify(args));
    assert.equal(refused.value.code, "invalid-request", JSON.stringify(args));
  }
  // A cursor is bound to its folder.
  const twoHits = world({
    hits: [hit(10, "Gateway a"), hit(11, "Gateway b")],
    reads: { getFolder },
  });
  const first = await twoHits.call({
    query: "gateway",
    folder: FOLDER,
    limit: 1,
  });
  assert.ok(first.value.nextCursor);
  const moved = await twoHits.call({
    query: "gateway",
    cursor: first.value.nextCursor,
  });
  assert.equal(moved.ok, false);
  assert.equal(moved.value.code, "invalid-cursor");
});

test("without a query, a listing page the read budget left empty is followed", async () => {
  // The person's own documents: the first FOLLOW_EMPTY positions stop at
  // the read budget with nothing readable, the next holds a diagram.
  const asked = [];
  const listDocuments = async ({ position }) => {
    const at = position ?? 0;
    asked.push(at);
    if (at < FOLLOW_EMPTY)
      return {
        items: [],
        nextPosition: at + 1,
        exhausted: false,
        policyVersion: "7",
      };
    return {
      items: [
        { id: ID(10), title: "Own diagram", kind: "diagram", folderId: ID(1) },
      ],
      nextPosition: null,
      exhausted: true,
      policyVersion: "7",
    };
  };
  const { call } = world({ reads: { listDocuments } });
  const { ok, value } = await call({ kind: "diagram" });
  assert.ok(ok, JSON.stringify(value));
  assert.deepEqual(names(value.items), ["Own diagram"]);
  assert.deepEqual(asked, [0, 1, 2, 3]);
});

test("DG-486: comments: true asks the first page for its comment hits and returns them bounded", async () => {
  const thread = ID(300);
  const commentHit = {
    threadId: thread,
    entryId: ID(301),
    documentId: ID(10),
    documentTitle: "Shop\u0007 note",
    documentKind: "doc",
    folderId: ID(20),
    anchorLabel: "Orders",
    part: { type: "element", id: "orders", label: "Orders" },
    status: "open",
    author: { id: ID(100), displayName: "Ada Example", markerColor: 0 },
    snippet: "The prod endpoint\nis slow.",
    snippetRanges: [{ start: 9, end: 17 }],
    createdAt: "2026-11-30T10:00:00.000Z",
    updatedAt: "2026-11-30T11:00:00.000Z",
    link: `#m/doc/${ID(10)}&comment=${thread}`,
    stage: "any",
    missing: ["latency"],
  };
  // A hit of a corrected search carries the words it searched for.
  const correctedHit = {
    ...commentHit,
    threadId: ID(302),
    entryId: ID(303),
    part: null,
    // A folder id that is no UUID is passed on as null.
    folderId: "team",
    link: `#m/doc/${ID(10)}&comment=${ID(302)}`,
    stage: "corrected",
    corrected: "shop\u0007 kubernetes",
    missing: undefined,
  };
  const { call, calls } = world({
    hits: [hit(10, "Shop note", "doc"), hit(11, "Shop diagram")],
    comments: [commentHit, correctedHit],
  });
  const first = await call({ query: "shop", comments: true, limit: 1 });
  assert.ok(first.ok, JSON.stringify(first.value));
  assert.equal(calls[0].filters.withoutComments, false);
  assert.deepEqual(first.value.comments, [
    {
      threadId: thread,
      documentId: ID(10),
      documentTitle: "Shop note",
      documentKind: "doc",
      folderId: ID(20),
      part: { type: "element", id: "orders", label: "Orders" },
      status: "open",
      author: "Ada Example",
      snippet: "The prod endpoint is slow.",
      updatedAt: "2026-11-30T11:00:00.000Z",
      link: `#m/doc/${ID(10)}&comment=${thread}`,
      stage: "any",
      missing: ["latency"],
    },
    {
      threadId: ID(302),
      documentId: ID(10),
      documentTitle: "Shop note",
      documentKind: "doc",
      folderId: null,
      status: "open",
      author: "Ada Example",
      snippet: "The prod endpoint is slow.",
      updatedAt: "2026-11-30T11:00:00.000Z",
      link: `#m/doc/${ID(10)}&comment=${ID(302)}`,
      stage: "corrected",
      corrected: "shop kubernetes",
    },
  ]);
  // A later page asks for none and carries none; the cursor is the same
  // one a search without comments issues (the sealed filters are).
  calls.length = 0;
  const second = await call({
    query: "shop",
    comments: true,
    cursor: first.value.nextCursor,
  });
  assert.ok(second.ok, JSON.stringify(second.value));
  assert.equal(calls[0].filters.withoutComments, true);
  assert.equal(Object.hasOwn(second.value, "comments"), false);
  const plain = await call({ query: "shop", limit: 1 });
  assert.equal(Object.hasOwn(plain.value, "comments"), false);
  assert.equal(
    (await call({ query: "shop", cursor: first.value.nextCursor })).ok,
    true,
  );
  // An empty first page still says so; comments need a query and documents.
  const none = world({ hits: [], comments: [] });
  assert.deepEqual(
    (await none.call({ query: "zzz", comments: true })).value.comments,
    [],
  );
  for (const args of [
    { comments: true },
    { query: "shop", kind: "catalog", comments: true },
  ]) {
    const refused = await call(args);
    assert.equal(refused.ok, false, JSON.stringify(args));
    assert.match(JSON.stringify(refused.value), /comments/);
  }
});
