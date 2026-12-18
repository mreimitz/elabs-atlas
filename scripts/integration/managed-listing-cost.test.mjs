// Listing cost on PostgreSQL (production defect 2026-10-12): every item of a
// policy-filtered page is authorized with its own facts load, and each load
// re-read the item's folder chain, its owners and every grant, one query after
// another. Live, a folder of 20 diagrams took 0.3-2.4 s per page. One page's
// loads now share the folder, subject and area reads of their read
// transaction, so an extra item costs only its own rows.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import {
  createGroupAdministratorEvidence,
  createFactsLoader,
  FACTS_READ_BUDGET,
} from "../../server/managed/facts.mjs";
import { evaluatePolicy } from "../../server/managed/policy.mjs";
import { createViewServices } from "../../server/managed/view-services.mjs";
import * as readModelsModule from "../../server/managed/repositories/read-models.mjs";
import { hashMetadata } from "../../server/managed/content-compatibility.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { NARROWING, PREFETCH, hidingStore } from "./per-item-store.mjs";

const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

// Reads of the folder tree and its people: the same rows for every item of
// a page, so their count must not grow with the page.
const SHARED = /\bFROM (folders|folder_owners|folder_grants|subjects)\b/;

/** Queries sent to PostgreSQL while `fn` runs, and how many were `SHARED`. */
async function counted(fn) {
  const original = pg.Client.prototype.query;
  let queries = 0,
    shared = 0;
  pg.Client.prototype.query = function (...args) {
    queries++;
    if (SHARED.test(args[0]?.text ?? args[0])) shared++;
    return original.apply(this, args);
  };
  try {
    const result = await fn();
    return { result, queries, shared };
  } finally {
    pg.Client.prototype.query = original;
  }
}

/** A fresh migrated database, dropped after the test. */
async function database(t) {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_cost_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  t.after(async () => {
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
  });
  return store;
}

/** A signed-in employee with a stored session. */
async function employee(store, displayName, groupIds = []) {
  const now = Date.now();
  const subject = await store.transaction((tx) =>
    tx.subjects.upsert({ tenantId, objectId: randomUUID(), displayName }),
  );
  const session = await store.transaction((tx) =>
    tx.sessions.create({
      subjectId: subject.id,
      tokenHash: createHash("sha256").update(randomUUID()).digest("hex"),
      csrfHash: "c".repeat(64),
      absoluteExpiresAt: new Date(now + 3600000),
      idleExpiresAt: new Date(now + 3600000),
    }),
  );
  return {
    ...subject,
    eligible: true,
    complete: true,
    groupIds,
    verifiedAt: now - 1,
    expiresAt: now + 600000,
    writableUntil: now + 600000,
    identityVersion: "1",
    sessionId: session.id,
    sessionVersion: String(session.version),
  };
}

/** `n` shared diagrams owned by `owner` in `folderId`. */
async function diagrams(store, owner, folderId, n, title) {
  for (let i = 0; i < n; i++)
    await store.transaction((tx) =>
      tx.documents.create({
        folderId,
        ownerId: owner.id,
        title: `${title} ${i}`,
        kind: "diagram",
        visibility: "shared",
        revision: {
          actorId: owner.id,
          sourceBytes: Buffer.from(`diagram: "1"\nnodes: []\n`),
          valid: true,
          schemaVersion: "1",
          rendererVersion: "fixture",
        },
        audit: {
          actorId: owner.id,
          action: "cost.fixture",
          requestId: randomUUID(),
        },
      }),
    );
}

const sharedDrafts = (reads, actor, folderId) =>
  counted(() =>
    reads.scan({
      actor,
      collection: "documents",
      filters: { visibility: "shared", folderId },
      position: null,
      limit: 50,
    }),
  );

test("an extra listed item costs only its own reads", async (t) => {
  const store = await database(t);
  const owner = await employee(store, "Owner"),
    reader = await employee(store, "Reader"),
    others = [
      await employee(store, "Colleague 1"),
      await employee(store, "Colleague 2"),
      await employee(store, "Colleague 3"),
    ];
  const audit = () => ({
    actorId: owner.id,
    action: "cost.fixture",
    requestId: randomUUID(),
  });
  // A shared team tree as the live one: a restricted top folder with an
  // owner and several grants, and inherited subfolders below it.
  const team = await store.transaction(
    async (tx) => {
      const f = await tx.folders.create({
        audit: audit(),
        name: "Team",
        ownerIds: [owner.id],
        accessMode: "restricted",
      });
      for (const [who, role] of [
        [owner, "folder-owner"],
        // Shared drafts list what the caller may edit.
        [reader, "contributor"],
        ...others.map((o) => [o, "contributor"]),
      ])
        await tx.grants.add({
          folderId: f.id,
          tenantId,
          principalType: "user",
          objectId: who.objectId,
          role,
        });
      return f;
    },
    { policyMutation: true },
  );
  const subfolder = (folderName) =>
    store.transaction(
      async (tx) => {
        const f = await tx.folders.create({
          audit: audit(),
          name: folderName,
          ownerIds: [owner.id],
          accessMode: "inherited",
          parentId: team.id,
        });
        await tx.grants.add({
          folderId: f.id,
          tenantId,
          principalType: "user",
          objectId: owner.objectId,
          role: "folder-owner",
        });
        return f;
      },
      { policyMutation: true },
    );
  async function filled(folderName, n) {
    const f = await subfolder(folderName);
    await diagrams(store, owner, f.id, n, folderName);
    return f;
  }
  const few = await filled("Few", 5),
    many = await filled("Many", 25);
  const reads = createManagedReadServices({ store, tenantId });
  // The first read of a process fills the tenant's folder-tree cache (DG-337),
  // one statement no later page sends: warm it so both pages are measured alike.
  await sharedDrafts(reads, reader, few.id);
  const small = await sharedDrafts(reads, reader, few.id),
    large = await sharedDrafts(reads, reader, many.id);
  assert.equal(small.result.items.length, 5);
  assert.equal(large.result.items.length, 25);
  assert.equal(
    large.shared,
    small.shared,
    `folder and people reads grew with the page (5 items: ${small.shared}, 25 items: ${large.shared})`,
  );
  // What is left is each document's own rows (its record, head revision and
  // dependencies): about 69 per document before, under 25 now.
  const perDocument = (large.queries - small.queries) / 20;
  t.diagnostic(
    `documents: ${small.queries} queries for 5, ${large.queries} for 25`,
  );
  assert.ok(
    perDocument <= 25,
    `each extra document costs ${perDocument} queries (5 items: ${small.queries}, 25 items: ${large.queries})`,
  );

  // The folder list: every folder of the tenant is a candidate.
  const folders = () =>
    counted(() =>
      reads.scan({
        actor: reader,
        collection: "folders",
        filters: {},
        position: null,
        limit: 100,
      }),
    );
  const before = await folders();
  for (let i = 0; i < 20; i++) await subfolder(`Extra ${i}`);
  const after = await folders();
  assert.equal(after.result.items.length, before.result.items.length + 20);
  // An extra folder is read once, with its one owner grant: 4 rows.
  const perFolder = (after.queries - before.queries) / 20;
  t.diagnostic(
    `folders: ${before.queries} queries, ${after.queries} with 20 more`,
  );
  assert.ok(
    perFolder <= 8,
    `each extra folder costs ${perFolder} queries (before: ${before.queries}, after: ${after.queries})`,
  );
});

