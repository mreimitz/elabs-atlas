import { randomUUID } from "node:crypto";
import { json, logSafely } from "../http.mjs";
import {
  EMAIL_INVITATIONS_OFF,
  validateAdministrationModel,
} from "../admin-services.mjs";
import { defineRoutes } from "./table.mjs";
import {
  TransportError,
  clearedSessionCookies,
  managedCookies,
  publicError,
  singleHeader,
} from "./transport.mjs";
import {
  UUID,
  conflict,
  invalid,
  optionalKey,
  paginate,
  parseQuery,
  queryValue,
  idempotencyError,
  writeError,
} from "./domain.mjs";
import { readJsonBody, requireJsonContentType } from "./body.mjs";
import { PRINCIPAL_SEARCH } from "../principal-search.mjs";
import { RENDER_UNAVAILABLE_REASONS } from "../render-reasons.mjs";
import { signInProbeCookie } from "../sign-in-settings.mjs";
import { TableRowsError } from "../table-rows.mjs";
import { tableRowsError } from "./table-rows.mjs";

/**
 * Administration over HTTP (owner decisions 2026-10-04; DG-72, DG-73): the
 * administration operations of schema/managed-api.v1.json
 * (docs/managed-platform-contract.md, "Administration"), plus the contract
 * operation `recoverOwnership`.
 *
 * Mounted: `routes/index.mjs` includes `adminRoutes`, and composition sets
 * `dependencies.admin = adminAdapter({adminServices, folderServices,
 * pagination, tenantId})` with the same administrator group seam passed to
 * the admin, folder and read services.
 *
 * Nothing here evaluates policy. Order for every route: session cookie (401),
 * services present (503), for unsafe methods exact Origin plus the
 * session-bound `X-CSRF-Token` (403 `csrf-invalid`), identity recheck (401 /
 * 503), then the administrator gate: a non-administrator gets 404
 * `not-found` for every administration request, decided before any path
 * parameter, query, header or body is examined, and identical to the answer
 * an administrator gets for an unknown person. Then the route's own service
 * methods (503 when this deployment lacks them, such as the email
 * invitations without personal sign-in, DG-397). Then canonical UUID path
 * parameters, strict query, `Idempotency-Key` refused, `If-Match` rules,
 * JSON body, and the service, which decides again in its own transaction.
 */
export const ADMIN_BODY_BYTES = Object.freeze({
  // {"reason": ≤500 code points}, fully \u-escaped at most ~3 KiB.
  suspension: 8 * 1024,
  // {"granted": true|false}
  administrator: 1024,
  // RecoveryRequest: reason and ticket up to 4,096 characters each.
  recovery: 64 * 1024,
  // InvitationRequest: {"person":{type,tenantId,objectId}}.
  invitation: 1024,
  // DG-198 BulkSuspensionRequest: the reason plus 50 {subjectId, etag}
  // entries (~100 bytes each, at most ~600 fully \u-escaped).
  bulkSuspension: 64 * 1024,
  // DG-198 BulkSignOutRequest: 50 subject IDs.
  bulkSignOut: 16 * 1024,
  // DG-325 DesignDefaultRequest: {"kind": …, "name": ≤64 characters}.
  designDefault: 1024,
  // DG-397 B3 EmailInvitationRequest: {"email": ≤254 characters}, fully
  // \u-escaped at most ~1.6 KiB.
  emailInvitation: 2 * 1024,
  // DG-399 D7a SignInSettingsRequest: the single sign-on fields, a SAML
  // certificate among them; the setup sign-in routes' bound.
  signInSettings: 16 * 1024,
  // DG-400 S1 CreateProvisioningTokenRequest: {"name": ≤64 characters,
  // "expiresInDays": ≤730}.
  provisioningToken: 1024,
  // DG-615 (milestone 4) {"dryRun": true}.
  answers: 1024,
});
/**
 * DG-130 invitation and DG-198 bulk methods, present when the admin services
 * provide them; absent ones make their routes answer 503.
 */
const OPTIONAL_METHODS = Object.freeze([
  "searchDirectory",
  "invite",
  "cancelInvitation",
  // Owner decision 2026-10-11: delegated Mail.Send from the admin's mailbox.
  "sendInvitationEmail",
  // DG-198 bulk actions (owner decision 2026-10-24).
  "bulkSuspend",
  "bulkSignOut",
  // DG-382: the render service status read's administration decision.
  "authorizeRenderServiceRead",
  // DG-397 B3: invitations by email address, only on a personal sign-in
  // (better-auth) deployment.
  "listEmailInvitations",
  "inviteEmail",
  "cancelEmailInvitation",
  // DG-499: the audit record export.
  "listAudit",
]);

const ADAPTER_METHODS = Object.freeze([
  "gate",
  "listUsers",
  "getUser",
  "suspend",
  "unsuspend",
  "signOut",
  "setAdministrator",
  "listOrphanedFolders",
  "recoverOwnership",
]);

