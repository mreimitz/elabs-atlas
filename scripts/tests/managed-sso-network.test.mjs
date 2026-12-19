// DG-521 milestone 5: the sign-in engine's single sign-on requests go
// through the address-guarded network (server/managed/sso-network.mjs).
//
// The real engine (better-auth and @better-auth/sso, pinned) over its
// in-memory database runs a whole OIDC sign-in against the test provider of
// helpers/oidc-provider.mjs. The provider is advertised as
// https://idp.example.test; the guarded network's seams resolve that name
// (`resolve`) and carry the pinned connection to the provider on 127.0.0.1
// (`request`), recording the address each connection was pinned to. So the
// four requests the plugin makes from the server (discovery, token, keys,
// user info) are seen where guardedFetch sends them, and a refused address
// never reaches the provider.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer, request as httpRequest } from "node:http";
import { memoryAdapter } from "better-auth/adapters/memory";
import { startOidcProvider } from "./helpers/oidc-provider.mjs";
import { betterAuthInput } from "./helpers/better-auth-fake.mjs";
import {
  validateBetterAuthIdentityConfig,
  validateDevelopmentBetterAuthIdentityConfig,
} from "../../server/managed/identity-config.mjs";
import {
  createBetterAuthEngine,
  ENGINE_CLIENT_ADDRESS_HEADER,
} from "../../server/managed/identity-port/better-auth.mjs";
// A namespace import, so the reverted tree (without the module) still
// loads this file and its tests fail on behaviour (revert proofs).
const network = await import("../../server/managed/sso-network.mjs").catch(
  () => ({}),
);

const PREFIX = "/api/identity/better-auth";
const CALLBACK = `${PREFIX}/sso/callback/oidc`;
const ISSUER = "https://idp.example.test";
const CLIENT = { clientId: "atlas-sso-test", clientSecret: "sso-secret" };
const GROUPS = { admissionGroups: ["atlas-users"], administratorGroups: [] };
// A public address (the documentation ranges are refused).
const PUBLIC = [{ address: "93.184.215.14", family: 4 }];
let clients = 0;
const WRAPPER = Symbol.for("atlas.sso-network.fetch");
const PLAIN_FETCH = globalThis.fetch;

const person = {
  sub: "idp-sub-1",
  email: "sam@corp.example",
  name: "Sam Single",
  groups: ["atlas-users"],
};

/** The address a pinned `lookup` answers (pinnedLookup calls back at once). */
function pinnedTo(lookup) {
  let answer = null;
  lookup?.("ignored.example", {}, (error, address) => {
    answer = error ? null : address;
  });
  return answer;
}

/**
 * The engine with OIDC single sign-on at ISSUER. `answers(host, n)` is the
 * name resolution (n counts the lookups), `privateNetworks` the policy;
 * `development` validates the settings as the development harness does
 * (http://localhost origin), else as production does.
 */
