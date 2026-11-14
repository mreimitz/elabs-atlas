import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer, request } from "node:http";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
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
  domainError,
  writeError,
} from "../../server/managed/routes/domain.mjs";
import { toolError } from "../../server/managed/mcp/errors.mjs";
import {
  lockError,
  lockRoutes,
  locksAdapter,
} from "../../server/managed/routes/locks.mjs";
import {
  holderName,
  lockedError,
  refuseLockedRevision,
} from "../../server/managed/lock-services.mjs";
import {
  revisionHookNames,
  runBeforeRevision,
} from "../../server/managed/revision-hooks.mjs";
import { unsafeThenAuthenticate } from "./helpers/unsafe-identity.mjs";

/**
 * DG-204 draft lock without a database: the route checks run in order
 * before any service call, refusals keep their status, the `locked` store
 * error maps to the same 409 for HTTP and MCP, and the revision hook refuses
 * exactly a save by someone other than the live holder.
 */

const ORIGIN = "https://atlas.example.test";
const SESSION = "S".repeat(43);
const CSRF = "C".repeat(43);
const actor = Object.freeze({ id: randomUUID(), sessionId: randomUUID() });
const doc = randomUUID();
const other = randomUUID();
const METHODS = [
  "get",
  "acquire",
  "release",
  "requestTakeover",
  "answer",
  "takeover",
];
const LOCK = `/api/v1/documents/${doc}/lock`;
const ROUTES = [
  ["get", "GET", LOCK],
  ["acquire", "POST", LOCK],
  ["release", "DELETE", LOCK],
  ["requestTakeover", "POST", `${LOCK}/takeover-request`],
  ["answer", "POST", `${LOCK}/answer`, { requestedBy: other, handOver: true }],
  ["takeover", "POST", `${LOCK}/takeover`],
];
const unsafe = (method) => method !== "GET";
const MESSAGE =
  "Ada Lovelace is editing this document. Ask them to hand it over, or try again once their lock expires.";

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
  const locks = locksAdapter({
    locks: Object.fromEntries(
      METHODS.map((name) => [
        name,
        async (input) => {
          state.calls.push({ name, input });
          if (fail[name]) throw fail[name];
          return { ok: name };
        },
      ]),
    ),
  });
  return { state, dependencies: { identity, locks } };
}

/** The lock fragment with app.mjs's dispatch rules. */
async function running(t, dependencies) {
  const match = compileRoutes([lockRoutes]);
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
  { body, raw, headers = {}, session = true, csrf = true } = {},
) {
  const bytes =
    raw ?? (body === undefined ? undefined : Buffer.from(JSON.stringify(body)));
  const all = {
    ...(session ? { Cookie: `__Host-atlas_session=${SESSION}` } : {}),
    ...(unsafe(method) && csrf ? { Origin: ORIGIN, "X-CSRF-Token": CSRF } : {}),
    ...(bytes
      ? { "Content-Type": "application/json", "Content-Length": bytes.length }
      : {}),
    ...headers,
  };
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path, method, headers: all, agent: false },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString();
          let json;
          try {
            json = text ? JSON.parse(text) : undefined;
          } catch {
            json = undefined;
          }
          resolve({ status: res.statusCode, headers: res.headers, json });
        });
      },
    );
    req.on("error", reject);
    req.end(bytes);
  });
}

test("every lock route: 401 without a session and 503 without the services, before anything else", async (t) => {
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
  assert.throws(() => locksAdapter({ locks: {} }), /lock services/);
});

test("unsafe lock routes check Origin and CSRF before the identity recheck; GET does not", async (t) => {
  const { state, dependencies } = fakes();
  const { port } = await running(t, dependencies);
  for (const [, method, path, body] of ROUTES.filter(([, m]) => unsafe(m))) {
    state.events.length = 0;
    const res = await call(port, method, path, { body, csrf: false });
    assert.equal(res.status, 403, `${method} ${path}`);
    assert.equal(res.json.code, "csrf-invalid");
    assert.deepEqual(state.events, ["csrf"]);
  }
  assert.deepEqual(state.calls, []);
  state.events.length = 0;
  const read = await call(port, "GET", LOCK, { csrf: false });
  assert.equal(read.status, 200);
  assert.deepEqual(state.events, ["authenticate"]);
});

