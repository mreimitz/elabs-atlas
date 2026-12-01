// Administrator invitations through the composed and mounted managed server on
// PostgreSQL (DG-130, owner decision 2026-10-11): an enabled member of the
// tenant outside every eligibility group is eligible while an active Atlas
// invitation exists. This proves the mounted routes, the refusals that write
// nothing, sign-in and the per-request re-check on the invitation basis, and
// that cancelling ends the person's sessions and API keys unless the
// directory confirms group eligibility.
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
import { createMail } from "../../server/managed/mail.mjs";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { eligibilityVersion } from "../../server/managed/directory.mjs";
import { validateAdministrationModel } from "../../server/managed/admin-services.mjs";
import { adminRoutes } from "../../server/managed/routes/admin.mjs";
import { invitationEmail } from "../../server/managed/invitation-email.mjs";
import { shareEmail } from "../../server/managed/atlas-email.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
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
const cursorKeys = `it:${Buffer.alloc(32, 9).toString("base64url")}`;
const apiKeyPepper = Buffer.alloc(32, 10).toString("base64url");
// A well-formed administration ETag that matches nobody.
const STALE = `"${"A".repeat(43)}"`;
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

// One disposable database, the composed and mounted server and an in-memory
// directory per test.
async function setup(t, { mailEnabled = true, mailAdapter } = {}) {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_invitations_${randomUUID().replaceAll("-", "")}`;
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
  const dir = await mkdtemp(join(tmpdir(), "atlas-invitations-"));
  t.after(async () => {
    await db.end();
    await pgStore.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
    await rm(dir, { recursive: true, force: true });
  });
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
  let now = Date.now();
  const clock = () => now;

  // An in-memory directory: members, guests and disabled accounts; groupIds
  // decide group eligibility, `invited` (read by Atlas from its database)
  // admits a member outside every group.
  const h = identityHarness({ input: long, store });
  const adminGroup = randomUUID();
  const people = new Map(),
    outages = new Set(),
    inspections = [],
    // Per directory ID: run once while the directory is being asked, so a
    // test can commit an invitation change between the directory answer and
    // the deciding transaction.
    duringInspection = new Map();
  let searchEnabled = true;
  // The invitation email (owner decision 2026-10-11): `mail.answer` replaces
  // the directory's outcome (an object, or an error to throw); `mail.calls`
  // records each request. Without `mailEnabled` the directory has no
  // sendMail, as with application access.
  const mail = { calls: [], answer: null };
  const entryOf = (id, p) => ({
    tenantId,
    objectId: id,
    displayName: p.displayName,
    mail: p.mail ?? null,
    inGroup: p.groupIds.includes(groupId),
  });
  const directory = {
    operationTimeoutMs: 1000,
    async ready() {
      return true;
    },
    async inspect(objectId, _budget, { invited = false } = {}) {
      const id = objectId.toLowerCase();
      inspections.push({ id, invited });
      const hook = duringInspection.get(id);
      if (hook) {
        duringInspection.delete(id);
        await hook();
      }
      if (outages.has(id)) throw new IdentityError("identity-unavailable");
      const p = people.get(id);
      if (!p || p.guest || p.disabled)
        throw new IdentityError("authentication-required");
      const groupIds = [...p.groupIds].sort(),
        inGroup = groupIds.includes(groupId);
      if (!inGroup && !invited)
        throw new IdentityError("authentication-required");
      const basis = inGroup ? "group" : "invitation",
        verifiedAt = clock();
      return {
        tenantId,
        objectId: id,
        displayName: p.displayName,
        groupIds,
        eligible: true,
        complete: true,
        identityVersion: eligibilityVersion(h.config, id, groupIds, basis),
        ...(basis === "invitation" ? { eligibilityBasis: "invitation" } : {}),
        verifiedAt,
        expiresAt: verifiedAt + h.config.evidenceMaxAgeMs,
      };
    },
    async inspectGroup() {
      throw new IdentityError("identity-unavailable");
    },
    async member(objectId) {
      const id = objectId.toLowerCase();
      if (outages.has(id)) throw new IdentityError("identity-unavailable");
      const p = people.get(id);
      if (!p) return { status: "unknown" };
      if (p.guest || p.disabled) return { status: "ineligible" };
      return { status: "member", ...entryOf(id, p) };
    },
    async searchMembers({ query, limit }) {
      if (!searchEnabled) throw new IdentityError("identity-unavailable");
      const q = query.toLowerCase();
      return [...people]
        .filter(
          ([, p]) =>
            !p.guest &&
            !p.disabled &&
            p.displayName.toLowerCase().startsWith(q),
        )
        .slice(0, limit)
        .map(([id, p]) => entryOf(id, p));
    },
    ...(mailEnabled
      ? {
          async sendMail(request) {
            const { objectId } = request;
            mail.calls.push(request);
            if (mail.answer instanceof Error) throw mail.answer;
            if (mail.answer) return mail.answer;
            const p = people.get(objectId.toLowerCase());
            if (!p) return { status: "unknown" };
            if (p.guest || p.disabled) return { status: "ineligible" };
            return {
              status: "sent",
              address: p.mail ?? `${objectId}@example.invalid`,
            };
          },
        }
      : {}),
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
      mcpEnabled: true,
    },
    clock,
    seams: {
      store,
      directory,
      administratorEvidence: groupSeam,
      // DG-403 B2: `ATLAS_MAIL` as the composition reads it, for one test.
      ...(mailAdapter
        ? {
            createMail: (options) =>
              createMail({ ...options, config: { adapter: mailAdapter } }),
          }
        : {}),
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
  function person(displayName, options = {}) {
    const p = { objectId: randomUUID(), displayName };
    people.set(p.objectId, { displayName, groupIds: [groupId], ...options });
    return p;
  }
  const get = (who, path) =>
    call(port, path, {
      headers: { Cookie: `__Host-atlas_session=${who.token}` },
    });
  function send(who, method, path, { body, ifMatch, headers = {} } = {}) {
    const text = body === undefined ? undefined : JSON.stringify(body);
    return call(port, path, {
      method,
      headers: {
        Cookie: `__Host-atlas_session=${who.token}`,
        Origin: ORIGIN,
        "X-CSRF-Token": who.csrf,
        ...(ifMatch ? { "If-Match": ifMatch } : {}),
        ...headers,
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
  const selection = (p, tenant = tenantId) => ({
    person: { type: "user", tenantId: tenant, objectId: p.objectId },
  });
  const invite = (who, p, tenant) =>
    send(who, "POST", "/api/v1/admin/invitations", {
      body: selection(p, tenant),
    });
  const uninvite = (who, id, ifMatch) =>
    send(who, "DELETE", `/api/v1/admin/users/${id}/invitation`, { ifMatch });
  const adminUser = async (who, id) => {
    const response = await get(who, `/api/v1/admin/users/${id}`);
    assert.equal(response.status, 200, response.body);
    validateAdministrationModel("AdminUser", response.json);
    return { value: response.json, etag: response.headers.etag };
  };
  const search = (who, query, limit) =>
    get(
      who,
      `/api/v1/admin/directory?query=${encodeURIComponent(query)}${limit === undefined ? "" : `&limit=${limit}`}`,
    );
  const snapshot = async () =>
    (
      await db.query(
        "SELECT (SELECT count(*)::int FROM audit) AS audit,(SELECT count(*)::int FROM subjects) AS subjects,(SELECT count(*)::int FROM subject_invitations) AS invitations,(SELECT sum(admin_version)::text FROM subjects) AS versions,(SELECT epoch::text FROM policy_state) AS epoch,(SELECT count(*)::int FROM sessions WHERE revoked_at IS NOT NULL) AS revoked",
      )
    ).rows[0];
  const auditsFor = async (resourceId, action) =>
    (
      await db.query(
        "SELECT actor_id,details FROM audit WHERE resource_id=$1 AND action=$2 ORDER BY created_at,id",
        [resourceId, action],
      )
    ).rows;
  async function createKey(who) {
    const created = await send(who, "POST", "/api/v1/me/api-keys", {
      body: { name: "Agent", validity: "7d" },
    });
    assert.equal(created.status, 201, created.body);
    return created.json.secret;
  }
  function mcp(secret) {
    const text = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-11-25", capabilities: {} },
    });
    return call(port, "/mcp", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secret}`,
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(text),
      },
      body: text,
    });
  }

  return {
    db,
    mail,
    adminGroup,
    inspections,
    outages,
    duringInspection,
    signIn,
    person,
    get,
    send,
    invite,
    uninvite,
    adminUser,
    search,
    snapshot,
    auditsFor,
    createKey,
    mcp,
    advance: (ms) => {
      now += ms;
    },
    setSearch: (enabled) => {
      searchEnabled = enabled;
    },
  };
}

