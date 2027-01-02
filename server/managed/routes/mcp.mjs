import { holdForService, json, logRequestFailed, logSafely } from "../http.mjs";
import { publicError } from "./transport.mjs";
import { requireJsonContentType } from "./body.mjs";
import { UUID } from "./domain.mjs";
import { SHARED_ARRANGEMENT_ADAPTER_METHODS } from "./shared-arrangement.mjs";
import { TAG_ADAPTER_METHODS } from "./tags.mjs";
import { BLOCK_SERVICE_METHODS } from "./blocks.mjs";
import { MCP_INBOX_METHODS } from "./inbox.mjs";
import { MEDIA_SERVICE_METHODS } from "./media.mjs";
import { StoreError } from "../store-errors.mjs";
import { YAML_WRITE_LIMITS, yamlWriteProblem } from "../safe-yaml.mjs";
import { createManagedTools } from "../mcp/tools.mjs";
import { STORY_TEMPLATE_METHODS } from "../mcp/story-tools.mjs";
import { viewRecorder } from "../mcp/stats-tools.mjs";
import { TOOL_GROUPS_HEADER } from "../mcp/groups.mjs";
import {
  SUPPORTED_PROTOCOL_VERSIONS,
  classifyMessage,
  createMcpProtocol,
  modernEnvelopeProblem,
  protocolEra,
} from "../mcp/protocol.mjs";
import { SLOT_RETRY_SECONDS, createRateLimiter } from "../mcp/rate-limit.mjs";
import { openCallScope } from "../call-scope.mjs";
import {
  MCP_BODY_BYTES,
  RPC,
  bearerSecret,
  credentialKey,
  discardBody,
  oneHeader,
  originAllowed,
  readRpcBody,
  refuse,
  standardHeaderProblem,
} from "../mcp/transport.mjs";

/**
 * Hosted MCP endpoint (DG-82): `POST /mcp` speaks JSON-RPC 2.0 MCP over
 * streamable HTTP with JSON responses (no SSE), in the 2026-07-28 era and
 * the initialize era (protocol.mjs); every other method is 405 (no server
 * stream, no sessions). Mounted: app.mjs dispatches exactly `/mcp` here
 * (routes/index.mjs `mcpRoute`, with the `MCP_BODY_BYTES` Content-Length
 * pre-check), and composition builds `dependencies.mcp` with the personal
 * API key authentication followed by the `mcp.connect` decision
 * (mcp/connect.mjs) and `validationAdapter` over createContentQueryServices
 * (docs/managed-mcp.md; contract `x-managed-mcp`). Composition builds that
 * adapter only when the operator switch ATLAS_MCP_ENABLED is exactly `true`
 * (config.mjs `MCP_ENVIRONMENT`; owner decision 2026-10-04), so with the
 * switch off step 1 refuses every POST.
 *
 * Order for POST, each step refusing before the next runs:
 *
 * 1. an adapter built by `mcpAdapter` (else 503 `mcp-disabled`, before the
 *    Origin, the credential or the body is looked at: no authentication
 *    and no key lookup);
 * 2. Origin absent or exactly allowed (else 403 `csrf-invalid`), so a web
 *    page on another origin, including a DNS-rebinding one, gets nothing;
 * 3. exactly one `Authorization: Bearer <secret>` whose secret has the
 *    exact API-key format (else 401 with `WWW-Authenticate: Bearer`);
 *    cookies are never read;
 * 4. a credential with a bucket: a free request slot and its first token
 *    (else 429 + Retry-After); the slot is held until the response is
 *    written;
 * 5. `MCP-Protocol-Version` absent or supported (else 400: -32020 when
 *    repeated, -32022 with the supported versions when unknown), a JSON
 *    Content-Type (else 415) and Content-Length within the limit (413);
 * 6. the injected bearer authentication (401 for any refusal, identical
 *    body; 503 when it cannot decide, and 503 with an `mcp-actor-invalid`
 *    log entry when it returns anything but a complete actor, see
 *    `actorShaped`). A credential without a bucket first needs one of the
 *    process-wide authentication slots (else 503 + Retry-After);
 * 7. a new credential gets its bucket, request slot and first token; then
 *    one of the person's request slots and a person token, then one of the
 *    process-wide request slots (else 429 + Retry-After);
 * 8. the bounded body, then the rest of the request's cost (the tool's
 *    weight and the body size, charged to the credential and the person
 *    together, else 429 + Retry-After); then invalid JSON 400 (-32700), a
 *    batch or a malformed envelope 400 (-32600), a notification (or a
 *    legacy client response) 202;
 * 9. modern era only: the mirrored `Mcp-Method`/`Mcp-Name` headers (400
 *    -32020) and the request's `_meta` (400 -32602 or -32020);
 * 10. dispatch: 200 with the JSON-RPC response (404 for a method the
 *    modern era does not offer); `tools/list` lists the default tool group
 *    plus those of the `Atlas-Tool-Groups` header (DG-334). Tool failures, including
 *    `session-read-only`, a service's `authentication-required` and a
 *    request over the tool's own size limit, are tool results with
 *    `isError`, not HTTP errors.
 *
 * No body is buffered before the credential authenticated. HTTP-level
 * refusals carry a JSON-RPC error with `id: null` (the request's ID in step
 * 9) and `data: {code, requestId}`; logs never contain the secret,
 * arguments or results.
 */

export const MCP_PATH = "/mcp";
export { MCP_BODY_BYTES };

