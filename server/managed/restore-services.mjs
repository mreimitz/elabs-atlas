import { createHash, randomUUID } from "node:crypto";
import { StoreError } from "./store-errors.mjs";
// DG-212: registers the `history.digest` revision hook.
import "./revision-digest.mjs";
import {
  closedInput,
  createAdministratorAuthority,
  requireUuid,
} from "./facts.mjs";
import { createServiceContext, commandAudit } from "./service-context.mjs";
import { storedFolderRole } from "./policy.mjs";
import {
  createSourceSelection,
  CONTENT_RENDERER,
  exactSource,
  INFRASTRUCTURE,
} from "./source-selection.mjs";
// Also registers the content revision hooks (search text, block pins, comment anchors, locks).
import { lockSourceDocuments } from "./content-services.mjs";
import { canonicalMetadata } from "./content-compatibility.mjs";
import { formTableIn } from "./form-source-check.mjs";
import { assetKind, MAX_ASSET_SOURCE_BYTES } from "./asset-kinds.mjs";
import { kindsPlaceable } from "./catalog-documents.mjs";
import { profilesPlaceable } from "./profile-placement.mjs";
import {
  imageLinkDiagnostics,
  inspectImageDescriptor,
} from "./image-descriptor.mjs";
import { themeArtworkDiagnostics } from "./theme-artwork-services.mjs";
import { themeFontDiagnostics } from "./theme-font-services.mjs";
import {
  MAX_OWNED_CHARTS,
  OWNED_KINDS,
  requireOpenParent,
} from "./owned-charts.mjs";
import { CHART_TABLE_REFUSED } from "./import-references.mjs";
import { referencedIds, restoreUnits } from "./restore-order.mjs";
import { RESTORABLE_KINDS } from "./content-coverage.mjs";
import { createByteStore } from "./byte-store.mjs";
import {
  peopleOfDetails,
  planCatalogHistory,
  planCatalogImages,
  planRestoreDetails,
  readRestoreDetails,
  RESTORE_DETAIL_PARTS,
  storedDetails,
  storeImageAsset,
  storeThemeArtwork,
  storeThemeFonts,
  writeAfterVersion,
  writeBeforeVersion,
} from "./restore-details.mjs";
import {
  namedDesign,
  planDesignDefaults,
  withReturningDesign,
} from "./restore-designs.mjs";
import { DESIGN_DEFAULT_SEED_AUDIT_ACTION } from "./design-default-seed-action.mjs";
import { designNameOf } from "./design-names.mjs";
import {
  correctHistory,
  freshDocument,
  planFolderRequests,
  planRestoreHistory,
  readRestoreHistory,
  reportHistory,
  reportHistoryOfAnother,
  historyRounds,
  sameHistory,
  untilHistorySettles,
} from "./restore-history.mjs";
import {
  catalogHistoryHere,
  folderRequestsHere,
  readHere,
  restoreHistoryWriter,
  writeFolderRequest,
  peopleHere,
  writeCatalogHistory,
  writeCatalogImages,
  writeDesignDefaults,
  writeConversions,
} from "./restore-history-write.mjs";
import {
  RESTORE_APPEND_ACTION,
  RESTORE_CREATE_ACTION,
  RESTORE_TEST_ACTION,
} from "./repositories/restores.mjs";
import { RESTORE_HISTORY_ACTION } from "./repositories/restore-history.mjs";
import { RESTORE_TEST_KINDS } from "./restore-test-status.mjs";

/**
 * DG-80 operator restore (owner decision 2026-11-24, Q2; supervisor decision
 * 2026-11-24, pending owner review: a trusted operator CLI only). Puts chosen
 * documents of a nightly git backup, or all of them, back into a running
 * server:
 *
 * - a document that is still live gets the backed-up text as a new saved
 *   version (revision kind `restore`, naming the backed-up revision when it is
 *   one of the document's own), unless its head already has those bytes;
 * - a document that was deleted, or is absent, becomes a new document in its
 *   original folder (or, when that folder is gone, in the Trash or in a
 *   curated area, the operator's fallback folder), owned by its original owner
 *   with its original visibility; an absent document keeps its id, so the
 *   `ws/<id>` references other documents make to it resolve again;
 * - nobody reads more after a restore than before it (DG-572): a new
 *   document's first version names the backed-up author, because a private
 *   draft is readable by that person only, and content of a Personal area goes
 *   back into that person's Personal area and nowhere else. Where either is
 *   impossible the item is rejected, and the preview says so;
 * - a chart that belongs to a document, story or whiteboard goes back to that
 *   document, with its folder, owner and visibility, and to nothing else;
 * - documents that name each other are written together, targets first, so each
 *   keeps its references; what a text names is pinned when the operator may
 *   read it, when it belongs to the document, or when the one person who may
 *   read the text is also the only reader of what it names;
 * - nothing is ever overwritten or deleted: every write appends, and each
 *   writes exactly one audit row (`operator.restore.create` or
 *   `operator.restore.append`) in the operator's name, whose details name the
 *   backed-up document, revision, hash, path and the plan digest.
 *
 * The rows of a standing table stay, and its cells follow the older text in the
 * transaction that appends it (`rowsFollowText`, DG-593).
 *
 * Content is checked as a save checks it: shared text that does not check
 * becomes its owner's private draft, an append of such text onto a shared
 * document is refused and reported, and a private draft comes back as that
 * person's draft whether or not it checks. Which kinds come back, and why one
 * does not, is the register in `content-coverage.mjs`. A catalog entry comes
 * back as a document of its folder; it claims no slot of the Catalog. Its
 * pictures, blocks, tags, comments, Media, theme artwork and theme fonts come back with it
 * (`restore-details.mjs`).
 *
 * A document that comes back under its own id, as it was, brings its releases with it: its
 * published versions, the proposals made for it and their decisions, each with the people and
 * dates it had (`restore-history.mjs`, `restore-history-write.mjs`). A restore approves nothing:
 * an open proposal comes back open. With its releases a document may return to the curated
 * folder it was published in. A live document's own history is never touched. A folder
 * publication request comes back, with its decision and how far it published, when it was open
 * to everyone and all it names is here or comes back (`planFolderRequests`); an open one comes
 * back open. Grants and folder owners are not restored.
 *
 * The caller (`scripts/restore-managed.mjs`) verifies every file of the
 * backup against its manifest before calling; this module re-checks each
 * item's bytes and never reads files. No HTTP route, MCP tool or app module
 * imports it (`scripts/tests/managed-boundary.test.mjs`).
 */
