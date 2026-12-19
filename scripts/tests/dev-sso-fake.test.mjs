// DG-399 D6: the development stand-in single sign-on provider (scripts/dev-sso-fake.mjs) and the
// `--sso` flag of pnpm dev:managed. The fake is a real HTTP server on 127.0.0.1; these tests talk
// to it with fetch and, for one OIDC and one SAML sign-in, drive the real Better Auth engine
// (in-memory database, no Docker, no dev server) against it.
import test from "node:test";
import assert from "node:assert/strict";
import {
  createPublicKey,
  createVerify,
  randomUUID,
  X509Certificate,
} from "node:crypto";
import { inflateRawSync, deflateRawSync } from "node:zlib";
import { memoryAdapter } from "better-auth/adapters/memory";
import { memoryStore } from "./helpers/identity-harness.mjs";
import { betterAuthInput } from "./helpers/better-auth-fake.mjs";
import {
  validateDevelopmentBetterAuthIdentityConfig,
  validateSingleSignOn,
} from "../../server/managed/identity-config.mjs";
import * as adapter from "../../server/managed/identity-port/better-auth.mjs";
import {
  createDevBetterAuthEngine,
  DevUsageError,
  lateCredentialRevocations,
  parseDevArgs,
  setupWalkSeams,
  ssoSummary,
} from "../dev-managed.mjs";
import {
  DEV_SSO_CLIENT,
  DEV_SSO_IDP_ENTITY_ID,
  DEV_SSO_PEOPLE,
  startDevSsoFake,
} from "../dev-sso-fake.mjs";

const { betterAuthRoutes, createBetterAuthEngine, createBetterAuthIdentity } =
  adapter;

const started = async (t, options) => {
  const fake = await startDevSsoFake(options);
  t.after(() => fake.close());
  return fake;
};

const decodePart = (part) =>
  JSON.parse(Buffer.from(part, "base64url").toString("utf8"));

async function verifiedIdToken(fake, idToken) {
  const [head, body, signature] = idToken.split(".");
  const { keys } = await (await fetch(`${fake.origin}/jwks`)).json();
  const key = keys.find((k) => k.kid === decodePart(head).kid);
  assert.ok(key, "the JWKS has the signing key");
  const ok = createVerify("RSA-SHA256")
    .update(`${head}.${body}`)
    .verify(createPublicKey({ key, format: "jwk" }), signature, "base64url");
  assert.equal(ok, true, "the ID token verifies against the JWKS");
  return decodePart(body);
}

