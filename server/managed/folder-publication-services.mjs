import { createHash, randomUUID } from "node:crypto";
import { StoreError } from "./store-errors.mjs";
import { closedInput, requireUuid } from "./facts.mjs";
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
} from "./policy.mjs";
import * as tags from "./preconditions.mjs";
import {
  validateManagedModel,
  validateShownModel,
  ProjectionValidationError,
} from "./projections.mjs";
import {
  shownTitle,
  titleTooLong,
  TITLE_TOO_LONG_RULE,
} from "./shown-title.mjs";
import { boundedMetadata } from "./source-selection.mjs";
import { canonicalMetadata } from "./content-compatibility.mjs";
import { assetKind } from "./asset-kinds.mjs";
import { isProfileKind, profilePlacementAllowed } from "./profile-checks.mjs";
import { freeProjectSlug } from "./profile-placement.mjs";
import { fileIntoMedia, sourceMediaNames } from "./asset-services.mjs";
import { copyHeadingIds, publicRevision, pinFields } from "./public-copies.mjs";
import { storedHeadingIds } from "./content-services.mjs";
import { diagnosticsInStored } from "./document-heading-ids.mjs";
import { hashBytes } from "./repositories/common.mjs";
import { validateFolderPublicationBinding } from "./repositories/platform.mjs";
import { createReviewPreparation } from "./review-preparation.mjs";
import { createReviewServices } from "./review-services.mjs";
import { unfinishedSlides } from "./story-save-problems.mjs";
import { requestCost } from "./request-cost.mjs";
import { storedPastBound } from "./approval-charts.mjs";
import { requireYamlBounds, YAML_SOURCE_FORMATS } from "./safe-yaml.mjs";
import { mayBelong, mayOwnCharts, OWNED_KIND } from "./owned-charts.mjs";
import { holdingTables, showingTables } from "./chart-table-guard.mjs";
import { BRAND_KINDS, brandFacts } from "./brand-mode.mjs";
import { boardIds, lockWithCharts } from "./board-locks.mjs";
import { publicBrandCheck, withoutText } from "./brand-public.mjs";
import {
  placementIndex,
  rewritePlacements,
} from "./whiteboard-placement-index.mjs";

/**
 * DG-181 folder publications (owner decisions 2026-10-19): a person
 * publishes a whole folder of their own Personal area to Public as a copy.
 *
 * - `preview` plans the publication without writing: the Public folders
 *   and documents it creates, updates or keeps, the earlier copies that stay
 *   in Public although their source left the folder, and every blocker.
 * - `create` records the plan. An owner of the destination (or of the
 *   existing Public copy, and any administrator) publishes directly in the
 *   same transaction; anyone else files a request.
 * - `approve` (If-Match plus Idempotency-Key), `decide` (reject by an
 *   approver, withdraw by the requester), `get`, `list` and `itemSnapshot`.
 *
 * Approval creates the Public folders, then publishes every created or
 * changed document through an ordinary self-targeted proposal and
 * publication (the review services' `publishDocumentProposal`). The
 * Personal folder stays the draft; each document's Public copy names its
 * siblings' copies (`ws/<copy id>`), never the drafts.
 *
 * DG-341 (owner decision 2026-11-10): in batches. The snapshot's order is
 * the plan: the folders parents first, then the documents, each after the
 * siblings it names. Each batch is one transaction (`batchInTx`); the
 * first shares the decision's (or, published directly, the creation's), so
 * a conflict there refuses the whole publication as before. A call runs
 * batches until its budget (`BATCH_DEFAULTS`) is used and returns
 * `publishing` with its progress; `continue` runs the next ones. A later
 * batch that conflicts rolls back alone and records why (`failure`); the
 * next `continue` retries it, and `stop` (requester or manager) withdraws
 * the rest, the finished batches staying in Public.
 *
 * DG-610: the workspace's brand settings (brand-public.mjs) decide each story,
 * document and diagram here too: the plan leaves a refused one out with its
 * rule as the blocker, and approval and every batch check again.
 */
export const MAX_FOLDER_PUBLICATION_DOCUMENTS = 1000;
export const MAX_FOLDER_PUBLICATION_FOLDERS = 250;
/** The most blockers one answer holds (`FolderPublicationPreview.blockers`). */
export const MAX_FOLDER_PUBLICATION_BLOCKERS = 400;
/**
 * DG-341 batch sizing. A batch holds `units`: a created folder weighs 1, a
 * kept one 0.25, a created or changed document 3 and an unchanged one 0.25
 * (about 4 changed documents). A changed document costs about 128
 * statements (measured 2026-11-10), about 0.28 s at production's 2.2 ms a
 * statement, and every batch holds the policy lock: 12 units keep that to
 * about 1.1 s. A call stops after the batch that reaches `callStatements`
 * statements, `callMs` milliseconds or `callBatches` batches.
 */
const BATCH_DEFAULTS = Object.freeze({
  units: 12,
  callStatements: 5000,
  callMs: 12000,
  callBatches: 50,
});
// The batch failures a later batch records instead of refusing: the next
// `continue` may succeed.
const BATCH_FAILURES = new Set([
  "conflict",
  "locked",
  "project-slug-taken",
  "capacity-exceeded",
]);
/**
 * `blockers` within the answer's limit: past it, every blocker of the whole
 * folder (no `documentId`) and the first of the others stay, in their order,
 * and `too-many-blockers` says more were found. That one names no document, so
 * `create` refuses also with `leaveOut`: nothing goes that was not listed.
 * `designHolds` are the blockers only a `designsByPerson` caller has (DG-546):
 * they stay and are not counted, so `create` meets the limit exactly where
 * the preview does.
 */
function listedBlockers(blockers, designHolds) {
  const counted = blockers.filter((b) => !designHolds.has(b));
  if (counted.length <= MAX_FOLDER_PUBLICATION_BLOCKERS) return blockers;
  let room =
    MAX_FOLDER_PUBLICATION_BLOCKERS -
    1 -
    counted.filter((b) => !b.documentId).length;
  return [
    ...blockers.filter(
      (b) => designHolds.has(b) || !b.documentId || room-- > 0,
    ),
    { code: "too-many-blockers" },
  ];
}
const MAX_DEPTH = 24;
const MAX_OUTSIDE = 200;
// DG-610: how many texts one read takes for the Public brand check.
const BRAND_TEXTS = 50;
// DG-315: the kinds a folder publication copies along from outside the
// folder (`alongParts`), as an approval does (review-services.mjs).
const ALONG = new Set(["doc", "diagram", "component", "image"]);

/**
 * DG-593: why `item` stays out for its rows. `reads`: it is a chart that has
 * or reads a table, or shows one of its own that does, and nothing publishes
 * those rows yet. Without it, publishing it by itself takes its rows along.
 */
const tablesBlocker = (item, reads) => ({
  code: "holds-tables",
  documentId: item.sourceDocumentId,
  title: item.title,
  ...(reads ? { reads: true } : {}),
});

/**
 * Owner decision 2026-12-05 (DG-546): only a person publishes a story design.
 * Its Public copy is the design every story may then name, so `create` (at
 * once) and `approve` refuse one for a caller that passes `designsByPerson`:
 * the /mcp tools, never the HTTP routes. Filing a request stays open, and so
 * does continuing a publication a person started or approved.
 */
export class DesignNeedsPersonError extends StoreError {
  constructor() {
    super("conflict");
    this.name = "DesignNeedsPersonError";
  }
}
/** A story design this item creates or updates in Public. */
export const changesDesign = ({ kind, action }) =>
  kind === "story-template" && action !== "unchanged";

const OPERATION = "folder-publication.approve";
/** `landing` of a publication that creates a hidden Public folder. */
const NEW_HIDDEN = Symbol("new hidden Public folder");
// A failure that is not a refusal: the policy could not decide, the request
// ran out of budget or the session ended. These never read as "no".
const FAIL_CLOSED = new Set([
  "policy-unavailable",
  "capacity-exceeded",
  "authentication-required",
]);
const authorityType = (pin) => pin?.authority?.type ?? "direct";
const iso = (value) =>
  value === null || value === undefined
    ? null
    : value instanceof Date
      ? value.toISOString()
      : new Date(value).toISOString();

function batchSettings(value = {}) {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    throw new Error("folderPublicationBatch must be an object.");
  for (const [key, n] of Object.entries(value))
    if (!(key in BATCH_DEFAULTS) || !Number.isInteger(n) || n < 1)
      throw new Error(
        `folderPublicationBatch.${key} must be a positive integer.`,
      );
  return Object.freeze({ ...BATCH_DEFAULTS, ...value });
}

/**
 * DG-425: the bytes a folder publication's copy `publicDocumentId` stores for
 * its Public revision `bytes` (`publicRevision`'s): a Markdown document's
 * id-less headings get the ids `copyHeadingIds` names, as a save stores them
 * since DG-317; every other kind, and every other character, as they are.
 * The snapshot's hash, its shown text and the copy all come from here, so
 * they agree (migration 084). `insertions` moves diagnostics with the ids.
 */
function copyBytes(kind, bytes, publicDocumentId) {
  const ided = storedHeadingIds(
    kind,
    Buffer.from(bytes).toString("utf8"),
    undefined,
    copyHeadingIds(publicDocumentId),
  );
  return ided.insertions.length
    ? {
        bytes: new Uint8Array(Buffer.from(ided.text, "utf8")),
        insertions: ided.insertions,
      }
    : { bytes, insertions: [] };
}

