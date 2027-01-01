import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer, request } from "node:http";
import { createHash, randomUUID } from "node:crypto";
import {
  failure,
  initializeResponse,
  requestPath,
} from "../../server/managed/http.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import {
  createCursorCodec,
  createCursorPagination,
} from "../../server/managed/cursors.mjs";
import { compileRoutes } from "../../server/managed/routes/table.mjs";
import { managedRoute } from "../../server/managed/routes/index.mjs";
import { folderRoutes } from "../../server/managed/routes/folders.mjs";
import { documentRoutes } from "../../server/managed/routes/documents.mjs";
import { historyRoutes } from "../../server/managed/routes/history.mjs";
import { deletionRoutes } from "../../server/managed/routes/deleted.mjs";
import { copyRoutes } from "../../server/managed/routes/copies.mjs";
import {
  PROPOSAL_BODY_BYTES,
  proposalAdapter,
  proposalRoutes,
} from "../../server/managed/routes/proposals.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { unsafeThenAuthenticate } from "./helpers/unsafe-identity.mjs";

const ORIGIN = "https://atlas.example.test";
const SESSION = "S".repeat(43);
const OTHER_SESSION = "O".repeat(43);
const CSRF = "C".repeat(43);
const OTHER_CSRF = "D".repeat(43);
const ETAG = `"${"e".repeat(43)}"`;
const NEXT_ETAG = `"${"f".repeat(43)}"`;
const tenantId = randomUUID();
const id = randomUUID();
const ids = Array.from({ length: 4 }, () => randomUUID()).sort();
const keys = [{ id: "k1", key: Buffer.alloc(32, 7) }];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const actor = Object.freeze({
  id: randomUUID(),
  tenantId,
  sessionId: randomUUID(),
  sessionVersion: "1",
  identityVersion: "1",
  expiresAt: Date.now() + 600000,
  writableUntil: Date.now() + 600000,
});
const cookie = (session = SESSION) => `__Host-atlas_session=${session}`;
const approveBody = {
  expectedPublicationId: null,
  submittedRevisionId: randomUUID(),
  comment: "Approved",
};
const submitBody = {
  targetDocumentId: randomUUID(),
  submittedDocumentId: randomUUID(),
  submittedRevisionId: randomUUID(),
  expectedPublicationId: null,
  summary: "Change",
};

function newState() {
  return { calls: [], events: [], fail: null, epoch: 1 };
}

function fakeIdentity(state) {
  const csrfBySession = new Map([
    [SESSION, CSRF],
    [OTHER_SESSION, OTHER_CSRF],
  ]);
  return {
    authenticateUnsafe(input) {
      return unsafeThenAuthenticate(this, input);
    },
    assertUnsafe: async ({ origin, sessionToken, csrfToken }) => {
      state.events.push("csrf");
      if (origin !== ORIGIN) throw new IdentityError("csrf-invalid");
      if (!csrfBySession.has(sessionToken))
        throw new IdentityError("authentication-required");
      if (csrfBySession.get(sessionToken) !== csrfToken)
        throw new IdentityError("csrf-invalid");
      return true;
    },
    authenticate: async ({ sessionToken }) => {
      state.events.push("authenticate");
      if (!csrfBySession.has(sessionToken))
        throw new IdentityError("authentication-required");
      return actor;
    },
  };
}

// Fake review and read services behind the real adapter, so the adapter's
// exact argument shapes are part of every request below.
function fakeServices(state) {
  const record = (name, input) => {
    state.events.push(name);
    state.calls.push({ name, ...input });
    if (state.fail) throw state.fail;
  };
  const scan = async (input) => {
    record("scan", input);
    const start = input.position === null ? 0 : ids.indexOf(input.position) + 1;
    const slice = ids.slice(start, start + input.limit);
    const last = slice.at(-1);
    const exhausted = last === undefined || last === ids.at(-1);
    return {
      items: slice.map((value) => ({ id: value })),
      nextPosition: exhausted ? null : last,
      exhausted,
      ...(state.omitEpoch ? {} : { policyVersion: String(state.epoch) }),
    };
  };
  return {
    reviewServices: {
      submit: async (input) => {
        record("submit", input);
        return { id: "proposal" };
      },
      decide: async (input) => {
        record("decide", input);
        return { value: { id: input.proposalId }, etag: NEXT_ETAG };
      },
      approve: async (input) => {
        record("approve", input);
        return { value: { id: "publication" }, etag: NEXT_ETAG };
      },
      proposal: async (input) => {
        record("proposal", input);
        return {
          value: { id: input.proposalId, kind: "proposal" },
          etag: ETAG,
        };
      },
    },
    readServices: {
      review: async (input) => {
        record("review", input);
        return { proposal: { id: input.proposalId }, submitted: { root: 1 } };
      },
      publication: async (input) => {
        record("publication", input);
        return { id: input.publicationId };
      },
      publishedDocument: async (input) => {
        record("publishedDocument", input);
        return { document: input.documentId };
      },
      publicationSnapshot: async (input) => {
        record("publicationSnapshot", input);
        return { snapshot: input.publicationId };
      },
      scan,
      // DG-111 step 6: the same paging as scan, recorded under its own name.
      search: async (input) => {
        const { query, ...rest } = input;
        const page = await scan({ ...rest, collection: "search", filters: {} });
        state.calls.at(-1).name = "search";
        state.calls.at(-1).query = query;
        // DG-216: the read service adds comment hits to the first page.
        return state.comments && rest.position === null
          ? { ...page, comments: state.comments }
          : page;
      },
    },
  };
}

