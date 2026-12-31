/**
 * DG-593: a chart of the library moves with the table that belongs to it, and a move counts the
 * drafts of the tables that lie in the Trash on their own and go along. The real move services,
 * facts loader, policy and the statements that list what belongs to a document, over rows in
 * memory; the store double refuses a commit that parts a document from its parent, as the
 * database does. The database cases are in
 * scripts/integration/managed-owned-tables-in-charts.test.mjs.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createFactsLoader } from "../../server/managed/facts.mjs";
import { createMoveServices } from "../../server/managed/move-services.mjs";
import * as ownedCharts from "../../server/managed/owned-charts.mjs";
import { evaluatePolicy } from "../../server/managed/policy.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { readModelRepositories } from "../../server/managed/repositories/read-models.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { NOW } from "./managed-policy-fixtures.mjs";
import {
  TENANT,
  Unfaked,
  answers,
  brandWorld,
  bytes,
  outcome,
} from "./brand-public-fixtures.mjs";

const { OWNED_IDS_SQL, TRASHED_TABLE_IDS_SQL } = ownedCharts;
const AT = new Date(NOW - 60000).toISOString();
const TEXT = "chart: 1\n";
/** The same name stands for the same id in every world, so two worlds can be compared. */
const names = new Map();
const uid = (name) => {
  if (!names.has(name)) names.set(name, randomUUID());
  return names.get(name);
};
const LIMITS = {
  maxFolderDepth: 20,
  maxClosureDepth: 20,
  maxClosureNodes: 100,
  maxClosureBytes: 1000000,
};
const person = (id) => ({
  id: uid(id),
  tenantId: TENANT,
  objectId: uid(`entra-${id}`),
  displayName: id,
});

/**
 * Dana owns Team and two more folders: Same (the people of Team) and Wide (Erin as well, a
 * contributor, so a reader of drafts); in Theirs she only reads. `files` maps a name to its
 * document in Team: `{ kind, in, by, trashed, published }`, `in` the file it belongs to, `by` whose
 * draft it holds, `trashed` whether it is in the Trash on its own.
 */
