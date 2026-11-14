// Document open cost on PostgreSQL (production report 2026-10-22): opening a
// document with four embedded diagrams spent about 1.2 s in its references
// read and as long again in the visit that re-resolves them, against 60-80 ms
// locally. Production pays about 1.4 ms per statement, and every embed was
// authorized with its own facts load that re-read the folder chain, its owners
// and every grant. The loads of one read transaction now share those reads
// and the immutable publications, so an extra embed costs only its own rows.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createDocumentResolution } from "../../server/managed/document-resolution.mjs";
import { createReaderMarks } from "../../server/managed/reader-marks-services.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

// Reads of the folder tree and its people: the same rows for every embed in
// one folder, so their count must not grow with the embeds.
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

test("an extra embed costs only its own reads", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_open_cost_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  t.after(async () => {
    await db.end();
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
  });

  const now = Date.now();
  const evidence = new Map();
  async function employee(displayName) {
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
    const actor = {
      ...subject,
      eligible: true,
      complete: true,
      groupIds: [],
      verifiedAt: now - 1,
      expiresAt: now + 600000,
      writableUntil: now + 600000,
      identityVersion: "1",
      sessionId: session.id,
      sessionVersion: String(session.version),
    };
    evidence.set(subject.objectId, actor);
    return actor;
  }
  const alice = await employee("Alice"),
    dave = await employee("Dave"),
    bob = await employee("Bob");
  const directory = {
    operationTimeoutMs: 1000,
    async inspect(objectId) {
      const found = evidence.get(objectId);
      if (!found) throw new IdentityError("authentication-required");
      return found;
    },
    async inspectGroup() {
      return undefined;
    },
  };
  const administratorEvidence = createGroupAdministratorEvidence({
    tenantId,
    groupObjectId: randomUUID(),
  });
  const settings = { store, tenantId, clock: Date.now };
  createFolderServices({ ...settings, directory, administratorEvidence });
  const content = createContentServices({
    ...settings,
    administratorEvidence,
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
  });
  const review = createReviewServices({ ...settings, administratorEvidence });
  const resolution = createDocumentResolution({
    ...settings,
    administratorEvidence,
  });
  const marks = createReaderMarks({ ...settings, administratorEvidence });

  // Team: Alice and Dave own it, Bob co-authors.
  const team = await store.transaction(
    async (tx) => {
      const f = await tx.folders.create({
        name: "Team",
        ownerIds: [alice.id, dave.id],
        accessMode: "restricted",
        audit: { actorId: alice.id, action: "fixture", requestId: "r" },
      });
      for (const [actor, role] of [
        [alice, "folder-owner"],
        [dave, "folder-owner"],
        [bob, "contributor"],
      ])
        await tx.grants.add({
          folderId: f.id,
          tenantId,
          principalType: "user",
          objectId: actor.objectId,
          role,
        });
      return f;
    },
    { policyMutation: true },
  );
  const headOf = async (id) =>
    (await db.query("SELECT head_revision_id FROM documents WHERE id=$1", [id]))
      .rows[0].head_revision_id;
  const create = async (title, kind, yaml) =>
    (
      await content.create({
        actor: alice,
        input: {
          folderId: team.id,
          title,
          kind,
          yaml,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value;
  async function publish(documentId) {
    const head = await headOf(documentId);
    const proposal = await review.submit({
      actor: alice,
      input: {
        targetDocumentId: documentId,
        submittedDocumentId: documentId,
        submittedRevisionId: head,
        expectedPublicationId: null,
        summary: "Share it.",
      },
      requestId: randomUUID(),
    });
    await review.approve({
      actor: dave,
      proposalId: proposal.id,
      input: {
        expectedPublicationId: null,
        submittedRevisionId: head,
        comment: "Approved.",
      },
      ifMatch: (await review.proposal({ actor: dave, proposalId: proposal.id }))
        .etag,
      idempotencyKey: randomUUID(),
      requestId: randomUUID(),
    });
  }
  const parts = [];
  for (let i = 0; i < 4; i++) {
    const part = await create(
      `Part ${i}`,
      "diagram",
      `diagram: "1"\ntitle: Part ${i}\nnodes:\n  - id: a\n  - id: b\n`,
    );
    await publish(part.id);
    parts.push(part.id);
  }
  /** A document embedding the first `n` parts. */
  const documentWith = async (n) => {
    const doc = await create(
      `Doc ${n}`,
      "doc",
      `# Doc\n\n${parts
        .slice(0, n)
        .map((id) => `::diagram{ref=ws/${id}}`)
        .join("\n\n")}\n`,
    );
    return { documentId: doc.id, revisionId: await headOf(doc.id) };
  };
  const one = await documentWith(1),
    four = await documentWith(4);

  const references = (doc) =>
    counted(() =>
      resolution.revisionReferences({ actor: bob, ...doc, view: "live" }),
    );
  const visit = (doc) =>
    counted(() =>
      marks.visit({
        actor: bob,
        documentId: doc.documentId,
        input: { revisionId: doc.revisionId },
      }),
    );

  const r1 = await references(one),
    r4 = await references(four);
  assert.deepEqual(
    r4.result.embeds.map((e) => e.status),
    ["published", "published", "published", "published"],
  );
  const v1 = await visit(one),
    v4 = await visit(four);
  assert.equal(v4.result.first, true);
  t.diagnostic(
    `references: 1 embed ${r1.queries} queries (${r1.shared} shared), 4 embeds ${r4.queries} (${r4.shared} shared)`,
  );
  t.diagnostic(
    `visit: 1 embed ${v1.queries} queries (${v1.shared} shared), 4 embeds ${v4.queries} (${v4.shared} shared)`,
  );
  // Three more embeds in the same folder read no more folder tree or people.
  assert.equal(r4.shared, r1.shared, "references re-read shared rows");
  assert.equal(v4.shared, v1.shared, "visit re-read shared rows");
  // Each embed reads its own document, revision and publication once; the
  // publication is no longer re-read by every load that reaches it. Before
  // the shared reads an embed cost 66 queries.
  for (const [name, a, b] of [
    ["references", r1, r4],
    ["visit", v1, v4],
  ])
    assert.ok(
      (b.queries - a.queries) / 3 <= 40,
      `${name}: ${(b.queries - a.queries) / 3} queries per extra embed`,
    );
});
