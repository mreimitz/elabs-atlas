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
  createCursorCodec,
  createCursorPagination,
} from "../../server/managed/cursors.mjs";
import {
  PROJECT_APPLICATION_BODY_BYTES,
  PROJECT_PEOPLE_BODY_BYTES,
  PROJECT_QUERY_MAX,
  PROJECT_STAGE_BODY_BYTES,
  projectAdapter,
  projectRoutes,
} from "../../server/managed/routes/projects.mjs";
import { unsafeThenAuthenticate } from "./helpers/unsafe-identity.mjs";

// DG-260: the project routes over the real adapter, cursor pagination and
// transport, with fake project services. Each route's refusals are checked
// before the service is reached.

const ORIGIN = "https://atlas.example.test";
const SESSION = "S".repeat(43);
const CSRF = "C".repeat(43);
const ETAG = `"${"e".repeat(43)}"`;
const tenantId = randomUUID();
const documentId = randomUUID();
const folderId = randomUUID();
const applicationId = randomUUID();
const actor = Object.freeze({
  id: randomUUID(),
  tenantId,
  sessionId: randomUUID(),
  sessionVersion: "1",
  identityVersion: "1",
  expiresAt: Date.now() + 600000,
  writableUntil: Date.now() + 600000,
});

const newState = () => ({ calls: [], fail: {}, answers: {} });

function fakeIdentity() {
  return {
    authenticateUnsafe(input) {
      return unsafeThenAuthenticate(this, input);
    },
    assertUnsafe: async ({ origin, sessionToken, csrfToken }) => {
      if (origin !== ORIGIN) throw new IdentityError("csrf-invalid");
      if (sessionToken !== SESSION)
        throw new IdentityError("authentication-required");
      if (csrfToken !== CSRF) throw new IdentityError("csrf-invalid");
      return true;
    },
    authenticate: async ({ sessionToken }) => {
      if (sessionToken !== SESSION)
        throw new IdentityError("authentication-required");
      return actor;
    },
  };
}

const DEFAULTS = {
  listProjects: () => ({
    items: [{ documentId }],
    nextPosition: { a: "2026-10-26 10:00:00+00", i: documentId },
    exhausted: false,
    policyVersion: "1",
  }),
  getProject: () => ({ value: { project: "resolved" }, etag: ETAG }),
  createProject: () => ({
    value: { folder: { id: folderId }, document: { id: documentId } },
    etag: ETAG,
  }),
  setProject: () => ({ value: { project: "set" }, etag: ETAG }),
  setProjectStage: () => ({ value: { project: "staged" }, etag: ETAG }),
  projectUses: () => ({
    items: [],
    nextPosition: null,
    exhausted: true,
    policyVersion: "1",
  }),
  // DG-262.
  setProjectContributors: () => ({ value: { project: "people" }, etag: ETAG }),
  setProjectOwner: () => ({ value: { project: "owner" }, etag: ETAG }),
  applyToProject: () => ({ id: applicationId, status: "open" }),
  listApplications: () => ({ items: [], nextCursor: null }),
  decideApplication: () => ({ id: applicationId, status: "approved" }),
  followProject: () => ({ following: true, followerCount: 2 }),
  unfollowProject: () => ({ following: false, followerCount: 1 }),
  addProjectRelease: () => ({}),
};
const SERVICE_NAMES = Object.keys(DEFAULTS).filter(
  (name) => name !== "projectUses",
);

function fakeServices(state) {
  const method = (name) => async (args) => {
    state.calls.push({ method: name, args });
    if (state.fail[name]) throw state.fail[name];
    return (state.answers[name] ?? DEFAULTS[name])(args);
  };
  return {
    projects: Object.fromEntries(
      SERVICE_NAMES.map((name) => [name, method(name)]),
    ),
    usedIn: { projectUses: method("projectUses") },
  };
}

async function app(t, state = newState(), { projects = true } = {}) {
  const pagination = createCursorPagination(
    createCursorCodec({ keys: [{ id: "k1", key: Buffer.alloc(32, 7) }] }),
  );
  const dependencies = {
    identity: fakeIdentity(),
    ...(projects
      ? {
          projects: projectAdapter({
            ...fakeServices(state),
            pagination,
            tenantId,
          }),
        }
      : {}),
  };
  const match = compileRoutes([projectRoutes]);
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
        bodyLimit: route.maxBodyBytes,
      });
    } catch (error) {
      if (res.headersSent) return res.destroy();
      const mapped = publicError(error);
      fail(mapped.status, mapped.code, mapped.message);
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return { port: server.address().port, state };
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
            json: text ? JSON.parse(text) : undefined,
          });
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

