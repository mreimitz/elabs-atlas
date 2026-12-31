import assert from "node:assert/strict";
import { test } from "node:test";
import { request } from "node:http";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { OWNED_CHART_REFUSALS } from "../../server/managed/owned-charts.mjs";
import {
  asChoiceRenameRefusal,
  StoreError,
} from "../../server/managed/store-errors.mjs";
import { TableRowsError } from "../../server/managed/table-rows.mjs";
import { managedRoute } from "../../server/managed/routes/index.mjs";
import { readJsonBody } from "../../server/managed/routes/body.mjs";
import { defineRoutes } from "../../server/managed/routes/table.mjs";
import {
  domainWriteAdapter,
  identityAdapter,
} from "../../server/managed/composition.mjs";
import {
  STORY_CREATE_ELSEWHERE,
  writeError,
} from "../../server/managed/routes/domain.mjs";
import {
  createCursorCodec,
  createCursorPagination,
} from "../../server/managed/cursors.mjs";
import { unsafeThenAuthenticate } from "./helpers/unsafe-identity.mjs";
import { identityHarness } from "./helpers/identity-harness.mjs";

const ORIGIN = "https://atlas.example.test";
const SESSION = "S".repeat(43);
const OTHER_SESSION = "O".repeat(43);
const CSRF = "C".repeat(43);
const OTHER_CSRF = "D".repeat(43);
const ETAG = `"${"e".repeat(43)}"`;
const id = randomUUID();
const actor = Object.freeze({
  id: randomUUID(),
  sessionId: randomUUID(),
  sessionVersion: "1",
  identityVersion: "1",
  expiresAt: Date.now() + 3600000,
});
const TENANT = randomUUID();
// Real sealed cursors for the principal search route.
const pagination = createCursorPagination(
  createCursorCodec({ keys: [{ id: "k1", key: Buffer.alloc(32, 7) }] }),
);
const cookie = (session = SESSION) => `__Host-atlas_session=${session}`;

function newState() {
  return { calls: [], authenticated: 0, csrfChecks: 0, fail: null };
}

// Mirrors identity.assertUnsafe: exact Origin first, then the header token
// must match the CSRF hash bound to the presented session.
function fakeIdentity(state) {
  const csrfBySession = new Map([
    [SESSION, CSRF],
    [OTHER_SESSION, OTHER_CSRF],
  ]);
  return {
    origin: ORIGIN,
    authenticateUnsafe(input) {
      return unsafeThenAuthenticate(this, input);
    },
    assertUnsafe: async ({ origin, sessionToken, csrfToken }) => {
      state.csrfChecks++;
      if (origin !== ORIGIN) throw new IdentityError("csrf-invalid");
      if (!csrfBySession.has(sessionToken))
        throw new IdentityError("authentication-required");
      if (csrfBySession.get(sessionToken) !== csrfToken)
        throw new IdentityError("csrf-invalid");
      return true;
    },
    authenticate: async ({ sessionToken }) => {
      state.authenticated++;
      if (!csrfBySession.has(sessionToken))
        throw new IdentityError("authentication-required");
      return actor;
    },
  };
}

function fakeWrites(state) {
  const record = (name, input) => {
    state.calls.push({ name, ...input });
    if (state.fail) throw state.fail;
  };
  return {
    createFolder: async (input) => {
      record("createFolder", input);
      return { value: { id, created: "folder" }, etag: ETAG };
    },
    setFolderGrants: async (input) => {
      record("setFolderGrants", input);
      return { value: { id: input.folderId }, etag: ETAG };
    },
    listFolderGrants: async (input) => {
      record("listFolderGrants", input);
      // DG-506: the service answers the page's inherited rows and General
      // access with the folder's own grants.
      return {
        items: [{ id, role: "reader" }],
        inherited: [
          { role: "folder-owner", through: { folderId: id, name: null } },
        ],
        generalAccess: "parent",
      };
    },
    previewFolderGrants: async (input) => {
      record("previewFolderGrants", input);
      return { value: { locksOutDiagramUsers: state.lockout === true } };
    },
    createDocument: async (input) => {
      record("createDocument", input);
      return { value: { id, created: "document" }, etag: ETAG };
    },
    createStory: async (input) => {
      record("createStory", input);
      return { value: { id, created: "story" }, etag: ETAG };
    },
    createFromTemplate: async (input) => {
      record("createFromTemplate", input);
      // DG-557: the service's own etag never becomes this answer's header.
      return {
        value: { id, created: "document", templatePublicationId: id },
        etag: ETAG,
      };
    },
    saveRevision: async (input) => {
      record("saveRevision", input);
      // DG-534: a test may stand in for the content service's keyed save.
      if (state.saveRevision) return state.saveRevision(input);
      return { value: { id, documentId: input.documentId }, etag: ETAG };
    },
    searchPrincipals: async (input) => {
      record("searchPrincipals", input);
      return (
        state.searchPages?.shift() ?? {
          items: [],
          exhausted: true,
          nextPosition: null,
          policyVersion: "1",
        }
      );
    },
    deleteFolder: async (input) => {
      record("deleteFolder", input);
      return {};
    },
    renameDocument: async (input) => {
      record("renameDocument", input);
      return {
        value: { id: input.documentId, title: input.input.title },
        etag: ETAG,
      };
    },
    makeLocalCopy: async (input) => {
      record("makeLocalCopy", input);
      return { value: { id, parentDocumentId: id }, etag: ETAG };
    },
    moveToLibrary: async (input) => {
      record("moveToLibrary", input);
      return { value: { id: input.documentId }, etag: ETAG };
    },
    saveTableTemplate: async (input) => {
      record("saveTableTemplate", input);
      return { value: { id, created: "template" }, etag: ETAG };
    },
    getDocumentOwner: async (input) => {
      record("getDocumentOwner", input);
      return {
        value: { documentId: input.documentId, ownerId: id },
        etag: ETAG,
      };
    },
    setDocumentOwner: async (input) => {
      record("setDocumentOwner", input);
      return {
        value: { id: input.documentId, ownerId: input.input.owner?.objectId },
        etag: ETAG,
      };
    },
    sendShareEmail: async (input) => {
      record("sendShareEmail", input);
      return { value: { results: [] } };
    },
    sendAssetShareEmail: async (input) => {
      record("sendAssetShareEmail", input);
      return { value: { results: [] } };
    },
    // DG-611: a folder's design system; each answers the FolderDesignSystem state.
    getFolderDesignSystem: async (input) => {
      record("getFolderDesignSystem", input);
      return { folderId: input.folderId, own: null, nearest: null };
    },
    setFolderDesignSystem: async (input) => {
      record("setFolderDesignSystem", input);
      return {
        folderId: input.folderId,
        own: { packageId: input.input.packageId, setBy: actor.id, setAt: "x" },
        nearest: {
          packageId: input.input.packageId,
          folderId: input.folderId,
          inherited: false,
        },
      };
    },
    clearFolderDesignSystem: async (input) => {
      record("clearFolderDesignSystem", input);
      return { folderId: input.folderId, own: null, nearest: null };
    },
    renameFolder: async (input) => {
      record("renameFolder", input);
      if (state.fail) throw state.fail;
      return {
        value: { id: input.folderId, name: input.input.name },
        etag: ETAG,
      };
    },
  };
}

function fakeReads(state) {
  return {
    tenantId: TENANT,
    pagination,
    getFolder: async (input) => {
      state.calls.push({ name: "getFolder", ...input });
      const etag = state.folderEtags?.shift() ?? ETAG;
      return { value: { id: input.folderId }, etag };
    },
  };
}

async function running(
  t,
  { state, writes = true, reads = true, identity } = {},
) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-write-routes-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "dist"));
  await writeFile(join(dir, "dist/index.html"), "<!doctype html>");
  await writeFile(
    join(dir, "dist/.atlas-managed-build.json"),
    '{"version":1,"mode":"managed"}',
  );
  const logs = [];
  const server = await createManagedServer({
    config: { ...loadManagedConfig({}), distDir: join(dir, "dist"), port: 0 },
    dependencies: {
      identity: identity ?? fakeIdentity(state),
      ...(writes ? { writes: fakeWrites(state) } : {}),
      ...(reads ? { reads: fakeReads(state) } : {}),
    },
    logger: (entry) => logs.push(entry),
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => shutdownManagedServer(server, { graceMs: 100 }));
  return { port: server.address().port, logs };
}

function call(port, path, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path, method, headers, agent: false },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString();
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: text,
            json: text ? JSON.parse(text) : undefined,
          });
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

function assertError(response, status, code) {
  assert.equal(response.status, status, response.body);
  assert.deepEqual(Object.keys(response.json), ["error", "code", "requestId"]);
  assert.equal(response.json.code, code);
  assert.equal(response.headers["cache-control"], "no-store");
}

const routes = {
  createFolder: { method: "POST", path: "/api/v1/folders" },
  setFolderGrants: {
    method: "PUT",
    path: `/api/v1/folders/${id}/grants`,
    ifMatch: true,
  },
  createDocument: { method: "POST", path: "/api/v1/documents" },
  createFromTemplate: {
    method: "POST",
    path: `/api/v1/documents/${id}/new-document`,
  },
  renameDocument: {
    method: "PATCH",
    path: `/api/v1/documents/${id}`,
    ifMatch: true,
  },
  makeLocalCopy: {
    method: "POST",
    path: `/api/v1/documents/${id}/local-copy`,
  },
  moveToLibrary: {
    method: "POST",
    path: `/api/v1/documents/${id}/move-to-library`,
    ifMatch: true,
  },
  saveRevision: {
    method: "POST",
    path: `/api/v1/documents/${id}/revisions`,
    ifMatch: true,
  },
  setDocumentOwner: {
    method: "PUT",
    path: `/api/v1/documents/${id}/owner`,
    ifMatch: true,
  },
};

/** A fully valid write request; `overrides` replaces or (undefined) drops headers. */
function write(port, route, { headers = {}, body = '{"x":1}', path } = {}) {
  const base = {
    Cookie: cookie(),
    Origin: ORIGIN,
    "X-CSRF-Token": CSRF,
    "Content-Type": "application/json",
    ...(route.ifMatch ? { "If-Match": ETAG } : {}),
  };
  for (const [key, value] of Object.entries(headers))
    if (value === undefined) delete base[key];
    else base[key] = value;
  return call(port, path ?? route.path, {
    method: route.method,
    headers: { ...base, "Content-Length": Buffer.byteLength(body) },
    body,
  });
}

