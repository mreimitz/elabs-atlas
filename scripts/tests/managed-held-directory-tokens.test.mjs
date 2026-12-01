import test from "node:test";
import assert from "node:assert/strict";
import {
  identityHarness,
  objectId,
  tenantId,
} from "./helpers/identity-harness.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { principalInspection } from "../../server/managed/identity.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { writeError } from "../../server/managed/routes/domain.mjs";
import {
  setActingPerson,
  withActingScope,
} from "../../server/managed/acting-person.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { adminError } from "../../server/managed/routes/admin.mjs";
import { toolError } from "../../server/managed/mcp/errors.mjs";

// Held directory tokens (owner decision 2026-10-21, "keep directory link"):
// with a vault the delegated directory keeps each person's refresh token in
// the database too, so a restart or another replica redeems it again. A
// person for whom Atlas holds and stores no Microsoft sign-in is asked to
// sign in again (403 directory-sign-in-required), never shown an outage.
const colleague = "55555555-5555-4555-8555-555555555555";
const rejects = (promise, code) =>
  assert.rejects(promise, (error) => error.code === code);
const tokens = (result) => ({
  sessionToken: result.cookies[0].value,
  csrfToken: result.cookies[1].value,
});
const acting = (person, fn) =>
  withActingScope(async () => {
    setActingPerson(person);
    return fn();
  });
// Lets queued vault writes (released, refused, rotated) settle.
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

/**
 * The vault in memory, with the repository's rules: a later sign-in (a
 * later `holdUntil`) wins, a rotation updates that sign-in only, a removal
 * with `holdUntil` removes that sign-in only. `rows` is what the database
 * would hold; tokens are kept as given (the seal has its own tests).
 */
function memoryVault() {
  const rows = new Map();
  const calls = [];
  return {
    rows,
    calls,
    async load(id) {
      calls.push(["load", id]);
      return rows.get(id) ? { ...rows.get(id) } : null;
    },
    async save(id, { refreshToken, holdUntil }) {
      calls.push(["save", id]);
      const row = rows.get(id);
      if (row && row.holdUntil > holdUntil) return false;
      rows.set(id, { refreshToken, holdUntil });
      return true;
    },
    async rotate(id, { refreshToken, holdUntil }) {
      calls.push(["rotate", id]);
      const row = rows.get(id);
      if (!row || row.holdUntil !== holdUntil) return false;
      row.refreshToken = refreshToken;
      return true;
    },
    async remove(id, { holdUntil } = {}) {
      calls.push(["remove", id]);
      const row = rows.get(id);
      if (!row || (holdUntil !== undefined && row.holdUntil !== holdUntil))
        return 0;
      rows.delete(id);
      return 1;
    },
  };
}

function delegatedHarness({ vault, input = {} } = {}) {
  const h = identityHarness({
    vault,
    input: {
      directoryAccess: "delegated",
      search: { enabled: true, groupReadPermission: null },
      absoluteSessionMs: 3600000,
      idleSessionMs: 3600000,
      ...input,
    },
  });
  h.controls.tokenExtras = { refresh_token: "first-refresh-token" };
  h.controls.me = {
    id: objectId,
    userType: "Member",
    displayName: "Test employee",
    userPrincipalName: "employee@example.test",
  };
  h.controls.profiles = {
    [colleague]: {
      id: colleague,
      displayName: "Colleague",
      mail: "colleague@example.test",
      userPrincipalName: "colleague@example.test",
    },
  };
  h.controls.userList = {
    value: [
      {
        id: colleague,
        displayName: "Colleague",
        mail: "colleague@example.test",
        userPrincipalName: "colleague@example.test",
        userType: "Member",
      },
    ],
  };
  h.reads = [];
  h.controls.onGraph = (target, options) =>
    h.reads.push({
      path: target.pathname,
      bearer: options.headers?.Authorization,
    });
  return h;
}

