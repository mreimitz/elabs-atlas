import assert from "node:assert/strict";
import { test } from "node:test";
import { request } from "node:http";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import {
  createCursorCodec,
  createCursorPagination,
} from "../../server/managed/cursors.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { ManagedReadError } from "../../server/managed/read-services.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import {
  compileRoutes,
  defineRoutes,
} from "../../server/managed/routes/table.mjs";
import { managedRoute } from "../../server/managed/routes/index.mjs";

const tenantId = randomUUID();
const ids = Array.from({ length: 5 }, () => randomUUID()).sort();
const keys = [{ id: "k1", key: Buffer.alloc(32, 9) }];
const Cookie = `__Host-atlas_session=${"S".repeat(43)}`;
const actor = Object.freeze({
  id: randomUUID(),
  tenantId,
  sessionId: randomUUID(),
  sessionVersion: "1",
  identityVersion: "1",
  expiresAt: Date.now() + 600000,
  writableUntil: Date.now() + 600000,
});

function fakeReads({ pagination, state }) {
  const page = (all, position, limit) => {
    const start = position === null ? 0 : all.indexOf(position) + 1;
    const items = all.slice(start, start + limit);
    const exhausted = start + limit >= all.length;
    return {
      items,
      exhausted,
      nextPosition: exhausted ? null : items.at(-1),
      policyVersion: String(state.epoch),
    };
  };
  const record = (name, input) => {
    state.calls.push({ name, ...input });
    if (state.fail) throw state.fail;
  };
  return {
    tenantId,
    pagination,
    listFolders: async (input) => {
      record("listFolders", input);
      const result = page(ids, input.position, input.limit);
      return {
        ...result,
        items: result.items.map((id) => ({ id })),
      };
    },
    getFolder: async (input) => {
      record("getFolder", input);
      return { value: { id: input.folderId }, etag: `"${"e".repeat(43)}"` };
    },
    listDocuments: async (input) => {
      record("listDocuments", input);
      return {
        items: [],
        exhausted: true,
        nextPosition: null,
        policyVersion: String(state.epoch),
      };
    },
    getDocument: async (input) => {
      record("getDocument", input);
      return { value: { id: input.documentId }, etag: `"${"d".repeat(43)}"` };
    },
    // DG-611: the design read, as the folder has it at the time.
    getDocumentDesign: async (input) => {
      record("getDocumentDesign", input);
      return state.design ?? null;
    },
    listRevisions: async (input) => {
      record("listRevisions", input);
      const history = ids.map((id, n) => ({
        createdAt: `2026-10-0${n + 1}T00:00:00.000000Z`,
        id,
      }));
      const start =
        input.position === null
          ? 0
          : history.findIndex((h) => h.id === input.position.id) + 1;
      const slice = history.slice(start, start + input.limit);
      const exhausted = start + input.limit >= history.length;
      return {
        items: slice.map(({ id }) => ({ id })),
        exhausted,
        nextPosition: exhausted ? null : slice.at(-1),
        policyVersion: String(state.epoch),
      };
    },
    getRevision: async (input) => {
      record("getRevision", input);
      return { id: input.revisionId, documentId: input.documentId };
    },
  };
}

async function running(t, { reads = true, state } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-read-routes-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "dist"));
  await writeFile(join(dir, "dist/index.html"), "<!doctype html>");
  await writeFile(
    join(dir, "dist/.atlas-managed-build.json"),
    '{"version":1,"mode":"managed"}',
  );
  const rejects = [];
  const pagination = createCursorPagination(
    createCursorCodec({ keys, onReject: (entry) => rejects.push(entry) }),
  );
  const dependencies = {
    identity: {
      authenticate: async ({ sessionToken }) => {
        state.authenticated++;
        if (sessionToken !== "S".repeat(43))
          throw new IdentityError("authentication-required");
        return actor;
      },
    },
    ...(reads ? { reads: fakeReads({ pagination, state }) } : {}),
  };
  const logs = [];
  const server = await createManagedServer({
    config: { ...loadManagedConfig({}), distDir: join(dir, "dist"), port: 0 },
    dependencies,
    logger: (entry) => logs.push(entry),
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => shutdownManagedServer(server, { graceMs: 100 }));
  return { port: server.address().port, rejects, logs };
}

function call(port, path, { method = "GET", headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path, method, headers, agent: false },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const body = Buffer.concat(chunks).toString();
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body,
            json: body ? JSON.parse(body) : undefined,
          });
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}

