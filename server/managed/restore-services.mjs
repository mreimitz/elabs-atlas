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
import {
  createSourceSelection,
  CONTENT_RENDERER,
  exactSource,
  INFRASTRUCTURE,
} from "./source-selection.mjs";
// Also registers the content revision hooks (search text, block pins, comment anchors, locks).
import { lockSourceDocuments } from "./content-services.mjs";
import { canonicalMetadata } from "./content-compatibility.mjs";
import { assetKind, MAX_ASSET_SOURCE_BYTES } from "./asset-kinds.mjs";
import { kindsPlaceable } from "./catalog-documents.mjs";
import { profilesPlaceable } from "./profile-placement.mjs";
import {
  imageLinkDiagnostics,
  inspectImageDescriptor,
} from "./image-descriptor.mjs";
import { themeArtworkDiagnostics } from "./theme-artwork-services.mjs";
import { MAX_OWNED_CHARTS, OWNED_KIND } from "./owned-charts.mjs";
import { referencedIds, restoreUnits } from "./restore-order.mjs";
import { RESTORABLE_KINDS } from "./content-coverage.mjs";
import { createByteStore } from "./byte-store.mjs";
import {
  peopleOfDetails,
  planRestoreDetails,
  readRestoreDetails,
  RESTORE_DETAIL_PARTS,
  storedDetails,
  storeImageAsset,
  storeThemeArtwork,
  writeAfterVersion,
  writeBeforeVersion,
} from "./restore-details.mjs";
import {
  RESTORE_APPEND_ACTION,
  RESTORE_CREATE_ACTION,
} from "./repositories/restores.mjs";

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
 * Content is checked as a save checks it: shared text that does not check
 * becomes its owner's private draft, an append of such text onto a shared
 * document is refused and reported, and a private draft comes back as that
 * person's draft whether or not it checks. Which kinds come back, and why one
 * does not, is the register in `content-coverage.mjs`. A catalog entry comes
 * back as a document of its folder; it claims no slot of the Catalog. Its
 * pictures, blocks, tags, comments, Media and theme artwork come back with it
 * (`restore-details.mjs`). Publications, proposals and grants are not restored.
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
  notRestored: ["publications", "proposals", "grants"],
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
  const chosen = new Set(out),
    parents = new Set(out.map((item) => item.documentId));
  for (const item of manifest.items)
    if (
      !chosen.has(item) &&
      isUuid(item?.parentDocumentId) &&
      parents.has(item.parentDocumentId)
    )
      out.push(item);
  return out;
}