/**
 * Transport-facing administration adapter.
 *
 * - `adminServices`: `createAdminServices(...)`.
 * - `folderServices`: `createFolderServices(...)` (orphan listing and the
 *   existing orphan-owner recovery), built with the same administrator
 *   group seam.
 * - `pagination`, `tenantId`: the read adapter's public cursor pagination.
 * - `starterContentServices` (optional): `createStarterContentServices(...)`
 *   (DG-109 step 2b); without it the starter content routes answer 503.
 * - `provisioningTokenServices` (optional):
 *   `createProvisioningTokenServices(...)` (DG-400 S1); without it the
 *   provisioning token routes answer 404, as if they did not exist.
 * - `answerServices` (optional): the table row services' `userAnswers` and
 *   `eraseUserAnswers` (DG-615, milestone 4); without them the person's
 *   answer routes answer an administrator 503.
 */
export function adminAdapter({
  adminServices,
  folderServices,
  pagination,
  tenantId,
  starterContentServices,
  designDefaultServices,
  signInSettingsServices,
  provisioningTokenServices,
  answerServices,
} = {}) {
  if (
    ![
      "gate",
      "listUsers",
      "getUser",
      "suspend",
      "unsuspend",
      "signOut",
      "setAdministrator",
    ].every((name) => typeof adminServices?.[name] === "function") ||
    typeof folderServices?.listOrphanedFolders !== "function" ||
    typeof folderServices?.reassignOrphanOwner !== "function" ||
    typeof pagination?.begin !== "function" ||
    typeof pagination?.page !== "function" ||
    typeof tenantId !== "string" ||
    !tenantId ||
    (starterContentServices !== undefined &&
      (typeof starterContentServices?.status !== "function" ||
        typeof starterContentServices?.batch !== "function")) ||
    (designDefaultServices !== undefined &&
      typeof designDefaultServices?.setDefault !== "function") ||
    (signInSettingsServices !== undefined &&
      !["read", "beginTest", "save"].every(
        (name) => typeof signInSettingsServices?.[name] === "function",
      )) ||
    (provisioningTokenServices !== undefined &&
      !["list", "create", "revoke"].every(
        (name) => typeof provisioningTokenServices?.[name] === "function",
      )) ||
    (answerServices !== undefined &&
      !["userAnswers", "eraseUserAnswers"].every(
        (name) => typeof answerServices?.[name] === "function",
      ))
  )
    throw new Error("Invalid managed administration adapter configuration.");
  return Object.freeze({
    tenantId,
    pagination,
    gate: ({ actor }) => adminServices.gate({ actor }),
    listUsers: ({ actor, status, position, limit }) =>
      adminServices.listUsers({ actor, status, position, limit }),
    getUser: ({ actor, subjectId }) =>
      adminServices.getUser({ actor, subjectId }),
    suspend: ({ actor, subjectId, input, ifMatch, requestId }) =>
      adminServices.suspend({ actor, subjectId, input, ifMatch, requestId }),
    unsuspend: ({ actor, subjectId, ifMatch, requestId }) =>
      adminServices.unsuspend({ actor, subjectId, ifMatch, requestId }),
    signOut: ({ actor, subjectId, requestId }) =>
      adminServices.signOut({ actor, subjectId, requestId }),
    setAdministrator: ({ actor, subjectId, input, ifMatch, requestId }) =>
      adminServices.setAdministrator({
        actor,
        subjectId,
        input,
        ifMatch,
        requestId,
      }),
    listOrphanedFolders: ({ actor, position, limit }) =>
      folderServices.listOrphanedFolders({ actor, position, limit }),
    recoverOwnership: ({ actor, folderId, input, ifMatch, requestId }) =>
      folderServices.reassignOrphanOwner({
        actor,
        folderId,
        input,
        ifMatch,
        requestId,
      }),
    // DG-130: absent methods make their routes answer 503.
    ...Object.fromEntries(
      OPTIONAL_METHODS.filter(
        (name) => typeof adminServices[name] === "function",
      ).map((name) => [name, (input) => adminServices[name](input)]),
    ),
    ...(starterContentServices
      ? {
          starterContent: ({ actor }) =>
            starterContentServices.status({ actor }),
          // One batch of the run within this request; `more` when starters are left.
          addStarterContent: ({ actor, requestId }) =>
            starterContentServices.batch({ actor, requestId }),
        }
      : {}),
    // DG-325: absent, the design default route answers 503.
    ...(designDefaultServices
      ? {
          setDesignDefault: ({ actor, input, requestId }) =>
            designDefaultServices.setDefault({ actor, input, requestId }),
        }
      : {}),
    // DG-399 D7a: absent, the sign-in settings routes answer 503.
    ...(signInSettingsServices
      ? {
          getSignInSettings: ({ actor }) =>
            signInSettingsServices.read({ actor }),
          startSignInSettingsTest: ({ actor, input }) =>
            signInSettingsServices.beginTest({ actor, input }),
          putSignInSettings: ({ actor, input, requestId }) =>
            signInSettingsServices.save({ actor, input, requestId }),
        }
      : {}),
    // DG-400 S1: absent (SCIM provisioning off), the provisioning token
    // routes answer 404.
    ...(provisioningTokenServices
      ? {
          listProvisioningTokens: ({ actor }) =>
            provisioningTokenServices.list({ actor }),
          createProvisioningToken: ({ actor, input, requestId }) =>
            provisioningTokenServices.create({ actor, input, requestId }),
          revokeProvisioningToken: ({ actor, tokenId, requestId }) =>
            provisioningTokenServices.revoke({ actor, tokenId, requestId }),
        }
      : {}),
    // DG-615 (milestone 4): absent, the person's answer routes answer 503.
    ...(answerServices
      ? {
          userAnswers: ({ actor, subjectId }) =>
            answerServices.userAnswers({ actor, subjectId }),
          eraseUserAnswers: ({ actor, subjectId, dryRun, requestId }) =>
            answerServices.eraseUserAnswers({
              actor,
              subjectId,
              dryRun,
              requestId,
            }),
        }
      : {}),
  });
}

