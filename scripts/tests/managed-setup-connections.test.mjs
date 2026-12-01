import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import {
  createHash,
  createSign,
  generateKeyPairSync,
  randomBytes,
} from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { parseCursorKeyring } from "../../server/managed/cursors.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { GOOGLE_CALLBACK_PATH as BETTER_AUTH_GOOGLE_CALLBACK } from "../../server/managed/identity-port/better-auth.mjs";
import {
  ADMINISTRATOR_NOT_OFFERED,
  ADMINISTRATOR_REQUIRED,
  createSetupService,
  SetupConflictError,
  SETUP_ADMINISTRATOR_AUDIT_ACTION,
  SETUP_COOKIE,
  SETUP_PROBE_COOKIE,
  SETUP_PROBE_SECONDS,
  SetupValidationError,
} from "../../server/managed/setup.mjs";
import {
  createSetupProbes,
  GOOGLE_CALLBACK_PATH,
  limitedFetch,
  ProbeLimitError,
} from "../../server/managed/setup-probes.mjs";
import {
  environmentFromStored,
  NO_SIGN_IN_METHOD,
} from "../../server/managed/setup-connections.mjs";

// DG-401 slice B: the setup wizard's sign-in and mail tests and saves.
// Lead decisions 2026-11-30: a test sign-in returns to the address a real
// sign-in uses; the setup branch takes a callback only while setup is open
// and only when the Lax binding cookie, the state, the nonce and PKCE match
// one pending, unexpired test, once; every other callback goes to identity
// unchanged. Sign-in and SMTP values are saved only when they passed a test
// of exactly those values; the OIDC requests reach the provider's own hosts.
const ORIGIN = "https://atlas.example.test";
const TENANT = "11111111-2222-4333-8444-555555555555";
const CLIENT = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const SECRET = "entra~secret.value";
const GOOGLE_CLIENT = "12345-abc.apps.googleusercontent.com";
const GOOGLE_SECRET = "GOCSPX-google-secret";
const keyring = () =>
  parseCursorKeyring(`k1:${randomBytes(32).toString("base64url")}`);
const sha256 = (text) => createHash("sha256").update(text, "utf8").digest();

const entraDraft = (overrides = {}) => ({
  provider: "entra",
  admission: "invitation",
  entra: { tenantId: TENANT, clientId: CLIENT, clientSecret: SECRET },
  ...overrides,
});
const googleDraft = () => ({
  provider: "better-auth",
  admission: "invitation",
  personal: {
    googleClientId: GOOGLE_CLIENT,
    googleClientSecret: GOOGLE_SECRET,
  },
});

const NO_IDENTITY = Object.freeze({
  tested_issuer: null,
  tested_subject: null,
  tested_tenant_id: null,
  tested_object_id: null,
  tested_name: null,
  tested_email: null,
});

/**
 * An in-memory store with the setup repository's semantics (112, 115, 117),
 * and, in a write transaction, the person, administration and audit calls
 * completion makes (recorded in `db.calls`).
 */
function fakeStore() {
  const db = {
    row: null,
    settings: new Map(),
    people: 0,
    owner: false,
    calls: [],
    googleOwner: null,
  };
  const same = (a, b) =>
    Buffer.isBuffer(a) && Buffer.isBuffer(b) && a.equals(b);
  const repository = (writable) => {
    const write = () => {
      if (!writable) throw new Error("read-only transaction");
    };
    return {
      async open() {
        // `db.stale`: what a transaction that started before another one
        // committed reads without the row lock.
        if (db.stale) return true;
        return !db.row?.completed_at && db.people === 0 && !db.owner;
      },
      async state({ lock = false } = {}) {
        if (lock) write();
        if (!lock && db.stale) return { ...db.stale };
        return db.row ? { ...db.row } : null;
      },
      async issueToken(hash, at) {
        write();
        if (db.row?.completed_at) return;
        db.row = {
          sign_in_result: null,
          sign_in_tested: null,
          mail_tested: null,
          ...NO_IDENTITY,
          ...db.row,
          token_hash: hash,
          token_issued_at: at,
          token_used_at: null,
          session_hash: null,
          session_expires_at: null,
          completed_at: null,
          probe_state_hash: null,
          probe_binding_hash: null,
          probe_draft: null,
          probe_expires_at: null,
        };
      },
      async useToken(sessionHash, expiresAt, at) {
        write();
        if (!db.row?.token_hash || db.row.token_used_at || db.row.completed_at)
          return false;
        Object.assign(db.row, {
          token_used_at: at,
          session_hash: sessionHash,
          session_expires_at: expiresAt,
        });
        return true;
      },
      async holdProbe({ stateHash, bindingHash, sealed, expiresAt }) {
        write();
        if (db.row?.completed_at || !db.row?.session_hash) return false;
        Object.assign(db.row, {
          probe_state_hash: stateHash,
          probe_binding_hash: bindingHash,
          probe_draft: sealed,
          probe_expires_at: expiresAt,
          sign_in_result: null,
        });
        return true;
      },
      async takeProbe({ stateHash, bindingHash, at }) {
        write();
        const row = db.row;
        if (
          !row ||
          row.completed_at ||
          !same(row.probe_state_hash, stateHash) ||
          !same(row.probe_binding_hash, bindingHash) ||
          !(row.probe_expires_at > at)
        )
          return null;
        const sealed = row.probe_draft;
        Object.assign(row, {
          probe_state_hash: null,
          probe_binding_hash: null,
          probe_draft: null,
          probe_expires_at: null,
        });
        return sealed;
      },
      async recordSignInResult(result, tested, identity = null) {
        write();
        if ((tested === null) !== (identity === null))
          throw new Error("tested digest and identity go together");
        if (db.row && !db.row.completed_at)
          Object.assign(db.row, {
            sign_in_result: result,
            sign_in_tested: tested,
            ...(identity === null
              ? NO_IDENTITY
              : {
                  tested_issuer: identity.issuer,
                  tested_subject: identity.subject,
                  tested_tenant_id: identity.tenantId ?? null,
                  tested_object_id: identity.objectId ?? null,
                  tested_name: identity.name ?? null,
                  tested_email: identity.email ?? null,
                }),
          });
      },
      async clearSignInTest() {
        write();
        if (db.row && !db.row.completed_at)
          Object.assign(db.row, {
            sign_in_result: null,
            sign_in_tested: null,
            ...NO_IDENTITY,
          });
      },
      async createGoogleOwner(owner) {
        write();
        db.owner = true;
        db.googleOwner = owner;
        return "owner-1";
      },
      async createPasswordOwner(owner) {
        write();
        // `db.failOwner`: the owner write fails (a constraint, a lost
        // connection) after the row lock was taken.
        if (db.failOwner) throw new Error("owner write failed");
        db.owner = true;
        db.passwordOwner = owner;
        return "owner-1";
      },
      async complete(at) {
        write();
        // Migration 117's guard: only with an administrator, only once.
        if (db.row?.completed_at || !db.row?.session_hash) return false;
        if (db.people === 0 && !db.owner) throw new Error("no administrator");
        Object.assign(db.row, {
          completed_at: at,
          session_hash: null,
          session_expires_at: null,
          probe_state_hash: null,
          probe_binding_hash: null,
          probe_draft: null,
          probe_expires_at: null,
          sign_in_tested: null,
          mail_tested: null,
          ...NO_IDENTITY,
        });
        return true;
      },
      async recordMailTested(tested) {
        write();
        if (db.row && !db.row.completed_at) db.row.mail_tested = tested;
      },
      async settings(keys) {
        return new Map(
          keys
            .filter((k) => db.settings.has(k))
            .map((k) => [k, db.settings.get(k)]),
        );
      },
      async putSetting(key, value, sealed) {
        write();
        db.settings.set(key, { value, sealed });
      },
    };
  };
  const call = (name, result) => async (input) => {
    db.calls.push([name, input]);
    return typeof result === "function" ? result(input) : result;
  };
  const people = {
    subjects: {
      upsert: call("subjects.upsert", () => {
        db.people += 1;
        return { id: "subject-1" };
      }),
    },
    administration: {
      lock: call("administration.lock", { adminVersion: 1 }),
      invite: call("administration.invite", {
        version: 2,
        invitationId: "invitation-1",
      }),
      grant: call("administration.grant", { version: 3, grantId: "grant-1" }),
    },
    audit: { append: call("audit.append") },
  };
  return {
    db,
    read: (fn) => fn({ setup: repository(false) }),
    // A failed transaction leaves nothing behind, as in PostgreSQL.
    transaction: async (fn, options = {}) => {
      const saved = {
        ...db,
        row: db.row && { ...db.row },
        settings: new Map(db.settings),
        calls: [...db.calls],
      };
      db.options = options;
      try {
        return await fn({ setup: repository(true), ...people });
      } catch (error) {
        Object.assign(db, saved);
        throw error;
      }
    },
  };
}