function world(files, { limits = LIMITS } = {}) {
  const rows = { folders: {}, documents: {}, revisions: {}, publications: {} };
  const grant = (who, role) => ({
    id: uid(`grant-${who}-${role}`),
    role,
    tenantId: TENANT,
    principalType: "user",
    objectId: uid(`entra-${who}`),
  });
  const folder = (name, owner, grants) => {
    rows.folders[uid(name)] = {
      id: uid(name),
      parentId: null,
      accessMode: "restricted",
      ownerIds: [uid(owner)],
      owners: [person(owner)],
      name,
      slot: null,
      policyRevision: 1,
      version: "1",
      createdAt: AT,
      updatedAt: AT,
      grants: [grant(owner, "folder-owner"), ...grants],
    };
  };
  const team = [grant("bob", "contributor")];
  folder("Team", "dana", team);
  folder("Same", "dana", team);
  folder("Wide", "dana", [...team, grant("erin", "contributor")]);
  folder("Theirs", "bob", [grant("dana", "reader")]);
  const revise = (name, by) => {
    const id = uid(name),
      revisionId = randomUUID();
    rows.revisions[revisionId] = {
      id: revisionId,
      documentId: id,
      actorId: uid(by),
      sourceBytes: bytes(TEXT),
      contentHash: `sha256:${createHash("sha256").update(TEXT).digest("hex")}`,
      valid: true,
      lineage: null,
      reviewBasePublicationId: null,
      dependencies: [],
      assetIds: [],
      catalogSnapshots: [],
      manifestVersion: 2,
      manifest: {
        registrationSnapshot: {
          version: 1,
          complete: true,
          generation: "fixture",
          slots: [],
        },
      },
    };
    rows.documents[id].headRevisionId = revisionId;
  };
  /** Publishes the revision `name` has now. */
  const publish = (name) => {
    const doc = rows.documents[uid(name)],
      revisionId = doc.headRevisionId,
      { actorId } = rows.revisions[revisionId],
      id = randomUUID();
    const by = person(["dana", "bob"].find((who) => uid(who) === actorId));
    rows.publications[id] = {
      id,
      documentId: doc.id,
      revisionDocumentId: doc.id,
      revisionId,
      proposalId: randomUUID(),
      authorId: actorId,
      author: by,
      approverId: uid("dana"),
      approver: person("dana"),
    };
    doc.publicationId = id;
  };
  for (const [name, file] of Object.entries(files)) {
    rows.documents[uid(name)] = {
      id: uid(name),
      folderId: uid("Team"),
      title: name,
      kind: file.kind,
      visibility: "shared",
      ownerId: uid("dana"),
      owner: person("dana"),
      authorId: uid("dana"),
      author: person("dana"),
      publicationId: null,
      publishedAs: null,
      lineage: null,
      deletedAt: file.trashed ? AT : null,
      parentDocumentId: file.in ? uid(file.in) : null,
      version: "1",
      createdAt: AT,
      updatedAt: AT,
    };
    revise(name, file.by ?? "dana");
    if (file.published) publish(name);
  }

  const documents = () => Object.values(rows.documents);
  const record = (id, deleted = false) => {
    const found = rows.documents[id];
    if (!found || (found.deletedAt !== null) !== deleted)
      throw new StoreError("not-found");
    return structuredClone(found);
  };
  // The real listings of what belongs to a document, over the rows: any other statement is not
  // answered.
  const listing = readModelRepositories({
    query: async (sql, [id, limit]) => {
      const trashed = sql === `${TRASHED_TABLE_IDS_SQL} LIMIT $2`;
      if (!trashed && sql !== `${OWNED_IDS_SQL} LIMIT $2`)
        throw new Unfaked(sql);
      const inside = (parentId) =>
        documents()
          .filter((d) => d.parentDocumentId === parentId)
          .sort((a, b) => (a.id < b.id ? -1 : 1));
      const direct = inside(id);
      const tables = direct
        .filter((d) => d.kind === "chart")
        .flatMap((d) => inside(d.id));
      return {
        rows: [...direct, ...tables]
          .filter((d) => (d.deletedAt !== null) === trashed)
          .slice(0, limit)
          .map((d) => ({ id: d.id })),
      };
    },
  }).readModels.documents;
  const reads = {
    metadataConsumption: () => ({ headers: "0", total: "0" }),
    subjects: {
      get: async ({ id }) => {
        const who = ["dana", "bob", "erin"].find((p) => uid(p) === id);
        if (!who) throw new StoreError("not-found");
        return person(who);
      },
    },
    folders: {
      readAncestry: async ({ id }) => ({
        complete: true,
        items: [structuredClone(rows.folders[id])],
      }),
      areaRoot: async ({ id }) => ({ id, slot: null, personalOwnerId: null }),
      personalArea: async () => null,
      areaSlots: async () => [null],
    },
    documents: {
      getProjectionRecord: async ({ id }) => record(id),
      getDeletedProjectionRecord: async ({ id }) => record(id, true),
      listOwnedIds: (v) => listing.listOwnedIds(v),
      listTrashedTableIds: (v) => listing.listTrashedTableIds(v),
    },
    revisions: {
      listCompleteHistoryIds: async ({ documentId }) =>
        Object.values(rows.revisions)
          .filter((r) => r.documentId === documentId)
          .map((r) => r.id),
      getCompleteRecord: async ({ revisionId }) => {
        const found = rows.revisions[revisionId];
        return {
          record: {
            ...structuredClone(found),
            // structuredClone makes a Buffer a Uint8Array.
            sourceBytes: Buffer.from(found.sourceBytes),
          },
          consumption: {
            nodes: 1,
            edges: 0,
            rawBytes: found.sourceBytes.length,
            catalogMetadataBytes: 0,
            metadataBytes: 0,
            assetBytes: 0,
            depth: 1,
          },
        };
      },
    },
    publications: {
      findExactRevisionAuthority: async () => ({ items: [], exhausted: true }),
      listCompleteTargetPublicationIds: async ({ documentId }) =>
        Object.values(rows.publications)
          .filter((p) => p.documentId === documentId)
          .map((p) => p.id),
      getProjectionRecord: async ({ id }) =>
        structuredClone(rows.publications[id]),
    },
    proposals: {
      getProjectionRecord: async ({ id }) => {
        const p = Object.values(rows.publications).find(
          (each) => each.proposalId === id,
        );
        return {
          id,
          status: "approved",
          authorId: p.authorId,
          author: p.author,
          decisionActor: null,
          targetDocumentId: p.documentId,
          targetFolderId: null,
          submittedDocumentId: p.documentId,
          submittedRevisionId: p.revisionId,
          createdDocumentId: null,
          expectedPublicationId: null,
        };
      },
    },
  };

  const previews = new Map(),
    moved = [];
  const w = brandWorld({
    edit(f) {
      f.subjects.dana.id = uid("dana");
      f.subjects.dana.objectId = uid("entra-dana");
    },
    members: {
      readModels: { ...reads, withMetadataBudget: () => reads },
      sessions: {
        getValid: async ({ id }) => ({
          id,
          subjectId: uid("dana"),
          absoluteExpiresAt: new Date(NOW + 60000).toISOString(),
          idleExpiresAt: new Date(NOW + 60000).toISOString(),
        }),
      },
      folders: { get: async (id) => structuredClone(rows.folders[id]) },
      documents: {
        lockMany: async (ids) =>
          [...new Set(ids)].sort().map((id) => record(id)),
        move: async ({ id, expectedVersion, folderId, audit }) => {
          assert.equal(rows.documents[id].version, expectedVersion);
          moved.push([id, folderId, audit.details?.withDocumentId ?? null]);
          Object.assign(rows.documents[id], { folderId, version: "2" });
          // The tables in the Trash follow, as in the store (`trashedAloneFollow`).
          for (const d of documents())
            if (d.parentDocumentId === id && d.deletedAt !== null)
              Object.assign(d, { folderId, version: "2" });
          return record(id);
        },
      },
      projects: undefined,
      products: undefined,
      movePreviews: {
        deleteExpired: async () => {},
        admit: async () => true,
        insert: async (row) => previews.set(row.id, row),
        get: async ({ id }) => previews.get(id) ?? null,
        consume: async ({ id }) => previews.delete(id),
      },
      query: async (sql) => {
        // The lockout's walk (move-lockout.mjs): nothing uses what moves.
        if (sql.includes("reference_edges")) return { rows: [] };
        throw new Unfaked(sql);
      },
    },
  });
  // The database's check when a transaction commits (check_document_parent, migration 173).
  const transaction = async (...args) => {
    const before = structuredClone(rows.documents);
    const value = await w.config.store.transaction(...args);
    const parted = documents().some(
      (d) =>
        d.parentDocumentId !== null &&
        rows.documents[d.parentDocumentId].folderId !== d.folderId,
    );
    if (parted) {
      rows.documents = before;
      throw new StoreError("store-unavailable", {
        cause: Error("owned document differs from its parent"),
      });
    }
    return value;
  };
  const actor = {
    ...w.actor,
    id: uid("dana"),
    objectId: uid("entra-dana"),
    tenantId: TENANT,
    sessionId: uid("session"),
  };
  const loader = createFactsLoader({ tenantId: TENANT, limits });
  const moves = createMoveServices({
    ...w.config,
    store: { ...w.config.store, transaction },
    factsLoader: loader,
  });
  const etag = (kind, name) =>
    aggregateEtag({ tenantId: TENANT, kind, id: uid(name), version: "1" });
  const asked = (name, to) => ({
    actor,
    action: "resource.move",
    resource: { kind: "document", id: uid(name) },
    operation: { movePhase: "preview", destinationFolderId: uid(to) },
    now: NOW,
  });
  const request = (name) => ({
    actor,
    kind: "document",
    resourceId: uid(name),
    requestId: randomUUID(),
  });
  return {
    rows,
    moved,
    revise,
    publish,
    facts: (name, to = "Same") => loader.load(w.tx, asked(name, to)),
    decide: (name, facts, to = "Same") =>
      evaluatePolicy({ ...asked(name, to), facts }),
    preview: (name, to = "Same") =>
      outcome(() =>
        moves.preview({ ...request(name), destinationFolderId: uid(to) }),
      ),
    commit: (name, preview, to = "Same", acknowledgeExposure = true) =>
      outcome(() =>
        moves.commit({
          ...request(name),
          ifMatch: etag("document", name),
          input: {
            previewId: preview?.id ?? randomUUID(),
            destinationFolderId: uid(to),
            expectedDestinationEtag: etag("folder", to),
            acknowledgeExposure,
          },
        }),
      ),
  };
}
const told = (error) => `${error?.stack}\n${error?.cause?.stack ?? ""}`;
/** Moves `name` with everything in `along`, and nothing else; the preview's answer. */
async function assertMoves(w, name, along, to = "Same") {
  const facts = await w.facts(name, to);
  assert.deepEqual(
    [...Object.keys(facts.history)].sort(),
    [name, ...along].map(uid).sort(),
    "in the decision",
  );
  const { value, error } = await w.preview(name, to);
  assert.ok(value, told(error));
  const done = await w.commit(name, value, to);
  assert.ok(done.value, told(done.error));
  assert.deepEqual(w.moved[0], [uid(name), uid(to), null]);
  assert.deepEqual(
    w.moved.slice(1).sort(),
    along.map((each) => [uid(each), uid(to), uid(name)]).sort(),
    "in the commit",
  );
  const { id: _id, expiresAt: _expiresAt, ...answer } = value;
  return answer;
}
const chart = { kind: "chart" };
const table = { kind: "table", in: "Sales" };