test("each route calls its service with exactly the caller, the document and (for a change) a request ID", async (t) => {
  const { state, dependencies } = fakes();
  const { port, logs } = await running(t, dependencies);
  for (const [name, method, path, body] of ROUTES) {
    state.calls.length = 0;
    const res = await call(port, method, path, { body });
    if (name === "release") {
      assert.equal(res.status, 204);
      assert.equal(res.headers["cache-control"], "no-store");
    } else {
      assert.equal(res.status, 200, name);
      assert.deepEqual(res.json, { ok: name });
    }
    assert.equal(state.calls.length, 1, name);
    const { input } = state.calls[0];
    assert.equal(state.calls[0].name, name);
    assert.equal(input.actor, actor);
    assert.equal(input.documentId, doc);
    const keys = Object.keys(input).sort();
    if (name === "answer")
      assert.deepEqual(keys, [
        "actor",
        "documentId",
        "handOver",
        "requestId",
        "requestedBy",
      ]);
    // A release passes its request ID too: it names the lock.changed notice.
    else if (name === "takeover" || name === "acquire" || name === "release")
      assert.deepEqual(keys, ["actor", "documentId", "requestId"]);
    else assert.deepEqual(keys, ["actor", "documentId"]);
    if (name === "answer") {
      assert.equal(input.requestedBy, other);
      assert.equal(input.handOver, true);
    }
  }
  // Every unsafe call links the response and audit request IDs.
  assert.equal(
    logs.filter((entry) => entry.event === "command-audited").length,
    ROUTES.filter(([, method]) => unsafe(method)).length,
  );
});

test("query, If-Match, Idempotency-Key, a body where none is accepted and a malformed answer are 400 before the service", async (t) => {
  const { state, dependencies } = fakes();
  const { port } = await running(t, dependencies);
  for (const [, method, path, body] of ROUTES) {
    for (const options of [
      { path: `${path}?x=1` },
      { headers: { "If-Match": '"v1"' } },
      { headers: { "Idempotency-Key": randomUUID() } },
    ]) {
      const res = await call(port, method, options.path ?? path, {
        body,
        headers: options.headers,
      });
      assert.equal(
        res.status,
        400,
        `${method} ${path} ${JSON.stringify(options)}`,
      );
    }
  }
  for (const [name, method, path] of ROUTES.filter(
    ([name, method]) => method === "POST" && name !== "answer",
  )) {
    const res = await call(port, method, path, { body: {} });
    assert.equal(res.status, 400, name);
  }
  const answer = `${LOCK}/answer`;
  for (const body of [
    {},
    { requestedBy: other },
    { handOver: true },
    { requestedBy: other, handOver: "yes" },
    { requestedBy: other.toUpperCase(), handOver: true },
    { requestedBy: other, handOver: false, note: "x" },
    [],
    null,
  ]) {
    const res = await call(port, "POST", answer, { body });
    assert.equal(res.status, 400, JSON.stringify(body));
  }
  const big = await call(port, "POST", answer, {
    body: { requestedBy: other, handOver: true, pad: "x".repeat(2000) },
  });
  assert.equal(big.status, 413);
  const notJson = await call(port, "POST", answer, {
    raw: Buffer.from("{"),
  });
  assert.equal(notJson.status, 400);
  const upper = await call(
    port,
    "GET",
    `/api/v1/documents/${doc.toUpperCase()}/lock`,
  );
  assert.notEqual(upper.status, 200);
  assert.deepEqual(state.calls, []);
});

test("service refusals keep their public status: locked names the holder, forbidden is 403, not-found 404", async (t) => {
  const cases = [
    [lockedError("Ada Lovelace"), 409, "locked", MESSAGE],
    [new StoreError("forbidden"), 403, "forbidden"],
    [new StoreError("not-found"), 404, "not-found"],
    [new StoreError("conflict"), 409, "conflict"],
    [new StoreError("store-unavailable"), 503, "service-unavailable"],
    [new IdentityError("session-read-only"), 503, "session-read-only"],
  ];
  for (const [error, status, code, message] of cases) {
    const { dependencies } = fakes(
      Object.fromEntries(METHODS.map((name) => [name, error])),
    );
    const { port } = await running(t, dependencies);
    for (const [, method, path, body] of ROUTES) {
      const res = await call(port, method, path, { body });
      assert.equal(res.status, status, `${code} ${method} ${path}`);
      assert.equal(res.json.code, code);
      if (message) assert.equal(res.json.error, message);
    }
  }
});