test("a Public page asks for administrator evidence once", async (t) => {
  const store = await database(t);
  // An administrator by directory group, as in the live tenant: every
  // Public item asks the policy for that evidence.
  const adminGroup = randomUUID();
  const erin = await employee(store, "Erin", [adminGroup]);
  const administratorEvidence = createGroupAdministratorEvidence({
    tenantId,
    groupObjectId: adminGroup,
  });
  const folders = createFolderServices({
    store,
    tenantId,
    administratorEvidence,
    directory: {
      operationTimeoutMs: 1000,
      async inspect() {
        return { ...erin, sessionId: undefined, sessionVersion: undefined };
      },
      async inspectGroup() {
        return undefined;
      },
    },
  });
  await folders.ensurePublicArea({ actor: erin, requestId: randomUUID() });
  const publicDiagrams = (
    await store.read((tx) =>
      tx.query("SELECT id FROM folders WHERE slot='public-assets'"),
    )
  ).rows[0].id;
  const reads = createManagedReadServices({
    store,
    tenantId,
    administratorEvidence,
  });
  await diagrams(store, erin, publicDiagrams, 5, "Public");
  // Warm the folder-tree cache first, as above.
  await sharedDrafts(reads, erin, publicDiagrams);
  const small = await sharedDrafts(reads, erin, publicDiagrams);
  await diagrams(store, erin, publicDiagrams, 20, "More");
  const large = await sharedDrafts(reads, erin, publicDiagrams);
  assert.equal(small.result.items.length, 5);
  assert.equal(large.result.items.length, 25);
  t.diagnostic(
    `Public documents: ${small.queries} queries for 5, ${large.queries} for 25`,
  );
  assert.equal(
    large.shared,
    small.shared,
    `folder and people reads grew with the page (5 items: ${small.shared}, 25 items: ${large.shared})`,
  );
});

// Production defect 2026-10-24 (DG-160, reference picker): the shared drafts
// list authorized each shared document of the tenant with its own facts load,
// about 25 queries per document, one after another, so a 100-item page took
// over a second locally and timed out live. A page now reads its candidates'
// rows in batches, so its round trips no longer grow with the page.
test("a page of shared drafts reads its documents in batches", async (t) => {
  const store = await database(t);
  const owner = await employee(store, "Owner"),
    reader = await employee(store, "Reader");
  const team = await store.transaction(
    async (tx) => {
      const f = await tx.folders.create({
        audit: {
          actorId: owner.id,
          action: "cost.fixture",
          requestId: randomUUID(),
        },
        name: "Team",
        ownerIds: [owner.id],
        accessMode: "restricted",
      });
      for (const [who, role] of [
        [owner, "folder-owner"],
        [reader, "contributor"],
      ])
        await tx.grants.add({
          folderId: f.id,
          tenantId,
          principalType: "user",
          objectId: who.objectId,
          role,
        });
      return f;
    },
    { policyMutation: true },
  );
  const reads = createManagedReadServices({ store, tenantId });
  const page = () =>
    counted(() =>
      reads.scan({
        actor: reader,
        collection: "documents",
        filters: { visibility: "shared" },
        position: null,
        limit: 100,
      }),
    );
  await diagrams(store, owner, team.id, 5, "Few");
  const small = await page();
  await diagrams(store, owner, team.id, 40, "Many");
  const large = await page();
  assert.equal(small.result.items.length, 5);
  assert.equal(large.result.items.length, 45);
  t.diagnostic(
    `shared drafts: ${small.queries} queries for 5, ${large.queries} for 45`,
  );
  // A fixed number of batched reads per page, plus at most a few per
  // document that no batch answers.
  const perDocument = (large.queries - small.queries) / 40;
  assert.ok(
    perDocument <= 2,
    `each extra document costs ${perDocument} queries (5 items: ${small.queries}, 45 items: ${large.queries})`,
  );
});

