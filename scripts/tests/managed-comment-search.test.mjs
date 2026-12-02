/**
 * DG-216: comment search's pure parts, without a database: which words a query matches and the
 * snippet a hit shows (DG-486: with its marked words, its part and link), and how workspace
 * search takes the comment side's answer. The policy, the index and the search response are checked against
 * PostgreSQL in scripts/integration/managed-comment-search.test.mjs.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  COMMENT_SEARCH_LIMITS,
  commentExcerpt,
  commentFoldSql,
  commentFolderId,
  commentLink,
  commentPart,
  commentQueryWords,
  commentVectorSql,
  commentWords,
  createCommentSearch,
  searchCommentsAside,
  useCommentSearchLogger,
} from "../../server/managed/comment-search.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import { NOW, fixture } from "./managed-policy-fixtures.mjs";

// DG-486: the content engine's snippet and ranges (src/spec/search-fields.ts), as the server
// loads them.
const root = fileURLToPath(new URL("../../", import.meta.url));
const engine = (
  await runnerImport(`${root}/src/spec/search-fields.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

test("a query's words are lower-cased, distinct and never empty", () => {
  assert.deepEqual(commentQueryWords("  Prod   ENDPOINT prod "), [
    "prod",
    "endpoint",
  ]);
  assert.deepEqual(commentQueryWords("   "), []);
  assert.deepEqual(commentQueryWords(""), []);
  assert.deepEqual(commentQueryWords(null), []);
  assert.deepEqual(commentQueryWords(42), []);
  // A NUL cannot be sent to PostgreSQL: nothing is searched.
  assert.deepEqual(commentQueryWords("prod\0x"), []);
  // A lone surrogate is replaced, so the pattern is valid text.
  assert.deepEqual(commentQueryWords("a\ud800"), ["a�"]);
  // LIKE wildcards are words like any other (escaped in the query, matched literally).
  assert.deepEqual(commentQueryWords("100% done_x"), ["100%", "done_x"]);
});

test("DG-486: a query's words are folded as comment text is, each once, at most sixteen", () => {
  // Accents and case fold away, as the document search folds them (contract 2).
  assert.deepEqual(commentWords("  Café CAFE  Résumé "), ["cafe", "resume"]);
  assert.deepEqual(commentWords("Ελληνικά ΫΠΆ"), ["ελληνικα", "υπα"]);
  // A mark outside the combining blocks stays, on both sides (commentFoldSql): a Hebrew
  // vowel point keeps its word.
  assert.deepEqual(commentWords("שָׁלוֹם"), ["שָׁלוֹם".normalize("NFD")]);
  // The DG-216 gate: nothing to search is no words.
  assert.deepEqual(commentWords("   "), []);
  assert.deepEqual(commentWords("prod\0x"), []);
  assert.deepEqual(commentWords(null), []);
  assert.equal(
    commentWords(Array.from({ length: 20 }, (_, n) => `w${n}`).join(" "))
      .length,
    16,
  );
});

test("DG-486: the migration's indexes are the expressions the search compares", async () => {
  const sql = await readFile(
    new URL(
      "../../server/managed/migrations/129-comment-search-vector.sql",
      import.meta.url,
    ),
    "utf8",
  );
  assert.ok(sql.includes(`USING gin (${commentVectorSql("body")})`));
  assert.ok(
    sql.includes(
      `USING gin (${commentFoldSql("body")} extensions.gin_trgm_ops)`,
    ),
  );
  assert.equal((sql.match(/WHERE deleted_at IS NULL;/g) ?? []).length, 2);
});

test("DG-486: a thread's part and link", () => {
  assert.deepEqual(
    commentPart({ kind: "element", elementId: "orders" }, "Orders"),
    {
      type: "element",
      id: "orders",
      label: "Orders",
    },
  );
  assert.deepEqual(commentPart({ kind: "entry", key: "aws/lambda" }, null), {
    type: "entry",
    id: "aws/lambda",
    label: null,
  });
  assert.deepEqual(
    commentPart({ kind: "rect", x: 1, y: 2, w: 3, h: 4 }, "Area"),
    {
      type: "rect",
      id: null,
      label: "Area",
    },
  );
  assert.deepEqual(
    commentPart({ kind: "element", elementId: "x".repeat(513) }, null).id,
    null,
  );
  // An empty stored label is no label.
  assert.equal(
    commentPart({ kind: "element", elementId: "a" }, "").label,
    null,
  );
  assert.equal(commentPart(null, "Orders"), null);
  const doc = "8f14e45f-ceea-4e7a-9a5e-3b8f1c2d4e5f";
  const thread = "0b7c3f9e-1d2a-4c5b-8e6f-7a8b9c0d1e2f";
  assert.equal(commentLink(doc, thread), `#m/doc/${doc}&comment=${thread}`);
});

test("DG-486: a snippet keeps short text whole, cuts long text around the first word and marks the words", () => {
  const max = COMMENT_SEARCH_LIMITS.snippetChars;
  assert.equal(max, 160);
  const q = { words: ["endpoint"], stems: [] };
  assert.deepEqual(commentExcerpt(engine, "Slow endpoint.", q, max), {
    text: "Slow endpoint.",
    ranges: [{ start: 5, end: 13 }],
  });
  // Control characters (line breaks included) become spaces.
  assert.equal(
    commentExcerpt(engine, "Line\nendpoint", q, max).text,
    "Line endpoint",
  );
  // A word form marks the whole word it starts.
  assert.deepEqual(
    commentExcerpt(
      engine,
      "Two studies.",
      { words: ["study"], stems: ["studi"] },
      max,
    ).ranges,
    [{ start: 4, end: 11 }],
  );
  const long = `${"a ".repeat(150)}the endpoint ${"b ".repeat(150)}`;
  const cut = commentExcerpt(engine, long, q, max);
  assert.ok([...cut.text].length <= max, cut.text);
  assert.ok(cut.text.startsWith("…") && cut.text.endsWith("…"), cut.text);
  assert.equal(cut.ranges.length, 1);
  const [{ start, end }] = cut.ranges;
  assert.equal(cut.text.slice(start, end), "endpoint");
  // No match (an infix stage's fragment inside a longer word): the head, unmarked.
  const head = commentExcerpt(engine, `${"b ".repeat(150)}`, q, max);
  assert.ok([...head.text].length <= max);
  assert.deepEqual(head.ranges, []);
});

test("DG-486: a snippet never splits a character pair into invalid text", () => {
  const max = COMMENT_SEARCH_LIMITS.snippetChars;
  const cut = commentExcerpt(engine, "😀".repeat(200), { words: ["x"] }, max);
  assert.equal(cut.text, cut.text.toWellFormed());
  assert.ok(cut.text.length <= max);
});

test("the comment side never fails the documents: it degrades to no hits and says why", async (t) => {
  const logged = [];
  useCommentSearchLogger((entry) => logged.push(entry));
  t.after(() =>
    useCommentSearchLogger((entry) => console.log(JSON.stringify(entry))),
  );
  const bounds = [];
  const store = {
    read(fn, options) {
      bounds.push(options.bounds);
      return Promise.resolve().then(() => fn("tx"));
    },
  };
  const service = (search) => ({ limits: COMMENT_SEARCH_LIMITS, search });
  const hit = { threadId: "t1" };
  const take = (search, check) =>
    searchCommentsAside(store, service(search), {}, "word", check).take();

  // In time: the hits, each checked.
  assert.deepEqual(
    await take(
      async () => ({ items: [hit], truncated: false }),
      (h) => ({ ...h, checked: true }),
    ),
    [{ threadId: "t1", checked: true }],
  );
  assert.deepEqual(bounds[0], {
    statementMs: COMMENT_SEARCH_LIMITS.statementMs,
    lockMs: COMMENT_SEARCH_LIMITS.lockMs,
  });
  assert.deepEqual(logged, []);
  // A failed search, and a hit its check refuses: none, logged with the code.
  assert.deepEqual(
    await take(async () => {
      throw Object.assign(new Error("down"), { code: "store-unavailable" });
    }),
    [],
  );
  assert.deepEqual(
    await take(
      async () => ({ items: [hit], truncated: false }),
      () => {
        throw new TypeError("bad hit");
      },
    ),
    [],
  );
  // Too slow: none after the grace, and the late answer is dropped.
  let finish;
  const started = Date.now();
  assert.deepEqual(
    await take(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ items: [hit], truncated: false });
        }),
    ),
    [],
  );
  assert.ok(Date.now() - started < COMMENT_SEARCH_LIMITS.graceMs + 500);
  finish();
  assert.deepEqual(
    logged.map(({ event, reason, code, settled }) => ({
      event,
      reason,
      code,
      settled,
    })),
    [
      {
        event: "comment-search-degraded",
        reason: "failed",
        code: "store-unavailable",
        settled: true,
      },
      {
        event: "comment-search-degraded",
        reason: "failed",
        code: "TypeError",
        settled: true,
      },
      {
        event: "comment-search-degraded",
        reason: "late",
        code: null,
        settled: false,
      },
    ],
  );
  // Nothing user-written is logged.
  assert.doesNotMatch(JSON.stringify(logged), /word|bad hit|down/);
});

test("DG-486: a ranked search hands its ladder options to the comment side, with the part index ready or not", async () => {
  const tenantId = randomUUID();
  const actor = {
    id: randomUUID(),
    objectId: "entra-pat",
    tenantId,
    groupIds: [],
    eligible: true,
    complete: true,
    sessionVersion: "1",
    identityVersion: "1",
    verifiedAt: NOW - 10,
    expiresAt: NOW + 1000,
    writableUntil: NOW + 1000,
    sessionId: randomUUID(),
  };
  let ready = true;
  // The folder tree as prefetched; null when it cannot be read, so the
  // folder roles are unknown.
  let tree = [];
  const tx = {
    policyEpoch: 1,
    canWrite: () => false,
    sessions: {
      getValid: async ({ id }) => ({ id, subjectId: actor.id }),
    },
    readModels: {
      withMetadataBudget: () => ({
        metadataConsumption: () => ({ total: 0 }),
        subjects: {
          get: async ({ id }) => ({ id, tenantId, objectId: actor.objectId }),
        },
        folders: { prefetchTree: async () => tree },
      }),
      documents: { rankedSearchReady: async () => ready },
    },
  };
  // The comment side, recording what it is asked. Only its arguments are
  // checked here: the documents' statements need PostgreSQL
  // (scripts/integration/managed-comment-search.test.mjs), so the page
  // itself may fail after the comment side was asked.
  const asked = [];
  const reads = createManagedReadServices({
    // A fresh transaction per read, as the store gives: the prefetched tree
    // is kept per transaction.
    store: { read: (fn) => fn({ ...tx }) },
    tenantId,
    clock: () => NOW,
    loadEngine: async () => engine,
    commentSearchService: {
      limits: COMMENT_SEARCH_LIMITS,
      async search(_tx, _actor, query, options) {
        asked.push({ query, options });
        return { items: [], truncated: false };
      },
    },
  });
  const search = (input) =>
    reads
      .search({ actor, position: null, limit: 10, ranked: true, ...input })
      .catch(() => null);
  const options = { literal: true, typing: true, mode: "any" };
  for (const index of [true, false]) {
    ready = index;
    asked.length = 0;
    await search({ query: "kubrnetes", ...options });
    assert.deepEqual(
      asked,
      [{ query: "kubrnetes", options }],
      index ? "the ranked path" : "the old path, part index not built",
    );
  }
  // The old path again, the folder roles unknown (the tree unreadable).
  ready = true;
  tree = null;
  asked.length = 0;
  await search({ query: "kubrnetes", ...options });
  assert.deepEqual(
    asked,
    [{ query: "kubrnetes", options }],
    "the old path, folder roles unknown",
  );
  tree = [];
  // The plain (old) search keeps the ladder's defaults.
  asked.length = 0;
  await reads
    .search({ actor, query: "kubrnetes", position: null, limit: 10 })
    .catch(() => null);
  assert.deepEqual(asked, [{ query: "kubrnetes", options: {} }]);
});

test("DG-486: a comment hit names its document's folder, as a document hit does, from the access it loaded", async () => {
  const { facts, actors } = fixture();
  const thread = randomUUID(),
    entry = randomUUID();
  const loads = [];
  const service = createCommentSearch({
    context: {
      settings: { tenantId: "T" },
      authenticate: async () => ({ now: NOW }),
    },
    sources: {
      load: async (_tx, _actor, _state, action, resource) => {
        loads.push(`${action} ${resource.kind}`);
        return facts;
      },
    },
    loadEngine: async () => engine,
  });
  const tx = {
    async query(sql) {
      if (sql.includes("plainto_tsquery('simple', w.word)"))
        return {
          rows: [
            {
              at: 1,
              exact: "'endpoint'",
              stem: "'endpoint'",
              pre: null,
              stems: ["endpoint"],
            },
          ],
        };
      return {
        rows: [
          {
            thread_id: thread,
            entry_id: entry,
            document_id: "shared",
            body: "the endpoint moved",
            author_id: "carol",
            created_at: new Date(NOW).toISOString(),
            edited_at: null,
          },
        ],
      };
    },
    comments: {
      threads: async () => [
        { id: thread, anchor: null, anchorLabel: null, status: "open" },
      ],
      people: async () => [],
      publication: async () => null,
    },
  };
  const { items } = await service.search(tx, actors.bob, "endpoint");
  assert.equal(items.length, 1);
  assert.equal(items[0].documentId, "shared");
  assert.equal(items[0].stage, "all");
  // Bob (a contributor, draft access) reads the team folder: the hit
  // carries its id.
  assert.equal(items[0].folderId, "team");
  // One policy load for the document; the folder is decided over it.
  assert.deepEqual(loads, ["document.read document"]);
  // A folder the caller may not read answers null, as on a document hit.
  const access = { facts, document: { folderId: "restricted" } };
  assert.equal(commentFolderId(access, actors.bob, NOW), null);
  assert.equal(
    commentFolderId(access, actors["restricted-owner"], NOW),
    "restricted",
  );
  assert.equal(
    commentFolderId({ facts, document: { folderId: null } }, actors.bob, NOW),
    null,
  );
});
