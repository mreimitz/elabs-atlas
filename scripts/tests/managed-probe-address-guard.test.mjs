// DG-64 S3a: the setup and sign-in-settings connection tests (setup-probes.mjs)
// resolve the host themselves, check every resolved address and connect to the
// checked one only. Every test here reaches nothing but stubs or an in-process
// server on 127.0.0.1: the resolver and the request are injected, and the
// global fetch (the network of a tree without the guard) is replaced by a
// recorder, so a missing guard fails a test instead of reaching the network.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createServer, request as httpRequest } from "node:http";
import { createServer as createTcpServer } from "node:net";
import { test } from "node:test";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { createSetupProbes } from "../../server/managed/setup-probes.mjs";

const PUBLIC = "93.184.215.14";
const REDIRECT =
  "https://atlas.example.test/api/identity/better-auth/sso/callback";
const REFUSED =
  /^Atlas does not connect to the (identity provider|SMTP server) at this address/;

const ssoConnection = (issuer = "https://idp.example.test") => ({
  provider: "enterprise-sso",
  sso: {
    protocol: "oidc",
    issuer,
    clientId: "atlas-client",
    clientSecret: "atlas-secret",
    groupsClaim: "groups",
    admissionGroups: ["atlas-users"],
    administratorGroups: [],
  },
});
const googleConnection = {
  provider: "better-auth",
  clientId: "google-client",
  clientSecret: "google-secret",
};
const smtpSettings = (host = "smtp.example.test") =>
  Object.freeze({
    status: "configured",
    host,
    port: 587,
    tls: "starttls",
    from: "atlas@example.test",
  });

/**
 * The stubbed network: `resolve` answers `answers` (an array, or a function
 * of the call number), `request` records the pinned address its socket would
 * use and refuses, the global fetch records and throws, and the SMTP
 * transport records. `reached` lists every way out that was taken.
 */
function stubNetwork(t, answers) {
  const reached = [];
  const resolved = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    reached.push({ via: "global fetch", url: String(url) });
    throw new TypeError("fetch failed (test: no network)");
  });
  const resolve = async (host) => {
    resolved.push(host);
    return typeof answers === "function" ? answers(resolved.length) : answers;
  };
  const stubRequest = (options) => {
    const req = new EventEmitter();
    req.end = () => {
      options.lookup(options.hostname, {}, (error, address) =>
        reached.push({ via: "request", host: options.hostname, address }),
      );
      setImmediate(() =>
        req.emit(
          "error",
          Object.assign(new Error("connect refused (stub)"), {
            code: "ECONNREFUSED",
          }),
        ),
      );
    };
    return req;
  };
  const smtpTransport = (config) => ({
    async sendMail() {
      reached.push({ via: "smtp", host: config.host, address: config.address });
    },
  });
  return {
    reached,
    resolved,
    seams: {
      resolve,
      request: { "http:": stubRequest, "https:": stubRequest },
      smtpTransport,
    },
  };
}

const answer = (address) => [
  { address, family: address.includes(":") ? 6 : 4 },
];

/** The single sign-on and SMTP tests against `addresses`, each refused. */
async function assertRefused(t, addresses, options = {}) {
  for (const address of addresses) {
    const net = stubNetwork(t, answer(address));
    const probes = createSetupProbes({ ...net.seams, ...options });
    const begun = await probes.beginSignIn(ssoConnection(), REDIRECT);
    assert.equal(begun.result?.kind, "failure", address);
    assert.match(begun.result.message, REFUSED, address);
    assert.equal(begun.result.providerCode, "address-refused", address);
    const mailed = await probes.testMail(smtpSettings(), "me@example.test");
    assert.equal(mailed.kind, "failure", address);
    assert.match(mailed.message, REFUSED, address);
    assert.deepEqual(net.reached, [], address);
  }
}