const anonymous = () =>
  new TransportError(
    401,
    "authentication-required",
    "Authentication is required.",
  );
const unavailable = () =>
  new TransportError(
    503,
    "service-unavailable",
    "Managed services are unavailable.",
  );

/**
 * Command failures as for other commands (`writeError`): 404 unknown or
 * not an administrator, 409 a refused administration rule or concurrent
 * change, 412/428 If-Match, 400 invalid input. A refused administration
 * rule is 409, never 403: the service's `forbidden` (recovery's
 * self-assignment) maps to 409 like the other rules (self-suspension,
 * self-grant, last administrator). 403 remains only for `csrf-invalid`, a
 * wrong Origin or X-CSRF-Token on an unsafe route, refused by `adminRoute`
 * before any service runs, and for `consent-required` from the invitation
 * email (owner decision 2026-10-11): Microsoft has not allowed Atlas to send
 * email for this administrator, who must sign in again with
 * `/api/auth/login?consent=mail`.
 */
export function adminError(error) {
  if (error?.name === "StoreError" && error.code === "forbidden")
    return conflict();
  // DG-399 D7a: a sign-in settings refusal carries its status, code and
  // plain sentence (sign-in-settings.mjs).
  if (error?.name === "SignInSettingsError")
    return new TransportError(error.status, error.code, error.message);
  // DG-399 B2 (contract 1.48.0): single sign-on without Google sign-in
  // takes no email invitation; its own code, so the page can say why.
  if (error?.name === "StoreError" && error.code === EMAIL_INVITATIONS_OFF)
    return new TransportError(
      409,
      EMAIL_INVITATIONS_OFF,
      "This deployment admits people through single sign-on: directory groups decide access, and it takes no email invitation.",
    );
  return writeError(error);
}

/** `adminError` plus the Idempotency-Key refusals (DG-504): HTTP only. */
function keyedAdminError(error) {
  return idempotencyError(error) ?? adminError(error);
}

function adminRoute(
  {
    unsafe = false,
    ifMatch = "forbidden",
    body = false,
    status = 200,
    query = {},
    methods = [],
    // What a deployment without the route's methods answers: 503, or
    // "not-found" (404, as if the route did not exist; DG-400 S1).
    absent = "unavailable",
    idempotency = "forbidden",
  },
  run,
) {
  const mapError = idempotency === "optional" ? keyedAdminError : adminError;
  if (!["required", "forbidden"].includes(ifMatch))
    throw new Error("Invalid administration precondition mode.");
  if (!["optional", "forbidden"].includes(idempotency))
    throw new Error("Invalid administration idempotency mode.");
  if (!["unavailable", "not-found"].includes(absent))
    throw new Error("Invalid administration absent-method mode.");
  return async ({
    req,
    res,
    params = {},
    dependencies,
    requestId,
    bodyLimit,
    logger,
  }) => {
    const cookies = managedCookies(req);
    if (!cookies.session) throw anonymous();
    const identity = dependencies?.identity,
      admin = dependencies?.admin;
    if (
      typeof identity?.authenticate !== "function" ||
      (unsafe && typeof identity?.authenticateUnsafe !== "function") ||
      !admin ||
      ADAPTER_METHODS.some((name) => typeof admin[name] !== "function") ||
      (body && !Number.isSafeInteger(bodyLimit))
    )
      throw unavailable();
    try {
      const actor = unsafe
        ? await identity.authenticateUnsafe({
            origin: singleHeader(req, "origin"),
            sessionToken: cookies.session,
            csrfToken: singleHeader(req, "x-csrf-token"),
          })
        : await identity.authenticate({ sessionToken: cookies.session });
      await admin.gate({ actor });
      // A route's own methods are checked after the gate: one this
      // deployment lacks (DG-397's email invitations under Entra) answers a
      // non-administrator 404 like every route, an administrator 503.
      // DG-400 S1: a route declared `absent: "not-found"` answers 404
      // instead, before any parameter or body is read.
      if (methods.some((name) => typeof admin[name] !== "function"))
        throw absent === "not-found"
          ? writeError({ name: "StoreError", code: "not-found" })
          : unavailable();
      for (const value of Object.values(params))
        if (!UUID.test(value)) throw invalid();
      const parsed = parseQuery(req.url, query);
      let precondition, input, idempotencyKey;
      if (unsafe) {
        // DG-504: refused, except where declared optional.
        idempotencyKey = optionalKey(req, idempotency);
        precondition = singleHeader(req, "if-match");
        if (ifMatch === "forbidden" && precondition !== undefined)
          throw invalid();
        if (ifMatch === "required" && precondition === undefined)
          throw writeError({
            name: "StoreError",
            code: "precondition-required",
          });
        if (body) {
          requireJsonContentType(req);
          input = await readJsonBody(req, bodyLimit);
        }
      }
      // Audit request IDs are server-generated, never the client's.
      const auditRequestId = unsafe ? randomUUID() : undefined;
      const result = await run({
        actor,
        params,
        query: parsed,
        input,
        ifMatch: precondition,
        requestId: auditRequestId,
        admin,
        dependencies,
        ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
      });
      if (unsafe && logger)
        logSafely(logger, {
          event: "command-audited",
          requestId,
          auditRequestId,
        });
      if (result.etag) res.setHeader("ETag", result.etag);
      // DG-399 D7a: the started test sign-in's binding cookie.
      if (result.cookie) res.setHeader("Set-Cookie", result.cookie);
      const answered = result.status ?? status;
      // DG-400 S1: 204 carries no body.
      if (answered === 204) {
        res.writeHead(204);
        res.end();
      } else json(req, res, answered, result.body);
    } catch (error) {
      const mapped = mapError(error);
      // As everywhere: clear cookies only after a definitive 401.
      if (publicError(mapped).status === 401)
        res.setHeader("Set-Cookie", clearedSessionCookies());
      throw mapped;
    }
  };
}