async function signInRig(
  t,
  {
    answers = () => PUBLIC,
    privateNetworks = "allow",
    development = false,
    issuer = ISSUER,
    userinfo = true,
  } = {},
) {
  const provider = await startOidcProvider(t, CLIENT, {
    advertise: issuer.startsWith("https:") ? issuer : null,
    userinfo,
  });
  const origin = development
    ? "http://localhost:4173"
    : "https://atlas.example.test";
  const sso = {
    issuer: issuer.startsWith("https:") ? issuer : provider.issuer,
    ...CLIENT,
    ...GROUPS,
  };
  const input = betterAuthInput({
    origin,
    callbackUrl: `${origin}/api/auth/callback`,
    sso,
  });
  const config = development
    ? validateDevelopmentBetterAuthIdentityConfig(input)
    : validateBetterAuthIdentityConfig(input);
  const db = {
    user: [],
    session: [],
    account: [],
    verification: [],
    passkey: [],
    atlasSsoMember: [],
    atlasAssertedEmail: [],
  };
  const lookups = [];
  const sent = [];
  const carry = (options, callback) => {
    sent.push({
      path: options.path.split("?")[0],
      method: options.method,
      pinned: pinnedTo(options.lookup),
      servername: options.servername ?? null,
    });
    return httpRequest(
      {
        ...options,
        protocol: "http:",
        hostname: "127.0.0.1",
        port: provider.port,
        lookup: undefined,
        servername: undefined,
      },
      callback,
    );
  };
  const engine = createBetterAuthEngine({
    config,
    load: { adapter: async () => memoryAdapter(db) },
    admission: { admit: async () => false },
    breakGlass: { record: async () => {} },
    privateNetworks,
    ssoNetwork: {
      resolve: async (host) => {
        lookups.push(host);
        return answers(host, lookups.length);
      },
      request: { "https:": carry, "http:": carry },
    },
  });
  t.after(() => engine.close());
  // Its own rate-limit bucket per rig (the engine limits per client address).
  const client = `192.0.2.${++clients}`;
  const cookies = new Map();
  const take = (answer) => {
    for (const line of answer.headers.getSetCookie()) {
      const [pair] = line.split(";");
      const at = pair.indexOf("=");
      const value = pair.slice(at + 1);
      if (value) cookies.set(pair.slice(0, at), value);
      else cookies.delete(pair.slice(0, at));
    }
  };
  const cookie = () =>
    [...cookies].map(([name, value]) => `${name}=${value}`).join("; ");
  async function start() {
    const answer = await engine.handle(
      new Request(`${origin}${PREFIX}/sign-in/sso`, {
        method: "POST",
        headers: {
          origin,
          "content-type": "application/json",
          [ENGINE_CLIENT_ADDRESS_HEADER]: client,
        },
        body: JSON.stringify({
          providerId: "oidc",
          callbackURL: `${PREFIX}/bridge?state=s1`,
        }),
      }),
    );
    take(answer);
    return answer;
  }
  async function callback(granted) {
    const answer = await engine.handle(
      new Request(
        `${origin}${CALLBACK}?code=${granted.code}&state=${granted.state}`,
        {
          headers: { cookie: cookie(), [ENGINE_CLIENT_ADDRESS_HEADER]: client },
        },
      ),
    );
    take(answer);
    return answer;
  }
  /** A whole sign-in: start, the provider's consent, the callback. */
  async function signIn() {
    const begun = await start();
    if (begun.status !== 200) return { begun, done: null };
    const { url } = await begun.json();
    const done = await callback(provider.authorize(url, person));
    return { begun, done };
  }
  return { provider, db, lookups, sent, signIn, origin };
}

const landing = (answer) =>
  new URL(answer.headers.get("location"), "https://x.example").pathname;
const errorOf = (answer) =>
  new URL(answer.headers.get("location"), "https://x.example").searchParams.get(
    "error",
  );

test("sso network: discovery, token, keys and user info each go through the guarded network, pinned to the checked address", async (t) => {
  const rig = await signInRig(t);
  const { begun, done } = await rig.signIn();
  assert.equal(begun.status, 200);
  assert.equal(done.status, 302);
  assert.equal(landing(done), `${PREFIX}/bridge`, "the sign-in completed");
  assert.ok(
    done.headers.getSetCookie().some((line) => /session_token=[^;]/.test(line)),
    "a session cookie",
  );
  assert.equal(rig.db.user.length, 1);
  assert.deepEqual(
    rig.sent.map((one) => `${one.method} ${one.path}`),
    [
      "GET /.well-known/openid-configuration",
      "GET /.well-known/openid-configuration",
      "POST /token",
      "GET /jwks",
      "GET /userinfo",
    ],
  );
  for (const one of rig.sent) {
    assert.equal(one.pinned, "93.184.215.14", one.path);
    assert.equal(one.servername, "idp.example.test", one.path);
  }
  // Every request resolved the name itself: one lookup per connection.
  assert.equal(rig.lookups.length, rig.sent.length);
  assert.ok(rig.lookups.every((host) => host === "idp.example.test"));
  assert.equal(rig.provider.seen.userinfo, 1);
});