const b64 = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");

/**
 * A fake OpenID provider behind an injected fetch: discovery, keys and the
 * token endpoint of Microsoft Entra (one tenant) or Google, a code issued by
 * `authorize` for an authorization address, and every request it saw.
 */
function fakeProvider(kind, { endpoints = {} } = {}) {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const jwk = {
    ...publicKey.export({ format: "jwk" }),
    kid: "k1",
    alg: "RS256",
    use: "sig",
  };
  const entra = kind === "entra";
  const issuer = entra
    ? `https://login.microsoftonline.com/${TENANT}/v2.0`
    : "https://accounts.google.com";
  const metadata = {
    issuer,
    authorization_endpoint: entra
      ? `https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/authorize`
      : "https://accounts.google.com/o/oauth2/v2/auth",
    token_endpoint: entra
      ? `https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/token`
      : "https://oauth2.googleapis.com/token",
    jwks_uri: entra
      ? `https://login.microsoftonline.com/${TENANT}/discovery/v2.0/keys`
      : "https://www.googleapis.com/oauth2/v3/certs",
    response_types_supported: ["code"],
    subject_types_supported: ["pairwise"],
    id_token_signing_alg_values_supported: ["RS256"],
    ...endpoints,
  };
  const clientId = entra ? CLIENT : GOOGLE_CLIENT;
  const provider = {
    secret: entra ? SECRET : GOOGLE_SECRET,
    requests: [],
    codes: new Map(),
  };
  const sign = (claims) => {
    const head = `${b64({ alg: "RS256", kid: "k1", typ: "JWT" })}.${b64(claims)}`;
    return `${head}.${createSign("RSA-SHA256").update(head).sign(privateKey).toString("base64url")}`;
  };
  provider.fetch = async (url, options = {}) => {
    provider.requests.push({ url, redirect: options.redirect });
    if (url === `${issuer}/.well-known/openid-configuration`)
      return Response.json(metadata);
    if (url === metadata.jwks_uri) return Response.json({ keys: [jwk] });
    if (url === metadata.token_endpoint) {
      await provider.onToken?.();
      const body = new URLSearchParams(String(options.body));
      if (
        body.get("client_id") !== clientId ||
        body.get("client_secret") !== provider.secret
      )
        return Response.json(
          entra
            ? {
                error: "invalid_client",
                error_description:
                  "AADSTS7000215: Invalid client secret provided.",
              }
            : { error: "invalid_client", error_description: "Unauthorized" },
          { status: 401 },
        );
      const grant = provider.codes.get(body.get("code"));
      provider.codes.delete(body.get("code"));
      const challenge = createHash("sha256")
        .update(body.get("code_verifier") ?? "")
        .digest("base64url");
      if (
        !grant ||
        grant.challenge !== challenge ||
        grant.redirectUri !== body.get("redirect_uri")
      )
        return Response.json({ error: "invalid_grant" }, { status: 400 });
      const now = Math.floor(Date.now() / 1000);
      return Response.json({
        access_token: "access",
        token_type: "Bearer",
        expires_in: 3600,
        id_token: sign({
          iss: issuer,
          aud: clientId,
          sub: "subject-1",
          iat: now,
          exp: now + 600,
          nonce: grant.nonce,
          ...(entra
            ? { tid: grant.tenant ?? TENANT, oid: CLIENT }
            : { email: "owner@example.org", email_verified: true }),
          ...provider.claims,
        }),
      });
    }
    return new Response("not found", { status: 404 });
  };
  /** The provider's answer to `authorizationUrl`: the callback path and query. */
  provider.authorize = (authorizationUrl, { tenant } = {}) => {
    const url = new URL(authorizationUrl);
    const code = randomBytes(16).toString("base64url");
    provider.codes.set(code, {
      nonce: url.searchParams.get("nonce"),
      challenge: url.searchParams.get("code_challenge"),
      redirectUri: url.searchParams.get("redirect_uri"),
      tenant,
    });
    const back = new URL(url.searchParams.get("redirect_uri"));
    return `${back.pathname}?code=${code}&state=${url.searchParams.get("state")}`;
  };
  return provider;
}

function harness({
  environment = {},
  secrets = {},
  keys = keyring(),
  provider = fakeProvider("entra"),
  smtpTransport,
  hashPassword = async (password) => `hashed:${password.length}`,
  applyOrganization,
} = {}) {
  let now = Date.now();
  const logs = [];
  const store = fakeStore();
  const service = createSetupService({
    store,
    setup: { publicOrigin: ORIGIN, environment, secrets },
    keys,
    clock: () => now,
    logger: (entry) => logs.push(entry),
    probes: createSetupProbes({ fetch: provider.fetch, smtpTransport }),
    hashPassword,
    ...(applyOrganization ? { applyOrganization } : {}),
  });
  return {
    store,
    service,
    logs,
    provider,
    advance: (ms) => {
      now += ms;
    },
    /** A live setup session (token issued, exchanged). */
    async session() {
      await service.issueToken();
      const token = logs.findLast((e) => e.event === "setup-token").token;
      return service.exchangeToken(token);
    },
  };
}

/** Starts and finishes a test sign-in at the service; its result. */
async function testSignIn(h, session, draft, authorize = {}) {
  // The body and the answers the routes carry match the contract (1.43.0).
  validateManagedModel("SetupSignInTestRequest", { draft });
  const begun = await h.service.beginSignInTest(session, draft);
  if (begun.result)
    return validateManagedModel("SetupSignInTestStart", begun).result;
  validateManagedModel("SetupSignInTestStart", {
    authorizationUrl: begun.authorizationUrl,
  });
  const back = h.provider.authorize(begun.authorizationUrl, authorize);
  const at = back.indexOf("?");
  const done = await h.service.completeSignInTest({
    path: back.slice(0, at),
    search: back.slice(at),
    binding: begun.binding,
  });
  return done.result;
}

async function running(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-setup-connections-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "dist"), { recursive: true });
  await writeFile(
    join(dir, "dist/index.html"),
    "<!doctype html><title>Atlas</title>",
  );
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
  const port = server.address().port;
  return (path, { method = "GET", headers = {}, body } = {}) =>
    new Promise((resolve, reject) => {
      const req = request(
        {
          host: "127.0.0.1",
          port,
          path,
          method,
          agent: false,
          headers: {
            ...(method !== "GET"
              ? { origin: ORIGIN, "content-type": "application/json" }
              : {}),
            ...headers,
          },
        },
        (res) => {
          const chunks = [];
          res.on("data", (chunk) => chunks.push(chunk));
          res.on("end", () => {
            const text = Buffer.concat(chunks).toString();
            let parsed = text;
            try {
              parsed = JSON.parse(text);
            } catch {
              // HTML or empty.
            }
            resolve({
              status: res.statusCode,
              headers: res.headers,
              body: parsed,
            });
          });
        },
      );
      req.on("error", reject);
      req.end(body === undefined ? undefined : JSON.stringify(body));
    });
}