const read = { Cookie: `__Host-atlas_session=${SESSION}` };
const write = (extra = {}) => ({
  ...read,
  Origin: ORIGIN,
  "X-CSRF-Token": CSRF,
  "Content-Type": "application/json",
  ...extra,
});
const CREATE = {
  parentFolderId: folderId,
  name: "Atlas",
  slug: "atlas",
  type: "software",
};

test("projectAdapter refuses incomplete services", () => {
  const state = newState();
  const services = fakeServices(state);
  const pagination = { begin() {}, page() {} };
  assert.throws(() =>
    projectAdapter({ ...services, usedIn: {}, pagination, tenantId }),
  );
  for (const missing of SERVICE_NAMES)
    assert.throws(() =>
      projectAdapter({
        projects: { ...services.projects, [missing]: undefined },
        usedIn: services.usedIn,
        pagination,
        tenantId,
      }),
    );
  assert.throws(() => projectAdapter({ ...services, tenantId }));
  assert.throws(() => projectAdapter({ ...services, pagination }));
});

test("without the project services every route is 503; without a session 401", async (t) => {
  const { port } = await app(t, newState(), { projects: false });
  for (const [method, path] of [
    ["GET", "/api/v1/projects"],
    ["GET", `/api/v1/projects/${documentId}`],
    ["GET", `/api/v1/projects/${documentId}/uses`],
  ]) {
    assert.equal(
      (await call(port, path, { method, headers: read })).status,
      503,
    );
    assert.equal((await call(port, path, { method })).status, 401);
  }
  const created = await call(port, "/api/v1/projects", {
    method: "POST",
    headers: write(),
    body: JSON.stringify(CREATE),
  });
  assert.equal(created.status, 503);
  const staged = await call(port, `/api/v1/projects/${documentId}/stage`, {
    method: "PUT",
    headers: write({ "If-Match": ETAG }),
    body: JSON.stringify({ stage: "testing" }),
  });
  assert.equal(staged.status, 503);
});

test("listProjects: parsed filters reach the service and are bound into the cursor", async (t) => {
  const { port, state } = await app(t);
  const owner = randomUUID();
  const first = await call(
    port,
    `/api/v1/projects?q=atlas%20map&type=demo&tag=ai&owner=${owner}&scope=mine&archived=true&stage=released&limit=5`,
    { headers: read },
  );
  assert.equal(first.status, 200);
  assert.deepEqual(first.json.items, [{ documentId }]);
  assert.equal(typeof first.json.nextCursor, "string");
  const args = state.calls[0].args;
  assert.deepEqual(args.filters, {
    q: "atlas map",
    type: "demo",
    tag: "ai",
    owner,
    scope: "mine",
    archived: true,
    stage: "released",
  });
  assert.equal(args.limit, 5);
  assert.equal(args.position, null);
  assert.equal(args.actor, actor);
  // The cursor carries the position on, with the same filters only.
  const cursor = encodeURIComponent(first.json.nextCursor);
  const same = await call(
    port,
    `/api/v1/projects?q=atlas%20map&type=demo&tag=ai&owner=${owner}&scope=mine&archived=true&stage=released&cursor=${cursor}`,
    { headers: read },
  );
  assert.equal(same.status, 200);
  assert.deepEqual(state.calls[1].args.position, {
    a: "2026-10-26 10:00:00+00",
    i: documentId,
  });
  const other = await call(
    port,
    `/api/v1/projects?scope=all&cursor=${cursor}`,
    {
      headers: read,
    },
  );
  assert.equal(other.status, 400);
  assert.equal(other.json.code, "invalid-cursor");
  assert.equal(state.calls.length, 2);
});