test("sso network: a refused provider address fails the sign-in start closed; nothing reaches the provider", async (t) => {
  for (const [label, answers, privateNetworks] of [
    ["metadata", () => [{ address: "169.254.169.254", family: 4 }], "allow"],
    ["private, denied", () => [{ address: "10.0.0.5", family: 4 }], "deny"],
    ["loopback in production", () => [{ address: "127.0.0.1", family: 4 }]],
  ]) {
    const rig = await signInRig(t, { answers, privateNetworks });
    const { begun } = await rig.signIn();
    assert.notEqual(begun.status, 200, label);
    assert.deepEqual(rig.sent, [], label);
    assert.equal(rig.provider.seen.discovery, 0, label);
    // The guard resolved the name and refused it (not a failed lookup).
    assert.deepEqual(rig.lookups, ["idp.example.test"], label);
    assert.equal(rig.db.user.length, 0, label);
  }
});

test("sso network: a refusal at each callback request fails the sign-in closed, no fallback to the plain network", async (t) => {
  // A whole sign-in makes five requests, one lookup each: discovery at the
  // start, then at the callback discovery, token, keys and user info. The
  // lookup numbered `at` resolves to a refused address.
  const METADATA = [{ address: "169.254.169.254", family: 4 }];
  // The fetch the wrapper replaces is a spy: a fallback would reach it.
  const plain = [];
  globalThis.fetch = async (input) => {
    plain.push(String(input));
    throw new TypeError("plain fetch");
  };
  t.after(() => {
    globalThis.fetch = PLAIN_FETCH;
  });
  const paths = [
    "/.well-known/openid-configuration",
    "/.well-known/openid-configuration",
    "/token",
    "/jwks",
    "/userinfo",
  ];
  for (const [at, error] of [
    [2, "discovery_failed"],
    [3, "invalid_provider"],
    [4, "invalid_provider"],
    // The plugin rethrows a user-info failure: the engine's 500, as for any
    // user-info network failure, with no session.
    [5, null],
  ]) {
    const rig = await signInRig(t, {
      answers: (_host, n) => (n === at ? METADATA : PUBLIC),
    });
    const { begun, done } = await rig.signIn();
    assert.equal(begun.status, 200, `at ${at}`);
    if (error) {
      assert.equal(done.status, 302, `at ${at}`);
      assert.equal(landing(done), `${PREFIX}/error`, `at ${at}`);
      assert.equal(errorOf(done), error, `at ${at}`);
    } else assert.equal(done.status, 500, `at ${at}`);
    // No session cookie (the engine may clear its state cookie).
    assert.ok(
      done.headers
        .getSetCookie()
        .every((line) => !/session_token=[^;]/.test(line)),
      `at ${at}`,
    );
    // Nothing went out after the refusal, over any network.
    assert.deepEqual(
      rig.sent.map((one) => one.path),
      paths.slice(0, at - 1),
      `at ${at}`,
    );
    assert.equal(rig.lookups.length, at, `at ${at}`);
    assert.equal(rig.db.user.length, 0, `at ${at}`);
    assert.equal(rig.db.session.length, 0, `at ${at}`);
  }
  assert.deepEqual(plain, [], "never the plain fetch");
});

test("sso network: loopback is reached only with the development harness's settings", async (t) => {
  // The development harness's stand-in provider listens on 127.0.0.1.
  const rig = await signInRig(t, { development: true, issuer: "http:" });
  const { done } = await rig.signIn();
  assert.equal(landing(done), `${PREFIX}/bridge`);
  assert.ok(rig.sent.length >= 4);
  assert.ok(rig.sent.every((one) => one.pinned === "127.0.0.1"));
});

test("sso network: the wrapper passes everything through outside the scope and is installed once", async () => {
  assert.equal(typeof network.installSsoFetch, "function");
  const calls = [];
  const answer = new Response("plain");
  const target = {
    fetch(...args) {
      calls.push({ self: this, args });
      return answer;
    },
  };
  const wrapper = network.installSsoFetch(target);
  assert.equal(network.installSsoFetch(target), wrapper, "idempotent");
  assert.equal(target.fetch, wrapper);
  const init = { method: "POST", body: "x", redirect: "follow" };
  const request = new Request("https://elsewhere.example/a");
  assert.equal(
    wrapper.call(target, "https://elsewhere.example/a", init),
    answer,
  );
  assert.equal(wrapper.call(target, request), answer);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].self, target);
  assert.deepEqual(calls[0].args, ["https://elsewhere.example/a", init]);
  assert.equal(calls[0].args[1], init, "the same init object, unchanged");
  assert.equal(calls[1].args[0], request);
  // Inside the scope the replaced fetch is never called, even on refusal.
  const refused = network.ssoNetwork({ resolve: async () => [] });
  const scoped = { fetch: wrapper };
  await assert.rejects(
    network.withSsoNetwork(refused, () =>
      scoped.fetch("https://nowhere.example/"),
    ),
  );
  assert.equal(calls.length, 2, "no fallback to the replaced fetch");
});

