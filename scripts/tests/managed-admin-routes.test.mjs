// HTTP behavior of the administration routes over a dispatcher with the same
// rules as app.mjs, with stub identity and adapter. Order of checks,
// the non-administrator 404 for every request, error mapping, ETags and
// sealed cursors. The PostgreSQL suite covers the real services.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { randomUUID } from "node:crypto";
import {
  failure,
  initializeResponse,
  requestPath,
} from "../../server/managed/http.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { compileRoutes } from "../../server/managed/routes/table.mjs";
import {
  ADMIN_BODY_BYTES,
  adminAdapter,
  adminError,
  adminRoutes,
} from "../../server/managed/routes/admin.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { SignInSettingsError } from "../../server/managed/sign-in-settings.mjs";
import {
  createCursorCodec,
  createCursorPagination,
} from "../../server/managed/cursors.mjs";
import { unsafeThenAuthenticate } from "./helpers/unsafe-identity.mjs";

const ORIGIN = "https://atlas.example.test";
const TENANT = "00000000-0000-4000-8000-000000000001";
const SUBJECT = "00000000-0000-4000-8000-000000000002";
const TAG = `"${"a".repeat(43)}"`;
const user = (changes = {}) => ({
  id: SUBJECT,
  displayName: "Bob",
  // DG-507 (contract 1.52.0): the stored sign-in address, or null.
  email: null,
  status: "active",
  eligibility: "eligible",
  lastSignInAt: null,
  administrator: { group: false, atlas: false },
  activeSessions: 1,
  activeApiKeys: 0,
  invitation: null,
  suspendedAt: null,
  version: "1",
  ...changes,
});
const emailInvitation = {
  id: SUBJECT,
  email: "ivy@example.test",
  invitedBy: "00000000-0000-4000-8000-0000000000a1",
  invitedByName: "Ada",
  invitedAt: "2026-11-30T08:00:00.000Z",
};
const actors = {
  admin: {
    id: "00000000-0000-4000-8000-0000000000a1",
    tenantId: TENANT,
    sessionId: "00000000-0000-4000-8000-0000000000b1",
    sessionVersion: "1",
    identityVersion: "v",
    expiresAt: Date.now() + 600000,
  },
  employee: {
    id: "00000000-0000-4000-8000-0000000000a2",
    tenantId: TENANT,
    sessionId: "00000000-0000-4000-8000-0000000000b2",
    sessionVersion: "1",
    identityVersion: "v",
    expiresAt: Date.now() + 600000,
  },
};

// DG-499: the stub audit record.
const AUDIT_UNTIL = "2026-11-30T23:55:00.000Z";
const AUDIT_ROWS = [1, 2, 3].map((n) => ({
  id: `00000000-0000-4000-8000-00000000c00${n}`,
  createdAt: `2026-11-30T10:00:00.00000${n}Z`,
  action: "admin.user.suspend",
  actor: { id: "00000000-0000-4000-8000-0000000000a1", displayName: "Ada" },
  resourceId: "00000000-0000-4000-8000-000000000002",
  resourceVersion: n,
  requestId: `00000000-0000-4000-8000-00000000d00${n}`,
  apiKeyId: null,
  details: { reason: "Left the company" },
}));

