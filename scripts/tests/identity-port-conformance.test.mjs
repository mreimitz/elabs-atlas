// Identity port conformance (DG-395, contract D in docs/managed-identity.md).
//
// Every registered adapter runs the cases of
// scripts/tests/fixtures/identity-port/conformance-cases.md here, through the
// adapter the way composition builds it, minus the cases its `capabilities`
// exclude. Each fixture puts the adapter over the shared in-memory store
// harness; directory faults are the adapter's own where it has them (the
// Entra fixture's Graph fake) and a wrapper around the adapter's directory
// otherwise. Entra runs twice: application directory access without people
// search (the configuration default), and delegated access with a held-token
// vault and people search (what the Azure template deploys). Case 25 (two
// people with one provider subject) runs over the harness store's model of
// the subject key index (schema 103); managed-subject-key-migration.test.mjs
// proves the index itself on PostgreSQL.
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import * as oidc from "openid-client";
import {
  configInput,
  groupId,
  identityHarness,
  memoryStore,
} from "./helpers/identity-harness.mjs";
import {
  assembleIdentity,
  createCredentialRevocations,
  sessionAccess,
} from "../../server/managed/identity.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import {
  betterAuthInput,
  fakeBetterAuthEngine,
  withEngineSessions,
} from "./helpers/better-auth-fake.mjs";
import { keyWithCertificate } from "../saml-certificate.mjs";
import {
  IDENTITY_CAPABILITIES,
  IDENTITY_PROVIDER_KINDS,
  betterAuthIdentityAdapter,
  entraIdentityAdapter,
  identityProviderKind,
  isIdentityAdapter,
  selectIdentityAdapter,
} from "../../server/managed/identity-port/index.mjs";
import {
  createApiKeyAuthentication,
  generateApiKeySecret,
  hashApiKeySecret,
  registerApiKeyRevocation,
} from "../../server/managed/api-keys.mjs";
import { createServiceContext } from "../../server/managed/service-context.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import {
  BETTER_AUTH_IDENTITY_ENVIRONMENT,
  IDENTITY_ENVIRONMENT,
  loadManagedConfig,
} from "../../server/managed/config.mjs";
import { composeFromConfig } from "../../server/managed/start.mjs";
import {
  setActingPerson,
  withActingScope,
} from "../../server/managed/acting-person.mjs";

process.env.ATLAS_DEV_IDENTITY = "1";
const { DEVELOPMENT_USERS, createDevelopmentIdentityProvider } =
  await import("../../server/managed/dev-identity.mjs");

const MIN = 60000;
const HOURS_6 = 6 * 3600000;
const DEV_ORIGIN = "http://localhost:6181";
const code = (expected) => (error) => error?.code === expected;
// A directory read inside a request of `person`, as the request pipeline runs
// it (delegated access reads with that person's held token).
const acting = (person, fn) =>
  withActingScope(async () => {
    setActingPerson(person);
    return fn();
  });
// Lets queued vault writes (stored, released) settle.
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
const tokens = (result) => ({
  sessionToken: result.cookies[0].value,
  csrfToken: result.cookies[1].value,
});

// The adapter's directory with test faults: `incomplete` answers evidence
// with `complete: false`, `down` makes readiness false, and (for adapters
// without their own fake) `outage` and `lost` fail inspection the way an
// unreachable directory and a definitive refusal do.
function faulty(directory, flags) {
  const wrapped = {};
  for (const [name, value] of Object.entries(directory))
    wrapped[name] =
      typeof value === "function"
        ? (...args) => value.apply(directory, args)
        : value;
  wrapped.inspect = async (...args) => {
    if (flags.outage) throw new Error("test directory outage");
    if (flags.lost) throw new IdentityError("authentication-required");
    const answer = await directory.inspect(...args);
    return flags.incomplete ? { ...answer, complete: false } : answer;
  };
  wrapped.ready = async () => !flags.down && (await directory.ready());
  return wrapped;
}

// The harness store plus active invitations (DG-130): `invite` records a
// known subject row with an active invitation, as the administration
// service does before the person first signs in.
function invitationStore(store, identityProvider = "entra") {
  const invited = new Set();
  // As PostgreSQL reads it: `invited` is derived from the invitation rows on
  // every read of a subject, never stored on the subject itself.
  const derived = (row) => row && { ...row, invited: invited.has(row.id) };
  const withInvitations = (tx) => ({
    ...tx,
    subjects: {
      ...tx.subjects,
      get: async (id) => derived(await tx.subjects.get(id)),
      find: async (input) => derived(await tx.subjects.find(input)),
      invited: async (id) => invited.has(id),
    },
  });
  return {
    ...store,
    read: (fn) => store.read((tx) => fn(withInvitations(tx))),
    transaction: (fn, options) =>
      store.transaction((tx) => fn(withInvitations(tx)), options),
    invite({ tenantId, objectId }) {
      const id = randomUUID();
      invited.add(id);
      store.state.subjects.set(id, {
        id,
        tenantId,
        objectId,
        displayName: "Invited person",
        eligibilityRevokedAt: null,
        // DG-397: as the administration service records it, under the
        // composed identity's kind (DG-396 carry-over 4).
        identityProvider,
        externalSubject: null,
      });
    },
  };
}

// The held-token vault in memory, with the repository's rules as in
// managed-held-directory-tokens.test.mjs: a later sign-in wins, a rotation
// updates that sign-in only, a removal with `holdUntil` removes that sign-in
// only. Tokens are kept as given (the seal has its own tests).
function memoryVault() {
  const rows = new Map();
  return {
    rows,
    async load(id) {
      return rows.get(id) ? { ...rows.get(id) } : null;
    },
    async save(id, { refreshToken, holdUntil }) {
      const row = rows.get(id);
      if (row && row.holdUntil > holdUntil) return false;
      rows.set(id, { refreshToken, holdUntil });
      return true;
    },
    async rotate(id, { refreshToken, holdUntil }) {
      const row = rows.get(id);
      if (!row || row.holdUntil !== holdUntil) return false;
      row.refreshToken = refreshToken;
      return true;
    },
    async remove(id, { holdUntil } = {}) {
      const row = rows.get(id);
      if (!row || (holdUntil !== undefined && row.holdUntil !== holdUntil))
        return 0;
      rows.delete(id);
      return 1;
    },
  };
}