/** The server with a setup service and identity fakes that count callbacks. */
async function served(t, h) {
  const identityCalls = [];
  const call = await running(t, {
    setup: h.service,
    identity: {
      callbackUrl: (url) => `${ORIGIN}${url}`,
      async completeLogin(input) {
        identityCalls.push(input.callbackUrl);
        throw new IdentityError("authentication-required");
      },
    },
    identityRoutes: {
      prefix: "/api/identity/better-auth/",
      async handle({ req, res }) {
        identityCalls.push(req.url);
        res.writeHead(200, { "content-type": "text/plain" });
        res.end("identity");
      },
    },
  });
  return { call, identityCalls };
}

const sessionCookie = (session) => `${SETUP_COOKIE}=${session}`;
const probeOf = (response) =>
  response.headers["set-cookie"]?.[0]?.match(
    new RegExp(`^${SETUP_PROBE_COOKIE}=([A-Za-z0-9_-]{43});`),
  )?.[1];

test("a test sign-in starts on Microsoft's hosts and its callback is the wizard's only with the probe cookie and the pending state, once", async (t) => {
  const h = harness();
  const session = await h.session();
  const { call, identityCalls } = await served(t, h);
  const begun = await call("/api/setup/sign-in/test", {
    method: "POST",
    headers: { cookie: sessionCookie(session) },
    body: { draft: entraDraft() },
  });
  assert.equal(begun.status, 200, JSON.stringify(begun.body));
  assert.match(
    begun.headers["set-cookie"][0],
    new RegExp(
      `^${SETUP_PROBE_COOKIE}=[A-Za-z0-9_-]{43}; Path=/; Max-Age=${SETUP_PROBE_SECONDS}; Secure; HttpOnly; SameSite=Lax$`,
    ),
  );
  const probe = probeOf(begun);
  const url = new URL(begun.body.authorizationUrl);
  assert.equal(url.origin, "https://login.microsoftonline.com");
  // The address a real sign-in uses, already registered with the provider.
  assert.equal(
    url.searchParams.get("redirect_uri"),
    `${ORIGIN}/api/auth/callback`,
  );
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.ok(url.searchParams.get("nonce"));
  // Only hashes and a sealed attempt are held; the secret is in neither.
  const row = h.store.db.row;
  assert.deepEqual(row.probe_state_hash, sha256(url.searchParams.get("state")));
  assert.deepEqual(row.probe_binding_hash, sha256(probe));
  assert.ok(!row.probe_draft.includes(SECRET));
  const back = h.provider.authorize(begun.body.authorizationUrl);

  // (1) Without the binding cookie, or with another one, the callback goes
  // to identity unchanged and the test stays pending.
  for (const headers of [
    {},
    {
      cookie: `${SETUP_PROBE_COOKIE}=${randomBytes(32).toString("base64url")}`,
    },
    {
      cookie: `${SETUP_PROBE_COOKIE}=${probe}; ${SETUP_PROBE_COOKIE}=${probe}`,
    },
  ]) {
    const before = identityCalls.length;
    const other = await call(back, { headers });
    assert.notEqual(other.status, 303, JSON.stringify(headers));
    assert.equal(identityCalls.length, before + 1, JSON.stringify(headers));
    assert.deepEqual(h.store.db.row.probe_binding_hash, sha256(probe));
    assert.equal(h.store.db.row.sign_in_result, null);
  }
  // A callback carrying a second state is not one test's return either.
  const single = identityCalls.length;
  const doubled = await call(
    `${back}&state=${randomBytes(8).toString("hex")}`,
    {
      headers: { cookie: `${SETUP_PROBE_COOKIE}=${probe}` },
    },
  );
  assert.notEqual(doubled.status, 303);
  assert.equal(identityCalls.length, single + 1);
  assert.deepEqual(h.store.db.row.probe_binding_hash, sha256(probe));

  // With it: the wizard's. 303 back to the wizard's page (DG-401 C2: the sign-in window
  // lands on /setup, tells the wizard and closes), the cookie cleared, passed.
  const before = identityCalls.length;
  const done = await call(back, {
    headers: { cookie: `${SETUP_PROBE_COOKIE}=${probe}` },
  });
  assert.equal(done.status, 303);
  assert.equal(done.headers.location, "/setup");
  assert.match(
    done.headers["set-cookie"][0],
    new RegExp(`^${SETUP_PROBE_COOKIE}=; Path=/; Max-Age=0;`),
  );
  assert.equal(identityCalls.length, before);
  const state = validateManagedModel(
    "SetupState",
    await h.service.state(session),
  );
  assert.equal(state.signInTest.kind, "success", state.signInTest.message);
  assert.equal(h.store.db.row.probe_state_hash, null);

  // (2) Reused: the same callback and cookie again is identity's.
  const again = await call(back, {
    headers: { cookie: `${SETUP_PROBE_COOKIE}=${probe}` },
  });
  assert.notEqual(again.status, 303);
  assert.equal(identityCalls.length, before + 1);
  assert.equal((await h.service.state(session)).signInTest.kind, "success");
});

test("an expired or replaced test sign-in is refused by the setup branch and goes to identity", async (t) => {
  const h = harness();
  const session = await h.session();
  const { call, identityCalls } = await served(t, h);
  const begin = async () => {
    const begun = await call("/api/setup/sign-in/test", {
      method: "POST",
      headers: { cookie: sessionCookie(session) },
      body: { draft: entraDraft() },
    });
    return {
      probe: probeOf(begun),
      back: h.provider.authorize(begun.body.authorizationUrl),
    };
  };
  // Expired: fifteen minutes and one millisecond later.
  const late = await begin();
  h.advance(SETUP_PROBE_SECONDS * 1000 + 1);
  const expired = await call(late.back, {
    headers: { cookie: `${SETUP_PROBE_COOKIE}=${late.probe}` },
  });
  assert.notEqual(expired.status, 303);
  assert.equal(identityCalls.length, 1);
  assert.equal(h.store.db.row.sign_in_result, null);
  // Replaced: a second test ends the first; the first state is identity's.
  const first = await begin();
  const second = await begin();
  const replaced = await call(first.back, {
    headers: { cookie: `${SETUP_PROBE_COOKIE}=${second.probe}` },
  });
  assert.notEqual(replaced.status, 303);
  assert.equal(identityCalls.length, 2);
  const passed = await call(second.back, {
    headers: { cookie: `${SETUP_PROBE_COOKIE}=${second.probe}` },
  });
  assert.equal(passed.status, 303);
  assert.equal(identityCalls.length, 2);
});

test("once setup is closed or completed, the setup branch is unreachable", async (t) => {
  for (const close of [
    (db) => {
      db.people = 1;
    },
    (db) => {
      db.owner = true;
    },
    (db) => {
      db.row.completed_at = new Date();
    },
  ]) {
    const h = harness();
    const session = await h.session();
    const { call, identityCalls } = await served(t, h);
    const begun = await call("/api/setup/sign-in/test", {
      method: "POST",
      headers: { cookie: sessionCookie(session) },
      body: { draft: entraDraft() },
    });
    const probe = probeOf(begun);
    const back = h.provider.authorize(begun.body.authorizationUrl);
    close(h.store.db);
    const after = await call(back, {
      headers: { cookie: `${SETUP_PROBE_COOKIE}=${probe}` },
    });
    assert.notEqual(after.status, 303, String(close));
    assert.equal(identityCalls.length, 1, String(close));
    assert.equal(h.store.db.row.sign_in_result, null, String(close));
  }
});