test("invitations: refusals write nothing, the invited sign in, cancelling ends access", async (t) => {
  const {
    adminGroup,
    inspections,
    outages,
    signIn,
    person,
    get,
    send,
    invite,
    uninvite,
    adminUser,
    search,
    snapshot,
    auditsFor,
    createKey,
    mcp,
    advance,
    setSearch,
  } = await setup(t);
  const gail = await signIn(
    person("Gail Admin", { groupIds: [groupId, adminGroup] }),
  );
  const bob = await signIn(person("Bob Member"));
  const dave = await signIn(person("Dave Member"));
  const carol = await signIn(person("Carol Member"));
  const eve = person("Eve Newcomer", {
    groupIds: [],
    mail: "eve@example.invalid",
  });
  const gus = person("Gus Guest", { groupIds: [], guest: true });
  const dan = person("Dan Disabled", { groupIds: [], disabled: true });
  const nobody = { objectId: randomUUID() };

  // Outside every group and not invited: sign-in is refused.
  await assert.rejects(signIn(eve));

  // Non-administrators get 404 on every invitation route, before anything
  // else is examined.
  const before = await snapshot();
  expectError(await search(bob, "Eve"), 404, "not-found");
  expectError(await invite(bob, eve), 404, "not-found");
  expectError(await uninvite(bob, carol.id, STALE), 404, "not-found");

  // Directory search: enabled members only, with their access.
  let found = await search(gail, "  Eve ");
  assert.equal(found.status, 200, found.body);
  validateAdministrationModel("AdminDirectoryPage", found.json);
  assert.deepEqual(found.json.items, [
    {
      type: "user",
      tenantId,
      objectId: eve.objectId,
      displayName: "Eve Newcomer",
      mail: "eve@example.invalid",
      subjectId: null,
      access: "none",
    },
  ]);
  found = await search(gail, "Bob", 1);
  assert.deepEqual(
    found.json.items.map((e) => [e.subjectId, e.access]),
    [[bob.id, "group"]],
  );
  assert.deepEqual((await search(gail, "Gus")).json.items, []);
  assert.deepEqual((await search(gail, "Dan")).json.items, []);
  expectError(await search(gail, "E"), 400, "invalid-request");
  expectError(await search(gail, "Eve", 26), 400, "invalid-request");
  expectError(await search(gail, "Eve", 0), 400, "invalid-request");
  expectError(
    await get(gail, "/api/v1/admin/directory"),
    400,
    "invalid-request",
  );
  setSearch(false);
  expectError(await search(gail, "Eve"), 503, "service-unavailable");
  setSearch(true);

  // Refusals: unknown, guest, disabled, another tenant, oneself; none writes.
  expectError(await invite(gail, nobody), 404, "not-found");
  expectError(await invite(gail, gus), 409, "conflict");
  expectError(await invite(gail, dan), 409, "conflict");
  expectError(await invite(gail, eve, randomUUID()), 409, "conflict");
  expectError(await invite(gail, gail), 409, "conflict");
  expectError(
    await send(gail, "POST", "/api/v1/admin/invitations", {
      body: { person: { type: "group", tenantId, objectId: eve.objectId } },
    }),
    400,
    "invalid-request",
  );
  // A suspended person cannot be invited.
  const carolUser = await adminUser(gail, carol.id);
  const suspended = await send(
    gail,
    "POST",
    `/api/v1/admin/users/${carol.id}/suspension`,
    { body: { reason: "Left" }, ifMatch: carolUser.etag },
  );
  assert.equal(suspended.status, 200, suspended.body);
  const afterSuspension = await snapshot();
  expectError(await invite(gail, carol), 409, "conflict");
  assert.deepEqual(await snapshot(), afterSuspension);
  assert.equal(before.invitations, 0);

  // Invite Eve: 201 AdminUser with the invitation and an ETag; audited, the
  // policy epoch advances.
  const invited = await invite(gail, eve);
  assert.equal(invited.status, 201, invited.body);
  validateAdministrationModel("AdminUser", invited.json);
  assert.equal(invited.json.displayName, "Eve Newcomer");
  assert.deepEqual(invited.json.invitation.invitedBy, {
    id: gail.id,
    displayName: "Gail Admin",
  });
  assert.match(invited.headers.etag, /^"[A-Za-z0-9_-]{20,}"$/);
  const eveId = invited.json.id;
  const afterInvite = await snapshot();
  assert.equal(afterInvite.invitations, 1);
  assert.equal(afterInvite.subjects, afterSuspension.subjects + 1);
  assert.ok(BigInt(afterInvite.epoch) > BigInt(afterSuspension.epoch));
  assert.deepEqual(await auditsFor(eveId, "admin.user.invite"), [
    { actor_id: gail.id, details: { inGroup: false } },
  ]);
  // Twice is a conflict and writes nothing.
  expectError(await invite(gail, eve), 409, "conflict");
  assert.deepEqual(await snapshot(), afterInvite);
  found = await search(gail, "Eve");
  assert.deepEqual(
    found.json.items.map((e) => [e.subjectId, e.access]),
    [[eveId, "invited"]],
  );

  // Eve signs in on the invitation basis, passes the re-check after the
  // 15-minute window, and her API key works.
  await signIn(eve);
  assert.equal(eve.id, eveId);
  assert.equal((await get(eve, "/api/session")).status, 200);
  const eveKey = await createKey(eve);
  assert.equal((await mcp(eveKey)).status, 200);
  advance(16 * 60 * 1000);
  inspections.length = 0;
  assert.equal((await get(eve, "/api/session")).status, 200);
  assert.ok(
    inspections.some((i) => i.id === eve.objectId && i.invited === true),
    JSON.stringify(inspections),
  );
  assert.equal((await mcp(eveKey)).status, 200);

  // Cancelling needs If-Match; then her sessions and API keys end at once.
  const eveUser = await adminUser(gail, eveId);
  assert.equal(eveUser.etag, invited.headers.etag);
  expectError(await uninvite(gail, eveId), 428, "precondition-required");
  expectError(await uninvite(gail, eveId, STALE), 412, "precondition-failed");
  const cancelled = await uninvite(gail, eveId, eveUser.etag);
  assert.equal(cancelled.status, 200, cancelled.body);
  validateAdministrationModel("AdminUser", cancelled.json);
  assert.equal(cancelled.json.invitation, null);
  assert.notEqual(cancelled.headers.etag, eveUser.etag);
  assert.deepEqual(await auditsFor(eveId, "admin.user.uninvite"), [
    {
      actor_id: gail.id,
      details: { groupConfirmed: false, revokedSessions: 1, revokedApiKeys: 1 },
    },
  ]);
  expectError(await get(eve, "/api/session"), 401, "authentication-required");
  assert.equal((await mcp(eveKey)).status, 401);
  await assert.rejects(signIn(eve));
  // No active invitation any more: a conflict.
  expectError(
    await uninvite(gail, eveId, cancelled.headers.etag),
    409,
    "conflict",
  );

  // Invited again, she can sign in again with evidence newer than the
  // recorded loss of eligibility.
  advance(1000);
  assert.equal((await invite(gail, eve)).status, 201);
  await signIn(eve);
  assert.equal((await get(eve, "/api/session")).status, 200);

  // A group member keeps access when the directory confirms the group.
  const bobInvited = await invite(gail, bob);
  assert.equal(bobInvited.status, 201, bobInvited.body);
  const bobKey = await createKey(bob);
  const bobCancelled = await uninvite(gail, bob.id, bobInvited.headers.etag);
  assert.equal(bobCancelled.status, 200, bobCancelled.body);
  assert.deepEqual(
    (await auditsFor(bob.id, "admin.user.uninvite")).map((a) => a.details),
    [{ groupConfirmed: true, revokedSessions: 0, revokedApiKeys: 0 }],
  );
  assert.equal((await get(bob, "/api/session")).status, 200);
  assert.equal((await mcp(bobKey)).status, 200);

  // An unreachable directory is not a confirmation: access ends.
  const daveInvited = await invite(gail, dave);
  assert.equal(daveInvited.status, 201, daveInvited.body);
  outages.add(dave.objectId);
  const daveCancelled = await uninvite(gail, dave.id, daveInvited.headers.etag);
  assert.equal(daveCancelled.status, 200, daveCancelled.body);
  assert.equal(
    (await auditsFor(dave.id, "admin.user.uninvite"))[0].details.groupConfirmed,
    false,
  );
  outages.delete(dave.objectId);
  expectError(await get(dave, "/api/session"), 401, "authentication-required");
});

