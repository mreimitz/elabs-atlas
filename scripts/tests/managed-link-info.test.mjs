import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer, request } from "node:http";
import {
  createServer as createTlsServer,
  request as httpsRequest,
} from "node:https";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import {
  failure,
  initializeResponse,
  requestPath,
} from "../../server/managed/http.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import {
  LINK_INFO_LIMITS,
  LinkInfoError,
  MAX_LINK_URL_LENGTH,
  createLinkInfo,
  extractLinkMetadata,
  frameableFrom,
  isBlockedAddress,
  parseLinkTarget,
} from "../../server/managed/link-info.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { managedRoute } from "../../server/managed/routes/index.mjs";
import { linkInfoRoutes } from "../../server/managed/routes/link-info.mjs";
import { compileRoutes } from "../../server/managed/routes/table.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";

/*
 * DG-283 guarded outside-link fetch. No test reaches the internet: host
 * names resolve through an injected resolver to a local server on
 * 127.0.0.1, and the test address policy allows exactly that one address
 * (every other address goes through the production `isBlockedAddress`).
 */

const LOOPBACK = "127.0.0.1";
const testPolicy = (address) =>
  address !== LOOPBACK && isBlockedAddress(address);

/** A local page server; `handle(req, res)` per test, every request recorded. */
async function pageServer(t, handle) {
  const requests = [];
  const sockets = new Set();
  const server = createServer((req, res) => {
    requests.push({
      method: req.method,
      url: req.url,
      headers: { ...req.headers },
    });
    handle(req, res);
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  await new Promise((resolve) => server.listen(0, LOOPBACK, resolve));
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => server.close(resolve));
  });
  return { port: server.address().port, requests, server };
}

/** Resolver that maps names to fixed answers and records every lookup. */
function fakeResolver(table) {
  const lookups = [];
  const resolve = async (hostname) => {
    lookups.push(hostname);
    const answer = table[hostname];
    if (answer === undefined)
      throw Object.assign(new Error("not found"), { code: "ENOTFOUND" });
    return [answer].flat().map((address) => ({
      address,
      family: address.includes(":") ? 6 : 4,
    }));
  };
  return { resolve, lookups };
}

/**
 * A `request` seam that records every outbound request it is asked for, as
 * `protocol//hostname/path`. With `pass`, it hands the request to node's
 * real one; otherwise it throws, so no test can open a real connection.
 */
function recordingRequest({ pass = false } = {}) {
  const calls = [];
  const seam = (real) => (options, callback) => {
    calls.push(`${options.protocol}//${options.hostname}${options.path}`);
    if (!pass) throw new Error("No outbound request in this test.");
    return real(options, callback);
  };
  return {
    calls,
    request: { "http:": seam(request), "https:": seam(httpsRequest) },
  };
}

function service(options = {}) {
  return createLinkInfo({
    isBlocked: testPolicy,
    allowPort: () => true,
    ...options,
  });
}

const me = Object.freeze({ id: randomUUID() });
const NULLS = Object.freeze({
  title: null,
  description: null,
  image: null,
  siteName: null,
});

const html = (res, body, headers = {}) => {
  res.writeHead(200, {
    "Content-Type": "text/html; charset=utf-8",
    ...headers,
  });
  res.end(body);
};

async function rejectsDisallowed(promise) {
  await assert.rejects(promise, (error) => {
    assert.ok(error instanceof LinkInfoError);
    assert.equal(error.code, "disallowed");
    return true;
  });
}

// --- Address policy ---------------------------------------------------------

test("isBlockedAddress refuses private, loopback, link-local, metadata and non-global addresses", () => {
  for (const address of [
    "0.0.0.0",
    "0.1.2.3",
    "10.0.0.1",
    "10.255.255.255",
    "100.64.0.1",
    "100.100.100.200",
    "127.0.0.1",
    "127.255.255.254",
    "169.254.0.1",
    "169.254.169.254",
    "172.16.0.1",
    "172.31.255.255",
    "192.0.0.170",
    "192.0.2.1",
    "192.168.1.1",
    "168.63.129.16",
    "192.175.48.1",
    "192.175.48.255",
    "192.31.196.1",
    "198.18.0.1",
    "224.0.0.1",
    "255.255.255.255",
    "::",
    "::1",
    "[::1]",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "::ffff:169.254.169.254",
    "::ffff:10.0.0.1",
    "64:ff9b::a00:1",
    "fc00::1",
    "fd00:ec2::254",
    "fe80::1",
    "fe80::1%en0",
    "febf::1",
    "ff02::1",
    "2001:db8::1",
    "2002:a00:1::1",
    "2001:0:4136:e378::1",
    "not-an-address",
    "",
    undefined,
  ])
    assert.equal(isBlockedAddress(address), true, String(address));
  for (const address of [
    "1.1.1.1",
    "8.8.8.8",
    "93.184.216.34",
    "172.32.0.1",
    "100.128.0.1",
    "169.255.0.1",
    "168.63.129.15",
    "168.63.129.17",
    "192.175.49.1",
    "192.31.197.1",
    "2606:4700:4700::1111",
    "2a00:1450:4001:80b::200e",
  ])
    assert.equal(isBlockedAddress(address), false, address);
});