test("guard: loopback is refused for the single sign-on test, and for the SMTP test when private networks are denied", async (t) => {
  for (const address of ["127.0.0.1", "127.8.9.10", "::1"]) {
    const net = stubNetwork(t, answer(address));
    const probes = createSetupProbes(net.seams);
    const begun = await probes.beginSignIn(ssoConnection(), REDIRECT);
    assert.match(begun.result?.message ?? "", REFUSED, address);
    assert.deepEqual(net.reached, [], address);
  }
  await assertRefused(t, ["127.0.0.1", "::1"], { privateNetworks: "deny" });
});

test("guard: link-local and cloud metadata addresses are always refused", async (t) => {
  await assertRefused(t, [
    "169.254.169.254",
    "169.254.0.1",
    "fe80::1",
    "fd00:ec2::254",
    "fd20:ce::254",
    "100.100.100.200",
    "168.63.129.16",
  ]);
});

test("guard: unspecified addresses are always refused", async (t) => {
  await assertRefused(t, ["0.0.0.0", "0.1.2.3", "::"]);
});

test("guard: multicast, reserved and broadcast addresses are always refused", async (t) => {
  await assertRefused(t, [
    "224.0.0.1",
    "239.255.255.250",
    "ff02::1",
    "240.0.0.1",
    "255.255.255.255",
    "192.0.2.1",
  ]);
});

test("guard: IPv6 forms that carry a refused IPv4 address are refused", async (t) => {
  await assertRefused(t, [
    "::ffff:169.254.169.254",
    "::ffff:a9fe:a9fe",
    "::ffff:0.0.0.0",
    "::169.254.169.254",
    "::ffff:0:a9fe:a9fe",
    "64:ff9b::a9fe:a9fe",
    "64:ff9b:1::a9fe:a9fe",
  ]);
  // A mapped loopback is loopback: refused for single sign-on.
  const net = stubNetwork(t, answer("::ffff:127.0.0.1"));
  const begun = await createSetupProbes(net.seams).beginSignIn(
    ssoConnection(),
    REDIRECT,
  );
  assert.match(begun.result?.message ?? "", REFUSED);
  assert.deepEqual(net.reached, []);
  // With private networks denied, a mapped private address is refused too.
  await assertRefused(t, ["::ffff:10.1.2.3", "::ffff:192.168.0.1"], {
    privateNetworks: "deny",
  });
});

test("guard: private networks are refused when ATLAS_PROBE_PRIVATE_NETWORKS is deny", async (t) => {
  await assertRefused(
    t,
    ["10.0.0.5", "172.16.0.1", "192.168.1.1", "100.64.0.1", "fd12:3456::1"],
    { privateNetworks: "deny" },
  );
});

test("guard: private networks are reached by default, at the checked address", async (t) => {
  for (const address of ["10.0.0.5", "192.168.1.1", "fd12:3456::1"]) {
    const net = stubNetwork(t, answer(address));
    const probes = createSetupProbes(net.seams);
    const begun = await probes.beginSignIn(ssoConnection(), REDIRECT);
    assert.equal(begun.result?.kind, "failure");
    assert.doesNotMatch(begun.result.message, REFUSED);
    const mailed = await probes.testMail(smtpSettings(), "me@example.test");
    assert.equal(mailed.kind, "success");
    assert.deepEqual(net.reached, [
      { via: "request", host: "idp.example.test", address },
      { via: "smtp", host: "smtp.example.test", address },
    ]);
  }
  // A loopback SMTP relay counts as a private network (lead decision
  // 2026-12-01): reached unless private networks are denied.
  const net = stubNetwork(t, answer("127.0.0.1"));
  const mailed = await createSetupProbes(net.seams).testMail(
    smtpSettings("localhost"),
    "me@example.test",
  );
  assert.equal(mailed.kind, "success");
  assert.deepEqual(net.reached, [
    { via: "smtp", host: "localhost", address: "127.0.0.1" },
  ]);
});

