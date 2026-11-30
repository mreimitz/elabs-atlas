/**
 * DG-479: two limits of the search index's writes that hold without a database.
 *
 * - A part's vector holds at most `SEARCH_VECTOR_TEXT_MAX` folded characters: its label,
 *   identifiers and body share that budget, in that order, as the document's vectors do, and a
 *   part cut by it marks the row `truncated`. Past it a vector could exceed PostgreSQL's 1 MB
 *   tsvector limit, and the error would fail the save (W2).
 * - One transaction adds its words to the lexicon once, sorted, whatever rows it writes: a
 *   transaction that writes a head and a publication row (an approved new document) never
 *   inserts words in two statements, so two such transactions can never wait on each other's
 *   words in crossed order. The part rows go in the same statement, after every row write and
 *   before COMMIT, so the statement count does not grow.
 */
import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import {
  SEARCH_VECTOR_TEXT_MAX,
  searchIndexRowOf,
  useSearchTextEngine,
  useSearchTextLogger,
} from "../../server/managed/search-text.mjs";

const DOCUMENT = "11111111-1111-4111-8111-111111111111";
const REVISION = "22222222-2222-4222-8222-222222222222";
const PUBLICATION = "33333333-3333-4333-8333-333333333333";

test("a part's label, identifiers and body share one vector budget", async (t) => {
  const logged = [];
  useSearchTextLogger((entry) => logged.push(entry));
  t.after(() => {
    useSearchTextLogger((entry) => console.log(JSON.stringify(entry)));
    useSearchTextEngine(() => import("../../.managed/content-engine.mjs"));
  });
  // R2 merges every row past 2,000 into the last row of its type, so one row's identifiers
  // and body can each come near the cap.
  const near = SEARCH_VECTOR_TEXT_MAX - 1_000;
  const long = (word) => `${word} `.repeat(Math.ceil(near / 6)).slice(0, near);
  const part = {
    type: "element",
    id: "a",
    ordinal: 0,
    label: "Label",
    identifiers: long("ident"),
    body: long("bodys"),
  };
  const small = { ...part, ordinal: 1, id: "b", identifiers: "b", body: "B" };
  useSearchTextEngine(async () => ({
    normalizeText: (text) => String(text).toLowerCase(),
    searchIndexText: () => "",
    searchIndexOfText: () => ({
      bodyText: "",
      parts: [part, small],
      truncated: false,
    }),
  }));
  const row = await searchIndexRowOf("Title", new TextEncoder().encode("x"), {
    kind: "diagram",
  });
  assert.deepEqual(logged, []);
  assert.equal(row.extracted, true);
  const [first, second] = row.index.parts;
  const vectorText = (p) =>
    p.foldedLabel.length + p.foldedIdentifiers.length + p.foldedBody.length;
  assert.ok(
    vectorText(first) <= SEARCH_VECTOR_TEXT_MAX,
    `${vectorText(first)} characters in one part's vector`,
  );
  // In order: the label and identifiers whole, the body cut.
  assert.equal(first.foldedLabel, "label");
  assert.equal(first.foldedIdentifiers, long("ident"));
  assert.equal(
    first.foldedBody,
    long("bodys").slice(0, SEARCH_VECTOR_TEXT_MAX - 5 - near),
  );
  assert.equal(row.index.truncated, true);
  // A part within the budget keeps its texts.
  assert.deepEqual(
    [second.foldedLabel, second.foldedIdentifiers, second.foldedBody],
    ["label", "b", "b"],
  );
});

function fakeStore(t) {
  const statements = [];
  t.mock.method(pg.Pool.prototype, "connect", async () => ({
    on() {},
    off() {},
    release() {},
    async query(sql, values) {
      const text = typeof sql === "string" ? sql : sql.text;
      statements.push({ text, values: values ?? sql.values });
      if (/FROM policy_state/.test(text))
        return { rows: [{ epoch: "1" }], rowCount: 1 };
      return { rows: [], rowCount: 1, command: "INSERT" };
    },
  }));
  const store = createPostgresStore({
    connectionString: "postgres://atlas@127.0.0.1:1/atlas",
    ssl: false,
  });
  t.after(() => store.close?.());
  return { store, statements };
}

const part = (ordinal, label) => ({
  ordinal,
  type: "element",
  id: label,
  label,
  body: "",
  foldedLabel: label,
  foldedIdentifiers: label,
  foldedBody: "",
});
const indexOf = (words) => ({
  title: words.join(" "),
  labels: words.join(" "),
  identifiers: words.join(" "),
  bodies: "",
  truncated: false,
  parts: words.map((word, ordinal) => part(ordinal, word)),
  words,
});
const rowOf = (source, words) => ({
  documentId: DOCUMENT,
  source,
  revisionId: REVISION,
  publicationId: source === "publication" ? PUBLICATION : null,
  titleText: words.join(" "),
  bodyText: "",
  extracted: true,
  index: indexOf(words),
});

test("a transaction adds its words once, sorted, after every row write and before COMMIT", async (t) => {
  const { store, statements } = fakeStore(t);
  await store.transaction(async (tx) => {
    await tx.searchText.upsert(rowOf("head", ["delta", "bravo"]));
    await tx.searchText.upsert(rowOf("publication", ["charlie", "alpha"]));
  });
  const texts = statements.map((s) => s.text);
  const lexicon = texts.filter((text) =>
    /INSERT INTO search_lexicon/.test(text),
  );
  assert.equal(lexicon.length, 1, "one lexicon insert per transaction");
  const flush = statements.find((s) =>
    /INSERT INTO search_lexicon/.test(s.text),
  );
  const at = texts.indexOf(flush.text);
  assert.equal(texts.at(-1), "COMMIT");
  assert.ok(
    texts
      .slice(0, at)
      .filter((text) => /INSERT INTO document_search_text/.test(text))
      .length === 2,
    "after both row writes",
  );
  assert.ok(at < texts.indexOf("COMMIT"));
  assert.ok(
    flush.values.some(
      (value) =>
        Array.isArray(value) &&
        value.join() === ["alpha", "bravo", "charlie", "delta"].join(),
    ),
    "both rows' words, sorted",
  );
  // The part rows of both rows ride in the same statement: two row writes and one statement.
  const searchWrites = texts.filter((text) =>
    /document_search_text|document_search_parts|search_lexicon/.test(text),
  );
  assert.equal(searchWrites.length, 3);
});

test("a row rewritten later in the transaction stores only its last parts and words", async (t) => {
  const { store, statements } = fakeStore(t);
  await store.transaction(async (tx) => {
    await tx.searchText.upsert(rowOf("head", ["stale"]));
    await tx.searchText.upsert(rowOf("head", ["fresh"]));
  });
  const flush = statements.filter((s) =>
    /INSERT INTO search_lexicon/.test(s.text),
  );
  assert.equal(flush.length, 1);
  const arrays = flush[0].values.filter(Array.isArray).map((v) => v.join());
  assert.ok(arrays.includes("fresh"));
  assert.ok(!arrays.some((value) => value.includes("stale")));
});

test("a transaction without an indexed row write adds no statement", async (t) => {
  const { store, statements } = fakeStore(t);
  await store.transaction(async (tx) => {
    await tx.searchText.upsert({ ...rowOf("head", ["alpha"]), index: null });
  });
  assert.equal(
    statements.filter((s) =>
      /search_lexicon|INSERT INTO document_search_parts/.test(s.text),
    ).length,
    0,
  );
});
