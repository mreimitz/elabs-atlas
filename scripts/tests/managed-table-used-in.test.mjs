// DG-593: a table's Used in also lists the charts that read its rows, each
// under the caller's own right, and counts the ones they may not open only for
// a caller who may move the table to the Trash. Real policy and facts
// (managed-policy-fixtures), a fake store answering the candidate query; the
// query itself is proven by scripts/integration/managed-table-trash.test.mjs.
import assert from "node:assert/strict";
import test from "node:test";
import { evaluatePolicy } from "../../server/managed/policy.mjs";
import { requireDecision } from "../../server/managed/service-context.mjs";
import { createUsedIn } from "../../server/managed/used-in-services.mjs";
import { fixture, NOW } from "./managed-policy-fixtures.mjs";

const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const TABLE = ID(1);
const OWN = ID(11);
const OPEN = ID(12);
const CLOSED = ID(13);
const WORDS = ID(14);

const reading = (title, ref = `ws/${TABLE}`) =>
  Buffer.from(
    JSON.stringify({
      chart: 1,
      title,
      form: "bar",
      data: { table: { ref, columns: [{ key: "month", type: "text" }] } },
      encoding: { x: "month" },
      parts: [{ id: "chart", kind: "chart" }],
    }),
  );

/** A table in `team` (dana owns the folder, bob contributes) and four charts. */
function world({ finished = true, rows } = {}) {
  const { facts, actors } = fixture();
  const doc = (id, head, options = {}) => {
    facts.documents[id] = {
      ...structuredClone(facts.documents.shared),
      id,
      headRevisionId: head,
      publicationId: null,
      ...options,
    };
    facts.revisions[head] = {
      ...structuredClone(facts.revisions.draft),
      id: head,
      documentId: id,
      dependencies: [],
      reviewBasePublicationId: null,
    };
    facts.history[id] = [head];
    facts.assetGrants[id] = [];
  };
  doc(TABLE, "t1", { kind: "table" });
  doc(OWN, "c1", { kind: "chart" });
  doc(OPEN, "c2", { kind: "chart" });
  // Only restricted-owner opens this one.
  doc(CLOSED, "c3", {
    kind: "chart",
    folderId: "restricted",
    ownerId: "restricted-owner",
    authorId: "restricted-owner",
  });
  facts.complete.deletionReferences = true;
  facts.deletionReferences = {
    [TABLE]: { complete: true, hasRetainedForeignPublication: false },
  };
  const chart = (id, title, folder_id, bytes = reading(title)) => ({
    id,
    kind: "chart",
    title,
    head_revision_id: facts.documents[id]?.headRevisionId ?? "c4",
    publication_id: null,
    folder_id,
    visibility: "shared",
    author_id: folder_id === "restricted" ? "restricted-owner" : "carol",
    head: false,
    publication: false,
    head_bytes: bytes,
    publication_bytes: null,
  });
  const candidates = rows ?? [
    chart(OWN, "Alpha revenue", "team"),
    chart(OPEN, "Beta revenue", "team"),
    chart(CLOSED, "Gamma secret", "restricted"),
    // Holds the words, reads no table: it is nothing, and is not counted.
    chart(
      WORDS,
      `Notes on ws/${TABLE}`,
      "restricted",
      Buffer.from(`chart: 1\ntitle: Notes on ws/${TABLE}\n`),
    ),
  ];
  const asked = [];
  const tx = {
    policyEpoch: "9",
    bounded: async (ms, run) =>
      finished ? { finished: true, value: await run() } : { finished: false },
    query: async (sql, params) => {
      asked.push({ sql, params });
      const [, , , , title, after, limit] = params;
      const key = (row) => `${row.title.toLowerCase()}\u0000${row.id}`;
      return {
        rows: candidates
          .filter(
            (row) =>
              title === null ||
              key(row) > `${title.toLowerCase()}\u0000${after}`,
          )
          .slice(0, limit)
          .map((row) => ({ ...row })),
      };
    },
  };
  let caller;
  const usedIn = createUsedIn({
    context: {
      settings: { tenantId: "T" },
      store: { read: (run) => run(tx) },
      authenticate: async () => ({
        now: NOW,
        readBudget: { folderMembers: 1000 },
      }),
      load: async () => structuredClone(facts),
      decide: (read, actor, now, action, resource, operation = {}) =>
        requireDecision(
          evaluatePolicy({
            facts: read,
            actor,
            now,
            action,
            resource,
            operation,
          }),
        ),
    },
  });
  return {
    asked,
    read(person, options = {}) {
      caller = actors[person];
      return usedIn.usedIn({
        actor: caller,
        documentId: TABLE,
        limit: 100,
        ...options,
      });
    },
  };
}
const names = (answer) =>
  answer.items.map((item) => [item.documentId, item.kind, item.title]);
const NAMED = [
  [OWN, "chart", "Alpha revenue"],
  [OPEN, "chart", "Beta revenue"],
];
const silent = (answer) => {
  const raw = JSON.stringify(answer);
  assert.doesNotMatch(raw, /Gamma|secret|000000000013|restricted/);
};

test("DG-593: who may trash a table gets its charts by name and the others as a number", async () => {
  const w = world();
  const answer = await w.read("dana");
  assert.deepEqual(names(answer), NAMED);
  assert.deepEqual(
    answer.items.map((item) => [item.latest, item.published]),
    [
      [true, false],
      [true, false],
    ],
  );
  // One closed chart; the text that only holds the table's words is none.
  assert.equal(answer.unreadableCount, 1);
  assert.equal(answer.exhausted, true);
  silent(answer);
  assert.deepEqual(w.asked[0].params.slice(0, 4), [
    TABLE,
    w.asked[0].params[1],
    `ws/${TABLE}`,
    "T",
  ]);
});

test("DG-593: who may only read a table gets the named charts and no count", async () => {
  const answer = await world().read("bob");
  assert.deepEqual(names(answer), NAMED);
  assert.deepEqual(Object.keys(answer).sort(), [
    "exhausted",
    "items",
    "nextPosition",
    "policyVersion",
  ]);
  silent(answer);
});

test("DG-593: a table's pages continue in title order", async () => {
  const w = world();
  const first = await w.read("dana", { limit: 1 });
  assert.deepEqual(names(first), [NAMED[0]]);
  assert.equal(first.exhausted, false);
  const second = await w.read("dana", {
    limit: 1,
    position: first.nextPosition,
  });
  assert.deepEqual(names(second), [NAMED[1]]);
  assert.equal(second.exhausted, true);
  assert.equal(first.unreadableCount + second.unreadableCount, 1);
});

test("DG-593: a search out of time is unavailable, never a shorter answer", async () => {
  for (const [person, mayTrash] of [
    ["dana", true],
    ["bob", false],
  ])
    await assert.rejects(world({ finished: false }).read(person), (error) => {
      assert.equal(error.code, "unavailable");
      assert.equal(error.mayTrash, mayTrash);
      return true;
    });
});

test("DG-593: a table no chart reads answers nothing, with 0 for who may trash it", async () => {
  const answer = await world({ rows: [] }).read("dana");
  assert.deepEqual(answer.items, []);
  assert.equal(answer.unreadableCount, 0);
});