// Owner decision 2026-10-11: an active invitation admits the person as a full
// Atlas user, exactly like an eligibility-group member, for folders, sharing
// and orphan recovery; cancelling ends that at once (review findings on
// DG-130).
test("invitations: the invited own and share folders, keep their folders, and cannot be granted once cancelled", async (t) => {
  const {
    db,
    adminGroup,
    inspections,
    duringInspection,
    signIn,
    person,
    get,
    send,
    invite,
    uninvite,
    adminUser,
    snapshot,
    auditsFor,
  } = await setup(t);
  const gail = await signIn(
    person("Gail Admin", { groupIds: [groupId, adminGroup] }),
  );
  const hank = await signIn(
    person("Hank Admin", { groupIds: [groupId, adminGroup] }),
  );
  const bob = await signIn(person("Bob Member"));
  const eve = person("Eve Newcomer", { groupIds: [] });
  const fay = person("Fay Newcomer", { groupIds: [] });
  const user = (p) => ({ type: "user", tenantId, objectId: p.objectId });
  const grant = (p, role) => ({ principal: user(p), role });
  const reinvite = async (p) => {
    const response = await invite(gail, p);
    assert.equal(response.status, 201, response.body);
    p.subjectId = response.json.id;
  };
  const cancel = async (p) => {
    const current = await adminUser(gail, p.subjectId);
    const response = await uninvite(gail, p.subjectId, current.etag);
    assert.equal(response.status, 200, response.body);
  };
  const ownersOf = async (id) =>
    (
      await db.query(
        "SELECT subject_id FROM folder_owners WHERE folder_id=$1 ORDER BY subject_id",
        [id],
      )
    ).rows.map((r) => r.subject_id);
  // The folder ETag, read like a client does (creation answers no ETag).
  const etagOf = async (who, id) => {
    const response = await get(who, `/api/v1/folders/${id}`);
    assert.equal(response.status, 200, response.body);
    return response.headers.etag;
  };
  await reinvite(eve);
  await signIn(eve);
  assert.equal(eve.id, eve.subjectId);

  // (b) Eve creates a folder in her own Personal area: she is its default
  // owner, inspected on the invitation basis.
  const eveArea = await get(eve, "/api/v1/personal");
  assert.equal(eveArea.status, 200, eveArea.body);
  inspections.length = 0;
  const notes = await send(eve, "POST", "/api/v1/folders", {
    body: {
      parentId: eveArea.json.root.id,
      name: "Notes",
      accessMode: "restricted",
      grants: [],
    },
  });
  assert.equal(notes.status, 201, notes.body);
  assert.deepEqual(notes.json.ownerIds, [eve.id]);
  assert.ok(
    inspections.some((i) => i.id === eve.objectId && i.invited === true),
    JSON.stringify(inspections),
  );
  // As the owner she changes its sharing, granting Bob.
  const shared = await send(
    eve,
    "PUT",
    `/api/v1/folders/${notes.json.id}/grants`,
    {
      body: {
        accessMode: "restricted",
        owners: [user(eve)],
        grants: [grant(eve, "folder-owner"), grant(bob, "reader")],
      },
      ifMatch: await etagOf(eve, notes.json.id),
    },
  );
  assert.equal(shared.status, 200, shared.body);

  // (b) Bob grants Eve access to his own folder; she can then read it.
  const bobArea = await get(bob, "/api/v1/personal");
  assert.equal(bobArea.status, 200, bobArea.body);
  const plans = await send(bob, "POST", "/api/v1/folders", {
    body: {
      parentId: bobArea.json.root.id,
      name: "Plans",
      accessMode: "restricted",
      grants: [],
    },
  });
  assert.equal(plans.status, 201, plans.body);
  expectError(
    await get(eve, `/api/v1/folders/${plans.json.id}`),
    404,
    "not-found",
  );
  const withEve = await send(
    bob,
    "PUT",
    `/api/v1/folders/${plans.json.id}/grants`,
    {
      body: {
        accessMode: "restricted",
        owners: [user(bob)],
        grants: [grant(bob, "folder-owner"), grant(eve, "reader")],
      },
      ifMatch: await etagOf(bob, plans.json.id),
    },
  );
  assert.equal(withEve.status, 200, withEve.body);
  assert.equal(
    (await get(eve, `/api/v1/folders/${plans.json.id}`)).status,
    200,
  );

  // (c) A person whose invitation was cancelled is refused as a grantee
  // (404, as for anyone ineligible), and nothing is written.
  await reinvite(fay);
  await cancel(fay);
  const grantFay = (etag) =>
    send(bob, "PUT", `/api/v1/folders/${plans.json.id}/grants`, {
      body: {
        accessMode: "restricted",
        owners: [user(bob)],
        grants: [
          grant(bob, "folder-owner"),
          grant(eve, "reader"),
          grant(fay, "reader"),
        ],
      },
      ifMatch: etag,
    });
  let before = await snapshot();
  expectError(await grantFay(withEve.headers.etag), 404, "not-found");
  assert.deepEqual(await snapshot(), before);
  // The race: invited when the directory is asked, cancelled before the
  // deciding transaction. The transaction reads the invitation again and
  // refuses; Fay is never granted.
  await reinvite(fay);
  duringInspection.set(fay.objectId, () => cancel(fay));
  inspections.length = 0;
  expectError(await grantFay(withEve.headers.etag), 404, "not-found");
  assert.ok(
    inspections.some((i) => i.id === fay.objectId && i.invited === true),
    JSON.stringify(inspections),
  );
  assert.equal(duringInspection.size, 0);
  assert.equal(
    (
      await db.query(
        "SELECT count(*)::int AS n FROM folder_grants WHERE folder_id=$1 AND object_id=$2",
        [plans.json.id, fay.objectId],
      )
    ).rows[0].n,
    0,
  );

  // (a) A team folder whose only owner is Eve, bootstrapped by Gail with
  // Eve selected on the invitation basis.
  const team = await send(gail, "POST", "/api/v1/folders", {
    body: {
      parentId: null,
      name: "Eve's team",
      accessMode: "restricted",
      owners: [user(eve)],
      grants: [grant(eve, "folder-owner")],
    },
  });
  assert.equal(team.status, 201, team.body);
  // Gail administers the folder but cannot read it: the ETag comes from the
  // database, the same value the orphan listing shows.
  const teamEtag = aggregateEtag({
    tenantId,
    kind: "folder",
    id: team.json.id,
    version: String(
      (
        await db.query("SELECT version FROM folders WHERE id=$1", [
          team.json.id,
        ])
      ).rows[0].version,
    ),
  });
  const recover = (etag) =>
    send(gail, "POST", `/api/v1/recovery/${team.json.id}/owner`, {
      body: {
        reason: "Owner left",
        ticketReference: "IT-7",
        newOwnerId: bob.id,
      },
      ifMatch: etag,
    });
  // While Eve is invited she is an eligible owner: no takeover.
  before = await snapshot();
  expectError(await recover(teamEtag), 409, "conflict");
  assert.deepEqual(await snapshot(), before);
  assert.deepEqual(await ownersOf(team.json.id), [eve.id]);
  // Cancelled, but invited again while recovery asks the directory: the
  // deciding transaction sees the active invitation and refuses.
  await cancel(eve);
  duringInspection.set(eve.objectId, () => reinvite(eve));
  inspections.length = 0;
  expectError(await recover(teamEtag), 409, "conflict");
  assert.ok(
    inspections.some((i) => i.id === eve.objectId && i.invited === false),
    JSON.stringify(inspections),
  );
  assert.equal(duringInspection.size, 0);
  assert.deepEqual(await ownersOf(team.json.id), [eve.id]);
  // Cancelled for good: the folder is recoverable.
  await cancel(eve);
  const recovered = await recover(teamEtag);
  assert.equal(recovered.status, 201, recovered.body);
  assert.deepEqual(await ownersOf(team.json.id), [bob.id]);

  // (d) An administrator cannot cancel their own invitation: 409, nothing
  // written; another administrator can.
  const gailInvited = await invite(hank, gail);
  assert.equal(gailInvited.status, 201, gailInvited.body);
  before = await snapshot();
  expectError(
    await uninvite(gail, gail.id, gailInvited.headers.etag),
    409,
    "conflict",
  );
  assert.deepEqual(await snapshot(), before);
  assert.deepEqual(await auditsFor(gail.id, "admin.user.uninvite"), []);
  const byHank = await uninvite(hank, gail.id, gailInvited.headers.etag);
  assert.equal(byHank.status, 200, byHank.body);
  assert.equal((await get(gail, "/api/session")).status, 200);
});

