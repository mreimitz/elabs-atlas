import { storyTools } from "./story-tools.mjs";
import { whiteboardTools } from "./whiteboard-tools.mjs";
import { chartTools } from "./chart-tools.mjs";
import { tableTools } from "./table-tools.mjs";
import { workbookTools } from "./workbook-tools.mjs";
import { withRetryKey } from "./retry-keys.mjs";
import { createIllustrationBuildServices } from "../illustration-build-services.mjs";
import { illustrationTools } from "./illustration-tools.mjs";
import { authoringCapabilitiesTool } from "./authoring-capabilities.mjs";
import { groupOf, toolsEnableTool } from "./groups.mjs";
import { guideTool } from "./guide.mjs";
import { withReference } from "./tool-reference.mjs";
import {
  DIAGRAM_PICTURE_ERRORS,
  DIAGRAM_PICTURE_PROPERTIES,
  checkPictureArguments,
  diagramPictureError,
  diagramPictureExtra,
  drawDiagramPicture,
} from "./diagram-picture.mjs";
import { createHash, randomUUID } from "node:crypto";
import {
  conflict,
  domainError,
  paginate,
  writeError,
} from "../routes/domain.mjs";
import {
  FOLDER_BODY_BYTES,
  createFolderError,
  deleteFolderError,
  renameFolderError,
} from "../routes/folders.mjs";
import { DOCUMENT_RENAME_BODY_BYTES } from "../routes/documents.mjs";
import { MOVE_BODY_BYTES, previewError } from "../routes/moves.mjs";
import { FOLDER_PUBLICATION_BODY_BYTES } from "../routes/folder-publications.mjs";
import { ADMIN_BODY_BYTES, adminError } from "../routes/admin.mjs";
import {
  HOME_FEATURED_BODY_BYTES,
  homeFeaturedError,
} from "../routes/home-featured.mjs";
import { PROPOSAL_BODY_BYTES } from "../routes/proposals.mjs";
import { RESTORE_BODY_BYTES as HISTORY_RESTORE_BODY_BYTES } from "../routes/history.mjs";
import { RESTORE_BODY_BYTES as DELETED_RESTORE_BODY_BYTES } from "../routes/deleted.mjs";
import { validateAdministrationModel } from "../admin-services.mjs";
import { EVERYONE_SIGNED_IN } from "../policy.mjs";
import { LAYOUT_REPORT_LIMITS } from "../content-query-services.mjs";
import { catalogError } from "../routes/catalog.mjs";
import { tableDownloadError } from "../routes/table-downloads.mjs";
import { TransportError } from "../routes/transport.mjs";
import { designBrief } from "../design-catalog.mjs";
import { DIAGRAM_KINDS } from "../../catalog-core.mjs";
import {
  capitalized,
  erdFromTablesAndKeys,
  MODEL_IMPORT,
  TablesAndKeysImportError,
} from "../../tables-and-keys-erd.mjs";
import { StarterRefusal } from "../authoring-services.mjs";
import {
  DocumentReadOnlyError,
  FolderDesignError,
  ToolArgumentError,
} from "./errors.mjs";
import {
  changesDesign,
  DesignNeedsPersonError,
} from "../folder-publication-services.mjs";
import {
  DOCUMENT_KIND,
  IMAGE_KIND,
  STORY_KIND,
  STORY_TEMPLATE_KIND,
  documentGuard,
  refuseImageKind,
  refuseStoryKind,
  refuseProjectKind,
  refuseProductKind,
  refuseWhiteboardKind,
  refuseChartKind,
  refuseFormKind,
  storyAsset,
  createdPins,
  OTHER_TOOL_HINTS,
  keyedOptions,
  keyExtra,
  retryKey,
  withDesign,
} from "./documents.mjs";
import {
  authoringTools,
  catalogTools,
  stepIdsOnSave,
} from "./authoring-tools.mjs";
import { componentTools } from "./component-tools.mjs";
import { documentTools } from "./document-tools.mjs";
import { assetStatsTools, changedSinceVisitTools } from "./stats-tools.mjs";
import { tagTools } from "./tag-tools.mjs";
import { commentTools } from "./comment-tools.mjs";
import { collaborationTools } from "./collaboration-tools.mjs";
import { commentProposalAccessTools } from "./comment-proposal-access-tools.mjs";
import { activityTrashTools } from "./activity-trash-tools.mjs";
import { designAreaTools } from "./design-area-tools.mjs";
import { historyTools } from "./history-tools.mjs";
import { mediaTools } from "./media-tools.mjs";
import { peopleTools } from "./people-tools.mjs";
import { projectTools } from "./project-tools.mjs";
import { productTools } from "./product-tools.mjs";
import { projectProductTools } from "./project-product-tools.mjs";
import { sharedArrangementTools } from "./shared-arrangement-tools.mjs";
import { imageTools } from "./image-tools.mjs";
import { blockTools } from "./block-tools.mjs";
import { fileImportTools } from "./file-import-tools.mjs";
import { spreadsheetTools } from "./spreadsheet-tools.mjs";
import {
  DESIGN_WRITE_KINDS,
  designTools,
  storyTemplateSchemaTool,
} from "./design-tools.mjs";
import { publicEditing } from "./public-edit.mjs";
import { approvalTitles } from "./approval-title.mjs";
import { MCP_BODY_BYTES } from "./transport.mjs";
import { mayOwnDocuments } from "../owned-charts.mjs";
import { naturalCompare, naturalPathCompare } from "../natural-order.mjs";
import { DIAGNOSTIC_MEANINGS } from "./dialect-guide.mjs";
import {
  administrationField,
  contractField,
  contractSchema,
  etag,
  grantItem,
  idempotencyKeyProperty,
  inputObject,
  paging,
  toGrantInput,
  uuid,
  uuidOrNull,
} from "./schemas.mjs";

/**
 * The hosted MCP tools (DG-82). Every tool calls exactly the transport
 * adapter the equivalent HTTP route calls (`domainReadAdapter`,
 * `domainWriteAdapter`, `historyAdapter`, `deletionAdapter`,
 * `personalAdapter`, `proposalAdapter`, `moveAdapter`, `adminAdapter`,
 * `sessionAdapter`) with the authenticated actor, and maps failures with
 * that route's own error mapper. Nothing here reads a repository, evaluates
 * policy or decides access: the services do, in their own transactions.
 * Cursors are the same sealed public cursors (same purposes and filters as
 * the routes); ETags are the routes' ETags, accepted back as `etag` where
 * the route requires `If-Match`.
 *
 * Each tool bounds its whole JSON-RPC request (`maxBodyBytes`) by the body
 * limit of its HTTP twin plus ENVELOPE_BYTES, checked before its arguments
 * are validated; a tool whose twin takes no body gets READ_BODY_BYTES.
 *
 * `cost` is a tool's rate weight (default 1), roughly the store
 * transactions or validation passes one call needs (TOOL_COSTS); the
 * request's body size adds to it (protocol.mjs, `cost`).
 */

/** Rate weights above 1 (docs/managed-mcp.md, Limits). */
export const TOOL_COSTS = Object.freeze({
  workspace_tree: 6,
  component_replacements: 6,
  component_replace: 6,
  component_publish: 4,
  proposal_review: 4,
  history_compare: 3,
  history_snapshot: 3,
  folder_access_get: 3,
  compose_set: 3,
  compose_add_nodes: 3,
  compose_add_flows: 3,
  component_matches: 3,
  // workspace_tree's listing walks, then one read per listed component.
  component_list: 6,
  component_create: 2,
  component_link: 2,
  diagram_read: 2,
  diagram_create: 2,
  diagram_write: 2,
  spec_validate: 2,
  // A validation pass plus a synchronous ELK layout of up to 120 nodes,
  // zones and flows (LAYOUT_REPORT_LIMITS): several validation passes of CPU.
  layout_report: 4,
  diagram_render: 4,
  spec_compile: 2,
  catalog_update: 2,
  published_read: 2,
  publication_read: 2,
  // DG-205: one authorization and a few aggregate reads.
  asset_stats: 2,
  // DG-420: a document and its head revision.
  theme_read: 2,
  story_template_read: 2,
  // DG-420: the gate, two reads, a dry-run save, the draft and the save.
  theme_write: 4,
  story_template_write: 4,
  // DG-379: one authorization, two view reads and two revisions compared.
  document_changed_since_visit: 2,
  // DG-260: a project list reads up to 200 candidate projects; get resolves
  // the file's people and assets; create checks the file, then writes the
  // folder and the file; set reads, saves and reads again.
  project_list: 4,
  project_get: 2,
  project_create: 3,
  project_set: 3,
  // DG-261: a stage move reads, saves and, for a published Public project,
  // submits and publishes in the same transaction, then reads again.
  project_stage_set: 4,
  // DG-256: a product list walks the folder tree below its root and reads
  // each product file; get resolves the file's people, assets, sub-products
  // and parent; create checks the file, then writes the folder and the file.
  product_list: 4,
  product_get: 2,
  product_create: 3,
  // DG-258: one transaction reads the product set, the bound entries and up
  // to three candidate pages; the first page adds three bounded count scans.
  product_uses: 4,
  // DG-257: an edit reads the head, saves (the §3 checks read the named
  // assets and sub-products) and resolves the product again, as project_set.
  product_set_default: 3,
  product_people_set: 3,
  product_children_set: 3,
  product_gallery_set: 3,
  // DG-314: one product file edit each, like the DG-257 edits.
  product_attributes_set: 3,
  product_catalog_set: 3,
  // DG-262: apply and follow are one transaction each; a decision re-reads
  // and saves (an approval up to three attempts); Add release may create
  // the releases document and name it before it saves the release.
  project_apply: 2,
  project_application_decide: 4,
  project_follow: 2,
  project_release_add: 5,
  // DG-211: comment tools. A list is two reads; a reply that resolves is two
  // write transactions.
  comment_list: 2,
  comment_create: 2,
  comment_reply: 3,
  comment_resolve: 2,
  comment_reattach: 2,
  // DG-313: authorize, an idempotency read, two write transactions (the
  // image object, then the asset) and, for a url, one bounded download.
  image_create: 5,
  // DG-315: the publication read, the copy transaction and the copy's read.
  document_copy: 3,
  // DG-343: the submit, then the submitted document's etag read.
  proposal_submit: 2,
  // DG-165: a block list or read authorizes, then reads the document's head
  // or publication and its blocks; a put with blockId may run two write
  // transactions (the definition, then the title).
  document_block_list: 2,
  document_block_get: 2,
  document_block_put: 3,
  // DG-388 milestone 5: file_import validates, authorizes and stores the job in one
  // transaction (the import itself runs after the answer); file_import_status reads the job
  // and, when its lease ended, writes it interrupted.
  file_import: 3,
  file_import_status: 2,
});

/**
 * DG-343: workspace_tree and personal_get read, but their first call creates
 * the person's Personal area, so they are not marked read-only. Repeating
 * them creates nothing more (idempotent), and they stay reads for the call
 * budget and the read-only session.
 */
const CREATES_PERSONAL_AREA = Object.freeze({
  readOnlyHint: false,
  idempotentHint: true,
});

/**
 * DG-343: the tools whose `etag` is the etag of the document `documentId`
 * (diagram_read, document_read) or of the folder `folderId` (folder_get), so
 * a precondition-failed answer can carry the current one. Another tool's etag
 * (a proposal's, a person's, a block's, an item's sharing) is not listed.
 */
export const DOCUMENT_ETAG_TOOLS = Object.freeze([
  "diagram_write",
  "diagram_rename",
  "diagram_trash",
  "history_restore",
  "compose_set",
  "compose_add_nodes",
  "compose_add_flows",
  "component_link",
  "document_write",
  // project_get and product_get answer the project or product document's
  // own etag (project-services.mjs etagOf, kind document), so these too.
  "project_set",
  "project_stage_set",
  "product_set_default",
  "product_people_set",
  "product_children_set",
  "product_gallery_set",
  "product_attributes_set",
  "product_catalog_set",
]);
export const FOLDER_ETAG_TOOLS = Object.freeze([
  "folder_rename",
  "folder_delete",
  "folder_access_set",
]);

/** `entry` with its `currentEtag` reader (DOCUMENT_ETAG_TOOLS, FOLDER_ETAG_TOOLS). */
function withCurrentEtag(entry, reads) {
  if (entry.currentEtag) return entry;
  if (DOCUMENT_ETAG_TOOLS.includes(entry.name) && reads?.getDocument)
    return {
      ...entry,
      currentEtag: async ({ actor, args }) =>
        (await reads.getDocument({ actor, documentId: args.documentId })).etag,
    };
  if (FOLDER_ETAG_TOOLS.includes(entry.name) && reads?.getFolder)
    return {
      ...entry,
      currentEtag: async ({ actor, args }) =>
        (await reads.getFolder({ actor, folderId: args.folderId })).etag,
    };
  return entry;
}

/** JSON-RPC envelope allowance on top of an HTTP route's body limit. */
export const ENVELOPE_BYTES = 16 * 1024;
/** Limit of a tool whose HTTP twin has no body (IDs, a cursor, filters). */
export const READ_BODY_BYTES = 16 * 1024;
const withEnvelope = (bytes) => bytes + ENVELOPE_BYTES;

const hints = (kind) =>
  ({
    read: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    write: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    destructive: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
  })[kind];

/**
 * DG-343: the arguments that pin the state a write changes. A write that
 * requires one is idempotent in effect: a repeat with the same arguments
 * finds the state moved (precondition-failed or conflict) or, when the first
 * call saved nothing, changes nothing either.
 */
export const PINNING_ARGUMENTS = Object.freeze([
  "etag",
  "expectedRevisionId",
  "expectedRevision",
]);

/**
 * A tool's annotations: its kind's hints; a write that requires a pinning
 * argument (PINNING_ARGUMENTS) or declares `idempotent` is idempotent;
 * `annotations` (DG-343) corrects a hint the kind gets wrong, for example a
 * read that creates the Personal area on first use.
 */
function annotationsOf({ title, kind, required, idempotent, annotations }) {
  const own = hints(kind);
  const pinned =
    kind !== "read" &&
    (idempotent === true ||
      required.some((name) => PINNING_ARGUMENTS.includes(name)));
  return {
    title,
    ...own,
    ...(pinned ? { idempotentHint: true } : {}),
    ...annotations,
  };
}

function tool({
  name,
  title,
  description,
  properties = {},
  required = [],
  kind = "read",
  mapError = kind === "read" ? domainError : writeError,
  maxBodyBytes = READ_BODY_BYTES,
  idempotent,
  annotations,
  run,
  whenNot,
  example,
  errors,
  result,
  operation,
  arguments: argumentsText,
  ...rest
}) {
  // DG-333: the tool's reference lives here, next to its code; the served
  // description ends with it (tool-reference.mjs withReference).
  const reference = {
    whenNot,
    example,
    errors,
    result,
    operation,
    ...(argumentsText ? { arguments: argumentsText } : {}),
  };
  return {
    name,
    title,
    description:
      whenNot && example && errors
        ? withReference(description, reference)
        : description,
    reference,
    inputSchema: inputObject(properties, required),
    annotations: annotationsOf({
      title,
      kind,
      required,
      idempotent,
      annotations,
    }),
    write: kind !== "read",
    // DG-334: the tool's group (groups.mjs); a definition may name its own.
    group: groupOf(name),
    mapError,
    maxBodyBytes,
    cost: Object.hasOwn(TOOL_COSTS, name) ? TOOL_COSTS[name] : 1,
    run,
    ...rest,
  };
}

/** One public page through the routes' cursor pagination. */
const pageOf = (adapter, actor, purpose, filters, args, list) =>
  paginate({
    actor,
    reads: adapter,
    purpose,
    filters,
    query: { cursor: args.cursor, limit: args.limit },
    list,
  });

const SELECTIONS =
  'Exact sources of the references the YAML uses: {kind:"diagram", reference:"ws/...", source:{type:"revision", documentId, revisionId} or {type:"publication", publicationId}}, or {kind:"catalog", reference:"catalog/...", sources:[]} for a built-in catalog part.';

const OWNERS =
  'Accountable owners, each {type:"user", tenantId, objectId} (directory identities).';

/** Discovery metadata is bounded; raw documentation and images stay in the catalog service. */
function catalogSummary(entry) {
  const result = { reference: `catalog/${entry.name}` };
  let metadataTruncated = false;
  for (const key of [
    "name",
    "label",
    "vendor",
    "slug",
    "kind",
    "icon",
    "capability",
    "layoutRole",
  ]) {
    if (typeof entry[key] !== "string") continue;
    result[key] = entry[key].slice(0, 512);
    metadataTruncated ||= entry[key].length > 512;
  }
  for (const key of ["usableIn", "aliases", "tags"]) {
    if (!Array.isArray(entry[key])) continue;
    result[key] = entry[key]
      .slice(0, 32)
      .map((value) => String(value).slice(0, 256));
    metadataTruncated ||=
      entry[key].length > 32 ||
      entry[key].some((value) => String(value).length > 256);
  }
  for (const key of ["curated", "generic"])
    if (typeof entry[key] === "boolean") result[key] = entry[key];
  if (typeof entry.description === "string") {
    result.description = entry.description.slice(0, 2000);
    metadataTruncated ||= entry.description.length > 2000;
  }
  return { ...result, metadataTruncated };
}

/** A move-preview failure, mapped like POST .../move-preview. */
class PreviewFailure extends Error {
  constructor(cause) {
    super("Move preview failed.", { cause });
    this.name = "PreviewFailure";
  }
}

/** A Revision without its YAML (command echoes; the caller has the text). */
const withoutYaml = ({ yaml: _yaml, ...revision }) => revision;
/** History item: metadata only, diagnostics reduced to their count. */
const historyItem = ({ yaml: _yaml, diagnostics, ...revision }) => ({
  ...revision,
  diagnosticCount: Array.isArray(diagnostics) ? diagnostics.length : 0,
});
/** Copies only the named arguments that are present (explicit null kept). */
const present = (args, names) =>
  Object.fromEntries(
    names
      .filter((key) => Object.hasOwn(args, key))
      .map((key) => [key, args[key]]),
  );
/** The same grant principal: type, tenant and directory object. */
const samePrincipal = (a, b) =>
  a.type === b.type && a.tenantId === b.tenantId && a.objectId === b.objectId;
const storeCode = (error) =>
  error?.name === "StoreError" ? error.code : undefined;
/** A best-effort read for advice: any failure is `undefined`. */
async function quietly(read) {
  try {
    return await read();
  } catch {
    return undefined;
  }
}

// Diagnostics shown by spec_validate and attached to a rejected save.
export const SPEC_DIAGNOSTICS = 50;
export const ERROR_DIAGNOSTICS = 20;

/** Offsets where each line of `text` starts (one pass). */
function lineStarts(text) {
  const starts = [0];
  for (let index = text.indexOf("\n"); index >= 0;) {
    starts.push(index + 1);
    index = text.indexOf("\n", index + 1);
  }
  return starts;
}

/** The static meanings of the codes among `diagnostics` (dialect-guide.mjs). */
function meaningsOf(diagnostics) {
  const meanings = {};
  for (const { code } of diagnostics)
    if (typeof code === "string" && Object.hasOwn(DIAGNOSTIC_MEANINGS, code))
      meanings[code] = DIAGNOSTIC_MEANINGS[code];
  return meanings;
}

/**
 * A bounded view of a contract `Validation`: at most `max` diagnostics, each
 * with the 1-based line and column of its range start in `yaml` (ranges are
 * offsets into the submitted text; none without `yaml`), and `meanings` of
 * their codes.
 */
function validationSummary({ valid, diagnostics }, yaml, max) {
  let starts;
  const position = (offset) => {
    if (
      typeof yaml !== "string" ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      offset > yaml.length
    )
      return {};
    starts ??= lineStarts(yaml);
    let low = 0,
      high = starts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (starts[middle] <= offset) low = middle;
      else high = middle - 1;
    }
    return { line: low + 1, column: offset - starts[low] + 1 };
  };
  const shown = diagnostics.slice(0, max);
  return {
    valid,
    diagnosticCount: diagnostics.length,
    diagnostics: shown.map((diagnostic) => ({
      ...diagnostic,
      ...(diagnostic.range ? position(diagnostic.range[0]) : {}),
    })),
    meanings: meaningsOf(shown),
  };
}

const publicationText = (id) => (id === null ? "null" : id);

// workspace_tree bounds: pages of 100 per listing, and a time budget well
// inside the server's 15-second socket timeout.
export const TREE_PAGES = 10;
export const TREE_PAGE_SIZE = 100;
export const TREE_BUDGET_MS = 8000;

// The Public sections that take proposals of new documents (DG-128), with
// the kinds each one takes (its asset kinds' proposalSlots), as the
// browser's Publish to Public offers them; every folder below a section
// takes the same kinds. DG-144/145: documents and Image assets go where a
// diagram goes; DG-221: a story too, a story template only into
// Public/Templates. DG-298 (owner decision 2026-11-01): Assets, Templates
// and Examples take every ordinary kind, components included, in any
// structure their curators like; the former Diagrams, Documents and
// Components sections are ordinary folders below Assets.
// DG-533: a whiteboard too, as the browser's Publish to Public offers it;
// DG-554: and a chart. A table follows with its publishing (DG-588).
const DOCUMENT_LIKE = [
  "diagram",
  DOCUMENT_KIND,
  IMAGE_KIND,
  STORY_KIND,
  "whiteboard",
  "chart",
  // DG-587: a table template is a workbook, suggested for Public › Templates.
  "workbook",
];
const OPEN_KINDS = [...DOCUMENT_LIKE, "component"];
/** What a refused proposal_submit names: the kind's text and its write tool (else diagram_write). */
const SAVED_WITH = new Map([
  [DOCUMENT_KIND, ["Markdown", "document_write"]],
  [STORY_KIND, ["story", "story (verb write)"]],
  ["whiteboard", ["whiteboard", "whiteboard (verb write)"]],
  ["chart", ["chart", "chart (verb write)"]],
  ["workbook", ["workbook", "workbook (verbs set and set-list)"]],
]);
export const PROPOSAL_KINDS = Object.freeze({
  "public-assets": OPEN_KINDS,
  "public-templates": OPEN_KINDS,
  // DG-323: a story design is proposed into Design › Story designs. No Design folder is in
  // `workspace_tree` yet, so no folder is marked with this list (managed-mcp.md).
  "design-stories": [STORY_TEMPLATE_KIND],
  // DG-327: a new theme (New theme, an unlinked Personal draft) is proposed into Design › Themes,
  // through the same review service; likewise no folder is marked with it yet.
  // DG-547: a theme package's draft changes its package there; it is never proposed into a folder.
  "design-themes": ["theme", "design-package"],
  // Independent document designs use their own Design section for first publication.
  "design-documents": ["document-design"],
  "public-examples": OPEN_KINDS,
  // DG-299: the Catalog area, its root and every folder below it (the
  // folder's owners decide); the Catalog is its own area beside Public.
  "catalog-root": ["catalog-entry"],
  // DG-260 (RS-23 contract §9): Public/Projects itself, never a folder
  // below it. A project arrives there as its whole folder (folder_publish
  // with destinationFolderId Public/Projects, or project_create by an
  // administrator); proposal_submit refuses a lone project file, which needs
  // a project folder of its own.
  "public-projects": ["project"],
  "public-products": ["product"],
});