// DG-160: batching changes how a page reads, never what it answers. For a
// tenant mixing every kind of candidate, the batched and the one-by-one
// reads return the same pages (items, order, continuation and policy
// version) or the same refusal, for every actor, view and page size.
test("batched document pages answer exactly as one-by-one reads", async (t) => {
  const store = await database(t);
  const owner = await employee(store, "Owner"),
    contributor = await employee(store, "Contributor"),
    viewer = await employee(store, "Viewer"),
    outsider = await employee(store, "Outsider");
  const audit = () => ({
    actorId: owner.id,
    action: "cost.fixture",
    requestId: randomUUID(),
  });
  const folder = (name, parentId, accessMode, grants) =>
    store.transaction(
      async (tx) => {
        const f = await tx.folders.create({
          audit: audit(),
          name,
          ownerIds: [grants[0][0].id],
          accessMode,
          ...(parentId ? { parentId } : {}),
        });
        for (const [who, role] of grants)
          await tx.grants.add({
            folderId: f.id,
            tenantId,
            principalType: "user",
            objectId: who.objectId,
            role,
          });
        return f;
      },
      { policyMutation: true },
    );
  const team = await folder("Team", null, "restricted", [
      [owner, "folder-owner"],
      [contributor, "contributor"],
      [viewer, "reader"],
    ]),
    sub = await folder("Sub", team.id, "inherited", [[owner, "folder-owner"]]),
    secret = await folder("Secret", team.id, "restricted", [
      [owner, "folder-owner"],
    ]),
    other = await folder("Other", null, "restricted", [
      [outsider, "folder-owner"],
    ]);
  const sha = (bytes) =>
    `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
  const plain = Buffer.from("diagram: 1\nnodes: []\nedges: []\n");
  const create = (author, folderId, extra = {}, revision = {}) =>
    store.transaction((tx) =>
      tx.documents.create({
        folderId,
        ownerId: author.id,
        title: `Document ${randomUUID()}`,
        kind: "diagram",
        visibility: "shared",
        revision: {
          actorId: author.id,
          sourceBytes: plain,
          valid: true,
          schemaVersion: "1",
          rendererVersion: "fixture",
          ...revision,
        },
        audit: { ...audit(), actorId: author.id },
        ...extra,
      }),
    );
  for (let i = 0; i < 3; i++) await create(owner, team.id);
  await create(contributor, team.id);
  for (let i = 0; i < 2; i++) await create(owner, sub.id);
  const hidden = await create(owner, secret.id);
  await create(owner, secret.id);
  await create(outsider, other.id);
  await create(contributor, team.id, { visibility: "private" });
  await create(owner, team.id, { visibility: "private" });
  await create(owner, team.id, { kind: "doc" });
  // A pin to a document the contributor cannot read: dependency-denied.
  await create(
    owner,
    team.id,
    {},
    {
      dependencies: [
        {
          kind: "diagram",
          reference: "ws/parts/hidden.yaml",
          documentId: hidden.id,
          revisionId: hidden.headRevisionId,
          contentHash: sha(plain),
          authority: { type: "direct" },
        },
      ],
    },
  );
  // A catalog manifest with one snapshot.
  const entry = {
    name: "lucide/server",
    vendor: "lucide",
    slug: "server",
    label: "Server",
    tags: [],
    aliases: [],
    icon: "lucide/server",
    curated: true,
  };
  await create(
    owner,
    team.id,
    {},
    {
      manifest: {
        version: 2,
        registrationSnapshot: {
          version: 1,
          complete: true,
          generation: "historical",
          slots: [
            {
              descriptor: {
                format: "atlas-catalog-v1",
                role: "hierarchy",
                vendor: null,
              },
              documentId: null,
            },
          ],
        },
        catalogSnapshots: [
          {
            reference: "catalog/lucide/server",
            requestedReferences: ["catalog/lucide/server"],
            catalogEntry: entry,
            metadataHash: `sha256:${hashMetadata(entry)}`,
            adapterVersion: "atlas-catalog-v1",
            iconIndexHash: `sha256:${"a".repeat(64)}`,
            provenance: "builtin",
            sources: [],
          },
        ],
      },
    },
  );
  // Revisions past the content allowance of a page are read one by one,
  // and enough raw bytes stop a page on the read budget.
  for (let i = 0; i < 3; i++)
    await create(
      owner,
      team.id,
      {},
      {
        sourceBytes: Buffer.from(
          `diagram: 1\nnodes: []\nedges: []\n# ${"x".repeat(1900000)}\n`,
        ),
      },
    );
  // A published document (its exact-revision authority) and a deleted one.
  // (Suspension is checked when a request is authenticated, before any
  // listing, so it is not part of this fixture.)
  const published = await create(owner, team.id);
  await store.transaction(async (tx) => {
    const p = await tx.proposals.insert({
      tenantId,
      targetDocumentId: published.id,
      submittedDocumentId: published.id,
      submittedRevisionId: published.headRevisionId,
      expectedPublicationId: null,
      authorId: owner.id,
      submittedTitle: published.title,
      submittedKind: published.kind,
      submissionSummary: "Fixture",
      audit: audit(),
    });
    await tx.query(
      "UPDATE proposals SET status='approved',decision_comment='',decision_actor_id=$2,decision_at=now(),version=version+1 WHERE id=$1",
      [p.id, owner.id],
    );
    await tx.audit.append({
      ...audit(),
      resourceId: p.id,
      resourceVersion: "2",
    });
    const pub = await tx.publications.insert({
      tenantId,
      documentId: published.id,
      number: 1,
      revisionDocumentId: published.id,
      revisionId: published.headRevisionId,
      proposalId: p.id,
      authorId: owner.id,
      approverId: owner.id,
      rendererVersion: "fixture",
      audit: audit(),
    });
    await tx.query(
      "UPDATE documents SET publication_id=$2,version=version+1 WHERE id=$1",
      [published.id, pub.id],
    );
    await tx.audit.append({
      ...audit(),
      resourceId: published.id,
      resourceVersion: (await tx.documents.get(published.id)).version,
    });
  });
  const removed = await create(owner, team.id);
  await store.transaction(async (tx) => {
    await tx.query(
      "UPDATE documents SET deleted_at=clock_timestamp(),version=version+1 WHERE id=$1",
      [removed.id],
    );
    await tx.audit.append({
      ...audit(),
      resourceId: removed.id,
      resourceVersion: "2",
    });
  });

  // One by one: the candidate reads without their `prefetch` option.
  const batched = createManagedReadServices({ store, tenantId }),
    single = createManagedReadServices({
      store: hidingStore(store, [PREFETCH]),
      tenantId,
    });
  async function pages(reads, actor, filters, limit) {
    const out = [];
    let position = null;
    for (let n = 0; n < 40; n++) {
      let page;
      try {
        page = await reads.scan({
          actor,
          collection: "documents",
          filters,
          position,
          limit,
        });
      } catch (e) {
        out.push({ error: e.code });
        break;
      }
      out.push(page);
      if (page.nextPosition === null) break;
      position = page.nextPosition;
    }
    return out;
  }
  let listed = 0,
    stopped = 0;
  for (const actor of [owner, contributor, viewer, outsider])
    for (const filters of [
      { visibility: "shared" },
      { visibility: "private", authorId: actor.id },
      { visibility: "shared", folderId: team.id },
      {},
    ])
      for (const limit of [1, 3, 100]) {
        const expected = await pages(single, actor, filters, limit),
          actual = await pages(batched, actor, filters, limit);
        assert.deepEqual(
          actual,
          expected,
          `${actor.displayName} ${JSON.stringify(filters)} limit ${limit}`,
        );
        listed += expected.reduce((n, p) => n + (p.items?.length ?? 0), 0);
        stopped += expected.filter(
          (p) => p.items && !p.exhausted && p.items.length < limit,
        ).length;
      }
  t.diagnostic(`items compared: ${listed}, budget-stopped pages: ${stopped}`);
  assert.ok(listed > 100, `only ${listed} items compared`);

  // DG-337: a document's facts load reads its rows from one set prefetch
  // (`documents.prefetchRecords`); without it (`hidingStore`) each is read
  // on its own.
  // Both give the same facts (or the same refusal) and the same decisions,
  // for drafts, private drafts, a published document, a deleted one, a pin
  // to a hidden part, a catalog entry, oversized revisions, asset grants to
  // a user, a group and everyone, a document of another tenant (refused as
  // inconsistent on both paths) and a missing id. What is left of the read
  // budget is not compared here: a budget the set path spends differently
  // shows as a different refusal (the seeded "budget" case below).
  const groupId = randomUUID(),
    member = await employee(store, "Member", [groupId]);
  // A shared draft the seeded comparison below reads wrongly on purpose.
  const teamDraft = await create(owner, team.id);
  // A draft under review: a pending (submitted) proposal of its head.
  const pending = await create(contributor, team.id);
  await store.transaction((tx) =>
    tx.proposals.insert({
      tenantId,
      targetDocumentId: pending.id,
      submittedDocumentId: pending.id,
      submittedRevisionId: pending.headRevisionId,
      expectedPublicationId: null,
      authorId: contributor.id,
      submittedTitle: pending.title,
      submittedKind: pending.kind,
      submissionSummary: "Pending fixture",
      audit: { ...audit(), actorId: contributor.id },
    }),
  );
  // A document of another tenant: its owner is that tenant's person.
  const foreign = await create(outsider, other.id),
    stranger = await store.transaction((tx) =>
      tx.subjects.upsert({
        tenantId: randomUUID(),
        objectId: randomUUID(),
        displayName: "Stranger",
      }),
    );
  // A fixture edit on its own connection, so the protective triggers (which
  // refuse an owner of another tenant) are skipped for it, as in
  // managed-asset-views.
  {
    const url = new URL(connectionString);
    url.pathname = `/${
      (await store.read((tx) => tx.query("SELECT current_database() AS name")))
        .rows[0].name
    }`;
    const db = new pg.Client({ connectionString: url.href });
    await db.connect();
    try {
      await db.query("BEGIN");
      await db.query("SET LOCAL session_replication_role = replica");
      await db.query("UPDATE documents SET owner_id=$2 WHERE id=$1", [
        foreign.id,
        stranger.id,
      ]);
      await db.query("COMMIT");
    } finally {
      await db.end();
    }
  }
  const all = (
    await store.read((tx) => tx.query("SELECT id FROM documents ORDER BY id"))
  ).rows.map((r) => r.id);
  const secretDocs = (
    await store.read((tx) =>
      tx.query("SELECT id FROM documents WHERE folder_id=$1 ORDER BY id", [
        secret.id,
      ]),
    )
  ).rows.map((r) => r.id);
  await store.transaction(async (tx) => {
    for (const [documentId, type, objectId, role] of [
      [hidden.id, "user", viewer.objectId, "reader"],
      [
        secretDocs.find((id) => id !== hidden.id),
        "group",
        groupId,
        "contributor",
      ],
      [published.id, "everyone-signed-in", tenantId, "reader"],
    ])
      await tx.query(
        "INSERT INTO asset_grants (id,document_id,tenant_id,principal_type,object_id,role) VALUES ($1,$2,$3,$4,$5,$6)",
        [randomUUID(), documentId, tenantId, type, objectId, role],
      );
  });
  const ids = [...all, randomUUID()],
    at = Date.now();
  // `seed` (the seeded comparison only) changes rows of the set statement.
  const loadOf =
    (sets, seed = null) =>
    async (actor, id) => {
      try {
        const over = sets
          ? store
          : hidingStore(store, ["documents.prefetchRecords"]);
        return await over.read(async (tx) => {
          if (seed) {
            const query = tx.query;
            tx.query = async (sql, values) => {
              const result = await query.call(tx, sql, values);
              if (sql.startsWith("WITH RECURSIVE c(doc,rev)"))
                result.rows.forEach(seed);
              return result;
            };
          }
          const facts = await createFactsLoader({
            tenantId,
            readBudget: FACTS_READ_BUDGET,
            sharedReads: true,
          }).load(tx, {
            actor,
            now: at,
            action: "document.read",
            resource: { kind: "document", id },
            operation: {},
          });
          const decisions = ["document.read", "document.write"].map(
            (action) =>
              evaluatePolicy({
                facts,
                actor,
                now: at,
                action,
                resource: {
                  kind: "document",
                  id,
                  revisionId: facts.documents[id]?.headRevisionId,
                },
                operation: {},
              }).code,
          );
          return { facts, decisions };
        });
      } catch (error) {
        return { error: error.code ?? String(error) };
      }
    };
  const perId = loadOf(false),
    set = loadOf(true);
  let loads = 0;
  for (const actor of [owner, contributor, viewer, outsider, member])
    for (const id of ids) {
      assert.deepEqual(
        await set(actor, id),
        await perId(actor, id),
        `${actor.displayName} ${id}`,
      );
      loads++;
    }
  t.diagnostic(`facts loads compared: ${loads}`);
  // The pending proposal and the other tenant's document were compared.
  for (const id of [pending.id, foreign.id]) assert.ok(ids.includes(id));
  assert.equal(
    (await perId(owner, foreign.id)).error,
    "inconsistent-read-model",
    "another tenant's document is refused",
  );
  await t.test("a wrong set answer is seen by the comparison", async () => {
    // One wrong answer seeded into the set statement's rows (the draft read
    // as private; its head revision's raw bytes one past a load's budget)
    // must change what the set path answers for that draft.
    for (const [name, seed] of [
      [
        "decision",
        (r) => {
          if (r.batch_document === teamDraft.id && r.batch_first === true)
            r.visibility = "private";
        },
      ],
      [
        "budget",
        (r) => {
          if (
            r.batch_document === teamDraft.id &&
            r.batch_revision === teamDraft.headRevisionId
          )
            r.raw_bytes = String(FACTS_READ_BUDGET.rawBytes + 1);
        },
      ],
    ]) {
      let hits = 0;
      const seeded = loadOf(true, (r) => {
        const before = JSON.stringify(r);
        seed(r);
        if (JSON.stringify(r) !== before) hits++;
      });
      const wrong = await seeded(viewer, teamDraft.id),
        right = await perId(viewer, teamDraft.id);
      assert.ok(hits > 0, `${name}: the seed reached the set statement`);
      assert.notDeepEqual(wrong, right, `${name}: the comparison sees it`);
      assert.deepEqual(await set(viewer, teamDraft.id), right);
    }
  });
  const views = createViewServices({ store, tenantId }),
    oneByOne = createViewServices({
      store: hidingStore(store, ["documents.prefetchRecords"]),
      tenantId,
    });
  const outcome = async (service, actor, documentIds) => {
    try {
      return await service.forDocuments({ actor, documentIds });
    } catch (error) {
      return { error: error.code ?? String(error) };
    }
  };
  // The other tenant's document fails a whole views call on both paths
  // (inconsistent), so it is compared on its own, in one mixed page with
  // other ids, and every other id in pages of 100.
  const consistent = ids.filter((id) => id !== foreign.id);
  for (const actor of [owner, contributor, viewer, outsider, member]) {
    for (let i = 0; i < consistent.length; i += 100) {
      const documentIds = consistent.slice(i, i + 100);
      assert.deepEqual(
        await views.forDocuments({ actor, documentIds }),
        await oneByOne.forDocuments({ actor, documentIds }),
        `views ${actor.displayName}`,
      );
    }
    const alone = await outcome(views, actor, [foreign.id]);
    assert.deepEqual(
      alone,
      await outcome(oneByOne, actor, [foreign.id]),
      `views ${actor.displayName}: another tenant's document`,
    );
    assert.equal(alone.error, "inconsistent-read-model");
    // A mixed page: the other tenant's document among consistent ones, as
    // the set path prefetches them together.
    const mixed = [
      ...consistent.slice(0, 49),
      foreign.id,
      ...consistent.slice(49, 99),
    ];
    const page = await outcome(views, actor, mixed);
    assert.deepEqual(
      page,
      await outcome(oneByOne, actor, mixed),
      `views ${actor.displayName}: a mixed page with another tenant's document`,
    );
    assert.equal(page.error, "inconsistent-read-model");
  }
});

