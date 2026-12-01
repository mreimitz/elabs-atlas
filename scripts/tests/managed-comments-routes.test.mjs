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
  commentError,
  commentRoutes,
  commentsAdapter,
} from "../../server/managed/routes/comments.mjs";
import { unsafeThenAuthenticate } from "./helpers/unsafe-identity.mjs";

/**
 * DG-203 comment routes without a database: the session, adapter, CSRF,
 * path, query, header and body checks run in that order before any service
 * call, service refusals keep their status, and the response and audit
 * request IDs are linked in the log. DG-209 adds Accept and Reject of a
 * suggestion.
 */

const ORIGIN = "https://atlas.example.test";
const SESSION = "S".repeat(43);
const CSRF = "C".repeat(43);
const actor = Object.freeze({ id: randomUUID(), sessionId: randomUUID() });
const doc = randomUUID();
const thread = randomUUID();
const entry = randomUUID();
const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const METHODS = [
  "listThreads",
  "createThread",
  "getThread",
  "reply",
  "earlierReply",
  "updateThread",
  "acceptSuggestion",
  "rejectSuggestion",
  "markRead",
  "setMute",
  "editEntry",
  "deleteEntry",
  "myThreads",
  "people",
  "uploadPicture",
  "readPicture",
];

/** Every route as the browser calls it, with a valid body. */
const ROUTES = [
  ["listThreads", "GET", `/api/v1/documents/${doc}/comments`],
  [
    "createThread",
    "POST",
    `/api/v1/documents/${doc}/comments`,
    { anchor: { kind: "story", stepIndex: 0 }, body: "Hi" },
  ],
  ["getThread", "GET", `/api/v1/comments/${thread}`],
  [
    "updateThread",
    "PATCH",
    `/api/v1/comments/${thread}`,
    { status: "resolved" },
  ],
  ["acceptSuggestion", "POST", `/api/v1/comments/${thread}/accept`],
  [
    "rejectSuggestion",
    "POST",
    `/api/v1/comments/${thread}/reject`,
    { note: "No." },
  ],
  ["reply", "POST", `/api/v1/comments/${thread}/entries`, { body: "Hi" }],
  ["markRead", "POST", `/api/v1/comments/${thread}/read`],
  ["setMute", "POST", `/api/v1/comments/${thread}/mute`, { muted: true }],
  ["editEntry", "PATCH", `/api/v1/comment-entries/${entry}`, { body: "Hi" }],
  ["deleteEntry", "DELETE", `/api/v1/comment-entries/${entry}`],
  ["readPicture", "GET", `/api/v1/comment-entries/${entry}/picture`],
  ["myThreads", "GET", "/api/v1/me/comments"],
  ["people", "GET", `/api/v1/documents/${doc}/people`],
  ["uploadPicture", "POST", `/api/v1/documents/${doc}/comment-pictures`, PNG],
];
const unsafe = (method) => !["GET", "HEAD"].includes(method);

function fakes(fail = {}) {
  const state = { calls: [], events: [] };
  const identity = {
    authenticateUnsafe(input) {
      return unsafeThenAuthenticate(this, input);
    },
    assertUnsafe: async ({ origin, sessionToken, csrfToken }) => {
      state.events.push("csrf");
      if (origin !== ORIGIN || csrfToken !== CSRF)
        throw new IdentityError("csrf-invalid");
      if (sessionToken !== SESSION)
        throw new IdentityError("authentication-required");
    },
    authenticate: async ({ sessionToken }) => {
      state.events.push("authenticate");
      if (sessionToken !== SESSION)
        throw new IdentityError("authentication-required");
      return actor;
    },
  };
  const comments = commentsAdapter({
    comments: Object.fromEntries(
      METHODS.map((name) => [
        name,
        async (input) => {
          state.calls.push({ name, input });
          if (fail[name]) throw fail[name];
          if (name === "readPicture")
            return {
              contentType: "image/png",
              contentHash: `sha256:${"a".repeat(64)}`,
              bytes: PNG,
            };
          return { ok: name };
        },
      ]),
    ),
  });
  return { state, dependencies: { identity, comments } };
}

