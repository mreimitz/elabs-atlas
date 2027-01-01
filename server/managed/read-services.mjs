import { isRefusal, StoreError } from "./store-errors.mjs";
import { brandOf } from "./brand-mode.mjs";
import {
  normalizeTag,
  SEARCH_TAG_TERMS,
  searchTagTerms,
  suggestionKey,
  tagKey,
} from "./tag-text.mjs";
import { IdentityError, sessionAccess } from "./identity.mjs";
import {
  administratorMemoKey,
  recheckServiceSession,
  roleMapsFor,
} from "./service-context.mjs";
import { firstLoaded, ROLE_MAP_FOLDERS } from "./role-map-cache.mjs";
import {
  authorizePublicationApprover,
  evaluatePolicy,
  draftAccess,
  effectiveDocumentAccess,
  designAreaViewer,
  effectiveFolderAccess,
  folderReadable,
} from "./policy.mjs";
import * as project from "./projections.mjs";
import {
  createFactsLoader,
  createAdministratorAuthority,
  bindAdministratorEvidence,
  touchesPublicArea,
  normalizeFactsConfig,
  closedInput,
  requireUuid,
  factFailure,
} from "./facts.mjs";
import {
  attachProfiles,
  attachTags,
  EVERYONE_SIGNED_IN_NAME,
  folderDto,
  PUBLIC_AREA_CHILDREN,
  withProfile,
} from "./folder-services.mjs";
import { aggregateEtag } from "./preconditions.mjs";
import {
  loadPackageEntries,
  PACKAGE_MEMBER_KINDS,
  parsePackage,
} from "./design-packages.mjs";
import { MAX_DESIGN_PUBLICATIONS } from "./design-resolution.mjs";
import { DESIGN_KINDS } from "./design-versions.mjs";
import { followerReader } from "./design-impact.mjs";
import {
  BASE_SYSTEM,
  loadDesignHome,
  loadDesignSystemNames,
  systemDetail,
  systemSummary,
} from "./design-systems.mjs";
import { designMdOf } from "./design-md.mjs";
import {
  BrandPackTooLargeError,
  brandPackOf,
  brandPackSources,
  designCssOf,
  designTokensOf,
  DESIGN_EXPORT_FORMATS,
  MAX_BRAND_PACK_BYTES,
} from "./design-export.mjs";
import { withPackageMembers } from "./package-plan.mjs";
import {
  documentSharing,
  folderSharing,
  nameSharing,
} from "./sharing-summary.mjs";
import {
  curatedRootSlot,
  CURATED_ROOT_SLOTS,
  DESIGN_AREA_CHILDREN,
} from "./area-slots.mjs";
import {
  documentFields,
  ownerField,
  publishedItemTimes,
} from "./item-fields.mjs";
import {
  AREAS,
  CANDIDATES,
  MAX_HITS,
  MAX_WORDS,
  OVERFETCH,
  PAGE_MAX,
  PART_TYPES,
  STATEMENT_MS,
  compileStatement,
  compiledQuery,
  evidenceStatement,
  hitState,
  partLink,
  rankedPosition,
  rankedStages,
  referenceStatement,
  boundedLeg,
  searchDateRange,
  withoutHiddenCorrection,
  timelineOf,
  facetCounts,
  typedTerms,
  usedInStatement,
} from "./search-query.mjs";
import {
  assembleRenderSnapshot,
  scopedRenderMembers,
  compareExactTexts,
  compareScopedSnapshots,
} from "./snapshot-assembly.mjs";
import {
  createChartHistory,
  placedIn,
  PLACEHOLDERS,
  RECORDED,
  withConvertedCharts,
} from "./chart-history.mjs";
import {
  EXCLUDE_IDS_MAX,
  READ_BUDGET_COUNTERS,
  titlePosition,
} from "./repositories/read-models.mjs";
import { CursorError } from "./cursors.mjs";
import { unfinishedSlides } from "./story-save-problems.mjs";
import { earlierProposalIds } from "./whiteboard-combine-services.mjs";
import {
  documentDesigns,
  folderDesigns,
  optionalDesign,
  singleDocumentDesign,
} from "./listing-designs.mjs";
import {
  commentQueryWords,
  createCommentSearch,
  searchCommentsAside,
} from "./comment-search.mjs";

export class ManagedReadError extends StoreError {
  constructor(code, options) {
    super(code, options);
    this.name = "ManagedReadError";
    this.code = code;
  }
}
/**
 * A scan page examines at most this many candidates per allowed page item
 * budget (`readBudget.candidates`), so hidden candidates cannot make one
 * request unbounded; a stop here is a budget stop with a continuation.
 */
export const SCAN_EXAMINE_FACTOR = 4;
/**
 * DG-111 step 6: full-text search matches at most this much authorized text
 * per page (UTF-16 units of title plus YAML; the first matched document of a
 * page always fits). One revision is at most 2,000,000 UTF-8 bytes, so a page
 * never matches more than one maximum-size document's worth of text however
 * small or many its documents are; the matcher's cost is linear in it.
 */
export const SEARCH_MATCH_BUDGET = 2000000;
/**
 * DG-245: a listing decides the caller's role in every folder of the tenant
 * up to this many folders (`folderRoles`); a larger tenant's listings examine
 * every candidate, as before. DG-337: one constant for every tree read
 * (`role-map-cache.mjs`), re-exported here.
 */
export { ROLE_MAP_FOLDERS };
/**
 * DG-337: an area page (`personal`, `public`, `catalogArea`, `designArea`)
 * tells its caller, under this non-enumerable key, whether the area was
 * complete in the page's own transaction: true when its root and every
 * fixed child exist, false when one is missing, absent when it could not
 * tell without extra statements (a tenant past the cached tree). The
 * personal adapter skips the provisioning check while it holds. Never part
 * of a response.
 */
export const AREA_COMPLETE = Symbol("atlas.area-complete");

/**
 * DG-245: the most query words the search index selects candidates for; the
 * content engine's matcher (`SEARCH_MAX_WORDS`) refuses more anyway.
 */
const SEARCH_INDEX_MAX_WORDS = 16;
/**
 * DG-480: the arguments only a ranked search (`ranked: true`) takes
 * (contract 3, section 2).
 */
const RANKED_SEARCH_KEYS = Object.freeze([
  "ranked",
  "objective",
  "mode",
  "literal",
  "typing",
  "partTypes",
  "target",
  "area",
  "tags",
  "dateField",
  "from",
  "to",
  "sort",
]);
/** DG-480: at most this many characters of a part's label. */
const SEARCH_LABEL_MAX = 200;
/** A stored document kind, as search's `kinds` take it. */
const STORED_KIND = /^[a-z][a-z0-9-]{0,63}$/;
const oneOf = (value, values) =>
  value === undefined || values.includes(value)
    ? value
    : factFailure("invalid-input");
const flag = (value) =>
  value === undefined || value === true
    ? value === true
    : factFailure("invalid-input");
/** A list of 1 to `max` distinct strings, each passing `ok`. */
function distinctList(value, max, ok) {
  if (value === undefined) return undefined;
  if (
    !Array.isArray(value) ||
    value.length < 1 ||
    value.length > max ||
    new Set(value).size !== value.length ||
    value.some((item) => typeof item !== "string" || !ok(item))
  )
    factFailure("invalid-input");
  return value;
}
/**
 * DG-480: a ranked search's arguments, validated (contract 3, section 2).
 * The old find's second pass (`withoutTitleHits`, `excludeIds`) belongs to
 * the old search only. DG-481: the MCP find's `withoutComments` (it returns
 * no comment threads) and `folderPaths` (contract 3 section 2, "stays")
 * come with a ranked search too.
 */
function rankedArguments(input) {
  for (const key of ["withoutTitleHits", "excludeIds"])
    if (input[key] !== undefined) factFailure("invalid-input");
  for (const key of ["withoutComments", "folderPaths"]) flag(input[key]);
  const objective = oneOf(input.objective, ["find", "jump", "reference"]);
  const partTypes = distinctList(input.partTypes, 8, (t) =>
    PART_TYPES.includes(t),
  );
  if (partTypes && objective !== "reference") factFailure("invalid-input");
  // DG-515: the document a reference is written into, objective
  // `reference` only, as `partTypes`.
  if (input.target !== undefined && objective !== "reference")
    factFailure("invalid-input");
  // A date-only `to` keeps its whole day (`toBefore`, contract 3).
  const range = searchDateRange(input.from, input.to);
  if (!range) factFailure("invalid-input");
  return {
    objective: objective ?? "find",
    mode: oneOf(input.mode, ["all", "any"]) ?? "all",
    literal: flag(input.literal),
    typing: flag(input.typing),
    titleOnly: flag(input.titleOnly),
    partTypes,
    target: input.target === undefined ? undefined : requireUuid(input.target),
    area: oneOf(input.area, AREAS),
    tags:
      distinctList(input.tags, SEARCH_TAG_TERMS, (t) => t.length <= 160) ?? [],
    dateField: oneOf(input.dateField, ["updated", "created"]) ?? "updated",
    ...range,
    sort: oneOf(input.sort, ["relevance", "updated"]) ?? "relevance",
    kinds: distinctList(input.kinds, 16, (k) => STORED_KIND.test(k)),
    withinFolderId:
      input.withinFolderId === undefined
        ? undefined
        : requireUuid(input.withinFolderId),
  };
}
/**
 * DG-480 (A5): the old search's input of a ranked search's arguments. Its
 * `tags` reach it as `tag:` terms (`legacySearch`); `area`, `dateField`,
 * `from`, `to`, `sort` and `mode` it ignores (contract 1.45.0). DG-481: the
 * MCP find's `folderPaths` and `withoutComments` reach it as given.
 */
function legacyInput(input) {
  const out = {};
  for (const key of [
    "actor",
    "query",
    "titleOnly",
    "kinds",
    "withinFolderId",
    "folderPaths",
    "withoutComments",
    "position",
    "limit",
  ])
    if (input[key] !== undefined) out[key] = input[key];
  if (out.position === undefined) out.position = null;
  return out;
}
/**
 * DG-281: a scan with `skipMissing` skips a candidate whose facts load finds a
 * record gone (the store's own `not-found`, e.g. a proposal whose target or
 * submitted document is in the Trash) as silently as a denied one. Policy
 * refusals (`ManagedReadError`) and every other failure still fail the page.
 * DG-570: the document scans (lists, search, by kind) skip the same way, so a
 * published design draft whose design went to the Trash no longer fails its
 * author's lists.
 */
const missingRecord = (e) => e?.name === "StoreError" && e.code === "not-found";
/** `toItem` of a policy scan: end the page before this candidate. */
const SCAN_DEFER = Symbol("scan-defer");
/** Policy denials a scan skips silently; any other refusal fails the page. */
const SCAN_SKIPPED_DENIALS = Object.freeze([
  "forbidden",
  "not-found",
  "invalid-scope",
  "dependency-denied",
  "audience-unproven",
]);
/**
 * G-REVOCATION: policy actions that change state or release data (saves,
 * approvals, publication, grant changes, restores, exports and downloads).
 * During directory-outage grace the service context refuses every one of
 * them, so Session v2 reports each as `{allowed:false, reason:"unavailable"}`
 * while the session is read-only. Outside grace they are omitted: write
 * authority is per resource and never asserted session-wide.
 */
export const READ_ONLY_REFUSED_CAPABILITIES = Object.freeze([
  "folder.create",
  "folder.manage",
  "resource.move",
  "document.create",
  "document.write",
  // DG-584: adding, changing and deleting a table's rows (table-row-services.mjs).
  "table.rows.write",
  "document.delete",
  "document.restore",
  "document.owner.manage",
  "copy.create",
  "proposal.submit",
  "proposal.decide",
  "publication.approve",
  "history.restore",
  "asset.write",
  "export.create",
  "export.download",
  "recovery.reassign",
  "component.write",
  "catalog.write",
]);
const subject = (s) => ({ id: s.id, displayName: s.displayName });
const pick = (s, keys) => Object.fromEntries(keys.map((k) => [k, s[k]]));
// `canEdit: false` marks a draft the caller reads only as a reader of a
// Personal folder (owner decision 2026-10-24); authors get no flag.
/** DG-629: the kinds whose draft may be a copy that records its source. */
const COPYABLE_KINDS = new Set([...DESIGN_KINDS, "design-package"]);
const documentModel = (d, facts, view = "author") => ({
  ...documentFields(d, facts),
  ...(view === "reader" ? { canEdit: false } : {}),
});
function safeNumber(value) {
  if (
    !/^[1-9][0-9]*$/.test(String(value)) ||
    BigInt(value) > BigInt(Number.MAX_SAFE_INTEGER)
  )
    factFailure();
  return Number(value);
}
/**
 * DG-590: the operation of a read that answers a document's title and place
 * only, never its text or anything made of it: a form's text is not for
 * everybody who may read the form (policy.mjs `formText`).
 */
const IDENTITY_ONLY = Object.freeze({ identityOnly: true });
const policyDecision = (facts, actor, now, action, resource, operation = {}) =>
  evaluatePolicy({ facts, actor, now, action, resource, operation });
function requireAllowed(decision) {
  if (!decision.allowed)
    throw new ManagedReadError(
      [
        "forbidden",
        "not-found",
        "invalid-scope",
        "dependency-denied",
        "audience-unproven",
      ].includes(decision.code)
        ? "not-found"
        : decision.code === "authentication-required"
          ? decision.code
          : "unavailable",
    );
}
const hintOf = (d) => ({
  allowed: d.allowed,
  reason: d.allowed
    ? "allowed"
    : [
          "forbidden",
          "not-found",
          "authentication-required",
          "gate-closed",
          "stale-base",
        ].includes(d.code)
      ? d.code
      : "unavailable",
});
function hints(facts, actor, now, resource, actions, operation = {}) {
  return Object.fromEntries(
    actions.map((action) => [
      action,
      hintOf(policyDecision(facts, actor, now, action, resource, operation)),
    ]),
  );
}
/**
 * DG-610: what a review says about approving proposal `proposalId`: the policy's hint, except that
 * `stale-base` is said only to someone who may otherwise approve it while it waits. The policy
 * compares the base before it asks who is asking, so without this everyone would be told
 * `stale-base`, and a page could not tell an approver, whose approval the server may merge
 * (DG-315), from anyone else. Advice only: `allowed` stays false and the approval decides again.
 */
export function approvalHint(facts, actor, now, proposalId) {
  const hint = hintOf(
    policyDecision(facts, actor, now, "publication.approve", {
      kind: "proposal",
      id: proposalId,
    }),
  );
  if (hint.reason !== "stale-base") return hint;
  // As the policy answers for a decided proposal whose base is current.
  if (facts.proposals[proposalId].status !== "submitted")
    return { allowed: false, reason: "forbidden" };
  const approver = authorizePublicationApprover({
    actor,
    proposalId,
    facts,
    now,
  });
  return approver.allowed ? hint : hintOf(approver);
}
const publicPublication = (p) => ({
  id: p.id,
  documentId: p.documentId,
  number: safeNumber(p.number),
  revisionId: p.revisionId,
  author: subject(p.author),
  approver: subject(p.approver),
  createdAt: p.createdAt,
  rendererVersion: p.rendererVersion,
  displayMetadata: { ...p.displayMetadata },
});
const reviewProposal = (p, facts, actor, now) =>
  project.reviewProposalModel(p, facts, folderReadable(p, facts, actor, now));
/**
 * The `PublishedItemModel` of publication `p`. Its times are the document's
 * creation and the published revision's time, never the draft's last edit
 * (DG-153): the policy read of `publication.read` loaded that revision.
 */
export const publishedItem = (p, facts) => {
  const d = facts.documents[p.documentId],
    r = facts.revisions?.[p.revisionId];
  return {
    target: {
      ...pick(d, ["id", "folderId", "kind"]),
      ...publishedItemTimes(
        d,
        r?.documentId === p.revisionDocumentId ? r : undefined,
      ),
    },
    owner: subject(facts.subjects[d.ownerId]),
    publication: {
      id: p.id,
      number: safeNumber(p.number),
      createdAt: p.createdAt,
    },
    displayMetadata: { ...p.displayMetadata },
  };
};
export function visibleFolderId(facts, actor, now, id) {
  return id !== null &&
    policyDecision(facts, actor, now, "folder.read", {
      kind: "folder",
      id,
    }).allowed
    ? id
    : null;
}
/** `{ id, name }` of folder `id` when `actor` may read it by `facts`, else null (DG-611). */
export function readableFolder(facts, actor, now, id) {
  return visibleFolderId(facts, actor, now, id) === null
    ? null
    : { id, name: String(facts.folders[id].name) };
}
/**
 * DG-331: the display path of folder `id`, which `actor` may read, from
 * `facts`: its name and each readable ancestor's, root first, up to the
 * first ancestor they may not read or the facts do not hold. Their own
 * Personal root reads "Personal", as workspace_tree names it.
 */
export function visibleFolderPath(facts, actor, now, id) {
  const names = [];
  const seen = new Set();
  for (let at = id; at !== null && names.length < 64 && !seen.has(at);) {
    seen.add(at);
    const folder = facts.folders?.[at];
    if (
      !folder ||
      !policyDecision(facts, actor, now, "folder.read", {
        kind: "folder",
        id: at,
      }).allowed
    )
      break;
    names.unshift(
      folder.parentId === null && folder.personalOwnerId === actor.id
        ? "Personal"
        : String(folder.name),
    );
    at = folder.parentId;
  }
  return names.join("/");
}
function accessModel(
  facts,
  actor,
  now,
  folderId,
  resource,
  actions,
  operation = {},
) {
  // DG-301: a document's role includes its own grants (asset sharing).
  const access =
    resource?.kind === "document"
      ? effectiveDocumentAccess({ facts, actor, now, documentId: resource.id })
      : effectiveFolderAccess({ facts, actor, now, folderId });
  requireAllowed(access);
  return {
    role: access.role,
    boundaryId: visibleFolderId(facts, actor, now, access.boundaryId),
    capabilities: hints(facts, actor, now, resource, actions, operation),
  };
}
// The folder whose access a review reports: the target document's, or for a
// folder proposal (DG-128) the created document's once approved, else the
// target folder when the reader may read it, else the submitted document's
// (the author's own; the folder may have been deleted since submission).
function reviewFolderId(facts, actor, now, p) {
  if (p.targetDocumentId !== null)
    return facts.documents[p.targetDocumentId].folderId;
  if (p.createdDocumentId !== null)
    return facts.documents[p.createdDocumentId].folderId;
  return folderReadable(p, facts, actor, now)
    ? p.targetFolderId
    : facts.documents[p.submittedDocumentId].folderId;
}
/** The caller's draft access to `d` ("author" or "reader"), else not-found. */
function authoringExists(facts, actor, now, d) {
  const access = effectiveDocumentAccess({
    facts,
    actor,
    now,
    documentId: d.id,
  });
  requireAllowed(access);
  const view = draftAccess(access, d, actor.id);
  if (view === null) throw new ManagedReadError("not-found");
  return view;
}
/**
 * The read services' refusal for a failure inside their transaction: a
 * projection over its size or complexity bound is capacity, anything else
 * goes on to `readFailure`.
 */
function projectionFailure(e) {
  if (
    e instanceof project.ProjectionValidationError &&
    /(?:package-bytes|utf8-bytes|source-bytes|complexity)/.test(e.message)
  )
    return new ManagedReadError("capacity-exceeded");
  return e;
}
/** DG-547: the most theme packages the Design area lists. */
const MAX_AREA_PACKAGES = 100;
/** DG-603: the most document IDs one set read (`documents.prefetchRecords`) takes. */
const DESIGN_SET_IDS = 1000;
/**
 * DG-625: the kind of design each Design section lists for the overview
 * (`include: "designs"`), as the page filters them (src/design/design-source.ts
 * `SECTION_KINDS`); any other folder of the area lists none.
 */