test("guard: a name that resolves to any refused address is refused whole (DNS rebinding)", async (t) => {
  for (const answers of [
    [
      { address: PUBLIC, family: 4 },
      { address: "169.254.169.254", family: 4 },
    ],
    [
      { address: PUBLIC, family: 4 },
      { address: "fe80::1", family: 6 },
    ],
  ]) {
    const net = stubNetwork(t, answers);
    const probes = createSetupProbes(net.seams);
    const begun = await probes.beginSignIn(ssoConnection(), REDIRECT);
    assert.match(begun.result?.message ?? "", REFUSED);
    const google = await probes.beginSignIn(googleConnection, REDIRECT);
    assert.match(google.result?.message ?? "", REFUSED);
    const mailed = await probes.testMail(smtpSettings(), "me@example.test");
    assert.match(mailed.message, REFUSED);
    assert.deepEqual(net.reached, []);
  }
});

test("guard: the connection uses the checked address, never a second answer", async (t) => {
  // The first answer is public; any later lookup would name the metadata
  // address. The socket's lookup answers the checked address only.
  const net = stubNetwork(t, (call) =>
    answer(call === 1 ? PUBLIC : "169.254.169.254"),
  );
  const begun = await createSetupProbes(net.seams).beginSignIn(
    ssoConnection(),
    REDIRECT,
  );
  assert.equal(begun.result?.kind, "failure");
  assert.deepEqual(net.resolved, ["idp.example.test"]);
  assert.deepEqual(net.reached, [
    { via: "request", host: "idp.example.test", address: PUBLIC },
  ]);
});

test("guard: Google's discovery goes through the same guard", async (t) => {
  const net = stubNetwork(t, answer("169.254.169.254"));
  const begun = await createSetupProbes(net.seams).beginSignIn(
    googleConnection,
    REDIRECT,
  );
  assert.match(begun.result?.message ?? "", REFUSED);
  assert.deepEqual(net.resolved, ["accounts.google.com"]);
  assert.deepEqual(net.reached, []);
});

