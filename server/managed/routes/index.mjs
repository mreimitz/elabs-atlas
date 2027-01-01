import { beginLogin, finishLogin, getCsrf, logout } from "./auth.mjs";
import { getSession } from "./session.mjs";
import { compileRoutes, defineRoutes } from "./table.mjs";
import { folderRoutes } from "./folders.mjs";
import { documentRoutes } from "./documents.mjs";
import { historyRoutes, historyTimelineRoutes } from "./history.mjs";
import { deletionRoutes } from "./deleted.mjs";
import { personalRoutes } from "./personal.mjs";
import { proposalRoutes } from "./proposals.mjs";
import { moveRoutes } from "./moves.mjs";
import { copyRoutes, designDraftRoutes } from "./copies.mjs";
import { componentRoutes } from "./components.mjs";
import { adminRoutes } from "./admin.mjs";
import { apiKeyRoutes } from "./api-keys.mjs";
import { catalogRoutes } from "./catalog.mjs";
import { profileRoutes } from "./profile.mjs";
import { referenceRoutes } from "./references.mjs";
import { assetRoutes } from "./assets.mjs";
import { usedInRoutes } from "./used-in.mjs";
import { whiteboardRoutes } from "./whiteboards.mjs";
import { whiteboardMergeRoutes } from "./whiteboard-merges.mjs";
import { inboxRoutes } from "./inbox.mjs";
import { readerMarkRoutes } from "./reader-marks.mjs";
import { commentRoutes } from "./comments.mjs";
import { exportRecordRoutes } from "./export-records.mjs";
import { imageAssetRoutes } from "./image-assets.mjs";
import { mediaRoutes } from "./media.mjs";
import { blockRoutes } from "./blocks.mjs";
import { sharedArrangementRoutes } from "./shared-arrangement.mjs";
import { folderPublicationRoutes } from "./folder-publications.mjs";
import { viewRoutes } from "./views.mjs";
import { templateImportRoutes } from "./template-imports.mjs";
import { markdownImportRoutes } from "./markdown-imports.mjs";
import { fileImportRoutes } from "./file-imports.mjs";
import { tableImportTransferRoutes } from "./table-import-transfers.mjs";
import { tableImportRoutes } from "./table-imports.mjs";
import { mcpSkillRoutes } from "./mcp-skills.mjs";
import { storyContractRoutes } from "./story-contracts.mjs";
import { storyManifestRoutes } from "./story-manifest.mjs";
import { storyReadinessRoutes } from "./story-readiness.mjs";
import { storyConsumerRoutes } from "./story-consumers.mjs";
import { storyExportRoutes } from "./story-exports.mjs";
import { storyRoutes } from "./stories.mjs";
import { lockRoutes } from "./locks.mjs";
import { myAnswerRoutes, tableRowRoutes } from "./table-rows.mjs";
import { formRoutes } from "./forms.mjs";
import { tableHistoryRoutes } from "./table-history.mjs";
import { tableLiveRoutes } from "./table-live.mjs";
import { tableDownloadRoutes } from "./table-downloads.mjs";
import { projectRoutes } from "./projects.mjs";
import { productRoutes } from "./products.mjs";
import { statsRoutes } from "./stats.mjs";
import { linkInfoRoutes } from "./link-info.mjs";
import { feedbackRoutes } from "./feedback.mjs";
import {
  announcementRoutes,
  homeAnnouncementRoutes,
} from "./announcements.mjs";
import { tagRoutes } from "./tags.mjs";
import { themeArtworkRoutes } from "./theme-artwork.mjs";
import { themeFontRoutes } from "./theme-fonts.mjs";
import { designTransferRoutes } from "./design-transfers.mjs";
import { eventRoutes } from "./events.mjs";
import { homePinRoutes } from "./home-pins.mjs";
import { homePublishedRoutes } from "./home-published.mjs";
import { homeFeaturedRoutes } from "./home-featured.mjs";
import { brandSettingsRoutes } from "./brand-settings.mjs";
import { homeSetupRoutes } from "./home-setup.mjs";
import { MCP_PATH, mcpMethodNotAllowed, mcpRoutes } from "./mcp.mjs";