function adapter(state) {
  const services = fakeServices(state);
  return proposalAdapter({
    ...services,
    // DG-611: the folder design-system publish, only where a test asks for it.
    ...(state.folderPublish
      ? {
          reviewServices: {
            ...services.reviewServices,
            publishFolderSystem: async (input) => {
              state.events.push("publishFolderSystem");
              state.calls.push({ name: "publishFolderSystem", ...input });
              if (state.fail) throw state.fail;
              return { value: { id: "publication" }, etag: NEXT_ETAG };
            },
          },
        }
      : {}),
    ...(state.reconcile
      ? {
          reconcileServices: {
            reconcile: async (input) => {
              state.events.push("reconcile");
              state.calls.push({ name: "reconcile", ...input });
              if (state.fail) throw state.fail;
              return { proposalId: input.proposalId, outcome: "conflicts" };
            },
          },
        }
      : {}),
    pagination: createCursorPagination(createCursorCodec({ keys })),
    tenantId,
  });
}

/**
 * Serves only the proposal fragment with the same dispatch rules as
 * app.mjs: request ID and security headers, the declared Content-Length
 * limit, the body-not-supported refusal and public error mapping. The
 * fragment is mounted in routes/index.mjs; serving it alone keeps these stub
 * tests independent of the other fragments. The PostgreSQL suite runs it
 * through the real createManagedServer.
 */
