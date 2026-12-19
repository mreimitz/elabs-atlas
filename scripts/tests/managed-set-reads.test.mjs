// DG-337: set reads of the facts rows, lock-strength memo drops, and the
// generation guard of the shared stores (wave 2).
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  ASSET_COLUMNS,
  CONTENT_SQL,
  mayWrite,
  readModelRepositories,
} from "../../server/managed/repositories/read-models.mjs";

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

// The columns of a revision's own read (`REVISION_COLUMNS`), in order.
const REVISION_KEYS =
  "id,document_id,parent_revision_id,restored_from_revision_id,actor_id,created_at,source_bytes,content_hash,schema_version,renderer_version,summary,valid,diagnostics,review_target_id,review_base_publication_id,creation_xid,revision_kind".split(
    ",",
  );
const camel = (k) => k.replace(/_([a-z])/g, (_, c) => c.toUpperCase());

const shared = (tx) =>
  tx.readModels.withMetadataBudget({
    maxBytes: "1000000",
    repeatable: true,
    shared: true,
  });

// DG-337: the tree statement's folder rows (`readTree`): each with its
// owners and the tenant's owner count up to `bound`; the first one also
// carries the grants and, within the bound, the owners' people.
function treeRows(db, bound) {
  const owners = [...db.owners, ...db.childOwners],
    count = Math.min(owners.length, bound);
  return [...db.folders.values()].map((f, i) => ({
    ...f,
    // DG-601: the folder table's width, as on the current schema.
    batch_width: 13,
    batch_bytes: "100",
    batch_owner_count: count,
    batch_owners:
      count < bound
        ? owners.filter((o) => o.folder_id === f.id).map((o) => o.subject_id)
        : null,
    batch_grants:
      i === 0 ? db.grants.map((g) => ({ ...g, batch_bytes: "60" })) : null,
    batch_people:
      i === 0 && count < bound
        ? [...new Set(owners.map((o) => o.subject_id))].map((id) => ({
            ...db.subjects.get(id),
            batch_bytes: "100",
            batch_name: 5,
          }))
        : null,
  }));
}
// The tree prefetch's one statement (DG-337: folders, owners, grants and
// people), answered from `db`; each `during` hook (named after the part it
// follows: `folders`, `grants`, `subjects`) runs once, after the statement
// has read its rows and while it is still in flight.
function treeTx(db, during = {}) {
  const tx = fakeTx(db),
    query = tx.query;
  tx.query = async (sql, values) => {
    const answer = async (names, rows) => {
      tx.statements.push(sql);
      const result = { rows: rows() };
      for (const name of names)
        if (during[name]) {
          const run = during[name];
          delete during[name];
          await run();
        }
      return result;
    };
    if (sql.startsWith("SELECT f.id,f.parent_id,"))
      return answer(["folders", "grants", "subjects"], () =>
        treeRows(db, values[1]),
      );
    if (/^\s*SELECT .* FOR (NO KEY UPDATE|UPDATE|KEY SHARE|SHARE)$/.test(sql)) {
      tx.statements.push(sql);
      return { rows: [] };
    }
    return query.call(tx, sql, values);
  };
  return tx;
}

test("every lock strength and every write counts as a write; a plain select does not", () => {
  for (const sql of [
    "SELECT epoch FROM policy_state WHERE id=1 FOR SHARE",
    "SELECT id FROM documents WHERE id=$1 FOR KEY SHARE",
    "SELECT id FROM documents WHERE id=$1 FOR NO KEY UPDATE",
    "SELECT id FROM documents WHERE id=$1 FOR UPDATE",
    "select id from documents for share of documents",
    "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
    "SELECT pg_advisory_lock($1)",
    "select pg_try_advisory_xact_lock_shared($1, $2)",
    "SELECT pg_advisory_unlock($1)",
    "INSERT INTO asset_grants VALUES ($1)",
    "WITH x AS (DELETE FROM asset_grants RETURNING id) SELECT id FROM x",
    "UPDATE documents SET title=$1",
    null,
  ])
    assert.equal(mayWrite(sql), true, String(sql));
  for (const sql of [
    "SELECT id,deleted_at,updated_at FROM documents WHERE id=$1",
    "SELECT for_share FROM t",
    "WITH RECURSIVE c(id) AS (SELECT id FROM documents) SELECT id,deleted_at FROM c",
  ])
    assert.equal(mayWrite(sql), false, sql);
});

test("a write transaction drops its shared reads at every locking select", async () => {
  for (const strength of ["SHARE", "KEY SHARE", "NO KEY UPDATE", "UPDATE"]) {
    const db = database(),
      tx = treeTx(db);
    await readFolder(tx);
    const sent = tx.statements.length;
    await readFolder(tx);
    assert.equal(tx.statements.length, sent, "answered from the shared reads");
    await tx.query(`SELECT epoch FROM policy_state WHERE id=1 FOR ${strength}`);
    await readFolder(tx);
    assert.ok(
      tx.statements.length > sent + 1,
      `FOR ${strength} drops the shared reads`,
    );
  }
});

test("a tree read while the transaction writes is not entered; its folders are read again", async () => {
  const db = database(),
    reader = db.grants.find((g) => g.role === "reader");
  let tx = null;
  tx = treeTx(db, {
    // The grants statement has answered (with the reader's grant) when the
    // transaction removes it.
    grants: () =>
      tx.query("DELETE FROM folder_grants WHERE id=$1", [reader.id]),
  });
  await shared(tx).folders.prefetchTree({ tenantId, maxFolders: 100 });
  const sent = tx.statements.length;
  const after = await readFolder(tx);
  assert.ok(tx.statements.length > sent, "the folder is read again");
  assert.ok(!after.grants.some((g) => g.id === reader.id));
});

