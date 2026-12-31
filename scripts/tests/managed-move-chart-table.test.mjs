/**
 * DG-593: a chart of the library moves with the table that belongs to it. The real move services,
 * facts loader, policy and the statement that lists what belongs to a document, over rows in
 * memory; the store double refuses a commit that parts a document from its parent, as the
 * database does. The database cases are in
 * scripts/integration/managed-owned-tables-in-charts.test.mjs.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createFactsLoader } from "../../server/managed/facts.mjs";
import { createMoveServices } from "../../server/managed/move-services.mjs";
import { OWNED_IDS_SQL } from "../../server/managed/owned-charts.mjs";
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
 * document in Team: `{ kind, in, by }`, `in` the file it belongs to and `by` whose draft it holds.
 */
function world(files) {
  const rows = { folders: {}, documents: {}, revisions: {} };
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
      deletedAt: null,
      parentDocumentId: file.in ? uid(file.in) : null,
      version: "1",
      createdAt: AT,
      updatedAt: AT,
    };
    revise(name, file.by ?? "dana");
  }

  const documents = () => Object.values(rows.documents);
  const record = (id) => {
    if (!rows.documents[id]) throw new StoreError("not-found");
    return structuredClone(rows.documents[id]);
  };
  // The real listing of what belongs to a document, over the rows: any other statement is not
  // answered.
  const listing = readModelRepositories({
    query: async (sql, [id, limit]) => {
      if (sql !== `${OWNED_IDS_SQL} LIMIT $2`) throw new Unfaked(sql);
      const inside = (parentId) =>
        documents()
          .filter((d) => d.parentDocumentId === parentId)
          .sort((a, b) => (a.id < b.id ? -1 : 1));
      const direct = inside(id);
      const tables = direct
        .filter((d) => d.kind === "chart")
        .flatMap((d) => inside(d.id));
      return {
        rows: [...direct, ...tables].slice(0, limit).map((d) => ({ id: d.id })),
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
      listOwnedIds: (v) => listing.listOwnedIds(v),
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
      listCompleteTargetPublicationIds: async () => [],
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
        lockMany: async (ids) => [...new Set(ids)].sort().map(record),
        move: async ({ id, expectedVersion, folderId, audit }) => {
          assert.equal(rows.documents[id].version, expectedVersion);
          moved.push([id, folderId, audit.details?.withDocumentId ?? null]);
          Object.assign(rows.documents[id], { folderId, version: "2" });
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
  const loader = createFactsLoader({ tenantId: TENANT, limits: LIMITS });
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