/** Stub administration services and folder services; records every call. */
function services() {
  const calls = [];
  const record = (name, result) => async (input) => {
    calls.push([name, input]);
    if (typeof result === "function") return result(input);
    return result;
  };
  const stub = {
    calls,
    admin: {
      gate: record("gate", ({ actor }) => {
        if (actor.id !== actors.admin.id) throw new StoreError("not-found");
        return true;
      }),
      // DG-382: the render service status read (admin.render-service.read).
      authorizeRenderServiceRead: record(
        "authorizeRenderServiceRead",
        () => true,
      ),
      listUsers: record("listUsers", ({ position, limit }) => {
        const all = [
          "00000000-0000-4000-8000-000000000011",
          "00000000-0000-4000-8000-000000000012",
          "00000000-0000-4000-8000-000000000013",
        ];
        const start = position === null ? 0 : all.indexOf(position) + 1;
        const page = all.slice(start, start + limit);
        const exhausted = start + limit >= all.length;
        return {
          items: page.map((id) => user({ id })),
          nextPosition: exhausted ? null : page.at(-1),
          exhausted,
          policyVersion: "7",
        };
      }),
      // DG-615 milestone 4: a person's form answers, counts only.
      userAnswers: record("userAnswers", () => ({
        erasure: "on",
        answers: 2,
        tables: 1,
      })),
      eraseUserAnswers: record("eraseUserAnswers", () => ({
        erased: 2,
        remaining: 0,
      })),
      getUser: record("getUser", ({ subjectId }) => {
        if (subjectId !== SUBJECT) throw new StoreError("not-found");
        return { value: user(), etag: TAG };
      }),
      suspend: record("suspend", () => ({
        value: user({ status: "suspended" }),
        etag: TAG,
      })),
      unsuspend: record("unsuspend", () => ({ value: user(), etag: TAG })),
      signOut: record("signOut", () => ({
        value: { revokedSessions: 2, revokedApiKeys: 0 },
      })),
      setAdministrator: record("setAdministrator", () => ({
        value: user({ administrator: { group: false, atlas: true } }),
        etag: TAG,
      })),
      searchDirectory: record("searchDirectory", () => ({
        value: { items: [] },
      })),
      invite: record("invite", () => ({ value: user(), etag: TAG })),
      // DG-499: the audit record export; three rows, paged by position.
      listAudit: record("listAudit", ({ position, limit }) => {
        const start = position ? position.index : 0;
        const items = AUDIT_ROWS.slice(start, start + limit);
        const exhausted = start + limit >= AUDIT_ROWS.length;
        return {
          items,
          nextPosition: exhausted
            ? null
            : { index: start + limit, until: AUDIT_UNTIL },
          exhausted,
          policyVersion: "1",
          to: AUDIT_UNTIL,
        };
      }),
      // DG-397 B3: invitations by email address.
      listEmailInvitations: record("listEmailInvitations", () => ({
        items: [emailInvitation],
      })),
      inviteEmail: record("inviteEmail", () => ({
        value: emailInvitation,
        status: 201,
      })),
      cancelEmailInvitation: record("cancelEmailInvitation", () => ({
        value: emailInvitation,
      })),
      cancelInvitation: record("cancelInvitation", () => ({
        value: user(),
        etag: TAG,
      })),
      sendInvitationEmail: record("sendInvitationEmail", () => ({
        value: { recipient: "bob@example.invalid" },
      })),
      bulkSuspend: record("bulkSuspend", () => ({
        value: {
          items: [{ user: user({ status: "suspended" }), etag: TAG }],
        },
      })),
      bulkSignOut: record("bulkSignOut", () => ({
        value: {
          items: [
            { subjectId: SUBJECT, revokedSessions: 1, revokedApiKeys: 0 },
          ],
        },
      })),
    },
    // DG-325: the design default service.
    designDefaults: {
      setDefault: record("setDesignDefault", () => ({
        theme: null,
        "story-template": null,
        "document-design": SUBJECT,
      })),
    },
    // DG-399 D7a: the single sign-on settings after setup.
    signIn: {
      read: record("getSignInSettings", () => ({
        provider: "enterprise-sso",
        editable: true,
        sso: null,
        signInTest: null,
      })),
      beginTest: record("startSignInSettingsTest", () => ({
        authorizationUrl: "https://idp.example.test/authorize",
        binding: "b".repeat(43),
        saml: false,
      })),
      save: record("putSignInSettings", () => ({
        settings: {
          provider: "enterprise-sso",
          editable: true,
          sso: null,
          signInTest: null,
        },
        restart: false,
        changed: [],
      })),
    },
    // DG-400 S1: the SCIM provisioning tokens.
    provisioning: {
      list: record("listProvisioningTokens", () => ({ items: [] })),
      create: record("createProvisioningToken", () => ({
        token: {
          id: SUBJECT,
          name: "Directory",
          prefix: "atlas-scim-AAAAAA",
          createdAt: "2026-12-19T08:00:00.000Z",
          createdBy: actors.admin.id,
          expiresAt: "2027-12-19T08:00:00.000Z",
          lastUsedAt: null,
        },
        secret: `atlas-scim-${"A".repeat(43)}`,
      })),
      revoke: record("revokeProvisioningToken", () => ({ revoked: true })),
    },
    starter: {
      status: record("starterContent", () => ({ state: "absent" })),
      batch: record("addStarterContent", () => ({
        more: false,
        view: { state: "complete" },
      })),
    },
    folders: {
      listOrphanedFolders: record("listOrphanedFolders", () => ({
        items: [],
        nextPosition: null,
        exhausted: true,
        policyVersion: "7",
      })),
      reassignOrphanOwner: record("recoverOwnership", () => ({
        value: {
          id: randomUUID(),
          resourceId: SUBJECT,
          actorId: actors.admin.id,
          newOwnerId: randomUUID(),
          reason: "Leaver",
          ticketReference: "OPS-1",
          createdAt: new Date().toISOString(),
        },
        etag: TAG,
      })),
    },
  };
  return stub;
}