/** The comment fragment with app.mjs's dispatch rules. */
async function running(t, dependencies) {
  const match = compileRoutes([commentRoutes]);
  const logs = [];
  const server = createServer(async (req, res) => {
    const requestId = initializeResponse(req, res);
    const fail = (status, code, message) =>
      failure(req, res, status, code, message, requestId);
    const path = requestPath(req.url);
    const route = path === null ? null : match(path, req.method);
    if (!route) return fail(418, "unmatched", "No route.");
    const length = req.headers["content-length"];
    if (length !== undefined && Number(length) > (route.maxBodyBytes ?? 0))
      return fail(
        length > 0 && !route.maxBodyBytes ? 400 : 413,
        "request-too-large",
        "Request body is too large.",
      );
    try {
      await route.handler({
        req,
        res,
        requestId,
        dependencies,
        logger: (entry) => logs.push(entry),
      });
    } catch (error) {
      if (res.headersSent) return res.destroy();
      const mapped = publicError(error);
      fail(mapped.status, mapped.code, mapped.message);
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return { port: server.address().port, logs };
}

function call(
  port,
  method,
  path,
  { body, headers = {}, session = true, csrf = true } = {},
) {
  const bytes =
    body === undefined
      ? undefined
      : Buffer.isBuffer(body)
        ? body
        : Buffer.from(JSON.stringify(body));
  const all = {
    ...(session ? { Cookie: `__Host-atlas_session=${SESSION}` } : {}),
    ...(unsafe(method) && csrf ? { Origin: ORIGIN, "X-CSRF-Token": CSRF } : {}),
    ...(bytes
      ? {
          "Content-Type": Buffer.isBuffer(body)
            ? "image/png"
            : "application/json",
          "Content-Length": bytes.length,
        }
      : {}),
    ...headers,
  };
  for (const [key, value] of Object.entries(all))
    if (value === undefined) delete all[key];
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path, method, headers: all, agent: false },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const raw = Buffer.concat(chunks);
          const text = raw.toString();
          let json;
          try {
            json = text ? JSON.parse(text) : undefined;
          } catch {
            json = undefined;
          }
          resolve({ status: res.statusCode, headers: res.headers, raw, json });
        });
      },
    );
    req.on("error", reject);
    req.end(bytes);
  });
}

test("every comment route: 401 without a session and 503 without the services, before anything else", async (t) => {
  const { state, dependencies } = fakes();
  const { port } = await running(t, dependencies);
  for (const [, method, path, body] of ROUTES) {
    const res = await call(port, method, path, { body, session: false });
    assert.equal(res.status, 401, `${method} ${path}`);
    assert.equal(res.json.code, "authentication-required");
  }
  assert.deepEqual(state, { calls: [], events: [] });

  const bare = await running(t, { identity: dependencies.identity });
  for (const [, method, path, body] of ROUTES) {
    const res = await call(bare.port, method, path, { body });
    assert.equal(res.status, 503, `${method} ${path}`);
  }
  assert.deepEqual(state.events, []);
});

test("unsafe comment routes check Origin and CSRF before the identity recheck", async (t) => {
  const { state, dependencies } = fakes();
  const { port } = await running(t, dependencies);
  for (const [, method, path, body] of ROUTES.filter(([, method]) =>
    unsafe(method),
  )) {
    state.events.length = 0;
    const res = await call(port, method, path, { body, csrf: false });
    assert.equal(res.status, 403, `${method} ${path}`);
    assert.equal(res.json.code, "csrf-invalid");
    assert.deepEqual(state.events, ["csrf"], `${method} ${path}`);
    const wrongOrigin = await call(port, method, path, {
      body,
      headers: { Origin: "https://evil.example" },
    });
    assert.equal(wrongOrigin.status, 403);
  }
  assert.deepEqual(state.calls, []);
});