test("locked maps to the same 409 for every HTTP mapper and as an MCP tool error with a hint", () => {
  for (const map of [domainError, writeError, lockError]) {
    const mapped = publicError(map(lockedError("Ada Lovelace")));
    assert.deepEqual(mapped, { status: 409, code: "locked", message: MESSAGE });
  }
  assert.equal(
    publicError(domainError(lockedError(null))).message,
    "Someone else is editing this document. Ask them to hand it over, or try again once their lock expires.",
  );
  const result = toolError(lockedError("Ada Lovelace"), {
    mapError: writeError,
    requestId: "r-1",
  });
  assert.equal(result.isError, true);
  const body = JSON.parse(result.content[0].text);
  assert.equal(body.code, "locked");
  assert.equal(body.error, MESSAGE);
  assert.equal(body.requestId, "r-1");
  assert.match(body.hint, /hand it over/);
});

test("a holder's display name is user data: control and format characters removed, at most 200 characters", () => {
  assert.equal(holderName("Ada\u0000 ‮Lovelace "), "Ada Lovelace");
  assert.equal(holderName("  "), null);
  assert.equal(holderName(undefined), null);
  assert.equal([...holderName("é".repeat(300))].length, 200);
  assert.equal(lockedError("A\nB").holderName, "AB");
  assert.equal(lockedError("A").code, "locked");
});

/** A transaction that answers the schema probe and the live-holder read. */
function fakeTx({ schema = true, holder = null } = {}) {
  const queries = [];
  return {
    queries,
    async query(sql, values) {
      queries.push({ sql, values });
      // The transaction's presence probe (`historySchema`).
      if (sql.includes("to_regclass"))
        return { rows: [{ editing_locks: schema }] };
      if (sql.includes("FROM public.editing_locks"))
        return { rows: holder ? [{ display_name: holder }] : [] };
      throw new Error(`unexpected ${sql}`);
    },
  };
}
const event = (actorId) =>
  Object.freeze({ documentId: doc, actorId, kind: "diagram" });

test("the revision hook refuses only a save by someone other than the live holder; no lock table allows every save", async () => {
  assert.ok(revisionHookNames().includes("editing.lock"));

  const held = fakeTx({ holder: "Ada Lovelace" });
  await assert.rejects(
    refuseLockedRevision(held, event(other)),
    (error) =>
      error.name === "StoreError" &&
      error.code === "locked" &&
      error.holderName === "Ada Lovelace",
  );
  const live = held.queries.find((q) => q.sql.includes("display_name"));
  assert.deepEqual(live.values, [doc, other]);
  // The read itself excludes the caller and anything past expires_at.
  assert.match(live.sql, /l\.expires_at > now\(\)/);
  assert.match(live.sql, /l\.holder_id <> \$2/);

  // Through the registry, as insertRevision runs it.
  await assert.rejects(
    runBeforeRevision(fakeTx({ holder: "Ada Lovelace" }), event(other)),
    (error) => error.code === "locked",
  );
  await runBeforeRevision(fakeTx(), event(actor.id));

  const old = fakeTx({ schema: false, holder: "Ada Lovelace" });
  await refuseLockedRevision(old, event(other));
  assert.equal(old.queries.length, 1, "only the schema probe");

  // One probe per transaction.
  const tx = fakeTx();
  await refuseLockedRevision(tx, event(other));
  await refuseLockedRevision(tx, event(other));
  assert.equal(
    tx.queries.filter((q) => q.sql.includes("to_regclass")).length,
    1,
  );
});

test("the managed composition alone registers the editing.lock hook, so every composed save meets the lock", async () => {
  // A fresh process: this file imports lock-services.mjs itself, which
  // registers the hook here whatever the composition imports.
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [
      "--import",
      "./scripts/register-css-test-loader.mjs",
      "--input-type=module",
      "-e",
      [
        'const hooks = await import("./server/managed/revision-hooks.mjs");',
        "const before = hooks.revisionHookNames();",
        'await import("./server/managed/composition.mjs");',
        "console.log(JSON.stringify({ before, after: hooks.revisionHookNames() }));",
      ].join("\n"),
    ],
    { cwd: root },
  );
  const { before, after } = JSON.parse(stdout);
  assert.deepEqual(before, []);
  assert.ok(after.includes("editing.lock"), JSON.stringify(after));
});