/**
 * DG-117: how long `diagram_write` waits for its layout summary after the
 * save committed. Past it the field is absent; the save is never affected.
 * It bounds only the wait, not the work: the report is not cancelled, and
 * ELK runs synchronously on the main thread. LAYOUT_SUMMARY_LIMIT and
 * LAYOUT_SUMMARY_MAX_BYTES are what bound the CPU a save can cause.
 */
export const LAYOUT_SUMMARY_BUDGET_MS = 1000;
/**
 * DG-117 (owner decision): `diagram_write` keeps its rate weight of 2, so it
 * summarises only small diagrams: at most 40 compiled nodes, zones and flows
 * (the count layout_report caps, for both kinds; a third of the architecture
 * report cap). The service refuses a larger diagram right after inspection,
 * before any layout runs; layout_report (weight 4) keeps the full limits.
 */
export const LAYOUT_SUMMARY_LIMIT = 40;
/**
 * Saved YAML above this many UTF-8 bytes gets no summary and no report call.
 * The densest corpus diagram carries 378 bytes per counted element (the
 * commented customer landscape template of the organization's starters, 29 elements in 10,975
 * bytes); 16 KiB is 40 elements at about 410 bytes each, so every corpus
 * diagram of at most 40 elements fits. A smaller text can still compile to
 * more (references expand): LAYOUT_SUMMARY_LIMIT is the real bound.
 */