const REQUIRED = Object.freeze({
  reads: [
    "listFolders",
    "getFolder",
    "listDocuments",
    "getDocument",
    "listRevisions",
    "getRevision",
  ],
  writes: [
    "createFolder",
    "setFolderGrants",
    "listFolderGrants",
    // DG-301: one document's own sharing.
    "getAssetGrants",
    "setAssetGrants",
    "unreadableParts",
    "deleteFolder",
    "renameFolder",
    "renameDocument",
    "createDocument",
    "saveRevision",
  ],
  history: ["compareRevisions", "revisionSnapshot", "restoreRevision"],
  deletions: ["softDelete", "getDeleted", "listDeleted", "restoreDeleted"],
  personal: ["personal", "listShared"],
  proposals: [
    "listProposals",
    "submitProposal",
    "getProposal",
    "decideProposal",
    "approveProposal",
    "getReview",
    "listPublications",
    "getPublishedDocument",
    "getPublicationSnapshot",
    "listLibrary",
  ],
  moves: ["previewMove", "commitMove"],
});
const ADMIN_METHODS = Object.freeze([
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
// The component adapter (routes/components.mjs, DG-110) the component tools call.
const COMPONENT_METHODS = Object.freeze([
  "status",
  "matches",
  "link",
  "replacements",
  "replace",
]);
// DG-211: the comment tools call these comment adapter methods.
const PROJECT_METHODS = Object.freeze([
  "listProjects",
  "getProject",
  "createProject",
  "setProject",
  "setProjectStage",
  // DG-262: the people flows and Add release.
  "applyToProject",
  "decideApplication",
  "followProject",
  "unfollowProject",
  "addProjectRelease",
]);
/** DG-335 E3: the asset services' upload methods (asset-services.mjs), media verb stage. */
const ASSET_UPLOAD_METHODS = Object.freeze(["authorizeUpload", "upload"]);
/** DG-335 E3: the template import services (template-import-services.mjs), story verb import-template. */
const TEMPLATE_IMPORT_METHODS = Object.freeze(["authorize", "importTemplate"]);
/** DG-256: the product adapter's methods (routes/products.mjs). */
const PRODUCT_METHODS = Object.freeze([
  "listProducts",
  "getProduct",
  "createProduct",
  // DG-258: product_uses, paged through the adapter's pagination.
  "productUses",
  // DG-257: the editing tools.
  "setProductDefault",
  "setProductPeople",
  "setProductChildren",
  "setProductGallery",
  // DG-314: attributes and the catalog binding.
  "setProductAttributes",
  "setProductCatalog",
]);
const COMMENT_METHODS = Object.freeze([
  "listThreads",
  "createThread",
  "getThread",
  "reply",
  "updateThread",
  // DG-335: the thread facade (suggestions, read state, mute).
  "acceptSuggestion",
  "rejectSuggestion",
  "markRead",
  "setMute",
]);
// DG-335: the lock facade, over the lock routes' adapter (locksAdapter).
const LOCK_METHODS = Object.freeze([
  "get",
  "acquire",
  "release",
  "requestTakeover",
  "answer",
  "takeover",
]);
// DG-335: the history facade, over the DG-212 history timeline routes'
// adapter (historyTimelineAdapter).
const HISTORY_TIMELINE_METHODS = Object.freeze([
  "listHistory",
  "editSummary",
  "compareHistory",
]);
// DG-335: the design facade's own services (optional; the facade needs all):
// the presentation contract service's `designImpact` (getDesignImpact) and
// `packageBump` (DG-547), and the theme artwork adapter's `upload`
// (uploadThemeArtwork).
const DESIGN_METHODS = Object.freeze([
  "impact",
  "packageBump",
  "uploadArtwork",
]);
// DG-335 E2a: the activity facade's adapters, each the one its routes use
// (optional; a verb whose adapter is absent answers service-unavailable):
// the statistics adapter (statsAdapter: getDocumentActivity, getMyActivity),
// the view adapter (viewsAdapter: getViewStats), the Used in adapter
// (usedInAdapter: getDocumentUsedIn) and the MCP reader mark adapter
// (mcpReaderMarksAdapter: visitDocument as the key's person).
const ACTIVITY_METHODS = Object.freeze(["assetActivity", "personalActivity"]);
const VIEW_STATS_METHODS = Object.freeze(["forDocuments"]);
const USED_IN_METHODS = Object.freeze(["usedIn"]);
const READER_MARK_METHODS = Object.freeze(["visit"]);
// DG-181: the folder publication adapter (optional; its tools need all).
const FOLDER_PUBLICATION_METHODS = Object.freeze([
  "previewFolderPublication",
  "createFolderPublication",
  "listFolderPublications",
  "getFolderPublication",
  "getFolderPublicationItem",
  "decideFolderPublication",
  "approveFolderPublication",
  "continueFolderPublication",
]);
// Adapters whose listings mint public cursors.
const PAGED = Object.freeze(["reads", "deletions", "personal", "proposals"]);

const hasMethods = (value, methods) =>
  Boolean(value) &&
  methods.every((method) => typeof value[method] === "function");
const paged = (value) =>
  typeof value?.pagination?.begin === "function" &&
  typeof value?.pagination?.page === "function" &&
  typeof value?.tenantId === "string" &&
  value.tenantId.length > 0;

function validOrigin(value) {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) && url.origin === value;
  } catch {
    return false;
  }
}

const built = new WeakSet();

/**
 * `enabled` when `dependencies.mcp` is an adapter `mcpAdapter` built, so a
 * POST gets past step 1; otherwise `disabled`. The sanitized hosted MCP
 * state that readiness and the composition log report.
 */
export function mcpStatus(dependencies) {
  return built.has(dependencies?.mcp) ? "enabled" : "disabled";
}

const uuidText = (value) => typeof value === "string" && UUID.test(value);
const versionText = (value) =>
  typeof value === "string" && value.length > 0 && value.length <= 256;

/**
 * Whether `actor` has the complete shape the services and cursors require of
 * an authenticated person, the shape `identity.authenticate` returns for a
 * browser session: canonical `id`, `objectId` and `sessionId`, the
 * deployment `tenantId`, non-empty `sessionVersion` and `identityVersion`,
 * `groupIds` as unique non-empty strings (every group grant and the company
 * administrator group are decided on them), finite `verifiedAt`,
 * `expiresAt` and `writableUntil` with `writableUntil <= expiresAt`, and
 * `eligible` and `complete` true. Freshness and the session row stay the
 * services' recheck; this only catches an authenticator that is built
 * wrong, before any tool runs.
 */
export function actorShaped(actor, tenantId) {
  return (
    actor !== null &&
    typeof actor === "object" &&
    uuidText(actor.id) &&
    typeof tenantId === "string" &&
    actor.tenantId === tenantId &&
    uuidText(actor.objectId) &&
    uuidText(actor.sessionId) &&
    versionText(actor.sessionVersion) &&
    versionText(actor.identityVersion) &&
    Array.isArray(actor.groupIds) &&
    actor.groupIds.every(
      (groupId) => typeof groupId === "string" && groupId.length > 0,
    ) &&
    new Set(actor.groupIds).size === actor.groupIds.length &&
    Number.isFinite(actor.verifiedAt) &&
    Number.isFinite(actor.expiresAt) &&
    Number.isFinite(actor.writableUntil) &&
    actor.writableUntil <= actor.expiresAt &&
    actor.eligible === true &&
    actor.complete === true
  );
}

