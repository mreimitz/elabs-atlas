// DG-400 S3: SCIM groups decide admission and linking, over in-memory
// fakes. The projection (identity-port/scim-admission.mjs), the SCIM
// create's linking hook (identity-port/scim-deactivation.mjs), the single
// sign-on resolver while SCIM is in use (identity-port/better-auth.mjs) and
// the "SCIM in use" switch (provisioning-tokens.mjs). PostgreSQL and HTTP
// evidence lives in scripts/integration/managed-scim.test.mjs.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import {
  SCIM_ADMISSION_AUDIT_ACTION,
  SCIM_ROLES,
  createScimAdmissionProjection,
} from "../../server/managed/identity-port/scim-admission.mjs";
import { createScimIdentityHooks } from "../../server/managed/identity-port/scim-deactivation.mjs";
import { scimRequestContext } from "../../server/managed/identity-port/scim.mjs";
import {
  SAML_PROVIDER_ID,
  SSO_PROVIDER_ID,
  resolveSsoUser,
} from "../../server/managed/identity-port/better-auth.mjs";
import { createScimInUse } from "../../server/managed/provisioning-tokens.mjs";
import {
  setRequestId,
  withRequestIdScope,
} from "../../server/managed/request-id.mjs";

const TENANT = randomUUID();
const NOW = Date.parse("2026-12-19T10:00:00Z");
const SSO = Object.freeze({
  protocol: "oidc",
  groupsClaim: "groups",
  admissionGroups: ["grp-admit"],
  administratorGroups: ["grp-admin"],
});

/** The engine's `database` over arrays: equality filters only. */
function fakeDatabase(seed = {}) {
  const tables = new Map(
    Object.entries(seed).map(([model, rows]) => [model, [...rows]]),
  );
  const rows = (model) => {
    if (!tables.has(model)) tables.set(model, []);
    return tables.get(model);
  };
  const matches = (row, where = []) =>
    where.every(({ field, value }) => row[field] === value);
  const calls = [];
  return {
    tables,
    calls,
    rows,
    async findOne({ model, where }) {
      calls.push(["findOne", model]);
      return rows(model).find((row) => matches(row, where)) ?? null;
    },
    async findMany({ model, where, limit }) {
      calls.push(["findMany", model]);
      const found = rows(model).filter((row) => matches(row, where));
      return limit ? found.slice(0, limit) : found;
    },
    async create({ model, data }) {
      calls.push(["create", model]);
      const row = { id: randomUUID(), ...data };
      rows(model).push(row);
      return row;
    },
    async update({ model, where, update }) {
      calls.push(["update", model]);
      const row = rows(model).find((candidate) => matches(candidate, where));
      if (row) Object.assign(row, update);
      return row ?? null;
    },
    async deleteMany({ model, where }) {
      calls.push(["deleteMany", model]);
      const kept = rows(model).filter((row) => !matches(row, where));
      const removed = rows(model).length - kept.length;
      tables.set(model, kept);
      return removed;
    },
  };
}

/** An Atlas store that records audit rows and whether a transaction ran. */
function fakeStore({ tokenId, creator }) {
  const state = { audit: [], transactions: 0 };
  return {
    state,
    async transaction(fn) {
      state.transactions++;
      const pending = [];
      await fn({
        provisioningTokens: {
          creator: async ({ tenantId, id }) =>
            tenantId === TENANT && id === tokenId ? creator : null,
        },
        audit: { append: async (row) => pending.push(row) },
      });
      state.audit.push(...pending);
    },
  };
}

function projectionFixture() {
  const tokenId = randomUUID();
  const creator = randomUUID();
  const store = fakeStore({ tokenId, creator });
  const logs = [];
  const projection = createScimAdmissionProjection({
    sso: SSO,
    store,
    tenantId: TENANT,
    clock: () => NOW,
    log: (entry) => logs.push(entry),
  });
  const context = () => Object.freeze({ tokenId, admissionChanges: new Map() });
  const inRequest = (ctx, fn) =>
    withRequestIdScope(() => {
      setRequestId("scim-req-s3");
      return scimRequestContext.run(ctx, fn);
    });
  return { projection, store, logs, tokenId, creator, context, inRequest };
}

const grant = (role) => ({
  source: { type: "group", id: randomUUID(), displayName: "x" },
  role,
});
const group = (externalId, displayName = "Group") => ({
  source: {
    type: "group",
    id: randomUUID(),
    ...(externalId === undefined ? {} : { externalId }),
    displayName,
  },
});