test("a template answers a refusal of its example rows as the rows routes do", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  const template = {
    method: "POST",
    path: `/api/v1/documents/${id}/template`,
  };
  const made = await write(port, template);
  assert.equal(made.status, 201, made.body);
  for (const [error, status, code] of [
    [new TableRowsError("table-unreadable"), 409, "conflict"],
    [new TableRowsError("table-gone"), 404, "not-found"],
    // Any other refusal stays the write routes' own.
    [new StoreError("rows-copy-not-allowed"), 403, "rows-copy-not-allowed"],
    [new StoreError("idempotency-conflict"), 409, "idempotency-conflict"],
  ]) {
    state.fail = error;
    assertError(await write(port, template), status, code);
  }
});

test("exactly the five write-slice operations are mounted with body limits", () => {
  assert.equal(managedRoute("/api/v1/folders", "POST").name, "folders-create");
  assert.equal(
    managedRoute(`/api/v1/folders/${id}/grants`, "PUT").name,
    "folder-grants-set",
  );
  assert.equal(
    managedRoute(`/api/v1/folders/${id}/grants`, "GET").name,
    "folder-grants-list",
  );
  assert.equal(
    managedRoute("/api/v1/documents", "POST").name,
    "documents-create",
  );
  assert.equal(
    managedRoute(`/api/v1/documents/${id}/revisions`, "POST").name,
    "revisions-create",
  );
  assert.equal(managedRoute("/api/v1/folders", "POST").maxBodyBytes, 262144);
  assert.equal(
    managedRoute("/api/v1/documents", "POST").maxBodyBytes,
    4 * 1024 * 1024,
  );
  assert.equal(
    managedRoute(`/api/v1/documents/${id}/revisions`, "POST").maxBodyBytes,
    4 * 1024 * 1024,
  );
  assert.equal(
    managedRoute(`/api/v1/folders/${id}/grants`, "GET").maxBodyBytes,
    undefined,
  );
  // DG-276: the owner read (no body) is mounted beside the owner change; nothing else is.
  assert.equal(
    managedRoute(`/api/v1/documents/${id}/owner`, "GET").name,
    "documents-owner-get",
  );
  assert.equal(
    managedRoute(`/api/v1/documents/${id}/owner`, "GET").maxBodyBytes,
    undefined,
  );
  for (const [path, method] of [
    [`/api/v1/folders/${id}/grants`, "POST"],
    [`/api/v1/folders/${id}/grants`, "PATCH"],
    [`/api/v1/folders/${id}`, "PUT"],
    [`/api/v1/documents/${id}`, "PUT"],
    [`/api/v1/documents/${id}/move`, "PUT"],
    [`/api/v1/documents/${id}/owner`, "POST"],
    [`/api/v1/documents/${id}/owner`, "PATCH"],
    ["/api/v1/references", "POST"],
  ])
    assert.equal(managedRoute(path, method), undefined, `${method} ${path}`);
  const handler = () => {};
  for (const bad of [
    { method: "GET", maxBodyBytes: 10 },
    { method: "POST", maxBodyBytes: 0 },
    { method: "POST", maxBodyBytes: 8 * 1024 * 1024 + 1 },
    { method: "POST", maxBodyBytes: 1.5 },
  ])
    assert.throws(() =>
      defineRoutes([{ name: "x", path: "/api/v1/x", handler, ...bad }]),
    );
});

test("anonymous writes are 401 before any CSRF check or service", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  for (const route of Object.values(routes)) {
    const response = await write(port, route, {
      headers: { Cookie: undefined },
    });
    assertError(response, 401, "authentication-required");
  }
  assertError(
    await call(port, `/api/v1/folders/${id}/grants`),
    401,
    "authentication-required",
  );
  assert.equal(state.csrfChecks, 0);
  assert.equal(state.authenticated, 0);
  assert.deepEqual(state.calls, []);
});

test("missing write services fail closed with 503", async (t) => {
  const state = newState();
  const { port } = await running(t, { state, writes: false });
  for (const route of Object.values(routes))
    assertError(await write(port, route), 503, "service-unavailable");
  assertError(
    await call(port, `/api/v1/folders/${id}/grants`, {
      headers: { Cookie: cookie() },
    }),
    503,
    "service-unavailable",
  );
  assert.equal(state.csrfChecks, 0);
  assert.deepEqual(state.calls, []);
});

test("Origin and CSRF are checked before identity recheck and any service", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  for (const route of Object.values(routes)) {
    for (const headers of [
      { Origin: undefined },
      { Origin: "https://evil.example" },
      { Origin: `${ORIGIN}/` },
      { Origin: "null" },
      { Origin: "http://atlas.example.test" },
      { "X-CSRF-Token": undefined },
      { "X-CSRF-Token": "wrong" },
      { "X-CSRF-Token": OTHER_CSRF },
      // The other session's own token is valid only for the other session.
      { Cookie: cookie(), "X-CSRF-Token": OTHER_CSRF },
      {
        Cookie: `__Host-atlas_session=${SESSION}; __Host-atlas_csrf=${CSRF}`,
        "X-CSRF-Token": undefined,
      },
    ])
      assertError(await write(port, route, { headers }), 403, "csrf-invalid");
    // Repeated Origin or CSRF headers are ambiguous (handler level: the
    // Node client cannot send them reliably).
    for (const headersDistinct of [
      { origin: [ORIGIN, ORIGIN], "x-csrf-token": [CSRF] },
      { origin: [ORIGIN], "x-csrf-token": [CSRF, CSRF] },
    ])
      await assert.rejects(
        managedRoute(route.path, route.method).handler({
          req: {
            url: route.path,
            headersDistinct: { ...headersDistinct, cookie: [cookie()] },
          },
          res: { setHeader() {} },
          dependencies: {
            identity: fakeIdentity(state),
            writes: fakeWrites(state),
          },
          requestId: "r",
        }),
        (error) => error.status === 400 && error.code === "invalid-request",
      );
  }
  assert.equal(state.authenticated, 0);
  assert.deepEqual(state.calls, []);
  // The other session with its own token passes.
  const ok = await write(port, routes.createFolder, {
    headers: { Cookie: cookie(OTHER_SESSION), "X-CSRF-Token": OTHER_CSRF },
  });
  assert.equal(ok.status, 201, ok.body);
});

// DG-342: the same refusals through the real identity, whose CSRF check runs
// inside the authentication transaction, on every write method.
test("the real identity refuses Origin, CSRF and session in its one transaction, before any service, on every write method", async (t) => {
  const h = identityHarness();
  const signedIn = async () => {
    const { cookies } = await h.login();
    return { session: cookies[0].value, csrf: cookies[1].value };
  };
  const first = await signedIn();
  // Another session of the same person, and one that signed out.
  const second = await signedIn();
  const signedOut = await signedIn();
  await h.identity.logout({
    sessionToken: signedOut.session,
    csrfToken: signedOut.csrf,
    origin: h.config.origin,
  });
  const state = newState();
  const { port } = await running(t, {
    state,
    identity: identityAdapter(h.identity, h.config),
  });
  const graphReads = h.controls.graphReads;
  const unsafe = [
    ...Object.values(routes),
    { method: "DELETE", path: `/api/v1/folders/${id}`, ifMatch: true },
  ];
  assert.deepEqual([...new Set(unsafe.map((route) => route.method))].sort(), [
    "DELETE",
    "PATCH",
    "POST",
    "PUT",
  ]);
  const as = (who, headers = {}) => ({
    Cookie: cookie(who.session),
    Origin: h.config.origin,
    "X-CSRF-Token": who.csrf,
    ...headers,
  });
  for (const route of unsafe) {
    const send = (headers) =>
      write(port, route, {
        headers,
        body: route.method === "DELETE" ? "" : '{"x":1}',
      });
    for (const headers of [
      as(first, { Origin: undefined }),
      as(first, { Origin: `${h.config.origin}/` }),
      as(first, { "X-CSRF-Token": undefined }),
      as(first, { "X-CSRF-Token": "W".repeat(43) }),
      // The other session of the same person: its token is bound to it.
      as(first, { "X-CSRF-Token": second.csrf }),
      as(second, { "X-CSRF-Token": first.csrf }),
      // The signed-out session's token, replayed on a live session.
      as(first, { "X-CSRF-Token": signedOut.csrf }),
    ])
      assertError(await send(headers), 403, "csrf-invalid");
    // The signed-out session itself, with its own token: 401.
    assertError(await send(as(signedOut)), 401, "authentication-required");
  }
  // Nothing reached a service or the directory.
  assert.deepEqual(state.calls, []);
  assert.equal(h.controls.graphReads, graphReads);
  // Each session with its own token passes.
  for (const who of [first, second]) {
    const ok = await write(port, routes.createFolder, { headers: as(who) });
    assert.equal(ok.status, 201, ok.body);
  }
  assert.equal(state.calls.length, 2);
});

test("an invalid session is 401 and clears cookies; outages keep them", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  const denied = await write(port, routes.createDocument, {
    headers: { Cookie: cookie("X".repeat(43)) },
  });
  assertError(denied, 401, "authentication-required");
  assert.ok(
    denied.headers["set-cookie"].some((value) =>
      value.startsWith("__Host-atlas_session=;"),
    ),
  );
  state.fail = new StoreError("authentication-required");
  const revoked = await write(port, routes.createDocument);
  assertError(revoked, 401, "authentication-required");
  assert.ok(revoked.headers["set-cookie"]);
  state.fail = new StoreError("store-unavailable");
  const outage = await write(port, routes.createDocument);
  assertError(outage, 503, "service-unavailable");
  assert.equal(outage.headers["set-cookie"], undefined);
});

test("content type, JSON, query and path parameters are strict", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  for (const route of Object.values(routes)) {
    for (const type of [
      undefined,
      "text/plain",
      "application/x-www-form-urlencoded",
      "multipart/form-data; boundary=x",
      "application/json; charset=latin1",
      "application/jsonp",
      "application/json-patch+json",
    ])
      assertError(
        await write(port, route, { headers: { "Content-Type": type } }),
        400,
        "invalid-request",
      );
    for (const body of [
      "",
      "{",
      "[]",
      "null",
      '"text"',
      "1",
      '{"a":1}{"b":2}',
      "﻿{}",
    ])
      assertError(await write(port, route, { body }), 400, "invalid-request");
    assertError(
      await write(port, route, { path: `${route.path}?x=1` }),
      400,
      "invalid-request",
    );
  }
  // Invalid UTF-8 is refused, never replaced.
  const raw = Buffer.from([
    0x7b, 0x22, 0x61, 0x22, 0x3a, 0x22, 0xff, 0x22, 0x7d,
  ]);
  assertError(
    await call(port, "/api/v1/folders", {
      method: "POST",
      headers: {
        Cookie: cookie(),
        Origin: ORIGIN,
        "X-CSRF-Token": CSRF,
        "Content-Type": "application/json",
        "Content-Length": raw.length,
      },
      body: raw,
    }),
    400,
    "invalid-request",
  );
  for (const path of [
    `/api/v1/folders/${id.toUpperCase()}/grants`,
    "/api/v1/folders/not-a-uuid/grants",
  ])
    assertError(
      await write(port, routes.setFolderGrants, { path }),
      400,
      "invalid-request",
    );
  assert.deepEqual(state.calls, []);
  // Explicit UTF-8 charset and casing are accepted.
  for (const type of [
    "application/json; charset=utf-8",
    "Application/JSON;charset=UTF-8",
    'application/json; charset="utf-8"',
  ]) {
    const ok = await write(port, routes.createFolder, {
      headers: { "Content-Type": type },
    });
    assert.equal(ok.status, 201, ok.body);
  }
});