/**
 * The optional validation adapter of `spec_validate` and of the diagnostics
 * attached to a rejected save: the contract operation `validateYaml`
 * (action `spec.evaluate`) over `createContentQueryServices`, which
 * authorizes the caller, writes nothing and returns a contract `Validation`.
 * No HTTP route serves it yet (contract status target-only).
 */
export function validationAdapter({ contentQueryServices } = {}) {
  if (typeof contentQueryServices?.validate !== "function")
    throw new Error("Validation requires the content query services.");
  return Object.freeze({
    validate: ({ actor, input }) =>
      contentQueryServices.validate({ actor, input }),
  });
}

/**
 * DG-117: the optional layout adapter of `layout_report`, `diagram_render`,
 * the `diagram_write` layout summary and the Layout section of `guide` (verb write),
 * over `createContentQueryServices`. `report({actor, input})` authorizes and
 * evaluates exactly like `validate` (new YAML, or a stored `documentId` read
 * under document.read plus authoring access) and returns `{valid,
 * diagnostics, report}`; `sketch({actor, input})` does the same and returns
 * `{valid, diagnostics, sketch}`, the layout drawn as a plain SVG;
 * `guide({kind})` returns the layout guide of architecture or marketecture.
 * Refusals are `LayoutReportError`
 * (`invalid-input` with `reason` `unsupported-kind` or `too-large` and a
 * plain-language message). No HTTP route serves it.
 */
export function layoutAdapter({ contentQueryServices } = {}) {
  if (
    typeof contentQueryServices?.layoutReport !== "function" ||
    typeof contentQueryServices.layoutSketch !== "function" ||
    typeof contentQueryServices.layoutGuide !== "function"
  )
    throw new Error("Layout reports require the content query services.");
  return Object.freeze({
    report: ({ actor, input }) =>
      contentQueryServices.layoutReport({ actor, input }),
    sketch: ({ actor, input }) =>
      contentQueryServices.layoutSketch({ actor, input }),
    guide: ({ kind }) => contentQueryServices.layoutGuide({ kind }),
  });
}

/**
 * DG-122 B: the optional flow adapter of diagram_create and diagram_write.
 * `fromDirection(yaml)` returns the content engine's `flowFromDirectionText`
 * result: a nested zone `direction` rewritten into the relative `flow` key
 * when the drawing and the issues stay the same, else the text unchanged.
 * Pure text work: no store, no policy. An engine that cannot load is
 * unavailable infrastructure (`StoreError("unavailable")`), so the write
 * fails rather than storing an unconverted text silently.
 */
export function flowAdapter({ loadEngine } = {}) {
  if (typeof loadEngine !== "function")
    throw new Error("The flow conversion requires the content engine.");
  let enginePromise;
  function engine() {
    if (!enginePromise)
      enginePromise = Promise.resolve()
        .then(loadEngine)
        .then((loaded) => {
          if (typeof loaded?.flowFromDirectionText !== "function")
            throw new Error("The content engine has no flow conversion.");
          return loaded;
        })
        .catch((cause) => {
          enginePromise = undefined;
          throw new StoreError("unavailable", { cause });
        });
    return enginePromise;
  }
  // DG-144: the editor's own Markdown document rules (DG-140 placeholders,
  // the Create dialog's first text), for the document MCP tools. An engine
  // without them is unavailable, like one without the flow conversion.
  async function documentEngine(name) {
    const loaded = await engine();
    if (typeof loaded[name] !== "function") throw new StoreError("unavailable");
    return loaded[name];
  }
  return Object.freeze({
    placeholders: async (text) =>
      (await documentEngine("findPlaceholders"))(text),
    fillPlaceholder: async (text, name, value) =>
      (await documentEngine("fillPlaceholder"))(text, name, value),
    outline: async (kindId, title) =>
      (await documentEngine("outlineFor"))(kindId, title),
    blankDocument: async (title) =>
      (await documentEngine("newDocumentSource"))(title),
    fromDirection: async (yaml) => (await engine()).flowFromDirectionText(yaml),
    // DG-227: verb write's operations, through the studio's one dispatch
    // (src/spec/story-ops/dispatch.ts): text in, text out or a typed refusal
    // with its index. An engine without it is unavailable.
    storyOperations: async (text, operations) =>
      (await documentEngine("dispatchStoryOperations"))(text, operations),
    // DG-137 D6a: give id-less story steps ids. Never blocks a save: an engine
    // without the writer, or a writer that throws, leaves the text unchanged.
    // `head` is the text this save replaces (or a function that reads it,
    // called only when a step needs an id): a new id is never one of its step
    // ids, so an id a step lost is never handed to another step.
    addStepIds: async (yaml, { head } = {}) => {
      try {
        const loaded = await engine();
        // DG-443: a text past a YAML write bound is never parsed here; the
        // save it belongs to refuses it with the bound's diagnostic.
        if (
          typeof loaded.addStoryStepIds !== "function" ||
          pastWriteBound(yaml)
        )
          return { text: yaml, added: 0 };
        const reserved = await headStepIds(loaded, yaml, head);
        const result = loaded.addStoryStepIds(yaml, { reserved });
        return typeof result?.text === "string" && result.added > 0
          ? { text: result.text, added: result.added }
          : { text: yaml, added: 0 };
      } catch {
        return { text: yaml, added: 0 };
      }
    },
  });
}

/**
 * The step ids of `head` (a text, or a function that reads it) when `yaml`
 * has a step to fill; else none, without reading the head. A head that cannot
 * be read reserves nothing: the save goes on as it did before.
 */
async function headStepIds(loaded, yaml, head) {
  if (head === undefined || typeof loaded.storyStepIdsOf !== "function")
    return [];
  if (loaded.storyStepIdsOf(yaml).idless === 0) return [];
  let text;
  try {
    text = typeof head === "function" ? await head() : head;
  } catch {
    return [];
  }
  // DG-443: a stored head past a YAML write bound (one saved before DG-64) is
  // never parsed; it reserves nothing, as a head that cannot be read.
  return typeof text === "string" && !pastWriteBound(text)
    ? loaded.storyStepIdsOf(text).ids
    : [];
}

/** True for a text past a YAML write bound (safe-yaml.mjs, `YAML_WRITE_LIMITS`). */
const pastWriteBound = (text) =>
  typeof text === "string" &&
  yamlWriteProblem(text, YAML_WRITE_LIMITS) !== null;