async function running(t, { state, withAdapter = true, identity = true }) {
  const match = compileRoutes([proposalRoutes]);
  const logs = [];
  const dependencies = {
    ...(identity ? { identity: fakeIdentity(state) } : {}),
    ...(withAdapter ? { proposals: adapter(state) } : {}),
  };
  const server = createServer(async (req, res) => {
    const requestId = initializeResponse(req, res);
    const fail = (status, code, message) =>
      failure(req, res, status, code, message, requestId);
    const path = requestPath(req.url);
    if (path === null) return fail(400, "invalid-request", "Invalid target.");
    const route = match(path, req.method);
    if (!route) return fail(401, "authentication-required", "Auth.");
    const length = req.headers["content-length"];
    const hasBody = length !== undefined && Number(length) > 0;
    if (hasBody && !route.maxBodyBytes)
      return fail(400, "body-not-supported", "No body.");
    if (hasBody && Number(length) > route.maxBodyBytes)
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

const unsafe = (extra = {}) => ({
  Cookie: cookie(),
  Origin: ORIGIN,
  "X-CSRF-Token": CSRF,
  "Content-Type": "application/json",
  ...extra,
});

function post(port, path, body, extra = {}) {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return call(port, path, {
    method: "POST",
    headers: unsafe({ "Content-Length": Buffer.byteLength(text), ...extra }),
    body: text,
  });
}
const approve = (port, extra = {}, body = approveBody, proposalId = id) =>
  post(port, `/api/v1/proposals/${proposalId}/approve`, body, {
    "If-Match": ETAG,
    "Idempotency-Key": KEY,
    ...extra,
  });
const KEY = randomUUID();
const read = (port, path, headers = { Cookie: cookie() }) =>
  call(port, path, { headers });
/** DG-338: the strong tag of a conditional read's exact JSON body. */
const bodyTag = (text) =>
  `"${createHash("sha256").update(text).digest("hex")}"`;

function assertError(response, status, code) {
  assert.equal(response.status, status, response.body);
  assert.deepEqual(Object.keys(response.json), ["error", "code", "requestId"]);
  assert.equal(response.json.code, code);
  assert.equal(response.headers["cache-control"], "no-store");
  assert.equal(response.headers.etag, undefined);
}

test("proposal fragment compiles with every route fragment and is mounted", () => {
  const match = compileRoutes([
    folderRoutes,
    documentRoutes,
    historyRoutes,
    deletionRoutes,
    copyRoutes,
    proposalRoutes,
  ]);
  const p = `/api/v1/proposals/${id}`;
  const expected = [
    ["/api/v1/proposals", "GET", "proposals-list", undefined],
    ["/api/v1/proposals", "POST", "proposals-submit", PROPOSAL_BODY_BYTES],
    [p, "GET", "proposals-get", undefined],
    [`${p}/decision`, "POST", "proposals-decide", PROPOSAL_BODY_BYTES],
    [`${p}/approve`, "POST", "proposals-approve", PROPOSAL_BODY_BYTES],
    [`${p}/reconcile`, "POST", "proposals-reconcile", PROPOSAL_BODY_BYTES],
    [`${p}/snapshot`, "GET", "proposals-snapshot", undefined],
    [`${p}/review`, "GET", "proposals-review", undefined],
    [`${p}/merge`, "GET", "proposals-merge", undefined],
    [`${p}/charts`, "GET", "proposals-charts", undefined],
    [
      `${p}/whiteboard-combine`,
      "GET",
      "proposals-whiteboard-combine-preview",
      undefined,
    ],
    [
      `${p}/whiteboard-combine`,
      "POST",
      "proposals-whiteboard-combine",
      PROPOSAL_BODY_BYTES,
    ],
    [
      `/api/v1/design-systems/${id}/publish`,
      "POST",
      "design-systems-publish",
      PROPOSAL_BODY_BYTES,
    ],
    [
      `/api/v1/documents/${id}/publications`,
      "GET",
      "publications-list",
      undefined,
    ],
    [`/api/v1/publications/${id}`, "GET", "publications-get", undefined],
    [
      `/api/v1/publications/${id}/snapshot`,
      "GET",
      "publications-snapshot",
      undefined,
    ],
    [
      `/api/v1/documents/${id}/published`,
      "GET",
      "documents-published",
      undefined,
    ],
    ["/api/v1/library", "GET", "library-list", undefined],
    ["/api/v1/search", "GET", "documents-search", undefined],
  ];
  for (const [path, method, name, limit] of expected) {
    assert.equal(match(path, method)?.name, name, `${method} ${path}`);
    assert.equal(match(path, method).maxBodyBytes, limit);
    // Mounted: the real route table serves the same route.
    assert.equal(managedRoute(path, method)?.name, name, `${method} ${path}`);
  }
  assert.equal(proposalRoutes.length, expected.length);
  // No other methods: no approval or decision by GET, no proposal delete.
  assert.equal(match(`${p}/approve`, "GET"), undefined);
  assert.equal(match(`${p}/decision`, "GET"), undefined);
  assert.equal(match(p, "DELETE"), undefined);
  assert.equal(match(p, "PUT"), undefined);
  assert.equal(match("/api/v1/library", "POST"), undefined);
  // The document routes still win their own paths.
  assert.equal(match(`/api/v1/documents/${id}`, "GET").name, "documents-get");
  assert.ok(Object.isFrozen(proposalRoutes));
  assert.ok(PROPOSAL_BODY_BYTES >= 24000 + 4 * 64);
});

test("proposal adapter refuses an incomplete configuration", () => {
  const state = newState();
  const complete = {
    ...fakeServices(state),
    pagination: createCursorPagination(createCursorCodec({ keys })),
    tenantId,
  };
  for (const key of Object.keys(complete))
    assert.throws(
      () => proposalAdapter({ ...complete, [key]: undefined }),
      /Invalid managed proposal adapter configuration/,
    );
  for (const [group, name] of [
    ["reviewServices", "approve"],
    ["reviewServices", "proposal"],
    ["readServices", "review"],
    ["readServices", "scan"],
  ])
    assert.throws(
      () =>
        proposalAdapter({
          ...complete,
          [group]: { ...complete[group], [name]: undefined },
        }),
      /Invalid managed proposal adapter configuration/,
    );
  assert.throws(() => proposalAdapter(), /Invalid managed proposal adapter/);
  assert.ok(Object.isFrozen(proposalAdapter(complete)));
});

test("reads: proposal ETag and review ETag read first; snapshots carry their body tag (DG-338), publications no ETag", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });

  const anonymous = await read(port, `/api/v1/proposals/${id}`, {});
  assertError(anonymous, 401, "authentication-required");
  assert.deepEqual(state.events, []);

  const proposal = await read(port, `/api/v1/proposals/${id}`);
  assert.equal(proposal.status, 200, proposal.body);
  assert.equal(proposal.headers.etag, ETAG);
  assert.equal(proposal.headers["cache-control"], "no-store");
  assert.deepEqual(proposal.json, { id, kind: "proposal" });
  assert.deepEqual(state.calls.at(-1), {
    name: "proposal",
    actor,
    proposalId: id,
  });

  state.events.length = 0;
  const review = await read(port, `/api/v1/proposals/${id}/review`);
  assert.equal(review.status, 200, review.body);
  assert.equal(review.headers.etag, ETAG);
  assert.deepEqual(review.json, { proposal: { id }, submitted: { root: 1 } });
  // ETag before body, so the ETag is never newer than the shown state.
  assert.deepEqual(state.events, ["authenticate", "proposal", "review"]);
  // DG-557: a person reads it with its old charts converted.
  assert.deepEqual(state.calls.at(-1), {
    name: "review",
    actor,
    proposalId: id,
    convertCharts: true,
  });

  state.events.length = 0;
  const snapshot = await read(port, `/api/v1/proposals/${id}/snapshot`);
  assert.equal(snapshot.status, 200, snapshot.body);
  // DG-338: the tag of the snapshot body, not the proposal ETag.
  assert.equal(snapshot.headers.etag, bodyTag(snapshot.body));
  assert.deepEqual(snapshot.json, { root: 1 });
  assert.deepEqual(state.events, ["authenticate", "proposal", "review"]);
  // DG-557: a person reads it with its old charts converted.
  assert.deepEqual(state.calls.at(-1), {
    name: "review",
    actor,
    proposalId: id,
    convertCharts: true,
  });

  for (const [path, name, body, args, conditional] of [
    [
      `/api/v1/publications/${id}`,
      "publication",
      { id },
      { publicationId: id },
      false,
    ],
    [
      `/api/v1/publications/${id}/snapshot`,
      "publicationSnapshot",
      { snapshot: id },
      { publicationId: id, convertCharts: true },
      true,
    ],
    [
      `/api/v1/documents/${id}/published`,
      "publishedDocument",
      { document: id },
      { documentId: id, convertCharts: true },
      true,
    ],
  ]) {
    const response = await read(port, path);
    assert.equal(response.status, 200, response.body);
    // DG-338: the snapshot and the published document carry their body tag.
    assert.equal(
      response.headers.etag,
      conditional ? bodyTag(response.body) : undefined,
    );
    assert.deepEqual(response.json, body);
    assert.deepEqual(state.calls.at(-1), { name, actor, ...args });
  }

  // A denied ETag read denies the body too: one 404, no ETag.
  state.fail = new StoreError("not-found");
  state.events.length = 0;
  for (const path of [
    `/api/v1/proposals/${id}`,
    `/api/v1/proposals/${id}/review`,
    `/api/v1/proposals/${id}/snapshot`,
    `/api/v1/publications/${id}`,
    `/api/v1/documents/${id}/published`,
  ])
    assertError(await read(port, path), 404, "not-found");
  assert.ok(!state.events.includes("review"));
  state.fail = null;

  for (const path of [
    `/api/v1/proposals/not-a-uuid`,
    `/api/v1/proposals/${id.toUpperCase()}/review`,
    `/api/v1/proposals/${id}?x=1`,
    `/api/v1/publications/${id}?cursor=a`,
  ])
    assertError(await read(port, path), 400, "invalid-request");
  // Reads accept no body.
  assertError(
    await call(port, `/api/v1/proposals/${id}`, {
      headers: { Cookie: cookie(), "Content-Length": "2" },
      body: "{}",
    }),
    400,
    "body-not-supported",
  );
});