test("body size limits are per route and enforced before parsing", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  // Declared Content-Length above the route limit: 413 before authentication.
  for (const [route, length] of [
    [routes.createFolder, 262145],
    [routes.setFolderGrants, 262145],
    [routes.createDocument, 4 * 1024 * 1024 + 1],
    [routes.makeLocalCopy, 16 * 1024 + 1],
    [routes.moveToLibrary, 16 * 1024 + 1],
    [routes.saveRevision, 4 * 1024 * 1024 + 1],
  ])
    assertError(
      await call(port, route.path, {
        method: route.method,
        headers: { Cookie: cookie(), "Content-Length": String(length) },
      }),
      413,
      "request-too-large",
    );
  assert.equal(state.csrfChecks, 0);
  // A document body beyond the global 64 KiB default is accepted.
  const yaml = "x".repeat(300000);
  const big = await write(port, routes.createDocument, {
    body: JSON.stringify({ yaml }),
  });
  assert.equal(big.status, 201, big.body);
  assert.equal(state.calls.at(-1).input.yaml, yaml);
  // Reads still refuse bodies.
  assertError(
    await call(port, `/api/v1/folders/${id}/grants`, {
      headers: { Cookie: cookie(), "Content-Length": "2" },
      body: "{}",
    }),
    400,
    "body-not-supported",
  );
});

test("the streaming reader bounds chunked bodies and rejects bad encodings", async () => {
  const stream = (...chunks) =>
    Readable.from(chunks.map((c) => Buffer.from(c)));
  assert.deepEqual(await readJsonBody(stream('{"a"', ":1}"), 100), { a: 1 });
  await assert.rejects(
    readJsonBody(stream("{", '"a":"', "x".repeat(200), '"}'), 100),
    (error) => error.status === 413 && error.code === "request-too-large",
  );
  // Exactly at the limit is accepted.
  const exact = JSON.stringify({ a: "x".repeat(92) });
  assert.equal(Buffer.byteLength(exact), 100);
  assert.deepEqual(await readJsonBody(stream(exact), 100), {
    a: "x".repeat(92),
  });
  for (const bad of [
    [0xef, 0xbb, 0xbf, 0x7b, 0x7d],
    [0x7b, 0xc3, 0x7d],
  ])
    await assert.rejects(
      readJsonBody(Readable.from([Buffer.from(bad)]), 100),
      (error) => error.status === 400,
    );
  const failing = new Readable({
    read() {
      this.destroy(new Error("reset"));
    },
  });
  await assert.rejects(
    readJsonBody(failing, 100),
    (error) => error.status === 400,
  );
  await assert.rejects(
    readJsonBody(stream("{}"), 0),
    (error) => error.status === 400,
  );
  // An already destroyed or aborted request is refused at once (it would
  // never emit "end").
  const destroyed = stream("{}");
  destroyed.destroy();
  await assert.rejects(
    readJsonBody(destroyed, 100),
    (error) => error.status === 400,
  );
  const aborted = stream("{}");
  Object.defineProperty(aborted, "readableAborted", { value: true });
  await assert.rejects(
    readJsonBody(aborted, 100),
    (error) => error.status === 400,
  );
});

// DG-504 milestone 1: the two sharing emails take an optional Idempotency-Key.
test("the sharing emails pass an optional Idempotency-Key to the service and refuse a malformed one", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  const emails = {
    sendShareEmail: {
      method: "POST",
      path: `/api/v1/folders/${id}/grants/email`,
    },
    sendAssetShareEmail: {
      method: "POST",
      path: `/api/v1/documents/${id}/access/email`,
    },
  };
  const key = randomUUID();
  for (const [name, route] of Object.entries(emails)) {
    state.calls = [];
    const keyed = await write(port, route, {
      headers: { "Idempotency-Key": key },
    });
    assert.equal(keyed.status, 200, keyed.body);
    assert.equal(state.calls.length, 1, name);
    assert.equal(state.calls[0].name, name);
    assert.equal(state.calls[0].idempotencyKey, key, name);
    // Without the header nothing changes: no key reaches the service.
    const plain = await write(port, route);
    assert.equal(plain.status, 200, plain.body);
    assert.equal(state.calls.length, 2, name);
    assert.equal("idempotencyKey" in state.calls[1], false, name);
    // Not a canonical UUID: 400 before the service runs.
    for (const bad of ["not-a-key", key.toUpperCase(), `${key}0`])
      assertError(
        await write(port, route, { headers: { "Idempotency-Key": bad } }),
        400,
        "invalid-request",
      );
    assert.equal(state.calls.length, 2, name);
  }
});

// DG-504 milestone 1: the key's refusals are 409 on the email routes only.
// writeError, which the MCP tools reuse, never answers them (the tools learn
// these codes with their own contract bump).
test("the sharing emails answer a key's refusals as 409; writeError does not", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  const routes = [
    { method: "POST", path: `/api/v1/folders/${id}/grants/email` },
    { method: "POST", path: `/api/v1/documents/${id}/access/email` },
  ];
  for (const code of ["idempotency-conflict", "idempotency-in-progress"]) {
    state.fail = new StoreError(code);
    for (const route of routes)
      assertError(
        await write(port, route, {
          headers: { "Idempotency-Key": randomUUID() },
        }),
        409,
        code,
      );
    assert.notEqual(writeError(new StoreError(code)).code, code);
  }
});

// DG-504 milestone 2: the folder, document and story creates take an
// optional Idempotency-Key and pass it to the write adapter.
const CREATES = [routes.createFolder, routes.createDocument];
test("the creates pass an optional Idempotency-Key on and refuse a malformed one", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  const creates = {
    createFolder: routes.createFolder,
    createDocument: routes.createDocument,
    createStory: { method: "POST", path: "/api/v1/stories" },
  };
  const key = randomUUID();
  for (const [name, route] of Object.entries(creates)) {
    state.calls = [];
    const keyed = await write(port, route, {
      headers: { "Idempotency-Key": key },
    });
    assert.equal(keyed.status, 201, keyed.body);
    assert.deepEqual(state.calls, [
      {
        name,
        actor: state.calls[0].actor,
        input: { x: 1 },
        requestId: state.calls[0].requestId,
        idempotencyKey: key,
      },
    ]);
    // Without the header no key reaches the service.
    const plain = await write(port, route);
    assert.equal(plain.status, 201, plain.body);
    assert.equal("idempotencyKey" in state.calls[1], false, name);
    for (const bad of ["not-a-key", key.toUpperCase(), `${key}0`])
      assertError(
        await write(port, route, { headers: { "Idempotency-Key": bad } }),
        400,
        "invalid-request",
      );
    assert.equal(state.calls.length, 2, name);
  }
});

// DG-534: the save takes the same optional Idempotency-Key (DG-343's
// `content.save` key) so a browser can retry a save whose answer was lost.
const KEYED = [...CREATES, routes.createFromTemplate, routes.saveRevision];
test("the save passes an optional Idempotency-Key on and refuses a malformed one", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  const key = randomUUID();
  const keyed = await write(port, routes.saveRevision, {
    headers: { "Idempotency-Key": key },
  });
  assert.equal(keyed.status, 201, keyed.body);
  assert.equal(keyed.headers.etag, ETAG);
  assert.deepEqual(state.calls, [
    {
      name: "saveRevision",
      actor: state.calls[0].actor,
      documentId: id,
      input: { x: 1 },
      ifMatch: ETAG,
      requestId: state.calls[0].requestId,
      idempotencyKey: key,
    },
  ]);
  // Without the header no key reaches the service.
  const plain = await write(port, routes.saveRevision);
  assert.equal(plain.status, 201, plain.body);
  assert.equal("idempotencyKey" in state.calls[1], false);
  for (const bad of ["not-a-key", key.toUpperCase(), `${key}0`])
    assertError(
      await write(port, routes.saveRevision, {
        headers: { "Idempotency-Key": bad },
      }),
      400,
      "invalid-request",
    );
  // A key never stands in for the If-Match the save requires.
  assertError(
    await write(port, routes.saveRevision, {
      headers: { "Idempotency-Key": key, "If-Match": undefined },
    }),
    428,
    "precondition-required",
  );
  assert.equal(state.calls.length, 2);
});

// DG-557: the template is the address, the body goes through as sent, and the
// answer names the template's publication, with no ETag.
test("a create from a template passes its ID, the body and an optional key on", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  const key = randomUUID();
  const made = await write(port, routes.createFromTemplate, {
    headers: { "Idempotency-Key": key },
  });
  assert.equal(made.status, 201, made.body);
  assert.equal(made.headers.etag, undefined);
  assert.equal(made.json.templatePublicationId, id);
  assert.deepEqual(state.calls, [
    {
      name: "createFromTemplate",
      actor: state.calls[0].actor,
      templateDocumentId: id,
      input: { x: 1 },
      requestId: state.calls[0].requestId,
      idempotencyKey: key,
    },
  ]);
  const plain = await write(port, routes.createFromTemplate);
  assert.equal(plain.status, 201, plain.body);
  assert.equal("idempotencyKey" in state.calls[1], false);
  // Each refusal of the service keeps its own plain sentence.
  for (const refusal of ["template-kind", "template-unpublished"]) {
    state.fail = Object.assign(new StoreError("owned-chart-refused"), {
      refusal,
    });
    const refused = await write(port, routes.createFromTemplate);
    assertError(refused, 409, "conflict");
    assert.equal(refused.json.error, OWNED_CHART_REFUSALS[refusal]);
  }
});