test("after a restart the stored sign-in reads colleagues and the person's own evidence", async () => {
  const vault = memoryVault();
  const before = delegatedHarness({ vault });
  await before.login();
  // Sign-in stores the refresh token for one absolute session; no access
  // token is ever stored.
  assert.deepEqual([...vault.rows.keys()], [objectId]);
  assert.deepEqual(Object.keys(vault.rows.get(objectId)).sort(), [
    "holdUntil",
    "refreshToken",
  ]);
  assert.equal(vault.rows.get(objectId).refreshToken, "first-refresh-token");
  // A new process (or another replica) shares nothing but the vault.
  const after = delegatedHarness({ vault });
  const evidence = await acting(objectId, () =>
    after.directory.inspect(colleague),
  );
  assert.equal(evidence.profileOnly, true);
  assert.equal(evidence.displayName, "Colleague");
  assert.deepEqual(after.controls.refreshTokens, ["first-refresh-token"]);
  assert.match(after.reads.at(-1).bearer, /^Bearer profiles-access-token-/);
  // The person's own evidence: their stored sign-in token refreshed.
  const own = await acting(objectId, () => after.directory.inspect(objectId));
  assert.equal(own.objectId, objectId);
  assert.equal(own.profileOnly, undefined);
  assert.equal(after.reads.at(-2).path, "/v1.0/me");
  // One load serves both: the person is held again in this process.
  assert.equal(vault.calls.filter(([name]) => name === "load").length, 1);
});

test("a release removes the stored row even when this process holds nothing", async () => {
  const vault = memoryVault();
  await delegatedHarness({ vault }).login();
  const other = delegatedHarness({ vault });
  await other.directory.release(objectId.toUpperCase());
  assert.equal(vault.rows.size, 0);
  await rejects(
    acting(objectId, () => other.directory.inspect(colleague)),
    "directory-sign-in-required",
  );
});

test("Entra's refusal of the stored token removes it, and the person signs in again", async () => {
  const vault = memoryVault();
  await delegatedHarness({ vault }).login();
  const h = delegatedHarness({ vault });
  h.controls.refreshFailure = true;
  // Nobody acting (a session check): the refusal is an outage, and the
  // stored row goes.
  await rejects(h.directory.inspect(objectId), "identity-unavailable");
  await settle();
  assert.equal(vault.rows.size, 0);
  await rejects(
    acting(objectId, () => h.directory.inspect(objectId)),
    "directory-sign-in-required",
  );
  // A fresh sign-in stores a new row again.
  h.controls.refreshFailure = false;
  await h.login();
  assert.equal(vault.rows.get(objectId).refreshToken, "first-refresh-token");
});

test("a token Entra rotates replaces the stored one for that sign-in only", async () => {
  const vault = memoryVault();
  await delegatedHarness({ vault }).login();
  const stored = vault.rows.get(objectId).holdUntil;
  const h = delegatedHarness({ vault });
  await h.directory.inspect(objectId);
  assert.deepEqual(vault.rows.get(objectId), {
    refreshToken: "rotated-refresh-token-1",
    holdUntil: stored,
  });
  // A rotation never revives a row removed meanwhile.
  vault.rows.delete(objectId);
  h.advance(271000);
  await h.directory.inspect(objectId);
  assert.equal(vault.rows.size, 0);
  assert.ok(vault.calls.some(([name]) => name === "rotate"));
});

test("a stored sign-in whose hold has ended is never used, and its row goes", async () => {
  const vault = memoryVault();
  await delegatedHarness({ vault }).login();
  const h = delegatedHarness({ vault });
  // Loaded within its hold ...
  await h.directory.inspect(objectId);
  assert.equal(vault.rows.size, 1);
  // ... and removed once the hold has ended.
  h.advance(3600001);
  await rejects(h.directory.inspect(objectId), "identity-unavailable");
  await settle();
  assert.equal(vault.rows.size, 0);
  // A row already past its hold when loaded is none.
  vault.rows.set(objectId, {
    refreshToken: "first-refresh-token",
    holdUntil: Date.now() - 1,
  });
  const late = delegatedHarness({ vault });
  await rejects(
    acting(objectId, () => late.directory.inspect(colleague)),
    "directory-sign-in-required",
  );
  assert.equal(late.controls.refreshes ?? 0, 0);
});

test("without a vault a restart holds nothing; a failing vault is an outage, not a sign-in", async () => {
  const before = delegatedHarness();
  await before.login();
  const after = delegatedHarness();
  await rejects(after.directory.inspect(objectId), "identity-unavailable");
  await rejects(
    acting(objectId, () => after.directory.inspect(colleague)),
    "directory-sign-in-required",
  );
  // The database being down is never "sign in again".
  const failing = {
    ...memoryVault(),
    load: async () => {
      throw new StoreError("store-unavailable");
    },
  };
  const down = delegatedHarness({ vault: failing });
  await rejects(
    acting(objectId, () => down.directory.inspect(colleague)),
    "identity-unavailable",
  );
  // A vault that cannot store keeps the sign-in in this process.
  const refusing = {
    ...memoryVault(),
    save: async () => {
      throw new StoreError("store-unavailable");
    },
  };
  const h = delegatedHarness({ vault: refusing });
  await h.login();
  assert.equal(
    (await acting(objectId, () => h.directory.inspect(colleague))).profileOnly,
    true,
  );
});