/**
 * What `fn` sent and received: the source bytes of every revision row that
 * crossed the driver, and the revisions read one by one.
 */
async function traced(fn) {
  const original = pg.Client.prototype.query;
  let sourceBytes = 0;
  const singleRevisions = [];
  pg.Client.prototype.query = function (...args) {
    const text = args[0]?.text ?? args[0];
    if (/FROM revisions WHERE document_id=\$1 AND id=\$2\) q$/.test(text ?? ""))
      singleRevisions.push((args[0]?.values ?? args[1])[1]);
    const out = original.apply(this, args);
    out?.then?.(
      (r) => {
        for (const row of r?.rows ?? [])
          if (Buffer.isBuffer(row.source_bytes))
            sourceBytes += row.source_bytes.length;
      },
      () => {},
    );
    return out;
  };
  try {
    const result = await fn();
    return { result, sourceBytes, singleRevisions };
  } finally {
    pg.Client.prototype.query = original;
  }
}

/** Every page of a documents scan, or the refusal that ended it. */
async function allPages(reads, actor, filters, limit) {
  const out = [];
  let position = null;
  for (let n = 0; n < 40; n++) {
    let page;
    try {
      page = await reads.scan({
        actor,
        collection: "documents",
        filters,
        position,
        limit,
      });
    } catch (e) {
      out.push({ error: e.code });
      break;
    }
    out.push(page);
    if (page.nextPosition === null) break;
    position = page.nextPosition;
  }
  return out;
}

