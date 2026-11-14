/**
 * DG-216: comment search's pure parts, without a database: which words a query matches and the
 * snippet a hit shows, and how workspace search takes the comment side's answer. The policy, the index and the search response are checked against
 * PostgreSQL in scripts/integration/managed-comment-search.test.mjs.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  COMMENT_SEARCH_LIMITS,
  commentQueryWords,
  commentSnippet,
  searchCommentsAside,
  useCommentSearchLogger,
} from "../../server/managed/comment-search.mjs";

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

test("a snippet keeps short text whole and cuts long text around the first word", () => {
  const max = COMMENT_SEARCH_LIMITS.snippetChars;
  assert.equal(max, 160);
  assert.equal(commentSnippet("Short note.", ["note"], max), "Short note.");
  // Control characters (line breaks included) become spaces.
  assert.equal(commentSnippet("Line\none\u0007", ["one"], max), "Line one ");

  const long = `${"a".repeat(300)} endpoint ${"b".repeat(300)}`;
  const cut = commentSnippet(long, ["endpoint"], max);
  assert.equal([...cut].length, max);
  assert.ok(cut.startsWith("…") && cut.endsWith("…"), cut);
  assert.ok(cut.includes("endpoint"));
  // The match sits a quarter of the way in, so the text before it shows too.
  assert.equal(cut.indexOf("endpoint"), Math.floor(max / 4));

  const head = commentSnippet(`endpoint ${"b".repeat(300)}`, ["endpoint"], max);
  assert.ok(head.startsWith("endpoint") && head.endsWith("…"));
  const tail = commentSnippet(`${"a".repeat(300)} endpoint`, ["endpoint"], max);
  assert.ok(tail.startsWith("…") && tail.endsWith("endpoint"));
  assert.equal(tail.length, max);
});

test("a snippet never splits a character pair into invalid text", () => {
  const max = COMMENT_SEARCH_LIMITS.snippetChars;
  const emoji = "😀".repeat(200);
  const cut = commentSnippet(emoji, ["x"], max);
  assert.equal(cut, cut.toWellFormed());
  assert.ok(cut.length <= max);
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
