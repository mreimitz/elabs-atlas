// DG-273: which threads the Comments panel lists. The search box keeps the threads whose first
// comment, author, anchor or suggested change hold every word typed (case and accents
// ignored); the filter still applies; and the thread open in place keeps its spot when a
// change (Resolve) takes it out of the filter, until it is closed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const {
  module: { matchesSearch, panelThreads },
} = await runnerImport(`${root}/src/comments/panel-list.ts`, {
  root,
  configFile: false,
  logLevel: "error",
});

const DOC = "11111111-1111-4111-8111-111111111111";
const ADA = "33333333-3333-4333-8333-333333333333";
const BEN = "44444444-4444-4444-8444-444444444444";

let nextId = 0;
function summary(extra = {}) {
  const id = extra.id ?? `t${++nextId}`;
  const author = extra.author ?? {
    id: ADA,
    displayName: "Ada",
    markerColor: 0,
  };
  return {
    id,
    documentId: DOC,
    anchor: { kind: "element", elementId: "api" },
    anchorLabel: "API gateway",
    revisionId: DOC,
    publicationId: null,
    publicationNumber: null,
    proposalId: null,
    mode: "comment",
    status: "open",
    createdBy: author.id,
    author,
    createdAt: `2026-10-25T10:00:0${nextId % 10}.000Z`,
    resolvedBy: null,
    resolvedAt: null,
    resolvedNote: null,
    resolvedRevisionId: null,
    orphaned: false,
    orphanedRevisionId: null,
    firstEntry: {
      id: `${id}-e1`,
      threadId: id,
      authorId: author.id,
      author,
      body: extra.body ?? "First",
      mentions: [],
      mentionGroups: [],
      pictureId: null,
      createdAt: "2026-10-25T10:00:00.000Z",
      editedAt: null,
      deletedAt: null,
    },
    entryCount: 1,
    lastReadAt: null,
    muted: false,
    ...extra,
  };
}

function state(threads, extra = {}) {
  return {
    host: {
      documentId: DOC,
      subjectId: ADA,
      moderate: false,
      shownPublication: null,
      assetHash: "#doc/Team/flow.yaml",
    },
    threads,
    filter: { status: "open", people: "everyone" },
    sort: "recent",
    only: null,
    openThreadId: null,
    ...extra,
  };
}

const ids = (list) => list.map((t) => t.id);

test("search matches the first comment, the author, the anchor and the suggested words", () => {
  const thread = summary({
    body: "Is this the prod endpoint?",
    author: { id: BEN, displayName: "Ben Müller", markerColor: 1 },
    mode: "suggestion",
    patch: { quote: "old words", replacement: "Résumé text" },
  });
  for (const query of [
    "prod endpoint",
    "ENDPOINT prod",
    "muller",
    "gateway",
    "old words",
    "resume",
    "",
    "   ",
  ])
    assert.equal(matchesSearch(thread, query), true, query);
  for (const query of ["staging", "prod staging", "Ada"])
    assert.equal(matchesSearch(thread, query), false, query);
});

test("the list applies the filter and the search together", () => {
  const prod = summary({ id: "prod", body: "Prod endpoint?" });
  const other = summary({ id: "other", body: "Colour of the box" });
  const done = summary({
    id: "done",
    body: "Prod is fixed",
    status: "resolved",
  });
  const s = state([prod, other, done]);
  assert.deepEqual(ids(panelThreads(s, "")).sort(), ["other", "prod"]);
  assert.deepEqual(ids(panelThreads(s, "prod")), ["prod"]);
  assert.deepEqual(
    ids(
      panelThreads(
        { ...s, filter: { status: "all", people: "everyone" } },
        "prod",
      ),
    ).sort(),
    ["done", "prod"],
  );
  const bens = summary({
    id: "bens",
    author: { id: BEN, displayName: "Ben", markerColor: 1 },
  });
  assert.deepEqual(
    ids(
      panelThreads(
        state([prod, bens], { filter: { status: "open", people: "mine" } }),
        "",
      ),
    ),
    ["prod"],
  );
});

test("the open thread keeps its place after Resolve takes it out of Open, until it closes", () => {
  const before = summary({ id: "a", body: "Alpha" });
  const middle = summary({ id: "b", body: "Bravo", status: "resolved" });
  const after = summary({ id: "c", body: "Charlie" });
  const open = state([before, middle, after], {
    sort: "position",
    openThreadId: "b",
  });
  const listed = ids(panelThreads(open, ""));
  assert.ok(listed.includes("b"), "the open card stays listed");
  assert.deepEqual(listed, ["a", "b", "c"], "in its place among the others");
  assert.ok(
    ids(panelThreads(open, "zz-no-match")).includes("b"),
    "a search does not fold the open card away",
  );
  assert.deepEqual(ids(panelThreads({ ...open, openThreadId: null }, "")), [
    "a",
    "c",
  ]);
});

test("orphaned threads stay out of the list (they have their own section)", () => {
  const gone = summary({ id: "gone", orphaned: true });
  const here = summary({ id: "here" });
  assert.deepEqual(
    ids(panelThreads(state([gone, here], { openThreadId: "gone" }), "")),
    ["here"],
  );
});
