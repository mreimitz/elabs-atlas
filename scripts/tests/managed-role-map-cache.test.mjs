// DG-337: shared reads in write transactions, fused size reads, and the
// (tenant, epoch) tree and role map cache.
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  markPolicyWrite,
  readModelRepositories,
} from "../../server/managed/repositories/read-models.mjs";
import {
  createRoleMapCache,
  computeRoleMap,
  treeSnapshot,
  TREE_TOO_LARGE,
} from "../../server/managed/role-map-cache.mjs";
import { FACTS_LIMITS } from "../../server/managed/facts.mjs";

const tenantId = randomUUID(),
  ownerId = randomUUID(),
  ownerObject = randomUUID(),
  actorId = randomUUID(),
  actorObject = randomUUID(),
  rootId = randomUUID(),
  childId = randomUUID();

// A store of rows a fake transaction answers the read models' statements
// from; `statements` records every statement sent.
function database() {
  return {
    epoch: "1",
    folders: new Map([
      [
        rootId,
        {
          id: rootId,
          parent_id: null,
          access_mode: "restricted",
          personal_owner_id: null,
          slot: null,
          deleted_at: null,
          tenant_id: tenantId,
          name: "Team",
        },
      ],
      [
        childId,
        {
          id: childId,
          parent_id: rootId,
          access_mode: "inherited",
          personal_owner_id: null,
          slot: null,
          deleted_at: null,
          tenant_id: tenantId,
          name: "Child",
        },
      ],
    ]),
    owners: [{ folder_id: rootId, subject_id: ownerId }],
    childOwners: [{ folder_id: childId, subject_id: ownerId }],
    grants: [
      grant(rootId, "folder-owner", ownerObject),
      grant(rootId, "reader", actorObject),
      grant(childId, "folder-owner", ownerObject),
    ],
    subjects: new Map([
      [
        ownerId,
        {
          id: ownerId,
          tenant_id: tenantId,
          object_id: ownerObject,
          display_name: "Owner",
        },
      ],
      [
        actorId,
        {
          id: actorId,
          tenant_id: tenantId,
          object_id: actorObject,
          display_name: "Actor",
        },
      ],
    ]),
    bytes: "100",
  };
}
function grant(folderId, role, objectId) {
  return {
    id: randomUUID(),
    folder_id: folderId,
    tenant_id: tenantId,
    principal_type: "user",
    object_id: objectId,
    role,
  };
}
function fakeTx(db, { readOnly = false } = {}) {
  const statements = [];
  const owners = () => [...db.owners, ...db.childOwners];
  const tx = {
    policyEpoch: db.epoch,
    statements,
    canWrite() {
      return !readOnly;
    },
    write() {
      if (readOnly)
        throw Object.assign(new Error(), { code: "read-only-transaction" });
    },
    async query(sql, values = []) {
      statements.push(sql);
      if (/^\s*DELETE FROM folder_grants/.test(sql)) {
        const before = db.grants.length;
        db.grants = db.grants.filter((g) => g.id !== values[0]);
        return {
          command: "DELETE",
          rowCount: before - db.grants.length,
          rows: [],
        };
      }
      if (sql.includes("FROM subjects s CROSS JOIN LATERAL")) {
        const s = db.subjects.get(values[0]);
        if (!s) return { rows: [] };
        return {
          rows: [
            BigInt(db.bytes) <= BigInt(values[1])
              ? { batch_bytes: db.bytes, batch_found: true, ...s }
              : { batch_bytes: db.bytes, id: null },
          ],
        };
      }
      if (sql.includes("FROM folders f CROSS JOIN LATERAL")) {
        const f = db.folders.get(values[0]);
        return {
          rows: f ? [{ batch_bytes: db.bytes, batch_found: true, ...f }] : [],
        };
      }
      if (sql.includes("batch_member_id")) {
        const id = values[0];
        return {
          rows: [
            ...owners()
              .filter((o) => o.folder_id === id)
              .map((o) => ({
                batch_member_id: o.subject_id,
                batch_member: "owner",
                batch_bytes: null,
                id: null,
              })),
            ...db.grants
              .filter((g) => g.folder_id === id)
              .map((g) => ({
                batch_member_id: g.id,
                batch_member: "grant",
                batch_bytes: "60",
                batch_found: true,
                ...g,
              })),
          ],
        };
      }
      // A proposal and its display metadata, as the fused reads return
      // them: the sidecar row has no `id` column (its key is proposal_id).
      if (sql.includes("FROM proposals p CROSS JOIN LATERAL")) {
        const q = db.proposals?.get(values[0]);
        return {
          rows: q ? [{ batch_bytes: "80", batch_found: true, ...q }] : [],
        };
      }
      if (sql.includes("FROM proposal_display_metadata m CROSS JOIN LATERAL")) {
        const m = db.proposalMetadata?.get(values[0]);
        return {
          rows: m ? [{ batch_bytes: "40", batch_found: true, ...m }] : [],
        };
      }
      if (sql.startsWith("SELECT owner_id,folder_id,kind FROM documents"))
        return {
          rows: [{ owner_id: ownerId, folder_id: childId, kind: "diagram" }],
        };
      // The tree's access shape, one statement (`ACCESS_TREE_SQL`): the
      // folders up to `$1`, and members only while there are at most `$3`.
      if (sql.startsWith("SELECT (SELECT coalesce(json_agg(t ORDER BY t.id)")) {
        const folders = [...db.folders.values()]
            .sort((a, b) => (a.id < b.id ? -1 : 1))
            .slice(0, values[0]),
          small = db.folders.size <= values[2];
        return {
          rows: [
            {
              folders,
              owners: small
                ? owners().map((o) => ({
                    ...o,
                    tenant_id: tenantId,
                    object_id: db.subjects.get(o.subject_id).object_id,
                  }))
                : [],
              grants: small ? db.grants.map((g) => ({ ...g })) : [],
            },
          ],
        };
      }
      throw new Error(`unexpected statement: ${sql}`);
    },
  };
  Object.assign(tx, readModelRepositories(tx));
  return tx;
}
const reads = (tx) => tx.readModels.withMetadataBudget({ maxBytes: "1000000" });
const readFolder = (tx) =>
  reads(tx).folders.getWithOwnersAndGrants({
    tenantId,
    id: rootId,
    maxMembers: 100,
  });