/** The authorize step and the token exchange, as a browser and Atlas's server do them. */
async function oidcCodeFlow(fake, query = "") {
  const redirectUri = "http://localhost:4173/cb";
  const authorize = new URL(`${fake.origin}/authorize${query}`);
  for (const [k, v] of Object.entries({
    client_id: DEV_SSO_CLIENT.clientId,
    response_type: "code",
    redirect_uri: redirectUri,
    state: "s-1",
    nonce: "n-1",
  }))
    authorize.searchParams.set(k, v);
  const redirect = await fetch(authorize, { redirect: "manual" });
  assert.equal(redirect.status, 302);
  const back = new URL(redirect.headers.get("location"));
  assert.equal(`${back.origin}${back.pathname}`, redirectUri);
  assert.equal(back.searchParams.get("state"), "s-1");
  const token = await fetch(`${fake.origin}/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: back.searchParams.get("code"),
      redirect_uri: redirectUri,
      client_id: DEV_SSO_CLIENT.clientId,
      client_secret: DEV_SSO_CLIENT.clientSecret,
    }),
  });
  return token;
}

test("dev sso fake: discovery names its own endpoints on 127.0.0.1 and the configuration it hands Atlas is valid", async (t) => {
  const fake = await started(t);
  assert.match(fake.issuer, /^http:\/\/127\.0\.0\.1:\d+$/);
  const doc = await (
    await fetch(`${fake.issuer}/.well-known/openid-configuration`)
  ).json();
  assert.equal(doc.issuer, fake.issuer);
  assert.equal(doc.authorization_endpoint, `${fake.issuer}/authorize`);
  assert.equal(doc.token_endpoint, `${fake.issuer}/token`);
  assert.equal(doc.jwks_uri, `${fake.issuer}/jwks`);
  assert.deepEqual(
    DEV_SSO_PEOPLE.map((p) => p.key),
    ["admin", "member", "outsider"],
  );
  for (const protocol of ["oidc", "saml"])
    validateDevelopmentBetterAuthIdentityConfig(
      betterAuthInput({
        origin: "http://localhost:4173",
        callbackUrl: "http://localhost:4173/api/auth/callback",
        sso: fake.ssoInput(protocol),
      }),
    );
  assert.throws(() => fake.ssoInput("ldap"));
  assert.throws(() => fake.setPerson("nobody"));
});

test("dev sso fake: the code flow answers an ID token that verifies against its JWKS and carries the person's email and groups", async (t) => {
  const fake = await started(t);
  const admin = await verifiedIdToken(
    fake,
    (await (await oidcCodeFlow(fake)).json()).id_token,
  );
  assert.equal(admin.iss, fake.issuer);
  assert.equal(admin.aud, DEV_SSO_CLIENT.clientId);
  assert.equal(admin.nonce, "n-1");
  assert.equal(admin.email, "ada.admin@example.test");
  assert.deepEqual(admin.groups, ["atlas-users", "atlas-admins"]);
  // The person comes from the query, then from the switch.
  const member = await verifiedIdToken(
    fake,
    (await (await oidcCodeFlow(fake, "?person=member")).json()).id_token,
  );
  assert.deepEqual(member.groups, ["atlas-users"]);
  assert.equal((await fetch(`${fake.origin}/person?key=outsider`)).status, 200);
  const outsider = await verifiedIdToken(
    fake,
    (await (await oidcCodeFlow(fake)).json()).id_token,
  );
  assert.deepEqual(outsider.groups, []);
  // A wrong secret or a reused code is refused.
  const refused = await fetch(`${fake.origin}/token`, {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: "nope",
      client_id: DEV_SSO_CLIENT.clientId,
      client_secret: "wrong",
    }),
  });
  assert.equal(refused.status, 400);
});

function samlRequest(acs, relayState) {
  const xml =
    `<samlp:AuthnRequest xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="_req1" Version="2.0" AssertionConsumerServiceURL="${acs}">` +
    `<saml:Issuer>http://localhost:4173/sp</saml:Issuer></samlp:AuthnRequest>`;
  return new URLSearchParams({
    SAMLRequest: deflateRawSync(Buffer.from(xml)).toString("base64"),
    RelayState: relayState,
  });
}

test("dev sso fake: the SAML endpoint answers an auto-submitting form whose response is signed by the IdP certificate", async (t) => {
  const fake = await started(t);
  const acs =
    "http://localhost:4173/api/identity/better-auth/sso/saml2/sp/acs/saml";
  const answer = await fetch(
    `${fake.entryPoint}?${samlRequest(acs, "relay-1")}`,
  );
  assert.equal(answer.status, 200);
  const page = await answer.text();
  assert.match(page, new RegExp(`<form method="post" action="${acs}"`));
  assert.match(page, /document\.forms\[0\]\.submit\(\)/);
  const field = (name) =>
    new RegExp(`name="${name}" value="([^"]*)"`).exec(page)?.[1];
  assert.equal(field("RelayState"), "relay-1");
  const xml = Buffer.from(field("SAMLResponse"), "base64").toString("utf8");
  assert.match(xml, /InResponseTo="_req1"/);
  assert.match(xml, new RegExp(`Destination="${acs}"`));
  assert.match(xml, /<saml:Audience>http:\/\/localhost:4173\/sp</);
  assert.match(xml, />ada\.admin@example\.test</);
  assert.match(xml, />atlas-admins</);
  // samlify's own validation: the signature verifies with the certificate the fake publishes
  // (and not with another).
  const { createRequire } = await import("node:module");
  const samlify = createRequire(import.meta.resolve("@better-auth/sso"))(
    "samlify",
  );
  const certificate = new X509Certificate(fake.idpCert);
  assert.ok(certificate.subject.includes("Atlas dev SSO IdP"));
  const post = (Location) => ({
    Binding: "urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST",
    Location,
  });
  const idp = samlify.IdentityProvider({
    entityID: DEV_SSO_IDP_ENTITY_ID,
    signingCert: fake.idpCert,
    singleSignOnService: [post(fake.entryPoint)],
    singleLogoutService: [post(fake.entryPoint)],
  });
  const sp = samlify.ServiceProvider({
    entityID: "http://localhost:4173/sp",
    assertionConsumerService: [
      {
        Binding: "urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST",
        Location: acs,
      },
    ],
    wantAssertionsSigned: true,
  });
  samlify.setSchemaValidator({ validate: async () => "skipped" });
  const parsed = await sp.parseLoginResponse(idp, "post", {
    body: { SAMLResponse: field("SAMLResponse") },
  });
  assert.equal(parsed.extract.nameID, "dev-sso-admin");
  const other = samlify.IdentityProvider({
    entityID: DEV_SSO_IDP_ENTITY_ID,
    signingCert: (await import("../saml-certificate.mjs")).keyWithCertificate(
      "x",
    ).pem,
    singleSignOnService: [post(fake.entryPoint)],
    singleLogoutService: [post(fake.entryPoint)],
  });
  await assert.rejects(
    sp.parseLoginResponse(other, "post", {
      body: { SAMLResponse: field("SAMLResponse") },
    }),
  );
  // A request that is not an AuthnRequest, or an unknown person, is refused.
  assert.equal((await fetch(`${fake.entryPoint}?SAMLRequest=x`)).status, 400);
  assert.equal(
    (await fetch(`${fake.entryPoint}?${samlRequest(acs, "r")}&person=nobody`))
      .status,
    400,
  );
  assert.ok(inflateRawSync);
});

test("dev-managed: --sso takes oidc or saml and only with --identity better-auth or --setup-walk", () => {
  for (const protocol of ["oidc", "saml"])
    assert.equal(
      parseDevArgs([
        "--ephemeral",
        "--identity",
        "better-auth",
        "--sso",
        protocol,
      ]).sso,
      protocol,
    );
  assert.equal(
    parseDevArgs(["--ephemeral", "--identity", "better-auth"]).sso,
    undefined,
  );
  for (const [argv, message] of [
    [
      ["--ephemeral", "--sso", "oidc"],
      /--sso works only with --identity better-auth or --setup-walk/,
    ],
    [
      ["--sso", "saml"],
      /--sso works only with --identity better-auth or --setup-walk/,
    ],
    [
      ["--ephemeral", "--identity", "better-auth", "--sso", "ldap"],
      /--sso takes oidc or saml/,
    ],
    [
      ["--ephemeral", "--identity", "better-auth", "--sso"],
      /--sso needs a value/,
    ],
  ])
    assert.throws(
      () => parseDevArgs(argv),
      (error) => error instanceof DevUsageError && message.test(error.message),
      argv.join(" "),
    );
});

// The engine against the fake, in process.
const ORIGIN = "http://localhost:4173";
const PREFIX = "/api/identity/better-auth";

function fakeRes() {
  return {
    status: 0,
    headers: {},
    body: "",
    headersSent: false,
    setHeader(name, value) {
      this.headers[name] = value;
    },
    writeHead(status, headers) {
      this.status = status;
      this.headers = { ...this.headers, ...headers };
      this.headersSent = true;
    },
    end(body) {
      this.body = body ? String(body) : "";
    },
    destroy() {},
  };
}

function cookieJar() {
  const cookies = new Map();
  return {
    take(setCookie = []) {
      for (const line of [].concat(setCookie)) {
        const [pair] = line.split(";");
        const i = pair.indexOf("=");
        const value = pair.slice(i + 1).trim();
        if (value === "") cookies.delete(pair.slice(0, i).trim());
        else cookies.set(pair.slice(0, i).trim(), value);
      }
    },
    header: () => [...cookies].map(([n, v]) => `${n}=${v}`).join("; "),
  };
}

let addresses = 0;

async function engineSetup(t, protocol) {
  const fake = await started(t);
  const db = {
    user: [],
    session: [],
    account: [],
    verification: [],
    passkey: [],
    atlasSsoMember: [],
    atlasAssertedEmail: [],
  };
  const config = validateDevelopmentBetterAuthIdentityConfig(
    betterAuthInput({
      origin: ORIGIN,
      callbackUrl: `${ORIGIN}/api/auth/callback`,
      sso: fake.ssoInput(protocol),
    }),
  );
  const engine = createBetterAuthEngine({
    config,
    load: { adapter: async () => memoryAdapter(db) },
    admission: { admit: async () => false },
    breakGlass: { record: async () => {} },
  });
  t.after(() => engine.close());
  const base = memoryStore(Date.now);
  const wrap = (tx) => ({
    ...tx,
    identityEngine: { endSessions: async () => 0 },
  });
  const store = {
    ...base,
    read: (fn) => base.read((tx) => fn(wrap(tx))),
    transaction: (fn, options) =>
      base.transaction((tx) => fn(wrap(tx)), options),
  };
  const identity = createBetterAuthIdentity({
    config,
    store,
    readinessCacheMs: 0,
    engine,
  });
  async function call(method, path, { headers = {}, body } = {}) {
    const chunks = body === undefined ? [] : [Buffer.from(body)];
    const req = Object.assign(
      (async function* () {
        yield* chunks;
      })(),
      {
        method,
        url: path,
        headers: Object.fromEntries(
          Object.entries(headers).map(([k, v]) => [k, v[0]]),
        ),
        headersDistinct: headers,
        socket: { remoteAddress: `198.51.100.${(addresses += 1)}` },
      },
    );
    const res = fakeRes();
    await betterAuthRoutes.handle({ req, res, identity, requestId: "req-1" });
    return res;
  }
  /** Atlas's login start and the engine's single sign-on start: the provider's address. */
  async function start(providerId) {
    const login = await identity.beginLogin({ returnPath: "/" });
    const state = new URL(login.authorizationUrl).searchParams.get("state");
    const cookies = cookieJar();
    const answer = await call("POST", `${PREFIX}/sign-in/sso`, {
      headers: { origin: [ORIGIN], "content-type": ["application/json"] },
      body: JSON.stringify({
        providerId,
        callbackURL: `${PREFIX}/bridge?state=${state}`,
      }),
    });
    assert.equal(answer.status, 200, answer.body);
    cookies.take(answer.headers["Set-Cookie"]);
    return { url: JSON.parse(answer.body).url, cookies };
  }
  return { fake, db, call, start };
}

test("dev sso fake: the real engine signs an administrator in through the fake over OIDC", async (t) => {
  const f = await engineSetup(t, "oidc");
  const { url, cookies } = await f.start("oidc");
  assert.equal(new URL(url).origin, f.fake.origin);
  const redirect = await fetch(url, { redirect: "manual" });
  assert.equal(redirect.status, 302);
  const back = new URL(redirect.headers.get("location"));
  const callback = await f.call("GET", `${back.pathname}${back.search}`, {
    headers: { cookie: [cookies.header()] },
  });
  assert.equal(callback.status, 302, callback.body);
  assert.equal(
    new URL(callback.headers.Location, ORIGIN).pathname,
    `${PREFIX}/bridge`,
  );
  assert.equal(f.db.user[0].email, "ada.admin@example.test");
  assert.equal(f.db.atlasSsoMember[0].administrator, true);
  // The member signs in without the administrator group.
  f.fake.setPerson("member");
  const second = await f.start("oidc");
  const again = new URL(
    (await fetch(second.url, { redirect: "manual" })).headers.get("location"),
  );
  const done = await f.call("GET", `${again.pathname}${again.search}`, {
    headers: { cookie: [second.cookies.header()] },
  });
  assert.equal(
    new URL(done.headers.Location, ORIGIN).pathname,
    `${PREFIX}/bridge`,
  );
  assert.deepEqual(f.db.atlasSsoMember.map((row) => row.administrator).sort(), [
    false,
    true,
  ]);
});

test("dev sso fake: the real engine signs a member in through the fake over SAML, and a person in no mapped group is refused", async (t) => {
  const f = await engineSetup(t, "saml");
  f.fake.setPerson("member");
  const signIn = async () => {
    const { url, cookies } = await f.start("saml");
    assert.equal(new URL(url).origin, f.fake.origin);
    const page = await (await fetch(url)).text();
    const field = (name) =>
      new RegExp(`name="${name}" value="([^"]*)"`).exec(page)?.[1];
    const action = /<form method="post" action="([^"]+)"/.exec(page)[1];
    assert.equal(action, `${ORIGIN}${PREFIX}/sso/saml2/sp/acs/saml`);
    return f.call("POST", new URL(action).pathname, {
      headers: {
        origin: [f.fake.origin],
        "content-type": ["application/x-www-form-urlencoded"],
        cookie: [cookies.header()],
      },
      body: new URLSearchParams({
        SAMLResponse: field("SAMLResponse"),
        RelayState: field("RelayState"),
      }).toString(),
    });
  };
  const accepted = await signIn();
  assert.equal(accepted.status, 302, accepted.body);
  assert.equal(
    new URL(accepted.headers.Location, ORIGIN).pathname,
    `${PREFIX}/bridge`,
  );
  assert.equal(f.db.user[0].email, "max.member@example.test");
  assert.equal(f.db.atlasSsoMember[0].administrator, false);
  f.fake.setPerson("outsider");
  const refused = await signIn();
  assert.equal(
    new URL(refused.headers.Location, ORIGIN).pathname,
    `${PREFIX}/error`,
  );
  assert.equal(f.db.user.length, 1);
});

