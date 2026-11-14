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
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import {
  accessOf,
  createSharedArrangement,
  folderAccessAndPlacements,
} from "../../server/managed/shared-arrangement-services.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";

/**
 * DG-300: Shared with me as each person's own tree, end to end on
 * PostgreSQL through the real composition and route table. Carol arranges
 * what Alice and Bob share with her; Bob and the administrator Erin try to
 * read or change Carol's arrangement and learn nothing.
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
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-shared-db-"));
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

test("Shared with me arrangement on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_shared_${randomUUID().replaceAll("-", "")}`;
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
  const engineDir = await mkdtemp(join(tmpdir(), "atlas-shared-engine-"));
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
    erin = await employee("Erin", [adminGroup]);

  const directory = {
    operationTimeoutMs: 1000,
    async inspect(objectId) {
      return evidence.get(objectId);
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
  const folders = createFolderServices({
    ...settings,
    directory,
    administratorEvidence,
  });
  const reads = createManagedReadServices(settings);
  const arrangement = createSharedArrangement({
    ...settings,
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
  const createFolder = (who, folderName, parentId = null) =>
    send("POST", "/api/v1/shared/folders", who, { name: folderName, parentId });
  const move = (who, itemId, body) =>
    send("POST", `/api/v1/shared/items/${itemId}/move`, who, {
      kind: "folder",
      ...body,
    });
  /** Carol's whole Shared listing, every page, as {id: sharedPlacement}. */
  const shared = async (who) => {
    const out = {};
    let cursor = null;
    for (;;) {
      const res = await get(
        `/api/v1/shared?limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
        who,
      );
      assert.equal(res.status, 200, res.body);
      for (const item of res.json.items) {
        validateManagedModel("Folder", item);
        assert.equal(Object.hasOwn(out, item.id), false, "listed once");
        out[item.id] = item.sharedPlacement;
      }
      if (res.json.nextCursor === null) return out;
      cursor = res.json.nextCursor;
    }
  };

  const selection = (who) => ({
    type: "user",
    tenantId,
    objectId: who.actor.objectId,
  });
  const grant = (who, role) => ({
    principal: { type: "user", tenantId, objectId: who.actor.objectId },
    role,
  });
  const everyone = {
    principal: { type: "everyone-signed-in", tenantId, objectId: tenantId },
    role: "reader",
  };
  const folderEtag = async (id) =>
    aggregateEtag({
      tenantId,
      kind: "folder",
      id,
      version: (await db.query("SELECT version FROM folders WHERE id=$1", [id]))
        .rows[0].version,
    });
  const setGrants = async (who, id, grants) =>
    folders.setGrants({
      actor: who.actor,
      folderId: id,
      input: { accessMode: "inherited", owners: [selection(who)], grants },
      ifMatch: await folderEtag(id),
      requestId: randomUUID(),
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
  // Everything an administrator, operator or another person could read:
  // audit, events and the search index. None of it may move.
  const trail = async () =>
    (
      await db.query(
        "SELECT (SELECT count(*)::int FROM audit) AS audit, (SELECT count(*)::int FROM event_outbox) AS events, (SELECT count(*)::int FROM document_search_text) AS search, (SELECT epoch FROM policy_state) AS epoch",
      )
    ).rows[0];

  const aliceRoot = await ensure(alice),
    bobRoot = await ensure(bob),
    carolRoot = await ensure(carol);
  await ensure(erin);
  const plans = await child(alice, aliceRoot.id, "Plans");
  const drafts = await child(alice, plans.id, "Drafts");
  const townhall = await child(alice, aliceRoot.id, "Townhall");
  const specs = await child(bob, bobRoot.id, "Specs");
  await setGrants(alice, plans.id, [
    grant(alice, "folder-owner"),
    grant(carol, "reader"),
  ]);
  await setGrants(alice, townhall.id, [grant(alice, "folder-owner"), everyone]);
  await setGrants(bob, specs.id, [
    grant(bob, "folder-owner"),
    grant(carol, "reader"),
  ]);
  const ownerView = async () =>
    JSON.stringify(
      (await reads.folder({ actor: alice.actor, folderId: plans.id })).value,
    );
  const aliceBefore = await ownerView();
  const before = await trail();

  await t.test(
    "every shared item appears exactly once: new at the top, Everyone in the group, contents folded",
    async () => {
      assert.deepEqual(await shared(carol), {
        [plans.id]: { area: "top", sharedWithEveryone: false },
        [specs.id]: { area: "top", sharedWithEveryone: false },
        [townhall.id]: { area: "everyone", sharedWithEveryone: true },
      });
      // Drafts is reached through Plans: it has no placement of its own and
      // cannot be placed.
      const res = await move(carol, drafts.id, { area: "top" });
      assert.equal(res.status, 404);
      // Carol's own Personal tree and anything unknown are not shared items.
      for (const id of [carolRoot.id, randomUUID(), bobRoot.id])
        assert.equal((await move(carol, id, { area: "top" })).status, 404);
      // Single shared documents arrive with DG-301.
      assert.equal(
        (
          await send("POST", `/api/v1/shared/items/${plans.id}/move`, carol, {
            kind: "document",
            area: "top",
          })
        ).status,
        404,
      );
    },
  );

  let work, old;
  await t.test(
    "a person creates, renames and moves their own folders",
    async () => {
      const created = await createFolder(carol, "Work");
      assert.equal(created.status, 201, created.body);
      work = created.json;
      validateManagedModel("SharedArrangementFolder", work);
      assert.equal(created.headers.etag, work.etag);
      const nested = await createFolder(carol, "Old", work.id);
      assert.equal(nested.status, 201);
      old = nested.json;
      // Names follow the Media name rule.
      for (const bad of [" Work", "", "a\u0007b", "x".repeat(101)])
        assert.equal((await createFolder(carol, bad)).status, 400, bad);
      const renamed = await send(
        "PATCH",
        `/api/v1/shared/folders/${work.id}`,
        carol,
        { name: "Projects" },
        { "If-Match": work.etag },
      );
      assert.equal(renamed.status, 200, renamed.body);
      assert.equal(renamed.json.name, "Projects");
      assert.notEqual(renamed.json.etag, work.etag);
      // Stale and missing If-Match.
      assert.equal(
        (
          await send(
            "PATCH",
            `/api/v1/shared/folders/${work.id}`,
            carol,
            { name: "Again" },
            { "If-Match": work.etag },
          )
        ).status,
        412,
      );
      assert.equal(
        (
          await send("PATCH", `/api/v1/shared/folders/${work.id}`, carol, {
            name: "Again",
          })
        ).status,
        428,
      );
      work = renamed.json;
      // Into itself or one of its sub-folders: 409.
      for (const parentId of [work.id, old.id])
        assert.equal(
          (
            await send(
              "PATCH",
              `/api/v1/shared/folders/${work.id}`,
              carol,
              { parentId },
              { "If-Match": work.etag },
            )
          ).status,
          409,
        );
      // Move Old to the top and back.
      const top = await send(
        "PATCH",
        `/api/v1/shared/folders/${old.id}`,
        carol,
        { parentId: null },
        { "If-Match": old.etag },
      );
      assert.equal(top.status, 200);
      assert.equal(top.json.parentId, null);
      const back = await send(
        "PATCH",
        `/api/v1/shared/folders/${old.id}`,
        carol,
        { parentId: work.id },
        { "If-Match": top.json.etag },
      );
      assert.equal(back.status, 200);
      old = back.json;
      const list = await get("/api/v1/shared/folders", carol);
      assert.equal(list.status, 200);
      validateManagedModel("SharedArrangementFolderList", list.json);
      assert.deepEqual(
        list.json.items.map((f) => [f.name, f.parentId]),
        [
          ["Projects", null],
          ["Old", work.id],
        ],
      );
    },
  );

  await t.test(
    "items move between the top, the group and the person's folders; there is no remove",
    async () => {
      const intoOld = await move(carol, plans.id, {
        area: "folder",
        folderId: old.id,
      });
      assert.equal(intoOld.status, 200, intoOld.body);
      assert.deepEqual(intoOld.json, {
        area: "folder",
        folderId: old.id,
        sharedWithEveryone: false,
      });
      // Idempotent.
      assert.deepEqual(
        (await move(carol, plans.id, { area: "folder", folderId: old.id }))
          .json,
        intoOld.json,
      );
      // A single item moves out of the group, and back.
      assert.deepEqual((await move(carol, townhall.id, { area: "top" })).json, {
        area: "top",
        sharedWithEveryone: true,
      });
      // Only an Everyone item may sit in the group.
      assert.equal(
        (await move(carol, specs.id, { area: "everyone" })).status,
        400,
      );
      assert.deepEqual(await shared(carol), {
        [plans.id]: {
          area: "folder",
          folderId: old.id,
          sharedWithEveryone: false,
        },
        [specs.id]: { area: "top", sharedWithEveryone: false },
        [townhall.id]: { area: "top", sharedWithEveryone: true },
      });
      assert.deepEqual(
        (await move(carol, townhall.id, { area: "everyone" })).json,
        { area: "everyone", sharedWithEveryone: true },
      );
      // folderId only with area folder.
      assert.equal(
        (await move(carol, specs.id, { area: "top", folderId: old.id })).status,
        400,
      );
      // No remove: there is no DELETE for a shared item.
      const remove = await send(
        "DELETE",
        `/api/v1/shared/items/${plans.id}`,
        carol,
      );
      assert.ok(remove.status >= 400, String(remove.status));
      assert.ok(Object.hasOwn(await shared(carol), plans.id));
      // Opening the item opens the original.
      const opened = await get(`/api/v1/folders/${plans.id}`, carol);
      assert.equal(opened.status, 200, opened.body);
      assert.equal(opened.json.id ?? opened.json.value?.id, plans.id);
    },
  );

  await t.test(
    "nobody else, administrators included, can read or change the arrangement",
    async () => {
      const bobs = await createFolder(bob, "Bob's own");
      assert.equal(bobs.status, 201);
      for (const who of [bob, erin, alice]) {
        const list = await get("/api/v1/shared/folders", who);
        assert.equal(list.status, 200);
        assert.equal(
          list.json.items.some((f) => [work.id, old.id].includes(f.id)),
          false,
        );
        // Carol's folder ids, with Carol's own ETags, are unknown to them.
        assert.equal(
          (
            await send(
              "PATCH",
              `/api/v1/shared/folders/${work.id}`,
              who,
              { name: "Mine" },
              { "If-Match": work.etag },
            )
          ).status,
          404,
        );
        assert.equal(
          (
            await send(
              "DELETE",
              `/api/v1/shared/folders/${old.id}`,
              who,
              undefined,
              {
                "If-Match": old.etag,
              },
            )
          ).status,
          404,
        );
        assert.equal((await createFolder(who, "Inside", work.id)).status, 404);
        // Their listing carries only their own placements.
        for (const placement of Object.values(await shared(who)))
          assert.notEqual(placement.folderId, old.id);
      }
      // Bob cannot place Carol's item into his folder either: not his item.
      assert.equal(
        (await move(bob, plans.id, { area: "folder", folderId: bobs.json.id }))
          .status,
        404,
      );
      // Carol cannot use Bob's folder.
      assert.equal(
        (
          await move(carol, plans.id, {
            area: "folder",
            folderId: bobs.json.id,
          })
        ).status,
        404,
      );
      // Search finds no arrangement folder name.
      for (const who of [erin, carol]) {
        const search = await get("/api/v1/search?query=Projects", who);
        assert.equal(search.status, 200, search.body);
        assert.equal(search.body.includes(work.id), false);
      }
      // Session only: no cookie is 401, no CSRF is 403.
      assert.equal((await call(port, "/api/v1/shared/folders")).status, 401);
      assert.equal(
        (
          await send(
            "POST",
            "/api/v1/shared/folders",
            carol,
            {
              name: "x",
              parentId: null,
            },
            { "X-CSRF-Token": opaque() },
          )
        ).status,
        403,
      );
    },
  );

  await t.test(
    "deleting a folder returns every item in it and below to the top",
    async () => {
      await move(carol, specs.id, { area: "folder", folderId: work.id });
      const res = await send(
        "DELETE",
        `/api/v1/shared/folders/${work.id}`,
        carol,
        undefined,
        { "If-Match": work.etag },
      );
      assert.equal(res.status, 204, res.body);
      assert.deepEqual(await shared(carol), {
        [plans.id]: { area: "top", sharedWithEveryone: false },
        [specs.id]: { area: "top", sharedWithEveryone: false },
        [townhall.id]: { area: "everyone", sharedWithEveryone: true },
      });
      const list = await get("/api/v1/shared/folders", carol);
      assert.deepEqual(list.json.items, []);
    },
  );

  await t.test(
    "access that ends removes the item; access that returns shows it loose at the top",
    async () => {
      // Everything so far was arrangement work only: no audit row, no event,
      // no search entry, no policy epoch, and the owner's view is unchanged.
      assert.deepEqual(await trail(), before);
      assert.equal(await ownerView(), aliceBefore);
      const keep = (await createFolder(carol, "Keep")).json;
      await move(carol, plans.id, { area: "folder", folderId: keep.id });
      await setGrants(alice, plans.id, [grant(alice, "folder-owner")]);
      assert.equal(Object.hasOwn(await shared(carol), plans.id), false);
      assert.equal((await move(carol, plans.id, { area: "top" })).status, 404);
      await setGrants(alice, plans.id, [
        grant(alice, "folder-owner"),
        grant(carol, "reader"),
      ]);
      assert.deepEqual((await shared(carol))[plans.id], {
        area: "top",
        sharedWithEveryone: false,
      });
    },
  );

  await t.test(
    "the arrangement leaves no trail and the owner sees no change",
    async () => {
      // The grant changes above are the owner's own audited policy writes;
      // the arrangement adds nothing to audit, events or search.
      assert.equal((await trail()).search, before.search);
      const { rows: own } = await db.query(
        "SELECT id FROM shared_arrangement_folders WHERE subject_id=$1",
        [carol.actor.id],
      );
      const ids = [work.id, old.id, ...own.map((r) => r.id)];
      const { rows: arrangementAudit } = await db.query(
        "SELECT action FROM audit WHERE resource_id = ANY($1::uuid[]) OR action ILIKE '%shared%' OR details::text ILIKE '%Keep%' OR details::text ILIKE '%Projects%'",
        [ids],
      );
      assert.deepEqual(arrangementAudit, []);
      const { rows: arrangementEvents } = await db.query(
        "SELECT sequence FROM event_outbox WHERE resource_id = ANY($1::uuid[])",
        [ids],
      );
      assert.deepEqual(arrangementEvents, []);
      // The owner's own view of the original is exactly as before (the
      // re-grant restored the same grants).
      const now2 = JSON.parse(await ownerView()),
        then = JSON.parse(aliceBefore);
      assert.equal(now2.id, then.id);
      assert.equal(now2.parentId, aliceRoot.id);
      assert.equal(now2.name, "Plans");
      assert.deepEqual(now2.ownerIds, then.ownerIds);
    },
  );

  await t.test("limits: 1,000 folders and 16 levels", async () => {
    // Fill Carol's arrangement to the limit directly, then ask for one more.
    const { rows } = await db.query(
      "SELECT count(*)::int AS n FROM shared_arrangement_folders WHERE subject_id=$1",
      [carol.actor.id],
    );
    await db.query(
      "INSERT INTO shared_arrangement_folders(id, tenant_id, subject_id, parent_id, name) SELECT gen_random_uuid(), $1, $2, NULL, 'f' || g FROM generate_series(1, $3) g",
      [tenantId, carol.actor.id, 1000 - rows[0].n],
    );
    assert.equal((await createFolder(carol, "One more")).status, 409);
    await db.query(
      "DELETE FROM shared_arrangement_folders WHERE subject_id=$1 AND name LIKE 'f%'",
      [carol.actor.id],
    );
    let parent = null;
    for (let level = 1; level <= 16; level++) {
      const res = await createFolder(carol, `L${level}`, parent);
      assert.equal(res.status, 201, `level ${level}`);
      parent = res.json.id;
    }
    assert.equal((await createFolder(carol, "L17", parent)).status, 409);
  });

  await t.test(
    "services: the move is idempotent; read-only grace refuses writes",
    async () => {
      const placed = await arrangement.moveItem({
        actor: carol.actor,
        itemId: specs.id,
        input: { kind: "folder", area: "top" },
      });
      assert.deepEqual(placed, { area: "top", sharedWithEveryone: false });
      const readOnly = { ...carol.actor, writableUntil: Date.now() - 1 };
      await assert.rejects(
        arrangement.createFolder({
          actor: readOnly,
          input: { name: "Late", parentId: null },
        }),
        (e) => e.code === "session-read-only",
      );
    },
  );
  await t.test(
    "DG-337: the merged access and placement read deep-equals the two reads it replaced",
    async () => {
      // Carol in a team group that reads Bob's Team folder; Team placed in
      // one of her own folders, Specs at the top, Plans and Townhall as
      // they stand, Drafts and an unknown id without either.
      const team = randomUUID(),
        member = { ...carol.actor, groupIds: [team] };
      const teamFolder = await child(bob, bobRoot.id, "Team");
      const teamGrant = await store.transaction(
        (tx) =>
          tx.grants.add({
            folderId: teamFolder.id,
            tenantId,
            principalType: "group",
            objectId: team,
            role: "reader",
          }),
        { policyMutation: true },
      );
      const own = await createFolder(carol, "Merged");
      assert.equal(own.status, 201, own.body);
      const place = (itemId, area, folderId, basis) =>
        db.query(
          `INSERT INTO public.shared_placements
             (subject_id, item_kind, item_id, area, folder_id, basis)
           VALUES ($1, 'folder', $2, $3, $4, $5::uuid[])
           ON CONFLICT (subject_id, item_kind, item_id) DO UPDATE
             SET area = EXCLUDED.area, folder_id = EXCLUDED.folder_id,
                 basis = EXCLUDED.basis`,
          [carol.actor.id, itemId, area, folderId, basis],
        );
      await place(teamFolder.id, "folder", own.json.id, [teamGrant.id]);
      await place(specs.id, "top", null, []);
      const ids = [
        plans.id,
        specs.id,
        townhall.id,
        teamFolder.id,
        drafts.id,
        randomUUID(),
      ];
      const merged = await store.read((tx) =>
        folderAccessAndPlacements(tx, tenantId, member, carol.actor.id, ids),
      );
      // The two reads it replaced: `accessOf` and the folder placements.
      const separate = await store.read(async (tx) => ({
        access: await accessOf(tx, tenantId, member, ids),
        stored: new Map(
          (
            await tx.query(
              `SELECT item_id, area, folder_id, basis
                 FROM public.shared_placements
                WHERE subject_id = $1 AND item_kind = 'folder'
                  AND item_id = ANY($2::uuid[])`,
              [carol.actor.id, ids],
            )
          ).rows.map((r) => [
            r.item_id,
            { area: r.area, folderId: r.folder_id, basis: [...r.basis] },
          ]),
        ),
      }));
      assert.deepEqual(merged, separate);
      // The cases compared: the group grant, a user grant, Everyone, and
      // a placement in an own folder.
      assert.deepEqual(merged.access.get(teamFolder.id), {
        basis: [teamGrant.id],
        everyone: false,
      });
      assert.equal(merged.access.get(townhall.id)?.everyone, true);
      assert.ok(merged.access.has(specs.id));
      assert.deepEqual(merged.stored.get(teamFolder.id), {
        area: "folder",
        folderId: own.json.id,
        basis: [teamGrant.id],
      });
      assert.ok(merged.stored.has(specs.id));
    },
  );
  assert.ok(before.epoch !== undefined);
});
