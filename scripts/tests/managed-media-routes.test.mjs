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
import { managedRoute } from "../../server/managed/routes/index.mjs";
import { MAX_UPLOAD_BODY_BYTES } from "../../server/managed/routes/table.mjs";
import {
  MEDIA_BODY_BYTES,
  MEDIA_SERVICE_METHODS,
  mediaAdapter,
  mediaError,
  mediaRoutes,
} from "../../server/managed/routes/media.mjs";
import { parseMultipartForm } from "../../server/managed/routes/multipart.mjs";
import { mediaNameFromFile } from "../../server/managed/asset-services.mjs";
import {
  ETAG_KINDS,
  aggregateEtag,
} from "../../server/managed/preconditions.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { createImageFetch } from "../../server/managed/image-fetch.mjs";
import { isBlockedAddress } from "../../server/managed/link-info.mjs";
import { unsafeThenAuthenticate } from "./helpers/unsafe-identity.mjs";

const ORIGIN = "https://atlas.example.test";
const SESSION = "S".repeat(43);
const CSRF = "C".repeat(43);
const ETAG = `"${"e".repeat(43)}"`;
const STALE = `"${"s".repeat(43)}"`;
const documentId = randomUUID();
const folderId = randomUUID();
const itemId = randomUUID();
const actor = Object.freeze({ id: randomUUID(), sessionId: randomUUID() });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const BASE = `/api/v1/documents/${documentId}/media`;
const CREATED = "2026-10-17T10:00:00.000Z";
const LINK = "https://pics.example/overview.webp";

const FOLDER = Object.freeze({
  id: folderId,
  parentId: null,
  name: "Diagrams",
  createdAt: CREATED,
  etag: ETAG,
});
const ITEM = Object.freeze({
  id: itemId,
  folderId,
  name: "Überblick 1.png",
  kind: "picture",
  assetId: randomUUID(),
  contentType: "image/png",
  byteLength: 7,
  contentHash: `sha256:${"a".repeat(64)}`,
  createdAt: CREATED,
  createdBy: { id: actor.id, displayName: "Ana Example" },
  linkedInHead: false,
  etag: ETAG,
});
const LISTING = Object.freeze({
  documentId,
  revisionId: randomUUID(),
  canWrite: true,
  limits: {
    maxPictureBytes: 16777216,
    maxItems: 1000,
    maxFolders: 100,
    maxDepth: 4,
  },
  folders: [FOLDER],
  items: [ITEM],
});

const newState = () => ({ calls: [], events: [], fail: {} });

function fakeIdentity(state) {
  return {
    authenticateUnsafe(input) {
      return unsafeThenAuthenticate(this, input);
    },
    assertUnsafe: async ({ origin, sessionToken, csrfToken }) => {
      state.events.push("csrf");
      if (origin !== ORIGIN) throw new IdentityError("csrf-invalid");
      if (sessionToken !== SESSION)
        throw new IdentityError("authentication-required");
      if (csrfToken !== CSRF) throw new IdentityError("csrf-invalid");
      return true;
    },
    authenticate: async ({ sessionToken }) => {
      state.events.push("authenticate");
      if (sessionToken !== SESSION)
        throw new IdentityError("authentication-required");
      return actor;
    },
  };
}

const ANSWERS = {
  list: () => ({ value: LISTING }),
  authorizeUpload: () => undefined,
  upload: () => ({ value: ITEM, etag: ETAG }),
  createFolder: () => ({ value: FOLDER, etag: ETAG }),
  updateFolder: () => ({ value: FOLDER, etag: ETAG }),
  deleteFolder: () => undefined,
  updateItem: () => ({ value: ITEM, etag: ETAG }),
  deleteItem: () => undefined,
};

// The real adapter over a fake service; `state.fail[method]` makes it throw.
function fakeMedia(state) {
  return mediaAdapter(
    Object.fromEntries(
      MEDIA_SERVICE_METHODS.map((method) => [
        method,
        async (args) => {
          state.events.push(method);
          state.calls.push({ method, args });
          if (state.fail[method]) throw state.fail[method];
          return ANSWERS[method]();
        },
      ]),
    ),
  );
}