export const RESTORE_FORMAT = "atlas-backup";
export const RESTORE_FORMAT_VERSION = 1;
export const RESTORE_REPORT_VERSION = 1;
export const RESTORE_RECEIPT_VERSION = 1;
export { RESTORABLE_KINDS };
export const RESTORE_LIMITS = Object.freeze({
  maxItems: 5000,
  maxTotalBytes: 256 * 1024 * 1024,
  maxPathBytes: 1024,
});
export const RESTORE_AUDIT_ACTIONS = Object.freeze({
  create: RESTORE_CREATE_ACTION,
  append: RESTORE_APPEND_ACTION,
});
/** What the version's history line says: its author may not be the one who restored it. */
export const RESTORE_SUMMARY = "Restored from a backup";
export const RESTORE_SCOPE = Object.freeze({
  kinds: RESTORABLE_KINDS,
  writes: "append-only",
  notRestored: ["grants"],
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHA256 = /^sha256:[a-f0-9]{64}$/;
const isUuid = (v) => typeof v === "string" && UUID.test(v);
const sha256Of = (bytes) =>
  `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
const safeVersion = (v) =>
  typeof v === "string" && /^[A-Za-z0-9._-]{1,32}$/.test(v) ? v : "unknown";
const follows = (kind) => assetKind(kind)?.references === "follow";
const PROPAGATED = new Set([
  "authentication-required",
  "administrator-required",
]);

/**
 * DG-593: the cells of a standing table follow the older text `yaml`, just
 * appended over version `beforeRevisionId`, as they follow an approval
 * (`rowsFollow` in review-services.mjs). With the cells left behind, a
 * person's id would stand in a column that is text by then, and nobody could
 * tell it later from a text someone typed. So a table is never restored
 * without `applyTableDefinition`; what it refuses leaves the table unwritten.
 *
 * Only an append needs it. A table the restore creates has no rows yet (the
 * row dump fills it afterwards), and the versions and proposals of a review
 * history belong to created documents only.
 */
export async function rowsFollowText(
  tx,
  { applyTableDefinition, kind, actor, documentId, beforeRevisionId, yaml },
) {
  if (assetKind(kind)?.format !== "table") return;
  if (typeof applyTableDefinition !== "function")
    throw new StoreError("unavailable");
  await applyTableDefinition(tx, {
    actor,
    documentId,
    before: Buffer.from(
      (await tx.revisions.get(beforeRevisionId)).sourceBytes,
    ).toString("utf8"),
    yaml,
    approval: true,
  });
}

/**
 * The manifest items a restore names: `documentIds` and `paths` (each item at
 * most once, every name must be in the backup), or every item with `all`.
 * Exactly one mode. A document brings the charts that belong to it: without
 * them its text would name what is gone. Pure; throws `invalid-input` or
 * `not-in-backup`.
 */
export function selectBackupItems(manifest, { documentIds, paths, all } = {}) {
  const modes = [
    documentIds?.length > 0,
    paths?.length > 0,
    all === true,
  ].filter(Boolean).length;
  if (modes !== 1 || !Array.isArray(manifest?.items))
    throw new StoreError("invalid-input");
  if (all) return [...manifest.items];
  const key = documentIds?.length ? "documentId" : "path",
    wanted = documentIds?.length ? documentIds : paths;
  if (new Set(wanted).size !== wanted.length)
    throw new StoreError("invalid-input");
  const byKey = new Map();
  for (const item of manifest.items) {
    if (!byKey.has(item?.[key])) byKey.set(item?.[key], []);
    byKey.get(item?.[key]).push(item);
  }
  const out = [];
  for (const name of wanted) {
    const found = byKey.get(name);
    if (!found) throw new StoreError("not-in-backup");
    out.push(...found);
  }
  const chosen = new Set(out);
  // Twice: what belongs to the named documents, then the tables of their charts (DG-593).
  for (let step = 0; step < 2; step++) {
    const parents = new Set(out.map((item) => item.documentId));
    for (const item of manifest.items)
      if (
        !chosen.has(item) &&
        isUuid(item?.parentDocumentId) &&
        parents.has(item.parentDocumentId)
      ) {
        chosen.add(item);
        out.push(item);
      }
  }
  return out;
}

/**
 * Where a new document goes: its original folder while that exists, is
 * outside the Trash and outside the curated areas; else the operator's
 * fallback folder under the same rules, which must not be another person's
 * Personal area. An item of a Personal area (`areaOwnerId`, that person) goes
 * only into that area: its original folder while that still lies there, else
 * the top of the area (`personalRootId`), never the fallback folder. A
 * private draft goes into the fallback folder only when its author reads it
 * (`authorReadsFallback`); else to the top of the author's Personal area
 * (`authorRootId`), or nowhere (`fallback-unreadable-by-author`): a restore
 * never grants anyone a folder (DG-572). Pure.
 */
export function chooseRestoreFolder({
  ownerId,
  areaOwnerId = null,
  originalFolderId,
  original,
  personalRootId = null,
  personalRoot = null,
  fallbackFolderId,
  fallback,
  authorId = null,
  authorReadsFallback = true,
  authorRootId = null,
  authorRoot = null,
}) {
  const usable = (p) => p !== null && !p.trashed && !p.curated;
  if (
    originalFolderId !== null &&
    usable(original) &&
    (areaOwnerId === null || original.personalOwnerId === areaOwnerId)
  )
    return { folderId: originalFolderId, folderSource: "original" };
  if (areaOwnerId !== null)
    return personalRootId !== null &&
      usable(personalRoot) &&
      personalRoot.personalOwnerId === areaOwnerId
      ? { folderId: personalRootId, folderSource: "personal-area" }
      : { reason: "personal-area-missing" };
  if (fallbackFolderId === null) return { reason: "folder-missing" };
  if (!usable(fallback)) return { reason: "fallback-folder-unusable" };
  if (fallback.personalOwnerId !== null && fallback.personalOwnerId !== ownerId)
    return { reason: "fallback-folder-not-owners-area" };
  if (!authorReadsFallback)
    return authorRootId !== null &&
      usable(authorRoot) &&
      authorRoot.personalOwnerId === authorId
      ? { folderId: authorRootId, folderSource: "personal-area" }
      : { reason: "fallback-unreadable-by-author" };
  return { folderId: fallbackFolderId, folderSource: "fallback" };
}

/**
 * Whether the live document lets more people read the backed-up text than the
 * backup did: a private draft that is shared now, or an item of a Personal
 * area whose document has left it. A version the document itself holds is
 * already in the history those people read, so it is no widening. Pure.
 */
export function widensAudience({
  originalVisibility,
  areaOwnerId,
  existing,
  existingPlace,
}) {
  if (existing.sourceRevisionPresent) return false;
  return (
    (originalVisibility === "private" && existing.visibility !== "private") ||
    (areaOwnerId !== null && existingPlace?.personalOwnerId !== areaOwnerId)
  );
}

/**
 * Pure per-item decision. `existing` is the live document the item restores
 * onto (the backed-up document itself, or the document an earlier restore
 * created from it), or null; `existingPlace` that document's folder place;
 * `folder` the chosen folder for a new document; `valid` whether the text
 * checks as the operator; `authorKnown` whether the backed-up author is a
 * person of this server (only a private draft needs that: nobody else may
 * read it). `parent`, for a chart that belongs to a document, is that document
 * as it stands or as this restore writes it (`{ curated, visibility, authorId,
 * personalOwnerId }`), or null when there is none; undefined for any other item.
 * `placementRefusal` names the rule of its kind the folder breaks, if any.
 * `ownerDraft`, set when `folder` is the fallback folder and the owner does not
 * read it, is where shared text that does not check goes once it becomes the
 * owner's private draft: `{ folder, placeable, placementRefusal }` for the top of
 * the owner's Personal area, or a folder with a reason when they have none
 * (`fallback-unreadable-by-owner`). A restore never grants a folder (DG-572).
 */
export function planRestoreItem({
  kind,
  contentHash,
  originalVisibility,
  areaOwnerId = null,
  authorId = null,
  existing,
  existingPlace,
  ownerKnown,
  authorKnown,
  folder,
  placeable,
  placementRefusal = null,
  ownerDraft = null,
  parent,
  valid,
}) {
  const rejected = (reason) => ({ action: "rejected", reason });
  if (!RESTORABLE_KINDS.includes(kind)) return rejected("kind-not-restorable");
  if (existing) {
    if (existing.foreign) return rejected("document-of-another-tenant");
    if (existing.headContentHash === contentHash)
      return {
        action: "skip-identical",
        reason: existing.viaEarlierRestore ? "restored-earlier" : "current",
      };
    if (existing.kind !== kind) return rejected("kind-changed");
    if (existingPlace === null) return rejected("folder-unreadable");
    if (existingPlace.curated) return rejected("curated-area");
    if (
      widensAudience({
        originalVisibility,
        areaOwnerId,
        existing,
        existingPlace,
      })
    )
      return rejected("audience-wider-now");
    if (existing.visibility === "shared" && !valid)
      return rejected("invalid-content-on-shared-document");
    return { action: "append" };
  }
  if (parent !== undefined) {
    // The chart takes the folder, owner and visibility of what it belongs to.
    if (parent === null) return rejected("parent-missing");
    if (kind === "table" && parent.kind === "chart")
      return rejected(CHART_TABLE_REFUSED);
    if (parent.curated) return rejected("curated-area");
    if (
      (originalVisibility === "private" &&
        (parent.visibility !== "private" || parent.authorId !== authorId)) ||
      (areaOwnerId !== null && parent.personalOwnerId !== areaOwnerId)
    )
      return rejected("audience-wider-now");
    if (parent.visibility === "shared" && !valid)
      return rejected("invalid-content-on-shared-document");
    return {
      action: "create",
      disposition:
        parent.visibility === originalVisibility
          ? "original-visibility"
          : "private-draft",
    };
  }
  if (!ownerKnown) return rejected("owner-missing");
  if (originalVisibility === "private" && !authorKnown)
    return rejected("author-missing");
  if (folder.reason) return rejected(folder.reason);
  if (!placeable) return rejected("folder-refuses-kind");
  if (placementRefusal) return rejected(placementRefusal);
  const disposition =
    valid || originalVisibility === "private"
      ? "original-visibility"
      : "private-draft";
  // Nobody but its owner reads it now, so it goes only where they can open it.
  if (
    disposition === "private-draft" &&
    folder.folderSource === "fallback" &&
    ownerDraft
  ) {
    if (ownerDraft.folder.reason)
      return rejected("fallback-unreadable-by-owner");
    if (!ownerDraft.placeable) return rejected("folder-refuses-kind");
    if (ownerDraft.placementRefusal)
      return rejected(ownerDraft.placementRefusal);
    return { action: "create", disposition, folder: ownerDraft.folder };
  }
  return { action: "create", disposition };
}

export function restorePlanDigest({
  tenantId,
  manifestHash,
  fallbackFolderId,
  items,
}) {
  return `sha256:${createHash("sha256")
    .update(
      canonicalMetadata({
        version: RESTORE_REPORT_VERSION,
        tenantId,
        manifestHash,
        fallbackFolderId,
        items: items.map((i) => ({
          path: i.path,
          sourceDocumentId: i.sourceDocumentId,
          sourceRevisionId: i.sourceRevisionId,
          contentHash: i.contentHash,
          kind: i.kind,
          title: i.title ?? null,
          action: i.action,
          reason: i.reason ?? null,
          disposition: i.disposition ?? null,
          targetDocumentId: i.targetDocumentId ?? null,
          folderId: i.folderId ?? null,
          folderSource: i.folderSource ?? null,
          ownerId: i.ownerId ?? null,
          authorId: i.authorId ?? null,
          visibility: i.visibility ?? null,
          expectedHeadRevisionId: i.expectedHeadRevisionId ?? null,
          expectedVersion: i.expectedVersion ?? null,
          restoredFromRevisionId: i.restoredFromRevisionId ?? null,
          parentDocumentId: i.parentDocumentId ?? null,
          details: i.details ?? null,
          history: i.history ?? null,
        })),
      }),
    )
    .digest("hex")}`;
}

const titleOk = (t) =>
  typeof t === "string" &&
  t.trim().length > 0 &&
  t.length <= 512 &&
  Buffer.byteLength(t) <= 2048 &&
  ![...t].some((ch) => ch.codePointAt(0) < 32 || ch.codePointAt(0) === 127);
const titleOf = (entry) => {
  if (titleOk(entry.title)) return entry.title;
  const base = entry.path
    .split("/")
    .pop()
    .replace(/\.[^.]*$/, "");
  return titleOk(base) ? base : "Restored document";
};

/**
 * The Personal areas and the team area of the manifest, by the path its items
 * name: the owner of a Personal one, null for the team area.
 */
function backupAreas(areas) {
  if (!Array.isArray(areas)) throw new StoreError("backup-manifest-invalid");
  const out = new Map();
  for (const a of areas) {
    const personal = a?.kind === "personal";
    if (
      typeof a?.path !== "string" ||
      out.has(a.path) ||
      (personal ? !isUuid(a.owner?.id) : a.kind !== "team")
    )
      throw new StoreError("backup-manifest-invalid");
    out.set(a.path, personal ? a.owner.id : null);
  }
  return out;
}

/**
 * Checks one manifest item and its bytes. A hash or length mismatch refuses
 * the whole run, and so does an item without its author or its area: what the
 * item may be read by is then unknown.
 */
function localItem({ entry, bytes }, areas) {
  if (
    !entry ||
    typeof entry !== "object" ||
    typeof entry.path !== "string" ||
    !entry.path.length ||
    Buffer.byteLength(entry.path) > RESTORE_LIMITS.maxPathBytes ||
    !isUuid(entry.documentId) ||
    !isUuid(entry.revisionId) ||
    typeof entry.contentHash !== "string" ||
    !SHA256.test(entry.contentHash) ||
    !Number.isSafeInteger(entry.byteLength) ||
    typeof entry.kind !== "string" ||
    !["shared", "private"].includes(entry.visibility) ||
    !isUuid(entry.owner?.id) ||
    !isUuid(entry.author?.id) ||
    !areas.has(entry.area) ||
    !(entry.folderId === null || isUuid(entry.folderId)) ||
    !(
      entry.parentDocumentId === undefined ||
      (OWNED_KINDS.includes(entry.kind) &&
        isUuid(entry.parentDocumentId) &&
        entry.parentDocumentId !== entry.documentId)
    ) ||
    !(
      entry.position === undefined ||
      (entry.kind === "table" &&
        entry.parentDocumentId !== undefined &&
        Number.isInteger(entry.position) &&
        entry.position >= 0 &&
        entry.position <= 1000000)
    ) ||
    !(
      entry.basePublicationId === undefined || isUuid(entry.basePublicationId)
    ) ||
    !(
      entry.createdAt === undefined ||
      (typeof entry.createdAt === "string" &&
        Number.isFinite(Date.parse(entry.createdAt)))
    )
  )
    throw new StoreError("backup-manifest-invalid");
  if (
    !(bytes instanceof Uint8Array) ||
    bytes.byteLength !== entry.byteLength ||
    sha256Of(bytes) !== entry.contentHash
  )
    throw new StoreError("backup-integrity-failed");
  const base = {
    path: entry.path,
    sourceDocumentId: entry.documentId,
    sourceRevisionId: entry.revisionId,
    contentHash: entry.contentHash,
    byteLength: entry.byteLength,
    kind: entry.kind,
    title: titleOf(entry),
    ownerId: entry.owner.id,
    authorId: entry.author.id,
    areaOwnerId: areas.get(entry.area),
    originalFolderId: entry.folderId,
    originalVisibility: entry.visibility,
    parentDocumentId: entry.parentDocumentId ?? null,
    position: entry.position ?? null,
    basePublicationId: entry.basePublicationId ?? null,
    createdAt: entry.createdAt ?? null,
    catalogSource: null,
    refs: [],
  };
  if (!RESTORABLE_KINDS.includes(entry.kind)) return { ...base, ok: true };
  if (bytes.byteLength > MAX_ASSET_SOURCE_BYTES)
    return { ...base, ok: false, reason: "too-large" };
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      bytes,
    );
  } catch {
    return { ...base, ok: false, reason: "not-utf8" };
  }
  if (!Buffer.from(text, "utf8").equals(Buffer.from(bytes)))
    return { ...base, ok: false, reason: "not-utf8" };
  if (assetKind(entry.kind).catalog) {
    const d = entry.catalogSource;
    if (
      typeof d?.format !== "string" ||
      typeof d.role !== "string" ||
      !(d.vendor === null || typeof d.vendor === "string")
    )
      return { ...base, ok: false, reason: "catalog-source-missing" };
    base.catalogSource = { format: d.format, role: d.role, vendor: d.vendor };
  }
  return { ...base, ok: true, text, refs: referencedIds(entry.kind, text) };
}

function validateBackup(backup, tenantId) {
  closedInput(backup ?? {}, [
    "format",
    "formatVersion",
    "tenantId",
    "manifestHash",
    "areas",
    "items",
    "details",
  ]);
  if (
    backup.details !== undefined &&
    typeof closedInput(backup.details, ["known", "sections", "read"]).read !==
      "function"
  )
    throw new StoreError("invalid-input");
  if (
    backup.format !== RESTORE_FORMAT ||
    backup.formatVersion !== RESTORE_FORMAT_VERSION
  )
    throw new StoreError("backup-format-unsupported");
  if (
    typeof backup.manifestHash !== "string" ||
    !SHA256.test(backup.manifestHash)
  )
    throw new StoreError("backup-manifest-invalid");
  if (backup.tenantId !== tenantId)
    throw new StoreError("backup-tenant-mismatch");
  if (
    !Array.isArray(backup.items) ||
    !backup.items.length ||
    backup.items.length > RESTORE_LIMITS.maxItems
  )
    throw new StoreError("invalid-input");
  const areas = backupAreas(backup.areas);
  let total = 0;
  const seen = new Set();
  const items = backup.items.map((i) => {
    closedInput(i ?? {}, ["entry", "bytes"]);
    const l = localItem(i, areas);
    if (seen.has(l.sourceDocumentId)) throw new StoreError("invalid-input");
    seen.add(l.sourceDocumentId);
    total += l.byteLength;
    return l;
  });
  if (total > RESTORE_LIMITS.maxTotalBytes)
    throw new StoreError("capacity-exceeded");
  return items;
}

/**
 * The one person who may read a document with this visibility, author and folder place: the
 * author of a private draft, the owner of a Personal area; null where a folder's people read.
 */
export const soleReader = ({ visibility, authorId, personalOwnerId }) =>
  visibility === "private" ? authorId : (personalOwnerId ?? null);

const chunks = (values, size = 1000) => {
  const out = [];
  for (let i = 0; i < values.length; i += size)
    out.push(values.slice(i, i + size));
  return out;
};

/** What the audit row of a restore test holds: closed, and never a title or a path. */
function testDetails(test) {
  closedInput(test ?? {}, [
    "kind",
    "outcome",
    "code",
    "commit",
    "manifestHash",
    "counts",
  ]);
  const { kind, outcome, code, commit, manifestHash, counts } = test;
  if (
    !RESTORE_TEST_KINDS.includes(kind) ||
    !["passed", "failed"].includes(outcome) ||
    !(code === undefined || /^[a-z][a-z0-9-]{0,63}$/.test(code)) ||
    !(commit === undefined || /^[0-9a-f]{40}$/.test(commit)) ||
    !(manifestHash === undefined || SHA256.test(manifestHash)) ||
    (counts !== undefined &&
      (closedInput(counts, ["restorable", "heldBack", "unusable"]),
      !Object.values(counts).every((n) => Number.isSafeInteger(n) && n >= 0)))
  )
    throw new StoreError("invalid-input");
  return {
    kind,
    outcome,
    ...(code === undefined ? {} : { code }),
    ...(commit === undefined ? {} : { commit }),
    ...(manifestHash === undefined ? {} : { manifestHash }),
    ...(counts === undefined ? {} : { counts: { ...counts } }),
  };
}

export function createRestoreServices(config) {
  const c = createServiceContext(config),
    sources = createSourceSelection({ ...config, context: c }),
    administrators = createAdministratorAuthority({
      tenantId: c.settings.tenantId,
      groupEvidence: config.administratorEvidence,
    }),
    // The database adapter, the only one there is: bytes are rows of the same transaction.
    byteStore = createByteStore({ store: c.store });
  const maxDepth = () => c.settings.limits.maxFolderDepth - 1;

  async function requireAdministrator(tx, actor, state) {
    if (!(await administrators.evidence(tx, { actor, now: state.now })))
      throw new StoreError("administrator-required");
  }
  /** A refusal that concerns one item; a failure of the store or the session is thrown. */
  const refusal = (error) => {
    if (
      !(error instanceof StoreError) ||
      PROPAGATED.has(error.code) ||
      INFRASTRUCTURE.has(error.code)
    )
      throw error;
    return error.code;
  };
  // A fresh copy of the read budget per bounded read, as an import's receipt checks take.
  const fresh = (state) => ({
    ...state,
    readBudget: structuredClone(state.readBudget),
  });

  /**
   * The stored facts the per-item decisions need, read in `tx`: the live
   * document each item restores onto, that document's folder place, the
   * original owner and author, the folder a new document would go to and
   * whether that folder takes the kind, the live document a chart belongs to,
   * and the live documents its text names.
   */
  async function gather(tx, state, actor, locals, fallbackFolderId, backed) {
    const tenantId = c.settings.tenantId,
      places = new Map(),
      people = new Map(),
      personalRoots = new Map(),
      placeable = new Map();
    const place = async (folderId) => {
      if (folderId === null) return null;
      if (!places.has(folderId))
        places.set(
          folderId,
          await tx.restores.folderPlace({
            tenantId,
            folderId,
            maxDepth: maxDepth(),
          }),
        );
      return places.get(folderId);
    };
    const personalRootId = async (ownerId) => {
      if (!personalRoots.has(ownerId))
        personalRoots.set(
          ownerId,
          (await tx.folders.personalRoot(ownerId))?.id ?? null,
        );
      return personalRoots.get(ownerId);
    };
    const readers = new Map();
    /**
     * Whether person `id` reads `folderId` by what is stored: their own grants and grants to
     * everyone signed in. A group's members are known only at their sign-in, so a group grant
     * proves nothing here (`storedFolderRole`).
     */
    const reads = async (folderId, id) => {
      const key = `${folderId}\n${id}`;
      if (!readers.has(key)) {
        let read = false;
        try {
          const subject = await tx.subjects.get(id);
          if (subject?.id === id && subject.objectId) {
            const facts = await sources.load(
              tx,
              actor,
              fresh(state),
              "folder.read",
              { kind: "folder", id: folderId },
            );
            const stored = storedFolderRole({
              actor,
              facts,
              now: state.now,
              folderId,
              objectId: subject.objectId,
            });
            read = stored.allowed && stored.role !== null;
          }
        } catch (error) {
          // Unknown or unreadable counts as not reading: the draft goes to the author's own area.
          refusal(error);
        }
        readers.set(key, read);
      }
      return readers.get(key);
    };
    const personKnown = async (id) => {
      if (!people.has(id)) {
        let known = false;
        try {
          const s = await tx.subjects.get(id);
          known = s?.id === id && s.tenantId === tenantId;
        } catch (error) {
          if (error?.code !== "not-found") throw error;
        }
        people.set(id, known);
      }
      return people.get(id);
    };
    const takes = async (folderId, kind) => {
      const key = `${folderId}\n${kind}`;
      if (!placeable.has(key))
        placeable.set(
          key,
          await kindsPlaceable(tx, c, fresh(state), folderId, [kind]),
        );
      return placeable.get(key);
    };
    const profileRefusal = (folderId, kind) =>
      profilesPlaceable(tx, c, fresh(state), folderId, [kind]).then(
        () => null,
        refusal,
      );
    const restorable = locals.filter(
      (l) => l.ok && RESTORABLE_KINDS.includes(l.kind),
    );
    const states = new Map(),
      read = new Set();
    const readStates = async (pairs) => {
      for (const part of chunks(pairs))
        for (const s of await tx.restores.documentStates({
          tenantId,
          pairs: part,
        }))
          states.set(s.documentId, s);
      for (const p of pairs) read.add(p.documentId);
    };
    await readStates(
      restorable.map((l) => ({
        documentId: l.sourceDocumentId,
        revisionId: l.sourceRevisionId,
      })),
    );
    const others = new Set(
      restorable.flatMap((l) => [
        ...l.refs,
        ...(l.parentDocumentId ? [l.parentDocumentId] : []),
      ]),
    );
    // No backed-up revision is looked for in these; any id of the right shape.
    await readStates(
      [...others]
        .filter((id) => !read.has(id))
        .map((id) => ({ documentId: id, revisionId: id })),
    );
    // A private document whose only reader is neither the backed-up author nor, for text that
    // was shared, its owner: releases before DG-572 restored drafts under the operator's name.
    // It is not the backed-up draft, so the item gets a new document of its own.
    const misattributed = (l, s) =>
      s.foreign !== true &&
      s.visibility === "private" &&
      s.authorId !== l.authorId &&
      (l.originalVisibility === "private" || s.authorId !== l.ownerId);
    const usableState = (l, s) =>
      s !== null && s.deletedAt === null && !misattributed(l, s);
    // A deleted or absent document an earlier restore re-created is restored onto that copy.
    const gone = new Set();
    for (const l of restorable)
      for (const id of [l.sourceDocumentId, l.parentDocumentId])
        if (id && !usableState(l, states.get(id) ?? null)) gone.add(id);
    const copies = new Map();
    for (const part of chunks([...gone]))
      for (const p of await tx.restores.priorCreates({
        tenantId,
        sourceDocumentIds: part,
      }))
        if (p.deletedAt === null)
          copies.set(p.sourceDocumentId, [
            ...(copies.get(p.sourceDocumentId) ?? []),
            p.documentId,
          ]);
    const copyStates = new Map();
    const copyPairs = [...copies.values()].flat().map((documentId) => ({
      documentId,
      // No backed-up revision is one of a copy's own; any id of the right shape.
      revisionId: documentId,
    }));
    for (const part of chunks(copyPairs))
      for (const s of await tx.restores.documentStates({
        tenantId,
        pairs: part,
      }))
        copyStates.set(s.documentId, { ...s, sourceRevisionPresent: false });
    // The live document `id` stands for. For the document a chart belongs to, the chart tells
    // what it was: both have one owner, visibility and author.
    const liveOf = (l, id) => {
      const own = states.get(id) ?? null;
      if (usableState(l, own)) return own;
      const copy = (copies.get(id) ?? [])
        .map((copyId) => copyStates.get(copyId) ?? null)
        .find((s) => usableState(l, s));
      return copy ? { ...copy, viaEarlierRestore: true } : null;
    };
    const standing = async (s) => {
      const p = await place(s.folderId);
      return {
        documentId: s.documentId,
        kind: s.kind,
        headRevisionId: s.headRevisionId,
        parentDocumentId: s.parentDocumentId,
        folderId: s.folderId,
        ownerId: s.ownerId,
        authorId: s.authorId,
        visibility: s.visibility,
        personalOwnerId: p?.personalOwnerId ?? null,
        curated: p === null || p.curated || p.trashed,
      };
    };
    const out = new Map();
    for (const l of restorable) {
      const own = states.get(l.sourceDocumentId) ?? null,
        existing = liveOf(l, l.sourceDocumentId),
        named = [],
        parent = l.parentDocumentId ? liveOf(l, l.parentDocumentId) : null;
      for (const id of l.refs) {
        const s = states.get(id);
        if (
          s &&
          !s.foreign &&
          s.deletedAt === null &&
          id !== existing?.documentId
        )
          named.push(await standing(s));
      }
      const facts = {
        existing,
        absent: own === null,
        existingPlace: existing ? await place(existing.folderId) : null,
        ownerKnown: existing ? true : await personKnown(l.ownerId),
        authorKnown: existing ? true : await personKnown(l.authorId),
        folder: { reason: "not-needed" },
        placeable: false,
        placementRefusal: null,
        releasedFolder: null,
        named,
        parent: parent ? await standing(parent) : null,
      };
      if (!existing && !l.parentDocumentId) {
        const rootId =
            l.areaOwnerId === null ? null : await personalRootId(l.areaOwnerId),
          original = await place(l.originalFolderId);
        // Where the document stood with its releases; only they may take it back there.
        if (l.areaOwnerId === null && original?.curated && !original.trashed)
          facts.releasedFolder = {
            folderId: l.originalFolderId,
            folderSource: "original",
            personalOwnerId: null,
          };
        const choice = {
          ownerId: l.ownerId,
          areaOwnerId: l.areaOwnerId,
          originalFolderId: l.originalFolderId,
          original,
          personalRootId: rootId,
          personalRoot: await place(rootId),
          fallbackFolderId,
          fallback: await place(fallbackFolderId),
        };
        facts.folder = chooseRestoreFolder(choice);
        // A private draft is readable by its author alone, so it goes only where they can open it.
        if (
          facts.folder.folderSource === "fallback" &&
          l.originalVisibility === "private" &&
          !(await reads(fallbackFolderId, l.authorId))
        ) {
          const authorRootId = await personalRootId(l.authorId);
          facts.folder = chooseRestoreFolder({
            ...choice,
            authorId: l.authorId,
            authorReadsFallback: false,
            authorRootId,
            authorRoot: await place(authorRootId),
          });
        }
        // Shared text that does not check becomes its owner's private draft, which is decided only
        // once the text is checked: where it would go if the owner cannot read the fallback folder.
        if (
          facts.folder.folderSource === "fallback" &&
          l.originalVisibility !== "private" &&
          !(await reads(fallbackFolderId, l.ownerId))
        ) {
          const ownerRootId = await personalRootId(l.ownerId);
          const folder = chooseRestoreFolder({
            ...choice,
            authorId: l.ownerId,
            authorReadsFallback: false,
            authorRootId: ownerRootId,
            authorRoot: await place(ownerRootId),
          });
          facts.ownerDraft = { folder };
          if (folder.folderId)
            Object.assign(facts.ownerDraft, {
              placeable: await takes(folder.folderId, l.kind),
              placementRefusal: await profileRefusal(folder.folderId, l.kind),
            });
          if (folder.folderId)
            folder.personalOwnerId = (
              await place(folder.folderId)
            ).personalOwnerId;
        }
        if (facts.folder.folderId) {
          facts.folder.personalOwnerId = (
            await place(facts.folder.folderId)
          ).personalOwnerId;
          facts.placeable = await takes(facts.folder.folderId, l.kind);
          facts.placementRefusal = await profileRefusal(
            facts.folder.folderId,
            l.kind,
          );
        }
      }
      out.set(l.sourceDocumentId, facts);
    }
    // What belongs to each document that is written, beside its text.
    const pairs = restorable
      .filter((l) => {
        const { existing } = out.get(l.sourceDocumentId);
        return existing?.headContentHash !== l.contentHash;
      })
      .map((l) => ({
        local: l,
        details: backed.of.get(l.sourceDocumentId),
      }));
    const stored = await storedDetails(tx, pairs);
    for (const { local: l, details } of pairs) {
      const facts = out.get(l.sourceDocumentId),
        known = new Set();
      if (!facts.existing)
        for (const id of peopleOfDetails(details))
          if (await personKnown(id)) known.add(id);
      // Kept to plan again once the history says which proposals are there (assignHistory).
      facts.detailsInput = {
        local: l,
        details,
        commentPictures: backed.commentPictures,
        stored,
        known,
        create: !facts.existing,
        ownVersion: facts.existing?.sourceRevisionPresent === true,
      };
      facts.details = planRestoreDetails(facts.detailsInput);
    }
    return out;
  }

  /** The report row (and digest input) of one item from its decision and facts. */
  function reportItem(l, facts, decision, inspection, parent, history) {
    const r = {
      path: l.path,
      sourceDocumentId: l.sourceDocumentId,
      sourceRevisionId: l.sourceRevisionId,
      contentHash: l.contentHash,
      byteLength: l.byteLength,
      kind: l.kind,
      title: l.title,
      action: decision.action,
      ...(decision.reason ? { reason: decision.reason } : {}),
      ...(decision.disposition ? { disposition: decision.disposition } : {}),
      valid: inspection ? inspection.valid : null,
      diagnosticCount: inspection ? inspection.diagnostics.length : 0,
    };
    const e = facts?.existing;
    if (e && decision.action !== "rejected") r.targetDocumentId = e.documentId;
    if (decision.action === "append")
      Object.assign(r, {
        folderId: e.folderId,
        ownerId: e.ownerId,
        visibility: e.visibility,
        expectedHeadRevisionId: e.headRevisionId,
        expectedVersion: e.version,
        restoredFromRevisionId: e.sourceRevisionPresent
          ? l.sourceRevisionId
          : null,
        ...(e.viaEarlierRestore ? { onto: "earlier-restore" } : {}),
      });
    if (decision.action === "create" && parent)
      Object.assign(r, {
        folderId: parent.folderId,
        folderSource: "parent",
        ownerId: parent.ownerId,
        authorId:
          parent.visibility === "private"
            ? parent.authorId
            : facts.authorKnown
              ? l.authorId
              : parent.ownerId,
        visibility: parent.visibility,
        targetDocumentId: facts.absent ? l.sourceDocumentId : null,
        // Unknown until the write when the document itself gets a new id.
        parentDocumentId: parent.documentId,
      });
    else if (decision.action === "create")
      Object.assign(r, {
        folderId: facts.folder.folderId,
        folderSource: facts.folder.folderSource,
        ownerId: l.ownerId,
        // Who a private draft is readable by. Shared text that does not check becomes its
        // owner's draft; shared text whose author left this server names its owner.
        authorId:
          l.originalVisibility === "private" ||
          (decision.disposition !== "private-draft" && facts.authorKnown)
            ? l.authorId
            : l.ownerId,
        visibility:
          decision.disposition === "private-draft"
            ? "private"
            : l.originalVisibility,
        // An absent document keeps its id; a deleted one gets a new id.
        targetDocumentId: facts.absent ? l.sourceDocumentId : null,
      });
    if (["create", "append"].includes(decision.action) && facts.details.summary)
      r.details = facts.details.summary;
    if (decision.action === "create" && history) r.history = history;
    // A copy its release brings back all the same says where, whatever became of the item.
    else if (history?.backBeside)
      r.history = { backBeside: history.backBeside };
    return r;
  }

  /**
   * Whether the actor may read what is shared in `folderId`: what has a release by reading the
   * folder (`released`), what others left unpublished there only by working in it.
   */
  async function mayRead(tx, actor, state, folderId, released, memo) {
    const action = released ? "folder.read" : "document.create",
      key = `${action} ${folderId}`;
    if (!memo.has(key))
      memo.set(
        key,
        await sources
          .load(
            tx,
            actor,
            fresh(state),
            action,
            { kind: "folder", id: folderId },
            released ? {} : { contentValidated: true },
          )
          .then(
            () => true,
            (error) => {
              refusal(error);
              return false;
            },
          ),
      );
    return memo.get(key);
  }
  /** The same outside a transaction, one read each time a folder is new. */
  const readableBy = (actor) => {
    const memo = new Map();
    return (folderId, released) =>
      c.store.read(async (tx) =>
        mayRead(
          tx,
          actor,
          await c.authenticate(tx, actor),
          folderId,
          released,
          memo,
        ),
      );
  };

  /** The document a run item becomes, as its own charts and what names it see it. */
  const becomes = (run) => ({
    documentId: run.report.targetDocumentId ?? null,
    kind: run.local.kind,
    parentDocumentId: run.report.parentDocumentId ?? null,
    folderId: run.report.folderId,
    ownerId: run.report.ownerId,
    authorId: run.report.authorId,
    visibility: run.report.visibility,
    personalOwnerId: run.parent
      ? run.parent.personalOwnerId
      : (run.folder?.personalOwnerId ?? null),
    curated: false,
  });

  /**
   * Who reads the text of a run item and what it may pin beside what the operator may read: the
   * live documents its text names that nobody else reads or that belong to it (`trusted`), and
   * the new documents of this run (`peers`) it may name under the same rule or because the
   * operator may read them once they are written (`planned`).
   */
  async function contextOf(run, peers, readable) {
    const { local: l, facts } = run,
      e = facts.existing;
    const self = e
      ? {
          documentId: e.documentId,
          visibility: e.visibility,
          authorId: e.authorId,
          personalOwnerId: facts.existingPlace?.personalOwnerId ?? null,
          folderId: e.folderId,
        }
      : becomes(run);
    const reader = soleReader(self);
    const sameReader = (t) => reader !== null && soleReader(t) === reader;
    const trusted = new Set(
      facts.named
        .filter(
          (t) =>
            sameReader(t) ||
            (self.documentId !== null &&
              t.parentDocumentId === self.documentId),
        )
        .map((t) => t.documentId),
    );
    const planned = new Map();
    for (const peer of peers) {
      // A new id is not the one the text names.
      if (
        peer === run ||
        peer.report?.action !== "create" ||
        !peer.facts.absent
      )
        continue;
      const id = peer.local.sourceDocumentId;
      if (!l.refs.includes(id)) continue;
      const t = becomes(peer);
      if (
        sameReader(t) ||
        peer.local.parentDocumentId === l.sourceDocumentId ||
        (t.visibility === "shared" &&
          ((await readable(t.folderId, false)) ||
            (hasReleases(peer) && (await readable(t.folderId, true)))))
      )
        planned.set(id, offered(peer, t));
    }
    return { self, trusted, planned };
  }
  const hasReleases = (run) => Boolean(run.history?.publicationId);
  const keepsHead = (run) => run.history?.head.kept === true;
  /** Whether the design `run` names comes back, with its releases, in this restore. */
  const designReturns = (run, runs) =>
    run.named !== null &&
    [...runs.values()].some(
      (r) =>
        r.designName === run.named.name &&
        r.local.kind === run.named.kind &&
        hasReleases(r) &&
        r.report?.action === "create",
    );
  /** A chart comes after the document it belongs to, a table after its chart. */
  const chartsLast = (unit) => [
    ...unit.filter((r) => r.local.parentDocumentId === null),
    ...unit.filter(
      (r) => r.local.parentDocumentId !== null && r.local.kind !== "table",
    ),
    ...unit.filter(
      (r) => r.local.parentDocumentId !== null && r.local.kind === "table",
    ),
  ];
  /** A new document of this run in the shape `sources` reads stored ones. */
  const offered = ({ local: l, revisionId, inspection, inputs, svg }, t) => ({
    d: {
      id: l.sourceDocumentId,
      kind: l.kind,
      title: l.title,
      headRevisionId: revisionId,
      publicationId: null,
      visibility: t.visibility,
      folderId: t.folderId,
      ownerId: t.ownerId,
      parentDocumentId: t.parentDocumentId,
      deletedAt: null,
      catalogSource: l.catalogSource,
    },
    r: {
      id: revisionId,
      documentId: l.sourceDocumentId,
      yaml: l.text,
      contentHash: l.contentHash,
      valid: inspection?.valid ?? true,
      dependencies: [],
      catalogSnapshots: [],
      manifest: null,
      planned: { inputs: inputs ?? [], svg: svg ?? false },
    },
  });

  /**
   * Checks one item's text as a save would and derives its pins, in `tx`. The returned handle is
   * rechecked by the write. An image names its picture by hash: the stored picture with those
   * bytes is linked, and without one the item is refused.
   */
  async function captureItem(tx, actor, state, run, context) {
    const l = run.local,
      kind = assetKind(l.kind),
      shared = run.facts.existing
        ? run.facts.existing.visibility !== "private"
        : l.originalVisibility !== "private";
    sources.restoring(state, context);
    const completion = { kind: l.kind, yamlText: l.text };
    if (follows(l.kind))
      return sources.capture(tx, {
        actor,
        state,
        selections: [],
        completion,
        references: {
          documentId: context.self.documentId,
          folderId: context.self.folderId,
          excludePrivate: shared,
          parentPins: [],
          blockTargets: run.facts.details.blockTargets,
        },
      });
    const captured = await sources.capture(tx, {
      actor,
      state,
      selections:
        kind.format === "atlas-dialect"
          ? await sources.diagramSelections(tx, {
              actor,
              state,
              yamlText: l.text,
              excludePrivate: shared,
            })
          : [],
      completion,
      candidate: kind.catalog
        ? {
            documentId: run.facts.existing?.documentId ?? null,
            targetDocumentId: run.facts.existing?.documentId ?? null,
            descriptor: l.catalogSource,
          }
        : null,
    });
    if (l.kind === "image") {
      const asset = inspectImageDescriptor(l.text).asset,
        backed = asset ? backedImage(run, asset) : null,
        object =
          (asset ? await tx.restores.imageObject(asset) : null) ?? backed?.file;
      if (!object) throw new StoreError("image-file-missing");
      run.image = { contentHash: asset, backed };
      run.svg = object.contentType === "image/svg+xml";
      captured.referenceDiagnostics.push(
        ...imageLinkDiagnostics(asset, [asset]),
      );
    }
    if (l.kind === "theme")
      captured.referenceDiagnostics.push(
        ...(await themeArtworkDiagnostics(tx, {
          tenantId: c.settings.tenantId,
          text: l.text,
          available: [...run.backed.artwork].map(([hash, f]) => [
            hash,
            { mediaType: f.contentType, byteLength: f.byteLength },
          ]),
        })),
        // DG-549: the typefaces' warnings, against the fonts the tenant holds
        // and those the restore stores with the theme.
        ...(await themeFontDiagnostics(tx, {
          tenantId: c.settings.tenantId,
          text: l.text,
          available: [...run.backed.fonts.keys()],
        })),
      );
    return captured;
  }
  /** The backup's file of an image asset's picture, found by the hash its text names. */
  function backedImage(run, contentHash) {
    const { pictures } = run.backed.of.get(run.local.sourceDocumentId);
    for (const [assetId, file] of pictures)
      if (file.contentHash === contentHash) return { assetId, file };
    return null;
  }
  /** What the backup recorded of a version that stays its document's newest. */
  const recorded = (run) => {
    const r = run.releases.revisions.get(run.local.sourceRevisionId);
    return {
      valid: r.valid,
      diagnostics: r.diagnostics,
      schemaVersion: r.schemaVersion,
    };
  };
  async function derive(actor, run, context) {
    const { local: l } = run;
    Object.assign(run, { handle: null, inspection: null, refused: null });
    const attempt = async (capture) =>
      sources.inspect(
        await c.store.read(async (tx) => {
          const state = await c.authenticate(tx, actor);
          return capture(tx, state);
        }),
        { kind: l.kind, yamlText: l.text },
      );
    try {
      try {
        run.handle = await attempt((tx, state) =>
          captureItem(tx, actor, state, run, context),
        );
      } catch (error) {
        // A diagram whose references cannot be completed is checked without them: it then
        // names what it cannot resolve, which is an owner's draft, not a lost document.
        refusal(error);
        if (assetKind(l.kind).format !== "atlas-dialect") throw error;
        run.handle = await attempt((tx, state) =>
          sources.capture(tx, { actor, state, selections: [] }),
        );
      }
    } catch (error) {
      // A text the catalog refuses outright (an unknown reference, a source outside its
      // selection) is reported for this item; it never stops the others.
      if (!(error instanceof StoreError) || PROPAGATED.has(error.code))
        throw error;
      // A version that is only put back was judged when it was made.
      if (keepsHead(run)) {
        run.inspection = recorded(run);
        return;
      }
      run.refused =
        error.code === "image-file-missing"
          ? error.code
          : `content-${error.code}`;
      return;
    }
    const data = sources.get(run.handle);
    run.inputs = data.inputs;
    if (keepsHead(run)) {
      run.inspection = recorded(run);
      return;
    }
    const found = { valid: data.valid === true, diagnostics: data.diagnostics };
    run.inspection = {
      ...(context.designReturns
        ? withReturningDesign(run.named, {
            ...found,
            issues: data.inspection.issues ?? data.inspection.diagnostics ?? [],
          })
        : found),
      schemaVersion: safeVersion(
        assetKind(l.kind)?.schemaVersion ??
          data.inspection.dialectVersion ??
          null,
      ),
    };
  }

  /** The document a chart belongs to: the one this run writes, or the live one. */
  function parentOf(run, runs) {
    const id = run.local.parentDocumentId;
    if (id === null) return undefined;
    const written = runs.get(id);
    if (written?.report?.action === "create") return becomes(written);
    return run.facts.parent;
  }
  /** Decides `run` from its facts, its inspection and the runs decided so far. */
  function decide(run, runs) {
    const { local: l, facts } = run;
    run.parent = undefined;
    let decision;
    if (!l.ok) decision = { action: "rejected", reason: l.reason };
    else if (!facts) decision = planRestoreItem({ kind: l.kind });
    else if (run.refused)
      decision = { action: "rejected", reason: run.refused };
    else {
      run.parent = facts.existing ? undefined : parentOf(run, runs);
      const { parent: _, ...known } = facts;
      // The document's releases take it back to the curated folder they were made in.
      if (hasReleases(run) && facts.releasedFolder)
        Object.assign(known, {
          folder: facts.releasedFolder,
          placeable: true,
          placementRefusal: null,
        });
      run.folder = known.folder;
      const { folder, ...planned } = planRestoreItem({
        kind: l.kind,
        contentHash: l.contentHash,
        originalVisibility: l.originalVisibility,
        areaOwnerId: l.areaOwnerId,
        authorId: l.authorId,
        ...known,
        parent: run.parent,
        valid: run.valid,
      });
      // A private draft its owner cannot open in the fallback folder goes to their Personal area.
      if (folder) run.folder = folder;
      decision = planned;
    }
    run.report = reportItem(
      l,
      facts && { ...facts, folder: run.folder ?? facts.folder },
      decision,
      run.inspection,
      run.parent,
      run.historyReport,
    );
  }
  const identical = (run) =>
    run.facts?.existing?.headContentHash === run.local.contentHash;

  /**
   * Decides the items of one unit together. Each is taken as valid first and checked against the
   * others as they would be written (a diagram's parts need a few rounds to settle); then what
   * did not check is decided as such, and what names it is checked again. An item that fails
   * once stays failed (`valid`), so this ends, though its text may check for the one person who
   * reads it as a draft. A chart is decided after the document it belongs to.
   */
  async function decideUnit(unit, runs, peersOf, check, readable) {
    const ordered = chartsLast(unit);
    const decideAll = () => ordered.forEach((run) => decide(run, runs));
    const checks = (run) => keepsHead(run) || run.inspection?.valid === true;
    for (const run of unit)
      Object.assign(run, { valid: true, inspection: null, refused: null });
    decideAll();
    const open = ordered.filter((r) => r.local.ok && r.facts && !identical(r)),
      seen = new Map();
    const settle = async (sticky) => {
      for (let round = 0; round <= 2 * unit.length + 2; round++) {
        let changed = false;
        for (const run of open) {
          // Nothing is checked for an item its place or people already refuse.
          if (run.report.action === "rejected" && !run.inspection) continue;
          const context = await contextOf(run, peersOf(run), readable);
          context.designReturns = designReturns(run, runs);
          const key = JSON.stringify([
            context.self,
            context.designReturns,
            [...context.trusted].sort(),
            [...context.planned.values()].map(({ d, r }) => [
              d.id,
              d.visibility,
              r.valid,
              r.planned.inputs.map((i) => i.reference).sort(),
            ]),
          ]);
          if (seen.get(run) === key) continue;
          seen.set(run, key);
          changed = true;
          await check(run, context);
          if (sticky) run.valid &&= checks(run);
          decideAll();
        }
        if (!changed) return true;
      }
      return false;
    };
    await settle(false);
    for (const run of open) run.valid = checks(run);
    decideAll();
    if (await settle(true)) return;
    // Never seen; it must not stop the items outside this unit.
    for (const run of open) run.refused ??= "content-unsettled";
    decideAll();
  }

  /**
   * A run's history report, plus, for a draft its approval brings back all the same (live and
   * private beside the document its release is of), which document that is and why, so the
   * operator sees where it went whatever became of the item itself (DG-572).
   */
  function besideRelease(history, id, report) {
    const standIn = history.standIns.find((d) => d.documentId === id);
    return standIn
      ? {
          ...report,
          backBeside: {
            documentId: standIn.ofDocumentId,
            reason: "release-needs-its-text",
          },
        }
      : report;
  }

  /**
   * The history of the new documents among `runs` as this server can hold it: what each gets
   * (`run.history`, and for the report `run.historyReport`), and the plan that writes it. A run
   * whose document does not come back as the one the history is about (`run.another`) gets none.
   */
  async function assignHistory(tx, runs, releases) {
    const fresh = new Map(
      runs
        .filter((r) => r.releases && !r.another)
        .map((r) => [
          r.local.sourceDocumentId,
          freshDocument(
            r.local,
            r.backed.of.get(r.local.sourceDocumentId),
            r.atOriginalFolder,
          ),
        ]),
    );
    const history = planRestoreHistory({
      history: releases,
      fresh,
      here: await readHere(tx, {
        history: releases,
        fresh,
        tenantId: c.settings.tenantId,
        maxDepth: maxDepth(),
      }),
    });
    for (const run of runs) {
      const { local: l } = run,
        id = l.sourceDocumentId,
        own = history.documents.get(id) ?? null;
      run.history = own;
      // DG-572 C3c: a comment thread on a proposal comes back with that proposal only.
      if (run.facts?.detailsInput)
        run.facts.details = planRestoreDetails({
          ...run.facts.detailsInput,
          proposals: new Set(own?.threadProposals ?? []),
        });
      run.historyReport = besideRelease(
        history,
        id,
        own
          ? reportHistory({
              id,
              history: own,
              details: run.backed.of.get(id),
              standIns: history.standIns,
            })
          : reportHistoryOfAnother(releases, id),
      );
      run.revisionId = keepsHead(run) ? l.sourceRevisionId : run.newRevisionId;
    }
    return history;
  }

  /**
   * Decides every item, with the history each brings. A document that turns out not to come back
   * as it was (its text does not check, or its folder is another one) loses its history or the
   * part of it that belongs to the folder, and everything is decided again without that.
   * Returns the units and the ids of documents more history needs.
   */
  async function decideRuns(actor, planned, releases) {
    const runs = new Map(planned.map((r) => [r.local.sourceDocumentId, r])),
      position = new Map(planned.map((r, i) => [r.local.sourceDocumentId, i])),
      readable = readableBy(actor);
    const named = (run) => run.local.refs.flatMap((id) => runs.get(id) ?? []);
    const unitsOf = (history) => {
      const charts = new Map();
      for (const [i, { local: l }] of planned.entries())
        if (l.parentDocumentId !== null)
          charts.set(l.parentDocumentId, [
            ...(charts.get(l.parentDocumentId) ?? []),
            i,
          ]);
      const designs = new Map();
      for (const [i, run] of planned.entries())
        if (run.designName && hasReleases(run)) {
          const key = `${run.local.kind} ${run.designName}`;
          designs.set(key, [...(designs.get(key) ?? []), i]);
        }
      return restoreUnits(
        planned.map((run) => {
          const { local: l, facts: f } = run;
          const needs = [];
          if (run.history) {
            for (const id of history.edges.get(l.sourceDocumentId) ?? [])
              needs.push(position.get(id));
            // Its charts go where its releases take it.
            if (hasReleases(run))
              needs.push(...(charts.get(l.sourceDocumentId) ?? []));
          }
          if (run.named)
            needs.push(
              ...(designs.get(`${run.named.kind} ${run.named.name}`) ?? []),
            );
          run.needs = needs.length > 0;
          return {
            refs: l.refs.flatMap((id) => position.get(id) ?? []),
            parent: position.get(l.parentDocumentId) ?? null,
            exists: Boolean(f?.existing),
            needs,
          };
        }),
      ).map((unit) => unit.map((i) => planned[i]));
    };
    if (releases)
      for (const run of chartsLast(planned)) {
        const { local: l, facts: f } = run,
          parent = runs.get(l.parentDocumentId);
        run.releases = f?.absent && !f.existing ? releases : null;
        run.atOriginalFolder =
          l.parentDocumentId !== null
            ? f?.parent
              ? f.parent.folderId === l.originalFolderId
              : parent?.atOriginalFolder === true
            : f?.folder.folderSource === "original" ||
              Boolean(
                f?.releasedFolder &&
                releases.ofDocument.publications.get(l.sourceDocumentId)
                  ?.length,
              );
      }
    // Every round either settles or changes a mark for good, so it ends (DG-572).
    return untilHistorySettles(async () => {
      const history = releases
        ? await c.store.read(async (tx) => {
            await c.authenticate(tx, actor);
            return assignHistory(tx, planned, releases);
          })
        : null;
      if (history) {
        // What people and folders alone decide, before any text is checked.
        for (const run of chartsLast(planned)) {
          Object.assign(run, { valid: true, inspection: null, refused: null });
          decide(run, runs);
        }
        if (correctHistory(planned)) return undefined;
      }
      const units = unitsOf(history);
      for (const unit of units)
        await decideUnit(
          unit,
          runs,
          named,
          (run, context) => derive(actor, run, context),
          readable,
        );
      if (history && correctHistory(planned)) return undefined;
      return {
        units,
        runs,
        history,
        // Of the documents this run was not given.
        wanted: (history?.wanted ?? []).filter((id) => !runs.has(id)),
      };
    }, historyRounds(planned));
  }

  /**
   * DG-572 C3c: which of the backup's folder requests come back, from what the server holds now
   * and the versions this restore writes (`written`, version id to document id).
   */
  async function planRequests(tx, releases, written) {
    const { requests } = releases,
      folderIds = new Set(),
      revisionIds = new Set(),
      personIds = new Set();
    for (const r of requests.values()) {
      for (const id of [
        r.sourceFolderId,
        r.destinationFolderId,
        r.publicFolderId,
      ])
        folderIds.add(id);
      for (const id of [r.requesterId, r.decision?.actorId, r.stopped?.actorId])
        if (id) personIds.add(id);
      for (const i of r.items) revisionIds.add(i.sourceRevisionId);
    }
    const here = await folderRequestsHere(tx, {
      requestIds: [...requests.keys()],
      folderIds: [...folderIds],
      revisionIds: [...revisionIds],
      personIds: [...personIds],
      tenantId: c.settings.tenantId,
    });
    return planFolderRequests({
      requests,
      here,
      written,
    });
  }

  /** The versions the planned history writes, each with its document. */
  function writtenBy(history, runs) {
    const out = new Map();
    for (const [id, d] of history?.documents ?? []) {
      const run = runs.get(id);
      if (run && run.report.action !== "create") continue;
      for (const v of d.revisionIds) out.set(v, id);
    }
    return out;
  }

  /**
   * DG-572 C3c: after every document, the folder requests, each in its own transaction under the
   * restore mark: submitted on the day it was made, then decided as it was. Planned again from
   * what is here now; the database's checks refuse what changed since.
   */
  async function applyRequests({ actor, releases, requestId, receipt }) {
    const planned = await c.store.read(async (tx) => {
      await c.authenticate(tx, actor);
      return planRequests(tx, releases, new Map());
    });
    const out = {
      restored: 0,
      alreadyHere: planned.alreadyHere,
      leftOut: planned.leftOut,
      failed: 0,
    };
    for (const [index, r] of planned.restore.entries())
      try {
        await c.store.transaction(async (tx) => {
          await requireAdministrator(
            tx,
            actor,
            await c.authenticate(tx, actor),
          );
          const audit = commandAudit(
            actor,
            RESTORE_HISTORY_ACTION,
            `${requestId.slice(0, 100)}/request-${index}`,
          );
          await writeFolderRequest(tx, {
            record: r,
            tenantId: c.settings.tenantId,
            audit,
            details: { ...receipt, folderPublicationId: r.folderPublicationId },
          });
        });
        out.restored++;
      } catch (error) {
        if (PROPAGATED.has(error?.code)) throw error;
        out.failed++;
      }
    return out;
  }

  /**
   * DG-572 C6a: which of the backup's design default choices come back, from what the server
   * holds now and the documents this restore creates (`written`, id to `{kind, folderId}`). With
   * `lock`, the kinds' default locks are held to the end of the transaction.
   */
  async function planDefaults(tx, actor, choices, written, lock = false) {
    const here = await tx.designRecords.defaultsHere({
      tenantId: c.settings.tenantId,
      choiceIds: choices.map((x) => x.id),
      documentIds: [
        ...new Set(choices.map((x) => x.documentId).filter(Boolean)),
      ],
      folderIds: [
        ...new Set(
          choices
            .map((x) => written.get(x.documentId)?.folderId)
            .filter(Boolean),
        ),
      ],
      seedAction: DESIGN_DEFAULT_SEED_AUDIT_ACTION,
      lock,
    });
    const people = await peopleHere(tx, {
      personIds: [...new Set(choices.map((x) => x.actorId).filter(Boolean))],
      tenantId: c.settings.tenantId,
    });
    return planDesignDefaults({
      choices,
      here,
      written,
      people,
      operatorId: actor.id,
    });
  }
  /** What the report says of a plan of `planDefaults`. */
  const defaultsReport = (p) => ({
    restore: p.restore.length,
    alreadyHere: p.alreadyHere,
    leftOut: p.leftOut,
    actorsReplaced: p.actorsReplaced,
    madeCurrent: p.madeCurrent.map((m) => m.kind),
    keptCurrent: p.keptCurrent,
  });

  /**
   * DG-572 C6a: after every document, the design default choices, in one transaction under the
   * restore mark and the kinds' default locks: each under its own id and time, with its chooser or
   * the operator in their place, then a row now for a backup's current choice that a fresh
   * server's first default stands above. Planned again from what is here now.
   */
  async function applyDefaults({ actor, choices, requestId, receipt }) {
    try {
      return await c.store.transaction(async (tx) => {
        await requireAdministrator(tx, actor, await c.authenticate(tx, actor));
        const planned = await planDefaults(tx, actor, choices, new Map(), true);
        const said = defaultsReport(planned);
        if (planned.restore.length || planned.madeCurrent.length) {
          await writeDesignDefaults(tx, {
            planned,
            tenantId: c.settings.tenantId,
            audit: commandAudit(
              actor,
              RESTORE_HISTORY_ACTION,
              `${requestId.slice(0, 100)}/design-defaults`,
            ),
            details: { ...receipt, designDefaults: said },
          });
        }
        const { restore, ...rest } = said;
        return { restored: restore, ...rest, failed: false };
      });
    } catch (error) {
      if (PROPAGATED.has(error?.code)) throw error;
      return {
        failed: true,
        code: error instanceof StoreError ? error.code : "unavailable",
      };
    }
  }

  /**
   * DG-572 C7b: which of the backup's catalog changes come back, from what is here now. With
   * `lock`, the catalog's version row is held to the end of the transaction.
   */
  async function planHistory(tx, actor, changes, lock = false) {
    const here = await catalogHistoryHere(tx, {
      tenantId: c.settings.tenantId,
      ids: changes.map((x) => x.id),
      versions: changes.map((x) => x.version),
      lock,
    });
    const people = await peopleHere(tx, {
      personIds: [...new Set(changes.map((x) => x.actorId).filter(Boolean))],
      tenantId: c.settings.tenantId,
    });
    return planCatalogHistory({
      changes,
      here,
      people,
      operatorId: actor.id,
    });
  }
  /** What the report says of a plan of `planHistory`. */
  const historyReport = (p) => ({
    restore: p.restore.length,
    alreadyHere: p.alreadyHere,
    refused: p.refused,
    actorsReplaced: p.actorsReplaced,
  });

  /**
   * DG-572 C7b: after the design defaults and before the icons, the catalog's change history,
   * in one transaction, planned again from what is here now: a change whose version this server
   * used for something else is refused, never overwritten or renumbered. The icons that follow
   * are new changes, above every one that came back.
   */
  async function applyHistory({ actor, changes, read, requestId, receipt }) {
    try {
      return await c.store.transaction(async (tx) => {
        await requireAdministrator(tx, actor, await c.authenticate(tx, actor));
        const planned = await planHistory(tx, actor, changes, true);
        const said = historyReport(planned);
        if (planned.restore.length) {
          const decoder = new TextDecoder("utf-8", { fatal: true });
          const textOf = async (f) => {
            if (f === null) return null;
            try {
              return decoder.decode(await read(f));
            } catch (error) {
              if (error instanceof TypeError)
                throw new StoreError("backup-integrity-failed");
              throw error;
            }
          };
          const withTexts = [];
          for (const change of planned.restore)
            withTexts.push({
              ...change,
              oldText: await textOf(change.oldText),
              newText: await textOf(change.newText),
            });
          await writeCatalogHistory(tx, {
            restore: withTexts,
            raiseTo: planned.raiseTo,
            tenantId: c.settings.tenantId,
            audit: commandAudit(
              actor,
              RESTORE_HISTORY_ACTION,
              `${requestId.slice(0, 100)}/catalog-history`,
            ),
            details: { ...receipt, catalogHistory: said },
          });
        }
        const { restore, ...rest } = said;
        return { restored: restore, ...rest, failed: false };
      });
    } catch (error) {
      if (PROPAGATED.has(error?.code)) throw error;
      return {
        failed: true,
        code: error instanceof StoreError ? error.code : "unavailable",
      };
    }
  }

  /** DG-572 C7a: which of the backup's catalog icons come back, from what is here now. */
  async function planIcons(tx, images) {
    const catalog = await tx.hostedCatalog.read({
      tenantId: c.settings.tenantId,
    });
    return planCatalogImages({
      images,
      here: new Map((catalog?.images ?? []).map((i) => [i.name, i.revision])),
    });
  }
  /** What the report says of a plan of `planIcons`. */
  const iconsReport = (p) => ({
    restore: p.restore.length,
    alreadyHere: p.alreadyHere,
    refused: p.refused,
  });

  /**
   * DG-572 C7a: after the design defaults, the catalog icons, in one transaction, planned again
   * from what is here now: an icon of the same name and other bytes is refused, never replaced.
   */
  async function applyIcons({ actor, images, read, requestId, receipt }) {
    try {
      return await c.store.transaction(async (tx) => {
        await requireAdministrator(tx, actor, await c.authenticate(tx, actor));
        const planned = await planIcons(tx, images);
        const said = iconsReport(planned);
        if (planned.restore.length) {
          const withBytes = [];
          for (const image of planned.restore)
            withBytes.push({ ...image, bytes: await read(image.file) });
          await writeCatalogImages(tx, {
            restore: withBytes,
            tenantId: c.settings.tenantId,
            actorId: actor.id,
            audit: commandAudit(
              actor,
              RESTORE_HISTORY_ACTION,
              `${requestId.slice(0, 100)}/catalog-images`,
            ),
            details: { ...receipt, catalogImages: said },
          });
        }
        const { restore, ...rest } = said;
        return { restored: restore, ...rest, failed: false };
      });
    } catch (error) {
      if (PROPAGATED.has(error?.code)) throw error;
      return {
        failed: true,
        code: error instanceof StoreError ? error.code : "unavailable",
      };
    }
  }

  async function plan(args, keys) {
    closedInput(args ?? {}, keys);
    const { actor, backup, requestId } = args;
    const fallbackFolderId = args.fallbackFolderId ?? null;
    if (fallbackFolderId !== null) requireUuid(fallbackFolderId);
    commandAudit(actor ?? {}, RESTORE_CREATE_ACTION, requestId);
    const locals = validateBackup(backup, c.settings.tenantId);
    // Who asks is proved before any file of the backup is read.
    await c.store.read(async (tx) =>
      requireAdministrator(tx, actor, await c.authenticate(tx, actor)),
    );
    const restorable = locals.filter(
        (l) => l.ok && RESTORABLE_KINDS.includes(l.kind),
      ),
      backed = await readRestoreDetails(backup.details, restorable),
      releases =
        args.skipReviewHistory === true
          ? null
          : await readRestoreHistory({
              section: backed.section("reviewHistory"),
              readRecord: backed.readRecord,
              read: backed.read,
            });
    // A block that draws a diagram names that document as the text does.
    for (const l of restorable)
      l.refs = [
        ...new Set([
          ...l.refs,
          ...backed.of
            .get(l.sourceDocumentId)
            .blockTargets.map((t) => t.documentId)
            .filter((id) => id !== l.sourceDocumentId),
        ]),
      ];
    const facts = await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      await requireAdministrator(tx, actor, state);
      return gather(tx, state, actor, locals, fallbackFolderId, backed);
    });
    const planned = locals.map((local) => ({
      local,
      facts: facts.get(local.sourceDocumentId) ?? null,
      // The version a new document gets, known before it is written: others name it.
      newRevisionId: randomUUID(),
      backed,
      named: local.text ? namedDesign(local.kind, local.text) : null,
      designName: designNameOf(local.kind, local.text),
    }));
    for (const run of planned) run.revisionId = run.newRevisionId;
    const { units, runs, history, wanted } = await decideRuns(
      actor,
      planned,
      releases,
    );
    const items = planned.map((p) => p.report);
    const requests = releases?.requests.size
      ? await c.store.read(async (tx) => {
          await c.authenticate(tx, actor);
          return planRequests(tx, releases, writtenBy(history, runs));
        })
      : null;
    const defaults = backed.designDefaults.length
      ? await c.store.read(async (tx) => {
          await c.authenticate(tx, actor);
          const written = new Map();
          for (const run of runs.values())
            if (run.report.action === "create")
              written.set(run.local.sourceDocumentId, {
                kind: run.local.kind,
                folderId: run.report.folderId,
              });
          return planDefaults(tx, actor, backed.designDefaults, written);
        })
      : null;
    const catalogChanges = backed.catalogHistory.length
      ? await c.store.read(async (tx) => {
          await c.authenticate(tx, actor);
          return planHistory(tx, actor, backed.catalogHistory);
        })
      : null;
    const icons = backed.catalogImages.length
      ? await c.store.read(async (tx) => {
          await c.authenticate(tx, actor);
          return planIcons(tx, backed.catalogImages);
        })
      : null;
    const summary = {};
    for (const i of items) summary[i.action] = (summary[i.action] ?? 0) + 1;
    return {
      planned,
      units,
      runs,
      backed,
      releases,
      fallbackFolderId,
      report: {
        version: RESTORE_REPORT_VERSION,
        mode: "preview",
        tenantId: c.settings.tenantId,
        actorId: actor.id,
        manifestHash: backup.manifestHash,
        fallbackFolderId,
        scope: RESTORE_SCOPE,
        // Parts the backup does not have. Empty: its writer knew them and there were none.
        // Unknown: an older writer, so the backup cannot say whether there were any (C6c).
        backupEmpty: backed.empty.map((name) => RESTORE_DETAIL_PARTS[name]),
        backupUnknown: backed.unknown.map((name) => RESTORE_DETAIL_PARTS[name]),
        // Documents that are not restored here but that releases left out here were made with.
        ...(wanted.length ? { historyNeeds: wanted } : {}),
        ...(args.skipReviewHistory === true ? { historySkipped: true } : {}),
        planDigest: restorePlanDigest({
          tenantId: c.settings.tenantId,
          manifestHash: backup.manifestHash,
          fallbackFolderId,
          items,
        }),
        // Folder requests, decided again when applied: not part of the digest.
        ...(requests
          ? {
              folderRequests: {
                restore: requests.restore.length,
                alreadyHere: requests.alreadyHere,
                leftOut: requests.leftOut,
              },
            }
          : {}),
        // Design default choices, decided again when applied: not part of the digest.
        ...(defaults ? { designDefaults: defaultsReport(defaults) } : {}),
        // Catalog changes, decided again when applied: not part of the digest.
        ...(catalogChanges
          ? { catalogHistory: historyReport(catalogChanges) }
          : {}),
        // Catalog icons, decided again when applied: not part of the digest.
        ...(icons ? { catalogImages: iconsReport(icons) } : {}),
        summary,
        items,
      },
    };
  }

  /** Whether an item decided again is what was planned; an id the plan did not know may differ. */
  const same = (now, planned) =>
    [
      "action",
      "disposition",
      "targetDocumentId",
      "folderId",
      "folderSource",
      "ownerId",
      "authorId",
      "visibility",
      "expectedHeadRevisionId",
      "expectedVersion",
      "restoredFromRevisionId",
    ].every((k) => (now[k] ?? null) === (planned[k] ?? null)) &&
    JSON.stringify(now.details ?? null) ===
      JSON.stringify(planned.details ?? null) &&
    sameHistory(now.history, planned.history) &&
    (!planned.parentDocumentId ||
      planned.parentDocumentId === now.parentDocumentId);

  /**
   * One unit in its own transaction: lock the backed-up documents' ids, decide again on what is
   * stored now (anything changed since the plan fails the unit with `precondition-failed`),
   * recheck the derived pins, then write one revision and one audit row per item. Items whose
   * text names others of this run are checked again first, because those are stored by now or
   * are written with them.
   */
  async function applyUnit({
    actor,
    unit,
    runs,
    backed,
    releases,
    fallbackFolderId,
    audits,
  }) {
    const plannedReports = new Map(unit.map((r) => [r, r.report])),
      folders = new Map(),
      locals = unit.map((r) => r.local);
    let history = null;
    const refresh = async (tx, state) => {
      const facts = await gather(
        tx,
        state,
        actor,
        locals,
        fallbackFolderId,
        backed,
      );
      for (const run of unit)
        run.facts = facts.get(run.local.sourceDocumentId) ?? null;
      if (releases) history = await assignHistory(tx, unit, releases);
    };
    const unchanged = () => {
      for (const run of unit)
        if (!same(run.report, plannedReports.get(run)))
          throw new StoreError("precondition-failed");
    };
    // Only the items written together are offered: what came before is stored.
    const together = new Map(unit.map((r) => [r.local.sourceDocumentId, r]));
    const peers = (run) =>
      run.local.refs.flatMap((id) => together.get(id) ?? []);
    const readable = (tx, state) => (folderId, released) =>
      mayRead(tx, actor, state, folderId, released, folders);
    if (
      unit.some(
        (run) =>
          run.needs ||
          [...run.local.refs, run.local.parentDocumentId].some(
            (id) => id !== run.local.sourceDocumentId && runs.has(id),
          ),
      )
    ) {
      await c.store.read(async (tx) =>
        refresh(tx, await c.authenticate(tx, actor)),
      );
      await decideUnit(
        unit,
        together,
        peers,
        (run, context) => derive(actor, run, context),
        readableBy(actor),
      );
      unchanged();
    }
    return c.store.transaction(async (tx) => {
      const state = await c.authenticate(tx, actor);
      await requireAdministrator(tx, actor, state);
      for (const id of locals.map((l) => l.sourceDocumentId).sort())
        await tx.restores.lockSource(id);
      await refresh(tx, state);
      const ordered = chartsLast(unit);
      for (const run of ordered) decide(run, together);
      unchanged();
      // DG-593: whatever was planned, no chart gets a table here. Asked before the first write,
      // because a document with a history is not written through `createWithRevision`.
      for (const run of ordered)
        if (run.report.action === "create" && run.parent)
          requireOpenParent(run.parent.kind, run.local.kind);
      const own = new Set(
          unit
            .filter((r) => r.report.action === "create")
            .map((r) => r.local.sourceDocumentId),
        ),
        // A version that is only put back pins what it pinned, not what a check derived now.
        data = new Map(
          unit.map((r) => [
            r,
            keepsHead(r) ? { documentIds: [] } : sources.get(r.handle),
          ]),
        ),
        // The live document a new chart belongs to must stay as it is until the write ends.
        liveParents = new Set(
          ordered
            .filter(
              (r) =>
                r.report.action === "create" &&
                r.parent &&
                !together.has(r.local.parentDocumentId),
            )
            .map((r) => r.parent.documentId),
        ),
        locked = [
          ...new Set([
            ...[...data.values()].flatMap((d) => d.documentIds),
            ...liveParents,
          ]),
        ].filter((id) => !own.has(id));
      if (locked.length) await lockSourceDocuments(c, tx, locked, actor, state);
      for (const run of unit) {
        if (keepsHead(run)) continue;
        const checked = fresh(state);
        sources.restoring(
          checked,
          await contextOf(run, peers(run), readable(tx, state)),
        );
        await sources.recheck(tx, {
          actor,
          state: checked,
          prepared: run.handle,
        });
        // Text that does not check is stored in a private draft only.
        if (!run.inspection.valid && run.report.visibility === "shared")
          throw new StoreError("precondition-failed");
      }
      for (const id of liveParents)
        if (
          (await tx.documents.ownedChartIds(id)).length +
            (await tx.documents.ownedTables(id)).length +
            ordered.filter((r) => r.parent?.documentId === id).length >
          MAX_OWNED_CHARTS
        )
          throw new StoreError("capacity-exceeded");
      // Ids the plan left open: a document in the Trash keeps its own, so this one gets another.
      const ids = new Map(
        unit.map((r) => [r, r.report.targetDocumentId ?? randomUUID()]),
      );
      const results = new Map(),
        io = { byteStore, read: backed.read },
        at = new Date(state.now).toISOString();
      const parentIdOf = (run) => {
        if (!run.parent) return null;
        const parent = together.get(run.local.parentDocumentId);
        return parent ? ids.get(parent) : run.parent.documentId;
      };
      const rowOf = (run) => ({
        id: ids.get(run),
        folderId: run.report.folderId,
        ownerId: run.report.ownerId,
        title: run.local.title,
        kind: run.local.kind,
        visibility: run.report.visibility,
        catalogSource: run.local.catalogSource,
        parentDocumentId: parentIdOf(run),
        // Its place among the tables it belongs with; an older backup has none (last).
        position: run.local.position,
        // The date its backup recorded; a backup of an older release has none (now).
        createdAt: run.local.createdAt,
      });
      const writer = historyWriter({
        tx,
        io,
        at,
        actor,
        ordered,
        history,
        releases,
        backed,
        rowOf,
        audit: audits.get(ordered[0]),
      });
      const write = async (position) => {
        const run = ordered[position],
          { local: l, report } = run,
          d = data.get(run);
        const revision = {
          sourceBytes: exactSource(l.text),
          actorId: actor.id,
          schemaVersion: run.inspection.schemaVersion,
          rendererVersion: CONTENT_RENDERER,
          summary: RESTORE_SUMMARY,
          kind: "restore",
          restoredFromRevisionId: report.restoredFromRevisionId ?? null,
          valid: run.inspection.valid,
          diagnostics: run.inspection.diagnostics,
          dependencies: d.dependencies,
          overrideBases: d.overrideBases ?? [],
          manifest: d.manifest?.version === 2 ? d.manifest : undefined,
          // Filled before they are linked, once the pictures are stored (`before`).
          assetIds: [],
          // DG-590: an operator restores a form as it was, with the table it named.
          ...formTableIn(l.kind, l.text),
        };
        const { requestId, details } = audits.get(run);
        const create = report.action === "create",
          what = {
            plan: run.facts.details,
            details: backed.of.get(l.sourceDocumentId),
            kind: l.kind,
            documentId: create ? ids.get(run) : report.targetDocumentId,
            create,
            history: Boolean(run.history?.revisionIds.length),
            keepsId: create && report.targetDocumentId !== null,
            // As the version itself: its author's on a new document, the operator's otherwise.
            actorId: create ? report.authorId : actor.id,
            at,
          };
        // The document and version rows exist; what the version links and pins does not yet.
        const before = async () => {
          if (l.kind === "theme") {
            await storeThemeArtwork(tx, io, {
              tenantId: c.settings.tenantId,
              hashes: what.details.artwork,
              artwork: backed.artwork,
              actorId: what.actorId,
              requestId,
            });
            await storeThemeFonts(tx, io, {
              tenantId: c.settings.tenantId,
              hashes: what.details.fonts,
              fonts: backed.fonts,
              actorId: what.actorId,
              requestId,
            });
          }
          const written = await writeBeforeVersion(tx, io, what);
          what.refused = written.refused;
          what.assetIds = written.assetIds;
          if (run.image && !keepsHead(run))
            what.assetIds.push(await storeImageAsset(tx, io, run.image));
          revision.assetIds.push(...what.assetIds);
        };
        const after = async (written) => {
          await writeAfterVersion(tx, io, {
            ...what,
            revisionId: written.headRevisionId,
          });
          await writer?.settleBlocks(written.id);
          return what.refused.size
            ? { picturesRefused: what.refused.size }
            : {};
        };
        if (!create) {
          const written = await tx.documents.append({
            documentId: report.targetDocumentId,
            expectedHeadRevisionId: report.expectedHeadRevisionId,
            expectedVersion: report.expectedVersion,
            revision: {
              ...revision,
              dependencies: async () => {
                await before();
                return revision.dependencies;
              },
            },
            audit: {
              ...commandAudit(actor, RESTORE_APPEND_ACTION, requestId),
              details,
            },
          });
          await rowsFollowText(tx, {
            applyTableDefinition: config.applyTableDefinition,
            kind: l.kind,
            actor,
            documentId: written.id,
            beforeRevisionId: report.expectedHeadRevisionId,
            yaml: l.text,
          });
          results.set(run, {
            result: "appended",
            documentId: written.id,
            revisionId: written.headRevisionId,
            ...(await after(written)),
          });
          return;
        }
        const audit = {
          ...commandAudit(actor, RESTORE_CREATE_ACTION, requestId),
          details,
        };
        // Documents that name each other: the next one's first version is stored before the
        // pins to it are written.
        const beforePins = async () => {
          await before();
          if (position + 1 < ordered.length) await write(position + 1);
        };
        // The document's author, from the verified backup; the audit row names the operator.
        const first = {
          ...revision,
          id: run.revisionId,
          actorId: report.authorId,
          restoredFromRevisionId: null,
          dependencies: async () => {
            await beforePins();
            return revision.dependencies;
          },
        };
        let written;
        if (!writer)
          written = await tx.documents.createWithRevision({
            ...rowOf(run),
            revision: first,
            audit,
          });
        else if (keepsHead(run)) {
          await beforePins();
          written = await tx.documents.keepRestoredHead({
            documentId: ids.get(run),
            audit,
          });
        } else
          written = await tx.documents.addRestoredHead({
            documentId: ids.get(run),
            revision: {
              ...first,
              ...(run.history && {
                reviewTargetId: run.history.head.targetId,
                reviewBasePublicationId: run.history.head.basePublicationId,
              }),
            },
            parentRevisionId: run.history?.revisionIds.at(-1) ?? null,
            audit,
          });
        results.set(run, {
          result: "created",
          documentId: written.id,
          revisionId: written.headRevisionId,
          ...(await after(written)),
        });
      };
      await writer?.before();
      await write(0);
      await writer?.after();
      // DG-572 C6b: what the conversion of older charts wrote comes back with its versions.
      const conversionsLeftOut = await writeConversions(tx, {
        tenantId: c.settings.tenantId,
        documents: ordered.map((run) => {
          const { local: l, report } = run,
            d = backed.of.get(l.sourceDocumentId);
          return {
            documentId: results.get(run).documentId,
            kind: l.kind,
            create: report.action === "create",
            keepsId:
              report.action === "create" && report.targetDocumentId !== null,
            backedHeadRevisionId: l.sourceRevisionId,
            writtenHeadRevisionId: results.get(run).revisionId,
            keptHead: keepsHead(run),
            versions: (writer ? (run.history?.revisionIds ?? []) : []).map(
              (revisionId) => ({
                revisionId,
                converted: releases.revisions.get(revisionId).converted,
              }),
            ),
            headConversion: d.headConversion ?? null,
            convertedFrom: d.convertedFrom ?? null,
          };
        }),
      });
      for (const run of ordered) {
        const n = conversionsLeftOut.get(results.get(run).documentId);
        if (n) results.get(run).conversionsLeftOut = n;
      }
      if (writer?.picturesRefused()) {
        const first = results.get(ordered[0]);
        first.picturesRefused =
          (first.picturesRefused ?? 0) + writer.picturesRefused();
      }
      return results;
    });
  }

  /** The writer of the history a unit brings, or null when none of its documents has any. */
  function historyWriter({
    tx,
    io,
    at,
    actor,
    ordered,
    history,
    releases,
    backed,
    rowOf,
    audit: { requestId, details },
  }) {
    const bringsAny =
      history &&
      (history.steps.length > 0 ||
        history.standIns.length > 0 ||
        [...history.documents.values()].some((d) => d.publishedAs !== null));
    if (!bringsAny) return null;
    const documents = new Map();
    for (const run of ordered) {
      if (run.report.action !== "create") continue;
      const { blocks, copiedFrom, publishedAs, ...parts } = backed.of.get(
        run.local.sourceDocumentId,
      );
      const row = rowOf(run);
      documents.set(row.id, {
        row: { ...row, headRevisionId: run.revisionId },
        authorId: run.report.authorId,
        blocks,
        copiedFrom,
        publishedAs,
        memberOfPackage: parts.memberOfPackage,
        packageDraftMembers: parts.packageDraftMembers,
      });
    }
    const writer = restoreHistoryWriter(tx, io, {
      history: releases,
      plan: history,
      documents,
      artwork: backed.artwork,
      fonts: backed.fonts,
      tenantId: c.settings.tenantId,
      actorId: actor.id,
      at,
      audit: (action) => commandAudit(actor, action, requestId),
    });
    const count = (kind) => history.steps.filter((s) => s.kind === kind).length;
    return {
      ...writer,
      before: () =>
        writer.before({
          resourceId: [...documents.keys()][0],
          details: {
            receiptVersion: RESTORE_RECEIPT_VERSION,
            manifestHash: details.manifestHash,
            planDigest: details.planDigest,
            documents: documents.size,
            versions: count("version"),
            publications: count("publication"),
            proposals: count("proposal"),
          },
        }),
    };
  }

  const KEYS = [
    "actor",
    "backup",
    "fallbackFolderId",
    "requestId",
    "skipReviewHistory",
  ];
  return {
    /** Dry run: proves the administrator, checks every item and plans. Writes nothing. */
    async preview(args) {
      return (await plan(args, KEYS)).report;
    },
    /**
     * DG-572: records one restore test and how it ended, as an audit row of
     * the tenant (nothing else is written). `documents` is a preview of a git
     * backup commit that this CLI ran; `database` is a test restore of the
     * database into a separate server, which the operator did and reports.
     * The daily restore test line reads the newest of each kind
     * (restore-test-status.mjs). Administrators only, as every restore.
     */
    async recordTest(args) {
      closedInput(args ?? {}, ["actor", "requestId", "test"]);
      const { actor, requestId, test } = args;
      const details = testDetails(test);
      const audit = commandAudit(actor ?? {}, RESTORE_TEST_ACTION, requestId);
      await c.store.transaction(async (tx) => {
        await requireAdministrator(tx, actor, await c.authenticate(tx, actor));
        await tx.audit.append({
          ...audit,
          resourceId: c.settings.tenantId,
          details,
        });
      });
      return details;
    },
    /** Re-plans and refuses unless the plan digest equals the reviewed preview's. */
    async apply(args) {
      const { expectedPlanDigest, ...rest } = args ?? {};
      if (
        typeof expectedPlanDigest !== "string" ||
        !SHA256.test(expectedPlanDigest)
      )
        throw new StoreError("invalid-input");
      const {
        planned,
        units,
        runs,
        backed,
        releases,
        fallbackFolderId,
        report,
      } = await plan(rest, KEYS);
      if (expectedPlanDigest !== report.planDigest)
        throw new StoreError("precondition-failed");
      const outcomes = new Map(),
        audits = new Map(
          planned.map((run, index) => [
            run,
            {
              requestId: `${rest.requestId.slice(0, 100)}/${index}`,
              details: {
                receiptVersion: RESTORE_RECEIPT_VERSION,
                sourceDocumentId: run.local.sourceDocumentId,
                sourceRevisionId: run.local.sourceRevisionId,
                contentHash: run.local.contentHash,
                path: run.local.path,
                manifestHash: report.manifestHash,
                planDigest: report.planDigest,
                disposition: run.report.disposition ?? "append",
              },
            },
          ]),
        );
      for (const unit of units) {
        // A rejected member of a unit is left out; the others were decided without it.
        const writing = unit.filter((run) =>
          ["create", "append"].includes(run.report.action),
        );
        if (!writing.length) continue;
        try {
          const results = await applyUnit({
            actor: rest.actor,
            unit: writing,
            runs,
            backed,
            releases,
            fallbackFolderId,
            audits,
          });
          for (const [run, outcome] of results) outcomes.set(run, outcome);
        } catch (error) {
          // Losing the session or the administrator role stops the run; other failures
          // are per unit, and a rerun of the same backup skips what was written.
          if (PROPAGATED.has(error?.code)) throw error;
          for (const run of writing)
            outcomes.set(run, {
              result: "failed",
              code: error instanceof StoreError ? error.code : "unavailable",
            });
        }
      }
      const results = planned.map((run, index) => ({
        ...report.items[index],
        ...(outcomes.get(run) ?? { result: "not-applied" }),
      }));
      const summary = {};
      for (const i of results) summary[i.result] = (summary[i.result] ?? 0) + 1;
      const folderRequests = report.folderRequests
        ? await applyRequests({
            actor: rest.actor,
            releases,
            requestId: rest.requestId,
            receipt: {
              receiptVersion: RESTORE_RECEIPT_VERSION,
              manifestHash: report.manifestHash,
              planDigest: report.planDigest,
            },
          })
        : null;
      const designDefaults = report.designDefaults
        ? await applyDefaults({
            actor: rest.actor,
            choices: backed.designDefaults,
            requestId: rest.requestId,
            receipt: {
              receiptVersion: RESTORE_RECEIPT_VERSION,
              manifestHash: report.manifestHash,
              planDigest: report.planDigest,
            },
          })
        : null;
      const catalogHistory = report.catalogHistory
        ? await applyHistory({
            actor: rest.actor,
            changes: backed.catalogHistory,
            read: backed.read,
            requestId: rest.requestId,
            receipt: {
              receiptVersion: RESTORE_RECEIPT_VERSION,
              manifestHash: report.manifestHash,
              planDigest: report.planDigest,
            },
          })
        : null;
      const catalogImages = report.catalogImages
        ? await applyIcons({
            actor: rest.actor,
            images: backed.catalogImages,
            read: backed.read,
            requestId: rest.requestId,
            receipt: {
              receiptVersion: RESTORE_RECEIPT_VERSION,
              manifestHash: report.manifestHash,
              planDigest: report.planDigest,
            },
          })
        : null;
      return {
        ...report,
        mode: "apply",
        results: summary,
        ...(folderRequests ? { folderRequests } : {}),
        ...(designDefaults ? { designDefaults } : {}),
        ...(catalogHistory ? { catalogHistory } : {}),
        ...(catalogImages ? { catalogImages } : {}),
        items: results,
      };
    },
  };
}