test("people seeded while the transaction writes are not shared; they are read again", async () => {
  const db = database();
  let tx = null;
  tx = treeTx(db, {
    subjects: () => {
      db.subjects.get(ownerId).display_name = "Renamed";
      return tx.query("DELETE FROM folder_grants WHERE id=$1", [randomUUID()]);
    },
  });
  await shared(tx).folders.prefetchTree({ tenantId, maxFolders: 100 });
  const sent = tx.statements.length;
  const owner = await shared(tx).subjects.get({ tenantId, id: ownerId });
  assert.equal(tx.statements.length, sent + 1, "the person is read again");
  assert.equal(owner.displayName, "Renamed");
});

test("a set prefetch refuses malformed input before any statement", async () => {
  const db = database(),
    tx = treeTx(db),
    budget = {
      nodes: "10",
      edges: "10",
      rawBytes: "10",
      catalogMetadataBytes: "10",
      metadataBytes: "10",
      assetBytes: 10,
    };
  const id = randomUUID();
  for (const v of [
    null,
    { tenantId, ids: [], budget },
    { tenantId, ids: ["nope"], budget },
    { tenantId, ids: Array.from({ length: 1001 }, () => id), budget },
    { tenantId: "nope", ids: [id], budget },
    { tenantId, ids: [id], budget: { ...budget, depth: "1" } },
    { tenantId, ids: [id], budget: { ...budget, nodes: "-1" } },
    { tenantId, ids: [id], budget: { ...budget, nodes: 1.5 } },
    { tenantId, ids: [id], budget: { nodes: "1" } },
    { tenantId, ids: [id], budget, extra: true },
  ])
    await assert.rejects(
      shared(tx).documents.prefetchRecords(v),
      (e) => e.code === "invalid-input",
      JSON.stringify(v),
    );
  assert.equal(tx.statements.length, 0);
});

// A publication read whose two sized statements a fake transaction answers
// as PostgreSQL would: the row's columns only while its measured size is at
// most `$2`. Anything after the joined read rejects with "past-joined";
// with `failJoined`, the joined statement itself fails after it is sent.
function publicationTx({ rowBytes, joinedBytes, failJoined = false }) {
  const publicationId = randomUUID(),
    proposalId = randomUUID(),
    joined = [];
  const tx = {
    canWrite() {
      return false;
    },
    write() {
      throw Object.assign(new Error("read only"), {
        code: "read-only-transaction",
      });
    },
    async query(sql, values) {
      if (sql.includes("FROM publications t CROSS JOIN LATERAL")) {
        const within = BigInt(rowBytes) <= BigInt(values[1]);
        return {
          rows: [
            within
              ? {
                  batch_bytes: String(rowBytes),
                  batch_found: true,
                  id: publicationId,
                  tenant_id: tenantId,
                  proposal_id: proposalId,
                  author_id: ownerId,
                  approver_id: ownerId,
                }
              : { batch_bytes: String(rowBytes) },
          ],
        };
      }
      if (sql.includes("FROM publication_display_metadata m JOIN")) {
        const within = BigInt(joinedBytes) <= BigInt(values[1]);
        joined.push({ sql, limit: values[1], decoded: within });
        if (failJoined) throw new Error("joined-failed");
        return {
          rows: [
            within
              ? {
                  batch_bytes: String(joinedBytes),
                  batch_found: true,
                  publication_id: publicationId,
                  tenant_id: tenantId,
                  source_reviewed_proposal_id: proposalId,
                  submission_summary: "Frozen summary",
                }
              : { batch_bytes: String(joinedBytes) },
          ],
        };
      }
      throw new Error("past-joined");
    },
  };
  Object.assign(tx, readModelRepositories(tx));
  return { tx, publicationId, joined };
}

test("a publication's joined summary is materialized only within the remaining metadata budget", async () => {
  const rowBytes = 120n,
    joinedBytes = 700n;
  // One byte under: PostgreSQL is asked for at most the remaining bytes, so
  // the summary never crosses the driver, and the read is refused with only
  // the publication row charged.
  {
    const { tx, publicationId, joined } = publicationTx({
      rowBytes,
      joinedBytes,
    });
    const reads = tx.readModels.withMetadataBudget({
      maxBytes: String(rowBytes + joinedBytes - 1n),
    });
    await assert.rejects(
      reads.publications.getProjectionRecord({ tenantId, id: publicationId }),
      (e) => e.code === "read-budget-exceeded",
    );
    assert.equal(joined.length, 1);
    assert.match(joined[0].sql, /<=\$2/);
    assert.equal(joined[0].limit, String(joinedBytes - 1n));
    assert.equal(joined[0].decoded, false, "nothing past the budget decoded");
    assert.deepEqual(reads.metadataConsumption(), {
      headers: String(rowBytes),
      immutable: "0",
      total: String(rowBytes),
    });
  }
  // At the boundary: the exact joined bytes are the statement's limit and
  // are charged; the read goes on past the joined summary.
  {
    const { tx, publicationId, joined } = publicationTx({
      rowBytes,
      joinedBytes,
    });
    const reads = tx.readModels.withMetadataBudget({
      maxBytes: String(rowBytes + joinedBytes),
    });
    await assert.rejects(
      reads.publications.getProjectionRecord({ tenantId, id: publicationId }),
      /past-joined/,
    );
    assert.equal(joined.length, 1);
    assert.equal(joined[0].limit, String(joinedBytes));
    assert.equal(joined[0].decoded, true);
    assert.deepEqual(reads.metadataConsumption(), {
      headers: String(rowBytes + joinedBytes),
      immutable: "0",
      total: String(rowBytes + joinedBytes),
    });
  }
  // The bound is charged before PostgreSQL materializes anything: a joined
  // statement that fails once sent leaves exactly its limit charged.
  {
    const { tx, publicationId, joined } = publicationTx({
      rowBytes,
      joinedBytes,
      failJoined: true,
    });
    const reads = tx.readModels.withMetadataBudget({
      maxBytes: String(rowBytes + joinedBytes),
    });
    await assert.rejects(
      reads.publications.getProjectionRecord({ tenantId, id: publicationId }),
      /joined-failed/,
    );
    assert.equal(joined.length, 1);
    assert.deepEqual(reads.metadataConsumption(), {
      headers: String(rowBytes + joinedBytes),
      immutable: "0",
      total: String(rowBytes + joinedBytes),
    });
  }
});