// Colleagues in the delegated Graph fake: each has a basic profile, and
// people search finds them by name.
const COLLEAGUES = [
  ["55555555-5555-4555-8555-555555555555", "Colleague Ada"],
  ["77777777-7777-4777-8777-777777777777", "Colleague Bo"],
  ["88888888-8888-4888-8888-888888888888", "Colleague Cy"],
].map(([id, displayName]) => ({
  id,
  displayName,
  mail: `${displayName.split(" ")[1].toLowerCase()}@example.test`,
  userPrincipalName: `${displayName.split(" ")[1].toLowerCase()}@example.test`,
}));

// The harness Graph fake extended for delegated access the way
// managed-delegated-directory and managed-held-directory-tokens extend it
// (the person's own `/me`, a refresh token at sign-in, colleague profiles),
// and answering `/v1.0/users?$search` the way managed-directory-search's
// fake does: the phrase of `"displayName:<text>" OR "mail:<text>"`, at most
// `$top` records, and only as an advanced query (ConsistencyLevel eventual,
// which Graph requires for $search; without it Graph answers 400).
function delegatedGraph(h) {
  const reads = [];
  const searches = [];
  h.controls.tokenExtras = { refresh_token: "first-refresh-token" };
  h.controls.me = {
    id: h.controls.user.id,
    userType: "Member",
    displayName: "Test employee",
    userPrincipalName: "employee@example.test",
  };
  h.controls.profiles = Object.fromEntries(
    COLLEAGUES.map((person) => [person.id, person]),
  );
  h.controls.onGraph = (target, options) => {
    reads.push({
      path: target.pathname,
      bearer: options.headers?.Authorization,
    });
    if (target.pathname !== "/v1.0/users") return;
    const phrase = /^"displayName:(.*)" OR "mail:(.*)"$/.exec(
      target.searchParams.get("$search") ?? "",
    );
    const top = Number(target.searchParams.get("$top"));
    searches.push(target);
    h.controls.userList =
      phrase &&
      phrase[1] === phrase[2] &&
      Number.isInteger(top) &&
      top > 0 &&
      options.headers?.ConsistencyLevel === "eventual"
        ? {
            value: COLLEAGUES.filter((person) =>
              [person.displayName, person.mail].some((text) =>
                text.toLowerCase().includes(phrase[1].toLowerCase()),
              ),
            ).slice(0, top),
          }
        : undefined;
  };
  return { reads, searches };
}

function entraFixture({ delegated = false } = {}) {
  const vault = delegated ? memoryVault() : undefined;
  const h = identityHarness({
    vault,
    input: {
      absoluteSessionMs: HOURS_6,
      idleSessionMs: HOURS_6,
      ...(delegated
        ? {
            directoryAccess: "delegated",
            search: { enabled: true, groupReadPermission: null },
          }
        : {}),
    },
  });
  const graph = delegated ? delegatedGraph(h) : null;
  const flags = {};
  const store = invitationStore(h.store);
  const factory = () =>
    oidc.discovery(
      new URL(h.config.issuer),
      h.config.clientId,
      {
        client_secret: h.config.clientSecret,
        id_token_signed_response_alg: "RS256",
      },
      oidc.ClientSecretPost(h.config.clientSecret),
      { [oidc.customFetch]: h.transport },
    );
  const identity = entraIdentityAdapter.createIdentity({
    config: h.config,
    store,
    clock: h.store.clock,
    readinessCacheMs: 0,
    directory: faulty(h.directory, flags),
    oidcConfigurationFactory: factory,
  });
  const pages = h.controls.pages;
  const begin = async (returnPath = "/") =>
    h.callbackFor(await identity.beginLogin({ returnPath }));
  return {
    kind: "entra",
    identity,
    searchText: "Colleague",
    // Delegated access: the person's held sign-in token, its vault row, and
    // a colleague whose basic profile a read on their behalf may see.
    ...(delegated
      ? {
          held: {
            reads: graph.reads,
            searches: graph.searches,
            signInBearer: "Bearer never-browser-access-token",
            redeemed: () => h.controls.refreshTokens ?? [],
            stored: async (objectId) => {
              await settle();
              return vault.rows.get(objectId)?.refreshToken ?? null;
            },
            // What sign-out does: the held token is gone here and in the
            // vault.
            forget: async (objectId) => {
              await h.directory.release(objectId);
            },
            colleague: COLLEAGUES[0],
            // Entra refuses the next refresh (invalid_grant), so the
            // directory forgets the token here and in the vault, as in
            // managed-delegated-directory.test.mjs.
            failRefresh: () => {
              h.controls.refreshFailure = true;
            },
          },
        }
      : {}),
    config: h.config,
    store,
    state: h.store.state,
    flags,
    person: h.controls.user.id,
    groupIds: [groupId],
    begin,
    signIn: async () => identity.completeLogin(await begin()),
    // Graph answers 503; a delegated token stays held.
    outage: (on = true) => {
      h.controls.pageFailure = on ? 1 : 0;
    },
    lose: () => {
      h.controls.pages = [{ value: [] }];
    },
    restore: () => {
      h.controls.pages = pages;
    },
    // An ID token whose subject the key rule refuses.
    badSubject: async () => {
      h.controls.claims = { oid: "not-an-object-id" };
      try {
        return await identity.completeLogin(await begin());
      } finally {
        h.controls.claims = {};
      }
    },
    // The invited person is the harness user outside every group.
    invitee: () => {
      h.controls.pages = [{ value: [] }];
      return h.controls.user.id;
    },
    signInAs: async () => identity.completeLogin(await begin()),
    down: () => {
      flags.down = true;
    },
    advance: h.advance,
    now: h.now,
  };
}

