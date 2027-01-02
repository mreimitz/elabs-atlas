/**
 * The browser's managed API client (schema/managed-api.v1.json, docs/managed-server.md).
 *
 * - Every response body is validated by the strict guards in `guards.ts`; anything else is a
 *   `ManagedApiError` with code `invalid-response`, never partial data.
 * - Writes send the session-bound `X-CSRF-Token` from GET /api/auth/csrf. The token lives in
 *   this client's closure only (no storage, no cookie reads) and is fetched again once after a
 *   `csrf-invalid` refusal. The browser itself sends the exact same-origin `Origin` header.
 * - Commands on a mutable aggregate send the strong `ETag` the caller read as `If-Match`.
 * - Errors use the contract envelope `{error, code, requestId}`; `managedErrorMessage` turns a
 *   code into the sentence the UI shows.
 */
import {
  parseSharedArrangementFolder,
  parseSharedArrangementFolderList,
  parseSharedPlacement,
  type SharedArrangementFolder,
  type SharedPlacement,
  ManagedResponseError,
  parseCompare,
  parseCsrfToken,
  parseDeletedDocument,
  parseDeletedDocumentPage,
  parseDeletedFolder,
  parseDeletedFolderPage,
  parseCopy,
  parseComponentMatchPage,
  parseComponentReplaceResult,
  parseComponentReplacementReview,
  parseComponentStatus,
  type ComponentMatch,
  type ComponentReplaceResult,
  type ComponentReplacementReview,
  type ComponentStatus,
  parseDocument,
  parseDocumentOwner,
  type DocumentOwner,
  parseDocumentPage,
  parseErrorBody,
  parseEtag,
  parseResponseEtag,
  parseFolder,
  parseFolderPage,
  parseRenderSnapshot,
  parseRevision,
  parseRevisionPage,
  parseRecentWork,
  parseNeedsList,
  parseSinceList,
  parsePinList,
  type PinList,
  type PinType,
  parsePublishedWorkList,
  parseHomeFeatured,
  parseHomeAnnouncement,
  parseSetupFacts,
  type NeedsList,
  type SinceList,
  type PublishedWorkList,
  type HomeFeatured,
  type HomeAnnouncementAnswer,
  type SetupFacts,
  type RecentWorkItem,
  type DocumentKind,
  parseGrantPage,
  parseShareEmailResult,
  parseMovePreview,
  parseGrantsPreview,
  parsePrincipalPage,
  parsePersonalArea,
  parseCatalogArea,
  parseDesignArea,
  parseDesignSystem,
  parseDesignSystemList,
  parseFolderDesignSystem,
  parseDesignSystemNames,
  parseDesignSystemWithoutUsage,
  parseDesignDefaults,
  parsePublicArea,
  parseProposal,
  parseAssetViews,
  parseDocumentChangedSinceVisit,
  parsePublication,
  parsePublicationPage,
  parseUsedInPage,
  parseDocumentWatch,
  parseInboxPage,
  parseNotificationSettings,
  parseInboxUnread,
  parseDocumentVisit,
  type DocumentVisit,
  parseDownloadPlan,
  parseDownloadRowsPage,
  parseDownloadSetting,
  type DownloadSetting,
  parseExportRecord,
  type ExportRecord,
  type ExportRecordPart,
  parsePublishedDocument,
  parsePublishedDocumentPage,
  parseSearchResponse,
  parseSearchReferenceResponse,
  type SearchPageWithComments,
  type SearchReferencePage,
  parsePublicationSnapshot,
  parseChartRows,
  parseProposalChartRows,
  type ChartRowsResponse,
  type ProposalChartRowsResponse,
  parseReview,
  parseProposalMerge,
  type ProposalMerge,
  parseReviewProposal,
  parseReviewProposalPage,
  type FolderRole,
  type GrantPage,
  type GeneralAccessValue,
  type ShareEmailResult,
  type MovePreview,
  type GrantsPreview,
  type PersonalAreaBody,
  type CatalogAreaBody,
  type DesignAreaBody,
  type DesignSystem,
  type DesignSystemList,
  type FolderDesignSystem,
  type DesignSystemNames,
  type DesignSystemWithoutUsage,
  type DesignDefaults,
  type PublicAreaBody,
  type PrincipalDisplay,
  type Proposal,
  type ProposalStatus,
  type AssetViews,
  type DocumentChangedSinceVisit,
  type Publication,
  type UsedInPage,
  type InboxEntry,
  type NotificationEvent,
  type NotificationSettings,
  type ChangeEmailMode,
  type WatchState,
  type InboxUnread,
  type PublicationSnapshot,
  type PublishedDocument,
  type PublishedDocumentItem,
  type Review,
  type RenderSnapshot,
  type ReviewProposal,
  type DeletedDocument,
  type DeletedFolder,
  type ManagedCompare,
  type ManagedCopy,
  type ManagedDocument,
  type ManagedFolder,
  type ManagedRevision,
  type Page,
  parseDesignDraft,
  parseDesignChecksConfirmation,
  parseDesignSystemImport,
  parseDesignDraftImpact,
  parseDesignDraftPackage,
  parseDesignImpact,
  parseDesignDraftPreview,
  parseDesignPreview,
  parseDesignSamples,
  type DesignDraft,
  type DesignChecksConfirmation,
  type DesignSystemImport,
  type DesignDraftImpact,
  type DesignDraftPackage,
  type DesignImpact,
  type DesignDraftPreview,
  type DesignPreview,
  type DesignSample,
  parsePublishedTemplateContract,
  parseProposalStoryContract,
  parseStoryConsumers,
  parseStoryTemplatePanel,
  parseTemplateMigrationDetail,
  parseTemplateProposalReview,
  parseTemplateReviewStories,
  templateReviewStoriesBody,
  type PublishedTemplateContract,
  type ProposalStoryContract,
  type StoryConsumers,
  type StoryTemplatePanel,
  type TemplateMigrationDetail,
  type TemplateProposalReview,
  type TemplateReviewStories,
  parseItemTags,
  parseTagSuggestions,
  type ItemTags,
  type TagSuggestion,
  parseTableImport,
} from "./guards";
import type { TableImport } from "./table-import/import-model";
import type { TableImportChoices } from "./table-import/import-model";
import type {
  DownloadPlan,
  DownloadRow,
} from "./table-download/download-model";
import {
  parseApiKeyList,
  parseCreatedApiKey,
  type ApiKeyList,
  type ApiKeyValidity,
  type CreatedApiKey,
} from "./api-keys/guards";
import {
  parseAdminDirectory,
  parseAdminUser,
  parseAdminUserPage,
  parseAuditRecordPage,
  type AuditRecordPage,
  parseEmailInvitation,
  parseEmailInvitationCreated,
  parseEmailInvitationPage,
  type EmailInvitation,
  type EmailInvitationCreated,
  parseInvitationEmailResult,
  parseOrphanedFolderPage,
  parseRecovery,
  parseSignOutResult,
  parseStarterContent,
  parseRenderServiceStatus,
  type RenderServiceStatus,
  type StarterContent,
  type AdminDirectoryEntry,
  type AdminUser,
  type AdminUserFilter,
  type InvitationEmailResult,
  type OrphanedFolder,
  type Recovery,
  type SignOutResult,
} from "./admin/guards";
import {
  parseBulkSignOutResult,
  parseBulkSuspensionResult,
  type BulkSignedOut,
  type BulkSuspended,
} from "./admin/bulk-guards";
import { isCanonicalUuid } from "./uuid";
import { noteAuthRefusal } from "./session-end";
import {
  parseApplication,
  parseApplicationPage,
  parseCreatedProject,
  parseProjectFollow,
  parseProjectPage,
  parseProjectResolved,
  type Application,
  type ApplicationDecision,
  type ApplicationStatus,
  type CreatedProject,
  type ProjectCard,
  type ProjectFollow,
  type ProjectResolved,
} from "./project/project-guards";
import {
  parseMergePreview,
  parseMergedInto,
  parseWhiteboardMerge,
  parseWhiteboardMergeList,
  type MergePreview,
  type MergedInto,
  type WhiteboardMerge,
} from "./whiteboard-merge/merge-guards";
import {
  parseWhiteboardCombination,
  parseWhiteboardCombinePreview,
  type CombineSide,
  type WhiteboardCombination,
  type WhiteboardCombinePreview,
} from "./whiteboard-combine/combine-guards";
import {
  parseCreatedProduct,
  parseProductResolved,
  parseProductTree,
  type CreatedProduct,
  type ProductResolved,
  type ProductTreeNode,
} from "./product/product-guards";
import {
  parseProductUsesPage,
  productUsesPath,
  type ProductUsesPage,
  type ProductUsesRequest,
} from "./product/product-uses";
import {
  parseProductFromCatalogCreated,
  type CreateProductFromCatalogInput,
  type ProductFromCatalogCreated,
} from "./product-from-catalog";
import type {
  BrandColours,
  ProjectStage,
  ProjectType,
  RefusedProblem,
} from "./guards";
import {
  parseHistoryCompare,
  type HistoryCompare,
} from "../history/compare/compare-data";
import { parseApprovalCharts, type ApprovalCharts } from "./approval-charts";
import {
  parseFolderPublication,
  parseFolderPublicationItemSnapshot,
  parseFolderPublicationList,
  parseFolderPublicationPreview,
  type FolderPublication,
  type FolderPublicationItemSnapshot,
  type FolderPublicationPreview,
  type FolderPublicationSummary,
} from "./folder-publications";
import { parseStagedAsset, type StagedAsset } from "./document-assets";
import { parseMcpSkills, type McpSkills } from "./mcp-skills";
import {
  parseFileImport,
  parseFileImportService,
  type FileImport,
} from "./file-import";
import {
  markdownImportForm,
  parseMarkdownImport,
  type ImportUpload,
  type MarkdownImport,
} from "./markdown-import";
import {
  parsePublicationImages,
  parseRevisionImages,
  type LinkedImage,
} from "./image-asset-page";
import {
  parseMediaFolder,
  parseMediaItem,
  parseMediaListing,
  type MediaFolder,
  type MediaItem,
  type MediaListing,
} from "./document-media";
import {
  parseBlockDetail,
  parseBlockListing,
  parseBlockSaved,
  parseBlockSummary,
  type BlockDetail,
  type BlockListing,
  type BlockSaved,
  type BlockSummary,
  type CreateBlockInput,
} from "./document-blocks";
import {
  defaultUploadTransport,
  UPLOAD_NETWORK_MESSAGE,
  UploadNetworkError,
  type UploadTransport,
} from "./upload-transport";
import {
  parseDocumentReferences,
  type DocumentReferences,
  type PublicationView,
  type RevisionView,
} from "./document-embeds";

export class ManagedApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly requestId: string | null = null,
    /** A refused story save's problems, each naming its slide (`RefusedProblem`). */
    readonly problems: readonly RefusedProblem[] = [],
    /** DG-525: the named refusal rule the server answered (`rule`), else null. */
    readonly rule: string | null = null,
    /** DG-591: the column a `view-uses-internal` refusal names, else null. */
    readonly column: string | null = null,
    /** DG-592: the other import that is still running, else null. */
    readonly runningImport: {
      importId: string;
      folderId: string;
    } | null = null,
    /** DG-592: the parts of a file the server misses, else none. */
    readonly missingParts: readonly number[] = [],
    /** DG-593: why a chart is `too-large-to-draw` (`rows` or `time`), else null. */
    readonly reason: string | null = null,
    /** DG-610: the colours a `brand-colours-left` refusal names, else null. */
    readonly brandColours: BrandColours | null = null,
  ) {
    super(message);
    this.name = "ManagedApiError";
  }

  /** The contract marks both 503 codes and 429 as retryable. */
  get retryable(): boolean {
    return (
      this.code === "session-read-only" ||
      this.code === "service-unavailable" ||
      this.code === "capacity-exceeded" ||
      this.code === "network"
    );
  }
}

export const MANAGED_ERROR_MESSAGES = {
  // DG-588: the person said no to showing a private row in Public (or could not be asked).
  "needs-confirmation": "Not saved. Public shows the same rows as before.",
  "session-read-only": "Editing is paused, try again later.",
  "authentication-required":
    "Your session has ended. Sign in again to continue.",
  "csrf-invalid":
    "Atlas could not confirm this request. Reload the page and try again.",
  "not-found": "This item does not exist or you no longer have access to it.",
  forbidden: "You do not have permission to do this.",
  conflict: "This changed while you were working. Reload and try again.",
  "precondition-failed":
    "Someone changed this since you opened it. Reload and try again.",
  "precondition-required":
    "Someone changed this since you opened it. Reload and try again.",
  "invalid-cursor": "The list changed. Load it again from the start.",
  "capacity-exceeded": "Atlas is busy right now. Try again in a moment.",
  "service-unavailable": "The Atlas service is unavailable. Try again later.",
  // Owner report 2026-10-21: Atlas lost the person's Microsoft sign-in (`signInAgainUrl`).
  "directory-sign-in-required":
    "Atlas needs you to sign in again before it can look people up in the Microsoft directory.",
  "request-too-large": "This is too large to send.",
  "invalid-request": "Atlas refused this request.",
  "validation-failed": "Atlas could not accept this because it is not valid.",
  "invalid-response": "The Atlas service returned an unexpected response.",
  network:
    "Atlas could not reach the server. Check your connection and try again.",
  // DG-157: the document Media folder.
  "media-in-use":
    "This picture is used in the document. Remove it from the text first.",
  "media-name-taken": "Another item in this folder already has that name.",
  "media-full": "This document's Media folder is full.",
  "media-move-invalid":
    "A folder can't be moved into itself or nested more than four levels deep.",
  // DG-536: a picture from a link.
  "link-not-public": "This link is not a public image link.",
  "link-unreachable": "The image could not be fetched. Try again.",
  // DG-165: a document's Blocks (the contract's sentences).
  "block-title-taken":
    "Another block of this document already has this title. Choose another title.",
  "blocks-full":
    "This document cannot hold more blocks. Delete blocks it no longer needs, then try again.",
  "block-in-use":
    "This block is used in the document's saved text. Remove it from the text and save, then delete it.",
} as const;

/**
 * DG-525: the sentence for a refusal that names its rule (the contract's `Error.rule`). Each says
 * what the person does next, which the code's own sentence ("Reload and try again") would not.
 */
export const MANAGED_RULE_MESSAGES = {
  "public-projects-only":
    "The top of Public/Projects holds only projects. Put this in a project's folder, or create a project.",
  "revision-already-proposed":
    "This version is already waiting for review. Wait for the decision, or save a new version and propose that.",
  "title-too-long":
    "This document's title is longer than Atlas allows (512 characters). Rename it, then propose it again.",
  "design-package-member":
    "This design belongs to a theme package. Propose the theme package, and your change goes with it.",
  // DG-609: a design system started from a file.
  "import-unconfirmed":
    "This design system has imported values still marked Check this. Confirm them, then send it again.",
  "import-checks-confirm-only":
    "A Check this mark leaves only when you confirm it. Use Confirm on the value.",
  "import-format-unavailable":
    "Atlas cannot read this kind of file here yet. Import a DESIGN.md file instead.",
  // DG-610: what the workspace's brand settings keep out of Public.
  "off-brand-public":
    "This workspace keeps off-brand files out of Public. Switch each one back to its design system first, or keep it outside Public. Before you move a published file there, publish the corrected version.",
  "folder-design-system-public":
    "This workspace keeps folder design systems out of Public. Choose one of the workspace's official designs, or keep it outside Public.",
  "public-move-refused":
    "Something in what you move may not go to Public in this workspace, so it was not moved. Choose a folder outside Public.",
  "public-move-trashed":
    "Something in the Trash of what you move may not go to Public in this workspace, so it was not moved. Restore that item. Then move it somewhere else, or correct it and publish it again; for a folder, remove or change its design system. Then try this move again.",
} as const;

const COLOURS_LEFT = "Colours outside the design system are still in the text";

/**
 * DG-610: the `brand-colours-left` sentence. It is also the save banner and the header status, so
 * it names only the first values, each shortened; Properties lists them all from the text. The
 * values are other people's text, so they are only ever part of a sentence.
 */
function coloursSentence(colours: BrandColours | null): string {
  const values = colours?.values ?? [];
  const named = values.slice(0, 3).map((value) => {
    const letters = Array.from(value);
    return JSON.stringify(
      letters.length > 40 ? `${letters.slice(0, 40).join("")}…` : value,
    );
  });
  const more = colours?.more || values.length > named.length;
  const list = named.length
    ? `: ${named.join(", ")}${more ? ", and more" : ""}`
    : "";
  return `${COLOURS_LEFT}${list}. Change or remove each of them in the source to save it on brand.`;
}

/** DG-610: whether a failed save's message is that refusal. */
export const isColoursLeft = (message: string): boolean =>
  message.startsWith(COLOURS_LEFT);

/**
 * DG-610: what `off-brand-public` says of a file whose brand line cannot be read: it is neither on
 * nor off brand. Told apart by how the server's own sentence begins (http.mjs `BRAND_CASES`).
 */
const BRAND_LINE_CASES = [
  [
    "The brand line of an asset cannot be read",
    "The brand line of a file is wrong, so Atlas cannot tell whether the file is on brand. It stays out of Public. Open the file’s source and remove the line that starts with “brand”, or correct it, then try again. Before you move a published file to Public, publish the corrected version.",
  ],
  [
    "The text of an asset cannot be read",
    "A file’s source has errors, so Atlas cannot tell whether the file is on brand. It stays out of Public. Open the file’s source and fix the errors, then try again. Before you move a published file to Public, publish the corrected version.",
  ],
] as const;

/** DG-610: the two refusals of a save about the brand line, and the Public one it can cause. */
function brandSentence(error: ManagedApiError): string | null {
  if (error.rule === "off-brand-public")
    return (
      BRAND_LINE_CASES.find(([start]) =>
        error.message.startsWith(start),
      )?.[1] ?? null
    );
  // The server's own sentence says how the line is written.
  if (error.rule === "brand-line-invalid") return serverSentence(error);
  return error.rule === "brand-colours-left"
    ? coloursSentence(error.brandColours)
    : null;
}

/** A contract error code: lowercase words joined by hyphens. */
const ERROR_CODE = /^[a-z0-9][a-z0-9-]{0,63}$/;

/**
 * The sentence for an error code. An unknown (future) code names itself rather than reading as
 * an outage (owner report 2026-10-21: the generic sentence hid what went wrong).
 */
export function managedCodeMessage(code: string): string {
  const known = (MANAGED_ERROR_MESSAGES as Record<string, string>)[code];
  if (known) return known;
  return ERROR_CODE.test(code)
    ? `Atlas could not finish this request (${code}).`
    : MANAGED_ERROR_MESSAGES["service-unavailable"];
}

/** The managed server's sentence for a 503 whose failing part it does not name. */
const GENERIC_OUTAGE = "Managed services are unavailable.";

/**
 * The server's own sentence, when it sent one in the contract's envelope (which always carries a
 * request ID): an outage that names the failing part, or a code this page does not know.
 */
function serverSentence(error: ManagedApiError): string | null {
  if (error.requestId === null) return null;
  const text = error.message.trim();
  if (!text || text.length > 300 || text === GENERIC_OUTAGE) return null;
  return text;
}

/**
 * An outage's sentence ends with the first part of its request ID, the key of the server's
 * `request-failed` log entry, so the person can say which failure they saw.
 */
function withReference(sentence: string, error: ManagedApiError): string {
  if (error.status < 500 || error.requestId === null) return sentence;
  return `${sentence} Reference ${error.requestId.slice(0, 8)}.`;
}

/** By name too: an area source or test may construct the error in another module graph. */
export function isManagedApiError(error: unknown): error is ManagedApiError {
  return (
    error instanceof ManagedApiError ||
    (error instanceof Error &&
      error.name === "ManagedApiError" &&
      typeof (error as { code?: unknown }).code === "string")
  );
}

/**
 * True when Atlas holds no Microsoft sign-in for the caller (403 `directory-sign-in-required`):
 * signing in again (`loginUrl`) restores directory lookups, so the UI offers that button.
 */
export function needsDirectorySignIn(error: unknown): boolean {
  return (
    isManagedApiError(error) && error.code === "directory-sign-in-required"
  );
}

/**
 * The sentence the UI shows for any thrown value: what actually failed, as far as it is known
 * (owner report 2026-10-21).
 */
export function managedErrorMessage(error: unknown): string {
  if (isManagedApiError(error)) {
    const branded = brandSentence(error);
    if (branded) return branded;
    // A named rule says what to do about it (DG-525).
    const ruled =
      typeof error.rule === "string" &&
      Object.hasOwn(MANAGED_RULE_MESSAGES, error.rule)
        ? MANAGED_RULE_MESSAGES[
            error.rule as keyof typeof MANAGED_RULE_MESSAGES
          ]
        : null;
    if (ruled) return ruled;
    // 422 carries the server's own non-leaking validation sentence.
    if (error.code === "validation-failed" && error.message)
      return error.message;
    const known = (MANAGED_ERROR_MESSAGES as Record<string, string>)[
      error.code
    ];
    // An outage the server named (its database, the Microsoft directory, a save at the same
    // moment), or a code this page does not know: the server's sentence.
    const own =
      error.code === "service-unavailable" || !known
        ? serverSentence(error)
        : null;
    if (own) return withReference(own, error);
    // No envelope at all (a proxy or gateway answered): say so, with the HTTP status.
    if (
      error.code === "service-unavailable" &&
      error.requestId === null &&
      error.status >= 500
    )
      return `The Atlas service did not answer (HTTP ${error.status}). Try again in a moment.`;
    const sentence = managedCodeMessage(error.code);
    // A known state (read-only grace, a busy server) needs no reference.
    return error.code === "service-unavailable" || !known
      ? withReference(sentence, error)
      : sentence;
  }
  if (error instanceof DOMException && error.name === "AbortError") return "";
  // A failure inside this page: its own message, which carries no server data.
  if (error instanceof Error && error.message.trim())
    return `Atlas hit an unexpected problem: ${error.message.trim().slice(0, 200)}`;
  return MANAGED_ERROR_MESSAGES["service-unavailable"];
}