test("parseLinkTarget refuses other schemes, credentials, ports, local names and literal private addresses", () => {
  for (const text of [
    "javascript:alert(1)",
    "file:///etc/passwd",
    "ftp://example.com/",
    "data:text/html,<b>x</b>",
    "gopher://example.com/",
    "ws://example.com/",
    "mailto:someone@example.com",
    "//example.com/",
    "/relative/path",
    "https://user:pass@example.com/",
    "https://user@example.com/",
    "https://example.com:8443/",
    "http://example.com:22/",
    "http://localhost/",
    "http://LOCALHOST./",
    "http://app.localhost/",
    "http://printer.local/",
    "http://metadata.google.internal/computeMetadata/v1/",
    "http://intranet/",
    "http://127.0.0.1/",
    "http://2130706433/",
    "http://0x7f.0.0.1/",
    "http://0.0.0.0/",
    "http://10.1.2.3/",
    "http://169.254.169.254/latest/meta-data/",
    "http://[::1]/",
    "http://[::ffff:127.0.0.1]/",
    "http://[fe80::1]/",
    "http://[fd00:ec2::254]/",
    `https://example.com/${"a".repeat(2048)}`,
    "",
    "not a url",
  ])
    assert.throws(
      () => parseLinkTarget(text),
      (error) => error instanceof LinkInfoError && error.code === "disallowed",
      text,
    );
  const url = parseLinkTarget("https://www.example.com/a?b=1#frag");
  assert.equal(url.href, "https://www.example.com/a?b=1");
  assert.equal(
    parseLinkTarget("http://example.com:80/").href,
    "http://example.com/",
  );
  assert.equal(
    parseLinkTarget("http://93.184.216.34/").hostname,
    "93.184.216.34",
  );
});

test("parseLinkTarget refuses a host over 253 characters and an address that grows past 2048 when parsed", () => {
  const refused = (text) =>
    assert.throws(
      () => parseLinkTarget(text),
      (error) => error instanceof LinkInfoError && error.code === "disallowed",
      text.slice(0, 80),
    );
  // 4 labels of 63 plus "com": 4 * 64 + 3 = 259 characters.
  const longHost = `${"a".repeat(63)}.`.repeat(4) + "com";
  assert.equal(longHost.length, 259);
  refused(`https://${longHost}/`);
  // Exactly 253 characters (also with the root dot) is still accepted.
  const host253 = `${"a".repeat(63)}.`.repeat(3) + "b".repeat(61);
  assert.equal(host253.length, 253);
  assert.equal(parseLinkTarget(`https://${host253}/`).hostname, host253);
  assert.equal(parseLinkTarget(`https://${host253}./`).hostname, `${host253}.`);
  // 720 characters of input, but every "é" is percent-encoded to six.
  const growing = `https://example.com/${"é".repeat(700)}`;
  assert.ok(growing.length <= MAX_LINK_URL_LENGTH);
  assert.ok(new URL(growing).href.length > MAX_LINK_URL_LENGTH);
  refused(growing);
  // Just under the limit after encoding is accepted.
  const fits = `https://example.com/${"é".repeat(330)}`;
  assert.ok(new URL(fits).href.length <= MAX_LINK_URL_LENGTH);
  assert.equal(parseLinkTarget(fits).href, new URL(fits).href);
});

test("the production limits are the reviewed ones", () => {
  assert.equal(LINK_INFO_LIMITS.timeoutMs, 5000);
  assert.equal(LINK_INFO_LIMITS.maxBytes, 512 * 1024);
  assert.equal(LINK_INFO_LIMITS.maxRedirects, 3);
  assert.ok(LINK_INFO_LIMITS.cacheEntries <= 1000);
  assert.ok(LINK_INFO_LIMITS.rateCapacity <= 60);
  assert.ok(Object.isFrozen(LINK_INFO_LIMITS));
});

// --- Fetch -------------------------------------------------------------------

