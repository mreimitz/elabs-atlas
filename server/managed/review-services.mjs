import { createHash, randomUUID } from "node:crypto";
import { StoreError, storeError } from "./store-errors.mjs";
import { TITLE_TOO_LONG_RULE, titleTooLong } from "./shown-title.mjs";
import {
  officialRedraw,
  publicBrandCheck,
  withoutText,
} from "./brand-public.mjs";
import {
  BRAND_KINDS,
  BRAND_LINE_RULE,
  COLOURS_LEFT_RULE,
  brandFacts,
} from "./brand-mode.mjs";
import { diagnosticsRedrawn } from "./brand-redraw.mjs";
import { historySchema } from "./repositories/common.mjs";
import {
  closedInput,
  createAdministratorAuthority,
  requireUuid,
} from "./facts.mjs";
import {
  createServiceContext,
  validateRequest,
  commandAudit,
  requireDecision,
} from "./service-context.mjs";
import {
  authorizeFolderManager,
  authorizePublicationApprover,
  evaluatePolicy,
  folderReadable,
  provePublicationAudience,
  storedFolderRole,
} from "./policy.mjs";
import * as tags from "./preconditions.mjs";
import {
  projectPublicPublication,
  projectReviewProposal,
  reviewProposalModel,
  validateManagedModel,
  ProjectionValidationError,
  mapScopedDiagnostic,
} from "./projections.mjs";
import {
  boundedMetadata,
  createSourceSelection,
  INFRASTRUCTURE,
} from "./source-selection.mjs";
import {
  catalogPlace,
  claimCatalogSlot,
  kindsPlaceable,
  placementRefused,
  projectCatalogDocument,
} from "./catalog-documents.mjs";
import {
  CATALOG_ROOT_SLOT,
  DESIGN_ROOT_SLOT,
  PUBLIC_ROOT_SLOT,
} from "./area-slots.mjs";
import {
  canonicalMetadata,
  createContentCompatibility,
  tableKeyChanges,
} from "./content-compatibility.mjs";
import { loadTable } from "../../src/spec/table-source.mjs";
import { staleColumnProblems } from "./table-keys.mjs";
import {
  assetKind,
  folderProposalPlaceable,
  ownSlotRefusal,
} from "./asset-kinds.mjs";
import {
  MAX_TOGETHER,
  MAX_WORKBOOK_TABLES,
  mayOwnCharts,
  mayBelong,
  mayOwnDocuments,
  OWNED_KIND,
  ownedBy,
  ownedChartRefused,
} from "./owned-charts.mjs";
import {
  publicationAnswers,
  shownAsSent,
  waitingCopyOf,
} from "./table-published.mjs";
import { refuseFormPublishing } from "./form-source-check.mjs";
import { holdingTables } from "./chart-table-guard.mjs";
import {
  CHART_COPY_CHANGED,
  TABLE_COPY_CHANGED,
} from "./approval-copy-refusals.mjs";
import {
  brokenChart,
  chartFromSource,
  chartInPlace,
  chartIntoLinked,
  chartTable,
  holdsColumns,
  storedPastBound,
  wantedChartRevision,
} from "./approval-charts.mjs";
import { boardIds, lockWithCharts } from "./board-locks.mjs";
import {
  chartLook,
  chartPage,
  chartsAlong,
  pinnedCharts,
  placedCharts,
  publishedChartsDigest,
} from "./approval-chart-read.mjs";
import {
  placementIndex,
  rewritePlacements,
} from "./whiteboard-placement-index.mjs";
import {
  declaredIds,
  retiredWhiteboardIds,
  whiteboardProblem,
} from "./whiteboard-ids.mjs";
import { createDocumentResolution } from "./document-resolution.mjs";
import { releaseNote } from "./project-release.mjs";
import {
  freeProjectSlug,
  productDefaultsPublished,
  profilesPlaceable,
} from "./profile-placement.mjs";
import { fileIntoMedia, sourceMediaNames } from "./asset-services.mjs";
import {
  recordPartPublished,
  recordTemplateEntries,
} from "./notification-services.mjs";
import { checkSectionCompatibility } from "./story-consumers.mjs";
import {
  freeCatalogBinding,
  productsDrawnBy,
  projectProductIcon,
} from "./product-catalog.mjs";
import { followPublicationAnchors } from "./comment-anchors.mjs";
import { chartPublishRefusal, revisionText } from "./chart-publish-checks.mjs";
import { hasCatalogEntry, withCatalogEntry } from "./catalog-entry-text.mjs";
import {
  APPROVED_COPY_SWITCH_AUDIT_ACTION,
  APPROVED_COPY_SWITCH_LIMIT,
  APPROVED_COPY_SWITCH_SUMMARY,
  approvedCopyPlan,
  assertRewriteOnly,
  copyHeadingIds,
  emptyPlan,
  keptBasisRevisions,
  pinFields,
  publicRevision,
  switchPlan,
} from "./public-copies.mjs";
import { storedHeadingIds } from "./content-services.mjs";
import { diagnosticsInStored } from "./document-heading-ids.mjs";
import {
  mergeIntoCurrent,
  proposalMergeMode,
  reconcileMerge,
} from "./proposal-merge.mjs";
import { compareExactTexts } from "./snapshot-assembly.mjs";
import { pinnedBlockFacts } from "./block-pins.mjs";
import { requireYamlBounds, yamlLimitError } from "./safe-yaml.mjs";
import {
  MAX_DESIGN_PUBLICATIONS,
  RESOLVER_KIND,
  checkDesignApproval,
  effectivePair,
  loadDesignEntries,
  previousRecords,
  recordApprovalDesigns,
  designIdentity,
} from "./design-resolution.mjs";
import {
  PACKAGE_MEMBER_KINDS,
  packageChecks,
  packageOf,
  packageRows,
  parsePackage,
} from "./design-packages.mjs";
import { DESIGN_RECORD_KINDS } from "./repositories/design-records.mjs";
import {
  memberDraftTexts,
  packageDocuments,
  packagePlan,
  proposalSnapshot,
  requirePlan,
  withPackageMembers,
} from "./package-plan.mjs";
import { checkPackagePublication } from "./design-versions.mjs";
import { parseVersion } from "../../src/spec/semver.mjs";
import {
  designMigrationReport,
  fanOutOf,
  followerReader,
  publishedFollowers,
} from "./design-impact.mjs";
import {
  checkTemplateApproval,
  publicationReader,
  recordStoryTemplate,
  templateFanOut,
  templateMigrationReport,
} from "./story-templates.mjs";
import {
  compilePresentation,
  presentationReferences,
} from "./story-compile.mjs";
import {
  embedDocumentId,
  storyEmbedResolver,
  storySectionLoader,
} from "./story-embeds.mjs";
import { SECTION_CODES } from "./story-diagnostics.mjs";
import {
  isUnfinishedFinding,
  plainFinding,
  unfinishedRefusal,
  unfinishedSlides,
} from "./story-save-problems.mjs";
import {
  createReviewPreparation,
  approvalFingerprint,
  validateSuccessBinding,
  noteNames,
  namesAnswer,
} from "./review-preparation.mjs";
import {
  COMBINED_COMMENT,
  earlierProposalIds,
} from "./whiteboard-combine-services.mjs";
const subject = (s) => ({ id: s.id, displayName: s.displayName });
/**
 * DG-434: what a single document's approval writes into the Public document
 * `publicDocumentId` for the Public revision `next` (`publicRevision`'s) of
 * source revision `r`, as a folder publication's copies are written since
 * DG-425 (folder-publication-services.mjs `copyBytes`): a Markdown
 * document's id-less headings get the ids `copyHeadingIds` names (a function
 * of the Public document and the heading, never random, so every read of a
 * plan gives the same text and a heading that keeps its level and text keeps
 * its id when the document is published again), every other kind and every
 * other character as they are. `sourceBytes` and `diagnostics` (moved with
 * the ids) replace `next`'s and `r`'s; `headingIds` says whether any id was
 * inserted, which migration 097's approval check and `assertRewriteOnly`
 * then accept.
 */
export function publishedWithHeadingIds(kind, r, next, publicDocumentId) {
  const bytes = next?.sourceBytes ?? r.sourceBytes,
    ided = storedHeadingIds(
      kind,
      Buffer.from(bytes).toString("utf8"),
      undefined,
      copyHeadingIds(publicDocumentId),
    );
  return ided.insertions.length
    ? {
        sourceBytes: new Uint8Array(Buffer.from(ided.text, "utf8")),
        diagnostics: diagnosticsInStored(r.diagnostics, ided.insertions),
        headingIds: true,
      }
    : { sourceBytes: bytes, diagnostics: r.diagnostics, headingIds: false };
}
/**
 * DG-437 (migration 098): `publishedWithHeadingIds` for an approval that
 * updates the existing Public document `publicDocumentId` (an update from
 * its Personal original or a private copy, on top of a newer publication,
 * published again with its parts, or a stale proposal's merge), refused as
 * an internal failure that writes nothing (`unavailable`) unless its bytes
 * are the approved revision `r`'s with only the `ws/` references of `ids`
 * (the plan `next` was made with, source document to the Public document
 * standing for it) rewritten and, for a Markdown document, heading ids
 * inserted (`assertRewriteOnly`), as an approval into a Public folder is
 * checked. A text that already names one of those Public documents is
 * compared as migration 098 compares it (`copiesNamed`: a source and its
 * Public document written as the source on both sides), so the service
 * refuses no bytes the database takes. `engine` is the content engine,
 * needed when `ids` is not empty. Every caller runs it before
 * `tx.documents.append`.
 */
export function checkedUpdate(engine, kind, r, next, publicDocumentId, ids) {
  const published = publishedWithHeadingIds(kind, r, next, publicDocumentId);
  assertRewriteOnly(
    engine,
    r.sourceBytes,
    published.sourceBytes,
    next && ids ? ids : new Map(),
    { headingIds: published.headingIds, copiesNamed: true },
  );
  return published;
}
// DG-315 (owner decision 2026-11-05): the kinds a publication into Public
// copies along from its author's Personal area, and the most documents one
// publication publishes or copies along with it.
const COPIED_ALONG = new Set(["doc", "diagram", "component", "image"]);
/**
 * DG-574: what fails the save of an owned chart in Public when its parent
 * cannot be published again (`publishSavedOwned`): someone else is editing
 * the parent, or the store or the session failed. Any other refusal leaves
 * the save a draft.
 */
const FAILS_THE_SAVE = new Set([
  "locked",
  "store-unavailable",
  "transaction-retry-required",
  "transaction-closed",
  "authentication-required",
]);
/**
 * DG-593: what the answer to a save in Public says when the chart stayed a draft because it has
 * or reads a table. The only place of this sentence: the commit that lets such a chart be published (P4)
 * changes it. It names no table, so it is the same for a person who cannot open the table.
 */
export const STAYED_DRAFT_READS_TABLE = Object.freeze({
  reason: "reads-table",
  message:
    "Saved as a draft. Saving does not publish a chart that has or reads a table yet.",
});
/**
 * The refusals `refuseTables` made because of a chart itself. Their code is that of any unpublished
 * part, and stays so for every route, so they are known by identity (`stayedDraftFor`).
 */
const chartTableRefusals = new WeakSet();
/**
 * DG-593: `{ reason, message }` when `error`, which refused the publication of a saved chart, is
 * about the table it reads; null for every other refusal, which the save's answer does not tell.
 */
export function stayedDraftFor(error) {
  return chartTableRefusals.has(error) ||
    (error?.code === "chart-checks-refused" &&
      error.checks?.some(({ id }) => id === STAYED_DRAFT_READS_TABLE.reason))
    ? STAYED_DRAFT_READS_TABLE
    : null;
}
/**
 * DG-343: the rule a second open proposal of one revision meets: the submit
 * answers `conflict` (as the open-folder unique index of migration 021 did
 * for one document and folder) with `rule` set to this, so a client can be
 * told the revision is already proposed.
 */
export const REVISION_PROPOSED_RULE = "revision-already-proposed";
/**
 * DG-547: the rule a theme, story design or document design that belongs to a theme package
 * meets when it is proposed or published on its own: its package is proposed instead
 * (`conflict` with `rule` set to this).
 */
export const PACKAGE_MEMBER_RULE = "design-package-member";
/**
 * DG-609: the rule a theme package proposed or published in place meets while its text holds an
 * imported value's "check this" mark (409).
 */
export const IMPORT_UNCONFIRMED_RULE = "import-unconfirmed";
/**
 * DG-567: the rule reconciling a whiteboard proposal meets (`invalid-input` with `rule` set to
 * this): a whiteboard is combined with the published board in the browser instead.
 */
export const WHITEBOARD_COMBINE_RULE = "whiteboard-combine";
/**
 * DG-343: the idempotency operation of a keyed submit (MCP `proposal_submit`
 * only; the HTTP route takes no key). The stored result is
 * `{ version: 1, proposalId }` (repositories/platform.mjs
 * `validateSubmitBinding`).
 */
export const PROPOSAL_SUBMIT_OPERATION = "proposal.submit";
/** DG-567: the idempotency operation of a combine of a stale whiteboard proposal. */
export const PROPOSAL_COMBINE_OPERATION = "proposal.combine";
/**
 * DG-611: the idempotency operation of a keyed publish of a design system in a folder
 * (`publishFolderSystem`). The stored result is the submit's `{ version: 1, proposalId }`; the
 * approval in the same transaction keeps its own `publication.approve` record under the same key.
 */
export const FOLDER_SYSTEM_PUBLISH_OPERATION = "design-system.publish";
export { COMBINED_COMMENT };
// Production 2026-11-07: the one-time Public catch-up stops while this much
// of its administrator's evidence is left (a head took up to 18 s live).
const CATCH_UP_ACTOR_MARGIN_MS = 60_000;
/**
 * The catch-up's heads (`[{ id, kind, pins }]`) with every head after the
 * pending drafts it names, otherwise in the order given. Of heads that name
 * each other (they publish together either way), the first given goes last.
 */
export function draftsFirst(pending) {
  const byId = new Map(pending.map((item) => [item.id, item]));
  const ordered = [],
    seen = new Set();
  const visit = (item) => {
    if (seen.has(item.id)) return;
    seen.add(item.id);
    for (const id of item.pins ?? []) if (byId.has(id)) visit(byId.get(id));
    ordered.push(item);
  };
  pending.forEach(visit);
  return ordered;
}
const PERSON_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/**
 * DG-593: the fixed copy a publication of the chart in `text` goes with, as
 * the publishing checks read it (chart-publish-checks.mjs), or undefined: the
 * chart reads no table, or there is no whole copy of this very text with
 * every column it uses. The approver may not open the table, so nothing here
 * says they may and a refusal names nothing of it. The copy holds only what
 * readers get; whether a column became internal since was asked before
 * (`recheckCopies`).
 */
async function publishedRows(tx, publication, text) {
  const source = chartTable(text);
  if (!source) return undefined;
  const copy = await waitingCopyOf(tx, {
    proposalId: publication.proposalId,
    chartId: publication.documentId,
    sourceDocumentId: source.tableId,
    view: source.view,
    tenantId: publication.tenantId,
  });
  if (
    !copy ||
    !holdsColumns(copy, source) ||
    !(await sameText(tx, copy.chartRevisionId, publication.revisionId, text))
  )
    return undefined;
  const { rows } = await tx.query(
    "SELECT cells FROM table_rows WHERE store_id=$1::uuid AND NOT private_answer ORDER BY position, id",
    [copy.storeId],
  );
  const { columns } = copy.table,
    ids = new Set();
  for (const { key, type, origin } of columns) {
    if (type !== "person" && origin !== "person") continue;
    for (const { cells } of rows)
      for (const entry of [cells[key]].flat()) {
        const said = entry?.text ?? entry;
        if (typeof said === "string" && PERSON_ID.test(said)) ids.add(said);
      }
  }
  const people = ids.size ? await tx.comments.people([...ids]) : [];
  return {
    table: copy.table,
    rows,
    people: Object.fromEntries(
      people.map(({ id, displayName }) => [id, displayName]),
    ),
    personOrigins: Object.fromEntries(
      columns.flatMap(({ key, origin }) => (origin ? [[key, origin]] : [])),
    ),
    hidden: [],
    closedLinks: [],
    leftOut: [],
    leavesForReaders: [],
    internal: [],
  };
}
/** Whether chart revision `id`, which may be gone, holds exactly `text`, that of revision `of`. */
async function sameText(tx, id, of, text) {
  if (id === of) return true;
  const r = await tx.revisions.get(id).catch((error) => {
    if (error?.code !== "not-found") throw error;
    return null;
  });
  return r !== null && revisionText(r) === text;
}
/** DG-593: refuses an approval whose copy of a table's rows no longer fits, by its mark. */
const copyChanged = (refusal) =>
  Object.assign(new StoreError("conflict"), { refusal });
const authorityOf = (pin) => pin?.authority?.type ?? "direct";
const planned = (plan) => plan !== null && (plan.ids.size || plan.pins.size);
/**
 * DG-238: every publication insert. In the same transaction, the reader
 * anchor of each comment thread on the document follows its current anchor
 * when the published revision has it, with an empty reader label
 * (comment-anchors.mjs). DG-561: `title` is the title the publication is under, which a
 * chart's refusal names, unless `mayName` (when given) answers false.
 *
 * DG-593: a chart that reads a table is published only with the fixed copy of its rows. The copy
 * is looked for here, under this chart and the request this publication names, whatever the
 * caller says or did: a path that forgot to move it is refused (`reads-table`).
 */
async function insertPublication(tx, kind, publication, title, mayName = null) {
  // DG-561: a chart with a blocking check is never published, by whatever path; a version
  // published before stays as it is (chart-publish-checks.mjs).
  if (kind === "chart") {
    const text = revisionText(await tx.revisions.get(publication.revisionId));
    const refusal = chartPublishRefusal(
      text,
      title,
      await publishedRows(tx, publication, text),
    );
    if (refusal) {
      if (mayName && !(await mayName())) refusal.title = "";
      throw refusal;
    }
  }
  const pub = await tx.publications.insert(publication);
  await followPublicationAnchors(tx, {
    documentId: publication.documentId,
    kind,
    revisionDocumentId: publication.revisionDocumentId,
    revisionId: publication.revisionId,
  });
  return pub;
}
function publicationDto(p) {
  const n = BigInt(p.number);
  if (n < 1n || n > BigInt(Number.MAX_SAFE_INTEGER))
    throw new StoreError("capacity-exceeded");
  return projectPublicPublication({
    id: p.id,
    documentId: p.documentId,
    number: Number(n),
    revisionId: p.revisionId,
    author: subject(p.author),
    approver: subject(p.approver),
    createdAt: p.createdAt,
    rendererVersion: p.rendererVersion,
    displayMetadata: { ...p.displayMetadata },
  });
}
function reviewDto(p, f, actor, now) {
  return projectReviewProposal(
    reviewProposalModel(p, f, folderReadable(p, f, actor, now)),
  );
}
/**
 * DG-610: SHA-256 (hex) of the exact UTF-8 text an approval publishes, before heading ids and
 * the Public ids of parts are written into it. `mergePreview` gives it to the approver and
 * `requireShownText` compares it, so both must take it from here.
 */
const publishedTextDigest = (text) =>
  createHash("sha256").update(text, "utf8").digest("hex");
/**
 * DG-610: refuses (`conflict`) an approval of proposal `p` whose approver was not shown `text`,
 * the text this approval publishes for a document of `kind`. ApproveRequest.publishedTextDigest
 * (`shown`) is required for a proposal with a redraw and optional for any other; a sent one is
 * always compared. A proposal the merge read never answers a digest for (no redraw, and a kind
 * Atlas does not merge: a package, a table) refuses a sent one.
 */
function requireShownText(p, kind, shown, text) {
  if (shown === undefined && !p.redrawDesign) return;
  if (
    (!p.redrawDesign && proposalMergeMode(kind) === null) ||
    shown !== publishedTextDigest(text)
  )
    throw new StoreError("conflict");
}
function authorDto(p) {
  return validateManagedModel(
    "Proposal",
    Object.fromEntries(
      [
        "id",
        "targetDocumentId",
        "targetFolderId",
        "submittedDocumentId",
        "authorId",
        "submittedRevisionId",
        "expectedPublicationId",
        "status",
        "createdAt",
        "decisionActorId",
        "decisionAt",
        "createdDocumentId",
        ...(p.redrawDesign ? ["redrawDesign"] : []),
      ].map((k) => [k, p[k]]),
    ),
  );
}
/**
 * DG-557: whether `e` refuses the merge of a stale proposal to who asks. An
 * infrastructure, budget or session error (`INFRASTRUCTURE`) does not, nor do
 * facts the policy could not get (`policy-unavailable`, a 503): an approval
 * fails with those, so its charts read does too.
 */
const refusedToActor = (e) =>
  e instanceof StoreError &&
  !INFRASTRUCTURE.has(e.code) &&
  e.code !== "policy-unavailable";
/**
 * DG-137 (D11): the first of `pins` that `readable(pin)` admits (it resolves), or null when none
 * does. A store refusal of one pin (not found, not readable) moves on to the next; an
 * infrastructure, budget or session error (`INFRASTRUCTURE`) and any other error propagate, so
 * an approval fails closed instead of answering with the unnamed refusal.
 */
