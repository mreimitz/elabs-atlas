// DG-64 steps 2 and 3: hostile request bodies fail safely before parsing, and
// every managed response tells browsers to keep to HTTPS.
import assert from "node:assert/strict";
import { test } from "node:test";
import { request } from "node:http";
import { connect } from "node:net";
import { Readable } from "node:stream";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
// A namespace import, so this file still loads (and fails per test) against a
// body module without the depth limit.
import * as body from "../../server/managed/routes/body.mjs";

const { readJsonBody } = body;
// The contract value; the first test pins the module's export to it.
const LIMIT = 64;
const BYTES = 8 * 1024 * 1024;
const silent = () => {};

const stream = (text) => Readable.from([Buffer.from(text)]);
const nest = (levels, open, close, inner = "1") =>
  open.repeat(levels) + inner + close.repeat(levels);
// A top-level object holding arrays: `{"a":[[...]]}` has `levels` levels.
const objectOfArrays = (levels, inner = "1") =>
  `{"a":${nest(levels - 1, "[", "]", inner)}}`;
// A top-level object holding objects: `{"a":{"a":...}}` has `levels` levels.
const objectOfObjects = (levels) =>
  '{"a":'.repeat(levels) + "1" + "}".repeat(levels);

/** The exact rejection a malformed body already gets (400 invalid-request). */
async function malformedRejection() {
  try {
    await readJsonBody(stream("{"), BYTES);
  } catch (error) {
    return error;
  }
  assert.fail("a malformed body must be refused");
}

/**
 * Expects `text` to be refused with the body reader's 400 shape, and
 * `JSON.parse` never to run on it (the scan runs first).
 */
async function assertRefusedBeforeParse(text) {
  const expected = await malformedRejection();
  const parse = JSON.parse;
  let parsed = 0;
  JSON.parse = (...args) => {
    parsed++;
    return parse(...args);
  };
  let error;
  try {
    await readJsonBody(stream(text), BYTES);
  } catch (caught) {
    error = caught;
  } finally {
    JSON.parse = parse;
  }
  assert.ok(error, "an over-deep body must be refused");
  assert.equal(error.name, "TransportError");
  assert.equal(error.status, 400);
  assert.equal(error.code, "invalid-request");
  assert.equal(error.message, "Invalid request.");
  assert.deepEqual(
    { status: error.status, code: error.code, message: error.message },
    {
      status: expected.status,
      code: expected.code,
      message: expected.message,
    },
  );
  assert.equal(parsed, 0, "JSON.parse must not run on an over-deep body");
}

test("the body depth limit is 64, well above the deepest contract body", () => {
  assert.equal(body.MAX_JSON_DEPTH, LIMIT);
});

test("a deeply nested array is refused with 400 before JSON.parse runs", async () => {
  await assertRefusedBeforeParse(objectOfArrays(LIMIT + 1));
  // Close to the byte cap: a megabyte-scale `[[[[...` stays a cheap 400.
  const huge = Math.floor((BYTES - 16) / 2);
  const text = objectOfArrays(huge);
  assert.ok(Buffer.byteLength(text) <= BYTES);
  await assertRefusedBeforeParse(text);
  // Unclosed nesting is refused the same way.
  await assertRefusedBeforeParse('{"a":' + "[".repeat(100000));
});

test("a deeply nested object is refused with 400 before JSON.parse runs", async () => {
  await assertRefusedBeforeParse(objectOfObjects(LIMIT + 1));
  await assertRefusedBeforeParse(objectOfObjects(200000));
});

test("a body exactly at the depth limit is accepted and one level more is refused", async () => {
  const exact = objectOfArrays(LIMIT);
  const parsed = await readJsonBody(stream(exact), BYTES);
  let level = 1;
  for (let node = parsed.a; Array.isArray(node); node = node[0]) level++;
  assert.equal(level, LIMIT);
  assert.deepEqual(
    await readJsonBody(stream(objectOfObjects(LIMIT)), BYTES),
    JSON.parse(objectOfObjects(LIMIT)),
  );
  // Siblings do not add up: many shallow containers stay shallow.
  const wide = `{"a":[${Array(5000)
    .fill(nest(LIMIT - 2, "[", "]"))
    .join(",")}]}`;
  assert.equal((await readJsonBody(stream(wide), BYTES)).a.length, 5000);
  await assertRefusedBeforeParse(objectOfArrays(LIMIT + 1));
  await assertRefusedBeforeParse(objectOfObjects(LIMIT + 1));
});