const SECTION_DESIGN_KIND = Object.freeze({
  "design-themes": "theme",
  "design-stories": "story-template",
  "design-documents": "document-design",
});
/** DG-625: the most designs one section answers there, as the page asks. */
const SECTION_DESIGN_LIMIT = 100;
/** DG-547: package version `publicationId`'s designs among `rows`, the theme first. */
const releaseMembers = (rows, publicationId) =>
  rows
    .filter((row) => row.publicationId === publicationId)
    .sort(
      (a, b) =>
        PACKAGE_MEMBER_KINDS.indexOf(a.kind) -
        PACKAGE_MEMBER_KINDS.indexOf(b.kind),
    )
    .map(({ publicationId: _of, memberPublicationId, ...member }) => ({
      ...member,
      publicationId: memberPublicationId,
    }));
/** The read services' public refusal (`ManagedReadError`) for any failure. */
function readFailure(e) {
  if (e instanceof ManagedReadError) return e;
  if (e instanceof IdentityError || e.code === "authentication-required")
    return new ManagedReadError("authentication-required");
  if (e.code === "read-budget-exceeded")
    return new ManagedReadError("capacity-exceeded");
  if (e.code === "invalid-input") return new ManagedReadError("invalid-input");
  if (e.code === "not-found") return new ManagedReadError("not-found");
  // The cause names the failure in the `request-failed` log and the
  // public sentence (`publicError`); it never reaches a response itself.
  return new ManagedReadError("unavailable", { cause: e });
}
/**
 * DG-337: the refusal `revisionAuthors` gives for a failure of its author
 * projection, for a caller that projects the author in its own transaction
 * (`historyServices.revisionWithAuthor`), so the class and code stay the
 * read services' own.
 */
export const revisionAuthorFailure = (e) => readFailure(projectionFailure(e));
/**
 * The author (SubjectDisplay) of `revisionId` of `documentId`, from `facts`
 * of a `history.read` load of that revision for `actor` in `tx`: the
 * caller's draft access is required again, and the author's subject is read
 * under `metadataBytes` (the session's metadata budget).
 */
export async function revisionAuthorIn(
  tx,
  { facts, actor, now, tenantId, documentId, revisionId, metadataBytes },
) {
  authoringExists(facts, actor, now, facts.documents[documentId]);
  const revision = facts.revisions[revisionId];
  if (!revision || revision.documentId !== documentId)
    throw new ManagedReadError("not-found");
  const reads = tx.readModels.withMetadataBudget({ maxBytes: metadataBytes });
  return project.validateManagedModel(
    "SubjectDisplay",
    subject(
      await reads.subjects.get({
        tenantId,
        id: requireUuid(revision.actorId),
      }),
    ),
  );
}
/**
 * DG-624: a ranked search's step clock. Each mark tells `report(step, ms)`
 * the time since the previous mark (the first, since the clock was made).
 * Undefined when `report` is, so a search without one pays one check per
 * step and nothing else.
 */
export function searchStepTimer(report) {
  if (report === undefined) return undefined;
  let last = performance.now();
  return (step) => {
    const at = performance.now();
    report(step, at - last);
    last = at;
  };
}
/** Protected service methods are internal, not HTTP handlers. The callback
 * completes session recheck, authorization and A1 projection under one lock. */
