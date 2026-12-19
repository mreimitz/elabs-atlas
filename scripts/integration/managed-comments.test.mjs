import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { crc32, deflateSync } from "node:zlib";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { createAdminServices } from "../../server/managed/admin-services.mjs";
import { createCommentServices } from "../../server/managed/comment-services.mjs";
import { createTableRowServices } from "../../server/managed/table-row-services.mjs";
import { createCommentSearch } from "../../server/managed/comment-search.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { createEventServices } from "../../server/managed/event-services.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { validateImageUpload } from "../../server/managed/asset-validation.mjs";
import { compileRoutes } from "../../server/managed/routes/table.mjs";
import {
  commentRoutes,
  commentsAdapter,
} from "../../server/managed/routes/comments.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";

/**
 * DG-203 on PostgreSQL: comment threads, entries and participants. A Reader
 * comments on the publication and replies; a person without read access gets
 * the document-read refusal (not-found) everywhere; resolve and reopen follow
 * the author/owner/folder-editor rule; bodies, pictures and mentions are
 * bounded; the edit window and owner deletion; element threads are orphaned
 * in the saving transaction and re-attached; draft threads stay with draft
 * readers and v1 threads reach v2 readers; a suspended author's thread stays
 * readable and resolvable; revisions never change; HTTP entries store `via`
 * null; "my comments" lists owned and taken-part threads only; the marker
 * colour is assigned once in order of first comment. DG-238: a reader's
 * copy of a re-attached thread follows a new publication that has its
 * element, and stays put on one that lacks it.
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
const diagram = (nodes) =>
  `diagram: "1"\ntitle: Shop\nkind: architecture\nnodes:\n${nodes
    .map((id) => `  - id: ${id}\n`)
    .join("")}flows:\n  - ${nodes[0]} -> ${nodes.at(-1)}\n`;
function pngChunk(type, data = Buffer.alloc(0)) {
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, "latin1");
  data.copy(chunk, 8);
  chunk.writeUInt32BE(
    crc32(chunk.subarray(4, 8 + data.length)),
    8 + data.length,
  );
  return chunk;
}
/** A well-formed one-pixel PNG, padded by an ancillary chunk of `pad` bytes. */
function png(pad = 0) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(1, 0);
  header.writeUInt32BE(1, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", header),
    ...(pad ? [pngChunk("tEXt", Buffer.alloc(pad, 0x61))] : []),
    pngChunk("IDAT", deflateSync(Buffer.from([0, 255, 0, 0, 255]))),
    pngChunk("IEND"),
  ]);
}
const refused = (code) => (error) => {
  assert.equal(error?.name, "StoreError", String(error));
  assert.equal(error.code, code);
  return true;
};