/**
 * Transport-facing MCP adapter over the same adapters the HTTP routes use.
 *
 * - `authenticateBearer(secret, {requestId}) -> actor`: the API-key
 *   authenticator (injected; this module never reads credentials itself).
 *   It must reject a missing, unknown, expired or revoked key and an
 *   ineligible or suspended person with `authentication-required`, and
 *   return the same actor `identity.authenticate` returns for a browser
 *   session: one the services accept (`recheckSession`, the policy's actor
 *   checks) and cursors can bind, with every field `actorShaped` lists,
 *   `groupIds` included. `groupIds`, `identityVersion`, `verifiedAt`,
 *   `expiresAt` and `eligible` must all come from one directory check of
 *   the person (live, or the persisted evidence of the last successful
 *   check during outage grace), never from when the key was created; the
 *   services trust them as given. `writableUntil` carries G-REVOCATION
 *   grace. An actor without that shape answers 503.
 * - `reads`, `writes`, `history`, `deletions`, `personal`, `proposals`,
 *   `moves`: required, exactly the composed `dependencies.*` adapters.
 * - `admin` (adminAdapter), `sessions` (sessionAdapter), `validation`
 *   (validationAdapter), `catalog` (the authorized catalog read service),
 *   `components` (componentAdapter, DG-110; its tools also need `catalog`)
 *   and `layout` (layoutAdapter): optional; their tools are offered only
 *   when present (`layout` also adds the `diagram_write` layout summary and
 *   guide's Layout section) and `flow` (flowAdapter, DG-122 B: the
 *   nested direction conversion of diagram_create and diagram_write).
 *   `references` (referencesAdapter, DG-144: `revisionReferences` and
 *   `publicationReferences`) is optional too and adds the Markdown document
 *   tools (document_read, find).
 *   `comments` (commentsAdapter, DG-211) is optional and adds the seven
 *   comment_* tools and the thread facade (DG-335). `locks` (locksAdapter,
 *   DG-204) is optional and adds the lock facade (DG-335). `mcpInbox`
 *   (mcpInboxAdapter, DG-143) is optional and adds the inbox facade
 *   (DG-335), the person's own inbox through their personal API key. Named
 *   apart from the routes' `inbox` (inboxAdapter, browser session only), so
 *   spreading the route dependencies never hands the facade that adapter.
 *   `activity` (statsAdapter, DG-217), `viewStats` (viewsAdapter, DG-205),
 *   `usedIn` (usedInAdapter, DG-143) and `mcpReaderMarks`
 *   (mcpReaderMarksAdapter, DG-143) are optional and add the activity facade
 *   (DG-335 E2a), each verb over its route's adapter; `deletions` adds the
 *   trash facade (deleted folders, GitHub #16).
 *   `homeFeatured` (homeFeaturedAdapter, DG-494) is optional and, with
 *   `admin`, adds admin_home_featured over the same service as the Home
 *   featured routes.
 *   `tableDownloads` (tableDownloadsAdapter, DG-591) is optional and serves
 *   verb download-plan of the table and workbook tools and `downloadAllowed`
 *   of asset_access_get and asset_access_set.
 *   `tableLive` (tableLiveAdapter, DG-589) is optional and serves the table
 *   tool's verb changes and describe's `here` and `rowsRight`.
 *   `whiteboardExports` (`{link}`, DG-542) is optional and serves the
 *   whiteboard tool's verbs render and export.
 *   `historyTimeline` (historyTimelineAdapter, DG-212) is optional and adds
 *   the history facade (DG-335): the timeline list, compare and summary
 *   edits, through the same adapter as the history timeline routes.
 *   `design` (`{impact, packageBump, uploadArtwork}`, DG-335; DG-552 adds the optional
 *   `draftPreview` and `setSamples`, DG-549 the optional `uploadFont` and `knownFonts` of
 *   the theme font adapter) is optional and, with the
 *   personal adapter's `designArea` and the copy adapter's
 *   `createDesignDraft`, adds the design facade: the presentation contract
 *   service's `designImpact` and `packageBump` and the theme artwork adapter's `upload`, the
 *   services of the Design routes. `projects` (projectAdapter, DG-260) is optional and
 *   adds project_list, project_get, project_create and project_set,
 *   project_stage_set (DG-261), and project_apply,
 *   project_application_decide, project_follow and project_release_add
 *   (DG-262). `products` (productAdapter, DG-256) is optional and adds
 *   product_list, product_get and product_create, product_uses
 *   (DG-258) and product_set_default, product_people_set,
 *   product_children_set and product_gallery_set (DG-257),
 *   product_attributes_set and product_catalog_set (DG-314).
 *   `sharedArrangement` (sharedArrangementAdapter, DG-300) is
 *   optional and adds shared_folders, shared_folder_create,
 *   shared_folder_update, shared_folder_delete and shared_item_move.
 *   `images` (imageAssetAdapter, with `addImage` or `promoteImage` or both)
 *   is optional: its `addImage` adds image_create (DG-313), its
 *   `promoteImage` backs the media facade's verb promote (DG-335 E3). `assets` (the asset services, `authorizeUpload`
 *   and `upload`, DG-139) is optional and backs the media facade's verb
 *   stage (DG-335 E3). `mcpStoryReadiness` (storyReadinessAdapter over a
 *   readiness service without link-info, DG-295) and `templateImports`
 *   (createTemplateImportServices, DG-222-C) are optional and back the
 *   story facade's verbs readiness and import-template (DG-335 E3); without
 *   them those verbs answer service-unavailable. `storyConsumers` (storyConsumersAdapter, DG-294) is
 *   optional and backs the story verb used-by the same way. `projects` and `products`
 *   also add the project and product facades (DG-335 E3). `copies` (copyAdapter with `createCopy`, DG-315) is
 *   optional and adds document_copy and the Personal copy a write to a
 *   Public document without editLive saves into. `tags` (tagsAdapter,
 *   DG-319) is optional and adds tags_get, tags_set and tags_suggest.
 *   `blocks` (blockAdapter, DG-165) is optional and adds
 *   document_block_list, document_block_get, document_block_put and
 *   document_block_delete. `tableImports` (table-import-services.mjs) with
 *   `importCheck` (mcp/connect.mjs mcpEarlyCheck) adds the spreadsheet tool (DG-592).
 *   `fileImports` (file-import-services.mjs with `start` and
 *   `status`, DG-388 milestone 5) is optional and adds file_import and
 *   file_import_status. Any other key is ignored, so composition may pass its whole
 *   dependency object.
 * - `allowedOrigins`: exact origins a browser request may come from
 *   (default none: any request with an Origin header is refused).
 * - `appOrigin`: the configured public origin of the Atlas web app
 *   (ATLAS_PUBLIC_ORIGIN, never a request header). Present, diagram_create,
 *   diagram_read and diagram_write return the document's viewUrl and
 *   canvasUrl and session_get returns appBaseUrl; absent, they return none.
 * - `rateLimit`: `{capacity, refillPerMinute, maxKeys, maxInFlight,
 *   maxAuthenticating}` (rate-limit.mjs; defaults DEFAULT_RATE_LIMIT).
 * - `callBudgetMs`: how long a tool call runs before it is answered
 *   `timed-out` (default MCP_CALL_BUDGET_MS, protocol.mjs).
 * - `longCallBudgetMs`: the same for a call its tool declares long, its
 *   socket held for it (DG-465; default MCP_LONG_CALL_BUDGET_MS).
 */
