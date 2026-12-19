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
  createInbox,
  drainPartNotices,
  sendChangeDigests,
} from "../../server/managed/notification-services.mjs";
import { createMail } from "../../server/managed/mail.mjs";
import {
  PART_CHANGE_DIGEST_SUBJECT,
  PART_UPDATED_EMAIL_SUBJECT,
  PART_WITHDRAWN_EMAIL_SUBJECT,
} from "../../server/managed/atlas-email.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

/**
 * DG-150 S2 on PostgreSQL: the change email. A person chooses off (the
 * default), each or daily in their notification settings. A drained part
 * change emails each recipient who chose `each` once, from the system
 * sender, with counts and a link only; the daily job `change-digest` claims
 * each person due a summary once, even when two runs race, and sends one
 * summary of what changed since the last. An ineligible person gets none,
 * and without system mail nothing is sent and the settings say so. The SMTP
 * transport is the mail port's recording seam: nothing leaves the machine.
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
const ORIGIN = "https://atlas.example.invalid";
// Names no email may carry: the inbox checks access at read time, an email
// cannot.
const PART_TITLE = "Zebra Gateway";
const DOCUMENT_TITLE = "Quiet Harbour Plan";
const partYaml = (title) =>
  `diagram: "1"\ntitle: ${title}\ncomponent:\n  description: ""\nnodes:\n  - id: x\n`;

/** `store`, with the work a transaction runs after its commit held back. */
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