test("a test's return at another sign-in address fails, and one that finishes after setup completed records nothing", async (t) => {
  const h = harness();
  const session = await h.session();
  const { call } = await served(t, h);
  const begin = async () => {
    const begun = await call("/api/setup/sign-in/test", {
      method: "POST",
      headers: { cookie: sessionCookie(session) },
      body: { draft: entraDraft() },
    });
    const back = h.provider.authorize(begun.body.authorizationUrl);
    return { probe: probeOf(begun), query: back.slice(back.indexOf("?")) };
  };
  // Microsoft's return delivered at Google's callback: spent, never passed.
  const moved = await begin();
  const elsewhere = await call(`${GOOGLE_CALLBACK_PATH}${moved.query}`, {
    headers: { cookie: `${SETUP_PROBE_COOKIE}=${moved.probe}` },
  });
  assert.equal(elsewhere.status, 303);
  assert.equal((await h.service.state(session)).signInTest.kind, "failure");
  assert.equal(h.store.db.row.sign_in_tested, null);
  // Setup completes while the code is exchanged: nothing is recorded.
  const late = await begin();
  const recorded = h.store.db.row.sign_in_result;
  let exchanged = false;
  h.provider.onToken = () => {
    exchanged = true;
    h.store.db.row.completed_at = new Date();
  };
  await call(`/api/auth/callback${late.query}`, {
    headers: { cookie: `${SETUP_PROBE_COOKIE}=${late.probe}` },
  });
  assert.ok(exchanged);
  assert.equal(h.store.db.row.sign_in_tested, null);
  assert.deepEqual(h.store.db.row.sign_in_result, recorded);
});

test("a Google test sign-in uses Google's hosts only and returns through the personal sign-in callback", async (t) => {
  // The setup branch listens where Better Auth's Google callback is.
  assert.equal(GOOGLE_CALLBACK_PATH, BETTER_AUTH_GOOGLE_CALLBACK);
  const h = harness({ provider: fakeProvider("google") });
  const session = await h.session();
  const { call, identityCalls } = await served(t, h);
  const begun = await call("/api/setup/sign-in/test", {
    method: "POST",
    headers: { cookie: sessionCookie(session) },
    body: { draft: googleDraft() },
  });
  assert.equal(begun.status, 200, JSON.stringify(begun.body));
  const url = new URL(begun.body.authorizationUrl);
  assert.equal(url.origin, "https://accounts.google.com");
  assert.equal(
    url.searchParams.get("redirect_uri"),
    `${ORIGIN}${GOOGLE_CALLBACK_PATH}`,
  );
  const back = h.provider.authorize(begun.body.authorizationUrl);
  // Without the cookie: Better Auth's own route answers.
  assert.equal((await call(back)).body, "identity");
  assert.equal(identityCalls.length, 1);
  const done = await call(back, {
    headers: { cookie: `${SETUP_PROBE_COOKIE}=${probeOf(begun)}` },
  });
  assert.equal(done.status, 303);
  assert.equal((await h.service.state(session)).signInTest.kind, "success");
  // Every request went to Google's hosts, never following a redirect.
  assert.ok(h.provider.requests.length >= 3);
  for (const { url: target, redirect } of h.provider.requests) {
    assert.ok(
      [
        "https://accounts.google.com",
        "https://oauth2.googleapis.com",
        "https://www.googleapis.com",
      ].includes(new URL(target).origin),
      target,
    );
    assert.equal(redirect, "error");
  }
});

test("a provider that names an endpoint outside its own hosts stops the test before any request there", async () => {
  for (const [kind, draft, endpoint] of [
    ["google", googleDraft(), { token_endpoint: "https://evil.example/token" }],
    ["google", googleDraft(), { jwks_uri: "https://evil.example/keys" }],
    [
      "entra",
      entraDraft(),
      { authorization_endpoint: "https://evil.example/authorize" },
    ],
  ]) {
    const h = harness({
      provider: fakeProvider(kind, { endpoints: endpoint }),
    });
    const session = await h.session();
    const begun = await h.service.beginSignInTest(session, draft);
    assert.equal(begun.result?.kind, "failure", JSON.stringify(endpoint));
    assert.match(begun.result.message, /outside its own hosts/);
    assert.equal(h.store.db.row.probe_state_hash, null);
    assert.ok(
      h.provider.requests.every(({ url }) => !url.includes("evil.example")),
    );
    assert.equal(JSON.parse(h.store.db.row.sign_in_result).kind, "failure");
  }
  // The transport itself: another host, or credentials in the address, never
  // reach the network.
  const seen = [];
  const limited = limitedFetch(["https://accounts.google.com"], async (url) => {
    seen.push(url);
    return new Response("{}");
  });
  for (const url of [
    "https://evil.example/.well-known/openid-configuration",
    "https://user:pw@accounts.google.com/x",
    "http://accounts.google.com/x",
    "https://accounts.google.com.evil.example/x",
  ])
    await assert.rejects(limited(url, {}), ProbeLimitError, url);
  assert.deepEqual(seen, []);
  await limited("https://accounts.google.com/x", {});
  assert.deepEqual(seen, ["https://accounts.google.com/x"]);
  // An answer over 1 MiB is refused.
  const huge = limitedFetch(
    ["https://accounts.google.com"],
    async () => new Response(Buffer.alloc(1048577)),
  );
  await assert.rejects(
    huge("https://accounts.google.com/x", {}),
    ProbeLimitError,
  );
});

test("sign-in is saved only after a passed test of exactly these values; admission edits need no new test", async () => {
  const h = harness();
  const session = await h.session();
  const refusedSave = (draft) =>
    assert.rejects(h.service.saveSignIn(session, draft), (error) => {
      assert.ok(error instanceof SetupValidationError);
      assert.match(error.message, /Test sign-in with these settings/);
      return true;
    });
  // Never tested: refused, nothing stored.
  await refusedSave(entraDraft());
  assert.equal(h.store.db.settings.size, 0);
  // A failed test (wrong secret) records why and still refuses the save.
  h.provider.secret = "another-secret";
  const failed = await testSignIn(h, session, entraDraft());
  assert.equal(failed.kind, "failure");
  assert.equal(failed.providerCode, "AADSTS7000215");
  assert.match(failed.message, /Value, not its Secret ID/);
  await refusedSave(entraDraft());
  h.provider.secret = SECRET;
  // Passed: saved, the secret sealed.
  assert.equal((await testSignIn(h, session, entraDraft())).kind, "success");
  const saved = await h.service.saveSignIn(session, entraDraft());
  assert.equal(saved.signIn.provider.value, "entra");
  assert.equal(saved.signIn.entra.tenantId.value, TENANT);
  assert.deepEqual(saved.signIn.entra.clientSecret, {
    value: "",
    source: { kind: "stored" },
    secret: true,
    secretSet: true,
  });
  const stored = h.store.db.settings.get("entra.client-secret");
  assert.equal(stored.sealed, true);
  assert.ok(!stored.value.includes(SECRET));
  assert.ok(!JSON.stringify(saved).includes(SECRET));
  // Admission and domains are not part of the test.
  const domain = await h.service.saveSignIn(
    session,
    entraDraft({ admission: "domain", domains: "example.org, Example.com" }),
  );
  assert.equal(domain.signIn.admission.value, "domain");
  assert.equal(domain.signIn.domains.value, "example.org, example.com");
  // The secret kept by omission is the tested one: still saves.
  await h.service.saveSignIn(session, {
    provider: "entra",
    admission: "invitation",
    entra: { tenantId: TENANT, clientId: CLIENT, clientSecret: "" },
  });
  // A changed connection value needs a new test.
  await refusedSave(
    entraDraft({
      entra: {
        tenantId: TENANT,
        clientId: CLIENT,
        clientSecret: "changed-secret",
      },
    }),
  );
  // Values Atlas does not offer are refused in plain words.
  for (const [draft, pattern] of [
    [entraDraft({ admission: "open" }), /Open sign-up is not offered/],
    [entraDraft({ provider: "enterprise-sso" }), /not available/],
    [entraDraft({ admission: "domain", domains: "" }), /at least one domain/],
    [
      entraDraft({ admission: "directory-groups" }),
      /at least one eligible group/,
    ],
  ])
    await assert.rejects(h.service.saveSignIn(session, draft), pattern);
  // A token for another tenant does not pass.
  const foreign = await testSignIn(h, session, entraDraft(), {
    tenant: "99999999-2222-4333-8444-555555555555",
  });
  assert.equal(foreign.kind, "failure");
  assert.match(foreign.message, /another tenant/);
});

