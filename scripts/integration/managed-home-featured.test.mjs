import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import pg from "pg";
import "../register-css-test-loader.mjs";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createDeletionServices } from "../../server/managed/deletion-services.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { addDays, utcDay } from "../../server/managed/stats-rollup.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";

/**
 * DG-494 featured publications on Home on PostgreSQL, through the real
 * services and routes. An administrator sets at most two publications, in
 * order (`PUT /api/v1/admin/home/featured`, audited once per change); anyone
 * else gets 404 before the body is examined. Everyone who may read the
 * publications reads them (`GET /api/v1/home/featured`) in that order, each
 * as the library listing's own item plus `views30d`: people's views in the
 * last 30 days by the statistics rules (the owner's own draft views and MCP
 * reads never count; a rolled-up day comes from the rollup, never twice). A
 * withdrawn publication, and one that left Public while its reader may
 * still read it, are dropped by the read.
 */
const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const ORIGIN = configInput.origin;
const cursorKeys = `it:${Buffer.alloc(32, 5).toString("base64url")}`;
const opaque = () => randomBytes(32).toString("base64url");
const sha = (value) => createHash("sha256").update(value).digest("hex");
const DIAGRAM =
  'diagram: "1"\ntitle: Flow\nkind: architecture\nnodes:\n  - id: a\n';

async function serve(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-home-featured-db-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "dist"));
  await writeFile(join(dir, "dist/index.html"), "<!doctype html>");
  await writeFile(
    join(dir, "dist/.atlas-managed-build.json"),
    '{"version":1,"mode":"managed"}',
  );
  const server = await createManagedServer({
    config: { ...loadManagedConfig({}), distDir: join(dir, "dist"), port: 0 },
    dependencies,
    logger: () => {},
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => shutdownManagedServer(server, { graceMs: 100 }));
  return server.address().port;
}

