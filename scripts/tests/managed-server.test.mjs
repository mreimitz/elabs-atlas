import assert from "node:assert/strict";
import { test } from "node:test";
import { request } from "node:http";
import { connect, createServer as createNetServer } from "node:net";
import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  mkdtemp,
  mkdir,
  writeFile,
  rm,
  symlink,
  rename,
} from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
// A namespace import, so this file still loads where DG-389's export is missing.
import * as managedConfig from "../../server/managed/config.mjs";
import { MCP_BODY_BYTES } from "../../server/managed/routes/mcp.mjs";
import { currentRequestId } from "../../server/managed/request-id.mjs";
import { SSO_CALLBACK_PATH } from "../../server/managed/identity-port/better-auth.mjs";
import {
  waitForExit,
  waitForServerStarted,
} from "./helpers/spawned-server.mjs";

const html =
  '<!doctype html><script type="module" src="/assets/app.js"></script><div>Atlas</div>';
const silent = () => {};

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await Promise.all([
    mkdir(join(dir, "dist/assets"), { recursive: true }),
    mkdir(join(dir, "dist/icons/vendor"), { recursive: true }),
    mkdir(join(dir, "dist/workspace"), { recursive: true }),
  ]);
  await Promise.all(
    Object.entries({
      "dist/index.html": html,
      "dist/.atlas-managed-build.json": '{"version":1,"mode":"managed"}',
      "dist/assets/app.js": "console.log('Atlas');",
      "dist/assets/app.css": "body { color: black; }",
      "dist/assets/editor.worker.js": "self.onmessage = () => {};",
      "dist/icons/vendor/cloud.svg": "<svg></svg>",
      "dist/favicon.svg": "<svg></svg>",
      "dist/viewer.template.json": '{"code":"public viewer","css":""}',
      "dist/viewer.live.json": '{"code":"public live figure code"}',
      "dist/viewer.chart.json": '{"code":"public chart page","css":""}',
      "dist/viewer.table.json": '{"code":"public table page","css":""}',
      "dist/.env": "private-secret",
      "dist/assets/app.js.map": "private-source-map",
      "dist/assets/private.yaml": "private-document",
      "dist/assets/private.json": "private-data",
      "dist/unknown.txt": "private-unknown",
      "dist/workspace/customer.yaml": "private-document",
      "outside.js": "private-symlink-content",
    }).map(([path, text]) => writeFile(join(dir, path), text)),
  );
  return { dir, distDir: join(dir, "dist") };
}

async function running(t, options = {}) {
  const files = await fixture(t);
  const server = await createManagedServer({
    config: { ...loadManagedConfig({}), distDir: files.distDir, port: 0 },
    logger: silent,
    ...options,
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => shutdownManagedServer(server, { graceMs: 100 }));
  return { ...files, server, port: server.address().port };
}

function call(
  port,
  path = "/",
  { method = "GET", headers = {}, body, agent = false } = {},
) {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path, method, headers, agent },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString(),
          }),
        );
        res.on("error", reject);
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

function raw(port, target) {
  return rawHttp(
    port,
    `GET ${target} HTTP/1.1\r\nHost: localhost\r\nAccept: text/html\r\nConnection: close\r\n\r\n`,
  );
}

function rawHttp(port, message) {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: "127.0.0.1", port }, () =>
      socket.write(message),
    );
    let body = "";
    socket.setTimeout(2000, () =>
      socket.destroy(new Error("raw request timeout")),
    );
    socket.on("data", (chunk) => {
      body += chunk.toString();
    });
    socket.on("error", reject);
    socket.on("close", () => resolve(body));
  });
}

function assertError(response, status, code) {
  assert.equal(response.status, status);
  const error = JSON.parse(response.body);
  assert.deepEqual(Object.keys(error).sort(), ["code", "error", "requestId"]);
  assert.equal(error.code, code);
  assert.equal(error.requestId, response.headers["x-request-id"]);
  return error;
}

test("managed configuration is explicit, bounded, and does not derive readiness from tenant or secrets", () => {
  const config = loadManagedConfig({
    ENTRA_TENANT_ID: "tenant",
    DATABASE_URL: "secret",
  });
  assert.equal(config.host, "127.0.0.1");
  assert.equal(config.port, 6181);
  assert.equal(config.releaseVersion, null);
  assert.equal(config.releaseCommit, null);
  assert.deepEqual(config.release, {
    version: null,
    build: null,
    commit: null,
  });
  assert.equal(config.identity, undefined);
  assert.equal(
    loadManagedConfig({
      ATLAS_HOST: "0.0.0.0",
      PORT: "8080",
      ATLAS_RELEASE_VERSION: "1.2.3",
      ATLAS_RELEASE_COMMIT: "abc123",
    }).port,
    8080,
  );
  for (const port of ["0", "65536", "8080junk", "", "-1", "1.2"])
    assert.throws(() => loadManagedConfig({ PORT: port }), /Invalid PORT/);
  assert.throws(
    () => loadManagedConfig({ ATLAS_HOST: "host\nsecret" }),
    /Invalid ATLAS_HOST/,
  );
  assert.throws(
    () => loadManagedConfig({ ATLAS_RELEASE_VERSION: "secret\nvalue" }),
    /Invalid release/,
  );
});