test("invitation email (owner decision 2026-10-11): administrators only, active invitations or oneself as a test, fixed text to the directory address, limited and audited", async (t) => {
  const {
    mail,
    adminGroup,
    signIn,
    person,
    send,
    invite,
    uninvite,
    adminUser,
    snapshot,
    auditsFor,
    advance,
  } = await setup(t);
  const gail = await signIn(
    person("Gail Admin", {
      groupIds: [groupId, adminGroup],
      mail: "gail@example.invalid",
    }),
  );
  const bob = await signIn(person("Bob Member"));
  const eve = person("Eve Newcomer", {
    groupIds: [],
    mail: "eve@example.invalid",
  });
  const email = (who, id) =>
    send(who, "POST", `/api/v1/admin/users/${id}/invitation/email`);
  const invited = await invite(gail, eve);
  assert.equal(invited.status, 201, invited.body);
  const eveId = invited.json.id;

  // Refusals send and write nothing.
  const before = await snapshot();
  expectError(await email(bob, eveId), 404, "not-found");
  expectError(await email(gail, bob.id), 409, "conflict");
  expectError(await email(gail, randomUUID()), 404, "not-found");
  assert.deepEqual(await snapshot(), before);
  assert.deepEqual(mail.calls, []);

  // The fixed message (atlas-email.mjs) names the administrator and links
  // the configured origin; the address is the directory's.
  let sent = await email(gail, eveId);
  assert.equal(sent.status, 200, sent.body);
  validateAdministrationModel("InvitationEmailResult", sent.json);
  assert.deepEqual(sent.json, { recipient: "eve@example.invalid" });
  assert.deepEqual(mail.calls, [
    {
      objectId: eve.objectId,
      ...invitationEmail({ inviterName: "Gail Admin", origin: ORIGIN }),
    },
  ]);
  assert.equal(mail.calls[0].subject, "You're invited to Atlas");
  let audits = await auditsFor(eveId, "admin.user.invitation-email");
  assert.deepEqual(audits, [{ actor_id: gail.id, details: {} }]);
  const after = await snapshot();
  assert.equal(after.audit, before.audit + 1);
  assert.deepEqual(
    { ...after, audit: before.audit },
    before,
    "nothing but the audit row changes",
  );

  // One email per person per 10 minutes.
  expectError(await email(gail, eveId), 429, "capacity-exceeded");
  advance(600001);
  // Missing consent is its own answer and does not use up the limit.
  mail.answer = new IdentityError("consent-required");
  expectError(await email(gail, eveId), 403, "consent-required");
  mail.answer = null;
  sent = await email(gail, eveId);
  assert.equal(sent.status, 200, sent.body);
  advance(600001);
  // A refused mailbox or recipient is 503 and frees the limit; an uncertain
  // outcome keeps it, since the email may have left.
  mail.answer = { status: "refused" };
  expectError(await email(gail, eveId), 503, "service-unavailable");
  mail.answer = { status: "uncertain" };
  expectError(await email(gail, eveId), 503, "service-unavailable");
  mail.answer = null;
  expectError(await email(gail, eveId), 429, "capacity-exceeded");
  advance(600001);
  // The directory no longer knows the person as a member.
  mail.answer = { status: "ineligible" };
  expectError(await email(gail, eveId), 409, "conflict");
  mail.answer = null;
  audits = await auditsFor(eveId, "admin.user.invitation-email");
  assert.equal(audits.length, 2);

  // A cancelled invitation can no longer be emailed.
  const { etag } = await adminUser(gail, eveId);
  assert.equal((await uninvite(gail, eveId, etag)).status, 200);
  advance(600001);
  const calls = mail.calls.length;
  expectError(await email(gail, eveId), 409, "conflict");
  assert.equal(mail.calls.length, calls);

  // Owner request 2026-10-12: an administrator emails themselves the same
  // invitation as a test, without an invitation of their own; audited on
  // them, limited like any recipient.
  assert.equal((await adminUser(gail, gail.id)).value.invitation, null);
  const own = await email(gail, gail.id);
  assert.equal(own.status, 200, own.body);
  assert.deepEqual(own.json, { recipient: "gail@example.invalid" });
  assert.deepEqual(mail.calls.at(-1), {
    objectId: gail.objectId,
    ...invitationEmail({ inviterName: "Gail Admin", origin: ORIGIN }),
  });
  assert.deepEqual(await auditsFor(gail.id, "admin.user.invitation-email"), [
    { actor_id: gail.id, details: {} },
  ]);
  expectError(await email(gail, gail.id), 429, "capacity-exceeded");
  // Bob is no administrator: not even a test email to himself.
  expectError(await email(bob, bob.id), 404, "not-found");
});

test("invitation email: 503 where the directory cannot send mail (application access, development sign-in)", async (t) => {
  const { adminGroup, signIn, person, send, invite, snapshot } = await setup(
    t,
    { mailEnabled: false },
  );
  const gail = await signIn(
    person("Gail Admin", { groupIds: [groupId, adminGroup] }),
  );
  const invited = await invite(
    gail,
    person("Eve Newcomer", { groupIds: [], mail: "eve@example.invalid" }),
  );
  assert.equal(invited.status, 201, invited.body);
  const before = await snapshot();
  expectError(
    await send(
      gail,
      "POST",
      `/api/v1/admin/users/${invited.json.id}/invitation/email`,
    ),
    503,
    "service-unavailable",
  );
  assert.deepEqual(await snapshot(), before);
});