/**
 * GET /api/v1/admin/users?cursor&limit&status → AdminUserPage. `status`
 * `invited` (DG-198) lists pending invitations: an active invitation, not
 * suspended, never signed in.
 */
const listUsers = adminRoute(
  {
    query: {
      cursor: queryValue.cursor,
      limit: queryValue.limit,
      status: queryValue.oneOf("active", "suspended", "invited", "all"),
    },
  },
  async ({ actor, query, admin }) => {
    const filters = { status: query.status ?? "all" };
    return {
      body: validateAdministrationModel(
        "AdminUserPage",
        await paginate({
          actor,
          reads: admin,
          purpose: "admin.users.list",
          filters,
          query,
          list: ({ position, limit }) =>
            admin.listUsers({
              actor,
              status: filters.status,
              position,
              limit,
            }),
        }),
      ),
    };
  },
);

/** GET /api/v1/admin/users/{subjectId} → AdminUser + ETag. */
const getUser = adminRoute({}, async ({ actor, params, admin }) => {
  const { value, etag } = await admin.getUser({
    actor,
    subjectId: params.subjectId,
  });
  return { body: value, etag };
});

/**
 * DG-615 (milestone 4): the row store's refusals (`erasure-off` above all)
 * answer as the rows API answers them; the rest as every administration
 * route.
 */
async function answerCall(run) {
  try {
    return await run();
  } catch (error) {
    // The services answer the row store's error itself (never wrapped).
    throw error instanceof TableRowsError ? tableRowsError(error) : error;
  }
}

/**
 * GET /api/v1/admin/users/{subjectId}/answers → `{erasure, answers,
 * tables}` (DG-615, milestone 4): how many form answers the person holds in
 * this workspace, Trash included. Numbers only: never a table, a row or a
 * cell.
 */
const getUserAnswers = adminRoute(
  { methods: ["userAnswers"] },
  async ({ actor, params, admin }) => ({
    body: await answerCall(() =>
      admin.userAnswers({ actor, subjectId: params.subjectId }),
    ),
  }),
);

/**
 * POST /api/v1/admin/users/{subjectId}/answers/erase `{dryRun?}` (DG-615,
 * milestone 4): erases the person's form answers in this workspace, Trash
 * included, at most 2000 a request (`remaining`). Off: 409 `erasure-off`.
 */
const eraseUserAnswers = adminRoute(
  { unsafe: true, body: true, methods: ["eraseUserAnswers"] },
  async ({ actor, params, input, requestId, admin }) => {
    if (
      input === null ||
      typeof input !== "object" ||
      Array.isArray(input) ||
      Object.keys(input).some((key) => key !== "dryRun") ||
      (input.dryRun !== undefined && typeof input.dryRun !== "boolean")
    )
      throw invalid();
    return {
      body: await answerCall(() =>
        admin.eraseUserAnswers({
          actor,
          subjectId: params.subjectId,
          dryRun: input.dryRun === true,
          requestId,
        }),
      ),
    };
  },
);

/** POST /api/v1/admin/users/{subjectId}/suspension {reason} + If-Match. */
const suspend = adminRoute(
  { unsafe: true, ifMatch: "required", body: true },
  async ({ actor, params, input, ifMatch, requestId, admin }) => {
    const { value, etag } = await admin.suspend({
      actor,
      subjectId: params.subjectId,
      input,
      ifMatch,
      requestId,
    });
    return { body: value, etag };
  },
);

/** DELETE /api/v1/admin/users/{subjectId}/suspension + If-Match (no body). */
const unsuspend = adminRoute(
  { unsafe: true, ifMatch: "required" },
  async ({ actor, params, ifMatch, requestId, admin }) => {
    const { value, etag } = await admin.unsuspend({
      actor,
      subjectId: params.subjectId,
      ifMatch,
      requestId,
    });
    return { body: value, etag };
  },
);

/** POST /api/v1/admin/users/{subjectId}/sign-out (no body, no If-Match). */
const signOut = adminRoute(
  { unsafe: true },
  async ({ actor, params, requestId, admin }) => {
    const { value } = await admin.signOut({
      actor,
      subjectId: params.subjectId,
      requestId,
    });
    return { body: value };
  },
);