/**
 * A content refusal's sentences under the dialog's own "This cannot be published yet" title: the
 * server's lead ("This story cannot be published.") would say it twice, so the alert starts at
 * what is wrong ("Stop 3, “Pricing”: the content area is empty.", P12). A refusal that is only its
 * lead stays whole.
 */
export function refusalDetail(message: string): string {
  const rest = message
    .replace(/^This [^.:]*cannot be published(?: yet)?\.\s*/, "")
    .trim();
  return rest || message;
}

/** The managed server's sentence for a 409 that gives no particular reason. */
const PLAIN_CONFLICT = "Request conflicts with current state.";

/**
 * The server's own sentence for a 409 that explains its refusal, else null: a catalog file that
 * another Public catalog entry already provides, or a catalog file outside Public/Catalog that a
 * proposed diagram uses (DG-129). Reloading changes neither, so the hosted sentence for
 * `conflict` ("Reload and try again") would mislead.
 */
export function explainedConflict(error: unknown): string | null {
  return isManagedApiError(error) &&
    error.status === 409 &&
    error.code === "conflict" &&
    error.message &&
    error.message !== PLAIN_CONFLICT
    ? error.message
    : null;
}

/** The server refused a list cursor: the listing must restart from its first page. */
export function isInvalidCursor(error: unknown): boolean {
  return isManagedApiError(error) && error.code === "invalid-cursor";
}

export function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

/** `listProjects` query (RS-23 contract §4): every filter of the Projects board (DG-261). */
export interface ListProjectsQuery extends ListOptions {
  scope?: "all" | "mine" | "contributing" | "following";
  q?: string;
  type?: ProjectType;
  tag?: string;
  /** A product's document id. */
  product?: string;
  /** An owner's subject id. */
  owner?: string;
  /** `true` adds archived projects; a `stage` filter shows them anyway. */
  archived?: boolean;
  stage?: ProjectStage;
}

/** `setProjectStage` body (RS-23 contract §4): a reason only with `archived`. */
export interface ProjectStageInput {
  stage: ProjectStage;
  reason?: string;
}

/** `decideApplication` body (RS-23 §4): a comment only with `decline`. */
export interface ApplicationDecisionInput {
  decision: ApplicationDecision;
  comment?: string;
}

/** `listApplications` query (RS-23 §4). */
export interface ListApplicationsQuery extends ListOptions {
  status?: ApplicationStatus;
}

/** `createProject` body (RS-23 §4). */
export interface CreateProjectInput {
  parentFolderId: string;
  name: string;
  slug: string;
  type: ProjectType;
  summary?: string;
}

/** `createProduct` body (DG-256, RS-22 §6). */
export interface CreateProductInput {
  parentFolderId: string;
  name: string;
  slug: string;
  summary?: string;
}

/** `listProducts` query (DG-256, RS-22 §6): below Public › Products unless `root` says where. */
export interface ListProductsQuery {
  root?: string;
  /** Levels below the root, 1 to 16; the whole tree when absent. */
  depth?: number;
  signal?: AbortSignal;
}

export interface Tagged<T> {
  value: T;
  etag: string;
}

export interface ListOptions {
  cursor?: string | null;
  limit?: number;
  signal?: AbortSignal;
}

/** DG-625: `getDesignArea`'s options; `include: "designs"` asks for the sections' designs. */
export interface DesignAreaOptions extends ListOptions {
  include?: "designs";
}

/**
 * DG-499: the filters of `GET /api/v1/admin/audit`. `from` and `to` are ISO 8601 date-times;
 * `action` is a literal prefix of the row's action; `actorId` a person's subject ID.
 */
export interface AuditQuery {
  from: string;
  to?: string | null;
  action?: string | null;
  actorId?: string | null;
}

export type DocumentView = "mine" | "shared-drafts";

/** What a document page shows, for its visit: a publication, or a revision of the head. */
export type VisitSource = { publicationId: string } | { revisionId: string };

/** DG-205: where a visit came from; the server treats a missing one as `viewer`. */
export type ViewSource =
  "viewer" | "presentation" | "review" | `embed:${string}`;

/**
 * `CreateExportRecordRequest` (DG-141): the export the browser rendered. Exactly one of
 * `revisionId` or `publicationId`; `partsView` is the references view it rendered (default
 * `live`); `audience` is the document's front matter audience; `parts` is `exportPartSet` of the
 * references it rendered.
 */
export type CreateExportRecordInput = {
  format: "pdf" | "markdown";
  audience: "internal" | "customer";
  parts: readonly ExportRecordPart[];
} & (
  | { revisionId: string; partsView?: "live" | "pinned" }
  | { publicationId: string; partsView?: "live" | "approved" }
);

/** DG-591: what a table's or a workbook's download asks for; `view` for a table only. */
export interface DownloadRequest {
  format: "html" | "xlsx" | "csv" | "pdf";
  columns: "view" | "all";
  audience: "internal" | "customer";
  view?: string;
}

/** DG-591: one page of rows; `workbook` names the workbook the file is of. */
export type DownloadRowsRequest = DownloadRequest & {
  workbook?: string;
  cursor?: string;
};

/** DG-591: the switch and its tag; no tag where a document holding this one decides. */
export interface DownloadSettingRead {
  value: DownloadSetting;
  etag: string | null;
}

/** DG-226: what `createStoryPdf` prints; both optional (owner decision 2026-11-20). */
export interface CreateStoryPdfInput {
  /** The route's id (`manifest.routes[].id`); the default route without it. */
  readonly route?: string;
  /** The head revision, for a draft; the publication without it. */
  readonly revisionId?: string;
}

/** DG-226: a story's PDF and the name the server gave it. */
export interface StoryPdf {
  readonly blob: Blob;
  readonly filename: string;
}

/** DG-542: a place on a whiteboard, as the whiteboard scope grammar names it. */
export type WhiteboardExportScope =
  | { readonly type: "board" }
  | {
      readonly type: "frame" | "object" | "layout" | "step";
      readonly id: string;
    }
  | { readonly type: "area"; readonly name: string }
  | {
      readonly type: "rect";
      readonly rect: {
        readonly x: number;
        readonly y: number;
        readonly w: number;
        readonly h: number;
      };
    };

/**
 * DG-542: what `createWhiteboardExport` draws: a PNG of one place at a scale, or a PDF of frames
 * and steps in the order given; either in the light or the dark theme.
 */
export type CreateWhiteboardExportInput =
  | {
      readonly format: "png";
      readonly theme: "light" | "dark";
      readonly scope: WhiteboardExportScope;
      readonly scale: 1 | 2 | 3;
    }
  | {
      readonly format: "pdf";
      readonly theme: "light" | "dark";
      readonly pages: readonly (
        { readonly frame: string } | { readonly step: string }
      )[];
    };

/** DG-542: a whiteboard's PNG or PDF and the name the server gave it. */
export interface WhiteboardExportFile {
  readonly blob: Blob;
  readonly filename: string;
}

/**
 * DG-58: one diagram download (the picture, Copy as PNG, the interactive page). DG-560: or one of
 * a chart, which alone may also be a `pdf`.
 */
export type CreateDownloadRecordInput = {
  format: "png" | "svg" | "html" | "pdf";
} & ({ revisionId: string } | { publicationId: string });

/**
 * `CreateFolder` with explicit owners (everywhere outside the caller's own Personal tree). The
 * contract requires each owner to hold the matching `folder-owner` grant in `grants`.
 */
export interface CreateFolderInput {
  parentId: string | null;
  name: string;
  accessMode: "inherited" | "restricted";
  owners: OwnerSelection[];
  grants: GrantInput[];
}

/** `OwnerSelection`: a user by directory identity in the caller's tenant. */
export interface OwnerSelection {
  type: "user";
  tenantId: string;
  objectId: string;
}

/** `searchPrincipals` query: the text, optionally one principal type, and paging. */
export interface PrincipalSearch extends ListOptions {
  query: string;
  type?: "user" | "group";
  /** DG-276: a search for this shared document's new owner, which its own owner may run. */
  documentId?: string;
}

/**
 * A subfolder inside the caller's own Personal tree. No `owners`: `CreateFolder.owners` is
 * optional, and the server defaults the owner to the caller only when the parent is in the
 * caller's own Personal tree (elsewhere it refuses: a team folder 400, a colleague's Personal
 * 404). Used only through a ready Personal area, which the interim source never reports.
 */
export interface CreatePersonalFolderInput {
  parentId: string;
  name: string;
  accessMode: "inherited";
  grants: [];
}

/** Contract `CreateCopy`; the destination is omitted, so the copy lands in Personal. */
export interface CreateCopyInput {
  sourcePublicationId: string;
  title?: string;
  /** DG-584: a table's copy names its rows; any other kind's never does. */
  rows?: "with" | "empty";
}

/**
 * Contract `PromoteImage` (DG-145): an image the source Markdown document's next save would
 * accept, the destination folder, and the descriptor's title (1-500 characters), alt (up to
 * 1,000), caption (up to 2,000) and credit (up to 500). Absent optional fields are not sent.
 */
export interface PromoteImageInput {
  assetId: string;
  folderId: string;
  title: string;
  alt?: string;
  caption?: string;
  credit?: string;
}

/** Contract `SourceSelection`: an exact revision or a publication. */
export type SourceSelection =
  | { type: "revision"; documentId: string; revisionId: string }
  | { type: "publication"; publicationId: string };

/**
 * Contract `DependencySelection`, diagram form: the exact source a `ws/` reference resolves to.
 * The catalog form is completed by the server from the built-in catalog and never sent here.
 */
export interface DiagramDependencySelection {
  kind: "diagram";
  reference: string;
  source: SourceSelection;
}

export interface CreateDocumentInput {
  folderId: string;
  title: string;
  kind: "diagram" | "component" | "doc" | "whiteboard" | "chart" | "table";
  yaml: string;
  schemaVersion: string;
  dependencySelections: DiagramDependencySelection[];
}

/** DG-574: a new chart that belongs to a document, story or whiteboard; it takes its folder. */
export interface CreateOwnedChartInput extends Omit<
  CreateDocumentInput,
  "folderId" | "kind"
> {
  parentDocumentId: string;
  kind: "chart";
}

/** DG-227 `CreateStory`: the server supplies the kind, schema version and pins. */
export interface CreateStoryInput {
  folderId: string;
  title: string;
  yaml: string;
}

export interface RestoreInput {
  revisionId: string;
  expectedRevisionId: string;
  summary: string;
}

/**
 * SaveRevision as the browser editor sends it. The full `dependencySelections` replacement and
 * asset links are left out, so the server keeps the parent revision's pins. `reviewBasePublicationId`
 * is sent only when present (a shared document's current publication, or `null` when it has none).
 */
export interface SaveRevisionInput {
  expectedRevisionId: string;
  yaml: string;
  schemaVersion: string;
  summary: string;
  reviewBasePublicationId?: string | null;
  /**
   * DG-110: exact pins for `ws/` references the parent revision does not pin yet. The server keeps
   * every inherited pin, authorizes each added source as on create and refuses a reference that
   * is already pinned. Sent only when present.
   */
  addedDependencySelections?: DiagramDependencySelection[];
  /**
   * DG-534: earlier revisions of this whiteboard (at most 8) that declare what the save brings
   * back after a saved delete. Sent only when present.
   */
  returnedFromRevisionIds?: string[];
  /**
   * DG-585: a table save renaming choice options, in order: the rows holding each old word get
   * the new one in the save's own transaction. Sent only when present.
   */
  renameOptions?: { key: string; from: string; to: string }[];
}

export interface UploadOptions {
  signal?: AbortSignal;
  /** Bytes of the request sent so far, and the total (0 when unknown). */
  onProgress?: (sent: number, total: number) => void;
}

export interface UploadMediaPictureInput {
  file: Blob;
  name: string;
  contentType: string;
  /** Absent or `null` files the picture at the Media top level. */
  folderId?: string | null;
}