test("a set prefetch answers the exact-revision authority read of each prefetched revision", async () => {
  const doc = randomUUID(),
    rev = randomUUID(),
    sent = [];
  const tx = {
    canWrite() {
      return false;
    },
    write() {
      throw Object.assign(new Error("read only"), {
        code: "read-only-transaction",
      });
    },
    async query(sql) {
      sent.push(sql);
      if (sql.includes("pg_attribute"))
        return { rows: [{ asset_grants: true }] };
      if (sql.startsWith("WITH RECURSIVE c(doc,rev)"))
        return {
          rows: [
            {
              batch_document: doc,
              batch_revision: rev,
              batch_first: true,
              batch_bytes: "10",
              batch_found: true,
              id: doc,
              deleted_at: null,
              owner_id: ownerId,
              folder_id: childId,
              kind: "diagram",
              batch_copied: false,
              batch_descriptors: [],
              batch_root_authors: [],
              batch_grants: [],
              batch_metadata: "0",
              batch_authority: [],
              // No revision row: only the document and its authority.
              revision_nodes: "0",
            },
          ],
        };
      throw new Error(`unexpected statement: ${sql}`);
    },
  };
  Object.assign(tx, readModelRepositories(tx));
  const reads = shared(tx),
    one = "1";
  await reads.documents.prefetchRecords({
    tenantId,
    ids: [doc],
    budget: {
      nodes: one,
      edges: one,
      rawBytes: one,
      catalogMetadataBytes: one,
      metadataBytes: one,
      assetBytes: one,
    },
  });
  const before = sent.length;
  const authorities = await reads.publications.findExactRevisionAuthority({
    tenantId,
    targetDocumentId: doc,
    revisionDocumentId: doc,
    revisionId: rev,
    after: null,
    limit: 100,
  });
  assert.deepEqual(sent.slice(before), [], "answered from the set prefetch");
  assert.deepEqual(authorities, {
    items: [],
    nextPosition: null,
    exhausted: true,
  });
});

// The 503 of PUT /api/catalog/entry (DG-337): the set prefetch built a
// document's descriptor with jsonb_build_object, whose keys come back in
// jsonb's order (`role` before `format`), and the registration slot read
// compares the descriptor by its JSON text, so a registered entry read as
// inconsistent.
test("a set prefetch answers a document's descriptor in the column order of its own read", async () => {
  const doc = randomUUID(),
    rev = randomUUID(),
    grantId = randomUUID(),
    descriptor = { format: "atlas-catalog-v1", role: "vendor", vendor: "aws" },
    tx = fakeTx(database(), { readOnly: true }),
    query = tx.query;
  tx.query = async (sql, values) => {
    if (sql.includes("pg_attribute")) return { rows: [{ asset_grants: true }] };
    if (sql.startsWith("WITH RECURSIVE c(doc,rev)"))
      return {
        rows: [
          {
            batch_document: doc,
            batch_revision: rev,
            batch_first: true,
            batch_bytes: "10",
            batch_found: true,
            id: doc,
            folder_id: childId,
            owner_id: ownerId,
            title: "AWS",
            kind: "catalog-entry",
            visibility: "shared",
            head_revision_id: rev,
            publication_id: null,
            version: "1",
            deleted_at: null,
            source_document_id: null,
            batch_copied: false,
            // jsonb's key order, as PostgreSQL returns jsonb_build_object.
            batch_descriptors: [
              { role: "vendor", format: "atlas-catalog-v1", vendor: "aws" },
            ],
            batch_root_authors: [ownerId],
            batch_grants: [
              {
                id: grantId,
                role: "reader",
                object_id: actorObject,
                tenant_id: tenantId,
                principal_type: "user",
              },
            ],
            batch_metadata: "0",
            batch_authority: [],
            revision_nodes: "0",
          },
        ],
      };
    if (
      sql.startsWith("SELECT document_id,generation FROM catalog_registrations")
    )
      return { rows: [{ document_id: doc, generation: "1" }] };
    return query(sql, values);
  };
  const r = shared(tx),
    one = "1";
  await r.documents.prefetchRecords({
    tenantId,
    ids: [doc],
    budget: {
      nodes: one,
      edges: one,
      rawBytes: one,
      catalogMetadataBytes: one,
      metadataBytes: one,
      assetBytes: one,
    },
  });
  const slots = await r.catalogs.readRegistrationSlots({
    tenantId,
    descriptors: [descriptor],
    maxSlots: 1,
  });
  assert.deepEqual(slots.slots, [
    { descriptor, documentId: doc, generation: "1" },
  ]);
  assert.equal(
    tx.statements.some((s) => s.includes("FROM catalog_source_descriptors")),
    false,
    "the descriptor is answered from the set prefetch",
  );
  const record = await r.documents.getProjectionRecord({ tenantId, id: doc });
  assert.equal(
    JSON.stringify(record.catalogSource),
    JSON.stringify(descriptor),
  );
  assert.deepEqual(
    record.assetGrants.map((g) => g.id),
    [grantId],
  );
  assert.equal(
    tx.statements.some((s) => s.includes("FROM asset_grants")),
    false,
    "the grants are answered from the set prefetch",
  );
});