test("a write transaction shares its reads until it writes; a grant it removes is gone for the next check", async () => {
  const db = database(),
    tx = fakeTx(db);
  const first = await readFolder(tx);
  assert.equal(first.grants.length, 2);
  const sent = tx.statements.length;
  // A second check (another instance, as a second decision takes) reads
  // nothing again.
  assert.deepEqual(await readFolder(tx), first);
  assert.equal(tx.statements.length, sent);
  const reader = first.grants.find((g) => g.role === "reader");
  await tx.query("DELETE FROM folder_grants WHERE id=$1", [reader.id]);
  const after = await readFolder(tx);
  assert.equal(after.grants.length, 1);
  assert.ok(!after.grants.some((g) => g.id === reader.id));
  assert.ok(tx.statements.length > sent + 1, "re-read after the write");
});

// DG-342: a fake transaction that also takes the content writes of a save
// (the document row, the outbox) and a folder lock, answered with no rows. Installed before
// the first read, so the read models observe these writes as every other.
function withContentWrites(tx) {
  const query = tx.query;
  tx.query = async function (sql, values) {
    if (
      /^(UPDATE documents |INSERT INTO event_outbox |SELECT id FROM folders WHERE id=\$1 FOR UPDATE$)/.test(
        sql,
      )
    ) {
      tx.statements.push(sql);
      return { command: "UPDATE", rowCount: 1, rows: [] };
    }
    return query.call(this, sql, values);
  };
  return tx;
}
// DG-342: an approved proposal of `documentId` (its record reads the
// document's place, which a content write changes).
function approvedProposal(db) {
  const proposalId = randomUUID(),
    documentId = randomUUID(),
    revisionId = randomUUID();
  db.proposals = new Map([
    [
      proposalId,
      {
        id: proposalId,
        target_document_id: documentId,
        target_folder_id: null,
        submitted_document_id: documentId,
        submitted_revision_id: revisionId,
        expected_publication_id: null,
        author_id: ownerId,
        status: "approved",
        version: "2",
        created_at: new Date(0),
        creation_xid: "1",
        decision_actor_id: null,
        decision_at: null,
        decision_comment: null,
        created_document_id: null,
        created_revision_id: null,
        approved_revision_id: revisionId,
      },
    ],
  ]);
  db.proposalMetadata = new Map([
    [
      proposalId,
      {
        proposal_id: proposalId,
        tenant_id: tenantId,
        status: "recorded",
        submitted_title: "Title",
        submitted_kind: "diagram",
        submission_summary: "Summary",
      },
    ],
  ]);
  return { proposalId, documentId };
}