export interface ManagedClient {
  /** `GET /api/v1/documents/{id}/media` (DG-157): folders, pictures, limits and write access. */
  listDocumentMedia(
    documentId: string,
    signal?: AbortSignal,
  ): Promise<MediaListing>;
  /**
   * `POST /api/v1/documents/{id}/media/items` (DG-157): files one picture, multipart, with no
   * If-Match. 201 with the item and its ETag; progress is reported where the browser allows.
   */
  uploadMediaPicture(
    documentId: string,
    input: UploadMediaPictureInput,
    options?: UploadOptions,
  ): Promise<Tagged<MediaItem>>;
  /**
   * `POST /api/v1/documents/{id}/media/items/from-link` (DG-536): the server downloads the picture
   * behind a public link and files it as `uploadMediaPicture` does. 201 with the item and its ETag.
   */
  importMediaPicture(
    documentId: string,
    input: { url: string; name: string; folderId?: string | null },
    signal?: AbortSignal,
  ): Promise<Tagged<MediaItem>>;
  createMediaFolder(
    documentId: string,
    input: { name: string; parentId: string | null },
  ): Promise<Tagged<MediaFolder>>;
  updateMediaFolder(
    documentId: string,
    folderId: string,
    patch: { name?: string; parentId?: string | null },
    etag: string,
  ): Promise<Tagged<MediaFolder>>;
  deleteMediaFolder(
    documentId: string,
    folderId: string,
    etag: string,
  ): Promise<void>;
  updateMediaItem(
    documentId: string,
    itemId: string,
    patch: { name?: string; folderId?: string | null },
    etag: string,
  ): Promise<Tagged<MediaItem>>;
  deleteMediaItem(
    documentId: string,
    itemId: string,
    etag: string,
  ): Promise<void>;
  /**
   * `GET /api/v1/documents/{id}/blocks` (DG-165, `listBlocks`): the document's Blocks, limits and
   * write access, without paging or an ETag.
   */
  listDocumentBlocks(
    documentId: string,
    signal?: AbortSignal,
  ): Promise<BlockListing>;
  /**
   * `GET .../blocks/{blockId}` (`getBlock`): the block with its definition. Without `revisionId` a
   * writer gets the latest block revision (the editor and preview draw it); with one, the block
   * revision that document revision pins (a publication draws it). `etag` is the live block's,
   * absent for a reader and a deleted block.
   */
  getBlock(
    documentId: string,
    blockId: string,
    options?: { revisionId?: string; signal?: AbortSignal },
  ): Promise<{ value: BlockDetail; etag: string | null }>;
  /** `POST .../blocks` (`createBlock`): 201 with the block and its ETag, no If-Match. */
  createBlock(
    documentId: string,
    input: CreateBlockInput,
  ): Promise<Tagged<BlockSaved>>;
  /** `PUT .../blocks/{blockId}` (`updateBlock`): the whole new definition, under If-Match. */
  updateBlock(
    documentId: string,
    blockId: string,
    definition: string,
    etag: string,
  ): Promise<Tagged<BlockSaved>>;
  /** `PATCH .../blocks/{blockId}` (`renameBlock`): the title only, under If-Match. */
  renameBlock(
    documentId: string,
    blockId: string,
    title: string,
    etag: string,
  ): Promise<Tagged<BlockSummary>>;
  /** `DELETE .../blocks/{blockId}` (`deleteBlock`): 204, under If-Match. */
  deleteBlock(documentId: string, blockId: string, etag: string): Promise<void>;
  listFolders(options?: ListOptions): Promise<Page<ManagedFolder>>;
  getFolder(id: string, signal?: AbortSignal): Promise<Tagged<ManagedFolder>>;
  listDocuments(
    query: { view: DocumentView; folderId?: string } & ListOptions,
  ): Promise<Page<ManagedDocument>>;
  getDocument(
    id: string,
    signal?: AbortSignal,
  ): Promise<Tagged<ManagedDocument>>;
  // --- DG-543: merging one whiteboard into another ---
  /** `GET .../documents/{id}/whiteboard-merge-preview?targetDocumentId=`: what the merge would do. */
  previewWhiteboardMerge(
    sourceDocumentId: string,
    targetDocumentId: string,
    signal?: AbortSignal,
  ): Promise<MergePreview>;
  /** `POST /whiteboard-merges`: starts (or continues) the merge and runs its stages. */
  startWhiteboardMerge(
    sourceDocumentId: string,
    targetDocumentId: string,
  ): Promise<WhiteboardMerge>;
  /** `GET /whiteboard-merges/{mergeId}`: the merge's record. */
  getWhiteboardMerge(
    mergeId: string,
    signal?: AbortSignal,
  ): Promise<WhiteboardMerge>;
  /** `POST /whiteboard-merges/{mergeId}/resume`: runs the stages still waiting. */
  resumeWhiteboardMerge(mergeId: string): Promise<WhiteboardMerge>;
  /** `POST /whiteboard-merges/{mergeId}/abandon`: stops it; what moved stays. */
  abandonWhiteboardMerge(mergeId: string): Promise<WhiteboardMerge>;
  /** `GET .../documents/{id}/whiteboard-merges`: the board's unfinished merges. */
  listWhiteboardMerges(
    documentId: string,
    signal?: AbortSignal,
  ): Promise<WhiteboardMerge[]>;
  /** `GET .../documents/{id}/whiteboard-merged-into[?scope=]`: where a retired board went. */
  whiteboardMergedInto(
    documentId: string,
    scope?: unknown,
    signal?: AbortSignal,
  ): Promise<MergedInto>;
  // --- end DG-543 ---
  /**
   * DG-338: opens the change stream (`GET /api/v1/events`, `subscribeEvents`) and hands back the
   * open response, whose body the caller reads as Server-Sent Events (`change-stream.ts`).
   * `lastEventId` is the last resume ID received, sent as `Last-Event-ID`. A refusal throws a
   * `ManagedApiError` as every read does (503 `events-disabled` while the stream is off).
   */
  openEvents(
    lastEventId: string | null,
    signal: AbortSignal,
  ): Promise<Response>;
  listRevisions(
    documentId: string,
    options?: ListOptions,
  ): Promise<Page<ManagedRevision>>;
  /**
   * `GET /me/recent` (DG-487): what the signed-in person, or an assistant acting as them, worked
   * on and opened last, newest first, one row per document. `by: "assistant"` keeps assistant edits.
   */
  listRecent(
    query?: {
      kind?: DocumentKind;
      by?: "assistant";
    } & ListOptions,
  ): Promise<Page<RecentWorkItem>>;
  /** `GET /me/needs` (DG-488): what still waits on the caller, one row per cause. */
  listNeeds(signal?: AbortSignal): Promise<NeedsList>;
  /** `GET /me/since?limit=` (DG-488): what changed around the caller after their mark; `limit` 1 to 20. */
  listSince(options?: {
    limit?: number;
    signal?: AbortSignal;
  }): Promise<SinceList>;
  /** `GET /me/published?limit=` (DG-495): the caller's publications, most viewed first; `limit` 1 to 10 (default 3). */
  listMyPublished(options?: {
    limit?: number;
    signal?: AbortSignal;
  }): Promise<PublishedWorkList>;
  /** `POST /me/home/seen` (DG-488, 204): moves the caller's mark to now. */
  markHomeSeen(): Promise<void>;
  claimGuideVisit(signal?: AbortSignal): Promise<boolean>;
  /** `GET /me/pins` (DG-493): the caller's pinned folders and documents, in their order. */
  getMyPins(signal?: AbortSignal): Promise<PinList>;
  /**
   * `PUT /me/pins` (DG-493): replaces the whole ordered list (at most eight) and answers it as
   * `getMyPins` does; a target the caller can no longer read is dropped from the answer.
   */
  setMyPins(
    pins: readonly { type: PinType; id: string }[],
    signal?: AbortSignal,
  ): Promise<PinList>;
  /** `GET /home/featured` (DG-494): up to two featured publications, withdrawn ones already dropped. */
  getHomeFeatured(signal?: AbortSignal): Promise<HomeFeatured>;
  /** `GET /home/announcement` (DG-494): the one announcement marked for Home, or none. */
  getHomeAnnouncement(signal?: AbortSignal): Promise<HomeAnnouncementAnswer>;
  /** `POST /home/announcement/{id}/dismiss` (DG-494, 204): hides it for the caller. */
  dismissHomeAnnouncement(id: string): Promise<void>;
  // --- DG-494-C2: setting the featured list (administrators) ---
  /** `PUT /admin/home/featured` (DG-494): replaces the ordered list (zero to two publication ids); answers what the read now answers. */
  setHomeFeatured(publicationIds: readonly string[]): Promise<HomeFeatured>;
  // --- end DG-494-C2 ---
  /** `GET /me/setup` (DG-491): the four setup facts of the caller and whether they hid the list. */
  getMySetup(signal?: AbortSignal): Promise<SetupFacts>;
  /** `POST /me/setup/hide` (DG-491, no body): the caller hides their own setup list. */
  hideMySetup(): Promise<void>;
  getRevision(
    documentId: string,
    revisionId: string,
    signal?: AbortSignal,
  ): Promise<ManagedRevision>;
  getRevisionSnapshot(
    documentId: string,
    revisionId: string,
    signal?: AbortSignal,
  ): Promise<RenderSnapshot>;
  /**
   * DG-145: the image objects `GET /documents/{id}/revisions/{rid}/snapshot` links (an Image
   * asset's revision links exactly one). `getRevisionSnapshot` draws a diagram and leaves them out.
   */
  revisionImages(
    documentId: string,
    revisionId: string,
    signal?: AbortSignal,
  ): Promise<LinkedImage[]>;
  /** `GET /documents/{id}/revisions/{rid}/references`: the revision's parts as statuses (DG-137). */
  documentReferences(
    documentId: string,
    revisionId: string,
    view: RevisionView,
    signal?: AbortSignal,
  ): Promise<DocumentReferences>;
  /** `GET /publications/{id}/references`: the publication's parts as statuses (DG-137). */
  publicationReferences(
    publicationId: string,
    view: PublicationView,
    signal?: AbortSignal,
  ): Promise<DocumentReferences>;
  /** `GET /documents/{id}/used-in`: the documents that use this one (DG-143). */
  usedIn(
    documentId: string,
    /** `part` (DG-541): one part of a whiteboard, `frame:<id>`. */
    options?: ListOptions & { part?: string },
  ): Promise<UsedInPage>;
  /**
   * `POST /documents/{id}/visit` (DG-143 reader marks): records what the page shows (the
   * publication a reader reads, or the head revision) and returns the parts changed since this
   * reader's previous visit. The body names exactly one of the two. Not abortable: the server
   * records the visit when it arrives, so its answer is kept even if the page went away.
   */
  visitDocument(
    documentId: string,
    source: VisitSource,
    viewSource?: ViewSource,
  ): Promise<DocumentVisit>;
  /**
   * `POST /documents/{id}/export-records` (DG-141): records one PDF or Markdown export before
   * the file is handed over. 409 `export-parts-changed` means a part changed since the export was
   * rendered: render again. Not abortable, and never retried: each call writes a new record.
   */
  createExportRecord(
    documentId: string,
    input: CreateExportRecordInput,
  ): Promise<ExportRecord>;
  /** DG-592: starts the import of a file; the same `key` again answers the same import. */
  startTableImport(
    folderId: string,
    input: { fileName: string; bytes: number },
    key: string,
    signal?: AbortSignal,
  ): Promise<TableImport>;
  /** DG-592: sends part `number` (from 1) of the file. */
  sendTableImportPart(
    folderId: string,
    importId: string,
    number: number,
    part: Blob,
    signal?: AbortSignal,
  ): Promise<TableImport>;
  /** DG-592: says every part has arrived; the server then reads the file. */
  finishTableImport(
    folderId: string,
    importId: string,
    signal?: AbortSignal,
  ): Promise<TableImport>;
  /**
   * DG-592: makes the workbook of a `ready` import. It answers once the work has begun; the
   * same `key` with the same choices answers how far it is.
   */
  commitTableImport(
    folderId: string,
    importId: string,
    choices: TableImportChoices,
    key: string,
    signal?: AbortSignal,
  ): Promise<TableImport>;
  readTableImport(
    folderId: string,
    importId: string,
    signal?: AbortSignal,
  ): Promise<TableImport>;
  /** DG-592: the import, its file and its plan are gone; a workbook that is made stays. */
  stopTableImport(folderId: string, importId: string): Promise<void>;
  /** `POST /tables/{id}/download-plan` or `/workbooks/{id}/download-plan` (DG-591). Reads only. */
  downloadPlan(
    kind: "table" | "workbook",
    documentId: string,
    input: DownloadRequest,
    signal?: AbortSignal,
  ): Promise<DownloadPlan>;
  /** `POST /tables/{id}/download-rows` (DG-591): at most 200 rows and the next cursor. */
  downloadRows(
    tableId: string,
    input: DownloadRowsRequest,
    signal?: AbortSignal,
  ): Promise<{ rows: DownloadRow[]; nextCursor: string | null }>;
  /** `POST /documents/{id}/export-records` for a download (DG-591). Never retried. */
  createTableDownloadRecord(
    documentId: string,
    input: DownloadRequest,
  ): Promise<ExportRecord>;
  /** `GET /documents/{id}/download-setting` (DG-591). */
  downloadSetting(
    documentId: string,
    signal?: AbortSignal,
  ): Promise<DownloadSettingRead>;
  /** `PUT /documents/{id}/download-setting` under `If-Match`; owners only. */
  setDownloadSetting(
    documentId: string,
    downloadAllowed: boolean,
    etag: string,
  ): Promise<DownloadSettingRead>;
  /**
   * `POST /stories/{id}/pdf` (DG-226): the story's handout PDF, drawn by the render service.
   * `route` names the route to print (the default route without it) and `revisionId` the head
   * revision for a draft (the publication without it); owner decision 2026-11-20. The server
   * records the export before it answers. Not retried: each call writes a new record.
   */
  createStoryPdf(
    storyId: string,
    input?: CreateStoryPdfInput,
    signal?: AbortSignal,
  ): Promise<StoryPdf>;
  /**
   * DG-542: a whiteboard's PNG of one place or its PDF of frames and steps
   * (`createWhiteboardExport`), drawn by the render service for the version the person reads;
   * the server records the export before it sends the file.
   */
  createWhiteboardExport(
    documentId: string,
    input: CreateWhiteboardExportInput,
    signal?: AbortSignal,
  ): Promise<WhiteboardExportFile>;
  /**
   * The same route for a diagram download (DG-58): `internal`, no parts. The browser never
   * waits for it; a failed record does not hold the download back (owner decision 2026-10-27).
   */
  createDownloadRecord(
    documentId: string,
    input: CreateDownloadRecordInput,
  ): Promise<ExportRecord>;
  compare(
    documentId: string,
    baseRevisionId: string,
    targetRevisionId: string,
    signal?: AbortSignal,
  ): Promise<ManagedCompare>;
  /** DG-214: `GET /documents/{id}/history/compare?from&to`, the compare review's one response. */
  historyCompare(
    documentId: string,
    fromRevisionId: string,
    toRevisionId: string,
    signal?: AbortSignal,
  ): Promise<HistoryCompare>;
  restoreRevision(
    documentId: string,
    input: RestoreInput,
    etag: string,
  ): Promise<Tagged<ManagedRevision>>;
  /**
   * A new head revision under the document If-Match; 201 with the document's new ETag.
   * `idempotencyKey` (DG-534, optional): one canonical UUID bound to this exact request; a
   * repeat with the same key and body answers the first revision again (a retry after a lost
   * answer), the same key with another body is 409 idempotency-conflict.
   */
  saveRevision(
    documentId: string,
    input: SaveRevisionInput,
    etag: string,
    idempotencyKey?: string,
  ): Promise<Tagged<ManagedRevision>>;
  deleteDocument(documentId: string, etag: string): Promise<void>;
  /**
   * `POST /api/v1/documents/{id}/assets` (`uploadAsset`, DG-139): stages one image for the
   * document's next save, under the document's `If-Match`. Multipart; never changes the version.
   */
  uploadAsset(
    documentId: string,
    input: { file: Blob; contentType: string; expectedRevisionId: string },
    etag: string,
  ): Promise<StagedAsset>;
  /**
   * `POST /api/v1/folders/{id}/markdown-imports` (DG-201): a multipart upload of one zip of
   * Markdown files. `preview` answers the plan; `apply` writes it when the plan digest still
   * matches (412 `precondition-failed` when the files or the folder changed since).
   */
  markdownImport(
    folderId: string,
    upload: ImportUpload,
    mode: "preview" | "apply",
    expectedPlanDigest?: string,
  ): Promise<MarkdownImport>;
  /**
   * `GET /api/v1/file-import-service` (DG-388): whether this deployment imports PDF and Office
   * files (it has a usable convert service).
   */
  fileImportService(signal?: AbortSignal): Promise<{ available: boolean }>;
  /**
   * `GET /api/v1/mcp-skills` (DG-333 "Served skill"): the Atlas skills for an MCP client, with
   * the tool contract version and the build; all of them download at once from `mcpSkillBundleUrl`.
   */
  mcpSkills(signal?: AbortSignal): Promise<McpSkills>;
  /**
   * `POST /api/v1/folders/{id}/file-imports` (DG-388): one PDF or Office file, converted into the
   * caller's private draft in the folder. The answer's report is given once and not stored.
   */
  importFile(folderId: string, file: File): Promise<FileImport>;
  listDeleted(
    query?: { folderId?: string } & ListOptions,
  ): Promise<Page<DeletedDocument>>;
  getDeleted(
    documentId: string,
    signal?: AbortSignal,
  ): Promise<Tagged<DeletedDocument>>;
  restoreDeleted(documentId: string, etag: string): Promise<ManagedDocument>;
  /**
   * GitHub #16: the folders in the Trash (`listDeletedFolders`), each deleted with everything
   * inside it. A server without the route answers 401 (unmounted `/api/v1` path), 404 or 405.
   */
  listDeletedFolders(query?: ListOptions): Promise<Page<DeletedFolder>>;
  /** GitHub #16: one folder in the Trash with the ETag its restore needs. */
  getDeletedFolder(
    folderId: string,
    signal?: AbortSignal,
  ): Promise<Tagged<DeletedFolder>>;
  /**
   * GitHub #16: restores a folder from the Trash with everything that was inside it
   * (`restoreDeletedFolder`). 409 `conflict` names a folder inside that blocks it.
   */
  restoreDeletedFolder(folderId: string, etag: string): Promise<ManagedFolder>;
  createFolder(
    input: CreateFolderInput | CreatePersonalFolderInput,
  ): Promise<ManagedFolder>;
  /**
   * `DELETE /api/v1/folders/{id}` under the folder's `If-Match`: moves the folder and
   * everything inside it to the Trash (GitHub #16). 409 `conflict` carries a message naming
   * what keeps it from moving. A server without the route answers 401 (unmounted `/api/v1`
   * path), 404 or 405.
   */
  deleteFolder(folderId: string, etag: string): Promise<void>;
  /**
   * `PATCH /api/v1/folders/{id}` (`renameFolder`) under the folder's `If-Match`: the renamed
   * folder. A server without the route answers 401 (unmounted `/api/v1` path), 404 or 405.
   */
  renameFolder(
    folderId: string,
    etag: string,
    name: string,
  ): Promise<ManagedFolder>;
  /**
   * `PATCH /api/v1/documents/{id}` (`renameDocument`) under the document's `If-Match`: the renamed
   * document with its new ETag. Only the name Atlas shows changes, never the YAML title. A
   * server without the route answers 401 (unmounted `/api/v1` path), 404 or 405.
   */
  renameDocument(
    documentId: string,
    etag: string,
    title: string,
  ): Promise<Tagged<ManagedDocument>>;
  createDocument(
    input: CreateDocumentInput | CreateOwnedChartInput,
  ): Promise<ManagedDocument>;
  /**
   * DG-574 `POST /api/v1/documents/{id}/local-copy`: a new chart that belongs to
   * `parentDocumentId`, with the text of exactly `revisionId`. The caller places it.
   */
  makeLocalCopy(
    chartId: string,
    input: { parentDocumentId: string; revisionId: string },
  ): Promise<ManagedDocument>;
  /**
   * DG-557 `POST /api/v1/documents/{templateId}/new-document`: a document, story or whiteboard
   * made from that template with its own copies of the charts that belong to it. `publicationId`
   * is the publication the person saw; 412 once another is current. `design` is the design
   * a document or story names: left out keeps the template's, null names none.
   */
  createFromTemplate(
    templateId: string,
    input: {
      folderId: string;
      title: string;
      publicationId?: string;
      design?: string | null;
    },
  ): Promise<ManagedDocument>;
  /**
   * DG-542 `POST /api/v1/documents/{id}/copy`: a private copy of the whiteboard the caller reads,
   * in the top of their Personal area, with its pictures and its own charts, tied to nothing.
   */
  copyWhiteboard(
    documentId: string,
    input?: { title?: string },
  ): Promise<ManagedDocument>;
  /**
   * DG-574 `POST /api/v1/documents/{id}/move-to-library` under the chart's `If-Match`: the same
   * chart, from then on an asset of its folder.
   */
  moveToLibrary(
    chartId: string,
    etag: string,
  ): Promise<Tagged<ManagedDocument>>;
  /**
   * DG-319 `GET /api/v1/{documents|folders}/{id}/tags`: the item's tags and whether the
   * caller may change them (404 when the caller may not read it).
   */
  getTags(item: TagTarget, signal?: AbortSignal): Promise<ItemTags>;
  /**
   * DG-319 `PATCH /api/v1/{documents|folders}/{id}/tags`: replaces the item's tags (the server
   * normalises them; no revision, no If-Match). 403 for a reader, 409 for an area folder.
   */
  setTags(item: TagTarget, tags: readonly string[]): Promise<ItemTags>;
  /** DG-319 `GET /api/v1/tags?query=`: tags in use on items the caller may read, most used first. */
  tagSuggestions(
    query?: string,
    signal?: AbortSignal,
  ): Promise<TagSuggestion[]>;
  /**
   * `GET /api/v1/projects` (`listProjects`, DG-260): project cards the caller may read, newest
   * activity first; `scope: "mine"` adds the caller's Personal drafts. Cursor as the document list.
   */
  listProjects(query?: ListProjectsQuery): Promise<Page<ProjectCard>>;
  /** `GET /api/v1/projects/{documentId}` (`getProject`, DG-260): the file with its references resolved. */
  getProject(
    documentId: string,
    signal?: AbortSignal,
  ): Promise<ProjectResolved>;
  /**
   * DG-338 (contract 1.3.0): `getProject` with the answer's read tag (the `ETag` header, per
   * reader; the edits' `If-Match` token stays the body's `etag`).
   */
  getProjectTagged(
    documentId: string,
    signal?: AbortSignal,
  ): Promise<Tagged<ProjectResolved>>;
  /**
   * DG-338: `getProject` under `If-None-Match: etag` (the page cache's revalidation, with the
   * read tag of `getProjectTagged`); `null` is the server's 304, keep what you hold.
   */
  getProjectIfChanged(
    documentId: string,
    etag: string,
    signal?: AbortSignal,
  ): Promise<Tagged<ProjectResolved> | null>;
  /**
   * `POST /api/v1/projects` (`createProject`, DG-260): the project folder and its file in one
   * transaction, in the caller's own Personal tree (anyone) or Public/Projects (administrators).
   */
  createProject(input: CreateProjectInput): Promise<CreatedProject>;
  /**
   * `GET /api/v1/products` (`listProducts`, DG-256): the products and groups the caller may
   * read below Public › Products (or below `root`), parents before children.
   */
  listProducts(query?: ListProductsQuery): Promise<ProductTreeNode[]>;
  /** `GET /api/v1/products/{documentId}` (`getProduct`, DG-256): the file with its references resolved. */
  getProduct(
    documentId: string,
    signal?: AbortSignal,
  ): Promise<ProductResolved>;
  /**
   * DG-338 (contract 1.3.0): `getProduct` with the answer's read tag (the `ETag` header, per
   * reader; the edits' `If-Match` token stays the body's `etag`).
   */
  getProductTagged(
    documentId: string,
    signal?: AbortSignal,
  ): Promise<Tagged<ProductResolved>>;
  /**
   * DG-338: `getProduct` under `If-None-Match: etag` (the page cache's revalidation, with the
   * read tag of `getProductTagged`); `null` is the server's 304, keep what you hold.
   */
  getProductIfChanged(
    documentId: string,
    etag: string,
    signal?: AbortSignal,
  ): Promise<Tagged<ProductResolved> | null>;
  /**
   * `GET /api/v1/products/{documentId}/uses` (`listProductUses`, DG-258): the readable diagrams,
   * components and documents that use the product, one page; the first page carries the counts.
   */
  productUses(
    request: ProductUsesRequest,
    signal?: AbortSignal,
  ): Promise<ProductUsesPage>;
  /**
   * `POST /api/v1/products` (`createProduct`, DG-256): the product folder and its file in one
   * transaction, in or below Public › Products (an administrator or a co-owner there) or in
   * the caller's own Personal tree.
   */
  createProduct(input: CreateProductInput): Promise<CreatedProduct>;
  /**
   * `POST /api/v1/products/from-catalog` (`createProductFromCatalog`, DG-259): a product named
   * after a Public catalog entry, with an Image asset from its icon, bound to it. Answers 201
   * even when a later step failed after the product was made (`icon: "none"`, `incomplete`).
   */
  createProductFromCatalog(
    input: CreateProductFromCatalogInput,
  ): Promise<ProductFromCatalogCreated>;
  /**
   * `PUT /api/v1/products/{documentId}/people` (`setProductPeople`, DG-257) under the product
   * file's `If-Match`: one category's people in display order, each a subject id or a colleague
   * chosen from the directory (an `OwnerSelection`, who need not have signed in yet). Answers the
   * product, resolved, with its new ETag.
   */
  setProductPeople(
    documentId: string,
    etag: string,
    category: string,
    people: readonly (string | OwnerSelection)[],
  ): Promise<ProductResolved>;
  /**
   * `PUT /api/v1/projects/{documentId}/stage` (`setProjectStage`, DG-261) under the project
   * file's `If-Match`: the moved project, resolved, with its new ETag. Members only (403);
   * a stale ETag answers 412, and the caller re-reads.
   */
  setProjectStage(
    documentId: string,
    etag: string,
    input: ProjectStageInput,
  ): Promise<ProjectResolved>;
  /**
   * `PUT /api/v1/projects/{documentId}/contributors` (`setProjectContributors`, DG-262): the
   * whole contributor list, each a subject id or a colleague chosen from the directory (one who
   * never signed in too), co-owners only; grants follow (added for new, removed for dropped). Sent under the project file's `If-Match` when the caller has its ETag; answers
   * the project, resolved, with its new ETag.
   */
  setProjectContributors(
    documentId: string,
    etag: string | null,
    subjects: readonly (string | OwnerSelection)[],
  ): Promise<ProjectResolved>;
  /**
   * `PUT /api/v1/projects/{documentId}/owner` (`setProjectOwner`, DG-262): a new owner, by the
   * owner (to a co-owner) or an administrator (to anyone), a subject id or a colleague chosen
   * from the directory. `If-Match` and answer as
   * `setProjectContributors`.
   */
  setProjectOwner(
    documentId: string,
    etag: string | null,
    subject: string | OwnerSelection,
  ): Promise<ProjectResolved>;
  /**
   * `POST /api/v1/projects/{documentId}/applications` (`applyToProject`, DG-262): the caller
   * asks to contribute; 409 when they have an open application or are a member.
   */
  applyToProject(documentId: string, note: string): Promise<Application>;
  /**
   * `GET /api/v1/projects/{documentId}/applications?status=` (`listApplications`, DG-262):
   * co-owners see all, the applicant their own. Cursor as the document list.
   */
  listApplications(
    documentId: string,
    query?: ListApplicationsQuery,
  ): Promise<Page<Application>>;
  /**
   * `POST /api/v1/projects/{documentId}/applications/{id}/decision` (`decideApplication`,
   * DG-262): approve or decline (co-owners) or withdraw (the applicant); 409 once decided.
   */
  decideApplication(
    documentId: string,
    applicationId: string,
    input: ApplicationDecisionInput,
  ): Promise<Application>;
  /** `PUT /api/v1/projects/{documentId}/follow` (`followProject`, DG-262). */
  followProject(documentId: string): Promise<ProjectFollow>;
  /**
   * `DELETE /api/v1/projects/{documentId}/follow` (`unfollowProject`, DG-262): members follow
   * implicitly and cannot unfollow (the server refuses).
   */
  unfollowProject(documentId: string): Promise<ProjectFollow>;
  /**
   * `POST /api/v1/copies` (`createPrivateCopy`): a private copy of a published document in the
   * caller's Personal root. Only the local Docker stack mounts it; other servers answer 401,
   * 404 or 503.
   */
  createCopy(input: CreateCopyInput): Promise<ManagedCopy>;
  /**
   * `POST /api/v1/design-drafts` (`createDesignDraft`): a private draft of a design from one of
   * its versions, the latest or an earlier one, or (DG-327, `newTheme`) a new theme with no
   * version yet. Anyone who may not draft it is a 404; a theme name already used is a 409.
   * DG-547: `packageId` answers the caller's draft of a theme package, the open one if there is
   * one; a version of a packaged design opens its draft inside it (`packageDraftId`).
   * DG-548: `newStoryDesign` and `newPackage` start empty; `asNew` makes the draft a separate
   * design under its own name instead of the next version of its source.
   * DG-551: `packageDraftId` puts a new story or document design into the caller's open draft of
   * a theme package.
   */
  createDesignDraft(
    input:
      | { sourcePublicationId: string; title?: string }
      | {
          packageId: string;
          asNew?: { name: string; label: string };
          /** DG-611-d: with `asNew`, the copy of a design system lands in this folder. */
          folderId?: string;
        }
      | { newTheme: { name: string; label: string } }
      | {
          newStoryDesign: { name: string; label: string };
          packageDraftId?: string;
        }
      | {
          newPackage: { name: string; label: string };
          folderId?: string;
          /** DG-611-d: an official design system the new one starts from and follows. */
          basedOn?: string;
        }
      | {
          sourcePublicationId: string;
          asNew: { name: string; label: string };
          /** DG-611-d: copy a design system into this folder. */
          folderId?: string;
        }
      | {
          newDocumentDesign: {
            name: string;
            label: string;
            family?: "plain" | "whitepaper" | "basic";
          };
          packageDraftId?: string;
        },
  ): Promise<DesignDraft>;
  /**
   * DG-609: `POST /api/v1/design-systems/imports` (`importDesignSystem`): a new design system
   * started from a DESIGN.md (`text`) or a PowerPoint or PDF (`file`, base64, at most 5 MiB), as
   * "Empty, from Base" starts one. Answers the started system and the report (201). A file over
   * the bound is a 413, an unreadable one or a format not available yet a 422.
   */
  importDesignSystem(
    input: ImportDesignSystemInput,
  ): Promise<DesignSystemImport>;
  /**
   * DG-609: `POST /api/v1/design-drafts/{documentId}/checks/confirm` (`confirmDesignChecks`):
   * removes the named "check this" marks (or all) from a design system's text and saves the next
   * revision. A person's act: a personal API key is refused.
   */
  confirmDesignChecks(
    documentId: string,
    input: {
      keys: readonly { part: string; key: string }[] | "all";
      expectedRevisionId?: string;
    },
  ): Promise<DesignChecksConfirmation>;
  /**
   * DG-547: `GET /api/v1/design-drafts/{documentId}/package` (`getDesignDraftPackage`): the theme
   * package of a design draft, and what submitting the saved package draft would publish.
   */
  getDesignDraftPackage(
    documentId: string,
    signal?: AbortSignal,
  ): Promise<DesignDraftPackage>;
  /**
   * `POST /api/v1/documents/{documentId}/image-assets` (`promoteImage`, DG-145): a new Image
   * asset document in `input.folderId` that links an image the source Markdown document's next
   * save would accept (linked to it or the caller's own unexpired staged upload). Answers the
   * new document with its ETag (201). `idempotencyKey` is one canonical UUID per attempt: a
   * retry with the same key and input answers the same document; the same key with another
   * input is 409 `conflict`. An image or source the caller may not use is 404 `not-found`.
   */
  promoteImage(
    documentId: string,
    input: PromoteImageInput,
    idempotencyKey: string,
  ): Promise<Tagged<ManagedDocument>>;

