import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { createCommentServices } from "../../server/managed/comment-services.mjs";
import { createLockServices } from "../../server/managed/lock-services.mjs";
import {
  createInbox,
  createNotifier,
} from "../../server/managed/notification-services.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { compileRoutes } from "../../server/managed/routes/table.mjs";
import {
  inboxAdapter,
  inboxRoutes,
} from "../../server/managed/routes/inbox.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import {
  createCursorCodec,
  createCursorPagination,
} from "../../server/managed/cursors.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";

/**
 * DG-210 on PostgreSQL: comment, take-over and review notifications. A new
 * thread reaches the document's owners, a reply also the participants, a
 * mention becomes `comment-mention`; Administrators reaches every current
 * administrator once; five replies in 10 minutes are one entry with count 5
 * and an older entry takes no more; thread mute, document mute, watch and
 * the per-event switches; the actor never hears of their own event; the
 * recipient cap truncates and logs; a mentioned person without access sees
 * nothing; Ask to take over reaches the holder; a submission reaches the
 * folder's owners and a decision the author; the watch and settings routes.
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
const diagram = `diagram: "1"\ntitle: Shop\nkind: architecture\nnodes:\n  - id: a\n  - id: b\nflows:\n  - a -> b\n`;
const refused = (code) => (error) => {
  assert.equal(error?.name, "StoreError", String(error));
  assert.equal(error.code, code);
  return true;
};

test("comment notifications on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_notify_${randomUUID().replaceAll("-", "")}`;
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
  const adminGroup = randomUUID();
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
    // The last checked sign-in, as the identity layer stores it.
    await db.query(
      `UPDATE sessions SET eligibility_checked_at=clock_timestamp(),
              eligibility_identity_version='1', eligibility_group_ids=$2
        WHERE id=$1`,
      [session.id, JSON.stringify(groupIds)],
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
  // Pat and Dave own the folder, Ann edits it, Eve and Bea read it, Out has
  // no access. Gail is an administrator through the group, Hal by the
  // stored role; Cy is in neither.
  const pat = await employee("Pat"),
    dave = await employee("Dave"),
    ann = await employee("Ann"),
    eve = await employee("Eve"),
    bea = await employee("Bea"),
    out = await employee("Out"),
    gail = await employee("Gail", [adminGroup]),
    hal = await employee("Hal"),
    cy = await employee("Cy");
  // A fixture edit, so the protective triggers are skipped for it.
  await db.query("BEGIN");
  await db.query("SET LOCAL session_replication_role = replica");
  await db.query("UPDATE subjects SET atlas_administrator=true WHERE id=$1", [
    hal.id,
  ]);
  await db.query("COMMIT");
  const administratorEvidence = createGroupAdministratorEvidence({
    tenantId,
    groupObjectId: adminGroup,
  });
  const logged = [];
  const settings = { store, tenantId, clock: Date.now, administratorEvidence };
  const compatibility = {
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
  };
  const notifier = createNotifier({
    store,
    tenantId,
    administratorEvidence,
    logger: (entry) => logged.push(entry),
  });
  const content = createContentServices({ ...settings, ...compatibility });
  const review = createReviewServices({ ...settings, notifier });
  const comments = createCommentServices({
    ...settings,
    ...compatibility,
    notifier,
  });
  const locks = createLockServices({
    ...settings,
    ...compatibility,
    notifier,
  });
  const inbox = createInbox({ ...settings, ...compatibility });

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
        [gail, "reader"],
        [hal, "reader"],
        [cy, "reader"],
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
  const doc = (
    await content.create({
      actor: pat,
      input: {
        folderId: desk.id,
        title: "Shop",
        kind: "diagram",
        yaml: diagram,
        schemaVersion: "1",
        dependencySelections: [],
      },
      requestId: randomUUID(),
    })
  ).value;
  // Published, so the folder's readers can open (and comment on) it.
  async function publish(author) {
    const { head_revision_id: head, publication_id: expectedPublicationId } =
      await row(doc.id);
    const proposal = await review.submit({
      actor: author,
      input: {
        targetDocumentId: doc.id,
        submittedDocumentId: doc.id,
        submittedRevisionId: head,
        expectedPublicationId,
        summary: "Share it.",
      },
      requestId: randomUUID(),
    });
    return { proposal, head, expectedPublicationId };
  }
  async function approve({ proposal, head, expectedPublicationId }) {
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
  }
  await approve(await publish(pat));
  await db.query("DELETE FROM notification_entries");

  /** Stored entries: `{ who, event, count, read }` by recipient name. */
  const people = { pat, dave, ann, eve, bea, out, gail, hal, cy };
  const nameOf = Object.fromEntries(
    Object.entries(people).map(([n, p]) => [p.id, n]),
  );
  async function stored(where = "TRUE", values = []) {
    const { rows } = await db.query(
      `SELECT recipient_id, event, burst_count, read_at, thread_id, proposal_id
         FROM notification_entries WHERE ${where}
        ORDER BY created_at, id`,
      values,
    );
    return rows.map((r) => ({
      who: nameOf[r.recipient_id],
      event: r.event,
      count: r.burst_count,
      read: r.read_at !== null,
      threadId: r.thread_id,
      proposalId: r.proposal_id,
    }));
  }
  const ofThread = async (threadId) =>
    (await stored("thread_id=$1", [threadId]))
      .map((e) => `${e.who}:${e.event}:${e.count}`)
      .sort();
  const clear = () => db.query("DELETE FROM notification_entries");
  // DG-339: a delivery commits one `inbox.changed` change notice per person
  // it wrote an entry for (new or joined), naming only that person, with a
  // generated request ID: by name, sorted.
  const outboxHead = async () =>
    (
      await db.query(
        "SELECT coalesce(max(sequence),0)::text AS s FROM event_outbox",
      )
    ).rows[0].s;
  const inboxNotices = async (from) => {
    const { rows } = await db.query(
      "SELECT resource_id, request_id FROM event_outbox WHERE type='inbox.changed' AND sequence>$1 ORDER BY sequence",
      [from],
    );
    for (const r of rows) assert.match(r.request_id, /^inbox-[0-9a-f-]{36}$/);
    return rows.map((r) => nameOf[r.resource_id] ?? r.resource_id).sort();
  };
  const create = (actor, extra = {}) =>
    comments.createThread({
      actor,
      documentId: doc.id,
      requestId: randomUUID(),
      anchor: { kind: "element", elementId: "a" },
      body: "Looks off.",
      ...extra,
    });
  const reply = (actor, threadId, extra = {}) =>
    comments.reply({
      actor,
      threadId,
      requestId: randomUUID(),
      body: "Still off.",
      ...extra,
    });

  let thread;
  await t.test("a new thread reaches the document's owners", async () => {
    // Bea reads the publication, so her thread is on it and every reader sees it.
    const mark = await outboxHead();
    thread = (await create(bea)).thread;
    assert.deepEqual(await ofThread(thread.id), [
      "dave:comment-new:1",
      "pat:comment-new:1",
    ]);
    assert.deepEqual(await inboxNotices(mark), ["dave", "pat"]);
  });

  await t.test(
    "a reply reaches owners and participants; a mention is comment-mention",
    async () => {
      await clear();
      const mark = await outboxHead();
      await reply(eve, thread.id, { mentions: [pat.id] });
      assert.deepEqual(await ofThread(thread.id), [
        "bea:comment-reply:1",
        "dave:comment-reply:1",
        "pat:comment-mention:1",
      ]);
      assert.deepEqual(await inboxNotices(mark), ["bea", "dave", "pat"]);
    },
  );

  await t.test(
    "the listed entry names the actor, thread and count",
    async () => {
      const page = await inbox.list({ actor: pat, position: null, limit: 50 });
      validateManagedModel("InboxPage", {
        items: page.items,
        nextCursor: null,
      });
      assert.equal(page.items.length, 1);
      const [e] = page.items;
      assert.equal(e.event, "comment-mention");
      assert.equal(e.actor.displayName, "Eve");
      assert.equal(e.threadId, thread.id);
      assert.equal(e.count, 1);
      assert.equal(e.document.title, "Shop");
      assert.equal("part" in e, false);
      assert.deepEqual(await inbox.unread({ actor: pat }), {
        unread: 1,
        more: false,
      });
    },
  );

  await t.test("resolve and reopen notify the same people", async () => {
    await clear();
    await comments.updateThread({
      actor: pat,
      threadId: thread.id,
      requestId: randomUUID(),
      status: "resolved",
    });
    await comments.updateThread({
      actor: pat,
      threadId: thread.id,
      requestId: randomUUID(),
      status: "open",
    });
    assert.deepEqual(await ofThread(thread.id), [
      "bea:comment-reopened:1",
      "bea:comment-resolved:1",
      "dave:comment-reopened:1",
      "dave:comment-resolved:1",
      "eve:comment-reopened:1",
      "eve:comment-resolved:1",
    ]);
  });

  await t.test(
    "a mention of Administrators reaches every current administrator once",
    async () => {
      await clear();
      const t2 = (await create(cy, { mentionGroups: ["administrators"] }))
        .thread;
      assert.deepEqual(await ofThread(t2.id), [
        "dave:comment-new:1",
        "gail:comment-mention:1",
        "hal:comment-mention:1",
        "pat:comment-new:1",
      ]);
      // A mention of Owners turns the owners' entries into mentions.
      await clear();
      await reply(cy, t2.id, { mentionGroups: ["owners"] });
      assert.deepEqual(await ofThread(t2.id), [
        "dave:comment-mention:1",
        "pat:comment-mention:1",
      ]);
    },
  );

  await t.test(
    "five replies within 10 minutes are one entry; an older one takes no more",
    async () => {
      await clear();
      const t3 = (await create(bea)).thread;
      await clear();
      for (let i = 0; i < 3; i++) await reply(eve, t3.id);
      // Dave reads it; the next reply makes it unread again.
      await db.query(
        "UPDATE notification_entries SET read_at=clock_timestamp() WHERE recipient_id=$1",
        [dave.id],
      );
      for (let i = 0; i < 2; i++) {
        // A joined entry is announced too (it is unread again).
        const mark = await outboxHead();
        await reply(eve, t3.id);
        assert.ok((await inboxNotices(mark)).includes("dave"));
      }
      const daves = await stored("recipient_id=$1", [dave.id]);
      assert.equal(daves.length, 1);
      assert.equal(daves[0].count, 5);
      assert.equal(daves[0].read, false);
      const [listed] = (
        await inbox.list({ actor: dave, position: null, limit: 50 })
      ).items;
      assert.equal(listed.count, 5);
      assert.equal(listed.actor.displayName, "Eve");
      // The entry's first event is now 11 minutes old: a sixth reply starts
      // a new entry.
      await db.query(
        "UPDATE notification_entries SET created_at=created_at - interval '11 minutes'",
      );
      await reply(eve, t3.id);
      assert.deepEqual(
        (await stored("recipient_id=$1", [dave.id])).map((e) => e.count),
        [5, 1],
      );
      // Another actor's reply of the same kind joins the fresh entry.
      await reply(ann, t3.id);
      assert.deepEqual(
        (await stored("recipient_id=$1", [dave.id])).map((e) => e.count),
        [5, 2],
      );
    },
  );

  await t.test("the actor never hears of their own event", async () => {
    await clear();
    const mark = await outboxHead();
    const t4 = (await create(pat, { mentions: [pat.id, dave.id] })).thread;
    await reply(pat, t4.id, { mentions: [pat.id] });
    const all = await stored();
    assert.ok(all.length > 0);
    assert.ok(all.every((e) => e.who !== "pat"));
    const notices = await inboxNotices(mark);
    assert.ok(notices.length > 0);
    assert.ok(!notices.includes("pat"));
  });

  await t.test("a muted participant gets nothing for that thread", async () => {
    await clear();
    const t5 = (await create(eve)).thread;
    await comments.setMute({ actor: eve, threadId: t5.id, muted: true });
    await reply(bea, t5.id, { mentions: [eve.id] });
    assert.deepEqual(await ofThread(t5.id), [
      "dave:comment-new:1",
      "dave:comment-reply:1",
      "pat:comment-new:1",
      "pat:comment-reply:1",
    ]);
  });

  await t.test(
    "muting a document stops its comment entries; watching brings a reader in",
    async () => {
      await clear();
      assert.deepEqual(await inbox.watch({ actor: dave, documentId: doc.id }), {
        state: "default",
      });
      assert.deepEqual(
        await inbox.setWatch({
          actor: dave,
          documentId: doc.id,
          state: "mute",
        }),
        { state: "mute" },
      );
      assert.deepEqual(
        await inbox.setWatch({ actor: cy, documentId: doc.id, state: "watch" }),
        { state: "watch" },
      );
      const t6 = (await create(eve, { mentions: [dave.id] })).thread;
      assert.deepEqual(await ofThread(t6.id), [
        "cy:comment-new:1",
        "pat:comment-new:1",
      ]);
      // Back to the default: Dave hears again, Cy no longer.
      await inbox.setWatch({
        actor: dave,
        documentId: doc.id,
        state: "default",
      });
      await inbox.setWatch({ actor: cy, documentId: doc.id, state: "default" });
      await clear();
      await create(eve);
      assert.deepEqual((await stored()).map((e) => e.who).sort(), [
        "dave",
        "pat",
      ]);
      await assert.rejects(
        inbox.setWatch({ actor: out, documentId: doc.id, state: "watch" }),
        refused("not-found"),
      );
      await assert.rejects(
        async () =>
          inbox.setWatch({ actor: cy, documentId: doc.id, state: "loud" }),
        refused("invalid-input"),
      );
    },
  );

  await t.test("a switched-off event kind writes nothing", async () => {
    await clear();
    // DG-150: no system mail here, so change email is unavailable.
    const noMail = { email: "off", emailAvailable: false };
    assert.deepEqual(await inbox.settings({ actor: dave }), {
      offEvents: [],
      ...noMail,
    });
    assert.deepEqual(
      await inbox.setSettings({
        actor: dave,
        offEvents: ["comment-reply", "comment-new"],
      }),
      { offEvents: ["comment-new", "comment-reply"], ...noMail },
    );
    const t7 = (await create(eve)).thread;
    await reply(bea, t7.id);
    await reply(bea, t7.id, { mentions: [dave.id] });
    assert.deepEqual(
      (await stored("recipient_id=$1", [dave.id])).map((e) => e.event),
      ["comment-mention"],
    );
    await assert.rejects(
      async () =>
        inbox.setSettings({ actor: dave, offEvents: ["part-withdrawn"] }),
      refused("invalid-input"),
    );
    await assert.rejects(
      async () =>
        inbox.setSettings({
          actor: dave,
          offEvents: ["comment-new", "comment-new"],
        }),
      refused("invalid-input"),
    );
    await inbox.setSettings({ actor: dave, offEvents: [] });
  });

  await t.test(
    "a mentioned person without access sees no listed or counted entry",
    async () => {
      await clear();
      await create(eve, { mentions: [out.id] });
      assert.equal(
        (await stored("recipient_id=$1", [out.id])).length,
        1,
        "the mention is delivered and checked when read",
      );
      assert.deepEqual(
        (await inbox.list({ actor: out, position: null, limit: 50 })).items,
        [],
      );
      assert.deepEqual(await inbox.unread({ actor: out }), {
        unread: 0,
        more: false,
      });
    },
  );

  await t.test("fan-out above the cap is truncated and logged", async () => {
    await clear();
    const small = createNotifier({
      store,
      tenantId,
      administratorEvidence,
      recipientCap: 2,
      logger: (entry) => logged.push(entry),
    });
    const t8 = (await create(eve)).thread;
    await clear();
    logged.length = 0;
    assert.equal(
      await small.deliver({
        event: "comment-reply",
        actorId: bea.id,
        documentId: doc.id,
        threadId: t8.id,
        commentId: null,
        mentions: [ann.id, cy.id, gail.id],
        mentionGroups: [],
      }),
      2,
    );
    assert.equal((await stored()).length, 2);
    assert.deepEqual(logged, [
      { event: "notification-fanout-truncated", kind: "comment-reply", cap: 2 },
    ]);
    // A bad note is logged and delivers nothing; it never throws.
    logged.length = 0;
    assert.equal(await small.deliver({ event: "part-withdrawn" }), 0);
    assert.equal(logged[0].event, "notification-delivery-failed");
  });

  await t.test("Ask to take over reaches the lock's holder", async () => {
    await clear();
    await locks.acquire({
      actor: ann,
      documentId: doc.id,
      requestId: randomUUID(),
    });
    await locks.requestTakeover({ actor: dave, documentId: doc.id });
    assert.deepEqual(
      (await stored()).map((e) => `${e.who}:${e.event}`),
      ["ann:lock-takeover-request"],
    );
    const [e] = (await inbox.list({ actor: ann, position: null, limit: 50 }))
      .items;
    assert.equal(e.event, "lock-takeover-request");
    assert.equal(e.actor.displayName, "Dave");
    assert.equal(e.document.documentId, doc.id);
    await locks.release({ actor: ann, documentId: doc.id });
  });

  await t.test(
    "a submission reaches the folder's owners, a decision its author",
    async () => {
      await clear();
      // A proposal is its author's own revision: Ann saves one first.
      await content.save({
        actor: ann,
        input: {
          expectedRevisionId: (await row(doc.id)).head_revision_id,
          yaml: diagram.replace("  - id: b\n", "  - id: b\n  - id: c\n"),
          schemaVersion: "1",
          summary: "Save",
          reviewBasePublicationId: (await row(doc.id)).publication_id,
        },
        documentId: doc.id,
        ifMatch: aggregateEtag({
          tenantId,
          kind: "document",
          id: doc.id,
          version: (await row(doc.id)).version,
        }),
        requestId: randomUUID(),
      });
      let mark = await outboxHead();
      const submitted = await publish(ann);
      const { proposal } = submitted;
      assert.deepEqual(
        (await stored()).map((e) => `${e.who}:${e.event}`).sort(),
        ["dave:review-requested", "pat:review-requested"],
      );
      assert.deepEqual(await inboxNotices(mark), ["dave", "pat"]);
      await clear();
      mark = await outboxHead();
      await approve(submitted);
      const decided = await stored();
      assert.deepEqual(
        decided.map((e) => `${e.who}:${e.event}`),
        ["ann:review-decided"],
      );
      assert.deepEqual(await inboxNotices(mark), ["ann"]);
      assert.equal(decided[0].proposalId, proposal.id);
      const [e] = (await inbox.list({ actor: ann, position: null, limit: 50 }))
        .items;
      assert.equal(e.event, "review-decided");
      assert.equal(e.proposalId, proposal.id);
    },
  );

  await t.test("the watch and settings routes", async () => {
    const pagination = createCursorPagination(
      createCursorCodec({ keys: [{ id: "t", key: Buffer.alloc(32, 7) }] }),
    );
    const routes = compileRoutes([inboxRoutes]);
    const adapter = inboxAdapter({ inbox, pagination, tenantId });
    async function call(actor, method, target, body) {
      const route = routes(target, method);
      assert.ok(route, `${method} ${target}`);
      const text = body === undefined ? "" : JSON.stringify(body);
      const req = Object.assign(
        Readable.from(text ? [Buffer.from(text)] : []),
        {
          method,
          url: target,
          headersDistinct: {
            cookie: [`__Host-atlas_session=${"S".repeat(43)}`],
            ...(method === "PUT"
              ? {
                  origin: ["https://atlas.test"],
                  "x-csrf-token": ["C".repeat(43)],
                  "content-type": ["application/json"],
                }
              : {}),
          },
        },
      );
      const res = {
        headers: {},
        setHeader(k, v) {
          this.headers[k] = v;
        },
        writeHead(status, headers) {
          this.status = status;
          Object.assign(this.headers, headers);
        },
        end(chunk) {
          this.body = chunk;
        },
      };
      try {
        await route.handler({
          req,
          res,
          dependencies: {
            identity: {
              authenticate: async () => actor,
              authenticateUnsafe(input) {
                return unsafeThenAuthenticate(this, input);
              },
              assertUnsafe: async () => {},
            },
            inbox: adapter,
          },
        });
        return {
          status: res.status ?? res.statusCode,
          body: res.body === undefined ? undefined : JSON.parse(res.body),
        };
      } catch (error) {
        return publicError(error);
      }
    }
    const watch = `/api/v1/documents/${doc.id}/watch`;
    assert.deepEqual(await call(cy, "GET", watch), {
      status: 200,
      body: { state: "default" },
    });
    assert.deepEqual(await call(cy, "PUT", watch, { state: "watch" }), {
      status: 200,
      body: { state: "watch" },
    });
    assert.equal((await call(cy, "PUT", watch, { state: "x" })).status, 400);
    assert.equal(
      (await call(cy, "PUT", watch, { state: "mute", extra: 1 })).status,
      400,
    );
    assert.equal((await call(out, "GET", watch)).status, 404);
    const settingsPath = "/api/v1/me/notification-settings";
    assert.deepEqual(
      await call(cy, "PUT", settingsPath, { offEvents: ["review-decided"] }),
      {
        status: 200,
        body: {
          offEvents: ["review-decided"],
          email: "off",
          emailAvailable: false,
        },
      },
    );
    assert.deepEqual(await call(cy, "GET", settingsPath), {
      status: 200,
      body: {
        offEvents: ["review-decided"],
        email: "off",
        emailAvailable: false,
      },
    });
    // DG-150: the email choice travels with the switches and is kept.
    assert.deepEqual(
      await call(cy, "PUT", settingsPath, {
        offEvents: ["review-decided"],
        email: "daily",
      }),
      {
        status: 200,
        body: {
          offEvents: ["review-decided"],
          email: "daily",
          emailAvailable: false,
        },
      },
    );
    assert.equal(
      (await call(cy, "PUT", settingsPath, { offEvents: [] })).body.email,
      "daily",
    );
    for (const bad of [
      { offEvents: [], email: "weekly" },
      { offEvents: [], email: 1 },
      { offEvents: [], email: "off", extra: 1 },
      { email: "off" },
    ])
      assert.equal(
        (await call(cy, "PUT", settingsPath, bad)).status,
        400,
        JSON.stringify(bad),
      );
    assert.equal(
      (await call(cy, "PUT", settingsPath, { offEvents: "comment-new" }))
        .status,
      400,
    );
  });
});