test("fetch reads Open Graph details, resolves the picture against the page and sends no credentials", async (t) => {
  const { port, requests } = await pageServer(t, (req, res) =>
    html(
      res,
      `<!doctype html><html><head>
        <meta charset="utf-8">
        <title>Fallback title</title>
        <meta property="og:title" content="Atlas &amp; friends &#8212; &#x263A;">
        <meta property="og:description" content="  A  short
           summary.  ">
        <meta property="og:image" content="/pictures/card.png">
        <meta property="og:site_name" content="Example Site">
      </head><body><p>body</p></body></html>`,
    ),
  );
  const { resolve, lookups } = fakeResolver({ "www.site.test": LOOPBACK });
  const info = await service({ resolve }).lookup({
    actor: me,
    url: `http://www.site.test:${port}/page?x=1#part`,
  });
  assert.deepEqual(info, {
    url: `http://www.site.test:${port}/page?x=1`,
    domain: "site.test",
    title: "Atlas & friends — ☺",
    description: "A short summary.",
    // The page is http, so its relative picture resolves to http and is
    // refused: only https pictures are allowed by the browser policy.
    image: null,
    siteName: "Example Site",
    frameable: true,
  });
  validateManagedModel("LinkInfo", info);
  assert.deepEqual(lookups, ["www.site.test"]);
  assert.equal(requests.length, 1);
  const [sent] = requests;
  assert.equal(sent.method, "GET");
  assert.equal(sent.url, "/page?x=1");
  assert.equal(sent.headers.host, `www.site.test:${port}`);
  assert.equal(sent.headers.cookie, undefined);
  assert.equal(sent.headers.authorization, undefined);
  assert.match(sent.headers["user-agent"], /^AtlasLinkPreview\//);
});

test("fallbacks: title element and description meta; https pictures kept, other schemes refused", async () => {
  const base = new URL("https://news.example.com/story/1");
  assert.deepEqual(
    extractLinkMetadata(
      `<html><head><TITLE>Plain &lt;title&gt;</TITLE>
       <meta name="Description" content='The summary'>
       <meta property="og:image" content="//cdn.example.com/p.jpg">
       </head></html>`,
      base,
    ),
    {
      title: "Plain <title>",
      description: "The summary",
      image: "https://cdn.example.com/p.jpg",
      siteName: null,
    },
  );
  for (const image of [
    "javascript:alert(1)",
    "data:image/png;base64,AAAA",
    "http://cdn.example.com/p.jpg",
    "https://user:pw@cdn.example.com/p.jpg",
  ])
    assert.equal(
      extractLinkMetadata(`<meta property="og:image" content="${image}">`, base)
        .image,
      null,
      image,
    );
  assert.deepEqual(extractLinkMetadata("", base), NULLS);
});

test("the page is parsed as data: comments, scripts and markup never become details", () => {
  const base = new URL("https://example.com/");
  const details = extractLinkMetadata(
    `<head>
      <!-- <meta property="og:title" content="from a comment"> -->
      <script>document.write('<meta property="og:title" content="from a script">')</script>
      <style>/* <meta name="description" content="from a style"> */</style>
      <meta property="og:title" content="<img src=x onerror=alert(1)>&#x202E;evil&#0;&#7;">
      <meta property="og:description" content="${"d".repeat(5000)}">
      <title>ignored because og:title wins</title>
    </head>`,
    base,
  );
  // Markup in a value stays text for the browser to show as text; control
  // and direction-override characters are removed and lengths are capped.
  assert.equal(details.title, "<img src=x onerror=alert(1)>evil");
  assert.equal(Array.from(details.description).length, 1000);
  assert.equal(details.description.endsWith("…"), true);
  // Details after <body> are not read.
  assert.equal(
    extractLinkMetadata(
      `<head></head><body><meta property="og:title" content="late"></body>`,
      base,
    ).title,
    null,
  );
});

test("characters whose lowercase is longer do not shift the scan", () => {
  // "İ".toLowerCase() is two code units: a full-text lowercase copy would
  // drift from the original and lose every tag after it.
  assert.equal("İ".toLowerCase().length, 2);
  const details = extractLinkMetadata(
    `<html><head><meta name="keywords" content="${"İ".repeat(20)}">
      ${"İ".repeat(20)}
      <TITLE>Real</TITLE>
      <meta property="og:site_name" content="Site İ">
    </head></html>`,
    new URL("https://example.com/"),
  );
  assert.equal(details.title, "Real");
  assert.equal(details.siteName, "Site İ");
});

test("parsing hostile markup is linear and bounded", () => {
  const base = new URL("https://example.com/");
  const started = performance.now();
  for (const hostile of [
    "<!--".repeat(131072),
    "<script>".repeat(65536),
    `<meta content="${"x".repeat(500000)}`,
    "<".repeat(524288),
    "<title>".repeat(74898),
    '<a"x>'.repeat(104857),
    "<a".repeat(262144),
    '<meta content="x>'.repeat(30840),
    "<textarea>".repeat(52428),
  ])
    extractLinkMetadata(hostile, base);
  assert.ok(performance.now() - started < 3000);
});

test("a host that resolves to a private address is never connected to and answers like an unknown name", async (t) => {
  const { port, requests } = await pageServer(t, (req, res) => html(res, "x"));
  const url = `http://inside.test:${port}/`;
  const unknown = await service({ resolve: fakeResolver({}).resolve }).lookup({
    actor: me,
    url,
  });
  assert.deepEqual(unknown, {
    url,
    domain: "inside.test",
    ...NULLS,
    frameable: null,
  });
  for (const answer of [
    "10.0.0.7",
    "168.63.129.16",
    "169.254.169.254",
    "::1",
    "::ffff:127.0.0.1",
    "fd00::1",
    [LOOPBACK, "192.168.0.10"],
    ["192.168.0.10", LOOPBACK],
  ]) {
    const { resolve, lookups } = fakeResolver({ "inside.test": answer });
    const outbound = recordingRequest();
    // Refused at DNS time: the same answer as a name that does not exist,
    // so the endpoint cannot tell a caller which internal names exist.
    assert.deepEqual(
      await service({ resolve, request: outbound.request }).lookup({
        actor: me,
        url,
      }),
      unknown,
      String(answer),
    );
    assert.deepEqual(lookups, ["inside.test"]);
    // No outbound request was even attempted (a failed connection to an
    // address where nothing listens would look the same as a refusal).
    assert.deepEqual(outbound.calls, [], String(answer));
  }
  assert.equal(requests.length, 0);
});

test("the production address policy refuses loopback even with the injected resolver", async (t) => {
  const { port, requests } = await pageServer(t, (req, res) => html(res, "x"));
  const { resolve } = fakeResolver({ "site.test": LOOPBACK });
  const info = await createLinkInfo({ resolve, allowPort: () => true }).lookup({
    actor: me,
    url: `http://site.test:${port}/`,
  });
  assert.deepEqual(info, {
    url: `http://site.test:${port}/`,
    domain: "site.test",
    ...NULLS,
    frameable: null,
  });
  assert.equal(requests.length, 0);
});

test("the socket connects to the checked address, never a second lookup (DNS rebinding)", async (t) => {
  const { port, requests } = await pageServer(t, (req, res) =>
    html(res, "<title>pinned</title>"),
  );
  let calls = 0;
  // First answer public-looking (allowed by the test policy), any later
  // answer private: a second resolution would be refused or would land
  // elsewhere. The name exists nowhere else, so only the pinned address
  // can reach the server.
  const resolve = async () => {
    calls += 1;
    return [{ address: calls === 1 ? LOOPBACK : "10.0.0.1", family: 4 }];
  };
  const info = await service({ resolve }).lookup({
    actor: me,
    url: `http://rebind.invalid-name.test:${port}/`,
  });
  assert.equal(info.title, "pinned");
  assert.equal(calls, 1);
  assert.equal(requests.length, 1);
});

test("every redirect hop is checked again: private, metadata and other-scheme targets are refused", async (t) => {
  const targets = {
    "/to-metadata": "http://169.254.169.254/latest/meta-data/",
    "/to-loopback-v6": "http://[::1]/",
    "/to-mapped": "http://[::ffff:127.0.0.1]/",
    "/to-file": "file:///etc/passwd",
    "/to-localhost": "http://localhost/",
    "/to-credentials": "https://user:pw@site.test/",
  };
  const { port, requests } = await pageServer(t, (req, res) => {
    res.writeHead(302, { Location: targets[req.url] });
    res.end();
  });
  const { resolve } = fakeResolver({ "site.test": LOOPBACK });
  const links = service({ resolve });
  // Refused from the redirect target's text alone: 400, as for a first hop.
  for (const path of Object.keys(targets))
    await rejectsDisallowed(
      links.lookup({ actor: me, url: `http://site.test:${port}${path}` }),
    );
  // Only the first hop of each chain ever reached a server.
  assert.deepEqual(
    requests.map((r) => r.url),
    Object.keys(targets),
  );
});

test("a redirect to a name that resolves privately answers like a redirect to an unknown name", async (t) => {
  const { port, requests } = await pageServer(t, (req, res) => {
    res.writeHead(302, {
      Location: `http://${req.url.slice(1)}.test:${port}/admin`,
    });
    res.end();
  });
  // inside.test also resolves to the page server's own address, which the
  // test policy allows: only the check of every resolved address on the
  // redirect hop keeps the fetch from reaching "/admin".
  const { resolve, lookups } = fakeResolver({
    "site.test": LOOPBACK,
    "inside.test": [LOOPBACK, "10.20.30.40"],
  });
  const outbound = recordingRequest({ pass: true });
  const links = service({ resolve, request: outbound.request });
  const inside = await links.lookup({
    actor: me,
    url: `http://site.test:${port}/inside`,
  });
  const nowhere = await links.lookup({
    actor: me,
    url: `http://site.test:${port}/nowhere`,
  });
  for (const [info, name] of [
    [inside, "inside"],
    [nowhere, "nowhere"],
  ])
    assert.deepEqual(info, {
      url: `http://${name}.test:${port}/admin`,
      domain: `${name}.test`,
      ...NULLS,
      frameable: null,
    });
  assert.deepEqual(lookups, [
    "site.test",
    "inside.test",
    "site.test",
    "nowhere.test",
  ]);
  // Only the first hop of each chain ever reached a server.
  assert.deepEqual(
    requests.map((r) => r.url),
    ["/inside", "/nowhere"],
  );
  assert.deepEqual(outbound.calls, [
    "http://site.test/inside",
    "http://site.test/nowhere",
  ]);
});

test("redirects are followed by hand up to the cap; the final address is reported", async (t) => {
  const { port, requests } = await pageServer(t, (req, res) => {
    const step = Number(req.url.slice(1));
    if (step < 9) {
      res.writeHead(step % 2 ? 301 : 307, { Location: `/${step + 1}` });
      res.end();
    } else html(res, "<title>end</title>");
  });
  const { resolve } = fakeResolver({ "site.test": LOOPBACK });
  const links = service({ resolve });
  const three = await links.lookup({
    actor: me,
    url: `http://site.test:${port}/6`,
  });
  assert.equal(three.url, `http://site.test:${port}/9`);
  assert.equal(three.title, "end");
  const before = requests.length;
  const four = await links.lookup({
    actor: me,
    url: `http://site.test:${port}/5`,
  });
  assert.deepEqual(
    { ...four, url: undefined, domain: undefined },
    {
      ...NULLS,
      url: undefined,
      domain: undefined,
      frameable: null,
    },
  );
  assert.equal(requests.length - before, 4);
});

/*
 * A self-signed certificate for "secure.test" (P-256, subjectAltName
 * DNS:secure.test), valid from 2026-10-31 to 2126-10-07 so the fixture
 * never expires under the tests. Test material only: it protects nothing.
 */
const TLS_KEY = `-----BEGIN PRIVATE KEY-----
MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgAriRjG41VAkAw85Z
qcZD4tk1xYX2eTqq1d2S8VbscOKhRANCAATO9762ZsVizpqx+k7W7n5gAD6vDeGG
sCH0g4jeK+YRtB41hyj5jlBcoDjEISKBmfQAOJ3lEFnkz1QhZ1Bm5ySu
-----END PRIVATE KEY-----
`;
const TLS_CERT = `-----BEGIN CERTIFICATE-----
MIIBPTCB5aADAgECAgkAgcPqSJpJeI8wCgYIKoZIzj0EAwIwFjEUMBIGA1UEAwwL
c2VjdXJlLnRlc3QwIBcNMjYxMDMxMTEyNzEzWhgPMjEyNjEwMDcxMTI3MTNaMBYx
FDASBgNVBAMMC3NlY3VyZS50ZXN0MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE
zve+tmbFYs6asfpO1u5+YAA+rw3hhrAh9IOI3ivmEbQeNYco+Y5QXKA4xCEigZn0
ADid5RBZ5M9UIWdQZuckrqMaMBgwFgYDVR0RBA8wDYILc2VjdXJlLnRlc3QwCgYI
KoZIzj0EAwIDRwAwRAIgP2Mk7fdWTJoK1sVBd/i4dKd98CqQIiUmsN6Y++qKQiEC
ICxCmDG59Ijbr5jeFC6ReRfi9Pt5G6mXDljgsDoehmTH
-----END CERTIFICATE-----
`;

/** A local https page server with the self-signed certificate. */
async function tlsPageServer(t, handle) {
  const requests = [];
  const sockets = new Set();
  let connections = 0;
  const server = createTlsServer(
    { key: TLS_KEY, cert: TLS_CERT },
    (req, res) => {
      requests.push({ url: req.url, headers: { ...req.headers } });
      handle(req, res);
    },
  );
  server.on("connection", (socket) => {
    connections += 1;
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  server.on("tlsClientError", () => {});
  await new Promise((resolve) => server.listen(0, LOOPBACK, resolve));
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => server.close(resolve));
  });
  return {
    port: server.address().port,
    requests,
    connections: () => connections,
  };
}