/** The Media fragment with app.mjs's dispatch rules. */
async function running(t, dependencies) {
  const match = compileRoutes([mediaRoutes]);
  const logs = [];
  const server = createServer(async (req, res) => {
    const requestId = initializeResponse(req, res);
    const fail = (status, code, message) =>
      failure(req, res, status, code, message, requestId);
    const path = requestPath(req.url);
    if (path === null) return fail(400, "invalid-request", "Invalid target.");
    const route = match(path, req.method);
    if (!route) return fail(418, "unmatched", "No route.");
    const length = req.headers["content-length"];
    if (length !== undefined && Number(length) > route.maxBodyBytes)
      return fail(413, "request-too-large", "Request body is too large.");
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

/** The downloader's answer: the bytes and type of one picture. */
const fakeFetch = (state) => async (args) => {
  state.events.push("fetch");
  state.calls.push({ method: "fetch", args });
  return { bytes: PICTURE, contentType: "image/webp", url: args.url };
};

async function app(t, state = newState(), dependencies) {
  const server = await running(
    t,
    dependencies ?? {
      identity: fakeIdentity(state),
      media: fakeMedia(state),
      imageFetch: fakeFetch(state),
    },
  );
  return { ...server, state };
}

function call(port, path, { method, headers = {}, body } = {}) {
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

const CRLF = "\r\n";
const BOUNDARY = "m3dia";
const form = (parts, boundary = BOUNDARY) =>
  Buffer.concat([
    ...parts.flatMap(([headers, body]) => [
      Buffer.from(`--${boundary}${CRLF}${headers.join(CRLF)}${CRLF}${CRLF}`),
      Buffer.isBuffer(body) ? body : Buffer.from(body),
      Buffer.from(CRLF),
    ]),
    Buffer.from(`--${boundary}--${CRLF}`),
  ]);
const field = (name, value) => [
  [`Content-Disposition: form-data; name="${name}"`],
  value,
];
const PICTURE = Buffer.from([137, 80, 78, 71, 13, 10, 26]);
const filePart = [
  [
    'Content-Disposition: form-data; name="file"; filename="a.png"',
    "Content-Type: application/octet-stream",
  ],
  PICTURE,
];
const uploadForm = (extra = []) =>
  form([
    field("contentType", "image/png"),
    field("name", "Überblick.png"),
    ...extra,
    filePart,
  ]);

/** Each route as the browser calls it; `headers` replaces or (undefined) drops. */
const ROUTES = {
  list: { method: "GET", path: BASE },
  upload: {
    method: "POST",
    path: `${BASE}/items`,
    type: `multipart/form-data; boundary=${BOUNDARY}`,
    body: () => uploadForm(),
  },
  fromLink: {
    method: "POST",
    path: `${BASE}/items/from-link`,
    body: () => JSON.stringify({ url: LINK, name: "Overview" }),
  },
  updateItem: {
    method: "PATCH",
    path: `${BASE}/items/${itemId}`,
    ifMatch: true,
    body: () => JSON.stringify({ name: "Renamed.png" }),
  },
  deleteItem: {
    method: "DELETE",
    path: `${BASE}/items/${itemId}`,
    ifMatch: true,
  },
  createFolder: {
    method: "POST",
    path: `${BASE}/folders`,
    body: () => JSON.stringify({ name: "Screens", parentId: null }),
  },
  updateFolder: {
    method: "PATCH",
    path: `${BASE}/folders/${folderId}`,
    ifMatch: true,
    body: () => JSON.stringify({ parentId: null }),
  },
  deleteFolder: {
    method: "DELETE",
    path: `${BASE}/folders/${folderId}`,
    ifMatch: true,
  },
};
const UNSAFE = Object.keys(ROUTES).filter((name) => name !== "list");

function send(port, name, { headers = {}, body, path } = {}) {
  const route = ROUTES[name];
  const payload = body ?? route.body?.();
  const base = { Cookie: `__Host-atlas_session=${SESSION}` };
  if (route.method !== "GET") {
    base.Origin = ORIGIN;
    base["X-CSRF-Token"] = CSRF;
  }
  if (payload !== undefined)
    base["Content-Type"] = route.type ?? "application/json";
  if (route.ifMatch) base["If-Match"] = ETAG;
  for (const [key, value] of Object.entries(headers))
    if (value === undefined) delete base[key];
    else base[key] = value;
  return call(port, path ?? route.path, {
    method: route.method,
    headers: {
      ...base,
      ...(payload === undefined
        ? {}
        : { "Content-Length": Buffer.byteLength(payload) }),
    },
    body: payload,
  });
}

function assertError(response, status, code, message) {
  assert.equal(response.status, status, response.body);
  assert.deepEqual(Object.keys(response.json), ["error", "code", "requestId"]);
  assert.equal(response.json.code, code);
  if (message !== undefined) assert.equal(response.json.error, message);
  assert.equal(response.headers.etag, undefined);
}

const serviceCalls = (state) =>
  state.events.filter((event) => MEDIA_SERVICE_METHODS.includes(event));

test("the Media fragment is eight frozen routes, mounted by the managed route table", () => {
  assert.ok(Object.isFrozen(mediaRoutes));
  const id = randomUUID();
  const doc = `/api/v1/documents/${id}/media`;
  const mounted = [
    ["GET", doc, "media-list", undefined],
    ["POST", `${doc}/items`, "media-items-upload", MAX_UPLOAD_BODY_BYTES],
    [
      "POST",
      `${doc}/items/from-link`,
      "media-items-from-link",
      MEDIA_BODY_BYTES,
    ],
    ["PATCH", `${doc}/items/${id}`, "media-items-update", MEDIA_BODY_BYTES],
    ["DELETE", `${doc}/items/${id}`, "media-items-delete", undefined],
    ["POST", `${doc}/folders`, "media-folders-create", MEDIA_BODY_BYTES],
    ["PATCH", `${doc}/folders/${id}`, "media-folders-update", MEDIA_BODY_BYTES],
    ["DELETE", `${doc}/folders/${id}`, "media-folders-delete", undefined],
  ];
  assert.equal(mediaRoutes.length, mounted.length);
  for (const [method, path, name, limit] of mounted) {
    const route = managedRoute(path, method);
    assert.equal(route?.name, name, `${method} ${path}`);
    assert.equal(route.maxBodyBytes, limit, name);
  }
  assert.equal(managedRoute(doc, "POST"), undefined);
  assert.equal(managedRoute(`${doc}/items`, "GET"), undefined);
});

test("mediaAdapter refuses an incomplete service and freezes a complete one", () => {
  const state = newState();
  assert.ok(Object.isFrozen(fakeMedia(state)));
  for (const missing of MEDIA_SERVICE_METHODS) {
    const partial = Object.fromEntries(
      MEDIA_SERVICE_METHODS.filter((name) => name !== missing).map((name) => [
        name,
        async () => {},
      ]),
    );
    assert.throws(() => mediaAdapter(partial), /complete Media services/);
  }
  assert.throws(() => mediaAdapter(null), /complete Media services/);
});

test("aggregateEtag knows the Media kinds, and each kind gives its own tag", () => {
  assert.ok(ETAG_KINDS.includes("media-folder"));
  assert.ok(ETAG_KINDS.includes("media-item"));
  const tenantId = randomUUID();
  const id = randomUUID();
  const tags = ["folder", "media-folder", "media-item"].map((kind) =>
    aggregateEtag({ tenantId, kind, id, version: "1" }),
  );
  assert.equal(new Set(tags).size, 3);
  for (const tag of tags) assert.match(tag, /^"[A-Za-z0-9_-]+"$/);
  assert.throws(
    () => aggregateEtag({ tenantId, kind: "media", id, version: "1" }),
    (error) => error.code === "invalid-input",
  );
});

test("multipart: an optional part may be absent or present once, never repeated or unknown", () => {
  const spec = {
    fields: ["contentType", "name"],
    file: "file",
    optional: ["folderId"],
  };
  const parse = (body) => parseMultipartForm(body, BOUNDARY, spec);
  assert.deepEqual(parse(uploadForm()).fields, {
    contentType: "image/png",
    name: "Überblick.png",
  });
  const withFolder = parse(uploadForm([field("folderId", folderId)]));
  assert.equal(withFolder.fields.folderId, folderId);
  assert.deepEqual([...withFolder.file], [...PICTURE]);
  const refused = (body) =>
    assert.throws(
      () => parse(body),
      (error) => error.status === 400,
    );
  refused(
    uploadForm([field("folderId", folderId), field("folderId", folderId)]),
  );
  refused(uploadForm([field("other", "x")]));
  refused(uploadForm([field("folderId", "x".repeat(257))]));
  refused(
    uploadForm([
      [
        ['Content-Disposition: form-data; name="folderId"; filename="f"'],
        folderId,
      ],
    ]),
  );
  // Without `optional`, the same part is still unknown (existing callers).
  assert.throws(
    () =>
      parseMultipartForm(uploadForm([field("folderId", folderId)]), BOUNDARY, {
        fields: ["contentType", "name"],
        file: "file",
      }),
    (error) => error.status === 400,
  );
  for (const optional of [["name"], ["file"], ["a", "a"], [""], "folderId"])
    assert.throws(
      () => parseMultipartForm(uploadForm(), BOUNDARY, { ...spec, optional }),
      /Invalid multipart form specification/,
    );
  for (const fieldBytes of [0, 1.5, "400", null])
    assert.throws(
      () => parseMultipartForm(uploadForm(), BOUNDARY, { ...spec, fieldBytes }),
      /Invalid multipart form specification/,
    );
});

test("the Media schemas accept the fake service's answers and refuse loose ones", () => {
  validateManagedModel("MediaListing", LISTING);
  validateManagedModel("MediaFolder", FOLDER);
  validateManagedModel("MediaItem", ITEM);
  validateManagedModel("CreateMediaFolder", { name: "a", parentId: folderId });
  validateManagedModel("UpdateMediaFolder", { parentId: null });
  validateManagedModel("UpdateMediaItem", { name: "b", folderId: null });
  const refused = (name, value) =>
    assert.throws(() => validateManagedModel(name, value));
  refused("MediaItem", { ...ITEM, extra: true });
  refused("MediaItem", { ...ITEM, kind: "video" });
  refused("MediaItem", { ...ITEM, linkedInHead: undefined });
  refused("MediaFolder", { ...FOLDER, etag: "plain" });
  refused("CreateMediaFolder", { name: "a" });
  refused("UpdateMediaFolder", {});
  refused("UpdateMediaItem", { parentId: null });
  for (const name of ["", " a", "a ", "a\u0007b", "x".repeat(101), "\ud800"])
    refused("MediaName", name);
  for (const name of ["a", "a b", "x".repeat(100), "日本 語.png"])
    validateManagedModel("MediaName", name);
});

test("successes: the listing, the upload and the commands answer their shapes with ETags", async (t) => {
  const { port, state, logs } = await app(t);
  const list = await send(port, "list");
  assert.equal(list.status, 200, list.body);
  assert.deepEqual(list.json, LISTING);
  assert.equal(list.headers.etag, undefined);
  assert.equal(list.headers["cache-control"], "no-store");

  const upload = await send(port, "upload");
  assert.equal(upload.status, 201, upload.body);
  assert.deepEqual(upload.json, ITEM);
  assert.equal(upload.headers.etag, ETAG);
  const moved = await send(port, "upload", {
    body: uploadForm([field("folderId", folderId)]),
  });
  assert.equal(moved.status, 201, moved.body);

  for (const [name, status, body] of [
    ["createFolder", 201, FOLDER],
    ["updateFolder", 200, FOLDER],
    ["updateItem", 200, ITEM],
  ]) {
    const response = await send(port, name);
    assert.equal(response.status, status, `${name} ${response.body}`);
    assert.deepEqual(response.json, body);
    assert.equal(response.headers.etag, ETAG);
  }
  for (const name of ["deleteFolder", "deleteItem"]) {
    const response = await send(port, name);
    assert.equal(response.status, 204, `${name} ${response.body}`);
    assert.equal(response.body, "");
    assert.equal(response.headers.etag, undefined);
  }

  const args = Object.fromEntries(
    state.calls.map(({ method, args }) => [method, args]),
  );
  assert.deepEqual(state.calls[0].args, { actor, documentId });
  assert.deepEqual(args.authorizeUpload, { actor, documentId });
  const uploads = state.calls.filter(({ method }) => method === "upload");
  assert.equal(uploads[0].args.folderId, null);
  assert.equal(uploads[1].args.folderId, folderId);
  const { bytes, requestId: uploadRequest, ...upload0 } = uploads[0].args;
  assert.deepEqual(upload0, {
    actor,
    documentId,
    folderId: null,
    name: "Überblick.png",
    contentType: "image/png",
  });
  assert.deepEqual([...bytes], [...PICTURE]);
  assert.match(uploadRequest, UUID);
  assert.deepEqual(
    { ...args.createFolder, requestId: "r" },
    {
      actor,
      documentId,
      input: { name: "Screens", parentId: null },
      requestId: "r",
    },
  );
  assert.deepEqual(
    { ...args.updateFolder, requestId: "r" },
    {
      actor,
      documentId,
      folderId,
      input: { parentId: null },
      ifMatch: ETAG,
      requestId: "r",
    },
  );
  assert.deepEqual(
    { ...args.updateItem, requestId: "r" },
    {
      actor,
      documentId,
      itemId,
      input: { name: "Renamed.png" },
      ifMatch: ETAG,
      requestId: "r",
    },
  );
  assert.deepEqual(
    { ...args.deleteFolder, requestId: "r" },
    { actor, documentId, folderId, ifMatch: ETAG, requestId: "r" },
  );
  assert.deepEqual(
    { ...args.deleteItem, requestId: "r" },
    { actor, documentId, itemId, ifMatch: ETAG, requestId: "r" },
  );
  // Every write is audited under its own server request ID.
  const audited = logs.filter((entry) => entry.event === "command-audited");
  assert.equal(audited.length, 7);
  for (const entry of audited) assert.match(entry.auditRequestId, UUID);
});

test("401 without a session and 503 without Media services, before any other check", async (t) => {
  const { port, state } = await app(t);
  for (const name of Object.keys(ROUTES)) {
    const response = await send(port, name, { headers: { Cookie: undefined } });
    assertError(response, 401, "authentication-required");
  }
  assert.deepEqual(state.events, []);

  const bare = newState();
  const { port: missing } = await app(t, bare, {
    identity: fakeIdentity(bare),
  });
  for (const name of Object.keys(ROUTES))
    assertError(await send(missing, name), 503, "service-unavailable");
  assert.deepEqual(bare.events, []);

  const expired = await send(port, "updateItem", {
    headers: {
      Cookie: `__Host-atlas_session=${"x".repeat(43)}`,
      Origin: ORIGIN,
    },
  });
  assertError(expired, 401, "authentication-required");
  assert.ok(expired.headers["set-cookie"]?.length > 0);
});

test("403 for a wrong Origin or a missing CSRF token on every write, before the service", async (t) => {
  const { port, state } = await app(t);
  for (const name of UNSAFE) {
    assertError(
      await send(port, name, { headers: { Origin: "https://evil.example" } }),
      403,
      "csrf-invalid",
    );
    assertError(
      await send(port, name, { headers: { "X-CSRF-Token": undefined } }),
      403,
      "csrf-invalid",
    );
  }
  assert.deepEqual(serviceCalls(state), []);
});

test("400 for a malformed ID or any query, before the service", async (t) => {
  const { port, state } = await app(t);
  const upper = documentId.toUpperCase();
  for (const name of Object.keys(ROUTES)) {
    const route = ROUTES[name];
    assertError(
      await send(port, name, { path: route.path.replace(documentId, upper) }),
      400,
      "invalid-request",
    );
    assertError(
      await send(port, name, { path: `${route.path}?x=1` }),
      400,
      "invalid-request",
    );
  }
  assertError(
    await send(port, "updateItem", {
      path: ROUTES.updateItem.path.replace(itemId, itemId.toUpperCase()),
    }),
    400,
    "invalid-request",
  );
  assert.deepEqual(serviceCalls(state), []);
});

test("Idempotency-Key is refused on every write, If-Match on the upload and the folder create", async (t) => {
  const { port, state } = await app(t);
  for (const name of UNSAFE)
    assertError(
      await send(port, name, { headers: { "Idempotency-Key": randomUUID() } }),
      400,
      "invalid-request",
    );
  for (const name of ["upload", "fromLink", "createFolder"])
    assertError(
      await send(port, name, { headers: { "If-Match": ETAG } }),
      400,
      "invalid-request",
    );
  assert.deepEqual(serviceCalls(state), []);
});

test("PATCH and DELETE need If-Match: 428 when absent, the service's 412 when stale", async (t) => {
  const { port, state } = await app(t);
  const precise = ["updateItem", "deleteItem", "updateFolder", "deleteFolder"];
  for (const name of precise)
    assertError(
      await send(port, name, { headers: { "If-Match": undefined } }),
      428,
      "precondition-required",
    );
  assert.deepEqual(serviceCalls(state), []);
  for (const name of precise) {
    state.fail[name] = new StoreError("precondition-failed");
    const response = await send(port, name, { headers: { "If-Match": STALE } });
    assertError(response, 412, "precondition-failed");
    assert.equal(state.calls.at(-1).args.ifMatch, STALE);
  }
});

test("the upload decides asset.write before the body and refuses unknown or malformed parts", async (t) => {
  const { port, state } = await app(t);
  state.fail.authorizeUpload = new StoreError("not-found");
  assertError(await send(port, "upload"), 404, "not-found");
  assert.deepEqual(serviceCalls(state), ["authorizeUpload"]);
  delete state.fail.authorizeUpload;
  state.events.length = 0;
  for (const body of [
    uploadForm([field("other", "x")]),
    uploadForm([field("folderId", "not-a-uuid")]),
    uploadForm([field("folderId", folderId.toUpperCase())]),
    form([field("contentType", "image/png"), filePart]),
  ])
    assertError(await send(port, "upload", { body }), 400, "invalid-request");
  assert.deepEqual(serviceCalls(state), [
    "authorizeUpload",
    "authorizeUpload",
    "authorizeUpload",
    "authorizeUpload",
  ]);
  assertError(
    await send(port, "upload", {
      headers: { "Content-Type": "application/json" },
    }),
    400,
    "invalid-request",
  );
  const rejected = new StoreError("invalid-upload");
  rejected.upload = {
    status: 422,
    code: "invalid-image",
    message: "The picture could not be read.",
  };
  state.fail.upload = rejected;
  assertError(
    await send(port, "upload"),
    422,
    "invalid-image",
    "The picture could not be read.",
  );
});

test("a picture from a link: asset.write first, then the download, then one upload", async (t) => {
  const { port, state, logs } = await app(t);
  const answer = await send(port, "fromLink");
  assert.equal(answer.status, 201, answer.body);
  assert.deepEqual(answer.json, ITEM);
  assert.equal(answer.headers.etag, ETAG);
  assert.deepEqual(
    state.events.filter((event) => event !== "csrf"),
    ["authenticate", "authorizeUpload", "fetch", "upload"],
  );
  const [, fetched, { args }] = state.calls;
  assert.deepEqual(fetched.args, { actor, url: LINK });
  const { bytes, requestId, ...upload } = args;
  assert.deepEqual(upload, {
    actor,
    documentId,
    folderId: null,
    name: "Overview",
    // What the address answered, not what its name says.
    contentType: "image/webp",
  });
  assert.deepEqual([...bytes], [...PICTURE]);
  assert.match(requestId, UUID);
  assert.equal(logs.length, 1);
  assert.doesNotMatch(JSON.stringify(logs), /pics\.example/);
  const filed = await send(port, "fromLink", {
    body: JSON.stringify({ url: LINK, name: "Overview", folderId }),
  });
  assert.equal(filed.status, 201, filed.body);
  assert.equal(state.calls.at(-1).args.folderId, folderId);
});

test("a refused person or a malformed body makes no outside request", async (t) => {
  const { port, state } = await app(t);
  state.fail.authorizeUpload = new StoreError("not-found");
  assertError(await send(port, "fromLink"), 404, "not-found");
  // The same answer whatever the body is: it is not read.
  assertError(await send(port, "fromLink", { body: "{" }), 404, "not-found");
  delete state.fail.authorizeUpload;
  for (const body of [
    "{",
    "[]",
    "null",
    JSON.stringify({ name: "Overview" }),
    JSON.stringify({ url: LINK }),
    JSON.stringify({ url: "", name: "Overview" }),
    JSON.stringify({ url: [LINK], name: "Overview" }),
    JSON.stringify({ url: `https://${"a".repeat(2048)}`, name: "Overview" }),
    JSON.stringify({ url: LINK, name: "Overview", folderId: "top" }),
    JSON.stringify({ url: LINK, name: "Overview", headers: {} }),
  ])
    assertError(await send(port, "fromLink", { body }), 400, "invalid-request");
  assertError(
    await send(port, "fromLink", {
      body: JSON.stringify({ url: LINK, name: "x".repeat(MEDIA_BODY_BYTES) }),
    }),
    413,
    "request-too-large",
  );
  assert.ok(!state.events.includes("fetch"));
  assert.ok(!state.events.includes("upload"));

  // A deployment without the downloader, before any decision.
  const bare = newState();
  const { port: without } = await app(t, bare, {
    identity: fakeIdentity(bare),
    media: fakeMedia(bare),
  });
  assertError(await send(without, "fromLink"), 503, "service-unavailable");
  assert.deepEqual(bare.events, []);
});

/**
 * The route over the real downloader. Names resolve here; only 127.0.0.1 stands in for a public
 * address, every other address meets the production policy, and `https:` speaks plain http to a
 * local server that counts what reaches it.
 */
async function linkedApp(t, handle, { names = {}, ...options } = {}) {
  const requests = [];
  const pictures = createServer((req, res) => {
    requests.push(`${req.headers.host} ${req.url}`);
    handle(req, res);
  });
  await new Promise((resolve) => pictures.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    pictures.closeAllConnections();
    return new Promise((resolve) => pictures.close(resolve));
  });
  const { fetchImage } = createImageFetch({
    resolve: async (name) => {
      const address = { "pics.example": "127.0.0.1", ...names }[name];
      if (!address) throw new Error("not found");
      return [{ address, family: address.includes(":") ? 6 : 4 }];
    },
    isBlocked: (address) =>
      address !== "127.0.0.1" && isBlockedAddress(address),
    allowPort: () => true,
    request: {
      "https:": (input, callback) =>
        request(
          { ...input, protocol: "http:", port: pictures.address().port },
          callback,
        ),
    },
    ...options,
  });
  const state = newState();
  const server = await app(t, state, {
    identity: fakeIdentity(state),
    media: fakeMedia(state),
    imageFetch: fetchImage,
  });
  return {
    state,
    requests,
    link: (url) =>
      send(server.port, "fromLink", {
        body: JSON.stringify({ url, name: "Overview" }),
      }),
  };
}

const answerPicture = (res, bytes = PICTURE, type = "image/png") => {
  res.writeHead(200, { "Content-Type": type });
  res.end(bytes);
};
const NOT_PUBLIC = [
  400,
  "link-not-public",
  "This link is not a public image link.",
];
const UNREACHABLE = [
  422,
  "link-unreachable",
  "The image could not be fetched. Try again.",
];

test("a private or local address is refused before any request, written or resolved", async (t) => {
  const { state, requests, link } = await linkedApp(
    t,
    (req, res) => answerPicture(res),
    {
      names: {
        "intranet.example": "10.0.0.7",
        "metadata.example": "169.254.169.254",
        "six.example": "fd00::1",
      },
      limits: { rateCapacity: 100 },
    },
  );
  for (const url of [
    "http://pics.example/a.png",
    "https://name:secret@pics.example/a.png",
    "file:///etc/passwd",
    "https://localhost/a.png",
    "https://127.0.0.2/a.png",
    "https://10.0.0.7/a.png",
    "https://192.168.1.1/a.png",
    "https://169.254.169.254/latest/meta-data",
    "https://[::1]/a.png",
    "https://[fd00::1]/a.png",
    "https://0x7f000002/a.png",
    "not a link",
  ])
    assertError(await link(url), ...NOT_PUBLIC);
  // A name that resolves to a private address answers like one that does not exist.
  for (const host of ["intranet", "metadata", "six", "nowhere"])
    assertError(await link(`https://${host}.example/a.png`), ...UNREACHABLE);
  assert.deepEqual(requests, []);
  assert.ok(!serviceCalls(state).includes("upload"));
});

test("a redirect to a private or local address is refused, and so is a fourth redirect", async (t) => {
  const { state, requests, link } = await linkedApp(
    t,
    (req, res) => {
      const to = new URL(req.url, "https://pics.example").searchParams.get(
        "to",
      );
      const hop = Number(/^\/hop(\d)$/.exec(req.url)?.[1] ?? -1);
      if (to) res.writeHead(302, { Location: to }).end();
      else if (hop > 0)
        res.writeHead(302, { Location: `/hop${hop - 1}` }).end();
      else answerPicture(res);
    },
    {
      names: { "intranet.example": "10.0.0.7" },
      limits: { rateCapacity: 100 },
    },
  );
  const via = (to) =>
    link(`https://pics.example/r?to=${encodeURIComponent(to)}`);
  for (const to of [
    "https://10.0.0.7/a.png",
    "https://127.0.0.2/a.png",
    "https://169.254.169.254/latest/meta-data",
    "https://localhost/a.png",
    "http://pics.example/a.png",
  ])
    assertError(await via(to), ...NOT_PUBLIC);
  assertError(await via("https://intranet.example/a.png"), ...UNREACHABLE);
  assertError(await link("https://pics.example/hop4"), ...UNREACHABLE);
  // Nothing but the public host was asked.
  assert.ok(requests.every((line) => line.startsWith("pics.example:")));
  assert.ok(!serviceCalls(state).includes("upload"));
  assert.equal((await link("https://pics.example/hop3")).status, 201);
});

test("an oversized, slow, failing or foreign answer is refused, and the allowance is per person", async (t) => {
  const { state, link } = await linkedApp(
    t,
    (req, res) => {
      if (req.url === "/declared")
        res
          .writeHead(200, {
            "Content-Type": "image/png",
            "Content-Length": 12_000_001,
          })
          .flushHeaders();
      else if (req.url === "/streamed") {
        res.writeHead(200, { "Content-Type": "image/png" });
        res.end(Buffer.alloc(12_000_001));
      } else if (req.url === "/silent") return;
      else if (req.url === "/trickle") {
        res.writeHead(200, { "Content-Type": "image/png" });
        const timer = setInterval(() => res.write("x"), 20);
        res.on("close", () => clearInterval(timer));
      } else if (req.url === "/page")
        answerPicture(res, "<!doctype html>", "text/html");
      else if (req.url === "/gone") res.writeHead(404).end();
      else answerPicture(res);
    },
    { limits: { timeoutMs: 400, rateCapacity: 7 } },
  );
  const at = (path) => link(`https://pics.example${path}`);
  const tooLarge = [
    413,
    "request-too-large",
    "The image is larger than 12 MB.",
  ];
  assertError(await at("/declared"), ...tooLarge);
  assertError(await at("/streamed"), ...tooLarge);
  assertError(await at("/silent"), ...UNREACHABLE);
  assertError(await at("/trickle"), ...UNREACHABLE);
  assertError(await at("/gone"), ...UNREACHABLE);
  assertError(
    await at("/page"),
    422,
    "validation-failed",
    "This file type is not supported. Use PNG, JPEG, WebP or SVG.",
  );
  assert.ok(!serviceCalls(state).includes("upload"));
  assert.equal((await at("/picture")).status, 201);
  const limited = await at("/picture");
  assertError(
    limited,
    429,
    "capacity-exceeded",
    "Too many imports. Wait a minute and try again.",
  );
  assert.ok(Number(limited.headers["retry-after"]) > 0);
});

test("the upload's text fields hold a 100-character name in any script", async (t) => {
  const { port, state } = await app(t);
  // A MediaName is at most 100 code points; each is at most 4 UTF-8 bytes.
  const longest = "\u{1F600}".repeat(100);
  const named = (name) =>
    form([field("contentType", "image/png"), field("name", name), filePart]);
  const accepted = await send(port, "upload", { body: named(longest) });
  assert.equal(accepted.status, 201, accepted.body);
  const [upload] = state.calls.filter(({ method }) => method === "upload");
  assert.equal(upload.args.name, longest);
  assertError(
    await send(port, "upload", { body: named(`${longest}x`) }),
    400,
    "invalid-request",
  );
});

test("JSON commands need a JSON body within 16 KiB", async (t) => {
  const { port, state } = await app(t);
  assertError(
    await send(port, "createFolder", {
      headers: { "Content-Type": "text/plain" },
    }),
    400,
    "invalid-request",
  );
  assertError(
    await send(port, "updateItem", { body: "{" }),
    400,
    "invalid-request",
  );
  assertError(
    await send(port, "updateFolder", {
      body: JSON.stringify({ name: "x".repeat(MEDIA_BODY_BYTES) }),
    }),
    413,
    "request-too-large",
  );
  assert.deepEqual(serviceCalls(state), []);
});

test("the Media refusals are 409 with plain-language messages", async (t) => {
  const { port, state } = await app(t);
  const cases = [
    [
      "deleteItem",
      new StoreError("media-in-use"),
      "media-in-use",
      "This picture is used in the document's saved text. Remove it from the text and save, then delete it.",
    ],
    // Folder and picture names are unique separately: each says which.
    [
      "updateItem",
      Object.assign(new StoreError("media-name-taken"), {
        mediaKind: "picture",
      }),
      "media-name-taken",
      "Another picture in this folder already has this name. Choose another name.",
    ],
    [
      "createFolder",
      Object.assign(new StoreError("media-name-taken"), {
        mediaKind: "folder",
      }),
      "media-name-taken",
      "Another folder in this folder already has this name. Choose another name.",
    ],
    [
      "updateFolder",
      Object.assign(new StoreError("media-name-taken"), {
        mediaKind: "folder",
      }),
      "media-name-taken",
      "Another folder in this folder already has this name. Choose another name.",
    ],
    // Without a known kind (an inherited key is not one), a neutral sentence.
    [
      "updateItem",
      Object.assign(new StoreError("media-name-taken"), {
        mediaKind: "toString",
      }),
      "media-name-taken",
      "This name is already taken in this folder. Choose another name.",
    ],
    [
      "upload",
      Object.assign(new StoreError("media-full"), { limit: "items" }),
      "media-full",
      "This document's Media cannot hold more pictures. Delete pictures it no longer needs, then try again.",
    ],
    [
      "createFolder",
      Object.assign(new StoreError("media-full"), { limit: "folders" }),
      "media-full",
      "This document's Media cannot hold more folders. Delete folders it no longer needs, then try again.",
    ],
    [
      "createFolder",
      Object.assign(new StoreError("media-full"), { limit: "depth" }),
      "media-full",
      "Folders in Media cannot be nested any deeper.",
    ],
    [
      "createFolder",
      Object.assign(new StoreError("media-full"), { limit: "constructor" }),
      "media-full",
      "This document's Media is full.",
    ],
    [
      "updateFolder",
      Object.assign(new StoreError("media-move-invalid"), { reason: "cycle" }),
      "media-move-invalid",
      "A folder cannot be moved into itself or into one of its sub-folders.",
    ],
    [
      "updateFolder",
      Object.assign(new StoreError("media-move-invalid"), { reason: "depth" }),
      "media-move-invalid",
      "Folders in Media cannot be nested any deeper.",
    ],
    [
      "updateFolder",
      new StoreError("media-move-invalid"),
      "media-move-invalid",
      "This folder cannot be moved there.",
    ],
    [
      "deleteFolder",
      new StoreError("folder-not-empty"),
      "conflict",
      "The folder is not empty.",
    ],
  ];
  for (const [name, error, code, message] of cases) {
    state.fail = { [name]: error };
    assertError(await send(port, name), 409, code, message);
  }
});

test("other service failures map as other commands: 404, 400, 409, 429, and 503 for forbidden", async (t) => {
  const { port, state } = await app(t);
  const cases = [
    ["not-found", 404, "not-found"],
    ["invalid-input", 400, "invalid-request"],
    ["conflict", 409, "conflict"],
    ["stale-base", 409, "conflict"],
    ["capacity-exceeded", 429, "capacity-exceeded"],
    ["forbidden", 503, "service-unavailable"],
    ["something-new", 503, "service-unavailable"],
  ];
  for (const name of Object.keys(ROUTES))
    for (const [code, status, publicCode] of cases) {
      // The listing is a read: like every read, a conflict fails closed (503).
      if (name === "list" && status === 409) continue;
      // A picture from a link is stored by the same upload.
      state.fail = {
        [name === "fromLink" ? "upload" : name]: new StoreError(code),
      };
      assertError(await send(port, name), status, publicCode);
    }
  state.fail = { list: new IdentityError("authentication-required") };
  const expired = await send(port, "list");
  assertError(expired, 401, "authentication-required");
  assert.ok(expired.headers["set-cookie"]?.length > 0);
});

test("mediaError keeps only a well-formed validator refusal", () => {
  const bad = new StoreError("invalid-upload");
  bad.upload = { status: 500, code: "x", message: "y" };
  assert.equal(publicError(mediaError(bad)).status, 503);
  const none = new StoreError("invalid-upload");
  assert.equal(publicError(mediaError(none)).status, 503);
});

test("multipart: a browser's file name keeps backslashes and decodes %22, %0D and %0A", () => {
  const spec = { fields: ["contentType", "name"], file: "file" };
  const named = (filename) =>
    parseMultipartForm(
      form([
        field("contentType", "image/png"),
        field("name", "x"),
        [
          [
            `Content-Disposition: form-data; name="file"; filename="${filename}"`,
          ],
          PICTURE,
        ],
      ]),
      BOUNDARY,
      spec,
    ).fileName;
  assert.equal(named("say %22hi%22.png"), 'say "hi".png');
  assert.equal(mediaNameFromFile(named("say %22hi%22.png")), 'say "hi"');
  assert.equal(named("a\\b.png"), "a\\b.png");
  assert.equal(mediaNameFromFile(named("a\\b.png")), "a\\b");
  assert.equal(named("two%0D%0Alines.png"), "two\r\nlines.png");
  assert.equal(mediaNameFromFile(named("two%0D%0Alines.png")), "two lines");
  assert.equal(named("50%25.png"), "50%25.png", "only the three are decoded");
});

test("Media names from file names drop bidi controls but keep zero-width joiners", () => {
  assert.equal(mediaNameFromFile("in\u202Egnp.exe.png"), "ingnp.exe");
  assert.equal(
    mediaNameFromFile(
      "\u202A\u202B\u202C\u202D\u202Ea\u2066\u2067\u2068\u2069b.png",
    ),
    "ab",
  );
  assert.equal(mediaNameFromFile("\u202E.png"), "Picture");
  const family = "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}";
  assert.equal(mediaNameFromFile(`${family}.png`), family);
});
