// Administration through the composed and mounted managed server on
// PostgreSQL (DG-72/DG-73, owner decisions 2026-10-04): composeManagedServices
// builds the services, createManagedServer serves the real route table. This
// proves what the service and fragment suites (managed-administration.test.mjs)
// cannot: the mounted routes, one administrator group seam shared by the read
// (Session v2 role), folder (root bootstrap, orphans, recovery) and
// administration services, and the composition's one credential revocation
// registry reaching suspension, forced sign-out and the user listing.
import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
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
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { eligibilityVersion } from "../../server/managed/directory.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { validateAdministrationModel } from "../../server/managed/admin-services.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import {
  configInput,
  groupId,
  identityHarness,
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
const cursorKeys = `it:${Buffer.alloc(32, 7).toString("base64url")}`;
const apiKeyPepper = Buffer.alloc(32, 8).toString("base64url");
// Long sessions: only the directory re-check window decides freshness.
const long = { absoluteSessionMs: 6 * 3600000, idleSessionMs: 6 * 3600000 };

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
function expectError(response, status, code) {
  assert.equal(response.status, status, response.body);
  assert.deepEqual(Object.keys(response.json), ["error", "code", "requestId"]);
  assert.equal(response.json.code, code, response.body);
}

test("administration is mounted over one group seam and one credential registry", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_admin_mounted_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
  const pgStore = createPostgresStore({
    connectionString: url.href,
    ssl: false,
  });
  const dir = await mkdtemp(join(tmpdir(), "atlas-admin-mounted-"));
  t.after(async () => {
    await pgStore.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
    await rm(dir, { recursive: true, force: true });
  });
  // The OIDC harness checks that the login attempt committed first.
  const state = { commits: 0 };
  const store = {
    state,
    read: (fn) => pgStore.read(fn),
    ready: () => pgStore.ready(),
    transaction: async (fn, options) => {
      const result = await pgStore.transaction(fn, options);
      state.commits++;
      return result;
    },
  };

  // Isolated OIDC transport and an in-memory directory of eligible people.
  const h = identityHarness({ input: long, store });
  const adminGroup = randomUUID();
  const people = new Map();
  const directory = {
    operationTimeoutMs: 1000,
    async ready() {
      return true;
    },
    async inspect(objectId) {
      const id = objectId.toLowerCase();
      const person = people.get(id);
      if (!person) throw new IdentityError("authentication-required");
      const groupIds = [...person.groupIds].sort(),
        verifiedAt = Date.now();
      return {
        tenantId,
        objectId: id,
        displayName: person.displayName,
        groupIds,
        eligible: true,
        complete: true,
        identityVersion: eligibilityVersion(h.config, id, groupIds),
        verifiedAt,
        expiresAt: verifiedAt + h.config.evidenceMaxAgeMs,
      };
    },
    async inspectGroup() {
      throw new IdentityError("identity-unavailable");
    },
  };
  const groupSeam = createGroupAdministratorEvidence({
    tenantId,
    groupObjectId: adminGroup,
  });
  const composed = composeManagedServices({
    services: {
      store: null,
      identity: { ...configInput, ...long },
      cursorKeys,
      apiKeyPepper,
      // The hosted MCP operator switch: this suite drives /mcp with real keys.
      mcpEnabled: true,
    },
    seams: {
      store,
      directory,
      administratorEvidence: groupSeam,
      oidcConfigurationFactory: (config) =>
        oidc.discovery(
          new URL(config.issuer),
          config.clientId,
          {
            client_secret: config.clientSecret,
            id_token_signed_response_alg: "RS256",
          },
          oidc.ClientSecretPost(config.clientSecret),
          { [oidc.customFetch]: h.transport },
        ),
    },
  });
  t.after(() => composed.close());
  assert.equal(typeof composed.dependencies.admin?.listUsers, "function");
  assert.equal(composed.dependencies.credentialRevocations, undefined);
  // Personal API keys are composed with the composition's one registry: the
  // key services, key authentication and administration share it, and no
  // second "api-key" hook can be registered.
  assert.deepEqual(composed.credentialRevocations.kinds(), ["api-key"]);
  assert.equal(composed.status.apiKeys, "configured");
  assert.equal(composed.status.mcp, "enabled");
  assert.throws(() =>
    composed.credentialRevocations.register("api-key", {
      revokeAll: async () => 0,
      countActive: async (tx, { subjectIds }) => subjectIds.map(() => 0),
    }),
  );

  // The real application and route table.
  await mkdir(join(dir, "dist"));
  await writeFile(join(dir, "dist/index.html"), "<!doctype html>");
  await writeFile(
    join(dir, "dist/.atlas-managed-build.json"),
    '{"version":1,"mode":"managed"}',
  );
  const server = await createManagedServer({
    config: { ...loadManagedConfig({}), distDir: join(dir, "dist"), port: 0 },
    dependencies: composed.dependencies,
    logger: () => {},
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => shutdownManagedServer(server, { graceMs: 100 }));
  const port = server.address().port;

  const identity = composed.dependencies.identity;
  async function signIn(person) {
    const login = await identity.beginLogin({ returnPath: "/" });
    h.controls.claims = { oid: person.objectId, sub: person.objectId };
    const attempt = h.callbackFor(login);
    const result = await identity.completeLogin({
      callbackUrl: attempt.callbackUrl,
      bindingToken: attempt.bindingToken,
    });
    person.token = result.cookies[0].value;
    person.csrf = result.cookies[1].value;
    person.id = result.actor.id;
    return person;
  }
  async function employee(displayName, groupIds = [groupId]) {
    const person = { objectId: randomUUID(), displayName };
    people.set(person.objectId, { displayName, groupIds });
    return signIn(person);
  }
  const get = (who, path) =>
    call(port, path, {
      headers: who ? { Cookie: `__Host-atlas_session=${who.token}` } : {},
    });
  function send(who, method, path, { body, ifMatch } = {}) {
    const text = body === undefined ? undefined : JSON.stringify(body);
    return call(port, path, {
      method,
      headers: {
        Cookie: `__Host-atlas_session=${who.token}`,
        Origin: ORIGIN,
        "X-CSRF-Token": who.csrf,
        ...(ifMatch ? { "If-Match": ifMatch } : {}),
        ...(text === undefined
          ? {}
          : {
              "Content-Type": "application/json",
              "Content-Length": Buffer.byteLength(text),
            }),
      },
      body: text,
    });
  }
  // A personal API key through the mounted key route (browser session,
  // Origin and CSRF), and a hosted MCP request through the composed endpoint.
  async function createKey(who, keyName) {
    const created = await send(who, "POST", "/api/v1/me/api-keys", {
      body: { name: keyName, validity: "7d" },
    });
    assert.equal(created.status, 201, created.body);
    return created.json.secret;
  }
  function mcp(secret, { cookie } = {}) {
    const text = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-11-25", capabilities: {} },
    });
    return call(port, "/mcp", {
      method: "POST",
      headers: {
        ...(secret ? { Authorization: `Bearer ${secret}` } : {}),
        ...(cookie ? { Cookie: `__Host-atlas_session=${cookie}` } : {}),
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(text),
      },
      body: text,
    });
  }
  const role = async (who) => {
    const response = await get(who, "/api/session");
    assert.equal(response.status, 200, response.body);
    validateManagedModel("Session", response.json);
    return response.json.deploymentRole;
  };
  const person = async (who, subjectId) => {
    const response = await get(who, `/api/v1/admin/users/${subjectId}`);
    assert.equal(response.status, 200, response.body);
    validateAdministrationModel("AdminUser", response.json);
    return { value: response.json, etag: response.headers.etag };
  };

  const gail = await employee("Gail Admin", [groupId, adminGroup]),
    bob = await employee("Bob"),
    carol = await employee("Carol");

  // Session v2: the read service decides the role with the shared group seam.
  assert.equal(await role(gail), "platform-administrator");
  assert.equal(await role(bob), "employee");

  // Mounted: anonymous 401, a non-administrator 404 for every request (also
  // an unsafe one with a valid CSRF token), an administrator 200.
  expectError(
    await get(null, "/api/v1/admin/users"),
    401,
    "authentication-required",
  );
  expectError(await get(bob, "/api/v1/admin/users"), 404, "not-found");
  expectError(
    await send(bob, "POST", `/api/v1/admin/users/${carol.id}/sign-out`),
    404,
    "not-found",
  );
  expectError(
    await get(bob, "/api/v1/admin/orphaned-folders"),
    404,
    "not-found",
  );
  // Unsafe administration requests still need Origin and CSRF first.
  expectError(
    await call(port, `/api/v1/admin/users/${carol.id}/sign-out`, {
      method: "POST",
      headers: { Cookie: `__Host-atlas_session=${gail.token}`, Origin: ORIGIN },
    }),
    403,
    "csrf-invalid",
  );
  const list = await get(gail, "/api/v1/admin/users");
  assert.equal(list.status, 200, list.body);
  validateAdministrationModel("AdminUserPage", list.json);
  assert.deepEqual(list.json.items.map((u) => u.displayName).sort(), [
    "Bob",
    "Carol",
    "Gail Admin",
  ]);
  assert.deepEqual(
    list.json.items.find((u) => u.id === gail.id).administrator,
    { group: true, atlas: false },
  );

  // An Atlas grant makes Bob an administrator for the session role, the
  // administration routes and root bootstrap alike (one authority).
  let bobState = await person(gail, bob.id);
  const granted = await send(
    gail,
    "PUT",
    `/api/v1/admin/users/${bob.id}/administrator`,
    { body: { granted: true }, ifMatch: bobState.etag },
  );
  assert.equal(granted.status, 200, granted.body);
  assert.deepEqual(granted.json.administrator, { group: false, atlas: true });
  assert.equal(await role(bob), "platform-administrator");
  assert.equal((await get(bob, "/api/v1/admin/users")).status, 200);
  const rootFor = (owner) => ({
    parentId: null,
    name: `Team of ${owner.displayName}`,
    accessMode: "restricted",
    owners: [{ type: "user", tenantId, objectId: owner.objectId }],
    grants: [
      {
        principal: { type: "user", tenantId, objectId: owner.objectId },
        role: "folder-owner",
      },
    ],
  });
  const root = await send(bob, "POST", "/api/v1/folders", {
    body: rootFor(bob),
  });
  assert.equal(root.status, 201, root.body);
  expectError(
    await send(carol, "POST", "/api/v1/folders", { body: rootFor(carol) }),
    403,
    "forbidden",
  );

  // Forced sign-out reaches the composition's registry, the person's real
  // keys (created through the mounted key routes and proven through the
  // composed hosted MCP endpoint) and the sessions.
  const carolKeys = [
    await createKey(carol, "one"),
    await createKey(carol, "two"),
  ];
  for (const secret of carolKeys) {
    const connected = await mcp(secret);
    assert.equal(connected.status, 200, connected.body);
    assert.equal(connected.json.result.serverInfo.name, "atlas-managed");
  }
  // A browser session never authenticates the MCP endpoint.
  const cookieOnly = await mcp(null, { cookie: carol.token });
  assert.equal(cookieOnly.status, 401, cookieOnly.body);
  assert.equal(cookieOnly.json.error.data.code, "authentication-required");
  assert.equal((await person(gail, carol.id)).value.activeApiKeys, 2);
  const signedOut = await send(
    gail,
    "POST",
    `/api/v1/admin/users/${carol.id}/sign-out`,
  );
  assert.equal(signedOut.status, 200, signedOut.body);
  assert.deepEqual(signedOut.json, { revokedSessions: 1, revokedApiKeys: 2 });
  assert.equal((await person(gail, carol.id)).value.activeApiKeys, 0);
  for (const secret of carolKeys) assert.equal((await mcp(secret)).status, 401);
  expectError(await get(carol, "/api/session"), 401, "authentication-required");

  // Suspension: revokes through the registry, refuses sign-in while the
  // directory still allows Carol; reactivation lets her back in.
  await signIn(carol);
  const laterKey = await createKey(carol, "later");
  assert.equal((await mcp(laterKey)).status, 200);
  const carolState = await person(gail, carol.id);
  assert.equal(carolState.value.activeApiKeys, 1);
  const suspended = await send(
    gail,
    "POST",
    `/api/v1/admin/users/${carol.id}/suspension`,
    { body: { reason: "Left the team" }, ifMatch: carolState.etag },
  );
  assert.equal(suspended.status, 200, suspended.body);
  assert.equal(suspended.json.status, "suspended");
  assert.equal(suspended.json.activeApiKeys, 0);
  assert.equal((await mcp(laterKey)).status, 401);
  expectError(await get(carol, "/api/session"), 401, "authentication-required");
  await assert.rejects(
    signIn(carol),
    (e) => e.code === "authentication-required",
  );
  const reactivated = await send(
    gail,
    "DELETE",
    `/api/v1/admin/users/${carol.id}/suspension`,
    { ifMatch: suspended.headers.etag },
  );
  assert.equal(reactivated.status, 200, reactivated.body);
  assert.equal(reactivated.json.status, "active");
  await signIn(carol);
  assert.equal(await role(carol), "employee");
  // Reactivation revives no key: Carol creates a new one when she needs it.
  assert.equal((await mcp(laterKey)).status, 401);
  assert.equal((await person(gail, carol.id)).value.activeApiKeys, 0);

  // Orphaned folders and recovery are mounted and gated like the rest.
  const orphans = await get(gail, "/api/v1/admin/orphaned-folders");
  assert.equal(orphans.status, 200, orphans.body);
  validateAdministrationModel("OrphanedFolderPage", orphans.json);
  const recovery = {
    reason: "Owner left",
    ticketReference: "IT-1",
    newOwnerId: carol.id,
  };
  for (const who of [carol, gail])
    expectError(
      await send(who, "POST", `/api/v1/recovery/${randomUUID()}/owner`, {
        body: recovery,
        ifMatch: `"${"a".repeat(43)}"`,
      }),
      404,
      "not-found",
    );

  // Removing the grant ends Bob's administration everywhere at once.
  bobState = await person(gail, bob.id);
  const removed = await send(
    gail,
    "PUT",
    `/api/v1/admin/users/${bob.id}/administrator`,
    { body: { granted: false }, ifMatch: bobState.etag },
  );
  assert.equal(removed.status, 200, removed.body);
  assert.equal(await role(bob), "employee");
  expectError(await get(bob, "/api/v1/admin/users"), 404, "not-found");
});