  // DG-110 step 1b: component lifecycle over document IDs (docs/component-lifecycle.md).
  // Publishing a component is `submitProposal` then `approveProposal` (owner self-approval).
  /** `GET /documents/{id}/component`; the ETag is present only when the head is readable. */
  getComponentStatus(
    documentId: string,
    signal?: AbortSignal,
  ): Promise<{ value: ComponentStatus; etag: string | null }>;
  /** `GET /components/matches`: one listing page reduced to components with suggestions. */
  listComponentMatches(
    options: ListOptions & {
      view: "mine" | "shared-drafts";
      folderId?: string;
    },
  ): Promise<Page<ComponentMatch>>;
  /** `POST /documents/{id}/component/catalog-link` under the document ETag. */
  linkComponentCatalog(
    documentId: string,
    etag: string,
    input: { expectedRevisionId: string; catalogRef: string },
  ): Promise<Tagged<ComponentStatus>>;
  /**
   * `GET /documents/{id}/component/replacements`: one bounded page of the review of a published
   * component; `nextCursor` continues it until `complete`.
   */
  previewComponentReplacements(
    documentId: string,
    options?: { cursor?: string | null; signal?: AbortSignal },
  ): Promise<ComponentReplacementReview>;
  /** `POST /documents/{id}/component/replace`: partial `written`/`failed` results. */
  replaceComponentOccurrences(
    documentId: string,
    input: {
      publicationId: string;
      documents: { documentId: string; revisionId: string; keys: string[] }[];
    },
  ): Promise<ComponentReplaceResult>;

  // DG-75 step 2 / DG-73: Personal and Shared areas.
  getPersonalArea(options?: ListOptions): Promise<Tagged<PersonalAreaBody>>;
  /**
   * DG-126: the Public area (`GET /api/v1/public`). 404 until an administrator's first read
   * provisions it.
   */
  getPublicArea(options?: ListOptions): Promise<Tagged<PublicAreaBody>>;
  /** DG-299: the Catalog area (`GET /api/v1/catalog-area`), like the Public root route. */
  getCatalogArea(options?: ListOptions): Promise<Tagged<CatalogAreaBody>>;
  /**
   * DG-320/DG-325: `GET /api/v1/design-area`, the Design root, its sections and the viewer.
   * DG-625: `include: "designs"` also answers each section's designs with their text.
   */
  getDesignArea(options?: DesignAreaOptions): Promise<Tagged<DesignAreaBody>>;
  /** DG-603: `GET /api/v1/design-systems`, every design system the caller may read. */
  getDesignSystems(signal?: AbortSignal): Promise<DesignSystemList>;
  /**
   * DG-619: `GET /api/v1/design-systems?view=names`, the same systems by name only: the server
   * counts no usage for it, so a list that shows only names (the sidebar) does not wait on that.
   */
  getDesignSystemNames(signal?: AbortSignal): Promise<DesignSystemNames>;
  /** DG-603: `GET /api/v1/design-systems/{system}` (a package's document ID, or `base`). */
  getDesignSystem(system: string, signal?: AbortSignal): Promise<DesignSystem>;
  /**
   * DG-625: `GET /api/v1/design-systems/{system}?view=without-usage`, the same system without its
   * usage counts, so a page can draw it before they are known.
   */
  getDesignSystemWithoutUsage(
    system: string,
    signal?: AbortSignal,
  ): Promise<DesignSystemWithoutUsage>;
  /** DG-611: `GET /api/v1/folders/{folderId}/design-system`, the folder's own and nearest setting. */
  getFolderDesignSystem(
    folderId: string,
    signal?: AbortSignal,
    /** DG-611-d: also ask for the counts of assets that follow or keep their own choice. */
    withCounts?: boolean,
  ): Promise<FolderDesignSystem>;
  /** DG-611: `PUT` the design system (a design-package document ID) a folder names; owners only. */
  setFolderDesignSystem(
    folderId: string,
    packageId: string,
  ): Promise<FolderDesignSystem>;
  /** DG-611: `DELETE` the folder's own setting; the folder then follows the one above it. */
  clearFolderDesignSystem(folderId: string): Promise<FolderDesignSystem>;
  /**
   * DG-607: `GET /api/v1/design-systems/{system}/export?format=design-md`, the system's DESIGN.md
   * as text (the same file for Download and Copy).
   */
  getDesignSystemExport(
    system: string,
    signal?: AbortSignal,
    format?: DesignExportTextFormat,
  ): Promise<string>;
  /**
   * `GET /api/v1/design-systems/{system}/export?format=brand-pack`: the brand pack zip (DESIGN.md,
   * tokens, CSS, fonts and logos). The server answers 413 with a message when it is too large.
   */
  getDesignSystemBrandPack(system: string, signal?: AbortSignal): Promise<Blob>;
  /**
   * DG-325: makes the published design of `kind` named `name` the tenant's default of its kind
   * (`PUT /api/v1/admin/design-defaults`, administrators only); the defaults after the change.
   */
  setDesignDefault(input: {
    kind: keyof DesignDefaults;
    name: string;
  }): Promise<DesignDefaults>;
  listShared(options?: ListOptions): Promise<Page<ManagedFolder>>;
  /**
   * DG-300: the caller's own folders in Shared with me (`GET /api/v1/shared/folders`). Only
   * the caller reads or changes them; nothing here removes a shared item or its access.
   */
  listSharedArrangementFolders(
    signal?: AbortSignal,
  ): Promise<SharedArrangementFolder[]>;
  createSharedArrangementFolder(input: {
    name: string;
    parentId: string | null;
  }): Promise<SharedArrangementFolder>;
  updateSharedArrangementFolder(
    folderId: string,
    etag: string,
    input: { name?: string; parentId?: string | null },
  ): Promise<SharedArrangementFolder>;
  /** Its items go back to the top of Shared with me. */
  deleteSharedArrangementFolder(folderId: string, etag: string): Promise<void>;
  /** Places one Shared item at the top, in the group or in one of the caller's folders. */
  moveSharedItem(
    itemId: string,
    input: {
      kind: "folder" | "document";
      area: SharedPlacement["area"];
      folderId?: string;
    },
  ): Promise<SharedPlacement>;
  // Folder sharing (`listFolderGrants`, `setFolderGrants`).
  listGrants(
    folderId: string,
    signal?: AbortSignal,
  ): Promise<Tagged<GrantPage>>;
  setGrants(
    folderId: string,
    input: SetGrantsInput,
    etag: string,
  ): Promise<Tagged<ManagedFolder>>;
  /** DG-132 (`previewFolderGrants`): whether saving `input` locks people out of diagrams. */
  previewGrants(
    folderId: string,
    input: SetGrantsInput,
  ): Promise<GrantsPreview>;
  /**
   * Owner decision 2026-10-11 (DG-133): email the people a save just added, from the caller's
   * own mailbox. 403 `consent-required` until Microsoft allows Atlas to send for them
   * (`loginUrl(location, { consent: "mail" })`); 503 where email is unavailable; 409 when a
   * recipient holds no grant here, is the caller or owns the Personal area.
   */
  sendShareEmail(
    folderId: string,
    recipients: OwnerSelection[],
  ): Promise<ShareEmailResult>;
  // Principal search for a folder's owner (`searchPrincipals`, folder.manage).
  searchPrincipals(
    folderId: string,
    search: PrincipalSearch,
  ): Promise<Page<PrincipalDisplay>>;
  // Moves (`preview…Move`, `move…`).
  previewMove(
    kind: MoveKind,
    id: string,
    destinationFolderId: string,
  ): Promise<MovePreview>;
  commitMove(
    kind: MoveKind,
    id: string,
    input: MoveInput,
    etag: string,
  ): Promise<Tagged<ManagedFolder | ManagedDocument>>;
  // DG-76: proposals, review and publication.
  listProposals(
    query: {
      view: "mine" | "reviewable";
      status?: ProposalStatus;
    } & ListOptions,
  ): Promise<Page<ReviewProposal>>;
  submitProposal(input: CreateProposalInput): Promise<Proposal>;
  getProposal(
    id: string,
    signal?: AbortSignal,
  ): Promise<Tagged<ReviewProposal>>;
  getReview(id: string, signal?: AbortSignal): Promise<Tagged<Review>>;
  /**
   * DG-557: the charts of a submitted proposal's text as an approval now would publish or show
   * them, from position `from` (an answer's `next`).
   */
  getProposalCharts(
    id: string,
    from?: number,
    signal?: AbortSignal,
  ): Promise<ApprovalCharts>;
  /** DG-315/DG-610: what an approval would publish now, and the digest that names it. */
  getProposalMerge(id: string, signal?: AbortSignal): Promise<ProposalMerge>;
  decideProposal(
    id: string,
    input: DecisionInput,
    etag: string,
  ): Promise<Tagged<ReviewProposal>>;
  approveProposal(
    id: string,
    input: ApproveInput,
    etag: string,
    idempotencyKey: string,
  ): Promise<Tagged<Publication>>;
  // DG-181: publishing a whole Personal folder to Public as a copy.
  /** `POST /folders/{id}/publish-preview`: what publishing would do; writes nothing. */
  previewFolderPublication(
    folderId: string,
    input: { destinationFolderId?: string; access?: "everyone" | "people" },
  ): Promise<FolderPublicationPreview>;
  /**
   * `POST /folder-publications`: publishes at once (`mode: "direct"`, status `approved`) or
   * opens a request for an approver. A blocker found again here is 409 `conflict`.
   */
  createFolderPublication(input: {
    sourceFolderId: string;
    destinationFolderId?: string;
    summary?: string;
    /** Owner request 2026-11-06: everyone (default) or only `readers`. */
    access?: "everyone" | "people";
    /** Subject ids of the chosen people, with `access: "people"`. */
    readers?: string[];
    /**
     * Owner request 2026-11-06: publish without the files the preview lists as blockers; only
     * when every blocker names a file and something else would go.
     */
    leaveOut?: boolean;
  }): Promise<Tagged<FolderPublication>>;
  /** `GET /folder-publications?role=`: the caller's own (`requester`) or those they decide. */
  listFolderPublications(
    role: "requester" | "reviewer",
    signal?: AbortSignal,
  ): Promise<FolderPublicationSummary[]>;
  getFolderPublication(
    id: string,
    signal?: AbortSignal,
  ): Promise<Tagged<FolderPublication>>;
  /** The exact text one item of the publication publishes. */
  getFolderPublicationItem(
    id: string,
    documentId: string,
    signal?: AbortSignal,
  ): Promise<FolderPublicationItemSnapshot>;
  /** DG-557: the charts of that text, as `getProposalCharts`; never with a digest. */
  getFolderPublicationItemCharts(
    id: string,
    documentId: string,
    from?: number,
    signal?: AbortSignal,
  ): Promise<ApprovalCharts>;
  /**
   * Reject (an approver) or withdraw (the requester) a submitted request; DG-341: `stop` (the
   * requester or a manager) a publication still publishing. What is published stays.
   */
  decideFolderPublication(
    id: string,
    input: { decision: "reject" | "withdraw" | "stop"; comment?: string },
    etag: string,
  ): Promise<Tagged<FolderPublication>>;
  approveFolderPublication(
    id: string,
    input: { comment: string },
    etag: string,
    idempotencyKey: string,
  ): Promise<Tagged<FolderPublication>>;
  /**
   * DG-341 `POST /folder-publications/{id}/continue`: the next batches of a publishing
   * publication (body `{}`, no If-Match; repeating it is harmless). `publishing` while batches
   * remain, with `progress.failure` when a batch was rolled back; `approved` when done.
   */
  continueFolderPublication(id: string): Promise<Tagged<FolderPublication>>;
  /**
   * DG-76 step 5: the author reconciles a stale proposal into a new revision
   * of their private copy (`etag` is the proposal ETag). The proposal stays
   * stale; the result must be submitted again.
   */
  reconcileProposal(
    id: string,
    input: { expectedRevisionId: string },
    etag: string,
  ): Promise<ProposalReconciliation>;
  /**
   * DG-567: `GET /proposals/{id}/whiteboard-combine`, for the author of a stale whiteboard
   * proposal: the copy, the publication it started from and the one Public holds now, what
   * combines on its own, every conflict and what the copy rules did. Reads only.
   */
  getWhiteboardCombine(
    id: string,
    signal?: AbortSignal,
  ): Promise<WhiteboardCombinePreview>;
  /**
   * DG-567: `POST /proposals/{id}/whiteboard-combine` ("Combine and propose again"). With a
   * choice for every conflict it saves the combination to the copy, withdraws the stale
   * proposal and submits the new one, all or nothing (`etag` is the stale proposal's ETag,
   * `idempotencyKey` one UUID per attempt). Otherwise it writes nothing and answers the findings.
   */
  combineWhiteboardProposal(
    id: string,
    input: {
      expectedRevisionId: string;
      resolutions: Record<string, CombineSide>;
    },
    etag: string,
    idempotencyKey: string,
  ): Promise<WhiteboardCombination>;
  listPublications(
    documentId: string,
    options?: ListOptions,
  ): Promise<Page<Publication>>;
  /**
   * `GET /api/v1/library` (`listLibrary`): the current publications the caller may read, across
   * every folder, or only those directly in `folderId` (404 for a folder the caller cannot
   * read), or whose shown title contains `query`. A continuation must repeat the same filters.
   */
  listLibrary(
    options?: ListOptions & { folderId?: string; query?: string },
  ): Promise<Page<PublishedDocumentItem>>;
  /**
   * `GET /api/v1/search` (`searchDocuments`, DG-111 step 6): documents whose text the caller may
   * read and that match every query word (title, node ids, references, icons, titles, subtitles,
   * descriptions). Authorized per result in the server; a continuation must repeat the query.
   * The first page also carries the comment threads the caller may read that match (DG-216).
   * `titleOnly` (DG-284, Q7): only the documents whose title alone matches, and no comments.
   * DG-480 (RS-38 contract 3): the route answers with the ranked search (at most 50 hits a
   * page) and its stage, evidence parts and, on a first page, counts, timeline and tag counts;
   * the other options narrow it (objective `reference` goes through `searchReferences`).
   */
  searchDocuments(
    options: ListOptions & {
      query: string;
      titleOnly?: boolean;
    } & SearchOptions & { objective?: "find" },
  ): Promise<SearchPageWithComments>;
  /**
   * DG-485 (RS-38 contract 3, objective `reference`): `GET /api/v1/search` for the parts and
   * documents a reference may name. `partTypes` narrows the parts (`asset` alone: whole documents
   * only), `target` leaves out the document the reference goes into and every document that
   * includes it, `kinds` the document kinds the target takes. `typing`: the last word is still
   * being typed and matches as a prefix (as the find answer asks).
   */
  searchReferences(
    options: ListOptions & {
      query: string;
      typing?: boolean;
      partTypes?: readonly string[];
      target?: string;
      kinds?: readonly string[];
      withinFolderId?: string;
    },
  ): Promise<SearchReferencePage>;
  /**
   * `GET /api/v1/documents/{id}/published` (`getPublishedDocument`, `publication.read`): the
   * document's current publication with its render snapshot. A reader opens this where the
   * author read (`getDocument`) is 404; a document without a publication is the same 404.
   */
  getPublishedDocument(
    documentId: string,
    signal?: AbortSignal,
  ): Promise<PublishedDocument>;
  /** `GET /api/v1/publications/{id}` (`getPublication`, `publication.read`). */
  getPublication(
    publicationId: string,
    signal?: AbortSignal,
  ): Promise<Publication>;
  /**
   * DG-215: `GET /api/v1/documents/{id}/views?window=Nd` (`getDocumentViews`, DG-205,
   * `document.read`): the document's views in the window (default `30d`), per publication.
   */
  getDocumentViews(
    documentId: string,
    options?: { window?: string; signal?: AbortSignal },
  ): Promise<AssetViews>;
  /**
   * DG-379: `GET /api/v1/documents/{id}/changed-since-visit` (`getDocumentChangedSinceVisit`,
   * `document.read`): the caller's own previous view and the heading ids changed since, for the
   * version shown (the publication a reader reads, or the revision of the head).
   */
  getDocumentChangedSinceVisit(
    documentId: string,
    shown: { publicationId: string } | { revisionId: string },
    signal?: AbortSignal,
  ): Promise<DocumentChangedSinceVisit>;
  /**
   * DG-593: `GET /api/v1/charts/{id}/rows` (`readChartRows`): the rows one saved version of a
   * chart is drawn from, as this person may read them now; of a publication, or of a request to
   * publish, the rows fixed with it.
   */
  readChartRows(
    documentId: string,
    shown:
      | { publicationId: string }
      | { revisionId: string }
      | { proposalId: string },
    signal?: AbortSignal,
  ): Promise<ChartRowsResponse>;
  /**
   * DG-593: `GET /api/v1/proposals/{id}/chart-rows` (`readProposalChartRows`): the rows that go
   * out with a request which submits a chart itself. The review does not name that chart, and
   * neither does the answer.
   */
  readProposalChartRows(
    proposalId: string,
    signal?: AbortSignal,
  ): Promise<ProposalChartRowsResponse>;
  /** DG-145: the image objects `GET /publications/{id}/snapshot` links, with their publication addresses. */
  publicationImages(
    publicationId: string,
    signal?: AbortSignal,
  ): Promise<LinkedImage[]>;
  /** `GET /api/v1/publications/{id}/snapshot` (`getPublicationSnapshot`, `publication.read`). */
  getPublicationSnapshot(
    publicationId: string,
    signal?: AbortSignal,
  ): Promise<PublicationSnapshot>;

  // DG-82: the signed-in person's own API keys (`/api/v1/me/api-keys`).
  listApiKeys(signal?: AbortSignal): Promise<ApiKeyList>;
  createApiKey(input: CreateApiKeyInput): Promise<CreatedApiKey>;
  revokeApiKey(keyId: string): Promise<void>;

  // DG-143: the signed-in person's inbox (`/api/v1/me/inbox`).
  /** `GET /me/inbox`: entries newest first; a page may hold fewer than `limit`, even none. */
  inbox(options?: ListOptions): Promise<Page<InboxEntry>>;
  /** `GET /me/inbox/unread`: the unread count among the newest 100 unread. */
  inboxUnread(signal?: AbortSignal): Promise<InboxUnread>;
  /** `POST /me/inbox/{id}/read` (204). Another person's or an unknown entry is 404. */
  markInboxRead(entryId: string): Promise<void>;
  /** `POST /me/inbox/read-all` (204). */
  markAllInboxRead(): Promise<void>;
  /** DG-210 `GET /documents/{id}/watch`: whether the person watches or muted this document. */
  documentWatch(
    documentId: string,
    signal?: AbortSignal,
  ): Promise<{ state: WatchState }>;
  /** DG-210 `PUT /documents/{id}/watch`; `default` removes the choice. */
  setDocumentWatch(
    documentId: string,
    state: WatchState,
  ): Promise<{ state: WatchState }>;
  /**
   * DG-210 `GET /me/notification-settings`: the event kinds switched off;
   * DG-150: the change email choice and whether the server sends it.
   */
  notificationSettings(signal?: AbortSignal): Promise<NotificationSettings>;
  /**
   * DG-210 `PUT /me/notification-settings`: replaces the switched-off kinds;
   * DG-150: `email`, when given, sets the change email choice.
   */
  setNotificationSettings(
    offEvents: readonly NotificationEvent[],
    email?: ChangeEmailMode,
  ): Promise<NotificationSettings>;