test("DG-342: a content write keeps the folder and people reads of the transaction and drops the rest", async () => {
  const db = database(),
    { proposalId, documentId } = approvedProposal(db),
    tx = withContentWrites(fakeTx(db));
  const record = () =>
    reads(tx).proposals.getProjectionRecord({ tenantId, id: proposalId });
  const first = await readFolder(tx);
  await record();
  const sent = tx.statements.length;
  assert.deepEqual(await readFolder(tx), first);
  await record();
  assert.equal(tx.statements.length, sent, "both answered from the memo");
  await tx.query("UPDATE documents SET version=version+1 WHERE id=$1", [
    documentId,
  ]);
  await tx.query("INSERT INTO event_outbox (id) VALUES ($1)", [randomUUID()]);
  const written = tx.statements.length;
  assert.deepEqual(await readFolder(tx), first);
  assert.equal(
    tx.statements.length,
    written,
    "the folder, its owners and grants stay shared",
  );
  await record();
  assert.ok(
    tx.statements.slice(written).some((sql) => /FROM documents/.test(sql)),
    "the proposal record, which reads the document, is read again",
  );
});

test("DG-342: after a content write, a grant or folder write of the transaction is seen by the next check", async () => {
  const db = database(),
    tx = withContentWrites(fakeTx(db));
  const first = await readFolder(tx);
  await tx.query("UPDATE documents SET version=version+1 WHERE id=$1", [
    randomUUID(),
  ]);
  const kept = tx.statements.length;
  assert.deepEqual(await readFolder(tx), first);
  assert.equal(tx.statements.length, kept, "kept across the content write");
  const reader = first.grants.find((g) => g.role === "reader");
  await tx.query("DELETE FROM folder_grants WHERE id=$1", [reader.id]);
  const after = await readFolder(tx);
  assert.ok(
    tx.statements.length > kept + 1,
    "read again after the grant write",
  );
  assert.ok(!after.grants.some((g) => g.id === reader.id));
  // A lock on a folder row (a folder write's first step) drops it too.
  const locked = tx.statements.length;
  await tx.query("SELECT id FROM folders WHERE id=$1 FOR UPDATE", [rootId]);
  const relocked = tx.statements.length;
  await readFolder(tx);
  assert.ok(relocked > locked);
  assert.ok(
    tx.statements.length > relocked,
    "read again after the folder lock",
  );
});

// DG-342 (owner decision 2026-11-12, "any policy write still drops
// everything"): a transaction that announced a policy write (`tx.policyWrite`,
// a document move, trash, restore or shared-owner change) keeps nothing
// across its writes, even one naming only content tables. Marked before or
// after its first read.
for (const markFirst of [false, true])
  test(`DG-342: a policy-write transaction drops the folder and people reads on a content-only write (marked ${markFirst ? "before" : "after"} the first read)`, async () => {
    const db = database(),
      tx = withContentWrites(fakeTx(db));
    if (markFirst) markPolicyWrite(tx);
    const first = await readFolder(tx);
    const sent = tx.statements.length;
    assert.deepEqual(await readFolder(tx), first);
    assert.equal(tx.statements.length, sent, "shared before any write");
    if (!markFirst) markPolicyWrite(tx);
    await tx.query("UPDATE documents SET folder_id=$2 WHERE id=$1", [
      randomUUID(),
      childId,
    ]);
    const written = tx.statements.length;
    assert.deepEqual(await readFolder(tx), first);
    assert.ok(
      tx.statements.length > written,
      "the folder, its owners and grants are read again",
    );
  });

test("a fused size read refuses a row past its limit before any column is decoded", async () => {
  const db = database();
  db.bytes = "2000001";
  const tx = fakeTx(db);
  await assert.rejects(
    reads(tx).subjects.get({ tenantId, id: ownerId }),
    (e) => e.code === "read-budget-exceeded",
  );
  // One statement: no separate size statement.
  assert.equal(tx.statements.length, 1);
  assert.ok(!/AS bytes FROM subjects/.test(tx.statements[0]));
  const small = database();
  small.bytes = "100";
  const limited = fakeTx(small).readModels.withMetadataBudget({
    maxBytes: "99",
  });
  await assert.rejects(
    limited.subjects.get({ tenantId, id: ownerId }),
    (e) => e.code === "read-budget-exceeded",
  );
});