// DG-534: a keyed save through the route, against a stand-in that keeps keys
// as the content service's retryFor does: the key is looked up before the
// If-Match check, its fingerprint is the document and the body as sent, and
// the same key with another body is the marked conflict.
test("a keyed save repeat replays the first 201, even under a stale If-Match; another body is 409", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  const etagOf = (version) => `"${String(version).padStart(43, "v")}"`;
  const stored = new Map();
  let version = 1,
    writes = 0;
  state.saveRevision = async ({
    documentId,
    input,
    ifMatch,
    idempotencyKey,
  }) => {
    const fingerprint = JSON.stringify({ documentId, input });
    const earlier = stored.get(idempotencyKey);
    if (earlier) {
      if (earlier.fingerprint !== fingerprint)
        throw Object.defineProperty(new StoreError("conflict"), "idempotency", {
          value: true,
        });
      return { value: earlier.value, etag: etagOf(version) };
    }
    if (ifMatch !== etagOf(version))
      throw new StoreError("precondition-failed");
    version += 1;
    writes += 1;
    const value = { id: randomUUID(), documentId };
    if (idempotencyKey !== undefined)
      stored.set(idempotencyKey, { fingerprint, value });
    return { value, etag: etagOf(version) };
  };
  const key = randomUUID(),
    body = '{"yaml":"a: 1\\n"}';
  const first = await write(port, routes.saveRevision, {
    headers: { "Idempotency-Key": key, "If-Match": etagOf(1) },
    body,
  });
  assert.equal(first.status, 201, first.body);
  assert.equal(first.headers.etag, etagOf(2));
  // The answer was lost: the client sends the same key and body with the
  // If-Match it still holds, which is now stale.
  const again = await write(port, routes.saveRevision, {
    headers: { "Idempotency-Key": key, "If-Match": etagOf(1) },
    body,
  });
  assert.equal(again.status, 201, again.body);
  assert.deepEqual(again.json, first.json);
  assert.equal(again.headers.etag, etagOf(2));
  assert.equal(writes, 1);
  // The same key with another body is refused and writes nothing.
  assertError(
    await write(port, routes.saveRevision, {
      headers: { "Idempotency-Key": key, "If-Match": etagOf(2) },
      body: '{"yaml":"a: 2\\n"}',
    }),
    409,
    "idempotency-conflict",
  );
  // Without a key the same stale request is the ordinary 412.
  assertError(
    await write(port, routes.saveRevision, {
      headers: { "If-Match": etagOf(1) },
      body,
    }),
    412,
    "precondition-failed",
  );
  assert.equal(writes, 1);
  assert.equal(state.calls.length, 4);
});

test("If-Match and Idempotency-Key follow the contract per operation", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  for (const route of [routes.setFolderGrants, routes.saveRevision])
    assertError(
      await write(port, route, { headers: { "If-Match": undefined } }),
      428,
      "precondition-required",
    );
  for (const route of [
    routes.createFolder,
    routes.createDocument,
    routes.makeLocalCopy,
  ])
    assertError(
      await write(port, route, { headers: { "If-Match": ETAG } }),
      400,
      "invalid-request",
    );
  // Only the creates (DG-504 milestone 2, DG-557) and the save (DG-534) declare
  // an optional Idempotency-Key; every other command refuses it rather than
  // silently ignoring it (a client must not believe a retry is deduplicated).
  for (const route of Object.values(routes).filter(
    (route) => !KEYED.includes(route),
  ))
    assertError(
      await write(port, route, {
        headers: { "Idempotency-Key": randomUUID() },
      }),
      400,
      "invalid-request",
    );
  assert.deepEqual(state.calls, []);
  // The raw If-Match header reaches the service, which owns format and
  // freshness: malformed/weak/wildcard is 400, stale is 412.
  for (const value of ["*", `W/${ETAG}`, `${ETAG}, ${ETAG}`]) {
    state.fail = new StoreError("invalid-input");
    assertError(
      await write(port, routes.saveRevision, {
        headers: { "If-Match": value },
      }),
      400,
      "invalid-request",
    );
    assert.equal(state.calls.at(-1).ifMatch, value);
  }
  state.fail = new StoreError("precondition-failed");
  for (const route of [routes.setFolderGrants, routes.saveRevision])
    assertError(await write(port, route), 412, "precondition-failed");
});

test("service outcomes map to non-leaking public errors", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  const cases = [
    ["not-found", 404, "not-found"],
    ["invalid-input", 400, "invalid-request"],
    ["conflict", 409, "conflict"],
    ["stale-base", 409, "conflict"],
    ["document-in-use", 409, "conflict"],
    ["invalid-content", 422, "validation-failed"],
    ["capacity-exceeded", 429, "capacity-exceeded"],
    ["precondition-required", 428, "precondition-required"],
    ["content-too-large", 413, "request-too-large"],
    ["transaction-retry-required", 503, "service-unavailable"],
    ["unavailable", 503, "service-unavailable"],
  ];
  for (const route of Object.values(routes))
    for (const [code, status, publicCode] of cases) {
      state.fail = new StoreError(code);
      const response = await write(port, route);
      assertError(response, status, publicCode);
      assert.equal(response.headers.etag, undefined);
    }
  // An unreadable folder and a missing one are indistinguishable.
  state.fail = new StoreError("not-found");
  const a = await write(port, routes.setFolderGrants);
  const b = await write(port, routes.setFolderGrants, {
    path: `/api/v1/folders/${randomUUID()}/grants`,
  });
  assert.deepEqual({ ...a.json, requestId: 0 }, { ...b.json, requestId: 0 });
  // A grant needing a directory lookup when Atlas holds no Microsoft sign-in
  // for the caller: they sign in again.
  state.fail = new IdentityError("directory-sign-in-required");
  for (const route of [routes.createFolder, routes.setFolderGrants]) {
    const refused = await write(port, route);
    assertError(refused, 403, "directory-sign-in-required");
    assert.equal(
      refused.json.error,
      "Atlas needs you to sign in again before it can look people up in the Microsoft directory.",
    );
  }
  // DG-227: the generic create's refusal of a story names the story create in
  // the body's `error` sentence.
  state.fail = new StoreError("story-create-elsewhere");
  const story = await write(port, routes.createDocument);
  assertError(story, 400, "invalid-request");
  assert.equal(story.json.error, STORY_CREATE_ELSEWHERE);
  state.fail = new Error("boom: secret detail");
  const unknown = await write(port, routes.createDocument);
  assertError(unknown, 503, "service-unavailable");
  assert.doesNotMatch(unknown.body, /boom|secret/);
});

test("successful commands pass actor, IDs, body, If-Match and request ID", async (t) => {
  const state = newState();
  const { port, logs } = await running(t, { state });
  const body = { name: "Child" };
  const created = await write(port, routes.createFolder, {
    headers: { "X-Request-Id": "req-folder-1" },
    body: JSON.stringify(body),
  });
  assert.equal(created.status, 201, created.body);
  assert.deepEqual(created.json, { id, created: "folder" });
  assert.equal(created.headers.etag, undefined);
  assert.equal(created.headers["cache-control"], "no-store");
  // The audit request ID is server-generated, never the client's value.
  const { requestId: auditRequestId, ...rest } = state.calls.at(-1);
  assert.deepEqual(rest, { name: "createFolder", actor, input: body });
  assert.match(
    auditRequestId,
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  );
  assert.equal(created.headers["x-request-id"], "req-folder-1");
  assert.deepEqual(
    logs.find((entry) => entry.event === "command-audited"),
    { event: "command-audited", requestId: "req-folder-1", auditRequestId },
  );

  const grants = await write(port, routes.setFolderGrants, {
    body: '{"grants":[]}',
  });
  assert.equal(grants.status, 200, grants.body);
  assert.equal(grants.headers.etag, ETAG);
  const call = state.calls.at(-1);
  assert.equal(call.folderId, id);
  assert.equal(call.ifMatch, ETAG);
  assert.deepEqual(call.input, { grants: [] });
  assert.notEqual(call.requestId, auditRequestId);
  assert.notEqual(call.requestId, grants.headers["x-request-id"]);

  const document = await write(port, routes.createDocument);
  assert.equal(document.status, 201);
  assert.equal(document.headers.etag, undefined);

  const saved = await write(port, routes.saveRevision);
  assert.equal(saved.status, 201);
  assert.equal(saved.headers.etag, ETAG);
  assert.equal(state.calls.at(-1).documentId, id);
  assert.equal(state.authenticated, 4);

  assert.deepEqual(
    logs
      .filter((entry) => entry.event === "request-complete")
      .map((entry) => [entry.route, entry.status]),
    [
      ["folders-create", 201],
      ["folder-grants-set", 200],
      ["documents-create", 201],
      ["revisions-create", 201],
    ],
  );
  for (const entry of logs)
    assert.doesNotMatch(JSON.stringify(entry), /S{43}|C{43}/);
});

test("folder grants list carries the folder ETag only when it is stable", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  const get = (path = `/api/v1/folders/${id}/grants`) =>
    call(port, path, { headers: { Cookie: cookie() } });
  const listed = await get();
  assert.equal(listed.status, 200, listed.body);
  assert.deepEqual(listed.json, {
    items: [{ id, role: "reader" }],
    inherited: [
      { role: "folder-owner", through: { folderId: id, name: null } },
    ],
    generalAccess: "parent",
    nextCursor: null,
  });
  assert.equal(listed.headers.etag, ETAG);
  assert.deepEqual(
    state.calls.map((entry) => entry.name),
    ["getFolder", "listFolderGrants", "getFolder"],
  );
  // The folder changed between the grant read and its ETag: retryable 409.
  state.folderEtags = [ETAG, `"${"f".repeat(43)}"`];
  assertError(await get(), 409, "conflict");
  for (const query of ["?cursor=abc", "?limit=10", "?x=1"])
    assertError(
      await get(`/api/v1/folders/${id}/grants${query}`),
      400,
      "invalid-request",
    );
  assertError(await get("/api/v1/folders/nope/grants"), 400, "invalid-request");
  state.fail = new StoreError("not-found");
  assertError(await get(), 404, "not-found");
  // A policy change during the service's own read is a retryable 409.
  for (const code of ["stale-base", "conflict"]) {
    state.fail = new StoreError(code);
    assertError(await get(), 409, "conflict");
  }
  state.fail = new StoreError("unavailable");
  assertError(await get(), 503, "service-unavailable");
});