// The folder grant path with the real delegated directory (as composition
// wires it: principalInspection) and the harness storage.
function serviceStore(store) {
  const wrap = (tx, writable) => ({
    canWrite() {
      return Boolean(writable);
    },
    write() {
      if (!writable) throw new StoreError("read-only-transaction");
    },
    sessions: { getValid: (input) => tx.sessions.getValid(input) },
    subjects: { get: (id) => tx.subjects.get(id) },
    administration: { byObjects: async () => new Map() },
    readModels: {
      withMetadataBudget: () => ({
        subjects: { get: ({ id }) => tx.subjects.get(id) },
        metadataConsumption: () => ({ total: 0, headers: 0 }),
      }),
    },
  });
  return {
    read: (fn) => store.read((tx) => fn(wrap(tx, false))),
    transaction: (fn) => store.transaction((tx) => fn(wrap(tx, true))),
  };
}
async function grantColleague(h) {
  const actor = await h.identity.authenticate(tokens(await h.login()));
  const services = createFolderServices({
    store: serviceStore(h.store),
    clock: h.store.clock,
    tenantId,
    directory: principalInspection(h.directory),
    administratorEvidence: { check: async () => ({ administrator: true }) },
  });
  const user = (id) => ({ type: "user", tenantId, objectId: id });
  return {
    actor,
    attempt: () =>
      acting(objectId, () =>
        services.create({
          actor,
          requestId: "r",
          input: {
            parentId: null,
            name: "Root",
            accessMode: "restricted",
            owners: [user(objectId)],
            grants: [
              { principal: user(objectId), role: "folder-owner" },
              { principal: user(colleague), role: "reader" },
            ],
          },
        }),
      ),
  };
}
const publicOf = async (promise) => {
  try {
    await promise;
  } catch (error) {
    return publicError(writeError(error));
  }
  assert.fail("expected a refusal");
};

test("granting or searching with no held or stored sign-in is 403 directory-sign-in-required", async () => {
  const h = delegatedHarness({ vault: memoryVault() });
  const { attempt } = await grantColleague(h);
  // A restart without the stored row: nothing held, nothing stored.
  await h.directory.release(objectId);
  const refusal = await publicOf(attempt());
  assert.deepEqual(refusal, {
    status: 403,
    code: "directory-sign-in-required",
    message:
      "Atlas needs you to sign in again before it can look people up in the Microsoft directory.",
  });
  // The text names no token, person or Microsoft answer.
  assert.doesNotMatch(JSON.stringify(refusal), /token|Bearer|55555555/);
  const search = principalInspection(h.directory);
  const searched = await publicOf(
    acting(objectId, () => search.search({ query: "Coll", limit: 5 })),
  );
  assert.equal(searched.status, 403);
  assert.equal(searched.code, "directory-sign-in-required");
  const members = await publicOf(
    acting(objectId, () => search.searchMembers({ query: "Coll", limit: 5 })),
  );
  assert.equal(members.code, "directory-sign-in-required");
});

test("with a sign-in held, a Graph failure stays 503 service-unavailable", async () => {
  const h = delegatedHarness({ vault: memoryVault() });
  const { attempt } = await grantColleague(h);
  h.controls.profiles[colleague] = 503;
  const refusal = await publicOf(attempt());
  assert.equal(refusal.status, 503);
  assert.equal(refusal.code, "service-unavailable");
  // A token endpoint that cannot be reached is an outage too.
  h.controls.profiles[colleague] = undefined;
  const cold = delegatedHarness({ vault: memoryVault() });
  const second = await grantColleague(cold);
  cold.controls.refreshNetworkFailure = true;
  const down = await publicOf(second.attempt());
  assert.equal(down.status, 503);
  assert.equal(down.code, "service-unavailable");
});

test("MCP and administration answer the same 403 with advice to sign in again", () => {
  const error = new IdentityError("directory-sign-in-required");
  assert.equal(publicError(adminError(error)).status, 403);
  assert.equal(publicError(adminError(error)).code, error.code);
  const result = toolError(error, { requestId: "r" });
  assert.equal(result.isError, true);
  const body = JSON.parse(result.content[0].text);
  assert.equal(body.code, "directory-sign-in-required");
  assert.match(body.hint, /sign in to Atlas in a browser/);
});