test("https: a certificate no public authority signed is refused, after connecting to the pinned address", async (t) => {
  const { port, requests, connections } = await tlsPageServer(t, (req, res) =>
    html(res, "<title>must not be read</title>"),
  );
  const { resolve, lookups } = fakeResolver({ "secure.test": LOOPBACK });
  // The production https request, with node's default verification.
  const info = await service({ resolve }).lookup({
    actor: me,
    url: `https://secure.test:${port}/`,
  });
  assert.deepEqual(info, {
    url: `https://secure.test:${port}/`,
    domain: "secure.test",
    ...NULLS,
    frameable: null,
  });
  assert.deepEqual(lookups, ["secure.test"]);
  // The TLS connection reached the pinned address; no request was sent.
  assert.ok(connections() >= 1);
  assert.equal(requests.length, 0);
});

test("https: with the test certificate trusted for one request, the page is read and its name is still checked", async (t) => {
  const { port, requests } = await tlsPageServer(t, (req, res) =>
    html(res, "<title>secure page</title>"),
  );
  const { resolve } = fakeResolver({
    "secure.test": LOOPBACK,
    "other.test": LOOPBACK,
  });
  // A per-test trust anchor through the request seam; verification stays
  // on (no rejectUnauthorized override), so the certificate's name must
  // still match the host.
  const trusting = (options, callback) =>
    httpsRequest({ ...options, ca: TLS_CERT }, callback);
  const links = service({ resolve, request: { "https:": trusting } });
  const info = await links.lookup({
    actor: me,
    url: `https://secure.test:${port}/page`,
  });
  assert.equal(info.title, "secure page");
  assert.equal(info.frameable, true);
  validateManagedModel("LinkInfo", info);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "/page");
  assert.equal(requests[0].headers.host, `secure.test:${port}`);
  const mismatch = await links.lookup({
    actor: me,
    url: `https://other.test:${port}/page`,
  });
  assert.deepEqual(mismatch, {
    url: `https://other.test:${port}/page`,
    domain: "other.test",
    ...NULLS,
    frameable: null,
  });
  assert.equal(requests.length, 1);
});