function developmentFixture() {
  let now = Date.UTC(2026, 10, 2, 8, 0, 0);
  const clock = () => now;
  const flags = {};
  const store = invitationStore(memoryStore(clock), "development");
  const provider = createDevelopmentIdentityProvider({
    env: { ATLAS_DEV_IDENTITY: "1" },
    listenHost: "127.0.0.1",
    origin: DEV_ORIGIN,
    clock,
  });
  const config = provider.validateConfig({
    ...provider.identityInput,
    absoluteSessionMs: HOURS_6,
    idleSessionMs: HOURS_6,
  });
  // The adapter's own create, its directory wrapped for faults, assembled
  // with the shared session layer exactly as provider.createIdentity does.
  const identity = assembleIdentity({
    kind: provider.kind,
    config,
    store,
    clock,
    readinessCacheMs: 0,
    create: (options) => {
      const parts = provider.create(options);
      return { ...parts, directory: faulty(parts.directory, flags) };
    },
  });
  const bea = DEVELOPMENT_USERS.find((u) => u.displayName === "Bea Author");
  const eve = DEVELOPMENT_USERS.find((u) => u.displayName === "Eve Newcomer");
  async function begin(returnPath = "/", objectId = bea.objectId) {
    const login = await identity.beginLogin({ returnPath });
    const state = new URL(login.authorizationUrl).searchParams.get("state");
    const bindingToken = login.cookies[0].value;
    const { callbackUrl } = identity.development.authorize({
      state,
      bindingToken,
      objectId,
    });
    return { callbackUrl, bindingToken, login };
  }
  const signInAs = async (objectId) =>
    identity.completeLogin(await begin("/", objectId));
  return {
    kind: "development",
    identity,
    searchText: "a",
    config,
    store,
    state: store.state,
    flags,
    person: bea.objectId,
    groupIds: null,
    begin,
    signIn: () => signInAs(bea.objectId),
    outage: (on = true) => {
      flags.outage = on;
    },
    lose: () => {
      flags.lost = true;
    },
    restore: () => {
      flags.lost = false;
    },
    // The sign-in page only offers listed people; any other subject is
    // refused before an attempt can be completed.
    badSubject: async () => signInAs("not-an-object-id"),
    invitee: () => eve.objectId,
    signInAs,
    // The development sign-in has no remote provider: what it needs to be
    // ready is its storage.
    down: () => {
      store.state.fail = true;
    },
    advance: (ms) => {
      now += ms;
    },
    now: clock,
  };
}

// DG-399 B1: one identity provider certificate for the SAML fixture.
let samlPem;
const samlCertificate = () =>
  (samlPem ??= keyWithCertificate("Conformance IdP").pem);

// DG-397: the Better Auth adapter over an engine in memory (the real engine
// runs in scripts/integration/managed-better-auth.test.mjs). The owner
// account is the person; an invitee is an engine account without owner.
// `sso` (DG-399, contract D criterion 3 in OIDC mode): the same adapter with
// single sign-on configured; the person is one a mapped group admitted, and
// losing them is the engine's member row going (a refused later sign-in),
// read by the real directory rather than the injected fault. `sso: "saml"`
// (DG-399 B1) is the same over SAML: the engine's sign-in is a different
// protocol, the adapter's admission and directory are the same.
function betterAuthFixture({ sso = false } = {}) {
  let now = Date.UTC(2026, 10, 2, 8, 0, 0);
  const clock = () => now;
  const flags = {};
  const engine = fakeBetterAuthEngine();
  const store = withEngineSessions(
    invitationStore(memoryStore(clock), "better-auth"),
    engine,
  );
  const config = betterAuthIdentityAdapter.validateConfig(
    betterAuthInput(
      sso === "saml"
        ? {
            sso: {
              protocol: "saml",
              entryPoint: "https://idp.example.test/saml/sso",
              idpCert: samlCertificate(),
              idpEntityId: "https://idp.example.test/saml",
              admissionGroups: ["atlas-users"],
            },
          }
        : sso
          ? {
              sso: {
                issuer: "https://idp.example.test",
                clientId: "atlas",
                clientSecret: "client-secret",
                admissionGroups: ["atlas-users"],
              },
            }
          : {},
    ),
  );
  const identity = assembleIdentity({
    kind: betterAuthIdentityAdapter.kind,
    config,
    store,
    clock,
    readinessCacheMs: 0,
    create: (options) => {
      const parts = betterAuthIdentityAdapter.create({ ...options, engine });
      return { ...parts, directory: faulty(parts.directory, flags) };
    },
  });
  const owner = sso
    ? engine.addUser({
        name: "Sam Single",
        ssoMember: { administrator: false },
      })
    : engine.addUser({ atlasOwner: true, name: "Olive Owner" });
  async function begin(returnPath = "/", objectId = owner) {
    const login = await identity.beginLogin({ returnPath });
    const state = new URL(login.authorizationUrl).searchParams.get("state");
    const bindingToken = login.cookies[0].value;
    const callbackUrl = await identity.betterAuth.bridge({
      state,
      bindingToken,
      headers: engine.signIn(objectId).headers,
    });
    return { callbackUrl, bindingToken, login };
  }
  const signInAs = async (objectId) =>
    identity.completeLogin(await begin("/", objectId));
  return {
    kind: "better-auth",
    identity,
    searchText: "a",
    config,
    store,
    state: store.state,
    flags,
    engine,
    person: owner,
    groupIds: null,
    begin,
    signIn: () => signInAs(owner),
    outage: (on = true) => {
      flags.outage = on;
    },
    lose: () => {
      if (sso) engine.users.get(owner).ssoMember = null;
      else flags.lost = true;
    },
    restore: () => {
      if (sso) engine.users.get(owner).ssoMember = { administrator: false };
      else flags.lost = false;
    },
    // The engine proves only its own accounts: an engine session naming
    // anything else is refused at the bridge.
    badSubject: async () => signInAs("not-an-object-id"),
    invitee: () => engine.addUser({ name: "Ivy Invitee" }),
    signInAs,
    // The engine's database answers no more: its readiness fails.
    down: () => {
      engine.flags.down = true;
    },
    advance: (ms) => {
      now += ms;
    },
    now: clock,
  };
}

// [label, kind, fixture]: Entra in both directory access modes.
const fixtures = [
  ["entra application", "entra", () => entraFixture()],
  [
    "entra delegated",
    "entra",
    () => entraFixture({ delegated: true }),
    { delegatedAccess: true },
  ],
  ["development", "development", developmentFixture],
  ["better-auth", "better-auth", () => betterAuthFixture()],
  ["better-auth sso", "better-auth", () => betterAuthFixture({ sso: true })],
  [
    "better-auth sso saml",
    "better-auth",
    () => betterAuthFixture({ sso: "saml" }),
  ],
];

test("every registered kind has a conformance fixture here", () => {
  assert.deepEqual(
    [...new Set(fixtures.map(([, kind]) => kind))],
    [...IDENTITY_PROVIDER_KINDS],
  );
});

// One case of the conformance table, run for every fixture; a fixture whose
// adapter does not offer the capability the case needs reports it skipped.
// `name` may be a function of the fixture's variant ({ delegatedAccess }),
// for a case whose expectation differs with delegated access.
function conformance(number, name, needs, run) {
  for (const [label, kind, make, variant = {}] of fixtures)
    test(`case ${number} (${label}): ${typeof name === "function" ? name(variant) : name}`, async (t) => {
      const f = make();
      assert.equal(f.identity.kind, kind);
      assert.equal(
        f.identity.capabilities.delegatedAccess,
        variant.delegatedAccess === true,
      );
      if (needs && f.identity.capabilities[needs] !== true) {
        t.skip(`${label} does not offer ${needs}`);
        return;
      }
      await run(f);
    });
}