test("lists: own proposals, publication history and library with sealed cursors", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });

  assertError(await read(port, "/api/v1/proposals"), 400, "invalid-request");
  assertError(
    await read(port, "/api/v1/proposals?view=reviewable&status=open"),
    400,
    "invalid-request",
  );
  assertError(
    await read(port, "/api/v1/proposals?view=mine&status=open"),
    400,
    "invalid-request",
  );
  assertError(
    await read(port, "/api/v1/proposals?view=mine&view=mine"),
    400,
    "invalid-request",
  );
  // Library filters: a malformed, uppercase or repeated folder, or an empty,
  // blank, too long, repeated or control-character text, is 400 before any
  // scan.
  for (const path of [
    "/api/v1/library?folderId=nope",
    "/api/v1/library?folderId=not-a-uuid",
    `/api/v1/library?folderId=${id.toUpperCase()}`,
    `/api/v1/library?folderId=${id}&folderId=${id}`,
    "/api/v1/library?query=",
    "/api/v1/library?query=%20%20",
    "/api/v1/library?query=a%00b",
    "/api/v1/library?query=a%7Fb",
    `/api/v1/library?query=${"x".repeat(257)}`,
    "/api/v1/library?query=a&query=b",
  ])
    assertError(await read(port, path), 400, "invalid-request");
  assert.ok(!state.events.includes("scan"));

  // Count-safe paging: limit=1 walks the items one by one.
  const seen = [];
  let cursor = null;
  do {
    const response = await read(
      port,
      `/api/v1/proposals?view=mine&status=submitted&limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
    );
    assert.equal(response.status, 200, response.body);
    assert.deepEqual(Object.keys(response.json), ["items", "nextCursor"]);
    assert.ok(response.json.items.length <= 1);
    seen.push(...response.json.items.map((item) => item.id));
    cursor = response.json.nextCursor;
    const call = state.calls.at(-1);
    assert.deepEqual(call.filters, { authorId: actor.id, status: "submitted" });
    assert.equal(call.collection, "proposals");
    assert.equal(call.limit, 1);
  } while (cursor);
  assert.deepEqual(seen, ids);

  // view=reviewable: the reviewer narrowing, submitted unless asked.
  const reviewable = await read(port, "/api/v1/proposals?view=reviewable");
  assert.equal(reviewable.status, 200, reviewable.body);
  assert.deepEqual(state.calls.at(-1).filters, {
    reviewer: true,
    status: "submitted",
  });
  await read(port, "/api/v1/proposals?view=reviewable&status=approved");
  assert.deepEqual(state.calls.at(-1).filters, {
    reviewer: true,
    status: "approved",
  });
  const reviewablePage = await read(
    port,
    "/api/v1/proposals?view=reviewable&limit=1",
  );
  assert.equal(reviewablePage.status, 200, reviewablePage.body);
  assert.ok(reviewablePage.json.nextCursor);
  for (const path of [
    `/api/v1/proposals?view=mine&limit=1&cursor=${encodeURIComponent(reviewablePage.json.nextCursor)}`,
    `/api/v1/proposals?view=reviewable&status=approved&limit=1&cursor=${encodeURIComponent(reviewablePage.json.nextCursor)}`,
  ])
    assertError(await read(port, path), 400, "invalid-cursor");

  const first = await read(port, "/api/v1/proposals?view=mine&limit=2");
  assert.deepEqual(state.calls.at(-1).filters, { authorId: actor.id });
  // The cursor binds the filters, limit and route purpose.
  for (const path of [
    `/api/v1/proposals?view=mine&status=approved&limit=2&cursor=${encodeURIComponent(first.json.nextCursor)}`,
    `/api/v1/proposals?view=mine&limit=3&cursor=${encodeURIComponent(first.json.nextCursor)}`,
    `/api/v1/library?limit=2&cursor=${encodeURIComponent(first.json.nextCursor)}`,
  ])
    assertError(await read(port, path), 400, "invalid-cursor");
  // A policy change between pages invalidates the cursor.
  state.epoch++;
  assertError(
    await read(
      port,
      `/api/v1/proposals?view=mine&limit=2&cursor=${encodeURIComponent(first.json.nextCursor)}`,
    ),
    400,
    "invalid-cursor",
  );
  // A page without the evaluated policy epoch fails closed.
  state.omitEpoch = true;
  assertError(
    await read(port, "/api/v1/proposals?view=mine"),
    503,
    "service-unavailable",
  );
  state.omitEpoch = false;

  const history = await read(
    port,
    `/api/v1/documents/${id}/publications?limit=100`,
  );
  assert.equal(history.status, 200, history.body);
  assert.deepEqual(state.calls.at(-1), {
    name: "scan",
    actor,
    collection: "publication-history",
    filters: { documentId: id },
    position: null,
    limit: 100,
  });
  assert.equal(history.json.nextCursor, null);
  const otherDocument = randomUUID();
  const short = await read(
    port,
    `/api/v1/documents/${id}/publications?limit=1`,
  );
  assertError(
    await read(
      port,
      `/api/v1/documents/${otherDocument}/publications?limit=1&cursor=${encodeURIComponent(short.json.nextCursor)}`,
    ),
    400,
    "invalid-cursor",
  );

  const library = await read(port, "/api/v1/library");
  assert.equal(library.status, 200, library.body);
  assert.deepEqual(state.calls.at(-1), {
    name: "scan",
    actor,
    collection: "library",
    filters: {},
    position: null,
    limit: 50,
  });
  {
    const folderId = randomUUID();
    const filtered = await read(
      port,
      `/api/v1/library?folderId=${folderId}&query=Payments%20flow&limit=1`,
    );
    assert.equal(filtered.status, 200, filtered.body);
    assert.deepEqual(state.calls.at(-1).filters, {
      folderId,
      query: "Payments flow",
    });
    await read(port, "/api/v1/library?query=pay");
    assert.deepEqual(state.calls.at(-1).filters, { query: "pay" });
    assert.ok(filtered.json.nextCursor);
    for (const path of [
      `/api/v1/library?limit=1&cursor=${encodeURIComponent(filtered.json.nextCursor)}`,
      `/api/v1/library?folderId=${folderId}&query=other&limit=1&cursor=${encodeURIComponent(filtered.json.nextCursor)}`,
    ])
      assertError(await read(port, path), 400, "invalid-cursor");
  }
  assertError(
    await read(port, "/api/v1/library?limit=101"),
    400,
    "invalid-request",
  );
  // folderId and query reach the scan as filters (the query trimmed), and a
  // continuation is bound to both.
  const folderId = randomUUID();
  const filtered = await read(
    port,
    `/api/v1/library?folderId=${folderId}&query=${encodeURIComponent("  Base ")}&limit=1`,
  );
  assert.equal(filtered.status, 200, filtered.body);
  assert.deepEqual(state.calls.at(-1), {
    name: "scan",
    actor,
    collection: "library",
    filters: { folderId, query: "Base" },
    position: null,
    limit: 1,
  });
  assert.ok(filtered.json.nextCursor);
  {
    const next = encodeURIComponent(filtered.json.nextCursor);
    for (const path of [
      `/api/v1/library?folderId=${randomUUID()}&query=Base&limit=1&cursor=${next}`,
      `/api/v1/library?folderId=${folderId}&query=Other&limit=1&cursor=${next}`,
      `/api/v1/library?folderId=${folderId}&limit=1&cursor=${next}`,
      `/api/v1/library?limit=1&cursor=${next}`,
    ])
      assertError(await read(port, path), 400, "invalid-cursor");
    const continued = await read(
      port,
      `/api/v1/library?folderId=${folderId}&query=Base&limit=1&cursor=${next}`,
    );
    assert.equal(continued.status, 200, continued.body);
    assert.deepEqual(state.calls.at(-1).filters, { folderId, query: "Base" });
  }
  state.fail = new StoreError("read-budget-exceeded");
  assertError(await read(port, "/api/v1/library"), 429, "capacity-exceeded");
  state.fail = null;
});

test("submit and decide: CSRF, header refusals, If-Match and error mapping", async (t) => {
  const state = newState();
  const { port, logs } = await running(t, { state });

  const anonymous = await call(port, "/api/v1/proposals", {
    method: "POST",
    headers: { Origin: ORIGIN, "X-CSRF-Token": CSRF },
  });
  assertError(anonymous, 401, "authentication-required");
  for (const extra of [
    { Origin: "https://evil.example" },
    { "X-CSRF-Token": OTHER_CSRF },
  ])
    assertError(
      await post(port, "/api/v1/proposals", submitBody, extra),
      403,
      "csrf-invalid",
    );
  assert.ok(!state.events.includes("authenticate"));
  for (const extra of [
    { "If-Match": ETAG },
    { "Idempotency-Key": randomUUID() },
    { "Content-Type": "text/plain" },
  ])
    assertError(
      await post(port, "/api/v1/proposals", submitBody, extra),
      400,
      "invalid-request",
    );
  assertError(
    await post(port, "/api/v1/proposals?x=1", submitBody),
    400,
    "invalid-request",
  );
  assertError(
    await call(port, "/api/v1/proposals", {
      method: "POST",
      headers: unsafe({ "Content-Length": String(PROPOSAL_BODY_BYTES + 1) }),
    }),
    413,
    "request-too-large",
  );
  assert.ok(!state.events.includes("submit"));

  const created = await post(port, "/api/v1/proposals", submitBody, {
    "X-Request-Id": "client-request",
  });
  assert.equal(created.status, 201, created.body);
  assert.equal(created.headers.etag, undefined);
  assert.deepEqual(created.json, { id: "proposal" });
  const submitted = state.calls.at(-1);
  assert.equal(submitted.name, "submit");
  assert.deepEqual(submitted.input, submitBody);
  assert.match(submitted.requestId, UUID);
  assert.notEqual(submitted.requestId, "client-request");
  assert.ok(
    logs.some(
      (entry) =>
        entry.event === "command-audited" &&
        entry.auditRequestId === submitted.requestId,
    ),
  );
  state.fail = new StoreError("conflict");
  assertError(
    await post(port, "/api/v1/proposals", submitBody),
    409,
    "conflict",
  );
  state.fail = new StoreError("not-found");
  assertError(
    await post(port, "/api/v1/proposals", submitBody),
    404,
    "not-found",
  );
  state.fail = null;

  const decision = { decision: "reject", comment: "No" };
  const decisionPath = `/api/v1/proposals/${id}/decision`;
  assertError(
    await post(port, decisionPath, decision),
    428,
    "precondition-required",
  );
  assertError(
    await post(port, decisionPath, decision, {
      "If-Match": ETAG,
      "Idempotency-Key": randomUUID(),
    }),
    400,
    "invalid-request",
  );
  const decided = await post(port, decisionPath, decision, {
    "If-Match": ETAG,
  });
  assert.equal(decided.status, 200, decided.body);
  assert.equal(decided.headers.etag, NEXT_ETAG);
  const decideCall = state.calls.at(-1);
  assert.deepEqual(
    { ...decideCall, requestId: undefined },
    {
      name: "decide",
      actor,
      proposalId: id,
      input: decision,
      ifMatch: ETAG,
      requestId: undefined,
    },
  );
  for (const [code, status, publicCode] of [
    ["precondition-failed", 412, "precondition-failed"],
    ["invalid-input", 400, "invalid-request"],
    ["conflict", 409, "conflict"],
    ["not-found", 404, "not-found"],
    ["transaction-retry-required", 503, "service-unavailable"],
  ]) {
    state.fail = new StoreError(code);
    assertError(
      await post(port, decisionPath, decision, { "If-Match": ETAG }),
      status,
      publicCode,
    );
  }
  state.fail = new IdentityError("session-read-only");
  const grace = await post(port, decisionPath, decision, { "If-Match": ETAG });
  assertError(grace, 503, "session-read-only");
  assert.equal(grace.headers["set-cookie"], undefined);
  state.fail = null;
});

test("approve: requires If-Match and one canonical Idempotency-Key, replays answer 201 with the ETag", async (t) => {
  const state = newState();
  const { port, logs } = await running(t, { state });

  const anonymous = await call(port, `/api/v1/proposals/${id}/approve`, {
    method: "POST",
    headers: { Origin: ORIGIN, "X-CSRF-Token": CSRF, "Idempotency-Key": KEY },
  });
  assertError(anonymous, 401, "authentication-required");
  assert.deepEqual(state.events, []);
  assertError(
    await approve(port, { Origin: "https://evil.example" }),
    403,
    "csrf-invalid",
  );
  assertError(
    await approve(port, { "X-CSRF-Token": OTHER_CSRF }),
    403,
    "csrf-invalid",
  );
  assert.ok(!state.events.includes("authenticate"));

  assertError(
    await post(port, `/api/v1/proposals/${id}/approve`, approveBody, {
      "Idempotency-Key": KEY,
    }),
    428,
    "precondition-required",
  );
  for (const key of ["", "not-a-uuid", KEY.toUpperCase(), `{${KEY}}`])
    assertError(
      await approve(port, { "Idempotency-Key": key }),
      400,
      "invalid-request",
    );
  assertError(
    await post(port, `/api/v1/proposals/${id}/approve`, approveBody, {
      "If-Match": ETAG,
    }),
    400,
    "invalid-request",
  );
  assertError(
    await approve(port, {}, approveBody, "not-a-uuid"),
    400,
    "invalid-request",
  );
  assertError(
    await approve(port, { "Content-Type": "text/plain" }),
    400,
    "invalid-request",
  );
  assertError(await approve(port, {}, "[1]"), 400, "invalid-request");
  assertError(
    await call(port, `/api/v1/proposals/${id}/approve?dryRun=1`, {
      method: "POST",
      headers: unsafe({ "If-Match": ETAG, "Idempotency-Key": KEY }),
      body: "{}",
    }),
    400,
    "invalid-request",
  );
  assert.ok(!state.events.includes("approve"));

  const approved = await approve(port);
  assert.equal(approved.status, 201, approved.body);
  assert.equal(approved.headers.etag, NEXT_ETAG);
  assert.equal(approved.headers["cache-control"], "no-store");
  assert.deepEqual(approved.json, { id: "publication" });
  const args = state.calls.at(-1);
  assert.deepEqual(
    { ...args, requestId: undefined },
    {
      name: "approve",
      actor,
      proposalId: id,
      input: approveBody,
      ifMatch: ETAG,
      idempotencyKey: KEY,
      requestId: undefined,
    },
  );
  assert.match(args.requestId, UUID);
  assert.ok(
    logs.some(
      (entry) =>
        entry.event === "command-audited" &&
        entry.auditRequestId === args.requestId,
    ),
  );
  // The route forwards the same key and body on a retry; the service decides
  // replay (same answer) or refusal (409 for a different payload).
  const replay = await approve(port);
  assert.equal(replay.status, 201);
  assert.equal(replay.headers.etag, approved.headers.etag);
  assert.deepEqual(replay.json, approved.json);

  for (const [code, status, publicCode] of [
    ["conflict", 409, "conflict"],
    ["precondition-failed", 412, "precondition-failed"],
    ["precondition-required", 428, "precondition-required"],
    ["invalid-input", 400, "invalid-request"],
    ["not-found", 404, "not-found"],
    ["unavailable", 503, "service-unavailable"],
  ]) {
    state.fail = new StoreError(code);
    assertError(await approve(port), status, publicCode);
  }
  state.fail = new IdentityError("session-read-only");
  const grace = await approve(port);
  assertError(grace, 503, "session-read-only");
  assert.equal(grace.headers["set-cookie"], undefined);
  state.fail = new IdentityError("authentication-required");
  const revoked = await approve(port);
  assertError(revoked, 401, "authentication-required");
  assert.match(String(revoked.headers["set-cookie"]), /__Host-atlas_session=;/);
  state.fail = null;
});

test("missing adapter or identity fails closed after the cookie check", async (t) => {
  const state = newState();
  const { port } = await running(t, { state, withAdapter: false });
  assertError(
    await read(port, `/api/v1/proposals/${id}`, {}),
    401,
    "authentication-required",
  );
  for (const response of [
    await read(port, `/api/v1/proposals/${id}`),
    await read(port, "/api/v1/library"),
    await post(port, "/api/v1/proposals", submitBody),
    await approve(port),
    await post(
      port,
      `/api/v1/proposals/${id}/decision`,
      {},
      {
        "If-Match": ETAG,
      },
    ),
  ])
    assertError(response, 503, "service-unavailable");
  assert.deepEqual(state.events, []);

  const noIdentity = await running(t, { state, identity: false });
  assertError(await approve(noIdentity.port), 503, "service-unavailable");
  assertError(
    await read(noIdentity.port, "/api/v1/library"),
    503,
    "service-unavailable",
  );
});

test("review service proposal read validates input before any store access", async () => {
  let calls = 0;
  const service = createReviewServices({
    tenantId: randomUUID(),
    store: {
      read() {
        calls++;
        throw Error("unexpected");
      },
      transaction() {
        calls++;
        throw Error("unexpected");
      },
    },
  });
  for (const args of [
    { actor, proposalId: "not-a-uuid" },
    { actor, proposalId: id.toUpperCase() },
    { actor, proposalId: id, extra: true },
    { actor },
  ])
    await assert.rejects(
      service.proposal(args),
      (e) => e instanceof StoreError,
    );
  assert.equal(calls, 0);
});

test("search: a bounded query, sealed cursors bound to it, nothing scanned on a bad query (DG-111 step 6)", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  for (const path of [
    "/api/v1/search",
    "/api/v1/search?query=",
    "/api/v1/search?query=%20%20",
    `/api/v1/search?query=${"x".repeat(257)}`,
    `/api/v1/search?query=${Array.from({ length: 17 }, (_, i) => `w${i}`).join("%20")}`,
    "/api/v1/search?query=a&query=b",
    "/api/v1/search?query=a&folderId=" + randomUUID(),
  ])
    assertError(await read(port, path), 400, "invalid-request");
  assert.ok(!state.events.includes("search"));

  const seen = [];
  let cursor = null;
  do {
    const response = await read(
      port,
      `/api/v1/search?query=%20Lake%20house%20&limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
    );
    assert.equal(response.status, 200, response.body);
    assert.deepEqual(Object.keys(response.json), ["items", "nextCursor"]);
    seen.push(...response.json.items.map((item) => item.id));
    cursor = response.json.nextCursor;
    const call = state.calls.at(-1);
    assert.equal(call.name, "search");
    assert.equal(call.query, "Lake house");
    assert.equal(call.limit, 1);
  } while (cursor);
  assert.ok(seen.length > 1);

  // The cursor binds the query, the limit and the route purpose.
  const first = await read(port, "/api/v1/search?query=lake&limit=1");
  for (const path of [
    `/api/v1/search?query=house&limit=1&cursor=${encodeURIComponent(first.json.nextCursor)}`,
    `/api/v1/search?query=lake&limit=2&cursor=${encodeURIComponent(first.json.nextCursor)}`,
    `/api/v1/library?query=lake&limit=1&cursor=${encodeURIComponent(first.json.nextCursor)}`,
  ])
    assertError(await read(port, path), 400, "invalid-cursor");
  state.epoch++;
  assertError(
    await read(
      port,
      `/api/v1/search?query=lake&limit=1&cursor=${encodeURIComponent(first.json.nextCursor)}`,
    ),
    400,
    "invalid-cursor",
  );
});

