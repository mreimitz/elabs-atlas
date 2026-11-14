import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { randomUUID } from "node:crypto";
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
const cursorKeys = `cf:${Buffer.alloc(32, 9).toString("base64url")}`;
const json = (value, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });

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
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-composed-"));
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

function assertError(response, status, code) {
  assert.equal(response.status, status, response.body);
  assert.deepEqual(Object.keys(response.json), ["error", "code", "requestId"]);
  assert.equal(response.json.code, code);
}

test("composed services create folders and replace grants through the identity's own directory", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_composed_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
  const pgStore = createPostgresStore({
    connectionString: url.href,
    ssl: false,
  });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  t.after(async () => {
    await db.end();
    await pgStore.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
  });
  const store = instrument(pgStore);
  const h = identityHarness({ store });

  // Isolated Graph fixture: the harness serves the signed-in employee and
  // the OIDC/token endpoints; a second eligible employee, a guest and an
  // outage are served here. Nothing leaves the process.
  const colleague = randomUUID(),
    guest = randomUUID(),
    flaky = randomUUID();
  const graphHits = new Map();
  const users = new Map([
    [colleague, { userType: "Member", displayName: "Colleague" }],
    [guest, { userType: "Guest", displayName: "Guest" }],
  ]);
  const graph = async (target, options = {}) => {
    const user = target.pathname.split("/")[3];
    if (!users.has(user) && user !== flaky) return null;
    graphHits.set(user, (graphHits.get(user) ?? 0) + 1);
    if (user === flaky) return json({}, 503);
    const tail = target.pathname.split("/").slice(4).join("/");
    if (!tail)
      return json({ id: user, accountEnabled: true, ...users.get(user) });
    if (tail === "transitiveMemberOf")
      return json({
        value: [{ id: groupId, "@odata.type": "#microsoft.graph.group" }],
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

  // The deployed shape: no seams.directory, no administrator seam, no service
  // factory overrides. Only the provider transport is isolated.
  const composed = composeManagedServices({
    services: { store: null, identity: configInput, cursorKeys },
    seams: {
      store,
      oidcConfigurationFactory: factory,
      directoryFetch: transport,
    },
  });
  t.after(() => composed.close());
  assert.equal(composed.status.identity, "configured");
  assert.ok(composed.dependencies.writes);
  // Routes receive transport adapters only: no directory or principal view
  // is reachable from any dependency handed to the server.
  for (const [key, dependency] of Object.entries(composed.dependencies))
    for (const forbidden of ["principals", "directory", "inspect", "search"])
      assert.equal(forbidden in dependency, false, `${key}.${forbidden}`);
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

  // Root bootstrap stays administrator-only (no group configured), so the
  // parent folder is seeded the way an operator bootstrap would leave it.
  const parent = await pgStore.transaction(
    async (tx) => {
      const f = await tx.folders.create({
        audit: { actorId: me, action: "fixture.root", requestId: randomUUID() },
        name: "Team",
        ownerIds: [me],
        accessMode: "restricted",
      });
      await tx.grants.add({
        folderId: f.id,
        tenantId,
        principalType: "user",
        objectId,
        role: "folder-owner",
      });
      return f;
    },
    { policyMutation: true },
  );

  const send = (method, path, body, extra = {}) => {
    const text = JSON.stringify(body);
    return call(port, path, {
      method,
      headers: {
        Cookie: `__Host-atlas_session=${session}`,
        Origin: ORIGIN,
        "X-CSRF-Token": csrf,
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(text),
        ...extra,
      },
      body: text,
    });
  };
  const get = (path) =>
    call(port, path, {
      headers: { Cookie: `__Host-atlas_session=${session}` },
    });
  const user = (id) => ({ type: "user", tenantId, objectId: id });
  const counts = async () =>
    (
      await db.query(
        "SELECT (SELECT count(*) FROM folders)::int AS folders,(SELECT count(*) FROM audit)::int AS audit",
      )
    ).rows[0];

  let created, listed;
  await t.test("POST /api/v1/folders creates a child folder", async () => {
    created = await send("POST", "/api/v1/folders", {
      parentId: parent.id,
      name: "Architecture",
      accessMode: "restricted",
      owners: [user(objectId)],
      grants: [
        { principal: user(objectId), role: "folder-owner" },
        { principal: user(colleague), role: "reader" },
      ],
    });
    assert.equal(created.status, 201, created.body);
    validateManagedModel("Folder", created.json);
    assert.equal(created.json.parentId, parent.id);
    // The selected colleague was inspected through the identity's Graph.
    assert.ok(graphHits.get(colleague) >= 1);
    listed = await get(`/api/v1/folders/${created.json.id}/grants`);
    assert.equal(listed.status, 200, listed.body);
    validateManagedModel("GrantPage", listed.json);
    assert.deepEqual(listed.json.items.map((g) => g.role).sort(), [
      "folder-owner",
      "reader",
    ]);
  });

  await t.test(
    "PUT /api/v1/folders/{id}/grants replaces grants under If-Match",
    async () => {
      const path = `/api/v1/folders/${created.json.id}/grants`;
      const before = graphHits.get(colleague);
      const replaced = await send(
        "PUT",
        path,
        {
          accessMode: "restricted",
          owners: [user(objectId)],
          grants: [
            { principal: user(objectId), role: "folder-owner" },
            { principal: user(colleague), role: "contributor" },
          ],
        },
        { "If-Match": listed.headers.etag },
      );
      assert.equal(replaced.status, 200, replaced.body);
      validateManagedModel("Folder", replaced.json);
      assert.notEqual(replaced.headers.etag, listed.headers.etag);
      assert.ok(graphHits.get(colleague) > before);
      const after = await get(path);
      assert.equal(after.headers.etag, replaced.headers.etag);
      assert.deepEqual(after.json.items.map((g) => g.role).sort(), [
        "contributor",
        "folder-owner",
      ]);

      // A stale ETag is refused before any directory inspection.
      const hitsBeforeStale = graphHits.get(colleague);
      assertError(
        await send(
          "PUT",
          path,
          {
            accessMode: "restricted",
            owners: [user(objectId)],
            grants: [
              { principal: user(objectId), role: "folder-owner" },
              { principal: user(colleague), role: "reader" },
            ],
          },
          { "If-Match": listed.headers.etag },
        ),
        412,
        "precondition-failed",
      );
      assert.equal(graphHits.get(colleague), hitsBeforeStale);

      // Fail closed through the same directory, with nothing committed.
      const unchanged = await counts();
      const replace = (principal) =>
        send(
          "PUT",
          path,
          {
            accessMode: "restricted",
            owners: [user(objectId)],
            grants: [
              { principal: user(objectId), role: "folder-owner" },
              { principal, role: "reader" },
            ],
          },
          { "If-Match": replaced.headers.etag },
        );
      // A definitively ineligible selection is not found.
      assertError(await replace(user(guest)), 404, "not-found");
      // A directory outage for the selection is unavailable.
      assertError(await replace(user(flaky)), 503, "service-unavailable");
      // Group read stays disabled (no variable enables it): unavailable.
      assertError(
        await replace({ type: "group", tenantId, objectId: groupId }),
        503,
        "service-unavailable",
      );
      assert.deepEqual(await counts(), unchanged);
      assert.equal((await get(path)).headers.etag, replaced.headers.etag);
    },
  );
});