test("DG-389: the release names the image's version, build and commit; the deploy-time name and commit win", () => {
  const commit = "0123456789abcdef0123456789abcdef01234567";
  const deployed = "fedcba9876543210fedcba9876543210fedcba98";
  // Baked into the image only (a locally built image, never rolled out).
  const image = {
    ATLAS_VERSION: "0.1.0-rc.2+meta.1",
    ATLAS_BUILD: "1.260105.30507",
    ATLAS_COMMIT: commit,
  };
  const baked = loadManagedConfig(image);
  assert.deepEqual(baked.release, {
    version: "0.1.0-rc.2+meta.1",
    build: "1.260105.30507",
    commit,
  });
  // The announcements' and feedback's key stays the deploy-time name only.
  assert.equal(baked.releaseVersion, null);
  assert.equal(baked.releaseCommit, null);
  assert.deepEqual(managedConfig.releaseFromEnv(image), baked.release);
  // Rolled out: the release workflow's name and commit win over the image's.
  const rolled = loadManagedConfig({
    ...image,
    ATLAS_RELEASE_VERSION: "1.261124.120000",
    ATLAS_RELEASE_COMMIT: deployed,
  });
  assert.deepEqual(rolled.release, {
    version: "0.1.0-rc.2+meta.1",
    build: "1.261124.120000",
    commit: deployed,
  });
  assert.equal(rolled.releaseVersion, "1.261124.120000");
  // An empty value is unset, so the next source answers.
  assert.deepEqual(
    loadManagedConfig({
      ...image,
      ATLAS_VERSION: "",
      ATLAS_RELEASE_VERSION: "",
      ATLAS_RELEASE_COMMIT: "",
    }).release,
    { version: null, build: "1.260105.30507", commit },
  );
  assert.ok(Object.isFrozen(rolled.release));
  for (const name of ["ATLAS_VERSION", "ATLAS_BUILD", "ATLAS_COMMIT"])
    for (const value of ["1.0.0\nX-Injected: 1", "<b>1</b>", "x".repeat(129)])
      assert.throws(
        () => loadManagedConfig({ [name]: value }),
        /Invalid release metadata/,
        `${name}=${JSON.stringify(value)}`,
      );
});

test("DG-522: the edition names an edition image's id and version; none is null, an empty value is unset, a malformed one refused", () => {
  const edition = { ATLAS_EDITION: "acme", ATLAS_EDITION_VERSION: "2.3.0" };
  const config = loadManagedConfig(edition);
  assert.deepEqual(config.edition, { name: "acme", version: "2.3.0" });
  assert.ok(Object.isFrozen(config.edition));
  assert.deepEqual(managedConfig.editionFromEnv(edition), config.edition);
  // Atlas's own image sets neither.
  assert.deepEqual(loadManagedConfig({}).edition, {
    name: null,
    version: null,
  });
  assert.deepEqual(
    loadManagedConfig({ ...edition, ATLAS_EDITION_VERSION: "" }).edition,
    { name: "acme", version: null },
  );
  for (const name of ["ATLAS_EDITION", "ATLAS_EDITION_VERSION"])
    for (const value of ["acme\nX-Injected: 1", "<b>1</b>", "x".repeat(129)])
      assert.throws(
        () => loadManagedConfig({ [name]: value }),
        /Invalid release metadata/,
        `${name}=${JSON.stringify(value)}`,
      );
});

test("real server exposes liveness and release metadata while session, all local APIs, and MCP stay closed", async (t) => {
  const { port } = await running(t);
  const live = await call(port, "/health/live");
  assert.deepEqual(JSON.parse(live.body), { status: "live", mode: "managed" });
  assertError(await call(port, "/health/ready"), 503, "service-unavailable");
  assert.deepEqual(JSON.parse((await call(port, "/api/version")).body), {
    version: 1,
    mode: "managed",
    releaseVersion: null,
    releaseCommit: null,
    release: { version: null, build: null, commit: null },
    // DG-522: Atlas's own image is no edition; the member is there, with nulls.
    edition: { name: null, version: null },
  });
  for (const path of [
    "/api",
    "/api/session",
    "/api/workspace/tree",
    "/api/catalog/all",
    "/api/documents/private/export",
    "/api/unknown",
    "/API/session",
    "/%61pi/session",
  ]) {
    for (const method of ["GET", "POST", "OPTIONS", "DELETE"])
      assertError(
        await call(port, path, {
          method,
          headers: {
            Cookie: "atlas-session=forged",
            Authorization: "Bearer forged",
          },
        }),
        401,
        "authentication-required",
      );
  }
  // Hosted MCP (DG-82): only the exact target /mcp is the endpoint. Without
  // a composed MCP adapter a POST is 503 mcp-disabled with a JSON-RPC body,
  // whatever credential it carries; other methods are 405; every other path
  // under /mcp is 404.
  const body = '{"jsonrpc":"2.0","id":1,"method":"tools/list"}';
  const disabled = await call(port, "/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: "__Host-atlas_session=forged",
      Authorization: "Bearer forged",
    },
    body,
  });
  assert.equal(disabled.status, 503, disabled.body);
  const rpc = JSON.parse(disabled.body);
  assert.equal(rpc.jsonrpc, "2.0");
  assert.equal(rpc.id, null);
  assert.equal(rpc.error.data.code, "mcp-disabled");
  assert.equal(rpc.error.data.requestId, disabled.headers["x-request-id"]);
  assert.equal(disabled.headers["cache-control"], "no-store");
  const get = await call(port, "/mcp");
  assert.equal(get.status, 405);
  assert.equal(get.headers.allow, "POST");
  for (const path of ["/mcp/tools", "/MCP", "/%6dcp", "/mcp?x=1", "/mcp/"])
    for (const method of ["GET", "POST"])
      assertError(
        await call(port, path, {
          method,
          headers: { "Content-Type": "application/json" },
          body: method === "POST" ? body : undefined,
        }),
        404,
        "not-found",
      );
});