/** PUT /api/v1/admin/users/{subjectId}/administrator {granted} + If-Match. */
const setAdministrator = adminRoute(
  { unsafe: true, ifMatch: "required", body: true },
  async ({ actor, params, input, ifMatch, requestId, admin }) => {
    const { value, etag } = await admin.setAdministrator({
      actor,
      subjectId: params.subjectId,
      input,
      ifMatch,
      requestId,
    });
    return { body: value, etag };
  },
);

const directoryLimit = (value) => {
  if (!/^[1-9][0-9]?$/.test(value) || Number(value) > PRINCIPAL_SEARCH.maxLimit)
    throw invalid();
  return Number(value);
};
/**
 * GET /api/v1/admin/directory?query&limit → AdminDirectoryPage (DG-130):
 * enabled members of the tenant by name or mail. `query` is required and
 * trimmed to 2–100 code points; `limit` is 1–25 (default 10). One page, no
 * cursor. 429 `capacity-exceeded` under the people-search limit; 503 when
 * principal search is not enabled or the directory is unavailable.
 */
const searchDirectory = adminRoute(
  {
    methods: ["searchDirectory"],
    query: { query: (value) => value, limit: directoryLimit },
  },
  async ({ actor, query, admin }) => {
    if (query.query === undefined) throw invalid();
    const { value } = await admin.searchDirectory({
      actor,
      query: query.query,
      limit: query.limit ?? PRINCIPAL_SEARCH.defaultLimit,
    });
    return { body: validateAdministrationModel("AdminDirectoryPage", value) };
  },
);

/** POST /api/v1/admin/invitations {person} (no If-Match) → 201 AdminUser + ETag. */
const invite = adminRoute(
  { unsafe: true, body: true, status: 201, methods: ["invite"] },
  async ({ actor, input, requestId, admin }) => {
    const { value, etag } = await admin.invite({ actor, input, requestId });
    return { body: value, etag, status: 201 };
  },
);

/**
 * DG-397 B3: GET /api/v1/admin/email-invitations → EmailInvitationPage;
 * POST {email} (no If-Match) → 201 EmailInvitation; DELETE
 * /api/v1/admin/email-invitations/{invitationId} (no body, no If-Match) →
 * EmailInvitation. 503 without a personal sign-in deployment.
 */
const listEmailInvitations = adminRoute(
  { methods: ["listEmailInvitations"] },
  async ({ actor, admin }) => ({
    body: validateAdministrationModel(
      "EmailInvitationPage",
      await admin.listEmailInvitations({ actor }),
    ),
  }),
);
const inviteEmail = adminRoute(
  { unsafe: true, body: true, status: 201, methods: ["inviteEmail"] },
  async ({ actor, input, requestId, admin }) => {
    const { value } = await admin.inviteEmail({ actor, input, requestId });
    return { body: value, status: 201 };
  },
);
const cancelEmailInvitation = adminRoute(
  { unsafe: true, methods: ["cancelEmailInvitation"] },
  async ({ actor, params, requestId, admin }) => {
    const { value } = await admin.cancelEmailInvitation({
      actor,
      invitationId: params.invitationId,
      requestId,
    });
    return { body: value };
  },
);

/** DELETE /api/v1/admin/users/{subjectId}/invitation + If-Match (no body). */
const cancelInvitation = adminRoute(
  { unsafe: true, ifMatch: "required", methods: ["cancelInvitation"] },
  async ({ actor, params, ifMatch, requestId, admin }) => {
    const { value, etag } = await admin.cancelInvitation({
      actor,
      subjectId: params.subjectId,
      ifMatch,
      requestId,
    });
    return { body: value, etag };
  },
);

/**
 * POST /api/v1/admin/users/{subjectId}/invitation/email (no body, no
 * If-Match) → InvitationEmailResult. Owner decision 2026-10-11.
 */
const sendInvitationEmail = adminRoute(
  { unsafe: true, methods: ["sendInvitationEmail"], idempotency: "optional" },
  async ({ actor, params, requestId, admin, idempotencyKey }) => {
    const { value } = await admin.sendInvitationEmail({
      actor,
      subjectId: params.subjectId,
      requestId,
      ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
    });
    return { body: value };
  },
);

/**
 * POST /api/v1/admin/bulk/suspension {reason, people:[{subjectId, etag}]}
 * (no If-Match header: each person's ETag is in the body) →
 * BulkSuspensionResult (DG-198). All or nothing.
 */
const bulkSuspend = adminRoute(
  { unsafe: true, body: true, methods: ["bulkSuspend"] },
  async ({ actor, input, requestId, admin }) => ({
    body: (await admin.bulkSuspend({ actor, input, requestId })).value,
  }),
);

/**
 * POST /api/v1/admin/bulk/sign-out {people:[subjectId]} (no If-Match) →
 * BulkSignOutResult (DG-198). All or nothing.
 */
const bulkSignOut = adminRoute(
  { unsafe: true, body: true, methods: ["bulkSignOut"] },
  async ({ actor, input, requestId, admin }) => ({
    body: (await admin.bulkSignOut({ actor, input, requestId })).value,
  }),
);

/**
 * DG-499: GET /api/v1/admin/audit?from&to&action&actorId&cursor&limit →
 * AuditRecordPage, oldest first. `from` is required; `to` defaults to now
 * and is clamped to five minutes before now (the page's `to` says where the
 * export stops). `action` is a plain prefix (no wildcards). Every page writes
 * one `admin.audit.read` row with a server-generated request ID, though the
 * route is a read: an administrator reading the record leaves a trace in it.
 */