function assertError(response, status, code) {
  assert.equal(response.status, status, response.body);
  assert.deepEqual(Object.keys(response.json), ["error", "code", "requestId"]);
  assert.equal(response.json.code, code);
  assert.equal(response.json.requestId, response.headers["x-request-id"]);
  assert.equal(response.headers["cache-control"], "no-store");
}

const newState = () => ({ calls: [], epoch: 7, authenticated: 0 });
const mounted = (id = ids[0]) => [
  "/api/v1/folders",
  `/api/v1/folders/${id}`,
  "/api/v1/documents?view=mine",
  `/api/v1/documents/${id}`,
  `/api/v1/documents/${id}/revisions`,
  `/api/v1/documents/${id}/revisions/${ids[1]}`,
];

test("route templates are strict, frozen and reject overlaps at compile time", () => {
  const handler = () => {};
  assert.throws(() =>
    defineRoutes([
      { name: "x", method: "GET", path: "/api/v1/Folders", handler },
    ]),
  );
  assert.throws(() =>
    defineRoutes([
      { name: "x", method: "GET", path: "/api/v1/{a}/{a}", handler },
    ]),
  );
  assert.throws(() =>
    defineRoutes([{ name: "x", method: "TRACE", path: "/api/v1/x", handler }]),
  );
  assert.throws(() =>
    defineRoutes([{ name: "x", method: "GET", path: "/v1/x", handler }]),
  );
  assert.throws(() =>
    compileRoutes([
      defineRoutes([
        { name: "a", method: "GET", path: "/api/v1/x/{id}", handler },
        { name: "b", method: "GET", path: "/api/v1/x/search", handler },
      ]),
    ]),
  );
  assert.throws(() =>
    compileRoutes([[{ name: "a", method: "GET", path: "/api/x", handler }]]),
  );
  // Different methods on the same template are not ambiguous.
  compileRoutes([
    defineRoutes([
      { name: "a", method: "GET", path: "/api/v1/x/{id}", handler },
      { name: "b", method: "POST", path: "/api/v1/x/{id}", handler },
    ]),
  ]);
  const id = ids[0];
  assert.equal(
    managedRoute(`/api/v1/folders/${id}`, "GET").name,
    "folders-get",
  );
  assert.equal(
    managedRoute(`/api/v1/documents/${id}/revisions/${id}`, "GET").name,
    "revisions-get",
  );
  for (const [path, method] of [
    [`/api/v1/folders/${id}`, "HEAD"],
    [`/api/v1/folders/${id}`, "OPTIONS"],
    [`/api/v1/folders/${id}`, "PUT"],
    [`/api/v1/folders/${id}/principals`, "POST"],
    ["/api/v1/references", "POST"],
    ["/api/v1/folders/", "GET"],
    ["/api/v1/Folders", "GET"],
    [`/api/v1/folders/${id}/extra`, "GET"],
    [`/api/v1/folders/${id}/access`, "GET"],
    ["/api/v1/catalog", "GET"],
    ["/api/v1", "GET"],
  ])
    assert.equal(managedRoute(path, method), undefined, `${method} ${path}`);
});

test("mounted reads refuse anonymous, unmounted and encoded requests without consulting services", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  for (const path of mounted()) {
    assertError(await call(port, path), 401, "authentication-required");
    assertError(
      await call(port, path, {
        headers: { Cookie: "__Host-atlas_session=" },
      }),
      401,
      "authentication-required",
    );
  }
  for (const [method, path] of [
    ["HEAD", `/api/v1/folders/${ids[0]}`],
    ["OPTIONS", `/api/v1/folders/${ids[0]}`],
    ["PATCH", `/api/v1/documents/${ids[0]}/revisions`],
    ["POST", "/api/v1/references"],
    // DG-301 mounts GET/PUT …/documents/{id}/access; other methods stay unmounted.
    ["DELETE", `/api/v1/documents/${ids[0]}/access`],
    ["GET", `/api/v1/folders/${ids[0]}/access`],
    ["GET", `/api/v1/documents/${ids[0]}/assets`],
    ["GET", "/api/v1/catalog"],
    ["GET", "/API/v1/folders"],
    ["GET", "/api/v1/folders/"],
    // Percent-encoded variants are not routes, even when they decode to one.
    ["GET", "/api/v1/%66olders"],
    ["GET", `/api/v1/documents/${ids[0]}%2Frevisions`],
    [
      "GET",
      `/api/v1/folders/${`%${ids[0].charCodeAt(0).toString(16)}${ids[0].slice(1)}`}`,
    ],
  ]) {
    const response = await call(port, path, { method, headers: { Cookie } });
    if (method === "HEAD") assert.equal(response.status, 401, path);
    else assertError(response, 401, "authentication-required");
  }
  assert.equal(state.calls.length, 0);
});