test("a test email goes through the draft's SMTP server; SMTP is saved only after a passed test of these values", async () => {
  const sent = [];
  let fail = null;
  const h = harness({
    smtpTransport: (config) => ({
      async sendMail(mail) {
        if (fail) throw fail;
        sent.push({ config, mail });
      },
    }),
  });
  const session = await h.session();
  const smtp = {
    adapter: "smtp",
    smtp: {
      host: "smtp.example.org",
      port: "587",
      security: "starttls",
      username: "atlas",
      password: "mail-pw",
      sender: "atlas@example.org",
    },
  };
  const refusedSave = (draft) =>
    assert.rejects(
      h.service.saveMail(session, draft),
      /Send a test email with these settings/,
    );
  await refusedSave(smtp);
  // A bad recipient or a choice with nothing to test is a 422.
  await assert.rejects(
    h.service.testMail(session, { draft: smtp, to: "not an address" }),
    SetupValidationError,
  );
  await assert.rejects(
    h.service.testMail(session, {
      draft: { adapter: "none" },
      to: "me@example.org",
    }),
    /Only an SMTP server is tested/,
  );
  // Failures in plain words.
  fail = Object.assign(new Error("Invalid login"), {
    code: "EAUTH",
    phase: "connect",
  });
  const refused = await h.service.testMail(session, {
    draft: smtp,
    to: "me@example.org",
  });
  assert.deepEqual(refused, {
    kind: "failure",
    message: "The SMTP server refused the username or password.",
    providerCode: "EAUTH",
  });
  await refusedSave(smtp);
  fail = Object.assign(new Error("connect ECONNREFUSED"), {
    code: "ECONNECTION",
    phase: "connect",
  });
  assert.match(
    (await h.service.testMail(session, { draft: smtp, to: "me@example.org" }))
      .message,
    /could not reach the SMTP server at smtp.example.org:587/,
  );
  // Passed: one email, to the recipient, through the draft's server.
  fail = null;
  validateManagedModel("SetupMailTestRequest", {
    draft: smtp,
    to: "me@example.org",
  });
  const passed = await h.service.testMail(session, {
    draft: smtp,
    to: "me@example.org",
  });
  assert.equal(passed.kind, "success");
  validateManagedModel("SetupProbeAnswer", { result: passed });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].config.host, "smtp.example.org");
  assert.equal(sent[0].config.password, "mail-pw");
  assert.equal(sent[0].mail.to, "me@example.org");
  const saved = await h.service.saveMail(session, smtp);
  assert.equal(saved.mail.adapter.value, "smtp");
  assert.equal(saved.mail.smtp.password.secretSet, true);
  assert.equal(h.store.db.settings.get("mail.smtp-password").sealed, true);
  assert.ok(!JSON.stringify(saved).includes("mail-pw"));
  // A changed password needs a new test; no email at all needs none.
  await refusedSave({ ...smtp, smtp: { ...smtp.smtp, password: "other-pw" } });
  assert.equal(
    (await h.service.saveMail(session, { adapter: "none" })).mail.adapter.value,
    "none",
  );
});

test("a passed test is recorded keyed by the cursor key, and without keys a mail password is not tested", async () => {
  const smtp = {
    adapter: "smtp",
    smtp: {
      host: "smtp.example.org",
      port: "587",
      security: "starttls",
      username: "atlas",
      password: "mail-pw",
      sender: "atlas@example.org",
    },
  };
  const sent = [];
  const transport = () => ({
    async sendMail(mail) {
      sent.push(mail);
    },
  });
  // The same values under two keys leave two different records: the record
  // is no plain hash a password could be guessed from.
  const mail = [];
  const signIn = [];
  for (const keys of [keyring(), keyring()]) {
    const h = harness({ keys, smtpTransport: transport });
    const session = await h.session();
    const passed = await h.service.testMail(session, {
      draft: smtp,
      to: "me@example.org",
    });
    assert.equal(passed.kind, "success");
    mail.push(h.store.db.row.mail_tested);
    assert.equal((await testSignIn(h, session, entraDraft())).kind, "success");
    signIn.push(h.store.db.row.sign_in_tested);
    // Each still saves under its own key.
    await h.service.saveMail(session, smtp);
    await h.service.saveSignIn(session, entraDraft());
  }
  assert.equal(mail[0].length, 32);
  assert.notDeepEqual(mail[0], mail[1]);
  assert.equal(signIn[0].length, 32);
  assert.notDeepEqual(signIn[0], signIn[1]);
  // Without keys, a mail password is refused before any email is sent.
  const bare = harness({ keys: null, smtpTransport: transport });
  const session = await bare.session();
  const before = sent.length;
  await assert.rejects(
    bare.service.testMail(session, { draft: smtp, to: "me@example.org" }),
    /cannot test a mail password yet: set ATLAS_CURSOR_KEYS/,
  );
  assert.equal(sent.length, before);
  assert.equal(bare.store.db.row.mail_tested ?? null, null);
});

test("environment-fixed connection fields cannot change and an environment secret never comes back", async () => {
  const h = harness({
    environment: {
      ATLAS_IDENTITY_PROVIDER: "entra",
      ATLAS_ENTRA_TENANT_ID: TENANT,
      ATLAS_ENTRA_MEMBERSHIP_MODE: "transitive",
    },
    secrets: { ATLAS_ENTRA_CLIENT_SECRET: SECRET },
  });
  const session = await h.session();
  const state = validateManagedModel(
    "SetupState",
    await h.service.state(session),
  );
  assert.deepEqual(state.signIn.provider, {
    value: "entra",
    source: { kind: "environment", key: "ATLAS_IDENTITY_PROVIDER" },
  });
  assert.deepEqual(state.signIn.entra.nestedGroups, {
    value: true,
    source: { kind: "environment", key: "ATLAS_ENTRA_MEMBERSHIP_MODE" },
  });
  assert.deepEqual(state.signIn.entra.clientSecret, {
    value: "",
    source: { kind: "environment", key: "ATLAS_ENTRA_CLIENT_SECRET" },
    secret: true,
    secretSet: true,
  });
  assert.equal(state.signInTest, null);
  assert.ok(!JSON.stringify(state).includes(SECRET));
  // A changed fixed value names its key; the secret may only be left empty.
  for (const [draft, key] of [
    [
      { entra: { tenantId: "99999999-2222-4333-8444-555555555555" } },
      "ATLAS_ENTRA_TENANT_ID",
    ],
    [{ provider: "better-auth" }, "ATLAS_IDENTITY_PROVIDER"],
    [
      { entra: { clientId: CLIENT, clientSecret: "other" } },
      "ATLAS_ENTRA_CLIENT_SECRET",
    ],
  ])
    await assert.rejects(
      h.service.beginSignInTest(session, draft),
      new RegExp(`${key}; change it there`),
    );
  // The environment's values are the ones tested.
  const passed = await testSignIn(h, session, { entra: { clientId: CLIENT } });
  assert.equal(passed.kind, "success", passed.message);
  const saved = await h.service.saveSignIn(session, {
    admission: "invitation",
    entra: { clientId: CLIENT },
  });
  assert.equal(saved.signIn.entra.clientId.value, CLIENT);
  // Nothing fixed by the environment was stored.
  for (const key of [
    "sign-in.provider",
    "entra.tenant-id",
    "entra.client-secret",
    "entra.nested-groups",
  ])
    assert.equal(h.store.db.settings.has(key), false, key);
});