test("a proposal's display metadata, a row without an id column, is read by its fused read", async () => {
  const db = database(),
    proposalId = randomUUID(),
    documentId = randomUUID(),
    revisionId = randomUUID();
  db.proposals = new Map([
    [
      proposalId,
      {
        id: proposalId,
        target_document_id: documentId,
        target_folder_id: null,
        submitted_document_id: documentId,
        submitted_revision_id: revisionId,
        expected_publication_id: null,
        author_id: ownerId,
        status: "approved",
        version: "2",
        created_at: new Date(0),
        creation_xid: "1",
        decision_actor_id: null,
        decision_at: null,
        decision_comment: null,
        created_document_id: null,
        created_revision_id: null,
        approved_revision_id: revisionId,
      },
    ],
  ]);
  db.proposalMetadata = new Map([
    [
      proposalId,
      {
        proposal_id: proposalId,
        tenant_id: tenantId,
        status: "recorded",
        submitted_title: "Title",
        submitted_kind: "diagram",
        submission_summary: "Summary",
      },
    ],
  ]);
  const p = await reads(fakeTx(db)).proposals.getProjectionRecord({
    tenantId,
    id: proposalId,
  });
  assert.equal(p.id, proposalId);
  assert.deepEqual(p.displayMetadata, {
    status: "recorded",
    title: "Title",
    kind: "diagram",
    summary: "Summary",
  });
});

const now = Date.now();
const actor = Object.freeze({
  id: actorId,
  tenantId,
  objectId: actorObject,
  eligible: true,
  complete: true,
  revoked: false,
  suspended: false,
  groupIds: [],
  identityVersion: "1",
  sessionVersion: "1",
  verifiedAt: now - 1000,
  expiresAt: now + 3600000,
});
const base = (policyVersion) => ({
  tenantId,
  policyVersion,
  limits: { ...FACTS_LIMITS },
  actor,
  actorSubject: { ...actor },
  now,
  administrator: null,
});

test("the role map decides each folder with the policy, from the tree alone", () => {
  const db = database();
  const snapshot = treeSnapshot(tenantId, {
    folders: [...db.folders.values()],
    owners: [...db.owners, ...db.childOwners].map((o) => ({
      ...o,
      tenant_id: tenantId,
      object_id: ownerObject,
    })),
    grants: db.grants,
  });
  const roles = computeRoleMap(snapshot, base("1"));
  assert.equal(roles.get(rootId).allowed, true);
  assert.equal(roles.get(rootId).role, "reader");
  assert.equal(roles.get(childId).role, "reader");
  assert.equal(roles.get(childId).boundaryId, rootId);
  // A folder its own read would refuse (no owner) is left to that read.
  const orphan = treeSnapshot(tenantId, {
    folders: [...db.folders.values()],
    owners: [],
    grants: db.grants,
  });
  assert.equal(computeRoleMap(orphan, base("1")).size, 0);
});

test("the cache keys trees by tenant and epoch, bounds them, drops older epochs, and drops a tenant's entries when a lower epoch shows a restored database", () => {
  const cache = createRoleMapCache({ maxTrees: 2, maxRoleMaps: 2 });
  const a = randomUUID(),
    b = randomUUID(),
    c = randomUUID(),
    tree = (n) => ({ tenantId: n, nodes: new Map() });
  assert.equal(cache.storeTree(a, "1", tree(a)), true);
  assert.equal(cache.tree(a, "1").tenantId, a);
  assert.equal(cache.tree(a, "2"), undefined);
  assert.equal(cache.tree(b, "1"), undefined);
  // A newer epoch drops the older one.
  assert.equal(cache.storeTree(a, "2", tree(a)), true);
  assert.equal(cache.tree(a, "1"), undefined);
  // Least recently used goes first past the bound.
  cache.storeTree(b, "1", tree(b));
  cache.tree(a, "2");
  cache.storeTree(c, "1", tree(c));
  assert.equal(cache.size().trees, 2);
  assert.equal(cache.tree(b, "1"), undefined);
  assert.ok(cache.tree(a, "2"));
  assert.ok(cache.tree(c, "1"));
  // A lower epoch than one seen is a restored database: it is stored and
  // drops the tenant's newer entries.
  assert.equal(cache.storeTree(a, "1", tree(a)), true);
  assert.equal(cache.tree(a, "2"), undefined);
  assert.ok(cache.tree(a, "1"));
  assert.ok(cache.tree(c, "1"));
  assert.throws(() => createRoleMapCache({ maxTrees: 0 }));
});