const sessionsOf = (f) => [...f.state.sessions.values()];
const subjectOf = (f, objectId = f.person) =>
  [...f.state.subjects.values()].find((s) => s.objectId === objectId) ?? null;

// Reads and a representative write over the service context, as in
// managed-revocation-window.test.mjs: a refused write touches nothing.
function serviceContext(f) {
  const touched = [];
  const wrap = (tx, writable) => ({
    canWrite() {
      return Boolean(writable);
    },
    write() {
      if (!writable) throw new StoreError("read-only-transaction");
    },
    sessions: { getValid: (input) => tx.sessions.getValid(input) },
    subjects: {
      get: (id) => tx.subjects.get(id),
      invited: (id) => tx.subjects.invited(id),
    },
    readModels: {
      withMetadataBudget: () => ({
        subjects: { get: ({ id }) => tx.subjects.get(id) },
        metadataConsumption: () => ({ total: 0 }),
      }),
    },
    documents: { save: () => touched.push("document") },
  });
  const store = {
    read: (fn) => f.store.read((tx) => fn(wrap(tx, false))),
    transaction: (fn) => f.store.transaction((tx) => fn(wrap(tx, true))),
  };
  const c = createServiceContext({
    store,
    tenantId: f.config.tenantId,
    clock: () => f.now(),
  });
  return {
    touched,
    read: (actor) => store.read((tx) => c.authenticate(tx, actor)),
    write: (actor) =>
      store.transaction(async (tx) => {
        await c.authenticate(tx, actor);
        tx.documents.save();
        return "written";
      }),
  };
}

conformance(
  1,
  "login starts with a redirect and one hashed attempt",
  null,
  async (f) => {
    const login = await f.identity.beginLogin({ returnPath: "/" });
    const state = new URL(login.authorizationUrl).searchParams.get("state");
    assert.ok(state);
    assert.equal(f.state.attempts.size, 1);
    const [[key, row]] = [...f.state.attempts.entries()];
    assert.notEqual(key, state);
    assert.ok(!JSON.stringify(row).includes(state));
    assert.ok(!JSON.stringify(row).includes(login.cookies[0].value));
  },
);

conformance(
  2,
  "a callback that arrives twice succeeds once",
  null,
  async (f) => {
    const attempt = await f.begin();
    const first = await f.identity.completeLogin(attempt);
    assert.equal(first.cookies.length, 3);
    await assert.rejects(
      f.identity.completeLogin(attempt),
      code("authentication-required"),
    );
    assert.equal(sessionsOf(f).length, 1);
  },
);

conformance(
  3,
  "a callback without the binding cookie is refused",
  null,
  async (f) => {
    const attempt = await f.begin();
    await assert.rejects(
      f.identity.completeLogin({ ...attempt, bindingToken: "B".repeat(43) }),
      code("authentication-required"),
    );
    assert.equal(sessionsOf(f).length, 0);
  },
);

conformance(
  4,
  "a return path leaving the origin is refused or reset",
  null,
  async (f) => {
    for (const returnPath of [
      "https://elsewhere.example/x",
      "//elsewhere.example/x",
      "/\\elsewhere.example",
    ]) {
      const result = await f.identity
        .beginLogin({ returnPath })
        .then((login) => login)
        .catch((error) => error);
      if (result instanceof Error) {
        assert.equal(result.name, "IdentityError", returnPath);
        assert.ok(
          ["invalid-request", "authentication-required"].includes(result.code),
          returnPath,
        );
        continue;
      }
      // Accepted only when reset: the completed sign-in returns to "/".
      const attempt = await f.begin(returnPath);
      const done = await f.identity.completeLogin(attempt);
      assert.equal(done.returnPath, "/", returnPath);
    }
  },
);

conformance(
  5,
  "an admitted subject gets one session, three cookies and a subject row",
  null,
  async (f) => {
    const result = await f.signIn();
    assert.deepEqual(
      result.cookies.map((c) => [c.name, c.secure, c.httpOnly, c.sameSite]),
      [
        ["__Host-atlas_session", true, true, "Lax"],
        ["__Host-atlas_csrf", true, true, "Lax"],
        ["__Host-atlas_login", true, true, "Lax"],
      ],
    );
    assert.equal(sessionsOf(f).length, 1);
    const subject = subjectOf(f);
    assert.equal(subject.tenantId, f.config.tenantId);
    assert.equal(sessionsOf(f)[0].subjectId, subject.id);
    const actor = await f.identity.authenticate(tokens(result));
    assert.equal(actor.objectId, f.person);
  },
);

conformance(
  6,
  "a subject who is not admitted gets 401, no session and no subject row",
  null,
  async (f) => {
    f.lose();
    await assert.rejects(f.signIn(), code("authentication-required"));
    assert.equal(sessionsOf(f).length, 0);
    assert.equal(subjectOf(f), null);
  },
);

conformance(7, "evidence with complete: false is refused", null, async (f) => {
  f.flags.incomplete = true;
  await assert.rejects(f.signIn(), code("authentication-required"));
  assert.equal(sessionsOf(f).length, 0);
});

conformance(
  8,
  "a subject identifier the key rule refuses gets no session",
  null,
  async (f) => {
    await assert.rejects(f.badSubject(), (error) =>
      ["authentication-required", "invalid-request"].includes(error?.code),
    );
    assert.equal(sessionsOf(f).length, 0);
    assert.equal(f.state.subjects.size, 0);
  },
);

conformance(
  9,
  "an admitted session has full access and its check time advances",
  null,
  async (f) => {
    const input = tokens(await f.signIn());
    const first = await f.identity.authenticate(input);
    assert.equal(sessionAccess(first, f.now()), "full");
    f.advance(11 * MIN);
    const later = await f.identity.authenticate(input);
    assert.equal(sessionAccess(later, f.now()), "full");
    assert.ok(later.verifiedAt > first.verifiedAt);
    assert.equal(later.verifiedAt, f.now());
    assert.equal(await serviceContext(f).write(later), "written");
  },
);

conformance(
  10,
  "an outage with the last check under 15 minutes old keeps writes",
  null,
  async (f) => {
    const input = tokens(await f.signIn());
    const live = await f.identity.authenticate(input);
    f.advance(14 * MIN);
    f.outage();
    const actor = await f.identity.authenticate(input);
    assert.equal(actor.verifiedAt, live.verifiedAt);
    assert.equal(sessionAccess(actor, f.now()), "full");
    const c = serviceContext(f);
    assert.equal(await c.write(actor), "written");
    assert.deepEqual(c.touched, ["document"]);
  },
);