test("the write adapter exposes only the twenty-nine delegating operations", async () => {
  const seen = [];
  const service = (name) =>
    new Proxy(
      {},
      {
        get: (_, method) => async (input) => {
          seen.push([name, method, input]);
          return { value: method };
        },
      },
    );
  const adapter = domainWriteAdapter({
    folderServices: service("folders"),
    contentServices: service("content"),
  });
  assert.ok(Object.isFrozen(adapter));
  assert.deepEqual(Object.keys(adapter).sort(), [
    // DG-587: tables that belong together.
    "addTables",
    // DG-611: a folder's design system (unavailable without its services).
    "clearFolderDesignSystem",
    "copyWhiteboard",
    "createDocument",
    "createFolder",
    // DG-557: a document made from a template.
    "createFromTemplate",
    "createStory",
    "createWorkbook",
    "deleteFolder",
    "describeTables",
    "getAssetGrants",
    "getDocumentOwner",
    "getFolderDesignSystem",
    "listFolderGrants",
    "makeLocalCopy",
    "moveToLibrary",
    "ownTableTemplates",
    "previewFolderGrants",
    "renameDocument",
    "renameFolder",
    "saveRevision",
    "saveTableTemplate",
    "searchPrincipals",
    "sendAssetShareEmail",
    "sendShareEmail",
    "setAssetGrants",
    "setDocumentOwner",
    "setFolderDesignSystem",
    "setFolderGrants",
    "tableStandAlone",
    "unreadableParts",
    "workbookAroundTable",
  ]);
  await assert.rejects(
    adapter.getFolderDesignSystem({ actor: {}, folderId: "f" }),
    (error) => error?.code === "unavailable",
  );
  const input = { a: 1 };
  await adapter.createFolder({ actor, input, requestId: "r", extra: true });
  await adapter.setFolderGrants({
    actor,
    folderId: id,
    input,
    ifMatch: ETAG,
    requestId: "r",
  });
  await adapter.listFolderGrants({ actor, folderId: id });
  await adapter.previewFolderGrants({
    actor,
    folderId: id,
    input,
    ifMatch: ETAG,
    requestId: "r",
  });
  await adapter.createDocument({ actor, input, requestId: "r" });
  // DG-227: the story create passes the MCP dry run and revision kind, and only when given.
  await adapter.createStory({
    actor,
    input,
    requestId: "r",
    dryRun: true,
    revisionKind: "mcp",
    extra: true,
  });
  await adapter.createStory({ actor, input, requestId: "r" });
  await adapter.saveRevision({
    actor,
    documentId: id,
    input,
    ifMatch: ETAG,
    requestId: "r",
  });
  await adapter.searchPrincipals({
    actor,
    folderId: id,
    query: "Bea",
    position: null,
    limit: 10,
    extra: true,
  });
  await adapter.searchPrincipals({
    actor,
    folderId: id,
    query: "Bea",
    type: "user",
    position: { p: 1 },
    limit: 5,
  });
  await adapter.deleteFolder({
    actor,
    folderId: id,
    ifMatch: ETAG,
    requestId: "r",
    extra: true,
  });
  await adapter.renameFolder({
    actor,
    folderId: id,
    input,
    ifMatch: ETAG,
    requestId: "r",
    extra: true,
  });
  await adapter.renameDocument({
    actor,
    documentId: id,
    input,
    ifMatch: ETAG,
    requestId: "r",
    extra: true,
  });
  for (const name of ["copyWhiteboard", "makeLocalCopy", "moveToLibrary"])
    await adapter[name]({
      actor,
      documentId: id,
      input,
      ...(name === "moveToLibrary" ? { ifMatch: ETAG } : {}),
      requestId: "r",
      extra: true,
    });
  await adapter.createFromTemplate({
    actor,
    templateDocumentId: id,
    input,
    requestId: "r",
    extra: true,
  });
  await adapter.setDocumentOwner({
    actor,
    documentId: id,
    input,
    ifMatch: ETAG,
    requestId: "r",
    extra: true,
  });
  await adapter.sendShareEmail({
    actor,
    folderId: id,
    input,
    requestId: "r",
    extra: true,
  });
  await adapter.getDocumentOwner({ actor, documentId: id, extra: true });
  await adapter.searchPrincipals({
    actor,
    folderId: id,
    documentId: id,
    query: "Bea",
    position: null,
    limit: 10,
  });
  assert.deepEqual(seen, [
    ["folders", "create", { actor, input, requestId: "r" }],
    [
      "folders",
      "setGrants",
      { actor, folderId: id, input, ifMatch: ETAG, requestId: "r" },
    ],
    ["folders", "inspectGrants", { actor, folderId: id }],
    ["folders", "previewGrants", { actor, folderId: id, input }],
    ["content", "create", { actor, input, requestId: "r" }],
    [
      "content",
      "createStory",
      { actor, input, requestId: "r", dryRun: true, revisionKind: "mcp" },
    ],
    ["content", "createStory", { actor, input, requestId: "r" }],
    [
      "content",
      "save",
      { actor, documentId: id, input, ifMatch: ETAG, requestId: "r" },
    ],
    [
      "folders",
      "searchPrincipals",
      { actor, folderId: id, query: "Bea", position: null, limit: 10 },
    ],
    [
      "folders",
      "searchPrincipals",
      {
        actor,
        folderId: id,
        query: "Bea",
        type: "user",
        position: { p: 1 },
        limit: 5,
      },
    ],
    [
      "folders",
      "deleteFolder",
      { actor, folderId: id, ifMatch: ETAG, requestId: "r" },
    ],
    [
      "folders",
      "rename",
      { actor, folderId: id, input, ifMatch: ETAG, requestId: "r" },
    ],
    [
      "content",
      "rename",
      { actor, documentId: id, input, ifMatch: ETAG, requestId: "r" },
    ],
    [
      "content",
      "copyWhiteboard",
      { actor, documentId: id, input, requestId: "r" },
    ],
    ["content", "localCopy", { actor, documentId: id, input, requestId: "r" }],
    [
      "content",
      "moveToLibrary",
      { actor, documentId: id, input, ifMatch: ETAG, requestId: "r" },
    ],
    [
      "content",
      "createFromTemplate",
      { actor, templateDocumentId: id, input, requestId: "r" },
    ],
    [
      "folders",
      "setDocumentOwner",
      { actor, documentId: id, input, ifMatch: ETAG, requestId: "r" },
    ],
    [
      "folders",
      "sendShareEmail",
      { actor, folderId: id, input, requestId: "r" },
    ],
    ["folders", "getDocumentOwner", { actor, documentId: id }],
    [
      "folders",
      "searchPrincipals",
      {
        actor,
        folderId: id,
        documentId: id,
        query: "Bea",
        position: null,
        limit: 10,
      },
    ],
  ]);
});

test("a local copy answers 201 and Move to library 200 with the new ETag; a refusal says what to do", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  const copy = await write(port, routes.makeLocalCopy);
  assert.equal(copy.status, 201, copy.body);
  assert.equal(copy.json.parentDocumentId, id);
  assert.equal(copy.headers.etag, undefined);
  const moved = await write(port, routes.moveToLibrary);
  assert.equal(moved.status, 200, moved.body);
  assert.equal(moved.headers.etag, ETAG);
  for (const [refusal, sentence] of Object.entries(OWNED_CHART_REFUSALS)) {
    state.fail = Object.assign(new StoreError("owned-chart-refused"), {
      refusal,
    });
    const response = await write(port, routes.moveToLibrary);
    assertError(response, 409, "conflict");
    assert.equal(response.json.error, sentence);
  }
});

// DG-504 milestone 2: a keyed create's other request under the same key is
// 409 idempotency-conflict; a content create marks its conflict so (a plain
// conflict, an MCP key's among them, stays "conflict").
test("a request key used for another request maps to 409 idempotency-conflict", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  const keyed = () =>
    Object.defineProperty(new StoreError("conflict"), "idempotency", {
      value: true,
    });
  for (const route of [...KEYED, { method: "POST", path: "/api/v1/stories" }]) {
    state.fail = keyed();
    assertError(await write(port, route), 409, "idempotency-conflict");
    state.fail = new StoreError("idempotency-conflict");
    assertError(await write(port, route), 409, "idempotency-conflict");
    state.fail = new StoreError("conflict");
    assertError(await write(port, route), 409, "conflict");
  }
  // HTTP only: writeError, which the MCP tools reuse, answers neither.
  assert.equal(writeError(keyed()).code, "conflict");
  assert.notEqual(
    writeError(new StoreError("idempotency-conflict")).code,
    "idempotency-conflict",
  );
});

// DG-504 milestone 2: a keyed folder create passes its key on; a replay is
// the first folder read again as the caller, and a folder they can no longer
// read is that read's not-found.
test("the write adapter replays a keyed folder create as a read of the first folder", async () => {
  const seen = [];
  let answer;
  const adapter = domainWriteAdapter({
    folderServices: {
      create: async (input) => {
        seen.push(["create", input]);
        return answer;
      },
    },
    contentServices: {},
    readFolder: async (input) => {
      seen.push(["read", input]);
      if (input.folderId !== id) throw new StoreError("not-found");
      return { value: { id, read: true }, etag: ETAG };
    },
  });
  const input = { a: 1 },
    idempotencyKey = randomUUID();
  answer = { value: { id, created: true } };
  assert.deepEqual(
    await adapter.createFolder({ actor, input, requestId: "r" }),
    answer,
  );
  answer = { replayedFolderId: id };
  assert.deepEqual(
    await adapter.createFolder({
      actor,
      input,
      requestId: "r",
      idempotencyKey,
    }),
    { value: { id, read: true }, etag: ETAG },
  );
  answer = { replayedFolderId: randomUUID() };
  await assert.rejects(
    adapter.createFolder({ actor, input, requestId: "r", idempotencyKey }),
    (error) => error.code === "not-found",
  );
  assert.deepEqual(seen.slice(0, 3), [
    ["create", { actor, input, requestId: "r" }],
    ["create", { actor, input, requestId: "r", idempotencyKey }],
    ["read", { actor, folderId: id }],
  ]);
  // Without a reader a replay fails closed.
  const bare = domainWriteAdapter({
    folderServices: { create: async () => ({ replayedFolderId: id }) },
    contentServices: {},
  });
  await assert.rejects(
    bare.createFolder({ actor, input, requestId: "r", idempotencyKey }),
    (error) => error.code === "unavailable",
  );
});