test("readiness probes all real dependency interfaces and cannot grant API access", async (t) => {
  let available = true;
  const calls = [];
  const dependencies = Object.fromEntries(
    ["identity", "policy", "store"].map((name) => [
      name,
      {
        health: async ({ signal }) => {
          calls.push(name);
          assert.equal(signal instanceof AbortSignal, true);
          return available;
        },
      },
    ]),
  );
  const { port } = await running(t, { dependencies });
  // Ready names the hosted MCP state: disabled without a built adapter,
  // whatever object sits in its place.
  assert.deepEqual(JSON.parse((await call(port, "/health/ready")).body), {
    status: "ready",
    mode: "managed",
    mcp: "disabled",
  });
  assert.deepEqual(calls.sort(), ["identity", "policy", "store"]);
  dependencies.mcp = { protocol: {}, limiter: {} };
  assert.equal(
    JSON.parse((await call(port, "/health/ready")).body).mcp,
    "disabled",
  );
  delete dependencies.mcp;
  assertError(await call(port, "/api/session"), 401, "authentication-required");
  available = false;
  assertError(await call(port, "/health/ready"), 503, "service-unavailable");
  dependencies.policy.health = async () => {
    throw new Error("secret database token /private/path");
  };
  const failed = assertError(
    await call(port, "/health/ready"),
    503,
    "service-unavailable",
  );
  assert.equal(JSON.stringify(failed).includes("secret"), false);
  dependencies.policy.health = async () => ({ ready: true });
  available = true;
  assertError(await call(port, "/health/ready"), 503, "service-unavailable");
  delete dependencies.policy;
  assertError(await call(port, "/health/ready"), 503, "service-unavailable");
});

test("DG-81: work inside a request sees the validated or generated request ID, never the raw header", async (t) => {
  const seen = [];
  const dependencies = Object.fromEntries(
    ["identity", "policy", "store"].map((name) => [
      name,
      {
        health: async () => {
          if (name === "store") seen.push(currentRequestId());
          return true;
        },
      },
    ]),
  );
  const { port } = await running(t, { dependencies });
  const kept = await call(port, "/health/ready", {
    headers: { "X-Request-Id": "edge-81.valid_id" },
  });
  assert.equal(kept.headers["x-request-id"], "edge-81.valid_id");
  const raw = "-leading-dash-is-refused";
  const replaced = await call(port, "/health/ready", {
    headers: { "X-Request-Id": raw },
  });
  assert.notEqual(replaced.headers["x-request-id"], raw);
  assert.deepEqual(seen, [
    "edge-81.valid_id",
    replaced.headers["x-request-id"],
  ]);
  // Outside a request there is no ID.
  assert.equal(currentRequestId(), null);
});

test("hung health probes expire and receive cancellation while liveness remains independent", async (t) => {
  let aborted = false;
  const dependencies = {
    identity: {
      health: ({ signal }) =>
        new Promise((resolve) =>
          signal.addEventListener("abort", () => {
            aborted = true;
            resolve(false);
          }),
        ),
    },
    policy: { health: async () => true },
    store: { health: async () => true },
  };
  const { port } = await running(t, { dependencies, probeTimeoutMs: 30 });
  assertError(await call(port, "/health/ready"), 503, "service-unavailable");
  assert.equal(aborted, true);
  assert.equal((await call(port, "/health/live")).status, 200);
});