export function mcpAdapter({
  authenticateBearer,
  allowedOrigins = [],
  appOrigin,
  rateLimit = {},
  callBudgetMs,
  longCallBudgetMs,
  clock = Date.now,
  reads,
  writes,
  history,
  deletions,
  personal,
  proposals,
  moves,
  folderPublications,
  admin,
  sessions,
  illustrationBuild,
  validation,
  catalog,
  components,
  layout,
  flow,
  references,
  views,
  comments,
  locks,
  mcpInbox,
  activity,
  viewStats,
  usedIn,
  mcpReaderMarks,
  historyTimeline,
  media,
  imageFetch,
  assets,
  design,
  projects,
  products,
  sharedArrangement,
  images,
  copies,
  stories,
  mcpStoryReadiness,
  storyConsumers,
  templateImports,
  tags,
  blocks,
  fileImports,
  tableImports,
  importCheck,
  skills,
  toolGroups,
  retries,
  homeFeatured,
  whiteboards,
  // DG-543: where a retired (merged) whiteboard went, for the whiteboard read.
  whiteboardMerges,
  charts,
  // DG-343: diagram_render's picture.
  diagrams,
  tableRows,
  tableHistory,
  // DG-589: what changed in a table, and who is in it.
  tableLive,
  // DG-591: download plans and the download switch.
  tableDownloads,
  // DG-542: the whiteboard's verbs render and export.
  whiteboardExports,
} = {}) {
  const adapters = {
    reads,
    writes,
    history,
    deletions,
    personal,
    proposals,
    moves,
  };
  if (
    typeof authenticateBearer !== "function" ||
    typeof clock !== "function" ||
    Object.entries(REQUIRED).some(
      ([name, methods]) => !hasMethods(adapters[name], methods),
    ) ||
    PAGED.some((name) => !paged(adapters[name])) ||
    (admin !== undefined &&
      (!hasMethods(admin, ADMIN_METHODS) || !paged(admin))) ||
    (folderPublications !== undefined &&
      !hasMethods(folderPublications, FOLDER_PUBLICATION_METHODS)) ||
    (sessions !== undefined && typeof sessions?.read !== "function") ||
    (toolGroups !== undefined && !hasMethods(toolGroups, ["read", "write"])) ||
    (validation !== undefined && typeof validation?.validate !== "function") ||
    (catalog !== undefined && typeof catalog?.readAll !== "function") ||
    (components !== undefined &&
      (!hasMethods(components, COMPONENT_METHODS) ||
        typeof components.listing?.listDocuments !== "function" ||
        !paged(components.listing))) ||
    (layout !== undefined &&
      (typeof layout?.report !== "function" ||
        typeof layout.guide !== "function")) ||
    (flow !== undefined && typeof flow?.fromDirection !== "function") ||
    (references !== undefined &&
      (typeof references?.revisionReferences !== "function" ||
        typeof references.publicationReferences !== "function")) ||
    (views !== undefined &&
      (typeof views?.recordMcp !== "function" ||
        typeof views.forDocument !== "function" ||
        typeof views.changedSinceVisit !== "function")) ||
    (comments !== undefined && !hasMethods(comments, COMMENT_METHODS)) ||
    (locks !== undefined && !hasMethods(locks, LOCK_METHODS)) ||
    (mcpInbox !== undefined &&
      (!hasMethods(mcpInbox, MCP_INBOX_METHODS) || !paged(mcpInbox))) ||
    (activity !== undefined && !hasMethods(activity, ACTIVITY_METHODS)) ||
    (viewStats !== undefined && !hasMethods(viewStats, VIEW_STATS_METHODS)) ||
    (usedIn !== undefined &&
      (!hasMethods(usedIn, USED_IN_METHODS) || !paged(usedIn))) ||
    (mcpReaderMarks !== undefined &&
      !hasMethods(mcpReaderMarks, READER_MARK_METHODS)) ||
    (homeFeatured !== undefined &&
      !hasMethods(homeFeatured, ["featured", "setFeatured"])) ||
    (historyTimeline !== undefined &&
      (!hasMethods(historyTimeline, HISTORY_TIMELINE_METHODS) ||
        !paged(historyTimeline))) ||
    (media !== undefined && !hasMethods(media, MEDIA_SERVICE_METHODS)) ||
    (imageFetch !== undefined && typeof imageFetch !== "function") ||
    (assets !== undefined && !hasMethods(assets, ASSET_UPLOAD_METHODS)) ||
    (design !== undefined && !hasMethods(design, DESIGN_METHODS)) ||
    (projects !== undefined &&
      (!hasMethods(projects, PROJECT_METHODS) || !paged(projects))) ||
    (products !== undefined &&
      (!hasMethods(products, PRODUCT_METHODS) || !paged(products))) ||
    (sharedArrangement !== undefined &&
      !hasMethods(sharedArrangement, SHARED_ARRANGEMENT_ADAPTER_METHODS)) ||
    (images !== undefined &&
      typeof images?.addImage !== "function" &&
      typeof images?.promoteImage !== "function") ||
    (copies !== undefined && typeof copies?.createCopy !== "function") ||
    (stories !== undefined &&
      (typeof stories?.contract !== "function" ||
        typeof stories.manifest !== "function")) ||
    (mcpStoryReadiness !== undefined &&
      typeof mcpStoryReadiness?.check !== "function") ||
    (storyConsumers !== undefined &&
      typeof storyConsumers?.consumers !== "function") ||
    (templateImports !== undefined &&
      !hasMethods(templateImports, TEMPLATE_IMPORT_METHODS)) ||
    (tags !== undefined && !hasMethods(tags, TAG_ADAPTER_METHODS)) ||
    (blocks !== undefined && !hasMethods(blocks, BLOCK_SERVICE_METHODS)) ||
    (whiteboards !== undefined &&
      !hasMethods(whiteboards, ["resolve", "sources"])) ||
    (whiteboardMerges !== undefined &&
      !hasMethods(whiteboardMerges, ["forward"])) ||
    (charts !== undefined && !hasMethods(charts, ["render"])) ||
    (diagrams !== undefined && !hasMethods(diagrams, ["render"])) ||
    (tableRows !== undefined &&
      !hasMethods(tableRows, [
        "list",
        "query",
        "add",
        "change",
        "remove",
        "hiddenColumns",
      ])) ||
    (tableHistory !== undefined &&
      !hasMethods(tableHistory, ["changes", "restore", "deletedRows"])) ||
    (tableLive !== undefined && !hasMethods(tableLive, ["page", "about"])) ||
    (whiteboardExports !== undefined &&
      !hasMethods(whiteboardExports, ["link"])) ||
    (tableDownloads !== undefined &&
      !hasMethods(tableDownloads, ["plan", "setting", "setSetting"])) ||
    (fileImports !== undefined &&
      !hasMethods(fileImports, ["start", "status"])) ||
    (tableImports !== undefined &&
      !hasMethods(tableImports, [
        "start",
        "uploadLink",
        "finish",
        "read",
        "commit",
        "stop",
      ])) ||
    (importCheck !== undefined && typeof importCheck !== "function") ||
    (skills !== undefined &&
      !hasMethods(skills, ["manifest", "file", "paths"])) ||
    !Array.isArray(allowedOrigins) ||
    !allowedOrigins.every(validOrigin) ||
    (appOrigin !== undefined && !validOrigin(appOrigin)) ||
    rateLimit === null ||
    typeof rateLimit !== "object"
  )
    throw new Error("Invalid managed MCP adapter configuration.");
  // DG-212: every revision an MCP tool writes is stored with kind "mcp".
  const mcpWrites = Object.freeze({
    ...writes,
    createDocument: (args) =>
      writes.createDocument({ ...args, revisionKind: "mcp" }),
    saveRevision: (args) =>
      writes.saveRevision({ ...args, revisionKind: "mcp" }),
    // DG-557 document_create and story (verb create) from a template's ID.
    ...(typeof writes.createFromTemplate === "function"
      ? {
          createFromTemplate: (args) =>
            writes.createFromTemplate({ ...args, revisionKind: "mcp" }),
        }
      : {}),
    // DG-574 chart (verb local-copy): the new chart's first revision too.
    ...(typeof writes.makeLocalCopy === "function"
      ? {
          makeLocalCopy: (args) =>
            writes.makeLocalCopy({ ...args, revisionKind: "mcp" }),
        }
      : {}),
  });
  // DG-227: the story tools read the brand contract and the story manifest
  // through `stories` and create through the write adapter's createStory,
  // stored with kind "mcp" like every other MCP write.
  const mcpStories =
    stories !== undefined && typeof writes.createStory === "function"
      ? Object.freeze({
          contract: stories.contract,
          manifest: stories.manifest,
          createStory: (args) =>
            writes.createStory({ ...args, revisionKind: "mcp" }),
          ...(typeof writes.createFromTemplate === "function"
            ? { createFromTemplate: mcpWrites.createFromTemplate }
            : {}),
          // DG-227 story (verb render): the measured stage through the render service
          // (story-exports.mjs `measure`), absent without one.
          ...(typeof stories.measure === "function"
            ? { measure: stories.measure }
            : {}),
          // DG-227 story (verb render) image links (story-render-images.mjs `render`).
          ...(typeof stories.renderImages === "function"
            ? { renderImages: stories.renderImages }
            : {}),
          // DG-335 E3 story (verb readiness): the readiness service composed for MCP without
          // link-info, so no outside fetch runs for an assistant (demo framing is notChecked).
          ...(mcpStoryReadiness
            ? { readiness: (args) => mcpStoryReadiness.check(args) }
            : {}),
          // DG-294 story (verb used-by): the Used by service of getStoryConsumers.
          ...(storyConsumers
            ? { consumers: (args) => storyConsumers.consumers(args) }
            : {}),
          // DG-227: DG-228's template version operations (verbs template-panel,
          // template-migration, publication-contract, proposal-contract, template-review
          // and review-stories), present when the composition passes them.
          ...Object.fromEntries(
            STORY_TEMPLATE_METHODS.filter(
              (method) => typeof stories[method] === "function",
            ).map((method) => [method, stories[method]]),
          ),
          // DG-335 E3 story (verb import-template): the template import services of the
          // route, the new template's first revision stored with kind "mcp".
          ...(templateImports
            ? {
                authorizeImport: (args) => templateImports.authorize(args),
                importTemplate: (args) =>
                  templateImports.importTemplate({
                    ...args,
                    revisionKind: "mcp",
                  }),
              }
            : {}),
        })
      : undefined;
  const protocol = createMcpProtocol({
    tools: createManagedTools({
      ...adapters,
      writes: mcpWrites,
      folderPublications,
      admin,
      homeFeatured,
      sessions,
      illustrationBuild,
      validation,
      catalog,
      components,
      layout,
      flow,
      references,
      views,
      comments,
      locks,
      inbox: mcpInbox,
      activity,
      viewStats,
      usedIn,
      readerMarks: mcpReaderMarks,
      historyTimeline,
      media,
      imageFetch,
      assets,
      design,
      projects,
      products,
      sharedArrangement,
      images,
      copies,
      stories: mcpStories,
      tags,
      blocks,
      // DG-533: the whiteboard tool's scope reads.
      whiteboards,
      // DG-543: a read of a merged board answers the board it went into.
      whiteboardMerges,
      // DG-560: the chart tool's pictures (verb render).
      charts,
      // DG-343: diagram_render's picture.
      diagrams,
      // DG-584: the table tool's rows.
      tableRows,
      // DG-594: the table tool's history and restore.
      tableHistory,
      // DG-589: the table tool's changes, and who is in a table.
      tableLive,
      // DG-542: the whiteboard tool's verbs render and export.
      whiteboardExports,
      // DG-591: download plans, and the switch in the item's access tools.
      tableDownloads,
      fileImports,
      // DG-592: the spreadsheet tool, and its early sign-in check.
      tableImports,
      importCheck,
      // DG-333 "Served skill": guide's skill package verbs.
      skills,
      toolGroups,
      appOrigin,
      clock,
    }),
    ...(views ? { onRead: viewRecorder(views) } : {}),
    ...(callBudgetMs === undefined ? {} : { callBudgetMs }),
    ...(longCallBudgetMs === undefined ? {} : { longCallBudgetMs }),
    // DG-343 (D4c): the generic retry key's store, and the reads its replay
    // checks again as the person.
    ...(retries
      ? {
          retries: Object.freeze({
            find: (args) => retries.find(args),
            record: (args) => retries.record(args),
            readDocument: (args) => reads.getDocument(args),
            readFolder: (args) => reads.getFolder(args),
          }),
        }
      : {}),
  });
  const limiter = createRateLimiter({ ...rateLimit, clock });
  const origins = new Set(allowedOrigins);
  const tenantId = reads.tenantId;
  const adapter = Object.freeze({
    protocol,
    limiter,
    originAllowed: (req) => originAllowed(req, origins),
    authenticate: (secret, { requestId }) =>
      authenticateBearer(secret, { requestId }),
    actorShaped: (actor) => actorShaped(actor, tenantId),
    // DG-334: the groups stored on the request's API key (tools/list).
    storedGroups: toolGroups
      ? (actor) => () => toolGroups.read({ actor })
      : () => undefined,
  });
  built.add(adapter);
  return adapter;
}

