// DG-397 B1b: an optional passkey for the owner account, through the real
// Better Auth engine and its passkey plugin (both pinned) over the engine's
// in-memory database adapter. The authenticator is software (P-256, ES256,
// "none" attestation); no network, no database. The PostgreSQL run is
// scripts/integration/managed-better-auth.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { memoryAdapter } from "better-auth/adapters/memory";
import { memoryStore } from "./helpers/identity-harness.mjs";
import { betterAuthInput } from "./helpers/better-auth-fake.mjs";
import { authenticator, b64, callRoute, jar } from "./helpers/webauthn.mjs";
import { validateBetterAuthIdentityConfig } from "../../server/managed/identity-config.mjs";
import {
  createBetterAuthEngine,
  createBetterAuthIdentity,
} from "../../server/managed/identity-port/better-auth.mjs";

const ORIGIN = "https://atlas.example.test";
const RP_ID = "atlas.example.test";
const PREFIX = "/api/identity/better-auth";
// Literals, not the adapter's exports, so a revert of one adapter hunk
// leaves this file importable (revert proof).
const OPTIONS_PATH = `${PREFIX}/passkey/registration/options`;
const REGISTRATION_PATH = `${PREFIX}/passkey/registration`;
const SIGN_IN_OPTIONS_PATH = `${PREFIX}/passkey/generate-authenticate-options`;
const SIGN_IN_PATH = `${PREFIX}/passkey/verify-authentication`;
const CHALLENGE_COOKIE = "__Secure-atlas-engine.better-auth-passkey";
const ENGINE_COOKIE = "__Secure-atlas-engine.session_token";
const PASSWORD = "correct horse battery staple";

// The engine's rate-limit memory is module-global: each setup() has its own
// client address, so one test's requests never count against another's.
let setups = 0;

/** `wrapEngine` (optional) changes the engine the identity sees, not the test's. */
async function setup({ wrapEngine = (engine) => engine } = {}) {
  setups += 1;
  const ownAddress = `203.0.113.${setups}`;
  const db = {
    user: [],
    session: [],
    account: [],
    verification: [],
    passkey: [],
  };
  const config = validateBetterAuthIdentityConfig(betterAuthInput());
  const engine = createBetterAuthEngine({
    config,
    load: { adapter: async () => memoryAdapter(db) },
  });
  const base = memoryStore(Date.now);
  const store = {
    ...base,
    read: (fn) =>
      base.read((tx) =>
        fn({ ...tx, identityEngine: { endSessions: async () => 0 } }),
      ),
    transaction: (fn, options) =>
      base.transaction(
        (tx) => fn({ ...tx, identityEngine: { endSessions: async () => 0 } }),
        options,
      ),
  };
  const identity = createBetterAuthIdentity({
    config,
    store,
    readinessCacheMs: 0,
    engine: wrapEngine(engine),
  });
  const owner = await engine.createOwnerAccount({
    email: "olive@example.test",
    password: PASSWORD,
    name: "Olive Owner",
  });
  const call = (method, path, { address = ownAddress, ...rest } = {}) =>
    callRoute(identity, method, path, { address, ...rest });
  /** Atlas's login start, then the engine session through the bridge. */
  async function bridged(cookies) {
    const login = await identity.beginLogin({ returnPath: "/" });
    const state = new URL(login.authorizationUrl).searchParams.get("state");
    const bindingToken = login.cookies[0].value;
    return { state, bindingToken, cookies };
  }
  async function finish({ state, bindingToken, cookies }) {
    const answer = await call("GET", `${PREFIX}/bridge?state=${state}`, {
      headers: {
        cookie: [cookies.header({ "__Host-atlas_login": bindingToken })],
      },
    });
    assert.equal(answer.status, 303, answer.body);
    return identity.completeLogin({
      callbackUrl: answer.headers.Location,
      bindingToken,
    });
  }
  /** The owner's Atlas session, by password: its cookies for the routes. */
  async function ownerSession() {
    const cookies = jar();
    const started = await bridged(cookies);
    const signIn = await call("POST", `${PREFIX}/sign-in/email`, {
      headers: {
        origin: [ORIGIN],
        "content-type": ["application/json"],
      },
      body: JSON.stringify({ email: "olive@example.test", password: PASSWORD }),
    });
    assert.equal(signIn.status, 200, signIn.body);
    cookies.take(signIn.headers["Set-Cookie"]);
    const result = await finish(started);
    return {
      session: result.cookies[0].value,
      csrf: result.cookies[1].value,
    };
  }
  /** A registration route call with the Atlas session's cookies. */
  function registrationCall(
    path,
    atlas,
    { body, headers = {}, engineJar } = {},
  ) {
    const cookie = [
      `__Host-atlas_session=${atlas.session}`,
      `__Host-atlas_csrf=${atlas.csrf}`,
      ...(engineJar ? [engineJar.header()] : []),
    ]
      .filter(Boolean)
      .join("; ");
    // An empty list in `headers` drops that header from the request.
    const sent = Object.entries({
      origin: [ORIGIN],
      "x-csrf-token": [atlas.csrf],
      cookie: [cookie],
      ...(body !== undefined ? { "content-type": ["application/json"] } : {}),
      ...headers,
    }).filter(([, values]) => values.length > 0);
    return call("POST", path, { headers: Object.fromEntries(sent), body });
  }
  /** Options, the authenticator, then the registration: the answer. */
  async function register(atlas, device, { name } = {}) {
    const engineJar = jar();
    const options = await registrationCall(OPTIONS_PATH, atlas);
    assert.equal(options.status, 200, options.body);
    engineJar.take(options.headers["Set-Cookie"]);
    const { challenge } = JSON.parse(options.body);
    return registrationCall(REGISTRATION_PATH, atlas, {
      engineJar,
      body: JSON.stringify({
        response: device.register({ challenge }),
        ...(name ? { name } : {}),
      }),
    });
  }
  return {
    db,
    config,
    engine,
    identity,
    base,
    owner,
    call,
    bridged,
    finish,
    ownerSession,
    registrationCall,
    register,
  };
}