  // DG-73: administration. Every route answers a non-administrator 404.
  listAdminUsers(
    query?: { status?: AdminUserFilter | "invited" } & ListOptions,
  ): Promise<Page<AdminUser>>;
  /**
   * DG-499 `GET /admin/audit`: one page of the audit record, oldest first, `from` inclusive and
   * `to` exclusive (the server clamps `to` to five minutes before now and answers the value it
   * used). A cursor goes back with the same filters. Each read writes an `admin.audit.read` row.
   */
  listAuditRecords(query: AuditQuery & ListOptions): Promise<AuditRecordPage>;
  getAdminUser(
    subjectId: string,
    signal?: AbortSignal,
  ): Promise<Tagged<AdminUser>>;
  suspendUser(
    subjectId: string,
    reason: string,
    etag: string,
  ): Promise<AdminCommandResult>;
  reactivateUser(subjectId: string, etag: string): Promise<AdminCommandResult>;
  signOutUser(subjectId: string): Promise<SignOutResult>;
  /**
   * DG-198: suspend 1 to 50 people in one all-or-nothing request, each under the ETag of their
   * own `getAdminUser`. 409/412 refuse the whole request and write nothing.
   */
  bulkSuspendUsers(
    reason: string,
    people: readonly { subjectId: string; etag: string }[],
  ): Promise<BulkSuspended[]>;
  /** DG-198: force sign-out of 1 to 50 people in one all-or-nothing request. */
  bulkSignOutUsers(subjectIds: readonly string[]): Promise<BulkSignedOut[]>;
  /** DG-130: administrator-only search of enabled directory tenant members (2-100 characters). */
  searchAdminDirectory(
    query: string,
    limit?: number,
    signal?: AbortSignal,
  ): Promise<{ items: AdminDirectoryEntry[] }>;
  /** DG-130: invite a directory person (201 with the person; 409/404 refusals). */
  inviteUser(
    person: Pick<AdminDirectoryEntry, "tenantId" | "objectId">,
  ): Promise<AdminCommandResult>;
  /** DG-130: cancel the person's invitation under their `If-Match`. */
  cancelInvitation(
    subjectId: string,
    etag: string,
  ): Promise<AdminCommandResult>;
  /**
   * DG-397 B3, personal sign-in deployments only (503 elsewhere; 404 for a non-administrator):
   * the open email invitations, oldest first.
   */
  listEmailInvitations(
    signal?: AbortSignal,
  ): Promise<{ items: EmailInvitation[] }>;
  /** 201 with the invitation; 409 `conflict` when the address already has an open one, 400 `invalid-input`. */
  inviteEmail(email: string): Promise<EmailInvitationCreated>;
  /** Ends an open invitation; 404 when it is unknown, consumed or already cancelled. */
  cancelEmailInvitation(invitationId: string): Promise<EmailInvitation>;
  /**
   * Owner decision 2026-10-11: email the invited person the fixed invitation from the
   * administrator's own mailbox. 403 `consent-required` until Microsoft allows Atlas to send
   * for them (`loginUrl(location, { consent: "mail" })`); 503 where email is unavailable;
   * 409 without an active invitation (an administrator's own ID is a test email to
   * themselves, owner request 2026-10-12); 429 over the limits.
   */
  sendInvitationEmail(subjectId: string): Promise<InvitationEmailResult>;
  /** DG-109 step 2b, administrators only (404 for anyone else). */
  getStarterContent(signal?: AbortSignal): Promise<StarterContent>;
  /**
   * DG-382, administrators only (404 for anyone else): whether the render service is set up
   * and reachable; never its URL or token.
   */
  getRenderServiceStatus(signal?: AbortSignal): Promise<RenderServiceStatus>;
  /**
   * One batch of adding (or resuming) the starter folders as the caller: `running` (202)
   * while starters are left, so the caller sends the next one; `complete` or `incomplete`
   * (200) once the run has ended. 409 while another batch or run holds the lease.
   */
  addStarterContent(): Promise<StarterContent>;
  setAdministrator(
    subjectId: string,
    granted: boolean,
    etag: string,
  ): Promise<AdminCommandResult>;
  listOrphanedFolders(options?: ListOptions): Promise<Page<OrphanedFolder>>;
  recoverOwnership(
    resourceId: string,
    input: RecoveryInput,
    etag: string,
  ): Promise<Recovery>;
  /**
   * `PUT /api/v1/documents/{id}/owner` (`setDocumentOwner`) under the document's `If-Match`: the
   * document with its new ETag. Only a folder owner of the shared document's folder may; the new
   * owner must already have access to that folder (an unsuitable person is the same 404).
   */
  setDocumentOwner(
    documentId: string,
    owner: OwnerSelection,
    etag: string,
  ): Promise<Tagged<ManagedDocument>>;
  /**
   * DG-276 `GET /api/v1/documents/{id}/owner` (`getDocumentOwner`): who owns the shared document
   * now, with the ETag `setDocumentOwner` needs. For whoever may change the owner: a folder
   * owner, or the document's own owner (in Public often only a reader); anyone else gets 404.
   */
  getDocumentOwner(
    documentId: string,
    signal?: AbortSignal,
  ): Promise<Tagged<DocumentOwner>>;
  /**
   * DG-227 `POST /api/v1/stories` (`createStory`): the only create that makes a story. 201
   * `Document`, no ETag; an invalid story is 422 `validation-failed` and nothing is written.
   */
  createStory(input: CreateStoryInput): Promise<ManagedDocument>;
  /**
   * DG-228 D3 (planned, `target-only`): `GET /api/v1/template-publications/{publicationId}/contract`
   * (`getTemplatePublicationContract`), the contract of exactly one template publication.
   */
  getTemplatePublicationContract(
    publicationId: string,
    signal?: AbortSignal,
  ): Promise<PublishedTemplateContract>;
  /**
   * DG-228 D3 (planned): `GET /api/v1/proposals/{proposalId}/story-contract`
   * (`getProposalStoryContract`), the contract of the template revision a proposal submits.
   */
  getProposalStoryContract(
    proposalId: string,
    signal?: AbortSignal,
  ): Promise<ProposalStoryContract>;
  /**
   * DG-228 D3 (planned): `GET /api/v1/proposals/{proposalId}/template-review`
   * (`getTemplateProposalReview`), at most 5 stories under the current and proposed version.
   */
  getTemplateProposalReview(
    proposalId: string,
    signal?: AbortSignal,
  ): Promise<TemplateProposalReview>;
  /**
   * DG-326: `GET /api/v1/proposals/{proposalId}/design-impact` (`getDesignImpact`): what a
   * proposal to a theme, story design or document design would change, for this person.
   */
  getDesignImpact(
    proposalId: string,
    signal?: AbortSignal,
  ): Promise<DesignImpact>;
  /**
   * DG-552: `GET /api/v1/proposals/{proposalId}/design-preview` (`getDesignPreview`): the designs
   * of an open proposal as they would look once published, to draw before the decision.
   */
  getDesignPreview(
    proposalId: string,
    signal?: AbortSignal,
  ): Promise<DesignPreview>;
  /**
   * DG-552: `GET /api/v1/design-drafts/{documentId}/preview` (`getDesignDraftPreview`): what the
   * caller's design draft, or the package draft it is in, looks like, and the version it needs.
   */
  getDesignDraftPreview(
    documentId: string,
    signal?: AbortSignal,
  ): Promise<DesignDraftPreview>;
  /**
   * DG-608: `GET /api/v1/design-drafts/{documentId}/impact` (`getDesignDraftImpact`): how many
   * documents publishing the caller's design draft would move, counted as its proposal's report
   * counts them.
   */
  getDesignDraftImpact(
    documentId: string,
    signal?: AbortSignal,
  ): Promise<DesignDraftImpact>;
  /**
   * DG-552: `PUT /api/v1/design-drafts/{documentId}/samples` (`setDesignSamples`): replaces the
   * documents, at most 12 and in order, that the draft's design is tried out on.
   */
  setDesignSamples(
    documentId: string,
    documentIds: readonly string[],
  ): Promise<{ documentId: string; chosenSamples: DesignSample[] }>;
  /**
   * DG-228 D3 (planned): `POST /api/v1/proposals/{proposalId}/template-review-stories`
   * (`setTemplateReviewStories`), the author's 1 to 5 review stories, set once.
   */
  setTemplateReviewStories(
    proposalId: string,
    documentIds: readonly string[],
  ): Promise<TemplateReviewStories>;
  /**
   * DG-228 D3 (planned): `GET /api/v1/stories/{documentId}/template` (`getStoryTemplatePanel`),
   * follows latest or pinned, the resolved and latest version and what changed.
   */
  getStoryTemplatePanel(
    documentId: string,
    signal?: AbortSignal,
  ): Promise<StoryTemplatePanel>;
  /**
   * DG-228 D3 (planned): `GET /api/v1/stories/{documentId}/template-migrations/{publicationId}`
   * (`getTemplateMigrationDetail`), one story's recorded diagnostics grouped per slide.
   */
  getTemplateMigrationDetail(
    documentId: string,
    publicationId: string,
    signal?: AbortSignal,
  ): Promise<TemplateMigrationDetail>;
  /**
   * DG-294 "Used by": `GET /api/v1/stories/{documentId}/consumers` (`getStoryConsumers`), the
   * stories using this story's shared sections that the person may read; the rest counted.
   */
  getStoryConsumers(
    documentId: string,
    signal?: AbortSignal,
  ): Promise<StoryConsumers>;
}

/** `POST /api/v1/me/api-keys`. */
export interface CreateApiKeyInput {
  name: string;
  validity: ApiKeyValidity;
}

/**
 * An administrator command's answer: the updated person, and the new ETag when the server
 * sends one. The UI reads the current ETag again before the next command either way.
 */
export interface AdminCommandResult {
  value: AdminUser;
  etag: string | null;
}

/** `RecoveryRequest`: the new owner is an Atlas subject ID. */
export interface RecoveryInput {
  reason: string;
  ticketReference: string;
  newOwnerId: string;
}

/** `GrantInput`: a principal by directory identity, never by grant ID. */
export interface GrantInput {
  // "everyone-signed-in" (DG-109): objectId is the tenant ID, role reader.
  principal: {
    type: "user" | "group" | "everyone-signed-in";
    objectId: string;
    tenantId: string;
  };
  role: FolderRole;
}

/**
 * `SetGrants`: the complete explicit grant set; owners are the `folder-owner` users. DG-506:
 * exactly one of `accessMode` and `generalAccess`; with `generalAccess` the server derives the
 * access mode and the Everyone signed in grant (never inside Public, Catalog or Design).
 */
export interface SetGrantsInput {
  accessMode?: "inherited" | "restricted";
  generalAccess?: GeneralAccessValue;
  grants: GrantInput[];
  owners: OwnerSelection[];
  /** DG-132: required (true) when the save locks people out of diagrams. */
  acknowledgeLockout?: boolean;
}

export type MoveKind = "folder" | "document";

/** `MoveRequest`. */
export interface MoveInput {
  previewId: string;
  destinationFolderId: string;
  expectedDestinationEtag: string;
  acknowledgeExposure: boolean;
  /** DG-132: required (true) when the preview's `locksOutDiagramUsers` is. */
  acknowledgeLockout?: boolean;
}

/**
 * `CreateProposal`: exactly one target, an existing document or a Public folder that a new
 * document is published into (DG-128).
 */
export type CreateProposalInput = {
  submittedDocumentId: string;
  submittedRevisionId: string;
  expectedPublicationId: string | null;
  summary: string;
  /** DG-588, a table: the table itself, or a fixed copy of its rows. */
  rows?: "move" | "copy";
  /** DG-588, a table: one answer for each table its new readers may not open. */
  sourceAnswers?: readonly { source: string; answer: SourceAnswer }[];
} & (
  | { targetDocumentId: string; targetFolderId?: never }
  | { targetFolderId: string; targetDocumentId?: never }
);

/** What new readers see of a table they may not open: `CreateProposal.sourceAnswers`. */
export type SourceAnswer = "show" | "leave-out" | "publish";

/** `DecisionRequest`. */
export interface DecisionInput {
  decision: "request-changes" | "reject" | "withdraw";
  comment: string;
}

/** `ApproveRequest`. */
export interface ApproveInput {
  expectedPublicationId: string | null;
  submittedRevisionId: string;
  comment: string;
  /** DG-610: `ProposalMerge.publishedTextDigest` of the text shown; required with a `redrawDesign`. */
  publishedTextDigest?: string;
  /** DG-557: `ApprovalCharts.publishedChartsDigest` of the charts this same person was shown. */
  publishedChartsDigest?: string;
}

const V1 = "/api/v1";

/** A Media patch body: only the fields given, a parent or folder identifier checked. */
function mediaPatch(
  patch: { name?: string } & Partial<
    Record<"parentId" | "folderId", string | null>
  >,
  place: "parentId" | "folderId",
): Record<string, string | null> {
  const body: Record<string, string | null> = {};
  if (patch.name !== undefined) body.name = patch.name;
  const target = patch[place];
  if (target !== undefined) body[place] = target === null ? null : id(target);
  return body;
}

/** The file name the server gave the PDF (`Content-Disposition`), else a plain one. */
export function pdfFileName(disposition: string | null): string {
  const name = /filename="([^"\\/]+)"/.exec(disposition ?? "")?.[1]?.trim();
  return name && name.toLowerCase().endsWith(".pdf") ? name : "story.pdf";
}

/** DG-542: a whiteboard export's file name from its Content-Disposition, with its format's ending. */
export function whiteboardExportFileName(
  disposition: string | null,
  format: "png" | "pdf",
): string {
  const name = /filename="([^"\\/]+)"/.exec(disposition ?? "")?.[1]?.trim();
  return name && name.toLowerCase().endsWith(`.${format}`)
    ? name
    : `whiteboard.${format}`;
}

/** A path segment is a canonical UUID or the request is never sent. */
function id(value: string): string {
  if (!isCanonicalUuid(value))
    throw new ManagedApiError(400, "invalid-request", "Invalid identifier.");
  return value;
}

function query(
  params: Record<string, string | number | null | undefined>,
): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params))
    if (value !== undefined && value !== null && value !== "")
      search.set(key, String(value));
  const text = search.toString();
  return text ? `?${text}` : "";
}

/** DG-480 (RS-38 contract 3): the ranked search's optional arguments. */
export interface SearchOptions {
  /**
   * DG-482: the question's objective; `find` is the route's default and the modal says so.
   * DG-485: `reference` answers `SearchReference` items; ask for it through `searchReferences`.
   */
  objective?: "find" | "reference";
  mode?: "all" | "any";
  literal?: boolean;
  typing?: boolean;
  area?: "public" | "shared" | "personal";
  kinds?: readonly string[];
  withinFolderId?: string;
  tags?: readonly string[];
  dateField?: "updated" | "created";
  from?: string;
  to?: string;
  sort?: "relevance" | "updated";
}

/** DG-319: the document or folder whose tags a call reads or sets. */
export type TagTarget = { kind: "document" | "folder"; id: string };
function tagPath(item: TagTarget): string {
  return `${V1}/${item.kind === "folder" ? "folders" : "documents"}/${id(item.id)}/tags`;
}

/** A `GrantInput` body: exactly the contract's keys, identifiers checked before sending. */
function grantBody(grant: GrantInput): GrantInput {
  return {
    principal: {
      type: grant.principal.type,
      objectId: id(grant.principal.objectId),
      tenantId: id(grant.principal.tenantId),
    },
    role: grant.role,
  };
}

/** A `SetGrants` body; `acknowledgeLockout` only when given (DG-132). */
function grantsBody(input: SetGrantsInput): SetGrantsInput {
  return {
    ...(input.generalAccess !== undefined
      ? { generalAccess: input.generalAccess }
      : { accessMode: input.accessMode }),
    grants: input.grants.map(grantBody),
    owners: input.owners.map(ownerBody),
    ...(input.acknowledgeLockout ? { acknowledgeLockout: true } : {}),
  };
}

/** An `OwnerSelection` body. */
function ownerBody(owner: OwnerSelection): OwnerSelection {
  return {
    type: "user",
    tenantId: id(owner.tenantId),
    objectId: id(owner.objectId),
  };
}

/**
 * A person of a product's people list: a subject as the file names it (the server's save checks
 * it), or a colleague chosen from the directory.
 */
function personBody(person: string | OwnerSelection): string | OwnerSelection {
  return typeof person === "string" ? person : ownerBody(person);
}

/** A project person: a canonical subject id, or a colleague chosen from the directory. */
function projectPersonBody(
  person: string | OwnerSelection,
): string | OwnerSelection {
  return typeof person === "string" ? id(person) : ownerBody(person);
}

/** The API error for a refused response: the contract's envelope when the body is one. */
function refusal(
  status: number,
  statusText: string,
  parsedBody: unknown,
): ManagedApiError {
  const body = parseErrorBody(parsedBody);
  const error = new ManagedApiError(
    status,
    body?.code ??
      (status === 401 ? "authentication-required" : "service-unavailable"),
    body?.error ?? statusText,
    body?.requestId ?? null,
    body?.problems ?? [],
    body?.rule ?? null,
    body?.column ?? null,
    body?.import ?? null,
    body?.missingParts ?? [],
    body?.reason ?? null,
    body?.brandColours ?? null,
  );
  // DG-278: a session that ended goes to the sign-in screen, once per page (`session-end.ts`).
  noteAuthRefusal(error.status, error.code);
  return error;
}

function invalid(): ManagedApiError {
  return new ManagedApiError(
    503,
    "invalid-response",
    MANAGED_ERROR_MESSAGES["invalid-response"],
  );
}

/** The design system export formats that answer text (the brand pack answers a zip). */
export type DesignExportTextFormat = "design-md" | "css" | "tokens-json";

const DESIGN_EXPORT_ACCEPT: Record<DesignExportTextFormat, string> = {
  "design-md": "text/markdown",
  css: "text/css",
  "tokens-json": "application/json",
};

/** DG-609: the body of `importDesignSystem`: a DESIGN.md as `text`, a PowerPoint or PDF as `file` (base64). */
export type ImportDesignSystemInput = {
  name: string;
  label: string;
  folderId?: string;
  /** An official design system the new one starts from; needs `folderId`. */
  basedOn?: string;
} & (
  | { format: "design-md" | "tokens-json"; text: string }
  | { format: "pptx" | "pdf"; file: string }
);

/** Exactly one way to start, and only its own fields: the server refuses any other mix. */
function designDraftBody(
  input: Parameters<ManagedClient["createDesignDraft"]>[0],
): Record<string, unknown> {
  const named = ({ name, label }: { name: string; label: string }) => ({
    name,
    label,
  });
  const inPackage =
    "packageDraftId" in input && input.packageDraftId !== undefined
      ? { packageDraftId: id(input.packageDraftId) }
      : {};
  if ("newTheme" in input) return { newTheme: named(input.newTheme) };
  if ("newStoryDesign" in input)
    return { newStoryDesign: named(input.newStoryDesign), ...inPackage };
  if ("newPackage" in input)
    return {
      newPackage: named(input.newPackage),
      ...(input.folderId ? { folderId: id(input.folderId) } : {}),
      ...(input.basedOn ? { basedOn: id(input.basedOn) } : {}),
    };
  if ("newDocumentDesign" in input) {
    const { family } = input.newDocumentDesign;
    return {
      newDocumentDesign: {
        ...named(input.newDocumentDesign),
        ...(family ? { family } : {}),
      },
      ...inPackage,
    };
  }
  const asNew =
    "asNew" in input && input.asNew
      ? {
          asNew: named(input.asNew),
          ...("folderId" in input && input.folderId
            ? { folderId: id(input.folderId) }
            : {}),
        }
      : {};
  if ("packageId" in input) return { packageId: id(input.packageId), ...asNew };
  return {
    sourcePublicationId: id(input.sourcePublicationId),
    ...("title" in input && input.title !== undefined
      ? { title: input.title }
      : {}),
    ...asNew,
  };
}