export function createFolderPublicationServices(config) {
  const batch = batchSettings(config.folderPublicationBatch),
    c = createServiceContext(config),
    preconditions = config.preconditions ?? tags,
    preparation = createReviewPreparation(config),
    review = config.reviewServices ?? createReviewServices(config),
    catalogChanged =
      typeof config.onCatalogChange === "function"
        ? config.onCatalogChange
        : () => {};
  if (typeof review.publishDocumentProposal !== "function")
    throw new Error("Folder publications need the review services.");
  // The content engine's `ws/` reference rewrite, loaded on first use.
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
   * DG-574: what names the Public copies in the text of `item`. A whiteboard
   * places its own charts (those of `items` that belong to it) by ID.
   */
  async function referenceEngine(item, items) {
    const content = await contentEngine();
    if (assetKind(item.kind)?.format !== "whiteboard") return content;
    const own = new Map(
      items
        .filter((i) => i.sourceParentId === item.sourceDocumentId)
        .map((i) => [i.sourceDocumentId, i.publicDocumentId]),
    );
    return own.size
      ? {
          rewriteWsRefs: (text, map) =>
            rewritePlacements(content.rewriteWsRefs(text, map).text, own),
        }
      : content;
  }
  /** The pins of `item` on anything but its own charts among `items`. */
  function pinsBesideOwn(item, items, pins) {
    const own = new Set(
      items
        .filter((i) => i.sourceParentId === item.sourceDocumentId)
        .map((i) => i.sourceDocumentId),
    );
    return own.size ? pins.filter((pin) => !own.has(pin.documentId)) : pins;
  }
  const tenantId = c.settings.tenantId;
  const etagOf = (row) =>
    preconditions.aggregateEtag({
      tenantId,
      kind: "folder-publication",
      id: row.id,
      version: String(row.version),
    });

  async function readable(tx, actor, state, action, resource) {
    const facts = await c.load(tx, actor, state, action, resource);
    c.decide(facts, actor, state.now, action, resource);
    return facts;
  }
  /**
   * Whether `actor` manages `folderId` now: reads it and holds the
   * folder-owner role there (an administrator owns every Public folder).
   * A refusal is false; a failure to decide propagates.
   */
  async function manages(tx, actor, state, folderId) {
    const resource = { kind: "folder", id: folderId };
    let facts;
    try {
      facts = await c.load(tx, actor, state, "folder.read", resource);
    } catch (error) {
      if (error instanceof StoreError && error.code === "not-found")
        return false;
      throw error;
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
        if (FAIL_CLOSED.has(decision.code)) requireDecision(decision);
        return false;
      }
    return true;
  }
  /** The area slots of `folderId` and its ancestors, the folder's first. */
  const slotsOf = (tx, state, folderId) =>
    boundedMetadata(tx, c, state, (r) =>
      r.folders.areaSlots({
        tenantId,
        id: folderId,
        maxDepth: c.settings.limits.maxFolderDepth - 1,
      }),
    );
  // DG-299: the Catalog is its own area, so Public is the public-root tree.
  const inPublic = (slots) => slots.at(-1) === "public-root";
  const refused = (kind, slots) => {
    const entry = assetKind(kind);
    return (
      !entry ||
      entry.catalog === true ||
      entry.refusedSlots.some((slot) => slots.includes(slot))
    );
  };
  /**
   * DG-260 (RS-22 §5 applied to projects): the predicate of the documents a
   * folder publication into `destination` (area slots `slots`) refuses as
   * `refused-kind` because of the profile rules, given `topIsProject`
   * (whether the published folder itself holds a project file). Directly in
   * Public/Projects only a project folder may land (groups do not exist), so
   * every document of another folder is refused; a project file lands only
   * below a home of its kind and never inside another project folder.
   */
  async function profileRefusals(tx, slots, destination, kinds, topIsProject) {
    const group = slots[0] === "public-projects" && !topIsProject;
    // DG-256 (RS-22 §5): product folders nest and Public/Products holds
    // groups, so only a project file meets the nesting rule.
    const nested =
      kinds.includes("project") && (await tx.projects.atOrAbove(destination));
    return (kind) =>
      group ||
      (isProfileKind(kind) &&
        ((kind === "project" && nested) ||
          !profilePlacementAllowed(kind, [null, ...slots])));
  }
  /**
   * DG-260: a project file's copy into Public needs a slug no other Public
   * project has (`project-slug-taken`, 409; RS-22 §5), its earlier copy
   * `except`ed. Read from the item's source revision (the `ws/` rewrite
   * leaves the slug as it is).
   */
  // DG-341: the pins and catalog manifests of the revisions this
  // transaction already read, by revision id. A revision never changes, so
  // one bulk read each serves every round of a plan, its snapshot's hashes
  // and a batch: a folder of 1000 documents plans in a few statements per
  // table instead of a few per document.
  const revisionReads = new WeakMap();
  function readsOf(tx) {
    let memo = revisionReads.get(tx);
    if (!memo)
      revisionReads.set(tx, (memo = { pins: new Map(), manifests: new Map() }));
    return memo;
  }
  /** The pins of each of `revisionIds`, by revision id (one statement). */
  async function pinsOf(tx, revisionIds) {
    const { pins } = readsOf(tx),
      missing = [...new Set(revisionIds)].filter((id) => !pins.has(id));
    if (missing.length)
      for (const [id, list] of await tx.dependencies.listMany(missing))
        pins.set(id, list);
    return new Map(revisionIds.map((id) => [id, [...pins.get(id)]]));
  }
  /** The catalog snapshots of each of `revisionIds`, by revision id. */
  async function snapshotsOf(tx, revisionIds) {
    const { manifests } = readsOf(tx),
      missing = [...new Set(revisionIds)].filter((id) => !manifests.has(id));
    if (missing.length)
      for (const [id, m] of await tx.catalogs.manifests(missing))
        manifests.set(id, m.catalogSnapshots);
    return new Map(revisionIds.map((id) => [id, manifests.get(id)]));
  }
  // DG-341: the Public ids an earlier read of the same plan chose, by source
  // id (`create` plans once outside the policy lock and once inside it).
  const chosenIds = new WeakMap();
  const newPublicId = (tx, sourceId) =>
    chosenIds.get(tx)?.get(sourceId) ?? randomUUID();
  /**
   * DG-443: each changing item's snapshot revision held to its kind's YAML
   * write bound (safe-yaml.mjs `requireYamlBounds`) from `bytes` (revision id
   * to `{ documentId, sourceBytes }`, `fp.sourceBytes`), before anything
   * parses that text or publishes it. A revision stored before DG-64 can be
   * past one: `invalid-content` (422, the bound's diagnostic), recorded as no
   * batch failure, so nothing of the batch is written. A missing row is a
   * `conflict`, as its hashing treats it.
   */
  function requireSourceBounds(items, bytes) {
    for (const item of items) {
      if (item.action === "unchanged") continue;
      const r = bytes.get(item.sourceRevisionId);
      if (!r || r.documentId !== item.sourceDocumentId)
        throw new StoreError("conflict");
      requireYamlBounds(item.kind, Buffer.from(r.sourceBytes).toString("utf8"));
    }
  }
  /**
   * Whether `item` of publication `pub` can still go as it was asked: its
   * `source` is the requester's original (shared, or a private draft whose
   * snapshot revision has no errors: owner decision 2026-11-06), and its
   * Public copy `copy` (null when there is none) is still in place. Asked by
   * each batch before it publishes, and by the read of what it will
   * (`itemCharts`, DG-557). `publicIds` and `folderOf` are the Public
   * document and folder of each source.
   */
  async function stands(tx, pub, item, { source, copy, publicIds, folderOf }) {
    if (
      source.deletedAt !== null ||
      source.ownerId !== pub.requesterId ||
      (source.visibility !== "shared" &&
        !(await tx.revisions.get(item.sourceRevisionId)).valid) ||
      source.lineage !== null ||
      source.kind !== item.kind ||
      (source.parentDocumentId ?? null) !== (item.sourceParentId ?? null) ||
      (source.publishedAs ?? null) !==
        (item.action === "create" ? null : item.publicDocumentId)
    )
      return false;
    if (item.action === "create") return !copy;
    return !(
      !copy ||
      copy.publicDocumentId !== item.publicDocumentId ||
      copy.deleted ||
      copy.visibility !== "shared" ||
      copy.kind !== item.kind ||
      (copy.parentDocumentId ?? null) !==
        (item.sourceParentId ? publicIds.get(item.sourceParentId) : null) ||
      copy.folderId !== folderOf.get(item.sourceFolderId) ||
      // DG-557: a converted chart's copy gets its first publication here.
      (!copy.publicationId &&
        !(item.sourceParentId && item.action === "update")) ||
      (item.action === "unchanged" &&
        copy.publicationContentHash !== item.contentHash)
    );
  }
  /** The Public copies of `items` now, by source document. */
  async function copiesBySource(tx, items) {
    const fp = tx.folderPublications,
      idsOf = (owned) =>
        items
          .filter((i) => Boolean(i.sourceParentId) === owned)
          .map((i) => i.sourceDocumentId);
    return new Map(
      [
        ...(await fp.copiesOf(idsOf(false))),
        ...(await fp.chartCopies(idsOf(true))),
      ].map((copy) => [copy.sourceDocumentId, copy]),
    );
  }
  /** `requireSourceBounds` for `items`, reading only the YAML kinds' bytes. */
  async function readSourceBounds(tx, items) {
    const yaml = items.filter(
      (i) =>
        i.action !== "unchanged" &&
        YAML_SOURCE_FORMATS.includes(assetKind(i.kind)?.format),
    );
    if (yaml.length)
      requireSourceBounds(
        yaml,
        await tx.folderPublications.sourceBytes(
          yaml.map((i) => i.sourceRevisionId),
        ),
      );
  }
  /**
   * DG-610: the Public brand check (brand-public.mjs) of the changing ones of
   * `items`, for `actor`: a map from source document id to the refusal of
   * each that may not go to Public. `folderOf(item)` is the live Public folder
   * whose design system its copy would follow. `texts` keeps what each
   * revision's text says (a revision never changes), so `create`'s second
   * plan, under the policy lock, reads and parses none of them again.
   */
  async function brandRefusals(
    tx,
    actor,
    state,
    items,
    folderOf,
    { texts = new Map(), check = publicBrandCheck(tx, c, actor, state) } = {},
  ) {
    const asked = items.filter(
        (i) => i.action !== "unchanged" && BRAND_KINDS.includes(i.kind),
      ),
      unread = asked.filter((i) => !texts.has(i.sourceRevisionId)),
      out = new Map();
    for (let n = 0; n < unread.length; n += BRAND_TEXTS) {
      const some = unread.slice(n, n + BRAND_TEXTS),
        bytes = await tx.folderPublications.sourceBytes(
          some.map((i) => i.sourceRevisionId),
        );
      for (const item of some) {
        const r = bytes.get(item.sourceRevisionId);
        if (!r || r.documentId !== item.sourceDocumentId)
          throw new StoreError("conflict");
        texts.set(
          item.sourceRevisionId,
          brandFacts(item.kind, Buffer.from(r.sourceBytes).toString("utf8")),
        );
      }
    }
    for (const item of asked) {
      const refusal = await check({
        documentId: item.sourceDocumentId,
        facts: texts.get(item.sourceRevisionId),
        folderId: folderOf(item),
      });
      if (refusal)
        out.set(
          item.sourceDocumentId,
          item.refusedAs == null
            ? refusal
            : withoutText(refusal, item.refusedAs),
        );
    }
    return out;
  }
  /** `brandRefusals`, thrown: nothing of `items` is published when one is refused. */
  async function requireBrand(tx, actor, state, items, folderOf, options) {
    for (const refusal of (
      await brandRefusals(tx, actor, state, items, folderOf, options)
    ).values())
      throw refusal;
  }
  /** The blocker that leaves `item` out for the brand rule `refusal` names. */
  const brandBlocker = (item, refusal) => ({
    code: refusal.rule,
    documentId: item.sourceDocumentId,
    title: item.title,
    brandRefusal: refusal.brandRefusal,
  });
  /**
   * DG-610: for each source folder of `folders`, the live Public folder whose
   * design system its documents would follow: its Public folder, or, for one
   * not created yet, the nearest above it that is there (a new folder names no
   * design system of its own). `there(folder, index)` says which are.
   */
  function brandFolders(folders, destinationFolderId, there) {
    const at = new Map([[destinationFolderId, destinationFolderId]]),
      bySource = new Map();
    for (const [n, f] of folders.entries()) {
      const folderId = there(f, n)
        ? f.publicFolderId
        : (at.get(f.publicParentId) ?? destinationFolderId);
      at.set(f.publicFolderId, folderId);
      bySource.set(f.sourceFolderId, folderId);
    }
    return (item) => bySource.get(item.sourceFolderId) ?? destinationFolderId;
  }
  /**
   * DG-610: the parts of `rows` (`twinnedParts`: Personal originals already in
   * Public another way) whose newer head this publication would publish into
   * their Public document (review-services.mjs `updatedAlong`), as items for
   * `brandRefusals`, and the folder each goes to. A refusal names the original
   * to the requester only; to an approver, who may not read it, it names the
   * Public document and tells nothing of the original's text.
   */
  async function twinUpdates(tx, actor, requesterId, rows) {
    const items = [],
      folders = new Map();
    for (const { source, target } of rows) {
      if (!BRAND_KINDS.includes(source.kind)) continue;
      const received = await tx.proposals.lastReceived(source.id, target.id);
      if (received === null || received === source.headRevisionId) continue;
      const r = await tx.revisions.get(source.headRevisionId);
      if (r.valid !== true || r.actorId !== requesterId) continue;
      items.push({
        sourceDocumentId: source.id,
        sourceRevisionId: source.headRevisionId,
        kind: source.kind,
        title: source.title,
        action: "update",
        refusedAs: actor.id === requesterId ? null : target.id,
      });
      folders.set(source.id, target.folderId);
    }
    return { items, folderOf: (i) => folders.get(i.sourceDocumentId) };
  }
  async function freeSlug(tx, item, except) {
    if (!isProfileKind(item.kind)) return;
    const r = await tx.revisions.get(item.sourceRevisionId);
    await freeProjectSlug(tx, {
      kind: item.kind,
      text: Buffer.from(r.sourceBytes).toString("utf8"),
      except,
    });
  }
  /**
   * The folder a publication's approval is decided on: the existing Public
   * copy of the source folder, or (first publication) the destination.
   */
  const anchorOf = (pub) =>
    pub.folders.find((f) => f.depth === 0)?.action === "existing"
      ? pub.publicFolderId
      : pub.destinationFolderId;

  /**
   * The references of the items `items` that point outside the folder, and
   * the blockers among them: every such pin (and catalog source) must name
   * a live shared document in Public whose pinned revision is published.
   * DG-315 (owner decision 2026-11-05: one publication publishes what it
   * contains): a followed reference (a Markdown document's, a project's or
   * a product's) pinned directly may name a live shared document in Public
   * that is a draft or published at another revision too; the approval
   * publishes that draft with it, or pins its publication
   * (review-services.mjs `draftPlan`). `inside` is the set of source
   * documents of the folder. The requester's Personal documents already
   * published into Public another way (`twins`, from `twinnedParts`) are
   * not outside: the publication names their Public document instead.
   * Owner request 2026-11-06: a document of the folder that is left out
   * (`leftOut`, id to title) cannot be used by one that goes; each such use
   * is a `uses-left-out` blocker naming it.
   */
  async function outsideBlockers(
    tx,
    state,
    items,
    inside,
    twins = new Map(),
    landing = null,
    leftOut = new Map(),
  ) {
    const outside = [],
      uses = [];
    for (const item of items) {
      for (const pin of item.pins)
        if (authorityType(pin) === "direct" && leftOut.has(pin.documentId)) {
          if (!uses.some((u) => u.documentId === item.sourceDocumentId))
            uses.push({
              code: "uses-left-out",
              documentId: item.sourceDocumentId,
              title: item.title,
              uses: leftOut.get(pin.documentId),
            });
        } else if (
          authorityType(pin) !== "direct" ||
          !(inside.has(pin.documentId) || twins.has(pin.documentId))
        )
          outside.push({ item, pin, reference: pin.reference });
      for (const snapshot of item.catalogSnapshots)
        for (const source of snapshot.sources ?? [])
          outside.push({
            item,
            pin: source,
            reference: snapshot.reference,
            catalog: true,
          });
    }
    if (outside.length > MAX_OUTSIDE) return [{ code: "too-many-references" }];
    const status = await tx.folderPublications.pinStatus(
      outside.map((o) => o.pin),
    );
    const slots = new Map(),
      blockers = uses;
    for (const [i, o] of outside.entries()) {
      const s = status[i],
        followed =
          !o.catalog &&
          assetKind(o.item.kind)?.references === "follow" &&
          authorityType(o.pin) === "direct";
      let ok =
        !s.deleted && s.visibility === "shared" && (s.published || followed);
      if (ok) {
        if (!slots.has(s.folderId))
          slots.set(s.folderId, await slotsOf(tx, state, s.folderId));
        const at = slots.get(s.folderId);
        // A published Public document, or a catalog one in the Catalog
        // area (DG-299: its own area beside Public).
        ok =
          (at.at(-1) === "public-root" &&
            (await seenBy(tx, s.folderId, landing))) ||
          (at.at(-1) === "catalog-root" &&
            s.published &&
            (o.catalog === true || assetKind(s.kind)?.catalog === true));
      }
      if (
        ok &&
        !o.catalog &&
        !followed &&
        assetKind(o.item.kind)?.references !== "closure" &&
        authorityType(o.pin) === "direct"
      )
        ok = false;
      if (!ok)
        blockers.push({
          code: "unpublished-reference",
          documentId: o.item.sourceDocumentId,
          title: o.item.title,
          reference: o.reference,
        });
    }
    return blockers;
  }

  /**
   * Owner request 2026-11-06: whether everyone who will see the published
   * folder sees the Public folder `folderId` too, so a reference from it
   * there works for each of them. `landing` is the hidden Public folder the
   * publication lands in (null: none, everyone sees it; `NEW_HIDDEN`: the
   * hidden folder it creates, whose chosen people are only sure to see
   * what everyone sees).
   */
  async function seenBy(tx, folderId, landing) {
    const boundary = await tx.folderPublications.hiddenBoundary(folderId);
    return (
      boundary === null || (landing !== NEW_HIDDEN && boundary === landing)
    );
  }
  /**
   * DG-315 (owner decision 2026-11-05): the documents outside the folder,
   * pinned directly by `items`, that are the requester's own shared
   * originals in their Personal area already published into Public another
   * way (by a proposal, or by another folder's publication): their
   * `publishedAs` is a live shared published Public document of the same
   * kind. Answers a map of each to that Public document. The publication
   * names it instead, in the text and the pins, as it names a sibling's
   * copy; its approval first publishes into it the original's newer head
   * (review-services.mjs `twinPublication`). `rows` takes both documents of
   * each.
   */
  async function twinnedParts(
    tx,
    state,
    requesterId,
    items,
    inside,
    landing = null,
    rows = [],
  ) {
    const twins = new Map(),
      seen = new Set();
    for (const item of items) {
      for (const pin of item.pins ?? []) {
        if (
          authorityType(pin) !== "direct" ||
          inside.has(pin.documentId) ||
          seen.has(pin.documentId)
        )
          continue;
        seen.add(pin.documentId);
        const d = await liveRow(tx, pin.documentId);
        if (
          !d ||
          !ALONG.has(d.kind) ||
          d.ownerId !== requesterId ||
          d.visibility !== "shared" ||
          (d.lineage ?? null) !== null ||
          (d.publishedAs ?? null) === null ||
          (await tx.folderPublications.area(d.folderId)).personalOwnerId !==
            requesterId
        )
          continue;
        const e = await liveRow(tx, d.publishedAs);
        if (
          e &&
          e.kind === d.kind &&
          e.visibility === "shared" &&
          e.publicationId &&
          (await slotsOf(tx, state, e.folderId)).at(-1) === "public-root" &&
          (await seenBy(tx, e.folderId, landing))
        ) {
          twins.set(d.id, e.id);
          rows.push({ source: d, target: e });
        }
      }
    }
    return twins;
  }
  /** Document `id`, or null when it does not exist or is in the trash. */
  async function liveRow(tx, id) {
    try {
      const d = await tx.documents.get(id);
      return d && !d.deletedAt ? d : null;
    } catch (e) {
      if (e instanceof StoreError && e.code === "not-found") return null;
      throw e;
    }
  }

  /**
   * DG-315 (owner decision 2026-11-05: publishing a project, a product or
   * anything with parts publishes all of it together): the requester's own
   * Personal documents outside the folder that the folder's documents pin
   * directly (and those they pin in turn) go along, each copied into the
   * folder's Public copy as one more item (`sourceFolderId` the published
   * folder's), created on the first publication and updated on later ones.
   * Only an ordinary kind (`ALONG`) that is the requester's own shared
   * original, never published into Public another way, and that the
   * destination takes; any other outside reference is left to
   * `outsideBlockers`; never one of `exclude` (the folder's documents left
   * out). Appends to `items` and `blockers` in place and answers the source
   * ids added.
   */
  async function alongParts(
    tx,
    actor,
    state,
    {
      items,
      rootFolderId,
      rootPublicFolderId,
      slots,
      profileRefused,
      blockers,
      exclude = [],
      brand,
      chartReads,
    },
  ) {
    const fp = tx.folderPublications,
      known = new Set([...items.map((i) => i.sourceDocumentId), ...exclude]),
      queue = items.filter((i) => i.action !== "unchanged"),
      added = [];
    await pinsOf(
      tx,
      queue.map((i) => i.sourceRevisionId),
    );
    while (queue.length) {
      const item = queue.shift();
      for (const pin of (await pinsOf(tx, [item.sourceRevisionId])).get(
        item.sourceRevisionId,
      )) {
        if (authorityType(pin) !== "direct" || known.has(pin.documentId))
          continue;
        known.add(pin.documentId);
        let d;
        try {
          d = await tx.documents.get(pin.documentId);
        } catch (e) {
          if (e instanceof StoreError && e.code === "not-found") continue;
          throw e;
        }
        if (
          !d ||
          d.deletedAt ||
          !ALONG.has(d.kind) ||
          d.ownerId !== actor.id ||
          d.visibility !== "shared" ||
          (d.lineage ?? null) !== null ||
          refused(d.kind, slots) ||
          profileRefused(d.kind) ||
          (await fp.area(d.folderId)).personalOwnerId !== actor.id
        )
          continue;
        const [copy = null] =
          (d.publishedAs ?? null) === null ? [] : await fp.copiesOf([d.id]);
        // Published into Public by a proposal or another folder: its
        // reference is the outside one it was.
        if ((d.publishedAs ?? null) !== (copy?.publicDocumentId ?? null))
          continue;
        const named = { documentId: d.id, title: d.title };
        if (items.length >= MAX_FOLDER_PUBLICATION_DOCUMENTS) {
          blockers.push({ code: "too-many-documents" });
          return added;
        }
        if ((await fp.openProposals([d.id])).has(d.id)) {
          blockers.push({ code: "open-proposal", ...named });
          continue;
        }
        if (copy?.deleted) {
          blockers.push({ code: "copy-deleted", ...named });
          continue;
        }
        if (
          copy &&
          (copy.folderId !== rootPublicFolderId ||
            copy.visibility !== "shared" ||
            copy.kind !== d.kind ||
            !copy.publicationId)
        ) {
          blockers.push({ code: "copy-moved", ...named });
          continue;
        }
        // DG-525: a legacy title (its own, or its Public copy's) is never
        // published or shortened on the way in; the person renames it.
        if (titleTooLong(d.title) || titleTooLong(copy?.title)) {
          blockers.push({ code: TITLE_TOO_LONG_RULE, ...named });
          continue;
        }
        const action = actionOf(
          copy,
          d.headRevisionId,
          await authoredRevisions(tx, [[copy, d.headRevisionId]]),
        );
        const next = {
          sourceDocumentId: d.id,
          sourceRevisionId: d.headRevisionId,
          sourceFolderId: rootFolderId,
          publicDocumentId: copy?.publicDocumentId ?? newPublicId(tx, d.id),
          action,
          kind: d.kind,
          title: d.title,
          copy,
          pins: [],
          catalogSnapshots: [],
        };
        const unit = await ownCharts(
          tx,
          next,
          (await fp.ownedCharts(mayOwnCharts(d.kind) ? [d.id] : [])).get(d.id),
        );
        // DG-593: a changed chart alone sends it again, and it may hold a
        // table by now. A chart that cannot go is named before that one.
        if (
          (action !== "unchanged" ||
            (unit.action !== "unchanged" && !unit.blockers.length)) &&
          (await holdingTables(tx, [d])).has(d.id)
        ) {
          const reading = await showingTables(tx, unit.charts, chartReads);
          blockers.push(tablesBlocker(next, reading.has(d.id)));
          continue;
        }
        if (unit.blockers.length) {
          blockers.push(...unit.blockers);
          continue;
        }
        if (
          items.length + unit.charts.length >=
          MAX_FOLDER_PUBLICATION_DOCUMENTS
        ) {
          blockers.push({ code: "too-many-documents" });
          return added;
        }
        next.action = unit.action;
        if (
          (await showingTables(tx, [next, ...unit.charts], chartReads)).size
        ) {
          blockers.push(tablesBlocker(next, true));
          continue;
        }
        // DG-610: a part the brand rules keep out of Public does not go along.
        const refusal = (await brand([next])).get(d.id);
        if (refusal) {
          blockers.push(brandBlocker(next, refusal));
          continue;
        }
        items.push(
          next,
          ...unit.charts.map((i) => ({ ...i, pins: [], catalogSnapshots: [] })),
        );
        added.push(d.id);
        if (next.action !== "unchanged") queue.push(next);
      }
    }
    return added;
  }

  /**
   * DG-557: for each pair of a Public copy and its source's head that differ,
   * the version a person made that the two source revisions carry (a Map; a
   * revision not in it is a person's own).
   */
  async function authoredRevisions(tx, pairs) {
    const ids = new Set(),
      found = new Map();
    for (const [copy, head] of pairs)
      if (
        copy?.publishedSourceRevisionId &&
        copy.publishedSourceRevisionId !== head
      ) {
        ids.add(copy.publishedSourceRevisionId);
        ids.add(head);
      }
    const all = tx.chartConversions ? [...ids] : [];
    for (let i = 0; i < all.length; i += 1000)
      for (const [id, made] of await tx.chartConversions.authored(
        all.slice(i, i + 1000),
      ))
        found.set(id, made);
    return found;
  }
  /**
   * What publishing source revision `head` does to its Public copy. The chart
   * conversion changes nothing readers see, so a head it wrote from the
   * version that was published is no change.
   */
  function actionOf(copy, head, authored = new Map()) {
    if (!copy) return "create";
    const published = copy.publishedSourceRevisionId ?? null;
    return published !== null &&
      (authored.get(published) ?? published) === (authored.get(head) ?? head)
      ? "unchanged"
      : "update";
  }

  /**
   * DG-574: the items of the charts among `rows` (the charts that belong to
   * `item`, from `ownedCharts`) that the document shows: they are published
   * with it and never without it. A document whose chart is new or changed is
   * published again (`action`), so that its readers get that chart. A chart it
   * no longer shows stays behind. `blockers` names each chart that cannot go,
   * and the document that cannot go without it.
   */
  async function ownCharts(tx, item, rows = []) {
    if (!rows.length)
      return { action: item.action, charts: [], copies: [], blockers: [] };
    const fp = tx.folderPublications,
      revisionId = item.sourceRevisionId,
      shown = new Set(
        assetKind(item.kind)?.format === "whiteboard"
          ? placementIndex(
              Buffer.from(
                (await fp.sourceBytes([revisionId])).get(revisionId)
                  .sourceBytes,
              ).toString("utf8"),
            ).map((placed) => placed.asset)
          : (await pinsOf(tx, [revisionId]))
              .get(revisionId)
              .map((pin) => pin.documentId),
      ),
      going = rows.filter((d) => shown.has(d.id)),
      copies = new Map(
        (await fp.chartCopies(going.map((d) => d.id))).map((copy) => [
          copy.sourceDocumentId,
          copy,
        ]),
      ),
      // DG-557: the charts the conversion made, by id. One nobody changed
      // since, and which was the same in what is published, is no change of
      // the document (`silent`): it goes along once the document goes.
      converted = new Map(
        (going.every(
          (d) =>
            actionOf(copies.get(d.id) ?? null, d.headRevisionId) ===
            "unchanged",
        )
          ? []
          : ((await tx.chartConversions?.list(item.sourceDocumentId)) ?? [])
        ).map((record) => [record.chartId, record]),
      ),
      silent = new Set(),
      charts = [],
      blockers = [];
    for (const d of going) {
      const copy = copies.get(d.id) ?? null,
        named = { documentId: d.id, title: d.title };
      if (!d.headValid)
        blockers.push({
          code: "draft-errors",
          ...named,
          count: Math.max(1, d.headErrors ?? 0),
        });
      else if (copy?.deleted) blockers.push({ code: "copy-deleted", ...named });
      else if (
        copy &&
        (!item.copy ||
          // Only the chart conversion (DG-557) links a chart that has no
          // publication yet; it gets its first one with this folder.
          copy.parentDocumentId !== item.copy.publicDocumentId ||
          copy.visibility !== "shared")
      )
        blockers.push({ code: "copy-moved", ...named });
      else if (titleTooLong(d.title) || titleTooLong(copy?.title))
        blockers.push({ code: TITLE_TOO_LONG_RULE, ...named });
      else {
        const made = converted.get(d.id),
          same =
            made?.chartRevisionId === d.headRevisionId &&
            !made.changedFromPublication;
        if (same && !copy?.publicationId) silent.add(d.id);
        charts.push({
          sourceDocumentId: d.id,
          sourceRevisionId: d.headRevisionId,
          sourceFolderId: item.sourceFolderId,
          sourceParentId: item.sourceDocumentId,
          publicDocumentId: copy?.publicDocumentId ?? newPublicId(tx, d.id),
          action:
            same && copy?.publicationId
              ? "unchanged"
              : actionOf(copy, d.headRevisionId),
          kind: d.kind,
          title: d.title,
          copy,
        });
      }
    }
    if (blockers.length)
      blockers.push({
        code: "uses-left-out",
        documentId: item.sourceDocumentId,
        title: item.title,
        uses: shownTitle(blockers[0].title),
      });
    const action =
      item.action === "unchanged" &&
      charts.some(
        (i) => i.action !== "unchanged" && !silent.has(i.sourceDocumentId),
      )
        ? "update"
        : item.action;
    return {
      action,
      charts:
        action === "unchanged"
          ? charts.filter((i) => !silent.has(i.sourceDocumentId))
          : charts,
      copies,
      blockers,
    };
  }

  /**
   * The plan of publishing `sourceFolderId`: everything the preview shows,
   * plus the snapshot rows `create` records. Reads only.
   */
  async function plan(
    tx,
    actor,
    state,
    {
      sourceFolderId,
      destinationFolderId,
      access = "everyone",
      designsByPerson = false,
      brandTexts = new Map(),
      chartReads = new Map(),
    },
  ) {
    const fp = tx.folderPublications;
    await readable(tx, actor, state, "folder.read", {
      kind: "folder",
      id: sourceFolderId,
    });
    const area = await fp.area(sourceFolderId);
    // A folder of the requester's own Personal area, never its root or one
    // of its fixed folders.
    if (
      area.personalOwnerId !== actor.id ||
      area.parentId === null ||
      area.slot !== null
    )
      throw new StoreError("invalid-input");
    const blockers = [];
    const open = await fp.openFor(sourceFolderId);
    // DG-341: a publication still publishing blocks a new one until it is
    // finished or stopped.
    if (open)
      blockers.push({
        code: open.status === "publishing" ? "publishing" : "open-request",
      });
    const latest = await fp.latestApproved(sourceFolderId);
    let anchor = null,
      destination = destinationFolderId ?? null;
    if (latest) {
      const [present] = await fp.foldersPresent([latest.publicFolderId]);
      if (present) {
        if (destination !== null && destination !== present.parentId)
          throw new StoreError("invalid-input");
        anchor = latest.publicFolderId;
        destination = present.parentId;
      } else {
        if (destination !== null && destination !== latest.destinationFolderId)
          throw new StoreError("invalid-input");
        destination = latest.destinationFolderId;
        blockers.push({ code: "public-folder-missing" });
      }
    }
    if (destination === null) throw new StoreError("invalid-input");
    requireUuid(destination);
    await readable(tx, actor, state, "folder.read", {
      kind: "folder",
      id: anchor ?? destination,
    });
    const slots = await slotsOf(tx, state, destination);
    if (!inPublic(slots)) throw new StoreError("invalid-input");
    const mode = (await manages(tx, actor, state, anchor ?? destination))
      ? "direct"
      : "request";
    const tree = await fp.subtree(sourceFolderId, {
      maxFolders: MAX_FOLDER_PUBLICATION_FOLDERS,
      maxDocuments: MAX_FOLDER_PUBLICATION_DOCUMENTS,
      maxDepth: MAX_DEPTH,
    });
    const deepest = Math.max(...tree.folders.map((f) => f.depth));
    if (tree.folders.length > MAX_FOLDER_PUBLICATION_FOLDERS)
      blockers.push({ code: "too-many-folders" });
    if (tree.documents.length > MAX_FOLDER_PUBLICATION_DOCUMENTS)
      blockers.push({ code: "too-many-documents" });
    if (
      deepest > MAX_DEPTH ||
      slots.length + deepest > c.settings.limits.maxFolderDepth - 1
    )
      blockers.push({ code: "too-deep" });
    // Who may see it (owner request 2026-11-06). A first publication
    // chooses everyone or chosen people, except into Products or Projects,
    // which everyone sees. A republication keeps what its Public copy has.
    const shown = anchor
      ? await fp.folderReaders(anchor)
      : { restricted: false, people: [] };
    const base = {
      sourceFolderId,
      destinationFolderId: destination,
      publicFolderId: anchor,
      republish: latest !== null,
      mode,
      access: shown.restricted ? "people" : "everyone",
      people: shown.people.map(person),
      accessChoice:
        latest === null &&
        !slots.some((slot) =>
          ["public-projects", "public-products"].includes(slot),
        ),
    };
    if (
      !["everyone", "people"].includes(access) ||
      (access === "people" && !base.accessChoice)
    )
      throw new StoreError("invalid-input");
    const landing =
      access === "people"
        ? NEW_HIDDEN
        : await fp.hiddenBoundary(anchor ?? destination);
    if (blockers.some((b) => b.code.startsWith("too-")))
      return {
        ...base,
        folders: [],
        items: [],
        removed: [],
        blockers,
        rows: null,
      };

    // Folders: the source folder at depth 0, then each sub-folder under the
    // Public copy of its parent.
    const mapped = new Map(
      (await fp.folderMap(sourceFolderId)).map((m) => [m.sourceFolderId, m]),
    );
    const live = new Map(
      (
        await fp.foldersPresent(
          [...mapped.values()]
            .map((m) => m.publicFolderId)
            .slice(0, 2 * MAX_FOLDER_PUBLICATION_FOLDERS),
        )
      ).map((f) => [f.id, f]),
    );
    const folderRows = new Map();
    for (const f of tree.folders) {
      let row;
      if (f.depth === 0)
        row = anchor
          ? {
              publicFolderId: anchor,
              publicParentId: destination,
              action: "existing",
            }
          : {
              publicFolderId: randomUUID(),
              publicParentId: destination,
              action: "create",
            };
      else {
        const parent = folderRows.get(f.parentId).publicFolderId,
          m = mapped.get(f.id),
          present = m && live.get(m.publicFolderId);
        if (present && present.parentId === parent)
          row = {
            publicFolderId: m.publicFolderId,
            publicParentId: parent,
            action: "existing",
          };
        else {
          if (present)
            blockers.push({
              code: "folder-moved",
              folderId: f.id,
              title: f.name,
            });
          row = {
            publicFolderId: randomUUID(),
            publicParentId: parent,
            action: "create",
          };
        }
      }
      folderRows.set(f.id, {
        sourceFolderId: f.id,
        sourceParentId: f.depth === 0 ? null : f.parentId,
        name: f.name,
        depth: f.depth,
        ...row,
      });
    }

    // Documents, in folder order then by title.
    const folderIndex = new Map(tree.folders.map((f, i) => [f.id, i]));
    const documents = [...tree.documents].sort(
      (a, b) =>
        folderIndex.get(a.folderId) - folderIndex.get(b.folderId) ||
        (a.title < b.title ? -1 : a.title > b.title ? 1 : 0) ||
        (a.id < b.id ? -1 : 1),
    );
    const ids = documents.map((d) => d.id);
    const copies = new Map(
      (await fp.copiesOf(ids)).map((copy) => [copy.sourceDocumentId, copy]),
    );
    const authored = await authoredRevisions(
      tx,
      documents.map((d) => [copies.get(d.id) ?? null, d.headRevisionId]),
    );
    const proposed = await fp.openProposals(ids);
    const charts = await fp.ownedCharts(
      documents.filter((d) => mayOwnCharts(d.kind)).map((d) => d.id),
    );
    // The charts are asked about below, once it is known which of them go.
    const withTables = await holdingTables(
      tx,
      documents.filter((d) => d.kind !== OWNED_KIND),
    );
    const profileRefused = await profileRefusals(
      tx,
      slots,
      destination,
      documents.map((d) => d.kind),
      documents.some(
        (d) => d.folderId === sourceFolderId && isProfileKind(d.kind),
      ),
    );
    // Owner request 2026-11-06: a document that cannot go is left out, and
    // the rest can go without it. `leftOut` maps each left-out document of
    // the folder to its title; its blocker says why.
    const eligible = [],
      leftOut = new Map(),
      // DG-593: the charts shown by each document that holds tables itself,
      // and its blocker: whether one of them reads a table is asked below.
      holders = new Map(),
      holderCharts = [];
    // `designsByPerson`: a story design that publishing at once would create
    // or update is left out like a refused kind, and counted.
    let heldDesigns = 0;
    const designHolds = new Set();
    for (const d of documents) {
      const copy = copies.get(d.id) ?? null,
        folderRow = folderRows.get(d.folderId),
        named = { documentId: d.id, title: d.title };
      let blocker = null;
      if (d.ownerId !== actor.id)
        blocker = { code: "not-owner", documentId: d.id, title: d.title };
      // An editing copy of a Public document goes back by a proposal.
      else if (d.copied) blocker = { code: "private-copy", ...named };
      // Owner decision 2026-11-06: a private draft goes once it has no
      // errors; its Public copy is shared and it stays in Personal.
      else if (d.visibility !== "shared" && !d.headValid)
        blocker = {
          code: "draft-errors",
          ...named,
          count: Math.max(1, d.headErrors ?? 0),
        };
      else if (refused(d.kind, slots) || profileRefused(d.kind))
        blocker = { code: "refused-kind", ...named };
      else if (proposed.has(d.id))
        blocker = { code: "open-proposal", ...named };
      else if ((d.publishedAs ?? null) !== (copy?.publicDocumentId ?? null))
        blocker = { code: "published-elsewhere", ...named };
      else if (copy && copy.deleted)
        blocker = { code: "copy-deleted", ...named };
      else if (
        copy &&
        (copy.folderId !== folderRow.publicFolderId ||
          (copy.parentDocumentId ?? null) !== null ||
          copy.visibility !== "shared" ||
          copy.kind !== d.kind ||
          !copy.publicationId)
      )
        blocker = { code: "copy-moved", ...named };
      // DG-525: a legacy title (over 512 characters or 2048 bytes, its own
      // or its Public copy's) is left out, never published under a shortened
      // one (owner decision 2026-12-02); the person renames it first.
      else if (titleTooLong(d.title) || titleTooLong(copy?.title))
        blocker = { code: TITLE_TOO_LONG_RULE, ...named };
      const action = actionOf(copy, d.headRevisionId, authored),
        item = {
          sourceDocumentId: d.id,
          sourceRevisionId: d.headRevisionId,
          sourceFolderId: d.folderId,
          publicDocumentId: copy?.publicDocumentId ?? newPublicId(tx, d.id),
          action,
          kind: d.kind,
          title: d.title,
          copy,
        };
      const holds = (charts) => {
        const held = tablesBlocker(item, false);
        holders.set(d.id, held);
        holderCharts.push(...charts);
        return held;
      };
      if (!blocker && action !== "unchanged" && withTables.has(d.id))
        blocker = holds((await ownCharts(tx, item, charts.get(d.id))).charts);
      if (
        !blocker &&
        designsByPerson &&
        mode === "direct" &&
        changesDesign({ kind: d.kind, action })
      ) {
        blocker = { code: "refused-kind", ...named };
        heldDesigns += 1;
        designHolds.add(blocker);
      }
      if (blocker) {
        blockers.push(blocker);
        // A `uses-left-out` blocker quotes this title: its shown form.
        leftOut.set(d.id, shownTitle(d.title));
        continue;
      }
      const unit = await ownCharts(tx, item, charts.get(d.id));
      // DG-593: a changed chart alone sends the document again, which holds a
      // table by now.
      if (
        !unit.blockers.length &&
        unit.action !== "unchanged" &&
        withTables.has(d.id)
      )
        unit.blockers.push(holds(unit.charts));
      if (unit.blockers.length) {
        blockers.push(...unit.blockers);
        for (const b of unit.blockers)
          leftOut.set(b.documentId, shownTitle(b.title));
        for (const [id, chartCopy] of unit.copies) copies.set(id, chartCopy);
        continue;
      }
      eligible.push({ ...item, action: unit.action }, ...unit.charts);
    }
    const tooMany = eligible.length > MAX_FOLDER_PUBLICATION_DOCUMENTS;
    if (tooMany) blockers.push({ code: "too-many-documents" });
    // DG-593: neither does a chart that has or reads a table, nor what shows it.
    // Too many refuses the whole publication: nothing is asked, and a document
    // that holds tables is named without `reads`.
    const withChartTables = tooMany
      ? new Set()
      : await showingTables(tx, [...eligible, ...holderCharts], chartReads);
    for (const [id, held] of holders)
      if (withChartTables.has(id)) held.reads = true;
    for (const item of eligible) {
      if (!withChartTables.has(item.sourceDocumentId)) continue;
      blockers.push(tablesBlocker(item, true));
      leftOut.set(item.sourceDocumentId, shownTitle(item.title));
    }
    // DG-610: an off-brand document, or one drawn with a folder's design
    // system, is left out while the workspace's brand settings refuse it.
    const brandCheck = publicBrandCheck(tx, c, actor, state),
      landsIn = brandFolders(
        [...folderRows.values()],
        destination,
        (f) => f.action === "existing",
      ),
      brand = (items, folderOf = landsIn) =>
        brandRefusals(tx, actor, state, items, folderOf, {
          texts: brandTexts,
          check: brandCheck,
        }),
      // Too many refuses the whole publication: their texts stay unread.
      offBrand = tooMany
        ? new Map()
        : await brand(eligible.filter((i) => !leftOut.has(i.sourceDocumentId)));
    for (const item of eligible) {
      const refusal = offBrand.get(item.sourceDocumentId);
      if (!refusal) continue;
      blockers.push(brandBlocker(item, refusal));
      leftOut.set(item.sourceDocumentId, shownTitle(item.title));
    }
    // Each round plans what is not left out; a document of the folder that
    // or a part going along with them that a round blocks (its reference
    // cannot be published, it uses a left-out one, it is in a cycle) is left
    // out and the plan runs again, until a round blocks none of them. DG-610:
    // a part from outside the folder that a brand rule refuses is left out
    // the same way, so its blocker stays and what uses it names it.
    let round;
    for (;;) {
      round = await planRound(
        tx,
        actor,
        state,
        eligible
          .filter(
            (i) =>
              !leftOut.has(i.sourceDocumentId) &&
              !leftOut.has(i.sourceParentId),
          )
          .map((i) => ({ ...i, pins: [], catalogSnapshots: [] })),
        {
          sourceFolderId,
          rootPublicFolderId: folderRows.get(sourceFolderId).publicFolderId,
          slots,
          profileRefused,
          landing,
          leftOut,
          brand,
          chartReads,
        },
      );
      const going = new Set(round.ordered.map((i) => i.sourceDocumentId)),
        newly = round.blockers.filter(
          (b) =>
            (going.has(b.documentId) || b.brandRefusal) &&
            !leftOut.has(b.documentId),
        );
      if (!newly.length) break;
      const parts = newly.filter(
        (b) => b.brandRefusal && !going.has(b.documentId),
      );
      if (parts.length)
        for (const copy of await fp.copiesOf(parts.map((b) => b.documentId)))
          copies.set(copy.sourceDocumentId, copy);
      // Its Public document, published another way, stays as it was.
      for (const b of parts)
        if (round.twins.has(b.documentId))
          copies.set(b.documentId, { deleted: false });
      for (const b of newly) {
        leftOut.set(b.documentId, shownTitle(b.title));
        if (
          !blockers.some(
            (x) => x.documentId === b.documentId && x.code === b.code,
          )
        )
          blockers.push(b);
      }
    }
    blockers.push(...round.blockers);
    const { ordered, twins, along } = round;
    const removed = (
      await fp.removedCopies(sourceFolderId, [
        ...new Set([
          ...tree.documents.map((d) => d.id),
          ...along,
          ...leftOut.keys(),
        ]),
      ])
    ).map((r) => ({ documentId: r.id, title: r.title }));
    const folders = [...folderRows.values()];
    // Nothing goes: no document changes and either no folder is created or
    // the folder's documents that would change are all left out.
    if (
      blockers.every((b) => b.documentId) &&
      !ordered.some((i) => i.action !== "unchanged") &&
      (leftOut.size > 0 || !folders.some((f) => f.action === "create"))
    )
      blockers.push({ code: "nothing-to-publish" });
    const docFolder = new Map(documents.map((d) => [d.id, d.folderId]));
    for (const [parentId, own] of charts)
      for (const d of own) docFolder.set(d.id, docFolder.get(parentId));
    // With a design held, the preview has that design going: "nothing would
    // go" comes from the hold too.
    if (heldDesigns)
      for (const b of blockers)
        if (b.code === "nothing-to-publish") designHolds.add(b);
    // Past a limit of the preview's files or folders, its answer names the limit and no file.
    const answered = blockers.some((b) =>
      ["too-many-documents", "too-many-folders"].includes(b.code),
    )
      ? []
      : ordered;
    // Owner ruling 2026-11-09: a story with an unfinished slide may be sent, and its approval is
    // refused by name; the check says which before anyone sends it (N9). It refuses nothing.
    const unfinishedOf = new Map();
    for (const i of answered)
      if (i.kind === "story" && i.action !== "unchanged") {
        const sentences = unfinishedSlides(
          await tx.revisions.get(i.sourceRevisionId),
        );
        if (sentences.length) unfinishedOf.set(i.sourceDocumentId, sentences);
      }
    return {
      ...base,
      folders: folders.map((f) => ({
        sourceFolderId: f.sourceFolderId,
        sourceParentId: f.sourceParentId,
        name: f.name,
        depth: f.depth,
        action: f.action,
        publicFolderId: f.action === "existing" ? f.publicFolderId : null,
      })),
      items: answered.map((i) => ({
        sourceDocumentId: i.sourceDocumentId,
        sourceFolderId: docFolder.get(i.sourceDocumentId) ?? null,
        title: i.title,
        kind: i.kind,
        action: i.action,
        publicDocumentId: i.copy ? i.publicDocumentId : null,
        ...(unfinishedOf.has(i.sourceDocumentId)
          ? { unfinished: unfinishedOf.get(i.sourceDocumentId) }
          : {}),
      })),
      removed,
      blockers: listedBlockers(blockers, designHolds).map((b) => {
        if (!b.documentId) return b;
        const copy = copies.get(b.documentId);
        return {
          ...b,
          sourceFolderId: docFolder.get(b.documentId) ?? null,
          kept: Boolean(copy && !copy.deleted && leftOut.has(b.documentId)),
        };
      }),
      leftOut: leftOut.size,
      heldDesigns,
      rows: { folders, items: ordered, twins },
    };
  }

  /**
   * One round of `plan`: the items `items` (the folder's documents that
   * are not left out), the parts that go along with them, the order they
   * are published in, and the blockers this round finds.
   */
  async function planRound(
    tx,
    actor,
    state,
    items,
    {
      sourceFolderId,
      rootPublicFolderId,
      slots,
      profileRefused,
      landing,
      leftOut,
      brand,
      chartReads,
    },
  ) {
    const blockers = [];
    const along = await alongParts(tx, actor, state, {
      items,
      rootFolderId: sourceFolderId,
      rootPublicFolderId,
      slots,
      profileRefused,
      blockers,
      exclude: [...leftOut.keys()],
      brand,
      chartReads,
    });
    const inside = new Set(items.map((i) => i.sourceDocumentId));
    const byId = new Map(items.map((i) => [i.sourceDocumentId, i]));
    const edges = new Map();
    const revisionIds = items
        .filter((i) => i.action !== "unchanged")
        .map((i) => i.sourceRevisionId),
      pins = await pinsOf(tx, revisionIds),
      snapshots = await snapshotsOf(tx, revisionIds);
    for (const item of items) {
      edges.set(item.sourceDocumentId, new Set());
      if (item.action === "unchanged") continue;
      await freeSlug(tx, item, item.copy?.publicDocumentId ?? null);
      item.pins = pinsBesideOwn(item, items, pins.get(item.sourceRevisionId));
      item.catalogSnapshots = snapshots.get(item.sourceRevisionId);
      const closure = assetKind(item.kind)?.references === "closure";
      for (const pin of item.pins) {
        if (authorityType(pin) !== "direct" || !inside.has(pin.documentId))
          continue;
        const sibling = byId.get(pin.documentId);
        if (sibling === item)
          blockers.push({
            code: "reference-cycle",
            documentId: item.sourceDocumentId,
            title: item.title,
          });
        else if (closure && pin.revisionId !== sibling.sourceRevisionId)
          blockers.push({
            code: "stale-reference",
            documentId: item.sourceDocumentId,
            title: item.title,
            reference: pin.reference,
          });
        else edges.get(item.sourceDocumentId).add(pin.documentId);
      }
    }
    const changing = items.filter((i) => i.action !== "unchanged");
    // A left-out document is never named by its Public copy instead.
    const twinRows = [],
      twins = await twinnedParts(
        tx,
        state,
        actor.id,
        changing,
        new Set([...inside, ...leftOut.keys()]),
        landing,
        twinRows,
      ),
      updates = await twinUpdates(tx, actor, actor.id, twinRows),
      refusedTwins = await brand(updates.items, updates.folderOf);
    for (const part of updates.items)
      if (refusedTwins.has(part.sourceDocumentId))
        blockers.push(
          brandBlocker(part, refusedTwins.get(part.sourceDocumentId)),
        );
    // What uses a part refused in this very round says so.
    const left = new Map([
      ...leftOut,
      ...blockers
        .filter((b) => b.brandRefusal)
        .map((b) => [b.documentId, shownTitle(b.title)]),
    ]);
    blockers.push(
      ...(await outsideBlockers(
        tx,
        state,
        changing,
        inside,
        twins,
        landing,
        left,
      )),
    );
    // Publication order: what stays first, then every document after the
    // siblings it references, its own changed charts (DG-574) right before it.
    const ordered = items.filter((i) => i.action === "unchanged"),
      done = new Set(ordered.map((i) => i.sourceDocumentId));
    let pending = changing.filter((i) => !i.sourceParentId);
    while (pending.length) {
      const ready = pending.filter((i) =>
        [...edges.get(i.sourceDocumentId)].every((id) => done.has(id)),
      );
      if (!ready.length) {
        for (const i of pending)
          blockers.push({
            code: "reference-cycle",
            documentId: i.sourceDocumentId,
            title: i.title,
          });
        ordered.push(...pending);
        break;
      }
      for (const i of ready)
        for (const next of [
          ...changing.filter((x) => x.sourceParentId === i.sourceDocumentId),
          i,
        ]) {
          ordered.push(next);
          done.add(next.sourceDocumentId);
        }
      pending = pending.filter((i) => !done.has(i.sourceDocumentId));
    }
    return { ordered, twins, along, blockers };
  }
  const previewDto = (p) => {
    const value = Object.fromEntries(
      [
        "sourceFolderId",
        "destinationFolderId",
        "publicFolderId",
        "republish",
        "mode",
        "access",
        "people",
        "accessChoice",
        "folders",
        "items",
        "removed",
        "blockers",
      ].map((k) => [k, p[k]]),
    );
    // DG-525: a blocker or a removed copy may name a legacy title; it is
    // answered in its shown form (shown-title.mjs), never refused.
    return validateShownModel("FolderPublicationPreview", value);
  };
  const person = (s) => ({
    subjectId: s.subjectId ?? s.id,
    objectId: s.objectId,
    displayName: s.displayName,
  });
  /** The chosen readers of a publication, as people (none: everyone). */
  async function peopleOf(tx, readerIds) {
    const people = [];
    for (const id of readerIds ?? [])
      people.push(person(await tx.subjects.get(id)));
    return people;
  }
  async function view(tx, row) {
    return dto(row, await peopleOf(tx, row.readerIds));
  }
  /**
   * DG-341: how far a publication is. One approved before batches (no
   * batch counted) published everything at once.
   */
  function progressOf(row) {
    const whole = row.status === "approved" && !row.batchCount,
      failed =
        row.failureCode == null
          ? null
          : (row.items[row.failurePosition] ?? null);
    return {
      folders: row.folders.length,
      foldersDone: whole ? row.folders.length : (row.foldersDone ?? 0),
      documents: row.items.length,
      documentsDone: whole ? row.items.length : (row.publishedCount ?? 0),
      batches: row.batchCount ?? 0,
      failure:
        row.failureCode == null
          ? null
          : {
              code: row.failureCode,
              position: row.failurePosition ?? null,
              documentId: failed?.sourceDocumentId ?? null,
              title: failed?.title ?? null,
              at: iso(row.failureAt),
            },
      stoppedActorId: row.stoppedActorId ?? null,
      stoppedAt: iso(row.stoppedAt),
    };
  }
  function dto(row, people) {
    return validateManagedModel("FolderPublication", {
      id: row.id,
      mode: row.mode,
      status: row.status,
      access: people.length ? "people" : "everyone",
      people,
      requesterId: row.requesterId,
      sourceFolderId: row.sourceFolderId,
      destinationFolderId: row.destinationFolderId,
      publicFolderId: row.publicFolderId,
      summary: row.summary,
      createdAt: iso(row.createdAt),
      decisionActorId: row.decisionActorId ?? null,
      decisionAt: iso(row.decisionAt),
      decisionComment: row.decisionComment ?? null,
      progress: progressOf(row),
      folders: row.folders.map((f) => ({
        sourceFolderId: f.sourceFolderId,
        publicFolderId: f.publicFolderId,
        name: f.name,
        depth: f.depth,
        action: f.action,
      })),
      items: row.items.map((i) => ({
        position: i.position,
        sourceDocumentId: i.sourceDocumentId,
        publicDocumentId: i.publicDocumentId,
        title: i.title,
        kind: i.kind,
        action: i.action,
      })),
    });
  }
  async function withProjection(fn, options) {
    return c.store.transaction(async (tx) => {
      try {
        return await fn(tx);
      } catch (e) {
        if (e instanceof ProjectionValidationError)
          throw new StoreError("capacity-exceeded");
        throw e;
      }
    }, options);
  }
  async function read(fn) {
    return c.store.read(async (tx) => {
      try {
        return await fn(tx);
      } catch (e) {
        if (e instanceof ProjectionValidationError)
          throw new StoreError("capacity-exceeded");
        throw e;
      }
    });
  }
  /** The Public revision of an item's source revision (bytes rewritten). */
  async function publicBytes(tx, item, items, idMap) {
    const r = await tx.revisions.get(item.sourceRevisionId);
    if (r.documentId !== item.sourceDocumentId)
      throw new StoreError("conflict");
    return {
      r,
      bytes: copyBytes(
        item.kind,
        publicRevision(await referenceEngine(item, items), r, [], {
          ids: idMap,
          pins: new Map(),
        }).sourceBytes,
        item.publicDocumentId,
      ).bytes,
    };
  }
  /**
   * DG-341: what the content hashes of a new snapshot's changing items are
   * made from, read in one statement per table: each revision's document and
   * bytes, and its pins.
   */
  async function snapshotSources(tx, items) {
    const changing = items
      .filter((i) => i.action !== "unchanged")
      .map((i) => i.sourceRevisionId);
    const bytes = await tx.folderPublications.sourceBytes(changing);
    requireSourceBounds(items, bytes);
    return { bytes, pins: await pinsOf(tx, changing) };
  }
  /**
   * The content hash of each of `items`, by source document id: an
   * unchanged item keeps its copy's hash; a changing one hashes its Public
   * bytes under `idMap`, with its own charts among `all`. No database
   * statement, so it runs outside any lock.
   */
  async function snapshotHashes(items, all, sources, idMap) {
    const out = new Map();
    for (const item of items) {
      if (item.action === "unchanged") {
        out.set(item.sourceDocumentId, item.copy.publicationContentHash);
        continue;
      }
      const r = sources.bytes.get(item.sourceRevisionId);
      if (!r || r.documentId !== item.sourceDocumentId)
        throw new StoreError("conflict");
      const revision = {
        sourceBytes: r.sourceBytes,
        dependencies: sources.pins.get(item.sourceRevisionId),
      };
      out.set(
        item.sourceDocumentId,
        hashBytes(
          copyBytes(
            item.kind,
            publicRevision(await referenceEngine(item, all), revision, [], {
              ids: idMap,
              pins: new Map(),
            }).sourceBytes,
            item.publicDocumentId,
          ).bytes,
        ),
      );
    }
    return out;
  }
  const idMapOf = (p) =>
    new Map([
      ...p.rows.items.map((i) => [i.sourceDocumentId, i.publicDocumentId]),
      ...p.rows.twins,
    ]);
  const sameEntries = (a, b) =>
    a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);
  /**
   * DG-341: the next batch of `pub`, from what is done: folders `f0` to
   * `f1` (parents first) and items `i0` to `i1` (positions), at most
   * `batch.units` and never empty. Documents start once every folder is. A
   * document and its own changed charts right before it (DG-574) are never
   * split: neither is published without the other.
   */
  function nextBatch(pub) {
    const f0 = pub.foldersDone ?? 0,
      i0 = pub.publishedCount ?? 0;
    let used = 0,
      f1 = f0,
      i1 = i0;
    for (; f1 < pub.folders.length; f1++) {
      const w = pub.folders[f1].action === "create" ? 1 : 0.25;
      if (f1 > f0 && used + w > batch.units) return { f0, f1, i0, i1 };
      used += w;
    }
    const changes = (i) => i.action !== "unchanged";
    while (i1 < pub.items.length) {
      let end = i1 + 1;
      while (
        end < pub.items.length &&
        changes(pub.items[end - 1]) &&
        pub.items[end - 1].sourceParentId
      )
        end++;
      const w = pub.items
        .slice(i1, end)
        .reduce((sum, i) => sum + (changes(i) ? 3 : 0.25), 0);
      if ((f1 > f0 || i1 > i0) && used + w > batch.units) break;
      used += w;
      i1 = end;
    }
    return { f0, f1, i0, i1 };
  }
  /**
   * One batch of the publication `pub` (locked, submitted or publishing)
   * published by `actor`, who the caller checked may approve it: every
   * check of the batch again under the locks, its Public folders, each
   * created or changed document's copy and its publication, the progress
   * (from `submitted`, with the decision), then the links from the new
   * copies' sources. `cursor.position` names the item being checked or
   * published, for the failure a later batch records.
   */
  async function batchInTx(tx, actor, state, pub, range, args) {
    const { comment, requestId, changes, profile, cursor = {} } = args,
      fp = tx.folderPublications,
      { f0, f1, i0, i1 } = range,
      batchFolders = pub.folders.slice(f0, f1),
      batchItems = pub.items.slice(i0, i1);
    // The earlier batches' documents are published: their copies stand in
    // for them, as an unchanged document's does.
    const copies = await copiesBySource(tx, pub.items.slice(0, i1));
    const publicIds = new Map(
      pub.items.map((i) => [i.sourceDocumentId, i.publicDocumentId]),
    );
    const lockIds = [
      ...new Set([
        ...batchItems.map((i) => i.sourceDocumentId),
        ...batchItems
          .filter((i) => i.action !== "create")
          .map((i) => i.publicDocumentId),
      ]),
    ].sort();
    await lockWithCharts(
      tx,
      boardIds(
        batchItems.flatMap(({ kind, action, ...i }) => [
          { kind, id: i.sourceDocumentId },
          ...(action === "create" ? [] : [{ kind, id: i.publicDocumentId }]),
        ]),
      ),
      lockIds,
      (ids) => tx.documents.lockIds(ids),
    );
    await c.refresh(tx, actor, state);
    const budget = { ...state.readBudget };
    // Folders: the destination is live and in Public; an existing copy, or
    // one an earlier batch created, is where the snapshot put it and one
    // this batch creates does not exist yet.
    const present = new Map(
      (
        await fp.foldersPresent([
          pub.destinationFolderId,
          ...pub.folders.slice(0, f1).map((f) => f.publicFolderId),
        ])
      ).map((f) => [f.id, f]),
    );
    if (!present.has(pub.destinationFolderId)) throw new StoreError("conflict");
    for (const [n, f] of pub.folders.slice(0, f1).entries()) {
      const now = present.get(f.publicFolderId);
      if (
        f.action === "existing" || n < f0
          ? !now || now.parentId !== f.publicParentId
          : now !== undefined
      )
        throw new StoreError("conflict");
    }
    const slots = await slotsOf(tx, state, pub.destinationFolderId);
    if (!inPublic(slots)) throw new StoreError("conflict");
    const top = pub.folders.find((f) => f.depth === 0)?.sourceFolderId;
    const profileRefused = await profileRefusals(
      tx,
      slots,
      pub.destinationFolderId,
      pub.items.map((item) => item.kind),
      pub.items.some(
        (item) => item.sourceFolderId === top && isProfileKind(item.kind),
      ),
    );
    const folderOf = new Map(
      pub.folders.map((f) => [f.sourceFolderId, f.publicFolderId]),
    );
    // Documents: each source and each copy still stands, at the snapshot's
    // revision or later.
    const current = new Map();
    for (const item of batchItems) {
      cursor.position = item.position;
      const source = await tx.documents.get(item.sourceDocumentId),
        copy = copies.get(item.sourceDocumentId) ?? null;
      if (
        refused(item.kind, slots) ||
        profileRefused(item.kind) ||
        !(await stands(tx, pub, item, { source, copy, publicIds, folderOf }))
      )
        throw new StoreError("conflict");
      current.set(item.sourceDocumentId, copy);
    }
    // DG-443: no source of this batch is past its YAML bound, before its
    // profile text is parsed (`freeSlug`) or anything is published.
    await readSourceBounds(tx, batchItems);
    // DG-610: the Public brand check again, authoritative: the settings and
    // the folders' design systems at this batch decide (400, no recorded
    // batch failure). An earlier batch's folders are there.
    const brandCheck = publicBrandCheck(tx, c, actor, state);
    await requireBrand(
      tx,
      actor,
      state,
      batchItems,
      brandFolders(
        pub.folders,
        pub.destinationFolderId,
        (f, n) => f.action === "existing" || n < f0,
      ),
      { check: brandCheck },
    );
    // The references outside the folder are still public.
    const inside = new Set(pub.items.map((i) => i.sourceDocumentId));
    const changed = [],
      changing = batchItems
        .filter((i) => i.action !== "unchanged")
        .map((i) => i.sourceRevisionId),
      pins = await pinsOf(tx, changing),
      snapshots = await snapshotsOf(tx, changing);
    for (const item of batchItems) {
      if (item.action === "unchanged") continue;
      cursor.position = item.position;
      await freeSlug(
        tx,
        item,
        current.get(item.sourceDocumentId)?.publicDocumentId ?? null,
      );
      changed.push({
        ...item,
        pins: pinsBesideOwn(item, pub.items, pins.get(item.sourceRevisionId)),
        catalogSnapshots: snapshots.get(item.sourceRevisionId),
      });
    }
    const hidden = Array.isArray(pub.readerIds) && pub.readerIds.length > 0;
    const anchorFolder = pub.folders.find((f) => f.depth === 0);
    const landing = hidden
      ? NEW_HIDDEN
      : await fp.hiddenBoundary(
          anchorFolder.action === "existing"
            ? anchorFolder.publicFolderId
            : pub.destinationFolderId,
        );
    const twinRows = [],
      twins = await twinnedParts(
        tx,
        state,
        pub.requesterId,
        changed,
        inside,
        landing,
        twinRows,
      ),
      updates = await twinUpdates(tx, actor, pub.requesterId, twinRows);
    await requireBrand(tx, actor, state, updates.items, updates.folderOf, {
      check: brandCheck,
    });
    cursor.position = changed[0]?.position ?? null;
    if (
      (await outsideBlockers(tx, state, changed, inside, twins, landing)).length
    )
      throw new StoreError("conflict");
    // The Public folders, parents first, owned by the requester (owner
    // decision 2026-11-06: whoever publishes owns what they published; the
    // owners of the Public folder above keep managing it through
    // inheritance). The approver's right to create each folder is decided
    // as before; the requester, who proved their standing when they asked,
    // becomes its owner unless they were suspended since.
    cursor.position = null;
    const creates = batchFolders.some((f) => f.action === "create"),
      requester = creates ? await tx.subjects.get(pub.requesterId) : null;
    if (
      requester &&
      (requester.tenantId !== tenantId || requester.suspendedAt != null)
    )
      throw new StoreError("conflict");
    // Owner request 2026-11-06: a folder published for chosen people only
    // is a hidden Public folder. Its owners are the requester and every
    // co-owner of the Public folder it goes into (whoever owns that folder
    // owns everything below it); the chosen people, still in Atlas, read
    // it; administrators own all of Public anyway. Its subfolders inherit.
    // The top folder is always the first batch's; later batches' folders
    // inherit its access.
    let hiddenAccess = null;
    if (hidden && f0 === 0 && creates) {
      const top = pub.folders.find((f) => f.depth === 0);
      if (
        top.action !== "create" ||
        !requester ||
        slots.some((slot) =>
          ["public-projects", "public-products"].includes(slot),
        )
      )
        throw new StoreError("conflict");
      const coOwners = (
        await fp.publicCoOwners(pub.destinationFolderId)
      ).filter((s) => s.id !== requester.id);
      const owners = [requester, ...coOwners];
      const ownerObjects = new Set(owners.map((s) => s.objectId));
      const readers = [];
      for (const id of pub.readerIds) {
        const s = await tx.subjects.get(id);
        if (
          s.tenantId === tenantId &&
          s.suspendedAt == null &&
          !ownerObjects.has(s.objectId)
        )
          readers.push(s.objectId);
      }
      hiddenAccess = {
        folderId: top.publicFolderId,
        ownerIds: owners.map((s) => s.id),
        grants: [
          ...owners.map((s) => ({
            id: randomUUID(),
            role: "folder-owner",
            principal: { tenantId, type: "user", objectId: s.objectId },
          })),
          ...readers.map((objectId) => ({
            id: randomUUID(),
            role: "reader",
            principal: { tenantId, type: "user", objectId },
          })),
        ],
      };
    } else if (hidden && f0 === 0) throw new StoreError("conflict");
    for (const f of batchFolders) {
      if (f.action !== "create") continue;
      const grant = (objectId) => [
          {
            id: randomUUID(),
            role: "folder-owner",
            principal: { tenantId, type: "user", objectId },
          },
        ],
        resource = { kind: "folder", id: f.publicParentId },
        operation = {
          accessMode: "inherited",
          ownerIds: [actor.id],
          grants: grant(actor.objectId),
        };
      const facts = await c.load(
        tx,
        actor,
        state,
        "folder.create",
        resource,
        operation,
      );
      c.decide(facts, actor, state.now, "folder.create", resource, operation);
      const access =
        hiddenAccess?.folderId === f.publicFolderId
          ? {
              accessMode: "restricted",
              ownerIds: hiddenAccess.ownerIds,
              grants: hiddenAccess.grants,
            }
          : {
              accessMode: "inherited",
              ownerIds: [requester.id],
              grants: grant(requester.objectId),
            };
      await tx.folders.create({
        id: f.publicFolderId,
        parentId: f.publicParentId,
        name: f.name,
        ...access,
        tenantId,
        audit: commandAudit(actor, "folder.create", requestId),
      });
    }
    // The documents, in snapshot order: each after the siblings it names.
    const idMap = new Map([...publicIds, ...twins]);
    const published = new Map();
    // DG-315: each Public document standing for a Personal part, brought up
    // to its original's head first (the snapshot's hashes name it already).
    for (const [sourceId, publicId] of twins) {
      const made = await review.twinPublication(tx, actor, state, {
        documentId: sourceId,
        authorId: pub.requesterId,
        requestId,
        changes,
        profile,
      });
      if (!made || made.publicDocumentId !== publicId)
        throw new StoreError("conflict");
      published.set(sourceId, made);
    }
    for (const item of pub.items.slice(0, i1))
      if (item.position < i0 || item.action === "unchanged") {
        const copy =
          item.position < i0
            ? copies.get(item.sourceDocumentId)
            : current.get(item.sourceDocumentId);
        if (!copy || copy.deleted || !copy.publicationId) {
          // An earlier batch's copy since deleted or unpublished fails only
          // a batch whose documents name it (their pin finds no copy); an
          // unchanged item of this batch must still be live.
          if (item.position < i0) continue;
          cursor.position = item.position;
          throw new StoreError("conflict");
        }
        published.set(item.sourceDocumentId, {
          publicDocumentId: copy.publicDocumentId,
          publicationId: copy.publicationId,
          revisionDocumentId: copy.publicationRevisionDocumentId,
          revisionId: copy.publicationRevisionId,
          contentHash: copy.publicationContentHash,
        });
      }
    for (const item of changed) {
      // DG-574: an owned chart is published with its document, below.
      if (item.sourceParentId) continue;
      cursor.position = item.position;
      // Each document is one ordinary approval: it starts from the
      // request's budget, not from what its siblings used.
      state.readBudget = { ...budget };
      const r = await tx.revisions.get(item.sourceRevisionId);
      if (r.documentId !== item.sourceDocumentId)
        throw new StoreError("conflict");
      const copy = current.get(item.sourceDocumentId),
        engineModule = await referenceEngine(item, pub.items),
        bases = tx.overrideBases ? await tx.overrideBases.list(r.id) : [],
        own = changed.filter((i) => i.sourceParentId === item.sourceDocumentId),
        // Its own charts that still wait for the document to be created.
        waiting = new Set(copy ? [] : own.map((i) => i.sourceDocumentId)),
        ownIds = new Set(
          pub.items
            .filter((i) => i.sourceParentId === item.sourceDocumentId)
            .map((i) => i.sourceDocumentId),
        );
      const asPublished = () => {
        const pins = new Map();
        for (const pin of r.dependencies ?? []) {
          if (
            waiting.has(pin.documentId) ||
            !(
              ownIds.has(pin.documentId) ||
              (authorityType(pin) === "direct" &&
                (inside.has(pin.documentId) || twins.has(pin.documentId)))
            )
          )
            continue;
          const s = published.get(pin.documentId);
          if (!s) throw new StoreError("conflict");
          pins.set(pin.reference, {
            ...pinFields(pin),
            documentId: s.revisionDocumentId,
            revisionId: s.revisionId,
            contentHash: s.contentHash,
            authority: {
              type: "publication",
              publicationId: s.publicationId,
              targetDocumentId: s.publicDocumentId,
            },
          });
        }
        return publicRevision(engineModule, r, bases, { ids: idMap, pins });
      };
      const publishOwn = async () => {
        for (const chart of own) {
          cursor.position = chart.position;
          const made = await review.ownChartPublication(tx, actor, state, {
            chartId: chart.sourceDocumentId,
            revisionId: chart.sourceRevisionId,
            sourceId: item.sourceDocumentId,
            publicId: chart.publicDocumentId,
            parentId: item.publicDocumentId,
            create: chart.action === "create",
            title: chart.title,
            requestId,
            changes,
            profile,
          });
          if (made.contentHash !== chart.contentHash)
            throw new StoreError("conflict");
          published.set(chart.sourceDocumentId, made);
        }
        waiting.clear();
        cursor.position = item.position;
      };
      if (copy) await publishOwn();
      const next = asPublished();
      const stored = copyBytes(
        item.kind,
        next.sourceBytes,
        item.publicDocumentId,
      );
      if (hashBytes(stored.bytes) !== item.contentHash)
        throw new StoreError("conflict");
      const revision = {
        sourceBytes: stored.bytes,
        actorId: pub.requesterId,
        schemaVersion: r.schemaVersion,
        rendererVersion: r.rendererVersion,
        summary: "",
        valid: r.valid,
        diagnostics: diagnosticsInStored(r.diagnostics, stored.insertions),
        reviewBasePublicationId: copy ? copy.publicationId : null,
        // DG-574: a new document's own charts are created and published
        // once it is there, and pinned as published.
        dependencies: waiting.size
          ? async () => {
              await publishOwn();
              return asPublished().dependencies;
            }
          : next.dependencies,
        overrideBases: next.overrideBases,
        manifest: r.manifest.version === 2 ? r.manifest : undefined,
        assetIds: r.assetIds,
        // DG-165: the blocks the requested revision pins, filed into the copy.
        pinsFromRevisionId: r.id,
        pinsRefIds: next.pinsRefIds,
      };
      const docAudit = commandAudit(actor, "publication.approve", requestId);
      const head = copy
        ? await tx.documents.append({
            documentId: copy.publicDocumentId,
            expectedHeadRevisionId: copy.headRevisionId,
            expectedVersion: copy.version,
            revision,
            audit: docAudit,
          })
        : await tx.documents.createWithRevision({
            id: item.publicDocumentId,
            folderId: folderOf.get(item.sourceFolderId),
            // Owner report 2026-11-06: the requester owns each new copy,
            // as they own its original, not the approver.
            ownerId: pub.requesterId,
            title: item.title,
            kind: item.kind,
            visibility: "shared",
            catalogSource: null,
            revision,
            audit: docAudit,
          });
      // A Markdown document's or a whiteboard's pictures go into its copy's Media.
      if (assetKind(item.kind)?.ownedMedia && r.assetIds.length) {
        const filed = new Set(
          (
            await tx.documentMedia.items(
              item.publicDocumentId,
              head.headRevisionId,
            )
          ).map((m) => m.assetId),
        );
        const missing = r.assetIds.filter((id) => !filed.has(id));
        if (missing.length) {
          const names = await sourceMediaNames(tx, c, actor, state, {
            documentId: item.sourceDocumentId,
            revisionId: r.id,
          });
          await fileIntoMedia(tx, {
            documentId: item.publicDocumentId,
            revisionId: head.headRevisionId,
            pictures: missing.map((assetId) => ({
              assetId,
              name: names.get(assetId) ?? null,
            })),
            createdBy: actor.id,
            createdAt: new Date(state.now).toISOString(),
          });
        }
      }
      const proposal = await tx.proposals.insert({
        targetDocumentId: item.publicDocumentId,
        submittedDocumentId: item.publicDocumentId,
        submittedRevisionId: head.headRevisionId,
        expectedPublicationId: copy ? copy.publicationId : null,
        authorId: pub.requesterId,
        tenantId,
        submittedTitle: copy ? copy.title : item.title,
        submittedKind: item.kind,
        submissionSummary: pub.summary,
        audit: commandAudit(actor, "publication.approve", requestId),
      });
      const f = await c.load(tx, actor, state, "publication.approve", {
        kind: "proposal",
        id: proposal.id,
      });
      requireDecision(
        authorizePublicationApprover({
          actor,
          proposalId: proposal.id,
          facts: f,
          now: state.now,
        }),
      );
      const { pub: publication } = await review.publishDocumentProposal(
        tx,
        actor,
        state,
        {
          f,
          p: f.proposals[proposal.id],
          comment,
          requestId,
          changes,
          profile,
          switchCopies: false,
          withFolder: true,
          // Its own charts stay at the revisions published above.
          charts: new Map(
            [...ownIds]
              .map((id) => published.get(id))
              .filter(Boolean)
              .map((s) => [s.publicDocumentId, s.revisionId]),
          ),
        },
      );
      // DG-315: the approval may have published a later revision of the
      // copy, its outside drafts pinned to their publications (same bytes).
      const made = await tx.publications.get(publication.id);
      published.set(item.sourceDocumentId, {
        publicDocumentId: item.publicDocumentId,
        publicationId: publication.id,
        revisionDocumentId: made.revisionDocumentId,
        revisionId: made.revisionId,
        contentHash:
          made.revisionId === head.headRevisionId
            ? item.contentHash
            : (await tx.revisions.get(made.revisionId)).contentHash,
      });
    }
    // DG-574: a batch never holds a chart without its document.
    if (changed.some((i) => !published.has(i.sourceDocumentId)))
      throw new StoreError("conflict");
    cursor.position = null;
    state.readBudget = { ...budget };
    const complete = f1 === pub.folders.length && i1 === pub.items.length;
    const decided = await fp.advance({
      id: pub.id,
      expectedVersion: pub.version,
      status: complete ? "approved" : "publishing",
      foldersDone: f1,
      publishedCount: i1,
      decision:
        pub.status === "submitted"
          ? { actorId: actor.id, decisionAt: state.now, comment }
          : null,
      audit: commandAudit(
        actor,
        pub.status === "submitted"
          ? "folder-publication.approve"
          : "folder-publication.batch",
        requestId,
      ),
    });
    // Each new copy's source now drafts it, a document before its own charts.
    for (const item of [
      ...batchItems.filter((i) => !i.sourceParentId),
      ...batchItems.filter((i) => i.sourceParentId),
    ]) {
      if (item.action !== "create") continue;
      const source = await tx.documents.get(item.sourceDocumentId);
      // DG-591: downloads switched off for the source start switched off in Public, as in a
      // single approval (review-services `intoFolder`). What it owns has no switch of its own.
      const downloadAllowed =
        !item.sourceParentId &&
        (source.kind === "table" || mayBelong(source.kind, "table"))
          ? await tx.documents.carryDownloadSwitch({
              fromId: item.sourceDocumentId,
              toId: item.publicDocumentId,
            })
          : null;
      await tx.documents.linkPublishedAs({
        id: item.sourceDocumentId,
        expectedVersion: source.version,
        publishedAs: item.publicDocumentId,
        audit: {
          ...commandAudit(actor, "folder-publication.approve", requestId),
          ...(typeof downloadAllowed === "boolean"
            ? { details: { downloadAllowed } }
            : {}),
        },
      });
    }
    // DG-319: tags travel with the publication: each Public folder and
    // document copy carries its source's tags as they are now.
    if (tx.tags) {
      for (const f of batchFolders)
        await tx.tags.copyFolderTags(f.sourceFolderId, f.publicFolderId);
      for (const item of batchItems)
        await tx.tags.copyDocumentTags(
          item.sourceDocumentId,
          item.publicDocumentId,
        );
    }
    return decided;
  }

  /**
   * The people a request limits its folder to (owner request 2026-11-06),
   * or null for everyone. They are chosen by directory object ID, as the
   * people search finds them (it names no Atlas account): 1 to 50
   * distinct people besides the requester (who owns the folder anyway and
   * is left out if named), and only where the preview offers the choice. `readerShape` checks the request before anything is
   * asked; the directory is then asked about each person outside the
   * transaction (`people.inspect`), and `chosenReaders` makes each of them
   * an Atlas subject inside it (`people.map`), as a sharing change does. A
   * person the directory refuses, or one suspended in Atlas, is
   * `invalid-input`.
   */
  function readerShape(actor, input) {
    if ((input.access ?? "everyone") === "everyone") {
      if (input.readers !== undefined) throw new StoreError("invalid-input");
      return null;
    }
    const asked = input.readers ?? [];
    if (asked.length > 50 || new Set(asked).size !== asked.length)
      throw new StoreError("invalid-input");
    // The requester owns the folder anyway; the browser cannot tell which
    // search result they are, so naming them is ignored, not refused.
    const ids = asked.filter((id) => id !== actor.objectId);
    if (!ids.length) throw new StoreError("invalid-input");
    for (const id of ids) requireUuid(id);
    if (
      typeof config.people?.inspect !== "function" ||
      typeof config.people?.map !== "function"
    )
      throw new StoreError("unavailable");
    return ids;
  }
  const refusedPerson = (error) => {
    if (error instanceof StoreError && error.code === "not-found")
      throw new StoreError("invalid-input");
    throw error;
  };
  async function inspectReaders(objectIds) {
    if (objectIds === null) return null;
    return config.people.inspect(objectIds).catch(refusedPerson);
  }
  async function chosenReaders(tx, actor, state, p, objectIds, evidence) {
    if (objectIds === null) return null;
    if (!p.accessChoice) throw new StoreError("invalid-input");
    const subjects = await config.people
      .map(tx, evidence, objectIds, state.now)
      .catch(refusedPerson);
    if (
      subjects.some(
        (s) =>
          s.tenantId !== tenantId || s.suspendedAt != null || s.id === actor.id,
      )
    )
      throw new StoreError("invalid-input");
    return subjects.map((s) => s.id);
  }
  async function preview(args) {
    closedInput(args, ["actor", "folderId", "input", "requestId"]);
    const { actor, folderId, requestId } = args,
      input = validateRequest("FolderPublicationPreviewRequest", args.input);
    requireUuid(folderId);
    commandAudit(actor, "folder-publication.preview", requestId);
    return read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      return previewDto(
        await plan(tx, actor, state, {
          sourceFolderId: folderId,
          destinationFolderId: input.destinationFolderId,
          access: input.access,
        }),
      );
    });
  }

  async function create(args) {
    closedInput(args, ["actor", "input", "requestId", "designsByPerson"]);
    const started = callStart();
    const { actor, requestId } = args,
      input = validateRequest("CreateFolderPublication", args.input);
    requireUuid(input.sourceFolderId);
    const audit = commandAudit(actor, "folder-publication.request", requestId),
      profile = await preparation.prepareCompatibility(),
      changes = { catalog: false },
      readerObjects = readerShape(actor, input),
      readerEvidence = await inspectReaders(readerObjects);
    const planArgs = {
      sourceFolderId: input.sourceFolderId,
      destinationFolderId: input.destinationFolderId,
      access: input.access,
      designsByPerson: args.designsByPerson === true,
      brandTexts: new Map(),
      chartReads: new Map(),
    };
    // Owner request 2026-11-06: `leaveOut` publishes the rest when every
    // blocker names a document left out; otherwise any blocker refuses.
    const refuse = (p) => {
      if (
        p.blockers.length &&
        !(input.leaveOut === true && p.blockers.every((b) => b.documentId))
      ) {
        // A blocker of the whole folder (an open request, too many
        // documents) is the first thing to solve: it stays the plain one.
        if (
          p.heldDesigns &&
          p.blockers.every(
            (b) => b.documentId || b.code === "nothing-to-publish",
          )
        )
          throw new DesignNeedsPersonError();
        throw new StoreError("conflict");
      }
    };
    // DG-341: plan and read the snapshot's sources in an ordinary read, hash
    // them outside any transaction, then plan again under the policy lock
    // with the same Public ids and keep every hash whose revision and ids
    // are unchanged. The lock is then held for the plan's bulk reads and the
    // insert, not for hashing a folder of 1000 documents.
    const early = await read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      const p = await plan(tx, actor, state, planArgs);
      refuse(p);
      return {
        idMap: idMapOf(p),
        items: p.rows.items,
        sources: await snapshotSources(tx, p.rows.items),
      };
    });
    const earlyHashes = await snapshotHashes(
      early.items,
      early.items,
      early.sources,
      early.idMap,
    );
    const result = await withProjection(
      async (tx) => {
        const state = await c.authenticate(tx, actor);
        chosenIds.set(tx, early.idMap);
        const p = await plan(tx, actor, state, planArgs);
        refuse(p);
        const readerIds = await chosenReaders(
          tx,
          actor,
          state,
          p,
          readerObjects,
          readerEvidence,
        );
        const idMap = idMapOf(p),
          same = sameEntries(idMap, early.idMap),
          before = new Map(early.items.map((i) => [i.sourceDocumentId, i])),
          kept = (i) => {
            const e = before.get(i.sourceDocumentId);
            return (
              same &&
              i.action !== "unchanged" &&
              e?.action !== "unchanged" &&
              e?.sourceRevisionId === i.sourceRevisionId
            );
          },
          rest = p.rows.items.filter((i) => !kept(i)),
          hashes = await snapshotHashes(
            rest,
            p.rows.items,
            await snapshotSources(tx, rest),
            idMap,
          ),
          items = p.rows.items.map((item) => ({
            ...item,
            contentHash: kept(item)
              ? earlyHashes.get(item.sourceDocumentId)
              : hashes.get(item.sourceDocumentId),
          }));
        const id = randomUUID();
        const row = await tx.folderPublications.insert({
          id,
          tenantId,
          mode: p.mode,
          requesterId: actor.id,
          sourceFolderId: p.sourceFolderId,
          destinationFolderId: p.destinationFolderId,
          publicFolderId: p.rows.folders[0].publicFolderId,
          summary: input.summary ?? "",
          readerIds,
          folders: p.rows.folders,
          items,
          audit,
        });
        const value =
          p.mode === "direct"
            ? await batchInTx(tx, actor, state, row, nextBatch(row), {
                comment: "",
                requestId,
                changes,
                profile,
              }).then(() => tx.folderPublications.get(id))
            : row;
        return { value: await view(tx, value), etag: etagOf(value) };
      },
      { policyMutation: true },
    );
    // The first batch committed: its catalog change is announced even when
    // a later batch throws.
    try {
      return await runBatches(actor, result, {
        requestId,
        changes,
        profile,
        ran: 1,
        started,
      });
    } finally {
      if (changes.catalog) catalogChanged();
    }
  }

  async function approve(args) {
    closedInput(args, [
      "actor",
      "folderPublicationId",
      "input",
      "ifMatch",
      "idempotencyKey",
      "requestId",
      "designsByPerson",
    ]);
    const { actor, folderPublicationId, ifMatch, idempotencyKey, requestId } =
        args,
      input = structuredClone(
        validateRequest("FolderPublicationApprove", args.input),
      );
    requireUuid(folderPublicationId);
    requireUuid(idempotencyKey);
    preconditions.validateIfMatch(ifMatch);
    commandAudit(actor, OPERATION, requestId);
    const started = callStart();
    const profile = await preparation.prepareCompatibility(),
      identity = {
        tenantId,
        actorId: actor.id,
        operation: OPERATION,
        key: idempotencyKey,
      },
      fingerprint = `sha256:${createHash("sha256")
        .update(
          canonicalMetadata({
            version: 1,
            tenantId,
            actorId: actor.id,
            operation: OPERATION,
            folderPublicationId,
            input,
          }),
        )
        .digest("hex")}`,
      changes = { catalog: false };
    // DG-443: before the first batch publishes anything, every changing
    // item's snapshot revision of a submitted publication is held to its
    // YAML bound, in an ordinary read outside the policy lock (a snapshot
    // revision never changes), so a later batch cannot be refused after an
    // earlier one published. Anything else (absent, not this approver's,
    // decided, a replay) is left to the transaction's own checks, and a
    // stale If-Match still answers 412 first.
    await read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      const pub = await tx.folderPublications.get(folderPublicationId);
      if (
        !pub ||
        pub.tenantId !== tenantId ||
        pub.status !== "submitted" ||
        !(await manages(tx, actor, state, anchorOf(pub)))
      )
        return;
      preconditions.requireIfMatch({
        ifMatch,
        tenantId,
        kind: "folder-publication",
        id: pub.id,
        lockedVersion: String(pub.version),
      });
      await readSourceBounds(tx, pub.items);
      // DG-610: the same for the Public brand check, as the settings are now;
      // each batch decides it again.
      await requireBrand(
        tx,
        actor,
        state,
        pub.items,
        brandFolders(
          pub.folders,
          pub.destinationFolderId,
          (f) => f.action === "existing",
        ),
      );
    });
    // A replay runs no batch inside its transaction: it then gets the whole
    // call's batch budget, as `continue` does.
    let ranInTx = 0;
    const result = await withProjection(
      async (tx) => {
        ranInTx = 0;
        const state = await c.authenticate(tx, actor);
        const pub = await tx.folderPublications.get(folderPublicationId, {
          lock: true,
        });
        if (
          pub.tenantId !== tenantId ||
          !(await manages(tx, actor, state, anchorOf(pub)))
        )
          throw new StoreError("not-found");
        await tx.idempotency.lockOnly(identity);
        await c.refresh(tx, actor, state);
        const stored = await tx.idempotency.getBounded({
          ...identity,
          maxBytes: state.readBudget.metadataBytes,
        });
        if (stored.record) {
          if (stored.record.fingerprint !== fingerprint)
            throw new StoreError("conflict");
          const binding = validateFolderPublicationBinding(
            stored.record.result,
          );
          // DG-341: the approval's first batch is the binding's version;
          // later batches (or a stop) only move it on. A replay while it
          // publishes continues it.
          if (
            binding.folderPublicationId !== pub.id ||
            !["publishing", "approved", "stopped"].includes(pub.status) ||
            pub.version < Number(binding.folderPublicationVersion) ||
            pub.decisionActorId !== actor.id
          )
            throw new StoreError("unavailable");
          return { value: await view(tx, pub), etag: etagOf(pub) };
        }
        if (pub.status !== "submitted") throw new StoreError("conflict");
        preconditions.requireIfMatch({
          ifMatch,
          tenantId,
          kind: "folder-publication",
          id: pub.id,
          lockedVersion: String(pub.version),
        });
        // The items are the request's snapshot: no later change of the
        // folder adds a design to them.
        if (args.designsByPerson === true && pub.items.some(changesDesign))
          throw new DesignNeedsPersonError();
        const decided = await batchInTx(tx, actor, state, pub, nextBatch(pub), {
          comment: input.comment,
          requestId,
          changes,
          profile,
        });
        ranInTx = 1;
        await tx.idempotency.putBounded({
          ...identity,
          fingerprint,
          result: validateFolderPublicationBinding({
            version: 1,
            folderPublicationId: pub.id,
            folderPublicationVersion: String(decided.version),
          }),
          maxBytes: state.readBudget.metadataBytes,
        });
        const value = await tx.folderPublications.get(pub.id);
        return { value: await view(tx, value), etag: etagOf(value) };
      },
      { policyMutation: true },
    );
    // The first batch committed: its catalog change is announced even when
    // a later batch throws.
    try {
      return await runBatches(actor, result, {
        requestId,
        changes,
        profile,
        ran: ranInTx,
        started,
      });
    } finally {
      if (changes.catalog) catalogChanged();
    }
  }

  /** The start of a call's batch budget. */
  const callStart = () => ({
    at: Date.now(),
    statements: requestCost().dbStatements,
  });
  /**
   * DG-341: `result` (a publication just written) continued batch by batch
   * while it is `publishing` and the call's budget lasts (`ran` batches so
   * far, since `started`). Returns the last state.
   */
  async function runBatches(actor, result, { ran, started, ...args }) {
    let last = result;
    for (let n = ran; last.value.status === "publishing"; n++) {
      if (
        n >= batch.callBatches ||
        Date.now() - started.at >= batch.callMs ||
        requestCost().dbStatements - started.statements >= batch.callStatements
      )
        break;
      const step = await oneBatch(actor, last.value.id, args);
      last = step.result;
      if (step.failed) break;
    }
    return last;
  }
  /**
   * DG-341: the next batch of publication `id`, in a transaction of its
   * own, by `actor`, who must manage its anchor now. A publication no
   * longer publishing is returned as it is. A batch failure in
   * `BATCH_FAILURES` rolls the batch back and is recorded, in a second
   * transaction, as the publication's `failure`.
   */
  async function oneBatch(actor, id, args) {
    const { requestId, changes, profile } = args,
      cursor = { position: null };
    let attempt = null;
    const allowed = async (tx, state, pub) => {
      if (
        pub.tenantId !== tenantId ||
        !(await manages(tx, actor, state, anchorOf(pub)))
      )
        throw new StoreError("not-found");
    };
    try {
      return await withProjection(
        async (tx) => {
          const state = await c.authenticate(tx, actor);
          const pub = await tx.folderPublications.get(id, { lock: true });
          await allowed(tx, state, pub);
          await c.refresh(tx, actor, state);
          if (pub.status !== "publishing") {
            if (!["approved", "stopped"].includes(pub.status))
              throw new StoreError("conflict");
            return {
              failed: false,
              result: { value: await view(tx, pub), etag: etagOf(pub) },
            };
          }
          attempt = { version: pub.version };
          await batchInTx(tx, actor, state, pub, nextBatch(pub), {
            comment: "",
            requestId,
            changes,
            profile,
            cursor,
          });
          const value = await tx.folderPublications.get(id);
          return {
            failed: false,
            result: { value: await view(tx, value), etag: etagOf(value) },
          };
        },
        { policyMutation: true },
      );
    } catch (error) {
      if (
        !attempt ||
        !(error instanceof StoreError) ||
        !BATCH_FAILURES.has(error.code)
      )
        throw error;
      const result = await withProjection(async (tx) => {
        const state = await c.authenticate(tx, actor);
        const pub = await tx.folderPublications.get(id, { lock: true });
        await allowed(tx, state, pub);
        if (pub.status === "publishing" && pub.version === attempt.version)
          await tx.folderPublications.recordFailure({
            id,
            expectedVersion: pub.version,
            code: error.code,
            position: cursor.position,
            at: state.now,
            audit: commandAudit(
              actor,
              "folder-publication.batch-failed",
              requestId,
            ),
          });
        const value = await tx.folderPublications.get(id);
        return { value: await view(tx, value), etag: etagOf(value) };
      });
      return { failed: true, result };
    }
  }

  /**
   * DG-341: the next batches of a publishing publication, by anyone who
   * manages its anchor now (checked again for every batch). Repeating it is
   * harmless: a finished or stopped publication is returned as it is.
   */
  async function continueBatches(args) {
    closedInput(args, ["actor", "folderPublicationId", "input", "requestId"]);
    const { actor, folderPublicationId, requestId } = args;
    validateRequest("FolderPublicationContinue", args.input);
    requireUuid(folderPublicationId);
    commandAudit(actor, "folder-publication.batch", requestId);
    const started = callStart(),
      profile = await preparation.prepareCompatibility(),
      changes = { catalog: false };
    // Every batch commits on its own: what committed is announced even when
    // a later one throws.
    try {
      const first = await oneBatch(actor, folderPublicationId, {
        requestId,
        changes,
        profile,
      });
      return first.failed
        ? first.result
        : await runBatches(actor, first.result, {
            requestId,
            changes,
            profile,
            ran: 1,
            started,
          });
    } finally {
      if (changes.catalog) catalogChanged();
    }
  }

  async function decide(args) {
    closedInput(args, [
      "actor",
      "folderPublicationId",
      "input",
      "ifMatch",
      "requestId",
    ]);
    const { actor, folderPublicationId, ifMatch, requestId } = args,
      input = validateRequest("FolderPublicationDecision", args.input);
    requireUuid(folderPublicationId);
    preconditions.validateIfMatch(ifMatch);
    const action = `folder-publication.${input.decision}`;
    const audit = commandAudit(actor, action, requestId);
    return withProjection(async (tx) => {
      const state = await c.authenticate(tx, actor);
      const pub = await tx.folderPublications.get(folderPublicationId, {
        lock: true,
      });
      // DG-341: `stop` withdraws the rest of a publishing publication; its
      // requester or anyone managing its anchor may.
      const allowed =
        pub.tenantId === tenantId &&
        (input.decision === "withdraw"
          ? pub.requesterId === actor.id
          : (input.decision === "stop" && pub.requesterId === actor.id) ||
            (await manages(tx, actor, state, anchorOf(pub))));
      if (!allowed) throw new StoreError("not-found");
      await c.refresh(tx, actor, state);
      if (
        pub.status !== (input.decision === "stop" ? "publishing" : "submitted")
      )
        throw new StoreError("conflict");
      preconditions.requireIfMatch({
        ifMatch,
        tenantId,
        kind: "folder-publication",
        id: pub.id,
        lockedVersion: String(pub.version),
      });
      if (input.decision === "stop")
        await tx.folderPublications.stop({
          id: pub.id,
          expectedVersion: pub.version,
          actorId: actor.id,
          at: state.now,
          audit,
        });
      else
        await tx.folderPublications.decide({
          id: pub.id,
          expectedVersion: pub.version,
          status: input.decision === "withdraw" ? "withdrawn" : "rejected",
          actorId: actor.id,
          decisionAt: state.now,
          comment: input.comment ?? "",
          audit,
        });
      const value = await tx.folderPublications.get(pub.id);
      return { value: await view(tx, value), etag: etagOf(value) };
    });
  }

  /** The publication `id` when `actor` requested it or may decide it. */
  async function visible(tx, actor, state, id) {
    const pub = await tx.folderPublications.get(id);
    if (
      pub.tenantId !== tenantId ||
      (pub.requesterId !== actor.id &&
        !(await manages(tx, actor, state, anchorOf(pub))))
    )
      throw new StoreError("not-found");
    return pub;
  }

  async function get(args) {
    closedInput(args, ["actor", "folderPublicationId"]);
    const { actor, folderPublicationId } = args;
    requireUuid(folderPublicationId);
    return read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      const pub = await visible(tx, actor, state, folderPublicationId);
      return { value: await view(tx, pub), etag: etagOf(pub) };
    });
  }

  async function list(args) {
    closedInput(args, ["actor", "role"]);
    const { actor, role } = args;
    if (!["requester", "reviewer"].includes(role))
      throw new StoreError("invalid-input");
    return read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      const rows =
        role === "requester"
          ? await tx.folderPublications.list({
              tenantId,
              requesterId: actor.id,
              limit: 50,
            })
          : await tx.folderPublications.list({
              tenantId,
              status: ["submitted", "publishing"],
              limit: 200,
            });
      const decided = new Map(),
        items = [];
      for (const r of rows) {
        if (items.length >= 50) break;
        if (role === "reviewer") {
          const anchor =
            r.rootAction === "existing"
              ? r.publicFolderId
              : r.destinationFolderId;
          if (!decided.has(anchor))
            decided.set(anchor, await manages(tx, actor, state, anchor));
          if (!decided.get(anchor)) continue;
        }
        items.push({
          id: r.id,
          mode: r.mode,
          status: r.status,
          requesterId: r.requesterId,
          sourceFolderId: r.sourceFolderId,
          destinationFolderId: r.destinationFolderId,
          publicFolderId: r.publicFolderId,
          name: r.name,
          summary: r.summary,
          itemCount: r.itemCount,
          createdAt: iso(r.createdAt),
          decisionAt: iso(r.decisionAt),
        });
      }
      return validateManagedModel("FolderPublicationList", { items });
    });
  }

  async function itemSnapshot(args) {
    closedInput(args, ["actor", "folderPublicationId", "documentId"]);
    const { actor, folderPublicationId, documentId } = args;
    requireUuid(folderPublicationId);
    requireUuid(documentId);
    return read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      const pub = await visible(tx, actor, state, folderPublicationId);
      const item = pub.items.find((i) => i.sourceDocumentId === documentId);
      if (!item) throw new StoreError("not-found");
      const idMap = new Map(
        pub.items.map((i) => [i.sourceDocumentId, i.publicDocumentId]),
      );
      const { bytes } = await publicBytes(tx, item, pub.items, idMap);
      return validateManagedModel("FolderPublicationItemSnapshot", {
        folderPublicationId: pub.id,
        position: item.position,
        sourceDocumentId: item.sourceDocumentId,
        publicDocumentId: item.publicDocumentId,
        title: item.title,
        kind: item.kind,
        action: item.action,
        contentHash: item.contentHash,
        text: Buffer.from(bytes).toString("utf8"),
      });
    });
  }

  /**
   * DG-557: the charts of one document of a submitted folder publication, as
   * approving it would publish them (review-services.mjs `folderItemCharts`),
   * for whoever may read the publication (`visible`), from position `from`.
   * The approval takes no fingerprint of them, so the answer has none.
   */
  async function itemCharts(args) {
    const { actor, folderPublicationId, documentId } = args,
      from = Object.hasOwn(args, "from") ? args.from : 0;
    closedInput({ ...args, from }, [
      "actor",
      "folderPublicationId",
      "documentId",
      "from",
    ]);
    requireUuid(folderPublicationId);
    requireUuid(documentId);
    if (!Number.isSafeInteger(from) || from < 0)
      throw new StoreError("invalid-input");
    return read(async (tx) => {
      const state = await c.authenticate(tx, actor),
        pub = await visible(tx, actor, state, folderPublicationId),
        item = pub.items.find((i) => i.sourceDocumentId === documentId);
      if (!item || pub.status !== "submitted")
        throw new StoreError("not-found");
      const at = {
        kind: item.kind,
        selfIds: [item.publicDocumentId, item.sourceDocumentId],
        folderId: pub.destinationFolderId,
        authorId: pub.requesterId,
        from,
        asApprover: !(await manages(tx, actor, state, anchorOf(pub))),
      };
      // What stays as it is in Public shows what its publication pins.
      if (item.action === "unchanged") {
        const copy = (await copiesBySource(tx, [item])).get(
          item.sourceDocumentId,
        );
        if (!copy?.publicationId) throw new StoreError("conflict");
        return review.folderItemCharts(tx, actor, state, {
          ...at,
          revisionId: copy.publicationRevisionId,
          siblings: new Map(),
          own: new Set(),
        });
      }
      const pins =
          assetKind(item.kind)?.format === "whiteboard"
            ? []
            : (await tx.revisions.get(item.sourceRevisionId)).dependencies,
        own = new Set(
          pub.items
            .filter((i) => i.sourceParentId === item.sourceDocumentId)
            .map((i) => i.sourceDocumentId),
        ),
        pinned = new Set(pins.map((pin) => pin.documentId)),
        named = pub.items.filter(
          ({ sourceDocumentId: id }) => own.has(id) || pinned.has(id),
        ),
        copies = await copiesBySource(tx, named),
        publicIds = new Map(
          pub.items.map((i) => [i.sourceDocumentId, i.publicDocumentId]),
        ),
        folderOf = new Map(
          pub.folders.map((f) => [f.sourceFolderId, f.publicFolderId]),
        ),
        siblings = new Map(),
        // What the batch would refuse now (`stands`).
        gone = new Set();
      for (const sibling of named) {
        const id = sibling.sourceDocumentId,
          copy = copies.get(id) ?? null,
          source = await tx.documents.get(id),
          r = await tx.revisions.get(sibling.sourceRevisionId);
        if (
          !(await stands(tx, pub, sibling, {
            source,
            copy,
            publicIds,
            folderOf,
          })) ||
          (sibling.action !== "unchanged" &&
            (r.valid !== true || storedPastBound(sibling.kind, r)))
        )
          gone.add(id);
        siblings.set(
          id,
          sibling.action === "unchanged" && copy?.publicationId
            ? {
                revisionId: copy.publicationRevisionId,
                contentHash: copy.publicationContentHash,
                publicationId: copy.publicationId,
              }
            : {
                revisionId: r.id,
                contentHash: r.contentHash,
                publicationId: null,
              },
        );
      }
      return review.folderItemCharts(tx, actor, state, {
        ...at,
        revisionId: item.sourceRevisionId,
        siblings,
        own,
        gone,
      });
    });
  }

  return Object.freeze({
    preview,
    create,
    approve,
    continue: continueBatches,
    decide,
    get,
    list,
    itemSnapshot,
    itemCharts,
  });
}