// Delegated cases 11 and 12: `actor` was authenticated during an outage
// with the token held; then a refused refresh leaves no held token, and the
// next check (after the refreshed access token expires) is on the same
// evidence. Neither situation is a live check.
async function delegatedOutage(f, input, live, actor, c = serviceContext(f)) {
  assert.equal(actor.verifiedAt, live.verifiedAt);
  assert.notEqual(await f.held.stored(f.person), null);
  assert.equal(sessionAccess(actor, f.now()), "full");
  assert.equal(await c.write(actor), "written");
  f.held.failRefresh();
  f.advance(6 * MIN);
  const without = await f.identity.authenticate(input);
  assert.equal(await f.held.stored(f.person), null);
  assert.equal(without.verifiedAt, live.verifiedAt);
  assert.equal(sessionAccess(without, f.now()), "full");
  assert.equal(await c.write(without), "written");
}

conformance(
  11,
  ({ delegatedAccess }) =>
    delegatedAccess
      ? "an outage at 16 minutes, token held or not, keeps the last check for the session"
      : "an outage at 16 minutes reads but refuses writes before any effect",
  null,
  async (f) => {
    const input = tokens(await f.signIn());
    const live = await f.identity.authenticate(input);
    f.advance(16 * MIN);
    f.outage();
    const actor = await f.identity.authenticate(input);
    const c = serviceContext(f);
    // Delegated access (docs/managed-identity.md "Without a held token"):
    // the session keeps full access on its last successful check for the
    // rest of the absolute session, with no read-only grace, both while
    // Atlas holds the person's token (owner decision 2026-11-29) and after
    // a failed refresh leaves none (owner decision 2026-10-11).
    if (f.identity.capabilities.delegatedAccess) {
      await delegatedOutage(f, input, live, actor, c);
      return;
    }
    assert.equal(sessionAccess(actor, f.now()), "read-only");
    await c.read(actor);
    const commits = f.state.commits;
    await assert.rejects(c.write(actor), code("session-read-only"));
    assert.deepEqual(c.touched, []);
    assert.equal(f.state.commits, commits);
  },
);

conformance(
  12,
  ({ delegatedAccess }) =>
    delegatedAccess
      ? "an outage past 75 minutes, token held or not, keeps the last check for the session"
      : "an outage past 75 minutes answers 503 until a check succeeds",
  null,
  async (f) => {
    const input = tokens(await f.signIn());
    const live = await f.identity.authenticate(input);
    f.advance(76 * MIN);
    f.outage();
    // Delegated access, as in case 11: no 75-minute cut-off inside the
    // absolute session, both while Atlas holds the person's token (owner
    // decision 2026-11-29) and after a failed refresh leaves none (owner
    // decision 2026-10-11).
    if (f.identity.capabilities.delegatedAccess)
      await delegatedOutage(
        f,
        input,
        live,
        await f.identity.authenticate(input),
      );
    else
      await assert.rejects(
        f.identity.authenticate(input),
        code("identity-unavailable"),
      );
    f.outage(false);
    const recovered = await f.identity.authenticate(input);
    assert.equal(sessionAccess(recovered, f.now()), "full");
  },
);

conformance(
  13,
  "a definitive loss revokes both sessions of the person before the 401",
  null,
  async (f) => {
    const first = tokens(await f.signIn());
    const second = tokens(await f.signIn());
    f.advance(11 * MIN);
    f.lose();
    await assert.rejects(
      f.identity.authenticate(first),
      code("authentication-required"),
    );
    assert.equal(sessionsOf(f).length, 2);
    for (const session of sessionsOf(f)) assert.ok(session.revokedAt);
    // Revoked in storage: an outage cannot keep the other session alive.
    f.outage();
    await assert.rejects(
      f.identity.authenticate(second),
      code("authentication-required"),
    );
  },
);

conformance(
  14,
  "restored eligibility never revives a revoked session; a new sign-in works",
  null,
  async (f) => {
    const old = tokens(await f.signIn());
    f.advance(11 * MIN);
    f.lose();
    await assert.rejects(
      f.identity.authenticate(old),
      code("authentication-required"),
    );
    f.restore();
    f.advance(1000);
    await assert.rejects(
      f.identity.authenticate(old),
      code("authentication-required"),
    );
    const fresh = tokens(await f.signIn());
    const actor = await f.identity.authenticate(fresh);
    assert.equal(actor.objectId, f.person);
  },
);

conformance(15, "logout ends the Atlas session", null, async (f) => {
  const input = tokens(await f.signIn());
  await f.identity.authenticate(input);
  await f.identity.logout({ origin: f.config.origin, ...input });
  assert.ok(sessionsOf(f)[0].revokedAt);
  await assert.rejects(
    f.identity.authenticate(input),
    code("authentication-required"),
  );
});

conformance(
  16,
  "a suspended subject still eligible in the directory cannot sign in",
  null,
  async (f) => {
    await f.signIn();
    subjectOf(f).suspendedAt = new Date(f.now()).toISOString();
    f.advance(1000);
    await assert.rejects(f.signIn(), code("authentication-required"));
    assert.equal(sessionsOf(f).length, 1);
  },
);

// DG-400 S2: a person the identity provider's SCIM client deactivated (a
// directory block), still eligible in the directory, is refused at sign-in
// exactly like a suspended one, and no session is written.
conformance(
  26,
  "a subject blocked by the directory still eligible there cannot sign in",
  null,
  async (f) => {
    await f.signIn();
    f.state.directoryBlocks.add(subjectOf(f).id);
    f.advance(1000);
    await assert.rejects(f.signIn(), code("authentication-required"));
    assert.equal(sessionsOf(f).length, 1);
    // Reactivated (the block lifted): the next sign-in works.
    f.state.directoryBlocks.delete(subjectOf(f).id);
    await f.signIn();
    assert.equal(sessionsOf(f).length, 2);
  },
);

conformance(
  17,
  "an active invitation admits a person outside every group",
  null,
  async (f) => {
    const objectId = f.invitee();
    // Not invited yet: refused, no session.
    await assert.rejects(f.signInAs(objectId), code("authentication-required"));
    f.store.invite({ tenantId: f.config.tenantId, objectId });
    const result = await f.signInAs(objectId);
    const actor = await f.identity.authenticate(tokens(result));
    assert.equal(actor.objectId, objectId);
    assert.equal(actor.eligibilityBasis, "invitation");
  },
);