const AUTHENTICATE = 'Bearer realm="atlas"';

function challenge(req, res, requestId) {
  refuse(req, res, 401, {
    code: "authentication-required",
    message: "Authentication is required.",
    requestId,
    headers: { "WWW-Authenticate": AUTHENTICATE },
  });
}

/** 429 for a limiter refusal `{reason, retryAfterSeconds}`. */
function limited(req, res, requestId, refusal, logger) {
  logSafely(logger, {
    event: "mcp-rate-limited",
    requestId,
    reason: refusal.reason,
  });
  refuse(req, res, 429, {
    code: "capacity-exceeded",
    message: "Request limit was exceeded.",
    requestId,
    headers: { "Retry-After": String(refusal.retryAfterSeconds) },
    // DG-343: the same wait in the body, for a client that cannot read the
    // header (data.retryAfterSeconds).
    detail: { retryAfterSeconds: refusal.retryAfterSeconds },
  });
}

/**
 * One POST in the order documented above. `held` collects the release of
 * every limiter slot taken; the caller releases them once the response is
 * written, on every path.
 */
async function postMcp({
  req,
  res,
  requestId,
  dependencies,
  logger,
  held,
  kept,
  signal,
}) {
  const mcp = dependencies?.mcp;
  const early = (status, details) => {
    discardBody(req);
    refuse(req, res, status, { requestId, ...details });
  };
  if (!built.has(mcp))
    return early(503, {
      code: "mcp-disabled",
      message: "Hosted MCP is disabled.",
    });
  if (!mcp.originAllowed(req))
    return early(403, {
      code: "csrf-invalid",
      message: "Request verification failed.",
    });
  const secret = bearerSecret(req);
  if (secret === null) {
    discardBody(req);
    return challenge(req, res, requestId);
  }
  const key = credentialKey(secret);
  const before = mcp.limiter.check(key);
  if (!before.allowed) {
    discardBody(req);
    return limited(req, res, requestId, before, logger);
  }
  if (before.release) held.push(before.release);
  const version = oneHeader(req, "mcp-protocol-version");
  if (version === null)
    return early(400, {
      code: "invalid-request",
      message: "Header mismatch: MCP-Protocol-Version must be sent once.",
      rpcCode: RPC.headerMismatch,
    });
  const era = protocolEra(version);
  if (era.era === null)
    // UnsupportedProtocolVersionError (2026-07-28): a dual-era client reads
    // `supported` and retries; any client gets the 400 earlier revisions
    // require. The body is not read yet, so the id is null.
    return early(400, {
      code: "invalid-request",
      message: "Unsupported protocol version.",
      rpcCode: RPC.unsupportedVersion,
      detail: {
        supported: [...SUPPORTED_PROTOCOL_VERSIONS],
        requested: version.slice(0, 64),
      },
    });
  try {
    requireJsonContentType(req);
  } catch {
    return early(415, {
      code: "invalid-request",
      message: "Content-Type must be application/json.",
    });
  }
  const length = req.headers["content-length"];
  if (length !== undefined && !(Number(length) <= MCP_BODY_BYTES))
    return early(413, {
      code: "request-too-large",
      message: "Request body is too large.",
    });

  // A credential without a bucket is first seen or not valid at all: its
  // store lookup needs one of the few process-wide authentication slots, so
  // a flood of made-up keys cannot occupy the database pool.
  const authenticating = before.known ? null : mcp.limiter.authentication();
  if (!before.known && !authenticating) {
    logSafely(logger, { event: "mcp-authentication-busy", requestId });
    return early(503, {
      code: "service-unavailable",
      message: "Managed services are unavailable.",
      headers: { "Retry-After": String(SLOT_RETRY_SECONDS) },
    });
  }
  let actor;
  try {
    actor = await mcp.authenticate(secret, { requestId });
  } catch (error) {
    const failure = publicError(error);
    if (failure.status === 401) {
      discardBody(req);
      return challenge(req, res, requestId);
    }
    const readOnly = failure.code === "session-read-only";
    logRequestFailed(logger, {
      requestId,
      route: "mcp",
      status: 503,
      code: readOnly ? "session-read-only" : "service-unavailable",
      error,
    });
    return early(503, {
      code: readOnly ? "session-read-only" : "service-unavailable",
      message: readOnly ? failure.message : "Managed services are unavailable.",
    });
  } finally {
    authenticating?.();
  }
  if (!mcp.actorShaped(actor)) {
    // A refusal is the authenticator's IdentityError; anything else it
    // returns without the full actor shape is a wiring defect. Fail closed
    // and visibly, never as a per-call authentication-required later.
    logSafely(logger, { event: "mcp-actor-invalid", requestId });
    return early(503, {
      code: "service-unavailable",
      message: "Managed services are unavailable.",
    });
  }
  if (!before.known) {
    const after = mcp.limiter.admit(key);
    if (!after.allowed) {
      discardBody(req);
      return limited(req, res, requestId, after, logger);
    }
    held.push(after.release);
  }
  // All of the person's keys share one budget, and all people one
  // process-wide number of requests in progress. The person's slot comes
  // first, so a person at their share is refused before taking a process
  // slot and never holds more than their share of them; a refusal takes
  // nothing more.
  for (const take of [
    () => mcp.limiter.person(actor.id),
    () => mcp.limiter.process(),
  ]) {
    const slot = take();
    if (!slot.allowed) {
      discardBody(req);
      return limited(req, res, requestId, slot, logger);
    }
    held.push(slot.release);
  }

  const body = await readRpcBody(req, MCP_BODY_BYTES);
  const message = body.status === "ok" ? classifyMessage(body.value) : null;
  // The first token is paid; the rest of the cost is the tool's weight and
  // the body read, whatever the body turns out to be, charged to the
  // credential and the person together.
  const charged = mcp.limiter.charge(
    key,
    mcp.protocol.cost(message, body.bytes) - 1,
    actor.id,
  );
  if (!charged.allowed) return limited(req, res, requestId, charged, logger);
  if (body.status === "too-large")
    return refuse(req, res, 413, {
      code: "request-too-large",
      message: "Request body is too large.",
      requestId,
    });
  if (body.status !== "ok")
    return refuse(req, res, 400, {
      code: "invalid-request",
      message: "Parse error.",
      requestId,
      rpcCode: RPC.parseError,
    });
  if (
    message.kind === "batch" ||
    message.kind === "invalid" ||
    // A modern client never answers: the server sends it no requests.
    (era.era === "modern" && message.kind === "response")
  )
    return refuse(req, res, 400, {
      code: "invalid-request",
      message:
        message.kind === "batch"
          ? "Batch requests are not supported."
          : "Invalid Request.",
      requestId,
      rpcCode: RPC.invalidRequest,
    });
  if (message.kind !== "request") {
    // Notifications (initialized, cancelled, ...) and legacy client
    // responses need no answer; this server keeps no state they could
    // change.
    res.writeHead(202, { "Content-Length": 0 });
    return res.end();
  }
  if (era.era === "modern") {
    // The mirrored headers, then the request's own metadata (2026-07-28).
    const header = standardHeaderProblem(req, message);
    const envelope = header
      ? { rpcCode: RPC.headerMismatch, message: header }
      : modernEnvelopeProblem(message, era.version);
    if (envelope)
      return refuse(req, res, 400, {
        code: "invalid-request",
        message: envelope.message,
        requestId,
        rpcCode: envelope.rpcCode,
        id: message.id,
      });
  }
  const response = await mcp.protocol.request(message, {
    actor,
    requestId,
    logger,
    bodyBytes: body.bytes,
    signal,
    era: era.era,
    // DG-334: the groups tools/list adds to the default group (undefined
    // when absent, null when repeated; protocol.mjs answers -32602 for a
    // repeated header or an unknown group).
    toolGroups: oneHeader(req, TOOL_GROUPS_HEADER),
    // Without the header, tools/list reads the groups stored on the key.
    storedGroups: mcp.storedGroups(actor),
    keep: (work) => kept.push(work),
    // DG-465: a long call (story verb render) raises this socket's idle limit for its longer
    // budget; the limit is put back once the response is written (http.mjs holdForService).
    hold: (ms) => {
      holdForService(req, res, ms);
      return true;
    },
  });
  // A modern server answers a method it does not implement with HTTP 404
  // (Streamable HTTP "Protocol Version Header"); the legacy era keeps 200.
  json(
    req,
    res,
    era.era === "modern" && response.error?.code === RPC.methodNotFound
      ? 404
      : 200,
    response,
  );
}