test("dev-managed: --setup-walk --sso is the setup wizard's provider, still only with --ephemeral and the test users", () => {
  for (const protocol of ["oidc", "saml"]) {
    const options = parseDevArgs([
      "--ephemeral",
      "--setup-walk",
      "--sso",
      protocol,
      "--json",
    ]);
    assert.equal(options.setupWalk, true);
    assert.equal(options.sso, protocol);
    assert.equal(options.identity, "development");
    assert.equal(options.seed, false);
  }
  for (const [argv, message] of [
    [
      ["--setup-walk", "--sso", "oidc"],
      /--setup-walk works only with --ephemeral/,
    ],
    [
      [
        "--ephemeral",
        "--setup-walk",
        "--identity",
        "better-auth",
        "--sso",
        "oidc",
      ],
      /--setup-walk and --identity cannot be combined/,
    ],
    [
      ["--ephemeral", "--setup-walk", "--sso", "ldap"],
      /--sso takes oidc or saml/,
    ],
  ])
    assert.throws(
      () => parseDevArgs(argv),
      (error) => error instanceof DevUsageError && message.test(error.message),
      argv.join(" "),
    );
});

test("dev-managed: the start output names the provider's settings and never the client secret", async (t) => {
  const fake = await started(t);
  const oidc = ssoSummary(fake, "oidc");
  assert.equal(oidc.settings.issuer, fake.origin);
  assert.equal(oidc.settings.clientId, DEV_SSO_CLIENT.clientId);
  assert.ok(!JSON.stringify(oidc).includes(DEV_SSO_CLIENT.clientSecret));
  const saml = ssoSummary(fake, "saml");
  assert.equal(saml.settings.entryPoint, `${fake.origin}/sso`);
  assert.equal(saml.settings.idpEntityId, DEV_SSO_IDP_ENTITY_ID);
  assert.equal(saml.settings.idpCert, fake.idpCert);
});

