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
import {
  acceptedSummary,
  createCommentServices,
} from "../../server/managed/comment-services.mjs";
// Registers the DG-204 lock revision hook, as the composition does.
import "../../server/managed/lock-services.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

/**
 * DG-209 on PostgreSQL: suggestions on a Markdown document. A reader
 * suggests on the publication they read; the owner's Accept saves the
 * replaced words as a new revision by the owner, summarised "Accepted
 * suggestion by <reader>", and resolves the thread with that revision, in one
 * transaction. Accept of words no longer in the draft is `suggestion-stale`
 * and changes nothing; a reader cannot accept; Reject with a note resolves
 * and leaves the draft as it is; Accept while another person holds the live
 * lock is `locked` and changes nothing. A suggestion is refused on words that
 * cross markup (owner decision 2026-10-27), on a diagram, and without a
 * patch.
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
const refused = (code) => (error) => {
  assert.equal(error?.name, "StoreError", String(error));
  assert.equal(error.code, code);
  return true;
};

test("DG-209 comment suggestions on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_suggestions_${randomUUID().replaceAll("-", "")}`;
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
  // Pat and Dave own the folder; Eve reads it.
  const pat = await employee("Pat"),
    dave = await employee("Dave"),
    eve = await employee("Eve");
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
  const review = createReviewServices({ ...settings, administratorEvidence });
  const comments = createCommentServices({
    ...settings,
    administratorEvidence,
    ...compatibility,
    contentServices: content,
  });
  const desk = await store.transaction(
    async (tx) => {
      const f = await tx.folders.create({
        name: "Desk",
        ownerIds: [pat.id, dave.id],
        accessMode: "restricted",
        audit: { actorId: pat.id, action: "fixture", requestId: "r" },
      });
      for (const [actor, role] of [
        [pat, "folder-owner"],
        [dave, "folder-owner"],
        [eve, "reader"],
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
  const create = async (title, kind, text) =>
    (
      await content.create({
        actor: pat,
        input: {
          folderId: desk.id,
          title,
          kind,
          yaml: text,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value;
  const save = async (id, text) =>
    content.save({
      actor: pat,
      input: {
        expectedRevisionId: (await row(id)).head_revision_id,
        yaml: text,
        schemaVersion: "1",
        summary: "Save",
        reviewBasePublicationId: (await row(id)).publication_id,
      },
      documentId: id,
      ifMatch: await etagOf(id),
      requestId: randomUUID(),
    });
  async function publish(documentId) {
    const { head_revision_id: head, publication_id: expectedPublicationId } =
      await row(documentId);
    const proposal = await review.submit({
      actor: pat,
      input: {
        targetDocumentId: documentId,
        submittedDocumentId: documentId,
        submittedRevisionId: head,
        expectedPublicationId,
        summary: "Share it.",
      },
      requestId: randomUUID(),
    });
    await review.approve({
      actor: dave,
      proposalId: proposal.id,
      input: {
        expectedPublicationId,
        submittedRevisionId: head,
        comment: "Approved.",
      },
      ifMatch: (await review.proposal({ actor: dave, proposalId: proposal.id }))
        .etag,
      idempotencyKey: randomUUID(),
      requestId: randomUUID(),
    });
    return (await row(documentId)).publication_id;
  }

  const MARKDOWN = [
    "# Regions {#regions}",
    "",
    "We serve four regions from one hub. The *main* office stays.",
    "",
    "## Plans {#plans}",
    "",
    "Next year we add a [new site](https://example.com/site) and grow.",
    "",
  ].join("\n");
  const doc = await create("Plan", "doc", MARKDOWN);
  await publish(doc.id);
  const diagram = await create(
    "Flow",
    "diagram",
    'diagram: "1"\ntitle: Flow\nkind: architecture\nnodes:\n  - id: a\n',
  );

  const suggest = (actor, quote, replacement, extra = {}) =>
    comments.createThread({
      actor,
      documentId: extra.documentId ?? doc.id,
      requestId: randomUUID(),
      anchor: extra.anchor ?? { kind: "text", blockId: "regions", quote },
      body: extra.body ?? "Suggested change.",
      mode: "suggestion",
      patch: { replacement },
    });
  const accept = (actor, threadId) =>
    comments.acceptSuggestion({ actor, threadId, requestId: randomUUID() });
  const reject = (actor, threadId, note) =>
    comments.rejectSuggestion({
      actor,
      threadId,
      requestId: randomUUID(),
      ...(note === undefined ? {} : { note }),
    });
  const headText = async () =>
    (
      await db.query(
        "SELECT convert_from(r.source_bytes, 'UTF8') AS text, r.id, r.actor_id, r.summary FROM documents d JOIN revisions r ON r.id = d.head_revision_id WHERE d.id=$1",
        [doc.id],
      )
    ).rows[0];
  const stored = async (id) =>
    (
      await db.query(
        "SELECT status, mode, patch, resolved_by, resolved_note, resolved_revision_id FROM comment_threads WHERE id=$1",
        [id],
      )
    ).rows[0];

  // Refused: words across markup, a block anchor, a diagram, no patch, a
  // patch on a comment, the same words, and a line break.
  for (const attempt of [
    () => suggest(eve, "The main office", "The head office"),
    () =>
      suggest(eve, "a new site", "two new sites", {
        anchor: { kind: "text", blockId: "plans", quote: "a new site" },
      }),
    () =>
      suggest(eve, "", "Other", {
        anchor: { kind: "block", blockId: "regions" },
      }),
    () =>
      suggest(pat, "", "b", {
        documentId: diagram.id,
        anchor: { kind: "element", elementId: "a" },
      }),
    () => suggest(eve, "four regions", "four regions"),
    () => suggest(eve, "four regions", "five\nregions"),
    () =>
      comments.createThread({
        actor: eve,
        documentId: doc.id,
        requestId: randomUUID(),
        anchor: { kind: "text", blockId: "regions", quote: "four regions" },
        body: "No patch.",
        mode: "suggestion",
      }),
    () =>
      comments.createThread({
        actor: eve,
        documentId: doc.id,
        requestId: randomUUID(),
        anchor: { kind: "text", blockId: "regions", quote: "four regions" },
        body: "A comment.",
        patch: { replacement: "five regions" },
      }),
  ])
    await assert.rejects(attempt(), refused("invalid-input"));

  // A quote wholly inside formatting or a link's text is plain words.
  const inside = (await suggest(eve, "main", "head")).thread;
  assert.equal(inside.patch.replacement, "head");

  // Eve suggests on the publication she reads; the patch is the anchor's
  // passage and her words.
  const created = await suggest(eve, "four regions", "five regions");
  const five = created.thread;
  assert.equal(five.mode, "suggestion");
  assert.deepEqual(five.patch, {
    blockId: "regions",
    quote: "four regions",
    replacement: "five regions",
  });
  assert.equal(five.publicationNumber, 1);

  // A reader cannot accept, and a comment thread is no suggestion.
  const before = await headText();
  await assert.rejects(accept(eve, five.id), refused("forbidden"));
  const plain = (
    await comments.createThread({
      actor: eve,
      documentId: doc.id,
      requestId: randomUUID(),
      anchor: { kind: "text", blockId: "regions", quote: "one hub" },
      body: "Just a note.",
    })
  ).thread;
  await assert.rejects(accept(pat, plain.id), refused("invalid-input"));
  await assert.rejects(reject(pat, plain.id), refused("invalid-input"));
  assert.deepEqual(await headText(), before);

  // Another person's live lock refuses the save, and nothing changes.
  await db.query(
    "INSERT INTO editing_locks (document_id, holder_id, acquired_at, heartbeat_at, expires_at) VALUES ($1,$2,now(),now(),now() + interval '2 minutes')",
    [doc.id, dave.id],
  );
  await assert.rejects(accept(pat, five.id), (error) => {
    refused("locked")(error);
    assert.equal(error.holderName, "Dave");
    return true;
  });
  assert.deepEqual(await headText(), before);
  assert.equal((await stored(five.id)).status, "open");
  await db.query("DELETE FROM editing_locks WHERE document_id=$1", [doc.id]);

  // DG-339: what an accept or reject commits to the outbox, after `from`.
  const outboxHead = async () =>
    (
      await db.query(
        "SELECT coalesce(max(sequence),0)::text AS s FROM event_outbox",
      )
    ).rows[0].s;
  const notices = async (from) =>
    (
      await db.query(
        "SELECT type, resource_id FROM event_outbox WHERE sequence>$1 ORDER BY sequence",
        [from],
      )
    ).rows;

  // Pat accepts: one revision by Pat with Eve's words, and the thread
  // resolved with it.
  let mark = await outboxHead();
  const accepted = await accept(pat, five.id);
  assert.deepEqual(
    (await notices(mark)).filter((r) => r.type === "comment.changed"),
    [{ type: "comment.changed", resource_id: doc.id }],
    "an accept announces the document's comments once",
  );
  const after = await headText();
  assert.equal(after.text, MARKDOWN.replace("four regions", "five regions"));
  assert.equal(after.actor_id, pat.id);
  assert.equal(after.summary, acceptedSummary("Eve"));
  assert.equal(after.summary, "Accepted suggestion by Eve");
  assert.equal(accepted.revisionId, after.id);
  assert.equal(accepted.thread.status, "resolved");
  assert.equal(accepted.thread.resolvedBy, pat.id);
  const resolved = await stored(five.id);
  assert.equal(resolved.status, "resolved");
  assert.equal(resolved.resolved_revision_id, after.id);
  assert.deepEqual(
    (
      await db.query(
        "SELECT details FROM audit WHERE action='comment.suggestion.accept'",
      )
    ).rows.map((r) => r.details),
    [{ threadId: five.id, revisionId: after.id }],
  );
  // Accepting it again is a conflict.
  await assert.rejects(accept(pat, five.id), refused("conflict"));

  // Words the draft no longer has: suggestion-stale, nothing changes.
  const hub = (await suggest(eve, "one hub", "two hubs")).thread;
  await save(doc.id, after.text.replace("from one hub", "from a single hub"));
  const edited = await headText();
  await assert.rejects(accept(pat, hub.id), refused("suggestion-stale"));
  assert.deepEqual(await headText(), edited);
  assert.equal((await stored(hub.id)).status, "open");

  // Reject with a note: resolved, the draft as it was.
  mark = await outboxHead();
  const rejected = await reject(dave, hub.id, "We keep one hub.");
  assert.deepEqual(
    await notices(mark),
    [{ type: "comment.changed", resource_id: doc.id }],
    "a reject changes no document, only its comments",
  );
  assert.equal(rejected.thread.status, "resolved");
  const note = await stored(hub.id);
  assert.equal(note.resolved_note, "We keep one hub.");
  assert.equal(note.resolved_by, dave.id);
  assert.deepEqual(await headText(), edited);
  await assert.rejects(reject(dave, hub.id), refused("conflict"));
  await assert.rejects(accept(pat, hub.id), refused("conflict"));

  await t.test(
    "DG-408: an accepted suggestion stores every heading with its id",
    async () => {
      const text = [
        "# Notes {#notes}",
        "",
        "We ship four parts.",
        "",
        "## Later",
        "",
        "More parts.",
        "",
      ].join("\n");
      const notes = await create("Notes", "doc", text);
      // A head stored before DG-317 gave every heading an id: an internal save that adds
      // none, so the draft's "Later" has no id.
      const handle = await content.preparedCommands.prepareSave({
        actor: pat,
        documentId: notes.id,
        input: {
          expectedRevisionId: (await row(notes.id)).head_revision_id,
          yaml: text,
          schemaVersion: "1",
          summary: "Before ids",
        },
        ifMatch: await etagOf(notes.id),
        requestId: randomUUID(),
      });
      await store.transaction(
        (tx) =>
          content.preparedCommands.execute(tx, {
            actor: pat,
            prepared: handle,
          }),
        {
          policyMutation:
            content.preparedCommands.requiresPolicyMutation(handle),
        },
      );
      const textOf = async () =>
        (
          await db.query(
            "SELECT convert_from(r.source_bytes, 'UTF8') AS text FROM documents d JOIN revisions r ON r.id = d.head_revision_id WHERE d.id=$1",
            [notes.id],
          )
        ).rows[0].text;
      assert.equal(await textOf(), text);
      await publish(notes.id);
      const thread = (
        await suggest(eve, "four parts", "five parts", {
          documentId: notes.id,
          anchor: { kind: "text", blockId: "notes", quote: "four parts" },
        })
      ).thread;
      await accept(pat, thread.id);
      const sent = text.replace("four parts", "five parts"),
        stored = await textOf();
      const ids = [...stored.matchAll(/^## Later \{#(s-[a-z0-9]{3,8})\}$/gm)];
      assert.equal(ids.length, 1, stored);
      assert.equal(stored.replace(` {#${ids[0][1]}}`, ""), sent);
    },
  );
});