/**
 * `POST /mcp` with the order documented above; never throws a response.
 * Every limiter slot the request took is released after its response, or,
 * for a tool call answered `timed-out`, once its work has ended.
 */
async function handleMcpPost(context) {
  const held = [],
    kept = [];
  // DG-332: the request's call scope. The key's authentication and the
  // mcp.connect decision read in it, and a read call's tool continues in
  // the same read transaction, so the key and its person are read once per
  // call (call-scope.mjs; the protocol ends it before a write).
  const scope = openCallScope();
  const controller = new AbortController();
  const aborted = () => controller.abort();
  const closed = () => {
    if (!context.res.writableFinished) aborted();
  };
  context.req.once("aborted", aborted);
  context.res.once("close", closed);
  if (context.req.aborted || context.res.destroyed) aborted();
  try {
    await scope.run(() =>
      postMcp({ ...context, held, kept, signal: controller.signal }),
    );
  } catch (error) {
    const { req, res, requestId, logger } = context;
    if (res.headersSent) return res.destroy();
    logRequestFailed(logger, {
      requestId,
      route: "mcp",
      status: 503,
      code: "service-unavailable",
      error,
    });
    discardBody(req);
    refuse(req, res, 503, {
      code: "service-unavailable",
      message: "Managed services are unavailable.",
      requestId,
    });
  } finally {
    // Nothing is shared past the response (a timed-out read call's scope
    // was aborted first, so its work still reads nothing more).
    scope.end();
    // A tool call answered `timed-out` is still running: its slots stay
    // taken until it ends, so resent or new calls cannot pile up behind it.
    const release = () => {
      context.req.removeListener("aborted", aborted);
      context.res.removeListener("close", closed);
      for (const one of held) one();
    };
    if (kept.length) Promise.allSettled(kept).then(release);
    else release();
  }
}

