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
import { storyRoutes } from "../../server/managed/routes/stories.mjs";
import { unsafeThenAuthenticate } from "./helpers/unsafe-identity.mjs";

/**
 * DG-227 POST /api/v1/stories without a database: session, Origin and CSRF run before the
 * service, which receives the body unchanged as `input`; 201 with the created Document;
 * service refusals map like the document create's (not-found 404, which is every policy
 * denial; invalid-input 400; invalid-content 422; content-too-large 413); without `writes.createStory` the route is 503.
 * The policy-checked create itself is covered by the DB suite managed-story-create.
 */
const SESSION = "S".repeat(43);
const CSRF = "C".repeat(43);
const ORIGIN = "http://127.0.0.1";
const actor = Object.freeze({ id: randomUUID(), sessionId: randomUUID() });
const body = Object.freeze({
  folderId: randomUUID(),
  title: "Pilot story",
  yaml: "---\npresentation: deck\n---\n\n# One\n",
});

function fakes({ fail, withCreate = true } = {}) {
  const calls = [];
  const identity = {
    authenticateUnsafe(input) {
      return unsafeThenAuthenticate(this, input);
    },
    assertUnsafe: async ({ origin, sessionToken, csrfToken }) => {
      if (sessionToken !== SESSION)
        throw new IdentityError("authentication-required");
      if (origin !== ORIGIN || csrfToken !== CSRF)
        throw new IdentityError("csrf-invalid");
    },
    authenticate: async () => actor,
  };
  const writes = {
    createDocument: async () => {
      throw new Error("the generic create is never called");
    },
    ...(withCreate
      ? {
          createStory: async (input) => {
            calls.push(input);
            if (fail) throw fail;
            return {
              value: {
                id: randomUUID(),
                kind: "story",
                title: input.input.title,
              },
              etag: '"e"',
            };
          },
        }
      : {}),
  };
  return { calls, dependencies: { identity, writes } };
}

async function running(t, dependencies) {
  const match = compileRoutes([storyRoutes]);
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

function post(port, payload, { csrf = CSRF, session = true } = {}) {
  const text = JSON.stringify(payload);
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: "127.0.0.1",
        port,
        path: "/api/v1/stories",
        method: "POST",
        headers: {
          origin: ORIGIN,
          "content-type": "application/json",
          "content-length": Buffer.byteLength(text),
          "x-csrf-token": csrf,
          ...(session ? { cookie: `__Host-atlas_session=${SESSION}` } : {}),
        },
        agent: false,
      },
      (res) => {
        let data = "";
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: data ? JSON.parse(data) : null,
          }),
        );
      },
    );
    req.on("error", reject);
    req.end(text);
  });
}

test("POST /api/v1/stories passes the body to writes.createStory and answers 201 Document", async (t) => {
  const { calls, dependencies } = fakes();
  const port = await running(t, dependencies);
  const response = await post(port, body);
  assert.equal(response.status, 201);
  assert.equal(response.body.kind, "story");
  assert.equal(response.body.title, body.title);
  assert.equal(response.headers.etag, undefined);
  assert.equal(response.headers["cache-control"], "no-store");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].actor, actor);
  assert.deepEqual(calls[0].input, body);
  assert.equal(calls[0].revisionKind, undefined);
  assert.equal(calls[0].dryRun, undefined);
  assert.match(calls[0].requestId, /^[0-9a-f-]{36}$/);
});

test("POST /api/v1/stories refuses before the service without a session or CSRF token", async (t) => {
  const { calls, dependencies } = fakes();
  const port = await running(t, dependencies);
  assert.equal((await post(port, body, { session: false })).status, 401);
  assert.equal((await post(port, body, { csrf: "X".repeat(43) })).status, 403);
  assert.equal(calls.length, 0);
});

test("POST /api/v1/stories maps service refusals like the document create", async (t) => {
  for (const [code, status] of [
    // Every policy denial, a folder reader's included, reaches the route as not-found.
    ["not-found", 404],
    ["invalid-input", 400],
    ["invalid-content", 422],
    ["content-too-large", 413],
  ]) {
    const { dependencies } = fakes({ fail: new StoreError(code) });
    const port = await running(t, dependencies);
    assert.equal((await post(port, body)).status, status, code);
  }
});

test("POST /api/v1/stories is 503 when the write adapter offers no createStory", async (t) => {
  const { dependencies } = fakes({ withCreate: false });
  const port = await running(t, dependencies);
  assert.equal((await post(port, body)).status, 503);
});