// A write transaction whose set prefetch reads one document (with its head
// revision and publication) and the publication set; `during` runs once,
// while the statement it names ("set" or "publications") is in flight.
// Every other statement is recorded and answers no row.
function prefetchTx(during = {}) {
  const doc = randomUUID(),
    rev = randomUUID(),
    publicationId = randomUUID(),
    proposalId = randomUUID(),
    tx = fakeTx(database()),
    query = tx.query,
    sent = [];
  const answer = async (name, rows) => {
    if (during[name]) {
      const run = during[name];
      delete during[name];
      await run();
    }
    return { rows };
  };
  tx.query = async (sql, values) => {
    if (/^\s*DELETE FROM folder_grants/.test(sql))
      return query.call(tx, sql, values);
    sent.push(sql);
    if (sql.includes("pg_attribute")) return { rows: [{ asset_grants: true }] };
    if (sql.startsWith("WITH RECURSIVE c(doc,rev)"))
      return answer("set", [
        {
          batch_document: doc,
          batch_revision: rev,
          batch_first: true,
          batch_bytes: "10",
          batch_found: true,
          id: doc,
          deleted_at: null,
          owner_id: ownerId,
          folder_id: childId,
          kind: "diagram",
          publication_id: publicationId,
          batch_copied: false,
          batch_descriptors: [],
          batch_root_authors: [],
          batch_grants: [],
          batch_metadata: "0",
          batch_authority: [],
          revision_nodes: "0",
        },
      ]);
    if (sql.startsWith("WITH RECURSIVE c(id,n)"))
      return answer("publications", [
        {
          batch_kind: "p",
          batch_bytes: "120",
          batch_width: 12,
          id: publicationId,
          tenant_id: tenantId,
          proposal_id: proposalId,
          author_id: ownerId,
          approver_id: ownerId,
        },
      ]);
    return { rows: [] };
  };
  const write = () =>
    tx.query("DELETE FROM folder_grants WHERE id=$1", [randomUUID()]);
  return { tx, sent, doc, rev, publicationId, write };
}
const prefetchOne = (r, doc) =>
  r.documents.prefetchRecords({
    tenantId,
    ids: [doc],
    budget: {
      nodes: "1",
      edges: "1",
      rawBytes: "1",
      catalogMetadataBytes: "1",
      metadataBytes: "1",
      assetBytes: "1",
    },
  });
const authorityOf = (r, doc, rev) =>
  r.publications.findExactRevisionAuthority({
    tenantId,
    targetDocumentId: doc,
    revisionDocumentId: doc,
    revisionId: rev,
    after: null,
    limit: 100,
  });

test("a write landing while the set statement reads enters none of its answers", async () => {
  // Control: without the write, the authority read is answered.
  {
    const { tx, sent, doc, rev } = prefetchTx();
    const r = shared(tx);
    await prefetchOne(r, doc);
    const before = sent.length;
    await authorityOf(r, doc, rev);
    assert.deepEqual(sent.slice(before), [], "answered from the set prefetch");
  }
  let write = null;
  const { tx, sent, doc, rev, ...rest } = prefetchTx({
    set: () => write(),
  });
  write = rest.write;
  const r = shared(tx);
  await prefetchOne(r, doc);
  assert.ok(
    !sent.some((s) => s.startsWith("WITH RECURSIVE c(id,n)")),
    "nothing past the write is prefetched",
  );
  const before = sent.length;
  await authorityOf(r, doc, rev);
  assert.ok(sent.length > before, "the authority is read again");
});

test("a write landing while the publication set reads enters none of its answers", async () => {
  const getPublication = async (r, id) => {
    try {
      await r.publications.getProjectionRecord({ tenantId, id });
    } catch {
      // The fake answers no further row; only the statements matter here.
    }
  };
  const publicationRead = (s) =>
    s.includes("FROM publications t CROSS JOIN LATERAL");
  // Control: without the write, the publication row is answered.
  {
    const { tx, sent, doc, publicationId } = prefetchTx();
    const r = shared(tx);
    await prefetchOne(r, doc);
    const before = sent.length;
    await getPublication(r, publicationId);
    assert.equal(
      sent.slice(before).some(publicationRead),
      false,
      "answered from the publication prefetch",
    );
  }
  let write = null;
  const { tx, sent, doc, publicationId, ...rest } = prefetchTx({
    publications: () => write(),
  });
  write = rest.write;
  const r = shared(tx);
  await prefetchOne(r, doc);
  const before = sent.length;
  await getPublication(r, publicationId);
  assert.equal(
    sent.slice(before).some(publicationRead),
    true,
    "the publication is read again",
  );
});

test("DG-337: the content prefetch measures each linked image once and expands a computed row, not a CASE per column", () => {
  const images = CONTENT_SQL.split(" UNION ALL ").find((b) =>
    b.startsWith("SELECT 'i',"),
  );
  assert.ok(images, "the image branch");
  // `(expr).column` evaluates `expr` once per column of asset_objects: only
  // a column of a subquery PostgreSQL does not inline (OFFSET 0) may stand
  // there. DG-584: the columns are listed (`ASSET_COLUMNS`), never `.*`.
  const fields = [...images.matchAll(/\(([^()]*)\)\.(\*|\w+)/g)];
  assert.deepEqual(
    fields.map((m) => m[2]),
    ASSET_COLUMNS,
  );
  assert.deepEqual(
    new Set(fields.map((m) => m[1])),
    new Set(["im.batch_image"]),
  );
  assert.match(images, /THEN a END AS batch_image OFFSET 0\) im /);
  assert.equal(
    images.match(/canonical_catalog_json\(to_jsonb\(a\)\)/g)?.length,
    1,
    "the image's size is computed once per link",
  );
});

