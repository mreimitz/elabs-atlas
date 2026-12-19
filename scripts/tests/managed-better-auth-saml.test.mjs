// DG-399 deliverable B1: single sign-on over SAML through the real Better
// Auth engine (better-auth and @better-auth/sso, pinned) over its in-memory
// database adapter, against a test SAML identity provider this file starts
// on 127.0.0.1. The provider reads the engine's AuthnRequest from the
// redirect binding and answers a SAML Response whose assertion it signs with
// samlify's own XML signature code (SamlLib.constructSAMLSignature, the
// samlify the plugin bundles, resolved from @better-auth/sso). The keys and
// the self-signed certificate are made here with node:crypto. Every response
// goes through Atlas's ACS route into the plugin's real validation
// (samlify's signature check, InResponseTo, audience, assertion count), never
// a stub. The PostgreSQL run is scripts/integration/managed-better-auth.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { memoryAdapter } from "better-auth/adapters/memory";
import { memoryStore } from "./helpers/identity-harness.mjs";
import { betterAuthInput } from "./helpers/better-auth-fake.mjs";
import { keyWithCertificate } from "../saml-certificate.mjs";
import {
  IDP_ENTITY_ID,
  responseXml,
  signAssertion,
  startIdp,
} from "./helpers/saml-idp.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import {
  BETTER_AUTH_OWNER_GROUP,
  validateBetterAuthIdentityConfig,
  validateDevelopmentBetterAuthIdentityConfig,
} from "../../server/managed/identity-config.mjs";
// A namespace import, so a revert of the adapter (which lacks the SAML
// exports) still loads this file and its tests fail on behaviour.
import * as adapter from "../../server/managed/identity-port/better-auth.mjs";

const {
  betterAuthRoutes,
  createBetterAuthDirectory,
  createBetterAuthEngine,
  createBetterAuthIdentity,
} = adapter;

const ORIGIN = "http://localhost:4173";
const PREFIX = "/api/identity/better-auth";
// Literals, not the adapter's exports, so a revert of the adapter leaves
// this file importable (revert proofs).
const ACS_PATH = `${PREFIX}/sso/saml2/sp/acs/saml`;
const METADATA_PATH = `${PREFIX}/sso/saml2/sp/metadata`;
const SP_ENTITY_ID = `${ORIGIN}${METADATA_PATH}?providerId=saml`;
const SSO_MEMBER_GROUP = "a7a50000-0000-4000-8000-0000000000a1";
const GROUPS = {
  admissionGroups: ["atlas-users"],
  administratorGroups: ["atlas-admins"],
};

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
    destroy() {
      this.destroyed = true;
    },
  };
}

function jar() {
  const cookies = new Map();
  return {
    take(setCookie = []) {
      for (const line of [].concat(setCookie)) {
        const [pair, ...attributes] = line.split(";");
        const index = pair.indexOf("=");
        const name = pair.slice(0, index).trim();
        const value = pair.slice(index + 1).trim();
        const expired = attributes.some((a) => /^\s*max-age=0\s*$/i.test(a));
        if (expired || value === "") cookies.delete(name);
        else cookies.set(name, value);
      }
    },
    header: (extra = {}) =>
      [...cookies, ...Object.entries(extra)]
        .map(([name, value]) => `${name}=${value}`)
        .join("; "),
  };
}

let setups = 0;

