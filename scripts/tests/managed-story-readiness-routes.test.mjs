import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer, request } from "node:http";
import { randomUUID } from "node:crypto";
import {
  failure,
  initializeResponse,
  requestPath,
} from "../../server/managed/http.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { compileRoutes } from "../../server/managed/routes/table.mjs";
import {
  storyReadinessAdapter,
  storyReadinessRoutes,
} from "../../server/managed/routes/story-readiness.mjs";

/**
 * DG-295 GET /api/v1/stories/{documentId}/readiness without a database: the session, adapter,
 * path and query checks run before the service; service refusals map to the contract's
 * statuses (not-found 404, invalid-content 422, capacity 429, anything else 503); the
 * response is `no-store` without an ETag. The report itself is covered by
 * scripts/tests/story-readiness.test.mjs and the DB suite managed-story-readiness.
 */
const SESSION = "S".repeat(43);
const actor = Object.freeze({ id: randomUUID(), sessionId: randomUUID() });
const story = randomUUID();

function fakes(fail) {
  const calls = [];
  const identity = {
    authenticate: async ({ sessionToken }) => {
      if (sessionToken !== SESSION)
        throw new IdentityError("authentication-required");
      return actor;
    },
  };
  const storyReadiness = storyReadinessAdapter({
    readiness: {
      check: async (input) => {
        calls.push(input);
        if (fail) throw fail;
        return { story: input.documentId, view: input.view };
      },
    },
  });
  return { calls, dependencies: { identity, storyReadiness } };
}

async function running(t, dependencies) {
  const match = compileRoutes([storyReadinessRoutes]);
  const server = createServer(async (req, res) => {
    const requestId = initializeResponse(req, res);
    const fail = (status, code, message) =>
      failure(req, res, status, code, message, requestId);
    const path = requestPath(req.url);
    const route = path === null ? null : match(path, req.method);
    if (!route) return fail(418, "unmatched", "No route.");
    try {
      await route.handler({ req, res, requestId, dependencies });
    } catch (error) {
      if (res.headersSent) return res.destroy();
      const mapped = publicError(error);
      fail(mapped.status, mapped.code, mapped.message);
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return server.address().port;
}

function get(port, path, { session = true } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: "127.0.0.1",
        port,
        path,
        method: "GET",
        headers: session ? { Cookie: `__Host-atlas_session=${SESSION}` } : {},
        agent: false,
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString();
          resolve({
            status: res.statusCode,
            headers: res.headers,
            json: text ? JSON.parse(text) : undefined,
          });
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}

const url = (id = story, query = "") =>
  `/api/v1/stories/${id}/readiness${query}`;

test("the readiness route: default view publication-live, every view passes through, no-store", async (t) => {
  const { calls, dependencies } = fakes();
  const port = await running(t, dependencies);
  const plain = await get(port, url());
  assert.equal(plain.status, 200);
  assert.equal(plain.headers["cache-control"], "no-store");
  assert.equal(plain.headers.etag, undefined);
  assert.deepEqual(plain.json, { story, view: "publication-live" });
  for (const view of [
    "publication-live",
    "publication-approved",
    "revision-live",
    "revision-pinned",
  ]) {
    const res = await get(port, url(story, `?view=${view}`));
    assert.equal(res.status, 200);
    assert.equal(res.json.view, view);
  }
  assert.equal(calls.length, 5);
  assert.ok(calls.every((c) => c.actor === actor && c.documentId === story));
  assert.deepEqual(Object.keys(calls[0]).sort(), [
    "actor",
    "documentId",
    "view",
  ]);
});

test("refusals before the service: 401 without a session, 400 for a bad id, view, mode or extra key, 503 without the service", async (t) => {
  const { calls, dependencies } = fakes();
  const port = await running(t, dependencies);
  assert.equal((await get(port, url(), { session: false })).status, 401);
  assert.equal((await get(port, url("not-a-uuid"))).status, 400);
  assert.equal((await get(port, url(story, "?view=live"))).status, 400);
  assert.equal(
    (await get(port, url(story, "?view=revision-live&view=revision-live")))
      .status,
    400,
  );
  assert.equal((await get(port, url(story, "?mode=present"))).status, 400);
  assert.equal(calls.length, 0);
  const bare = await running(t, { identity: dependencies.identity });
  assert.equal((await get(bare, url())).status, 503);
});

test("service refusals: not-found 404 (non-leaking), invalid-content 422, capacity 429, anything else 503", async (t) => {
  for (const [error, status, code] of [
    [new StoreError("not-found"), 404, "not-found"],
    [new StoreError("invalid-content"), 422, "validation-failed"],
    [new StoreError("capacity-exceeded"), 429, "capacity-exceeded"],
    [new StoreError("unavailable"), 503, undefined],
    [new Error("boom"), 503, undefined],
  ]) {
    const port = await running(t, fakes(error).dependencies);
    const res = await get(port, url());
    assert.equal(res.status, status, String(error.code ?? error.message));
    if (code) assert.equal(res.json.code ?? res.json.error?.code, code);
    assert.equal(res.headers["cache-control"], "no-store");
  }
});

test("the adapter refuses a service without check()", () => {
  assert.throws(() => storyReadinessAdapter({}), /readiness service/);
  assert.throws(() => storyReadinessAdapter({ readiness: {} }));
});
