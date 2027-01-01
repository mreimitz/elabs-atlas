import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { moveAdapter } from "../../server/managed/routes/moves.mjs";
import { createMoveServices } from "../../server/managed/move-services.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";

const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const ORIGIN = configInput.origin;
const cursorKeys = `it:${Buffer.alloc(32, 9).toString("base64url")}`;
const opaque = () => randomBytes(32).toString("base64url");
const sha = (value) => createHash("sha256").update(value).digest("hex");

/**
 * Serves the real managed server (createManagedServer with the mounted route
 * table from routes/index.mjs) over the composed dependencies.
 */
async function serve(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-move-db-"));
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
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString();
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: text,
            json: text ? JSON.parse(text) : undefined,
          });
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

function assertError(response, status, code) {
  assert.equal(response.status, status, response.body);
  assert.deepEqual(Object.keys(response.json), ["error", "code", "requestId"]);
  assert.equal(response.json.code, code);
  assert.equal(response.headers.etag, undefined);
  assert.equal(response.headers["cache-control"], "no-store");
}

test("move routes on PostgreSQL: previews, binding, exposure, history, parity, grace", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_moves_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const engineDir = await mkdtemp(join(tmpdir(), "atlas-managed-move-engine-"));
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

  const now = Date.now();
  const actors = new Map();
  const evidence = new Map();
  async function employee(displayName) {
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
      groupIds: [],
      verifiedAt: now - 1,
      expiresAt: now + 600000,
      writableUntil: now + 600000,
      identityVersion: "1",
      sessionId: session.id,
      sessionVersion: String(session.version),
    };
    actors.set(token, actor);
    evidence.set(subject.objectId, {
      ...actor,
      sessionId: undefined,
      sessionVersion: undefined,
    });
    return { actor, token, csrf };
  }
  const owner = await employee("Owner"),
    coowner = await employee("Co-owner"),
    author = await employee("Author"),
    reader = await employee("Reader"),
    outsider = await employee("Outsider"),
    stranger = await employee("Stranger");
  const fixtureAudit = () => ({
    actorId: owner.actor.id,
    action: "routes.fixture",
    requestId: randomUUID(),
  });
  async function folder(
    folderName,
    grants,
    { parentId = null, owners = [owner] } = {},
  ) {
    return store.transaction(
      async (tx) => {
        const f = await tx.folders.create({
          audit: fixtureAudit(),
          name: folderName,
          ownerIds: owners.map((who) => who.actor.id),
          accessMode: parentId ? "inherited" : "restricted",
          ...(parentId ? { parentId } : {}),
        });
        // Every owner holds an explicit folder-owner grant (policy rule).
        for (const [who, role] of [
          ...owners
            .filter((o) => !grants.some(([who]) => who === o))
            .map((o) => [o, "folder-owner"]),
          ...grants,
        ])
          await tx.grants.add({
            folderId: f.id,
            tenantId,
            principalType: "user",
            objectId: who.actor.objectId,
            role,
          });
        return f;
      },
      { policyMutation: true },
    );
  }
  // Team: the source audience. Narrow drops the reader. Wide adds an
  // outsider (a broader audience). Promote keeps the same people but makes
  // the reader a contributor, who could then read unpublished drafts.
  const team = await folder(
    "Team",
    [
      [owner, "folder-owner"],
      [coowner, "folder-owner"],
      [author, "contributor"],
      [reader, "reader"],
    ],
    { owners: [owner, coowner] },
  );
  const narrow = await folder(
    "Narrow",
    [
      [owner, "folder-owner"],
      [coowner, "folder-owner"],
      [author, "contributor"],
    ],
    { owners: [owner, coowner] },
  );
  const wide = await folder(
    "Wide",
    [
      [owner, "folder-owner"],
      [coowner, "folder-owner"],
      [author, "contributor"],
      [reader, "reader"],
      [outsider, "reader"],
    ],
    { owners: [owner, coowner] },
  );
  const promote = await folder(
    "Promote",
    [
      [owner, "folder-owner"],
      [coowner, "folder-owner"],
      [author, "contributor"],
      [reader, "contributor"],
    ],
    { owners: [owner, coowner] },
  );
  // The owner can read but not manage this one; nobody else sees Foreign.
  const readable = await folder(
    "Readable only",
    [
      [owner, "reader"],
      [outsider, "folder-owner"],
    ],
    { owners: [outsider] },
  );
  const foreign = await folder("Foreign", [[outsider, "folder-owner"]], {
    owners: [outsider],
  });
  const unrelated = await folder("Unrelated", [[owner, "folder-owner"]]);

  const directory = {
    operationTimeoutMs: 1000,
    async inspect(objectId) {
      return evidence.get(objectId);
    },
    async inspectGroup() {
      return undefined;
    },
  };
  const compatibility = {
    contentCompatibility: createContentCompatibility({
      loadEngine: () => engine,
    }),
    catalogCompatibility: createCatalogCompatibility({
      loadEngine: () => engine,
    }),
  };
  const composed = composeManagedServices({
    services: { store: null, identity: configInput, cursorKeys },
    seams: {
      store,
      oidcConfigurationFactory: async () => {
        throw new Error("no provider in this suite");
      },
      directory,
      createContentServices: (config) =>
        createContentServices({ ...config, ...compatibility }),
    },
  });
  t.after(() => composed.close());
  // The composition registers the move adapter over its own move services.
  assert.deepEqual(Object.keys(composed.dependencies.moves).sort(), [
    "commitMove",
    "previewMove",
  ]);
  const port = await serve(t, {
    ...composed.dependencies,
    // Eligibility rechecks are covered by the auth-routes suites. Here the
    // cookie maps to the stored session; Origin and CSRF go through the real
    // composed identity against PostgreSQL, and the move services recheck
    // the session row and evaluate policy in their own transactions.
    identity: {
      ...composed.dependencies.identity,
      authenticateUnsafe(input) {
        return unsafeThenAuthenticate(this, input);
      },
      authenticate: async ({ sessionToken }) => {
        const actor = actors.get(sessionToken);
        if (!actor)
          throw Object.assign(new Error(), {
            name: "IdentityError",
            code: "authentication-required",
          });
        return actor;
      },
    },
  });

  const headers = (who, extra = {}) => ({
    Cookie: `__Host-atlas_session=${who.token}`,
    Origin: ORIGIN,
    "X-CSRF-Token": who.csrf,
    ...extra,
  });
  const send = (path, who, body, extra = {}) => {
    const text = typeof body === "string" ? body : JSON.stringify(body);
    return call(port, path, {
      method: "POST",
      headers: {
        ...headers(who, { "Content-Type": "application/json", ...extra }),
        "Content-Length": Buffer.byteLength(text),
      },
      body: text,
    });
  };
  const get = (path, who) =>
    call(port, path, {
      headers: { Cookie: `__Host-atlas_session=${who.token}` },
    });
  const preview = (who, kind, resourceId, destinationFolderId, extra) =>
    send(
      `/api/v1/${kind}s/${resourceId}/move-preview`,
      who,
      { destinationFolderId },
      extra,
    );
  const commit = (who, kind, resourceId, ifMatch, body, extra = {}) =>
    send(`/api/v1/${kind}s/${resourceId}/move`, who, body, {
      ...(ifMatch === undefined ? {} : { "If-Match": ifMatch }),
      ...extra,
    });
  const moveBody = (p, overrides = {}) => ({
    previewId: p.id,
    destinationFolderId: p.destinationFolderId,
    expectedDestinationEtag: p.destinationEtag,
    acknowledgeExposure: false,
    ...overrides,
  });
  const snapshot = async () => ({
    documents: (
      await db.query(
        "SELECT id, version::text, folder_id FROM documents ORDER BY id",
      )
    ).rows,
    folders: (
      await db.query(
        "SELECT id, version::text, parent_id FROM folders ORDER BY id",
      )
    ).rows,
    grants: (await db.query("SELECT * FROM folder_grants ORDER BY id")).rows,
    moveAudit: (
      await db.query(
        "SELECT actor_id, resource_id, resource_version::text FROM audit WHERE action='resource.move' ORDER BY created_at, id",
      )
    ).rows,
    audit: (await db.query("SELECT count(*)::int AS n FROM audit")).rows[0].n,
    events: (await db.query("SELECT count(*)::int AS n FROM event_outbox"))
      .rows[0].n,
    epoch: (await db.query("SELECT epoch::text FROM policy_state")).rows[0]
      .epoch,
    previews: (
      await db.query(
        "SELECT id, actor_id, resource_id, destination_folder_id FROM move_previews ORDER BY id",
      )
    ).rows,
  });
  const etagOf = async (path, who = owner) => {
    const response = await get(path, who);
    assert.equal(response.status, 200, response.body);
    return { etag: response.headers.etag, json: response.json };
  };

  const yaml = 'diagram: "1"\nnodes:\n  - id: root\nedges: []\n';
  async function createDocument(title, folderId = team.id, who = author) {
    const created = await send("/api/v1/documents", who, {
      folderId,
      title,
      kind: "diagram",
      yaml,
      schemaVersion: "1",
      dependencySelections: [],
    });
    assert.equal(created.status, 201, created.body);
    return created.json.id;
  }

  await t.test(
    "document: preview then commit into a narrower folder, audited once",
    async () => {
      const id = await createDocument("Narrowed plan");
      const source = await etagOf(`/api/v1/documents/${id}`);
      const destination = await etagOf(`/api/v1/folders/${narrow.id}`);
      const before = await snapshot();

      const previewed = await preview(owner, "document", id, narrow.id);
      assert.equal(previewed.status, 200, previewed.body);
      validateManagedModel("MovePreview", previewed.json);
      const p = previewed.json;
      assert.equal(previewed.headers.etag, undefined);
      assert.equal(previewed.headers["cache-control"], "no-store");
      assert.equal(p.sourceId, id);
      assert.equal(p.destinationFolderId, narrow.id);
      assert.equal(p.sourceEtag, source.etag);
      assert.equal(p.destinationEtag, destination.etag);
      // Narrowing: nobody gains access and no restricted history is exposed.
      assert.equal(p.broadensAccess, false);
      assert.equal(p.blockedRestrictedHistory, false);
      assert.ok(Date.parse(p.expiresAt) > Date.now());
      // A preview stores one bound row and nothing else.
      const afterPreview = await snapshot();
      assert.deepEqual(
        { ...afterPreview, previews: before.previews },
        before,
        "a preview changes no domain, audit, event or epoch row",
      );
      assert.deepEqual(
        afterPreview.previews.filter(
          (row) => !before.previews.some((old) => old.id === row.id),
        ),
        [
          {
            id: p.id,
            actor_id: owner.actor.id,
            resource_id: id,
            destination_folder_id: narrow.id,
          },
        ],
      );

      // Missing If-Match, a stale destination ETag, a different destination
      // and a body the contract does not allow are refused and change nothing.
      assertError(
        await commit(owner, "document", id, undefined, moveBody(p)),
        428,
        "precondition-required",
      );
      assertError(
        await commit(
          owner,
          "document",
          id,
          p.sourceEtag,
          moveBody(p, { expectedDestinationEtag: source.etag }),
        ),
        412,
        "precondition-failed",
      );
      assertError(
        await commit(
          owner,
          "document",
          id,
          p.sourceEtag,
          moveBody(p, { destinationFolderId: wide.id }),
        ),
        // The owner may move it to Wide, but this preview is for Narrow.
        409,
        "conflict",
      );
      assertError(
        await commit(owner, "document", id, p.sourceEtag, {
          ...moveBody(p),
          force: true,
        }),
        400,
        "invalid-request",
      );
      const { acknowledgeExposure, ...withoutAcknowledgement } = moveBody(p);
      assert.equal(acknowledgeExposure, false);
      assertError(
        await commit(
          owner,
          "document",
          id,
          p.sourceEtag,
          withoutAcknowledgement,
        ),
        400,
        "invalid-request",
      );
      // The preview is bound to its actor: a co-owner who may move the same
      // document cannot spend it.
      assertError(
        await commit(coowner, "document", id, p.sourceEtag, moveBody(p)),
        409,
        "conflict",
      );
      assert.deepEqual(await snapshot(), afterPreview);

      const moved = await commit(
        owner,
        "document",
        id,
        p.sourceEtag,
        moveBody(p),
      );
      assert.equal(moved.status, 200, moved.body);
      validateManagedModel("Document", moved.json);
      assert.equal(moved.json.id, id);
      assert.equal(moved.json.folderId, narrow.id);
      assert.notEqual(moved.headers.etag, p.sourceEtag);
      assert.equal(moved.headers["cache-control"], "no-store");
      const current = await etagOf(`/api/v1/documents/${id}`, author);
      assert.equal(current.etag, moved.headers.etag);
      assert.equal(current.json.folderId, narrow.id);
      // The reader is no longer in the audience.
      assertError(
        await get(`/api/v1/documents/${id}`, reader),
        404,
        "not-found",
      );

      const after = await snapshot();
      assert.deepEqual(after.moveAudit.slice(before.moveAudit.length), [
        {
          actor_id: owner.actor.id,
          resource_id: id,
          resource_version: String(
            Number(before.documents.find((d) => d.id === id).version) + 1,
          ),
        },
      ]);
      assert.ok(BigInt(after.epoch) > BigInt(before.epoch));
      assert.ok(
        !after.previews.some((row) => row.id === p.id),
        "the preview is consumed",
      );

      // A replayed commit is the stale preview: 409 and nothing changes.
      const replayBefore = await snapshot();
      assertError(
        await commit(owner, "document", id, moved.headers.etag, moveBody(p)),
        409,
        "conflict",
      );
      assert.deepEqual(await snapshot(), replayBefore);
    },
  );

  await t.test(
    "stale previews: content saved, policy changed, expired, other session",
    async () => {
      // Content saved after the preview: the old source ETag is 412, the
      // fresh one still fails the preview proof (409).
      const saved = await createDocument("Edited after preview");
      const first = (await preview(owner, "document", saved, narrow.id)).json;
      const head = await etagOf(`/api/v1/documents/${saved}`, author);
      const revision = await send(
        `/api/v1/documents/${saved}/revisions`,
        author,
        {
          expectedRevisionId: head.json.headRevisionId,
          yaml: `${yaml}# edited\n`,
          schemaVersion: "1",
          summary: "Edited",
        },
        { "If-Match": head.etag },
      );
      assert.equal(revision.status, 201, revision.body);
      let before = await snapshot();
      assertError(
        await commit(
          owner,
          "document",
          saved,
          first.sourceEtag,
          moveBody(first),
        ),
        412,
        "precondition-failed",
      );
      assertError(
        await commit(
          owner,
          "document",
          saved,
          revision.headers.etag,
          moveBody(first),
        ),
        409,
        "conflict",
      );
      assert.deepEqual(await snapshot(), before);

      // Any committed policy change invalidates outstanding previews.
      const epochBound = await createDocument("Policy changed");
      const second = (await preview(owner, "document", epochBound, narrow.id))
        .json;
      const unrelatedFolder = await etagOf(`/api/v1/folders/${unrelated.id}`);
      const grantChange = await call(
        port,
        `/api/v1/folders/${unrelated.id}/grants`,
        {
          method: "PUT",
          headers: {
            ...headers(owner, {
              "Content-Type": "application/json",
              "If-Match": unrelatedFolder.etag,
            }),
          },
          body: JSON.stringify({
            accessMode: "restricted",
            owners: [
              {
                type: "user",
                objectId: owner.actor.objectId,
                tenantId,
              },
            ],
            grants: [
              {
                principal: {
                  type: "user",
                  objectId: owner.actor.objectId,
                  tenantId,
                },
                role: "folder-owner",
              },
              {
                principal: {
                  type: "user",
                  objectId: stranger.actor.objectId,
                  tenantId,
                },
                role: "reader",
              },
            ],
          }),
        },
      );
      assert.equal(grantChange.status, 200, grantChange.body);
      before = await snapshot();
      assertError(
        await commit(
          owner,
          "document",
          epochBound,
          second.sourceEtag,
          moveBody(second),
        ),
        409,
        "conflict",
      );
      assert.deepEqual(await snapshot(), before);

      // An expired preview is stale.
      const third = (await preview(owner, "document", epochBound, narrow.id))
        .json;
      await db.query(
        "UPDATE move_previews SET created_at=created_at-interval '10 minutes',expires_at=created_at-interval '10 minutes'+interval '1 second' WHERE id=$1",
        [third.id],
      );
      before = await snapshot();
      assertError(
        await commit(
          owner,
          "document",
          epochBound,
          third.sourceEtag,
          moveBody(third),
        ),
        409,
        "conflict",
      );
      assert.deepEqual(await snapshot(), before);

      // Bound to the session: the same person signed in elsewhere cannot use it.
      const fourth = (await preview(owner, "document", epochBound, narrow.id))
        .json;
      const token = opaque();
      const csrf = opaque();
      const session = await store.transaction((tx) =>
        tx.sessions.create({
          subjectId: owner.actor.id,
          tokenHash: sha(token),
          csrfHash: sha(csrf),
          absoluteExpiresAt: new Date(now + 3600000),
          idleExpiresAt: new Date(now + 3600000),
        }),
      );
      actors.set(token, {
        ...owner.actor,
        sessionId: session.id,
        sessionVersion: String(session.version),
      });
      const elsewhere = { actor: owner.actor, token, csrf };
      before = await snapshot();
      assertError(
        await commit(
          elsewhere,
          "document",
          epochBound,
          fourth.sourceEtag,
          moveBody(fourth),
        ),
        409,
        "conflict",
      );
      assert.deepEqual(await snapshot(), before);
      // The original session can still use it.
      const done = await commit(
        owner,
        "document",
        epochBound,
        fourth.sourceEtag,
        moveBody(fourth),
      );
      assert.equal(done.status, 200, done.body);
    },
  );

  await t.test(
    "widening: the preview reports it and only an acknowledged commit moves",
    async () => {
      // Wide adds the outsider as a reader. The drafts are the author's, but a
      // new reader cannot see unpublished revisions, so nothing blocks it.
      for (const [kind, resourceId] of [
        ["document", await createDocument("Would widen")],
        [
          "folder",
          (await folder("Inherited widening", [], { parentId: team.id })).id,
        ],
      ]) {
        const before = await snapshot();
        const response = await preview(owner, kind, resourceId, wide.id);
        assert.equal(response.status, 200, response.body);
        validateManagedModel("MovePreview", response.json);
        const p = response.json;
        assert.equal(p.broadensAccess, true);
        assert.equal(p.blockedRestrictedHistory, false);
        const withPreview = await snapshot();
        assert.deepEqual(
          { ...withPreview, previews: before.previews },
          before,
          "a widening preview changes nothing but its own row",
        );
        // Without the acknowledgement: 409, nothing changes, the preview
        // stays usable.
        assertError(
          await commit(owner, kind, resourceId, p.sourceEtag, moveBody(p)),
          409,
          "conflict",
        );
        assert.deepEqual(await snapshot(), withPreview);
        // Someone else cannot spend it, acknowledged or not.
        assertError(
          await commit(
            coowner,
            kind,
            resourceId,
            p.sourceEtag,
            moveBody(p, { acknowledgeExposure: true }),
          ),
          409,
          "conflict",
        );
        assert.deepEqual(await snapshot(), withPreview);
        const moved = await commit(
          owner,
          kind,
          resourceId,
          p.sourceEtag,
          moveBody(p, { acknowledgeExposure: true }),
        );
        assert.equal(moved.status, 200, moved.body);
        assert.equal(
          kind === "document" ? moved.json.folderId : moved.json.parentId,
          wide.id,
        );
        const after = await snapshot();
        assert.deepEqual(
          after.moveAudit
            .slice(before.moveAudit.length)
            .map((row) => [row.actor_id, row.resource_id]),
          [[owner.actor.id, resourceId]],
          "exactly one audit row, on success only",
        );
        assert.ok(!after.previews.some((row) => row.id === p.id));
      }
      // The outsider now reads the folder but never the author's draft.
      const widened = (
        await db.query(
          "SELECT id FROM documents WHERE folder_id=$1 ORDER BY created_at DESC LIMIT 1",
          [wide.id],
        )
      ).rows[0].id;
      assertError(
        await get(`/api/v1/documents/${widened}`, outsider),
        404,
        "not-found",
      );
    },
  );

  await t.test(
    "a preview that did not widen cannot commit a move that now widens",
    async () => {
      const id = await createDocument("Bound exposure");
      const quiet = await folder(
        "Quiet",
        [
          [owner, "folder-owner"],
          [author, "contributor"],
        ],
        { owners: [owner] },
      );
      const p = (await preview(owner, "document", id, quiet.id)).json;
      assert.equal(p.broadensAccess, false);
      const current = await etagOf(`/api/v1/folders/${quiet.id}`);
      const widened = await call(port, `/api/v1/folders/${quiet.id}/grants`, {
        method: "PUT",
        headers: headers(owner, {
          "Content-Type": "application/json",
          "If-Match": current.etag,
        }),
        body: JSON.stringify({
          accessMode: "restricted",
          owners: [{ type: "user", objectId: owner.actor.objectId, tenantId }],
          grants: [owner, author, stranger].map((who, i) => ({
            principal: { type: "user", objectId: who.actor.objectId, tenantId },
            role: ["folder-owner", "contributor", "reader"][i],
          })),
        }),
      });
      assert.equal(widened.status, 200, widened.body);
      const destinationEtag = (await etagOf(`/api/v1/folders/${quiet.id}`))
        .etag;
      const before = await snapshot();
      assertError(
        await commit(
          owner,
          "document",
          id,
          p.sourceEtag,
          moveBody(p, {
            acknowledgeExposure: true,
            expectedDestinationEtag: destinationEtag,
          }),
        ),
        409,
        "conflict",
      );
      assert.deepEqual(await snapshot(), before);
      // A fresh preview shows the widening.
      assert.equal(
        (await preview(owner, "document", id, quiet.id)).json.broadensAccess,
        true,
      );
    },
  );

  await t.test(
    "Personal area: the owner widens with acknowledgement; co-owners never move it out",
    async () => {
      const personal = await store.transaction(
        async (tx) =>
          (
            await tx.folders.createPersonalRoot({
              ownerId: owner.actor.id,
              grants: [
                {
                  id: randomUUID(),
                  role: "folder-owner",
                  principal: {
                    tenantId,
                    type: "user",
                    objectId: owner.actor.objectId,
                  },
                },
              ],
              tenantId,
              audit: fixtureAudit(),
            })
          ).value,
        { policyMutation: true },
      );
      // An unshared subfolder, and one shared with the co-owner.
      const mine = await folder("Mine", [], { parentId: personal.id });
      const joint = await folder("Joint", [[coowner, "folder-owner"]], {
        parentId: personal.id,
        owners: [owner, coowner],
      });
      const own = await createDocument("My plan", mine.id, owner);
      const ownFolder = await folder("My subfolder", [], {
        parentId: mine.id,
      });
      await createDocument("Nested plan", ownFolder.id, owner);
      const theirs = await createDocument(
        "Co-owner's draft",
        joint.id,
        coowner,
      );
      const sharedByOwner = await createDocument(
        "Owner's joint plan",
        joint.id,
        owner,
      );

      // The co-owner owns Team too, yet may not take content out of the area.
      let before = await snapshot();
      for (const [kind, resourceId] of [
        ["folder", joint.id],
        ["document", theirs],
        ["document", sharedByOwner],
      ])
        assertError(
          await preview(coowner, kind, resourceId, team.id),
          404,
          "not-found",
        );
      assert.deepEqual(await snapshot(), before);

      // Another person's unpublished draft is never exposed: the owner's
      // preview says the move is blocked and no acknowledgement unlocks it.
      const blocked = await preview(owner, "document", theirs, team.id);
      assert.equal(blocked.status, 200, blocked.body);
      assert.equal(blocked.json.blockedRestrictedHistory, true);
      assert.equal(blocked.json.broadensAccess, true);
      before = await snapshot();
      assertError(
        await commit(
          owner,
          "document",
          theirs,
          blocked.json.sourceEtag,
          moveBody(blocked.json, { acknowledgeExposure: true }),
        ),
        409,
        "conflict",
      );
      assert.deepEqual(await snapshot(), before);

      // The owner's own diagram and folder go to Team after acknowledgement.
      for (const [kind, resourceId] of [
        ["document", own],
        ["folder", ownFolder.id],
      ]) {
        const p = (await preview(owner, kind, resourceId, team.id)).json;
        validateManagedModel("MovePreview", p);
        assert.equal(p.broadensAccess, true);
        assert.equal(p.blockedRestrictedHistory, false);
        before = await snapshot();
        assertError(
          await commit(owner, kind, resourceId, p.sourceEtag, moveBody(p)),
          409,
          "conflict",
        );
        assert.deepEqual(await snapshot(), before);
        const moved = await commit(
          owner,
          kind,
          resourceId,
          p.sourceEtag,
          moveBody(p, { acknowledgeExposure: true }),
        );
        assert.equal(moved.status, 200, moved.body);
        const after = await snapshot();
        assert.deepEqual(
          after.moveAudit
            .slice(before.moveAudit.length)
            .map((row) => row.resource_id),
          [resourceId],
        );
      }
      // Team's contributor now sees the owner's draft; the reader does not.
      assert.equal(
        (await etagOf(`/api/v1/documents/${own}`, author)).json.folderId,
        team.id,
      );
      assertError(
        await get(`/api/v1/documents/${own}`, reader),
        404,
        "not-found",
      );
    },
  );

  await t.test(
    "live previews are capped per actor; expired ones are cleared first",
    async () => {
      const capped = await serve(t, {
        ...composed.dependencies,
        moves: moveAdapter({
          moveServices: createMoveServices({
            store,
            tenantId,
            maxLivePreviews: 2,
          }),
        }),
        identity: {
          ...composed.dependencies.identity,
          authenticateUnsafe(input) {
            return unsafeThenAuthenticate(this, input);
          },
          authenticate: async ({ sessionToken }) => actors.get(sessionToken),
        },
      });
      const id = await createDocument("Capped");
      // Earlier subtests left live previews for the owner; start clean.
      await db.query("DELETE FROM move_previews WHERE actor_id=$1", [
        owner.actor.id,
      ]);
      const cappedPreview = (who) => {
        const text = JSON.stringify({ destinationFolderId: narrow.id });
        return call(capped, `/api/v1/documents/${id}/move-preview`, {
          method: "POST",
          headers: {
            ...headers(who, { "Content-Type": "application/json" }),
            "Content-Length": Buffer.byteLength(text),
          },
          body: text,
        });
      };
      const first = await cappedPreview(owner);
      assert.equal(first.status, 200, first.body);
      assert.equal((await cappedPreview(owner)).status, 200);
      const before = await snapshot();
      assertError(await cappedPreview(owner), 429, "capacity-exceeded");
      assert.deepEqual(await snapshot(), before);
      // Another actor has their own allowance.
      assert.equal((await cappedPreview(coowner)).status, 200);
      const expire = (id) =>
        db.query(
          "UPDATE move_previews SET created_at=created_at-interval '10 minutes',expires_at=created_at-interval '10 minutes'+interval '1 second' WHERE id=$1",
          [id],
        );
      const exists = async (id) =>
        (await db.query("SELECT 1 FROM move_previews WHERE id=$1", [id]))
          .rowCount === 1;
      // Once one of the owner's previews expires, a new one is admitted even
      // while another transaction holds that expired row (as the global
      // sweep may): the cleanup skips it instead of waiting, so the two can
      // never deadlock, and a skipped expired row does not count as live.
      await expire(first.json.id);
      const holder = new pg.Client({ connectionString: url.href });
      await holder.connect();
      let admitted;
      try {
        await holder.query("BEGIN");
        await holder.query(
          "SELECT 1 FROM move_previews WHERE id=$1 FOR UPDATE",
          [first.json.id],
        );
        let timer;
        admitted = await Promise.race([
          cappedPreview(owner),
          new Promise((_, reject) => {
            timer = setTimeout(
              () => reject(new Error("admission waited on a held row")),
              10000,
            );
          }),
        ]).finally(() => clearTimeout(timer));
        assert.equal(admitted.status, 200, admitted.body);
        assert.ok(await exists(first.json.id), "the held row was skipped");
      } finally {
        await holder.query("ROLLBACK");
        await holder.end();
      }
      // Released expired rows are cleared by the actor's next preview.
      await expire(admitted.json.id);
      assert.equal((await cappedPreview(owner)).status, 200);
      assert.equal(await exists(first.json.id), false);
      assert.equal(await exists(admitted.json.id), false);
    },
  );

  await t.test(
    "restricted prior history is not exposed to promoted contributors",
    async () => {
      // Same people, but the reader would become a contributor and could then
      // read every unpublished draft revision of the moved documents.
      const drafts = await createDocument("Unpublished drafts");
      const subtree = await folder("Inherited drafts", [], {
        parentId: team.id,
      });
      await createDocument("Nested draft", subtree.id);
      // Controls: both resources may move into a narrower folder, and an empty
      // subtree (no history) may move into Promote, whose audience is no
      // wider than Team's. A refusal below is about draft history alone.
      for (const [kind, resourceId] of [
        ["document", drafts],
        ["folder", subtree.id],
      ]) {
        const control = await preview(owner, kind, resourceId, narrow.id);
        assert.equal(control.status, 200, control.body);
      }
      const empty = await folder("Inherited empty", [], { parentId: team.id });
      const emptyControl = await preview(owner, "folder", empty.id, promote.id);
      assert.equal(emptyControl.status, 200, emptyControl.body);
      // The reader gains the contributor role: that widens access.
      assert.equal(emptyControl.json.broadensAccess, true);
      assert.equal(emptyControl.json.blockedRestrictedHistory, false);
      const before = await snapshot();
      for (const [kind, resourceId] of [
        ["document", drafts],
        ["folder", subtree.id],
      ]) {
        // The author's drafts would become readable by the promoted reader:
        // the preview says so and no acknowledgement unlocks the commit.
        const response = await preview(owner, kind, resourceId, promote.id);
        assert.equal(response.status, 200, response.body);
        assert.equal(response.json.blockedRestrictedHistory, true);
        assertError(
          await commit(
            owner,
            kind,
            resourceId,
            response.json.sourceEtag,
            moveBody(response.json, { acknowledgeExposure: true }),
          ),
          409,
          "conflict",
        );
      }
      const { previews, ...domain } = await snapshot();
      const { previews: earlier, ...domainBefore } = before;
      assert.deepEqual(domain, domainBefore);
      assert.ok(previews.length >= earlier.length);
      // The reader still sees only the published view, i.e. no draft.
      assertError(
        await get(`/api/v1/documents/${drafts}`, reader),
        404,
        "not-found",
      );
    },
  );

  await t.test(
    "folder: inherited subtree preview then commit keeps its documents",
    async () => {
      const subtree = await folder("Moving subtree", [], { parentId: team.id });
      const nested = await folder("Moving nested", [], {
        parentId: subtree.id,
      });
      const inside = await createDocument("Inside subtree", nested.id);
      const source = await etagOf(`/api/v1/folders/${subtree.id}`);
      const before = await snapshot();
      const previewed = await preview(owner, "folder", subtree.id, narrow.id);
      assert.equal(previewed.status, 200, previewed.body);
      const p = previewed.json;
      validateManagedModel("MovePreview", p);
      assert.equal(p.sourceEtag, source.etag);
      assert.equal(p.broadensAccess, false);
      assert.equal(p.blockedRestrictedHistory, false);
      assertError(
        await commit(owner, "folder", subtree.id, undefined, moveBody(p)),
        428,
        "precondition-required",
      );
      // The kind is part of the binding: the folder preview cannot move a
      // document, even one the caller may move.
      const other = await createDocument("Not the previewed resource");
      const otherEtag = (await etagOf(`/api/v1/documents/${other}`)).etag;
      assertError(
        await commit(owner, "document", other, otherEtag, moveBody(p)),
        409,
        "conflict",
      );
      const moved = await commit(
        owner,
        "folder",
        subtree.id,
        p.sourceEtag,
        moveBody(p),
      );
      assert.equal(moved.status, 200, moved.body);
      validateManagedModel("Folder", moved.json);
      assert.equal(moved.json.id, subtree.id);
      assert.equal(moved.json.parentId, narrow.id);
      assert.equal(
        (await etagOf(`/api/v1/folders/${subtree.id}`)).etag,
        moved.headers.etag,
      );
      const document = await etagOf(`/api/v1/documents/${inside}`, author);
      assert.equal(document.json.folderId, nested.id);
      assertError(
        await get(`/api/v1/documents/${inside}`, reader),
        404,
        "not-found",
      );
      const after = await snapshot();
      assert.deepEqual(
        after.moveAudit
          .slice(before.moveAudit.length)
          .map((row) => row.resource_id),
        [subtree.id],
      );
      // A restricted folder and a root are not movable.
      for (const resourceId of [narrow.id, team.id])
        assertError(
          await preview(owner, "folder", resourceId, unrelated.id),
          404,
          "not-found",
        );
    },
  );

  await t.test(
    "unauthorized source or destination, readers and contributors: one 404",
    async () => {
      const id = await createDocument("Guarded");
      const subtree = await folder("Guarded subtree", [], {
        parentId: team.id,
      });
      const unknown = randomUUID();
      const before = await snapshot();
      const refusals = [
        // Unknown source, unknown destination.
        await preview(owner, "document", unknown, narrow.id),
        await preview(owner, "folder", unknown, narrow.id),
        await preview(owner, "document", id, unknown),
        // A destination the owner cannot see, or can only read.
        await preview(owner, "document", id, foreign.id),
        await preview(owner, "document", id, readable.id),
        await preview(owner, "folder", subtree.id, foreign.id),
        // A source the caller cannot see.
        await preview(stranger, "document", id, narrow.id),
        await preview(outsider, "folder", subtree.id, foreign.id),
        // Readers and contributors cannot move.
        await preview(reader, "document", id, narrow.id),
        await preview(author, "document", id, narrow.id),
        await preview(reader, "folder", subtree.id, narrow.id),
        await preview(author, "folder", subtree.id, narrow.id),
        // A folder into its own subtree.
        await preview(owner, "folder", subtree.id, subtree.id),
      ];
      for (const response of refusals) assertError(response, 404, "not-found");
      assert.equal(
        new Set(refusals.map((r) => r.json.error)).size,
        1,
        "refusals are indistinguishable",
      );
      assert.deepEqual(await snapshot(), before);

      // A valid preview cannot be spent by someone without move rights, and
      // they learn nothing more than a missing document would tell them.
      const p = (await preview(owner, "document", id, narrow.id)).json;
      const withPreview = await snapshot();
      for (const who of [stranger, reader, author])
        assertError(
          await commit(who, "document", id, p.sourceEtag, moveBody(p)),
          404,
          "not-found",
        );
      assertError(
        await commit(stranger, "document", unknown, p.sourceEtag, moveBody(p)),
        404,
        "not-found",
      );
      assert.deepEqual(await snapshot(), withPreview);

      // CSRF and Origin still come first.
      assertError(
        await preview(owner, "document", id, narrow.id, {
          Origin: "https://evil.example",
        }),
        403,
        "csrf-invalid",
      );
      assertError(
        await commit(owner, "document", id, p.sourceEtag, moveBody(p), {
          "X-CSRF-Token": stranger.csrf,
        }),
        403,
        "csrf-invalid",
      );
      assert.deepEqual(await snapshot(), withPreview);
    },
  );

  await t.test(
    "a private copy of a published diagram can be previewed and moved",
    async () => {
      const content = createContentServices({
        store,
        tenantId,
        clock: Date.now,
        ...compatibility,
      });
      const sourceId = await createDocument(
        "Published for copy",
        team.id,
        owner,
      );
      const head = (
        await db.query("SELECT head_revision_id FROM documents WHERE id=$1", [
          sourceId,
        ])
      ).rows[0].head_revision_id;
      const auditRow = () => ({
        actorId: owner.actor.id,
        action: "move-routes.fixture",
        requestId: randomUUID(),
      });
      const proposal = await store.transaction((tx) =>
        tx.proposals.insert({
          tenantId,
          targetDocumentId: sourceId,
          submittedDocumentId: sourceId,
          submittedRevisionId: head,
          expectedPublicationId: null,
          authorId: owner.actor.id,
          submittedTitle: "Published for copy",
          submittedKind: "diagram",
          submissionSummary: "Published summary",
          audit: auditRow(),
        }),
      );
      const pub = await store.transaction(async (tx) => {
        await tx.query(
          "UPDATE proposals SET status='approved',decision_comment='',decision_actor_id=$2,decision_at=$3,version=version+1 WHERE id=$1",
          [proposal.id, owner.actor.id, new Date()],
        );
        await tx.audit.append({
          ...auditRow(),
          resourceId: proposal.id,
          resourceVersion: "2",
        });
        const created = await tx.publications.insert({
          tenantId,
          documentId: sourceId,
          number: 1,
          revisionDocumentId: sourceId,
          revisionId: head,
          proposalId: proposal.id,
          authorId: owner.actor.id,
          approverId: owner.actor.id,
          rendererVersion: "fixture",
          audit: auditRow(),
        });
        await tx.query(
          "UPDATE documents SET publication_id=$2,version=version+1 WHERE id=$1",
          [sourceId, created.id],
        );
        await tx.audit.append({
          ...auditRow(),
          resourceId: sourceId,
          resourceVersion: (await tx.documents.get(sourceId)).version,
        });
        return created;
      });
      const copy = (
        await content.copy({
          actor: author.actor,
          input: { sourcePublicationId: pub.id },
          requestId: randomUUID(),
        })
      ).value;
      const previewed = await preview(
        author,
        "document",
        copy.documentId,
        team.id,
      );
      assert.equal(previewed.status, 200, previewed.body);
      const p = previewed.json;
      const committed = await commit(
        author,
        "document",
        copy.documentId,
        p.sourceEtag,
        moveBody(p),
      );
      assert.equal(committed.status, 200, committed.body);
    },
  );

  // DG-673: a folder moves while a file in it is in the Trash, and the file travels along.
  const trashDocument = async (id, who = author) => {
    const { etag } = await etagOf(`/api/v1/documents/${id}`, who);
    const deleted = await call(port, `/api/v1/documents/${id}`, {
      method: "DELETE",
      headers: headers(who, { "If-Match": etag }),
    });
    assert.equal(deleted.status, 204, deleted.body);
  };
  const restoreDocument = async (id, who = author) => {
    const { etag, json } = await etagOf(`/api/v1/deleted-documents/${id}`, who);
    const restored = await send(
      `/api/v1/documents/${id}/restore-deleted`,
      who,
      {},
      { "If-Match": etag },
    );
    assert.equal(restored.status, 200, restored.body);
    return { trashed: json, restored: restored.json };
  };
  /** A diagram of the owner's in `folderId`, published there. */
  const publishDocument = async (title, folderId) => {
    const id = await createDocument(title, folderId, owner);
    const { json } = await etagOf(`/api/v1/documents/${id}`);
    const submitted = await send("/api/v1/proposals", owner, {
      targetDocumentId: id,
      submittedDocumentId: id,
      submittedRevisionId: json.headRevisionId,
      expectedPublicationId: null,
      summary: "First version",
    });
    assert.equal(submitted.status, 201, submitted.body);
    const path = `/api/v1/proposals/${submitted.json.id}`;
    const approved = await send(
      `${path}/approve`,
      owner,
      {
        expectedPublicationId: null,
        submittedRevisionId: submitted.json.submittedRevisionId,
        comment: "",
      },
      {
        "If-Match": (await etagOf(path)).etag,
        "Idempotency-Key": randomUUID(),
      },
    );
    assert.equal(approved.status, 201, approved.body);
    const { publication_id: publicationId } = (
      await db.query("SELECT publication_id FROM documents WHERE id=$1", [id])
    ).rows[0];
    assert.notEqual(publicationId, null);
    return { id, publicationId };
  };
  /** What a preview says, without what names this one preview or its two folders. */
  const said = (p) =>
    Object.fromEntries(
      Object.entries(p).map(([key, value]) => [
        key,
        /^id$|Id$|Etag$|^expiresAt$/.test(key) ? typeof value : value,
      ]),
    );
  /** The mover's own drafts open: a silent commit is refused, an acknowledged one moves. */
  const moveOwnDrafts = async (who, kind, id, destinationId) => {
    const previewed = await preview(who, kind, id, destinationId);
    assert.equal(previewed.status, 200, previewed.body);
    const p = previewed.json;
    validateManagedModel("MovePreview", p);
    assert.equal(p.opensDrafts, true);
    assert.equal(p.broadensAccess, true);
    assert.equal(p.blockedRestrictedHistory, false);
    const before = await snapshot();
    assertError(
      await commit(who, kind, id, p.sourceEtag, moveBody(p)),
      409,
      "conflict",
    );
    assert.deepEqual(await snapshot(), before);
    const moved = await commit(
      who,
      kind,
      id,
      p.sourceEtag,
      moveBody(p, { acknowledgeExposure: true }),
    );
    assert.equal(moved.status, 200, moved.body);
  };
  const moveFolder = async (id, destination, overrides) => {
    const previewed = await preview(owner, "folder", id, destination.id);
    assert.equal(previewed.status, 200, previewed.body);
    const p = previewed.json;
    const moved = await commit(
      owner,
      "folder",
      id,
      p.sourceEtag,
      moveBody(p, overrides),
    );
    assert.equal(moved.status, 200, moved.body);
    assert.equal(moved.json.parentId, destination.id);
    return p;
  };

  await t.test(
    "DG-673: a folder moves with a file in the Trash, which is restored in the new place",
    async () => {
      const box = await folder("Trash box", [], { parentId: team.id });
      const inner = await folder("Trash inner", [], { parentId: box.id });
      const files = [
        await createDocument("Gone from the box", box.id),
        await createDocument("Gone from below", inner.id),
      ];
      for (const id of files) await trashDocument(id);
      await moveFolder(box.id, narrow);
      for (const [index, folderId] of [box.id, inner.id].entries()) {
        const id = files[index];
        assertError(
          await get(`/api/v1/documents/${id}`, author),
          404,
          "not-found",
        );
        const { trashed, restored } = await restoreDocument(id);
        assert.equal(trashed.folderId, folderId);
        assert.equal(restored.folderId, folderId);
        await etagOf(`/api/v1/documents/${id}`, author);
        await etagOf(`/api/v1/documents/${id}`, owner);
        assertError(
          await get(`/api/v1/documents/${id}`, reader),
          404,
          "not-found",
        );
      }
    },
  );

  await t.test(
    "DG-673: someone else's private file in the Trash neither stops a folder move nor shows in it",
    async () => {
      const box = await folder("Private box", [], { parentId: team.id });
      const twin = await folder("Twin box", [], { parentId: team.id });
      const source = await publishDocument("Source of the copy", team.id);
      const copied = await send("/api/v1/copies", author, {
        sourcePublicationId: source.publicationId,
      });
      assert.equal(copied.status, 201, copied.body);
      const secret = copied.json.documentId;
      const p = (await preview(author, "document", secret, box.id)).json;
      const placed = await commit(
        author,
        "document",
        secret,
        p.sourceEtag,
        moveBody(p),
      );
      assert.equal(placed.status, 200, placed.body);
      await trashDocument(secret);
      const hidden = async () => {
        for (const path of ["documents", "deleted-documents"])
          assertError(
            await get(`/api/v1/${path}/${secret}`, owner),
            404,
            "not-found",
          );
        const listed = await etagOf(
          `/api/v1/deleted-documents?folderId=${box.id}`,
        );
        assert.deepEqual(listed.json.items, []);
      };
      await hidden();
      // The same answer as for a folder that holds nothing.
      assert.deepEqual(
        said(await moveFolder(box.id, narrow)),
        said(await moveFolder(twin.id, narrow)),
      );
      await hidden();
      const { restored } = await restoreDocument(secret);
      assert.equal(restored.folderId, box.id);
      await etagOf(`/api/v1/documents/${secret}`, author);
      assertError(
        await get(`/api/v1/documents/${secret}`, owner),
        404,
        "not-found",
      );
    },
  );

  await t.test(
    "DG-673: who gains access by the move reads a file in the Trash only once it is restored",
    async () => {
      const box = await folder("Opened box", [], { parentId: team.id });
      const { id } = await publishDocument("Published and gone", box.id);
      await trashDocument(id, owner);
      const p = await moveFolder(box.id, wide, { acknowledgeExposure: true });
      assert.equal(p.broadensAccess, true);
      assert.equal(p.blockedRestrictedHistory, false);
      // The outsider sees the folder now, and nothing of the file.
      await etagOf(`/api/v1/folders/${box.id}`, outsider);
      const library = () => get("/api/v1/library?limit=100", outsider);
      for (const path of [
        `documents/${id}`,
        `documents/${id}/published`,
        `deleted-documents/${id}`,
      ])
        assertError(await get(`/api/v1/${path}`, outsider), 404, "not-found");
      const trash = await etagOf("/api/v1/deleted-documents", outsider);
      assert.deepEqual(trash.json.items, []);
      const before = await library();
      assert.equal(before.status, 200, before.body);
      assert.equal(before.body.includes(id), false);
      assert.equal(before.body.includes("Published and gone"), false);
      const { restored } = await restoreDocument(id, owner);
      assert.equal(restored.folderId, box.id);
      await etagOf(`/api/v1/documents/${id}/published`, outsider);
      const after = await library();
      assert.equal(after.body.includes(id), true, after.body);
    },
  );

  await t.test(
    "DG-673: another person's draft in the Trash is not opened to new draft readers",
    async () => {
      const box = await folder("Draft box", [], { parentId: team.id });
      await trashDocument(await createDocument("Draft and gone", box.id));
      const previewed = await preview(owner, "folder", box.id, promote.id);
      assert.equal(previewed.status, 200, previewed.body);
      const p = previewed.json;
      assert.equal(p.blockedRestrictedHistory, true);
      assertError(
        await commit(
          owner,
          "folder",
          box.id,
          p.sourceEtag,
          moveBody(p, { acknowledgeExposure: true }),
        ),
        409,
        "conflict",
      );
    },
  );

  await t.test(
    "DG-673: a file trashed or restored after the preview makes the preview stale",
    async () => {
      const box = await folder("Changing box", [], { parentId: team.id });
      const id = await createDocument("Comes and goes", box.id);
      for (const change of [trashDocument, restoreDocument]) {
        const p = (await preview(owner, "folder", box.id, narrow.id)).json;
        await change(id);
        const before = await snapshot();
        assertError(
          await commit(owner, "folder", box.id, p.sourceEtag, moveBody(p)),
          409,
          "conflict",
        );
        assert.deepEqual(await snapshot(), before);
      }
      await moveFolder(box.id, narrow);
    },
  );

  await t.test(
    "a draft in a subfolder in the Trash is not opened to new draft readers, and travels along otherwise",
    async () => {
      const box = await folder("Outer box", [], { parentId: team.id });
      const inner = await folder("Gone box", [], { parentId: box.id });
      const deeper = await folder("Deeper box", [], { parentId: inner.id });
      const draft = await createDocument("Deep draft", deeper.id);
      const deleted = await call(port, `/api/v1/folders/${inner.id}`, {
        method: "DELETE",
        headers: headers(owner, {
          "If-Match": (await etagOf(`/api/v1/folders/${inner.id}`)).etag,
        }),
      });
      assert.equal(deleted.status, 204, deleted.body);

      const previewed = await preview(owner, "folder", box.id, promote.id);
      assert.equal(previewed.status, 200, previewed.body);
      const p = previewed.json;
      assert.equal(p.blockedRestrictedHistory, true);
      // The answer names nothing of what lies in the Trash.
      for (const hidden of [inner.id, deeper.id, draft, author.actor.id])
        assert.equal(previewed.body.includes(hidden), false);
      const before = await snapshot();
      assertError(
        await commit(
          owner,
          "folder",
          box.id,
          p.sourceEtag,
          moveBody(p, { acknowledgeExposure: true }),
        ),
        409,
        "conflict",
      );
      assert.deepEqual(await snapshot(), before);

      // Nobody new reads drafts in Narrow: it moves, and the subfolder comes back there.
      await moveFolder(box.id, narrow);
      const { etag } = await etagOf(`/api/v1/deleted-folders/${inner.id}`);
      const restored = await send(
        `/api/v1/folders/${inner.id}/restore-deleted`,
        owner,
        {},
        { "If-Match": etag },
      );
      assert.equal(restored.status, 200, restored.body);
      assert.equal(restored.json.parentId, box.id);
      await etagOf(`/api/v1/documents/${draft}`, author);
      assertError(
        await get(`/api/v1/documents/${draft}`, reader),
        404,
        "not-found",
      );
    },
  );

  await t.test(
    "Personal area: its readers count as readers of drafts for what moves into it",
    async () => {
      const personal = await store.transaction(
        async (tx) =>
          (
            await tx.folders.createPersonalRoot({
              ownerId: coowner.actor.id,
              grants: [
                {
                  id: randomUUID(),
                  role: "folder-owner",
                  principal: {
                    tenantId,
                    type: "user",
                    objectId: coowner.actor.objectId,
                  },
                },
              ],
              tenantId,
              audit: fixtureAudit(),
            })
          ).value,
        { policyMutation: true },
      );
      const shared = await folder("Shown to a reader", [[reader, "reader"]], {
        parentId: personal.id,
        owners: [coowner],
      });
      const living = await createDocument("Living draft");
      const box = await folder("Box with a gone draft", [], {
        parentId: team.id,
        owners: [coowner],
      });
      await trashDocument(await createDocument("Gone draft", box.id));
      for (const [kind, id] of [
        ["document", living],
        ["folder", box.id],
      ]) {
        const previewed = await preview(coowner, kind, id, shared.id);
        assert.equal(previewed.status, 200, previewed.body);
        const p = previewed.json;
        assert.equal(p.blockedRestrictedHistory, true);
        assert.equal(Object.hasOwn(p, "opensDrafts"), false);
        const before = await snapshot();
        assertError(
          await commit(
            coowner,
            kind,
            id,
            p.sourceEtag,
            moveBody(p, { acknowledgeExposure: true }),
          ),
          409,
          "conflict",
        );
        assert.deepEqual(await snapshot(), before);
      }
      assertError(
        await get(`/api/v1/documents/${living}`, reader),
        404,
        "not-found",
      );

      // The mover's own draft asks although nobody gains a role; then the reader reads it there.
      const own = await createDocument("Own draft", team.id, coowner);
      await moveOwnDrafts(coowner, "document", own, shared.id);
      await etagOf(`/api/v1/documents/${own}`, reader);
    },
  );

  await t.test(
    "the mover's own drafts open to new draft readers only when acknowledged, in the Trash too",
    async () => {
      const living = await createDocument("Own living", team.id, owner);
      const box = await folder("Own box", [], { parentId: team.id });
      await createDocument("Own nested", box.id, owner);
      const gone = await folder("Own gone box", [], { parentId: team.id });
      await trashDocument(
        await createDocument("Own gone", gone.id, owner),
        owner,
      );
      const moves = [
        ["document", living],
        ["folder", box.id],
        ["folder", gone.id],
      ];
      // Narrow has the same contributors: nobody new reads drafts there.
      for (const [kind, id] of moves) {
        const p = (await preview(owner, kind, id, narrow.id)).json;
        validateManagedModel("MovePreview", p);
        assert.equal(p.broadensAccess, false);
        assert.equal(Object.hasOwn(p, "opensDrafts"), false);
      }
      for (const [kind, id] of moves)
        await moveOwnDrafts(owner, kind, id, promote.id);
      await etagOf(`/api/v1/documents/${living}`, reader);

      // Nothing unpublished: wider access alone. A later draft is what opens.
      const { id: published } = await publishDocument("Own published", team.id);
      const p = (await preview(owner, "document", published, promote.id)).json;
      assert.equal(p.broadensAccess, true);
      assert.equal(Object.hasOwn(p, "opensDrafts"), false);
      const head = await etagOf(`/api/v1/documents/${published}`);
      const saved = await send(
        `/api/v1/documents/${published}/revisions`,
        owner,
        {
          expectedRevisionId: head.json.headRevisionId,
          yaml: `${yaml}# draft\n`,
          schemaVersion: "1",
          summary: "Draft",
        },
        { "If-Match": head.etag },
      );
      assert.equal(saved.status, 201, saved.body);
      await moveOwnDrafts(owner, "document", published, promote.id);
    },
  );

  // A folder of the Owner's in Public, for the cases after the first that needs it.
  let openShelf;
  await t.test(
    "out of Public: sharing and folder grants that slept there count before drafts open",
    async () => {
      // Public as `ensurePublicArea` provisions it, with a folder of the Owner's in it.
      const steward = await employee("Steward");
      const root = await store.transaction(
        async (tx) =>
          (
            await tx.folders.createPublicRoot({
              ownerId: steward.actor.id,
              grants: [
                {
                  id: randomUUID(),
                  role: "folder-owner",
                  principal: {
                    tenantId,
                    type: "user",
                    objectId: steward.actor.objectId,
                  },
                },
                {
                  id: randomUUID(),
                  role: "reader",
                  principal: {
                    tenantId,
                    type: "everyone-signed-in",
                    objectId: tenantId,
                  },
                },
              ],
              tenantId,
              audit: fixtureAudit(),
            })
          ).value,
        { policyMutation: true },
      );
      const open = await folder("Open shelf", [], { parentId: root.id });
      openShelf = open;
      const share = async (id) => {
        const { etag } = await etagOf(`/api/v1/documents/${id}/access`);
        const text = JSON.stringify({
          grants: [
            {
              principal: {
                type: "user",
                tenantId,
                objectId: outsider.actor.objectId,
              },
              role: "reader",
            },
          ],
        });
        const saved = await call(port, `/api/v1/documents/${id}/access`, {
          method: "PUT",
          headers: headers(owner, {
            "Content-Type": "application/json",
            "Content-Length": Buffer.byteLength(text),
            "If-Match": etag,
          }),
          body: text,
        });
        assert.equal(saved.status, 200, saved.body);
      };
      const place = async (kind, id) => {
        const p = (await preview(owner, kind, id, open.id)).json;
        const moved = await commit(
          owner,
          kind,
          id,
          p.sourceEtag,
          moveBody(p, { acknowledgeExposure: true }),
        );
        assert.equal(moved.status, 200, moved.body);
      };
      // Only the Owner has a role in Unrelated, so nobody comes to read drafts there but by a
      // grant that takes effect again.
      const plan = async (who) => {
        const alone = await createDocument("Shared alone", team.id, who);
        await share(alone);
        const shelf = await folder("Shared shelf", [], { parentId: team.id });
        await share(await createDocument("Shared inside", shelf.id, who));
        const granted = await folder(
          "Granted shelf",
          [[outsider, "contributor"]],
          { parentId: team.id },
        );
        const inside = await createDocument("Granted inside", granted.id, who);
        const moves = [
          ["document", alone],
          ["folder", shelf.id],
          ["folder", granted.id],
        ];
        for (const [kind, id] of moves) await place(kind, id);
        // In Public neither grant lets the outsider read a draft.
        for (const id of [alone, inside])
          assertError(
            await get(`/api/v1/documents/${id}`, outsider),
            404,
            "not-found",
          );
        return { moves, alone, inside };
      };

      for (const [kind, id] of (await plan(author)).moves) {
        const previewed = await preview(owner, kind, id, unrelated.id);
        assert.equal(previewed.status, 200, previewed.body);
        const p = previewed.json;
        assert.equal(p.blockedRestrictedHistory, true);
        assert.equal(Object.hasOwn(p, "opensDrafts"), false);
        const before = await snapshot();
        assertError(
          await commit(
            owner,
            kind,
            id,
            p.sourceEtag,
            moveBody(p, { acknowledgeExposure: true }),
          ),
          409,
          "conflict",
        );
        assert.deepEqual(await snapshot(), before);
      }

      const own = await plan(owner);
      for (const [kind, id] of own.moves)
        await moveOwnDrafts(owner, kind, id, unrelated.id);
      for (const id of [own.alone, own.inside])
        await etagOf(`/api/v1/documents/${id}`, outsider);

      // Without such a grant nobody new reads the author's draft: it moves.
      const plain = await createDocument("Not shared");
      await place("document", plain);
      const p = (await preview(owner, "document", plain, unrelated.id)).json;
      assert.equal(p.blockedRestrictedHistory, false);
    },
  );

  await t.test(
    "a subfolder in the Trash past the depth limit does not keep its folder where it is",
    async () => {
      // Team is one deep; the box lies 63 deep below this, its trashed folders 64 and 65.
      let deep = team;
      for (let depth = 2; depth <= 62; depth++)
        deep = await folder(`Level ${depth}`, [], { parentId: deep.id });
      const box = await folder("Sinking box", [], { parentId: team.id });
      const inner = await folder("Gone level", [], { parentId: box.id });
      await folder("Gone level below", [], { parentId: inner.id });
      const deleted = await call(port, `/api/v1/folders/${inner.id}`, {
        method: "DELETE",
        headers: headers(owner, {
          "If-Match": (await etagOf(`/api/v1/folders/${inner.id}`)).etag,
        }),
      });
      assert.equal(deleted.status, 204, deleted.body);
      await moveFolder(box.id, deep);
      await moveFolder(box.id, narrow);
    },
  );

  await t.test(
    "subfolders in the Trash nested deeper than folders may be do not keep their folder out of Public",
    async () => {
      const chain = async (name, parent, count) => {
        const made = [];
        for (let n = 1; n <= count; n++)
          made.push(
            await folder(`${name} ${n}`, [], {
              parentId: (made.at(-1) ?? parent).id,
            }),
          );
        return made;
      };
      const trash = async ({ id }) => {
        const deleted = await call(port, `/api/v1/folders/${id}`, {
          method: "DELETE",
          headers: headers(owner, {
            "If-Match": (await etagOf(`/api/v1/folders/${id}`)).etag,
          }),
        });
        assert.equal(deleted.status, 204, deleted.body);
      };
      // 40 in the Trash below Carrier, which then goes to the Trash below 30 others: 71 in all.
      const box = await folder("Bottomless box", [], { parentId: team.id });
      const carrier = await folder("Carrier", [], { parentId: team.id });
      const [lower] = await chain("Lower", carrier, 40);
      await trash(lower);
      const upper = await chain("Upper", box, 30);
      await moveFolder(carrier.id, upper.at(-1));
      await trash(upper[0]);
      const { rows } = await db.query(
        "WITH RECURSIVE t AS (SELECT id,1 AS depth FROM folders WHERE parent_id=$1 UNION ALL SELECT f.id,t.depth+1 FROM folders f JOIN t ON f.parent_id=t.id) SELECT max(depth)::int AS depth FROM t",
        [box.id],
      );
      assert.equal(rows[0].depth, 71);
      await moveFolder(box.id, openShelf, { acknowledgeExposure: true });
    },
  );

  await t.test(
    "G-REVOCATION grace: previews and moves are 503 session-read-only",
    async () => {
      const id = await createDocument("During outage");
      const p = (await preview(owner, "document", id, narrow.id)).json;
      const live = actors.get(owner.token);
      actors.set(owner.token, { ...live, writableUntil: Date.now() - 1 });
      try {
        const before = await snapshot();
        // Reads continue.
        assert.equal((await get(`/api/v1/documents/${id}`, owner)).status, 200);
        const refusedPreview = await preview(owner, "document", id, narrow.id);
        assertError(refusedPreview, 503, "session-read-only");
        assert.equal(refusedPreview.headers["set-cookie"], undefined);
        const refusedMove = await commit(
          owner,
          "document",
          id,
          p.sourceEtag,
          moveBody(p),
        );
        assertError(refusedMove, 503, "session-read-only");
        assert.equal(refusedMove.headers["set-cookie"], undefined);
        assert.deepEqual(await snapshot(), before);
      } finally {
        actors.set(owner.token, live);
      }
      // After the outage the same preview is still usable.
      const moved = await commit(
        owner,
        "document",
        id,
        p.sourceEtag,
        moveBody(p),
      );
      assert.equal(moved.status, 200, moved.body);
    },
  );
});