test("DG-343: the write adapter passes a content create's or save's idempotency key, and only when given", async () => {
  const seen = [];
  const service = (name) =>
    new Proxy(
      {},
      {
        get: (_, method) => async (input) => {
          seen.push([name, method, input]);
          return { value: method };
        },
      },
    );
  const adapter = domainWriteAdapter({
    folderServices: service("folders"),
    contentServices: service("content"),
  });
  const input = { a: 1 },
    idempotencyKey = randomUUID();
  await adapter.createDocument({
    actor,
    input,
    requestId: "r",
    idempotencyKey,
  });
  await adapter.createStory({ actor, input, requestId: "r", idempotencyKey });
  await adapter.saveRevision({
    actor,
    documentId: id,
    input,
    ifMatch: ETAG,
    requestId: "r",
    idempotencyKey,
  });
  await adapter.createDocument({
    actor,
    input,
    requestId: "r",
    idempotencyKey: undefined,
  });
  assert.deepEqual(seen, [
    ["content", "create", { actor, input, requestId: "r", idempotencyKey }],
    [
      "content",
      "createStory",
      { actor, input, requestId: "r", idempotencyKey },
    ],
    [
      "content",
      "save",
      {
        actor,
        documentId: id,
        input,
        ifMatch: ETAG,
        requestId: "r",
        idempotencyKey,
      },
    ],
    ["content", "create", { actor, input, requestId: "r" }],
  ]);
});

test("DG-132 grants preview: one boolean for the body as sent; a lockout refusal says only the warning", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  const route = {
    method: "POST",
    path: `/api/v1/folders/${id}/grants/preview`,
  };
  assert.equal(managedRoute(route.path, "POST").name, "folder-grants-preview");
  assert.equal(managedRoute(route.path, "POST").maxBodyBytes, 262144);
  assert.equal(managedRoute(route.path, "GET"), undefined);
  const body = { accessMode: "restricted", grants: [], owners: [] };
  for (const lockout of [false, true]) {
    state.lockout = lockout;
    const response = await write(port, route, { body: JSON.stringify(body) });
    assert.equal(response.status, 200, response.body);
    assert.deepEqual(response.json, { locksOutDiagramUsers: lockout });
    assert.equal(response.headers.etag, undefined);
    assert.equal(response.headers["cache-control"], "no-store");
    // Nothing is written or audited, so no request ID is handed down.
    assert.deepEqual(state.calls.at(-1), {
      name: "previewFolderGrants",
      actor,
      folderId: id,
      input: body,
    });
  }
  // A preview is a protected write: no CSRF token, no answer.
  const forged = await write(port, route, {
    headers: { "X-CSRF-Token": undefined },
  });
  assertError(forged, 403, "csrf-invalid");
  // Someone who does not manage the folder gets the 404 of a missing one.
  state.fail = new StoreError("not-found");
  assertError(await write(port, route), 404, "not-found");
  // A save refused for want of the acknowledgement: 409 with the warning,
  // nothing about which diagrams or whose.
  state.fail = new StoreError("lockout-unacknowledged");
  const refused = await write(port, routes.setFolderGrants);
  assertError(refused, 409, "conflict");
  assert.equal(
    refused.json.error,
    "Some people who use this in their diagrams or documents will no longer be able to open them.",
  );
});

const principal = (displayName) => ({
  type: "user",
  tenantId: TENANT,
  objectId: randomUUID(),
  displayName,
  subjectId: null,
});

test("principal search: one sealed page per call through the write adapter, trimmed and bounded", async (t) => {
  assert.equal(
    managedRoute(`/api/v1/folders/${id}/principals`, "GET").name,
    "folder-principals-search",
  );
  assert.equal(
    managedRoute(`/api/v1/folders/${id}/principals`, "GET").maxBodyBytes,
    undefined,
  );
  for (const method of ["POST", "PUT", "DELETE", "HEAD"])
    assert.equal(
      managedRoute(`/api/v1/folders/${id}/principals`, method),
      undefined,
    );
  const state = newState();
  const { port } = await running(t, { state });
  const search = (query) =>
    call(port, `/api/v1/folders/${id}/principals${query}`, {
      headers: { Cookie: cookie() },
    });
  assertError(
    await call(port, `/api/v1/folders/${id}/principals?query=Bea`),
    401,
    "authentication-required",
  );
  const bea = principal("Bea Author"),
    chris = principal("Chris Colleague");
  state.searchPages = [
    {
      items: [bea],
      exhausted: false,
      nextPosition: { provider: 1 },
      policyVersion: "7",
    },
    { items: [chris], exhausted: true, nextPosition: null, policyVersion: "7" },
  ];
  // Surrounding whitespace is trimmed before the search and the binding.
  const first = await search("?query=%20%20Bea%20");
  assert.equal(first.status, 200, first.body);
  assert.equal(first.headers["cache-control"], "no-store");
  assert.deepEqual(Object.keys(first.json), ["items", "nextCursor"]);
  assert.deepEqual(first.json.items, [bea]);
  assert.equal(typeof first.json.nextCursor, "string");
  assert.ok(!first.json.nextCursor.includes("provider"));
  const continued = await search(
    `?query=Bea&cursor=${encodeURIComponent(first.json.nextCursor)}`,
  );
  assert.equal(continued.status, 200, continued.body);
  assert.deepEqual(continued.json, { items: [chris], nextCursor: null });
  assert.deepEqual(
    state.calls.map(({ name, folderId, query, type, position, limit }) => ({
      name,
      folderId,
      query,
      type,
      position,
      limit,
    })),
    [
      {
        name: "searchPrincipals",
        folderId: id,
        query: "Bea",
        type: undefined,
        position: null,
        limit: 10,
      },
      {
        name: "searchPrincipals",
        folderId: id,
        query: "Bea",
        type: undefined,
        position: { provider: 1 },
        limit: 10,
      },
    ],
  );
  assert.equal(state.calls[0].actor, actor);
  // The cursor is bound to the folder, trimmed query, type and limit.
  state.searchPages = [
    {
      items: [bea],
      exhausted: false,
      nextPosition: { provider: 2 },
      policyVersion: "7",
    },
  ];
  const typed = await search("?query=Bea&type=user&limit=25");
  assert.equal(typed.status, 200, typed.body);
  assert.equal(state.calls.at(-1).type, "user");
  assert.equal(state.calls.at(-1).limit, 25);
  const cursor = encodeURIComponent(typed.json.nextCursor);
  const before = state.calls.length;
  for (const changed of [
    `?query=Bee&type=user&cursor=${cursor}`,
    `?query=Bea&cursor=${cursor}`,
    `?query=Bea&type=group&cursor=${cursor}`,
    `?query=Bea&type=user&limit=24&cursor=${cursor}`,
  ])
    assertError(await search(changed), 400, "invalid-cursor");
  const otherFolder = await call(
    port,
    `/api/v1/folders/${randomUUID()}/principals?query=Bea&type=user&cursor=${cursor}`,
    { headers: { Cookie: cookie() } },
  );
  assertError(otherFolder, 400, "invalid-cursor");
  assert.equal(state.calls.length, before, "no mismatched cursor is used");
  // A page evaluated under another policy version discards the cursor.
  state.searchPages = [
    { items: [], exhausted: true, nextPosition: null, policyVersion: "8" },
  ];
  assertError(
    await search(`?query=Bea&type=user&cursor=${cursor}`),
    400,
    "invalid-cursor",
  );
  // Bounds: required trimmed query of 2..100 code points (raw at most 256),
  // known parameters once each, limit 1..25.
  const calls = state.calls.length;
  for (const query of [
    "",
    "?type=user",
    "?query=",
    "?query=a",
    "?query=%20a%20",
    `?query=${"a".repeat(101)}`,
    `?query=${"%20".repeat(200)}ab${"%20".repeat(55)}`,
    "?query=a%01b",
    "?query=a%7Fb",
    "?query=Bea&query=Bea",
    "?query=Bea&type=all",
    "?query=Bea&limit=0",
    "?query=Bea&limit=26",
    "?query=Bea&limit=01",
    "?query=Bea&limit=x",
    "?query=Bea&cursor=",
    "?query=Bea&folderId=x",
  ])
    assertError(await search(query), 400, "invalid-request");
  assert.equal(state.calls.length, calls, "nothing invalid reaches a service");
  const longest = await search(
    `?query=${"%20".repeat(78)}${"b".repeat(100)}${"%20".repeat(78)}`,
  );
  assert.equal(longest.status, 200, longest.body);
  assert.equal(state.calls.at(-1).query, "b".repeat(100));
  assertError(
    await call(port, "/api/v1/folders/nope/principals?query=Bea", {
      headers: { Cookie: cookie() },
    }),
    400,
    "invalid-request",
  );
  // Service failures: unknown or unmanaged folder 404, rate limit 429, a
  // policy change during a first page 409 (and 400 for a continuation),
  // directory search off or down 503.
  for (const [code, status, publicCode] of [
    ["not-found", 404, "not-found"],
    ["capacity-exceeded", 429, "capacity-exceeded"],
    ["stale-base", 409, "conflict"],
    ["unavailable", 503, "service-unavailable"],
    ["invalid-input", 400, "invalid-request"],
  ]) {
    state.fail = new StoreError(code);
    assertError(await search("?query=Bea"), status, publicCode);
  }
  state.fail = new IdentityError("identity-unavailable");
  assertError(await search("?query=Bea"), 503, "service-unavailable");
  // No Microsoft sign-in held or stored for the caller (delegated directory
  // access, owner decision 2026-10-21): signing in again restores it.
  state.fail = new IdentityError("directory-sign-in-required");
  assertError(await search("?query=Bea"), 403, "directory-sign-in-required");
  state.fail = null;
});

test("principal search continuation whose binding no longer holds is a cursor to restart", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  state.searchPages = [
    {
      items: [principal("Bea Author")],
      exhausted: false,
      nextPosition: { provider: 1 },
      policyVersion: "3",
    },
  ];
  const first = await call(port, `/api/v1/folders/${id}/principals?query=Bea`, {
    headers: { Cookie: cookie() },
  });
  assert.equal(first.status, 200, first.body);
  state.fail = new StoreError("stale-base");
  assertError(
    await call(
      port,
      `/api/v1/folders/${id}/principals?query=Bea&cursor=${encodeURIComponent(first.json.nextCursor)}`,
      { headers: { Cookie: cookie() } },
    ),
    400,
    "invalid-cursor",
  );
});