test("the projection refuses to build without the groups, a store, the tenant or a clock", () => {
  const store = { transaction: async () => {} };
  assert.throws(() =>
    createScimAdmissionProjection({ store, tenantId: TENANT }),
  );
  assert.throws(() =>
    createScimAdmissionProjection({ sso: SSO, tenantId: TENANT }),
  );
  assert.throws(() =>
    createScimAdmissionProjection({ sso: SSO, store, tenantId: "x" }),
  );
  assert.throws(() =>
    createScimAdmissionProjection({
      sso: SSO,
      store,
      tenantId: TENANT,
      clock: 5,
    }),
  );
});

test("roles.map matches a group's externalId only: administrator, admission, anything else nothing", () => {
  const { projection, logs } = projectionFixture();
  assert.deepEqual(projection.roles.map(group("grp-admin")), [
    SCIM_ROLES.administrator,
  ]);
  assert.deepEqual(projection.roles.map(group("grp-admit")), [
    SCIM_ROLES.member,
  ]);
  assert.deepEqual(projection.roles.map(group("grp-other")), []);
  // A display name never matches, even one equal to a mapped group.
  assert.deepEqual(projection.roles.map(group("grp-other", "grp-admin")), []);
  assert.deepEqual(projection.roles.map(group("", "grp-admit")), []);
  assert.equal(projection.roles.exists({ role: SCIM_ROLES.member }), true);
  assert.equal(
    projection.roles.exists({ role: SCIM_ROLES.administrator }),
    true,
  );
  assert.equal(projection.roles.exists({ role: "atlas.owner" }), false);
  // Only the empty externalId logged here (a matched or unmapped group is
  // not an unmatched one).
  assert.equal(logs.length, 1);
});

test("a group without externalId admits nobody and is logged once per group, by ID, never by name", () => {
  const { projection, logs } = projectionFixture();
  const first = group(undefined, "grp-admit");
  assert.deepEqual(projection.roles.map(first), []);
  assert.deepEqual(projection.roles.map(first), []);
  const second = group(undefined, "Secret Team Name");
  assert.deepEqual(projection.roles.map(second), []);
  assert.deepEqual(logs, [
    {
      event: "scim-group-unmatched",
      reason: "no-external-id",
      groupId: first.source.id,
    },
    {
      event: "scim-group-unmatched",
      reason: "no-external-id",
      groupId: second.source.id,
    },
  ]);
  assert.equal(JSON.stringify(logs).includes("Secret Team Name"), false);
  // A throwing logger never changes the decision.
  const quiet = createScimAdmissionProjection({
    sso: SSO,
    store: { transaction: async () => {} },
    tenantId: TENANT,
    log: () => {
      throw new Error("log down");
    },
  });
  assert.deepEqual(quiet.roles.map(group(undefined)), []);
});

test("reconcileUser writes the decision: created, administrator changed, deleted when inactive or ungrouped", async () => {
  const { projection, context, inRequest } = projectionFixture();
  const database = fakeDatabase();
  const userId = randomUUID();
  const member = () => database.rows("atlasSsoMember");
  const reconcile = (state) =>
    inRequest(context(), () =>
      projection.reconcileUser({ userId, sources: [], ...state }, { database }),
    );

  await reconcile({ active: true, grants: [grant(SCIM_ROLES.member)] });
  assert.equal(member().length, 1);
  assert.equal(member()[0].userId, userId);
  assert.equal(member()[0].administrator, false);
  assert.equal(member()[0].decidedAt.getTime(), NOW);

  await reconcile({
    active: true,
    grants: [grant(SCIM_ROLES.member), grant(SCIM_ROLES.administrator)],
  });
  assert.equal(member().length, 1);
  assert.equal(member()[0].administrator, true);

  // Unchanged: no write at all.
  const before = database.calls.length;
  await reconcile({ active: true, grants: [grant(SCIM_ROLES.administrator)] });
  assert.deepEqual(
    database.calls.slice(before).map(([kind]) => kind),
    ["findOne"],
  );

  // Inactive: the grants never admit (the plugin maps none, but even so).
  await reconcile({ active: false, grants: [grant(SCIM_ROLES.member)] });
  assert.equal(member().length, 0);

  await reconcile({ active: true, grants: [grant(SCIM_ROLES.member)] });
  assert.equal(member().length, 1);
  await reconcile({ active: true, grants: [] });
  assert.equal(member().length, 0);
});