// --- tests ------------------------------------------------------------------

test("passkey: the owner registers one through Atlas's routes; no engine session exists before, during or after", async (t) => {
  const f = await setup();
  t.after(() => f.engine.close());
  const atlas = await f.ownerSession();
  // The bridge ended the password sign-in's engine session.
  assert.equal(f.db.session.length, 0);
  const options = await f.registrationCall(OPTIONS_PATH, atlas);
  assert.equal(options.status, 200, options.body);
  assert.equal(options.headers["Cache-Control"], "no-store");
  const cookie = [].concat(options.headers["Set-Cookie"]).join("\n");
  assert.match(cookie, new RegExp(`^${CHALLENGE_COOKIE}=`));
  assert.match(cookie, /Path=\/api\/identity\/better-auth\//);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /Secure/);
  const body = JSON.parse(options.body);
  assert.equal(body.rp.id, RP_ID);
  assert.equal(body.rp.name, "Atlas");
  assert.equal(body.user.name, "olive@example.test");
  assert.equal(body.authenticatorSelection.residentKey, "required");
  assert.equal(body.authenticatorSelection.userVerification, "required");
  // The challenge is one auth.verification row, the signed context with it.
  assert.equal(f.db.verification.length, 1);
  assert.equal(f.db.session.length, 0);
  const engineJar = jar();
  engineJar.take(options.headers["Set-Cookie"]);
  const device = authenticator();
  const registered = await f.registrationCall(REGISTRATION_PATH, atlas, {
    engineJar,
    body: JSON.stringify({
      response: device.register({ challenge: body.challenge }),
      name: "Olive's laptop",
    }),
  });
  assert.equal(registered.status, 200, registered.body);
  const answer = JSON.parse(registered.body);
  assert.deepEqual(Object.keys(answer).sort(), ["createdAt", "id", "name"]);
  assert.equal(answer.name, "Olive's laptop");
  assert.match(
    [].concat(registered.headers["Set-Cookie"]).join("\n"),
    new RegExp(`^${CHALLENGE_COOKIE}=; Max-Age=0`),
  );
  assert.equal(f.db.passkey.length, 1);
  assert.equal(f.db.passkey[0].userId, f.owner.id);
  assert.equal(f.db.passkey[0].credentialID, device.id);
  assert.equal(f.db.passkey[0].id, answer.id);
  // Used challenge gone, and still no engine session.
  assert.equal(f.db.verification.length, 0);
  assert.equal(f.db.session.length, 0);
});

test("passkey: a passkey sign-in ends in an Atlas session with the three cookies, and the bridge leaves no engine session", async (t) => {
  const f = await setup();
  t.after(() => f.engine.close());
  const device = authenticator();
  const registered = await f.register(await f.ownerSession(), device);
  assert.equal(registered.status, 200, registered.body);
  const cookies = jar();
  const started = await f.bridged(cookies);
  const options = await f.call("GET", SIGN_IN_OPTIONS_PATH);
  assert.equal(options.status, 200, options.body);
  cookies.take(options.headers["Set-Cookie"]);
  assert.ok(cookies.has(CHALLENGE_COOKIE));
  const { challenge, allowCredentials } = JSON.parse(options.body);
  // Discoverable: the options name no credential.
  assert.deepEqual(allowCredentials ?? [], []);
  const signIn = await f.call("POST", SIGN_IN_PATH, {
    headers: {
      origin: [ORIGIN],
      "content-type": ["application/json"],
      cookie: [cookies.header()],
    },
    body: JSON.stringify({
      response: device.assert({
        challenge,
        userHandle: b64(Buffer.from(f.owner.id)),
      }),
    }),
  });
  assert.equal(signIn.status, 200, signIn.body);
  cookies.take(signIn.headers["Set-Cookie"]);
  assert.ok(cookies.has(ENGINE_COOKIE));
  assert.equal(f.db.session.length, 1);
  // The counter moved (the runtime's one UPDATE on auth.passkey).
  assert.equal(f.db.passkey[0].counter, 1);
  const result = await f.finish(started);
  assert.deepEqual(
    result.cookies.map((cookie) => [cookie.name, cookie.maxAge > 0]),
    [
      ["__Host-atlas_session", true],
      ["__Host-atlas_csrf", true],
      ["__Host-atlas_login", false],
    ],
  );
  const subject = [...f.base.state.subjects.values()][0];
  assert.equal(subject.identityProvider, "better-auth");
  assert.equal(subject.objectId, f.owner.id);
  // The bridge ended the engine session the passkey sign-in made.
  assert.equal(f.db.session.length, 0);
});

test("passkey: registration needs the Atlas session, its CSRF token, the exact Origin and the owner", async (t) => {
  const f = await setup();
  t.after(() => f.engine.close());
  const atlas = await f.ownerSession();
  const code = (res) => JSON.parse(res.body).code;
  for (const path of [OPTIONS_PATH, REGISTRATION_PATH]) {
    // No Atlas session.
    const anonymous = await f.call("POST", path, {
      headers: { origin: [ORIGIN], "x-csrf-token": [atlas.csrf] },
    });
    assert.equal(anonymous.status, 401, path);
    assert.equal(code(anonymous), "authentication-required");
    // A wrong CSRF token, a missing one, a foreign or missing Origin, a
    // cross-site fetch.
    for (const headers of [
      { "x-csrf-token": ["x".repeat(43)] },
      { "x-csrf-token": [] },
      { origin: ["https://evil.example.test"] },
      { origin: [] },
      { "sec-fetch-site": ["cross-site"] },
    ]) {
      const refused = await f.registrationCall(path, atlas, { headers });
      assert.equal(refused.status, 403, `${path} ${JSON.stringify(headers)}`);
      assert.equal(code(refused), "csrf-invalid");
    }
  }
  // Another person's Atlas session (here: the owner flag withdrawn).
  f.db.user[0].atlasOwner = false;
  for (const path of [OPTIONS_PATH, REGISTRATION_PATH]) {
    const notOwner = await f.registrationCall(path, atlas, {
      body: path === REGISTRATION_PATH ? '{"response":{}}' : undefined,
    });
    assert.equal(notOwner.status, 403, notOwner.body);
    assert.equal(code(notOwner), "forbidden");
  }
  assert.equal(f.db.verification.length, 0);
  assert.equal(f.db.passkey.length, 0);
  assert.equal(f.db.session.length, 0);
});

test("passkey: registration bodies are exact; createSession and other keys are refused and store nothing", async (t) => {
  const f = await setup();
  t.after(() => f.engine.close());
  const atlas = await f.ownerSession();
  const options = await f.registrationCall(OPTIONS_PATH, atlas);
  const engineJar = jar();
  engineJar.take(options.headers["Set-Cookie"]);
  const { challenge } = JSON.parse(options.body);
  const response = authenticator().register({ challenge });
  for (const body of [
    JSON.stringify({ response, createSession: true }),
    JSON.stringify({ response, name: "" }),
    JSON.stringify({ response, name: "x".repeat(101) }),
    JSON.stringify({ response, name: "line\nbreak" }),
    JSON.stringify({ response: [response] }),
    JSON.stringify({ name: "no response" }),
    "not json",
  ]) {
    const refused = await f.registrationCall(REGISTRATION_PATH, atlas, {
      engineJar,
      body,
    });
    assert.equal(refused.status, 400, body);
    assert.equal(JSON.parse(refused.body).code, "invalid-request");
  }
  // The options take no body and no query.
  const withBody = await f.registrationCall(OPTIONS_PATH, atlas, {
    body: "{}",
  });
  assert.equal(withBody.status, 400);
  const withQuery = await f.registrationCall(
    `${OPTIONS_PATH}?context=forged`,
    atlas,
  );
  assert.equal(withQuery.status, 400);
  // A registration without the challenge cookie: refused, nothing stored.
  const noChallenge = await f.registrationCall(REGISTRATION_PATH, atlas, {
    body: JSON.stringify({ response }),
  });
  assert.equal(noChallenge.status, 400, noChallenge.body);
  assert.equal(f.db.passkey.length, 0);
  assert.equal(f.db.session.length, 0);
  // The challenge, still unused, then registers.
  const done = await f.registrationCall(REGISTRATION_PATH, atlas, {
    engineJar,
    body: JSON.stringify({ response }),
  });
  assert.equal(done.status, 200, done.body);
  assert.equal(f.db.passkey.length, 1);
  assert.equal(f.db.session.length, 0);
});

test("passkey: the plugin's own registration and management paths stay 404, through Atlas and at the engine", async (t) => {
  const f = await setup();
  t.after(() => f.engine.close());
  const atlas = await f.ownerSession();
  const plugin = [
    ["GET", "/passkey/generate-register-options"],
    ["POST", "/passkey/verify-registration"],
    ["GET", "/passkey/list-user-passkeys"],
    ["POST", "/passkey/delete-passkey"],
    ["POST", "/passkey/update-passkey"],
  ];
  for (const [method, path] of plugin) {
    const answer = await f.call(method, `${PREFIX}${path}`, {
      headers: {
        origin: [ORIGIN],
        cookie: [`__Host-atlas_session=${atlas.session}`],
      },
    });
    assert.equal(answer.status, 404, path);
    // The engine refuses them too (`disabledPaths`), whatever reaches it.
    const direct = await f.engine.handle(
      new Request(`${ORIGIN}${PREFIX}${path}`, {
        method,
        headers: { origin: ORIGIN, "content-type": "application/json" },
        ...(method === "POST" ? { body: "{}" } : {}),
      }),
    );
    assert.equal(direct.status, 404, `engine ${path}`);
  }
  // Atlas's registration paths answer only POST.
  for (const path of [OPTIONS_PATH, REGISTRATION_PATH]) {
    const get = await f.call("GET", path);
    assert.equal(get.status, 404, path);
  }
  assert.equal(f.db.verification.length, 0);
});

test("passkey: a registration context is bound to the owner, the subject and its expiry", async (t) => {
  const f = await setup();
  t.after(() => f.engine.close());
  // A person who is not the owner gets no registration options.
  f.db.user.push({
    ...f.db.user[0],
    id: "11111111-1111-4111-8111-111111111111",
    email: "nora@example.test",
    atlasOwner: false,
  });
  const refused = await f.engine.passkeyRegistrationOptions({
    userId: "11111111-1111-4111-8111-111111111111",
  });
  assert.equal(refused.status, 400);
  assert.equal(f.db.verification.length, 0);
  // The owner's options, verified for another subject: nothing is stored.
  const options = await f.engine.passkeyRegistrationOptions({
    userId: f.owner.id,
  });
  assert.equal(options.status, 200);
  const challengeCookie = options.headers.getSetCookie()[0].split(";")[0];
  const { challenge } = await options.json();
  const response = authenticator().register({ challenge });
  const other = await f.engine.verifyPasskeyRegistration({
    userId: "11111111-1111-4111-8111-111111111111",
    challengeCookie,
    body: { response },
  });
  assert.notEqual(other.status, 200);
  assert.equal(f.db.passkey.length, 0);
  // An expired context: options issued, then the clock passes five minutes.
  const late = await f.engine.passkeyRegistrationOptions({
    userId: f.owner.id,
  });
  const lateCookie = late.headers.getSetCookie()[0].split(";")[0];
  const lateResponse = authenticator().register({
    challenge: (await late.json()).challenge,
  });
  const row = f.db.verification.at(-1);
  row.expiresAt = new Date(Date.now() + 600000);
  const realNow = Date.now;
  t.after(() => {
    Date.now = realNow;
  });
  Date.now = () => realNow() + 301000;
  const expired = await f.engine.verifyPasskeyRegistration({
    userId: f.owner.id,
    challengeCookie: lateCookie,
    body: { response: lateResponse },
  });
  Date.now = realNow;
  assert.notEqual(expired.status, 200);
  assert.equal(f.db.passkey.length, 0);
});

test("passkey: expired challenges are swept when a ceremony starts", async (t) => {
  const f = await setup();
  t.after(() => f.engine.close());
  f.db.verification.push({
    id: "22222222-2222-4222-8222-222222222222",
    identifier: "abandoned",
    value: "{}",
    expiresAt: new Date(Date.now() - 1000),
    createdAt: new Date(Date.now() - 301000),
    updatedAt: new Date(Date.now() - 301000),
  });
  const options = await f.call("GET", SIGN_IN_OPTIONS_PATH);
  assert.equal(options.status, 200, options.body);
  assert.deepEqual(
    f.db.verification.map((row) => row.identifier === "abandoned"),
    [false],
  );
  f.db.verification.push({
    id: "33333333-3333-4333-8333-333333333333",
    identifier: "abandoned",
    value: "{}",
    expiresAt: new Date(Date.now() - 1000),
    createdAt: new Date(Date.now() - 301000),
    updatedAt: new Date(Date.now() - 301000),
  });
  const atlas = await f.ownerSession();
  // The registration start sweeps too, once the sweep's minute has passed
  // (B2: at most one sweep a minute, the test below).
  const realNow = Date.now;
  t.after(() => {
    Date.now = realNow;
  });
  Date.now = () => realNow() + 60001;
  const registration = await f.registrationCall(OPTIONS_PATH, atlas);
  Date.now = realNow;
  assert.equal(registration.status, 200, registration.body);
  assert.ok(f.db.verification.every((row) => row.identifier !== "abandoned"));
});

test("passkey: the sign-in is limited like the password sign-in, 3 in 10 seconds per client address", async (t) => {
  const f = await setup();
  t.after(() => f.engine.close());
  const statuses = [];
  for (let i = 0; i < 4; i += 1)
    statuses.push((await f.call("GET", SIGN_IN_OPTIONS_PATH)).status);
  assert.deepEqual(statuses, [200, 200, 200, 429]);
  // Another address has its own bucket.
  const other = await f.call("GET", SIGN_IN_OPTIONS_PATH, {
    address: "192.0.2.250",
  });
  assert.equal(other.status, 200);
  // The verify post has its own rule and bucket: without a challenge the
  // engine refuses the first three, and the fourth is limited before that.
  const posts = [];
  for (let i = 0; i < 4; i += 1)
    posts.push(
      (
        await f.call("POST", SIGN_IN_PATH, {
          headers: {
            origin: [ORIGIN],
            "content-type": ["application/json"],
          },
          body: JSON.stringify({ response: { id: "x" } }),
        })
      ).status,
    );
  assert.deepEqual(posts, [400, 400, 400, 429]);
});

test("passkey: a registration context opens only unchanged, under its own secret, before it expires", async () => {
  // Loaded by name at run time, so a revert of another adapter hunk leaves
  // this file importable (revert proof).
  const { passkeyContexts } =
    await import("../../server/managed/identity-port/better-auth.mjs");
  const secret = "s".repeat(32);
  const contexts = passkeyContexts(secret);
  const now = 1_800_000_000_000;
  const owner = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";
  const other = "11111111-1111-4111-8111-111111111111";
  const context = contexts.issue(owner, now);
  assert.equal(contexts.open(context, now), owner);
  const [payload, tag] = context.split(".");
  // A changed payload under the original tag: another user, a later expiry.
  for (const forged of [
    [other, now + 300000],
    [owner, now + 3_600_000],
  ]) {
    const changed = Buffer.from(JSON.stringify(forged)).toString("base64url");
    assert.notEqual(changed, payload);
    assert.equal(contexts.open(`${changed}.${tag}`, now), null, forged[0]);
  }
  // A changed tag: one character, and another context's tag.
  const flipped = `${tag[0] === "A" ? "B" : "A"}${tag.slice(1)}`;
  assert.equal(contexts.open(`${payload}.${flipped}`, now), null);
  const foreignTag = contexts.issue(other, now).split(".")[1];
  assert.equal(contexts.open(`${payload}.${foreignTag}`, now), null);
  // Another secret neither opens this context nor issues one this opens.
  const elsewhere = passkeyContexts("t".repeat(32));
  assert.equal(elsewhere.open(context, now), null);
  assert.equal(contexts.open(elsewhere.issue(owner, now), now), null);
  // Expired: five minutes after issue, and later.
  assert.equal(contexts.open(context, now + 299999), owner);
  assert.equal(contexts.open(context, now + 300000), null);
  assert.equal(contexts.open(context, now + 3_600_000), null);
});

test("B2: a registration the check after verification refuses is 403 passkey-refused, not an outage, and stores nothing", async (t) => {
  const f = await setup();
  t.after(() => f.engine.close());
  const atlas = await f.ownerSession();
  // Engine level: the owner's options verified for another subject is the
  // engine's own 403 (an APIError from afterVerification), not its 500.
  const options = await f.engine.passkeyRegistrationOptions({
    userId: f.owner.id,
  });
  const challengeCookie = options.headers.getSetCookie()[0].split(";")[0];
  const other = await f.engine.verifyPasskeyRegistration({
    userId: "11111111-1111-4111-8111-111111111111",
    challengeCookie,
    body: {
      response: authenticator().register({
        challenge: (await options.json()).challenge,
      }),
    },
  });
  assert.equal(other.status, 403);
  assert.equal(f.db.passkey.length, 0);
  // Through Atlas's route: the registration context expired between the
  // options and the registration (its challenge row still valid), so the
  // check after verification refuses it. Atlas answers 403 passkey-refused,
  // its own code: the owner-only "forbidden" would tell the owner they are not
  // the owner (review round 1 of DG-397 B2).
  const engineJar = jar();
  const routeOptions = await f.registrationCall(OPTIONS_PATH, atlas);
  assert.equal(routeOptions.status, 200, routeOptions.body);
  engineJar.take(routeOptions.headers["Set-Cookie"]);
  const { challenge } = JSON.parse(routeOptions.body);
  f.db.verification.at(-1).expiresAt = new Date(Date.now() + 600000);
  const realNow = Date.now;
  t.after(() => {
    Date.now = realNow;
  });
  Date.now = () => realNow() + 301000;
  const refused = await f.registrationCall(REGISTRATION_PATH, atlas, {
    engineJar,
    body: JSON.stringify({ response: authenticator().register({ challenge }) }),
  });
  Date.now = realNow;
  assert.equal(refused.status, 403, refused.body);
  assert.equal(JSON.parse(refused.body).code, "passkey-refused");
  assert.equal(
    JSON.parse(refused.body).error,
    "The passkey was not added. Try again.",
  );
  assert.equal(refused.headers["Cache-Control"], "no-store");
  assert.equal(f.db.passkey.length, 0);
  assert.equal(f.db.session.length, 0);
});

test("B2: an engine fault on registration verify is 503 service-unavailable, and stores nothing", async (t) => {
  // The engine answers its verify with a 500 (a fault, not a refusal).
  const verified = [];
  const f = await setup({
    wrapEngine: (engine) => ({
      ...engine,
      async verifyPasskeyRegistration(input) {
        verified.push(input.userId);
        return new Response('{"message":"internal"}', {
          status: 500,
          headers: { "content-type": "application/json" },
        });
      },
    }),
  });
  t.after(() => f.engine.close());
  const atlas = await f.ownerSession();
  const engineJar = jar();
  const routeOptions = await f.registrationCall(OPTIONS_PATH, atlas);
  assert.equal(routeOptions.status, 200, routeOptions.body);
  engineJar.take(routeOptions.headers["Set-Cookie"]);
  const { challenge } = JSON.parse(routeOptions.body);
  const failed = await f.registrationCall(REGISTRATION_PATH, atlas, {
    engineJar,
    body: JSON.stringify({ response: authenticator().register({ challenge }) }),
  });
  assert.equal(failed.status, 503, failed.body);
  assert.equal(JSON.parse(failed.body).code, "service-unavailable");
  assert.equal(failed.headers["Cache-Control"], "no-store");
  assert.deepEqual(verified, [f.owner.id]);
  assert.equal(f.db.passkey.length, 0);
});

test("B2: the challenge sweep runs at most once a minute per process, not on every ceremony start", async (t) => {
  const f = await setup();
  t.after(() => f.engine.close());
  const expired = (identifier) => ({
    id: randomUUID(),
    identifier,
    value: "{}",
    expiresAt: new Date(Date.now() - 1000),
    createdAt: new Date(Date.now() - 301000),
    updatedAt: new Date(Date.now() - 301000),
  });
  const left = () =>
    f.db.verification
      .filter((row) => row.value === "{}")
      .map((row) => row.identifier);
  f.db.verification.push(expired("first"));
  assert.equal((await f.call("GET", SIGN_IN_OPTIONS_PATH)).status, 200);
  assert.deepEqual(left(), []);
  // A second ceremony within the minute, by sign-in and by registration:
  // no DELETE runs, the expired row stays.
  f.db.verification.push(expired("second"));
  assert.equal((await f.call("GET", SIGN_IN_OPTIONS_PATH)).status, 200);
  const registration = await f.engine.passkeyRegistrationOptions({
    userId: f.owner.id,
  });
  assert.equal(registration.status, 200);
  assert.deepEqual(left(), ["second"]);
  // A minute later the next ceremony sweeps again.
  const realNow = Date.now;
  t.after(() => {
    Date.now = realNow;
  });
  Date.now = () => realNow() + 60001;
  assert.equal(
    (await f.call("GET", SIGN_IN_OPTIONS_PATH, { address: "192.0.2.251" }))
      .status,
    200,
  );
  Date.now = realNow;
  assert.deepEqual(left(), []);
});

test("B2: the password and passkey sign-in answers are a fixed empty object: no engine token, user or ID reaches the page", async (t) => {
  const f = await setup();
  t.after(() => f.engine.close());
  const device = authenticator();
  const registered = await f.register(await f.ownerSession(), device);
  assert.equal(registered.status, 200, registered.body);
  const leaks = (body) =>
    [
      f.owner.id,
      "olive@example.test",
      "Olive Owner",
      ...f.db.session.map((row) => row.token),
    ].filter((secret) => body.includes(secret));
  // Password.
  const password = await f.call("POST", `${PREFIX}/sign-in/email`, {
    headers: { origin: [ORIGIN], "content-type": ["application/json"] },
    body: JSON.stringify({ email: "olive@example.test", password: PASSWORD }),
  });
  assert.equal(password.status, 200, password.body);
  assert.equal(password.body, "{}");
  assert.deepEqual(leaks(password.body), []);
  assert.match(password.headers["Content-Type"], /^application\/json/);
  assert.equal(password.headers["Content-Length"], 2);
  assert.equal(password.headers["Cache-Control"], "no-store");
  // The engine session cookie is still set: the bridge needs it.
  assert.match(
    [].concat(password.headers["Set-Cookie"]).join("\n"),
    new RegExp(`${ENGINE_COOKIE}=`),
  );
  // Passkey.
  const cookies = jar();
  const options = await f.call("GET", SIGN_IN_OPTIONS_PATH);
  cookies.take(options.headers["Set-Cookie"]);
  const passkey = await f.call("POST", SIGN_IN_PATH, {
    headers: {
      origin: [ORIGIN],
      "content-type": ["application/json"],
      cookie: [cookies.header()],
    },
    body: JSON.stringify({
      response: device.assert({
        challenge: JSON.parse(options.body).challenge,
        userHandle: b64(Buffer.from(f.owner.id)),
      }),
    }),
  });
  assert.equal(passkey.status, 200, passkey.body);
  assert.equal(passkey.body, "{}");
  assert.deepEqual(leaks(passkey.body), []);
  assert.match(
    [].concat(passkey.headers["Set-Cookie"]).join("\n"),
    new RegExp(`${ENGINE_COOKIE}=`),
  );
  // A refusal keeps the engine's error body (IdentityEngineError).
  const wrong = await f.call("POST", `${PREFIX}/sign-in/email`, {
    headers: { origin: [ORIGIN], "content-type": ["application/json"] },
    body: JSON.stringify({
      email: "olive@example.test",
      password: "not the password at all",
    }),
  });
  assert.equal(wrong.status, 401);
  assert.equal(typeof JSON.parse(wrong.body).code, "string");
});
