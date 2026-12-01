import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import {
  createHash,
  createSign,
  generateKeyPairSync,
  randomBytes,
} from "node:crypto";
import {
  mkdtemp,
  mkdir,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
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
  ConnectionError,
  connectionState,
  environmentFromStored,
  NO_SIGN_IN_METHOD,
  signInFrom,
} from "../../server/managed/setup-connections.mjs";
import { composeFromConfig } from "../../server/managed/start.mjs";
import { createSetupTestDigest } from "../../server/managed/token-seal.mjs";
import { keyWithCertificate } from "../saml-certificate.mjs";
import {
  SAML_ACS_PATH,
  samlEntityId,
  SSO_CALLBACK_PATH,
} from "../../server/managed/identity-port/better-auth.mjs";
import { startOidcProvider } from "./helpers/oidc-provider.mjs";
import { blockOutboundNetwork } from "./helpers/no-outbound-network.mjs";
import { responseXml, signAssertion, startIdp } from "./helpers/saml-idp.mjs";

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
  // DG-64 S3a: the email test resolves its host itself; never real DNS.
  resolve = async () => [{ address: "93.184.215.14", family: 4 }],
  probes = createSetupProbes({ fetch: provider.fetch, smtpTransport, resolve }),
  // DG-64 S3a: the service's own connection tests (no probes seam), and
  // the start's private-network policy (config.mjs services.setup).
  defaultProbes = false,
  probePrivateNetworks,
  allowLoopbackIssuer,
  applyOrganization,
} = {}) {
  let now = Date.now();
  const logs = [];
  const store = fakeStore();
  const service = createSetupService({
    store,
    setup: {
      publicOrigin: ORIGIN,
      environment,
      secrets,
      ...(probePrivateNetworks ? { probePrivateNetworks } : {}),
    },
    keys,
    clock: () => now,
    logger: (entry) => logs.push(entry),
    ...(defaultProbes ? {} : { probes }),
    hashPassword,
    ...(applyOrganization ? { applyOrganization } : {}),
    ...(allowLoopbackIssuer ? { allowLoopbackIssuer } : {}),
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
  return (path, { method = "GET", headers = {}, body, raw } = {}) =>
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
      req.end(raw ?? (body === undefined ? undefined : JSON.stringify(body)));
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
  // Only a single sign-on pass says what groups decide.
  assert.equal("groups" in state.signInTest, false);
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
  const failed = (await h.service.state(session)).signInTest;
  assert.equal(failed.kind, "failure");
  assert.equal("groups" in failed, false);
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
    [
      entraDraft({ provider: "enterprise-sso" }),
      /single sign-on issuer is an https address/,
    ],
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
  // DG-64 S3a: the transport connects to the checked address only.
  assert.equal(sent[0].config.address, "93.184.215.14");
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

// DG-399 D1: the setup wizard stores enterprise single sign-on (OpenID
// Connect or SAML); an environment key wins key by key. Owner decisions
// 2026-12-01: Google stays optional beside it (Q5), and the first
// administrator keeps email and password as a separate break-glass account
// (Q1), so email and password is no choice under single sign-on.
const SSO_ISSUER = "https://login.example.org";
const SSO_CLIENT_SECRET = "sso~client.secret";
const ssoDraft = (sso = {}, extra = {}) => ({
  provider: "enterprise-sso",
  admission: "directory-groups",
  sso: {
    protocol: "oidc",
    issuer: SSO_ISSUER,
    clientId: "atlas-client",
    clientSecret: SSO_CLIENT_SECRET,
    admissionGroups: "atlas-users, atlas-admins",
    administratorGroups: "atlas-admins",
    groupsClaim: "groups",
    ...sso,
  },
  ...extra,
});
const samlDraft = (pem) => {
  const draft = ssoDraft({
    protocol: "saml",
    samlEntryPoint: "https://login.example.org/saml/sso",
    samlIdpCert: pem,
    samlIdpEntityId: "https://login.example.org/saml",
  });
  for (const key of ["issuer", "clientId", "clientSecret"])
    delete draft.sso[key];
  return draft;
};
const ssoSources = ({ environment = {}, secrets = {}, stored = [] } = {}) => ({
  environment,
  secrets,
  stored: new Map(stored),
});
const connectionRefused = (pattern) => (error) => {
  assert.ok(error instanceof ConnectionError, String(error));
  assert.match(error.message, pattern);
  return true;
};
const entryMap = (entries) =>
  new Map(entries.map(({ key, value, secret }) => [key, { value, secret }]));

test("enterprise single sign-on saves once tested: the client secret is sealed and never shown, directory groups admit, and the start reads it as better-auth", async () => {
  const keys = keyring();
  const h = harness({ keys });
  const session = await h.session();
  const draft = ssoDraft({}, { admission: "" });
  assert.doesNotThrow(() => validateManagedModel("SetupSignInDraft", draft));
  // Without a passed test of exactly these values nothing is saved.
  await assert.rejects(
    h.service.saveSignIn(session, draft),
    /Test sign-in with these settings before saving them/,
  );
  assert.equal(h.store.db.settings.size, 0);
  // The test sign-in for single sign-on is not built in D1: record a pass
  // of these values as the service would.
  const { digest } = signInFrom(draft, ssoSources(), { full: true });
  h.store.db.row.sign_in_tested = createSetupTestDigest(keys)(digest);
  const state = await h.service.saveSignIn(session, draft);

  const settings = h.store.db.settings;
  assert.equal(settings.get("sign-in.provider").value, "enterprise-sso");
  assert.equal(settings.get("sign-in.admission").value, "directory-groups");
  assert.equal(settings.get("sso.issuer").value, SSO_ISSUER);
  assert.equal(settings.get("sso.issuer").sealed, false);
  const secret = settings.get("sso.client-secret");
  assert.equal(secret.sealed, true);
  assert.ok(!String(secret.value).includes(SSO_CLIENT_SECRET));
  assert.equal(
    settings.get("sso.admission-groups").value,
    "atlas-users, atlas-admins",
  );
  // Email and password is no choice here: nothing personal is stored.
  for (const key of settings.keys())
    assert.ok(!key.startsWith("personal."), key);

  assert.doesNotThrow(() => validateManagedModel("SetupState", state));
  assert.equal(state.signIn.provider.value, "enterprise-sso");
  assert.deepEqual(state.signIn.sso.clientSecret, {
    value: "",
    source: { kind: "stored" },
    secret: true,
    secretSet: true,
  });
  assert.equal(state.signIn.sso.issuer.value, SSO_ISSUER);
  assert.ok(!JSON.stringify(state).includes(SSO_CLIENT_SECRET));

  assert.deepEqual(environmentFromStored(openedSettings(h.store.db)), {
    ATLAS_IDENTITY_PROVIDER: "better-auth",
    ATLAS_AUTH_SSO_PROTOCOL: "oidc",
    ATLAS_AUTH_SSO_ISSUER: SSO_ISSUER,
    ATLAS_AUTH_SSO_CLIENT_ID: "atlas-client",
    ATLAS_AUTH_SSO_CLIENT_SECRET: "opened-secret",
    ATLAS_AUTH_SSO_ADMISSION_GROUPS: "atlas-users, atlas-admins",
    ATLAS_AUTH_SSO_ADMIN_GROUPS: "atlas-admins",
    ATLAS_AUTH_SSO_GROUPS_CLAIM: "groups",
  });
});

test("enterprise single sign-on: a field the environment sets is fixed in the state and refused when changed, naming its key", () => {
  const sources = ssoSources({
    environment: {
      ATLAS_AUTH_SSO_ISSUER: SSO_ISSUER,
      ATLAS_AUTH_SSO_ADMISSION_GROUPS: "atlas-users",
    },
    secrets: { ATLAS_AUTH_SSO_CLIENT_SECRET: SSO_CLIENT_SECRET },
  });
  const state = connectionState(sources);
  assert.deepEqual(state.signIn.sso.issuer, {
    value: SSO_ISSUER,
    source: { kind: "environment", key: "ATLAS_AUTH_SSO_ISSUER" },
  });
  assert.deepEqual(state.signIn.sso.clientSecret, {
    value: "",
    source: { kind: "environment", key: "ATLAS_AUTH_SSO_CLIENT_SECRET" },
    secret: true,
    secretSet: true,
  });
  assert.ok(!JSON.stringify(state).includes(SSO_CLIENT_SECRET));

  assert.throws(
    () =>
      signInFrom(ssoDraft({ issuer: "https://other.example.org" }), sources),
    connectionRefused(
      /The single sign-on issuer is set by ATLAS_AUTH_SSO_ISSUER; change it there/,
    ),
  );
  assert.throws(
    () =>
      signInFrom(
        ssoDraft({ clientSecret: "", admissionGroups: "everyone" }),
        sources,
      ),
    connectionRefused(/set by ATLAS_AUTH_SSO_ADMISSION_GROUPS/),
  );
  assert.throws(
    () => signInFrom(ssoDraft({ clientSecret: "another~secret" }), sources),
    connectionRefused(/set by ATLAS_AUTH_SSO_CLIENT_SECRET/),
  );
  // Omitted or unchanged, the environment's values are used and not stored.
  const { connection, entries } = signInFrom(
    ssoDraft({ clientSecret: "", admissionGroups: "atlas-users" }),
    sources,
    { full: true },
  );
  assert.equal(connection.sso.clientSecret, SSO_CLIENT_SECRET);
  assert.deepEqual(connection.sso.admissionGroups, ["atlas-users"]);
  const written = entryMap(entries);
  assert.ok(!written.has("sso.issuer"));
  assert.ok(!written.has("sso.client-secret"));
  assert.ok(!written.has("sso.admission-groups"));
  assert.equal(written.get("sso.client-id").value, "atlas-client");
});

test("enterprise single sign-on: with better-auth and a single sign-on key in the environment the provider shows enterprise-sso and personal sign-in is refused, naming the key", () => {
  const sources = ssoSources({
    environment: {
      ATLAS_IDENTITY_PROVIDER: "better-auth",
      ATLAS_AUTH_SSO_ISSUER: SSO_ISSUER,
    },
  });
  assert.deepEqual(connectionState(sources).signIn.provider, {
    value: "enterprise-sso",
    source: { kind: "environment", key: "ATLAS_IDENTITY_PROVIDER" },
  });
  assert.throws(
    () => signInFrom(personalDraft(), sources),
    connectionRefused(
      /Personal sign-in is not available: ATLAS_AUTH_SSO_ISSUER is set/,
    ),
  );
  const { connection, entries } = signInFrom(ssoDraft(), sources, {
    full: true,
  });
  assert.equal(connection.provider, "enterprise-sso");
  assert.equal(
    entryMap(entries).get("sign-in.provider").value,
    "enterprise-sso",
  );

  // better-auth fixed without a single sign-on key: stored enterprise-sso
  // shows as such; personal sign-in stays shown as better-auth.
  const fixed = { ATLAS_IDENTITY_PROVIDER: "better-auth" };
  assert.equal(
    connectionState(
      ssoSources({
        environment: fixed,
        stored: [["sign-in.provider", "enterprise-sso"]],
      }),
    ).signIn.provider.value,
    "enterprise-sso",
  );
  assert.equal(
    connectionState(ssoSources({ environment: fixed })).signIn.provider.value,
    "better-auth",
  );
  // Microsoft Entra in the environment: single sign-on is refused.
  assert.throws(
    () =>
      signInFrom(
        ssoDraft(),
        ssoSources({ environment: { ATLAS_IDENTITY_PROVIDER: "entra" } }),
      ),
    connectionRefused(/set by ATLAS_IDENTITY_PROVIDER; change it there/),
  );
});

test("enterprise single sign-on set only by its environment keys: the wizard opens on it, and an explicit sign-in kind still wins", () => {
  const issuer = { ATLAS_AUTH_SSO_ISSUER: SSO_ISSUER };
  // No sign-in kind in the environment or the store: the key shows single sign-on.
  const keysOnly = ssoSources({ environment: issuer });
  const shown = connectionState(keysOnly).signIn.provider;
  assert.equal(shown.value, "enterprise-sso");
  assert.deepEqual(
    shown.source,
    { kind: "stored" },
    "not fixed: still a choice",
  );
  // Only the wizard's view (review D4 round 1): a draft that leaves the kind
  // out is refused, so the kind is always stored with the settings.
  const { provider: _provider, ...withoutKind } = ssoDraft();
  assert.throws(
    () => signInFrom(withoutKind, keysOnly, { full: true }),
    connectionRefused(
      /^Choose Microsoft Entra, personal sign-in or enterprise single sign-on\.$/,
    ),
  );
  // Sent as the wizard sends it, the kind is stored.
  assert.equal(
    entryMap(signInFrom(ssoDraft(), keysOnly, { full: true }).entries).get(
      "sign-in.provider",
    ).value,
    "enterprise-sso",
  );
  // A secret key counts as well.
  assert.equal(
    connectionState(
      ssoSources({
        secrets: { ATLAS_AUTH_SSO_CLIENT_SECRET: "from-the-environment" },
      }),
    ).signIn.provider.value,
    "enterprise-sso",
  );
  // An explicit kind wins: Microsoft Entra in the environment stays Microsoft Entra.
  assert.equal(
    connectionState(
      ssoSources({
        environment: { ...issuer, ATLAS_IDENTITY_PROVIDER: "entra" },
      }),
    ).signIn.provider.value,
    "entra",
  );
  // A stored kind wins too.
  assert.equal(
    connectionState(
      ssoSources({
        environment: issuer,
        stored: [["sign-in.provider", "entra"]],
      }),
    ).signIn.provider.value,
    "entra",
  );
  // Without a single sign-on key nothing changes: no kind is shown.
  assert.equal(connectionState(ssoSources()).signIn.provider.value, "");
});

test("enterprise single sign-on keys alone, nothing saved: setup does not finish (review D4 round 1)", async () => {
  const h = harness({
    environment: {
      ATLAS_AUTH_SSO_ISSUER: SSO_ISSUER,
      ATLAS_AUTH_SSO_CLIENT_ID: "atlas-client",
      ATLAS_AUTH_SSO_ADMISSION_GROUPS: "atlas-users",
    },
    secrets: { ATLAS_AUTH_SSO_CLIENT_SECRET: SSO_CLIENT_SECRET },
  });
  const session = await h.session();
  await h.service.saveOrganization(session, organization);
  // The wizard opens on single sign-on, yet nothing is stored.
  const state = await h.service.state(session);
  assert.equal(state.signIn.provider.value, "enterprise-sso");
  for (const administrator of [
    undefined,
    { email: "ada@example.org", password: "x".repeat(12) },
  ])
    await assert.rejects(
      h.service.completeSetup(session, {
        requestId: `r-${administrator ? "typed" : "none"}`,
        ...(administrator ? { administrator } : {}),
      }),
      (error) =>
        error instanceof SetupValidationError &&
        error.message === "Save the sign-in settings before finishing setup.",
    );
  assert.equal(h.store.db.row.completed_at ?? null, null);
});

test("enterprise single sign-on: a key of the other protocol in the environment is refused, naming the key", () => {
  assert.throws(
    () =>
      signInFrom(
        ssoDraft(),
        ssoSources({
          environment: {
            ATLAS_AUTH_SSO_SAML_ENTRY_POINT: "https://login.example.org/saml",
          },
        }),
      ),
    connectionRefused(
      /ATLAS_AUTH_SSO_SAML_ENTRY_POINT is a SAML key and the single sign-on protocol is OpenID Connect/,
    ),
  );
  assert.throws(
    () =>
      signInFrom(
        samlDraft(keyWithCertificate("idp.test").pem),
        ssoSources({ environment: { ATLAS_AUTH_SSO_ISSUER: SSO_ISSUER } }),
      ),
    connectionRefused(
      /ATLAS_AUTH_SSO_ISSUER is an? OpenID Connect key and the single sign-on protocol is SAML/,
    ),
  );
  assert.throws(
    () =>
      signInFrom(
        ssoDraft(),
        ssoSources({ environment: { ATLAS_AUTH_SSO_PROTOCOL: "saml" } }),
      ),
    connectionRefused(/set by ATLAS_AUTH_SSO_PROTOCOL/),
  );
  assert.throws(
    () => signInFrom(ssoDraft({ protocol: "ldap" }), ssoSources()),
    connectionRefused(/OpenID Connect \(oidc\) or SAML \(saml\)/),
  );
  assert.throws(
    () =>
      signInFrom(
        ssoDraft({ issuer: "http://login.example.org" }),
        ssoSources(),
      ),
    connectionRefused(/issuer is an https address/),
  );
  assert.throws(
    () => signInFrom(ssoDraft({ admissionGroups: "" }), ssoSources()),
    connectionRefused(/admission groups are 1 to 100 group names/),
  );
});

test("enterprise single sign-on with SAML stores the public signing certificate in plain text and sends no client secret", () => {
  const { pem } = keyWithCertificate("idp.test");
  const draft = samlDraft(pem);
  assert.doesNotThrow(() => validateManagedModel("SetupSignInDraft", draft));
  const { connection, entries } = signInFrom(draft, ssoSources(), {
    full: true,
  });
  assert.deepEqual(Object.keys(connection), ["provider", "sso"]);
  assert.equal(connection.sso.protocol, "saml");
  assert.equal(connection.sso.entryPoint, "https://login.example.org/saml/sso");
  assert.equal(connection.sso.idpEntityId, "https://login.example.org/saml");
  assert.ok(!Object.hasOwn(connection.sso, "clientSecret"));
  const written = entryMap(entries);
  assert.deepEqual(written.get("sso.saml-idp-cert"), {
    value: pem.trim(),
    secret: undefined,
  });
  assert.equal(written.get("sso.protocol").value, "saml");
  for (const key of ["sso.issuer", "sso.client-id", "sso.client-secret"])
    assert.ok(!written.has(key), key);
  assert.throws(
    () =>
      signInFrom(
        { ...draft, sso: { ...draft.sso, samlIdpCert: "not a certificate" } },
        ssoSources(),
      ),
    connectionRefused(/one X.509 certificate in PEM form/),
  );
});

test("enterprise single sign-on keeps Google optional beside it and takes no email-and-password choice (the break-glass administrator keeps it)", () => {
  // Google beside single sign-on (owner Q5).
  const withGoogle = signInFrom(
    ssoDraft(
      {},
      {
        personal: {
          googleClientId: GOOGLE_CLIENT,
          googleClientSecret: GOOGLE_SECRET,
        },
      },
    ),
    ssoSources(),
    { full: true },
  );
  // Google is stored, never part of the connection a test signs in with.
  const plain = signInFrom(ssoDraft(), ssoSources(), { full: true });
  assert.deepEqual(withGoogle.connection, plain.connection);
  assert.deepEqual(withGoogle.digest, plain.digest);
  const written = entryMap(withGoogle.entries);
  assert.equal(written.get("google.client-id").value, GOOGLE_CLIENT);
  assert.deepEqual(written.get("google.client-secret"), {
    value: GOOGLE_SECRET,
    secret: true,
  });
  assert.ok(!entryMap(plain.entries).has("google.client-id"));
  assert.throws(
    () =>
      signInFrom(
        ssoDraft({}, { personal: { googleClientSecret: GOOGLE_SECRET } }),
        ssoSources(),
      ),
    connectionRefused(/clear the secret for single sign-on only/),
  );
  assert.throws(
    () =>
      signInFrom(
        ssoDraft({}, { personal: { googleClientId: GOOGLE_CLIENT } }),
        ssoSources(),
      ),
    connectionRefused(/Google client secret is required/),
  );
  assert.throws(
    () =>
      signInFrom(
        ssoDraft(),
        ssoSources({
          secrets: { ATLAS_AUTH_GOOGLE_CLIENT_SECRET: GOOGLE_SECRET },
        }),
      ),
    connectionRefused(/ATLAS_AUTH_GOOGLE_CLIENT_SECRET is set without one/),
  );

  // Email and password (owner Q1): the break-glass first administrator
  // keeps it beside single sign-on, so the draft's personal choice is
  // neither taken nor stored, and changes neither connection nor digest.
  const off = signInFrom(
    ssoDraft(
      {},
      { personal: { emailPassword: false, requireVerifiedEmail: false } },
    ),
    ssoSources(),
    { full: true },
  );
  assert.deepEqual(off.connection, plain.connection);
  assert.deepEqual(off.digest, plain.digest);
  for (const { key } of off.entries)
    assert.ok(
      key !== "personal.email-password" &&
        key !== "personal.require-verified-email",
      key,
    );
  // The admission is directory groups only.
  assert.throws(
    () =>
      signInFrom(ssoDraft({}, { admission: "invitation" }), ssoSources(), {
        full: true,
      }),
    connectionRefused(/directory groups decide who may sign in/),
  );
});

test("environmentFromStored applies stored single sign-on only for a stored enterprise-sso, and only the stored protocol's keys", () => {
  const rows = [
    ["sso.protocol", "saml"],
    ["sso.issuer", SSO_ISSUER],
    ["sso.client-id", "left-over"],
    ["sso.client-secret", "opened-secret"],
    ["sso.saml-entry-point", "https://login.example.org/saml/sso"],
    ["sso.saml-idp-cert", "PEM"],
    ["sso.saml-idp-entity-id", "https://login.example.org/saml"],
    ["sso.admission-groups", "atlas-users"],
    ["sso.admin-groups", ""],
  ];
  assert.deepEqual(
    environmentFromStored(
      new Map([["sign-in.provider", "enterprise-sso"], ...rows]),
    ),
    {
      ATLAS_IDENTITY_PROVIDER: "better-auth",
      ATLAS_AUTH_SSO_PROTOCOL: "saml",
      ATLAS_AUTH_SSO_SAML_ENTRY_POINT: "https://login.example.org/saml/sso",
      ATLAS_AUTH_SSO_SAML_IDP_CERT: "PEM",
      ATLAS_AUTH_SSO_SAML_IDP_ENTITY_ID: "https://login.example.org/saml",
      ATLAS_AUTH_SSO_ADMISSION_GROUPS: "atlas-users",
    },
  );
  // Personal sign-in or Entra stored later: left-over single sign-on rows
  // set no key.
  for (const provider of ["better-auth", "entra"]) {
    const environment = environmentFromStored(
      new Map([["sign-in.provider", provider], ...rows]),
    );
    assert.equal(environment.ATLAS_IDENTITY_PROVIDER, provider);
    assert.deepEqual(
      Object.keys(environment).filter((key) =>
        key.startsWith("ATLAS_AUTH_SSO_"),
      ),
      [],
    );
  }
});

test("enterprise single sign-on: the connection a test signs in with is exactly { provider, sso }, and its digest leaves the group mapping out", () => {
  const { connection, digest, entries } = signInFrom(ssoDraft(), ssoSources(), {
    full: true,
  });
  assert.deepEqual(connection, {
    provider: "enterprise-sso",
    sso: {
      protocol: "oidc",
      issuer: SSO_ISSUER,
      clientId: "atlas-client",
      clientSecret: SSO_CLIENT_SECRET,
      admissionGroups: ["atlas-users", "atlas-admins"],
      administratorGroups: ["atlas-admins"],
      groupsClaim: "groups",
    },
  });
  const digestOf = (sso) => signInFrom(ssoDraft(sso), ssoSources()).digest;
  // Editing the group mapping keeps a passed test.
  for (const sso of [
    { admissionGroups: "staff" },
    { administratorGroups: "" },
    { groupsClaim: "roles" },
  ])
    assert.deepEqual(digestOf(sso), digest, JSON.stringify(sso));
  // Every value the test proves asks for a new test.
  for (const sso of [
    { issuer: "https://idp.example.org" },
    { clientId: "other-client" },
    { clientSecret: "other~secret" },
  ])
    assert.notDeepEqual(digestOf(sso), digest, JSON.stringify(sso));
  const pem = keyWithCertificate("idp.test").pem;
  const saml = signInFrom(samlDraft(pem), ssoSources()).digest;
  assert.notDeepEqual(saml, digest);
  assert.deepEqual(
    signInFrom(
      {
        ...samlDraft(pem),
        sso: { ...samlDraft(pem).sso, admissionGroups: "x" },
      },
      ssoSources(),
    ).digest,
    saml,
  );
  assert.notDeepEqual(
    signInFrom(
      {
        ...samlDraft(pem),
        sso: { ...samlDraft(pem).sso, samlIdpEntityId: "https://other" },
      },
      ssoSources(),
    ).digest,
    saml,
  );
  // setup.mjs re-reads the stored settings with an empty draft
  // (signInFrom({}, sources, { full: true })): the same connection and
  // digest, nothing written.
  const stored = ssoSources({
    stored: entries.map(({ key, value }) => [key, value]),
  });
  const again = signInFrom({}, stored, { full: true });
  assert.deepEqual(again.connection, connection);
  assert.deepEqual(again.digest, digest);
  assert.deepEqual(again.entries, []);
});

test("environmentFromStored: a stored enterprise-sso always stands for its protocol key, so missing rows stop the start", () => {
  assert.deepEqual(
    environmentFromStored(new Map([["sign-in.provider", "enterprise-sso"]])),
    {
      ATLAS_IDENTITY_PROVIDER: "better-auth",
      ATLAS_AUTH_SSO_PROTOCOL: "oidc",
    },
  );
  assert.deepEqual(
    environmentFromStored(
      new Map([
        ["sign-in.provider", "enterprise-sso"],
        ["sso.protocol", "saml"],
      ]),
    ),
    {
      ATLAS_IDENTITY_PROVIDER: "better-auth",
      ATLAS_AUTH_SSO_PROTOCOL: "saml",
    },
  );
  // Another stored kind: no single sign-on key at all.
  assert.deepEqual(
    environmentFromStored(new Map([["sign-in.provider", "better-auth"]])),
    { ATLAS_IDENTITY_PROVIDER: "better-auth" },
  );
});

test("enterprise single sign-on: a plain-http loopback issuer is refused unless the caller passes allowLoopbackIssuer", () => {
  const loopback = ssoDraft({ issuer: "http://127.0.0.1:9400" });
  assert.throws(
    () => signInFrom(loopback, ssoSources()),
    connectionRefused(/issuer is an https address/),
  );
  // Only the literal option turns it on; the environment never does.
  for (const allowLoopbackIssuer of ["true", 1])
    assert.throws(
      () => signInFrom(loopback, ssoSources(), { allowLoopbackIssuer }),
      connectionRefused(/issuer is an https address/),
    );
  assert.throws(
    () =>
      signInFrom(
        loopback,
        ssoSources({ environment: { NODE_ENV: "development" } }),
      ),
    connectionRefused(/issuer is an https address/),
  );
  const on = signInFrom(loopback, ssoSources(), { allowLoopbackIssuer: true });
  assert.equal(on.connection.sso.issuer, "http://127.0.0.1:9400");
  // A non-loopback plain-http issuer stays refused.
  assert.throws(
    () =>
      signInFrom(
        ssoDraft({ issuer: "http://login.example.org" }),
        ssoSources(),
        {
          allowLoopbackIssuer: true,
        },
      ),
    connectionRefused(/issuer is an https address/),
  );
  // SAML's sign-on address follows the same option.
  const draft = samlDraft(keyWithCertificate("idp.test").pem);
  draft.sso.samlEntryPoint = "http://localhost:9401/saml/sso";
  assert.throws(
    () => signInFrom(draft, ssoSources()),
    connectionRefused(/SAML sign-on address is an https address/),
  );
  assert.equal(
    signInFrom(draft, ssoSources(), { allowLoopbackIssuer: true }).connection
      .sso.entryPoint,
    "http://localhost:9401/saml/sso",
  );
});

// DG-399 D2 and D3 (owner decisions 2026-12-01): a test sign-in against the
// organization's own identity provider, over OIDC and over SAML. Drafts take
// D1's shape and reach the test through the real signInFrom; the test
// providers listen on plain-http loopback, so the service and the probes
// both take the loopback option, which production never passes.
const SSO_CLIENT = { clientId: "atlas-sso-client", clientSecret: "sso-secret" };
const SSO_GROUPS = {
  admissionGroups: "atlas-users",
  administratorGroups: "atlas-admins",
  groupsClaim: "groups",
};
const oidcSso = (issuer, overrides = {}) =>
  ssoDraft({ issuer, ...SSO_CLIENT, ...SSO_GROUPS, ...overrides });
const samlSso = (idp, overrides = {}) => {
  const draft = samlDraft(idp.signing.pem);
  Object.assign(draft.sso, {
    samlEntryPoint: idp.entryPoint,
    samlIdpEntityId: "https://idp.test/saml/entity",
    ...SSO_GROUPS,
    ...overrides,
  });
  return draft;
};
const ssoHarness = ({ fetch = globalThis.fetch } = {}) =>
  harness({
    probes: createSetupProbes({ fetch, allowLoopbackIssuer: true }),
    allowLoopbackIssuer: true,
  });

/** An OIDC single sign-on test at the service for a person with `claims`. */
async function ssoTest(h, session, draft, provider, claims) {
  const begun = await h.service.beginSignInTest(session, draft);
  if (begun.result) return begun.result;
  assert.equal(begun.saml, false);
  const url = new URL(begun.authorizationUrl);
  assert.equal(
    url.searchParams.get("redirect_uri"),
    `${ORIGIN}${SSO_CALLBACK_PATH}`,
  );
  const { code, state } = provider.authorize(begun.authorizationUrl, claims);
  const done = await h.service.completeSignInTest({
    path: SSO_CALLBACK_PATH,
    search: `?code=${code}&state=${state}`,
    binding: begun.binding,
  });
  return done.result;
}

const person = (sub, groups) => ({
  sub,
  email: `${sub}@corp.example`,
  name: `Person ${sub}`,
  ...(groups ? { groups } : {}),
});

test("an OIDC single sign-on test passes and says in plain words what the tester's groups decide, a tester in no group included", async (t) => {
  const provider = await startOidcProvider(t, SSO_CLIENT);
  const h = ssoHarness();
  const session = await h.session();
  const draft = oidcSso(provider.issuer);
  const cases = [
    [
      ["atlas-admins"],
      /Your groups make you an administrator of Atlas\./,
      "administrator",
    ],
    [["atlas-users"], /Your groups admit you to Atlas as a member\./, "member"],
    [
      ["other-team"],
      /You are in none of the mapped groups, so Atlas would refuse you\./,
      "refused",
    ],
    [
      undefined,
      /You are in none of the mapped groups, so Atlas would refuse you\./,
      "refused",
    ],
  ];
  for (const [groups, says, decides] of cases) {
    const result = await ssoTest(
      h,
      session,
      draft,
      provider,
      person("p1", groups),
    );
    assert.equal(result.kind, "success", result.message);
    assert.match(
      result.message,
      /^Sign-in works: the identity provider accepted these settings and signed you in\. /,
    );
    assert.match(result.message, says);
    // The decision is also a field (Q2), in the answer and in the state; the
    // identity is neither shown nor stored with the result.
    assert.equal(result.groups, decides, String(groups));
    assert.equal("identity" in result, false);
    validateManagedModel("SetupProbeAnswer", { result });
    const state = validateManagedModel(
      "SetupState",
      await h.service.state(session),
    );
    assert.deepEqual(state.signInTest, {
      kind: "success",
      message: result.message,
      groups: decides,
    });
    assert.equal(
      "identity" in JSON.parse(h.store.db.row.sign_in_result),
      false,
    );
    // The tester is recorded, whatever the groups decide.
    assert.equal(h.store.db.row.tested_subject, "p1");
    assert.equal(h.store.db.row.tested_email, "p1@corp.example");
    assert.equal(h.store.db.row.tested_tenant_id, null);
  }
  // The same values pass with other groups: the groups are not tested.
  const tested = h.store.db.row.sign_in_tested;
  await ssoTest(
    h,
    session,
    oidcSso(provider.issuer, { administratorGroups: "x" }),
    provider,
    person("p1", ["x"]),
  );
  assert.deepEqual(h.store.db.row.sign_in_tested, tested);
  // The engine's client authentication: client_secret_basic when offered.
  assert.ok(
    provider.seen.token.every((entry) => entry.id === SSO_CLIENT.clientId),
  );
});

test("a stored test result is read back with its groups decision only when it is a pass and a known decision, and an older row without one still reads", async () => {
  const h = harness();
  const session = await h.session();
  const read = async (stored) => {
    h.store.db.row.sign_in_result = JSON.stringify(stored);
    return (await h.service.state(session)).signInTest;
  };
  const passed = { kind: "success", message: "Sign-in works." };
  assert.deepEqual(await read(passed), passed);
  assert.deepEqual(await read({ ...passed, groups: "member" }), {
    ...passed,
    groups: "member",
  });
  assert.deepEqual(await read({ ...passed, groups: "owner" }), passed);
  const failed = { kind: "failure", message: "No.", providerCode: "x" };
  assert.deepEqual(await read({ ...failed, groups: "member" }), failed);
  validateManagedModel("SetupState", await h.service.state(session));
});

test("an OIDC single sign-on test authenticates as discovery says, as the engine does", async (t) => {
  const provider = await startOidcProvider(t, SSO_CLIENT);
  for (const [methods, expected] of [
    [undefined, "basic"],
    [["client_secret_post", "client_secret_basic"], "basic"],
    [["client_secret_post"], "post"],
  ]) {
    const used = [];
    const fetch = async (url, options) => {
      const target = new URL(url);
      if (target.pathname === "/token")
        used.push(
          new Headers(options.headers).has("authorization") ? "basic" : "post",
        );
      const answer = await globalThis.fetch(url, options);
      if (target.pathname !== "/.well-known/openid-configuration")
        return answer;
      const document = await answer.json();
      if (methods) document.token_endpoint_auth_methods_supported = methods;
      else delete document.token_endpoint_auth_methods_supported;
      return Response.json(document);
    };
    const h = ssoHarness({ fetch });
    const session = await h.session();
    const result = await ssoTest(
      h,
      session,
      oidcSso(provider.issuer),
      provider,
      person("p2", ["atlas-users"]),
    );
    assert.equal(result.kind, "success", result.message);
    assert.deepEqual(used, [expected], JSON.stringify(methods));
  }
  // Only a signed key offered: refused in plain words before any sign-in.
  const fetch = async (url, options) => {
    const answer = await globalThis.fetch(url, options);
    if (new URL(url).pathname !== "/.well-known/openid-configuration")
      return answer;
    return Response.json({
      ...(await answer.json()),
      token_endpoint_auth_methods_supported: ["private_key_jwt"],
    });
  };
  const h = ssoHarness({ fetch });
  const begun = await h.service.beginSignInTest(
    await h.session(),
    oidcSso(provider.issuer),
  );
  assert.equal(begun.result.kind, "failure");
  assert.match(begun.result.message, /accepts only a signed key/);
});

test("an OIDC single sign-on test with the wrong client secret is refused in plain words and binds nobody", async (t) => {
  const provider = await startOidcProvider(t, SSO_CLIENT);
  const h = ssoHarness();
  const session = await h.session();
  const result = await ssoTest(
    h,
    session,
    oidcSso(provider.issuer, { clientSecret: "wrong-secret" }),
    provider,
    person("p3", ["atlas-admins"]),
  );
  assert.equal(result.kind, "failure");
  assert.match(
    result.message,
    /^The identity provider refused the test sign-in\./,
  );
  assert.equal(h.store.db.row.sign_in_tested, null);
  assert.equal(h.store.db.row.tested_subject, null);
});

test("an OIDC issuer whose discovery names an endpoint on another host is refused before any request there (owner decision Q7)", async (t) => {
  const provider = await startOidcProvider(t, SSO_CLIENT);
  for (const key of [
    "token_endpoint",
    "jwks_uri",
    "userinfo_endpoint",
    "end_session_endpoint",
  ]) {
    const reached = [];
    const fetch = async (url, options) => {
      reached.push(new URL(url).origin);
      const answer = await globalThis.fetch(url, options);
      if (new URL(url).pathname !== "/.well-known/openid-configuration")
        return answer;
      return Response.json({
        ...(await answer.json()),
        [key]: "https://elsewhere.example/endpoint",
      });
    };
    const h = ssoHarness({ fetch });
    const begun = await h.service.beginSignInTest(
      await h.session(),
      oidcSso(provider.issuer),
    );
    assert.equal(begun.result?.kind, "failure", key);
    assert.match(
      begun.result.message,
      new RegExp(
        `^The identity provider's discovery names ${key} on another host\\. Atlas uses only endpoints on the issuer's own origin`,
      ),
    );
    assert.deepEqual(reached, [provider.issuer], key);
    assert.equal(h.store.db.row.probe_state_hash, null);
  }
});

test("without the loopback option a plain-http issuer is refused, and only the setup probes name that option", async (t) => {
  const provider = await startOidcProvider(t, SSO_CLIENT);
  // The wizard's validation takes the loopback issuer, the probes do not:
  // the probe itself refuses it.
  const h = harness({ allowLoopbackIssuer: true });
  const begun = await h.service.beginSignInTest(
    await h.session(),
    oidcSso(provider.issuer),
  );
  assert.equal(begun.result.kind, "failure");
  assert.match(begun.result.message, /must start with https:\/\//);
  assert.equal(provider.seen.discovery, 0);
  // Neither takes it (the default): the wizard's validation refuses first.
  const plain = harness();
  await assert.rejects(
    plain.service.beginSignInTest(
      await plain.session(),
      oidcSso(provider.issuer),
    ),
    (error) =>
      error instanceof SetupValidationError &&
      error.message ===
        "The single sign-on issuer is an https address without a query, fragment or credentials, such as https://login.example.org.",
  );
  assert.equal(provider.seen.discovery, 0);
  assert.equal(plain.store.db.row.probe_state_hash, null);
  // The production composition never sets it: no server module but the
  // probes, the wizard's validation (signInFrom) and the setup service
  // passing it on (each the same option, off by default) names it, and the
  // managed server's start builds the setup service without it, so only a
  // development server can pass it.
  const named = [];
  const walk = async (dir) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const at = join(dir, entry.name);
      if (entry.isDirectory()) await walk(at);
      else if (
        entry.name.endsWith(".mjs") &&
        (await readFile(at, "utf8")).includes("allowLoopbackIssuer")
      )
        named.push(at.slice(at.indexOf("server/")));
    }
  };
  await walk(new URL("../../server", import.meta.url).pathname);
  assert.deepEqual(named.sort(), [
    "server/managed/setup-connections.mjs",
    "server/managed/setup-probes.mjs",
    "server/managed/setup.mjs",
    "server/managed/sign-in-settings.mjs",
  ]);
  const composition = await readFile(
    new URL("../../server/managed/composition.mjs", import.meta.url),
    "utf8",
  );
  // The composition builds the setup service itself, or through the
  // development walk's factory seam (DG-399 D6), which start.mjs never passes.
  const call = "(seams?.createSetupService ?? createSetupService)({";
  const at = composition.indexOf(call);
  assert.ok(at >= 0, "the composition builds the setup service");
  const built = composition.slice(at);
  const block = built.slice(0, built.indexOf("});"));
  assert.ok(
    !block.includes("allowLoopback"),
    "the composition's setup service takes no loopback option",
  );
  // The only spread is the probes seam's own; no other object can carry the
  // option in.
  const knownSpread =
    "...(seams?.setupProbes ? { probes: seams.setupProbes } : {})";
  assert.ok(block.includes(knownSpread), "the probes seam spread is expected");
  assert.ok(
    !block.replace(knownSpread, "").includes("..."),
    "the composition's setup service call spreads no other object",
  );
  // The sign-in settings service (it takes the option, off by default) is
  // built without it too.
  const settingsAt = composition.indexOf(
    "createSignInSettingsServices\n      )({",
  );
  assert.ok(settingsAt >= 0, "the composition builds the sign-in settings");
  const settingsRest = composition.slice(settingsAt);
  assert.ok(
    !settingsRest
      .slice(0, settingsRest.indexOf("});"))
      .includes("allowLoopback"),
    "the composition's sign-in settings take no loopback option",
  );
  const start = await readFile(
    new URL("../../server/managed/start.mjs", import.meta.url),
    "utf8",
  );
  const composing = start.slice(start.indexOf("composeServices({"));
  assert.ok(composing.startsWith("composeServices({"));
  assert.ok(
    !composing.slice(0, composing.indexOf("});")).includes("seams"),
    "the managed server's start passes the composition no seams",
  );
  // Behaviour beside the text: what the start hands the composition.
  let argument = null;
  await composeFromConfig(
    { services: { store: { kind: "stub" } } },
    () => {},
    (given) => {
      argument = given;
      return {};
    },
  );
  assert.ok(argument, "the start called the composition");
  assert.ok(
    !("seams" in argument),
    "the start passes the composition no seams",
  );
});

test("the Google-off refusal is the personal sign-in's only: single sign-on is tested, the capability is on", async (t) => {
  const provider = await startOidcProvider(t, SSO_CLIENT);
  const h = ssoHarness();
  const session = await h.session();
  await assert.rejects(
    h.service.beginSignInTest(session, {
      provider: "better-auth",
      admission: "invitation",
      personal: { emailPassword: true },
    }),
    (error) =>
      error instanceof SetupValidationError &&
      /^Sign-in with Google is off/.test(error.message),
  );
  const begun = await h.service.beginSignInTest(
    session,
    oidcSso(provider.issuer),
  );
  assert.ok(begun.authorizationUrl, JSON.stringify(begun));
  const state = await h.service.state(session);
  assert.equal(state.capabilities.identity["enterprise-sso"], true);
});

test("a passed single sign-on test never finishes setup as a Google owner", async (t) => {
  const provider = await startOidcProvider(t, SSO_CLIENT);
  const draft = oidcSso(provider.issuer);
  const h = ssoHarness();
  const session = await h.session();
  await h.service.saveOrganization(session, organization);
  const result = await ssoTest(
    h,
    session,
    draft,
    provider,
    person("p4", ["atlas-admins"]),
  );
  assert.equal(result.kind, "success", result.message);
  // The tested values saved: they are the sign-in Atlas would use.
  await h.service.saveSignIn(session, draft);
  await assert.rejects(
    h.service.completeSetup(session, { requestId: "r1" }),
    (error) => error.code === ADMINISTRATOR_REQUIRED,
  );
  assert.equal(h.store.db.googleOwner, null);
  assert.equal(h.store.db.owner, false);
});

test("single sign-on always needs a passed test of exactly its values before it saves, over OIDC and SAML", async (t) => {
  const provider = await startOidcProvider(t, SSO_CLIENT);
  const idp = await startIdp(t);
  const h = ssoHarness();
  const session = await h.session();
  const refused = (error) =>
    error instanceof SetupValidationError &&
    error.message === "Test sign-in with these settings before saving them.";
  // Never tested: refused for either protocol, nothing written.
  await assert.rejects(
    h.service.saveSignIn(session, oidcSso(provider.issuer)),
    refused,
  );
  await assert.rejects(h.service.saveSignIn(session, samlSso(idp)), refused);
  assert.equal(h.store.db.settings.size, 0);
  // A passed test of other values does not count.
  const result = await ssoTest(
    h,
    session,
    oidcSso(provider.issuer),
    provider,
    person("p6", ["atlas-users"]),
  );
  assert.equal(result.kind, "success", result.message);
  await assert.rejects(
    h.service.saveSignIn(
      session,
      oidcSso(provider.issuer, { clientId: "another-client" }),
    ),
    refused,
  );
  await assert.rejects(h.service.saveSignIn(session, samlSso(idp)), refused);
  assert.equal(h.store.db.settings.size, 0);
  // The tested values save.
  await h.service.saveSignIn(session, oidcSso(provider.issuer));
  assert.equal(
    h.store.db.settings.get("sign-in.provider").value,
    "enterprise-sso",
  );
});

/** A SAML test begun through the route: the probe cookie and the request. */
async function samlBegin(call, session, idp) {
  const begun = await call("/api/setup/sign-in/test", {
    method: "POST",
    headers: { cookie: sessionCookie(session) },
    body: { draft: samlSso(idp) },
  });
  assert.equal(begun.status, 200, JSON.stringify(begun.body));
  const request = await idp.receive(begun.body.authorizationUrl);
  return { begun, probe: probeOf(begun), request };
}
const samlPost = (call, cookie, xml, relayState) =>
  call(SAML_ACS_PATH, {
    method: "POST",
    headers: {
      origin: "https://idp.test",
      "content-type": "application/x-www-form-urlencoded",
      ...(cookie ? { cookie } : {}),
    },
    raw: new URLSearchParams({
      SAMLResponse: Buffer.from(xml).toString("base64"),
      RelayState: relayState,
    }).toString(),
  });
const signedFor = (idp, request, overrides = {}) =>
  signAssertion(
    responseXml({
      inResponseTo: request.id,
      destination: request.acs,
      audience: samlEntityId(ORIGIN),
      ...overrides,
    }),
    idp.signing,
  );

test("a SAML single sign-on test is validated by the engine's probe: the post is the wizard's, the cookie SameSite=None, the groups stated", async (t) => {
  const idp = await startIdp(t);
  const h = ssoHarness();
  const session = await h.session();
  const { call, identityCalls } = await served(t, h);
  const { begun, probe, request } = await samlBegin(call, session, idp);
  assert.match(
    begun.headers["set-cookie"][0],
    new RegExp(
      `^${SETUP_PROBE_COOKIE}=[A-Za-z0-9_-]{43}; Path=/; Max-Age=${SETUP_PROBE_SECONDS}; Secure; HttpOnly; SameSite=None$`,
    ),
  );
  // The request a real sign-in sends: Atlas's entity ID and ACS.
  assert.equal(request.acs, `${ORIGIN}${SAML_ACS_PATH}`);
  assert.equal(request.issuer, samlEntityId(ORIGIN));
  assert.deepEqual(h.store.db.row.probe_state_hash, sha256(request.relayState));
  const done = await samlPost(
    call,
    `${SETUP_PROBE_COOKIE}=${probe}`,
    signedFor(idp, request, { groups: ["atlas-admins"] }),
    request.relayState,
  );
  assert.equal(done.status, 303, JSON.stringify(done.body));
  assert.equal(done.headers.location, "/setup");
  assert.match(
    done.headers["set-cookie"][0],
    new RegExp(
      `^${SETUP_PROBE_COOKIE}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=None$`,
    ),
  );
  assert.deepEqual(identityCalls, []);
  const state = validateManagedModel(
    "SetupState",
    await h.service.state(session),
  );
  assert.equal(state.signInTest.kind, "success", state.signInTest.message);
  assert.match(
    state.signInTest.message,
    /Your groups make you an administrator of Atlas\./,
  );
  assert.equal(state.signInTest.groups, "administrator");
  assert.equal(h.store.db.row.tested_subject, "idp-person-1");
  assert.equal(h.store.db.row.tested_email, "sam@corp.example");

  // A replayed post: the test was spent, so it belongs to no pending test.
  const replayed = await samlPost(
    call,
    `${SETUP_PROBE_COOKIE}=${probe}`,
    signedFor(idp, request),
    request.relayState,
  );
  assert.equal(replayed.status, 400);
  assert.deepEqual(identityCalls, []);
  assert.equal((await h.service.state(session)).signInTest.kind, "success");

  // A tester in no mapped group still passes, with the refusal stated.
  const again = await samlBegin(call, session, idp);
  const none = await samlPost(
    call,
    `${SETUP_PROBE_COOKIE}=${again.probe}`,
    signedFor(idp, again.request, { groups: ["other-team"] }),
    again.request.relayState,
  );
  assert.equal(none.status, 303);
  const after = await h.service.state(session);
  assert.equal(after.signInTest.kind, "success");
  assert.match(
    after.signInTest.message,
    /You are in none of the mapped groups, so Atlas would refuse you\./,
  );
  assert.equal(after.signInTest.groups, "refused");
  validateManagedModel("SetupState", after);
});

test("a SAML test answer that is unsigned, answers another request or is replayed into a new test is refused and binds nobody", async (t) => {
  const idp = await startIdp(t);
  const h = ssoHarness();
  const session = await h.session();
  const { call, identityCalls } = await served(t, h);
  let previous = null;
  for (const [name, build, says] of [
    [
      "unsigned",
      (request) =>
        responseXml({
          inResponseTo: request.id,
          destination: request.acs,
          audience: samlEntityId(ORIGIN),
        }),
      /^The identity provider's answer did not pass Atlas's checks/,
    ],
    [
      "wrong InResponseTo",
      (request) => signedFor(idp, request, { inResponseTo: "_other-request" }),
      /^The answer does not belong to the test sign-in Atlas started\./,
    ],
    [
      "the previous test's signed answer",
      () => previous,
      /^The answer does not belong to the test sign-in Atlas started\./,
    ],
  ]) {
    const { probe, request } = await samlBegin(call, session, idp);
    if (!previous) previous = signedFor(idp, request);
    const done = await samlPost(
      call,
      `${SETUP_PROBE_COOKIE}=${probe}`,
      build(request),
      request.relayState,
    );
    assert.equal(done.status, 303, name);
    const state = await h.service.state(session);
    assert.equal(state.signInTest.kind, "failure", name);
    assert.match(
      state.signInTest.message,
      says,
      `${name}: ${state.signInTest.message}`,
    );
    assert.equal(h.store.db.row.sign_in_tested, null, name);
    assert.equal(h.store.db.row.tested_subject, null, name);
  }
  assert.deepEqual(identityCalls, []);
});

// Lead decision 2026-12-01: the ACS is the wizard's only with the probe
// cookie, as every other callback; without it the post is identity's, so a
// SAML deployment set by environment keys signs its first person in while
// setup is open.
test("a SAML answer posted without the probe cookie goes to identity while setup is open; with an unknown binding it is refused 400 and binds nobody", async (t) => {
  const idp = await startIdp(t);
  const h = ssoHarness();
  const session = await h.session();
  const { call, identityCalls } = await served(t, h);
  const { probe, request } = await samlBegin(call, session, idp);
  const xml = signedFor(idp, request);
  // (a) No cookie: identity's, while setup is open.
  assert.ok(await h.service.isOpen());
  const bare = await samlPost(call, null, xml, request.relayState);
  assert.equal(bare.status, 200);
  assert.equal(bare.body, "identity");
  assert.deepEqual(identityCalls, [SAML_ACS_PATH]);
  // The test stays pending: the right browser can still finish it.
  assert.deepEqual(h.store.db.row.probe_binding_hash, sha256(probe));
  // (b) A well-formed cookie no pending test holds: refused, nobody bound.
  const unknown = await samlPost(
    call,
    `${SETUP_PROBE_COOKIE}=${randomBytes(32).toString("base64url")}`,
    xml,
    request.relayState,
  );
  assert.equal(unknown.status, 400);
  assert.equal(unknown.body.code, "invalid-request");
  assert.deepEqual(identityCalls, [SAML_ACS_PATH]);
  assert.deepEqual(h.store.db.row.probe_binding_hash, sha256(probe));
  assert.equal(h.store.db.row.sign_in_tested, null);
  assert.equal(h.store.db.row.tested_subject, null);
  assert.equal(h.store.db.row.sign_in_result, null);
  // A form that is not a SAML answer: 400 before any engine too.
  const junk = await call(SAML_ACS_PATH, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      cookie: `${SETUP_PROBE_COOKIE}=${probe}`,
    },
    raw: "SAMLResponse=x",
  });
  assert.equal(junk.status, 400);
  assert.deepEqual(identityCalls, [SAML_ACS_PATH]);
  // Once setup is complete every post at the ACS is identity's.
  h.store.db.row.completed_at = new Date();
  const closed = await samlPost(
    call,
    `${SETUP_PROBE_COOKIE}=${probe}`,
    xml,
    request.relayState,
  );
  assert.equal(closed.status, 200);
  assert.deepEqual(identityCalls, [SAML_ACS_PATH, SAML_ACS_PATH]);
});

