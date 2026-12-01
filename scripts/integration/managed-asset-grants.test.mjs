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
import { ASSET_GRANTS_REFUSED } from "../../server/managed/routes/domain.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";

/**
 * DG-301: share a single diagram on PostgreSQL through the real composition
 * and route table. Alice shares one diagram from a private folder of her
 * Personal area with Bob (Contributor) and Carol (Reader), then makes Dana
 * a Co-owner who shares it on. None of them sees anything else in the
 * folder; the grants survive a move; Public refuses asset grants; a part
 * they cannot read is offered and, declined, drawn as not available.
 */
const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const cursorKeys = `it:${Buffer.alloc(32, 9).toString("base64url")}`;
const opaque = () => randomBytes(32).toString("base64url");
const sha = (value) => createHash("sha256").update(value).digest("hex");
const ORIGIN = configInput.origin;

async function serve(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-asset-db-"));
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
function call(port, path, headers = {}, { method = "GET", body } = {}) {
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

test("single-asset sharing on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_asset_${randomUUID().replaceAll("-", "")}`;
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
  const engineDir = await mkdtemp(join(tmpdir(), "atlas-asset-engine-"));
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
  const alice = await employee("Alice"),
    bob = await employee("Bob"),
    carol = await employee("Carol"),
    dana = await employee("Dana"),
    frank = await employee("Frank"),
    erin = await employee("Erin", [adminGroup]);

  // DG-506: one directory group (on a folder above, in the inherited rows);
  // the directory answers nothing for any other.
  const teamGroup = randomUUID();
  const directory = {
    operationTimeoutMs: 1000,
    async inspect(objectId) {
      return evidence.get(objectId);
    },
    async inspectGroup(objectId) {
      if (objectId !== teamGroup) return undefined;
      return {
        tenantId,
        objectId,
        displayName: "Team group",
        complete: true,
        verifiedAt: Date.now() - 1,
        expiresAt: Date.now() + 600000,
      };
    },
  };
  const administratorEvidence = createGroupAdministratorEvidence({
    tenantId,
    groupObjectId: adminGroup,
  });
  const settings = { store, tenantId, clock: Date.now };
  const folders = createFolderServices({
    ...settings,
    directory,
    administratorEvidence,
  });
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
      administratorEvidence,
      createContentServices: (config) =>
        createContentServices({ ...config, ...compatibility }),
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
  const send = (method, path, who, body, extra = {}) => {
    const text = body === undefined ? undefined : JSON.stringify(body);
    return call(
      port,
      path,
      {
        Cookie: `__Host-atlas_session=${who.token}`,
        ...(method === "GET"
          ? {}
          : { Origin: ORIGIN, "X-CSRF-Token": who.csrf }),
        ...(text === undefined
          ? {}
          : {
              "Content-Type": "application/json",
              "Content-Length": Buffer.byteLength(text),
            }),
        ...extra,
      },
      { method, body: text },
    );
  };
  const get = (path, who) => send("GET", path, who);
  /** A refused write: 404 where the caller may not read, else 403. */
  const refused = (res) =>
    assert.ok([403, 404].includes(res.status), `${res.status} ${res.body}`);

  const selection = (who) => ({
    type: "user",
    tenantId,
    objectId: who.actor.objectId,
  });
  const grant = (who, role) => ({
    principal: { type: "user", tenantId, objectId: who.actor.objectId },
    role,
  });
  const ensure = async (who) =>
    (
      await folders.ensurePersonalRoot({
        actor: who.actor,
        requestId: randomUUID(),
      })
    ).value;
  const child = async (who, parentId, folderName) =>
    (
      await folders.create({
        actor: who.actor,
        input: {
          parentId,
          name: folderName,
          accessMode: "inherited",
          owners: [selection(who)],
          grants: [grant(who, "folder-owner")],
        },
        requestId: randomUUID(),
      })
    ).value;
  const yaml = (label) => `diagram: "1"\nnodes:\n  - id: ${label}\nedges: []\n`;
  const create = async (who, folderId, title, kind = "diagram") => {
    const res = await send("POST", "/api/v1/documents", who, {
      folderId,
      title,
      kind,
      yaml: yaml(kind === "component" ? "part" : "root"),
      schemaVersion: "1",
      dependencySelections: [],
    });
    assert.equal(res.status, 201, res.body);
    return res.json;
  };
  const head = async (documentId, who) => {
    const read = await get(`/api/v1/documents/${documentId}`, who);
    assert.equal(read.status, 200, read.body);
    return {
      etag: read.headers.etag,
      headRevisionId: read.json.headRevisionId,
    };
  };
  const save = async (documentId, who, body) => {
    const current = await head(documentId, who);
    return send(
      "POST",
      `/api/v1/documents/${documentId}/revisions`,
      who,
      {
        expectedRevisionId: current.headRevisionId,
        schemaVersion: "1",
        summary: "Saved",
        ...body,
      },
      { "If-Match": current.etag },
    );
  };
  const accessPath = (documentId) => `/api/v1/documents/${documentId}/access`;
  const readAccess = (documentId, who) => get(accessPath(documentId), who);
  /** PUT the document's whole grant set under its current access ETag. */
  const share = async (documentId, who, grants) => {
    const current = await readAccess(documentId, who);
    assert.equal(current.status, 200, current.body);
    return send(
      "PUT",
      accessPath(documentId),
      who,
      { grants },
      { "If-Match": current.headers.etag },
    );
  };
  const sharedDocuments = async (who) => {
    const res = await get("/api/v1/shared/documents", who);
    assert.equal(res.status, 200, res.body);
    validateManagedModel("SharedDocumentPage", res.json);
    return Object.fromEntries(
      res.json.items.map((d) => [d.id, d.sharedPlacement]),
    );
  };
  const snapshotOf = async (documentId, who) => {
    const { headRevisionId } = await head(documentId, who);
    const res = await get(
      `/api/v1/documents/${documentId}/revisions/${headRevisionId}/snapshot`,
      who,
    );
    assert.equal(res.status, 200, res.body);
    return res.json;
  };
  const auditOf = async (documentId) =>
    (
      await db.query(
        "SELECT action, details FROM audit WHERE resource_id=$1 AND action LIKE 'document.share%' ORDER BY created_at",
        [documentId],
      )
    ).rows;

  /** A revision's pins, as stored. */
  const pinRows = async (revisionId) =>
    (
      await db.query(
        "SELECT reference, kind, document_id, dependency_revision_id, content_hash, hash_meaning FROM revision_dependencies WHERE revision_id=$1 ORDER BY reference",
        [revisionId],
      )
    ).rows;
  const lastEvent = async () =>
    (await db.query("SELECT coalesce(max(sequence), 0) AS s FROM event_outbox"))
      .rows[0].s;
  /** A revision's diagnostics, the events since `after` and the plan's audit. */
  const revisionTrail = async (revisionId, after) =>
    JSON.stringify([
      (
        await db.query("SELECT diagnostics FROM revisions WHERE id=$1", [
          revisionId,
        ])
      ).rows,
      (
        await db.query(
          "SELECT type, resource_id FROM event_outbox WHERE sequence > $1",
          [after],
        )
      ).rows,
      (
        await db.query(
          "SELECT action, details FROM audit WHERE resource_id=$1",
          [plan.id],
        )
      ).rows,
    ]);
  /** Nothing of the hidden part: its id, title, node label or hash. */
  const hidesPart = (text, pins) => {
    for (const secret of [
      part.id,
      "Hidden part",
      '"part"',
      ...pins.map((pin) => pin.content_hash),
    ])
      assert.equal(text.includes(secret), false, `${secret} in ${text}`);
  };

  // Alice's Personal area: Private (hers alone) holds Plan, Secret and a
  // component Plan pins; Archive is a second private folder.
  const aliceRoot = await ensure(alice);
  for (const who of [bob, carol, dana, frank, erin]) await ensure(who);
  const privateFolder = await child(alice, aliceRoot.id, "Private");
  const archive = await child(alice, aliceRoot.id, "Archive");
  const plan = await create(alice, privateFolder.id, "Plan");
  const secret = await create(alice, privateFolder.id, "Secret");
  const part = await create(
    alice,
    privateFolder.id,
    "Hidden part",
    "component",
  );
  const pinned = await save(plan.id, alice, {
    yaml: 'diagram: "1"\nnodes: [{id: a, ref: ws/components/hidden}]\nedges: []\n',
    dependencySelections: [
      {
        kind: "diagram",
        reference: "ws/components/hidden",
        source: {
          type: "revision",
          documentId: part.id,
          revisionId: part.headRevisionId,
        },
      },
    ],
  });
  assert.equal(pinned.status, 201, pinned.body);

  await t.test(
    "before sharing nobody else reads the diagram, its access or its folder",
    async () => {
      for (const who of [bob, carol, dana, frank]) {
        assert.equal(
          (await get(`/api/v1/documents/${plan.id}`, who)).status,
          404,
        );
        assert.equal((await readAccess(plan.id, who)).status, 404);
        assert.deepEqual(await sharedDocuments(who), {});
      }
      const empty = await readAccess(plan.id, alice);
      assert.equal(empty.status, 200, empty.body);
      validateManagedModel("GrantPage", empty.json);
      // DG-506: the page also names who reaches the diagram through its
      // folder (Alice, through Private) and its General access.
      assert.deepEqual(empty.json, {
        items: [],
        nextCursor: null,
        inherited: [
          {
            principal: {
              type: "user",
              tenantId,
              objectId: alice.actor.objectId,
              displayName: "Alice",
              subjectId: alice.actor.id,
            },
            role: "folder-owner",
            through: { folderId: privateFolder.id, name: "Private" },
          },
        ],
        generalAccess: "parent",
      });
      assert.ok(empty.headers.etag);
      // Unknown documents and malformed ids.
      assert.equal((await readAccess(randomUUID(), alice)).status, 404);
      assert.equal((await readAccess("not-a-uuid", alice)).status, 400);
    },
  );

  await t.test(
    "the share dialog offers the part a colleague cannot read",
    async () => {
      const res = await send(
        "POST",
        `${accessPath(plan.id)}/unreadable-parts`,
        alice,
        { principals: [selection(bob)] },
      );
      assert.equal(res.status, 200, res.body);
      validateManagedModel("UnreadableParts", res.json);
      assert.deepEqual(res.json.parts, [
        {
          id: part.id,
          kind: "component",
          title: "Hidden part",
          folderId: privateFolder.id,
          canShare: true,
        },
      ]);
      // Someone who may not change the diagram's sharing learns nothing.
      assert.equal(
        (
          await send("POST", `${accessPath(plan.id)}/unreadable-parts`, bob, {
            principals: [selection(carol)],
          })
        ).status,
        404,
      );
    },
  );

  let shared;
  await t.test(
    "Alice shares the diagram alone; the part is declined",
    async () => {
      const before = await db.query(
        "SELECT version FROM documents WHERE id=$1",
        [plan.id],
      );
      // Stale and missing If-Match. A stale tag is well formed (43 base64url
      // characters); a malformed one is invalid input (400), not stale.
      assert.equal(
        (
          await send(
            "PUT",
            accessPath(plan.id),
            alice,
            { grants: [] },
            { "If-Match": `"${"A".repeat(43)}"` },
          )
        ).status,
        412,
      );
      assert.equal(
        (await send("PUT", accessPath(plan.id), alice, { grants: [] })).status,
        428,
      );
      // Everyone signed in only as Reader; another tenant never.
      for (const grants of [
        [
          {
            principal: {
              type: "everyone-signed-in",
              tenantId,
              objectId: tenantId,
            },
            role: "contributor",
          },
        ],
        [
          {
            principal: { ...selection(bob), tenantId: randomUUID() },
            role: "reader",
          },
        ],
      ])
        assert.equal((await share(plan.id, alice, grants)).status, 400);
      const unshared = (await readAccess(plan.id, alice)).headers.etag;
      const res = await share(plan.id, alice, [
        grant(bob, "contributor"),
        grant(carol, "reader"),
      ]);
      assert.equal(res.status, 200, res.body);
      validateManagedModel("GrantPage", res.json);
      assert.deepEqual(
        res.json.items.map((g) => [g.principal.objectId, g.role]).sort(),
        [
          [bob.actor.objectId, "contributor"],
          [carol.actor.objectId, "reader"],
        ].sort(),
      );
      shared = res.headers.etag;
      // The answer carries the access ETag a fresh read gives.
      assert.notEqual(shared, unshared);
      assert.equal((await readAccess(plan.id, alice)).headers.etag, shared);
      // Sharing never moves the document's own version.
      assert.deepEqual(
        (await db.query("SELECT version FROM documents WHERE id=$1", [plan.id]))
          .rows,
        before.rows,
      );
      const audit = await auditOf(plan.id);
      assert.equal(audit.length, 1);
      assert.equal(audit[0].action, "document.share");
      assert.deepEqual(audit[0].details, {
        readers: 1,
        contributors: 1,
        coOwners: 0,
      });
      // The ETag the share was made under is now stale.
      assert.equal(
        (
          await send(
            "PUT",
            accessPath(plan.id),
            alice,
            { grants: [] },
            { "If-Match": unshared },
          )
        ).status,
        412,
      );
    },
  );

  await t.test(
    "the colleagues open it, Bob edits it, and nothing else in the folder shows",
    async () => {
      for (const who of [bob, carol]) {
        const read = await get(`/api/v1/documents/${plan.id}`, who);
        assert.equal(read.status, 200, read.body);
        // The part Bob cannot read is drawn as not available (history,
        // and so the snapshot, is a Contributor's).
        if (who === bob) {
          const snapshot = await snapshotOf(plan.id, who);
          validateManagedModel("RenderSnapshot", snapshot);
          assert.deepEqual(snapshot.components, [
            { reference: "ws/components/hidden", unavailable: true },
          ]);
          assert.equal(JSON.stringify(snapshot).includes(part.id), false);
          assert.equal(JSON.stringify(snapshot).includes("Hidden part"), false);
        }
        // Nothing else in Private: the folder, its other diagram, the part.
        assert.equal(
          (await get(`/api/v1/folders/${privateFolder.id}`, who)).status,
          404,
        );
        for (const id of [secret.id, part.id])
          assert.equal((await get(`/api/v1/documents/${id}`, who)).status, 404);
        const search = await get("/api/v1/search?query=Secret", who);
        assert.equal(search.status, 200, search.body);
        assert.equal(search.body.includes(secret.id), false);
        // Its sharing is not theirs to read.
        assert.equal((await readAccess(plan.id, who)).status, 404);
        // It appears under Shared with me, loose at the top.
        assert.deepEqual(await sharedDocuments(who), {
          [plan.id]: { area: "top", sharedWithEveryone: false },
        });
      }
      // Bob, a Contributor, saves a version; Carol, a Reader, cannot.
      const edited = await save(plan.id, bob, {
        yaml: 'diagram: "1"\nnodes: [{id: a, ref: ws/components/hidden}, {id: b}]\nedges: []\n',
        dependencySelections: [
          {
            kind: "diagram",
            reference: "ws/components/hidden",
            source: {
              type: "revision",
              documentId: part.id,
              revisionId: part.headRevisionId,
            },
          },
        ],
      });
      // Bob cannot read the part, so he cannot pin it anew.
      assert.ok([403, 404, 409, 422].includes(edited.status), edited.body);
      // Owner decision 2026-11-01: he still saves a version that keeps it.
      // The pin carries over byte for byte, and nothing he gets back, no
      // event and no audit row names the part, its title, label or hash.
      // He saves as the editor does: no pin list, so the server keeps the
      // parent's pins.
      const pins = await pinRows(pinned.json.id);
      const events = await lastEvent();
      const kept = await save(plan.id, bob, {
        yaml: 'diagram: "1"\nnodes: [{id: a, ref: ws/components/hidden}, {id: b}]\nedges: []\n',
      });
      assert.equal(kept.status, 201, kept.body);
      assert.deepEqual(await pinRows(kept.json.id), pins);
      hidesPart(kept.body, pins);
      hidesPart(await revisionTrail(kept.json.id, events), pins);
      // Keeping the pin gives him nothing of the part: its versions and
      // their comparison stay closed to him.
      for (const path of [
        `/api/v1/documents/${part.id}/history`,
        `/api/v1/documents/${part.id}/compare?baseRevisionId=${part.headRevisionId}&targetRevisionId=${part.headRevisionId}`,
      ])
        assert.equal((await get(path, bob)).status, 404, path);
      const plain = await save(plan.id, bob, {
        yaml: 'diagram: "1"\nnodes: [{id: b}]\nedges: []\n',
        dependencySelections: [],
      });
      assert.equal(plain.status, 201, plain.body);
      refused(
        await save(plan.id, carol, {
          yaml: yaml("carol"),
          dependencySelections: [],
        }),
      );
      // Renaming and restoring are a Co-owner's: Bob is refused.
      const current = await head(plan.id, bob);
      refused(
        await send(
          "PATCH",
          `/api/v1/documents/${plan.id}`,
          bob,
          { title: "Bob's plan" },
          { "If-Match": current.etag },
        ),
      );
      refused(
        await send(
          "POST",
          `/api/v1/documents/${plan.id}/restore`,
          bob,
          {
            revisionId: pinned.json.id,
            expectedRevisionId: current.headRevisionId,
            summary: "Restore",
          },
          { "If-Match": current.etag },
        ),
      );
      // Neither trashes nor moves it.
      refused(
        await send("DELETE", `/api/v1/documents/${plan.id}`, bob, undefined, {
          "If-Match": current.etag,
        }),
      );
      assert.equal(
        (await db.query("SELECT title FROM documents WHERE id=$1", [plan.id]))
          .rows[0].title,
        "Plan",
      );
    },
  );

  await t.test(
    "a Co-owner renames, restores and shares on, never the folder",
    async () => {
      const res = await share(plan.id, alice, [
        grant(bob, "contributor"),
        grant(carol, "reader"),
        grant(dana, "folder-owner"),
      ]);
      assert.equal(res.status, 200, res.body);
      const current = await head(plan.id, dana);
      const renamed = await send(
        "PATCH",
        `/api/v1/documents/${plan.id}`,
        dana,
        { title: "Plan (reviewed)" },
        { "If-Match": current.etag },
      );
      assert.equal(renamed.status, 200, renamed.body);
      const after = await head(plan.id, dana);
      const restored = await send(
        "POST",
        `/api/v1/documents/${plan.id}/restore`,
        dana,
        {
          revisionId: pinned.json.id,
          expectedRevisionId: after.headRevisionId,
          summary: "Restore the pinned version",
        },
        { "If-Match": after.etag },
      );
      assert.equal(restored.status, 201, restored.body);
      // Dana cannot read the part: the restored version pins it exactly as
      // the version it restores, and names nothing of it.
      assert.deepEqual(
        await pinRows(restored.json.id),
        await pinRows(pinned.json.id),
      );
      hidesPart(renamed.body, await pinRows(pinned.json.id));
      hidesPart(restored.body, await pinRows(pinned.json.id));
      // Dana reads and changes the diagram's own sharing.
      const access = await readAccess(plan.id, dana);
      assert.equal(access.status, 200, access.body);
      const on = await share(plan.id, dana, [
        ...access.json.items.map((g) => ({
          principal: {
            type: g.principal.type,
            tenantId,
            objectId: g.principal.objectId,
          },
          role: g.role,
        })),
        grant(frank, "reader"),
      ]);
      assert.equal(on.status, 200, on.body);
      assert.equal(
        (await get(`/api/v1/documents/${plan.id}`, frank)).status,
        200,
      );
      // Principal search for this document, in its folder, is Dana's too.
      const search = await get(
        `/api/v1/folders/${privateFolder.id}/principals?query=Fr&documentId=${plan.id}`,
        dana,
      );
      assert.notEqual(search.status, 404, search.body);
      assert.equal(
        (
          await get(
            `/api/v1/folders/${privateFolder.id}/principals?query=Fr`,
            dana,
          )
        ).status,
        404,
      );
      // The folder stays closed: no folder sharing, no other document.
      assert.equal(
        (await get(`/api/v1/folders/${privateFolder.id}/grants`, dana)).status,
        404,
      );
      assert.equal(
        (await get(`/api/v1/documents/${secret.id}`, dana)).status,
        404,
      );
      // The sharing email names the diagram; mail is not configured here.
      const mail = await send("POST", `${accessPath(plan.id)}/email`, dana, {
        recipients: [selection(frank)],
      });
      assert.equal(mail.status, 200, mail.body);
      validateManagedModel("ShareEmailResult", mail.json);
      assert.deepEqual(mail.json.items, [
        { objectId: frank.actor.objectId, status: "not-sent" },
      ]);
      // Only people holding a direct grant on the document.
      assert.equal(
        (
          await send("POST", `${accessPath(plan.id)}/email`, dana, {
            recipients: [selection(erin)],
          })
        ).status,
        409,
      );
    },
  );

  await t.test("Alice shares the part too: Bob now draws it", async () => {
    const res = await share(part.id, alice, [grant(bob, "reader")]);
    assert.equal(res.status, 200, res.body);
    const snapshot = await snapshotOf(plan.id, bob);
    validateManagedModel("RenderSnapshot", snapshot);
    assert.equal(snapshot.components.length, 1);
    assert.equal(snapshot.components[0].reference, "ws/components/hidden");
    assert.equal(snapshot.components[0].unavailable, undefined);
    // Dana, a Co-owner of the diagram only, still lacks it.
    assert.deepEqual((await snapshotOf(plan.id, dana)).components, [
      { reference: "ws/components/hidden", unavailable: true },
    ]);
    // Sharing the part never opened its folder or its sibling.
    assert.equal(
      (await get(`/api/v1/documents/${secret.id}`, bob)).status,
      404,
    );
  });

  await t.test("the shared document moves within Shared with me", async () => {
    const box = await send("POST", "/api/v1/shared/folders", carol, {
      name: "Reviews",
      parentId: null,
    });
    assert.equal(box.status, 201, box.body);
    const moved = await send(
      "POST",
      `/api/v1/shared/items/${plan.id}/move`,
      carol,
      { kind: "document", area: "folder", folderId: box.json.id },
    );
    assert.equal(moved.status, 200, moved.body);
    assert.deepEqual((await sharedDocuments(carol))[plan.id], {
      area: "folder",
      folderId: box.json.id,
      sharedWithEveryone: false,
    });
    // Bob cannot place Carol's item, nor a document never shared with him.
    assert.equal(
      (
        await send("POST", `/api/v1/shared/items/${secret.id}/move`, bob, {
          kind: "document",
          area: "top",
        })
      ).status,
      404,
    );
  });

  await t.test("grants travel with the diagram when it moves", async () => {
    const source = await head(plan.id, alice);
    const preview = await send(
      "POST",
      `/api/v1/documents/${plan.id}/move-preview`,
      alice,
      { destinationFolderId: archive.id },
    );
    assert.equal(preview.status, 200, preview.body);
    const p = preview.json;
    const moved = await send(
      "POST",
      `/api/v1/documents/${plan.id}/move`,
      alice,
      {
        previewId: p.id,
        destinationFolderId: p.destinationFolderId,
        expectedDestinationEtag: p.destinationEtag,
        acknowledgeExposure: p.broadensAccess,
      },
      { "If-Match": source.etag },
    );
    assert.ok([200, 204].includes(moved.status), moved.body);
    assert.equal(
      (await db.query("SELECT folder_id FROM documents WHERE id=$1", [plan.id]))
        .rows[0].folder_id,
      archive.id,
    );
    assert.equal(
      (
        await db.query(
          "SELECT count(*)::int AS n FROM asset_grants WHERE document_id=$1",
          [plan.id],
        )
      ).rows[0].n,
      4,
    );
    for (const who of [bob, carol, dana, frank])
      assert.equal(
        (await get(`/api/v1/documents/${plan.id}`, who)).status,
        200,
      );
    assert.equal((await get(`/api/v1/folders/${archive.id}`, bob)).status, 404);
    // Carol's placement survives the move.
    assert.equal((await sharedDocuments(carol))[plan.id].area, "folder");
  });

  await t.test(
    "Public refuses asset grants with 409 to its owners, 404 to anyone else",
    async () => {
      const area = await folders.ensurePublicArea({
        actor: erin.actor,
        requestId: randomUUID(),
      });
      // DG-298 (83c97925): Assets is the Public section a diagram goes into.
      const assets = area.children["public-assets"];
      const notice = await create(erin, assets.id, "Notice");
      const refused = await readAccess(notice.id, erin);
      assert.equal(refused.status, 409, refused.body);
      assert.equal(refused.json.code, "conflict");
      assert.equal(refused.json.error, ASSET_GRANTS_REFUSED.public);
      assert.equal(
        (
          await send(
            "PUT",
            accessPath(notice.id),
            erin,
            { grants: [grant(bob, "contributor")] },
            { "If-Match": shared },
          )
        ).status,
        409,
      );
      // A signed-in reader of Public learns nothing about why.
      assert.equal((await readAccess(notice.id, bob)).status, 404);
      assert.equal(
        (
          await db.query(
            "SELECT count(*)::int AS n FROM asset_grants WHERE document_id=$1",
            [notice.id],
          )
        ).rows[0].n,
        0,
      );
    },
  );

  await t.test(
    "the Catalog area refuses asset grants with its own reason (DG-299)",
    async () => {
      const catalog = (
        await folders.ensureCatalogArea({
          actor: erin.actor,
          requestId: randomUUID(),
        })
      ).value;
      const entry = await create(erin, catalog.id, "Catalog notice");
      const refused = await readAccess(entry.id, erin);
      assert.equal(refused.status, 409, refused.body);
      assert.equal(refused.json.code, "conflict");
      // The Catalog's reason, not Public's: the service finds the Catalog by
      // its root's slot, which migration 064 renamed to catalog-root.
      assert.equal(refused.json.error, ASSET_GRANTS_REFUSED.catalog);
      assert.equal((await readAccess(entry.id, bob)).status, 404);
    },
  );

  await t.test(
    "the Design area refuses asset grants with its own reason (DG-320)",
    async () => {
      const design = (
        await folders.ensureDesignArea({
          actor: erin.actor,
          requestId: randomUUID(),
        })
      ).value;
      // A diagram in the Design root: the root is the area, and Design is
      // shared with everyone signed in through its folders, never per asset.
      const notice = await create(erin, design.id, "Design notice");
      const refused = await readAccess(notice.id, erin);
      assert.equal(refused.status, 409, refused.body);
      assert.equal(refused.json.code, "conflict");
      assert.equal(refused.json.error, ASSET_GRANTS_REFUSED.design);
    },
  );

  await t.test("revoking a grant takes the document away", async () => {
    const res = await share(plan.id, alice, [grant(dana, "folder-owner")]);
    assert.equal(res.status, 200, res.body);
    for (const who of [bob, carol, frank]) {
      assert.equal(
        (await get(`/api/v1/documents/${plan.id}`, who)).status,
        404,
      );
      assert.equal(Object.hasOwn(await sharedDocuments(who), plan.id), false);
    }
    assert.equal((await get(`/api/v1/documents/${plan.id}`, dana)).status, 200);
    // Grants live only in asset_grants; no folder grant was ever written.
    assert.deepEqual(
      (
        await db.query(
          "SELECT count(*)::int AS n FROM folder_grants WHERE folder_id = ANY($1::uuid[]) AND object_id <> $2",
          [[privateFolder.id, archive.id], alice.actor.objectId],
        )
      ).rows[0].n,
      0,
    );
    // Session only: no cookie is 401, no CSRF token is 403.
    assert.equal((await call(port, accessPath(plan.id))).status, 401);
    assert.equal(
      (
        await send(
          "PUT",
          accessPath(plan.id),
          alice,
          { grants: [] },
          { "X-CSRF-Token": opaque() },
        )
      ).status,
      403,
    );
  });

  await t.test(
    "DG-506: who has access shows inherited people and one General access choice",
    async () => {
      const grantsPath = (id) => `/api/v1/folders/${id}/grants`;
      const readGrants = async (id, who) => {
        const res = await get(grantsPath(id), who);
        assert.equal(res.status, 200, res.body);
        validateManagedModel("GrantPage", res.json);
        return res;
      };
      const putGrants = async (id, who, body) => {
        const current = await readGrants(id, who);
        return send("PUT", grantsPath(id), who, body, {
          "If-Match": current.headers.etag,
        });
      };
      const modeOf = async (id) =>
        (await db.query("SELECT access_mode FROM folders WHERE id=$1", [id]))
          .rows[0].access_mode;
      const rows = (page) =>
        page.json.inherited.map((row) => [
          row.principal.objectId ?? row.principal.type,
          row.role,
          row.through.folderId,
        ]);
      const owners = [selection(alice)];
      const aliceOwns = grant(alice, "folder-owner");

      // Outer is restricted (General access "listed"): it inherits nothing.
      const outer = await child(alice, aliceRoot.id, "Outer access");
      const groupReads = {
        principal: { type: "group", tenantId, objectId: teamGroup },
        role: "reader",
      };
      const listed = await putGrants(outer.id, alice, {
        generalAccess: "listed",
        owners,
        grants: [aliceOwns, grant(bob, "reader"), groupReads],
      });
      assert.equal(listed.status, 200, listed.body);
      assert.equal(await modeOf(outer.id), "restricted");
      const outerPage = await readGrants(outer.id, alice);
      assert.equal(outerPage.json.generalAccess, "listed");
      assert.deepEqual(outerPage.json.inherited, []);

      // Inner inherits Outer's people and its group and stops there:
      // nothing through Alice's Personal root above the restricted Outer.
      const inner = await child(alice, outer.id, "Inner access");
      const innerPage = await readGrants(inner.id, alice);
      assert.equal(innerPage.json.generalAccess, "parent");
      assert.deepEqual(
        rows(innerPage).sort(),
        [
          [alice.actor.objectId, "folder-owner", outer.id],
          [bob.actor.objectId, "reader", outer.id],
          [teamGroup, "reader", outer.id],
        ].sort(),
      );
      for (const row of innerPage.json.inherited)
        assert.equal(row.through.name, "Outer access");
      assert.deepEqual(
        innerPage.json.inherited.find((row) => row.principal.type === "group")
          .principal,
        {
          type: "group",
          tenantId,
          objectId: teamGroup,
          displayName: "Team group",
          subjectId: null,
        },
      );

      // The round trip: everyone, listed, parent; the derived set is stored.
      const everyone = await putGrants(inner.id, alice, {
        generalAccess: "everyone",
        owners,
        grants: [aliceOwns],
      });
      assert.equal(everyone.status, 200, everyone.body);
      assert.equal(await modeOf(inner.id), "inherited");
      const open = await readGrants(inner.id, alice);
      assert.equal(open.json.generalAccess, "everyone");
      assert.ok(
        open.json.items.some(
          (g) =>
            g.principal.type === "everyone-signed-in" && g.role === "reader",
        ),
      );
      assert.equal(open.json.inherited.length, 3);
      assert.equal(
        (
          await putGrants(inner.id, alice, {
            generalAccess: "listed",
            owners,
            grants: open.json.items.map(({ principal, role }) => ({
              principal: {
                type: principal.type,
                tenantId: principal.tenantId,
                objectId: principal.objectId,
              },
              role,
            })),
          })
        ).status,
        200,
      );
      assert.equal(await modeOf(inner.id), "restricted");
      const closed = await readGrants(inner.id, alice);
      assert.equal(closed.json.generalAccess, "listed");
      assert.deepEqual(closed.json.inherited, []);
      assert.equal(
        closed.json.items.some(
          (g) => g.principal.type === "everyone-signed-in",
        ),
        false,
      );
      assert.equal(
        (
          await putGrants(inner.id, alice, {
            generalAccess: "parent",
            owners,
            grants: [aliceOwns],
          })
        ).status,
        200,
      );
      assert.equal(await modeOf(inner.id), "inherited");
      assert.equal(
        (await readGrants(inner.id, alice)).json.generalAccess,
        "parent",
      );

      // Exactly one of accessMode and generalAccess: both or neither is 400
      // and changes nothing.
      const before = await readGrants(inner.id, alice);
      for (const body of [
        {
          accessMode: "inherited",
          generalAccess: "parent",
          owners,
          grants: [aliceOwns],
        },
        { owners, grants: [aliceOwns] },
      ]) {
        const res = await send("PUT", grantsPath(inner.id), alice, body, {
          "If-Match": before.headers.etag,
        });
        assert.equal(res.status, 400, res.body);
        assert.equal(res.json.code, "invalid-request");
      }
      assert.equal(
        (await readGrants(inner.id, alice)).headers.etag,
        before.headers.etag,
      );

      // A folder with no folder above it cannot follow a parent: 422.
      assert.equal(aliceRoot.parentId, null);
      const rootRes = await putGrants(aliceRoot.id, alice, {
        generalAccess: "parent",
        owners,
        grants: [aliceOwns],
      });
      assert.equal(rootRes.status, 422, rootRes.body);
      assert.equal(rootRes.json.code, "validation-failed");
      assert.equal(await modeOf(aliceRoot.id), "restricted");

      // A manager who cannot read the folder above sees its id, not its name.
      const hidden = await child(alice, aliceRoot.id, "Hidden above");
      const below = await child(alice, hidden.id, "Carol manages");
      assert.equal(
        (
          await putGrants(below.id, alice, {
            accessMode: "inherited",
            owners: [selection(alice), selection(carol)],
            grants: [aliceOwns, grant(carol, "folder-owner")],
          })
        ).status,
        200,
      );
      const carolSees = await readGrants(below.id, carol);
      assert.ok(carolSees.json.inherited.length > 0);
      for (const row of carolSees.json.inherited) {
        assert.ok([hidden.id, aliceRoot.id].includes(row.through.folderId));
        assert.equal(row.through.name, null);
      }
      const aliceSees = await readGrants(below.id, alice);
      assert.ok(
        aliceSees.json.inherited.some(
          (row) => row.through.name === "Hidden above",
        ),
      );

      // A document's dialog: its folder's own grants and what that folder
      // inherits; General access "everyone" with an Everyone grant.
      const doc = await create(alice, inner.id, "Inherited doc");
      const access = await readAccess(doc.id, alice);
      assert.equal(access.status, 200, access.body);
      validateManagedModel("GrantPage", access.json);
      assert.equal(access.json.generalAccess, "parent");
      assert.deepEqual(
        rows(access).sort(),
        [
          [alice.actor.objectId, "folder-owner", inner.id],
          [bob.actor.objectId, "reader", outer.id],
          [teamGroup, "reader", outer.id],
        ].sort(),
      );

      // A Co-owner of one item who manages no folder reads the rows of the
      // folders he cannot read with their ids only; the PUT answers the
      // same rows.
      const carolsDoc = await create(alice, below.id, "Carol's item");
      const shared = await share(carolsDoc.id, alice, [
        grant(bob, "folder-owner"),
      ]);
      assert.equal(shared.status, 200, shared.body);
      validateManagedModel("GrantPage", shared.json);
      const belowRows = [
        [alice.actor.objectId, "folder-owner", below.id],
        [carol.actor.objectId, "folder-owner", below.id],
      ].sort();
      assert.deepEqual(rows(shared).sort(), belowRows);
      for (const row of shared.json.inherited)
        assert.equal(row.through.name, "Carol manages");
      assert.equal(shared.json.generalAccess, "parent");
      assert.equal((await get(grantsPath(below.id), bob)).status, 404);
      const bobSees = await readAccess(carolsDoc.id, bob);
      assert.equal(bobSees.status, 200, bobSees.body);
      validateManagedModel("GrantPage", bobSees.json);
      assert.deepEqual(rows(bobSees).sort(), belowRows);
      for (const row of bobSees.json.inherited)
        assert.equal(row.through.name, null);

      // Everyone signed in on a restricted folder keeps it restricted.
      const outerNow = await readGrants(outer.id, alice);
      const opened = await putGrants(outer.id, alice, {
        generalAccess: "everyone",
        owners,
        grants: outerNow.json.items.map(({ principal, role }) => ({
          principal: {
            type: principal.type,
            tenantId: principal.tenantId,
            objectId: principal.objectId,
          },
          role,
        })),
      });
      assert.equal(opened.status, 200, opened.body);
      assert.equal(await modeOf(outer.id), "restricted");
      const outerOpen = await readGrants(outer.id, alice);
      assert.equal(outerOpen.json.generalAccess, "everyone");
      assert.ok(
        outerOpen.json.items.some(
          (g) =>
            g.principal.type === "everyone-signed-in" && g.role === "reader",
        ),
      );

      // The preview refuses what the save refuses: no parent above a root.
      const preview = await send(
        "POST",
        `${grantsPath(aliceRoot.id)}/preview`,
        alice,
        { generalAccess: "parent", owners, grants: [aliceOwns] },
      );
      assert.equal(preview.status, 422, preview.body);
      assert.equal(preview.json.code, "validation-failed");
      validateManagedModel("Error", preview.json);

      // Public, the Catalog and Design: no inherited rows, no General
      // access, and generalAccess is refused.
      const area = await folders.ensurePublicArea({
        actor: erin.actor,
        requestId: randomUUID(),
      });
      const section = area.children["public-assets"];
      const curated = await readGrants(section.id, erin);
      assert.deepEqual(curated.json.inherited, []);
      assert.equal(Object.hasOwn(curated.json, "generalAccess"), false);
      const curatedRes = await send(
        "PUT",
        grantsPath(section.id),
        erin,
        {
          generalAccess: "everyone",
          owners: [selection(erin)],
          grants: [grant(erin, "folder-owner")],
        },
        { "If-Match": curated.headers.etag },
      );
      assert.equal(curatedRes.status, 422, curatedRes.body);
      assert.equal(curatedRes.json.code, "validation-failed");
      assert.equal(
        (await readGrants(section.id, erin)).headers.etag,
        curated.headers.etag,
      );
    },
  );
});
