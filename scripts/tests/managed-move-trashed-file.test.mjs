/**
 * DG-673: a folder moves while a file in it is in the Trash, and the file travels along. The real
 * move services, facts loader, policy and subtree statement over rows in memory; the store double
 * maps errors as the real store does (brand-public-fixtures.mjs). The database cases are in
 * scripts/integration/managed-move-routes.test.mjs.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createFactsLoader } from "../../server/managed/facts.mjs";
import { createMoveServices } from "../../server/managed/move-services.mjs";
import { evaluatePolicy } from "../../server/managed/policy.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { readModelRepositories } from "../../server/managed/repositories/read-models.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { NOW } from "./managed-policy-fixtures.mjs";
import {
  TENANT,
  Unfaked,
  brandWorld,
  bytes,
  outcome,
} from "./brand-public-fixtures.mjs";

const DELETED = new Date(NOW - 60000).toISOString();
const YAML = 'diagram: "1"\n';
/** The same name stands for the same id in every world, so two worlds can be compared. */
const names = new Map();
const uid = (name) => {
  if (!names.has(name)) names.set(name, randomUUID());
  return names.get(name);
};
const PEOPLE = ["dana", "bob", "erin"];
const LIMITS = {
  maxFolderDepth: 20,
  maxClosureDepth: 20,
  maxClosureNodes: 100,
  maxClosureBytes: 1000000,
};

/**
 * Dana owns Team, Box in it, Inner in Box, and two more roots: Same (the people of Team) and Wide
 * (Erin as well, a contributor, so a reader of drafts). `files` maps a name to its document:
 * `{ folder, by, deletedAt, visibility, kind, pins }`, by default Dana's own shared draft in Box.
 */
