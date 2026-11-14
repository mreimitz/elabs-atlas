import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createAdminServices } from "../../server/managed/admin-services.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { createViewServices } from "../../server/managed/view-services.mjs";
import {
  addDays,
  createStatsServices,
  csvColumns,
  dayStart,
  utcDay,
} from "../../server/managed/stats-rollup.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { compileRoutes } from "../../server/managed/routes/table.mjs";
import {
  statsAdapter,
  statsRoutes,
} from "../../server/managed/routes/stats.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION, MIGRATION_FILES } from "./migration-expectations.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

/**
 * DG-217 on PostgreSQL: collaboration statistics. Views are stamped on past
 * UTC days with explicit timestamps (never by sleeping), comments are stored
 * on past days directly, revisions are saved today through the services. The
 * statistics service runs on a fixed clock, so "today" cannot move while the
 * suite runs. Proves: per-channel counts per day from the rollup, an
 * idempotent rollup, the owner's own draft views counted nowhere, readers
 * for the owner and not for a Reader, the draft-work counts (comments,
 * resolutions, revisions) withheld from a publication-only Reader in JSON
 * and CSV but kept for the author and the folder owner, a person's own activity, platform
 * statistics for administrators only (404 otherwise), CSV equal to JSON on
 * every route, and a missing past day filled when it is read.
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
const STATS_MIGRATION = MIGRATION_FILES.find((name) =>
  name.endsWith("-collaboration-stats.sql"),
);

test("collaboration statistics on PostgreSQL", async (t) => {
  assert.ok(STATS_MIGRATION, "the statistics migration is in the directory");
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_stats_${randomUUID().replaceAll("-", "")}`;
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

  // One fixed "now" for the statistics: its UTC day is today throughout.
  const now = Date.now();
  const today = utcDay(now);
  const [d1, d2, d3] = [-3, -2, -1].map((n) => addDays(today, n));
  const at = (day, hour) => new Date(dayStart(day) + hour * 3600000);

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
  // Ann owns the notes, Pat owns the folder, Eve and Bea read, Gail administers.
  const ann = await employee("Ann"),
    pat = await employee("Pat"),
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
  const statsSettings = { ...settings, clock: () => now };
  const views = createViewServices({
    ...statsSettings,
    administratorEvidence,
    directory,
    ...compatibility,
  });
  const stats = createStatsServices({
    ...statsSettings,
    administratorEvidence,
    ...compatibility,
    views,
  });
  const adminServices = createAdminServices({
    ...statsSettings,
    administratorEvidence,
  });

  const folder = await store.transaction(
    async (tx) => {
      const f = await tx.folders.create({
        name: "Desk",
        ownerIds: [pat.id],
        accessMode: "restricted",
        audit: { actorId: pat.id, action: "fixture", requestId: "r" },
      });
      for (const [actor, role] of [
        [pat, "folder-owner"],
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
        "SELECT head_revision_id,publication_id FROM documents WHERE id=$1",
        [id],
      )
    ).rows[0];
  const create = async (actor, title, text) =>
    (
      await content.create({
        actor,
        input: {
          folderId: folder.id,
          title,
          kind: "doc",
          yaml: text,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value;
  async function publish(documentId) {
    const { head_revision_id: head, publication_id: expectedPublicationId } =
      await row(documentId);
    const proposal = await review.submit({
      actor: ann,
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
      actor: pat,
      proposalId: proposal.id,
      input: {
        expectedPublicationId,
        submittedRevisionId: head,
        comment: "Approved.",
      },
      ifMatch: (await review.proposal({ actor: pat, proposalId: proposal.id }))
        .etag,
      idempotencyKey: randomUUID(),
      requestId: randomUUID(),
    });
    return (await row(documentId)).publication_id;
  }
  // Ann's published note and her unpublished draft, saved today.
  const note = await create(ann, "Ann notes", "# Ann notes\n");
  const notePub = await publish(note.id);
  const draft = await create(ann, "Ann draft", "# Draft\n");
  const noteHead = (await row(note.id)).head_revision_id;

  // Views on three past days: Eve opens the note every day, Bea on d2, and
  // Eve reads it once through MCP on d2. Ann opens her own draft on d2 (own,
  // never counted) and Pat opens it on d3 (counted: not his own).
  const record = (input) => store.transaction((tx) => views.record(tx, input));
  const eveKey = await store.transaction((tx) =>
    tx.apiKeys.create({
      id: randomUUID(),
      tenantId,
      subjectId: eve.id,
      name: "stats test",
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
  for (const day of [d1, d2, d3])
    await record({
      viewerId: eve.id,
      documentId: note.id,
      publicationId: notePub,
      channel: "user",
      source: "viewer",
      at: at(day, 9),
    });
  await record({
    viewerId: bea.id,
    documentId: note.id,
    publicationId: notePub,
    channel: "user",
    source: "viewer",
    at: at(d2, 11),
  });
  await record({
    viewerId: eve.id,
    documentId: note.id,
    publicationId: notePub,
    channel: "mcp",
    apiKeyId: eveKey.id,
    tool: "document_read",
    at: at(d2, 14),
  });
  await record({
    viewerId: ann.id,
    documentId: draft.id,
    channel: "user",
    source: "viewer",
    at: at(d2, 10),
  });
  await record({
    viewerId: pat.id,
    documentId: draft.id,
    channel: "user",
    source: "viewer",
    at: at(d3, 10),
  });
  const own = await db.query("SELECT own FROM asset_views WHERE viewer_id=$1", [
    ann.id,
  ]);
  assert.deepEqual(
    own.rows.map((r) => r.own),
    [true],
  );

  // Eve opens a thread on the note on d1, Ann replies on d2 and resolves it
  // on d3.
  const thread = randomUUID();
  await db.query(
    `INSERT INTO comment_threads (id, document_id, anchor, revision_id, mode,
       status, created_by, created_at, resolved_by, resolved_at, resolved_revision_id)
     VALUES ($1, $2, '{"kind":"text"}', $3, 'comment', 'resolved', $4, $5, $6, $7, $3)`,
    [thread, note.id, noteHead, eve.id, at(d1, 12), ann.id, at(d3, 12)],
  );
  for (const [author, when] of [
    [eve.id, at(d1, 12)],
    [ann.id, at(d2, 12)],
  ])
    await db.query(
      `INSERT INTO comment_entries (id, thread_id, author_id, body, created_at)
       VALUES ($1, $2, $3, 'Looks right.', $4)`,
      [randomUUID(), thread, author, when],
    );

  // The routes, called as the server calls them.
  const table = compileRoutes([statsRoutes]);
  const adapter = statsAdapter({ stats });
  const response = () => ({
    headers: {},
    setHeader(key, value) {
      this.headers[key.toLowerCase()] = value;
    },
    writeHead(status, headers = {}) {
      this.status = status;
      for (const [key, value] of Object.entries(headers))
        this.headers[key.toLowerCase()] = value;
    },
    end(body) {
      this.body = body;
    },
  });
  async function get(actor, target) {
    const path = target.split("?")[0];
    const route = table(path, "GET");
    assert.ok(route, path);
    const req = {
      method: "GET",
      url: target,
      headersDistinct: { cookie: [`__Host-atlas_session=${"S".repeat(43)}`] },
    };
    const res = response();
    try {
      const documentId = path.startsWith("/api/v1/documents/")
        ? path.split("/")[4]
        : undefined;
      await route.handler({
        req,
        res,
        params: documentId ? { documentId } : {},
        dependencies: {
          identity: { authenticate: async () => actor },
          activity: adapter,
          admin: {
            gate: ({ actor: who }) => adminServices.gate({ actor: who }),
          },
        },
      });
      const type = res.headers["content-type"];
      return {
        status: res.status,
        type,
        text: res.body,
        body: type.startsWith("application/json")
          ? JSON.parse(res.body)
          : undefined,
      };
    } catch (error) {
      return publicError(error);
    }
  }
  const pick = (days, date) => days.find((d) => d.date === date);
  const revisionsBy = async (actorId) =>
    Number(
      (
        await db.query(
          "SELECT count(*)::int AS n FROM revisions WHERE ($1::uuid IS NULL OR actor_id=$1::uuid)",
          [actorId],
        )
      ).rows[0].n,
    );

  await t.test(
    "user views on three days and an MCP read on one give the per-channel counts",
    async () => {
      const r = await get(
        ann,
        `/api/v1/documents/${note.id}/activity?window=7d`,
      );
      assert.equal(r.status, 200, JSON.stringify(r));
      assert.equal(r.body.documentId, note.id);
      assert.equal(r.body.window, "7d");
      assert.equal(r.body.days.length, 7);
      assert.deepEqual(
        r.body.days.map((d) => d.date),
        [-6, -5, -4, -3, -2, -1, 0].map((n) => addDays(today, n)),
        "oldest first, today included, every day present",
      );
      const day = (date) => pick(r.body.days, date);
      assert.deepEqual(day(d1), {
        date: d1,
        viewsUser: 1,
        viewsMcp: 0,
        uniqueViewers: 1,
        commentsCreated: 1,
        commentsResolved: 0,
        revisions: 0,
      });
      assert.deepEqual(day(d2), {
        date: d2,
        viewsUser: 2,
        viewsMcp: 1,
        uniqueViewers: 2,
        commentsCreated: 1,
        commentsResolved: 0,
        revisions: 0,
      });
      assert.deepEqual(day(d3), {
        date: d3,
        viewsUser: 1,
        viewsMcp: 0,
        uniqueViewers: 1,
        commentsCreated: 0,
        commentsResolved: 1,
        revisions: 0,
      });
      // Today is live: the note's revisions were saved now.
      const noteRevisions = Number(
        (
          await db.query(
            "SELECT count(*)::int AS n FROM revisions WHERE document_id=$1",
            [note.id],
          )
        ).rows[0].n,
      );
      assert.ok(noteRevisions >= 1);
      assert.equal(day(today).revisions, noteRevisions);
      assert.equal(day(addDays(today, -6)).viewsUser, 0);
      // Totals add the days; unique viewers are distinct over the window.
      assert.deepEqual(r.body.totals, {
        viewsUser: 4,
        viewsMcp: 1,
        uniqueViewers: 2,
        commentsCreated: 2,
        commentsResolved: 1,
        revisions: noteRevisions,
      });
      // The past days came from the rollup.
      const marks = await db.query(
        "SELECT to_char(day,'YYYY-MM-DD') AS day FROM stats_rollup_days WHERE day >= $1::date ORDER BY day",
        [addDays(today, -6)],
      );
      assert.deepEqual(
        marks.rows.map((m) => m.day),
        [-6, -5, -4, -3, -2, -1].map((n) => addDays(today, n)),
      );
      const stored = await db.query(
        "SELECT views_user, views_mcp, unique_viewers FROM stats_asset_daily WHERE document_id=$1 AND day=$2::date",
        [note.id, d2],
      );
      assert.deepEqual(stored.rows, [
        { views_user: 2, views_mcp: 1, unique_viewers: 2 },
      ]);
    },
  );

  await t.test("re-running a day gives the same rows", async () => {
    const snapshot = async () =>
      (
        await db.query(
          `SELECT 'a' AS t, document_id::text AS k, views_user, views_mcp, unique_viewers AS u,
                  comments_created, comments_resolved, revisions FROM stats_asset_daily WHERE day=$1::date
           UNION ALL
           SELECT 'u', subject_id::text, views_user, views_mcp, assets_viewed,
                  comments_created, comments_resolved, revisions FROM stats_user_daily WHERE day=$1::date
           UNION ALL
           SELECT 'p', active_users::text, views_user, views_mcp, unique_viewers,
                  comments_created, comments_resolved, revisions FROM stats_platform_daily WHERE day=$1::date
           ORDER BY 1, 2`,
          [d2],
        )
      ).rows;
    const before = await snapshot();
    assert.ok(before.length >= 3);
    await stats.rollupDay(d2);
    await stats.rollupDay(d2);
    assert.deepEqual(await snapshot(), before);
    // Every day of the window already has its marker: nothing is rolled again.
    assert.deepEqual(await stats.ensureDays(addDays(today, -6), today), {
      rolled: 0,
    });
    // Today and the future cannot be rolled up.
    await assert.rejects(stats.rollupDay(today), { code: "invalid-input" });
  });

  await t.test(
    "the owner's own draft views count nowhere; someone else's do",
    async () => {
      const asset = await get(
        ann,
        `/api/v1/documents/${draft.id}/activity?window=7d`,
      );
      assert.equal(asset.status, 200, JSON.stringify(asset));
      assert.equal(pick(asset.body.days, d2).viewsUser, 0);
      assert.equal(pick(asset.body.days, d3).viewsUser, 1);
      assert.equal(asset.body.totals.viewsUser, 1);
      assert.equal(asset.body.totals.uniqueViewers, 1);
      const mine = await get(ann, "/api/v1/me/activity?window=7d");
      assert.equal(mine.status, 200, JSON.stringify(mine));
      assert.equal(mine.body.totals.viewsUser, 0);
      assert.equal(mine.body.totals.assetsViewed, 0);
      const platform = await get(gail, "/api/v1/admin/statistics?window=7d");
      assert.equal(platform.status, 200, JSON.stringify(platform));
      // Eve 3, Bea 1, Pat 1; Ann's own draft view is not among them.
      assert.equal(platform.body.totals.viewsUser, 5);
      assert.equal(pick(platform.body.days, d2).viewsUser, 2);
      assert.equal(platform.body.totals.uniqueViewers, 3);
      const stored = await db.query(
        "SELECT count(*)::int AS n FROM stats_user_daily WHERE subject_id=$1 AND views_user > 0",
        [ann.id],
      );
      assert.equal(stored.rows[0].n, 0);
    },
  );

  await t.test(
    "readers are present for the owner and absent for a Reader",
    async () => {
      const asOwner = await get(
        ann,
        `/api/v1/documents/${note.id}/activity?window=7d`,
      );
      assert.ok(Array.isArray(asOwner.body.readers));
      assert.deepEqual(asOwner.body.readers.map((x) => x.name).sort(), [
        "Bea",
        "Eve",
      ]);
      const asReader = await get(
        eve,
        `/api/v1/documents/${note.id}/activity?window=7d`,
      );
      assert.equal(asReader.status, 200, JSON.stringify(asReader));
      assert.equal("readers" in asReader.body, false);
      // The view numbers are the same for both.
      const views = ({ date, viewsUser, viewsMcp, uniqueViewers }) => ({
        date,
        viewsUser,
        viewsMcp,
        uniqueViewers,
      });
      assert.deepEqual(asReader.body.days, asOwner.body.days.map(views));
      // A Reader cannot open the unpublished draft: the same 404 as unknown.
      const hidden = await get(
        eve,
        `/api/v1/documents/${draft.id}/activity?window=7d`,
      );
      assert.equal(hidden.status, 404);
      const unknown = await get(
        eve,
        `/api/v1/documents/${randomUUID()}/activity?window=7d`,
      );
      assert.equal(unknown.status, 404);
      assert.equal(unknown.code, hidden.code);
    },
  );

  await t.test(
    "a publication-only Reader gets the views but no draft-work counts; the author and folder owner get all",
    async () => {
      const path = `/api/v1/documents/${note.id}/activity?window=7d`;
      const draftWork = ["commentsCreated", "commentsResolved", "revisions"];
      const asReader = await get(eve, path);
      assert.equal(asReader.status, 200, JSON.stringify(asReader));
      for (const day of asReader.body.days)
        assert.deepEqual(Object.keys(day), [
          "date",
          "viewsUser",
          "viewsMcp",
          "uniqueViewers",
        ]);
      assert.deepEqual(Object.keys(asReader.body.totals), [
        "viewsUser",
        "viewsMcp",
        "uniqueViewers",
      ]);
      assert.equal(pick(asReader.body.days, d2).viewsMcp, 1);
      assert.equal(asReader.body.totals.viewsUser, 4);
      const csv = await get(eve, `${path}&format=csv`);
      assert.equal(csv.status, 200, JSON.stringify(csv));
      const [header, ...rows] = csv.text.trimEnd().split("\r\n");
      assert.equal(header, "date,views_user,views_mcp,unique_viewers");
      assert.equal(rows.length, 7);
      for (const row of rows) assert.equal(row.split(",").length, 4);
      // Ann wrote the note (the authoring rule), Pat owns the folder: both
      // read the head and see every count, in JSON and in CSV.
      for (const actor of [ann, pat]) {
        const full = await get(actor, path);
        assert.equal(full.status, 200, JSON.stringify(full));
        for (const key of draftWork) {
          assert.ok(
            full.body.days.every((day) => Number.isInteger(day[key])),
            key,
          );
          assert.ok(Number.isInteger(full.body.totals[key]), key);
        }
        assert.equal(pick(full.body.days, d1).commentsCreated, 1);
        const fullCsv = await get(actor, `${path}&format=csv`);
        assert.equal(
          fullCsv.text.split("\r\n")[0],
          csvColumns("asset").join(","),
        );
      }
    },
  );

  await t.test(
    "/me/activity shows the person's own views, comments and revisions",
    async () => {
      const asEve = await get(eve, "/api/v1/me/activity?window=7d");
      assert.equal(asEve.status, 200, JSON.stringify(asEve));
      assert.equal(asEve.body.window, "7d");
      assert.deepEqual(pick(asEve.body.days, d2), {
        date: d2,
        viewsUser: 1,
        viewsMcp: 1,
        assetsViewed: 1,
        commentsCreated: 0,
        commentsResolved: 0,
        revisions: 0,
      });
      assert.deepEqual(asEve.body.totals, {
        viewsUser: 3,
        viewsMcp: 1,
        assetsViewed: 1,
        commentsCreated: 1,
        commentsResolved: 0,
        revisions: 0,
      });
      const asAnn = await get(ann, "/api/v1/me/activity?window=7d");
      assert.equal(pick(asAnn.body.days, d2).commentsCreated, 1);
      assert.equal(pick(asAnn.body.days, d3).commentsResolved, 1);
      const annRevisions = await revisionsBy(ann.id);
      assert.ok(annRevisions >= 2);
      assert.equal(pick(asAnn.body.days, today).revisions, annRevisions);
      assert.equal(asAnn.body.totals.revisions, annRevisions);
      // Default window.
      const fallback = await get(eve, "/api/v1/me/activity");
      assert.equal(fallback.body.window, "30d");
      assert.equal(fallback.body.days.length, 30);
      assert.equal(fallback.body.totals.viewsUser, 3);
    },
  );

  await t.test(
    "platform statistics: 404 for anyone not an administrator, totals for an administrator",
    async () => {
      for (const actor of [ann, pat, eve]) {
        const denied = await get(actor, "/api/v1/admin/statistics?window=7d");
        assert.equal(denied.status, 404, actor.displayName);
        assert.equal(denied.code, "not-found");
        // Decided before the query: an invalid window is still 404.
        const invalidQuery = await get(
          actor,
          "/api/v1/admin/statistics?window=999d",
        );
        assert.equal(invalidQuery.status, 404);
        // The service refuses on its own too.
        await assert.rejects(
          stats.platformStatistics({ actor, window: "7d" }),
          { code: "not-found" },
        );
      }
      const r = await get(gail, "/api/v1/admin/statistics?window=7d");
      assert.equal(r.status, 200, JSON.stringify(r));
      const allRevisions = await revisionsBy(null);
      const actors = (
        await db.query("SELECT DISTINCT actor_id FROM revisions")
      ).rows.map((x) => x.actor_id);
      const active = new Set([eve.id, bea.id, pat.id, ann.id, ...actors]);
      assert.deepEqual(r.body.totals, {
        viewsUser: 5,
        viewsMcp: 1,
        uniqueViewers: 3,
        activeUsers: active.size,
        commentsCreated: 2,
        commentsResolved: 1,
        revisions: allRevisions,
      });
      // d2: Eve and Bea viewed, Ann replied (her own draft view aside).
      assert.deepEqual(pick(r.body.days, d2), {
        date: d2,
        viewsUser: 2,
        viewsMcp: 1,
        uniqueViewers: 2,
        activeUsers: 3,
        commentsCreated: 1,
        commentsResolved: 0,
        revisions: 0,
      });
      assert.equal(pick(r.body.days, today).revisions, allRevisions);
      const bad = await get(gail, "/api/v1/admin/statistics?window=0d");
      assert.equal(bad.status, 400);
    },
  );

  await t.test("CSV equals JSON on each of the three routes", async () => {
    for (const [actor, path, scope] of [
      [ann, `/api/v1/documents/${note.id}/activity`, "asset"],
      [eve, "/api/v1/me/activity", "user"],
      [gail, "/api/v1/admin/statistics", "platform"],
    ]) {
      const asJson = await get(actor, `${path}?window=7d`);
      const asCsv = await get(actor, `${path}?window=7d&format=csv`);
      assert.equal(asCsv.status, 200, JSON.stringify(asCsv));
      assert.equal(asCsv.type, "text/csv; charset=utf-8");
      assert.ok(asCsv.text.endsWith("\r\n"));
      const [header, ...lines] = asCsv.text.trimEnd().split("\r\n");
      const columns = header.split(",");
      assert.deepEqual(columns, csvColumns(scope));
      assert.equal(columns[0], "date");
      const camel = (c) => c.replace(/_([a-z])/g, (_, x) => x.toUpperCase());
      const parsed = lines.map((line) =>
        Object.fromEntries(
          line
            .split(",")
            .map((cell, i) => [
              camel(columns[i]),
              i === 0 ? cell : Number(cell),
            ]),
        ),
      );
      assert.deepEqual(parsed, asJson.body.days, path);
      const bad = await get(actor, `${path}?window=7d&format=xlsx`);
      assert.equal(bad.status, 400, path);
    }
  });

  await t.test("a missing past day is filled when it is read", async () => {
    await db.query("DELETE FROM stats_asset_daily WHERE day=$1::date", [d1]);
    await db.query("DELETE FROM stats_user_daily WHERE day=$1::date", [d1]);
    await db.query("DELETE FROM stats_platform_daily WHERE day=$1::date", [d1]);
    await db.query("DELETE FROM stats_rollup_days WHERE day=$1::date", [d1]);
    const r = await get(ann, `/api/v1/documents/${note.id}/activity?window=7d`);
    assert.equal(r.status, 200, JSON.stringify(r));
    assert.equal(pick(r.body.days, d1).viewsUser, 1);
    assert.equal(pick(r.body.days, d1).commentsCreated, 1);
    const marked = await db.query(
      "SELECT count(*)::int AS n FROM stats_rollup_days WHERE day=$1::date",
      [d1],
    );
    assert.equal(marked.rows[0].n, 1);
    const stored = await db.query(
      "SELECT views_user, comments_created FROM stats_asset_daily WHERE document_id=$1 AND day=$2::date",
      [note.id, d1],
    );
    assert.deepEqual(stored.rows, [{ views_user: 1, comments_created: 1 }]);
    // The daily job rolls up the rest of the last 365 days once, then finds
    // nothing left to do.
    const first = await stats.catchUp();
    assert.ok(first.rolled > 0);
    assert.deepEqual(await stats.catchUp(), { rolled: 0 });
    const days = await db.query(
      "SELECT count(*)::int AS n FROM stats_rollup_days",
    );
    assert.equal(days.rows[0].n, 365);
  });
});
