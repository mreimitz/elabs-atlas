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
  INBOX_RETENTION,
  createInbox,
} from "../../server/managed/notification-services.mjs";
import {
  createCursorCodec,
  createCursorPagination,
} from "../../server/managed/cursors.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { CONTENT_RENDERER } from "../../server/managed/source-selection.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { compileRoutes } from "../../server/managed/routes/table.mjs";
import {
  inboxAdapter,
  inboxRoutes,
} from "../../server/managed/routes/inbox.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";

/**
 * DG-143 step 3 on PostgreSQL: approving a part (its first publication
 * included) and trashing a published part write inbox entries for the owners
 * of the `doc` documents that use it, never for the approver, the proposal's
 * author or the person who trashed it, and never for diagram owners. The
 * inbox routes recheck every entry at read time, keep each person's entries
 * to themselves, mark one or all read, and keep the newest 500.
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

test("the owner inbox on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_inbox_${randomUUID().replaceAll("-", "")}`;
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
  // Pat authors the part, Dave approves; Ann owns the document using it;
  // Bob owns a diagram using it; Eve is anyone else.
  const ann = await employee("Ann"),
    pat = await employee("Pat"),
    dave = await employee("Dave"),
    bob = await employee("Bob"),
    eve = await employee("Eve");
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
  const content = createContentServices({
    ...settings,
    administratorEvidence,
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
  });
  const review = createReviewServices({ ...settings, administratorEvidence });
  const deletion = createDeletionServices(settings);
  const inbox = createInbox({ ...settings, administratorEvidence, directory });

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
      [bob, "reader"],
    ]),
    desk = await folder("Desk", [
      [ann, "contributor"],
      [bob, "contributor"],
    ]);
  const revoke = async (folderId, actor) => {
    await db.query(
      "DELETE FROM folder_grants WHERE folder_id=$1 AND object_id=$2",
      [folderId, actor.objectId],
    );
    await db.query("UPDATE policy_state SET epoch=epoch+1");
  };
  const restoreGrant = (folderId, actor, role) =>
    store.transaction((tx) => grant(tx, folderId, actor, role), {
      policyMutation: true,
    });

  const row = async (id) =>
    (
      await db.query(
        "SELECT head_revision_id,publication_id,version,deleted_at FROM documents WHERE id=$1",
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
  const create = async (actor, folderId, title, kind, text, extra = {}) =>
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
          ...extra,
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
        reviewBasePublicationId: (await row(id)).publication_id,
      },
      documentId: id,
      ifMatch: await etagOf(id),
      requestId: randomUUID(),
    });
  /** `by` (the head's author) proposes `documentId`'s head in place, Dave approves; the publication id. */
  async function publish(documentId, by = pat) {
    const { head_revision_id: head, publication_id: expectedPublicationId } =
      await row(documentId);
    const proposal = await review.submit({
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
  const trash = async (actor, id) =>
    deletion.deleteDocument({
      actor,
      documentId: id,
      ifMatch: await etagOf(id),
      requestId: randomUUID(),
    });
  const edges = async (target) =>
    (
      await db.query(
        "SELECT source_document_id AS s, role FROM reference_edges WHERE target_document_id=$1",
        [target],
      )
    ).rows
      .map((r) => `${r.s}:${r.role}`)
      .sort();
  /** Every stored entry of `who`, newest first (no access check). */
  const stored = async (who) =>
    (
      await db.query(
        `SELECT id, event, document_id, part_document_id, publication_id, read_at
           FROM notification_entries WHERE recipient_id=$1
          ORDER BY created_at DESC, id DESC`,
        [who.id],
      )
    ).rows;
  const doc = (title) => `# ${title}\n\n::diagram{ref=ws/PART}\n`;

  // The part, and Ann's document using it before its first publication.
  const part = await create(pat, parts.id, "Part", "component", PART_YAML);
  const annDoc = await create(
    ann,
    desk.id,
    "Ann notes",
    "doc",
    doc("Ann notes").replace("PART", part.id),
  );

  const pagination = createCursorPagination(
    createCursorCodec({ keys: [{ id: "t", key: Buffer.alloc(32, 7) }] }),
  );
  const routes = compileRoutes([inboxRoutes]);
  const adapter = inboxAdapter({ inbox, pagination, tenantId });
  /** One request through the mounted route: `{ status, body }` or the public error. */
  async function call(actor, method, target, using = adapter) {
    const path = target.split("?")[0];
    const route = routes(path, method);
    assert.ok(route, `${method} ${path}`);
    const req = {
      method,
      url: target,
      headersDistinct: {
        cookie: [`__Host-atlas_session=${"S".repeat(43)}`],
        ...(method === "POST"
          ? { origin: ["https://atlas.test"], "x-csrf-token": ["C".repeat(43)] }
          : {}),
      },
    };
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
        dependencies: {
          identity: {
            authenticate: async () => actor,
            authenticateUnsafe(input) {
              return unsafeThenAuthenticate(this, input);
            },
            assertUnsafe: async () => {},
          },
          inbox: using,
        },
      });
      return {
        status: res.status,
        body: res.body === undefined ? undefined : JSON.parse(res.body),
      };
    } catch (error) {
      return publicError(error);
    }
  }
  /** Every listed entry of `actor`, following nextCursor until null. */
  async function list(actor, limit) {
    const items = [];
    let cursor = null,
      pages = 0;
    do {
      const query = [
        ...(cursor ? [`cursor=${encodeURIComponent(cursor)}`] : []),
        ...(limit ? [`limit=${limit}`] : []),
      ].join("&");
      const page = await call(
        actor,
        "GET",
        `/api/v1/me/inbox${query ? `?${query}` : ""}`,
      );
      assert.equal(page.status, 200, JSON.stringify(page));
      validateManagedModel("InboxPage", page.body);
      items.push(...page.body.items);
      cursor = page.body.nextCursor;
      assert.ok(++pages < 50, "the walk ends");
    } while (cursor !== null);
    return items;
  }
  const unread = async (actor) => {
    const r = await call(actor, "GET", "/api/v1/me/inbox/unread");
    assert.equal(r.status, 200, JSON.stringify(r));
    validateManagedModel("InboxUnread", r.body);
    return r.body;
  };
  const brief = (items) =>
    items.map((e) => `${e.event}:${e.part.publicationNumber}:${e.read}`);
  // DG-339: a transaction that writes or marks inbox entries commits one
  // `inbox.changed` change notice per person it wrote for, naming only that
  // person, with a generated request ID (no document, entry or sender).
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
    return rows.map((r) => r.resource_id);
  };

  await t.test(
    "a first publication notifies the using document's owner",
    async () => {
      assert.deepEqual(await edges(part.id), [`${annDoc.id}:head`]);
      const mark = await outboxHead();
      const pub1 = await publish(part.id);
      assert.deepEqual(
        await inboxNotices(mark),
        [ann.id],
        "the publication announces Ann's inbox once, and nobody else's",
      );
      const rows = await stored(ann);
      assert.equal(rows.length, 1);
      assert.deepEqual(
        {
          event: rows[0].event,
          document: rows[0].document_id,
          part: rows[0].part_document_id,
          publication: rows[0].publication_id,
          read: rows[0].read_at,
        },
        {
          event: "part-republished",
          document: annDoc.id,
          part: part.id,
          publication: pub1,
          read: null,
        },
      );
      const [entry] = await list(ann);
      assert.deepEqual(entry, {
        id: rows[0].id,
        event: "part-republished",
        createdAt: entry.createdAt,
        read: false,
        document: { documentId: annDoc.id, title: "Ann notes" },
        part: {
          documentId: part.id,
          kind: "component",
          title: "Part",
          publicationId: pub1,
          publicationNumber: 1,
        },
      });
      assert.ok(Number.isFinite(Date.parse(entry.createdAt)));
      assert.deepEqual(await unread(ann), { unread: 1, more: false });
      for (const who of [pat, dave, bob, eve])
        assert.equal((await stored(who)).length, 0);
    },
  );

  // Documents of the approver and the proposal's author and Bob's diagram
  // use the part too.
  const pub1 = (await row(part.id)).publication_id;
  const daveDoc = await create(
    dave,
    desk.id,
    "Dave notes",
    "doc",
    doc("Dave notes").replace("PART", part.id),
  );
  const patDoc = await create(
    pat,
    desk.id,
    "Pat notes",
    "doc",
    doc("Pat notes").replace("PART", part.id),
  );
  const bobMap = await create(
    bob,
    desk.id,
    "Bob map",
    "diagram",
    `diagram: "1"\ntitle: Bob map\nnodes:\n  - id: a\n    ref: ws/components/part\n`,
    {
      dependencySelections: [
        {
          kind: "diagram",
          reference: "ws/components/part",
          source: { type: "publication", publicationId: pub1 },
        },
      ],
    },
  );

  await t.test(
    "a republication skips the approver, the author and diagrams",
    async () => {
      assert.deepEqual(
        await edges(part.id),
        [
          `${annDoc.id}:head`,
          `${daveDoc.id}:head`,
          `${patDoc.id}:head`,
          `${bobMap.id}:head`,
        ].sort(),
      );
      await save(pat, part.id, `${PART_YAML}  - id: y\n`);
      const mark = await outboxHead();
      const pub2 = await publish(part.id);
      assert.deepEqual(await inboxNotices(mark), [ann.id]);
      const rows = await stored(ann);
      assert.deepEqual(
        rows.map((r) => [r.event, r.publication_id]),
        [
          ["part-republished", pub2],
          ["part-republished", pub1],
        ],
      );
      for (const who of [pat, dave, bob, eve])
        assert.equal((await stored(who)).length, 0, who.displayName);
      assert.deepEqual(brief(await list(ann)), [
        "part-republished:2:false",
        "part-republished:1:false",
      ]);
      // Pages of one walk every entry once, newest first.
      assert.deepEqual(
        (await list(ann, 1)).map((e) => e.id),
        rows.map((r) => r.id),
      );
      assert.deepEqual(await unread(ann), { unread: 2, more: false });
    },
  );

  await t.test(
    "an entry is withheld while Ann may not read the part or her document",
    async () => {
      // Grants come back even when an assertion fails, so later subtests
      // never inherit a revoked grant.
      await revoke(parts.id, ann);
      try {
        assert.deepEqual(await list(ann), []);
        assert.deepEqual(await unread(ann), { unread: 0, more: false });
      } finally {
        await restoreGrant(parts.id, ann, "contributor");
      }
      assert.equal((await list(ann)).length, 2);
      assert.deepEqual(await unread(ann), { unread: 2, more: false });

      await revoke(desk.id, ann);
      try {
        assert.deepEqual(await list(ann), []);
        assert.deepEqual(await unread(ann), { unread: 0, more: false });
      } finally {
        await restoreGrant(desk.id, ann, "contributor");
      }
      assert.equal((await list(ann)).length, 2);
      assert.deepEqual(await unread(ann), { unread: 2, more: false });
    },
  );

  await t.test("nobody else lists, counts or marks Ann's entries", async () => {
    const [first] = await stored(ann);
    const mark = await outboxHead();
    assert.deepEqual(await list(eve), []);
    assert.deepEqual(await unread(eve), { unread: 0, more: false });
    const foreign = await call(
      eve,
      "POST",
      `/api/v1/me/inbox/${first.id}/read`,
    );
    const unknown = await call(
      eve,
      "POST",
      `/api/v1/me/inbox/${randomUUID()}/read`,
    );
    assert.deepEqual(foreign, unknown);
    assert.equal(foreign.status, 404);
    assert.equal(foreign.code, "not-found");
    assert.equal(
      (await call(eve, "POST", "/api/v1/me/inbox/read-all")).status,
      204,
    );
    assert.equal((await stored(ann)).filter((r) => r.read_at).length, 0);
    assert.deepEqual(await inboxNotices(mark), [], "nothing changed");
    // Ann's cursor is hers alone.
    const page = await call(ann, "GET", "/api/v1/me/inbox?limit=1");
    const cursor = encodeURIComponent(page.body.nextCursor);
    const stolen = await call(
      eve,
      "GET",
      `/api/v1/me/inbox?cursor=${cursor}&limit=1`,
    );
    assert.deepEqual(
      { status: stolen.status, code: stolen.code },
      {
        status: 400,
        code: "invalid-cursor",
      },
    );
    // A personal API key never reaches the inbox.
    await assert.rejects(
      async () => inbox.list({ actor: { ...ann, credential: "api-key" } }),
      (e) => e.code === "not-found",
    );
  });

  await t.test("marking one entry, then all", async () => {
    const [, oldest] = await stored(ann);
    let mark = await outboxHead();
    assert.equal(
      (await call(ann, "POST", `/api/v1/me/inbox/${oldest.id}/read`)).status,
      204,
    );
    assert.deepEqual(await inboxNotices(mark), [ann.id]);
    // Marking again keeps it read, and announces nothing.
    mark = await outboxHead();
    assert.equal(
      (await call(ann, "POST", `/api/v1/me/inbox/${oldest.id}/read`)).status,
      204,
    );
    assert.deepEqual(await inboxNotices(mark), []);
    assert.deepEqual(brief(await list(ann)), [
      "part-republished:2:false",
      "part-republished:1:true",
    ]);
    assert.deepEqual(await unread(ann), { unread: 1, more: false });
    mark = await outboxHead();
    assert.equal(
      (await call(ann, "POST", "/api/v1/me/inbox/read-all")).status,
      204,
    );
    assert.deepEqual(await inboxNotices(mark), [ann.id]);
    assert.deepEqual(await unread(ann), { unread: 0, more: false });
    assert.ok((await stored(ann)).every((r) => r.read_at !== null));
    // With nothing left unread, marking all announces nothing.
    mark = await outboxHead();
    assert.equal(
      (await call(ann, "POST", "/api/v1/me/inbox/read-all")).status,
      204,
    );
    assert.deepEqual(await inboxNotices(mark), []);
  });

  await t.test(
    "trashing the part withdraws it; restoring writes nothing",
    async () => {
      const pub2 = (await row(part.id)).publication_id;
      const mark = await outboxHead();
      await trash(pat, part.id);
      // The part comes back even when an assertion fails.
      try {
        // Ann's and Dave's inboxes, once each, in the trash's transaction.
        assert.deepEqual(
          (await inboxNotices(mark)).sort(),
          [ann.id, dave.id].sort(),
        );
        const rows = await stored(ann);
        assert.deepEqual(
          [rows[0].event, rows[0].publication_id, rows[0].read_at],
          ["part-withdrawn", pub2, null],
        );
        assert.equal(rows.length, 3);
        // Dave is not the one who trashed it; Pat is; Bob owns a diagram.
        assert.deepEqual(
          (await stored(dave)).map((r) => [r.event, r.document_id]),
          [["part-withdrawn", daveDoc.id]],
        );
        assert.equal((await stored(pat)).length, 0);
        assert.equal((await stored(bob)).length, 0);
        // In the trash, the publications of the republished entries are not
        // readable; the withdrawn entry is.
        assert.deepEqual(brief(await list(ann)), ["part-withdrawn:2:false"]);
        assert.deepEqual(await unread(ann), { unread: 1, more: false });
        // Without read access to the part, the withdrawn entry is withheld too.
        await revoke(parts.id, ann);
        try {
          assert.deepEqual(await list(ann), []);
          assert.deepEqual(await unread(ann), { unread: 0, more: false });
        } finally {
          await restoreGrant(parts.id, ann, "contributor");
        }
        assert.deepEqual(brief(await list(ann)), ["part-withdrawn:2:false"]);
      } finally {
        await deletion.restoreDeleted({
          actor: pat,
          documentId: part.id,
          input: {},
          ifMatch: await etagOf(part.id),
          requestId: randomUUID(),
        });
      }
      assert.equal((await row(part.id)).deleted_at, null);
      assert.equal((await stored(ann)).length, 3);
      assert.equal((await stored(dave)).length, 1);
      assert.deepEqual(brief(await list(ann)), [
        "part-withdrawn:2:false",
        "part-republished:2:true",
        "part-republished:1:true",
      ]);
    },
  );

  await t.test("a part without a publication withdraws nothing", async () => {
    const draft = await create(
      pat,
      parts.id,
      "Draft part",
      "component",
      PART_YAML.replace("Part", "Draft part"),
    );
    await create(
      ann,
      desk.id,
      "Ann draft notes",
      "doc",
      doc("Ann draft notes").replace("PART", draft.id),
    );
    const before = (await stored(ann)).length;
    await trash(pat, draft.id);
    assert.equal((await stored(ann)).length, before);
  });

  // A folder only Pat and Dave reach, and a document there Ann cannot read:
  // stored entries naming it are withheld from Ann.
  const vault = await folder("Vault", []);
  const vaultDoc = await create(
    pat,
    vault.id,
    "Vault notes",
    "doc",
    "# Vault notes\n\nBody.\n",
  );
  /** `count` stored unread entries of `who` naming `documentId`, one second apart after `from`; their ids. */
  const seed = async (who, documentId, count, from, publicationId) =>
    (
      await db.query(
        `INSERT INTO notification_entries
                (id, recipient_id, document_id, part_document_id, event, publication_id, created_at)
         SELECT gen_random_uuid(), $1, $2, $3, 'part-republished', $4,
                $5::timestamptz + make_interval(secs => g)
           FROM generate_series(1, $6::int) AS g
         RETURNING id`,
        [who.id, documentId, part.id, publicationId, from, count],
      )
    ).rows.map((r) => r.id);
  /** A time after every entry written so far. */
  const later = () => new Date(Date.now() + 3600000).toISOString();
  let pagePublication = null;
  const unseed = (ids) =>
    db.query("DELETE FROM notification_entries WHERE id=ANY($1::uuid[])", [
      ids,
    ]);

  await t.test("a using document in the trash gets no entry", async () => {
    const gone = await create(
      ann,
      desk.id,
      "Ann old notes",
      "doc",
      doc("Ann old notes").replace("PART", part.id),
    );
    await trash(ann, gone.id);
    assert.ok((await row(gone.id)).deleted_at);
    // The trashed source keeps its rows in the index.
    assert.ok((await edges(part.id)).includes(`${gone.id}:head`));
    await save(pat, part.id, `${PART_YAML}  - id: t\n`);
    const pub = await publish(part.id);
    assert.deepEqual(
      (await stored(ann))
        .filter((r) => r.publication_id === pub)
        .map((r) => r.document_id),
      [annDoc.id],
    );
  });

  await t.test(
    "a document pinning the part only through its publication gets an entry",
    async () => {
      const page = await create(
        ann,
        desk.id,
        "Ann page",
        "doc",
        doc("Ann page").replace("PART", part.id),
      );
      pagePublication = await publish(page.id, ann);
      await save(ann, page.id, "# Ann page\n\nNo parts.\n");
      assert.deepEqual(
        (await edges(part.id)).filter((e) => e.startsWith(page.id)),
        [`${page.id}:publication`],
      );
      await save(pat, part.id, `${PART_YAML}  - id: u\n`);
      const pub = await publish(part.id);
      const rows = (await stored(ann)).filter((r) => r.publication_id === pub);
      assert.deepEqual(
        rows.map((r) => r.document_id).sort(),
        [annDoc.id, page.id].sort(),
      );
      const listed = await list(ann);
      assert.ok(
        listed.some(
          (e) =>
            e.document.documentId === page.id && e.part.publicationId === pub,
        ),
      );
    },
  );

  await t.test(
    "a private document's entry is listed for its author only",
    async () => {
      // Ann's private copy of her page's publication pins the part.
      const secret = (
        await content.copy({
          actor: ann,
          input: { sourcePublicationId: pagePublication },
          requestId: randomUUID(),
        })
      ).value;
      const copyRow = (
        await db.query("SELECT visibility FROM documents WHERE id=$1", [
          secret.documentId,
        ])
      ).rows[0];
      assert.equal(copyRow.visibility, "private");
      assert.ok((await edges(part.id)).includes(`${secret.documentId}:head`));
      await save(pat, part.id, `${PART_YAML}  - id: v\n`);
      const pub = await publish(part.id);
      const own = (await stored(ann)).find(
        (r) => r.publication_id === pub && r.document_id === secret.documentId,
      );
      assert.ok(own, "the private document's owner gets an entry");
      assert.ok((await list(ann)).some((e) => e.id === own.id));
      // A private document lives in its author's Personal tree, which no
      // other person reaches (moving it into a shared folder is refused, so a
      // folder owner who is not its author cannot exist). Dave, an owner of
      // Desk, holds entries for it and for Ann's shared document in Desk (as
      // after a change of owner): only the shared one is listed.
      const [hidden, shared] = [
        ...(await seed(dave, secret.documentId, 1, later(), pub)),
        ...(await seed(dave, annDoc.id, 1, later(), pub)),
      ];
      const davesList = (await list(dave)).map((e) => e.id);
      assert.ok(!davesList.includes(hidden), "not the private document's");
      assert.ok(davesList.includes(shared), "the shared document's");
      await unseed([hidden, shared]);
    },
  );

  await t.test(
    "withheld unread entries are neither counted nor reflected in more",
    async () => {
      const all = await call(ann, "POST", "/api/v1/me/inbox/read-all");
      assert.equal(all.status, 204);
      assert.deepEqual(await unread(ann), { unread: 0, more: false });
      // The real window and bound: the 100 newest unread entries withheld,
      // one older listed one.
      const seeded = [
        ...(await seed(ann, annDoc.id, 1, "2021-01-01T00:00:00Z", pub1)),
        ...(await seed(ann, vaultDoc.id, 100, "2022-01-01T00:00:00Z", pub1)),
      ];
      assert.deepEqual(await unread(ann), { unread: 1, more: false });
      await unseed(seeded);
    },
  );

  await t.test(
    "a page of withheld entries stops and the next page continues",
    async () => {
      const small = inboxAdapter({
        inbox: createInbox({
          ...settings,
          administratorEvidence,
          directory,
          pageCandidates: 2,
        }),
        pagination,
        tenantId,
      });
      const [newest] = await stored(ann);
      const hidden = await seed(ann, vaultDoc.id, 2, later(), pub1);
      const first = await call(ann, "GET", "/api/v1/me/inbox?limit=1", small);
      assert.equal(first.status, 200, JSON.stringify(first));
      assert.deepEqual(first.body.items, []);
      assert.equal(typeof first.body.nextCursor, "string");
      const next = await call(
        ann,
        "GET",
        `/api/v1/me/inbox?cursor=${encodeURIComponent(first.body.nextCursor)}&limit=1`,
        small,
      );
      assert.equal(next.status, 200, JSON.stringify(next));
      assert.deepEqual(
        next.body.items.map((e) => e.id),
        [newest.id],
      );
      await unseed(hidden);
    },
  );

  await t.test("each person keeps the newest 500 entries", async () => {
    const existing = (await stored(ann)).length;
    // Older entries up to the retention limit, oldest first by a minute each.
    await db.query(
      `INSERT INTO notification_entries
              (id, recipient_id, document_id, part_document_id, event, publication_id, created_at, read_at)
       SELECT gen_random_uuid(), $1, $2, $3, 'part-republished', $4,
              timestamptz '2020-01-01 00:00:00+00' + make_interval(mins => g),
              timestamptz '2020-01-01 00:00:00+00' + make_interval(mins => g)
         FROM generate_series(1, $5::int) AS g`,
      [ann.id, annDoc.id, part.id, pub1, INBOX_RETENTION - existing],
    );
    const full = await stored(ann);
    assert.equal(full.length, INBOX_RETENTION);
    const oldestFirst = full.slice().reverse();
    await save(pat, part.id, `${PART_YAML}  - id: z\n`);
    const pub3 = await publish(part.id);
    const after = await stored(ann);
    assert.equal(after.length, INBOX_RETENTION);
    assert.equal(after[0].publication_id, pub3);
    // One new entry per using document of Ann's: as many of the oldest go.
    const added = after.filter((r) => r.publication_id === pub3).length;
    assert.equal(added, 3, "Ann notes, Ann page and Ann private notes");
    for (const gone of oldestFirst.slice(0, added))
      assert.ok(!after.some((r) => r.id === gone.id), "the oldest are gone");
    assert.ok(after.some((r) => r.id === oldestFirst[added].id));
    assert.equal((await stored(dave)).length, 1, "Dave's entries untouched");
    // The 30 newest unread entries withheld, then Ann's 50 newest listed
    // ones unread: only the listed ones count, and nothing sets more.
    await db.query(
      "UPDATE notification_entries SET read_at=clock_timestamp() WHERE recipient_id=$1",
      [ann.id],
    );
    await db.query(
      "UPDATE notification_entries SET read_at=NULL WHERE id=ANY($1::uuid[])",
      [after.slice(0, 50).map((r) => r.id)],
    );
    await seed(ann, vaultDoc.id, 30, later(), pub1);
    assert.deepEqual(await unread(ann), { unread: 50, more: false });
  });

  await t.test(
    "a story a document embeds as a story part is a part of kind story (DG-224)",
    async () => {
      // Fay: a new person (Ann's inbox is full after the subtest above).
      const fay = await employee("Fay");
      await restoreGrant(parts.id, fay, "contributor");
      await restoreGrant(desk.id, fay, "contributor");
      // Pat's story, first written directly (no create service for the kind until DG-227).
      const story = await store.transaction((tx) =>
        tx.documents.createWithRevision({
          folderId: parts.id,
          ownerId: pat.id,
          title: "Tour",
          kind: "story",
          visibility: "shared",
          revision: {
            sourceBytes: Buffer.from(
              "---\nkind: customer-pitch\ntemplate: corporate\ncustomer: Fixture\ntitle: Tour\n---\n\n--- {#s-open}\n# Opening\n\nThe s-open slide.\n",
            ),
            actorId: pat.id,
            valid: true,
            schemaVersion: "1",
            rendererVersion: CONTENT_RENDERER,
          },
          audit: {
            actorId: pat.id,
            action: "inbox.fixture",
            requestId: randomUUID(),
          },
        }),
      );
      const storyId = story.document?.id ?? story.id;
      const fayDoc = await create(
        fay,
        desk.id,
        "Fay tour",
        "doc",
        `# Fay tour\n\n::section{ref=ws/${storyId}}\n`,
      );
      assert.deepEqual(await edges(storyId), [`${fayDoc.id}:head`]);
      const storyPublication = await publish(storyId);
      const rows = await stored(fay);
      assert.deepEqual(
        rows.map((r) => [
          r.event,
          r.document_id,
          r.part_document_id,
          r.publication_id,
        ]),
        [["part-republished", fayDoc.id, storyId, storyPublication]],
      );
      const [entry] = await list(fay);
      assert.deepEqual(entry.document, {
        documentId: fayDoc.id,
        title: "Fay tour",
      });
      assert.deepEqual(entry.part, {
        documentId: storyId,
        kind: "story",
        title: "Tour",
        publicationId: storyPublication,
        publicationNumber: 1,
      });
    },
  );
});