// A personal API key over the identity's own principals, the way
// composition wires createApiKeyAuthentication (`identity.principals`).
function apiKeys(f, actor) {
  const pepper = Buffer.alloc(32, 7);
  const subject = { ...subjectOf(f), suspendedAt: null };
  const id = randomUUID(),
    secret = generateApiKeySecret(id);
  const old = new Date(f.now() - 2 * 3600000).toISOString();
  const key = {
    id,
    tenantId: f.config.tenantId,
    subjectId: subject.id,
    secretHash: hashApiKeySecret(pepper, secret),
    createdAt: old,
    expiresAt: null,
    lastUsedAt: null,
    revokedAt: null,
    revokeReason: null,
    version: "1",
    eligibilityCheckedAt: old,
    eligibilityIdentityVersion: actor.identityVersion,
    eligibilityGroupIds: [...actor.groupIds],
  };
  const tx = {
    apiKeys: {
      find: async ({ id: wanted }) =>
        wanted === id
          ? {
              ...structuredClone(key),
              subjectTenantId: subject.tenantId,
              subjectObjectId: subject.objectId,
              subjectDisplayName: subject.displayName,
              subjectSuspendedAt: subject.suspendedAt,
              subjectEligibilityRevokedAt: subject.eligibilityRevokedAt ?? null,
            }
          : null,
      recordUse: async ({ version, now, evidence }) => {
        if (key.revokedAt !== null || key.version !== version) return null;
        key.lastUsedAt = now.toISOString();
        if (evidence)
          Object.assign(key, {
            eligibilityCheckedAt: evidence.checkedAt.toISOString(),
            eligibilityIdentityVersion: evidence.identityVersion,
            eligibilityGroupIds: [...evidence.groupIds],
          });
        return {
          id,
          version,
          lastUsedAt: key.lastUsedAt,
          eligibilityCheckedAt: key.eligibilityCheckedAt,
          eligibilityIdentityVersion: key.eligibilityIdentityVersion,
          eligibilityGroupIds: [...key.eligibilityGroupIds],
        };
      },
      revokeAll: async ({ now, reason }) => {
        if (key.revokedAt !== null) return 0;
        Object.assign(key, {
          revokedAt: now.toISOString(),
          revokeReason: reason,
          version: String(+key.version + 1),
        });
        return 1;
      },
    },
    sessions: {
      revokeSubject: async ({ now }) => {
        subject.eligibilityRevokedAt = now.toISOString();
        return 0;
      },
    },
    outbox: { enqueue: () => {} },
  };
  const auth = createApiKeyAuthentication({
    store: { read: (fn) => fn(tx), transaction: (fn) => fn(tx) },
    config: f.config,
    principals: f.identity.principals,
    pepper,
    credentialRevocations: registerApiKeyRevocation(
      createCredentialRevocations(),
    ),
    clock: () => f.now(),
  });
  return {
    key,
    use: () => auth.authenticateApiKey(secret, { requestId: randomUUID() }),
  };
}

conformance(
  18,
  "a personal API key of an admitted person acts as that person",
  null,
  async (f) => {
    const actor = await f.identity.authenticate(tokens(await f.signIn()));
    const keys = apiKeys(f, actor);
    const keyActor = await keys.use();
    assert.equal(keyActor.objectId, f.person);
    assert.equal(keyActor.tenantId, f.config.tenantId);
    assert.equal(keys.key.revokedAt, null);
  },
);

conformance(
  19,
  "a personal API key of a person who lost eligibility is refused",
  null,
  async (f) => {
    const actor = await f.identity.authenticate(tokens(await f.signIn()));
    const keys = apiKeys(f, actor);
    assert.equal((await keys.use()).objectId, f.person);
    f.advance(11 * MIN);
    f.lose();
    await assert.rejects(keys.use(), code("authentication-required"));
    assert.ok(keys.key.revokedAt);
    await assert.rejects(keys.use(), code("authentication-required"));
  },
);

conformance(
  20,
  "people search answers at most the bounded number of results",
  "peopleSearch",
  async (f) => {
    // Inside a request of a signed-in person, as the search route runs it
    // (delegated access searches with that person's colleague-profile token).
    await f.signIn();
    const limit = 2;
    const result = await acting(f.person, () =>
      f.identity.principals.search({
        query: f.searchText,
        type: "user",
        limit,
      }),
    );
    assert.ok(Array.isArray(result.items));
    assert.ok(result.items.length >= 1, "the search finds someone");
    assert.ok(result.items.length <= limit);
    for (const item of result.items) {
      assert.equal(item.type, "user");
      assert.equal(typeof item.objectId, "string");
    }
    if (f.held) {
      // One $search request of at most `limit` records.
      assert.equal(f.held.searches.length, 1);
      assert.equal(f.held.searches[0].searchParams.get("$top"), String(limit));
    }
    await assert.rejects(
      acting(f.person, () =>
        f.identity.principals.search({
          query: f.searchText,
          limit: f.config.search.maxLimit + 1,
        }),
      ),
      code("identity-unavailable"),
    );
  },
);

conformance(
  21,
  "group inspection answers the group or absent, never a guess",
  "groups",
  async (f) => {
    const answer = await f.identity.principals
      .inspectGroup(randomUUID())
      .catch((error) => error);
    assert.ok(
      answer === null ||
        answer?.code === "identity-unavailable" ||
        typeof answer?.id === "string",
    );
  },
);

conformance(
  22,
  "delegated reads use the person's held token; a missing token asks for sign-in again",
  "delegatedAccess",
  async (f) => {
    const { held } = f;
    const result = await f.signIn();
    // Sign-in held the person's token, and the vault stores its refresh
    // token so another replica can redeem it.
    assert.equal(await held.stored(f.person), "first-refresh-token");
    // The person's own re-check reads Graph with their held token.
    held.reads.length = 0;
    f.advance(1000);
    assert.equal(
      (await f.identity.authenticate(tokens(result))).objectId,
      f.person,
    );
    assert.ok(held.reads.length > 0);
    for (const read of held.reads) assert.equal(read.bearer, held.signInBearer);
    // A read on their behalf about a colleague: the colleague-profile token
    // redeemed from their held refresh token, never the sign-in token.
    held.reads.length = 0;
    const colleague = await acting(f.person, () =>
      f.identity.principals.inspect(held.colleague.id),
    );
    assert.equal(colleague.displayName, held.colleague.displayName);
    assert.equal(colleague.profileOnly, true);
    assert.deepEqual(held.redeemed(), ["first-refresh-token"]);
    assert.deepEqual(
      held.reads.map((read) => read.path),
      [`/v1.0/users/${held.colleague.id}`],
    );
    assert.notEqual(held.reads[0].bearer, held.signInBearer);
    // Without a held token (signed out here and in the vault), a read on
    // their behalf asks them to sign in again; it is never an outage.
    await held.forget(f.person);
    assert.equal(await held.stored(f.person), null);
    await assert.rejects(
      acting(f.person, () => f.identity.principals.inspect(held.colleague.id)),
      code("directory-sign-in-required"),
    );
    await assert.rejects(
      acting(f.person, () =>
        f.identity.principals.search({ query: f.searchText, type: "user" }),
      ),
      code("directory-sign-in-required"),
    );
    // Signing in again restores it.
    f.advance(1000);
    await f.signIn();
    assert.equal(
      (
        await acting(f.person, () =>
          f.identity.principals.inspect(held.colleague.id),
        )
      ).displayName,
      held.colleague.displayName,
    );
  },
);