export async function firstReadablePin(pins, readable) {
  for (const pin of pins)
    try {
      await readable(pin);
      return pin;
    } catch (e) {
      if (!(e instanceof StoreError) || INFRASTRUCTURE.has(e.code)) throw e;
    }
  return null;
}
export function createReviewServices(config) {
  const c = createServiceContext(config),
    preconditions = config.preconditions ?? tags,
    preparation = createReviewPreparation(config),
    // DG-129: runs after a commit that rewrote the hosted catalog.
    catalogChanged =
      typeof config.onCatalogChange === "function"
        ? config.onCatalogChange
        : () => {},
    // DG-210: submission and decision notes, delivered after the commit.
    notifier = config.notifier ?? null,
    // DG-150: the logger and cap of the part change drain after the commit.
    notices = config.partNotices ?? null,
    // DG-588: what goes to Public with a table (table-publishing.mjs); null
    // where tables have no rows, as in a test of the reviews alone.
    tablePublishing = () => config.tablePublishing?.() ?? null;
  // DG-143 step 9: the content engine the approval hook hashes override
  // sources with, obtained as the references read obtains it.
  let content;
  const overrideContent = () =>
    (content ??= config.contentCompatibility ?? createContentCompatibility());
  // DG-224: the approver's view of a story's slide-body embeds, built only
  // by the approval of a story.
  let selection;
  const storySources = () =>
    (selection ??=
      config.sources ?? createSourceSelection({ ...config, context: c }));
  // DG-557: the readers' live view of a document's parts, for the charts an approval shows.
  let resolution;
  const partResolution = () =>
    (resolution ??= createDocumentResolution({
      ...config,
      context: c,
      sources: storySources(),
    }));
  // DG-181: the content engine's `ws/` reference rewrite, loaded only by an
  // approval that switches references to Public copies.
  let engine;
  const contentEngine = () =>
    (engine ??= Promise.resolve()
      .then(
        config.loadEngine ??
          (() => import("../../.managed/content-engine.mjs")),
      )
      .catch((cause) => {
        engine = undefined;
        throw new StoreError("unavailable", { cause });
      }));
  /**
   * DG-574: what rewrites the references of a document of `kind`: a
   * whiteboard names a document in a placement, every other kind as `ws/`.
   */
  const referenceEngine = async (kind) =>
    assetKind(kind)?.format === "whiteboard"
      ? { rewriteWsRefs: rewritePlacements }
      : contentEngine();
  const proposalTag = (p) =>
    tags.aggregateEtag({
      tenantId: c.settings.tenantId,
      kind: "proposal",
      id: p.id,
      version: p.version,
    });
  async function authorized(
    tx,
    actor,
    state,
    action,
    resource,
    operation = {},
  ) {
    const f = await c.load(tx, actor, state, action, resource);
    c.decide(f, actor, state.now, action, resource, operation);
    return f;
  }
  // One check per operation: a publication with many parts reads the settings, each folder and
  // each design package once.
  const brandChecks = new WeakMap();
  /**
   * DG-610: refuses (400) a text the workspace's brand settings keep out of Public
   * (brand-public.mjs). Asked at the submission, at the approval before anything is written, and
   * by the two functions that insert every publication (`publishDocumentProposal`, `intoFolder`)
   * over the text they publish, so no publication written here goes around it. What is published
   * already and then moved into Public is checked by the move (move-services.mjs). The caller
   * has decided the actor's permission before.
   *
   * `offer`: the text is another document's, proposed for a Public copy, so a refusal says
   * whether that copy can be redrawn with the official default design system
   * (`brandRefusal.redraw`, true only when `officialRedraw` succeeds now). A document proposed
   * onto itself has no copy to redraw. With `redraw` (the author asked for it) such a refusal is
   * not thrown: the answer is the name of the design the approval redraws the copy with. Else
   * the answer is null.
   */
  async function requireBrand(
    tx,
    actor,
    state,
    {
      documentId,
      kind,
      text,
      folderId,
      root = null,
      offer = false,
      redraw = false,
    },
  ) {
    if (!BRAND_KINDS.includes(kind)) return null;
    // Never published unchecked: a text that was not loaded is a fault, not an answer.
    if (typeof text !== "string") throw new StoreError("unavailable");
    let check = brandChecks.get(state);
    if (!check)
      brandChecks.set(state, (check = publicBrandCheck(tx, c, actor, state)));
    const refusal = await check({
      documentId,
      facts: brandFacts(kind, text),
      folderId,
    });
    if (!refusal) return null;
    // A part of someone else's Personal area, taken along by an approval: the refusal names
    // `root` instead (the document being approved, or the Public document the part updates),
    // tells nothing of the part's text and offers no redraw.
    if (root !== null) throw withoutText(refusal, root);
    const redrawn =
      offer && refusal.brandRefusal.redraw
        ? await redrawnText(tx, actor, state, { kind, text })
        : null;
    if (redraw === true && redrawn) return redrawn.design;
    refusal.brandRefusal = Object.freeze({
      ...refusal.brandRefusal,
      redraw: redrawn !== null,
    });
    throw refusal;
  }
  /**
   * DG-610: `{ text, design }`, `text` drawn with the official default design system
   * (brand-public.mjs `officialRedraw`), or null when it cannot be; with `design` given, null
   * too when the default is another one by now.
   */
  async function redrawnText(tx, actor, state, { kind, text, design = null }) {
    const redrawn = await officialRedraw(tx, c, actor, state, {
      kind,
      text,
      inspect: (input) => overrideContent().inspectContent(input),
    });
    return redrawn.ok && (design === null || redrawn.design === design)
      ? { text: redrawn.text, design: redrawn.design }
      : null;
  }
  /**
   * DG-610: revision facts `r` with the text its approval publishes for proposal `p`, whose
   * author asked for the redraw; `conflict` when the official default is another design than the
   * one the author was shown, or the approver may not read it, or the text cannot be redrawn any
   * more. `contentHash` stays that of the stored revision, which is never changed.
   */
  async function redrawnRevision(tx, actor, state, p, kind, r) {
    const redrawn = await redrawnText(tx, actor, state, {
      kind,
      text: r.yaml,
      design: p.redrawDesign,
    });
    if (redrawn === null) throw new StoreError("conflict");
    return {
      ...r,
      yaml: redrawn.text,
      sourceBytes: new Uint8Array(Buffer.from(redrawn.text, "utf8")),
      diagnostics: diagnosticsRedrawn(r.diagnostics, r.yaml, redrawn.text),
    };
  }
  async function structuralProposal(tx, actor, state, id, action) {
    return c.load(tx, actor, state, action, { kind: "proposal", id });
  }
  function charge(state, bytes) {
    if (BigInt(bytes) > BigInt(state.readBudget.metadataBytes))
      throw new StoreError("capacity-exceeded");
    state.readBudget.metadataBytes = (
      BigInt(state.readBudget.metadataBytes) - BigInt(bytes)
    ).toString();
  }
  async function lock(tx, actor, state, ids, proposalId) {
    const ordered = [...new Set(ids)].sort();
    if (ordered.length > Number(state.readBudget.nodes))
      throw new StoreError("capacity-exceeded");
    charge(state, 36n * BigInt(ordered.length + (proposalId ? 1 : 0)));
    await tx.documents.lockIds(ordered);
    if (proposalId) await tx.proposals.lockId(proposalId);
    await c.refresh(tx, actor, state);
    return ordered;
  }
  /** `lock` for what publishes `documents` (rows by ID): every board's charts too. */
  const lockPublished = (tx, actor, state, documents, more = [], proposalId) =>
    lockWithCharts(
      tx,
      boardIds(Object.values(documents)),
      [...Object.keys(documents), ...more],
      (ids) => lock(tx, actor, state, ids, proposalId),
    );
  /**
   * `lock` for a function a look runs too (DG-557, `chartLook`): a look locks
   * nothing and only notes what the approval would.
   */
  async function hold(tx, actor, state, look, ids) {
    if (look) for (const id of ids) look.touched.add(id);
    else await lock(tx, actor, state, ids);
  }
  /**
   * The first `ws/` link in the closure of `revisionId` (the submitted
   * revision, then the revisions it pins) that is pinned to a revision of
   * its own document that was never published, and whose pinned revision the
   * approver may read directly (the ordinary `history.read` decision, as a
   * snapshot's component source): naming it reveals nothing the approver
   * could not open. Null when there is none.
   */
  function unpublishedDraft(f, revisionId, actor, state) {
    const publications = Object.values(f.publications ?? {});
    const seen = new Set(),
      queue = [revisionId];
    while (queue.length) {
      const rev = f.revisions?.[queue.shift()];
      if (!rev || seen.has(rev.id)) continue;
      seen.add(rev.id);
      for (const d of rev.dependencies ?? []) {
        if (d?.kind !== "diagram") continue;
        queue.push(d.revisionId);
        // A publication pin is published by definition.
        if ((d.authority?.type ?? "direct") !== "direct") continue;
        const published = publications.some(
          (pub) =>
            pub.documentId === d.documentId &&
            pub.revisionDocumentId === d.documentId &&
            pub.revisionId === d.revisionId,
        );
        if (
          !published &&
          evaluatePolicy({
            facts: f,
            actor,
            now: state.now,
            action: "history.read",
            resource: {
              kind: "document",
              id: d.documentId,
              revisionId: d.revisionId,
            },
            operation: {},
          }).allowed === true
        )
          return d;
      }
    }
    return null;
  }
  /**
   * DG-137 (D11): the refusal of a document approval while its submitted
   * revision holds a pin without publication authority (the author's own
   * draft, which no reader would see), or null when every pin has one or
   * the submitted kind's pins are closure. A document's pins are followed
   * references (D9), absent from `f`: the refusal names the first such
   * reference whose exact pinned revision the approver may read directly
   * (the ordinary `history.read` decision, as `unpublishedDraft`), each read
   * in its own facts load; when there is none it names nothing. An
   * infrastructure or budget error of such a read propagates. `revisionId`
   * is the revision the approval publishes (DG-181: the target's switched
   * revision instead of the submitted one). DG-315: `plan` (`draftPlan`)
   * replaces the pins the publication resolves before it is checked.
   * GitHub #25: a pin of a document in `waitsOn` (a head the same run
   * publishes, `draftPlan`) is accepted; the run pins it once published.
   */
  async function unpublishedReference(
    tx,
    actor,
    state,
    f,
    p,
    revisionId = p.submittedRevisionId,
    plan = null,
    waitsOn = null,
  ) {
    if (
      assetKind(
        (f.documents[p.submittedDocumentId] ?? f.documents[p.targetDocumentId])
          ?.kind,
      )?.references !== "follow"
    )
      return null;
    const drafts = f.revisions[revisionId].dependencies
      .map((pin) => plan?.pins.get(pin.reference) ?? pin)
      .filter((pin) => (pin.authority?.type ?? "direct") !== "publication")
      .filter((pin) => !waitsOn?.has(pin.documentId));
    if (!drafts.length) return null;
    const named = await firstReadablePin(drafts, (pin) =>
      authorized(tx, actor, state, "history.read", {
        kind: "document",
        id: pin.documentId,
        revisionId: pin.revisionId,
      }),
    );
    return named
      ? { followed: true, reference: named.reference }
      : { followed: true };
  }
  /**
   * The first catalog reference in the closure of `revisionId` (the
   * revision, then the revisions it pins) whose catalog file is pinned
   * directly to a document revision rather than through a publication: a
   * Personal or unpublished catalog file (DG-129). Such a diagram is not
   * published into Public until that file is approved into the Catalog area
   * (owner decision 2026-10-11). Null when there is none.
   */
  function directCatalogPin(f, revisionId) {
    const seen = new Set(),
      queue = [revisionId];
    while (queue.length) {
      const rev = f.revisions?.[queue.shift()];
      if (!rev || seen.has(rev.id)) continue;
      seen.add(rev.id);
      for (const d of rev.dependencies ?? [])
        if (d?.kind === "diagram") queue.push(d.revisionId);
      for (const snapshot of rev.catalogSnapshots ?? [])
        if (
          (snapshot.sources ?? []).some(
            (source) => (source.authority?.type ?? "direct") === "direct",
          )
        )
          return snapshot.reference;
    }
    return null;
  }
  function sameLocks(f, ids) {
    if (Object.keys(f.documents).some((id) => !ids.includes(id)))
      throw new StoreError("transaction-retry-required");
  }
  /**
   * Whether `folderId` may receive a folder proposal of `kind` (DG-128,
   * DG-129): a catalog entry goes into the Catalog area (DG-299: its root
   * or any folder below it), anything else into a folder of the Public area
   * outside the sections that refuse the kind (DG-298: a project only in Public ›
   * Projects, a product only in Public › Products; Assets, Templates and
   * Examples take any other kind in any structure). DG-323: a story design goes
   * only to Design › Story designs or a folder below it; independent themes and
   * document designs go to their matching Design sections, never to Public or
   * another Design section (`folderProposalPlaceable`). DG-343 (owner
   * decision 2026-11-12): the top of Public/Projects takes only a project,
   * so any other kind proposed or approved there is refused at once naming
   * its rule (`invalid-input` with `rule` `public-projects-only`).
   */
  async function publicPlacement(tx, state, folderId, kind) {
    if (kind === "catalog-entry")
      return (await catalogPlace(tx, c, state, folderId)) === "catalog";
    const slots = await boundedMetadata(tx, c, state, (r) =>
      r.folders.areaSlots({
        tenantId: c.settings.tenantId,
        id: folderId,
        maxDepth: c.settings.limits.maxFolderDepth - 1,
      }),
    );
    const own = ownSlotRefusal([kind], slots[0]);
    if (own?.rule) throw placementRefused(own.rule);
    return folderProposalPlaceable(kind, slots);
  }
  /**
   * DG-611 (owner decision 2026-12-19, RS-50 line 31): whether `folderId` may hold a design
   * system in a folder, so lies in a Personal or team folder: its tree root is none of the curated
   * roots (Public, Catalog, Design). Such a system publishes in place, without review
   * (`publishFolderSystem`); the policy's reviewer rule (policy.mjs `folderDesignSystemFolder`)
   * decides who may.
   */
  async function folderSystemPlace(tx, state, folderId) {
    const slots = await boundedMetadata(tx, c, state, (r) =>
      r.folders.areaSlots({
        tenantId: c.settings.tenantId,
        id: folderId,
        maxDepth: c.settings.limits.maxFolderDepth - 1,
      }),
    );
    return ![PUBLIC_ROOT_SLOT, CATALOG_ROOT_SLOT, DESIGN_ROOT_SLOT].includes(
      slots.at(-1),
    );
  }
  /**
   * `catalog-slot-taken` when another document already holds the catalog
   * entry `d`'s (role, vendor) slot (DG-129): a new entry goes into the
   * Catalog area (DG-299) only for a free slot; a change to the holder is a
   * proposal to that document instead.
   */
  async function freeCatalogSlot(tx, d) {
    if (d.kind !== "catalog-entry") return;
    const holder = await tx.catalogs.holder(d.catalogSource);
    if (holder !== null && holder !== d.id)
      throw new StoreError("catalog-slot-taken");
  }
  /**
   * A proposal into a folder (DG-128): the author reads the target folder,
   * owns the submitted shared document (no copy origin, not yet published
   * into Public) and wrote the submitted revision. An unknown or unreadable
   * folder is the policy's `not-found`; a folder outside the Public, Catalog
   * and Design › Story designs places (DG-323), a catalog entry outside the
   * Catalog area or anything else inside it is `invalid-input` (DG-299); a
   * catalog entry whose slot another document holds is `catalog-slot-taken`
   * (DG-129).
   */
  async function folderSubmitFacts(tx, actor, state, input) {
    const f = await authorized(tx, actor, state, "document.read", {
        kind: "document",
        id: input.submittedDocumentId,
        revisionId: input.submittedRevisionId,
      }),
      d = f.documents[input.submittedDocumentId],
      r = f.revisions[input.submittedRevisionId];
    await authorized(tx, actor, state, "folder.read", {
      kind: "folder",
      id: input.targetFolderId,
    });
    if (
      d.ownerId !== actor.id ||
      d.visibility !== "shared" ||
      d.lineage !== null ||
      (d.publishedAs ?? null) !== null ||
      r.actorId !== actor.id ||
      r.reviewTargetId !== d.id ||
      !(await publicPlacement(tx, state, input.targetFolderId, d.kind))
    )
      throw new StoreError("invalid-input");
    await freeCatalogSlot(tx, d);
    // DG-260: a project file goes only where one may sit, with a free slug.
    await profilesPlaceable(tx, c, state, input.targetFolderId, [d.kind]);
    await freeProjectSlug(tx, { kind: d.kind, text: r.yaml });
    // DG-258: one Public product per catalog entry (RS-22 §3).
    await freeCatalogBinding(tx, c, actor, state, {
      kind: d.kind,
      text: r.yaml,
      except: [d.id],
    });
    return { f, d, target: null, ids: Object.keys(f.documents) };
  }
  async function submitFacts(tx, actor, state, input) {
    if (input.targetFolderId !== undefined)
      return folderSubmitFacts(tx, actor, state, input);
    const resource = {
        kind: "document",
        id: input.submittedDocumentId,
        revisionId: input.submittedRevisionId,
      },
      f = await authorized(tx, actor, state, "document.read", resource);
    refuseFormPublishing(f.documents[input.submittedDocumentId].kind);
    const target = await boundedMetadata(tx, c, state, (r) =>
        r.documents.getProjectionRecord({
          tenantId: c.settings.tenantId,
          id: input.targetDocumentId,
        }),
      ),
      d = f.documents[input.submittedDocumentId],
      r = f.revisions[input.submittedRevisionId];
    const folderResource = { kind: "folder", id: target.folderId };
    await authorized(tx, actor, state, "folder.read", folderResource);
    if (
      target.visibility !== "shared" ||
      r.actorId !== actor.id ||
      target.kind !== d.kind ||
      r.reviewTargetId !== target.id ||
      r.reviewBasePublicationId !== input.expectedPublicationId ||
      (d.visibility === "private"
        ? d.lineage?.sourceDocumentId !== target.id
        : (d.publishedAs ?? d.id) !== target.id) ||
      canonicalMetadata(d.catalogSource) !==
        canonicalMetadata(target.catalogSource)
    )
      throw new StoreError("invalid-input");
    // Themes and document designs publish only in their matching Design sections. A new
    // independent draft in Personal must target that section, never publish in place.
    // DG-611: except a design system in a folder: the package itself, proposed in place in a
    // Personal or team folder (`inPlace`), whose members its approval publishes where they lie.
    let inPlace = false;
    if (
      ["theme", "document-design", "design-package"].includes(target.kind) &&
      !(await publicPlacement(tx, state, target.folderId, target.kind))
    ) {
      inPlace =
        target.kind === "design-package" &&
        d.id === target.id &&
        (await folderSystemPlace(tx, state, target.folderId));
      if (!inPlace) throw new StoreError("invalid-input");
    }
    // DG-315 (owner decision 2026-11-05): a suggestion to a Public document
    // of a kind that merges may be based on an earlier publication of it
    // (the owner saved since the copy was made); its approval merges it
    // with the current publication. Anything else must be current.
    const stale = target.publicationId !== input.expectedPublicationId;
    if (
      stale &&
      (input.expectedPublicationId === null ||
        target.publicationId === null ||
        d.id === target.id ||
        proposalMergeMode(target.kind) === null ||
        (await catalogPlace(tx, c, state, target.folderId)) !== "public")
    )
      throw new StoreError("conflict");
    let base;
    if (input.expectedPublicationId !== null)
      try {
        base = await authorized(tx, actor, state, "publication.read", {
          kind: "publication",
          id: input.expectedPublicationId,
        });
      } catch (e) {
        // An earlier publication that is not the target's, or not readable,
        // is the same refusal as any stale base.
        if (stale && e instanceof StoreError && e.code === "not-found")
          throw new StoreError("conflict");
        throw e;
      }
    if (
      stale &&
      base.publications[input.expectedPublicationId]?.documentId !== target.id
    )
      throw new StoreError("conflict");
    return {
      f,
      d,
      target,
      inPlace,
      ids: [
        target.id,
        ...Object.keys(f.documents),
        ...Object.keys(base?.documents ?? {}),
      ],
    };
  }
  /**
   * One write transaction; `fn(tx, notify)` may name DG-210 notes, which are
   * delivered in order once the transaction committed (a retried attempt
   * starts without any).
   */
  async function withProjection(fn, options) {
    let notes = [];
    const notify = (value) => {
      if (value) notes.push(value);
    };
    const result = await c.store.transaction(async (tx) => {
      notes = [];
      try {
        return await fn(tx, notify);
      } catch (e) {
        if (e instanceof ProjectionValidationError)
          throw new StoreError("capacity-exceeded");
        throw e;
      }
    }, options);
    if (notifier) for (const note of notes) await notifier.deliver(note);
    return result;
  }
  const decidedNote = (actor, p) => ({
    event: "review-decided",
    actorId: actor.id,
    documentId: p.targetDocumentId ?? p.submittedDocumentId,
    proposalId: p.id,
    recipientIds: [p.authorId],
  });
  /**
   * DG-343: the retry identity of a keyed submit, or null without a key: the
   * key (a canonical UUID) scoped to tenant, caller and operation, and the
   * SHA-256 of the canonical validated request; `requestId` is not part of it.
   */
  function submitRetry(
    actor,
    idempotencyKey,
    input,
    operation = PROPOSAL_SUBMIT_OPERATION,
  ) {
    if (idempotencyKey === undefined) return null;
    requireUuid(idempotencyKey);
    const tenantId = c.settings.tenantId,
      actorId = actor?.id;
    requireUuid(actorId);
    let text;
    try {
      text = canonicalMetadata({
        version: 1,
        tenantId,
        actorId,
        operation,
        input,
      });
    } catch (cause) {
      throw new StoreError("invalid-input", { cause });
    }
    return {
      identity: {
        tenantId,
        actorId,
        operation,
        key: idempotencyKey,
      },
      fingerprint: `sha256:${createHash("sha256").update(text).digest("hex")}`,
    };
  }
  /**
   * The keyed submit's earlier proposal, read again as its author
   * (`proposal.read`), or null when the key is new. `locked`: behind the
   * key's advisory lock in the writing transaction. The same key with another
   * request is `conflict`; a proposal its author can no longer read is
   * `not-found`, never the stored result.
   */
  async function submittedBefore(tx, actor, state, retry, locked) {
    if (locked) await tx.idempotency.lockOnly(retry.identity);
    const stored = await tx.idempotency.getBounded({
      ...retry.identity,
      maxBytes: state.readBudget.metadataBytes,
    });
    charge(state, stored.metadataBytes);
    if (!stored.record) return null;
    if (stored.record.fingerprint !== retry.fingerprint)
      throw new StoreError("conflict");
    const { proposalId } = stored.record.result,
      f = await authorized(tx, actor, state, "proposal.read", {
        kind: "proposal",
        id: proposalId,
      });
    if (f.proposals[proposalId]?.authorId !== actor.id)
      throw new StoreError("not-found");
    return authorDto(f.proposals[proposalId]);
  }
  /**
   * DG-547: the plan of proposing the theme package `facts` (`submitFacts`) names, with its live
   * member drafts (package-plan.mjs `packagePlan`), and every document it reads or writes
   * (`ids`). Read only. Called once, under the locks: what `actor` may read is decided after
   * them, and every design and package version decided here costs a permission load.
   * DG-548: without a `target` the package is proposed for the first time, into a folder.
   */
  async function submittedPackage(tx, actor, state, { f, d, target, inPlace }) {
    const drafts = await memberDraftTexts(tx, d.id);
    const plan = await packagePlan(tx, {
      packageDocumentId: target?.id ?? d.id,
      // DG-611: a design system in a folder is first published in place, so its own target.
      newPackage:
        target === null || (inPlace === true && target.publicationId === null),
      text: f.revisions[d.headRevisionId]?.yaml ?? "",
      drafts,
      readable: publicationReader(c, tx, actor, state),
      tenantId: c.settings.tenantId,
    });
    return {
      plan,
      ids: [
        ...plan.members.map((m) => m.memberDocumentId),
        ...drafts.flatMap((draft) => [draft.draftId, draft.memberDocumentId]),
      ],
    };
  }
  /**
   * DG-547 (RS-41 build plan 2026-12-06 §4; lead decision 2026-12-07), under the package lock
   * and the locks of `ids`: the texts a theme package proposal publishes are written before its
   * snapshot is taken, so the reviewers see exactly the bytes an approval publishes. A changed
   * member's version is stepped and the package's member lines are set (`packagePlan`), each as
   * an ordinary revision of the person's own draft. Answers `{ submittedRevisionId, rows }`: the
   * package revision to propose and a design_package_proposal_members row per changed, added or
   * removed member (an added or removed one at its published revision). DG-548: a design the
   * package publishes for the first time is its own draft's revision, with no publication expected.
   *
   * The head must be the revision asked for (`conflict`), and a plan that cannot be proposed is
   * refused (`requirePlan`). When the package text stays the same but a member moved on since
   * the revision was last proposed, the same text is appended again: one revision is in one open
   * proposal (DG-343), and each proposal has its own snapshot.
   */
  async function packageSubmission(
    tx,
    actor,
    state,
    { current, input, ids, requestId },
  ) {
    const { f, d, target } = current;
    if (d.headRevisionId !== input.submittedRevisionId)
      throw new StoreError("conflict");
    // DG-609 (lead decision 2026-12-20): an imported value marked "check this" is never proposed
    // or published. Both a proposal (`submit`) and a folder system's publish in place
    // (`publishFolderSystem`) submit through here, so neither passes an open mark.
    if (packageChecks(f.revisions[d.headRevisionId]?.yaml ?? "").length)
      throw Object.assign(new StoreError("conflict"), {
        rule: IMPORT_UNCONFIRMED_RULE,
      });
    const { plan, ids: needed } = await submittedPackage(
      tx,
      actor,
      state,
      current,
    );
    if (needed.some((id) => !ids.includes(id)))
      throw new StoreError("transaction-retry-required");
    requirePlan(plan);
    const append = async (documentId, revisionId, text, summary) => {
      await authorized(tx, actor, state, "document.write", {
        kind: "document",
        id: documentId,
      });
      const [doc, r] = [
        await tx.documents.get(documentId),
        await tx.revisions.get(revisionId),
      ];
      requireYamlBounds(doc.kind, text);
      const { headRevisionId } = await tx.documents.append({
        documentId,
        expectedHeadRevisionId: revisionId,
        expectedVersion: doc.version,
        // DG-611 (owner decision 2026-12-20): in place, the version step is bookkeeping: the
        // stepped revision keeps the name of whoever wrote the change, so the design's
        // publication names its writer, not the publisher (who is its approver, and this
        // write's audit actor). The Design area's members name their submitter, as their
        // proposals do.
        revision: revisionFrom(
          r,
          text,
          summary,
          current.inPlace ? { id: r.actorId } : actor,
          r.reviewBasePublicationId,
        ),
        audit: commandAudit(actor, "proposal.submit", requestId),
      });
      return headRevisionId;
    };
    const published = new Map(
      (
        await tx.designRecords.publications(
          plan.members.map((m) => m.publicationId).filter((id) => id !== null),
        )
      ).map((pub) => [pub.publicationId, pub]),
    );
    const rows = [];
    for (const m of plan.members) {
      const drafted = m.draftId !== undefined;
      rows.push({
        memberDocumentId: m.memberDocumentId,
        submittedDocumentId: drafted
          ? m.draftId
          : published.get(m.publicationId).revisionDocumentId,
        submittedRevisionId: !drafted
          ? m.revisionId
          : m.stepped
            ? await append(
                m.draftId,
                m.draftRevisionId,
                m.text,
                `Version ${m.version}, set with the theme package`,
              )
            : m.draftRevisionId,
        expectedPublicationId: m.publicationId,
      });
    }
    let submittedRevisionId = d.headRevisionId;
    const same = plan.text === f.revisions[d.headRevisionId].yaml;
    if (
      !same ||
      (await tx.designRecords.proposedWithOtherMembers({
        submittedDocumentId: d.id,
        submittedRevisionId,
        rows,
      }))
    )
      submittedRevisionId = await append(
        d.id,
        d.headRevisionId,
        plan.text,
        `${(target ?? d).title} ${plan.manifest.version}`.slice(0, 200),
      );
    return { submittedRevisionId, rows };
  }
  /** DG-548: whether new design `documentId` is a draft of a package draft that is not in the Trash. */
  async function heldByPackageDraft(tx, documentId) {
    const id = await tx.designRecords.packageDraftOf(documentId);
    return id !== null && (await documentRow(tx, id))?.deletedAt === null;
  }
  /**
   * Submits a proposal as `actor`. `besideOpen: true` is the design fold's
   * alone (design-fold.mjs `proposeAndApprove`; no route or MCP tool passes
   * it): its own proposal of the theme's head is not refused because a
   * person's proposal of that revision is open, since the fold approves it at
   * once and leaves theirs open (owner decision 2026-11-29, DG-461).
   *
   * DG-547: a theme package is proposed with its member drafts (`packageSubmission`); a packaged
   * member alone is refused (PACKAGE_MEMBER_RULE), and so is a new design that a live package
   * draft holds (DG-548). `serverRelease: true` lifts that for the
   * design folds and the release republish alone (no route or MCP tool passes it, here or in
   * `approve`): the package backfill that follows in the same delivery gives the package its
   * next version.
   */
  async function submit(args) {
    closedInput(args, [
      "actor",
      "input",
      "requestId",
      "idempotencyKey",
      "besideOpen",
      "serverRelease",
    ]);
    for (const flag of ["besideOpen", "serverRelease"])
      if (args[flag] !== undefined && args[flag] !== true)
        throw new StoreError("invalid-input");
    const { actor, requestId } = args,
      asked = structuredClone(validateRequest("CreateProposal", args.input));
    commandAudit(actor, "proposal.submit", requestId);
    const retry = submitRetry(actor, args.idempotencyKey, asked);
    if (retry) {
      // A replay answers a write's result: refused in read-only outage grace
      // (`effect: "mutation"`), as the submit itself is.
      const earlier = await c.store.read(async (tx) =>
        submittedBefore(
          tx,
          actor,
          await c.authenticate(tx, actor, { effect: "mutation" }),
          retry,
          false,
        ),
      );
      if (earlier) return earlier;
    }
    return withProjection(async (tx, notify) => {
      const state = await c.authenticate(tx, actor);
      // Concurrent duplicates serialize on the key's lock; the second replays.
      if (retry) {
        const earlier = await submittedBefore(tx, actor, state, retry, true);
        if (earlier) return earlier;
      }
      return submitIn(tx, notify, actor, state, {
        asked,
        retry,
        besideOpen: args.besideOpen,
        serverRelease: args.serverRelease,
        requestId,
      });
    });
  }
  /**
   * The submit itself, in the caller's write transaction (`submit`, and DG-567's combine, which
   * proposes the combined copy in the transaction that saves it): `asked` is the validated
   * CreateProposal, `retry` the keyed submit's identity or null. Returns the author's Proposal.
   */
  async function submitIn(
    tx,
    notify,
    actor,
    state,
    { asked, retry, besideOpen, serverRelease, requestId, trip },
  ) {
    let input = asked;
    const initial = await submitFacts(tx, actor, state, input),
      packaged = initial.d.kind === "design-package";
    // DG-547: the package lock before any document's (design-records.mjs `lockPackages`).
    if (packaged) await tx.designRecords.lockPackages(c.settings.tenantId);
    const ids = await lock(tx, actor, state, [
      ...initial.ids,
      ...(packaged
        ? await packageDocuments(tx, {
            packageDocumentId: initial.target?.id ?? initial.d.id,
            packageDraftId: initial.d.id,
            text: initial.f.revisions[initial.d.headRevisionId]?.yaml ?? "",
            tenantId: c.settings.tenantId,
          })
        : []),
    ]);
    let current = await submitFacts(tx, actor, state, input);
    sameLocks(current.f, ids);
    if (current.ids.some((id) => !ids.includes(id)))
      throw new StoreError("transaction-retry-required");
    if (
      serverRelease !== true &&
      PACKAGE_MEMBER_KINDS.includes(current.d.kind) &&
      (current.target
        ? await packageOf(tx, current.target.id)
        : await heldByPackageDraft(tx, current.d.id))
    )
      throw Object.assign(new StoreError("conflict"), {
        rule: PACKAGE_MEMBER_RULE,
      });
    let snapshot = null;
    if (packaged) {
      snapshot = await packageSubmission(tx, actor, state, {
        current,
        input,
        ids,
        requestId,
      });
      if (snapshot.submittedRevisionId !== input.submittedRevisionId) {
        input = {
          ...input,
          submittedRevisionId: snapshot.submittedRevisionId,
        };
        current = await submitFacts(tx, actor, state, input);
      }
    }
    // DG-343: a revision is in at most one open proposal. Decided under
    // the submitted document's row lock (`lock` above), which every submit
    // of its revisions takes, so two submits of one revision never both
    // pass; no unique index (rows stored before this rule may repeat). Only
    // a decidable open proposal counts: a legacy one with unavailable
    // display metadata is never approved, so it does not block (B4).
    if (
      besideOpen !== true &&
      ((await tx.folderPublications.revisionProposed(
        input.submittedDocumentId,
        input.submittedRevisionId,
      )) ||
        (await proposedRepinned(tx, current.d, input.submittedRevisionId)))
    )
      throw Object.assign(new StoreError("conflict"), {
        rule: REVISION_PROPOSED_RULE,
      });
    // DG-129: into Public only with catalog files from Public/Catalog. The
    // reference comes from the author's own YAML; the target's place is
    // looked up only for a revision that pins one directly.
    const pinned = directCatalogPin(current.f, input.submittedRevisionId);
    const reference =
      pinned &&
      (input.targetFolderId !== undefined ||
        (await catalogPlace(tx, c, state, current.target.folderId)) !==
          "other") &&
      pinned;
    if (reference)
      throw Object.assign(new StoreError("dependency-unpublished"), {
        reference,
      });
    // A change to an existing document keeps that document's title: the
    // publication's title comes from here, and a Personal copy's title
    // ("Flow (copy)") would otherwise rename the Public document for its
    // readers (DG-315).
    const submittedTitle =
      input.targetDocumentId !== undefined && current.target
        ? current.target.title
        : current.d.title;
    // DG-525: a legacy title (past 512 characters or 2048 bytes) cannot
    // be submitted and is never shortened on the way in; the person
    // renames the document first (rule `title-too-long`, 400).
    if (titleTooLong(submittedTitle))
      throw Object.assign(new StoreError("invalid-input"), {
        rule: TITLE_TOO_LONG_RULE,
      });
    // DG-610: an off-brand asset, or one drawn with a folder's design system, goes to Public
    // only when the workspace's brand settings allow it (rules `off-brand-public`,
    // `folder-design-system-public`, 400); approval decides again (brand-public.mjs). With
    // `redraw` the proposal stores the design its Public copy is redrawn with instead; a text
    // the settings let through is never redrawn.
    const redrawDesign = await requireBrand(tx, actor, state, {
      documentId: input.targetDocumentId ?? input.submittedDocumentId,
      kind: current.d.kind,
      text: current.f.revisions[input.submittedRevisionId]?.yaml,
      folderId: input.targetFolderId ?? current.target?.folderId ?? null,
      offer: input.submittedDocumentId !== input.targetDocumentId,
      redraw: input.redraw === true,
    });
    // DG-574: with the last saved state of the document's own charts. The
    // proposal then names the revision appended here.
    const submittedRevisionId = await repinOwned(tx, actor, state, {
      documentId: input.submittedDocumentId,
      revisionId: input.submittedRevisionId,
      requestId,
    });
    const p = await tx.proposals.insert({
      ...(input.targetFolderId !== undefined
        ? { targetFolderId: input.targetFolderId }
        : { targetDocumentId: input.targetDocumentId }),
      submittedDocumentId: input.submittedDocumentId,
      submittedRevisionId,
      expectedPublicationId: input.expectedPublicationId,
      authorId: actor.id,
      tenantId: c.settings.tenantId,
      submittedTitle,
      submittedKind: current.d.kind,
      submissionSummary: input.summary,
      ...(redrawDesign === null ? {} : { redrawDesign }),
      audit: commandAudit(actor, "proposal.submit", requestId),
    });
    // Before the decision below: who may review it follows from its members.
    if (snapshot)
      await tx.designRecords.insertProposalMembers({
        proposalId: p.id,
        rows: snapshot.rows,
      });
    // DG-588: what a table shows in Public is fixed as it is sent. A table
    // its author sends along with it is a request of its own, into the same folder.
    const folderId = input.targetFolderId ?? current.target.folderId;
    await tablePublishing()?.submitted(
      tx,
      actor,
      state,
      {
        d: current.d,
        target: current.target,
        folderId,
        revisionId: submittedRevisionId,
        proposalId: p.id,
        rows: input.rows,
        sourceAnswers: input.sourceAnswers,
      },
      (submittedDocumentId, revisionId, shared) =>
        submitIn(tx, notify, actor, state, {
          asked: {
            targetFolderId: folderId,
            submittedDocumentId,
            submittedRevisionId: revisionId,
            expectedPublicationId: null,
            summary: input.summary,
          },
          retry: null,
          requestId,
          trip: shared,
        }),
      trip,
    );
    // The policy's `proposal.submit` decision requires a current base. A
    // stale base that `submitFacts` allowed above (DG-315: a Public
    // document of a kind that merges, based on an earlier publication of
    // it, checked under the locks) is read back as its author reads it.
    const staleBase =
      input.targetDocumentId !== undefined &&
      current.target.publicationId !== input.expectedPublicationId;
    const f = await authorized(
      tx,
      actor,
      state,
      staleBase ? "proposal.read" : "proposal.submit",
      { kind: "proposal", id: p.id },
    );
    if (f.proposals[p.id]?.authorId !== actor.id)
      throw new StoreError("not-found");
    if (retry) {
      const written = await tx.idempotency.putBounded({
        ...retry.identity,
        fingerprint: retry.fingerprint,
        result: { version: 1, proposalId: p.id },
        maxBytes: state.readBudget.metadataBytes,
      });
      charge(state, written.metadataBytes);
    }
    notify({
      event: "review-requested",
      actorId: actor.id,
      documentId: input.targetDocumentId ?? input.submittedDocumentId,
      proposalId: p.id,
      folderId: input.targetFolderId ?? current.target.folderId,
    });
    return authorDto(f.proposals[p.id]);
  }
  async function decide(args) {
    closedInput(args, ["actor", "proposalId", "input", "ifMatch", "requestId"]);
    const { actor, proposalId, ifMatch, requestId } = args,
      input = structuredClone(validateRequest("DecisionRequest", args.input));
    requireUuid(proposalId);
    preconditions.validateIfMatch(ifMatch);
    commandAudit(actor, "proposal.decide", requestId);
    return withProjection(async (tx, notify) =>
      decideIn(tx, notify, actor, await c.authenticate(tx, actor), {
        proposalId,
        input,
        ifMatch,
        requestId,
      }),
    );
  }
  /**
   * The decision itself, in the caller's write transaction (`decide`, and DG-567's combine,
   * which withdraws the stale proposal in the transaction that proposes the combined copy).
   * `input` is the validated DecisionRequest. Returns `{ value, etag }`.
   */
  async function decideIn(
    tx,
    notify,
    actor,
    state,
    { proposalId, input, ifMatch, requestId },
  ) {
    const resource = { kind: "proposal", id: proposalId },
      initial = await authorized(
        tx,
        actor,
        state,
        "proposal.decide",
        resource,
        input,
      ),
      ids = await lock(
        tx,
        actor,
        state,
        Object.keys(initial.documents),
        proposalId,
      ),
      f = await authorized(
        tx,
        actor,
        state,
        "proposal.decide",
        resource,
        input,
      ),
      p = f.proposals[proposalId];
    sameLocks(f, ids);
    preconditions.requireIfMatch({
      ifMatch,
      tenantId: c.settings.tenantId,
      kind: "proposal",
      id: proposalId,
      lockedVersion: p.version,
    });
    await tx.proposals.decide({
      id: proposalId,
      expectedVersion: p.version,
      decision: input.decision,
      actorId: actor.id,
      decisionAt: state.now,
      comment: input.comment,
      audit: commandAudit(actor, "proposal.decide", requestId),
    });
    // DG-588: declined or taken back, the copies made for it go. DG-593: sent back, its charts' stay,
    // as the author may still look at what was sent.
    await tablePublishing()?.drop(tx, proposalId, {
      keepCharts: input.decision === "request-changes",
    });
    tx.outbox.enqueue({
      type: "document.changed",
      resourceId: p.targetDocumentId ?? p.submittedDocumentId,
      requestId,
    });
    notify(decidedNote(actor, p));
    const fresh = await authorized(tx, actor, state, "proposal.read", resource),
      q = fresh.proposals[proposalId];
    return {
      value: reviewDto(q, fresh, actor, state.now),
      etag: proposalTag(q),
    };
  }
  /**
   * The approval of a folder proposal (DG-128), after every approval check:
   * in the same transaction, a new shared document of the submitted kind
   * and title in the target folder, owned by the proposal's author, whose
   * revision 1 carries the submitted revision's exact bytes and metadata
   * (its author stays the proposal's author); the decision recording that
   * document; its publication 1; and the submitted document's one-time link
   * to it, so its later revisions propose to that document.
   */
  async function approveIntoFolder(tx, actor, state, f, p, input, replay) {
    const { q, pub, created } = await intoFolder(
      tx,
      actor,
      state,
      f,
      p,
      input,
      replay,
    );
    // DG-156: the author's other documents follow to the approved copy.
    await switchToApprovedCopy(tx, actor, state, {
      p,
      pub,
      created,
      requestId: replay.requestId,
    });
    return finishApproval(tx, actor, state, p, q, pub, replay);
  }
  /**
   * DG-156 (owner decision 2026-10-17; implementer defaults 2026-11-22): in
   * the approval's own transaction, every live document whose head revision
   * names the proposed Personal document `p.submittedDocumentId`, and which
   * the proposal's author may write, gets one new revision naming the
   * approved Public copy `created` instead: its `ws/` references to the
   * draft rewritten and nothing else (`assertRewriteOnly`), each pin on the
   * draft moved to the copy's publication `pub` (`approvedCopyPlan`), its
   * override bases and blocks kept. The revision is the author's (the
   * documents are theirs), summarised `APPROVED_COPY_SWITCH_SUMMARY`; each
   * write and the approval are audited as the approver. The proposed
   * document and the copy never switch, older revisions never change, and
   * a document someone edits meanwhile simply gets a newer head (their next
   * save is the usual 412).
   *
   * "May write" is proven from stored state alone (`authorWrites`), without
   * reading any document's content: a contributor or owner of the
   * document's folder through a grant to the author themselves or to
   * everyone signed in (`storedFolderRole`), or the author of a private
   * copy in a folder they still read. A role only through a group (whose
   * members Atlas does not store) or through the document's own sharing
   * grants does not count, so such a document is left unchanged. A
   * document in the Public area the author may write is left unchanged too
   * (`held`): a new head there would be an unpublished one.
   *
   * The scan and the switch read on one allowance of their own (the
   * configured read budget), and the approval's own budget is restored
   * afterwards, so the approval reads exactly what it read without them. At
   * most APPROVED_COPY_SWITCH_LIMIT documents switch (the author's own
   * first, then by id), of at most 4 × that many candidates; the rest stay
   * as they are (`truncated` in the audit), and so does every document once
   * that allowance runs out. A document another transaction holds locked
   * (`FOR UPDATE SKIP LOCKED`: never waited for) or someone else holds a
   * live draft lock on stays as it is (`held` in the audit). The approval
   * itself never fails for any of them, and nothing about these documents
   * reaches the approval's response.
   */
  async function switchToApprovedCopy(
    tx,
    actor,
    state,
    { p, pub, created, requestId },
  ) {
    const sourceId = p.submittedDocumentId,
      [author] = await tx.comments.subjects(c.settings.tenantId, [p.authorId]);
    if (!author) return;
    const scan = 4 * APPROVED_COPY_SWITCH_LIMIT,
      candidates = await referencingHeads(tx, sourceId, {
        except: [sourceId, created.id],
        authorId: author.id,
        limit: scan + 1,
      });
    if (!candidates.length) return;
    const kept = { ...state.readBudget };
    state.readBudget = {
      ...c.settings.readBudget,
      metadataBytes: String(c.settings.readBudget.metadataBytes),
    };
    let outcome;
    try {
      outcome = await switchCandidates(tx, actor, state, {
        p,
        pub,
        created,
        author,
        requestId,
        candidates: candidates.slice(0, scan),
        truncated: candidates.length > scan,
      });
    } finally {
      state.readBudget = kept;
    }
    const { switched, held, truncated } = outcome;
    if (!switched && !held && !truncated) return;
    await tx.audit.append({
      ...commandAudit(actor, APPROVED_COPY_SWITCH_AUDIT_ACTION, requestId),
      resourceId: created.id,
      details: {
        proposalId: p.id,
        sourceDocumentId: sourceId,
        publicationId: pub.id,
        switched,
        held,
        truncated,
      },
    });
  }
  /**
   * DG-156: the scan and the writes of `switchToApprovedCopy` on its own
   * allowance: the counts it audits.
   */
  async function switchCandidates(
    tx,
    actor,
    state,
    { p, pub, created, author, requestId, candidates, truncated },
  ) {
    const writable = [];
    // A document in the Public area stays as it is (held): a new head there
    // would be an unpublished one.
    let inPublic = 0;
    for (const doc of candidates) {
      if (writable.length === APPROVED_COPY_SWITCH_LIMIT) {
        truncated = true;
        break;
      }
      const writes = await authorWrites(tx, actor, state, doc, author);
      if (writes === null) {
        truncated = true;
        break;
      }
      if (writes === "public") inPublic += 1;
      else if (writes) writable.push(doc);
    }
    if (!writable.length) return { switched: 0, held: inPublic, truncated };
    const free = await lockFree(
        tx,
        writable.map((doc) => doc.id),
      ),
      publication = await tx.publications.get(pub.id),
      copy = {
        sourceDocumentId: p.submittedDocumentId,
        publicDocumentId: created.id,
        publicationId: publication.id,
        revisionId: publication.revisionId,
        contentHash: (await tx.revisions.get(publication.revisionId))
          .contentHash,
      },
      engine = await contentEngine(),
      audit = {
        ...commandAudit(actor, APPROVED_COPY_SWITCH_AUDIT_ACTION, requestId),
        details: {
          proposalId: p.id,
          sourceDocumentId: p.submittedDocumentId,
          publicDocumentId: created.id,
          publicationId: publication.id,
        },
      };
    let switched = 0,
      held = inPublic;
    for (const doc of writable) {
      // Locked by another transaction, or a document someone else is
      // editing (a live draft lock, DG-279): it stays as it is, and the
      // approval is not refused for it.
      if (!free.has(doc.id) || (await heldByOther(tx, doc.id, author.id))) {
        held += 1;
        continue;
      }
      const outcome = await switchedHead(tx, {
        doc,
        copy,
        engine,
        authorId: author.id,
        audit,
      });
      if (outcome === "switched") switched += 1;
      else if (outcome === "held") held += 1;
    }
    return { switched, held, truncated };
  }
  /**
   * DG-156: the documents of `ids` this transaction now holds locked, each
   * row locked in id order without waiting (`SKIP LOCKED`): one another
   * transaction holds is left out, so the switch never waits for or
   * deadlocks with another writer.
   */
  async function lockFree(tx, ids) {
    const { rows } = await tx.query(
      "SELECT id FROM public.documents WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE SKIP LOCKED",
      [ids.map(requireUuid)],
    );
    return new Set(rows.map((r) => r.id));
  }
  /**
   * DG-156: whether someone other than `authorId` holds a live draft lock on
   * document `id` (the `editing.lock` revision hook, lock-services.mjs,
   * would refuse the author's revision and with it the whole approval).
   */
  async function heldByOther(tx, id, authorId) {
    if ((await historySchema(tx)).editingLocks !== true) return false;
    const { rows } = await tx.query(
      "SELECT 1 FROM public.editing_locks WHERE document_id=$1 AND expires_at>now() AND holder_id<>$2",
      [requireUuid(id), requireUuid(authorId)],
    );
    return rows.length > 0;
  }
  /**
   * DG-156: the live documents other than `except` whose head revision pins
   * document `targetId`, read from the reverse index (`reference_edges`,
   * migration 027: its head rows of a head changed in this transaction are
   * only written at commit, so such a head is not found), those `authorId`
   * owns first, then by id; at most `limit`. A whiteboard is left out: its
   * edges are placements (migration 135), not pins to switch. Each is `{ id, folderId,
   * visibility, authored }`, `authored` whether `authorId` wrote its first
   * revision (the author of a private copy, as the facts loader reads it).
   */
  async function referencingHeads(tx, targetId, { except, authorId, limit }) {
    const { rows } = await tx.query(
      `SELECT d.id, d.folder_id, d.visibility,
              EXISTS(SELECT 1 FROM public.revisions r
                      WHERE r.document_id=d.id
                        AND r.parent_revision_id IS NULL
                        AND r.actor_id=$3) AS authored
         FROM public.reference_edges e
         JOIN public.documents d ON d.id=e.source_document_id
        WHERE e.target_document_id=$1
          AND e.role='head'
          AND e.revision_id=d.head_revision_id
          AND d.deleted_at IS NULL
          AND d.kind<>'whiteboard'
          AND NOT (d.id=ANY($2::uuid[]))
        ORDER BY (d.owner_id=$3) DESC, d.id
        LIMIT $4`,
      [
        requireUuid(targetId),
        except.map(requireUuid),
        requireUuid(authorId),
        limit,
      ],
    );
    return rows.map((r) => ({
      id: r.id,
      folderId: r.folder_id,
      visibility: r.visibility,
      authored: r.authored === true,
    }));
  }
  /**
   * DG-156: whether `author` (`{ id, objectId }`) may write `doc` (a
   * `referencingHeads` row), from stored state (see `switchToApprovedCopy`):
   * the facts of the document's folder alone (`folder.read`, as `actor`'s
   * load reads them; no document content is read, and the facts never leave
   * this function). For a private copy as for a shared document the
   * author must still read the folder (`storedFolderRole`, which also
   * refuses a folder below one in the Trash wherever its walk reaches one;
   * trashing a folder trashes everything below it), as the write policy's own
   * reader check (policy `write`) requires. False for a folder that is gone,
   * unreadable to the load or in the Trash; "public" for a document the
   * author may write in the Public area (left as it is, held); null once
   * the read allowance is spent.
   */
  async function authorWrites(tx, actor, state, doc, author) {
    let facts;
    try {
      facts = await c.load(tx, actor, state, "folder.read", {
        kind: "folder",
        id: doc.folderId,
      });
    } catch (e) {
      if (
        e instanceof StoreError &&
        ["read-budget-exceeded", "capacity-exceeded"].includes(e.code)
      )
        return null;
      if (!(e instanceof StoreError) || INFRASTRUCTURE.has(e.code)) throw e;
      return false;
    }
    // A folder in the Trash (GitHub #16) is left as it is.
    const folder = facts.folders?.[doc.folderId];
    if (!folder || folder.deletedAt !== null) return false;
    const stored = storedFolderRole({
      actor,
      facts,
      now: state.now,
      folderId: doc.folderId,
      objectId: author.objectId,
    });
    if (!stored.allowed || stored.role === null) return false;
    const writes =
      doc.visibility === "private"
        ? doc.authored
        : doc.visibility === "shared" &&
          ["contributor", "folder-owner"].includes(stored.role);
    if (!writes) return false;
    return stored.publicArea ? "public" : true;
  }
  /**
   * DG-156: appends to locked document `id` its head with the references to
   * `copy.sourceDocumentId` switched to the copy (`approvedCopyPlan`), as
   * `authorId`'s revision: "switched". "held", writing nothing, when the
   * locked row is no longer in the folder or of the visibility the scan
   * decided on (`doc`, a `referencingHeads` row: moved or made private
   * meanwhile); false, writing nothing, when the head no longer pins the
   * source directly or the document is gone.
   */
  async function switchedHead(tx, { doc, copy, engine, authorId, audit }) {
    const id = doc.id,
      d = await tx.documents.get(id);
    if (d.deletedAt) return false;
    if (d.folderId !== doc.folderId || d.visibility !== doc.visibility)
      return "held";
    const r = await tx.revisions.get(d.headRevisionId),
      plan = approvedCopyPlan(r.dependencies, copy);
    if (!plan) return false;
    const bases = tx.overrideBases ? await tx.overrideBases.list(r.id) : [],
      next = publicRevision(engine, r, bases, plan);
    assertRewriteOnly(engine, r.sourceBytes, next.sourceBytes, plan.ids);
    await tx.documents.append({
      documentId: id,
      expectedHeadRevisionId: d.headRevisionId,
      expectedVersion: d.version,
      revision: {
        sourceBytes: next.sourceBytes,
        actorId: authorId,
        schemaVersion: r.schemaVersion,
        rendererVersion: r.rendererVersion,
        summary: APPROVED_COPY_SWITCH_SUMMARY,
        valid: r.valid,
        diagnostics: r.diagnostics,
        dependencies: next.dependencies,
        overrideBases: keptBasisRevisions(bases, next.overrideBases),
        manifest: r.manifest.version === 2 ? r.manifest : undefined,
        assetIds: r.assetIds,
        // DG-165: the head's own blocks, a diagram view naming the draft
        // rewritten as the text is.
        pinsFromRevisionId: r.id,
        pinsRefIds: next.pinsRefIds,
      },
      audit,
    });
    return "switched";
  }
  /**
   * The writes of a folder proposal's approval (`approveIntoFolder`) without
   * its idempotent result: the created document, the decision, publication
   * 1 and the submitted document's link. Answers `{ q, pub, created }`.
   * DG-548: `replay.packaged` publishes a design a theme package proposes for the first time, as
   * `publishDocumentProposal`'s; `replay.createdId` is the created document's id when the caller
   * chose it.
   */
  async function intoFolder(tx, actor, state, f, p, input, replay) {
    const packaged = replay.packaged ?? null,
      audit = {
        ...commandAudit(actor, "publication.approve", replay.requestId),
        ...(packaged?.details ? { details: packaged.details } : {}),
      },
      submitted = f.documents[p.submittedDocumentId],
      r = f.revisions[p.submittedRevisionId],
      bases = tx.overrideBases ? await tx.overrideBases.list(r.id) : [],
      plan =
        assetKind(submitted.kind)?.format === "whiteboard"
          ? await planPlacedOwned(tx, actor, state, { text: r.yaml, p })
          : (replay.plan ?? null),
      own = plan?.own ?? new Map(),
      engine = plan?.ids.size ? await referenceEngine(submitted.kind) : null,
      // DG-315: the revision with the pins (and `ws/` ids) of the parts
      // published along with it (`draftPlan`).
      next = plan ? publicRevision(engine, r, bases, plan) : null,
      // DG-434: the new document's id is chosen here, so its headings' ids
      // are those its later publications give them too.
      createdId = replay.createdId ?? randomUUID(),
      published = publishedWithHeadingIds(submitted.kind, r, next, createdId);
    // DG-610: every first publication into a folder, a part taken along included.
    await requireBrand(tx, actor, state, {
      documentId: submitted.id,
      kind: submitted.kind,
      text: Buffer.from(published.sourceBytes).toString("utf8"),
      folderId: p.targetFolderId,
      root: replay.brandRoot ?? null,
      offer: true,
    });
    // DG-315 (migration 072): its text differs from the submitted one only
    // by the Public documents its parts were published as (DG-434, migration
    // 097: and its headings' ids), or nothing is written.
    if (engine || published.headingIds)
      assertRewriteOnly(
        engine,
        r.sourceBytes,
        published.sourceBytes,
        engine ? plan.ids : new Map(),
        { headingIds: published.headingIds },
      );
    // DG-222-D: a brand template's first publication still takes a free template name.
    if (submitted.kind === "story-template")
      await checkTemplateApproval(tx, { documentId: null, text: r.yaml });
    // DG-321 D2: a theme's or a document design's first publication takes a free name.
    if (submitted.kind === "theme" || submitted.kind === "document-design")
      await checkDesignApproval(tx, {
        kind: submitted.kind,
        documentId: null,
        text: r.yaml,
        readable: publicationReader(c, tx, actor, state),
        tenantId: c.settings.tenantId,
        packageVersion: packaged?.version ?? null,
      });
    // DG-224 (D11): a story's slide-body embeds are published.
    if (submitted.kind === "story" && !own.size)
      await checkStoryApproval(tx, actor, state, {
        documentId: p.submittedDocumentId,
        text: r.yaml,
        revision: r,
      });
    // DG-574: the submitted document's own charts become charts of the
    // created one, published before it pins them.
    const pinsWithOwn = async () => {
      const made = new Map(),
        pins = new Map(plan.pins);
      for (const [chartId, chart] of own)
        made.set(
          chartId,
          await createOwned(tx, actor, state, replay.run, {
            ...chart,
            parentId: createdId,
          }),
        );
      for (const pin of r.dependencies)
        if (made.has(pin.documentId))
          pins.set(
            pin.reference,
            await publicationPin(tx, pin, made.get(pin.documentId)),
          );
      return publicRevision(engine, r, bases, { ...plan, pins }).dependencies;
    };
    // Owner report 2026-11-06 (production defect): the person who published
    // it owns the copy, not the reviewer who approved it.
    const created = await tx.documents.createWithRevision({
      id: createdId,
      folderId: p.targetFolderId,
      ownerId: p.authorId,
      title: p.displayMetadata.title,
      kind: submitted.kind,
      visibility: "shared",
      catalogSource: submitted.catalogSource ?? null,
      revision: {
        sourceBytes: published.sourceBytes,
        actorId: p.authorId,
        schemaVersion: r.schemaVersion,
        rendererVersion: r.rendererVersion,
        summary: "",
        valid: r.valid,
        diagnostics: published.diagnostics,
        reviewBasePublicationId: null,
        dependencies: own.size
          ? pinsWithOwn
          : (next?.dependencies ?? r.dependencies),
        // DG-138: the submitted revision's override bases, with its pins.
        overrideBases: next?.overrideBases ?? bases,
        manifest: r.manifest.version === 2 ? r.manifest : undefined,
        assetIds: r.assetIds,
        // DG-165: the submitted revision's blocks, filed into the new document.
        pinsFromRevisionId: r.id,
        pinsRefIds: next?.pinsRefIds ?? null,
      },
      audit,
    });
    // DG-574: checked as it names its own charts, which are published now.
    if (submitted.kind === "story" && own.size)
      await checkStoryApproval(tx, actor, state, {
        documentId: created.id,
        text: Buffer.from(published.sourceBytes).toString("utf8"),
        revision: r,
      });
    // DG-319: tags travel with the publication: the Public copy carries
    // the submitted document's tags.
    if (tx.tags) await tx.tags.copyDocumentTags(submitted.id, created.id);
    // DG-157, DG-536: every picture a Markdown or whiteboard head links is in its Media. The
    // created document's Media holds exactly the pictures its revision
    // links, at the top level, named as the submitted document's Media names
    // them when the approver may see that Media (`sourceMediaNames`), else
    // "Picture N", as for a private copy. Nobody sees the new document before
    // this transaction commits, so its Media lock is never contended.
    if (assetKind(submitted.kind)?.ownedMedia && r.assetIds.length) {
      const named = await sourceMediaNames(tx, c, actor, state, {
        documentId: submitted.id,
        revisionId: r.id,
      });
      await fileIntoMedia(tx, {
        documentId: created.id,
        revisionId: created.headRevisionId,
        pictures: r.assetIds.map((assetId) => ({
          assetId,
          name: named.get(assetId) ?? null,
        })),
        createdBy: actor.id,
        createdAt: new Date(state.now).toISOString(),
      });
    }
    // DG-129: an approved catalog entry takes its free slot; the check
    // before is a clear refusal, the registration's own is the guarantee.
    if (submitted.kind === "catalog-entry")
      await claimCatalogSlot(tx, {
        documentId: created.id,
        descriptor: submitted.catalogSource,
        audit,
      });
    const q = await tx.proposals.decide({
      id: p.id,
      expectedVersion: p.version,
      decision: "approve",
      actorId: actor.id,
      decisionAt: state.now,
      comment: input.comment,
      createdDocumentId: created.id,
      createdRevisionId: created.headRevisionId,
      audit,
    });
    const sentAs = {
      chartId: p.submittedDocumentId,
      revisionId: p.submittedRevisionId,
    };
    await bringRows(tx, replay.run, {
      kind: submitted.kind,
      text: Buffer.from(published.sourceBytes).toString("utf8"),
      from: sentAs,
      to: created.id,
      toProposalId: p.id,
    });
    const pub = await insertPublication(
      tx,
      submitted.kind,
      {
        tenantId: c.settings.tenantId,
        documentId: created.id,
        number: "1",
        revisionDocumentId: created.id,
        revisionId: created.headRevisionId,
        proposalId: p.id,
        authorId: p.authorId,
        approverId: actor.id,
        rendererVersion: r.rendererVersion,
        boundedReturn: true,
        audit,
      },
      p.displayMetadata?.title,
      mayNameChart(tx, actor, state, replay.run, p, sentAs),
    );
    await tx.documents.advancePublication({
      documentId: created.id,
      expectedVersion: created.version,
      expectedPublicationId: null,
      publicationId: pub.id,
      audit,
    });
    await recordPartPublished(tx, {
      partId: created.id,
      publicationId: pub.id,
      approverId: actor.id,
      authorId: p.authorId,
      previousPublicationId: null,
      content: overrideContent(),
      notices,
    });
    await templateRecords(
      tx,
      actor,
      state,
      submitted.kind,
      {
        documentId: created.id,
        publicationId: pub.id,
        number: 1,
        revisionId: created.headRevisionId,
      },
      packaged ?? {},
    );
    await projectCatalog(tx, actor, created.id, replay.changes);
    await projectProducts(tx, actor, state, created, {
      changes: replay.changes,
      requestId: replay.requestId,
      profile: replay.profile,
    });
    // DG-591: downloads switched off for what was sent start switched off in Public.
    const downloadAllowed =
      tablePublishing() &&
      (submitted.kind === "table" || mayBelong(submitted.kind, "table"))
        ? await tx.documents.carryDownloadSwitch({
            fromId: submitted.id,
            toId: created.id,
          })
        : null;
    await tx.documents.linkPublishedAs({
      id: submitted.id,
      expectedVersion: submitted.version,
      publishedAs: created.id,
      audit:
        typeof downloadAllowed === "boolean"
          ? { ...audit, details: { ...audit.details, downloadAllowed } }
          : audit,
    });
    // DG-588: a table's rows, or their fixed copy, go with it.
    if (submitted.kind === "table")
      noteNames(
        state,
        await tablePublishing()?.attach(tx, {
          actor,
          proposalId: p.id,
          draft: submitted,
          createdId: created.id,
          title: p.displayMetadata?.title,
        }),
      );
    // DG-588: and the tables of a workbook, a document, a story or a whiteboard.
    await deliverTables(
      tx,
      actor,
      state,
      replay.run ??
        togetherRun({
          requestId: replay.requestId,
          changes: replay.changes,
          profile: replay.profile,
          active: [created.id, submitted.id],
        }),
      { sourceId: submitted.id, parentId: created.id, proposalId: p.id },
    );
    // DG-552: what its author tried the draft out on becomes the published
    // design's own choice.
    if (
      submitted.kind === "design-package" ||
      DESIGN_RECORD_KINDS.includes(submitted.kind)
    )
      await tx.designSamples.move({ from: submitted.id, to: created.id });
    // DG-574: after its parent's link, which the database asks for.
    for (const { chart, createdId: publishedAs } of own.values())
      await tx.documents.linkPublishedAs({
        id: chart.id,
        expectedVersion: chart.version,
        publishedAs,
        audit,
      });
    tx.outbox.enqueue({
      type: "document.changed",
      resourceId: submitted.id,
      requestId: replay.requestId,
    });
    return { q, pub, created };
  }
  /**
   * Rewrites the hosted catalog source of a registered catalog entry from
   * its new publication (DG-129), in the approval's transaction.
   */
  async function projectCatalog(tx, actor, documentId, changes) {
    const written = await projectCatalogDocument(tx, {
      tenantId: c.settings.tenantId,
      documentId,
      actorId: actor.id,
    });
    if (written?.changed) changes.catalog = true;
  }
  /** The approval's publication DTO and its stored idempotent result. */
  async function finishApproval(tx, actor, state, p, q, pub, replay) {
    const fresh = await authorized(tx, actor, state, "publication.read", {
        kind: "publication",
        id: pub.id,
      }),
      value = publicationDto(fresh.publications[pub.id]),
      binding = {
        version: 1,
        proposalId: p.id,
        publicationId: pub.id,
        proposalVersion: q.version,
        etag: proposalTag(q),
        // DG-593: a repeated request answers what this one did.
        ...namesAnswer(state),
      };
    validateSuccessBinding(binding, {
      tenantId: c.settings.tenantId,
      proposalId: p.id,
    });
    const written = await tx.idempotency.putBounded({
      ...replay.identity,
      fingerprint: replay.fingerprint,
      result: binding,
      maxBytes: state.readBudget.metadataBytes,
    });
    charge(state, written.metadataBytes);
    return {
      value,
      etag: binding.etag,
      ...namesAnswer(binding),
    };
  }
  /**
   * DG-224 (RS-18 template contract section 8, D11): an approval refuses a
   * story (`text`, story `documentId`) whose slide-body embeds the approver
   * cannot see published: the references stage under purpose `approve`
   * (story-compile.mjs), over the targets as the approver reads them
   * (source-selection.mjs `storyEmbeds`), finds an L-301 error (a target that
   * is missing or unreadable, has only a draft, or lacks the embedded
   * slide). Refused `dependency-unpublished`; the first draft target is
   * named (the approver may author it, so naming it reveals nothing), any
   * other finding names nothing. L-302 (a circle) refuses a save and is not
   * asked here: a story stored before its circle was found is published as
   * it is. L-303 (withdrawn) never blocks.
   *
   * DG-294: the same pass reads the story's linked-section sources as the
   * approver reads them (source-selection.mjs `storySections`), so the
   * section instance tree runs too; its errors refuse the approval
   * (`refuseSectionErrors`).
   *
   * Owner ruling 2026-11-09: a slide with an empty required region saved as unfinished, and is
   * refused here, naming the slide. This pass compiles without a contract, so it cannot see the
   * region itself: the save's compile, against the template it resolved, stored the finding with
   * `revision` (`unfinishedRefusal`).
   */
  async function checkStoryApproval(
    tx,
    actor,
    state,
    { documentId, text, revision },
  ) {
    const refusal = unfinishedRefusal(revision);
    if (refusal) throw refusal;
    const embeds = await storySources().storyEmbeds(tx, actor, state, {
      yamlText: text,
      documentId,
    });
    const resolver = storyEmbedResolver(embeds, text);
    resolver.loadStory = storySectionLoader(
      await storySources().storySections(tx, actor, state, {
        yamlText: text,
        documentId,
      }),
    );
    const { diagnostics } = compilePresentation(text, null, resolver, {
      purpose: "approve",
    });
    if (diagnostics.some((d) => d.code === "L-301" && d.severity === "error"))
      refuseUnpublishedEmbed(text, embeds);
    refuseSectionErrors(diagnostics, text);
  }
  /**
   * DG-294 (criterion 4): a story whose section instance tree has an error
   * at approval is refused `story-sections-refused` (422
   * `validation-failed`) with those diagnostics (`{ stage, code, severity,
   * path, message }`): an instance whose required input is empty (L-502,
   * a warning on the save that kept the draft), an undeclared or ill-typed
   * input (L-503), a disconnected section (L-501), a cycle (L-312) or too
   * deep a nesting (L-314). Every message is the compiler's, over the
   * consumer's own text and the sources the approver may read; a cycle
   * through a source they may not read names no part of it.
   */
  function refuseSectionErrors(diagnostics, text) {
    const found = diagnostics
      .filter(
        (d) => Object.hasOwn(SECTION_CODES, d.code) && d.severity === "error",
      )
      .map((d) => ({
        stage: d.stage,
        code: d.code,
        severity: "error",
        path: "",
        message: d.message,
        // What the refusal says; the compiler's own sentence stays for an MCP client.
        sentence: plainFinding(d, text),
      }));
    if (found.length)
      throw Object.assign(new StoreError("story-sections-refused"), {
        diagnostics: found,
      });
  }
  /** DG-224 (D11): the refusal of a story embedding a slide that is not published. */
  function refuseUnpublishedEmbed(text, embeds) {
    const draft = presentationReferences(text)
      .map((reference) => embedDocumentId(reference.ref))
      .find((id) => id && embeds.targets[id]?.status === "draft");
    throw Object.assign(
      new StoreError("dependency-unpublished"),
      draft ? { reference: `ws/${draft}` } : {},
    );
  }
  /**
   * The approval policy of proposal `p` over its locked facts `f`: the
   * ordinary `publication.approve` decision, then DG-137's refusal of a
   * document part that is still the author's draft. A link pinned to an
   * unpublished draft is named only when the approver may read that draft.
   * DG-574: `operation` is `{ withParent: true }` only while `publishOwnedIn`
   * publishes an owned chart with its parent.
   */
  async function approvalPolicy(
    tx,
    actor,
    state,
    f,
    p,
    plan = null,
    waitsOn = null,
    operation = {},
  ) {
    const decision = evaluatePolicy({
      facts: f,
      actor,
      now: state.now,
      action: "publication.approve",
      resource: { kind: "proposal", id: p.id },
      operation,
    });
    if (!decision.allowed && decision.code === "audience-unproven") {
      const draft = unpublishedDraft(f, p.submittedRevisionId, actor, state);
      if (draft)
        throw Object.assign(new StoreError("dependency-unpublished"), {
          reference: draft.reference,
        });
    }
    requireDecision(decision);
    const followed = await unpublishedReference(
      tx,
      actor,
      state,
      f,
      p,
      p.submittedRevisionId,
      plan,
      waitsOn,
    );
    if (followed)
      throw Object.assign(new StoreError("dependency-unpublished"), followed);
  }
  /**
   * DG-181 (owner decision 4): the switch plan of a document proposal whose
   * submitted revision pins documents a folder publication copied to Public,
   * or null when it pins none (the approval is then exactly as before). Only
   * direct pins on another document are considered, and only copies that
   * are live, shared and published (`switchPlan`).
   */
  async function publicCopySwitch(tx, f, p) {
    if (!tx.folderPublications) return null;
    const pins = f.revisions[p.submittedRevisionId].dependencies ?? [];
    const sources = [
      ...new Set(
        pins
          .filter(
            (pin) =>
              (pin.authority?.type ?? "direct") === "direct" &&
              pin.documentId !== p.submittedDocumentId &&
              pin.documentId !== p.targetDocumentId,
          )
          .map((pin) => pin.documentId),
      ),
    ];
    if (!sources.length) return null;
    const copies = [];
    for (let i = 0; i < sources.length; i += 200)
      copies.push(
        ...(await tx.folderPublications.copiesOf(sources.slice(i, i + 200))),
      );
    const plan = switchPlan(pins, copies);
    return plan.ids.size ? plan : null;
  }
  /**
   * DG-315 (owner decision 2026-11-05): one publication publishes what it
   * contains. The state one publication operation carries into the
   * publications it makes along the way: the documents being published (a
   * reference back to one of them is never published again), how many it
   * made, and what each of them records.
   *
   * GitHub #25: in a run that `settles` (an owner's save in Public and the
   * catch-up), a document that names one of the heads the run is
   * publishing (`heads`, still `active`: a product and its documentation
   * naming each other) is published first with that pin as it is, and
   * listed in `waiting` under that head; once the head is published, the
   * document is published again pinning the head's publication
   * (`resealIn`, at most MAX_TOGETHER times a run).
   */
  function togetherRun({
    requestId,
    changes,
    profile,
    notify,
    active = [],
    settles = false,
    withFolder = false,
    look = null,
    sent = null,
  }) {
    return {
      active: new Set(active),
      count: 0,
      requestId,
      changes,
      profile,
      notify: notify ?? (() => {}),
      settles,
      heads: new Set(),
      waiting: new Map(),
      resealed: 0,
      // DG-610: the document the operation publishes, set by its first `draftPlan`.
      root: null,
      // DG-593: made for a folder publication, whose batches record a
      // `conflict` and no other refusal of a part (`refuseTables`).
      withFolder,
      // DG-557: the notes of a run that only looks (approval-chart-read.mjs
      // `chartLook`): what it would publish is noted there, and nothing is
      // locked or written. Null for a run that publishes.
      look,
      // DG-593: the fixed copies of the request this run approves (`holdSentRows`).
      // Null for a run that approves no request, and for a request without one.
      sent,
    };
  }
  /**
   * The fixed copies request `proposalId` took for charts: `[{ id, chartId, parentId }]`. Those
   * another kind of document shows are not this approval's yet: it leaves them as they are.
   */
  async function sentCopies(tx, proposalId) {
    if (!tablePublishing()) return [];
    const { rows } = await tx.query(
      `SELECT s.id, s.shown_in AS "chartId", d.parent_document_id AS "parentId"
         FROM table_stores s JOIN documents d ON d.id=s.shown_in
        WHERE s.proposal_id=$1::uuid AND s.tenant_id=$2::uuid AND s.source_document_id IS NOT NULL
          AND d.kind=$3
        ORDER BY s.id`,
      [proposalId, c.settings.tenantId, OWNED_KIND],
    );
    return rows;
  }
  /**
   * DG-593: holds what an approval of `proposalId` needs to publish charts with the fixed copies
   * of their rows, and asks whether these may still go. Null when the request took none; else the
   * `sent` of its run: `{ proposalId, codes, chartIds, dropped }`, `codes` the answer per copy and
   * `chartIds` the chart of each.
   *
   * In this order, as everywhere: the documents of the tables behind the copies (`recheckCopies`),
   * the tables that go along (`holdTables`), the copies. All copies of the request are asked about
   * at once, as the charts that go are published one after another and a later question would hold
   * a table after a copy. What is found of one that does not go counts for nothing
   * (`requireSentCopy`). `locked` are the documents held: a copy taken since for another chart
   * starts the approval again.
   */
  async function holdSentRows(tx, proposalId, locked, holdTables) {
    const copies = await sentCopies(tx, proposalId);
    if (!copies.length) return null;
    if (copies.some(({ chartId }) => !locked.includes(chartId)))
      throw new StoreError("transaction-retry-required");
    const publishing = tablePublishing();
    const codes = await publishing.recheckCopies(tx, {
      storeIds: copies.map(({ id }) => id),
    });
    await holdTables();
    await publishing.holdCopies(tx, { proposalId });
    return {
      proposalId,
      codes,
      chartIds: copies.map(({ chartId }) => chartId),
      dropped: false,
    };
  }
  /**
   * DG-593: refuses unless the request of `run` took a fixed copy for exactly revision
   * `revisionId` of chart `chartId`, whose text is `text`, and it may still go. It must be the only
   * copy of that chart: `moveFixedCopies` takes all of them along. False when that
   * text names no table it can read. What is refused says only that a chart, or a table behind the
   * request, changed.
   */
  async function requireSentCopy(tx, run, { chartId, revisionId, text }) {
    const source = chartTable(text);
    if (!source) return false;
    const { proposalId, codes, chartIds } = run.sent;
    const copy = await waitingCopyOf(tx, {
      proposalId,
      chartId,
      sourceDocumentId: source.tableId,
      view: source.view,
      chartRevisionId: revisionId,
      tenantId: c.settings.tenantId,
    });
    if (
      !copy ||
      !codes.has(copy.storeId) ||
      chartIds.filter((id) => id === chartId).length !== 1
    )
      throw copyChanged(CHART_COPY_CHANGED);
    if (codes.get(copy.storeId) !== null) throw copyChanged(TABLE_COPY_CHANGED);
    if (!holdsColumns(copy, source)) throw copyChanged(CHART_COPY_CHANGED);
    return true;
  }
  /**
   * DG-593: gives the fixed copy of revision `from.revisionId` of chart `from.chartId` to the
   * publication about to be written for document `to` under request `toProposalId`, whose text is
   * `text`. Nothing for a document without rows from a table, or a run that approves no request
   * with copies: `insertPublication` then refuses such a chart.
   */
  async function bringRows(tx, run, { kind, text, from, to, toProposalId }) {
    if (kind !== OWNED_KIND || !run?.sent) return;
    if (!(await requireSentCopy(tx, run, { ...from, text }))) return;
    // A text rewritten on its way is not the one the copy was taken for.
    if (revisionText(await tx.revisions.get(from.revisionId)) !== text)
      throw copyChanged(CHART_COPY_CHANGED);
    await tablePublishing().moveFixedCopies(tx, {
      proposalId: run.sent.proposalId,
      from: from.chartId,
      to,
      toProposalId,
    });
  }
  /** DG-593: what a request took and did not publish goes, once, after its last publication. */
  async function dropSent(tx, sent) {
    if (!sent || sent.dropped) return;
    sent.dropped = true;
    await tablePublishing().drop(tx, sent.proposalId);
  }
  /**
   * DG-593: whether a refusal may name the chart published under proposal `p` to `actor`. The
   * approver of a request decides over its own document by sight; a part taken along is named
   * only to who may read it.
   */
  const mayNameChart = (tx, actor, state, run, p, from) =>
    run?.sent && run.sent.proposalId !== p.id
      ? async () =>
          (await firstReadablePin([from], () =>
            authorized(tx, actor, state, "history.read", {
              kind: "document",
              id: from.chartId,
              revisionId: from.revisionId,
            }),
          )) !== null
      : null;
  /** The heads of `run` a pin may wait for, `self` aside. */
  function pendingHeads(run, self) {
    return new Set(
      run.settles
        ? [...run.heads].filter((id) => id !== self && run.active.has(id))
        : [],
    );
  }
  /** The document row `id`, or null when it does not exist. */
  async function documentRow(tx, id) {
    try {
      return (await tx.documents.get(id)) ?? null;
    } catch (e) {
      if (!(e instanceof StoreError) || INFRASTRUCTURE.has(e.code)) throw e;
      return null;
    }
  }
  /** The pin `pin` becomes on publication `pub`, with its authority. */
  async function publicationPin(tx, pin, pub) {
    const r = await tx.revisions.get(pub.revisionId);
    return {
      reference: pin.reference,
      kind: pin.kind,
      documentId: pub.revisionDocumentId,
      revisionId: pub.revisionId,
      contentHash: r.contentHash,
      authority: {
        type: "publication",
        publicationId: pub.id,
        targetDocumentId: pub.documentId,
      },
    };
  }
  /**
   * Whether `actor` manages folder `folderId` now (reads it and holds the
   * folder-owner role there; an administrator owns every Public folder), as
   * the folder publication services decide it. A refusal is false; a
   * failure to decide propagates.
   */
  async function managesFolder(tx, actor, state, folderId) {
    const resource = { kind: "folder", id: folderId };
    let facts;
    try {
      facts = await c.load(tx, actor, state, "folder.read", resource);
    } catch (e) {
      if (e instanceof StoreError && e.code === "not-found") return false;
      throw e;
    }
    for (const decision of [
      evaluatePolicy({
        facts,
        actor,
        now: state.now,
        action: "folder.read",
        resource,
        operation: {},
      }),
      authorizeFolderManager({ actor, folderId, facts, now: state.now }),
    ])
      if (!decision.allowed) {
        if (
          [
            "policy-unavailable",
            "capacity-exceeded",
            "authentication-required",
          ].includes(decision.code)
        )
          requireDecision(decision);
        return false;
      }
    return true;
  }
  /**
   * Whether `actor` may publish the head of document row `d` as an owner's
   * save in Public publishes (`publishPublicHead`): a live shared original
   * in the Public area, not a catalog entry, whose valid head is not its
   * publication, and the actor its owner or an owner of its folder (the
   * approver rule of a self-approval). Never a document this operation is
   * publishing already, and never an owned chart, which is published only
   * with its parent (`publishOwnedIn`).
   */
  async function publishableHead(tx, actor, state, run, d) {
    if (
      d.deletedAt ||
      (d.parentDocumentId ?? null) !== null ||
      d.visibility !== "shared" ||
      (d.lineage ?? null) !== null ||
      (d.publishedAs ?? null) !== null ||
      d.kind === "catalog-entry" ||
      d.kind === "story-template" ||
      run.active.has(d.id)
    )
      return false;
    if (
      d.publicationId &&
      (await tx.publications.get(d.publicationId)).revisionId ===
        d.headRevisionId
    )
      return false;
    if ((await catalogPlace(tx, c, state, d.folderId)) !== "public")
      return false;
    const head = await tx.revisions.get(d.headRevisionId);
    if (head.valid !== true || unfinishedSlides(head).length) return false;
    // DG-443: a head past a YAML bound is not publishable, as an invalid one.
    if (storedPastBound(d.kind, head)) return false;
    return (
      d.ownerId === actor.id ||
      // DG-557: the author looks at what an approver may do.
      run.look?.asApprover === true ||
      (await managesFolder(tx, actor, state, d.folderId))
    );
  }
  /**
   * Whether `actor` may read publication `publicationId`; a refusal is
   * false.
   */
  async function readablePublication(tx, actor, state, publicationId) {
    try {
      await authorized(tx, actor, state, "publication.read", {
        kind: "publication",
        id: publicationId,
      });
      return true;
    } catch (e) {
      if (!(e instanceof StoreError) || INFRASTRUCTURE.has(e.code)) throw e;
      return false;
    }
  }
  /**
   * Runs `work`, one publication made together in a run (counted toward
   * MAX_TOGETHER), on its own folder-member allowance. A transaction's
   * facts loads otherwise share one, and each part copied along, updated
   * along or published here re-reads the same folders (production
   * 2026-11-07: Public heads naming many Personal parts ran out after about
   * 165 loads). What the caller has left is unchanged by it, so a
   * transaction reads at most 2 × MAX_TOGETHER + 2 allowances: its own,
   * these, and the one of the DG-156 reference switch of a folder
   * approval (`switchToApprovedCopy`, once per approval, which restores
   * every counter the approval had left).
   */
  async function ownAllowance(state, work) {
    const left = state.readBudget.folderMembers;
    state.readBudget = {
      ...state.readBudget,
      folderMembers: c.settings.readBudget.folderMembers,
    };
    try {
      return await work();
    } finally {
      state.readBudget = { ...state.readBudget, folderMembers: left };
    }
  }
  /**
   * DG-593: refuses the whole publication when part `part` (`{ id, kind,
   * revision }`, its row locked) would reach Public without a table: a chart
   * that has or reads one, or a document that shows such a chart of its own
   * (chart-table-guard.mjs, the rule of folder publications). Nothing
   * publishes a chart's own table with the chart, or asks how the rows it
   * reads go. `from` is the document whose charts are delivered as another
   * document's (`deliverOwned`, `planOwned`); its own tables count too, as
   * such a copy takes them only with the answers of a request of its own
   * (`deliverTables`). `parentId` is the document published in place
   * (`publishOwnedIn`), each chart with `ownHeads` at its head, and those of a
   * whiteboard as they were when `proposalId` was submitted; its own tables
   * are published with it as they stand, so they are not asked about.
   * A chart already published as it would be again is not asked about.
   *
   * A chart that only reads a table goes when the approved request holds the
   * fixed copy of exactly that revision (`requireSentCopy`).
   *
   * The refusal names the part only to an `actor` who may read it.
   */
  async function refuseTables(
    tx,
    actor,
    state,
    run,
    part,
    { from = null, parentId = null, ownHeads = false, proposalId = null } = {},
  ) {
    const asked =
      (from !== null || part.kind === OWNED_KIND) &&
      mayBelong(part.kind, "table")
        ? [partRow(part)]
        : [];
    asked.push(
      ...(await chartsGoing(tx, actor, state, part, {
        from,
        parentId,
        ownHeads,
        proposalId,
      })),
    );
    const holding = asked.length ? await holdingTables(tx, asked) : new Set();
    if (!holding.size) return;
    if (run.withFolder) throw new StoreError("conflict");
    if (
      run.sent &&
      (await rowsSent(
        tx,
        run,
        asked.filter(({ id }) => holding.has(id)),
      ))
    )
      return;
    const named = await firstReadablePin([part], () =>
      authorized(tx, actor, state, "history.read", {
        kind: "document",
        id: part.id,
        revisionId: part.revision.id,
      }),
    );
    const refusal = Object.assign(
      new StoreError("dependency-unpublished"),
      named ? { reference: `ws/${part.id}` } : {},
    );
    if (part.kind === OWNED_KIND) chartTableRefusals.add(refusal);
    throw refusal;
  }
  /**
   * DG-593: whether `holding` (`refuseTables`) are only charts that read a table, each with its copy
   * in the request of `run`. False when one has a table of its own; refuses when a copy is missing.
   */
  async function rowsSent(tx, run, holding) {
    if (
      holding.some(({ kind }) => kind !== OWNED_KIND) ||
      (await tx.folderPublications.holdingTables(holding.map(({ id }) => id)))
        .size
    )
      return false;
    for (const { id, headRevisionId } of holding)
      if (
        !(await requireSentCopy(tx, run, {
          chartId: id,
          revisionId: headRevisionId,
          text: revisionText(await tx.revisions.get(headRevisionId)),
        }))
      )
        return false;
    return true;
  }
  const partRow = ({ id, kind, revision }) => ({
    id,
    kind,
    headRevisionId: revision.id,
  });
  /**
   * The own charts that publishing `part` publishes with it (`refuseTables`),
   * locked, each with the revision that would go as `headRevisionId`.
   */
  async function chartsGoing(
    tx,
    actor,
    state,
    part,
    { from, parentId, ownHeads, proposalId },
  ) {
    if (!mayOwnCharts(part.kind)) return [];
    // A whiteboard pins nothing: it shows each chart it places.
    const board = assetKind(part.kind)?.format === "whiteboard",
      shown = board
        ? placementIndex(part.revision.yaml).map(({ asset }) => ({
            documentId: asset,
          }))
        : (part.revision.dependencies ?? []);
    if (!shown.length) return [];
    const left = new Set(
        from === null ? [] : await tx.documents.ownedChartIds(from),
      ),
      inPlace = new Set(
        parentId === null ? [] : await tx.documents.ownedChartIds(parentId),
      ),
      pins = new Map();
    for (const pin of shown)
      if (
        left.has(pin.documentId) ||
        (inPlace.has(pin.documentId) &&
          (board || authorityOf(pin) === "direct"))
      )
        pins.set(pin.documentId, pin);
    if (!pins.size) return [];
    await lock(tx, actor, state, [...pins.keys()]);
    const going = [];
    for (const [id, pin] of pins) {
      const chart = await tx.documents.get(id);
      if (chart.deletedAt) continue;
      const revisionId = wantedChartRevision({
        board,
        atHead: ownHeads,
        atProposal: board
          ? await tx.revisions.atProposal(id, proposalId)
          : null,
        headRevisionId: chart.headRevisionId,
        pinnedRevisionId: pin.revisionId,
      });
      if (revisionId === null) continue;
      // As `publishOwnedIn`: that revision, or a later one, stays public.
      if (
        !left.has(id) &&
        (await ownInPlace(tx, chart, parentId, revisionId)).chosen.use ===
          "current"
      )
        continue;
      going.push({ id, kind: chart.kind, headRevisionId: revisionId });
    }
    return going;
  }
  /**
   * Counts one more publication of `run` toward MAX_TOGETHER. Past it the
   * approval is refused; a look (false) takes along no more.
   */
  function oneMore(run) {
    if (++run.count <= MAX_TOGETHER) return true;
    if (run.look) return false;
    throw new StoreError("capacity-exceeded");
  }
  /**
   * DG-557: what a look does where the approval publishes document `d` along,
   * as revision `r` with `parts` (`draftPlan`'s): the parts of that one are
   * looked at in turn. Returns the publication it stands for.
   */
  async function lookAlong(tx, actor, state, run, d, r, parts) {
    for (const id of parts.selfIds) run.active.add(id);
    if (assetKind(d.kind)?.format === "whiteboard")
      await publishPlacedOwned(tx, actor, state, run, {
        text: Buffer.from(r.sourceBytes).toString("utf8"),
        // No proposal yet: it would be made now, so each chart is at its head.
        p: { id: null, targetDocumentId: d.id, submittedDocumentId: d.id },
      });
    else await draftPlan(tx, actor, state, run, { revision: r, ...parts });
    for (const id of parts.selfIds) run.active.delete(id);
    return run.look.along(d.id, d.kind, r);
  }
  /**
   * The Public document that stands for document row `d`, from its
   * author's Personal area, when a publication into Public (`where`) takes
   * it along: the Public document it was already published as, else a new
   * copy of its head in the destination folder, published in this
   * transaction through a folder proposal of the author's that `actor`
   * approves (`intoFolder`: owned by `actor`, written by the author, the
   * original linked to it so its later revisions propose to it). Null when it cannot be: not the author's own
   * shared original in their Personal area, a kind that is not copied
   * along, or one the destination refuses. A document already published
   * as a live shared Public document is updated along first when its head
   * is not what that document last received from it (`updatedAlong`).
   */
  async function publicTwin(tx, actor, state, run, d, where) {
    if ((d.parentDocumentId ?? null) !== null) return null;
    if (run.look?.published.has(d.id)) return d;
    if ((d.publishedAs ?? null) !== null) {
      const e = await documentRow(tx, d.publishedAs);
      if (
        !e ||
        e.deletedAt ||
        e.visibility !== "shared" ||
        (await catalogPlace(tx, c, state, e.folderId)) !== "public"
      )
        return null;
      await updatedAlong(tx, actor, state, run, d, e, where);
      return tx.documents.get(e.id);
    }
    if (
      !tx.folderPublications ||
      !COPIED_ALONG.has(d.kind) ||
      d.visibility !== "shared" ||
      (d.lineage ?? null) !== null ||
      d.ownerId !== where.authorId ||
      run.active.has(d.id) ||
      (await tx.folderPublications.area(d.folderId)).personalOwnerId !==
        where.authorId ||
      !(await kindsPlaceable(tx, c, state, where.folderId, [d.kind]))
    )
      return null;
    if (!oneMore(run)) return null;
    return ownAllowance(state, async () => {
      await hold(tx, actor, state, run.look, [d.id]);
      const source = await tx.documents.get(d.id);
      if (source.deletedAt || (source.publishedAs ?? null) !== null) {
        // It changed since it was read just now: one part never ends a look.
        if (run.look) return null;
        throw new StoreError("conflict");
      }
      const r = await tx.revisions.get(source.headRevisionId);
      // Copied along only as its author last wrote it, and reviewed against
      // itself (never published, no copy source): the folder proposal that
      // records the copy (the database's one way to link a copy) is the
      // author's, approved by `actor` like the author's own proposal.
      if (
        r.valid !== true ||
        r.actorId !== where.authorId ||
        r.reviewTargetId !== source.id ||
        // DG-443: never copied along past a YAML bound, as an invalid head.
        storedPastBound(source.kind, r)
      )
        return null;
      const parts = {
        kind: source.kind,
        selfIds: [source.id],
        folderId: where.folderId,
        authorId: where.authorId,
        createsFrom: source.id,
      };
      if (run.look) {
        await lookAlong(tx, actor, state, run, source, r, parts);
        return source;
      }
      await refuseTables(
        tx,
        actor,
        state,
        run,
        { id: source.id, kind: source.kind, revision: r },
        { from: source.id },
      );
      const proposal = await tx.proposals.insert({
        targetFolderId: where.folderId,
        submittedDocumentId: source.id,
        submittedRevisionId: source.headRevisionId,
        expectedPublicationId: null,
        authorId: where.authorId,
        tenantId: c.settings.tenantId,
        submittedTitle: source.title,
        submittedKind: source.kind,
        submissionSummary: "",
        audit: commandAudit(actor, "publication.approve", run.requestId),
      });
      const initial = await structuralProposal(
        tx,
        actor,
        state,
        proposal.id,
        "publication.approve",
      );
      const ids = await lockPublished(tx, actor, state, initial.documents);
      const f = await structuralProposal(
          tx,
          actor,
          state,
          proposal.id,
          "publication.approve",
        ),
        p = f.proposals[proposal.id];
      sameLocks(f, ids);
      requireDecision(
        authorizePublicationApprover({
          actor,
          proposalId: p.id,
          facts: f,
          now: state.now,
        }),
      );
      run.active.add(source.id);
      const plan = await draftPlan(tx, actor, state, run, {
        revision: f.revisions[p.submittedRevisionId],
        ...parts,
      });
      const { created } = await intoFolder(
        tx,
        actor,
        state,
        f,
        p,
        { comment: "" },
        {
          requestId: run.requestId,
          changes: run.changes,
          profile: run.profile,
          plan: planned(plan) ? plan : null,
          run,
          // DG-610: only its author is told which Personal part a brand refusal is about.
          brandRoot: actor.id === where.authorId ? null : run.root,
        },
      );
      run.active.delete(source.id);
      return tx.documents.get(created.id);
    });
  }
  /**
   * DG-315: for a folder publication of `authorId`'s that names their
   * Personal document `documentId`, already published into Public as
   * another document: that Public document's current publication, after its
   * original's newer head is published into it (`updatedAlong`), in the
   * caller's transaction. Answers what the folder publication pins
   * (`publicDocumentId`, `publicationId`, the publication's revision and
   * its hash), or null when the document is no longer published into a
   * live shared Public document `actor` may read.
   */
  async function twinPublication(
    tx,
    actor,
    state,
    { documentId, authorId, requestId, changes, profile },
  ) {
    const d = await tx.documents.get(documentId);
    if (d.deletedAt || (d.publishedAs ?? null) === null) return null;
    const run = togetherRun({ requestId, changes, profile, withFolder: true });
    const e = await publicTwin(tx, actor, state, run, d, {
      folderId: null,
      authorId,
    });
    if (
      !e ||
      !e.publicationId ||
      !(await readablePublication(tx, actor, state, e.publicationId))
    )
      return null;
    const pub = await tx.publications.get(e.publicationId);
    return {
      publicDocumentId: e.id,
      publicationId: pub.id,
      revisionDocumentId: pub.revisionDocumentId,
      revisionId: pub.revisionId,
      contentHash: (await tx.revisions.get(pub.revisionId)).contentHash,
    };
  }
  /**
   * DG-315 (owner decision 2026-11-05): the author's own Personal original
   * `d`, published earlier into Public as document `e` by a proposal, whose
   * head `e` has not received yet, is published into `e` with what it
   * names, in this transaction: a proposal of the author's from `d` to `e`
   * that `actor` approves (the approval's own checks), as copying along
   * would (`publicTwin`). Nothing happens when `d` is not the author's own
   * shared original of a kind copied along, its head is not the author's
   * valid revision, or `e` never received anything from it through a
   * proposal (a folder publication's copy follows its folder). The head's
   * review base is the publication `d` was last written against; when `e`
   * was published again since only from `d` itself, the head carries all
   * of that and is written on top of `e`'s current publication; when anyone
   * else published `e` since, the head would need a merge, which is
   * `conflict` (the author proposes it themselves).
   */
  async function updatedAlong(tx, actor, state, run, d, e, where) {
    if (
      !tx.folderPublications ||
      typeof tx.proposals.lastReceived !== "function" ||
      !COPIED_ALONG.has(d.kind) ||
      d.kind !== e.kind ||
      d.visibility !== "shared" ||
      (d.lineage ?? null) !== null ||
      d.ownerId !== where.authorId ||
      run.active.has(d.id) ||
      run.active.has(e.id) ||
      (await tx.folderPublications.area(d.folderId)).personalOwnerId !==
        where.authorId
    )
      return;
    const received = await tx.proposals.lastReceived(d.id, e.id);
    if (received === null || received === d.headRevisionId) return;
    const r = await tx.revisions.get(d.headRevisionId);
    if (r.valid !== true || r.actorId !== where.authorId) return;
    // DG-443: never updated along past a YAML bound, as an invalid head.
    if (storedPastBound(d.kind, r)) return;
    // A look writes nothing that would tell it has been here.
    if (run.look?.published.has(e.id) || !oneMore(run)) return;
    return ownAllowance(state, async () => {
      await hold(tx, actor, state, run.look, [d.id, e.id]);
      const source = await tx.documents.get(d.id),
        target = await tx.documents.get(e.id);
      if (
        source.deletedAt ||
        source.headRevisionId !== d.headRevisionId ||
        source.publishedAs !== e.id ||
        target.deletedAt ||
        !target.publicationId
      ) {
        // The approval is refused; a look only tells what it would publish.
        if (run.look) return;
        throw new StoreError("conflict");
      }
      const current = target.publicationId,
        base = r.reviewBasePublicationId ?? null,
        onTop = base !== current;
      if (
        onTop &&
        (base === null ||
          typeof tx.proposals.deliveredSince !== "function" ||
          !(await tx.proposals.deliveredSince(source.id, target.id, base)))
      ) {
        if (run.look) return;
        throw new StoreError("conflict");
      }
      const parts = {
        kind: target.kind,
        selfIds: [target.id, source.id],
        folderId: target.folderId,
        authorId: where.authorId,
        parentId: target.id,
        sourceId: source.id,
      };
      if (run.look) {
        await lookAlong(tx, actor, state, run, target, r, parts);
        return;
      }
      const proposal = await tx.proposals.insert({
        targetDocumentId: target.id,
        submittedDocumentId: source.id,
        submittedRevisionId: source.headRevisionId,
        // The database holds a proposal to its revision's own base.
        expectedPublicationId: base,
        authorId: where.authorId,
        tenantId: c.settings.tenantId,
        // Migration 071: the Public document keeps its title.
        submittedTitle: target.title,
        submittedKind: target.kind,
        submissionSummary: "",
        audit: commandAudit(actor, "publication.approve", run.requestId),
      });
      const initial = await structuralProposal(
        tx,
        actor,
        state,
        proposal.id,
        "publication.approve",
      );
      const ids = await lockPublished(tx, actor, state, initial.documents);
      const f = await structuralProposal(
          tx,
          actor,
          state,
          proposal.id,
          "publication.approve",
        ),
        p = f.proposals[proposal.id];
      sameLocks(f, ids);
      requireDecision(
        authorizePublicationApprover({
          actor,
          proposalId: p.id,
          facts: f,
          now: state.now,
        }),
      );
      if (
        f.documents[target.id].publicationId !== current ||
        f.documents[source.id].headRevisionId !== p.submittedRevisionId
      )
        throw new StoreError("conflict");
      await refuseTables(
        tx,
        actor,
        state,
        run,
        {
          id: source.id,
          kind: source.kind,
          revision: f.revisions[p.submittedRevisionId],
        },
        { from: source.id, parentId: target.id, proposalId: p.id },
      );
      run.active.add(source.id);
      run.active.add(target.id);
      const drafts = await draftPlan(tx, actor, state, run, {
        revision: f.revisions[p.submittedRevisionId],
        ...parts,
      });
      // On top of a newer publication `d` itself delivered: the head (with
      // what it names) is appended to `e` as the author's revision against
      // the proposal's base and published on top of the current publication,
      // as a merged approval is (`merged`).
      let merged = null;
      if (onTop) {
        const bases = tx.overrideBases ? await tx.overrideBases.list(r.id) : [],
          engine = drafts.ids.size ? await contentEngine() : null,
          next = publicRevision(engine, r, bases, drafts),
          // DG-434: its headings' ids, as the Public document names them;
          // DG-437: the head's bytes with nothing else changed.
          published = checkedUpdate(
            engine,
            target.kind,
            r,
            next,
            target.id,
            drafts.ids,
          ),
          t = await tx.documents.get(target.id),
          appended = await tx.documents.append({
            documentId: target.id,
            expectedHeadRevisionId: t.headRevisionId,
            expectedVersion: t.version,
            revision: {
              sourceBytes: published.sourceBytes,
              actorId: where.authorId,
              schemaVersion: r.schemaVersion,
              rendererVersion: r.rendererVersion,
              summary: "",
              valid: r.valid,
              diagnostics: published.diagnostics,
              reviewBasePublicationId: base,
              dependencies: next.dependencies,
              overrideBases: next.overrideBases,
              manifest: r.manifest.version === 2 ? r.manifest : undefined,
              assetIds: r.assetIds,
              // DG-165: the blocks the head being published pins.
              pinsFromRevisionId: r.id,
              pinsRefIds: next.pinsRefIds,
            },
            audit: commandAudit(actor, "publication.approve", run.requestId),
          });
        merged = {
          headRevisionId: appended.headRevisionId,
          version: appended.version,
          rendererVersion: r.rendererVersion,
        };
      }
      await publishDocumentProposal(tx, actor, state, {
        f,
        p,
        comment: "",
        requestId: run.requestId,
        changes: run.changes,
        profile: run.profile,
        run,
        drafts,
        merged,
        brandRoot: actor.id === where.authorId ? null : target.id,
        sentAs: { chartId: source.id, revisionId: p.submittedRevisionId },
      });
      run.active.delete(source.id);
      run.active.delete(target.id);
    });
  }
  /**
   * DG-315 (owner decision 2026-11-05: whoever publishes a document
   * publishes everything it contains, together): the plan (`ids`, `pins`
   * as `publicRevision` takes them) that replaces each direct pin of
   * `revision` (a document of `kind` whose references are followed) on
   * another document D, in this order:
   *
   * 1. the pinned revision is D's current publication: the same revision,
   *    with publication authority;
   * 2. D is a draft in the Public area that `actor` may publish
   *    (`publishableHead`): its head is published first, in this
   *    transaction and under these same rules, and pinned;
   * 3. D has a current publication `actor` may read: that publication;
   * 4. while publishing into Public (`folderId` there) from the author's
   *    (`authorId`) own Personal draft D: the Public document D was
   *    published as, or a copy published now (`publicTwin`), under rules
   *    1 to 3, its `ws/` references in the text rewritten (`ids`; for a
   *    folder proposal's approval, the only change the database lets its
   *    created revision make, migration 072).
   *
   * DG-574: a chart that belongs to a document is published only with that
   * document. A pin on a chart of `parentId`, the document being published
   * in place, publishes the chart revision it pins (`publishOwnedIn`),
   * inside Public and outside it; with `ownHeads` (a head published without
   * review, `publishHeadIn`) the chart's own head. A pin on a chart of
   * `sourceId`, the copy or original the change is proposed from, publishes
   * it as a chart of `parentId` (`deliverOwned`), named so in the text
   * (`ids`). With `createsFrom`, the document whose approval creates a new
   * one, a pin on one of its charts is only planned (`planOwned`): the chart
   * is created and published once the new document is there (`intoFolder`).
   * A pin on any other owned chart takes only a publication that chart
   * already has (rules 1 and 3).
   *
   * A pin no rule resolves stays as it is, and the approval's own check
   * refuses it. `selfIds` are the documents being published (never
   * resolved here); pins already in `taken` (DG-181's switch) are left to
   * it. Every publication made here counts toward MAX_TOGETHER.
   */
  async function draftPlan(
    tx,
    actor,
    state,
    run,
    {
      revision,
      kind,
      selfIds,
      folderId,
      authorId,
      taken = null,
      parentId = null,
      sourceId = null,
      createsFrom = null,
      ownHeads = false,
    },
  ) {
    const plan = emptyPlan();
    run.root ??= selfIds[0];
    if (assetKind(kind)?.references !== "follow") return plan;
    const from =
        createsFrom ??
        (parentId !== null && sourceId !== parentId ? sourceId : null),
      // The charts that stay behind with the document they belong to, even
      // where it pins a publication of them.
      left = new Set(
        from !== null && (revision.dependencies ?? []).length
          ? await tx.documents.ownedChartIds(from)
          : [],
      );
    let intoPublic, received;
    for (const pin of revision.dependencies ?? []) {
      if (selfIds.includes(pin.documentId) || taken?.has(pin.reference))
        continue;
      if (left.has(pin.documentId)) {
        const chart = { chartId: pin.documentId, revisionId: pin.revisionId };
        let done;
        if (createsFrom !== null)
          done = await planOwned(tx, actor, state, plan, {
            ...chart,
            sourceId: from,
            look: run.look,
          });
        else {
          received ??= await receivedPins(tx, from, parentId);
          const delivered = await deliverOwned(tx, actor, state, run, {
            ...chart,
            receivedRevisionId: received.get(pin.documentId) ?? null,
            sourceId: from,
            parentId,
          });
          done = delivered !== null;
          if (delivered) {
            plan.ids.set(pin.documentId, delivered.documentId);
            plan.pins.set(
              pin.reference,
              await publicationPin(tx, pin, delivered),
            );
          }
        }
        // A draft is refused, and named, by the approval's own check.
        if (!done && authorityOf(pin) !== "direct" && !run.look)
          throw Object.assign(new StoreError("dependency-unpublished"), {
            followed: true,
          });
        continue;
      }
      if (authorityOf(pin) !== "direct") continue;
      let d = await documentRow(tx, pin.documentId);
      if (!d || d.deletedAt) {
        // DG-557: a look notes the own chart of the document it is about. Of any
        // other chart in the Trash, a part's own too, nothing is told.
        if (d && run.look && selfIds[0] === run.root && ownedBy(d, parentId))
          run.look.refused.set(d.id, "trashed");
        continue;
      }
      const owned = (d.parentDocumentId ?? null) !== null;
      let place = owned
        ? "owned"
        : await catalogPlace(tx, c, state, d.folderId);
      if (place === "other") {
        intoPublic ??=
          (await catalogPlace(tx, c, state, folderId)) === "public";
        const twin = intoPublic
          ? await publicTwin(tx, actor, state, run, d, { folderId, authorId })
          : null;
        if (twin) {
          d = twin;
          place = "public";
        }
      }
      let pub = ownedBy(d, parentId)
        ? await publishOwnedIn(tx, actor, state, run, {
            chartId: d.id,
            revisionId: wantedChartRevision({
              atHead: ownHeads,
              headRevisionId: d.headRevisionId,
              pinnedRevisionId: pin.revisionId,
            }),
            parentId,
          })
        : (run.look?.published.get(d.id) ?? null);
      if (!pub && d.id === pin.documentId && d.publicationId) {
        const current = await tx.publications.get(d.publicationId);
        if (
          current.revisionDocumentId === pin.documentId &&
          current.revisionId === pin.revisionId
        )
          pub = current;
      }
      if (
        !pub &&
        place === "public" &&
        (await publishableHead(tx, actor, state, run, d))
      )
        pub = await publishHeadIn(tx, actor, state, run, d.id);
      // A chart of this parent that could not be published stays a draft: an
      // older publication of it is not what the parent shows.
      if (!pub && ownedBy(d, parentId)) continue;
      if (!pub) {
        const now = await tx.documents.get(d.id);
        if (
          now.publicationId &&
          (await readablePublication(tx, actor, state, now.publicationId))
        )
          pub = await tx.publications.get(now.publicationId);
      }
      if (!pub) {
        // GitHub #25: a head this run is publishing; pinned once it is.
        if (run.settles && run.heads.has(d.id) && run.active.has(d.id))
          plan.waitsOn.add(d.id);
        continue;
      }
      if (d.id !== pin.documentId) plan.ids.set(pin.documentId, d.id);
      plan.pins.set(pin.reference, await publicationPin(tx, pin, pub));
    }
    return plan;
  }
  /**
   * `draftPlan`'s options for what the approval of proposal `p` publishes:
   * its submitted revision, or with `merging` the merge of a stale one, which
   * names nothing of the document it came from.
   */
  async function partsOf(tx, f, p, { merging = false } = {}) {
    const d = f.documents[p.targetDocumentId ?? p.submittedDocumentId];
    if (p.targetDocumentId === null)
      return {
        kind: d.kind,
        selfIds: [d.id],
        folderId: p.targetFolderId,
        authorId: p.authorId,
        createsFrom: d.id,
      };
    return {
      kind: d.kind,
      selfIds: [d.id, p.submittedDocumentId],
      folderId: d.folderId,
      authorId: p.authorId,
      parentId: d.id,
      ...(merging
        ? {}
        : {
            taken: (await publicCopySwitch(tx, f, p))?.pins ?? null,
            sourceId: p.submittedDocumentId,
          }),
    };
  }
  /** `text` with the `ws/` references `plan` rewrites. */
  async function plannedText(text, plan) {
    return plan?.ids.size
      ? (await contentEngine()).rewriteWsRefs(
          text,
          Object.fromEntries(plan.ids),
        ).text
      : text;
  }
  /** `base` with every entry of `extra` it does not have. */
  function mergedPlan(base, extra) {
    if (!planned(extra)) return base;
    const plan = {
      ids: new Map(base?.ids ?? []),
      pins: new Map(base?.pins ?? []),
    };
    for (const [from, to] of extra.ids)
      if (!plan.ids.has(from)) plan.ids.set(from, to);
    for (const [reference, pin] of extra.pins)
      if (!plan.pins.has(reference)) plan.pins.set(reference, pin);
    return plan;
  }
  /**
   * DG-557: what publishing document `parentId` in place does with revision
   * `revisionId` of its own, locked chart (`chartInPlace`): `chosen`, with the
   * revision `r` and the chart's current publication.
   */
  async function ownInPlace(tx, chart, parentId, revisionId) {
    const r = await tx.revisions.get(revisionId),
      current = chart.publicationId
        ? await tx.publications.get(chart.publicationId)
        : null,
      published = current ? await tx.revisions.get(current.revisionId) : null;
    return {
      chosen: chartInPlace({ chart, parentId, r, published }),
      r,
      current,
    };
  }
  /**
   * DG-574: publishes revision `revisionId` of chart `chartId` in the
   * caller's transaction, with its parent `parentId`, which `actor` is
   * publishing in this same run. This is the only way an owned chart is
   * published. Exactly the revision the parent pins is published, never a
   * later save, as `actor`'s approval of a self-targeted proposal by that
   * revision's writer; nothing is appended to the chart, so its revisions
   * keep their authors. The proposal names the base its revision was written
   * against, and the publication goes on top of the chart's current one.
   *
   * Returns the publication the parent pins. A chart whose current
   * publication is that revision, or a later one (another approval of the
   * parent published it), keeps it: a chart never goes back. Null when the
   * chart cannot be published: in the Trash, not this parent's, not the
   * chart's own revision, or one that is not valid. `broken(reason, chart,
   * revisionId)` is asked before that null and may refuse (`refuseBroken`).
   */
  async function publishOwnedIn(
    tx,
    actor,
    state,
    run,
    {
      chartId,
      revisionId,
      parentId,
      handOver = null,
      broken = null,
      sentAs = null,
    },
  ) {
    return ownAllowance(state, async () => {
      await hold(tx, actor, state, run.look, [chartId]);
      const chart = await tx.documents.get(chartId);
      const { chosen, r, current } = await ownInPlace(
        tx,
        chart,
        parentId,
        revisionId,
      );
      if (run.look)
        return run.look.chart({
          chartId,
          r,
          reason: chosen.reason,
          stays: chosen.use === "current" ? current : null,
        });
      if (chosen.use === "current") return current;
      if (chosen.use === "none") {
        await broken?.(chosen.reason, chart, r.id);
        return null;
      }
      if (++run.count > MAX_TOGETHER) throw new StoreError("capacity-exceeded");
      const proposal = await tx.proposals.insert({
        targetDocumentId: chart.id,
        submittedDocumentId: chart.id,
        submittedRevisionId: r.id,
        // The database holds a proposal to its revision's own base.
        expectedPublicationId: r.reviewBasePublicationId ?? null,
        authorId: r.actorId,
        tenantId: c.settings.tenantId,
        submittedTitle: chart.title,
        submittedKind: chart.kind,
        submissionSummary: "",
        audit: commandAudit(actor, "publication.approve", run.requestId),
      });
      // DG-588: a table's answers and copies, before its publication reads them.
      await handOver?.(proposal.id);
      const initial = await structuralProposal(
        tx,
        actor,
        state,
        proposal.id,
        "publication.approve",
      );
      const ids = await lock(tx, actor, state, Object.keys(initial.documents));
      const f = await structuralProposal(
          tx,
          actor,
          state,
          proposal.id,
          "publication.approve",
        ),
        p = f.proposals[proposal.id];
      sameLocks(f, ids);
      requireDecision(
        authorizePublicationApprover({
          actor,
          proposalId: p.id,
          facts: f,
          now: state.now,
        }),
      );
      if (f.documents[chart.id].publicationId !== chart.publicationId)
        throw new StoreError("conflict");
      const { pub } = await publishDocumentProposal(tx, actor, state, {
        f,
        p,
        comment: "",
        requestId: run.requestId,
        changes: run.changes,
        profile: run.profile,
        switchCopies: false,
        run,
        withParent: true,
        sentAs,
      });
      return tx.publications.get(pub.id);
    });
  }
  /**
   * DG-574: the chart revisions (chart ID to revision ID) that
   * `sourceId` pinned when document `parentId` last published a change
   * proposed from it; empty when it never did.
   */
  async function receivedPins(tx, sourceId, parentId) {
    const last = await tx.proposals.lastReceived(sourceId, parentId);
    if (last === null) return new Map();
    return new Map(
      (await tx.revisions.get(last)).dependencies.map((pin) => [
        pin.documentId,
        pin.revisionId,
      ]),
    );
  }
  /**
   * DG-574: chart `chartId` of `sourceId` and its revision `revisionId`
   * (`{ chart, r, reason }`); `reason` says why that revision cannot be
   * published as a chart of another document, null when it can.
   */
  async function publishableOwned(tx, { chartId, revisionId, sourceId }) {
    const chart = await tx.documents.get(chartId),
      r = await tx.revisions.get(revisionId);
    return { chart, r, reason: chartFromSource({ chart, sourceId, r }).reason };
  }
  /** DG-574: chart revision `r` as the next one of another chart. */
  const deliveredRevision = (r, reviewBasePublicationId) => ({
    ...revisionFrom(
      r,
      Buffer.from(r.sourceBytes).toString("utf8"),
      "",
      { id: r.actorId },
      reviewBasePublicationId,
    ),
    pinsFromRevisionId: null,
  });
  /**
   * DG-574: creates chart `createdId` of document `parentId` with revision
   * `r` of `chart`, written by the same person, and publishes it. The caller
   * links `chart` to it. Returns the publication.
   */
  async function createOwned(
    tx,
    actor,
    state,
    run,
    { chart, r, createdId, parentId, handOver = null },
  ) {
    const parent = await tx.documents.get(parentId),
      created = await tx.documents.createWithRevision({
        id: createdId,
        folderId: parent.folderId,
        ownerId: parent.ownerId,
        title: chart.title,
        kind: chart.kind,
        visibility: "shared",
        parentDocumentId: parent.id,
        revision: deliveredRevision(r, null),
        audit: commandAudit(actor, "publication.approve", run.requestId),
      }),
      pub = await publishOwnedIn(tx, actor, state, run, {
        chartId: created.id,
        revisionId: created.headRevisionId,
        parentId,
        handOver,
        sentAs: { chartId: chart.id, revisionId: r.id },
      });
    if (!pub) throw new StoreError("unavailable");
    return pub;
  }
  /**
   * DG-574: plans chart `chartId` of `sourceId`, as its revision
   * `revisionId`, for the document an approval is about to create from
   * `sourceId`: `plan.own` holds the chart and the ID its copy gets, and
   * `plan.ids` names that copy for the text. False when it cannot be
   * published; `broken` is asked first, as in `publishOwnedIn`.
   */
  async function planOwned(
    tx,
    actor,
    state,
    plan,
    { chartId, revisionId, sourceId, broken = null, look = null },
  ) {
    if (plan.own.has(chartId)) return true;
    return ownAllowance(state, async () => {
      await hold(tx, actor, state, look, [chartId]);
      const { chart, r, reason } = await publishableOwned(tx, {
        chartId,
        revisionId,
        sourceId,
      });
      if (look) {
        if ((chart.publishedAs ?? null) !== null && reason === null)
          return false;
        if (look.chart({ chartId, copy: true, r, reason }) === null)
          return false;
      } else if (reason !== null) await broken?.(reason, chart, r.id);
      if (reason !== null || (chart.publishedAs ?? null) !== null) return false;
      const createdId = randomUUID();
      plan.own.set(chartId, { chart, r, createdId });
      plan.ids.set(chartId, createdId);
      return true;
    });
  }
  /**
   * DG-574: `planOwned` for the own charts a whiteboard places, each as it
   * was when folder proposal `p` was submitted (`publishPlacedOwned`).
   */
  async function planPlacedOwned(tx, actor, state, { text, p, look = null }) {
    const plan = emptyPlan(),
      sourceId = p.submittedDocumentId,
      placed = new Set(placementIndex(text).map((item) => item.asset));
    for (const chartId of await tx.documents.ownedChartIds(sourceId)) {
      if (!placed.has(chartId)) continue;
      const revisionId = await placedRevision(tx, chartId, p.id);
      if (revisionId !== null)
        await planOwned(tx, actor, state, plan, {
          chartId,
          revisionId,
          sourceId,
          broken: refuseBroken(tx, actor, state),
          look,
        });
    }
    return plan;
  }
  /**
   * DG-574: publishes revision `revisionId` of chart `chartId`, which belongs
   * to `sourceId` (a private copy of document `parentId`, or the original it
   * was published from), as a chart of `parentId`, which `actor` is
   * publishing in this same run. The chart of the copy stays with the copy.
   *
   * The first time, `parentId` gets a new chart with that content, and the
   * copy's chart is linked to it (`publishedAs`, written once). Later the
   * linked chart gets the content as its next revision, written by the same
   * person. It is left as it is when it shows that content already, or when
   * the copy's chart has not changed since it was last published this way
   * (`receivedRevisionId`): a proposal about something else never takes back
   * what another person did to the chart since. So is one the conversion
   * (DG-557) made from a chart the copy had not changed.
   *
   * Returns the publication `parentId` pins. Null when there is none: the
   * chart is not `sourceId`'s, the revision is not valid, or the linked chart
   * is gone. A linked chart that was moved to the library is pinned there; a
   * change to it is refused (`moved-since`), never written into the library.
   */
  async function deliverOwned(
    tx,
    actor,
    state,
    run,
    {
      chartId,
      revisionId,
      receivedRevisionId,
      sourceId,
      parentId,
      broken = null,
    },
  ) {
    return ownAllowance(state, async () => {
      await hold(tx, actor, state, run.look, [chartId, parentId]);
      const parent = await tx.documents.get(parentId),
        {
          chart,
          r,
          reason: unpublishable,
        } = await publishableOwned(tx, {
          chartId,
          revisionId,
          sourceId,
        });
      if (parent.deletedAt || parent.visibility !== "shared") return null;
      const looked = (answer) =>
        run.look.chart({
          chartId,
          documentId: parentId,
          copy: true,
          r,
          ...answer,
        });
      if (run.look && (unpublishable !== null || !chart.publishedAs))
        return looked({ reason: unpublishable });
      if (unpublishable !== null) {
        await broken?.(unpublishable, chart, r.id);
        return null;
      }
      if ((chart.publishedAs ?? null) === null) {
        // Not before: a look has no request, and it gets past here for a linked chart.
        const audit = commandAudit(actor, "publication.approve", run.requestId);
        const pub = await createOwned(tx, actor, state, run, {
          chart,
          r,
          createdId: randomUUID(),
          parentId,
        });
        await tx.documents.linkPublishedAs({
          id: chart.id,
          expectedVersion: chart.version,
          publishedAs: pub.documentId,
          audit,
        });
        return pub;
      }
      await hold(tx, actor, state, run.look, [chart.publishedAs]);
      const linked = await tx.documents.get(chart.publishedAs);
      const current = linked.publicationId
          ? await tx.publications.get(linked.publicationId)
          : null,
        { use, reason } = chartIntoLinked({
          linked,
          parentId,
          r,
          published: current
            ? await tx.revisions.get(current.revisionId)
            : null,
          received:
            receivedRevisionId === null
              ? null
              : await tx.revisions.get(receivedRevisionId),
          converted: (await tx.chartConversions?.chart(chart.id)) ?? null,
        });
      if (run.look)
        return looked({
          documentId: linked.id,
          into: linked.id,
          reason,
          stays: use === "current" ? current : null,
        });
      if (use === "current") return current;
      if (reason === "moved-since")
        throw Object.assign(new StoreError("owned-chart-refused"), {
          refusal: "moved-since",
        });
      if (use === "none") {
        await broken?.(reason, linked, linked.headRevisionId);
        return null;
      }
      const sentAs = { chartId, revisionId: r.id };
      if (!current)
        return firstOwned(tx, actor, state, run, {
          linked,
          r,
          parentId,
          sentAs,
        });
      return nextOwned(tx, actor, state, run, { linked, r, parentId, sentAs });
    });
  }
  /**
   * DG-574: gives the published chart `linked` of `parentId` chart revision
   * `r` as its next one, written by the same person, and publishes it. A
   * draft of the chart stays on top. Returns the publication.
   */
  async function nextOwned(
    tx,
    actor,
    state,
    run,
    { linked, r, parentId, handOver = null, sentAs = null },
  ) {
    const audit = commandAudit(actor, "publication.approve", run.requestId),
      draft = await draftAbove(tx, linked),
      appended = await tx.documents.append({
        documentId: linked.id,
        expectedHeadRevisionId: linked.headRevisionId,
        expectedVersion: linked.version,
        revision: deliveredRevision(r, linked.publicationId),
        audit,
      });
    await rowsFollow(tx, actor, state, linked, appended.headRevisionId);
    const pub = await publishOwnedIn(tx, actor, state, run, {
      chartId: linked.id,
      revisionId: appended.headRevisionId,
      parentId,
      handOver,
      sentAs,
    });
    if (!pub) throw new StoreError("unavailable");
    if (draft) await appendAgain(tx, actor, state, linked.id, draft, audit);
    return pub;
  }
  /**
   * DG-557: publishes chart revision `r` as chart `linked` of `parentId`,
   * which the conversion made and linked before either was published. When it
   * made both from the same text, `linked` is published as it was made, else
   * with `r`'s content as its next revision. Returns the publication.
   */
  async function firstOwned(
    tx,
    actor,
    state,
    run,
    { linked, r, parentId, sentAs = null },
  ) {
    const made = await tx.chartConversions?.chart(linked.id);
    if (
      !made ||
      (await tx.revisions.get(made.chartRevisionId)).contentHash !==
        r.contentHash
    )
      return nextOwned(tx, actor, state, run, { linked, r, parentId, sentAs });
    const pub = await publishOwnedIn(tx, actor, state, run, {
      chartId: linked.id,
      revisionId: made.chartRevisionId,
      parentId,
      sentAs,
    });
    if (!pub) throw new StoreError("unavailable");
    return pub;
  }
  /**
   * DG-588: the tables of `sourceId` go to Public with document `parentId`,
   * which `actor` published just now by approving request `proposalId`, in
   * this same transaction: everything in it or nothing.
   *
   * Published in place (`sourceId` is `parentId`), each of its tables is
   * published as it was sent, or as it stands when nothing was asked. Out of
   * a draft, the first time, `parentId` gets each table as a new one of its
   * own, with its rows or their copy, and the draft's is linked to it; later
   * that one gets the content as its next revision. A table whose draft is in
   * the Trash leaves Public (`gone`); one made in Public itself stays.
   *
   * DG-593: a chart (`mayOwnDocuments`) gives none: its own table, and one it reads, stay.
   */
  async function deliverTables(
    tx,
    actor,
    state,
    run,
    { sourceId, parentId, proposalId },
  ) {
    const publishing = tablePublishing();
    const parent = await tx.documents.get(parentId);
    if (!publishing || !mayOwnDocuments(parent.kind)) return;
    if ((await catalogPlace(tx, c, state, parent.folderId)) !== "public")
      return;
    const answers = await publicationAnswers(tx, proposalId),
      entries = answers?.tables ?? {},
      audit = commandAudit(actor, "publication.approve", run.requestId),
      handing = (entry, draft, publicId) =>
        entry && !entry.carries
          ? async (childId) =>
              noteNames(
                state,
                await publishing.handOver(tx, {
                  actor,
                  proposalId,
                  childId,
                  entry,
                  draft,
                  publicId,
                }),
              )
          : null;
    // DG-593: this is the last publication of the request, so its charts' copies go here too.
    const dropNow = () =>
      run.sent?.proposalId === proposalId
        ? dropSent(tx, run.sent)
        : publishing.drop(tx, proposalId);
    if (sourceId === parentId) {
      const own = await tx.documents.ownedTables(parentId);
      run.tables = new Set(own.map(({ id }) => id));
      for (const { id, headRevisionId } of own) {
        const entry = entries[id];
        await publishOwnedIn(tx, actor, state, run, {
          chartId: id,
          revisionId: entry?.revisionId ?? headRevisionId,
          parentId,
          handOver: handing(entry, { id }, id),
        });
      }
      if (answers) await dropNow();
      return;
    }
    if (!answers?.tables) return;
    // Every name a table that goes along has: its draft's and its own in Public.
    run.tables = new Set(answers.order);
    for (const id of answers.order) {
      const { publishedAs } = await tx.documents.get(id);
      if (publishedAs) run.tables.add(publishedAs);
    }
    const order = [],
      gone = [...answers.gone];
    await ownAllowance(state, async () => {
      for (const id of answers.order) {
        const entry = entries[id];
        await lock(tx, actor, state, [id, parentId]);
        const r = await tx.revisions.get(entry.revisionId),
          draft = await tx.documents.get(id);
        if (
          !ownedBy(draft, sourceId) ||
          r.documentId !== draft.id ||
          r.valid !== true ||
          storedPastBound(draft.kind, r)
        )
          throw new StoreError("conflict");
        // Put in the Trash since it was sent: it does not go to Public.
        if (draft.deletedAt !== null) {
          if (draft.publishedAs) gone.push(draft.publishedAs);
          continue;
        }
        if ((draft.publishedAs ?? null) === null) {
          if (
            (await tx.documents.ownedTables(parentId)).length >=
            MAX_WORKBOOK_TABLES
          )
            throw ownedChartRefused("full-of-tables");
          const createdId = randomUUID();
          run.tables.add(createdId);
          await createOwned(tx, actor, state, run, {
            chart: { ...draft, title: entry.title },
            r,
            createdId,
            parentId,
            handOver: handing(entry, draft, createdId),
          });
          const { version } = await tx.documents.get(id);
          await tx.documents.linkPublishedAs({
            id,
            expectedVersion: version,
            publishedAs: createdId,
            audit,
          });
          order.push(createdId);
          continue;
        }
        await lock(tx, actor, state, [draft.publishedAs]);
        let linked = await tx.documents.get(draft.publishedAs);
        // Its own workbook no longer holds it: it stands alone in the library.
        if (!ownedBy(linked, parentId)) throw new StoreError("conflict");
        if (linked.deletedAt !== null)
          linked = await underPolicyLock(() =>
            tx.documents.restoreDeleted({
              id: linked.id,
              expectedVersion: linked.version,
              audit,
            }),
          );
        order.push(linked.id);
        if (linked.title !== entry.title) {
          await tx.documents.rename({
            documentId: linked.id,
            title: entry.title,
            expectedVersion: linked.version,
            audit,
          });
          linked = await tx.documents.get(linked.id);
        }
        const same = await shownAsSent(tx, linked, r, entry);
        // DG-593: for another title alone the text Public shows is published
        // again only while it is the head's too. Under an unpublished text the
        // cells are of that text's types, and the history would say otherwise:
        // the new title then waits for the next text to be published.
        if (
          same.content &&
          (same.title ||
            (await tx.revisions.get(linked.headRevisionId)).contentHash !==
              r.contentHash)
        )
          continue;
        await tableKeysKept(
          tx,
          linked,
          Buffer.from(r.sourceBytes).toString("utf8"),
          entry.base,
        );
        await nextOwned(tx, actor, state, run, {
          linked,
          r,
          parentId,
          handOver: handing(entry, draft, linked.id),
        });
      }
      for (const id of gone) {
        await lock(tx, actor, state, [id, parentId]);
        const d = await tx.documents.get(id);
        if (d.deletedAt === null && ownedBy(d, parentId))
          await underPolicyLock(() =>
            tx.documents.softDelete({
              id,
              expectedVersion: d.version,
              audit,
              alone: true,
            }),
          );
      }
      const there = (await tx.documents.ownedTables(parentId)).map(
        ({ id }) => id,
      );
      if (there.length)
        await tx.documents.orderOwnedTables({
          parentId,
          ids: [...order, ...there.filter((id) => !order.includes(id))],
          audit,
        });
    });
    // The copies of a table that did not go after all.
    await dropNow();
  }
  /** A deletion or restore `movesTables` did not foresee is tried again. */
  async function underPolicyLock(work) {
    try {
      return await work();
    } catch (error) {
      if (error instanceof StoreError && error.code === "policy-lock-required")
        throw new StoreError("transaction-retry-required");
      throw error;
    }
  }
  /**
   * What approving `proposalId` does with tables, or null when nothing was
   * answered about any: `{ answers, documents, trashes }`. Read before its
   * transaction; the answers of a request never change.
   *
   * `documents` are the tables that go along, each as its draft and in Public,
   * and those that leave: locked together with the request's own (DG-593), so
   * all of these are held before any table's rows are. `trashes` (DG-588):
   * whether it puts a table of its workbook in the Trash or takes one out.
   * Such an approval holds the policy lock exclusively, as every deletion
   * does, and is tried again when that changed since.
   */
  async function movesTables(tx, proposalId) {
    const answers = await publicationAnswers(tx, proposalId);
    if (!answers) return null;
    const { tables = {}, order = [], gone = [] } = answers,
      documents = [];
    // One deleted for good is skipped here. The approval refuses a draft's, and
    // one that was to leave; a request made in Public goes on without it, as it
    // does without one in the Trash.
    const there = async (id) => {
      const d = await tx.documents.get(id).catch((error) => {
        if (error?.code !== "not-found") throw error;
        return null;
      });
      if (d) documents.push(id);
      return d;
    };
    let trashes = gone.length > 0;
    for (const id of new Set([...order, ...Object.keys(tables)])) {
      const draft = await there(id),
        linked = draft?.publishedAs ? await there(draft.publishedAs) : null;
      if (
        linked &&
        order.includes(id) &&
        (draft.deletedAt === null) !== (linked.deletedAt === null)
      )
        trashes = true;
    }
    for (const id of gone) await there(id);
    return { answers, documents, trashes };
  }
  /**
   * DG-574: for a folder publication (folder-publication-services.mjs), which
   * publishes `parentId` from `sourceId` in the same transaction: revision
   * `revisionId` of `sourceId`'s chart `chartId`, published as chart
   * `publicId` of `parentId`, created now with `title` (`create`) or given
   * that content. The caller links the two. Answers what the parent pins, as
   * `twinPublication` does; a chart that cannot be published is a `conflict`.
   */
  async function ownChartPublication(
    tx,
    actor,
    state,
    {
      chartId,
      revisionId,
      sourceId,
      publicId,
      parentId,
      create,
      title,
      requestId,
      changes,
      profile,
    },
  ) {
    return ownAllowance(state, async () => {
      const run = togetherRun({ requestId, changes, profile }),
        { chart, r, reason } = await publishableOwned(tx, {
          chartId,
          revisionId,
          sourceId,
        });
      if (reason !== null) throw new StoreError("conflict");
      let pub;
      if (create)
        pub = await createOwned(tx, actor, state, run, {
          chart: { ...chart, title },
          r,
          createdId: publicId,
          parentId,
        });
      else {
        const linked = await tx.documents.get(publicId);
        if (linked.deletedAt || !ownedBy(linked, parentId))
          throw new StoreError("conflict");
        const current = linked.publicationId
          ? await tx.publications.get(linked.publicationId)
          : null;
        if (current === null)
          pub = await firstOwned(tx, actor, state, run, {
            linked,
            r,
            parentId,
          });
        else
          pub =
            (await tx.revisions.get(current.revisionId)).contentHash ===
            r.contentHash
              ? current
              : await nextOwned(tx, actor, state, run, { linked, r, parentId });
      }
      return {
        publicDocumentId: pub.documentId,
        publicationId: pub.id,
        revisionDocumentId: pub.revisionDocumentId,
        revisionId: pub.revisionId,
        contentHash: (await tx.revisions.get(pub.revisionId)).contentHash,
      };
    });
  }
  /**
   * DG-574: the head of document row `d` when it is a draft, saved after `d`
   * was last published; else null. DG-557: a head the conversion wrote is a
   * draft only when what it was made from is one; a chart whose record is gone
   * (purged with the document it was written in, or not restored) counts as
   * one, because a draft must never be passed over in silence.
   */
  async function draftAbove(tx, d) {
    const head = await tx.revisions.get(d.headRevisionId),
      current = d.publicationId
        ? await tx.publications.get(d.publicationId)
        : null,
      since = (r) =>
        current === null ||
        (current.revisionId !== r.id &&
          Date.parse(r.createdAt) > Date.parse(current.createdAt));
    if (!since(head)) return null;
    const authored = (await tx.chartConversions?.authored([head.id]))?.get(
      head.id,
    );
    if (authored === undefined) return head;
    const made =
      authored === null
        ? (await tx.chartConversions.chart(d.id))?.changedFromPublication !==
          false
        : since(await tx.revisions.get(authored));
    return made ? head : null;
  }
  /**
   * DG-574: an approval that wrote the approved text into document
   * `documentId` puts its draft `r`, the head before, back on top: the same
   * content by the same person against the same base, so nobody's unfinished
   * work ends up below what was published.
   */
  async function appendAgain(tx, actor, state, documentId, r, audit) {
    const d = await tx.documents.get(documentId),
      text = Buffer.from(r.sourceBytes).toString("utf8"),
      { dependencies, overrideBases } = publicRevision(
        null,
        r,
        tx.overrideBases ? await tx.overrideBases.list(r.id) : [],
        emptyPlan(),
      );
    const { headRevisionId } = await tx.documents.append({
      documentId,
      expectedHeadRevisionId: d.headRevisionId,
      expectedVersion: d.version,
      revision: {
        ...revisionFrom(
          r,
          text,
          r.summary,
          { id: r.actorId },
          r.reviewBasePublicationId ?? null,
        ),
        dependencies,
        overrideBases,
        // Its own things, which the approved text may not have.
        ...(assetKind(d.kind)?.format === "whiteboard"
          ? { returnedWhiteboardIds: [...declaredIds(text)] }
          : {}),
      },
      audit,
    });
    await fileRevisionMedia(tx, actor, state, {
      kind: d.kind,
      documentId,
      revisionId: headRevisionId,
      source: r,
    });
    // Not published, so nothing asks later.
    await rowsFollow(tx, actor, state, d, headRevisionId, {
      publishes: false,
    });
  }
  /**
   * DG-593: the cells of table `d` follow the text an approval just wrote
   * over its head: `d` is its document as it was before, `headRevisionId` the
   * new head. Every place where an approval writes a table's text ends here,
   * in the same transaction: with the cells left behind, a person's id would
   * stand in a column that is text by then. The approval is the authority
   * (`applyDefinition` in table-row-services.mjs, `approval`). `publishes`:
   * this approval publishes that text next, and the table's fixed copy, which
   * may be a new one, is asked about there (`published` in table-publishing.mjs).
   */
  async function rowsFollow(
    tx,
    actor,
    state,
    d,
    headRevisionId,
    { publishes = true } = {},
  ) {
    if (
      assetKind(d.kind)?.format !== "table" ||
      typeof config.applyTableDefinition !== "function"
    )
      return;
    const text = async (id) =>
      Buffer.from((await tx.revisions.get(id)).sourceBytes).toString("utf8");
    const applied = await config.applyTableDefinition(tx, {
      actor,
      documentId: d.id,
      before: await text(d.headRevisionId),
      yaml: await text(headRevisionId),
      approval: true,
      publishes,
    });
    // DG-593: what the approval answers; `state` is one attempt's own.
    noteNames(state, applied);
  }
  /**
   * The revision of a chart a whiteboard places that proposal `proposalId`
   * takes, or null. Without a proposal (a look at one made now) its head.
   */
  const placedRevision = async (tx, chartId, proposalId) =>
    proposalId === null
      ? wantedChartRevision({
          atHead: true,
          headRevisionId: (await tx.documents.get(chartId)).headRevisionId,
        })
      : wantedChartRevision({
          board: true,
          atProposal: await tx.revisions.atProposal(chartId, proposalId),
        });
  /** The revision readers see of chart `chartId` now, or null. */
  async function publicRevisionId(tx, chartId) {
    const { publicationId } = await tx.documents.get(chartId);
    return publicationId
      ? (await tx.publications.get(publicationId)).revisionId
      : null;
  }
  /**
   * DG-557: refuses a board's approval for a chart it shows that is broken
   * (`brokenChart`), and does nothing for any other reason. The chart's title
   * and what is wrong with it go only to an `actor` who may read that
   * revision. In a folder publication it is the plain conflict a batch
   * records, as `refuseTables`.
   */
  const refuseBroken =
    (tx, actor, state, run = null) =>
    async (reason, chart, revisionId) => {
      const wrong = brokenChart(reason);
      if (wrong === null) return;
      if (run?.withFolder) throw new StoreError("conflict");
      const readable = await firstReadablePin([chart], () =>
        authorized(tx, actor, state, "history.read", {
          kind: "document",
          id: chart.id,
          revisionId,
        }),
      );
      throw ownedChartRefused(
        (chart.parentDocumentId ?? null) === null
          ? "board-library-chart"
          : "board-chart",
        readable ? { title: chart.title, reason: wrong } : {},
      );
    };
  /**
   * DG-574: a whiteboard shows what it places as it is now and pins no
   * revision, so publishing the board publishes each of its own charts that
   * the proposed text places, as the chart was when `p` was submitted (what
   * its author saw). A chart of the copy or original `p` comes from becomes a
   * chart of the board (`deliverOwned`), and the returned plan's `ids` name
   * it for the text.
   *
   * DG-557: a chart the proposed text shows that is in the Trash, has errors
   * or is past its bound refuses the approval (`refuseBroken`); any other that
   * is not published shows readers what an unpublished placement does.
   *
   * `named` (a folder publication, which published the charts it names
   * before): the revision of each of those, by the board's chart ID. Its
   * proposal is made in that same transaction, after a chart's own draft was
   * put back on top (`nextOwned`), so "as the chart was then" is that draft,
   * which nobody reviewed. A chart it does not name stays as it is public.
   */
  async function publishPlacedOwned(
    tx,
    actor,
    state,
    run,
    { text, p, named = null },
  ) {
    const plan = emptyPlan(),
      parentId = p.targetDocumentId,
      sourceId = p.submittedDocumentId,
      placed = new Set(placementIndex(text).map((item) => item.asset)),
      broken = refuseBroken(tx, actor, state, run),
      ownPlaced = async (id) =>
        (await tx.documents.ownedChartIds(id)).filter((chartId) =>
          placed.has(chartId),
        );
    for (const chartId of await ownPlaced(parentId)) {
      const revisionId =
        named === null
          ? await placedRevision(tx, chartId, p.id)
          : (named.get(chartId) ?? (await publicRevisionId(tx, chartId)));
      if (revisionId !== null)
        await publishOwnedIn(tx, actor, state, run, {
          chartId,
          revisionId,
          parentId,
          broken,
        });
    }
    if (sourceId === parentId) return plan;
    const charts = await ownPlaced(sourceId),
      last = charts.length
        ? await tx.proposals.lastDelivery(sourceId, parentId)
        : null;
    for (const chartId of charts) {
      const revisionId = await placedRevision(tx, chartId, p.id);
      if (revisionId === null) continue;
      const pub = await deliverOwned(tx, actor, state, run, {
        chartId,
        revisionId,
        receivedRevisionId:
          last === null ? null : await placedRevision(tx, chartId, last),
        sourceId,
        parentId,
        broken,
      });
      if (pub) plan.ids.set(chartId, pub.documentId);
    }
    return plan;
  }
  /**
   * DG-315: publishes the head of document `documentId` in the caller's
   * transaction, as `actor`'s approval of a self-targeted proposal by the
   * head's writer (the
   * checks of `publishPublicHead`, its pins resolved by `draftPlan` first).
   * Returns the publication.
   */
  async function publishHeadIn(tx, actor, state, run, documentId) {
    if (!oneMore(run)) return null;
    return ownAllowance(state, async () => {
      await lockWithCharts(
        tx,
        boardIds([await tx.documents.get(documentId)]),
        [documentId],
        (ids) => hold(tx, actor, state, run.look, ids),
      );
      const d = await tx.documents.get(documentId);
      const head = await tx.revisions.get(d.headRevisionId);
      // DG-443: a head past its kind's YAML bound is refused (422, the bound's
      // diagnostic) before its proposal row or any parse of its text.
      const past = storedPastBound(d.kind, head);
      if (past) {
        // `publishableHead` left it out already; one saved since goes as little.
        if (run.look) return null;
        throw yamlLimitError(past);
      }
      const parts = {
        kind: d.kind,
        selfIds: [d.id],
        folderId: d.folderId,
        authorId: head.actorId,
        parentId: d.id,
        ownHeads: true,
      };
      if (run.look) return lookAlong(tx, actor, state, run, d, head, parts);
      const proposal = await tx.proposals.insert({
        targetDocumentId: d.id,
        submittedDocumentId: d.id,
        submittedRevisionId: d.headRevisionId,
        expectedPublicationId: d.publicationId,
        // The head's writer proposes it (the database's proposal display
        // check): a manager of the folder publishes another person's draft
        // as that person's suggestion they approve.
        authorId: head.actorId,
        tenantId: c.settings.tenantId,
        submittedTitle: d.title,
        submittedKind: d.kind,
        submissionSummary: "",
        audit: commandAudit(actor, "publication.approve", run.requestId),
      });
      const initial = await structuralProposal(
        tx,
        actor,
        state,
        proposal.id,
        "publication.approve",
      );
      const ids = await lockPublished(tx, actor, state, initial.documents);
      const f = await structuralProposal(
          tx,
          actor,
          state,
          proposal.id,
          "publication.approve",
        ),
        p = f.proposals[proposal.id],
        target = f.documents[d.id];
      sameLocks(f, ids);
      requireDecision(
        authorizePublicationApprover({
          actor,
          proposalId: p.id,
          facts: f,
          now: state.now,
        }),
      );
      // A save or publication landed between the read above and the locks.
      if (
        target.headRevisionId !== p.submittedRevisionId ||
        target.publicationId !== p.expectedPublicationId
      )
        throw new StoreError("conflict");
      // DG-593: a save in Public publishes through here too. Such a save
      // still succeeds and stays a draft: its publication is refused, which
      // is only logged, until the document is approved with a request.
      await refuseTables(
        tx,
        actor,
        state,
        run,
        {
          id: target.id,
          kind: target.kind,
          revision: f.revisions[p.submittedRevisionId],
        },
        { parentId: target.id, ownHeads: true, proposalId: p.id },
      );
      const text = f.revisions[p.submittedRevisionId].yaml;
      await freeProjectSlug(tx, { kind: target.kind, text, except: target.id });
      await freeCatalogBinding(tx, c, actor, state, {
        kind: target.kind,
        text,
        except: [target.id],
      });
      run.active.add(target.id);
      run.heads.add(target.id);
      const drafts = await draftPlan(tx, actor, state, run, {
        revision: f.revisions[p.submittedRevisionId],
        ...parts,
      });
      const publishedText = await plannedText(text, drafts);
      // GitHub #25: what names back a head this run is publishing waits for it.
      const waitsOn = new Set([
        ...drafts.waitsOn,
        ...(await productDefaultsPublished(tx, c, actor, state, {
          kind: target.kind,
          text: publishedText,
          folderId: target.folderId,
          pending: pendingHeads(run, target.id),
        })),
      ]);
      const { pub } = await publishDocumentProposal(tx, actor, state, {
        f,
        p,
        comment: "",
        requestId: run.requestId,
        changes: run.changes,
        profile: run.profile,
        switchCopies: false,
        run,
        drafts,
        waitsOn,
      });
      run.active.delete(target.id);
      for (const head of waitsOn) {
        const list = run.waiting.get(head) ?? new Set();
        list.add(target.id);
        run.waiting.set(head, list);
      }
      const waiting = run.waiting.get(target.id) ?? new Set();
      run.waiting.delete(target.id);
      for (const id of waiting) await resealIn(tx, actor, state, run, id);
      // DG-262: a publication of a project's releases document tells the
      // project's members and followers, as an approval does.
      run.notify(
        await releaseNote(tx, {
          actorId: actor.id,
          document: target,
          text: publishedText,
          publicationId: pub.id,
        }),
      );
      return tx.publications.get(pub.id);
    });
  }
  /**
   * GitHub #25: publishes again, in the caller's transaction, the published
   * head of document `documentId` that this run published while a document
   * it names was still being published (`togetherRun`): a new revision with
   * the same text whose pins `draftPlan` now resolves, published as the
   * server publication of that same decision (`publishServerRevision`'s
   * path). Nothing when no pin resolves now or the head moved.
   */
  async function resealIn(tx, actor, state, run, documentId) {
    if (++run.resealed > MAX_TOGETHER)
      throw new StoreError("capacity-exceeded");
    return ownAllowance(state, async () => {
      await lock(tx, actor, state, [documentId]);
      const d = await tx.documents.get(documentId);
      if (!d || d.deletedAt || !d.publicationId) return;
      const current = await tx.publications.get(d.publicationId);
      if (current.revisionId !== d.headRevisionId) return;
      const r = await tx.revisions.get(current.revisionId);
      const plan = await draftPlan(tx, actor, state, run, {
        revision: r,
        kind: d.kind,
        selfIds: [d.id],
        folderId: d.folderId,
        authorId: r.actorId,
        parentId: d.id,
      });
      for (const head of plan.waitsOn) {
        const list = run.waiting.get(head) ?? new Set();
        list.add(d.id);
        run.waiting.set(head, list);
      }
      if (!planned(plan)) return;
      await republishIn(tx, actor, state, run, { d, r, plan });
    });
  }
  /**
   * The document row of `d` after appending its head `r` again with the pins
   * and `ws/` references `plan` changes, written by `actor` against
   * publication `basePublicationId`; the text is otherwise unchanged.
   */
  async function appendPlanned(
    tx,
    actor,
    state,
    { d, r, plan, summary, basePublicationId, audit },
  ) {
    const engine = plan.ids.size ? await contentEngine() : null,
      next = publicRevision(
        engine,
        r,
        tx.overrideBases ? await tx.overrideBases.list(r.id) : [],
        plan,
      ),
      // DG-434: its headings' ids, as the Public document names them;
      // DG-437: the head's bytes with nothing else changed.
      written = checkedUpdate(engine, d.kind, r, next, d.id, plan.ids);
    const head = await tx.documents.append({
      documentId: d.id,
      expectedHeadRevisionId: d.headRevisionId,
      expectedVersion: d.version,
      revision: {
        ...revisionFrom(
          r,
          Buffer.from(written.sourceBytes).toString("utf8"),
          summary,
          actor,
          basePublicationId,
        ),
        diagnostics: written.diagnostics,
        dependencies: next.dependencies,
        overrideBases: next.overrideBases,
        pinsRefIds: next.pinsRefIds,
      },
      audit,
    });
    await fileRevisionMedia(tx, actor, state, {
      kind: d.kind,
      documentId: d.id,
      revisionId: head.headRevisionId,
      source: r,
    });
    return head;
  }
  /**
   * Publishes the published head `r` of document `d` again with the pins of
   * `plan`: one appended revision and its server publication.
   */
  async function republishIn(tx, actor, state, run, { d, r, plan }) {
    const details = { from: "publish-together", documentId: d.id },
      audit = {
        ...commandAudit(actor, "publication.approve", run.requestId),
        details,
      };
    const head = await appendPlanned(tx, actor, state, {
      d,
      r,
      plan,
      summary: "",
      basePublicationId: d.publicationId,
      audit,
    });
    const proposal = await tx.proposals.insert({
      targetDocumentId: d.id,
      submittedDocumentId: d.id,
      submittedRevisionId: head.headRevisionId,
      expectedPublicationId: d.publicationId,
      authorId: actor.id,
      tenantId: c.settings.tenantId,
      submittedTitle: d.title,
      submittedKind: d.kind,
      submissionSummary: "",
      audit,
      // DG-437 (migration 098): the revision published again, which the
      // database compares the new one's bytes with.
      resealedRevisionId: r.id,
    });
    const f = await c.load(tx, actor, state, "publication.approve", {
      kind: "proposal",
      id: proposal.id,
    });
    await publishDocumentProposal(tx, actor, state, {
      f,
      p: f.proposals[proposal.id],
      comment: "",
      requestId: run.requestId,
      changes: run.changes,
      profile: run.profile,
      switchCopies: false,
      server: details,
    });
  }
  /**
   * DG-574: whether revision `revisionId` of document `d` is in an open
   * proposal as the head `repinOwned` appended for it (the same text).
   */
  async function proposedRepinned(tx, d, revisionId) {
    if (!mayOwnCharts(d.kind) || d.headRevisionId === revisionId) return false;
    const r = await tx.revisions.get(revisionId),
      head = await tx.revisions.get(d.headRevisionId);
    return (
      head.contentHash === r.contentHash &&
      head.actorId === r.actorId &&
      (await tx.folderPublications.revisionProposed(d.id, head.id))
    );
  }
  /**
   * DG-574: before its author proposes revision `revisionId`, the head of
   * document `documentId`, the document takes the last saved state of its
   * own charts: what the author sees, and what a reviewer is asked about.
   * Appends the same text with those pins and returns the new head's ID;
   * returns `revisionId` when every pin is current, for an older revision, and
   * for an author who may no longer write the document.
   */
  async function repinOwned(
    tx,
    actor,
    state,
    { documentId, revisionId, requestId },
  ) {
    const d = await tx.documents.get(documentId);
    if (
      d.headRevisionId !== revisionId ||
      !mayOwnCharts(d.kind) ||
      assetKind(d.kind)?.references !== "follow"
    )
      return revisionId;
    const r = await tx.revisions.get(revisionId),
      plan = emptyPlan();
    for (const pin of r.dependencies ?? []) {
      const chart = await documentRow(tx, pin.documentId);
      if (
        !ownedBy(chart, d.id) ||
        chart.deletedAt ||
        chart.headRevisionId === pin.revisionId
      )
        continue;
      const head = await tx.revisions.get(chart.headRevisionId);
      if (head.valid !== true || storedPastBound(chart.kind, head)) continue;
      plan.pins.set(pin.reference, {
        reference: pin.reference,
        kind: pin.kind,
        documentId: chart.id,
        revisionId: head.id,
        contentHash: head.contentHash,
        authority: { type: "direct" },
      });
    }
    if (!planned(plan)) return revisionId;
    try {
      await authorized(tx, actor, state, "document.write", {
        kind: "document",
        id: d.id,
      });
    } catch (e) {
      if (
        e instanceof StoreError &&
        ["not-found", "forbidden"].includes(e.code)
      )
        return revisionId;
      throw e;
    }
    const { headRevisionId } = await appendPlanned(tx, actor, state, {
      d,
      r,
      plan,
      summary: r.summary,
      basePublicationId: r.reviewBasePublicationId ?? null,
      audit: commandAudit(actor, "document.write", requestId),
    });
    return headRevisionId;
  }
  /**
   * DG-181 (owner decision 4): appends to the target the submitted
   * revision with its `ws/` references switched by `plan`, written by the
   * proposal's author against the expected publication, and files into the
   * target's Media the pictures it links that are not there yet. Returns
   * the appended document row (its head is the new revision).
   */
  async function appendSwitched(tx, actor, state, f, p, target, plan, audit) {
    const r = f.revisions[p.submittedRevisionId],
      engine = plan.ids.size ? await referenceEngine(target.kind) : null,
      next = publicRevision(
        engine,
        r,
        tx.overrideBases ? await tx.overrideBases.list(r.id) : [],
        plan,
      ),
      // DG-434: its headings' ids, as the Public document names them;
      // DG-437: the submitted bytes with nothing else changed.
      published = checkedUpdate(
        engine,
        target.kind,
        r,
        next,
        target.id,
        plan.ids,
      );
    const head = await tx.documents.append({
      documentId: target.id,
      expectedHeadRevisionId: target.headRevisionId,
      expectedVersion: target.version,
      revision: {
        sourceBytes: published.sourceBytes,
        actorId: p.authorId,
        schemaVersion: r.schemaVersion,
        rendererVersion: r.rendererVersion,
        summary: "",
        valid: r.valid,
        diagnostics: published.diagnostics,
        reviewBasePublicationId: p.expectedPublicationId,
        dependencies: next.dependencies,
        overrideBases: next.overrideBases,
        manifest: r.manifest.version === 2 ? r.manifest : undefined,
        assetIds: r.assetIds,
        // DG-165: the blocks the submitted revision pins.
        pinsFromRevisionId: r.id,
        pinsRefIds: next.pinsRefIds,
      },
      audit,
    });
    await fileRevisionMedia(tx, actor, state, {
      kind: target.kind,
      documentId: target.id,
      revisionId: head.headRevisionId,
      source: r,
      sourceDocumentId: p.submittedDocumentId,
    });
    await rowsFollow(tx, actor, state, target, head.headRevisionId);
    return head;
  }
  /**
   * Files into the media of revision `revisionId` of document `documentId`
   * the pictures its source revision `source` (of `sourceDocumentId`) uses
   * that it does not file yet, under the source's names.
   */
  async function fileRevisionMedia(
    tx,
    actor,
    state,
    { kind, documentId, revisionId, source, sourceDocumentId = documentId },
  ) {
    if (!assetKind(kind)?.ownedMedia || !source.assetIds.length) return;
    const filed = new Set(
      (await tx.documentMedia.items(documentId, revisionId)).map(
        (item) => item.assetId,
      ),
    );
    const missing = source.assetIds.filter((id) => !filed.has(id));
    if (!missing.length) return;
    const named = await sourceMediaNames(tx, c, actor, state, {
      documentId: sourceDocumentId,
      revisionId: source.id,
    });
    await fileIntoMedia(tx, {
      documentId,
      revisionId,
      pictures: missing.map((assetId) => ({
        assetId,
        name: named.get(assetId) ?? null,
      })),
      createdBy: actor.id,
      createdAt: new Date(state.now).toISOString(),
    });
  }
  /**
   * Publishes the approved document proposal `p` (its target a document)
   * over its locked facts `f`, after the caller checked authority, status,
   * If-Match and staleness: the approval policy, the retained renderer,
   * the catalog slot, then the decision, the publication, the target's
   * pointer, the part notification and the catalog projection, all in
   * `tx`. Returns `{q, pub}`: the decided proposal and the publication.
   *
   * DG-181 (owner decision 4): when the submitted revision pins documents
   * a folder publication copied to Public, the approval publishes instead a
   * revision of the target it appends (`appendSwitched`), whose references
   * name those copies, and proves the audience on that revision.
   *
   * The folder publication services publish each item through this same
   * core over an internal self-targeted proposal, with `switchCopies`
   * false: they wrote the item's Public revision themselves. `withFolder`
   * (theirs alone) refuses a part without its table as they record it.
   * `charts` (theirs too) names the revisions of a board's charts they
   * published before it (`publishPlacedOwned` `named`).
   *
   * DG-574: `withParent` (`publishOwnedIn` alone) publishes an owned chart
   * together with its parent.
   *
   * DG-547: `packaged` publishes a theme package's member: `{ version, details, fanOut }`,
   * `version` the package version it belongs to (design-resolution.mjs `packageVersion`; null for
   * a server release, whose package version follows), `details` for its audit rows, `fanOut`
   * collects its publication when its followers are told later, with the whole package.
   */
  async function publishDocumentProposal(
    tx,
    actor,
    state,
    {
      f,
      p,
      comment,
      requestId,
      changes,
      profile,
      switchCopies = true,
      server = null,
      merged = null,
      run = null,
      drafts = null,
      waitsOn = null,
      withParent = false,
      packaged = null,
      packageInPlace = false,
      brandRoot = null,
      withFolder = false,
      charts = null,
      sentAs = null,
    },
  ) {
    const target = f.documents[p.targetDocumentId];
    // DG-547: a packaged design is published with its package (`packaged`), or by the release
    // itself; every other way to publish one alone ends here.
    if (
      packaged === null &&
      PACKAGE_MEMBER_KINDS.includes(target.kind) &&
      (await packageOf(tx, target.id))
    )
      throw Object.assign(new StoreError("conflict"), {
        rule: PACKAGE_MEMBER_RULE,
      });
    // DG-533 invariant 2: a whiteboard's approval never publishes an ID the target's chain
    // retired, before anything is written. A proposal is not stale (a whiteboard never merges,
    // K10), but a copy's text may still carry an ID the target deleted after the copy was
    // made (its save rebased onto the current publication). Refused with a save's code and
    // words; a stale proposal's merge (`merged`) was saved to the target and checked there.
    // The target's own revision is already in its chain: publishing it reuses nothing.
    if (
      merged === null &&
      p.submittedDocumentId !== target.id &&
      assetKind(target.kind)?.format === "whiteboard"
    )
      await tx.revisions.refuseRetiredWhiteboardIds(
        target.headRevisionId,
        f.revisions[p.submittedRevisionId].yaml,
      );
    const placed =
      server === null && assetKind(target.kind)?.format === "whiteboard"
        ? await publishPlacedOwned(
            tx,
            actor,
            state,
            run ??
              togetherRun({
                requestId,
                changes,
                profile,
                active: [target.id, p.submittedDocumentId],
                withFolder,
              }),
            {
              text: f.revisions[p.submittedRevisionId].yaml,
              p,
              named: charts,
            },
          )
        : null;
    const audit = {
        ...commandAudit(actor, "publication.approve", requestId),
        ...((server ?? packaged?.details)
          ? { details: server ?? packaged.details }
          : {}),
      },
      switched = switchCopies ? await publicCopySwitch(tx, f, p) : null,
      // Owner decision 2026-11-05 (DG-315): what sits in Public is what
      // readers see, so a change approved from another document (a private
      // copy, or the Personal original of a Public copy) is written into the
      // Public document itself. Publishing the other document's revision
      // alone would leave the Public head old, and the next owner save or
      // the one-time catch-up would publish the old content again.
      base =
        switched ??
        (merged !== null ||
        // DG-610: a redrawn text is never the submitted revision itself.
        p.redrawDesign ||
        (switchCopies &&
          server === null &&
          p.submittedDocumentId !== target.id &&
          target.visibility === "shared" &&
          (await catalogPlace(tx, c, state, target.folderId)) === "public")
          ? emptyPlan()
          : null),
      // DG-315: a stale proposal's approval merged it with the current
      // publication and appended the merged text to the target already
      // (`merged`: that head); it publishes that revision on top of the
      // current publication instead of the proposal's own base.
      // DG-574: so does a chart published with its parent, whose revision may
      // have been saved before the chart's current publication was made.
      previousPublicationId =
        merged === null && !withParent
          ? p.expectedPublicationId
          : target.publicationId,
      // DG-315 (owner decision 2026-11-05): the parts the document pins as
      // drafts are published with it (`draftPlan`), and it pins them so.
      own =
        server === null && merged === null
          ? (drafts ??
            (await draftPlan(
              tx,
              actor,
              state,
              run ??
                togetherRun({
                  requestId,
                  changes,
                  profile,
                  active: [target.id, p.submittedDocumentId],
                  withFolder,
                }),
              {
                revision: f.revisions[p.submittedRevisionId],
                kind: target.kind,
                selfIds: [target.id, p.submittedDocumentId],
                folderId: target.folderId,
                authorId: p.authorId,
                taken: switched?.pins ?? null,
                parentId: target.id,
                sourceId: p.submittedDocumentId,
              },
            )))
          : null,
      plan = [own, placed].reduce(
        (sum, extra) => (planned(extra) ? mergedPlan(sum, extra) : sum),
        base,
      ),
      // DG-574: outside Public the approved text goes into the document only
      // for what its references become; a draft there stays the head.
      draft =
        (base === null || p.redrawDesign) &&
        plan !== null &&
        target.headRevisionId !== p.submittedRevisionId &&
        (await catalogPlace(tx, c, state, target.folderId)) !== "public"
          ? await draftAbove(tx, target)
          : null;
    // DG-319: a change approved from the Personal original of a Public copy
    // brings the original's tags along (a private copy's never do: its tags
    // are its author's own).
    const original = f.documents[p.submittedDocumentId];
    if (
      tx.tags &&
      server === null &&
      switchCopies &&
      original &&
      original.id !== target.id &&
      original.publishedAs === target.id
    )
      await tx.tags.copyDocumentTags(original.id, target.id);
    let published = {
        documentId: p.submittedDocumentId,
        revisionId: p.submittedRevisionId,
      },
      publishedText = f.revisions[p.submittedRevisionId]?.yaml,
      targetVersion = target.version;
    // DG-258: a server write (`publishServerRevision`) follows a decision
    // already made on another document, so this file's own policy is not
    // asked again.
    if (plan === null) {
      if (server === null)
        await approvalPolicy(tx, actor, state, f, p, null, waitsOn, {
          ...(withParent ? { withParent: true } : {}),
          // DG-611: a member a folder design system publishes in place is approved under
          // `folderSystemMember`, as the caller's `authorizePublicationApprover` decided.
          ...(packageInPlace ? { packageInPlace: true } : {}),
        });
    } else {
      // The approver's authority over the proposal was decided by the
      // caller (`authorizePublicationApprover`); the audience is proven on
      // the revision that is published, as for any approval.
      const head =
        merged ??
        (await appendSwitched(tx, actor, state, f, p, target, plan, audit));
      published = { documentId: target.id, revisionId: head.headRevisionId };
      targetVersion = head.version;
      // The facts for the audience proof of the head this approval just
      // wrote, loaded without deciding the approver's own read of it: the
      // approver was decided above, and the target's owner approves while
      // reading Public only as a reader of published revisions (owner report
      // 2026-11-06: the publisher owns the Public copy and approves its
      // updates). The proof itself is actor-independent.
      const g = await c.load(tx, actor, state, "document.read", {
        kind: "document",
        id: target.id,
        revisionId: published.revisionId,
      });
      publishedText = g.revisions[published.revisionId]?.yaml;
      const proof = provePublicationAudience({
        targetDocumentId: target.id,
        revisionId: published.revisionId,
        facts: g,
      });
      if (!proof.allowed && proof.code === "audience-unproven") {
        const draft = unpublishedDraft(g, published.revisionId, actor, state);
        if (draft)
          throw Object.assign(new StoreError("dependency-unpublished"), {
            reference: draft.reference,
          });
      }
      requireDecision(proof);
      const followed = await unpublishedReference(
        tx,
        actor,
        state,
        g,
        p,
        published.revisionId,
        null,
        waitsOn,
      );
      if (followed)
        throw Object.assign(new StoreError("dependency-unpublished"), followed);
    }
    // DG-610: over the text that is published, a merged or rewritten one included. A refusal
    // rolls back the revision written above with the whole publication.
    await requireBrand(tx, actor, state, {
      documentId: target.id,
      kind: target.kind,
      text: publishedText,
      folderId: target.folderId,
      root: brandRoot,
      offer: p.submittedDocumentId !== target.id,
    });
    preparation.assertRetainedCompatible(f, p.id, profile);
    // DG-222-D: a brand template's version rules against its current publication
    // (DG-321 D2: on effective manifests, as theme and document design approvals).
    if (target.kind === "story-template")
      await checkTemplateApproval(tx, {
        documentId: target.id,
        text: f.revisions[p.submittedRevisionId].yaml,
        effective: (manifest) =>
          effectivePair(tx, {
            kind: "story-template",
            documentId: target.id,
            manifest,
            readable: publicationReader(c, tx, actor, state),
            tenantId: c.settings.tenantId,
            packageVersion: packaged?.version ?? null,
          }),
      });
    if (target.kind === "theme" || target.kind === "document-design")
      await checkDesignApproval(tx, {
        kind: target.kind,
        documentId: target.id,
        text: f.revisions[p.submittedRevisionId].yaml,
        readable: publicationReader(c, tx, actor, state),
        tenantId: c.settings.tenantId,
        packageVersion: packaged?.version ?? null,
      });
    // DG-224 (D11): a story's slide-body embeds are published.
    if (target.kind === "story")
      await checkStoryApproval(tx, actor, state, {
        documentId: target.id,
        // DG-574: as the references it is published with name their targets.
        text: await plannedText(
          f.revisions[p.submittedRevisionId].yaml,
          merged === null ? plan : null,
        ),
        revision: f.revisions[p.submittedRevisionId],
      });
    // DG-294 (S22): a republished story keeps the section interfaces its
    // consumers rely on (story-consumers.mjs).
    if (target.kind === "story")
      await checkSectionCompatibility(tx, c, actor, state, {
        documentId: target.id,
        previousPublicationId: target.publicationId,
        revisionId: published.revisionId,
      });
    // DG-129, DG-299: a catalog entry in the Catalog area holds its slot
    // (the projection below rewrites it); one anywhere else claims none.
    if (
      target.kind === "catalog-entry" &&
      (await catalogPlace(tx, c, state, target.folderId)) === "catalog" &&
      (await tx.catalogs.holder(target.catalogSource)) !== target.id
    )
      throw new StoreError("unavailable");
    const number = await tx.publications.nextNumber({
      documentId: target.id,
    });
    const q = await tx.proposals.decide({
      id: p.id,
      expectedVersion: p.version,
      decision: "approve",
      actorId: actor.id,
      decisionAt: state.now,
      comment,
      ...(plan === null ? {} : { approvedRevisionId: published.revisionId }),
      audit,
    });
    // DG-593: the chart version the request took its rows for. A merge is another one.
    const from =
      sentAs ??
      (merged === null
        ? {
            chartId: p.submittedDocumentId,
            revisionId: p.submittedRevisionId,
          }
        : { chartId: target.id, revisionId: published.revisionId });
    await bringRows(tx, run, {
      kind: target.kind,
      text: publishedText,
      from,
      to: target.id,
      toProposalId: p.id,
    });
    const pub = await insertPublication(
      tx,
      target.kind,
      {
        tenantId: c.settings.tenantId,
        documentId: target.id,
        number,
        revisionDocumentId: published.documentId,
        revisionId: published.revisionId,
        proposalId: p.id,
        authorId: p.authorId,
        approverId: actor.id,
        rendererVersion:
          merged?.rendererVersion ??
          f.revisions[p.submittedRevisionId].rendererVersion,
        boundedReturn: true,
        audit,
      },
      p.displayMetadata?.title ?? target.title,
      mayNameChart(tx, actor, state, run, p, from),
    );
    await tx.documents.advancePublication({
      documentId: target.id,
      expectedVersion: targetVersion,
      expectedPublicationId: previousPublicationId,
      publicationId: pub.id,
      audit,
    });
    await recordPartPublished(tx, {
      partId: target.id,
      publicationId: pub.id,
      approverId: actor.id,
      authorId: p.authorId,
      previousPublicationId: previousPublicationId ?? null,
      content: overrideContent(),
      // DG-574: the parent is being published with it, so its owner is told
      // nothing about its own chart.
      parentId: withParent ? target.parentDocumentId : null,
      notices,
    });
    await templateRecords(
      tx,
      actor,
      state,
      target.kind,
      {
        documentId: target.id,
        publicationId: pub.id,
        number: Number(number),
        revisionId: published.revisionId,
      },
      packaged ?? {},
    );
    await projectCatalog(tx, actor, target.id, changes);
    await projectProducts(tx, actor, state, target, {
      changes,
      requestId,
      profile,
    });
    if (target.kind === "table")
      noteNames(
        state,
        await tablePublishing()?.published(tx, actor, state, {
          proposalId: p.id,
          submitted: f.documents[p.submittedDocumentId],
          title: p.displayMetadata?.title,
          target,
          revision: {
            id: published.revisionId,
            documentId: published.documentId,
          },
          previousPublicationId: previousPublicationId ?? null,
          together: run?.tables,
        }),
      );
    // DG-588: the document's own tables, published with it.
    if (server === null)
      await deliverTables(
        tx,
        actor,
        state,
        run ??
          togetherRun({
            requestId,
            changes,
            profile,
            active: [target.id, p.submittedDocumentId],
          }),
        {
          sourceId: p.submittedDocumentId,
          parentId: target.id,
          proposalId: p.id,
        },
      );
    if (draft) await appendAgain(tx, actor, state, target.id, draft, audit);
    return { q, pub };
  }
  /**
   * DG-258 (RS-22 §9): after a publication of a product, or of an Image
   * asset a Public product draws, each bound catalog entry is projected to
   * draw the product's icon (product-catalog.mjs).
   */
  async function projectProducts(
    tx,
    actor,
    state,
    target,
    { changes, requestId, profile },
  ) {
    const ids =
      target.kind === "product"
        ? [target.id]
        : target.kind === "image"
          ? await productsDrawnBy(tx, target.id)
          : [];
    for (const productDocumentId of ids)
      await projectProductIcon(tx, c, actor, state, {
        productDocumentId,
        // DG-259: an icon the entry draws already writes nothing.
        shippedIcon: config.shippedIcon ?? null,
        publish: (t, input) =>
          publishServerRevision(t, actor, state, {
            ...input,
            changes,
            requestId,
            profile,
          }),
      });
  }
  /**
   * DG-258: publishes `text` as the next revision of the Public document
   * `documentId` (a catalog file) in the caller's transaction, through a
   * self-targeted proposal as the folder publication does. No system
   * subject exists (owner decision logged 2026-10-31), so `actor`, whose
   * approval caused it, is its author and approver; `details` goes into
   * every audit row. A shared draft above the publication is kept: it is
   * appended again on top, with the same edit, when that edit applies.
   */
  async function publishServerRevision(
    tx,
    actor,
    state,
    {
      documentId,
      text,
      summary,
      details,
      changes,
      requestId,
      profile,
      redraft,
    },
  ) {
    const d = await tx.documents.get(documentId);
    if (!d || d.deletedAt || !d.publicationId) return null;
    const published = await tx.publications.get(d.publicationId);
    const r = await tx.revisions.get(published.revisionId);
    const audit = {
      ...commandAudit(actor, "publication.approve", requestId),
      details,
    };
    // DG-443: the text to publish is held to its kind's YAML bound before it
    // is stored or published (422, the bound's diagnostic), and a stored draft
    // past one is not edited again on top: it reads as an edit that does not
    // apply (`redraft` is never given it).
    requireYamlBounds(d.kind, text);
    const draft =
      d.headRevisionId === r.id
        ? null
        : await tx.revisions.get(d.headRevisionId);
    const head = await tx.documents.append({
      documentId,
      expectedHeadRevisionId: d.headRevisionId,
      expectedVersion: d.version,
      revision: revisionFrom(r, text, summary, actor, d.publicationId),
      audit,
    });
    const proposal = await tx.proposals.insert({
      targetDocumentId: documentId,
      submittedDocumentId: documentId,
      submittedRevisionId: head.headRevisionId,
      expectedPublicationId: d.publicationId,
      authorId: actor.id,
      tenantId: c.settings.tenantId,
      submittedTitle: d.title,
      submittedKind: d.kind,
      submissionSummary: summary,
      audit,
    });
    const f = await c.load(tx, actor, state, "publication.approve", {
      kind: "proposal",
      id: proposal.id,
    });
    const { pub } = await publishDocumentProposal(tx, actor, state, {
      f,
      p: f.proposals[proposal.id],
      comment: summary,
      requestId,
      changes,
      profile,
      switchCopies: false,
      server: details,
    });
    const redrafted =
      draft &&
      !storedPastBound(d.kind, draft) &&
      redraft?.(Buffer.from(draft.sourceBytes).toString("utf8"));
    if (redrafted) {
      const now = await tx.documents.get(documentId);
      await tx.documents.append({
        documentId,
        expectedHeadRevisionId: now.headRevisionId,
        expectedVersion: now.version,
        revision: revisionFrom(draft, redrafted, draft.summary, actor, pub.id),
        audit,
      });
    }
    return pub;
  }
  /**
   * Owner decision 2026-11-04: everything in the Public area is readable by
   * every signed-in user by default, so a document an owner of its Public
   * folder (or an administrator) creates or saves there is published at
   * once. Runs after the save committed, in its own transaction, as the
   * caller's own approval of a self-targeted proposal: the same checks as
   * `approve` (approver, product slug and catalog binding, published product
   * defaults, the approval policy with its unpublished-part refusal) and
   * the same release note for a project's releases document, with no
   * review note, no Public copy switch (the published revision is the saved
   * head) and no idempotency record. Returns the new publication's id and the
   * document's version after it, or
   * null when there was nothing to publish: not shared, deleted, an owned
   * chart, a catalog entry, outside the Public area, or its head already published. Any
   * refusal rolls back only this publication; the save stands as a draft.
   */
  async function publishPublicHead({ actor, documentId, requestId }) {
    requireUuid(documentId);
    commandAudit(actor, "publication.approve", requestId);
    const profile = await preparation.prepareCompatibility(),
      changes = { catalog: false };
    const published = await withProjection(async (tx, notify) => {
      const state = await c.authenticate(tx, actor),
        d = await tx.documents.get(documentId);
      if (
        !d ||
        d.deletedAt ||
        d.visibility !== "shared" ||
        d.kind === "catalog-entry" ||
        // DG-574: an owned chart is published only with its parent.
        (d.parentDocumentId ?? null) !== null
      )
        return null;
      if (
        d.publicationId &&
        (await tx.publications.get(d.publicationId))?.revisionId ===
          d.headRevisionId
      )
        return null;
      if ((await catalogPlace(tx, c, state, d.folderId)) !== "public")
        return null;
      // Owner ruling 2026-11-09: a story with an unfinished slide saves and stays on its last
      // good version; the slide's flag says why. Not a refusal: nothing went wrong.
      if (unfinishedSlides(await tx.revisions.get(d.headRevisionId)).length)
        return null;
      // DG-315: with the drafts it pins, in this transaction.
      const pub = await publishHeadIn(
        tx,
        actor,
        state,
        togetherRun({ requestId, changes, profile, notify, settles: true }),
        d.id,
      );
      const { version } = await tx.documents.get(d.id);
      return { publicationId: pub.id, version };
    });
    if (changes.catalog) catalogChanged();
    return published;
  }
  /**
   * DG-574: an owned chart saved in the Public area is published with its
   * parent, in the save's own transaction `tx`, so the save and the
   * publication succeed or fail together: the chart's new head, then the
   * parent's published head again, its pins on the chart moved to that
   * publication. Returns the chart's version after it.
   *
   * A whiteboard pins nothing, so only the chart is published, when the
   * published board places it. DG-588: nothing pins a table either, and a
   * document, story, whiteboard or workbook in Public shows the tables it
   * holds, so such a table is published by itself.
   *
   * DG-593: a chart's own table is not: a save never takes its rows to
   * Public. A chart that reads a table is refused (`chartPublishRefusal`);
   * one that only has a table, its rows in its text, is published.
   *
   * Null, with nothing published, for a chart's own table, when the chart is
   * not owned or not in Public, when the parent does not show it, and when the
   * parent's own head is not published: the chart then waits with that draft
   * and is published with it. A refusal of the publication (a content check or a database
   * rule, say) rolls back the publication alone and is handed to `refused`; the save stands as a draft, as any save in Public does. The
   * parent being edited by someone else (`locked`) and a failure worth
   * retrying are thrown, and the save fails with them.
   */
  async function publishSavedOwned(
    tx,
    { actor, documentId, requestId, refused = () => {} },
  ) {
    const chart = await tx.documents.get(documentId),
      parentId = chart.parentDocumentId ?? null;
    if (parentId === null || chart.deletedAt || chart.visibility !== "shared")
      return null;
    // Asked before any lock: a document's kind never changes, and a table
    // never becomes a chart's by a later write.
    if (
      chart.kind === "table" &&
      (await tx.documents.get(parentId)).kind === OWNED_KIND
    )
      return null;
    const state = await c.authenticate(tx, actor);
    if ((await catalogPlace(tx, c, state, chart.folderId)) !== "public")
      return null;
    await lock(tx, actor, state, [chart.id, parentId]);
    const d = await tx.documents.get(parentId);
    if (d.deletedAt || !d.publicationId) return null;
    const current = await tx.publications.get(d.publicationId),
      board = assetKind(d.kind)?.format === "whiteboard",
      table = chart.kind === "table",
      alone = board || table;
    if (!alone && current.revisionId !== d.headRevisionId) return null;
    const r = await tx.revisions.get(current.revisionId),
      pins = (r.dependencies ?? []).filter(
        (pin) => pin.documentId === chart.id,
      ),
      text = Buffer.from(r.sourceBytes).toString("utf8");
    if (
      !table &&
      (board
        ? !placementIndex(text).some((item) => item.asset === chart.id)
        : !pins.length)
    )
      return null;
    // Prepared inside the transaction: both profiles are the release's own,
    // read once per process, never from the database.
    const profile = await preparation.prepareCompatibility(),
      changes = { catalog: false },
      notes = [];
    try {
      await tx.attempt(async () => {
        const run = togetherRun({
          requestId,
          changes,
          profile,
          notify: (note) => note && notes.push(note),
          active: [d.id],
        });
        if (table)
          run.tables = new Set(
            (await tx.documents.ownedTables(d.id)).map(({ id }) => id),
          );
        const pub = await publishOwnedIn(tx, actor, state, run, {
          chartId: chart.id,
          revisionId: chart.headRevisionId,
          parentId: d.id,
        });
        if (!pub) throw new StoreError("dependency-unpublished");
        if (alone) return;
        const plan = emptyPlan();
        for (const pin of pins)
          plan.pins.set(pin.reference, await publicationPin(tx, pin, pub));
        await ownAllowance(state, () =>
          republishIn(tx, actor, state, run, { d, r, plan }),
        );
      });
    } catch (error) {
      // A statement's own error gets its store code only where the
      // transaction ends; here it is needed to tell a refusal from a failure.
      const refusal =
        error instanceof ProjectionValidationError ? error : storeError(error);
      if (FAILS_THE_SAVE.has(refusal.code)) throw error;
      refused(refusal);
      return null;
    }
    tx.afterCommit(async () => {
      if (changes.catalog) catalogChanged();
      if (notifier) for (const note of notes) await notifier.deliver(note);
    });
    const { version } = await tx.documents.get(chart.id);
    return { version };
  }
  /** The catch-up stopped for its actor's evidence, `left` heads to go. */
  const paused = (published, left) => ({
    published,
    failed: 0,
    stuck: [],
    skipped: null,
    paused: { left },
  });
  /**
   * Owner decision 2026-11-04 (one-time catch-up): publishes, as `actor`,
   * every Public original whose head is not published, as an owner's save
   * there now does. Only owners write in Public, so this publishes nothing
   * an owner did not write. A head that cannot be published yet (one that
   * names a draft published later in the list) is tried again in the next
   * pass, while a pass publishes something; one that never can stays a
   * draft and is counted, never thrown. Returns `{ published, failed,
   * stuck, skipped }`: `stuck` lists each head left a draft with the
   * refusal of its last try; `skipped` is "not-administrator" for anyone else and
   * "starter-run" while a starter content run holds a live lease, else null.
   * `started(pending)`, when given, is called once the heads to publish are
   * known (how many), before the first is published; never when skipped.
   *
   * Production 2026-11-07 (54 heads left drafts):
   * - The run acts on `actor`'s evidence, which ends (`expiresAt`) minutes
   *   after its last directory check, while the run can take longer. Once
   *   less than CATCH_UP_ACTOR_MARGIN_MS is left, or a head is refused for
   *   authentication, the run stops with `paused: { left }` (how many
   *   heads it did not reach, none of them stuck), and a later administrator's read continues it.
   * - A head published before the drafts it names publishes them all in
   *   its one transaction (DG-315) and ran out of its read budget. The
   *   heads are taken drafts first (`draftsFirst`), so each is published
   *   in its own transaction and a head finds its drafts published.
   * - `tried({ documentId, published, error, waitMs, durationMs })`, when
   *   given, is called after each try of a head: whether it published, its
   *   refusal, how long it waited for exclusive work and how long it took.
   */
  async function publishUnpublishedPublic({
    actor,
    requestId,
    started,
    tried,
  }) {
    const administrators = createAdministratorAuthority({
      tenantId: c.settings.tenantId,
      groupEvidence: config.administratorEvidence,
    });
    const pending = await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      if (!(await administrators.evidence(tx, { actor, now: state.now })))
        return "not-administrator";
      return tx.documents.unpublishedPublic();
    });
    if (pending === "not-administrator")
      return { published: 0, failed: 0, skipped: "not-administrator" };
    if (pending === null)
      return { published: 0, failed: 0, skipped: "starter-run" };
    // Production incident 2026-11-07: the caller answers its read here and
    // lets the publishing below continue (public-catch-up.mjs).
    started?.(pending.length);
    let left = draftsFirst(pending),
      published = 0;
    const refusals = new Map();
    const actorEnds = Math.min(actor.expiresAt, actor.writableUntil);
    for (let pass = 0; pass < 5 && left.length; pass++) {
      const failed = [];
      for (const [at, item] of left.entries()) {
        // Production incident 2026-11-07: each head holds the policy row
        // shared for seconds; an approval or folder change waiting for it
        // exclusively goes first, or its lock wait runs out.
        const asked = c.clock();
        await c.store.exclusiveIdle?.();
        if (!(actorEnds - c.clock() > CATCH_UP_ACTOR_MARGIN_MS))
          return paused(published, failed.length + left.length - at);
        const began = c.clock();
        const report = (outcome) =>
          tried?.({
            documentId: item.id,
            ...outcome,
            waitMs: began - asked,
            durationMs: c.clock() - began,
          });
        try {
          const done = Boolean(
            await publishPublicHead({ actor, documentId: item.id, requestId }),
          );
          if (done) published++;
          report({ published: done });
        } catch (error) {
          report({ published: false, error });
          if (error?.code === "authentication-required")
            return paused(published, failed.length + left.length - at);
          refusals.set(item.id, error);
          failed.push(item);
        }
      }
      if (failed.length === left.length) break;
      left = failed;
    }
    // GitHub #25: each head left a draft, with the refusal of its last try,
    // so the caller can log what holds it back.
    const stuck = left.map((item) => ({
      documentId: item.id,
      error: refusals.get(item.id),
    }));
    return { published, failed: left.length, stuck, skipped: null };
  }
  /** A new revision input with `text`, otherwise as revision `r`. */
  function revisionFrom(r, text, summary, actor, basePublicationId) {
    return {
      sourceBytes: Buffer.from(text, "utf8"),
      actorId: actor.id,
      schemaVersion: r.schemaVersion,
      rendererVersion: r.rendererVersion,
      summary,
      valid: r.valid,
      diagnostics: r.diagnostics,
      reviewBasePublicationId: basePublicationId,
      dependencies: r.dependencies,
      manifest: r.manifest.version === 2 ? r.manifest : undefined,
      assetIds: r.assetIds,
      // DG-165: a server rewrite shows the blocks `r` pins, never newer ones.
      pinsFromRevisionId: r.id,
    };
  }
  /**
   * DG-228 D3, in the approval's own transaction after the publication is
   * written: a story publication records the template publication its text
   * resolves for the approver (story_publication_templates, the as-approved
   * view's template); a brand template publication writes its inbox fan-out
   * (`templateFanOut`: entries, and for a major step the migration
   * diagnostics of every following story, compiled under the new manifest).
   * DG-547: `version` and `fanOut` as `publishDocumentProposal`'s `packaged`.
   */
  async function templateRecords(
    tx,
    actor,
    state,
    kind,
    publication,
    { version = null, fanOut = null } = {},
  ) {
    // DG-547: a theme package publication records the member publications it froze.
    if (kind === "design-package") {
      await packageRecords(tx, publication);
      return;
    }
    // DG-321 D2: every kind that resolves a theme records what its approved
    // text resolves for the approver (content_theme_publications, and for a
    // document document_publication_designs), following the majors the
    // document's previous publication recorded.
    if (RESOLVER_KIND[kind]) {
      const row = await tx.presentationTemplates.revisionText(
        publication.revisionId,
      );
      if (!row) throw new StoreError("unavailable");
      const readable = publicationReader(c, tx, actor, state);
      if (kind === "story") {
        const previous = await previousRecords(
          tx,
          publication.documentId,
          publication.number,
        );
        await recordStoryTemplate(tx, {
          publicationId: publication.publicationId,
          documentId: publication.documentId,
          text: row.text,
          readable,
          // Its recorded `{ name, version }`: applied only to the template it was recorded for.
          approved: previous?.template ?? null,
        });
      }
      await recordApprovalDesigns(tx, {
        kind,
        publicationId: publication.publicationId,
        documentId: publication.documentId,
        number: publication.number,
        text: row.text,
        readable,
        tenantId: c.settings.tenantId,
        packageVersion: version,
      });
    }
    if (!PACKAGE_MEMBER_KINDS.includes(kind)) return;
    if (fanOut) fanOut.push({ kind, publication });
    else
      await tellFollowers(tx, publication, {
        entries: await followerEntries(tx, actor, state, kind, publication),
      });
  }
  /** The inbox entries of design `publication`, its migration diagnostics written. */
  async function followerEntries(tx, actor, state, kind, publication) {
    if (kind !== "story-template")
      return designFanOut(tx, actor, state, kind, publication);
    const told = await templateFanOut(tx, {
      ...publication,
      inspect: async (yamlText, manifest) => {
        const inspection = await overrideContent().inspectContent({
          kind: "story",
          yamlText,
          presentationTemplate: { manifest },
        });
        return {
          // A slide a template's new required region leaves empty saves, but needs its author.
          valid:
            inspection.canPublish === true &&
            !(inspection.issues ?? []).some(isUnfinishedFinding),
          issues: inspection.issues ?? [],
        };
      },
    });
    return told?.entries ?? [];
  }
  const tellFollowers = (tx, publication, { entries }) =>
    recordTemplateEntries(tx, {
      templateDocumentId: publication.documentId,
      publicationId: publication.publicationId,
      entries,
    });
  /**
   * DG-326: what a publication of a theme or document design did to its followers (null for a
   * first publication, or none newer under the same name), as `publishedFollowers`.
   */
  async function designFollowers(tx, actor, state, kind, publication) {
    const previous = await tx.presentationTemplates.previousPublication(
      publication.documentId,
      publication.number,
    );
    if (!previous) return null;
    const texts = await tx.designRecords.revisionTexts([
      publication.revisionId,
      previous.revisionId,
    ]);
    return publishedFollowers(tx, {
      kind,
      documentId: publication.documentId,
      identity: designIdentity(kind, texts.get(publication.revisionId)),
      previous: designIdentity(kind, texts.get(previous.revisionId)),
      readable: publicationReader(c, tx, actor, state),
      tenantId: c.settings.tenantId,
    });
  }
  /**
   * DG-547 (RS-41 build plan 2026-12-06 §1 and §4), in package publication `publication`'s
   * own transaction: the package's text is a valid package whose version follows its previous
   * publication's by the version rules (`checkPackagePublication`; a pre-release only before
   * the package's first release, the backfill's history), its name is no other package's, and
   * each member it names is the live publication of that name and version, in no other
   * package. Writes the member publications it froze (design_package_members) and each new
   * member's membership. Refused as `template-version-refused` with plain reasons.
   */
  async function packageRecords(tx, publication) {
    const tenantId = c.settings.tenantId;
    const refuse = (reasons) => {
      throw Object.assign(new StoreError("template-version-refused"), {
        reasons: reasons.slice(0, 20),
      });
    };
    const row = await tx.presentationTemplates.revisionText(
      publication.revisionId,
    );
    if (!row) throw new StoreError("unavailable");
    const { manifest, diagnostics } = parsePackage(row.text);
    if (!manifest)
      refuse(
        diagnostics.length
          ? diagnostics.map((d) => d.message)
          : ["The theme package is not valid."],
      );
    await tx.designRecords.lockPackages(tenantId);
    const all = await tx.designRecords.packagePublications({
      limit: MAX_DESIGN_PUBLICATIONS,
    });
    if (all.length > MAX_DESIGN_PUBLICATIONS)
      throw new StoreError("capacity-exceeded");
    const earlier = all.filter(
      (p) =>
        p.documentId === publication.documentId &&
        p.publicationId !== publication.publicationId,
    );
    const before = earlier.at(-1) ?? null;
    const previous = before ? parsePackage(before.text).manifest : null;
    if (
      all.some(
        (p) =>
          p.current &&
          p.documentId !== publication.documentId &&
          parsePackage(p.text).manifest?.package === manifest.package,
      )
    )
      refuse([
        `Another theme package already publishes the name ${manifest.package}.`,
      ]);
    if (previous && previous.package !== manifest.package)
      refuse([
        "A theme package keeps its name; publish the new name from a new package.",
      ]);
    // The history (`1.0.0-pinned.N`) comes before the package's first release only.
    const historic =
      !previous || (parseVersion(previous.version)?.pre.length ?? 0) > 0;
    const check = checkPackagePublication(previous, manifest, { historic });
    if (!check.ok) refuse(check.problems.map((p) => p.message));
    const { entries } = await loadDesignEntries(tx, tenantId);
    const { rows, missing } = packageRows(
      manifest,
      entries,
      before?.members ?? [],
    );
    if (missing.length)
      refuse(
        missing.map(
          (m) => `No published ${m.kind} ${m.name} has version ${m.version}.`,
        ),
      );
    const memberships = await tx.designRecords.packageMemberships(
      rows.map((r) => r.memberDocumentId),
    );
    for (const r of rows) {
      const held = memberships.get(r.memberDocumentId);
      if (held && held.packageDocumentId !== publication.documentId)
        refuse([`The ${r.kind} ${r.name} already belongs to another package.`]);
    }
    await tx.designRecords.insertPackageMembers({
      publicationId: publication.publicationId,
      packageDocumentId: publication.documentId,
      rows,
    });
    await tx.designRecords.insertPackageMemberships({
      tenantId,
      packageDocumentId: publication.documentId,
      rows: rows
        .filter((r) => !memberships.has(r.memberDocumentId))
        .map((r) => ({
          memberDocumentId: r.memberDocumentId,
          kind: r.kind,
          name: r.name,
        })),
    });
  }
  /**
   * DG-547: publishes `text` as theme package `documentId`'s next version, as `actor` (the
   * package backfill's administrator), in its own transaction: its first publication from the
   * document's head (`text` appended first when the head holds other text), each later one as
   * a server revision (`publishServerRevision`). `details` goes into every audit row. Answers
   * `{ publicationId }`, or null when the document is gone. Not a transport operation.
   */
  async function publishPackageVersion({
    actor,
    documentId,
    text,
    details,
    requestId,
  }) {
    requireUuid(documentId);
    commandAudit(actor, "publication.approve", requestId);
    const profile = await preparation.prepareCompatibility(),
      changes = { catalog: false };
    return withProjection(async (tx) => {
      const state = await c.authenticate(tx, actor);
      // The package lock before the document's (design-records.mjs `lockPackages`).
      await tx.designRecords.lockPackages(c.settings.tenantId);
      await lock(tx, actor, state, [documentId]);
      const d = await tx.documents.get(documentId);
      if (!d || d.deletedAt || d.kind !== "design-package") return null;
      if (d.publicationId) {
        const pub = await publishServerRevision(tx, actor, state, {
          documentId,
          text,
          summary: "Theme package version",
          details,
          changes,
          requestId,
          profile,
        });
        return pub ? { publicationId: pub.id } : null;
      }
      const audit = {
        ...commandAudit(actor, "publication.approve", requestId),
        details,
      };
      const head = await tx.presentationTemplates.revisionText(
        d.headRevisionId,
      );
      if (!head) throw new StoreError("unavailable");
      let submittedRevisionId = d.headRevisionId;
      // A head that is not `text` (a backfill resumed after its facts changed) gets `text`
      // appended on top first, so the first version is always the text asked for.
      if (head.text !== text) {
        requireYamlBounds(d.kind, text);
        const r = await tx.revisions.get(d.headRevisionId);
        const appended = await tx.documents.append({
          documentId,
          expectedHeadRevisionId: d.headRevisionId,
          expectedVersion: d.version,
          revision: revisionFrom(r, text, "Theme package version", actor, null),
          audit,
        });
        submittedRevisionId = appended.headRevisionId;
      }
      const proposal = await tx.proposals.insert({
        targetDocumentId: documentId,
        submittedDocumentId: documentId,
        submittedRevisionId,
        expectedPublicationId: null,
        authorId: actor.id,
        tenantId: c.settings.tenantId,
        submittedTitle: d.title,
        submittedKind: d.kind,
        submissionSummary: "Theme package version",
        audit,
      });
      const f = await c.load(tx, actor, state, "publication.approve", {
        kind: "proposal",
        id: proposal.id,
      });
      const { pub } = await publishDocumentProposal(tx, actor, state, {
        f,
        p: f.proposals[proposal.id],
        comment: "Theme package version",
        requestId,
        changes,
        profile,
        switchCopies: false,
        server: details,
      });
      return { publicationId: pub.id };
    });
  }
  /** DG-326: a theme's or document design's inbox entries; writes its diagnostics rows. */
  async function designFanOut(tx, actor, state, kind, publication) {
    const result = await designFollowers(tx, actor, state, kind, publication);
    if (!result) return [];
    const { entries, rows } = fanOutOf(result);
    await tx.designRecords.recordMigrations({
      publicationId: publication.publicationId,
      templateDocumentId: publication.documentId,
      rows,
    });
    return entries;
  }
  /**
   * DG-222-D: an approval result `{ value, etag }` with the migration report of a brand
   * template publication that is a major step (`migrationReport`, else unchanged). A replay
   * recomputes it for the same publication. Only stories the approver may read
   * (`document.read` on their head revision) are listed; a denial skips one silently.
   */
  async function withMigration(tx, actor, state, result) {
    if (
      result.value.kind === "theme" ||
      result.value.kind === "document-design"
    ) {
      const report = await designMigrationReport(
        await designFollowers(
          tx,
          actor,
          state,
          result.value.kind,
          result.value,
        ),
        {
          mayRead: followerReader((action, resource) =>
            authorized(tx, actor, state, action, resource),
          ),
        },
      );
      return report ? { ...result, designMigrationReport: report } : result;
    }
    if (result.value.kind !== "story-template") return result;
    const report = await templateMigrationReport(tx, {
      documentId: result.value.documentId,
      number: result.value.number,
      revisionId: result.value.revisionId,
      readable: async ({ documentId, headRevisionId }) => {
        try {
          await authorized(tx, actor, state, "document.read", {
            kind: "document",
            id: documentId,
            revisionId: headRevisionId,
          });
          return true;
        } catch (e) {
          if (
            e instanceof StoreError &&
            ["not-found", "forbidden", "invalid-input"].includes(e.code)
          )
            return false;
          throw e;
        }
      },
      inspect: async (yamlText, manifest) => {
        const inspection = await overrideContent().inspectContent({
          kind: "story",
          yamlText,
          presentationTemplate: { manifest },
        });
        return {
          // A slide a template's new required region leaves empty saves, but needs its author.
          valid:
            inspection.canPublish === true &&
            !(inspection.issues ?? []).some(isUnfinishedFinding),
          diagnostics: (inspection.issues ?? []).map(mapScopedDiagnostic),
        };
      },
    });
    return report ? { ...result, migrationReport: report } : result;
  }
  /**
   * DG-315 (owner decision 2026-11-05): the three-way merge of proposal `p`
   * (over facts `f`) whose target document was published again since the
   * proposal was submitted. Base: the text of the publication the proposal
   * was submitted against (none: empty); ours: the target's current
   * publication; theirs: the submitted revision. Null when the proposal is
   * not stale (or has no document target).
   *
   * Only a shared document in the Public area whose current publication is
   * its head (no draft above it), proposed from another document (a private
   * copy or a Personal original), of a kind `proposalMergeMode` merges, and
   * pinning no document a folder publication copied to Public (DG-181), is
   * merged; anything else, and a publication `actor` may not read, is
   * `{ outcome: "unavailable" }`. Otherwise `{ outcome: "merged", text }` or
   * `{ outcome: "conflicts", conflicts, truncated }` (proposal-merge.mjs).
   * DG-610: the merge of a proposal whose author asked for a redraw is redrawn once more, since
   * the suggestion's own text names its old design; `unavailable` when it cannot be.
   * Every result names `currentPublicationId`, `headRevisionId` and
   * `version`: the target state the merge was made against.
   */
  async function staleMerge(tx, actor, state, f, p) {
    const target =
      p.targetDocumentId === null
        ? null
        : (f.documents[p.targetDocumentId] ?? null);
    if (target === null || target.publicationId === p.expectedPublicationId)
      return null;
    const against = {
        currentPublicationId: target.publicationId,
        headRevisionId: target.headRevisionId,
        version: String(target.version),
      },
      unavailable = { outcome: "unavailable", ...against };
    if (
      target.publicationId === null ||
      target.visibility !== "shared" ||
      p.submittedDocumentId === target.id ||
      proposalMergeMode(target.kind) === null ||
      (await catalogPlace(tx, c, state, target.folderId)) !== "public" ||
      (await publicCopySwitch(tx, f, p)) !== null ||
      // DG-574: a change to the copy's own charts is brought up to date in
      // the copy (`reconcilePlan`), where its author sees them.
      (await pinsOwnCharts(
        tx,
        f.revisions[p.submittedRevisionId],
        p.submittedDocumentId,
      ))
    )
      return unavailable;
    const sourceText = async (revisionId) =>
      Buffer.from((await tx.revisions.get(revisionId)).sourceBytes).toString(
        "utf8",
      );
    const published = async (publicationId) => {
      try {
        const g = await authorized(tx, actor, state, "publication.read", {
          kind: "publication",
          id: publicationId,
        });
        const pub = g.publications[publicationId];
        return pub?.documentId === target.id ? pub : null;
      } catch (e) {
        if (
          e instanceof StoreError &&
          ["not-found", "forbidden"].includes(e.code)
        )
          return null;
        throw e;
      }
    };
    const current = await published(target.publicationId),
      base =
        p.expectedPublicationId === null
          ? null
          : await published(p.expectedPublicationId);
    if (
      current === null ||
      (p.expectedPublicationId !== null && base === null) ||
      current.revisionId !== target.headRevisionId
    )
      return unavailable;
    const result = mergeIntoCurrent({
      kind: target.kind,
      base: base === null ? null : await sourceText(base.revisionId),
      current: await sourceText(current.revisionId),
      submitted: await sourceText(p.submittedRevisionId),
    });
    if (result.outcome !== "merged" || !p.redrawDesign)
      return { ...result, ...against };
    const redrawn = await redrawnText(tx, actor, state, {
      kind: target.kind,
      text: result.text,
      design: p.redrawDesign,
    });
    return redrawn === null
      ? unavailable
      : { ...result, text: redrawn.text, ...against };
  }
  /**
   * DG-584: refuses (`invalid-content`, 422 with each problem at its column) a table approval
   * whose `text` changes a column key of `target`'s head (content-compatibility
   * `tableKeyChanges`, the rule every save and restore of the table meets). Any other kind
   * passes.
   */
  async function tableKeysKept(tx, target, text, expectedPublicationId = null) {
    if (assetKind(target.kind)?.format !== "table") return;
    const head = Buffer.from(
      (await tx.revisions.get(target.headRevisionId)).sourceBytes,
    ).toString("utf8");
    // DG-585: the head removed, retyped or added a column since the publication the proposal
    // was made against, and approving would publish the table without the head's change
    // (`staleColumnProblems`). A publication that is gone skips the check (no base).
    const basePublication =
      expectedPublicationId === null
        ? null
        : await tx.publications.get(expectedPublicationId).catch((e) => {
            if (e instanceof StoreError && e.code === "not-found") return null;
            throw e;
          });
    const baseRevision = basePublication?.revisionId
      ? await tx.revisions.get(basePublication.revisionId)
      : null;
    const base = baseRevision?.sourceBytes
      ? Buffer.from(baseRevision.sourceBytes).toString("utf8")
      : null;
    const changed = [
      ...tableKeyChanges(head, loadTable(text).source),
      ...staleColumnProblems(base, head, text),
    ];
    if (changed.length)
      throw Object.assign(new StoreError("invalid-content"), {
        storyProblems: changed.map((d) => whiteboardProblem(d)),
      });
  }
  /**
   * DG-315: the content services' prepared save of `merged`, a stale
   * proposal's merged text with its target and the target's state, as `actor`
   * saves it: what refuses it refuses the approval. It only reads, in a read
   * of its own.
   */
  const prepareMerged = ({ actor, merged, requestId }) =>
    config.contentServices.preparedCommands.prepareSave(
      {
        actor,
        documentId: merged.targetDocumentId,
        input: {
          expectedRevisionId: merged.headRevisionId,
          yaml: merged.text,
          schemaVersion: merged.schemaVersion,
          summary: "Suggestion merged with the current version",
        },
        ifMatch: tags.aggregateEtag({
          tenantId: c.settings.tenantId,
          kind: "document",
          id: merged.targetDocumentId,
          version: merged.version,
        }),
        requestId,
      },
      // DG-408: the merged text stores every heading with its id, the head's given back.
      { headingIds: true },
    );
  const savesMerged = () =>
    typeof config.contentServices?.preparedCommands?.prepareSave === "function";
  /**
   * DG-315: before an approval's transaction, the merge it would make of a
   * stale proposal, saved as `actor` (the approver) through the content
   * services' prepared save: the merged text is inspected and its references
   * captured as any save of the target is. Null when there is nothing to
   * merge or the approval would be refused anyway (the transaction then
   * refuses as before); `{ outcome: "conflicts" }` for a clash or a merged
   * text that is not valid content; `{ outcome: "merged", text, handle,
   * ... }` with the prepared save. The approval's transaction checks the
   * target is still in the state the merge was made against.
   */
  async function approvalMerge({
    actor,
    proposalId,
    ifMatch,
    input,
    requestId,
  }) {
    if (!savesMerged()) return null;
    const commands = config.contentServices.preparedCommands;
    const planned = await c.store.read(async (tx) => {
      try {
        const state = await c.authenticate(tx, actor),
          f = await structuralProposal(
            tx,
            actor,
            state,
            proposalId,
            "publication.approve",
          ),
          p = f.proposals[proposalId];
        if (
          !authorizePublicationApprover({
            actor,
            proposalId,
            facts: f,
            now: state.now,
          }).allowed ||
          p.status !== "submitted" ||
          input.expectedPublicationId !== p.expectedPublicationId ||
          input.submittedRevisionId !== p.submittedRevisionId
        )
          return null;
        preconditions.requireIfMatch({
          ifMatch,
          tenantId: c.settings.tenantId,
          kind: "proposal",
          id: proposalId,
          lockedVersion: p.version,
        });
        const merge = await staleMerge(tx, actor, state, f, p);
        return merge && merge.outcome !== "unavailable"
          ? {
              ...merge,
              targetDocumentId: p.targetDocumentId,
              schemaVersion: f.revisions[p.submittedRevisionId].schemaVersion,
            }
          : null;
      } catch (e) {
        if (e instanceof StoreError || e instanceof ProjectionValidationError)
          return null;
        throw e;
      }
    });
    if (planned?.outcome !== "merged") return planned;
    try {
      const handle = await prepareMerged({
        actor,
        merged: planned,
        requestId,
      });
      return {
        ...planned,
        handle,
        policyMutation: commands.requiresPolicyMutation(handle) === true,
      };
    } catch (e) {
      // DG-610: the merge is on brand with colours left. The approver is told what its author
      // does, and none of the colours: the merged text is not one they sent.
      if (e instanceof StoreError && e.rule === COLOURS_LEFT_RULE)
        throw Object.assign(new StoreError("invalid-input"), {
          rule: COLOURS_LEFT_RULE,
          brandRefusal: Object.freeze({ merged: true }),
        });
      // A merged brand line that says neither on nor off is no valid content either.
      if (
        e instanceof StoreError &&
        (e.code === "invalid-content" || e.rule === BRAND_LINE_RULE)
      )
        return {
          ...planned,
          outcome: "conflicts",
          conflicts: [],
          invalid: true,
        };
      if (
        e instanceof StoreError &&
        ["conflict", "precondition-failed", "forbidden", "not-found"].includes(
          e.code,
        )
      )
        return null;
      throw e;
    }
  }
  /**
   * DG-315: `mergePreview({actor, proposalId})`, the ProposalMerge of a
   * proposal `actor` may read (`proposal.read`; unknown and unreadable are
   * the same `not-found`), in one read transaction: `current` when the
   * proposal is open and its target was not published again since its
   * submission; for a stale one `merged` (with the merged text and its exact
   * diff against the current publication), `conflicts` (each clash, as
   * ReconcileConflict, `ours` the suggestion and `theirs` the current
   * version) or `unavailable` (not merged automatically, or a publication
   * `actor` may not read); `unavailable` for a decided or withdrawn
   * proposal. Advisory: an approval recomputes the merge and may still find
   * that the merged text is not valid content (`merge-conflict`).
   * DG-610: `publishedTextDigest` names the text an approval by `actor` would publish now, for a
   * stale proposal that merges and for a redraw that is ready; null otherwise. The approver sends
   * it back (`requireShownText`).
   */
  async function mergePreview(args) {
    closedInput(args, ["actor", "proposalId"]);
    const { actor, proposalId } = args;
    requireUuid(proposalId);
    return c.store.read(async (tx) => {
      try {
        const state = await c.authenticate(tx, actor),
          f = await authorized(tx, actor, state, "proposal.read", {
            kind: "proposal",
            id: proposalId,
          }),
          p = f.proposals[proposalId],
          target =
            p.targetDocumentId === null
              ? null
              : (f.documents[p.targetDocumentId] ?? null),
          open = ["submitted", "changes-requested"].includes(p.status),
          merge = open ? await staleMerge(tx, actor, state, f, p) : null;
        const value = {
          proposalId,
          status:
            target === null || !open
              ? "unavailable"
              : merge === null
                ? "current"
                : merge.outcome,
          basePublicationId: p.expectedPublicationId,
          currentPublicationId:
            merge?.outcome === "merged" || merge?.outcome === "conflicts"
              ? merge.currentPublicationId
              : null,
          yaml: null,
          exactYamlDiff: null,
          conflicts: [],
          conflictsTruncated: false,
          publishedTextDigest: null,
        };
        if (merge?.outcome === "merged") {
          value.publishedTextDigest = publishedTextDigest(merge.text);
          const current = await tx.revisions.get(merge.headRevisionId);
          value.yaml = merge.text;
          value.exactYamlDiff = compareExactTexts({
            before: Buffer.from(current.sourceBytes).toString("utf8"),
            after: merge.text,
            kind: target.kind,
          }).exactYamlDiff;
        } else if (merge?.outcome === "conflicts") {
          value.conflicts = merge.conflicts;
          value.conflictsTruncated = merge.truncated;
        }
        if (open && p.redrawDesign) {
          // DG-610: what the author asked for, as an approval by this reader would make it now.
          const kind = (target ?? f.documents[p.submittedDocumentId]).kind,
            before = Buffer.from(
              (await tx.revisions.get(p.submittedRevisionId)).sourceBytes,
            ).toString("utf8"),
            redrawn = await redrawnText(tx, actor, state, {
              kind,
              text: before,
              design: p.redrawDesign,
            });
          value.redraw = {
            design: p.redrawDesign,
            status: redrawn === null ? "unavailable" : "ready",
            yaml: redrawn?.text ?? null,
            exactYamlDiff:
              redrawn === null
                ? null
                : compareExactTexts({ before, after: redrawn.text, kind })
                    .exactYamlDiff,
          };
          // A stale proposal publishes its merge (above), which is redrawn already.
          if (redrawn === null) value.publishedTextDigest = null;
          else if (merge === null)
            value.publishedTextDigest = publishedTextDigest(redrawn.text);
        }
        return { value: validateManagedModel("ProposalMerge", value) };
      } catch (e) {
        if (e instanceof ProjectionValidationError)
          throw new StoreError("capacity-exceeded");
        throw e;
      }
    });
  }
  /**
   * DG-557: who asks about a chart: its row, what `actor` may read of it, and what the live view
   * of a publication that pins it draws for them (`live`). Made anew for each look.
   */
  const chartReader = (tx, actor, state) => ({
    live: partResolution().liveParts(tx, actor, state),
    row: (id) => documentRow(tx, id),
    publication: (id) => readablePublication(tx, actor, state, id),
    async revision(id, revisionId) {
      try {
        await authorized(tx, actor, state, "history.read", {
          kind: "document",
          id,
          revisionId,
        });
        return true;
      } catch (e) {
        if (!(e instanceof StoreError) || INFRASTRUCTURE.has(e.code)) throw e;
        return false;
      }
    },
  });
  /**
   * DG-557: the charts in `text`, each as the approval of proposal `p` would
   * publish or show it, and `along`, those of the documents it publishes
   * along. Decided by the approval's own functions in a look (`chartLook`).
   * `pins` are those of the revision `text` belongs to.
   */
  async function proposalChartPlaces(
    tx,
    actor,
    state,
    { f, p, text, pins, merging = false, asApprover = false },
  ) {
    const look = chartLook({ asApprover }),
      reader = chartReader(tx, actor, state),
      parts = await partsOf(tx, f, p, { merging }),
      run = togetherRun({ active: parts.selfIds, look }),
      source = p.submittedDocumentId,
      target = p.targetDocumentId;
    let places;
    if (assetKind(parts.kind)?.format === "whiteboard") {
      if (target === null)
        await planPlacedOwned(tx, actor, state, { text, p, look });
      else await publishPlacedOwned(tx, actor, state, run, { text, p });
      const own = new Set();
      for (const id of new Set([source, target ?? source]))
        for (const chartId of await tx.documents.ownedChartIds(id))
          own.add(chartId);
      places = await placedCharts(tx, { reader, look, text, own });
    } else {
      const plan = await draftPlan(tx, actor, state, run, {
        revision: { dependencies: pins },
        ...parts,
      });
      places = await pinnedCharts(tx, {
        reader,
        look,
        text,
        pins,
        plan,
        kind: parts.kind,
        selfIds: parts.selfIds,
        taken: parts.taken ?? null,
        left: new Set(
          merging || source === target
            ? []
            : await tx.documents.ownedChartIds(source),
        ),
      });
    }
    return { places, along: await chartsAlong(places, { reader, look }), look };
  }
  /**
   * DG-557: refuses (`conflict`) an approval whose approver was shown other
   * charts than it publishes: ApproveRequest.publishedChartsDigest (`shown`,
   * optional) is what `proposalCharts` answered this same person. Asked twice,
   * the second time with every chart locked, so that none changes between this
   * and its publication.
   */
  async function requireShownCharts(tx, actor, state, shown, proposed) {
    if (shown === undefined) return;
    const now = async () => {
      const { places, along, look } = await proposalChartPlaces(
        tx,
        actor,
        state,
        proposed,
      );
      if (publishedChartsDigest([...places, ...along]) !== shown)
        throw new StoreError("conflict");
      return [
        ...look.touched,
        ...[...places, ...along]
          .filter((place) => place.revisionId !== null)
          .map((place) => place.documentId),
      ];
    };
    const ids = await now();
    if (!ids.length) return;
    await lock(tx, actor, state, ids);
    await now();
  }
  /**
   * DG-557: what the merge `merge` of a stale proposal into `target` would
   * pin once the approval saves it, captured as that save captures it and
   * never written. Null where they cannot be captured as `actor` reads them.
   * It asks for `document.read` alone and does not look at the merged text:
   * whether a reviewer's save of it is refused is `mergeRefused`'s answer.
   */
  async function mergedPins(tx, actor, state, target, merge) {
    const sources = storySources();
    try {
      const head = await authorized(tx, actor, state, "document.read", {
          kind: "document",
          id: target.id,
          // A read without its revision is refused to everybody.
          revisionId: merge.headRevisionId,
        }),
        r = head.revisions[merge.headRevisionId];
      if (!r) return null;
      const blocks =
        target.kind === "doc"
          ? await pinnedBlockFacts(tx, {
              documentId: target.id,
              text: merge.text,
              parentRevisionId: r.id,
            })
          : { viewTargets: [] };
      const captured = await sources.capture(tx, {
        actor,
        state,
        selections: undefined,
        completion: { kind: target.kind, yamlText: merge.text },
        overlay: () => sources.ownArea(tx, actor, state, target.folderId),
        inherited: { f: head, r },
        references: {
          documentId: target.id,
          folderId: target.folderId,
          excludePrivate: target.visibility !== "private",
          parentPins: r.dependencies,
          parentOverrides: tx.overrideBases
            ? await tx.overrideBases.list(r.id)
            : [],
          restoredOverrides: [],
          blockTargets: blocks.viewTargets,
        },
        candidate: null,
      });
      return captured.dependencies;
    } catch (e) {
      if (!refusedToActor(e)) throw e;
      return null;
    }
  }
  /**
   * DG-557: whether the approval's own save of `merged` would be refused for
   * `actor`: a text that is no valid content for them, or a target they may
   * review and not change. Why is not told. Infrastructure still throws.
   */
  async function mergeRefused(actor, merged) {
    if (!savesMerged()) return true;
    try {
      await prepareMerged({ actor, merged, requestId: randomUUID() });
      return false;
    } catch (e) {
      if (!refusedToActor(e)) throw e;
      return true;
    }
  }
  /** DG-557: one part of `places` from position `from`, as the ApprovalCharts both reads answer. */
  const approvalCharts = async (tx, places, along, from, digest) =>
    validateManagedModel("ApprovalCharts", {
      ...(await chartPage(tx, places, { from })),
      alongCharts: along.length,
      publishedChartsDigest: digest
        ? publishedChartsDigest([...places, ...along])
        : null,
    });
  /**
   * DG-557: the ApprovalCharts of one document of a folder publication, for
   * `createFolderPublicationServices`, which decides who may read it and
   * calls this in its own read: revision `revisionId` of a document of
   * `kind`, in `folderId`, proposed by `authorId`. `siblings` are the charts
   * and documents the same publication publishes (`publicationId` null) or
   * has published, `own` the charts that belong to the document, `gone` those
   * of both the publication could not publish now. Anything else it names
   * goes as `draftPlan` decides. No digest: an approval of a
   * folder publication takes none.
   */
  async function folderItemCharts(
    tx,
    actor,
    state,
    {
      kind,
      revisionId,
      selfIds,
      folderId,
      authorId,
      siblings,
      own,
      gone = new Set(),
      from,
      asApprover,
    },
  ) {
    const look = chartLook({ asApprover }),
      reader = chartReader(tx, actor, state),
      r = await tx.revisions.get(revisionId);
    for (const id of gone) look.refused.set(id, "changed-since");
    if (storedPastBound(kind, r))
      return approvalCharts(tx, [], [], from, false);
    const text = Buffer.from(r.sourceBytes).toString("utf8");
    let places;
    if (assetKind(kind)?.format === "whiteboard") {
      for (const id of own) {
        if (gone.has(id)) continue;
        const { publicationId, ...revision } = siblings.get(id);
        if (publicationId === null) look.going.set(id, revision);
        else look.current.set(id, { id: publicationId, ...revision });
      }
      places = await placedCharts(tx, { reader, look, text, own });
    } else {
      const pins = r.dependencies,
        taken = new Map();
      for (const pin of pins) {
        const sibling = siblings.get(pin.documentId);
        if (
          sibling &&
          (own.has(pin.documentId) || authorityOf(pin) === "direct")
        )
          taken.set(pin.reference, {
            ...sibling,
            authority: {
              type: "publication",
              publicationId: sibling.publicationId,
            },
          });
      }
      const plan = await draftPlan(
        tx,
        actor,
        state,
        togetherRun({ active: selfIds, look }),
        { revision: r, kind, selfIds, folderId, authorId, taken },
      );
      places = await pinnedCharts(tx, {
        reader,
        look,
        text,
        pins,
        plan,
        kind,
        selfIds,
        taken,
      });
    }
    return approvalCharts(
      tx,
      places,
      await chartsAlong(places, { reader, look }),
      from,
      false,
    );
  }
  /**
   * DG-557: `proposalCharts({actor, proposalId, from})`, the ApprovalCharts
   * of a submitted proposal: each chart its text shows, in order, as an
   * approval now would publish it, with the chart's text; the rows of a table
   * it reads are never in it. `from` is the position to go on from.
   *
   * For a reviewer of the proposal and for its author, asked again on every
   * call; a proposal that is decided, sent back, unknown or unreadable is the
   * same `not-found`. Only a reviewer gets `publishedChartsDigest`, which an
   * approval by the same person may send back (`requireShownCharts`); null
   * too when an approval now would be refused before it asks (a stale
   * proposal that does not merge, or whose merged text the reviewer's save
   * would be refused), where the charts are those of the submitted text.
   */
  async function proposalCharts(args) {
    const { actor, proposalId } = args,
      from = Object.hasOwn(args, "from") ? args.from : 0;
    closedInput({ ...args, from }, ["actor", "proposalId", "from"]);
    requireUuid(proposalId);
    if (!Number.isSafeInteger(from) || from < 0)
      throw new StoreError("invalid-input");
    const shown = await chartsOf(actor, proposalId, from);
    // Asked after the read, as the approval does: the save reads for itself.
    return shown.merged && (await mergeRefused(actor, shown.merged))
      ? (await chartsOf(actor, proposalId, from, { refused: true })).value
      : shown.value;
  }
  /**
   * `proposalCharts` in one read: the answer as `value`, and for a reviewer
   * whose approval would save a merged text, that text as `merged`. `refused`:
   * that save is refused, so the charts are those of the submitted text.
   */
  async function chartsOf(actor, proposalId, from, { refused = false } = {}) {
    return c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor),
        resource = { kind: "proposal", id: proposalId };
      const f = await c.load(tx, actor, state, "proposal.read", resource);
      let reviews = true;
      try {
        c.decide(f, actor, state.now, "proposal.read", resource, {
          reviewer: true,
        });
      } catch (e) {
        if (!(e instanceof StoreError) || INFRASTRUCTURE.has(e.code)) throw e;
        reviews = false;
        c.decide(f, actor, state.now, "proposal.read", resource);
      }
      const p = f.proposals[proposalId];
      if (p.status !== "submitted") throw new StoreError("not-found");
      const target =
          p.targetDocumentId === null ? null : f.documents[p.targetDocumentId],
        kind = (target ?? f.documents[p.submittedDocumentId]).kind,
        submitted = await tx.revisions.get(p.submittedRevisionId);
      const answer = async ({ places, along }, digest, merged = null) => ({
        value: await approvalCharts(tx, places, along, from, digest),
        merged,
      });
      // Past its bound: no approval publishes it, and nothing parses it.
      if (storedPastBound(kind, submitted))
        return answer({ places: [], along: [] }, false);
      const merge = await staleMerge(tx, actor, state, f, p),
        pins =
          merge?.outcome === "merged" && !refused
            ? await mergedPins(tx, actor, state, target, merge)
            : null,
        merging = pins !== null;
      return answer(
        await proposalChartPlaces(tx, actor, state, {
          f,
          p,
          text: merging
            ? merge.text
            : Buffer.from(submitted.sourceBytes).toString("utf8"),
          pins: merging ? pins : submitted.dependencies,
          merging,
          asApprover: !reviews,
        }),
        reviews && !refused && (merge === null || merging),
        reviews && merging
          ? {
              ...merge,
              targetDocumentId: target.id,
              schemaVersion: f.revisions[p.submittedRevisionId].schemaVersion,
            }
          : null,
      );
    });
  }
  /**
   * DG-547 (RS-41 build plan 2026-12-06 §4): publishes theme package proposal `p` in the
   * approval's transaction: every changed member, the theme first, then the package version that
   * freezes them. All or nothing, under the package lock and the locks of the package, the
   * members and their drafts.
   *
   * The submit's plan is made again from the snapshot (`packagePlan`), so every rule is checked on
   * what is published now; a member, or anything else the plan reads, that moved on since the
   * submit is a `conflict`. Nothing is stepped here: the snapshot's versions are published as the
   * reviewers read them. Each member goes through its own internal proposal and
   * `publishDocumentProposal`, with its ordinary checks and the approver's own authority over it.
   * Followers are told once, after the package version exists: one entry per document, a
   * migration before a notice.
   *
   * DG-548: a design the package publishes for the first time goes through an internal folder
   * proposal into its Design section (`publishNewMember`). `publish(packageId)` publishes the
   * package itself and answers the result; `packageId` is the document a new package becomes.
   */
  async function publishPackageProposal(
    tx,
    actor,
    state,
    { f, p, comment, requestId, changes, profile, locked, publish },
  ) {
    const tenantId = c.settings.tenantId;
    // DG-611: a design system in a folder is proposed in place (`submitFacts` `inPlace`): its
    // first version publishes the package itself, and its members stay where they lie.
    const inFolder =
      p.targetDocumentId !== null &&
      p.targetDocumentId === p.submittedDocumentId &&
      f.documents[p.targetDocumentId]?.kind === "design-package" &&
      (await folderSystemPlace(
        tx,
        state,
        f.documents[p.targetDocumentId].folderId,
      ));
    const newPackage =
      p.targetDocumentId === null ||
      (inFolder && f.documents[p.targetDocumentId].publicationId === null);
    const packageId = p.targetDocumentId ?? randomUUID();
    const { rows, isChanged, drafts } = await proposalSnapshot(tx, p.id);
    if (
      rows.some(
        (row) =>
          !locked.includes(row.memberDocumentId) ||
          !locked.includes(row.submittedDocumentId),
      )
    )
      throw new StoreError("transaction-retry-required");
    const text = f.revisions[p.submittedRevisionId].yaml;
    const plan = requirePlan(
      await packagePlan(tx, {
        packageDocumentId: p.targetDocumentId ?? p.submittedDocumentId,
        newPackage,
        text,
        drafts,
        readable: publicationReader(c, tx, actor, state),
        tenantId,
      }),
    );
    const snapshot = new Map(rows.map((row) => [row.memberDocumentId, row]));
    if (
      plan.text !== text ||
      plan.members.length !== rows.length ||
      plan.members.some((m) => {
        const row = snapshot.get(m.memberDocumentId);
        return (
          !row ||
          row.expectedPublicationId !== m.publicationId ||
          isChanged(row) !== (m.draftId !== undefined) ||
          m.stepped === true
        );
      })
    )
      throw new StoreError("conflict");
    const details = {
      reason: "design-package",
      packageDocumentId: packageId,
      packageProposalId: p.id,
    };
    const packaged = {
      version: { documentId: packageId, manifest: plan.manifest },
      details,
      fanOut: [],
    };
    for (const m of plan.members.filter((one) => one.draftId !== undefined)) {
      if (m.publicationId === null) {
        await publishNewMember(tx, actor, state, {
          p,
          m,
          comment,
          requestId,
          changes,
          profile,
          packaged,
          inFolder,
        });
        continue;
      }
      const [target, draft] = [
        await tx.documents.get(m.memberDocumentId),
        await tx.documents.get(m.draftId),
      ];
      if (
        !target ||
        target.deletedAt ||
        target.publicationId !== m.publicationId ||
        !draft ||
        draft.deletedAt
      )
        throw new StoreError("conflict");
      requireYamlBounds(target.kind, m.text);
      const member = await tx.proposals.insert({
        targetDocumentId: target.id,
        submittedDocumentId: m.draftId,
        submittedRevisionId: m.draftRevisionId,
        expectedPublicationId: m.publicationId,
        // DG-611: in place, whoever wrote the member's revision is its author (a publication's
        // author is its revision's, migration 001), not necessarily the package's publisher.
        authorId: inFolder
          ? await revisionAuthor(tx, m.draftRevisionId)
          : p.authorId,
        tenantId,
        submittedTitle: target.title,
        submittedKind: target.kind,
        submissionSummary: p.displayMetadata?.summary ?? "",
        audit: {
          ...commandAudit(actor, "publication.approve", requestId),
          details,
        },
      });
      const facts = await c.load(tx, actor, state, "publication.approve", {
        kind: "proposal",
        id: member.id,
      });
      // DG-611 (lead decision 2026-12-20): in place, the package was approved under the folder
      // rule; each member needs only that the actor may edit the folder it lies in.
      requireDecision(
        authorizePublicationApprover({
          actor,
          proposalId: member.id,
          facts,
          now: state.now,
          packageInPlace: inFolder,
        }),
      );
      await publishDocumentProposal(tx, actor, state, {
        f: facts,
        p: facts.proposals[member.id],
        comment,
        requestId,
        changes,
        profile,
        packaged,
        packageInPlace: inFolder,
      });
    }
    const result = await publish(packageId);
    await tellPackageFollowers(tx, actor, state, packaged.fanOut);
    return result;
  }
  /**
   * DG-548: publishes design `m` of a package plan, which no document publishes yet, into the
   * Design section of its kind: an internal folder proposal of the package proposal's author,
   * with a new design's ordinary checks and the approver's own authority over that section.
   */
  async function publishNewMember(
    tx,
    actor,
    state,
    { p, m, comment, requestId, changes, profile, packaged, inFolder },
  ) {
    const draft = await documentRow(tx, m.draftId);
    // DG-611 (lead decision 2026-12-20): a design system in a folder has no private draft (rule
    // folder-design-system-in-place), so its new design need not be the publisher's own; any
    // editor of the folders publishes it. Everywhere else the author must own the draft.
    if (
      !draft ||
      draft.deletedAt ||
      (!inFolder && draft.ownerId !== p.authorId) ||
      (draft.publishedAs ?? null) !== null
    )
      throw new StoreError("conflict");
    requireYamlBounds(m.kind, m.text);
    // DG-611: a member of a design system in a folder is published in place, where it lies: an
    // internal proposal of the draft to itself, nothing filed into a Design section.
    if (inFolder) {
      const member = await tx.proposals.insert({
        targetDocumentId: draft.id,
        submittedDocumentId: draft.id,
        submittedRevisionId: m.draftRevisionId,
        expectedPublicationId: null,
        authorId: await revisionAuthor(tx, m.draftRevisionId),
        tenantId: c.settings.tenantId,
        submittedTitle: draft.title,
        submittedKind: draft.kind,
        submissionSummary: p.displayMetadata?.summary ?? "",
        audit: {
          ...commandAudit(actor, "publication.approve", requestId),
          details: packaged.details,
        },
      });
      const facts = await c.load(tx, actor, state, "publication.approve", {
        kind: "proposal",
        id: member.id,
      });
      requireDecision(
        authorizePublicationApprover({
          actor,
          proposalId: member.id,
          facts,
          now: state.now,
          packageInPlace: true,
        }),
      );
      await publishDocumentProposal(tx, actor, state, {
        f: facts,
        p: facts.proposals[member.id],
        comment,
        requestId,
        changes,
        profile,
        packaged,
        packageInPlace: true,
      });
      return;
    }
    const root = await tx.folders.designRoot();
    const section =
      root &&
      (await tx.folders.slotChildren(root.id))[
        assetKind(m.kind).proposalSlots[0]
      ];
    if (!section) throw new StoreError("not-found");
    const member = await tx.proposals.insert({
      targetFolderId: section.id,
      submittedDocumentId: draft.id,
      submittedRevisionId: m.draftRevisionId,
      expectedPublicationId: null,
      authorId: p.authorId,
      tenantId: c.settings.tenantId,
      submittedTitle: draft.title,
      submittedKind: draft.kind,
      submissionSummary: p.displayMetadata?.summary ?? "",
      audit: {
        ...commandAudit(actor, "publication.approve", requestId),
        details: packaged.details,
      },
    });
    const facts = await structuralProposal(
      tx,
      actor,
      state,
      member.id,
      "publication.approve",
    );
    requireDecision(
      authorizePublicationApprover({
        actor,
        proposalId: member.id,
        facts,
        now: state.now,
      }),
    );
    const own = facts.proposals[member.id];
    await approvalPolicy(tx, actor, state, facts, own);
    preparation.assertRetainedCompatible(facts, member.id, profile);
    await intoFolder(
      tx,
      actor,
      state,
      facts,
      own,
      { comment },
      { requestId, changes, profile, packaged },
    );
  }
  /**
   * DG-611: who wrote revision `revisionId`, the author of the member proposal a design system
   * in a folder publishes it through (a publication's author is its revision's, migration 001).
   */
  async function revisionAuthor(tx, revisionId) {
    const r = await tx.revisions.get(revisionId);
    if (!r) throw new StoreError("conflict");
    return r.actorId;
  }
  /** One inbox entry per document that follows any of `members`, a migration first. */
  async function tellPackageFollowers(tx, actor, state, members) {
    const told = [];
    for (const { kind, publication } of members)
      for (const entry of await followerEntries(
        tx,
        actor,
        state,
        kind,
        publication,
      ))
        told.push({ entry, publication });
    const chosen = new Map();
    for (const one of told) {
      const other = chosen.get(one.entry.documentId);
      if (
        !other ||
        (other.entry.event !== "template-migration" &&
          one.entry.event === "template-migration")
      )
        chosen.set(one.entry.documentId, one);
    }
    for (const { publication } of members)
      await tellFollowers(tx, publication, {
        entries: [...chosen.values()]
          .filter((one) => one.publication === publication)
          .map((one) => one.entry),
      });
  }
  async function approve(args) {
    closedInput(args, [
      "actor",
      "proposalId",
      "input",
      "ifMatch",
      "idempotencyKey",
      "requestId",
      // DG-547: the release alone (see `submit`).
      "serverRelease",
    ]);
    if (args.serverRelease !== undefined && args.serverRelease !== true)
      throw new StoreError("invalid-input");
    const { actor, proposalId, ifMatch, idempotencyKey, requestId } = args,
      input = structuredClone(validateRequest("ApproveRequest", args.input));
    requireUuid(proposalId);
    requireUuid(idempotencyKey);
    preconditions.validateIfMatch(ifMatch);
    commandAudit(actor, "publication.approve", requestId);
    const profile = await preparation.prepareCompatibility(),
      identity = {
        tenantId: c.settings.tenantId,
        actorId: actor.id,
        operation: "publication.approve",
        key: idempotencyKey,
      },
      fingerprint = approvalFingerprint({
        tenantId: c.settings.tenantId,
        actorId: actor.id,
        proposalId,
        input,
      }),
      changes = { catalog: false },
      // DG-129: an approval that registers a catalog slot holds the policy
      // lock exclusively. DG-275: in the registry mode, which leaves the
      // policy epoch alone (a slot is no authorization fact).
      // DG-547: and whether the package lock comes before the documents' (a proposal's kind
      // never changes, so it is read without a lock).
      // DG-588: and what it does with tables, when it has any.
      [registers, packageProposal, tables] = await c.store.read(async (tx) => [
        await tx.proposals.registersCatalog(proposalId),
        await tx.designRecords.packageProposal(proposalId),
        tablePublishing() ? await movesTables(tx, proposalId) : null,
      ]),
      // DG-315: a stale proposal into a Public document is merged with the
      // document's current publication; the transaction below publishes the
      // merge only while the target is still as it was merged against.
      merge = await approvalMerge({
        actor,
        proposalId,
        ifMatch,
        input,
        requestId,
      });
    const result = await withProjection(
      async (tx, notify) =>
        approveIn(tx, notify, actor, await c.authenticate(tx, actor), {
          proposalId,
          ifMatch,
          input,
          requestId,
          identity,
          fingerprint,
          changes,
          profile,
          packageProposal,
          merge,
          tables,
          serverRelease: args.serverRelease,
        }),
      {
        registry: registers,
        ...(merge?.policyMutation || tables?.trashes
          ? { policyMutation: true }
          : {}),
      },
    );
    if (changes.catalog) catalogChanged();
    return result;
  }
  /**
   * The approval itself, in the caller's write transaction (`approve`, and DG-611's
   * `publishFolderSystem`, which approves the proposal it submitted in the same transaction).
   * `input` is the validated ApproveRequest; `identity` and `fingerprint` the approval's retry
   * record; `changes`, `profile`, `packageProposal`, `merge` and `tables` (`movesTables`) what
   * `approve` reads before its transaction. `sameTransaction: true` skips the If-Match: the
   * proposal was submitted in this transaction. Returns `{ value, etag }`, with
   * `namesWritten: true` when a person's name became ordinary text (DG-593).
   */
  async function approveIn(
    tx,
    notify,
    actor,
    state,
    {
      proposalId,
      ifMatch,
      input,
      requestId,
      identity,
      fingerprint,
      changes,
      profile,
      packageProposal,
      merge,
      tables,
      serverRelease,
      sameTransaction,
    },
  ) {
    if (packageProposal)
      await tx.designRecords.lockPackages(c.settings.tenantId);
    const initial = await structuralProposal(
      tx,
      actor,
      state,
      proposalId,
      "publication.approve",
    );
    requireDecision(
      authorizePublicationApprover({
        actor,
        proposalId,
        facts: initial,
        now: state.now,
      }),
    );
    const members = packageProposal
      ? await tx.designRecords.proposalMembers(proposalId)
      : [];
    // DG-593: the charts this request took rows for, and what holds them: whoever deletes one of
    // these for good holds it before its copies.
    const shown = (await sentCopies(tx, proposalId)).flatMap(
      ({ chartId, parentId }) => [chartId, ...(parentId ? [parentId] : [])],
    );
    const ids = await lockPublished(
      tx,
      actor,
      state,
      initial.documents,
      [
        ...members.flatMap((m) => [m.memberDocumentId, m.submittedDocumentId]),
        ...(tables?.documents ?? []),
        ...shown,
      ],
      proposalId,
    );
    await tx.idempotency.lockOnly(identity);
    await c.refresh(tx, actor, state);
    const f = await structuralProposal(
        tx,
        actor,
        state,
        proposalId,
        "publication.approve",
      ),
      p = f.proposals[proposalId];
    sameLocks(f, ids);
    requireDecision(
      authorizePublicationApprover({
        actor,
        proposalId,
        facts: f,
        now: state.now,
      }),
    );
    const stored = await tx.idempotency.getBounded({
      ...identity,
      maxBytes: state.readBudget.metadataBytes,
    });
    charge(state, stored.metadataBytes);
    if (stored.record) {
      if (stored.record.fingerprint !== fingerprint)
        throw new StoreError("conflict");
      const binding = validateSuccessBinding(stored.record.result, {
        tenantId: c.settings.tenantId,
        proposalId,
      });
      if (
        p.status !== "approved" ||
        p.version !== binding.proposalVersion ||
        p.decisionActorId !== actor.id
      )
        throw new StoreError("unavailable");
      const read = await authorized(tx, actor, state, "publication.read", {
          kind: "publication",
          id: binding.publicationId,
        }),
        pub = read.publications[binding.publicationId];
      // A folder proposal's publication (DG-128) is of the document
      // its approval created, from that document's own revision; a
      // switched approval's (DG-181) of the target's own revision.
      const folder = p.targetDocumentId === null,
        switched = (p.approvedRevisionId ?? null) !== null;
      if (
        pub.proposalId !== p.id ||
        pub.documentId !==
          (folder ? p.createdDocumentId : p.targetDocumentId) ||
        pub.revisionDocumentId !==
          (folder
            ? p.createdDocumentId
            : switched
              ? p.targetDocumentId
              : p.submittedDocumentId) ||
        pub.revisionId !==
          (folder
            ? p.createdRevisionId
            : switched
              ? p.approvedRevisionId
              : p.submittedRevisionId) ||
        pub.authorId !== p.authorId ||
        pub.approverId !== actor.id
      )
        throw new StoreError("unavailable");
      return withMigration(tx, actor, state, {
        value: publicationDto(pub),
        etag: binding.etag,
        ...namesAnswer(binding),
      });
    }
    if (p.status !== "submitted") throw new StoreError("conflict");
    // DG-611: a proposal submitted in this transaction (`publishFolderSystem`) has no ETag
    // the caller could have read; its version is the one just written.
    if (sameTransaction !== true)
      preconditions.requireIfMatch({
        ifMatch,
        tenantId: c.settings.tenantId,
        kind: "proposal",
        id: proposalId,
        lockedVersion: p.version,
      });
    // Delivered only if the approval commits; a replay above notifies no one.
    notify(decidedNote(actor, p));
    if (
      input.expectedPublicationId !== p.expectedPublicationId ||
      input.submittedRevisionId !== p.submittedRevisionId
    )
      throw new StoreError("conflict");
    const target =
      p.targetDocumentId === null ? null : f.documents[p.targetDocumentId];
    // DG-441: a submitted revision of a YAML kind past its kind's YAML
    // resource bounds (one stored before DG-64) is refused, 422
    // `invalid-content` with the `content-unreadable` diagnostic and
    // `yamlLimit` (safe-yaml.mjs `requireYamlBounds`), before any check
    // below reads its text and before anything is written; the
    // transaction then commits nothing. A stale proposal's too: its merge
    // never parses such a text (proposal-merge.mjs).
    requireYamlBounds(
      (target ?? f.documents[p.submittedDocumentId]).kind,
      f.revisions[p.submittedRevisionId].yaml,
    );
    // DG-610: the author asked for a redraw. It is made again here, never taken from the
    // submission, and every check and write below reads the redrawn text.
    if (p.redrawDesign)
      f.revisions[p.submittedRevisionId] = await redrawnRevision(
        tx,
        actor,
        state,
        p,
        (target ?? f.documents[p.submittedDocumentId]).kind,
        f.revisions[p.submittedRevisionId],
      );
    // DG-610: the Public brand check again, authoritative: the settings at approval decide.
    await requireBrand(tx, actor, state, {
      documentId: p.targetDocumentId ?? p.submittedDocumentId,
      kind: (target ?? f.documents[p.submittedDocumentId]).kind,
      text: f.revisions[p.submittedRevisionId].yaml,
      folderId: target?.folderId ?? p.targetFolderId ?? null,
      offer: p.submittedDocumentId !== p.targetDocumentId,
    });
    // DG-315: the text published is the merge when the proposal is stale (and the target still as
    // it was merged against), else the submission.
    const merging =
      target !== null && target.publicationId !== p.expectedPublicationId;
    if (merging) {
      const against =
        merge !== null &&
        merge.targetDocumentId === target.id &&
        merge.currentPublicationId === target.publicationId &&
        merge.headRevisionId === target.headRevisionId &&
        merge.version === String(target.version);
      if (!against) throw new StoreError("conflict");
      if (merge.outcome === "conflicts") throw new StoreError("merge-conflict");
    }
    const text = merging ? merge.text : f.revisions[p.submittedRevisionId].yaml;
    // DG-593: each way below calls it once, when its last documents are locked
    // and before it writes to a table. Nothing to do for a request without tables.
    // For one that took rows for charts `holdSentRows` has called it already,
    // as a chart is published before the ways below come to it.
    const holdTables = async () => {
      if (tables)
        await tablePublishing().holdAll(tx, {
          proposalId,
          answers: tables.answers,
          documents: [p.submittedDocumentId, p.targetDocumentId].filter(
            Boolean,
          ),
        });
    };
    // DG-610: before the first write of every path below.
    requireShownText(
      p,
      (target ?? f.documents[p.submittedDocumentId]).kind,
      input.publishedTextDigest,
      text,
    );
    if (!merging)
      await requireShownCharts(tx, actor, state, input.publishedChartsDigest, {
        f,
        p,
        text,
        pins: f.revisions[p.submittedRevisionId].dependencies ?? [],
      });
    const sent = await holdSentRows(tx, proposalId, ids, holdTables);
    // Before anything is written; a chart of it is asked about where it goes.
    if (
      sent &&
      (target ?? f.documents[p.submittedDocumentId]).kind === OWNED_KIND
    )
      await requireSentCopy(
        tx,
        { sent },
        {
          chartId: p.submittedDocumentId,
          revisionId: p.submittedRevisionId,
          text,
        },
      );
    if (target === null) {
      // A stale folder target (DG-128): the folder no longer fits the
      // submitted kind (DG-129), or the submitted document changed hands
      // or was published into Public by another proposal. A deleted
      // target folder has no reviewer and is already `not-found`.
      const d = f.documents[p.submittedDocumentId];
      if (
        d.ownerId !== p.authorId ||
        (d.publishedAs ?? null) !== null ||
        !(await publicPlacement(tx, state, p.targetFolderId, d.kind))
      )
        throw new StoreError("invalid-input");
      await freeCatalogSlot(tx, d);
      // DG-260: the folder may have changed since the submission.
      await profilesPlaceable(tx, c, state, p.targetFolderId, [d.kind]);
      await freeProjectSlug(tx, {
        kind: d.kind,
        text: f.revisions[p.submittedRevisionId].yaml,
      });
      await freeCatalogBinding(tx, c, actor, state, {
        kind: d.kind,
        text: f.revisions[p.submittedRevisionId].yaml,
        except: [d.id],
      });
      // DG-315: the parts the document pins as drafts are published
      // with it, the author's own Personal ones copied into the folder
      // (migration 072: its text then names those copies only).
      const folderRun = togetherRun({
        requestId,
        changes,
        profile,
        notify,
        active: [d.id],
        sent,
      });
      const folderPlan = await draftPlan(tx, actor, state, folderRun, {
        revision: f.revisions[p.submittedRevisionId],
        ...(await partsOf(tx, f, p)),
      });
      // DG-256: a Public product names published defaults only.
      await productDefaultsPublished(tx, c, actor, state, {
        kind: d.kind,
        text: await plannedText(
          f.revisions[p.submittedRevisionId].yaml,
          folderPlan,
        ),
        folderId: p.targetFolderId,
      });
      await approvalPolicy(
        tx,
        actor,
        state,
        f,
        p,
        folderPlan,
        // DG-574: its own charts are published with it (`intoFolder`).
        new Set(folderPlan.own.keys()),
      );
      preparation.assertRetainedCompatible(f, proposalId, profile);
      if (!sent) await holdTables();
      const publish = (createdId) =>
        approveIntoFolder(tx, actor, state, f, p, input, {
          identity,
          fingerprint,
          requestId,
          changes,
          profile,
          plan: planned(folderPlan) ? folderPlan : null,
          run: folderRun,
          createdId,
        });
      const answer = packageProposal
        ? await publishPackageProposal(tx, actor, state, {
            f,
            p,
            comment: input.comment,
            requestId,
            changes,
            profile,
            locked: ids,
            publish,
          })
        : await publish();
      await dropSent(tx, sent);
      return answer;
    }
    // DG-260: a published project's new slug must be free in Public.
    await freeProjectSlug(tx, {
      kind: target.kind,
      text,
      except: target.id,
    });
    // DG-258: one Public product per catalog entry (RS-22 §3).
    await freeCatalogBinding(tx, c, actor, state, {
      kind: target.kind,
      text,
      except: [target.id, p.submittedDocumentId],
    });
    // DG-584: a table's approval keeps the column keys of the target's head, as a save of
    // the target does (a merge is that save, checked there): the target's rows name them.
    if (!merging)
      await tableKeysKept(tx, target, text, p.expectedPublicationId);
    // DG-315: the parts the document pins as drafts are published with
    // it, so a product's defaults are checked as it will name them.
    const run = togetherRun({
        requestId,
        changes,
        profile,
        notify,
        active: [target.id, p.submittedDocumentId],
        sent,
      }),
      // A stale proposal's merge is saved as the approver wrote it; its
      // parts are taken along below, from what that save pinned.
      drafts = merging
        ? null
        : await draftPlan(tx, actor, state, run, {
            revision: f.revisions[p.submittedRevisionId],
            ...(await partsOf(tx, f, p)),
          });
    if (!merging)
      await productDefaultsPublished(tx, c, actor, state, {
        kind: target.kind,
        text: await plannedText(text, drafts),
        folderId: target.folderId,
      });
    // A merge locks the documents of its parts below, so it holds them there.
    // Its own save writes no table: tables and workbooks are never merged.
    if (!merging && !sent) await holdTables();
    let merged = null;
    if (merging) {
      // The merged text is saved to the target as the approver's save
      // (the content services' prepared save, rechecked under the locks
      // here: inspected, its references captured); a change since the
      // merge is the same `conflict`.
      try {
        await config.contentServices.preparedCommands.execute(tx, {
          actor,
          prepared: merge.handle,
          // DG-593: what the rows follow here is the approval, not a save of the approver's own.
          approval: true,
        });
      } catch (e) {
        if (e instanceof StoreError && e.code === "precondition-failed")
          throw new StoreError("conflict");
        throw e;
      }
      // A publication is of a revision its proposal's author wrote
      // (the database's publication_content check), as a switched
      // approval's (`appendSwitched`): that save is appended once more,
      // unchanged, as the suggester's revision against the proposal's
      // base (the policy's publication check), and that one published.
      const saved = await tx.documents.get(target.id),
        r = await tx.revisions.get(saved.headRevisionId),
        bases = tx.overrideBases ? await tx.overrideBases.list(r.id) : [];
      // DG-557: asked about what that save pinned; a refusal takes the save back too.
      await requireShownCharts(tx, actor, state, input.publishedChartsDigest, {
        f,
        p,
        text: merge.text,
        pins: r.dependencies,
        merging: true,
      });
      // DG-315: the parts the merge pins as drafts are published with
      // it (`draftPlan`), and the appended revision pins them so.
      const along = await draftPlan(tx, actor, state, run, {
          revision: r,
          ...(await partsOf(tx, f, p, { merging: true })),
        }),
        engine = along.ids.size ? await contentEngine() : null,
        next = planned(along) ? publicRevision(engine, r, bases, along) : null,
        // DG-434: its headings' ids, as the Public document names them
        // (a merge saved since DG-317 has them already). DG-437: the
        // merged save's bytes with nothing else changed; the merge
        // itself is the approver's save just above, not the submission.
        published = checkedUpdate(
          engine,
          target.kind,
          r,
          next,
          target.id,
          along.ids,
        );
      await productDefaultsPublished(tx, c, actor, state, {
        kind: target.kind,
        text: await plannedText(text, along),
        folderId: target.folderId,
      });
      if (!sent) await holdTables();
      const d = await tx.documents.append({
        documentId: target.id,
        expectedHeadRevisionId: saved.headRevisionId,
        expectedVersion: saved.version,
        revision: {
          sourceBytes: published.sourceBytes,
          actorId: p.authorId,
          schemaVersion: r.schemaVersion,
          rendererVersion: r.rendererVersion,
          summary: "",
          valid: r.valid,
          diagnostics: published.diagnostics,
          reviewBasePublicationId: p.expectedPublicationId,
          dependencies: next?.dependencies ?? r.dependencies.map(pinFields),
          overrideBases:
            next?.overrideBases ??
            bases.map((base) => ({
              directive: base.directive,
              reference: base.reference,
              fragment: base.fragment,
              occurrence: base.occurrence,
              bodyHash: base.bodyHash,
              sourceHash: base.sourceHash ?? null,
              basisRevisionId: base.basisRevisionId ?? null,
            })),
          manifest: r.manifest.version === 2 ? r.manifest : undefined,
          assetIds: r.assetIds,
          // DG-165: the blocks the merged save pins.
          pinsFromRevisionId: r.id,
          pinsRefIds: next?.pinsRefIds ?? null,
        },
        audit: commandAudit(actor, "publication.approve", requestId),
      });
      // DG-586: the target's rows follow its new definition, as they did the save just above.
      await rowsFollow(tx, actor, state, saved, d.headRevisionId);
      merged = {
        headRevisionId: d.headRevisionId,
        version: d.version,
        rendererVersion: r.rendererVersion,
      };
    }
    const { q, pub } = packageProposal
      ? await publishPackageProposal(tx, actor, state, {
          f,
          p,
          comment: input.comment,
          requestId,
          changes,
          profile,
          locked: ids,
          publish: () =>
            publishDocumentProposal(tx, actor, state, {
              f,
              p,
              comment: input.comment,
              requestId,
              changes,
              profile,
            }),
        })
      : await publishDocumentProposal(tx, actor, state, {
          f,
          p,
          comment: input.comment,
          requestId,
          changes,
          profile,
          merged,
          run,
          drafts,
          packaged: serverRelease === true ? {} : null,
        });
    await dropSent(tx, sent);
    // DG-262: a publication of a project's releases document tells the
    // project's members and followers (contract §5).
    notify(
      await releaseNote(tx, {
        actorId: actor.id,
        document: target,
        text: merging
          ? merge.text
          : (f.revisions[pub.revisionId]?.yaml ??
            f.revisions[p.submittedRevisionId]?.yaml),
        publicationId: pub.id,
      }),
    );
    return withMigration(
      tx,
      actor,
      state,
      await finishApproval(tx, actor, state, p, q, pub, {
        identity,
        fingerprint,
      }),
    );
  }
  /**
   * DG-611 (owner decision 2026-12-19, RS-50 asset and scope, line 31): publishes the next version
   * of a design system in a folder without review. `input` is a CreateProposal of the package
   * draft to itself (`targetDocumentId` = `submittedDocumentId`); the submit (`submitIn`, with its
   * package plan and member snapshot) and the approval (`approveIn`) run in ONE transaction, so
   * either the package version and every member it changes are published, or nothing is written.
   *
   * Only a package in a Personal or team folder (`folderSystemPlace`) publishes this way; an
   * official package (Design area) or one in Public is `invalid-input` and keeps its review.
   * Who may is the policy's reviewer rule (policy.mjs `folderDesignSystemFolder`): whoever may
   * edit every changed member's folder, and the package folder unless they are its owner of
   * record. Each changed member is approved only for someone who may edit its folder
   * (`folderSystemMember`, lead decision 2026-12-20), so an owner of record who may only read the
   * folder publishes only a version that changes no member. Anyone else is refused by
   * `authorizePublicationApprover` and the transaction writes nothing.
   *
   * `idempotencyKey` is required: a retry with the same key and request answers the same
   * publication (the submit's record finds the proposal, the approval's record its publication);
   * the same key with another request is `conflict`. Returns `{ value, etag }` as `approve`.
   */
  async function publishFolderSystem(args) {
    closedInput(args, ["actor", "input", "idempotencyKey", "requestId"]);
    const { actor, requestId, idempotencyKey } = args,
      asked = structuredClone(validateRequest("CreateProposal", args.input));
    commandAudit(actor, "publication.approve", requestId);
    requireUuid(idempotencyKey);
    if (
      asked.targetDocumentId === undefined ||
      asked.targetDocumentId !== asked.submittedDocumentId
    )
      throw new StoreError("invalid-input");
    const retry = submitRetry(
        actor,
        idempotencyKey,
        asked,
        FOLDER_SYSTEM_PUBLISH_OPERATION,
      ),
      profile = await preparation.prepareCompatibility(),
      changes = { catalog: false };
    const result = await withProjection(async (tx, notify) => {
      const state = await c.authenticate(tx, actor);
      // Concurrent duplicates serialize on the key's lock; the second replays below.
      const submitted =
        (await submittedBefore(tx, actor, state, retry, true)) ??
        (await submitIn(
          tx,
          // Nobody is asked to review: the approval follows in this transaction.
          (note) => note?.event !== "review-requested" && notify(note),
          actor,
          state,
          { asked, retry, requestId },
        ));
      // Under the submit's locks: only a package in a Personal or team folder.
      const pkg = await tx.documents.get(asked.targetDocumentId);
      if (
        pkg?.kind !== "design-package" ||
        !(await folderSystemPlace(tx, state, pkg.folderId))
      )
        throw new StoreError("invalid-input");
      const input = validateRequest("ApproveRequest", {
        expectedPublicationId: submitted.expectedPublicationId,
        submittedRevisionId: submitted.submittedRevisionId,
        comment: "",
      });
      return approveIn(tx, notify, actor, state, {
        proposalId: submitted.id,
        ifMatch: undefined,
        input,
        requestId,
        identity: {
          tenantId: c.settings.tenantId,
          actorId: actor.id,
          operation: "publication.approve",
          key: idempotencyKey,
        },
        fingerprint: approvalFingerprint({
          tenantId: c.settings.tenantId,
          actorId: actor.id,
          proposalId: submitted.id,
          input,
        }),
        changes,
        profile,
        packageProposal: true,
        merge: null,
        sameTransaction: true,
      });
    });
    if (changes.catalog) catalogChanged();
    return result;
  }
  /**
   * `proposal({actor,proposalId})`: the ReviewProposal and its strong
   * proposal aggregate ETag, read in one read-only transaction under
   * `proposal.read`. It is the only way a client obtains the If-Match for
   * decisions and approval (submission returns no ETag). A read transaction
   * stays available during outage grace. Unknown and unreadable proposals are
   * the same `not-found`.
   */
  async function proposal(args) {
    closedInput(args, ["actor", "proposalId"]);
    const { actor, proposalId } = args;
    requireUuid(proposalId);
    return c.store.read(async (tx) => {
      try {
        const state = await c.authenticate(tx, actor),
          f = await authorized(tx, actor, state, "proposal.read", {
            kind: "proposal",
            id: proposalId,
          }),
          p = f.proposals[proposalId];
        const earlier = await earlierProposals(tx, actor, state, p, f);
        const value = await withPackageMembers(
          tx,
          reviewDto(p, f, actor, state.now),
        );
        return {
          // DG-567: present only when there is one.
          value: earlier.length
            ? { ...value, earlierProposalIds: earlier }
            : value,
          etag: proposalTag(p),
        };
      } catch (e) {
        if (e instanceof ProjectionValidationError)
          throw new StoreError("capacity-exceeded");
        throw e;
      }
    });
  }
  /**
   * Read-only preparation of a stale-proposal reconcile (DG-76 step 5). In
   * one read transaction: the caller must read the proposal and be its
   * author (anyone else gets the same `not-found` as an unknown ID), the
   * proposal If-Match must be current (412), the proposal must be open
   * (`submitted` or `changes-requested`), submitted from a private copy and
   * stale (a newer target publication exists), else `conflict`. The author
   * must read that current publication and still write the copy; either
   * refusal is the sanitized `not-found`, so the current publication is never
   * disclosed. Returns identities and the copy head only, no content.
   */
  async function reconcilePlan(args) {
    closedInput(args, ["actor", "proposalId", "ifMatch"]);
    const { actor, proposalId, ifMatch } = args;
    requireUuid(proposalId);
    preconditions.validateIfMatch(ifMatch);
    return c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor),
        f = await authorized(tx, actor, state, "proposal.read", {
          kind: "proposal",
          id: proposalId,
        }),
        p = f.proposals[proposalId];
      if (p.authorId !== actor.id) throw new StoreError("not-found");
      preconditions.requireIfMatch({
        ifMatch,
        tenantId: c.settings.tenantId,
        kind: "proposal",
        id: proposalId,
        lockedVersion: p.version,
      });
      const target = f.documents[p.targetDocumentId],
        copy = f.documents[p.submittedDocumentId];
      // DG-136: reconciling merges YAML structurally; a kind compared as
      // text is never parsed as YAML. DG-315: a Markdown document or a
      // presentation merges line by line instead (proposal-merge.mjs).
      // DG-567: a whiteboard never merges on its own (DG-533 K10): its author combines it with
      // the published board in the browser (whiteboard-combine-services.mjs), which the
      // refusal's rule names (MCP keeps refusing it, owner decision 2026-12-04).
      if (target && assetKind(target.kind)?.format === "whiteboard")
        throw Object.assign(new StoreError("invalid-input"), {
          rule: WHITEBOARD_COMBINE_RULE,
        });
      if (target && reconcileMerge(target.kind) === null)
        throw new StoreError("invalid-input");
      // DG-315: the copy is a private copy of the target, or the Personal
      // original the target was published from (it proposes to its Public
      // copy, `publishedAs`).
      if (
        !["submitted", "changes-requested"].includes(p.status) ||
        !(
          copy.visibility === "private" ||
          (copy.publishedAs ?? null) === target.id
        ) ||
        copy.id === target.id ||
        target.publicationId === null ||
        target.publicationId === p.expectedPublicationId
      )
        throw new StoreError("conflict");
      await authorized(tx, actor, state, "publication.read", {
        kind: "publication",
        id: target.publicationId,
      });
      const w = await authorized(tx, actor, state, "document.write", {
          kind: "document",
          id: copy.id,
        }),
        d = w.documents[copy.id],
        head = w.revisions[d.headRevisionId];
      return {
        proposalId,
        targetDocumentId: target.id,
        kind: target.kind,
        submittedDocumentId: copy.id,
        submittedRevisionId: p.submittedRevisionId,
        expectedPublicationId: p.expectedPublicationId,
        currentPublicationId: target.publicationId,
        documentVersion: String(d.version),
        head: {
          id: d.headRevisionId,
          contentHash: head.contentHash,
          reviewBasePublicationId: head.reviewBasePublicationId,
        },
        // DG-574: each chart the target got from the copy, to the copy's own
        // chart it came from: in the copy they are one chart.
        chartIds: mayOwnCharts(copy.kind)
          ? await deliveredCharts(tx, copy.id)
          : {},
      };
    });
  }
  /**
   * DG-567: read-only preparation of combining a stale whiteboard proposal with the board Public
   * holds now. The gates of `reconcilePlan` (the caller is the proposal's author, else the same
   * `not-found` as an unknown ID; the proposal is open, from a private copy or the Personal
   * original, and stale, else `conflict`; the author reads the current publication and writes
   * the copy, else `not-found`), for a whiteboard alone (any other kind is `invalid-input`).
   * `ifMatch` is the proposal's and is checked when given (the combine); the preview reads
   * without it.
   *
   * Answers the three boards: `base`, the publication the copy's head was saved against (the
   * one it was proposed from, unless the author combined since); `ours`, the copy's head (what
   * the author has now, which a resubmission proposes); `theirs`, the current publication. A
   * chart of the copy that was published before is renamed to the copy's own in `base` and
   * `theirs`, as a reconcile does (DG-574). `retiredIds`: what the target's chain retired;
   * `avoidIds`: every ID the copy's chain has seen.
   */
  async function combinePlan(args) {
    closedInput(args, ["actor", "proposalId", "ifMatch"]);
    const { actor, proposalId, ifMatch } = args;
    requireUuid(proposalId);
    if (ifMatch !== undefined) preconditions.validateIfMatch(ifMatch);
    return c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor),
        f = await authorized(tx, actor, state, "proposal.read", {
          kind: "proposal",
          id: proposalId,
        }),
        p = f.proposals[proposalId];
      if (p.authorId !== actor.id) throw new StoreError("not-found");
      if (ifMatch !== undefined)
        preconditions.requireIfMatch({
          ifMatch,
          tenantId: c.settings.tenantId,
          kind: "proposal",
          id: proposalId,
          lockedVersion: p.version,
        });
      const target = f.documents[p.targetDocumentId],
        copy = f.documents[p.submittedDocumentId];
      if (!target || assetKind(target.kind)?.format !== "whiteboard")
        throw new StoreError("invalid-input");
      if (
        !["submitted", "changes-requested"].includes(p.status) ||
        !(
          copy.visibility === "private" ||
          (copy.publishedAs ?? null) === target.id
        ) ||
        copy.id === target.id ||
        target.publicationId === null ||
        target.publicationId === p.expectedPublicationId
      )
        throw new StoreError("conflict");
      const published = async (publicationId) => {
        const g = await authorized(tx, actor, state, "publication.read", {
          kind: "publication",
          id: publicationId,
        });
        return g.revisions[g.publications[publicationId].revisionId].yaml;
      };
      const theirs = await published(target.publicationId);
      const w = await authorized(tx, actor, state, "document.write", {
          kind: "document",
          id: copy.id,
        }),
        d = w.documents[copy.id],
        head = w.revisions[d.headRevisionId],
        basePublicationId =
          head.reviewBasePublicationId ?? p.expectedPublicationId;
      // A copy proposed before the target had a publication has no earlier board to combine
      // from.
      if (basePublicationId === null) throw new StoreError("conflict");
      const base =
        basePublicationId === target.publicationId
          ? theirs
          : await published(basePublicationId);
      const chartIds = mayOwnCharts(copy.kind)
        ? await deliveredCharts(tx, copy.id)
        : {};
      const inCopy = async (text) =>
        Object.keys(chartIds).length
          ? renamedReferences({ kind: target.kind, text, ids: chartIds })
          : text;
      return {
        proposalId,
        status: p.status,
        summary: p.displayMetadata?.summary ?? "",
        proposalEtag: proposalTag(p),
        targetDocumentId: target.id,
        submittedDocumentId: copy.id,
        kind: target.kind,
        expectedPublicationId: p.expectedPublicationId,
        basePublicationId,
        currentPublicationId: target.publicationId,
        documentVersion: String(d.version),
        head: {
          id: d.headRevisionId,
          schemaVersion: head.schemaVersion,
          reviewBasePublicationId: head.reviewBasePublicationId,
        },
        texts: {
          base: await inCopy(base),
          ours: head.yaml,
          theirs: await inCopy(theirs),
        },
        retiredIds: retiredWhiteboardIds(
          await tx.revisions.whiteboardIds(target.headRevisionId),
          theirs,
        ),
        avoidIds: (await tx.revisions.whiteboardIds(d.headRevisionId)) ?? [],
      };
    });
  }
  /** DG-567: the retry identity of a keyed combine, or null without a key. */
  function combineRetry(actor, idempotencyKey, proposalId, input) {
    return submitRetry(
      actor,
      idempotencyKey,
      { proposalId, ...input },
      PROPOSAL_COMBINE_OPERATION,
    );
  }
  /**
   * DG-567: the keyed combine's earlier result, read again as its author: `{ proposal,
   * previousProposalId }`, or null when the key is new (`submittedBefore`'s rules).
   */
  async function combinedBefore(tx, actor, state, retry, locked) {
    if (locked) await tx.idempotency.lockOnly(retry.identity);
    const stored = await tx.idempotency.getBounded({
      ...retry.identity,
      maxBytes: state.readBudget.metadataBytes,
    });
    charge(state, stored.metadataBytes);
    if (!stored.record) return null;
    if (stored.record.fingerprint !== retry.fingerprint)
      throw new StoreError("conflict");
    const { proposalId, previousProposalId } = stored.record.result,
      f = await authorized(tx, actor, state, "proposal.read", {
        kind: "proposal",
        id: proposalId,
      });
    if (f.proposals[proposalId]?.authorId !== actor.id)
      throw new StoreError("not-found");
    return { proposal: authorDto(f.proposals[proposalId]), previousProposalId };
  }
  /**
   * DG-567: a keyed combine replayed before anything is planned, or null. `input` is the
   * validated combine request.
   */
  async function combineReplay(args) {
    closedInput(args, ["actor", "proposalId", "input", "idempotencyKey"]);
    const { actor, proposalId, input, idempotencyKey } = args;
    requireUuid(proposalId);
    const retry = combineRetry(actor, idempotencyKey, proposalId, input);
    if (!retry) return null;
    return c.store.read(async (tx) =>
      combinedBefore(
        tx,
        actor,
        await c.authenticate(tx, actor, { effect: "mutation" }),
        retry,
        false,
      ),
    );
  }
  /**
   * DG-567 (supervisor product call Q3, 2026-12-19): "Combine and propose again" in one write
   * transaction. The stale proposal is withdrawn (a proposal with changes requested cannot be
   * withdrawn and stays as it is), the combined board is saved to the copy (`prepared`, the
   * content services' prepared save; null when the copy's head already is the combination),
   * and that revision is proposed again to the same target, on the current publication, with
   * the stale proposal's summary. A failure anywhere writes nothing: the stale proposal stays
   * open and the copy unchanged. `plan` is `combinePlan`'s answer; a proposal or copy that
   * moved since is `conflict` (the save's) or 412 (the proposal's If-Match). Answers `{
   * proposal, previousProposalId }`; a keyed retry answers the first result again.
   */
  async function combineResubmit(args) {
    closedInput(args, [
      "actor",
      "proposalId",
      "input",
      "ifMatch",
      "idempotencyKey",
      "plan",
      "prepared",
      "requestId",
    ]);
    const { actor, proposalId, input, ifMatch, plan, prepared, requestId } =
      args;
    requireUuid(proposalId);
    preconditions.validateIfMatch(ifMatch);
    commandAudit(actor, "proposal.submit", requestId);
    const commands = config.contentServices?.preparedCommands;
    if (prepared !== null && typeof commands?.execute !== "function")
      throw new StoreError("invalid-input");
    const retry = combineRetry(actor, args.idempotencyKey, proposalId, input);
    return withProjection(
      async (tx, notify) => {
        const state = await c.authenticate(tx, actor);
        if (retry) {
          const earlier = await combinedBefore(tx, actor, state, retry, true);
          if (earlier) return earlier;
        }
        const f = await authorized(tx, actor, state, "proposal.read", {
            kind: "proposal",
            id: proposalId,
          }),
          p = f.proposals[proposalId];
        if (p.authorId !== actor.id) throw new StoreError("not-found");
        if (
          p.targetDocumentId !== plan.targetDocumentId ||
          p.submittedDocumentId !== plan.submittedDocumentId
        )
          throw new StoreError("conflict");
        // The withdrawal first: it takes the document locks in their order (`lock`), and
        // the revision it proposed is free to be proposed again.
        if (p.status === "submitted")
          await decideIn(tx, notify, actor, state, {
            proposalId,
            input: validateRequest("DecisionRequest", {
              decision: "withdraw",
              comment: COMBINED_COMMENT,
            }),
            ifMatch,
            requestId,
          });
        else if (p.status === "changes-requested")
          preconditions.requireIfMatch({
            ifMatch,
            tenantId: c.settings.tenantId,
            kind: "proposal",
            id: proposalId,
            lockedVersion: p.version,
          });
        else throw new StoreError("conflict");
        let submittedRevisionId = plan.head.id;
        if (prepared !== null)
          try {
            submittedRevisionId = (
              await commands.execute(tx, { actor, prepared })
            ).value.id;
          } catch (e) {
            if (e instanceof StoreError && e.code === "precondition-failed")
              throw new StoreError("conflict");
            throw e;
          }
        const proposal = await submitIn(tx, notify, actor, state, {
          asked: structuredClone(
            validateRequest("CreateProposal", {
              targetDocumentId: plan.targetDocumentId,
              submittedDocumentId: plan.submittedDocumentId,
              submittedRevisionId,
              expectedPublicationId: plan.currentPublicationId,
              summary: plan.summary,
            }),
          ),
          retry: null,
          requestId,
        });
        if (retry) {
          const written = await tx.idempotency.putBounded({
            ...retry.identity,
            fingerprint: retry.fingerprint,
            result: {
              version: 1,
              proposalId: proposal.id,
              previousProposalId: proposalId,
            },
            maxBytes: state.readBudget.metadataBytes,
          });
          charge(state, written.metadataBytes);
        }
        return { proposal, previousProposalId: proposalId };
      },
      {
        policyMutation:
          prepared !== null && commands.requiresPolicyMutation(prepared),
      },
    );
  }
  /**
   * DG-567: `earlierProposalIds` (whiteboard-combine-services.mjs) of whiteboard proposal `p`,
   * those `actor` reads; none for any other kind.
   */
  async function earlierProposals(tx, actor, state, p, f) {
    const target = f.documents[p.targetDocumentId ?? ""];
    if (!target || assetKind(target.kind)?.format !== "whiteboard") return [];
    return earlierProposalIds(tx, p.id, async (id) => {
      try {
        await authorized(tx, actor, state, "proposal.read", {
          kind: "proposal",
          id,
        });
        return true;
      } catch (e) {
        if (!(e instanceof StoreError) || INFRASTRUCTURE.has(e.code)) throw e;
        return false;
      }
    });
  }
  /** DG-574: the charts of `sourceId` by the chart each is published as. */
  async function deliveredCharts(tx, sourceId) {
    const ids = {};
    for (const chartId of await tx.documents.ownedChartIds(sourceId)) {
      const chart = await tx.documents.get(chartId);
      if (!chart.deletedAt && (chart.publishedAs ?? null) !== null)
        ids[chart.publishedAs] = chart.id;
    }
    return ids;
  }
  /** DG-574: whether revision `r` pins a chart that belongs to `documentId`. */
  async function pinsOwnCharts(tx, r, documentId) {
    for (const pin of r.dependencies ?? [])
      if (ownedBy(await documentRow(tx, pin.documentId), documentId))
        return true;
    return false;
  }
  /**
   * DG-574: `text`, of a document of `kind`, with its references to the
   * documents of `ids` (ID to ID) naming the others.
   */
  async function renamedReferences({ kind, text, ids }) {
    return (await referenceEngine(kind)).rewriteWsRefs(text, ids).text;
  }
  /**
   * DG-259 (owner decision 2026-10-31): appends `entryText`, the release text
   * of catalog entry `key`, to the published Public/Catalog file of `vendor`
   * when that file has no `key` entry, as its next revision published by
   * `actor` (the administrator the starter products are seeded as) through
   * `publishServerRevision`, with `details` in every audit row. Another entry
   * is never rewritten or reordered. Returns `{ result }`: `unconverted` (no
   * published file: the startup correction adds the entry to the source),
   * `present` (the key is there, any text), `unreadable` (a file the text
   * cannot be appended to) or `published`. A concurrent change fails the
   * transaction (`conflict`, `precondition-failed`) and writes nothing.
   * Internal: no route and no MCP tool reaches it.
   */
  async function addCatalogEntry(args) {
    closedInput(args, [
      "actor",
      "vendor",
      "key",
      "entryText",
      "details",
      "requestId",
    ]);
    const { actor, vendor, key, entryText, details, requestId } = args;
    commandAudit(actor, "publication.approve", requestId);
    const profile = await preparation.prepareCompatibility(),
      changes = { catalog: false };
    const result = await withProjection(async (tx) => {
      const state = await c.authenticate(tx, actor);
      const holder = await tx.catalogs.holder({
        format: "atlas-catalog-v1",
        role: "vendor",
        vendor,
      });
      if (holder === null) return { result: "unconverted" };
      await lock(tx, actor, state, [holder]);
      const projection = await tx.catalogs.projection(holder);
      if (!projection?.registered || projection.text === null)
        return { result: "unconverted" };
      const present = hasCatalogEntry(projection.text, key);
      if (present) return { result: "present" };
      const edit = (from) => {
        const next = withCatalogEntry(from, key, entryText);
        return next === from ? null : next;
      };
      const text = present === null ? null : edit(projection.text);
      if (text === null) return { result: "unreadable" };
      const pub = await publishServerRevision(tx, actor, state, {
        documentId: holder,
        text,
        summary: `Catalog entry ${key} for the starter products`,
        details,
        changes,
        requestId,
        profile,
        redraft: edit,
      });
      return { result: pub ? "published" : "unconverted" };
    });
    if (changes.catalog) catalogChanged();
    return result;
  }
  return {
    submit,
    decide,
    approve,
    publishFolderSystem,
    mergePreview,
    proposalCharts,
    proposal,
    reconcilePlan,
    renamedReferences,
    // DG-567: combining a stale whiteboard proposal (whiteboard-combine-services.mjs).
    combinePlan,
    combineReplay,
    combineResubmit,
    // DG-181: the in-transaction publication core the folder publication
    // services publish each item with; not a transport operation.
    publishDocumentProposal,
    // DG-315: a Personal part's Public document for a folder publication.
    twinPublication,
    // DG-574: a document's own chart, published with its folder.
    ownChartPublication,
    // DG-258: the in-transaction server publication of a catalog file's next
    // revision; not a transport operation (exposed for DG-443's bound test).
    publishServerRevision,
    // DG-547: a theme package version the package backfill publishes; not a transport
    // operation.
    publishPackageVersion,
    // DG-557: one document of a folder publication; not a transport operation.
    folderItemCharts,
    // DG-259: the starter products' catalog entry; not a transport operation.
    addCatalogEntry,
    // Owner decision 2026-11-04: a save in Public publishes; not a transport operation.
    publishPublicHead,
    publishSavedOwned,
    publishUnpublishedPublic,
  };
}