test("sso network: the engine installs the wrapper on the global fetch before it builds the plugin", async (t) => {
  globalThis.fetch = PLAIN_FETCH;
  let wrappedAtBuild = null;
  const { sso } = await import("@better-auth/sso");
  const engine = createBetterAuthEngine({
    config: validateBetterAuthIdentityConfig(
      betterAuthInput({ sso: { issuer: ISSUER, ...CLIENT, ...GROUPS } }),
    ),
    load: {
      adapter: async () =>
        memoryAdapter({
          user: [],
          session: [],
          account: [],
          verification: [],
          passkey: [],
          atlasSsoMember: [],
          atlasAssertedEmail: [],
        }),
      sso: async () => ({
        sso: (options) => {
          wrappedAtBuild = globalThis.fetch?.[WRAPPER] === true;
          return sso(options);
        },
      }),
    },
    admission: { admit: async () => false },
    breakGlass: { record: async () => {} },
  });
  t.after(() => engine.close());
  await engine.handle(new Request(`https://atlas.example.test${PREFIX}/ok`));
  assert.equal(wrappedAtBuild, true);
});

test("sso network: a name that resolves public at the check and private later is still connected to the checked address", async (t) => {
  assert.equal(typeof network.ssoNetwork, "function");
  const server = createServer((_req, res) => res.end("ok"));
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => new Promise((done) => server.close(done)));
  let lookups = 0;
  const pinned = [];
  const guarded = network.ssoNetwork({
    privateNetworks: "deny",
    resolve: async () =>
      ++lookups === 1 ? PUBLIC : [{ address: "10.0.0.5", family: 4 }],
    request: {
      "https:": (options, callback) => {
        // The socket's own lookup (a second resolution) answers the
        // checked address, not the name's later (private) answer.
        pinned.push(pinnedTo(options.lookup));
        return httpRequest(
          {
            ...options,
            protocol: "http:",
            hostname: "127.0.0.1",
            port: server.address().port,
            lookup: undefined,
            servername: undefined,
          },
          callback,
        );
      },
    },
  });
  const answer = await network.withSsoNetwork(guarded, () =>
    globalThis.fetch("https://rebind.example/x"),
  );
  assert.equal(await answer.text(), "ok");
  assert.equal(lookups, 1, "resolved once, at the check");
  assert.deepEqual(pinned, ["93.184.215.14"]);
  // The next request resolves again and is refused (private, denied).
  await assert.rejects(
    network.withSsoNetwork(guarded, () =>
      globalThis.fetch("https://rebind.example/x"),
    ),
    { code: "address-refused" },
  );
  assert.equal(pinned.length, 1);
});

test("sso network: a redirect inside the scope is refused and its target never reached", async (t) => {
  assert.equal(typeof network.ssoNetwork, "function");
  const hits = [];
  const server = createServer((req, res) => {
    hits.push(req.url);
    if (req.url === "/start")
      res.writeHead(302, { location: "/elsewhere" }).end();
    else res.end("reached");
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => new Promise((done) => server.close(done)));
  const guarded = network.ssoNetwork({ loopback: true });
  const base = `http://127.0.0.1:${server.address().port}`;
  await assert.rejects(
    network.withSsoNetwork(guarded, () => globalThis.fetch(`${base}/start`)),
    { name: "ProbeLimitError", message: "redirect" },
  );
  assert.deepEqual(hits, ["/start"]);
  // A Request object is refused inside the scope rather than sent unguarded.
  await assert.rejects(
    network.withSsoNetwork(guarded, () =>
      globalThis.fetch(new Request(`${base}/start`)),
    ),
    { name: "ProbeLimitError", message: "refused-request" },
  );
  assert.deepEqual(hits, ["/start"]);
});