export function createManagedReadServices(config) {
  const {
    store,
    clock = Date.now,
    administratorEvidence,
    // DG-111 step 6: the private content engine (its search matcher).
    loadEngine,
    searchMatchBudget = SEARCH_MATCH_BUDGET,
    // DG-216: a search's first page also finds comment threads. `false`
    // leaves them out, as before; tests compare the two.
    searchComments = true,
    commentSearchService,
    // Replaces the facts loader in tests, as in `createServiceContext`.
    factsLoader,
    // DG-337: the tree and role map cache of the process (composition).
    roleMaps = roleMapsFor(config.store),
    // DG-510: where a failed sharing names read is logged.
    logger = (entry) => console.log(JSON.stringify(entry)),
    // DG-628: the brand pack's byte bound (tests pass a small one).
    brandPackLimit = MAX_BRAND_PACK_BYTES,
    // DG-624: `searchSteps(step, ms)`, given only by the timing script
    // (scripts/search-timing.mjs), is told how long each step of a ranked
    // search took (`searchStepTimer`). Off by default; a request can never
    // turn it on, and it changes nothing a search reads or answers.
    searchSteps,
    ...rest
  } = config;
  if (
    !Number.isSafeInteger(brandPackLimit) ||
    brandPackLimit < 1 ||
    typeof searchComments !== "boolean" ||
    (searchSteps !== undefined && typeof searchSteps !== "function") ||
    typeof roleMaps?.roleMap !== "function" ||
    !Number.isSafeInteger(roleMaps?.maxFolders)
  )
    factFailure("invalid-input");
  const settings = normalizeFactsConfig(rest),
    authenticatedBudgets = new WeakMap(),
    // DG-337: the folder IDs `prefetchedTree` returned, by read transaction.
    treesByRequest = new WeakMap(),
    // DG-337: the cached access tree (`requestTree`), by read transaction.
    snapshotsByRequest = new WeakMap(),
    // Administrator evidence per actor and time, for one request.
    evidenceByRequest = new WeakMap(),
    // Session v2 deployment role: administrator group membership (the
    // optional G-RESTRICTED-ADMIN seam; default none) or an active Atlas
    // administrator grant, read in the session transaction.
    administrators = createAdministratorAuthority({
      tenantId: settings.tenantId,
      groupEvidence: administratorEvidence,
    }),
    // DG-216: the comment threads a search's first page also finds.
    // `commentSearchService` replaces it in tests (a failing or slow one).
    commentSearch =
      commentSearchService ??
      createCommentSearch({
        store,
        clock,
        administratorEvidence,
        roleMaps,
        // DG-486: the snippet's marked ranges.
        loadEngine,
        ...rest,
      });
  const budgetFor = (tx) => authenticatedBudgets.get(tx) ?? settings.readBudget;
  const guard = async (fn) => {
    try {
      return await fn();
    } catch (e) {
      throw readFailure(e);
    }
  };
  // DG-337 (owner decision 2026-11-11): `withinRead(tx, actor, now, answer)`,
  // when given, runs in the same read transaction once `fn` has built its
  // answer; the Shared page places that answer's folders there. A
  // statement that fails aborts the transaction, so nothing of the answer
  // may read after it. Should it throw, the read rejects with that
  // failure although the answer was built; the Public page's hook
  // (`publicStarterCheck`) never throws, so a failed starter read leaves
  // the page's answer as it is and the delivery reads its facts itself.
  // DG-624: `step`, a ranked search's step clock (`searchStepTimer`), marks
  // the transaction's start, the session check and the commit.
  const execute = (input, keys, fn, withinRead, step) =>
    guard(async () => {
      closedInput(input, keys);
      if (withinRead !== undefined && typeof withinRead !== "function")
        throw new ManagedReadError("invalid-input");
      const answer = await store.read(async (tx) => {
        step?.("begin");
        const now = clock();
        if (input.actor?.tenantId !== settings.tenantId)
          throw new ManagedReadError("authentication-required");
        const authenticated = await recheckServiceSession(
          tx,
          input.actor,
          settings,
          now,
        );
        step?.("session");
        authenticatedBudgets.set(tx, authenticated.readBudget);
        evidenceByRequest.set(tx, new Map());
        try {
          const answer = await fn(tx, input.actor, now);
          await withinRead?.(tx, input.actor, now, answer);
          return answer;
        } catch (e) {
          throw projectionFailure(e);
        } finally {
          authenticatedBudgets.delete(tx);
          evidenceByRequest.delete(tx);
        }
      });
      step?.("commit");
      return answer;
    });
  // Facts that reach the Public area get the actor's administrator evidence
  // bound (when there is any), so the policy's Public rule can tell an
  // administrator (folder-owner there) from everyone else (reader at most).
  async function bindPublicAreaAdministrator(tx, facts, actor, now, action) {
    if (facts.administrator !== undefined || !touchesPublicArea(facts)) return;
    // Read once per request (null when there is none): a page of Public
    // items asked for it, and the directory group behind it, per item.
    const evidence = await administratorFor(tx, actor, now);
    if (evidence) bindAdministratorEvidence(facts, { action, evidence });
    return facts;
  }
  // The actor's administrator evidence (null when there is none), read once
  // per request and keyed by all of the actor's evidence (DG-337).
  async function administratorFor(tx, actor, now) {
    const known = evidenceByRequest.get(tx),
      key = administratorMemoKey(actor, now);
    let evidence = known?.get(key);
    if (evidence === undefined) {
      evidence = await administrators.evidence(tx, { actor, now });
      known?.set(key, evidence ?? null);
    }
    return evidence ?? null;
  }
  /**
   * Every transaction-bound facts load of this module goes through here, so
   * no read (single, scan candidate, filter or render) decides a Public-area
   * folder without the administrator evidence the policy's Public rule needs.
   */
  async function factsFor(
    tx,
    actor,
    now,
    action,
    resource,
    operation = {},
    readBudget = budgetFor(tx),
  ) {
    // DG-337: the tree's access shape of this read transaction's epoch
    // (`roleMaps`, cached across requests) answers each load's ancestry
    // and area walks and lets a folder be read with its ancestry as one
    // set; without the cached tree read (`folders.accessTree`) each folder
    // is walked and read on its own (the differential suite compares the
    // two).
    const facts = await (
      factsLoader ??
      createFactsLoader({
        ...settings,
        readBudget,
        sharedReads: true,
        treeCache: roleMaps,
      })
    ).load(tx, { actor, now, action, resource, operation });
    await bindPublicAreaAdministrator(tx, facts, actor, now, action);
    return facts;
  }
  async function load(tx, actor, now, action, resource, operation = {}) {
    const facts = await factsFor(tx, actor, now, action, resource, operation);
    requireAllowed(
      policyDecision(
        facts,
        actor,
        now,
        action,
        resource?.kind === "document" && !resource.revisionId
          ? {
              ...resource,
              revisionId: facts.documents[resource.id].headRevisionId,
            }
          : resource,
        operation,
      ),
    );
    return facts;
  }
  const rootFor = (facts, scope) =>
    scope.type === "revision"
      ? facts.revisions[scope.revisionId]
      : scope.type === "publication"
        ? facts.revisions[facts.publications[scope.publicationId].revisionId]
        : facts.revisions[
            facts.proposals[scope.proposalId].submittedRevisionId
          ];
  /**
   * DG-110: the document a snapshot component's `source` may name for this
   * actor, or null. Evaluated per component in this read transaction; reading
   * the containing closure is never enough on its own.
   *
   * - Revision pin: the ordinary `history.read` decision on the exact pinned
   *   revision (the check `GET /documents/{id}/revisions/{revisionId}/snapshot`
   *   makes) names that revision's own document.
   * - Publication pin: the ordinary `publication.read` decision on that exact
   *   publication (the check `GET /publications/{id}` makes) names the
   *   publication's target document, as the Publication itself does. The
   *   document that holds the published revision (possibly a private copy) is
   *   never named, so no reader learns a copy's ID.
   *
   * Any denial or missing fact omits the source.
   */
  const componentSource = (facts, actor, now) => (member) => {
    if (member.publicationId) {
      const p = facts.publications?.[member.publicationId];
      return p &&
        p.revisionId === member.revision.id &&
        policyDecision(facts, actor, now, "publication.read", {
          kind: "publication",
          id: p.id,
        }).allowed === true
        ? { documentId: p.documentId }
        : null;
    }
    return policyDecision(facts, actor, now, "history.read", {
      kind: "document",
      id: member.revision.documentId,
      revisionId: member.revision.id,
    }).allowed === true
      ? { documentId: member.revision.documentId }
      : null;
  };
  const snapshot = (facts, scope, actor, now, unavailable = null) =>
    assembleRenderSnapshot({
      scope,
      selectedRoot: rootFor(facts, scope),
      authorizedClosure: facts,
      componentSource: componentSource(facts, actor, now),
      unavailable,
    });
  /**
   * DG-557: `projected`, the `RenderSnapshot` of `scope`, with the old charts
   * of an earlier revision converted. After the projection, whose checks of
   * the text against its hash are on the stored text. A publication's reader
   * may not know the document's present title, so its own stands for it; a
   * proposal's text has the title it was submitted with, where one is recorded.
   * Only a revision read by its own history's reader names the recorded
   * charts: who reads a publication or a proposal may not read the draft.
   */
  const convertedOf = (
    facts,
    scope,
    charts,
    keep = scope.type === "revision" ? RECORDED : PLACEHOLDERS,
  ) => {
    const root = rootFor(facts, scope),
      p =
        scope.type === "publication"
          ? facts.publications[scope.publicationId]
          : null,
      d = facts.documents[p?.documentId ?? root.documentId],
      submitted =
        scope.type === "proposal"
          ? facts.proposals[scope.proposalId].displayMetadata?.title
          : null;
    return charts.convert(
      p
        ? { ...d, title: p.displayMetadata?.title ?? "" }
        : submitted
          ? { ...d, title: submitted }
          : d,
      root,
      keep,
    );
  };
  const withCharts = async (tx, facts, scope, projected) =>
    withConvertedCharts(
      "RenderSnapshot",
      projected,
      await convertedOf(facts, scope, createChartHistory(tx)),
    );
  /**
   * DG-557: a review with its earlier version's charts converted, and the
   * comparison made of the texts as answered. Each side by itself, as a
   * comparison of two revisions. A chart of the published side is named as
   * the recorded one only where the proposed text places that same chart: a
   * chart nobody changed then reads as unchanged, and the published side says
   * nothing about the draft that the proposed side does not.
   */
  async function reviewWithCharts(tx, facts, review, kind) {
    const charts = createChartHistory(tx),
      side = async (name, scope, keep) =>
        withConvertedCharts(
          "RenderSnapshot",
          review[name],
          await convertedOf(facts, scope, charts, keep),
        );
    const submitted = await side(
      "submitted",
      { type: "proposal", proposalId: review.proposal.id },
      PLACEHOLDERS,
    );
    const base =
      review.base &&
      (await side(
        "base",
        {
          type: "publication",
          publicationId: review.proposal.expectedPublicationId,
        },
        placedIn(kind, submitted.root.yaml),
      ));
    if (submitted === review.submitted && base === review.base) return review;
    try {
      return project.validateManagedModel("Review", {
        ...review,
        submitted,
        ...(base && { base }),
        comparison: {
          ...review.comparison,
          ...compareExactTexts({
            before: base?.root.yaml ?? null,
            after: submitted.root.yaml,
            kind,
          }),
        },
      });
    } catch (error) {
      // Both sides and their difference past the bound of an answer: all three as stored.
      if (error instanceof project.ProjectionValidationError) return review;
      throw error;
    }
  }
  /** The opt-in of the reads whose text a caller may save (`convertCharts`). */
  const convertsCharts = ({ convertCharts }) => {
    if (convertCharts !== undefined && typeof convertCharts !== "boolean")
      factFailure("invalid-input");
    return convertCharts === true;
  };
  function pageArguments(position, limit) {
    if (
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > settings.readBudget.candidates
    )
      factFailure("invalid-input");
    if (position !== null) requireUuid(position);
  }
  /** Visible-parent `folder.read` facts, as for the folder scan. */
  async function folderFacts(tx, actor, now, ledger, id) {
    const resource = { kind: "folder", id };
    const facts = await factsFor(
      tx,
      actor,
      now,
      "folder.read",
      resource,
      { visibleParent: true },
      ledger.remaining,
    );
    return { facts, resource };
  }
  /** The six read counters left to a scan page, for a batched read. */
  const prefetchBudget = (remaining) =>
    Object.fromEntries(
      READ_BUDGET_COUNTERS.map((k) => {
        const n = BigInt(remaining[k]);
        return [k, (n < 0n ? 0n : n).toString()];
      }),
    );
  /**
   * DG-245: the folders whose items a listing may show the caller, decided
   * once per page from the same facts and policy functions every item's own
   * check uses, so the candidate query can leave out the rest:
   *
   * - `readable`: every folder `effectiveFolderAccess` allows (the folder
   *   list's `folder.read` with its visible parent, and the folder access
   *   every document and publication read requires);
   * - `drafts`: the readable folders whose shared drafts `draftAccess` shows
   *   (a contributor or folder owner, or a reader in a Personal area).
   *
   * A folder whose decision fails (a thrown load or a refusal other than a
   * plain denial) is in both, and in `unsettled`, so its candidates still
   * reach their own check and fail the page exactly as before. Every item a page returns is still
   * authorized on its own: this only removes candidates whose folder denies
   * them anyway. Null (no narrowing) past `ROLE_MAP_FOLDERS` folders or
   * without a batched folder read (test doubles of `readModels`).
   *
   * `asSearch` decides each folder exactly as search's own per-candidate
   * folder check does: plain `folder.read` facts, without the visible parent
   * and without the Public area administrator binding the other listings
   * apply (`factsFor`).
   */
  async function folderRoles(tx, actor, now, { asSearch = false } = {}) {
    const ids = await prefetchedTree(tx);
    if (ids === null) return null;
    const readable = [],
      drafts = [],
      unsettled = [];
    // DG-337: every folder the role map answers is decided in memory by the
    // same `effectiveFolderAccess` on the same facts; the rest load. The
    // prefetched rows already answer each load without a statement, so the
    // role map is used only when this epoch's tree is cached: a listing
    // never sends a statement for it (its cost stays what it was).
    const roles =
      ids.length && (await requestTree(tx, { cachedOnly: true }))
        ? await requestRoleMap(tx, actor, now, {
            first: ids,
            asSearch,
          })
        : null;
    for (const id of ids) {
      let access = roles?.get(id);
      if (!access)
        try {
          const resource = { kind: "folder", id };
          const facts = asSearch
            ? await createFactsLoader({
                ...settings,
                readBudget: budgetFor(tx),
                sharedReads: true,
              }).load(tx, {
                actor,
                now,
                action: "folder.read",
                resource,
                operation: {},
              })
            : await factsFor(tx, actor, now, "folder.read", resource, {
                visibleParent: true,
              });
          access = effectiveFolderAccess({ facts, actor, now, folderId: id });
        } catch {
          access = { allowed: false, code: "unavailable" };
        }
      if (access.allowed) {
        readable.push(id);
        if (draftAccess(access, { visibility: "shared" }, actor.id) !== null)
          drafts.push(id);
      } else if (!SCAN_SKIPPED_DENIALS.includes(access.code)) {
        readable.push(id);
        drafts.push(id);
        unsettled.push(id);
      }
    }
    return { readable, drafts, unsettled };
  }
  /**
   * DG-337: the `documents.listCandidates` `readScope` of `folderRoles`:
   * the draft scope (shared drafts in `drafts`, private ones of the actor in
   * `readable`), publications in `readable`, everything in `unsettled`.
   */
  function readScope(roles, actor) {
    return {
      shared: roles.drafts,
      private: roles.readable,
      authorId: actor.id,
      readable: roles.readable,
      unsettled: roles.unsettled,
    };
  }
  /**
   * DG-245, DG-337: every folder of the tenant with its owners, grants and
   * owners' people (`folders.prefetchTree`, one set statement), entered
   * into this read transaction's shared reads, so each facts load of the
   * request answers its ancestry walk, folder rows, members and area walk
   * from memory instead of about six statements per folder. Read at most
   * once per request; every load still charges what it uses and the policy
   * still decides every folder from the same facts. The folder IDs in id
   * order, or null (nothing entered: each folder is then read on its own,
   * as before) past `ROLE_MAP_FOLDERS` folders or without a batched folder
   * read (test doubles of `readModels`).
   */
  async function prefetchedTree(tx) {
    if (treesByRequest.has(tx)) return treesByRequest.get(tx);
    const reads = tx.readModels.withMetadataBudget({
      maxBytes: budgetFor(tx).metadataBytes,
      repeatable: true,
      shared: true,
    });
    const ids =
      typeof reads.folders?.prefetchTree === "function"
        ? await reads.folders.prefetchTree({
            tenantId: settings.tenantId,
            maxFolders: ROLE_MAP_FOLDERS,
          })
        : null;
    treesByRequest.set(tx, ids);
    return ids;
  }
  /** DG-337: the tree for an area page or folder listing. */
  async function areaTree(tx) {
    await prefetchedTree(tx);
  }
  /**
   * DG-337: the tree's access shape for this read transaction's policy
   * epoch (`folders.accessTree`, cached by epoch across requests in
   * `roleMaps`), read at most once per request; null (each lookup then
   * asks the database, as before) past `ROLE_MAP_FOLDERS` folders or
   * without the cached tree read (`folders.accessTree`).
   */
  async function requestTree(tx, { cachedOnly = false } = {}) {
    if (snapshotsByRequest.has(tx)) return snapshotsByRequest.get(tx);
    // `cachedOnly`: only when another request of this epoch already read
    // the tree, so the caller never sends a statement for it.
    if (
      cachedOnly &&
      !(roleMaps.tree(settings.tenantId, tx.policyEpoch)?.nodes instanceof Map)
    )
      return null;
    const reads = tx.readModels.withMetadataBudget({ maxBytes: "0" });
    const snapshot =
      typeof reads.folders?.accessTree === "function"
        ? await reads.folders.accessTree({
            tenantId: settings.tenantId,
            maxFolders: Math.min(roleMaps.maxFolders, ROLE_MAP_FOLDERS),
            cache: roleMaps,
          })
        : null;
    snapshotsByRequest.set(tx, snapshot ?? null);
    return snapshot ?? null;
  }
  /**
   * DG-337: every folder's `effectiveFolderAccess` for `actor` at `now`
   * (`role-map-cache.mjs` `computeRoleMap`, cached by epoch and the actor's
   * evidence), or null when the tree is not cached (see `requestTree`). The
   * actor's subject and the limits come from a facts load of this request:
   * `facts`, or a `folder.read` load of folder `first`. `administrator`:
   * the evidence the folders decided here would be loaded with:
   *
   * - `asSearch`: none (search's own folder check binds none);
   * - an area page passes its root's (`facts.administrator`), valid for
   *   every folder of that area, the only ones it consults;
   * - otherwise the request's evidence, when the tree holds a curated area
   *   (every load reaching one binds it), else none.
   *
   * A folder missing from the map (one its own read would refuse, or past
   * the depth limit) is decided by its own load, as before.
   */
  async function requestRoleMap(
    tx,
    actor,
    now,
    { facts = null, first = null, asSearch = false, administrator } = {},
  ) {
    const snapshot = await requestTree(tx);
    if (!snapshot) return null;
    // The first of `first` (a folder ID, or several) whose own load
    // succeeds, trying a few (`SUBJECT_PROBES`): a folder whose own read
    // refuses its load is skipped. None loads: no role map (each folder
    // then loads on its own).
    const base =
      facts ??
      (first === null
        ? null
        : await firstLoaded([first].flat(), (id) =>
            asSearch
              ? createFactsLoader({
                  ...settings,
                  readBudget: budgetFor(tx),
                  sharedReads: true,
                }).load(tx, {
                  actor,
                  now,
                  action: "folder.read",
                  resource: { kind: "folder", id },
                  operation: {},
                })
              : factsFor(
                  tx,
                  actor,
                  now,
                  "folder.read",
                  { kind: "folder", id },
                  { visibleParent: true },
                ),
          ));
    const actorSubject = base?.subjects?.[actor.id];
    if (!actorSubject || base.policyVersion !== String(tx.policyEpoch))
      return null;
    let evidence = administrator;
    if (evidence === undefined)
      evidence =
        asSearch ||
        !CURATED_ROOT_SLOTS.some((slot) => snapshot.bySlot?.get(slot))
          ? null
          : await administratorFor(tx, actor, now);
    return roleMaps.roleMap(snapshot, tx.policyEpoch, {
      tenantId: settings.tenantId,
      policyVersion: base.policyVersion,
      limits: base.limits,
      actor,
      actorSubject,
      now,
      administrator: evidence ?? null,
    });
  }
  /**
   * DG-337: the one folder carrying `slot`, or the Personal root of
   * `ownerId`, from the cached tree; undefined when the tree cannot say
   * (no tree, or more than one: the database answers, as before).
   */
  function treeRoot(snapshot, { slot, ownerId }) {
    if (!snapshot) return undefined;
    const found =
      (slot !== undefined
        ? snapshot.bySlot?.get(slot)
        : snapshot.personalRoots?.get(ownerId)) ?? [];
    if (found.length > 1 || (!snapshot.bySlot && !snapshot.personalRoots))
      return undefined;
    return found[0] ?? null;
  }
  /**
   * DG-337: the child folder candidates of `parentId` (not in the Trash, in
   * id order, as `folders.listCandidates`) from the cached tree, leaving
   * out the folders the role map plainly denies (the decision every item's
   * own check would make: hidden folders are never examined or counted).
   * Each returned candidate is still loaded and authorized on its own.
   * `fetch(reads, after, n)` for a policy scan.
   */
  function treeChildren(snapshot, parentId, roles) {
    const ids = (snapshot.children?.get(parentId) ?? []).filter((id) => {
      if (snapshot.nodes.get(id).deletedAt !== null) return false;
      const access = roles?.get(id);
      return !(
        access &&
        !access.allowed &&
        SCAN_SKIPPED_DENIALS.includes(access.code)
      );
    });
    return (reads, after, n) => {
      let start = 0;
      if (after !== null)
        while (start < ids.length && ids[start] <= after) start++;
      const slice = ids.slice(start, start + n + 1);
      return {
        items: slice.slice(0, n).map((id) => ({ id })),
        nextPosition: slice.length > n ? slice[n - 1] : null,
        exhausted: slice.length <= n,
      };
    };
  }
  /** DG-337: whether `rootId` has a child for every slot of `slots`. */
  function treeComplete(snapshot, rootId, slots) {
    if (!snapshot?.children) return undefined;
    const present = new Set(
      (snapshot.children.get(rootId) ?? []).map(
        (id) => snapshot.nodes.get(id).slot,
      ),
    );
    return slots.every((slot) => present.has(slot));
  }
  /**
   * DG-337: the 404 of an area page whose root does not exist in its
   * transaction, marked `AREA_COMPLETE` false (never serialized), so the
   * personal adapter provisions again; a 404 of a reader who may not see an
   * existing root carries no mark.
   */
  function areaMissing() {
    const error = new ManagedReadError("not-found");
    Object.defineProperty(error, AREA_COMPLETE, { value: false });
    return error;
  }
  /** Marks an area page with `AREA_COMPLETE` (never serialized). */
  function areaPage(result, complete) {
    if (complete !== undefined)
      Object.defineProperty(result, AREA_COMPLETE, { value: complete });
    return result;
  }
  /** Remaining read budget of one scan page, charged by every facts load. */
  function scanLedger(tx) {
    const remaining = { ...budgetFor(tx) };
    return {
      remaining,
      charge(consumption) {
        for (const k of READ_BUDGET_COUNTERS)
          if (consumption[k] !== undefined)
            remaining[k] = (
              BigInt(remaining[k]) - BigInt(consumption[k])
            ).toString();
      },
    };
  }
  /**
   * One policy-filtered page under the rule documented on `scan`: candidates
   * in id order, each authorized, denied ones skipped silently, until
   * `limit + 1` authorized items (the extra one is only a look-ahead), the
   * candidates end, or the examined-candidate/read budget stops the page.
   * `fetch(reads, after, n)` returns `{items, exhausted}`; `load(c)` returns
   * `{facts, resource}`; `toItem(c, facts)` returns the item, undefined to
   * skip it without counting, or `SCAN_DEFER` to end the page before it
   * (a budget stop whose continuation starts at this candidate).
   */
  /** A folder page with `Folder.profile` attached (DG-260). */
  async function withFolderProfiles(tx, actor, page) {
    await attachProfiles(tx, actor, page.items ?? []);
    return page;
  }
  /**
   * DG-508: `dto` with the sharing summary of `sharing-summary.mjs` (present
   * only for whoever may change that item's sharing); returns `dto`.
   */
  function withSharing(dto, sharing) {
    if (dto && sharing) dto.sharing = sharing;
    return dto;
  }
  /**
   * DG-547: adds `members` to each theme package publication of `dtos` and `package` to each
   * design publication a package version holds, after their reads were decided. One read per
   * kind of answer; a page of other kinds reads nothing.
   */
  async function attachPackages(tx, dtos) {
    const packages = dtos.filter((dto) => dto.kind === "design-package");
    const designs = dtos.filter((dto) =>
      PACKAGE_MEMBER_KINDS.includes(dto.kind),
    );
    const documents = dtos.filter((dto) => dto.kind === "doc");
    // DG-326: the document design and theme package version a document's approval recorded, so
    // the browser draws an approved document on the major the server resolves it to.
    if (
      documents.length &&
      typeof tx.designRecords?.approvedRecords === "function"
    ) {
      const records = await tx.designRecords.approvedRecords(
        documents.map((dto) => dto.id),
      );
      for (const dto of documents) {
        const held = records.get(dto.id);
        const named = (record) =>
          record ? { name: record.name, version: record.version } : null;
        if (held?.design || held?.package)
          dto.approved = {
            design: named(held.design),
            package: named(held.package),
          };
      }
    }
    if (packages.length) {
      const rows = await tx.designRecords.packageReleaseMembers(
        packages.map((dto) => dto.id),
      );
      for (const dto of packages) dto.members = releaseMembers(rows, dto.id);
    }
    if (designs.length) {
      const rows = await tx.designRecords.firstPackageReleases(
        designs.map((dto) => dto.id),
      );
      const first = new Map(rows.map((row) => [row.memberPublicationId, row]));
      for (const dto of designs) {
        const row = first.get(dto.id);
        const manifest = row && parsePackage(row.text).manifest;
        if (manifest)
          dto.package = {
            documentId: row.documentId,
            name: manifest.package,
            version: manifest.version,
            publicationId: row.publicationId,
          };
      }
    }
  }
  const sharedFolder = (dto, facts, actor, now) =>
    withSharing(dto, folderSharing({ facts, actor, now, folderId: dto.id }));
  /**
   * DG-508: the people names of every sharing summary on `dtos`, from one
   * batched people read per 200 people (DG-510: a Personal area page can
   * pick 202) for the whole response, after its other reads (a read model
   * without it, an older test double, names nobody).
   */
  async function nameListing(tx, dtos) {
    const subjects = tx.readModels?.subjects;
    if (typeof subjects?.displayNames !== "function") return;
    await nameSharing(
      dtos.map((dto) => dto?.sharing),
      (objectIds) =>
        subjects.displayNames({ tenantId: settings.tenantId, objectIds }),
      { log: logger },
    );
  }
  async function policyScan(tx, scan) {
    try {
      return await scanPage(tx, scan);
    } finally {
      // DG-160: a page's batched reads answer only this page's loads.
      // (Test doubles of `readModels` have no prefetch to end.)
      tx.readModels.releasePrefetch?.();
    }
  }
  async function scanPage(
    tx,
    { ledger, limit, position, fetch, load, decide, toItem, skipMissing },
  ) {
    const { remaining, charge } = ledger,
      maxExamined = settings.readBudget.candidates * SCAN_EXAMINE_FACTOR;
    const items = [];
    let after = position,
      examined = 0,
      lastReturned = null,
      outcome = null;
    const budgetError = (e) =>
      e?.code === "read-budget-exceeded" ||
      (e instanceof ManagedReadError && e.code === "capacity-exceeded");
    scanning: while (outcome === null) {
      if (examined >= maxExamined) {
        outcome = "budget";
        break;
      }
      let candidates;
      try {
        // Shares the folders and people it reads with the items' facts
        // loads (every scan runs in a read transaction).
        const candidateReads = tx.readModels.withMetadataBudget({
          maxBytes: remaining.metadataBytes,
          repeatable: true,
          shared: true,
        });
        candidates = await fetch(
          candidateReads,
          after,
          Math.min(limit + 1, 100, maxExamined - examined),
        );
        charge({
          metadataBytes: candidateReads.metadataConsumption().total,
        });
      } catch (e) {
        if (examined > 0 && budgetError(e)) {
          outcome = "budget";
          break;
        }
        throw e;
      }
      for (const [index, c] of candidates.items.entries()) {
        // DG-477: a title-ordered candidate read gives each candidate's own
        // position (`{title, id}`); otherwise the position is its id.
        const at = candidates.positions?.[index] ?? c.id;
        let facts, resource;
        try {
          ({ facts, resource } = await load(c));
        } catch (e) {
          if (examined > 0 && budgetError(e)) {
            outcome = "budget";
            break scanning;
          }
          if (skipMissing && missingRecord(e)) {
            // Counted as examined, so gone candidates stay bounded by the
            // page's examine budget like denied ones.
            examined++;
            after = at;
            continue;
          }
          throw e;
        }
        charge(facts.readConsumption);
        examined++;
        const previous = after;
        after = at;
        const decision = decide(facts, resource);
        if (!decision.allowed) {
          if (SCAN_SKIPPED_DENIALS.includes(decision.code)) continue;
          requireAllowed(decision);
        }
        const item = await toItem(c, facts);
        if (item === SCAN_DEFER) {
          // A per-page work budget of toItem is spent: this candidate starts
          // the next page. toItem defers only after it accepted another
          // candidate on this page, so every page makes progress.
          after = previous;
          outcome = "budget";
          break scanning;
        }
        if (item === undefined) continue;
        if (items.length === limit) {
          // Look-ahead found another authorized item: not returned.
          outcome = "more";
          break scanning;
        }
        items.push(item);
        lastReturned = at;
      }
      if (candidates.exhausted) outcome = "exhausted";
    }
    if (outcome === "exhausted")
      return {
        items,
        nextPosition: null,
        exhausted: true,
        policyVersion: String(tx.policyEpoch),
      };
    return {
      items,
      // After a look-ahead the next page restarts after the last
      // returned item; after a budget stop, after the last examined one.
      nextPosition: outcome === "more" ? lastReturned : after,
      exhausted: false,
      policyVersion: String(tx.policyEpoch),
    };
  }
  const api = {
    /**
     * Session v2. `deploymentRole` is decided here from administrator
     * authority in this transaction: `platform-administrator` for a member of
     * the configured administrator group or a holder of an active Atlas
     * grant (never while suspended), otherwise `employee`. A caller-supplied
     * `deploymentRole` is accepted only as the old composition constant
     * `employee` and never raises the role.
     */
    session(input) {
      return execute(
        input,
        ["actor", "deploymentRole"],
        async (tx, actor, now) => {
          if (
            input.deploymentRole !== undefined &&
            input.deploymentRole !== "employee"
          )
            factFailure("invalid-input");
          const facts = await load(tx, actor, now, "session.read", {
            kind: "session",
          });
          const administrator = await administrators.evidence(tx, {
            actor,
            now,
          });
          return project.projectManagedSession({
            subject: {
              id: actor.id,
              tenantId: settings.tenantId,
              displayName: facts.subjects[actor.id].displayName,
            },
            deploymentRole: administrator
              ? "platform-administrator"
              : "employee",
            capabilities: {
              "session.read": { allowed: true, reason: "allowed" },
              // Same clock reading as the session recheck above. The reason
              // is the generic "unavailable": it names no outage, group or
              // evidence time.
              ...(sessionAccess(actor, now) === "full"
                ? {}
                : Object.fromEntries(
                    READ_ONLY_REFUSED_CAPABILITIES.map((name) => [
                      name,
                      { allowed: false, reason: "unavailable" },
                    ]),
                  )),
            },
          });
        },
      );
    },
    authoringDocument(input) {
      return execute(input, ["actor", "documentId"], async (tx, actor, now) => {
        // DG-301: a partial read, so a pinned part the reader cannot read
        // does not hide the diagram; the authoring view carries no part data.
        const id = requireUuid(input.documentId),
          facts = await load(
            tx,
            actor,
            now,
            "document.read",
            { kind: "document", id },
            // The document's card: no text (`IDENTITY_ONLY`).
            { partial: true, ...IDENTITY_ONLY },
          );
        const view = authoringExists(facts, actor, now, facts.documents[id]);
        const model = documentModel(facts.documents[id], facts, view);
        // DG-629 (migration 169): a copied design draft names the publication it was copied
        // from, so the editor compares the copy with it. Only the id: reading it still needs
        // publication.read.
        if (
          COPYABLE_KINDS.has(model.kind) &&
          !model.publicationId &&
          typeof tx.designRecords?.copySources === "function"
        ) {
          const from = (await tx.designRecords.copySources([id])).get(id);
          if (from) model.copiedFromPublicationId = from;
        }
        // DG-610: a story's, document's or diagram's brand mode, read from its head text
        // (front matter `brand: off`), beside the design it resolves to.
        const brand = brandOf(
          model.kind,
          facts.revisions?.[facts.documents[id].headRevisionId]?.yaml,
        );
        if (brand !== null) model.brand = brand;
        return project.projectAuthoringDocument(model);
      });
    },
    /**
     * DG-611 (milestone 6): where the head of a story, document or diagram gets its design from,
     * `{ name, chosen, source: { step, folder } }`, for whoever may read the head as
     * `authoringDocument` does. It is a read of its own after that one, so nothing that fails here
     * can take the document down: every failure answers null (`optionalDesign`). In an MCP call it
     * uses the call's shared read transaction (DG-332), which the store ends after a failed
     * statement; a later read of that call then gets a new one.
     * Null too when the head is no longer `headRevisionId`.
     */
    documentDesign(input) {
      return optionalDesign(
        () =>
          execute(
            input,
            ["actor", "documentId", "headRevisionId"],
            async (tx, actor, now) => {
              const id = requireUuid(input.documentId);
              const headRevisionId = requireUuid(input.headRevisionId);
              const facts = await load(
                tx,
                actor,
                now,
                "document.read",
                { kind: "document", id },
                { partial: true },
              );
              const document = facts.documents[id];
              authoringExists(facts, actor, now, document);
              const ledger = scanLedger(tx);
              ledger.charge(facts.readConsumption);
              const mayRead = (publicationId) =>
                readsPublication(tx, actor, now, ledger, publicationId);
              return singleDocumentDesign(tx, document, {
                headRevisionId,
                readable: async ({ publicationId }) => mayRead(publicationId),
                mayRead,
                tenantId: settings.tenantId,
                sourceFolder: async (folderId) => {
                  const held = await folderFactsFor(
                    tx,
                    actor,
                    now,
                    ledger,
                    folderId,
                  );
                  return held && readableFolder(held, actor, now, folderId);
                },
              });
            },
          ),
        logger,
      );
    },
    /**
     * The revision's `RenderSnapshot`. With `partial: true` (DG-301) a part
     * the reader cannot read (a component or embedded diagram pin, or a
     * catalog entry whose source they cannot read) does not fail the read:
     * it is left out and listed by reference in `unavailable`. The revision
     * itself must still be readable.
     */
    revisionSnapshot(input) {
      return execute(
        input,
        ["actor", "documentId", "revisionId", "partial"],
        async (tx, actor, now) => {
          const documentId = requireUuid(input.documentId),
            revisionId = requireUuid(input.revisionId),
            partial = input.partial === true,
            resource = { kind: "document", id: documentId, revisionId },
            scope = { type: "revision", documentId, revisionId };
          if (input.partial !== undefined && typeof input.partial !== "boolean")
            factFailure("invalid-input");
          if (!partial) {
            const facts = await load(tx, actor, now, "history.read", resource, {
              render: true,
            });
            return withCharts(
              tx,
              facts,
              scope,
              project.projectRenderSnapshot(snapshot(facts, scope, actor, now)),
            );
          }
          const facts = await factsFor(
              tx,
              actor,
              now,
              "history.read",
              resource,
              { render: true, partial: true },
            ),
            decision = policyDecision(
              facts,
              actor,
              now,
              "history.read",
              resource,
              { render: true, partial: true },
            );
          requireAllowed(decision);
          return withCharts(
            tx,
            facts,
            scope,
            project.projectRenderSnapshot(
              snapshot(
                facts,
                scope,
                actor,
                now,
                decision.unavailableParts ?? [],
              ),
            ),
          );
        },
      );
    },
    /**
     * Author display (`SubjectDisplay`) of revisions of one document, for
     * the revision list and revision read. Each revision is authorized for
     * `history.read` and the authoring rule in this read transaction before
     * its author's display name is read from the subjects table; an
     * unknown or unreadable revision is `not-found` for the whole call, so
     * a name is never returned for a revision the caller cannot read.
     * Returns the displays in the order of `revisionIds` (at most the scan
     * candidate budget, no duplicates).
     */
    revisionAuthors(input) {
      return execute(
        input,
        ["actor", "documentId", "revisionIds"],
        async (tx, actor, now) => {
          const documentId = requireUuid(input.documentId),
            ids = input.revisionIds;
          if (
            !Array.isArray(ids) ||
            ids.length > settings.readBudget.candidates ||
            new Set(ids).size !== ids.length
          )
            factFailure("invalid-input");
          const authors = [];
          for (const raw of ids) {
            // DG-301: partial, as the revision read it names authors for.
            const revisionId = requireUuid(raw),
              facts = await load(
                tx,
                actor,
                now,
                "history.read",
                { kind: "document", id: documentId, revisionId },
                { partial: true },
              );
            authors.push(
              await revisionAuthorIn(tx, {
                facts,
                actor,
                now,
                tenantId: settings.tenantId,
                documentId,
                revisionId,
                metadataBytes: budgetFor(tx).metadataBytes,
              }),
            );
          }
          return authors;
        },
      );
    },
    publication(input) {
      return execute(
        input,
        ["actor", "publicationId"],
        async (tx, actor, now) => {
          const id = requireUuid(input.publicationId),
            facts = await load(tx, actor, now, "publication.read", {
              kind: "publication",
              id,
            });
          const publication = project.projectPublicPublication(
            publicPublication(facts.publications[id]),
          );
          await attachPackages(tx, [publication]);
          return publication;
        },
      );
    },
    /**
     * With `convertCharts: true` (DG-557) an earlier revision's old charts are
     * answered converted, as in `publishedDocument` and `review`. Only for an
     * answer a person reads: without it the text is the stored one, which a
     * caller that saves or merges it (reconcile-services.mjs) needs.
     */
    publicationSnapshot(input) {
      return execute(
        input,
        ["actor", "publicationId", "convertCharts"],
        async (tx, actor, now) => {
          const id = requireUuid(input.publicationId),
            convertCharts = convertsCharts(input),
            facts = await load(
              tx,
              actor,
              now,
              "publication.read",
              { kind: "publication", id },
              { render: true },
            ),
            p = facts.publications[id];
          const result = project.projectPublicationSnapshot({
            publication: publicPublication(p),
            snapshot: snapshot(
              facts,
              { type: "publication", publicationId: id },
              actor,
              now,
            ),
            access: accessModel(
              facts,
              actor,
              now,
              facts.documents[p.documentId].folderId,
              { kind: "publication", id },
              ["publication.read", "copy.create"],
            ),
          });
          if (convertCharts)
            result.snapshot = await withCharts(
              tx,
              facts,
              { type: "publication", publicationId: id },
              result.snapshot,
            );
          await attachPackages(tx, [result.publication]);
          return result;
        },
      );
    },
    /** `convertCharts` as for `publicationSnapshot`. */
    publishedDocument(input) {
      const keys = ["actor", "documentId", "convertCharts"];
      return execute(input, keys, async (tx, actor, now) => {
        const id = requireUuid(input.documentId),
          convertCharts = convertsCharts(input);
        const heads = tx.readModels.withMetadataBudget({
          maxBytes: budgetFor(tx).metadataBytes,
        });
        const d = await heads.documents.getProjectionRecord({
          tenantId: settings.tenantId,
          id,
        });
        if (d.publicationId === null) throw new ManagedReadError("not-found");
        const remaining = {
          ...budgetFor(tx),
          metadataBytes: (
            BigInt(budgetFor(tx).metadataBytes) -
            BigInt(heads.metadataConsumption().total)
          ).toString(),
        };
        const facts = await factsFor(
          tx,
          actor,
          now,
          "publication.read",
          { kind: "publication", id: d.publicationId },
          { render: true },
          remaining,
        );
        requireAllowed(
          policyDecision(facts, actor, now, "publication.read", {
            kind: "publication",
            id: d.publicationId,
          }),
        );
        // Pointer/head resolution and projection occur in this same policy read.
        const p = facts.publications[d.publicationId];
        const parentDocumentId =
          facts.documents[p.documentId].parentDocumentId ?? null;
        const result = project.projectPublishedDocument({
          document: publishedItem(p, facts),
          ...(parentDocumentId ? { parentDocumentId } : {}),
          publication: publicPublication(p),
          snapshot: snapshot(
            facts,
            { type: "publication", publicationId: p.id },
            actor,
            now,
          ),
          access: accessModel(
            facts,
            actor,
            now,
            facts.documents[p.documentId].folderId,
            { kind: "publication", id: p.id },
            ["publication.read"],
          ),
        });
        if (convertCharts)
          result.snapshot = await withCharts(
            tx,
            facts,
            { type: "publication", publicationId: p.id },
            result.snapshot,
          );
        await attachPackages(tx, [result.publication]);
        return result;
      });
    },
    proposal(input) {
      return execute(input, ["actor", "proposalId"], async (tx, actor, now) => {
        const id = requireUuid(input.proposalId),
          facts = await load(tx, actor, now, "proposal.read", {
            kind: "proposal",
            id,
          });
        return withPackageMembers(
          tx,
          project.projectReviewProposal(
            reviewProposal(facts.proposals[id], facts, actor, now),
          ),
        );
      });
    },
    /** `convertCharts` as for `publicationSnapshot`. */
    review(input) {
      const keys = ["actor", "proposalId", "convertCharts"];
      return execute(input, keys, async (tx, actor, now) => {
        const id = requireUuid(input.proposalId),
          convertCharts = convertsCharts(input),
          facts = await load(
            tx,
            actor,
            now,
            "proposal.read",
            { kind: "proposal", id },
            { render: true },
          ),
          p = facts.proposals[id];
        const kind = facts.documents[p.submittedDocumentId].kind;
        // Owner ruling 2026-11-09: the reviewer sees a story's unfinished slides before any click,
        // in the sentences its save stored (the scoped snapshot keeps no message).
        const unfinished =
          kind === "story"
            ? unfinishedSlides(
                rootFor(facts, { type: "proposal", proposalId: id }),
              )
            : [];
        const submitted = snapshot(
            facts,
            { type: "proposal", proposalId: id },
            actor,
            now,
          ),
          base =
            p.expectedPublicationId === null
              ? null
              : snapshot(
                  facts,
                  {
                    type: "publication",
                    publicationId: p.expectedPublicationId,
                  },
                  actor,
                  now,
                );
        // DG-567: the review entry links the proposals a combine replaced, as
        // `GET /proposals/{id}` does; each only when this actor reads it.
        const earlier =
          kind === "whiteboard"
            ? await earlierProposalIds(tx, id, async (earlierId) => {
                try {
                  await load(tx, actor, now, "proposal.read", {
                    kind: "proposal",
                    id: earlierId,
                  });
                  return true;
                } catch (e) {
                  if (e instanceof ManagedReadError && e.code === "not-found")
                    return false;
                  throw e;
                }
              })
            : [];
        const access = accessModel(
          facts,
          actor,
          now,
          reviewFolderId(facts, actor, now, p),
          { kind: "proposal", id },
          ["proposal.read"],
        );
        access.capabilities["publication.approve"] = approvalHint(
          facts,
          actor,
          now,
          id,
        );
        let review = project.projectReview({
          proposal: reviewProposal(p, facts, actor, now),
          submitted,
          base,
          basePublicationId: p.expectedPublicationId,
          comparison: compareScopedSnapshots({ submitted, base, kind }),
          ...(unfinished.length ? { unfinished } : {}),
          access,
        });
        if (convertCharts)
          review = await reviewWithCharts(tx, facts, review, kind);
        await withPackageMembers(tx, review.proposal);
        // Added to the projected proposal, as `GET /proposals/{id}` adds it: the projection
        // model has no field for it (present only when there is one).
        if (earlier.length) review.proposal.earlierProposalIds = earlier;
        return review;
      });
    },
    resourceAccess(input) {
      return execute(input, ["actor", "documentId"], async (tx, actor, now) => {
        // DG-301: partial, as opening the diagram; the actions it reports
        // are decided without degrading.
        const id = requireUuid(input.documentId),
          facts = await load(
            tx,
            actor,
            now,
            "document.read",
            { kind: "document", id },
            { partial: true },
          ),
          d = facts.documents[id];
        authoringExists(facts, actor, now, d);
        return project.projectResourceAccess(
          accessModel(
            facts,
            actor,
            now,
            d.folderId,
            { kind: "document", id, revisionId: d.headRevisionId },
            [
              "document.read",
              "document.write",
              "document.delete",
              "history.read",
              "history.restore",
            ],
          ),
        );
      });
    },
    folderAccess(input) {
      return execute(input, ["actor", "folderId"], async (tx, actor, now) => {
        const id = requireUuid(input.folderId),
          facts = await load(tx, actor, now, "folder.read", {
            kind: "folder",
            id,
          }),
          a = effectiveFolderAccess({ facts, actor, now, folderId: id });
        const grants = new Map();
        let inheritedFrom = null;
        for (let current = id; current !== null;) {
          const f = facts.folders[current];
          if (current !== id) inheritedFrom = current;
          for (const g of facts.grants[current]) {
            const key = JSON.stringify(g.principal),
              previous = grants.get(key),
              roles = ["reader", "contributor", "folder-owner"];
            if (
              !previous ||
              roles.indexOf(g.role) > roles.indexOf(previous.role)
            )
              grants.set(key, g);
          }
          if (f.accessMode === "restricted") break;
          current = f.parentId;
        }
        return project.projectFolderAccess({
          role: a.role,
          boundaryId: visibleFolderId(facts, actor, now, a.boundaryId),
          capabilities: hints(facts, actor, now, { kind: "folder", id }, [
            "folder.read",
            "folder.list",
          ]),
          owners: facts.folders[id].ownerIds.map((id) =>
            subject(facts.subjects[id]),
          ),
          effectiveGrants: [...grants.values()].map((g) => ({
            id: g.id,
            role: g.role,
            principal: {
              ...g.principal,
              // PrincipalDisplay: the built-in principal has its const name.
              displayName:
                g.principal.type === "everyone-signed-in"
                  ? EVERYONE_SIGNED_IN_NAME
                  : g.principal.objectId,
              subjectId:
                g.principal.type === "user"
                  ? (Object.values(facts.subjects).find(
                      (s) => s.objectId === g.principal.objectId,
                    )?.id ?? null)
                  : null,
            },
          })),
          inheritedFrom: visibleFolderId(facts, actor, now, inheritedFrom),
        });
      });
    },
    referenceSnapshot(input) {
      return execute(
        input,
        ["actor", "scope", "reference"],
        async (tx, actor, now) => {
          project.validateManagedModel("ContentScope", input.scope);
          if (
            typeof input.reference !== "string" ||
            input.reference.length > 4096
          )
            factFailure("invalid-input");
          const s = input.scope;
          const resource =
            s.type === "revision"
              ? { kind: "document", id: s.documentId, revisionId: s.revisionId }
              : s.type === "publication"
                ? { kind: "publication", id: s.publicationId }
                : { kind: "proposal", id: s.proposalId };
          const action =
            s.type === "revision"
              ? "history.read"
              : s.type === "publication"
                ? "publication.read"
                : "proposal.read";
          const facts = await load(tx, actor, now, action, resource, {
              render: true,
            }),
            root = rootFor(facts, s),
            members = scopedRenderMembers(facts, root);
          const entry = members.catalog.find(
            (c) =>
              c.reference === input.reference ||
              c.requestedReferences.includes(input.reference),
          );
          if (entry) {
            // The complete containing scope was authorized. Catalog source bindings
            // are its exact sealed entries, never a current/global catalog resolver.
            const model = snapshot(facts, s, actor, now);
            return project
              .projectRenderSnapshot(model)
              .catalog.find((c) => c.reference === entry.reference);
          }
          const child = members.components.find(
            (c) => c.reference === input.reference,
          )?.revision;
          if (!child) throw new ManagedReadError("not-found");
          const op =
            s.type === "revision"
              ? {}
              : s.type === "publication"
                ? { view: "publication", publicationId: s.publicationId }
                : { view: "proposal-snapshot", proposalId: s.proposalId };
          requireAllowed(
            policyDecision(
              facts,
              actor,
              now,
              "reference.read",
              { kind: "document", id: child.documentId, revisionId: child.id },
              op,
            ),
          );
          const scope =
            s.type === "revision"
              ? {
                  type: "revision",
                  documentId: child.documentId,
                  revisionId: child.id,
                }
              : s;
          return project.projectRenderSnapshot(
            assembleRenderSnapshot({
              scope,
              selectedRoot: child,
              authorizedClosure: facts,
              componentSource: componentSource(facts, actor, now),
            }),
          );
        },
      );
    },
    folder(input) {
      return execute(input, ["actor", "folderId"], async (tx, actor, now) => {
        const id = requireUuid(input.folderId),
          resource = { kind: "folder", id };
        // Same path as the folder scan: visible-parent facts, folder.read.
        const facts = await factsFor(tx, actor, now, "folder.read", resource, {
          visibleParent: true,
        });
        requireAllowed(
          policyDecision(facts, actor, now, "folder.read", resource),
        );
        const row = facts.folders[id];
        const value = await withProfile(
          tx,
          actor,
          sharedFolder(folderDto(row, facts, actor, now), facts, actor, now),
        );
        await nameListing(tx, [value]);
        return {
          value,
          etag: aggregateEtag({
            tenantId: settings.tenantId,
            kind: "folder",
            id,
            version: row.version,
          }),
        };
      });
    },
    /**
     * The actor's Personal area (DG-75 owner decision, batch 5): the actor's
     * own Personal root `{value:Folder,etag}` plus one page of its child
     * folders under the scan rule below. `not-found` until the root is
     * provisioned (`folderServices.ensurePersonalRoot`). The root must still
     * pass `folder.read` and be the actor's own; nobody else's area is ever
     * returned here.
     */
    personal(input) {
      return execute(
        input,
        ["actor", "position", "limit"],
        async (tx, actor, now) => {
          const { position, limit } = input;
          pageArguments(position, limit);
          await areaTree(tx);
          // DG-337: the root and its children from the cached tree.
          const tree = await requestTree(tx);
          const ledger = scanLedger(tx),
            heads = tx.readModels.withMetadataBudget({
              maxBytes: ledger.remaining.metadataBytes,
            });
          let rootId = treeRoot(tree, { ownerId: requireUuid(actor.id) });
          if (rootId === undefined)
            rootId = await heads.folders.personalRootId({
              tenantId: settings.tenantId,
              subjectId: requireUuid(actor.id),
            });
          ledger.charge({ metadataBytes: heads.metadataConsumption().total });
          if (rootId === null) throw areaMissing();
          const { facts, resource } = await folderFacts(
            tx,
            actor,
            now,
            ledger,
            rootId,
          );
          ledger.charge(facts.readConsumption);
          requireAllowed(
            policyDecision(facts, actor, now, "folder.read", resource),
          );
          const row = facts.folders[rootId];
          if (row.personalOwnerId !== actor.id || row.parentId !== null)
            throw new ManagedReadError("not-found");
          // Every child lies in this Personal area: none reaches a curated
          // area, so the root's evidence is what each child's load binds.
          const roles = tree
            ? await requestRoleMap(tx, actor, now, {
                facts,
                administrator: facts.administrator ?? null,
              })
            : null;
          const page = await policyScan(tx, {
            ledger,
            limit,
            position,
            fetch: tree
              ? treeChildren(tree, rootId, roles)
              : (reads, after, n) =>
                  reads.folders.listCandidates({
                    tenantId: settings.tenantId,
                    parentId: rootId,
                    after,
                    limit: n,
                  }),
            load: (c) => folderFacts(tx, actor, now, ledger, c.id),
            decide: (f, r) => policyDecision(f, actor, now, "folder.read", r),
            toItem: (c, f) =>
              sharedFolder(
                folderDto(f.folders[c.id], f, actor, now),
                f,
                actor,
                now,
              ),
          });
          // DG-319: the area's folders carry their tags.
          await attachTags(tx, "folder", page.items ?? []);
          // DG-611-c: and their nearest design system.
          await withListingDesigns(tx, actor, now, ledger, "folder", page);
          const rootDto = sharedFolder(
            folderDto(row, facts, actor, now),
            facts,
            actor,
            now,
          );
          await nameListing(tx, [rootDto, ...(page.items ?? [])]);
          // A Personal area has no fixed children: its root completes it.
          return areaPage(
            {
              root: {
                value: rootDto,
                etag: aggregateEtag({
                  tenantId: settings.tenantId,
                  kind: "folder",
                  id: rootId,
                  version: row.version,
                }),
              },
              ...page,
            },
            true,
          );
        },
      );
    },
    /**
     * The Public area (owner decision 2026-10-10, DG-126): the Public root
     * `{value:Folder,etag}` plus one page of its child folders under the scan
     * rule below. `not-found` until an administrator has provisioned it
     * (`folderServices.ensurePublicArea`). The root must still pass
     * `folder.read` (everyone signed in reads it through the root's grant).
     */
    public(input, { withinRead } = {}) {
      return curatedArea(
        input,
        "public-root",
        (folders, v) => folders.publicRootId(v),
        undefined,
        withinRead,
      );
    },
    /**
     * The Catalog area (DG-299, owner decision 2026-11-01): the Catalog root
     * `{value:Folder,etag}` plus one page of its child folders, exactly as
     * `public` reads Public. `not-found` until it exists (migration 064 made
     * the former Public › Catalog this root; `folderServices.ensureCatalogArea`
     * provisions a database that never had one).
     */
    catalogArea(input) {
      return curatedArea(input, "catalog-root", (folders, v) =>
        folders.catalogRootId(v),
      );
    },
    /**
     * The Design area (DG-320, RS-27 concept §2.1): the Design root
     * `{value:Folder,etag}` plus one page of its child folders (the sections
     * Themes, Story designs and Document designs carry their slot), exactly
     * as `public` reads Public. `not-found` until an administrator has
     * provisioned it (`folderServices.ensureDesignArea`).
     */
    designArea(input) {
      // DG-625: `include: "designs"` also answers each listed section's
      // published designs with their text, in this one read (`areaDesigns`).
      const include = input?.include;
      return curatedArea(
        input,
        "design-root",
        (folders, v) => folders.designRootId(v),
        include === undefined
          ? designViewer
          : async (context) => ({
              ...(await designViewer(context)),
              designs: await areaDesigns(context, include),
            }),
        undefined,
        ["include"],
      );
    },
    /**
     * DG-603: the design systems `actor` may read (`DesignSystemList`): every theme package whose
     * current publication they may read, and the built-in `base`. Usage counts only content the
     * actor may read.
     *
     * DG-619: `view: "names"` answers only their names (`DesignSystemNames`), for a list that
     * shows nothing else (the sidebar): no content read, no usage count, no theme resolution.
     */
    designSystems(input) {
      return execute(input, ["actor", "view"], async (tx, actor, now) => {
        if (input.view !== undefined && input.view !== "names")
          throw new ManagedReadError("invalid-input");
        if (input.view === "names")
          return { systems: await designSystemNamesOf(tx, actor, now) };
        const home = await designHomeOf(tx, actor, now, null);
        return {
          systems: home.systems.map(({ system, effective, usage }) =>
            systemSummary(system, effective, usage),
          ),
          // DG-611-c (milestone 5): the workspace health of the Design home.
          ...(home.health ? { health: home.health } : {}),
        };
      });
    },
    /**
     * DG-603: one design system's overview (`DesignSystem`); `system` is a package document ID
     * or `base`. A package the actor may not read answers `not-found`, as an unknown one does.
     *
     * DG-625: `view: "without-usage"` answers the same system, decided the same way, without
     * counting its uses (`DesignSystemWithoutUsage`): no content is read.
     */
    designSystem(input) {
      return execute(input, ["actor", "system", "view"], (tx, actor, now) => {
        if (input.view !== undefined && input.view !== "without-usage")
          throw new ManagedReadError("invalid-input");
        return designSystemDetail(tx, actor, now, input.system, {
          countsUsage: input.view === undefined,
        });
      });
    },
    /**
     * DG-607: one design system as DESIGN.md (`design-md.mjs`), `{ name, version, text }`: the
     * same read as `designSystem` (same permissions: an unknown or unreadable package is
     * `not-found`, never forbidden; `base` allowed), written from that body alone.
     *
     * DG-628: `format` (default `design-md`) also takes `css` and `tokens-json` (the same
     * `{ name, version, text }`, design-export.mjs) and `brand-pack`, `{ name, version, files,
     * notCarried, archive }` (the zip bytes). The pack's font and picture files are read in the
     * same transaction as the reading person, from the tenant's content-addressed stores, so it
     * carries only files the body it may read names. Past `MAX_BRAND_PACK_BYTES` (or a test's
     * `brandPackLimit` option) it throws `BrandPackTooLargeError`, outside the read's own error mapping,
     * which the route answers 413 `request-too-large`.
     */
    async designSystemExport(input) {
      const format = input?.format ?? "design-md";
      const limit = brandPackLimit;
      const read = await execute(
        input,
        ["actor", "system", "format"],
        async (tx, actor, now) => {
          if (!DESIGN_EXPORT_FORMATS.includes(format))
            throw new ManagedReadError("invalid-input");
          const detail = await designSystemDetail(tx, actor, now, input.system);
          const head = { name: detail.name, version: detail.version ?? null };
          if (format === "css") return { ...head, text: designCssOf(detail) };
          if (format === "tokens-json")
            return { ...head, text: designTokensOf(detail) };
          if (format !== "brand-pack")
            return { ...head, text: designMdOf(detail) };
          const sources = brandPackSources(detail);
          const fonts = new Map();
          const pictures = new Map();
          // The stored bytes alone already past the bound: stop reading, answer 413 below.
          let held = 0;
          const keep = (into, hash, stored) => {
            if (!stored?.bytes) return true;
            held += stored.bytes.length;
            if (held > limit) return false;
            into.set(hash, stored);
            return true;
          };
          for (const { hash } of sources.fonts) {
            if (fonts.has(hash) || !tx.themeFonts) continue;
            const stored = await tx.themeFonts.get({
              tenantId: settings.tenantId,
              hash,
            });
            if (!keep(fonts, hash, stored)) return { tooLarge: true };
          }
          for (const { hash } of sources.pictures) {
            if (pictures.has(hash) || !tx.themeArtwork) continue;
            const wanted = { tenantId: settings.tenantId, hash };
            const stored =
              (await tx.themeArtwork.get(wanted)) ??
              (await tx.themeArtwork.frozen(wanted));
            if (!keep(pictures, hash, stored)) return { tooLarge: true };
          }
          return { detail, fonts, pictures };
        },
      );
      if (format !== "brand-pack") return read;
      if (read.tooLarge) throw new BrandPackTooLargeError(limit);
      return brandPackOf(
        read.detail,
        { fonts: read.fonts, pictures: read.pictures },
        { limit },
      );
    },
    /**
     * The actor's Shared area: every top-most folder the actor can read (a
     * root, or a folder whose parent the actor cannot read) outside the
     * actor's own Personal tree and outside the Public area (which has its
     * own entry, DG-126), so administrator-created team roots and
     * colleagues' shared Personal folders. Candidates are only folders with
     * an explicit grant or ownership for the actor's user or groups (a
     * top-most readable folder always has one); each is authorized under the
     * scan rule below, so a page never reveals hidden or skipped folders.
     * An item in a colleague's Personal area carries `ownerDisplay`, the
     * area owner's display name; a team folder carries none.
     */
    shared(input, { withinRead } = {}) {
      return execute(
        input,
        ["actor", "position", "limit"],
        async (tx, actor, now) => {
          const { position, limit } = input;
          pageArguments(position, limit);
          await areaTree(tx);
          const ledger = scanLedger(tx);
          // DG-260: a colleague's shared project folder shows its profile.
          // DG-611-c: and its nearest design system.
          return withListingDesigns(
            tx,
            actor,
            now,
            ledger,
            "folder",
            await withFolderProfiles(
              tx,
              actor,
              await policyScan(tx, {
                ledger,
                limit,
                position,
                fetch: (reads, after, n) =>
                  reads.folders.listGrantedCandidates({
                    tenantId: settings.tenantId,
                    subjectId: requireUuid(actor.id),
                    objectId: requireUuid(actor.objectId),
                    groupIds: Array.isArray(actor.groupIds)
                      ? actor.groupIds
                      : [],
                    after,
                    limit: n,
                  }),
                load: (c) => folderFacts(tx, actor, now, ledger, c.id),
                decide: (f, r) =>
                  policyDecision(f, actor, now, "folder.read", r),
                toItem: async (c, f) => {
                  const dto = folderDto(f.folders[c.id], f, actor, now);
                  // Only top-most readable folders; a readable parent lists it.
                  if (dto.parentId !== null) return undefined;
                  if (f.folders[c.id].personalOwnerId === actor.id)
                    return undefined;
                  // The Public and Catalog roots are read through GET
                  // /api/v1/public and GET /api/v1/catalog-area (DG-299).
                  if (curatedRootSlot(f.folders[c.id].slot)) return undefined;
                  const reads = tx.readModels.withMetadataBudget({
                    maxBytes: ledger.remaining.metadataBytes,
                  });
                  const area = await reads.folders.personalArea({
                    tenantId: settings.tenantId,
                    id: c.id,
                    maxDepth: settings.limits.maxFolderDepth - 1,
                  });
                  if (area === actor.id) {
                    ledger.charge({
                      metadataBytes: reads.metadataConsumption().total,
                    });
                    return undefined;
                  }
                  // A colleague's Personal folder carries the area owner's
                  // display name as its label. It is added only here, to a
                  // folder this page has just authorized for `folder.read`;
                  // team folders (no area owner) carry none.
                  const owner =
                    area === null
                      ? null
                      : await reads.subjects.get({
                          tenantId: settings.tenantId,
                          id: area,
                        });
                  ledger.charge({
                    metadataBytes: reads.metadataConsumption().total,
                  });
                  return owner === null
                    ? dto
                    : project.validateManagedModel("Folder", {
                        ...dto,
                        ownerDisplay: owner.displayName,
                      });
                },
              }),
            ),
          );
        },
        withinRead,
      );
    },
    /**
     * Policy-filtered candidate scan. Candidates are read in id order (a
     * folder's documents and library items by title, then id: DG-477) and
     * authorized one by one; denied candidates are skipped silently. The scan
     * continues past denied candidates until `limit + 1` authorized items are
     * found (the extra item is only a look-ahead and is not returned), the
     * candidates are exhausted, or the per-page read budget runs out. So a
     * continuation is reported only when another authorized item exists or
     * the budget stopped the scan; raw candidate batches never decide it and
     * hidden items cannot be counted by stepping small pages. A page with no
     * items and a continuation therefore arises only from budget exhaustion.
     * `policyVersion` is the policy epoch this read transaction evaluated.
     */
    async scan(input) {
      // DG-477 (owner decision 2026-11-30): a folder's documents and library
      // items come by title (lower-cased, natural numbers), then id; the
      // position is then `{title, id}` of the last candidate. Any other
      // position there (an id from before the title order) is a cursor to
      // restart, refused before any read (the store would turn a refusal
      // inside its transaction into `unavailable`); every other scan keeps
      // the id order.
      const titleOrdered = (collection, filters) =>
        (collection === "documents" || collection === "library") &&
        filters?.folderId !== undefined;
      if (
        input &&
        typeof input === "object" &&
        input.position !== null &&
        input.position !== undefined &&
        titleOrdered(input.collection, input.filters)
      )
        try {
          titlePosition(input.position);
        } catch {
          throw new CursorError();
        }
      return execute(
        input,
        ["actor", "collection", "filters", "position", "limit"],
        async (tx, actor, now) => {
          const { collection, filters, position, limit } = input;
          if (
            !Number.isSafeInteger(limit) ||
            limit < 1 ||
            limit > settings.readBudget.candidates
          )
            factFailure("invalid-input");
          const byTitle = titleOrdered(collection, filters);
          if (position !== null) {
            if (!byTitle) requireUuid(position);
            else titlePosition(position);
          }
          const selectors = {
            documents: [
              "documents",
              ["visibility", "folderId", "ownerId", "authorId"],
            ],
            library: ["publications", ["folderId", "query"]],
            proposals: [
              "proposals",
              ["authorId", "targetDocumentId", "status", "reviewer"],
            ],
            "publication-history": ["publications", ["documentId"]],
            folders: ["folders", ["parentId"]],
          };
          if (!Object.hasOwn(selectors, collection))
            factFailure("invalid-input");
          const [namespace, filterKeys] = selectors[collection];
          closedInput(filters, collection === "folders" ? [] : filterKeys);
          // Filters that are not candidate columns: `reviewer` narrows the
          // per-candidate policy decision (view=reviewable) and `query`
          // matches the already authorized library item's title, so neither
          // lets a hidden record's content shape the candidate set (as the
          // search below: never pre-filtered by text).
          const { reviewer, query, ...columns } = filters;
          if (reviewer !== undefined && reviewer !== true)
            factFailure("invalid-input");
          // The library's title text arrives trimmed (route and MCP alike):
          // 1-256 code points, no control characters.
          if (
            query !== undefined &&
            (typeof query !== "string" ||
              !query ||
              query.trim() !== query ||
              [...query].length > 256 ||
              Array.from(query).some((c) => c < " " || c === "\u007f"))
          )
            factFailure("invalid-input");
          const needle = query?.toLowerCase();
          const ledger = scanLedger(tx),
            { remaining, charge } = ledger;
          // DG-245: the folder filter's own access, for the narrowing below.
          let filterAccess = null;
          if (
            (namespace === "documents" || collection === "library") &&
            filters.folderId !== undefined
          ) {
            // A folder filter is itself a read of that folder (documents and
            // the library alike). Unknown and unreadable folders are the
            // same not-found, before any scan.
            const folderId = requireUuid(filters.folderId);
            await areaTree(tx);
            const folderFacts = await factsFor(
              tx,
              actor,
              now,
              "folder.read",
              { kind: "folder", id: folderId },
              {},
              remaining,
            );
            charge(folderFacts.readConsumption);
            requireAllowed(
              policyDecision(folderFacts, actor, now, "folder.read", {
                kind: "folder",
                id: folderId,
              }),
            );
            filterAccess = effectiveFolderAccess({
              facts: folderFacts,
              actor,
              now,
              folderId,
            });
          }
          // DG-245: candidate columns that leave out what the caller's folder
          // roles deny anyway (see `folderRoles`); each returned item is
          // still authorized on its own below.
          let narrowing = {};
          if (namespace === "documents") {
            let roles;
            if (filterAccess) {
              // Only the filter's folder: its role is already decided.
              const folderId = filters.folderId;
              roles = {
                readable: [folderId],
                drafts:
                  !filterAccess.allowed ||
                  draftAccess(
                    filterAccess,
                    { visibility: "shared" },
                    actor.id,
                  ) !== null
                    ? [folderId]
                    : [],
              };
            } else roles = await folderRoles(tx, actor, now);
            if (roles)
              narrowing = {
                draftScope: {
                  shared: roles.drafts,
                  private: roles.readable,
                  authorId: actor.id,
                },
              };
          } else if (
            collection === "folders" ||
            (collection === "library" && filters.folderId === undefined)
          ) {
            const roles = await folderRoles(tx, actor, now);
            if (roles)
              narrowing =
                collection === "folders"
                  ? { ids: roles.readable }
                  : { folderIds: roles.readable };
          }
          if (collection === "publication-history") {
            // The document filter is itself a publication read of that
            // document's current publication (as publishedDocument), before
            // any candidate is read: unknown, unpublished and unreadable
            // documents are the same not-found, never a budget-stopped page.
            const documentId = requireUuid(filters.documentId),
              heads = tx.readModels.withMetadataBudget({
                maxBytes: remaining.metadataBytes,
              }),
              d = await heads.documents.getProjectionRecord({
                tenantId: settings.tenantId,
                id: documentId,
              });
            charge({ metadataBytes: heads.metadataConsumption().total });
            if (d.publicationId === null)
              throw new ManagedReadError("not-found");
            const current = { kind: "publication", id: d.publicationId },
              publicationFacts = await factsFor(
                tx,
                actor,
                now,
                "publication.read",
                current,
                {},
                remaining,
              );
            charge(publicationFacts.readConsumption);
            requireAllowed(
              policyDecision(
                publicationFacts,
                actor,
                now,
                "publication.read",
                current,
              ),
            );
          }
          const action =
            namespace === "documents"
              ? "document.read"
              : namespace === "publications"
                ? "publication.read"
                : namespace === "proposals"
                  ? "proposal.read"
                  : "folder.read";
          const kind =
            namespace === "documents"
              ? "document"
              : namespace === "publications"
                ? "publication"
                : namespace === "proposals"
                  ? "proposal"
                  : "folder";
          const toItem = (c, facts) => {
            if (namespace === "documents") {
              let view;
              try {
                view = authoringExists(
                  facts,
                  actor,
                  now,
                  facts.documents[c.id],
                );
              } catch (e) {
                if (e.code === "not-found") return undefined;
                throw e;
              }
              return withSharing(
                project.projectAuthoringDocument(
                  documentModel(facts.documents[c.id], facts, view),
                ),
                documentSharing({ facts, actor, now, documentId: c.id }),
              );
            }
            if (namespace === "publications") {
              if (collection === "library") {
                const item = project.projectPublishedDocumentItem(
                  publishedItem(facts.publications[c.id], facts),
                );
                return needle === undefined ||
                  item.title.toLowerCase().includes(needle)
                  ? item
                  : undefined;
              }
              return project.projectPublicPublication(
                publicPublication(facts.publications[c.id]),
              );
            }
            if (namespace === "proposals")
              return project.projectReviewProposal(
                reviewProposal(facts.proposals[c.id], facts, actor, now),
              );
            // One folder projection for list and single reads.
            return sharedFolder(
              folderDto(facts.folders[c.id], facts, actor, now),
              facts,
              actor,
              now,
            );
          };
          const page = await policyScan(tx, {
            ledger,
            limit,
            position,
            fetch: (reads, after, n) =>
              reads[namespace][
                collection === "folders"
                  ? "listAllCandidates"
                  : "listCandidates"
              ]({
                tenantId: settings.tenantId,
                ...columns,
                ...narrowing,
                after,
                limit: n,
                ...(byTitle ? { order: "title" } : {}),
                ...(namespace === "publications"
                  ? { currentOnly: collection === "library" }
                  : {}),
                // DG-160 (documents), DG-245 (library): the page's rows in
                // batches. DG-337: a documents page reads them in one set
                // statement (`sets`), its content within the page's budget
                // (`page`).
                ...(namespace === "documents" || collection === "library"
                  ? {
                      prefetch: {
                        budget: prefetchBudget(remaining),
                        ...(namespace === "documents"
                          ? { sets: true, page: true }
                          : {}),
                      },
                    }
                  : {}),
              }),
            load: (c) => {
              const resource = {
                kind,
                id: c.id,
                ...(namespace === "documents"
                  ? { revisionId: c.headRevisionId }
                  : {}),
              };
              return factsFor(
                tx,
                actor,
                now,
                action,
                resource,
                collection === "folders"
                  ? { visibleParent: true }
                  : reviewer
                    ? { reviewer: true }
                    : {},
                remaining,
              ).then((facts) => ({ facts, resource }));
            },
            decide: (facts, resource) =>
              policyDecision(
                facts,
                actor,
                now,
                action,
                resource,
                reviewer
                  ? { reviewer: true }
                  : namespace === "documents" || collection === "library"
                    ? IDENTITY_ONLY
                    : {},
              ),
            toItem,
            // DG-281: a proposal naming a document in the Trash is left out.
            // DG-570: so is a document whose lineage names one there (a
            // published design draft after its design went to the Trash).
            skipMissing: namespace === "proposals" || namespace === "documents",
          });
          // DG-260: project folders carry their profile (one read a page).
          if (namespace === "folders") {
            await withFolderProfiles(tx, actor, page);
            await nameListing(tx, page.items ?? []);
            // DG-611-c: each folder's nearest design system (one read a page).
            await withListingDesigns(tx, actor, now, ledger, "folder", page);
            return page;
          }
          // DG-319: documents and Public library items carry their tags.
          if (namespace === "documents" || collection === "library")
            await attachTags(tx, "document", page.items ?? []);
          // DG-508: batched people reads (DG-510) name the page's sharing summaries.
          if (namespace === "documents") {
            await nameListing(tx, page.items ?? []);
            // DG-611-c: each document's design system (batched for the page).
            await withListingDesigns(tx, actor, now, ledger, "document", page);
          }
          if (namespace === "publications" && collection !== "library")
            await attachPackages(tx, page.items ?? []);
          return page;
        },
      );
    },
    /**
     * DG-319: tags in use that contain `query` (case-insensitive; empty or
     * absent: any), most used first, counted only over the items the caller
     * may read: the shared documents of folders whose drafts it may read,
     * the published shared documents and the folders it may read, and its
     * own private documents there (search's scope, `folderRoles`). A folder
     * whose access is unsettled counts for nothing; without a role map
     * nothing is suggested.
     */
    tagSuggestions(input) {
      return execute(input, ["actor", "query"], async (tx, actor, now) => {
        const query = suggestionKey(input.query);
        const roles = await folderRoles(tx, actor, now, { asSearch: true });
        if (!roles || typeof tx.tags?.suggest !== "function")
          return { tags: [] };
        const unsettled = new Set(roles.unsettled),
          settled = (list) => list.filter((id) => !unsettled.has(id));
        return {
          tags: await tx.tags.suggest({
            query,
            drafts: settled(roles.drafts),
            readable: settled(roles.readable),
            authorId: actor.id,
          }),
        };
      });
    },
    /**
     * DG-111 step 6: full-text search over every document the caller may
     * read, under the scan rule above. Candidates are the tenant's
     * non-deleted documents in id order. With the search index (DG-245)
     * they are pre-filtered by text only where the caller's folder roles
     * already allow that text (the head in their draft scope, else the
     * current publication), so the content of a document in a folder they
     * cannot read never changes which page stops where.
     * Each candidate is authorized before any of its text is matched:
     *
     * 1. the current head revision when the caller may author it, exactly
     *    as listDocuments (`document.read` and the authoring rule: a
     *    contributor or folder owner, and a private draft only for its
     *    author); otherwise
     * 2. the current publication when the caller may read it, exactly as
     *    listLibrary (`publication.read`); otherwise it is skipped silently.
     *
     * Only the authorized text is matched (`matchDocumentText` of the
     * content engine: title, node ids, references, icons, titles,
     * subtitles and descriptions), so every snippet is text the caller may
     * read. A non-matching authorized document is skipped without counting.
     * A policy state other than a plain denial fails closed, as in every
     * other read.
     *
     * DG-319: `tag:word` and `tag:"two words"` terms (at most 8) keep only
     * the documents holding every such tag (a project file also through its
     * folder's tags), selected by the tag key indexes before any policy
     * check; the rest of the query is matched as text. A query of tag terms
     * alone matches no text: every authorized document holding the tags is
     * a hit, with no title ranges or matches. A query with tag terms
     * searches no comments. Hits carry their tags.
     *
     * DG-331: `kinds` (optional, 1 to 16 distinct stored kinds) keeps only
     * documents of those kinds, in the candidate query itself (the MCP
     * find's `kind`), so a page is never filled with candidates
     * of other kinds. The page carries `indexed`: true when the search index
     * selected the candidates (or tag terms alone did), false when every
     * document was a candidate (the full-scan fallback above).
     *
     * DG-331 (the MCP find): `withinFolderId` (optional) keeps only the
     * documents in that folder or a folder below it, in the candidate query
     * itself; it narrows and never authorizes. `folderPaths: true` adds
     * `folderPaths`, each hit's visible folder (`folderId`) as its display
     * path ("Personal/acme", "Public/Platform"): the names of that folder
     * and of each ancestor the caller may read, from the facts the hit was
     * decided with (no further reads), up to the first one they may not.
     * `withoutTitleHits: true` leaves out the hits `titleOnly` returns (the
     * find's second pass, so its pages hold only the rest), and
     * `withoutComments: true` skips the comment search (the MCP returns no
     * comment threads). `excludeIds` (with `withoutTitleHits` only, 1 to
     * EXCLUDE_IDS_MAX distinct document IDs: the title hits the find
     * already returned) leaves those documents out of the candidate query
     * itself, so the second pass does not load them again only to drop
     * them; it narrows and never authorizes, and a document matched by its
     * title but not named here is still left out after its match.
     * DG-481: a ranked search takes `folderPaths` and `withoutComments` as
     * well (the MCP find's search); `withoutTitleHits` and `excludeIds`
     * stay the old search's.
     *
     * DG-331: the candidates are read in sets with the closure each head
     * pins (`prefetch.sets`, as `documents.prefetchRecords`), so a diagram
     * whose head pins catalog documents reads none of them one by one.
     */
    search(input) {
      // DG-624: a ranked search's steps, timed only with `searchSteps`.
      const step =
        input?.ranked === true ? searchStepTimer(searchSteps) : undefined;
      return execute(
        input,
        [
          "actor",
          "query",
          "titleOnly",
          "withoutTitleHits",
          "withoutComments",
          "excludeIds",
          "kinds",
          "withinFolderId",
          "folderPaths",
          "position",
          "limit",
          ...RANKED_SEARCH_KEYS,
        ],
        async (tx, actor, now) => {
          // DG-480: `ranked: true` asks for the ranked search (contract 3);
          // its arguments come only with it.
          if (input.ranked === undefined) {
            if (RANKED_SEARCH_KEYS.some((key) => input[key] !== undefined))
              factFailure("invalid-input");
            return legacySearch(tx, actor, now, input);
          }
          if (input.ranked !== true) factFailure("invalid-input");
          return rankedSearch(tx, actor, now, input, step);
        },
        undefined,
        step,
      );
    },
    /**
     * DG-332: one page of the documents of `kinds` (1 to 16 distinct stored
     * kinds) the caller may work with, selected by kind in the candidate
     * query itself (as search's `kinds`) and authorized as search does,
     * without any text: the head when the caller may read the draft
     * (`access` "author", or "viewer" for a reader of a colleague's shared
     * Personal folder), else the current publication ("reader"); anything
     * else is skipped silently. component_list used to walk up to 30
     * listing pages of every kind and keep the components.
     */
    listByKind(input) {
      return execute(
        input,
        ["actor", "kinds", "position", "limit"],
        async (tx, actor, now) => {
          const { position, limit, kinds } = input;
          pageArguments(position, limit);
          if (
            !Array.isArray(kinds) ||
            kinds.length < 1 ||
            kinds.length > 16 ||
            new Set(kinds).size !== kinds.length ||
            kinds.some(
              (k) => typeof k !== "string" || !/^[a-z][a-z0-9-]{0,63}$/.test(k),
            )
          )
            factFailure("invalid-input");
          const ledger = scanLedger(tx),
            { remaining, charge } = ledger;
          const loadFacts = (action, resource) =>
            createFactsLoader({
              ...settings,
              readBudget: remaining,
              sharedReads: true,
            }).load(tx, { actor, now, action, resource, operation: {} });
          const denied = (decision) =>
            !decision.allowed && SCAN_SKIPPED_DENIALS.includes(decision.code);
          const skip = (readConsumption, resource) => ({
            facts: {
              readConsumption,
              decision: { allowed: false, code: "not-found" },
            },
            resource,
          });
          const decided = (facts, action, resource, view) => {
            const decision = policyDecision(
              facts,
              actor,
              now,
              action,
              resource,
              IDENTITY_ONLY,
            );
            if (!decision.allowed && denied(decision))
              return skip(facts.readConsumption, resource);
            return {
              facts: {
                readConsumption: facts.readConsumption,
                decision,
                view: { ...view, facts },
              },
              resource,
            };
          };
          // DG-337: only the documents the caller could read at all are
          // candidates (`readScope`), so hidden ones are never examined or
          // counted; each is still authorized on its own below.
          const roles = await folderRoles(tx, actor, now, { asSearch: true });
          return policyScan(tx, {
            ledger,
            limit,
            position,
            fetch: (reads, after, n) =>
              reads.documents.listCandidates({
                tenantId: settings.tenantId,
                after,
                limit: n,
                kinds,
                ...(roles ? { readScope: readScope(roles, actor) } : {}),
                prefetch: { budget: prefetchBudget(remaining) },
              }),
            load: async (c) => {
              const head = {
                kind: "document",
                id: c.id,
                revisionId: c.headRevisionId,
              };
              // From metadata only first, as search: a folder the caller
              // cannot reach loads no document at all.
              const place = { kind: "folder", id: c.folderId };
              const folderFacts = await loadFacts("folder.read", place);
              const access = effectiveFolderAccess({
                facts: folderFacts,
                actor,
                now,
                folderId: c.folderId,
              });
              if (!access.allowed)
                return denied(access)
                  ? skip(folderFacts.readConsumption, head)
                  : {
                      facts: {
                        readConsumption: folderFacts.readConsumption,
                        decision: access,
                      },
                      resource: place,
                    };
              charge(folderFacts.readConsumption);
              const draft = draftAccess(access, c, actor.id);
              if (draft !== null) {
                const headFacts = await loadFacts("document.read", head);
                const result = decided(headFacts, "document.read", head, {
                  source: "head",
                  access: draft === "author" ? "author" : "viewer",
                });
                if (!result.facts.decision.allowed) return result;
                try {
                  authoringExists(
                    headFacts,
                    actor,
                    now,
                    headFacts.documents[c.id],
                  );
                } catch (e) {
                  if (e.code !== "not-found") throw e;
                  return skip(headFacts.readConsumption, head);
                }
                return result;
              }
              if (c.publicationId === null) return skip({}, head);
              const current = { kind: "publication", id: c.publicationId };
              return decided(
                await loadFacts("publication.read", current),
                "publication.read",
                current,
                { source: "publication", access: "reader" },
              );
            },
            decide: (facts) => facts.decision,
            toItem: (c, { view }) => {
              const { facts } = view;
              let title, kind, folderId, headRevisionId;
              if (view.source === "head") {
                const d = facts.documents[c.id];
                ({ title, kind, folderId, headRevisionId } = d);
              } else {
                const p = facts.publications[c.publicationId];
                if (!p || p.documentId !== c.id) factFailure();
                ({ title, kind, folderId } =
                  project.projectPublishedDocumentItem(
                    publishedItem(p, facts),
                  ));
                headRevisionId = null;
              }
              return {
                id: c.id,
                title,
                kind,
                folderId: visibleFolderId(facts, actor, now, folderId),
                headRevisionId,
                publicationId: c.publicationId,
                access: view.access,
              };
            },
            // DG-570: a document whose lineage names one in the Trash is
            // left out.
            skipMissing: true,
          });
        },
      );
    },
  };
  /**
   * DG-480 (RS-38 contracts 2 and 3): the ranked search. The statements of
   * `search-query.mjs` select and rank within the caller's scope (A1: the
   * folder roles of `folderRoles`, decided as search's own folder check);
   * only the page's rows (its limit plus OVERFETCH, never refilled: A6) are
   * then decided by the policy, exactly as the old search decides a
   * candidate (A2). A hit whose indexed source or revision is not the one
   * the policy authorized is dropped (A3), and its evidence parts are read
   * from that very source and revision (A4). While the part index is not
   * built, or the folder roles cannot be read in one set, the old search
   * answers with `indexed: false` (A5). Each statement leg runs in this
   * read transaction through its bounded savepoint (`tx.bounded`), the
   * evidence after the policy step in the same transaction; one that runs
   * out of time ends the search with what it found (`partial`). A
   * correction no hit of its page survives is never shown (contract 2,
   * section 6): the answer is then the original words' `none`.
   */
  async function rankedSearch(tx, actor, now, input, step) {
    const { position, limit } = input;
    if (
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > settings.readBudget.candidates
    )
      factFailure("invalid-input");
    // A continuation of the old search's answer (A5) stays the old search.
    // DG-486: its comment threads still follow the ranked search's ladder
    // options (`comments`): the comment index does not wait for the parts.
    const legacy = async (comments) => ({
      ...(await legacySearch(tx, actor, now, legacyInput(input), {
        tags: input.tags,
        comments,
      })),
      indexed: false,
    });
    if (typeof position === "string") {
      requireUuid(position);
      return legacy();
    }
    const at = rankedPosition(position);
    if (at === undefined) factFailure("invalid-input");
    const args = rankedArguments(input);
    // DG-486: the comment ladder's options, on either path.
    const commentOptions = {
      typing: args.typing,
      mode: args.mode,
      literal: args.literal,
    };
    if (typeof input.query !== "string" || !input.query.trim())
      factFailure("invalid-input");
    let tagLabels, rest;
    try {
      ({ tags: tagLabels, rest } = searchTagTerms(input.query));
    } catch {
      factFailure("invalid-input");
    }
    const typed = typedTerms(rest);
    for (const label of args.tags) {
      const tag = normalizeTag(label);
      if (tag === null) factFailure("invalid-input");
      if (!tagLabels.some((t) => tagKey(t) === tagKey(tag)))
        tagLabels.push(tag);
    }
    if (tagLabels.length > SEARCH_TAG_TERMS) factFailure("invalid-input");
    const kinds = [...new Set([...(args.kinds ?? []), ...typed.kinds])];
    if (kinds.length > 16) factFailure("invalid-input");
    if (typeof loadEngine !== "function") factFailure();
    const { searchDisplayText, queryWords, searchRangesOf, snippetOf } =
      await loadEngine();
    if (
      [searchDisplayText, queryWords, searchRangesOf, snippetOf].some(
        (f) => typeof f !== "function",
      )
    )
      factFailure();
    const words = queryWords(typed.rest).slice(0, MAX_WORDS);
    step?.("arguments");
    // Tag terms alone match no text: the old search answers them.
    if (!words.length) return legacy(commentOptions);
    if (!(await tx.readModels.documents.rankedSearchReady?.())) {
      if (at !== null) factFailure("invalid-input");
      return legacy(commentOptions);
    }
    step?.("index check");
    const roles = await folderRoles(tx, actor, now, { asSearch: true });
    step?.("role map");
    if (!roles) {
      if (at !== null) factFailure("invalid-input");
      return legacy(commentOptions);
    }
    const scope = {
      drafts: roles.drafts,
      readable: roles.readable,
      unsettled: roles.unsettled,
      actorId: actor.id,
      limits: settings.limits,
    };
    const filters = {
      kinds: kinds.length ? kinds : undefined,
      withinFolderId: args.withinFolderId,
      area: args.area ?? typed.area,
      tagKeys: tagLabels.map(tagKey),
      dateField: args.dateField,
      from: args.from,
      to: args.to,
      toBefore: args.toBefore,
      titleOnly: args.titleOnly,
      sort: args.sort,
    };
    const size = Math.min(limit, PAGE_MAX);
    // DG-216: a first page also finds comment threads, as before.
    const commentsAside =
      at === null &&
      input.withoutComments !== true &&
      args.objective !== "reference" &&
      !args.titleOnly &&
      tagLabels.length === 0 &&
      searchComments &&
      commentQueryWords(typed.rest).length > 0
        ? searchCommentsAside(
            store,
            commentSearch,
            actor,
            typed.rest,
            (hit) => project.validateManagedModel("CommentSearchHit", hit),
            // DG-486: the document search's ladder options.
            commentOptions,
          )
        : null;
    step?.("comments start");
    const leg = boundedLeg(tx);
    let answer =
      args.objective === "reference"
        ? await referenceStage({
            leg,
            words,
            args,
            scope,
            filters,
            at,
            size,
            targetReadable: () => targetReadable(tx, actor, now, args.target),
          })
        : await rankedStages({
            leg,
            words,
            typing: args.typing,
            mode: args.mode,
            literal: args.literal,
            namedOnly: args.objective === "jump",
            scope,
            filters,
            position: at,
            size,
            now,
          });
    // A word compiler that ran out of time: no words to mark.
    if (!answer.q) answer.q = compiledQuery(words, []);
    step?.("ladder");
    // A2: the policy decides the page's documents, in rank order.
    const rows = answer.rows;
    const ledger = scanLedger(tx);
    const order = new Map();
    for (const row of rows)
      if (!order.has(row.document_id)) order.set(row.document_id, order.size);
    const views = new Map();
    let examined = rows.length;
    if (order.size) {
      const scanned = await policyScan(tx, {
        ledger,
        limit: order.size,
        position: null,
        fetch: async (reads) => {
          const found = await reads.documents.listCandidates({
            tenantId: settings.tenantId,
            ids: [...order.keys()],
            after: null,
            limit: order.size,
            prefetch: { budget: prefetchBudget(ledger.remaining), sets: true },
          });
          return {
            items: [...found.items].sort(
              (a, b) => order.get(a.id) - order.get(b.id),
            ),
            exhausted: true,
          };
        },
        load: searchCandidateLoad(tx, actor, now, ledger),
        decide: (facts) => facts.decision,
        toItem: (c, { view }) => {
          views.set(c.id, { c, view });
          return c.id;
        },
        // DG-570: a hit whose lineage names a document in the Trash is left out.
        skipMissing: true,
      });
      // A read-budget stop: the rows after the last one decided wait.
      if (!scanned.exhausted) {
        const last = order.get(scanned.nextPosition);
        examined = rows.findIndex((row) => order.get(row.document_id) > last);
        if (examined < 0) examined = rows.length;
      }
    }
    step?.("policy");
    const taken = [];
    let consumed = 0;
    for (let i = 0; i < examined && taken.length < size; i++) {
      consumed = i + 1;
      const row = rows[i],
        seen = views.get(row.document_id);
      if (!seen) continue;
      const { c, view } = seen;
      // A3: the indexed row is the text the policy authorized, or nothing.
      const authorized =
        view.source === "head"
          ? view.facts.documents[c.id]?.headRevisionId
          : view.facts.publications[c.publicationId]?.revisionId;
      if (view.source !== row.source || authorized !== row.revision_id)
        continue;
      taken.push({ row, c, view });
    }
    // Contract 2, section 6: a correction is shown only with a hit. Any
    // other stage keeps its counts (DG-500: the scope already leaves out
    // each row whose closure the caller cannot read).
    if (at === null && !taken.length && answer.stage === "corrected") {
      answer = withoutHiddenCorrection(answer, 0);
      consumed = 0;
    }
    const more = consumed < answer.rows.length || !answer.ended;
    const nextOffset = (at?.o ?? 0) + consumed;
    let capped = answer.capped;
    let nextPosition = null;
    if (more && consumed > 0) {
      if (nextOffset >= MAX_HITS) capped = true;
      else
        nextPosition = {
          s: answer.stage,
          ...(answer.stage === "corrected" ? { c: answer.q.words } : {}),
          o: nextOffset,
        };
    }
    let partial = answer.partial;
    const q = answer.q;
    const ranges = (text) => searchRangesOf(text, q.words, q.stems);
    const display = (text) => searchDisplayText(text ?? "");
    const marked = (field, text, max) => {
      const shown = display(text);
      return snippetOf({ field, text: shown, ranges: ranges(shown) }, max);
    };
    const partOf = (documentId, p) => {
      const label = marked("boxTitle", p.label, SEARCH_LABEL_MAX);
      const part = {
        type: p.part_type,
        id: p.part_id ?? null,
        label: label.text,
        labelRanges: label.ranges,
      };
      if (p.body) {
        const snippet = marked("description", p.body);
        if (snippet.text)
          part.snippet = { text: snippet.text, ranges: snippet.ranges };
      }
      return part;
    };
    // The page's documents as their authorized text names them.
    const hitFolders = new Map();
    // DG-481: `folderPaths: true`, each shown folder's display path.
    const paths = input.folderPaths === true ? {} : null;
    const shown = taken.map(({ row, c, view }) => {
      const { facts } = view;
      let title, kind, folderId;
      if (view.source === "head")
        ({ title, kind, folderId } = facts.documents[c.id]);
      else {
        const p = facts.publications[c.publicationId];
        if (!p || p.documentId !== c.id) factFailure();
        ({ title, kind, folderId } = project.projectPublishedDocumentItem(
          publishedItem(p, facts),
        ));
      }
      hitFolders.set(c.id, c.folderId);
      const visible = visibleFolderId(facts, actor, now, folderId);
      if (paths && visible !== null && !Object.hasOwn(paths, visible))
        paths[visible] = visibleFolderPath(facts, actor, now, visible);
      return {
        row,
        fields: {
          id: c.id,
          title: display(title),
          kind,
          folderId: visible,
          state: hitState(row),
          updatedAt: new Date(row.updated_at).toISOString(),
          createdAt: new Date(row.created_at).toISOString(),
          ...ownerField(facts.documents[c.id]?.ownerId, undefined, facts),
        },
      };
    });
    step?.("page");
    let items;
    if (args.objective === "reference") {
      // `usedIn`: the documents in the caller's scope referencing each one.
      const usedIn = new Map();
      const ids = [...new Set(shown.map((s) => s.fields.id))];
      if (
        ids.length &&
        !(await leg(STATEMENT_MS, async (send) => {
          for (const r of (await send(...usedInStatement(ids, scope))).rows)
            usedIn.set(r.id, r.n);
        }))
      )
        partial = true;
      items = shown.map(({ row, fields }) =>
        project.validateShownModel("SearchReference", {
          ...fields,
          ...(row.part_type ? { part: partOf(fields.id, row) } : {}),
          reference: `ws/${fields.id}`,
          usedIn: usedIn.get(fields.id) ?? 0,
        }),
      );
      step?.("hits");
    } else {
      // A4: the evidence of each hit, from the source and revision decided.
      const evidence = new Map();
      if (shown.length && q.terms.length) {
        const finished = await leg(STATEMENT_MS, async (send) => {
          const found = await send(
            ...evidenceStatement(
              shown.map(({ row }) => ({
                id: row.document_id,
                source: row.source,
                revisionId: row.revision_id,
              })),
              q.any,
            ),
          );
          for (const r of found.rows) {
            const list = evidence.get(r.document_id) ?? [];
            list.push(r);
            evidence.set(r.document_id, list);
          }
        });
        if (!finished) partial = true;
      }
      step?.("evidence");
      items = shown.map(({ row, fields }) => {
        const found = evidence.get(fields.id) ?? [];
        const parts = found.map((p) => ({
          ...partOf(fields.id, p),
          link: partLink(
            fields.id,
            {
              type: p.part_type,
              id: p.part_id,
              stepIndex: p.step_index,
            },
            fields.kind,
          ),
        }));
        const titleRanges = ranges(fields.title).slice(0, 32);
        const titleMatch =
          row.tier <= 1 ||
          (row.tier === 5 &&
            q.words.every(
              (word) => searchRangesOf(fields.title, [word]).length > 0,
            ));
        return project.validateShownModel("SearchHit", {
          id: fields.id,
          title: fields.title,
          kind: fields.kind,
          folderId: fields.folderId,
          source: row.source,
          titleMatch,
          titleRanges,
          // The old field evidence, for one contract version: the parts'.
          matches: parts
            .flatMap((part) =>
              part.snippet?.text
                ? [{ field: "description", ...part.snippet }]
                : part.label
                  ? [
                      {
                        field: "boxTitle",
                        text: part.label,
                        ranges: part.labelRanges,
                      },
                    ]
                  : [],
            )
            .slice(0, 16),
          tier: row.tier,
          updatedAt: fields.updatedAt,
          createdAt: fields.createdAt,
          ...(fields.owner ? { owner: fields.owner } : {}),
          state: fields.state,
          ...(answer.stage === "any"
            ? {
                missing: (row.missing ?? [])
                  .map((i) => q.termWords[i - 1])
                  .filter((w) => typeof w === "string"),
              }
            : {}),
          parts,
          more: Math.max(0, (found[0]?.total ?? 0) - parts.length),
        });
      });
      step?.("hits");
      await attachHitTags(tx, items, hitFolders);
      step?.("tags");
    }
    // The facets of a first page (contract 2, section 4).
    const facets = {};
    if (at === null && answer.facets) {
      const groups = answer.facets.groups ?? [];
      // The contract bounds the map at 64 kinds, chosen as the timeline's (DG-514).
      facets.counts = facetCounts(groups);
      facets.timeline = timelineOf(groups, now);
      facets.tagCounts = (answer.facets.tags ?? [])
        .filter((t) => typeof t.tag === "string" && t.tag)
        .map(({ tag, count }) => ({ tag, count }));
    }
    step?.("facets");
    // DG-216: the comment threads found aside, on their own connection.
    const comments = commentsAside ? await commentsAside.take() : undefined;
    step?.("comments");
    return {
      items,
      nextPosition,
      exhausted: nextPosition === null,
      policyVersion: String(tx.policyEpoch),
      indexed: true,
      stage: answer.stage,
      ...(answer.corrected !== undefined && answer.stage === "corrected"
        ? { corrected: answer.corrected }
        : {}),
      ...(capped ? { capped: true } : {}),
      ...(partial ? { partial: true } : {}),
      ...facets,
      ...(commentsAside ? { comments } : {}),
      ...(paths ? { folderPaths: paths } : {}),
    };
  }
  /**
   * DG-480: objective `reference` (contract 3, section 1): one statement of
   * parts by name, in rank order, from `at.o` on.
   */
  async function referenceStage({
    leg,
    words,
    args,
    scope,
    filters,
    at,
    size,
    targetReadable,
  }) {
    const offset = at?.o ?? 0;
    const answer = {
      q: null,
      stage: "none",
      rows: [],
      ended: true,
      capped: false,
      partial: false,
      facets: null,
    };
    const page = {
      offset,
      limit: Math.max(0, Math.min(size + OVERFETCH, MAX_HITS - offset)),
    };
    if (!page.limit) return answer;
    // DG-515: a target the caller cannot read answers as if no document
    // matched, before any statement, so nothing tells whether it exists.
    if (args.target !== undefined && !(await targetReadable())) return answer;
    const finished = await leg(STATEMENT_MS, async (send) => {
      const [sql, values] = compileStatement(words, args.typing);
      const q = compiledQuery(words, (await send(sql, values)).rows);
      answer.q = q;
      if (!q.terms.length) return;
      const found = (
        await send(
          ...referenceStatement({
            q,
            scope,
            filters,
            partTypes: args.partTypes ?? PART_TYPES,
            page,
            target: args.target,
          }),
        )
      ).rows;
      const total = found[0]?.total ?? 0;
      if (total >= CANDIDATES) answer.capped = true;
      answer.rows = found.filter((r) => r.document_id !== null);
      answer.ended = answer.rows.length < page.limit;
      if (answer.rows.length) answer.stage = "all";
    });
    if (!finished) answer.partial = true;
    if (!answer.q) answer.q = compiledQuery(words, []);
    return answer;
  }
  /**
   * DG-515: whether the caller may read document `id`, decided as a search
   * candidate is (`searchCandidateLoad`: its head for an author, else its
   * current publication). A missing, deleted or denied document is not; an
   * unknown or unavailable policy state fails closed (`policyScan`).
   */
  async function targetReadable(tx, actor, now, id) {
    const ledger = scanLedger(tx);
    const scanned = await policyScan(tx, {
      ledger,
      limit: 1,
      position: null,
      fetch: async (reads) => {
        const found = await reads.documents.listCandidates({
          tenantId: settings.tenantId,
          ids: [id],
          // DG-574: "used in" is asked of an owned chart too; DG-570: and
          // of an archived design draft, which its author still opens by id.
          owned: true,
          archived: true,
          after: null,
          limit: 1,
          prefetch: { budget: prefetchBudget(ledger.remaining), sets: true },
        });
        return {
          items: found.items.filter((c) => c.id === id),
          exhausted: true,
        };
      },
      load: searchCandidateLoad(tx, actor, now, ledger),
      decide: (facts) => facts.decision,
      toItem: (c) => c.id,
    });
    return scanned.items.includes(id);
  }
  /**
   * The search of DG-111 to DG-337 (see `search`): candidates in id order,
   * each authorized and then matched by the content engine. DG-480: also
   * the answer of a ranked search while the part index is not built.
   */
  async function legacySearch(tx, actor, now, input, { tags, comments } = {}) {
    const { position, limit } = input;
    pageArguments(position, limit);
    if (typeof input.query !== "string" || !input.query.trim())
      factFailure("invalid-input");
    // DG-319: the `tag:` terms select by tag; the rest is the text.
    let tagTerms, query;
    try {
      ({ tags: tagTerms, rest: query } = searchTagTerms(input.query));
    } catch {
      factFailure("invalid-input");
    }
    const textless = query === "";
    // DG-480: the ranked search's `tags` argument, as its `tag:` terms (the
    // old search's one filter of the ranked arguments; the rest it ignores).
    if (tags !== undefined) {
      if (!Array.isArray(tags)) factFailure("invalid-input");
      for (const raw of tags) {
        const tag = normalizeTag(raw);
        if (tag === null) factFailure("invalid-input");
        if (!tagTerms.some((t) => tagKey(t) === tagKey(tag)))
          tagTerms.push(tag);
      }
      if (tagTerms.length > SEARCH_TAG_TERMS) factFailure("invalid-input");
    }
    const tagKeys = tagTerms.map(tagKey);
    if (tagKeys.length && !tx.tags) factFailure();
    if (input.titleOnly !== undefined && input.titleOnly !== true)
      factFailure("invalid-input");
    // DG-284 (Q7): only the authorized title is matched; no comments.
    const titleOnly = input.titleOnly === true;
    // DG-331: the find's second pass leaves the title hits out.
    for (const key of ["withoutTitleHits", "withoutComments"])
      if (input[key] !== undefined && input[key] !== true)
        factFailure("invalid-input");
    const withoutTitleHits = input.withoutTitleHits === true;
    if (titleOnly && withoutTitleHits) factFailure("invalid-input");
    // DG-331: the title hits the second pass leaves out by id.
    const excludeIds = input.excludeIds;
    if (
      excludeIds !== undefined &&
      (!withoutTitleHits ||
        !Array.isArray(excludeIds) ||
        excludeIds.length < 1 ||
        excludeIds.length > EXCLUDE_IDS_MAX ||
        new Set(excludeIds).size !== excludeIds.length)
    )
      factFailure("invalid-input");
    excludeIds?.forEach(requireUuid);
    // DG-331: the kinds the candidate query keeps.
    const kinds = input.kinds;
    if (
      kinds !== undefined &&
      (!Array.isArray(kinds) ||
        kinds.length < 1 ||
        kinds.length > 16 ||
        new Set(kinds).size !== kinds.length ||
        kinds.some(
          (k) => typeof k !== "string" || !/^[a-z][a-z0-9-]{0,63}$/.test(k),
        ))
    )
      factFailure("invalid-input");
    // DG-331: the folder tree the candidates come from.
    const within =
      input.withinFolderId === undefined
        ? undefined
        : requireUuid(input.withinFolderId);
    if (input.folderPaths !== undefined && input.folderPaths !== true)
      factFailure("invalid-input");
    const paths = input.folderPaths === true ? {} : null;
    if (typeof loadEngine !== "function") factFailure();
    const { matchDocumentText, searchDisplayText, queryWords } =
      await loadEngine();
    if (
      typeof matchDocumentText !== "function" ||
      typeof searchDisplayText !== "function"
    )
      factFailure();
    // DG-216: a first page with words also searches comments, on its
    // own read connection while the documents are searched here.
    const commentsAside =
      position === null &&
      !titleOnly &&
      input.withoutComments !== true &&
      tagKeys.length === 0 &&
      searchComments &&
      commentQueryWords(query).length > 0
        ? searchCommentsAside(
            store,
            commentSearch,
            actor,
            query,
            (hit) => project.validateManagedModel("CommentSearchHit", hit),
            // DG-486: a ranked search answered here keeps its ladder options.
            comments,
          )
        : null;
    const ledger = scanLedger(tx),
      { remaining } = ledger;
    // DG-245: with the search index, the candidates are only the
    // documents whose text the caller's folder roles let them match
    // and whose indexed text holds every query word (see
    // `documents.listCandidates` `searchScope`); every returned
    // candidate is still authorized and matched below. Without it (an
    // unfinished backfill, a tenant past ROLE_MAP_FOLDERS, a query the
    // matcher refuses) the candidates are the documents the caller
    // could read at all (DG-337 `readScope`, below).
    let narrowing = {};
    // DG-331: whether the index (or tag terms alone) selected them.
    let indexed = textless;
    const words =
      !textless && typeof queryWords === "function" ? queryWords(query) : [];
    if (
      words.length >= 1 &&
      words.length <= SEARCH_INDEX_MAX_WORDS &&
      (await tx.readModels.documents.searchIndexReady?.()) === true
    ) {
      const roles = await folderRoles(tx, actor, now, {
        asSearch: true,
      });
      if (roles) indexed = true;
      if (roles)
        narrowing = {
          searchScope: {
            ...readScope(roles, actor),
            // As the index stores text (search-text.mjs `storable`).
            words: words.map((w) => w.replaceAll("\0", "\n").toWellFormed()),
          },
        };
    } else {
      // DG-337: without the index (or with tag terms alone), the
      // candidates are still only the documents the caller could read
      // at all (see `documents.listCandidates` `readScope`), so a
      // hidden one is never examined or counted; each is authorized
      // and matched below as before.
      const roles = await folderRoles(tx, actor, now, {
        asSearch: true,
      });
      if (roles) narrowing = { readScope: readScope(roles, actor) };
    }
    // Authorized text matched on this page (see SEARCH_MATCH_BUDGET).
    let matched = 0;
    // DG-319: each hit's folder, for a project file's tags.
    const hitFolders = new Map();
    const page = await policyScan(tx, {
      ledger,
      limit,
      position,
      fetch: (reads, after, n) =>
        reads.documents.listCandidates({
          tenantId: settings.tenantId,
          after,
          limit: n,
          ...narrowing,
          ...(tagKeys.length ? { tagKeys } : {}),
          ...(kinds ? { kinds } : {}),
          ...(within ? { folderTree: within } : {}),
          ...(excludeIds ? { excludeIds } : {}),
          // DG-245: the page's rows in batches; DG-331: with each
          // head's pinned closure (`sets`).
          prefetch: {
            budget: prefetchBudget(remaining),
            sets: true,
          },
        }),
      load: searchCandidateLoad(tx, actor, now, ledger),
      decide: (facts) => facts.decision,
      toItem: (c, { view }) => {
        const { facts } = view;
        let text, title, kind, folderId;
        if (view.source === "head") {
          const d = facts.documents[c.id];
          text = facts.revisions[d.headRevisionId]?.yaml;
          ({ title, kind, folderId } = d);
        } else {
          const p = facts.publications[c.publicationId];
          if (!p || p.documentId !== c.id) factFailure();
          text = facts.revisions[p.revisionId]?.yaml;
          ({ title, kind, folderId } = project.projectPublishedDocumentItem(
            publishedItem(p, facts),
          ));
        }
        if (typeof text !== "string") factFailure();
        // DG-590: found by its title alone, by everybody, as in the index.
        if (kind === "form") text = "";
        hitFolders.set(c.id, c.folderId);
        if (paths) {
          const shown = visibleFolderId(facts, actor, now, folderId);
          if (shown !== null && !Object.hasOwn(paths, shown))
            paths[shown] = visibleFolderPath(facts, actor, now, shown);
        }
        // DG-319: tag terms alone: the tags selected the hit.
        if (textless)
          return project.validateShownModel("SearchHit", {
            id: c.id,
            title: searchDisplayText(title),
            kind,
            folderId: visibleFolderId(facts, actor, now, folderId),
            source: view.source,
            titleMatch: false,
            titleRanges: [],
            matches: [],
          });
        // The per-page match budget: past it, this candidate starts
        // the next page (the page's first match always fits).
        // DG-284 (Q7): title-only matches the title and no text.
        const cost = title.length + (titleOnly ? 0 : text.length);
        if (matched > 0 && matched + cost > searchMatchBudget)
          return SCAN_DEFER;
        matched += cost;
        const match = matchDocumentText({
          title,
          text: titleOnly ? "" : text,
          query,
          kind,
        });
        if (
          !match ||
          (titleOnly && !match.titleMatch) ||
          (withoutTitleHits && match.titleMatch)
        )
          return undefined;
        return project.validateShownModel("SearchHit", {
          id: c.id,
          // Control characters and lone surrogates become one
          // replacement unit each, so the title ranges stay valid.
          title: searchDisplayText(title),
          kind,
          folderId: visibleFolderId(facts, actor, now, folderId),
          source: view.source,
          titleMatch: match.titleMatch,
          titleRanges: (match.titleRanges ?? []).slice(0, 32),
          matches: (match.reasons ?? []).slice(0, 16),
        });
      },
      // DG-570: a hit whose lineage names a document in the Trash is left out.
      skipMissing: true,
    });
    await attachHitTags(tx, page.items ?? [], hitFolders);
    if (paths) {
      // Only the folders of this page's hits.
      const kept = {};
      for (const hit of page.items ?? [])
        if (hit.folderId !== null && Object.hasOwn(paths, hit.folderId))
          kept[hit.folderId] = paths[hit.folderId];
      page.folderPaths = kept;
    }
    // DG-216: the first page also carries the comment threads whose
    // text holds every word, each decided by the comment policy; none
    // when that search failed or was not ready in time.
    if (!commentsAside) return { ...page, indexed };
    return { ...page, indexed, comments: await commentsAside.take() };
  }
  /**
   * DG-245: a search candidate's policy step (`load` of its policy scan),
   * shared by the ranked search (DG-480, the page's rows only). From
   * metadata first (the folder), then only the closure that will be matched:
   * the head for an author, else the current publication. Denials the scan
   * skips come back as `not-found`; anything else fails closed.
   * DG-590: a form passes for its title (`IDENTITY_ONLY`), so no caller may
   * answer its text: a form is indexed by its title alone (search-fields.ts),
   * and the unranked search matches no text of one.
   */
  function searchCandidateLoad(tx, actor, now, ledger) {
    const { remaining, charge } = ledger;
    const loadFacts = (action, resource) =>
      createFactsLoader({
        ...settings,
        readBudget: remaining,
        sharedReads: true,
      }).load(tx, {
        actor,
        now,
        action,
        resource,
        operation: {},
      });
    const denied = (decision) =>
      !decision.allowed && SCAN_SKIPPED_DENIALS.includes(decision.code);
    return async (c) => {
      const head = {
        kind: "document",
        id: c.id,
        revisionId: c.headRevisionId,
      };
      const skip = (readConsumption) => ({
        facts: {
          readConsumption,
          decision: { allowed: false, code: "not-found" },
        },
        resource: head,
      });
      // 1. From metadata only (the candidate row, its folder chain
      // and grants), before any content loads: which text could the
      // caller match? Both later reads need folder access, so a
      // folder the caller cannot reach loads no content at all.
      const place = { kind: "folder", id: c.folderId };
      const folderFacts = await loadFacts("folder.read", place);
      const access = effectiveFolderAccess({
        facts: folderFacts,
        actor,
        now,
        folderId: c.folderId,
      });
      if (!access.allowed)
        return denied(access)
          ? skip(folderFacts.readConsumption)
          : // Unavailable or unknown policy state: fail closed.
            {
              facts: {
                readConsumption: folderFacts.readConsumption,
                decision: access,
              },
              resource: place,
            };
      charge(folderFacts.readConsumption);
      const author = draftAccess(access, c, actor.id) !== null;
      // 2. Only the closure that will be matched is loaded: the head
      // for an author (never then also the publication), else the
      // current publication.
      if (author) {
        const headFacts = await loadFacts("document.read", head);
        const headDecision = policyDecision(
          headFacts,
          actor,
          now,
          "document.read",
          head,
          IDENTITY_ONLY,
        );
        if (!headDecision.allowed)
          return denied(headDecision)
            ? skip(headFacts.readConsumption)
            : {
                facts: {
                  readConsumption: headFacts.readConsumption,
                  decision: headDecision,
                },
                resource: head,
              };
        try {
          authoringExists(headFacts, actor, now, headFacts.documents[c.id]);
        } catch (e) {
          if (e.code !== "not-found") throw e;
          return skip(headFacts.readConsumption);
        }
        return {
          facts: {
            readConsumption: headFacts.readConsumption,
            decision: headDecision,
            view: { source: "head", facts: headFacts },
          },
          resource: head,
        };
      }
      // Already charged above: nothing more was read.
      if (c.publicationId === null) return skip({});
      const current = { kind: "publication", id: c.publicationId };
      const publicationFacts = await loadFacts("publication.read", current);
      return {
        facts: {
          readConsumption: publicationFacts.readConsumption,
          decision: policyDecision(
            publicationFacts,
            actor,
            now,
            "publication.read",
            current,
            IDENTITY_ONLY,
          ),
          view: { source: "publication", facts: publicationFacts },
        },
        resource: current,
      };
    };
  }
  /**
   * DG-319: each search hit's tags, in place: the document's own, and for a
   * project file its project folder's (a project's tags are its folder's).
   */
  async function attachHitTags(tx, hits, folderOf) {
    if (!hits.length || !tx.tags) return;
    const own = await tx.tags.documentTags(hits.map((h) => h.id));
    const projectFolders = [
      ...new Set(
        hits
          .filter((h) => h.kind === "project" && folderOf.has(h.id))
          .map((h) => folderOf.get(h.id)),
      ),
    ];
    const folders = projectFolders.length
      ? await tx.tags.folderTags(projectFolders)
      : {};
    for (const hit of hits) {
      const viaFolder =
        hit.kind === "project" ? folders[folderOf.get(hit.id)] : undefined;
      const tags = viaFolder?.length ? viaFolder : own[hit.id];
      if (tags?.length) hit.tags = tags;
    }
  }
  /**
   * DG-325: the Design area page's `viewer` (whether the caller is an administrator, the
   * sections of this page they may change, each section's named design owners as people) and
   * the tenant's current `defaults` (a document ID per design kind, or null, also when this
   * reader may not read that design's current publication: `readableDefaults`). The viewer is
   * built from the facts the page already loaded; a display hint, every write is evaluated
   * again.
   */
  function designViewer({ tx, actor, now, facts, children, ledger }) {
    const v = designAreaViewer({
      actor,
      facts,
      now,
      sectionIds: [],
    });
    requireAllowed(v);
    const sections = children.map(({ id, facts: f }) => {
      const s = designAreaViewer({ actor, facts: f, now, sectionIds: [id] });
      requireAllowed(s);
      const people = Object.values(f.subjects ?? {});
      return {
        folderId: id,
        changes: s.changes.includes(id),
        owners: (s.owners[id] ?? []).flatMap((objectId) => {
          const person = people.find((p) => p.objectId === objectId);
          return person ? [subject(person)] : [];
        }),
      };
    });
    return (async () => ({
      viewer: { administrator: v.administrator, sections },
      defaults: await readableDefaults(tx, actor, now, ledger),
      packages: await readablePackages(tx, actor, now, ledger),
    }))();
  }
  /**
   * DG-603: one design system's overview (`DesignSystem`); `system` is a package document ID or
   * `base`. Shared by `designSystem` and its DESIGN.md export (DG-607). DG-625: `countsUsage`
   * false leaves the usage counts out.
   */
  async function designSystemDetail(tx, actor, now, system, options) {
    const only = system === BASE_SYSTEM ? BASE_SYSTEM : requireUuid(system);
    const [found] = await designSystemsOf(tx, actor, now, only, options);
    if (!found) throw new ManagedReadError("not-found");
    // DG-605: the artwork's usage, authors and colours, measured on this one-system read.
    // DG-606: the members' stored manifests draw the Slides and Documents parts.
    return systemDetail(
      found.system,
      found.effective,
      found.usage,
      found.pieces,
      found.manifests,
      // DG-623: the uses of each story design's layouts and each document design.
      found.designUses,
    );
  }
  /**
   * DG-625: the overview's designs, read in the area read's own transaction
   * and budget: for each listed section with a design kind
   * (`SECTION_DESIGN_KIND`), the current publications of its documents of
   * that kind the caller may read, in the library's order (title, then id),
   * each as the library lists it (`document`, a `PublishedDocumentItem`)
   * with the text its published read answers (`source`, the publication's
   * root YAML). Each candidate is decided on its own by `publication.read`
   * on render facts, exactly as `GET /api/v1/documents/{documentId}/published`
   * decides, so nothing refused there is answered here. A section that
   * holds more than the limit answers its first `SECTION_DESIGN_LIMIT`
   * designs, the most the page shows, as complete: the page needs no other
   * read for it, however many designs it holds. Only a section the budget
   * stops before its limit answers `complete: false` and what it read; the
   * page then reads that section the way it does without this.
   */
  async function areaDesigns({ tx, actor, now, ledger, children }, include) {
    if (include !== "designs") factFailure("invalid-input");
    const limit = Math.min(
      SECTION_DESIGN_LIMIT,
      settings.readBudget.candidates,
    );
    const sections = [];
    for (const { id: folderId, facts: folder } of children) {
      const kind = SECTION_DESIGN_KIND[folder.folders?.[folderId]?.slot];
      if (kind === undefined) continue;
      let page;
      try {
        page = await policyScan(tx, {
          ledger,
          limit,
          position: null,
          fetch: (reads, after, n) =>
            reads.publications.listCandidates({
              tenantId: settings.tenantId,
              folderId,
              currentOnly: true,
              order: "title",
              after,
              limit: n,
              prefetch: { budget: prefetchBudget(ledger.remaining) },
            }),
          load: (c) => {
            const resource = { kind: "publication", id: c.id };
            return factsFor(
              tx,
              actor,
              now,
              "publication.read",
              resource,
              { render: true },
              ledger.remaining,
            ).then((facts) => ({ facts, resource }));
          },
          decide: (facts, resource) =>
            policyDecision(facts, actor, now, "publication.read", resource),
          toItem: (c, facts) => {
            const document = project.projectPublishedDocumentItem(
              publishedItem(facts.publications[c.id], facts),
            );
            return document.kind === kind
              ? {
                  document,
                  source: rootFor(facts, {
                    type: "publication",
                    publicationId: c.id,
                  }).yaml,
                }
              : undefined;
          },
        });
      } catch (e) {
        // The budget ran out before this section's first candidate.
        if (
          e?.code === "read-budget-exceeded" ||
          (e instanceof ManagedReadError && e.code === "capacity-exceeded")
        ) {
          sections.push({ folderId, complete: false, items: [] });
          continue;
        }
        throw e;
      }
      sections.push({
        folderId,
        // A full page is the page's whole answer, whether the look-ahead
        // found another design or the budget stopped it there.
        complete: page.exhausted === true || page.items.length === limit,
        items: page.items,
      });
    }
    return sections;
  }
  /**
   * DG-603: the design systems `actor` may read (`design-systems.mjs`), every decision charged
   * to one scan ledger: packages by `publication.read` on their current publication, content
   * by `followerReader`.
   */
  async function designSystemsOf(tx, actor, now, only, options) {
    return (await designHomeOf(tx, actor, now, only, options)).systems;
  }
  /**
   * DG-611-c (milestone 5): `designSystemsOf` with the Design home's health (`loadDesignHome`).
   * A folder counts there only when the actor may read it (`folder.read`), an asset only when
   * `followerReader` admits it, the rule of `usage.total`.
   */
  async function designHomeOf(
    tx,
    actor,
    now,
    only,
    { countsUsage = true } = {},
  ) {
    const ledger = scanLedger(tx);
    const { placed, mayRead } = systemReader(tx, actor, now, ledger);
    const authorized = async (action, resource) => {
      const facts = await factsFor(
        tx,
        actor,
        now,
        action,
        resource,
        {},
        ledger.remaining,
      );
      ledger.charge(facts.readConsumption);
      requireAllowed(policyDecision(facts, actor, now, action, resource));
    };
    const defaults = await readableDefaults(tx, actor, now, ledger);
    const readsFolder = async (folderId) => {
      try {
        await authorized("folder.read", { kind: "folder", id: folderId });
        return true;
      } catch (error) {
        if (isRefusal(error)) return false;
        throw error;
      }
    };
    return loadDesignHome(tx, {
      tenantId: settings.tenantId,
      only,
      mayRead,
      defaultThemeId: defaults.theme,
      readsContent: followerReader(authorized),
      prepare: (documentIds) => designSetReads(tx, ledger, documentIds),
      readsFolder,
      countsUsage,
      place: (entry) =>
        systemPlace(
          tx,
          ledger,
          actor,
          now,
          entry,
          placed.get(entry.publicationId),
        ),
    });
  }
  /**
   * DG-603: the folder tree (`prefetchedTree`) and the records of `documentIds`
   * (`documents.prefetchRecords`, with their publications), entered into this read
   * transaction's shared reads, so each design system and usage decision after it answers from
   * memory instead of its own statements, charged and refused exactly as its own reads would be.
   * The policy still decides every document on its own. Nothing without the set reads (test
   * doubles of `readModels`).
   */
  async function designSetReads(tx, ledger, documentIds) {
    const ids = [...new Set(documentIds)];
    if (!ids.length) return;
    await prefetchedTree(tx);
    const reads = tx.readModels?.withMetadataBudget?.({
      maxBytes: budgetFor(tx).metadataBytes,
      repeatable: true,
      shared: true,
    });
    if (typeof reads?.documents?.prefetchRecords !== "function") return;
    for (let i = 0; i < ids.length; i += DESIGN_SET_IDS)
      await reads.documents.prefetchRecords({
        tenantId: settings.tenantId,
        ids: ids.slice(i, i + DESIGN_SET_IDS),
        budget: prefetchBudget(ledger.remaining),
      });
  }
  /**
   * DG-619: the names of the design systems `actor` may read (`loadDesignSystemNames`), each
   * package decided as `designSystemsOf` decides it, and nothing else read.
   */
  async function designSystemNamesOf(tx, actor, now) {
    const ledger = scanLedger(tx);
    const { placed, mayRead } = systemReader(tx, actor, now, ledger);
    const defaults = await readableDefaults(tx, actor, now, ledger);
    return loadDesignSystemNames(tx, {
      mayRead,
      defaultThemeId: defaults.theme,
      prepare: (documentIds) => designSetReads(tx, ledger, documentIds),
      place: (entry) =>
        systemPlace(
          tx,
          ledger,
          actor,
          now,
          entry,
          placed.get(entry.publicationId),
        ),
    });
  }
  /**
   * DG-603 carry-over 2: the facts of folder `id` and its ancestry up to its own restricted
   * boundary, for `systemPlace`'s walk past one; charged to `ledger`. Null when the folder is
   * gone; any other failure, a spent budget included, propagates.
   */
  async function folderFactsFor(tx, actor, now, ledger, id) {
    try {
      const facts = await factsFor(
        tx,
        actor,
        now,
        "folder.read",
        { kind: "folder", id },
        {},
        ledger.remaining,
      );
      ledger.charge(facts.readConsumption);
      return facts;
    } catch (e) {
      if (e.code !== "not-found") throw e;
      return null;
    }
  }
  /**
   * `mayRead(publicationId)` by `publication.read`, its facts kept in `placed` for `systemPlace`.
   * DG-611 (owner decision 2026-12-20): a design that is shared with a person on its own, who
   * may not read its folder, still opens for them; `sharedPublicationFacts` decides that case.
   */
  function systemReader(tx, actor, now, ledger) {
    const placed = new Map();
    const mayRead = async (publicationId) => {
      if (!placed.has(publicationId))
        placed.set(
          publicationId,
          await publicationFactsFor(tx, actor, now, ledger, publicationId, {
            shared: true,
          }),
        );
      return placed.get(publicationId) !== null;
    };
    return { placed, mayRead };
  }
  /** DG-603: where a package lives, its design owners and its last publication. */
  async function systemPlace(tx, ledger, actor, now, entry, facts) {
    const publication = facts?.publications?.[entry.publicationId];
    const folderId = facts?.documents?.[entry.documentId]?.folderId ?? null;
    // DG-603 reviewer carry-over 2: the path names only the folders the reader may read, from
    // the package's folder up to the first one they may not (as `visibleFolderPath`); whether
    // the package is official still looks at the whole chain. A load's folders end at the
    // first restricted folder (the policy needs nothing above it), so the chain above one is
    // read as its parent's own facts, charged to the same ledger, and decided with them.
    const path = [];
    let area = "folder";
    let readable = true;
    let depth = 0;
    let held = facts;
    let folder = folderId ? held?.folders?.[folderId] : undefined;
    while (folder && depth < 32) {
      depth += 1;
      readable =
        readable &&
        policyDecision(held, actor, now, "folder.read", {
          kind: "folder",
          id: folder.id,
        }).allowed;
      if (readable) path.unshift(folder.name);
      if (folder.slot === "design-root") {
        area = "design";
        break;
      }
      const parentId = folder.parentId;
      if (!parentId) break;
      if (!held.folders?.[parentId])
        held = await folderFactsFor(tx, actor, now, ledger, parentId);
      folder = held?.folders?.[parentId];
    }
    const shownFolderId =
      folderId &&
      facts.folders?.[folderId] &&
      policyDecision(facts, actor, now, "folder.read", {
        kind: "folder",
        id: folderId,
      }).allowed
        ? folderId
        : null;
    let owners = [];
    if (folderId) {
      const v = designAreaViewer({ actor, facts, now, sectionIds: [folderId] });
      const people = Object.values(facts.subjects ?? {});
      owners = (v.owners[folderId] ?? []).flatMap((objectId) => {
        const person = people.find((p) => p.objectId === objectId);
        return person ? [subject(person)] : [];
      });
    }
    return {
      official: area === "design",
      lives: { area, folderId: shownFolderId, path },
      owners,
      lastPublished:
        publication?.approver && publication.createdAt
          ? {
              by: subject(publication.approver),
              at: new Date(publication.createdAt).toISOString(),
            }
          : null,
    };
  }
  /**
   * `readsPublication`, answering the loaded facts when readable, else null. With `shared`, a
   * publication its folder refuses is still read by a person who may read its document's
   * published revision directly (`sharedPublicationFacts`).
   */
  async function publicationFactsFor(
    tx,
    actor,
    now,
    ledger,
    id,
    { shared = false } = {},
  ) {
    const resource = { kind: "publication", id };
    let facts = null;
    try {
      facts = await factsFor(
        tx,
        actor,
        now,
        "publication.read",
        resource,
        {},
        ledger.remaining,
      );
      ledger.charge(facts.readConsumption);
      requireAllowed(
        policyDecision(facts, actor, now, "publication.read", resource),
      );
      return facts;
    } catch (e) {
      if (e.code !== "not-found" && e.code !== "forbidden") throw e;
      return shared && facts
        ? sharedPublicationFacts(tx, actor, now, ledger, facts, id)
        : null;
    }
  }
  /**
   * DG-611 (owner decision 2026-12-20): the facts of publication `id` for a person its folder
   * refuses who may still read the published revision of its document through `document.read`
   * (a single-asset share, DG-301), or null. Only the publication of a document's own revision
   * counts; the answer carries the publication record so `systemPlace` reads it as before.
   */
  async function sharedPublicationFacts(tx, actor, now, ledger, loaded, id) {
    const pub = loaded.publications?.[id];
    if (!pub || pub.revisionDocumentId !== pub.documentId) return null;
    const resource = {
      kind: "document",
      id: pub.documentId,
      revisionId: pub.revisionId,
    };
    try {
      const facts = await factsFor(
        tx,
        actor,
        now,
        "document.read",
        resource,
        {},
        ledger.remaining,
      );
      ledger.charge(facts.readConsumption);
      requireAllowed(
        policyDecision(facts, actor, now, "document.read", resource),
      );
      return {
        ...facts,
        publications: { ...(facts.publications ?? {}), [id]: pub },
      };
    } catch (e) {
      if (e.code !== "not-found" && e.code !== "forbidden") throw e;
      return null;
    }
  }
  /** Whether `actor` may read publication `id`, charged to `ledger`; other failures propagate. */
  /**
   * DG-611-c: sets `design` on a listed page's folders (`kind` "folder") or documents
   * ("document"), every decision charged to `ledger` (listing-designs.mjs). A folder names its
   * nearest system's package only to a reader of that package document (FolderDesignSystem's
   * rule); a document names its resolved system only to a reader of its current publication.
   */
  async function withListingDesigns(tx, actor, now, ledger, kind, page) {
    const items = page?.items ?? [];
    if (!items.length) return page;
    if (kind === "folder")
      await folderDesigns(tx, items, {
        readsPackage: (id) => readsDesignPackage(tx, actor, now, ledger, id),
      });
    else {
      const mayRead = (publicationId) =>
        readsPublication(tx, actor, now, ledger, publicationId);
      await documentDesigns(tx, items, {
        readable: async ({ publicationId }) => mayRead(publicationId),
        mayRead,
        tenantId: settings.tenantId,
      });
    }
    return page;
  }
  /** DG-611-c: whether `actor` may read live design-package document `id`. */
  async function readsDesignPackage(tx, actor, now, ledger, id) {
    const resource = { kind: "document", id };
    try {
      const facts = await factsFor(
        tx,
        actor,
        now,
        "document.read",
        resource,
        {},
        ledger.remaining,
      );
      ledger.charge(facts.readConsumption);
      const document = facts.documents?.[id];
      if (document?.kind !== "design-package" || document.deletedAt != null)
        return false;
      requireAllowed(
        policyDecision(facts, actor, now, "document.read", {
          ...resource,
          revisionId: document.headRevisionId,
        }),
      );
      return true;
    } catch (e) {
      if (e.code !== "not-found" && e.code !== "forbidden") throw e;
      return false;
    }
  }
  async function readsPublication(tx, actor, now, ledger, id) {
    const resource = { kind: "publication", id };
    try {
      const facts = await factsFor(
        tx,
        actor,
        now,
        "publication.read",
        resource,
        {},
        ledger.remaining,
      );
      ledger.charge(facts.readConsumption);
      requireAllowed(
        policyDecision(facts, actor, now, "publication.read", resource),
      );
      return true;
    } catch (e) {
      if (e.code !== "not-found" && e.code !== "forbidden") throw e;
      return false;
    }
  }
  /**
   * DG-547: the current version of every theme package `actor` may read, by name, with the
   * designs it holds: `[{ documentId, name, label, version, publicationId, members }]`.
   */
  async function readablePackages(tx, actor, now, ledger) {
    const seen = [];
    const entries = (await loadPackageEntries(tx, MAX_DESIGN_PUBLICATIONS))
      .filter((entry) => entry.current)
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
      .slice(0, MAX_AREA_PACKAGES);
    for (const entry of entries)
      if (await readsPublication(tx, actor, now, ledger, entry.publicationId))
        seen.push(entry);
    if (!seen.length) return [];
    const rows = await tx.designRecords.packageReleaseMembers(
      seen.map((entry) => entry.publicationId),
    );
    return seen.map((entry) => ({
      documentId: entry.documentId,
      name: entry.name,
      label: entry.manifest.label ?? null,
      version: entry.version,
      publicationId: entry.publicationId,
      members: releaseMembers(rows, entry.publicationId),
    }));
  }
  /**
   * The tenant's defaults as `actor` may see them: one `publication.read` decision per kind
   * with a default (at most three, whatever the page size) in the reader's own transaction. A
   * default the reader may not read answers null, as design resolution does, so the ID of a
   * design in a folder they may not read never leaves the server; infrastructure errors propagate.
   */
  async function readableDefaults(tx, actor, now, ledger) {
    const out = {
      theme: null,
      "story-template": null,
      "document-design": null,
    };
    if (!tx.designRecords?.defaultPublications) return out;
    for (const {
      kind,
      documentId,
      publicationId,
    } of await tx.designRecords.defaultPublications(settings.tenantId))
      if (
        publicationId !== null &&
        (await readsPublication(tx, actor, now, ledger, publicationId))
      )
        out[kind] = documentId;
    return out;
  }
  /** One curated area's root (slot `slot`, ID from `rootIdOf`) and a page of its children. */
  // The fixed children each curated root must have to be complete.
  const AREA_SLOTS = {
    "public-root": Object.keys(PUBLIC_AREA_CHILDREN),
    "catalog-root": [],
    "design-root": Object.keys(DESIGN_AREA_CHILDREN),
  };
  function curatedArea(
    input,
    slot,
    rootIdOf,
    extend,
    withinRead,
    optionalKeys = [],
  ) {
    return execute(
      input,
      ["actor", "position", "limit", ...optionalKeys],
      async (tx, actor, now) => {
        const { position, limit } = input;
        pageArguments(position, limit);
        await areaTree(tx);
        // DG-337: the root and its children from the cached tree.
        const tree = await requestTree(tx);
        const ledger = scanLedger(tx),
          heads = tx.readModels.withMetadataBudget({
            maxBytes: ledger.remaining.metadataBytes,
          });
        let rootId = treeRoot(tree, { slot });
        if (rootId === undefined)
          rootId = await rootIdOf(heads.folders, {
            tenantId: settings.tenantId,
          });
        ledger.charge({ metadataBytes: heads.metadataConsumption().total });
        if (rootId === null) throw areaMissing();
        const { facts, resource } = await folderFacts(
          tx,
          actor,
          now,
          ledger,
          rootId,
        );
        ledger.charge(facts.readConsumption);
        requireAllowed(
          policyDecision(facts, actor, now, "folder.read", resource),
        );
        const row = facts.folders[rootId];
        if (row.slot !== slot || row.parentId !== null)
          throw new ManagedReadError("not-found");
        // Every child lies in this curated area, where each child's load
        // binds the evidence the root's load bound.
        const roles = tree
          ? await requestRoleMap(tx, actor, now, {
              facts,
              administrator: facts.administrator ?? null,
            })
          : null;
        const children = [];
        const page = await policyScan(tx, {
          ledger,
          limit,
          position,
          fetch: tree
            ? treeChildren(tree, rootId, roles)
            : (reads, after, n) =>
                reads.folders.listCandidates({
                  tenantId: settings.tenantId,
                  parentId: rootId,
                  after,
                  limit: n,
                }),
          load: (c) => folderFacts(tx, actor, now, ledger, c.id),
          decide: (f, r) => policyDecision(f, actor, now, "folder.read", r),
          toItem: (c, f) => {
            children.push({ id: c.id, facts: f });
            return folderDto(f.folders[c.id], f, actor, now);
          },
        });
        // DG-319: the area's folders carry their tags.
        await attachTags(tx, "folder", page.items ?? []);
        const listed = new Set((page.items ?? []).map((item) => item.id));
        const extra = extend
          ? await extend({
              tx,
              actor,
              now,
              facts,
              ledger,
              children: children.filter(({ id }) => listed.has(id)),
            })
          : {};
        return areaPage(
          {
            ...extra,
            root: {
              value: folderDto(row, facts, actor, now),
              etag: aggregateEtag({
                tenantId: settings.tenantId,
                kind: "folder",
                id: rootId,
                version: row.version,
              }),
            },
            ...page,
          },
          // Whether every fixed child exists (`ensurePublicArea`,
          // `ensureDesignArea`; the Catalog has none).
          treeComplete(tree, rootId, AREA_SLOTS[slot] ?? []),
        );
      },
      withinRead,
    );
  }
  return api;
}