test("DG-403 B2 email off (ATLAS_MAIL none): the invitation email answers 200 not-sent with the sign-in link and sends, limits and audits nothing; sharing email answers every person not-sent", async (t) => {
  const {
    mail,
    adminGroup,
    signIn,
    person,
    get,
    send,
    invite,
    uninvite,
    adminUser,
    snapshot,
    auditsFor,
  } = await setup(t, { mailAdapter: "none" });
  const gail = await signIn(
    person("Gail Admin", {
      groupIds: [groupId, adminGroup],
      mail: "gail@example.invalid",
    }),
  );
  const bob = await signIn(person("Bob Member"));
  const email = (who, id) =>
    send(who, "POST", `/api/v1/admin/users/${id}/invitation/email`);
  const invited = await invite(
    gail,
    person("Eve Newcomer", { groupIds: [], mail: "eve@example.invalid" }),
  );
  assert.equal(invited.status, 201, invited.body);
  const eveId = invited.json.id;
  const before = await snapshot();
  // Refusals come first, as with mail.
  expectError(await email(bob, eveId), 404, "not-found");
  expectError(await email(gail, bob.id), 409, "conflict");
  for (const target of [eveId, eveId, gail.id]) {
    const off = await email(gail, target);
    assert.equal(off.status, 200, off.body);
    validateAdministrationModel("InvitationEmailResult", off.json);
    assert.deepEqual(off.json, { status: "not-sent", link: ORIGIN });
  }
  assert.deepEqual(mail.calls, []);
  assert.deepEqual(await snapshot(), before);
  assert.deepEqual(await auditsFor(eveId, "admin.user.invitation-email"), []);
  // A cancelled invitation is still a conflict.
  const { etag } = await adminUser(gail, eveId);
  assert.equal((await uninvite(gail, eveId, etag)).status, 200);
  expectError(await email(gail, eveId), 409, "conflict");

  // Sharing email: every person not-sent, nothing sent.
  const user = (p) => ({ type: "user", tenantId, objectId: p.objectId });
  const area = await get(gail, "/api/v1/personal");
  assert.equal(area.status, 200, area.body);
  const created = await send(gail, "POST", "/api/v1/folders", {
    body: {
      parentId: area.json.root.id,
      name: "Plans",
      accessMode: "restricted",
      owners: [user(gail)],
      grants: [{ principal: user(gail), role: "folder-owner" }],
    },
  });
  assert.equal(created.status, 201, created.body);
  const shared = await send(
    gail,
    "PUT",
    `/api/v1/folders/${created.json.id}/grants`,
    {
      body: {
        accessMode: "restricted",
        owners: [user(gail)],
        grants: [
          { principal: user(gail), role: "folder-owner" },
          { principal: user(bob), role: "reader" },
        ],
      },
      ifMatch: (await get(gail, `/api/v1/folders/${created.json.id}`)).headers
        .etag,
    },
  );
  assert.equal(shared.status, 200, shared.body);
  const notSent = await send(
    gail,
    "POST",
    `/api/v1/folders/${created.json.id}/grants/email`,
    { body: { recipients: [user(bob)] } },
  );
  assert.equal(notSent.status, 200, notSent.body);
  assert.deepEqual(notSent.json, {
    items: [{ objectId: bob.objectId, status: "not-sent" }],
  });
  assert.deepEqual(mail.calls, []);
});

// Sharing email (owner decision 2026-10-11, DG-133) uses the same delegated
// mail directory as the invitation email, so it shares this harness.
test("sharing email: a folder manager emails the people they added, fixed text, limited per person and folder, audited", async (t) => {
  const {
    mail,
    adminGroup,
    signIn,
    person,
    get,
    send,
    snapshot,
    auditsFor,
    advance,
  } = await setup(t);
  const gail = await signIn(
    person("Gail Admin", { groupIds: [groupId, adminGroup] }),
  );
  const bob = await signIn(person("Bob Member"));
  const carol = await signIn(person("Carol Member"));
  const dave = await signIn(person("Dave Member"));
  const user = (p, tenant = tenantId) => ({
    type: "user",
    tenantId: tenant,
    objectId: p.objectId,
  });
  const grant = (p, role) => ({ principal: user(p), role });
  const etagOf = async (who, id) =>
    (await get(who, `/api/v1/folders/${id}`)).headers.etag;
  const email = (who, folderId, recipients) =>
    send(who, "POST", `/api/v1/folders/${folderId}/grants/email`, {
      body: { recipients: recipients.map((p) => user(p)) },
    });
  // Inside Public every folder inherits (one boundary, its root).
  async function folderUnder(
    parentId,
    name,
    grants,
    accessMode = "restricted",
  ) {
    const created = await send(gail, "POST", "/api/v1/folders", {
      body: {
        parentId,
        name,
        accessMode,
        owners: [user(gail)],
        grants: [grant(gail, "folder-owner")],
      },
    });
    assert.equal(created.status, 201, created.body);
    const shared = await send(
      gail,
      "PUT",
      `/api/v1/folders/${created.json.id}/grants`,
      {
        body: {
          accessMode,
          // Every folder-owner grant names an owner.
          owners: [
            user(gail),
            ...grants
              .filter((g) => g.role === "folder-owner")
              .map((g) => g.principal),
          ],
          grants: [grant(gail, "folder-owner"), ...grants],
        },
        ifMatch: await etagOf(gail, created.json.id),
      },
    );
    assert.equal(shared.status, 200, shared.body);
    return created.json.id;
  }

  // Gail shares a folder of her Personal area with Bob (reader) and Carol
  // (co-owner).
  const area = await get(gail, "/api/v1/personal");
  assert.equal(area.status, 200, area.body);
  const plans = await folderUnder(area.json.root.id, "Plans <Q4>", [
    grant(bob, "reader"),
    grant(carol, "folder-owner"),
  ]);

  // Refusals send and write nothing: not a manager or no folder (404);
  // somebody without a direct grant, the caller, or the owner of the
  // Personal area (409); malformed, duplicate or foreign selections (400).
  const before = await snapshot();
  expectError(await email(bob, plans, [carol]), 404, "not-found");
  expectError(await email(dave, plans, [bob]), 404, "not-found");
  expectError(await email(gail, randomUUID(), [bob]), 404, "not-found");
  expectError(await email(gail, plans, [dave]), 409, "conflict");
  expectError(await email(gail, plans, [bob, dave]), 409, "conflict");
  expectError(await email(gail, plans, [gail]), 409, "conflict");
  expectError(await email(carol, plans, [gail]), 409, "conflict");
  expectError(await email(gail, plans, [bob, bob]), 400, "invalid-request");
  expectError(await email(gail, plans, []), 400, "invalid-request");
  expectError(
    await send(gail, "POST", `/api/v1/folders/${plans}/grants/email`, {
      body: { recipients: [user(bob, randomUUID())] },
    }),
    400,
    "invalid-request",
  );
  expectError(
    await send(gail, "POST", `/api/v1/folders/${plans}/grants/email`, {
      body: { recipients: [user(bob)], message: "hi" },
    }),
    400,
    "invalid-request",
  );
  assert.deepEqual(await snapshot(), before);
  assert.deepEqual(mail.calls, []);

  // One fixed message per person, naming the sharer, the folder, their role
  // and where they find it; the address is the directory's.
  let sent = await email(gail, plans, [bob, carol]);
  assert.equal(sent.status, 200, sent.body);
  validateManagedModel("ShareEmailResult", sent.json);
  assert.deepEqual(sent.json, {
    items: [
      { objectId: bob.objectId, status: "sent" },
      { objectId: carol.objectId, status: "sent" },
    ],
  });
  const message = (role, place = "shared", folderName = "Plans <Q4>") =>
    shareEmail({
      sharerName: "Gail Admin",
      folderName,
      role,
      place,
      origin: ORIGIN,
    });
  assert.deepEqual(mail.calls, [
    { objectId: bob.objectId, ...message("reader") },
    { objectId: carol.objectId, ...message("folder-owner") },
  ]);
  assert.equal(
    mail.calls[0].subject,
    "Gail Admin shared “Plans <Q4>” with you",
  );
  assert.deepEqual(await auditsFor(plans, "folder.share-email"), [
    { actor_id: gail.id, details: { sent: 2 } },
  ]);
  const after = await snapshot();
  assert.deepEqual(
    { ...after, audit: before.audit },
    before,
    "nothing but the audit row changes",
  );

  // One email per person and folder per 10 minutes: not sent, not audited.
  mail.calls.length = 0;
  sent = await email(gail, plans, [bob]);
  assert.deepEqual(sent.json.items, [
    { objectId: bob.objectId, status: "not-sent" },
  ]);
  assert.deepEqual(mail.calls, []);
  assert.equal((await auditsFor(plans, "folder.share-email")).length, 1);
  // A co-owner may email the folder's people too, once Bob's 10 minutes for
  // this folder have passed.
  advance(600001);
  sent = await email(carol, plans, [bob]);
  assert.deepEqual(sent.json.items, [
    { objectId: bob.objectId, status: "sent" },
  ]);
  assert.equal(
    mail.calls[0].subject,
    "Carol Member shared “Plans <Q4>” with you",
  );

  // Missing consent before anything was sent is 403 and frees the limit.
  advance(600001);
  mail.calls.length = 0;
  mail.answer = new IdentityError("consent-required");
  expectError(await email(gail, plans, [bob, carol]), 403, "consent-required");
  assert.equal(mail.calls.length, 1);
  mail.answer = null;
  sent = await email(gail, plans, [bob]);
  assert.deepEqual(sent.json.items, [
    { objectId: bob.objectId, status: "sent" },
  ]);

  // An outage stops the rest; a refused recipient frees their slot, an
  // uncertain outcome keeps it.
  advance(600001);
  mail.calls.length = 0;
  mail.answer = { status: "unavailable" };
  sent = await email(gail, plans, [bob, carol]);
  assert.deepEqual(
    sent.json.items.map((i) => i.status),
    ["not-sent", "not-sent"],
  );
  assert.equal(mail.calls.length, 1, "nothing after an outage");
  mail.answer = { status: "uncertain" };
  sent = await email(gail, plans, [carol]);
  assert.deepEqual(
    sent.json.items.map((i) => i.status),
    ["not-sent"],
  );
  mail.answer = null;
  sent = await email(gail, plans, [bob, carol]);
  assert.deepEqual(
    sent.json.items.map((i) => i.status),
    ["sent", "not-sent"],
  );

  // A folder in the Public area is found under Public, never under Shared
  // with me. Inside Public a person can only be made co-owner (DG-134).
  const pub = await get(gail, "/api/v1/public?limit=10");
  assert.equal(pub.status, 200, pub.body);
  const diagrams = pub.json.children.items.find(
    (f) => f.slot === "public-assets",
  );
  const patterns = await folderUnder(
    diagrams.id,
    "Patterns",
    [grant(dave, "folder-owner")],
    "inherited",
  );
  mail.calls.length = 0;
  sent = await email(gail, patterns, [dave]);
  assert.deepEqual(sent.json.items, [
    { objectId: dave.objectId, status: "sent" },
  ]);
  assert.deepEqual(mail.calls, [
    {
      objectId: dave.objectId,
      ...message("folder-owner", "public", "Patterns"),
    },
  ]);
  assert.match(mail.calls[0].html, /under <strong[^>]*>Public<\/strong>/);

  // Folder names may be longer than the email shows: shortened, still sent.
  const long = await folderUnder(area.json.root.id, "N".repeat(300), [
    grant(dave, "reader"),
  ]);
  mail.calls.length = 0;
  sent = await email(gail, long, [dave]);
  assert.deepEqual(sent.json.items, [
    { objectId: dave.objectId, status: "sent" },
  ]);
  assert.equal(mail.calls[0].subject, "A folder was shared with you in Atlas");
  assert.match(mail.calls[0].html, />N{255}…</);
});