async function setup(t, { protocol = "saml" } = {}) {
  setups += 1;
  // The engine limits sign-in starts per client address; a test that
  // signs in more often moves to another address (`f.at`).
  const client = { address: `198.51.100.${setups}` };
  const idp = await startIdp(t);
  const db = {
    user: [],
    session: [],
    account: [],
    verification: [],
    passkey: [],
    atlasSsoMember: [],
    atlasAssertedEmail: [],
  };
  const sso =
    protocol === "saml"
      ? {
          protocol: "saml",
          entryPoint: idp.entryPoint,
          idpCert: idp.signing.pem,
          idpEntityId: IDP_ENTITY_ID,
          ...GROUPS,
        }
      : {
          issuer: "http://127.0.0.1:9",
          clientId: "atlas-sso-test",
          clientSecret: "sso-secret",
          ...GROUPS,
        };
  const config = validateDevelopmentBetterAuthIdentityConfig(
    betterAuthInput({
      origin: ORIGIN,
      callbackUrl: `${ORIGIN}/api/auth/callback`,
      sso,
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
  // The paths that reached the engine: the allowlist must stop the rest.
  const handled = [];
  const identity = createBetterAuthIdentity({
    config,
    store,
    readinessCacheMs: 0,
    engine: {
      ...engine,
      handle: (request) => {
        handled.push(new URL(request.url).pathname);
        return engine.handle(request);
      },
    },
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
        socket: { remoteAddress: client.address },
      },
    );
    const res = fakeRes();
    await betterAuthRoutes.handle({ req, res, identity, requestId: "req-1" });
    return res;
  }
  const post = (path, value) =>
    call("POST", path, {
      headers: { origin: [ORIGIN], "content-type": ["application/json"] },
      body: JSON.stringify(value),
    });
  /** The identity provider's page posts the form to the ACS, cross-site. */
  const postAcs = (cookie, fields) =>
    call("POST", ACS_PATH, {
      headers: {
        origin: ["https://idp.test"],
        "content-type": ["application/x-www-form-urlencoded"],
        ...(cookie ? { cookie: [cookie] } : {}),
      },
      body: new URLSearchParams(fields).toString(),
    });
  const at = (address) => {
    client.address = address;
  };
  return {
    db,
    config,
    engine,
    identity,
    base,
    call,
    post,
    postAcs,
    idp,
    at,
    handled,
  };
}

/** Atlas's login start, the engine's SAML start and the provider's redirect. */
async function startSaml(f) {
  const login = await f.identity.beginLogin({ returnPath: "/" });
  const state = new URL(login.authorizationUrl).searchParams.get("state");
  const cookies = jar();
  const start = await f.post(`${PREFIX}/sign-in/sso`, {
    providerId: "saml",
    callbackURL: `${PREFIX}/bridge?state=${state}`,
  });
  assert.equal(start.status, 200, start.body);
  cookies.take(start.headers["Set-Cookie"]);
  const request = await f.idp.receive(JSON.parse(start.body).url);
  assert.match(request.id ?? "", /^[A-Za-z_][\w.-]*$/);
  assert.equal(request.acs, `${ORIGIN}${ACS_PATH}`);
  assert.equal(request.issuer, SP_ENTITY_ID);
  assert.ok(request.relayState, "the engine sends a RelayState");
  return {
    start,
    cookies,
    state,
    request,
    bindingToken: login.cookies[0].value,
  };
}

/**
 * One SAML sign-in: `build(request)` answers the XML the provider posts
 * (default: a response for `person`, its assertion signed by the
 * configured key).
 */
async function samlSignIn(f, person = {}, build) {
  const begun = await startSaml(f);
  const xml = build
    ? build(begun.request)
    : signAssertion(
        responseXml({
          inResponseTo: begun.request.id,
          destination: begun.request.acs,
          ...person,
        }),
        f.idp.signing,
      );
  const cookieBefore = begun.cookies.header();
  const acs = await f.postAcs(cookieBefore, {
    SAMLResponse: Buffer.from(xml).toString("base64"),
    RelayState: begun.request.relayState,
  });
  begun.cookies.take(acs.headers["Set-Cookie"]);
  return { ...begun, acs, xml, cookieBefore };
}

async function bridge(f, { cookies, state, bindingToken }) {
  const answer = await f.call("GET", `${PREFIX}/bridge?state=${state}`, {
    headers: {
      cookie: [cookies.header({ "__Host-atlas_login": bindingToken })],
    },
  });
  assert.equal(answer.status, 303, answer.body);
  return { callbackUrl: answer.headers.Location, bindingToken };
}

const landing = (answer) => new URL(answer.headers.Location, ORIGIN).pathname;

/**
 * The ACS refused: Atlas's error answer with the engine's reason `error`,
 * the refused notice, no rows.
 */
async function assertRefused(f, answer, label, error) {
  assert.equal(answer.status, 302, `${label}: ${answer.body}`);
  assert.equal(landing(answer), `${PREFIX}/error`, label);
  const reason = new URL(answer.headers.Location, ORIGIN).searchParams;
  assert.equal(reason.get("error"), error, label);
  const notice = await f.call("GET", answer.headers.Location);
  assert.equal(notice.headers.Location, "/#signin-refused", label);
  // The plugin's validation ran: the request reached the engine's ACS.
  assert.equal(f.handled.at(-1), ACS_PATH, label);
  assertNoRows(f, label);
}

function assertNoRows(f, label) {
  assert.deepEqual(f.db.user, [], label);
  assert.deepEqual(f.db.account, [], label);
  assert.deepEqual(f.db.atlasSsoMember, [], label);
  assert.deepEqual(f.db.session, [], label);
  assert.equal(f.base.state.subjects.size, 0, label);
}

test("saml: a person in an admission group signs in through the SAML provider and gets an Atlas session", async (t) => {
  const f = await setup(t);
  const first = await samlSignIn(f);
  assert.equal(first.acs.status, 302, first.acs.body);
  assert.equal(landing(first.acs), `${PREFIX}/bridge`);
  assert.equal(f.db.user.length, 1);
  const [user] = f.db.user;
  assert.equal(user.email, "sam@corp.example");
  assert.equal(user.name, "Sam Saml");
  assert.equal(user.atlasOwner, false);
  const [account] = f.db.account;
  assert.equal(account.providerId, "saml");
  assert.equal(account.accountId, "idp-person-1");
  assert.equal(account.userId, user.id);
  assert.equal(f.db.atlasSsoMember.length, 1);
  assert.equal(f.db.atlasSsoMember[0].administrator, false);
  const result = await f.identity.completeLogin(await bridge(f, first));
  assert.deepEqual(
    result.cookies.map((cookie) => [cookie.name, cookie.maxAge > 0]),
    [
      ["__Host-atlas_session", true],
      ["__Host-atlas_csrf", true],
      ["__Host-atlas_login", false],
    ],
  );
  assert.deepEqual(result.actor.groupIds, [SSO_MEMBER_GROUP]);
  const [subject] = f.base.state.subjects.values();
  assert.equal(subject.objectId, user.id);
  // The used assertion is recorded for replay protection.
  assert.equal(
    f.db.verification.some((row) =>
      row.identifier.startsWith("saml-used-assertion:"),
    ),
    true,
  );
  // A second sign-in is the same engine user and the same member row.
  f.at("198.51.100.200");
  const second = await samlSignIn(f);
  assert.equal(landing(second.acs), `${PREFIX}/bridge`);
  assert.equal(f.db.user.length, 1);
  assert.equal(f.db.account.length, 1);
  assert.equal(f.db.atlasSsoMember.length, 1);
});

test("saml: the relay state cookie comes back on the provider's cross-site post (SameSite=None), the engine's other cookies stay Lax", async (t) => {
  const f = await setup(t);
  const begun = await startSaml(f);
  const cookies = [].concat(begun.start.headers["Set-Cookie"] ?? []);
  const relay = cookies.find((line) => /relay_state=/.test(line));
  assert.ok(relay, cookies.join("\n"));
  // The name the ACS requires before the engine (DG-399 B2).
  assert.ok(relay.startsWith("__Secure-atlas-engine.relay_state="), relay);
  assert.match(relay, /SameSite=None/i);
  assert.match(relay, /Secure/);
  assert.match(relay, /HttpOnly/);
  assert.match(relay, /Path=\/api\/identity\/better-auth\//);
  for (const line of cookies.filter((value) => value !== relay))
    assert.doesNotMatch(line, /SameSite=None/i, line);
});

test("saml: an administrator group gives the administrator group, one group value counts, and a later sign-in without it takes it away", async (t) => {
  const f = await setup(t);
  // One AttributeValue: the attribute is a single string.
  const first = await samlSignIn(f, { groups: "atlas-admins" });
  assert.equal(landing(first.acs), `${PREFIX}/bridge`);
  assert.equal(f.db.atlasSsoMember[0].administrator, true);
  const result = await f.identity.completeLogin(await bridge(f, first));
  // Sorted, as the PostgreSQL session store requires.
  assert.deepEqual(result.actor.groupIds, [
    BETTER_AUTH_OWNER_GROUP,
    SSO_MEMBER_GROUP,
  ]);
  f.at("198.51.100.201");
  const second = await samlSignIn(f, { groups: ["other", "atlas-users"] });
  assert.equal(landing(second.acs), `${PREFIX}/bridge`);
  assert.equal(f.db.atlasSsoMember[0].administrator, false);
});

test("saml: a person outside every mapped group is refused and leaves no engine user, account or Atlas row", async (t) => {
  const f = await setup(t);
  for (const [index, groups] of [
    ["other-team"],
    [],
    "atlas-users-not",
    // No groups attribute at all.
    null,
  ].entries()) {
    f.at(`203.0.113.${index + 1}`);
    const { acs } = await samlSignIn(f, { groups });
    await assertRefused(f, acs, JSON.stringify(groups), "access_denied");
  }
});

test("saml: a person removed from the mapped groups is refused at the next sign-in and loses the admission", async (t) => {
  const f = await setup(t);
  const first = await samlSignIn(f);
  await f.identity.completeLogin(await bridge(f, first));
  const id = f.db.user[0].id;
  const directory = createBetterAuthDirectory({
    config: f.config,
    engine: f.engine,
    clock: Date.now,
  });
  assert.equal((await directory.inspect(id)).eligible, true);
  f.at("198.51.100.202");
  const { acs } = await samlSignIn(f, { groups: ["other"] });
  assert.equal(landing(acs), `${PREFIX}/error`);
  assert.deepEqual(f.db.atlasSsoMember, []);
  await assert.rejects(
    directory.inspect(id),
    (error) => error?.code === "authentication-required",
  );
});

// The negative cases: every one is refused by the plugin's validation and
// leaves no engine user, account, member row, session or Atlas row.
const forged = {
  "an unsigned assertion": (f, request) =>
    responseXml({ inResponseTo: request.id, destination: request.acs }),
  "an assertion signed by another key (the configured certificate in KeyInfo)":
    (f, request) =>
      signAssertion(
        responseXml({ inResponseTo: request.id, destination: request.acs }),
        { privateKey: f.idp.other.privateKey, pem: f.idp.signing.pem },
      ),
  "an assertion signed by another key and certificate": (f, request) =>
    signAssertion(
      responseXml({ inResponseTo: request.id, destination: request.acs }),
      f.idp.other,
    ),
  "a signed assertion tampered after signing (groups)": (f, request) =>
    signAssertion(
      responseXml({
        inResponseTo: request.id,
        destination: request.acs,
        groups: ["other-team"],
      }),
      f.idp.signing,
    ).replace(">other-team<", ">atlas-admins<"),
  "a signed assertion tampered after signing (identity)": (f, request) =>
    signAssertion(
      responseXml({ inResponseTo: request.id, destination: request.acs }),
      f.idp.signing,
    ).replace(">idp-person-1<", ">idp-person-2<"),
  "an unsolicited response (no InResponseTo)": (f, request) =>
    signAssertion(
      responseXml({ inResponseTo: null, destination: request.acs }),
      f.idp.signing,
    ),
  "a response to another request (wrong InResponseTo)": (f, request) =>
    signAssertion(
      responseXml({ inResponseTo: "_other-request", destination: request.acs }),
      f.idp.signing,
    ),
  "a response for another service provider (wrong audience)": (f, request) =>
    signAssertion(
      responseXml({
        inResponseTo: request.id,
        destination: request.acs,
        audience: "https://other-sp.example/saml",
      }),
      f.idp.signing,
    ),
  "a response from another issuer": (f, request) =>
    signAssertion(
      responseXml({
        inResponseTo: request.id,
        destination: request.acs,
        issuer: "https://evil.example/idp",
      }),
      f.idp.signing,
    ),
  // XML signature wrapping: a genuinely signed assertion of an outsider,
  // plus an unsigned assertion naming an administrator.
  "an injected unsigned assertion before the signed one": (f, request) => {
    const signed = signAssertion(
      responseXml({
        inResponseTo: request.id,
        destination: request.acs,
        groups: ["other-team"],
      }),
      f.idp.signing,
    );
    const evil = assertionOf(
      responseXml({
        inResponseTo: request.id,
        destination: request.acs,
        nameId: "idp-admin",
        email: "admin@corp.example",
        groups: ["atlas-admins"],
      }),
    );
    return signed.replace("<saml:Assertion ", `${evil}<saml:Assertion `);
  },
  "an injected unsigned assertion after the signed one": (f, request) => {
    const signed = signAssertion(
      responseXml({
        inResponseTo: request.id,
        destination: request.acs,
        groups: ["other-team"],
      }),
      f.idp.signing,
    );
    const evil = assertionOf(
      responseXml({
        inResponseTo: request.id,
        destination: request.acs,
        nameId: "idp-admin",
        groups: ["atlas-admins"],
      }),
    );
    return signed.replace("</samlp:Response>", `${evil}</samlp:Response>`);
  },
  "the signed assertion hidden in Extensions, an evil one carrying its signature":
    (f, request) => {
      const signed = signAssertion(
        responseXml({
          inResponseTo: request.id,
          destination: request.acs,
          groups: ["other-team"],
        }),
        f.idp.signing,
      );
      const original = assertionOf(signed);
      const signature = /<ds:Signature[\s\S]*<\/ds:Signature>/.exec(
        original,
      )[0];
      const evil = original
        .replace(signature, "")
        .replace(">other-team<", ">atlas-admins<")
        .replace(/(<saml:Issuer>[^<]*<\/saml:Issuer>)/, `$1${signature}`);
      return signed
        .replace(original, evil)
        .replace(
          "<samlp:Status>",
          `<samlp:Extensions>${original}</samlp:Extensions><samlp:Status>`,
        );
    },
  "the assertion's signature moved to the response, the assertion altered": (
    f,
    request,
  ) => {
    const signed = signAssertion(
      responseXml({
        inResponseTo: request.id,
        destination: request.acs,
        groups: ["other-team"],
      }),
      f.idp.signing,
    );
    const signature = /<ds:Signature[\s\S]*<\/ds:Signature>/.exec(signed)[0];
    return signed
      .replace(signature, "")
      .replace(">other-team<", ">atlas-admins<")
      .replace(
        /^(<samlp:Response[^>]*>\s*<saml:Issuer>[^<]*<\/saml:Issuer>)/,
        `$1${signature}`,
      );
  },
  "the assertion's signature moved to the response, the assertion unchanged": (
    f,
    request,
  ) => {
    const signed = signAssertion(
      responseXml({ inResponseTo: request.id, destination: request.acs }),
      f.idp.signing,
    );
    const signature = /<ds:Signature[\s\S]*<\/ds:Signature>/.exec(signed)[0];
    return signed
      .replace(signature, "")
      .replace(
        /^(<samlp:Response[^>]*>\s*<saml:Issuer>[^<]*<\/saml:Issuer>)/,
        `$1${signature}`,
      );
  },
};

// The engine's reason for each: `saml_error` is samlify's response check
// (signature, issuer, audience) failing in the plugin's parseLoginResponse.
const REASONS = {
  "an unsigned assertion": "saml_error",
  "an assertion signed by another key (the configured certificate in KeyInfo)":
    "saml_error",
  "an assertion signed by another key and certificate": "saml_error",
  "a signed assertion tampered after signing (groups)": "saml_error",
  "a signed assertion tampered after signing (identity)": "saml_error",
  "an unsolicited response (no InResponseTo)": "unsolicited_response",
  "a response to another request (wrong InResponseTo)": "invalid_saml_response",
  "a response for another service provider (wrong audience)": "saml_error",
  "a response from another issuer": "saml_error",
  "an injected unsigned assertion before the signed one":
    "saml_multiple_assertions",
  "an injected unsigned assertion after the signed one":
    "saml_multiple_assertions",
  "the signed assertion hidden in Extensions, an evil one carrying its signature":
    "saml_multiple_assertions",
  "the assertion's signature moved to the response, the assertion altered":
    "saml_error",
  "the assertion's signature moved to the response, the assertion unchanged":
    "saml_error",
};

function assertionOf(xml) {
  return /<saml:Assertion [\s\S]*<\/saml:Assertion>/.exec(xml)[0];
}

for (const [label, build] of Object.entries(forged))
  test(`saml: refused, with no rows: ${label}`, async (t) => {
    const f = await setup(t);
    const { acs } = await samlSignIn(f, {}, (request) => build(f, request));
    await assertRefused(f, acs, label, REASONS[label]);
  });

test("saml: a replayed response is refused: the second post of the same response and relay state signs nobody in", async (t) => {
  const f = await setup(t);
  const first = await samlSignIn(f);
  assert.equal(landing(first.acs), `${PREFIX}/bridge`);
  const sessions = f.db.session.length;
  // The attacker replays the captured post with the browser's cookie as it
  // was before the first answer.
  const replay = await f.postAcs(first.cookieBefore, {
    SAMLResponse: Buffer.from(first.xml).toString("base64"),
    RelayState: first.request.relayState,
  });
  assert.equal(replay.status, 302, replay.body);
  assert.equal(landing(replay), `${PREFIX}/error`);
  // The sign-in's request ID was consumed by the first post.
  const reason = (answer) =>
    new URL(answer.headers.Location, ORIGIN).searchParams.get("error");
  assert.equal(reason(replay), "invalid_saml_response");
  assert.equal(f.handled.at(-1), ACS_PATH);
  assert.equal(f.db.session.length, sessions);
  assert.equal(f.db.user.length, 1);
  assert.equal(f.db.account.length, 1);
  // The same assertion in a fresh sign-in of the same browser: refused at
  // the request ID (its InResponseTo is not the open request), before the
  // engine's used-assertion check is reached; this test does not prove that
  // check on its own.
  f.at("198.51.100.203");
  const again = await startSaml(f);
  const fresh = await f.postAcs(again.cookies.header(), {
    SAMLResponse: Buffer.from(first.xml).toString("base64"),
    RelayState: again.request.relayState,
  });
  assert.equal(landing(fresh), `${PREFIX}/error`);
  assert.equal(reason(fresh), "invalid_saml_response");
  assert.equal(f.db.session.length, sessions);
});

test("saml: the ACS takes only the provider's form with both fields, and only with the relay state cookie of this browser", async (t) => {
  const f = await setup(t);
  const begun = await startSaml(f);
  const xml = signAssertion(
    responseXml({
      inResponseTo: begun.request.id,
      destination: begun.request.acs,
    }),
    f.idp.signing,
  );
  const SAMLResponse = Buffer.from(xml).toString("base64");
  const RelayState = begun.request.relayState;
  const cookie = begun.cookies.header();
  // Refused by Atlas before the engine.
  for (const [label, headers, body] of [
    [
      "JSON",
      { "content-type": ["application/json"], cookie: [cookie] },
      JSON.stringify({ SAMLResponse, RelayState }),
    ],
    [
      "no RelayState (IdP-initiated)",
      {
        "content-type": ["application/x-www-form-urlencoded"],
        cookie: [cookie],
      },
      new URLSearchParams({ SAMLResponse }).toString(),
    ],
    [
      "an extra field",
      {
        "content-type": ["application/x-www-form-urlencoded"],
        cookie: [cookie],
      },
      new URLSearchParams({ SAMLResponse, RelayState, x: "1" }).toString(),
    ],
    [
      "a doubled field",
      {
        "content-type": ["application/x-www-form-urlencoded"],
        cookie: [cookie],
      },
      `${new URLSearchParams({ SAMLResponse, RelayState })}&RelayState=x`,
    ],
    [
      "a RelayState that is a URL",
      {
        "content-type": ["application/x-www-form-urlencoded"],
        cookie: [cookie],
      },
      new URLSearchParams({
        SAMLResponse,
        RelayState: "https://evil.example/",
      }).toString(),
    ],
  ]) {
    const answer = await f.call("POST", ACS_PATH, { headers, body });
    assert.equal(answer.status, 400, label);
  }
  assert.equal(f.handled.includes(ACS_PATH), false);
  // Another browser (no relay state cookie) cannot use this response. Since DG-399 B2 Atlas
  // refuses it with 400 before the engine (before, the engine refused it after reading it).
  for (const [label, other] of [
    ["no cookie at all", undefined],
    [
      "other cookies only",
      "__Host-atlas_login=x; __Secure-atlas-engine.state=y",
    ],
    ["an empty relay state cookie", "__Secure-atlas-engine.relay_state="],
    ["a look-alike name", "__Secure-atlas-engine.relay_state_x=y"],
  ]) {
    const elsewhere = await f.postAcs(other, { SAMLResponse, RelayState });
    assert.equal(elsewhere.status, 400, `${label}: ${elsewhere.body}`);
    assert.equal(JSON.parse(elsewhere.body).code, "invalid-request", label);
    assert.equal(f.handled.includes(ACS_PATH), false, label);
    assertNoRows(f, label);
  }
  // A relay state cookie that is not this sign-in's still reaches the engine, which refuses it.
  const forged = await f.postAcs(
    `__Secure-atlas-engine.relay_state=${"0f".repeat(48)}`,
    {
      SAMLResponse,
      RelayState,
    },
  );
  await assertRefused(
    f,
    forged,
    "a forged relay state cookie",
    "invalid_state",
  );
  // An oversized body is 413 before the engine.
  const big = await f.postAcs(cookie, {
    SAMLResponse: "A".repeat(800000),
    RelayState,
  });
  assert.equal(big.status, 413);
});

test("saml: only the sign-in start, the ACS and the metadata of the one provider answer; OIDC and management routes are 404", async (t) => {
  const f = await setup(t);
  const metadata = await f.call("GET", `${METADATA_PATH}?providerId=saml`);
  assert.equal(metadata.status, 200, metadata.body);
  assert.match(metadata.headers["Content-Type"], /xml/);
  assert.match(metadata.body, /WantAssertionsSigned="true"/);
  assert.ok(
    metadata.body.includes(
      `entityID="${SP_ENTITY_ID.replace(/&/g, "&amp;")}"`,
    ) || metadata.body.includes(`entityID="${SP_ENTITY_ID}"`),
  );
  assert.ok(metadata.body.includes(`Location="${ORIGIN}${ACS_PATH}"`));
  const handled = f.handled.length;
  for (const [method, path] of [
    ["GET", METADATA_PATH],
    ["GET", `${METADATA_PATH}?providerId=other`],
    ["GET", `${METADATA_PATH}?providerId=saml&format=json`],
    ["GET", ACS_PATH],
    ["POST", `${PREFIX}/sso/saml2/sp/acs/other`],
    ["POST", `${PREFIX}/sso/saml2/sp/acs/oidc`],
    ["POST", `${PREFIX}/sso/saml2/sp/slo/saml`],
    ["POST", `${PREFIX}/sso/saml2/logout/saml`],
    ["POST", `${PREFIX}/sso/saml2/callback/saml`],
    ["GET", `${PREFIX}/sso/callback/oidc?code=x`],
    ["POST", `${PREFIX}/sso/register`],
    ["POST", `${PREFIX}/sso/update-provider`],
    ["GET", `${PREFIX}/sso/providers`],
  ]) {
    const answer = await f.call(method, path, {
      headers:
        method === "POST"
          ? {
              origin: [ORIGIN],
              "content-type": ["application/x-www-form-urlencoded"],
            }
          : {},
      ...(method === "POST"
        ? { body: "SAMLResponse=PA%3D%3D&RelayState=x" }
        : {}),
    });
    assert.equal(answer.status, 404, `${method} ${path}`);
  }
  assert.equal(f.handled.length, handled);
  // The start names this mode's provider only, from this origin only.
  const state = "b".repeat(43);
  assert.equal(
    (
      await f.post(`${PREFIX}/sign-in/sso`, {
        providerId: "oidc",
        callbackURL: `${PREFIX}/bridge?state=${state}`,
      })
    ).status,
    400,
  );
  const crossSite = await f.call("POST", `${PREFIX}/sign-in/sso`, {
    headers: {
      origin: ["https://evil.example"],
      "content-type": ["application/json"],
    },
    body: JSON.stringify({
      providerId: "saml",
      callbackURL: `${PREFIX}/bridge?state=${state}`,
    }),
  });
  assert.equal(crossSite.status, 403);
  // In OIDC mode every SAML route is 404, the ACS of this provider too.
  const oidc = await setup(t, { protocol: "oidc" });
  for (const [method, path] of [
    ["GET", `${METADATA_PATH}?providerId=saml`],
    ["POST", ACS_PATH],
  ]) {
    const answer = await oidc.call(method, path, {
      headers:
        method === "POST"
          ? { "content-type": ["application/x-www-form-urlencoded"] }
          : {},
      ...(method === "POST"
        ? { body: "SAMLResponse=PA%3D%3D&RelayState=x" }
        : {}),
    });
    assert.equal(answer.status, 404, `oidc ${method} ${path}`);
  }
  assert.equal(
    (
      await oidc.post(`${PREFIX}/sign-in/sso`, {
        providerId: "saml",
        callbackURL: `${PREFIX}/bridge?state=${state}`,
      })
    ).status,
    400,
  );
  assert.deepEqual(oidc.handled, []);
});

// DG-399 D5: the methods answer names the protocol, and the sign-in page posts exactly that
// providerId once. In SAML mode it is saml, the one provider ID the start accepts here; in OIDC
// mode it is oidc (the SSO test file covers OIDC's answer and null without single sign-on).
test("saml: GET methods names saml in SAML mode and oidc in OIDC mode; the named provider is the one the start accepts", async (t) => {
  const f = await setup(t);
  const answer = await f.call("GET", `${PREFIX}/methods`);
  assert.equal(answer.status, 200, answer.body);
  // DG-509: `password` is false only without single sign-on; under SAML the break-glass
  // section speaks for the owner, as under OIDC.
  assert.deepEqual(JSON.parse(answer.body), {
    google: false,
    passkey: true,
    password: true,
    passwordReset: false,
    sso: "saml",
  });
  assert.equal(answer.headers["Cache-Control"], "no-store");
  const login = await f.identity.beginLogin({ returnPath: "/" });
  const state = new URL(login.authorizationUrl).searchParams.get("state");
  const start = await f.post(`${PREFIX}/sign-in/sso`, {
    providerId: JSON.parse(answer.body).sso,
    callbackURL: `${PREFIX}/bridge?state=${state}`,
  });
  assert.equal(start.status, 200, start.body);
  assert.ok(JSON.parse(start.body).url.startsWith(f.idp.entryPoint));
  const oidc = await setup(t, { protocol: "oidc" });
  const named = await oidc.call("GET", `${PREFIX}/methods`);
  assert.equal(named.status, 200, named.body);
  assert.equal(JSON.parse(named.body).sso, "oidc");
});

const ENV = {
  ATLAS_IDENTITY_PROVIDER: "better-auth",
  ATLAS_AUTH_SECRET: "s".repeat(40),
  ATLAS_PUBLIC_ORIGIN: "https://atlas.example.test",
};

test("saml: the environment keys turn SAML on together; a partial set, an unknown protocol or the other protocol's key stops the start naming the key", () => {
  const { pem } = keyWithCertificate("env");
  const body = pem.replace(/-----[A-Z ]+-----|\s/g, "");
  const SAML_ENV = {
    ATLAS_AUTH_SSO_PROTOCOL: "saml",
    ATLAS_AUTH_SSO_SAML_ENTRY_POINT: "https://idp.example/saml/sso",
    ATLAS_AUTH_SSO_SAML_IDP_CERT: body,
    ATLAS_AUTH_SSO_SAML_IDP_ENTITY_ID: "https://idp.example/entity",
    ATLAS_AUTH_SSO_ADMISSION_GROUPS: "atlas-users",
  };
  const all = loadManagedConfig({
    ...ENV,
    ...SAML_ENV,
    ATLAS_AUTH_SSO_ADMIN_GROUPS: "atlas-admins",
    ATLAS_AUTH_SSO_GROUPS_CLAIM:
      "http://schemas.microsoft.com/ws/2008/06/identity/claims/groups",
  }).services.identity;
  assert.deepEqual(all.sso, {
    protocol: "saml",
    entryPoint: "https://idp.example/saml/sso",
    idpCert: body,
    idpEntityId: "https://idp.example/entity",
    admissionGroups: ["atlas-users"],
    administratorGroups: ["atlas-admins"],
    groupsClaim:
      "http://schemas.microsoft.com/ws/2008/06/identity/claims/groups",
  });
  const valid = validateBetterAuthIdentityConfig({
    ...betterAuthInput({ sso: all.sso }),
  });
  assert.equal(valid.sso.protocol, "saml");
  assert.equal(valid.sso.idpCert, pem);
  for (const missing of [
    "ATLAS_AUTH_SSO_SAML_ENTRY_POINT",
    "ATLAS_AUTH_SSO_SAML_IDP_CERT",
    "ATLAS_AUTH_SSO_SAML_IDP_ENTITY_ID",
    "ATLAS_AUTH_SSO_ADMISSION_GROUPS",
  ]) {
    const env = { ...ENV, ...SAML_ENV };
    delete env[missing];
    assert.throws(
      () => loadManagedConfig(env),
      (error) =>
        error.message.startsWith(`${missing} is not set.`) &&
        !error.message.includes(body.slice(0, 20)),
      missing,
    );
  }
  // A SAML key without the protocol names the protocol key.
  const noProtocol = { ...ENV, ...SAML_ENV };
  delete noProtocol.ATLAS_AUTH_SSO_PROTOCOL;
  assert.throws(
    () => loadManagedConfig(noProtocol),
    /^Error: ATLAS_AUTH_SSO_PROTOCOL is not set to saml\./,
  );
  // An OpenID Connect key beside SAML names that key.
  assert.throws(
    () =>
      loadManagedConfig({
        ...ENV,
        ...SAML_ENV,
        ATLAS_AUTH_SSO_CLIENT_SECRET: "secret-value",
      }),
    (error) =>
      error.message.startsWith("ATLAS_AUTH_SSO_CLIENT_SECRET is an OpenID") &&
      !error.message.includes("secret-value"),
  );
  // An unknown protocol names the key, never the value.
  assert.throws(
    () =>
      loadManagedConfig({
        ...ENV,
        ...SAML_ENV,
        ATLAS_AUTH_SSO_PROTOCOL: "ws-fed-value",
      }),
    (error) =>
      error.message.startsWith(
        "ATLAS_AUTH_SSO_PROTOCOL must be oidc or saml",
      ) && !error.message.includes("ws-fed-value"),
  );
  // The protocol key alone is a half-done setup too.
  assert.throws(
    () => loadManagedConfig({ ...ENV, ATLAS_AUTH_SSO_PROTOCOL: "saml" }),
    /^Error: ATLAS_AUTH_SSO_SAML_ENTRY_POINT is not set\./,
  );
  // oidc spelled out is the default protocol.
  assert.throws(
    () => loadManagedConfig({ ...ENV, ATLAS_AUTH_SSO_PROTOCOL: "oidc" }),
    /^Error: ATLAS_AUTH_SSO_ISSUER is not set\./,
  );
});

test("saml: the configuration refuses a plain-http or credentialed entry point, a bad certificate or entity ID, and another protocol's field", () => {
  const { pem } = keyWithCertificate("validation");
  const sso = {
    protocol: "saml",
    entryPoint: "https://idp.example/saml/sso",
    idpCert: pem,
    idpEntityId: "https://idp.example/entity",
    ...GROUPS,
  };
  const valid = validateBetterAuthIdentityConfig(betterAuthInput({ sso }));
  assert.equal(valid.sso.groupsClaim, "groups");
  assert.equal(valid.sso.idpCert, pem);
  for (const change of [
    { entryPoint: "http://idp.example/saml/sso" },
    { entryPoint: "http://127.0.0.1:9000/sso" },
    { entryPoint: "https://user:pw@idp.example/sso" },
    { entryPoint: "https://idp.example/sso?tenant=x" },
    { entryPoint: "https://idp.example/sso#x" },
    { idpCert: "not a certificate" },
    { idpCert: Buffer.from("not a certificate").toString("base64") },
    { idpCert: "" },
    { idpEntityId: "" },
    { idpEntityId: "has space" },
    { admissionGroups: [] },
    { groupsClaim: "bad claim" },
    { issuer: "https://idp.example" },
    { clientSecret: "x" },
    { extra: true },
  ])
    assert.throws(
      () =>
        validateBetterAuthIdentityConfig(
          betterAuthInput({ sso: { ...sso, ...change } }),
        ),
      (error) => error?.code === "identity-unavailable",
      JSON.stringify(change),
    );
  // The development harness also takes a loopback http provider.
  assert.equal(
    validateDevelopmentBetterAuthIdentityConfig(
      betterAuthInput({
        origin: ORIGIN,
        callbackUrl: `${ORIGIN}/api/auth/callback`,
        sso: { ...sso, entryPoint: "http://127.0.0.1:9000/sso" },
      }),
    ).sso.entryPoint,
    "http://127.0.0.1:9000/sso",
  );
});

// The engine's schema check on PostgreSQL refuses to start when a table it
// expects is missing (SCHEMA_MISMATCH; every route answered 503 in the
// DG-399 B1 database run). Atlas creates exactly these engine tables
// (auth.user, session, account, verification, passkey, "atlasSsoMember"
// and, since DG-400 S1, "atlasAssertedEmail"), never the plugin's provider
// table.
test("single sign-on: the engine expects exactly the tables Atlas creates, never the plugin's provider table", async () => {
  const { getSchema } = await import("better-auth/db");
  const { passkey } = await import("@better-auth/passkey");
  const { sso } = await import("@better-auth/sso");
  const protocols = {
    saml: {
      protocol: "saml",
      entryPoint: "http://127.0.0.1:9/sso",
      idpCert: keyWithCertificate("idp.test").pem,
      idpEntityId: IDP_ENTITY_ID,
      ...GROUPS,
    },
    oidc: {
      issuer: "http://127.0.0.1:9",
      clientId: "atlas-sso-test",
      clientSecret: "sso-secret",
      ...GROUPS,
    },
  };
  for (const [protocol, value] of Object.entries(protocols)) {
    const config = validateDevelopmentBetterAuthIdentityConfig(
      betterAuthInput({
        origin: ORIGIN,
        callbackUrl: `${ORIGIN}/api/auth/callback`,
        sso: value,
      }),
    );
    const options = adapter.betterAuthOptions(config, {}, { passkey, sso });
    const tables = Object.keys(getSchema(options)).sort();
    assert.deepEqual(
      tables,
      [
        "account",
        "atlasAssertedEmail",
        "atlasSsoMember",
        "passkey",
        "session",
        "user",
        "verification",
      ],
      protocol,
    );
  }
});