test("timeout: a page that never answers, or trickles, ends at the deadline with empty details", async (t) => {
  const { port } = await pageServer(t, (req, res) => {
    if (req.url === "/trickle") {
      res.writeHead(200, { "Content-Type": "text/html" });
      const timer = setInterval(() => res.write("<!-- -->"), 20);
      res.on("close", () => clearInterval(timer));
    }
    // "/silent": never answers.
  });
  const { resolve } = fakeResolver({ "site.test": LOOPBACK });
  const links = service({ resolve, limits: { timeoutMs: 300 } });
  for (const path of ["/silent", "/trickle"]) {
    const started = performance.now();
    const info = await links.lookup({
      actor: me,
      url: `http://site.test:${port}${path}`,
    });
    const elapsed = performance.now() - started;
    assert.deepEqual(info, {
      url: `http://site.test:${port}${path}`,
      domain: "site.test",
      ...NULLS,
      frameable: null,
    });
    assert.ok(elapsed >= 250 && elapsed < 2000, `${path}: ${elapsed}`);
  }
});

test("timeout: a resolver that never answers ends at the deadline", async () => {
  const links = service({
    resolve: () => new Promise(() => {}),
    limits: { timeoutMs: 200 },
  });
  const started = performance.now();
  const info = await links.lookup({ actor: me, url: "https://slow.test/" });
  assert.equal(info.frameable, null);
  assert.ok(performance.now() - started < 2000);
});

test("size cap: at most maxBytes of the body is read and the connection is closed", async (t) => {
  let written = 0;
  let closedEarly = false;
  const { port } = await pageServer(t, (req, res) => {
    res.writeHead(200, { "Content-Type": "text/html" });
    const filler = Buffer.alloc(64 * 1024, " ");
    res.write('<head><meta property="og:title" content="early">');
    written = 0;
    const pump = () => {
      while (written < 8 * 1024 * 1024) {
        written += filler.length;
        if (written === 640 * 1024)
          res.write('<meta name="description" content="after the cap">');
        if (!res.write(filler)) return res.once("drain", pump);
      }
      res.end("</head>");
    };
    res.on("close", () => {
      closedEarly = written < 8 * 1024 * 1024;
    });
    pump();
  });
  const { resolve } = fakeResolver({ "site.test": LOOPBACK });
  const info = await service({ resolve }).lookup({
    actor: me,
    url: `http://site.test:${port}/big`,
  });
  assert.equal(info.title, "early");
  assert.equal(info.description, null);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(closedEarly, true);
});

test("size cap applies after decompression (gzip bomb)", async (t) => {
  const bomb = gzipSync(
    Buffer.concat([
      Buffer.from('<head><meta property="og:title" content="zipped">'),
      Buffer.alloc(64 * 1024 * 1024, " "),
      Buffer.from('<meta name="description" content="past the cap">'),
    ]),
  );
  const { port } = await pageServer(t, (req, res) => {
    res.writeHead(200, {
      "Content-Type": "text/html",
      "Content-Encoding": "gzip",
    });
    res.end(bomb);
  });
  const { resolve } = fakeResolver({ "site.test": LOOPBACK });
  const info = await service({ resolve }).lookup({
    actor: me,
    url: `http://site.test:${port}/bomb`,
  });
  assert.equal(info.title, "zipped");
  assert.equal(info.description, null);
});

