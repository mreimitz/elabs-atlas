import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { createInbox } from "../../server/managed/notification-services.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

/**
 * DG-143 step 9 on PostgreSQL: approving a part writes one
 * `override-source-changed` inbox entry for the owner of a using document
 * whose override (DG-138's revision_override_bases) was written against a
 * source text the new publication changed (rule 1: the new hash is not null
 * and differs from the recorded one; rule 2: it differs from the previous
 * publication's). Never for an override without a recorded source hash, a
 * change no override covers, an unchanged text, a text back to the recorded
 * one, the approver's own document, or when the content engine is missing;
 * the inbox withholds an entry whose document its owner can no longer read.
 * Needs the content engine (`pnpm build:managed`).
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
const hashOf = (text) => `sha256:${sha(Buffer.from(text, "utf8"))}`;

/** A part whose step `st-one` reads `step` and whose nodes describe themselves. */
const partText = ({ step = "Then", b = "Node B", c = null, story = true }) =>
  [
    'diagram: "1"',
    "title: Orders",
    "nodes:",
    "  - id: a",
    "    description: Node A",
    "  - id: b",
    `    description: ${b}`,
    ...(c === null ? [] : ["  - id: c", `    description: ${c}`]),
    "flows:",
    "  - a -> b",
    ...(story
      ? [
          "story:",
          "  steps:",
          "    - id: st-one",
          "      title: First",
          "      targets: [a]",
          `      text: ${step}`,
        ]
      : []),
    "",
  ].join("\n");

