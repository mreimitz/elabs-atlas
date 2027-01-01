import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import {
  createViewServices,
  RECENT_CANDIDATES_SQL,
  RECENT_EXCLUDED_KINDS,
  RECENT_SCAN_CAP,
} from "../../server/managed/view-services.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { compileRoutes } from "../../server/managed/routes/table.mjs";
import {
  viewRoutes,
  viewsAdapter,
} from "../../server/managed/routes/views.mjs";
import {
  createCursorCodec,
  createCursorPagination,
} from "../../server/managed/cursors.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { sampleDesignFile } from "../tests/helpers/presentation-brand.mjs";

/**
 * DG-487 on PostgreSQL: GET /api/v1/me/recent, the person's recent work (the
 * contract's "Recent work (DG-487)"). One item per document, the newer of the
 * person's newest web view (not an embed, not an assistant's read) and newest
 * revision; never another person's rows; decided at read time with the
 * listing's policy, so a row leaves when access ends and returns when it is
 * given back; `kind` and `by=assistant` filter; the limit and the cursor hold.
 * Each flag (`lastAction`, `unseen`, `unpublishedChanges`,
 * `changedSinceVisit`) has a case that fails without its rule. Views are
 * stamped with explicit times, never by sleeping. The last case seeds a
 * large history and checks the candidate statement's plan.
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
const PART = `diagram: "1"\ntitle: Part\ncomponent:\n  description: ""\nnodes:\n  - id: x\n`;

test("recent work on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_recent_${randomUUID().replaceAll("-", "")}`;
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

  const T = Date.now();
  const hours = (n) => new Date(T + n * 3600000);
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
        absoluteExpiresAt: new Date(T + 3600000),
        idleExpiresAt: new Date(T + 3600000),
      }),
    );
    const actor = {
      ...subject,
      eligible: true,
      complete: true,
      groupIds: [],
      verifiedAt: T - 1,
      expiresAt: T + 600000,
      writableUntil: T + 600000,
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
  // Ann and Cal contribute to the desk, Pat and Dave own it, Eve and Kim
  // read it, Bob has no access to anything.
  const ann = await employee("Ann"),
    cal = await employee("Cal"),
    pat = await employee("Pat"),
    dave = await employee("Dave"),
    eve = await employee("Eve"),
    kim = await employee("Kim"),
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
  const views = createViewServices({
    ...settings,
    administratorEvidence,
    directory,
    ...compatibility,
  });

  const grant = (tx, folderId, actor, role) =>
    tx.grants.add({
      folderId,
      tenantId,
      principalType: "user",
      objectId: actor.objectId,
      role,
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
        [cal, "contributor"],
        [eve, "reader"],
        [kim, "reader"],
      ])
        await grant(tx, f.id, actor, role);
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
  const create = async (actor, title, text, kind = "doc") =>
    (
      await content.create({
        actor,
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
  const save = async (actor, id, text, revisionKind) =>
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
      ...(revisionKind ? { revisionKind } : {}),
    });
  async function publish(documentId, by) {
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
  const view = (actor, documentId, at, extra = {}) =>
    store.transaction((tx) =>
      views.record(tx, {
        viewerId: actor.id,
        documentId,
        channel: "user",
        source: "viewer",
        at,
        ...extra,
      }),
    );

  const pagination = createCursorPagination(
    createCursorCodec({ keys: [{ id: "t", key: Buffer.alloc(32, 7) }] }),
  );
  const adapter = viewsAdapter({ views, pagination, tenantId });
  const table = compileRoutes([viewRoutes]);
  async function get(actor, query = "") {
    const path = "/api/v1/me/recent";
    const route = table(path, "GET");
    assert.ok(route, path);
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
        req: {
          method: "GET",
          url: `${path}${query}`,
          headersDistinct: {
            cookie: [`__Host-atlas_session=${"S".repeat(43)}`],
          },
        },
        res,
        params: {},
        dependencies: {
          identity: { authenticate: async () => actor },
          viewStats: adapter,
        },
      });
      return { status: res.status, body: JSON.parse(res.body) };
    } catch (error) {
      return publicError(error);
    }
  }
  /** The items of one page (asserts 200). */
  async function items(actor, query = "") {
    const answer = await get(actor, query);
    assert.equal(answer.status, 200, JSON.stringify(answer));
    return answer.body.items;
  }
  const ids = async (actor, query = "") =>
    (await items(actor, query)).map((item) => item.documentId);
  const itemOf = async (actor, documentId, query = "") =>
    (await items(actor, query)).find((item) => item.documentId === documentId);

  // Ann writes the guide (published), the notes (never published) and a
  // component (published); Dave approves every publication.
  const guide = await create(ann, "Guide", "# Guide\n\nOne.\n");
  const pub1 = await publish(guide.id, ann);
  const notes = await create(ann, "Notes", "# Notes\n\nDraft.\n");
  const part = await create(ann, "Part", PART, "component");
  const partPub = await publish(part.id, ann);
  // Eve read the guide's first publication just after it was made (stamped
  // from the database's own time of it, so no clock difference matters).
  const eveFirst = new Date(
    new Date(
      (
        await db.query("SELECT created_at FROM publications WHERE id=$1", [
          pub1,
        ])
      ).rows[0].created_at,
    ).getTime() + 1,
  );
  await view(eve, guide.id, eveFirst, { publicationId: pub1 });

  await t.test(
    "own edits and views appear, another person's do not",
    async () => {
      const annItems = await items(ann);
      assert.deepEqual(
        annItems.map((item) => item.documentId),
        [part.id, notes.id, guide.id],
        "Ann's three documents, newest edit first",
      );
      for (const item of annItems) {
        assert.equal(item.lastAction, "edited");
        assert.equal(item.owner, undefined, "Ann owns them");
        assert.equal(item.folderId, desk.id);
        assert.equal(item.place, "Desk");
        assert.equal(item.unseen, false);
      }
      assert.equal(annItems[0].kind, "component");
      assert.equal(annItems[1].title, "Notes");
      // Eve's view is hers alone: Ann's guide stays her own edit.
      assert.notEqual(annItems[2].at, eveFirst.toISOString());
      assert.deepEqual(await items(eve), [
        {
          documentId: guide.id,
          kind: "doc",
          title: "Guide",
          folderId: desk.id,
          place: "Desk",
          lastAction: "opened",
          at: eveFirst.toISOString(),
          unseen: false,
          unpublishedChanges: false,
          changedSinceVisit: false,
          owner: { id: ann.id, displayName: "Ann" },
        },
      ]);
      assert.deepEqual(await ids(bob), [], "nothing of anyone else's");
      assert.deepEqual(
        await ids(pat),
        [],
        "approving or owning is not working on it",
      );
    },
  );

  await t.test(
    "an embedded view or an assistant's read is not a visit",
    async () => {
      await view(kim, part.id, hours(-1.5), {
        publicationId: partPub,
        source: `embed:${guide.id}`,
      });
      await store.transaction((tx) =>
        views.record(tx, {
          viewerId: kim.id,
          documentId: guide.id,
          channel: "mcp",
          apiKeyId: randomUUID(),
          tool: "document_read",
          at: hours(-1.5),
        }),
      );
      assert.deepEqual(await ids(kim), []);
      await view(kim, part.id, hours(-1), { publicationId: partPub });
      const [item, ...rest] = await items(kim);
      assert.deepEqual(rest, []);
      assert.equal(item.documentId, part.id);
      assert.equal(item.lastAction, "opened");
      assert.equal(item.at, hours(-1).toISOString(), "the direct view's time");
    },
  );

  await t.test(
    "a row leaves when access ends and returns when given back",
    async () => {
      assert.deepEqual(await ids(eve), [guide.id]);
      await db.query(
        "DELETE FROM folder_grants WHERE folder_id=$1 AND object_id=$2",
        [desk.id, eve.objectId],
      );
      assert.deepEqual(await ids(eve), [], "access ended");
      await store.transaction((tx) => grant(tx, desk.id, eve, "reader"), {
        policyMutation: true,
      });
      assert.deepEqual(await ids(eve), [guide.id], "access given back");
    },
  );

  await t.test(
    "a row leaves for the Trash and returns when restored",
    async () => {
      assert.deepEqual(await ids(eve), [guide.id]);
      // Replica role skips the document triggers (version and audit), so
      // only `deleted_at` changes and the row ends as it began.
      const setDeleted = async (at) => {
        await db.query("BEGIN");
        try {
          await db.query("SET LOCAL session_replication_role = replica");
          await db.query("UPDATE documents SET deleted_at=$2 WHERE id=$1", [
            guide.id,
            at,
          ]);
          await db.query("COMMIT");
        } catch (error) {
          await db.query("ROLLBACK");
          throw error;
        }
      };
      await setDeleted(new Date());
      assert.deepEqual(await ids(eve), [], "in the Trash");
      await setDeleted(null);
      assert.deepEqual(await ids(eve), [guide.id], "restored");
    },
  );

  await t.test("kind keeps one asset kind", async () => {
    assert.deepEqual(await ids(ann, "?kind=component"), [part.id]);
    assert.deepEqual(await ids(ann, "?kind=doc"), [notes.id, guide.id]);
    assert.deepEqual(await ids(ann, "?kind=diagram"), []);
  });

  await t.test(
    "unpublishedChanges: the author's shared draft differs from its publication",
    async () => {
      const flags = Object.fromEntries(
        (await items(ann)).map((item) => [
          item.documentId,
          item.unpublishedChanges,
        ]),
      );
      assert.deepEqual(flags, {
        [guide.id]: false,
        [notes.id]: true,
        [part.id]: false,
      });
      await save(ann, guide.id, "# Guide\n\nTwo.\n");
      assert.equal((await itemOf(ann, guide.id)).unpublishedChanges, true);
      assert.equal(
        (await itemOf(eve, guide.id)).unpublishedChanges,
        false,
        "a reader may not publish it",
      );
    },
  );

  await t.test(
    "changedSinceVisit: published after the person's last view, by someone else",
    async () => {
      // Ann (who asks for the publication) and Dave (who approves it) viewed
      // the guide earlier; Cal edits it and never opens it. Ann's own save
      // is what she submits (a proposal is its author's revision).
      await view(ann, guide.id, hours(-3));
      await view(dave, guide.id, hours(-3), { publicationId: pub1 });
      await save(cal, guide.id, "# Guide\n\nThree.\n");
      await save(ann, guide.id, "# Guide\n\nFour.\n");
      const pub2 = await publish(guide.id, ann);
      assert.notEqual(pub2, pub1);
      assert.equal((await itemOf(eve, guide.id)).changedSinceVisit, true);
      assert.equal(
        (await itemOf(ann, guide.id)).changedSinceVisit,
        false,
        "she asked for it",
      );
      const daves = await itemOf(dave, guide.id);
      assert.equal(daves.lastAction, "opened");
      assert.equal(daves.changedSinceVisit, false, "he approved it");
      const cals = await itemOf(cal, guide.id);
      assert.equal(cals.lastAction, "edited");
      assert.equal(cals.owner.displayName, "Ann");
      assert.equal(cals.changedSinceVisit, false, "never viewed");
      assert.equal(
        cals.unpublishedChanges,
        false,
        "the head is the publication",
      );
      // Eve opens it again after the publication.
      await view(eve, guide.id, hours(2), { publicationId: pub2 });
      assert.equal((await itemOf(eve, guide.id)).changedSinceVisit, false);
    },
  );

  await t.test("lastAction, unseen and by=assistant", async () => {
    await save(ann, notes.id, "# Notes\n\nBy the assistant.\n", "mcp");
    const annItems = await items(ann);
    assert.equal(annItems[0].documentId, notes.id);
    assert.equal(annItems[0].lastAction, "assistant-edited");
    assert.equal(annItems[0].unseen, true);
    assert.deepEqual(
      annItems.slice(1).map((item) => [item.lastAction, item.unseen]),
      [
        ["edited", false],
        ["edited", false],
      ],
    );
    assert.deepEqual(await ids(ann, "?by=assistant"), [notes.id]);
    assert.deepEqual(await ids(ann, "?by=assistant&kind=component"), []);
    // Ann opens the notes afterwards: no longer new for her.
    await view(ann, notes.id, hours(3), {
      revisionId: (await row(notes.id)).head_revision_id,
    });
    const opened = await itemOf(ann, notes.id);
    assert.equal(opened.lastAction, "opened");
    assert.equal(opened.unseen, false);
    assert.equal(opened.at, hours(3).toISOString());
    assert.deepEqual(await ids(ann, "?by=assistant"), []);
  });

  await t.test("the limit holds and the cursor pages", async () => {
    for (let n = 1; n <= 8; n += 1)
      await create(ann, `Sheet ${n}`, `# Sheet ${n}\n`);
    const all = await ids(ann, "?limit=50");
    assert.equal(all.length, 11);
    assert.equal(new Set(all).size, 11);
    const first = await get(ann);
    assert.equal(first.status, 200);
    assert.equal(first.body.items.length, 9, "default limit 9");
    assert.equal(typeof first.body.nextCursor, "string");
    const second = await get(
      ann,
      `?cursor=${encodeURIComponent(first.body.nextCursor)}`,
    );
    assert.equal(second.status, 200, JSON.stringify(second));
    assert.equal(second.body.nextCursor, null);
    assert.deepEqual(
      [...first.body.items, ...second.body.items].map((i) => i.documentId),
      all,
    );
    const pages = [];
    let cursor = null;
    do {
      const page = await get(
        ann,
        `?limit=4${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
      );
      assert.equal(page.status, 200, JSON.stringify(page));
      assert.ok(page.body.items.length <= 4);
      pages.push(page.body.items.map((i) => i.documentId));
      cursor = page.body.nextCursor;
    } while (cursor !== null && pages.length < 10);
    assert.deepEqual(
      pages.map((p) => p.length),
      [4, 4, 3],
    );
    assert.deepEqual(pages.flat(), all);
    const four = await get(ann, "?limit=4&kind=doc");
    const next = encodeURIComponent(four.body.nextCursor);
    assert.equal(
      (await get(ann, `?limit=5&cursor=${next}`)).code,
      "invalid-cursor",
    );
    assert.equal(
      (await get(ann, `?limit=4&kind=component&cursor=${next}`)).code,
      "invalid-cursor",
    );
    for (const query of [
      "?limit=0",
      "?limit=51",
      "?limit=abc",
      "?limit=2&limit=3",
      "?kind=bogus",
      "?by=me",
      "?foo=1",
    ]) {
      const refused = await get(ann, query);
      assert.equal(refused.status, 400, query);
      assert.equal(refused.code, "invalid-request", query);
    }
  });

  await t.test(
    "unpublishedChanges is false for a private copy, even for its author",
    async () => {
      // Kim (a desk reader) copies the guide's current publication: a
      // private draft in her own Personal root, never published. She may
      // author it, but it is private, so nothing waits to be published.
      const copy = (
        await content.copy({
          actor: kim,
          input: { sourcePublicationId: (await row(guide.id)).publication_id },
          requestId: randomUUID(),
        })
      ).value;
      const visibility = (
        await db.query("SELECT visibility FROM documents WHERE id=$1", [
          copy.documentId,
        ])
      ).rows[0].visibility;
      assert.equal(visibility, "private");
      const item = await itemOf(kim, copy.documentId);
      assert.ok(item, "her copy is her own edit");
      assert.equal(item.lastAction, "edited");
      assert.equal(item.owner, undefined, "Kim owns her copy");
      assert.equal(
        item.unpublishedChanges,
        false,
        "a private draft is never waiting to be published",
      );
    },
  );

  await t.test(
    "unpublishedChanges is false for a reader of a Personal folder's shared drafts",
    async () => {
      // Cal shares a folder of his Personal area with Kim as a reader; a
      // reader there reads the shared drafts (any revision) but may not
      // publish them. Cal's sketch there was never published.
      const folders = createFolderServices({
        ...settings,
        directory,
        administratorEvidence,
      });
      const user = (who) => ({
        type: "user",
        tenantId,
        objectId: who.objectId,
      });
      const personal = await folders.ensurePersonalArea({
        actor: cal,
        requestId: randomUUID(),
      });
      const shared = (
        await folders.create({
          actor: cal,
          input: {
            parentId: personal.value.id,
            name: "Shared with Kim",
            accessMode: "restricted",
            owners: [user(cal)],
            grants: [
              { principal: user(cal), role: "folder-owner" },
              { principal: user(kim), role: "reader" },
            ],
          },
          requestId: randomUUID(),
        })
      ).value;
      const sketch = (
        await content.create({
          actor: cal,
          input: {
            folderId: shared.id,
            title: "Sketch",
            kind: "doc",
            yaml: "# Sketch\n\nDraft.\n",
            schemaVersion: "1",
            dependencySelections: [],
          },
          requestId: randomUUID(),
        })
      ).value;
      assert.equal((await row(sketch.id)).publication_id, null);
      await view(kim, sketch.id, hours(4), {
        revisionId: (await row(sketch.id)).head_revision_id,
      });
      const kims = await itemOf(kim, sketch.id);
      assert.ok(kims, "the reader's view of the shared draft is listed");
      assert.equal(kims.lastAction, "opened");
      assert.equal(kims.title, "Sketch", "she reads the draft");
      assert.equal(
        kims.unpublishedChanges,
        false,
        "a reader of shared drafts may not publish them",
      );
      assert.equal(
        (await itemOf(cal, sketch.id)).unpublishedChanges,
        true,
        "its author may",
      );
    },
  );

  await t.test(
    "a publication-only reader sees the published title after a rename",
    async () => {
      await content.rename({
        actor: ann,
        documentId: guide.id,
        input: { title: "Guide, renamed draft" },
        ifMatch: await etagOf(guide.id),
        requestId: randomUUID(),
      });
      assert.equal(
        (await itemOf(ann, guide.id, "?limit=50")).title,
        "Guide, renamed draft",
        "the author reads the draft's title",
      );
      const eves = await itemOf(eve, guide.id);
      assert.equal(
        eves.title,
        "Guide",
        "a publication-only reader never reads the draft's title",
      );
      assert.equal(eves.folderId, desk.id);
      assert.equal(eves.place, "Desk");
    },
  );

  await t.test(
    "a view stamped at a revision's exact time reads as edited",
    async () => {
      const memo = await create(cal, "Memo", "# Memo\n\nOne.\n");
      await view(cal, memo.id, hours(-6));
      // Stamped from the database's own microseconds of the revision (a
      // JavaScript Date would drop them).
      const stamped = await db.query(
        `UPDATE asset_views a SET started_at=r.created_at, last_seen_at=r.created_at
           FROM documents d JOIN revisions r ON r.id=d.head_revision_id
          WHERE d.id=$2 AND a.viewer_id=$1 AND a.document_id=$2`,
        [cal.id, memo.id],
      );
      assert.equal(stamped.rowCount, 1);
      const tie = (
        await db.query(
          `SELECT count(*)::int AS n FROM asset_views a, revisions r
            WHERE a.viewer_id=$1 AND a.document_id=$2 AND r.document_id=$2
              AND a.last_seen_at=r.created_at`,
          [cal.id, memo.id],
        )
      ).rows[0].n;
      assert.equal(tie, 1, "the view and the revision share one instant");
      const item = await itemOf(cal, memo.id);
      assert.equal(item.lastAction, "edited", "a revision wins a tie");
    },
  );

  await t.test(
    "images and brand templates are never recent, with or without kind (owner decision 2026-11-30)",
    async () => {
      // Zed works only in his own Personal area: a note, an image he
      // uploads, a brand template he creates and edits, and he opens all
      // three. The image and the template are newer than the note.
      const zed = await employee("Zed");
      const folders = createFolderServices({
        ...settings,
        directory,
        administratorEvidence,
      });
      const personal = (
        await folders.ensurePersonalArea({
          actor: zed,
          requestId: randomUUID(),
        })
      ).value;
      const note = (
        await content.create({
          actor: zed,
          input: {
            folderId: personal.id,
            title: "Zed note",
            kind: "doc",
            yaml: "# Zed note\n\nOne.\n",
            schemaVersion: "1",
            dependencySelections: [],
          },
          requestId: randomUUID(),
        })
      ).value;
      // An image as the upload path stores its object (DG-145).
      const bytes = randomBytes(64),
        objectId = randomUUID(),
        objectKey = `image/${randomUUID()}`,
        hash = `sha256:${sha(bytes)}`;
      await db.query(
        "INSERT INTO asset_objects(id,object_key,content_hash,byte_length,content_type,status) VALUES($1,$2,$3,$4,'image/png','validated')",
        [objectId, objectKey, hash, bytes.length],
      );
      await db.query(
        "INSERT INTO asset_bytes(object_key,bytes) VALUES($1,$2)",
        [objectKey, bytes],
      );
      const image = (
        await content.createImage({
          actor: zed,
          folderId: personal.id,
          title: "Zed picture",
          descriptor: `asset: ${hash}\ntitle: Zed picture\nalt: Zed picture\n`,
          assetId: objectId,
          requestId: randomUUID(),
        })
      ).value;
      const manifest = readFileSync(sampleDesignFile(), "utf8");
      const template = (
        await content.createTemplate({
          actor: zed,
          folderId: personal.id,
          title: "Zed brand",
          manifest,
          requestId: randomUUID(),
        })
      ).value;
      await save(zed, template.id, `${manifest}# Edited.\n`);
      const kinds = (
        await db.query(
          "SELECT id, kind FROM documents WHERE id = ANY($1::uuid[]) ORDER BY kind",
          [[image.id, template.id]],
        )
      ).rows.map((r) => [r.id, r.kind]);
      assert.deepEqual(kinds, [
        [image.id, "image"],
        [template.id, "story-template"],
      ]);
      await view(zed, note.id, hours(5));
      await view(zed, image.id, hours(6));
      await view(zed, template.id, hours(7));
      assert.deepEqual(await ids(zed), [note.id]);
      assert.deepEqual(await ids(zed, "?limit=50"), [note.id]);
      // Left out before the limit: the newer image and template never use
      // up a page, so the first item of a one-item page is the note.
      const one = await get(zed, "?limit=1");
      assert.equal(one.status, 200, JSON.stringify(one));
      assert.deepEqual(
        one.body.items.map((item) => item.documentId),
        [note.id],
      );
      // And no later page holds them either.
      assert.equal(one.body.nextCursor, null);
      // Statistics still count them: the views of the image and the
      // template are stored like any other.
      const stored = (
        await db.query(
          "SELECT document_id, count(*)::int AS n FROM asset_views WHERE viewer_id=$1 AND document_id = ANY($2::uuid[]) GROUP BY document_id ORDER BY document_id",
          [zed.id, [image.id, template.id]],
        )
      ).rows.map((r) => [r.document_id, r.n]);
      assert.deepEqual(
        stored,
        [
          [image.id, 1],
          [template.id, 1],
        ].sort((a, b) => a[0].localeCompare(b[0])),
      );
      assert.deepEqual(await ids(zed, "?kind=doc"), [note.id]);
      assert.deepEqual(await ids(zed, "?by=assistant"), []);
      for (const query of ["?kind=image", "?kind=story-template"]) {
        const refused = await get(zed, query);
        assert.equal(refused.status, 400, query);
        assert.equal(refused.code, "invalid-request", query);
      }
      // The service refuses them too (the MCP verb's path).
      for (const kind of ["image", "story-template"])
        await assert.rejects(
          views.recent({ actor: zed, kind, by: null, limit: 9 }),
          (error) => error.code === "invalid-input",
          kind,
        );
    },
  );

  await t.test(
    "the candidate statement reads indexes only on a large history",
    async () => {
      // A heavy person: 2,000 documents with 25 revisions each (one in five
      // by Ann) and 20 views each (one in five by Ann; of Max's, half
      // embedded or by an assistant). Rows are copied from Ann's real ones
      // with triggers off (seed only).
      const max = await employee("Max");
      const DOCS = 2000;
      await db.query("BEGIN");
      await db.query("SET LOCAL session_replication_role = replica");
      await db.query(
        `CREATE TEMP TABLE seed ON COMMIT DROP AS
         SELECT gen_random_uuid() AS doc, gen_random_uuid() AS rev, g AS n
           FROM generate_series(1, $1) g`,
        [DOCS],
      );
      await db.query(
        `INSERT INTO documents
         SELECT (jsonb_populate_record(t, jsonb_build_object(
           'id', s.doc, 'head_revision_id', s.rev, 'owner_id', $2::uuid,
           'title', 'Seed ' || s.n, 'publication_id', NULL))).*
           FROM documents t, seed s WHERE t.id=$1`,
        [notes.id, max.id],
      );
      await db.query(
        `INSERT INTO revisions
         SELECT (jsonb_populate_record(r, jsonb_build_object(
           'id', CASE WHEN g=0 THEN s.rev ELSE gen_random_uuid() END,
           'document_id', s.doc, 'review_target_id', s.doc,
           'parent_revision_id', NULL, 'restored_from_revision_id', NULL,
           'actor_id', CASE WHEN g % 5 = 4 THEN $3::uuid ELSE $2::uuid END,
           'revision_kind', CASE WHEN g=0 THEN 'edit' ELSE 'autosave' END,
           'created_at', now() - make_interval(mins => s.n * 30 + g)))).*
           FROM revisions r, seed s, generate_series(0, 24) g
          WHERE r.id=$1`,
        [(await row(notes.id)).head_revision_id, max.id, ann.id],
      );
      await db.query(
        `INSERT INTO asset_views(document_id, viewer_id, channel, source,
                               api_key_id, tool, own, started_at, last_seen_at)
         SELECT s.doc, CASE WHEN g % 5 = 4 THEN $3::uuid ELSE $1::uuid END,
                CASE WHEN g % 4 = 3 THEN 'mcp' ELSE 'user' END,
                CASE WHEN g % 4 = 3 THEN NULL
                     WHEN g % 4 = 2 THEN 'embed:' || $2::text ELSE 'viewer' END,
                CASE WHEN g % 4 = 3 THEN gen_random_uuid() END,
                CASE WHEN g % 4 = 3 THEN 'document_read' END,
                false, now() - make_interval(mins => s.n * 30 + g * 31),
                now() - make_interval(mins => s.n * 30 + g * 31)
           FROM seed s, generate_series(0, 19) g`,
        [max.id, guide.id, ann.id],
      );
      await db.query("COMMIT");
      await db.query("ANALYZE revisions");
      await db.query("ANALYZE asset_views");
      await db.query("ANALYZE documents");
      const counts = (
        await db.query(
          `SELECT (SELECT count(*) FROM revisions)::int AS revisions,
                (SELECT count(*) FROM revisions WHERE actor_id=$1)::int AS mine,
                (SELECT count(*) FROM asset_views)::int AS views`,
          [max.id],
        )
      ).rows[0];
      const params = [
        max.id,
        null,
        false,
        null,
        null,
        18,
        RECENT_SCAN_CAP,
        RECENT_EXCLUDED_KINDS,
      ];
      const plan = (
        await db.query(
          `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${RECENT_CANDIDATES_SQL}`,
          params,
        )
      ).rows[0]["QUERY PLAN"][0];
      const scans = [];
      (function walk(node) {
        if (node["Relation Name"])
          scans.push(
            `${node["Node Type"]} ${node["Relation Name"]}${node["Index Name"] ? ` ${node["Index Name"]}` : ""}`,
          );
        for (const child of node.Plans ?? []) walk(child);
      })(plan.Plan);
      const text = (
        await db.query(
          `EXPLAIN (ANALYZE, BUFFERS) ${RECENT_CANDIDATES_SQL}`,
          params,
        )
      ).rows
        .map((r) => r["QUERY PLAN"])
        .join("\n");
      console.log(
        JSON.stringify({
          counts,
          executionMs: plan["Execution Time"],
          planningMs: plan["Planning Time"],
          sharedHit: plan.Plan["Shared Hit Blocks"],
          sharedRead: plan.Plan["Shared Read Blocks"],
          scans: [...new Set(scans)],
        }),
      );
      console.log(text);
      const { rows } = await db.query(RECENT_CANDIDATES_SQL, params);
      assert.equal(rows.length, 18);
      assert.ok(
        rows.every((r, i) => i === 0 || rows[i - 1].us >= r.us),
        "newest first",
      );
      for (const scan of scans) {
        assert.doesNotMatch(scan, /^Seq Scan (revisions|asset_views)/, scan);
        assert.doesNotMatch(
          scan,
          /revisions_created|revisions_history|asset_views_document/,
          scan,
        );
      }
      assert.ok(
        scans.some((s) => s.includes("revisions_actor_document")),
        scans.join("; "),
      );
      assert.ok(
        scans.some((s) => s.includes("asset_views_dedup")),
        scans.join("; "),
      );
    },
  );
});