test("listProjects refuses an unknown, repeated or malformed query value before the service", async (t) => {
  const { port, state } = await app(t);
  for (const query of [
    "sort=name",
    "scope=all&scope=mine",
    "scope=everyone",
    "archived=yes",
    "stage=done",
    "type=app",
    // DG-319: a tag is free text of at most 40 characters.
    `tag=${"x".repeat(41)}`,
    "tag=",
    "owner=not-a-uuid",
    "product=1234",
    "q=",
    "q=%20%20",
    `q=${"x".repeat(PROJECT_QUERY_MAX + 1)}`,
    "cursor=",
    "limit=0",
    "limit=101",
  ]) {
    const response = await call(port, `/api/v1/projects?${query}`, {
      headers: read,
    });
    assert.equal(response.status, 400, query);
  }
  assert.equal(state.calls.length, 0);
});

test("getProject tags the answer per reader and answers a matching If-None-Match with 304 (DG-338)", async (t) => {
  const state = newState();
  const { port } = await app(t, state);
  const path = `/api/v1/projects/${documentId}`;
  const authored = await call(port, path, { headers: read });
  assert.equal(authored.status, 200);
  assert.match(authored.headers.etag, /^"[a-f0-9]{64}"$/);
  assert.notEqual(authored.headers.etag, ETAG, "the header is the read tag");
  assert.equal(authored.headers["cache-control"], "no-store");
  assert.deepEqual(authored.json, { project: "resolved" });
  const same = await call(port, path, {
    headers: { ...read, "If-None-Match": authored.headers.etag },
  });
  assert.equal(same.status, 304);
  assert.equal(same.json, undefined);
  assert.equal(same.headers.etag, authored.headers.etag);
  assert.equal(same.headers["cache-control"], "no-store");
  // A publication-only reader (no write token) gets a read tag too.
  state.answers.getProject = () => ({ value: { project: "r" }, etag: null });
  const reader = await call(port, path, {
    headers: { ...read, "If-None-Match": authored.headers.etag },
  });
  assert.equal(reader.status, 200);
  assert.match(reader.headers.etag, /^"[a-f0-9]{64}"$/);
  assert.notEqual(reader.headers.etag, authored.headers.etag);
  assert.deepEqual(reader.json, { project: "r" });
  assert.equal(
    (await call(port, "/api/v1/projects/not-a-uuid", { headers: read })).status,
    400,
  );
  // A refused reader gets today's refusal, never 304, whatever tag it sends.
  state.fail.getProject = new StoreError("not-found");
  const refused = await call(port, path, {
    headers: { ...read, "If-None-Match": reader.headers.etag },
  });
  assert.equal(refused.status, 404);
  assert.equal(refused.headers.etag, undefined);
  assert.equal(
    (
      await call(port, `/api/v1/projects/${documentId}?x=1`, {
        headers: read,
      })
    ).status,
    400,
  );
});

test("createProject: 201 with the document's ETag; If-Match, a missing CSRF token and a wrong body type are refused", async (t) => {
  const { port, state } = await app(t);
  const created = await call(port, "/api/v1/projects", {
    method: "POST",
    headers: write(),
    body: JSON.stringify(CREATE),
  });
  assert.equal(created.status, 201);
  assert.equal(created.headers.etag, ETAG);
  assert.deepEqual(created.json, {
    folder: { id: folderId },
    document: { id: documentId },
  });
  assert.deepEqual(state.calls[0].args.input, CREATE);
  assert.match(state.calls[0].args.requestId, /^[0-9a-f-]{36}$/);
  for (const headers of [
    write({ "If-Match": ETAG }),
    write({ "X-CSRF-Token": undefined }),
    write({ "Content-Type": "text/plain" }),
  ]) {
    for (const key of Object.keys(headers))
      if (headers[key] === undefined) delete headers[key];
    const refused = await call(port, "/api/v1/projects", {
      method: "POST",
      headers,
      body: JSON.stringify(CREATE),
    });
    assert.ok([400, 403, 415].includes(refused.status), refused.status);
  }
  assert.equal(state.calls.length, 1);
});

test("createProject maps the placement, administrator and slug refusals", async (t) => {
  const { port, state } = await app(t);
  for (const [code, status] of [
    ["project-placement", 400],
    ["forbidden", 403],
    ["project-slug-taken", 409],
    ["project-nested", 409],
    ["invalid-input", 400],
  ]) {
    state.fail.createProject = new StoreError(code);
    const response = await call(port, "/api/v1/projects", {
      method: "POST",
      headers: write(),
      body: JSON.stringify(CREATE),
    });
    assert.equal(response.status, status, code);
  }
});