test("sharing email: every person not sent where the directory cannot send mail (application access, development sign-in)", async (t) => {
  const { signIn, person, get, send, snapshot } = await setup(t, {
    mailEnabled: false,
  });
  const gail = await signIn(person("Gail Member"));
  const bob = await signIn(person("Bob Member"));
  const user = (p) => ({ type: "user", tenantId, objectId: p.objectId });
  const area = await get(gail, "/api/v1/personal");
  const created = await send(gail, "POST", "/api/v1/folders", {
    body: {
      parentId: area.json.root.id,
      name: "Plans",
      accessMode: "restricted",
      grants: [],
    },
  });
  assert.equal(created.status, 201, created.body);
  const id = created.json.id;
  const shared = await send(gail, "PUT", `/api/v1/folders/${id}/grants`, {
    body: {
      accessMode: "restricted",
      owners: [user(gail)],
      grants: [
        { principal: user(gail), role: "folder-owner" },
        { principal: user(bob), role: "reader" },
      ],
    },
    ifMatch: (await get(gail, `/api/v1/folders/${id}`)).headers.etag,
  });
  assert.equal(shared.status, 200, shared.body);
  // A deployment without email is no server fault: 200, nobody sent,
  // nothing written or audited.
  const before = await snapshot();
  const answer = await send(
    gail,
    "POST",
    `/api/v1/folders/${id}/grants/email`,
    { body: { recipients: [user(bob)] } },
  );
  assert.equal(answer.status, 200, answer.body);
  validateManagedModel("ShareEmailResult", answer.json);
  assert.deepEqual(answer.json, {
    items: [{ objectId: bob.objectId, status: "not-sent" }],
  });
  assert.deepEqual(await snapshot(), before);
  // Refusals still come first.
  expectError(
    await send(gail, "POST", `/api/v1/folders/${id}/grants/email`, {
      body: { recipients: [user(gail)] },
    }),
    409,
    "conflict",
  );
});

