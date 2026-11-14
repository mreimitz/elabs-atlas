import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import test from "node:test";
import {
  createLocalOperationsRoute,
  validStatus,
} from "../../infra/local/operations-gateway.mjs";
import { TransportError } from "../../server/managed/routes/transport.mjs";

const status = () => ({
  updates: {
    repository: "example/atlas",
    tokenConfigured: false,
    automaticChecks: true,
    currentVersion: "local",
    availableVersion: null,
    releaseUrl: null,
    checkedAt: null,
    state: "idle",
    stage: null,
    error: null,
  },
  backup: {
    repository: "",
    branch: "main",
    tokenConfigured: false,
    enabled: false,
    lastRunAt: null,
    lastCommit: null,
    state: "idle",
    error: null,
  },
});
const token = "W".repeat(43);
async function fixture(t, { actor = "admin", fetchImpl, env } = {}) {
  const calls = [];
  const logs = [];
  const handler = createLocalOperationsRoute({
    dependencies: {
      identity: {
        authenticate: async ({ sessionToken }) => {
          if (sessionToken !== "session")
            throw new TransportError(
              401,
              "authentication-required",
              "Authentication is required.",
            );
          return actor;
        },
        assertUnsafe: async ({ origin, csrfToken }) => {
          if (origin !== "http://localhost:8080" || csrfToken !== "csrf")
            throw new TransportError(
              403,
              "csrf-invalid",
              "Request verification failed.",
            );
        },
      },
      admin: {
        gate: async ({ actor }) => {
          if (actor !== "admin")
            throw Object.assign(new Error("denied"), {
              name: "StoreError",
              code: "not-found",
            });
        },
      },
    },
    origin: "http://localhost:8080",
    env: env ?? {
      ATLAS_OPERATIONS_URL: "http://operations:8091",
      ATLAS_OPERATIONS_TOKEN: token,
    },
    logger: (entry) => logs.push(entry),
    fetchImpl: async (...args) => {
      calls.push(args);
      return fetchImpl ? fetchImpl(...args) : Response.json(status());
    },
  });
  const server = createServer(async (req, res) => {
    if (!(await handler(req, res))) {
      res.statusCode = 418;
      res.end();
    }
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => new Promise((done) => server.close(done)));
  const call = (path = "", { method = "GET", headers = {}, body } = {}) =>
    new Promise((done, fail) => {
      const req = request(
        {
          host: "127.0.0.1",
          port: server.address().port,
          path: `/api/v1/local-operations${path}`,
          method,
          headers: {
            host: "localhost:8080",
            cookie: "__Host-atlas_session=session",
            ...headers,
          },
        },
        (res) => {
          const chunks = [];
          res.on("data", (chunk) => chunks.push(chunk));
          res.on("end", () =>
            done({
              status: res.statusCode,
              headers: res.headers,
              text: Buffer.concat(chunks).toString(),
            }),
          );
        },
      );
      req.on("error", fail);
      req.end(body);
    });
  return { call, calls, logs };
}
const mutation = (input = {}) => ({
  method: "POST",
  headers: {
    origin: "http://localhost:8080",
    "x-csrf-token": "csrf",
    "content-type": "application/json",
  },
  body: JSON.stringify(input),
});

test("local operations authenticates and authorizes before accessing worker", async (t) => {
  const admin = await fixture(t);
  const ok = await admin.call();
  assert.equal(ok.status, 200);
  assert.equal(ok.headers["cache-control"], "no-store");
  assert.equal(admin.calls[0][0], "http://operations:8091/v1/status");
  assert.equal(admin.calls[0][1].headers.Authorization, `Bearer ${token}`);
  assert.equal(JSON.stringify(admin.logs).includes(token), false);
  const denied = await fixture(t, { actor: "author" });
  assert.equal((await denied.call()).status, 404);
  assert.equal((await denied.call("/backup/run", mutation())).status, 404);
  assert.equal(denied.calls.length, 0);
  assert.equal((await admin.call("", { headers: { cookie: "" } })).status, 401);
  assert.equal(
    (await admin.call("", { headers: { cookie: "__Host-atlas_session=bad" } }))
      .status,
    401,
  );
});

test("local operations refuses foreign hosts, ambiguous cookies and CSRF failures", async (t) => {
  const { call, calls } = await fixture(t);
  assert.equal(
    (await call("", { headers: { host: "evil.example" } })).status,
    400,
  );
  assert.equal(
    (
      await call("", {
        headers: {
          cookie: "__Host-atlas_session=session; __Host-atlas_session=other",
        },
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await call("/updates/install", {
        ...mutation({ version: "v1.0.0" }),
        headers: { "content-type": "application/json" },
      })
    ).status,
    403,
  );
  assert.equal(calls.length, 0);
});

test("only fixed targets and bounded JSON are proxied", async (t) => {
  const { call, calls } = await fixture(t);
  for (const path of [
    "?target=http://evil",
    "/updates/../backup",
    "/updates/check?x=1",
    "/anything",
  ])
    assert.equal((await call(path, mutation())).status, 404);
  assert.equal(
    (await call("/backup/run", { ...mutation(), body: "[]" })).status,
    400,
  );
  assert.equal(
    (
      await call("/backup/run", {
        ...mutation(),
        body: JSON.stringify({ token: "S".repeat(9000) }),
      })
    ).status,
    413,
  );
  assert.equal(
    (
      await call("/backup/run", {
        ...mutation(),
        headers: { ...mutation().headers, "content-type": "text/plain" },
      })
    ).status,
    400,
  );
  assert.equal(calls.length, 0);
  assert.equal((await call("/backup/run", mutation())).status, 200);
  assert.equal(calls[0][0], "http://operations:8091/v1/backup/run");
});

test("worker errors are non-leaking and malformed/oversized/secret-bearing replies are refused", async (t) => {
  const failure = await fixture(t, {
    fetchImpl: () =>
      Response.json(
        { code: "repository-invalid", error: `secret ${token}` },
        { status: 422 },
      ),
  });
  const answer = await failure.call();
  assert.equal(answer.status, 422);
  assert.equal(answer.text.includes(token), false);
  assert.equal(JSON.parse(answer.text).code, "repository-invalid");
  for (const payload of [
    { ...status(), token },
    { ...status(), updates: { ...status().updates, token } },
    { value: "x".repeat(40000) },
  ]) {
    const service = await fixture(t, {
      fetchImpl: () => Response.json(payload),
    });
    assert.equal((await service.call()).status, 503);
  }
  const offline = await fixture(t, {
    fetchImpl: () => {
      throw new Error(`secret ${token}`);
    },
  });
  const result = await offline.call();
  assert.equal(result.status, 503);
  assert.equal(result.text.includes(token), false);
});

test("unconfigured operations fail closed and status contract is exact", async (t) => {
  const { call, calls } = await fixture(t, { env: {} });
  assert.equal((await call()).status, 503);
  assert.equal(calls.length, 0);
  assert.ok(validStatus(status()));
  assert.equal(
    validStatus({
      ...status(),
      backup: { ...status().backup, enabled: "yes" },
    }),
    false,
  );
});