test("DG-337: the tree prefetch reads each folder's owners with it, and enters nothing past the owner bound", async () => {
  // Within the bound: one statement (folders with owners, grants and
  // people) and the folder is answered from it.
  let db = database(),
    tx = treeTx(db);
  const ids = await shared(tx).folders.prefetchTree({
    tenantId,
    maxFolders: 100,
  });
  assert.equal(ids.length, db.folders.size);
  assert.equal(tx.statements.length, 1);
  assert.ok(!tx.statements.some((s) => /^SELECT folder_id,subject_id/.test(s)));
  const sent = tx.statements.length,
    folder = await readFolder(tx);
  assert.equal(tx.statements.length, sent, "answered from the prefetch");
  assert.deepEqual(folder.ownerIds, [ownerId]);
  // One past TREE_MEMBERS owners: null, and the folder is read on its own.
  db = database();
  tx = treeTx(db);
  const query = tx.query;
  let bound = null;
  tx.query = async (sql, values) => {
    const result = await query(sql, values);
    if (sql.startsWith("SELECT f.id,f.parent_id,")) {
      bound = values[1];
      for (const r of result.rows) {
        r.batch_owner_count = values[1];
        r.batch_owners = null;
      }
    }
    return result;
  };
  assert.equal(
    await shared(tx).folders.prefetchTree({ tenantId, maxFolders: 100 }),
    null,
  );
  assert.equal(bound, 100001);
  const before = tx.statements.length;
  await readFolder(tx);
  assert.ok(tx.statements.length > before, "the folder is read on its own");
});

// DG-337 (deliverable L): a read transaction with the cached access tree,
// answering the seed statement (`seedFolders`: folders with owners; the
// first row also carries their grants and their owners' people, as JSON)
// and the people from `db`.
function accessTreeTx(db) {
  const tx = fakeTx(db, { readOnly: true }),
    query = tx.query;
  const owners = () => [...db.owners, ...db.childOwners];
  tx.query = async (sql, values) => {
    if (
      sql.startsWith("SELECT z.batch_bytes,(SELECT array_agg(q.subject_id)")
    ) {
      tx.statements.push(sql);
      const rows = values[0]
        .filter((id) => db.folders.has(id))
        .map((id) => ({
          batch_bytes: db.bytes,
          batch_owners: owners()
            .filter((o) => o.folder_id === id)
            .map((o) => o.subject_id),
          batch_grants: null,
          batch_people: null,
          // DG-602: the folder table's width, as on the current schema.
          batch_width: 13,
          ...db.folders.get(id),
        }));
      if (rows.length) {
        rows[0].batch_grants = db.grants
          .filter((g) => values[0].includes(g.folder_id))
          .map((g) => ({ ...g, batch_bytes: "60" }));
        const people = new Set([
          ...owners()
            .filter((o) => values[0].includes(o.folder_id))
            .map((o) => o.subject_id),
          ...values[4],
        ]);
        rows[0].batch_people = [...people]
          .filter((id) => db.subjects.has(id))
          .map((id) => ({
            ...db.subjects.get(id),
            batch_bytes: Number(db.bytes),
            batch_name: 5,
          }));
      }
      return { rows };
    }
    if (sql.startsWith("SELECT z.batch_bytes,x.* FROM folder_grants g")) {
      tx.statements.push(sql);
      return {
        rows: db.grants
          .filter((g) => values[0].includes(g.folder_id))
          .map((g) => ({ batch_bytes: "60", ...g })),
      };
    }
    if (
      sql.startsWith("SELECT id,tenant_id,object_id,display_name,octet_length")
    ) {
      tx.statements.push(sql);
      return {
        rows: values[0].map((id) => ({
          ...db.subjects.get(id),
          batch_bytes: db.bytes,
          batch_name: 5,
        })),
      };
    }
    return query.call(tx, sql, values);
  };
  return tx;
}
const noCache = { tree: () => undefined, storeTree() {} };

test("DG-337: with the access tree, a folder is read with its ancestry as one set, answering as its own reads", async () => {
  // Per item: the child's and the root's own reads (folder, members each).
  const db = database(),
    alone = fakeTx(db, { readOnly: true });
  const own = [];
  for (const id of [childId, rootId])
    own.push(
      await shared(alone).folders.getWithOwnersAndGrants({
        tenantId,
        id,
        maxMembers: 100,
      }),
    );
  assert.equal(
    alone.statements.filter((s) => s.includes("FROM folders f CROSS JOIN"))
      .length,
    2,
  );
  // With the tree: the child (inherited) and the root it inherits from
  // (restricted, where its walk stops), with their grants and people, in
  // one statement, then the root and the walk answer from memory.
  const tx = accessTreeTx(db);
  assert.ok(
    await shared(tx).folders.accessTree({
      tenantId,
      maxFolders: 100,
      cache: noCache,
    }),
  );
  const sent = tx.statements.length;
  const child = await shared(tx).folders.getWithOwnersAndGrants({
    tenantId,
    id: childId,
    maxMembers: 100,
  });
  const seeded = tx.statements.slice(sent);
  assert.equal(
    seeded.filter((s) => s.startsWith("SELECT z.batch_bytes,(SELECT")).length,
    1,
  );
  assert.equal(seeded.length, 1, "one statement: no grants or people read");
  assert.ok(
    !seeded.some(
      (s) =>
        s.includes("FROM folders f CROSS JOIN") ||
        s.includes("batch_member_id"),
    ),
    "no folder is read on its own",
  );
  const after = tx.statements.length;
  const root = await shared(tx).folders.getWithOwnersAndGrants({
    tenantId,
    id: rootId,
    maxMembers: 100,
  });
  const ancestry = await shared(tx).folders.readAncestry({
    tenantId,
    id: childId,
    maxDepth: 10,
    maxNodes: 10,
    maxMembers: 100,
  });
  assert.equal(tx.statements.length, after, "answered from the set");
  assert.deepEqual([child, root], own);
  assert.deepEqual(ancestry.items, own);
});

