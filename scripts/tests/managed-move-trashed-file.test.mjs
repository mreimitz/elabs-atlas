/**
 * DG-673: a folder moves while a file in it is in the Trash, and the file travels along; so does a
 * subfolder in the Trash with all that lies in it. Who counts as a reader of drafts by a move, and
 * that the mover is asked before such a person reads the mover's own drafts. The real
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

/** The statements of what lies in subfolders in the Trash, exactly as the read models send them. */
const TRASHED_FOLDERS =
    "WITH RECURSIVE gone AS (SELECT f.id,1 AS depth FROM folders f WHERE f.parent_id=ANY($1::uuid[]) AND f.deleted_at IS NOT NULL UNION ALL SELECT f.id,g.depth+1 FROM folders f JOIN gone g ON f.parent_id=g.id WHERE g.depth<=$2) SELECT id,depth FROM gone ORDER BY depth,id LIMIT $3",
  TRASHED_FOLDER_FILES =
    "SELECT id FROM documents WHERE folder_id=ANY($1::uuid[]) AND visibility='shared' ORDER BY id LIMIT $2";

/**
 * Dana owns Team, Box in it, Inner in Box, and two more roots: Same (the people of Team) and Wide
 * (Erin as well, a contributor, so a reader of drafts). `files` maps a name to its document:
 * `{ folder, by, deletedAt, visibility, kind, pins }`, by default Dana's own shared draft in Box.
 * `folders` adds or replaces folders: `{ parent, restricted, personal, grants, deletedAt }`, with
 * `grants` a map of person to role and `personal` for the root of Dana's Personal area.
 * `mover` is the person who moves, by default Dana.
 */