test("override source change entries on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_override_inbox_${randomUUID().replaceAll("-", "")}`;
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
  const evidence = new Map();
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
    evidence.set(subject.objectId, {
      ...actor,
      sessionId: undefined,
      sessionVersion: undefined,
    });
    return actor;
  }
  // Pat authors the parts, Dave approves; Ann and Cora own documents
  // overriding them.
  const ann = await employee("Ann"),
    pat = await employee("Pat"),
    dave = await employee("Dave"),
    cora = await employee("Cora");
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
  const contentCompatibility = createContentCompatibility();
  const content = createContentServices({
    ...settings,
    administratorEvidence,
    contentCompatibility,
    catalogCompatibility: createCatalogCompatibility(),
  });
  // As composition builds it: the content engine comes from the default.
  const review = createReviewServices({ ...settings, administratorEvidence });
  const inbox = createInbox({ ...settings, administratorEvidence, directory });
  assert.ok(
    await contentCompatibility.overrideEngine(),
    "the content engine is built",
  );

  const grant = (tx, folderId, actor, role) =>
    tx.grants.add({
      folderId,
      tenantId,
      principalType: "user",
      objectId: actor.objectId,
      role,
    });
  /** A restricted folder Pat and Dave own, with further grants. */
  const folder = (folderName, people) =>
    store.transaction(
      async (tx) => {
        const f = await tx.folders.create({
          name: folderName,
          ownerIds: [pat.id, dave.id],
          accessMode: "restricted",
          audit: { actorId: pat.id, action: "fixture", requestId: "r" },
        });
        for (const [actor, role] of [
          [pat, "folder-owner"],
          [dave, "folder-owner"],
          ...people,
        ])
          await grant(tx, f.id, actor, role);
        return f;
      },
      { policyMutation: true },
    );
  const parts = await folder("Parts", [
      [ann, "contributor"],
      [cora, "contributor"],
    ]),
    desk = await folder("Desk", [[ann, "contributor"]]),
    corner = await folder("Corner", [[cora, "contributor"]]);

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
  const create = async (actor, folderId, title, kind, text) =>
    (
      await content.create({
        actor,
        input: {
          folderId,
          title,
          kind,
          yaml: text,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value;
  const save = async (actor, id, text) =>
    content.save({
      actor,
      input: {
        expectedRevisionId: (await row(id)).head_revision_id,
        yaml: text,
        schemaVersion: "1",
        summary: "Save",
        ...((await row(id)).publication_id
          ? { reviewBasePublicationId: (await row(id)).publication_id }
          : {}),
      },
      documentId: id,
      ifMatch: await etagOf(id),
      requestId: randomUUID(),
    });
  /** `by` proposes `documentId`'s head in place, `services`' Dave approves; the publication id. */
  async function publish(documentId, services = review, by = pat) {
    const { head_revision_id: head, publication_id: expectedPublicationId } =
      await row(documentId);
    const proposal = await services.submit({
      actor: by,
      input: {
        targetDocumentId: documentId,
        submittedDocumentId: documentId,
        submittedRevisionId: head,
        expectedPublicationId,
        summary: "Share it.",
      },
      requestId: randomUUID(),
    });
    await services.approve({
      actor: dave,
      proposalId: proposal.id,
      input: {
        expectedPublicationId,
        submittedRevisionId: head,
        comment: "Approved.",
      },
      ifMatch: (
        await services.proposal({ actor: dave, proposalId: proposal.id })
      ).etag,
      idempotencyKey: randomUUID(),
      requestId: randomUUID(),
    });
    return (await row(documentId)).publication_id;
  }
  /** `who`'s stored entries for publication `pub`: `event:document id`, sorted. */
  const stored = async (who, pub) =>
    (
      await db.query(
        `SELECT event, document_id FROM notification_entries
          WHERE recipient_id=$1 AND publication_id=$2`,
        [who.id, pub],
      )
    ).rows
      .map((r) => `${r.event}:${r.document_id}`)
      .sort();
  const listed = async (who) =>
    (await inbox.list({ actor: who })).items.map(
      (e) => `${e.event}:${e.document.documentId}:${e.part.publicationNumber}`,
    );
  const bases = async (documentId) =>
    (
      await db.query(
        `SELECT o.directive, o.fragment, o.source_hash
           FROM revision_override_bases o JOIN documents d ON d.head_revision_id=o.revision_id
          WHERE d.id=$1 ORDER BY 1,2`,
        [documentId],
      )
    ).rows.map((r) => [r.directive, r.fragment, r.source_hash]);
  const overrides = (ref, containers) =>
    [
      "# Notes",
      "",
      ...containers.flatMap(([directive, fragment, body]) => [
        `:::${directive}{ref=${ref} ${fragment}}`,
        body,
        ":::",
        "",
      ]),
    ].join("\n");

  // The part, published once; the documents override it against
  // publication 1.
  const part = await create(pat, parts.id, "Orders", "diagram", partText({}));
  const ref = `ws/${part.id}`;
  const pub1 = await publish(part.id);
  const annDoc = await create(
    ann,
    desk.id,
    "Ann notes",
    "doc",
    overrides(ref, [
      ["story", "step=st-one", "My step text"],
      ["element", "node=a", "My node text"],
    ]),
  );
  // Node c does not exist yet: no source text, no recorded source hash.
  const annLoose = await create(
    ann,
    desk.id,
    "Ann loose",
    "doc",
    overrides(ref, [["element", "node=c", "My future node"]]),
  );
  const daveDoc = await create(
    dave,
    desk.id,
    "Dave notes",
    "doc",
    overrides(ref, [["story", "step=st-one", "Dave's step text"]]),
  );
  const coraDoc = await create(
    cora,
    corner.id,
    "Cora notes",
    "doc",
    overrides(ref, [["story", "step=st-one", "Cora's step text"]]),
  );

  await t.test("the documents record their override bases", async () => {
    assert.deepEqual(await bases(annDoc.id), [
      ["element", "a", hashOf("Node A")],
      ["story", "st-one", hashOf("Then")],
    ]);
    assert.deepEqual(await bases(annLoose.id), [["element", "c", null]]);
    assert.deepEqual(await bases(daveDoc.id), [
      ["story", "st-one", hashOf("Then")],
    ]);
    assert.deepEqual(await bases(coraDoc.id), [
      ["story", "st-one", hashOf("Then")],
    ]);
    // Publication 1 came before the documents: nobody has an entry yet.
    for (const who of [ann, dave, cora])
      assert.deepEqual(await stored(who, pub1), []);
  });

  let pub2;
  await t.test(
    "a publication that changes an overridden text writes one entry per document",
    async () => {
      await save(pat, part.id, partText({ step: "Now", c: "Node C" }));
      pub2 = await publish(part.id);
      assert.deepEqual(
        await stored(ann, pub2),
        [
          `override-source-changed:${annDoc.id}`,
          `part-republished:${annDoc.id}`,
          // Node c's text is new, but the override recorded no source hash.
          `part-republished:${annLoose.id}`,
        ].sort(),
      );
      assert.deepEqual(
        await stored(cora, pub2),
        [
          `override-source-changed:${coraDoc.id}`,
          `part-republished:${coraDoc.id}`,
        ].sort(),
      );
      // The approver's own document gets neither entry.
      assert.deepEqual(await stored(dave, pub2), []);
      assert.deepEqual(await stored(pat, pub2), []);
      // Listed under the same checks as part-republished, newest first.
      const ann2 = (await listed(ann)).filter((e) => e.endsWith(":2"));
      assert.deepEqual(ann2.slice(0, 1), [
        `override-source-changed:${annDoc.id}:2`,
      ]);
      assert.deepEqual(
        ann2.slice(1).sort(),
        [
          `part-republished:${annDoc.id}:2`,
          `part-republished:${annLoose.id}:2`,
        ].sort(),
      );
    },
  );

  await t.test(
    "an entry for a document its owner can no longer read is withheld",
    async () => {
      assert.deepEqual((await listed(cora)).sort(), [
        `override-source-changed:${coraDoc.id}:2`,
        `part-republished:${coraDoc.id}:2`,
      ]);
      await db.query(
        "DELETE FROM folder_grants WHERE folder_id=$1 AND object_id=$2",
        [corner.id, cora.objectId],
      );
      await db.query("UPDATE policy_state SET epoch=epoch+1");
      assert.deepEqual(await listed(cora), []);
      assert.deepEqual(await inbox.unread({ actor: cora }), {
        unread: 0,
        more: false,
      });
      assert.equal((await stored(cora, pub2)).length, 2, "still stored");
    },
  );

  await t.test(
    "a publication that leaves the overridden text unchanged writes none",
    async () => {
      // Only node b changes: no override covers it, and step st-one still
      // reads "Now", as in publication 2 (rule 2).
      await save(pat, part.id, partText({ step: "Now", b: "Node B2", c: "C" }));
      const pub3 = await publish(part.id);
      assert.deepEqual(
        await stored(ann, pub3),
        [
          `part-republished:${annDoc.id}`,
          `part-republished:${annLoose.id}`,
        ].sort(),
      );
    },
  );

  await t.test(
    "a text back to the one the override was written against writes none",
    async () => {
      // Step st-one reads "Then" again: it differs from publication 3 but
      // equals the recorded source (rule 1).
      await save(
        pat,
        part.id,
        partText({ step: "Then", b: "Node B2", c: "C" }),
      );
      const pub4 = await publish(part.id);
      assert.deepEqual(
        await stored(ann, pub4),
        [
          `part-republished:${annDoc.id}`,
          `part-republished:${annLoose.id}`,
        ].sort(),
      );
    },
  );

  await t.test(
    "a publication without the overridden step writes none",
    async () => {
      // The step is gone: no new source hash (rule 1).
      await save(
        pat,
        part.id,
        partText({ story: false, b: "Node B2", c: "C" }),
      );
      const pub5 = await publish(part.id);
      assert.deepEqual(
        await stored(ann, pub5),
        [
          `part-republished:${annDoc.id}`,
          `part-republished:${annLoose.id}`,
        ].sort(),
      );
    },
  );

  // A second part, overridden before its first publication.
  const fresh = await create(pat, parts.id, "Fresh", "diagram", partText({}));
  const freshDoc = await create(
    ann,
    desk.id,
    "Ann fresh",
    "doc",
    overrides(`ws/${fresh.id}`, [["story", "step=st-one", "Early text"]]),
  );

  await t.test(
    "a first publication that changes the overridden text writes one",
    async () => {
      assert.deepEqual(await bases(freshDoc.id), [
        ["story", "st-one", hashOf("Then")],
      ]);
      await save(pat, fresh.id, partText({ step: "First words" }));
      const first = await publish(fresh.id);
      assert.deepEqual(
        await stored(ann, first),
        [
          `override-source-changed:${freshDoc.id}`,
          `part-republished:${freshDoc.id}`,
        ].sort(),
      );
    },
  );

  await t.test(
    "without a content engine the approval succeeds and writes none",
    async () => {
      const blind = createReviewServices({
        ...settings,
        administratorEvidence,
        contentCompatibility: {
          ...contentCompatibility,
          overrideEngine: async () => {
            throw new Error("content engine missing");
          },
        },
      });
      await save(pat, fresh.id, partText({ step: "Second words" }));
      const second = await publish(fresh.id, blind);
      assert.ok(second, "approved");
      assert.deepEqual(await stored(ann, second), [
        `part-republished:${freshDoc.id}`,
      ]);
    },
  );

  await t.test(
    "a published using document whose head dropped the override gets one entry",
    async () => {
      const third = await create(
        pat,
        parts.id,
        "Third",
        "diagram",
        partText({}),
      );
      const thirdRef = `ws/${third.id}`;
      const thirdPub1 = await publish(third.id);
      const shared = await create(
        ann,
        desk.id,
        "Ann shared",
        "doc",
        overrides(thirdRef, [["story", "step=st-one", "Shared step text"]]),
      );
      const sharedPub = await publish(shared.id, review, ann);
      assert.ok(sharedPub, "the using document is published");
      // The head keeps the part as a plain embed, without the override.
      await save(ann, shared.id, `# Notes\n\n::diagram{ref=${thirdRef}}\n`);
      const publicationRows = (
        await db.query(
          `SELECT o.directive, o.fragment, o.source_hash
             FROM revision_override_bases o
             JOIN publications p ON p.revision_id=o.revision_id
            WHERE p.id=$1`,
          [sharedPub],
        )
      ).rows.map((r) => [r.directive, r.fragment, r.source_hash]);
      assert.deepEqual(publicationRows, [["story", "st-one", hashOf("Then")]]);
      assert.deepEqual(await bases(shared.id), [], "the head has no override");
      assert.deepEqual(await stored(ann, thirdPub1), []);
      await save(pat, third.id, partText({ step: "Third words" }));
      const thirdPub2 = await publish(third.id);
      assert.deepEqual(
        await stored(ann, thirdPub2),
        [
          `override-source-changed:${shared.id}`,
          `part-republished:${shared.id}`,
        ].sort(),
      );
    },
  );
});