export const LAYOUT_SUMMARY_MAX_BYTES = 16 * 1024;
/** Diagram kinds with a layout report (the engine's LAYOUT_REPORT_KINDS). */
const LAYOUT_KINDS = new Set(["architecture", "marketecture"]);
/** Recovery advice per LayoutReportError reason (its message says why). */
const LAYOUT_REFUSALS = Object.freeze({
  "unsupported-kind":
    "Layout reports cover architecture and marketecture diagrams only; use spec_validate for other kinds.",
  "too-large":
    "Report on a smaller diagram, for example one zone or a component diagram it references.",
});
/** The same advice for a refused diagram_render. */
const SKETCH_REFUSALS = Object.freeze({
  "unsupported-kind":
    "Layout sketches cover architecture and marketecture diagrams only; open the diagram in a browser to see other kinds.",
  "too-large":
    "Sketch a smaller diagram, for example one zone or a component diagram it references.",
});
/** A root `kind:` line; absent, a diagram is an architecture diagram. */
const ROOT_KIND = /^kind:[ \t]*["']?([A-Za-z][\w-]*)/m;

/**
 * DG-122 B: the YAML a write stores and what the conversion changed. `flow`
 * is the optional `{fromDirection(yaml)}` adapter (the content engine's
 * `flowFromDirectionText`); without it, or when nothing converts, the YAML
 * is stored exactly as sent. `converted` lists each zone whose nested
 * `direction` became `flow`, and is absent when none did. `head` is the saved
 * text this write replaces, or a function that reads it (see stepIdsOnSave).
 */
async function flowOnSave(flow, yaml, head) {
  const flowed = await convertFlow(flow, yaml);
  const ids = await stepIdsOnSave(flow, flowed.yaml, head);
  return {
    ...flowed,
    yaml: ids.yaml,
    ...(ids.stepIds > 0 ? { stepIds: ids.stepIds } : {}),
  };
}

async function convertFlow(flow, yaml) {
  if (!flow || typeof yaml !== "string" || !yaml.includes("direction"))
    return { yaml };
  const result = await flow.fromDirection(yaml);
  if (result?.changed !== true || typeof result.text !== "string")
    return { yaml };
  return {
    yaml: result.text,
    converted: result.changes.map(({ id, direction, flow: to }) => ({
      zone: id,
      direction,
      flow: to,
    })),
  };
}

/** One sentence each write tool's description carries (DG-122 B). */
const FLOW_ON_SAVE =
  " A nested zone direction (LR or TB) is saved as the relative flow key (along or across) when that draws the same, and the result's converted lists those zones.";
/** DG-137 D6a: the sentence of every tool that saves diagram or component YAML. */
const STEP_IDS_ON_SAVE =
  " Story steps without an id get one on save, and the result's stepIds counts them.";

/** DG-593: how many pages of a table's Used in the Trash question reads. */
const TRASH_CHART_PAGES = 10;
const TRASH_HINT =
  "Tell your person what this says, and only after their yes send the same call with confirm: true.";

/**
 * DG-593: what `diagram_trash` asks before a table goes to the Trash, from the
 * table's own Used in: `{message, charts, unreadableCount, more}`, or null
 * when there is nothing to ask. Null too for a caller who may not move it
 * there (no `unreadableCount`), whom the delete then refuses.
 */
export async function trashQuestion({ reads, usedIn, actor, documentId }) {
  let kind;
  try {
    ({
      value: { kind },
    } = await reads.getDocument({ actor, documentId }));
  } catch (error) {
    if (error?.code === "not-found") return null;
    throw error;
  }
  if (kind !== "table") return null;
  const unchecked = {
    message:
      "Atlas could not check which charts use this table. Nothing was moved.",
  };
  if (typeof usedIn?.usedIn !== "function") return unchecked;
  const charts = [];
  let unreadableCount = 0,
    position = null;
  try {
    for (let page = 0; page < TRASH_CHART_PAGES; page++) {
      const read = await usedIn.usedIn({
        actor,
        documentId,
        position,
        limit: 100,
      });
      if (read.unreadableCount === undefined) return null;
      unreadableCount += read.unreadableCount;
      for (const item of read.items)
        if (item.kind === "chart")
          charts.push({ documentId: item.documentId, title: item.title });
      position = read.exhausted ? null : read.nextPosition;
      if (position === null) break;
    }
  } catch (error) {
    if (!["unavailable", "capacity-exceeded"].includes(error?.code))
      throw error;
    // Only the service's own word that this person may trash it asks; any
    // other failure stays the failure it is.
    if (error.mayTrash === true) return unchecked;
    if (error.mayTrash === false) return null;
    throw error;
  }
  const more = position !== null;
  if (!charts.length && !unreadableCount) return more ? unchecked : null;
  return {
    message:
      "Charts that read this table will show no rows while it is in the Trash. Nothing was moved.",
    charts: charts.slice(0, 100),
    unreadableCount,
    more: more || charts.length > 100,
  };
}

/**
 * Builds the tool list. `admin`, `sessions`, `validation`, `catalog`,
 * `components` and `layout` are optional: without them the administration
 * tools, `session_get`, `spec_validate`, `spec_compile` and `compose_*` (with
 * the diagnostics of a rejected save), the catalog tools, the `component_*`
 * tools (which also need `catalog`) and `layout_report` and `diagram_render` (with the
 * `diagram_write` layout summary and guide's Layout section) are not
 * offered. `flow` (optional, DG-122 B) converts a nested zone `direction`
 * into `flow` in the YAML diagram_create and diagram_write store.
 * `appOrigin` (optional, the configured public origin of the web app) adds
 * the document's viewUrl and canvasUrl to diagram_create, diagram_read and
 * diagram_write results and appBaseUrl to session_get. `references`
 * (optional, DG-144) adds the Markdown document tools (document-tools.mjs).
 * `folderPublications` (optional, DG-181) adds the folder_publish* tools.
 * `images` (optional, DG-313: the image asset adapter) adds image_create
 * with its `addImage`; its `promoteImage` backs the media facade's verb
 * promote (DG-335 E3). `copies` (optional, DG-315: routes/copies.mjs copyAdapter)
 * adds document_copy and lets a write to a Public document without editLive
 * save into the person's Personal copy (public-edit.mjs); without it such a
 * write is refused. `tags` (tagsAdapter, DG-319) adds tags_get, tags_set and
 * tags_suggest. `blocks` (routes/blocks.mjs blockAdapter, DG-165) adds the
 * document_block_* tools (block-tools.mjs). `fileImports` (file-import-services.mjs with
 * `start` and `status`, DG-388 milestone 5) adds file_import and file_import_status
 * (file-import-tools.mjs). `locks` (locksAdapter) and
 * `inbox` (routes/inbox.mjs mcpInboxAdapter) add the DG-335 lock and inbox
 * facades (collaboration-tools.mjs). `historyTimeline` (routes/history.mjs
 * historyTimelineAdapter, DG-212) adds the DG-335 history facade
 * (history-tools.mjs). `media` (routes/media.mjs mediaAdapter, DG-157) adds
 * the DG-335 media facade (media-tools.mjs), whose uploads by url use
 * `imageFetch` (image-fetch.mjs fetchImage, the downloader image_create's
 * service uses). The comment adapter's `people` with the write adapter's
 * `searchPrincipals` add the DG-335 people facade (people-tools.mjs).
 * `design` (`{impact, packageBump, uploadArtwork}`, and since DG-552 optionally
 * `draftPreview` and `setSamples`, and since DG-549 optionally `uploadFont` and
 * `knownFonts`, the theme font adapter's `upload` and `known`: the presentation contract
 * service's `designImpact` and `packageBump` and the theme artwork adapter's
 * `upload`) with the personal
 * adapter's `designArea` and the copy adapter's `createDesignDraft` add the
 * DG-335 design facade (design-area-tools.mjs). `activity` (routes/stats.mjs
 * statsAdapter), `viewStats` (routes/views.mjs viewsAdapter), `usedIn`
 * (routes/used-in.mjs usedInAdapter) and `readerMarks` (routes/reader-marks.mjs
 * mcpReaderMarksAdapter) add the DG-335 activity facade, `deletions` the trash
 * facade (activity-trash-tools.mjs).
 */
export function createManagedTools({
  reads,
  writes,
  history,
  deletions,
  personal,
  proposals,
  moves,
  folderPublications,
  admin,
  homeFeatured,
  sessions,
  skills,
  illustrationBuild = typeof sessions?.read === "function"
    ? createIllustrationBuildServices({
        authorize: ({ actor }) => sessions.read(actor),
      })
    : null,
  validation,
  catalog,
  layout,
  flow,
  components,
  references,
  views,
  comments,
  locks,
  inbox,
  activity,
  viewStats,
  usedIn,
  readerMarks,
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
  tags,
  blocks,
  whiteboards,
  // DG-543: where a retired (merged) whiteboard went, for the whiteboard read.
  whiteboardMerges,
  charts,
  // DG-343: diagram_render's picture (diagram-render-images.mjs).
  diagrams,
  // DG-584: the table row services (table-row-services.mjs).
  tableRows,
  // DG-594: the table history services (table-history.mjs).
  tableHistory,
  // DG-589: the live table services (table-live-services.mjs).
  tableLive,
  // DG-591: the download services (table-downloads.mjs): plans and the switch.
  tableDownloads,
  // DG-542: the whiteboard's verbs render and export.
  whiteboardExports,
  fileImports,
  tableImports,
  importCheck,
  toolGroups,
  appOrigin,
  clock = Date.now,
}) {
  const ids = {
    document: uuid("Document ID."),
    folder: uuid("Folder ID."),
    revision: uuid("Revision ID."),
    proposal: uuid("Proposal ID."),
    publication: uuid("Publication ID."),
    subject: uuid("Atlas subject ID of the person (AdminUser.id)."),
  };
  const documentEtag = etag(
    "The document's etag from your latest read, exactly as returned (quotes included).",
  );
  // DG-136 step 5 and DG-144 (owner decision 2026-10-16): the tools that
  // still refuse a Markdown document (kind "doc") name the one to use.
  const guard = documentGuard({ reads, proposals });
  const validateFirst = validation
    ? " Check new YAML with spec_validate first; a rejected diagram lists its validation diagnostics."
    : "";
  const layoutAfterSave = layout
    ? `; for an architecture or marketecture diagram of at most ${LAYOUT_SUMMARY_LIMIT} nodes, zones and flows usually also layout: {summary, advisories}, the saved revision's one-line layout summary and advisory count (absent for larger diagrams or when not computed quickly; layout_report gives the whole report)`
    : "";
  const dryRunProperty = {
    type: "boolean",
    description: `true: run the whole save (validation, catalog pins, permissions, the store's checks) and write nothing. Returns {dryRun: true, valid, diagnosticCount, diagnostics, meanings} for the content it would have saved (at most ${SPEC_DIAGNOSTICS} diagnostics), or exactly the error the save would return. Default false.`,
  };
  /** A dry run's answer: the content it would have saved, positioned in the text it would store (the text with any story step ids added). */
  const dryRunResult = (result, yaml, converted, stepIds) => ({
    dryRun: true,
    ...validationSummary(result, yaml, SPEC_DIAGNOSTICS),
    ...(converted ? { converted } : {}),
    ...(stepIds ? { stepIds } : {}),
  });
  /**
   * Where the document opens in the Atlas web app (nothing without the
   * configured origin): the editor and its read-only drawing. The app has
   * no address for one revision, so both show the head.
   */
  const addresses = (documentId, kind) =>
    appOrigin
      ? {
          viewUrl: `${appOrigin}/#m/doc/${documentId}`,
          // A Markdown document (DG-136) has no drawing.
          ...(kind === DOCUMENT_KIND
            ? {}
            : { canvasUrl: `${appOrigin}/#m/doc/${documentId}&canvas=only` }),
        }
      : {};
  const addressesReturned = appOrigin
    ? " Also returns viewUrl (the document in the Atlas web app) and canvasUrl (its read-only drawing: open it in a browser to see the saved picture)."
    : "";

  /**
   * DG-591: `{downloadAllowed}` of an item's own download switch, `{}` where
   * it has none: a kind without one (not-found), or an item that belongs to
   * another, whose switch counts (no etag). `sharingEtag` is the grants' tag,
   * the same version: another one means a change between the two reads.
   */
  async function ownDownloadSwitch(actor, documentId, sharingEtag) {
    if (typeof tableDownloads?.setting !== "function") return {};
    let read;
    try {
      read = await tableDownloads.setting({ actor, documentId });
    } catch (error) {
      if (error?.name === "StoreError" && error.code === "not-found") return {};
      throw tableDownloadError(error);
    }
    if (!read.etag) return {};
    if (read.etag !== sharingEtag) throw conflict();
    return { downloadAllowed: read.value.downloadAllowed };
  }

  /**
   * After a service refused YAML as invalid (`invalid-content`): the
   * diagnostics of the same text from the validation service, as the same
   * person, so a model can correct it. Best effort and advice only: the
   * tool error keeps the route's code, and any failure here adds nothing.
   */
  async function diagnosis(actor, input, note) {
    if (!validation) return {};
    try {
      const summary = validationSummary(
        await validation.validate({ actor, input }),
        input.yaml,
        ERROR_DIAGNOSTICS,
      );
      if (summary.valid !== false) return {};
      return {
        diagnosticCount: summary.diagnosticCount,
        diagnostics: summary.diagnostics,
        meanings: summary.meanings,
        ...(note ? { diagnosticsNote: note } : {}),
      };
    } catch {
      return {};
    }
  }

  /**
   * The diagnostics a refused save carries itself: a catalog reference the save could not
   * resolve or store names the reference, the catalog source and the reason; YAML past a
   * resource bound (DG-64, `yamlLimit`) names the bound. These are
   * exactly why that save failed, so they win over a fresh validation. `yaml` is the text
   * the service checked, for line and column. Undefined when the error carries none.
   */
  function carriedDiagnosis(error, yaml) {
    if (!Array.isArray(error?.diagnostics) || !error.diagnostics.length)
      return undefined;
    const summary = validationSummary(
      { valid: false, diagnostics: error.diagnostics },
      yaml,
      ERROR_DIAGNOSTICS,
    );
    return {
      diagnosticCount: summary.diagnosticCount,
      diagnostics: summary.diagnostics,
      meanings: summary.meanings,
      // DG-64: a refusal past a YAML resource bound (safe-yaml.mjs requireYamlBounds).
      hint:
        error.yamlLimit === true
          ? "The YAML is past a server limit (nesting, aliases, keys or token size); the diagnostic names the limit. Simplify the text and retry."
          : "A catalog reference cannot be saved as selected. Each diagnostic names the reference, the catalog source and what to change; fix that and retry.",
    };
  }

  /**
   * DG-117: `{summary, advisories}` of the layout report of a revision just
   * saved, or undefined. Advice only and strictly after the save committed:
   * skipped without a call for other kinds and for YAML above
   * LAYOUT_SUMMARY_MAX_BYTES; the service refuses more than
   * LAYOUT_SUMMARY_LIMIT elements before any layout and skips the label
   * growth layout. Absent too for invalid diagrams, any failure and anything
   * slower than LAYOUT_SUMMARY_BUDGET_MS (which bounds only the wait: the
   * report is not cancelled, its result is dropped). It never changes the
   * save's outcome.
   */
  async function layoutSummary(actor, documentId, revisionId, yaml) {
    if (!layout || typeof revisionId !== "string" || typeof yaml !== "string")
      return undefined;
    if (Buffer.byteLength(yaml, "utf8") > LAYOUT_SUMMARY_MAX_BYTES)
      return undefined;
    const kind = ROOT_KIND.exec(yaml)?.[1];
    if (kind !== undefined && !LAYOUT_KINDS.has(kind)) return undefined;
    let timer;
    const late = new Promise((resolve) => {
      timer = setTimeout(resolve, LAYOUT_SUMMARY_BUDGET_MS);
      timer.unref?.();
    });
    const work = Promise.resolve()
      .then(() =>
        layout.report({
          actor,
          input: {
            documentId,
            revisionId,
            limit: LAYOUT_SUMMARY_LIMIT,
            labelGrowth: false,
          },
        }),
      )
      .then(
        (result) => {
          const report = result?.valid === true ? result.report : undefined;
          if (typeof report?.summary !== "string") return undefined;
          return {
            summary: report.summary,
            advisories: Array.isArray(report.advisories)
              ? report.advisories.length
              : 0,
          };
        },
        () => undefined,
      );
    try {
      return await Promise.race([work, late]);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Why proposal_submit was refused, from what this person can read anyway
   * (diagram_read): the submitted revision's author and review base and the
   * target's current publication. Runs only after the service refused;
   * the service rule stays the only decision.
   */
  async function explainSubmission(actor, input, code) {
    const revision = await quietly(() =>
      reads.getRevision({
        actor,
        documentId: input.submittedDocumentId,
        revisionId: input.submittedRevisionId,
      }),
    );
    if (input.targetFolderId !== undefined)
      return explainFolderSubmission(actor, input, code, revision);
    const target = (
      await quietly(() =>
        reads.getDocument({ actor, documentId: input.targetDocumentId }),
      )
    )?.value;
    const known = (id) => id === null || typeof id === "string";
    const base = known(revision?.reviewBasePublicationId)
      ? revision.reviewBasePublicationId
      : undefined;
    const current = known(target?.publicationId)
      ? target.publicationId
      : undefined;
    // The kind's own write tool (DG-144), from the target this person just
    // read; DG-145: an Image asset is saved in Atlas, never through MCP.
    const image = target?.kind === IMAGE_KIND;
    // DG-547: a design, a theme package included, is saved with design.
    const [what, saveAgain] =
      SAVED_WITH.get(target?.kind) ??
      (Object.hasOwn(DESIGN_WRITE_KINDS, target?.kind ?? "")
        ? ["design", "design (verb write)"]
        : ["YAML", "diagram_write"]);
    const save = image
      ? "the Image asset yourself in Atlas (MCP does not write one)"
      : `the ${what} yourself with ${saveAgain}`;
    const issues = [];
    if (target && target.visibility !== "shared")
      issues.push(
        "targetDocumentId: only a shared document is published; a private copy proposes to its source document.",
      );
    if (typeof revision?.actorId === "string" && revision.actorId !== actor.id)
      issues.push(
        `submittedRevisionId: saved by someone else. Only a revision you saved can be proposed: save ${save} and propose that revision.`,
      );
    if (base !== undefined && base !== input.expectedPublicationId)
      issues.push(
        `expectedPublicationId: must equal the revision's reviewBasePublicationId, which is ${publicationText(base)}.`,
      );
    if (current !== undefined && current !== input.expectedPublicationId)
      issues.push(
        `expectedPublicationId: the document's current publicationId is ${publicationText(current)}.`,
      );
    if (base !== undefined && current !== undefined && base !== current)
      issues.push(
        image
          ? `submittedRevisionId: not based on the current publication. Save the Image asset again in Atlas (MCP does not write one), then propose the new revision with expectedPublicationId ${publicationText(current)}.`
          : `submittedRevisionId: not based on the current publication. Save it again with ${saveAgain} and reviewBasePublicationId ${publicationText(current)}, then propose the new revision with that expectedPublicationId.`,
      );
    return issues;
  }

  /**
   * Why a proposal into a Public folder (DG-128) was refused, from the
   * submitted document, its revision and the target folder as this person
   * reads them.
   */
  async function explainFolderSubmission(actor, input, code, revision) {
    const document = (
      await quietly(() =>
        reads.getDocument({ actor, documentId: input.submittedDocumentId }),
      )
    )?.value;
    // DG-144: the open proposal of a Markdown document, a story or a story
    // template is withdrawn by a person in Atlas; proposal_decide refuses it.
    if (code === "conflict")
      return [
        document?.kind === DOCUMENT_KIND || storyAsset(document?.kind)
          ? "targetFolderId: this document already has an open proposal into this folder. proposal_list (status submitted) finds it; a person withdraws it in Atlas before it is proposed again."
          : "targetFolderId: this document already has an open proposal into this folder. Find it with proposal_list (status submitted) and withdraw it with proposal_decide before proposing again.",
      ];
    const folder = (
      await quietly(() =>
        reads.getFolder({ actor, folderId: input.targetFolderId }),
      )
    )?.value;
    const issues = [];
    if (typeof revision?.actorId === "string" && revision.actorId !== actor.id)
      issues.push(
        "submittedRevisionId: saved by someone else. Only a revision you saved can be proposed.",
      );
    if (document) {
      if (document.ownerId !== actor.id || document.visibility !== "shared")
        issues.push(
          "submittedDocumentId: only your own shared document can be proposed into a Public folder.",
        );
      if (document.lineage !== null)
        issues.push(
          "submittedDocumentId: a private copy proposes to its source document with targetDocumentId.",
        );
      if (typeof document.publishedAs === "string")
        issues.push(
          `submittedDocumentId: already published into Public as document ${document.publishedAs}. Propose its changes with targetDocumentId ${document.publishedAs}.`,
        );
    }
    // The document and folder read fine and break no rule: the placement.
    if (document && folder && !issues.length)
      issues.push(
        document.kind === "catalog-entry"
          ? 'targetFolderId: a catalog entry goes into a folder of the Catalog area (workspace_tree area "catalog": the Catalog root or any folder below it).'
          : "targetFolderId: must be a folder of the Public area that takes this kind. workspace_tree marks those folders with proposalKinds.",
      );
    return issues;
  }

  /**
   * Why folder_create was refused, from the request itself and what this
   * person can read anyway: owners or grantees named by Atlas subject ID or
   * in another tenant, an owner granted another role, a folder-owner grant
   * outside owners, repeated principals, and owners omitted outside the
   * Personal tree. Runs only after the service refused; the service rule
   * stays the only decision.
   */
  async function explainFolderCreate(actor, input, code) {
    const owners = input.owners ?? [];
    const issues = [];
    if (input.owners === undefined && code === "invalid-input")
      issues.push(
        `owners: required outside your own Personal tree and for a top folder. To own the folder yourself, pass owners [{"type":"user","tenantId":"${actor.tenantId}","objectId":"${actor.objectId}"}] (your directory identity).`,
      );
    const named = [
      ...owners.map((p, i) => [`owners[${i}]`, p]),
      ...input.grants.map((g, i) => [`grants[${i}].principal`, g.principal]),
    ];
    for (const [field, p] of named) {
      if (p.tenantId !== actor.tenantId)
        issues.push(
          `${field}.tenantId: must be this Atlas tenant, ${actor.tenantId}.`,
        );
      if (
        p.type === "user" &&
        p.objectId === actor.id &&
        actor.id !== actor.objectId
      )
        issues.push(
          `${field}.objectId: that is your Atlas subject ID (as in ownerIds). People are named by directory objectId; yours is ${actor.objectId}.`,
        );
    }
    owners.forEach((owner, i) => {
      if (owners.findIndex((o) => o.objectId === owner.objectId) !== i)
        issues.push(`owners[${i}]: named twice.`);
      const role = input.grants.find(({ principal }) =>
        samePrincipal(principal, owner),
      )?.role;
      if (role !== undefined && role !== "folder-owner")
        issues.push(
          `owners[${i}]: also granted "${role}". An owner's only grant is "folder-owner"; remove the other one.`,
        );
    });
    input.grants.forEach(({ principal, role }, i) => {
      if (
        input.grants.findIndex((g) => samePrincipal(g.principal, principal)) !==
        i
      )
        issues.push(
          `grants[${i}]: names a principal granted earlier; give each one role.`,
        );
      if (
        principal.type === "user" &&
        role === "folder-owner" &&
        !owners.some((o) => samePrincipal(principal, o))
      )
        issues.push(
          `grants[${i}]: a user granted "folder-owner" must also be in owners.`,
        );
      if (principal.type === EVERYONE_SIGNED_IN && role !== "reader")
        issues.push(
          `grants[${i}]: everyone signed in to Atlas can only be granted "reader".`,
        );
    });
    if (code === "not-found" && !issues.length && input.parentId !== null) {
      const parent = await quietly(() =>
        reads.getFolder({ actor, folderId: input.parentId }),
      );
      if (parent?.value)
        issues.push(
          "parentId: you can read this folder, so either only its owners may create folders in it, or a named owner or grantee is not an eligible user or group of this directory. Check each objectId against folder_access_get.",
        );
    }
    return issues;
  }

  const personalArea = async (actor, args) => {
    let root;
    const children = await pageOf(
      personal,
      actor,
      "personal.children",
      {},
      args,
      async ({ position, limit }) => {
        const { root: current, ...page } = await personal.personal({
          actor,
          position,
          limit,
        });
        root = current;
        return page;
      },
    );
    return { root: root.value, etag: root.etag, children };
  };
  // DG-297: a create tool called without folderId files at the Personal top.
  const personalRootId = async (actor) =>
    (await personalArea(actor, { limit: 1 })).root.id;
  // The Public area (DG-126); null while no administrator has opened it.
  const publicArea = async (actor, args) => {
    let root;
    const children = await pageOf(
      personal,
      actor,
      "public.children",
      {},
      args,
      async ({ position, limit }) => {
        const { root: current, ...page } = await personal.public({
          actor,
          position,
          limit,
        });
        root = current;
        return page;
      },
    );
    return { root: root.value, etag: root.etag, children };
  };
  // DG-299: the Catalog area, read like Public; not-found while it does not
  // exist. A composition whose adapter lacks it has no Catalog area.
  const catalogAreaRead =
    typeof personal?.catalogArea === "function"
      ? async (actor, args) => {
          let root;
          const children = await pageOf(
            personal,
            actor,
            "catalog-area.children",
            {},
            args,
            async ({ position, limit }) => {
              const { root: current, ...page } = await personal.catalogArea({
                actor,
                position,
                limit,
              });
              root = current;
              return page;
            },
          );
          return { root: root.value, etag: root.etag, children };
        }
      : null;

  /**
   * Bounded listing walks for one call (TREE_PAGES pages each, TREE_BUDGET_MS in all);
   * `complete()` turns false once a walk stopped at its bounds.
   */
  function walker(actor) {
    const deadline = clock() + TREE_BUDGET_MS;
    let complete = true;
    const walk = async (adapter, purpose, filters, list) => {
      const items = [];
      let cursor;
      for (let page = 0; page < TREE_PAGES; page++) {
        const result = await pageOf(
          adapter,
          actor,
          purpose,
          filters,
          { cursor, limit: TREE_PAGE_SIZE },
          list,
        );
        items.push(...result.items);
        cursor = result.nextCursor;
        if (cursor === null) return items;
        if (clock() >= deadline) break;
      }
      complete = false;
      return items;
    };
    return { walk, complete: () => complete };
  }

  /**
   * Every document the person can work with, by id: their own and the shared ones they may
   * edit (access "author") or, as a reader of a colleague's shared Personal folder, only read
   * (access "viewer", owner decision 2026-10-24), then current publications they may only read
   * (access "reader").
   */
  async function visibleDocuments(actor, walk) {
    const documentsOf = (view) =>
      walk(
        reads,
        "documents.list",
        { view, folderId: null },
        ({ position, limit }) =>
          reads.listDocuments({ actor, view, folderId: null, position, limit }),
      );
    const mine = await documentsOf("mine");
    const drafts = await documentsOf("shared-drafts");
    const library = await walk(
      proposals,
      "library.list",
      {},
      ({ position, limit }) =>
        proposals.listLibrary({ actor, position, limit }),
    );
    const documents = new Map();
    for (const document of [...mine, ...drafts])
      if (!documents.has(document.id))
        documents.set(document.id, {
          id: document.id,
          folderId: document.folderId,
          title: document.title,
          kind: document.kind,
          visibility: document.visibility,
          headRevisionId: document.headRevisionId,
          publicationId: document.publicationId,
          access: document.canEdit === false ? "viewer" : "author",
          // DG-508: who else can open it, for whoever may change that.
          ...(document.sharing ? { sharing: document.sharing } : {}),
        });
    for (const item of library) {
      const known = documents.get(item.id);
      if (known) known.publicationNumber = item.publicationNumber;
      else
        documents.set(item.id, {
          id: item.id,
          folderId: item.folderId,
          title: item.title,
          kind: item.kind,
          visibility: "shared",
          publicationId: item.publicationId,
          publicationNumber: item.publicationNumber,
          access: "reader",
        });
    }
    return documents;
  }

  async function workspaceTree(actor) {
    const { walk, complete: walksComplete } = walker(actor);
    // First page of the Personal area: provisions it on first use.
    const area = await personalArea(actor, { limit: 1 });
    const rootId = area.root.id;
    // The Public root, when an administrator has provisioned the area.
    const publicRoot = await publicArea(actor, { limit: 1 })
      .then((a) => a.root)
      .catch((error) => {
        if (error?.code === "not-found") return null;
        throw error;
      });
    const publicRootId = publicRoot?.id ?? null;
    // DG-299: the Catalog root, a top-level area beside Public.
    const catalogRoot = catalogAreaRead
      ? await catalogAreaRead(actor, { limit: 1 })
          .then((a) => a.root)
          .catch((error) => {
            if (error?.code === "not-found") return null;
            throw error;
          })
      : null;
    const catalogRootId = catalogRoot?.id ?? null;
    const folders = await walk(
      reads,
      "folders.list",
      {},
      ({ position, limit }) => reads.listFolders({ actor, position, limit }),
    );
    const shared = await walk(
      personal,
      "shared.list",
      {},
      ({ position, limit }) => personal.listShared({ actor, position, limit }),
    );
    const documents = await visibleDocuments(actor, walk);
    const complete = walksComplete();

    const byId = new Map();
    for (const folder of [
      area.root,
      ...(publicRoot ? [publicRoot] : []),
      ...(catalogRoot ? [catalogRoot] : []),
      ...folders,
      ...shared,
    ]) {
      const known = byId.get(folder.id);
      if (known) {
        if (folder.ownerDisplay) known.owner = folder.ownerDisplay;
        if (folder.sharing && !known.sharing) known.sharing = folder.sharing;
        continue;
      }
      byId.set(folder.id, {
        id: folder.id,
        name: folder.name,
        parentId: folder.parentId,
        accessMode: folder.accessMode,
        ...(folder.ownerDisplay ? { owner: folder.ownerDisplay } : {}),
        ...(folder.slot ? { slot: folder.slot } : {}),
        // DG-260: a project folder carries its project's profile.
        ...(folder.profile ? { profile: folder.profile } : {}),
        // DG-508: who else can open it, for whoever may change that.
        ...(folder.sharing ? { sharing: folder.sharing } : {}),
        // DG-256 (RS-22 contract §11): a product folder is marked.
        ...(folder.product
          ? {
              product: {
                documentId: folder.product.documentId,
                name: folder.product.name,
                slug: folder.product.slug,
              },
            }
          : {}),
      });
    }
    // Area and display path from the visible parent chain. A parent that
    // was not loaded (bounded listing) leaves the area unknown.
    // A Public folder below a fixed folder that takes proposals (DG-128)
    // lists the kinds that may be proposed into it.
    for (const folder of byId.values()) {
      const names = [];
      const seen = new Set();
      let current = folder,
        below = null,
        area = "shared";
      for (;;) {
        names.unshift(current.name);
        seen.add(current.id);
        if (current.id === rootId) {
          area = "personal";
          names[0] = "Personal";
          break;
        }
        if (current.id === publicRootId) {
          area = "public";
          break;
        }
        if (current.id === catalogRootId) {
          area = "catalog";
          break;
        }
        if (current.parentId === null) break;
        const parent = byId.get(current.parentId);
        if (!parent || seen.has(parent.id)) {
          area = "unknown";
          break;
        }
        below = current;
        current = parent;
      }
      folder.area = area;
      folder.path = names.join("/");
      // DG-299: every folder of the Catalog area takes catalog entries.
      const kinds =
        area === "catalog"
          ? PROPOSAL_KINDS["catalog-root"]
          : area === "public" &&
            // DG-260: Public/Projects itself, never a folder below it.
            (below?.slot !== "public-projects" || below.id === folder.id) &&
            PROPOSAL_KINDS[below?.slot];
      if (kinds) folder.proposalKinds = [...kinds];
    }
    const paths = (folderId) => byId.get(folderId)?.path ?? "";
    return {
      personalRootId: rootId,
      publicRootId,
      catalogRootId,
      // GitHub #18: the interface's tree order, natural by path segment ("2" before "10").
      folders: [...byId.values()].sort((a, b) =>
        naturalPathCompare(a.path, b.path),
      ),
      documents: [...documents.values()].sort(
        (a, b) =>
          naturalPathCompare(paths(a.folderId), paths(b.folderId)) ||
          naturalCompare(a.title, b.title),
      ),
      complete,
      ...(complete
        ? {}
        : {
            note: "Listing stopped at its bounds. Continue with folder_list, document_list and library_list.",
          }),
    };
  }

  const tools = [];

  if (sessions)
    tools.push(
      tool({
        name: "session_get",
        whenNot: "listing documents or folders; use workspace_tree.",
        errors: ["invalid-request"],
        result: "Session v2 with `appBaseUrl?`",
        operation: "`getManagedSession`",
        example: {},
        title: "Who am I",
        description: `The Atlas session of the person this API key belongs to: display name, role and the actions they may take.${
          appOrigin
            ? " appBaseUrl is the address of the Atlas web app; diagram tools return each document's own URLs."
            : ""
        }`,
        run: async ({ actor }) => ({
          ...(await sessions.read(actor)),
          ...(appOrigin ? { appBaseUrl: `${appOrigin}/` } : {}),
        }),
      }),
    );

  tools.push(
    tool({
      name: "workspace_tree",
      whenNot: "one folder's contents; use folder_get or document_list.",
      errors: ["invalid-request", "read-budget"],
      result:
        "`{personalRootId, publicRootId, catalogRootId, folders, documents, complete}`",
      operation:
        "`getPersonalArea`, `getPublicArea`, `getCatalogArea`, `listFolders`, `listSharedFolders`, `listDocuments` (both views), `listLibrary`",
      example: {},
      title: "Workspace tree",
      description: `Everything this person can work with, as one tree. It shows their Personal area (no fixed folders: the person makes and nests their own; any kind may sit in any of them or at the top), the Public area (sections Products, Assets, Projects, Templates and Examples; Products holds only products, Projects only projects, the others any kind in any folders, Assets the former Diagrams, Documents and Components folders; administrators change it, a co-owner of an ordinary Public folder that folder and all below it), the Catalog area (top level, slot catalog-root, catalog files in folders of any depth; curated like Public) and everything shared with them (team folders, colleagues' shared folders); each folder with its path, area ("personal", "public", "catalog", "shared"), fixed slot and documents. Public and Catalog folders that take proposals of new documents (proposal_submit with targetFolderId) list the kinds they take in proposalKinds; Public/Projects lists project, but a project gets there only as its whole Personal folder (folder_publish, destinationFolderId Public/Projects), not proposal_submit. A project folder carries profile {kind: "project", documentId, name, slug, iconDocumentId, stage, type}: read it with project_get.${
        products
          ? " Public/Products (groups and product folders, nested) lists product; a product folder carries product {documentId, name, slug}: read it with product_get, its tree with product_list."
          : ""
      } access "author" documents open with diagram_read; "viewer" ones (a colleague's Personal folder shared with them to read) too, but cannot be changed; "reader" ones only in published form with published_read. kind "doc" is Markdown (document_read, document_write); "image" an Image asset, changed only in Atlas. Each listing stops after 1,000 items; when complete is false continue with folder_list, document_list and library_list.`,
      // DG-343: not read-only: the first call creates the Personal area.
      annotations: CREATES_PERSONAL_AREA,
      run: ({ actor }) => workspaceTree(actor),
    }),
    tool({
      name: "personal_get",
      whenNot: "the whole tree; use workspace_tree.",
      errors: ["invalid-request", "not-found", "forbidden"],
      result: "`{root, etag, children}`",
      operation: "`getPersonalArea`",
      example: {},
      title: "Personal area",
      description:
        "The person's own Personal area: its root folder with etag and one page of its subfolders (created on first use). List its documents with document_list and folderId. Items the person may share carry sharing {people, everyone, own, inherited, names?}: who else can open it (own: grants on the item itself; names: its first two people; groups unnamed).",
      properties: paging(),
      // DG-343: not read-only: the first call creates the Personal area.
      annotations: CREATES_PERSONAL_AREA,
      run: ({ actor, args }) => personalArea(actor, args),
    }),
    tool({
      name: "public_get",
      whenNot: "the whole tree; use workspace_tree.",
      errors: ["invalid-request", "not-found", "forbidden"],
      result: "`{root, etag, children}`",
      operation: "`getPublicArea`",
      example: {},
      title: "Public area",
      description:
        "The Public area everyone signed in can read: its root folder with etag and one page of its subfolders (the sections Products, Assets, Projects, Templates and Examples, plus any an administrator added; the Catalog is its own area, catalog_area_get). Assets, Templates and Examples take any kind in any folders (Assets holds the former Diagrams, Documents and Components folders); a product goes only below Products and a project only below Projects. Administrators change it, and the co-owners of an ordinary Public folder change that folder and everything below it; propose publishing into it with proposal_submit. not-found until an administrator has opened it.",
      properties: paging(),
      run: ({ actor, args }) => publicArea(actor, args),
    }),
    ...(catalogAreaRead
      ? [
          tool({
            name: "catalog_area_get",
            whenNot: "catalog entries themselves; use catalog_read or find.",
            errors: ["invalid-request", "not-found", "forbidden"],
            result: "`{root, etag, children}`",
            operation: "`getCatalogArea`",
            example: {},
            title: "Catalog area",
            description:
              "The Catalog area everyone signed in can read (DG-299, its own area beside Public): its root folder (slot catalog-root) with etag and one page of its subfolders. It holds the catalog files (kind catalog-entry) in folders of any depth; every folder in it takes catalog entries and nothing else. Administrators change it, and the co-owners of an ordinary Catalog folder change that folder and everything below it, including the catalog files in it; propose a new catalog file into any Catalog folder with proposal_submit and targetFolderId. not-found while it does not exist.",
            properties: paging(),
            run: ({ actor, args }) => catalogAreaRead(actor, args),
          }),
        ]
      : []),
    tool({
      name: "shared_list",
      whenNot: "single items shared on their own; use shared_documents.",
      errors: ["invalid-request", "not-found", "forbidden", "invalid-cursor"],
      result: "`FolderPage`",
      operation: "`listSharedFolders`",
      example: {},
      title: "Shared with me",
      description: `One page of the top folders shared with the person: team folders and colleagues' shared Personal folders (ownerDisplay names the colleague).${
        sharedArrangement
          ? ' Each carries sharedPlacement, where it sits in the person\'s own Shared with me: area "top", "everyone" (the Shared with everyone group) or "folder" with folderId (shared_folders); move it with shared_item_move.'
          : ""
      }`,
      properties: paging(),
      run: ({ actor, args }) =>
        pageOf(
          personal,
          actor,
          "shared.list",
          {},
          args,
          ({ position, limit }) =>
            personal.listShared({ actor, position, limit }),
        ),
    }),
    tool({
      name: "folder_list",
      whenNot: "one folder with its etag; use folder_get.",
      errors: ["invalid-request", "not-found", "forbidden", "invalid-cursor"],
      result: "`FolderPage`",
      operation: "`listFolders`",
      example: {},
      title: "List folders",
      description:
        "One page of every folder the person can read, at any depth. parentId gives the tree (null: a top folder, or a parent they cannot see). Items the person may share carry sharing {people, everyone, own, inherited, names?}: who else can open it (own: grants on the item itself; names: its first two people; groups unnamed). DG-611-c: each folder carries design {packageId, inherited}: the design system it follows (its own setting, else the nearest folder above; packageId null where you may not read that design system), or null.",
      properties: paging(),
      run: ({ actor, args }) =>
        pageOf(reads, actor, "folders.list", {}, args, ({ position, limit }) =>
          reads.listFolders({ actor, position, limit }),
        ),
    }),
    tool({
      name: "folder_get",
      whenNot: "the documents in a folder; use document_list.",
      errors: ["invalid-request", "not-found", "forbidden"],
      result: "`{folder, etag}`",
      operation: "`getFolder`",
      example: { folderId: "00000000-0000-4000-8000-000000000001" },
      title: "Get folder",
      description: "One folder with its etag.",
      properties: { folderId: ids.folder },
      required: ["folderId"],
      run: async ({ actor, args }) => {
        const { value, etag: tag } = await reads.getFolder({
          actor,
          folderId: args.folderId,
        });
        return { folder: value, etag: tag };
      },
    }),
    tool({
      name: "document_list",
      whenNot: "finding by words; use find.",
      errors: ["invalid-request", "not-found", "forbidden", "invalid-cursor"],
      result: "`DocumentPage`",
      operation: "`listDocuments`",
      example: { view: "mine" },
      title: "List documents",
      description:
        'One page of documents: view "mine" the person\'s private ones, "shared-drafts" shared ones they may edit; folderId: one folder, A to Z by title. kind "doc" is Markdown (document_read, document_write); "image" an Image asset, changed only in Atlas. Stories, documents and diagrams carry design {name, chosen}: their design system (name null if hidden; chosen: own, not the folder\'s).',
      properties: {
        view: {
          type: "string",
          enum: ["mine", "shared-drafts"],
          description: "Which documents to list.",
        },
        folderId: uuid("Only documents in this folder."),
        ...paging(),
      },
      required: ["view"],
      run: ({ actor, args }) => {
        const filters = { view: args.view, folderId: args.folderId ?? null };
        return pageOf(
          reads,
          actor,
          "documents.list",
          filters,
          args,
          ({ position, limit }) =>
            reads.listDocuments({ actor, ...filters, position, limit }),
        );
      },
    }),
    tool({
      name: "diagram_read",
      whenNot: "a Markdown document; use document_read.",
      errors: ["invalid-request", "not-found", "forbidden"],
      result:
        "`{document, etag, revision, viewUrl?, canvasUrl?}`, or `{revision}`",
      operation: "`getDocument`, `getRevision`",
      example: { documentId: "00000000-0000-4000-8000-000000000002" },
      title: "Read diagram",
      description: `Read a diagram. Without revisionId: the document (title, folder, kind, visibility, headRevisionId, publicationId), its etag and the head revision with its exact YAML; pass etag and revision.id (as expectedRevisionId) to diagram_write.${
        appOrigin
          ? " It also returns viewUrl and canvasUrl: the document in the Atlas web app and its read-only drawing."
          : ""
      } With revisionId: that revision only. A document of kind "doc" is Markdown: revision.yaml holds its text as in document_read${
        appOrigin ? " (viewUrl only, no canvasUrl)" : ""
      }; change it with document_write, never diagram_write. Kinds "doc", "theme", "document-design" and "design-package" add hint, naming their tools. Kinds "image", "story", "story-template", "project" (project_get) and "product" are refused, with that hint.`,
      properties: {
        documentId: ids.document,
        revisionId: uuid("A historical revision to read instead of the head."),
      },
      required: ["documentId"],
      run: async ({ actor, args }) => {
        const { documentId } = args;
        // DG-145: an Image asset's descriptor is no diagram; refused before
        // its revision is read (a hidden document reads not-found below), as
        // are a story's slides and a story template (DG-221, DG-287).
        if (args.revisionId !== undefined) {
          await guard.image(actor, documentId);
          return {
            revision: await reads.getRevision({
              actor,
              documentId,
              revisionId: args.revisionId,
            }),
          };
        }
        const { value, etag: tag } = await reads.getDocument({
          actor,
          documentId,
        });
        refuseImageKind(value.kind);
        refuseStoryKind(value.kind);
        refuseProjectKind(value.kind);
        refuseProductKind(value.kind);
        refuseWhiteboardKind(value.kind);
        refuseChartKind(value.kind);
        refuseFormKind(value.kind);
        const revision = await reads.getRevision({
          actor,
          documentId,
          revisionId: value.headRevisionId,
        });
        return {
          // DG-611 (milestone 6): the head's design and where it comes from.
          document: await withDesign(reads, actor, value),
          etag: tag,
          revision,
          ...addresses(documentId, value.kind),
          // DG-343: a kind other tools change names them.
          ...(Object.hasOwn(OTHER_TOOL_HINTS, value.kind)
            ? { hint: OTHER_TOOL_HINTS[value.kind] }
            : {}),
        };
      },
    }),
    tool({
      name: "diagram_create",
      whenNot: "a Markdown document; use document_create.",
      errors: [
        "invalid-request",
        "not-found",
        "forbidden",
        "validation-failed",
        "conflict",
        "session-read-only",
        "request-too-large",
      ],
      result:
        "`{document, etag, revisionId, idempotencyKey, viewUrl?, canvasUrl?, converted?}`",
      operation: "`createDocument`",
      example: {
        folderId: "00000000-0000-4000-8000-000000000001",
        title: "Plan",
        yaml: 'diagram: "1"\n',
        schemaVersion: "1",
      },
      title: "Create diagram",
      description: `Create a diagram in a folder the person may edit (their Personal area or a team folder); give exactly one of yaml (your own YAML, valid: guide verb write describes the dialect) or starter (a starter id from diagram_kinds for starterKind: the YAML of the starter diagram this Atlas ships).${validateFirst} schemaVersion: "1" or "2" (its diagram: key; "2" adds the root kind key). dependencySelections pins referenced diagrams and catalog entries (default none; a built-in catalog part is catalog/<vendor>/<part>). Returns the document, its etag and revisionId (diagram_write's etag and expectedRevisionId; no read needed).${addressesReturned}${flow ? FLOW_ON_SAVE + STEP_IDS_ON_SAVE : ""} kind "${DOCUMENT_KIND}": use document_create.`,
      kind: "write",
      maxBodyBytes: MCP_BODY_BYTES,
      properties: {
        folderId: uuid(
          "Folder to create it in; omitted, the top of your Personal area.",
        ),
        title: contractField("CreateDocument", "title", {
          branch: 1,
          description: "Document title.",
        }),
        kind: {
          type: "string",
          enum: [
            "diagram",
            "component",
            "catalog-entry",
            "table",
            DOCUMENT_KIND,
          ],
          description: `Default "diagram". "catalog-entry" also needs catalogSource; "table": table format, schemaVersion "1".`,
        },
        yaml: contractField("CreateDocument", "yaml", {
          branch: 1,
          description: `The whole YAML document, kept exactly${flow ? " except for a nested zone direction (below)" : ""}. Instead of starter.`,
        }),
        schemaVersion: contractField("CreateDocument", "schemaVersion", {
          branch: 1,
          description:
            'Dialect version declared by the YAML\'s diagram: key, e.g. "1". Required with yaml; with starter it is taken from the starter.',
        }),
        ...(validation?.starter && {
          starter: {
            type: "string",
            maxLength: 64,
            description:
              'A starter id for starterKind from diagram_kinds, e.g. "blank". Instead of yaml.',
          },
          starterKind: {
            type: "string",
            enum: DIAGRAM_KINDS,
            description:
              "The diagram kind whose starter to use. Default architecture. Only with starter; the document's kind stays the kind argument.",
          },
          model: {
            type: "object",
            description: `${capitalized(MODEL_IMPORT.model)} (a GetTablesAndKeys-shaped object), only with starterKind "erd" and starter "${MODEL_IMPORT.starter}" (mapped to an erd diagram). Treated as data.`,
          },
          appId: {
            type: "string",
            description: `Optional ${MODEL_IMPORT.app} id recorded in the diagram, only with starterKind "erd" and starter "${MODEL_IMPORT.starter}".`,
          },
        }),
        dependencySelections: contractField(
          "CreateDocument",
          "dependencySelections",
          { branch: 1, description: SELECTIONS },
        ),
        catalogSource: contractSchema(
          "CatalogSourceDescriptor",
          'Only for kind "catalog-entry".',
        ),
        dryRun: dryRunProperty,
        idempotencyKey: idempotencyKeyProperty(),
      },
      required: ["title"],
      errorExtra: (state) => ({
        ...(state.diagnosis ?? {}),
        ...keyExtra(state),
      }),
      run: async ({ actor, args, requestId, state }) => {
        // DG-136: before anything else runs (no starter, no content engine).
        if (args.kind === DOCUMENT_KIND)
          throw new DocumentReadOnlyError("document_create");
        const key = retryKey(args, state);
        let { yaml, schemaVersion } = args;
        if (args.starter !== undefined && yaml !== undefined)
          throw new ToolArgumentError([
            "Give either yaml or starter, not both: a starter is the YAML.",
          ]);
        if (args.starter === undefined && yaml === undefined)
          throw new ToolArgumentError([
            "Give yaml (your YAML) or starter (a starter id): diagram_create needs one of them.",
          ]);
        // The import starter is reserved for erd only (as local); any other kind's starter of that name is a file.
        const importing =
          args.starter === MODEL_IMPORT.starter && args.starterKind === "erd";
        if (
          (args.model !== undefined || args.appId !== undefined) &&
          !importing
        )
          throw new ToolArgumentError([
            `model and appId belong to starterKind "erd" with starter "${MODEL_IMPORT.starter}" only; with another kind, starter or yaml they are refused.`,
          ]);
        if (importing) {
          if (schemaVersion !== undefined)
            throw new ToolArgumentError([
              "schemaVersion comes from the starter; with starter it is refused.",
            ]);
          if (args.model === undefined || args.model === null)
            throw new ToolArgumentError([
              `starter "${MODEL_IMPORT.starter}" needs the model argument (${MODEL_IMPORT.model}).`,
            ]);
          if (typeof args.model !== "object" || Array.isArray(args.model))
            throw new ToolArgumentError([
              `model must be an object (${MODEL_IMPORT.model}).`,
            ]);
          if (args.appId !== undefined && typeof args.appId !== "string")
            throw new ToolArgumentError(["appId must be a string."]);
          try {
            yaml = erdFromTablesAndKeys(args.model, { appId: args.appId }).text;
            schemaVersion = "2";
          } catch (error) {
            // The mapper's own errors are positional and never carry model text.
            throw new ToolArgumentError([
              `${MODEL_IMPORT.failure}: ${error instanceof TablesAndKeysImportError ? error.message : "it could not be read"}. Nothing was written.`,
            ]);
          }
        } else if (args.starter === undefined) {
          if (args.starterKind !== undefined)
            throw new ToolArgumentError([
              "starterKind belongs to starter; with yaml it is refused.",
            ]);
          if (schemaVersion === undefined)
            throw new ToolArgumentError(["schemaVersion: required with yaml."]);
        } else {
          if (schemaVersion !== undefined)
            throw new ToolArgumentError([
              "schemaVersion comes from the starter; with starter it is refused.",
            ]);
          // Before any document service runs: an unknown starter writes nothing.
          try {
            ({ yaml, schemaVersion } = await validation.starter({
              kind: args.starterKind ?? "architecture",
              id: args.starter,
            }));
          } catch (error) {
            if (error instanceof StarterRefusal)
              throw new ToolArgumentError([error.message]);
            throw error;
          }
        }
        const kind = args.kind ?? "diagram";
        // Diagram and component YAML only; a catalog entry and a table
        // (DG-584) are not diagrams.
        const stored =
          kind === "catalog-entry" || kind === "table"
            ? { yaml }
            : await flowOnSave(flow, yaml);
        const input = {
          folderId: args.folderId ?? (await personalRootId(actor)),
          title: args.title,
          kind,
          yaml: stored.yaml,
          schemaVersion,
          dependencySelections: args.dependencySelections ?? [],
          ...present(args, ["catalogSource"]),
        };
        try {
          const created = await writes.createDocument({
            actor,
            input,
            requestId,
            ...(args.dryRun === true ? { dryRun: true } : {}),
            ...keyedOptions("diagram_create", args, key),
          });
          if (args.dryRun === true)
            return dryRunResult(
              created,
              stored.yaml,
              stored.converted,
              stored.stepIds,
            );
          const { value } = created;
          return {
            document: value,
            // DG-343: what the first diagram_write needs, without a read.
            ...createdPins(created),
            ...addresses(value.id),
            ...(stored.converted ? { converted: stored.converted } : {}),
            ...(stored.stepIds ? { stepIds: stored.stepIds } : {}),
            idempotencyKey: key,
          };
        } catch (error) {
          // A catalog refusal carries its own diagnostics. Otherwise the
          // validation service checks diagram documents only, on the text as
          // sent: its positions are the caller's (a conversion keeps the
          // issues, never adds one).
          if (storeCode(error) === "invalid-content")
            state.diagnosis =
              carriedDiagnosis(error, stored.yaml) ??
              (input.kind === "diagram"
                ? await diagnosis(actor, {
                    yaml,
                    schemaVersion: input.schemaVersion,
                    dependencySelections: input.dependencySelections,
                  })
                : undefined);
          throw error;
        }
      },
    }),
    tool({
      name: "diagram_write",
      whenNot: "a Markdown document; use document_write.",
      errors: [
        "invalid-request",
        "not-found",
        "forbidden",
        "precondition-failed",
        "conflict",
        "validation-failed",
        "session-read-only",
        "locked",
        "request-too-large",
      ],
      result:
        "`{revision, etag, idempotencyKey, viewUrl?, canvasUrl?, layout?, converted?}` (revision without YAML)",
      operation: "`saveRevision`",
      example: {
        documentId: "00000000-0000-4000-8000-000000000002",
        etag: '"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"',
        expectedRevisionId: "00000000-0000-4000-8000-000000000003",
        yaml: 'diagram: "1"\n',
        schemaVersion: "1",
      },
      title: "Save diagram",
      description: `Save a new revision of a diagram; every save stays in history. Needs the etag and head revision id (expectedRevisionId) of your latest diagram_read; after precondition-failed (stale etag) or conflict (stale expectedRevisionId), read again and merge. Shared documents must stay valid.${validateFirst} Omitted dependencySelections retains exact current pins and snapshots newly used known unregistered catalog references; an explicit list replaces all pins. Returns the revision (without YAML) and the new etag${layoutAfterSave}.${addressesReturned}${flow ? FLOW_ON_SAVE + STEP_IDS_ON_SAVE : ""} Kinds "doc" (Markdown) and "image" are refused.`,
      kind: "write",
      maxBodyBytes: MCP_BODY_BYTES,
      properties: {
        documentId: ids.document,
        etag: documentEtag,
        expectedRevisionId: contractField(
          "SaveRevision",
          "expectedRevisionId",
          {
            description: "The head revision id your change is based on.",
          },
        ),
        yaml: contractField("SaveRevision", "yaml", {
          description: `The whole YAML document, kept exactly${flow ? " except for a nested zone direction (below)" : ""}.`,
        }),
        schemaVersion: contractField("SaveRevision", "schemaVersion", {
          description:
            'Dialect version declared by the YAML\'s diagram: key, e.g. "1".',
        }),
        summary: contractField("SaveRevision", "summary", {
          description: "What changed, shown in history (default empty).",
        }),
        reviewBasePublicationId: contractField(
          "SaveRevision",
          "reviewBasePublicationId",
          {
            description:
              "The publication this revision is based on; proposal_submit accepts only a revision based on the document's current publication. Whenever you may propose this revision, set it to diagram_read's non-null document.publicationId (a private copy: its source document's current publicationId; an original with document.publishedAs: that Public document's, from published_read). Omitted, the previous revision's base is kept, stale once a newer publication exists. null only before a shared document's first publication.",
          },
        ),
        dependencySelections: contractField(
          "SaveRevision",
          "dependencySelections",
          { description: `${SELECTIONS} Omit to keep the current pins.` },
        ),
        assetIds: contractField("SaveRevision", "assetIds", {
          description: "Linked asset IDs; omit to keep the current ones.",
        }),
        dryRun: dryRunProperty,
        idempotencyKey: idempotencyKeyProperty(),
      },
      required: [
        "documentId",
        "etag",
        "expectedRevisionId",
        "yaml",
        "schemaVersion",
      ],
      errorExtra: (state) => ({
        ...(state.diagnosis ?? {}),
        ...keyExtra(state),
      }),
      run: async ({ actor, args, requestId, state }) => {
        const key = retryKey(args, state);
        // DG-136: a Markdown document is refused before the content engine
        // (flowOnSave) and the save run; document_write saves it.
        const kind = await guard.document(
          actor,
          args.documentId,
          "document_write",
        );
        // A catalog entry is never given story step ids (DG-137 D6a). The
        // revision this save replaces is read only when a step needs an id, so
        // a new id is never one it had; a stale one fails the save anyway.
        // DG-584: a table's text is no diagram; it is saved as sent.
        const stored =
          kind === "table" || kind === "workbook"
            ? { yaml: args.yaml }
            : kind === "catalog-entry"
              ? await convertFlow(flow, args.yaml)
              : await flowOnSave(
                  flow,
                  args.yaml,
                  async () =>
                    (
                      await reads.getRevision({
                        actor,
                        documentId: args.documentId,
                        revisionId: args.expectedRevisionId,
                      })
                    )?.yaml,
                );
        let saved;
        try {
          saved = await writes.saveRevision({
            actor,
            documentId: args.documentId,
            input: {
              expectedRevisionId: args.expectedRevisionId,
              yaml: stored.yaml,
              schemaVersion: args.schemaVersion,
              summary: args.summary ?? "",
              ...present(args, [
                "reviewBasePublicationId",
                "dependencySelections",
                "assetIds",
              ]),
            },
            ifMatch: args.etag,
            requestId,
            ...(args.dryRun === true ? { dryRun: true } : {}),
            ...keyedOptions("diagram_write", args, key),
          });
        } catch (error) {
          state.diagnosis =
            storeCode(error) === "invalid-content"
              ? carriedDiagnosis(error, stored.yaml)
              : undefined;
          if (
            storeCode(error) === "invalid-content" &&
            validation &&
            !state.diagnosis
          ) {
            // The validation service checks diagram documents only.
            const kind = (
              await quietly(() =>
                reads.getDocument({ actor, documentId: args.documentId }),
              )
            )?.value?.kind;
            if (kind === "diagram")
              state.diagnosis = await diagnosis(
                actor,
                {
                  yaml: args.yaml,
                  schemaVersion: args.schemaVersion,
                  dependencySelections: args.dependencySelections ?? [],
                },
                args.dependencySelections === undefined
                  ? "Checked without the document's pinned references (dependencySelections was omitted); diagnostics about references may not apply."
                  : undefined,
              );
          }
          throw error;
        }
        if (args.dryRun === true)
          return dryRunResult(
            saved,
            stored.yaml,
            stored.converted,
            stored.stepIds,
          );
        // The save has committed: the layout summary is advice and never
        // fails or changes it (layoutSummary catches everything).
        const { value, etag: tag } = saved;
        const summary = await layoutSummary(
          actor,
          args.documentId,
          value?.id,
          stored.yaml,
        );
        return {
          revision: withoutYaml(value),
          etag: tag,
          ...addresses(args.documentId),
          ...(summary ? { layout: summary } : {}),
          ...(stored.converted ? { converted: stored.converted } : {}),
          ...(stored.stepIds ? { stepIds: stored.stepIds } : {}),
          idempotencyKey: key,
        };
      },
    }),
    tool({
      name: "diagram_rename",
      whenNot: "a folder; use folder_rename.",
      errors: [
        "invalid-request",
        "not-found",
        "forbidden",
        "precondition-failed",
        "conflict",
        "validation-failed",
        "session-read-only",
      ],
      result: "`{document, etag}`",
      operation: "`renameDocument`",
      example: {
        documentId: "00000000-0000-4000-8000-000000000002",
        etag: '"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"',
        title: "Renamed",
      },
      title: "Rename diagram",
      description:
        'Rename a diagram, component, template, chart, whiteboard, table or Markdown document (kind "doc") under its etag, as the Rename… menu does. Only the name Atlas shows changes: the title inside its YAML or Markdown and its history stay as they are. Needs the right to save the document (anyone else: not-found). Returns the document and its new etag.',
      kind: "write",
      maxBodyBytes: withEnvelope(DOCUMENT_RENAME_BODY_BYTES),
      properties: {
        documentId: ids.document,
        etag: documentEtag,
        title: contractField("RenameDocument", "title", {
          description: "The new name shown in Atlas.",
        }),
      },
      required: ["documentId", "etag", "title"],
      // DG-144 (owner decision 2026-10-16): any kind, Markdown documents
      // included, through the PATCH route's adapter call and its checks.
      run: async ({ actor, args, requestId }) => {
        const { value, etag: tag } = await writes.renameDocument({
          actor,
          documentId: args.documentId,
          input: { title: args.title },
          ifMatch: args.etag,
          requestId,
        });
        return { document: value, etag: tag };
      },
    }),
    tool({
      name: "diagram_move",
      whenNot: "renaming; use diagram_rename.",
      errors: [
        "invalid-request",
        "not-found",
        "forbidden",
        "precondition-failed",
        "conflict",
        "validation-failed",
        "session-read-only",
      ],
      result: "`{preview}`, or `{document or folder, etag}`",
      operation:
        "`previewdocumentsMove`, `previewfoldersMove`, `movedocuments`, `movefolders`",
      example: {
        resourceType: "document",
        resourceId: "00000000-0000-4000-8000-000000000002",
        destinationFolderId: "00000000-0000-4000-8000-000000000004",
      },
      title: "Move document or folder",
      description:
        'Move a document or folder into another folder in two steps. step "preview" (default) returns a preview: broadensAccess says the move may give more access, blockedRestrictedHistory that the move is refused, and locksOutDiagramUsers that some people who use it in their diagrams or documents will no longer be able to open them. step "commit" moves it with previewId, sourceEtag and destinationEtag from that preview; when broadensAccess is true set acknowledgeExposure: true, and when locksOutDiagramUsers is true set acknowledgeLockout: true, each only after the person agreed. Previews expire; preview again when a commit is refused. Charts, whiteboards, tables and Markdown documents (kind "doc") move like any other document.',
      kind: "destructive",
      maxBodyBytes: withEnvelope(MOVE_BODY_BYTES),
      properties: {
        resourceType: {
          type: "string",
          enum: ["document", "folder"],
          description: "What to move.",
        },
        resourceId: uuid("ID of the document or folder to move."),
        destinationFolderId: uuid("The folder to move it into."),
        step: {
          type: "string",
          enum: ["preview", "commit"],
          description: 'Default "preview".',
        },
        previewId: uuid("commit: the preview's id."),
        sourceEtag: etag("commit: the preview's sourceEtag."),
        destinationEtag: etag("commit: the preview's destinationEtag."),
        acknowledgeExposure: {
          type: "boolean",
          description:
            "commit: true confirms the wider access (default false). Required when the preview says broadensAccess.",
        },
        acknowledgeLockout: {
          type: "boolean",
          description:
            "commit: true confirms that some people will no longer be able to open diagrams or documents that use what moves (default false). Required when the preview says locksOutDiagramUsers.",
        },
      },
      required: ["resourceType", "resourceId", "destinationFolderId"],
      // The preview and commit routes map failures differently (a preview
      // takes no precondition, so one reported is a concurrent change: 409).
      mapError: (error) =>
        error instanceof PreviewFailure
          ? previewError(error.cause)
          : writeError(error),
      run: async ({ actor, args, requestId }) => {
        // DG-144 (owner decision 2026-10-16): any document kind, Markdown
        // included, and any folder, through the move routes' adapter calls;
        // the move service decides.
        const kind = args.resourceType;
        if ((args.step ?? "preview") === "preview") {
          const stray = [
            "previewId",
            "sourceEtag",
            "destinationEtag",
            "acknowledgeExposure",
            "acknowledgeLockout",
          ].filter((key) => Object.hasOwn(args, key));
          if (stray.length)
            throw new ToolArgumentError(
              stray.map(
                (key) => `arguments: "${key}" belongs to step "commit"`,
              ),
            );
          try {
            return {
              preview: await moves.previewMove({
                actor,
                kind,
                resourceId: args.resourceId,
                input: { destinationFolderId: args.destinationFolderId },
                requestId,
              }),
            };
          } catch (error) {
            throw new PreviewFailure(error);
          }
        }
        const missing = ["previewId", "sourceEtag", "destinationEtag"].filter(
          (key) => !Object.hasOwn(args, key),
        );
        if (missing.length)
          throw new ToolArgumentError(
            missing.map(
              (key) => `arguments: missing "${key}" for step "commit"`,
            ),
          );
        const { value, etag: tag } = await moves.commitMove({
          actor,
          kind,
          resourceId: args.resourceId,
          input: {
            previewId: args.previewId,
            destinationFolderId: args.destinationFolderId,
            expectedDestinationEtag: args.destinationEtag,
            acknowledgeExposure: args.acknowledgeExposure ?? false,
            acknowledgeLockout: args.acknowledgeLockout ?? false,
          },
          ifMatch: args.sourceEtag,
          requestId,
        });
        return { [kind]: value, etag: tag };
      },
    }),
    tool({
      name: "diagram_trash",
      whenNot: "a folder; use folder_delete.",
      errors: [
        "invalid-request",
        "not-found",
        "forbidden",
        "precondition-failed",
        "conflict",
        "validation-failed",
        "session-read-only",
        "needs-confirmation",
      ],
      result: "`{documentId, deleted, etag}`",
      operation: "`softDeleteDocument`",
      example: {
        documentId: "00000000-0000-4000-8000-000000000002",
        etag: '"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"',
      },
      title: "Delete diagram",
      description:
        'Move a document to the deleted documents (recoverable with deleted_restore; nothing is purged). Needs its etag; returns the deleted document\'s etag for deleted_restore. Takes charts, whiteboards, tables and Markdown documents (kind "doc") too. A table that charts read answers needs-confirmation and stays: charts names those this person may open (documentId, title), unreadableCount counts the others, more says there are further ones; without these fields the check could not be done. Ask the person, then send the same call with confirm: true.',
      kind: "destructive",
      properties: {
        documentId: ids.document,
        etag: documentEtag,
        confirm: {
          type: "boolean",
          description:
            "true: the person said yes after needs-confirmation (a table that charts read).",
        },
      },
      required: ["documentId", "etag"],
      errorExtra: (state) => state.trashQuestion ?? {},
      // DG-144 (owner decision 2026-10-16): any kind, through the DELETE
      // route's adapter call and its checks.
      run: async ({ actor, args, requestId, state }) => {
        const question =
          args.confirm !== true &&
          (await trashQuestion({
            reads,
            usedIn,
            actor,
            documentId: args.documentId,
          }));
        if (question) {
          const { message, ...named } = question;
          state.trashQuestion = { ...named, hint: TRASH_HINT };
          throw new TransportError(409, "needs-confirmation", message);
        }
        const { etag: tag } = await deletions.softDelete({
          actor,
          documentId: args.documentId,
          ifMatch: args.etag,
          requestId,
        });
        return { documentId: args.documentId, deleted: true, etag: tag };
      },
    }),
    tool({
      name: "folder_create",
      whenNot: "a Shared with me sorting folder; use shared_folder_create.",
      errors: [
        "invalid-request",
        "not-found",
        "forbidden",
        "validation-failed",
        "conflict",
        "session-read-only",
      ],
      result: "`{folder}`",
      operation: "`createFolder`",
      example: {
        parentId: "00000000-0000-4000-8000-000000000001",
        name: "Team",
      },
      title: "Create folder",
      description:
        'Create a folder under parentId (null creates a top folder: administrators only). In the person\'s own Personal tree owners may be omitted (the person becomes the owner); elsewhere owners names at least one directory user, by directory objectId (folder_access_get shows them), never the Atlas subject ID of ownerIds. Every owner gets the "folder-owner" grant; do not grant an owner another role. accessMode "inherited" (default) keeps the parent\'s access; "restricted" starts a new boundary where only the given grants apply.',
      kind: "write",
      maxBodyBytes: withEnvelope(FOLDER_BODY_BYTES),
      mapError: createFolderError,
      properties: {
        parentId: uuidOrNull("Parent folder ID, or null for a top folder."),
        name: contractField("CreateFolder", "name", {
          description: "Folder name.",
        }),
        accessMode: contractField("CreateFolder", "accessMode", {
          description: 'Default "inherited".',
        }),
        owners: contractField("CreateFolder", "owners", {
          description: OWNERS,
        }),
        grants: {
          type: "array",
          items: grantItem(),
          maxItems: 1000,
          description: "Explicit grants (default none).",
        },
      },
      required: ["parentId", "name"],
      // DG-504 milestone 3: the key is CreateFolder's own (the HTTP
      // Idempotency-Key's), passed on by protocol.mjs.
      retry: "service",
      errorExtra: (state) =>
        state.issues?.length
          ? {
              issues: state.issues,
              hint: "Follow the issues, then call folder_create again.",
            }
          : {},
      run: async ({ actor, args, requestId, state }) => {
        const grants = (args.grants ?? []).map(toGrantInput);
        // CreateFolder needs a folder-owner grant for every owner (the New
        // folder dialog sends both); add the ones the call left out. An
        // owner granted another role stays as sent and is refused.
        for (const owner of args.owners ?? [])
          if (!grants.some(({ principal }) => samePrincipal(principal, owner)))
            grants.push({
              principal: {
                type: owner.type,
                objectId: owner.objectId,
                tenantId: owner.tenantId,
              },
              role: "folder-owner",
            });
        const input = {
          parentId: args.parentId,
          name: args.name,
          accessMode: args.accessMode ?? "inherited",
          grants,
          ...present(args, ["owners"]),
        };
        try {
          const { value } = await writes.createFolder({
            actor,
            input,
            requestId,
            ...(args.idempotencyKey === undefined
              ? {}
              : { idempotencyKey: args.idempotencyKey }),
          });
          return { folder: value };
        } catch (error) {
          const code = storeCode(error);
          if (code === "invalid-input" || code === "not-found")
            state.issues = await explainFolderCreate(actor, input, code);
          throw error;
        }
      },
    }),
    tool({
      name: "folder_access_get",
      whenNot: "one document's own grants; use asset_access_get.",
      errors: ["invalid-request", "not-found", "forbidden"],
      result: "`{folder, etag, grants, inherited, generalAccess}`",
      operation: "`listFolderGrants`",
      example: { folderId: "00000000-0000-4000-8000-000000000001" },
      title: "Folder access",
      description:
        'Who has access to a folder: its explicit grants (principal directory identities and roles), inherited (who reaches it through a folder above, with through {folderId, name}; name null when you cannot read that folder; change them there; absent when it could not be read), generalAccess ("listed", "everyone" or "parent"; absent in Public, Catalog, Design), the folder and its etag. Folder owners only (inside Public also administrators and the co-owners of a folder above it); anyone else gets not-found.',
      mapError: writeError,
      properties: { folderId: ids.folder },
      required: ["folderId"],
      run: async ({ actor, args }) => {
        const folderId = args.folderId;
        // The same consistency rule as GET /folders/{id}/grants: the folder
        // ETag is read before and after the grants; a change in between is
        // a conflict, never a mismatched pair.
        const before = await reads.getFolder({ actor, folderId });
        const page = await writes.listFolderGrants({ actor, folderId });
        const after = await reads.getFolder({ actor, folderId });
        if (!before.etag || before.etag !== after.etag) throw conflict();
        return {
          folder: after.value,
          etag: after.etag,
          grants: page.items,
          inherited: page.inherited,
          ...(page.generalAccess === undefined
            ? {}
            : { generalAccess: page.generalAccess }),
        };
      },
    }),
    tool({
      name: "folder_access_set",
      whenNot: "checking the effect first; use access.",
      errors: [
        "invalid-request",
        "not-found",
        "forbidden",
        "precondition-failed",
        "conflict",
        "validation-failed",
        "session-read-only",
        "request-too-large",
      ],
      result: "`{folder, etag}`",
      operation: "`setFolderGrants`",
      example: {
        folderId: "00000000-0000-4000-8000-000000000001",
        etag: '"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"',
        accessMode: "inherited",
        grants: [
          {
            principal: {
              type: "user",
              tenantId: "11111111-1111-4111-8111-111111111111",
              objectId: "00000000-0000-4000-8000-000000000009",
            },
            role: "folder-owner",
          },
        ],
      },
      title: "Share folder",
      description:
        'Replace a folder\'s complete explicit access list (owners only; inside Public administrators and the folder\'s co-owners, and below the Public root only people with the "folder-owner" role may be listed) under its etag. Send the grants folder_access_get returned, edited; people are identified by directory objectId and tenantId (there is no name search). owners defaults to every user granted "folder-owner". An omitted grant removes that access: confirm with the person first. When narrower access would leave some people unable to open diagrams or documents that use what the folder holds, the change is refused (conflict) unless acknowledgeLockout is true: tell the person "Some people who use this in their diagrams or documents will no longer be able to open them." and send it again only after they agreed.',
      kind: "destructive",
      maxBodyBytes: withEnvelope(FOLDER_BODY_BYTES),
      properties: {
        folderId: ids.folder,
        etag: etag("The folder's etag from folder_get or folder_access_get."),
        accessMode: contractField("SetGrants", "accessMode", {
          description:
            '"inherited" keeps the parent\'s access as well; "restricted" makes the grants the only access. Or send generalAccess.',
        }),
        generalAccess: contractField("SetGrants", "generalAccess", {
          description:
            'Instead of accessMode: "listed" (only the grants), "parent" (also the parent folder\'s access; not on a top folder) or "everyone" (adds Everyone signed in as reader, access mode kept). Not in Public, Catalog or Design.',
        }),
        grants: {
          type: "array",
          items: grantItem(),
          maxItems: 1000,
          description: "The complete explicit grant list.",
        },
        owners: contractField("SetGrants", "owners", {
          description: `${OWNERS} Default: every user granted "folder-owner".`,
        }),
        acknowledgeLockout: {
          type: "boolean",
          description:
            "true confirms that some people will no longer be able to open diagrams or documents that use what the folder holds (default false). Required when the change is refused for that reason.",
        },
      },
      required: ["folderId", "etag", "grants"],
      run: async ({ actor, args, requestId }) => {
        if (
          (args.accessMode === undefined) ===
          (args.generalAccess === undefined)
        )
          throw new ToolArgumentError([
            "Give exactly one of accessMode and generalAccess.",
          ]);
        const grants = args.grants.map(toGrantInput);
        const owners =
          args.owners ??
          grants
            .filter(
              ({ principal, role }) =>
                principal.type === "user" && role === "folder-owner",
            )
            .map(({ principal }) => ({
              type: "user",
              tenantId: principal.tenantId,
              objectId: principal.objectId,
            }));
        const { value, etag: tag } = await writes.setFolderGrants({
          actor,
          folderId: args.folderId,
          input: {
            ...(args.accessMode === undefined
              ? { generalAccess: args.generalAccess }
              : { accessMode: args.accessMode }),
            grants,
            owners,
            acknowledgeLockout: args.acknowledgeLockout ?? false,
          },
          ifMatch: args.etag,
          requestId,
        });
        return { folder: value, etag: tag };
      },
    }),
    tool({
      name: "asset_access_get",
      whenNot: "a folder's grants; use folder_access_get.",
      errors: ["invalid-request", "not-found", "forbidden", "conflict"],
      result: "`{grants, etag, inherited, generalAccess, downloadAllowed?}`",
      operation: "`getDocumentAccess`, `getDownloadSetting`",
      example: { documentId: "00000000-0000-4000-8000-000000000001" },
      title: "Item access",
      description:
        'Who has access to one diagram, chart, whiteboard, table or document on its own (DG-301): its own grants, which add to what its folder gives and stay with it when it moves, the etag asset_access_set needs, inherited (the grants of its folder and those above, as folder_access_get) and generalAccess ("everyone" when its grants hold Everyone signed in, else "parent"). downloadAllowed: whether people let in may download a copy of its tables; left out where the item has no switch of its own (other kinds, and an item that belongs to another, whose switch counts). Roles: "reader" opens and comments, "contributor" also edits and saves versions (on a table: reader reads rows, contributor adds and changes rows as its rows setting allows), "folder-owner" means Co-owner of this one item (also renames, restores and shares it on). Who may: an owner of its folder (in a Personal folder, its owner) or a Co-owner of the item; anyone else gets not-found. A private copy carries no grants, and neither does an item in Public or the Catalog: they cannot be shared on its own (conflict, with the reason).',
      mapError: writeError,
      properties: { documentId: ids.document },
      required: ["documentId"],
      run: async ({ actor, args }) => {
        const { value, etag: tag } = await writes.getAssetGrants({
          actor,
          documentId: args.documentId,
        });
        return {
          grants: value.items,
          etag: tag,
          inherited: value.inherited,
          ...(value.generalAccess === undefined
            ? {}
            : { generalAccess: value.generalAccess }),
          ...(await ownDownloadSwitch(actor, args.documentId, tag)),
        };
      },
    }),
    tool({
      name: "asset_access_set",
      whenNot: "a folder's grants; use folder_access_set.",
      errors: [
        "invalid-request",
        "not-found",
        "forbidden",
        "precondition-failed",
        "conflict",
        "validation-failed",
        "session-read-only",
      ],
      result: "`{grants, etag}`, or `{downloadAllowed, etag}`",
      operation: "`setDocumentAccess`, `setDownloadSetting`",
      example: {
        documentId: "00000000-0000-4000-8000-000000000001",
        etag: '"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"',
        grants: [],
      },
      title: "Share one item",
      description:
        'Change the sharing of one diagram, chart, whiteboard, table or document under its etag from asset_access_get: exactly one of grants or downloadAllowed a call. grants replaces its own complete grant list (at most 100): people and groups by directory objectId and tenantId, as "reader", "contributor" or "folder-owner" (Co-owner of this item only), and Everyone signed in (objectId equals tenantId) as "reader" only. The colleague gets this item and nothing else in its folder. An omitted grant removes that access: confirm with the person first. downloadAllowed, on a table, workbook or an item that holds tables, sets whether people let in may download a copy; the grants stay. Off stops downloads, copies with rows, and templates with example rows. It does not keep people from reusing what they can read, also through links or an assistant. Who may: as asset_access_get. Before sharing a diagram, asset_parts_unreadable lists parts the colleague cannot see; without them those parts show as "Not available to you".',
      kind: "destructive",
      maxBodyBytes: withEnvelope(FOLDER_BODY_BYTES),
      properties: {
        documentId: ids.document,
        etag: etag("The item's sharing etag from asset_access_get."),
        grants: {
          type: "array",
          items: grantItem(),
          maxItems: 100,
          description: "The complete list of the item's own grants.",
        },
        downloadAllowed: {
          type: "boolean",
          description:
            "Whether people let in may download a copy, instead of grants.",
        },
      },
      required: ["documentId", "etag"],
      run: async ({ actor, args, requestId }) => {
        if (
          (args.grants === undefined) ===
          (args.downloadAllowed === undefined)
        )
          throw new ToolArgumentError([
            "Give exactly one of grants or downloadAllowed.",
          ]);
        // DG-591: the page's own PUT .../download-setting: the service decides
        // who may, checks the etag and writes the audit row.
        if (args.downloadAllowed !== undefined) {
          if (typeof tableDownloads?.setSetting !== "function")
            throw new TransportError(
              503,
              "service-unavailable",
              "Managed services are unavailable.",
            );
          try {
            const { value, etag: tag } = await tableDownloads.setSetting({
              actor,
              documentId: args.documentId,
              input: { downloadAllowed: args.downloadAllowed },
              ifMatch: args.etag,
              requestId,
            });
            return { downloadAllowed: value.downloadAllowed, etag: tag };
          } catch (error) {
            throw tableDownloadError(error);
          }
        }
        const { value, etag: tag } = await writes.setAssetGrants({
          actor,
          documentId: args.documentId,
          input: { grants: args.grants.map(toGrantInput) },
          ifMatch: args.etag,
          requestId,
        });
        return { grants: value.items, etag: tag };
      },
    }),
    tool({
      name: "asset_parts_unreadable",
      whenNot: "changing grants; use asset_access_set.",
      errors: ["invalid-request", "not-found", "forbidden"],
      result: "`UnreadableParts` (`{parts}`)",
      operation: "`listDocumentUnreadableParts`",
      example: {
        documentId: "00000000-0000-4000-8000-000000000001",
        principals: [
          {
            type: "user",
            tenantId: "00000000-0000-4000-8000-000000000002",
            objectId: "00000000-0000-4000-8000-000000000003",
          },
        ],
      },
      title: "Parts they cannot see",
      description:
        "The parts of a diagram (components, embedded diagrams, catalog entries, at any depth) that at least one of the given people or groups cannot read, each {id, kind, title, folderId, canShare}: offer to share them too (asset_access_set on each part, canShare true only). Only parts the person reads are named. A group counts as reading a part only through a grant to that group or to everyone. Who may: as asset_access_get. Changes nothing.",
      mapError: writeError,
      properties: {
        documentId: ids.document,
        principals: {
          type: "array",
          minItems: 1,
          maxItems: 100,
          items: grantItem().properties.principal,
          description: "The people and groups about to get the diagram.",
        },
      },
      required: ["documentId", "principals"],
      run: ({ actor, args }) =>
        writes.unreadableParts({
          actor,
          documentId: args.documentId,
          input: { principals: args.principals },
        }),
    }),
    tool({
      name: "folder_rename",
      whenNot: "a document; use diagram_rename.",
      errors: [
        "invalid-request",
        "not-found",
        "forbidden",
        "precondition-failed",
        "conflict",
        "validation-failed",
        "session-read-only",
      ],
      result: "`{folder, etag}`",
      operation: "`renameFolder`",
      example: {
        folderId: "00000000-0000-4000-8000-000000000001",
        etag: '"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"',
        name: "Renamed",
      },
      title: "Rename folder",
      description:
        "Rename a folder (owners only) under its etag. The Personal root is never renamed (conflict); the person's own Personal folders are renamed like any folder they own. Returns the folder and its new etag.",
      kind: "write",
      maxBodyBytes: withEnvelope(FOLDER_BODY_BYTES),
      mapError: renameFolderError,
      properties: {
        folderId: ids.folder,
        etag: etag("The folder's etag from folder_get or folder_access_get."),
        name: contractField("RenameFolder", "name", {
          description: "The new folder name.",
        }),
      },
      required: ["folderId", "etag", "name"],
      run: async ({ actor, args, requestId }) => {
        const { value, etag: tag } = await writes.renameFolder({
          actor,
          folderId: args.folderId,
          input: { name: args.name },
          ifMatch: args.etag,
          requestId,
        });
        return { folder: value, etag: tag };
      },
    }),
    tool({
      name: "folder_delete",
      whenNot: "one document; use diagram_trash.",
      errors: [
        "invalid-request",
        "not-found",
        "forbidden",
        "precondition-failed",
        "conflict",
        "validation-failed",
        "session-read-only",
      ],
      result: "`{folderId, deleted}`",
      operation: "`deleteFolder`",
      example: {
        folderId: "00000000-0000-4000-8000-000000000001",
        etag: '"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"',
      },
      title: "Delete folder",
      description:
        "Move a folder and everything inside it (subfolders and documents, a project or product folder too) to the Trash under its etag; owners only. Every item inside is checked: when one may not be deleted (a subfolder the person does not own, a document still used elsewhere, someone else's private draft, an open request to publish to Public), nothing moves and the conflict error names what blocks it. The Personal root and fixed area folders are never deleted. The person restores the folder with everything in it from Atlas's Trash. Confirm with the person first.",
      kind: "destructive",
      mapError: deleteFolderError,
      properties: {
        folderId: ids.folder,
        etag: etag("The folder's etag from folder_get or folder_access_get."),
      },
      required: ["folderId", "etag"],
      run: async ({ actor, args, requestId }) => {
        await writes.deleteFolder({
          actor,
          folderId: args.folderId,
          ifMatch: args.etag,
          requestId,
        });
        return { folderId: args.folderId, deleted: true };
      },
    }),
    tool({
      name: "history_list",
      whenNot: "the timeline with events; use history.",
      errors: ["invalid-request", "not-found", "forbidden", "invalid-cursor"],
      result: "revision page without YAML, with `diagnosticCount`",
      operation: "`listRevisions`",
      example: { documentId: "00000000-0000-4000-8000-000000000002" },
      title: "Revision history",
      description:
        "One page of a document's saved revisions, newest first: metadata only (author, time, summary, validity). Read one with diagram_read and revisionId (a chart or whiteboard: its own tool's verb read with revisionId; an Image asset: history_snapshot).",
      properties: { documentId: ids.document, ...paging() },
      required: ["documentId"],
      run: async ({ actor, args }) => {
        const page = await pageOf(
          reads,
          actor,
          "revisions.list",
          { documentId: args.documentId },
          args,
          ({ position, limit }) =>
            reads.listRevisions({
              actor,
              documentId: args.documentId,
              position,
              limit,
            }),
        );
        return { ...page, items: page.items.map(historyItem) };
      },
    }),
    tool({
      name: "history_compare",
      whenNot: "only the revision list; use history_list.",
      errors: ["invalid-request", "not-found", "forbidden"],
      result: "`Compare`",
      operation: "`compareRevisions`",
      example: {
        documentId: "00000000-0000-4000-8000-000000000002",
        baseRevisionId: "00000000-0000-4000-8000-000000000003",
        targetRevisionId: "00000000-0000-4000-8000-000000000005",
      },
      title: "Compare revisions",
      description:
        'Exact YAML diff and structural changes between two revisions of one document, a chart or whiteboard included. For a document of kind "doc" (Markdown): only the exact diff of the texts document_read answers (files before.md and after.md), with semanticStatus "unavailable".',
      properties: {
        documentId: ids.document,
        baseRevisionId: uuid("The older revision."),
        targetRevisionId: uuid("The newer revision."),
      },
      required: ["documentId", "baseRevisionId", "targetRevisionId"],
      run: ({ actor, args }) =>
        history.compareRevisions({
          actor,
          documentId: args.documentId,
          baseRevisionId: args.baseRevisionId,
          targetRevisionId: args.targetRevisionId,
        }),
    }),
    tool({
      name: "history_snapshot",
      whenNot: "the current publication; use published_read.",
      errors: ["invalid-request", "not-found", "forbidden"],
      result: "`RenderSnapshot`",
      operation: "`getRevisionSnapshot`",
      example: {
        documentId: "00000000-0000-4000-8000-000000000002",
        revisionId: "00000000-0000-4000-8000-000000000003",
      },
      title: "Revision snapshot",
      description:
        'A revision\'s render snapshot: its YAML plus the exact pinned components and catalog entries it uses. A document of kind "doc" carries its Markdown in root.yaml (with root.convertedCharts as document_read answers it), an Image asset (kind "image") its descriptor YAML; neither has components or catalog entries.',
      properties: { documentId: ids.document, revisionId: ids.revision },
      required: ["documentId", "revisionId"],
      run: ({ actor, args }) =>
        history.revisionSnapshot({
          actor,
          documentId: args.documentId,
          revisionId: args.revisionId,
        }),
    }),
    tool({
      name: "history_restore",
      whenNot: "a deleted document; use deleted_restore.",
      errors: [
        "invalid-request",
        "not-found",
        "forbidden",
        "precondition-failed",
        "conflict",
        "validation-failed",
        "session-read-only",
        "locked",
      ],
      result: "`{revision, etag}`",
      operation: "`restoreRevision`",
      example: {
        documentId: "00000000-0000-4000-8000-000000000002",
        etag: '"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"',
        revisionId: "00000000-0000-4000-8000-000000000003",
        expectedRevisionId: "00000000-0000-4000-8000-000000000005",
      },
      title: "Restore revision",
      description:
        'Make an old revision the new head by appending it as a new revision (later revisions stay in history; nothing is published). Needs the document etag and the current head revision id. Takes charts, whiteboards, tables and Markdown documents (kind "doc") too. Old charts may be converted in one more revision: go on from the returned etag and revision.',
      kind: "write",
      maxBodyBytes: withEnvelope(HISTORY_RESTORE_BODY_BYTES),
      properties: {
        documentId: ids.document,
        etag: documentEtag,
        revisionId: contractField("RestoreRequest", "revisionId", {
          description: "The revision to restore.",
        }),
        expectedRevisionId: contractField(
          "RestoreRequest",
          "expectedRevisionId",
          {
            description: "The current head revision id.",
          },
        ),
        summary: contractField("RestoreRequest", "summary", {
          description: "Shown in history (default empty).",
        }),
      },
      required: ["documentId", "etag", "revisionId", "expectedRevisionId"],
      // DG-144 (owner decision 2026-10-16): any kind, through the restore
      // route's adapter call and its checks.
      run: async ({ actor, args, requestId }) => {
        const { value, etag: tag } = await history.restoreRevision({
          actor,
          documentId: args.documentId,
          input: {
            revisionId: args.revisionId,
            expectedRevisionId: args.expectedRevisionId,
            summary: args.summary ?? "",
          },
          ifMatch: args.etag,
          requestId,
        });
        return { revision: withoutYaml(value), etag: tag };
      },
    }),
    tool({
      name: "deleted_list",
      whenNot: "deleted folders; use trash.",
      errors: ["invalid-request", "not-found", "forbidden", "invalid-cursor"],
      result: "`DeletedDocumentPage`",
      operation: "`listDeletedDocuments`",
      example: {},
      title: "Deleted documents",
      description:
        "One page of deleted documents of any kind (charts and whiteboards too) the person may restore; folderId narrows it to one folder.",
      properties: {
        folderId: uuid("Only documents deleted from this folder."),
        ...paging(),
      },
      run: ({ actor, args }) => {
        const filters = { folderId: args.folderId ?? null };
        return pageOf(
          deletions,
          actor,
          "deleted-documents.list",
          filters,
          args,
          ({ position, limit }) =>
            deletions.listDeleted({
              actor,
              folderId: filters.folderId,
              position,
              limit,
            }),
        );
      },
    }),
    tool({
      name: "deleted_get",
      whenNot: "deleted folders; use trash.",
      errors: ["invalid-request", "not-found", "forbidden"],
      result: "`{document, etag}`",
      operation: "`getDeletedDocument`",
      example: { documentId: "00000000-0000-4000-8000-000000000002" },
      title: "Deleted document",
      description: "One deleted document with its etag (for deleted_restore).",
      properties: { documentId: ids.document },
      required: ["documentId"],
      run: async ({ actor, args }) => {
        const { value, etag: tag } = await deletions.getDeleted({
          actor,
          documentId: args.documentId,
        });
        return { document: value, etag: tag };
      },
    }),
    tool({
      name: "deleted_restore",
      whenNot: "an old revision of a live document; use history_restore.",
      errors: [
        "invalid-request",
        "not-found",
        "forbidden",
        "precondition-failed",
        "conflict",
        "validation-failed",
        "session-read-only",
      ],
      result: "`{document, etag}`",
      operation: "`restoreDeletedDocument`",
      example: {
        documentId: "00000000-0000-4000-8000-000000000002",
        etag: '"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"',
      },
      title: "Restore deleted document",
      description:
        'Restore a deleted document, with the same identity, history and folder, under its etag (from diagram_trash or deleted_get). Takes charts, whiteboards, tables and Markdown documents (kind "doc") too.',
      kind: "write",
      maxBodyBytes: withEnvelope(DELETED_RESTORE_BODY_BYTES),
      properties: {
        documentId: ids.document,
        etag: etag("The deleted document's etag."),
      },
      required: ["documentId", "etag"],
      // DG-144 (owner decision 2026-10-16): any kind, through the
      // restore-deleted route's adapter call and its checks.
      run: async ({ actor, args, requestId }) => {
        const { value, etag: tag } = await deletions.restoreDeleted({
          actor,
          documentId: args.documentId,
          input: {},
          ifMatch: args.etag,
          requestId,
        });
        return { document: value, etag: tag };
      },
    }),
    tool({
      name: "proposal_submit",
      whenNot: "saving a draft; use diagram_write.",
      errors: [
        "invalid-request",
        "not-found",
        "forbidden",
        "precondition-failed",
        "conflict",
        "validation-failed",
        "session-read-only",
      ],
      result:
        "`{proposal, documentId, etag?, revisionId, idempotencyKey}`; with dryRun `{dryRun, documentId, plan}`",
      operation: "`submitProposal`; dryRun: `readTablePublishPlan`",
      arguments:
        "`targetDocumentId` or `targetFolderId`, **`submittedRevisionId`**, **`expectedPublicationId`**, `submittedDocumentId`, `summary`, `redraw`, `rows`, `sourceAnswers`, `dryRun`, `idempotencyKey`",
      example: {
        targetDocumentId: "00000000-0000-4000-8000-000000000002",
        submittedRevisionId: "00000000-0000-4000-8000-000000000003",
        expectedPublicationId: null,
      },
      title: "Propose for publication",
      description:
        'Propose a revision for publication. A save in Public is live only with editLive: true (its owners); without it the change is saved in your own Personal copy (or made with document_copy) and suggested back here: targetDocumentId = the Public document, submittedDocumentId = your copy. The revision must be one this person saved, based on the document\'s current publication. After the first publication, save with the write tool of its kind (diagram_write, chart, whiteboard, document_write) and reviewBasePublicationId = document.publicationId, then propose with the same id as expectedPublicationId. For a shared document targetDocumentId is the document itself. To publish a document of your Personal area into Public, give targetFolderId instead: a Public folder whose proposalKinds (workspace_tree) contain the document\'s kind, with submittedDocumentId, its latest revision you saved and expectedPublicationId null. An administrator or a co-owner of that folder approves it, creating the Public document; yours stays and later proposes its changes to it (targetDocumentId = document.publishedAs) against its current publicationId (published_read), never your own null one. Kinds "doc" (Markdown, saved with document_write) and "image" (saved only in Atlas) are proposed the same way; a person approves, rejects or withdraws a Markdown document\'s proposal in Atlas, never through MCP. A design in a theme package is proposed with its package, never alone (rule design-package-member): submit the package draft. A table or workbook into Public: dryRun: true first, then rows and sourceAnswers as the person answered, never your guess. A revision already pending is refused (revision-already-proposed).',
      kind: "write",
      maxBodyBytes: withEnvelope(PROPOSAL_BODY_BYTES),
      properties: {
        targetDocumentId: contractField("CreateProposal", "targetDocumentId", {
          description: "The document to publish. Not with targetFolderId.",
        }),
        targetFolderId: contractField("CreateProposal", "targetFolderId", {
          description:
            "The Public folder for a new document. Not with targetDocumentId.",
        }),
        submittedDocumentId: contractField(
          "CreateProposal",
          "submittedDocumentId",
          {
            description:
              "The document that owns submittedRevisionId (default: targetDocumentId).",
          },
        ),
        submittedRevisionId: contractField(
          "CreateProposal",
          "submittedRevisionId",
          {
            description:
              "The revision to publish; its reviewBasePublicationId equals expectedPublicationId.",
          },
        ),
        expectedPublicationId: contractField(
          "CreateProposal",
          "expectedPublicationId",
          {
            description:
              "The target's current publicationId; null if never published, or with targetFolderId.",
          },
        ),
        summary: contractField("CreateProposal", "summary", {
          description: "What it changes.",
        }),
        // DG-610: the answer to a brand refusal with redraw true.
        redraw: contractField("CreateProposal", "redraw", {
          description:
            "After a brand refusal with redraw true: redraw the Public copy with the official design; yours stays.",
        }),
        // DG-588: a table on its way to Public.
        rows: contractField("CreateProposal", "rows", {
          description:
            "A table or workbook: move it, or a fixed copy (one of plan.ways; default plan.way).",
        }),
        sourceAnswers: contractField("CreateProposal", "sourceAnswers", {
          description:
            "The person's answer for each of plan.sources (its documentId, one of its answers).",
        }),
        dryRun: {
          type: "boolean",
          description: "A table or workbook: answers plan only.",
        },
        idempotencyKey: idempotencyKeyProperty(),
      },
      required: ["submittedRevisionId", "expectedPublicationId"],
      errorExtra: (state) => ({
        ...(state.issues?.length
          ? {
              issues: state.issues,
              hint: state.asked
                ? "Ask the person, then send again with rows and sourceAnswers (dryRun: true lists every question)."
                : state.toFolder
                  ? "Follow the issues: propose your own document into a Public folder marked with its kind."
                  : "Follow the issues: propose a revision you saved against the document's current publication.",
            }
          : {}),
        ...keyExtra(state),
      }),
      run: async ({ actor, args, requestId, state }) => {
        const idempotencyKey = retryKey(args, state);
        const toFolder = args.targetFolderId !== undefined;
        if (toFolder === (args.targetDocumentId !== undefined))
          throw new ToolArgumentError([
            "Give exactly one of targetDocumentId (an existing document) and targetFolderId (a new document in a Public folder).",
          ]);
        if (toFolder && args.submittedDocumentId === undefined)
          throw new ToolArgumentError([
            "submittedDocumentId: required with targetFolderId (the document of yours to publish into Public).",
          ]);
        if (toFolder && args.expectedPublicationId !== null)
          throw new ToolArgumentError([
            "expectedPublicationId: null with targetFolderId (the new document has no publication yet).",
          ]);
        const input = {
          ...(toFolder
            ? { targetFolderId: args.targetFolderId }
            : { targetDocumentId: args.targetDocumentId }),
          submittedDocumentId:
            args.submittedDocumentId ?? args.targetDocumentId,
          submittedRevisionId: args.submittedRevisionId,
          expectedPublicationId: args.expectedPublicationId,
          summary: args.summary ?? "",
          ...(args.redraw === undefined ? {} : { redraw: args.redraw }),
          ...(args.rows === undefined ? {} : { rows: args.rows }),
          ...(args.sourceAnswers === undefined
            ? {}
            : { sourceAnswers: args.sourceAnswers }),
        };
        state.toFolder = toFolder;
        if (args.dryRun === true) {
          if (args.idempotencyKey !== undefined)
            throw new ToolArgumentError([
              "idempotencyKey: not with dryRun, which sends nothing.",
            ]);
          const { value } = await reads.getDocument({
            actor,
            documentId: input.submittedDocumentId,
          });
          if (
            !(value?.kind === "table" || mayOwnDocuments(value?.kind)) ||
            typeof tableRows?.publishPlan !== "function"
          )
            throw new ToolArgumentError([
              "dryRun: only for a table or what holds tables; any other document asks nothing before it is sent.",
            ]);
          return {
            dryRun: true,
            documentId: input.submittedDocumentId,
            plan: await tableRows.publishPlan({
              actor,
              documentId: input.submittedDocumentId,
            }),
          };
        }
        // DG-144 (owner decision 2026-10-16): any kind, through the POST
        // route's adapter call and the review service's submit rules.
        try {
          const { value } = await proposals.submitProposal({
            actor,
            input,
            requestId,
            idempotencyKey,
          });
          // DG-343: the submitted document's pins (its current etag, read
          // as this person, and the proposed revision), so a further
          // diagram_write or document_write needs no read. The submit has
          // committed: a failed read leaves the etag out, never the answer.
          const tag = await quietly(
            async () =>
              (
                await reads.getDocument({
                  actor,
                  documentId: input.submittedDocumentId,
                })
              )?.etag,
          );
          return {
            proposal: value,
            documentId: input.submittedDocumentId,
            ...(typeof tag === "string" ? { etag: tag } : {}),
            // DG-547: a package submit can append the revision it proposes.
            revisionId: value?.submittedRevisionId ?? input.submittedRevisionId,
            idempotencyKey,
          };
        } catch (error) {
          // DG-588: a table's open questions, each in words.
          if (Array.isArray(error?.storyProblems)) {
            state.asked = true;
            state.issues = error.storyProblems.map(({ message }) => message);
          }
          // A refused rule (invalid-input) or a stale base (conflict): say
          // which, from what this person can read anyway.
          else if (["invalid-input", "conflict"].includes(storeCode(error)))
            state.issues = await explainSubmission(
              actor,
              input,
              storeCode(error),
            );
          throw error;
        }
      },
    }),
    tool({
      name: "proposal_list",
      whenNot: "one proposal with its etag; use proposal_get.",
      errors: ["invalid-request", "not-found", "forbidden", "invalid-cursor"],
      result: "proposal page (own proposals)",
      operation: "`listProposals` (`view=mine`)",
      example: {},
      title: "My proposals",
      description:
        "One page of the person's own proposals, optionally of one status.",
      properties: {
        status: {
          type: "string",
          enum: [
            "submitted",
            "changes-requested",
            "rejected",
            "withdrawn",
            "approved",
          ],
          description: "Only proposals with this status.",
        },
        ...paging(),
      },
      run: ({ actor, args }) => {
        const filters = { view: "mine", status: args.status ?? null };
        return pageOf(
          proposals,
          actor,
          "proposals.list",
          filters,
          args,
          ({ position, limit }) =>
            proposals.listProposals({
              actor,
              status: args.status,
              position,
              limit,
            }),
        );
      },
    }),
    tool({
      name: "proposal_get",
      whenNot: "the snapshots to review; use proposal_review.",
      errors: ["invalid-request", "not-found", "forbidden"],
      result: "`{proposal, etag, table?}`",
      operation: "`getProposal`, `readProposalTable`",
      example: { proposalId: "00000000-0000-4000-8000-000000000006" },
      title: "Get proposal",
      description:
        "One proposal with its etag (needed for proposal_decide and proposal_approve). A theme package's proposal lists its changed designs, with their titles, in packageMembers; a whiteboard proposal that replaced earlier ones (combined with the published board in Atlas, or sent back) names them in earlierProposalIds. table: how a table's rows go, rowsChanged since it was sent, and what it shows of other tables (sources).",
      properties: { proposalId: ids.proposal },
      required: ["proposalId"],
      run: async ({ actor, args }) => {
        const { value, etag: tag } = await proposals.getProposal({
          actor,
          proposalId: args.proposalId,
        });
        // DG-588: null for every request but a table's own.
        const table =
          typeof tableRows?.publishRequest === "function" &&
          value?.kind === "table"
            ? (
                await tableRows.publishRequest({
                  actor,
                  proposalId: args.proposalId,
                })
              ).table
            : null;
        return { proposal: value, etag: tag, ...(table ? { table } : {}) };
      },
    }),
    tool({
      name: "proposal_review",
      whenNot: "deciding; use proposal_decide or proposal_approve.",
      errors: ["invalid-request", "not-found", "forbidden"],
      result: "`{review, etag}`",
      operation: "`getReview`",
      example: { proposalId: "00000000-0000-4000-8000-000000000006" },
      title: "Review proposal",
      description:
        'Everything needed to review a proposal: the proposal, the submitted and base snapshots, their comparison and what the person may do, with the proposal etag. The proposal of a theme package lists its changed designs in proposal.packageMembers; design (verb impact) reports what each changes. A proposal of a document of kind "doc" (Markdown) is refused: a person reviews it in Atlas (proposal_get shows its status).',
      properties: { proposalId: ids.proposal },
      required: ["proposalId"],
      run: async ({ actor, args }) => {
        await guard.proposal(actor, args.proposalId);
        const { value, etag: tag } = await proposals.getReview({
          actor,
          proposalId: args.proposalId,
        });
        return { review: value, etag: tag };
      },
    }),
    tool({
      name: "proposal_decide",
      whenNot: "approving; use proposal_approve.",
      errors: [
        "invalid-request",
        "not-found",
        "forbidden",
        "precondition-failed",
        "conflict",
        "validation-failed",
        "session-read-only",
      ],
      result: "`{proposal, etag}`",
      operation: "`decideProposal`",
      example: {
        proposalId: "00000000-0000-4000-8000-000000000006",
        etag: '"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"',
        decision: "withdraw",
      },
      title: "Decide proposal",
      description:
        'Withdraw your own proposal ("withdraw"), or as a reviewer "reject" it or "request-changes", under the proposal etag. The diagram itself is not changed. A proposal of a document of kind "doc" (Markdown) is refused: a person rejects, sends back or withdraws it in Atlas.',
      kind: "write",
      maxBodyBytes: withEnvelope(PROPOSAL_BODY_BYTES),
      properties: {
        proposalId: ids.proposal,
        etag: etag("The proposal's etag."),
        decision: contractField("DecisionRequest", "decision", {
          description:
            '"withdraw" (the author), "reject" or "request-changes" (a reviewer).',
        }),
        comment: contractField("DecisionRequest", "comment", {
          description: "Explanation for the author (default empty).",
        }),
      },
      required: ["proposalId", "etag", "decision"],
      run: async ({ actor, args, requestId }) => {
        await guard.proposal(actor, args.proposalId);
        const { value, etag: tag } = await proposals.decideProposal({
          actor,
          proposalId: args.proposalId,
          input: { decision: args.decision, comment: args.comment ?? "" },
          ifMatch: args.etag,
          requestId,
        });
        return { proposal: value, etag: tag };
      },
    }),
    tool({
      name: "proposal_approve",
      whenNot: "rejecting or withdrawing; use proposal_decide.",
      errors: [
        "invalid-request",
        "not-found",
        "forbidden",
        "precondition-failed",
        "conflict",
        "validation-failed",
        "session-read-only",
      ],
      result: "`{publication, etag, idempotencyKey}`",
      operation: "`approveProposal`",
      example: {
        proposalId: "00000000-0000-4000-8000-000000000006",
        etag: '"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"',
        submittedRevisionId: "00000000-0000-4000-8000-000000000003",
        expectedPublicationId: null,
      },
      title: "Approve and publish",
      description:
        "Approve a proposal and publish it (the document's owner or a folder owner may, including for their own proposal; for a proposal into a Public folder, an administrator or a co-owner of that folder); everyone with access to the folder then sees it, so confirm with the person first. A proposal into a folder (targetFolderId) creates the new document there with its first publication, owned by the person who submitted the proposal: the result's publication.documentId is that document. Approving a Personal draft into the Public area also moves the author's references to the approved copy: up to 50 documents the author may write that include the draft by a ws/ id get one new revision naming the copy instead; documents in the Public area, locked ones and ones past the bound stay as they are, and the result names none of them. Needs the proposal etag, its submittedRevisionId and expectedPublicationId. A proposal with redrawDesign also needs publishedTextDigest: read proposal verb merge first, show the person the text it would publish (merge.yaml when merge.status is merged, else merge.redraw.yaml) and send merge.publishedTextDigest; send it for a stale proposal too. conflict then means the text is another one by now: read and show it again. idempotencyKey (a UUID) makes retries safe; when omitted one is generated and returned, also with errors: retry with that key. A proposal of a document of kind \"doc\" (Markdown) or of a design (a theme, story design, document design or theme package) is refused: a person approves it in Atlas.",
      kind: "write",
      maxBodyBytes: withEnvelope(PROPOSAL_BODY_BYTES),
      properties: {
        proposalId: ids.proposal,
        etag: etag("The proposal's etag."),
        submittedRevisionId: contractField(
          "ApproveRequest",
          "submittedRevisionId",
          { description: "The proposal's submittedRevisionId." },
        ),
        expectedPublicationId: contractField(
          "ApproveRequest",
          "expectedPublicationId",
          {
            description:
              "The proposal's expectedPublicationId (null for a first publication).",
          },
        ),
        comment: contractField("ApproveRequest", "comment", {
          description: "Approval note (default empty).",
        }),
        publishedTextDigest: contractField(
          "ApproveRequest",
          "publishedTextDigest",
          {
            description:
              "merge.publishedTextDigest from proposal verb merge, of the text the person was shown; required with a redrawDesign.",
          },
        ),
        publishedChartsDigest: contractField(
          "ApproveRequest",
          "publishedChartsDigest",
          {
            description:
              "charts.publishedChartsDigest from proposal verb charts, of the charts the person was shown; conflict when one changed since.",
          },
        ),
        idempotencyKey: uuid(
          "Retry key; reuse it to repeat the same approval safely.",
        ),
      },
      required: [
        "proposalId",
        "etag",
        "submittedRevisionId",
        "expectedPublicationId",
      ],
      errorExtra: (state) =>
        state.idempotencyKey ? { idempotencyKey: state.idempotencyKey } : {},
      run: async ({ actor, args, requestId, state }) => {
        await guard.proposal(actor, args.proposalId, { approve: true });
        const idempotencyKey = args.idempotencyKey ?? randomUUID();
        state.idempotencyKey = idempotencyKey;
        const {
          value,
          etag: tag,
          namesWritten,
        } = await proposals.approveProposal({
          actor,
          proposalId: args.proposalId,
          input: {
            expectedPublicationId: args.expectedPublicationId,
            submittedRevisionId: args.submittedRevisionId,
            comment: args.comment ?? "",
            // DG-610: absent stays absent, so an older approval's retry keeps its fingerprint.
            ...(args.publishedTextDigest === undefined
              ? {}
              : { publishedTextDigest: args.publishedTextDigest }),
            ...(args.publishedChartsDigest === undefined
              ? {}
              : { publishedChartsDigest: args.publishedChartsDigest }),
          },
          ifMatch: args.etag,
          idempotencyKey,
          requestId,
        });
        // DG-593: on the publication, as the route answers it.
        const publication = namesWritten ? { ...value, namesWritten } : value;
        return { publication, etag: tag, idempotencyKey };
      },
    }),
    tool({
      name: "publications_list",
      whenNot: "everything published you may read; use library_list.",
      errors: ["invalid-request", "not-found", "forbidden", "invalid-cursor"],
      result: "publication page",
      operation: "`listPublications`",
      example: { documentId: "00000000-0000-4000-8000-000000000002" },
      title: "Publication history",
      description:
        "One page of a document's publications, current and earlier. Pages follow publication IDs, not time: order them by number (1 is the first) or createdAt. A theme package's publication lists the designs it released in members; a design's names the package version that first released it in package.",
      properties: { documentId: ids.document, ...paging() },
      required: ["documentId"],
      run: ({ actor, args }) =>
        pageOf(
          proposals,
          actor,
          "publications.list",
          { documentId: args.documentId },
          args,
          ({ position, limit }) =>
            proposals.listPublications({
              actor,
              documentId: args.documentId,
              position,
              limit,
            }),
        ),
    }),
    tool({
      name: "library_list",
      whenNot: "one document's publications; use publications_list.",
      errors: ["invalid-request", "not-found", "forbidden", "invalid-cursor"],
      result: "published document page",
      operation: "`listLibrary`",
      example: {},
      title: "Library",
      description:
        "One page of the current publications the person can read. folderId keeps the documents directly in that folder (unknown or unreadable: not-found), A to Z by title on every page. query keeps those whose title contains the text, ignoring case. A continuation needs the same folderId and query.",
      properties: {
        folderId: uuid(
          "Only publications of documents directly in this folder.",
        ),
        query: {
          type: "string",
          minLength: 1,
          maxLength: 256,
          // Something besides whitespace: the route trims it (`\S` is the complement of trim's set).
          pattern: "\\S",
          description:
            "Only publications whose title contains this text (trimmed), ignoring case.",
        },
        ...paging(),
      },
      run: ({ actor, args }) => {
        // As listLibrary's route: only the filters sent, so an unfiltered cursor keeps its binding.
        const filters = {
          ...(args.folderId === undefined ? {} : { folderId: args.folderId }),
          ...(args.query === undefined ? {} : { query: args.query.trim() }),
        };
        return pageOf(
          proposals,
          actor,
          "library.list",
          filters,
          args,
          ({ position, limit }) =>
            proposals.listLibrary({ actor, filters, position, limit }),
        );
      },
    }),
    tool({
      name: "published_read",
      whenNot: "an earlier publication; use publication_read.",
      errors: ["invalid-request", "not-found", "forbidden"],
      result: "`PublishedDocument`",
      operation: "`getPublishedDocument`",
      example: { documentId: "00000000-0000-4000-8000-000000000002" },
      title: "Read published diagram",
      description:
        'A document\'s current publication with its published YAML snapshot; works for people who may read but not edit it. A document of kind "doc" carries its published Markdown in snapshot.root.yaml. A theme package lists its members, a design its package, a document the design and package versions its approval recorded (approved).',
      properties: { documentId: ids.document },
      required: ["documentId"],
      run: ({ actor, args }) =>
        proposals.getPublishedDocument({ actor, documentId: args.documentId }),
    }),
    tool({
      name: "publication_read",
      whenNot: "the draft head; use diagram_read or document_read.",
      errors: ["invalid-request", "not-found", "forbidden"],
      result: "`PublicationSnapshot`",
      operation: "`getPublicationSnapshot`",
      example: { publicationId: "00000000-0000-4000-8000-000000000007" },
      title: "Read publication",
      description:
        'One publication, current or historical, with its YAML snapshot (Markdown for a document of kind "doc"), the members of a theme package or the package of a design, and on a document the design and package versions its approval recorded (approved).',
      properties: { publicationId: ids.publication },
      required: ["publicationId"],
      run: ({ actor, args }) =>
        proposals.getPublicationSnapshot({
          actor,
          publicationId: args.publicationId,
        }),
    }),
  );

  if (catalog)
    tools.push(
      tool({
        name: "catalog_read",
        whenNot: "one entry by path; use catalog_get.",
        errors: ["invalid-request", "forbidden"],
        result: "`{entries, revision, nextOffset, complete, problemCount}`",
        operation:
          "`GET /api/catalog/all?scope=mine` through the same authorized catalog service",
        example: {},
        title: "Read reusable catalog assets",
        description:
          "Inspect the accessible tenant catalog after checking components. Returns bounded entry metadata, exact catalog references and compatibility. Follow nextOffset using the returned revision; conflict means restart. Reads the catalog this person sees on the catalog page's Mine view (Public, files shared with them, their own Personal catalog files on top), never writes it. metadataTruncated flags shortened metadata; an incomplete candidate needs further evidence before reuse. The first page also lists design: the Design family's document artwork (design/<piece>), placed in documents with ::decoration and never used as a node.",
        properties: {
          offset: {
            type: "integer",
            minimum: 0,
            maximum: 10000000,
            description: "Next offset from the previous page; default zero.",
          },
          limit: {
            type: "integer",
            minimum: 1,
            maximum: 100,
            description: "Entries per page, default 50, maximum 100.",
          },
          revision: {
            type: "string",
            pattern: "^[a-f0-9]{64}$",
            description:
              "Catalog snapshot hash from the first page; required with a nonzero offset.",
          },
        },
        mapError: catalogError,
        run: async ({ actor, args }) => {
          if (args.offset && !args.revision)
            throw new ToolArgumentError([
              "revision: required with a nonzero offset.",
            ]);
          // DG-129: the person's own view, as find's catalog verb.
          const result = await catalog.readAll({ actor, scope: "mine" });
          const entries = [...result.entries].sort((a, b) =>
            a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
          );
          const revision = createHash("sha256")
            .update(JSON.stringify(entries))
            .digest("hex");
          if (args.revision && args.revision !== revision) throw conflict();
          const offset = args.offset ?? 0,
            end = Math.min(entries.length, offset + (args.limit ?? 50));
          return {
            revision,
            entries: entries.slice(offset, end).map(catalogSummary),
            nextOffset: end < entries.length ? end : null,
            complete: end >= entries.length,
            problemCount: result.problems?.length ?? 0,
            // DG-168: the Design family's pieces (document artwork, never nodes), first page only.
            ...(offset === 0 && result.design?.entries?.length
              ? { design: result.design.entries.map(designBrief) }
              : {}),
          };
        },
      }),
      // DG-112: local MCP's catalog tools over the same catalog services.
      ...catalogTools({ tool, envelope: withEnvelope, catalog }),
    );

  // DG-333: the guide facade replaces the former dialect guide tool (owner decision
  // 2026-11-11: removed in the same change, contract major bump). It reads
  // the final tool list at call time, so its worked examples name only
  // offered tools.
  tools.push(
    guideTool({
      tools,
      layout,
      mapError: domainError,
      maxBodyBytes: READ_BODY_BYTES,
      documents: Boolean(references),
      projects: Boolean(projects),
      products: Boolean(products),
      stories: Boolean(stories),
      // DG-533: the whiteboard facade is always offered (whiteboards group).
      whiteboards: true,
      // DG-333 "Served skill" (owner decision 2026-11-24): the skill package verbs.
      skills,
      sessions,
    }),
  );

  // The YAML arguments of spec_validate, shared by layout_report.
  const yamlFields = {
    yaml: contractField("ValidationRequest", "yaml", {
      description: "The whole YAML document.",
    }),
    schemaVersion: contractField("ValidationRequest", "schemaVersion", {
      description:
        'Dialect version declared by the YAML\'s diagram: key, e.g. "1".',
    }),
    dependencySelections: contractField(
      "ValidationRequest",
      "dependencySelections",
      { description: `${SELECTIONS} Default none.` },
    ),
  };

  if (validation)
    tools.push(
      tool({
        name: "spec_validate",
        whenNot: "Markdown; use document_validate.",
        errors: ["invalid-request", "request-too-large"],
        result: "`{valid, diagnosticCount, diagnostics, meanings}`",
        operation: "`validateYaml` (contract, target-only)",
        example: { yaml: 'diagram: "1"\n', schemaVersion: "1" },
        title: "Validate diagram YAML",
        description: `Check diagram YAML with the save validator, saving nothing: {valid, diagnosticCount, diagnostics, meanings}. At most ${SPEC_DIAGNOSTICS} diagnostics, each with severity, code, stage and, when known, range (character offsets) with line and column; meanings explains their codes. schemaVersion: "1" or "2" (its diagram: key; "2" adds the root kind key); pass explicit dependencySelections when selecting registered sources. Omitted selections (or []) resolve known unregistered catalog entries from the current catalog. This check knows no document and no historical pins; diagram_write with omitted selections retains them and validates the combined closure. For kind "diagram" (a "doc": document_validate); guide verb write describes the dialect.`,
        // Writes nothing, but takes a whole document like the save routes;
        // the contract's validateYaml is a POST, mapped like a command.
        mapError: writeError,
        maxBodyBytes: MCP_BODY_BYTES,
        properties: yamlFields,
        required: ["yaml", "schemaVersion"],
        run: async ({ actor, args }) =>
          validationSummary(
            await validation.validate({
              actor,
              input: {
                yaml: args.yaml,
                schemaVersion: args.schemaVersion,
                dependencySelections: args.dependencySelections ?? [],
              },
            }),
            args.yaml,
            SPEC_DIAGNOSTICS,
          ),
      }),
      // DG-112: local MCP's spec_compile and compose_* (validation carries the
      // content engine's authoring helpers).
      ...authoringTools({
        tool,
        envelope: withEnvelope,
        reads,
        writes,
        history,
        proposals,
        validation,
        flow,
      }),
    );

  // DG-112 step 3: local MCP's component tools over DG-110's component
  // services (and the catalog, which component_create reads).
  if (components && catalog)
    tools.push(
      ...componentTools({
        tool,
        envelope: withEnvelope,
        reads,
        writes,
        proposals,
        components,
        catalog,
        flow,
        guard,
        clock,
        personalRootId,
      }),
    );

  if (layout) {
    /**
     * layout_report and diagram_render: the same arguments, access and
     * refusals over the layout service; the result's `field` (`report` or
     * `sketch`) comes back beside spec_validate's bounded validation summary.
     */
    const layoutTool = ({ field, refusals, picture = false, ...definition }) =>
      tool({
        ...definition,
        // Writes nothing; mapped like spec_validate (validateYaml). DG-343: a picture's
        // render refusal as the render routes answer it.
        mapError: picture ? diagramPictureError : writeError,
        maxBodyBytes: MCP_BODY_BYTES,
        ...(picture
          ? {
              // A picture is a render job, as chart's verb render (DG-465, DG-560).
              costFor: (args) =>
                args?.picture === true ? 6 : TOOL_COSTS[definition.name],
              longCallFor: (args) => args?.picture === true,
            }
          : {}),
        properties: {
          documentId: uuid(
            "A saved diagram's document ID; instead of yaml and schemaVersion.",
          ),
          revisionId: uuid(
            "With documentId: a revision of that document (default its head).",
          ),
          ...yamlFields,
          direction: {
            type: "string",
            enum: ["LR", "TB"],
            description:
              "Architecture only: lay out left-to-right (LR) or top-to-bottom (TB) instead of the diagram's own direction.",
          },
          detail: {
            type: "string",
            enum: ["faithful", "balanced", "simplified"],
            description:
              "Architecture only: the technical lens's detail level (default faithful, the file as written). balanced and simplified fold the deepest zones until at most 12 or 7 leaves show, or exactly the zones the root overview.fold hint names (zones[].trace detail.fold.auto or detail.fold.hint); simplified also hides subtitles and descriptions and shows each flow as one caps token. Never changes the YAML.",
          },
          ...(picture ? DIAGRAM_PICTURE_PROPERTIES : {}),
        },
        errorExtra: (state) => ({
          ...(state.refusal ?? {}),
          ...(picture ? diagramPictureExtra(state) : {}),
        }),
        run: async ({ actor, args, state }) => {
          if (picture) {
            checkPictureArguments(args);
            if (args.picture === true) {
              await guard.document(
                actor,
                args.documentId,
                "document_read_flattened",
              );
              return drawDiagramPicture({
                reads,
                diagrams,
                actor,
                args,
                state,
              });
            }
          }
          const stored = Object.hasOwn(args, "documentId");
          const issues = stored
            ? ["yaml", "schemaVersion", "dependencySelections"]
                .filter((name) => Object.hasOwn(args, name))
                .map(
                  (name) =>
                    `arguments: "${name}" cannot be combined with "documentId"`,
                )
            : [
                ...(Object.hasOwn(args, "revisionId")
                  ? ['arguments: "revisionId" needs "documentId"']
                  : []),
                ...["yaml", "schemaVersion"]
                  .filter((name) => !Object.hasOwn(args, name))
                  .map(
                    (name) =>
                      `arguments: missing "${name}" (or pass "documentId")`,
                  ),
              ];
          if (issues.length) throw new ToolArgumentError(issues);
          // DG-136: a Markdown document has no layout; refused before the
          // layout service runs.
          if (stored)
            await guard.document(
              actor,
              args.documentId,
              "document_read_flattened",
            );
          const input = stored
            ? present(args, ["documentId", "revisionId", "direction", "detail"])
            : {
                yaml: args.yaml,
                schemaVersion: args.schemaVersion,
                dependencySelections: args.dependencySelections ?? [],
                ...present(args, ["direction", "detail"]),
              };
          let result;
          try {
            result = await layout[field]({ actor, input });
          } catch (error) {
            // A typed refusal (LayoutReportError): its reason and plain
            // message are advice beside the route's invalid-request.
            if (storeCode(error) === "invalid-input" && refusals[error.reason])
              state.refusal = {
                reason: error.reason,
                message: String(error.message).slice(0, 300),
                hint: refusals[error.reason],
              };
            throw error;
          }
          return {
            // A stored revision's text comes back only as the result's
            // non-enumerable `yaml`, for positions; it is never returned.
            ...validationSummary(
              result,
              stored ? result.yaml : args.yaml,
              SPEC_DIAGNOSTICS,
            ),
            [field]: result[field] ?? null,
          };
        },
      });
    tools.push(
      layoutTool({
        name: "layout_report",
        whenNot: "an SVG sketch; use diagram_render.",
        errors: [
          "invalid-request",
          "request-too-large",
          "not-found",
          "forbidden",
        ],
        result: "`{valid, diagnosticCount, diagnostics, meanings, report}`",
        operation:
          "the layout service's `report`; with `documentId` the head or `revisionId` through `getDocument` and `getRevision`",
        example: { yaml: 'diagram: "1"\n', schemaVersion: "1" },
        title: "Layout report",
        description: `How Atlas lays out an architecture or marketecture diagram, without a browser: {valid, diagnosticCount, diagnostics, meanings, report}. Pass either documentId (optional revisionId; default the head) for a saved diagram you may edit, or yaml with schemaVersion (and dependencySelections) exactly as spec_validate takes them; direction LR or TB tries the architecture layout in that direction; detail balanced or simplified lays it out at that detail level of the technical lens. Invalid YAML returns spec_validate's diagnostics and report null. Node and label sizes are estimates (report.sizing "estimate"), so pixel values are approximate; the rules and the advisories are not. Read report.summary first, then zones[].trace (which rule decided each zone's direction and placement) and advisories[] (each with a message and, when YAML that validates today fixes it, a patch: ordered ops {op: "set" or "remove", target: a zone, node or flow id, key, value}). Loop: save with diagram_write (its result carries the summary line), call layout_report, apply one advisory's patch to the YAML, call layout_report again, and keep the change only if the report improved. Diagrams of other kinds, and diagrams above ${LAYOUT_REPORT_LIMITS.architecture} nodes, zones and flows (architecture; ${LAYOUT_REPORT_LIMITS.marketecture} for marketecture), are refused with invalid-request and a reason; so are a document of kind "doc" (Markdown: read it with document_read_flattened) and an Image asset (kind "image").`,
        field: "report",
        refusals: LAYOUT_REFUSALS,
      }),
      layoutTool({
        name: "diagram_render",
        whenNot: "the layout rules and advisories; use layout_report.",
        errors: [
          "invalid-request",
          "request-too-large",
          "not-found",
          "forbidden",
          ...DIAGRAM_PICTURE_ERRORS,
        ],
        result:
          "`{valid, diagnosticCount, diagnostics, meanings, sketch}`; with `picture: true`, `{document, revisionId, imageUrl, width, height}`",
        operation:
          "the layout service's `sketch`; with `documentId` the head or `revisionId` through `getDocument` and `getRevision`; with `picture: true` one PNG job of the private render service on exactly that revision, read back through `getDiagramRenderImage` in the person's signed-in browser",
        example: { yaml: 'diagram: "1"\n', schemaVersion: "1" },
        title: "Layout sketch",
        description: `A layout sketch of an architecture or marketecture diagram as an SVG, without a browser: {valid, diagnosticCount, diagnostics, meanings, sketch}. It is not the app's picture: it draws the layout Atlas computes (the one layout_report describes) as plain zone frames, boxes, titles, arrows and flow labels, with estimated text sizes and no icons, colours, theme or style profile. Use it when no browser is available, to check what is where: nesting, placement, flow routes, arrowheads and label positions. Whenever a browser is available, open the diagram's canvasUrl instead; the sketch is no proof of the app's styling. Pass either documentId (optional revisionId; default the head) for a saved diagram you may edit, or yaml with schemaVersion (and dependencySelections) exactly as spec_validate takes them; direction LR or TB tries the architecture layout in that direction; detail balanced or simplified draws that detail level. sketch is {kind, direction, sizing: "estimate", format: "svg", width, height, drawn: {zones, boxes, flows, labels}, unrouted (flow ids drawn as dotted straight lines because the layout could not route them), svg}: every drawn element carries data-id, the id it draws; save svg as a .svg file to look at it. Invalid YAML returns spec_validate's diagnostics and sketch null. Diagrams of other kinds, and diagrams above ${LAYOUT_REPORT_LIMITS.architecture} nodes, zones and flows (architecture; ${LAYOUT_REPORT_LIMITS.marketecture} for marketecture), are refused with invalid-request and a reason; so are a document of kind "doc" (Markdown: read it with document_read_flattened) and an Image asset (kind "image"). With picture: true it draws a saved diagram (documentId, optional revisionId) as Atlas draws it, with icons, colours and theme, and answers {document, revisionId, imageUrl, width, height}: imageUrl is a private link to the PNG for about 5 minutes that opens only in the asking person's browser where they are signed in to Atlas. Your API key cannot fetch it: give the link to the person to open. Anyone else, and anyone after it expires, gets 404 not-found; imageUrl is null when the picture could not be kept. A call answered timed-out keeps rendering: call again shortly. A render-unavailable refusal says whether a retry helps (retryable) and why (reason, hint).`,
        field: "sketch",
        refusals: SKETCH_REFUSALS,
        picture: true,
      }),
    );
  }

  // DG-181: publish a whole Personal folder to Public as a copy, over the
  // folder publication routes' adapter; the service decides everything.
  if (folderPublications) {
    const folderPublicationId = uuid("Folder publication ID.");
    const publicationEtag = etag("The folder publication's etag.");
    /** Runs a call that publishes; a story design in it is a person's. */
    const designsByPerson = async (call, refusal) => {
      try {
        return await call({ designsByPerson: true });
      } catch (error) {
        if (error instanceof DesignNeedsPersonError)
          throw new FolderDesignError(refusal);
        throw error;
      }
    };
    tools.push(
      tool({
        name: "folder_publish_preview",
        whenNot: "publishing; use folder_publish.",
        errors: ["invalid-request", "not-found", "forbidden"],
        result: "`{preview, needsPerson}`",
        operation: "`previewFolderPublication`",
        example: { folderId: "00000000-0000-4000-8000-000000000001" },
        title: "Preview folder publication",
        description:
          'What publishing a folder of the person\'s own Personal area to Public would do, without changing anything. It answers the Public folders it creates or keeps (folders), each document it creates, updates or keeps unchanged (items), earlier Public copies whose document left the folder (removed: they stay in Public), mode ("direct": the person may publish at once; "request": an owner of the Public folder or an administrator approves it) and blockers. Any blocker refuses publishing (for example unpublished-reference names a document that references something outside the folder that is not public yet; publish that first; publishing names a publication of this folder still publishing: continue or stop it first). needsPerson names the story designs it would create or update ({documentId, title}): only a person publishes those, in Atlas, so when it is not empty folder_publish refuses in mode "direct" unless leaveOut is true, and in mode "request" it files the request, which a person approves in Atlas. destinationFolderId is the Public folder to publish into; omit it to republish into the earlier publication\'s place.',
        maxBodyBytes: withEnvelope(FOLDER_PUBLICATION_BODY_BYTES),
        properties: {
          folderId: uuid("The Personal folder to publish."),
          destinationFolderId: uuid(
            "The Public folder to publish into (omit to republish).",
          ),
        },
        required: ["folderId"],
        mapError: (error) => previewError(error),
        // A read call carries no audit ID; this service asks for one all the same.
        run: async ({ actor, args }) => {
          const preview = await folderPublications.previewFolderPublication({
            actor,
            folderId: args.folderId,
            input: Object.hasOwn(args, "destinationFolderId")
              ? { destinationFolderId: args.destinationFolderId }
              : {},
            requestId: randomUUID(),
          });
          return {
            preview,
            needsPerson: preview.items
              .filter(changesDesign)
              .map((i) => ({ documentId: i.sourceDocumentId, title: i.title })),
          };
        },
      }),
      tool({
        name: "folder_publish",
        whenNot: "one document; use proposal_submit.",
        errors: [
          "invalid-request",
          "not-found",
          "forbidden",
          "precondition-failed",
          "conflict",
          "validation-failed",
          "session-read-only",
        ],
        result: "`{folderPublication, etag}`",
        operation: "`createFolderPublication`",
        example: { folderId: "00000000-0000-4000-8000-000000000001" },
        title: "Publish folder",
        description:
          'Publish a folder of the person\'s own Personal area to Public as a copy (folder_publish_preview first; confirm with the person, since everyone then sees it). The Personal folder stays the draft. When the preview\'s mode is "direct" it is published at once, in batches: a big folder answers status "publishing" with its progress, and folder_publication_continue publishes the rest; otherwise this files a request an owner of the Public folder or an administrator approves with folder_publication_approve. Refused (conflict) while the preview has blockers, unless leaveOut is true and every blocker names a document: those documents are then left out (they stay in Personal; a Public copy they already have stays as it was) and the rest is published. Only a person publishes a new or changed story design: in mode "direct" a folder that holds one (the preview\'s needsPerson) is refused with nothing published, until a person publishes it in Atlas or leaveOut leaves the design out; filing a request with one is allowed. It publishes for everyone who sees the Public folder above; a person who wants only chosen people to see a first publication (the preview\'s accessChoice) publishes it from Atlas in the browser instead. Returns the folder publication and its etag.',
        kind: "write",
        maxBodyBytes: withEnvelope(FOLDER_PUBLICATION_BODY_BYTES),
        properties: {
          folderId: uuid("The Personal folder to publish."),
          destinationFolderId: uuid(
            "The Public folder to publish into (omit to republish).",
          ),
          summary: contractField("CreateFolderPublication", "summary", {
            description: "What changed, for the approver (default empty).",
          }),
          leaveOut: contractField("CreateFolderPublication", "leaveOut", {
            description:
              'Publish without the documents the preview\'s blockers name and, in mode "direct", the story designs in needsPerson (default false). Confirm with the person first.',
          }),
        },
        required: ["folderId"],
        run: async ({ actor, args, requestId }) => {
          const { value, etag: tag } = await designsByPerson((flag) =>
            folderPublications.createFolderPublication({
              actor,
              input: {
                sourceFolderId: args.folderId,
                ...(Object.hasOwn(args, "destinationFolderId")
                  ? { destinationFolderId: args.destinationFolderId }
                  : {}),
                summary: args.summary ?? "",
                ...(args.leaveOut === true ? { leaveOut: true } : {}),
              },
              requestId,
              ...flag,
            }),
          );
          return { folderPublication: value, etag: tag };
        },
      }),
      tool({
        name: "folder_publication_list",
        whenNot: "one request; use folder_publication_get.",
        errors: ["invalid-request", "not-found", "forbidden", "invalid-cursor"],
        result: "`{folderPublications}`",
        operation: "`listFolderPublications`",
        example: { role: "reviewer" },
        title: "List folder publications",
        description:
          'Folder publications: role "requester" lists the person\'s own (newest first), role "reviewer" the open requests the person may approve or reject and the publications still publishing that the person may continue. At most 50.',
        properties: {
          role: {
            type: "string",
            enum: ["requester", "reviewer"],
            description: "Whose folder publications to list.",
          },
        },
        required: ["role"],
        run: async ({ actor, args }) => ({
          folderPublications: (
            await folderPublications.listFolderPublications({
              actor,
              role: args.role,
            })
          ).items,
        }),
      }),
      tool({
        name: "folder_publication_get",
        whenNot: "one document's published text; use folder_publication_item.",
        errors: ["invalid-request", "not-found", "forbidden"],
        result: "`{folderPublication, etag}`",
        operation: "`getFolderPublication`",
        example: {
          folderPublicationId: "00000000-0000-4000-8000-000000000007",
        },
        title: "Get folder publication",
        description:
          "One folder publication (its folders, documents and progress: how many of each are published, the batches run and why the last one failed, if it did) with its etag, for the person who asked for it or may decide it.",
        properties: { folderPublicationId },
        required: ["folderPublicationId"],
        run: async ({ actor, args }) => {
          const { value, etag: tag } =
            await folderPublications.getFolderPublication({
              actor,
              folderPublicationId: args.folderPublicationId,
            });
          return { folderPublication: value, etag: tag };
        },
      }),
      tool({
        name: "folder_publication_item",
        whenNot: "the request's progress; use folder_publication_get.",
        errors: ["invalid-request", "not-found", "forbidden"],
        result: "`{item}`",
        operation: "`getFolderPublicationItem`",
        example: {
          folderPublicationId: "00000000-0000-4000-8000-000000000007",
          documentId: "00000000-0000-4000-8000-000000000002",
        },
        title: "Read folder publication item",
        description:
          "The exact text one document of a folder publication publishes (its references to documents of the same folder already name their Public copies).",
        properties: {
          folderPublicationId,
          documentId: uuid("The source document of the item."),
        },
        required: ["folderPublicationId", "documentId"],
        run: async ({ actor, args }) => ({
          item: await folderPublications.getFolderPublicationItem({
            actor,
            folderPublicationId: args.folderPublicationId,
            documentId: args.documentId,
          }),
        }),
      }),
      tool({
        name: "folder_publication_decide",
        whenNot: "approving; use folder_publication_approve.",
        errors: [
          "invalid-request",
          "not-found",
          "forbidden",
          "precondition-failed",
          "conflict",
          "validation-failed",
          "session-read-only",
        ],
        result: "`{folderPublication, etag}`",
        operation: "`decideFolderPublication`",
        example: {
          folderPublicationId: "00000000-0000-4000-8000-000000000007",
          etag: '"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"',
          decision: "withdraw",
        },
        title: "Decide folder publication",
        description:
          'Withdraw your own folder publication request ("withdraw"), or as an approver "reject" it, under its etag: nothing is published. "stop" ends a publication still publishing (status "publishing"; its requester or an approver may): what its finished batches published stays in Public, the rest is not published, and the folder can be published again.',
        kind: "write",
        maxBodyBytes: withEnvelope(FOLDER_PUBLICATION_BODY_BYTES),
        properties: {
          folderPublicationId,
          etag: publicationEtag,
          decision: contractField("FolderPublicationDecision", "decision", {
            description:
              '"withdraw" (the requester), "reject" (an approver), or "stop" (a publication still publishing).',
          }),
          comment: contractField("FolderPublicationDecision", "comment", {
            description: "Explanation for the requester (default empty).",
          }),
        },
        required: ["folderPublicationId", "etag", "decision"],
        run: async ({ actor, args, requestId }) => {
          const { value, etag: tag } =
            await folderPublications.decideFolderPublication({
              actor,
              folderPublicationId: args.folderPublicationId,
              input: { decision: args.decision, comment: args.comment ?? "" },
              ifMatch: args.etag,
              requestId,
            });
          return { folderPublication: value, etag: tag };
        },
      }),
      tool({
        name: "folder_publication_approve",
        whenNot: "rejecting or withdrawing; use folder_publication_decide.",
        errors: [
          "invalid-request",
          "not-found",
          "forbidden",
          "precondition-failed",
          "conflict",
          "validation-failed",
          "session-read-only",
        ],
        result: "`{folderPublication, etag, idempotencyKey}`",
        operation: "`approveFolderPublication`",
        example: {
          folderPublicationId: "00000000-0000-4000-8000-000000000007",
          etag: '"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"',
        },
        title: "Approve folder publication",
        description:
          'Approve a folder publication request and publish the folder to Public (an owner of the Public folder or an administrator may); everyone with access then sees it, so confirm with the person first. A request that creates or updates a story design (an item of kind "story-template" whose action is not "unchanged") is refused with nothing published: a person approves it in Atlas. It publishes in batches: a big folder answers status "publishing" with its progress, and folder_publication_continue publishes the rest. Needs its etag. idempotencyKey (a UUID) makes retries safe; when omitted one is generated and returned, also with errors: retry with that key.',
        kind: "write",
        maxBodyBytes: withEnvelope(FOLDER_PUBLICATION_BODY_BYTES),
        properties: {
          folderPublicationId,
          etag: publicationEtag,
          comment: contractField("FolderPublicationApprove", "comment", {
            description: "Approval note (default empty).",
          }),
          idempotencyKey: uuid(
            "Retry key; reuse it to repeat the same approval safely.",
          ),
        },
        required: ["folderPublicationId", "etag"],
        errorExtra: (state) =>
          state.idempotencyKey ? { idempotencyKey: state.idempotencyKey } : {},
        run: async ({ actor, args, requestId, state }) => {
          const idempotencyKey = args.idempotencyKey ?? randomUUID();
          state.idempotencyKey = idempotencyKey;
          const { value, etag: tag } = await designsByPerson(
            (flag) =>
              folderPublications.approveFolderPublication({
                actor,
                folderPublicationId: args.folderPublicationId,
                input: { comment: args.comment ?? "" },
                ifMatch: args.etag,
                idempotencyKey,
                requestId,
                ...flag,
              }),
            { approving: true },
          );
          return { folderPublication: value, etag: tag, idempotencyKey };
        },
      }),
      tool({
        name: "folder_publication_continue",
        whenNot: "a request not yet approved; use folder_publication_approve.",
        errors: [
          "invalid-request",
          "not-found",
          "forbidden",
          "precondition-failed",
          "conflict",
          "validation-failed",
          "session-read-only",
        ],
        result: "`{folderPublication, etag}`",
        operation: "`continueFolderPublication`",
        example: {
          folderPublicationId: "00000000-0000-4000-8000-000000000007",
        },
        title: "Continue folder publication",
        description:
          'Publish the next batches of a folder publication whose status is "publishing" (an owner of the Public folder or an administrator may), and answer its progress; call it again until the status is "approved". Repeating it is safe: a finished or stopped publication is returned as it is. When progress.failure names a document, that batch was rolled back (the batches before it stay published): fix what it names and continue, or stop the publication with folder_publication_decide.',
        kind: "write",
        maxBodyBytes: withEnvelope(FOLDER_PUBLICATION_BODY_BYTES),
        properties: { folderPublicationId },
        required: ["folderPublicationId"],
        run: async ({ actor, args, requestId }) => {
          const { value, etag: tag } =
            await folderPublications.continueFolderPublication({
              actor,
              folderPublicationId: args.folderPublicationId,
              input: {},
              requestId,
            });
          return { folderPublication: value, etag: tag };
        },
      }),
    );
  }

  if (admin) {
    const gate = ({ actor }) => admin.gate({ actor });
    const adminTool = (definition) =>
      tool({ ...definition, gate, mapError: adminError });
    const personEtag = etag("The person's etag from admin_user_get.");
    tools.push(
      adminTool({
        name: "admin_users_list",
        whenNot: "finding people to mention or share with; use people.",
        errors: ["invalid-request", "not-found", "invalid-cursor"],
        result: "`AdminUserPage`",
        operation: "`listAdminUsers`",
        example: {},
        title: "Administration: people",
        description:
          "Administrators only (anyone else gets not-found): one page of people known to Atlas with status, eligibility, last sign-in, administrator role and the sign-in address where Atlas stores it.",
        properties: {
          status: {
            type: "string",
            enum: ["active", "suspended", "all"],
            description: 'Default "all".',
          },
          ...paging(),
        },
        run: async ({ actor, args }) => {
          const filters = { status: args.status ?? "all" };
          return validateAdministrationModel(
            "AdminUserPage",
            await pageOf(
              admin,
              actor,
              "admin.users.list",
              filters,
              args,
              ({ position, limit }) =>
                admin.listUsers({
                  actor,
                  status: filters.status,
                  position,
                  limit,
                }),
            ),
          );
        },
      }),
      adminTool({
        name: "admin_user_get",
        whenNot: "listing people; use admin_users_list.",
        errors: [
          "invalid-request",
          "not-found",
          "precondition-failed",
          "conflict",
          "session-read-only",
        ],
        result: "`{user, etag}`",
        operation: "`getAdminUser`",
        example: { subjectId: "00000000-0000-4000-8000-000000000008" },
        title: "Administration: person",
        description:
          "Administrators only: one person with their etag (needed to suspend, unsuspend or change the administrator role).",
        properties: { subjectId: ids.subject },
        required: ["subjectId"],
        run: async ({ actor, args }) => {
          const { value, etag: tag } = await admin.getUser({
            actor,
            subjectId: args.subjectId,
          });
          return { user: value, etag: tag };
        },
      }),
      adminTool({
        name: "admin_user_suspend",
        whenNot: "ending sessions without suspending; use admin_user_sign_out.",
        errors: [
          "invalid-request",
          "not-found",
          "precondition-failed",
          "conflict",
          "session-read-only",
        ],
        result: "`{user, etag}`",
        operation: "`suspendUser`",
        example: {
          subjectId: "00000000-0000-4000-8000-000000000008",
          etag: '"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"',
          reason: "Left Quark",
        },
        title: "Administration: suspend",
        description:
          "Administrators only: suspend a person in Atlas, ending every session and API key; the reason is audited. Confirm with the person you act for first.",
        kind: "destructive",
        maxBodyBytes: withEnvelope(ADMIN_BODY_BYTES.suspension),
        properties: {
          subjectId: ids.subject,
          etag: personEtag,
          reason: administrationField("SuspensionRequest", "reason"),
        },
        required: ["subjectId", "etag", "reason"],
        run: async ({ actor, args, requestId }) => {
          const { value, etag: tag } = await admin.suspend({
            actor,
            subjectId: args.subjectId,
            input: { reason: args.reason },
            ifMatch: args.etag,
            requestId,
          });
          return { user: value, etag: tag };
        },
      }),
      adminTool({
        name: "admin_user_unsuspend",
        whenNot: "a person who is not suspended; use admin_user_get first.",
        errors: [
          "invalid-request",
          "not-found",
          "precondition-failed",
          "conflict",
          "session-read-only",
        ],
        result: "`{user, etag}`",
        operation: "`unsuspendUser`",
        example: {
          subjectId: "00000000-0000-4000-8000-000000000008",
          etag: '"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"',
        },
        title: "Administration: lift suspension",
        description:
          "Administrators only: lift a suspension under the person's etag; they sign in again themselves.",
        kind: "write",
        properties: { subjectId: ids.subject, etag: personEtag },
        required: ["subjectId", "etag"],
        run: async ({ actor, args, requestId }) => {
          const { value, etag: tag } = await admin.unsuspend({
            actor,
            subjectId: args.subjectId,
            ifMatch: args.etag,
            requestId,
          });
          return { user: value, etag: tag };
        },
      }),
      adminTool({
        name: "admin_user_sign_out",
        whenNot: "blocking sign-in; use admin_user_suspend.",
        errors: [
          "invalid-request",
          "not-found",
          "precondition-failed",
          "conflict",
          "session-read-only",
        ],
        result: "`SignOutResult`",
        operation: "`signOutUser`",
        example: { subjectId: "00000000-0000-4000-8000-000000000008" },
        title: "Administration: sign out",
        description:
          "Administrators only: end every session and API key of a person without suspending them.",
        kind: "destructive",
        properties: { subjectId: ids.subject },
        required: ["subjectId"],
        run: async ({ actor, args, requestId }) =>
          (
            await admin.signOut({
              actor,
              subjectId: args.subjectId,
              requestId,
            })
          ).value,
      }),
      adminTool({
        name: "admin_set_administrator",
        whenNot: "folder ownership; use admin_recover_owner.",
        errors: [
          "invalid-request",
          "not-found",
          "precondition-failed",
          "conflict",
          "session-read-only",
        ],
        result: "`{user, etag}`",
        operation: "`setAtlasAdministrator`",
        example: {
          subjectId: "00000000-0000-4000-8000-000000000008",
          etag: '"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"',
          granted: true,
        },
        title: "Administration: administrator role",
        description:
          "Administrators only: grant (true) or remove (false) a colleague's Atlas administrator role under their etag. Company-group administrators cannot be changed here.",
        kind: "destructive",
        maxBodyBytes: withEnvelope(ADMIN_BODY_BYTES.administrator),
        properties: {
          subjectId: ids.subject,
          etag: personEtag,
          granted: {
            type: "boolean",
            description: "true grants, false removes.",
          },
        },
        required: ["subjectId", "etag", "granted"],
        run: async ({ actor, args, requestId }) => {
          const { value, etag: tag } = await admin.setAdministrator({
            actor,
            subjectId: args.subjectId,
            input: { granted: args.granted },
            ifMatch: args.etag,
            requestId,
          });
          return { user: value, etag: tag };
        },
      }),
      adminTool({
        name: "admin_orphaned_folders",
        whenNot: "handing a folder over; use admin_recover_owner.",
        errors: ["invalid-request", "not-found", "invalid-cursor"],
        result: "`OrphanedFolderPage`",
        operation: "`listOrphanedFolders`",
        example: {},
        title: "Administration: orphaned folders",
        description:
          "Administrators only: one page of team folders whose owners all left (or were suspended by another administrator), each with the etag for admin_recover_owner. Metadata only.",
        properties: paging(),
        run: async ({ actor, args }) =>
          validateAdministrationModel(
            "OrphanedFolderPage",
            await pageOf(
              admin,
              actor,
              "admin.orphans.list",
              {},
              args,
              ({ position, limit }) =>
                admin.listOrphanedFolders({ actor, position, limit }),
            ),
          ),
      }),
      adminTool({
        name: "admin_audit_list",
        whenNot: "a person's own history; use the document history tools.",
        errors: ["invalid-request", "not-found", "invalid-cursor"],
        result: "`AuditRecordPage`",
        operation: "`listAuditRecords`",
        example: { from: "2026-11-01T00:00:00Z" },
        title: "Administration: audit record",
        description:
          "Administrators only: one page of the audit record, oldest first, from `from` up to `to` (default and latest: five minutes ago; the page's `to` is the bound applied). action keeps rows whose action starts with that text, literally; actorId one person's rows. Every page is itself audited.",
        properties: {
          from: {
            type: "string",
            description: "ISO 8601 time; earliest row, inclusive.",
          },
          to: {
            type: "string",
            description: "ISO 8601 time; latest row, exclusive.",
          },
          action: {
            type: "string",
            minLength: 1,
            maxLength: 128,
            description:
              "Keep rows whose action starts with this text, literally.",
          },
          actorId: uuid("Keep rows written by this person."),
          ...paging(),
        },
        required: ["from"],
        run: async ({ actor, args }) => {
          // A read tool gets no audit request ID from the protocol, but
          // every page appends its own admin.audit.read row: the ID is made
          // here, server-side, one per call, as the HTTP route does.
          const requestId = randomUUID();
          const filters = {
            from: args.from,
            to: args.to ?? null,
            action: args.action ?? null,
            actorId: args.actorId ?? null,
          };
          let to;
          const page = await pageOf(
            admin,
            actor,
            "admin.audit.read",
            filters,
            args,
            async ({ position, limit }) => {
              const { to: bound, ...rest } = await admin.listAudit({
                actor,
                from: filters.from,
                to: filters.to,
                actionPrefix: filters.action,
                actorId: filters.actorId,
                position,
                limit,
                requestId,
              });
              to = bound;
              return rest;
            },
          );
          return validateAdministrationModel("AuditRecordPage", {
            ...page,
            to,
          });
        },
      }),
      adminTool({
        name: "admin_recover_owner",
        whenNot: "finding orphaned folders; use admin_orphaned_folders.",
        errors: [
          "invalid-request",
          "not-found",
          "precondition-failed",
          "conflict",
          "session-read-only",
        ],
        result: "`{recovery, etag}`",
        operation: "`recoverOwnership`",
        example: {
          folderId: "00000000-0000-4000-8000-000000000001",
          etag: '"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"',
          newOwnerId: "00000000-0000-4000-8000-000000000008",
          reason: "Owner left",
          ticketReference: "INC-1",
        },
        title: "Administration: hand over folder",
        description:
          "Administrators only: hand an orphaned team folder to a new owner (newOwnerId: their Atlas subject ID, not yourself) under the folder etag from admin_orphaned_folders; reason and ticketReference are audited.",
        kind: "destructive",
        maxBodyBytes: withEnvelope(ADMIN_BODY_BYTES.recovery),
        properties: {
          folderId: ids.folder,
          etag: etag("The folder etag from admin_orphaned_folders."),
          newOwnerId: contractField("RecoveryRequest", "newOwnerId", {
            description: "Atlas subject ID of the new owner.",
          }),
          reason: contractField("RecoveryRequest", "reason", {
            description: "Why the folder is handed over (audited).",
          }),
          ticketReference: contractField("RecoveryRequest", "ticketReference", {
            description: "Ticket or request reference (audited).",
          }),
        },
        required: [
          "folderId",
          "etag",
          "newOwnerId",
          "reason",
          "ticketReference",
        ],
        run: async ({ actor, args, requestId }) => {
          const { value, etag: tag } = await admin.recoverOwnership({
            actor,
            folderId: args.folderId,
            input: {
              reason: args.reason,
              ticketReference: args.ticketReference,
              newOwnerId: args.newOwnerId,
            },
            ifMatch: args.etag,
            requestId,
          });
          return { recovery: value, etag: tag };
        },
      }),
    );
    // DG-494: the publications featured on Home. One tool reads (no
    // publicationIds) or sets them, over the services of GET
    // /api/v1/home/featured and PUT /api/v1/admin/home/featured; the gate
    // decides before any argument is examined, so anyone else gets
    // not-found even for a malformed list. Everyone else reads featured
    // publications on their Home over HTTP only.
    if (homeFeatured)
      tools.push(
        // adminTool's gate with the featured write's own error map.
        tool({
          gate,
          name: "admin_home_featured",
          whenNot:
            "publishing or listing publications; use the library and publication tools.",
          errors: [
            "invalid-request",
            "not-found",
            "featured-not-public",
            "session-read-only",
          ],
          result: "`HomeFeatured` (`{items}`)",
          operation: "`getHomeFeatured`, `setHomeFeatured`",
          example: {
            publicationIds: ["00000000-0000-4000-8000-000000000003"],
          },
          title: "Administration: featured on Home",
          description:
            "Administrators only (anyone else gets not-found): the publications featured first in New in Public on everyone's Home, at most two, in order, each with views30d (people's views in the last 30 days). Without publicationIds it reads them; with publicationIds (zero to two distinct publication IDs, in order; [] clears) it replaces the list and answers it. Each ID must be the current publication of a document in Public that you can read, else featured-not-public and nothing changes. Setting the same list again changes nothing.",
          kind: "write",
          idempotent: true,
          retry: false,
          mapError: homeFeaturedError,
          maxBodyBytes: withEnvelope(HOME_FEATURED_BODY_BYTES),
          properties: {
            publicationIds: contractField(
              "HomeFeaturedInput",
              "publicationIds",
              {
                description:
                  "The publication IDs to feature, in order (at most two, distinct); [] clears. Omit to read.",
              },
            ),
          },
          writeFor: (args) => args.publicationIds !== undefined,
          run: ({ actor, args, requestId }) =>
            args.publicationIds === undefined
              ? homeFeatured.featured({ actor, apiKey: true })
              : homeFeatured.setFeatured({
                  actor,
                  input: { publicationIds: args.publicationIds },
                  requestId,
                }),
        }),
      );
    // DG-420: read and change a theme or story template, administrators only
    // (DG-546: the writes are aliases of design verb write).
    tools.push(
      ...designTools({
        tool,
        admin,
        reads,
        writes,
        copies,
        proposals,
        design,
        writeBodyBytes: MCP_BODY_BYTES,
      }),
    );
  }
  // DG-466: the story template JSON Schema, static, for any key holder (as
  // spec_schema): it reads no document and calls no service.
  tools.push(storyTemplateSchemaTool({ tool }));

  // DG-144: the Markdown document tools, over the same route adapters.
  if (references)
    tools.push(
      ...documentTools({
        tool,
        reads,
        writes,
        flow,
        proposals,
        references,
        catalog,
        addresses,
        personalRootId,
        readBodyBytes: READ_BODY_BYTES,
        // DG-584: find kind table also finds rows.
        tableRows,
      }),
    );
  // DG-227: the story facade (contract, read, create, from-document, write, validate, render).
  if (stories)
    tools.push(
      ...storyTools({
        tool,
        reads,
        writes,
        stories,
        flow,
        personalRootId,
        proposals,
      }),
    );
  // DG-533: the whiteboard facade (contract, read, link, create, validate, write, restore).
  tools.push(
    ...whiteboardTools({
      reads,
      writes,
      proposals,
      whiteboards,
      whiteboardMerges,
      whiteboardExports,
      stories,
      // DG-536: the name of a picture the operation image adds.
      media,
      // DG-542: copy with ids reads a picture and uploads it onto the target board.
      assets,
      personalRootId,
      appOrigin,
    }),
  );
  // DG-554: the chart facade (contract, read, render, create, validate, write, list).
  tools.push(
    ...chartTools({
      reads,
      writes,
      proposals,
      charts,
      personalRootId,
      tableRows,
    }),
  );
  // DG-584: the table facade (describe, read, write) over the row services;
  // DG-594: history and restore over the history services.
  tools.push(
    ...tableTools({
      reads,
      writes,
      proposals,
      tableRows,
      tableHistory,
      tableLive,
      tableDownloads,
      addresses,
    }),
    // DG-587: tables made together, and their templates.
    ...workbookTools({
      reads,
      writes,
      proposals,
      tableRows,
      tableDownloads,
      deletions,
      publicArea,
      personalRootId,
      addresses,
    }),
  );
  // DG-205: asset view counts; DG-379: changed since the last visit.
  if (views)
    tools.push(
      ...assetStatsTools({ tool, views }),
      ...changedSinceVisitTools({ tool, views }),
    );
  // DG-319: tags on documents and folders, over the same adapter as the
  // /api/v1/.../tags routes.
  if (tags) tools.push(...tagTools({ tool, tags }));
  // DG-211: comment threads, over the DG-203 comment services.
  if (comments)
    tools.push(...commentTools({ tool, envelope: withEnvelope, comments }));
  // DG-335: the lock facade (the draft lock routes), the thread facade
  // (suggestion accept and reject, thread read and mute) and the inbox facade
  // (the MCP inbox adapter), over the same adapters as their routes.
  tools.push(
    ...collaborationTools({
      envelope: withEnvelope,
      locks,
      comments,
      inbox,
    }),
  );
  // DG-335: the history facade (timeline list, compare, summary edits), over
  // the same adapter as the DG-212 history timeline routes.
  tools.push(...historyTools({ envelope: withEnvelope, historyTimeline }));
  // DG-335: the media facade (a document's Media folders and pictures) and
  // the people facade (mention and sharing lookups), over the same adapters
  // as their routes.
  tools.push(
    ...mediaTools({
      envelope: withEnvelope,
      media,
      fetchImage: imageFetch,
      // DG-335 E3: verbs stage (the asset services) and promote (the image asset adapter).
      assets,
      images,
    }),
    ...peopleTools({
      envelope: withEnvelope,
      comments,
      writes,
      reads,
      tableRows,
    }),
  );
  // DG-335: the design facade (the Design area, design drafts, the impact
  // report and a theme's artwork pieces), over the same services as the
  // Design routes.
  tools.push(
    ...designAreaTools({
      envelope: withEnvelope,
      writeBodyBytes: MCP_BODY_BYTES,
      personal,
      copies,
      design,
      reads,
      writes,
      proposals,
    }),
  );
  // DG-335: the comment facade (entry edit and delete, comment pictures,
  // your comment threads), the proposal facade (submitted snapshot, merge
  // preview, reconcile, one publication) and the access facade (folder
  // access preview, a shared document's owner), over the same adapters as
  // their routes.
  tools.push(
    ...commentProposalAccessTools({
      envelope: withEnvelope,
      comments,
      proposals,
      writes,
    }),
  );
  // DG-335 E2a: the activity facade (a document's activity, your activity,
  // batch view counts, Used in, your visit) over the routes' adapters, the
  // visit through the MCP reader mark adapter, and the trash facade (the
  // folders in the Trash) over the deletion adapter.
  tools.push(
    ...activityTrashTools({
      envelope: withEnvelope,
      activity,
      viewStats,
      usedIn,
      readerMarks,
      deletions,
    }),
  );
  // DG-260: the project tools, over the same adapter as /api/v1/projects.
  if (projects)
    tools.push(
      ...projectTools({
        tool,
        envelope: withEnvelope,
        readBodyBytes: READ_BODY_BYTES,
        projects,
        addresses,
      }),
    );
  // DG-256: the product tools, over the same adapter as /api/v1/products.
  if (products)
    tools.push(
      ...productTools({
        tool,
        envelope: withEnvelope,
        products,
        addresses,
      }),
    );
  // DG-335 E3: the project facade (uses, applications, people) and the product
  // facade (from-catalog), over the same adapters as their routes.
  tools.push(
    ...projectProductTools({ envelope: withEnvelope, projects, products }),
  );
  // DG-300: the person's own arrangement of Shared with me, over the same
  // adapter as /api/v1/shared/folders and /api/v1/shared/items/{id}/move.
  if (sharedArrangement)
    tools.push(
      ...sharedArrangementTools({
        tool,
        envelope: withEnvelope,
        arrangement: sharedArrangement,
      }),
    );
  // DG-313: a new Image asset from base64 data or a public https address.
  // DG-335 E3: an adapter with promoteImage but no addImage (image asset
  // services without add) backs the media facade's verb promote alone.
  if (
    images &&
    (typeof images.addImage === "function" ||
      typeof images.promoteImage !== "function")
  )
    tools.push(
      ...imageTools({ tool, envelope: withEnvelope, images, addresses }),
    );
  // DG-165: a Markdown document's Blocks, over the same adapter as the
  // /api/v1/documents/{documentId}/blocks routes.
  if (blocks)
    tools.push(...blockTools({ tool, envelope: withEnvelope, blocks }));
  // DG-388 milestone 5: a PDF or Office file imported as a private draft, as a job.
  if (
    typeof fileImports?.start === "function" &&
    typeof fileImports.status === "function"
  )
    tools.push(
      ...fileImportTools({ tool, envelope: withEnvelope, fileImports }),
    );
  // DG-592: an Excel or CSV file made into tables, over the import services.
  if (typeof tableImports?.start === "function" && importCheck)
    tools.push(
      ...spreadsheetTools({ tableImports, check: importCheck, clock }),
    );
  if (illustrationBuild)
    tools.push(
      ...illustrationTools({ tool, envelope: withEnvelope, illustrationBuild }),
    );
  // DG-315: no write changes Public without editLive; document_copy.
  const publicEdit = publicEditing({
    reads,
    proposals,
    copies,
    addresses,
    listMine: (actor) =>
      walker(actor).walk(
        reads,
        "documents.list",
        { view: "mine", folderId: null },
        ({ position, limit }) =>
          reads.listDocuments({
            actor,
            view: "mine",
            folderId: null,
            position,
            limit,
          }),
      ),
  });
  tools.push(...publicEdit.copyTool({ tool, envelope: withEnvelope }));
  // DG-383: a call on one document takes an optional title, checked as the
  // person before the tool (and the Public guard) reads or writes anything.
  const titles = approvalTitles({ reads, proposals, deletions });
  tools.splice(
    0,
    tools.length,
    ...tools.map(publicEdit.guard).map(titles.guard),
  );
  // DG-343: precondition-failed answers the current etag of the document or
  // folder the call pinned (protocol.mjs currentEtagOf).
  tools.splice(
    0,
    tools.length,
    ...tools.map((entry) => withCurrentEtag(entry, reads)),
  );
  // DG-343 (D4c): every write without its own retry key takes the generic
  // one (retry-keys.mjs; protocol.mjs runs it keyed). Before the two tools
  // below, which describe the list's schemas (hashes, group definitions).
  tools.splice(0, tools.length, ...tools.map(withRetryKey));
  tools.push(authoringCapabilitiesTool({ tool, tools }));
  // DG-334: the group catalog and the definitions of the groups not listed.
  // tools_enable takes no retry key (retry: false, groups.mjs).
  tools.push(toolsEnableTool({ tool, tools, toolGroups }));
  return tools;
}