test("search: the first page carries the service's comment hits, later pages none (DG-216)", async (t) => {
  const hit = {
    threadId: randomUUID(),
    entryId: randomUUID(),
    documentId: randomUUID(),
    documentTitle: "Lake house",
    documentKind: "diagram",
    anchorLabel: "Gateway",
    status: "open",
    author: { id: randomUUID(), displayName: "Eve", markerColor: 0 },
    snippet: "the prod endpoint is slow",
    createdAt: new Date(0).toISOString(),
  };
  const state = { ...newState(), comments: [hit] };
  const { port } = await running(t, { state });
  const first = await read(port, "/api/v1/search?query=lake&limit=1");
  assert.equal(first.status, 200, first.body);
  assert.deepEqual(Object.keys(first.json), [
    "items",
    "nextCursor",
    "comments",
  ]);
  assert.deepEqual(first.json.comments, [hit]);
  const next = await read(
    port,
    `/api/v1/search?query=lake&limit=1&cursor=${encodeURIComponent(first.json.nextCursor)}`,
  );
  assert.equal(next.status, 200, next.body);
  assert.deepEqual(Object.keys(next.json), ["items", "nextCursor"]);
});

test("search: titleOnly=true asks the service for title matches only, bound into the cursor (DG-284, Q7)", async (t) => {
  const state = newState();
  const { port } = await running(t, { state });
  for (const value of ["yes", "1", "TRUE", ""])
    assertError(
      await read(port, `/api/v1/search?query=lake&titleOnly=${value}`),
      400,
      "invalid-request",
    );
  assertError(
    await read(
      port,
      "/api/v1/search?query=lake&titleOnly=true&titleOnly=false",
    ),
    400,
    "invalid-request",
  );
  assert.ok(!state.events.includes("search"));

  const titles = await read(
    port,
    "/api/v1/search?query=lake&titleOnly=true&limit=1",
  );
  assert.equal(titles.status, 200, titles.body);
  assert.equal(state.calls.at(-1).name, "search");
  assert.equal(state.calls.at(-1).titleOnly, true);
  // `false` and no parameter are the whole search: the service sees no titleOnly key.
  for (const path of [
    "/api/v1/search?query=lake&titleOnly=false&limit=1",
    "/api/v1/search?query=lake&limit=1",
  ]) {
    const whole = await read(port, path);
    assert.equal(whole.status, 200, whole.body);
    assert.ok(!("titleOnly" in state.calls.at(-1)), path);
  }
  // A title-only cursor never continues the whole search, nor the other way round.
  const whole = await read(port, "/api/v1/search?query=lake&limit=1");
  for (const path of [
    `/api/v1/search?query=lake&limit=1&cursor=${encodeURIComponent(titles.json.nextCursor)}`,
    `/api/v1/search?query=lake&titleOnly=true&limit=1&cursor=${encodeURIComponent(whole.json.nextCursor)}`,
  ])
    assertError(await read(port, path), 400, "invalid-cursor");
  const next = await read(
    port,
    `/api/v1/search?query=lake&titleOnly=true&limit=1&cursor=${encodeURIComponent(titles.json.nextCursor)}`,
  );
  assert.equal(next.status, 200, next.body);
  assert.equal(state.calls.at(-1).titleOnly, true);
});

