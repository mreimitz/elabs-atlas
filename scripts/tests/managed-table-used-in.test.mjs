// DG-593: a table's Used in also lists the charts that read its rows, each
// under the caller's own right, and counts the ones they may not open only for
// a caller who may move the table to the Trash. Real policy and facts
// (managed-policy-fixtures), a fake store answering the candidate query; the
// query itself is proven by scripts/integration/managed-table-trash.test.mjs.
import assert from "node:assert/strict";
import test from "node:test";
import { trashQuestion } from "../../server/managed/mcp/tools.mjs";
import { evaluatePolicy } from "../../server/managed/policy.mjs";
import { domainError } from "../../server/managed/routes/domain.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { requireDecision } from "../../server/managed/service-context.mjs";
import { createUsedIn } from "../../server/managed/used-in-services.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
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

/**
 * A table in `team` (dana owns the folder, bob contributes) and four charts.
 * `cost(resource, action)` is what one load takes of the request's read budget,
 * `checkMs(resource)` how long that load takes, `queryMs` how long each query
 * takes, `fail` what every query throws, `gone` rows deleted between the search
 * and their read, `add` further candidates.
 */
function world({
  finished = true,
  rows,
  add = () => [],
  cost = () => 0,
  budget = 10,
  queryMs = 0,
  checkMs = () => 0,
  fail,
  gone = false,
  pageCandidates,
} = {}) {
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
  candidates.push(...add({ facts, doc, chart }));
  const asked = [],
    limits = [];
  let time = 0;
  const key = (row) => `${row.title.toLowerCase()}\u0000${row.id}`;
  const tx = {
    policyEpoch: "9",
    bounded: async (ms, run) => {
      limits.push(ms);
      return finished
        ? { finished: true, value: await run() }
        : { finished: false };
    },
    query: async (sql, params) => {
      asked.push({ sql, params });
      time += queryMs;
      if (fail) throw fail;
      // The read of one batch, by id.
      if (sql.includes("=ANY($1::uuid[])"))
        return {
          rows: gone
            ? []
            : candidates
                .filter((row) => params[0].includes(row.id))
                .map((row) => ({ ...row })),
        };
      // The one search: ids and order keys.
      const [, , , , title, after, limit] = params;
      return {
        rows: [...candidates]
          .sort((a, b) => (key(a) < key(b) ? -1 : 1))
          .filter(
            (row) =>
              title === null ||
              key(row) > `${title.toLowerCase()}\u0000${after}`,
          )
          .slice(0, limit)
          .map(({ id, title }) => ({ id, title })),
      };
    },
  };
  let caller;
  const usedIn = createUsedIn({
    chartClock: () => time,
    pageCandidates,
    context: {
      settings: { tenantId: "T" },
      store: { read: (run) => run(tx) },
      authenticate: async () => ({
        now: NOW,
        readBudget: { folderMembers: budget },
      }),
      load: async (_, actor, state, action, resource) => {
        time += checkMs(resource);
        const spent = cost(resource, action);
        if (state.readBudget.folderMembers < spent)
          throw new StoreError("read-budget-exceeded");
        state.readBudget.folderMembers -= spent;
        return structuredClone(facts);
      },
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
    limits,
    /** What `diagram_trash` would ask `person`, through the same service. */
    question(person) {
      caller = actors[person];
      return trashQuestion({
        reads: { getDocument: async () => ({ value: { kind: "table" } }) },
        usedIn,
        actor: caller,
        documentId: TABLE,
      });
    },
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
  // One search names the candidates; their bytes are then read by id.
  assert.equal(w.asked.length, 2);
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
  const answers = [];
  for (const [person, mayTrash] of [
    ["dana", true],
    ["bob", false],
  ])
    await assert.rejects(world({ finished: false }).read(person), (error) => {
      assert.equal(error.code, "unavailable");
      assert.equal(error.mayTrash, mayTrash);
      // What the route answers with (domain.mjs, then transport.mjs).
      answers.push(publicError(domainError(error)));
      return true;
    });
  // The same for everybody, with no cause and no word of the right to trash.
  assert.deepEqual(answers[0], answers[1]);
  assert.deepEqual(Object.keys(answers[0]).sort(), [
    "code",
    "message",
    "status",
  ]);
  assert.equal(answers[0].status, 503);
});

test("DG-593: a table no chart reads answers nothing, with 0 for who may trash it", async () => {
  const answer = await world({ rows: [] }).read("dana");
  assert.deepEqual(answer.items, []);
  assert.equal(answer.unreadableCount, 0);
});

// Closed charts of the restricted folder, ahead of the named ones by title.
const closedCharts =
  (count) =>
  ({ doc, chart }) =>
    Array.from({ length: count }, (_, i) => {
      const id = ID(30 + i);
      doc(id, `x${i}`, {
        kind: "chart",
        folderId: "restricted",
        ownerId: "restricted-owner",
        authorId: "restricted-owner",
      });
      return chart(id, `Aaa secret ${i}`, "restricted");
    });
const restricted = (units) => (resource) =>
  resource.id === "restricted" ? units : 0;
const plainEnd = async (w) => {
  const { items, nextPosition, exhausted, ...rest } = await w.read("bob");
  return { items, nextPosition, exhausted, keys: Object.keys(rest) };
};

test("DG-593: closed charts do not use up the read budget of who may not trash the table", async () => {
  const shut = () =>
    world({ rows: [], add: closedCharts(6), cost: restricted(4) });
  // The same answer as a table that no chart reads.
  assert.deepEqual(await plainEnd(shut()), await plainEnd(world({ rows: [] })));
  assert.equal(await shut().question("bob"), null);
  // Who may trash it still counts every one.
  assert.equal((await shut().read("dana")).unreadableCount, 6);
});

test("DG-593: a chart whose own check runs over the read budget is one the caller may not open", async () => {
  const dear = () => world({ cost: restricted(100) });
  const answer = await dear().read("bob");
  assert.deepEqual(names(answer), NAMED);
  assert.equal(answer.exhausted, true);
  assert.equal(answer.unreadableCount, undefined);
  silent(answer);
  const counted = await dear().read("dana");
  assert.deepEqual(names(counted), NAMED);
  assert.equal(counted.unreadableCount, 1);
});

test("DG-593: a page over capacity says whether the caller may trash the table", async () => {
  // A document that embeds the table, dearer than the request's budget.
  const embedding = () =>
    world({
      rows: [],
      add: ({ doc, chart }) => {
        doc(ID(15), "d1", { kind: "doc" });
        return [{ ...chart(ID(15), "Notes", "team"), kind: "doc", head: true }];
      },
      cost: (resource) => (resource.id === ID(15) ? 100 : 0),
    });
  // Every row the search named went before it was read.
  const vanished = () => world({ gone: true, pageCandidates: 1 });
  for (const make of [embedding, vanished])
    for (const [person, mayTrash] of [
      ["dana", true],
      ["bob", false],
    ]) {
      await assert.rejects(make().read(person), (error) => {
        assert.equal(error.code, "capacity-exceeded");
        assert.equal(error.mayTrash, mayTrash);
        return true;
      });
      const question = await make().question(person);
      if (mayTrash) assert.match(question.message, /^Atlas could not check/);
      else assert.equal(question, null);
    }
});

test("DG-593: one time limit covers the search and every read of its rows", async () => {
  const many = closedCharts(30);
  const w = world({ rows: [], add: many, queryMs: 700 });
  assert.equal((await w.read("dana")).unreadableCount, 30);
  assert.equal(
    w.asked.filter(({ sql }) => sql.includes("UNION ALL")).length,
    1,
  );
  assert.deepEqual(w.limits, [2000, 1300, 600]);
  // The reads that would start after the limit make no shorter answer.
  await assert.rejects(
    world({ rows: [], add: many, queryMs: 1100 }).read("dana"),
    { code: "unavailable" },
  );
});

test("DG-593: a published chart and a draft each say which version reads the table", async () => {
  const w = world({
    rows: [],
    add: ({ facts, doc, chart }) =>
      [
        [ID(16), "Delta", "published"],
        [ID(17), "Epsilon", "draft"],
      ].map(([id, title, which]) => {
        const publicationId = `p-${id}`,
          released = `r-${id}`;
        doc(id, `h-${id}`, { kind: "chart", publicationId });
        facts.revisions[released] = {
          ...structuredClone(facts.revisions[`h-${id}`]),
          id: released,
        };
        facts.revisions[`h-${id}`].reviewBasePublicationId = publicationId;
        facts.history[id] = [released, `h-${id}`];
        facts.publications[publicationId] = {
          ...structuredClone(facts.publications.p8),
          id: publicationId,
          documentId: id,
          revisionDocumentId: id,
          revisionId: released,
          proposalId: `q-${id}`,
          displayMetadata: { status: "recorded", title },
        };
        facts.proposals[`q-${id}`] = {
          ...structuredClone(facts.proposals.q8),
          id: `q-${id}`,
          targetDocumentId: id,
          submittedDocumentId: id,
          submittedRevisionId: released,
          expectedPublicationId: null,
        };
        facts.publicationHistory[id] = [publicationId];
        const other = Buffer.from(`chart: 1\ntitle: ${title}\n`);
        return {
          ...chart(id, title, "team"),
          publication_id: publicationId,
          head_bytes: which === "draft" ? reading(title) : other,
          publication_bytes: which === "published" ? reading(title) : other,
        };
      }),
  });
  const answer = await w.read("dana");
  assert.deepEqual(
    answer.items.map((item) => [item.title, item.latest, item.published]),
    [
      ["Delta", false, true],
      ["Epsilon", true, false],
    ],
  );
  assert.equal(answer.unreadableCount, 0);
});

// Documents that embed the table, ahead of the charts by title.
const embedding =
  (count) =>
  ({ doc, chart }) =>
    Array.from({ length: count }, (_, i) => {
      const id = ID(20 + i);
      doc(id, `d${i}`, { kind: "doc" });
      return {
        ...chart(id, `Aaa notes ${i}`, "team"),
        kind: "doc",
        head: true,
      };
    });
// The first chart of `team`, and what its own rights check takes.
const oneChart = ({ chart }) => [
  { ...chart(OWN, "Alpha revenue", "team"), head_bytes: reading("Alpha") },
];
const dearDocs = (resource) =>
  [ID(20), ID(21)].includes(resource.id) ? 4 : resource.id === OWN ? 5 : 0;

test("DG-593: other sources do not use up the budget a chart is examined on", async () => {
  const w = () =>
    world({
      rows: [],
      add: (kit) => [...embedding(2)(kit), ...oneChart(kit)],
      cost: dearDocs,
    });
  for (const person of ["bob", "dana"]) {
    const answer = await w().read(person);
    assert.deepEqual(
      answer.items.map((item) => item.documentId),
      [ID(20), ID(21), OWN],
      person,
    );
    assert.equal(
      answer.unreadableCount,
      person === "dana" ? 0 : undefined,
      person,
    );
  }
});

test("DG-593: deciding who may trash takes nothing from the read budget", async () => {
  const answer = await world({
    rows: [],
    add: embedding(1),
    cost: (resource, action) =>
      action === "document.delete" ? 8 : resource.id === ID(20) ? 5 : 0,
  }).read("bob");
  assert.deepEqual(
    answer.items.map((item) => item.documentId),
    [ID(20)],
  );
});

test("DG-593: the time limit runs on through the rights checks", async () => {
  const shut = (ms) =>
    world({
      rows: [],
      add: closedCharts(30),
      checkMs: (resource) => (resource.id === "restricted" ? ms : 0),
    });
  // No query takes any time: the second read has only what the checks left.
  const w = shut(10);
  await w.read("dana");
  assert.deepEqual(w.limits, [2000, 2000, 1750]);
  await assert.rejects(shut(100).read("dana"), { code: "unavailable" });
});

test("DG-593: an error that takes no property is passed on as it is", async () => {
  const refused = Object.freeze(new StoreError("unavailable"));
  await assert.rejects(
    world({ fail: refused }).read("dana"),
    (error) => error === refused,
  );
});