test("a chart of the library moves with its table", async () => {
  const w = world({ Sales: chart, Rows: table, Other: chart });
  await assertMoves(w, "Sales", ["Rows"]);
  for (const name of ["Sales", "Rows"])
    assert.equal(w.rows.documents[uid(name)].folderId, uid("Same"), name);
  assert.equal(w.rows.documents[uid("Rows")].parentDocumentId, uid("Sales"));
});

test("a chart without a table, and a document with its charts and their tables, move as before", async () => {
  await assertMoves(world({ Sales: chart }), "Sales", []);
  const inside = { kind: "chart", in: "Report" };
  await assertMoves(
    world({ Report: { kind: "doc" }, Sales: inside, Costs: inside }),
    "Report",
    ["Sales", "Costs"],
  );
  await assertMoves(
    world({ Report: { kind: "doc" }, Sales: inside, Rows: table }),
    "Report",
    ["Sales", "Rows"],
  );
  // What owns nothing asks for no list.
  const w = world({ Plan: { kind: "diagram" } });
  assert.equal((await w.facts("Plan")).ownedCharts, undefined);
  await assertMoves(w, "Plan", []);
});

test("another person's draft of the table is not opened to new draft readers, and the refusal does not name the table", async () => {
  const w = world({ Sales: chart, Rows: { ...table, by: "bob" } });
  const { value, error } = await w.preview("Sales", "Wide");
  assert.ok(value, told(error));
  assert.equal(value.broadensAccess, true);
  assert.equal(value.blockedRestrictedHistory, true);
  const refused = await w.commit("Sales", value, "Wide");
  assert.equal(refused.error?.code, "conflict", told(refused.error));
  assert.deepEqual(w.moved, []);
  const sent = JSON.stringify([value, answers(refused.error)]);
  for (const secret of ["Rows", uid("Rows")])
    assert.equal(sent.includes(secret), false, sent);
  // Where nobody new reads drafts it moves.
  await assertMoves(
    world({ Sales: chart, Rows: { ...table, by: "bob" } }),
    "Sales",
    ["Rows"],
  );
});