test("comments core on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_comments_${randomUUID().replaceAll("-", "")}`;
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
  async function employee(displayName, groupIds = []) {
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
      groupIds,
      verifiedAt: now - 1,
      expiresAt: now + 600000,
      writableUntil: now + 600000,
      identityVersion: "1",
      sessionId: session.id,
      sessionVersion: String(session.version),
    };
    return actor;
  }
  // Pat and Dave own the folder, Ann edits it, Eve and Bea read it, Out has
  // no access at all.
  const pat = await employee("Pat"),
    dave = await employee("Dave"),
    ann = await employee("Ann"),
    eve = await employee("Eve"),
    bea = await employee("Bea"),
    out = await employee("Out");
  // Gail administers Atlas (the administrator group); she suspends Eve
  // through the administration service at the end.
  const adminGroup = randomUUID();
  const gail = await employee("Gail", [adminGroup]);
  const administratorEvidence = createGroupAdministratorEvidence({
    tenantId,
    groupObjectId: adminGroup,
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
        [ann, "contributor"],
        [eve, "reader"],
        [bea, "reader"],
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
  const save = async (actor, id, text, schemaVersion = "1") =>
    content.save({
      actor,
      input: {
        expectedRevisionId: (await row(id)).head_revision_id,
        yaml: text,
        schemaVersion,
        summary: "Save",
        reviewBasePublicationId: (await row(id)).publication_id,
      },
      documentId: id,
      ifMatch: aggregateEtag({
        tenantId,
        kind: "document",
        id,
        version: (await row(id)).version,
      }),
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
  const doc = (
    await content.create({
      actor: pat,
      input: {
        folderId: desk.id,
        title: "Shop",
        kind: "diagram",
        yaml: diagram(["a", "b"]),
        schemaVersion: "1",
        dependencySelections: [],
      },
      requestId: randomUUID(),
    })
  ).value;
  const v1 = await publish(doc.id);
  const revisionHashes = async () =>
    Object.fromEntries(
      (
        await db.query(
          "SELECT id, md5(source_bytes) AS h FROM revisions ORDER BY id",
        )
      ).rows.map((r) => [r.id, r.h]),
    );
  const before = await revisionHashes();
  const create = (actor, anchor, body = "Looks off.", extra = {}) =>
    comments.createThread({
      actor,
      documentId: doc.id,
      requestId: randomUUID(),
      anchor,
      body,
      ...extra,
    });

  // DG-339: each comment write commits one `comment.changed` change notice
  // naming only the document (no thread, entry or text), with its request ID.
  const outboxHead = async () =>
    (
      await db.query(
        "SELECT coalesce(max(sequence),0)::text AS s FROM event_outbox",
      )
    ).rows[0].s;
  const commentNotices = async (from) =>
    (
      await db.query(
        "SELECT resource_id, request_id FROM event_outbox WHERE type='comment.changed' AND sequence>$1 ORDER BY sequence",
        [from],
      )
    ).rows;

  // A Reader comments on a node of the publication and replies; the first
  // comment gives Eve the first marker colour.
  // A published diagram is no design: its publication says nothing more.
  assert.equal(
    (
      await db.query(
        "SELECT count(*)::int AS n FROM event_outbox WHERE type='design.changed'",
      )
    ).rows[0].n,
    0,
  );
  let mark = await outboxHead();
  const eveThread = await create(eve, { kind: "element", elementId: "a" });
  assert.deepEqual(
    (await commentNotices(mark)).map((r) => r.resource_id),
    [doc.id],
    "a new thread announces its document once",
  );
  assert.equal(eveThread.thread.publicationId, v1);
  assert.equal(eveThread.thread.author.markerColor, 0);
  assert.equal(eveThread.entries[0].author.displayName, "Eve");
  mark = await outboxHead();
  const replyRequest = randomUUID();
  await comments.reply({
    actor: eve,
    threadId: eveThread.thread.id,
    requestId: replyRequest,
    body: "Still off.",
  });
  assert.deepEqual(await commentNotices(mark), [
    { resource_id: doc.id, request_id: replyRequest },
  ]);
  // A flow is an element too (its derived id).
  const flowThread = await create(bea, { kind: "element", elementId: "a->b" });
  assert.equal(flowThread.thread.author.markerColor, 1, "next person");
  await assert.rejects(
    create(bea, { kind: "element", elementId: "zz" }),
    refused("invalid-input"),
  );
  // Pat's draft thread: the third person, the next colour.
  // DG-339: the head is still the published v1, so Eve, a Reader, may read
  // the head, yet she sees only publication threads: Pat's draft thread
  // must not reach her as a comment.changed notice. Pat gets it.
  assert.equal(
    (
      await db.query(
        "SELECT d.head_revision_id = p.revision_id AS same FROM documents d JOIN publications p ON p.id = d.publication_id WHERE d.id=$1",
        [doc.id],
      )
    ).rows[0]?.same,
    true,
    "the head is the published revision",
  );
  const events = createEventServices({ store, tenantId });
  mark = await outboxHead();
  const draft = await create(pat, { kind: "element", elementId: "b" });
  assert.equal(draft.thread.publicationId, null);
  assert.equal(draft.thread.author.markerColor, 2);
  // A control notice Eve may read: the head itself changed.
  await store.transaction((tx) =>
    tx.outbox.enqueue({
      type: "document.changed",
      resourceId: doc.id,
      requestId: randomUUID(),
    }),
  );
  const seen = async (actor) =>
    (await events.listVisible({ actor, after: mark, limit: 100 })).items.map(
      (e) => [e.type, e.resourceId],
    );
  assert.deepEqual(
    await seen(eve),
    [["document.changed", doc.id]],
    "a Reader of the published head gets no notice of a draft thread",
  );
  assert.deepEqual(await seen(pat), [
    ["comment.changed", doc.id],
    ["document.changed", doc.id],
  ]);
  const again = await comments.getThread({
    actor: eve,
    threadId: eveThread.thread.id,
  });
  assert.deepEqual(
    again.entries.map((e) => e.author.markerColor),
    [0, 0],
    "a later comment keeps the colour",
  );
  // A Reader asks for the people of publication threads (a draft-access
  // caller gets those who may read drafts).
  const people = await comments.people({ actor: bea, documentId: doc.id });
  const colour = Object.fromEntries(
    people.people.map((p) => [p.displayName, p.markerColor]),
  );
  assert.equal(colour.Eve, 0);
  assert.equal(colour.Ann, null, "never commented");
  assert.ok(!("Out" in colour), "no access, not mentionable");

  // Draft threads stay with draft readers.
  const eveList = await comments.listThreads({
    actor: eve,
    documentId: doc.id,
  });
  assert.deepEqual(
    eveList.threads.map((x) => x.id).sort(),
    [eveThread.thread.id, flowThread.thread.id].sort(),
  );
  const patList = await comments.listThreads({
    actor: pat,
    documentId: doc.id,
  });
  assert.equal(patList.threads.length, 3);

  // No read access: the document-read refusal on every service.
  const entryId = again.entries[1].id;
  for (const attempt of [
    () => comments.listThreads({ actor: out, documentId: doc.id }),
    () => create(out, { kind: "element", elementId: "a" }),
    () => comments.getThread({ actor: out, threadId: eveThread.thread.id }),
    () =>
      comments.reply({
        actor: out,
        threadId: eveThread.thread.id,
        requestId: randomUUID(),
        body: "x",
      }),
    () =>
      comments.updateThread({
        actor: out,
        threadId: eveThread.thread.id,
        requestId: randomUUID(),
        status: "resolved",
      }),
    () => comments.markRead({ actor: out, threadId: eveThread.thread.id }),
    () =>
      comments.setMute({
        actor: out,
        threadId: eveThread.thread.id,
        muted: true,
      }),
    () => comments.editEntry({ actor: out, entryId, body: "x" }),
    () =>
      comments.deleteEntry({ actor: out, entryId, requestId: randomUUID() }),
    () => comments.people({ actor: out, documentId: doc.id }),
    () =>
      comments.uploadPicture({
        actor: out,
        documentId: doc.id,
        requestId: randomUUID(),
        contentType: "image/png",
        bytes: Buffer.alloc(10),
      }),
    () => comments.readPicture({ actor: out, entryId }),
  ])
    await assert.rejects(attempt(), refused("not-found"));
  // A reader cannot see the draft thread either: the same refusal.
  await assert.rejects(
    comments.getThread({ actor: eve, threadId: draft.thread.id }),
    refused("not-found"),
  );

  // Bounds: 4,001 characters, a 2.1 MB picture, a mention without access.
  await assert.rejects(
    create(eve, { kind: "rect", x: 0, y: 0, w: 0.5, h: 0.5 }, "x".repeat(4001)),
    refused("invalid-input"),
  );
  // A real PNG just over 2 MB (2.1 MB): well formed under the general image
  // limit, so the comment picture limit alone refuses it.
  const bigPng = png(2_100_000);
  assert.ok(bigPng.length > 2 * 1024 * 1024);
  assert.equal(
    validateImageUpload({ bytes: bigPng, declaredType: "image/png" }).ok,
    true,
  );
  await assert.rejects(
    comments.uploadPicture({
      actor: eve,
      documentId: doc.id,
      requestId: randomUUID(),
      contentType: "image/png",
      bytes: bigPng,
    }),
    (error) =>
      refused("invalid-upload")(error) &&
      error.upload?.reason === "too-large" &&
      error.upload?.status === 413,
  );
  // At the limit exactly it is accepted.
  const limitPng = png(0);
  const fitting = png(2 * 1024 * 1024 - limitPng.length - 12);
  assert.equal(fitting.length, 2 * 1024 * 1024);
  assert.ok(
    (
      await comments.uploadPicture({
        actor: eve,
        documentId: doc.id,
        requestId: randomUUID(),
        contentType: "image/png",
        bytes: fitting,
      })
    ).pictureId,
  );
  // Mentions (owner decision 2026-10-24, "allow, check on delivery"): a
  // known active person without access is accepted and stored; an unknown
  // id is refused.
  const outMention = await create(
    eve,
    { kind: "rect", x: 0, y: 0, w: 1, h: 1 },
    "@out",
    {
      mentions: [out.id],
    },
  );
  assert.deepEqual(outMention.entries[0].mentions, [out.id]);
  assert.deepEqual(
    (
      await db.query(
        "SELECT mentions FROM comment_entries WHERE thread_id=$1",
        [outMention.thread.id],
      )
    ).rows[0].mentions,
    [out.id],
  );
  await assert.rejects(
    create(eve, { kind: "element", elementId: "b" }, "@nobody", {
      mentions: [randomUUID()],
    }),
    refused("invalid-input"),
  );
  // People: stored access first and confirmed; with a query of two or more
  // characters, other known active people too, unconfirmed; at most 20.
  const byName = async (q) =>
    Object.fromEntries(
      (await comments.people({ actor: bea, documentId: doc.id, q })).people.map(
        (p) => [p.displayName, p.access],
      ),
    );
  assert.deepEqual(await byName("Ev"), { Eve: "confirmed" });
  assert.deepEqual(await byName("Ou"), { Out: "unconfirmed" });
  assert.deepEqual(await byName("O"), {}, "one character: confirmed only");
  for (let n = 0; n < 22; n++)
    await employee(`Zed ${String(n).padStart(2, "0")}`);
  const many = await comments.people({
    actor: bea,
    documentId: doc.id,
    q: "Ze",
  });
  assert.equal(many.people.length, 20, "capped");
  assert.ok(many.people.every((p) => p.access === "unconfirmed"));
  assert.deepEqual(many.groups, ["administrators", "owners"]);
  // A recorded loss of eligibility excludes Rita; it only moves forward, so
  // her restoration is a later successful eligibility check (signing in
  // again), after which she can be mentioned and suggested once more.
  const rita = await employee("Rita");
  await store.transaction(
    (tx) =>
      tx.sessions.revokeSubject({
        subjectId: rita.id,
        now: new Date(Date.now() - 60000),
      }),
    { policyMutation: true },
  );
  const mentionRita = () =>
    comments.reply({
      actor: bea,
      threadId: flowThread.thread.id,
      requestId: randomUUID(),
      body: "@rita",
      mentions: [rita.id],
    });
  await assert.rejects(mentionRita(), refused("invalid-input"));
  assert.deepEqual(await byName("Ri"), {}, "revoked, not suggested");
  await store.transaction((tx) =>
    tx.sessions.create({
      subjectId: rita.id,
      tokenHash: sha(opaque()),
      csrfHash: sha(opaque()),
      absoluteExpiresAt: new Date(now + 3600000),
      idleExpiresAt: new Date(now + 3600000),
      eligibility: {
        checkedAt: new Date(),
        identityVersion: "2",
        groupIds: [],
      },
    }),
  );
  assert.deepEqual((await mentionRita()).mentions, [rita.id]);
  assert.deepEqual(
    await byName("Ri"),
    { Rita: "unconfirmed" },
    "restored, suggested again",
  );

  // Resolve and reopen: not another Reader; the author, an owner and a
  // folder editor may.
  const resolve = (actor, threadId, status = "resolved") =>
    comments.updateThread({
      actor,
      threadId,
      requestId: randomUUID(),
      status,
    });
  await assert.rejects(resolve(bea, eveThread.thread.id), refused("forbidden"));
  const resolved = await resolve(eve, eveThread.thread.id);
  assert.equal(resolved.thread.status, "resolved");
  // The head revision is stored; a Reader without draft access is not told.
  assert.equal(resolved.thread.resolvedRevisionId, null);
  assert.equal(
    (
      await db.query(
        "SELECT resolved_revision_id FROM comment_threads WHERE id=$1",
        [eveThread.thread.id],
      )
    ).rows[0].resolved_revision_id,
    (await row(doc.id)).head_revision_id,
  );
  await assert.rejects(
    resolve(bea, eveThread.thread.id, "open"),
    refused("forbidden"),
  );
  await resolve(ann, eveThread.thread.id, "open");
  assert.equal(
    (await resolve(pat, eveThread.thread.id)).thread.resolvedRevisionId,
    (await row(doc.id)).head_revision_id,
    "draft access sees the resolved revision",
  );
  mark = await outboxHead();
  await resolve(pat, eveThread.thread.id, "open");
  assert.deepEqual(
    (await commentNotices(mark)).map((r) => r.resource_id),
    [doc.id],
    "reopening announces the document",
  );

  // Edit window and deletion.
  mark = await outboxHead();
  const editRequest = randomUUID();
  await comments.editEntry({
    actor: eve,
    entryId,
    body: "Still off, yes.",
    requestId: editRequest,
  });
  await assert.rejects(
    comments.editEntry({ actor: bea, entryId, body: "mine now" }),
    refused("forbidden"),
  );
  assert.deepEqual(
    await commentNotices(mark),
    [{ resource_id: doc.id, request_id: editRequest }],
    "an edit announces the document; a refused edit commits nothing",
  );
  await db.query(
    "UPDATE comment_entries SET created_at = created_at - interval '16 minutes' WHERE id=$1",
    [entryId],
  );
  await assert.rejects(
    comments.editEntry({ actor: eve, entryId, body: "too late" }),
    refused("forbidden"),
  );
  mark = await outboxHead();
  const deleteRequest = randomUUID();
  await comments.deleteEntry({ actor: pat, entryId, requestId: deleteRequest });
  assert.deepEqual(await commentNotices(mark), [
    { resource_id: doc.id, request_id: deleteRequest },
  ]);
  const afterDelete = await comments.getThread({
    actor: eve,
    threadId: eveThread.thread.id,
  });
  const gone = afterDelete.entries.find((e) => e.id === entryId);
  assert.ok(!gone || (gone.deletedAt && gone.body === ""));
  const stored = (
    await db.query("SELECT body, deleted_at FROM comment_entries WHERE id=$1", [
      entryId,
    ])
  ).rows[0];
  assert.equal(stored.body, "");
  assert.ok(stored.deleted_at);

  // Comments never change a revision.
  assert.deepEqual(await revisionHashes(), before);

  // HTTP entries store `via` null.
  const routes = compileRoutes([commentRoutes]);
  const adapter = commentsAdapter({ comments });
  async function call(actor, method, path, params, payload) {
    const route = routes(path, method);
    assert.ok(route, path);
    const req = Object.assign(
      Readable.from([Buffer.from(JSON.stringify(payload ?? {}))]),
      {
        method,
        url: path,
        headersDistinct: {
          cookie: [`__Host-atlas_session=${"S".repeat(43)}`],
          origin: ["https://atlas.test"],
          "x-csrf-token": ["C".repeat(43)],
          "content-type": ["application/json"],
        },
      },
    );
    const res = {
      setHeader() {},
      writeHead(status) {
        this.status = status;
      },
      end(body) {
        this.body = body;
      },
    };
    try {
      await route.handler({
        req,
        res,
        params,
        bodyLimit: route.maxBodyBytes,
        dependencies: {
          identity: {
            authenticate: async () => actor,
            authenticateUnsafe(input) {
              return unsafeThenAuthenticate(this, input);
            },
            assertUnsafe: async () => {},
          },
          comments: adapter,
        },
      });
      return { status: res.status, body: res.body && JSON.parse(res.body) };
    } catch (error) {
      return publicError(error);
    }
  }
  const viaHttp = await call(
    bea,
    "POST",
    `/api/v1/comments/${flowThread.thread.id}/entries`,
    { threadId: flowThread.thread.id },
    { body: "Over HTTP." },
  );
  assert.equal(viaHttp.status, 201, JSON.stringify(viaHttp));
  assert.ok(!JSON.stringify(viaHttp.body).includes('"via"'));
  const outHttp = await call(
    out,
    "GET",
    `/api/v1/comments/${flowThread.thread.id}`,
    { threadId: flowThread.thread.id },
  );
  assert.equal(outHttp.status, 404);
  const beaResolveHttp = await call(
    bea,
    "PATCH",
    `/api/v1/comments/${eveThread.thread.id}`,
    { threadId: eveThread.thread.id },
    { status: "resolved" },
  );
  assert.equal(beaResolveHttp.status, 403);
  assert.equal(
    (
      await db.query(
        "SELECT count(*)::int AS n FROM comment_entries WHERE via IS NOT NULL",
      )
    ).rows[0].n,
    0,
  );

  // My comments: owned, or taken part in.
  const mine = async (actor) =>
    (await comments.myThreads({ actor })).threads.map((x) => x.id).sort();
  // Out was mentioned (a participant) but cannot open the document.
  assert.deepEqual(await mine(out), [], "mentioned, no access, not listed");
  assert.deepEqual(await mine(ann), [], "folder editor, no part taken");
  assert.deepEqual(
    await mine(eve),
    [eveThread.thread.id, outMention.thread.id].sort(),
  );
  assert.equal((await mine(pat)).length, 4, "folder owner");

  // Saving a revision without `a` orphans the thread on `a` in that
  // transaction; re-attaching to `b` clears it. v1 threads reach v2 readers.
  // Bea comments on `a` in the publication before the owner's draft drops it.
  const beaThread = await create(bea, { kind: "element", elementId: "a" });
  await save(pat, doc.id, diagram(["b", "c"]));
  const head = (await row(doc.id)).head_revision_id;
  const orphan = (
    await db.query(
      "SELECT orphaned, orphaned_revision_id FROM comment_threads WHERE id=$1",
      [eveThread.thread.id],
    )
  ).rows[0];
  assert.deepEqual(orphan, { orphaned: true, orphaned_revision_id: head });
  // The unpublished draft never shows through to a Reader: no draft
  // revision ids and no draft-derived orphaning, on every read path; the
  // owner (draft access) sees both.
  await resolve(pat, beaThread.thread.id);
  const draftFree = (x, what) =>
    assert.deepEqual(
      {
        orphaned: x.orphaned,
        orphanedRevisionId: x.orphanedRevisionId,
        resolvedRevisionId: x.resolvedRevisionId,
      },
      { orphaned: false, orphanedRevisionId: null, resolvedRevisionId: null },
      what,
    );
  draftFree(
    (await comments.getThread({ actor: bea, threadId: beaThread.thread.id }))
      .thread,
    "get",
  );
  draftFree(
    (
      await comments.listThreads({
        actor: bea,
        documentId: doc.id,
        status: "all",
      })
    ).threads.find((x) => x.id === beaThread.thread.id),
    "list",
  );
  draftFree(
    (await comments.myThreads({ actor: bea, status: "all" })).threads.find(
      (x) => x.id === beaThread.thread.id,
    ),
    "mine",
  );
  const ownerView = (
    await comments.getThread({ actor: pat, threadId: beaThread.thread.id })
  ).thread;
  assert.deepEqual(
    {
      orphaned: ownerView.orphaned,
      orphanedRevisionId: ownerView.orphanedRevisionId,
      resolvedRevisionId: ownerView.resolvedRevisionId,
    },
    { orphaned: true, orphanedRevisionId: head, resolvedRevisionId: head },
    "the owner sees the draft state",
  );
  const reattached = await comments.updateThread({
    actor: eve,
    threadId: eveThread.thread.id,
    requestId: randomUUID(),
    anchor: { kind: "element", elementId: "b" },
  });
  assert.equal(reattached.thread.orphaned, false);
  assert.equal(
    (
      await db.query("SELECT orphaned FROM comment_threads WHERE id=$1", [
        eveThread.thread.id,
      ])
    ).rows[0].orphaned,
    false,
    "re-attaching clears the stored flag",
  );
  // The owner re-attaches Bea's publication thread to `c`, which exists
  // only in the draft: Bea (a Reader) keeps seeing the publication anchor
  // and label on every read path, the anchor-kind filter included; the
  // owner sees the draft anchor. Re-attaching to `b`, which the publication
  // has too, moves Bea's copy.
  const toDraftOnly = await comments.updateThread({
    actor: pat,
    threadId: beaThread.thread.id,
    requestId: randomUUID(),
    anchor: { kind: "element", elementId: "c" },
    anchorLabel: "Unpublished billing node",
  });
  assert.deepEqual(toDraftOnly.thread.anchor, {
    kind: "element",
    elementId: "c",
  });
  const readerAnchors = async () => {
    const seen = [
      (await comments.getThread({ actor: bea, threadId: beaThread.thread.id }))
        .thread,
      ...(
        await comments.listThreads({
          actor: bea,
          documentId: doc.id,
          status: "all",
        })
      ).threads.filter((x) => x.id === beaThread.thread.id),
      ...(
        await comments.listThreads({
          actor: bea,
          documentId: doc.id,
          status: "all",
          anchor: "element",
        })
      ).threads.filter((x) => x.id === beaThread.thread.id),
      ...(
        await comments.myThreads({ actor: bea, status: "all" })
      ).threads.filter((x) => x.id === beaThread.thread.id),
    ];
    assert.equal(seen.length, 4, "get, list, filtered list and mine");
    return seen.map((x) => ({ anchor: x.anchor, anchorLabel: x.anchorLabel }));
  };
  const beaSees = await readerAnchors();
  assert.ok(
    !JSON.stringify(beaSees).includes('"c"') &&
      !JSON.stringify(beaSees).includes("Unpublished"),
    JSON.stringify(beaSees),
  );
  assert.deepEqual(
    beaSees,
    Array(4).fill({
      anchor: { kind: "element", elementId: "a" },
      anchorLabel: "",
    }),
  );
  await comments.updateThread({
    actor: pat,
    threadId: beaThread.thread.id,
    requestId: randomUUID(),
    anchor: { kind: "element", elementId: "b" },
    anchorLabel: "Renamed in the draft",
  });
  const onB = Array(4).fill({
    anchor: { kind: "element", elementId: "b" },
    anchorLabel: "",
  });
  assert.deepEqual(
    await readerAnchors(),
    onB,
    "an element the publication has reaches readers, the editor's label never",
  );
  // A rect is always placeable, so placing it proves nothing about the
  // publication: a draft-access re-attach to a rect (drawn around the
  // draft-only box) leaves the reader copy where it was.
  const toRect = await comments.updateThread({
    actor: pat,
    threadId: beaThread.thread.id,
    requestId: randomUUID(),
    anchor: { kind: "rect", x: 0.5, y: 0.25, w: 0.25, h: 0.25 },
    anchorLabel: "Unpublished billing node",
  });
  assert.equal(toRect.thread.anchor.kind, "rect", "the owner sees the rect");
  const afterRect = await readerAnchors();
  assert.deepEqual(afterRect, onB, "a draft rect never reaches readers");
  assert.ok(!JSON.stringify(afterRect).includes("Unpublished"));

  // Bea re-attaches her own thread: she sees only the publication, so she
  // places it there (her own text is what she wrote). (a) An anchor the
  // publication lacks is refused even though the draft has it.
  await assert.rejects(
    comments.updateThread({
      actor: bea,
      threadId: beaThread.thread.id,
      requestId: randomUUID(),
      anchor: { kind: "element", elementId: "c" },
    }),
    refused("invalid-input"),
  );
  // (b) An anchor of the publication the draft head lacks: Bea sees it
  // placed and not orphaned; the owner sees it orphaned at the head.
  const beaOnA = await comments.updateThread({
    actor: bea,
    threadId: beaThread.thread.id,
    requestId: randomUUID(),
    anchor: { kind: "element", elementId: "a" },
    anchorLabel: "Bea's node a",
  });
  assert.deepEqual(
    {
      anchor: beaOnA.thread.anchor,
      anchorLabel: beaOnA.thread.anchorLabel,
      orphaned: beaOnA.thread.orphaned,
    },
    {
      anchor: { kind: "element", elementId: "a" },
      anchorLabel: "Bea's node a",
      orphaned: false,
    },
  );
  assert.deepEqual(
    await readerAnchors(),
    Array(4).fill({
      anchor: { kind: "element", elementId: "a" },
      anchorLabel: "Bea's node a",
    }),
  );
  const patOnA = (
    await comments.getThread({ actor: pat, threadId: beaThread.thread.id })
  ).thread;
  assert.deepEqual(
    {
      anchor: patOnA.anchor,
      orphaned: patOnA.orphaned,
      orphanedRevisionId: patOnA.orphanedRevisionId,
    },
    {
      anchor: { kind: "element", elementId: "a" },
      orphaned: true,
      orphanedRevisionId: head,
    },
    "missing from the head: orphaned there for draft readers",
  );
  // (c) An anchor both have: not orphaned for anyone.
  await comments.updateThread({
    actor: bea,
    threadId: beaThread.thread.id,
    requestId: randomUUID(),
    anchor: { kind: "element", elementId: "b" },
  });
  const patOnB = (
    await comments.getThread({ actor: pat, threadId: beaThread.thread.id })
  ).thread;
  assert.deepEqual(
    { anchor: patOnB.anchor, orphaned: patOnB.orphaned },
    { anchor: { kind: "element", elementId: "b" }, orphaned: false },
  );
  assert.deepEqual(await readerAnchors(), onB);
  await publish(doc.id);
  const v2List = await comments.listThreads({
    actor: bea,
    documentId: doc.id,
  });
  assert.ok(v2List.threads.some((x) => x.id === eveThread.thread.id));
  assert.ok(!v2List.threads.some((x) => x.id === draft.thread.id));

  // Every kind whose compilation derives element ids: anchor on a derived
  // id, save a revision without that element, the thread is orphaned in
  // the saving transaction.
  const kinds = [
    [
      "process `next` edge",
      (keep) =>
        `diagram: "2"\nkind: process\ntitle: P\nsteps:\n  - { id: start, type: start, title: Start }\n  - { id: task, title: Work }\n  - { id: done, type: end, title: Done }\nnext:\n  - start -> task\n${keep ? "  - task -> done\n" : "  - start -> done\n"}`,
      "task->done",
    ],
    [
      "tree link",
      (keep) =>
        `diagram: "2"\nkind: tree\ntitle: T\nnodes:\n  - id: root\n    title: Root\n    children:\n      - First\n${keep ? "      - Second\n" : ""}`,
      "link:root->second",
    ],
    [
      "sequence message",
      (keep) =>
        `diagram: "2"\nkind: sequence\ntitle: S\nparticipants:\n  - { id: a, title: A }\n  - { id: b, title: B }\nmessages:\n  - a -> b: Hello\n${keep ? "  - b -> a: Bye\n" : ""}`,
      "msg:1",
    ],
    [
      "ERD relation",
      (keep) =>
        `diagram: "2"\nkind: erd\ntitle: E\nentities:\n  - name: customers\n    columns: [id int pk]\n  - name: orders\n    columns: [id int pk, customer_id int fk]\n${keep ? "relations:\n  - orders.customer_id -> customers.id\n" : ""}`,
      "orders.customer_id->customers.id",
    ],
    [
      "marketecture tile",
      (keep) =>
        `diagram: "2"\nkind: marketecture\ntitle: M\nregions:\n  - id: main\n    type: panel\n    title: Panel\n    children:\n      - { id: first, label: First }\n${keep ? "      - { id: second, label: Second }\n" : ""}`,
      "second",
    ],
  ];
  for (const [what, yaml, elementId] of kinds) {
    const made = (
      await content.create({
        actor: pat,
        input: {
          folderId: desk.id,
          title: what,
          kind: "diagram",
          yaml: yaml(true),
          schemaVersion: "2",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value;
    const thread = await comments.createThread({
      actor: pat,
      documentId: made.id,
      requestId: randomUUID(),
      anchor: { kind: "element", elementId },
      body: `On the ${what}.`,
    });
    assert.equal(thread.thread.orphaned, false, what);
    await save(pat, made.id, yaml(false), "2");
    const after = (
      await db.query(
        "SELECT orphaned, orphaned_revision_id FROM comment_threads WHERE id=$1",
        [thread.thread.id],
      )
    ).rows[0];
    assert.deepEqual(
      after,
      {
        orphaned: true,
        orphaned_revision_id: (await row(made.id)).head_revision_id,
      },
      what,
    );
    // Putting the element back restores the thread.
    await save(pat, made.id, yaml(true), "2");
    assert.equal(
      (
        await db.query("SELECT orphaned FROM comment_threads WHERE id=$1", [
          thread.thread.id,
        ])
      ).rows[0].orphaned,
      false,
      what,
    );
  }

  // A commenter who loses their grant loses the comments with it: their
  // next list, reply and read get the document-read refusal.
  const cy = await employee("Cy");
  await store.transaction(
    (tx) =>
      tx.grants.add({
        folderId: desk.id,
        tenantId,
        principalType: "user",
        objectId: cy.objectId,
        role: "reader",
      }),
    { policyMutation: true },
  );
  const cyThread = await create(cy, { kind: "element", elementId: "b" });
  await db.query(
    "DELETE FROM folder_grants WHERE folder_id=$1 AND object_id=$2",
    [desk.id, cy.objectId],
  );
  for (const attempt of [
    () => comments.listThreads({ actor: cy, documentId: doc.id }),
    () =>
      comments.reply({
        actor: cy,
        threadId: cyThread.thread.id,
        requestId: randomUUID(),
        body: "Still here?",
      }),
    () => comments.getThread({ actor: cy, threadId: cyThread.thread.id }),
  ])
    await assert.rejects(attempt(), refused("not-found"));
  assert.deepEqual(
    (await comments.myThreads({ actor: cy })).threads,
    [],
    "not listed as mine either",
  );

  // A suspended author's thread stays readable and an owner resolves it.
  const administration = createAdminServices({
    ...settings,
    administratorEvidence,
  });
  const suspension = await administration.suspend({
    actor: gail,
    subjectId: eve.id,
    input: { reason: "Left the company" },
    ifMatch: (await administration.getUser({ actor: gail, subjectId: eve.id }))
      .etag,
    requestId: randomUUID(),
  });
  assert.equal(suspension.value.status, "suspended");
  const suspended = await comments.getThread({
    actor: bea,
    threadId: eveThread.thread.id,
  });
  assert.equal(suspended.thread.createdBy, eve.id);
  assert.equal(suspended.thread.author.displayName, "Eve", "still attributed");
  assert.ok(
    suspended.entries.some(
      (e) => e.author.id === eve.id && e.author.displayName === "Eve",
    ),
  );
  assert.ok(
    (
      await comments.listThreads({ actor: bea, documentId: doc.id })
    ).threads.some((x) => x.id === eveThread.thread.id),
    "listed for readers",
  );
  assert.equal(
    (await resolve(pat, eveThread.thread.id)).thread.status,
    "resolved",
  );
  // A suspended person can no longer be mentioned.
  await assert.rejects(
    create(bea, { kind: "rect", x: 0, y: 0, w: 1, h: 1 }, "@eve", {
      mentions: [eve.id],
    }),
    refused("invalid-input"),
  );
  assert.equal(
    (await db.query("SELECT marker_color FROM subjects WHERE id=$1", [eve.id]))
      .rows[0].marker_color,
    0,
    "the colour never changes",
  );

  // DG-218: a catalog file takes `entry` anchors on its own entries; a
  // reader comments on the publication and an owner replies.
  const parts = (
    await content.create({
      actor: pat,
      input: {
        folderId: desk.id,
        title: "Parts: shop",
        kind: "catalog-entry",
        yaml: "# Atlas parts — shop\ncheckout:\n  name: Checkout\n  icon: lucide/box\n  kind: service\n",
        schemaVersion: "1",
        dependencySelections: [],
        catalogSource: {
          format: "atlas-catalog-v1",
          role: "parts",
          vendor: "shop",
        },
      },
      requestId: randomUUID(),
    })
  ).value;
  await publish(parts.id);
  const onEntry = await comments.createThread({
    actor: bea,
    documentId: parts.id,
    requestId: randomUUID(),
    anchor: { kind: "entry", key: "checkout" },
    anchorLabel: "Checkout",
    body: "Is this checked?",
  });
  assert.deepEqual(onEntry.thread.anchor, { kind: "entry", key: "checkout" });
  await comments.reply({
    actor: pat,
    threadId: onEntry.thread.id,
    requestId: randomUUID(),
    body: "Checking now.",
  });
  assert.deepEqual(
    (
      await comments.getThread({ actor: bea, threadId: onEntry.thread.id })
    ).entries.map((e) => e.author.displayName),
    ["Bea", "Pat"],
  );
  for (const anchor of [
    { kind: "entry", key: "gone" },
    { kind: "entry", key: "Checkout" },
  ])
    await assert.rejects(
      comments.createThread({
        actor: bea,
        documentId: parts.id,
        requestId: randomUUID(),
        anchor,
        body: "x",
      }),
      refused("invalid-input"),
    );
  // A save without the entry orphans its thread at that revision; the entry
  // back restores it. A file that does not parse changes nothing.
  const entryOrphan = async () =>
    (
      await db.query(
        "SELECT orphaned, orphaned_revision_id FROM comment_threads WHERE id=$1",
        [onEntry.thread.id],
      )
    ).rows[0];
  const shopFile = (keys) =>
    "# Atlas parts — shop\n" +
    keys
      .map(
        (key) =>
          `${key}:\n  name: ${key}\n  icon: lucide/box\n  kind: service\n`,
      )
      .join("");
  await save(pat, parts.id, shopFile(["basket"]));
  assert.deepEqual(await entryOrphan(), {
    orphaned: true,
    orphaned_revision_id: (await row(parts.id)).head_revision_id,
  });
  await save(pat, parts.id, shopFile(["basket", "checkout"]));
  assert.deepEqual(await entryOrphan(), {
    orphaned: false,
    orphaned_revision_id: null,
  });
  // Out cannot read the catalog file: the document-read refusal (HTTP 404),
  // even on an entry it has.
  await assert.rejects(
    comments.createThread({
      actor: out,
      documentId: parts.id,
      requestId: randomUUID(),
      anchor: { kind: "entry", key: "checkout" },
      body: "x",
    }),
    refused("not-found"),
  );
  // An entry anchor names a catalog entry: never one on a diagram.
  await assert.rejects(
    create(bea, { kind: "entry", key: "a" }),
    refused("invalid-input"),
  );

  // DG-238: the reader copy follows each new publication. Bea comments on
  // `a` of v1; the owner re-attaches her thread to `d`, which only the draft
  // has, and draws a rect for a second thread: Bea still sees `a`. A
  // publication without `d` leaves both reader copies as they were; the
  // next one, which has `d`, moves the first to `d` with an empty label
  // (the owner's label may describe a draft), in the publishing
  // transaction. The rect never reaches readers.
  const shelf = (
    await content.create({
      actor: pat,
      input: {
        folderId: desk.id,
        title: "Shelf",
        kind: "diagram",
        yaml: diagram(["a", "b"]),
        schemaVersion: "1",
        dependencySelections: [],
      },
      requestId: randomUUID(),
    })
  ).value;
  await publish(shelf.id);
  const onShelf = (anchor, anchorLabel) =>
    comments.createThread({
      actor: bea,
      documentId: shelf.id,
      requestId: randomUUID(),
      anchor,
      anchorLabel,
      body: "Which box is this?",
    });
  const follows = (await onShelf({ kind: "element", elementId: "a" }, "Box a"))
    .thread.id;
  const framed = (await onShelf({ kind: "element", elementId: "b" }, "Box b"))
    .thread.id;
  const stays = (await onShelf({ kind: "element", elementId: "a" }, "Box a"))
    .thread.id;
  const shelfReader = async (threadId) => {
    const seen = [
      (await comments.getThread({ actor: bea, threadId })).thread,
      ...(
        await comments.listThreads({
          actor: bea,
          documentId: shelf.id,
          status: "all",
        })
      ).threads.filter((x) => x.id === threadId),
    ];
    assert.equal(seen.length, 2, "get and list");
    return seen.map((x) => ({ anchor: x.anchor, anchorLabel: x.anchorLabel }));
  };
  const seesA = Array(2).fill({
    anchor: { kind: "element", elementId: "a" },
    anchorLabel: "Box a",
  });
  const seesB = Array(2).fill({
    anchor: { kind: "element", elementId: "b" },
    anchorLabel: "Box b",
  });
  await save(pat, shelf.id, diagram(["a", "b", "d"]));
  await comments.updateThread({
    actor: pat,
    threadId: follows,
    requestId: randomUUID(),
    anchor: { kind: "element", elementId: "d" },
    anchorLabel: "New box d",
  });
  await comments.updateThread({
    actor: pat,
    threadId: framed,
    requestId: randomUUID(),
    anchor: { kind: "rect", x: 0.5, y: 0.5, w: 0.25, h: 0.25 },
    anchorLabel: "Around the new box",
  });
  assert.deepEqual(await shelfReader(follows), seesA, "draft-only: unchanged");
  assert.deepEqual(await shelfReader(framed), seesB, "draft rect: unchanged");
  // The draft drops `d` again (the thread is orphaned there) and is
  // published: the publication lacks `d`, so the reader copy stays.
  await save(pat, shelf.id, diagram(["a", "b"]));
  const withoutD = await publish(shelf.id);
  assert.deepEqual(
    await shelfReader(follows),
    seesA,
    "a publication without the element leaves the reader copy",
  );
  assert.deepEqual(await shelfReader(framed), seesB);
  // `d` is back in the draft and published: Bea now sees `d`, unlabelled.
  await save(pat, shelf.id, diagram(["a", "b", "d"]));
  const withD = await publish(shelf.id);
  assert.notEqual(withD, withoutD);
  assert.deepEqual(
    await shelfReader(follows),
    Array(2).fill({
      anchor: { kind: "element", elementId: "d" },
      anchorLabel: "",
    }),
    "the reader copy follows the new publication; the draft label never reaches a reader",
  );
  assert.deepEqual(
    await shelfReader(framed),
    seesB,
    "a rect proves nothing about a publication: never moved by one",
  );
  assert.deepEqual(
    await shelfReader(stays),
    seesA,
    "a reader copy already at the current anchor keeps its label",
  );
  assert.deepEqual(
    (
      await db.query(
        "SELECT published_anchor, published_anchor_label FROM comment_threads WHERE id=$1",
        [follows],
      )
    ).rows[0],
    {
      published_anchor: { kind: "element", elementId: "d" },
      published_anchor_label: "",
    },
    "stored with the publication",
  );

  // DG-273: each listed thread names the first five people who wrote in it,
  // by their first entry, and how many did; one who was only mentioned is not
  // among them, one whose entry was deleted is, and only the entries the
  // thread view returns count.
  const [kim, lou, mo] = [
    await employee("Kim"),
    await employee("Lou"),
    await employee("Mo"),
  ];
  await store.transaction(
    async (tx) => {
      for (const actor of [kim, lou, mo])
        await tx.grants.add({
          folderId: desk.id,
          tenantId,
          principalType: "user",
          objectId: actor.objectId,
          role: "contributor",
        });
    },
    { policyMutation: true },
  );
  const talk = await create(
    pat,
    { kind: "rect", x: 0.1, y: 0.1, w: 0.2, h: 0.2 },
    "Who owns this?",
    { mentions: [gail.id] },
  );
  const writes = [];
  for (const actor of [kim, pat, ann, dave, lou, mo])
    writes.push(
      await comments.reply({
        actor,
        threadId: talk.thread.id,
        requestId: randomUUID(),
        body: `From ${actor.displayName}.`,
      }),
    );
  await comments.deleteEntry({
    actor: kim,
    entryId: writes[0].id,
    requestId: randomUUID(),
  });
  const listedTalk = async (services, actor = pat) =>
    (
      await services.listThreads({ actor, documentId: doc.id, status: "all" })
    ).threads.find((x) => x.id === talk.thread.id);
  const everyone = await comments.listThreads({
    actor: pat,
    documentId: doc.id,
    status: "all",
  });
  const talkRow = everyone.threads.find((x) => x.id === talk.thread.id);
  assert.deepEqual(
    talkRow.participantIds,
    [pat.id, kim.id, ann.id, dave.id, lou.id],
    "the first five, by their first entry; the mentioned person is not one",
  );
  assert.equal(talkRow.participantCount, 6, "Mo is counted, not named");
  const named = new Set(everyone.people.map((p) => p.id));
  for (const id of talkRow.participantIds)
    assert.ok(named.has(id), "every participant is in the list's people");
  assert.equal(
    (await listedTalk(comments)).participantIds.includes(kim.id),
    true,
    "a deleted entry still shows who wrote it",
  );
  const shortView = createCommentServices({
    ...settings,
    administratorEvidence,
    ...compatibility,
    commentLimits: { threadEntries: 3 },
  });
  const windowed = await listedTalk(shortView);
  assert.deepEqual(
    windowed.participantIds,
    [pat.id, kim.id],
    "only the entries the thread view returns count",
  );
  assert.equal(windowed.participantCount, 2);
  assert.ok(
    (
      await shortView.getThread({ actor: pat, threadId: talk.thread.id })
    ).entries.every((e) => windowed.participantIds.includes(e.authorId)),
    "the same entries the view shows",
  );
  const alone = await create(dave, {
    kind: "rect",
    x: 0.5,
    y: 0.5,
    w: 0.1,
    h: 0.1,
  });
  const quiet = (
    await comments.listThreads({
      actor: pat,
      documentId: doc.id,
      status: "all",
    })
  ).threads.find((x) => x.id === alone.thread.id);
  assert.deepEqual(quiet.participantIds, [dave.id], "the author alone");
  assert.equal(quiet.participantCount, 1);

  await t.test(
    "DG-584 row anchor: only a row of this table's store, never a deleted row or a private answer, never by a reader who reads no rows",
    async () => {
      const tableRows = createTableRowServices({
        ...settings,
        administratorEvidence,
      });
      const tableYaml = (title) =>
        [
          "table: 1",
          `title: ${title}`,
          "one: item",
          "columns:",
          "  - { key: name, label: Name, type: text }",
          "views:",
          "  - { id: all, name: All, kind: grid }",
          "",
        ].join("\n");
      const makeTable = async (title) =>
        (
          await content.create({
            actor: pat,
            input: {
              folderId: desk.id,
              title,
              kind: "table",
              yaml: tableYaml(title),
              schemaVersion: "1",
              dependencySelections: [],
            },
            requestId: randomUUID(),
          })
        ).value;
      const addRow = async (documentId, name) =>
        (
          await tableRows.add({
            actor: pat,
            documentId,
            rows: [{ cells: { name } }],
          })
        ).rows[0].id;
      const stock = await makeTable("Stock");
      const other = await makeTable("Other stock");
      const kept = await addRow(stock.id, "Bolts");
      const gone = await addRow(stock.id, "Nuts");
      const foreign = await addRow(other.id, "Washers");
      const removed = await tableRows.remove({
        actor: pat,
        documentId: stock.id,
        rows: [{ rowId: gone }],
      });
      assert.equal(removed.deleted, 1);
      // No form writes yet: a private answer is put in place as a form would leave it.
      const storeId = (
        await db.query("SELECT id FROM table_stores WHERE document_id=$1", [
          stock.id,
        ])
      ).rows[0].id;
      const secret = randomUUID();
      await db.query(
        `INSERT INTO table_rows (store_id, id, position, cells, created_by, updated_by, private_answer)
         VALUES ($1, $2, 1000, '{"name":"SECRET-ANSWER"}'::jsonb, $3, $3, true)`,
        [storeId, secret, pat.id],
      );
      // Bea reads the folder: they see the table's publication only.
      await publish(stock.id);

      const onRow = (rowId) => ({ kind: "row", rowId });
      const createOn = (actor, documentId, anchor) =>
        comments.createThread({
          actor,
          documentId,
          requestId: randomUUID(),
          anchor,
          body: "Is this right?",
        });
      const refusedAs = (promise, code, why) =>
        assert.rejects(
          promise,
          (error) => {
            assert.equal(error.code, code, why);
            return true;
          },
          why,
        );
      const stored = async () =>
        (
          await db.query(
            "SELECT count(*)::int AS n FROM comment_threads WHERE document_id = ANY($1)",
            [[stock.id, other.id, doc.id]],
          )
        ).rows[0].n;

      const made = await createOn(pat, stock.id, onRow(kept));
      assert.deepEqual(made.thread.anchor, onRow(kept));
      assert.equal(made.thread.publicationId, null, "on the draft");
      const count = await stored();
      // The answer of an anchor whose target does not exist, today's refusal.
      await refusedAs(
        createOn(pat, stock.id, onRow(randomUUID())),
        "invalid-input",
        "an unknown row",
      );
      await refusedAs(
        createOn(pat, stock.id, onRow(foreign)),
        "invalid-input",
        "a row of another table",
      );
      await refusedAs(
        createOn(pat, stock.id, onRow(gone)),
        "invalid-input",
        "a deleted row",
      );
      await refusedAs(
        createOn(pat, stock.id, onRow(secret)),
        "invalid-input",
        "a private answer",
      );
      await refusedAs(
        createOn(pat, doc.id, onRow(kept)),
        "invalid-input",
        "a row anchor on a diagram",
      );
      await refusedAs(
        createOn(pat, stock.id, { kind: "row", rowId: kept.toUpperCase() }),
        "invalid-input",
        "an upper-case row ID",
      );
      await refusedAs(
        createOn(pat, stock.id, { kind: "row", rowId: kept, label: "x" }),
        "invalid-input",
        "another key",
      );
      // Bea comments on the publication (an area of it), but reads no rows
      // until DG-588: a row is refused as a row that does not exist.
      const area = await createOn(bea, stock.id, {
        kind: "rect",
        x: 0,
        y: 0,
        w: 0.5,
        h: 0.5,
      });
      assert.notEqual(area.thread.publicationId, null);
      await refusedAs(
        createOn(bea, stock.id, onRow(kept)),
        "invalid-input",
        "a reader of the publication",
      );
      // Out reads nothing: the answer of an unknown document.
      await refusedAs(
        createOn(out, stock.id, onRow(kept)),
        "not-found",
        "no access",
      );
      assert.equal(await stored(), count + 1, "only Bea's area is stored");
      const beaSees = (
        await comments.listThreads({
          actor: bea,
          documentId: stock.id,
          status: "all",
        })
      ).threads.map((x) => x.id);
      assert.ok(!beaSees.includes(made.thread.id), "a draft row thread");

      // Moving a thread to another row follows the same rule.
      const next = await addRow(stock.id, "Screws");
      const moved = await comments.updateThread({
        actor: pat,
        threadId: made.thread.id,
        requestId: randomUUID(),
        anchor: onRow(next),
      });
      assert.deepEqual(moved.thread.anchor, onRow(next));
      for (const [rowId, why] of [
        [secret, "to a private answer"],
        [foreign, "to a row of another table"],
        [gone, "to a deleted row"],
      ])
        await refusedAs(
          comments.updateThread({
            actor: pat,
            threadId: made.thread.id,
            requestId: randomUUID(),
            anchor: onRow(rowId),
          }),
          "invalid-input",
          why,
        );

      // Comment search finds a row thread and names its row as the part
      // (the hit the search page and `find` validate as CommentSearchHit).
      // A stand-in engine: the snippet is the body, nothing marked.
      const search = createCommentSearch({
        ...settings,
        administratorEvidence,
        loadEngine: async () => ({
          searchDisplayText: (text) => text,
          searchRangesOf: () => [],
          snippetOf: ({ text }, max) => ({
            text: text.slice(0, max),
            ranges: [],
          }),
        }),
      });
      const asked = await comments.createThread({
        actor: pat,
        documentId: stock.id,
        requestId: randomUUID(),
        anchor: onRow(kept),
        body: "Restock the gearbox flanges",
      });
      const found = async (actor, words) =>
        (await store.read((tx) => search.search(tx, actor, words))).items;
      const rowHits = (await found(pat, "gearbox flanges")).filter(
        (hit) => hit.threadId === asked.thread.id,
      );
      assert.equal(rowHits.length, 1, "the row thread is found");
      assert.deepEqual(rowHits[0].part, { type: "row", id: kept, label: null });
      assert.deepEqual(
        validateManagedModel("CommentSearchHit", rowHits[0]).part,
        { type: "row", id: kept, label: null },
      );
      // Bea reads no rows: a row thread is never her hit.
      assert.ok(
        !(await found(bea, "gearbox flanges")).some(
          (hit) => hit.threadId === asked.thread.id,
        ),
        "a reader of the publication finds no row thread",
      );
    },
  );
});