test("path, query, header and body checks refuse with 400 or 413 before the service", async (t) => {
  const { state, dependencies } = fakes();
  const { port } = await running(t, dependencies);
  const refusals = [
    ["GET", "/api/v1/documents/not-a-uuid/comments"],
    ["GET", `/api/v1/documents/${doc.toUpperCase()}/comments`],
    ["GET", `/api/v1/documents/${doc}/comments?status=closed`],
    ["GET", `/api/v1/documents/${doc}/comments?proposal=nope`],
    ["GET", `/api/v1/documents/${doc}/comments?limit=5`],
    ["GET", `/api/v1/documents/${doc}/comments?status=open&status=all`],
    ["GET", "/api/v1/me/comments?status=mine"],
    ["GET", `/api/v1/documents/${doc}/people?q=a&q=b`],
    ["GET", `/api/v1/comments/${thread}`, { headers: { "If-Match": '"x"' } }],
    // DG-504: only a new thread and a reply take the key; the other
    // writes refuse it, and a malformed key is refused everywhere.
    [
      "PATCH",
      `/api/v1/comments/${thread}`,
      {
        body: { status: "resolved" },
        headers: { "Idempotency-Key": randomUUID() },
      },
    ],
    [
      "POST",
      `/api/v1/comments/${thread}/read`,
      { headers: { "Idempotency-Key": randomUUID() } },
    ],
    [
      "POST",
      `/api/v1/documents/${doc}/comments`,
      {
        body: { anchor: { kind: "story", stepIndex: 0 }, body: "Hi" },
        headers: { "Idempotency-Key": "not-a-key" },
      },
    ],
    [
      "POST",
      `/api/v1/comments/${thread}/entries`,
      {
        body: { body: "Hi" },
        headers: { "Idempotency-Key": randomUUID().toUpperCase() },
      },
    ],
    [
      "POST",
      `/api/v1/documents/${doc}/comments`,
      {
        body: {
          anchor: { kind: "story", stepIndex: 0 },
          body: "Hi",
          via: "mcp",
        },
      },
    ],
    ["POST", `/api/v1/documents/${doc}/comments`, { body: [1, 2] }],
    [
      "POST",
      `/api/v1/documents/${doc}/comments`,
      { body: { body: "Hi" }, headers: { "Content-Type": "text/plain" } },
    ],
    [
      "POST",
      `/api/v1/comments/${thread}/entries`,
      { body: { body: "Hi", anchor: {} } },
    ],
    [
      "PATCH",
      `/api/v1/comment-entries/${entry}`,
      { body: { body: "Hi", pictureId: randomUUID() } },
    ],
    [
      "POST",
      `/api/v1/comments/${thread}/mute`,
      { body: { muted: true, extra: 1 } },
    ],
    [
      "POST",
      `/api/v1/comments/${thread}/reject`,
      { body: { note: "No.", replacement: "x" } },
    ],
    ["POST", `/api/v1/comments/not-a-uuid/accept`],
  ];
  for (const [method, path, options] of refusals) {
    const res = await call(port, method, path, options);
    assert.equal(
      res.status,
      400,
      `${method} ${path} ${JSON.stringify(options ?? {})}`,
    );
  }
  // Counted by the route itself (no Content-Length: a chunked body).
  const big = await call(port, "POST", `/api/v1/comments/${thread}/mute`, {
    body: { muted: true, pad: "x".repeat(2000) },
    headers: { "Content-Length": undefined },
  });
  assert.equal(big.status, 413);
  assert.deepEqual(state.calls, []);
});

// DG-504 milestone 2: a new thread and a reply pass an optional
// Idempotency-Key on as `idempotencyKey`, and only when it is sent.
test("a new thread and a reply pass an optional Idempotency-Key on", async (t) => {
  const { state, dependencies } = fakes();
  const { port } = await running(t, dependencies);
  const key = randomUUID();
  for (const [name, , path, body] of ROUTES.filter(([name]) =>
    ["createThread", "reply"].includes(name),
  )) {
    state.calls.length = 0;
    const keyed = await call(port, "POST", path, {
      body,
      headers: { "Idempotency-Key": key },
    });
    assert.equal(keyed.status, 201, name);
    assert.equal(state.calls[0].name, name);
    assert.equal(state.calls[0].input.idempotencyKey, key, name);
    const plain = await call(port, "POST", path, { body });
    assert.equal(plain.status, 201, name);
    assert.equal("idempotencyKey" in state.calls[1].input, false, name);
  }
});

// DG-504 milestone 2: the key's refusal is 409 on the new thread and the
// reply only; commentError, which the MCP comment tools reuse, never answers
// it (the tools learn it with their own contract bump).
test("a new thread and a reply answer a key's refusal as 409; commentError does not", async (t) => {
  const refused = new StoreError("idempotency-conflict");
  const { dependencies } = fakes({ createThread: refused, reply: refused });
  const { port } = await running(t, dependencies);
  for (const [name, , path, body] of ROUTES.filter(([name]) =>
    ["createThread", "reply"].includes(name),
  )) {
    const res = await call(port, "POST", path, {
      body,
      headers: { "Idempotency-Key": randomUUID() },
    });
    assert.equal(res.status, 409, name);
    assert.equal(res.json?.code, "idempotency-conflict", name);
  }
  assert.notEqual(commentError(refused).code, "idempotency-conflict");
});