test("part changes reach the people who chose email, once", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_change_email_${randomUUID().replaceAll("-", "")}`;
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

  // The mail port over the SMTP adapter's recording transport.
  const addresses = new Map();
  const handed = [];
  const directory = {
    member: async (objectId) =>
      addresses.has(objectId)
        ? { status: "member", objectId, address: addresses.get(objectId) }
        : { status: "unknown" },
  };
  const mail = createMail({
    config: {
      adapter: "smtp",
      smtp: { host: "smtp.example.invalid", from: "atlas@example.invalid" },
    },
    identityKind: "development",
    directory,
    smtpTransport: () => ({
      sendMail: async (message) => {
        handed.push(message);
      },
      verify: async () => true,
    }),
  });
  assert.equal(mail.capabilities.sendAsSystem, true);
  const noMail = createMail({
    config: { adapter: "none" },
    identityKind: "development",
  });
  assert.equal(noMail.capabilities.sendAsSystem, false);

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
    addresses.set(
      subject.objectId.toLowerCase(),
      `${displayName.toLowerCase()}@example.invalid`,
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
  // Pat authors the parts, Dave approves. Ann and Eve chose each change,
  // Bob and Fay one a day, Cy nothing.
  const pat = await employee("Pat"),
    dave = await employee("Dave"),
    ann = await employee("Ann"),
    bob = await employee("Bob"),
    cy = await employee("Cy"),
    eve = await employee("Eve"),
    fay = await employee("Fay");
  const administratorEvidence = createGroupAdministratorEvidence({
    tenantId,
    groupObjectId: randomUUID(),
  });
  const settings = { store, tenantId, clock: Date.now };
  const compatibility = {
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
  };
  const content = createContentServices({
    ...settings,
    administratorEvidence,
    ...compatibility,
  });
  const logged = [];
  const logger = (event) => logged.push(event);
  const approving = holding(store);
  const review = createReviewServices({
    ...settings,
    store: approving.store,
    administratorEvidence,
    partNotices: { logger, mail, origin: ORIGIN },
  });
  const deletion = createDeletionServices({
    ...settings,
    partNotices: { logger, mail, origin: ORIGIN },
  });
  const inbox = createInbox({
    ...settings,
    administratorEvidence,
    ...compatibility,
    mail,
    changeEmailOrigin: ORIGIN,
  });
  const inboxWithoutMail = createInbox({
    ...settings,
    administratorEvidence,
    ...compatibility,
    mail: noMail,
    changeEmailOrigin: ORIGIN,
  });

  // The settings: off by default, and whether this server can send.
  assert.deepEqual(await inbox.settings({ actor: ann }), {
    offEvents: [],
    email: "off",
    emailAvailable: true,
  });
  assert.deepEqual(await inboxWithoutMail.settings({ actor: ann }), {
    offEvents: [],
    email: "off",
    emailAvailable: false,
  });
  const choose = (actor, email) =>
    inbox.setSettings({ actor, offEvents: [], email });
  for (const actor of [ann, eve])
    assert.equal((await choose(actor, "each")).email, "each");
  await choose(bob, "daily");
  await choose(fay, "daily");
  const digestThrough = async (actor) =>
    (
      await db.query(
        "SELECT digest_through FROM notification_settings WHERE subject_id=$1",
        [actor.id],
      )
    ).rows[0]?.digest_through ?? null;
  // Choosing daily starts the period; choosing it again, or changing only
  // the switches, keeps it.
  const started = await digestThrough(bob);
  assert.ok(started instanceof Date);
  assert.equal(await digestThrough(ann), null);
  await choose(bob, "daily");
  assert.deepEqual(
    await inbox.setSettings({
      actor: bob,
      offEvents: ["comment-new"],
    }),
    { offEvents: ["comment-new"], email: "daily", emailAvailable: true },
  );
  assert.equal((await digestThrough(bob)).getTime(), started.getTime());
  // A choice is kept without system mail, to apply once mail is configured.
  assert.deepEqual(
    await inboxWithoutMail.setSettings({ actor: cy, offEvents: [] }),
    { offEvents: [], email: "off", emailAvailable: false },
  );
  await assert.rejects(
    async () =>
      inbox.setSettings({ actor: cy, offEvents: [], email: "weekly" }),
    { name: "StoreError", code: "invalid-input" },
  );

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
        ...[ann, bob, cy, eve, fay].map((p) => [p, "contributor"]),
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
  const approve = async (part) => {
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
    // The drain after the commit is held: the test drains itself.
    approving.held.length = 0;
  };

  const quiet = await create(pat, "Quiet part", "component", partYaml("Q"));
  const part = await create(pat, PART_TITLE, "component", partYaml("Z"));
  // Ann uses the part in two documents, everyone else in one.
  for (const [actor, copies] of [
    [ann, 2],
    [bob, 1],
    [cy, 1],
    [eve, 1],
    [fay, 1],
  ])
    for (let i = 0; i < copies; i++)
      await create(
        actor,
        DOCUMENT_TITLE,
        "doc",
        `# ${DOCUMENT_TITLE}\n\n::diagram{ref=ws/${quiet.id}}\n\n::diagram{ref=ws/${part.id}}\n`,
      );
  // Eve then loses eligibility: her entries are written, no email goes.
  await db.query(
    "UPDATE subjects SET eligibility_revoked_at=clock_timestamp() WHERE id=$1",
    [eve.id],
  );

  // Without system mail a drain writes the entries and sends nothing.
  await approve(quiet);
  assert.deepEqual(
    await drainPartNotices(store, {
      logger,
      mail: noMail,
      origin: ORIGIN,
      waitForMail: true,
    }),
    { drained: 1, entries: 6, failed: 0 },
  );
  assert.equal(handed.length, 0);

  // With it, each person who chose `each` and is eligible gets one email.
  await approve(part);
  assert.deepEqual(
    await drainPartNotices(store, {
      logger,
      mail,
      origin: ORIGIN,
      waitForMail: true,
    }),
    { drained: 1, entries: 6, failed: 0, emailed: 1, emailFailed: 0 },
  );
  assert.equal(handed.length, 1);
  const [updated] = handed;
  assert.equal(updated.to, "ann@example.invalid");
  assert.equal(updated.subject, PART_UPDATED_EMAIL_SUBJECT);
  // What a reader sees: the subject and both bodies (not the logo bytes).
  const words = (message) =>
    `${message.subject}\n${message.html}\n${message.text ?? ""}`;
  assert.match(words(updated), /2 of your documents/);
  assert.ok(words(updated).includes(ORIGIN));
  assert.ok(!words(updated).includes(PART_TITLE));
  assert.ok(!words(updated).includes(DOCUMENT_TITLE));
  assert.deepEqual(
    logged.filter((e) => e.event === "part-change-email"),
    [{ event: "part-change-email", sent: 1, failed: 0 }],
  );
  // A second drain finds nothing and sends nothing.
  assert.deepEqual(
    await drainPartNotices(store, {
      logger,
      mail,
      origin: ORIGIN,
      waitForMail: true,
    }),
    { drained: 0, entries: 0, failed: 0 },
  );
  assert.equal(handed.length, 1);

  // The daily summary: Bob's period began two days ago, Fay's just now
  // (not due yet), Cy chose none.
  await db.query(
    "UPDATE notification_settings SET digest_through=now()-interval '2 days' WHERE subject_id=$1",
    [bob.id],
  );
  assert.deepEqual(
    await sendChangeDigests(store, { mail: noMail, origin: ORIGIN, logger }),
    { claimed: 0, emailed: 0, emailFailed: 0 },
  );
  const at = new Date();
  assert.deepEqual(
    await sendChangeDigests(store, { mail, origin: ORIGIN, logger, now: at }),
    { claimed: 1, emailed: 1, emailFailed: 0 },
  );
  assert.equal(handed.length, 2);
  const digest = handed[1];
  assert.equal(digest.to, "bob@example.invalid");
  assert.equal(digest.subject, PART_CHANGE_DIGEST_SUBJECT);
  assert.match(words(digest), /2 parts/);
  assert.match(words(digest), /one of your documents/);
  assert.ok(!words(digest).includes(PART_TITLE));
  assert.ok(!words(digest).includes(DOCUMENT_TITLE));
  assert.equal((await digestThrough(bob)).getTime(), at.getTime());
  // The same day again: nobody is due.
  assert.deepEqual(
    await sendChangeDigests(store, { mail, origin: ORIGIN, logger }),
    { claimed: 0, emailed: 0, emailFailed: 0 },
  );
  // Two runs racing claim Bob once: one summary, not two.
  await db.query(
    "UPDATE notification_settings SET digest_through=now()-interval '2 days' WHERE subject_id=$1",
    [bob.id],
  );
  const raced = await Promise.all([
    sendChangeDigests(store, { mail, origin: ORIGIN, logger }),
    sendChangeDigests(store, { mail, origin: ORIGIN, logger }),
  ]);
  assert.equal(raced[0].claimed + raced[1].claimed, 1);
  assert.equal(handed.length, 3);
  assert.equal(handed[2].to, "bob@example.invalid");

  // A trash drains right after its commit and mails in the background.
  await deletion.deleteDocument({
    actor: pat,
    documentId: part.id,
    ifMatch: aggregateEtag({
      tenantId,
      kind: "document",
      id: part.id,
      version: (await row(part.id)).version,
    }),
    requestId: randomUUID(),
  });
  for (let i = 0; i < 100 && handed.length < 4; i++)
    await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(handed.length, 4);
  assert.equal(handed[3].to, "ann@example.invalid");
  assert.equal(handed[3].subject, PART_WITHDRAWN_EMAIL_SUBJECT);
  assert.ok(!words(handed[3]).includes(PART_TITLE));
});