test("reconcileUser outside a SCIM request, or without a user, flag or database, throws and writes nothing", async () => {
  const { projection, context, inRequest } = projectionFixture();
  const database = fakeDatabase();
  const input = { userId: randomUUID(), active: true, sources: [], grants: [] };
  await assert.rejects(
    projection.reconcileUser(input, { database }),
    /No verified SCIM request/,
  );
  await assert.rejects(
    inRequest(context(), () =>
      projection.reconcileUser({ ...input, userId: "x" }, { database }),
    ),
    TypeError,
  );
  await assert.rejects(
    inRequest(context(), () =>
      projection.reconcileUser({ ...input, active: "yes" }, { database }),
    ),
    TypeError,
  );
  await assert.rejects(
    inRequest(context(), () => projection.reconcileUser(input, {})),
    TypeError,
  );
  assert.equal(database.calls.length, 0);
});

test("afterCommit audits each changed person once, the token's creator as actor; an unchanged one is not audited", async () => {
  const { projection, store, context, inRequest, creator } =
    projectionFixture();
  const database = fakeDatabase();
  const admitted = randomUUID();
  const promoted = randomUUID();
  const unchanged = randomUUID();
  const bounced = randomUUID();
  database
    .rows("atlasSsoMember")
    .push(
      { id: randomUUID(), userId: promoted, administrator: false },
      { id: randomUUID(), userId: unchanged, administrator: false },
    );
  const ctx = context();
  await inRequest(ctx, async () => {
    const reconcile = (userId, active, roles) =>
      projection.reconcileUser(
        { userId, active, sources: [], grants: roles.map(grant) },
        { database },
      );
    await reconcile(admitted, true, [SCIM_ROLES.member]);
    await reconcile(promoted, true, [SCIM_ROLES.administrator]);
    await reconcile(unchanged, true, [SCIM_ROLES.member]);
    // Admitted and removed again in the same request: no net change.
    await reconcile(bounced, true, [SCIM_ROLES.member]);
    await reconcile(bounced, false, []);
    // Reconciled a second time in the same request: one entry, still a change.
    await reconcile(admitted, true, [SCIM_ROLES.member]);
    await projection.afterCommit(ctx);
  });
  assert.equal(store.state.transactions, 1);
  const rows = store.state.audit.map((row) => ({
    actorId: row.actorId,
    action: row.action,
    resourceId: row.resourceId,
    requestId: row.requestId,
    details: row.details,
  }));
  assert.deepEqual(rows, [
    {
      actorId: creator,
      action: SCIM_ADMISSION_AUDIT_ACTION,
      resourceId: TENANT,
      requestId: "scim-req-s3",
      details: { userId: admitted, admitted: true, administrator: false },
    },
    {
      actorId: creator,
      action: SCIM_ADMISSION_AUDIT_ACTION,
      resourceId: TENANT,
      requestId: "scim-req-s3",
      details: { userId: promoted, admitted: true, administrator: true },
    },
  ]);
});

test("a retried engine transaction is audited once, with the last attempt's decision", async () => {
  const { projection, store, context, inRequest } = projectionFixture();
  const userId = randomUUID();
  const ctx = context();
  await inRequest(ctx, async () => {
    // First attempt: admitted as administrator, then rolled back.
    const first = fakeDatabase();
    await projection.reconcileUser(
      {
        userId,
        active: true,
        sources: [],
        grants: [grant(SCIM_ROLES.administrator)],
      },
      { database: first },
    );
    // Second attempt on the state before the request: admitted as member.
    const second = fakeDatabase();
    await projection.reconcileUser(
      { userId, active: true, sources: [], grants: [grant(SCIM_ROLES.member)] },
      { database: second },
    );
    await projection.afterCommit(ctx);
  });
  assert.deepEqual(
    store.state.audit.map((row) => row.details),
    [{ userId, admitted: true, administrator: false }],
  );
});

test("afterCommit with nothing changed opens no transaction; a foreign token throws", async () => {
  const { projection, store, context, tokenId } = projectionFixture();
  await projection.afterCommit(context());
  await projection.afterCommit({ tokenId, admissionChanges: undefined });
  assert.equal(store.state.transactions, 0);
  const changes = new Map([
    [
      randomUUID(),
      {
        before: { admitted: false, administrator: false },
        after: { admitted: true, administrator: false },
      },
    ],
  ]);
  await assert.rejects(
    projection.afterCommit({
      tokenId: randomUUID(),
      admissionChanges: changes,
    }),
    /not this tenant's/,
  );
  assert.equal(store.state.audit.length, 0);
});

// --- Linking: the SCIM create's resolveUser ---------------------------------