test("folder delete: 204 without body or ETag under If-Match; refusals map without leaking", async (t) => {
  assert.equal(
    managedRoute(`/api/v1/folders/${id}`, "DELETE").name,
    "folders-delete",
  );
  assert.equal(
    managedRoute(`/api/v1/folders/${id}`, "DELETE").maxBodyBytes,
    undefined,
  );
  const state = newState();
  const { port, logs } = await running(t, { state });
  const headers = (extra = {}) => {
    const base = {
      Cookie: cookie(),
      Origin: ORIGIN,
      "X-CSRF-Token": CSRF,
      "If-Match": ETAG,
    };
    for (const [key, value] of Object.entries(extra))
      if (value === undefined) delete base[key];
      else base[key] = value;
    return base;
  };
  const remove = (extra, path = `/api/v1/folders/${id}`, body) =>
    call(port, path, { method: "DELETE", headers: headers(extra), body });
  assertError(
    await remove({ Cookie: undefined }),
    401,
    "authentication-required",
  );
  assertError(
    await remove({ Origin: "https://evil.example" }),
    403,
    "csrf-invalid",
  );
  assertError(
    await remove({ "X-CSRF-Token": OTHER_CSRF }),
    403,
    "csrf-invalid",
  );
  assertError(
    await remove({ "If-Match": undefined }),
    428,
    "precondition-required",
  );
  assertError(
    await remove({ "Idempotency-Key": randomUUID() }),
    400,
    "invalid-request",
  );
  assertError(
    await remove({}, `/api/v1/folders/${id}?force=true`),
    400,
    "invalid-request",
  );
  assertError(await remove({}, "/api/v1/folders/nope"), 400, "invalid-request");
  assertError(
    await remove(
      { "Content-Type": "application/json", "Content-Length": 2 },
      undefined,
      "{}",
    ),
    400,
    "body-not-supported",
  );
  assert.equal(state.calls.length, 0, "no refusal reached the service");

  const deleted = await remove();
  assert.equal(deleted.status, 204, deleted.body);
  assert.equal(deleted.body, "");
  assert.equal(deleted.headers.etag, undefined);
  assert.equal(deleted.headers["cache-control"], "no-store");
  assert.ok(deleted.headers["x-request-id"]);
  const [sent] = state.calls;
  assert.equal(sent.name, "deleteFolder");
  assert.equal(sent.folderId, id);
  assert.equal(sent.ifMatch, ETAG);
  assert.equal(sent.actor, actor);
  // The audit request ID is server-generated, never the client's.
  assert.match(sent.requestId, /^[0-9a-f-]{36}$/);
  assert.notEqual(sent.requestId, deleted.headers["x-request-id"]);
  assert.ok(
    logs.some(
      (entry) =>
        entry.event === "command-audited" &&
        entry.auditRequestId === sent.requestId,
    ),
  );

  for (const [failure, status, code, message] of [
    // GitHub #16: an item inside that may not go to the Trash; the
    // message names what blocks it (only what the caller may know).
    [
      Object.assign(new StoreError("folder-blocked"), {
        blockers: {
          name: "Team",
          folders: ["Plans"],
          hiddenFolders: 1,
          documents: [{ title: "Overview", inUse: true }],
          privateDocuments: 2,
          tooLarge: false,
        },
      }),
      409,
      "conflict",
      "Atlas can't move “Team” to the Trash: you don't own the folder “Plans”; 1 folder inside it is not open to you; “Overview” is still used by a published document elsewhere; it holds 2 private documents of someone else.",
    ],
    // An open request to publish to Public reaching into the folder.
    [
      Object.assign(new StoreError("folder-blocked"), {
        blockers: { name: "Team", openPublications: 1 },
      }),
      409,
      "conflict",
      "Atlas can't move “Team” to the Trash: an open request to publish to Public is waiting on it; withdraw or decide it first.",
    ],
    [
      Object.assign(new StoreError("folder-blocked"), {
        blockers: { name: "Team", openPublications: 2, privateDocuments: 1 },
      }),
      409,
      "conflict",
      "Atlas can't move “Team” to the Trash: it holds 1 private document of someone else; 2 open requests to publish to Public are waiting on it; withdraw or decide them first.",
    ],
    [
      Object.assign(new StoreError("folder-blocked"), {
        blockers: { name: "Team", tooLarge: true },
      }),
      409,
      "conflict",
      "Atlas can't move “Team” to the Trash in one step: it holds more than 100 folders or 300 documents. Delete or move some of its contents first.",
    ],
    [
      new StoreError("personal-root"),
      409,
      "conflict",
      "A Personal folder cannot be deleted.",
    ],
    [new StoreError("not-found"), 404, "not-found"],
    [new StoreError("precondition-failed"), 412, "precondition-failed"],
    [new StoreError("conflict"), 409, "conflict"],
    // No resource-free refusal exists here: a stray forbidden fails closed.
    [new StoreError("forbidden"), 503, "service-unavailable"],
    [new StoreError("unavailable"), 503, "service-unavailable"],
    [new IdentityError("session-read-only"), 503, "session-read-only"],
    [
      new IdentityError("authentication-required"),
      401,
      "authentication-required",
    ],
  ]) {
    state.fail = failure;
    const refused = await remove();
    assertError(refused, status, code);
    if (message) assert.equal(refused.json.error, message);
  }
  state.fail = null;
});

test("folder rename: PATCH under If-Match returns the folder with its new ETag; refusals map without leaking", async (t) => {
  assert.equal(
    managedRoute(`/api/v1/folders/${id}`, "PATCH").name,
    "folders-rename",
  );
  // The shared path keeps its other methods.
  assert.equal(
    managedRoute(`/api/v1/folders/${id}`, "GET").name,
    "folders-get",
  );
  assert.equal(
    managedRoute(`/api/v1/folders/${id}`, "DELETE").name,
    "folders-delete",
  );
  const state = newState();
  const { port } = await running(t, { state });
  const patch = (extra = {}, body = '{"name":"Renamed"}') => {
    const headers = {
      Cookie: cookie(),
      Origin: ORIGIN,
      "X-CSRF-Token": CSRF,
      "If-Match": ETAG,
      "Content-Type": "application/json",
    };
    for (const [key, value] of Object.entries(extra))
      if (value === undefined) delete headers[key];
      else headers[key] = value;
    return call(port, `/api/v1/folders/${id}`, {
      method: "PATCH",
      headers,
      body,
    });
  };
  assertError(
    await patch({ Cookie: undefined }),
    401,
    "authentication-required",
  );
  assertError(
    await patch({ Origin: "https://evil.example" }),
    403,
    "csrf-invalid",
  );
  assertError(
    await patch({ "If-Match": undefined }),
    428,
    "precondition-required",
  );
  assert.equal(state.calls.length, 0, "no refusal reached the service");
  const renamed = await patch();
  assert.equal(renamed.status, 200, renamed.body);
  assert.equal(renamed.headers.etag, ETAG);
  assert.equal(renamed.json.name, "Renamed");
  const [sent] = state.calls;
  assert.equal(sent.name, "renameFolder");
  assert.equal(sent.folderId, id);
  assert.equal(sent.ifMatch, ETAG);
  assert.deepEqual(sent.input, { name: "Renamed" });
  assert.match(sent.requestId, /^[0-9a-f-]{36}$/);
  for (const [failure, status, code, message] of [
    [
      new StoreError("personal-root"),
      409,
      "conflict",
      "A Personal folder cannot be renamed.",
    ],
    [new StoreError("not-found"), 404, "not-found"],
    [new StoreError("precondition-failed"), 412, "precondition-failed"],
    [new StoreError("invalid-input"), 400, "invalid-request"],
    [new IdentityError("session-read-only"), 503, "session-read-only"],
  ]) {
    state.fail = failure;
    const refused = await patch();
    assertError(refused, status, code);
    if (message) assert.equal(refused.json.error, message);
  }
  state.fail = null;
});

test("DG-611 folder design system: GET reads, PUT and DELETE need CSRF and refuse If-Match; refusals map without leaking", async (t) => {
  const path = `/api/v1/folders/${id}/design-system`;
  assert.equal(managedRoute(path, "GET").name, "folder-design-system-get");
  assert.equal(managedRoute(path, "PUT").name, "folder-design-system-set");
  assert.equal(managedRoute(path, "DELETE").name, "folder-design-system-clear");
  assert.equal(managedRoute(path, "POST"), undefined);
  assert.equal(managedRoute(path, "PATCH"), undefined);
  const state = newState();
  const { port } = await running(t, { state });
  const packageId = randomUUID();
  const send = (method, extra = {}, body) => {
    const headers = {
      Cookie: cookie(),
      Origin: ORIGIN,
      "X-CSRF-Token": CSRF,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    };
    for (const [key, value] of Object.entries(extra))
      if (value === undefined) delete headers[key];
      else headers[key] = value;
    return call(port, path, {
      method,
      headers:
        body === undefined
          ? headers
          : { ...headers, "Content-Length": Buffer.byteLength(body) },
      body,
    });
  };
  const put = (extra = {}, body = JSON.stringify({ packageId })) =>
    send("PUT", extra, body);
  const del = (extra = {}) => send("DELETE", extra);
  const get = (extra = {}) =>
    call(port, path, { headers: { Cookie: cookie(), ...extra } });

  // Anonymous, a foreign Origin, a wrong CSRF token, an If-Match, a retry key and a
  // malformed folder ID are refused before any service.
  for (const refuse of [put, del]) {
    assertError(
      await refuse({ Cookie: undefined }),
      401,
      "authentication-required",
    );
    assertError(
      await refuse({ Origin: "https://evil.example" }),
      403,
      "csrf-invalid",
    );
    assertError(
      await refuse({ "X-CSRF-Token": "x".repeat(43) }),
      403,
      "csrf-invalid",
    );
    assertError(await refuse({ "If-Match": ETAG }), 400, "invalid-request");
    assertError(
      await refuse({ "Idempotency-Key": randomUUID() }),
      400,
      "invalid-request",
    );
  }
  assertError(
    await call(port, "/api/v1/folders/not-a-uuid/design-system", {
      headers: { Cookie: cookie() },
    }),
    400,
    "invalid-request",
  );
  assertError(
    await call(port, path, { headers: {} }),
    401,
    "authentication-required",
  );
  assert.equal(state.calls.length, 0, "no refusal reached the service");

  // GET: a read, no CSRF check; the service's answer as the body.
  const csrfChecks = state.csrfChecks;
  const read = await get();
  assert.equal(read.status, 200, read.body);
  assert.deepEqual(read.json, { folderId: id, own: null, nearest: null });
  assert.deepEqual(state.calls.at(-1), {
    name: "getFolderDesignSystem",
    actor,
    folderId: id,
  });
  assert.equal(state.csrfChecks, csrfChecks);

  // DG-611-c (F-a2): ?include=counts reaches the service as include; any other value is 400
  // before it.
  const withCounts = await call(port, `${path}?include=counts`, {
    headers: { Cookie: cookie() },
  });
  assert.equal(withCounts.status, 200, withCounts.body);
  assert.deepEqual(state.calls.at(-1), {
    name: "getFolderDesignSystem",
    actor,
    folderId: id,
    include: ["counts"],
  });
  const reached = state.calls.length;
  for (const bad of ["usage", "counts,counts", "counts,usage"])
    assertError(
      await call(port, `${path}?include=${bad}`, {
        headers: { Cookie: cookie() },
      }),
      400,
      "invalid-request",
    );
  assert.equal(
    state.calls.length,
    reached,
    "no bad include reached the service",
  );

  // PUT: the body as sent, an audit request ID, 200 with the state.
  const set = await put();
  assert.equal(set.status, 200, set.body);
  assert.equal(set.json.own.packageId, packageId);
  assert.equal(set.headers.etag, undefined);
  const sent = state.calls.at(-1);
  assert.equal(sent.name, "setFolderDesignSystem");
  assert.equal(sent.folderId, id);
  assert.deepEqual(sent.input, { packageId });
  assert.match(sent.requestId, /^[0-9a-f-]{36}$/);
  assert.equal(sent.ifMatch, undefined);

  // DELETE: no body, 200 with the state.
  const cleared = await del();
  assert.equal(cleared.status, 200, cleared.body);
  assert.deepEqual(cleared.json, { folderId: id, own: null, nearest: null });
  const gone = state.calls.at(-1);
  assert.equal(gone.name, "clearFolderDesignSystem");
  assert.equal(gone.folderId, id);
  assert.match(gone.requestId, /^[0-9a-f-]{36}$/);

  // A body that is not JSON is refused before the service.
  const calls = state.calls.length;
  assertError(await put({}, "{"), 400, "invalid-request");
  assertError(
    await put({ "Content-Type": "text/plain" }),
    400,
    "invalid-request",
  );
  assert.equal(state.calls.length, calls);

  // Service refusals: an unknown folder or a non-owner is one 404; an unreadable or
  // unknown design system 400; a concurrent change 409; an outage 503.
  for (const [failure, status, code] of [
    [new StoreError("not-found"), 404, "not-found"],
    [new StoreError("invalid-input"), 400, "invalid-request"],
    [new StoreError("conflict"), 409, "conflict"],
    [new StoreError("unavailable"), 503, "service-unavailable"],
    [new IdentityError("session-read-only"), 503, "session-read-only"],
  ]) {
    state.fail = failure;
    assertError(await put(), status, code);
    assertError(await del(), status, code);
  }
  for (const [failure, status, code] of [
    [new StoreError("not-found"), 404, "not-found"],
    [new StoreError("unavailable"), 503, "service-unavailable"],
  ]) {
    state.fail = failure;
    assertError(await get(), status, code);
  }
  state.fail = null;
});