test("authenticated reads fail closed with 503 when the read services are absent", async (t) => {
  const state = newState();
  const { port } = await running(t, { reads: false, state });
  for (const path of mounted())
    assertError(
      await call(port, path, { headers: { Cookie } }),
      503,
      "service-unavailable",
    );
  assertError(
    await call(port, "/api/v1/folders", {
      headers: { Cookie: `__Host-atlas_session=${"X".repeat(43)}` },
    }),
    503,
    "service-unavailable",
  );
});

test("an ineligible session is 401 and malformed IDs or queries are 400 after authentication", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  for (const path of mounted()) {
    const denied = await call(port, path, {
      headers: { Cookie: `__Host-atlas_session=${"X".repeat(43)}` },
    });
    assertError(denied, 401, "authentication-required");
    // A definitive denial clears the session and CSRF cookies, as /api/session does.
    assert.deepEqual(
      denied.headers["set-cookie"].map((line) => line.split(";")[0]),
      ["__Host-atlas_session=", "__Host-atlas_csrf="],
    );
    assert.match(denied.headers["set-cookie"][0], /Max-Age=0/);
  }
  // Anonymous refusals and 400s set no cookies.
  assert.equal(
    (await call(port, "/api/v1/folders")).headers["set-cookie"],
    undefined,
  );
  assert.equal(
    (await call(port, "/api/v1/folders/nope", { headers: { Cookie } })).headers[
      "set-cookie"
    ],
    undefined,
  );
  for (const path of [
    "/api/v1/folders/not-a-uuid",
    `/api/v1/folders/${ids[0].toUpperCase()}`,
    `/api/v1/documents/${ids[0]}/revisions/${ids[1]}x`,
    "/api/v1/folders?limit=0",
    "/api/v1/folders?limit=101",
    "/api/v1/folders?limit=1.5",
    "/api/v1/folders?limit=",
    "/api/v1/folders?cursor=",
    "/api/v1/folders?limit=1&limit=1",
    "/api/v1/folders?unknown=1",
    `/api/v1/folders/${ids[0]}?view=mine`,
    "/api/v1/documents",
    "/api/v1/documents?view=all",
    "/api/v1/documents?view=mine&view=mine",
    "/api/v1/documents?view=mine&folderId=nope",
    "/api/v1/documents?view=mine&query=x",
  ])
    assertError(
      await call(port, path, { headers: { Cookie } }),
      400,
      "invalid-request",
    );
  assert.equal(state.calls.length, 0);
});

