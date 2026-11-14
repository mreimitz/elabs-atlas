/**
 * DG-331 (Query milestone): the find facade's `search` verb with a query
 * (reference_search until the contract's 2.0.0), over fake route adapters.
 * One test per rule: the kind filter reaches the search service (and so
 * its SQL candidate query) instead of filtering a fetched page; a page the
 * read budget left empty is followed, so no page is empty with a cursor
 * while matches follow; the catalog contributes to page one; a page is
 * ranked (exact title or name, then title, label or alias, then a heading
 * or other named part, then body text); the title pass (the web app's
 * DG-284 Q7) puts every title hit before every body hit across pages;
 * `folder` scopes the documents in the search and leaves the catalog out;
 * `indexed: false` reports the full-scan fallback; the cursor walks every
 * match once and keeps its page size. No network, no DB; the statement
 * cost is measured against PostgreSQL in
 * scripts/integration/managed-mcp-call-cost.test.mjs.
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
import * as readModels from "../../server/managed/repositories/read-models.mjs";

// Read tolerantly so the tests also run (and fail) on a tree without them.
const { documentKindsFor } = documentTools;
const EXCLUDE_IDS_MAX = readModels.EXCLUDE_IDS_MAX ?? 20;
const FOLLOW_EMPTY = documentTools.FOLLOW_EMPTY ?? 3;
const RANK = documentTools.RANK ?? { exact: 0, name: 1, heading: 2, body: 3 };
const documentRank = documentTools.documentRank ?? (() => NaN);
const catalogRank = documentTools.catalogRank ?? (() => NaN);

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
 * A search service over `hits` (in id order, each `{ id, title, kind,
 * titleMatch, matches }`). `empty` positions stop at the read budget, as
 * the real service's scan does: they hold no hit and still return a next
 * position. `titleOnly` keeps the title hits (`titleMatch`) and
 * `withoutTitleHits` leaves them out, as the real service does, and
 * `excludeIds` leaves those documents out of the candidates;
 * `folderPaths` asks for the paths in
 * `paths`, by folder id.
 */