test("DG-337: without a tree, or in a write transaction, a folder is read on its own as before; with one, as a set", async () => {
  for (const tx of [
    fakeTx(database(), { readOnly: true }),
    fakeTx(database()),
  ]) {
    await shared(tx).folders.getWithOwnersAndGrants({
      tenantId,
      id: childId,
      maxMembers: 100,
    });
    assert.ok(
      tx.statements.some((s) => s.includes("FROM folders f CROSS JOIN")),
    );
    assert.ok(
      !tx.statements.some((s) => s.startsWith("SELECT z.batch_bytes,(SELECT")),
    );
  }
  // A write transaction gets no tree from the cache, so it seeds nothing.
  const write = accessTreeTx(database());
  write.canWrite = () => true;
  write.write = () => {};
  assert.equal(
    await shared(write).folders.accessTree({
      tenantId,
      maxFolders: 100,
      cache: noCache,
    }),
    null,
  );
  await shared(write).folders.getWithOwnersAndGrants({
    tenantId,
    id: childId,
    maxMembers: 100,
  });
  assert.ok(
    write.statements.some((s) => s.includes("FROM folders f CROSS JOIN")),
  );
  // Contrast: the same read in a read transaction that has the tree is
  // seeded as one set and sends no read of its own.
  const read = accessTreeTx(database());
  assert.ok(
    await shared(read).folders.accessTree({
      tenantId,
      maxFolders: 100,
      cache: noCache,
    }),
  );
  const from = read.statements.length;
  await shared(read).folders.getWithOwnersAndGrants({
    tenantId,
    id: childId,
    maxMembers: 100,
  });
  const contrast = read.statements.slice(from);
  assert.ok(
    contrast.some((s) => s.startsWith("SELECT z.batch_bytes,(SELECT")),
    "seeded as a set",
  );
  assert.ok(
    !contrast.some((s) => s.includes("FROM folders f CROSS JOIN")),
    "no folder read on its own",
  );
});

test("DG-337: a grant past its size limit in the folder set leaves every folder, not only its own, to its own read", async () => {
  const tx = accessTreeTx(database()),
    query = tx.query;
  tx.query = async (sql, values) => {
    const result = await query(sql, values);
    // The statement returns such a grant as its size only, no columns.
    if (sql.startsWith("SELECT z.batch_bytes,(SELECT array_agg(q.subject_id)"))
      result.rows[0].batch_grants.push({ batch_bytes: "40000" });
    return result;
  };
  assert.ok(
    await shared(tx).folders.accessTree({
      tenantId,
      maxFolders: 100,
      cache: noCache,
    }),
  );
  const from = tx.statements.length;
  await shared(tx).folders.getWithOwnersAndGrants({
    tenantId,
    id: childId,
    maxMembers: 100,
  });
  const sent = tx.statements.slice(from);
  assert.ok(
    sent.some((s) => s.startsWith("SELECT z.batch_bytes,(SELECT")),
    "the set was read",
  );
  assert.ok(
    sent.some((s) => s.includes("FROM folders f CROSS JOIN")),
    "the folder is then read on its own",
  );
});

test("DG-337: a folder set whose grant list is missing enters nothing, rather than no grants", async () => {
  const tx = accessTreeTx(database()),
    query = tx.query;
  tx.query = async (sql, values) => {
    const result = await query(sql, values);
    if (sql.startsWith("SELECT z.batch_bytes,(SELECT array_agg(q.subject_id)"))
      result.rows[0].batch_grants = null;
    return result;
  };
  assert.ok(
    await shared(tx).folders.accessTree({
      tenantId,
      maxFolders: 100,
      cache: noCache,
    }),
  );
  const from = tx.statements.length;
  await shared(tx).folders.getWithOwnersAndGrants({
    tenantId,
    id: childId,
    maxMembers: 100,
  });
  const sent = tx.statements.slice(from);
  assert.ok(
    sent.some((s) => s.startsWith("SELECT z.batch_bytes,(SELECT")),
    "the set was read",
  );
  assert.ok(
    sent.some((s) => s.includes("FROM folders f CROSS JOIN")),
    "the folder is then read on its own",
  );
});

test("DG-337: a tree whose grant or people list is missing enters nothing, rather than none", async () => {
  for (const column of ["batch_grants", "batch_people"]) {
    const tx = treeTx(database()),
      query = tx.query;
    tx.query = async (sql, values) => {
      const result = await query(sql, values);
      if (sql.startsWith("SELECT f.id,f.parent_id,"))
        result.rows[0][column] = null;
      return result;
    };
    assert.equal(
      await shared(tx).folders.prefetchTree({ tenantId, maxFolders: 100 }),
      null,
      column,
    );
    const before = tx.statements.length,
      folder = await readFolder(tx);
    assert.ok(tx.statements.length > before, `${column}: read on its own`);
    assert.deepEqual(folder.ownerIds, [ownerId]);
  }
});