test("setProject needs If-Match and maps the readonly, owner and stale refusals", async (t) => {
  const { port, state } = await app(t);
  const path = `/api/v1/projects/${documentId}`;
  const missing = await call(port, path, {
    method: "PUT",
    headers: write(),
    body: JSON.stringify({ summary: "x" }),
  });
  assert.equal(missing.status, 428);
  assert.equal(state.calls.length, 0);
  const saved = await call(port, path, {
    method: "PUT",
    headers: write({ "If-Match": ETAG }),
    body: JSON.stringify({ summary: "x" }),
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.headers.etag, ETAG);
  assert.deepEqual(state.calls[0].args, {
    actor,
    documentId,
    input: { summary: "x" },
    ifMatch: ETAG,
    requestId: state.calls[0].args.requestId,
  });
  for (const [code, status] of [
    ["profile-key-readonly", 400],
    ["invalid-input", 400],
    ["project-owner-forbidden", 403],
    ["forbidden", 403],
    ["precondition-failed", 412],
    ["conflict", 409],
    ["not-found", 404],
  ]) {
    state.fail.setProject = new StoreError(code);
    const response = await call(port, path, {
      method: "PUT",
      headers: write({ "If-Match": ETAG }),
      body: JSON.stringify({ contributors: [] }),
    });
    assert.equal(response.status, status, code);
  }
});

// DG-261: PUT /api/v1/projects/{documentId}/stage. The body reaches the
// service as sent (project-services.mjs closes and checks it); the route
// requires If-Match and maps the service's refusals.
test("setProjectStage needs If-Match, forwards the body and maps the forbidden, stale and unreadable refusals", async (t) => {
  const { port, state } = await app(t);
  const path = `/api/v1/projects/${documentId}/stage`;
  const body = { stage: "archived", reason: "Replaced by Atlas 2" };
  const missing = await call(port, path, {
    method: "PUT",
    headers: write(),
    body: JSON.stringify(body),
  });
  assert.equal(missing.status, 428);
  assert.equal(state.calls.length, 0);
  const moved = await call(port, path, {
    method: "PUT",
    headers: write({ "If-Match": ETAG }),
    body: JSON.stringify(body),
  });
  assert.equal(moved.status, 200);
  assert.equal(moved.headers.etag, ETAG);
  assert.deepEqual(moved.json, { project: "staged" });
  assert.deepEqual(state.calls[0], {
    method: "setProjectStage",
    args: {
      actor,
      documentId,
      input: body,
      ifMatch: ETAG,
      requestId: state.calls[0].args.requestId,
    },
  });
  assert.match(state.calls[0].args.requestId, /^[0-9a-f-]{36}$/);
  for (const [code, status] of [
    ["invalid-input", 400],
    ["forbidden", 403],
    ["precondition-failed", 412],
    ["conflict", 409],
    ["not-found", 404],
  ]) {
    state.fail.setProjectStage = new StoreError(code);
    const response = await call(port, path, {
      method: "PUT",
      headers: write({ "If-Match": ETAG }),
      body: JSON.stringify({ stage: "testing" }),
    });
    assert.equal(response.status, status, code);
  }
});

test("setProjectStage refuses a malformed id, a wrong method, a missing CSRF token and a body past its limit before the service", async (t) => {
  const { port, state } = await app(t);
  assert.equal(
    (
      await call(port, "/api/v1/projects/not-a-uuid/stage", {
        method: "PUT",
        headers: write({ "If-Match": ETAG }),
        body: JSON.stringify({ stage: "testing" }),
      })
    ).status,
    400,
  );
  const csrf = write({ "If-Match": ETAG });
  delete csrf["X-CSRF-Token"];
  assert.equal(
    (
      await call(port, `/api/v1/projects/${documentId}/stage`, {
        method: "PUT",
        headers: csrf,
        body: JSON.stringify({ stage: "testing" }),
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await call(port, `/api/v1/projects/${documentId}/stage`, {
        method: "POST",
        headers: write({ "If-Match": ETAG }),
        body: JSON.stringify({ stage: "testing" }),
      })
    ).status,
    418,
  );
  const large = JSON.stringify({
    stage: "archived",
    reason: "x".repeat(PROJECT_STAGE_BODY_BYTES),
  });
  assert.equal(
    (
      await call(port, `/api/v1/projects/${documentId}/stage`, {
        method: "PUT",
        headers: write({ "If-Match": ETAG }),
        body: large,
      })
    ).status,
    413,
  );
  assert.equal(state.calls.length, 0);
});

test("listProjectUses accepts only cursor and limit and binds the document into the cursor", async (t) => {
  const { port, state } = await app(t);
  const ok = await call(port, `/api/v1/projects/${documentId}/uses?limit=3`, {
    headers: read,
  });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.json, { items: [], nextCursor: null });
  assert.equal(state.calls[0].args.documentId, documentId);
  assert.equal(state.calls[0].args.limit, 3);
  const bad = await call(
    port,
    `/api/v1/projects/${documentId}/uses?scope=all`,
    { headers: read },
  );
  assert.equal(bad.status, 400);
  state.fail.projectUses = new StoreError("not-found");
  assert.equal(
    (
      await call(port, `/api/v1/projects/${documentId}/uses`, {
        headers: read,
      })
    ).status,
    404,
  );
});

// DG-262: the people, application and follow routes. Bodies reach the
// services as sent (project-services.mjs closes and checks them).
test("setProjectContributors and setProjectOwner need If-Match, forward the body and answer ProjectResolved with the ETag", async (t) => {
  const { port, state } = await app(t);
  const subject = randomUUID();
  for (const [suffix, method, body, answer] of [
    [
      "contributors",
      "setProjectContributors",
      { subjects: [subject] },
      "people",
    ],
    ["owner", "setProjectOwner", { subject }, "owner"],
  ]) {
    const path = `/api/v1/projects/${documentId}/${suffix}`;
    const before = state.calls.length;
    const missing = await call(port, path, {
      method: "PUT",
      headers: write(),
      body: JSON.stringify(body),
    });
    assert.equal(missing.status, 428, suffix);
    assert.equal(state.calls.length, before);
    const saved = await call(port, path, {
      method: "PUT",
      headers: write({ "If-Match": ETAG }),
      body: JSON.stringify(body),
    });
    assert.equal(saved.status, 200, suffix);
    assert.equal(saved.headers.etag, ETAG);
    assert.deepEqual(saved.json, { project: answer });
    assert.deepEqual(state.calls.at(-1), {
      method,
      args: {
        actor,
        documentId,
        input: body,
        ifMatch: ETAG,
        requestId: state.calls.at(-1).args.requestId,
      },
    });
    for (const [code, status] of [
      ["invalid-input", 400],
      ["forbidden", 403],
      ["project-owner-forbidden", 403],
      ["project-owner-target", 409],
      ["precondition-failed", 412],
      ["not-found", 404],
    ]) {
      state.fail[method] = new StoreError(code);
      const response = await call(port, path, {
        method: "PUT",
        headers: write({ "If-Match": ETAG }),
        body: JSON.stringify(body),
      });
      assert.equal(response.status, status, `${suffix} ${code}`);
    }
    const large = await call(port, path, {
      method: "PUT",
      headers: write({ "If-Match": ETAG }),
      body: JSON.stringify({
        subjects: ["x".repeat(PROJECT_PEOPLE_BODY_BYTES)],
      }),
    });
    assert.equal(large.status, 413, suffix);
  }
});

test("applyToProject: 201 Application, no If-Match, and the member, open and unreadable refusals", async (t) => {
  const { port, state } = await app(t);
  const path = `/api/v1/projects/${documentId}/applications`;
  const applied = await call(port, path, {
    method: "POST",
    headers: write(),
    body: JSON.stringify({ note: "I map rivers." }),
  });
  assert.equal(applied.status, 201);
  assert.deepEqual(applied.json, { id: applicationId, status: "open" });
  assert.deepEqual(state.calls[0], {
    method: "applyToProject",
    args: {
      actor,
      documentId,
      input: { note: "I map rivers." },
      requestId: state.calls[0].args.requestId,
    },
  });
  const conditional = await call(port, path, {
    method: "POST",
    headers: write({ "If-Match": ETAG }),
    body: JSON.stringify({ note: "" }),
  });
  assert.equal(conditional.status, 400);
  const large = await call(port, path, {
    method: "POST",
    headers: write(),
    body: JSON.stringify({ note: "x".repeat(PROJECT_APPLICATION_BODY_BYTES) }),
  });
  assert.equal(large.status, 413);
  assert.equal(state.calls.length, 1);
  for (const [code, status, publicCode] of [
    ["project-member", 409, "conflict"],
    ["project-application-open", 409, "conflict"],
    ["invalid-input", 400, "invalid-request"],
    ["not-found", 404, "not-found"],
  ]) {
    state.fail.applyToProject = new StoreError(code);
    const response = await call(port, path, {
      method: "POST",
      headers: write(),
      body: JSON.stringify({ note: "" }),
    });
    assert.equal(response.status, status, code);
    assert.equal(response.json.code, publicCode, code);
  }
});

test("listApplications forwards the status filter and refuses any other query", async (t) => {
  const { port, state } = await app(t);
  const path = `/api/v1/projects/${documentId}/applications`;
  const all = await call(port, path, { headers: read });
  assert.equal(all.status, 200);
  assert.deepEqual(all.json, { items: [], nextCursor: null });
  assert.deepEqual(state.calls[0].args, { actor, documentId, status: null });
  const open = await call(port, `${path}?status=approved`, { headers: read });
  assert.equal(open.status, 200);
  assert.equal(state.calls[1].args.status, "approved");
  for (const query of ["status=done", "status=open&status=declined", "limit=5"])
    assert.equal(
      (await call(port, `${path}?${query}`, { headers: read })).status,
      400,
      query,
    );
  assert.equal(state.calls.length, 2);
});

test("decideApplication forwards both ids and the body and maps the decided, role and unreadable refusals", async (t) => {
  const { port, state } = await app(t);
  const path = `/api/v1/projects/${documentId}/applications/${applicationId}/decision`;
  const body = { decision: "decline", comment: "Not this quarter" };
  const decided = await call(port, path, {
    method: "POST",
    headers: write(),
    body: JSON.stringify(body),
  });
  assert.equal(decided.status, 200);
  assert.deepEqual(decided.json, { id: applicationId, status: "approved" });
  assert.deepEqual(state.calls[0], {
    method: "decideApplication",
    args: {
      actor,
      documentId,
      applicationId,
      input: body,
      requestId: state.calls[0].args.requestId,
    },
  });
  assert.equal(
    (
      await call(
        port,
        `/api/v1/projects/${documentId}/applications/not-a-uuid/decision`,
        { method: "POST", headers: write(), body: JSON.stringify(body) },
      )
    ).status,
    400,
  );
  assert.equal(state.calls.length, 1);
  for (const [code, status] of [
    ["application-decided", 409],
    ["forbidden", 403],
    ["not-found", 404],
    ["precondition-failed", 412],
  ]) {
    state.fail.decideApplication = new StoreError(code);
    const response = await call(port, path, {
      method: "POST",
      headers: write(),
      body: JSON.stringify(body),
    });
    assert.equal(response.status, status, code);
  }
});

test("follow: PUT and DELETE take no body or If-Match and answer ProjectFollow; a member unfollowing is 409", async (t) => {
  const { port, state } = await app(t);
  const path = `/api/v1/projects/${documentId}/follow`;
  const headers = write();
  delete headers["Content-Type"];
  const followed = await call(port, path, { method: "PUT", headers });
  assert.equal(followed.status, 200);
  assert.deepEqual(followed.json, { following: true, followerCount: 2 });
  assert.deepEqual(state.calls[0], {
    method: "followProject",
    args: { actor, documentId },
  });
  const unfollowed = await call(port, path, { method: "DELETE", headers });
  assert.equal(unfollowed.status, 200);
  assert.deepEqual(unfollowed.json, { following: false, followerCount: 1 });
  assert.equal(state.calls[1].method, "unfollowProject");
  for (const method of ["PUT", "DELETE"]) {
    const conditional = await call(port, path, {
      method,
      headers: { ...headers, "If-Match": ETAG },
    });
    assert.equal(conditional.status, 400, method);
    const noCsrf = { ...headers };
    delete noCsrf["X-CSRF-Token"];
    assert.equal(
      (await call(port, path, { method, headers: noCsrf })).status,
      403,
      method,
    );
  }
  assert.equal(state.calls.length, 2);
  state.fail.unfollowProject = new StoreError("project-member");
  const member = await call(port, path, { method: "DELETE", headers });
  assert.equal(member.status, 409);
  assert.equal(member.json.code, "conflict");
  state.fail.followProject = new StoreError("not-found");
  assert.equal(
    (await call(port, path, { method: "PUT", headers })).status,
    404,
  );
});