function world({
  hits = [],
  entries = [],
  indexed,
  empty = new Set(),
  reads = {},
  paths,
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
      // Each budget-stopped position yields nothing and moves on by one.
      const at = position ?? 0;
      if (empty.has(at))
        return {
          items: [],
          nextPosition: at + 1,
          exhausted: false,
          policyVersion: "7",
          ...(indexed === undefined ? {} : { indexed }),
        };
      const start = Math.max(0, at - empty.size);
      const listed = hits.filter(
        (hit) =>
          (!filters.kinds || filters.kinds.includes(hit.kind)) &&
          (!filters.titleOnly || hit.titleMatch === true) &&
          (!filters.withoutTitleHits || hit.titleMatch !== true) &&
          !(filters.excludeIds ?? []).includes(hit.id),
      );
      const items = listed.slice(start, start + limit);
      const next =
        start + limit < listed.length ? empty.size + start + limit : null;
      return {
        items,
        nextPosition: next,
        exhausted: next === null,
        policyVersion: "7",
        ...(indexed === undefined ? {} : { indexed }),
        ...(paths && filters.folderPaths === true
          ? { folderPaths: { ...paths } }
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
  titleMatch: false,
  matches: [],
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

test("the kind filter reaches the search service: a kind's document kinds are a search filter", async () => {
  const { call, calls } = world({
    hits: [
      hit(10, "Shop note", "doc", { titleMatch: true }),
      hit(11, "Shop diagram", "diagram", { titleMatch: true }),
    ],
  });
  for (const want of ["diagram", "include", "any"]) {
    calls.length = 0;
    const { ok, value } = await call({ query: "shop", kind: want });
    assert.ok(ok, JSON.stringify(value));
    assert.deepEqual(calls[0].filters.kinds, documentKindsFor(want), want);
  }
  // A page of diagrams is not filled from a page of other kinds: with
  // limit 1 the one diagram comes first, past the note before it. DG-331:
  // the title pass found it; its cursor runs the whole search for body
  // hits, which holds no other diagram, so that page is the last.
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
  const { call, calls } = world({
    hits: [hit(10, "Ledger", "diagram", { titleMatch: true })],
    empty,
  });
  const pages = await walk(call, { query: "ledger", kind: "diagram" });
  // Page one holds the match: its title pass followed FOLLOW_EMPTY empty
  // scans, then found it.
  assert.deepEqual(names(pages[0].items), ["Ledger"]);
  assert.equal(
    calls.filter((entry) => entry.filters.titleOnly === true).length,
    FOLLOW_EMPTY + 1,
  );
  // DG-331: the whole search after the title pass meets the same empty
  // scans; the match comes once, and no page but the last is empty.
  assert.deepEqual(
    pages.flatMap((page) => names(page.items)),
    ["Ledger"],
  );
  for (const page of pages.slice(0, -1)) assert.ok(page.items.length > 0);
  // Each page follows at most FOLLOW_EMPTY empty scans.
  assert.ok(calls.length <= pages.length * (FOLLOW_EMPTY + 1));
});

test("the catalog contributes to page one while documents still match", async () => {
  const hits = Array.from({ length: 10 }, (_, index) =>
    hit(10 + index, `Postgres replica ${index}`, "diagram", {
      titleMatch: true,
    }),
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
  assert.equal(value.items.length, 4);
  assert.deepEqual(
    value.items.filter((item) => item.source === "catalog").length,
    2,
  );
  // The documents' share of page one: the page less the catalog's half.
  assert.equal(calls[0].limit, 2);
  assert.ok(value.nextCursor);
});

test("a page is ranked: exact title or name, then title, label or alias, then a heading, then body text", async () => {
  const { call } = world({
    hits: [
      hit(10, "Notes", "doc", {
        matches: [{ field: "description", value: "about payments" }],
      }),
      hit(11, "Runbook", "doc", {
        matches: [{ field: "boxTitle", value: "Payments" }],
      }),
      hit(12, "Payments flow", "diagram", { titleMatch: true }),
      hit(13, "Payments", "diagram", { titleMatch: true }),
    ],
    entries: [
      { name: "vendor/misc/ledger", label: "Ledger", tags: ["payments"] },
      { name: "vendor/finance/payments", label: "Pay" },
      { name: "vendor/finance/card", label: "Card", aliases: ["payments-api"] },
    ],
  });
  // DG-331: a page that holds title hits ends with them (and the catalog
  // entries beside them); its cursor runs the whole search for the rest.
  const pages = await walk(call, { query: "payments", limit: 20 });
  assert.deepEqual(
    pages.map((page) =>
      page.items.map((item) =>
        item.source === "catalog" ? item.id : item.title,
      ),
    ),
    [
      [
        "Payments",
        "vendor/finance/payments",
        "Payments flow",
        "vendor/finance/card",
        "vendor/misc/ledger",
      ],
      ["Runbook", "Notes"],
    ],
  );
});

test("the rank helpers: each tier", () => {
  assert.equal(
    documentRank({ title: "Ä  Shop", titleMatch: true }, "a shop"),
    RANK.exact,
  );
  assert.equal(
    documentRank({ title: "Shop floor", titleMatch: true }, "shop"),
    RANK.name,
  );
  assert.equal(
    documentRank({ title: "X", matches: [{ field: "id" }] }, "shop"),
    RANK.heading,
  );
  assert.equal(
    documentRank(
      {
        title: "X",
        matches: [{ field: "boxTitle" }, { field: "description" }],
      },
      "shop",
    ),
    RANK.body,
  );
  assert.equal(documentRank({ title: "X", matches: [] }, "shop"), RANK.body);
  assert.equal(
    catalogRank({ name: "aws/compute/ec2", label: "EC2" }, "ec2"),
    RANK.exact,
  );
  assert.equal(catalogRank({ name: "a/b/c", label: "EC2" }, "ec2"), RANK.exact);
  assert.equal(
    catalogRank({ name: "a/b/c", label: "X", aliases: ["Instance"] }, "inst"),
    RANK.name,
  );
  assert.equal(
    catalogRank({ name: "a/b/c", label: "X", tags: ["vm"] }, "vm"),
    RANK.heading,
  );
});

test("indexed: false says the search ran without the search index", async () => {
  const hits = [hit(10, "Shop", "diagram", { titleMatch: true })];
  const fallback = await world({ hits, indexed: false }).call({
    query: "shop",
  });
  assert.ok(fallback.ok, JSON.stringify(fallback.value));
  assert.equal(fallback.value.indexed, false);
  const narrowed = await world({ hits, indexed: true }).call({ query: "shop" });
  assert.ok(narrowed.ok, JSON.stringify(narrowed.value));
  assert.equal(Object.hasOwn(narrowed.value, "indexed"), false);
});

test("the cursor walks every match once and keeps the page size it was issued with", async () => {
  const hits = Array.from({ length: 7 }, (_, index) =>
    hit(10 + index, `Gateway ${index}`, "diagram", { titleMatch: true }),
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
    // DG-331: only the last page may be empty (the whole search after a
    // page of title hits found nothing more).
    assert.ok(value.items.length > 0 || value.nextCursor === null);
    assert.ok(value.items.length <= 3);
    seen.push(...value.items.map((item) => item.reference));
    cursor = value.nextCursor;
    pages++;
    if (pages === 1) {
      const changed = await call({ query: "gateway", cursor, limit: 5 });
      assert.equal(changed.ok, false);
      const other = await call({ query: "gate", cursor });
      assert.equal(other.ok, false);
    }
  } while (cursor && pages < 10);
  assert.equal(cursor, null);
  assert.equal(new Set(seen).size, seen.length);
  assert.equal(seen.length, 12);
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

test("the title pass: every title hit comes before every body hit, across pages", async () => {
  // In id order the body hits come first; the title pass still leads.
  const { call, calls } = world({
    hits: [
      hit(10, "Notes", "doc", {
        matches: [{ field: "description", value: "gateway rules" }],
      }),
      hit(11, "Runbook", "doc", {
        matches: [{ field: "boxTitle", value: "Gateway" }],
      }),
      hit(12, "Gateway east", "diagram", { titleMatch: true }),
      hit(13, "Gateway west", "diagram", { titleMatch: true }),
    ],
  });
  // One per page: the title hits, then the body hits in the search's order.
  const pages = await walk(call, { query: "gateway", limit: 1 });
  assert.deepEqual(
    pages.flatMap((page) => names(page.items)),
    ["Gateway east", "Gateway west", "Notes", "Runbook"],
  );
  // The first search is the title-only one; the whole search follows,
  // without the title hits. Neither searches comments.
  assert.equal(calls[0].filters.titleOnly, true);
  assert.ok(calls.some((entry) => entry.filters.withoutTitleHits === true));
  for (const { filters } of calls) {
    assert.notEqual(
      filters.titleOnly === true,
      filters.withoutTitleHits === true,
    );
    assert.equal(filters.withoutComments, true);
  }
  // DG-331: a page with title hits ends with them, even with room left;
  // its cursor runs the whole search, on the next page.
  calls.length = 0;
  const roomy = await walk(call, { query: "gateway", limit: 10 });
  assert.deepEqual(
    roomy.map((page) => names(page.items)),
    [
      ["Gateway east", "Gateway west"],
      ["Runbook", "Notes"],
    ],
  );
  assert.deepEqual(
    calls.map((entry) => entry.filters.titleOnly === true),
    [true, false],
  );
});

test("a page with title hits sends no whole-search query", async () => {
  const { call, calls } = world({
    hits: [
      hit(10, "Notes", "doc", {
        matches: [{ field: "description", value: "gateway rules" }],
      }),
      hit(12, "Gateway east", "diagram", { titleMatch: true }),
    ],
  });
  const { ok, value } = await call({ query: "gateway", limit: 10 });
  assert.ok(ok, JSON.stringify(value));
  assert.deepEqual(names(value.items), ["Gateway east"]);
  assert.ok(value.nextCursor);
  // Only the title pass ran: the whole search would load the title hit
  // again only to leave it out.
  assert.equal(calls.length, 1);
  assert.equal(calls[0].filters.titleOnly, true);
  // Without any title hit, the whole search fills the same page.
  const bodyOnly = world({ hits: [hit(10, "Notes", "doc")] });
  const body = await bodyOnly.call({ query: "gateway", limit: 10 });
  assert.deepEqual(names(body.value.items), ["Notes"]);
  assert.equal(body.value.nextCursor, null);
  assert.deepEqual(
    bodyOnly.calls.map((entry) => entry.filters.titleOnly === true),
    [true, false],
  );
});

test("the whole search leaves the title hits returned out of its candidate query, by id", async () => {
  // Three title hits over two pages, then the body hits.
  const { call, calls } = world({
    hits: [
      hit(10, "Notes", "doc", {
        matches: [{ field: "description", value: "gateway rules" }],
      }),
      hit(12, "Gateway east", "diagram", { titleMatch: true }),
      hit(13, "Gateway west", "diagram", { titleMatch: true }),
      hit(14, "Gateway north", "diagram", { titleMatch: true }),
    ],
  });
  const pages = await walk(call, { query: "gateway", limit: 2 });
  const all = pages.flatMap((page) => page.items.map((item) => item.id));
  assert.deepEqual(all, [ID(12), ID(13), ID(14), ID(10)]);
  assert.equal(new Set(all).size, all.length);
  const whole = calls.filter((entry) => entry.filters.withoutTitleHits);
  assert.ok(whole.length > 0);
  // Every whole-search query names exactly the title hits returned, so a
  // continuation keeps its filters.
  for (const { filters } of whole)
    assert.deepEqual(filters.excludeIds, [ID(12), ID(13), ID(14)]);
  assert.ok(
    calls
      .filter((entry) => entry.filters.titleOnly)
      .every((entry) => !("excludeIds" in entry.filters)),
  );
  // Past TITLE_HITS_CARRIED title hits the cursor carries none, and the
  // whole search leaves them out after their match, as before.
  const carried = documentTools.TITLE_HITS_CARRIED ?? 20;
  assert.equal(carried, EXCLUDE_IDS_MAX);
  const many = world({
    hits: [
      ...Array.from({ length: carried + 1 }, (_, index) =>
        hit(100 + index, `Gateway ${index}`, "diagram", { titleMatch: true }),
      ),
      hit(10, "Notes", "doc"),
    ],
  });
  const manyPages = await walk(many.call, { query: "gateway", limit: 50 });
  assert.deepEqual(
    manyPages.map((page) => page.items.length),
    [carried + 1, 1],
  );
  assert.ok(
    many.calls
      .filter((entry) => entry.filters.withoutTitleHits)
      .every((entry) => !("excludeIds" in entry.filters)),
  );
  // A cursor whose carried IDs are not IDs, repeat, or follow a finished
  // document stream is refused.
  const first = await call({ query: "gateway", limit: 2 });
  const cursor = first.value.nextCursor;
  const head = cursor.slice(0, cursor.lastIndexOf("~") + 1);
  for (const hits of [
    "not-an-id",
    `${ID(12)},${ID(12)}`,
    Array.from({ length: carried + 1 }, (_, n) => ID(200 + n)).join(","),
  ]) {
    const refused = await call({ query: "gateway", cursor: head + hits });
    assert.equal(refused.ok, false, hits);
    assert.equal(refused.value.code, "invalid-cursor", hits);
  }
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
    hits: [hit(10, "Gateway", "diagram", { titleMatch: true })],
    entries: [{ name: "vendor/net/gateway", label: "Gateway" }],
    paths: { [ID(1)]: "Personal/Plans\u0007 east" },
    reads: { getFolder },
  });
  const { ok, value } = await call({ query: "gateway", folder: FOLDER });
  assert.ok(ok, JSON.stringify(value));
  assert.deepEqual(asked, [FOLDER]);
  // DG-331: a page of title hits continues into the whole search, which
  // finds nothing more here.
  const rest = await call({
    query: "gateway",
    folder: FOLDER,
    cursor: value.nextCursor,
  });
  assert.ok(rest.ok, JSON.stringify(rest.value));
  assert.deepEqual(rest.value.items, []);
  assert.equal(rest.value.nextCursor, null);
  // No catalog entry: catalog entries are not in folders.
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
    hits: [
      hit(10, "Gateway a", "diagram", { titleMatch: true }),
      hit(11, "Gateway b", "diagram", { titleMatch: true }),
    ],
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