test("the mover's own draft of the table goes along once the wider access is acknowledged", async () => {
  const w = world({ Sales: chart, Rows: table });
  const { value } = await w.preview("Sales", "Wide");
  const silent = await w.commit("Sales", value, "Wide", false);
  assert.equal(silent.error?.code, "conflict", told(silent.error));
  assert.deepEqual(w.moved, []);
  const own = await assertMoves(w, "Sales", ["Rows"], "Wide");
  assert.equal(own.broadensAccess, true);
  assert.equal(own.opensDrafts, true);
  assert.equal(own.blockedRestrictedHistory, false);
});

test("who gains access is told the same with and without the table", async () => {
  for (const to of ["Same", "Wide"]) {
    const without = world({ Sales: chart }),
      withIt = world({ Sales: chart, Rows: table });
    const exposure = async (w) =>
      w.decide("Sales", await w.facts("Sales", to), to).exposure;
    const gained = await exposure(withIt);
    assert.equal(gained.gained.length, to === "Wide" ? 1 : 0);
    assert.deepEqual(gained, await exposure(without));
    assert.deepEqual(
      await assertMoves(withIt, "Sales", ["Rows"], to),
      await assertMoves(without, "Sales", [], to),
    );
  }
});

test("a table changed after the preview makes the preview stale", async () => {
  const w = world({ Sales: chart, Rows: table });
  const { value, error } = await w.preview("Sales");
  assert.ok(value, told(error));
  w.revise("Rows", "dana");
  const refused = await w.commit("Sales", value);
  assert.equal(refused.error?.code, "stale-base", told(refused.error));
  assert.deepEqual(w.moved, []);
});

