// DG-592 slice D1: the six routes of an Excel or CSV import over HTTP, in front of the real
// services (helpers/table-import-world.mjs). Answers are held against the contract's models.
//
// "Reverts" above each test names what must be taken back in
// server/managed/routes/table-imports.mjs for it to fail.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Agent, createServer, request } from "node:http";
import { test } from "node:test";
import { failure, initializeResponse } from "../../server/managed/http.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { tableImportRoutes } from "../../server/managed/routes/table-imports.mjs";
import { compileRoutes } from "../../server/managed/routes/table.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { IMPORT_PART_BYTES as PART } from "../../server/managed/table-import-limits.mjs";
import { importWorld } from "./helpers/table-import-world.mjs";

const ORIGIN = "https://atlas.example.test";
const CSRF = "C".repeat(43);
const SESSIONS = {
  bob: "B".repeat(43),
  dana: "D".repeat(43),
  alice: "A".repeat(43),
};
const SIZE = PART + 10;

async function app(t, options) {
  const w = importWorld(options);
  const actorOf = (token) => {
    const name = Object.keys(SESSIONS).find((one) => SESSIONS[one] === token);
    if (!name) throw new IdentityError("authentication-required");
    return w.person(name);
  };
  const identity = {
    authenticate: async ({ sessionToken }) => actorOf(sessionToken),
    async authenticateUnsafe({ origin, sessionToken, csrfToken }) {
      if (origin !== ORIGIN || csrfToken !== CSRF)
        throw new IdentityError("csrf-invalid");
      return actorOf(sessionToken);
    },
  };
  const match = compileRoutes([tableImportRoutes]);
  const server = createServer(async (req, res) => {
    const requestId = initializeResponse(req, res);
    const route = match(req.url.split("?")[0], req.method);
    try {
      await route.handler({
        req,
        res,
        requestId,
        dependencies: { identity, tableImports: w.imports },
      });
    } catch (error) {
      const { status, code, message } = publicError(error);
      failure(req, res, status, code, message, requestId);
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  // As a browser: the connection stays, so a refusal arrives while the body is still sent.
  const agent = new Agent({ keepAlive: true });
  t.after(() => {
    agent.destroy();
    return new Promise((resolve) => server.close(resolve));
  });
  const { port } = server.address();
  const base = `/api/v1/folders/${w.ids.team}/table-imports`;
  /** `body`: an object as JSON, or bytes; `headers` adds, or drops with undefined. */
  const call = (method, path, { who = "bob", body, headers = {} } = {}) =>
    new Promise((resolve, reject) => {
      const bytes = body instanceof Uint8Array;
      const all = {
        Cookie: `__Host-atlas_session=${SESSIONS[who]}`,
        ...(method === "GET" ? {} : { Origin: ORIGIN, "X-CSRF-Token": CSRF }),
        ...(body === undefined
          ? {}
          : {
              "Content-Type": bytes
                ? "application/octet-stream"
                : "application/json",
            }),
        ...headers,
      };
      const req = request(
        {
          host: "127.0.0.1",
          port,
          method,
          path: `${base}${path}`,
          headers: Object.fromEntries(
            Object.entries(all).filter(([, value]) => value !== undefined),
          ),
          agent,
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
      // A refusal may come while the body is still on its way; the answer is what counts.
      req.on("error", (error) => {
        if (!["EPIPE", "ECONNRESET"].includes(error.code)) reject(error);
      });
      req.on("close", () => reject(new Error("no answer")));
      req.end(bytes || body === undefined ? body : JSON.stringify(body));
    });
  const start = (more = {}) =>
    call("POST", "", {
      body: { fileName: "Secret.xlsx", bytes: SIZE },
      headers: { "Idempotency-Key": randomUUID() },
      ...more,
    });
  return { w, call, start };
}

// Reverts: the status of each route, `value.replayed ? 200 : 201`, the 204 branch.
test("a file is sent, worked out, read and stopped, each answer as the contract has it", async (t) => {
  const { w, call, start } = await app(t);
  const key = { headers: { "Idempotency-Key": randomUUID() } };
  const one = await start(key);
  assert.equal(one.status, 201);
  assert.equal(one.headers["cache-control"], "no-store");
  validateManagedModel("TableImport", one.json);
  const again = await start(key);
  assert.equal(again.status, 200);
  assert.equal(again.json.replayed, true);
  validateManagedModel("TableImport", again.json);
  const at = `/${one.json.importId}`;
  for (const [number, size] of [
    [2, 10],
    [1, PART],
  ]) {
    const part = await call("PUT", `${at}/parts/${number}`, {
      body: Buffer.alloc(size, 65),
    });
    assert.equal(part.status, 200);
    validateManagedModel("TableImport", part.json);
  }
  const begun = await call("POST", `${at}/finish`);
  assert.equal(begun.status, 202);
  validateManagedModel("TableImport", begun.json);
  w.workers[0].end({ error: { code: "file-unreadable", message: "No." } });
  await w.imports.idle();
  const done = await call("POST", `${at}/finish`);
  assert.equal(done.status, 200);
  const read = await call("GET", at);
  assert.equal(read.status, 200);
  assert.equal(read.json.state, "failed");
  validateManagedModel("TableImport", read.json);
  const stopped = await call("DELETE", at);
  assert.equal(stopped.status, 204);
  assert.equal(stopped.json, undefined);
  assert.equal(stopped.headers["content-type"], undefined);
  assert.equal((await call("GET", at)).status, 404);
});

// Reverts: `tableImportError`, the `DetailedError` branch, `Retry-After`.
test("refusals carry their status, their code and what the client can do", async (t) => {
  const { w, call, start } = await app(t);
  const refusal = async (answer, status, code) => {
    const { headers, json, ...rest } = await answer;
    assert.equal(rest.status, status, JSON.stringify(json));
    assert.equal(json.code, code);
    assert.ok(json.requestId);
    assert.ok(!JSON.stringify(json).includes("Secret"));
    validateManagedModel("Error", json);
    return { headers, json };
  };
  const named = (fileName, bytes) => start({ body: { fileName, bytes } });
  await refusal(named("a.pdf", 1), 415, "unsupported-media-type");
  await refusal(named("a.csv", 2 ** 40), 413, "request-too-large");
  await refusal(named("a.csv", "1"), 400, "invalid-request");
  await refusal(
    start({ body: { fileName: "a.csv", bytes: 1, more: 1 } }),
    400,
    "invalid-request",
  );
  await refusal(start({ headers: {} }), 400, "invalid-request");
  const forbidden = await refusal(start({ who: "alice" }), 403, "forbidden");
  assert.equal(
    forbidden.json.error,
    "You cannot create documents in this folder.",
  );
  await refusal(
    start({
      headers: {
        "Idempotency-Key": randomUUID(),
        "X-CSRF-Token": undefined,
      },
    }),
    403,
    "csrf-invalid",
  );

  const one = (await start()).json;
  const at = `/${one.importId}`;
  const second = await refusal(start(), 429, "capacity-exceeded");
  assert.deepEqual(second.json.import, {
    importId: one.importId,
    folderId: w.ids.team,
  });
  const part = (number, body, more = {}) =>
    call("PUT", `${at}/parts/${number}`, { body, ...more });
  await refusal(part(3, Buffer.alloc(1)), 413, "request-too-large");
  await refusal(part(2, Buffer.alloc(11)), 413, "request-too-large");
  await refusal(part(0, Buffer.alloc(1)), 400, "invalid-request");
  await refusal(
    part(2, Buffer.alloc(10), { headers: { "Content-Type": "text/plain" } }),
    415,
    "unsupported-media-type",
  );
  await refusal(part(2, Buffer.alloc(10), { who: "dana" }), 404, "not-found");
  const missing = await refusal(call("POST", `${at}/finish`), 409, "conflict");
  assert.deepEqual(missing.json.missingParts, [1, 2]);

  await part(1, Buffer.alloc(PART));
  await part(2, Buffer.alloc(10));
  await call("POST", `${at}/finish`);
  const other = (await start({ who: "dana" })).json;
  const theirs = `/${other.importId}`;
  await call("PUT", `${theirs}/parts/1`, {
    who: "dana",
    body: Buffer.alloc(PART),
  });
  await call("PUT", `${theirs}/parts/2`, {
    who: "dana",
    body: Buffer.alloc(10),
  });
  const busy = await refusal(
    call("POST", `${theirs}/finish`, { who: "dana" }),
    429,
    "capacity-exceeded",
  );
  assert.equal(busy.headers["retry-after"], "10");
  assert.equal(busy.json.retryAfterSeconds, undefined);
});

// Reverts: `expectPart` before `readBodyBytes`.
test("a part nobody may send is refused before its bytes are kept", async (t) => {
  const { w, call, start } = await app(t);
  const one = (await start()).json;
  let parts = 0;
  const { part } = w.imports;
  const watched = { ...w.imports };
  watched.part = (input) => {
    parts += 1;
    return part(input);
  };
  w.imports = watched;
  const answer = await call("PUT", `/${one.importId}/parts/9`, {
    body: Buffer.alloc(PART),
  });
  assert.equal(answer.status, 413);
  assert.equal(parts, 0);
});

/** A plan with one small table: what the commit asks of it. */
const few = (items) => ({ count: items.length, items });
const PLAN = {
  version: 1,
  tables: few([
    {
      key: "costs",
      title: "Costs",
      rows: 2,
      columns: few([{ key: "item", label: "Item", type: "text", letter: "A" }]),
    },
  ]),
  suggestions: few([]),
  connections: few([]),
  limits: few([]),
};

// Reverts: the commit route; `key: true` of it; its 202; `readJsonBody`'s limit; `requestId`.
test("the choices of a ready file begin its workbook, and say how far it is", async (t) => {
  const { w, call, start } = await app(t);
  const at = `/${(await start()).json.importId}`;
  const commit = (body, headers = { "Idempotency-Key": randomUUID() }) =>
    call("POST", `${at}/commit`, { body, headers });
  const refused = async (answer, status, code) => {
    const { json, ...rest } = await answer;
    assert.equal(rest.status, status, JSON.stringify(json));
    assert.equal(json.code, code);
    assert.ok(!JSON.stringify(json).includes("Secret"));
    validateManagedModel("Error", json);
    return json;
  };
  const named = { name: "Secret budget" };
  await refused(commit(named), 409, "conflict");
  await call("PUT", `${at}/parts/1`, { body: Buffer.alloc(PART) });
  await call("PUT", `${at}/parts/2`, { body: Buffer.alloc(10) });
  await call("POST", `${at}/finish`);
  w.workers[0].end({ view: PLAN });
  await w.imports.idle();
  await refused(commit(named, {}), 400, "invalid-request");
  for (const body of [{}, { name: "" }, { ...named, more: 1 }])
    await refused(commit(body), 400, "invalid-request");
  const large = { ...named, leftOut: Array(30_000).fill("costs_costs") };
  await refused(commit(large), 413, "request-too-large");
  const none = await refused(
    commit({ ...named, leftOut: ["costs"] }),
    422,
    "validation-failed",
  );
  assert.match(none.error, /Every table is left out/);
  const key = { "Idempotency-Key": randomUUID() };
  const begun = await commit(named, key);
  assert.equal(begun.status, 202);
  assert.equal(begun.json.state, "committing");
  validateManagedModel("TableImport", begun.json);
  const again = await commit(named, key);
  assert.equal(again.status, 202);
  await refused(commit({ name: "Other" }, key), 409, "idempotency-conflict");
  await refused(commit(named), 409, "conflict");

  const [, worker] = w.workers;
  await worker.options.onAsk({
    made: { tables: [{ key: "costs", yaml: "x" }] },
  });
  const counts = { tables: 1, rows: 0, kept: 1, missing: 2, twice: 3 };
  worker.end({ counts });
  await w.imports.idle();
  const done = await commit(named, key);
  assert.equal(done.status, 200);
  validateManagedModel("TableImport", done.json);
  const [workbook] = w.db.workbooks;
  assert.deepEqual(done.json.result, {
    documentId: workbook.id,
    tables: 1,
    rows: 0,
    notFitting: 1,
    unlinked: { missing: 2, twice: 3 },
  });
  assert.equal(done.json.fileName, null);
  assert.equal(workbook.title, named.name);
  assert.ok(workbook.requestId);
});