test("a lower epoch than one seen (a restored database) drops every entry of the tenant; nothing older is answered when the epoch climbs back", async () => {
  const cache = createRoleMapCache();
  const a = randomUUID(),
    b = randomUUID(),
    tree = (n) => ({ tenantId: n, nodes: new Map() });
  const db = database();
  const snapshot = treeSnapshot(tenantId, {
    folders: [...db.folders.values()],
    owners: [...db.owners, ...db.childOwners].map((o) => ({
      ...o,
      tenant_id: tenantId,
      object_id: ownerObject,
    })),
    grants: db.grants,
  });
  assert.equal(cache.storeTree(a, "5", tree(a)), true);
  assert.equal(cache.storeTree(b, "5", tree(b)), true);
  assert.equal(cache.storeTree(tenantId, "5", snapshot), true);
  cache.roleMap(snapshot, "5", base("5"));
  assert.equal(cache.size().roleMaps, 1);
  // A restored database: tenant a reads epoch 3. Every entry of a goes;
  // other tenants keep theirs.
  assert.equal(cache.storeTree(a, "3", tree(a)), true);
  assert.equal(cache.tree(a, "5"), undefined);
  assert.ok(cache.tree(a, "3"));
  assert.ok(cache.tree(b, "5"));
  // The restored database climbs back to 5: the tree cached before the
  // restore is never answered for it.
  assert.equal(cache.storeTree(a, "4", tree(a)), true);
  assert.equal(cache.tree(a, "5"), undefined);
  assert.equal(cache.tree(a, "3"), undefined);
  // Role maps of the tenant go too.
  cache.tree(tenantId, "3");
  assert.equal(cache.storeTree(tenantId, "3", snapshot), true);
  assert.equal(cache.size().roleMaps, 0);
  assert.equal(cache.tree(tenantId, "5"), undefined);
  // A load of the abandoned history still in flight when the restore is
  // seen answers its own request only and stores nothing.
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const old = tree(b);
  const inFlight = cache.loadTree(b, "6", async () => {
    await gate;
    return old;
  });
  assert.equal(cache.storeTree(b, "2", tree(b)), true);
  assert.equal(cache.loading(), 0);
  release();
  assert.equal(await inFlight, old);
  assert.equal(cache.tree(b, "6"), undefined);
  assert.ok(cache.tree(b, "2"));
});

test("role maps are cached by epoch and evidence, bounded, and never reused outside the session window", () => {
  const db = database();
  const snapshot = treeSnapshot(tenantId, {
    folders: [...db.folders.values()],
    owners: [...db.owners, ...db.childOwners].map((o) => ({
      ...o,
      tenant_id: tenantId,
      object_id: ownerObject,
    })),
    grants: db.grants,
  });
  const cache = createRoleMapCache({ maxRoleMaps: 1 });
  cache.storeTree(tenantId, "1", snapshot);
  const first = cache.roleMap(snapshot, "1", base("1"));
  assert.equal(cache.size().roleMaps, 1);
  first.clear();
  // A copy each time: a caller cannot change the cached map.
  assert.equal(
    cache.roleMap(snapshot, "1", base("1")).get(rootId).role,
    "reader",
  );
  // Another identity version is another entry (the bound keeps one).
  cache.roleMap(snapshot, "1", {
    ...base("1"),
    actor: { ...actor, identityVersion: "2" },
    actorSubject: { ...actor, identityVersion: "2" },
  });
  assert.equal(cache.size().roleMaps, 1);
  // Expired evidence is decided afresh (and refused), never cached.
  const late = cache.roleMap(snapshot, "1", {
    ...base("1"),
    now: actor.expiresAt,
  });
  assert.equal(late.get(rootId).allowed, false);
});