test("without the cursor keys a test sign-in is refused in plain words, and only with a live session", async () => {
  const h = harness({ keys: null });
  const session = await h.session();
  await assert.rejects(
    h.service.beginSignInTest(session, entraDraft()),
    /cannot test sign-in yet: set ATLAS_CURSOR_KEYS/,
  );
  assert.equal(h.provider.requests.length, 0);
  // Without a session: null (the route's 404), and nothing reaches a provider.
  const other = harness();
  await other.session();
  const forged = randomBytes(32).toString("base64url");
  assert.equal(await other.service.beginSignInTest(forged, entraDraft()), null);
  assert.equal(
    await other.service.testMail(forged, { draft: {}, to: "me@example.org" }),
    null,
  );
  assert.equal(await other.service.saveSignIn(forged, entraDraft()), null);
  assert.equal(await other.service.saveMail(forged, { adapter: "none" }), null);
  assert.equal(other.provider.requests.length, 0);
});

// DG-401 slice C1 (lead decision 2026-11-30, departing from the prototype's
// typed email address): the first administrator is the identity a passed
// test sign-in proved, bound to the digest of the values it tested; finishing
// setup grants it and completes setup in one transaction, once.
const organization = { name: "Example Org", shortName: "EX" };

async function ready(h, draft) {
  const session = await h.session();
  await h.service.saveOrganization(session, organization);
  assert.equal((await testSignIn(h, session, draft)).kind, "success");
  await h.service.saveSignIn(session, draft);
  return session;
}

// DG-505 (supervisor decision 2026-12-01): finishing setup puts the stored
// organization names in effect at once, with the environment still winning;
// before setup completes nothing stored is in effect.
test("finishing setup applies the stored organization names at once; the environment wins", async () => {
  const applied = [];
  const h = harness({
    environment: { ATLAS_ORGANIZATION_SHORT_NAME: "ENV" },
    applyOrganization: (names) => applied.push(names),
  });
  const session = await h.session();
  await h.service.saveOrganization(session, { name: "Example Org" });
  // A short name stored before the environment set one: the environment wins.
  h.store.db.settings.set("organization.short-name", {
    value: "EX",
    sealed: false,
  });
  assert.equal((await testSignIn(h, session, entraDraft())).kind, "success");
  await h.service.saveSignIn(session, entraDraft());
  assert.deepEqual(await h.service.organizationInEffect(), {
    name: null,
    shortName: "ENV",
  });
  assert.deepEqual(applied, []);
  assert.deepEqual(
    await h.service.completeSetup(session, { requestId: "r1" }),
    { restart: true },
  );
  assert.deepEqual(applied, [{ name: "Example Org", shortName: "ENV" }]);
  assert.deepEqual(await h.service.organizationInEffect(), {
    name: "Example Org",
    shortName: "ENV",
  });
  // A second finish changes nothing and applies nothing again.
  assert.equal(
    await h.service.completeSetup(session, { requestId: "r2" }),
    null,
  );
  assert.equal(applied.length, 1);
});

test("finishing setup still succeeds when the names cannot be read back; it logs a code, never a name", async () => {
  const h = harness({
    applyOrganization: () => {
      throw Object.assign(new Error("Example Org"), { code: "boom" });
    },
  });
  const session = await ready(h, entraDraft());
  assert.deepEqual(
    await h.service.completeSetup(session, { requestId: "r1" }),
    { restart: true },
  );
  const entry = h.logs.find(
    (e) => e.event === "setup-organization-not-applied",
  );
  assert.deepEqual(entry && { code: entry.code }, { code: "boom" });
  assert.ok(!JSON.stringify(h.logs).includes("Example Org"));
});

test("a passed Microsoft Entra test binds that person; finishing makes them administrator and completes setup, once", async () => {
  const h = harness();
  const session = await h.session();
  await h.service.saveOrganization(session, organization);
  const before = await h.service.state(session);
  assert.equal(before.administrator, null);
  validateManagedModel("SetupState", before);
  await assert.rejects(
    h.service.completeSetup(session, { requestId: "r0" }),
    /Save the sign-in settings/,
  );
  assert.equal((await testSignIn(h, session, entraDraft())).kind, "success");
  // Matched on issuer and subject, tenant and object ID; never the email.
  assert.equal(h.store.db.row.tested_tenant_id, TENANT);
  assert.equal(h.store.db.row.tested_object_id, CLIENT);
  assert.equal(h.store.db.row.tested_subject, "subject-1");
  assert.match(h.store.db.row.tested_issuer, /login\.microsoftonline\.com/);
  await h.service.saveSignIn(session, entraDraft());
  const state = await h.service.state(session);
  assert.deepEqual(state.administrator, {
    provider: "entra",
    name: "",
    email: "",
  });
  validateManagedModel("SetupState", state);
  const done = await h.service.completeSetup(session, { requestId: "r1" });
  assert.deepEqual(validateManagedModel("SetupCompleted", done), {
    restart: true,
  });
  // One policy-mutating transaction: the person, invited, granted, audited.
  assert.equal(h.store.db.options.policyMutation, true);
  const calls = Object.fromEntries(h.store.db.calls);
  assert.deepEqual(calls["subjects.upsert"], {
    tenantId: TENANT,
    objectId: CLIENT,
    displayName: CLIENT,
    identityProvider: "entra",
    externalSubject: null,
  });
  assert.equal(calls["administration.grant"].via, "operator");
  assert.equal(calls["administration.grant"].expectedVersion, 2);
  assert.equal(calls["audit.append"].action, SETUP_ADMINISTRATOR_AUDIT_ACTION);
  assert.equal(calls["audit.append"].requestId, "r1");
  // Completed, the session and the test gone with it.
  const row = h.store.db.row;
  assert.ok(row.completed_at);
  for (const column of [
    "session_hash",
    "sign_in_tested",
    "mail_tested",
    "probe_draft",
    "tested_issuer",
    "tested_subject",
    "tested_tenant_id",
    "tested_object_id",
  ])
    assert.equal(row[column], null, column);
  // Single use: a second call finds no open setup, nothing changes.
  const people = h.store.db.people;
  assert.equal(
    await h.service.completeSetup(session, { requestId: "r2" }),
    null,
  );
  assert.equal(h.store.db.people, people);
  assert.equal(await h.service.state(session), null);
});

test("two finish calls at once: the one that waits for the row lock answers the uniform 404", async () => {
  const h = harness();
  const session = await ready(h, entraDraft());
  const before = { ...h.store.db.row };
  assert.deepEqual(
    await h.service.completeSetup(session, { requestId: "r1" }),
    { restart: true },
  );
  const calls = h.store.db.calls.length;
  // The second call read the open setup before the first committed, then
  // took the row lock and found it completed.
  h.store.db.stale = before;
  assert.equal(
    await h.service.completeSetup(session, { requestId: "r2" }),
    null,
  );
  assert.equal(h.store.db.calls.length, calls);
});

test("settings changed after the test clear the bound identity, and finishing asks for a new test", async () => {
  const h = harness();
  const session = await ready(h, entraDraft());
  // A later test of other values passes but is not saved: the bound
  // identity proved values Atlas would not use.
  h.provider.secret = "changed-secret";
  const other = entraDraft({
    entra: {
      tenantId: TENANT,
      clientId: CLIENT,
      clientSecret: "changed-secret",
    },
  });
  assert.equal((await testSignIn(h, session, other)).kind, "success");
  assert.equal((await h.service.state(session)).administrator, null);
  await assert.rejects(
    h.service.completeSetup(session, { requestId: "r1" }),
    (error) => {
      assert.ok(error instanceof SetupValidationError);
      assert.match(error.message, /changed after the test/);
      return true;
    },
  );
  // The clearing committed; no person and no completion.
  const row = h.store.db.row;
  assert.equal(row.tested_issuer, null);
  assert.equal(row.tested_object_id, null);
  assert.equal(row.sign_in_tested, null);
  assert.equal(row.completed_at, null);
  assert.equal(h.store.db.calls.length, 0);
  await assert.rejects(
    h.service.completeSetup(session, { requestId: "r2" }),
    /Test sign-in before finishing setup/,
  );
  // A new test of the saved values binds again and finishing works.
  h.provider.secret = SECRET;
  assert.equal((await testSignIn(h, session, entraDraft())).kind, "success");
  assert.deepEqual(
    await h.service.completeSetup(session, { requestId: "r3" }),
    { restart: true },
  );
});