test("who may not add to the folder moves neither, and is told nothing of the table", async () => {
  const w = world({ Sales: chart, Rows: table });
  for (const run of [w.preview, (n, to) => w.commit(n, null, to)]) {
    const { error } = await run("Sales", "Theirs");
    assert.equal(error?.code, "not-found", told(error));
    const sent = JSON.stringify(answers(error));
    for (const secret of ["Rows", uid("Rows")])
      assert.equal(sent.includes(secret), false, sent);
  }
  assert.deepEqual(w.moved, []);
});

const trashed = { ...table, trashed: true };
const theirs = { ...trashed, by: "bob" };
/** `Rows` in the Trash with `file`'s draft, under each kind of document that can hold it. */
const holders = (file) => [
  [{ Book: { kind: "workbook" }, Rows: { ...file, in: "Book" } }, "Book", []],
  [{ Report: { kind: "doc" }, Rows: { ...file, in: "Report" } }, "Report", []],
  [
    {
      Report: { kind: "doc" },
      Sales: { kind: "chart", in: "Report" },
      Rows: file,
    },
    "Report",
    ["Sales"],
  ],
];
/** The chart of the library that `Rows` belongs to. */
const ofLibraryChart = (file) => [{ Sales: chart, Rows: file }, "Sales", []];
/** The commit moves `along` itself, and the store takes `Rows`, still in the Trash, with it. */
async function assertFollows([files, name, along], to) {
  const w = world(files);
  const { value, error } = await w.preview(name, to);
  assert.ok(value, told(error));
  assert.equal(value.blockedRestrictedHistory, false);
  assert.equal(value.broadensAccess, to === "Wide");
  const done = await w.commit(name, value, to);
  assert.ok(done.value, told(done.error));
  assert.deepEqual(w.moved, [
    [uid(name), uid(to), null],
    ...along.map((each) => [uid(each), uid(to), uid(name)]),
  ]);
  const { folderId, deletedAt } = w.rows.documents[uid("Rows")];
  assert.deepEqual([folderId, deletedAt], [uid(to), AT]);
}
/** The preview says the move is blocked, the commit is refused, and neither tells of `Rows`. */
async function assertKeepsDraft([files, name]) {
  const w = world(files);
  const { value, error } = await w.preview(name, "Wide");
  assert.ok(value, told(error));
  assert.equal(value.broadensAccess, true);
  assert.equal(value.blockedRestrictedHistory, true);
  const refused = await w.commit(name, value, "Wide");
  assert.equal(refused.error?.code, "conflict", told(refused.error));
  assert.deepEqual(w.moved, []);
  // The same words as for a living table, and nothing of the table or whose draft it is.
  const living = world({ ...files, Rows: { ...files.Rows, trashed: false } });
  const seen = await living.preview(name, "Wide");
  const same = await living.commit(name, seen.value, "Wide");
  assert.deepEqual(answers(refused.error), answers(same.error));
  const shown = ({ id: _id, expiresAt: _expiresAt, ...rest }) => rest;
  assert.deepEqual(shown(value), shown(seen.value));
  const sent = JSON.stringify([value, answers(refused.error)]);
  for (const secret of ["Rows", uid("Rows"), uid("bob"), uid("entra-bob")])
    assert.equal(sent.includes(secret), false, sent);
}
/** Trashed, restored or changed after the preview: the proof alone notices. */
async function assertStale(make) {
  for (const [file, change] of [
    [{ trashed: false }, (w, doc) => (doc.deletedAt = AT)],
    [{}, (w, doc) => (doc.deletedAt = null)],
    [{}, (w) => w.revise("Rows", "dana")],
    [{}, (w) => w.publish("Rows")],
    [{}, (w, doc) => (doc.version = "2")],
    [{}, (w, doc) => delete w.rows.documents[doc.id]],
  ]) {
    const [files, name] = make({ ...trashed, ...file });
    const w = world(files);
    const { value, error } = await w.preview(name);
    assert.ok(value, told(error));
    change(w, w.rows.documents[uid("Rows")]);
    const refused = await w.commit(name, value);
    assert.equal(
      refused.error?.code,
      "stale-base",
      `${change}: ${told(refused.error)}`,
    );
    assert.deepEqual(w.moved, []);
  }
}

test("another person's draft in a table that lies in the Trash is not opened to new draft readers", async () => {
  for (const each of holders(theirs)) await assertKeepsDraft(each);
});