test("reconcile: If-Match required, body passed through, no ETag, errors mapped, 503 without reconcile services", async (t) => {
  const path = `/api/v1/proposals/${id}/reconcile`;
  const body = { expectedRevisionId: ids[0] };
  const without = await running(t, { state: newState() });
  assertError(
    await post(without.port, path, body, { "If-Match": ETAG }),
    503,
    "service-unavailable",
  );

  const state = { ...newState(), reconcile: true };
  const { port } = await running(t, { state });
  assertError(await post(port, path, body), 428, "precondition-required");
  assertError(
    await post(port, path, body, {
      "If-Match": ETAG,
      "Idempotency-Key": KEY,
    }),
    400,
    "invalid-request",
  );
  assertError(
    await post(port, `/api/v1/proposals/not-a-uuid/reconcile`, body, {
      "If-Match": ETAG,
    }),
    400,
    "invalid-request",
  );
  assert.equal(state.events.includes("reconcile"), false);
  state.calls.length = 0;

  const ok = await post(port, path, body, { "If-Match": ETAG });
  assert.equal(ok.status, 200, ok.body);
  assert.equal(ok.headers.etag, undefined);
  assert.equal(ok.headers["cache-control"], "no-store");
  assert.deepEqual(ok.json, { proposalId: id, outcome: "conflicts" });
  const [call] = state.calls;
  assert.equal(call.name, "reconcile");
  assert.equal(call.proposalId, id);
  assert.deepEqual(call.input, body);
  assert.equal(call.ifMatch, ETAG);
  assert.equal(call.actor.id, actor.id);
  assert.match(call.requestId, UUID);

  for (const [code, status, publicCode] of [
    ["precondition-failed", 412, "precondition-failed"],
    ["invalid-input", 400, "invalid-request"],
    ["conflict", 409, "conflict"],
    ["stale-base", 409, "conflict"],
    ["not-found", 404, "not-found"],
    ["transaction-retry-required", 503, "service-unavailable"],
  ]) {
    state.fail = new StoreError(code);
    assertError(
      await post(port, path, body, { "If-Match": ETAG }),
      status,
      publicCode,
    );
  }
  state.fail = null;
});