const listAudit = adminRoute(
  {
    methods: ["listAudit"],
    query: {
      from: (value) => value,
      to: (value) => value,
      action: (value) => value,
      actorId: queryValue.uuid,
      cursor: queryValue.cursor,
      limit: queryValue.limit,
    },
  },
  async ({ actor, query, admin }) => {
    if (query.from === undefined) throw invalid();
    const filters = {
      from: query.from,
      to: query.to ?? null,
      action: query.action ?? null,
      actorId: query.actorId ?? null,
    };
    const requestId = randomUUID();
    let to;
    const page = await paginate({
      actor,
      reads: admin,
      purpose: "admin.audit.read",
      filters,
      query,
      list: async ({ position, limit }) => {
        const result = await admin.listAudit({
          actor,
          from: filters.from,
          to: filters.to,
          actionPrefix: filters.action,
          actorId: filters.actorId,
          position,
          limit,
          requestId,
        });
        to = result.to;
        const { to: _to, ...rest } = result;
        return rest;
      },
    });
    return {
      body: validateAdministrationModel("AuditRecordPage", { ...page, to }),
    };
  },
);

/** GET /api/v1/admin/orphaned-folders?cursor&limit → OrphanedFolderPage. */
const listOrphanedFolders = adminRoute(
  { query: { cursor: queryValue.cursor, limit: queryValue.limit } },
  async ({ actor, query, admin }) => ({
    body: validateAdministrationModel(
      "OrphanedFolderPage",
      await paginate({
        actor,
        reads: admin,
        purpose: "admin.orphans.list",
        filters: {},
        query,
        list: ({ position, limit }) =>
          admin.listOrphanedFolders({ actor, position, limit }),
      }),
    ),
  }),
);

/**
 * POST /api/v1/recovery/{resourceId}/owner: contract `recoverOwnership`
 * (RecoveryRequest) under the folder If-Match from the orphaned-folder item.
 * 201 Recovery with the new folder ETag.
 */
const recoverOwnership = adminRoute(
  { unsafe: true, ifMatch: "required", body: true, status: 201 },
  async ({ actor, params, input, ifMatch, requestId, admin }) => {
    const { value, etag } = await admin.recoverOwnership({
      actor,
      folderId: params.resourceId,
      input,
      ifMatch,
      requestId,
    });
    return { body: value, etag };
  },
);

/**
 * GET /api/v1/admin/starter-content → StarterContent (DG-109 step 2b): whether
 * an administrator may add the starter content (`absent`), resume it
 * (`incomplete`), or nothing is left to do (`running`, `complete`).
 */
const getStarterContent = adminRoute(
  { methods: ["starterContent"] },
  async ({ actor, admin }) => ({ body: await admin.starterContent({ actor }) }),
);

/**
 * POST /api/v1/admin/starter-content (no body, no If-Match) → StarterContent:
 * claims the run (add, resume or takeover) as the calling administrator and
 * publishes one batch of starters within this request. Starters left: 202
 * `running` with its progress, and the caller sends the next request to
 * continue (nothing runs on the server in between). Otherwise 200 `complete`,
 * or `incomplete` when an item could not be published yet. A complete marker
 * answers 200 `complete` and changes nothing; a batch in progress, or a run
 * another administrator started whose lease has not ended, is 409 `conflict`.
 */
const addStarterContent = adminRoute(
  { unsafe: true, methods: ["addStarterContent"] },
  async ({ actor, requestId, admin }) => {
    const { more, view } = await admin.addStarterContent({
      actor,
      requestId,
    });
    return { body: view, status: more ? 202 : 200 };
  },
);

/**
 * PUT /api/v1/admin/design-defaults `{kind, name}` (no If-Match) →
 * DesignDefaults (DG-325): makes the published design of `kind` named `name`
 * the tenant's default of its kind. 404 for anyone but an administrator; 409
 * design-not-published when no published design of that kind in the Design area
 * has the name.
 */
const setDesignDefault = adminRoute(
  { unsafe: true, body: true, methods: ["setDesignDefault"] },
  async ({ actor, input, requestId, admin }) => ({
    body: await admin.setDesignDefault({ actor, input, requestId }),
  }),
);

/**
 * GET /api/v1/admin/sign-in → SignInSettings (DG-399 D7a): the enterprise
 * single sign-on settings as the administrator's page shows them (a secret
 * as "" plus secretSet; a field an environment key fixes with that key as
 * its source), whether they can be changed here, and the last test's
 * result.
 */
const getSignInSettings = adminRoute(
  { methods: ["getSignInSettings"] },
  async ({ actor, admin }) => ({
    body: await admin.getSignInSettings({ actor }),
  }),
);

/**
 * POST /api/v1/admin/sign-in/test `{sso}` → `{authorizationUrl}` plus the
 * `__Host-atlas_sign_in_probe` binding cookie, or `{result}` (a failure in
 * plain words). No If-Match.
 */