/** A restricted folder `owner` owns and `reader` may edit in. */
function sharedFolder(store, owner, reader) {
  return store.transaction(
    async (tx) => {
      const f = await tx.folders.create({
        audit: {
          actorId: owner.id,
          action: "cost.fixture",
          requestId: randomUUID(),
        },
        name: "Team",
        ownerIds: [owner.id],
        accessMode: "restricted",
      });
      for (const [who, role] of [
        [owner, "folder-owner"],
        [reader, "contributor"],
      ])
        await tx.grants.add({
          folderId: f.id,
          tenantId,
          principalType: "user",
          objectId: who.objectId,
          role,
        });
      return f;
    },
    { policyMutation: true },
  );
}

/** One shared diagram with this source, as created (with this id, if given). */
const sharedDiagram = (store, owner, folderId, sourceBytes, id) =>
  store.transaction((tx) =>
    tx.documents.create({
      id,
      folderId,
      ownerId: owner.id,
      title: `Diagram ${randomUUID()}`,
      kind: "diagram",
      visibility: "shared",
      revision: {
        actorId: owner.id,
        sourceBytes,
        valid: true,
        schemaVersion: "1",
        rendererVersion: "fixture",
      },
      audit: {
        actorId: owner.id,
        action: "cost.fixture",
        requestId: randomUUID(),
      },
    }),
  );

// DG-160 review: the batched reads measure sizes in PostgreSQL first and
// fetch revision content only for candidates the page's read budget can
// still load, as the one-by-one reads do.
test("a page's batched reads fetch no content its read budget refuses", async (t) => {
  const store = await database(t);
  const owner = await employee(store, "Owner"),
    reader = await employee(store, "Reader");
  const team = await sharedFolder(store, owner, reader);
  const source = Buffer.from(
    `diagram: 1\nnodes: []\nedges: []\n# ${"x".repeat(100000)}\n`,
  );
  for (let i = 0; i < 6; i++)
    await sharedDiagram(store, owner, team.id, source);
  for (const [rawBytes, name] of [
    // Three loads fit each page; the fourth ends it.
    [Math.floor(source.length * 3.5), "stopped"],
    // Not even the first: the page is refused.
    [Math.floor(source.length / 2), "refused"],
  ]) {
    const readBudget = { ...FACTS_READ_BUDGET, rawBytes };
    const one = await traced(() =>
        allPages(
          createManagedReadServices({
            store: hidingStore(store, [PREFETCH]),
            tenantId,
            readBudget,
          }),
          reader,
          { visibility: "shared" },
          100,
        ),
      ),
      batch = await traced(() =>
        allPages(
          createManagedReadServices({ store, tenantId, readBudget }),
          reader,
          { visibility: "shared" },
          100,
        ),
      );
    assert.deepEqual(batch.result, one.result, name);
    if (name === "stopped") {
      assert.deepEqual(
        batch.result.map((p) => p.items?.length),
        [3, 3],
        name,
      );
      assert.equal(one.sourceBytes, 6 * source.length, name);
    } else assert.deepEqual(batch.result, [{ error: "capacity-exceeded" }]);
    t.diagnostic(
      `${name}: source bytes read one by one ${one.sourceBytes}, batched ${batch.sourceBytes}`,
    );
    assert.ok(
      batch.sourceBytes <= one.sourceBytes,
      `${name}: batched reads fetched ${batch.sourceBytes} source bytes, one-by-one reads ${one.sourceBytes}`,
    );
  }
});