// DG-337: a scan page whose set statement answers `docs` (each `{id, bytes}`;
// `bytes` null: missing from the result) in that page order. The first
// document's head is measured and fits; `sent` records every statement.
function pageTx(docs) {
  const tx = fakeTx(database()),
    query = tx.query,
    sent = [],
    rev = randomUUID();
  tx.query = async (sql, values) => {
    if (/^\s*DELETE FROM folder_grants/.test(sql))
      return query.call(tx, sql, values);
    sent.push(sql);
    if (sql.includes("pg_attribute")) return { rows: [{ asset_grants: true }] };
    if (sql.includes("($1::uuid IS NULL OR id>$1)"))
      return { rows: docs.map((d) => ({ id: d.id })) };
    if (sql.startsWith("WITH RECURSIVE c(doc,rev)"))
      return {
        rows: docs
          .filter((d) => d.bytes !== null)
          .map((d, n) => ({
            batch_document: d.id,
            batch_revision: n === 0 ? rev : null,
            batch_first: true,
            batch_bytes: d.bytes,
            ...(BigInt(d.bytes) <= 2000000n
              ? {
                  batch_found: true,
                  id: d.id,
                  deleted_at: null,
                  owner_id: ownerId,
                  folder_id: childId,
                  kind: "diagram",
                  head_revision_id: n === 0 ? rev : null,
                  publication_id: null,
                  batch_copied: false,
                  batch_descriptors: [],
                  batch_root_authors: [],
                  batch_grants: [],
                  batch_metadata: "0",
                }
              : {}),
            batch_authority: [],
            ...(n === 0
              ? {
                  revision_nodes: "1",
                  raw_bytes: "0",
                  header_bytes: "0",
                  override_bases: false,
                  catalog_nodes: "0",
                  dependency_edges: "0",
                  source_edges: "0",
                  asset_links: "0",
                  asset_bytes: "0",
                  catalog_bytes: "0",
                  child_bytes: "0",
                  batch_content: "10",
                }
              : {}),
          })),
      };
    return { rows: [] };
  };
  return { tx, sent };
}
const pageOf = (tx, n) =>
  shared(tx)
    .documents.listCandidates({
      tenantId,
      after: null,
      limit: n,
      prefetch: {
        budget: {
          nodes: "1000",
          edges: "1000",
          rawBytes: "1000000",
          catalogMetadataBytes: "1000000",
          metadataBytes: "1000000",
          assetBytes: "1000000",
        },
        sets: true,
        page: true,
      },
    })
    // Only the prefetch is under test: the page's own reads after it meet a
    // fake without people, whose person read refuses with `not-found`;
    // anything else fails the test.
    .catch((e) => {
      if (e?.code === "not-found" && e.message === "not-found") return null;
      throw e;
    });
const contentRead = (sent) =>
  sent.some((s) => s.includes("FROM revisions WHERE id=ANY($1::uuid[])"));

test("DG-337: a scan page with an oversize row after a missing one prefetches no content", async () => {
  const fits = { id: randomUUID(), bytes: "10" },
    missing = { id: randomUUID(), bytes: null },
    oversize = { id: randomUUID(), bytes: "3000000" };
  // Control: without the oversize row, the first head's content is fetched.
  {
    const { tx, sent } = pageTx([fits, missing]);
    await pageOf(tx, 2);
    assert.ok(contentRead(sent), "the fitting head's content is prefetched");
  }
  // The page holds a row past its size limit (its read refuses the page):
  // the missing row before it does not end the reservation, so no content.
  const { tx, sent } = pageTx([fits, missing, oversize]);
  await pageOf(tx, 3);
  assert.ok(
    sent.some((s) => s.startsWith("WITH RECURSIVE c(doc,rev)")),
    "the set statement ran",
  );
  assert.ok(!contentRead(sent), "no content for a page its budget refuses");
});

test("DG-337: a person read before the tree keeps the bytes it was entered with", async () => {
  const db = database(),
    tx = treeTx(db),
    query = tx.query;
  // The tree statement measures the people larger than their own read did.
  tx.query = async (sql, values) => {
    const result = await query.call(tx, sql, values);
    if (sql.startsWith("SELECT f.id,f.parent_id,"))
      for (const r of result.rows)
        for (const p of r.batch_people ?? []) p.batch_bytes = "5000";
    return result;
  };
  await shared(tx).subjects.get({ tenantId, id: ownerId });
  await shared(tx).folders.prefetchTree({ tenantId, maxFolders: 100 });
  const before = tx.statements.length;
  // The folder's entry charges its row, its grants and its owners as they
  // were entered (100 bytes each), well within 2,000 bytes.
  const folder = await tx.readModels
    .withMetadataBudget({ maxBytes: "2000", repeatable: true, shared: true })
    .folders.getWithOwnersAndGrants({ tenantId, id: rootId, maxMembers: 100 });
  assert.equal(folder.id, rootId);
  assert.equal(tx.statements.length, before, "answered from the tree");
});