test("a single sign-on attempt too large for the held probe is refused in plain words and holds nothing", async (t) => {
  const idp = await startIdp(t);
  const h = ssoHarness();
  const session = await h.session();
  const draft = samlSso(idp);
  // A valid certificate the wizard takes (its PEM under the field's 16384
  // characters), large enough that the attempt passes what the seal takes
  // (16384 bytes): sealing it would throw a bare TypeError.
  const big = keyWithCertificate("c".repeat(5000)).pem;
  assert.ok(big.length <= 16384);
  const oversized = samlSso(idp, { samlIdpCert: big });
  await assert.rejects(
    h.service.beginSignInTest(session, oversized),
    (error) =>
      error instanceof SetupValidationError &&
      error.message ===
        "These sign-in settings are too large to test. Check the certificate and the other values.",
  );
  assert.equal(h.store.db.row.probe_state_hash, null);
  assert.equal(h.store.db.row.probe_draft, null);
  // The real certificate fits.
  const begun = await h.service.beginSignInTest(session, draft);
  assert.ok(begun.authorizationUrl);
  assert.ok(Buffer.byteLength(h.store.db.row.probe_draft) <= 22000);
});

test("a relative OIDC discovery endpoint resolves against the issuer, as the engine reads it, and passes the host check", async (t) => {
  const provider = await startOidcProvider(t, SSO_CLIENT);
  const fetch = async (url, options) => {
    const answer = await globalThis.fetch(url, options);
    if (new URL(url).pathname !== "/.well-known/openid-configuration")
      return answer;
    return Response.json({
      ...(await answer.json()),
      token_endpoint: "/token",
      jwks_uri: "jwks",
    });
  };
  const h = ssoHarness({ fetch });
  const session = await h.session();
  const result = await ssoTest(
    h,
    session,
    oidcSso(provider.issuer),
    provider,
    person("p5", ["atlas-users"]),
  );
  assert.equal(result.kind, "success", result.message);
  assert.equal(provider.seen.token.length, 1);
});

test("the setup email test refuses a private-network SMTP relay when the start says ATLAS_PROBE_PRIVATE_NETWORKS=deny (DG-64 S3a)", async (t) => {
  // The service's own connection tests, as composition builds them: only
  // setup.probePrivateNetworks reaches them. A literal address needs no DNS.
  const reached = blockOutboundNetwork(t);
  const h = harness({ defaultProbes: true, probePrivateNetworks: "deny" });
  const session = await h.session();
  const result = await h.service.testMail(session, {
    draft: {
      adapter: "smtp",
      smtp: {
        host: "10.0.0.5",
        port: "587",
        security: "starttls",
        sender: "atlas@example.org",
      },
    },
    to: "me@example.org",
  });
  assert.equal(result.kind, "failure");
  assert.equal(result.providerCode, "address-refused");
  assert.match(result.message, /does not connect to the SMTP server/);
  assert.deepEqual(reached, []);
});