const startSignInSettingsTest = adminRoute(
  { unsafe: true, body: true, methods: ["startSignInSettingsTest"] },
  async ({ actor, input, admin }) => {
    const begun = await admin.startSignInSettingsTest({ actor, input });
    if (begun.result) return { body: { result: begun.result } };
    return {
      body: { authorizationUrl: begun.authorizationUrl },
      cookie: signInProbeCookie(begun.binding, begun.saml),
    };
  },
);

/**
 * PUT /api/v1/admin/sign-in `{sso}` → `{settings, restart, changed}`
 * (DG-399 D7a). No If-Match. A provider value change needs a passed test of
 * exactly those values; audited `admin.sign-in.update` with the changed
 * fields.
 */
const putSignInSettings = adminRoute(
  { unsafe: true, body: true, methods: ["putSignInSettings"] },
  async ({ actor, input, requestId, admin }) => ({
    body: await admin.putSignInSettings({ actor, input, requestId }),
  }),
);

/**
 * GET /api/v1/admin/provisioning-tokens → ProvisioningTokenList (DG-400
 * S1, operationId `listProvisioningTokens`): the active SCIM provisioning
 * tokens, newest first, never a secret. 404 for a non-administrator and on
 * a deployment without SCIM provisioning.
 */
const listProvisioningTokens = adminRoute(
  { methods: ["listProvisioningTokens"], absent: "not-found" },
  async ({ actor, admin }) => ({
    body: await admin.listProvisioningTokens({ actor }),
  }),
);

/**
 * POST /api/v1/admin/provisioning-tokens `{name, expiresInDays?}` → 201
 * CreatedProvisioningToken (DG-400 S1, operationId
 * `createProvisioningToken`): the secret is answered here once. 409 when
 * five tokens are active. Audited `admin.provisioning-token.create`.
 */
const createProvisioningToken = adminRoute(
  {
    unsafe: true,
    body: true,
    status: 201,
    methods: ["createProvisioningToken"],
    absent: "not-found",
  },
  async ({ actor, input, requestId, admin }) => ({
    body: await admin.createProvisioningToken({ actor, input, requestId }),
  }),
);

/**
 * DELETE /api/v1/admin/provisioning-tokens/{tokenId} → 204 (DG-400 S1,
 * operationId `revokeProvisioningToken`). 404 for an unknown or revoked
 * token. Audited `admin.provisioning-token.revoke`.
 */
const revokeProvisioningToken = adminRoute(
  {
    unsafe: true,
    status: 204,
    methods: ["revokeProvisioningToken"],
    absent: "not-found",
  },
  async ({ actor, params, requestId, admin }) => {
    await admin.revokeProvisioningToken({
      actor,
      tokenId: params.tokenId,
      requestId,
    });
    return {};
  },
);

/**
 * GET /api/v1/admin/render-service → RenderServiceStatus (DG-382): whether this deployment has
 * a render service and whether it answers, for Settings → About Atlas. Administrators only
 * (404 for anyone else, like every administration route); no query, no side effect beyond the
 * service's own health request (render-status.mjs, bounded by its 2 s timeout), after the
 * administration decision `admin.render-service.read`. The answer
 * names a state and a render-reasons.mjs reason, never a URL, host, token or upstream text.
 * Without a composed render status the deployment has none: `not-configured`.
 */
const NO_RENDER_SERVICE = Object.freeze({
  configured: false,
  state: "not-configured",
  reachable: null,
  reason: "not-configured",
});
const getRenderService = adminRoute(
  { methods: ["authorizeRenderServiceRead"] },
  async ({ actor, admin, dependencies }) => {
    await admin.authorizeRenderServiceRead({ actor });
    return { body: await renderServiceStatus(dependencies?.renderStatus) };
  },
);

/** The RenderServiceStatus body: only the four documented fields. */
async function renderServiceStatus(status) {
  if (typeof status?.read !== "function") return { ...NO_RENDER_SERVICE };
  let answer;
  try {
    answer = await status.read();
  } catch {
    // A status read that failed is a service that could not be reached; its text never leaves.
    return {
      configured: true,
      state: "configured",
      reachable: false,
      reason: "unreachable",
    };
  }
  // Only the four closed fields leave, whatever else the status carried.
  const { configured, state, reachable, reason } = answer ?? {};
  return {
    configured: configured === true,
    state: RENDER_STATES.includes(state) ? state : "not-configured",
    reachable: typeof reachable === "boolean" ? reachable : null,
    ...(STATUS_REASONS.includes(reason) ? { reason } : {}),
  };
}

// The schema's RenderServiceStatus reasons: a status read is never `cancelled`.
const STATUS_REASONS = RENDER_UNAVAILABLE_REASONS.filter(
  (r) => r !== "cancelled",
);
const RENDER_STATES = Object.freeze([
  "not-configured",
  "config-invalid",
  "keys-required",
  "configured",
]);

