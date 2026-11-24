import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import {
  IMAGE_FETCH_LIMITS,
  ImageFetchError,
  createImageFetch,
} from "../../server/managed/image-fetch.mjs";
import { isBlockedAddress } from "../../server/managed/link-info.mjs";

/*
 * DG-313 guarded picture fetch. No test reaches the internet: host names
 * resolve through an injected resolver to a local server on 127.0.0.1, the
 * test address policy allows exactly that one address (every other address
 * goes through the production `isBlockedAddress`), and the `https:` request
 * seam speaks plain http to that server, keeping every option the service
 * chose (pinned lookup, headers, agent).
 */

const LOOPBACK = "127.0.0.1";
const testPolicy = (address) =>
  address !== LOOPBACK && isBlockedAddress(address);
const PICTURE = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");

async function pictureServer(t, handle) {
  const requests = [];
  const sockets = new Set();
  const server = createServer((req, res) => {
    requests.push({ url: req.url, headers: { ...req.headers } });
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
  return { port: server.address().port, requests };
}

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

/** An `https:` seam over plain http that records every request's options. */
function plainRequest({ pass = true } = {}) {
  const calls = [];
  const https = (options, callback) => {
    calls.push(options);
    if (!pass) throw new Error("No outbound request in this test.");
    return request({ ...options, protocol: "http:" }, callback);
  };
  return { calls, request: { "https:": https } };
}

function service(options = {}) {
  return createImageFetch({
    isBlocked: testPolicy,
    allowPort: () => true,
    request: plainRequest().request,
    ...options,
  });
}

const me = Object.freeze({ id: randomUUID() });
const picture = (res, body = PICTURE, headers = {}) => {
  res.writeHead(200, { "Content-Type": "image/png", ...headers });
  res.end(body);
};

async function refuses(promise, code) {
  await assert.rejects(promise, (error) => {
    assert.ok(error instanceof ImageFetchError, String(error));
    assert.equal(error.code, code);
    return true;
  });
}

test("the production limits are the reviewed ones", () => {
  assert.deepEqual(IMAGE_FETCH_LIMITS, {
    timeoutMs: 8000,
    maxBytes: 12_000_000,
    maxRedirects: 3,
    rateCapacity: 10,
    rateRefillPerMinute: 10,
    rateKeys: 10000,
    maxInFlight: 4,
  });
});

test("a public https picture is downloaded through the pinned address with no credentials", async (t) => {
  const { port, requests } = await pictureServer(t, (req, res) =>
    picture(res, PICTURE, { "Content-Type": "IMAGE/PNG; charset=binary" }),
  );
  const { resolve, lookups } = fakeResolver({ "pics.test": LOOPBACK });
  const outbound = plainRequest();
  const result = await service({
    resolve,
    request: outbound.request,
  }).fetchImage({ actor: me, url: `https://pics.test:${port}/a.png#frag` });
  assert.deepEqual(result.bytes, PICTURE);
  assert.equal(result.contentType, "image/png");
  assert.equal(result.url, `https://pics.test:${port}/a.png`);
  assert.deepEqual(lookups, ["pics.test"]);
  const [options] = outbound.calls;
  assert.equal(options.agent, false);
  assert.equal(options.method, "GET");
  assert.equal(options.servername, "pics.test");
  assert.equal(
    options.headers.Accept,
    "image/png,image/jpeg,image/webp,image/svg+xml;q=1",
  );
  assert.equal(options.headers["Accept-Encoding"], "identity");
  const sent = requests[0].headers;
  assert.equal(sent.cookie, undefined);
  assert.equal(sent.authorization, undefined);
  assert.equal(sent.host, `pics.test:${port}`);
});

test("http, other schemes, a user name and malformed addresses are refused before any lookup", async () => {
  const { resolve, lookups } = fakeResolver({ "pics.test": LOOPBACK });
  const outbound = plainRequest({ pass: false });
  const images = service({ resolve, request: outbound.request });
  for (const url of [
    "http://pics.test/a.png",
    "ftp://pics.test/a.png",
    "file:///etc/passwd",
    "data:image/png;base64,AAAA",
    "https://user:pw@pics.test/a.png",
    "https://user@pics.test/a.png",
    "https://localhost/a.png",
    "https://pics.local/a.png",
    "https://intranet/a.png",
    "not a url",
    "",
  ])
    await refuses(images.fetchImage({ actor: me, url }), "disallowed");
  assert.deepEqual(lookups, []);
  assert.deepEqual(outbound.calls, []);
});

test("only the default https port is allowed in production", async () => {
  const { resolve, lookups } = fakeResolver({ "pics.test": LOOPBACK });
  const outbound = plainRequest({ pass: false });
  const images = createImageFetch({ resolve, request: outbound.request });
  for (const url of [
    "https://pics.test:8443/a.png",
    "https://pics.test:80/a.png",
    "https://pics.test:22/a.png",
  ])
    await refuses(images.fetchImage({ actor: me, url }), "disallowed");
  assert.deepEqual(lookups, []);
  assert.deepEqual(outbound.calls, []);
});

test("literal private, loopback, link-local and metadata addresses are refused", async () => {
  const outbound = plainRequest({ pass: false });
  const images = createImageFetch({
    resolve: () => assert.fail("no lookup for a literal address"),
    request: outbound.request,
  });
  for (const host of [
    "127.0.0.1",
    "10.0.0.7",
    "172.16.0.1",
    "192.168.1.1",
    "169.254.169.254",
    "168.63.129.16",
    "100.64.0.1",
    "0.0.0.0",
    "[::1]",
    "[fe80::1]",
    "[fd00::1]",
    "[::ffff:127.0.0.1]",
  ])
    await refuses(
      images.fetchImage({ actor: me, url: `https://${host}/a.png` }),
      "disallowed",
    );
  assert.deepEqual(outbound.calls, []);
});

test("a name that resolves to a blocked address is never connected to and answers like an unknown name", async () => {
  const unknown = createImageFetch({ resolve: fakeResolver({}).resolve });
  await refuses(
    unknown.fetchImage({ actor: me, url: "https://nowhere.test/a.png" }),
    "unreachable",
  );
  for (const answer of [
    "127.0.0.1",
    "10.0.0.7",
    "169.254.169.254",
    "168.63.129.16",
    "::1",
    "::ffff:127.0.0.1",
    "fd00::1",
    ["93.184.216.34", "192.168.0.10"],
  ]) {
    const { resolve, lookups } = fakeResolver({ "inside.test": answer });
    const outbound = plainRequest({ pass: false });
    // Production policy: the loopback test exemption does not apply here.
    const images = createImageFetch({ resolve, request: outbound.request });
    await refuses(
      images.fetchImage({ actor: me, url: "https://inside.test/a.png" }),
      "unreachable",
    );
    assert.deepEqual(lookups, ["inside.test"], String(answer));
    assert.deepEqual(outbound.calls, [], String(answer));
  }
});

test("the socket connects to the checked address, never a second lookup (DNS rebinding)", async (t) => {
  const { port, requests } = await pictureServer(t, (req, res) => picture(res));
  let calls = 0;
  const resolve = async () => {
    calls += 1;
    return [{ address: calls === 1 ? LOOPBACK : "10.0.0.1", family: 4 }];
  };
  const outbound = plainRequest();
  const result = await service({
    resolve,
    request: outbound.request,
  }).fetchImage({ actor: me, url: `https://rebind.test:${port}/a.png` });
  assert.deepEqual(result.bytes, PICTURE);
  assert.equal(calls, 1);
  assert.equal(requests.length, 1);
  // The connection's own lookup answers the checked address, whatever name
  // it is asked for.
  const answered = await new Promise((resolve, reject) =>
    outbound.calls[0].lookup("rebind.test", {}, (error, address) =>
      error ? reject(error) : resolve(address),
    ),
  );
  assert.equal(answered, LOOPBACK);
});

test("every redirect hop is checked again: private, metadata, http and credential targets are refused", async (t) => {
  const targets = {
    "/to-metadata": "https://169.254.169.254/latest/meta-data/",
    "/to-loopback-v6": "https://[::1]/",
    "/to-http": "http://pics.test/a.png",
    "/to-file": "file:///etc/passwd",
    "/to-localhost": "https://localhost/",
    "/to-credentials": "https://user:pw@pics.test/a.png",
  };
  const { port, requests } = await pictureServer(t, (req, res) => {
    res.writeHead(302, { Location: targets[req.url] });
    res.end();
  });
  const { resolve } = fakeResolver({ "pics.test": LOOPBACK });
  const images = service({ resolve });
  for (const path of Object.keys(targets))
    await refuses(
      images.fetchImage({ actor: me, url: `https://pics.test:${port}${path}` }),
      "disallowed",
    );
  assert.deepEqual(
    requests.map((r) => r.url),
    Object.keys(targets),
  );
});

test("a redirect to a name that resolves privately is unreachable and never connected to", async (t) => {
  const { port, requests } = await pictureServer(t, (req, res) => {
    res.writeHead(301, { Location: `https://inside.test:${port}/secret.png` });
    res.end();
  });
  const { resolve, lookups } = fakeResolver({
    "pics.test": LOOPBACK,
    "inside.test": "10.1.2.3",
  });
  await refuses(
    service({ resolve }).fetchImage({
      actor: me,
      url: `https://pics.test:${port}/a.png`,
    }),
    "unreachable",
  );
  assert.deepEqual(lookups, ["pics.test", "inside.test"]);
  assert.deepEqual(
    requests.map((r) => r.url),
    ["/a.png"],
  );
});

test("at most three redirects are followed", async (t) => {
  const { port, requests } = await pictureServer(t, (req, res) => {
    const step = Number(req.url.slice(1));
    if (step === 0) return picture(res);
    res.writeHead(307, { Location: `/${step - 1}` });
    res.end();
  });
  const { resolve } = fakeResolver({ "pics.test": LOOPBACK });
  const images = service({ resolve });
  const result = await images.fetchImage({
    actor: me,
    url: `https://pics.test:${port}/3`,
  });
  assert.equal(result.url, `https://pics.test:${port}/0`);
  assert.equal(requests.length, 4);
  await refuses(
    images.fetchImage({ actor: me, url: `https://pics.test:${port}/4` }),
    "unreachable",
  );
  // The fourth redirect is not followed.
  assert.deepEqual(
    requests.slice(4).map((r) => r.url),
    ["/4", "/3", "/2", "/1"],
  );
});

test("a picture over the cap is refused, never truncated, by declared length or by its body", async (t) => {
  let closedEarly = false;
  const { port } = await pictureServer(t, (req, res) => {
    if (req.url === "/declared") {
      res.writeHead(200, {
        "Content-Type": "image/png",
        "Content-Length": 2001,
      });
      res.on("close", () => {});
      return res.end(Buffer.alloc(2001));
    }
    if (req.url === "/exact") return picture(res, Buffer.alloc(2000, 1));
    if (req.url === "/gzip") {
      res.writeHead(200, {
        "Content-Type": "image/png",
        "Content-Encoding": "gzip",
      });
      return res.end(gzipSync(Buffer.alloc(4 * 1024 * 1024)));
    }
    // "/stream": no Content-Length, far more than the cap.
    res.writeHead(200, { "Content-Type": "image/png" });
    let written = 0;
    const chunk = Buffer.alloc(64 * 1024);
    const pump = () => {
      while (written < 32 * 1024 * 1024) {
        written += chunk.length;
        if (!res.write(chunk)) return res.once("drain", pump);
      }
      res.end();
    };
    res.on("close", () => {
      closedEarly = written < 32 * 1024 * 1024;
    });
    pump();
  });
  const { resolve } = fakeResolver({ "pics.test": LOOPBACK });
  const images = service({ resolve, limits: { maxBytes: 2000 } });
  const exact = await images.fetchImage({
    actor: me,
    url: `https://pics.test:${port}/exact`,
  });
  assert.equal(exact.bytes.length, 2000);
  for (const path of ["/declared", "/stream", "/gzip"])
    await refuses(
      images.fetchImage({ actor: me, url: `https://pics.test:${port}${path}` }),
      "too-large",
    );
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(closedEarly, true);
  // A caller's smaller cap applies too.
  await refuses(
    images.fetchImage({
      actor: me,
      url: `https://pics.test:${port}/exact`,
      maxBytes: 1999,
    }),
    "too-large",
  );
});

test("only a 2xx answer with a PNG, JPEG, WebP or SVG content type is accepted", async (t) => {
  const types = {
    "/html": "text/html",
    "/gif": "image/gif",
    "/octet": "application/octet-stream",
    "/none": undefined,
    "/svg-xml": "image/svg+xml; charset=utf-8",
    "/jpeg": "image/jpeg",
    "/webp": "image/webp",
  };
  const { port } = await pictureServer(t, (req, res) => {
    if (req.url === "/missing") {
      res.writeHead(404, { "Content-Type": "image/png" });
      return res.end(PICTURE);
    }
    if (req.url === "/unknown-encoding") {
      res.writeHead(200, {
        "Content-Type": "image/png",
        "Content-Encoding": "zstd",
      });
      return res.end(PICTURE);
    }
    if (req.url === "/empty") {
      res.writeHead(200, { "Content-Type": "image/png" });
      return res.end();
    }
    const type = types[req.url];
    res.writeHead(200, type ? { "Content-Type": type } : {});
    res.end(PICTURE);
  });
  const { resolve } = fakeResolver({ "pics.test": LOOPBACK });
  const images = service({ resolve });
  const url = (path) => `https://pics.test:${port}${path}`;
  for (const path of ["/html", "/gif", "/octet", "/none"])
    await refuses(
      images.fetchImage({ actor: me, url: url(path) }),
      "not-image",
    );
  for (const path of ["/unknown-encoding", "/empty"])
    await refuses(
      images.fetchImage({ actor: me, url: url(path) }),
      "not-image",
    );
  await refuses(
    images.fetchImage({ actor: me, url: url("/missing") }),
    "unreachable",
  );
  for (const [path, type] of [
    ["/svg-xml", "image/svg+xml"],
    ["/jpeg", "image/jpeg"],
    ["/webp", "image/webp"],
  ])
    assert.equal(
      (await images.fetchImage({ actor: me, url: url(path) })).contentType,
      type,
    );
});

test("one deadline covers a silent server, a trickling body and a resolver that never answers", async (t) => {
  const { port } = await pictureServer(t, (req, res) => {
    if (req.url === "/trickle") {
      res.writeHead(200, { "Content-Type": "image/png" });
      const timer = setInterval(() => res.write(Buffer.alloc(1)), 20);
      res.on("close", () => clearInterval(timer));
    }
    // "/silent": never answers.
  });
  const { resolve } = fakeResolver({ "pics.test": LOOPBACK });
  const images = service({ resolve, limits: { timeoutMs: 300 } });
  for (const path of ["/silent", "/trickle"]) {
    const started = performance.now();
    await refuses(
      images.fetchImage({ actor: me, url: `https://pics.test:${port}${path}` }),
      "unreachable",
    );
    const elapsed = performance.now() - started;
    assert.ok(elapsed >= 250 && elapsed < 2000, `${path}: ${elapsed}`);
  }
  const stuck = service({
    resolve: () => new Promise(() => {}),
    limits: { timeoutMs: 200 },
  });
  const started = performance.now();
  await refuses(
    stuck.fetchImage({ actor: me, url: "https://slow.test/a.png" }),
    "unreachable",
  );
  assert.ok(performance.now() - started < 2000);
});

test("rate limit: per person, with retryAfterSeconds, refilled over time", async (t) => {
  const { port } = await pictureServer(t, (req, res) => picture(res));
  const { resolve } = fakeResolver({ "pics.test": LOOPBACK });
  let now = 1_000_000;
  const images = service({
    resolve,
    clock: () => now,
    limits: { rateCapacity: 2, rateRefillPerMinute: 2 },
  });
  const url = `https://pics.test:${port}/a.png`;
  await images.fetchImage({ actor: me, url });
  await images.fetchImage({ actor: me, url });
  await assert.rejects(images.fetchImage({ actor: me, url }), (error) => {
    assert.ok(error instanceof ImageFetchError);
    assert.equal(error.code, "rate-limited");
    assert.equal(error.retryAfterSeconds, 30);
    return true;
  });
  // Another person has their own bucket.
  await images.fetchImage({ actor: { id: randomUUID() }, url });
  now += 30_000;
  await images.fetchImage({ actor: me, url });
});

test("concurrent downloads are capped for the whole process", async (t) => {
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  const { port } = await pictureServer(t, async (req, res) => {
    if (req.url === "/hold") await held;
    picture(res);
  });
  const { resolve } = fakeResolver({ "pics.test": LOOPBACK });
  const images = service({ resolve, limits: { maxInFlight: 1 } });
  const first = images.fetchImage({
    actor: me,
    url: `https://pics.test:${port}/hold`,
  });
  await new Promise((resolve) => setTimeout(resolve, 50));
  await assert.rejects(
    images.fetchImage({
      actor: { id: randomUUID() },
      url: `https://pics.test:${port}/a.png`,
    }),
    (error) => {
      assert.equal(error.code, "busy");
      assert.equal(error.retryAfterSeconds, 1);
      return true;
    },
  );
  release();
  await first;
  // The slot is free again.
  await images.fetchImage({
    actor: me,
    url: `https://pics.test:${port}/a.png`,
  });
});

test("connection failures are unreachable; an actor is required", async () => {
  const images = service({
    resolve: fakeResolver({ "pics.test": LOOPBACK }).resolve,
    request: {
      "https:": () => {
        throw Object.assign(new Error("refused"), { code: "ECONNREFUSED" });
      },
    },
  });
  await refuses(
    images.fetchImage({ actor: me, url: "https://pics.test/a.png" }),
    "unreachable",
  );
  await assert.rejects(
    images.fetchImage({ actor: {}, url: "https://pics.test/a.png" }),
    /requires an actor/,
  );
  assert.throws(() => createImageFetch({ request: {} }), /https request/);
  assert.throws(
    () => createImageFetch({ limits: { maxBytes: 0 } }),
    /Invalid image-fetch limit maxBytes/,
  );
});

test("DG-388: built with the file import's types, it accepts those and sends them as Accept; checkAddress refuses by text alone", async (t) => {
  const PDF = Buffer.from("%PDF-1.7\n%%EOF\n");
  const types = ["application/pdf", "application/octet-stream"];
  const { port, requests } = await pictureServer(t, (req, res) => {
    const type = req.url === "/a.pdf" ? "application/pdf" : "image/png";
    res.writeHead(200, { "Content-Type": type });
    res.end(req.url === "/a.pdf" ? PDF : PICTURE);
  });
  const { resolve, lookups } = fakeResolver({ "files.test": LOOPBACK });
  const files = service({ resolve, contentTypes: types });
  const result = await files.fetchImage({
    actor: me,
    url: `https://files.test:${port}/a.pdf`,
  });
  assert.deepEqual(result.bytes, PDF);
  assert.equal(result.contentType, "application/pdf");
  assert.equal(
    requests[0].headers.accept,
    "application/pdf,application/octet-stream;q=1",
  );
  // A picture is not one of its types.
  await refuses(
    files.fetchImage({ actor: me, url: `https://files.test:${port}/a.png` }),
    "not-image",
  );
  // The picture downloader still refuses a PDF.
  await refuses(
    service({ resolve }).fetchImage({
      actor: me,
      url: `https://files.test:${port}/a.pdf`,
    }),
    "not-image",
  );
  const before = lookups.length;
  for (const url of [
    "http://files.test/a.pdf",
    "https://user:pw@files.test/a.pdf",
    "https://127.0.0.1/a.pdf",
    "not an address",
  ])
    assert.throws(
      () => files.checkAddress(url),
      (error) =>
        error instanceof ImageFetchError && error.code === "disallowed",
      url,
    );
  assert.doesNotThrow(() => files.checkAddress("https://files.test/a.pdf"));
  assert.equal(lookups.length, before, "checkAddress looks nothing up");
  for (const contentTypes of [[], ["not a type"], "application/pdf"])
    assert.throws(() => service({ contentTypes }), /accepted media types/);
});