test("brackets inside strings never count toward the depth", async () => {
  const brackets = "[".repeat(10000) + "{".repeat(10000);
  const accepted = await readJsonBody(
    stream(JSON.stringify({ yaml: brackets, more: "]]]}}}" + brackets })),
    BYTES,
  );
  assert.equal(accepted.yaml, brackets);
  // Closing brackets in a string cannot hide real nesting after it either.
  await assertRefusedBeforeParse(
    `{"yaml":"${"]".repeat(10000)}}}}","a":${nest(LIMIT, "[", "]")}}`,
  );
  // Real nesting after a bracket-filled string is still counted.
  await assertRefusedBeforeParse(
    `{"yaml":"${brackets}","a":${nest(LIMIT, "[", "]")}}`,
  );
});

test("escaped quotes and backslashes inside strings are honoured", async () => {
  // `\"` does not end the string, so the brackets after it are still text.
  const quoted = `{"a":"\\"${"[".repeat(1000)}\\"","b":1}`;
  assert.deepEqual(await readJsonBody(stream(quoted), BYTES), {
    a: `"${"[".repeat(1000)}"`,
    b: 1,
  });
  // `\\\"` is an escaped backslash then an escaped quote: still inside.
  const tripled = `{"a":"\\\\\\"${"{".repeat(1000)}","b":2}`;
  assert.equal((await readJsonBody(stream(tripled), BYTES)).b, 2);
  // `\\"` is an escaped backslash, then the closing quote: the nesting
  // after it is real and must be counted.
  await assertRefusedBeforeParse(`{"a":"\\\\","b":${nest(LIMIT, "[", "]")}}`);
  // A `"` escape is a quote character in the value, not a delimiter.
  await assertRefusedBeforeParse(
    `{"a":"\\u0022","b":${objectOfObjects(LIMIT)}}`,
  );
});

// --- HSTS on every managed response ---

const PRE_EXISTING_HEADERS = {
  "content-security-policy":
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; media-src 'self' https:; frame-src 'self' https:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
  "cross-origin-resource-policy": "same-origin",
  "cache-control": "no-store",
};
const HSTS = "max-age=31536000";

async function running(t) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-hardening-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "dist/assets"), { recursive: true });
  await Promise.all(
    Object.entries({
      "dist/index.html":
        '<!doctype html><script type="module" src="/assets/app.js"></script>',
      "dist/.atlas-managed-build.json": '{"version":1,"mode":"managed"}',
      "dist/assets/app.js": "console.log('Atlas');",
    }).map(([path, text]) => writeFile(join(dir, path), text)),
  );
  const server = await createManagedServer({
    config: {
      ...loadManagedConfig({}),
      distDir: join(dir, "dist"),
      port: 0,
    },
    logger: silent,
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => shutdownManagedServer(server, { graceMs: 100 }));
  return server.address().port;
}

function call(port, path, { method = "GET", headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path, method, headers, agent: false },
      (res) => {
        res.resume();
        res.on("end", () =>
          resolve({ status: res.statusCode, headers: res.headers }),
        );
        res.on("error", reject);
      },
    );
    req.on("error", reject);
    req.end();
  });
}

function rawHeaders(port, message) {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: "127.0.0.1", port }, () =>
      socket.write(message),
    );
    let wire = "";
    socket.on("data", (chunk) => (wire += chunk.toString()));
    socket.on("error", reject);
    socket.on("close", () => {
      const [statusLine, ...lines] = wire.split("\r\n\r\n")[0].split("\r\n");
      resolve({
        status: Number(statusLine.split(" ")[1]),
        headers: Object.fromEntries(
          lines.map((line) => {
            const colon = line.indexOf(":");
            return [
              line.slice(0, colon).toLowerCase(),
              line.slice(colon + 1).trim(),
            ];
          }),
        ),
      });
    });
  });
}

function assertSecured(response, status) {
  assert.equal(response.status, status);
  assert.equal(response.headers["strict-transport-security"], HSTS);
  for (const [name, value] of Object.entries(PRE_EXISTING_HEADERS))
    assert.equal(response.headers[name], value, name);
}

test("every managed response carries HSTS (one year, this host only) and keeps its other headers", async (t) => {
  const port = await running(t);
  assertSecured(await call(port, "/health/live"), 200);
  assertSecured(await call(port, "/assets/app.js"), 200);
  assertSecured(await call(port, "/assets/missing.js"), 404);
  assertSecured(
    await call(port, "/api/session", {
      method: "POST",
      headers: { "Content-Length": "65537" },
    }),
    413,
  );
  // A parser-level failure is written straight to the socket.
  assertSecured(
    await rawHeaders(
      port,
      "GET / HTTP/1.1\r\nHost: localhost\r\nInvalid Header: x\r\n\r\n",
    ),
    400,
  );
  const live = await call(port, "/health/live");
  assert.doesNotMatch(
    live.headers["strict-transport-security"] ?? "",
    /includeSubDomains|preload/i,
  );
});