// DG-160 review: a revision past the page's content allowance is read on its
// own; the revisions after it are still batched.
test("a page skips an oversized revision and batches the rest", async (t) => {
  const store = await database(t);
  const owner = await employee(store, "Owner"),
    reader = await employee(store, "Reader");
  const team = await sharedFolder(store, owner, reader);
  const big = Buffer.from(
      `diagram: 1\nnodes: []\nedges: []\n# ${"x".repeat(1900000)}\n`,
    ),
    small = Buffer.from("diagram: 1\nnodes: []\nedges: []\n");
  // Ids are drawn up front and handed out in id order, so the page reads
  // small, large, large, small, large, small, small: the third large
  // revision passes the 4 MiB allowance and small ones follow it, whatever
  // ids were drawn (random ids made this setup miss about 1 run in 20).
  const layout = [small, big, big, small, big, small, small];
  const ids = layout.map(() => randomUUID()).sort();
  const bigs = [],
    smalls = [];
  for (const [i, bytes] of layout.entries())
    (bytes === big ? bigs : smalls).push(
      await sharedDiagram(store, owner, team.id, bytes, ids[i]),
    );
  const third = bigs.map((d) => d.id).sort()[2];
  assert.ok(
    smalls.some((d) => d.id > third),
    "a small document follows the third large",
  );
  // One by one: the candidate reads without their `prefetch` option.
  const batched = createManagedReadServices({ store, tenantId }),
    single = createManagedReadServices({
      store: hidingStore(store, [PREFETCH]),
      tenantId,
    });
  const batch = await traced(() =>
    allPages(batched, reader, { visibility: "shared" }, 100),
  );
  assert.deepEqual(
    batch.result,
    await allPages(single, reader, { visibility: "shared" }, 100),
  );
  assert.equal(batch.result[0].items.length, bigs.length + smalls.length);
  const thirdHead = bigs.find((d) => d.id === third).headRevisionId;
  t.diagnostic(
    `revisions read one by one: ${batch.singleRevisions.length} of ${bigs.length + smalls.length}`,
  );
  assert.deepEqual(batch.singleRevisions, [thirdHead]);
});

// DG-160 review: a scan's prefetched rows answer only that scan's reads.
test("prefetched rows are dropped when the scan ends", async (t) => {
  const store = await database(t);
  const owner = await employee(store, "Owner"),
    reader = await employee(store, "Reader");
  const team = await sharedFolder(store, owner, reader);
  const d = await sharedDiagram(store, owner, team.id, Buffer.from("x: 1\n"));
  const budget = Object.fromEntries(
    [
      "nodes",
      "edges",
      "rawBytes",
      "catalogMetadataBytes",
      "metadataBytes",
      "assetBytes",
    ].map((k) => [k, String(FACTS_READ_BUDGET[k])]),
  );
  await store.read(async (tx) => {
    const shared = () =>
      tx.readModels.withMetadataBudget({
        maxBytes: "16000000",
        repeatable: true,
        shared: true,
      });
    const page = await shared().documents.listCandidates({
      tenantId,
      visibility: "shared",
      after: null,
      limit: 10,
      prefetch: { budget },
    });
    assert.deepEqual(
      page.items.map((i) => i.id),
      [d.id],
    );
    const read = () =>
      counted(() =>
        shared().documents.getProjectionRecord({ tenantId, id: d.id }),
      );
    const during = await read();
    tx.readModels.releasePrefetch();
    const after = await read();
    assert.deepEqual(after.result, during.result);
    assert.equal(during.queries, 0);
    assert.ok(after.queries > 0, "a released prefetch still answered");
  });
});

// The revision columns the store keeps to itself, which revision values never
// carry: `whiteboard_ids` (DG-533, migration 130) is read only by the
// whiteboard paths of repositories/content.mjs (`whiteboardChain`,
// `revisions.whiteboardIds`), and its `revision` read strips it;
// `whiteboard_placements` (DG-537, migration 135) only by the reference
// index's placement_edges_of(), and the same read strips it; `board_scopes`
// (DG-540, migration 146) only by its board_scope_edges_of(), stripped there too.
const STORE_INTERNAL_REVISION_COLUMNS = [
  "whiteboard_ids",
  "whiteboard_placements",
  "board_scopes",
];
// The batched and one-by-one reads select these columns instead of `*`:
// they must stay every column of the live schema, less the store-internal
// ones above, so a column added later still fails here until it is listed.
test("documents and revisions are read with every column", async (t) => {
  const store = await database(t);
  const columns = async (table, without = []) =>
    (
      await store.read((tx) =>
        tx.query(
          "SELECT string_agg(column_name,',' ORDER BY ordinal_position) AS c FROM information_schema.columns WHERE table_schema=current_schema() AND table_name=$1 AND NOT column_name=ANY($2::text[])",
          [table, without],
        ),
      )
    ).rows[0].c;
  assert.equal(readModelsModule.DOCUMENT_COLUMNS, await columns("documents"));
  assert.equal(
    readModelsModule.REVISION_COLUMNS,
    await columns("revisions", STORE_INTERNAL_REVISION_COLUMNS),
  );
});

// DG-160 review: a document renamed between the page's size measurement and
// its row fetch is read on its own, size and row together, as before.
// DG-337: a documents scan now fetches the page's rows in the set statement
// (`setSql`, page mode), so the rename lands before whichever batch fetch
// the page sends first; the per-row prefetch race stays covered through
// `listCandidates` with a plain budget below.
test("a documents scan renamed just before its first batch fetch shows the new title", async (t) => {
  const store = await database(t);
  const owner = await employee(store, "Owner"),
    reader = await employee(store, "Reader");
  const team = await sharedFolder(store, owner, reader);
  const d = await sharedDiagram(store, owner, team.id, Buffer.from("x: 1\n"));
  const title = `Renamed ${"y".repeat(500)}`;
  const original = pg.Client.prototype.query;
  let renamed = false;
  pg.Client.prototype.query = function (...args) {
    const text = args[0]?.text ?? args[0];
    if (
      !renamed &&
      (/JOIN unnest\(\$1::uuid\[\],\$2::bigint\[\]\)/.test(text) ||
        text.startsWith("WITH RECURSIVE c(doc,rev) AS ("))
    ) {
      renamed = true;
      return store
        .transaction((tx) =>
          tx.documents.rename({
            documentId: d.id,
            title,
            expectedVersion: d.version,
            audit: {
              actorId: owner.id,
              action: "cost.fixture",
              requestId: randomUUID(),
            },
          }),
        )
        .then(() => original.apply(this, args));
    }
    return original.apply(this, args);
  };
  let page;
  try {
    page = await createManagedReadServices({ store, tenantId }).scan({
      actor: reader,
      collection: "documents",
      filters: { visibility: "shared" },
      position: null,
      limit: 10,
    });
  } finally {
    pg.Client.prototype.query = original;
  }
  assert.ok(renamed, "the page did not fetch document rows in a batch");
  assert.deepEqual(
    page.items.map((i) => [i.id, i.title]),
    [[d.id, title]],
  );
});