test("only a 2xx text/html body is parsed; framing comes from the final response headers", async (t) => {
  const { port } = await pageServer(t, (req, res) => {
    switch (req.url) {
      case "/json":
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end('{"og:title":"no"}');
      case "/missing":
        res.writeHead(404, { "Content-Type": "text/html" });
        return res.end("<title>Not found</title>");
      case "/deny":
        return html(res, "<title>d</title>", { "X-Frame-Options": "DENY" });
      case "/sameorigin":
        return html(res, "<title>s</title>", {
          "X-Frame-Options": "sameorigin",
        });
      case "/csp-self":
        return html(res, "<title>c</title>", {
          "Content-Security-Policy":
            "default-src 'self'; frame-ancestors 'self' https://partner.example",
        });
      case "/csp-any":
        return html(res, "<title>a</title>", {
          "Content-Security-Policy": "frame-ancestors *",
        });
      default:
        return html(res, "<title>open</title>");
    }
  });
  const { resolve } = fakeResolver({ "site.test": LOOPBACK });
  const links = service({ resolve });
  const get = (path) =>
    links.lookup({ actor: me, url: `http://site.test:${port}${path}` });
  const json = await get("/json");
  assert.equal(json.title, null);
  assert.equal(json.frameable, true);
  const missing = await get("/missing");
  assert.equal(missing.title, null);
  assert.equal(missing.frameable, null);
  assert.equal((await get("/deny")).frameable, false);
  assert.equal((await get("/sameorigin")).frameable, false);
  assert.equal((await get("/csp-self")).frameable, false);
  assert.equal((await get("/csp-any")).frameable, true);
  assert.equal((await get("/open")).frameable, true);
});

test("frameableFrom reads X-Frame-Options and every CSP frame-ancestors", () => {
  assert.equal(frameableFrom({}), true);
  assert.equal(frameableFrom({ "x-frame-options": ["DENY"] }), false);
  assert.equal(
    frameableFrom({ "x-frame-options": ["ALLOW-FROM https://a.example"] }),
    false,
  );
  assert.equal(frameableFrom({ "x-frame-options": ["ALLOWALL"] }), true);
  assert.equal(
    frameableFrom({ "content-security-policy": ["frame-ancestors 'none'"] }),
    false,
  );
  assert.equal(
    frameableFrom({ "content-security-policy": ["frame-ancestors https:"] }),
    true,
  );
  assert.equal(
    frameableFrom({
      "content-security-policy": [
        "frame-ancestors *",
        "frame-ancestors 'self'",
      ],
    }),
    false,
  );
  assert.equal(
    frameableFrom({ "content-security-policy": ["default-src 'self'"] }),
    true,
  );
});

test("cache: a repeat is served without a fetch until the TTL; failures expire sooner; LRU is bounded", async (t) => {
  let now = 1_000_000;
  const { port, requests } = await pageServer(t, (req, res) => {
    if (req.url === "/gone") {
      res.writeHead(500);
      return res.end();
    }
    html(res, `<title>${req.url}</title>`);
  });
  const { resolve } = fakeResolver({ "site.test": LOOPBACK });
  const links = service({
    resolve,
    clock: () => now,
    limits: {
      cacheTtlMs: 60_000,
      failureTtlMs: 5_000,
      cacheEntries: 2,
      rateCapacity: 1000,
    },
  });
  const url = (path) => `http://site.test:${port}${path}`;
  const get = (path) => links.lookup({ actor: me, url: url(path) });
  assert.equal((await get("/a")).title, "/a");
  // The fragment is not part of the key.
  assert.equal(
    (await links.lookup({ actor: me, url: `${url("/a")}#x` })).title,
    "/a",
  );
  assert.equal(requests.length, 1);
  now += 59_999;
  await get("/a");
  assert.equal(requests.length, 1);
  now += 2;
  await get("/a");
  assert.equal(requests.length, 2);

  await get("/gone");
  await get("/gone");
  assert.equal(requests.filter((r) => r.url === "/gone").length, 1);
  now += 5_001;
  await get("/gone");
  assert.equal(requests.filter((r) => r.url === "/gone").length, 2);

  // Bounded: with two entries, "/a" is evicted by "/b" and "/c".
  await get("/b");
  await get("/c");
  const before = requests.length;
  await get("/a");
  assert.equal(requests.length, before + 1);
});

test("cache: a name refused at DNS time and an unknown name are both kept only for the failure TTL", async () => {
  let now = 1_000_000;
  const { resolve, lookups } = fakeResolver({ "inside.test": "10.0.0.7" });
  const outbound = recordingRequest();
  const links = service({
    resolve,
    request: outbound.request,
    clock: () => now,
    limits: { cacheTtlMs: 60_000, failureTtlMs: 5_000, rateCapacity: 1000 },
  });
  const names = ["inside.test", "missing.test"];
  const getAll = async () => {
    for (const name of names)
      await links.lookup({ actor: me, url: `https://${name}/` });
  };
  await getAll();
  await getAll();
  assert.deepEqual(lookups, names);
  now += 4_999;
  await getAll();
  assert.deepEqual(lookups, names);
  // Past the failure TTL, well before the success TTL: resolved again.
  now += 2;
  await getAll();
  assert.deepEqual(lookups, [...names, ...names]);
  assert.deepEqual(outbound.calls, []);
});

test("rate limit: per person, with Retry-After, refilled over time, cache hits included", async (t) => {
  let now = 0;
  const { port, requests } = await pageServer(t, (req, res) =>
    html(res, "<title>x</title>"),
  );
  const { resolve } = fakeResolver({ "site.test": LOOPBACK });
  const links = service({
    resolve,
    clock: () => now,
    limits: { rateCapacity: 2, rateRefillPerMinute: 6 },
  });
  const url = `http://site.test:${port}/`;
  await links.lookup({ actor: me, url });
  await links.lookup({ actor: me, url });
  await assert.rejects(links.lookup({ actor: me, url }), (error) => {
    assert.ok(error instanceof LinkInfoError);
    assert.equal(error.code, "rate-limited");
    assert.equal(error.retryAfterSeconds, 10);
    return true;
  });
  // Another person has their own bucket.
  await links.lookup({ actor: { id: randomUUID() }, url });
  now += 10_000;
  await links.lookup({ actor: me, url });
  await assert.rejects(
    links.lookup({ actor: me, url }),
    (error) => error.code === "rate-limited",
  );
  assert.equal(requests.length, 1);
});

