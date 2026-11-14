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
import { createReaderMarks } from "../../server/managed/reader-marks-services.mjs";
import { createViewServices } from "../../server/managed/view-services.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { compileRoutes } from "../../server/managed/routes/table.mjs";
import {
  readerMarkRoutes,
  readerMarksAdapter,
} from "../../server/managed/routes/reader-marks.mjs";
import {
  viewRoutes,
  viewsAdapter,
} from "../../server/managed/routes/views.mjs";
import {
  assetStatsTools,
  viewRecorder,
} from "../../server/managed/mcp/stats-tools.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";

/**
 * DG-205 on PostgreSQL: asset views. Two user opens inside 30 minutes are one
 * row with a longer duration, a later one is a second row; a user open and an
 * MCP read are two rows (the MCP row names key and tool); an embed counts for
 * the embedded asset with source embed:<page> only for a page the viewer may
 * read that really embeds it, and a reader never sees which pages embed it;
 * a direct open and presenting are one opening; a presentation visit leaves
 * the change marks; the owner's own draft views
 * are stored own and never counted; a reader gets counts and no readers
 * list; the batch never reveals an unreadable asset; asset_stats equals the
 * views route. Rows are stamped with explicit timestamps, never by sleeping.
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

test("asset views on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_views_${randomUUID().replaceAll("-", "")}`;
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
    evidence.set(subject.objectId, {
      ...actor,
      sessionId: undefined,
      sessionVersion: undefined,
    });
    return actor;
  }
  // Ann owns the notes, Pat and Dave own the folders, Eve and Bea read.
  const ann = await employee("Ann"),
    pat = await employee("Pat"),
    dave = await employee("Dave"),
    eve = await employee("Eve"),
    bea = await employee("Bea");
  const adminGroup = randomUUID();
  const gail = await employee("Gail Admin", [adminGroup]);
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
  const views = createViewServices({
    ...settings,
    administratorEvidence,
    directory,
    ...compatibility,
  });
  const marks = createReaderMarks({
    ...settings,
    administratorEvidence,
    directory,
    ...compatibility,
    views,
  });

  const grant = (tx, folderId, actor, role) =>
    tx.grants.add({
      folderId,
      tenantId,
      principalType: "user",
      objectId: actor.objectId,
      role,
    });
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
  const desk = await folder("Desk", [
      [ann, "contributor"],
      [eve, "reader"],
      [bea, "reader"],
    ]),
    vault = await folder("Vault", [[ann, "contributor"]]),
    attic = await folder("Attic", [[bea, "contributor"]]);
  const row = async (id) =>
    (
      await db.query(
        "SELECT head_revision_id,publication_id,version FROM documents WHERE id=$1",
        [id],
      )
    ).rows[0];
  const create = async (actor, folderId, title, text, kind = "doc") =>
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

  // Ann's published note, her unpublished draft, and a published note in the
  // vault that Eve cannot open.
  const note = await create(ann, desk.id, "Ann notes", "# Ann notes\n");
  const notePub = await publish(note.id, ann);
  const draft = await create(ann, desk.id, "Ann draft", "# Draft\n");
  const draftHead = (await row(draft.id)).head_revision_id;
  const secret = await create(ann, vault.id, "Secret", "# Secret\n");
  const secretPub = await publish(secret.id, ann);
  // Ann's published component, used by her published page in the desk and by
  // Bea's draft in the attic, which only Bea (and its folder owners) can open.
  const part = await create(
    ann,
    desk.id,
    "Part",
    `diagram: "1"\ntitle: Part\ncomponent:\n  description: ""\nnodes:\n  - id: x\n`,
    "component",
  );
  let partPub = await publish(part.id, ann);
  const uses = (id) => `# Uses\n\n::diagram{ref=ws/${id}}\n`;
  const page = await create(ann, desk.id, "Page", uses(part.id));
  const pagePub = await publish(page.id, ann);
  const hidden = await create(bea, attic.id, "Hidden page", uses(part.id));
  const talk = await create(ann, desk.id, "Talk", "# Talk\n");
  const talkPub = await publish(talk.id, ann);
  const etagOf = async (id) =>
    aggregateEtag({
      tenantId,
      kind: "document",
      id,
      version: (await row(id)).version,
    });

  const base = Date.now() - 3600000;
  const minutes = (n) => new Date(base + n * 60000);
  const viewRows = async (documentId) =>
    (
      await db.query(
        `SELECT viewer_id, channel, source, api_key_id, tool, own, publication_id,
                started_at, last_seen_at, duration_s
           FROM asset_views WHERE document_id=$1 ORDER BY started_at, channel`,
        [documentId],
      )
    ).rows;
  const record = (input) => store.transaction((tx) => views.record(tx, input));
  const userView = (actor, documentId, input) => ({
    viewerId: actor.id,
    documentId,
    channel: "user",
    source: "viewer",
    ...input,
  });

  const viewTable = compileRoutes([viewRoutes]);
  const markTable = compileRoutes([readerMarkRoutes]);
  const adapter = viewsAdapter({ views });
  const response = () => ({
    setHeader() {},
    writeHead(status) {
      this.status = status;
    },
    end(body) {
      this.body = body;
    },
  });
  async function get(actor, target) {
    const path = target.split("?")[0];
    const route = viewTable(path, "GET");
    assert.ok(route, path);
    const req = {
      method: "GET",
      url: target,
      headersDistinct: { cookie: [`__Host-atlas_session=${"S".repeat(43)}`] },
    };
    const res = response();
    try {
      await route.handler({
        req,
        res,
        params: { documentId: path.split("/")[4] },
        dependencies: {
          identity: { authenticate: async () => actor },
          viewStats: adapter,
        },
      });
      return { status: res.status, body: JSON.parse(res.body), text: res.body };
    } catch (error) {
      return publicError(error);
    }
  }
  async function visit(actor, documentId, payload) {
    const path = `/api/v1/documents/${documentId}/visit`;
    const route = markTable(path, "POST");
    const req = Object.assign(
      Readable.from([Buffer.from(JSON.stringify(payload))]),
      {
        method: "POST",
        url: path,
        headersDistinct: {
          cookie: [`__Host-atlas_session=${"S".repeat(43)}`],
          origin: ["https://atlas.test"],
          "x-csrf-token": ["C".repeat(43)],
          "content-type": ["application/json"],
        },
      },
    );
    const res = response();
    try {
      await route.handler({
        req,
        res,
        params: { documentId },
        bodyLimit: route.maxBodyBytes,
        dependencies: {
          identity: {
            authenticate: async () => actor,
            authenticateUnsafe(input) {
              return unsafeThenAuthenticate(this, input);
            },
            assertUnsafe: async () => {},
          },
          readerMarks: readerMarksAdapter({ marks }),
        },
      });
      return { status: res.status, body: JSON.parse(res.body) };
    } catch (error) {
      return publicError(error);
    }
  }
  /** A real personal API key of `actor`, and the actor it authenticates. */
  const apiKeyActor = async (actor) => {
    const key = await store.transaction((tx) =>
      tx.apiKeys.create({
        id: randomUUID(),
        tenantId,
        subjectId: actor.id,
        name: "views test",
        prefix: "atlas_abc123",
        secretHash: sha(opaque()),
        createdAt: new Date(now),
        expiresAt: null,
        evidence: {
          checkedAt: new Date(now),
          identityVersion: "1",
          groupIds: [],
        },
      }),
    );
    return {
      ...actor,
      credential: "api-key",
      sessionId: key.id,
      sessionVersion: String(key.version),
    };
  };

  await t.test(
    "two opens within 30 minutes are one row with a longer duration; 31 minutes later a second row",
    async () => {
      const first = await record(
        userView(eve, note.id, { publicationId: notePub, at: minutes(0) }),
      );
      assert.equal(first.extended, false);
      const second = await record(
        userView(eve, note.id, { publicationId: notePub, at: minutes(10) }),
      );
      assert.equal(second.extended, true);
      let rows = await viewRows(note.id);
      assert.equal(rows.length, 1);
      assert.equal(rows[0].duration_s, 600);
      assert.equal(rows[0].own, false);
      await record(
        userView(eve, note.id, { publicationId: notePub, at: minutes(41) }),
      );
      rows = await viewRows(note.id);
      assert.equal(rows.length, 2, "31 minutes after the last seen is new");
      assert.equal(rows[1].duration_s, 0);
    },
  );

  await t.test(
    "a user open and an MCP read by one person are two rows; the MCP row carries key and tool",
    async () => {
      const key = await apiKeyActor(bea);
      const ok = await views.recordMcp({
        actor: key,
        tool: "publication_read",
        documentId: note.id,
        publicationId: notePub,
      });
      assert.equal(ok, true);
      const r = await visit(bea, note.id, { publicationId: notePub });
      assert.equal(r.status, 200, JSON.stringify(r));
      const mine = (await viewRows(note.id)).filter(
        (x) => x.viewer_id === bea.id,
      );
      assert.deepEqual(
        mine.map((x) => [x.channel, x.source, x.api_key_id, x.tool]).sort(),
        [
          ["mcp", null, key.sessionId, "publication_read"],
          ["user", "viewer", null, null],
        ],
      );
    },
  );

  await t.test(
    "an MCP read the person may not make stores nothing",
    async () => {
      const before = (await viewRows(secret.id)).length;
      const ok = await views.recordMcp({
        actor: await apiKeyActor(eve),
        tool: "document_read",
        documentId: secret.id,
        publicationId: secretPub,
      });
      assert.equal(ok, false);
      assert.equal((await viewRows(secret.id)).length, before);
      assert.equal(
        await views.recordMcp({
          actor: eve,
          tool: "document_read",
          documentId: note.id,
        }),
        false,
        "a browser session is not an MCP read",
      );
    },
  );

  await t.test(
    "the protocol hook records a successful read as the key's person",
    async () => {
      const key = await apiKeyActor(eve);
      const count = async () =>
        (await viewRows(note.id)).filter((x) => x.channel === "mcp").length;
      const before = await count();
      await viewRecorder(views)({
        actor: key,
        tool: "document_read",
        args: { documentId: note.id },
        value: { source: "publication", publicationId: notePub },
      });
      await viewRecorder(views)({
        actor: key,
        tool: "workspace_tree",
        args: {},
        value: {},
      });
      assert.equal(await count(), before + 1);
      const rows = (await viewRows(note.id)).filter((x) => x.channel === "mcp");
      assert.ok(rows.some((x) => x.tool === "document_read"));
    },
  );

  await t.test(
    "an embed counts for the embedded asset with source embed:<page>",
    async () => {
      const source = `embed:${page.id}`;
      const r = await visit(eve, part.id, { publicationId: partPub, source });
      assert.equal(r.status, 200, JSON.stringify(r));
      assert.deepEqual(r.body, { first: false, changes: [] });
      const count = async () =>
        (await viewRows(part.id)).filter((x) => x.source === source).length;
      assert.equal(await count(), 1);
      await visit(eve, part.id, { publicationId: partPub, source });
      assert.equal(await count(), 1, "once per containing session");
      const bad = await visit(eve, part.id, {
        publicationId: partPub,
        source: "embed:nope",
      });
      assert.equal(bad.status, 400);
    },
  );

  await t.test(
    "a component's page visit is one view; its head only for someone who may author it",
    async () => {
      const mine = async () =>
        (await viewRows(part.id)).filter(
          (x) => x.viewer_id === eve.id && x.source === "viewer",
        ).length;
      const r = await visit(eve, part.id, { publicationId: partPub });
      assert.equal(r.status, 200, JSON.stringify(r));
      assert.deepEqual(r.body, { first: false, changes: [] });
      assert.equal(await mine(), 1);
      const head = (await row(part.id)).head_revision_id;
      const draft = await visit(eve, part.id, { revisionId: head });
      assert.equal(draft.status, 404, JSON.stringify(draft));
      const foreign = await visit(eve, part.id, { publicationId: notePub });
      assert.equal(foreign.status, 404, JSON.stringify(foreign));
      const secretOne = await visit(eve, secret.id, {
        publicationId: secretPub,
      });
      assert.equal(secretOne.status, 404);
      assert.equal(await mine(), 1);
      const author = await visit(ann, part.id, { revisionId: head });
      assert.equal(author.status, 200, JSON.stringify(author));
    },
  );

  await t.test(
    "an embed source names only a page the viewer may read that embeds the asset",
    async () => {
      const as = (actor, pageId) =>
        visit(actor, part.id, {
          publicationId: partPub,
          source: `embed:${pageId}`,
        });
      // Eve cannot open the attic page; the note does not embed the part; an
      // unknown page and the part itself: all the same refusal as a bad source.
      const refusals = [
        await as(eve, hidden.id),
        await as(eve, note.id),
        await as(eve, randomUUID()),
        await as(eve, part.id),
      ];
      for (const refusal of refusals) {
        assert.equal(refusal.status, 400, JSON.stringify(refusal));
        assert.deepEqual(refusal, refusals[0]);
      }
      const named = async (id) =>
        (await viewRows(part.id)).filter((x) => x.source === `embed:${id}`)
          .length;
      assert.equal(await named(hidden.id), 0);
      assert.equal(await named(note.id), 0);
      // Bea authors the attic draft that embeds the part: accepted.
      const own = await as(bea, hidden.id);
      assert.equal(own.status, 200, JSON.stringify(own));
      assert.equal(await named(hidden.id), 1);
      // The service entry point applies the same rule.
      await assert.rejects(
        views.recordUser({
          actor: eve,
          documentId: part.id,
          publicationId: partPub,
          source: `embed:${hidden.id}`,
        }),
        { code: "invalid-input" },
      );
    },
  );

  await t.test(
    "a reader never learns which pages embed an asset; the owner sees only pages they may read",
    async () => {
      const at = `/api/v1/documents/${part.id}/views`;
      const asEve = await get(eve, at);
      assert.equal(asEve.status, 200, JSON.stringify(asEve));
      assert.equal(asEve.text.includes(hidden.id), false);
      assert.equal(asEve.text.includes(page.id), false);
      assert.deepEqual(
        asEve.body.bySource.filter((x) => x.source?.startsWith("embed")),
        [{ channel: "user", source: "embed", count: 2 }],
      );
      const [stats] = assetStatsTools({
        tool: (definition) => definition,
        views,
      });
      assert.deepEqual(
        await stats.run({ actor: eve, args: { assetId: part.id } }),
        asEve.body,
      );
      // Ann owns the part (readers list) but cannot open the attic page.
      const asAnn = await get(ann, at);
      assert.equal(asAnn.status, 200, JSON.stringify(asAnn));
      assert.ok(Array.isArray(asAnn.body.readers));
      assert.equal(asAnn.text.includes(hidden.id), false);
      assert.deepEqual(
        asAnn.body.bySource.filter((x) => x.source?.startsWith("embed")),
        [
          { channel: "user", source: "embed", count: 1 },
          { channel: "user", source: `embed:${page.id}`, count: 1 },
        ],
      );
      // Pat owns the attic's folder too: both pages by name.
      const asPat = await get(pat, at);
      assert.equal(asPat.status, 200, JSON.stringify(asPat));
      assert.deepEqual(
        asPat.body.bySource
          .filter((x) => x.source?.startsWith("embed"))
          .map((x) => x.source)
          .sort(),
        [`embed:${hidden.id}`, `embed:${page.id}`].sort(),
      );
    },
  );

  await t.test(
    "a direct open and then presenting within 30 minutes are one row",
    async () => {
      const mine = async () =>
        (await viewRows(talk.id)).filter(
          (x) => x.viewer_id === eve.id && x.channel === "user",
        );
      const open = await visit(eve, talk.id, { publicationId: talkPub });
      assert.equal(open.status, 200, JSON.stringify(open));
      const present = await visit(eve, talk.id, {
        publicationId: talkPub,
        source: "presentation",
      });
      assert.equal(present.status, 200, JSON.stringify(present));
      await visit(eve, talk.id, { publicationId: talkPub, source: "review" });
      const rows = await mine();
      assert.equal(rows.length, 1, JSON.stringify(rows));
      assert.equal(rows[0].source, "viewer", "the row keeps its first source");
      // Explicit times: presenting 10 minutes after opening extends the row.
      await record(
        userView(bea, talk.id, { publicationId: talkPub, at: minutes(0) }),
      );
      const later = await record(
        userView(bea, talk.id, {
          publicationId: talkPub,
          source: "presentation",
          at: minutes(10),
        }),
      );
      assert.equal(later.extended, true);
      const beas = (await viewRows(talk.id)).filter(
        (x) => x.viewer_id === bea.id,
      );
      assert.equal(beas.length, 1);
      assert.equal(beas[0].duration_s, 600);
    },
  );

  await t.test(
    "a presentation visit is a view but leaves the change marks",
    async () => {
      const first = await visit(eve, page.id, { publicationId: pagePub });
      assert.equal(first.status, 200, JSON.stringify(first));
      assert.equal(first.body.first, true);
      // The part changes: saved and published again.
      await content.save({
        actor: ann,
        input: {
          expectedRevisionId: (await row(part.id)).head_revision_id,
          yaml: `diagram: "1"\ntitle: Part two\ncomponent:\n  description: ""\nnodes:\n  - id: x\n`,
          schemaVersion: "1",
          summary: "Save",
          reviewBasePublicationId: (await row(part.id)).publication_id,
        },
        documentId: part.id,
        ifMatch: await etagOf(part.id),
        requestId: randomUUID(),
      });
      partPub = await publish(part.id, ann);
      const before = (await viewRows(page.id)).filter(
        (x) => x.viewer_id === eve.id,
      );
      const presenting = await visit(eve, page.id, {
        publicationId: pagePub,
        source: "presentation",
      });
      assert.equal(presenting.status, 200, JSON.stringify(presenting));
      assert.deepEqual(presenting.body, { first: false, changes: [] });
      const after = (await viewRows(page.id)).filter(
        (x) => x.viewer_id === eve.id,
      );
      assert.equal(after.length, before.length);
      assert.ok(
        after[0].last_seen_at >= before[0].last_seen_at,
        "the presentation extended the view",
      );
      const next = await visit(eve, page.id, { publicationId: pagePub });
      assert.equal(next.status, 200, JSON.stringify(next));
      assert.deepEqual(
        next.body.changes.map((x) => x.documentId),
        [part.id],
        "the next normal visit still reports the change",
      );
    },
  );

  await t.test(
    "the owner's own draft views are stored own and never counted",
    async () => {
      await record(
        userView(ann, draft.id, { revisionId: draftHead, at: minutes(0) }),
      );
      const rows = await viewRows(draft.id);
      assert.equal(rows.length, 1);
      assert.equal(rows[0].own, true);
      const mine = await get(ann, `/api/v1/documents/${draft.id}/views`);
      assert.equal(mine.status, 200, JSON.stringify(mine));
      assert.equal(mine.body.total, 0);
      assert.equal(mine.body.uniqueViewers, 0);
      assert.equal(mine.body.lastViewedAt, null);
      const batch = await get(
        ann,
        `/api/v1/stats/views?documentIds=${draft.id}`,
      );
      assert.equal(batch.body.items[0].total, 0);
    },
  );

  await t.test(
    "a Reader gets counts and no readers list; the owner gets the list",
    async () => {
      const asReader = await get(
        eve,
        `/api/v1/documents/${note.id}/views?window=30d`,
      );
      assert.equal(asReader.status, 200, JSON.stringify(asReader));
      assert.equal("readers" in asReader.body, false);
      assert.ok(asReader.body.total >= 4);
      assert.ok(asReader.body.byChannel.mcp >= 2);
      assert.ok(asReader.body.byChannel.user >= 2);
      const asOwner = await get(ann, `/api/v1/documents/${note.id}/views`);
      assert.equal(asOwner.status, 200);
      assert.ok(Array.isArray(asOwner.body.readers));
      const names = asOwner.body.readers.map((x) => x.name);
      assert.ok(names.includes("Eve") && names.includes("Bea"));
      for (const key of [
        "total",
        "uniqueViewers",
        "byChannel",
        "bySource",
        "byPublication",
        "lastViewedAt",
      ])
        assert.deepEqual(asReader.body[key], asOwner.body[key], key);
    },
  );

  await t.test("a bad window or id list is 400", async () => {
    const at = `/api/v1/documents/${note.id}/views`;
    assert.equal((await get(eve, `${at}?window=0d`)).status, 400);
    assert.equal((await get(eve, `${at}?window=400d`)).status, 400);
    assert.equal((await get(eve, "/api/v1/stats/views")).status, 400);
  });

  await t.test(
    "the batch never reveals an unreadable or unknown asset",
    async () => {
      await record(
        userView(pat, secret.id, { publicationId: secretPub, at: minutes(0) }),
      );
      const unknown = randomUUID();
      const ids = [note.id, secret.id, unknown].join(",");
      const r = await get(eve, `/api/v1/stats/views?documentIds=${ids}`);
      assert.equal(r.status, 200, JSON.stringify(r));
      assert.deepEqual(
        r.body.items.map((x) => x.documentId),
        [note.id],
      );
      assert.equal(r.text.includes(secret.id), false);
      const direct = await get(eve, `/api/v1/documents/${secret.id}/views`);
      const missing = await get(eve, `/api/v1/documents/${unknown}/views`);
      assert.equal(direct.status, 404);
      assert.deepEqual(
        direct,
        missing,
        "the same refusal as an unknown document",
      );
      const many = Array.from({ length: 101 }, () => randomUUID()).join(",");
      assert.equal(
        (await get(eve, `/api/v1/stats/views?documentIds=${many}`)).status,
        400,
      );
    },
  );

  await t.test(
    "asset_stats returns the same numbers as the views route",
    async () => {
      const [stats] = assetStatsTools({
        tool: (definition) => definition,
        views,
      });
      for (const actor of [eve, ann]) {
        const viaTool = await stats.run({ actor, args: { assetId: note.id } });
        const viaRoute = await get(actor, `/api/v1/documents/${note.id}/views`);
        assert.deepEqual(viaTool, viaRoute.body);
      }
    },
  );

  await t.test("views outside the window are not counted", async () => {
    await db.query(
      `INSERT INTO asset_views(id,document_id,viewer_id,channel,source,own,started_at,last_seen_at,duration_s)
       VALUES ($1,$2,$3,'user','viewer',false,now()-interval '40 days',now()-interval '40 days',0)`,
      [randomUUID(), note.id, pat.id],
    );
    const at = `/api/v1/documents/${note.id}/views`;
    const narrow = (await get(eve, `${at}?window=30d`)).body.total;
    const wide = (await get(eve, `${at}?window=60d`)).body.total;
    assert.equal(wide, narrow + 1);
  });

  await t.test(
    "an administrator who is not the owner gets the readers list (asset_stats too)",
    async () => {
      const { createFolderServices } =
        await import("../../server/managed/folder-services.mjs");
      const folders = createFolderServices({
        ...settings,
        directory,
        administratorEvidence,
      });
      const area = await folders.ensurePublicArea({
        actor: gail,
        requestId: randomUUID(),
      });
      const publicDocs = area.children["public-assets"];
      // Gail (an administrator, the Public area's owner) writes the page; the
      // fixture then makes Ann its owner so Gail is an administrator only.
      const page = await create(gail, publicDocs.id, "Public page", "# P\n");
      // A fixture edit, so the protective triggers are skipped for it.
      await db.query("BEGIN");
      await db.query("SET LOCAL session_replication_role = replica");
      await db.query("UPDATE documents SET owner_id=$2 WHERE id=$1", [
        page.id,
        ann.id,
      ]);
      await db.query("COMMIT");
      await record(userView(eve, page.id, { at: minutes(0) }));
      const at = `/api/v1/documents/${page.id}/views`;
      const asAdmin = await get(gail, at);
      assert.equal(asAdmin.status, 200, JSON.stringify(asAdmin));
      assert.equal(
        (
          await db.query("SELECT owner_id FROM documents WHERE id=$1", [
            page.id,
          ])
        ).rows[0].owner_id,
        ann.id,
      );
      assert.deepEqual(
        asAdmin.body.readers.map((x) => x.name),
        ["Eve"],
      );
      assert.equal(asAdmin.body.total, 1);
      // Eve is only a Reader of the Public area: a draft there is not hers to
      // open, so the same refusal as an unknown document.
      assert.equal((await get(eve, at)).status, 404);
      const [stats] = assetStatsTools({
        tool: (definition) => definition,
        views,
      });
      assert.deepEqual(
        (await stats.run({ actor: gail, args: { assetId: page.id } })).readers
          .length,
        1,
      );
    },
  );

  await t.test(
    "the batch answers an unreadable id exactly like an unknown id",
    async () => {
      const unknown = randomUUID();
      const other = randomUUID();
      const asked = async (id) =>
        (await get(eve, `/api/v1/stats/views?documentIds=${note.id},${id}`))
          .body;
      const withSecret = await asked(secret.id);
      const withUnknown = await asked(unknown);
      assert.deepEqual(withSecret, withUnknown);
      assert.equal(withSecret.items.length, 1);
      const only = await get(
        eve,
        `/api/v1/stats/views?documentIds=${secret.id},${other}`,
      );
      assert.equal(only.status, 200);
      assert.deepEqual(only.body.items, []);
      const many = Array.from({ length: 100 }, () => randomUUID()).join(",");
      assert.equal(
        (await get(eve, `/api/v1/stats/views?documentIds=${many}`)).status,
        200,
      );
    },
  );

  await t.test(
    "an MCP view write blocked by a held lock ends within the budget and frees its connection",
    async () => {
      const key = await apiKeyActor(eve);
      const holder = new pg.Client({ connectionString: url.href });
      await holder.connect();
      try {
        await holder.query("BEGIN");
        await holder.query(
          `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`,
          [`asset-view:${eve.id}:${note.id}:mcp:`],
        );
        const started = Date.now();
        await assert.rejects(
          views.recordMcp({
            actor: key,
            tool: "document_read",
            documentId: note.id,
          }),
        );
        const took = Date.now() - started;
        assert.ok(took < 2000, `blocked write lasted ${took} ms`);
        const waiting = await db.query(
          `SELECT count(*)::int AS n FROM pg_stat_activity
            WHERE datname=current_database() AND wait_event_type='Lock'
              AND state='active'`,
        );
        assert.equal(waiting.rows[0].n, 0, "no connection still waits");
      } finally {
        await holder.query("ROLLBACK");
        await holder.end();
      }
      assert.equal(
        await views.recordMcp({
          actor: key,
          tool: "document_read",
          documentId: note.id,
        }),
        true,
        "the pool still serves view writes",
      );
    },
  );

  await t.test(
    "an MCP view write is bounded from its first statement, the policy lock included",
    async () => {
      const key = await apiKeyActor(eve);
      const holder = new pg.Client({ connectionString: url.href });
      await holder.connect();
      try {
        // A policy change in progress: every transaction's policy lock waits.
        await holder.query("BEGIN");
        await holder.query(
          "SELECT epoch FROM policy_state WHERE singleton=true FOR UPDATE",
        );
        const started = Date.now();
        await assert.rejects(
          views.recordMcp({
            actor: key,
            tool: "document_read",
            documentId: note.id,
          }),
        );
        const took = Date.now() - started;
        // The view bound is 1 s; the pool's own lock timeout is 2 s.
        assert.ok(took < 1700, `blocked write lasted ${took} ms`);
      } finally {
        await holder.query("ROLLBACK");
        await holder.end();
      }
    },
  );
});