/** Reviewed session and sign-in protocol routes. */
const coreRoutes = defineRoutes([
  { name: "session", method: "GET", path: "/api/session", handler: getSession },
  {
    name: "session",
    method: "HEAD",
    path: "/api/session",
    handler: getSession,
  },
  {
    name: "auth-login",
    method: "GET",
    path: "/api/auth/login",
    handler: beginLogin,
  },
  {
    name: "auth-callback",
    method: "GET",
    path: "/api/auth/callback",
    handler: finishLogin,
  },
  {
    name: "auth-csrf",
    method: "GET",
    path: "/api/auth/csrf",
    handler: getCsrf,
  },
  {
    name: "auth-logout",
    method: "POST",
    path: "/api/auth/logout",
    handler: logout,
  },
]);

/**
 * Enabled managed routes. Each reviewed slice exports one frozen fragment
 * (`routes/<area>.mjs`) and is enabled by adding it here. Matching is exact
 * and case-sensitive; any other path or method under /api, including every
 * unmounted /api/v1/* operation, keeps the foundation 401 refusal.
 * `copyRoutes` (routes/copies.mjs; DG-109, mounted on every hosted server)
 * create private copies with no per-person limit (G-CAPACITY copy part,
 * 2026-10-10), honoring a destination only inside the caller's own Personal
 * tree. `adminRoutes` (DG-72/DG-73 administration, including
 * orphan-owner recovery) answer every non-administrator 404. `apiKeyRoutes`
 * (DG-82) manage the signed-in person's own API keys from a browser session
 * only. `catalogRoutes` (DG-108) are `/api/catalog/*` over the hosted catalog,
 * an explicit exception to the contract-route rule (see routes/catalog.mjs). `profileRoutes`
 * (`/api/me/*`, `/api/avatars/*`) are the same kind of exception (see routes/profile.mjs).
 * `usedInRoutes` (DG-143) list the documents that pin a document, filtered for the caller.
 * `whiteboardRoutes` (DG-537) answer which placements of a whiteboard the caller may see.
 * `whiteboardMergeRoutes` (DG-543) merge one whiteboard into another and say where a retired
 * board went; 503 until the composition provides `dependencies.whiteboardMerges`.
 * `inboxRoutes` (DG-143) list and mark the signed-in person's inbox entries (browser session).
 * `readerMarkRoutes` (DG-143) record a reader's visit and return the parts changed since the last one.
 * `commentRoutes` (DG-203) list, create, read, reply to, resolve and re-attach comment threads (browser session).
 * `lockRoutes` (DG-204) read, acquire, heartbeat, release, request, answer and take over a document's draft lock (browser session).
 * `tableRowRoutes` (DG-584) read pages, query, add, change and delete a table's rows (browser session or personal API key).
 * `myAnswerRoutes` (DG-615, milestone 3) list, download and erase the person's own form answers (the same credentials).
 * `formRoutes` (DG-590) answer a form's published questions, take and change the person's own answer, and answer its totals (the same credentials).
 * `tableHistoryRoutes` (DG-594) answer a row's changes of the last 90 days and restore a cell, a row or a table, as new changes; DG-585 adds a table's deleted rows.
 * `tableLiveRoutes` (DG-589) answer what others changed in a table since a change number and who is in it, as one page or as the table's stream.
 * `tableDownloadRoutes` (DG-591) say what a file made of a table or a workbook may hold, answer its rows by the same decision, and read and set whether it may be downloaded (browser session).
 * `exportRecordRoutes` (DG-141) record a document export before the browser hands the file over.
 * `imageAssetRoutes` (DG-145) promote an image a Markdown document uses to an Image asset document.
 * `mediaRoutes` (DG-157) list and change a Markdown document's Media folder; 503 until the
 * composition provides `dependencies.media`.
 * `blockRoutes` (DG-165) list, create, read, update, rename and delete a Markdown document's
 * blocks; 503 until the composition provides `dependencies.blocks`.
 * `sharedArrangementRoutes` (DG-300) list and change the caller's own folders in Shared with me
 * and place a shared item; 503 until the composition provides `dependencies.sharedArrangement`.
 * `folderPublicationRoutes` (DG-181) publish a whole Personal folder to Public as a copy;
 * 503 until the composition provides `dependencies.folderPublications`.
 * `templateImportRoutes` (DG-222-C) create an unpublished brand template from an uploaded
 * PowerPoint template; 503 until the composition provides `dependencies.templateImports`.
 * `markdownImportRoutes` (DG-201) preview and apply a Markdown folder import from an uploaded
 * ZIP archive; 503 until the composition provides `dependencies.markdownImports`.
 * `mcpSkillRoutes` (DG-333) list the Atlas skills for an MCP client and download one as a zip;
 * 503 until the composition provides `dependencies.skills`.
 * `fileImportRoutes` (DG-388) say whether this deployment imports files and import a PDF or
 * Office file as a private draft; 503 until the composition provides `dependencies.fileImports`.
 * `tableImportRoutes` (DG-592) take an Excel or CSV file in parts and answer the plan worked out
 * from it; 503 until the composition provides `dependencies.tableImports`.
 * `tableImportTransferRoutes` (DG-592) take such a part over a link an MCP client asked for (no
 * session; the link is the credential); 503 until there is `dependencies.tableImportTransfers`.
 * `storyContractRoutes` (DG-222-D) serve the compiler contract of a published brand
 * template; 503 until the composition provides `dependencies.presentationContracts`.
 * `storyManifestRoutes` (DG-288) resolve a story into the session manifest for the caller;
 * 503 until the composition provides `dependencies.storyManifests`.
 * `storyReadinessRoutes` (DG-295) check a story for the caller before a session, per route;
 * 503 until the composition provides `dependencies.storyReadiness`.
 * `storyConsumerRoutes` (DG-294) list the stories that link a section of a story ("Used by");
 * 503 until the composition provides `dependencies.storyConsumers`.
 * `storyExportRoutes` (DG-226) draw a story's default-route PDF (after its export record) and its
 * scene thumbnails through the private render service, as the caller; 503 `render-unavailable`
 * until the composition provides `dependencies.storyExports` (a configured render service).
 * `storyRoutes` (DG-227) create a story, the one create that admits the story kind; 503
 * until the composition's write adapter offers `createStory`.
 * `projectRoutes` (DG-260) list, read, create and edit project profiles and list a project's
 * uses; 503 until the composition provides `dependencies.projects`.
 * `productRoutes` (DG-256) list the product tree, read a product and create one; 503 until
 * the composition provides `dependencies.products`.
 * `statsRoutes` (DG-217) answer an asset's activity, the signed-in person's own activity and
 * (administrators only, everyone else 404) the platform statistics, as JSON or CSV; 503 until
 * the composition provides `dependencies.activity`.
 * `linkInfoRoutes` (DG-283) answer an outside page's link details through the guarded server
 * fetch; 503 until the composition provides `dependencies.linkInfo`.
 * `feedbackRoutes` (DG-308) take a person's marked-up screenshot as feedback, list their own and
 * (administrators only, everyone else 404) every submission and the GitHub filing settings; 503
 * until the composition provides `dependencies.feedback`.
 * `announcementRoutes` (DG-312) let an administrator (everyone else 404) preview, test and send
 * an announcement email to everyone who uses Atlas and retry its failed batches; 503 until the
 * composition provides `dependencies.announcements`.
 * `tagRoutes` (DG-319) read and change a document's or folder's tags and suggest tags in use;
 * 503 until the composition provides `dependencies.tags`.
 * `themeArtworkRoutes` (DG-328) upload a picture a theme draft names and read a stored picture
 * by its content hash; 503 until the composition provides `dependencies.themeArtwork`.
 * `themeFontRoutes` (DG-549) upload a font file a theme draft names and read a stored font by
 * its content hash; 503 until the composition provides `dependencies.themeFonts`.
 * `designTransferRoutes` (DG-551) take and give the files of a theme package over a link an
 * MCP client asked for (no session; the link is the credential); 503 until the composition
 * provides `dependencies.designTransfers`.
 * `eventRoutes` (DG-338) stream `document.changed` events the caller may read as server-sent
 * events; 503 `events-disabled` until the composition provides `dependencies.events` (the
 * server setting `ATLAS_EVENT_STREAM_ENABLED`).
 * `homePinRoutes` (DG-493) read and replace the signed-in person's pins on Home (browser
 * session); 503 until the composition provides `dependencies.homePins`.
 * `homePublishedRoutes` (DG-495) answer the signed-in person's published work on Home (browser
 * session); 503 until the composition provides `dependencies.homePublished`.
 * `homeFeaturedRoutes` (DG-494) read the publications featured on Home and let an administrator
 * (everyone else 404) set them; 503 until the composition provides `dependencies.homeFeatured`.
 * `brandSettingsRoutes` (DG-610) let an administrator (everyone else 404) read and change the
 * workspace's brand settings; 503 until the composition provides `dependencies.brandSettings`.
 * `homeAnnouncementRoutes` (DG-494) read the announcement Home shows the signed-in person and
 * dismiss it; 503 until the composition provides `dependencies.homeAnnouncement`.
 * `homeSetupRoutes` (DG-491) read the signed-in person's Home setup facts and hide their setup
 * list (browser session); 503 until the composition provides `dependencies.homeSetup`.
 */