export function createManagedClient(
  fetcher: typeof fetch = (...args) => globalThis.fetch(...args),
  upload: UploadTransport = defaultUploadTransport(fetcher),
): ManagedClient {
  // Memory only: dropped with the page, never written to storage.
  let csrf: Promise<string> | null = null;

  async function send(
    path: string,
    init: RequestInit = {},
    /** DG-338: a conditional read hands the server's 304 back instead of refusing it. */
    notModified = false,
  ): Promise<Response> {
    let response: Response;
    try {
      response = await fetcher(path, {
        ...init,
        cache: "no-store",
        credentials: "same-origin",
        headers: { Accept: "application/json", ...(init.headers ?? {}) },
      });
    } catch (error) {
      if (isAbort(error)) throw error;
      throw new ManagedApiError(0, "network", MANAGED_ERROR_MESSAGES.network);
    }
    if (response.ok || (notModified && response.status === 304))
      return response;
    throw refusal(
      response.status,
      response.statusText,
      await response.json().catch(() => null),
    );
  }

  async function json<T>(
    response: Response,
    parse: (value: unknown) => T,
  ): Promise<T> {
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw invalid();
    }
    try {
      return parse(body);
    } catch (error) {
      if (error instanceof ManagedResponseError) throw invalid();
      throw error;
    }
  }

  function etagOf(response: Response): string {
    const etag = parseResponseEtag(response.headers.get("ETag"));
    if (!etag) throw invalid();
    return etag;
  }

  /** A command's new ETag when one is sent; callers re-read before the next command. */
  async function adminResult(response: Response): Promise<AdminCommandResult> {
    const etag = parseResponseEtag(response.headers.get("ETag"));
    return { value: await json(response, parseAdminUser), etag };
  }

  async function get<T>(
    path: string,
    parse: (value: unknown) => T,
    signal?: AbortSignal,
  ) {
    return json(await send(path, { signal }), parse);
  }

  async function getTagged<T>(
    path: string,
    parse: (value: unknown) => T,
    signal?: AbortSignal,
  ): Promise<Tagged<T>> {
    const response = await send(path, { signal });
    const etag = etagOf(response);
    return { value: await json(response, parse), etag };
  }

  /**
   * DG-338: a read under `If-None-Match: etag`; `null` when the server answers 304 (what the
   * caller holds is current), else the new answer with its tag.
   */
  async function getTaggedIfChanged<T>(
    path: string,
    parse: (value: unknown) => T,
    etag: string,
    signal?: AbortSignal,
  ): Promise<Tagged<T> | null> {
    const response = await send(
      path,
      { signal, headers: { "If-None-Match": etag } },
      true,
    );
    if (response.status === 304) return null;
    const tag = etagOf(response);
    return { value: await json(response, parse), etag: tag };
  }

  function token(): Promise<string> {
    csrf ??= (async () => {
      const response = await send("/api/auth/csrf");
      return json(response, parseCsrfToken);
    })().catch((error: unknown) => {
      csrf = null;
      throw error;
    });
    return csrf;
  }

  const tableImports = (folderId: string) =>
    `${V1}/folders/${id(folderId)}/table-imports`;

  /** A command: CSRF header, optional If-Match and JSON body; one retry on a stale token. */
  async function command(
    method: "POST" | "PUT" | "PATCH" | "DELETE",
    path: string,
    {
      body,
      etag,
      extra = {},
      form,
      bytes,
      signal,
    }: {
      body?: unknown;
      etag?: string;
      extra?: Record<string, string>;
      /** Aborts the request (a long render the person cancelled). */
      signal?: AbortSignal;
      /** A multipart body: the browser sets the boundary, so no Content-Type is written. */
      form?: FormData;
      /** DG-592: a part of a file, sent as it is (`application/octet-stream`). */
      bytes?: Blob;
    } = {},
  ): Promise<Response> {
    const attempt = async () => {
      const headers: Record<string, string> = {
        ...extra,
        "X-CSRF-Token": await token(),
      };
      if (etag !== undefined) {
        if (!parseEtag(etag))
          throw new ManagedApiError(
            428,
            "precondition-required",
            MANAGED_ERROR_MESSAGES["precondition-required"],
          );
        headers["If-Match"] = etag;
      }
      if (body !== undefined) headers["Content-Type"] = "application/json";
      if (bytes !== undefined)
        headers["Content-Type"] = "application/octet-stream";
      return send(path, {
        method,
        headers,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        ...(form !== undefined ? { body: form } : {}),
        ...(bytes !== undefined ? { body: bytes } : {}),
        ...(signal ? { signal } : {}),
      });
    };
    try {
      return await attempt();
    } catch (error) {
      if (error instanceof ManagedApiError && error.code === "csrf-invalid") {
        csrf = null;
        return attempt();
      }
      throw error;
    }
  }

  /**
   * A multipart upload through the upload transport: the same CSRF token and single retry on
   * `csrf-invalid` as `command`, the same error parsing. Returns the parsed body and its ETag.
   */
  async function uploadForm<T>(
    path: string,
    form: FormData,
    parse: (value: unknown) => T,
    { signal, onProgress }: UploadOptions,
  ): Promise<Tagged<T>> {
    const attempt = async () => {
      const headers = {
        Accept: "application/json",
        "X-CSRF-Token": await token(),
      };
      let response;
      try {
        response = await upload({
          url: path,
          method: "POST",
          headers,
          body: form,
          signal,
          onProgress,
        });
      } catch (error) {
        if (error instanceof UploadNetworkError)
          throw new ManagedApiError(0, "network", UPLOAD_NETWORK_MESSAGE);
        throw error;
      }
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(response.text);
      } catch {
        // not JSON: an error keeps the status, a success is an invalid response below
      }
      if (response.status < 200 || response.status > 299)
        throw refusal(response.status, "", parsed);
      const etag = parseResponseEtag(response.headers.get("ETag"));
      if (!etag || parsed === null) throw invalid();
      try {
        return { value: parse(parsed), etag };
      } catch (error) {
        if (error instanceof ManagedResponseError) throw invalid();
        throw error;
      }
    };
    try {
      return await attempt();
    } catch (error) {
      if (error instanceof ManagedApiError && error.code === "csrf-invalid") {
        csrf = null;
        return attempt();
      }
      throw error;
    }
  }

  const media = (documentId: string) =>
    `${V1}/documents/${id(documentId)}/media`;

  const blocks = (documentId: string) =>
    `${V1}/documents/${id(documentId)}/blocks`;

  async function mediaCommand<T>(
    method: "POST" | "PATCH",
    path: string,
    body: unknown,
    parse: (value: unknown) => T,
    etag?: string,
    signal?: AbortSignal,
  ): Promise<Tagged<T>> {
    const response = await command(method, path, { body, etag, signal });
    return { value: await json(response, parse), etag: etagOf(response) };
  }

  return {
    listDocumentMedia: async (documentId, signal) =>
      get(`${media(documentId)}`, parseMediaListing, signal),
    uploadMediaPicture: async (documentId, input, options = {}) => {
      // Validate before building the request: nothing malformed leaves the client.
      const path = `${media(documentId)}/items`;
      const form = new FormData();
      form.append("contentType", input.contentType);
      form.append("name", input.name);
      if (input.folderId !== undefined && input.folderId !== null)
        form.append("folderId", id(input.folderId));
      form.append("file", input.file);
      const item = await uploadForm(path, form, parseMediaItem, options);
      return item;
    },
    importMediaPicture: async (documentId, { url, name, folderId }, signal) =>
      mediaCommand(
        "POST",
        `${media(documentId)}/items/from-link`,
        { url, name, ...(folderId ? { folderId: id(folderId) } : {}) },
        parseMediaItem,
        undefined,
        signal,
      ),
    createMediaFolder: async (documentId, input) =>
      mediaCommand(
        "POST",
        `${media(documentId)}/folders`,
        {
          name: input.name,
          parentId: input.parentId === null ? null : id(input.parentId),
        },
        parseMediaFolder,
      ),
    updateMediaFolder: async (documentId, folderId, patch, etag) =>
      mediaCommand(
        "PATCH",
        `${media(documentId)}/folders/${id(folderId)}`,
        mediaPatch(patch, "parentId"),
        parseMediaFolder,
        etag,
      ),
    deleteMediaFolder: async (documentId, folderId, etag) => {
      await command("DELETE", `${media(documentId)}/folders/${id(folderId)}`, {
        etag,
      });
    },
    updateMediaItem: async (documentId, itemId, patch, etag) =>
      mediaCommand(
        "PATCH",
        `${media(documentId)}/items/${id(itemId)}`,
        mediaPatch(patch, "folderId"),
        parseMediaItem,
        etag,
      ),
    deleteMediaItem: async (documentId, itemId, etag) => {
      await command("DELETE", `${media(documentId)}/items/${id(itemId)}`, {
        etag,
      });
    },
    listDocumentBlocks: async (documentId, signal) =>
      get(blocks(documentId), parseBlockListing, signal),
    getBlock: async (documentId, blockId, { revisionId, signal } = {}) => {
      const path = `${blocks(documentId)}/${id(blockId)}${query({
        revisionId: revisionId === undefined ? undefined : id(revisionId),
      })}`;
      const response = await send(path, { signal });
      // A reader's answer and a deleted block carry no ETag.
      const etag = parseResponseEtag(response.headers.get("ETag"));
      return { value: await json(response, parseBlockDetail), etag };
    },
    createBlock: async (documentId, input) =>
      mediaCommand(
        "POST",
        blocks(documentId),
        { kind: input.kind, title: input.title, definition: input.definition },
        parseBlockSaved,
      ),
    updateBlock: async (documentId, blockId, definition, etag) => {
      const response = await command(
        "PUT",
        `${blocks(documentId)}/${id(blockId)}`,
        { body: { definition }, etag },
      );
      return {
        value: await json(response, parseBlockSaved),
        etag: etagOf(response),
      };
    },
    renameBlock: async (documentId, blockId, title, etag) =>
      mediaCommand(
        "PATCH",
        `${blocks(documentId)}/${id(blockId)}`,
        { title },
        parseBlockSummary,
        etag,
      ),
    deleteBlock: async (documentId, blockId, etag) => {
      await command("DELETE", `${blocks(documentId)}/${id(blockId)}`, {
        etag,
      });
    },
    listFolders: async ({ cursor, limit, signal } = {}) =>
      get(`${V1}/folders${query({ cursor, limit })}`, parseFolderPage, signal),
    getFolder: async (folderId, signal) =>
      getTagged(`${V1}/folders/${id(folderId)}`, parseFolder, signal),
    listDocuments: async ({ view, folderId, cursor, limit, signal }) =>
      get(
        `${V1}/documents${query({ view, folderId: folderId ? id(folderId) : undefined, cursor, limit })}`,
        parseDocumentPage,
        signal,
      ),
    getDocument: async (documentId, signal) =>
      getTagged(`${V1}/documents/${id(documentId)}`, parseDocument, signal),
    // --- DG-543 ---
    previewWhiteboardMerge: async (
      sourceDocumentId,
      targetDocumentId,
      signal,
    ) =>
      get(
        `${V1}/documents/${id(sourceDocumentId)}/whiteboard-merge-preview${query({ targetDocumentId: id(targetDocumentId) })}`,
        parseMergePreview,
        signal,
      ),
    startWhiteboardMerge: async (sourceDocumentId, targetDocumentId) =>
      json(
        await command("POST", `${V1}/whiteboard-merges`, {
          body: {
            sourceDocumentId: id(sourceDocumentId),
            targetDocumentId: id(targetDocumentId),
          },
        }),
        (value) => parseWhiteboardMerge(value),
      ),
    getWhiteboardMerge: async (mergeId, signal) =>
      get(
        `${V1}/whiteboard-merges/${id(mergeId)}`,
        (value) => parseWhiteboardMerge(value),
        signal,
      ),
    resumeWhiteboardMerge: async (mergeId) =>
      json(
        await command("POST", `${V1}/whiteboard-merges/${id(mergeId)}/resume`, {
          body: {},
        }),
        (value) => parseWhiteboardMerge(value),
      ),
    abandonWhiteboardMerge: async (mergeId) =>
      json(
        await command(
          "POST",
          `${V1}/whiteboard-merges/${id(mergeId)}/abandon`,
          { body: {} },
        ),
        (value) => parseWhiteboardMerge(value),
      ),
    listWhiteboardMerges: async (documentId, signal) =>
      get(
        `${V1}/documents/${id(documentId)}/whiteboard-merges`,
        parseWhiteboardMergeList,
        signal,
      ),
    whiteboardMergedInto: async (documentId, scope, signal) =>
      get(
        `${V1}/documents/${id(documentId)}/whiteboard-merged-into${query({ scope: scope === undefined ? undefined : JSON.stringify(scope) })}`,
        parseMergedInto,
        signal,
      ),
    // --- end DG-543 ---
    openEvents: async (lastEventId, signal) =>
      send(`${V1}/events`, {
        signal,
        headers: {
          Accept: "text/event-stream",
          ...(lastEventId ? { "Last-Event-ID": lastEventId } : {}),
        },
      }),
    listRecent: async ({ kind, by, cursor, limit, signal } = {}) =>
      get(
        `${V1}/me/recent${query({ kind, by, cursor, limit })}`,
        parseRecentWork,
        signal,
      ),
    listNeeds: async (signal) => get(`${V1}/me/needs`, parseNeedsList, signal),
    listSince: async ({ limit, signal } = {}) =>
      get(`${V1}/me/since${query({ limit })}`, parseSinceList, signal),
    listMyPublished: async ({ limit, signal } = {}) =>
      get(
        `${V1}/me/published${query({ limit })}`,
        parsePublishedWorkList,
        signal,
      ),
    markHomeSeen: async () => {
      await command("POST", `${V1}/me/home/seen`);
    },
    claimGuideVisit: async (signal) => {
      const response = await command("POST", `${V1}/me/how-to-build/visit`, {
        signal,
      });
      const payload: unknown = await response.json();
      return (
        typeof payload === "object" &&
        payload !== null &&
        "firstVisit" in payload &&
        payload.firstVisit === true
      );
    },
    getMyPins: async (signal) => get(`${V1}/me/pins`, parsePinList, signal),
    setMyPins: async (pins, signal) =>
      json(
        await command("PUT", `${V1}/me/pins`, {
          body: { items: pins.map(({ type, id }) => ({ type, id })) },
          signal,
        }),
        parsePinList,
      ),
    getHomeFeatured: async (signal) =>
      get(`${V1}/home/featured`, parseHomeFeatured, signal),
    getHomeAnnouncement: async (signal) =>
      get(`${V1}/home/announcement`, parseHomeAnnouncement, signal),
    // --- DG-494-C2 ---
    setHomeFeatured: async (publicationIds) =>
      json(
        await command("PUT", `${V1}/admin/home/featured`, {
          body: { publicationIds: publicationIds.map((value) => id(value)) },
        }),
        parseHomeFeatured,
      ),
    // --- end DG-494-C2 ---
    dismissHomeAnnouncement: async (id) => {
      await command(
        "POST",
        `${V1}/home/announcement/${encodeURIComponent(id)}/dismiss`,
      );
    },
    getMySetup: async (signal) =>
      get(`${V1}/me/setup`, parseSetupFacts, signal),
    hideMySetup: async () => {
      await command("POST", `${V1}/me/setup/hide`);
    },
    listRevisions: async (documentId, { cursor, limit, signal } = {}) =>
      get(
        `${V1}/documents/${id(documentId)}/revisions${query({ cursor, limit })}`,
        parseRevisionPage,
        signal,
      ),
    getRevision: async (documentId, revisionId, signal) =>
      get(
        `${V1}/documents/${id(documentId)}/revisions/${id(revisionId)}`,
        parseRevision,
        signal,
      ),
    getRevisionSnapshot: async (documentId, revisionId, signal) =>
      get(
        `${V1}/documents/${id(documentId)}/revisions/${id(revisionId)}/snapshot`,
        parseRenderSnapshot,
        signal,
      ),
    revisionImages: async (documentId, revisionId, signal) =>
      get(
        `${V1}/documents/${id(documentId)}/revisions/${id(revisionId)}/snapshot`,
        parseRevisionImages,
        signal,
      ),
    documentReferences: async (documentId, revisionId, view, signal) =>
      get(
        `${V1}/documents/${id(documentId)}/revisions/${id(revisionId)}/references${query({ view })}`,
        parseDocumentReferences,
        signal,
      ),
    publicationReferences: async (publicationId, view, signal) =>
      get(
        `${V1}/publications/${id(publicationId)}/references${query({ view })}`,
        parseDocumentReferences,
        signal,
      ),
    usedIn: async (documentId, { cursor, limit, part, signal } = {}) =>
      get(
        `${V1}/documents/${id(documentId)}/used-in${query({ cursor, limit, part })}`,
        parseUsedInPage,
        signal,
      ),
    visitDocument: async (documentId, source, viewSource) =>
      json(
        await command("POST", `${V1}/documents/${id(documentId)}/visit`, {
          body: {
            ...("publicationId" in source
              ? { publicationId: id(source.publicationId) }
              : { revisionId: id(source.revisionId) }),
            ...(viewSource ? { source: viewSource } : {}),
          },
        }),
        parseDocumentVisit,
      ),
    downloadPlan: async (kind, documentId, input, signal) =>
      json(
        await command(
          "POST",
          `${V1}/${kind === "workbook" ? "workbooks" : "tables"}/${id(documentId)}/download-plan`,
          { body: input, signal },
        ),
        parseDownloadPlan,
      ),
    startTableImport: async (folderId, input, key, signal) =>
      json(
        await command("POST", tableImports(folderId), {
          body: { fileName: input.fileName, bytes: input.bytes },
          extra: { "Idempotency-Key": id(key) },
          signal,
        }),
        parseTableImport,
      ),
    sendTableImportPart: async (folderId, importId, number, part, signal) =>
      json(
        await command(
          "PUT",
          `${tableImports(folderId)}/${id(importId)}/parts/${Math.trunc(number)}`,
          { bytes: part, signal },
        ),
        parseTableImport,
      ),
    finishTableImport: async (folderId, importId, signal) =>
      json(
        await command(
          "POST",
          `${tableImports(folderId)}/${id(importId)}/finish`,
          { signal },
        ),
        parseTableImport,
      ),
    commitTableImport: async (folderId, importId, choices, key, signal) =>
      json(
        await command(
          "POST",
          `${tableImports(folderId)}/${id(importId)}/commit`,
          { body: choices, extra: { "Idempotency-Key": id(key) }, signal },
        ),
        parseTableImport,
      ),
    readTableImport: async (folderId, importId, signal) =>
      get(
        `${tableImports(folderId)}/${id(importId)}`,
        parseTableImport,
        signal,
      ),
    stopTableImport: async (folderId, importId) => {
      await command("DELETE", `${tableImports(folderId)}/${id(importId)}`);
    },
    downloadRows: async (tableId, input, signal) =>
      json(
        await command("POST", `${V1}/tables/${id(tableId)}/download-rows`, {
          body: input,
          signal,
        }),
        parseDownloadRowsPage,
      ),
    createTableDownloadRecord: async (documentId, input) =>
      json(
        await command(
          "POST",
          `${V1}/documents/${id(documentId)}/export-records`,
          {
            body: {
              acknowledgeUngoverned: true,
              format: input.format,
              audience: input.audience,
              columns: input.columns,
              ...(input.view ? { view: input.view } : {}),
            },
          },
        ),
        parseExportRecord,
      ),
    downloadSetting: async (documentId, signal) => {
      const response = await send(
        `${V1}/documents/${id(documentId)}/download-setting`,
        { signal },
      );
      return {
        etag: parseResponseEtag(response.headers.get("ETag")) ?? null,
        value: await json(response, parseDownloadSetting),
      };
    },
    setDownloadSetting: async (documentId, downloadAllowed, etag) => {
      const response = await command(
        "PUT",
        `${V1}/documents/${id(documentId)}/download-setting`,
        { body: { downloadAllowed }, etag },
      );
      return {
        etag: parseResponseEtag(response.headers.get("ETag")) ?? null,
        value: await json(response, parseDownloadSetting),
      };
    },
    createExportRecord: async (documentId, input) =>
      json(
        await command(
          "POST",
          `${V1}/documents/${id(documentId)}/export-records`,
          {
            body: {
              acknowledgeUngoverned: true,
              format: input.format,
              audience: input.audience,
              ...("publicationId" in input
                ? { publicationId: id(input.publicationId) }
                : { revisionId: id(input.revisionId) }),
              ...(input.partsView ? { partsView: input.partsView } : {}),
              parts: input.parts,
            },
          },
        ),
        parseExportRecord,
      ),
    createWhiteboardExport: async (documentId, input, signal) => {
      const type = input.format === "png" ? "image/png" : "application/pdf";
      const response = await command(
        "POST",
        `${V1}/documents/${id(documentId)}/whiteboard-export`,
        {
          body: {
            acknowledgeUngoverned: true,
            format: input.format,
            theme: input.theme,
            ...(input.format === "png"
              ? { scope: input.scope, scale: input.scale }
              : { pages: input.pages }),
          },
          extra: { Accept: `${type}, application/json` },
          ...(signal ? { signal } : {}),
        },
      );
      const blob = await response.blob().catch(() => {
        throw invalid();
      });
      if (blob.size === 0) throw invalid();
      return {
        blob: blob.type ? blob : new Blob([blob], { type }),
        filename: whiteboardExportFileName(
          response.headers.get("Content-Disposition"),
          input.format,
        ),
      };
    },
    createStoryPdf: async (storyId, input = {}, signal) => {
      const response = await command(
        "POST",
        `${V1}/stories/${id(storyId)}/pdf`,
        {
          body: {
            acknowledgeUngoverned: true,
            ...(input.route !== undefined ? { route: input.route } : {}),
            ...(input.revisionId !== undefined
              ? { revisionId: id(input.revisionId) }
              : {}),
          },
          extra: { Accept: "application/pdf, application/json" },
          ...(signal ? { signal } : {}),
        },
      );
      const blob = await response.blob().catch(() => {
        throw invalid();
      });
      if (blob.size === 0) throw invalid();
      return {
        blob: blob.type ? blob : new Blob([blob], { type: "application/pdf" }),
        filename: pdfFileName(response.headers.get("Content-Disposition")),
      };
    },
    createDownloadRecord: async (documentId, input) =>
      json(
        await command(
          "POST",
          `${V1}/documents/${id(documentId)}/export-records`,
          {
            body: {
              acknowledgeUngoverned: true,
              format: input.format,
              ...("publicationId" in input
                ? { publicationId: id(input.publicationId) }
                : { revisionId: id(input.revisionId) }),
            },
          },
        ),
        parseExportRecord,
      ),
    compare: async (documentId, baseRevisionId, targetRevisionId, signal) =>
      get(
        `${V1}/documents/${id(documentId)}/compare${query({
          baseRevisionId: id(baseRevisionId),
          targetRevisionId: id(targetRevisionId),
        })}`,
        parseCompare,
        signal,
      ),
    historyCompare: async (documentId, fromRevisionId, toRevisionId, signal) =>
      get(
        `${V1}/documents/${id(documentId)}/history/compare${query({
          from: id(fromRevisionId),
          to: id(toRevisionId),
        })}`,
        parseHistoryCompare,
        signal,
      ),
    restoreRevision: async (documentId, input, etag) => {
      const response = await command(
        "POST",
        `${V1}/documents/${id(documentId)}/restore`,
        {
          body: {
            revisionId: id(input.revisionId),
            expectedRevisionId: id(input.expectedRevisionId),
            summary: input.summary,
          },
          etag,
        },
      );
      const next = etagOf(response);
      return { value: await json(response, parseRevision), etag: next };
    },
    saveRevision: async (documentId, input, etag, idempotencyKey) => {
      // Exactly one canonical UUID when given; anything else is never sent.
      const key = idempotencyKey === undefined ? undefined : id(idempotencyKey);
      const response = await command(
        "POST",
        `${V1}/documents/${id(documentId)}/revisions`,
        {
          body: {
            expectedRevisionId: id(input.expectedRevisionId),
            yaml: input.yaml,
            schemaVersion: input.schemaVersion,
            summary: input.summary,
            ...(input.reviewBasePublicationId === undefined
              ? {}
              : {
                  reviewBasePublicationId:
                    input.reviewBasePublicationId === null
                      ? null
                      : id(input.reviewBasePublicationId),
                }),
            ...(input.addedDependencySelections === undefined
              ? {}
              : {
                  addedDependencySelections: input.addedDependencySelections,
                }),
            ...(input.returnedFromRevisionIds === undefined
              ? {}
              : {
                  returnedFromRevisionIds:
                    input.returnedFromRevisionIds.map(id),
                }),
            ...(input.renameOptions === undefined
              ? {}
              : {
                  renameOptions: input.renameOptions.map(
                    ({ key, from, to }) => ({ key, from, to }),
                  ),
                }),
          },
          etag,
          ...(key === undefined ? {} : { extra: { "Idempotency-Key": key } }),
        },
      );
      const next = etagOf(response);
      return { value: await json(response, parseRevision), etag: next };
    },
    deleteDocument: async (documentId, etag) => {
      await command("DELETE", `${V1}/documents/${id(documentId)}`, { etag });
    },
    uploadAsset: async (documentId, input, etag) => {
      const form = new FormData();
      form.append("expectedRevisionId", id(input.expectedRevisionId));
      form.append("contentType", input.contentType);
      form.append("file", input.file);
      const response = await command(
        "POST",
        `${V1}/documents/${id(documentId)}/assets`,
        { form, etag },
      );
      const staged = await json(response, parseStagedAsset);
      // An answer for another document is a malformed answer.
      if (staged.documentId !== documentId) throw invalid();
      return staged;
    },
    markdownImport: async (folderId, upload, mode, expectedPlanDigest) => {
      const response = await command(
        "POST",
        `${V1}/folders/${id(folderId)}/markdown-imports`,
        { form: markdownImportForm(upload, mode, expectedPlanDigest) },
      );
      return json(response, parseMarkdownImport);
    },
    fileImportService: async (signal) =>
      get(`${V1}/file-import-service`, parseFileImportService, signal),
    mcpSkills: async (signal) =>
      get(`${V1}/mcp-skills`, parseMcpSkills, signal),
    importFile: async (folderId, file) => {
      const form = new FormData();
      form.append("file", file, file.name);
      const response = await command(
        "POST",
        `${V1}/folders/${id(folderId)}/file-imports`,
        { form },
      );
      return json(response, parseFileImport);
    },
    listDeleted: async ({ folderId, cursor, limit, signal } = {}) =>
      get(
        `${V1}/deleted-documents${query({ folderId: folderId ? id(folderId) : undefined, cursor, limit })}`,
        parseDeletedDocumentPage,
        signal,
      ),
    getDeleted: async (documentId, signal) =>
      getTagged(
        `${V1}/deleted-documents/${id(documentId)}`,
        parseDeletedDocument,
        signal,
      ),
    listDeletedFolders: async ({ cursor, limit, signal } = {}) =>
      get(
        `${V1}/deleted-folders${query({ cursor, limit })}`,
        parseDeletedFolderPage,
        signal,
      ),
    getDeletedFolder: async (folderId, signal) =>
      getTagged(
        `${V1}/deleted-folders/${id(folderId)}`,
        parseDeletedFolder,
        signal,
      ),
    restoreDeletedFolder: async (folderId, etag) =>
      json(
        await command("POST", `${V1}/folders/${id(folderId)}/restore-deleted`, {
          body: {},
          etag,
        }),
        parseFolder,
      ),
    restoreDeleted: async (documentId, etag) => {
      const response = await command(
        "POST",
        `${V1}/documents/${id(documentId)}/restore-deleted`,
        { body: {}, etag },
      );
      return json(response, parseDocument);
    },
    createFolder: async (input) =>
      json(
        await command("POST", `${V1}/folders`, {
          body: {
            ...input,
            parentId: input.parentId && id(input.parentId),
            grants: input.grants.map(grantBody),
            ...("owners" in input
              ? { owners: input.owners.map(ownerBody) }
              : {}),
          },
        }),
        parseFolder,
      ),
    renameFolder: async (folderId, etag, name) =>
      json(
        await command("PATCH", `${V1}/folders/${id(folderId)}`, {
          body: { name },
          etag,
        }),
        parseFolder,
      ),
    deleteFolder: async (folderId, etag) => {
      await command("DELETE", `${V1}/folders/${id(folderId)}`, { etag });
    },
    createDesignDraft: async (input) =>
      json(
        await command("POST", `${V1}/design-drafts`, {
          body: designDraftBody(input),
        }),
        parseDesignDraft,
      ),
    importDesignSystem: async (input) =>
      json(
        await command("POST", `${V1}/design-systems/imports`, {
          body: {
            format: input.format,
            name: input.name,
            label: input.label,
            ...(input.folderId ? { folderId: id(input.folderId) } : {}),
            ...(input.basedOn ? { basedOn: id(input.basedOn) } : {}),
            ...("text" in input ? { text: input.text } : { file: input.file }),
          },
        }),
        parseDesignSystemImport,
      ),
    confirmDesignChecks: async (documentId, input) =>
      json(
        await command(
          "POST",
          `${V1}/design-drafts/${id(documentId)}/checks/confirm`,
          {
            body: {
              keys:
                input.keys === "all"
                  ? "all"
                  : input.keys.map(({ part, key }) => ({ part, key })),
              ...(input.expectedRevisionId
                ? { expectedRevisionId: id(input.expectedRevisionId) }
                : {}),
            },
          },
        ),
        parseDesignChecksConfirmation,
      ),
    createCopy: async (input) =>
      json(
        await command("POST", `${V1}/copies`, {
          body: {
            sourcePublicationId: id(input.sourcePublicationId),
            ...(input.title === undefined ? {} : { title: input.title }),
            ...(input.rows === undefined ? {} : { rows: input.rows }),
          },
        }),
        parseCopy,
      ),
    promoteImage: async (documentId, input, idempotencyKey) => {
      // Exactly one canonical UUID per promote attempt; anything else is never sent.
      const key = id(idempotencyKey);
      const response = await command(
        "POST",
        `${V1}/documents/${id(documentId)}/image-assets`,
        {
          body: {
            assetId: id(input.assetId),
            folderId: id(input.folderId),
            title: input.title,
            ...(input.alt === undefined ? {} : { alt: input.alt }),
            ...(input.caption === undefined ? {} : { caption: input.caption }),
            ...(input.credit === undefined ? {} : { credit: input.credit }),
          },
          extra: { "Idempotency-Key": key },
        },
      );
      return {
        value: await json(response, parseDocument),
        etag: etagOf(response),
      };
    },
    getComponentStatus: async (documentId, signal) => {
      const response = await send(
        `${V1}/documents/${id(documentId)}/component`,
        { signal },
      );
      const etag = parseResponseEtag(response.headers.get("ETag"));
      return { value: await json(response, parseComponentStatus), etag };
    },
    listComponentMatches: async ({ view, folderId, cursor, limit, signal }) =>
      get(
        `${V1}/components/matches${query({ view, folderId: folderId ? id(folderId) : undefined, cursor, limit })}`,
        parseComponentMatchPage,
        signal,
      ),
    linkComponentCatalog: async (documentId, etag, input) => {
      const response = await command(
        "POST",
        `${V1}/documents/${id(documentId)}/component/catalog-link`,
        {
          body: {
            expectedRevisionId: id(input.expectedRevisionId),
            catalogRef: input.catalogRef,
          },
          etag,
        },
      );
      return {
        value: await json(response, parseComponentStatus),
        etag: etagOf(response),
      };
    },
    previewComponentReplacements: async (documentId, { cursor, signal } = {}) =>
      get(
        `${V1}/documents/${id(documentId)}/component/replacements${query({ cursor })}`,
        parseComponentReplacementReview,
        signal,
      ),
    replaceComponentOccurrences: async (documentId, input) =>
      json(
        await command(
          "POST",
          `${V1}/documents/${id(documentId)}/component/replace`,
          {
            body: {
              publicationId: id(input.publicationId),
              documents: input.documents.map((d) => ({
                documentId: id(d.documentId),
                revisionId: id(d.revisionId),
                keys: [...d.keys],
              })),
            },
          },
        ),
        parseComponentReplaceResult,
      ),
    renameDocument: async (documentId, etag, title) => {
      const response = await command(
        "PATCH",
        `${V1}/documents/${id(documentId)}`,
        { body: { title }, etag },
      );
      return {
        value: await json(response, parseDocument),
        etag: etagOf(response),
      };
    },
    getTags: async (item, signal) => get(tagPath(item), parseItemTags, signal),
    setTags: async (item, tags) =>
      json(
        await command("PATCH", tagPath(item), { body: { tags: [...tags] } }),
        parseItemTags,
      ),
    tagSuggestions: async (text, signal) =>
      get(
        `${V1}/tags${query({ query: text?.slice(0, 200) })}`,
        parseTagSuggestions,
        signal,
      ),
    createDocument: async (input) =>
      json(
        await command("POST", `${V1}/documents`, { body: input }),
        parseDocument,
      ),
    makeLocalCopy: async (chartId, input) =>
      json(
        await command("POST", `${V1}/documents/${id(chartId)}/local-copy`, {
          body: input,
        }),
        parseDocument,
      ),
    createFromTemplate: async (templateId, input) =>
      json(
        await command(
          "POST",
          `${V1}/documents/${id(templateId)}/new-document`,
          { body: input },
        ),
        parseDocument,
      ),
    copyWhiteboard: async (documentId, input = {}) =>
      json(
        await command("POST", `${V1}/documents/${id(documentId)}/copy`, {
          body: input,
        }),
        parseDocument,
      ),
    moveToLibrary: async (chartId, etag) => {
      const response = await command(
        "POST",
        `${V1}/documents/${id(chartId)}/move-to-library`,
        { body: {}, etag },
      );
      return {
        value: await json(response, parseDocument),
        etag: etagOf(response),
      };
    },
    listProjects: async ({
      scope,
      q,
      type,
      tag,
      product,
      owner,
      archived,
      stage,
      cursor,
      limit,
      signal,
    } = {}) =>
      get(
        `${V1}/projects${query({
          scope,
          q,
          type,
          tag,
          product: product === undefined ? undefined : id(product),
          owner: owner === undefined ? undefined : id(owner),
          archived: archived === undefined ? undefined : String(archived),
          stage,
          cursor,
          limit,
        })}`,
        parseProjectPage,
        signal,
      ),
    getProject: async (documentId, signal) =>
      get(`${V1}/projects/${id(documentId)}`, parseProjectResolved, signal),
    getProjectTagged: async (documentId, signal) =>
      getTagged(
        `${V1}/projects/${id(documentId)}`,
        parseProjectResolved,
        signal,
      ),
    getProjectIfChanged: async (documentId, etag, signal) =>
      getTaggedIfChanged(
        `${V1}/projects/${id(documentId)}`,
        parseProjectResolved,
        etag,
        signal,
      ),
    createProject: async (input) =>
      json(
        await command("POST", `${V1}/projects`, {
          body: {
            parentFolderId: id(input.parentFolderId),
            name: input.name,
            slug: input.slug,
            type: input.type,
            ...(input.summary ? { summary: input.summary } : {}),
          },
        }),
        parseCreatedProject,
      ),
    listProducts: async ({ root, depth, signal } = {}) =>
      get(
        `${V1}/products${query({
          root: root === undefined ? undefined : id(root),
          depth,
        })}`,
        parseProductTree,
        signal,
      ),
    getProduct: async (documentId, signal) =>
      get(`${V1}/products/${id(documentId)}`, parseProductResolved, signal),
    getProductTagged: async (documentId, signal) =>
      getTagged(
        `${V1}/products/${id(documentId)}`,
        parseProductResolved,
        signal,
      ),
    getProductIfChanged: async (documentId, etag, signal) =>
      getTaggedIfChanged(
        `${V1}/products/${id(documentId)}`,
        parseProductResolved,
        etag,
        signal,
      ),
    productUses: async (request, signal) =>
      get(productUsesPath(request), parseProductUsesPage, signal),
    createProduct: async (input) =>
      json(
        await command("POST", `${V1}/products`, {
          body: {
            parentFolderId: id(input.parentFolderId),
            name: input.name,
            slug: input.slug,
            ...(input.summary ? { summary: input.summary } : {}),
          },
        }),
        parseCreatedProduct,
      ),
    createProductFromCatalog: async (input) =>
      json(
        await command("POST", `${V1}/products/from-catalog`, {
          body: {
            parentFolderId: id(input.parentFolderId),
            catalog: input.catalog,
          },
        }),
        parseProductFromCatalogCreated,
      ),
    setProductPeople: async (documentId, etag, category, people) => {
      const response = await command(
        "PUT",
        `${V1}/products/${id(documentId)}/people`,
        { body: { category, subjects: people.map(personBody) }, etag },
      );
      const resolved = await json(response, parseProductResolved);
      const fresh = parseResponseEtag(response.headers.get("ETag"));
      return fresh ? { ...resolved, etag: fresh } : resolved;
    },
    setProjectStage: async (documentId, etag, { stage, reason }) => {
      const response = await command(
        "PUT",
        `${V1}/projects/${id(documentId)}/stage`,
        {
          body: {
            stage,
            ...(stage === "archived" && reason?.trim()
              ? { reason: reason.trim() }
              : {}),
          },
          etag,
        },
      );
      const resolved = await json(response, parseProjectResolved);
      const fresh = parseResponseEtag(response.headers.get("ETag"));
      return fresh ? { ...resolved, etag: fresh } : resolved;
    },
    setProjectContributors: async (documentId, etag, subjects) => {
      const response = await command(
        "PUT",
        `${V1}/projects/${id(documentId)}/contributors`,
        {
          body: { subjects: subjects.map(projectPersonBody) },
          ...(etag ? { etag } : {}),
        },
      );
      const resolved = await json(response, parseProjectResolved);
      const fresh = parseResponseEtag(response.headers.get("ETag"));
      return fresh ? { ...resolved, etag: fresh } : resolved;
    },
    setProjectOwner: async (documentId, etag, subject) => {
      const response = await command(
        "PUT",
        `${V1}/projects/${id(documentId)}/owner`,
        {
          body: { subject: projectPersonBody(subject) },
          ...(etag ? { etag } : {}),
        },
      );
      const resolved = await json(response, parseProjectResolved);
      const fresh = parseResponseEtag(response.headers.get("ETag"));
      return fresh ? { ...resolved, etag: fresh } : resolved;
    },
    applyToProject: async (documentId, note) =>
      json(
        await command("POST", `${V1}/projects/${id(documentId)}/applications`, {
          body: { note: note.trim() },
        }),
        parseApplication,
      ),
    listApplications: async (
      documentId,
      { status, cursor, limit, signal } = {},
    ) =>
      get(
        `${V1}/projects/${id(documentId)}/applications${query({
          status,
          cursor,
          limit,
        })}`,
        parseApplicationPage,
        signal,
      ),
    decideApplication: async (
      documentId,
      applicationId,
      { decision, comment },
    ) =>
      json(
        await command(
          "POST",
          `${V1}/projects/${id(documentId)}/applications/${id(applicationId)}/decision`,
          {
            body: {
              decision,
              ...(decision === "decline" && comment?.trim()
                ? { comment: comment.trim() }
                : {}),
            },
          },
        ),
        parseApplication,
      ),
    followProject: async (documentId) =>
      json(
        await command("PUT", `${V1}/projects/${id(documentId)}/follow`),
        parseProjectFollow,
      ),
    unfollowProject: async (documentId) =>
      json(
        await command("DELETE", `${V1}/projects/${id(documentId)}/follow`),
        parseProjectFollow,
      ),

    getPersonalArea: async ({ cursor, limit, signal } = {}) =>
      getTagged(
        `${V1}/personal${query({ cursor, limit })}`,
        parsePersonalArea,
        signal,
      ),
    getPublicArea: async ({ cursor, limit, signal } = {}) =>
      getTagged(
        `${V1}/public${query({ cursor, limit })}`,
        parsePublicArea,
        signal,
      ),
    getCatalogArea: async ({ cursor, limit, signal } = {}) =>
      getTagged(
        `${V1}/catalog-area${query({ cursor, limit })}`,
        parseCatalogArea,
        signal,
      ),
    getDesignArea: async ({ cursor, limit, include, signal } = {}) =>
      getTagged(
        `${V1}/design-area${query({ cursor, limit, include })}`,
        parseDesignArea,
        signal,
      ),
    getDesignSystems: async (signal) =>
      get(`${V1}/design-systems`, parseDesignSystemList, signal),
    getDesignSystemNames: async (signal) =>
      get(`${V1}/design-systems?view=names`, parseDesignSystemNames, signal),
    getDesignSystem: async (system, signal) =>
      get(
        `${V1}/design-systems/${encodeURIComponent(system)}`,
        parseDesignSystem,
        signal,
      ),
    getDesignSystemWithoutUsage: async (system, signal) =>
      get(
        `${V1}/design-systems/${encodeURIComponent(system)}?view=without-usage`,
        parseDesignSystemWithoutUsage,
        signal,
      ),
    getDesignSystemExport: async (system, signal, format = "design-md") =>
      (
        await send(
          `${V1}/design-systems/${encodeURIComponent(system)}/export?format=${format}`,
          { signal, headers: { Accept: DESIGN_EXPORT_ACCEPT[format] } },
        )
      ).text(),
    getDesignSystemBrandPack: async (system, signal) =>
      (
        await send(
          `${V1}/design-systems/${encodeURIComponent(system)}/export?format=brand-pack`,
          { signal, headers: { Accept: "application/zip" } },
        )
      ).blob(),
    getFolderDesignSystem: async (folderId, signal, withCounts) =>
      get(
        withCounts
          ? `${V1}/folders/${id(folderId)}/design-system?include=counts`
          : `${V1}/folders/${id(folderId)}/design-system`,
        parseFolderDesignSystem,
        signal,
      ),
    setFolderDesignSystem: async (folderId, packageId) =>
      json(
        await command("PUT", `${V1}/folders/${id(folderId)}/design-system`, {
          body: { packageId: id(packageId) },
        }),
        parseFolderDesignSystem,
      ),
    clearFolderDesignSystem: async (folderId) =>
      json(
        await command("DELETE", `${V1}/folders/${id(folderId)}/design-system`),
        parseFolderDesignSystem,
      ),
    setDesignDefault: async ({ kind, name }) =>
      json(
        await command("PUT", `${V1}/admin/design-defaults`, {
          body: { kind, name },
        }),
        parseDesignDefaults,
      ),
    listShared: async ({ cursor, limit, signal } = {}) =>
      get(`${V1}/shared${query({ cursor, limit })}`, parseFolderPage, signal),
    listSharedArrangementFolders: async (signal) =>
      get(`${V1}/shared/folders`, parseSharedArrangementFolderList, signal),
    createSharedArrangementFolder: async ({ name, parentId }) =>
      json(
        await command("POST", `${V1}/shared/folders`, {
          body: { name, parentId: parentId && id(parentId) },
        }),
        parseSharedArrangementFolder,
      ),
    updateSharedArrangementFolder: async (folderId, etag, input) =>
      json(
        await command("PATCH", `${V1}/shared/folders/${id(folderId)}`, {
          body: {
            ...(input.name === undefined ? {} : { name: input.name }),
            ...(input.parentId === undefined
              ? {}
              : { parentId: input.parentId && id(input.parentId) }),
          },
          etag,
        }),
        parseSharedArrangementFolder,
      ),
    deleteSharedArrangementFolder: async (folderId, etag) => {
      await command("DELETE", `${V1}/shared/folders/${id(folderId)}`, {
        etag,
      });
    },
    moveSharedItem: async (itemId, input) =>
      json(
        await command("POST", `${V1}/shared/items/${id(itemId)}/move`, {
          body: {
            kind: input.kind,
            area: input.area,
            ...(input.folderId === undefined
              ? {}
              : { folderId: id(input.folderId) }),
          },
        }),
        parseSharedPlacement,
      ),
    listGrants: async (folderId, signal) =>
      getTagged(`${V1}/folders/${id(folderId)}/grants`, parseGrantPage, signal),
    setGrants: async (folderId, input, etag) => {
      const response = await command(
        "PUT",
        `${V1}/folders/${id(folderId)}/grants`,
        {
          body: grantsBody(input),
          etag,
        },
      );
      const next = etagOf(response);
      return { value: await json(response, parseFolder), etag: next };
    },
    previewGrants: async (folderId, input) =>
      json(
        await command("POST", `${V1}/folders/${id(folderId)}/grants/preview`, {
          body: grantsBody({ ...input, acknowledgeLockout: undefined }),
        }),
        parseGrantsPreview,
      ),
    sendShareEmail: async (folderId, recipients) =>
      json(
        await command("POST", `${V1}/folders/${id(folderId)}/grants/email`, {
          body: { recipients: recipients.map(ownerBody) },
        }),
        parseShareEmailResult,
      ),
    searchPrincipals: async (
      folderId,
      { query: text, type, documentId, cursor, limit, signal },
    ) =>
      get(
        `${V1}/folders/${id(folderId)}/principals${query({
          query: text,
          type,
          documentId: documentId === undefined ? undefined : id(documentId),
          limit,
          cursor,
        })}`,
        parsePrincipalPage,
        signal,
      ),
    previewMove: async (kind, resourceId, destinationFolderId) =>
      json(
        await command(
          "POST",
          `${V1}/${kind === "folder" ? "folders" : "documents"}/${id(resourceId)}/move-preview`,
          { body: { destinationFolderId: id(destinationFolderId) } },
        ),
        parseMovePreview,
      ),
    commitMove: async (kind, resourceId, input, etag) => {
      if (!parseEtag(input.expectedDestinationEtag))
        throw new ManagedApiError(
          428,
          "precondition-required",
          MANAGED_ERROR_MESSAGES["precondition-required"],
        );
      const response = await command(
        "POST",
        `${V1}/${kind === "folder" ? "folders" : "documents"}/${id(resourceId)}/move`,
        {
          body: {
            previewId: id(input.previewId),
            destinationFolderId: id(input.destinationFolderId),
            expectedDestinationEtag: input.expectedDestinationEtag,
            acknowledgeExposure: input.acknowledgeExposure,
            ...(input.acknowledgeLockout ? { acknowledgeLockout: true } : {}),
          },
          etag,
        },
      );
      const next = etagOf(response);
      const value =
        kind === "folder"
          ? await json(response, parseFolder)
          : await json(response, parseDocument);
      return { value, etag: next };
    },
    listProposals: async ({ view, status, cursor, limit, signal }) =>
      get(
        `${V1}/proposals${query({ view, status, cursor, limit })}`,
        parseReviewProposalPage,
        signal,
      ),
    submitProposal: async (input) =>
      json(
        await command("POST", `${V1}/proposals`, {
          body: {
            ...(input.targetFolderId !== undefined
              ? { targetFolderId: id(input.targetFolderId) }
              : { targetDocumentId: id(input.targetDocumentId) }),
            submittedDocumentId: id(input.submittedDocumentId),
            submittedRevisionId: id(input.submittedRevisionId),
            expectedPublicationId:
              input.expectedPublicationId && id(input.expectedPublicationId),
            summary: input.summary,
            ...(input.rows === undefined ? {} : { rows: input.rows }),
            ...(input.sourceAnswers === undefined
              ? {}
              : {
                  sourceAnswers: input.sourceAnswers.map((one) => ({
                    source: id(one.source),
                    answer: one.answer,
                  })),
                }),
          },
        }),
        parseProposal,
      ),
    getProposal: async (proposalId, signal) =>
      getTagged(
        `${V1}/proposals/${id(proposalId)}`,
        parseReviewProposal,
        signal,
      ),
    getReview: async (proposalId, signal) =>
      getTagged(
        `${V1}/proposals/${id(proposalId)}/review`,
        parseReview,
        signal,
      ),
    getProposalCharts: async (proposalId, from, signal) =>
      get(
        `${V1}/proposals/${id(proposalId)}/charts${query({ from })}`,
        parseApprovalCharts,
        signal,
      ),
    decideProposal: async (proposalId, input, etag) => {
      const response = await command(
        "POST",
        `${V1}/proposals/${id(proposalId)}/decision`,
        { body: { decision: input.decision, comment: input.comment }, etag },
      );
      const next = etagOf(response);
      return { value: await json(response, parseReviewProposal), etag: next };
    },
    getProposalMerge: async (proposalId, signal) =>
      get(
        `${V1}/proposals/${id(proposalId)}/merge`,
        parseProposalMerge,
        signal,
      ),
    approveProposal: async (proposalId, input, etag, idempotencyKey) => {
      // Exactly one canonical UUID per approval attempt; anything else is never sent.
      const key = id(idempotencyKey);
      const response = await command(
        "POST",
        `${V1}/proposals/${id(proposalId)}/approve`,
        {
          body: {
            expectedPublicationId:
              input.expectedPublicationId && id(input.expectedPublicationId),
            submittedRevisionId: id(input.submittedRevisionId),
            comment: input.comment,
            ...(input.publishedChartsDigest === undefined
              ? {}
              : { publishedChartsDigest: input.publishedChartsDigest }),
            ...(input.publishedTextDigest === undefined
              ? {}
              : { publishedTextDigest: input.publishedTextDigest }),
          },
          etag,
          extra: { "Idempotency-Key": key },
        },
      );
      const next = etagOf(response);
      return { value: await json(response, parsePublication), etag: next };
    },
    previewFolderPublication: async (folderId, input) =>
      json(
        await command("POST", `${V1}/folders/${id(folderId)}/publish-preview`, {
          body: {
            ...(input.destinationFolderId !== undefined
              ? { destinationFolderId: id(input.destinationFolderId) }
              : {}),
            ...(input.access === "people" ? { access: "people" } : {}),
          },
        }),
        parseFolderPublicationPreview,
      ),
    createFolderPublication: async (input) => {
      const response = await command("POST", `${V1}/folder-publications`, {
        body: {
          sourceFolderId: id(input.sourceFolderId),
          ...(input.destinationFolderId !== undefined
            ? { destinationFolderId: id(input.destinationFolderId) }
            : {}),
          ...(input.summary ? { summary: input.summary } : {}),
          ...(input.access === "people"
            ? { access: "people", readers: (input.readers ?? []).map(id) }
            : {}),
          ...(input.leaveOut ? { leaveOut: true } : {}),
        },
      });
      const etag = etagOf(response);
      return { value: await json(response, parseFolderPublication), etag };
    },
    listFolderPublications: async (role, signal) =>
      get(
        `${V1}/folder-publications${query({ role })}`,
        parseFolderPublicationList,
        signal,
      ),
    getFolderPublication: async (publicationId, signal) =>
      getTagged(
        `${V1}/folder-publications/${id(publicationId)}`,
        parseFolderPublication,
        signal,
      ),
    getFolderPublicationItem: async (publicationId, documentId, signal) =>
      get(
        `${V1}/folder-publications/${id(publicationId)}/items/${id(documentId)}`,
        parseFolderPublicationItemSnapshot,
        signal,
      ),
    getFolderPublicationItemCharts: async (
      publicationId,
      documentId,
      from,
      signal,
    ) =>
      get(
        `${V1}/folder-publications/${id(publicationId)}/items/${id(documentId)}/charts${query({ from })}`,
        parseApprovalCharts,
        signal,
      ),
    decideFolderPublication: async (publicationId, input, etag) => {
      const response = await command(
        "POST",
        `${V1}/folder-publications/${id(publicationId)}/decision`,
        {
          body: {
            decision: input.decision,
            ...(input.comment ? { comment: input.comment } : {}),
          },
          etag,
        },
      );
      const next = etagOf(response);
      return {
        value: await json(response, parseFolderPublication),
        etag: next,
      };
    },
    approveFolderPublication: async (publicationId, input, etag, key) => {
      // One canonical UUID per approval attempt, like approveProposal.
      const idempotencyKey = id(key);
      const response = await command(
        "POST",
        `${V1}/folder-publications/${id(publicationId)}/approve`,
        {
          body: { comment: input.comment },
          etag,
          extra: { "Idempotency-Key": idempotencyKey },
        },
      );
      const next = etagOf(response);
      return {
        value: await json(response, parseFolderPublication),
        etag: next,
      };
    },
    continueFolderPublication: async (publicationId) => {
      const response = await command(
        "POST",
        `${V1}/folder-publications/${id(publicationId)}/continue`,
        { body: {} },
      );
      const next = etagOf(response);
      return {
        value: await json(response, parseFolderPublication),
        etag: next,
      };
    },
    reconcileProposal: async (proposalId, input, etag) =>
      json(
        await command("POST", `${V1}/proposals/${id(proposalId)}/reconcile`, {
          body: { expectedRevisionId: id(input.expectedRevisionId) },
          etag,
        }),
        parseProposalReconciliation,
      ),
    getWhiteboardCombine: async (proposalId, signal) =>
      get(
        `${V1}/proposals/${id(proposalId)}/whiteboard-combine`,
        parseWhiteboardCombinePreview,
        signal,
      ),
    combineWhiteboardProposal: async (
      proposalId,
      input,
      etag,
      idempotencyKey,
    ) =>
      json(
        await command(
          "POST",
          `${V1}/proposals/${id(proposalId)}/whiteboard-combine`,
          {
            body: {
              expectedRevisionId: id(input.expectedRevisionId),
              resolutions: { ...input.resolutions },
            },
            etag,
            extra: { "Idempotency-Key": id(idempotencyKey) },
          },
        ),
        parseWhiteboardCombination,
      ),
    listPublications: async (documentId, { cursor, limit, signal } = {}) =>
      get(
        `${V1}/documents/${id(documentId)}/publications${query({ cursor, limit })}`,
        parsePublicationPage,
        signal,
      ),
    listLibrary: async ({
      folderId,
      query: text,
      cursor,
      limit,
      signal,
    } = {}) =>
      get(
        `${V1}/library${query({ folderId: folderId ? id(folderId) : undefined, query: text, cursor, limit })}`,
        parsePublishedDocumentPage,
        signal,
      ),
    searchDocuments: async ({
      query: text,
      titleOnly,
      cursor,
      limit,
      signal,
      objective,
      mode,
      literal,
      typing,
      area,
      kinds,
      withinFolderId,
      tags,
      dateField,
      from,
      to,
      sort,
    }) =>
      get(
        `${V1}/search${query({
          query: text,
          titleOnly: titleOnly ? "true" : undefined,
          objective,
          mode,
          literal: literal ? "true" : undefined,
          typing: typing ? "true" : undefined,
          area,
          kinds: kinds?.length ? kinds.join(",") : undefined,
          withinFolderId: withinFolderId ? id(withinFolderId) : undefined,
          tags: tags?.length ? tags.join(",") : undefined,
          dateField,
          from,
          to,
          sort,
          cursor,
          limit,
        })}`,
        parseSearchResponse,
        signal,
      ),
    searchReferences: async ({
      query: text,
      typing,
      partTypes,
      target,
      kinds,
      withinFolderId,
      cursor,
      limit,
      signal,
    }) =>
      get(
        `${V1}/search${query({
          query: text,
          objective: "reference",
          typing: typing ? "true" : undefined,
          partTypes: partTypes?.length ? partTypes.join(",") : undefined,
          target: target ? id(target) : undefined,
          kinds: kinds?.length ? kinds.join(",") : undefined,
          withinFolderId: withinFolderId ? id(withinFolderId) : undefined,
          cursor,
          limit,
        })}`,
        parseSearchReferenceResponse,
        signal,
      ),
    getPublishedDocument: async (documentId, signal) =>
      get(
        `${V1}/documents/${id(documentId)}/published`,
        parsePublishedDocument,
        signal,
      ),
    getPublication: async (publicationId, signal) =>
      get(`${V1}/publications/${id(publicationId)}`, parsePublication, signal),
    getDocumentViews: async (documentId, options = {}) =>
      get(
        `${V1}/documents/${id(documentId)}/views?${new URLSearchParams({
          window: options.window ?? "30d",
        })}`,
        parseAssetViews,
        options.signal,
      ),
    getDocumentChangedSinceVisit: async (documentId, shown, signal) =>
      get(
        `${V1}/documents/${id(documentId)}/changed-since-visit${query(
          "publicationId" in shown
            ? { publicationId: shown.publicationId }
            : { revisionId: shown.revisionId },
        )}`,
        parseDocumentChangedSinceVisit,
        signal,
      ),
    readChartRows: async (documentId, shown, signal) =>
      get(
        `${V1}/charts/${id(documentId)}/rows${query(
          "publicationId" in shown
            ? { publicationId: id(shown.publicationId) }
            : "proposalId" in shown
              ? { proposalId: id(shown.proposalId) }
              : { revisionId: id(shown.revisionId) },
        )}`,
        parseChartRows,
        signal,
      ),
    readProposalChartRows: async (proposalId, signal) =>
      get(
        `${V1}/proposals/${id(proposalId)}/chart-rows`,
        parseProposalChartRows,
        signal,
      ),
    publicationImages: async (publicationId, signal) =>
      get(
        `${V1}/publications/${id(publicationId)}/snapshot`,
        parsePublicationImages,
        signal,
      ),
    getPublicationSnapshot: async (publicationId, signal) =>
      get(
        `${V1}/publications/${id(publicationId)}/snapshot`,
        parsePublicationSnapshot,
        signal,
      ),

    listApiKeys: async (signal) =>
      get(`${V1}/me/api-keys`, parseApiKeyList, signal),
    createApiKey: async (input) =>
      json(
        await command("POST", `${V1}/me/api-keys`, {
          body: { name: input.name, validity: input.validity },
        }),
        parseCreatedApiKey,
      ),
    revokeApiKey: async (keyId) => {
      await command("DELETE", `${V1}/me/api-keys/${id(keyId)}`);
    },

    inbox: async ({ cursor, limit, signal } = {}) =>
      get(`${V1}/me/inbox${query({ cursor, limit })}`, parseInboxPage, signal),
    inboxUnread: async (signal) =>
      get(`${V1}/me/inbox/unread`, parseInboxUnread, signal),
    markInboxRead: async (entryId) => {
      await command("POST", `${V1}/me/inbox/${id(entryId)}/read`);
    },
    markAllInboxRead: async () => {
      await command("POST", `${V1}/me/inbox/read-all`);
    },
    documentWatch: async (documentId, signal) =>
      get(
        `${V1}/documents/${id(documentId)}/watch`,
        parseDocumentWatch,
        signal,
      ),
    setDocumentWatch: async (documentId, state) =>
      json(
        await command("PUT", `${V1}/documents/${id(documentId)}/watch`, {
          body: { state },
        }),
        parseDocumentWatch,
      ),
    notificationSettings: async (signal) =>
      get(`${V1}/me/notification-settings`, parseNotificationSettings, signal),
    setNotificationSettings: async (offEvents, email) =>
      json(
        await command("PUT", `${V1}/me/notification-settings`, {
          body: {
            offEvents: [...offEvents],
            ...(email === undefined ? {} : { email }),
          },
        }),
        parseNotificationSettings,
      ),

    listAdminUsers: async ({ status, cursor, limit, signal } = {}) =>
      get(
        `${V1}/admin/users${query({ cursor, limit, status })}`,
        parseAdminUserPage,
        signal,
      ),
    listAuditRecords: async ({
      from,
      to,
      action,
      actorId,
      cursor,
      limit,
      signal,
    }) =>
      get(
        `${V1}/admin/audit${query({ from, to, action, actorId, cursor, limit })}`,
        parseAuditRecordPage,
        signal,
      ),
    getAdminUser: async (subjectId, signal) =>
      getTagged(`${V1}/admin/users/${id(subjectId)}`, parseAdminUser, signal),
    suspendUser: async (subjectId, reason, etag) =>
      adminResult(
        await command("POST", `${V1}/admin/users/${id(subjectId)}/suspension`, {
          body: { reason },
          etag,
        }),
      ),
    reactivateUser: async (subjectId, etag) =>
      adminResult(
        await command(
          "DELETE",
          `${V1}/admin/users/${id(subjectId)}/suspension`,
          { etag },
        ),
      ),
    signOutUser: async (subjectId) =>
      json(
        await command("POST", `${V1}/admin/users/${id(subjectId)}/sign-out`),
        parseSignOutResult,
      ),
    bulkSuspendUsers: async (reason, people) =>
      json(
        await command("POST", `${V1}/admin/bulk/suspension`, {
          body: {
            reason,
            people: people.map((person) => ({
              subjectId: id(person.subjectId),
              etag: person.etag,
            })),
          },
        }),
        parseBulkSuspensionResult,
      ),
    bulkSignOutUsers: async (subjectIds) =>
      json(
        await command("POST", `${V1}/admin/bulk/sign-out`, {
          body: { people: subjectIds.map((subjectId) => id(subjectId)) },
        }),
        parseBulkSignOutResult,
      ),
    searchAdminDirectory: async (text, limit, signal) =>
      get(
        `${V1}/admin/directory${query({ query: text, limit })}`,
        parseAdminDirectory,
        signal,
      ),
    inviteUser: async (person) =>
      adminResult(
        await command("POST", `${V1}/admin/invitations`, {
          body: {
            person: {
              type: "user",
              tenantId: id(person.tenantId),
              objectId: id(person.objectId),
            },
          },
        }),
      ),
    cancelInvitation: async (subjectId, etag) =>
      adminResult(
        await command(
          "DELETE",
          `${V1}/admin/users/${id(subjectId)}/invitation`,
          { etag },
        ),
      ),
    listEmailInvitations: async (signal) =>
      get(`${V1}/admin/email-invitations`, parseEmailInvitationPage, signal),
    inviteEmail: async (email) =>
      json(
        await command("POST", `${V1}/admin/email-invitations`, {
          body: { email },
        }),
        parseEmailInvitationCreated,
      ),
    cancelEmailInvitation: async (invitationId) =>
      json(
        await command(
          "DELETE",
          `${V1}/admin/email-invitations/${id(invitationId)}`,
        ),
        parseEmailInvitation,
      ),
    sendInvitationEmail: async (subjectId) =>
      json(
        await command(
          "POST",
          `${V1}/admin/users/${id(subjectId)}/invitation/email`,
        ),
        parseInvitationEmailResult,
      ),
    getStarterContent: async (signal) =>
      get(`${V1}/admin/starter-content`, parseStarterContent, signal),
    getRenderServiceStatus: async (signal) =>
      get(`${V1}/admin/render-service`, parseRenderServiceStatus, signal),
    addStarterContent: async () =>
      json(
        await command("POST", `${V1}/admin/starter-content`),
        parseStarterContent,
      ),
    setAdministrator: async (subjectId, granted, etag) =>
      adminResult(
        await command(
          "PUT",
          `${V1}/admin/users/${id(subjectId)}/administrator`,
          { body: { granted }, etag },
        ),
      ),
    listOrphanedFolders: async ({ cursor, limit, signal } = {}) =>
      get(
        `${V1}/admin/orphaned-folders${query({ cursor, limit })}`,
        parseOrphanedFolderPage,
        signal,
      ),
    recoverOwnership: async (resourceId, input, etag) =>
      json(
        await command("POST", `${V1}/recovery/${id(resourceId)}/owner`, {
          body: {
            reason: input.reason,
            ticketReference: input.ticketReference,
            newOwnerId: id(input.newOwnerId),
          },
          etag,
        }),
        parseRecovery,
      ),
    setDocumentOwner: async (documentId, owner, etag) => {
      const response = await command(
        "PUT",
        `${V1}/documents/${id(documentId)}/owner`,
        { body: { owner: ownerBody(owner) }, etag },
      );
      return {
        value: await json(response, parseDocument),
        etag: etagOf(response),
      };
    },
    getDocumentOwner: async (documentId, signal) =>
      getTagged(
        `${V1}/documents/${id(documentId)}/owner`,
        parseDocumentOwner,
        signal,
      ),
    createStory: async (input) =>
      json(
        await command("POST", `${V1}/stories`, {
          body: {
            folderId: id(input.folderId),
            title: input.title,
            yaml: input.yaml,
          },
        }),
        parseDocument,
      ),
    getTemplatePublicationContract: async (publicationId, signal) =>
      get(
        `${V1}/template-publications/${id(publicationId)}/contract`,
        parsePublishedTemplateContract,
        signal,
      ),
    getProposalStoryContract: async (proposalId, signal) =>
      get(
        `${V1}/proposals/${id(proposalId)}/story-contract`,
        parseProposalStoryContract,
        signal,
      ),
    getDesignDraftPackage: async (documentId, signal) =>
      get(
        `${V1}/design-drafts/${id(documentId)}/package`,
        parseDesignDraftPackage,
        signal,
      ),
    getDesignImpact: async (proposalId, signal) =>
      get(
        `${V1}/proposals/${id(proposalId)}/design-impact`,
        parseDesignImpact,
        signal,
      ),
    getDesignPreview: async (proposalId, signal) =>
      get(
        `${V1}/proposals/${id(proposalId)}/design-preview`,
        parseDesignPreview,
        signal,
      ),
    getDesignDraftPreview: async (documentId, signal) =>
      get(
        `${V1}/design-drafts/${id(documentId)}/preview`,
        parseDesignDraftPreview,
        signal,
      ),
    getDesignDraftImpact: async (documentId, signal) =>
      get(
        `${V1}/design-drafts/${id(documentId)}/impact`,
        parseDesignDraftImpact,
        signal,
      ),
    setDesignSamples: async (documentId, documentIds) =>
      json(
        await command("PUT", `${V1}/design-drafts/${id(documentId)}/samples`, {
          body: { documentIds: documentIds.map((sample) => id(sample)) },
        }),
        parseDesignSamples,
      ),
    getTemplateProposalReview: async (proposalId, signal) =>
      get(
        `${V1}/proposals/${id(proposalId)}/template-review`,
        parseTemplateProposalReview,
        signal,
      ),
    setTemplateReviewStories: async (proposalId, documentIds) => {
      let body: { documentIds: string[] };
      try {
        body = templateReviewStoriesBody(documentIds);
      } catch {
        throw new ManagedApiError(
          400,
          "invalid-request",
          "Choose one to five different stories.",
        );
      }
      return json(
        await command(
          "POST",
          `${V1}/proposals/${id(proposalId)}/template-review-stories`,
          { body },
        ),
        parseTemplateReviewStories,
      );
    },
    getStoryTemplatePanel: async (documentId, signal) =>
      get(
        `${V1}/stories/${id(documentId)}/template`,
        parseStoryTemplatePanel,
        signal,
      ),
    getTemplateMigrationDetail: async (documentId, publicationId, signal) =>
      get(
        `${V1}/stories/${id(documentId)}/template-migrations/${id(publicationId)}`,
        parseTemplateMigrationDetail,
        signal,
      ),
    getStoryConsumers: async (documentId, signal) =>
      get(
        `${V1}/stories/${id(documentId)}/consumers`,
        parseStoryConsumers,
        signal,
      ),
  };
}

