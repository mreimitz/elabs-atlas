import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import pg from "pg";
import * as oidc from "openid-client";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import {
  FOLDER_DELETE_AUDIT_ACTION,
  createFolderServices,
} from "../../server/managed/folder-services.mjs";
import { createDeletionServices } from "../../server/managed/deletion-services.mjs";
import { createMoveServices } from "../../server/managed/move-services.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import {
  configInput,
  groupId,
  identityHarness,
  objectId,
  tenantId,
} from "../tests/helpers/identity-harness.mjs";

const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const ORIGIN = configInput.origin;
const cursorKeys = `fd:${Buffer.alloc(32, 5).toString("base64url")}`;
const json = (value, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
const code = (c) => (e) => e.code === c;

/** A fresh, fully migrated database of its own; dropped after the test. */
async function database(t, label) {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_${label}_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  t.after(async () => {
    await db.end();
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
  });
  return { store, db };
}

// The harness's token endpoint checks that each login attempt committed.
function instrument(store) {
  const state = { commits: 0 };
  return {
    state,
    read: (fn) => store.read(fn),
    ready: () => store.ready(),
    transaction: async (fn, options) => {
      const result = await store.transaction(fn, options);
      state.commits++;
      return result;
    },
  };
}

async function serve(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-folder-delete-"));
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

const cookieValue = (response, name) =>
  (response.headers["set-cookie"] ?? [])
    .find((line) => line.startsWith(`${name}=`))
    ?.split(";")[0]
    .slice(name.length + 1);

function assertError(response, status, errorCode) {
  assert.equal(response.status, status, response.body);
  assert.deepEqual(Object.keys(response.json), ["error", "code", "requestId"]);
  assert.equal(response.json.code, errorCode);
}

const revision = (actorId) => ({
  sourceBytes: Buffer.from("diagram: '1'\n"),
  actorId,
  valid: true,
  schemaVersion: "1",
  rendererVersion: "fixture",
});

test("principal search and folder deletion over the composed routes, Entra directory fixture", async (t) => {
  const { store: pgStore, db } = await database(t, "fd_routes");
  const store = instrument(pgStore);
  const h = identityHarness({ store });

  // Isolated Graph: the harness serves the signed-in employee and the
  // OIDC/token endpoints; the directory's other people are served here.
  // Nothing leaves the process.
  const colleague = randomUUID(),
    guest = randomUUID(),
    disabled = randomUUID(),
    outsider = randomUUID();
  const people = new Map([
    [
      colleague,
      {
        userType: "Member",
        accountEnabled: true,
        displayName: "Cole Colleague",
      },
    ],
    [
      guest,
      { userType: "Guest", accountEnabled: true, displayName: "Cole Guest" },
    ],
    [
      disabled,
      {
        userType: "Member",
        accountEnabled: false,
        displayName: "Cole Disabled",
      },
    ],
    [
      outsider,
      {
        userType: "Member",
        accountEnabled: true,
        displayName: "Cole Outsider",
        member: false,
      },
    ],
  ]);
  const searches = [];
  const graph = async (target, options = {}) => {
    if (target.pathname === "/v1.0/users") {
      searches.push({ url: target, headers: options.headers });
      // Every person matches; eligibility is the directory's own check.
      return json({ value: [...people.keys()].map((id) => ({ id })) });
    }
    const user = target.pathname.split("/")[3];
    const person = people.get(user);
    if (!person) return null;
    const tail = target.pathname.split("/").slice(4).join("/");
    if (!tail)
      return json({
        id: user,
        userType: person.userType,
        accountEnabled: person.accountEnabled,
        displayName: person.displayName,
      });
    if (tail === "transitiveMemberOf")
      return json({
        value:
          person.member === false
            ? []
            : [{ id: groupId, "@odata.type": "#microsoft.graph.group" }],
      });
    throw Error("Unexpected Graph path");
  };
  const transport = async (input, options) => {
    const target = new URL(input);
    if (target.origin === "https://graph.microsoft.com") {
      const answer = await graph(target, options);
      if (answer) return answer;
    }
    return h.transport(input, options);
  };
  const factory = () =>
    oidc.discovery(
      new URL(h.config.issuer),
      h.config.clientId,
      {
        client_secret: h.config.clientSecret,
        id_token_signed_response_alg: "RS256",
      },
      oidc.ClientSecretPost(h.config.clientSecret),
      { [oidc.customFetch]: transport },
    );

  // The deployed shape with people search switched on (what
  // ATLAS_ENTRA_PRINCIPAL_SEARCH=true configures) and a small search limit.
  // The deployed network deadline too (30 s, not the harness's 1 s): every
  // search and session check here must finish within it by the wall clock,
  // which steps forward when the host sleeps (2026-11-20 full DB run: a
  // search crossed 1 s and answered 503). The deadline's own refusal is
  // tested in managed-directory-search.
  const composed = composeManagedServices({
    services: {
      store: null,
      identity: {
        ...configInput,
        networkTimeoutMs: 30000,
        search: { enabled: true, groupReadPermission: null },
      },
      cursorKeys,
    },
    seams: {
      store,
      oidcConfigurationFactory: factory,
      directoryFetch: transport,
      createFolderServices: (config) =>
        createFolderServices({
          ...config,
          // The composition shares one default-sized limiter with the
          // administration search (DG-130); this test bounds people search
          // with a smaller one of its own.
          principalSearchLimiter: undefined,
          principalSearchLimit: { capacity: 5, refillPerMinute: 1 },
        }),
    },
  });
  t.after(() => composed.close());
  assert.equal(composed.status.identity, "configured");
  const port = await serve(t, composed.dependencies);

  // Real sign-in through the composed identity (signed ID token, Graph).
  const login = await call(port, "/api/auth/login?returnPath=%2F");
  assert.equal(login.status, 302, login.body);
  const binding = cookieValue(login, "__Host-atlas_login");
  const attempt = h.callbackFor({
    authorizationUrl: login.headers.location,
    cookies: [{ value: binding }],
  });
  const target = new URL(attempt.callbackUrl);
  const callback = await call(port, target.pathname + target.search, {
    headers: { Cookie: `__Host-atlas_login=${binding}` },
  });
  assert.equal(callback.status, 303, callback.body);
  const session = cookieValue(callback, "__Host-atlas_session");
  const csrf = cookieValue(callback, "__Host-atlas_csrf");
  const me = (
    await db.query("SELECT id FROM subjects WHERE object_id=$1", [objectId])
  ).rows[0].id;
  const cole = await pgStore.transaction((tx) =>
    tx.subjects.upsert({
      tenantId,
      objectId: colleague,
      displayName: "Cole Colleague",
    }),
  );

  // Folders the way an operator bootstrap leaves them: a team root I own
  // and one Cole owns where I am only a reader.
  async function seedFolder(name, owner, grants, parentId = null) {
    return pgStore.transaction(
      async (tx) => {
        const f = await tx.folders.create({
          audit: {
            actorId: owner.id,
            action: "fixture.folder",
            requestId: randomUUID(),
          },
          name,
          parentId,
          ownerIds: [owner.id],
          accessMode: "restricted",
        });
        for (const [who, role] of grants)
          await tx.grants.add({
            folderId: f.id,
            tenantId,
            principalType: "user",
            objectId: who,
            role,
          });
        return f;
      },
      { policyMutation: true },
    );
  }
  const team = await seedFolder("Team", { id: me }, [
    [objectId, "folder-owner"],
  ]);
  const coles = await seedFolder("Cole's", cole, [
    [colleague, "folder-owner"],
    [objectId, "reader"],
  ]);

  const get = (path) =>
    call(port, path, {
      headers: { Cookie: `__Host-atlas_session=${session}` },
    });
  const unsafe = (extra = {}) => ({
    Cookie: `__Host-atlas_session=${session}`,
    Origin: ORIGIN,
    "X-CSRF-Token": csrf,
    ...extra,
  });
  const send = (method, path, body, extra = {}) => {
    const text = JSON.stringify(body);
    return call(port, path, {
      method,
      headers: unsafe({
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(text),
        ...extra,
      }),
      body: text,
    });
  };
  const remove = (id, ifMatch) =>
    call(port, `/api/v1/folders/${id}`, {
      method: "DELETE",
      headers: unsafe(ifMatch === undefined ? {} : { "If-Match": ifMatch }),
    });
  const search = (folderId, query) =>
    get(`/api/v1/folders/${folderId}/principals${query}`);
  const state = async () =>
    (
      await db.query(
        "SELECT (SELECT count(*)::int FROM folders WHERE deleted_at IS NULL) AS folders,(SELECT count(*)::int FROM audit) AS audit,(SELECT epoch::text FROM policy_state) AS epoch",
      )
    ).rows[0];

  await t.test(
    "a folder manager finds eligible employees only, by a trimmed $search",
    async () => {
      const found = await search(team.id, "?query=%20%20Cole%20");
      assert.equal(found.status, 200, found.body);
      validateManagedModel("PrincipalPage", found.json);
      assert.deepEqual(found.json, {
        items: [
          {
            type: "user",
            tenantId,
            objectId: colleague,
            displayName: "Cole Colleague",
            subjectId: null,
          },
        ],
        nextCursor: null,
      });
      // One Graph search: the trimmed text as one phrase per property,
      // as an advanced query; the guest, the disabled account and the
      // employee outside the eligibility groups were inspected and dropped.
      assert.equal(searches.length, 1);
      assert.equal(
        searches[0].url.searchParams.get("$search"),
        '"displayName:Cole" OR "mail:Cole"',
      );
      assert.equal(searches[0].headers.ConsistencyLevel, "eventual");
      assert.equal(searches[0].url.searchParams.get("$top"), "10");
      // No group search is configured: a group search is empty.
      const groups = await search(team.id, "?query=Cole&type=group");
      assert.deepEqual(groups.json, { items: [], nextCursor: null });
      assert.equal(searches.length, 1);
    },
  );

  await t.test(
    "non-managers and invalid queries never reach the directory",
    async () => {
      const before = searches.length;
      // A reader of Cole's folder, an unknown folder: the same 404.
      assertError(await search(coles.id, "?query=Cole"), 404, "not-found");
      assertError(await search(randomUUID(), "?query=Cole"), 404, "not-found");
      for (const query of [
        "?query=C",
        "?query=%20C%20",
        `?query=${"c".repeat(101)}`,
        "?query=Cole&limit=26",
        "?query=Cole&type=everyone",
      ])
        assertError(await search(team.id, query), 400, "invalid-request");
      assert.equal(searches.length, before);
    },
  );

  await t.test(
    "searches are limited per session; a refused search does no directory work",
    async () => {
      // Two searches so far took tokens (the type=group one included); the
      // limit is five.
      for (let i = 0; i < 3; i++)
        assert.equal((await search(team.id, "?query=Cole")).status, 200);
      const before = searches.length;
      assertError(
        await search(team.id, "?query=Cole"),
        429,
        "capacity-exceeded",
      );
      assert.equal(searches.length, before);
    },
  );

  await t.test(
    "DELETE moves an empty folder to the Trash under its ETag, audited with an epoch advance; the Trash lists and restores it",
    async () => {
      const created = await send("POST", "/api/v1/folders", {
        parentId: team.id,
        name: "Scratch",
        accessMode: "inherited",
        owners: [{ type: "user", tenantId, objectId }],
        grants: [
          {
            principal: { type: "user", tenantId, objectId },
            role: "folder-owner",
          },
        ],
      });
      assert.equal(created.status, 201, created.body);
      const id = created.json.id;
      const { etag } = (await get(`/api/v1/folders/${id}`)).headers;
      assertError(await remove(id), 428, "precondition-required");
      const teamTag = (await get(`/api/v1/folders/${team.id}`)).headers.etag;
      assertError(await remove(id, teamTag), 412, "precondition-failed");
      assertError(await remove(coles.id, teamTag), 404, "not-found");
      const before = await state();
      const deleted = await remove(id, etag);
      assert.equal(deleted.status, 204, deleted.body);
      assert.equal(deleted.body, "");
      assert.equal(deleted.headers.etag, undefined);
      const after = await state();
      assert.equal(after.folders, before.folders - 1);
      assert.equal(after.audit, before.audit + 1);
      assert.equal(BigInt(after.epoch), BigInt(before.epoch) + 1n);
      const audit = (
        await db.query(
          "SELECT actor_id,action,resource_version::text,details FROM audit WHERE resource_id=$1 ORDER BY created_at DESC LIMIT 1",
          [id],
        )
      ).rows[0];
      assert.deepEqual(audit, {
        actor_id: me,
        action: FOLDER_DELETE_AUDIT_ACTION,
        resource_version: "2",
        details: { name: "Scratch", parentId: team.id },
      });
      assertError(await get(`/api/v1/folders/${id}`), 404, "not-found");
      assertError(await remove(id, etag), 404, "not-found");
      // GitHub #16: the Trash lists the folder and restores it.
      const listed = await get("/api/v1/deleted-folders");
      assert.equal(listed.status, 200, listed.body);
      validateManagedModel("DeletedFolderPage", listed.json);
      const item = listed.json.items.find((f) => f.id === id);
      assert.deepEqual(
        [item?.name, item?.deletedBy, item?.restore],
        [
          "Scratch",
          {
            id: me,
            displayName: (
              await db.query("SELECT display_name FROM subjects WHERE id=$1", [
                me,
              ])
            ).rows[0].display_name,
          },
          { allowed: true, reason: "allowed" },
        ],
      );
      const entry = await get(`/api/v1/deleted-folders/${id}`);
      assert.equal(entry.status, 200, entry.body);
      validateManagedModel("DeletedFolderItem", entry.json);
      assertError(
        await get(`/api/v1/deleted-folders/${team.id}`),
        404,
        "not-found",
      );
      assertError(
        await send("POST", `/api/v1/folders/${id}/restore-deleted`, {}),
        428,
        "precondition-required",
      );
      assertError(
        await send(
          "POST",
          `/api/v1/folders/${id}/restore-deleted`,
          {},
          { "If-Match": etag },
        ),
        412,
        "precondition-failed",
      );
      const restored = await send(
        "POST",
        `/api/v1/folders/${id}/restore-deleted`,
        {},
        { "If-Match": entry.headers.etag },
      );
      assert.equal(restored.status, 200, restored.body);
      validateManagedModel("Folder", restored.json);
      assert.equal(restored.json.name, "Scratch");
      const back = await get(`/api/v1/folders/${id}`);
      assert.equal(back.status, 200, back.body);
      assert.equal(back.headers.etag, restored.headers.etag);
      // DG-451: the restore answers with the folder a read then serves,
      // back in its parent.
      assert.deepEqual(restored.json, back.json);
      assert.equal(restored.json.parentId, team.id);
      assert.equal((await state()).folders, before.folders);
      assertError(await get(`/api/v1/deleted-folders/${id}`), 404, "not-found");
    },
  );

  await t.test(
    "DG-451: a restricted folder restored from the Trash answers with the folder GET then serves, back in its parent",
    async () => {
      // A restricted folder decides its access without the folder above it,
      // so only the visible-parent facts name that parent in the answer.
      const created = await send("POST", "/api/v1/folders", {
        parentId: team.id,
        name: "Locked scratch",
        accessMode: "restricted",
        owners: [{ type: "user", tenantId, objectId }],
        grants: [
          {
            principal: { type: "user", tenantId, objectId },
            role: "folder-owner",
          },
        ],
      });
      assert.equal(created.status, 201, created.body);
      const id = created.json.id;
      const { etag } = (await get(`/api/v1/folders/${id}`)).headers;
      assert.equal((await remove(id, etag)).status, 204);
      const entry = await get(`/api/v1/deleted-folders/${id}`);
      assert.equal(entry.status, 200, entry.body);
      const restored = await send(
        "POST",
        `/api/v1/folders/${id}/restore-deleted`,
        {},
        { "If-Match": entry.headers.etag },
      );
      assert.equal(restored.status, 200, restored.body);
      const back = await get(`/api/v1/folders/${id}`);
      assert.equal(back.status, 200, back.body);
      assert.equal(back.json.parentId, team.id);
      assert.deepEqual(restored.json, back.json);
      assert.equal(back.headers.etag, restored.headers.etag);
    },
  );

  await t.test(
    "a folder holding someone else's private draft is refused with a message naming it; nothing is written",
    async () => {
      const created = await send("POST", "/api/v1/folders", {
        parentId: team.id,
        name: "Busy",
        accessMode: "inherited",
        owners: [{ type: "user", tenantId, objectId }],
        grants: [
          {
            principal: { type: "user", tenantId, objectId },
            role: "folder-owner",
          },
        ],
      });
      assert.equal(created.status, 201, created.body);
      const id = created.json.id;
      await pgStore.transaction((tx) =>
        tx.documents.createWithRevision({
          folderId: id,
          ownerId: cole.id,
          title: "Cole's private draft",
          kind: "diagram",
          visibility: "private",
          revision: revision(cole.id),
          audit: {
            actorId: cole.id,
            action: "fixture.document",
            requestId: randomUUID(),
          },
        }),
      );
      const before = await state();
      const refused = await remove(
        id,
        (await get(`/api/v1/folders/${id}`)).headers.etag,
      );
      assertError(refused, 409, "conflict");
      assert.equal(
        refused.json.error,
        "Atlas can't move “Busy” to the Trash: it holds 1 private document of someone else.",
      );
      // The title of the draft never leaves the server.
      assert.doesNotMatch(refused.body, /Cole's private draft/);
      assert.deepEqual(await state(), before);
    },
  );
});

test("folder deletion on PostgreSQL: owners only, the whole folder to the Trash, never a Personal root, atomic", async (t) => {
  const { store, db } = await database(t, "fd_services");
  const now = Date.now();
  async function person(displayName) {
    const s = await store.transaction((tx) =>
      tx.subjects.upsert({ tenantId, objectId: randomUUID(), displayName }),
    );
    const session = await store.transaction((tx) =>
      tx.sessions.create({
        subjectId: s.id,
        tokenHash: createHash("sha256").update(randomUUID()).digest("hex"),
        csrfHash: "b".repeat(64),
        absoluteExpiresAt: new Date(now + 3600000),
        idleExpiresAt: new Date(now + 3600000),
      }),
    );
    return {
      ...s,
      eligible: true,
      complete: true,
      groupIds: [groupId],
      verifiedAt: now - 1,
      expiresAt: now + 600000,
      writableUntil: now + 600000,
      identityVersion: "1",
      sessionId: session.id,
      sessionVersion: session.version,
    };
  }
  const owner = await person("Owner"),
    contributor = await person("Contributor"),
    reader = await person("Reader"),
    author = await person("Author"),
    stranger = await person("Stranger");
  const evidence = new Map(
    [owner, contributor, reader, author, stranger].map((a) => [
      a.objectId,
      { ...a, sessionId: undefined, sessionVersion: undefined },
    ]),
  );
  const directory = {
    operationTimeoutMs: 1000,
    async inspect(id) {
      return evidence.get(id);
    },
  };
  const settings = { store, tenantId, directory, clock: Date.now },
    folders = createFolderServices(settings),
    deletion = createDeletionServices(settings),
    moves = createMoveServices(settings),
    reads = createManagedReadServices({ store, tenantId });
  const audit = (who) => ({
    actorId: who.id,
    action: "fixture",
    requestId: randomUUID(),
  });
  async function folder(
    name,
    {
      parentId = null,
      owners = [owner],
      grants = [],
      restricted = parentId === null,
    } = {},
  ) {
    return store.transaction(
      async (tx) => {
        const f = await tx.folders.create({
          name,
          parentId,
          ownerIds: owners.map((o) => o.id),
          accessMode: restricted ? "restricted" : "inherited",
          audit: audit(owners[0]),
        });
        for (const [who, role] of [
          ...owners.map((o) => [o, "folder-owner"]),
          ...grants,
        ])
          await tx.grants.add({
            folderId: f.id,
            tenantId,
            principalType: "user",
            objectId: who.objectId,
            role,
          });
        return f;
      },
      { policyMutation: true },
    );
  }
  async function doc(folderId, by = owner, visibility = "shared") {
    return store.transaction((tx) =>
      tx.documents.createWithRevision({
        folderId,
        ownerId: by.id,
        title: "Exact",
        kind: "diagram",
        visibility,
        revision: revision(by.id),
        audit: audit(by),
      }),
    );
  }
  const etag = (row) =>
    aggregateEtag({
      tenantId,
      kind: "folder",
      id: row.id,
      version: row.version,
    });
  const remove = (actor, row, ifMatch = etag(row)) =>
    folders.deleteFolder({
      actor,
      folderId: row.id,
      ifMatch,
      requestId: randomUUID(),
    });
  const snapshot = async () =>
    (
      await db.query(
        "SELECT (SELECT jsonb_agg(to_jsonb(f) ORDER BY id) FROM folders f) AS folders,(SELECT count(*)::int FROM folder_grants) AS grants,(SELECT count(*)::int FROM folder_owners) AS owners,(SELECT count(*)::int FROM documents) AS documents,(SELECT count(*)::int FROM audit) AS audit,(SELECT count(*)::int FROM event_outbox) AS events,(SELECT epoch::text FROM policy_state) AS epoch,(SELECT count(*)::int FROM move_previews) AS previews",
      )
    ).rows[0];
  const root = await folder("Team", {
    grants: [
      [contributor, "contributor"],
      [reader, "reader"],
      [author, "contributor"],
    ],
  });

  await t.test(
    "refusals: non-owners 404, an item inside that may not go 409 naming it, stale 412, grace 503; none writes",
    async () => {
      const empty = await folder("Empty", { parentId: root.id });
      const before = await snapshot();
      // Readers, contributors, strangers and an unknown folder: not-found,
      // whatever the folder holds and whatever ETag is sent.
      for (const actor of [contributor, reader, author, stranger])
        await assert.rejects(remove(actor, empty), code("not-found"));
      await assert.rejects(
        remove(owner, { id: randomUUID(), version: "1" }),
        code("not-found"),
      );
      // Stale or foreign If-Match: precondition-failed; malformed: invalid.
      await assert.rejects(
        remove(owner, empty, etag({ ...empty, version: "2" })),
        code("precondition-failed"),
      );
      await assert.rejects(
        remove(owner, empty, etag(root)),
        code("precondition-failed"),
      );
      await assert.rejects(remove(owner, empty, "*"), code("invalid-input"));
      assert.deepEqual(await snapshot(), before);
      // Read-only grace (G-REVOCATION): refused before anything is read,
      // even for the folder's own owner.
      const grace = { ...owner, writableUntil: now - 1 };
      await assert.rejects(remove(grace, empty), code("session-read-only"));
      assert.deepEqual(await snapshot(), before);
      // The same owner with full access may delete it.
      await remove(owner, empty);
      await assert.rejects(
        reads.folder({ actor: owner, folderId: empty.id }),
        code("not-found"),
      );
      // Another author's private draft, invisible to the owner.
      const privateDraft = await folder("Private draft", {
        parentId: root.id,
      });
      await doc(privateDraft.id, author, "private");
      // A deleted (restorable) document.
      const tombstone = await folder("Tombstone", { parentId: root.id });
      const trashed = await doc(tombstone.id);
      await deletion.deleteDocument({
        actor: owner,
        documentId: trashed.id,
        ifMatch: aggregateEtag({
          tenantId,
          kind: "document",
          id: trashed.id,
          version: trashed.version,
        }),
        requestId: randomUUID(),
      });
      // A restricted subfolder the owner cannot read.
      const hidden = await folder("Hidden parent", { parentId: root.id });
      const fenced = await store.transaction(
        async (tx) => {
          const f = await tx.folders.create({
            name: "Fenced",
            parentId: hidden.id,
            ownerIds: [author.id],
            accessMode: "restricted",
            audit: audit(author),
          });
          await tx.grants.add({
            folderId: f.id,
            tenantId,
            principalType: "user",
            objectId: author.objectId,
            role: "folder-owner",
          });
          return f;
        },
        { policyMutation: true },
      );
      await assert.rejects(
        reads.folder({ actor: owner, folderId: fenced.id }),
        code("not-found"),
      );
      // A restricted subfolder of someone else the owner can open (an
      // inherited one would be the owner's too, through its parent).
      const foreign = await folder("Foreign parent", { parentId: root.id });
      await folder("Theirs", {
        parentId: foreign.id,
        owners: [author],
        grants: [[owner, "reader"]],
        restricted: true,
      });
      const full = await snapshot();
      const blocked = (blockers) => (e) =>
        e.code === "folder-blocked" &&
        assert.deepEqual(e.blockers, {
          restoring: false,
          folders: [],
          hiddenFolders: 0,
          documents: [],
          privateDocuments: 0,
          openPublications: 0,
          tooLarge: false,
          parentInTrash: false,
          parentDenied: false,
          ...blockers,
        }) === undefined;
      await assert.rejects(
        remove(owner, privateDraft),
        blocked({ name: "Private draft", privateDocuments: 1 }),
      );
      await assert.rejects(
        remove(owner, hidden),
        blocked({ name: "Hidden parent", hiddenFolders: 1 }),
      );
      await assert.rejects(
        remove(owner, foreign),
        blocked({ name: "Foreign parent", folders: ["Theirs"] }),
      );
      // The team root holds all three.
      await assert.rejects(
        remove(owner, root),
        blocked({
          name: "Team",
          folders: ["Theirs"],
          hiddenFolders: 1,
          privateDocuments: 1,
        }),
      );
      // A non-owner still learns nothing about what is inside.
      await assert.rejects(remove(reader, privateDraft), code("not-found"));
      assert.deepEqual(await snapshot(), full);
      // A document deleted before its folder does not hold the folder back.
      await remove(owner, tombstone);
      await assert.rejects(
        reads.folder({ actor: owner, folderId: tombstone.id }),
        code("not-found"),
      );
    },
  );

  await t.test(
    "a Personal root is permanent: the service, the repository and the database refuse it",
    async () => {
      const personal = await folders.ensurePersonalRoot({
        actor: owner,
        requestId: randomUUID(),
      });
      const before = await snapshot();
      await assert.rejects(
        folders.deleteFolder({
          actor: owner,
          folderId: personal.value.id,
          ifMatch: personal.etag,
          requestId: randomUUID(),
        }),
        code("personal-root"),
      );
      // Someone else's Personal root is just a folder they do not own.
      await assert.rejects(
        folders.deleteFolder({
          actor: reader,
          folderId: personal.value.id,
          ifMatch: personal.etag,
          requestId: randomUUID(),
        }),
        code("not-found"),
      );
      // Migration 073's check: a Personal root never goes to the Trash,
      // whatever repository code asks.
      await assert.rejects(
        store.transaction(
          (tx) =>
            tx.folders.trash({
              rootId: personal.value.id,
              ids: [personal.value.id],
              actorId: owner.id,
              audit: audit(owner),
            }),
          { policyMutation: true },
        ),
        code("invalid-input"),
      );
      // Migration 008's trigger, under any repository code.
      await db.query("BEGIN");
      try {
        await db.query("DELETE FROM folder_grants WHERE folder_id=$1", [
          personal.value.id,
        ]);
        await db.query("DELETE FROM folder_owners WHERE folder_id=$1", [
          personal.value.id,
        ]);
        await assert.rejects(
          db.query("DELETE FROM folders WHERE id=$1", [personal.value.id]),
          /personal root is permanent/,
        );
      } finally {
        await db.query("ROLLBACK");
      }
      assert.deepEqual(await snapshot(), before);
      // A subfolder of one's own Personal area is deleted like any other.
      const own = await folders.create({
        actor: owner,
        input: {
          parentId: personal.value.id,
          name: "Mine",
          accessMode: "inherited",
          grants: [],
        },
        requestId: randomUUID(),
      });
      await remove(owner, {
        id: own.value.id,
        version: own.value.policyRevision,
      });
      await assert.rejects(
        reads.folder({ actor: owner, folderId: own.value.id }),
        code("not-found"),
      );
    },
  );

  await t.test(
    "success: the folder goes to the Trash with its grants kept; live move previews go, with one audit row, one event and one epoch",
    async () => {
      const target = await folder("Target", {
        parentId: root.id,
        grants: [[reader, "reader"]],
      });
      // A live move preview into the folder (a document of the team root).
      const movable = await doc(root.id);
      await moves.preview({
        actor: owner,
        kind: "document",
        resourceId: movable.id,
        destinationFolderId: target.id,
        requestId: randomUUID(),
      });
      const previews = async () =>
        (
          await db.query(
            "SELECT count(*)::int AS n FROM move_previews WHERE destination_folder_id=$1",
            [target.id],
          )
        ).rows[0].n;
      assert.equal(await previews(), 1);
      const before = await snapshot();
      const requestId = randomUUID();
      assert.deepEqual(
        await folders.deleteFolder({
          actor: owner,
          folderId: target.id,
          ifMatch: etag(target),
          requestId,
        }),
        {},
      );
      const after = await snapshot();
      // The row stays, marked as in the Trash; its owners and grants stay
      // for the restore.
      assert.equal(after.folders.length, before.folders.length);
      const trashed = after.folders.find((f) => f.id === target.id);
      assert.ok(trashed.deleted_at);
      assert.equal(trashed.deleted_by, owner.id);
      assert.equal(trashed.deleted_root_id, target.id);
      assert.equal(after.grants, before.grants);
      assert.equal(after.owners, before.owners);
      assert.equal(after.audit, before.audit + 1);
      assert.equal(after.events, before.events + 1);
      assert.equal(after.previews, before.previews - 1);
      assert.equal(BigInt(after.epoch), BigInt(before.epoch) + 1n);
      assert.equal(await previews(), 0);
      const row = (
        await db.query(
          "SELECT actor_id,action,resource_version::text,request_id,details FROM audit WHERE resource_id=$1 AND action=$2",
          [target.id, FOLDER_DELETE_AUDIT_ACTION],
        )
      ).rows;
      assert.deepEqual(row, [
        {
          actor_id: owner.id,
          action: "folder.delete",
          resource_version: "2",
          request_id: requestId,
          details: { name: "Target", parentId: root.id },
        },
      ]);
      assert.deepEqual(
        (
          await db.query(
            "SELECT type FROM event_outbox WHERE resource_id=$1 ORDER BY sequence DESC LIMIT 1",
            [target.id],
          )
        ).rows,
        [{ type: "folder.policy.changed" }],
      );
      await assert.rejects(
        reads.folder({ actor: owner, folderId: target.id }),
        code("not-found"),
      );
      // Deleting it again: unknown.
      await assert.rejects(remove(owner, target), code("not-found"));
    },
  );

  await t.test("a team root goes to the Trash by its owner", async () => {
    const teamRoot = await folder("Empty team root");
    await assert.rejects(remove(reader, teamRoot), code("not-found"));
    await remove(owner, teamRoot);
    await assert.rejects(
      reads.folder({ actor: owner, folderId: teamRoot.id }),
      code("not-found"),
    );
  });
  await t.test(
    "GitHub #16: subfolders and documents go to the Trash with their folder, are listed as one entry and come back together",
    async () => {
      const top = await folder("Project area", {
        parentId: root.id,
        grants: [[reader, "reader"]],
      });
      const sub = await folder("Sub", { parentId: top.id });
      const live = [
        await doc(top.id),
        await doc(sub.id),
        await doc(sub.id, contributor),
      ];
      // A document deleted on its own before: its own Trash entry again
      // once the folder is back, hidden while the folder is in the Trash.
      const earlier = await doc(sub.id);
      const earlierEtag = aggregateEtag({
        tenantId,
        kind: "document",
        id: earlier.id,
        version: earlier.version,
      });
      await deletion.deleteDocument({
        actor: owner,
        documentId: earlier.id,
        ifMatch: earlierEtag,
        requestId: randomUUID(),
      });
      const before = await snapshot();
      const requestId = randomUUID();
      await folders.deleteFolder({
        actor: owner,
        folderId: top.id,
        ifMatch: etag(top),
        requestId,
      });
      const rows = async () =>
        (
          await db.query(
            "SELECT id,deleted_at IS NOT NULL AS gone,deleted_with_folder_id AS entry FROM documents WHERE id=ANY($1::uuid[]) ORDER BY id",
            [[...live, earlier].map((d) => d.id)],
          )
        ).rows;
      const expected = (gone) =>
        [
          ...live.map((d) => ({ id: d.id, gone, entry: gone ? top.id : null })),
          { id: earlier.id, gone: true, entry: null },
        ].sort((a, b) => a.id.localeCompare(b.id));
      assert.deepEqual(await rows(), expected(true));
      // One folder.delete audit row per folder, one document.delete per
      // live document, all under the request; one epoch advance.
      const audited = async (id) =>
        (
          await db.query(
            "SELECT action,resource_id,details FROM audit WHERE request_id=$1 ORDER BY action,resource_id",
            [id],
          )
        ).rows;
      assert.deepEqual(
        (await audited(requestId)).map((a) => [a.action, a.resource_id]),
        [
          ...live.map((d) => ["document.delete", d.id]).sort(),
          ...[top.id, sub.id].sort().map((id) => ["folder.delete", id]),
        ],
      );
      const after = await snapshot();
      assert.equal(after.audit, before.audit + 5);
      assert.equal(BigInt(after.epoch), BigInt(before.epoch) + 1n);
      for (const id of [top.id, sub.id])
        await assert.rejects(
          reads.folder({ actor: owner, folderId: id }),
          code("not-found"),
        );
      // The Trash: one entry (the folder deleted), never its subfolder or
      // its documents; nobody but an owner of it sees it.
      const listed = async (actor) =>
        (await deletion.scanDeletedFolders({ actor, limit: 50 })).items.map(
          (f) => f.id,
        );
      assert.ok((await listed(owner)).includes(top.id));
      assert.ok(!(await listed(owner)).includes(sub.id));
      assert.ok(!(await listed(reader)).includes(top.id));
      const documentsListed = (
        await deletion.scanDeleted({ actor: owner, limit: 50 })
      ).items.map((d) => d.id);
      for (const d of [...live, earlier])
        assert.ok(!documentsListed.includes(d.id));
      const entry = await deletion.deletedFolder({
        actor: owner,
        folderId: top.id,
      });
      assert.deepEqual(
        [entry.value.name, entry.value.deletedBy.id, entry.value.restore],
        ["Project area", owner.id, { allowed: true, reason: "allowed" }],
      );
      for (const [actor, id] of [
        [reader, top.id],
        [owner, sub.id],
      ])
        await assert.rejects(
          deletion.deletedFolder({ actor, folderId: id }),
          code("not-found"),
        );
      const restoreAs = (actor, folderId, ifMatch = entry.etag) =>
        deletion.restoreDeletedFolder({
          actor,
          folderId,
          input: {},
          ifMatch,
          requestId: randomUUID(),
        });
      await assert.rejects(restoreAs(reader, top.id), code("not-found"));
      await assert.rejects(restoreAs(owner, sub.id), code("not-found"));
      await assert.rejects(
        restoreAs(owner, top.id, etag(top)),
        code("precondition-failed"),
      );
      const restoreId = randomUUID();
      const restored = await deletion.restoreDeletedFolder({
        actor: owner,
        folderId: top.id,
        input: {},
        ifMatch: entry.etag,
        requestId: restoreId,
      });
      assert.equal(restored.value.id, top.id);
      assert.equal(restored.value.name, "Project area");
      assert.deepEqual(await rows(), expected(false));
      assert.deepEqual(
        (await audited(restoreId)).map((a) => [a.action, a.resource_id]),
        [
          ...live.map((d) => ["document.restore", d.id]).sort(),
          ...[top.id, sub.id].sort().map((id) => ["folder.restore", id]),
        ],
      );
      for (const id of [top.id, sub.id])
        assert.equal(
          (await reads.folder({ actor: owner, folderId: id })).value.id,
          id,
        );
      // The reader's grant came back with the folder.
      assert.equal(
        (await reads.folder({ actor: reader, folderId: sub.id })).value.id,
        sub.id,
      );
      // The document deleted on its own is its own Trash entry again.
      assert.ok(
        (await deletion.scanDeleted({ actor: owner, limit: 50 })).items.some(
          (d) => d.id === earlier.id,
        ),
      );
      assert.ok(!(await listed(owner)).includes(top.id));
      await assert.rejects(restoreAs(owner, top.id), code("not-found"));
    },
  );

  // GitHub #16 review: what is in the Trash never looks live elsewhere.
  const fresh = async (id) =>
    (
      await db.query(
        "SELECT id,version::text AS version FROM folders WHERE id=$1",
        [id],
      )
    ).rows[0];
  const trashListed = async (actor) =>
    (await deletion.scanDeletedFolders({ actor, limit: 100 })).items.map(
      (f) => f.id,
    );
  const restoreEntry = async (actor, folderId) =>
    deletion.restoreDeletedFolder({
      actor,
      folderId,
      input: {},
      ifMatch: (await deletion.deletedFolder({ actor, folderId })).etag,
      requestId: randomUUID(),
    });
  const restoreRefused = (field) => (e) =>
    e.code === "folder-blocked" &&
    e.blockers.restoring === true &&
    e.blockers[field] === true;
  const documentLive = async (id) =>
    (
      await db.query(
        "SELECT deleted_at IS NULL AS live FROM documents WHERE id=$1",
        [id],
      )
    ).rows[0].live;
  const moveFolder = async (actor, folderId, destinationFolderId) => {
    const preview = await moves.preview({
      actor,
      kind: "folder",
      resourceId: folderId,
      destinationFolderId,
      requestId: randomUUID(),
    });
    return moves.commit({
      actor,
      kind: "folder",
      resourceId: folderId,
      input: {
        previewId: preview.id,
        destinationFolderId,
        expectedDestinationEtag: preview.destinationEtag,
        acknowledgeExposure: preview.broadensAccess,
      },
      ifMatch: preview.sourceEtag,
      requestId: randomUUID(),
    });
  };

  await t.test(
    "GitHub #16 review: a folder deleted before the folder it was in is its own entry; restoring it first is a 409, after its parent it comes back",
    async () => {
      const outer = await folder("Outer", { parentId: root.id });
      const inner = await folder("Inner", { parentId: outer.id });
      const innerDoc = await doc(inner.id);
      await remove(owner, inner);
      await remove(owner, await fresh(outer.id));
      assert.ok((await trashListed(owner)).includes(outer.id));
      assert.ok((await trashListed(owner)).includes(inner.id));
      const before = await snapshot();
      await assert.rejects(
        restoreEntry(owner, inner.id),
        restoreRefused("parentInTrash"),
      );
      assert.deepEqual(await snapshot(), before);
      await restoreEntry(owner, outer.id);
      await assert.rejects(
        reads.folder({ actor: owner, folderId: inner.id }),
        code("not-found"),
      );
      assert.equal(await documentLive(innerDoc.id), false);
      await restoreEntry(owner, inner.id);
      assert.equal(
        (await reads.folder({ actor: owner, folderId: inner.id })).value.id,
        inner.id,
      );
      assert.equal(await documentLive(innerDoc.id), true);
    },
  );

  await t.test(
    "GitHub #16 review: restoring into a folder one may no longer add folders to is a 409 saying to ask its owner",
    async () => {
      // The contributor owns a restricted subfolder of a folder they only
      // contribute to: they delete it, but may not put it back.
      const parent = await folder("Owners only", { parentId: root.id });
      const theirs = await folder("Contributor's own", {
        parentId: parent.id,
        owners: [contributor],
        restricted: true,
      });
      await remove(contributor, theirs);
      assert.ok((await trashListed(contributor)).includes(theirs.id));
      const before = await snapshot();
      await assert.rejects(
        restoreEntry(contributor, theirs.id),
        restoreRefused("parentDenied"),
      );
      assert.deepEqual(await snapshot(), before);
    },
  );

  await t.test(
    "GitHub #16 review: a folder holding a subfolder in the Trash moves, and the subfolder restores into its new place",
    async () => {
      const holder = await folder("Holder", { parentId: root.id });
      const gone = await folder("Gone", { parentId: holder.id });
      await doc(gone.id);
      await remove(owner, gone);
      const destination = await folder("Destination", { parentId: root.id });
      await moveFolder(owner, holder.id, destination.id);
      assert.equal(
        (await reads.folder({ actor: owner, folderId: holder.id })).value
          .parentId,
        destination.id,
      );
      await restoreEntry(owner, gone.id);
      assert.equal(
        (await reads.folder({ actor: owner, folderId: gone.id })).value
          .parentId,
        holder.id,
      );
    },
  );

  // A document that uses another one, both made by the owner.
  const dependent = async (folderId, title, source) =>
    store.transaction(async (tx) =>
      tx.documents.createWithRevision({
        folderId,
        ownerId: owner.id,
        title,
        kind: "diagram",
        visibility: "shared",
        revision: {
          ...revision(owner.id),
          dependencies: [
            {
              reference: "source",
              kind: "diagram",
              documentId: source.id,
              revisionId: source.headRevisionId,
              contentHash: (await tx.revisions.get(source.headRevisionId))
                .contentHash,
            },
          ],
        },
        audit: audit(owner),
      }),
    );
  const unrestorable = (titles) => (e) =>
    e.code === "folder-blocked" &&
    e.blockers.restoring === true &&
    JSON.stringify(e.blockers.unrestorable) === JSON.stringify(titles);

  await t.test(
    "GitHub #16 follow-up: a folder whose document uses one deleted while it was in the Trash is a 409 naming that document, and nothing comes back",
    async () => {
      const source = await doc(root.id);
      const holder = await folder("Uses a source", { parentId: root.id });
      const user = await dependent(holder.id, "Uses it", source);
      await remove(owner, holder);
      await deletion.deleteDocument({
        actor: owner,
        documentId: source.id,
        ifMatch: aggregateEtag({
          tenantId,
          kind: "document",
          id: source.id,
          version: source.version,
        }),
        requestId: randomUUID(),
      });
      const before = await snapshot();
      await assert.rejects(
        restoreEntry(owner, holder.id),
        unrestorable(["Uses it"]),
      );
      assert.deepEqual(await snapshot(), before);
      assert.ok((await trashListed(owner)).includes(holder.id));
      assert.equal(await documentLive(user.id), false);
    },
  );

  await t.test(
    "GitHub #16 follow-up: documents deleted with a folder that use each other come back together",
    async () => {
      const holder = await folder("Uses its own", { parentId: root.id });
      const source = await doc(holder.id);
      const user = await dependent(holder.id, "Uses its neighbour", source);
      await remove(owner, holder);
      assert.equal(await documentLive(source.id), false);
      await restoreEntry(owner, (await fresh(holder.id)).id);
      assert.equal(await documentLive(source.id), true);
      assert.equal(await documentLive(user.id), true);
    },
  );

  await t.test(
    "rename: owner renames under If-Match and audit; non-owner 404, stale 412, Personal root refused, refusals write nothing",
    async () => {
      const target = await folder("Before", { parentId: root.id });
      const rename = (actor, row, name, ifMatch = etag(row)) =>
        folders.rename({
          actor,
          folderId: row.id,
          input: { name },
          ifMatch,
          requestId: randomUUID(),
        });
      const before = await snapshot();
      for (const actor of [contributor, reader, author, stranger])
        await assert.rejects(rename(actor, target, "X"), code("not-found"));
      await assert.rejects(
        rename(owner, { id: randomUUID(), version: "1" }, "X"),
        code("not-found"),
      );
      await assert.rejects(
        rename(owner, target, "X", etag({ ...target, version: "2" })),
        code("precondition-failed"),
      );
      await assert.rejects(rename(owner, target, ""), code("invalid-input"));
      await assert.rejects(
        rename(owner, target, "Y", etag(root)),
        code("precondition-failed"),
      );
      await assert.rejects(
        rename({ ...owner, writableUntil: now - 1 }, target, "X"),
        code("session-read-only"),
      );
      assert.deepEqual(await snapshot(), before);

      const requestId = randomUUID();
      const done = await folders.rename({
        actor: owner,
        folderId: target.id,
        input: { name: "After" },
        ifMatch: etag(target),
        requestId,
      });
      assert.equal(done.value.name, "After");
      assert.equal(
        done.etag,
        etag({ id: target.id, version: String(Number(target.version) + 1) }),
      );
      assert.equal(
        (await reads.folder({ actor: owner, folderId: target.id })).value.name,
        "After",
      );
      const after = await snapshot();
      assert.equal(after.audit, before.audit + 1);
      assert.equal(after.events, before.events);
      assert.equal(after.epoch, before.epoch);
      assert.equal(after.folders.length, before.folders.length);
      assert.deepEqual(
        (
          await db.query(
            "SELECT actor_id,action,request_id,details FROM audit WHERE resource_id=$1 AND action='folder.rename'",
            [target.id],
          )
        ).rows,
        [
          {
            actor_id: owner.id,
            action: "folder.rename",
            request_id: requestId,
            details: { name: "After", was: "Before" },
          },
        ],
      );
      // The old ETag is now stale.
      await assert.rejects(
        rename(owner, target, "Again"),
        code("precondition-failed"),
      );

      const personal = await folders.ensurePersonalRoot({
        actor: owner,
        requestId: randomUUID(),
      });
      const mid = await snapshot();
      await assert.rejects(
        folders.rename({
          actor: owner,
          folderId: personal.value.id,
          input: { name: "Mine" },
          ifMatch: personal.etag,
          requestId: randomUUID(),
        }),
        code("personal-root"),
      );
      await assert.rejects(
        folders.rename({
          actor: reader,
          folderId: personal.value.id,
          input: { name: "Mine" },
          ifMatch: personal.etag,
          requestId: randomUUID(),
        }),
        code("not-found"),
      );
      assert.deepEqual(await snapshot(), mid);
    },
  );
});