function world(files, { limits = LIMITS } = {}) {
  const rows = { folders: {}, documents: {}, revisions: {} };
  const person = (id) => ({
    id: uid(id),
    tenantId: TENANT,
    objectId: uid(`entra-${id}`),
    displayName: id,
  });
  const grant = (who, role) => ({
    id: uid(`grant-${who}-${role}`),
    role,
    tenantId: TENANT,
    principalType: "user",
    objectId: uid(`entra-${who}`),
  });
  const folder = (name, parent, grants) => {
    rows.folders[uid(name)] = {
      id: uid(name),
      parentId: parent && uid(parent),
      accessMode: parent ? "inherited" : "restricted",
      ownerIds: [uid("dana")],
      owners: [person("dana")],
      name,
      slot: null,
      policyRevision: 1,
      version: "1",
      createdAt: DELETED,
      updatedAt: DELETED,
      grants: [grant("dana", "folder-owner"), ...grants],
    };
  };
  const team = [grant("bob", "contributor")];
  folder("Team", null, team);
  folder("Same", null, team);
  folder("Wide", null, [...team, grant("erin", "contributor")]);
  folder("Box", "Team", []);
  folder("Inner", "Box", []);
  for (const [name, file] of Object.entries(files)) {
    const { folder: at = "Box", by = "dana", pins = [] } = file,
      id = uid(name),
      revisionId = uid(`${name} revision`);
    rows.documents[id] = {
      id,
      folderId: uid(at),
      title: name,
      kind: file.kind ?? "diagram",
      visibility: file.visibility ?? "shared",
      ownerId: uid(by),
      owner: person(by),
      authorId: uid(by),
      author: person(by),
      headRevisionId: revisionId,
      publicationId: null,
      lineage: null,
      deletedAt: file.deletedAt ?? null,
      version: "1",
      createdAt: DELETED,
      updatedAt: DELETED,
    };
    const contentHash = `sha256:${createHash("sha256").update(YAML).digest("hex")}`;
    rows.revisions[revisionId] = {
      id: revisionId,
      documentId: id,
      actorId: uid(by),
      sourceBytes: bytes(YAML),
      contentHash,
      valid: true,
      lineage: null,
      reviewBasePublicationId: null,
      dependencies: pins.map((to) => ({
        kind: "diagram",
        reference: `ws/${to}`,
        documentId: uid(to),
        revisionId: uid(`${to} revision`),
        hashMeaning: "yaml-bytes",
        contentHash,
        authority: { type: "direct" },
      })),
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
  }

  // The rows the loader reads, as the read models answer them.
  const below = (id) => [
    id,
    ...Object.values(rows.folders)
      .filter((f) => f.parentId === id)
      .flatMap((f) => below(f.id)),
  ];
  const chain = (id) => {
    const f = rows.folders[id];
    if (!f) throw new StoreError("not-found");
    return f.parentId === null || f.accessMode === "restricted"
      ? [f]
      : [f, ...chain(f.parentId)];
  };
  const record = (id, deleted) => {
    const d = rows.documents[id];
    if (!d || (d.deletedAt !== null) !== deleted)
      throw new StoreError("not-found");
    return structuredClone(d);
  };
  // The real statements of the subtree listing, over the rows: a condition this double does not
  // know is not answered.
  const subtree = readModelRepositories({
    query: async (sql, [folderIds, limit]) => {
      const where =
        /^SELECT (?:count\(\*\)::bigint AS n|id) FROM documents WHERE folder_id=ANY\(\$1::uuid\[\]\)( AND \(deleted_at IS NULL OR visibility='shared'\))?(?: ORDER BY id LIMIT \$2)?$/.exec(
          sql,
        );
      if (!where) throw new Unfaked(sql);
      const found = Object.values(rows.documents)
        .filter((d) => folderIds.includes(d.folderId))
        .filter(
          (d) => !where[1] || d.deletedAt === null || d.visibility === "shared",
        )
        .map((d) => ({ id: d.id }))
        .sort((a, b) => (a.id < b.id ? -1 : 1));
      return {
        rows: sql.includes("count(*)")
          ? [{ n: String(found.length) }]
          : found.slice(0, limit),
      };
    },
  }).readModels.documents;
  const reads = {
    metadataConsumption: () => ({ headers: "0", total: "0" }),
    subjects: {
      get: async ({ id }) => {
        const who = PEOPLE.find((p) => uid(p) === id);
        if (!who) throw new StoreError("not-found");
        return person(who);
      },
    },
    folders: {
      readAncestry: async ({ id }) => ({
        complete: true,
        items: structuredClone(chain(id)),
      }),
      readSubtree: async ({ id }) => ({
        complete: true,
        items: below(id).map((each) => ({ id: each })),
      }),
      areaRoot: async ({ id }) => ({ id, slot: null, personalOwnerId: null }),
      personalArea: async () => null,
      areaSlots: async () => [null],
    },
    documents: {
      getProjectionRecord: async ({ id }) => record(id, false),
      getDeletedProjectionRecord: async ({ id }) => record(id, true),
      listSubtreeDocumentIds: (v) => subtree.listSubtreeDocumentIds(v),
    },
    revisions: {
      listCompleteHistoryIds: async ({ documentId }) =>
        Object.values(rows.revisions)
          .filter((r) => r.documentId === documentId)
          .map((r) => r.id),
      getCompleteRecord: async ({ revisionId }) => ({
        record: structuredClone(rows.revisions[revisionId]),
        consumption: {
          nodes: 1,
          edges: 0,
          rawBytes: rows.revisions[revisionId].sourceBytes.length,
          catalogMetadataBytes: 0,
          metadataBytes: 0,
          assetBytes: 0,
          depth: 1,
        },
      }),
    },
    publications: {
      findExactRevisionAuthority: async () => ({ items: [], exhausted: true }),
      listCompleteTargetPublicationIds: async () => [],
    },
  };
  // structuredClone makes a Buffer a Uint8Array.
  const complete = reads.revisions.getCompleteRecord;
  reads.revisions.getCompleteRecord = async (v) => {
    const answer = await complete(v);
    answer.record.sourceBytes = Buffer.from(answer.record.sourceBytes);
    return answer;
  };

  const previews = new Map(),
    moved = [];
  const w = brandWorld({
    edit(f) {
      f.subjects.dana.id = uid("dana");
      f.subjects.dana.objectId = uid("entra-dana");
    },
    members: {
      readModels: { withMetadataBudget: () => reads },
      sessions: {
        getValid: async ({ id }) => ({
          id,
          subjectId: uid("dana"),
          absoluteExpiresAt: new Date(NOW + 60000).toISOString(),
          idleExpiresAt: new Date(NOW + 60000).toISOString(),
        }),
      },
      folders: {
        get: async (id) => structuredClone(rows.folders[id]),
        move: async ({ id, parentId }) => {
          moved.push([id, parentId]);
          return {
            ...structuredClone(rows.folders[id]),
            parentId,
            version: "2",
          };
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
  const actor = {
    ...w.actor,
    id: uid("dana"),
    objectId: uid("entra-dana"),
    tenantId: TENANT,
    sessionId: uid("session"),
  };
  const loader = createFactsLoader({ tenantId: TENANT, limits });
  const moves = createMoveServices({ ...w.config, factsLoader: loader });
  const etag = (name) =>
    aggregateEtag({
      tenantId: TENANT,
      kind: "folder",
      id: uid(name),
      version: "1",
    });
  const request = () => ({
    actor,
    kind: "folder",
    resourceId: uid("Box"),
    requestId: randomUUID(),
  });
  return {
    rows,
    moved,
    decide: (facts, to = "Same") =>
      evaluatePolicy({
        facts,
        actor,
        now: NOW,
        action: "resource.move",
        resource: { kind: "folder", id: uid("Box") },
        operation: { movePhase: "preview", destinationFolderId: uid(to) },
      }),
    facts: (to = "Same") =>
      loader.load(w.tx, {
        actor,
        action: "resource.move",
        resource: { kind: "folder", id: uid("Box") },
        operation: { movePhase: "preview", destinationFolderId: uid(to) },
        now: NOW,
      }),
    preview: (to = "Same") =>
      outcome(() =>
        moves.preview({ ...request(), destinationFolderId: uid(to) }),
      ),
    commit: (preview, to = "Same") =>
      outcome(() =>
        moves.commit({
          ...request(),
          ifMatch: etag("Box"),
          input: {
            previewId: preview?.id ?? randomUUID(),
            destinationFolderId: uid(to),
            expectedDestinationEtag: etag(to),
            acknowledgeExposure: true,
          },
        }),
      ),
  };
}
const told = (error) => `${error?.stack}\n${error?.cause?.stack ?? ""}`;
/** The preview's answer; the commit then reaches the move itself, once. */
async function assertMoves(w, to = "Same") {
  const { value, error } = await w.preview(to);
  assert.ok(value, told(error));
  const done = await w.commit(value, to);
  assert.deepEqual(w.moved, [[uid("Box"), uid(to)]], told(done.error));
  const { id: _id, expiresAt: _expiresAt, ...answer } = value;
  return answer;
}
async function assertRefused(w, code, to = "Same") {
  for (const run of [() => w.preview(to), () => w.commit(null, to)]) {
    const { error } = await run();
    assert.equal(error?.code, code, told(error));
    assert.equal(error.rule, undefined);
  }
  assert.deepEqual(w.moved, []);
}
const gone = { deletedAt: DELETED };

test("a folder moves with a shared file in the Trash, its own or in a folder below it", async () => {
  await assertMoves(world({ Plan: {} }));
  for (const file of [
    gone,
    { ...gone, by: "bob" },
    { ...gone, folder: "Inner" },
  ])
    await assertMoves(world({ Plan: {}, Gone: file }));
});

test("someone else's private file in the Trash neither stops the move nor leaves a trace in it", async () => {
  const theirs = { ...gone, by: "bob", visibility: "private" };
  const without = world({ Plan: {} }),
    withIt = world({ Plan: {}, Secret: theirs });
  assert.deepEqual(await assertMoves(withIt), await assertMoves(without));
  // Everything the decision, its proof and its budget are made of is the same.
  assert.deepEqual(await withIt.facts(), await without.facts());
  // Nor does it count against the limit of what is loaded; a shared one does.
  const limits = { ...LIMITS, maxClosureNodes: 2 };
  await assertMoves(
    world({ Plan: {}, Gone: gone, Secret: theirs }, { limits }),
  );
  await assertRefused(
    world({ Plan: {}, Gone: gone, More: gone }, { limits }),
    "read-budget-exceeded",
  );
  // A living one stops it as before.
  await assertRefused(
    world({ Secret: { by: "bob", visibility: "private" } }),
    "not-found",
  );
});

test("another person's draft in the Trash is not opened to new draft readers, as a living one is not", async () => {
  for (const file of [{ by: "bob" }, { ...gone, by: "bob" }]) {
    const w = world({ Plan: {}, Draft: file });
    const { value, error } = await w.preview("Wide");
    assert.ok(value, told(error));
    assert.equal(value.broadensAccess, true);
    assert.equal(value.blockedRestrictedHistory, true);
    const refused = await w.commit(value, "Wide");
    assert.equal(refused.error?.code, "conflict", told(refused.error));
    assert.deepEqual(w.moved, []);
  }
  // The mover's own is part of what they acknowledge.
  const own = await assertMoves(world({ Draft: gone }), "Wide");
  assert.equal(own.broadensAccess, true);
  assert.equal(own.blockedRestrictedHistory, false);
});

test("a file trashed or restored after the preview makes the preview stale", async () => {
  for (const [before, after] of [
    [null, DELETED],
    [DELETED, null],
  ]) {
    const w = world({ Plan: {}, File: { deletedAt: before } });
    const { value, error } = await w.preview();
    assert.ok(value, told(error));
    // The proof alone notices: the real store advances the policy epoch as well.
    w.rows.documents[uid("File")].deletedAt = after;
    const refused = await w.commit(value);
    assert.equal(refused.error?.code, "stale-base", told(refused.error));
    assert.deepEqual(w.moved, []);
  }
});

test("a living diagram moves with the trashed part it uses, and not when that part stays behind", async () => {
  const part = { ...gone, kind: "component" },
    uses = { pins: ["Part"] };
  await assertMoves(world({ Plan: uses, Part: part }));
  await assertRefused(
    world({ Plan: uses, Part: { ...part, folder: "Team" } }),
    "not-found",
  );
});

test("the decision holds the files named as trashed to being so, shared, in the folder and within the limit", async () => {
  const w = world({ Plan: {}, Gone: gone }),
    facts = await w.facts(),
    file = uid("Gone");
  assert.deepEqual(facts.subtrees[uid("Box")].documentIds, [uid("Plan")]);
  assert.deepEqual(facts.subtrees[uid("Box")].trashedIds, [file]);
  assert.equal(w.decide(facts).allowed, true);
  const tampered = (change) => {
    const copy = structuredClone(facts);
    change(copy, copy.subtrees[uid("Box")]);
    return copy;
  };
  for (const change of [
    (f) => (f.documents[file].deletedAt = null),
    (f) => (f.documents[file].visibility = "private"),
    (f) => (f.documents[file].folderId = uid("Team")),
    (f) => delete f.documents[file],
    (f) => delete f.history[file],
    (_f, tree) => (tree.trashedIds = file),
    (_f, tree) => tree.documentIds.push(file),
    (f) => (f.limits.maxClosureNodes = 1),
  ])
    assert.equal(w.decide(tampered(change)).allowed, false, String(change));
});