test("a revoked grant is honoured by the next transaction: its epoch reads the tree again", async () => {
  const db = database(),
    cache = createRoleMapCache();
  const load = async () => {
    const tx = fakeTx(db, { readOnly: true });
    const snapshot = await reads(tx).folders.accessTree({
      tenantId,
      maxFolders: 5000,
      cache,
    });
    return {
      tx,
      roles: cache.roleMap(snapshot, tx.policyEpoch, base(tx.policyEpoch)),
    };
  };
  const one = await load();
  assert.equal(one.roles.get(rootId).role, "reader");
  assert.equal(one.tx.statements.length, 1, "one statement reads the tree");
  const two = await load();
  assert.equal(two.tx.statements.length, 0, "same epoch: no statement");
  // The revocation commits under the policy lock, which advances the epoch.
  db.grants = db.grants.filter(
    (g) => !(g.role === "reader" && g.object_id === actorObject),
  );
  db.epoch = "2";
  const three = await load();
  assert.equal(three.tx.statements.length, 1);
  assert.equal(three.roles.get(rootId).allowed, false);
  assert.equal(cache.tree(tenantId, "1"), undefined);
});

test("a tenant past the tree's folders, or a transaction that has written, walks as before", async () => {
  const db = database(),
    cache = createRoleMapCache();
  const tx = fakeTx(db, { readOnly: true });
  assert.equal(
    await reads(tx).folders.accessTree({ tenantId, maxFolders: 1, cache }),
    null,
  );
  const writer = fakeTx(db);
  await readFolder(writer);
  await writer.query("DELETE FROM folder_grants WHERE id=$1", [randomUUID()]);
  writer.statements.length = 0;
  assert.equal(
    await reads(writer).folders.accessTree({
      tenantId,
      maxFolders: 5000,
      cache,
    }),
    null,
  );
  assert.equal(writer.statements.length, 0);
});

test("a write transaction never caches or answers from the epoch's tree, even after a write the read models did not see", async () => {
  const db = database(),
    cache = createRoleMapCache();
  const writer = fakeTx(db);
  // Its first statement writes, before any read model wrapped its queries:
  // the tree it would read is not its epoch's committed tree.
  const reader = db.grants.find((g) => g.role === "reader");
  await writer.query("DELETE FROM folder_grants WHERE id=$1", [reader.id]);
  writer.statements.length = 0;
  assert.equal(
    await reads(writer).folders.accessTree({
      tenantId,
      maxFolders: 5000,
      cache,
    }),
    null,
  );
  assert.equal(writer.statements.length, 0);
  assert.equal(cache.tree(tenantId, db.epoch), undefined);
  assert.deepEqual(cache.size(), { trees: 0, roleMaps: 0 });
});

test("a transaction's tree prefetch reads once, and again after the transaction writes", async () => {
  const db = database(),
    tx = fakeTx(db),
    query = tx.query;
  tx.query = async (sql, values) => {
    // DG-337: one statement; each folder row carries its owners and the
    // owner count, the first one the grants and the owners' people.
    if (sql.startsWith("SELECT f.id,f.parent_id,")) {
      tx.statements.push(sql);
      const owners = [...db.owners, ...db.childOwners],
        count = Math.min(owners.length, values[1]);
      return {
        rows: [...db.folders.values()].map((f, i) => ({
          ...f,
          // DG-601: the folder table's width, as on the current schema.
          batch_width: 13,
          batch_bytes: "100",
          batch_owner_count: count,
          batch_owners:
            count < values[1]
              ? owners
                  .filter((o) => o.folder_id === f.id)
                  .map((o) => o.subject_id)
              : null,
          batch_grants:
            i === 0
              ? db.grants.map((g) => ({ ...g, batch_bytes: "60" }))
              : null,
          batch_people:
            i === 0 && count < values[1]
              ? [...new Set(owners.map((o) => o.subject_id))].map((id) => ({
                  ...db.subjects.get(id),
                  batch_bytes: "100",
                  batch_name: 5,
                }))
              : null,
        })),
      };
    }
    return query.call(tx, sql, values);
  };
  const shared = () =>
    tx.readModels.withMetadataBudget({
      maxBytes: "1000000",
      repeatable: true,
      shared: true,
    });
  const ids = await shared().folders.prefetchTree({
    tenantId,
    maxFolders: 100,
  });
  assert.equal(ids.length, 2);
  const sent = tx.statements.length;
  // DG-337: folders with their owners, grants and people, in one statement.
  assert.equal(sent, 1);
  assert.deepEqual(
    await shared().folders.prefetchTree({ tenantId, maxFolders: 100 }),
    ids,
  );
  assert.equal(tx.statements.length, sent, "second prefetch sends nothing");
  // Answered from the prefetch: no folder statement.
  await readFolder(tx);
  assert.equal(tx.statements.length, sent);
  await tx.query("DELETE FROM folder_grants WHERE id=$1", [db.grants[1].id]);
  await shared().folders.prefetchTree({ tenantId, maxFolders: 100 });
  assert.equal(tx.statements.length, sent + 1 + 1);
  assert.equal((await readFolder(tx)).grants.length, 1);
});