test("concurrent outbound fetches are capped; the same address shares one fetch", async (t) => {
  const pending = [];
  const { port, requests } = await pageServer(t, (req, res) =>
    pending.push(() => html(res, "<title>slow</title>")),
  );
  const { resolve } = fakeResolver({ "site.test": LOOPBACK });
  const links = service({ resolve, limits: { maxInFlight: 1 } });
  const first = links.lookup({ actor: me, url: `http://site.test:${port}/1` });
  const same = links.lookup({ actor: me, url: `http://site.test:${port}/1` });
  await assert.rejects(
    links.lookup({ actor: me, url: `http://site.test:${port}/2` }),
    (error) => error.code === "busy" && error.retryAfterSeconds === 1,
  );
  while (!pending.length) await new Promise((r) => setTimeout(r, 5));
  pending.shift()();
  assert.equal((await first).title, "slow");
  assert.equal((await same).title, "slow");
  assert.equal(requests.length, 1);
});

test("upstream failures are normal results with null details", async () => {
  const { resolve } = fakeResolver({});
  const info = await service({ resolve }).lookup({
    actor: me,
    url: "https://www.unknown-host.test/x",
  });
  assert.deepEqual(info, {
    url: "https://www.unknown-host.test/x",
    domain: "unknown-host.test",
    ...NULLS,
    frameable: null,
  });
  validateManagedModel("LinkInfo", info);
});

// --- Route -------------------------------------------------------------------

const SESSION = "S".repeat(43);

function fakeIdentity(events) {
  return {
    authenticate: async ({ sessionToken }) => {
      events.push("authenticate");
      if (sessionToken !== SESSION)
        throw new IdentityError("authentication-required");
      return me;
    },
  };
}

async function routeServer(t, dependencies) {
  const match = compileRoutes([linkInfoRoutes]);
  const server = createServer(async (req, res) => {
    const requestId = initializeResponse(req, res);
    const fail = (status, code, message) =>
      failure(req, res, status, code, message, requestId);
    const route = match(requestPath(req.url), req.method);
    if (!route) return fail(401, "authentication-required", "Auth.");
    try {
      await route.handler({
        req,
        res,
        requestId,
        dependencies,
        logger: () => {},
      });
    } catch (error) {
      if (res.headersSent) return res.destroy();
      const mapped = publicError(error);
      fail(mapped.status, mapped.code, mapped.message);
    }
  });
  await new Promise((resolve) => server.listen(0, LOOPBACK, resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return server.address().port;
}

function call(port, path, { session = SESSION } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: LOOPBACK,
        port,
        path,
        method: "GET",
        headers: session ? { Cookie: `__Host-atlas_session=${session}` } : {},
      },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => (body += chunk));
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: body ? JSON.parse(body) : null,
          }),
        );
      },
    );
    req.on("error", reject);
    req.end();
  });
}

const target = (url) => `/api/v1/link-info?url=${encodeURIComponent(url)}`;

test("route: signed-in only; validation, refusal and rate-limit mapping; 200 matches the contract", async (t) => {
  const events = [];
  const calls = [];
  let next = null;
  const body = {
    url: "https://example.com/",
    domain: "example.com",
    title: "Example",
    description: null,
    image: "https://example.com/p.png",
    siteName: null,
    frameable: false,
  };
  const linkInfo = {
    lookup: async (args) => {
      calls.push(args);
      if (next) throw next;
      return body;
    },
  };
  const port = await routeServer(t, {
    identity: fakeIdentity(events),
    linkInfo,
  });

  const anonymous = await call(port, target("https://example.com/"), {
    session: null,
  });
  assert.equal(anonymous.status, 401);
  assert.equal(anonymous.body.code, "authentication-required");
  const badSession = await call(port, target("https://example.com/"), {
    session: "X".repeat(43),
  });
  assert.equal(badSession.status, 401);
  assert.equal(calls.length, 0);

  const ok = await call(port, target("https://example.com/"));
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body, body);
  validateManagedModel("LinkInfo", ok.body);
  assert.equal(ok.headers["cache-control"], "no-store");
  assert.deepEqual(calls, [{ actor: me, url: "https://example.com/" }]);

  for (const path of [
    "/api/v1/link-info",
    "/api/v1/link-info?url=",
    `/api/v1/link-info?url=${"a".repeat(2049)}`,
    `${target("https://example.com/")}&url=https%3A%2F%2Fexample.org%2F`,
    `${target("https://example.com/")}&other=1`,
  ]) {
    const refused = await call(port, path);
    assert.equal(refused.status, 400, path);
    assert.equal(refused.body.code, "invalid-request", path);
  }
  assert.equal(calls.length, 1);

  next = new LinkInfoError("disallowed");
  const disallowedAnswer = await call(port, target("http://10.0.0.1/"));
  assert.equal(disallowedAnswer.status, 400);
  assert.equal(disallowedAnswer.body.code, "invalid-request");

  next = new LinkInfoError("rate-limited", { retryAfterSeconds: 7 });
  const limited = await call(port, target("https://example.com/"));
  assert.equal(limited.status, 429);
  assert.equal(limited.body.code, "capacity-exceeded");
  assert.equal(limited.headers["retry-after"], "7");

  next = new LinkInfoError("busy", { retryAfterSeconds: 1 });
  const busy = await call(port, target("https://example.com/"));
  assert.equal(busy.status, 429);
  assert.equal(busy.headers["retry-after"], "1");
});