// DG-504 milestone 1: an optional Idempotency-Key on the three email writes.
// A repeat with the same key and request answers the first answer and sends
// and audits nothing; another request under the key is 409
// idempotency-conflict; a claim left sending (a crash mid-send) is 409
// idempotency-in-progress until it is 24 hours old; expired claims are
// deleted by the next claim.
test("DG-504 email request keys: the same key sends once on every email write, conflicts, stuck claims and expiry", async (t) => {
  const {
    db,
    mail,
    adminGroup,
    signIn,
    person,
    get,
    send,
    invite,
    auditsFor,
    advance,
  } = await setup(t);
  const gail = await signIn(
    person("Gail Admin", {
      groupIds: [groupId, adminGroup],
      mail: "gail@example.invalid",
    }),
  );
  const bob = await signIn(person("Bob Member"));
  const carol = await signIn(person("Carol Member"));
  const eve = person("Eve Newcomer", {
    groupIds: [],
    mail: "eve@example.invalid",
  });
  const keyed = (key) => (key ? { "Idempotency-Key": key } : {});
  const claims = async (key) =>
    (
      await db.query(
        "SELECT actor_id,operation,state,result IS NOT NULL AS stored FROM email_request_keys WHERE key=$1",
        [key],
      )
    ).rows;
  const age = (key, hours) =>
    db.query(
      `UPDATE email_request_keys SET created_at=created_at-interval '${hours} hours' WHERE key=$1`,
      [key],
    );

  // 1. The invitation email.
  const invited = await invite(gail, eve);
  assert.equal(invited.status, 201, invited.body);
  const eveId = invited.json.id;
  const invitation = (subjectId, key) =>
    send(gail, "POST", `/api/v1/admin/users/${subjectId}/invitation/email`, {
      headers: keyed(key),
    });
  const k1 = randomUUID();
  const first = await invitation(eveId, k1);
  assert.equal(first.status, 200, first.body);
  assert.equal(mail.calls.length, 1);
  assert.deepEqual(await claims(k1), [
    {
      actor_id: gail.id,
      operation: "sendInvitationEmail",
      state: "done",
      stored: true,
    },
  ]);
  // The repeat answers the same body (inside the 10-minute limit, which a
  // second send would hit) and sends and audits nothing.
  const again = await invitation(eveId, k1);
  assert.equal(again.status, 200, again.body);
  assert.deepEqual(again.json, first.json);
  assert.equal(mail.calls.length, 1);
  assert.equal(
    (await auditsFor(eveId, "admin.user.invitation-email")).length,
    1,
  );
  // The same key for another person: 409, nothing sent.
  expectError(await invitation(gail.id, k1), 409, "idempotency-conflict");
  assert.equal(mail.calls.length, 1);
  // A malformed key is 400 before anything happens.
  expectError(await invitation(eveId, "not-a-key"), 400, "invalid-request");
  // Without a key the limit answers, as before.
  expectError(await invitation(eveId), 429, "capacity-exceeded");
  assert.equal(mail.calls.length, 1);

  // A claim left sending (the server stopped mid-send): 409
  // idempotency-in-progress, nothing sent, until it is 24 hours old.
  advance(600001);
  const k2 = randomUUID();
  assert.equal((await invitation(eveId, k2)).status, 200);
  assert.equal(mail.calls.length, 2);
  await db.query(
    "UPDATE email_request_keys SET state='sending',result=NULL WHERE key=$1",
    [k2],
  );
  advance(600001);
  expectError(await invitation(eveId, k2), 409, "idempotency-in-progress");
  assert.equal(mail.calls.length, 2);
  await age(k2, 23);
  expectError(await invitation(eveId, k2), 409, "idempotency-in-progress");
  assert.equal(mail.calls.length, 2);
  // Past 24 hours the claim is gone and the key sends again.
  await age(k2, 2);
  const freed = await invitation(eveId, k2);
  assert.equal(freed.status, 200, freed.body);
  assert.equal(mail.calls.length, 3);
  assert.equal((await claims(k2))[0].state, "done");
  // An expired finished claim is deleted by the next claim of anyone.
  await age(k1, 25);
  advance(600001);
  assert.equal((await invitation(eveId, randomUUID())).status, 200);
  assert.deepEqual(await claims(k1), []);
  assert.equal(mail.calls.length, 4);
  // A request that sent nothing gives its claim back (consent missing).
  advance(600001);
  const k3 = randomUUID();
  mail.answer = new IdentityError("consent-required");
  expectError(await invitation(eveId, k3), 403, "consent-required");
  assert.deepEqual(await claims(k3), []);
  mail.answer = undefined;
  assert.equal((await invitation(eveId, k3)).status, 200);
  assert.equal((await claims(k3))[0].state, "done");

  // 2. The folder sharing email.
  const user = (p) => ({ type: "user", tenantId, objectId: p.objectId });
  const area = await get(gail, "/api/v1/personal");
  assert.equal(area.status, 200, area.body);
  const created = await send(gail, "POST", "/api/v1/folders", {
    body: {
      parentId: area.json.root.id,
      name: "Plans",
      accessMode: "restricted",
      owners: [user(gail)],
      grants: [{ principal: user(gail), role: "folder-owner" }],
    },
  });
  assert.equal(created.status, 201, created.body);
  const plans = created.json.id;
  const shared = await send(gail, "PUT", `/api/v1/folders/${plans}/grants`, {
    body: {
      accessMode: "restricted",
      owners: [user(gail)],
      grants: [
        { principal: user(gail), role: "folder-owner" },
        { principal: user(bob), role: "reader" },
        { principal: user(carol), role: "reader" },
      ],
    },
    ifMatch: (await get(gail, `/api/v1/folders/${plans}`)).headers.etag,
  });
  assert.equal(shared.status, 200, shared.body);
  const folderEmail = (recipients, key) =>
    send(gail, "POST", `/api/v1/folders/${plans}/grants/email`, {
      body: { recipients: recipients.map(user) },
      headers: keyed(key),
    });
  const mailed = mail.calls.length;
  const k4 = randomUUID();
  const toBob = await folderEmail([bob], k4);
  assert.equal(toBob.status, 200, toBob.body);
  assert.deepEqual(
    toBob.json.items.map((item) => item.status),
    ["sent"],
  );
  assert.equal(mail.calls.length, mailed + 1);
  const repeated = await folderEmail([bob], k4);
  assert.equal(repeated.status, 200, repeated.body);
  assert.deepEqual(repeated.json, toBob.json);
  assert.equal(mail.calls.length, mailed + 1);
  assert.equal((await auditsFor(plans, "folder.share-email")).length, 1);
  expectError(await folderEmail([carol], k4), 409, "idempotency-conflict");
  assert.equal(mail.calls.length, mailed + 1);
  // Without a key the email goes out again (past the per-person limit).
  advance(600001);
  assert.equal((await folderEmail([bob])).status, 200);
  assert.equal((await folderEmail([bob])).json.items[0].status, "not-sent");
  advance(600001);
  assert.equal((await folderEmail([bob])).json.items[0].status, "sent");
  assert.equal(mail.calls.length, mailed + 3);
  assert.equal((await auditsFor(plans, "folder.share-email")).length, 3);
  // Every recipient limited: nothing left, so the claim is given back.
  const k5 = randomUUID();
  assert.equal((await folderEmail([bob], k5)).json.items[0].status, "not-sent");
  assert.deepEqual(await claims(k5), []);

  // 3. The document sharing email.
  const document = await send(gail, "POST", "/api/v1/documents", {
    body: {
      folderId: area.json.root.id,
      title: "Overview",
      kind: "diagram",
      yaml: 'diagram: "1"\nnodes:\n  - id: root\nedges: []\n',
      schemaVersion: "1",
      dependencySelections: [],
    },
  });
  assert.equal(document.status, 201, document.body);
  const documentId = document.json.id;
  const access = `/api/v1/documents/${documentId}/access`;
  const granted = await send(gail, "PUT", access, {
    body: {
      grants: [
        { principal: user(bob), role: "reader" },
        { principal: user(carol), role: "reader" },
      ],
    },
    ifMatch: (await get(gail, access)).headers.etag,
  });
  assert.equal(granted.status, 200, granted.body);
  const documentEmail = (recipients, key) =>
    send(gail, "POST", `${access}/email`, {
      body: { recipients: recipients.map(user) },
      headers: keyed(key),
    });
  const before = mail.calls.length;
  const k6 = randomUUID();
  const toCarol = await documentEmail([carol], k6);
  assert.equal(toCarol.status, 200, toCarol.body);
  assert.deepEqual(
    toCarol.json.items.map((item) => item.status),
    ["sent"],
  );
  assert.equal(mail.calls.length, before + 1);
  const replayed = await documentEmail([carol], k6);
  assert.equal(replayed.status, 200, replayed.body);
  assert.deepEqual(replayed.json, toCarol.json);
  assert.equal(mail.calls.length, before + 1);
  assert.equal((await auditsFor(documentId, "document.share-email")).length, 1);
  expectError(await documentEmail([bob], k6), 409, "idempotency-conflict");
  assert.equal(mail.calls.length, before + 1);
  // The key is the caller's: the folder email's key k4 is another operation.
  const otherOperation = await documentEmail([bob], k4);
  assert.equal(otherOperation.status, 200, otherOperation.body);
  assert.equal(mail.calls.length, before + 2);
  assert.deepEqual((await claims(k4)).map((row) => row.operation).sort(), [
    "sendDocumentShareEmail",
    "sendShareEmail",
  ]);
});

test("DG-198 users table: a non-administrator gets 404 on every administration route, and nothing changes", async (t) => {
  const { mail, signIn, person, get, send, invite, snapshot, adminGroup } =
    await setup(t);
  const gail = await signIn(
    person("Gail Admin", { groupIds: [groupId, adminGroup] }),
  );
  const bob = await signIn(person("Bob Member"));
  const carol = await signIn(person("Carol Member"));
  const eve = person("Eve Newcomer", { groupIds: [] });
  const invited = await invite(gail, eve);
  assert.equal(invited.status, 201, invited.body);
  const before = await snapshot();
  // Every mounted administration route, from the route table itself: a new
  // route is covered without editing this list.
  assert.ok(adminRoutes.length >= 16);
  for (const route of adminRoutes) {
    // Every other path parameter (resourceId, DG-397's invitationId, any
    // later one) gets a random ID: a literal "{...}" is refused as an
    // invalid request target before any route runs.
    const path = route.path
      .replace("{subjectId}", invited.json.id)
      .replace(/\{[A-Za-z]+\}/g, () => randomUUID());
    const label = `${route.method} ${route.path}`;
    const response =
      route.method === "GET"
        ? await get(
            bob,
            `${path}${path.endsWith("/directory") ? "?query=Eve" : ""}`,
          )
        : await send(bob, route.method, path, {
            body: route.maxBodyBytes ? { people: [carol.id] } : undefined,
            ifMatch: `"${"a".repeat(43)}"`,
          });
    assert.equal(response.status, 404, `${label}: ${response.body}`);
    assert.equal(response.json.code, "not-found", label);
  }
  assert.deepEqual(await snapshot(), before, "nothing is written");
  assert.deepEqual(mail.calls, [], "nothing is sent");
  // Carol's session survived every sign-out and suspension attempt.
  assert.equal((await get(carol, "/api/session")).status, 200);
});

