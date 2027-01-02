import {
  DOCUMENTED_MCP_VERSION,
  assertApiVersion,
} from "./helpers/contract-versions.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { TABLE_LIMIT_DEFAULTS } from "../../server/managed/table-rows.mjs";
import {
  PIN_AREA_MESSAGE,
  PIN_LIMIT,
  PIN_LIMIT_MESSAGE,
  PIN_TYPES,
} from "../../server/managed/home-pins-services.mjs";
import { managedRoute } from "../../server/managed/routes/index.mjs";
import { betterAuthRoutes } from "../../server/managed/identity-port/better-auth.mjs";
import { adminRoutes } from "../../server/managed/routes/admin.mjs";
import { statsRoutes } from "../../server/managed/routes/stats.mjs";
import {
  FEEDBACK_BODY_BYTES,
  feedbackRoutes,
} from "../../server/managed/routes/feedback.mjs";
import { apiKeyRoutes } from "../../server/managed/routes/api-keys.mjs";
import {
  ANNOUNCEMENT_BODY_BYTES,
  announcementRoutes,
} from "../../server/managed/routes/announcements.mjs";
import { homeFeaturedRoutes } from "../../server/managed/routes/home-featured.mjs";
import { brandSettingsRoutes } from "../../server/managed/routes/brand-settings.mjs";
import { ANNOUNCEMENT_TEXT_MAX } from "../../server/managed/announcement-text.mjs";
import { ANNOUNCEMENT_SUBJECT_MAX } from "../../server/managed/atlas-email.mjs";
import { catalogRoutes } from "../../server/managed/routes/catalog.mjs";
import { profileRoutes } from "../../server/managed/routes/profile.mjs";
import {
  SIGN_IN_REFUSED,
  SIGN_IN_UNAVAILABLE,
} from "../../server/managed/routes/auth.mjs";
import { MCP_BODY_BYTES, MCP_PATH } from "../../server/managed/routes/mcp.mjs";
import {
  BLOCK_BODY_BYTES,
  BLOCK_DEFINITION_BODY_BYTES,
  BLOCK_SHOWN_PROBLEMS,
  BLOCK_SHOWN_WARNINGS,
} from "../../server/managed/routes/blocks.mjs";
import {
  BLOCK_KINDS,
  BLOCK_LIMITS,
} from "../../server/managed/block-kinds.mjs";
import {
  ADMINISTRATION_SCHEMAS,
  ADMIN_BULK_LIMIT,
  ADMIN_USER_STATUSES,
} from "../../server/managed/admin-services.mjs";
import {
  API_KEY_ACTIONS,
  API_KEY_SCHEMAS,
} from "../../server/managed/api-keys.mjs";
import {
  ADMINISTRATION_ACTIONS,
  POLICY_ACTIONS,
} from "../../server/managed/policy.mjs";
import { SCHEDULER_ACTIONS } from "../../server/managed/scheduler-trigger.mjs";
import { SCIM_ACTIONS } from "../../server/managed/identity-port/scim.mjs";
import { ASSET_KIND_IDS } from "../../server/managed/asset-kinds.mjs";
import {
  RECENT_ACTIONS,
  RECENT_DEFAULT_LIMIT,
  RECENT_EXCLUDED_KINDS,
  RECENT_MAX_LIMIT,
  requireRecentItem,
} from "../../server/managed/view-services.mjs";
import {
  NAME_MAX,
  SETUP_ACTIONS,
  SETUP_COOKIE,
  SETUP_PATH_PREFIX,
  SETUP_PROBE_COOKIE,
  SETUP_PROBE_SECONDS,
  SETUP_ROUTES,
  SETUP_SESSION_SECONDS,
  SHORT_NAME_MAX,
} from "../../server/managed/setup.mjs";
import {
  LEGACY_PROTOCOL_VERSIONS,
  MODERN_PROTOCOL_VERSIONS,
  SERVER_INFO,
} from "../../server/managed/mcp/protocol.mjs";
import { DEFAULT_RATE_LIMIT } from "../../server/managed/mcp/rate-limit.mjs";
import {
  MCP_ENVIRONMENT,
  PRINCIPAL_SEARCH_ENVIRONMENT,
} from "../../server/managed/config.mjs";
import { PRINCIPAL_SEARCH } from "../../server/managed/principal-search.mjs";
import { FOLDER_DELETE_AUDIT_ACTION } from "../../server/managed/folder-services.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { listPrompts } from "../../server/managed/mcp/prompts.mjs";
import {
  ALL_TOOL_GROUPS,
  DEFAULT_TOOL_GROUPS,
  TOOL_GROUPS,
  groupOf,
} from "../../server/managed/mcp/groups.mjs";
import { MCP_BUDGETS } from "../../server/managed/mcp/budgets.mjs";
import { facadeProblems } from "../../server/managed/mcp/facades.mjs";
import { IMAGE_DESCRIPTOR_TEXT_LIMITS } from "../../server/managed/image-descriptor.mjs";
import { LOCK_TIMING } from "../../server/managed/lock-services.mjs";
import {
  COMMENT_AUDIT_ACTIONS,
  COMMENT_LIMITS,
} from "../../server/managed/comment-services.mjs";
import { DOCUMENT_ANCHOR_LIMITS } from "../../server/managed/comment-anchors-document.mjs";
import { anchorKinds } from "../../server/managed/comment-anchors.mjs";
import "../../server/managed/comment-anchors-whiteboard.mjs";
import "../../server/managed/comment-anchors-table.mjs";
import "../../server/managed/comment-anchors-story.mjs";

const contract = JSON.parse(
  await readFile(
    new URL("../../schema/managed-api.v1.json", import.meta.url),
    "utf8",
  ),
);
const resolve = (value) =>
  value?.$ref
    ? value.$ref
        .slice(2)
        .split("/")
        .reduce(
          (node, key) =>
            node?.[key.replaceAll("~1", "/").replaceAll("~0", "~")],
          contract,
        )
    : value;
const operations = Object.entries(contract.paths).flatMap(([path, methods]) =>
  Object.entries(methods).map(([method, operation]) => ({
    path,
    method,
    ...operation,
  })),
);
const schemas = contract.components.schemas;
const actions = contract["x-authorization-actions"];
const inventory = contract["x-operation-inventory"];
/**
 * The JSON-Schema subset the request-shape fixtures use (`type` object, array, integer, number,
 * string or boolean; `properties`, `required`, `additionalProperties: false`, `enum`, `items`),
 * checked the way an MCP client's arguments are. It lived in the local MCP handler until
 * DG-113 removed it.
 * @returns {string | null} the first problem, or null
 */
function checkArgs(schema, value, at = "arguments") {
  const type = schema.type;
  if (type === "object") {
    if (!value || typeof value !== "object" || Array.isArray(value))
      return `${at} must be an object.`;
    for (const key of schema.required ?? []) {
      if (value[key] === undefined) return `${at}.${key} is required.`;
    }
    for (const [key, v] of Object.entries(value)) {
      const sub = schema.properties?.[key];
      if (!sub) {
        if (schema.additionalProperties === false)
          return `${at}.${key} is not a known argument.`;
        continue;
      }
      const problem = checkArgs(sub, v, `${at}.${key}`);
      if (problem) return problem;
    }
    return null;
  }
  if (type === "array") {
    if (!Array.isArray(value)) return `${at} must be an array.`;
    for (let i = 0; i < value.length; i++) {
      const problem = schema.items
        ? checkArgs(schema.items, value[i], `${at}[${i}]`)
        : null;
      if (problem) return problem;
    }
    return null;
  }
  if (type === "integer" && !Number.isInteger(value))
    return `${at} must be an integer.`;
  if (type === "number" && typeof value !== "number")
    return `${at} must be a number.`;
  if (type === "string" && typeof value !== "string")
    return `${at} must be a string.`;
  if (type === "boolean" && typeof value !== "boolean")
    return `${at} must be true or false.`;
  if (schema.enum && !schema.enum.includes(value)) {
    return `${at} must be one of ${schema.enum.map((e) => JSON.stringify(e)).join(", ")}.`;
  }
  return null;
}
/**
 * DG-110: the local component REST routes the hosted server serves through
 * these mounted /api/v1 operations instead of at the same local path
 * (docs/managed-platform-contract.md, Component lifecycle).
 */
const HOSTED_COMPONENT_ROUTES = {
  "GET /api/workspace/components/status": ["getComponentStatus"],
  "GET /api/workspace/components/matches": ["listComponentMatches"],
  "GET /api/workspace/components/replacements": [
    "previewComponentReplacements",
  ],
  "POST /api/workspace/components/create": ["createDocument"],
  "POST /api/workspace/components/link": ["linkComponentCatalog"],
  "POST /api/workspace/components/publish": [
    "submitProposal",
    "approveProposal",
  ],
  "POST /api/workspace/components/replace": ["replaceComponentOccurrences"],
};

function walk(value, visit) {
  if (!value || typeof value !== "object") return;
  visit(value);
  Object.values(value).forEach((child) => walk(child, visit));
}

test("managed OpenAPI references, operation IDs and path identities are complete", () => {
  assert.equal(contract.openapi, "3.1.0");
  assert.equal(
    contract.jsonSchemaDialect,
    "https://json-schema.org/draft/2020-12/schema",
  );
  walk(contract, (node) => {
    if (node.$ref) {
      assert.ok(
        node.$ref.startsWith("#/"),
        `Unreviewed external reference ${node.$ref}`,
      );
      assert.ok(resolve(node), `Unresolved ${node.$ref}`);
    }
    if (node.required && node.properties) {
      for (const name of node.required)
        assert.ok(name in node.properties, `Missing property ${name}`);
    }
  });
  assert.equal(
    new Set(operations.map((op) => op.operationId)).size,
    operations.length,
  );
  for (const op of operations) {
    const parameters = op.parameters.map(resolve);
    for (const [, name] of op.path.matchAll(/\{([^}]+)\}/g)) {
      const parameter = parameters.find(
        (item) => item.in === "path" && item.name === name,
      );
      assert.ok(parameter?.required, `${op.operationId}: required ${name}`);
      // DG-333: a skill is addressed by its name, bounded by a pattern; every other
      // path identity is a UUID.
      if (op.operationId === "downloadMcpSkill" && name === "skill") {
        assert.match(parameter.schema.pattern, /^\^\[a-z\]/);
        assert.ok(parameter.schema.maxLength > 0);
      } else if (
        ["getDesignSystem", "getDesignSystemExport"].includes(op.operationId) &&
        name === "system"
      ) {
        // DG-603: a design system is a theme package's document ID or base (DG-607: its
        // DESIGN.md export too).
        assert.equal(
          parameter.schema.pattern,
          "^(?:base|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$",
        );
        assert.equal(parameter.schema.maxLength, 36);
      } else if (
        ["sendTableImportPart", "putTableImportTransferPart"].includes(
          op.operationId,
        ) &&
        parameter.name === "number"
      ) {
        // DG-592: the parts of a file are counted from 1.
        assert.equal(parameter.schema.type, "integer");
        assert.equal(parameter.schema.minimum, 1);
        assert.ok(parameter.schema.maximum > 0);
      } else if (op.operationId === "putTableImportTransferPart") {
        // DG-592: the token of a link for one import's parts.
        assert.equal(parameter.name, "token");
        assert.equal(parameter.schema.pattern, "^[A-Za-z0-9_-]{43}$");
        assert.equal(parameter.schema.maxLength, 43);
      } else if (op.path.startsWith("/api/v1/design-transfers/")) {
        // DG-551: a link's token and a file's content hash, both fixed in form.
        assert.match(
          parameter.schema.pattern,
          /^\^(\[A-Za-z0-9_-\]\{43\}|\(bundle\|\[a-f0-9\]\{64\}\))\$$/,
        );
        assert.ok(parameter.schema.maxLength > 0);
      } else if (
        ["scimGetSchema", "scimGetResourceType"].includes(op.operationId)
      ) {
        // DG-400 S1: SCIM names a schema by its URN and a resource type by its name.
        assert.match(parameter.schema.pattern, /^\^/);
        assert.ok(parameter.schema.maxLength > 0);
      } else assert.equal(parameter.schema.format, "uuid");
    }
    assert.match(op["x-work-item"], /^DG-\d+$/);
    assert.ok(actions[op["x-authorization-action"]], op.operationId);
  }
});

/**
 * The /api operations that also accept a personal API key: exactly these, by operationId
 * the picture links of story verb render (DG-227, owner decision 2026-11-07) and chart verb
 * render (DG-560, owner decision 2026-12-07), the file of whiteboard verbs render and export
 * (DG-542, owner decision 2026-12-05), and a design draft's preview pictures (DG-552 V4,
 * owner decision 2026-12-18). No pattern or prefix.
 */
const TABLE_ROW_OPERATIONS = Object.freeze([
  "listTableRows",
  "queryTableRows",
  "addTableRows",
  "changeTableRows",
  "deleteTableRows",
]);
// DG-594: a row's changes and the restore take the rows API's credentials.
const TABLE_HISTORY_OPERATIONS = Object.freeze([
  "listTableRowChanges",
  "listTableChanges",
  "listDeletedTableRows",
  "restoreTable",
]);
// DG-585: the people search of a table's person cells takes them too.
const TABLE_PEOPLE_OPERATIONS = Object.freeze(["searchTablePeople"]);
const TABLE_OFFER_OPERATIONS = Object.freeze([
  "listTableOffers",
  "listTableLinkedFrom",
  "dismissTableOffer",
]);
// DG-588: what a table asks before it goes to Public, and what its reviewer sees.
const TABLE_PUBLISH_OPERATIONS = Object.freeze([
  "readTablePublishPlan",
  "readProposalTable",
]);
// DG-615 (slice S5): erasing rows takes the rows API's credentials.
const TABLE_ERASURE_OPERATIONS = Object.freeze(["eraseTableRows"]);
// Undeleting rows by id takes them too.
const TABLE_UNDELETE_OPERATIONS = Object.freeze(["undeleteTableRows"]);
// DG-590: answering a form takes the rows API's credentials.
const FORM_OPERATIONS = Object.freeze([
  "readFormToFill",
  "sendFormAnswer",
  "changeFormAnswer",
  "readFormTotals",
]);
// DG-615 (milestone 3): a person's own answers, read, exported and erased.
const TABLE_ANSWER_OPERATIONS = Object.freeze([
  "listMyAnswers",
  "exportMyAnswers",
  "eraseMyAnswers",
]);
// DG-615 (milestone 4): the administrator's counts and erase of one person's
// answers; session only, the admin routes' check.
const ADMIN_ANSWER_OPERATIONS = Object.freeze([
  "getAdminUserAnswers",
  "eraseAdminUserAnswers",
]);
// DG-593: the rows a chart that reads a table is drawn from, read under the
// rows API's credential rules.
const CHART_ROW_OPERATIONS = Object.freeze([
  "readChartRows",
  "readProposalChartRows",
]);
const PERSONAL_API_KEY_OPERATIONS = Object.freeze([
  ...CHART_ROW_OPERATIONS,
  "getStoryRenderImage",
  "getChartRenderImage",
  "getWhiteboardExport",
  "getDesignDraftPicture",
  "getDesignDraftPdf",
  // DG-584: the rows API of a table (contract section 6.2).
  ...TABLE_ROW_OPERATIONS,
  ...TABLE_HISTORY_OPERATIONS,
  ...TABLE_PEOPLE_OPERATIONS,
  ...TABLE_OFFER_OPERATIONS,
  ...TABLE_PUBLISH_OPERATIONS,
  ...TABLE_ERASURE_OPERATIONS,
  ...TABLE_UNDELETE_OPERATIONS,
  ...TABLE_ANSWER_OPERATIONS,
  ...FORM_OPERATIONS,
]);

/**
 * DG-397 (contract 1.25.0, Google sign-in 1.26.0, passkey 1.27.0, sign-in page 1.29.0; DG-399 single sign-on): the identity adapter's own
 * routes, mounted by the adapter (app.mjs, before managedRoute), never by the managed route table.
 * They come before any Atlas session, so they are public and their posts are
 * same-origin only (Origin) instead of the session CSRF token. The engine
 * endpoints may also answer the engine's own refusal (IdentityEngineError).
 * The passkey registration routes (DG-397 B1b) are the exception: the owner registers
 * while signed in, so they need the Atlas session, its CSRF token and the Origin.
 */
const IDENTITY_ADAPTER_PREFIX = "/api/identity/";
/**
 * DG-403 (contract 1.32.0, owner 2026-11-30): the external scheduler's
 * trigger, outside /api, for a platform timer, not a person. Its one
 * credential is the job token (schedulerJobToken); it takes no session,
 * CSRF token or Origin, and refuses any Cookie header. Exactly this one.
 */
const SCHEDULER_TRIGGER_OPERATIONS = Object.freeze(["runDueJobs"]);
/**
 * DG-401 (contract 1.40.0, owner 2026-11-30): the setup wizard before any
 * person exists. The token exchange is public (its one-time token is the
 * credential); the others need the setup session (setupSession); slice B
 * (contract 1.41.0) added the sign-in and mail tests and saves, slice C1
 * (contract 1.43.0) finishing setup. Writes
 * are same-origin (Origin) without a CSRF token: the setup cookie is
 * SameSite=Strict and no person's session is read. Every refusal is 404.
 */
const SETUP_TOKEN_OPERATIONS = Object.freeze(["exchangeSetupToken"]);
const SETUP_SESSION_OPERATIONS = Object.freeze([
  "getSetupState",
  "putSetupOrganization",
  "startSetupSignInTest",
  "putSetupSignIn",
  "testSetupMail",
  "putSetupMail",
  "completeSetup",
]);
// DG-551: the files of a theme package over a link. The token in the path is the
// only credential, so no session, key, CSRF token or Origin is named.
const DESIGN_LINK_OPERATIONS = Object.freeze([
  "putDesignTransferFile",
  "getDesignTransferFile",
]);
// DG-592: the parts of an Excel or CSV import over a link, on the same terms.
const IMPORT_LINK_OPERATIONS = Object.freeze(["putTableImportTransferPart"]);
const IDENTITY_ENGINE_OPERATIONS = Object.freeze([
  "betterAuthSignInEmail",
  "betterAuthSignOut",
  "betterAuthSignInSocial",
  "betterAuthCallbackGoogle",
  // DG-399: single sign-on over OIDC.
  "betterAuthSignInSso",
  "betterAuthCallbackSso",
  // DG-399 B1: single sign-on over SAML.
  "betterAuthSamlAcs",
  "betterAuthSamlMetadata",
  "betterAuthPasskeySignInOptions",
  "betterAuthPasskeySignIn",
]);
// DG-399 B1: the SAML assertion consumer service is the provider's cross-site
// POST, so it has no Origin rule; the engine's relay-state cookie, the consumed
// request ID and the signature bind it to the browser and the request instead.
const IDENTITY_CROSS_SITE_OPERATIONS = Object.freeze(["betterAuthSamlAcs"]);
const IDENTITY_SESSION_OPERATIONS = Object.freeze([
  "betterAuthPasskeyRegistrationOptions",
  "betterAuthPasskeyRegistration",
]);
/**
 * DG-400 S1 (contract 1.121.0, owner decision 2026-12-02): the SCIM 2.0 routes,
 * mounted by the identity adapter under its prefix but never public. Their one
 * credential is a provisioning token (scimProvisioningToken); they read no
 * session, take no CSRF token or Origin (the identity provider is a server, not
 * a browser) and refuse any Cookie header with 403.
 */
const SCIM_PATH_PREFIX = "/api/identity/better-auth/scim/v2/";
const SCIM_OPERATIONS = Object.freeze([
  "scimCreateUser",
  "scimListUsers",
  "scimGetUser",
  "scimReplaceUser",
  "scimPatchUser",
  "scimDeleteUser",
  "scimCreateGroup",
  "scimListGroups",
  "scimGetGroup",
  "scimReplaceGroup",
  "scimPatchGroup",
  "scimDeleteGroup",
  "scimGetServiceProviderConfig",
  "scimListSchemas",
  "scimGetSchema",
  "scimListResourceTypes",
  "scimGetResourceType",
]);
const ENGINE_OR_ATLAS_ERROR = {
  anyOf: [
    { $ref: "#/components/schemas/Error" },
    { $ref: "#/components/schemas/IdentityEngineError" },
  ],
};

test("every protected operation has identity, policy and CSRF boundaries", () => {
  for (const op of operations) {
    const isPublic =
      op.path.startsWith("/health/") ||
      op.path === "/api/version" ||
      ["/api/auth/login", "/api/auth/callback"].includes(op.path) ||
      (op.path.startsWith(IDENTITY_ADAPTER_PREFIX) &&
        !IDENTITY_SESSION_OPERATIONS.includes(op.operationId) &&
        !SCIM_OPERATIONS.includes(op.operationId));
    if (isPublic) assert.deepEqual(op.security, []);
    else if (SCIM_OPERATIONS.includes(op.operationId)) {
      assert.ok(op.path.startsWith(SCIM_PATH_PREFIX), op.operationId);
      assert.deepEqual(op.security, [{ scimProvisioningToken: [] }]);
      assert.ok(SCIM_ACTIONS.includes(op["x-authorization-action"]));
      assert.deepEqual(actions["scim.provision"].roles, []);
      assert.match(op["x-auth-protocol-exception"], /provisioning token/);
      for (const code of [401, 403, 404, 413, 429, 503])
        assert.ok(op.responses[code], `${op.operationId}: ${code}`);
    } else if (SCHEDULER_TRIGGER_OPERATIONS.includes(op.operationId)) {
      assert.equal(op.path, "/internal/jobs/run-due");
      assert.equal(op.method, "post");
      assert.deepEqual(op.security, [{ schedulerJobToken: [] }]);
      assert.ok(SCHEDULER_ACTIONS.includes(op["x-authorization-action"]));
      for (const code of [400, 401, 403, 404, 405, 503])
        assert.ok(op.responses[code], `${op.operationId}: ${code}`);
    } else if (op.path.startsWith(SETUP_PATH_PREFIX)) {
      assert.deepEqual(
        op.security,
        SETUP_TOKEN_OPERATIONS.includes(op.operationId)
          ? []
          : [{ setupSession: [] }],
        op.operationId,
      );
      assert.ok(SETUP_ACTIONS.includes(op["x-authorization-action"]));
      // One uniform refusal: never 401 or 403, which would tell state apart.
      for (const code of [404, 503])
        assert.ok(op.responses[code], `${op.operationId}: ${code}`);
      for (const code of [401, 403])
        assert.equal(
          op.responses[code],
          undefined,
          `${op.operationId}: ${code}`,
        );
    } else if (
      DESIGN_LINK_OPERATIONS.includes(op.operationId) ||
      IMPORT_LINK_OPERATIONS.includes(op.operationId)
    ) {
      assert.equal(
        op.path,
        IMPORT_LINK_OPERATIONS.includes(op.operationId)
          ? "/api/v1/table-import-transfers/{token}/{number}"
          : "/api/v1/design-transfers/{token}/{file}",
      );
      assert.deepEqual(op.security, [], op.operationId);
      assert.ok(actions[op["x-authorization-action"]], op.operationId);
      assert.match(op["x-auth-protocol-exception"], /only credential/);
      // One uniform refusal: never 401 or 403, which would tell links apart.
      for (const code of [404, 409, 503])
        assert.ok(op.responses[code], `${op.operationId}: ${code}`);
      for (const code of [401, 403])
        assert.equal(
          op.responses[code],
          undefined,
          `${op.operationId}: ${code}`,
        );
    } else {
      assert.deepEqual(
        op.security,
        PERSONAL_API_KEY_OPERATIONS.includes(op.operationId)
          ? [{ managedSession: [] }, { personalApiKey: [] }]
          : [{ managedSession: [] }],
        op.operationId,
      );
      assert.ok(actions[op["x-authorization-action"]], op.operationId);
      for (const code of [401, 403, 404, 503])
        assert.ok(op.responses[code], `${op.operationId}: ${code}`);
    }
    if (
      ["post", "put", "patch", "delete"].includes(op.method) &&
      op.path.startsWith(IDENTITY_ADAPTER_PREFIX)
    ) {
      const names = op.parameters
        .map(resolve)
        .filter((item) => item.in === "header" && item.required)
        .map((item) => item.name);
      assert.deepEqual(
        names,
        IDENTITY_SESSION_OPERATIONS.includes(op.operationId)
          ? ["X-CSRF-Token", "Origin"]
          : IDENTITY_CROSS_SITE_OPERATIONS.includes(op.operationId) ||
              SCIM_OPERATIONS.includes(op.operationId)
            ? []
            : ["Origin"],
        op.operationId,
      );
    } else if (op.path.startsWith(SETUP_PATH_PREFIX)) {
      // Same-origin by Origin only; no person's session, so no CSRF token.
      const names = op.parameters.map(resolve).map((item) => item.name);
      assert.deepEqual(
        names,
        op.method === "get" ? [] : ["Origin"],
        op.operationId,
      );
    } else if (SCHEDULER_TRIGGER_OPERATIONS.includes(op.operationId)) {
      // No session, so no CSRF token, Origin or any other parameter.
      assert.deepEqual(op.parameters, [], op.operationId);
      assert.equal(op.requestBody, undefined, op.operationId);
    } else if (
      DESIGN_LINK_OPERATIONS.includes(op.operationId) ||
      IMPORT_LINK_OPERATIONS.includes(op.operationId)
    ) {
      assert.deepEqual(
        op.parameters.map(resolve).map((item) => [item.in, item.name]),
        [
          ["path", "token"],
          [
            "path",
            IMPORT_LINK_OPERATIONS.includes(op.operationId) ? "number" : "file",
          ],
        ],
        op.operationId,
      );
    } else if (["post", "put", "patch", "delete"].includes(op.method)) {
      assert.ok(
        op.parameters
          .map(resolve)
          .some((item) => item.name === "X-CSRF-Token" && item.required),
        op.operationId,
      );
    }
    if (op.path.startsWith("/api/") && op.path !== "/api/version")
      assert.ok(
        ["implemented", "target-only"].includes(op["x-status"]),
        `${op.operationId}: x-status`,
      );
  }
  assert.equal(
    contract.components.securitySchemes.managedSession.name,
    "__Host-atlas_session",
  );
  assert.equal(schemas.Session.properties.version.const, 2);
  assert.equal(
    schemas.Session.properties.userAuthorizationEnforced.const,
    true,
  );
  assert.equal(resolve(schemas.Session.properties.subject).type, "object");
});

/**
 * DG-397 B2 (contract 1.29.0): the sign-in page's methods question, the error
 * finish as a redirect to the start page, the fixed {} sign-in answers and the
 * 403 of a passkey registration refused after verification.
 */
test("DG-397 B2 Better Auth answers are the shapes the server sends", () => {
  const byId = Object.fromEntries(operations.map((op) => [op.operationId, op]));
  const noStore = { type: "string", const: "no-store" };

  const methods = byId.betterAuthSignInMethods;
  assert.equal(methods.method, "get");
  assert.equal(methods.path, "/api/identity/better-auth/methods");
  assert.deepEqual(methods.security, []);
  assert.deepEqual(methods.parameters, []);
  assert.equal(methods.requestBody, undefined);
  // Review round 1: with another identity kind the path is no Atlas route
  // and the foundation answers 401 (managed-composition-routes.test.mjs);
  // nothing answers 404 there.
  assert.deepEqual(Object.keys(methods.responses).sort(), ["200", "401"]);
  assert.match(
    methods.description,
    /another kind .*401 authentication-required/,
  );
  assert.deepEqual(
    methods.responses[200].headers["Cache-Control"].schema,
    noStore,
  );
  const answer = methods.responses[200].content["application/json"].schema;
  assert.equal(answer.additionalProperties, false);
  // Since 1.36.0 (DG-398) the answer also names passwordReset, whether "Forgot password"
  // works on this deployment; since 1.48.0 (DG-399 B2) sso, whether single sign-on is configured
  // (since DG-399 D5 its protocol, "oidc" or "saml", or null); since 1.55.0 (DG-509) the
  // optional password, false when email and password are the owner's alone (an older answer
  // has none).
  assert.deepEqual(answer.required, [
    "google",
    "passkey",
    "passwordReset",
    "sso",
  ]);
  assert.deepEqual(Object.keys(answer.properties), [
    "google",
    "passkey",
    "password",
    "passwordReset",
    "sso",
  ]);
  for (const name of ["google", "passkey", "password", "passwordReset"])
    assert.equal(answer.properties[name].type, "boolean", name);
  assert.deepEqual(answer.properties.sso.type, ["string", "null"]);
  assert.deepEqual(answer.properties.sso.enum, ["oidc", "saml", null]);

  const error = byId.betterAuthError;
  assert.deepEqual(Object.keys(error.responses), ["303"]);
  assert.equal(error.responses[303].content, undefined);
  assert.deepEqual(error.responses[303].headers.Location.schema.enum, [
    "/#signin-method-taken",
    "/#signin-refused",
  ]);
  assert.deepEqual(
    error.responses[303].headers["Cache-Control"].schema,
    noStore,
  );
  assert.doesNotMatch(JSON.stringify(contract), /sign-in-method-taken/);

  for (const id of ["betterAuthSignInEmail", "betterAuthPasskeySignIn"])
    assert.deepEqual(
      byId[id].responses[200].content["application/json"].schema,
      {
        type: "object",
        description: "Exactly {}.",
        additionalProperties: false,
        maxProperties: 0,
      },
      id,
    );

  // The owner-only refusal and the plugin's refusal are two codes.
  const refusals =
    byId.betterAuthPasskeyRegistration.responses[403].description;
  assert.match(refusals, /forbidden: the session's person is not the owner/);
  assert.match(refusals, /passkey-refused .*refused the registration/);
  assert.match(refusals, /The passkey was not added\. Try again\./);
  assert.match(
    contract.components.schemas.Error.properties.code.description,
    /403 passkey-refused/,
  );

  // A refused bridge navigation is a redirect to a sign-in notice.
  const bridge303 = byId.betterAuthBridge.responses[303].description;
  for (const notice of [
    "/#signin-expired",
    "/#signin-unavailable",
    "/#signin-refused",
  ])
    assert.ok(bridge303.includes(notice), notice);
  assert.match(bridge303, /ended on every refusal/);

  assert.match(
    byId.beginLogin.responses[302].description,
    /better-auth deployment .*\/sign-in\?state=/,
  );

  const auth = contract["x-managed-mcp"].exclusions.excluded.find(
    (entry) => entry.family === "auth",
  );
  assert.ok(auth.operations.includes("betterAuthSignInMethods"));
});

test("x-status implemented is exactly the set of routes the managed server mounts", () => {
  const sample = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";
  const implemented = [];
  const adapterOperations = [];
  for (const op of operations) {
    if (!op.path.startsWith("/api/") || op.path === "/api/version") continue;
    // DG-401: the setup routes are their own mount (setup.mjs), before any
    // person's route, never managedRoute's.
    if (op.path.startsWith(SETUP_PATH_PREFIX)) {
      assert.equal(op["x-status"], "implemented", op.operationId);
      assert.equal(managedRoute(op.path, op.method.toUpperCase()), undefined);
      assert.equal(SETUP_ROUTES[op.path], op.method.toUpperCase());
      continue;
    }
    // The identity adapter's routes are its own mount, never managedRoute's.
    if (op.path.startsWith(IDENTITY_ADAPTER_PREFIX)) {
      assert.equal(op["x-status"], "implemented", op.operationId);
      assert.equal(managedRoute(op.path, op.method.toUpperCase()), undefined);
      adapterOperations.push(`${op.method.toUpperCase()} ${op.path}`);
      continue;
    }
    const concrete = op.path.replace(/\{[^}]+\}/g, sample);
    const route = managedRoute(concrete, op.method.toUpperCase());
    if (op["x-status"] === "implemented") {
      implemented.push(`${op.method.toUpperCase()} ${op.path}`);
      assert.ok(route, `${op.operationId} is implemented but not mounted`);
    } else assert.equal(route, undefined, `${op.operationId} is mounted early`);
  }
  // DG-203, DG-209, DG-212, DG-204, DG-260 and DG-217: the comment,
  // suggestion, history timeline, draft lock, project and statistics routes
  // are asserted in their own tests below.
  const others = implemented.filter(
    (route) =>
      !COMMENT_ROUTES[route] &&
      !SUGGESTION_ROUTES[route] &&
      !HISTORY_ROUTES[route] &&
      !LOCK_ROUTES[route] &&
      !TABLE_ROW_ROUTES[route] &&
      !CHART_ROW_ROUTES[route] &&
      !TABLE_HISTORY_ROUTES[route] &&
      !TABLE_PEOPLE_ROUTES[route] &&
      !TABLE_OFFER_ROUTES[route] &&
      !TABLE_PUBLISH_ROUTES[route] &&
      !WORKBOOK_ROUTES[route] &&
      !TABLE_DOWNLOAD_ROUTES[route] &&
      !TABLE_IMPORT_ROUTES[route] &&
      !TABLE_ERASURE_ROUTES[route] &&
      !TABLE_UNDELETE_ROUTES[route] &&
      !TABLE_ANSWER_ROUTES[route] &&
      !FORM_ROUTES[route] &&
      !PROJECT_ROUTES[route] &&
      !PRODUCT_ROUTES[route] &&
      !SHARED_ARRANGEMENT_ROUTES[route] &&
      !STATS_ROUTES[route] &&
      !FEEDBACK_ROUTES[route] &&
      !ANNOUNCEMENT_ROUTES[route] &&
      !TAG_ROUTES[route] &&
      !BLOCK_ROUTES[route],
  );
  assert.deepEqual(others.sort(), [
    "DELETE /api/v1/admin/email-invitations/{invitationId}",
    "DELETE /api/v1/admin/provisioning-tokens/{tokenId}",
    "DELETE /api/v1/admin/users/{subjectId}/invitation",
    "DELETE /api/v1/admin/users/{subjectId}/suspension",
    "DELETE /api/v1/documents/{documentId}",
    "DELETE /api/v1/documents/{documentId}/media/folders/{folderId}",
    "DELETE /api/v1/documents/{documentId}/media/items/{itemId}",
    "DELETE /api/v1/folders/{folderId}",
    // DG-611: a folder's design system.
    "DELETE /api/v1/folders/{folderId}/design-system",
    "DELETE /api/v1/me/api-keys/{keyId}",
    "GET /api/auth/callback",
    "GET /api/auth/csrf",
    "GET /api/auth/login",
    "GET /api/session",
    "GET /api/v1/admin/audit",
    // DG-610: the workspace's brand settings.
    "GET /api/v1/admin/brand-settings",
    "GET /api/v1/admin/directory",
    "GET /api/v1/admin/email-invitations",
    "GET /api/v1/admin/orphaned-folders",
    "GET /api/v1/admin/provisioning-tokens",
    "GET /api/v1/admin/render-service",
    "GET /api/v1/admin/sign-in",
    "GET /api/v1/admin/starter-content",
    "GET /api/v1/admin/users",
    "GET /api/v1/admin/users/{subjectId}",
    "GET /api/v1/assets/{assetId}/content",
    "GET /api/v1/catalog-area",
    "GET /api/v1/charts/{documentId}/render-image",
    "GET /api/v1/components/matches",
    "GET /api/v1/deleted-documents",
    "GET /api/v1/deleted-documents/{documentId}",
    "GET /api/v1/deleted-folders",
    "GET /api/v1/deleted-folders/{folderId}",
    "GET /api/v1/design-area",
    "GET /api/v1/design-drafts/{documentId}/impact",
    "GET /api/v1/design-drafts/{documentId}/package",
    "GET /api/v1/design-drafts/{documentId}/preview",
    "GET /api/v1/design-drafts/{documentId}/preview/page",
    "GET /api/v1/design-drafts/{documentId}/preview/pdf",
    "GET /api/v1/design-systems",
    "GET /api/v1/design-systems/{system}",
    "GET /api/v1/design-systems/{system}/export",
    "GET /api/v1/design-transfers/{token}/{file}",
    "GET /api/v1/diagrams/{documentId}/render-image",
    "GET /api/v1/documents",
    "GET /api/v1/documents/{documentId}",
    "GET /api/v1/documents/{documentId}/access",
    "GET /api/v1/documents/{documentId}/changed-since-visit",
    "GET /api/v1/documents/{documentId}/compare",
    "GET /api/v1/documents/{documentId}/component",
    "GET /api/v1/documents/{documentId}/component/replacements",
    "GET /api/v1/documents/{documentId}/import-source",
    "GET /api/v1/documents/{documentId}/media",
    "GET /api/v1/documents/{documentId}/owner",
    "GET /api/v1/documents/{documentId}/placements",
    "GET /api/v1/documents/{documentId}/publications",
    "GET /api/v1/documents/{documentId}/published",
    "GET /api/v1/documents/{documentId}/revisions",
    "GET /api/v1/documents/{documentId}/revisions/{revisionId}",
    "GET /api/v1/documents/{documentId}/revisions/{revisionId}/references",
    "GET /api/v1/documents/{documentId}/revisions/{revisionId}/snapshot",
    "GET /api/v1/documents/{documentId}/used-in",
    "GET /api/v1/documents/{documentId}/views",
    "GET /api/v1/documents/{documentId}/watch",
    "GET /api/v1/documents/{documentId}/whiteboard-export",
    "GET /api/v1/documents/{documentId}/whiteboard-merge-preview",
    "GET /api/v1/documents/{documentId}/whiteboard-merged-into",
    "GET /api/v1/documents/{documentId}/whiteboard-merges",
    "GET /api/v1/events",
    "GET /api/v1/file-import-service",
    "GET /api/v1/folder-publications",
    "GET /api/v1/folder-publications/{folderPublicationId}",
    "GET /api/v1/folder-publications/{folderPublicationId}/items/{documentId}",
    "GET /api/v1/folder-publications/{folderPublicationId}/items/{documentId}/charts",
    "GET /api/v1/folders",
    "GET /api/v1/folders/{folderId}",
    "GET /api/v1/folders/{folderId}/design-system",
    "GET /api/v1/folders/{folderId}/grants",
    "GET /api/v1/folders/{folderId}/principals",
    "GET /api/v1/home/announcement",
    "GET /api/v1/home/featured",
    "GET /api/v1/library",
    "GET /api/v1/link-info",
    "GET /api/v1/mcp-skills",
    "GET /api/v1/mcp-skills-bundle",
    "GET /api/v1/mcp-skills/{skill}",
    "GET /api/v1/me/api-keys",
    "GET /api/v1/me/inbox",
    "GET /api/v1/me/inbox/unread",
    "GET /api/v1/me/needs",
    "GET /api/v1/me/notification-settings",
    "GET /api/v1/me/pins",
    "GET /api/v1/me/published",
    "GET /api/v1/me/recent",
    "GET /api/v1/me/setup",
    "GET /api/v1/me/since",
    "GET /api/v1/personal",
    "GET /api/v1/proposals",
    "GET /api/v1/proposals/{proposalId}",
    "GET /api/v1/proposals/{proposalId}/assets/{assetId}/content",
    "GET /api/v1/proposals/{proposalId}/charts",
    "GET /api/v1/proposals/{proposalId}/design-impact",
    "GET /api/v1/proposals/{proposalId}/design-preview",
    "GET /api/v1/proposals/{proposalId}/merge",
    "GET /api/v1/proposals/{proposalId}/review",
    "GET /api/v1/proposals/{proposalId}/snapshot",
    "GET /api/v1/proposals/{proposalId}/story-contract",
    "GET /api/v1/proposals/{proposalId}/template-review",
    "GET /api/v1/proposals/{proposalId}/whiteboard-combine",
    "GET /api/v1/public",
    "GET /api/v1/publications/{publicationId}",
    "GET /api/v1/publications/{publicationId}/assets/{assetId}/content",
    "GET /api/v1/publications/{publicationId}/references",
    "GET /api/v1/publications/{publicationId}/snapshot",
    "GET /api/v1/search",
    "GET /api/v1/shared",
    "GET /api/v1/shared/documents",
    "GET /api/v1/stats/views",
    "GET /api/v1/stories/{documentId}/consumers",
    "GET /api/v1/stories/{documentId}/manifest",
    "GET /api/v1/stories/{documentId}/readiness",
    "GET /api/v1/stories/{documentId}/render-image",
    "GET /api/v1/stories/{documentId}/template",
    "GET /api/v1/stories/{documentId}/template-migrations/{publicationId}",
    "GET /api/v1/stories/{documentId}/thumbnail",
    "GET /api/v1/story-contract",
    "GET /api/v1/template-publications/{publicationId}/contract",
    "GET /api/v1/theme-artwork",
    "GET /api/v1/theme-fonts",
    "GET /api/v1/whiteboard-merges/{mergeId}",
    "PATCH /api/v1/documents/{documentId}",
    "PATCH /api/v1/documents/{documentId}/media/folders/{folderId}",
    "PATCH /api/v1/documents/{documentId}/media/items/{itemId}",
    "PATCH /api/v1/folders/{folderId}",
    "POST /api/auth/logout",
    "POST /api/v1/admin/bulk/sign-out",
    "POST /api/v1/admin/bulk/suspension",
    "POST /api/v1/admin/email-invitations",
    "POST /api/v1/admin/invitations",
    "POST /api/v1/admin/provisioning-tokens",
    "POST /api/v1/admin/sign-in/test",
    "POST /api/v1/admin/starter-content",
    "POST /api/v1/admin/users/{subjectId}/invitation/email",
    "POST /api/v1/admin/users/{subjectId}/sign-out",
    "POST /api/v1/admin/users/{subjectId}/suspension",
    "POST /api/v1/copies",
    "POST /api/v1/design-drafts",
    // DG-609: a person confirms an import's "check this" marks; an import.
    "POST /api/v1/design-drafts/{documentId}/checks/confirm",
    "POST /api/v1/design-systems/imports",
    "POST /api/v1/design-systems/{systemId}/publish",
    "POST /api/v1/documents",
    "POST /api/v1/documents/{documentId}/access/email",
    "POST /api/v1/documents/{documentId}/access/unreadable-parts",
    "POST /api/v1/documents/{documentId}/assets",
    "POST /api/v1/documents/{documentId}/component/catalog-link",
    "POST /api/v1/documents/{documentId}/component/replace",
    "POST /api/v1/documents/{documentId}/copy",
    "POST /api/v1/documents/{documentId}/export-records",
    "POST /api/v1/documents/{documentId}/image-assets",
    "POST /api/v1/documents/{documentId}/local-copy",
    "POST /api/v1/documents/{documentId}/media/folders",
    "POST /api/v1/documents/{documentId}/media/items",
    "POST /api/v1/documents/{documentId}/media/items/from-link",
    "POST /api/v1/documents/{documentId}/move",
    "POST /api/v1/documents/{documentId}/move-preview",
    "POST /api/v1/documents/{documentId}/move-to-library",
    // DG-557: a document made from a template.
    "POST /api/v1/documents/{documentId}/new-document",
    "POST /api/v1/documents/{documentId}/restore",
    "POST /api/v1/documents/{documentId}/restore-deleted",
    "POST /api/v1/documents/{documentId}/revisions",
    "POST /api/v1/documents/{documentId}/theme-artwork",
    "POST /api/v1/documents/{documentId}/theme-fonts",
    "POST /api/v1/documents/{documentId}/visit",
    "POST /api/v1/documents/{documentId}/whiteboard-export",
    "POST /api/v1/folder-publications",
    "POST /api/v1/folder-publications/{folderPublicationId}/approve",
    "POST /api/v1/folder-publications/{folderPublicationId}/continue",
    "POST /api/v1/folder-publications/{folderPublicationId}/decision",
    "POST /api/v1/folders",
    "POST /api/v1/folders/{folderId}/file-imports",
    "POST /api/v1/folders/{folderId}/grants/email",
    "POST /api/v1/folders/{folderId}/grants/preview",
    "POST /api/v1/folders/{folderId}/markdown-imports",
    "POST /api/v1/folders/{folderId}/move",
    "POST /api/v1/folders/{folderId}/move-preview",
    "POST /api/v1/folders/{folderId}/publish-preview",
    "POST /api/v1/folders/{folderId}/restore-deleted",
    "POST /api/v1/folders/{folderId}/template-imports",
    "POST /api/v1/home/announcement/{announcementId}/dismiss",
    "POST /api/v1/me/api-keys",
    "POST /api/v1/me/home/seen",
    "POST /api/v1/me/how-to-build/visit",
    "POST /api/v1/me/inbox/read-all",
    "POST /api/v1/me/inbox/{entryId}/read",
    "POST /api/v1/me/setup/hide",
    "POST /api/v1/proposals",
    "POST /api/v1/proposals/{proposalId}/approve",
    "POST /api/v1/proposals/{proposalId}/decision",
    "POST /api/v1/proposals/{proposalId}/reconcile",
    "POST /api/v1/proposals/{proposalId}/template-review-stories",
    "POST /api/v1/proposals/{proposalId}/whiteboard-combine",
    "POST /api/v1/recovery/{resourceId}/owner",
    "POST /api/v1/stories",
    "POST /api/v1/stories/{documentId}/pdf",
    "POST /api/v1/whiteboard-merges",
    "POST /api/v1/whiteboard-merges/{mergeId}/abandon",
    "POST /api/v1/whiteboard-merges/{mergeId}/resume",
    // DG-610: the workspace's brand settings.
    "PUT /api/v1/admin/brand-settings",
    "PUT /api/v1/admin/design-defaults",
    "PUT /api/v1/admin/home/featured",
    "PUT /api/v1/admin/sign-in",
    "PUT /api/v1/admin/users/{subjectId}/administrator",
    "PUT /api/v1/design-drafts/{documentId}/samples",
    "PUT /api/v1/design-transfers/{token}/{file}",
    "PUT /api/v1/documents/{documentId}/access",
    "PUT /api/v1/documents/{documentId}/owner",
    "PUT /api/v1/documents/{documentId}/watch",
    "PUT /api/v1/folders/{folderId}/design-system",
    "PUT /api/v1/folders/{folderId}/grants",
    "PUT /api/v1/me/notification-settings",
    "PUT /api/v1/me/pins",
    "PUT /api/v1/table-import-transfers/{token}/{number}",
  ]);
  // Exactly the paths the Better Auth adapter answers other than 404.
  assert.deepEqual(
    adapterOperations.sort(),
    [...betterAuthRoutes.endpoints].sort(),
  );
  // DG-109: private copies are mounted on every hosted server (G-CAPACITY
  // copy part, 2026-10-10: no per-person limit; docs/managed-server.md).
  const copy = operations.find((op) => op.operationId === "createPrivateCopy");
  assert.equal(copy["x-status"], "implemented");
  assert.equal(managedRoute("/api/v1/copies", "POST").name, "copies-create");
  assert.equal(managedRoute("/api/v1/copies", "GET"), undefined);
});

/** DG-203: every comment operation and the route that serves it. */
const COMMENT_ROUTES = {
  "GET /api/v1/documents/{documentId}/comments": "comments-list",
  "POST /api/v1/documents/{documentId}/comments": "comments-create",
  "GET /api/v1/comments/{threadId}": "comments-read",
  "PATCH /api/v1/comments/{threadId}": "comments-update",
  "POST /api/v1/comments/{threadId}/entries": "comments-reply",
  "POST /api/v1/comments/{threadId}/read": "comments-mark-read",
  "POST /api/v1/comments/{threadId}/mute": "comments-mute",
  "PATCH /api/v1/comment-entries/{entryId}": "comment-entries-update",
  "DELETE /api/v1/comment-entries/{entryId}": "comment-entries-delete",
  "GET /api/v1/comment-entries/{entryId}/picture": "comment-entries-picture",
  "GET /api/v1/me/comments": "comments-mine",
  "GET /api/v1/documents/{documentId}/people": "comments-people",
  "POST /api/v1/documents/{documentId}/comment-pictures":
    "comment-pictures-upload",
};

/** DG-209: the suggestion operations and the routes that serve them. */
const SUGGESTION_ROUTES = {
  "POST /api/v1/comments/{threadId}/accept": "comments-accept",
  "POST /api/v1/comments/{threadId}/reject": "comments-reject",
};

test("DG-203 comment operations: mounted, session only, and the payloads the services return", async () => {
  const sample = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";
  const commentOps = operations.filter((op) => op["x-work-item"] === "DG-203");
  assert.deepEqual(
    commentOps.map((op) => `${op.method.toUpperCase()} ${op.path}`).sort(),
    Object.keys(COMMENT_ROUTES).sort(),
  );
  for (const op of commentOps) {
    const key = `${op.method.toUpperCase()} ${op.path}`;
    assert.equal(op["x-status"], "implemented", key);
    assert.deepEqual(op.security, [{ managedSession: [] }], key);
    assert.equal(
      op["x-authorization-action"],
      op.path === "/api/v1/me/comments" ? "session.read" : "document.read",
      key,
    );
    assert.match(op.description, /Browser session only/, key);
    assert.match(op.description, /same 404 not-found/, key);
    const route = managedRoute(
      op.path.replace(/\{[^}]+\}/g, sample),
      op.method.toUpperCase(),
    );
    assert.equal(route?.name, COMMENT_ROUTES[key], key);
  }
  // The item's `/comments/mine` would clash with `/comments/{threadId}`.
  assert.equal(contract.paths["/api/v1/comments/mine"], undefined);
  assert.match(
    contract.paths["/api/v1/me/comments"].get.description,
    /\/comments\/mine/,
  );

  // Every person a payload names carries a marker colour; the people route
  // also says whether stored access is confirmed.
  assert.deepEqual(schemas.CommentPerson.required, [
    "id",
    "displayName",
    "markerColor",
  ]);
  assert.equal(schemas.CommentPerson.properties.markerColor.maximum, 5);
  for (const name of ["CommentThread", "CommentEntry"])
    assert.deepEqual(schemas[name].properties.author.oneOf[0], {
      $ref: "#/components/schemas/CommentPerson",
    });
  const suggestion = schemas.CommentPeople.properties.people;
  assert.equal(suggestion.maxItems, COMMENT_LIMITS.people);
  assert.deepEqual(suggestion.items.required, [
    "id",
    "displayName",
    "markerColor",
    "access",
  ]);
  assert.deepEqual(suggestion.items.properties.access.enum, [
    "confirmed",
    "unconfirmed",
  ]);
  assert.match(
    contract.paths["/api/v1/documents/{documentId}/people"].get.description,
    new RegExp(`q has ${COMMENT_LIMITS.peopleQueryMin} or more characters`),
  );
  // `via` is stored, never returned.
  for (const name of Object.keys(schemas).filter((n) =>
    n.startsWith("Comment"),
  ))
    walk(schemas[name], (node) => {
      if (node.properties) assert.ok(!("via" in node.properties), name);
    });

  // Limits and shapes are the services'.
  const create = schemas.CreateCommentThread;
  assert.deepEqual(Object.keys(create.properties).sort(), [
    "anchor",
    "anchorLabel",
    "body",
    "mentionGroups",
    "mentions",
    "mode",
    "patch",
    "pictureId",
    "proposalId",
  ]);
  assert.deepEqual(create.required, ["anchor", "body"]);
  assert.equal(create.properties.body.maxLength, COMMENT_LIMITS.bodyChars);
  assert.equal(
    create.properties.anchorLabel.maxLength,
    COMMENT_LIMITS.labelChars,
  );
  assert.equal(create.properties.mentions.maxItems, COMMENT_LIMITS.mentions);
  // DG-209: a suggestion carries its replacement; every thread its patch.
  assert.deepEqual(create.properties.mode.enum, [
    "comment",
    "question",
    "suggestion",
  ]);
  assert.deepEqual(Object.keys(create.properties.patch.properties), [
    "replacement",
  ]);
  assert.equal(
    create.properties.patch.properties.replacement.maxLength,
    DOCUMENT_ANCHOR_LIMITS.quoteChars,
  );
  for (const name of [
    "CommentThread",
    "CommentThreadSummary",
    "MyCommentThread",
  ]) {
    assert.ok(schemas[name].required.includes("patch"), name);
    assert.deepEqual(schemas[name].properties.mode.enum, [
      "comment",
      "question",
      "suggestion",
    ]);
  }
  assert.deepEqual(
    schemas.CommentAnchor.oneOf.map((branch) => branch.properties.kind.const),
    anchorKinds(),
  );
  const upload =
    contract.paths["/api/v1/documents/{documentId}/comment-pictures"].post;
  for (const media of Object.values(upload.requestBody.content))
    assert.equal(media.schema.maxLength, COMMENT_LIMITS.pictureBytes);
  assert.equal(
    schemas.CommentThreadView.properties.entries.maxItems,
    COMMENT_LIMITS.threadEntries,
  );
  assert.equal(
    schemas.CommentThreadList.properties.threads.maxItems,
    COMMENT_LIMITS.listThreads,
  );
  assert.equal(
    schemas.MyCommentThreads.properties.threads.maxItems,
    COMMENT_LIMITS.mineThreads,
  );

  const doc = await readFile(
    new URL("../../docs/managed-platform-contract.md", import.meta.url),
    "utf8",
  );
  const section = doc.slice(doc.indexOf("\n## Comments"));
  assert.ok(section.length > 13, "Comments section");
  for (const key of Object.keys(COMMENT_ROUTES))
    assert.ok(section.includes(`\`${key}\``), key);
});

test("DG-209 suggestion operations: mounted, session only, CSRF-checked, and in the contract document", async () => {
  const sample = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";
  const ops = operations.filter((op) => op["x-work-item"] === "DG-209");
  assert.deepEqual(
    ops.map((op) => `${op.method.toUpperCase()} ${op.path}`).sort(),
    Object.keys(SUGGESTION_ROUTES).sort(),
  );
  for (const op of ops) {
    const key = `${op.method.toUpperCase()} ${op.path}`;
    assert.equal(op["x-status"], "implemented", key);
    assert.deepEqual(op.security, [{ managedSession: [] }], key);
    assert.match(op.description, /Browser session only/, key);
    assert.match(op.description, /same 404 not-found/, key);
    assert.ok(
      op.parameters.some((p) => p.$ref === "#/components/parameters/Csrf"),
      key,
    );
    const route = managedRoute(
      op.path.replace(/\{[^}]+\}/g, sample),
      op.method.toUpperCase(),
    );
    assert.equal(route?.name, SUGGESTION_ROUTES[key], key);
  }
  const accept = contract.paths["/api/v1/comments/{threadId}/accept"].post;
  assert.equal(accept.requestBody, undefined);
  assert.match(accept.description, /suggestion-stale/);
  assert.match(
    accept.description,
    new RegExp(COMMENT_AUDIT_ACTIONS.acceptSuggestion.replaceAll(".", "\\.")),
  );
  assert.ok(schemas.AcceptedCommentSuggestion.required.includes("revisionId"));
  const doc = await readFile(
    new URL("../../docs/managed-platform-contract.md", import.meta.url),
    "utf8",
  );
  const section = doc.slice(doc.indexOf("\n## Comments"));
  for (const key of Object.keys(SUGGESTION_ROUTES))
    assert.ok(section.includes(`\`${key}\``), key);
  assert.ok(section.includes("`suggestion-stale`"));
});

/** DG-204: every draft lock operation and the route that serves it. */
/** DG-260: every project operation and the route that serves it; DG-261 the stage. */
const PROJECT_ROUTES = {
  "GET /api/v1/projects": "projects-list",
  "POST /api/v1/projects": "projects-create",
  "GET /api/v1/projects/{documentId}": "projects-get",
  "PUT /api/v1/projects/{documentId}": "projects-set",
  "GET /api/v1/projects/{documentId}/uses": "projects-uses",
  "PUT /api/v1/projects/{documentId}/stage": "projects-stage",
  // DG-262: people, applications and follows.
  "PUT /api/v1/projects/{documentId}/contributors": "projects-contributors",
  "PUT /api/v1/projects/{documentId}/owner": "projects-owner",
  "GET /api/v1/projects/{documentId}/applications":
    "projects-applications-list",
  "POST /api/v1/projects/{documentId}/applications":
    "projects-applications-create",
  "POST /api/v1/projects/{documentId}/applications/{applicationId}/decision":
    "projects-applications-decide",
  "PUT /api/v1/projects/{documentId}/follow": "projects-follow",
  "DELETE /api/v1/projects/{documentId}/follow": "projects-unfollow",
};
/**
 * DG-256: every product operation and the route that serves it; DG-258 the
 * uses; DG-257 the edits (PRODUCT_EDITS); DG-314 the attributes and the
 * catalog binding.
 */
const PRODUCT_ROUTES = {
  "GET /api/v1/products": "products-list",
  "POST /api/v1/products": "products-create",
  "POST /api/v1/products/from-catalog": "products-create-from-catalog",
  "GET /api/v1/products/{documentId}": "products-get",
  "GET /api/v1/products/{documentId}/uses": "products-uses",
  "PUT /api/v1/products/{documentId}/defaults": "products-defaults",
  "PUT /api/v1/products/{documentId}/people": "products-people",
  "PUT /api/v1/products/{documentId}/children": "products-children",
  "PUT /api/v1/products/{documentId}/gallery": "products-gallery",
  "PUT /api/v1/products/{documentId}/attributes": "products-attributes",
  "PUT /api/v1/products/{documentId}/catalog": "products-catalog",
};
/** DG-257: the product edits, each with its request model. */
const PRODUCT_EDITS = {
  setProductDefault: "SetProductDefault",
  setProductPeople: "SetProductPeople",
  setProductChildren: "SetProductDocuments",
  setProductGallery: "SetProductDocuments",
  // DG-314: attributes and the catalog binding.
  setProductAttributes: "SetProductAttributes",
  setProductCatalog: "SetProductCatalog",
};
/** DG-300 Shared with me arrangement: the routes and their route names. */
const SHARED_ARRANGEMENT_ROUTES = {
  "GET /api/v1/shared/folders": "shared-folders-list",
  "POST /api/v1/shared/folders": "shared-folders-create",
  "PATCH /api/v1/shared/folders/{folderId}": "shared-folders-update",
  "DELETE /api/v1/shared/folders/{folderId}": "shared-folders-delete",
  "POST /api/v1/shared/items/{itemId}/move": "shared-items-move",
};

test("DG-300 Shared with me arrangement: mounted, private, and no remove", () => {
  const sample = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";
  const ops = operations.filter((op) => op["x-work-item"] === "DG-300");
  assert.deepEqual(
    ops.map((op) => `${op.method.toUpperCase()} ${op.path}`).sort(),
    Object.keys(SHARED_ARRANGEMENT_ROUTES).sort(),
  );
  const expected = {
    listSharedArrangementFolders: [
      "session.read",
      "SharedArrangementFolderList",
      false,
    ],
    createSharedArrangementFolder: [
      "session.read",
      "SharedArrangementFolder",
      false,
    ],
    updateSharedArrangementFolder: [
      "session.read",
      "SharedArrangementFolder",
      true,
    ],
    deleteSharedArrangementFolder: ["session.read", undefined, true],
    moveSharedItem: ["folder.read", "SharedPlacement", false],
  };
  assert.deepEqual(
    ops.map((op) => op.operationId).sort(),
    Object.keys(expected).sort(),
  );
  for (const op of ops) {
    const key = `${op.method.toUpperCase()} ${op.path}`;
    const [action, model, ifMatch] = expected[op.operationId];
    assert.equal(op["x-status"], "implemented", key);
    assert.equal(op["x-authorization-action"], action, key);
    assert.deepEqual(op.security, [{ managedSession: [] }], key);
    assert.equal(
      resultSchema(op.operationId),
      model && `#/components/schemas/${model}`,
      key,
    );
    const route = managedRoute(
      op.path.replace(/\{[^}]+\}/g, sample),
      op.method.toUpperCase(),
    );
    assert.equal(route?.name, SHARED_ARRANGEMENT_ROUTES[key], key);
    const names = op.parameters.map(resolve).map((item) => item.name);
    assert.equal(names.includes("If-Match"), ifMatch, key);
    assert.equal(
      op["x-precondition-resource"],
      ifMatch ? "shared-folder" : undefined,
      key,
    );
    if (op.method !== "get")
      assert.ok(
        names.includes("X-CSRF-Token") && names.includes("Origin"),
        key,
      );
    assert.equal(
      Boolean(op.requestBody),
      ["post", "patch"].includes(op.method),
      key,
    );
    for (const code of ["401", "403", "404", "503"])
      assert.ok(op.responses[code], key);
  }
  // There is no remove: no DELETE reaches a shared item or its placement.
  for (const op of operations)
    if (op.path.startsWith("/api/v1/shared/items"))
      assert.notEqual(op.method, "delete", op.path);
  assert.equal(
    managedRoute(`/api/v1/shared/items/${sample}`, "DELETE"),
    undefined,
  );
  // The listing carries each item's placement, only in that projection.
  assert.equal(
    schemas.Folder.properties.sharedPlacement.$ref,
    "#/components/schemas/SharedPlacement",
  );
  assert.ok(!schemas.Folder.required.includes("sharedPlacement"));
  for (const name of ["SharedPlacement", "MoveSharedItem"])
    assert.deepEqual(
      schemas[name].oneOf.map(
        (branch) =>
          branch.properties.area.enum ?? [branch.properties.area.const],
      ),
      [["top", "everyone"], ["folder"]],
      name,
    );
});
/**
 * DG-308 user feedback (DG-309: the fix notices): the routes, their route
 * names and operations.
 */
const FEEDBACK_ROUTES = {
  "POST /api/v1/feedback": "feedback-submit",
  "GET /api/v1/feedback/mine": "feedback-mine",
  "GET /api/v1/feedback/{feedbackId}/screenshot": "feedback-screenshot",
  "GET /api/v1/admin/feedback": "admin-feedback-list",
  "POST /api/v1/admin/feedback/{feedbackId}/resend": "admin-feedback-resend",
  "GET /api/v1/admin/feedback-settings": "admin-feedback-settings-get",
  "PUT /api/v1/admin/feedback-settings": "admin-feedback-settings-update",
  "POST /api/v1/admin/feedback-settings/test": "admin-feedback-settings-test",
  "GET /api/v1/admin/feedback-fix-notices": "admin-feedback-fix-notices",
  "POST /api/v1/admin/feedback-fix-notices": "admin-feedback-fix-notices-send",
};
const FEEDBACK_FIX_OPERATIONS = new Set([
  "listFeedbackFixNotices",
  "sendFeedbackFixNotices",
]);
const FEEDBACK_OPERATIONS = {
  submitFeedback: "session.read",
  listMyFeedback: "session.read",
  getFeedbackScreenshot: "session.read",
  listFeedback: "admin.feedback.manage",
  resendFeedback: "admin.feedback.manage",
  getFeedbackSettings: "admin.feedback.manage",
  updateFeedbackSettings: "admin.feedback.manage",
  testFeedbackSettings: "admin.feedback.manage",
  listFeedbackFixNotices: "admin.feedback.manage",
  sendFeedbackFixNotices: "admin.feedback.manage",
};

test("DG-308 feedback operations: mounted, headers, bodies and closed models", () => {
  const sample = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";
  const ops = operations.filter((op) => FEEDBACK_OPERATIONS[op.operationId]);
  assert.deepEqual(
    ops.map((op) => `${op.method.toUpperCase()} ${op.path}`).sort(),
    Object.keys(FEEDBACK_ROUTES).sort(),
  );
  assert.deepEqual(
    feedbackRoutes.map((r) => `${r.method} ${r.path}`).sort(),
    Object.keys(FEEDBACK_ROUTES).sort(),
  );
  for (const op of ops) {
    const key = `${op.method.toUpperCase()} ${op.path}`;
    assert.equal(op["x-status"], "implemented", key);
    assert.equal(
      op["x-work-item"],
      FEEDBACK_FIX_OPERATIONS.has(op.operationId) ? "DG-309" : "DG-308",
      key,
    );
    assert.equal(
      op["x-authorization-action"],
      FEEDBACK_OPERATIONS[op.operationId],
      key,
    );
    assert.equal(
      op["x-policy-gate"],
      op.path.startsWith("/api/v1/admin/") ? "G-RESTRICTED-ADMIN" : undefined,
      key,
    );
    const route = managedRoute(
      op.path.replace(/\{[^}]+\}/g, sample),
      op.method.toUpperCase(),
    );
    assert.equal(route?.name, FEEDBACK_ROUTES[key], key);
    const names = op.parameters.map(resolve).map((p) => p.name);
    assert.equal(
      names.includes("Idempotency-Key"),
      op.operationId === "submitFeedback",
      key,
    );
    assert.equal(
      names.includes("If-Match"),
      op.operationId === "updateFeedbackSettings",
      key,
    );
    if (op.method !== "get")
      assert.ok(
        names.includes("X-CSRF-Token") && names.includes("Origin"),
        key,
      );
    assert.equal(
      Boolean(op.requestBody),
      [
        "submitFeedback",
        "updateFeedbackSettings",
        "sendFeedbackFixNotices",
      ].includes(op.operationId),
      key,
    );
    // Only the routes with a body accept one.
    assert.equal(
      route.maxBodyBytes,
      {
        submitFeedback: FEEDBACK_BODY_BYTES.submission,
        updateFeedbackSettings: FEEDBACK_BODY_BYTES.settings,
        sendFeedbackFixNotices: FEEDBACK_BODY_BYTES.fixNotices,
      }[op.operationId],
      key,
    );
    for (const code of [400, 401, 403, 404, 429, 500, 503])
      assert.ok(op.responses[code], `${key}: ${code}`);
  }
  const submit = operation("submitFeedback");
  assert.ok(submit.responses["201"] && submit.responses["409"]);
  assert.deepEqual(
    Object.keys(
      submit.requestBody.content["multipart/form-data"].schema.properties,
    ),
    ["feedback", "screenshot"],
  );
  assert.ok(
    FEEDBACK_BODY_BYTES.submission > 5 * 1024 * 1024 &&
      FEEDBACK_BODY_BYTES.submission <= 8 * 1024 * 1024,
  );
  const update = operation("updateFeedbackSettings");
  assert.equal(update["x-precondition-resource"], "feedback-settings");
  for (const id of ["getFeedbackSettings", "updateFeedbackSettings"])
    assert.ok(
      operation(id).responses["200"].headers.ETag,
      `${id} answers its ETag`,
    );
  // The settings never carry the token; only a request may.
  assert.ok(!Object.hasOwn(schemas.FeedbackSettings.properties, "token"));
  assert.ok(
    !JSON.stringify(schemas.FeedbackConnectionTest).includes('"token"'),
  );
  assert.deepEqual(schemas.FeedbackSettingsRequest.required, ["repository"]);
  for (const name of [
    "Feedback",
    "FeedbackMark",
    "FeedbackContext",
    "FeedbackSubmission",
    "FeedbackList",
    "FeedbackPage",
    "FeedbackSettings",
    "FeedbackSettingsRequest",
    "FeedbackConnectionTest",
    "FeedbackFixNotices",
    "FeedbackFixNoticeRequest",
    "FeedbackFixNoticeResult",
  ])
    assert.equal(schemas[name].additionalProperties, false, name);
  // DG-309: every submission names the release that fixed it (or null); a
  // feedback-fixed inbox entry names a release and no document.
  assert.ok(schemas.Feedback.required.includes("fixedInVersion"));
  assert.ok(
    schemas.InboxEntry.properties.event.enum.includes("feedback-fixed"),
  );
  assert.deepEqual(schemas.FeedbackFixNoticeRequest.required, ["version"]);
  assert.ok(operation("sendFeedbackFixNotices").responses["409"]);
  assert.equal(schemas.FeedbackSubmission.properties.marks.maxItems, 30);
  assert.equal(schemas.FeedbackMark.properties.comment.maxLength, 4000);
  assert.equal(schemas.FeedbackSubmission.properties.title.maxLength, 200);
  assert.deepEqual(actions["admin.feedback.manage"].roles, [
    "platform-administrator",
  ]);
});

/** DG-312 announcement emails: the routes and their route names. */
const ANNOUNCEMENT_ROUTES = {
  "GET /api/v1/admin/announcements": "admin-announcements",
  "POST /api/v1/admin/announcements": "admin-announcements-send",
  "POST /api/v1/admin/announcements/preview": "admin-announcements-preview",
  "POST /api/v1/admin/announcements/test": "admin-announcements-test",
  "POST /api/v1/admin/announcements/{announcementId}/retry":
    "admin-announcements-retry",
  // DG-494: a Home-only announcement, sent to nobody.
  "POST /api/v1/admin/announcements/home": "admin-announcements-home",
};
// DG-319: tags on documents and folders, and the suggestions.
const TAG_ROUTES = {
  "GET /api/v1/documents/{documentId}/tags": "documents-tags",
  "PATCH /api/v1/documents/{documentId}/tags": "documents-tags-set",
  "GET /api/v1/folders/{folderId}/tags": "folders-tags",
  "PATCH /api/v1/folders/{folderId}/tags": "folders-tags-set",
  "GET /api/v1/tags": "tags-suggestions",
};
const TAG_OPERATIONS = {
  getDocumentTags: ["document.read", "ItemTags"],
  setDocumentTags: ["document.write", "ItemTags"],
  getFolderTags: ["folder.read", "ItemTags"],
  setFolderTags: ["folder.manage", "ItemTags"],
  listTagSuggestions: ["folder.list", "TagSuggestions"],
};

test("DG-319 tag operations: mounted, actions, bodies and closed models", () => {
  const sample = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";
  const ops = operations.filter((op) => TAG_OPERATIONS[op.operationId]);
  assert.deepEqual(
    ops.map((op) => `${op.method.toUpperCase()} ${op.path}`).sort(),
    Object.keys(TAG_ROUTES).sort(),
  );
  for (const op of ops) {
    const key = `${op.method.toUpperCase()} ${op.path}`;
    const [action, model] = TAG_OPERATIONS[op.operationId];
    assert.equal(op["x-status"], "implemented", key);
    assert.equal(op["x-work-item"], "DG-319", key);
    assert.equal(op["x-authorization-action"], action, key);
    const route = managedRoute(
      op.path.replace(/\{[^}]+\}/g, sample),
      op.method.toUpperCase(),
    );
    assert.equal(route?.name, TAG_ROUTES[key], key);
    const patch = op.method === "patch";
    assert.equal(Boolean(op.requestBody), patch, key);
    if (patch) {
      assert.equal(
        op.requestBody.content["application/json"].schema.$ref,
        "#/components/schemas/SetTags",
        key,
      );
      assert.equal(route.maxBodyBytes, 8 * 1024, key);
    }
    assert.equal(
      op.responses["200"].content["application/json"].schema.$ref,
      `#/components/schemas/${model}`,
      key,
    );
  }
  assert.equal(schemas.ItemTags.additionalProperties, false);
  assert.equal(schemas.Tag.maxLength, 40);
  assert.equal(schemas.SearchHit.properties.tags.maxItems, 32);
});

// DG-165: a Markdown document's Blocks.
const BLOCK_ROUTES = {
  "GET /api/v1/documents/{documentId}/blocks": "blocks-list",
  "POST /api/v1/documents/{documentId}/blocks": "blocks-create",
  "GET /api/v1/documents/{documentId}/blocks/{blockId}": "blocks-get",
  "PUT /api/v1/documents/{documentId}/blocks/{blockId}": "blocks-update",
  "PATCH /api/v1/documents/{documentId}/blocks/{blockId}": "blocks-rename",
  "DELETE /api/v1/documents/{documentId}/blocks/{blockId}": "blocks-delete",
};
// operationId: [action, request body, success status, success model, ETag header]
const BLOCK_OPERATIONS = {
  listBlocks: ["document.read", null, "200", "BlockListing", false],
  createBlock: ["document.write", "CreateBlock", "201", "BlockSaved", true],
  getBlock: ["document.read", null, "200", "BlockDetail", true],
  updateBlock: ["document.write", "UpdateBlock", "200", "BlockSaved", true],
  renameBlock: ["document.write", "RenameBlock", "200", "BlockSummary", true],
  deleteBlock: ["document.write", null, "204", null, false],
};

test("DG-165 block operations: mounted, actions, bodies, preconditions and closed models", () => {
  const sample = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";
  const ops = operations.filter((op) => BLOCK_OPERATIONS[op.operationId]);
  assert.deepEqual(
    ops.map((op) => `${op.method.toUpperCase()} ${op.path}`).sort(),
    Object.keys(BLOCK_ROUTES).sort(),
  );
  for (const op of ops) {
    const key = `${op.method.toUpperCase()} ${op.path}`;
    const [action, body, status, model, etag] =
      BLOCK_OPERATIONS[op.operationId];
    assert.equal(op["x-status"], "implemented", key);
    assert.equal(op["x-work-item"], "DG-165", key);
    assert.equal(op["x-authorization-action"], action, key);
    const route = managedRoute(
      op.path.replace(/\{[^}]+\}/g, sample),
      op.method.toUpperCase(),
    );
    assert.equal(route?.name, BLOCK_ROUTES[key], key);
    const parameters = (op.parameters ?? []).map(
      (parameter) => parameter.$ref ?? `${parameter.in}:${parameter.name}`,
    );
    // Create is not keyed and refuses If-Match; every change of an existing
    // block requires the block's If-Match.
    const guarded = ["put", "patch", "delete"].includes(op.method);
    assert.equal(
      op["x-precondition-resource"],
      guarded ? "document-block" : undefined,
      key,
    );
    assert.equal(
      parameters.includes("#/components/parameters/IfMatch"),
      guarded,
      key,
    );
    assert.equal(
      parameters.includes("#/components/parameters/IdempotencyKey"),
      false,
      key,
    );
    if (guarded)
      for (const code of ["412", "428"])
        assert.ok(op.responses[code], `${key} ${code}`);
    assert.deepEqual(
      parameters.filter((parameter) => parameter.startsWith("query:")),
      op.operationId === "getBlock" ? ["query:revisionId"] : [],
      key,
    );
    assert.equal(
      op.requestBody?.content["application/json"].schema.$ref,
      body ? `#/components/schemas/${body}` : undefined,
      key,
    );
    assert.equal(
      route.maxBodyBytes,
      body === "RenameBlock"
        ? BLOCK_BODY_BYTES
        : body
          ? BLOCK_DEFINITION_BODY_BYTES
          : undefined,
      key,
    );
    if (["createBlock", "updateBlock"].includes(op.operationId))
      assert.ok(op.responses["422"], `${key} 422`);
    assert.ok(op.responses[status], `${key} ${status}`);
    assert.equal(
      op.responses[status].content?.["application/json"].schema.$ref,
      model ? `#/components/schemas/${model}` : undefined,
      key,
    );
    assert.equal(Boolean(op.responses[status].headers.ETag), etag, key);
  }
  // A body of the largest definition, JSON-escaped, still fits the route.
  assert.ok(
    BLOCK_DEFINITION_BODY_BYTES >= 3 * BLOCK_LIMITS.definitionBytes.datatable,
  );
  assert.deepEqual(schemas.BlockKind.enum, [...BLOCK_KINDS]);
  assert.equal(schemas.BlockTitle.maxLength, BLOCK_LIMITS.titleCharacters);
  assert.equal(
    schemas.BlockListing.properties.blocks.maxItems,
    BLOCK_LIMITS.maxBlocks,
  );
  assert.equal(
    schemas.BlockLimits.properties.maxBlocks.maximum,
    BLOCK_LIMITS.maxBlocks,
  );
  for (const kind of BLOCK_KINDS)
    assert.equal(
      schemas.BlockLimits.properties.definitionBytes.properties[kind].maximum,
      BLOCK_LIMITS.definitionBytes[kind],
      kind,
    );
  assert.equal(
    schemas.CreateBlock.properties.definition.maxLength,
    Math.max(...Object.values(BLOCK_LIMITS.definitionBytes)),
  );
  assert.equal(
    schemas.BlockSaved.properties.warnings.maxItems,
    BLOCK_SHOWN_WARNINGS,
  );
  assert.equal(
    schemas.Error.properties.problems.maxItems,
    BLOCK_SHOWN_PROBLEMS,
  );
  assert.deepEqual(schemas.Error.properties.problems.items.anyOf[1], {
    $ref: "#/components/schemas/BlockProblem",
  });
  for (const name of [
    "BlockSummary",
    "BlockDetail",
    "BlockSaved",
    "BlockListing",
    "BlockLimits",
    "BlockRevision",
    "BlockProblem",
    "CreateBlock",
    "UpdateBlock",
    "RenameBlock",
  ])
    assert.equal(schemas[name].additionalProperties, false, name);
  for (const code of ["block-title-taken", "blocks-full", "block-in-use"])
    assert.match(
      schemas.Error.properties.code.description,
      new RegExp(`409 ${code}`),
    );
});

const ANNOUNCEMENT_OPERATIONS = {
  listAnnouncements: "AnnouncementOverview",
  previewAnnouncement: "AnnouncementPreview",
  testAnnouncement: "AnnouncementTestResult",
  sendAnnouncement: "AnnouncementSummary",
  retryAnnouncement: "AnnouncementSummary",
  saveHomeAnnouncement: "HomeAnnouncementSaved",
};

test("DG-312 announcement operations: mounted, headers, bodies, limits and closed models", () => {
  const sample = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";
  const ops = operations.filter(
    (op) => ANNOUNCEMENT_OPERATIONS[op.operationId],
  );
  assert.deepEqual(
    ops.map((op) => `${op.method.toUpperCase()} ${op.path}`).sort(),
    Object.keys(ANNOUNCEMENT_ROUTES).sort(),
  );
  assert.deepEqual(
    announcementRoutes.map((r) => `${r.method} ${r.path}`).sort(),
    Object.keys(ANNOUNCEMENT_ROUTES).sort(),
  );
  for (const op of ops) {
    const key = `${op.method.toUpperCase()} ${op.path}`;
    assert.equal(op["x-status"], "implemented", key);
    assert.equal(
      op["x-work-item"],
      op.operationId === "saveHomeAnnouncement" ? "DG-494" : "DG-312",
      key,
    );
    assert.equal(
      op["x-authorization-action"],
      "admin.announcements.manage",
      key,
    );
    assert.equal(op["x-policy-gate"], "G-RESTRICTED-ADMIN", key);
    const route = managedRoute(
      op.path.replace(/\{[^}]+\}/g, sample),
      op.method.toUpperCase(),
    );
    assert.equal(route?.name, ANNOUNCEMENT_ROUTES[key], key);
    const withBody = [
      "previewAnnouncement",
      "testAnnouncement",
      "sendAnnouncement",
      "saveHomeAnnouncement",
    ].includes(op.operationId);
    assert.equal(Boolean(op.requestBody), withBody, key);
    if (withBody)
      assert.equal(
        op.requestBody.content["application/json"].schema.$ref,
        op.operationId === "saveHomeAnnouncement"
          ? "#/components/schemas/AnnouncementHomeDraft"
          : "#/components/schemas/AnnouncementDraft",
        key,
      );
    assert.equal(
      route.maxBodyBytes,
      withBody ? ANNOUNCEMENT_BODY_BYTES.draft : undefined,
      key,
    );
    assert.equal(
      op.responses["200"].content["application/json"].schema.$ref,
      `#/components/schemas/${ANNOUNCEMENT_OPERATIONS[op.operationId]}`,
      key,
    );
    for (const code of [400, 401, 403, 404, 429, 500, 503])
      assert.ok(op.responses[code], `${key}: ${code}`);
  }
  assert.ok(operation("sendAnnouncement").responses["409"]);
  assert.ok(operation("saveHomeAnnouncement").responses["409"]);
  // DG-494: the Home-only draft is the draft with homeUntil required; the
  // send keeps homeUntil optional.
  assert.deepEqual(schemas.AnnouncementHomeDraft.required.sort(), [
    "homeUntil",
    "releaseVersion",
    "subject",
    "text",
  ]);
  for (const name of ["subject", "text", "releaseVersion"])
    assert.deepEqual(
      schemas.AnnouncementHomeDraft.properties[name],
      schemas.AnnouncementDraft.properties[name],
      name,
    );
  assert.ok(schemas.AnnouncementDraft.properties.homeUntil);
  // The limits the services enforce are the contract's.
  assert.equal(
    schemas.AnnouncementDraft.properties.subject.maxLength,
    ANNOUNCEMENT_SUBJECT_MAX,
  );
  assert.equal(
    schemas.AnnouncementDraft.properties.text.maxLength,
    ANNOUNCEMENT_TEXT_MAX,
  );
  assert.deepEqual(schemas.AnnouncementDraft.required.sort(), [
    "releaseVersion",
    "subject",
    "text",
  ]);
  for (const name of [
    "AnnouncementDraft",
    "AnnouncementRelease",
    "AnnouncementSummary",
    "AnnouncementOverview",
    "AnnouncementPreview",
    "AnnouncementTestResult",
    "AnnouncementHomeDraft",
    "HomeAnnouncementSaved",
    "HomeAnnouncement",
    "HomeAnnouncementAnswer",
  ])
    assert.equal(schemas[name].additionalProperties, false, name);
  // No request carries an address: the recipients come from the server.
  assert.ok(
    !/"(?:to|bcc|cc|recipients|addresses|email)"/.test(
      JSON.stringify(schemas.AnnouncementDraft),
    ),
  );
  assert.deepEqual(actions["admin.announcements.manage"].roles, [
    "platform-administrator",
  ]);
});

/** DG-217 collaboration statistics: the routes and their route names. */
const STATS_ROUTES = {
  "GET /api/v1/documents/{documentId}/activity": "documents-activity",
  "GET /api/v1/me/activity": "me-activity",
  "GET /api/v1/admin/statistics": "admin-statistics",
};
const STATS_MODELS = {
  getDocumentActivity: ["document.read", "AssetActivity"],
  getMyActivity: ["session.read", "PersonalActivity"],
  getPlatformStatistics: ["admin.statistics.read", "PlatformStatistics"],
};

test("DG-217 statistics operations: mounted, window and csv, closed day shapes", () => {
  const sample = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";
  const statsOps = operations.filter((op) => STATS_MODELS[op.operationId]);
  assert.deepEqual(
    statsOps.map((op) => `${op.method.toUpperCase()} ${op.path}`).sort(),
    Object.keys(STATS_ROUTES).sort(),
  );
  assert.deepEqual(
    statsRoutes.map((r) => `${r.method} ${r.path}`).sort(),
    Object.keys(STATS_ROUTES).sort(),
  );
  for (const op of statsOps) {
    const key = `${op.method.toUpperCase()} ${op.path}`,
      [action, model] = STATS_MODELS[op.operationId];
    assert.equal(op["x-status"], "implemented", key);
    assert.equal(op["x-work-item"], "DG-217", key);
    assert.equal(op["x-authorization-action"], action, key);
    const route = managedRoute(op.path.replace(/\{[^}]+\}/g, sample), "GET");
    assert.equal(route?.name, STATS_ROUTES[key], key);
    assert.equal(route.maxBodyBytes, undefined, key);
    const parameters = op.parameters.map(resolve);
    const names = parameters.map((p) => p.name).sort();
    assert.deepEqual(
      names,
      op.path.includes("{documentId}")
        ? ["documentId", "format", "window"]
        : ["format", "window"],
      key,
    );
    const window = parameters.find((p) => p.name === "window");
    assert.equal(window.schema.pattern, "^[1-9][0-9]{0,2}d$", key);
    assert.deepEqual(
      parameters.find((p) => p.name === "format").schema.enum,
      ["csv"],
      key,
    );
    const ok = op.responses["200"];
    assert.equal(ok.headers["Cache-Control"].schema.const, "no-store", key);
    assert.equal(
      ok.content["application/json"].schema.$ref,
      `#/components/schemas/${model}`,
      key,
    );
    assert.equal(ok.content["text/csv"].schema.type, "string", key);
    for (const code of [400, 401, 403, 404, 429, 500, 503])
      assert.ok(op.responses[code], `${key}: ${code}`);
  }
  // Every model is closed, with one row per day of a window of at most 365.
  // An asset's draft-work counts are optional: a caller who reads only the
  // current publication gets them nowhere (lead decision on DG-217).
  for (const [model, metrics, optional = []] of [
    [
      "AssetActivity",
      ["viewsUser", "viewsMcp", "uniqueViewers"],
      ["commentsCreated", "commentsResolved", "revisions"],
    ],
    [
      "PersonalActivity",
      [
        "viewsUser",
        "viewsMcp",
        "assetsViewed",
        "commentsCreated",
        "commentsResolved",
        "revisions",
      ],
    ],
    [
      "PlatformStatistics",
      [
        "viewsUser",
        "viewsMcp",
        "uniqueViewers",
        "activeUsers",
        "commentsCreated",
        "commentsResolved",
        "revisions",
      ],
    ],
  ]) {
    const s = schemas[model];
    assert.equal(s.additionalProperties, false, model);
    assert.equal(s.properties.days.maxItems, 365, model);
    const day = s.properties.days.items;
    assert.equal(day.additionalProperties, false, model);
    assert.deepEqual(day.required, ["date", ...metrics], model);
    assert.deepEqual(s.properties.totals.required, metrics, model);
    assert.deepEqual(
      Object.keys(day.properties),
      ["date", ...metrics, ...optional],
      model,
    );
    assert.deepEqual(
      Object.keys(s.properties.totals.properties),
      [...metrics, ...optional],
      model,
    );
  }
  // readers is exactly the DG-205 answer's list, never required.
  assert.deepEqual(
    schemas.AssetActivity.properties.readers,
    schemas.AssetViews.properties.readers,
  );
  assert.ok(!schemas.AssetActivity.required.includes("readers"));
  assert.ok(!("readers" in schemas.PersonalActivity.properties));
  assert.ok(!("readers" in schemas.PlatformStatistics.properties));
  // Day rows and totals pass the models the services validate with.
  const day = {
    date: "2026-10-27",
    viewsUser: 2,
    viewsMcp: 1,
    uniqueViewers: 1,
    commentsCreated: 0,
    commentsResolved: 0,
    revisions: 3,
  };
  const { date: _date, ...totals } = day;
  validateManagedModel("AssetActivity", {
    documentId: sample,
    window: "1d",
    days: [day],
    totals,
  });
  assert.throws(() =>
    validateManagedModel("AssetActivity", {
      documentId: sample,
      window: "1d",
      days: [{ ...day, extra: 1 }],
      totals,
    }),
  );
  // The publication-only answer: views only.
  const views = ({
    commentsCreated: _created,
    commentsResolved: _resolved,
    revisions: _revisions,
    ...rest
  }) => rest;
  validateManagedModel("AssetActivity", {
    documentId: sample,
    window: "1d",
    days: [views(day)],
    totals: views(totals),
  });
});

test("DG-256 product operations: mounted, closed shapes and preconditions", () => {
  const sample = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";
  const productOps = operations.filter((op) =>
    op.path.startsWith("/api/v1/products"),
  );
  assert.deepEqual(
    productOps.map((op) => `${op.method.toUpperCase()} ${op.path}`).sort(),
    Object.keys(PRODUCT_ROUTES).sort(),
  );
  for (const op of productOps) {
    const key = `${op.method.toUpperCase()} ${op.path}`;
    assert.equal(op["x-status"], "implemented", key);
    // DG-258 adds the product's uses; DG-259 the create from a catalog entry; DG-257 the edits; DG-314 attributes and the catalog binding.
    const edit = Object.hasOwn(PRODUCT_EDITS, op.operationId);
    assert.equal(
      op["x-work-item"],
      op.operationId === "listProductUses"
        ? "DG-258"
        : op.operationId === "createProductFromCatalog"
          ? "DG-259"
          : ["setProductAttributes", "setProductCatalog"].includes(
                op.operationId,
              )
            ? "DG-314"
            : edit
              ? "DG-257"
              : "DG-256",
      key,
    );
    const route = managedRoute(
      op.path.replace(/\{[^}]+\}/g, sample),
      op.method.toUpperCase(),
    );
    assert.equal(route?.name, PRODUCT_ROUTES[key], key);
    const names = op.parameters.map(resolve).map((item) => item.name);
    // Only the DG-257 edits take If-Match; the create and the edits have a
    // body.
    assert.equal(names.includes("If-Match"), edit, key);
    assert.equal(Boolean(op.requestBody), op.method !== "get", key);
    assert.equal(route.maxBodyBytes !== undefined, op.method !== "get", key);
    if (edit) {
      assert.equal(op.method, "put", key);
      assert.equal(op["x-precondition-resource"], "document", key);
      assert.equal(op["x-authorization-action"], "document.write", key);
      assert.equal(
        op.requestBody.content["application/json"].schema.$ref,
        `#/components/schemas/${PRODUCT_EDITS[op.operationId]}`,
        key,
      );
      assert.equal(
        op.responses["200"].content["application/json"].schema.$ref,
        "#/components/schemas/ProductResolved",
        key,
      );
      assert.ok(op.responses["200"].headers.ETag, key);
      for (const status of ["403", "404", "412", "422", "428"])
        assert.ok(op.responses[status], `${key} ${status}`);
    }
    if (op.method !== "get")
      assert.ok(
        names.includes("X-CSRF-Token") && names.includes("Origin"),
        key,
      );
  }
  const byId = (id) => productOps.find((op) => op.operationId === id);
  assert.deepEqual(
    byId("listProducts")
      .parameters.map(resolve)
      .map((item) => item.name)
      .sort(),
    ["depth", "include", "root"],
  );
  const body = (op, status) =>
    op.responses[status].content["application/json"].schema.$ref;
  assert.equal(
    body(byId("listProducts"), "200"),
    "#/components/schemas/ProductTree",
  );
  assert.equal(
    body(byId("getProduct"), "200"),
    "#/components/schemas/ProductResolved",
  );
  assert.ok(byId("getProduct").responses["200"].headers.ETag);
  assert.equal(
    body(byId("createProduct"), "201"),
    "#/components/schemas/ProductCreated",
  );
  assert.ok(byId("createProduct").responses["201"].headers.ETag);
  assert.equal(
    body(byId("createProductFromCatalog"), "201"),
    "#/components/schemas/ProductFromCatalogCreated",
  );
  assert.ok(!byId("createProductFromCatalog").responses["201"].headers.ETag);
  assert.deepEqual(schemas.CreateProductFromCatalog.required, [
    "parentFolderId",
    "catalog",
  ]);
  assert.deepEqual(schemas.ProductFromCatalogCreated.required, [
    "documentId",
    "folderId",
    "iconDocumentId",
    "icon",
  ]);
  assert.deepEqual(schemas.CreateProduct.required, [
    "parentFolderId",
    "name",
    "slug",
  ]);
  for (const name of [
    "CreateProduct",
    "ProductCreated",
    "ProductTree",
    "FolderProduct",
    "ProductNode",
    "ProductGroupNode",
    "ProductResolved",
    "CreateProductFromCatalog",
    "ProductFromCatalogCreated",
  ]) {
    assert.equal(schemas[name].additionalProperties, false, name);
    if (!["CreateProduct", "ProductFromCatalogCreated"].includes(name))
      assert.deepEqual(
        [...schemas[name].required].sort(),
        Object.keys(schemas[name].properties)
          // DG-314: only `include` adds these to a product node. DG-338 (contract 1.7.0): only
          // a product page's `children` carry `icon`; the tree and `parent` never do.
          .filter(
            (key) =>
              name !== "ProductNode" ||
              !["attributes", "gallery", "defaults", "icon"].includes(key),
          )
          .sort(),
        name,
      );
  }
  // DG-338 (contract 1.7.0): a listed product's icon document, as the reader may see it, is
  // additive: optional, a ProductAsset or null.
  for (const name of ["ProductNode", "ProjectProduct"]) {
    assert.deepEqual(
      schemas[name].properties.icon.anyOf,
      [{ $ref: "#/components/schemas/ProductAsset" }, { type: "null" }],
      name,
    );
    assert.equal(schemas[name].required.includes("icon"), false, name);
  }
  assert.equal(
    schemas.Folder.properties.product.$ref,
    "#/components/schemas/FolderProduct",
  );
  // A reader of the publication alone gets no ETag (no draft version).
  assert.deepEqual(schemas.ProductResolved.properties.etag.anyOf[1], {
    type: "null",
  });
  const node = {
    folderId: sample,
    documentId: sample,
    name: "Atlas",
    slug: "atlas",
    summary: null,
    iconDocumentId: null,
    iconCatalog: null,
    catalog: null,
    childCount: 0,
    children: [],
  };
  validateManagedModel("ProductTree", {
    tree: [
      { ...node, childCount: 1, children: [node] },
      { folderId: sample, name: "Group", group: true, children: [node] },
    ],
  });
  assert.throws(() =>
    validateManagedModel("ProductTree", {
      tree: [{ folderId: sample, name: "Group", group: false, children: [] }],
    }),
  );
  // DG-314: `include` adds attributes, gallery and defaults, each closed.
  const included = {
    ...node,
    attributes: { tier: "gold", regions: ["EU", 2, true] },
    gallery: [sample],
    defaults: {
      icon: sample,
      illustration: null,
      documentation: null,
      presentation: null,
    },
  };
  validateManagedModel("ProductTree", { tree: [included] });
  for (const bad of [
    { ...included, attributes: { Tier: "gold" } },
    { ...included, attributes: { tier: { nested: true } } },
    { ...included, gallery: ["ws/" + sample] },
    { ...included, defaults: { icon: sample } },
    { ...included, defaults: { ...included.defaults, people: null } },
  ])
    assert.throws(
      () => validateManagedModel("ProductTree", { tree: [bad] }),
      JSON.stringify(bad),
    );
  // The requests bound their shape only: the server checks every value.
  validateManagedModel("SetProductAttributes", {
    attributes: { "Bad Key": { nested: true }, x: null },
    merge: true,
    dryRun: false,
  });
  for (const bad of [
    {},
    { attributes: [] },
    { attributes: {}, extra: 1 },
    { attributes: {}, merge: "yes" },
  ])
    assert.throws(() => validateManagedModel("SetProductAttributes", bad));
  validateManagedModel("SetProductCatalog", { catalog: null, dryRun: true });
  for (const bad of [
    {},
    { catalog: "" },
    { catalog: 1 },
    { catalog: null, x: 1 },
  ])
    assert.throws(() => validateManagedModel("SetProductCatalog", bad));
  // DG-311: a catalog entry icon is `iconCatalog`, beside a null
  // iconDocumentId; only catalog/<vendor>/<entry>, and the key is required.
  validateManagedModel("ProductTree", {
    tree: [{ ...node, iconCatalog: "catalog/acme/acme-sense" }],
  });
  for (const bad of [
    { ...node, iconCatalog: "foo/bar" },
    { ...node, iconCatalog: "catalog/acme/platform/mcp-server" },
    { ...node, iconCatalog: "ws/" + sample },
    { ...node, iconCatalog: undefined },
  ])
    assert.throws(
      () =>
        validateManagedModel("ProductTree", {
          tree: [JSON.parse(JSON.stringify(bad))],
        }),
      JSON.stringify(bad),
    );
  for (const name of ["FolderProfile", "FolderProduct", "ProductNode"])
    assert.ok(schemas[name].required.includes("iconCatalog"), name);
  assert.ok(
    schemas.ProductResolved.properties.product.required.includes("iconCatalog"),
  );
  // DG-258 (RS-22 contract §6): the uses page, its frozen query and shapes.
  assert.deepEqual(
    byId("listProductUses")
      .parameters.map(resolve)
      .map((item) => item.name)
      .sort(),
    ["cursor", "documentId", "limit", "subproducts", "via"],
  );
  assert.equal(
    body(byId("listProductUses"), "200"),
    "#/components/schemas/ProductUses",
  );
  for (const name of ["ProductUseEntry", "ProductUseCounts", "ProductUseCount"])
    assert.deepEqual(
      [...schemas[name].required].sort(),
      Object.keys(schemas[name].properties).sort(),
      name,
    );
  assert.deepEqual(schemas.ProductUses.required, ["items", "nextCursor"]);
  const use = {
    documentId: sample,
    kind: "diagram",
    title: "Flow",
    latest: true,
    published: false,
    via: "catalog",
    productDocumentId: sample,
  };
  const counts = {
    product: { count: 0, capped: false },
    catalog: { count: 1, capped: false },
    asset: { count: 100, capped: true },
  };
  validateManagedModel("ProductUses", {
    items: [use],
    nextCursor: null,
    counts,
  });
  validateManagedModel("ProductUses", { items: [use], nextCursor: "c" });
  for (const bad of [
    { items: [{ ...use, via: "project" }], nextCursor: null },
    { items: [{ ...use, productDocumentId: undefined }], nextCursor: null },
    { items: [], nextCursor: null, counts: { ...counts, asset: undefined } },
    {
      items: [],
      nextCursor: null,
      counts: { ...counts, asset: { count: 101, capped: true } },
    },
  ])
    assert.throws(() =>
      validateManagedModel("ProductUses", JSON.parse(JSON.stringify(bad))),
    );
  // DG-257 (RS-22 contract §6): the edit bodies, closed, every key required
  // (DG-311: SetProductDefault's `documentId` and `catalog` are one of two).
  for (const name of new Set(Object.values(PRODUCT_EDITS))) {
    assert.equal(schemas[name].additionalProperties, false, name);
    if (name === "SetProductDefault") {
      assert.deepEqual(schemas[name].required, ["kind"]);
      assert.deepEqual(
        schemas[name].oneOf.map((branch) => branch.required),
        [["documentId"], ["catalog"]],
      );
      continue;
    }
    // DG-314: `merge` and `dryRun` are optional flags (default false).
    assert.deepEqual(
      [...schemas[name].required].sort(),
      Object.keys(schemas[name].properties)
        .filter((key) => !["merge", "dryRun"].includes(key))
        .sort(),
      name,
    );
  }
  assert.deepEqual(schemas.SetProductDefault.properties.kind.enum, [
    "icon",
    "illustration",
    "documentation",
    "presentation",
  ]);
  validateManagedModel("SetProductDefault", {
    kind: "icon",
    documentId: sample,
  });
  validateManagedModel("SetProductDefault", {
    kind: "presentation",
    documentId: null,
  });
  // DG-311: the icon may name a catalog entry instead of an asset.
  validateManagedModel("SetProductDefault", {
    kind: "icon",
    catalog: "catalog/acme/acme-sense",
  });
  validateManagedModel("SetProductPeople", {
    category: "product-manager",
    subjects: [sample],
  });
  validateManagedModel("SetProductPeople", {
    category: "partner-manager",
    subjects: [],
  });
  // DG-257: a person chosen from the directory, beside a subject id.
  validateManagedModel("SetProductPeople", {
    category: "specialist",
    subjects: [sample, { type: "user", tenantId: sample, objectId: sample }],
  });
  validateManagedModel("SetProductDocuments", { documentIds: [sample] });
  validateManagedModel("SetProductDocuments", { documentIds: [] });
  for (const [name, bad] of [
    ["SetProductDefault", { kind: "logo", documentId: sample }],
    ["SetProductDefault", { kind: "icon" }],
    ["SetProductDefault", { kind: "icon", documentId: "x", extra: 1 }],
    // DG-311: catalog only for the icon, never beside documentId, and
    // only catalog/<vendor>/<entry>.
    ["SetProductDefault", { kind: "illustration", catalog: "catalog/a/b" }],
    [
      "SetProductDefault",
      { kind: "icon", documentId: sample, catalog: "catalog/a/b" },
    ],
    [
      "SetProductDefault",
      { kind: "icon", documentId: null, catalog: "catalog/a/b" },
    ],
    ["SetProductDefault", { kind: "icon", catalog: "foo/bar" }],
    ["SetProductDefault", { kind: "icon", catalog: "catalog/a/b/c" }],
    ["SetProductDefault", { kind: "icon", catalog: "catalog/A/b" }],
    ["SetProductDefault", { kind: "icon", catalog: null }],
    ["SetProductPeople", { category: "Product", subjects: [] }],
    ["SetProductPeople", { category: "a".repeat(33), subjects: [] }],
    ["SetProductPeople", { category: "pm", subjects: ["a", "a"] }],
    ["SetProductPeople", { category: "pm", subjects: [""] }],
    ["SetProductPeople", { category: "pm", subjects: [{ type: "user" }] }],
    [
      "SetProductPeople",
      {
        category: "pm",
        subjects: [{ type: "group", tenantId: sample, objectId: sample }],
      },
    ],
    [
      "SetProductPeople",
      {
        category: "pm",
        subjects: Array.from({ length: 65 }, (_, i) => `${i}`),
      },
    ],
    ["SetProductDocuments", { documentIds: [sample, sample] }],
    [
      "SetProductDocuments",
      {
        documentIds: Array.from(
          { length: 257 },
          (_, i) => `${sample.slice(0, -3)}${String(i).padStart(3, "0")}`,
        ),
      },
    ],
    ["SetProductDocuments", {}],
  ])
    assert.throws(() => validateManagedModel(name, bad), name);
});

/** The project routes DG-261 and DG-262 added; every other one is DG-260's. */
const PROJECT_WORK_ITEMS = {
  "PUT /api/v1/projects/{documentId}/stage": "DG-261",
  "PUT /api/v1/projects/{documentId}/contributors": "DG-262",
  "PUT /api/v1/projects/{documentId}/owner": "DG-262",
  "GET /api/v1/projects/{documentId}/applications": "DG-262",
  "POST /api/v1/projects/{documentId}/applications": "DG-262",
  "POST /api/v1/projects/{documentId}/applications/{applicationId}/decision":
    "DG-262",
  "PUT /api/v1/projects/{documentId}/follow": "DG-262",
  "DELETE /api/v1/projects/{documentId}/follow": "DG-262",
};
/** The project writes that answer the project file's new ETag (If-Match). */
const PROJECT_IF_MATCH = new Set([
  "PUT /api/v1/projects/{documentId}",
  "PUT /api/v1/projects/{documentId}/stage",
  "PUT /api/v1/projects/{documentId}/contributors",
  "PUT /api/v1/projects/{documentId}/owner",
]);
/** The project operations without a request body (reads and follows). */
const PROJECT_BODYLESS = new Set([
  "PUT /api/v1/projects/{documentId}/follow",
  "DELETE /api/v1/projects/{documentId}/follow",
]);

test("DG-260/261/262 project operations: mounted, closed shapes and preconditions", () => {
  const sample = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";
  const projectOps = operations.filter((op) =>
    op.path.startsWith("/api/v1/projects"),
  );
  assert.deepEqual(
    projectOps.map((op) => `${op.method.toUpperCase()} ${op.path}`).sort(),
    Object.keys(PROJECT_ROUTES).sort(),
  );
  for (const op of projectOps) {
    const key = `${op.method.toUpperCase()} ${op.path}`;
    assert.equal(op["x-status"], "implemented", key);
    assert.equal(op["x-work-item"], PROJECT_WORK_ITEMS[key] ?? "DG-260", key);
    const route = managedRoute(
      op.path.replace(/\{[^}]+\}/g, sample),
      op.method.toUpperCase(),
    );
    assert.equal(route?.name, PROJECT_ROUTES[key], key);
    const names = op.parameters.map(resolve).map((item) => item.name);
    // Only the PUTs that save the project file take If-Match; the reads
    // and the follows take no body.
    assert.equal(names.includes("If-Match"), PROJECT_IF_MATCH.has(key), key);
    const body = op.method !== "get" && !PROJECT_BODYLESS.has(key);
    assert.equal(Boolean(op.requestBody), body, key);
    assert.equal(route.maxBodyBytes !== undefined, body, key);
    // Every write is a cookie session write: CSRF and Origin.
    if (op.method !== "get")
      assert.ok(
        names.includes("X-CSRF-Token") && names.includes("Origin"),
        key,
      );
  }
  const list = projectOps.find((op) => op.operationId === "listProjects");
  assert.deepEqual(
    list.parameters
      .map(resolve)
      .map((item) => item.name)
      .sort(),
    [
      "archived",
      "cursor",
      "limit",
      "owner",
      "product",
      "q",
      "scope",
      "stage",
      "tag",
      "type",
    ],
  );
  assert.equal(
    list.responses["200"].content["application/json"].schema.$ref,
    "#/components/schemas/ProjectPage",
  );
  const create = projectOps.find((op) => op.operationId === "createProject");
  assert.ok(create.responses["201"].headers.ETag);
  assert.deepEqual(schemas.ProjectCreated.required, ["folder", "document"]);
  assert.deepEqual(schemas.CreateProject.required, [
    "parentFolderId",
    "name",
    "slug",
    "type",
  ]);
  // contributors and stage are written by their own flows (DG-261, DG-262).
  assert.equal(schemas.SetProject.additionalProperties, false);
  assert.ok(!("contributors" in schemas.SetProject.properties));
  assert.ok(!("stage" in schemas.SetProject.properties));
  assert.equal(schemas.SetProject.minProperties, 1);
  // DG-261: the stage move is its own closed body; reason only with archived.
  const stage = projectOps.find((op) => op.operationId === "setProjectStage");
  assert.equal(
    stage.requestBody.content["application/json"].schema.$ref,
    "#/components/schemas/SetProjectStage",
  );
  assert.equal(
    stage.responses["200"].content["application/json"].schema.$ref,
    "#/components/schemas/ProjectResolved",
  );
  assert.ok(stage.responses["200"].headers.ETag);
  for (const status of ["400", "403", "404", "412", "428"])
    assert.ok(stage.responses[status], status);
  assert.equal(schemas.SetProjectStage.additionalProperties, false);
  assert.deepEqual(schemas.SetProjectStage.required, ["stage"]);
  assert.deepEqual(schemas.SetProjectStage.properties.stage.enum, [
    "planning",
    "building",
    "testing",
    "released",
    "archived",
  ]);
  assert.equal(schemas.SetProjectStage.properties.reason.maxLength, 500);
  for (const name of [
    "ProjectCard",
    "ProjectResolved",
    "ProductAsset",
    "ProductPicture",
  ]) {
    assert.equal(schemas[name].additionalProperties, false, name);
    assert.deepEqual(
      [...schemas[name].required].sort(),
      Object.keys(schemas[name].properties).sort(),
      name,
    );
  }
  // A reader of the publication alone gets no ETag (no draft version).
  assert.deepEqual(schemas.ProjectCard.properties.etag.anyOf[1], {
    type: "null",
  });
  assert.deepEqual(schemas.ProjectResolved.properties.etag.anyOf[1], {
    type: "null",
  });
  // DG-262: the open applications (managers only), follows and people.
  assert.equal(
    schemas.ProjectResolved.properties.applications.properties.open.items.$ref,
    "#/components/schemas/Application",
  );
  assert.equal(
    schemas.ProjectResolved.properties.applications.properties.open.maxItems,
    1000,
  );
  // The list's card says whether the caller follows, so the board's Follow
  // shows it; a read-only card (the ::project embed) has null.
  assert.deepEqual(schemas.ProjectCard.properties.following.anyOf, [
    { type: "boolean" },
    { type: "null" },
  ]);
  assert.ok(schemas.ProjectResolved.required.includes("following"));
  for (const name of [
    "Application",
    "ApplicationList",
    "ApplyToProject",
    "DecideApplication",
    "SetProjectContributors",
    "SetProjectOwner",
    "ProjectFollow",
    "AddProjectRelease",
  ])
    assert.equal(schemas[name].additionalProperties, false, name);
  assert.deepEqual(schemas.ApplicationList.required, ["items", "nextCursor"]);
  assert.deepEqual(schemas.ApplicationList.properties.nextCursor, {
    type: "null",
    description: schemas.ApplicationList.properties.nextCursor.description,
  });
  assert.deepEqual(
    [...schemas.Application.required].sort(),
    Object.keys(schemas.Application.properties).sort(),
  );
  assert.deepEqual(schemas.DecideApplication.properties.decision.enum, [
    "approve",
    "decline",
    "withdraw",
  ]);
  assert.equal(schemas.ApplyToProject.properties.note.maxLength, 1000);
  assert.deepEqual(schemas.SetProjectOwner.required, ["subject"]);
  assert.equal(
    schemas.SetProjectContributors.properties.subjects.uniqueItems,
    true,
  );
  // A project person is a subject id or a colleague chosen from the directory.
  const someone = "4b3c1d2e-5f60-4a7b-8c9d-0e1f2a3b4c5d";
  const chosen = { type: "user", tenantId: someone, objectId: someone };
  validateManagedModel("SetProjectContributors", {
    subjects: [someone, chosen],
  });
  validateManagedModel("SetProjectOwner", { subject: someone });
  validateManagedModel("SetProjectOwner", { subject: chosen });
  for (const [name, bad] of [
    ["SetProjectContributors", { subjects: ["nope"] }],
    ["SetProjectContributors", { subjects: [someone, someone] }],
    ["SetProjectContributors", { subjects: [chosen, chosen] }],
    ["SetProjectContributors", { subjects: [{ type: "user" }] }],
    ["SetProjectOwner", { subject: { ...chosen, type: "group" } }],
    ["SetProjectOwner", { subject: { ...chosen, extra: 1 } }],
  ])
    assert.throws(
      () => validateManagedModel(name, bad),
      undefined,
      JSON.stringify(bad),
    );
  const op = (id) => projectOps.find((item) => item.operationId === id);
  const json = (response) => response.content["application/json"].schema.$ref;
  assert.equal(
    json(op("applyToProject").responses["201"]),
    "#/components/schemas/Application",
  );
  assert.equal(
    json(op("decideApplication").responses["200"]),
    "#/components/schemas/Application",
  );
  assert.equal(
    json(op("listApplications").responses["200"]),
    "#/components/schemas/ApplicationList",
  );
  for (const id of ["followProject", "unfollowProject"])
    assert.equal(
      json(op(id).responses["200"]),
      "#/components/schemas/ProjectFollow",
      id,
    );
  for (const id of ["setProjectContributors", "setProjectOwner"]) {
    assert.equal(
      json(op(id).responses["200"]),
      "#/components/schemas/ProjectResolved",
      id,
    );
    assert.ok(op(id).responses["200"].headers.ETag, id);
  }
  assert.equal(
    projectOps.find((op) => op.operationId === "listProjectUses").responses[
      "200"
    ].content["application/json"].schema.$ref,
    "#/components/schemas/DocumentUsedIn",
  );
});

// DG-584: the rows API of a table (RS-45 contract, section 6.2).
const TABLE_ROW_ROUTES = {
  "GET /api/v1/tables/{tableId}/rows": "table-rows-list",
  "POST /api/v1/tables/{tableId}/rows/query": "table-rows-query",
  "POST /api/v1/tables/{tableId}/rows": "table-rows-add",
  "PATCH /api/v1/tables/{tableId}/rows": "table-rows-change",
  "DELETE /api/v1/tables/{tableId}/rows": "table-rows-delete",
};

// DG-593: the rows of a chart that reads a table.
const CHART_ROW_ROUTES = {
  "GET /api/v1/charts/{documentId}/rows": "chart-rows",
  // Of the chart a request itself submits, asked by the request.
  "GET /api/v1/proposals/{proposalId}/chart-rows": "proposal-chart-rows",
};

// DG-585: the people a person cell can name.
const TABLE_PEOPLE_ROUTES = {
  "GET /api/v1/tables/{tableId}/people": "table-people",
};

// DG-586: the offer to connect a column to the table its names are in.
const TABLE_OFFER_ROUTES = {
  "GET /api/v1/tables/{tableId}/offers": "table-offers",
  "GET /api/v1/tables/{tableId}/linking-columns": "table-linking-columns",
  "POST /api/v1/tables/{tableId}/offers/dismiss": "table-offer-dismiss",
};

// DG-588: a table on its way to Public.
const TABLE_PUBLISH_ROUTES = {
  "GET /api/v1/tables/{tableId}/publish-plan": "table-publish-plan",
  "GET /api/v1/proposals/{proposalId}/table": "proposal-table",
};

// DG-587: a workbook and the tables that belong together.
const WORKBOOK_ROUTES = {
  "POST /api/v1/workbooks": "workbooks-create",
  "GET /api/v1/table-templates": "table-templates",
  "POST /api/v1/documents/{documentId}/template": "documents-template",
  "GET /api/v1/documents/{documentId}/tables": "documents-tables",
  "POST /api/v1/documents/{documentId}/tables": "documents-tables-add",
  "POST /api/v1/tables/{tableId}/workbook": "tables-workbook",
  "POST /api/v1/tables/{tableId}/stand-alone": "tables-stand-alone",
};

// DG-591: what a download may hold, its rows, and the owner's switch.
const TABLE_DOWNLOAD_ROUTES = {
  "POST /api/v1/tables/{tableId}/download-plan": "table-download-plan",
  "POST /api/v1/workbooks/{workbookId}/download-plan": "workbook-download-plan",
  "POST /api/v1/tables/{tableId}/download-rows": "table-download-rows",
  "GET /api/v1/documents/{documentId}/download-setting":
    "document-download-setting",
  "PUT /api/v1/documents/{documentId}/download-setting":
    "document-download-setting-set",
};

// DG-592: an Excel or CSV file sent in parts, its plan, and the workbook made from both.
const TABLE_IMPORT_ROUTES = {
  "POST /api/v1/folders/{folderId}/table-imports": "table-import-start",
  "GET /api/v1/folders/{folderId}/table-imports/{importId}":
    "table-import-read",
  "DELETE /api/v1/folders/{folderId}/table-imports/{importId}":
    "table-import-stop",
  "PUT /api/v1/folders/{folderId}/table-imports/{importId}/parts/{number}":
    "table-import-part",
  "POST /api/v1/folders/{folderId}/table-imports/{importId}/finish":
    "table-import-finish",
  "POST /api/v1/folders/{folderId}/table-imports/{importId}/commit":
    "table-import-commit",
};

// DG-615: erasing rows for good (asserted in its own test below).
const TABLE_ERASURE_ROUTES = {
  "POST /api/v1/tables/{tableId}/rows/erase": "table-rows-erase",
};

// Undeleting rows by id (asserted in its own test below).
const TABLE_UNDELETE_ROUTES = {
  "POST /api/v1/tables/{tableId}/rows/undelete": "table-rows-undelete",
};

// DG-615 (milestones 3 and 4): my answers and the administrator's erase of
// one person's answers (asserted in their own test below).
const TABLE_ANSWER_ROUTES = {
  "GET /api/v1/me/answers": "me-answers-list",
  "GET /api/v1/me/answers/export": "me-answers-export",
  "POST /api/v1/me/answers/erase": "me-answers-erase",
  "GET /api/v1/admin/users/{subjectId}/answers": "admin-users-answers",
  "POST /api/v1/admin/users/{subjectId}/answers/erase":
    "admin-users-answers-erase",
};

// DG-590: answering a form (asserted in its own test below).
const FORM_ROUTES = {
  "GET /api/v1/forms/{formId}/fill": "form-fill",
  "POST /api/v1/forms/{formId}/answers": "form-answer-send",
  "PUT /api/v1/forms/{formId}/answers/{answerId}": "form-answer-change",
  "GET /api/v1/forms/{formId}/totals": "form-totals",
};

test("DG-590 form answers: mounted, decided on the form, the refusals, no tool yet", () => {
  const sample = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";
  const ops = operations.filter((op) =>
    FORM_OPERATIONS.includes(op.operationId),
  );
  assert.deepEqual(
    ops.map((op) => `${op.method.toUpperCase()} ${op.path}`).sort(),
    Object.keys(FORM_ROUTES).sort(),
  );
  for (const op of ops) {
    const key = `${op.method.toUpperCase()} ${op.path}`;
    const route = managedRoute(
      op.path.replace(/\{[^}]+\}/g, sample),
      op.method.toUpperCase(),
    );
    assert.equal(route?.name, FORM_ROUTES[key], key);
    assert.equal(op["x-status"], "implemented", key);
    assert.equal(op["x-work-item"], "DG-590", key);
    assert.equal(op["x-authorization-action"], "form.answer", key);
    assert.deepEqual(
      op.security,
      [{ managedSession: [] }, { personalApiKey: [] }],
      key,
    );
    for (const code of [400, 401, 403, 404, 429, 500, 503])
      assert.ok(op.responses[code], `${key}: ${code}`);
    const refs = (op.parameters ?? []).map((p) => p.$ref).filter(Boolean);
    if (op.method !== "get") {
      assert.ok(op.responses[409], key);
      for (const name of ["Csrf", "Origin"])
        assert.ok(refs.includes(`#/components/parameters/${name}`), key);
    }
  }
  assert.ok(POLICY_ACTIONS.includes("form.answer"));
  assert.ok(actions["form.answer"]);
  for (const code of ["form-closed", "already-answered", "invalid-answer"])
    assert.ok(schemas.Error.properties.code.description.includes(code), code);
  assert.deepEqual(Object.keys(schemas.FormAnswerSent.properties), ["sent"]);
  const mcp = contract["x-managed-mcp"];
  assert.deepEqual(
    mcp.exclusions.planned.find(({ family }) => family === "form-answers")
      .operations,
    [...FORM_OPERATIONS],
  );
});

test("DG-615 answers: mounted, decided credentials, erasure-off, admin counts only, on the table tool", () => {
  const sample = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";
  const ops = operations.filter(
    (op) =>
      TABLE_ANSWER_OPERATIONS.includes(op.operationId) ||
      ADMIN_ANSWER_OPERATIONS.includes(op.operationId),
  );
  assert.deepEqual(
    ops.map((op) => `${op.method.toUpperCase()} ${op.path}`).sort(),
    Object.keys(TABLE_ANSWER_ROUTES).sort(),
  );
  for (const op of ops) {
    const key = `${op.method.toUpperCase()} ${op.path}`;
    const route = managedRoute(
      op.path.replace(/\{[^}]+\}/g, sample),
      op.method.toUpperCase(),
    );
    assert.equal(route?.name, TABLE_ANSWER_ROUTES[key], key);
    assert.equal(op["x-status"], "implemented", key);
    assert.equal(op["x-work-item"], "DG-615", key);
    assert.deepEqual(
      op.security,
      ADMIN_ANSWER_OPERATIONS.includes(op.operationId)
        ? [{ managedSession: [] }]
        : [{ managedSession: [] }, { personalApiKey: [] }],
      key,
    );
  }
  const byId = Object.fromEntries(ops.map((op) => [op.operationId, op]));
  for (const id of ["eraseMyAnswers", "eraseAdminUserAnswers"])
    assert.ok(byId[id].responses["409"], `${id}: erasure-off is 409`);
  assert.ok(byId.exportMyAnswers.responses["422"], "too-many-answers");
  assert.ok(byId.eraseMyAnswers.responses["403"], "not-own-answer");
  // The administrator sees numbers only: no title, table or row id, no cell.
  const counts = JSON.stringify(contract.components.schemas.AdminUserAnswers);
  for (const word of ["title", "tableId", "rowId", "cells"])
    assert.ok(!counts.includes(`"${word}"`), word);
  const tableTool = contract["x-managed-mcp"].tools.find(
    (tool) => tool.name === "table",
  );
  for (const operationId of ["listMyAnswers", "eraseMyAnswers"])
    assert.ok(tableTool.operations.includes(operationId), operationId);
});

test("DG-586 table offers: mounted, session or one API key, read by document.read and declined by document.write", () => {
  const sample = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";
  const ops = operations.filter((op) =>
    TABLE_OFFER_OPERATIONS.includes(op.operationId),
  );
  assert.deepEqual(
    ops.map((op) => `${op.method.toUpperCase()} ${op.path}`),
    Object.keys(TABLE_OFFER_ROUTES),
  );
  for (const op of ops) {
    assert.equal(
      managedRoute(
        op.path.replace(/\{[^}]+\}/g, sample),
        op.method.toUpperCase(),
      )?.name,
      TABLE_OFFER_ROUTES[`${op.method.toUpperCase()} ${op.path}`],
    );
    assert.equal(op["x-work-item"], "DG-586");
    assert.deepEqual(op.security, [
      { managedSession: [] },
      { personalApiKey: [] },
    ]);
  }
  assert.deepEqual(
    ops.map((op) => op["x-authorization-action"]),
    ["document.read", "document.read", "document.write"],
  );
  assert.deepEqual(
    contract.components.schemas.TableOfferDismissalRequest.required,
    ["key", "table"],
  );
});

test("DG-588 a table on its way to Public: mounted, session or one API key, read by its author and its reviewers", () => {
  const sample = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";
  const ops = Object.keys(TABLE_PUBLISH_ROUTES).map((key) => {
    const op = operations.find(
      (one) => `${one.method.toUpperCase()} ${one.path}` === key,
    );
    assert.ok(op, key);
    assert.equal(
      managedRoute(op.path.replace(/\{[^}]+\}/g, sample), "GET")?.name,
      TABLE_PUBLISH_ROUTES[key],
    );
    assert.equal(op["x-work-item"], "DG-588");
    assert.deepEqual(op.security, [
      { managedSession: [] },
      { personalApiKey: [] },
    ]);
    return op;
  });
  assert.deepEqual(
    ops.map((op) => [op.operationId, op["x-authorization-action"]]),
    [
      ["readTablePublishPlan", "document.write"],
      ["readProposalTable", "proposal.read"],
    ],
  );
  // DG-593: the day of a source that is itself a fixed copy; a source read live has none.
  const reviewed = JSON.stringify(schemas.ProposalTable);
  const { required, properties } = schemas.TablePublishSource;
  assert.equal(properties.asOf.format, "date-time");
  assert.ok(!required.includes("asOf"));
  // Why values of different days cannot be shown: only where that is so.
  assert.equal(properties.notShown.type, "string");
  assert.ok(!required.includes("notShown"));
  assert.match(reviewed, /"asOf":\{"type":"string","format":"date-time"/);
  assert.doesNotMatch(reviewed, /"required":\[[^\]]*"asOf"/);
});

test("DG-587 workbooks: mounted, session only as for every document, at most 20 tables, If-Match on what moves a table", () => {
  const sample = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";
  const ops = operations.filter(
    (op) => WORKBOOK_ROUTES[`${op.method.toUpperCase()} ${op.path}`],
  );
  assert.equal(ops.length, Object.keys(WORKBOOK_ROUTES).length);
  for (const op of ops) {
    const key = `${op.method.toUpperCase()} ${op.path}`;
    assert.equal(
      managedRoute(
        op.path.replace(/\{[^}]+\}/g, sample),
        op.method.toUpperCase(),
      )?.name,
      WORKBOOK_ROUTES[key],
      key,
    );
    assert.equal(op["x-status"], "implemented", key);
    assert.equal(op["x-work-item"], "DG-587", key);
    assert.deepEqual(op.security, [{ managedSession: [] }], key);
    // A table that enters or leaves a workbook does so in the state its person saw.
    assert.equal(
      (op.parameters ?? []).some((p) => p.$ref?.endsWith("/IfMatch")),
      op.path.startsWith("/api/v1/tables/"),
      key,
    );
  }
  const table = { key: "a", yaml: "table: 1\n" };
  const make = (tables, extra = {}) => ({
    folderId: sample,
    yaml: "workbook: 1\n",
    rows: "empty",
    tables,
    ...extra,
  });
  validateManagedModel("CreateWorkbook", make([table]));
  for (const bad of [
    make([]),
    make(Array.from({ length: 21 }, (_, n) => ({ ...table, key: `t${n}` }))),
    make([{ ...table, key: "a b" }]),
    make([table], { rows: "some" }),
    make([table], { ownerId: sample }),
  ])
    assert.throws(() => validateManagedModel("CreateWorkbook", bad));
});

test("DG-591 downloads: mounted, session only, the download actions, If-Match on the switch alone", () => {
  const sample = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";
  const ops = operations.filter(
    (op) => TABLE_DOWNLOAD_ROUTES[`${op.method.toUpperCase()} ${op.path}`],
  );
  assert.equal(ops.length, Object.keys(TABLE_DOWNLOAD_ROUTES).length);
  for (const op of ops) {
    const key = `${op.method.toUpperCase()} ${op.path}`;
    assert.equal(
      managedRoute(
        op.path.replace(/\{[^}]+\}/g, sample),
        op.method.toUpperCase(),
      )?.name,
      TABLE_DOWNLOAD_ROUTES[key],
      key,
    );
    assert.equal(op["x-status"], "implemented", key);
    assert.equal(op["x-work-item"], "DG-591", key);
    assert.deepEqual(op.security, [{ managedSession: [] }], key);
    assert.equal(
      (op.parameters ?? []).some((p) => p.$ref?.endsWith("/IfMatch")),
      op.method === "put",
      key,
    );
  }
  const action = (id) =>
    ops.find((op) => op.operationId === id)["x-authorization-action"];
  for (const id of [
    "planTableDownload",
    "planWorkbookDownload",
    "listTableDownloadRows",
  ])
    assert.equal(action(id), "table.download", id);
  assert.equal(action("setDownloadSetting"), "table.download.manage");
});

test("DG-592 table imports: mounted, session only, document.create, a key on the start and the commit", () => {
  const sample = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";
  const ops = operations.filter(
    (op) => TABLE_IMPORT_ROUTES[`${op.method.toUpperCase()} ${op.path}`],
  );
  assert.equal(ops.length, Object.keys(TABLE_IMPORT_ROUTES).length);
  for (const op of ops) {
    const key = `${op.method.toUpperCase()} ${op.path}`;
    assert.equal(
      managedRoute(
        op.path.replace("{number}", "1").replace(/\{[^}]+\}/g, sample),
        op.method.toUpperCase(),
      )?.name,
      TABLE_IMPORT_ROUTES[key],
      key,
    );
    assert.equal(op["x-status"], "implemented", key);
    assert.equal(op["x-work-item"], "DG-592", key);
    assert.equal(op["x-authorization-action"], "document.create", key);
    assert.deepEqual(op.security, [{ managedSession: [] }], key);
    const refs = op.parameters.map((p) => p.$ref?.split("/").at(-1));
    assert.equal(
      refs.includes("IdempotencyKey"),
      ["startTableImport", "commitTableImport"].includes(op.operationId),
      key,
    );
    assert.equal(refs.includes("Csrf"), op.method !== "get", key);
    assert.equal(refs.includes("IfMatch"), false, key);
  }
  // Who reads the contract learns what the plan must never be taken for.
  const { TableImportPlan: plan, Error: error } = contract.components.schemas;
  const [comparison] = plan.properties.comparison.anyOf;
  assert.match(
    comparison.properties.causes.properties.items.items.properties.id
      .description,
    /no lasting identity/,
  );
  assert.match(
    plan.properties.suggestions.description,
    /Never among connections/,
  );
  assert.deepEqual(error.properties.import.required, ["importId", "folderId"]);
  assert.equal(error.properties.missingParts.type, "array");
});

test("DG-585 table people: mounted, session or one API key, table.rows.write, at most 20 of exactly three keys", () => {
  const sample = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";
  const ops = operations.filter((op) =>
    TABLE_PEOPLE_OPERATIONS.includes(op.operationId),
  );
  assert.deepEqual(
    ops.map((op) => `${op.method.toUpperCase()} ${op.path}`),
    Object.keys(TABLE_PEOPLE_ROUTES),
  );
  const [op] = ops;
  assert.equal(
    managedRoute(op.path.replace(/\{[^}]+\}/g, sample), "GET")?.name,
    "table-people",
  );
  assert.equal(op["x-status"], "implemented");
  assert.equal(op["x-work-item"], "DG-585");
  assert.equal(op["x-authorization-action"], "table.rows.write");
  assert.deepEqual(op.security, [
    { managedSession: [] },
    { personalApiKey: [] },
  ]);
  const q = op.parameters.find((p) => p.name === "q");
  assert.deepEqual(
    [q.in, q.required, q.schema.minLength, q.schema.maxLength],
    ["query", true, 2, 256],
  );
  for (const status of ["200", "400", "401", "403", "404", "429", "503"])
    assert.ok(op.responses[status], status);
  const body = contract.components.schemas.TablePeople;
  assert.equal(
    op.responses["200"].content["application/json"].schema.$ref,
    "#/components/schemas/TablePeople",
  );
  assert.equal(body.additionalProperties, false);
  assert.deepEqual(body.required, ["people"]);
  assert.equal(body.properties.people.maxItems, 20);
  const item = body.properties.people.items;
  assert.equal(item.additionalProperties, false);
  assert.deepEqual(item.required, ["id", "displayName", "email"]);
  assert.deepEqual(item.properties.email.type, ["string", "null"]);
});

test("DG-585 names in person cells: a rows page and a query answer people, names by id, never an email", () => {
  const schemas = contract.components.schemas;
  for (const name of ["TableRowsPage", "TableRowsQueryResult"]) {
    const body = schemas[name];
    assert.equal(body.additionalProperties, false, name);
    assert.ok(body.required.includes("people"), `${name} always has people`);
    const people = body.properties.people;
    assert.equal(people.type, "object", name);
    assert.equal(people.propertyNames.format, "uuid", name);
    // A name and nothing else: no object per person, so no email field.
    assert.deepEqual(people.additionalProperties.type, "string", name);
    assert.doesNotMatch(JSON.stringify(people.additionalProperties), /email/);
  }
  const answer = (operationId) =>
    operations.find((op) => op.operationId === operationId).responses["200"]
      .content["application/json"].schema.$ref;
  assert.equal(answer("listTableRows"), "#/components/schemas/TableRowsPage");
  assert.equal(
    answer("queryTableRows"),
    "#/components/schemas/TableRowsQueryResult",
  );
});

test("DG-593 chart rows: mounted, a read under the version's right, one of three answers, never stored", () => {
  const [[key, name]] = Object.entries(CHART_ROW_ROUTES);
  const [method, path] = key.split(" ");
  const op = operations.find((item) => item.operationId === "readChartRows");
  assert.equal(`${op.method.toUpperCase()} ${op.path}`, key);
  const sample = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";
  const route = managedRoute(path.replace(/\{[^}]+\}/g, sample), method);
  assert.equal(route?.name, name);
  assert.equal(op["x-work-item"], "DG-593");
  assert.equal(op["x-authorization-action"], "history.read");
  assert.deepEqual(
    op.parameters.map((p) => [p.name, p.in, p.required]),
    [
      ["documentId", "path", true],
      ["revisionId", "query", false],
      ["publicationId", "query", false],
      ["proposalId", "query", false],
    ],
  );
  for (const code of [400, 401, 403, 404, 422, 429, 500, 503])
    assert.ok(op.responses[code], String(code));
  assert.equal(
    op.responses[200].headers["Cache-Control"].schema.const,
    "no-store",
  );
  const { $ref } = op.responses[200].content["application/json"].schema;
  assert.equal($ref, "#/components/schemas/ChartRows");
  assert.deepEqual(
    schemas.ChartRows.oneOf.map((answer) => answer.properties.status.const),
    ["rows", "rows", "published", "unavailable"],
  );
  // Live rows, then fixed ones: only the live ones have a change number.
  const [live, fixed] = schemas.ChartRows.oneOf;
  assert.ok(live.required.includes("rowsVersion"));
  assert.ok(!("asOf" in live.properties));
  assert.ok(fixed.required.includes("asOf"));
  for (const key of ["rowsVersion", "changeSeq", "storeId"])
    assert.ok(!(key in fixed.properties), key);
  // The table is the stored chart's; what is closed, gone or missing is one answer. Only of a
  // request is the day with it, and only with the day the sentence that closed its rows.
  const closed = schemas.ChartRows.oneOf.at(-1);
  assert.deepEqual(Object.keys(closed.properties), [
    "status",
    "asOf",
    "cannotPublish",
  ]);
  assert.deepEqual(closed.required, ["status"]);
  assert.deepEqual(closed.dependentRequired, { cannotPublish: ["asOf"] });
  assert.equal(closed.additionalProperties, false);
  assert.ok(
    schemas.Error.properties.code.description.includes("too-large-to-draw"),
  );
});

test("DG-593 the rows of a submitted chart: asked by the request alone, and no answer has a place for a document", () => {
  const key = "GET /api/v1/proposals/{proposalId}/chart-rows";
  const op = operations.find(
    (item) => item.operationId === "readProposalChartRows",
  );
  assert.equal(`${op.method.toUpperCase()} ${op.path}`, key);
  const sample = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";
  const route = managedRoute(op.path.replace(/\{[^}]+\}/g, sample), "GET");
  assert.equal(route?.name, CHART_ROW_ROUTES[key]);
  assert.equal(op["x-work-item"], "DG-593");
  assert.equal(op["x-authorization-action"], "proposal.read");
  assert.deepEqual(
    op.parameters.map((p) => [p.name, p.in, p.required]),
    [["proposalId", "path", true]],
  );
  for (const code of [400, 401, 403, 404, 422, 429, 500, 503])
    assert.ok(op.responses[code], String(code));
  assert.equal(
    op.responses[200].headers["Cache-Control"].schema.const,
    "no-store",
  );
  const { $ref } = op.responses[200].content["application/json"].schema;
  assert.equal($ref, "#/components/schemas/ProposalChartRows");
  // The fixed rows and the unavailable answer of `ChartRows`, and nothing else.
  const answers = schemas.ProposalChartRows.oneOf.map((answer) => {
    const [, index] = /^#\/components\/schemas\/ChartRows\/oneOf\/(\d)$/.exec(
      answer.$ref,
    );
    return schemas.ChartRows.oneOf[index];
  });
  assert.deepEqual(
    answers.map((answer) => answer.properties.status.const),
    ["rows", "unavailable"],
  );
  for (const answer of answers) {
    assert.equal(answer.additionalProperties, false);
    assert.ok("asOf" in answer.properties);
    for (const name of ["documentId", "publicationId", "rowsVersion"])
      assert.ok(!(name in answer.properties), name);
  }
});

test("DG-584 rows API: mounted, session or one API key, decided actions, the rows refusals", () => {
  const sample = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";
  const rowOps = operations.filter(
    (op) =>
      op.path.startsWith("/api/v1/tables/") &&
      !TABLE_HISTORY_OPERATIONS.includes(op.operationId) &&
      !TABLE_PEOPLE_OPERATIONS.includes(op.operationId) &&
      !TABLE_OFFER_OPERATIONS.includes(op.operationId) &&
      !TABLE_PUBLISH_OPERATIONS.includes(op.operationId) &&
      // DG-587: what a table belongs to has its own test.
      !WORKBOOK_ROUTES[`${op.method.toUpperCase()} ${op.path}`] &&
      // DG-591: so have downloads.
      !TABLE_DOWNLOAD_ROUTES[`${op.method.toUpperCase()} ${op.path}`] &&
      !TABLE_ERASURE_OPERATIONS.includes(op.operationId) &&
      // DG-585: undelete has its own test, with its own refusals.
      !TABLE_UNDELETE_OPERATIONS.includes(op.operationId),
  );
  assert.deepEqual(
    rowOps.map((op) => `${op.method.toUpperCase()} ${op.path}`).sort(),
    Object.keys(TABLE_ROW_ROUTES).sort(),
  );
  for (const op of rowOps) {
    const key = `${op.method.toUpperCase()} ${op.path}`;
    const route = managedRoute(
      op.path.replace(/\{[^}]+\}/g, sample),
      op.method.toUpperCase(),
    );
    assert.equal(route?.name, TABLE_ROW_ROUTES[key], key);
    assert.equal(op["x-status"], "implemented", key);
    assert.equal(op["x-work-item"], "DG-584", key);
    assert.deepEqual(
      op.security,
      [{ managedSession: [] }, { personalApiKey: [] }],
      key,
    );
    assert.equal(
      op["x-authorization-action"],
      op.method === "get" || op.operationId === "queryTableRows"
        ? "document.read"
        : "table.rows.write",
      key,
    );
    for (const code of [400, 401, 403, 404, 429, 500, 503])
      assert.ok(op.responses[code], `${key}: ${code}`);
    const refs = (op.parameters ?? []).map((p) => p.$ref).filter(Boolean);
    if (op.method !== "get")
      for (const name of ["Csrf", "Origin"])
        assert.ok(refs.includes(`#/components/parameters/${name}`), key);
  }
  assert.ok(POLICY_ACTIONS.includes("table.rows.write"));
  assert.ok(actions["table.rows.write"]);
  assert.ok(schemas.Capabilities.properties["table.rows.write"]);
  for (const name of ["rows", "limit", "max", "key"])
    assert.ok(schemas.Error.properties[name], name);
  for (const code of ["cell-changed", "unknown-column"])
    assert.ok(schemas.Error.properties.code.description.includes(code), code);
  // DG-584 (MCP slice): the table facade carries every rows operation; no
  // planned exclusion is left for them.
  const mcp = contract["x-managed-mcp"];
  assert.equal(
    mcp.exclusions.planned.some((entry) => entry.family === "table-rows"),
    false,
  );
  const tableTool = mcp.tools.find((tool) => tool.name === "table");
  assert.equal(tableTool.group, "tables");
  assert.ok(mcp.facades.offered.includes("table"));
  for (const op of rowOps)
    assert.ok(tableTool.operations.includes(op.operationId), op.operationId);
});

// DG-594: a row's changes and the restore of a cell, a row or the table.
const TABLE_HISTORY_ROUTES = {
  "GET /api/v1/tables/{tableId}/rows/{rowId}/changes": "table-row-changes",
  // DG-585: a table's deleted rows, each restored by a row restore.
  "GET /api/v1/tables/{tableId}/rows/deleted": "table-deleted-rows",
  "GET /api/v1/tables/{tableId}/changes": "table-changes",
  "POST /api/v1/tables/{tableId}/restore": "table-restore",
};

test("DG-594 history and restore: mounted, session or one API key, decided actions, the refusals, on the table tool", () => {
  const sample = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";
  const ops = operations.filter((op) =>
    TABLE_HISTORY_OPERATIONS.includes(op.operationId),
  );
  assert.deepEqual(
    ops.map((op) => `${op.method.toUpperCase()} ${op.path}`).sort(),
    Object.keys(TABLE_HISTORY_ROUTES).sort(),
  );
  for (const op of ops) {
    const key = `${op.method.toUpperCase()} ${op.path}`;
    const route = managedRoute(
      op.path.replace(/\{[^}]+\}/g, sample),
      op.method.toUpperCase(),
    );
    assert.equal(route?.name, TABLE_HISTORY_ROUTES[key], key);
    assert.equal(op["x-status"], "implemented", key);
    // Listing deleted rows and undeleting rows by id are DG-585's, the live changes DG-589's; the other routes are DG-594's.
    assert.equal(
      op["x-work-item"],
      op.operationId === "listTableChanges"
        ? "DG-589"
        : ["listDeletedTableRows", "undeleteTableRows"].includes(op.operationId)
          ? "DG-585"
          : "DG-594",
      key,
    );
    assert.deepEqual(
      op.security,
      [{ managedSession: [] }, { personalApiKey: [] }],
      key,
    );
    assert.equal(
      op["x-authorization-action"],
      op.method === "get" ? "document.read" : "table.rows.write",
      key,
    );
    for (const code of [400, 401, 403, 404, 409, 429, 500, 503])
      assert.ok(op.responses[code], `${key}: ${code}`);
    const refs = (op.parameters ?? []).map((p) => p.$ref).filter(Boolean);
    if (op.method !== "get")
      for (const name of ["Csrf", "Origin"])
        assert.ok(refs.includes(`#/components/parameters/${name}`), key);
  }
  const restore = contract.paths["/api/v1/tables/{tableId}/restore"].post;
  assert.match(
    restore.description,
    /changesPerRestore, bytesPerRestore or rowsPerRestore and max \(operator settings ATLAS_TABLE_CHANGES_PER_RESTORE, ATLAS_TABLE_BYTES_PER_RESTORE and ATLAS_TABLE_ROWS_PER_RESTORE/,
  );
  assert.deepEqual(schemas.TableRestore.properties.scope.enum, [
    "cell",
    "row",
    "table",
  ]);
  const tableTool = contract["x-managed-mcp"].tools.find(
    (tool) => tool.name === "table",
  );
  for (const operationId of TABLE_HISTORY_OPERATIONS)
    assert.ok(tableTool.operations.includes(operationId), operationId);
});

// DG-589: the changes page and the stream of one route.
test("DG-589 changes: a page and the browser's stream, changes-expired, switched off by default", () => {
  const op = contract.paths["/api/v1/tables/{tableId}/changes"].get;
  assert.deepEqual(Object.keys(op.responses["200"].content).sort(), [
    "application/json",
    "text/event-stream",
  ]);
  for (const text of [
    "409 changes-expired",
    "503 table-live-disabled",
    "ATLAS_TABLE_LIVE=on",
  ])
    assert.ok(op.description.includes(text), text);
  const codes = schemas.Error.properties.code.description;
  for (const code of ["changes-expired", "table-live-disabled"])
    assert.ok(codes.includes(code), code);
  const page = schemas.TableChangesPage;
  assert.equal(page.additionalProperties, false);
  assert.equal(page.properties.changes.items.additionalProperties, false);
  assert.deepEqual(page.properties.changes.items.properties.op.enum, [
    "add",
    "set",
    "move",
    "delete",
  ]);
  // Who is here and who wrote: an id and a name, never an email.
  assert.equal(JSON.stringify(page).includes("email"), false);
});

// DG-585: a 429 names its limit, and the contract lists every limit the server names, the restore
// limits too (restoreTable and undeleteTableRows answer them). Revert note: take the restore limits
// out of Error.limit's enum and this test fails.
test("table limits: Error.limit lists every limit the server can name, the restore limits too", () => {
  assert.deepEqual(
    [...contract.components.schemas.Error.properties.limit.enum].sort(),
    Object.keys(TABLE_LIMIT_DEFAULTS)
      // DG-586: passed only by a definition save, refused as a problem at its
      // column (422 too-many-links, links-too-deep, too-many-tables).
      .filter(
        (name) =>
          !["linkColumnsPerTable", "linkDepth", "tablesPerChain"].includes(
            name,
          ),
      )
      .sort(),
  );
});

// DG-615 (slice S5): erasing rows for good, switched off by default.
test("DG-615 erase: mounted, session or one API key, the delete's action, erasure-off, on the table tool", () => {
  const sample = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";
  const ops = operations.filter((op) =>
    TABLE_ERASURE_OPERATIONS.includes(op.operationId),
  );
  assert.deepEqual(
    ops.map((op) => `${op.method.toUpperCase()} ${op.path}`),
    ["POST /api/v1/tables/{tableId}/rows/erase"],
  );
  const [op] = ops;
  const route = managedRoute(
    op.path.replace(/\{[^}]+\}/g, sample),
    op.method.toUpperCase(),
  );
  assert.equal(route?.name, "table-rows-erase");
  assert.equal(op["x-status"], "implemented");
  assert.equal(op["x-work-item"], "DG-615");
  assert.deepEqual(op.security, [
    { managedSession: [] },
    { personalApiKey: [] },
  ]);
  // Owner decision 2026-12-20 (P1): the delete's action and check.
  assert.equal(
    op["x-authorization-action"],
    contract.paths["/api/v1/tables/{tableId}/rows"].delete[
      "x-authorization-action"
    ],
  );
  for (const code of [400, 401, 403, 404, 409, 429, 500, 503])
    assert.ok(op.responses[code], code);
  const refs = (op.parameters ?? []).map((p) => p.$ref).filter(Boolean);
  for (const name of ["Csrf", "Origin"])
    assert.ok(refs.includes(`#/components/parameters/${name}`), name);
  assert.match(op.description, /409 erasure-off/);
  assert.match(op.description, /ATLAS_TABLE_ERASURE=on/);
  assert.ok(schemas.Error.properties.code.description.includes("erasure-off"));
  assert.equal(schemas.TableRowsErase.properties.rows.maxItems, 500);
  assert.equal(schemas.TableRowsErase.additionalProperties, false);
  // The answer carries counts, never row content.
  assert.deepEqual(Object.keys(schemas.TableRowsErased.properties).sort(), [
    "counts",
    "documentId",
    "dryRun",
    "erased",
  ]);
  const tableTool = contract["x-managed-mcp"].tools.find(
    (tool) => tool.name === "table",
  );
  assert.ok(tableTool.operations.includes("eraseTableRows"));
});

// Undeleting rows by id: the delete's action and credentials, all or none,
// not-deleted with a reason per refused id, on the table tool.
test("undelete rows: mounted, session or one API key, the delete's action, not-deleted, on the table tool", () => {
  const sample = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";
  const ops = operations.filter((op) =>
    TABLE_UNDELETE_OPERATIONS.includes(op.operationId),
  );
  assert.deepEqual(
    ops.map((op) => `${op.method.toUpperCase()} ${op.path}`),
    Object.keys(TABLE_UNDELETE_ROUTES),
  );
  const [op] = ops;
  const route = managedRoute(
    op.path.replace(/\{[^}]+\}/g, sample),
    op.method.toUpperCase(),
  );
  assert.equal(route?.name, "table-rows-undelete");
  assert.equal(op["x-status"], "implemented");
  assert.deepEqual(op.security, [
    { managedSession: [] },
    { personalApiKey: [] },
  ]);
  assert.equal(
    op["x-authorization-action"],
    contract.paths["/api/v1/tables/{tableId}/rows"].delete[
      "x-authorization-action"
    ],
  );
  for (const code of [400, 401, 403, 404, 409, 429, 500, 503])
    assert.ok(op.responses[code], code);
  const refs = (op.parameters ?? []).map((p) => p.$ref).filter(Boolean);
  for (const name of ["Csrf", "Origin"])
    assert.ok(refs.includes(`#/components/parameters/${name}`), name);
  assert.match(op.description, /409 not-deleted/);
  assert.match(op.description, /rowsPerRestore/);
  assert.ok(schemas.Error.properties.code.description.includes("not-deleted"));
  assert.equal(schemas.TableRowsUndelete.properties.ids.maxItems, 500);
  assert.equal(schemas.TableRowsUndelete.properties.ids.uniqueItems, true);
  assert.equal(schemas.TableRowsUndelete.additionalProperties, false);
  assert.deepEqual(schemas.TableRowNotDeleted.properties.reason.enum, [
    "live",
    "expired",
    "unknown",
  ]);
  // The 409's rows: a cell-changed row or a not-deleted one.
  assert.ok(
    schemas.Error.properties.rows.items.oneOf.some(
      (item) => item.$ref === "#/components/schemas/TableRowNotDeleted",
    ),
  );
  const tableTool = contract["x-managed-mcp"].tools.find(
    (tool) => tool.name === "table",
  );
  assert.ok(tableTool.operations.includes("undeleteTableRows"));
});

const LOCK_ROUTES = {
  "GET /api/v1/documents/{documentId}/lock": "document-lock-read",
  "POST /api/v1/documents/{documentId}/lock": "document-lock-acquire",
  "DELETE /api/v1/documents/{documentId}/lock": "document-lock-release",
  "POST /api/v1/documents/{documentId}/lock/takeover-request":
    "document-lock-takeover-request",
  "POST /api/v1/documents/{documentId}/lock/answer": "document-lock-answer",
  "POST /api/v1/documents/{documentId}/lock/takeover": "document-lock-takeover",
};

test("DG-204 draft lock operations: mounted, session only, closed shapes, and the locked refusal", async () => {
  const sample = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";
  const lockOps = operations.filter((op) => op["x-work-item"] === "DG-204");
  assert.deepEqual(
    lockOps.map((op) => `${op.method.toUpperCase()} ${op.path}`).sort(),
    Object.keys(LOCK_ROUTES).sort(),
  );
  for (const op of lockOps) {
    const key = `${op.method.toUpperCase()} ${op.path}`;
    assert.equal(op["x-status"], "implemented", key);
    assert.deepEqual(op.security, [{ managedSession: [] }], key);
    assert.equal(
      op["x-authorization-action"],
      op.method === "get" ? "document.read" : "document.write",
      key,
    );
    assert.match(op.description, /Browser session only/, key);
    assert.match(op.description, /404 not-found/, key);
    assert.match(op.description, /before migration 043/, key);
    if (op.method !== "get") {
      assert.match(op.description, /403 forbidden/, key);
      assert.ok(op.responses["403"], key);
      assert.ok(op.responses["409"], key);
    }
    const route = managedRoute(
      op.path.replace(/\{[^}]+\}/g, sample),
      op.method.toUpperCase(),
    );
    assert.equal(route?.name, LOCK_ROUTES[key], key);
    if (op.method === "delete") assert.ok(op.responses["204"], key);
    else
      assert.deepEqual(
        op.responses["200"].content["application/json"].schema,
        { $ref: "#/components/schemas/DocumentLock" },
        key,
      );
  }
  // Only the answer has a body: the explicit hand-over decision.
  assert.deepEqual(
    lockOps.filter((op) => op.requestBody).map((op) => op.operationId),
    ["answerDocumentLockTakeover"],
  );
  assert.equal(
    managedRoute(`/api/v1/documents/${sample}/lock/answer`, "POST")
      .maxBodyBytes,
    1024,
  );
  for (const key of Object.keys(LOCK_ROUTES).filter(
    (k) => !k.endsWith("/answer"),
  )) {
    const [method, path] = key.split(" ");
    assert.equal(
      managedRoute(path.replace(/\{[^}]+\}/g, sample), method).maxBodyBytes,
      undefined,
      key,
    );
  }
  assert.deepEqual(schemas.DocumentLockAnswer.required, [
    "requestedBy",
    "handOver",
  ]);
  assert.equal(schemas.DocumentLockAnswer.additionalProperties, false);

  // The payload the services return validates, and nothing else does.
  const person = (id) => ({ id, displayName: "Ada", markerColor: 2 });
  const held = {
    documentId: sample,
    holder: person(sample),
    mine: true,
    acquiredAt: "2026-10-25T10:00:00.000Z",
    heartbeatAt: "2026-10-25T10:00:20.000Z",
    expiresAt: "2026-10-25T10:02:20.000Z",
    takeoverRequest: {
      requestedBy: person("1b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30"),
      requestedAt: "2026-10-25T10:00:10.000Z",
    },
    viewers: [{ ...person(sample), seenAt: "2026-10-25T10:00:20.000Z" }],
    heartbeatSeconds: LOCK_TIMING.heartbeatSeconds,
    expirySeconds: LOCK_TIMING.expirySeconds,
  };
  validateManagedModel("DocumentLock", held);
  validateManagedModel("DocumentLock", {
    ...held,
    holder: null,
    mine: false,
    acquiredAt: null,
    heartbeatAt: null,
    expiresAt: null,
    takeoverRequest: null,
    viewers: [],
  });
  assert.throws(() =>
    validateManagedModel("DocumentLock", { ...held, holderId: sample }),
  );
  assert.throws(() =>
    validateManagedModel("DocumentLock", { ...held, expirySeconds: 60 }),
  );
  assert.equal(LOCK_TIMING.heartbeatSeconds, 20);
  assert.equal(LOCK_TIMING.expirySeconds, 120);

  // `locked` is a published 409 code.
  assert.match(
    schemas.Error.properties.code.description,
    /409 locked when another person holds the document's live draft lock/,
  );

  const doc = await readFile(
    new URL("../../docs/managed-platform-contract.md", import.meta.url),
    "utf8",
  );
  const section = doc.slice(doc.indexOf("\n## Draft lock and presence"));
  assert.ok(section.length > 30, "Draft lock section");
  for (const op of lockOps)
    assert.ok(section.includes(`\`${op.operationId}\``), op.operationId);
  assert.ok(section.includes("409 `locked`"));
});

test("DG-110 component operations: implemented, authorized, and the local REST inventory names them", () => {
  const byId = Object.fromEntries(operations.map((op) => [op.operationId, op]));
  const expected = {
    getComponentStatus: ["get", "document.read"],
    listComponentMatches: ["get", "document.read"],
    linkComponentCatalog: ["post", "component.write"],
    previewComponentReplacements: ["get", "reference.read"],
    replaceComponentOccurrences: ["post", "component.write"],
  };
  for (const [id, [method, action]] of Object.entries(expected)) {
    const op = byId[id];
    assert.ok(op, id);
    assert.equal(op.method, method, id);
    assert.equal(op["x-status"], "implemented", id);
    assert.equal(op["x-authorization-action"], action, id);
    assert.equal(op["x-work-item"], "DG-110", id);
  }
  // Link is a conditional write; replace carries per-document revisions instead.
  const header = (op, name) =>
    op.parameters.map(resolve).find((p) => p.name === name);
  assert.ok(header(byId.linkComponentCatalog, "If-Match")?.required);
  assert.equal(header(byId.replaceComponentOccurrences, "If-Match"), undefined);
  assert.equal(
    header(byId.replaceComponentOccurrences, "Idempotency-Key"),
    undefined,
  );
  // The DG-75 diagram-insertion operation is a different command and stays unmounted.
  assert.equal(byId.linkComponent["x-status"], "target-only");
  // Every local component REST route now names a hosted operation; publication
  // stays proposal plus approval (no direct publication operation exists).
  const rest = inventory.filter(
    (entry) =>
      entry.transport === "rest" &&
      entry.operation.includes("/api/workspace/components/"),
  );
  assert.equal(rest.length, 7);
  for (const entry of rest)
    assert.equal(entry.status, "implemented", entry.operation);
  const publish = rest.find((entry) => entry.operation.endsWith("/publish"));
  assert.match(publish.target, /submitProposal then approveProposal/);
  assert.equal(
    operations.some(
      (op) =>
        /publish/i.test(op.operationId) &&
        op.method === "post" &&
        op.path.includes("/component"),
    ),
    false,
  );
});

// DG-108: the `/api/catalog/*` API (the removed local mode's), served from the hosted database catalog because the
// browser app already speaks it. It is not part of the `/api/v1` contract, so the test above
// (which walks the contract's operations) cannot see it; this test enumerates the family so a
// route cannot join it unreviewed, and keeps every contract rule intact for everything else.
test("the /api/catalog family is an explicit, enumerated exception to the contract routes", () => {
  const CATALOG_FAMILY = [
    "DELETE /api/catalog/entry",
    "GET /api/catalog/all",
    "GET /api/catalog/design",
    "GET /api/catalog/design-art/{slug}/{file}",
    "GET /api/catalog/design-font/{file}",
    "GET /api/catalog/documentation",
    "GET /api/catalog/revision",
    "POST /api/catalog/design/piece",
    "POST /api/catalog/design/retire",
    "POST /api/catalog/design/undo",
    "POST /api/catalog/entry",
    "POST /api/catalog/folders",
    "POST /api/catalog/image",
    "PUT /api/catalog/design/art",
    "PUT /api/catalog/design/layout",
    "PUT /api/catalog/documentation",
    "PUT /api/catalog/entry",
  ];
  assert.deepEqual(
    catalogRoutes.map((route) => `${route.method} ${route.path}`).sort(),
    CATALOG_FAMILY,
  );
  for (const entry of CATALOG_FAMILY) {
    const [method, path] = entry.split(" ");
    const concrete = path
      .replace("{slug}", "streak-light")
      .replace("{file}", `${"a".repeat(64)}.svg`);
    assert.ok(managedRoute(concrete, method), `${entry} is mounted`);
    assert.ok(
      !operations.some((op) => op.path === path),
      `${entry} is not a contract operation`,
    );
  }
  // Nothing else under /api/catalog is mounted, and no contract path lives there.
  assert.equal(managedRoute("/api/catalog/other", "GET"), undefined);
  assert.equal(managedRoute("/api/catalog/all", "POST"), undefined);
  assert.ok(operations.every((op) => !op.path.startsWith("/api/catalog")));
});

// Personal profile: `/api/me/*` and `/api/avatars/*` serve the browser app only (Settings, sidebar,
// Home); like the catalog family they are an enumerated exception, not `/api/v1` operations.
test("the profile family is an explicit, enumerated exception to the contract routes", () => {
  const PROFILE_FAMILY = [
    "DELETE /api/me/avatar",
    "GET /api/avatars/{subjectId}",
    "GET /api/me/profile",
    "PUT /api/me/avatar",
    "PUT /api/me/profile",
  ];
  assert.deepEqual(
    profileRoutes.map((route) => `${route.method} ${route.path}`).sort(),
    PROFILE_FAMILY,
  );
  for (const entry of PROFILE_FAMILY) {
    const [method, path] = entry.split(" ");
    const concrete = path.replace(
      "{subjectId}",
      "0".repeat(8) + "-0000-4000-8000-" + "0".repeat(12),
    );
    assert.ok(managedRoute(concrete, method), `${entry} is mounted`);
    assert.ok(
      !operations.some((op) => op.path === path),
      `${entry} is not a contract operation`,
    );
  }
  assert.equal(managedRoute("/api/me/other", "GET"), undefined);
  assert.equal(managedRoute("/api/me/profile", "POST"), undefined);
  assert.ok(
    operations.every(
      (op) =>
        !op.path.startsWith("/api/me") && !op.path.startsWith("/api/avatars"),
    ),
  );
});

test("error codes include the cursor and CSRF refusals the server emits", () => {
  const description = schemas.Error.properties.code.description;
  for (const code of [
    "400 invalid-request",
    "400 invalid-cursor",
    "401 authentication-required",
    "403 csrf-invalid",
    "404 not-found",
    "409 conflict",
    "412 precondition-failed",
    "413 request-too-large",
    "422 validation-failed",
    "428 precondition-required",
    "429 capacity-exceeded",
    "503 service-unavailable",
    "503 session-read-only",
  ])
    assert.ok(description.includes(code), code);
});

test("the read-only grace refusal is published as 503 session-read-only", async () => {
  const { publicError } =
    await import("../../server/managed/routes/transport.mjs");
  const { IdentityError } =
    await import("../../server/managed/identity-errors.mjs");
  const { requireSessionAccess } =
    await import("../../server/managed/service-context.mjs");
  const writeTx = { canWrite: () => true, write: () => {} };
  const readTx = {
    canWrite: () => false,
    write: () => {
      throw Object.assign(new Error(), { code: "read-only-transaction" });
    },
  };
  const graceActor = { writableUntil: 1000 };
  // Reads pass in grace; a mutation is refused with the distinct code only.
  requireSessionAccess(readTx, graceActor, 2000);
  const refusal = (() => {
    try {
      requireSessionAccess(writeTx, graceActor, 2000);
    } catch (error) {
      return error;
    }
  })();
  assert.ok(refusal instanceof IdentityError);
  assert.equal(refusal.code, "session-read-only");
  assert.equal(refusal.status, 503);
  // The error carries no evidence time, cause or other detail.
  assert.deepEqual(
    Object.keys(refusal).sort(),
    ["code", "name", "status"].sort(),
  );
  assert.equal(refusal.message, "session-read-only");
  assert.deepEqual(publicError(refusal), {
    status: 503,
    code: "session-read-only",
    message: "The session is read-only until identity can be verified again.",
  });
  // A real identity outage keeps the generic code; its sentence names the directory
  // (owner report 2026-10-21).
  assert.deepEqual(publicError(new IdentityError("identity-unavailable")), {
    status: 503,
    code: "service-unavailable",
    message:
      "Atlas could not reach the Microsoft directory. Try again in a moment.",
  });
  // Full access is unaffected.
  requireSessionAccess(writeTx, { writableUntil: 3000 }, 2000);
});

test("errors and foundation payloads preserve precise fail-closed contract", () => {
  assert.deepEqual(schemas.Error.required, ["error", "code", "requestId"]);
  assert.equal(schemas.Error.additionalProperties, false);
  for (const op of operations) {
    for (const [code, raw] of Object.entries(op.responses)) {
      const response = resolve(raw);
      if (op.method === "head") assert.equal(response.content, undefined);
      // DG-400 S1: SCIM answers its own error shape (RFC 7644 section 3.12).
      else if (Number(code) >= 400 && SCIM_OPERATIONS.includes(op.operationId))
        assert.deepEqual(
          Object.keys(response.content),
          ["application/scim+json"],
          `${op.operationId} ${code}`,
        );
      else if (
        Number(code) >= 400 &&
        IDENTITY_ENGINE_OPERATIONS.includes(op.operationId) &&
        ["400", "401", "403", "429"].includes(code)
      )
        assert.deepEqual(
          response.content["application/json"].schema,
          ENGINE_OR_ATLAS_ERROR,
          `${op.operationId} ${code}`,
        );
      else if (Number(code) >= 400)
        assert.deepEqual(response.content["application/json"].schema, {
          $ref: "#/components/schemas/Error",
        });
    }
  }
  assert.deepEqual(schemas.Version.required, [
    "version",
    "mode",
    "releaseVersion",
    "releaseCommit",
    "release",
    "edition",
  ]);
  assert.equal(schemas.Version.properties.version.const, 1);
  // DG-389 (contract A2): the release is always there, each member a name or null.
  const release = schemas.Version.properties.release;
  assert.equal(release.additionalProperties, false);
  assert.deepEqual(release.required, ["version", "build", "commit"]);
  for (const name of release.required)
    assert.deepEqual(release.properties[name].type, ["string", "null"]);
  // DG-522 (contract 1.62.0): the edition beside the release, always there, each member a
  // name or null (null for Atlas's own image).
  const edition = schemas.Version.properties.edition;
  assert.equal(edition.additionalProperties, false);
  assert.deepEqual(edition.required, ["name", "version"]);
  for (const name of edition.required) {
    assert.deepEqual(edition.properties[name].type, ["string", "null"]);
    assert.equal(
      edition.properties[name].pattern,
      release.properties.version.pattern,
    );
  }
  assert.equal(schemas.Live.properties.status.const, "live");
  assert.equal(schemas.Ready.properties.status.const, "ready");
  // Readiness names the hosted MCP state (the operator switch), nothing more.
  assert.deepEqual(schemas.Ready.required, ["status", "mode", "mcp"]);
  assert.deepEqual(schemas.Ready.properties.mcp.enum, ["disabled", "enabled"]);
  assert.equal(schemas.Ready.additionalProperties, false);
  assert.equal(
    resolve(contract.paths["/api/session"].get.responses[401]).content[
      "application/json"
    ].example.code,
    "authentication-required",
  );
  assert.match(
    contract.paths["/health/ready"].get.description,
    /identity, policy and store/i,
  );
  assert.match(contract.paths["/health/ready"].get.description, /exactly true/);
});

test("a folder publication's blocker may say that a chart's table keeps the file out", () => {
  const blocker = schemas.FolderPublicationBlocker;
  assert.equal(blocker.additionalProperties, false);
  assert.equal(blocker.properties.reads.type, "boolean");
  assert.match(blocker.properties.reads.description, /^holds-tables: /);
  // An older server sends none, and the other codes have none.
  assert.ok(!blocker.required.includes("reads"));
});

test("existing aggregate mutations cannot omit revision preconditions; approval is idempotent", () => {
  const guarded = [
    "setFolderGrants",
    "deleteFolder",
    "renameFolder",
    "renameDocument",
    "moveToLibrary",
    "setDocumentOwner",
    "movefolders",
    "movedocuments",
    "softDeleteDocument",
    "saveRevision",
    "restoreRevision",
    "decideProposal",
    "approveProposal",
    "decideFolderPublication",
    "approveFolderPublication",
    "uploadAsset",
    "recoverOwnership",
    "linkComponent",
  ];
  for (const name of guarded) {
    const op = operations.find((item) => item.operationId === name);
    assert.ok(op, name);
    assert.ok(
      op.parameters
        .map(resolve)
        .some((item) => item.name === "If-Match" && item.required),
      name,
    );
    assert.ok(op.responses[412] && op.responses[428], name);
    assert.ok(op["x-precondition-resource"], name);
  }
  for (const name of ["SaveRevision", "RestoreRequest"])
    assert.ok(schemas[name].required.includes("expectedRevisionId"));
  const approval = operations.find(
    (op) => op.operationId === "approveProposal",
  );
  assert.ok(
    approval.parameters
      .map(resolve)
      .some((item) => item.name === "Idempotency-Key" && item.required),
  );
  assert.ok(schemas.ApproveRequest.required.includes("expectedPublicationId"));
  assert.ok(schemas.ApproveRequest.required.includes("submittedRevisionId"));
  assert.match(
    contract.components.parameters.IdempotencyKey.description,
    /tenant \+ actor \+ operation/,
  );
  assert.match(
    contract.components.parameters.IdempotencyKey.description,
    /current authorization/,
  );
  assert.ok(schemas.CreateProposal.required.includes("submittedDocumentId"));
  // Exactly one target (DG-128): a document, or a Public folder for a new one.
  assert.deepEqual(
    schemas.CreateProposal.oneOf.map((branch) => branch.required),
    [["targetDocumentId"], ["targetFolderId"]],
  );
  const proposal = {
    submittedDocumentId: "00000000-0000-4000-8000-000000000001",
    submittedRevisionId: "00000000-0000-4000-8000-000000000002",
    expectedPublicationId: null,
    summary: "Ready",
  };
  const target = "00000000-0000-4000-8000-000000000003";
  validateManagedModel("CreateProposal", {
    ...proposal,
    targetDocumentId: target,
  });
  validateManagedModel("CreateProposal", {
    ...proposal,
    targetFolderId: target,
  });
  for (const body of [
    proposal,
    { ...proposal, targetDocumentId: target, targetFolderId: target },
    {
      ...proposal,
      targetFolderId: target,
      expectedPublicationId: "00000000-0000-4000-8000-000000000004",
    },
  ])
    assert.throws(() => validateManagedModel("CreateProposal", body));
});

test("DG-58, DG-560: a download record takes its format and source, and nothing else", () => {
  const source = "00000000-0000-4000-8000-000000000001";
  for (const format of ["png", "svg", "html", "pdf"])
    for (const key of ["revisionId", "publicationId"])
      validateManagedModel("CreateExportRecordRequest", {
        acknowledgeUngoverned: true,
        format,
        [key]: source,
      });
  const picture = {
    acknowledgeUngoverned: true,
    format: "png",
    revisionId: source,
  };
  for (const body of [
    { ...picture, audience: "internal" },
    { ...picture, parts: [] },
    { ...picture, partsView: "pinned" },
    { ...picture, publicationId: source },
    { ...picture, format: "yaml" },
    { ...picture, format: "markdown" },
    { ...picture, format: "pdf", audience: "internal" },
    { ...picture, acknowledgeUngoverned: false },
  ])
    assert.throws(
      () => validateManagedModel("CreateExportRecordRequest", body),
      JSON.stringify(body),
    );
});

test("local REST routes have managed action mappings", () => {
  // DG-113 removed local mode's middleware and its file routes (`/api/workspace/tree`, `file`,
  // `events` and the rest) with it. What the inventory keeps is what still answers under the old
  // paths: the hosted server (the session, the catalog family, the component routes) and the
  // viewer template the dev server builds, with its live figure file (DG-474)
  // and the offline pages of a chart (DG-560) and of a table (DG-591).
  assert.deepEqual(
    inventory
      .filter((entry) => entry.status !== "implemented")
      .map((entry) => entry.operation),
    [
      "GET /viewer.template.json",
      "GET /viewer.live.json",
      "GET /viewer.chart.json",
      "GET /viewer.table.json",
    ],
  );
  // DG-113 removed the local MCP endpoint and its tools; the inventory keeps only REST routes.
  assert.deepEqual(
    [...new Set(inventory.map((entry) => entry.transport))],
    ["rest"],
  );
  for (const entry of inventory) {
    assert.ok(entry.actions.length);
    for (const action of entry.actions)
      assert.ok(actions[action], `${entry.operation}: ${action}`);
    // A local REST route is implemented exactly when the managed server
    // mounts the same method and path (the session and the DG-108 hosted
    // catalog) or, for the DG-110 component routes only, when the mounted
    // /api/v1 operations it names serve it; every other one stays
    // target-only.
    if (entry.transport === "rest") {
      const [method, path] = entry.operation.split(" ");
      const hosted = HOSTED_COMPONENT_ROUTES[entry.operation];
      if (hosted)
        for (const id of hosted) {
          const op = operations.find((o) => o.operationId === id);
          assert.equal(
            op?.["x-status"],
            "implemented",
            `${entry.operation}: ${id}`,
          );
          assert.ok(entry.target.includes(id), `${entry.operation}: ${id}`);
        }
      assert.equal(
        entry.status,
        managedRoute(path, method) || hosted ? "implemented" : "target-only",
        entry.operation,
      );
    }
  }
  assert.deepEqual(
    Object.keys(HOSTED_COMPONENT_ROUTES).sort(),
    inventory
      .filter((entry) =>
        entry.operation.includes(" /api/workspace/components/"),
      )
      .map((entry) => entry.operation)
      .sort(),
  );
});

test("personal API keys: the contract is exactly the mounted routes, models and action", () => {
  for (const [name, model] of Object.entries(API_KEY_SCHEMAS))
    assert.deepEqual(schemas[name], model, name);
  const keyOperations = operations.filter((op) =>
    API_KEY_ACTIONS.includes(op["x-authorization-action"]),
  );
  assert.deepEqual(
    keyOperations.map((op) => `${op.method.toUpperCase()} ${op.path}`).sort(),
    apiKeyRoutes.map((route) => `${route.method} ${route.path}`).sort(),
  );
  for (const op of keyOperations) {
    const name = op.operationId,
      parameters = op.parameters.map(resolve);
    assert.equal(op["x-status"], "implemented", name);
    assert.equal(op["x-work-item"], "DG-82", name);
    assert.equal(op["x-policy-gate"], "G-HOSTED-MCP", name);
    // A browser session manages keys; the /api routes never take a key.
    assert.deepEqual(op.security, [{ managedSession: [] }], name);
    for (const code of [400, 401, 403, 404, 429, 500, 503])
      assert.ok(op.responses[code], `${name}: ${code}`);
    for (const header of ["If-Match", "Idempotency-Key"])
      assert.ok(
        !parameters.some((p) => p.name === header),
        `${name}: ${header}`,
      );
  }
  const byId = Object.fromEntries(
    keyOperations.map((op) => [op.operationId, op]),
  );
  assert.equal(resultSchema("listApiKeys"), "#/components/schemas/ApiKeyList");
  assert.equal(
    resultSchema("createApiKey", 201),
    "#/components/schemas/CreatedApiKey",
  );
  assert.ok(
    byId.createApiKey.responses[409] && byId.createApiKey.responses[413],
  );
  assert.deepEqual(
    byId.createApiKey.requestBody.content["application/json"].schema,
    { $ref: "#/components/schemas/CreateApiKeyRequest" },
  );
  assert.equal(byId.revokeApiKey.responses[204].content, undefined);
  assert.deepEqual(actions["api-key.manage"].roles, ["employee"]);
  for (const action of API_KEY_ACTIONS) {
    assert.ok(!POLICY_ACTIONS.includes(action), action);
    assert.ok(!Object.hasOwn(schemas.Capabilities.properties, action), action);
  }
  // The key is a bearer credential of the hosted MCP endpoint and of the allowlisted
  // /api operations only.
  assert.deepEqual(
    {
      type: contract.components.securitySchemes.personalApiKey.type,
      scheme: contract.components.securitySchemes.personalApiKey.scheme,
    },
    { type: "http", scheme: "bearer" },
  );
  assert.deepEqual(
    operations
      .filter((op) => JSON.stringify(op.security).includes("personalApiKey"))
      .map((op) => op.operationId)
      .sort(),
    [...PERSONAL_API_KEY_OPERATIONS].sort(),
  );
  for (const operationId of PERSONAL_API_KEY_OPERATIONS) {
    const op = operations.find((item) => item.operationId === operationId);
    // DG-584: the rows API's commands also take a key (acting as its
    // person); every other key operation is a read.
    if (
      !TABLE_ROW_OPERATIONS.includes(operationId) &&
      operationId !== "restoreTable" &&
      operationId !== "eraseMyAnswers" &&
      // DG-590: so are sending and changing an answer.
      !["sendFormAnswer", "changeFormAnswer"].includes(operationId) &&
      !TABLE_ERASURE_OPERATIONS.includes(operationId) &&
      // DG-585: undoing a row delete is a rows command too.
      !TABLE_UNDELETE_OPERATIONS.includes(operationId) &&
      // DG-586: "Don't ask again" for an offer is a command too.
      operationId !== "dismissTableOffer"
    )
      assert.equal(op.method, "get", operationId);
    assert.ok(op.responses[401], operationId);
    assert.ok(op.responses[429], operationId);
  }
  assert.deepEqual(contract["x-managed-mcp"].security, [
    { personalApiKey: [] },
  ]);
});

test("hosted MCP: one endpoint outside the cookie API, with the server's versions, limits and tools", () => {
  const mcp = contract["x-managed-mcp"];
  assert.equal(mcp.status, "implemented");
  assert.equal(mcp.workItem, "DG-82");
  assert.equal(mcp.path, MCP_PATH);
  // Not an OpenAPI path: no cookie, CSRF or Error body applies to it.
  assert.equal(contract.paths[MCP_PATH], undefined);
  assert.equal(managedRoute(MCP_PATH, "POST"), undefined);
  assert.deepEqual(mcp.protocol.modern, [...MODERN_PROTOCOL_VERSIONS]);
  assert.deepEqual(mcp.protocol.legacy, [...LEGACY_PROTOCOL_VERSIONS]);
  assert.deepEqual(mcp.protocol.capabilities, {
    tools: { listChanged: false },
    prompts: { listChanged: false },
  });
  // The prompts the endpoint offers, with their arguments (DG-112 step 3).
  assert.deepEqual(
    mcp.prompts,
    listPrompts().map(({ name, arguments: args }) => ({
      name,
      arguments: args.map((a) => a.name),
    })),
  );
  assert.deepEqual(mcp.serverInfo, { ...SERVER_INFO });
  assert.equal(mcp.limits.bodyBytes, MCP_BODY_BYTES);
  assert.deepEqual(mcp.limits.rate, { ...DEFAULT_RATE_LIMIT });
  // The operator switch (owner decision 2026-10-04): off by default, the
  // configuration's variable, refused first with mcp-disabled.
  const { note, ...operatorSwitch } = mcp.operatorSwitch;
  assert.deepEqual(operatorSwitch, {
    environment: MCP_ENVIRONMENT,
    enabledValue: "true",
    default: "disabled",
    readiness: "mcp",
    disabledCode: "mcp-disabled",
  });
  assert.match(note, /off by default/);
  assert.match(note, /API key routes are unaffected/);
  assert.match(mcp.requestOrder[0], /ATLAS_MCP_ENABLED.*503 mcp-disabled/);
  const gate = contract["x-decision-gates"].find(
    (item) => item.id === mcp.policyGate,
  );
  assert.equal(gate?.status, "open", "G-HOSTED-MCP sign-off is not recorded");
  assert.match(gate.untilResolved, /not recorded/);
  assert.match(
    gate.untilResolved,
    /ATLAS_MCP_ENABLED, which is off by default/,
  );
  // Every tool the endpoint offers with all optional adapters, in order.
  const stub = {};
  const offeredTools = createManagedTools({
    reads: stub,
    writes: {
      // DG-587: the workbook tool needs these seven.
      createWorkbook() {},
      addTables() {},
      workbookAroundTable() {},
      tableStandAlone() {},
      describeTables() {},
      saveTableTemplate() {},
      ownTableTemplates() {},
    },
    history: stub,
    deletions: stub,
    // DG-299: catalog_area_get needs the personal adapter's catalogArea.
    personal: { catalogArea() {} },
    proposals: stub,
    moves: stub,
    folderPublications: stub,
    admin: stub,
    // DG-494: admin_home_featured needs the featured services.
    homeFeatured: stub,
    sessions: { read() {} },
    validation: stub,
    catalog: stub,
    layout: stub,
    components: stub,
    // DG-144: the document tools need the reference adapter and the content
    // engine's document flow helpers.
    references: stub,
    // DG-205: asset_stats needs the view services.
    views: stub,
    // DG-211: the comment tools need the comment adapter.
    comments: stub,
    // DG-335: the lock facade.
    locks: stub,
    // DG-335: the inbox facade.
    inbox: stub,
    // DG-335: the history facade.
    historyTimeline: stub,
    // DG-335: the media facade (the people facade needs comments, writes and reads).
    media: stub,
    // DG-335 E3: the media facade's stage verb needs the asset upload adapter.
    assets: stub,
    // DG-335: the design facade (with personal, copies, reads, writes and
    // proposals).
    design: stub,
    // DG-335 E2a: the activity facade (the trash facade needs deletions).
    activity: stub,
    viewStats: stub,
    usedIn: stub,
    readerMarks: stub,
    // DG-260: the project tools need the project adapter.
    projects: stub,
    // DG-256/DG-258: the product tools need the product adapter, as the
    // composition passes it; the documented list must name them too.
    products: stub,
    // DG-300: the Shared with me arrangement tools need its adapter.
    sharedArrangement: stub,
    // DG-313: image_create needs the image asset adapter's addImage.
    images: stub,
    // DG-315: document_copy needs the copy adapter.
    copies: stub,
    // DG-227: the story tools need the story contract, manifest and create.
    stories: { contract() {}, manifest() {}, createStory() {} },
    // DG-319: the tag tools need the tag adapter.
    tags: stub,
    // DG-584: the table tool needs the row services (DG-583: hiddenColumns too).
    tableRows: {
      list() {},
      query() {},
      add() {},
      change() {},
      remove() {},
      hiddenColumns() {},
    },
    // DG-165: the document_block_* tools need the block adapter.
    blocks: stub,
    // DG-388 milestone 5: file_import and file_import_status need the import jobs.
    fileImports: { start() {}, status() {} },
    // DG-592: the spreadsheet tool needs the import services and its check.
    tableImports: { start() {} },
    importCheck: async (actor) => actor,
    flow: {
      fromDirection() {},
      placeholders() {},
      fillPlaceholder() {},
      outline() {},
      blankDocument() {},
    },
  });
  const offered = offeredTools.map((tool) => tool.name);
  assert.deepEqual(
    mcp.tools.map((tool) => tool.name),
    offered,
  );
  const byId = Object.fromEntries(operations.map((op) => [op.operationId, op]));
  // Actions a tool checks beyond its operations' own: the documentId path of
  // layout_report reads the stored revision under document.read. DG-343:
  // diagram_render names getDocument and getRevision (its picture path), which
  // carry document.read and history.read themselves.
  const extraActions = {
    illustration_build: ["session.read"],
    illustration_validate: ["session.read"],
    illustration_preview: ["session.read"],
    layout_report: ["document.read"],
    // DG-313: no HTTP twin; the image asset services authorize the create.
    image_create: ["document.create"],
    // DG-388 milestone 5: no HTTP twin; the job read is the session's own (its subject).
    file_import_status: ["session.read"],
  };
  for (const tool of mcp.tools) {
    // mcp.connect first, then each equivalent route's own action.
    const expected = ["mcp.connect"];
    for (const id of tool.operations) {
      assert.ok(byId[id], `${tool.name}: ${id}`);
      const action = byId[id]["x-authorization-action"];
      if (!expected.includes(action)) expected.push(action);
    }
    expected.push(...(extraActions[tool.name] ?? []));
    assert.deepEqual(tool.actions, expected, tool.name);
    for (const action of tool.actions)
      assert.ok(actions[action], `${tool.name}: ${action}`);
  }
  assert.deepEqual(
    mcp.tools
      .filter(
        (tool) =>
          tool.operations.length === 0 &&
          !tool.browserRoutes &&
          tool.actions.length === 1,
      )
      .map((t) => t.name),
    // Static dialect facts: only the API key (mcp.connect), no service and no
    // route. DG-334 adds tools_enable: it describes the tool groups and saves
    // a selection on the request's own API key (api_keys.tool_groups), a
    // listing preference with no route of its own that grants nothing.
    // DG-333 (owner decision 2026-11-11): the guide facade replaced
    // spec_guide in its place, with the same static nature; its skill verbs (DG-333,
    // owner decision 2026-11-24 "Assistants too") give it the skill operations.
    // DG-466 adds story_template_schema: the story template JSON Schema, as
    // static as spec_schema.
    [
      "spec_schema",
      "diagram_kinds",
      "story_template_schema",
      "authoring_capabilities",
      "tools_enable",
    ],
  );
  const catalogRead = mcp.tools.find((tool) => tool.name === "catalog_read");
  assert.deepEqual(catalogRead.browserRoutes, ["GET /api/catalog/all"]);
  assert.deepEqual(catalogRead.actions, ["mcp.connect"]);
  assert.match(catalogRead.authorization, /rechecks the actor/);
  assert.match(actions["mcp.connect"].condition, /personal API key/);
  assert.match(actions["mcp.connect"].condition, /cookie never/);

  // DG-334: every tool sits in exactly one group, the contract's group is the
  // registry's, and the groups, default and budgets are the modules' own.
  for (const tool of offeredTools) {
    const entry = mcp.tools.find((item) => item.name === tool.name);
    assert.ok(TOOL_GROUPS.includes(tool.group), tool.name);
    assert.equal(entry.group, tool.group, tool.name);
    assert.equal(groupOf(tool.name) ?? tool.group, tool.group, tool.name);
  }
  assert.deepEqual(
    new Set(mcp.tools.map((tool) => tool.group)),
    new Set(TOOL_GROUPS),
  );
  const { note: groupsNote, ...groups } = mcp.groups;
  assert.deepEqual(groups, {
    workItem: "DG-334",
    header: "Atlas-Tool-Groups",
    names: [...TOOL_GROUPS],
    default: [...DEFAULT_TOOL_GROUPS],
    all: ALL_TOOL_GROUPS,
    metaTool: "tools_enable",
    storedOn: "api_keys.tool_groups",
  });
  assert.match(groupsNote, /-32602/);
  // Owner decision 2026-11-11: groups are saved per API key; they shape the
  // listing and never authorization.
  assert.match(groupsNote, /saved on the API key/);
  assert.match(groupsNote, /grant or refuse nothing/);
  assert.equal(
    mcp.tools.find((tool) => tool.name === "tools_enable").group,
    "core",
  );
  const { note: budgetsNote, workItem: budgetsItem, ...budgets } = mcp.budgets;
  assert.equal(budgetsItem, "DG-334");
  assert.deepEqual(budgets, { ...MCP_BUDGETS });
  assert.match(budgetsNote, /DG-333/);

  // DG-334: every facade the registry offers follows the convention, and the
  // contract names exactly those (in its own order, pinned below; the
  // registry builds guide before the document tools that carry find);
  // find, guide and story come first.
  const facades = offeredTools.filter((tool) => tool.facade);
  assert.deepEqual(
    [...mcp.facades.offered].sort(),
    facades.map((tool) => tool.name).sort(),
  );
  for (const tool of facades) assert.deepEqual(facadeProblems(tool), []);
  assert.deepEqual(mcp.facades.first, ["find", "guide", "story"]);
  assert.equal(mcp.facades.convention, "docs/managed-mcp.md#facade-convention");

  // DG-334, owner decision 2026-11-11 (beta, no production users): no
  // deprecation calendar. A facade removes the family it replaces in the
  // same change, with the major bump. DG-331 shipped find, which replaced
  // reference_search and catalog_search (2.0.0); DG-333 offers the guide
  // facade and removes spec_guide, so the contract is 3.x.
  assert.deepEqual(mcp.deprecation, {
    workItem: "DG-334",
    decided: "2026-11-11",
    rule: "When a facade ships, the old tool family it replaces is removed in the same change, with the contract major bump in that change. No dual-listing, no retirement dates.",
    order:
      "One family at a time, as each facade ships (find, guide, story, ...); the tool groups cover the families not yet folded.",
  });
  // DG-335 added the lock, thread, inbox, history, media, people, design,
  // comment, proposal, access, activity, trash, project and product facades,
  // DG-227 the story facade.
  assert.deepEqual(mcp.facades.offered, [
    "find",
    "guide",
    "lock",
    "thread",
    "inbox",
    "history",
    "media",
    "people",
    "design",
    "story",
    "comment",
    "proposal",
    "access",
    "activity",
    "trash",
    "project",
    "product",
    // DG-533: the whiteboard facade (group whiteboards).
    "whiteboard",
    // DG-554: the chart facade (group charts).
    "chart",
    // DG-584: the table facade (group tables).
    "table",
    "workbook",
    // DG-592: the spreadsheet import (group tables).
    "spreadsheet",
  ]);
  // DG-227 folded the six story tools into the story facade: the major bump to 4.
  // DG-596 refuses chart formulas in the old chart language: the major bump to 5.
  assert.equal(SERVER_INFO.version.split(".")[0], "5");
  const offeredNames = offeredTools.map((tool) => tool.name);
  for (const removed of ["reference_search", "catalog_search", "spec_guide"]) {
    assert.ok(!offeredNames.includes(removed), removed);
    assert.ok(!mcp.tools.some((tool) => tool.name === removed), removed);
  }
  assert.equal(groupOf("find"), "core");
});

/**
 * DG-542 (contract 4.77.0, owner decision 2026-12-05): of the operations under export.create,
 * exactly one, the whiteboard export, is referenced by an MCP tool; every other one stays in
 * the exports exclusion.
 */
function assertOneMcpExport(api) {
  const mcp = api["x-managed-mcp"];
  const exportOps = Object.values(api.paths)
    .flatMap((methods) => Object.values(methods))
    .filter(
      (op) =>
        op?.["x-authorization-action"] === "export.create" &&
        op["x-status"] === "implemented",
    )
    .map((op) => op.operationId);
  const referenced = new Set(
    mcp.tools.flatMap((tool) => tool.operations ?? []),
  );
  assert.deepEqual(
    exportOps.filter((id) => referenced.has(id)),
    ["createWhiteboardExport"],
  );
  const excluded = mcp.exclusions.excluded.find((e) => e.family === "exports");
  for (const id of exportOps) {
    if (id === "createWhiteboardExport") continue;
    assert.ok(
      excluded.operations.includes(id),
      `${id} is in the exports exclusion`,
    );
  }
  assert.match(excluded.decision, /2026-11-12/);
  assert.match(excluded.decision, /2026-12-05/);
  assert.match(excluded.reason, /Whiteboard export is the single exception/);
}

test("DG-542: whiteboard export is the one MCP exception to the exports exclusion", () => {
  assertOneMcpExport(contract);
  const whiteboard = contract["x-managed-mcp"].tools.find(
    (t) => t.name === "whiteboard",
  );
  assert.ok(whiteboard.actions.includes("export.create"));
  // A tool that reached any other export breaks the rule.
  const widened = structuredClone(contract);
  widened["x-managed-mcp"].tools.push({
    name: "test-only",
    operations: ["createStoryPdf"],
  });
  assert.throws(() => assertOneMcpExport(widened));
});

/**
 * DG-330: the implemented operations that fit no owner exclusion and that no
 * open roadmap item plainly brings to MCP. The 33 found on 2026-11-11 went to
 * DG-335 by owner decision the same day, so the list is empty. It may only
 * shrink: adding a name here needs the owner's decision.
 */
const MCP_UNCLASSIFIED_2026_11_11 = Object.freeze([]);

test("hosted MCP coverage: every implemented operation has a tool, an owner exclusion or a planned item (DG-330)", async () => {
  const { exclusions, tools } = contract["x-managed-mcp"];
  assert.equal(exclusions.workItem, "DG-330");
  assert.equal(
    exclusions.convention,
    "docs/managed-mcp.md#coverage-and-exclusions",
  );
  assert.match(exclusions.rule, /may only shrink/);
  const byId = new Map(
    operations
      .filter((op) => typeof op.operationId === "string")
      .map((op) => [op.operationId, op]),
  );
  const referenced = new Set(tools.flatMap((tool) => tool.operations ?? []));
  const listed = new Map();
  const list = (where, id) => {
    assert.ok(byId.has(id), `${where}: ${id} is not a contract operation`);
    assert.ok(!referenced.has(id), `${where}: ${id} is referenced by a tool`);
    assert.ok(!listed.has(id), `${id} listed twice (${listed.get(id)})`);
    listed.set(id, where);
  };

  // Excluded: the owner's reason, decision and date (a calendar date).
  const families = new Set();
  for (const entry of exclusions.excluded) {
    assert.deepEqual(
      Object.keys(entry).sort(),
      ["decided", "decision", "family", "operations", "reason"],
      entry.family,
    );
    assert.ok(!families.has(entry.family), entry.family);
    families.add(entry.family);
    assert.match(entry.decided, /^\d{4}-\d{2}-\d{2}$/, entry.family);
    assert.equal(
      new Date(`${entry.decided}T00:00:00Z`).toISOString().slice(0, 10),
      entry.decided,
      entry.family,
    );
    assert.match(entry.decision, /\S/, entry.family);
    assert.ok(entry.reason.length > 20, entry.family);
    assert.ok(entry.operations.length > 0, entry.family);
    for (const id of entry.operations) list(`excluded ${entry.family}`, id);
  }
  // The seed exclusions of the item and their owner dates.
  assert.deepEqual(
    Object.fromEntries(exclusions.excluded.map((e) => [e.family, e.decided])),
    {
      auth: "2026-11-08",
      health: "2026-11-08",
      scim: "2026-12-02",
      events: "2026-11-08",
      "api-keys": "2026-11-08",
      "raw-bytes": "2026-11-08",
      announcements: "2026-11-03",
      "sharing-emails": "2026-10-11",
      "markdown-folder-import": "2026-10-27",
      admin: "2026-11-08",
      statistics: "2026-11-08",
      feedback: "2026-11-08",
      // Owner decision 2026-11-12 (contract 3.1.0): exported files stay in the browser;
      // owner decision 2026-12-05 (contract 4.77.0, DG-542) made whiteboard export the one
      // exception, named in the entry's decision; the exclusion keeps its own date.
      exports: "2026-11-12",
      // Owner decision 2026-11-23 (contract 4.1.0, DG-335): link previews stay
      // browser-session only.
      "link-preview": "2026-11-23",
      // DG-388 milestone 5: the imported file's bytes stay a browser download (owner
      // decision 2026-11-24).
      "import-source-bytes": "2026-11-24",
      // DG-403 (contract 1.32.0): the external scheduler's trigger is for the
      // platform's timer, never an assistant (owner decision 2026-11-30).
      "scheduler-trigger": "2026-11-30",
      // DG-401 (contracts 1.40.0, 1.41.0, 1.43.0): the setup wizard runs before any person or
      // API key exists (owner decision 2026-11-30).
      setup: "2026-11-30",
      // DG-488 (contract 1.44.0): only Home in the browser moves the Home mark (owner
      // decision 2026-11-30).
      "home-mark": "2026-11-30",
      "how-to-build-visit": "2026-12-07",
      // DG-495 (contract 1.61.0): Home's published-work list only aggregates, for the Home
      // tile, figures MCP clients already read (owner decision 2026-12-01, "Home only for now").
      "home-published": "2026-12-01",
      // DG-491 (contract 1.113.0): only the person hides Home's setup list (owner
      // decision 2026-12-01).
      "home-setup-hide": "2026-12-01",
      // DG-543 (contract 1.115.0): board consolidation runs only in Atlas, from the preview
      // through the source's retirement (owner decision 2026-12-04).
      "whiteboard-merge": "2026-12-04",
      // DG-567 (contract 1.120.0): a stale whiteboard proposal is combined in the browser only;
      // MCP keeps refusing it and names the combine (owner decision 2026-12-04, DG-533 K10).
      "whiteboard-combine": "2026-12-04",
      // DG-609 (contract 1.137.0, placeholder): only a person confirms an imported design
      // system's "check this" marks, on its page (owner decision 2026-12-05).
      "design-checks-confirm": "2026-12-05",
      // DG-591: the rows of a downloaded table serve the file writer in the browser; an
      // assistant reads rows with table verb read (supervisor decision 2026-12-31).
      "table-download-rows": "2026-12-31",
      // DG-610: only an administrator, in Atlas, changes the brand
      // settings; an assistant reads them (owner decision 2026-12-20, DG-610 question 2).
      "brand-settings": "2026-12-20",
    },
  );
  // DG-567: both combine operations are in the exclusion.
  assert.deepEqual(
    [
      ...exclusions.excluded.find((e) => e.family === "whiteboard-combine")
        .operations,
    ].sort(),
    operations
      .filter((op) => op.path.endsWith("/whiteboard-combine"))
      .map((op) => op.operationId)
      .sort(),
    "every operation under a /whiteboard-combine path is excluded",
  );
  // DG-543: every merge operation, the ones added later included, is in the exclusion;
  // none reaches a tool (list() above refuses a referenced one).
  const merge = exclusions.excluded.find(
    (e) => e.family === "whiteboard-merge",
  );
  const mergeOperations = operations
    .filter((op) => op.path.includes("/whiteboard-merge"))
    .map((op) => op.operationId)
    .sort();
  assert.ok(
    mergeOperations.length >= 7,
    "the merge routes are in the contract",
  );
  assert.deepEqual(
    [...merge.operations].sort(),
    mergeOperations,
    "every operation under a /whiteboard-merge path is excluded",
  );

  // Planned: an open roadmap item (not retired) brings the family to MCP;
  // the item moves the operations to a tool when it ships. That each named item is open is
  // checked beside the roadmap (scripts/tests/managed-mcp-coverage-inventory.test.mjs, which also checks that the item names the operations and that every mounted route has an operation or a recorded exclusion).
  for (const entry of exclusions.planned) {
    const { note, ...rest } = entry;
    assert.deepEqual(
      Object.keys(rest).sort(),
      ["family", "operations", "workItem"],
      entry.family,
    );
    if (note !== undefined) assert.match(note, /\S/, entry.family);
    assert.ok(!families.has(entry.family), entry.family);
    families.add(entry.family);
    assert.ok(entry.operations.length > 0, entry.family);
    for (const id of entry.operations) {
      assert.equal(byId.get(id)?.["x-status"], "implemented", id);
      list(`planned ${entry.family}`, id);
    }
  }
  // Owner decision 2026-11-08: these families reach MCP in DG-335 (exports
  // left the list by owner decision 2026-11-12 and are excluded above).
  // DG-335 moved locks, suggestions (with thread read and mute) and the
  // inbox from planned to its lock, thread and inbox facades, history
  // and compare to its history facade, media and people to its media
  // and people facades, and the Design area and theme artwork upload to its
  // design facade (the artwork bytes, getThemeArtwork, joined raw-bytes).
  for (const [name, family, operations] of [
    [
      "lock",
      "locks",
      [
        "getDocumentLock",
        "acquireDocumentLock",
        "releaseDocumentLock",
        "requestDocumentLockTakeover",
        "answerDocumentLockTakeover",
        "takeOverDocumentLock",
      ],
    ],
    [
      "thread",
      "suggestions",
      [
        "acceptCommentSuggestion",
        "rejectCommentSuggestion",
        "markCommentThreadRead",
        "muteCommentThread",
      ],
    ],
    [
      "inbox",
      "inbox",
      [
        "listInbox",
        "getInboxUnread",
        "markInboxEntryRead",
        "markAllInboxRead",
        "getDocumentWatch",
        "setDocumentWatch",
        "getNotificationSettings",
        "setNotificationSettings",
        // DG-488 (4.19.0): Home's two reads.
        "listNeeds",
        "listSince",
        // DG-493 (4.27.0): the person's own pins on Home.
        "getMyPins",
        "setMyPins",
        // DG-491 (5.15.0): Home's setup facts.
        "getMySetup",
      ],
    ],
    // DG-335 E2a (4.1.0): the person's own watch and notification choices.
    [
      "inbox",
      "watch-and-notifications",
      [
        "listInbox",
        "getInboxUnread",
        "markInboxEntryRead",
        "markAllInboxRead",
        "getDocumentWatch",
        "setDocumentWatch",
        "getNotificationSettings",
        "setNotificationSettings",
        // DG-488 (4.19.0): Home's two reads.
        "listNeeds",
        "listSince",
        // DG-493 (4.27.0): the person's own pins on Home.
        "getMyPins",
        "setMyPins",
        // DG-491 (5.15.0): Home's setup facts.
        "getMySetup",
      ],
    ],
    [
      "history",
      "history",
      ["listHistory", "compareHistory", "editRevisionSummary"],
    ],
    [
      "history",
      "compare",
      ["listHistory", "compareHistory", "editRevisionSummary"],
    ],
    [
      "media",
      "media",
      [
        "listMedia",
        "uploadMedia",
        "importMediaFromLink",
        "updateMediaItem",
        "deleteMediaItem",
        "createMediaFolder",
        "updateMediaFolder",
        "deleteMediaFolder",
        "uploadAsset",
        "promoteImage",
      ],
    ],
    [
      "people",
      "people",
      ["listCommentPeople", "searchPrincipals", "searchTablePeople"],
    ],
    [
      "design",
      "design-area",
      [
        "getDesignArea",
        "createDesignDraft",
        "getDesignImpact",
        "getDocument",
        "getRevision",
        "getPublishedDocument",
        "uploadThemeArtwork",
        "saveRevision",
        "getDesignDraftPackage",
        "putDesignTransferFile",
        "getDesignTransferFile",
        "getDesignPreview",
        "getDesignDraftPreview",
        "setDesignSamples",
        "uploadThemeFont",
        // DG-603: read part overview.
        "getDesignSystems",
        "getDesignSystem",
        // DG-607: read part design-md is the export's text.
        "getDesignSystemExport",
        // DG-611: verbs publish, folder-get, folder-set and folder-clear.
        "publishFolderDesignSystem",
        "getFolderDesignSystem",
        "setFolderDesignSystem",
        "clearFolderDesignSystem",
        // DG-608: impact with documentId.
        "getDesignDraftImpact",
        // DG-609: verb import.
        "importDesignSystem",
        // DG-610: verb brand-settings.
        "getBrandSettings",
      ],
    ],
    [
      "design",
      "theme-artwork",
      [
        "getDesignArea",
        "createDesignDraft",
        "getDesignImpact",
        "getDocument",
        "getRevision",
        "getPublishedDocument",
        "uploadThemeArtwork",
        "saveRevision",
        "getDesignDraftPackage",
        "putDesignTransferFile",
        "getDesignTransferFile",
        "getDesignPreview",
        "getDesignDraftPreview",
        "setDesignSamples",
        "uploadThemeFont",
        // DG-603: read part overview.
        "getDesignSystems",
        "getDesignSystem",
        // DG-607: read part design-md is the export's text.
        "getDesignSystemExport",
        // DG-611: verbs publish, folder-get, folder-set and folder-clear.
        "publishFolderDesignSystem",
        "getFolderDesignSystem",
        "setFolderDesignSystem",
        "clearFolderDesignSystem",
        // DG-608: impact with documentId.
        "getDesignDraftImpact",
        // DG-609: verb import.
        "importDesignSystem",
        // DG-610: verb brand-settings.
        "getBrandSettings",
      ],
    ],
    // DG-335 (4.1.0): the comment, proposal and access facades.
    [
      "comment",
      "comment-authoring",
      [
        "editCommentEntry",
        "deleteCommentEntry",
        "uploadCommentPicture",
        "listMyCommentThreads",
      ],
    ],
    [
      "proposal",
      "proposal-merge",
      [
        "getProposalSnapshot",
        "getProposalMerge",
        "getProposalCharts",
        "reconcileProposal",
        "getPublication",
      ],
    ],
    [
      "proposal",
      "publications",
      [
        "getProposalSnapshot",
        "getProposalMerge",
        "getProposalCharts",
        "reconcileProposal",
        "getPublication",
      ],
    ],
    [
      "access",
      "sharing-preview",
      ["previewFolderGrants", "getDocumentOwner", "setDocumentOwner"],
    ],
    [
      "access",
      "document-owner",
      ["previewFolderGrants", "getDocumentOwner", "setDocumentOwner"],
    ],
    // DG-335 E2a (4.1.0): the activity and trash facades.
    [
      "activity",
      "activity",
      [
        "getDocumentActivity",
        "getMyActivity",
        "getViewStats",
        "getDocumentUsedIn",
        "visitDocument",
        // DG-487 (API 1.34.0): verb recent.
        "listMyRecent",
      ],
    ],
    [
      "activity",
      "change-awareness",
      [
        "getDocumentActivity",
        "getMyActivity",
        "getViewStats",
        "getDocumentUsedIn",
        "visitDocument",
        // DG-487 (API 1.34.0): verb recent.
        "listMyRecent",
      ],
    ],
    [
      "trash",
      "deleted-folders",
      ["listDeletedFolders", "getDeletedFolder", "restoreDeletedFolder"],
    ],
    // DG-335 E3 (4.2.0): the last planned families, as facade verbs.
    [
      "media",
      "assets",
      [
        "listMedia",
        "uploadMedia",
        "importMediaFromLink",
        "updateMediaItem",
        "deleteMediaItem",
        "createMediaFolder",
        "updateMediaFolder",
        "deleteMediaFolder",
        "uploadAsset",
        "promoteImage",
      ],
    ],
    // DG-227 (5.16.0): DG-228's template version operations, as story verbs.
    // DG-294 (5.23.0): getStoryConsumers (story-sections), as story verb used-by.
    ...[
      "story-template-import",
      "story-readiness",
      "story-templates",
      "story-sections",
    ].map((family) => [
      "story",
      family,
      [
        "getStoryContract",
        "getDocument",
        "getRevision",
        "getStoryManifest",
        "createStory",
        // DG-557: create with a template's ID.
        "createFromTemplate",
        "saveRevision",
        "getStoryReadiness",
        "getStoryConsumers",
        "importStoryTemplate",
        "getStoryTemplatePanel",
        "getTemplateMigrationDetail",
        "getTemplatePublicationContract",
        "getProposalStoryContract",
        "getTemplateProposalReview",
        "setTemplateReviewStories",
      ],
    ]),
    [
      "project",
      "project-membership",
      [
        "listProjectUses",
        "listApplications",
        "setProjectContributors",
        "setProjectOwner",
      ],
    ],
    ["product", "product-from-catalog", ["createProductFromCatalog"]],
  ]) {
    assert.ok(
      !exclusions.planned.some((entry) => entry.family === family),
      family,
    );
    assert.deepEqual(
      tools.find((tool) => tool.name === name)?.operations,
      operations,
      name,
    );
  }

  // Unclassified: waits for the owner, and may only shrink.
  const { note: unclassifiedNote, operations: unclassified } =
    exclusions.unclassified;
  assert.match(unclassifiedNote, /owner decision/);
  for (const id of unclassified) {
    assert.ok(
      MCP_UNCLASSIFIED_2026_11_11.includes(id),
      `${id}: unclassified may only shrink; ask the owner to exclude it or plan it`,
    );
    assert.equal(byId.get(id)?.["x-status"], "implemented", id);
    list("unclassified", id);
  }
  assert.deepEqual(
    [...unclassified].sort(),
    [...MCP_UNCLASSIFIED_2026_11_11].sort(),
    "a classified operation leaves the pinned unclassified list in the same change",
  );

  // DG-335: the theme artwork bytes stay off MCP with every other picture's.
  assert.ok(
    exclusions.excluded
      .find((entry) => entry.family === "raw-bytes")
      .operations.includes("getThemeArtwork"),
  );
  // DG-549: and so do a theme's font bytes.
  assert.ok(
    exclusions.excluded
      .find((entry) => entry.family === "raw-bytes")
      .operations.includes("getThemeFont"),
  );

  // Coverage: no implemented operation is forgotten.
  const forgotten = [...byId.values()]
    .filter((op) => op["x-status"] === "implemented")
    .map((op) => op.operationId)
    .filter((id) => !referenced.has(id) && !listed.has(id));
  assert.deepEqual(
    forgotten,
    [],
    "implemented operations without a tool, an exclusion or a planned item",
  );
});

test("accepted roles, privacy, lineage, export and recovery decisions remain explicit", () => {
  assert.deepEqual(schemas.FolderRole.enum, [
    "reader",
    "contributor",
    "folder-owner",
  ]);
  const baseline = contract["x-acceptance-baseline"];
  assert.equal(baseline.eligibleUsers, 400);
  assert.deepEqual(baseline.concurrentUsers, { min: 5, max: 10 });
  assert.equal(baseline.rpoMinutes, 60);
  assert.equal(baseline.rtoMinutes, 240);
  assert.equal(baseline.employeeGithubRequired, false);
  assert.equal(baseline.selfApproval, true);
  const invariants = contract["x-policy-invariants"];
  for (const key of [
    "sourceLinkedRevocation",
    "restrictedChildrenStopInheritance",
    "allSavedRevisionsRetainedWhileDocumentExists",
    "exportsUngovernedAfterDownload",
    "publicationAuditAtomic",
  ])
    assert.equal(invariants[key], true);
  assert.equal(invariants.privateHistoryVisibleToFolderOwner, false);
  assert.equal(invariants.platformAdminRoutinePrivateAccess, false);
  assert.equal(
    schemas.ExportRequest.oneOf[0].properties.acknowledgeUngoverned.const,
    true,
  );
  assert.equal(
    schemas.Export.oneOf[0].properties.governance.const,
    "ungoverned-after-download",
  );
  assert.deepEqual(schemas.Lineage.required, [
    "sourceDocumentId",
    "sourcePublicationId",
    "sourceRevisionId",
  ]);
  assert.ok(
    schemas.Publication.required.includes("authorId") &&
      schemas.Publication.required.includes("approverId"),
  );
  const cases = contract["x-authorization-cases"];
  for (const name of [
    "folder-owner-private-history",
    "private-author-source-revoked",
    "parent-owner-restricted-child",
    "admin-private-content",
    "stale-publication",
  ])
    assert.equal(cases.find((item) => item.id === name)?.expected, "deny");
  assert.equal(
    cases.find((item) => item.id === "diagram-owner-self-approval")?.expected,
    "allow",
  );
  for (const entry of cases) assert.ok(actions[entry.operation], entry.id);
});

test("unknown corporate and policy choices are accountable gates, not approved defaults", () => {
  const gates = contract["x-decision-gates"];
  const decided = ["G-REVOCATION", "G-RESTRICTED-ADMIN", "G-PROTECTED-DETACH"];
  assert.equal(new Set(gates.map((gate) => gate.id)).size, gates.length);
  for (const id of [
    "G-AZURE",
    "G-IDENTITY",
    "G-REVOCATION",
    "G-RESTRICTED-ADMIN",
    "G-PROTECTED-DETACH",
    "G-RETENTION",
    "G-DEPLOYMENT",
    "G-OPS",
    "G-REGIONAL-DR",
    "G-CAPACITY",
    "G-HOSTED-MCP",
  ]) {
    const gate = gates.find((item) => item.id === id);
    assert.ok(
      gate?.accountableRole && gate.assignee && gate.gate && gate.untilResolved,
      id,
    );
    // A decided gate names who decided and when, and states which
    // co-sign-offs are still not recorded; every other gate stays open.
    if (decided.includes(id)) {
      assert.equal(gate.status, "decided", id);
      assert.equal(gate.decidedBy, "Business Owner", id);
      assert.match(gate.decidedOn, /^\d{4}-\d{2}-\d{2}$/, id);
      assert.match(gate.coSignOff, /not recorded/, id);
      assert.ok(gate.decision.length > 0, id);
    } else {
      assert.equal(gate.status, "open", id);
      for (const key of ["decidedBy", "decidedOn", "coSignOff"])
        assert.equal(gate[key], undefined, `${id}: ${key}`);
    }
  }
  for (const gate of gates)
    assert.ok(["open", "decided"].includes(gate.status), gate.id);
  // A partly decided gate stays open; each decided part records who and when.
  const capacity = gates.find((gate) => gate.id === "G-CAPACITY");
  assert.equal(capacity.status, "open");
  assert.deepEqual(
    capacity.partialDecisions.map((part) => part.part),
    ["document-size", "copy"],
  );
  for (const part of capacity.partialDecisions) {
    assert.equal(part.decidedBy, "Business Owner");
    assert.match(part.decidedOn, /^\d{4}-\d{2}-\d{2}$/);
    assert.match(part.coSignOff, /not recorded/);
  }
  assert.match(
    capacity.partialDecisions[0].decision,
    /at most 2,097,152 bytes of UTF-8/,
  );
  // Owner decision 2026-10-10 (DG-109): no per-person copy limit.
  assert.equal(capacity.partialDecisions[1].decidedOn, "2026-10-10");
  assert.match(
    capacity.partialDecisions[1].decision,
    /No per-person private copy limit/,
  );
  assert.equal(
    gates
      .filter((gate) => gate.partialDecisions)
      .map((gate) => gate.id)
      .join(),
    "G-IDENTITY,G-CAPACITY,G-HOSTED-MCP",
  );
  // Owner decision 2026-10-05: deployments turn people search and hosted MCP
  // on by default; the gates stay open and record the missing sign-offs.
  for (const [id, part] of [
    ["G-IDENTITY", "people-search-default"],
    ["G-HOSTED-MCP", "deployment-default"],
  ]) {
    const gate = gates.find((item) => item.id === id);
    assert.equal(gate.status, "open", id);
    assert.deepEqual(
      gate.partialDecisions.map((entry) => entry.part),
      [part],
      id,
    );
    for (const entry of gate.partialDecisions) {
      assert.equal(entry.decidedBy, "Business Owner", id);
      assert.equal(entry.decidedOn, "2026-10-05", id);
      assert.match(entry.coSignOff, /not recorded/, id);
    }
  }
  assert.match(
    gates.find((gate) => gate.id === "G-REVOCATION").decision,
    /15 minutes.*read-only.*one further hour.*revokes immediately/s,
  );
  assert.match(
    gates.find((gate) => gate.id === "G-RESTRICTED-ADMIN").decision,
    /administrator group.*audited.*no content read access/s,
  );
  assert.match(
    gates.find((gate) => gate.id === "G-PROTECTED-DETACH").decision,
    /cannot be detached in Internal V1.*used as published or replaced.*detach requests are refused/s,
  );
  for (const op of operations)
    if (op["x-policy-gate"])
      assert.ok(gates.some((gate) => gate.id === op["x-policy-gate"]));
  assert.deepEqual(contract["x-deferred-v2"], [
    "DG-29",
    "DG-32",
    "DG-33",
    "DG-39",
    "DG-40",
    "DG-63",
    "DG-66",
  ]);
  assert.match(contract["x-policy-invariants"].protectedDetachDefault, /^deny/);
  assert.match(
    contract["x-policy-invariants"].permanentPurgeDefault,
    /^disabled/,
  );
});

// Existing shape checker covers these grant fixtures (objects, arrays, strings,
// enums, required and additional properties). Standards validation is separate.
function expandReferences(value) {
  if (!value || typeof value !== "object") return value;
  if (value.$ref) return expandReferences(resolve(value));
  if (Array.isArray(value)) return value.map(expandReferences);
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [key, expandReferences(child)]),
  );
}

test("grant replacement accepts new principals without fabricated IDs and rejects caller IDs", () => {
  const fixtures = contract["x-request-shape-fixtures"];
  assert.ok(
    fixtures.some(
      (fixture) =>
        fixture.id === "fresh-grant-without-server-id" && fixture.valid,
    ),
  );
  assert.ok(
    fixtures.some(
      (fixture) => fixture.id === "caller-supplied-grant-id" && !fixture.valid,
    ),
  );
  for (const fixture of fixtures) {
    const issue = checkArgs(
      expandReferences(schemas[fixture.schema]),
      fixture.value,
    );
    assert.equal(issue === null, fixture.valid, `${fixture.id}: ${issue}`);
    if (fixture.valid)
      assert.doesNotThrow(() =>
        validateManagedModel(fixture.schema, fixture.value),
      );
    else
      assert.throws(() => validateManagedModel(fixture.schema, fixture.value));
  }
  const request = resolve(schemas.SetGrants.properties.grants.items);
  assert.ok(!request.required.includes("id"));
  assert.ok(schemas.Grant.required.includes("id"));
  assert.match(
    schemas.SetGrants.description,
    /preserves IDs for retained principals/,
  );
  assert.match(
    schemas.SetGrants.description,
    /Reject duplicate principal identities/,
  );
});

test("proposal fixtures distinguish immutable origin from initial and reconciled review bases", () => {
  const rules = contract["x-proposal-base-rules"];
  for (const key of [
    "submittedRevisionMustBelongToSubmittedDocument",
    "submittedRevisionBaseMustEqualProposalBase",
    "proposalBaseMustBeCurrentTargetPublication",
    "privateOriginDocumentMustEqualTarget",
    "privateOriginPublicationMayDifferFromReviewBase",
    "initialSharedProposalAllowsNullLineageAndBase",
    "reconciliationPreservesOriginRevocation",
    "revisionAppendOnReviewBaseChange",
  ])
    assert.equal(rules[key], true);
  const cases = contract["x-proposal-base-cases"];
  const initial = cases.find(
    (entry) => entry.id === "initial-shared-publication",
  );
  assert.equal(initial.expected, "allow");
  assert.equal(
    initial.request.submittedDocumentId,
    initial.request.targetDocumentId,
  );
  assert.equal(initial.originLineage, null);
  assert.equal(initial.request.expectedPublicationId, null);
  assert.equal(initial.submittedRevisionReviewBasePublicationId, null);
  assert.equal(initial.currentTargetPublicationId, null);
  const reconciled = cases.find(
    (entry) => entry.id === "private-origin-p7-review-base-p8",
  );
  assert.equal(reconciled.expected, "allow");
  assert.equal(
    reconciled.originLineage.sourceDocumentId,
    reconciled.request.targetDocumentId,
  );
  assert.notEqual(
    reconciled.originLineage.sourcePublicationId,
    reconciled.request.expectedPublicationId,
  );
  assert.equal(
    reconciled.submittedRevisionReviewBasePublicationId,
    reconciled.request.expectedPublicationId,
  );
  assert.equal(
    reconciled.reviewBaseTargetDocumentId,
    reconciled.request.targetDocumentId,
  );
  assert.equal(
    reconciled.currentTargetPublicationId,
    reconciled.request.expectedPublicationId,
  );
  for (const id of [
    "unrelated-review-base",
    "reconciled-copy-source-revoked",
    "proposal-base-does-not-match-submitted-revision",
  ])
    assert.equal(cases.find((entry) => entry.id === id).expected, "deny");
  const revoked = cases.find(
    (entry) => entry.id === "reconciled-copy-source-revoked",
  );
  assert.deepEqual(revoked.originLineage, reconciled.originLineage);
  assert.equal(revoked.sourceAccess, false);
  const baseOnly = cases.find(
    (entry) => entry.id === "base-only-reconciliation-appends-revision",
  );
  assert.equal(baseOnly.expected, "allow");
  assert.equal(baseOnly.previousYamlHash, baseOnly.submittedYamlHash);
  assert.notEqual(
    baseOnly.previousRevisionId,
    baseOnly.request.submittedRevisionId,
  );
  assert.notEqual(
    baseOnly.previousRevisionReviewBasePublicationId,
    baseOnly.submittedRevisionReviewBasePublicationId,
  );
  assert.deepEqual(baseOnly.originLineage, reconciled.originLineage);
  assert.ok(schemas.Revision.required.includes(rules.revisionBaseField));
  assert.ok(schemas.SaveRevision.properties[rules.revisionBaseField]);
  assert.ok(!schemas.SaveRevision.required.includes(rules.revisionBaseField));
  assert.match(
    schemas.SaveRevision.properties.reviewBasePublicationId.description,
    /omission inherits the parent revision base/,
  );
  assert.match(
    schemas.SaveRevision.properties.reviewBasePublicationId.description,
    /even when YAML bytes\/contentHash are unchanged/,
  );
});

function resultSchema(operationId, code) {
  const op = operations.find((o) => o.operationId === operationId);
  code ??= Object.keys(op?.responses ?? {}).find((key) => Number(key) < 300);
  return op?.responses[code]?.content?.["application/json"]?.schema?.$ref;
}
test("authoring, public and review routes have explicit safe response contracts", () => {
  for (const [operation, name] of Object.entries({
    listDocuments: "DocumentPage",
    getDocument: "Document",
    listLibrary: "PublishedDocumentPage",
    getPublishedDocument: "PublishedDocument",
    getPublication: "PublicPublication",
    listPublications: "PublicPublicationPage",
    getPublicationSnapshot: "PublicationSnapshot",
    getRevisionSnapshot: "RenderSnapshot",
    getProposal: "ReviewProposal",
    listProposals: "ReviewProposalPage",
    decideProposal: "ReviewProposal",
    approveProposal: "PublicPublication",
    getProposalSnapshot: "RenderSnapshot",
    getReview: "Review",
    // DG-315: the approval merge of a stale suggestion.
    getProposalMerge: "ProposalMerge",
    // DG-557: the charts an approval publishes.
    getProposalCharts: "ApprovalCharts",
    getFolderPublicationItemCharts: "ApprovalCharts",
    // DG-301: the planned effective-access read gave way to the
    // document's own grants (the single-asset sharing dialog).
    getDocumentAccess: "GrantPage",
    getFolderAccess: "FolderAccess",
    searchPrincipals: "PrincipalPage",
    listCatalog: "CatalogEntryPage",
    resolveCatalog: "CatalogResolution",
    readReference: "ScopedReference",
    listDeletedDocuments: "DeletedDocumentPage",
    getDeletedDocument: "DeletedDocumentItem",
    restoreDeletedDocument: "Document",
    listDeletedFolders: "DeletedFolderPage",
    getDeletedFolder: "DeletedFolderItem",
    restoreDeletedFolder: "Folder",
    getExportMaterialization: "ExportMaterialization",
    getCsrf: "CsrfToken",
  }))
    assert.equal(
      resultSchema(operation),
      `#/components/schemas/${name}`,
      operation,
    );
  assert.equal(
    resultSchema("uploadAsset", 201),
    "#/components/schemas/StagedAsset",
  );
  assert.equal(
    resultSchema("createExport", 201),
    "#/components/schemas/Export",
  );
  assert.equal(
    contract.paths["/api/v1/exports/{exportId}/download"],
    undefined,
  );
  assert.equal(
    contract.paths["/api/v1/documents/{documentId}/restore"].post[
      "x-authorization-action"
    ],
    "history.restore",
  );
  assert.equal(
    contract.paths["/api/v1/documents/{documentId}/restore-deleted"].post[
      "x-authorization-action"
    ],
    "document.restore",
  );
  for (const op of operations) {
    // The scheduler trigger takes no Origin (no browser; asserted above), nor
    // does the SAML assertion consumer service (the provider's cross-site POST;
    // asserted above), nor a link's upload (a script; the token is the credential),
    // nor SCIM (the identity provider's server; its provisioning token is the credential).
    if (
      ["post", "put", "patch", "delete"].includes(op.method) &&
      !SCHEDULER_TRIGGER_OPERATIONS.includes(op.operationId) &&
      !SCIM_OPERATIONS.includes(op.operationId) &&
      !IDENTITY_CROSS_SITE_OPERATIONS.includes(op.operationId) &&
      !DESIGN_LINK_OPERATIONS.includes(op.operationId) &&
      !IMPORT_LINK_OPERATIONS.includes(op.operationId)
    )
      assert.ok(
        op.parameters
          .map(resolve)
          .some((p) => p.name === "Origin" && p.required),
        op.operationId,
      );
    if (["/api/auth/login", "/api/auth/callback"].includes(op.path))
      assert.match(op["x-auth-protocol-exception"], /state, nonce and PKCE/);
    for (const raw of Object.values(op.responses)) {
      const response = resolve(raw);
      if (response.headers?.ETag)
        assert.deepEqual(response.headers.ETag.schema, {
          $ref: "#/components/schemas/MutationETag",
        });
      if (response.headers?.["Cache-Control"])
        assert.equal(
          response.headers["Cache-Control"].schema.const,
          "no-store",
        );
    }
  }
});

test("normative nested objects are closed; intentional content maps have explicit key/value bounds", () => {
  for (const [name, schema] of Object.entries(schemas))
    walk(schema, (node) => {
      if (node.type === "object") {
        assert.ok(
          node.additionalProperties === false || node.propertyNames,
          name,
        );
        if (node.additionalProperties !== false) {
          assert.ok(node.maxProperties > 0, name);
          assert.ok(
            node.additionalProperties &&
              typeof node.additionalProperties === "object",
            name,
          );
        }
      }
      if (node.type === "array")
        assert.ok(Number.isSafeInteger(node.maxItems), name);
    });
});

test("folder parent display is separate from authoritative hierarchy and flat candidate discovery", () => {
  assert.match(
    contract.components.schemas.Folder.properties.parentId.description,
    /inaccessible/,
  );
  assert.match(
    contract.components.schemas.Folder.properties.parentId.description,
    /never establishes root/,
  );
  const parameters = contract.paths["/api/v1/folders"].get.parameters.map(
    (p) => p.name,
  );
  assert.ok(!parameters.includes("parentId"));
});

test("comparison contracts require explicit safe-YAML semantic availability", () => {
  for (const name of ["Compare", "SnapshotCompare"]) {
    assert.ok(
      contract.components.schemas[name].required.includes("semanticStatus"),
    );
    assert.deepEqual(
      contract.components.schemas[name].properties.semanticStatus.enum,
      ["available", "unavailable"],
    );
  }
});

test("B3 authoring contract aligns exact source/diff bounds and publication title default", () => {
  assert.equal(schemas.Revision.properties.yaml.maxLength, 2000000);
  assert.equal(schemas.Compare.properties.exactYamlDiff.maxLength, 4000000);
  assert.deepEqual(schemas.CreateCopy.required, ["sourcePublicationId"]);
});

test("DG-136: doc is a stored document kind only; its create takes exact Markdown without dependencies", () => {
  // DG-145: every stored-kind enum also names the Image asset kind, which
  // only the server's promote creates (CreateDocument's kinds never name it).
  // DG-221: and the two Presentation kinds, which the generic create never
  // makes either. DG-260: and the project kind, which only createProject
  // makes. DG-256: and the product kind, which only createProduct makes.
  const STORED = [
    "diagram",
    "component",
    "catalog-entry",
    "doc",
    "image",
    "story",
    "story-template",
    "project",
    "product",
    // DG-320: the theme and the document design, which the generic create never makes.
    "theme",
    "document-design",
    // DG-533: the whiteboard, which the generic create makes (its own branch).
    "whiteboard",
    // DG-554: the chart, which the generic create makes (its own branch).
    "chart",
    // DG-547: the theme package, which the generic create never makes.
    "design-package",
    // DG-584: the table, which the generic create makes (its own branch, in a folder).
    "table",
    // DG-587: the workbook, which the workbook create makes with its tables.
    "workbook",
    // DG-590: the form, which the generic create makes (its own branch, in a folder).
    "form",
  ];
  assert.ok(!JSON.stringify(schemas.CreateDocument).includes('"image"'));
  assert.ok(
    !JSON.stringify(schemas.CreateDocument).includes('"design-package"'),
  );
  assert.ok(!JSON.stringify(schemas.CreateDocument).includes('"theme"'));
  assert.ok(
    !JSON.stringify(schemas.CreateDocument).includes('"document-design"'),
  );
  assert.ok(!JSON.stringify(schemas.CreateDocument).includes('"presentation'));
  assert.ok(!JSON.stringify(schemas.CreateDocument).includes('"story'));
  assert.ok(!JSON.stringify(schemas.CreateDocument).includes('"project"'));
  assert.ok(!JSON.stringify(schemas.CreateDocument).includes('"product"'));
  // Every stored-kind enum names all four kinds; nothing else in the contract names `doc`,
  // so no dependency, pin or replacement kind admits a document yet.
  const stored = [];
  const docMentions = [];
  walk(contract, (node) => {
    if (Array.isArray(node.enum) && node.enum.includes("catalog-entry"))
      stored.push(node.enum);
    if (
      (Array.isArray(node.enum) && node.enum.includes("doc")) ||
      node.const === "doc"
    )
      docMentions.push(node);
  });
  // 13: DG-137 D5 adds ResolvedEmbedTarget.kind (a resolved part's stored kind).
  // +1: DG-143 PartChange.kind (a changed part's stored kind).
  // +3: DG-145 ReviewProposal.kind (the property and its two display-metadata branches).
  // +1: DG-216 CommentSearchHit.documentKind (the commented document's kind).
  // +2: DG-260 ProductAsset.kind and ProductPicture.kind (a referenced document's kind).
  // +1: DG-301 UnreadableParts.parts[].kind (a part's stored kind).
  // +2: DG-487 RecentItem.kind and listMyRecent's kind query (a recent document's kind:
  // every stored kind but RECENT_EXCLUDED_KINDS, images and brand templates, owner decision
  // 2026-11-30).
  // +1: DG-495 PublishedWorkItem.kind (one of the person's publications: every stored kind).
  // +3: DG-494 HomeFeaturedItem.kind (the library item's kind, the property and its
  // two display-metadata branches, as PublishedDocumentItem).
  assert.equal(stored.length, 27);
  assert.ok(schemas.ReviewProposal.required.includes("kind"));
  for (const branch of schemas.ReviewProposal.oneOf)
    assert.ok(branch.required.includes("kind"));
  const recentEnums = new Set([
    schemas.RecentItem.properties.kind.enum,
    contract.paths["/api/v1/me/recent"].get.parameters.find(
      (parameter) => parameter.name === "kind",
    ).schema.enum,
  ]);
  assert.equal(stored.filter((kinds) => recentEnums.has(kinds)).length, 2);
  const RECENT_KINDS = STORED.filter(
    (kind) => !RECENT_EXCLUDED_KINDS.includes(kind),
  );
  for (const kinds of stored)
    assert.deepEqual(kinds, recentEnums.has(kinds) ? RECENT_KINDS : STORED);
  // +1: DG-143 UsedInEntry.kind (diagram, component or doc and, DG-256, a
  // product that pins the document, DG-554, a story whose slides pin it and, DG-541, a whiteboard that places it;
  // never a catalog entry).
  // +1: DG-143 InboxEntry.part.kind (the part's kind: diagram, component or
  // doc and, DG-145, an Image asset a document pins).
  // +1: DG-258 ProductUseEntry.kind (a source that uses a product: diagram,
  // component or doc).
  // +1: DG-326 DesignFollowerKind (the kind of a document following a design).
  // +1: DG-469 StalePin.kind (the kind of a pinned target: a diagram, an
  // included doc, an image, a project, a story or a product).
  // +1: DG-552 DesignSample.kind (a story, document or diagram a design is tried out on).
  assert.equal(docMentions.length, stored.length + 7);
  assert.deepEqual(schemas.UsedInEntry.properties.kind.enum, [
    "diagram",
    "component",
    "doc",
    "product",
    "story",
    "whiteboard",
    // DG-593: a chart that reads the rows of a table.
    "chart",
  ]);
  assert.deepEqual(schemas.ProductUseEntry.properties.kind.enum, [
    "diagram",
    "component",
    "doc",
  ]);
  // DG-288: and a story whose shared section changed.
  assert.deepEqual(schemas.InboxEntry.properties.part.properties.kind.enum, [
    "diagram",
    "component",
    "doc",
    "image",
    "story",
  ]);
  for (const name of ["DependencySelection", "ScopedReference"])
    walk(schemas[name], (node) => {
      assert.ok(!(node.enum ?? []).includes("doc"), name);
      assert.notEqual(node.const, "doc", name);
    });
  assert.deepEqual(schemas.ComponentReplacementCandidate.properties.kind.enum, [
    "diagram",
    "component",
  ]);

  // CreateDocument: catalog entry, then diagram/component (hosted MCP reads branch 1), then doc,
  // then (DG-533) the whiteboard: exact YAML, schema version 1, no dependency selections,
  // then (DG-554) the chart: the same, at most the chart format's 1,000,000 bytes.
  const branches = schemas.CreateDocument.oneOf;
  // Then (DG-574) the chart made in a document, story or whiteboard; (DG-584) the table, in a
  // folder only, exact YAML at most 1,000,000 bytes, schema version 1, no dependency selections.
  // DG-590: and the form, shaped as the table is.
  assert.equal(branches.length, 8);
  const branchOf = (kind) =>
    branches.find((branch) => branch.properties.kind.const === kind);
  const { description: _, ...form } = branchOf("form");
  const { description: __, ...likeTable } = structuredClone(branchOf("table"));
  likeTable.properties.kind.const = "form";
  assert.deepEqual(form, likeTable);
  const table = branches.find(
    (branch) => branch.properties.kind.const === "table",
  );
  assert.ok(table);
  assert.equal(table.properties.yaml.maxLength, 1_000_000);
  assert.ok(table.required.includes("folderId"));
  assert.equal(table.additionalProperties, false);
  assert.equal(schemas.CreateCopy.properties.rows.enum.join(), "with,empty");
  const chart = branches[4];
  assert.equal(chart.properties.kind.const, "chart");
  assert.equal(chart.properties.yaml.maxLength, 1000000);
  assert.equal(chart.properties.dependencySelections.maxItems, 0);
  assert.deepEqual(chart.required, branches[1].required);
  assert.equal(chart.additionalProperties, false);
  const board = branches[3];
  assert.equal(board.properties.kind.const, "whiteboard");
  assert.equal(board.properties.schemaVersion.const, undefined);
  assert.equal(board.properties.yaml.maxLength, 2000000);
  assert.equal(board.properties.dependencySelections.maxItems, 0);
  assert.deepEqual(board.required, branches[1].required);
  assert.equal(board.additionalProperties, false);
  assert.equal(branches[0].properties.kind.const, "catalog-entry");
  assert.deepEqual(branches[1].properties.kind.enum, ["diagram", "component"]);
  const doc = branches[2];
  assert.equal(doc.properties.kind.const, "doc");
  assert.equal(doc.properties.yaml.maxLength, 2000000);
  assert.equal(doc.properties.dependencySelections.maxItems, 0);
  assert.deepEqual(doc.required, branches[1].required);
  assert.equal(doc.additionalProperties, false);

  const create = {
    folderId: "00000000-0000-4000-8000-000000000001",
    title: "Solution design",
    kind: "doc",
    yaml: "---\nkind: solution-design\n---\n# Solution design\r\n\ttrailing \n",
    schemaVersion: "1",
    dependencySelections: [],
  };
  assert.deepEqual(validateManagedModel("CreateDocument", create), create);
  validateManagedModel("CreateDocument", {
    ...create,
    yaml: "#".repeat(2000000),
  });
  const refused = [
    {
      ...create,
      dependencySelections: [
        { kind: "catalog", reference: "catalog/aws/lambda", sources: [] },
      ],
    },
    {
      ...create,
      catalogSource: {
        format: "atlas-catalog-v1",
        role: "vendor",
        vendor: "acme",
      },
    },
    { ...create, yaml: "#".repeat(2000001) },
    { ...create, kind: "document" },
  ];
  const missing = { ...create };
  delete missing.dependencySelections;
  refused.push(missing);
  for (const body of refused)
    assert.throws(() => validateManagedModel("CreateDocument", body));
});

const operation = (operationId) =>
  operations.find((op) => op.operationId === operationId);

test("Personal and Shared areas are cursor reads with a closed area model", () => {
  const area = operation("getPersonalArea");
  const sharedList = operation("listSharedFolders");
  assert.equal(`${area.method} ${area.path}`, "get /api/v1/personal");
  assert.equal(`${sharedList.method} ${sharedList.path}`, "get /api/v1/shared");
  for (const op of [area, sharedList]) {
    assert.equal(op["x-status"], "implemented");
    assert.equal(op["x-work-item"], "DG-75");
    assert.deepEqual(
      op.parameters.map((p) => p.$ref),
      ["#/components/parameters/Cursor", "#/components/parameters/Limit"],
    );
  }
  assert.equal(area["x-authorization-action"], "folder.read");
  assert.equal(sharedList["x-authorization-action"], "folder.list");
  assert.equal(
    resultSchema("getPersonalArea"),
    "#/components/schemas/PersonalArea",
  );
  assert.equal(
    resultSchema("listSharedFolders"),
    "#/components/schemas/FolderPage",
  );
  assert.ok(area.responses[200].headers.ETag);
  assert.equal(sharedList.responses[200].headers.ETag, undefined);
  assert.deepEqual(schemas.PersonalArea.required, ["root", "children"]);
  assert.equal(schemas.PersonalArea.additionalProperties, false);
  const folder = {
    id: "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30",
    parentId: null,
    name: "Personal",
    accessMode: "restricted",
    ownerIds: ["0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b31"],
    policyRevision: "1",
  };
  const value = { root: folder, children: { items: [], nextCursor: null } };
  assert.deepEqual(validateManagedModel("PersonalArea", value), value);
  assert.throws(() =>
    validateManagedModel("PersonalArea", { ...value, owner: "x" }),
  );
  // Shared owner label: optional and only a bounded display name.
  assert.ok(!schemas.Folder.required.includes("ownerDisplay"));
  assert.deepEqual(Object.keys(schemas.Folder.properties.ownerDisplay).sort(), [
    "description",
    "maxLength",
    "minLength",
    "type",
  ]);
  assert.equal(schemas.Folder.properties.ownerDisplay.type, "string");
  validateManagedModel("Folder", { ...folder, ownerDisplay: "Ada" });
  assert.throws(() =>
    validateManagedModel("Folder", { ...folder, ownerDisplay: "" }),
  );
  assert.throws(() =>
    validateManagedModel("Folder", {
      ...folder,
      ownerDisplay: { id: folder.ownerIds[0], displayName: "Ada" },
    }),
  );
});

test("the Public area is a cursor read with fixed children named by slot (DG-126)", () => {
  const area = operation("getPublicArea");
  assert.equal(`${area.method} ${area.path}`, "get /api/v1/public");
  assert.equal(area["x-status"], "implemented");
  assert.equal(area["x-work-item"], "DG-126");
  assert.equal(area["x-authorization-action"], "folder.read");
  assert.deepEqual(
    area.parameters.map((p) => p.$ref),
    ["#/components/parameters/Cursor", "#/components/parameters/Limit"],
  );
  assert.equal(
    resultSchema("getPublicArea"),
    "#/components/schemas/PublicArea",
  );
  assert.ok(area.responses[200].headers.ETag);
  assert.ok(area.responses[404]);
  assert.deepEqual(schemas.PublicArea.required, ["root", "children"]);
  assert.equal(schemas.PublicArea.additionalProperties, false);
  // The slot is optional, closed to the fixed Public folders (DG-260 adds
  // its Projects, DG-256 its Products), never required. DG-297: the four
  // former Personal slots are gone. DG-298: Assets replaces the sections
  // Diagrams, Documents and Components, which are ordinary folders now.
  // DG-299: the Catalog is its own area; its root carries catalog-root.
  // DG-320: the Design root and its three sections carry their own slots.
  assert.ok(!schemas.Folder.required.includes("slot"));
  assert.deepEqual(schemas.Folder.properties.slot.enum, [
    "public-root",
    "public-assets",
    "public-templates",
    "public-examples",
    "public-projects",
    "public-products",
    "catalog-root",
    "design-root",
    "design-themes",
    "design-stories",
    "design-documents",
  ]);
  for (const slot of schemas.Folder.properties.slot.enum)
    assert.ok(!slot.startsWith("personal-"), slot);
  const root = {
    id: "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b40",
    parentId: null,
    name: "Public",
    accessMode: "restricted",
    ownerIds: ["0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b31"],
    policyRevision: "1",
    slot: "public-root",
  };
  const child = {
    ...root,
    id: "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b41",
    parentId: root.id,
    name: "Assets",
    accessMode: "inherited",
    slot: "public-assets",
  };
  const value = { root, children: { items: [child], nextCursor: null } };
  assert.deepEqual(validateManagedModel("PublicArea", value), value);
  // DG-298: the former sections' slots are no longer valid.
  for (const slot of [
    "public-diagrams",
    "public-documents",
    "public-components",
  ])
    assert.throws(() => validateManagedModel("Folder", { ...root, slot }));
  assert.throws(() =>
    validateManagedModel("Folder", { ...root, slot: "public-anything" }),
  );
  assert.throws(() => validateManagedModel("Folder", { ...root, slot: null }));
  // The MCP tool list names the Public area read.
  const tool = contract["x-managed-mcp"].tools.find(
    (t) => t.name === "public_get",
  );
  assert.deepEqual(tool, {
    name: "public_get",
    group: "documents",
    operations: ["getPublicArea"],
    actions: ["mcp.connect", "folder.read"],
  });
});

// DG-320 (RS-27 concept §2.1, §2.3): the Design area is read like Public:
// one root, its three fixed sections named by slot, everyone signed in reads.
test("the Design area is a cursor read with its three sections named by slot (DG-320)", () => {
  const area = operation("getDesignArea");
  assert.equal(`${area.method} ${area.path}`, "get /api/v1/design-area");
  assert.equal(area["x-status"], "implemented");
  assert.equal(area["x-work-item"], "DG-320");
  assert.equal(area["x-authorization-action"], "folder.read");
  assert.deepEqual(area.security, [{ managedSession: [] }]);
  assert.deepEqual(
    area.parameters.slice(0, 2).map((p) => p.$ref),
    ["#/components/parameters/Cursor", "#/components/parameters/Limit"],
  );
  // DG-625: the one opt-in, `include=designs`, and nothing else.
  assert.deepEqual(area.parameters.slice(2), [
    {
      name: "include",
      in: "query",
      required: false,
      description: area.parameters[2].description,
      schema: { type: "string", enum: ["designs"], maxLength: 16 },
    },
  ]);
  assert.deepEqual(schemas.DesignArea.properties.designs, {
    type: "array",
    maxItems: 100,
    items: { $ref: "#/components/schemas/DesignAreaSection" },
  });
  assert.deepEqual(schemas.DesignAreaSection.required, [
    "folderId",
    "complete",
    "items",
  ]);
  assert.deepEqual(schemas.DesignAreaDesign.required, ["document", "source"]);
  assert.equal(
    resultSchema("getDesignArea"),
    "#/components/schemas/DesignArea",
  );
  assert.ok(area.responses[200].headers.ETag);
  for (const status of [400, 401, 404, 429, 500, 503])
    assert.ok(area.responses[status], String(status));
  assert.match(area.description, /only an administrator changes the owners/i);
  assert.match(area.description, /on one section only that section/);
  assert.deepEqual(schemas.DesignArea.required, ["root", "children"]);
  assert.equal(schemas.DesignArea.additionalProperties, false);
  const root = {
    id: "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b50",
    parentId: null,
    name: "Design",
    accessMode: "restricted",
    ownerIds: ["0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b31"],
    policyRevision: "1",
    slot: "design-root",
  };
  const sections = [
    ["design-themes", "Themes"],
    ["design-stories", "Story designs"],
    ["design-documents", "Document designs"],
  ].map(([slot, name], i) => ({
    ...root,
    id: `0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b5${i + 1}`,
    parentId: root.id,
    name,
    accessMode: "inherited",
    slot,
  }));
  const value = { root, children: { items: sections, nextCursor: null } };
  assert.deepEqual(validateManagedModel("DesignArea", value), value);
  for (const slot of ["design-artwork", "design-theme", "Design"])
    assert.throws(() => validateManagedModel("Folder", { ...root, slot }));
  assert.throws(() =>
    validateManagedModel("DesignArea", { ...value, extra: true }),
  );
});

test("revision reads may carry the author display; it is never required", () => {
  assert.equal(
    schemas.Revision.properties.author.$ref,
    "#/components/schemas/SubjectDisplay",
  );
  assert.ok(!schemas.Revision.required.includes("author"));
  for (const id of ["listRevisions", "getRevision"])
    assert.equal(operation(id)["x-status"], "implemented", id);
});

test("CreateFolder owners are optional only through the documented Personal default", () => {
  assert.deepEqual(schemas.CreateFolder.required, [
    "parentId",
    "name",
    "accessMode",
    "grants",
  ]);
  const owners = schemas.CreateFolder.properties.owners;
  assert.match(owners.description, /caller's own Personal tree/);
  assert.match(owners.description, /400 invalid-request/);
  assert.equal(owners.minItems, 1);
});

test("CreateCopy accepts an optional destination; the copy route is implemented", () => {
  assert.deepEqual(schemas.CreateCopy.required, ["sourcePublicationId"]);
  assert.equal(
    schemas.CreateCopy.properties.destinationFolderId.format,
    "uuid",
  );
  assert.match(
    schemas.CreateCopy.properties.destinationFolderId.description,
    /caller's own Personal tree.*404 not-found/s,
  );
  assert.equal(schemas.CreateCopy.additionalProperties, false);
  const copy = operation("createPrivateCopy");
  assert.equal(copy["x-status"], "implemented");
  assert.equal(copy["x-authorization-action"], "copy.create");
  for (const code of ["201", "400", "401", "403", "404", "409", "413", "503"])
    assert.ok(copy.responses[code], code);
});

test("proposal and library reads document their reviewer and filter semantics, and the approval refusals", () => {
  assert.match(
    operation("listProposals").description,
    /view=reviewable lists the proposals the caller may decide now/,
  );
  assert.match(operation("listProposals").description, /defaults to submitted/);
  assert.match(operation("listProposals").description, /400 invalid-request/);
  // The library filters are served (never refused), bound to the cursor, and on MCP too.
  const library = operation("listLibrary").description;
  assert.match(library, /folderId keeps the documents directly in that folder/);
  assert.match(library, /unreadable folder is 404/);
  assert.match(library, /query keeps those whose shown title contains/);
  assert.match(library, /query \(1-256/);
  assert.match(library, /matched only against already authorized items/);
  assert.match(library, /repeat the same folderId and query/);
  assert.doesNotMatch(library, /Partially implemented|refused with 400/);
  assert.match(
    contract["x-managed-mcp"].tools.find((t) => t.name === "library_list")
      .authorization,
    /folderId is a folder\.read of that folder first/,
  );
  // An approval names a draft link only to an approver who may read it.
  const approval = operation("approveProposal").description;
  assert.match(approval, /409 conflict whose message names the link/);
  assert.match(approval, /approver may read that revision \(history\.read\)/);
  assert.match(approval, /stays the bare 404/);
  // DG-139 step 5: proposal and publication asset bytes are served, as the
  // four image types (never application/octet-stream).
  for (const id of [
    "getAssetBytes",
    "getProposalsAssetBytes",
    "getPublicationsAssetBytes",
  ]) {
    assert.equal(operation(id)["x-status"], "implemented", id);
    assert.deepEqual(
      Object.keys(operation(id).responses["200"].content),
      ["image/png", "image/jpeg", "image/webp", "image/svg+xml"],
      id,
    );
  }
  // Approval keeps both the proposal If-Match and the Idempotency-Key.
  const approve = operation("approveProposal");
  for (const name of ["If-Match", "Idempotency-Key"])
    assert.ok(
      approve.parameters
        .map(resolve)
        .some((p) => p.name === name && p.required),
      name,
    );
});

test("the administration contract is exactly what the server mounts and validates", () => {
  // The registry is the content actions plus the administration and API key
  // actions; they never overlap, and only content actions are Session
  // capabilities.
  assert.deepEqual(
    Object.keys(actions).sort(),
    [
      ...POLICY_ACTIONS,
      ...ADMINISTRATION_ACTIONS,
      ...API_KEY_ACTIONS,
      ...SCHEDULER_ACTIONS,
      ...SETUP_ACTIONS,
      ...SCIM_ACTIONS,
    ].sort(),
  );
  for (const action of ADMINISTRATION_ACTIONS) {
    assert.ok(!POLICY_ACTIONS.includes(action), action);
    assert.deepEqual(actions[action].roles, ["platform-administrator"]);
    assert.ok(!Object.hasOwn(schemas.Capabilities.properties, action), action);
  }
  // The response and request models the services validate are the contract's.
  for (const [name, model] of Object.entries(ADMINISTRATION_SCHEMAS))
    assert.deepEqual(schemas[name], model, name);
  // Every administration route is an implemented operation with an
  // administration action, and nothing else uses those actions.
  const adminOperations = operations.filter((op) =>
    ADMINISTRATION_ACTIONS.includes(op["x-authorization-action"]),
  );
  // DG-217: the platform statistics are an administration read mounted
  // with the other statistics routes (routes/stats.mjs).
  const adminStats = statsRoutes.filter((r) =>
    r.path.startsWith("/api/v1/admin/"),
  );
  // DG-308: the feedback administration routes (routes/feedback.mjs).
  const adminFeedback = feedbackRoutes.filter((r) =>
    r.path.startsWith("/api/v1/admin/"),
  );
  // DG-494: the featured publications' administrator route
  // (routes/home-featured.mjs).
  const adminFeatured = homeFeaturedRoutes.filter((r) =>
    r.path.startsWith("/api/v1/admin/"),
  );
  // DG-312: the announcement routes (routes/announcements.mjs).
  assert.deepEqual(
    [
      ...adminRoutes,
      ...adminStats,
      ...adminFeedback,
      ...announcementRoutes,
      ...adminFeatured,
      // DG-610: the brand settings (routes/brand-settings.mjs).
      ...brandSettingsRoutes,
    ]
      .map((r) => `${r.method} ${r.path}`)
      .sort(),
    [
      ...adminOperations.map((op) => `${op.method.toUpperCase()} ${op.path}`),
      "POST /api/v1/recovery/{resourceId}/owner",
    ].sort(),
  );
  const recovery = operation("recoverOwnership");
  assert.equal(recovery["x-authorization-action"], "recovery.reassign");
  for (const op of [...adminOperations, recovery]) {
    const name = op.operationId,
      parameters = op.parameters.map(resolve);
    assert.equal(op["x-status"], "implemented", name);
    assert.equal(op["x-policy-gate"], "G-RESTRICTED-ADMIN", name);
    // Non-administrators get 404 before anything else is examined; 403 is
    // csrf-invalid on the unsafe routes and declared everywhere.
    for (const code of [400, 401, 403, 404, 429, 500, 503])
      assert.ok(op.responses[code], `${name}: ${code}`);
    if (op.method !== "get")
      for (const header of ["X-CSRF-Token", "Origin"])
        assert.ok(
          parameters.some((p) => p.name === header && p.required),
          `${name}: ${header}`,
        );
    const ifMatch = parameters.some((p) => p.name === "If-Match" && p.required);
    assert.equal(ifMatch, Boolean(op["x-precondition-resource"]), name);
    if (ifMatch) assert.ok(op.responses[412] && op.responses[428], name);
    // No administration command takes an Idempotency-Key, except the
    // announcement send (DG-312): a retried or doubled send to everyone must
    // never send twice; and (DG-504) the invitation email, where it is
    // optional; and (DG-494) the Home-only announcement, as the send.
    assert.equal(
      parameters.some((p) => p.name === "Idempotency-Key"),
      [
        "sendAnnouncement",
        "saveHomeAnnouncement",
        "sendInvitationEmail",
      ].includes(name),
      name,
    );
    assert.equal(
      parameters.some((p) => p.name === "Idempotency-Key" && p.required),
      ["sendAnnouncement", "saveHomeAnnouncement"].includes(name),
      name,
    );
  }
  for (const id of [
    "suspendUser",
    "unsuspendUser",
    "setAtlasAdministrator",
    "cancelInvitation",
  ])
    assert.equal(
      operation(id)["x-precondition-resource"],
      "administration",
      id,
    );
  assert.match(recovery.description, /404 not-found/);
  assert.match(recovery.description, /409 conflict/);
  assert.match(recovery.description, /403 is csrf-invalid only/);
});

test("DG-198 users table: bulk suspension and sign-out, and the invited filter, as the server mounts them", () => {
  const list = operation("listAdminUsers");
  const status = list.parameters.map(resolve).find((p) => p.name === "status");
  assert.deepEqual(status.schema.enum, [...ADMIN_USER_STATUSES]);
  assert.ok(status.schema.enum.includes("invited"));
  assert.match(status.schema.description, /never signed in/);
  for (const [id, path, action, request, result] of [
    [
      "bulkSuspendUsers",
      "/api/v1/admin/bulk/suspension",
      "admin.user.suspend",
      "BulkSuspensionRequest",
      "BulkSuspensionResult",
    ],
    [
      "bulkSignOutUsers",
      "/api/v1/admin/bulk/sign-out",
      "admin.session.revoke",
      "BulkSignOutRequest",
      "BulkSignOutResult",
    ],
  ]) {
    const op = operation(id);
    assert.equal(op.path, path, id);
    assert.equal(op.method, "post", id);
    assert.equal(op["x-authorization-action"], action, id);
    assert.equal(op["x-work-item"], "DG-198", id);
    assert.equal(op["x-precondition-resource"], undefined, id);
    assert.equal(
      op.requestBody.content["application/json"].schema.$ref,
      `#/components/schemas/${request}`,
      id,
    );
    assert.equal(resultSchema(id), `#/components/schemas/${result}`, id);
    assert.match(op.description, /all or nothing/, id);
    assert.match(op.description, /404 not-found/, id);
    assert.ok(
      adminRoutes.some(
        (r) => r.method === "POST" && r.path === path && r.maxBodyBytes,
      ),
      id,
    );
    for (const name of [request, result])
      assert.equal(
        schemas[name].properties[name.endsWith("Request") ? "people" : "items"]
          .maxItems,
        ADMIN_BULK_LIMIT,
        name,
      );
  }
  // Suspension keeps the single-person precondition: an ETag per person.
  assert.deepEqual(
    schemas.BulkSuspensionRequest.properties.people.items.required,
    ["subjectId", "etag"],
  );
  assert.equal(schemas.BulkSuspensionRequest.properties.people.minItems, 1);
  assert.equal(schemas.BulkSignOutRequest.properties.people.uniqueItems, true);
  for (const code of [409, 412])
    assert.ok(operation("bulkSuspendUsers").responses[code], code);
});

test("a browser's sign-in that did not complete lands on the documented fragments", () => {
  const callback = contract.paths["/api/auth/callback"].get;
  for (const fragment of [SIGN_IN_REFUSED, SIGN_IN_UNAVAILABLE]) {
    assert.match(fragment, /^\/#signin-[a-z]+$/);
    assert.ok(callback.description.includes(fragment), fragment);
    assert.ok(callback.responses[303].description.includes(fragment), fragment);
  }
  // The JSON refusals stay declared for every other client.
  for (const code of [400, 401, 503]) assert.ok(callback.responses[code]);
});

test("principal search and folder deletion: the mounted contract and the server's bounds", () => {
  // DG-343 (D4c): folder_rename, diagram_rename and folder_delete take the
  // generic retry key; a destructive tool's replay is decided by the gate.
  const genericRetry = (destructive) =>
    `Retry: optional idempotencyKey (DG-343, 4.10.0, the generic MCP key); the same key with the same arguments answers the first call's ids, etags, versions and flags again with replayed: true, not its full answer; ${destructive ? "the gate decides a replay again, and the item it removed is not read again" : "a replay first reads the documents and folders it names again as the person"}; another argument set or another tool is conflict; omitted, the tool makes one and returns it (an error answer too); a failed call keeps nothing, so its key can be tried again; a replay is a write, refused in the read-only outage grace.`;
  const search = operation("searchPrincipals");
  assert.equal(search["x-status"], "implemented");
  assert.equal(search["x-authorization-action"], "folder.manage");
  const params = Object.fromEntries(
    search.parameters.map(resolve).map((p) => [p.name, p]),
  );
  assert.deepEqual(Object.keys(params).sort(), [
    "cursor",
    "documentId",
    "folderId",
    "limit",
    "query",
    "type",
  ]);
  // DG-276: the document whose new owner is searched for, which its own owner may search.
  assert.equal(params.documentId.required, undefined);
  assert.equal(params.documentId.schema.format, "uuid");
  assert.equal(params.query.required, true);
  assert.equal(params.query.schema.minLength, PRINCIPAL_SEARCH.minQuery);
  assert.equal(params.query.schema.maxLength, PRINCIPAL_SEARCH.rawQuery);
  assert.match(params.query.description, /trimmed/);
  assert.match(params.query.description, /2 to 100 Unicode code points/);
  assert.equal(PRINCIPAL_SEARCH.maxQuery, 100);
  assert.deepEqual(params.limit.schema, {
    type: "integer",
    minimum: 1,
    maximum: PRINCIPAL_SEARCH.maxLimit,
    default: PRINCIPAL_SEARCH.defaultLimit,
  });
  assert.deepEqual(params.type.schema.enum, ["user", "group"]);
  assert.equal(
    resultSchema("searchPrincipals"),
    "#/components/schemas/PrincipalPage",
  );
  for (const code of [400, 401, 404, 409, 429, 503])
    assert.ok(search.responses[code], `searchPrincipals: ${code}`);
  assert.ok(search.description.includes(PRINCIPAL_SEARCH_ENVIRONMENT));
  assert.match(search.description, /No total or hidden count/);

  const rename = operation("renameFolder");
  assert.equal(rename["x-status"], "implemented");
  assert.equal(rename["x-authorization-action"], "folder.manage");
  assert.equal(rename["x-precondition-resource"], "folder");
  assert.equal(
    rename.requestBody.content["application/json"].schema.$ref,
    "#/components/schemas/RenameFolder",
  );
  assert.deepEqual(schemas.RenameFolder.properties.name, {
    ...schemas.CreateFolder.properties.name,
  });
  assert.equal(schemas.RenameFolder.additionalProperties, false);
  assert.ok(rename.responses[200].headers.ETag);
  for (const code of [400, 404, 409, 412, 428, 503])
    assert.ok(rename.responses[code], `renameFolder: ${code}`);
  assert.match(rename.description, /Personal root is never renamed/);
  assert.deepEqual(
    contract["x-managed-mcp"].tools.find(
      (tool) => tool.name === "folder_rename",
    ),
    {
      name: "folder_rename",
      group: "documents",
      operations: ["renameFolder"],
      actions: ["mcp.connect", "folder.manage"],
      authorization: genericRetry(false),
    },
  );

  const renameDoc = operation("renameDocument");
  assert.equal(renameDoc["x-status"], "implemented");
  assert.equal(renameDoc["x-authorization-action"], "document.write");
  assert.equal(renameDoc["x-precondition-resource"], "document");
  assert.equal(
    renameDoc.requestBody.content["application/json"].schema.$ref,
    "#/components/schemas/RenameDocument",
  );
  assert.deepEqual(schemas.RenameDocument.properties.title, {
    ...schemas.Document.properties.title,
  });
  assert.equal(schemas.RenameDocument.additionalProperties, false);
  assert.deepEqual(schemas.RenameDocument.required, ["title"]);
  assert.ok(renameDoc.responses[200].headers.ETag);
  assert.equal(
    renameDoc.responses[200].content["application/json"].schema.$ref,
    "#/components/schemas/Document",
  );
  for (const code of [400, 404, 412, 428, 503])
    assert.ok(renameDoc.responses[code], `renameDocument: ${code}`);
  assert.match(renameDoc.description, /never the YAML title/);
  assert.deepEqual(
    contract["x-managed-mcp"].tools.find(
      (tool) => tool.name === "diagram_rename",
    ),
    {
      name: "diagram_rename",
      group: "diagrams",
      operations: ["renameDocument"],
      actions: ["mcp.connect", "document.write"],
      authorization: genericRetry(false),
    },
  );

  // DG-574: a chart into a document, story or whiteboard, and out of it.
  for (const [name, status, input] of [
    ["makeLocalCopy", 201, "MakeLocalCopy"],
    ["moveToLibrary", 200, "MoveToLibrary"],
  ]) {
    const op = operation(name);
    assert.equal(op["x-status"], "implemented");
    assert.equal(op["x-authorization-action"], "document.write");
    assert.equal(
      op.requestBody.content["application/json"].schema.$ref,
      `#/components/schemas/${input}`,
    );
    assert.equal(schemas[input].additionalProperties, false);
    assert.equal(
      op.responses[status].content["application/json"].schema.$ref,
      "#/components/schemas/Document",
    );
    assert.ok(op.responses[409], name);
  }
  const charts = schemas.CreateDocument.oneOf.filter(
    (variant) => variant.properties.kind.const === "chart",
  );
  assert.deepEqual(
    charts.map(({ required }) => required.includes("parentDocumentId")),
    [false, true],
  );
  assert.equal(charts[1].properties.folderId, undefined);
  assert.ok(!schemas.Document.required.includes("parentDocumentId"));

  const removal = operation("deleteFolder");
  assert.equal(removal["x-status"], "implemented");
  assert.equal(removal["x-authorization-action"], "folder.delete");
  assert.equal(removal["x-precondition-resource"], "folder");
  // A folder moved to the Trash has neither a body nor an ETag.
  assert.equal(removal.responses[204].content, undefined);
  assert.equal(removal.responses[204].headers.ETag, undefined);
  for (const code of [404, 409, 412, 428, 503])
    assert.ok(removal.responses[code], `deleteFolder: ${code}`);
  // GitHub #16: the folder goes to the Trash with everything inside it.
  assert.match(removal.description, /everything inside it to the Trash/);
  assert.match(removal.description, /names what blocks it/);
  assert.match(removal.description, /Personal root are never deleted/);
  for (const [id, schema] of [
    ["listDeletedFolders", "DeletedFolderPage"],
    ["getDeletedFolder", "DeletedFolderItem"],
    ["restoreDeletedFolder", "Folder"],
  ]) {
    const op = operation(id);
    assert.equal(op["x-status"], "implemented", id);
    assert.equal(op["x-authorization-action"], "folder.delete", id);
    assert.equal(
      op.responses[200].content["application/json"].schema.$ref,
      `#/components/schemas/${schema}`,
      id,
    );
  }
  assert.equal(
    operation("restoreDeletedFolder")["x-precondition-resource"],
    "folder",
  );
  assert.deepEqual(schemas.DeletedFolderItem.required, [
    "id",
    "name",
    "deletedAt",
    "deletedBy",
    "restore",
  ]);
  assert.deepEqual(actions["folder.delete"].roles, ["folder-owner"]);
  assert.ok(POLICY_ACTIONS.includes("folder.delete"));
  // Not a Session capability (the UI's Session parser lists them exactly).
  assert.ok(!Object.hasOwn(schemas.Capabilities.properties, "folder.delete"));
  assert.equal(FOLDER_DELETE_AUDIT_ACTION, "folder.delete");
  assert.deepEqual(
    contract["x-managed-mcp"].tools.find(
      (tool) => tool.name === "folder_delete",
    ),
    {
      name: "folder_delete",
      group: "documents",
      operations: ["deleteFolder"],
      actions: ["mcp.connect", "folder.delete"],
      authorization: genericRetry(true),
    },
  );
});

test("DG-142: a resolved target's owner and publication number are optional, additive and strictly shaped", () => {
  const target = schemas.ResolvedEmbedTarget;
  assert.deepEqual(target.required, [
    "documentId",
    "kind",
    "title",
    "revisionId",
    "publicationId",
  ]);
  assert.equal(
    target.properties.owner.$ref,
    "#/components/schemas/SubjectDisplay",
  );
  assert.deepEqual(
    {
      type: target.properties.publicationNumber.type,
      minimum: target.properties.publicationNumber.minimum,
    },
    {
      type: schemas.Publication.properties.number.type,
      minimum: schemas.Publication.properties.number.minimum,
    },
  );
  assert.equal(
    target.properties.publicationNumber.maximum,
    Number.MAX_SAFE_INTEGER,
  );
  assert.equal(target.additionalProperties, false);
  const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const references = (extra) => ({
    view: "live",
    documentId: id(1),
    revisionId: id(2),
    publicationId: null,
    changedSinceApproval: 0,
    embeds: [
      {
        directive: 0,
        name: "include",
        reference: `ws/${id(3)}`,
        status: "published",
        target: {
          documentId: id(3),
          kind: "doc",
          title: "Chapter",
          revisionId: id(4),
          publicationId: id(5),
          ...extra,
        },
        embeds: [],
      },
    ],
    // DG-145: every DocumentReferences answer lists its images (none here).
    images: [],
  });
  const owner = { id: id(6), displayName: "Alice" };
  const valid = references({ owner, publicationNumber: 2 });
  assert.deepEqual(validateManagedModel("DocumentReferences", valid), valid);
  validateManagedModel("DocumentReferences", references({}));
  for (const bad of [
    { owner: { id: id(6) } },
    { owner: { ...owner, email: "a@example.com" } },
    { owner, publicationNumber: 0 },
    { owner, publicationNumber: 1.5 },
    { owner, publicationNumber: "2" },
    { owner, publicationNumber: Number.MAX_SAFE_INTEGER + 1 },
    { owner, folderId: id(7) },
  ])
    assert.throws(
      () => validateManagedModel("DocumentReferences", references(bad)),
      undefined,
      JSON.stringify(bad),
    );
});

test("DG-145 promoteImage: implemented, keyed, no If-Match, closed PromoteImage within the descriptor limits", () => {
  const op = operations.find((item) => item.operationId === "promoteImage");
  assert.ok(op);
  assert.equal(op.method, "post");
  assert.equal(op.path, "/api/v1/documents/{documentId}/image-assets");
  assert.equal(op["x-status"], "implemented");
  assert.equal(op["x-work-item"], "DG-145");
  assert.equal(op["x-authorization-action"], "document.write");
  assert.deepEqual(op["x-supplemental-authorization-actions"], [
    "document.create",
  ]);
  const parameters = op.parameters.map(resolve);
  const key = parameters.find((item) => item.name === "Idempotency-Key");
  assert.equal(key?.in, "header");
  assert.equal(key.required, true);
  assert.equal(key.schema.format, "uuid");
  assert.match(key.description, /tenant \+ actor \+ operation/);
  assert.equal(
    parameters.find((item) => item.name === "If-Match"),
    undefined,
  );
  assert.equal(
    resultSchema("promoteImage", 201),
    "#/components/schemas/Document",
  );
  assert.ok(op.responses[201].headers.ETag);
  for (const code of [400, 401, 403, 404, 409, 413, 422, 429, 500, 503])
    assert.ok(op.responses[code], `promoteImage: ${code}`);
  assert.equal(
    op.requestBody.content["application/json"].schema.$ref,
    "#/components/schemas/PromoteImage",
  );
  const body = schemas.PromoteImage;
  assert.equal(body.additionalProperties, false);
  assert.deepEqual(body.required, ["assetId", "folderId", "title"]);
  assert.deepEqual(Object.keys(body.properties), [
    "assetId",
    "folderId",
    "title",
    "alt",
    "caption",
    "credit",
  ]);
  for (const [name, limit] of Object.entries(IMAGE_DESCRIPTOR_TEXT_LIMITS))
    assert.equal(body.properties[name].maxLength, limit, name);
  assert.equal(body.properties.title.minLength, 1);
  for (const name of ["assetId", "folderId"])
    assert.equal(body.properties[name].format, "uuid");
});

const HISTORY_ROUTES = {
  "GET /api/v1/documents/{documentId}/history": "documents-history",
  "GET /api/v1/documents/{documentId}/history/compare":
    "documents-history-compare",
  "PATCH /api/v1/documents/{documentId}/history/{revisionId}":
    "documents-history-summary",
};

test("DG-212 history timeline operations: mounted, session only, authorized as history", () => {
  const sample = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";
  const historyOps = operations.filter((op) => op["x-work-item"] === "DG-212");
  assert.deepEqual(
    historyOps.map((op) => `${op.method.toUpperCase()} ${op.path}`).sort(),
    Object.keys(HISTORY_ROUTES).sort(),
  );
  for (const op of historyOps) {
    const key = `${op.method.toUpperCase()} ${op.path}`;
    assert.equal(op["x-status"], "implemented", key);
    assert.deepEqual(op.security, [{ managedSession: [] }], key);
    assert.equal(
      op["x-authorization-action"],
      op.method === "patch" ? "history.restore" : "history.read",
      key,
    );
    const route = managedRoute(
      op.path.replace(/\{[^}]+\}/g, sample),
      op.method.toUpperCase(),
    );
    assert.equal(route?.name, HISTORY_ROUTES[key], key);
  }
  // The stored kinds, and the existing Revision payload left unchanged (the
  // MCP history tools return it).
  assert.deepEqual(schemas.HistoryEntry.properties.kind.enum, [
    "edit",
    "autosave",
    "restore",
    "import",
    "mcp",
  ]);
  assert.equal(schemas.Revision.properties.kind, undefined);
  assert.equal(schemas.Revision.properties.digest, undefined);
  assert.deepEqual(Object.keys(schemas.SummaryEditRequest.properties), [
    "summary",
  ]);
  assert.equal(schemas.SummaryEditRequest.additionalProperties, false);
  assert.deepEqual(
    contract.paths["/api/v1/documents/{documentId}/history"].get.parameters
      .filter((p) => p.name === "filter")
      .map((p) => p.schema.enum),
    [["all", "published", "comments", "mine"]],
  );
  for (const name of [
    "HistoryCompare",
    "HistoryEntry",
    "HistoryPage",
    "RevisionDigest",
  ])
    assert.equal(schemas[name].additionalProperties, false, name);
});

test("DG-325 design default: administrator-only, mounted, closed request and the tenant's defaults back", () => {
  const op = operations.find((o) => o.operationId === "setDesignDefault");
  assert.equal(`${op.method} ${op.path}`, "put /api/v1/admin/design-defaults");
  assert.equal(op["x-status"], "implemented");
  assert.equal(op["x-work-item"], "DG-325");
  assert.equal(op["x-authorization-action"], "admin.design-defaults.manage");
  assert.equal(op["x-policy-gate"], "G-RESTRICTED-ADMIN");
  assert.deepEqual(actions["admin.design-defaults.manage"].roles, [
    "platform-administrator",
  ]);
  assert.equal(managedRoute(op.path, "PUT")?.name, "admin-design-defaults-set");
  assert.equal(
    op.requestBody.content["application/json"].schema.$ref,
    "#/components/schemas/DesignDefaultRequest",
  );
  assert.equal(schemas.DesignDefaultRequest.additionalProperties, false);
  assert.deepEqual(schemas.DesignDefaultRequest.properties.kind.enum, [
    "theme",
    "story-template",
    "document-design",
  ]);
  assert.equal(
    op.responses["200"].content["application/json"].schema.$ref,
    "#/components/schemas/DesignDefaults",
  );
  assert.ok(op.responses["409"]);
  assert.match(
    schemas.Error.properties.code.description,
    /409 design-not-published/,
  );
  assert.match(
    schemas.Error.properties.code.description,
    /409 design-default-in-use/,
  );
});

// DG-113 slice 15 (contract 1.31.0): the inventory of the old local paths the managed host still
// answers lost "local" from its key. The exact version is asserted by the DG-403 test below since
// 1.32.0.
test("DG-113: the old local paths' inventory is x-operation-inventory", () => {
  assert.ok(Array.isArray(contract["x-operation-inventory"]));
  assert.equal(contract["x-local-operation-inventory"], undefined);
  for (const entry of contract["x-operation-inventory"])
    assert.doesNotMatch(entry.target, /local-v1/, entry.operation);
});

// DG-397 B3 (contract 1.30.0, owner decision 2026-11-30; the version is asserted by the DG-113
// test above in 1.31.0 and by the DG-403 test below since 1.32.0).
test("DG-397 B3 email invitations: administrator operations, mounted, closed shapes, CSRF on writes, excluded from MCP", () => {
  const expected = {
    listEmailInvitations: [
      "GET /api/v1/admin/email-invitations",
      "admin-email-invitations-list",
      "EmailInvitationPage",
    ],
    // Since 1.36.0 (DG-398) the create answer also says how the sign-in link went out
    // (EmailInvitationCreated); the DG-398 test below holds its shape.
    inviteEmail: [
      "POST /api/v1/admin/email-invitations",
      "admin-email-invitations-create",
      "EmailInvitationCreated",
    ],
    cancelEmailInvitation: [
      "DELETE /api/v1/admin/email-invitations/{invitationId}",
      "admin-email-invitations-cancel",
      "EmailInvitation",
    ],
  };
  const sample = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";
  for (const [operationId, [route, name, model]] of Object.entries(expected)) {
    const op = operations.find((o) => o.operationId === operationId);
    assert.ok(op, operationId);
    assert.equal(`${op.method.toUpperCase()} ${op.path}`, route);
    assert.equal(op["x-status"], "implemented");
    assert.equal(op["x-work-item"], "DG-397");
    assert.equal(op["x-authorization-action"], "admin.email-invitation.manage");
    assert.equal(op["x-policy-gate"], "G-RESTRICTED-ADMIN");
    const refs = JSON.stringify(op.parameters);
    const unsafe = op.method !== "get";
    assert.equal(
      refs.includes("#/components/parameters/Csrf"),
      unsafe,
      operationId,
    );
    assert.equal(
      refs.includes("#/components/parameters/Origin"),
      unsafe,
      operationId,
    );
    assert.equal(refs.includes("IfMatch"), false, operationId);
    const success = op.responses[op.method === "post" ? "201" : "200"];
    assert.equal(
      success.content["application/json"].schema.$ref,
      `#/components/schemas/${model}`,
    );
    for (const status of ["401", "404", "503"])
      assert.ok(op.responses[status], `${operationId} ${status}`);
    if (op.method === "post")
      assert.ok(op.responses["409"], "a second open invitation is 409");
    const concrete = op.path.replace("{invitationId}", sample);
    assert.equal(managedRoute(concrete, op.method.toUpperCase())?.name, name);
  }
  assert.deepEqual(actions["admin.email-invitation.manage"].roles, [
    "platform-administrator",
  ]);
  for (const name of [
    "EmailInvitation",
    "EmailInvitationRequest",
    "EmailInvitationPage",
  ])
    assert.equal(schemas[name].additionalProperties, false, name);
  assert.deepEqual(schemas.EmailInvitationRequest.required, ["email"]);
  const excluded = contract["x-managed-mcp"].exclusions.excluded.find(
    (e) => e.family === "admin",
  );
  for (const operationId of Object.keys(expected))
    assert.ok(excluded.operations.includes(operationId), operationId);
  // The bridge names its 400 for a duplicated cookie (B2 carry-over NB1).
  const bridge = operations.find((o) => o.operationId === "betterAuthBridge");
  assert.ok(bridge?.responses["400"]);
  assert.match(bridge.description, /duplicated managed cookie/);
});

test("DG-382 render service status: an administrator read, mounted, closed shape, no secrets, excluded from MCP", () => {
  const op = operations.find((o) => o.operationId === "getRenderServiceStatus");
  assert.ok(op, "getRenderServiceStatus is in the contract");
  assert.equal(
    `${op.method.toUpperCase()} ${op.path}`,
    "GET /api/v1/admin/render-service",
  );
  assert.equal(op["x-status"], "implemented");
  assert.equal(op["x-work-item"], "DG-382");
  assert.equal(op["x-authorization-action"], "admin.render-service.read");
  assert.equal(op["x-policy-gate"], "G-RESTRICTED-ADMIN");
  assert.deepEqual(op.parameters, []);
  assert.deepEqual(actions["admin.render-service.read"].roles, [
    "platform-administrator",
  ]);
  const route = managedRoute("/api/v1/admin/render-service", "GET");
  assert.equal(route?.name, "admin-render-service-get");
  assert.ok(adminRoutes.some((r) => r.name === "admin-render-service-get"));
  const model = schemas.RenderServiceStatus;
  assert.equal(model.additionalProperties, false);
  assert.deepEqual(Object.keys(model.properties).sort(), [
    "configured",
    "reachable",
    "reason",
    "state",
  ]);
  assert.deepEqual(model.required.sort(), ["configured", "reachable", "state"]);
  assert.deepEqual(model.properties.state.enum, [
    "not-configured",
    "config-invalid",
    "keys-required",
    "configured",
  ]);
  assert.deepEqual(model.properties.reachable.type, ["boolean", "null"]);
  const admin = contract["x-managed-mcp"].exclusions.excluded.find(
    (f) => f.family === "admin",
  );
  assert.ok(admin.operations.includes("getRenderServiceStatus"));
});

test("DG-382 render features: the contract says a deployment without a render service is not retryable", () => {
  for (const id of [
    "createStoryPdf",
    "getStoryThumbnail",
    "getStoryRenderImage",
    "getChartRenderImage",
    "getDiagramRenderImage",
    "createWhiteboardExport",
    "getWhiteboardExport",
    "getDesignDraftPicture",
    "getDesignDraftPdf",
  ]) {
    const op = operations.find((o) => o.operationId === id);
    assert.match(op.description, /not retryable and without Retry-After/, id);
    assert.match(op.description, /This deployment has no render service/, id);
  }
  const tool = contract["x-managed-mcp"].tools.find((t) => t.name === "story");
  assert.match(tool.authorization, /retryable false/);
  assert.match(tool.authorization, /retryable true/);
  // The documented tool contract, not a pin (DG-597).
  assert.equal(
    contract["x-managed-mcp"].serverInfo.version,
    DOCUMENTED_MCP_VERSION,
  );
});

// DG-403 (contract 1.32.0, owner decision 2026-11-30).
// The exact version is asserted by the DG-401 test below since 1.40.0
// (slice B: 1.41.0, slice C1: 1.43.0).
test("DG-403 run-due trigger: one POST outside /api, job token only, the answer the route sends, excluded from MCP", () => {
  const op = contract.paths["/internal/jobs/run-due"].post;
  assert.deepEqual(Object.keys(contract.paths["/internal/jobs/run-due"]), [
    "post",
  ]);
  assert.equal(op.operationId, "runDueJobs");
  assert.equal(op["x-status"], "implemented");
  assert.equal(op["x-work-item"], "DG-403");
  assert.deepEqual(SCHEDULER_ACTIONS, [op["x-authorization-action"]]);
  assert.deepEqual(actions["scheduler.run-due"].roles, []);
  assert.ok(!POLICY_ACTIONS.includes("scheduler.run-due"));
  assert.ok(
    !Object.hasOwn(schemas.Capabilities.properties, "scheduler.run-due"),
  );
  assert.deepEqual(contract.components.securitySchemes.schedulerJobToken, {
    type: "http",
    scheme: "bearer",
    description:
      contract.components.securitySchemes.schedulerJobToken.description,
  });
  // No other operation accepts the job token.
  assert.deepEqual(
    operations
      .filter((o) => JSON.stringify(o.security).includes("schedulerJobToken"))
      .map((o) => o.operationId),
    ["runDueJobs"],
  );
  assert.equal(resultSchema("runDueJobs"), "#/components/schemas/RunDueResult");
  validateManagedModel("RunDueResult", {
    ran: ["stats-rollup"],
    failed: ["access-marks"],
  });
  validateManagedModel("RunDueResult", { ran: [], failed: [] });
  for (const bad of [
    { ran: [] },
    { ran: [], failed: [], extra: 1 },
    { ran: ["Not A Job"], failed: [] },
  ])
    assert.throws(() => validateManagedModel("RunDueResult", bad));
  for (const code of [
    "job-token-invalid",
    "cookie-refused",
    "scheduler-unavailable",
    "body-not-supported",
    "method-not-allowed",
  ])
    assert.match(op.description, new RegExp(code));
  const excluded = contract["x-managed-mcp"].exclusions.excluded.find(
    (entry) => entry.family === "scheduler-trigger",
  );
  assert.deepEqual(excluded.operations, ["runDueJobs"]);
  assert.equal(excluded.decided, "2026-11-30");
  assert.match(excluded.decision, /^Owner decision 2026-11-30 \(DG-403\)/);
});

// DG-401 slice A (contract 1.40.0), slice B (1.41.0), slice C1 (1.43.0),
// slice C2 (1.46.0), owner decisions 2026-11-30, and the email-and-password
// first administrator (1.49.0), owner decision 2026-12-01.
test("DG-401 setup routes: exactly the mounted eight, one uniform 404, the setup cookie, excluded from MCP", () => {
  // The contract's own version, not a pin (DG-597).
  assertApiVersion(contract.info.version);
  const setupOperations = operations.filter((op) =>
    op.path.startsWith(SETUP_PATH_PREFIX),
  );
  assert.deepEqual(
    Object.fromEntries(
      setupOperations.map((op) => [op.path, op.method.toUpperCase()]),
    ),
    { ...SETUP_ROUTES },
  );
  assert.deepEqual(
    setupOperations.map((op) => op.operationId).sort(),
    [...SETUP_TOKEN_OPERATIONS, ...SETUP_SESSION_OPERATIONS].sort(),
  );
  assert.deepEqual(
    setupOperations.map((op) => op["x-authorization-action"]).sort(),
    [...SETUP_ACTIONS].sort(),
  );
  for (const op of setupOperations) {
    assert.equal(op["x-work-item"], "DG-401");
    assert.match(op.responses[404].description, /never says which state/);
  }
  for (const action of SETUP_ACTIONS) {
    assert.deepEqual(actions[action].roles, []);
    assert.ok(!POLICY_ACTIONS.includes(action), action);
    assert.ok(!Object.hasOwn(schemas.Capabilities.properties, action), action);
  }
  // The setup session cookie: its own scheme and cookie name, no other route.
  assert.equal(contract["x-managed-cookies"].setup, SETUP_COOKIE);
  assert.deepEqual(contract.components.securitySchemes.setupSession, {
    type: "apiKey",
    in: "cookie",
    name: SETUP_COOKIE,
    description: contract.components.securitySchemes.setupSession.description,
  });
  assert.deepEqual(
    operations
      .filter((o) => JSON.stringify(o.security).includes("setupSession"))
      .map((o) => o.operationId)
      .sort(),
    [...SETUP_SESSION_OPERATIONS].sort(),
  );
  const exchange = contract.paths["/api/setup/token"].post;
  assert.match(
    exchange.description,
    new RegExp(
      `Max-Age=${SETUP_SESSION_SECONDS}; Secure; HttpOnly; SameSite=Strict`,
    ),
  );
  assert.ok(exchange["x-auth-protocol-exception"]);
  // The models the route answers and reads.
  const fixed = {
    value: "Env Org",
    source: { kind: "environment", key: "ATLAS_ORGANIZATION_NAME" },
  };
  const stored = (value = "") => ({ value, source: { kind: "stored" } });
  const group = (names) =>
    Object.fromEntries(names.map((name) => [name, stored()]));
  const state = {
    capabilities: {
      identity: { entra: true, "better-auth": true, "enterprise-sso": false },
      admission: { open: false },
      logo: false,
    },
    organization: {
      name: fixed,
      shortName: stored(),
      publicOrigin: {
        value: "https://atlas.example.test",
        source: { kind: "environment", key: "ATLAS_PUBLIC_ORIGIN" },
      },
    },
    signIn: {
      provider: stored("entra"),
      admission: stored("invitation"),
      domains: stored(),
      entra: {
        ...group([
          "tenantId",
          "clientId",
          "eligibilityGroupIds",
          "directoryAccess",
          "peopleSearch",
          "readinessObjectId",
        ]),
        clientSecret: { ...stored(), secret: true, secretSet: false },
        nestedGroups: stored(false),
      },
      personal: {
        ...group(["googleClientId", "googleClientSecret"]),
        emailPassword: stored(false),
        requireVerifiedEmail: stored(true),
      },
      // DG-399 D1: enterprise single sign-on's settings.
      sso: {
        ...group([
          "issuer",
          "clientId",
          "samlEntryPoint",
          "samlIdpCert",
          "samlIdpEntityId",
          "admissionGroups",
          "administratorGroups",
        ]),
        protocol: stored("oidc"),
        clientSecret: { ...stored(), secret: true, secretSet: false },
        groupsClaim: stored("groups"),
      },
    },
    mail: {
      adapter: stored("graph-delegated"),
      smtp: group([
        "host",
        "port",
        "security",
        "username",
        "password",
        "sender",
      ]),
    },
    signInTest: null,
    administrator: null,
  };
  validateManagedModel("SetupState", state);
  validateManagedModel("SetupState", {
    ...state,
    signInTest: { kind: "failure", message: "x", providerCode: "AADSTS50011" },
  });
  // DG-399, Q2: a passed single sign-on test names what the groups decide.
  for (const groups of ["administrator", "member", "refused"]) {
    validateManagedModel("SetupState", {
      ...state,
      signInTest: { kind: "success", message: "x", groups },
    });
    validateManagedModel("SetupProbeAnswer", {
      result: { kind: "success", message: "x", groups },
    });
  }
  assert.throws(() =>
    validateManagedModel("SetupProbeAnswer", {
      result: { kind: "success", message: "x", groups: "owner" },
    }),
  );
  assert.throws(() =>
    validateManagedModel("SetupProbeAnswer", {
      result: { kind: "success", message: "x", identity: {} },
    }),
  );
  // DG-399 D1: the sso group is always answered, and the SAML signing
  // certificate may be longer than another setting (up to 16384).
  const { sso: _sso, ...withoutSso } = state.signIn;
  assert.throws(() =>
    validateManagedModel("SetupState", { ...state, signIn: withoutSso }),
  );
  const withCertificate = (length) => ({
    ...state,
    signIn: {
      ...state.signIn,
      sso: { ...state.signIn.sso, samlIdpCert: stored("A".repeat(length)) },
    },
  });
  validateManagedModel("SetupState", withCertificate(16384));
  assert.throws(() =>
    validateManagedModel("SetupState", withCertificate(16385)),
  );
  // The draft's sso group: the chosen protocol's fields, nothing else.
  validateManagedModel("SetupSignInDraft", {
    provider: "enterprise-sso",
    admission: "directory-groups",
    sso: {
      protocol: "saml",
      samlEntryPoint: "https://idp.example.org/sso",
      samlIdpCert: "A".repeat(4000),
      samlIdpEntityId: "https://idp.example.org/metadata",
      admissionGroups: "atlas-users",
    },
  });
  assert.throws(() =>
    validateManagedModel("SetupSignInDraft", {
      provider: "enterprise-sso",
      sso: { tenantId: "x" },
    }),
  );
  // Slice C1: the bound administrator, display fields only.
  validateManagedModel("SetupState", {
    ...state,
    administrator: { provider: "entra", name: "Ada", email: "" },
  });
  for (const administrator of [
    undefined,
    { provider: "entra", name: "Ada" },
    { provider: "entra", name: "Ada", email: "", subject: "s" },
    { provider: "enterprise-sso", name: "Ada", email: "" },
  ])
    assert.throws(() =>
      validateManagedModel("SetupState", { ...state, administrator }),
    );
  validateManagedModel("SetupCompleteRequest", {});
  assert.throws(() =>
    validateManagedModel("SetupCompleteRequest", { email: "a@b.test" }),
  );
  validateManagedModel("SetupCompleted", { restart: true });
  assert.throws(() =>
    validateManagedModel("SetupCompleted", { restart: false }),
  );
  const complete = contract.paths["/api/setup/complete"].post;
  assert.ok(complete.responses[200].headers["Set-Cookie"]);
  assert.match(complete.description, /works once/);
  // 1.49.0: the first administrator named by email and password, only
  // under Atlas's own sign-in with email and password on.
  validateManagedModel("SetupCompleteRequest", {
    administrator: { email: "ada@example.org", password: "x".repeat(12) },
  });
  validateManagedModel("SetupCompleteRequest", {
    administrator: {
      email: "ada@example.org",
      password: "x".repeat(128),
      name: "Ada",
    },
  });
  for (const administrator of [
    { email: "ada@example.org" },
    { email: "ada@example.org", password: "x".repeat(11) },
    { email: "ada@example.org", password: "x".repeat(129) },
    { email: "ada@example.org", password: "x".repeat(12), role: "owner" },
  ])
    assert.throws(() =>
      validateManagedModel("SetupCompleteRequest", { administrator }),
    );
  assert.match(
    complete.responses[409].description,
    /administrator-not-offered/,
  );
  assert.match(complete.responses[422].description, /administrator-required/);
  assert.match(complete.description, /never stored elsewhere, logged/);
  for (const path of ["/api/setup/sign-in", "/api/setup/sign-in/test"]) {
    const operation = contract.paths[path].put ?? contract.paths[path].post;
    assert.match(operation.responses[422].description, /no-sign-in-method/);
  }
  // Slice A's state without the slice B groups no longer validates.
  assert.throws(() =>
    validateManagedModel("SetupState", { ...state, mail: undefined }),
  );
  validateManagedModel("SetupSetting", {
    value: "",
    source: { kind: "stored" },
    secret: true,
    secretSet: true,
  });
  for (const bad of [
    { ...fixed, secret: true },
    { value: "x", source: { kind: "environment" } },
    { value: "x", source: { kind: "stored" }, extra: 1 },
  ])
    assert.throws(() => validateManagedModel("SetupSetting", bad));
  validateManagedModel("SetupTokenRequest", {
    token: `atlas-setup-${"a".repeat(43)}`,
  });
  assert.throws(() =>
    validateManagedModel("SetupTokenRequest", { token: "atlas-setup-short" }),
  );
  validateManagedModel("SetupOrganizationRequest", { shortName: "Acme" });
  assert.throws(() =>
    validateManagedModel("SetupOrganizationRequest", { logo: "x" }),
  );
  const put = contract.paths["/api/setup/organization"].put;
  assert.match(put.description, new RegExp(`1 to ${NAME_MAX} characters`));
  assert.match(
    put.description,
    new RegExp(`short name \\(1 to ${SHORT_NAME_MAX}\\)`),
  );
  const excluded = contract["x-managed-mcp"].exclusions.excluded.find(
    (entry) => entry.family === "setup",
  );
  assert.deepEqual(
    [...excluded.operations].sort(),
    setupOperations.map((op) => op.operationId).sort(),
  );
  assert.match(excluded.decision, /^Owner decision 2026-11-30 \(DG-401\)/);

  // Slice B: the test sign-in's binding cookie, its lifetime and SameSite=Lax
  // (the provider's redirect back is a cross-site top-level GET).
  assert.equal(contract["x-managed-cookies"].setupProbe, SETUP_PROBE_COOKIE);
  const start = contract.paths["/api/setup/sign-in/test"].post;
  assert.ok(start.responses[200].headers["Set-Cookie"]);
  assert.match(
    start.description,
    new RegExp(
      `${SETUP_PROBE_COOKIE}=<43 base64url characters>; Path=/; Max-Age=${SETUP_PROBE_SECONDS}; Secure; HttpOnly; SameSite=Lax`,
    ),
  );
  // Slice C2: the test's own window comes back to the wizard's page, not the start page.
  assert.match(start.description, /the answer is 303 to \/setup /);
  for (const op of setupOperations.filter((o) => o.method !== "get"))
    assert.match(op.description, /16 KiB/, op.operationId);
  validateManagedModel("SetupSignInTestStart", {
    authorizationUrl:
      "https://login.microsoftonline.com/x/oauth2/v2.0/authorize",
  });
  validateManagedModel("SetupSignInTestStart", {
    result: { kind: "failure", message: "Could not reach Microsoft Entra." },
  });
  assert.throws(() =>
    validateManagedModel("SetupSignInTestStart", {
      authorizationUrl: "http://login.microsoftonline.com/",
    }),
  );
  validateManagedModel("SetupSignInSaveRequest", {
    draft: {
      provider: "entra",
      admission: "domain",
      domains: "example.org",
      entra: { tenantId: "t", nestedGroups: true },
    },
  });
  validateManagedModel("SetupMailTestRequest", {
    draft: { adapter: "smtp", smtp: { host: "smtp.example.org" } },
    to: "me@example.org",
  });
  for (const [name, bad] of [
    ["SetupSignInSaveRequest", { draft: {}, extra: 1 }],
    ["SetupMailSaveRequest", { draft: { adapter: "smtp", logo: "x" } }],
    ["SetupMailTestRequest", { draft: {} }],
  ])
    assert.throws(() => validateManagedModel(name, bad), name);
});

// DG-399 deliverable A (contract 1.33.0, landed after 1.40.0; the exact version is asserted
// by the DG-399 B1 test below): the engine's single sign-on start and OIDC callback
// routes, mounted by the identity adapter, public, and excluded from MCP with the auth family.
test("DG-399 A single sign-on routes: the start and the OIDC callback under the identity prefix", () => {
  const expected = {
    betterAuthSignInSso: ["post", "/api/identity/better-auth/sign-in/sso"],
    betterAuthCallbackSso: [
      "get",
      "/api/identity/better-auth/sso/callback/oidc",
    ],
  };
  for (const [operationId, [method, path]] of Object.entries(expected)) {
    const operation = contract.paths[path]?.[method];
    assert.ok(operation, `${method.toUpperCase()} ${path}`);
    assert.equal(operation.operationId, operationId);
    assert.equal(operation["x-work-item"], "DG-399");
  }
});

// DG-487 (contract 1.34.0, landed after 1.40.0; the DG-399 B1 test pins the version):
// GET /api/v1/me/recent, the person's recent work, mounted, session only, the closed models
// the service answers, and the activity facade's verb recent.
test("DG-487 recent work: listMyRecent mounted, its query, the closed RecentWork model, and MCP activity recent", () => {
  const op = contract.paths["/api/v1/me/recent"].get;
  assert.deepEqual(Object.keys(contract.paths["/api/v1/me/recent"]), ["get"]);
  assert.equal(op.operationId, "listMyRecent");
  assert.equal(op["x-status"], "implemented");
  assert.equal(op["x-work-item"], "DG-487");
  assert.equal(op["x-authorization-action"], "session.read");
  assert.deepEqual(op.security, [{ managedSession: [] }]);
  assert.equal(managedRoute("/api/v1/me/recent", "GET")?.name, "me-recent");
  const parameters = Object.fromEntries(
    op.parameters.map(resolve).map((p) => [p.name, p]),
  );
  assert.deepEqual(Object.keys(parameters).sort(), [
    "by",
    "cursor",
    "kind",
    "limit",
  ]);
  for (const parameter of Object.values(parameters)) {
    assert.equal(parameter.in, "query");
    assert.notEqual(parameter.required, true, parameter.name);
  }
  assert.deepEqual(
    [
      parameters.limit.schema.minimum,
      parameters.limit.schema.maximum,
      parameters.limit.schema.default,
    ],
    [1, RECENT_MAX_LIMIT, RECENT_DEFAULT_LIMIT],
  );
  // Owner decision 2026-11-30: images and brand templates are never recent.
  // DG-547: the server-written theme package is never listed either.
  assert.deepEqual(RECENT_EXCLUDED_KINDS, [
    "image",
    "story-template",
    "design-package",
  ]);
  const recentKinds = ASSET_KIND_IDS.filter(
    (kind) => !RECENT_EXCLUDED_KINDS.includes(kind),
  ).sort();
  assert.deepEqual([...parameters.kind.schema.enum].sort(), recentKinds);
  assert.deepEqual(
    [...schemas.RecentItem.properties.kind.enum].sort(),
    recentKinds,
  );
  assert.match(op.description, /owner decision 2026-11-30/);
  assert.deepEqual(parameters.by.schema.enum, ["assistant"]);
  const ok = op.responses["200"];
  assert.equal(ok.headers["Cache-Control"].schema.const, "no-store");
  assert.equal(resultSchema("listMyRecent"), "#/components/schemas/RecentWork");
  for (const code of [400, 401, 403, 404, 429, 500, 503])
    assert.ok(op.responses[code], String(code));
  for (const code of [
    "invalid-request",
    "invalid-cursor",
    "no view is recorded",
  ])
    assert.match(op.description, new RegExp(code));
  // The model is the service's own answer (view-services.mjs requireRecentItem).
  assert.equal(schemas.RecentItem.additionalProperties, false);
  assert.equal(schemas.RecentWork.additionalProperties, false);
  assert.deepEqual(
    [...schemas.RecentItem.properties.lastAction.enum],
    [...RECENT_ACTIONS],
  );
  assert.equal(schemas.RecentWork.properties.items.maxItems, RECENT_MAX_LIMIT);
  const item = {
    documentId: "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30",
    kind: "diagram",
    title: "Payments",
    folderId: null,
    place: "",
    lastAction: "assistant-edited",
    at: "2026-11-30T12:00:00.000Z",
    unseen: true,
    unpublishedChanges: false,
    changedSinceVisit: false,
  };
  requireRecentItem(structuredClone(item));
  validateManagedModel("RecentWork", { items: [item], nextCursor: null });
  validateManagedModel("RecentWork", { items: [], nextCursor: "c1" });
  validateManagedModel("RecentItem", {
    ...item,
    folderId: "5a9c2e7b-3d1f-4b6a-8e0c-7f2d4b6a8c31",
    place: "Personal/Plans",
    owner: { id: "2b7e4c91-d3a5-4f60-8e1b-7c9a2d5f3e14", displayName: "Eve" },
  });
  for (const bad of [
    { ...item, extra: 1 },
    { ...item, lastAction: "viewed" },
    { ...item, kind: "folder" },
    { ...item, kind: "image" },
    { ...item, kind: "story-template" },
    { ...item, title: "" },
    { ...item, unseen: undefined },
    { ...item, folderId: "not-a-uuid" },
  ])
    assert.throws(() => validateManagedModel("RecentItem", bad));
  assert.throws(() => validateManagedModel("RecentWork", { items: [] }));
  // MCP: the activity facade's verb recent reaches the same operation.
  const tool = contract["x-managed-mcp"].tools.find(
    (entry) => entry.name === "activity",
  );
  assert.ok(tool.operations.includes("listMyRecent"));
  assert.ok(tool.actions.includes(op["x-authorization-action"]));
  assert.match(tool.authorization, /recent \(listMyRecent/);
  assert.match(tool.authorization, /purpose me\.recent/);
  assert.match(tool.authorization, /records no view/);
});

// DG-398 deliverable A (contract 1.36.0, owner decisions 2026-11-21 and 2026-11-30; landed
// after 1.41.0; the exact version is asserted by the DG-399 B1 test below): the invitation
// accept route and the password reset pair under the identity prefix, public and same-origin,
// answering only Atlas's managed Error; the create answer's delivery and link; all excluded
// from MCP with the auth family. 1.34.0 and 1.35.0 belong to DG-487 and DG-488.
test("DG-398 A invitation link and password reset: routes, closed shapes, delivery, contract 1.36.0", () => {
  const byId = Object.fromEntries(operations.map((op) => [op.operationId, op]));
  const expected = {
    betterAuthRequestPasswordReset: [
      "/api/identity/better-auth/request-password-reset",
      ["email"],
      ["200", "400", "403", "404", "413", "429", "503"],
    ],
    betterAuthResetPassword: [
      "/api/identity/better-auth/reset-password",
      ["token", "newPassword"],
      ["200", "400", "403", "404", "413", "429", "503"],
    ],
    betterAuthAcceptInvitation: [
      "/api/identity/better-auth/invitation/accept",
      ["invitation", "password"],
      ["200", "400", "403", "404", "409", "413", "503"],
    ],
  };
  const auth = contract["x-managed-mcp"].exclusions.excluded.find(
    (entry) => entry.family === "auth",
  );
  for (const [operationId, [path, required, codes]] of Object.entries(
    expected,
  )) {
    const op = byId[operationId];
    assert.ok(op, operationId);
    assert.equal(op.method, "post");
    assert.equal(op.path, path);
    assert.equal(op["x-work-item"], "DG-398");
    assert.equal(op["x-status"], "implemented");
    assert.deepEqual(op.security, []);
    assert.ok(!IDENTITY_ENGINE_OPERATIONS.includes(operationId));
    assert.deepEqual(Object.keys(op.responses).sort(), codes);
    const body = op.requestBody.content["application/json"].schema;
    assert.equal(body.additionalProperties, false, operationId);
    assert.deepEqual(body.required, required, operationId);
    // Atlas's own error body only: the engine's text never reaches the page.
    for (const [code, raw] of Object.entries(op.responses))
      if (Number(code) >= 400)
        assert.deepEqual(
          resolve(raw).content["application/json"].schema,
          { $ref: "#/components/schemas/Error" },
          `${operationId} ${code}`,
        );
    assert.ok(auth.operations.includes(operationId), operationId);
    assert.ok(
      [...betterAuthRoutes.endpoints].includes(`POST ${path}`),
      operationId,
    );
  }
  // The fixed answers: exactly {} for both reset steps.
  for (const id of [
    "betterAuthRequestPasswordReset",
    "betterAuthResetPassword",
  ])
    assert.equal(
      byId[id].responses[200].content["application/json"].schema.maxProperties,
      0,
      id,
    );
  assert.match(byId.betterAuthRequestPasswordReset.description, /30 minutes/);
  assert.match(byId.betterAuthAcceptInvitation.description, /constant time/);
  assert.match(
    schemas.Error.properties.code.description,
    /400 invitation-invalid/,
  );
  // The create answer: how the link went out, and the link unless Atlas emailed it.
  validateManagedModel("EmailInvitationCreated", {
    id: "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30",
    email: "new.person@example.test",
    invitedBy: "6f1c2d3e-4b5a-4c6d-8e7f-9a0b1c2d3e4f",
    invitedByName: null,
    invitedAt: "2026-11-30T10:00:00.000Z",
    delivery: "copy-link",
    link: "https://atlas.example.test/sign-in#invitation=0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30.AAAA",
  });
  assert.deepEqual(schemas.EmailInvitationCreated.properties.delivery.enum, [
    "sent",
    "copy-link",
    "not-sent",
  ]);
  assert.ok(schemas.EmailInvitationCreated.required.includes("delivery"));
  assert.ok(!schemas.EmailInvitationCreated.required.includes("link"));
});

// DG-399 deliverable B1 (contract 1.42.0): the SAML assertion consumer service
// and service provider metadata, mounted by the identity adapter, public, and
// excluded from MCP with the auth family; the MCP tool contract is unchanged.
test("DG-399 B1 SAML routes: the assertion consumer service and the metadata under the identity prefix", () => {
  // 1.42.0 landed below DG-401 slice C1's 1.43.0; the exact version is
  // asserted by the DG-401 setup routes test.
  const acs =
    contract.paths["/api/identity/better-auth/sso/saml2/sp/acs/saml"]?.post;
  const metadata =
    contract.paths["/api/identity/better-auth/sso/saml2/sp/metadata"]?.get;
  assert.equal(acs?.operationId, "betterAuthSamlAcs");
  assert.equal(metadata?.operationId, "betterAuthSamlMetadata");
  for (const op of [acs, metadata]) {
    assert.equal(op["x-work-item"], "DG-399");
    assert.equal(op["x-status"], "implemented");
    assert.deepEqual(op.security, []);
    assert.ok(op["x-auth-protocol-exception"], op.operationId);
  }
  // The provider's form, exactly two fields; no Origin rule (see above).
  const form =
    acs.requestBody.content["application/x-www-form-urlencoded"].schema;
  assert.deepEqual(Object.keys(acs.requestBody.content), [
    "application/x-www-form-urlencoded",
  ]);
  assert.deepEqual(form.required.sort(), ["RelayState", "SAMLResponse"]);
  assert.equal(form.additionalProperties, false);
  assert.deepEqual(acs.parameters, []);
  assert.deepEqual(Object.keys(acs.responses).sort(), [
    "302",
    "400",
    "404",
    "413",
    "429",
    "503",
  ]);
  // The metadata answers only ?providerId=saml.
  assert.deepEqual(metadata.parameters, [
    {
      name: "providerId",
      in: "query",
      required: true,
      description: metadata.parameters[0].description,
      schema: { type: "string", const: "saml" },
    },
  ]);
  assert.ok(metadata.responses[200].content["application/xml"]);
  // The start names the configured protocol's provider.
  assert.deepEqual(
    contract.paths["/api/identity/better-auth/sign-in/sso"].post.requestBody
      .content["application/json"].schema.properties.providerId.enum,
    ["oidc", "saml"],
  );
  const auth = contract["x-managed-mcp"].exclusions.excluded.find(
    (entry) => entry.family === "auth",
  );
  for (const operationId of ["betterAuthSamlAcs", "betterAuthSamlMetadata"])
    assert.ok(auth.operations.includes(operationId), operationId);
  // The documented tool contract, not a pin (DG-597).
  assert.equal(
    contract["x-managed-mcp"].serverInfo.version,
    DOCUMENTED_MCP_VERSION,
  );
});

// DG-399 deliverable B2 (contract 1.48.0, the version the DG-401 test pins): the methods answer
// names sso, inviteEmail documents 409 email-invitations-off, and the ACS answers 400 before the
// engine without the relay-state cookie. All three stay excluded from MCP with their families;
// the MCP tool contract is unchanged.
test("DG-399 B2: the methods answer's sso flag, 409 email-invitations-off and the ACS's 400 without the relay-state cookie", () => {
  const byId = Object.fromEntries(operations.map((op) => [op.operationId, op]));
  const answer =
    byId.betterAuthSignInMethods.responses[200].content["application/json"]
      .schema;
  // DG-399 D5: the answer names the protocol the page posts, or null without single sign-on.
  assert.deepEqual(answer.properties.sso.type, ["string", "null"]);
  assert.deepEqual(answer.properties.sso.enum, ["oidc", "saml", null]);
  assert.match(
    answer.properties.sso.description,
    /^Since contract 1\.48\.0 \(DG-399\)/,
  );
  assert.match(
    answer.properties.sso.description,
    /posts exactly this value as betterAuthSignInSso's providerId, once/,
  );
  assert.ok(answer.required.includes("sso"));
  const invite = byId.inviteEmail;
  assert.ok(invite.responses[409]);
  assert.match(invite.description, /409 email-invitations-off/);
  assert.match(
    schemas.Error.properties.code.description,
    /409 email-invitations-off when a deployment with single sign-on and without Google sign-in/,
  );
  const acs = byId.betterAuthSamlAcs;
  assert.match(
    acs.description,
    /without the engine's relay-state cookie .*400 invalid-request before the engine/,
  );
  const auth = contract["x-managed-mcp"].exclusions.excluded.find(
    (entry) => entry.family === "auth",
  );
  for (const operationId of ["betterAuthSignInMethods", "betterAuthSamlAcs"])
    assert.ok(auth.operations.includes(operationId), operationId);
  const admin = contract["x-managed-mcp"].exclusions.excluded.find(
    (entry) => entry.family === "admin",
  );
  assert.ok(admin.operations.includes("inviteEmail"));
  for (const tool of contract["x-managed-mcp"].tools)
    assert.equal(tool.operations.includes("inviteEmail"), false, tool.name);
  // The documented tool contract, not a pin (DG-597).
  assert.equal(
    contract["x-managed-mcp"].serverInfo.version,
    DOCUMENTED_MCP_VERSION,
  );
});

// DG-488 step 5 (contract 1.44.0, landed after 1.43.0; the DG-401 test pins the version;
// tool contract 4.19.0): the Home reads.
test("DG-488 Home reads: needs, since and seen are implemented; needs and since reach the inbox facade, seen stays off MCP", () => {
  const expected = {
    listNeeds: ["get", "/api/v1/me/needs", "NeedsPage"],
    listSince: ["get", "/api/v1/me/since", "SincePage"],
    markHomeSeen: ["post", "/api/v1/me/home/seen", null],
  };
  for (const [id, [method, path, page]] of Object.entries(expected)) {
    const op = contract.paths[path]?.[method];
    assert.equal(op?.operationId, id, id);
    assert.equal(op["x-status"], "implemented", id);
    assert.equal(op["x-work-item"], "DG-488", id);
    assert.equal(op["x-authorization-action"], "session.read", id);
    assert.deepEqual(op.security, [{ managedSession: [] }], id);
    if (page)
      assert.equal(
        op.responses["200"].content["application/json"].schema.$ref,
        `#/components/schemas/${page}`,
        id,
      );
    else assert.ok(op.responses["204"], id);
  }
  const limit = contract.paths["/api/v1/me/since"].get.parameters;
  assert.deepEqual(
    limit.map((p) => [p.name, p.in, p.schema.minimum, p.schema.maximum]),
    [["limit", "query", 1, 20]],
  );
  assert.deepEqual(contract.paths["/api/v1/me/needs"].get.parameters, []);
  const seen = contract.paths["/api/v1/me/home/seen"].post;
  assert.deepEqual(
    seen.parameters.map((p) => p.$ref),
    ["#/components/parameters/Csrf", "#/components/parameters/Origin"],
  );
  const { schemas } = contract.components;
  assert.equal(schemas.NeedsPage.properties.items.maxItems, 20);
  assert.equal(schemas.SincePage.properties.items.maxItems, 20);
  assert.deepEqual(schemas.NeedsRow.properties.kind.enum, [
    "review-request",
    "mention",
    "reply",
    "takeover-request",
    "project-application",
    "template-update",
    "starter-content",
    "orphaned-folders",
  ]);
  // DG-502: folder-shared (a folder grant with its time and sharer).
  assert.deepEqual(schemas.SinceRow.properties.kind.enum, [
    "document-shared",
    "folder-shared",
    "folder-changes",
    "project-update",
    "watched-publication",
    "product-update",
  ]);
  // DG-502: the row details, each optional; both rows stay closed.
  const template = schemas.NeedsRow.properties.template;
  assert.deepEqual(template.properties.step.enum, ["major", "minor", "patch"]);
  assert.deepEqual(template.required, [
    "documentId",
    "title",
    "version",
    "publicationId",
  ]);
  assert.equal(template.additionalProperties, false);
  const since = schemas.SinceRow;
  assert.deepEqual(since.properties.stage.enum, [
    "planning",
    "building",
    "testing",
    "released",
    "archived",
  ]);
  assert.deepEqual(
    [
      since.properties.headline.type,
      since.properties.headline.minLength,
      since.properties.headline.maxLength,
    ],
    ["string", 1, 120],
  );
  assert.deepEqual(since.required, ["kind", "actor", "target", "count", "at"]);
  assert.equal(since.additionalProperties, false);
  assert.equal(schemas.NeedsRow.additionalProperties, false);
  const mcp = contract["x-managed-mcp"];
  // The documented tool contract, not a pin (DG-597).
  assert.equal(mcp.serverInfo.version, DOCUMENTED_MCP_VERSION);
  const inbox = mcp.tools.find((t) => t.name === "inbox");
  assert.deepEqual(inbox.operations.slice(-5), [
    "listNeeds",
    "listSince",
    "getMyPins",
    "setMyPins",
    "getMySetup",
  ]);
  assert.match(inbox.authorization, /since never moves the Home mark/);
  const tools = mcp.tools.flatMap((t) => t.operations ?? []);
  assert.ok(!tools.includes("markHomeSeen"));
  const mark = mcp.exclusions.excluded.find((e) => e.family === "home-mark");
  assert.deepEqual(mark.operations, ["markHomeSeen"]);
});

// DG-493 (contract 1.59.0, tool contract 4.27.0; the DG-401 test pins the
// version): a person's own pins on Home.
test("DG-493 pins: getMyPins and setMyPins are implemented, closed, bounded by the service's limit and reach the inbox facade", () => {
  const read = contract.paths["/api/v1/me/pins"]?.get;
  const write = contract.paths["/api/v1/me/pins"]?.put;
  for (const [op, id] of [
    [read, "getMyPins"],
    [write, "setMyPins"],
  ]) {
    assert.equal(op?.operationId, id, id);
    assert.equal(op["x-status"], "implemented", id);
    assert.equal(op["x-work-item"], "DG-493", id);
    assert.equal(op["x-authorization-action"], "session.read", id);
    assert.deepEqual(op.security, [{ managedSession: [] }], id);
    assert.equal(
      op.responses["200"].content["application/json"].schema.$ref,
      "#/components/schemas/PinList",
      id,
    );
  }
  assert.deepEqual(read.parameters, []);
  assert.deepEqual(
    write.parameters.map((p) => p.$ref),
    ["#/components/parameters/Csrf", "#/components/parameters/Origin"],
  );
  assert.equal(
    write.requestBody.content["application/json"].schema.$ref,
    "#/components/schemas/PinListInput",
  );
  assert.ok(write.responses["413"]);
  // The refusals carry the service's own sentences; the read never writes.
  assert.ok(write.description.includes(PIN_LIMIT_MESSAGE));
  assert.ok(write.description.includes(PIN_AREA_MESSAGE));
  assert.match(read.description, /The read never writes/);
  assert.match(read.description, /restored before that write shows again/);
  assert.match(read.description, /503 service-unavailable/);
  assert.match(
    read.description,
    /Cost, not measured: at most two policy facts loads per pin/,
  );
  const { schemas } = contract.components;
  assert.equal(schemas.PinListInput.properties.items.maxItems, PIN_LIMIT);
  assert.equal(schemas.PinList.properties.items.maxItems, PIN_LIMIT);
  assert.deepEqual(schemas.PinRef.properties.type.enum, [...PIN_TYPES]);
  assert.deepEqual(schemas.PinItem.properties.type.enum, [...PIN_TYPES]);
  // Closed models: owner only when someone else owns the target.
  const item = {
    type: "folder",
    id: "8f14e45f-ceea-4e7a-9a5e-3b8f1c2d4e5f",
    title: "Plans",
    kind: "folder",
    place: "Brand",
  };
  validateManagedModel("PinList", { items: [item] });
  validateManagedModel("PinList", {
    items: [{ ...item, owner: { id: "o", displayName: "Owner" } }],
  });
  assert.throws(() =>
    validateManagedModel("PinList", { items: [{ ...item, extra: 1 }] }),
  );
  assert.throws(() =>
    validateManagedModel("PinList", {
      items: Array.from({ length: PIN_LIMIT + 1 }, () => item),
    }),
  );
  const inbox = contract["x-managed-mcp"].tools.find((t) => t.name === "inbox");
  assert.ok(inbox.operations.includes("getMyPins"));
  assert.ok(inbox.operations.includes("setMyPins"));
  assert.match(inbox.authorization, /pins never writes/);
});

// DG-495 (contract 1.61.0): Home's published work, a browser-session read whose
// figures the statistics, comment and used-in tools already return per asset.
test("DG-495 published work: listMyPublished mounted, its limit, the closed PublishedWork model, and off MCP", () => {
  const op = contract.paths["/api/v1/me/published"]?.get;
  assert.equal(op?.operationId, "listMyPublished");
  assert.equal(op["x-status"], "implemented");
  assert.equal(op["x-work-item"], "DG-495");
  assert.equal(op["x-authorization-action"], "session.read");
  assert.deepEqual(op.security, [{ managedSession: [] }]);
  assert.deepEqual(Object.keys(contract.paths["/api/v1/me/published"]), [
    "get",
  ]);
  assert.deepEqual(
    op.parameters.map((p) => [
      p.name,
      p.in,
      p.schema.minimum,
      p.schema.maximum,
      p.schema.default,
    ]),
    [["limit", "query", 1, 10, 3]],
  );
  assert.equal(
    op.responses["200"].content["application/json"].schema.$ref,
    "#/components/schemas/PublishedWork",
  );
  assert.equal(
    op.responses["200"].headers["Cache-Control"].schema.const,
    "no-store",
  );
  // The bounds and the statistics rules the review asked the contract to word.
  for (const phrase of [
    /first 1000 owned publications/,
    /50 most viewed/,
    /fewer than limit items/,
    /at most 50 examined per item and no capped flag/,
    /own draft views \(asset_views\.own\) are never counted/,
    /owner opening their own publication counts/,
    /a personal API key is 401/,
  ])
    assert.match(op.description, phrase);
  const { schemas } = contract.components;
  assert.deepEqual(schemas.PublishedWork.required, ["items"]);
  assert.equal(schemas.PublishedWork.additionalProperties, false);
  assert.equal(schemas.PublishedWork.properties.items.maxItems, 10);
  const item = schemas.PublishedWorkItem;
  assert.equal(item.additionalProperties, false);
  assert.deepEqual(item.required, [
    "documentId",
    "title",
    "kind",
    "views30d",
    "mcpReads30d",
    "openComments",
    "usedIn",
  ]);
  assert.deepEqual(Object.keys(item.properties), item.required);
  for (const k of ["views30d", "mcpReads30d", "openComments", "usedIn"]) {
    assert.equal(item.properties[k].type, "integer", k);
    assert.equal(item.properties[k].minimum, 0, k);
  }
  assert.equal(item.properties.usedIn.maximum, 50);
  const mcp = contract["x-managed-mcp"];
  // The documented tool contract, not a pin (DG-597).
  assert.equal(mcp.serverInfo.version, DOCUMENTED_MCP_VERSION);
  const tools = mcp.tools.flatMap((t) => t.operations ?? []);
  assert.ok(!tools.includes("listMyPublished"));
  const excluded = mcp.exclusions.excluded.find(
    (e) => e.family === "home-published",
  );
  assert.deepEqual(excluded.operations, ["listMyPublished"]);
  assert.match(
    excluded.decision,
    /^Owner decision 2026-12-01 \(DG-495, "Home only for now"\): listMyPublished only aggregates, for the Home tile, figures MCP clients already read through asset_stats, comment_list and the used-in read/,
  );
  assert.equal(excluded.decided, "2026-12-01");
  for (const tool of ["asset_stats", "comment_list", "activity"])
    assert.ok(
      mcp.tools.some((t) => t.name === tool),
      `${tool}, named by the exclusion's reason, is a tool`,
    );
});

// DG-504 milestones 1 and 2: exactly the three emails and the five creates
// declare the optional Idempotency-Key, each with its 409; DG-534 (1.72.0)
// adds the save.
test("DG-504: the optional Idempotency-Key is declared on exactly the emails, the creates and the save", () => {
  const optional = operations
    .filter((op) =>
      (op.parameters ?? []).some(
        (p) => p.$ref === "#/components/parameters/OptionalIdempotencyKey",
      ),
    )
    .map((op) => op.operationId)
    .sort();
  assert.deepEqual(optional, [
    "addTableRows",
    // DG-567: the combine of a stale whiteboard proposal.
    "combineWhiteboardProposal",
    "createCommentThread",
    "createDocument",
    "createFolder",
    // DG-557: a document made from a template.
    "createFromTemplate",
    "createStory",
    // DG-587: a workbook and its tables, one create.
    "createWorkbook",
    "replyToCommentThread",
    "saveRevision",
    // DG-587: a table or workbook saved as a template.
    "saveTableTemplate",
    "sendDocumentShareEmail",
    "sendInvitationEmail",
    "sendShareEmail",
  ]);
  for (const name of optional)
    assert.ok(
      operations.find((op) => op.operationId === name).responses[409],
      name,
    );
});

// DG-506 (contract 1.53.0): who reaches a folder or item through a folder
// above it, and the one General access choice.
test("DG-506: GrantPage lists inherited rows and General access, SetGrants takes generalAccess", () => {
  const page = schemas.GrantPage;
  assert.equal(page.required.includes("inherited"), false);
  assert.equal(page.required.includes("generalAccess"), false);
  assert.equal(
    page.properties.inherited.items.$ref,
    "#/components/schemas/InheritedGrant",
  );
  assert.ok(page.properties.inherited.maxItems > 0);
  assert.deepEqual(page.properties.generalAccess.enum, [
    "listed",
    "everyone",
    "parent",
  ]);
  for (const field of ["inherited", "generalAccess"])
    assert.ok(page.properties[field].description, field);
  const row = schemas.InheritedGrant;
  assert.equal(row.additionalProperties, false);
  assert.deepEqual([...row.required].sort(), ["principal", "role", "through"]);
  assert.deepEqual([...row.properties.through.required].sort(), [
    "folderId",
    "name",
  ]);
  assert.equal(row.properties.through.additionalProperties, false);
  const set = schemas.SetGrants;
  assert.deepEqual(set.properties.generalAccess.enum, [
    "listed",
    "everyone",
    "parent",
  ]);
  assert.ok(set.properties.generalAccess.description);
  assert.equal(set.required.includes("accessMode"), false);
  assert.ok(set.required.includes("grants"));
  assert.ok(set.required.includes("owners"));
  assert.match(set.description, /exactly one of accessMode and generalAccess/);
  const principal = {
    type: "user",
    tenantId: "11111111-1111-4111-8111-111111111111",
    objectId: "22222222-2222-4222-8222-222222222222",
    displayName: "A",
    subjectId: null,
  };
  const through = {
    folderId: "00000000-0000-4000-8000-000000000001",
    name: null,
  };
  assert.doesNotThrow(() =>
    validateManagedModel("InheritedGrant", {
      principal,
      role: "reader",
      through,
    }),
  );
  assert.throws(() =>
    validateManagedModel("InheritedGrant", {
      principal,
      role: "reader",
      through: { ...through, extra: 1 },
    }),
  );
  assert.throws(() =>
    validateManagedModel("InheritedGrant", {
      principal,
      role: "admin",
      through,
    }),
  );
});

// DG-400 S0 (contract 1.57.0): the SCIM provisioning token scheme and the
// token and error models are reserved; S1 mounts the routes that use them.
test("DG-400 SCIM provisioning: the token scheme is SCIM's alone, its models closed and the secret shown once", () => {
  assert.deepEqual(contract.components.securitySchemes.scimProvisioningToken, {
    type: "http",
    scheme: "bearer",
    description:
      contract.components.securitySchemes.scimProvisioningToken.description,
  });
  // Only SCIM routes may accept the provisioning token, and none accepts it
  // together with another credential. The root default never names it, so
  // an operation without its own security cannot inherit it.
  assert.ok(
    !JSON.stringify(contract.security).includes("scimProvisioningToken"),
  );
  for (const op of operations.filter((o) =>
    JSON.stringify(o.security ?? null).includes("scimProvisioningToken"),
  )) {
    assert.ok(
      op.path.startsWith("/api/identity/better-auth/scim/v2/"),
      op.operationId,
    );
    assert.deepEqual(op.security, [{ scimProvisioningToken: [] }]);
  }
  // The five models are closed and require every field they name.
  const required = {
    ProvisioningToken: [
      "id",
      "name",
      "prefix",
      "createdAt",
      "createdBy",
      "expiresAt",
      "lastUsedAt",
    ],
    ProvisioningTokenList: ["items"],
    CreateProvisioningTokenRequest: ["name"],
    CreatedProvisioningToken: ["token", "secret"],
    ScimError: ["schemas", "status"],
  };
  for (const [name, fields] of Object.entries(required)) {
    assert.equal(schemas[name].additionalProperties, false, name);
    assert.deepEqual(schemas[name].required, fields, name);
  }
  assert.deepEqual(
    Object.keys(schemas.CreateProvisioningTokenRequest.properties).sort(),
    ["expiresInDays", "name"],
  );
  assert.deepEqual(Object.keys(schemas.ProvisioningToken.properties).sort(), [
    "createdAt",
    "createdBy",
    "expiresAt",
    "id",
    "lastUsedAt",
    "name",
    "prefix",
  ]);
  assert.deepEqual(Object.keys(schemas.ScimError.properties).sort(), [
    "detail",
    "schemas",
    "scimType",
    "status",
  ]);
  assert.equal(
    schemas.ProvisioningToken.properties.prefix.pattern,
    "^atlas-scim-[A-Za-z0-9_-]{6}$",
  );
  assert.equal(
    schemas.CreatedProvisioningToken.properties.secret.pattern,
    "^atlas-scim-[A-Za-z0-9_-]{43}$",
  );
  // Exactly the scimType values the pinned plugin emits.
  assert.deepEqual(schemas.ScimError.properties.scimType.enum, [
    "invalidFilter",
    "invalidPath",
    "invalidSyntax",
    "invalidValue",
    "mutability",
    "noTarget",
    "uniqueness",
  ]);
  const secret = `atlas-scim-${"A".repeat(43)}`;
  const token = {
    id: "00000000-0000-4000-8000-000000000001",
    name: "Directory",
    prefix: secret.slice(0, 17),
    createdAt: "2026-12-01T00:00:00Z",
    createdBy: "00000000-0000-4000-8000-000000000002",
    expiresAt: "2027-12-01T00:00:00Z",
    lastUsedAt: null,
  };
  validateManagedModel("CreatedProvisioningToken", { token, secret });
  // A personal API key is never a provisioning token.
  assert.throws(() =>
    validateManagedModel("CreatedProvisioningToken", {
      token,
      secret: `atlas_${"A".repeat(64)}`,
    }),
  );
  assert.throws(() =>
    validateManagedModel("ProvisioningToken", { ...token, secret }),
  );
  validateManagedModel("ProvisioningTokenList", { items: [token] });
  assert.throws(() =>
    validateManagedModel("ProvisioningTokenList", {
      items: Array(6).fill(token),
    }),
  );
  validateManagedModel("CreateProvisioningTokenRequest", { name: "Directory" });
  assert.throws(() =>
    validateManagedModel("CreateProvisioningTokenRequest", {
      name: "Directory",
      expiresInDays: 731,
    }),
  );
  assert.throws(() =>
    validateManagedModel("CreateProvisioningTokenRequest", { name: " " }),
  );
  const error = {
    schemas: ["urn:ietf:params:scim:api:messages:2.0:Error"],
    status: "409",
    scimType: "uniqueness",
    detail: "User already exists",
  };
  validateManagedModel("ScimError", error);
  assert.throws(() =>
    validateManagedModel("ScimError", { ...error, requestId: "r" }),
  );
  assert.throws(() =>
    validateManagedModel("ScimError", { ...error, status: 409 }),
  );
});