/**
 * Where a new document goes: its original folder while that exists, is
 * outside the Trash and outside the curated areas; else the operator's
 * fallback folder under the same rules, which must not be another person's
 * Personal area. An item of a Personal area (`areaOwnerId`, that person) goes
 * only into that area: its original folder while that still lies there, else
 * the top of the area (`personalRootId`), never the fallback folder. Pure.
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
  return {
    action: "create",
    disposition:
      valid || originalVisibility === "private"
        ? "original-visibility"
        : "private-draft",
  };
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
      (entry.kind === OWNED_KIND &&
        isUuid(entry.parentDocumentId) &&
        entry.parentDocumentId !== entry.documentId)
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
    typeof closedInput(backup.details, ["sections", "read"]).read !== "function"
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
  async function gather(tx, state, locals, fallbackFolderId, backed) {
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
        named,
        parent: parent ? await standing(parent) : null,
      };
      if (!existing && !l.parentDocumentId) {
        const rootId =
          l.areaOwnerId === null ? null : await personalRootId(l.areaOwnerId);
        facts.folder = chooseRestoreFolder({
          ownerId: l.ownerId,
          areaOwnerId: l.areaOwnerId,
          originalFolderId: l.originalFolderId,
          original: await place(l.originalFolderId),
          personalRootId: rootId,
          personalRoot: await place(rootId),
          fallbackFolderId,
          fallback: await place(fallbackFolderId),
        });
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
      facts.details = planRestoreDetails({
        local: l,
        details,
        commentPictures: backed.commentPictures,
        stored,
        known,
        create: !facts.existing,
        ownVersion: facts.existing?.sourceRevisionPresent === true,
      });
    }
    return out;
  }

  /** The report row (and digest input) of one item from its decision and facts. */
  function reportItem(l, facts, decision, inspection, parent) {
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
    return r;
  }

  /** Whether the actor may work in `folderId`, so also read what others share there unpublished. */
  async function mayAuthor(tx, actor, state, folderId, memo) {
    if (!memo.has(folderId))
      memo.set(
        folderId,
        await sources
          .load(
            tx,
            actor,
            fresh(state),
            "document.create",
            { kind: "folder", id: folderId },
            { contentValidated: true },
          )
          .then(
            () => true,
            (error) => {
              refusal(error);
              return false;
            },
          ),
      );
    return memo.get(folderId);
  }

  /** The document a run item becomes, as its own charts and what names it see it. */
  const becomes = (run) => ({
    documentId: run.report.targetDocumentId ?? null,
    parentDocumentId: run.report.parentDocumentId ?? null,
    folderId: run.report.folderId,
    ownerId: run.report.ownerId,
    authorId: run.report.authorId,
    visibility: run.report.visibility,
    personalOwnerId: run.parent
      ? run.parent.personalOwnerId
      : (run.facts.folder.personalOwnerId ?? null),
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
        (t.visibility === "shared" && (await readable(t.folderId)))
      )
        planned.set(id, offered(peer, t));
    }
    return { self, trusted, planned };
  }
  /** A chart comes after the document it belongs to. */
  const chartsLast = (unit) => [
    ...unit.filter((r) => r.local.parentDocumentId === null),
    ...unit.filter((r) => r.local.parentDocumentId !== null),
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
      run.refused =
        error.code === "image-file-missing"
          ? error.code
          : `content-${error.code}`;
      return;
    }
    const data = sources.get(run.handle);
    run.inputs = data.inputs;
    run.inspection = {
      valid: data.valid === true,
      diagnostics: data.diagnostics,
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
      decision = planRestoreItem({
        kind: l.kind,
        contentHash: l.contentHash,
        originalVisibility: l.originalVisibility,
        areaOwnerId: l.areaOwnerId,
        authorId: l.authorId,
        ...known,
        parent: run.parent,
        valid: run.valid,
      });
    }
    run.report = reportItem(l, facts, decision, run.inspection, run.parent);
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
          const key = JSON.stringify([
            context.self,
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
          if (sticky) run.valid &&= run.inspection?.valid === true;
          decideAll();
        }
        if (!changed) return true;
      }
      return false;
    };
    await settle(false);
    for (const run of open) run.valid = run.inspection?.valid === true;
    decideAll();
    if (await settle(true)) return;
    // Never seen; it must not stop the items outside this unit.
    for (const run of open) run.refused ??= "content-unsettled";
    decideAll();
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
      backed = await readRestoreDetails(backup.details, restorable);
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
      return gather(tx, state, locals, fallbackFolderId, backed);
    });
    const folders = new Map();
    const readable = (folderId) =>
      folders.has(folderId)
        ? folders.get(folderId)
        : c.store.read(async (tx) =>
            mayAuthor(
              tx,
              actor,
              await c.authenticate(tx, actor),
              folderId,
              folders,
            ),
          );
    const planned = locals.map((local) => ({
      local,
      facts: facts.get(local.sourceDocumentId) ?? null,
      // The version a new document gets, known before it is written: others name it.
      revisionId: randomUUID(),
      backed,
    }));
    const runs = new Map(planned.map((r) => [r.local.sourceDocumentId, r])),
      position = new Map(planned.map((r, i) => [r.local.sourceDocumentId, i]));
    const units = restoreUnits(
      planned.map(({ local: l, facts: f }) => ({
        refs: l.refs.flatMap((id) => position.get(id) ?? []),
        parent: position.get(l.parentDocumentId) ?? null,
        exists: Boolean(f?.existing),
      })),
    ).map((unit) => unit.map((i) => planned[i]));
    const named = (run) => run.local.refs.flatMap((id) => runs.get(id) ?? []);
    for (const unit of units)
      await decideUnit(
        unit,
        runs,
        named,
        (run, context) => derive(actor, run, context),
        readable,
      );
    const items = planned.map((p) => p.report);
    const summary = {};
    for (const i of items) summary[i.action] = (summary[i.action] ?? 0) + 1;
    return {
      planned,
      units,
      runs,
      backed,
      fallbackFolderId,
      report: {
        version: RESTORE_REPORT_VERSION,
        mode: "preview",
        tenantId: c.settings.tenantId,
        actorId: actor.id,
        manifestHash: backup.manifestHash,
        fallbackFolderId,
        scope: RESTORE_SCOPE,
        // Parts the backup does not have: it is an older one, or there were none.
        backupLacks: backed.lacks.map((name) => RESTORE_DETAIL_PARTS[name]),
        planDigest: restorePlanDigest({
          tenantId: c.settings.tenantId,
          manifestHash: backup.manifestHash,
          fallbackFolderId,
          items,
        }),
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
    fallbackFolderId,
    audits,
  }) {
    const plannedReports = new Map(unit.map((r) => [r, r.report])),
      folders = new Map(),
      locals = unit.map((r) => r.local);
    const refresh = async (tx, state) => {
      const facts = await gather(tx, state, locals, fallbackFolderId, backed);
      for (const run of unit)
        run.facts = facts.get(run.local.sourceDocumentId) ?? null;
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
    const readable = (tx, state) => (folderId) =>
      mayAuthor(tx, actor, state, folderId, folders);
    if (
      unit.some((run) =>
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
        (folderId) =>
          c.store.read(async (tx) =>
            mayAuthor(
              tx,
              actor,
              await c.authenticate(tx, actor),
              folderId,
              folders,
            ),
          ),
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
      const own = new Set(
          unit
            .filter((r) => r.report.action === "create")
            .map((r) => r.local.sourceDocumentId),
        ),
        data = new Map(unit.map((r) => [r, sources.get(r.handle)])),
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
        if (data.get(run).valid !== true && run.report.visibility === "shared")
          throw new StoreError("precondition-failed");
      }
      for (const id of liveParents)
        if (
          (await tx.documents.ownedChartIds(id)).length +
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
          valid: d.valid === true,
          diagnostics: d.diagnostics,
          dependencies: d.dependencies,
          overrideBases: d.overrideBases ?? [],
          manifest: d.manifest.version === 2 ? d.manifest : undefined,
          // Filled before they are linked, once the pictures are stored (`before`).
          assetIds: [],
        };
        const { requestId, details } = audits.get(run);
        const create = report.action === "create",
          what = {
            plan: run.facts.details,
            details: backed.of.get(l.sourceDocumentId),
            kind: l.kind,
            documentId: create ? ids.get(run) : report.targetDocumentId,
            create,
            keepsId: create && report.targetDocumentId !== null,
            // As the version itself: its author's on a new document, the operator's otherwise.
            actorId: create ? report.authorId : actor.id,
            at,
          };
        // The document and version rows exist; what the version links and pins does not yet.
        const before = async () => {
          if (l.kind === "theme")
            await storeThemeArtwork(tx, io, {
              tenantId: c.settings.tenantId,
              hashes: what.details.artwork,
              artwork: backed.artwork,
              actorId: what.actorId,
              requestId,
            });
          const written = await writeBeforeVersion(tx, io, what);
          what.refused = written.refused;
          what.assetIds = written.assetIds;
          if (run.image)
            what.assetIds.push(await storeImageAsset(tx, io, run.image));
          revision.assetIds.push(...what.assetIds);
        };
        const after = async (written) => {
          await writeAfterVersion(tx, io, {
            ...what,
            revisionId: written.headRevisionId,
          });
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
          results.set(run, {
            result: "appended",
            documentId: written.id,
            revisionId: written.headRevisionId,
            ...(await after(written)),
          });
          return;
        }
        const parent = run.parent && together.get(l.parentDocumentId);
        const written = await tx.documents.createWithRevision({
          id: ids.get(run),
          folderId: report.folderId,
          ownerId: report.ownerId,
          title: l.title,
          kind: l.kind,
          visibility: report.visibility,
          catalogSource: l.catalogSource,
          parentDocumentId: run.parent
            ? parent
              ? ids.get(parent)
              : run.parent.documentId
            : null,
          // The document's author, from the verified backup; the audit row names the operator.
          revision: {
            ...revision,
            id: run.revisionId,
            actorId: report.authorId,
            restoredFromRevisionId: null,
            // Documents that name each other: the next one's first version is stored before
            // the pins to it are written.
            dependencies: async () => {
              await before();
              if (position + 1 < ordered.length) await write(position + 1);
              return revision.dependencies;
            },
          },
          audit: {
            ...commandAudit(actor, RESTORE_CREATE_ACTION, requestId),
            details,
          },
        });
        results.set(run, {
          result: "created",
          documentId: written.id,
          revisionId: written.headRevisionId,
          ...(await after(written)),
        });
      };
      await write(0);
      return results;
    });
  }

  const KEYS = ["actor", "backup", "fallbackFolderId", "requestId"];
  return {
    /** Dry run: proves the administrator, checks every item and plans. Writes nothing. */
    async preview(args) {
      return (await plan(args, KEYS)).report;
    },
    /** Re-plans and refuses unless the plan digest equals the reviewed preview's. */
    async apply(args) {
      const { expectedPlanDigest, ...rest } = args ?? {};
      if (
        typeof expectedPlanDigest !== "string" ||
        !SHA256.test(expectedPlanDigest)
      )
        throw new StoreError("invalid-input");
      const { planned, units, runs, backed, fallbackFolderId, report } =
        await plan(rest, KEYS);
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
      return { ...report, mode: "apply", results: summary, items: results };
    },
  };
}