test("services get the caller, a fresh audit request ID and no `via`; the log links both IDs", async (t) => {
  const { state, dependencies } = fakes();
  const { port, logs } = await running(t, dependencies);
  for (const [name, method, path, body] of ROUTES) {
    state.calls.length = 0;
    logs.length = 0;
    const res = await call(port, method, path, { body });
    const expected =
      { createThread: 201, reply: 201, uploadPicture: 201, deleteEntry: 204 }[
        name
      ] ?? 200;
    assert.equal(res.status, expected, name);
    assert.equal(res.headers["cache-control"], "no-store", name);
    assert.equal(state.calls.length, 1, name);
    const { name: called, input } = state.calls[0];
    assert.equal(called, name);
    assert.equal(input.actor, actor);
    assert.ok(!("via" in input), name);
    if (input.requestId !== undefined) {
      assert.match(input.requestId, /^[0-9a-f-]{36}$/);
      assert.notEqual(input.requestId, res.headers["x-request-id"]);
    }
    const audited = logs.filter((entry) => entry.event === "command-audited");
    if (unsafe(method)) {
      assert.equal(audited.length, 1, name);
      assert.equal(audited[0].requestId, res.headers["x-request-id"]);
    } else assert.equal(audited.length, 0, name);
  }
  const query = await call(
    port,
    "GET",
    `/api/v1/documents/${doc}/comments?status=all&anchor=element&proposal=${thread}`,
  );
  assert.equal(query.status, 200);
  assert.deepEqual(state.calls.at(-1).input, {
    actor,
    documentId: doc,
    status: "all",
    anchor: "element",
    proposalId: thread,
  });
  await call(port, "POST", `/api/v1/documents/${doc}/comment-pictures`, {
    body: PNG,
  });
  assert.deepEqual(state.calls.at(-1).input.bytes, PNG);
  assert.equal(state.calls.at(-1).input.contentType, "image/png");
  const picture = await call(
    port,
    "GET",
    `/api/v1/comment-entries/${entry}/picture`,
  );
  assert.deepEqual(picture.raw, PNG);
  assert.equal(picture.headers["content-type"], "image/png");
  assert.equal(picture.headers["x-content-type-options"], "nosniff");
});

test("service refusals keep their status: not-found 404, forbidden 403, picture validation 413", async (t) => {
  const upload = new StoreError("invalid-upload");
  upload.upload = {
    status: 413,
    code: "request-too-large",
    message: "The file is too large.",
  };
  const { dependencies } = fakes({
    getThread: new StoreError("not-found"),
    updateThread: new StoreError("forbidden"),
    reply: new StoreError("invalid-input"),
    uploadPicture: upload,
    editEntry: new StoreError("conflict"),
    deleteEntry: new IdentityError("authentication-required"),
    acceptSuggestion: new StoreError("suggestion-stale"),
  });
  const { port } = await running(t, dependencies);
  const status = async (method, path, body) =>
    (await call(port, method, path, { body })).json;
  assert.equal(
    (await status("GET", `/api/v1/comments/${thread}`)).code,
    "not-found",
  );
  const forbidden = await call(port, "PATCH", `/api/v1/comments/${thread}`, {
    body: { status: "resolved" },
  });
  assert.equal(forbidden.status, 403);
  assert.equal(forbidden.json.code, "forbidden");
  assert.equal(
    (
      await call(port, "POST", `/api/v1/comments/${thread}/entries`, {
        body: { body: "Hi" },
      })
    ).status,
    400,
  );
  const tooLarge = await call(
    port,
    "POST",
    `/api/v1/documents/${doc}/comment-pictures`,
    { body: PNG },
  );
  assert.deepEqual(
    [tooLarge.status, tooLarge.json.code],
    [413, "request-too-large"],
  );
  assert.equal(
    (
      await call(port, "PATCH", `/api/v1/comment-entries/${entry}`, {
        body: { body: "Hi" },
      })
    ).status,
    409,
  );
  // DG-209: words no longer in the draft are their own 409.
  const stale = await call(port, "POST", `/api/v1/comments/${thread}/accept`);
  assert.deepEqual([stale.status, stale.json.code], [409, "suggestion-stale"]);
  const signedOut = await call(
    port,
    "DELETE",
    `/api/v1/comment-entries/${entry}`,
  );
  assert.equal(signedOut.status, 401);
  assert.match(
    String(signedOut.headers["set-cookie"]),
    /__Host-atlas_session=;/,
  );
});

test("a picture body over 2 MB is refused by the route's own streamed limit, before the service", async (t) => {
  const { state, dependencies } = fakes();
  const { port } = await running(t, dependencies);
  // Chunked, so no Content-Length check runs first: only the route's
  // re-count of the streamed body (maxBodyBytes, the 2 MB picture limit).
  const chunked = (bytes) =>
    call(port, "POST", `/api/v1/documents/${doc}/comment-pictures`, {
      body: bytes,
      headers: { "Content-Length": undefined, "Transfer-Encoding": "chunked" },
    });
  const over = await chunked(Buffer.alloc(2 * 1024 * 1024 + 1, 1));
  assert.deepEqual([over.status, over.json?.code], [413, "request-too-large"]);
  assert.ok(!state.calls.some((c) => c.name === "uploadPicture"));
  const fits = await chunked(Buffer.alloc(2 * 1024 * 1024, 1));
  assert.equal(fits.status, 201);
  const uploads = state.calls.filter((c) => c.name === "uploadPicture");
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].input.bytes.length, 2 * 1024 * 1024);
});