test("DG-611 folder design-system publish: retry key required, no If-Match, strict body, the package is target and submitted, 201 with the ETag", async (t) => {
  const path = `/api/v1/design-systems/${id}/publish`;
  const body = {
    submittedRevisionId: ids[0],
    expectedPublicationId: ids[1],
    summary: "Next version",
  };
  const without = await running(t, { state: newState() });
  assertError(
    await post(without.port, path, body, { "Idempotency-Key": KEY }),
    503,
    "service-unavailable",
  );

  const state = { ...newState(), folderPublish: true };
  const { port } = await running(t, { state });
  // The retry key is required and canonical; If-Match is refused; the path names a UUID.
  assertError(await post(port, path, body), 400, "invalid-request");
  assertError(
    await post(port, path, body, { "Idempotency-Key": "not-a-key" }),
    400,
    "invalid-request",
  );
  assertError(
    await post(port, path, body, { "Idempotency-Key": KEY, "If-Match": ETAG }),
    400,
    "invalid-request",
  );
  assertError(
    await post(port, "/api/v1/design-systems/base/publish", body, {
      "Idempotency-Key": KEY,
    }),
    400,
    "invalid-request",
  );
  // Strict body: no other target, no unknown field, nothing missing.
  for (const wrong of [
    { ...body, targetDocumentId: ids[2] },
    { ...body, targetFolderId: ids[2] },
    { ...body, extra: true },
    { submittedRevisionId: ids[0], expectedPublicationId: null },
  ])
    assertError(
      await post(port, path, wrong, { "Idempotency-Key": KEY }),
      400,
      "invalid-request",
    );
  assertError(
    await post(port, path, body, {
      "Idempotency-Key": KEY,
      "X-CSRF-Token": OTHER_CSRF,
    }),
    403,
    "csrf-invalid",
  );
  assert.equal(state.events.includes("publishFolderSystem"), false);
  state.calls.length = 0;

  const ok = await post(port, path, body, { "Idempotency-Key": KEY });
  assert.equal(ok.status, 201, ok.body);
  assert.equal(ok.headers.etag, NEXT_ETAG);
  assert.equal(ok.headers["cache-control"], "no-store");
  assert.deepEqual(ok.json, { id: "publication" });
  const [call] = state.calls;
  assert.equal(call.name, "publishFolderSystem");
  assert.deepEqual(call.input, {
    ...body,
    targetDocumentId: id,
    submittedDocumentId: id,
  });
  assert.equal(call.idempotencyKey, KEY);
  assert.equal(call.actor.id, actor.id);
  assert.match(call.requestId, UUID);
  assert.deepEqual(Object.keys(call).sort(), [
    "actor",
    "idempotencyKey",
    "input",
    "name",
    "requestId",
  ]);

  for (const [code, status, publicCode] of [
    ["invalid-input", 400, "invalid-request"],
    ["conflict", 409, "conflict"],
    ["stale-base", 409, "conflict"],
    ["not-found", 404, "not-found"],
    ["transaction-retry-required", 503, "service-unavailable"],
  ]) {
    state.fail = new StoreError(code);
    assertError(
      await post(port, path, body, { "Idempotency-Key": KEY }),
      status,
      publicCode,
    );
  }
  state.fail = null;
});