export const managedRouteFragments = Object.freeze([
  coreRoutes,
  folderRoutes,
  documentRoutes,
  historyRoutes,
  historyTimelineRoutes,
  deletionRoutes,
  personalRoutes,
  proposalRoutes,
  moveRoutes,
  copyRoutes,
  designDraftRoutes,
  componentRoutes,
  adminRoutes,
  apiKeyRoutes,
  catalogRoutes,
  profileRoutes,
  referenceRoutes,
  assetRoutes,
  usedInRoutes,
  whiteboardRoutes,
  whiteboardMergeRoutes,
  inboxRoutes,
  readerMarkRoutes,
  exportRecordRoutes,
  imageAssetRoutes,
  mediaRoutes,
  blockRoutes,
  sharedArrangementRoutes,
  folderPublicationRoutes,
  commentRoutes,
  viewRoutes,
  templateImportRoutes,
  markdownImportRoutes,
  fileImportRoutes,
  tableImportRoutes,
  tableImportTransferRoutes,
  mcpSkillRoutes,
  storyContractRoutes,
  storyManifestRoutes,
  storyReadinessRoutes,
  storyConsumerRoutes,
  storyExportRoutes,
  storyRoutes,
  lockRoutes,
  tableRowRoutes,
  myAnswerRoutes,
  formRoutes,
  tableHistoryRoutes,
  tableLiveRoutes,
  tableDownloadRoutes,
  projectRoutes,
  productRoutes,
  statsRoutes,
  linkInfoRoutes,
  feedbackRoutes,
  announcementRoutes,
  tagRoutes,
  themeArtworkRoutes,
  themeFontRoutes,
  designTransferRoutes,
  eventRoutes,
  homePinRoutes,
  homePublishedRoutes,
  homeFeaturedRoutes,
  brandSettingsRoutes,
  homeAnnouncementRoutes,
  homeSetupRoutes,
]);
const match = compileRoutes(managedRouteFragments);

export function managedRoute(path, method) {
  return match(path, method);
}

/** Whether a decoded request path is in the hosted MCP endpoint's namespace. */
export const isMcpPath = (path) => {
  const lower = path.toLowerCase();
  return lower === MCP_PATH || lower.startsWith(`${MCP_PATH}/`);
};

/**
 * The hosted MCP endpoint (DG-82), outside `/api`: bearer authentication
 * only, never cookies (routes/mcp.mjs). Only the raw request target exactly
 * `/mcp` (no query, no encoding, exact case) is the endpoint: POST is the
 * JSON-RPC handler and every other method answers 405 with `Allow: POST`.
 * Anything else under `/mcp` is undefined here, which the server answers 404.
 */
export function mcpRoute(target, method) {
  if (target !== MCP_PATH) return undefined;
  return (
    mcpRoutes.find((route) => route.method === method) ??
    Object.freeze({ name: "mcp", path: MCP_PATH, handler: mcpMethodNotAllowed })
  );
}