test("guard: the development server's loopback issuer still reaches 127.0.0.1, pinned", async (t) => {
  let hostHeader = null;
  const server = createServer((req, res) => {
    hostHeader = req.headers.host;
    const origin = `https://${req.headers.host}`;
    res.setHeader("content-type", "application/json");
    res.end(
      JSON.stringify({
        issuer: origin,
        authorization_endpoint: `${origin}/authorize`,
        token_endpoint: `${origin}/token`,
        jwks_uri: `${origin}/jwks`,
        response_types_supported: ["code"],
      }),
    );
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  const { port } = server.address();
  const net = stubNetwork(t, (call) =>
    answer(call === 1 ? "127.0.0.1" : "169.254.169.254"),
  );
  // https on the name, plain http on the wire: only the socket is real.
  const probes = createSetupProbes({
    ...net.seams,
    request: {
      "https:": (options, done) =>
        httpRequest({ ...options, protocol: "http:" }, done),
    },
    allowLoopbackIssuer: true,
  });
  const begun = await probes.beginSignIn(
    ssoConnection(`https://idp.example.test:${port}`),
    REDIRECT,
  );
  assert.ok(begun.start, JSON.stringify(begun.result));
  assert.equal(
    new URL(begun.start.authorizationUrl).origin,
    `https://idp.example.test:${port}`,
  );
  assert.equal(hostHeader, `idp.example.test:${port}`);
  assert.deepEqual(net.resolved, ["idp.example.test"]);
  // Without the development allowance the same name is refused.
  const refused = await createSetupProbes(
    stubNetwork(t, answer("127.0.0.1")).seams,
  ).beginSignIn(ssoConnection(`https://idp.example.test:${port}`), REDIRECT);
  assert.match(refused.result?.message ?? "", REFUSED);
});

const SECRET = "SECRET_9f3c1e";

test("answer: a sign-in test echoes no text of the remote server, only a known code", async (t) => {
  // Discovery and the token endpoint each answer with a secret in the body
  // and the headers; the token endpoint's is an OAuth error whose code and
  // description are not ones Atlas knows.
  const refusal = JSON.stringify({
    error: `${SECRET}_code`,
    error_description: `AADSTS12345678 ${SECRET} internal detail`,
  });
  let tokenCalls = 0;
  const server = createServer((req, res) => {
    const origin = `http://${req.headers.host}`;
    res.setHeader("content-type", "application/json");
    res.setHeader("x-internal", SECRET);
    if (req.url === "/fail/.well-known/openid-configuration") {
      res.statusCode = 400;
      res.setHeader("www-authenticate", `Bearer error="${SECRET}"`);
      return res.end(refusal);
    }
    if (req.url === "/.well-known/openid-configuration")
      return res.end(
        JSON.stringify({
          issuer: origin,
          authorization_endpoint: `${origin}/authorize`,
          token_endpoint: `${origin}/token`,
          jwks_uri: `${origin}/jwks`,
          response_types_supported: ["code"],
        }),
      );
    // The first token request names an AADSTS code, the second only the
    // unknown OAuth code.
    tokenCalls += 1;
    res.statusCode = 400;
    res.end(
      tokenCalls === 1 ? refusal : JSON.stringify({ error: `${SECRET}_code` }),
    );
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  const { port } = server.address();
  const logged = [];
  for (const method of ["log", "info", "warn", "error", "debug"])
    t.mock.method(console, method, (...args) => logged.push(args));
  const net = stubNetwork(t, []);
  const probes = createSetupProbes({
    ...net.seams,
    request: { "http:": httpRequest },
    allowLoopbackIssuer: true,
  });
  const issuer = `http://127.0.0.1:${port}`;
  const failed = await probes.beginSignIn(
    ssoConnection(`${issuer}/fail`),
    REDIRECT,
  );
  const complete = async () => {
    const begun = await probes.beginSignIn(ssoConnection(issuer), REDIRECT);
    assert.ok(begun.start, JSON.stringify(begun.result));
    const { state, nonce, pkceVerifier } = begun.start;
    return probes.completeSignIn(
      {
        connection: ssoConnection(issuer),
        redirectUri: REDIRECT,
        nonce,
        pkceVerifier,
      },
      `${REDIRECT}?code=one-time&state=${state}`,
      state,
    );
  };
  const completed = [await complete(), await complete()];
  assert.equal(tokenCalls, 2);
  for (const result of [failed.result, ...completed]) {
    assert.equal(result?.kind, "failure");
    const text = JSON.stringify(result);
    assert.doesNotMatch(text, new RegExp(SECRET));
    assert.doesNotMatch(text, /AADSTS12345678/);
    assert.equal(result.providerCode, undefined);
  }
  assert.doesNotMatch(JSON.stringify(logged), new RegExp(SECRET));
});

test("answer: an SMTP test echoes no text of the remote server, only its reply code", async (t) => {
  // A guard of behaviour that predates DG-64 S3a (mailFailure never echoed
  // the server's banner or reply text), not a fail-without-fix test: it
  // passes on the tree before this change too, and fails only if a later
  // change starts echoing remote text.
  const server = createTcpServer((socket) => {
    socket.write(`220 ${SECRET} ESMTP ready\r\n`);
    socket.on("data", (chunk) => {
      for (const line of String(chunk).split("\r\n").filter(Boolean)) {
        const verb = line.slice(0, 4).toUpperCase();
        if (verb === "EHLO" || verb === "HELO")
          socket.write(`250-${SECRET} greets you\r\n250 OK\r\n`);
        else if (verb === "MAIL")
          socket.write(`550 5.7.1 ${SECRET} sender refused\r\n`);
        else if (verb === "QUIT") socket.end(`221 ${SECRET} bye\r\n`);
        else socket.write(`502 ${SECRET}\r\n`);
      }
    });
    socket.on("error", () => {});
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  const { port } = server.address();
  const logged = [];
  for (const method of ["log", "info", "warn", "error", "debug"])
    t.mock.method(console, method, (...args) => logged.push(args));
  // The real SMTP client on a loopback literal (no lookup, even in a tree
  // without the guard), which the SMTP test allows by default.
  const net = stubNetwork(t, []);
  const { smtpTransport: _recorder, ...seams } = net.seams;
  const result = await createSetupProbes(seams).testMail(
    Object.freeze({ ...smtpSettings("127.0.0.1"), port, tls: "none" }),
    "me@example.test",
  );
  assert.equal(result.kind, "failure");
  assert.equal(result.providerCode, "550");
  assert.doesNotMatch(JSON.stringify(result), new RegExp(SECRET));
  assert.doesNotMatch(JSON.stringify(logged), new RegExp(SECRET));
});

test("config: ATLAS_PROBE_PRIVATE_NETWORKS is allow or deny, unset is allow, anything else stops the start", () => {
  const setupOf = (env) => loadManagedConfig(env).services.setup;
  assert.equal(setupOf({}).probePrivateNetworks, "allow");
  assert.equal(
    setupOf({ ATLAS_PROBE_PRIVATE_NETWORKS: "" }).probePrivateNetworks,
    "allow",
  );
  assert.equal(
    setupOf({ ATLAS_PROBE_PRIVATE_NETWORKS: "allow" }).probePrivateNetworks,
    "allow",
  );
  assert.equal(
    setupOf({ ATLAS_PROBE_PRIVATE_NETWORKS: "deny" }).probePrivateNetworks,
    "deny",
  );
  for (const value of ["DENY", "deny ", "true", "no", "block"])
    assert.throws(
      () => loadManagedConfig({ ATLAS_PROBE_PRIVATE_NETWORKS: value }),
      (error) =>
        error.name === "ManagedConfigError" &&
        error.setting === "ATLAS_PROBE_PRIVATE_NETWORKS" &&
        error.value === value &&
        /allow or deny/.test(error.message),
      value,
    );
});

test("guard: a redirect is not followed by the guarded network", async (t) => {
  const paths = [];
  const server = createServer((req, res) => {
    paths.push(req.url);
    res.statusCode = 302;
    res.setHeader("location", "http://169.254.169.254/latest/meta-data/");
    res.end();
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  const { port } = server.address();
  const net = stubNetwork(t, []);
  const begun = await createSetupProbes({
    ...net.seams,
    request: { "http:": httpRequest },
    allowLoopbackIssuer: true,
  }).beginSignIn(ssoConnection(`http://127.0.0.1:${port}`), REDIRECT);
  assert.equal(begun.result?.kind, "failure");
  assert.deepEqual(paths, ["/.well-known/openid-configuration"]);
  assert.deepEqual(net.reached, []);
});

test("guard: the SMTP test's name lookup ends after the test timeout as could not reach", async (t) => {
  const net = stubNetwork(t, []);
  const probes = createSetupProbes({
    ...net.seams,
    // A resolver that never answers, and a short timeout for the test.
    resolve: () => new Promise(() => {}),
    timeoutSeconds: 0.05,
  });
  let timer;
  const hung = new Promise((resolve) => {
    timer = setTimeout(() => resolve("still waiting after 2 s"), 2000);
  });
  const mailed = await Promise.race([
    probes.testMail(smtpSettings(), "me@example.test"),
    hung,
  ]);
  clearTimeout(timer);
  assert.equal(mailed.kind, "failure", String(mailed));
  assert.match(mailed.message, /could not reach the SMTP server/);
  assert.equal(mailed.providerCode, "ETIMEDOUT");
  assert.deepEqual(net.reached, []);
});