test("GET/HEAD assets, worker scripts, MIME, navigation fallback, and security headers", async (t) => {
  const { port } = await running(t);
  for (const [path, type] of [
    ["/", "text/html"],
    ["/assets/app.js", "text/javascript"],
    ["/assets/app.css", "text/css"],
    ["/assets/editor.worker.js", "text/javascript"],
    ["/icons/vendor/cloud.svg", "image/svg+xml"],
    ["/viewer.template.json", "application/json"],
    ["/viewer.live.json", "application/json"],
    ["/viewer.chart.json", "application/json"],
    ["/viewer.table.json", "application/json"],
    ["/favicon.svg", "image/svg+xml"],
  ]) {
    const response = await call(port, path);
    assert.equal(response.status, 200, path);
    assert.equal(response.headers["content-type"].startsWith(type), true);
    assert.equal(response.headers["x-content-type-options"], "nosniff");
    assert.equal(response.headers["x-frame-options"], "DENY");
    assert.equal(response.headers["cache-control"], "no-store");
    assert.match(
      response.headers["content-security-policy"],
      /worker-src 'self' blob:/,
    );
    assert.match(
      response.headers["content-security-policy"],
      /frame-ancestors 'none'/,
    );
    assert.equal(response.headers["access-control-allow-origin"], undefined);
    const head = await call(port, path, { method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal(head.body, "");
    assert.equal(
      Number(head.headers["content-length"]),
      Buffer.byteLength(response.body),
    );
  }
  const navigation = {
    headers: {
      Accept: "text/html,application/xhtml+xml;q=0.9",
      "Sec-Fetch-Dest": "document",
      "Sec-Fetch-Mode": "navigate",
    },
  };
  assert.equal(
    (await call(port, "/diagrams/public-id", navigation)).body,
    html,
  );
  assertError(await call(port, "/diagrams/public-id"), 404, "not-found");
  assertError(
    await call(port, "/diagrams/public-id", {
      headers: { Accept: "text/html", "Sec-Fetch-Dest": "script" },
    }),
    404,
    "not-found",
  );
  assertError(
    await call(port, "/diagrams/public-id", {
      headers: { Accept: "text/html", "Sec-Fetch-Mode": "cors" },
    }),
    404,
    "not-found",
  );
  for (const path of [
    "/assets/missing.js",
    "/assets/missing",
    "/icons/missing",
    "/missing.js",
    "/unknown.txt",
    "/health/missing",
    "/workspace/customer.yaml",
    "/catalog",
    "/source",
    "/src/main.tsx",
    "/server/start.mjs",
    "/assets/app.js.map",
    "/assets/private.yaml",
    "/assets/private.json",
  ])
    assertError(await call(port, path, navigation), 404, "not-found");
  assertError(
    await call(port, "/", { method: "POST" }),
    405,
    "method-not-allowed",
  );
});

test("raw traversal, encoded separators, nulls, and invalid targets cannot normalize into served assets", async (t) => {
  const { port } = await running(t);
  for (const target of [
    "/../outside.js",
    "/assets/../index.html",
    "/%2e%2e/outside.js",
    "/assets/%2e%2e/index.html",
    "/%252e%252e/outside.js",
    "/assets%5c..%5coutside.js",
    "/assets\\..\\outside.js",
    "/assets/app.js%00",
    "/.env",
    "/%2eenv",
    "/assets//app.js",
    "//assets/app.js",
    "/%ZZ",
    "http://localhost/assets/app.js",
  ]) {
    const response = await raw(port, target);
    assert.match(response, /^HTTP\/1\.1 400/, target);
    assert.equal(response.includes("private-"), false, target);
    assert.equal(response.includes("<div>Atlas</div>"), false, target);
  }
});

test("malformed HTTP, oversized headers, tunneling, and upgrades return sanitized structured failures", async (t) => {
  const { port } = await running(t);
  const requests = [
    [
      "GET / HTTP/1.1\r\nHost: localhost\r\nInvalid Header: secret-value\r\n\r\n",
      400,
    ],
    [
      "POST /api/session HTTP/1.1\r\nHost: localhost\r\nContent-Length: 0\r\nContent-Length: 1\r\n\r\n",
      400,
    ],
    [
      `GET / HTTP/1.1\r\nHost: localhost\r\nX-Forged: ${"x".repeat(20000)}\r\n\r\n`,
      431,
    ],
    [
      "CONNECT secret.example:443 HTTP/1.1\r\nHost: secret.example\r\n\r\n",
      400,
    ],
    [
      "GET /api/session HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n",
      400,
    ],
  ];
  for (const [message, status] of requests) {
    const response = await rawHttp(port, message);
    assert.match(response, new RegExp(`^HTTP/1.1 ${status}`));
    const body = JSON.parse(response.split("\r\n\r\n")[1]);
    assert.deepEqual(Object.keys(body).sort(), ["code", "error", "requestId"]);
    assert.equal(response.includes("secret-value"), false);
    assert.equal(response.includes("secret.example"), false);
  }
  assert.equal((await call(port, "/health/live")).status, 200);
});

test("startup and request-time symlinks, file replacements, and unlisted files remain private", async (t) => {
  const files = await fixture(t);
  await symlink(
    join(files.dir, "outside.js"),
    join(files.distDir, "assets/leak.js"),
  );
  await symlink(join(files.dir), join(files.distDir, "icons/leak"));
  const server = await createManagedServer({
    config: { ...loadManagedConfig({}), distDir: files.distDir },
    logger: silent,
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => shutdownManagedServer(server, { graceMs: 100 }));
  const port = server.address().port;
  assertError(await call(port, "/assets/leak.js"), 404, "not-found");
  assertError(await call(port, "/icons/leak/outside.js"), 404, "not-found");
  await writeFile(join(files.distDir, "assets/new.js"), "private-unlisted");
  assertError(await call(port, "/assets/new.js"), 404, "not-found");
  await rm(join(files.distDir, "assets/app.js"));
  await symlink(
    join(files.dir, "outside.js"),
    join(files.distDir, "assets/app.js"),
  );
  const replaced = await call(port, "/assets/app.js");
  assert.equal([404, 503].includes(replaced.status), true);
  assert.equal(replaced.body.includes("private-symlink-content"), false);
  await rename(
    join(files.distDir, "icons"),
    join(files.distDir, "icons-original"),
  );
  await symlink(join(files.dir), join(files.distDir, "icons"));
  const replacedDirectory = await call(port, "/icons/vendor/cloud.svg");
  assert.equal([404, 503].includes(replacedDirectory.status), true);
});

test("missing frontend or symlinked build roots fail startup", async (t) => {
  const { dir, distDir } = await fixture(t);
  await rm(join(distDir, "index.html"));
  await assert.rejects(
    createManagedServer({ config: { ...loadManagedConfig({}), distDir } }),
    /entry is unavailable/,
  );
  const link = join(dir, "linked-dist");
  await symlink(distDir, link);
  await assert.rejects(
    createManagedServer({
      config: { ...loadManagedConfig({}), distDir: link },
    }),
    /symlink/,
  );
});

test("managed startup requires an exact bounded regular build marker with no environment bypass", async (t) => {
  const { dir, distDir } = await fixture(t);
  const markerPath = join(distDir, ".atlas-managed-build.json");
  const config = {
    ...loadManagedConfig({
      ATLAS_DIST_DIR: distDir,
      ATLAS_MODE: "managed",
      ATLAS_SKIP_BUILD_MARKER: "true",
    }),
    distDir,
  };
  await rm(markerPath);
  await assert.rejects(createManagedServer({ config }), /Managed build marker/);
  for (const content of [
    "",
    "{",
    "null",
    "[]",
    "true",
    '"managed"',
    '{"version":"1","mode":"managed"}',
    '{"version":1,"mode":"local"}',
    '{"version":1}',
    '{"version":2,"mode":"managed"}',
    '{"version":1,"mode":"managed","extra":true}',
    '{"version":1,"mode":"managed"}' + " ".repeat(129),
  ]) {
    await writeFile(markerPath, content);
    await assert.rejects(
      createManagedServer({ config }),
      /Managed build marker/,
      content,
    );
  }
  await rm(markerPath);
  await writeFile(
    join(dir, "valid-marker.json"),
    '{"version":1,"mode":"managed"}',
  );
  await symlink(join(dir, "valid-marker.json"), markerPath);
  await assert.rejects(createManagedServer({ config }), /Managed build marker/);
  await rm(markerPath);
  await mkdir(markerPath);
  await assert.rejects(createManagedServer({ config }), /Managed build marker/);
});

test("legitimate managed marker permits listening HTTP but the marker remains inaccessible", async (t) => {
  const { port } = await running(t);
  assert.equal((await call(port, "/")).body, html);
  for (const path of [
    "/.atlas-managed-build.json",
    "/%2eatlas-managed-build.json",
  ])
    assertError(
      await call(port, path, { headers: { Accept: "text/html" } }),
      400,
      "invalid-request",
    );
  const head = await call(port, "/.atlas-managed-build.json", {
    method: "HEAD",
  });
  assert.equal(head.status, 400);
  assert.equal(head.body, "");
});

test("managed executable refuses ordinary local assets before listening or serving bundled private data", async (t) => {
  const { distDir } = await fixture(t);
  const reservation = await createManagedServer({
    config: { ...loadManagedConfig({}), distDir },
    logger: silent,
  });
  await new Promise((resolve) => reservation.listen(0, "127.0.0.1", resolve));
  const port = reservation.address().port;
  await shutdownManagedServer(reservation);
  await rm(join(distDir, ".atlas-managed-build.json"));
  await writeFile(
    join(distDir, "index.html"),
    '<script src="/assets/private-local.js"></script>',
  );
  await writeFile(
    join(distDir, "assets/private-local.js"),
    "private-workspace-customer-data",
  );
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL("../../server/managed/start.mjs", import.meta.url))],
    {
      env: {
        ...process.env,
        ATLAS_HOST: "127.0.0.1",
        PORT: String(port),
        ATLAS_DIST_DIR: distDir,
        ATLAS_SKIP_BUILD_MARKER: "true",
        ATLAS_ALLOW_LOCAL_BUILD: "true",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  t.after(() => {
    if (child.exitCode === null) child.kill("SIGKILL");
  });
  let output = "";
  child.stdout.on("data", (chunk) => {
    output += chunk.toString();
  });
  child.stderr.on("data", (chunk) => {
    output += chunk.toString();
  });
  // A generous bound: the whole suite may be starting processes at once.
  const exited = await waitForExit(child, { output: () => output });
  assert.deepEqual(exited, [1, null]);
  assert.deepEqual(JSON.parse(output.trim()), {
    event: "server-failed",
    code: "startup-failed",
  });
  assert.equal(output.includes("server-started"), false);
  assert.equal(output.includes("private-workspace-customer-data"), false);
  assert.equal(output.includes(distDir), false);
  await assert.rejects(call(port, "/"), /ECONNREFUSED/);
});

test("managed executable refuses to start on an ATLAS_MAIL that names no adapter and logs the setting and its value (DG-403, owner 2026-11-30)", async (t) => {
  const { distDir } = await fixture(t);
  // A free loopback port, so that a server that did start would answer.
  const reservation = createNetServer();
  await new Promise((resolve) => reservation.listen(0, "127.0.0.1", resolve));
  const port = reservation.address().port;
  await new Promise((resolve) => reservation.close(resolve));
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL("../../server/managed/start.mjs", import.meta.url))],
    {
      env: {
        ...process.env,
        ATLAS_HOST: "127.0.0.1",
        PORT: String(port),
        ATLAS_DIST_DIR: distDir,
        ATLAS_MAIL: "smpt",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  t.after(() => {
    if (child.exitCode === null) child.kill("SIGKILL");
  });
  let output = "";
  child.stdout.on("data", (chunk) => {
    output += chunk.toString();
  });
  child.stderr.on("data", (chunk) => {
    output += chunk.toString();
  });
  const exited = await waitForExit(child, { output: () => output });
  assert.deepEqual(exited, [1, null]);
  assert.deepEqual(JSON.parse(output.trim()), {
    event: "server-failed",
    code: "startup-failed",
    reason: "invalid-setting",
    setting: "ATLAS_MAIL",
    value: "smpt",
  });
  assert.equal(output.includes("server-started"), false);
  await assert.rejects(call(port, "/"), /ECONNREFUSED/);
});

test("correlation IDs and logs exclude forged tokens, query values, paths, and bodies", async (t) => {
  const entries = [];
  const { port } = await running(t, { logger: (entry) => entries.push(entry) });
  const response = await call(port, "/api/session?token=query-secret", {
    headers: {
      "X-Request-Id": "valid-id_123",
      Authorization: "Bearer bearer-secret",
      Cookie: "secret=cookie-secret",
      Origin: "https://hostile.example",
    },
  });
  assert.equal(
    assertError(response, 401, "authentication-required").requestId,
    "valid-id_123",
  );
  const invalid = await call(port, "/api/session", {
    headers: { "X-Request-Id": "secret/id?value" },
  });
  assert.match(invalid.headers["x-request-id"], /^[a-f0-9-]{36}$/);
  await call(port, "/api/documents/private-resource", {
    method: "POST",
    body: "document-body-secret",
  });
  const logs = JSON.stringify(entries);
  for (const privateText of [
    "query-secret",
    "bearer-secret",
    "cookie-secret",
    "document-body-secret",
    "private-resource",
    "hostile.example",
    "secret/id?value",
  ])
    assert.equal(logs.includes(privateText), false, privateText);
  assert.equal(
    entries.some(
      (entry) =>
        entry.requestId === "valid-id_123" &&
        entry.route === "session" &&
        entry.status === 401,
    ),
    true,
  );
});

test("request bounds, method restrictions, and HEAD health/error responses", async (t) => {
  const { port, server } = await running(t);
  assert.equal(server.requestTimeout, 15000);
  assert.equal(server.headersTimeout, 10000);
  assert.equal(server.keepAliveTimeout, 5000);
  assert.equal(server.maxRequestsPerSocket, 0);
  assert.equal(server.maxHeadersCount, 100);
  assertError(
    await call(port, "/api/session", {
      method: "POST",
      headers: { "Content-Length": "65537" },
    }),
    413,
    "request-too-large",
  );
  assertError(
    await call(port, "/health/live", {
      method: "GET",
      body: "body",
      headers: { "Content-Length": "4" },
    }),
    400,
    "body-not-supported",
  );
  assertError(
    await call(port, "/health/live", {
      method: "OPTIONS",
      headers: { Origin: "https://hostile.example" },
    }),
    405,
    "method-not-allowed",
  );
  for (const [path, status] of [
    ["/health/live", 200],
    ["/health/ready", 503],
    ["/api/session", 401],
    ["/mcp", 405],
  ]) {
    const response = await call(port, path, { method: "HEAD" });
    assert.equal(response.status, status);
    assert.equal(response.body, "");
    assert.equal(Number(response.headers["content-length"]) > 0, true);
  }
  // POST /mcp may carry the endpoint's own body (4 MiB + 64 KiB); a larger
  // declared body is a JSON-RPC 413 before any credential is examined, and
  // the endpoint's limit is not every route's.
  const tooLarge = await call(port, "/mcp", {
    method: "POST",
    headers: { "Content-Length": String(MCP_BODY_BYTES + 1) },
  });
  assert.equal(tooLarge.status, 413);
  assert.equal(JSON.parse(tooLarge.body).error.data.code, "request-too-large");
  const accepted = await call(port, "/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Content-Length": String(MCP_BODY_BYTES),
    },
  });
  assert.equal(accepted.status, 503, "within the limit: the route answers");
  assertError(
    await call(port, "/api/session", {
      method: "POST",
      headers: { "Content-Length": String(MCP_BODY_BYTES) },
    }),
    413,
    "request-too-large",
  );
  const getTooLarge = await call(port, "/mcp", {
    method: "GET",
    headers: { "Content-Length": "65537" },
  });
  assert.equal(getTooLarge.status, 413);
});

function pipelineResponses(rawResponse) {
  const responses = [];
  let remaining = rawResponse;
  while (remaining) {
    const headerEnd = remaining.indexOf("\r\n\r\n");
    assert.notEqual(headerEnd, -1, "response headers must be complete");
    const [statusLine, ...headerLines] = remaining
      .slice(0, headerEnd)
      .split("\r\n");
    const headers = Object.fromEntries(
      headerLines.map((line) => {
        const colon = line.indexOf(":");
        return [
          line.slice(0, colon).toLowerCase(),
          line.slice(colon + 1).trim(),
        ];
      }),
    );
    assert.match(
      headers["content-length"] ?? "",
      /^\d+$/,
      "every managed response has a bounded content length",
    );
    const bodyStart = headerEnd + 4;
    const bodyEnd = bodyStart + Number(headers["content-length"]);
    responses.push({
      status: Number(statusLine.split(" ")[1]),
      headers,
      body: remaining.slice(bodyStart, bodyEnd),
    });
    remaining = remaining.slice(bodyEnd);
  }
  return responses;
}

test("pipelined requests beyond the socket limit receive one structured correlated secured denial in response order", async (t) => {
  const dependencies = Object.fromEntries(
    ["identity", "policy", "store"].map((name) => [
      name,
      {
        health: () =>
          new Promise((resolve) => setTimeout(() => resolve(true), 20)),
      },
    ]),
  );
  const { port } = await running(t, {
    dependencies,
    maxRequestsPerConnection: 1,
  });
  const wire = await rawHttp(
    port,
    "GET /health/ready HTTP/1.1\r\nHost: localhost\r\n\r\n" +
      "GET /api/session?token=private-query HTTP/1.1\r\nHost: localhost\r\nX-Request-Id: limit-request-2\r\nConnection: close\r\n\r\n",
  );
  const responses = pipelineResponses(wire);
  assert.equal(responses.length, 2);
  assert.deepEqual(JSON.parse(responses[0].body), {
    status: "ready",
    mode: "managed",
    mcp: "disabled",
  });
  assert.equal(responses[0].status, 200);
  const denied = responses[1];
  assert.equal(
    assertError(denied, 503, "connection-request-limit").requestId,
    "limit-request-2",
  );
  assert.equal(denied.headers.connection, "close");
  for (const header of [
    "content-security-policy",
    "x-content-type-options",
    "x-frame-options",
    "referrer-policy",
    "permissions-policy",
    "cross-origin-resource-policy",
    "cache-control",
  ])
    assert.equal(denied.headers[header], responses[0].headers[header], header);
  assert.equal(wire.includes("private-query"), false);
});

test("default connection bound allows exactly 100 managed requests then securely denies the 101st", async (t) => {
  const { port } = await running(t);
  const requests =
    "GET /health/live HTTP/1.1\r\nHost: localhost\r\n\r\n".repeat(100) +
    "GET /api/session HTTP/1.1\r\nHost: localhost\r\nX-Request-Id: bad/id\r\n\r\n";
  const responses = pipelineResponses(await rawHttp(port, requests));
  assert.equal(responses.length, 101);
  assert.equal(
    responses.slice(0, 100).every((response) => response.status === 200),
    true,
  );
  const denied = responses[100];
  assertError(denied, 503, "connection-request-limit");
  assert.match(denied.headers["x-request-id"], /^[a-f0-9-]{36}$/);
  assert.equal(denied.headers.connection, "close");
  assert.equal(denied.headers["x-content-type-options"], "nosniff");
});

test("shutdown refuses readiness during an active probe and drains idempotently", async (t) => {
  let release;
  let entered;
  const probing = new Promise((resolve) => {
    entered = resolve;
  });
  const dependencies = {
    identity: {
      health: () => {
        entered();
        return new Promise((resolve) => {
          release = resolve;
        });
      },
    },
    policy: { health: async () => true },
    store: { health: async () => true },
  };
  const { port, server } = await running(t, { dependencies });
  const pending = call(port, "/health/ready");
  await probing;
  const closing = shutdownManagedServer(server, { graceMs: 500 });
  assert.equal(shutdownManagedServer(server), closing);
  release(true);
  assertError(await pending, 503, "service-unavailable");
  await closing;
  assert.equal(server.listening, false);
  await assert.rejects(call(port, "/health/live"), /ECONNREFUSED/);
});

test("shutdown bounds stalled connections", async (t) => {
  const { port, server } = await running(t);
  const socket = connect({ host: "127.0.0.1", port });
  socket.on("error", (error) => assert.equal(error.code, "ECONNRESET"));
  await once(socket, "connect");
  socket.write("GET /health/live HTTP/1.1\r\nHost:");
  await new Promise((resolve) => setImmediate(resolve));
  const closed = new Promise((resolve) => socket.once("close", resolve));
  await shutdownManagedServer(server, { graceMs: 20 });
  await closed;
  assert.equal(server.listening, false);
});

test("executable starts without Vite or adapters, reports sanitized release information, and handles SIGTERM", async (t) => {
  const { distDir } = await fixture(t);
  const reservation = await createManagedServer({
    config: { ...loadManagedConfig({}), distDir },
    logger: silent,
  });
  await new Promise((resolve) => reservation.listen(0, "127.0.0.1", resolve));
  const port = reservation.address().port;
  await shutdownManagedServer(reservation);
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL("../../server/managed/start.mjs", import.meta.url))],
    {
      env: {
        ...process.env,
        ATLAS_HOST: "127.0.0.1",
        PORT: String(port),
        ATLAS_DIST_DIR: distDir,
        ATLAS_RELEASE_VERSION: "1.2.3",
        ATLAS_RELEASE_COMMIT: "abc123",
        ATLAS_VERSION: "0.1.0",
        ATLAS_BUILD: "1.260105.30507",
        ATLAS_COMMIT: "0123456789abcdef0123456789abcdef01234567",
        ATLAS_EDITION: "acme",
        ATLAS_EDITION_VERSION: "2.3.0-rc.1",
        ENTRA_TENANT_ID: "configured-but-unverified",
        DATABASE_URL: "secret-unverified",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  t.after(() => {
    if (child.exitCode === null) child.kill("SIGKILL");
  });
  let logs = "";
  child.stdout.on("data", (chunk) => {
    logs += chunk.toString();
  });
  // A generous bound: the whole suite may be starting processes at once.
  await waitForServerStarted(child, { output: () => logs });
  assert.equal((await call(port, "/")).body, html);
  assert.deepEqual(JSON.parse((await call(port, "/api/version")).body), {
    version: 1,
    mode: "managed",
    releaseVersion: "1.2.3",
    releaseCommit: "abc123",
    // DG-389: the deploy-time name and commit win over the image's build and commit.
    release: { version: "0.1.0", build: "1.2.3", commit: "abc123" },
    // DG-522: an edition image's own id and version, beside the Atlas release.
    edition: { name: "acme", version: "2.3.0-rc.1" },
  });
  assertError(await call(port, "/health/ready"), 503, "service-unavailable");
  const exited = waitForExit(child, { output: () => logs });
  child.kill("SIGTERM");
  assert.deepEqual(await exited, [0, null]);
  assert.equal(logs.includes("secret-unverified"), false);
  assert.equal(logs.includes("server-stopping"), true);
  // DG-81: the start line names the running release, so the logs show which
  // version answered.
  const started = logs
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .find((entry) => entry.event === "server-started");
  assert.equal(started.releaseVersion, "1.2.3");
  assert.equal(started.releaseCommit, "abc123");
  assert.deepEqual(started.release, {
    version: "0.1.0",
    build: "1.2.3",
    commit: "abc123",
  });
});

// DG-399 D7a: an administrator's test sign-in returns to the address a
// real single sign-on uses; the server hands a GET with the binding cookie
// to the sign-in settings services before identity sees it.
test("a single sign-on callback with the test sign-in's cookie reaches the sign-in settings services", async (t) => {
  const seen = [];
  const signInSettings = {
    async completeTest(input) {
      seen.push(input);
      return { result: { kind: "success", message: "The test worked." } };
    },
  };
  const { port } = await running(t, { dependencies: { signInSettings } });
  const binding = "d".repeat(43);
  const path = `${SSO_CALLBACK_PATH}?code=c&state=pending-state`;
  // Without the cookie the callback is identity's: the services never see it.
  await call(port, path);
  assert.deepEqual(seen, []);
  const response = await call(port, path, {
    headers: { Cookie: `__Host-atlas_sign_in_probe=${binding}` },
  });
  assert.equal(response.status, 303, response.body);
  assert.equal(response.headers.location, "/administration/sign-in-test");
  assert.deepEqual(seen, [
    {
      path: SSO_CALLBACK_PATH,
      search: "?code=c&state=pending-state",
      binding,
    },
  ]);
});