function world(files, { limits = LIMITS, folders = {}, mover = "dana" } = {}) {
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
  const folder = (name, parent, grants, how = {}) => {
    const owners = PEOPLE.filter(
      (who) =>
        who === "dana" ||
        grants.some(
          (g) =>
            g.role === "folder-owner" && g.objectId === uid(`entra-${who}`),
        ),
    );
    rows.folders[uid(name)] = {
      id: uid(name),
      parentId: parent && uid(parent),
      accessMode: parent && !how.restricted ? "inherited" : "restricted",
      personalOwnerId: how.personal ? uid("dana") : null,
      deletedAt: how.deletedAt ?? null,
      deletedRootId: how.deletedAt ? uid(name) : null,
      deletedBy: how.deletedAt ? uid("dana") : null,
      ownerIds: owners.map(uid),
      owners: owners.map(person),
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
  for (const [name, how] of Object.entries(folders))
    folder(
      name,
      how.parent ?? null,
      Object.entries(how.grants ?? {}).map(([who, role]) => grant(who, role)),
      how,
    );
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
      .filter((f) => f.parentId === id && f.deletedAt === null)
      .flatMap((f) => below(f.id)),
  ];
  const chain = (id) => {
    const f = rows.folders[id];
    if (!f) throw new StoreError("not-found");
    return f.parentId === null || f.accessMode === "restricted"
      ? [f]
      : [f, ...chain(f.parentId)];
  };
  /** The Personal owner of the tree a folder lies in. */
  const area = (id) => {
    const f = rows.folders[id];
    return f.parentId === null ? f.personalOwnerId : area(f.parentId);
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
    query: async (sql, params) => {
      const [folderIds, limit] = params;
      if (sql === TRASHED_FOLDERS) {
        const [, most, count] = params,
          all = Object.values(rows.folders),
          found = [];
        let level = all.filter(
          (f) => folderIds.includes(f.parentId) && f.deletedAt !== null,
        );
        for (let depth = 1; level.length && depth <= most + 1; depth++) {
          found.push(...level.map(({ id }) => ({ id, depth })));
          level = all.filter((f) => level.some((up) => up.id === f.parentId));
        }
        return { rows: found.slice(0, count) };
      }
      if (sql === TRASHED_FOLDER_FILES)
        return {
          rows: Object.values(rows.documents)
            .filter(
              (d) =>
                folderIds.includes(d.folderId) && d.visibility === "shared",
            )
            .map(({ id }) => ({ id }))
            .slice(0, limit),
        };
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
  }).readModels;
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
      listTrashedSubfolderIds: (v) =>
        subtree.folders.listTrashedSubfolderIds(v),
      areaRoot: async ({ id }) => ({
        id,
        slot: null,
        personalOwnerId: area(id),
      }),
      personalArea: async ({ id }) => area(id),
      areaSlots: async () => [null],
    },
    documents: {
      getProjectionRecord: async ({ id }) => record(id, false),
      getDeletedProjectionRecord: async ({ id }) => record(id, true),
      listSubtreeDocumentIds: (v) =>
        subtree.documents.listSubtreeDocumentIds(v),
      listTrashedFolderDocumentIds: (v) =>
        subtree.documents.listTrashedFolderDocumentIds(v),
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
      f.subjects.dana.id = uid(mover);
      f.subjects.dana.objectId = uid(`entra-${mover}`);
    },
    members: {
      readModels: { withMetadataBudget: () => reads },
      sessions: {
        getValid: async ({ id }) => ({
          id,
          subjectId: uid(mover),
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
    id: uid(mover),
    objectId: uid(`entra-${mover}`),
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
  const request = (resource = { kind: "folder", id: uid("Box") }) => ({
    actor,
    kind: resource.kind,
    resourceId: resource.id,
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
    preview: (to = "Same", resource) =>
      outcome(() =>
        moves.preview({ ...request(resource), destinationFolderId: uid(to) }),
      ),
    commit: (preview, to = "Same", acknowledgeExposure = true) =>
      outcome(() =>
        moves.commit({
          ...request(),
          ifMatch: etag("Box"),
          input: {
            previewId: preview?.id ?? randomUUID(),
            destinationFolderId: uid(to),
            expectedDestinationEtag: etag(to),
            acknowledgeExposure,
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

const TRASHED = { parent: "Box", deletedAt: DELETED };
/** The preview reports the block, and the commit, though acknowledged, is refused without a name. */
async function assertBlocked(w, to, message) {
  const { value, error } = await w.preview(to);
  assert.ok(value, told(error));
  assert.equal(value.blockedRestrictedHistory, true, message);
  assert.ok(!Object.hasOwn(value, "opensDrafts"), message);
  const refused = await w.commit(value, to);
  assert.equal(refused.error?.code, "conflict", told(refused.error));
  assert.equal(refused.error.rule, undefined);
  assert.deepEqual(w.moved, [], message);
}

test("another person's draft in a subfolder in the Trash is not opened to new draft readers, at any depth", async () => {
  const nested = {
    Old: TRASHED,
    Older: { parent: "Old", deletedAt: DELETED },
    // Below a folder in the Trash everything counts as being there, whatever its own mark says.
    Unmarked: { parent: "Older" },
    Low: { parent: "Inner", deletedAt: DELETED },
  };
  for (const at of Object.keys(nested))
    for (const deletedAt of [null, DELETED]) {
      const make = (by) =>
        world(
          { Plan: {}, Draft: { folder: at, by, deletedAt } },
          { folders: nested },
        );
      await assertBlocked(make("bob"), "Wide", `${at} ${deletedAt}`);
      // Nobody new reads it in the same circle, and the mover's own is theirs to open.
      const same = await assertMoves(make("bob"), "Same");
      assert.equal(same.blockedRestrictedHistory, false);
      const own = await assertMoves(make("dana"), "Wide");
      assert.equal(own.broadensAccess, true);
      assert.equal(own.blockedRestrictedHistory, false);
    }
});

test("a published version in a subfolder in the Trash does not stop the move", async () => {
  const w = world(
      { Draft: { folder: "Old", by: "bob" } },
      { folders: { Old: TRASHED } },
    ),
    facts = await w.facts("Wide"),
    blocked = () => w.decide(facts, "Wide").exposure.blockedRestrictedHistory;
  assert.equal(blocked(), true);
  facts.publications[uid("publication")] = {
    id: uid("publication"),
    documentId: uid("Draft"),
    revisionDocumentId: uid("Draft"),
    revisionId: uid("Draft revision"),
  };
  assert.equal(blocked(), false);
});

test("a restricted subfolder in the Trash keeps its own readers when its folder moves", async () => {
  const closed = {
    Old: {
      ...TRASHED,
      restricted: true,
      grants: { bob: "contributor", erin: "reader" },
    },
  };
  const files = { Plan: {}, Draft: { folder: "Old", by: "bob" } };
  const answer = await assertMoves(world(files, { folders: closed }), "Wide");
  assert.equal(answer.blockedRestrictedHistory, false);
  // In a Personal area its readers read drafts, so there Erin would be a new one.
  await assertBlocked(
    world(files, { folders: { ...closed, Home: { personal: true } } }),
    "Home",
  );
});

test("someone else's private file in a subfolder in the Trash neither stops the move nor shows in it", async () => {
  const folders = { Old: TRASHED };
  for (const deletedAt of [null, DELETED]) {
    const without = world({ Plan: {} }, { folders });
    const Secret = {
      folder: "Old",
      by: "bob",
      visibility: "private",
      deletedAt,
    };
    const withIt = world({ Plan: {}, Secret }, { folders });
    assert.deepEqual(await withIt.facts(), await without.facts());
    const answer = await assertMoves(withIt, "Wide");
    assert.equal(answer.blockedRestrictedHistory, false);
  }
});

test("a subfolder trashed, restored or changed after the preview makes the preview stale", async () => {
  for (const [before, change] of [
    [null, (f) => (f.deletedAt = DELETED)],
    [DELETED, (f) => (f.deletedAt = null)],
    [DELETED, (f) => (f.accessMode = "restricted")],
  ]) {
    const w = world(
      { Plan: {}, Draft: { folder: "Old" } },
      { folders: { Old: { ...TRASHED, deletedAt: before } } },
    );
    const { value, error } = await w.preview();
    assert.ok(value, told(error));
    change(w.rows.folders[uid("Old")]);
    const refused = await w.commit(value);
    assert.equal(refused.error?.code, "stale-base", told(refused.error));
    assert.deepEqual(w.moved, []);
  }
});

test("what lies in a subfolder in the Trash counts against the limits of the living tree", async () => {
  const at = (maxClosureNodes) => ({
    folders: { Old: TRASHED },
    limits: { ...LIMITS, maxClosureNodes },
  });
  // Three folders: Box, Inner and Old.
  await assertMoves(world({ Plan: {} }, at(3)));
  await assertRefused(world({ Plan: {} }, at(2)), "read-budget-exceeded");
  const old = { folder: "Old" };
  await assertMoves(world({ Plan: {}, A: old, B: old }, at(3)));
  await assertRefused(
    world({ Plan: {}, A: old, B: old, C: old }, at(3)),
    "read-budget-exceeded",
  );
});

test("a subfolder in the Trash too deep for the new place stops the move only for another person's draft", async () => {
  // Box, Inner and Old below Team are four deep; below Shelf they are five.
  const how = {
    limits: { ...LIMITS, maxFolderDepth: 4 },
    folders: {
      Shelf: { parent: "Same" },
      Old: { parent: "Inner", deletedAt: DELETED },
    },
  };
  await assertMoves(world({ Plan: {} }, how), "Shelf");
  // Who would read it there cannot be told, so the mover is asked about their own.
  await assertAsks(world({ Draft: { folder: "Old" } }, how), "Shelf");
  await assertBlocked(
    world({ Draft: { folder: "Old", by: "bob" } }, how),
    "Shelf",
  );
  // The same for one that lies too deep already, whatever the new place.
  const deep = {
    ...how,
    folders: { ...how.folders, Older: { parent: "Old", deletedAt: DELETED } },
  };
  await assertMoves(world({ Plan: {} }, deep));
  await assertAsks(world({ Draft: { folder: "Older" } }, deep));
  await assertBlocked(
    world({ Draft: { folder: "Older", by: "bob" } }, deep),
    "Same",
  );
});

test("who cannot see the folder is told only that, also when a draft in it lies too deep", async () => {
  const how = {
    limits: { ...LIMITS, maxFolderDepth: 4 },
    folders: {
      Old: { parent: "Inner", deletedAt: DELETED },
      Older: { parent: "Old", deletedAt: DELETED },
      // Erin may put a folder here, and has no access to Team.
      Hers: { grants: { erin: "folder-owner" } },
    },
  };
  const draft = { Draft: { folder: "Older", by: "bob" } };
  // The same move by Dana, who owns the folder, does reach the draft.
  await assertBlocked(world(draft, how), "Hers");
  for (const files of [draft, {}])
    await assertRefused(
      world(files, { ...how, mover: "erin" }),
      "not-found",
      "Hers",
    );
});

test("the decision denies without the complete lists of the subfolders in the Trash", async () => {
  const w = world(
      { Plan: {}, Gone: { folder: "Old" } },
      { folders: { Old: TRASHED, Older: { parent: "Old" } } },
    ),
    facts = await w.facts(),
    [box, old, older] = ["Box", "Old", "Older"].map(uid);
  const lists = facts.subtrees[box];
  assert.deepEqual(new Set(lists.folderIds), new Set([box, uid("Inner")]));
  assert.deepEqual(lists.documentIds, [uid("Plan")]);
  assert.deepEqual(lists.trashedIds, []);
  assert.deepEqual(lists.trashedFolderIds, [old, older]);
  assert.deepEqual(lists.trashedFolderDocumentIds, [uid("Gone")]);
  assert.equal(w.decide(facts).allowed, true);
  for (const change of [
    (_f, tree) => delete tree.trashedFolderIds,
    (_f, tree) => delete tree.trashedFolderDocumentIds,
    (_f, tree) => tree.trashedFolderIds.shift(),
    (_f, tree) => tree.trashedFolderIds.push(old),
    (_f, tree) => tree.trashedFolderIds.push(uid("Team")),
    (f) => (f.folders[old].deletedAt = null),
    (f) => delete f.folders[old],
    (f) => (f.documents[uid("Gone")].visibility = "private"),
    (f) => (f.documents[uid("Gone")].folderId = uid("Team")),
    (f) => delete f.history[uid("Gone")],
  ]) {
    const copy = structuredClone(facts);
    change(copy, copy.subtrees[box]);
    assert.equal(w.decide(copy).allowed, false, String(change));
  }
});

test("a reader of a Personal area counts as a reader of drafts, before and after a move", async () => {
  const read = { bob: "contributor", erin: "reader" };
  const folders = {
    // Erin reads the published versions here, and every shared draft in Home.
    Team: { grants: read },
    Library: { grants: read },
    Home: { personal: true, grants: read },
    Desk: { parent: "Home" },
  };
  const personal = { ...folders, Team: { personal: true, grants: read } };
  for (const file of [{ by: "bob" }, { by: "bob", ...gone }]) {
    const make = (where) => world({ Draft: file }, { folders: where });
    await assertBlocked(make(folders), "Home");
    await assertBlocked(make(folders), "Desk");
    for (const [where, to] of [
      [folders, "Library"], // a team reader stays one
      [personal, "Desk"], // she read the drafts already
      [personal, "Library"], // and reads fewer now
    ]) {
      const answer = await assertMoves(make(where), to);
      assert.equal(answer.blockedRestrictedHistory, false, to);
    }
  }
  // A move of the file alone.
  for (const [by, blocked] of [
    ["bob", true],
    ["dana", false],
  ]) {
    const { value, error } = await world(
      { Draft: { by } },
      { folders },
    ).preview("Home", { kind: "document", id: uid("Draft") });
    assert.ok(value, told(error));
    assert.equal(value.blockedRestrictedHistory, blocked, by);
  }
});

/** The preview asks; the move is made only with the acknowledgement. */
async function assertAsks(w, to = "Same") {
  const { value, error } = await w.preview(to);
  assert.ok(value, told(error));
  assert.equal(value.opensDrafts, true);
  assert.equal(value.broadensAccess, true);
  assert.equal(value.blockedRestrictedHistory, false);
  const refused = await w.commit(value, to, false);
  assert.equal(refused.error?.code, "conflict", told(refused.error));
  assert.equal(refused.error.rule, undefined);
  assert.deepEqual(w.moved, []);
  const done = await w.commit(value, to);
  assert.deepEqual(w.moved, [[uid("Box"), uid(to)]], told(done.error));
}

test("the mover is asked before a reader of published versions reads the mover's own drafts", async () => {
  // Nobody gains a role: Erin reads in Team, and in Home as well, but there the drafts too.
  const read = { bob: "contributor", erin: "reader" };
  const folders = {
    Team: { grants: read },
    Library: { grants: read },
    Home: { personal: true, grants: read },
    Old: TRASHED,
  };
  const quiet = async (files, to, how = folders) => {
    const answer = await assertMoves(world(files, { folders: how }), to);
    assert.ok(!Object.hasOwn(answer, "opensDrafts"), to);
    return answer.broadensAccess;
  };
  for (const file of [
    {},
    gone,
    { folder: "Inner" },
    { folder: "Old" },
    { folder: "Old", ...gone },
  ]) {
    await assertAsks(world({ Draft: file }, { folders }), "Home");
    assert.equal(await quiet({ Draft: file }, "Library"), false);
  }
  // The file alone.
  const { value, error } = await world({ Draft: {} }, { folders }).preview(
    "Home",
    { kind: "document", id: uid("Draft") },
  );
  assert.ok(value, told(error));
  assert.equal(value.opensDrafts, true);
  assert.equal(value.broadensAccess, true);
  // No draft that anybody else could read moves along.
  assert.equal(await quiet({}, "Home"), false);
  assert.equal(await quiet({ Copy: { visibility: "private" } }, "Home"), false);
  // Who contributes before and after reads nothing new, nor does a move within the area.
  const both = { bob: "contributor" };
  const circle = {
    Team: { grants: both },
    Home: { personal: true, grants: both },
  };
  assert.equal(await quiet({ Draft: {} }, "Home", circle), false);
  const area = {
    Team: { personal: true, grants: read },
    Desk: { parent: "Team" },
  };
  assert.equal(await quiet({ Draft: {} }, "Desk", area), false);
  // With another person's draft beside it the move is blocked, and nothing is asked.
  await assertBlocked(
    world({ Draft: {}, Theirs: { by: "bob" } }, { folders }),
    "Home",
  );
});

test("a gained role is told apart from opened drafts", async () => {
  // Erin contributes in Wide; in Hall she only reads what is published.
  await assertAsks(world({ Draft: {} }), "Wide");
  const folders = { Hall: { grants: { bob: "contributor", erin: "reader" } } };
  const answer = await assertMoves(world({ Draft: {} }, { folders }), "Hall");
  assert.equal(answer.broadensAccess, true);
  assert.ok(!Object.hasOwn(answer, "opensDrafts"));
});

test("a preview from before the place became one whose readers read drafts is stale", async () => {
  // The area's owner is no part of the folders the move reads, only of what the decision found.
  const read = { bob: "contributor", erin: "reader" };
  const w = world(
    { Draft: {} },
    {
      folders: {
        Team: { grants: read },
        Hall: {},
        Closed: { parent: "Hall", restricted: true, grants: read },
      },
    },
  );
  const { value, error } = await w.preview("Closed");
  assert.ok(value, told(error));
  assert.ok(!Object.hasOwn(value, "opensDrafts"));
  w.rows.folders[uid("Hall")].personalOwnerId = uid("dana");
  const refused = await w.commit(value, "Closed");
  assert.equal(refused.error?.code, "stale-base", told(refused.error));
  assert.deepEqual(w.moved, []);
});

test("a move that needs to know the area of a restricted folder is denied without that fact", async () => {
  const w = world(
    { Draft: { by: "bob" } },
    {
      folders: {
        Home: { personal: true },
        // The access boundary of Shelf, in Dana's Personal area.
        Closed: {
          parent: "Home",
          restricted: true,
          grants: { bob: "contributor", erin: "reader" },
        },
        Shelf: { parent: "Closed" },
      },
    },
  );
  const facts = await w.facts("Shelf");
  assert.equal(
    w.decide(facts, "Shelf").exposure.blockedRestrictedHistory,
    true,
  );
  delete facts.personalAreas[uid("Closed")];
  assert.equal(w.decide(facts, "Shelf").allowed, false);
});