function call(port, path, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path, method, headers, agent: false },
      (res) => {
        const parts = [];
        res.on("data", (chunk) => parts.push(chunk));
        res.on("end", () => {
          const bytes = Buffer.concat(parts);
          const json = /^application\/json/.test(
            res.headers["content-type"] ?? "",
          );
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: bytes.toString(),
            json: json && bytes.length ? JSON.parse(bytes) : undefined,
          });
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

test("featured publications on Home on PostgreSQL: administrators set at most two in order, readers get them, dropped once withdrawn or out of Public", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_home_featured_${randomUUID().replaceAll("-", "")}`;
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
  const engineDir = await mkdtemp(join(tmpdir(), "atlas-home-featured-"));
  t.after(async () => {
    await db.end();
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
    await rm(engineDir, { recursive: true, force: true });
  });
  await buildManagedEngine({ outDir: engineDir });
  const engine = await import(
    pathToFileURL(join(engineDir, "content-engine.mjs")).href
  );
  const loadEngine = () => engine;

  const now = Date.now();
  const adminGroup = randomUUID();
  const sessions = new Map();
  const evidence = new Map();
  async function employee(displayName, groupIds = []) {
    const subject = await store.transaction((tx) =>
      tx.subjects.upsert({ tenantId, objectId: randomUUID(), displayName }),
    );
    const token = opaque();
    const csrf = opaque();
    const session = await store.transaction((tx) =>
      tx.sessions.create({
        subjectId: subject.id,
        tokenHash: sha(token),
        csrfHash: sha(csrf),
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
    sessions.set(token, actor);
    evidence.set(subject.objectId, {
      ...actor,
      sessionId: undefined,
      sessionVersion: undefined,
    });
    return { actor, token, csrf };
  }
  // Alice publishes, Bob reads, Erin is an administrator.
  const alice = await employee("Alice"),
    bob = await employee("Bob"),
    erin = await employee("Erin", [adminGroup]);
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
  const compatibility = {
    contentCompatibility: createContentCompatibility({ loadEngine }),
    catalogCompatibility: createCatalogCompatibility({ loadEngine }),
  };
  const settings = {
    store,
    tenantId,
    clock: Date.now,
    administratorEvidence,
    ...compatibility,
  };
  const folders = createFolderServices({ ...settings, directory });
  const content = createContentServices(settings);
  const review = createReviewServices({ ...settings, loadEngine });
  const deletion = createDeletionServices(settings);
  const composed = composeManagedServices({
    services: { store: null, identity: configInput, cursorKeys },
    seams: {
      store,
      oidcConfigurationFactory: async () => {
        throw new Error("no provider in this suite");
      },
      directory,
      administratorEvidence,
      loadEngine,
      createContentServices: (config) =>
        createContentServices({ ...config, ...compatibility }),
      createReviewServices: (config) =>
        createReviewServices({ ...config, ...compatibility, loadEngine }),
    },
  });
  t.after(() => composed.close());
  const port = await serve(t, {
    ...composed.dependencies,
    identity: {
      ...composed.dependencies.identity,
      authenticateUnsafe(input) {
        return unsafeThenAuthenticate(this, input);
      },
      authenticate: async ({ sessionToken }) => {
        const actor = sessions.get(sessionToken);
        if (!actor)
          throw Object.assign(new Error(), {
            name: "IdentityError",
            code: "authentication-required",
          });
        return actor;
      },
    },
  });
  const cookie = (who) => ({ Cookie: `__Host-atlas_session=${who.token}` });
  const getHttp = (who, path) =>
    call(port, path, { headers: who ? cookie(who) : {} });
  const putJson = (who, path, body) => {
    const text = typeof body === "string" ? body : JSON.stringify(body);
    return call(port, path, {
      method: "PUT",
      headers: {
        ...cookie(who),
        Origin: ORIGIN,
        "X-CSRF-Token": who.csrf,
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(text),
      },
      body: text,
    });
  };
  const FEATURED = "/api/v1/home/featured",
    SET = "/api/v1/admin/home/featured";
  const featured = async (who) => {
    const response = await getHttp(who, FEATURED);
    assert.equal(response.status, 200, response.body);
    assert.deepEqual(Object.keys(response.json), ["items"]);
    return response.json.items;
  };
  const setFeatured = (who, publicationIds) =>
    putJson(who, SET, { publicationIds });
  const stored = async () =>
    (
      await db.query(
        "SELECT position, document_id, featured_by FROM home_featured ORDER BY position",
      )
    ).rows;
  const audits = async () =>
    (
      await db.query(
        "SELECT actor_id, resource_id, details FROM audit WHERE action='admin.home-featured.set' ORDER BY created_at",
      )
    ).rows;
  const row = async (id) =>
    (
      await db.query(
        "SELECT id,folder_id,publication_id,head_revision_id,version FROM documents WHERE id=$1",
        [id],
      )
    ).rows[0];

  const publicArea = await folders.ensurePublicArea({
    actor: erin.actor,
    requestId: randomUUID(),
  });
  const assetsFolder = publicArea.children["public-assets"].id;
  const personal = (
    await folders.ensurePersonalArea({
      actor: alice.actor,
      requestId: randomUUID(),
    })
  ).value.id;
  // Alice's diagram, proposed into Public › Assets and approved by Erin.
  async function publish(title) {
    const draft = (
      await content.create({
        actor: alice.actor,
        input: {
          folderId: personal,
          title,
          kind: "diagram",
          yaml: DIAGRAM,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value;
    const proposal = await review.submit({
      actor: alice.actor,
      input: {
        summary: "Publish",
        targetFolderId: assetsFolder,
        submittedDocumentId: draft.id,
        submittedRevisionId: (await row(draft.id)).head_revision_id,
        expectedPublicationId: null,
      },
      requestId: randomUUID(),
    });
    const approved = await review.approve({
      actor: erin.actor,
      proposalId: proposal.id,
      input: {
        expectedPublicationId: null,
        submittedRevisionId: proposal.submittedRevisionId,
        comment: "Approved.",
      },
      ifMatch: (
        await review.proposal({ actor: erin.actor, proposalId: proposal.id })
      ).etag,
      idempotencyKey: randomUUID(),
      requestId: randomUUID(),
    });
    const id = approved.value.documentId;
    const placed = await row(id);
    assert.equal(placed.folder_id, assetsFolder, title);
    assert.ok(placed.publication_id, title);
    return { id, publicationId: placed.publication_id, draftId: draft.id };
  }
  const first = await publish("First flow"),
    second = await publish("Second flow"),
    third = await publish("Third flow");
  const libraryItem = async (who, id) => {
    let cursor = null;
    do {
      const response = await getHttp(
        who,
        `/api/v1/library${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`,
      );
      assert.equal(response.status, 200, response.body);
      const found = response.json.items.find((item) => item.id === id);
      if (found) return found;
      cursor = response.json.nextCursor ?? null;
    } while (cursor);
    return undefined;
  };

  await t.test(
    "nothing is featured before an administrator sets it",
    async () => {
      assert.deepEqual(await featured(bob), []);
      assert.equal((await getHttp(null, FEATURED)).status, 401);
    },
  );

  await t.test(
    "an administrator sets two in order, audited once; the same list again writes nothing",
    async () => {
      const response = await setFeatured(erin, [
        second.publicationId,
        first.publicationId,
      ]);
      assert.equal(response.status, 200, response.body);
      assert.deepEqual(
        response.json.items.map((item) => item.id),
        [second.id, first.id],
      );
      assert.deepEqual(await stored(), [
        { position: 1, document_id: second.id, featured_by: erin.actor.id },
        { position: 2, document_id: first.id, featured_by: erin.actor.id },
      ]);
      const again = await setFeatured(erin, [
        second.publicationId,
        first.publicationId,
      ]);
      assert.equal(again.status, 200, again.body);
      const written = await audits();
      assert.equal(written.length, 1);
      assert.equal(written[0].actor_id, erin.actor.id);
      assert.equal(written[0].resource_id, tenantId);
      assert.deepEqual(written[0].details, {
        publicationIds: [second.publicationId, first.publicationId],
        documentIds: [second.id, first.id],
      });
    },
  );

  await t.test(
    "a reader gets them in the administrator's order, each the library listing's item plus views30d",
    async () => {
      const items = await featured(bob);
      assert.deepEqual(
        items.map((item) => item.id),
        [second.id, first.id],
      );
      for (const [item, published] of [
        [items[0], second],
        [items[1], first],
      ]) {
        assert.equal(item.publicationId, published.publicationId);
        assert.equal(item.owner.displayName, "Alice");
        assert.ok(Number.isInteger(item.views30d) && item.views30d >= 0);
        assert.equal(Object.hasOwn(item, "summary"), false);
        const listed = await libraryItem(bob, published.id);
        assert.ok(listed, "the library lists it");
        for (const [key, value] of Object.entries(listed))
          assert.deepEqual(item[key], value, key);
      }
      // The order follows the administrator, not publication time.
      const flipped = await setFeatured(erin, [
        first.publicationId,
        second.publicationId,
      ]);
      assert.equal(flipped.status, 200, flipped.body);
      assert.deepEqual(
        (await featured(bob)).map((item) => item.id),
        [first.id, second.id],
      );
      assert.equal((await audits()).length, 2);
    },
  );

  await t.test(
    "at most two distinct current publications in Public; a refused list changes nothing",
    async () => {
      const before = await stored();
      for (const body of [
        {
          publicationIds: [
            first.publicationId,
            second.publicationId,
            third.publicationId,
          ],
        },
        { publicationIds: [first.publicationId, first.publicationId] },
        { publicationIds: [first.publicationId], extra: true },
        { publicationIds: ["not-a-uuid"] },
        {},
      ]) {
        const refused = await putJson(erin, SET, body);
        assert.equal(refused.status, 400, JSON.stringify(body));
      }
      // A draft document's ID or an unknown ID is no current publication.
      for (const id of [first.draftId, randomUUID()]) {
        const refused = await setFeatured(erin, [id]);
        assert.equal(refused.status, 409, refused.body);
        assert.equal(refused.json.code, "featured-not-public");
      }
      assert.deepEqual(await stored(), before);
      assert.equal((await audits()).length, 2);
    },
  );

  await t.test(
    "anyone but an administrator gets 404 before the body is examined",
    async () => {
      const before = await stored();
      for (const body of [
        { publicationIds: [third.publicationId] },
        { publicationIds: [] },
        "{not json",
      ]) {
        for (const who of [alice, bob]) {
          const refused = await putJson(who, SET, body);
          assert.equal(refused.status, 404, refused.body);
          assert.equal(refused.json.code, "not-found");
        }
      }
      assert.deepEqual(await stored(), before);
      assert.equal((await audits()).length, 2);
    },
  );

  await t.test(
    "a non-administrator with an invalid list gets not-found, never the validation answer",
    async () => {
      const before = await stored();
      for (const body of [
        { publicationIds: ["not-a-uuid"] },
        {
          publicationIds: [
            first.publicationId,
            second.publicationId,
            third.publicationId,
          ],
        },
        { publicationIds: [third.publicationId, third.publicationId] },
        { publicationIds: [third.publicationId], extra: true },
        {},
      ]) {
        for (const who of [alice, bob]) {
          const refused = await putJson(who, SET, body);
          assert.equal(refused.status, 404, refused.body);
          assert.equal(refused.json.code, "not-found");
        }
      }
      assert.deepEqual(await stored(), before);
      assert.equal((await audits()).length, 2);
    },
  );

  await t.test(
    "views30d counts people's views in the last 30 days: never the owner's own draft views, MCP reads or older days, and a rolled-up day once",
    async () => {
      const today = utcDay(Date.now());
      const at = (day, hour = 12) =>
        new Date(`${day}T${String(hour).padStart(2, "0")}:00:00.000Z`);
      const view = (documentId, viewer, started, extra = {}) =>
        db.query(
          `INSERT INTO asset_views
             (document_id, publication_id, viewer_id, channel, source,
              api_key_id, tool, own, started_at, last_seen_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9)`,
          [
            documentId,
            extra.publicationId ?? null,
            viewer,
            extra.channel ?? "user",
            extra.channel === "mcp" ? null : "viewer",
            extra.channel === "mcp" ? randomUUID() : null,
            extra.channel === "mcp" ? "library_read" : null,
            extra.own ?? false,
            started,
          ],
        );
      // Counted: Bob today and five days ago, and Erin twenty-nine days ago.
      const fiveAgo = addDays(today, -5),
        rolled = addDays(today, -10);
      // One second into today: today, and never in the future.
      const nowish = new Date(at(today, 0).getTime() + 1000);
      await view(first.id, bob.actor.id, nowish, {
        publicationId: first.publicationId,
      });
      await view(first.id, bob.actor.id, at(fiveAgo), {
        publicationId: first.publicationId,
      });
      await view(first.id, erin.actor.id, at(addDays(today, -29)), {
        publicationId: first.publicationId,
      });
      // Not counted: the owner's own draft view, an MCP read, and a view
      // thirty days back (outside the window).
      await view(first.id, alice.actor.id, at(fiveAgo), { own: true });
      await view(first.id, bob.actor.id, at(fiveAgo), {
        channel: "mcp",
        publicationId: first.publicationId,
      });
      await view(first.id, bob.actor.id, at(addDays(today, -30)), {
        publicationId: first.publicationId,
      });
      // A rolled-up day: its four views come from the rollup; the raw view
      // left on that day is not counted a second time.
      await view(first.id, bob.actor.id, at(rolled), {
        publicationId: first.publicationId,
      });
      await db.query(
        `INSERT INTO stats_asset_daily
           (day, document_id, views_user, views_mcp, unique_viewers,
            comments_created, comments_resolved, revisions)
         VALUES ($1, $2, 4, 9, 2, 0, 0, 0)`,
        [rolled, first.id],
      );
      await db.query(
        "INSERT INTO stats_rollup_days (day, rolled_at) VALUES ($1, clock_timestamp())",
        [rolled],
      );
      const byId = Object.fromEntries(
        (await featured(bob)).map((item) => [item.id, item.views30d]),
      );
      assert.deepEqual(byId, { [first.id]: 3 + 4, [second.id]: 0 });
      // The same number for the administrator and for the owner.
      for (const who of [erin, alice])
        assert.equal(
          (await featured(who)).find((item) => item.id === first.id).views30d,
          7,
        );
    },
  );

  await t.test("a withdrawn publication is dropped by the read", async () => {
    const { version } = await row(second.id);
    await deletion.deleteDocument({
      actor: erin.actor,
      documentId: second.id,
      ifMatch: aggregateEtag({
        tenantId,
        kind: "document",
        id: second.id,
        version,
      }),
      requestId: randomUUID(),
    });
    for (const who of [bob, alice, erin])
      assert.deepEqual(
        (await featured(who)).map((item) => item.id),
        [first.id],
      );
    // The read drops it; nothing deletes the stored entry.
    assert.equal((await stored()).length, 2);
    // It cannot be featured again either.
    const refused = await setFeatured(erin, [second.publicationId]);
    assert.equal(refused.status, 409, refused.body);
  });

  await t.test(
    "a publication that left Public is dropped even while the reader may still read it",
    async () => {
      const set = await setFeatured(erin, [
        first.publicationId,
        third.publicationId,
      ]);
      assert.equal(set.status, 200, set.body);
      assert.deepEqual(
        (await featured(bob)).map((item) => item.id),
        [first.id, third.id],
      );
      // Erin's restricted team folder outside Public, which Bob may read.
      const selection = (who) => ({
        type: "user",
        tenantId,
        objectId: who.actor.objectId,
      });
      const team = (
        await folders.create({
          actor: erin.actor,
          input: {
            parentId: null,
            name: "Erin's team",
            accessMode: "restricted",
            owners: [selection(erin)],
            grants: [
              { principal: selection(erin), role: "folder-owner" },
              { principal: selection(bob), role: "reader" },
            ],
          },
          requestId: randomUUID(),
        })
      ).value;
      await store.transaction(
        async (tx) => {
          const { version } = await tx.documents.get(third.id);
          await tx.documents.move({
            id: third.id,
            expectedVersion: version,
            folderId: team.id,
            audit: {
              actorId: erin.actor.id,
              action: "home-featured.fixture",
              requestId: randomUUID(),
            },
          });
        },
        { policyMutation: true },
      );
      const readable = await getHttp(
        bob,
        `/api/v1/publications/${third.publicationId}`,
      );
      assert.equal(readable.status, 200, readable.body);
      for (const who of [bob, erin])
        assert.deepEqual(
          (await featured(who)).map((item) => item.id),
          [first.id],
        );
      const refused = await setFeatured(erin, [third.publicationId]);
      assert.equal(refused.status, 409, refused.body);
    },
  );

  await t.test(
    "a reader denied publication.read on Public gets no featured item",
    async () => {
      assert.deepEqual(
        (await featured(bob)).map((item) => item.id),
        [first.id],
      );
      // Public's everyone-signed-in grant is removed: Bob may no longer
      // read its publications, while Erin still owns Public as an
      // administrator. The grant is put back afterwards.
      const removed = (
        await db.query(
          "DELETE FROM folder_grants WHERE principal_type='everyone-signed-in' RETURNING *",
        )
      ).rows;
      assert.ok(removed.length > 0, "Public has an everyone-signed-in grant");
      try {
        const denied = await getHttp(
          bob,
          `/api/v1/publications/${first.publicationId}`,
        );
        assert.notEqual(denied.status, 200, denied.body);
        assert.deepEqual(await featured(bob), []);
        assert.deepEqual(
          (await featured(erin)).map((item) => item.id),
          [first.id],
        );
      } finally {
        await db.query(
          "INSERT INTO folder_grants SELECT * FROM json_populate_recordset(null::folder_grants, $1)",
          [JSON.stringify(removed)],
        );
      }
      assert.deepEqual(
        (await featured(bob)).map((item) => item.id),
        [first.id],
      );
    },
  );

  await t.test("an empty list clears every entry, audited", async () => {
    const cleared = await setFeatured(erin, []);
    assert.equal(cleared.status, 200, cleared.body);
    assert.deepEqual(cleared.json, { items: [] });
    assert.deepEqual(await stored(), []);
    assert.deepEqual(await featured(bob), []);
    const written = await audits();
    assert.equal(written.length, 4);
    assert.deepEqual(written.at(-1).details, {
      publicationIds: [],
      documentIds: [],
    });
  });
});