conformance(
  23,
  "an unreachable provider is not ready, naming nobody",
  null,
  async (f) => {
    await f.signIn();
    assert.equal(await f.identity.ready(), true);
    f.down();
    const answer = await f.identity.ready();
    assert.equal(answer, false);
  },
);

conformance(
  25,
  "two people with the same provider subject: the second is refused by the unique index",
  null,
  async (f) => {
    // A first person whose provider subject (schema 103: identity_provider
    // and external_subject, contract D2) is the subject this adapter proves
    // for f.person, under another object ID.
    const first = {
      id: randomUUID(),
      tenantId: f.config.tenantId,
      objectId: randomUUID(),
      displayName: "First person",
      identityProvider: f.kind,
      externalSubject: f.person,
      eligibilityRevokedAt: null,
    };
    f.state.subjects.set(first.id, { ...first });
    await assert.rejects(f.signIn(), code("authentication-required"));
    assert.equal(sessionsOf(f).length, 0);
    assert.equal(subjectOf(f), null);
    assert.deepEqual(f.state.subjects.get(first.id), first);
    // Without the first person the same sign-in records this adapter's
    // kind, and no external subject: its subject is the object ID.
    f.state.subjects.delete(first.id);
    const result = await f.signIn();
    assert.equal(sessionsOf(f).length, 1);
    const subject = subjectOf(f);
    assert.equal(subject.id, result.actor.id);
    assert.equal(subject.identityProvider, f.kind);
    assert.equal(subject.externalSubject, null);
  },
);

test("case 24: an adapter kind that is not registered refuses composition and names the kind", () => {
  // `better-auth` is registered since DG-397; these are not.
  for (const kind of ["okta", "better-auth2", "entra2", "x".repeat(32)])
    assert.throws(
      () => composeManagedServices({ services: { identityProvider: kind } }),
      (error) =>
        error.message ===
        `Unknown identity provider ${JSON.stringify(kind)}: Atlas accepts "entra" or "development" or "better-auth".`,
      kind,
    );
  // Names only a value of the D2 provider-name shape, never anything else
  // (a secret pasted into ATLAS_IDENTITY_PROVIDER by mistake).
  for (const kind of [
    "",
    "Entra",
    " entra",
    "entra\n",
    "\u00e9",
    "x".repeat(33),
    "1entra",
    "sk_live_51HxExampleSecretValue",
    "Bearer eyJhbGciOiJSUzI1NiJ9",
  ])
    assert.throws(
      () => identityProviderKind(kind),
      /^IdentityProviderKindError: Unknown identity provider of type string: /,
      JSON.stringify(kind),
    );
  assert.throws(
    () => identityProviderKind({ toString: () => "entra" }),
    /Unknown identity provider of type object/,
  );
});

test("kind selection: absent means today's configuration; each kind keeps its refusals", () => {
  const dev = createDevelopmentIdentityProvider({
    env: { ATLAS_DEV_IDENTITY: "1" },
    listenHost: "127.0.0.1",
    origin: DEV_ORIGIN,
  });
  assert.equal(identityProviderKind(undefined), null);
  assert.equal(identityProviderKind(null), null);
  assert.equal(selectIdentityAdapter({}), entraIdentityAdapter);
  assert.equal(selectIdentityAdapter({ kind: "entra" }), entraIdentityAdapter);
  assert.equal(selectIdentityAdapter({ seam: dev }), dev);
  assert.equal(selectIdentityAdapter({ kind: "development", seam: dev }), dev);
  assert.throws(
    () => selectIdentityAdapter({ kind: "development" }),
    /only available through the development harness/,
  );
  assert.throws(
    () => selectIdentityAdapter({ kind: "entra", seam: dev }),
    /does not take the development sign-in seam/,
  );
  for (const seam of [
    null,
    { ...dev, kind: "entra" },
    { kind: "development", validateConfig: () => ({}) },
    entraIdentityAdapter,
  ])
    assert.throws(
      () => selectIdentityAdapter({ seam }),
      /^Error: Invalid identity provider seam\.$/,
    );
  // The development refusals stay the development adapter's own.
  assert.throws(() =>
    createDevelopmentIdentityProvider({
      env: { ATLAS_DEV_IDENTITY: "1", NODE_ENV: "production" },
      listenHost: "127.0.0.1",
      origin: DEV_ORIGIN,
    }),
  );
  assert.throws(() =>
    createDevelopmentIdentityProvider({
      env: { ATLAS_DEV_IDENTITY: "1" },
      listenHost: "0.0.0.0",
      origin: DEV_ORIGIN,
    }),
  );
});

test("both adapters have the D1 members and four boolean capabilities", () => {
  const dev = createDevelopmentIdentityProvider({
    env: { ATLAS_DEV_IDENTITY: "1" },
    listenHost: "127.0.0.1",
    origin: DEV_ORIGIN,
  });
  for (const adapter of [entraIdentityAdapter, dev])
    assert.equal(isIdentityAdapter(adapter), true, adapter.kind);
  assert.equal(
    isIdentityAdapter({
      ...dev,
      routes: { prefix: "/api/auth/", handle() {} },
    }),
    false,
  );
  assert.equal(
    isIdentityAdapter({
      ...dev,
      routes: { prefix: "/api/identity/development/", handle() {} },
    }),
    true,
  );
  for (const [, , make] of fixtures) {
    const { identity } = make();
    assert.deepEqual(Object.keys(identity.capabilities), [
      ...IDENTITY_CAPABILITIES,
    ]);
    assert.ok(Object.isFrozen(identity.capabilities));
  }
  assert.deepEqual(entraFixture().identity.capabilities, {
    groups: false,
    peopleSearch: false,
    administratorEvidence: false,
    delegatedAccess: false,
  });
  assert.deepEqual(entraFixture({ delegated: true }).identity.capabilities, {
    groups: false,
    peopleSearch: true,
    administratorEvidence: false,
    delegatedAccess: true,
  });
  assert.deepEqual(developmentFixture().identity.capabilities, {
    groups: false,
    peopleSearch: true,
    administratorEvidence: true,
    delegatedAccess: false,
  });
});

