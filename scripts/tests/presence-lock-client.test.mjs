import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const {
  module: { createLockClient, isLocked, parseLock },
} = await runnerImport(`${root}/src/presence/lock-client.ts`, {
  root,
  configFile: false,
  logLevel: "error",
});

const ID = "11111111-1111-4111-8111-111111111111";
const TOKEN = "t".repeat(40);
const lockBody = (extra = {}) => ({
  documentId: ID,
  holder: { id: "u1", displayName: "Ada", markerColor: 1 },
  mine: false,
  acquiredAt: null,
  heartbeatAt: null,
  expiresAt: "2026-10-25T10:00:00Z",
  takeoverRequest: null,
  viewers: [],
  heartbeatSeconds: 20,
  expirySeconds: 120,
  ...extra,
});
const reply = (status, body) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status });

function fakeFetch(handler) {
  const calls = [];
  const fetcher = async (url, init = {}) => {
    calls.push({ url, ...init });
    return handler(url, init);
  };
  return { fetcher, calls };
}

const standard = (url, init) =>
  url === "/api/auth/csrf"
    ? reply(200, { token: TOKEN })
    : init.method === "DELETE"
      ? reply(204)
      : reply(200, lockBody({ mine: true }));

test("acquire sends the CSRF token on POST and returns the lock", async () => {
  const { fetcher, calls } = fakeFetch(standard);
  const lock = await createLockClient(fetcher).acquire(ID);
  assert.equal(lock.mine, true);
  const post = calls.find((c) => c.method === "POST");
  assert.equal(post.url, `/api/v1/documents/${ID}/lock`);
  assert.equal(post.headers["X-CSRF-Token"], TOKEN);
});

test("a heartbeat renews with the same POST and reuses the token", async () => {
  const { fetcher, calls } = fakeFetch(standard);
  const client = createLockClient(fetcher);
  await client.acquire(ID);
  await client.acquire(ID);
  assert.equal(calls.filter((c) => c.url === "/api/auth/csrf").length, 1);
  assert.equal(calls.filter((c) => c.method === "POST").length, 2);
});

test("a 409 locked is a LockError naming the holder", async () => {
  const { fetcher } = fakeFetch((url) =>
    url === "/api/auth/csrf"
      ? reply(200, { token: TOKEN })
      : reply(409, {
          code: "locked",
          error: "Ada is editing this.",
          requestId: "r",
        }),
  );
  await assert.rejects(createLockClient(fetcher).acquire(ID), (error) => {
    assert.equal(isLocked(error), true);
    assert.match(error.message, /Ada/);
    return true;
  });
});

test("release sends DELETE; answer sends the request and the choice", async () => {
  const { fetcher, calls } = fakeFetch(standard);
  const client = createLockClient(fetcher);
  await client.release(ID);
  await client.answer(ID, "u2", true);
  assert.equal(
    calls.find((c) => c.method === "DELETE").url,
    `/api/v1/documents/${ID}/lock`,
  );
  const answer = calls.find((c) => c.url.endsWith("/lock/answer"));
  assert.deepEqual(JSON.parse(answer.body), {
    requestedBy: "u2",
    handOver: true,
  });
});

test("pagehide releases with a keepalive DELETE carrying the CSRF header", async () => {
  const { fetcher, calls } = fakeFetch(standard);
  const client = createLockClient(fetcher);
  client.releaseOnPageHide(ID);
  assert.equal(calls.length, 0, "no token yet: nothing to send");
  await client.acquire(ID);
  calls.length = 0;
  client.releaseOnPageHide(ID);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "DELETE");
  assert.equal(calls[0].keepalive, true);
  assert.equal(calls[0].headers["X-CSRF-Token"], TOKEN);
});

test("parseLock keeps the request and viewers, and rejects a non-lock", () => {
  const lock = parseLock(
    lockBody({
      mine: true,
      takeoverRequest: {
        requestedBy: { id: "u2", displayName: "Bo", markerColor: null },
        requestedAt: "2026-10-25T10:00:00Z",
      },
      viewers: [
        { id: "u2", displayName: "Bo", markerColor: null, seenAt: "x" },
      ],
    }),
  );
  assert.equal(lock.takeoverRequest.requestedBy.displayName, "Bo");
  assert.equal(lock.viewers.length, 1);
  assert.throws(() => parseLock({}));
});