/** Publishes `doc`'s head revision as its first publication, as approved. */
async function publish(store, owner, doc, title) {
  const audit = () => ({
    actorId: owner.id,
    action: "cost.fixture",
    requestId: randomUUID(),
  });
  return store.transaction(async (tx) => {
    const p = await tx.proposals.insert({
      tenantId,
      targetDocumentId: doc.id,
      submittedDocumentId: doc.id,
      submittedRevisionId: doc.headRevisionId,
      expectedPublicationId: null,
      authorId: owner.id,
      submittedTitle: title,
      submittedKind: doc.kind,
      submissionSummary: "Fixture",
      audit: audit(),
    });
    await tx.query(
      "UPDATE proposals SET status='approved',decision_comment='',decision_actor_id=$2,decision_at=now(),version=version+1 WHERE id=$1",
      [p.id, owner.id],
    );
    await tx.audit.append({
      ...audit(),
      resourceId: p.id,
      resourceVersion: "2",
    });
    const pub = await tx.publications.insert({
      tenantId,
      documentId: doc.id,
      number: 1,
      revisionDocumentId: doc.id,
      revisionId: doc.headRevisionId,
      proposalId: p.id,
      authorId: owner.id,
      approverId: owner.id,
      rendererVersion: "fixture",
      audit: audit(),
    });
    await tx.query(
      "UPDATE documents SET publication_id=$2,version=version+1 WHERE id=$1",
      [doc.id, pub.id],
    );
    await tx.audit.append({
      ...audit(),
      resourceId: doc.id,
      resourceVersion: (await tx.documents.get(doc.id)).version,
    });
    return pub;
  });
}

// DG-160 review: a candidate whose document row is read on its own (it
// changed during the prefetch) reads its head revision's facts on its own
// too. Here it is renamed before the page fetches document rows and
// published after the page fetched the exact-revision authorities: the live
// row names a publication those batched authorities never saw.
test("a document read on its own reads its head facts on their own", async (t) => {
  const store = await database(t);
  const owner = await employee(store, "Owner"),
    reader = await employee(store, "Reader");
  const team = await sharedFolder(store, owner, reader);
  const d = await sharedDiagram(store, owner, team.id, Buffer.from("x: 1\n"));
  // Another candidate stays prefetched, so the page batches its authorities.
  await sharedDiagram(store, owner, team.id, Buffer.from("y: 1\n"));
  const title = `Renamed ${"y".repeat(500)}`;
  const budget = Object.fromEntries(
    [
      "nodes",
      "edges",
      "rawBytes",
      "catalogMetadataBytes",
      "metadataBytes",
      "assetBytes",
    ].map((k) => [k, String(FACTS_READ_BUDGET[k])]),
  );
  const original = pg.Client.prototype.query;
  let renamed = false,
    published = null;
  pg.Client.prototype.query = function (...args) {
    const text = args[0]?.text ?? args[0];
    if (!renamed && /JOIN unnest\(\$1::uuid\[\],\$2::bigint\[\]\)/.test(text)) {
      renamed = true;
      return store
        .transaction((tx) =>
          tx.documents.rename({
            documentId: d.id,
            title,
            expectedVersion: d.version,
            audit: {
              actorId: owner.id,
              action: "cost.fixture",
              requestId: randomUUID(),
            },
          }),
        )
        .then(() => original.apply(this, args));
    }
    if (
      renamed &&
      published === null &&
      /FROM publications WHERE \(document_id,revision_document_id,revision_id\) IN/.test(
        text,
      )
    ) {
      published = false;
      return original.apply(this, args).then(async (result) => {
        published = await publish(store, owner, d, title);
        return result;
      });
    }
    return original.apply(this, args);
  };
  // Read in one transaction, checked after it (an assertion thrown inside
  // would end it as store-unavailable).
  let page, authorities, record;
  try {
    await store.read(async (tx) => {
      const shared = () =>
        tx.readModels.withMetadataBudget({
          maxBytes: "16000000",
          repeatable: true,
          shared: true,
        });
      page = await shared().documents.listCandidates({
        tenantId,
        visibility: "shared",
        after: null,
        limit: 10,
        prefetch: { budget },
      });
      pg.Client.prototype.query = original;
      authorities = await shared().publications.findExactRevisionAuthority({
        tenantId,
        targetDocumentId: d.id,
        revisionDocumentId: d.id,
        revisionId: d.headRevisionId,
        after: null,
        limit: 100,
      });
      record = await traced(() =>
        shared().revisions.getCompleteRecord({
          tenantId,
          documentId: d.id,
          revisionId: d.headRevisionId,
          budget: { ...budget, depth: 32 },
        }),
      );
      tx.readModels.releasePrefetch();
    });
  } finally {
    pg.Client.prototype.query = original;
  }
  assert.ok(renamed, "the page did not fetch document rows in a batch");
  assert.ok(published, "the page did not batch exact-revision authorities");
  const listed = page.items.find((i) => i.id === d.id);
  assert.equal(listed.title, title);
  assert.equal(listed.publicationId, published.id);
  assert.deepEqual(
    authorities.items.map((p) => p.id),
    [published.id],
    "the live row's publication is missing from its authorities",
  );
  // Its head revision is read on its own, not answered from the batch.
  assert.deepEqual(record.singleRevisions, [d.headRevisionId]);
});