/**
 * A declared body over the endpoint's limit, refused by the server before
 * the route runs (and so before authentication), with the endpoint's
 * JSON-RPC error body.
 */
export function mcpTooLarge({ req, res, requestId }) {
  discardBody(req);
  refuse(req, res, 413, {
    code: "request-too-large",
    message: "Request body is too large.",
    requestId,
  });
}

/** Every method other than POST: 405, no server stream and no sessions. */
export function mcpMethodNotAllowed({ req, res, requestId }) {
  discardBody(req);
  refuse(req, res, 405, {
    code: "method-not-allowed",
    message: "Method is not allowed.",
    requestId,
    headers: { Allow: "POST" },
  });
}

/**
 * The `/mcp` routes. `/mcp` is outside `/api`, so these are not built with
 * `defineRoutes`; app.mjs dispatches them by method through `mcpRoute`.
 */
export const mcpRoutes = Object.freeze([
  Object.freeze({
    name: "mcp",
    method: "POST",
    path: MCP_PATH,
    maxBodyBytes: MCP_BODY_BYTES,
    handler: handleMcpPost,
  }),
  Object.freeze({
    name: "mcp",
    method: "GET",
    path: MCP_PATH,
    handler: mcpMethodNotAllowed,
  }),
  Object.freeze({
    name: "mcp",
    method: "DELETE",
    path: MCP_PATH,
    handler: mcpMethodNotAllowed,
  }),
]);