test("route: the real service behind the route refuses a private address with 400", async (t) => {
  const port = await routeServer(t, {
    identity: fakeIdentity([]),
    linkInfo: createLinkInfo({ resolve: fakeResolver({}).resolve }),
  });
  for (const url of [
    "http://169.254.169.254/latest/meta-data/",
    "http://[::1]/",
    "file:///etc/passwd",
    "javascript:alert(1)",
  ]) {
    const answer = await call(port, target(url));
    assert.equal(answer.status, 400, url);
    assert.equal(answer.body.code, "invalid-request", url);
  }
});

test("route: a name that resolves to a private address and an unknown name get the same 200", async (t) => {
  const { resolve, lookups } = fakeResolver({
    "inside.example.com": "10.1.2.3",
    "metadata.example.com": "169.254.169.254",
  });
  const outbound = recordingRequest();
  const port = await routeServer(t, {
    identity: fakeIdentity([]),
    linkInfo: createLinkInfo({ resolve, request: outbound.request }),
  });
  for (const name of [
    "inside.example.com",
    "metadata.example.com",
    "missing.example.com",
  ]) {
    const answer = await call(port, target(`https://${name}/`));
    assert.equal(answer.status, 200, name);
    assert.deepEqual(answer.body, {
      url: `https://${name}/`,
      domain: name,
      ...NULLS,
      frameable: null,
    });
    validateManagedModel("LinkInfo", answer.body);
  }
  assert.deepEqual(lookups, [
    "inside.example.com",
    "metadata.example.com",
    "missing.example.com",
  ]);
  assert.deepEqual(outbound.calls, []);
});

test("route: 503 until the composition provides the service; mounted as GET only", async (t) => {
  const port = await routeServer(t, { identity: fakeIdentity([]) });
  const answer = await call(port, target("https://example.com/"));
  assert.equal(answer.status, 503);
  assert.equal(managedRoute("/api/v1/link-info", "GET")?.name, "link-info");
  for (const method of ["POST", "PUT", "DELETE", "HEAD"])
    assert.equal(managedRoute("/api/v1/link-info", method), undefined, method);
});

test("contract: getLinkInfo is implemented, session only, and its model is closed", async () => {
  const contract = JSON.parse(
    await readFile(
      new URL("../../schema/managed-api.v1.json", import.meta.url),
      "utf8",
    ),
  );
  const op = contract.paths["/api/v1/link-info"].get;
  assert.equal(op.operationId, "getLinkInfo");
  assert.equal(op["x-status"], "implemented");
  assert.equal(op["x-work-item"], "DG-283");
  assert.equal(op["x-authorization-action"], "session.read");
  assert.deepEqual(op.security, [{ managedSession: [] }]);
  assert.deepEqual(
    op.parameters.map((p) => [p.name, p.in, p.required]),
    [["url", "query", true]],
  );
  assert.equal(op.parameters[0].schema.maxLength, 2048);
  for (const code of ["200", "400", "401", "429", "503"])
    assert.ok(op.responses[code], code);
  const model = contract.components.schemas.LinkInfo;
  assert.equal(model.additionalProperties, false);
  assert.deepEqual(model.required.sort(), [
    "description",
    "domain",
    "frameable",
    "image",
    "siteName",
    "title",
    "url",
  ]);
  assert.throws(() =>
    validateManagedModel("LinkInfo", {
      url: "https://example.com/",
      domain: "example.com",
      ...NULLS,
      frameable: null,
      extra: 1,
    }),
  );
  assert.throws(() =>
    validateManagedModel("LinkInfo", {
      url: "https://example.com/",
      domain: "example.com",
      ...NULLS,
      image: "http://example.com/p.png",
      frameable: null,
    }),
  );
});

// --- Content-Security-Policy -------------------------------------------------

/** The policy before DG-283, directive by directive. */
const PREVIOUS_POLICY =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";

const directives = (policy) =>
  new Map(
    policy.split(";").map((part) => {
      const [name, ...sources] = part.trim().split(/\s+/);
      return [name, sources];
    }),
  );

test("CSP: only https: is added, for images, media and frames; every other directive is unchanged", async (t) => {
  const server = createServer((req, res) => {
    initializeResponse(req, res);
    res.end();
  });
  await new Promise((resolve) => server.listen(0, LOOPBACK, resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const header = await new Promise((resolve, reject) => {
    request(
      { host: LOOPBACK, port: server.address().port, path: "/" },
      (res) => {
        res.resume();
        resolve(res.headers["content-security-policy"]);
      },
    )
      .on("error", reject)
      .end();
  });
  const now = directives(header);
  const before = directives(PREVIOUS_POLICY);
  assert.deepEqual(now.get("img-src"), [...before.get("img-src"), "https:"]);
  // Without frame-src, frames fell back to default-src 'self'.
  assert.equal(before.has("frame-src"), false);
  assert.deepEqual(now.get("frame-src"), [
    ...before.get("default-src"),
    "https:",
  ]);
  // DG-290 (owner decision 2026-11-06): without media-src, video fell back to default-src
  // 'self'; a story's outside https video needs exactly https: added, nothing else.
  assert.equal(before.has("media-src"), false);
  assert.deepEqual(now.get("media-src"), [
    ...before.get("default-src"),
    "https:",
  ]);
  assert.deepEqual(
    [...now.keys()].filter(
      (name) => name !== "frame-src" && name !== "media-src",
    ),
    [...before.keys()],
  );
  for (const [name, sources] of before)
    if (name !== "img-src") assert.deepEqual(now.get(name), sources, name);
  assert.deepEqual(now.get("frame-ancestors"), ["'none'"]);
  assert.deepEqual(now.get("connect-src"), ["'self'"]);
  assert.deepEqual(now.get("script-src"), ["'self'"]);
});