test("DG-337: concurrent first requests of an epoch share one tree load; a failed load is not cached", async () => {
  const cache = createRoleMapCache();
  const a = randomUUID(),
    tree = { tenantId: a, nodes: new Map() };
  let loads = 0,
    release;
  const gate = new Promise((resolve) => (release = resolve));
  const load = async () => {
    loads++;
    await gate;
    return tree;
  };
  const both = Promise.all([
    cache.loadTree(a, "3", load),
    cache.loadTree(a, "3", load),
  ]);
  assert.equal(cache.loading(), 1);
  release();
  const [first, second] = await both;
  assert.equal(first, tree);
  assert.equal(second, tree);
  assert.equal(loads, 1, "one load for both requests");
  assert.equal(cache.loading(), 0);
  // Cached: no further load.
  assert.equal(await cache.loadTree(a, "3", load), tree);
  assert.equal(loads, 1);
  // A failed load rejects its waiters, leaves nothing behind, and the next
  // request loads again.
  const failing = async () => {
    loads++;
    throw new Error("connection lost");
  };
  await Promise.all([
    assert.rejects(cache.loadTree(a, "4", failing), /connection lost/),
    assert.rejects(cache.loadTree(a, "4", failing), /connection lost/),
  ]);
  assert.equal(loads, 2);
  assert.equal(cache.loading(), 0);
  assert.equal(cache.tree(a, "4"), undefined);
  assert.equal(await cache.loadTree(a, "4", load), tree);
  assert.equal(loads, 3);
  // Past the bounds: stored as too large, not loaded again.
  assert.equal(await cache.loadTree(a, "5", async () => null), TREE_TOO_LARGE);
  assert.equal(await cache.loadTree(a, "5", load), TREE_TOO_LARGE);
  assert.equal(loads, 3);
  // An older epoch than the newest seen (a restored database) is loaded,
  // never answered from the newer tree, and replaces it.
  const restored = { tenantId: a, nodes: new Map() };
  assert.equal(await cache.loadTree(a, "4", async () => restored), restored);
  assert.equal(cache.tree(a, "4"), restored);
  assert.equal(cache.tree(a, "5"), undefined);
});

test("DG-337: the snapshot answers children, slot roots and Personal roots in database order", () => {
  const ids = Array.from({ length: 5 }, () => randomUUID()).sort();
  const [root, c1, c2, c3, personal] = ids;
  const folder = (id, extra) => ({
    id,
    parent_id: null,
    access_mode: "restricted",
    personal_owner_id: null,
    slot: null,
    deleted_at: null,
    deleted_root_id: null,
    ...extra,
  });
  const owners = ids.map((folder_id) => ({
    folder_id,
    subject_id: ownerId,
    tenant_id: tenantId,
    object_id: ownerObject,
  }));
  const snapshot = treeSnapshot(tenantId, {
    folders: [
      folder(c3, {
        parent_id: root,
        deleted_at: "2026-11-01T00:00:00Z",
        deleted_root_id: c3,
      }),
      folder(c1, { parent_id: root, slot: "public-starters" }),
      folder(root, { slot: "public-root" }),
      folder(c2, { parent_id: root, access_mode: "inherited" }),
      folder(personal, { personal_owner_id: ownerId }),
    ],
    owners,
    grants: [],
  });
  assert.deepEqual(snapshot.children.get(root), [c1, c2, c3]);
  assert.deepEqual(snapshot.bySlot.get("public-root"), [root]);
  assert.deepEqual(snapshot.personalRoots.get(ownerId), [personal]);
  assert.equal(snapshot.nodes.get(c3).deletedRootId, c3);
  assert.equal(snapshot.nodes.get(c3).invalid, false);
  // A deleted folder read without its Trash entry is left to its own load.
  const partial = treeSnapshot(tenantId, {
    folders: [
      folder(root, { slot: "public-root" }),
      (({ deleted_root_id, ...f }) => f)(
        folder(c3, { parent_id: root, deleted_at: "2026-11-01T00:00:00Z" }),
      ),
    ],
    owners,
    grants: [],
  });
  assert.equal(partial.nodes.get(c3).invalid, true);
  assert.equal(partial.nodes.get(root).invalid, false);
});