test("lists page through opaque bound cursors and every page is reauthorized", async (t) => {
  const state = newState();
  const { port, rejects, logs } = await running(t, { state });
  const seen = [];
  let next = "/api/v1/folders?limit=2";
  const cursors = [];
  while (next) {
    const response = await call(port, next, { headers: { Cookie } });
    assert.equal(response.status, 200, response.body);
    assert.equal(response.headers["cache-control"], "no-store");
    assert.deepEqual(Object.keys(response.json), ["items", "nextCursor"]);
    seen.push(...response.json.items.map((item) => item.id));
    const cursor = response.json.nextCursor;
    if (cursor) {
      cursors.push(cursor);
      for (const id of ids) assert.equal(cursor.includes(id), false);
    }
    next = cursor
      ? `/api/v1/folders?cursor=${encodeURIComponent(cursor)}&limit=2`
      : null;
  }
  assert.deepEqual(seen, ids);
  assert.equal(cursors.length, 2);
  // Each page authenticated and asked the service again.
  assert.equal(state.calls.filter((c) => c.name === "listFolders").length, 3);
  assert.equal(state.calls[1].position, ids[1]);
  assert.ok(logs.some((l) => l.route === "folders-list" && l.status === 200));

  // A continuation may omit limit; a different limit is a mismatch.
  const resumed = await call(port, `/api/v1/folders?cursor=${cursors[0]}`, {
    headers: { Cookie },
  });
  assert.equal(resumed.status, 200, resumed.body);
  const before = state.calls.length;
  for (const path of [
    `/api/v1/folders?cursor=${cursors[0]}&limit=3`,
    // Tampered tail; a cursor that already ends in "AA" gets "BB", so the change is never a no-op.
    `/api/v1/folders?cursor=${cursors[0].slice(0, -2)}${cursors[0].endsWith("AA") ? "BB" : "AA"}`,
    `/api/v1/folders?cursor=${"A".repeat(4000)}`,
    "/api/v1/folders?cursor=not*base64",
    // Same cursor on another listing (purpose and filters are bound).
    `/api/v1/documents/${ids[0]}/revisions?cursor=${cursors[0]}`,
    `/api/v1/documents?view=mine&cursor=${cursors[0]}`,
  ]) {
    const response = await call(port, path, { headers: { Cookie } });
    assertError(response, 400, "invalid-cursor");
    assert.equal(
      response.json.error,
      "The cursor is invalid or expired. Restart the listing.",
    );
  }
  assert.equal(state.calls.length, before, "refused before any scan");
  assert.ok(rejects.length >= 5);
  assert.equal(JSON.stringify(rejects).includes(ids[1]), false);

  // A policy change between requests discards the page the service read under
  // the new policy version: the service is asked, its page is never returned.
  state.epoch++;
  const stale = await call(port, `/api/v1/folders?cursor=${cursors[0]}`, {
    headers: { Cookie },
  });
  assertError(stale, 400, "invalid-cursor");
  assert.equal(state.calls.length, before + 1);
  for (const id of ids) assert.equal(stale.body.includes(id), false);
  // A fresh listing under the new version works and binds it.
  const fresh = await call(port, "/api/v1/folders?limit=2", {
    headers: { Cookie },
  });
  assert.equal(fresh.status, 200);
  assert.equal(
    (
      await call(port, `/api/v1/folders?cursor=${fresh.json.nextCursor}`, {
        headers: { Cookie },
      })
    ).status,
    200,
  );
});

test("revision history cursors hide composite positions and bind the document", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  const first = await call(
    port,
    `/api/v1/documents/${ids[0]}/revisions?limit=4`,
    { headers: { Cookie } },
  );
  assert.equal(first.status, 200, first.body);
  assert.equal(first.json.items.length, 4);
  const cursor = first.json.nextCursor;
  assert.ok(cursor && !cursor.includes("2026-10"));
  const last = await call(
    port,
    `/api/v1/documents/${ids[0]}/revisions?cursor=${cursor}`,
    { headers: { Cookie } },
  );
  assert.deepEqual(last.json, { items: [{ id: ids[4] }], nextCursor: null });
  assert.deepEqual(state.calls.at(-1).position, {
    createdAt: "2026-10-04T00:00:00.000000Z",
    id: ids[3],
  });
  assertError(
    await call(port, `/api/v1/documents/${ids[1]}/revisions?cursor=${cursor}`, {
      headers: { Cookie },
    }),
    400,
    "invalid-cursor",
  );
});

test("single reads return ETags and pass decoded, validated IDs to the services", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  const folder = await call(port, `/api/v1/folders/${ids[0]}`, {
    headers: { Cookie },
  });
  assert.equal(folder.status, 200);
  assert.deepEqual(folder.json, { id: ids[0] });
  assert.equal(folder.headers.etag, `"${"e".repeat(43)}"`);
  const document = await call(port, `/api/v1/documents/${ids[2]}`, {
    headers: { Cookie },
  });
  assert.equal(document.headers.etag, `"${"d".repeat(43)}"`);
  const revision = await call(
    port,
    `/api/v1/documents/${ids[2]}/revisions/${ids[3]}`,
    { headers: { Cookie } },
  );
  assert.deepEqual(revision.json, { id: ids[3], documentId: ids[2] });
  // DG-338: a revision is a conditional read under the strong tag of its exact body; the
  // document keeps its If-Match ETag above.
  assert.equal(
    revision.headers.etag,
    `"${createHash("sha256").update(JSON.stringify(revision.json)).digest("hex")}"`,
  );
  await call(port, `/api/v1/documents?view=shared-drafts&folderId=${ids[4]}`, {
    headers: { Cookie },
  });
  assert.deepEqual(
    state.calls.map(({ name, ...rest }) => [name, rest]),
    [
      ["getFolder", { actor, folderId: ids[0] }],
      // DG-543: the document read asks for a merged whiteboard's forward to its target.
      ["getDocument", { actor, documentId: ids[2], forward: true }],
      ["getRevision", { actor, documentId: ids[2], revisionId: ids[3] }],
      [
        "listDocuments",
        {
          actor,
          view: "shared-drafts",
          folderId: ids[4],
          position: null,
          limit: 50,
        },
      ],
    ],
  );
});