test("document rename: PATCH under If-Match returns the document with its new ETag; every refusal is the non-leaking 404", async (t) => {
  assert.equal(
    managedRoute(`/api/v1/documents/${id}`, "PATCH").name,
    "documents-rename",
  );
  assert.equal(
    managedRoute(`/api/v1/documents/${id}`, "GET").name,
    "documents-get",
  );
  const state = newState();
  const { port } = await running(t, { state });
  const patch = (extra = {}, body = '{"title":"Renamed"}') => {
    const headers = {
      Cookie: cookie(),
      Origin: ORIGIN,
      "X-CSRF-Token": CSRF,
      "If-Match": ETAG,
      "Content-Type": "application/json",
    };
    for (const [key, value] of Object.entries(extra))
      if (value === undefined) delete headers[key];
      else headers[key] = value;
    return call(port, `/api/v1/documents/${id}`, {
      method: "PATCH",
      headers,
      body,
    });
  };
  assertError(
    await patch({ Cookie: undefined }),
    401,
    "authentication-required",
  );
  assertError(
    await patch({ Origin: "https://evil.example" }),
    403,
    "csrf-invalid",
  );
  assertError(
    await patch({ "If-Match": undefined }),
    428,
    "precondition-required",
  );
  assert.equal(state.calls.length, 0, "no refusal reached the service");
  const renamed = await patch();
  assert.equal(renamed.status, 200, renamed.body);
  assert.equal(renamed.headers.etag, ETAG);
  assert.equal(renamed.json.title, "Renamed");
  const [sent] = state.calls;
  assert.equal(sent.name, "renameDocument");
  assert.equal(sent.documentId, id);
  assert.equal(sent.ifMatch, ETAG);
  assert.deepEqual(sent.input, { title: "Renamed" });
  assert.match(sent.requestId, /^[0-9a-f-]{36}$/);
  for (const [failure, status, code] of [
    [new StoreError("not-found"), 404, "not-found"],
    [new StoreError("precondition-failed"), 412, "precondition-failed"],
    [new IdentityError("session-read-only"), 503, "session-read-only"],
  ]) {
    state.fail = failure;
    assertError(await patch(), status, code);
  }
  state.fail = new StoreError("invalid-input");
  assertError(await patch(), 400, "invalid-request");
  state.fail = null;
});

test("only folder create maps a forbidden root bootstrap to 403", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  state.fail = new StoreError("forbidden");
  const refused = await write(port, routes.createFolder, {
    body: '{"parentId":null}',
  });
  assertError(refused, 403, "forbidden");
  assert.equal(refused.json.error, "This action is not permitted.");
  // No other mounted command involves a resource-free refusal, so a stray
  // `forbidden` there fails closed instead of becoming a 403.
  for (const route of [
    routes.setFolderGrants,
    routes.createDocument,
    routes.saveRevision,
  ])
    assertError(await write(port, route), 503, "service-unavailable");
  // A child create without authority stays 404, as before.
  state.fail = new StoreError("not-found");
  assertError(await write(port, routes.createFolder), 404, "not-found");
});

test("DG-585: a save answers 403 only for the forbidden its choice rename marked", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  state.fail = asChoiceRenameRefusal(new StoreError("forbidden"));
  const refused = await write(port, routes.saveRevision);
  assertError(refused, 403, "forbidden");
  assert.equal(
    refused.json.error,
    "You may not change every row this rename moves, so the table was not saved.",
  );
  // Unmarked, it fails closed as every other stray forbidden does.
  state.fail = new StoreError("forbidden");
  assertError(
    await write(port, routes.saveRevision),
    503,
    "service-unavailable",
  );
});

test("DG-276 document owner read: GET returns who owns it with the ETag; refusals are one 404", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  const path = `/api/v1/documents/${id}/owner`;
  assertError(await call(port, path), 401, "authentication-required");
  assertError(
    await call(port, "/api/v1/documents/not-a-uuid/owner", {
      headers: { Cookie: cookie() },
    }),
    400,
    "invalid-request",
  );
  assert.equal(state.calls.length, 0, "no refusal reached the service");
  const read = await call(port, path, { headers: { Cookie: cookie() } });
  assert.equal(read.status, 200, read.body);
  assert.deepEqual(read.json, { documentId: id, ownerId: id });
  assert.equal(read.headers.etag, ETAG);
  assert.equal(read.headers["cache-control"], "no-store");
  const [sent] = state.calls;
  assert.equal(sent.name, "getDocumentOwner");
  assert.equal(sent.documentId, id);
  assert.deepEqual(sent.actor, actor);
  // Unknown, private and unauthorized documents read the same.
  state.fail = new StoreError("not-found");
  const a = await call(port, path, { headers: { Cookie: cookie() } });
  const b = await call(port, `/api/v1/documents/${randomUUID()}/owner`, {
    headers: { Cookie: cookie() },
  });
  assertError(a, 404, "not-found");
  assert.equal(a.headers.etag, undefined);
  assert.deepEqual({ ...a.json, requestId: 0 }, { ...b.json, requestId: 0 });
  state.fail = null;
});

test("document owner: PUT under If-Match returns the document with its new ETag; refusals are non-leaking", async (t) => {
  assert.equal(
    managedRoute(`/api/v1/documents/${id}/owner`, "PUT").name,
    "documents-owner-set",
  );
  assert.equal(
    managedRoute(`/api/v1/documents/${id}/owner`, "PUT").maxBodyBytes,
    16 * 1024,
  );
  const state = newState();
  const { port } = await running(t, { state });
  const owner = { type: "user", tenantId: TENANT, objectId: randomUUID() };
  const body = JSON.stringify({ owner });
  const route = routes.setDocumentOwner;
  assertError(
    await write(port, route, { body, headers: { Cookie: undefined } }),
    401,
    "authentication-required",
  );
  assertError(
    await write(port, route, {
      body,
      headers: { Origin: "https://evil.example" },
    }),
    403,
    "csrf-invalid",
  );
  assertError(
    await write(port, route, { body, headers: { "X-CSRF-Token": OTHER_CSRF } }),
    403,
    "csrf-invalid",
  );
  assertError(
    await write(port, route, { body, headers: { "If-Match": undefined } }),
    428,
    "precondition-required",
  );
  assertError(
    await write(port, route, {
      body,
      path: `/api/v1/documents/not-a-uuid/owner`,
    }),
    400,
    "invalid-request",
  );
  assertError(
    await write(port, route, { body, path: `${route.path}?x=1` }),
    400,
    "invalid-request",
  );
  assert.equal(state.calls.length, 0, "no refusal reached the service");
  const changed = await write(port, route, { body });
  assert.equal(changed.status, 200, changed.body);
  assert.equal(changed.headers.etag, ETAG);
  assert.equal(changed.headers["cache-control"], "no-store");
  const [sent] = state.calls;
  assert.equal(sent.name, "setDocumentOwner");
  assert.equal(sent.documentId, id);
  assert.equal(sent.ifMatch, ETAG);
  assert.deepEqual(sent.input, { owner });
  assert.deepEqual(sent.actor, actor);
  assert.match(sent.requestId, /^[0-9a-f-]{36}$/);
  // Unknown, unreadable, private and unauthorized documents are one 404;
  // its body is identical for a different (missing) document ID.
  state.fail = new StoreError("not-found");
  const a = await write(port, route, { body });
  const b = await write(port, route, {
    body,
    path: `/api/v1/documents/${randomUUID()}/owner`,
  });
  assertError(a, 404, "not-found");
  assert.deepEqual({ ...a.json, requestId: 0 }, { ...b.json, requestId: 0 });
  for (const [failure, status, code] of [
    [new StoreError("precondition-failed"), 412, "precondition-failed"],
    [new StoreError("invalid-input"), 400, "invalid-request"],
    [new StoreError("unavailable"), 503, "service-unavailable"],
    [new IdentityError("session-read-only"), 503, "session-read-only"],
    [new StoreError("forbidden"), 503, "service-unavailable"],
  ]) {
    state.fail = failure;
    const response = await write(port, route, { body });
    assertError(response, status, code);
    assert.equal(response.headers.etag, undefined);
  }
  state.fail = null;
  // The body bound is enforced before parsing.
  assertError(
    await write(port, route, {
      body: JSON.stringify({ owner, pad: "x".repeat(16 * 1024) }),
    }),
    413,
    "request-too-large",
  );
});