test("a failed test or a missing organization name never binds or completes", async () => {
  const h = harness();
  const session = await ready(h, entraDraft());
  h.provider.secret = "another-secret";
  assert.equal((await testSignIn(h, session, entraDraft())).kind, "failure");
  assert.equal(h.store.db.row.tested_issuer, null);
  assert.equal((await h.service.state(session)).administrator, null);
  await assert.rejects(
    h.service.completeSetup(session, { requestId: "r1" }),
    /Test sign-in before finishing setup/,
  );
  const unnamed = harness();
  const other = await unnamed.session();
  assert.equal(
    (await testSignIn(unnamed, other, entraDraft())).kind,
    "success",
  );
  await unnamed.service.saveSignIn(other, entraDraft());
  await assert.rejects(
    unnamed.service.completeSetup(other, { requestId: "r1" }),
    /Name the organization/,
  );
  assert.equal(unnamed.store.db.row.completed_at, null);
  // An environment name of control characters only is no name: at start it
  // is unset (config.mjs plainName), so finishing refuses it too.
  const controlOnly = harness({
    environment: { ATLAS_ORGANIZATION_NAME: "\u0007\u200b" },
  });
  const blank = await controlOnly.session();
  assert.equal(
    (await testSignIn(controlOnly, blank, entraDraft())).kind,
    "success",
  );
  await controlOnly.service.saveSignIn(blank, entraDraft());
  await assert.rejects(
    controlOnly.service.completeSetup(blank, { requestId: "r1" }),
    /Name the organization/,
  );
  assert.equal(controlOnly.store.db.row.completed_at, null);
});

test("a Google test binds the verified account; finishing creates the identity engine's owner", async () => {
  const unverified = harness({ provider: fakeProvider("google") });
  unverified.provider.claims = { email_verified: false };
  const tried = await unverified.session();
  const failed = await testSignIn(unverified, tried, googleDraft());
  assert.equal(failed.kind, "failure");
  assert.match(failed.message, /verified email address/);
  assert.equal(unverified.store.db.row.tested_issuer, null);

  const h = harness({ provider: fakeProvider("google") });
  h.provider.claims = { name: "Ada Owner" };
  const session = await ready(h, googleDraft());
  const state = await h.service.state(session);
  assert.deepEqual(state.administrator, {
    provider: "better-auth",
    name: "Ada Owner",
    email: "owner@example.org",
  });
  validateManagedModel("SetupState", state);
  assert.equal(h.store.db.row.tested_tenant_id, null);
  assert.deepEqual(
    await h.service.completeSetup(session, { requestId: "r1" }),
    { restart: true },
  );
  const { at, ...owner } = h.store.db.googleOwner;
  assert.ok(at instanceof Date);
  assert.deepEqual(owner, {
    subject: "subject-1",
    name: "Ada Owner",
    email: "owner@example.org",
  });
  assert.equal(h.store.db.calls.length, 0);
  assert.equal(
    await h.service.completeSetup(session, { requestId: "r2" }),
    null,
  );
});

test("the finish route answers once, ends the setup session cookie, then 404 like any closed-setup route", async (t) => {
  const h = harness();
  const session = await ready(h, entraDraft());
  const { call } = await served(t, h);
  const cookie = { cookie: sessionCookie(session) };
  const extra = await call("/api/setup/complete", {
    method: "POST",
    headers: cookie,
    body: { email: "someone@example.org" },
  });
  assert.equal(extra.status, 422);
  assert.equal(h.store.db.row.completed_at, null);
  const done = await call("/api/setup/complete", {
    method: "POST",
    headers: cookie,
    body: {},
  });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.deepEqual(validateManagedModel("SetupCompleted", done.body), {
    restart: true,
  });
  assert.match(
    done.headers["set-cookie"][0],
    new RegExp(`^${SETUP_COOKIE}=;.*Max-Age=0`),
  );
  const again = await call("/api/setup/complete", {
    method: "POST",
    headers: cookie,
    body: {},
  });
  assert.equal(again.status, 404);
  assert.equal(
    (await call("/api/setup/state", { headers: cookie })).status,
    404,
  );
});

// DG-401, the email-and-password slice. Owner decision 2026-11-29 (DG-401
// log): sign-in with Google is optional once email and password is on.
// Owner decision 2026-12-01: under Atlas's own sign-in with email and
// password on, the setup session names the first administrator by email
// and password; Entra keeps the tested identity.
const PASSWORD = "correct horse battery staple";
const personalDraft = ({
  googleClientId = "",
  googleClientSecret = "",
  emailPassword = true,
} = {}) => ({
  provider: "better-auth",
  admission: "invitation",
  personal: { googleClientId, googleClientSecret, emailPassword },
});
/** The stored settings as the start reads them: secrets opened. */
const openedSettings = (db) =>
  new Map(
    [...db.settings].map(([key, { value, sealed }]) => [
      key,
      sealed ? "opened-secret" : value,
    ]),
  );
const refusedWith = (code, pattern) => (error) => {
  assert.ok(error instanceof SetupValidationError, String(error));
  assert.equal(error.code, code);
  assert.match(error.message, pattern);
  return true;
};

test("personal sign-in needs Google or email and password; Google alone half-set is refused and email and password needs no test", async () => {
  const h = harness({ provider: fakeProvider("google") });
  const session = await h.session();
  // Neither way to sign in: refused with its own code, nothing stored.
  await assert.rejects(
    h.service.saveSignIn(session, personalDraft({ emailPassword: false })),
    refusedWith(NO_SIGN_IN_METHOD, /at least one way to sign in/),
  );
  await assert.rejects(
    h.service.beginSignInTest(session, personalDraft({ emailPassword: false })),
    refusedWith(NO_SIGN_IN_METHOD, /at least one way to sign in/),
  );
  // One Google key on its own: refused, with or without email and password.
  for (const emailPassword of [true, false])
    await assert.rejects(
      h.service.saveSignIn(
        session,
        personalDraft({ googleClientSecret: GOOGLE_SECRET, emailPassword }),
      ),
      /needs a client ID with its secret/,
    );
  await assert.rejects(
    h.service.saveSignIn(
      session,
      personalDraft({ googleClientId: GOOGLE_CLIENT }),
    ),
    /Google client secret is required/,
  );
  assert.equal(h.store.db.settings.size, 0);
  // Email and password only: nothing to test, saved without a test.
  await assert.rejects(
    h.service.beginSignInTest(session, personalDraft()),
    /nothing to test/,
  );
  assert.equal(h.provider.requests.length, 0);
  const saved = await h.service.saveSignIn(session, personalDraft());
  assert.equal(saved.signIn.provider.value, "better-auth");
  assert.equal(saved.signIn.personal.emailPassword.value, true);
  // Blank Google keys write no environment key at start.
  const environment = environmentFromStored(openedSettings(h.store.db));
  assert.equal(environment.ATLAS_IDENTITY_PROVIDER, "better-auth");
  for (const key of [
    "ATLAS_AUTH_GOOGLE_CLIENT_ID",
    "ATLAS_AUTH_GOOGLE_CLIENT_SECRET",
  ])
    assert.equal(Object.hasOwn(environment, key), false, key);
});

test("Google turned off after a Google setup: its stored secret stays but is not applied", async () => {
  const h = harness({ provider: fakeProvider("google") });
  const session = await ready(h, googleDraft());
  assert.equal(h.store.db.settings.get("google.client-secret").sealed, true);
  await h.service.saveSignIn(session, personalDraft());
  // The runtime may not delete a setting: the secret is still stored, the
  // client ID is blank, and neither becomes an environment key.
  assert.ok(h.store.db.settings.has("google.client-secret"));
  assert.equal(h.store.db.settings.get("google.client-id").value, "");
  const environment = environmentFromStored(openedSettings(h.store.db));
  assert.equal(environment.ATLAS_IDENTITY_PROVIDER, "better-auth");
  assert.equal(
    Object.hasOwn(environment, "ATLAS_AUTH_GOOGLE_CLIENT_SECRET"),
    false,
  );
  assert.equal(
    Object.hasOwn(environment, "ATLAS_AUTH_GOOGLE_CLIENT_ID"),
    false,
  );
});