// DG-160 review: a scan call fetches revision content in batches up to its
// 4 MiB allowance in total, however many candidate pages it fetches. With
// limit 1 and only denied candidates, every fetch of two is skipped and the
// scan fetches again.
test("a scan call batches at most 4 MiB of content over all its fetches", async (t) => {
  const store = await database(t);
  const owner = await employee(store, "Owner"),
    reader = await employee(store, "Reader"),
    outsider = await employee(store, "Outsider");
  // The reader may not read this folder: every candidate is denied.
  const hidden = await sharedFolder(store, owner, outsider);
  const big = Buffer.from(
    `diagram: 1\nnodes: []\nedges: []\n# ${"x".repeat(1900000)}\n`,
  );
  for (let i = 0; i < 4; i++) await sharedDiagram(store, owner, hidden.id, big);
  const original = pg.Client.prototype.query;
  let batchedBytes = 0,
    fetches = 0;
  pg.Client.prototype.query = function (...args) {
    const text = args[0]?.text ?? args[0];
    if (/^SELECT id FROM documents WHERE /.test(text ?? "")) fetches++;
    const out = original.apply(this, args);
    // DG-337: the batched revision rows come in the content statement.
    if (text === readModelsModule.CONTENT_SQL)
      out?.then?.(
        (r) => {
          for (const row of r?.rows ?? [])
            if (Buffer.isBuffer(row.source_bytes))
              batchedBytes += row.source_bytes.length;
        },
        () => {},
      );
    return out;
  };
  // DG-245 leaves denied folders out of the candidate query; the scan this
  // measures (every candidate denied on its own check) is the unnarrowed one
  // a tenant past ROLE_MAP_FOLDERS still runs: without the folder tree
  // read (`folders.prefetchTree`, null past that limit) and the narrowing
  // inputs (NARROWING) nothing narrows.
  const unnarrowed = hidingStore(store, ["folders.prefetchTree", NARROWING]);
  let batch;
  try {
    batch = await allPages(
      createManagedReadServices({ store: unnarrowed, tenantId }),
      reader,
      { visibility: "shared" },
      1,
    );
  } finally {
    pg.Client.prototype.query = original;
  }
  assert.deepEqual(
    batch,
    await allPages(
      createManagedReadServices({
        store: hidingStore(store, [
          "folders.prefetchTree",
          NARROWING,
          PREFETCH,
        ]),
        tenantId,
      }),
      reader,
      { visibility: "shared" },
      1,
    ),
  );
  t.diagnostic(`fetches ${fetches}, batched source bytes ${batchedBytes}`);
  assert.ok(fetches >= 2, `the scan fetched candidates ${fetches} times`);
  assert.ok(batchedBytes > 0, "the scan batched no content");
  assert.ok(
    batchedBytes <= 4 * 1024 * 1024,
    `one scan call batched ${batchedBytes} source bytes`,
  );
});

// DG-337 "Candidates filtered in SQL": the by-kind list (MCP component_list)
// and search without the index read as candidates only the documents the
// caller could read at all (`documents.listCandidates` `readScope`): a
// hidden folder's documents and a colleague's unpublished private drafts are
// never examined, so they can neither stop a page on the examine budget nor
// be counted by stepping small pages.
test("hidden documents are never examined by the by-kind list or a search without the index", async (t) => {
  const store = await database(t);
  const owner = await employee(store, "Owner"),
    reader = await employee(store, "Reader");
  const audit = () => ({
    actorId: owner.id,
    action: "cost.fixture",
    requestId: randomUUID(),
  });
  const folder = (folderName, grants) =>
    store.transaction(
      async (tx) => {
        const f = await tx.folders.create({
          audit: audit(),
          name: folderName,
          ownerIds: [owner.id],
          accessMode: "restricted",
        });
        for (const [who, role] of grants)
          await tx.grants.add({
            folderId: f.id,
            tenantId,
            principalType: "user",
            objectId: who.objectId,
            role,
          });
        return f;
      },
      { policyMutation: true },
    );
  const open = await folder("Open", [
      [owner, "folder-owner"],
      [reader, "contributor"],
    ]),
    hidden = await folder("Hidden", [[owner, "folder-owner"]]);
  await diagrams(store, owner, open.id, 1, "Visible");
  await diagrams(store, owner, hidden.id, 12, "Visible hidden");
  // The owner's private drafts in the open folder: the reader may read the
  // folder but not these rows (never published, not the reader's own).
  for (let i = 0; i < 4; i++)
    await store.transaction((tx) =>
      tx.documents.create({
        folderId: open.id,
        ownerId: owner.id,
        title: `Visible private ${i}`,
        kind: "diagram",
        visibility: "private",
        revision: {
          actorId: owner.id,
          sourceBytes: Buffer.from(`diagram: "1"\nnodes: []\n`),
          valid: true,
          schemaVersion: "1",
          rendererVersion: "fixture",
        },
        audit: audit(),
      }),
    );
  // Two candidates per page, so at most eight are examined: fewer than the
  // sixteen hidden documents.
  const readBudget = { ...FACTS_READ_BUDGET, candidates: 2 };
  // A title matcher without query words: search reads without the index.
  const loadEngine = async () => ({
    matchDocumentText: ({ title, query }) =>
      title.includes(query)
        ? { titleMatch: true, titleRanges: [], reasons: [] }
        : null,
    searchDisplayText: (text) => text,
  });
  const services = (on) =>
    createManagedReadServices({
      store: on,
      tenantId,
      readBudget,
      loadEngine,
      searchComments: false,
    });
  /** Every page of `read` as `[ids, exhausted]`, following its cursors. */
  async function pages(reads, read) {
    const out = [];
    let position = null;
    do {
      const page = await reads[read.name]({
        actor: reader,
        ...read.input,
        position,
        limit: 1,
      });
      out.push([page.items.map((item) => item.title), page.exhausted]);
      position = page.nextPosition;
    } while (position !== null && out.length < 40);
    return out;
  }
  const lists = [
    { name: "listByKind", input: { kinds: ["diagram"] } },
    { name: "search", input: { query: "Visible" } },
  ];
  for (const read of lists) {
    // One page: the visible diagram, and the candidates end with it.
    assert.deepEqual(
      await pages(services(store), read),
      [[["Visible 0"], true]],
      read.name,
    );
    // Without the filter (the narrowing inputs dropped) the hidden rows are
    // examined: the first page stops on the examine budget instead of
    // ending, which is what the filter removes.
    const unfiltered = await pages(
      services(hidingStore(store, [NARROWING])),
      read,
    );
    assert.equal(unfiltered[0][1], false, `${read.name} without the filter`);
    assert.deepEqual(
      unfiltered.flatMap(([titles]) => titles),
      ["Visible 0"],
      `${read.name} without the filter still answers only the visible one`,
    );
  }
});