function linkFixture({
  owner = false,
  accounts = [SSO_PROVIDER_ID],
  marker = "ada@example.test",
  scimUser = false,
  providerId = SSO_PROVIDER_ID,
} = {}) {
  const userId = randomUUID();
  const database = fakeDatabase({
    user: [{ id: userId, email: "ada@example.test", atlasOwner: owner }],
    account: accounts.map((kind) => ({
      id: randomUUID(),
      userId,
      providerId: kind,
    })),
    atlasAssertedEmail: marker
      ? [{ id: randomUUID(), userId, email: marker, source: "sso" }]
      : [],
    scimUser: scimUser ? [{ id: randomUUID(), userId }] : [],
  });
  const hooks = createScimIdentityHooks({
    store: { transaction: async () => {} },
    tenantId: TENANT,
    clock: () => NOW,
    ssoProviderId: providerId,
  });
  const resolve = (primaryEmail = "Ada@Example.test") =>
    hooks.resolveUser(
      { resource: { userName: "ada", primaryEmail } },
      { database },
    );
  return { userId, resolve };
}

test("a SCIM create links to the single sign-on person with the marker for that address, managing the profile", async () => {
  const { userId, resolve } = linkFixture();
  assert.deepEqual(await resolve(), {
    action: "link",
    userId,
    profile: "manage",
  });
  const saml = linkFixture({
    accounts: [SAML_PROVIDER_ID],
    providerId: SAML_PROVIDER_ID,
  });
  assert.equal((await saml.resolve()).action, "link");
});

test("a SCIM create never takes over the owner, a password or Google person, two accounts, an unasserted address or a SCIM-linked person", async () => {
  const create = { action: "create" };
  const cases = {
    owner: linkFixture({ owner: true }),
    password: linkFixture({ accounts: ["credential"] }),
    google: linkFixture({ accounts: ["google"] }),
    twoAccounts: linkFixture({ accounts: [SSO_PROVIDER_ID, "credential"] }),
    noAccount: linkFixture({ accounts: [] }),
    noMarker: linkFixture({ marker: null }),
    otherMarker: linkFixture({ marker: "someone@example.test" }),
    alreadyScim: linkFixture({ scimUser: true }),
    otherProtocol: linkFixture({ providerId: SAML_PROVIDER_ID }),
    noProvider: linkFixture({ providerId: null }),
  };
  for (const [name, fixture] of Object.entries(cases))
    assert.deepEqual(await fixture.resolve(), create, name);
  // No address, or one nobody has: create.
  const plain = linkFixture();
  assert.deepEqual(await plain.resolve(""), create);
  assert.deepEqual(await plain.resolve("bob@example.test"), create);
});

// --- Single sign-on while SCIM is in use ------------------------------------

const ACCOUNT_ID = "sub-ada";
function ssoFixture({
  account = true,
  member = true,
  scimActive = true,
  scimUser = true,
  owner = false,
  otherAccount = false,
  marker = false,
} = {}) {
  const userId = randomUUID();
  const database = fakeDatabase({
    user: [{ id: userId, email: "ada@example.test", atlasOwner: owner }],
    account: [
      ...(account
        ? [
            {
              id: randomUUID(),
              userId,
              providerId: SSO_PROVIDER_ID,
              accountId: ACCOUNT_ID,
            },
          ]
        : []),
      ...(otherAccount
        ? [{ id: randomUUID(), userId, providerId: "credential" }]
        : []),
    ],
    atlasSsoMember: member
      ? [{ id: randomUUID(), userId, administrator: false }]
      : [],
    scimUser: scimUser
      ? [{ id: randomUUID(), userId, active: scimActive }]
      : [],
    atlasAssertedEmail: marker
      ? [{ id: randomUUID(), userId, email: "old@example.test", source: "sso" }]
      : [],
  });
  return { userId, database };
}
const signIn = ({
  groups = [],
  signed = "ada@example.test",
  info = "ada@example.test",
} = {}) => ({
  protocol: "oidc",
  accountKey: { issuer: "https://idp.example.test", accountId: ACCOUNT_ID },
  providerUser: { email: info, name: "Ada" },
  verifiedIdTokenClaims: { email: signed, groups },
});
const scimOn = resolveSsoUser({ sso: SSO }, () => NOW, {
  scimInUse: async () => true,
});
const scimOff = resolveSsoUser({ sso: SSO }, () => NOW, {
  scimInUse: async () => false,
});