/** Administration routes (mounted in routes/index.mjs). */
export const adminRoutes = defineRoutes([
  {
    name: "admin-users-list",
    method: "GET",
    path: "/api/v1/admin/users",
    handler: listUsers,
  },
  {
    name: "admin-audit-list",
    method: "GET",
    path: "/api/v1/admin/audit",
    handler: listAudit,
  },
  {
    name: "admin-users-get",
    method: "GET",
    path: "/api/v1/admin/users/{subjectId}",
    handler: getUser,
  },
  {
    name: "admin-users-answers",
    method: "GET",
    path: "/api/v1/admin/users/{subjectId}/answers",
    handler: getUserAnswers,
  },
  {
    name: "admin-users-answers-erase",
    method: "POST",
    path: "/api/v1/admin/users/{subjectId}/answers/erase",
    maxBodyBytes: ADMIN_BODY_BYTES.answers,
    handler: eraseUserAnswers,
  },
  {
    name: "admin-users-suspend",
    method: "POST",
    path: "/api/v1/admin/users/{subjectId}/suspension",
    maxBodyBytes: ADMIN_BODY_BYTES.suspension,
    handler: suspend,
  },
  {
    name: "admin-users-unsuspend",
    method: "DELETE",
    path: "/api/v1/admin/users/{subjectId}/suspension",
    handler: unsuspend,
  },
  {
    name: "admin-users-sign-out",
    method: "POST",
    path: "/api/v1/admin/users/{subjectId}/sign-out",
    handler: signOut,
  },
  {
    name: "admin-users-administrator",
    method: "PUT",
    path: "/api/v1/admin/users/{subjectId}/administrator",
    maxBodyBytes: ADMIN_BODY_BYTES.administrator,
    handler: setAdministrator,
  },
  {
    name: "admin-directory-search",
    method: "GET",
    path: "/api/v1/admin/directory",
    handler: searchDirectory,
  },
  {
    name: "admin-invitations-create",
    method: "POST",
    path: "/api/v1/admin/invitations",
    maxBodyBytes: ADMIN_BODY_BYTES.invitation,
    handler: invite,
  },
  {
    name: "admin-email-invitations-list",
    method: "GET",
    path: "/api/v1/admin/email-invitations",
    handler: listEmailInvitations,
  },
  {
    name: "admin-email-invitations-create",
    method: "POST",
    path: "/api/v1/admin/email-invitations",
    maxBodyBytes: ADMIN_BODY_BYTES.emailInvitation,
    handler: inviteEmail,
  },
  {
    name: "admin-email-invitations-cancel",
    method: "DELETE",
    path: "/api/v1/admin/email-invitations/{invitationId}",
    handler: cancelEmailInvitation,
  },
  {
    name: "admin-users-uninvite",
    method: "DELETE",
    path: "/api/v1/admin/users/{subjectId}/invitation",
    handler: cancelInvitation,
  },
  {
    name: "admin-users-invitation-email",
    method: "POST",
    path: "/api/v1/admin/users/{subjectId}/invitation/email",
    handler: sendInvitationEmail,
  },
  {
    name: "admin-bulk-suspension",
    method: "POST",
    path: "/api/v1/admin/bulk/suspension",
    maxBodyBytes: ADMIN_BODY_BYTES.bulkSuspension,
    handler: bulkSuspend,
  },
  {
    name: "admin-bulk-sign-out",
    method: "POST",
    path: "/api/v1/admin/bulk/sign-out",
    maxBodyBytes: ADMIN_BODY_BYTES.bulkSignOut,
    handler: bulkSignOut,
  },
  {
    name: "admin-orphaned-folders-list",
    method: "GET",
    path: "/api/v1/admin/orphaned-folders",
    handler: listOrphanedFolders,
  },
  {
    name: "admin-starter-content-get",
    method: "GET",
    path: "/api/v1/admin/starter-content",
    handler: getStarterContent,
  },
  {
    name: "admin-starter-content-add",
    method: "POST",
    path: "/api/v1/admin/starter-content",
    handler: addStarterContent,
  },
  {
    name: "admin-render-service-get",
    method: "GET",
    path: "/api/v1/admin/render-service",
    handler: getRenderService,
  },
  {
    name: "admin-design-defaults-set",
    method: "PUT",
    path: "/api/v1/admin/design-defaults",
    maxBodyBytes: ADMIN_BODY_BYTES.designDefault,
    handler: setDesignDefault,
  },
  {
    name: "admin-sign-in-get",
    method: "GET",
    path: "/api/v1/admin/sign-in",
    handler: getSignInSettings,
  },
  {
    name: "admin-sign-in-test",
    method: "POST",
    path: "/api/v1/admin/sign-in/test",
    maxBodyBytes: ADMIN_BODY_BYTES.signInSettings,
    handler: startSignInSettingsTest,
  },
  {
    name: "admin-sign-in-put",
    method: "PUT",
    path: "/api/v1/admin/sign-in",
    maxBodyBytes: ADMIN_BODY_BYTES.signInSettings,
    handler: putSignInSettings,
  },
  {
    name: "admin-provisioning-tokens-list",
    method: "GET",
    path: "/api/v1/admin/provisioning-tokens",
    handler: listProvisioningTokens,
  },
  {
    name: "admin-provisioning-tokens-create",
    method: "POST",
    path: "/api/v1/admin/provisioning-tokens",
    maxBodyBytes: ADMIN_BODY_BYTES.provisioningToken,
    handler: createProvisioningToken,
  },
  {
    name: "admin-provisioning-tokens-revoke",
    method: "DELETE",
    path: "/api/v1/admin/provisioning-tokens/{tokenId}",
    handler: revokeProvisioningToken,
  },
  {
    name: "recovery-owner",
    method: "POST",
    path: "/api/v1/recovery/{resourceId}/owner",
    maxBodyBytes: ADMIN_BODY_BYTES.recovery,
    handler: recoverOwnership,
  },
]);