/** DG-76 step 5: one unresolved difference of a stale-proposal reconcile. */
export interface ReconcileConflict {
  path: (string | number)[];
  base: string | null;
  ours: string | null;
  theirs: string | null;
}

/** DG-76 step 5: `ProposalReconciliation`. */
export interface ProposalReconciliation {
  proposalId: string;
  outcome: "reconciled" | "already-reconciled" | "conflicts";
  documentId: string;
  revisionId: string | null;
  ancestorPublicationId: string | null;
  currentPublicationId: string;
  conflicts: ReconcileConflict[];
  conflictsTruncated: boolean;
  requiresSubmission: true;
}

const RECONCILE_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function exactRecord(
  value: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    throw new ManagedResponseError("ProposalReconciliation");
  const own = Object.keys(value);
  if (own.length !== keys.length || own.some((key) => !keys.includes(key)))
    throw new ManagedResponseError("ProposalReconciliation");
  return value as Record<string, unknown>;
}

function reconcileUuid(value: unknown, nullable = false): string | null {
  if (nullable && value === null) return null;
  if (typeof value !== "string" || !RECONCILE_UUID.test(value))
    throw new ManagedResponseError("ProposalReconciliation");
  return value;
}

function conflictSide(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || value.length > 4200)
    throw new ManagedResponseError("ProposalReconciliation.conflicts");
  return value;
}