test("the same for the table of a chart of the library", () =>
  assertKeepsDraft(ofLibraryChart(theirs)));

test("a document moves with a table in the Trash when no draft of another person is opened", async () => {
  for (const [file, to] of [
    [trashed, "Wide"],
    [{ ...theirs, published: true }, "Wide"],
    [theirs, "Same"],
  ])
    for (const each of holders(file)) await assertFollows(each, to);
});

test("the same for a chart of the library", async () => {
  for (const [file, to] of [
    [trashed, "Wide"],
    [{ ...theirs, published: true }, "Wide"],
    [theirs, "Same"],
  ])
    await assertFollows(ofLibraryChart(file), to);
});

test("a published table counts as a draft again once another person changed it", async () => {
  const [files, name] = holders({ ...theirs, published: true })[0];
  const w = world(files);
  w.revise("Rows", "bob");
  const { value, error } = await w.preview(name, "Wide");
  assert.ok(value, told(error));
  assert.equal(value.blockedRestrictedHistory, true);
});

test("a table trashed, restored or changed after the preview makes the preview stale", () =>
  assertStale((file) => holders(file)[0]));

test("the same for the table in the Trash of a chart of the library", () =>
  assertStale(ofLibraryChart));

test("the tables in the Trash are named apart, and with the living ones stay within the limit", async () => {
  const files = {
    Report: { kind: "doc" },
    Sales: { kind: "chart", in: "Report" },
    Rows: trashed,
    Live: { kind: "table", in: "Report" },
  };
  const w = world(files),
    facts = await w.facts("Report");
  assert.deepEqual(
    [...facts.ownedCharts[uid("Report")]].sort(),
    [uid("Sales"), uid("Live")].sort(),
  );
  assert.deepEqual(facts.trashedTables, { [uid("Report")]: [uid("Rows")] });
  assert.equal(facts.complete.trashedTables, true);
  assert.equal(w.decide("Report", facts).allowed, true);
  // Four documents move; what owns nothing asks for no list.
  const within = (maxClosureNodes) =>
    world(files, { limits: { ...LIMITS, maxClosureNodes } }).preview("Report");
  assert.ok((await within(4)).value);
  for (const limit of [3, 2]) {
    const { error } = await within(limit);
    assert.equal(error?.code, "read-budget-exceeded", told(error));
  }
  assert.equal(
    (await world({ Plan: { kind: "diagram" } }).facts("Plan")).trashedTables,
    undefined,
  );
  // Without one the decision is what it was.
  const { Rows: _rows, ...without } = files;
  assert.deepEqual(
    (await world(without).facts("Report")).trashedTables[uid("Report")],
    [],
  );
});

test("the decision holds each table named as trashed to being one, shared, of the document and within the limit", async () => {
  const w = world({
    Report: { kind: "doc" },
    Sales: { kind: "chart", in: "Report" },
    Rows: trashed,
    Other: chart,
    Foreign: { kind: "table", in: "Other", trashed: true },
  });
  const facts = await w.facts("Report"),
    top = uid("Report"),
    file = uid("Rows");
  assert.equal(w.decide("Report", facts).allowed, true);
  const foreign = await w.facts("Other");
  for (const change of [
    (f) => delete f.trashedTables,
    (f) => (f.trashedTables = {}),
    (f) => (f.trashedTables[top] = file),
    (f) => delete f.complete.trashedTables,
    (f) => (f.complete.trashedTables = false),
    (f) => (f.limits.maxClosureNodes = 2),
    (f) => f.trashedTables[top].push(file),
    (f) => f.ownedCharts[top].push(file),
    // Another chart's table, with everything the decision could ask of it.
    (f) => {
      const other = structuredClone(foreign);
      for (const name of ["documents", "revisions", "history"])
        Object.assign(f[name], other[name]);
      f.trashedTables[top] = [uid("Foreign")];
    },
    // The chart it belongs to does not move.
    (f) => (f.ownedCharts[top] = []),
    (f) => (f.documents[file].parentDocumentId = null),
    (f) => (f.documents[file].deletedAt = null),
    (f) => (f.documents[file].kind = "chart"),
    (f) => (f.documents[file].visibility = "private"),
    (f) => (f.documents[file].folderId = uid("Same")),
    (f) => delete f.documents[file],
    (f) => delete f.history[file],
  ]) {
    const copy = structuredClone(facts);
    change(copy);
    assert.equal(w.decide("Report", copy).allowed, false, String(change));
  }
});
