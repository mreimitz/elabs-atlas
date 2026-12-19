import test from "node:test";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import pg from "pg";
import * as oidc from "openid-client";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import {
  failure,
  initializeResponse,
  requestPath,
} from "../../server/managed/http.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { compileRoutes } from "../../server/managed/routes/table.mjs";
import {
  adminAdapter,
  adminRoutes,
} from "../../server/managed/routes/admin.mjs";
import {
  AUDIT_EXPORT_SETTLE_MS,
  createAdminServices,
  validateAdministrationModel,
} from "../../server/managed/admin-services.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createProvisioningTokenServices } from "../../server/managed/provisioning-tokens.mjs";
import { hashProvisioningSecret } from "../../server/managed/identity-port/scim.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import {
  createAdministratorAuthority,
  createGroupAdministratorEvidence,
} from "../../server/managed/facts.mjs";
import { createCredentialRevocations } from "../../server/managed/identity.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { eligibilityVersion } from "../../server/managed/directory.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { runAdminCli } from "../admin-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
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
const cursorKeys = `it:${Buffer.alloc(32, 5).toString("base64url")}`;
// Long sessions: only the directory re-check window decides freshness.
const long = { absoluteSessionMs: 6 * 3600000, idleSessionMs: 6 * 3600000 };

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

/**
 * Serves the administration fragment alone, so one database can carry
 * adapters built over different group seams. Same rules as app.mjs: request
 * ID and security headers, body refusal and Content-Length limits, public
 * errors. The composed and mounted path is covered by
 * managed-admin-mounted.test.mjs.
 */