// DG-337 V: a set prefetch reads the content of the revisions it fetches in
// one statement (`CONTENT_SQL`): the revision rows come with their links,
// manifests and dependencies, not in a statement of their own.
test("DG-337: a set prefetch reads its revisions' rows and content in one statement", async () => {
  const doc = randomUUID(),
    rev = randomUUID(),
    assetId = randomUUID(),
    tx = fakeTx(database()),
    query = tx.query,
    sent = [];
  // The revision row as its own read returns it, every column in order.
  const revision = Object.fromEntries(
    REVISION_KEYS.map((c) => [c, `${c}-value`]),
  );
  Object.assign(revision, {
    id: rev,
    document_id: doc,
    actor_id: ownerId,
    source_bytes: Buffer.from("x: 1\n"),
  });
  // The image row as `SELECT * FROM asset_objects` returns it.
  const image = {
    id: assetId,
    object_key: "key",
    content_hash: `sha256:${"a".repeat(64)}`,
    byte_length: "1",
    content_type: "image/png",
    status: "validated",
    created_at: "2026-01-01T00:00:00.000Z",
  };
  // As the driver returns them: every column of the statement in each row,
  // the source (`source_bytes`, under its own name) NULL outside `v`.
  const contentRows = [
    {
      batch_kind: "v",
      batch_revision: rev,
      batch_n: "1",
      ...Object.fromEntries(
        REVISION_KEYS.map((c, n) => [
          c === "source_bytes" ? c : `batch_v_${n}`,
          revision[c],
        ]),
      ),
      ...Object.fromEntries(Object.keys(image).map((c) => [c, null])),
    },
    {
      batch_kind: "a",
      batch_revision: rev,
      batch_n: "1",
      source_bytes: null,
      batch_a_0: assetId,
      ...Object.fromEntries(Object.keys(image).map((c) => [c, null])),
    },
    {
      batch_kind: "i",
      batch_revision: rev,
      batch_n: "1",
      source_bytes: null,
      batch_i_0: assetId,
      batch_i_1: "50",
      batch_i_2: rev,
      batch_i_3: doc,
      batch_i_4: ownerId,
      batch_i_5: ownerId,
      batch_i_6: "40",
      ...image,
    },
  ];
  tx.query = async (sql, values) => {
    sent.push(sql);
    if (sql.includes("pg_attribute")) return { rows: [{ asset_grants: true }] };
    if (sql.startsWith("WITH RECURSIVE c(doc,rev)"))
      return {
        rows: [
          {
            batch_document: doc,
            batch_revision: rev,
            batch_first: true,
            batch_bytes: "10",
            batch_found: true,
            id: doc,
            head_revision_id: rev,
            deleted_at: null,
            owner_id: ownerId,
            folder_id: childId,
            kind: "diagram",
            publication_id: null,
            batch_copied: false,
            batch_descriptors: [],
            batch_root_authors: [ownerId],
            batch_grants: [],
            batch_metadata: "0",
            batch_authority: [],
            batch_actor: ownerId,
            revision_nodes: "1",
            raw_bytes: "5",
            header_bytes: "1",
            override_bases: false,
            catalog_nodes: "0",
            dependency_edges: "0",
            source_edges: "0",
            asset_links: "0",
            asset_bytes: "0",
            catalog_bytes: "0",
            child_bytes: "0",
            batch_content: "5",
          },
        ],
      };
    if (sql === CONTENT_SQL) return { rows: contentRows };
    if (sql.startsWith("WITH RECURSIVE c(id,n)")) return { rows: [] };
    return query.call(tx, sql, values);
  };
  await shared(tx).documents.prefetchRecords({
    tenantId,
    ids: [doc],
    budget: {
      nodes: "100",
      edges: "100",
      rawBytes: "100",
      catalogMetadataBytes: "100",
      metadataBytes: "100",
      assetBytes: "100",
    },
  });
  const content = sent.filter((s) => s === CONTENT_SQL);
  assert.equal(content.length, 1, "the content statement ran once");
  assert.deepEqual(
    sent.filter(
      (s) => /FROM revisions WHERE id=ANY/.test(s) && s !== CONTENT_SQL,
    ),
    [],
    "no revision statement of its own",
  );
  // The revision branch selects every revision column in its read's order,
  // the source under its own name (`source_bytes`).
  const branch = CONTENT_SQL.split(" UNION ALL ").find((b) =>
    b.startsWith("SELECT 'v',"),
  );
  assert.ok(branch, "the revision branch");
  assert.match(
    branch,
    /^SELECT 'v',v\.id,row_number\(\) OVER \(ORDER BY v\.id\),v\.id,v\.document_id,v\.parent_revision_id,v\.restored_from_revision_id,v\.actor_id,v\.created_at,v\.source_bytes,v\.content_hash,v\.schema_version,v\.renderer_version,v\.summary,v\.valid,v\.diagnostics,v\.review_target_id,v\.review_base_publication_id,v\.creation_xid,v\.revision_kind,/,
  );
  assert.match(CONTENT_SQL, /v\.source_bytes AS source_bytes,/);
  assert.match(
    branch,
    /FROM \(SELECT NULL::text AS revision_kind\) later CROSS JOIN LATERAL \(SELECT id,document_id,.*,revision_kind FROM revisions WHERE id=ANY\(\$1::uuid\[\]\)\) v$/,
  );
  // The image object read answers from the prefetch with exactly the
  // columns of `SELECT * FROM asset_objects`, in order, and its link.
  const before = sent.length;
  const asset = await shared(tx).assets.getWithRevisionLink({
    tenantId,
    id: assetId,
    revisionId: rev,
  });
  assert.deepEqual(
    sent.slice(before).filter((q) => /asset_objects|revision_assets/.test(q)),
    [],
    "the image row and its link answered from the prefetch",
  );
  assert.deepEqual(asset, {
    ...Object.fromEntries(Object.entries(image).map(([k, v]) => [camel(k), v])),
    link: { revisionId: rev, documentId: doc, actorId: ownerId, ownerId },
  });
  assert.deepEqual(Object.keys(asset), [
    ...Object.keys(image).map(camel),
    "link",
  ]);
  // The revision read answers from the prefetch with exactly the revision
  // columns, in order, with the row's values (the record adds its
  // manifest, lineage, dependencies and image ids after them).
  const { record } = await shared(tx).revisions.getCompleteRecord({
    tenantId,
    documentId: doc,
    revisionId: rev,
    budget: {
      nodes: "100",
      edges: "100",
      rawBytes: "100",
      catalogMetadataBytes: "100",
      metadataBytes: "100",
      assetBytes: "100",
      depth: 1,
    },
  });
  assert.deepEqual(
    sent
      .slice(before)
      .filter((q) => /FROM revisions WHERE document_id=\$1 AND id=\$2/.test(q)),
    [],
    "the revision row answered from the prefetch",
  );
  assert.deepEqual(
    Object.keys(record).slice(0, REVISION_KEYS.length),
    REVISION_KEYS.map(camel),
  );
  for (const k of REVISION_KEYS)
    assert.deepEqual(record[camel(k)], revision[k], k);
  assert.deepEqual(record.assetIds, [assetId]);
});
