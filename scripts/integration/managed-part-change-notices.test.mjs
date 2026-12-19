import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createDeletionServices } from "../../server/managed/deletion-services.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import {
  NOTIFICATION_RECIPIENT_CAP,
  drainPartNotices,
} from "../../server/managed/notification-services.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

/**
 * DG-150 on PostgreSQL: an approval or a trash of a part writes one queue
 * row (part_change_notices) and no inbox entry inside its own transaction;
 * the drain after the commit writes the entries in a transaction of its
 * own, for at most NOTIFICATION_RECIPIENT_CAP people (the first by subject
 * id), logs the cut once and deletes the row. A row left behind (no drain
 * after the commit) is drained by the daily job's call, and a second drain
 * adds nothing.
 */
const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const opaque = () => randomBytes(32).toString("base64url");
const sha = (value) => createHash("sha256").update(value).digest("hex");
const PART_YAML = `diagram: "1"\ntitle: Part\ncomponent:\n  description: ""\nnodes:\n  - id: x\n`;
const OWNERS = 250;

/**
 * `store`, except that the work a transaction registers to run after its
 * commit is held in `held` instead of run, so a test sees the committed
 * state before the drain.
 */
function holding(store) {
  const held = [];
  const wrap = (tx) =>
    new Proxy(tx, {
      get(target, key) {
        if (key === "afterCommit") return (callback) => held.push(callback);
        const value = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  return {
    held,
    store: {
      ...store,
      transaction: (fn, options) =>
        store.transaction((tx) => fn(wrap(tx)), options),
    },
  };
}

test("part changes reach the inboxes through the queue, capped", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_part_notices_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  assert.deepEqual(
    await migrateManaged({ connectionString: url.href, ssl: false }),
    FRESH_MIGRATION,
  );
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
  async function employee(displayName) {
    const subject = await store.transaction((tx) =>
      tx.subjects.upsert({ tenantId, objectId: randomUUID(), displayName }),
    );
    const session = await store.transaction((tx) =>
      tx.sessions.create({
        subjectId: subject.id,
        tokenHash: sha(opaque()),
        csrfHash: sha(opaque()),
        absoluteExpiresAt: new Date(now + 3600000),
        idleExpiresAt: new Date(now + 3600000),
      }),
    );
    return {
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
  }
  // Pat authors the part and trashes it, Dave approves, Ann writes the
  // using documents, which then pass to OWNERS other people.
  const pat = await employee("Pat"),
    dave = await employee("Dave"),
    ann = await employee("Ann");
  const administratorEvidence = createGroupAdministratorEvidence({
    tenantId,
    groupObjectId: randomUUID(),
  });
  const settings = { store, tenantId, clock: Date.now };
  const content = createContentServices({
    ...settings,
    administratorEvidence,
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
  });
  const logged = [];
  const partNotices = { logger: (event) => logged.push(event) };
  const truncations = () =>
    logged.filter((e) => e.event === "notification-fanout-truncated");
  const approving = holding(store),
    trashing = holding(store);
  const review = createReviewServices({
    ...settings,
    store: approving.store,
    administratorEvidence,
    partNotices,
  });
  const deletion = createDeletionServices({
    ...settings,
    store: trashing.store,
    partNotices,
  });

  const folder = await store.transaction(
    async (tx) => {
      const f = await tx.folders.create({
        name: "Parts",
        ownerIds: [pat.id, dave.id],
        accessMode: "restricted",
        audit: { actorId: pat.id, action: "fixture", requestId: "r" },
      });
      for (const [actor, role] of [
        [pat, "folder-owner"],
        [dave, "folder-owner"],
        [ann, "contributor"],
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
  const row = async (id) =>
    (
      await db.query(
        "SELECT head_revision_id,publication_id,version FROM documents WHERE id=$1",
        [id],
      )
    ).rows[0];
  const etagOf = async (id) =>
    aggregateEtag({
      tenantId,
      kind: "document",
      id,
      version: (await row(id)).version,
    });
  const create = async (actor, title, kind, text) =>
    (
      await content.create({
        actor,
        input: {
          folderId: folder.id,
          title,
          kind,
          yaml: text,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value;

  const part = await create(pat, "Part", "component", PART_YAML);
  const owners = [];
  for (let i = 0; i < OWNERS; i++) {
    const d = await create(
      ann,
      `Notes ${i}`,
      "doc",
      `# Notes ${i}\n\n::diagram{ref=ws/${part.id}}\n`,
    );
    // The document passes to a person of its own, audited as the
    // documents table requires.
    const owner = await store.transaction(
      async (tx) => {
        const { id } = await tx.subjects.upsert({
          tenantId,
          objectId: randomUUID(),
          displayName: `Owner ${i}`,
        });
        await tx.query(
          "UPDATE documents SET owner_id=$2,version=version+1 WHERE id=$1",
          [d.id, id],
        );
        await tx.audit.append({
          actorId: ann.id,
          action: "fixture",
          requestId: randomUUID(),
          resourceId: d.id,
          resourceVersion: (await tx.documents.get(d.id)).version,
        });
        return id;
      },
      { policyMutation: true },
    );
    owners.push(owner);
  }
  owners.sort();
  const queued = async () =>
    (await db.query("SELECT event FROM part_change_notices")).rows.map(
      (r) => r.event,
    );
  const recipients = async (event) =>
    (
      await db.query(
        `SELECT DISTINCT recipient_id FROM notification_entries
          WHERE part_document_id=$1 AND event=$2 ORDER BY recipient_id`,
        [part.id, event],
      )
    ).rows.map((r) => r.recipient_id);

  // The approval commits one queue row and no entry.
  const { head_revision_id: head } = await row(part.id);
  const proposal = await review.submit({
    actor: pat,
    input: {
      targetDocumentId: part.id,
      submittedDocumentId: part.id,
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
  assert.ok((await row(part.id)).publication_id);
  assert.deepEqual(await queued(), ["part-republished"]);
  assert.deepEqual(await recipients("part-republished"), []);
  assert.ok(approving.held.length >= 1);

  // The drain after the commit: the first NOTIFICATION_RECIPIENT_CAP owners
  // by id, one entry each, one truncation line, and the queue is empty.
  for (const callback of approving.held.splice(0)) await callback(store);
  assert.equal(NOTIFICATION_RECIPIENT_CAP, 200);
  assert.deepEqual(
    await recipients("part-republished"),
    owners.slice(0, NOTIFICATION_RECIPIENT_CAP),
  );
  assert.deepEqual(truncations(), [
    {
      event: "notification-fanout-truncated",
      kind: "part-republished",
      cap: 200,
    },
  ]);
  assert.deepEqual(await queued(), []);
  // A second drain finds nothing and writes nothing.
  const entries = async () =>
    Number(
      (await db.query("SELECT count(*) FROM notification_entries")).rows[0]
        .count,
    );
  const written = await entries();
  assert.equal(written, NOTIFICATION_RECIPIENT_CAP);
  assert.deepEqual(
    await drainPartNotices(store, { logger: partNotices.logger }),
    {
      drained: 0,
      entries: 0,
      failed: 0,
    },
  );
  assert.equal(await entries(), written);

  // The trash commits one queue row and no entry; its drain never runs (the
  // server stopped), so the row is left for the daily job.
  await deletion.deleteDocument({
    actor: pat,
    documentId: part.id,
    ifMatch: await etagOf(part.id),
    requestId: randomUUID(),
  });
  assert.deepEqual(await queued(), ["part-withdrawn"]);
  assert.deepEqual(await recipients("part-withdrawn"), []);
  assert.ok(trashing.held.length >= 1);
  trashing.held.length = 0;

  // The daily job's drain writes the withdrawn entries, capped as well.
  assert.deepEqual(
    await drainPartNotices(store, {
      content: createContentCompatibility(),
      logger: partNotices.logger,
    }),
    { drained: 1, entries: NOTIFICATION_RECIPIENT_CAP, failed: 0 },
  );
  assert.deepEqual(
    await recipients("part-withdrawn"),
    owners.slice(0, NOTIFICATION_RECIPIENT_CAP),
  );
  assert.equal(truncations().length, 2);
  assert.deepEqual(await queued(), []);
  // A second run adds nothing.
  assert.deepEqual(
    await drainPartNotices(store, { logger: partNotices.logger }),
    {
      drained: 0,
      entries: 0,
      failed: 0,
    },
  );
  assert.equal(await entries(), 2 * NOTIFICATION_RECIPIENT_CAP);
});