test("with SCIM in use the claim no longer decides: SCIM admits without the claim and refuses despite it", async () => {
  const admitted = ssoFixture();
  assert.deepEqual(await scimOn(signIn(), { database: admitted.database }), {
    action: "continue",
  });
  // The sign-in wrote no decision.
  assert.equal(admitted.database.rows("atlasSsoMember").length, 1);
  assert.equal(
    admitted.database.rows("atlasSsoMember")[0].administrator,
    false,
  );
  const withAdminClaim = ssoFixture();
  await scimOn(signIn({ groups: ["grp-admin"] }), {
    database: withAdminClaim.database,
  });
  assert.equal(
    withAdminClaim.database.rows("atlasSsoMember")[0].administrator,
    false,
  );

  for (const [name, state] of Object.entries({
    noDecision: { member: false },
    inactive: { scimActive: false },
    noScimUser: { scimUser: false },
  })) {
    const fixture = ssoFixture(state);
    assert.deepEqual(
      await scimOn(signIn({ groups: ["grp-admit", "grp-admin"] }), {
        database: fixture.database,
      }),
      { action: "reject", code: "access_denied" },
      name,
    );
  }
  // SCIM not in use: the claim decides as before.
  const legacy = ssoFixture({ member: false });
  assert.deepEqual(
    await scimOff(signIn({ groups: ["grp-admit"] }), {
      database: legacy.database,
    }),
    { action: "continue" },
  );
  assert.equal(legacy.database.rows("atlasSsoMember").length, 1);
  assert.deepEqual(await scimOff(signIn(), { database: legacy.database }), {
    action: "reject",
    code: "access_denied",
  });
});

test("an admitted sign-in records the asserted-email marker only for the signed address equal to the stored one", async () => {
  const fixture = ssoFixture({ marker: true });
  await scimOn(signIn({ signed: "ADA@example.test" }), {
    database: fixture.database,
  });
  assert.deepEqual(
    fixture.database
      .rows("atlasAssertedEmail")
      .map((row) => [row.userId, row.email, row.source]),
    [[fixture.userId, "ada@example.test", "sso"]],
  );
  // A user info address without the signed claim: no marker.
  const unsigned = ssoFixture();
  await scimOn(signIn({ signed: null }), { database: unsigned.database });
  assert.equal(unsigned.database.rows("atlasAssertedEmail").length, 0);
  const other = ssoFixture();
  await scimOn(signIn({ signed: "eve@example.test" }), {
    database: other.database,
  });
  assert.equal(other.database.rows("atlasAssertedEmail").length, 0);
});

test("with SCIM in use a new single sign-on account links only to the directory's admitted person, keeping their profile", async () => {
  const fixture = ssoFixture({ account: false });
  assert.deepEqual(await scimOn(signIn(), { database: fixture.database }), {
    action: "link",
    userId: fixture.userId,
    profile: "preserve",
  });
  assert.equal(fixture.database.rows("user").length, 1);
  assert.equal(fixture.database.rows("atlasAssertedEmail").length, 1);

  const notLinked = { action: "reject", code: "account_not_linked" };
  const denied = { action: "reject", code: "access_denied" };
  const cases = [
    ["owner", { owner: true }, signIn(), notLinked],
    ["password person", { otherAccount: true }, signIn(), notLinked],
    ["not provisioned", { scimUser: false }, signIn(), notLinked],
    [
      "user info address differs from the signed one",
      {},
      signIn({ signed: "eve@example.test" }),
      notLinked,
    ],
    ["unsigned address", {}, signIn({ signed: null }), notLinked],
    ["no decision", { member: false }, signIn(), denied],
    ["inactive", { scimActive: false }, signIn(), denied],
    [
      "nobody with that address",
      {},
      signIn({ info: "bob@example.test", signed: "bob@example.test" }),
      denied,
    ],
    ["no address", {}, signIn({ info: null }), denied],
  ];
  for (const [name, state, input, answer] of cases) {
    const { database } = ssoFixture({ account: false, ...state });
    assert.deepEqual(await scimOn(input, { database }), answer, name);
    assert.equal(database.rows("atlasAssertedEmail").length, 0, name);
  }
});

// --- SCIM in use ------------------------------------------------------------

test("SCIM is in use from the first token on, and stays so for the process", async () => {
  let created = false;
  let reads = 0;
  const store = {
    async read(fn) {
      reads++;
      return fn({
        provisioningTokens: {
          anyCreated: async ({ tenantId }) => {
            assert.equal(tenantId, TENANT);
            return created;
          },
        },
      });
    },
  };
  const inUse = createScimInUse({ store, tenantId: TENANT });
  assert.equal(await inUse(), false);
  assert.equal(await inUse(), false);
  assert.equal(reads, 2);
  created = true;
  assert.equal(await inUse(), true);
  // Revoking every token later does not return the sign-on claim's say.
  created = false;
  assert.equal(await inUse(), true);
  assert.equal(reads, 3);
});