test("an adapter whose create breaks the D1 shape fails closed", () => {
  const store = memoryStore(() => 0);
  const config = entraFixture().config;
  const valid = () => ({
    proof: { beginLogin: async () => {}, completeLogin: async () => {} },
    directory: { inspect: async () => {} },
    capabilities: {
      groups: false,
      peopleSearch: false,
      administratorEvidence: false,
      delegatedAccess: false,
    },
    readiness: { ready: async () => true },
  });
  assert.equal(
    typeof assembleIdentity({ kind: "entra", config, store, create: valid })
      .authenticate,
    "function",
  );
  for (const broken of [
    (p) => ({ ...p, proof: { beginLogin: p.proof.beginLogin } }),
    (p) => ({ ...p, directory: {} }),
    (p) => ({ ...p, readiness: {} }),
    (p) => ({ ...p, capabilities: { ...p.capabilities, groups: "yes" } }),
    (p) => ({ ...p, capabilities: { ...p.capabilities, extra: true } }),
    (p) => ({ ...p, session: { signOut: "no" } }),
    (p) => ({ ...p, extras: [] }),
  ])
    assert.throws(
      () =>
        assembleIdentity({
          kind: "entra",
          config,
          store,
          create: () => broken(valid()),
        }),
      code("identity-unavailable"),
    );
  // Nothing an adapter returns can issue a session before assembly ends.
  let handed;
  assembleIdentity({
    kind: "entra",
    config,
    store,
    create: ({ issuance }) => {
      handed = issuance;
      return valid();
    },
  });
  assert.equal(typeof handed.issue, "function");
  assert.equal(configInput.tenantId, config.tenantId);
});

test("ATLAS_IDENTITY_PROVIDER: unset or blank is none; any other value reaches composition exactly", () => {
  const services = (value) =>
    loadManagedConfig(
      value === undefined ? {} : { ATLAS_IDENTITY_PROVIDER: value },
    ).services;
  for (const blank of [undefined, "", " ", "\t \n"]) {
    assert.equal(
      Object.hasOwn(services(blank), "identityProvider"),
      false,
      JSON.stringify(blank),
    );
    assert.equal(
      selectIdentityAdapter({ kind: services(blank).identityProvider }),
      entraIdentityAdapter,
    );
  }
  for (const kind of ["entra", "development", "okta", " entra"])
    assert.equal(services(kind).identityProvider, kind);
  assert.equal(
    selectIdentityAdapter({ kind: services("entra").identityProvider }),
    entraIdentityAdapter,
  );
  // A deployment cannot select the development sign-in: no seam reaches it.
  assert.throws(
    () => composeManagedServices({ services: services("development") }),
    /^IdentityProviderKindError: The identity provider "development" is only available through the development harness\.$/,
  );
  assert.throws(
    () => composeManagedServices({ services: services("okta") }),
    /^IdentityProviderKindError: Unknown identity provider "okta": Atlas accepts "entra" or "development" or "better-auth"\.$/,
  );
});

test("DG-397: the Entra variable list holds no Better Auth variable; that kind's own list still selects identity", () => {
  const betterAuth = ["ATLAS_AUTH_SECRET", "ATLAS_IDENTITY_POOL_MAX"];
  // Entra deployments pass every IDENTITY_ENVIRONMENT name to the app.
  for (const name of betterAuth)
    assert.equal(IDENTITY_ENVIRONMENT.includes(name), false, name);
  assert.deepEqual([...BETTER_AUTH_IDENTITY_ENVIRONMENT].sort(), betterAuth);
  assert.equal(Object.isFrozen(BETTER_AUTH_IDENTITY_ENVIRONMENT), true);
  const secret = "s".repeat(40);
  const { identity } = loadManagedConfig({
    ATLAS_IDENTITY_PROVIDER: "better-auth",
    ATLAS_AUTH_SECRET: secret,
  }).services;
  assert.notEqual(identity, null);
  assert.equal(identity.secret, secret);
});

test("start logs a refused identity kind by name, or only its type, and nothing else", async () => {
  const planted = "never-logged";
  const run = async (env, compose) => {
    const logs = [];
    const composed = await composeFromConfig(
      loadManagedConfig({ ...env, ATLAS_ENTRA_CLIENT_SECRET: planted }),
      (entry) => logs.push(entry),
      compose,
    );
    assert.deepEqual(composed.dependencies, {});
    assert.ok(!JSON.stringify(logs).includes(planted));
    return logs;
  };
  const failed = (fields) => [
    {
      event: "managed-services-unavailable",
      code: "composition-failed",
      ...fields,
    },
  ];
  const never = () =>
    assert.fail("an unknown kind is refused before composing");
  assert.deepEqual(
    await run({ ATLAS_IDENTITY_PROVIDER: "okta" }, never),
    failed({ reason: "identity-provider", identityProvider: "okta" }),
  );
  assert.deepEqual(
    await run({ ATLAS_IDENTITY_PROVIDER: "\u00e9ntra" }, never),
    failed({ reason: "identity-provider", identityProviderType: "string" }),
  );
  // A secret pasted into the variable itself is never logged: only a value
  // of the D2 provider-name shape is named.
  for (const secret of [
    "x".repeat(33),
    "Entra",
    "sk_live_51HxExampleSecretValue",
    "ghp-0123456789abcdef0123456789abcdef0123",
    "Bearer eyJhbGciOiJSUzI1NiJ9",
    "p@ssw0rd!",
  ]) {
    const logs = await run({ ATLAS_IDENTITY_PROVIDER: secret }, never);
    assert.deepEqual(
      logs,
      failed({ reason: "identity-provider", identityProviderType: "string" }),
      secret,
    );
    assert.ok(!JSON.stringify(logs).includes(secret), secret);
  }
  // A registered kind composition refuses (no development seam in a
  // deployment) is named the same way.
  assert.deepEqual(
    await run(
      { ATLAS_IDENTITY_PROVIDER: "development", ATLAS_ENTRA_TENANT_ID: "t" },
      composeManagedServices,
    ),
    failed({ reason: "identity-provider", identityProvider: "development" }),
  );
  // Any other composition failure still logs only the code.
  assert.deepEqual(
    await run({ ATLAS_ENTRA_TENANT_ID: "t" }, () => {
      throw new Error("secret detail");
    }),
    failed({}),
  );
});