test("DG-611: ?include=design adds the design, without an ETag and never as 304", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  const path = `/api/v1/documents/${ids[2]}`;
  const plain = await call(port, path, { headers: { Cookie } });
  assert.equal(plain.status, 200);
  // The read without include is what it was: its exact bytes, its tag, one service call.
  assert.equal(plain.body, JSON.stringify({ id: ids[2] }));
  assert.equal(plain.headers.etag, `"${"d".repeat(43)}"`);
  assert.deepEqual(
    state.calls.map(({ name }) => name),
    ["getDocument"],
  );
  const again = await call(port, path, {
    headers: { Cookie, "If-None-Match": plain.headers.etag },
  });
  assert.deepEqual(
    [again.status, again.body, again.headers.etag],
    [200, plain.body, plain.headers.etag],
  );
  // The document stays as it is; the folder's design changes between the two reads.
  for (const name of ["Alpha", "Beta"]) {
    state.design = {
      name,
      chosen: false,
      source: { step: "folder", folder: { id: ids[4], name: "Brand" } },
    };
    state.calls.length = 0;
    const answer = await call(port, `${path}?include=design`, {
      headers: { Cookie, "If-None-Match": plain.headers.etag },
    });
    assert.equal(answer.status, 200);
    assert.deepEqual(answer.json, { id: ids[2], design: state.design });
    assert.equal(answer.headers.etag, undefined);
    assert.deepEqual(state.calls, [
      { name: "getDocument", actor, documentId: ids[2], forward: true },
      { name: "getDocumentDesign", actor, document: { id: ids[2] } },
    ]);
  }
  // Not told: the document answers, design null.
  state.design = null;
  const untold = await call(port, `${path}?include=design`, {
    headers: { Cookie },
  });
  assert.deepEqual(untold.json, { id: ids[2], design: null });
});

test("DG-611: an unknown, repeated or combined include on a document read is 400 and reads nothing", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  for (const query of [
    "include=",
    "include=counts",
    "include=Design",
    "include=design,counts",
    "include=design&include=design",
    "include=design&other=1",
  ])
    assertError(
      await call(port, `/api/v1/documents/${ids[2]}?${query}`, {
        headers: { Cookie },
      }),
      400,
      "invalid-request",
    );
  assert.deepEqual(state.calls, []);
});

test("DG-611: a document that cannot be read is 404 with include=design too, and its design is not read", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  state.fail = new ManagedReadError("not-found");
  assertError(
    await call(port, `/api/v1/documents/${ids[2]}?include=design`, {
      headers: { Cookie },
    }),
    404,
    "not-found",
  );
  assert.equal(
    state.calls.some(({ name }) => name === "getDocumentDesign"),
    false,
  );
});

test("service failures map to non-leaking public errors", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  for (const [fail, status, code] of [
    [new ManagedReadError("not-found"), 404, "not-found"],
    [new StoreError("not-found"), 404, "not-found"],
    [
      new ManagedReadError("authentication-required"),
      401,
      "authentication-required",
    ],
    [new StoreError("invalid-input"), 400, "invalid-request"],
    [new ManagedReadError("capacity-exceeded"), 429, "capacity-exceeded"],
    [new StoreError("read-budget-exceeded"), 429, "capacity-exceeded"],
    [new ManagedReadError("unavailable"), 503, "service-unavailable"],
    [new StoreError("transaction-retry-required"), 503, "service-unavailable"],
    [new Error("SELECT secret FROM documents"), 503, "service-unavailable"],
    [new TypeError("internal-page-invalid"), 503, "service-unavailable"],
  ]) {
    state.fail = fail;
    for (const path of mounted()) {
      const response = await call(port, path, { headers: { Cookie } });
      assertError(response, status, code);
      assert.equal(response.body.includes("secret"), false);
      assert.equal(response.headers.etag, undefined);
    }
  }
});