/** Strict reader for `ProposalReconciliation` (DG-76 step 5). */
export function parseProposalReconciliation(
  value: unknown,
): ProposalReconciliation {
  const r = exactRecord(value, [
    "proposalId",
    "outcome",
    "documentId",
    "revisionId",
    "ancestorPublicationId",
    "currentPublicationId",
    "conflicts",
    "conflictsTruncated",
    "requiresSubmission",
  ]);
  const outcome = r.outcome;
  if (
    outcome !== "reconciled" &&
    outcome !== "already-reconciled" &&
    outcome !== "conflicts"
  )
    throw new ManagedResponseError("ProposalReconciliation.outcome");
  if (
    !Array.isArray(r.conflicts) ||
    r.conflicts.length > 100 ||
    typeof r.conflictsTruncated !== "boolean" ||
    r.requiresSubmission !== true
  )
    throw new ManagedResponseError("ProposalReconciliation");
  const conflicts = r.conflicts.map((item: unknown) => {
    const c = exactRecord(item, ["path", "base", "ours", "theirs"]);
    if (
      !Array.isArray(c.path) ||
      c.path.length > 64 ||
      c.path.some(
        (part: unknown) =>
          !(typeof part === "string" && part.length <= 4096) &&
          !Number.isInteger(part),
      )
    )
      throw new ManagedResponseError("ProposalReconciliation.conflicts");
    return {
      path: c.path as (string | number)[],
      base: conflictSide(c.base),
      ours: conflictSide(c.ours),
      theirs: conflictSide(c.theirs),
    };
  });
  const revisionId = reconcileUuid(r.revisionId, true);
  if ((outcome === "conflicts") !== (revisionId === null))
    throw new ManagedResponseError("ProposalReconciliation.revisionId");
  return {
    proposalId: reconcileUuid(r.proposalId) as string,
    outcome,
    documentId: reconcileUuid(r.documentId) as string,
    revisionId,
    ancestorPublicationId: reconcileUuid(r.ancestorPublicationId, true),
    currentPublicationId: reconcileUuid(r.currentPublicationId) as string,
    conflicts,
    conflictsTruncated: r.conflictsTruncated,
    requiresSubmission: true,
  };
}