async function serve(t, dependencies, logger) {
  const match = compileRoutes([adminRoutes]);
  const server = createServer(async (req, res) => {
    const requestId = initializeResponse(req, res);
    const fail = (status, code, message) =>
      failure(req, res, status, code, message, requestId);
    const path = requestPath(req.url);
    if (path === null) return fail(400, "invalid-request", "Invalid target.");
    const route = match(path, req.method);
    if (!route) return fail(401, "authentication-required", "Auth.");
    const length = req.headers["content-length"];
    const hasBody =
      req.headers["transfer-encoding"] ||
      (length !== undefined && Number(length) > 0);
    if (hasBody && !route.maxBodyBytes)
      return fail(400, "body-not-supported", "No body.");
    if (hasBody && Number(length) > route.maxBodyBytes)
      return fail(413, "request-too-large", "Request body is too large.");
    try {
      await route.handler({ req, res, requestId, dependencies, logger });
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
function expectError(response, status, code) {
  assert.equal(response.status, status, response.body);
  assert.deepEqual(Object.keys(response.json), ["error", "code", "requestId"]);
  assert.equal(response.json.code, code);
  assert.equal(response.headers["cache-control"], "no-store");
}

const identity = {
  csrfFailures: 0,
  async authenticate({ sessionToken }) {
    if (sessionToken === "expired")
      throw new IdentityError("authentication-required");
    if (sessionToken === "outage")
      throw new IdentityError("identity-unavailable");
    const actor = actors[sessionToken];
    if (!actor) throw new IdentityError("authentication-required");
    return actor;
  },
  authenticateUnsafe(input) {
    return unsafeThenAuthenticate(this, input);
  },
  async assertUnsafe({ origin, csrfToken }) {
    if (origin !== ORIGIN || csrfToken !== "csrf") {
      this.csrfFailures++;
      throw new IdentityError("csrf-invalid");
    }
    return true;
  },
};
const pagination = createCursorPagination(
  createCursorCodec({ keys: [{ id: "t", key: Buffer.alloc(32, 3) }] }),
);
function dependencies(stub, extra = {}) {
  return {
    ...extra,
    identity,
    admin: adminAdapter({
      adminServices: stub.admin,
      folderServices: stub.folders,
      pagination,
      tenantId: TENANT,
      starterContentServices: stub.starter,
      designDefaultServices: stub.designDefaults,
      signInSettingsServices: stub.signIn,
      provisioningTokenServices: stub.provisioning,
      // DG-615 milestone 4: the table row services' answer methods.
      answerServices: {
        userAnswers: stub.admin.userAnswers,
        eraseUserAnswers: stub.admin.eraseUserAnswers,
      },
    }),
  };
}
const headersFor = (who, extra = {}) => ({
  Cookie: `__Host-atlas_session=${who}`,
  ...extra,
});
const unsafeHeaders = (who, extra = {}) =>
  headersFor(who, { Origin: ORIGIN, "X-CSRF-Token": "csrf", ...extra });
function json(value) {
  const text = JSON.stringify(value);
  return {
    body: text,
    headers: {
      "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(text),
    },
  };
}
const user1 = `/api/v1/admin/users/${SUBJECT}`;
/** Every administration request, in a valid form for an administrator. */
const requests = [
  { path: "/api/v1/admin/users" },
  { path: user1 },
  {
    path: `${user1}/suspension`,
    method: "POST",
    unsafe: true,
    ifMatch: true,
    body: { reason: "Left" },
  },
  {
    path: `${user1}/suspension`,
    method: "DELETE",
    unsafe: true,
    ifMatch: true,
  },
  { path: `${user1}/sign-out`, method: "POST", unsafe: true },
  {
    path: `${user1}/administrator`,
    method: "PUT",
    unsafe: true,
    ifMatch: true,
    body: { granted: true },
  },
  { path: "/api/v1/admin/orphaned-folders" },
  {
    path: `/api/v1/recovery/${SUBJECT}/owner`,
    method: "POST",
    unsafe: true,
    ifMatch: true,
    body: { reason: "r", ticketReference: "t", newOwnerId: SUBJECT },
  },
  // DG-198: every other administration route, so the gate and order checks
  // below cover the whole route table (asserted against adminRoutes).
  { path: "/api/v1/admin/directory?query=Bob" },
  {
    path: "/api/v1/admin/invitations",
    method: "POST",
    unsafe: true,
    body: {
      person: {
        type: "user",
        tenantId: TENANT,
        objectId: "00000000-0000-4000-8000-000000000003",
      },
    },
  },
  {
    path: `${user1}/invitation`,
    method: "DELETE",
    unsafe: true,
    ifMatch: true,
  },
  { path: `${user1}/invitation/email`, method: "POST", unsafe: true },
  { path: "/api/v1/admin/starter-content" },
  { path: "/api/v1/admin/starter-content", method: "POST", unsafe: true },
  // DG-382: whether this deployment's render service is set up and answers.
  { path: "/api/v1/admin/render-service" },
  // DG-397 B3: invitations by email address (personal sign-in).
  { path: "/api/v1/admin/email-invitations" },
  {
    path: "/api/v1/admin/email-invitations",
    method: "POST",
    unsafe: true,
    body: { email: "ivy@example.test" },
  },
  {
    path: `/api/v1/admin/email-invitations/${SUBJECT}`,
    method: "DELETE",
    unsafe: true,
  },
  {
    path: "/api/v1/admin/bulk/suspension",
    method: "POST",
    unsafe: true,
    body: { reason: "Left", people: [{ subjectId: SUBJECT, etag: TAG }] },
  },
  {
    path: "/api/v1/admin/bulk/sign-out",
    method: "POST",
    unsafe: true,
    body: { people: [SUBJECT] },
  },
  // DG-499: the audit record export.
  { path: "/api/v1/admin/audit?from=2026-11-01T00:00:00Z" },
  // DG-325: an administrator sets the tenant's default document design.
  {
    path: "/api/v1/admin/design-defaults",
    method: "PUT",
    unsafe: true,
    body: { kind: "document-design", name: "whitepaper" },
  },
  // DG-399 D7a: the single sign-on settings after setup.
  { path: "/api/v1/admin/sign-in" },
  {
    path: "/api/v1/admin/sign-in/test",
    method: "POST",
    unsafe: true,
    body: { sso: { admissionGroups: "atlas-users" } },
  },
  {
    path: "/api/v1/admin/sign-in",
    method: "PUT",
    unsafe: true,
    body: { sso: { admissionGroups: "atlas-users" } },
  },
  // DG-400 S1: the SCIM provisioning tokens.
  { path: "/api/v1/admin/provisioning-tokens" },
  {
    path: "/api/v1/admin/provisioning-tokens",
    method: "POST",
    unsafe: true,
    body: { name: "Directory" },
  },
  {
    path: `/api/v1/admin/provisioning-tokens/${SUBJECT}`,
    method: "DELETE",
    unsafe: true,
  },
  // DG-615 milestone 4 (appended: earlier entries are used by index).
  { path: `${user1}/answers` },
  { path: `${user1}/answers/erase`, method: "POST", unsafe: true, body: {} },
];
/** The route template a request exercises (its UUIDs and query removed). */
const template = (r) =>
  `${r.method ?? "GET"} ${r.path
    .split("?")[0]
    .replace(`/users/${SUBJECT}`, "/users/{subjectId}")
    .replace(`/recovery/${SUBJECT}`, "/recovery/{resourceId}")
    .replace(
      `/email-invitations/${SUBJECT}`,
      "/email-invitations/{invitationId}",
    )
    .replace(
      `/provisioning-tokens/${SUBJECT}`,
      "/provisioning-tokens/{tokenId}",
    )}`;

test("the request table names every administration route exactly once", () => {
  assert.deepEqual(
    requests.map(template).sort(),
    adminRoutes.map((r) => `${r.method} ${r.path}`).sort(),
  );
});
function send(port, who, r, overrides = {}) {
  const payload = r.body !== undefined ? json(r.body) : null;
  // An override of `undefined` removes that header.
  const headers = Object.fromEntries(
    Object.entries({
      ...(r.unsafe ? unsafeHeaders(who) : headersFor(who)),
      ...(r.ifMatch ? { "If-Match": TAG } : {}),
      ...(payload ? payload.headers : {}),
      ...overrides.headers,
    }).filter(([, value]) => value !== undefined),
  );
  return call(port, overrides.path ?? r.path, {
    method: r.method ?? "GET",
    headers,
    body: overrides.body ?? payload?.body,
  });
}

test("every administration route: cookie 401, then 503 without services, CSRF before identity", async (t) => {
  const stub = services();
  const port = await serve(t, dependencies(stub));
  const bare = await serve(t, { identity });
  for (const r of requests) {
    const anonymous = await call(port, r.path, { method: r.method ?? "GET" });
    expectError(anonymous, 401, "authentication-required");
    expectError(await send(bare, "admin", r), 503, "service-unavailable");
    if (r.unsafe) {
      const before = identity.csrfFailures;
      expectError(
        await send(port, "admin", r, {
          headers: { "X-CSRF-Token": "wrong" },
        }),
        403,
        "csrf-invalid",
      );
      expectError(
        await send(port, "admin", r, {
          headers: { Origin: "https://evil.example" },
        }),
        403,
        "csrf-invalid",
      );
      assert.equal(identity.csrfFailures, before + 2);
    }
    const expired = await send(port, "expired", r);
    expectError(expired, 401, "authentication-required");
    assert.match(
      String(expired.headers["set-cookie"]),
      /__Host-atlas_session=;/,
    );
    const outage = await send(port, "outage", r);
    expectError(outage, 503, "service-unavailable");
    assert.equal(outage.headers["set-cookie"], undefined);
  }
  assert.deepEqual(stub.calls, []);
});

test("a non-administrator gets one 404 for every request, before any validation", async (t) => {
  const stub = services();
  const port = await serve(t, dependencies(stub));
  // The administrator's own 404 for an unknown person is the reference.
  const unknown = await call(
    port,
    "/api/v1/admin/users/00000000-0000-4000-8000-00000000ffff",
    { headers: headersFor("admin") },
  );
  expectError(unknown, 404, "not-found");
  for (const r of requests) {
    const variants = [
      {},
      { path: r.path.replace(SUBJECT, "not-a-uuid") },
      { path: `${r.path}?unexpected=1` },
      ...(r.ifMatch ? [{ headers: { "If-Match": undefined } }] : []),
      ...(r.ifMatch ? [{ headers: { "If-Match": "*" } }] : []),
      ...(r.body !== undefined
        ? [
            { body: "{not json", headers: { "Content-Length": 9 } },
            { headers: { "Content-Type": "text/plain" } },
          ]
        : []),
      ...(r.unsafe ? [{ headers: { "Idempotency-Key": randomUUID() } }] : []),
    ];
    for (const overrides of variants) {
      const headers = { ...overrides.headers };
      for (const [k, v] of Object.entries(headers))
        if (v === undefined) delete headers[k];
      const response = await send(port, "employee", r, {
        ...overrides,
        headers,
      });
      expectError(response, 404, "not-found");
      assert.equal(response.json.error, unknown.json.error);
      assert.equal(response.headers.etag, undefined);
    }
  }
  // Only the gate ran for the employee; no service method was reached.
  assert.deepEqual(
    [
      ...new Set(
        stub.calls
          .filter(([, input]) => input.actor.id === actors.employee.id)
          .map(([name]) => name),
      ),
    ],
    ["gate"],
  );
});

test("administrators: validation after the gate, then the service with a server audit ID", async (t) => {
  const stub = services();
  const logs = [];
  const port = await serve(t, dependencies(stub), (entry) => logs.push(entry));
  // Path, query and header rules.
  expectError(
    await call(port, "/api/v1/admin/users/not-a-uuid", {
      headers: headersFor("admin"),
    }),
    400,
    "invalid-request",
  );
  for (const query of [
    "?status=deleted",
    "?status=all&status=all",
    "?limit=0",
    "?limit=abc",
    "?other=1",
    "?cursor=",
  ])
    expectError(
      await call(port, `/api/v1/admin/users${query}`, {
        headers: headersFor("admin"),
      }),
      400,
      "invalid-request",
    );
  const suspension = requests[2];
  expectError(
    await send(port, "admin", suspension, {
      headers: { "If-Match": undefined },
    }),
    428,
    "precondition-required",
  );
  expectError(
    await send(port, "admin", requests[4], { headers: { "If-Match": TAG } }),
    400,
    "invalid-request",
  );
  expectError(
    await send(port, "admin", suspension, {
      headers: { "Idempotency-Key": randomUUID() },
    }),
    400,
    "invalid-request",
  );
  expectError(
    await send(port, "admin", suspension, {
      headers: { "Content-Type": "text/plain" },
    }),
    400,
    "invalid-request",
  );
  expectError(
    await send(port, "admin", suspension, {
      body: "[]",
      headers: { "Content-Length": 2 },
    }),
    400,
    "invalid-request",
  );
  const large = "x".repeat(ADMIN_BODY_BYTES.suspension);
  expectError(
    await send(port, "admin", suspension, {
      body: JSON.stringify({ reason: large }),
      headers: { "Content-Length": large.length + 13 },
    }),
    413,
    "request-too-large",
  );
  // Body-less commands refuse a body.
  expectError(
    await send(port, "admin", requests[4], {
      body: "{}",
      headers: { "Content-Type": "application/json", "Content-Length": 2 },
    }),
    400,
    "body-not-supported",
  );
  assert.deepEqual(
    stub.calls.filter(([name]) => name !== "gate"),
    [],
    "nothing reaches a service while validation fails",
  );
  // Successful commands: status, body, ETag and the audit request ID.
  const suspended = await send(port, "admin", suspension);
  assert.equal(suspended.status, 200);
  assert.equal(suspended.json.status, "suspended");
  assert.equal(suspended.headers.etag, TAG);
  const [, input] = stub.calls.find(([name]) => name === "suspend");
  assert.deepEqual(input.input, { reason: "Left" });
  assert.equal(input.ifMatch, TAG);
  assert.equal(input.subjectId, SUBJECT);
  assert.match(input.requestId, /^[0-9a-f-]{36}$/);
  assert.ok(
    logs.some(
      (l) =>
        l.event === "command-audited" && l.auditRequestId === input.requestId,
    ),
  );
  const signOut = await send(port, "admin", requests[4]);
  assert.equal(signOut.status, 200);
  assert.deepEqual(signOut.json, { revokedSessions: 2, revokedApiKeys: 0 });
  assert.equal(signOut.headers.etag, undefined);
  const recovered = await send(port, "admin", requests[7]);
  assert.equal(recovered.status, 201);
  assert.equal(recovered.headers.etag, TAG);
  const [, recovery] = stub.calls.find(([name]) => name === "recoverOwnership");
  assert.equal(recovery.folderId, SUBJECT);
  const role = await send(port, "admin", requests[5]);
  assert.equal(role.status, 200);
  assert.equal(role.json.administrator.atlas, true);
  const got = await send(port, "admin", requests[1]);
  assert.equal(got.status, 200);
  assert.equal(got.headers.etag, TAG);
});

test("bulk suspension and sign-out: no If-Match, a bounded body, the whole list to the service with one audit ID", async (t) => {
  const stub = services();
  const logs = [];
  const port = await serve(t, dependencies(stub), (entry) => logs.push(entry));
  const bulk = (path) => requests.find((r) => r.path === path);
  const suspension = bulk("/api/v1/admin/bulk/suspension");
  const signOut = bulk("/api/v1/admin/bulk/sign-out");
  for (const [r, limit] of [
    [suspension, ADMIN_BODY_BYTES.bulkSuspension],
    [signOut, ADMIN_BODY_BYTES.bulkSignOut],
  ]) {
    // The ETags travel per person in the body, so a header is refused.
    expectError(
      await send(port, "admin", r, { headers: { "If-Match": TAG } }),
      400,
      "invalid-request",
    );
    expectError(
      await send(port, "admin", r, {
        headers: { "Idempotency-Key": randomUUID() },
      }),
      400,
      "invalid-request",
    );
    const large = "x".repeat(limit);
    expectError(
      await send(port, "admin", r, {
        body: JSON.stringify({ reason: large }),
        headers: { "Content-Length": large.length + 13 },
      }),
      413,
      "request-too-large",
    );
  }
  assert.deepEqual(
    stub.calls.filter(([name]) => name !== "gate"),
    [],
    "nothing reaches a service while validation fails",
  );
  const suspended = await send(port, "admin", suspension);
  assert.equal(suspended.status, 200);
  assert.equal(suspended.headers.etag, undefined);
  assert.equal(suspended.json.items[0].user.status, "suspended");
  assert.equal(suspended.json.items[0].etag, TAG);
  const [, input] = stub.calls.find(([name]) => name === "bulkSuspend");
  assert.deepEqual(input.input, suspension.body);
  assert.equal(input.ifMatch, undefined);
  assert.match(input.requestId, /^[0-9a-f-]{36}$/);
  assert.ok(
    logs.some(
      (l) =>
        l.event === "command-audited" && l.auditRequestId === input.requestId,
    ),
  );
  const signedOut = await send(port, "admin", signOut);
  assert.equal(signedOut.status, 200);
  assert.deepEqual(signedOut.json.items, [
    { subjectId: SUBJECT, revokedSessions: 1, revokedApiKeys: 0 },
  ]);
  const [, outInput] = stub.calls.find(([name]) => name === "bulkSignOut");
  assert.deepEqual(outInput.input, signOut.body);
  assert.notEqual(outInput.requestId, input.requestId);
});

// DG-504 milestone 1: the invitation email takes an optional Idempotency-Key;
// every other administration command still refuses it.
test("the invitation email passes an optional Idempotency-Key to the service; other commands refuse it", async (t) => {
  const stub = services();
  const port = await serve(t, dependencies(stub));
  const invitation = requests.find((r) => r.path.endsWith("/invitation/email"));
  const sent = () =>
    stub.calls.filter(([name]) => name === "sendInvitationEmail");
  const key = randomUUID();
  const keyed = await send(port, "admin", invitation, {
    headers: { "Idempotency-Key": key },
  });
  assert.equal(keyed.status, 200, keyed.body);
  assert.equal(sent().length, 1);
  assert.equal(sent()[0][1].idempotencyKey, key);
  assert.equal(sent()[0][1].subjectId, SUBJECT);
  const plain = await send(port, "admin", invitation);
  assert.equal(plain.status, 200, plain.body);
  assert.equal(sent().length, 2);
  assert.equal("idempotencyKey" in sent()[1][1], false);
  for (const bad of ["not-a-key", key.toUpperCase(), `${key}0`])
    expectError(
      await send(port, "admin", invitation, {
        headers: { "Idempotency-Key": bad },
      }),
      400,
      "invalid-request",
    );
  assert.equal(sent().length, 2);
  for (const r of requests.filter((r) => r.unsafe && r !== invitation))
    expectError(
      await send(port, "admin", r, {
        headers: { "Idempotency-Key": randomUUID() },
      }),
      400,
      "invalid-request",
    );
});

// DG-504 milestone 1: the key's refusals are 409 on the invitation email
// only; adminError, which the MCP administration tools reuse, never answers
// them.
test("the invitation email answers a key's refusals as 409; adminError does not", async (t) => {
  const invitation = requests.find((r) => r.path.endsWith("/invitation/email"));
  for (const code of ["idempotency-conflict", "idempotency-in-progress"]) {
    const stub = services();
    stub.admin.sendInvitationEmail = async () => {
      throw new StoreError(code);
    };
    const port = await serve(t, dependencies(stub));
    expectError(
      await send(port, "admin", invitation, {
        headers: { "Idempotency-Key": randomUUID() },
      }),
      409,
      code,
    );
    assert.notEqual(adminError(new StoreError(code)).code, code);
  }
});

test("administration errors: 409 for refused rules, 412/428 preconditions, 503 read-only grace", async (t) => {
  for (const [error, status, code] of [
    [new StoreError("conflict"), 409, "conflict"],
    [new StoreError("forbidden"), 409, "conflict"],
    [new StoreError("precondition-failed"), 412, "precondition-failed"],
    [new StoreError("precondition-required"), 428, "precondition-required"],
    [new StoreError("not-found"), 404, "not-found"],
    [new StoreError("invalid-input"), 400, "invalid-request"],
    [new StoreError("capacity-exceeded"), 429, "capacity-exceeded"],
    [new StoreError("unavailable"), 503, "service-unavailable"],
    [new IdentityError("session-read-only"), 503, "session-read-only"],
  ]) {
    const stub = services();
    stub.admin.suspend = async () => {
      throw error;
    };
    stub.folders.reassignOrphanOwner = async () => {
      throw error;
    };
    const port = await serve(t, dependencies(stub));
    for (const r of [requests[2], requests[7]]) {
      const response = await send(port, "admin", r);
      expectError(response, status, code);
      assert.equal(response.headers["set-cookie"], undefined);
    }
  }
});

test("setting a design default answers 409 design-not-published and sets no cookie", async (t) => {
  const stub = services();
  stub.designDefaults.setDefault = async () => {
    throw new StoreError("design-not-published");
  };
  const port = await serve(t, dependencies(stub));
  const response = await send(
    port,
    "admin",
    requests.find((r) => r.path === "/api/v1/admin/design-defaults"),
  );
  expectError(response, 409, "design-not-published");
  assert.equal(
    response.json.error,
    "No design of that kind published in the Design area has this name. Publish it there first, then make it the default.",
  );
  assert.equal(response.headers["set-cookie"], undefined);
});

test("administration listings use sealed cursors bound to the actor and the status filter", async (t) => {
  const stub = services();
  const port = await serve(t, dependencies(stub));
  const pageOf = async (query) => {
    const response = await call(port, `/api/v1/admin/users${query}`, {
      headers: headersFor("admin"),
    });
    assert.equal(response.status, 200, response.body);
    assert.deepEqual(Object.keys(response.json).sort(), [
      "items",
      "nextCursor",
    ]);
    return response.json;
  };
  const first = await pageOf("?limit=1&status=active");
  assert.equal(first.items.length, 1);
  assert.equal(typeof first.nextCursor, "string");
  assert.doesNotMatch(first.nextCursor, /00000000-0000-4000-8000/);
  const second = await pageOf(
    `?limit=1&status=active&cursor=${first.nextCursor}`,
  );
  assert.notEqual(second.items[0].id, first.items[0].id);
  const seen = [first.items[0].id, second.items[0].id];
  const third = await pageOf(
    `?limit=1&status=active&cursor=${second.nextCursor}`,
  );
  seen.push(third.items[0].id);
  assert.equal(third.nextCursor, null);
  assert.equal(new Set(seen).size, 3);
  // The cursor is bound to the status filter, the page size and the actor.
  for (const query of [
    `?limit=1&status=all&cursor=${first.nextCursor}`,
    `?limit=2&status=active&cursor=${first.nextCursor}`,
    `?limit=1&status=active&cursor=${first.nextCursor.slice(0, -2)}AA`,
  ])
    expectError(
      await call(port, `/api/v1/admin/users${query}`, {
        headers: headersFor("admin"),
      }),
      400,
      "invalid-cursor",
    );
  assert.deepEqual(
    stub.calls
      .filter(([name]) => name === "listUsers")
      .map(([, input]) => input.status),
    ["active", "active", "active"],
  );
  const orphans = await call(port, "/api/v1/admin/orphaned-folders", {
    headers: headersFor("admin"),
  });
  assert.equal(orphans.status, 200);
  assert.deepEqual(orphans.json, { items: [], nextCursor: null });
});

// DG-499: the audit export route passes its filters through, pages with a
// cursor bound to the actor and every filter, keeps the service's `to`, and
// gives the service one server-made request ID per page.
test("DG-499 audit export: filters, the applied to, a cursor bound to every filter, a server request ID per page", async (t) => {
  const stub = services();
  const port = await serve(t, dependencies(stub));
  const base =
    "/api/v1/admin/audit?from=2026-11-01T00:00:00Z&to=2026-12-01T00:00:00Z&action=admin._x&actorId=00000000-0000-4000-8000-0000000000a1";
  const get = (path, who = "admin") =>
    call(port, path, { headers: headersFor(who) });
  const first = await get(`${base}&limit=2`);
  assert.equal(first.status, 200, first.body);
  assert.deepEqual(Object.keys(first.json).sort(), [
    "items",
    "nextCursor",
    "to",
  ]);
  assert.equal(first.json.to, AUDIT_UNTIL);
  assert.deepEqual(
    first.json.items.map((item) => item.id),
    AUDIT_ROWS.slice(0, 2).map((item) => item.id),
  );
  const [, input] = stub.calls.find(([name]) => name === "listAudit");
  assert.equal(input.from, "2026-11-01T00:00:00Z");
  assert.equal(input.to, "2026-12-01T00:00:00Z");
  assert.equal(input.actionPrefix, "admin._x");
  assert.equal(input.actorId, "00000000-0000-4000-8000-0000000000a1");
  assert.equal(input.position, null);
  assert.equal(input.actor.id, actors.admin.id);
  const second = await get(`${base}&limit=2&cursor=${first.json.nextCursor}`);
  assert.equal(second.status, 200, second.body);
  assert.deepEqual(
    second.json.items.map((item) => item.id),
    [AUDIT_ROWS[2].id],
  );
  assert.equal(second.json.nextCursor, null);
  const ids = stub.calls
    .filter(([name]) => name === "listAudit")
    .map(([, call]) => call.requestId);
  assert.equal(ids.length, 2);
  for (const id of ids) assert.match(id, /^[0-9a-f-]{36}$/);
  assert.notEqual(ids[0], ids[1]);
  // The cursor is bound to each filter, the page size and the actor.
  for (const query of [
    base.replace("action=admin._x", "action=admin.") + "&limit=2",
    base.replace("from=2026-11-01", "from=2026-11-02") + "&limit=2",
    base.replace("to=2026-12-01T00:00:00Z", "to=2026-12-01T00:00:01Z") +
      "&limit=2",
    base.replace("&actorId=00000000-0000-4000-8000-0000000000a1", "") +
      "&limit=2",
    `${base}&limit=3`,
  ])
    expectError(
      await get(`${query}&cursor=${first.json.nextCursor}`),
      400,
      "invalid-cursor",
    );
  // `from` is required; unknown and repeated keys and a bad person ID are refused.
  for (const query of [
    "",
    "?to=2026-12-01T00:00:00Z",
    "?from=2026-11-01T00:00:00Z&from=2026-11-02T00:00:00Z",
    "?from=2026-11-01T00:00:00Z&actorId=nobody",
    "?from=2026-11-01T00:00:00Z&prefix=admin",
  ])
    expectError(
      await get(`/api/v1/admin/audit${query}`),
      400,
      "invalid-request",
    );
  assert.equal(stub.calls.filter(([name]) => name === "listAudit").length, 2);
  // A non-administrator learns nothing, not even that `from` is missing.
  expectError(await get("/api/v1/admin/audit", "employee"), 404, "not-found");
});

test("the administration adapter refuses incomplete services", () => {
  const stub = services();
  for (const change of [
    { adminServices: { ...stub.admin, gate: undefined } },
    { folderServices: { reassignOrphanOwner: async () => {} } },
    { pagination: undefined },
    { tenantId: "" },
  ])
    assert.throws(
      () =>
        adminAdapter({
          adminServices: stub.admin,
          folderServices: stub.folders,
          pagination,
          tenantId: TENANT,
          ...change,
        }),
      /administration adapter/,
    );
});

// DG-397 B3: invitations by email address on a personal sign-in deployment.
test("DG-397 B3 email invitations: the services' answers, 409 for a second open invitation, 503 without personal sign-in", async (t) => {
  const stub = services();
  const port = await serve(t, dependencies(stub));
  const list = await call(port, "/api/v1/admin/email-invitations", {
    headers: headersFor("admin"),
  });
  assert.equal(list.status, 200, list.body);
  assert.deepEqual(list.json, { items: [emailInvitation] });
  const body = json({ email: " Ivy@Example.test " });
  const created = await call(port, "/api/v1/admin/email-invitations", {
    method: "POST",
    headers: unsafeHeaders("admin", body.headers),
    body: body.body,
  });
  assert.equal(created.status, 201, created.body);
  assert.deepEqual(created.json, emailInvitation);
  const [, input] = stub.calls.find(([name]) => name === "inviteEmail");
  // The address reaches the service as sent; the service normalises it.
  assert.deepEqual(input.input, { email: " Ivy@Example.test " });
  assert.equal(input.actor.id, actors.admin.id);
  const cancelled = await call(
    port,
    `/api/v1/admin/email-invitations/${SUBJECT}`,
    { method: "DELETE", headers: unsafeHeaders("admin") },
  );
  assert.equal(cancelled.status, 200, cancelled.body);
  assert.equal(
    stub.calls.find(([name]) => name === "cancelEmailInvitation")[1]
      .invitationId,
    SUBJECT,
  );
  // A second open invitation for the address: the store's conflict is 409.
  stub.admin.inviteEmail = async () => {
    throw new StoreError("conflict");
  };
  const again = await serve(t, dependencies(stub));
  expectError(
    await call(again, "/api/v1/admin/email-invitations", {
      method: "POST",
      headers: unsafeHeaders("admin", body.headers),
      body: body.body,
    }),
    409,
    "conflict",
  );
  // Not a personal sign-in deployment: the services have no such methods.
  for (const name of [
    "listEmailInvitations",
    "inviteEmail",
    "cancelEmailInvitation",
  ])
    delete stub.admin[name];
  const entra = await serve(t, dependencies(stub));
  expectError(
    await call(entra, "/api/v1/admin/email-invitations", {
      headers: headersFor("admin"),
    }),
    503,
    "service-unavailable",
  );
});

// A route whose services are absent on this deployment (the DG-397 email
// invitations on an Entra deployment) answers like every other route to a
// non-administrator: 404 after the gate, never a 503 that would tell them
// which sign-in is configured. An administrator still gets the 503.
test("a non-administrator gets 404 on a route whose services this deployment lacks; an administrator gets 503", async (t) => {
  const stub = services();
  for (const name of [
    "listEmailInvitations",
    "inviteEmail",
    "cancelEmailInvitation",
  ])
    delete stub.admin[name];
  const entra = await serve(t, dependencies(stub));
  const body = json({ email: "ivy@example.test" });
  const routes = [
    { path: "/api/v1/admin/email-invitations" },
    {
      path: "/api/v1/admin/email-invitations",
      method: "POST",
      unsafe: true,
      body,
    },
    {
      path: `/api/v1/admin/email-invitations/${SUBJECT}`,
      method: "DELETE",
      unsafe: true,
    },
  ];
  for (const r of routes) {
    const request = (who) =>
      call(entra, r.path, {
        method: r.method ?? "GET",
        headers: r.unsafe
          ? unsafeHeaders(who, r.body?.headers)
          : headersFor(who),
        body: r.body?.body,
      });
    const label = `${r.method ?? "GET"} ${r.path}`;
    const employee = await request("employee");
    assert.equal(employee.status, 404, `${label}: ${employee.body}`);
    assert.equal(employee.json.code, "not-found", label);
    expectError(await request("admin"), 503, "service-unavailable");
  }
  assert.deepEqual(
    [...new Set(stub.calls.map(([name]) => name))],
    ["gate"],
    "only the gate ran",
  );
});

// DG-399 B2 (contract 1.48.0): single sign-on without Google sign-in takes no email invitation.
// The services refuse it with their own code (managed-administration.test.mjs); the route answers
// a plain 409 with that stable code, and the administrator gate still answers anyone else 404.
test("DG-399 B2 email invitations under single sign-on: the services' refusal is 409 email-invitations-off; a non-administrator still gets 404", async (t) => {
  const stub = services();
  stub.admin.inviteEmail = async () => {
    throw new StoreError("email-invitations-off");
  };
  const port = await serve(t, dependencies(stub));
  const body = json({ email: "ivy@example.test" });
  const refused = await call(port, "/api/v1/admin/email-invitations", {
    method: "POST",
    headers: unsafeHeaders("admin", body.headers),
    body: body.body,
  });
  expectError(refused, 409, "email-invitations-off");
  assert.match(refused.json.error, /single sign-on/);
  assert.equal(refused.body.includes("ivy@example.test"), false);
  expectError(
    await call(port, "/api/v1/admin/email-invitations", {
      method: "POST",
      headers: unsafeHeaders("employee", body.headers),
      body: body.body,
    }),
    404,
    "not-found",
  );
});

test("DG-382 render service status: the administrator's read, never a URL, token or upstream text", async (t) => {
  const stub = services();
  const read =
    (headers = headersFor("admin")) =>
    (port) =>
      call(port, "/api/v1/admin/render-service", { headers });
  // No render status composed: the deployment has no render service.
  const bare = await serve(t, dependencies(stub));
  const none = await read()(bare);
  assert.equal(none.status, 200);
  assert.equal(none.headers["cache-control"], "no-store");
  assert.deepEqual(none.json, {
    configured: false,
    state: "not-configured",
    reachable: null,
    reason: "not-configured",
  });
  const answers = [
    { configured: true, state: "configured", reachable: true },
    {
      configured: true,
      state: "configured",
      reachable: false,
      reason: "unreachable",
      // Anything else the status module might carry never reaches the answer.
      url: "https://render.internal.example:8443",
      token: "secret-token-value",
      message: "connect ECONNREFUSED 10.0.0.7:8443",
    },
    {
      configured: false,
      state: "config-invalid",
      reachable: null,
      reason: "config-invalid",
    },
  ];
  for (const answer of answers) {
    const signals = [];
    const port = await serve(
      t,
      dependencies(stub, {
        renderStatus: {
          read: async ({ signal } = {}) => {
            signals.push(signal);
            return answer;
          },
        },
      }),
    );
    const response = await read()(port);
    assert.equal(response.status, 200);
    const { configured, state, reachable, reason } = answer;
    assert.deepEqual(response.json, {
      configured,
      state,
      reachable,
      ...(reason ? { reason } : {}),
    });
    assert.doesNotMatch(
      response.body,
      /render\.internal|secret-token|ECONNREFUSED|10\.0\.0\.7/,
    );
    assert.equal(signals.length, 1);
  }
  // A status read that throws is a service that could not be reached, never a 500 with its text.
  const failing = await serve(
    t,
    dependencies(stub, {
      renderStatus: {
        read: async () => {
          throw new Error("https://render.internal.example token=secret");
        },
      },
    }),
  );
  const thrown = await read()(failing);
  assert.equal(thrown.status, 200);
  assert.deepEqual(thrown.json, {
    configured: true,
    state: "configured",
    reachable: false,
    reason: "unreachable",
  });
  // The read is decided as admin.render-service.read, once per request, after the gate.
  const names = stub.calls.map(([name]) => name);
  assert.equal(
    names.filter((n) => n === "authorizeRenderServiceRead").length,
    5,
  );
  // A query is refused after the gate.
  expectError(
    await call(bare, "/api/v1/admin/render-service?probe=1", {
      headers: headersFor("admin"),
    }),
    400,
    "invalid-request",
  );
});

// DG-399 D7a: the single sign-on settings routes. The test start answers
// the authorization address only (the binding secret travels in the
// cookie, never the body), sets the binding cookie only when a test
// started, and a service refusal keeps its status, code and sentence.
test("the sign-in test answers only the authorization address, with the binding cookie; refusals keep their status, code and message", async (t) => {
  const stub = services();
  const port = await serve(t, dependencies(stub));
  const start = requests.find((r) => r.path === "/api/v1/admin/sign-in/test");
  const put = requests.find(
    (r) => r.path === "/api/v1/admin/sign-in" && r.method === "PUT",
  );
  const cookie = (sameSite) =>
    new RegExp(
      `^__Host-atlas_sign_in_probe=[A-Za-z0-9_-]{43}; Path=/; Max-Age=900; Secure; HttpOnly; SameSite=${sameSite}$`,
    );
  const binding = "b".repeat(43);
  const oidc = await send(port, "admin", start);
  assert.equal(oidc.status, 200, oidc.body);
  assert.deepEqual(oidc.json, {
    authorizationUrl: "https://idp.example.test/authorize",
  });
  assert.ok(!oidc.body.includes(binding));
  assert.equal(oidc.headers["set-cookie"].length, 1);
  assert.match(oidc.headers["set-cookie"][0], cookie("Lax"));
  assert.ok(oidc.headers["set-cookie"][0].includes(binding));
  stub.signIn.beginTest = async () => ({
    authorizationUrl: "https://idp.example.test/saml",
    binding: "c".repeat(43),
    saml: true,
  });
  const saml = await send(port, "admin", start);
  assert.equal(saml.status, 200, saml.body);
  assert.deepEqual(saml.json, {
    authorizationUrl: "https://idp.example.test/saml",
  });
  assert.match(saml.headers["set-cookie"][0], cookie("None"));
  const failed = {
    kind: "failure",
    message: "The provider cannot be reached.",
  };
  stub.signIn.beginTest = async () => ({ result: failed });
  const unreachable = await send(port, "admin", start);
  assert.equal(unreachable.status, 200, unreachable.body);
  assert.deepEqual(unreachable.json, { result: failed });
  assert.equal(unreachable.headers["set-cookie"], undefined);
  for (const [status, code, message] of [
    [
      422,
      "validation-failed",
      "The issuer is set by ATLAS_AUTH_SSO_ISSUER; change it there.",
    ],
    [
      409,
      "sso-not-configured",
      "This deployment does not sign people in with enterprise single sign-on.",
    ],
  ]) {
    stub.signIn.save = async () => {
      throw new SignInSettingsError(status, code, message);
    };
    const refused = await send(port, "admin", put);
    expectError(refused, status, code);
    assert.equal(refused.json.error, message);
  }
});