async function serve(t, dependencies) {
  const match = compileRoutes([adminRoutes]);
  const server = createServer(async (req, res) => {
    const requestId = initializeResponse(req, res);
    const fail = (status, code, message) =>
      failure(req, res, status, code, message, requestId);
    const path = requestPath(req.url);
    if (path === null) return fail(400, "invalid-request", "Invalid target.");
    const route = match(path, req.method);
    if (!route) return fail(401, "authentication-required", "Auth.");
    const length = req.headers["content-length"];
    const hasBody =
      req.headers["transfer-encoding"] ||
      (length !== undefined && Number(length) > 0);
    if (hasBody && !route.maxBodyBytes)
      return fail(400, "body-not-supported", "No body.");
    if (hasBody && Number(length) > route.maxBodyBytes)
      return fail(413, "request-too-large", "Request body is too large.");
    try {
      await route.handler({ req, res, requestId, dependencies });
    } catch (error) {
      if (res.headersSent) return res.destroy();
      const mapped = publicError(error);
      fail(mapped.status, mapped.code, mapped.message);
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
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
function expectError(response, status, code) {
  assert.equal(response.status, status, response.body);
  assert.deepEqual(Object.keys(response.json), ["error", "code", "requestId"]);
  assert.equal(response.json.code, code, response.body);
  assert.equal(response.headers["cache-control"], "no-store");
}

test("administration on PostgreSQL: roles, suspension, sign-out, orphaned folders and recovery", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_admin_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  assert.deepEqual(
    await migrateManaged({ connectionString: url.href, ssl: false }),
    FRESH_MIGRATION,
  );
  const pgStore = createPostgresStore({
    connectionString: url.href,
    ssl: false,
  });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const cliDir = await mkdtemp(join(tmpdir(), "atlas-admin-cli-db-"));
  t.after(async () => {
    await db.end();
    await pgStore.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
    await rm(cliDir, { recursive: true, force: true });
  });
  const store = instrument(pgStore);
  let now = Date.now();
  const clock = () => now;

  // Isolated OIDC transport (signed ID tokens) and an in-memory directory
  // that knows many people. Leavers get the directory's definitive refusal,
  // outages any other failure.
  const h = identityHarness({ input: long, store });
  const adminGroup = randomUUID();
  const people = new Map(),
    leavers = new Set(),
    outages = new Set(),
    inspected = [];
  const directory = {
    operationTimeoutMs: 1000,
    async ready() {
      return true;
    },
    async inspect(objectId) {
      const id = objectId.toLowerCase();
      inspected.push(id);
      if (outages.has(id)) throw new IdentityError("identity-unavailable");
      if (leavers.has(id) || !people.has(id))
        throw new IdentityError("authentication-required");
      const person = people.get(id),
        groupIds = [...person.groupIds].sort(),
        verifiedAt = clock();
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
    },
    clock,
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
  const identity = composed.dependencies.identity;
  const pagination = composed.dependencies.reads.pagination;

  // Credentials of a later API-key module, seen through the hook registry.
  const keys = new Map();
  const credentialRevocations = createCredentialRevocations();
  credentialRevocations.register("api-key", {
    revokeAll: async (tx, { subjectId }) => {
      const n = keys.get(subjectId) ?? 0;
      keys.set(subjectId, 0);
      return n;
    },
    countActive: async (tx, { subjectIds }) =>
      subjectIds.map((id) => keys.get(id) ?? 0),
  });
  const settings = { store, tenantId, clock };
  const build = (
    groupEvidence,
    revocations = credentialRevocations,
    extra = {},
  ) => {
    const folders = createFolderServices({
      ...settings,
      directory,
      administratorEvidence: groupEvidence,
    });
    const services = createAdminServices({
      ...settings,
      administratorEvidence: groupEvidence,
      credentialRevocations: revocations,
      ...extra,
    });
    return {
      folders,
      services,
      adapter: adminAdapter({
        adminServices: services,
        folderServices: folders,
        pagination,
        tenantId,
      }),
    };
  };
  const main = build(groupSeam);
  const port = await serve(t, { identity, admin: main.adapter });
  // No administrator group configured: only Atlas grants count.
  const noGroup = build(undefined);
  const noGroupPort = await serve(t, { identity, admin: noGroup.adapter });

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
    person.actor = result.actor;
    return person;
  }
  async function employee(displayName, groupIds = [groupId]) {
    const person = { objectId: randomUUID(), displayName };
    people.set(person.objectId, { displayName, groupIds });
    return signIn(person);
  }
  const gail = await employee("Gail Admin", [groupId, adminGroup]),
    alice = await employee("Alice"),
    bob = await employee("Bob"),
    carol = await employee("Carol"),
    dave = await employee("Dave"),
    vic = await employee("Vic"),
    leo = await employee("Leo"),
    sam = await employee("Sam");
  // A person Atlas knows only from an owner selection: no sign-in evidence.
  const una = await store.transaction((tx) =>
    tx.subjects.upsert({
      tenantId,
      objectId: randomUUID(),
      displayName: "Una",
    }),
  );
  const actorOf = async (person) =>
    (person.actor = await identity.authenticate({
      sessionToken: person.token,
    }));

  const userPath = (id) => `/api/v1/admin/users/${id}`;
  const get = (who, path, p = port) =>
    call(p, path, { headers: { Cookie: `__Host-atlas_session=${who.token}` } });
  function send(
    who,
    method,
    path,
    { body, ifMatch, headers = {}, p = port } = {},
  ) {
    const text = body === undefined ? undefined : JSON.stringify(body);
    return call(p, path, {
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
        ...headers,
      },
      body: text,
    });
  }
  const user = async (who, subjectId, p = port) => {
    const response = await get(who, userPath(subjectId), p);
    assert.equal(response.status, 200, response.body);
    validateAdministrationModel("AdminUser", response.json);
    return { value: response.json, etag: response.headers.etag };
  };
  const snapshot = async () =>
    (
      await db.query(
        "SELECT (SELECT count(*)::int FROM audit) AS audit,(SELECT count(*)::int FROM administrator_grants) AS grants,(SELECT count(*)::int FROM sessions WHERE revoked_at IS NOT NULL) AS revoked,(SELECT count(*)::int FROM sessions) AS sessions,(SELECT sum(admin_version)::text FROM subjects) AS versions,(SELECT count(*)::int FROM event_outbox) AS events,(SELECT epoch::text FROM policy_state) AS epoch,(SELECT count(*)::int FROM folder_owners) AS owners,(SELECT count(*)::int FROM folder_grants) AS folderGrants",
      )
    ).rows[0];
  const auditsFor = async (resourceId) =>
    (
      await db.query(
        "SELECT actor_id,action,resource_version::text AS version,details FROM audit WHERE resource_id=$1 ORDER BY created_at,id",
        [resourceId],
      )
    ).rows;

  // Team folders for the orphan cases, created before anyone leaves.
  async function folder(folderName, owners, options = {}) {
    const { parentId = null, accessMode = "restricted", ownerGroup } = options;
    return store.transaction(
      async (tx) => {
        const f = await tx.folders.create({
          parentId,
          name: folderName,
          accessMode,
          ownerIds: owners.map((o) => o.actor.id),
          audit: {
            actorId: owners[0].actor.id,
            action: "fixture.folder",
            requestId: randomUUID(),
          },
        });
        for (const o of owners)
          await tx.grants.add({
            folderId: f.id,
            tenantId,
            principalType: "user",
            objectId: o.actor.objectId,
            role: "folder-owner",
          });
        if (ownerGroup)
          await tx.grants.add({
            folderId: f.id,
            tenantId,
            principalType: "group",
            objectId: ownerGroup,
            role: "folder-owner",
          });
        return f;
      },
      { policyMutation: true },
    );
  }
  const leoTeam = await folder("Leo's team", [leo]),
    leoChild = await folder("Leo's notes", [leo], {
      parentId: leoTeam.id,
      accessMode: "inherited",
    }),
    carolTeam = await folder("Carol's team", [carol]),
    carolArchive = await folder("Carol's archive", [carol]),
    aliceTeam = await folder("Alice's team", [alice]),
    aliceChild = await folder("Inherited from Alice", [leo], {
      parentId: aliceTeam.id,
      accessMode: "inherited",
    }),
    grouped = await folder("Owner group", [leo], {
      ownerGroup: randomUUID(),
    }),
    shared = await folder("Shared ownership", [leo, alice]);
  // GitHub #16: a team folder of Leo's in the Trash is no orphan.
  const leoBinned = await folder("Leo's binned", [leo]);
  await store.transaction(
    (tx) =>
      tx.folders.trash({
        rootId: leoBinned.id,
        ids: [leoBinned.id],
        actorId: leo.actor.id,
        audit: {
          actorId: leo.actor.id,
          action: "folder.delete",
          requestId: randomUUID(),
        },
      }),
    { policyMutation: true },
  );
  const leoPersonal = await main.folders.ensurePersonalRoot({
    actor: await actorOf(leo),
    requestId: randomUUID(),
  });
  const leoPrivate = await folder("Leo private", [leo], {
    parentId: leoPersonal.value.id,
    accessMode: "inherited",
  });
  await store.transaction((tx) =>
    tx.documents.createWithRevision({
      folderId: leoTeam.id,
      ownerId: leo.actor.id,
      title: "Confidential roadmap",
      kind: "diagram",
      visibility: "shared",
      revision: {
        sourceBytes: Buffer.from("title: Confidential roadmap\nnodes: []\n"),
        actorId: leo.actor.id,
        valid: true,
        schemaVersion: "1",
        rendererVersion: "fixture",
      },
      audit: {
        actorId: leo.actor.id,
        action: "fixture.document",
        requestId: randomUUID(),
      },
    }),
  );
  // Refresh every session's evidence at the suite clock.
  for (const p of [gail, alice, bob, carol, dave, vic, sam]) await actorOf(p);

  const every = (subjectId, folderId) => [
    ["GET", "/api/v1/admin/users"],
    ["GET", userPath(subjectId)],
    ["POST", `${userPath(subjectId)}/suspension`, { reason: "x" }, true],
    ["DELETE", `${userPath(subjectId)}/suspension`, undefined, true],
    ["POST", `${userPath(subjectId)}/sign-out`],
    ["PUT", `${userPath(subjectId)}/administrator`, { granted: true }, true],
    ["GET", "/api/v1/admin/orphaned-folders"],
    [
      "POST",
      `/api/v1/recovery/${folderId}/owner`,
      { reason: "r", ticketReference: "t", newOwnerId: subjectId },
      true,
    ],
  ];

  await t.test(
    "non-administrators get the unknown-person 404 on every endpoint and nothing is written",
    async () => {
      const unknown = await get(gail, userPath(randomUUID()));
      expectError(unknown, 404, "not-found");
      const before = await snapshot();
      const { etag } = await user(gail, alice.actor.id);
      for (const target of [alice.actor.id, randomUUID(), "not-a-uuid"])
        for (const [method, path, body, needsTag] of every(
          target,
          leoTeam.id,
        )) {
          for (const variant of [
            { ifMatch: needsTag ? etag : undefined },
            { ifMatch: needsTag ? `"${"z".repeat(43)}"` : undefined },
            {},
          ]) {
            const response =
              method === "GET"
                ? await get(sam, `${path}?limit=0&unknown=1`)
                : await send(sam, method, path, { body, ...variant });
            expectError(response, 404, "not-found");
            assert.equal(response.json.error, unknown.json.error);
            assert.equal(response.headers.etag, undefined);
          }
        }
      assert.deepEqual(await snapshot(), before);
    },
  );

  await t.test(
    "people pages: stored evidence only, count-safe with limit=1, cursors sealed and bound",
    async () => {
      const all = (
        await db.query(
          "SELECT id FROM subjects WHERE tenant_id=$1 ORDER BY id",
          [tenantId],
        )
      ).rows.map((r) => r.id);
      // DG-507: Alice has an account of Atlas's own sign-in (the identity
      // engine's user, whose ID is her object ID); nobody else here does.
      await db.query(
        `INSERT INTO auth."user" (id,name,email,"emailVerified") VALUES ($1,'Alice','alice@example.test',true)`,
        [alice.objectId],
      );
      inspected.length = 0;
      const seen = [];
      let cursor = null,
        pages = 0;
      do {
        const response = await get(
          gail,
          `/api/v1/admin/users?limit=1${cursor ? `&cursor=${cursor}` : ""}`,
        );
        assert.equal(response.status, 200, response.body);
        validateAdministrationModel("AdminUserPage", response.json);
        assert.ok(response.json.items.length <= 1);
        seen.push(...response.json.items);
        cursor = response.json.nextCursor;
        pages++;
      } while (cursor);
      assert.deepEqual(
        seen.map((u) => u.id),
        all,
      );
      // One directory check per request (the caller's own session), none
      // per listed person.
      assert.ok(inspected.every((id) => id === gail.objectId));
      assert.equal(inspected.length, pages);
      const byId = new Map(seen.map((u) => [u.id, u]));
      assert.deepEqual(byId.get(gail.actor.id).administrator, {
        group: true,
        atlas: false,
      });
      assert.deepEqual(byId.get(alice.actor.id).administrator, {
        group: false,
        atlas: false,
      });
      assert.equal(byId.get(alice.actor.id).eligibility, "eligible");
      assert.equal(byId.get(alice.actor.id).activeSessions, 1);
      assert.match(byId.get(alice.actor.id).lastSignInAt, /^\d{4}-/);
      assert.equal(byId.get(una.id).eligibility, "unknown");
      assert.equal(byId.get(una.id).lastSignInAt, null);
      assert.equal(byId.get(una.id).activeSessions, 0);
      assert.equal(byId.get(una.id).activeApiKeys, 0);
      // DG-507: the address where Atlas stores it, null otherwise.
      assert.equal(byId.get(alice.actor.id).email, "alice@example.test");
      assert.equal(byId.get(bob.actor.id).email, null);
      assert.equal(byId.get(una.id).email, null);
      // A stored address outside the contract's 3–254 characters is unknown,
      // never a list that fails its own validation.
      await db.query(`UPDATE auth."user" SET email=$2 WHERE id=$1`, [
        alice.objectId,
        `${"a".repeat(250)}@example.test`,
      ]);
      const { value: long } = await user(gail, alice.actor.id);
      assert.equal(long.email, null);
      await db.query(`DELETE FROM auth."user" WHERE id=$1`, [alice.objectId]);
      // Nothing about folders, documents or content.
      assert.doesNotMatch(JSON.stringify(seen), /team|roadmap|Confidential/i);
      const suspended = await get(gail, "/api/v1/admin/users?status=suspended");
      assert.deepEqual(suspended.json, { items: [], nextCursor: null });
      const first = await get(
        gail,
        "/api/v1/admin/users?limit=1&status=active",
      );
      for (const path of [
        `/api/v1/admin/users?limit=1&status=all&cursor=${first.json.nextCursor}`,
        `/api/v1/admin/users?limit=2&status=active&cursor=${first.json.nextCursor}`,
        `/api/v1/admin/users?limit=1&status=active&cursor=${first.json.nextCursor.slice(0, -4)}AAAA`,
      ])
        expectError(await get(gail, path), 400, "invalid-cursor");
      return first.json.nextCursor;
    },
  );

  await t.test(
    "granting and removing the Atlas role, with group and Atlas administrators",
    async () => {
      const before = await snapshot();
      const target = await user(gail, alice.actor.id);
      assert.equal(target.value.version, "1");
      const granted = await send(
        gail,
        "PUT",
        `${userPath(alice.actor.id)}/administrator`,
        { body: { granted: true }, ifMatch: target.etag },
      );
      assert.equal(granted.status, 200, granted.body);
      assert.deepEqual(granted.json.administrator, {
        group: false,
        atlas: true,
      });
      assert.equal(granted.json.version, "2");
      assert.notEqual(granted.headers.etag, target.etag);
      const after = await snapshot();
      assert.equal(after.audit, before.audit + 1);
      assert.equal(after.grants, before.grants + 1);
      assert.equal(BigInt(after.epoch), BigInt(before.epoch) + 1n);
      const [audit] = (await auditsFor(alice.actor.id)).filter(
        (a) => a.action === "admin.role.grant",
      );
      assert.equal(audit.actor_id, gail.actor.id);
      assert.equal(audit.version, "2");
      assert.equal(audit.details.authority, "administrator");
      const grant = (
        await db.query(
          "SELECT granted_by,granted_via,revoked_at FROM administrator_grants WHERE subject_id=$1",
          [alice.actor.id],
        )
      ).rows;
      assert.deepEqual(grant, [
        {
          granted_by: gail.actor.id,
          granted_via: "administrator",
          revoked_at: null,
        },
      ]);
      // A replayed request with the old ETag is stale; the same state again
      // with the current ETag changes nothing and writes no audit row.
      expectError(
        await send(gail, "PUT", `${userPath(alice.actor.id)}/administrator`, {
          body: { granted: true },
          ifMatch: target.etag,
        }),
        412,
        "precondition-failed",
      );
      const again = await send(
        gail,
        "PUT",
        `${userPath(alice.actor.id)}/administrator`,
        { body: { granted: true }, ifMatch: granted.headers.etag },
      );
      assert.equal(again.status, 200);
      assert.equal(again.headers.etag, granted.headers.etag);
      assert.equal(again.json.version, "2");
      assert.equal((await snapshot()).audit, after.audit);
      // Session v2 reports the role from the group or the Atlas grant.
      const reads = createManagedReadServices({
        ...settings,
        administratorEvidence: groupSeam,
      });
      const plainReads = createManagedReadServices(settings);
      for (const [who, role, plainRole] of [
        [gail, "platform-administrator", "employee"],
        [alice, "platform-administrator", "platform-administrator"],
        [bob, "employee", "employee"],
      ]) {
        const actor = await actorOf(who);
        const session = await reads.session({ actor });
        validateManagedModel("Session", session);
        assert.equal(session.deploymentRole, role, who.displayName);
        assert.equal(
          (await plainReads.session({ actor, deploymentRole: "employee" }))
            .deploymentRole,
          plainRole,
        );
        await assert.rejects(
          plainReads.session({
            actor,
            deploymentRole: "platform-administrator",
          }),
          (e) => e.code === "invalid-input",
        );
      }
      // The Atlas administrator can administer; Bob cannot.
      assert.equal((await get(alice, "/api/v1/admin/users")).status, 200);
      expectError(await get(bob, "/api/v1/admin/users"), 404, "not-found");
      // An Atlas grant is administrator evidence for root bootstrap too
      // (G-RESTRICTED-ADMIN), audited with the grant as authority; Bob
      // (neither group nor grant) is refused before any write.
      const rootInput = {
        parentId: null,
        name: "Bootstrapped team",
        accessMode: "restricted",
        owners: [{ type: "user", tenantId, objectId: bob.objectId }],
        grants: [
          {
            principal: { type: "user", tenantId, objectId: bob.objectId },
            role: "folder-owner",
          },
        ],
      };
      const bootstrapped = await main.folders.create({
        actor: await actorOf(alice),
        input: rootInput,
        requestId: randomUUID(),
      });
      const [bootstrap] = await auditsFor(bootstrapped.value.id);
      assert.equal(bootstrap.action, "admin.folder.root.create");
      assert.equal(bootstrap.actor_id, alice.actor.id);
      assert.deepEqual(bootstrap.details, { authority: "atlas-grant" });
      const beforeRefusal = await snapshot();
      await assert.rejects(
        main.folders.create({
          actor: await actorOf(bob),
          input: rootInput,
          requestId: randomUUID(),
        }),
        (e) => e.code === "forbidden",
      );
      assert.deepEqual(await snapshot(), beforeRefusal);
      // Refused rules write nothing.
      const refused = await snapshot();
      const self = await user(gail, gail.actor.id);
      expectError(
        await send(gail, "PUT", `${userPath(gail.actor.id)}/administrator`, {
          body: { granted: true },
          ifMatch: self.etag,
        }),
        409,
        "conflict",
      );
      expectError(
        await send(alice, "PUT", `${userPath(gail.actor.id)}/administrator`, {
          body: { granted: false },
          ifMatch: self.etag,
        }),
        409,
        "conflict",
      );
      const unknown = await user(gail, una.id);
      expectError(
        await send(gail, "PUT", `${userPath(una.id)}/administrator`, {
          body: { granted: true },
          ifMatch: unknown.etag,
        }),
        409,
        "conflict",
      );
      expectError(
        await send(gail, "PUT", `${userPath(bob.actor.id)}/administrator`, {
          body: { granted: true },
        }),
        428,
        "precondition-required",
      );
      expectError(
        await send(gail, "PUT", `${userPath(bob.actor.id)}/administrator`, {
          body: { granted: true },
          ifMatch: "*",
        }),
        400,
        "invalid-request",
      );
      expectError(
        await send(gail, "PUT", `${userPath(bob.actor.id)}/administrator`, {
          body: { granted: "yes" },
          ifMatch: (await user(gail, bob.actor.id)).etag,
        }),
        400,
        "invalid-request",
      );
      // Removing a grant that does not exist changes nothing.
      const plain = await user(gail, bob.actor.id);
      const none = await send(
        gail,
        "PUT",
        `${userPath(bob.actor.id)}/administrator`,
        { body: { granted: false }, ifMatch: plain.etag },
      );
      assert.equal(none.status, 200);
      assert.equal(none.headers.etag, plain.etag);
      assert.deepEqual(await snapshot(), refused);
    },
  );

  await t.test(
    "without an administrator group the last effective administrator stays",
    async () => {
      // Gail's group authority does not exist in this configuration.
      expectError(
        await get(gail, "/api/v1/admin/users", noGroupPort),
        404,
        "not-found",
      );
      const before = await snapshot();
      const self = await user(alice, alice.actor.id, noGroupPort);
      expectError(
        await send(alice, "PUT", `${userPath(alice.actor.id)}/administrator`, {
          body: { granted: false },
          ifMatch: self.etag,
          p: noGroupPort,
        }),
        409,
        "conflict",
      );
      assert.deepEqual(await snapshot(), before);
      const target = await user(alice, bob.actor.id, noGroupPort);
      const granted = await send(
        alice,
        "PUT",
        `${userPath(bob.actor.id)}/administrator`,
        { body: { granted: true }, ifMatch: target.etag, p: noGroupPort },
      );
      assert.equal(granted.status, 200, granted.body);
      // Now Alice may step down; then Bob is the last one.
      const stepDown = await send(
        alice,
        "PUT",
        `${userPath(alice.actor.id)}/administrator`,
        { body: { granted: false }, ifMatch: self.etag, p: noGroupPort },
      );
      assert.equal(stepDown.status, 200, stepDown.body);
      assert.equal(stepDown.json.administrator.atlas, false);
      expectError(
        await get(alice, "/api/v1/admin/users", noGroupPort),
        404,
        "not-found",
      );
      const bobSelf = await user(bob, bob.actor.id, noGroupPort);
      expectError(
        await send(bob, "PUT", `${userPath(bob.actor.id)}/administrator`, {
          body: { granted: false },
          ifMatch: bobSelf.etag,
          p: noGroupPort,
        }),
        409,
        "conflict",
      );
      // Bob restores Alice; the history keeps every grant and revocation.
      const back = await send(
        bob,
        "PUT",
        `${userPath(alice.actor.id)}/administrator`,
        {
          body: { granted: true },
          ifMatch: stepDown.headers.etag,
          p: noGroupPort,
        },
      );
      assert.equal(back.status, 200, back.body);
      assert.deepEqual(
        (
          await db.query(
            "SELECT granted_by,revoked_by FROM administrator_grants WHERE subject_id=$1 ORDER BY granted_at,id",
            [alice.actor.id],
          )
        ).rows,
        [
          { granted_by: gail.actor.id, revoked_by: alice.actor.id },
          { granted_by: bob.actor.id, revoked_by: null },
        ],
      );
      assert.deepEqual(
        (await auditsFor(alice.actor.id))
          .filter((a) => a.action.startsWith("admin.role."))
          .map((a) => [a.action, a.version]),
        [
          ["admin.role.grant", "2"],
          ["admin.role.revoke", "3"],
          ["admin.role.grant", "4"],
        ],
      );
    },
  );

  await t.test(
    "suspension ends sessions and API keys and blocks sign-in and authentication",
    async () => {
      await signIn(vic);
      await signIn(vic);
      keys.set(vic.actor.id, 2);
      const target = await user(gail, vic.actor.id);
      assert.equal(target.value.activeSessions, 3);
      assert.equal(target.value.activeApiKeys, 2);
      const before = await snapshot();
      // Refused first: oneself, a stale ETag, a reason that is too long.
      const self = await user(gail, gail.actor.id);
      expectError(
        await send(gail, "POST", `${userPath(gail.actor.id)}/suspension`, {
          body: { reason: "Testing" },
          ifMatch: self.etag,
        }),
        409,
        "conflict",
      );
      expectError(
        await send(gail, "POST", `${userPath(vic.actor.id)}/suspension`, {
          body: { reason: "Testing" },
          ifMatch: `"${"q".repeat(43)}"`,
        }),
        412,
        "precondition-failed",
      );
      expectError(
        await send(gail, "POST", `${userPath(vic.actor.id)}/suspension`, {
          body: { reason: "x".repeat(501) },
          ifMatch: target.etag,
        }),
        400,
        "invalid-request",
      );
      // A failing credential hook rolls the whole suspension back.
      const failing = createCredentialRevocations();
      failing.register("api-key", {
        revokeAll: async () => {
          throw new Error("key store down");
        },
        countActive: async (tx, { subjectIds }) => subjectIds.map(() => 0),
      });
      const broken = build(groupSeam, failing);
      await assert.rejects(
        broken.services.suspend({
          actor: await actorOf(gail),
          subjectId: vic.actor.id,
          input: { reason: "Testing" },
          ifMatch: target.etag,
          requestId: randomUUID(),
        }),
      );
      assert.deepEqual(await snapshot(), before);
      const response = await send(
        gail,
        "POST",
        `${userPath(vic.actor.id)}/suspension`,
        { body: { reason: "Account under review" }, ifMatch: target.etag },
      );
      assert.equal(response.status, 200, response.body);
      validateAdministrationModel("AdminUser", response.json);
      assert.equal(response.json.status, "suspended");
      assert.match(response.json.suspendedAt, /^\d{4}-/);
      assert.equal(response.json.activeSessions, 0);
      assert.equal(response.json.activeApiKeys, 0);
      assert.equal(response.json.version, "2");
      assert.equal(response.json.eligibility, "eligible");
      const after = await snapshot();
      assert.equal(after.audit, before.audit + 1);
      assert.equal(after.revoked, before.revoked + 3);
      assert.equal(BigInt(after.epoch), BigInt(before.epoch) + 1n);
      assert.equal(after.events, before.events + 1);
      const [audit] = (await auditsFor(vic.actor.id)).filter(
        (a) => a.action === "admin.user.suspend",
      );
      assert.equal(audit.actor_id, gail.actor.id);
      assert.deepEqual(audit.details, {
        reason: "Account under review",
        revokedSessions: 3,
        revokedApiKeys: 2,
      });
      const event = (
        await db.query(
          "SELECT type FROM event_outbox WHERE resource_id=$1 ORDER BY sequence DESC LIMIT 1",
          [vic.actor.id],
        )
      ).rows[0];
      assert.equal(event.type, "access.revoked");
      const row = (
        await db.query(
          "SELECT suspended_by,suspension_reason FROM subjects WHERE id=$1",
          [vic.actor.id],
        )
      ).rows[0];
      assert.deepEqual(row, {
        suspended_by: gail.actor.id,
        suspension_reason: "Account under review",
      });
      // The old session is gone and a new sign-in is refused, while the
      // directory still allows Vic.
      await assert.rejects(
        identity.authenticate({ sessionToken: vic.token }),
        (e) => e.code === "authentication-required",
      );
      const sessions = (
        await db.query(
          "SELECT count(*)::int AS n FROM sessions WHERE subject_id=$1",
          [vic.actor.id],
        )
      ).rows[0].n;
      await assert.rejects(
        signIn(vic),
        (e) => e.code === "authentication-required",
      );
      assert.equal(
        (
          await db.query(
            "SELECT count(*)::int AS n FROM sessions WHERE subject_id=$1",
            [vic.actor.id],
          )
        ).rows[0].n,
        sessions,
      );
      // Even a direct insert of a session for a suspended person fails.
      await assert.rejects(
        db.query(
          "INSERT INTO sessions(id,subject_id,token_hash,csrf_hash,absolute_expires_at,idle_expires_at) VALUES($1,$2,$3,$3,clock_timestamp()+interval '1 hour',clock_timestamp()+interval '1 hour')",
          [randomUUID(), vic.actor.id, "f".repeat(64)],
        ),
        (e) => e.code === "23514",
      );
      // Already suspended: conflict, nothing written.
      const current = await user(gail, vic.actor.id);
      const mid = await snapshot();
      expectError(
        await send(gail, "POST", `${userPath(vic.actor.id)}/suspension`, {
          body: { reason: "Again" },
          ifMatch: current.etag,
        }),
        409,
        "conflict",
      );
      expectError(
        await send(gail, "PUT", `${userPath(vic.actor.id)}/administrator`, {
          body: { granted: true },
          ifMatch: current.etag,
        }),
        409,
        "conflict",
      );
      assert.deepEqual(await snapshot(), mid);
      const listed = await get(gail, "/api/v1/admin/users?status=suspended");
      assert.deepEqual(
        listed.json.items.map((u) => u.id),
        [vic.actor.id],
      );
      // A suspended Atlas administrator is no administrator, but keeps the
      // grant for when the suspension is lifted.
      const aliceBefore = await user(gail, alice.actor.id);
      const suspendAlice = await send(
        gail,
        "POST",
        `${userPath(alice.actor.id)}/suspension`,
        { body: { reason: "Leave of absence" }, ifMatch: aliceBefore.etag },
      );
      assert.equal(suspendAlice.status, 200, suspendAlice.body);
      assert.deepEqual(suspendAlice.json.administrator, {
        group: false,
        atlas: true,
      });
      const authority = createAdministratorAuthority({ tenantId });
      assert.equal(
        await pgStore.read((tx) =>
          authority.evidence(tx, { actor: alice.actor, now: clock() }),
        ),
        null,
      );
      await assert.rejects(
        get(alice, "/api/v1/admin/users").then((r) => {
          if (r.status !== 200)
            throw Object.assign(new Error(), { code: r.json.code });
        }),
        (e) => e.code === "authentication-required",
      );
      const lift = await send(
        gail,
        "DELETE",
        `${userPath(alice.actor.id)}/suspension`,
        { ifMatch: suspendAlice.headers.etag },
      );
      assert.equal(lift.status, 200, lift.body);
      await signIn(alice);
      assert.equal((await get(alice, "/api/v1/admin/users")).status, 200);
    },
  );

  await t.test(
    "lifting a suspension lets the person sign in again",
    async () => {
      const before = await snapshot();
      const current = await user(gail, vic.actor.id);
      expectError(
        await send(gail, "DELETE", `${userPath(vic.actor.id)}/suspension`, {}),
        428,
        "precondition-required",
      );
      expectError(
        await send(gail, "DELETE", `${userPath(vic.actor.id)}/suspension`, {
          ifMatch: current.etag,
          body: {},
        }),
        400,
        "body-not-supported",
      );
      assert.deepEqual(await snapshot(), before);
      const lifted = await send(
        gail,
        "DELETE",
        `${userPath(vic.actor.id)}/suspension`,
        { ifMatch: current.etag },
      );
      assert.equal(lifted.status, 200, lifted.body);
      assert.equal(lifted.json.status, "active");
      assert.equal(lifted.json.suspendedAt, null);
      assert.equal(lifted.json.version, "3");
      const [audit] = (await auditsFor(vic.actor.id)).filter(
        (a) => a.action === "admin.user.unsuspend",
      );
      assert.equal(audit.version, "3");
      assert.deepEqual(
        (
          await db.query(
            "SELECT suspended_at,suspended_by,suspension_reason FROM subjects WHERE id=$1",
            [vic.actor.id],
          )
        ).rows[0],
        { suspended_at: null, suspended_by: null, suspension_reason: null },
      );
      await signIn(vic);
      assert.equal((await actorOf(vic)).id, vic.actor.id);
      expectError(
        await send(gail, "DELETE", `${userPath(vic.actor.id)}/suspension`, {
          ifMatch: lifted.headers.etag,
        }),
        409,
        "conflict",
      );
    },
  );

  await t.test(
    "forced sign-out revokes sessions and keys without suspending",
    async () => {
      await signIn(bob);
      keys.set(bob.actor.id, 1);
      const active = (
        await db.query(
          "SELECT count(*)::int AS n FROM sessions WHERE subject_id=$1 AND revoked_at IS NULL",
          [bob.actor.id],
        )
      ).rows[0].n;
      const before = await snapshot();
      expectError(
        await send(gail, "POST", `${userPath(bob.actor.id)}/sign-out`, {
          ifMatch: (await user(gail, bob.actor.id)).etag,
        }),
        400,
        "invalid-request",
      );
      assert.deepEqual(await snapshot(), before);
      const response = await send(
        gail,
        "POST",
        `${userPath(bob.actor.id)}/sign-out`,
      );
      assert.equal(response.status, 200, response.body);
      assert.deepEqual(response.json, {
        revokedSessions: active,
        revokedApiKeys: 1,
      });
      assert.equal(response.headers.etag, undefined);
      const [audit] = (await auditsFor(bob.actor.id)).filter(
        (a) => a.action === "admin.user.sign-out",
      );
      assert.equal(audit.actor_id, gail.actor.id);
      assert.equal(audit.version, null);
      assert.deepEqual(audit.details, {
        revokedSessions: active,
        revokedApiKeys: 1,
      });
      await assert.rejects(
        identity.authenticate({ sessionToken: bob.token }),
        (e) => e.code === "authentication-required",
      );
      const state = await user(gail, bob.actor.id);
      assert.equal(state.value.status, "active");
      assert.equal(state.value.activeSessions, 0);
      await signIn(bob);
      assert.equal((await actorOf(bob)).id, bob.actor.id);
    },
  );

  await t.test(
    "operator bootstrap CLI grants and revokes with a reviewed plan, audited as an operator action",
    async () => {
      const { clientSecret: _secret, ...identityFile } = configInput;
      await writeFile(
        join(cliDir, "identity.json"),
        JSON.stringify({ ...identityFile, ...long }),
      );
      const env = {
        ATLAS_ADMIN_DATABASE_URL: url.href,
        ATLAS_ADMIN_DATABASE_TLS: "disable",
        ATLAS_ADMIN_IDENTITY_CONFIG: "identity.json",
        ATLAS_ADMIN_CLIENT_SECRET: "test-only-secret",
        ATLAS_ADMIN_SESSION_TOKEN: sam.token,
      };
      const deps = {
        // The suite's store stays open; the CLI closes only its wrapper.
        createStore: () => ({ ...store, close: async () => {} }),
        createIdentity: () => ({
          authenticate: (input) => identity.authenticate(input),
        }),
        createAdminServices: (config) =>
          createAdminServices({ ...config, clock }),
      };
      const args = (granted, extra = []) => [
        "--actor",
        sam.actor.id,
        "--object-id",
        dave.objectId,
        granted ? "--grant" : "--revoke",
        "--reason",
        "Bootstrap first administrator",
        "--ticket",
        "OPS-42",
        ...extra,
      ];
      const before = await snapshot();
      const preview = await runAdminCli({
        argv: args(true),
        env,
        cwd: cliDir,
        deps,
      });
      assert.equal(preview.mode, "preview");
      assert.equal(preview.plan.effect, "grant");
      assert.equal(preview.plan.target.subjectId, dave.actor.id);
      assert.equal(preview.plan.operatorId, sam.actor.id);
      assert.match(preview.planDigest, /^sha256:[a-f0-9]{64}$/);
      const unchanged = await snapshot();
      assert.deepEqual(
        { ...unchanged, sessions: before.sessions },
        { ...before },
      );
      await assert.rejects(
        runAdminCli({
          argv: args(true, [
            "--apply",
            "--expect-plan",
            `sha256:${"0".repeat(64)}`,
          ]),
          env,
          cwd: cliDir,
          deps,
        }),
        (e) => e.code === "plan-changed",
      );
      const applied = await runAdminCli({
        argv: args(true, ["--apply", "--expect-plan", preview.planDigest]),
        env,
        cwd: cliDir,
        deps,
      });
      assert.equal(applied.applied, true);
      const [audit] = (await auditsFor(dave.actor.id)).filter((a) =>
        a.action.startsWith("operator."),
      );
      assert.equal(audit.action, "operator.role.grant");
      assert.equal(audit.actor_id, sam.actor.id);
      assert.equal(audit.details.authority, "operator");
      assert.equal(audit.details.ticketReference, "OPS-42");
      assert.equal(audit.details.planDigest, preview.planDigest);
      assert.deepEqual(
        (
          await db.query(
            "SELECT granted_by,granted_via FROM administrator_grants WHERE subject_id=$1 AND revoked_at IS NULL",
            [dave.actor.id],
          )
        ).rows,
        [{ granted_by: sam.actor.id, granted_via: "operator" }],
      );
      assert.equal(
        (await user(gail, dave.actor.id)).value.administrator.atlas,
        true,
      );
      // The reviewed plan no longer matches once applied.
      await assert.rejects(
        runAdminCli({
          argv: args(true, ["--apply", "--expect-plan", preview.planDigest]),
          env,
          cwd: cliDir,
          deps,
        }),
        (e) => e.code === "plan-changed",
      );
      const revoke = await runAdminCli({
        argv: args(false),
        env,
        cwd: cliDir,
        deps,
      });
      assert.equal(revoke.plan.effect, "revoke");
      await runAdminCli({
        argv: args(false, ["--apply", "--expect-plan", revoke.planDigest]),
        env,
        cwd: cliDir,
        deps,
      });
      assert.equal(
        (await user(gail, dave.actor.id)).value.administrator.atlas,
        false,
      );
      await assert.rejects(
        runAdminCli({
          argv: args(true).map((a) => (a === dave.objectId ? randomUUID() : a)),
          env,
          cwd: cliDir,
          deps,
        }),
        (e) => e.code === "subject-unknown",
      );
    },
  );

  await t.test(
    "orphaned folders: team folders whose owners left or are suspended, metadata only, never Personal areas",
    async () => {
      // Leo leaves: the directory refuses him at his next request.
      leavers.add(leo.objectId);
      await assert.rejects(
        identity.authenticate({ sessionToken: leo.token }),
        (e) => e.code === "authentication-required",
      );
      // Gail suspends Carol; the directory still allows her.
      const carolState = await user(gail, carol.actor.id);
      assert.equal(
        (
          await send(gail, "POST", `${userPath(carol.actor.id)}/suspension`, {
            body: { reason: "Left the team" },
            ifMatch: carolState.etag,
          })
        ).status,
        200,
      );
      assert.equal(
        (await user(gail, leo.actor.id)).value.eligibility,
        "ineligible",
      );
      // Separation of duties: Carol's folders are orphaned only by Gail's own
      // suspension, so Alice (an Atlas administrator) sees them and Gail
      // does not.
      const lists = {
        gail: [leoTeam.id, leoChild.id].sort(),
        alice: [leoTeam.id, leoChild.id, carolTeam.id, carolArchive.id].sort(),
      };
      inspected.length = 0;
      const page = await get(gail, "/api/v1/admin/orphaned-folders");
      assert.equal(page.status, 200, page.body);
      validateAdministrationModel("OrphanedFolderPage", page.json);
      assert.deepEqual(
        page.json.items.map((f) => f.id),
        lists.gail,
      );
      assert.equal(page.json.nextCursor, null);
      // Stored evidence only: one directory check for Gail's own session.
      assert.deepEqual(inspected, [gail.objectId]);
      inspected.length = 0;
      const alicePage = await get(alice, "/api/v1/admin/orphaned-folders");
      assert.equal(alicePage.status, 200, alicePage.body);
      validateAdministrationModel("OrphanedFolderPage", alicePage.json);
      assert.deepEqual(
        alicePage.json.items.map((f) => f.id),
        lists.alice,
      );
      assert.equal(alicePage.json.nextCursor, null);
      assert.ok(
        inspected.every((id) => id === alice.objectId),
        JSON.stringify(inspected),
      );
      const byId = new Map(alicePage.json.items.map((f) => [f.id, f]));
      assert.deepEqual(Object.keys(byId.get(leoTeam.id)).sort(), [
        "etag",
        "formerOwners",
        "id",
        "name",
      ]);
      assert.equal(byId.get(leoTeam.id).name, "Leo's team");
      assert.deepEqual(byId.get(leoTeam.id).formerOwners, [
        { displayName: "Leo" },
      ]);
      assert.deepEqual(byId.get(carolTeam.id).formerOwners, [
        { displayName: "Carol" },
      ]);
      // Both administrators get the same item for the same folder.
      assert.deepEqual(
        page.json.items,
        alicePage.json.items.filter((f) => lists.gail.includes(f.id)),
      );
      assert.doesNotMatch(
        page.body + alicePage.body,
        /Confidential|roadmap|nodes/,
      );
      for (const id of [
        aliceTeam.id,
        aliceChild.id,
        grouped.id,
        shared.id,
        leoPersonal.value.id,
        leoPrivate.id,
        leoBinned.id,
      ])
        assert.ok(!byId.has(id), id);
      // Count-safe paging: limit=1 walks the same items, the last page ends.
      for (const [who, expected] of [
        [gail, lists.gail],
        [alice, lists.alice],
      ]) {
        const walked = [];
        let cursor = null;
        do {
          const next = await get(
            who,
            `/api/v1/admin/orphaned-folders?limit=1${cursor ? `&cursor=${cursor}` : ""}`,
          );
          assert.equal(next.status, 200, next.body);
          assert.ok(next.json.items.length <= 1);
          walked.push(...next.json.items.map((f) => f.id));
          cursor = next.json.nextCursor;
        } while (cursor);
        assert.deepEqual(walked, expected, who.displayName);
      }
      expectError(
        await get(sam, "/api/v1/admin/orphaned-folders"),
        404,
        "not-found",
      );
    },
  );

  await t.test(
    "recovery through the HTTP operation hands a team folder to an eligible colleague",
    async () => {
      const orphans = new Map(
        (await get(gail, "/api/v1/admin/orphaned-folders")).json.items.map(
          (f) => [f.id, f],
        ),
      );
      const recover = (folderId, body, ifMatch, who = gail) =>
        send(who, "POST", `/api/v1/recovery/${folderId}/owner`, {
          body,
          ifMatch,
        });
      const request = (newOwnerId) => ({
        reason: "Owner left the company",
        ticketReference: "OPS-77",
        newOwnerId,
      });
      const before = await snapshot();
      // Refusals write nothing: oneself, a suspended assignee, a stale ETag,
      // a Personal area, a missing If-Match, a non-administrator.
      expectError(
        await recover(
          leoTeam.id,
          request(gail.actor.id),
          orphans.get(leoTeam.id).etag,
        ),
        409,
        "conflict",
      );
      expectError(
        await recover(
          leoTeam.id,
          request(carol.actor.id),
          orphans.get(leoTeam.id).etag,
        ),
        404,
        "not-found",
      );
      expectError(
        await recover(
          leoTeam.id,
          request(dave.actor.id),
          `"${"s".repeat(43)}"`,
        ),
        412,
        "precondition-failed",
      );
      expectError(
        await recover(
          leoPrivate.id,
          request(dave.actor.id),
          orphans.get(leoTeam.id).etag,
        ),
        404,
        "not-found",
      );
      expectError(
        await recover(leoTeam.id, request(dave.actor.id)),
        428,
        "precondition-required",
      );
      expectError(
        await recover(
          leoTeam.id,
          request(dave.actor.id),
          orphans.get(leoTeam.id).etag,
          sam,
        ),
        404,
        "not-found",
      );
      expectError(
        await recover(
          aliceTeam.id,
          request(dave.actor.id),
          orphans.get(leoTeam.id).etag,
        ),
        409,
        "conflict",
      );
      assert.deepEqual(await snapshot(), before);
      inspected.length = 0;
      const recovered = await recover(
        leoTeam.id,
        request(dave.actor.id),
        orphans.get(leoTeam.id).etag,
      );
      assert.equal(recovered.status, 201, recovered.body);
      validateManagedModel("Recovery", recovered.json);
      assert.equal(recovered.json.resourceId, leoTeam.id);
      assert.equal(recovered.json.newOwnerId, dave.actor.id);
      assert.equal(recovered.json.actorId, gail.actor.id);
      assert.match(recovered.headers.etag, /^"[A-Za-z0-9_-]{43}"$/);
      assert.deepEqual(
        (
          await db.query(
            "SELECT subject_id FROM folder_owners WHERE folder_id=$1",
            [leoTeam.id],
          )
        ).rows,
        [{ subject_id: dave.actor.id }],
      );
      const [audit] = (await auditsFor(leoTeam.id)).filter(
        (a) => a.action === "admin.folder.owner.recover",
      );
      assert.equal(audit.actor_id, gail.actor.id);
      assert.equal(audit.details.ticketReference, "OPS-77");
      // Leo's standing was checked live; Dave too, as the new owner.
      assert.ok(inspected.includes(leo.objectId));
    },
  );

  await t.test(
    "separation of duties: an administrator who suspends the owner and then recovers to a colleague is refused",
    async () => {
      const orphans = new Map(
        (await get(alice, "/api/v1/admin/orphaned-folders")).json.items.map(
          (f) => [f.id, f],
        ),
      );
      const recover = (folderId, newOwnerId, who) =>
        send(who, "POST", `/api/v1/recovery/${folderId}/owner`, {
          body: {
            reason: "Owner suspended",
            ticketReference: "OPS-78",
            newOwnerId,
          },
          ifMatch: orphans.get(folderId).etag,
        });
      const owners = async (folderId) =>
        (
          await db.query(
            "SELECT subject_id FROM folder_owners WHERE folder_id=$1",
            [folderId],
          )
        ).rows.map((r) => r.subject_id);
      // Gail suspended Carol, so for Gail the suspension proves nothing: her
      // recovery asks the directory about Carol like about anyone else,
      // which still allows her. Refused with nothing written, whoever the
      // colleague is.
      const before = await snapshot();
      for (const colleague of [bob, dave]) {
        inspected.length = 0;
        expectError(
          await recover(carolTeam.id, colleague.actor.id, gail),
          409,
          "conflict",
        );
        assert.ok(inspected.includes(carol.objectId));
      }
      assert.deepEqual(await snapshot(), before);
      assert.deepEqual(await owners(carolTeam.id), [carol.actor.id]);
      // (The policy refuses suspension evidence naming the deciding
      // administrator on its own: scripts/tests/managed-administration.)
      // Another administrator may rely on Gail's suspension without asking
      // the directory; the audit names that administrator.
      inspected.length = 0;
      const handed = await recover(carolTeam.id, bob.actor.id, alice);
      assert.equal(handed.status, 201, handed.body);
      validateManagedModel("Recovery", handed.json);
      assert.equal(handed.json.actorId, alice.actor.id);
      assert.equal(handed.json.newOwnerId, bob.actor.id);
      assert.ok(!inspected.includes(carol.objectId));
      assert.deepEqual(await owners(carolTeam.id), [bob.actor.id]);
      const [audit] = (await auditsFor(carolTeam.id)).filter(
        (a) => a.action === "admin.folder.owner.recover",
      );
      assert.equal(audit.actor_id, alice.actor.id);
      assert.equal(audit.details.authority, "atlas-grant");
      assert.deepEqual(audit.details.formerOwnerIds, [carol.actor.id]);
      // Once the directory proves Carol left, Gail's suspension no longer
      // matters and Gail may hand over Carol's other folder herself.
      leavers.add(carol.objectId);
      inspected.length = 0;
      const proven = await recover(carolArchive.id, dave.actor.id, gail);
      assert.equal(proven.status, 201, proven.body);
      assert.equal(proven.json.actorId, gail.actor.id);
      assert.ok(inspected.includes(carol.objectId));
      assert.deepEqual(await owners(carolArchive.id), [dave.actor.id]);
      for (const who of [gail, alice])
        assert.deepEqual(
          (await get(who, "/api/v1/admin/orphaned-folders")).json,
          { items: [], nextCursor: null },
          who.displayName,
        );
    },
  );

  await t.test(
    "a suspended person never newly becomes an owner, grantee or diagram owner; an existing assignment stays",
    async () => {
      const rita = await employee("Rita"),
        tess = await employee("Tess");
      const selection = (who) => ({
        type: "user",
        tenantId,
        objectId: who.objectId,
      });
      const grant = (who, role) => ({ principal: selection(who), role });
      const etagOf = async (kind, id) =>
        aggregateEtag({
          tenantId,
          kind,
          id,
          version: (
            await db.query(
              `SELECT version FROM ${kind === "folder" ? "folders" : "documents"} WHERE id=$1`,
              [id],
            )
          ).rows[0].version,
        });
      const setGrants = async (who, folderId, owners, grants) =>
        main.folders.setGrants({
          actor: await actorOf(who),
          folderId,
          input: {
            accessMode: "restricted",
            owners: owners.map(selection),
            grants,
          },
          ifMatch: await etagOf("folder", folderId),
          requestId: randomUUID(),
        });
      const create = async (who, parentId, owners) =>
        main.folders.create({
          actor: await actorOf(who),
          input: {
            parentId,
            name: "New folder",
            accessMode: "restricted",
            owners: owners.map(selection),
            grants: owners.map((o) => grant(o, "folder-owner")),
          },
          requestId: randomUUID(),
        });
      const ownersOf = async (folderId) =>
        (
          await db.query(
            "SELECT subject_id FROM folder_owners WHERE folder_id=$1 ORDER BY subject_id",
            [folderId],
          )
        ).rows.map((r) => r.subject_id);
      const state = async () => ({
        ...(await snapshot()),
        ...(
          await db.query(
            "SELECT (SELECT count(*)::int FROM folders) AS folders,(SELECT string_agg(owner_id::text||':'||version::text,',' ORDER BY id) FROM documents) AS documentOwners",
          )
        ).rows[0],
      });
      // Bob and Rita own a team folder with a shared diagram; Rita shares
      // her Personal root with Bob as co-owner.
      const team = await folder("Bob and Rita", [bob, rita]);
      const diagram = await store.transaction((tx) =>
        tx.documents.createWithRevision({
          folderId: team.id,
          ownerId: bob.actor.id,
          title: "Team diagram",
          kind: "diagram",
          visibility: "shared",
          revision: {
            sourceBytes: Buffer.from("title: Team diagram\nnodes: []\n"),
            actorId: bob.actor.id,
            valid: true,
            schemaVersion: "1",
            rendererVersion: "fixture",
          },
          audit: {
            actorId: bob.actor.id,
            action: "fixture.document",
            requestId: randomUUID(),
          },
        }),
      );
      const ritaRoot = (
        await main.folders.ensurePersonalRoot({
          actor: await actorOf(rita),
          requestId: randomUUID(),
        })
      ).value;
      await setGrants(
        rita,
        ritaRoot.id,
        [rita, bob],
        [grant(rita, "folder-owner"), grant(bob, "folder-owner")],
      );
      // Gail suspends Rita and Tess; the directory still allows both.
      for (const who of [rita, tess]) {
        const current = await user(gail, who.actor.id);
        const suspended = await send(
          gail,
          "POST",
          `${userPath(who.actor.id)}/suspension`,
          { body: { reason: "Under review" }, ifMatch: current.etag },
        );
        assert.equal(suspended.status, 200, suspended.body);
      }
      const before = await state();
      const refused = (promise) =>
        assert.rejects(promise, (e) => e.code === "not-found");
      // A new owner, a new grantee, a changed assignment, and a folder left
      // only to a suspended owner are refused.
      await refused(
        setGrants(
          bob,
          team.id,
          [bob, rita, tess],
          [
            grant(bob, "folder-owner"),
            grant(rita, "folder-owner"),
            grant(tess, "folder-owner"),
          ],
        ),
      );
      await refused(
        setGrants(
          bob,
          team.id,
          [bob, rita],
          [
            grant(bob, "folder-owner"),
            grant(rita, "folder-owner"),
            grant(tess, "reader"),
          ],
        ),
      );
      await refused(
        setGrants(
          bob,
          team.id,
          [bob],
          [grant(bob, "folder-owner"), grant(rita, "reader")],
        ),
      );
      await refused(
        setGrants(bob, team.id, [rita], [grant(rita, "folder-owner")]),
      );
      // Creation never keeps anything: a child folder (Rita owns its
      // parent), a root bootstrap by an administrator, a diagram owner.
      await refused(create(bob, team.id, [bob, rita]));
      await refused(create(gail, null, [tess]));
      await refused(
        main.folders.setDocumentOwner({
          actor: await actorOf(bob),
          documentId: diagram.id,
          input: { owner: selection(rita) },
          ifMatch: await etagOf("document", diagram.id),
          requestId: randomUUID(),
        }),
      );
      assert.deepEqual(await state(), before);
      // Keeping Rita exactly as before still saves other changes, in the
      // team folder and in her Personal area.
      await setGrants(
        bob,
        team.id,
        [bob, rita],
        [
          grant(bob, "folder-owner"),
          grant(rita, "folder-owner"),
          grant(dave, "reader"),
        ],
      );
      assert.deepEqual(
        await ownersOf(team.id),
        [bob.actor.id, rita.actor.id].sort(),
      );
      await setGrants(
        bob,
        ritaRoot.id,
        [rita, bob],
        [
          grant(rita, "folder-owner"),
          grant(bob, "folder-owner"),
          grant(dave, "reader"),
        ],
      );
      assert.deepEqual(
        await ownersOf(ritaRoot.id),
        [bob.actor.id, rita.actor.id].sort(),
      );
      // Reinstated, Tess can be selected again.
      const tessState = await user(gail, tess.actor.id);
      assert.equal(
        (
          await send(gail, "DELETE", `${userPath(tess.actor.id)}/suspension`, {
            ifMatch: tessState.etag,
          })
        ).status,
        200,
      );
      await setGrants(
        bob,
        team.id,
        [bob, rita],
        [
          grant(bob, "folder-owner"),
          grant(rita, "folder-owner"),
          grant(dave, "reader"),
          grant(tess, "contributor"),
        ],
      );
    },
  );

  await t.test(
    "directory-outage grace: administration reads work, administration writes are refused",
    async () => {
      outages.add(gail.objectId);
      now += 16 * 60000;
      const before = await snapshot();
      assert.equal((await get(gail, "/api/v1/admin/users")).status, 200);
      expectError(
        await send(gail, "POST", `${userPath(bob.actor.id)}/sign-out`),
        503,
        "session-read-only",
      );
      const state = await get(gail, userPath(bob.actor.id));
      expectError(
        await send(gail, "PUT", `${userPath(bob.actor.id)}/administrator`, {
          body: { granted: true },
          ifMatch: state.headers.etag,
        }),
        503,
        "session-read-only",
      );
      const after = await snapshot();
      // Only the read requests' idle touches changed nothing counted here.
      assert.deepEqual(after, before);
      outages.delete(gail.objectId);
    },
  );

  await t.test(
    "DG-499 audit export: literal action prefix, oldest first across microsecond ties, the settle clamp, cursors bound to the reader and the filters, one audit row per page",
    async () => {
      const audits = "/api/v1/admin/audit";
      const fixture = async (action, createdAt, id = randomUUID()) => {
        await db.query(
          "INSERT INTO audit(id,actor_id,action,resource_id,request_id,details,created_at) VALUES($1,$2,$3,$4,$5,$6,$7)",
          [
            id,
            leo.actor.id,
            action,
            randomUUID(),
            `fixture-${id}`,
            { fixture: true },
            createdAt,
          ],
        );
        return id;
      };
      const readRows = async () =>
        (
          await db.query(
            "SELECT actor_id,details FROM audit WHERE action='admin.audit.read' ORDER BY created_at,id",
          )
        ).rows;

      // A day long ago that holds only these rows.
      const day = "2020-01-01T00:00:00Z",
        dayEnd = "2020-01-02T00:00:00Z";
      for (const action of [
        "admin._x",
        "adminYzx",
        "pct%1",
        "pctZ1",
        "back\\slash",
        "backXslash",
      ])
        await fixture(action, "2020-01-01T01:00:00Z");
      const actions = async (prefix) => {
        const page = await get(
          gail,
          `${audits}?from=${day}&to=${dayEnd}&action=${encodeURIComponent(prefix)}`,
        );
        assert.equal(page.status, 200, page.body);
        return page.json.items.map((item) => item.action);
      };
      // The prefix is literal: no LIKE wildcard or escape character.
      assert.deepEqual(await actions("admin._x"), ["admin._x"]);
      assert.deepEqual(await actions("admin_"), []);
      assert.deepEqual(await actions("pct%"), ["pct%1"]);
      assert.deepEqual(await actions("back\\"), ["back\\slash"]);
      assert.deepEqual((await actions("admin")).sort(), [
        "admin._x",
        "adminYzx",
      ]);

      // Oldest first in (created_at, id) order, with three rows sharing one
      // microsecond split across a page boundary.
      const tie = "2020-01-01T02:00:00.000001Z";
      const tied = [];
      for (let i = 0; i < 3; i++) tied.push(await fixture("tie.row", tie));
      const later = await fixture("tie.row", "2020-01-01T02:00:00.000002Z");
      const earlier = await fixture("tie.row", "2020-01-01T02:00:00Z");
      const expected = [earlier, ...tied.sort(), later];
      const before = await snapshot();
      const seen = [];
      let cursor = null,
        pages = 0,
        firstCursor = null;
      const base = `${audits}?from=${day}&to=${dayEnd}&action=tie.&limit=2`;
      do {
        const page = await get(
          gail,
          `${base}${cursor ? `&cursor=${cursor}` : ""}`,
        );
        assert.equal(page.status, 200, page.body);
        validateAdministrationModel("AuditRecordPage", page.json);
        assert.equal(page.json.to, "2020-01-02T00:00:00.000Z");
        seen.push(...page.json.items);
        cursor = page.json.nextCursor;
        firstCursor ??= cursor;
        pages++;
      } while (cursor);
      assert.deepEqual(
        seen.map((item) => item.id),
        expected,
      );
      assert.equal(pages, 3);
      assert.equal(seen[1].createdAt, "2020-01-01T02:00:00.000001Z");
      assert.deepEqual(seen[0].actor, {
        id: leo.actor.id,
        displayName: "Leo",
      });
      assert.deepEqual(seen[0].details, { fixture: true });
      assert.equal(seen[0].resourceVersion, null);
      assert.equal(seen[0].apiKeyId, null);
      // One admin.audit.read row per page, by the reader, with its filters.
      const after = await snapshot();
      assert.equal(after.audit, before.audit + pages);
      const reads = (await readRows()).slice(-pages);
      assert.ok(reads.every((r) => r.actor_id === gail.actor.id));
      assert.deepEqual(
        reads.map((r) => [r.details.returned, r.details.continued]),
        [
          [2, false],
          [2, true],
          [1, true],
        ],
      );
      assert.deepEqual(reads[0].details, {
        from: "2020-01-01T00:00:00.000Z",
        to: "2020-01-02T00:00:00.000Z",
        action: "tie.",
        actorId: null,
        returned: 2,
        continued: false,
      });

      // The cursor is bound to the reader and to every filter.
      assert.equal((await get(alice, "/api/v1/admin/users")).status, 200);
      const quiet = await snapshot();
      for (const [who, query] of [
        [alice, base],
        [gail, base.replace("action=tie.", "action=tie.r")],
        [gail, base.replace(`to=${dayEnd}`, "to=2020-01-03T00:00:00Z")],
        [gail, `${base}&actorId=${leo.actor.id}`],
        [gail, base.replace("limit=2", "limit=3")],
      ])
        expectError(
          await get(who, `${query}&cursor=${firstCursor}`),
          400,
          "invalid-cursor",
        );
      assert.deepEqual(await snapshot(), quiet);

      // The person filter narrows to one actor.
      const byActor = async (id) => {
        const page = await get(
          gail,
          `${audits}?from=${day}&to=${dayEnd}&actorId=${id}`,
        );
        assert.equal(page.status, 200, page.body);
        return page.json.items.length;
      };
      assert.equal(await byActor(gail.actor.id), 0);
      assert.equal(await byActor(leo.actor.id), 11);

      // Without `to`, the page ends AUDIT_EXPORT_SETTLE_MS before now, and a
      // later `to` is clamped to the same point.
      const recent = await fixture(
        "settle.row",
        new Date(now - 6 * 60000).toISOString(),
      );
      await fixture("settle.row", new Date(now - 60000).toISOString());
      const settled = new Date(now - AUDIT_EXPORT_SETTLE_MS).toISOString();
      for (const query of [
        `from=${new Date(now - 10 * 60000).toISOString()}`,
        `from=${new Date(now - 10 * 60000).toISOString()}&to=${new Date(now + 60000).toISOString()}`,
      ]) {
        const page = await get(gail, `${audits}?${query}&action=settle.`);
        assert.equal(page.status, 200, page.body);
        assert.equal(page.json.to, settled);
        assert.deepEqual(
          page.json.items.map((item) => item.id),
          [recent],
        );
      }

      // DG-597: the development harness may pass a shorter settle time (the
      // browser walk uses seconds); `to` then ends that much before now and
      // the newer row is included. A settle time that is not a whole,
      // non-negative number of ms is refused when the services are built.
      const quick = build(groupSeam, credentialRevocations, {
        auditExportSettleMs: 30000,
      });
      const quickPort = await serve(t, { identity, admin: quick.adapter });
      const quickPage = await get(
        gail,
        `${audits}?from=${new Date(now - 10 * 60000).toISOString()}&action=settle.`,
        quickPort,
      );
      assert.equal(quickPage.status, 200, quickPage.body);
      assert.equal(quickPage.json.to, new Date(now - 30000).toISOString());
      assert.equal(quickPage.json.items.length, 2);
      assert.equal(quickPage.json.items[0].id, recent);
      for (const auditExportSettleMs of [-1, 1.5, "30000", null])
        assert.throws(
          () =>
            build(groupSeam, credentialRevocations, { auditExportSettleMs }),
          TypeError,
        );

      // Anyone else gets the unknown-person 404 and nothing is written.
      const untouched = await snapshot();
      expectError(await get(sam, `${audits}?from=${day}`), 404, "not-found");
      expectError(
        await get(gail, `${audits}?from=${day}`, noGroupPort),
        404,
        "not-found",
      );
      assert.deepEqual(await snapshot(), untouched);

      // A page whose own audit row cannot be written returns no rows.
      const failing = {
        ...store,
        transaction: (fn, options) =>
          store.transaction(
            (tx) =>
              fn(
                new Proxy(tx, {
                  get(target, key) {
                    if (key !== "audit") return target[key];
                    return new Proxy(target.audit, {
                      get(audit, name) {
                        if (name !== "append") {
                          const value = audit[name];
                          return typeof value === "function"
                            ? value.bind(audit)
                            : value;
                        }
                        return async (record) => {
                          if (record.action === "admin.audit.read")
                            throw Error("audit append failed");
                          return audit.append(record);
                        };
                      },
                    });
                  },
                }),
              ),
            options,
          ),
      };
      const broken = createAdminServices({
        ...settings,
        store: failing,
        administratorEvidence: groupSeam,
        credentialRevocations,
      });
      const beforeFailure = await snapshot();
      await assert.rejects(
        broken.listAudit({
          actor: await actorOf(gail),
          from: day,
          to: dayEnd,
          actionPrefix: "tie.",
          requestId: randomUUID(),
        }),
        // The store reports any failure inside its transaction as
        // store-unavailable; the page's rows never leave.
        /store-unavailable/,
      );
      assert.deepEqual(await snapshot(), beforeFailure);
    },
  );

  await t.test(
    "DG-400 S1 provisioning tokens: administrators only, five at once, audited in the same transaction without the secret",
    async () => {
      const tokens = "/api/v1/admin/provisioning-tokens";
      const provisioning = adminAdapter({
        adminServices: main.services,
        folderServices: main.folders,
        pagination,
        tenantId,
        provisioningTokenServices: createProvisioningTokenServices({
          ...settings,
          administratorEvidence: groupSeam,
        }),
      });
      const tokenPort = await serve(t, { identity, admin: provisioning });
      const counts = async () =>
        (
          await db.query(
            "SELECT (SELECT count(*)::int FROM provisioning_tokens) AS tokens,(SELECT count(*)::int FROM provisioning_tokens WHERE revoked_at IS NOT NULL) AS revoked,(SELECT count(*)::int FROM audit) AS audit",
          )
        ).rows[0];
      const auditRow = async (action, tokenId) =>
        (
          await db.query(
            "SELECT actor_id,resource_id,details,xmin::text AS tx FROM audit WHERE action=$1 AND details->>'tokenId'=$2",
            [action, tokenId],
          )
        ).rows;
      const tokenRow = async (id) =>
        (
          await db.query(
            "SELECT prefix,secret_hash,revoked_at,xmin::text AS tx FROM provisioning_tokens WHERE id=$1",
            [id],
          )
        ).rows[0];

      // A non-administrator gets 404 on all three routes; nothing is written.
      await actorOf(gail);
      await actorOf(sam);
      const before = await counts();
      expectError(await get(sam, tokens, tokenPort), 404, "not-found");
      expectError(
        await send(sam, "POST", tokens, {
          body: { name: "Mine" },
          p: tokenPort,
        }),
        404,
        "not-found",
      );
      expectError(
        await send(sam, "DELETE", `${tokens}/${randomUUID()}`, {
          p: tokenPort,
        }),
        404,
        "not-found",
      );
      assert.deepEqual(await counts(), before);

      // Without the services the routes do not exist, for an administrator too.
      expectError(await get(gail, tokens), 404, "not-found");

      // Create: 201, the secret once, the row and its audit row committed
      // by one transaction, the audit without the secret, hash or prefix.
      const created = await send(gail, "POST", tokens, {
        body: { name: " Directory ", expiresInDays: 30 },
        p: tokenPort,
      });
      assert.equal(created.status, 201, created.body);
      const { token, secret } = created.json;
      assert.match(secret, /^atlas-scim-[A-Za-z0-9_-]{43}$/);
      assert.equal(token.name, "Directory");
      const stored = await tokenRow(token.id);
      assert.equal(stored.prefix, secret.slice(0, 17));
      assert.ok(stored.secret_hash.equals(hashProvisioningSecret(secret)));
      const [createdAudit, ...extraCreated] = await auditRow(
        "admin.provisioning-token.create",
        token.id,
      );
      assert.equal(extraCreated.length, 0);
      assert.equal(createdAudit.actor_id, gail.actor.id);
      assert.equal(createdAudit.resource_id, tenantId);
      assert.deepEqual(createdAudit.details, {
        tokenId: token.id,
        name: "Directory",
        expiresAt: token.expiresAt,
      });
      assert.equal(createdAudit.tx, stored.tx, "one transaction");
      const hash = stored.secret_hash;
      const auditText = JSON.stringify(createdAudit.details);
      for (const forbidden of [
        secret,
        secret.slice(17),
        stored.prefix,
        hash.toString("hex"),
        hash.toString("base64"),
      ])
        assert.ok(!auditText.includes(forbidden));
      const listed = await get(gail, tokens, tokenPort);
      assert.equal(listed.status, 200, listed.body);
      assert.deepEqual(listed.json, { items: [token] });

      // Revoke: 204, the revocation and its audit row in one transaction.
      const revoked = await send(gail, "DELETE", `${tokens}/${token.id}`, {
        p: tokenPort,
      });
      assert.equal(revoked.status, 204, revoked.body);
      const afterRevoke = await tokenRow(token.id);
      assert.notEqual(afterRevoke.revoked_at, null);
      const [revokedAudit, ...extraRevoked] = await auditRow(
        "admin.provisioning-token.revoke",
        token.id,
      );
      assert.equal(extraRevoked.length, 0);
      assert.equal(revokedAudit.actor_id, gail.actor.id);
      assert.deepEqual(revokedAudit.details, { tokenId: token.id });
      assert.equal(revokedAudit.tx, afterRevoke.tx, "one transaction");
      // Revoked again: 404, no audit.
      const beforeAgain = await counts();
      expectError(
        await send(gail, "DELETE", `${tokens}/${token.id}`, { p: tokenPort }),
        404,
        "not-found",
      );
      assert.deepEqual(await counts(), beforeAgain);

      // Five active tokens; the sixth is 409 and writes nothing.
      for (let n = 1; n <= 5; n += 1) {
        const made = await send(gail, "POST", tokens, {
          body: { name: `Token ${n}` },
          p: tokenPort,
        });
        assert.equal(made.status, 201, made.body);
      }
      const full = await counts();
      expectError(
        await send(gail, "POST", tokens, {
          body: { name: "Sixth" },
          p: tokenPort,
        }),
        409,
        "conflict",
      );
      assert.deepEqual(await counts(), full);
      // Two concurrent creates at four active tokens: exactly one succeeds.
      const [last] = (await get(gail, tokens, tokenPort)).json.items;
      assert.equal(
        (
          await send(gail, "DELETE", `${tokens}/${last.id}`, {
            p: tokenPort,
          })
        ).status,
        204,
      );
      const raced = await Promise.all(
        ["Race A", "Race B"].map((name) =>
          send(gail, "POST", tokens, { body: { name }, p: tokenPort }),
        ),
      );
      assert.deepEqual(raced.map((r) => r.status).sort(), [201, 409]);
      assert.equal(
        (
          await db.query(
            "SELECT count(*)::int AS n FROM provisioning_tokens WHERE revoked_at IS NULL AND expires_at>now()",
          )
        ).rows[0].n,
        5,
      );
    },
  );
});