test("DG-198 users table: the invited filter lists pending invitations; revoking removes the row and ends the link, resending emails again", async (t) => {
  const {
    mail,
    signIn,
    person,
    get,
    invite,
    uninvite,
    adminUser,
    advance,
    adminGroup,
    auditsFor,
    send,
  } = await setup(t);
  const gail = await signIn(
    person("Gail Admin", { groupIds: [groupId, adminGroup] }),
  );
  const bob = await signIn(person("Bob Member"));
  const eve = person("Eve Newcomer", {
    groupIds: [],
    mail: "eve@example.invalid",
  });
  const fred = person("Fred Newcomer", { groupIds: [] });
  const eveId = (await invite(gail, eve)).json.id;
  const fredId = (await invite(gail, fred)).json.id;
  const listed = async (status) => {
    const response = await get(gail, `/api/v1/admin/users?status=${status}`);
    assert.equal(response.status, 200, response.body);
    validateAdministrationModel("AdminUserPage", response.json);
    return response.json.items;
  };
  const ids = async (status) => (await listed(status)).map((u) => u.id).sort();
  assert.deepEqual(await ids("invited"), [eveId, fredId].sort());
  // The row carries what the table shows: status, last sign-in, role.
  const row = (await listed("invited")).find((u) => u.id === eveId);
  assert.equal(row.status, "active");
  assert.equal(row.lastSignInAt, null);
  assert.deepEqual(row.administrator, { group: false, atlas: false });
  assert.notEqual(row.invitation, null);
  // Signing in ends "invited": Fred is now an ordinary active person.
  await signIn(fred);
  assert.deepEqual(await ids("invited"), [eveId]);
  assert.ok((await ids("active")).includes(fredId));
  // A non-administrator gets the same 404 on the filtered list.
  expectError(
    await get(bob, "/api/v1/admin/users?status=invited"),
    404,
    "not-found",
  );

  // Resend: a second email to the same person once the limit window passed.
  const email = () =>
    send(gail, "POST", `/api/v1/admin/users/${eveId}/invitation/email`);
  assert.equal((await email()).status, 200);
  advance(600001);
  assert.equal((await email()).status, 200);
  assert.deepEqual(
    mail.calls.map((c) => c.objectId),
    [eve.objectId, eve.objectId],
  );

  // Revoke: the row leaves the invited list and the link no longer signs
  // Eve in; a resend is refused and sends nothing.
  const { etag } = await adminUser(gail, eveId);
  const revoked = await uninvite(gail, eveId, etag);
  assert.equal(revoked.status, 200, revoked.body);
  assert.deepEqual(await ids("invited"), []);
  await assert.rejects(signIn(eve));
  advance(600001);
  expectError(await email(), 409, "conflict");
  assert.equal(mail.calls.length, 2);
  assert.equal((await auditsFor(eveId, "admin.user.uninvite")).length, 1);
});

test("DG-198 users table: bulk suspension and sign-out apply the single rules to everyone, all or nothing", async (t) => {
  const {
    signIn,
    person,
    get,
    send,
    adminUser,
    snapshot,
    auditsFor,
    createKey,
    mcp,
    db,
    adminGroup,
  } = await setup(t);
  const gail = await signIn(
    person("Gail Admin", { groupIds: [groupId, adminGroup] }),
  );
  const three = [];
  for (const name of ["Dave", "Erin", "Fran"])
    three.push(await signIn(person(`${name} Member`)));
  const keys = [];
  for (const who of three) keys.push(await createKey(who));
  const bulk = (path, body, who = gail) =>
    send(who, "POST", `/api/v1/admin/bulk/${path}`, { body });
  const sessionsAlive = async () => {
    for (const who of three)
      assert.equal(
        (await get(who, "/api/session")).status,
        200,
        who.displayName,
      );
  };
  const people = async () => {
    const list = [];
    for (const who of three) {
      const { value, etag } = await adminUser(gail, who.id);
      list.push({ subjectId: who.id, etag, value });
    }
    return list;
  };
  const entries = (list) =>
    list.map(({ subjectId, etag }) => ({ subjectId, etag }));

  // Refusals: any one refused person refuses the whole request and writes
  // nothing (one transaction).
  let state = await people();
  const before = await snapshot();
  for (const [body, status, code] of [
    // One stale ETag.
    [
      {
        reason: "Left",
        people: [
          ...entries(state.slice(0, 2)),
          { subjectId: three[2].id, etag: STALE },
        ],
      },
      412,
      "precondition-failed",
    ],
    // Oneself (self-action).
    [
      {
        reason: "Left",
        people: [
          ...entries(state),
          { subjectId: gail.id, etag: (await adminUser(gail, gail.id)).etag },
        ],
      },
      409,
      "conflict",
    ],
    // An unknown person.
    [
      {
        reason: "Left",
        people: [...entries(state), { subjectId: randomUUID(), etag: STALE }],
      },
      404,
      "not-found",
    ],
    // The same person twice.
    [
      { reason: "Left", people: [...entries(state), entries(state)[0]] },
      400,
      "invalid-request",
    ],
    // No one, and more than the limit.
    [{ reason: "Left", people: [] }, 400, "invalid-request"],
    [
      {
        reason: "Left",
        people: Array.from({ length: 51 }, () => ({
          subjectId: randomUUID(),
          etag: STALE,
        })),
      },
      400,
      "invalid-request",
    ],
    // No reason.
    [{ people: entries(state) }, 400, "invalid-request"],
  ])
    expectError(await bulk("suspension", body), status, code);
  assert.deepEqual(
    await snapshot(),
    before,
    "a refused bulk request writes nothing",
  );
  await sessionsAlive();

  // Three active people, one request (one confirmation): all suspended, one
  // audit row each under one request ID, sessions and keys revoked, a fresh
  // ETag per person in request order.
  const order = [state[2], state[0], state[1]];
  const done = await bulk("suspension", {
    reason: "Left the team",
    people: entries(order),
  });
  assert.equal(done.status, 200, done.body);
  validateAdministrationModel("BulkSuspensionResult", done.json);
  assert.equal(done.headers.etag, undefined);
  assert.deepEqual(
    done.json.items.map((i) => i.user.id),
    order.map((p) => p.subjectId),
  );
  for (const item of done.json.items) {
    assert.equal(item.user.status, "suspended");
    assert.equal(item.user.activeSessions, 0);
    assert.equal(item.user.activeApiKeys, 0);
    assert.equal(item.etag, (await adminUser(gail, item.user.id)).etag);
  }
  for (const who of three)
    expectError(await get(who, "/api/session"), 401, "authentication-required");
  for (const secret of keys) assert.equal((await mcp(secret)).status, 401);
  for (const who of three) await assert.rejects(signIn(who));
  for (const who of three)
    assert.deepEqual(await auditsFor(who.id, "admin.user.suspend"), [
      {
        actor_id: gail.id,
        details: {
          reason: "Left the team",
          revokedSessions: 1,
          revokedApiKeys: 1,
        },
      },
    ]);
  const requestIds = (
    await db.query(
      "SELECT DISTINCT request_id FROM audit WHERE action='admin.user.suspend' AND resource_id = ANY($1::uuid[])",
      [three.map((w) => w.id)],
    )
  ).rows;
  assert.equal(requestIds.length, 1, "one request ID for the batch");
  // Already suspended: the single rule (state-conflict) refuses again.
  state = await people();
  expectError(
    await bulk("suspension", { reason: "Again", people: entries(state) }),
    409,
    "conflict",
  );

  // Reactivate two and sign them in; bulk sign-out ends both at once.
  const back = three.slice(0, 2);
  for (const who of back) {
    const { etag } = await adminUser(gail, who.id);
    const r = await send(
      gail,
      "DELETE",
      `/api/v1/admin/users/${who.id}/suspension`,
      { ifMatch: etag },
    );
    assert.equal(r.status, 200, r.body);
    await signIn(who);
  }
  const beforeOut = await snapshot();
  for (const [body, status, code] of [
    [{ people: [back[0].id, randomUUID()] }, 404, "not-found"],
    [{ people: [back[0].id, back[0].id] }, 400, "invalid-request"],
    [{ people: [] }, 400, "invalid-request"],
  ])
    expectError(await bulk("sign-out", body), status, code);
  assert.deepEqual(await snapshot(), beforeOut);
  for (const who of back)
    assert.equal((await get(who, "/api/session")).status, 200);
  const out = await bulk("sign-out", { people: back.map((w) => w.id) });
  assert.equal(out.status, 200, out.body);
  validateAdministrationModel("BulkSignOutResult", out.json);
  assert.deepEqual(
    out.json.items,
    back.map((w) => ({
      subjectId: w.id,
      revokedSessions: 1,
      revokedApiKeys: 0,
    })),
  );
  for (const who of back) {
    expectError(await get(who, "/api/session"), 401, "authentication-required");
    assert.equal((await auditsFor(who.id, "admin.user.sign-out")).length, 1);
  }
});