const ORIGIN_OF_WIZARD = "http://localhost:4173";
const loopbackConnection = (fake) => ({
  provider: "enterprise-sso",
  sso: validateSingleSignOn(fake.ssoInput("oidc"), { development: true }),
});

test("dev-managed: without --sso the setup walk's probes refuse a plain-http loopback issuer and its setup service is the composition's own", async (t) => {
  const fake = await started(t);
  const seams = await setupWalkSeams();
  assert.deepEqual(Object.keys(seams), ["setupProbes"]);
  const begun = await seams.setupProbes.beginSignIn(
    loopbackConnection(fake),
    `${ORIGIN_OF_WIZARD}/api/setup/sso/callback`,
  );
  assert.equal(begun.result?.kind, "failure");
  assert.match(begun.result.message, /must start with https:\/\//);
});

test("dev-managed: with --sso the setup walk tests against the stand-in provider on 127.0.0.1, and its setup service takes the loopback address", async (t) => {
  const fake = await started(t);
  const given = [];
  const seams = await setupWalkSeams({
    ssoFake: fake,
    createSetupService: (config) => {
      given.push(config);
      return { built: true };
    },
  });
  // The setup service: the composition's configuration, plus the loopback option.
  const config = { store: {}, probes: seams.setupProbes };
  assert.deepEqual(seams.createSetupService(config), { built: true });
  assert.deepEqual(given, [{ ...config, allowLoopbackIssuer: true }]);
  // The probes: discovery, the browser's authorize step and the code exchange, for real.
  const redirectUri = `${ORIGIN_OF_WIZARD}/api/setup/sso/callback`;
  const connection = loopbackConnection(fake);
  const begun = await seams.setupProbes.beginSignIn(connection, redirectUri);
  assert.equal(begun.result, undefined, JSON.stringify(begun.result));
  const authorize = new URL(begun.start.authorizationUrl);
  assert.equal(
    `${authorize.origin}${authorize.pathname}`,
    `${fake.origin}/authorize`,
  );
  const back = await fetch(authorize, { redirect: "manual" });
  assert.equal(back.status, 302);
  const callback = new URL(back.headers.get("location"));
  const result = await seams.setupProbes.completeSignIn(
    { connection, redirectUri, ...begun.start },
    callback.href,
    begun.start.state,
  );
  assert.equal(result.kind, "success", result.message);
  assert.equal(result.groups, "administrator");
});

test("dev-managed: with --sso the development engine lets the owner in by password only after the break-glass audit record, as production's does", async () => {
  const appended = [];
  const store = {
    transaction: async (work) =>
      work({
        subjects: {
          upsert: async (subject) => ({ id: randomUUID(), ...subject }),
        },
        audit: { append: async (entry) => appended.push(entry) },
        sessions: { revokeAll: async () => 0 },
      }),
  };
  const owner = { id: randomUUID(), name: "Olive Owner", atlasOwner: true };
  const options = await createDevBetterAuthEngine({
    adapter: { validateConfig: (input) => ({ ...input }) },
    // The groups every validated single sign-on setting has (the SCIM seam reads them).
    identityInput: {
      tenantId: randomUUID(),
      sso: { protocol: "oidc", admissionGroups: [], administratorGroups: [] },
    },
    connectionString: "postgresql://atlas@127.0.0.1:1/atlas",
    store,
    // The options the engine is built with, instead of the engine.
    engineModule: { ...adapter, createBetterAuthEngine: (given) => given },
  });
  const gate = adapter.localSignInGate(options.config, options.breakGlass);
  const allowed = await gate(
    { userId: owner.id },
    {
      path: "/sign-in/email",
      context: { internalAdapter: { findUserById: async () => owner } },
    },
  );
  assert.notEqual(allowed, false, "the owner's password sign-in is allowed");
  assert.equal(appended.length, 1);
  assert.equal(appended[0].action, adapter.BREAK_GLASS_AUDIT_ACTION);
  assert.deepEqual(appended[0].details, { method: "password" });
  assert.equal(typeof options.signOut?.endSessions, "function");
});

// DG-400 S4: the development engine is built outside the adapter (seams.identityEngine), so
// without the adapter's SCIM seam every SCIM path of `--sso` answered 404 and the
// Provisioning walk could not use the token it created.
test("dev-managed: with --sso the development engine gets the adapter's SCIM seam, and none without", async (t) => {
  const fake = await started(t);
  const config = validateDevelopmentBetterAuthIdentityConfig(
    betterAuthInput({
      origin: ORIGIN,
      callbackUrl: `${ORIGIN}/api/auth/callback`,
      sso: fake.ssoInput("oidc"),
    }),
  );
  const store = memoryStore(Date.now);
  // Production's own engine options, from the adapter (createBetterAuthIdentity).
  let production;
  const identity = createBetterAuthIdentity({
    config,
    store,
    readinessCacheMs: 0,
    engineFactory: (options) => {
      production = options;
      return createBetterAuthEngine({
        ...options,
        load: { adapter: async () => memoryAdapter({}) },
      });
    },
  });
  t.after(() => identity.close?.());
  const logged = [];
  const revocations = lateCredentialRevocations();
  const development = await createDevBetterAuthEngine({
    adapter: { validateConfig: () => config },
    identityInput: {},
    connectionString: "postgresql://atlas@127.0.0.1:1/atlas",
    store,
    scimLog: (event) => logged.push(event),
    credentialRevocations: revocations,
    // The options the engine is built with, instead of the engine.
    engineModule: { ...adapter, createBetterAuthEngine: (given) => given },
  });
  assert.ok(production?.scim, "the adapter's engine has a SCIM seam");
  assert.ok(development.scim, "the development engine has a SCIM seam");
  assert.deepEqual(
    Object.keys(development.scim).sort(),
    Object.keys(production.scim).sort(),
  );
  for (const key of ["lookupToken", "log", "now"])
    assert.equal(typeof development.scim[key], "function", key);
  for (const key of ["identity", "inUse", "projection"])
    assert.equal(
      typeof development.scim[key],
      typeof production.scim[key],
      key,
    );
  development.scim.log({ event: "scim-request" });
  assert.deepEqual(logged, [{ event: "scim-request" }]);

  const without = await createDevBetterAuthEngine({
    adapter: { validateConfig: () => ({ ...config, sso: undefined }) },
    identityInput: {},
    connectionString: "postgresql://atlas@127.0.0.1:1/atlas",
    store,
    engineModule: { ...adapter, createBetterAuthEngine: (given) => given },
  });
  assert.ok(!("scim" in without), "no SCIM seam without single sign-on");
});

test("dev-managed: the development SCIM seam revokes through the composed registry once bound, and refuses before", async () => {
  const revocations = lateCredentialRevocations();
  await assert.rejects(
    async () => revocations.revokeAll({}, { subjectId: "s" }),
    /not bound/,
  );
  const calls = [];
  revocations.bind({
    revokeAll: async (tx, input) => {
      calls.push([tx, input]);
      return 2;
    },
  });
  const tx = {};
  assert.equal(await revocations.revokeAll(tx, { subjectId: "s" }), 2);
  assert.deepEqual(calls, [[tx, { subjectId: "s" }]]);
});