test("a Google secret fixed by the environment without a client ID is refused, naming its key", async () => {
  const h = harness({
    provider: fakeProvider("google"),
    secrets: { ATLAS_AUTH_GOOGLE_CLIENT_SECRET: GOOGLE_SECRET },
  });
  const session = await h.session();
  await assert.rejects(
    h.service.saveSignIn(session, personalDraft()),
    /ATLAS_AUTH_GOOGLE_CLIENT_SECRET is set without one/,
  );
});

test("with email and password on, finishing names the first administrator by email and password, in one transaction", async () => {
  const hashed = [];
  const h = harness({
    provider: fakeProvider("google"),
    hashPassword: async (password) => {
      hashed.push(password);
      return "engine-hash";
    },
  });
  const session = await h.session();
  await h.service.saveOrganization(session, organization);
  await h.service.saveSignIn(session, personalDraft());
  // Nobody tested and nobody named: the finish asks for the administrator.
  await assert.rejects(
    h.service.completeSetup(session, { requestId: "r0" }),
    refusedWith(ADMINISTRATOR_REQUIRED, /email address and a password/),
  );
  // Refusals of the typed administrator repeat none of its values.
  for (const [administrator, pattern] of [
    [{ email: "ada@example.org", password: "short" }, /12 to 128 characters/],
    [{ email: "not an address", password: PASSWORD }, /email address/],
    [
      { email: "ada@example.org", password: PASSWORD, role: "x" },
      /no field "role"/,
    ],
    [
      { email: "ada@example.org", password: PASSWORD, name: "a\u0007b" },
      /character Atlas cannot show/,
    ],
    [
      { email: "ada@example.org", password: PASSWORD, name: "x".repeat(121) },
      /at most 120 characters/,
    ],
  ])
    await assert.rejects(
      h.service.completeSetup(session, { requestId: "r1", administrator }),
      (error) => {
        assert.ok(error instanceof SetupValidationError);
        assert.match(error.message, pattern);
        assert.ok(!error.message.includes(administrator.password));
        return true;
      },
    );
  assert.equal(hashed.length, 0);
  // A failed owner write leaves setup open and the session usable.
  h.store.db.failOwner = true;
  await assert.rejects(
    h.service.completeSetup(session, {
      requestId: "r2",
      administrator: { email: " Ada@Example.org ", password: PASSWORD },
    }),
    /owner write failed/,
  );
  assert.equal(h.store.db.row.completed_at, null);
  assert.equal(h.store.db.owner, false);
  assert.ok(h.store.db.row.session_hash);
  h.store.db.failOwner = false;
  assert.deepEqual(
    await h.service.completeSetup(session, {
      requestId: "r3",
      administrator: {
        email: " Ada@Example.org ",
        password: PASSWORD,
        name: "  Ada Owner ",
      },
    }),
    { restart: true },
  );
  const { at, ...owner } = h.store.db.passwordOwner;
  assert.ok(at instanceof Date);
  assert.deepEqual(owner, {
    name: "Ada Owner",
    email: "ada@example.org",
    passwordHash: "engine-hash",
  });
  assert.deepEqual(hashed, [PASSWORD, PASSWORD]);
  assert.ok(h.store.db.row.completed_at instanceof Date);
  // The password reaches the hasher only: not the setup row, the logs or
  // any audit call.
  assert.ok(!JSON.stringify(h.logs).includes(PASSWORD));
  assert.ok(!JSON.stringify(h.store.db.row).includes(PASSWORD));
  assert.equal(h.store.db.calls.length, 0);
  assert.equal(
    await h.service.completeSetup(session, {
      requestId: "r4",
      administrator: { email: "eve@example.org", password: PASSWORD },
    }),
    null,
  );
});

test("a blank administrator name becomes the email address", async () => {
  const h = harness({ provider: fakeProvider("google") });
  const session = await h.session();
  await h.service.saveOrganization(session, organization);
  await h.service.saveSignIn(session, personalDraft());
  await h.service.completeSetup(session, {
    requestId: "r1",
    administrator: { email: "ada@example.org", password: PASSWORD, name: " " },
  });
  assert.equal(h.store.db.passwordOwner.name, "ada@example.org");
});

test("a typed administrator under Entra, or with email and password off, is refused 409 and changes nothing", async () => {
  for (const [kind, draft] of [
    ["entra", entraDraft()],
    ["google", googleDraft()],
  ]) {
    const h = harness({ provider: fakeProvider(kind) });
    const session = await ready(h, draft);
    await assert.rejects(
      h.service.completeSetup(session, {
        requestId: "r1",
        administrator: { email: "ada@example.org", password: PASSWORD },
      }),
      (error) => {
        assert.ok(error instanceof SetupConflictError, String(error));
        assert.equal(error.code, ADMINISTRATOR_NOT_OFFERED);
        return true;
      },
    );
    assert.equal(h.store.db.row.completed_at, null, kind);
    assert.equal(h.store.db.owner, false, kind);
    assert.equal(h.store.db.people, 0, kind);
    // The tested identity still finishes setup.
    assert.deepEqual(
      await h.service.completeSetup(session, { requestId: "r2" }),
      { restart: true },
    );
  }
});

test("with Google and email and password on, either the tested Google account or a typed administrator finishes", async () => {
  const both = personalDraft({
    googleClientId: GOOGLE_CLIENT,
    googleClientSecret: GOOGLE_SECRET,
  });
  const typed = harness({ provider: fakeProvider("google") });
  const session = await ready(typed, both);
  await typed.service.completeSetup(session, {
    requestId: "r1",
    administrator: { email: "ada@example.org", password: PASSWORD },
  });
  assert.equal(typed.store.db.passwordOwner.email, "ada@example.org");
  assert.equal(typed.store.db.googleOwner, null);

  const tested = harness({ provider: fakeProvider("google") });
  const other = await ready(tested, both);
  await tested.service.completeSetup(other, { requestId: "r1" });
  assert.equal(tested.store.db.googleOwner.email, "owner@example.org");
  assert.equal(tested.store.db.passwordOwner, undefined);
});

test("the finish route passes the typed administrator and answers its refusals with their codes", async (t) => {
  const h = harness({ provider: fakeProvider("google") });
  const session = await h.session();
  await h.service.saveOrganization(session, organization);
  await h.service.saveSignIn(session, personalDraft());
  const { call } = await served(t, h);
  const cookie = { cookie: sessionCookie(session) };
  const finish = (body) =>
    call("/api/setup/complete", { method: "POST", headers: cookie, body });
  const required = await finish({});
  assert.equal(required.status, 422);
  assert.equal(required.body.code, ADMINISTRATOR_REQUIRED);
  const short = await finish({
    administrator: { email: "ada@example.org", password: "too-short" },
  });
  assert.equal(short.status, 422);
  assert.ok(!JSON.stringify(short.body).includes("too-short"));
  const done = await finish({
    administrator: { email: "ada@example.org", password: PASSWORD },
  });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.deepEqual(validateManagedModel("SetupCompleted", done.body), {
    restart: true,
  });
  assert.equal(h.store.db.passwordOwner.email, "ada@example.org");

  const entra = harness();
  const entraSession = await ready(entra, entraDraft());
  const served2 = await served(t, entra);
  const conflict = await served2.call("/api/setup/complete", {
    method: "POST",
    headers: { cookie: sessionCookie(entraSession) },
    body: { administrator: { email: "ada@example.org", password: PASSWORD } },
  });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.code, ADMINISTRATOR_NOT_OFFERED);
  assert.ok(!JSON.stringify(conflict.body).includes(PASSWORD));
  assert.equal(entra.store.db.row.completed_at, null);
});
