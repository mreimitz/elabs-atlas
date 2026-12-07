import { randomUUID } from "node:crypto";
import { StoreError } from "./store-errors.mjs";
import { requireUuid, closedInput, FACTS_LIMITS } from "./facts.mjs";
import {
  createServiceContext,
  commandAudit,
  validateRequest,
} from "./service-context.mjs";
import { evaluatePolicy } from "./policy.mjs";
import { sessionAccess } from "./identity.mjs";
import { validateManagedModel } from "./projections.mjs";
import * as tags from "./preconditions.mjs";
import {
  DEFAULT_MAX_IMAGE_BYTES,
  validateImageUpload,
} from "./asset-validation.mjs";
import { newObjectKey } from "./byte-store.mjs";
import { STAGED_IMAGE_TTL_MS, repeatedPicture } from "./asset-services.mjs";
import { assetKind } from "./asset-kinds.mjs";
import { MEDIA_LIMITS } from "./repositories/document-media.mjs";
import { boundedMetadata } from "./source-selection.mjs";

/**
 * The audit actions of the Media services, one row per write. The upload
 * keeps `uploadAsset`'s action (`asset.write`, the document as resource), so
 * every stored picture is audited alike; the other writes name the folder or
 * picture row as resource and carry the document in `details`.
 */
export const MEDIA_AUDIT_ACTIONS = Object.freeze({
  upload: "asset.write",
  createFolder: "media.folder.create",
  updateFolder: "media.folder.update",
  deleteFolder: "media.folder.delete",
  updateItem: "media.item.update",
  deleteItem: "media.item.delete",
});

const full = (limit) => {
  const error = new StoreError("media-full");
  error.limit = limit;
  return error;
};
const moveInvalid = (reason) => {
  const error = new StoreError("media-move-invalid");
  error.reason = reason;
  return error;
};
const notFound = () => new StoreError("not-found");

/** Lower bounds a test may set (`mediaLimits`); never above the published ones. */
function mediaBounds(given = {}) {
  closedInput(given, ["maxItems", "maxFolders", "maxDepth"]);
  return Object.fromEntries(
    Object.entries(MEDIA_LIMITS).map(([key, max]) => {
      const value = given[key] ?? max;
      if (!Number.isSafeInteger(value) || value < 1 || value > max)
        throw new Error(`mediaLimits.${key} must be 1..${max}.`);
      return [key, value];
    }),
  );
}

/**
 * Nesting of a Media tree held in memory (at most `maxFolders` rows): the
 * depth of a folder (a top-level folder is 1, the top level itself 0) and
 * the height of the subtree a folder roots (1 for a folder without
 * sub-folders). A tree that does not end within its own size is a
 * concurrent-change failure, never a loop.
 */
function tree(folders) {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const children = new Map();
  for (const f of folders)
    children.set(f.parentId, [...(children.get(f.parentId) ?? []), f.id]);
  const ancestors = (id) => {
    const out = [];
    for (let at = id; at !== null; at = byId.get(at)?.parentId ?? null) {
      if (!byId.has(at) || out.length > folders.length)
        throw new StoreError("conflict");
      out.push(at);
    }
    return out;
  };
  const height = (id, seen = 0) => {
    if (seen > folders.length) throw new StoreError("conflict");
    return (
      1 +
      Math.max(0, ...(children.get(id) ?? []).map((c) => height(c, seen + 1)))
    );
  };
  return { byId, ancestors, depth: (id) => ancestors(id).length, height };
}

/**
 * The folders on the path to `items`: each item's folder and its ancestors,
 * in `folders`' order. A folder missing from `folders` (a change committed
 * between the two reads) ends that path instead of failing the listing;
 * every walk stops after `folders.length` steps.
 */
function onPath(folders, items) {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const shown = new Set();
  for (const { folderId } of items)
    for (
      let at = folderId, steps = 0;
      at !== null && byId.has(at) && !shown.has(at) && steps <= folders.length;
      at = byId.get(at).parentId, steps++
    )
      shown.add(at);
  return folders.filter((f) => shown.has(f.id));
}

/**
 * DG-157: the Media of a document whose kind owns pictures (asset-kinds.mjs
 * `ownedMedia`: a Markdown document and, DG-536, a whiteboard; RS-13; contract
 * operations listMedia,
 * uploadMedia, createMediaFolder, updateMediaFolder, deleteMediaFolder,
 * updateMediaItem, deleteMediaItem), behind `routes/media.mjs`'s
 * `mediaAdapter`. Every call decides policy in its own transaction. Listing
 * asks `document.write` first (owner decision 2026-10-17): a writer reads the
 * whole Media under `document.read` on the head; anyone else only the pictures
 * the current publication's revision links and the folders on their path,
 * under `document.read` on that revision directly (no publication, one
 * approved from a copy, or someone who reads only a publication: 404). The
 * upload decides `asset.write`, every other write `document.write`. A refusal, an unknown or trashed document, and a folder
 * or picture of another document are all `not-found`; a document whose kind
 * owns no pictures is `invalid-input` once the caller is authorized.
 *
 * Each write holds the document row FOR SHARE (so a save, which locks it
 * FOR UPDATE, excludes it and the head it reads stays the head), then the
 * document's Media lock for its Media step (so caps, names and moves are
 * decided on a tree nobody else changes), writes one audit row under the
 * server's `requestId`, and commits once. Picture bytes are stored as
 * `uploadAsset` stores them: an asset_objects row, its bytes in the byte
 * store and an asset_uploads staging row for the head read in the
 * transaction. Deleting a picture removes only its Media row; older
 * revisions keep it through revision_assets.
 *
 * DG-536: an upload to a whiteboard is safe to repeat. The board's Media
 * never holds the same bytes twice: an upload whose bytes it already holds
 * answers that picture, with the name and folder it has, and stores, files
 * and audits nothing (`repeated: true`). A document keeps its rule (each
 * upload files another picture).
 *
 * `mediaLimits` lowers the item, folder or depth bound (tests only).
 */
export function createMediaServices(config) {
  const {
    byteStore,
    mediaLimits,
    preconditions: given,
    ...serviceConfig
  } = config ?? {};
  if (
    typeof byteStore?.put !== "function" ||
    typeof byteStore?.get !== "function"
  )
    throw new Error("Media services need a byte store.");
  const c = createServiceContext(serviceConfig);
  const preconditions = given ?? tags;
  const tenantId = c.settings.tenantId;
  const limits = Object.freeze({
    // The upload's cap: the smaller of 16 MiB and the closure a save checks.
    maxPictureBytes: Math.min(
      DEFAULT_MAX_IMAGE_BYTES,
      (c.settings.limits ?? FACTS_LIMITS).maxClosureBytes,
    ),
    ...mediaBounds(mediaLimits),
  });

  const etag = (kind, id, version) =>
    preconditions.aggregateEtag({
      tenantId,
      kind,
      id,
      version: String(version),
    });
  const folderView = (f) => ({
    id: f.id,
    parentId: f.parentId,
    name: f.name,
    createdAt: f.createdAt,
    etag: etag("media-folder", f.id, f.version),
  });
  const itemView = ({ version, ...item }) => ({
    ...item,
    etag: etag("media-item", item.id, version),
  });
  const requireKind = (d) => {
    if (assetKind(d?.kind)?.ownedMedia !== true)
      throw new StoreError("invalid-input");
  };
  const document = (documentId) => ({ kind: "document", id: documentId });

  /**
   * Inside a write transaction: the session (a read-only session is refused
   * here, before anything is written), the document row FOR SHARE, the
   * session again, then `action` decided against the locked state. Returns
   * the document's facts.
   */
  async function writable(tx, actor, documentId, action = "document.write") {
    const state = await c.authenticate(tx, actor);
    await tx.documents.lockShared(documentId);
    await c.refresh(tx, actor, state);
    const resource = document(documentId);
    const f = await c.load(tx, actor, state, action, resource);
    c.decide(
      f,
      actor,
      state.now,
      action,
      resource,
      action === "asset.write" ? { uploadValidated: true } : {},
    );
    const d = f.documents[documentId];
    requireKind(d);
    return { state, d };
  }

  /**
   * For someone who may not write the document: the revision of its current
   * publication, decided under `document.read` in the direct scope (the
   * policy lets a folder reader read a revision directly only while it is
   * the document's own published revision). No current publication, one
   * approved from another document's revision (a copy's), or a refused
   * decision is `not-found`, exactly as for a non-member.
   */
  async function publishedRevision(tx, actor, state, d) {
    if (!d?.publicationId) throw notFound();
    const p = await boundedMetadata(tx, c, state, (r) =>
      r.publications.getProjectionRecord({ tenantId, id: d.publicationId }),
    );
    if (p?.documentId !== d.id || p.revisionDocumentId !== d.id)
      throw notFound();
    const resource = { ...document(d.id), revisionId: p.revisionId };
    const f = await c.load(tx, actor, state, "document.read", resource);
    c.decide(f, actor, state.now, "document.read", resource);
    return { d: f.documents[d.id], revisionId: p.revisionId };
  }

  async function list(input) {
    closedInput(input, ["actor", "documentId"]);
    const { actor, documentId } = input;
    requireUuid(documentId);
    return c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      const resource = document(documentId);
      const f = await c.load(tx, actor, state, "document.read", resource);
      let d = f.documents[documentId];
      // Write authority as policy decides it on the facts this read loaded,
      // apart from the session (resourceAccess reports it the same way; a
      // second load for a write action would refuse a reader outright). It
      // alone decides the full listing: a writer in a read-only session
      // still sees every picture, but `canWrite` is false.
      const writer =
        d !== undefined &&
        evaluatePolicy({
          facts: f,
          actor,
          now: state.now,
          action: "document.write",
          resource: { ...resource, revisionId: d.headRevisionId },
          operation: {},
        }).allowed === true;
      let revisionId;
      if (writer) {
        // The direct view only: a publication's reader is not a reader here.
        c.decide(f, actor, state.now, "document.read", {
          ...resource,
          revisionId: d.headRevisionId,
        });
        revisionId = d.headRevisionId;
      } else ({ d, revisionId } = await publishedRevision(tx, actor, state, d));
      requireKind(d);
      const canWrite = writer && sessionAccess(actor, state.now) === "full";
      // Anyone else sees only the pictures the published revision links and
      // the folders on their path: nothing about the head, a later upload,
      // or a folder holding no shown picture.
      const items = await tx.documentMedia.items(documentId, revisionId, {
        linkedOnly: !writer,
      });
      const folders = await tx.documentMedia.folders(documentId);
      const value = {
        documentId,
        // The revision `linkedInHead` was decided on: the head for a
        // writer, the published revision for anyone else. The explorer
        // shows a linked picture through it (`revisionId` on the content
        // route), so a reader previews every picture it is shown.
        revisionId,
        canWrite,
        limits: { ...limits },
        folders: (writer ? folders : onPath(folders, items)).map(folderView),
        items: items.map(itemView),
      };
      // An answer outside the contract fails closed (503), never as 400.
      validateManagedModel("MediaListing", value);
      return { value };
    });
  }

  /**
   * The upload route's check before it reads the body: a read-only
   * `asset.write` decision, refused for a read-only session as the write
   * would be, and the document's kind. `upload` repeats every check.
   */
  async function authorizeUpload(input) {
    closedInput(input, ["actor", "documentId"]);
    const { actor, documentId } = input;
    requireUuid(documentId);
    await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor, { effect: "mutation" });
      const resource = document(documentId);
      const f = await c.load(tx, actor, state, "asset.write", resource);
      c.decide(f, actor, state.now, "asset.write", resource, {
        uploadValidated: true,
      });
      requireKind(f.documents[documentId]);
    });
  }

  async function upload(input) {
    closedInput(input, [
      "actor",
      "documentId",
      "folderId",
      "name",
      "contentType",
      "bytes",
      "requestId",
    ]);
    const { actor, documentId, folderId = null, name, requestId } = input;
    requireUuid(documentId);
    if (folderId !== null) requireUuid(folderId);
    validateRequest("MediaName", name);
    const audit = commandAudit(actor, MEDIA_AUDIT_ACTIONS.upload, requestId);
    const checked = validateImageUpload({
      bytes: input.bytes,
      declaredType: input.contentType,
      maxBytes: limits.maxPictureBytes,
    });
    if (!checked.ok) {
      const error = new StoreError("invalid-upload");
      error.upload = checked;
      throw error;
    }
    return c.store.transaction(async (tx) => {
      const { state, d } = await writable(tx, actor, documentId, "asset.write");
      // Early refusals before the bytes are stored; `file` decides both
      // again under the Media lock.
      if (
        folderId !== null &&
        !(await tx.documentMedia.folder(documentId, folderId))
      )
        throw notFound();
      const held = await repeatedPicture(tx, d, checked);
      if (held) {
        const value = itemView(held);
        return { value, etag: value.etag, repeated: true };
      }
      if ((await tx.documentMedia.counts(documentId)).items >= limits.maxItems)
        throw full("items");
      const objectKey = newObjectKey();
      const asset = await tx.assets.createValidated({
        objectKey,
        contentHash: checked.contentHash,
        byteLength: checked.byteLength,
        contentType: checked.contentType,
      });
      await byteStore.put(tx, objectKey, input.bytes);
      const createdAt = new Date(state.now).toISOString();
      await tx.assetUploads.stage({
        assetId: asset.id,
        documentId,
        subjectId: actor.id,
        expectedRevisionId: d.headRevisionId,
        createdAt,
        expiresAt: new Date(state.now + STAGED_IMAGE_TTL_MS).toISOString(),
      });
      const item = await tx.documentMedia.file({
        documentId,
        folderId,
        assetId: asset.id,
        name,
        createdBy: actor.id,
        createdAt,
        maxItems: limits.maxItems,
      });
      await tx.audit.append({
        ...audit,
        resourceId: documentId,
        resourceVersion: d.version,
        details: {
          assetId: asset.id,
          contentType: checked.contentType,
          byteLength: checked.byteLength,
          contentHash: checked.contentHash,
          mediaItemId: item.id,
          folderId,
        },
      });
      const value = itemView(item);
      return { value, etag: value.etag };
    });
  }

  async function createFolder(input) {
    closedInput(input, ["actor", "documentId", "input", "requestId"]);
    const { actor, documentId, requestId } = input;
    requireUuid(documentId);
    const body = validateRequest("CreateMediaFolder", input.input);
    const audit = commandAudit(
      actor,
      MEDIA_AUDIT_ACTIONS.createFolder,
      requestId,
    );
    return c.store.transaction(async (tx) => {
      const { state } = await writable(tx, actor, documentId);
      await tx.documentMedia.lock(documentId);
      const folders = await tx.documentMedia.folders(documentId);
      const t = tree(folders);
      if (body.parentId !== null && !t.byId.has(body.parentId))
        throw notFound();
      if (folders.length >= limits.maxFolders) throw full("folders");
      if (t.depth(body.parentId) + 1 > limits.maxDepth) throw full("depth");
      const folder = await tx.documentMedia.createFolder({
        id: randomUUID(),
        documentId,
        parentId: body.parentId,
        name: body.name,
        createdBy: actor.id,
        createdAt: new Date(state.now).toISOString(),
      });
      await tx.audit.append({
        ...audit,
        resourceId: folder.id,
        resourceVersion: folder.version,
        details: { documentId, parentId: folder.parentId },
      });
      const value = folderView(folder);
      return { value, etag: value.etag };
    });
  }

  async function updateFolder(input) {
    closedInput(input, [
      "actor",
      "documentId",
      "folderId",
      "input",
      "ifMatch",
      "requestId",
    ]);
    const { actor, documentId, folderId, ifMatch, requestId } = input;
    requireUuid(documentId);
    requireUuid(folderId);
    const body = validateRequest("UpdateMediaFolder", input.input);
    preconditions.validateIfMatch(ifMatch);
    const audit = commandAudit(
      actor,
      MEDIA_AUDIT_ACTIONS.updateFolder,
      requestId,
    );
    return c.store.transaction(async (tx) => {
      await writable(tx, actor, documentId);
      await tx.documentMedia.lock(documentId);
      // Every folder row of this Media, so two moves cannot race into a cycle.
      const folders = await tx.documentMedia.lockFolders(documentId);
      const t = tree(folders);
      const current = t.byId.get(folderId);
      if (!current) throw notFound();
      preconditions.requireIfMatch({
        ifMatch,
        tenantId,
        kind: "media-folder",
        id: folderId,
        lockedVersion: current.version,
      });
      const parentId = Object.hasOwn(body, "parentId")
        ? body.parentId
        : current.parentId;
      const name = body.name ?? current.name;
      if (parentId !== null) {
        if (!t.byId.has(parentId)) throw notFound();
        if (t.ancestors(parentId).includes(folderId))
          throw moveInvalid("cycle");
      }
      if (t.depth(parentId) + t.height(folderId) > limits.maxDepth)
        throw moveInvalid("depth");
      const updated = await tx.documentMedia.updateFolder({
        documentId,
        folderId,
        version: current.version,
        name,
        parentId,
      });
      await tx.audit.append({
        ...audit,
        resourceId: folderId,
        resourceVersion: updated.version,
        details: {
          documentId,
          parentId,
          renamed: name !== current.name,
          moved: parentId !== current.parentId,
        },
      });
      const value = folderView(updated);
      return { value, etag: value.etag };
    });
  }

  async function deleteFolder(input) {
    closedInput(input, [
      "actor",
      "documentId",
      "folderId",
      "ifMatch",
      "requestId",
    ]);
    const { actor, documentId, folderId, ifMatch, requestId } = input;
    requireUuid(documentId);
    requireUuid(folderId);
    preconditions.validateIfMatch(ifMatch);
    const audit = commandAudit(
      actor,
      MEDIA_AUDIT_ACTIONS.deleteFolder,
      requestId,
    );
    await c.store.transaction(async (tx) => {
      await writable(tx, actor, documentId);
      await tx.documentMedia.lock(documentId);
      const current = await tx.documentMedia.folder(
        documentId,
        folderId,
        "update",
      );
      if (!current) throw notFound();
      preconditions.requireIfMatch({
        ifMatch,
        tenantId,
        kind: "media-folder",
        id: folderId,
        lockedVersion: current.version,
      });
      if (await tx.documentMedia.folderHolds(documentId, folderId))
        throw new StoreError("folder-not-empty");
      await tx.documentMedia.deleteFolder({
        documentId,
        folderId,
        version: current.version,
      });
      await tx.audit.append({
        ...audit,
        resourceId: folderId,
        resourceVersion: current.version,
        details: { documentId, parentId: current.parentId },
      });
    });
  }

  async function updateItem(input) {
    closedInput(input, [
      "actor",
      "documentId",
      "itemId",
      "input",
      "ifMatch",
      "requestId",
    ]);
    const { actor, documentId, itemId, ifMatch, requestId } = input;
    requireUuid(documentId);
    requireUuid(itemId);
    const body = validateRequest("UpdateMediaItem", input.input);
    preconditions.validateIfMatch(ifMatch);
    const audit = commandAudit(
      actor,
      MEDIA_AUDIT_ACTIONS.updateItem,
      requestId,
    );
    return c.store.transaction(async (tx) => {
      const { d } = await writable(tx, actor, documentId);
      await tx.documentMedia.lock(documentId);
      const current = await tx.documentMedia.item(
        documentId,
        itemId,
        d.headRevisionId,
        { lock: "update" },
      );
      if (!current) throw notFound();
      preconditions.requireIfMatch({
        ifMatch,
        tenantId,
        kind: "media-item",
        id: itemId,
        lockedVersion: current.version,
      });
      const folderId = Object.hasOwn(body, "folderId")
        ? body.folderId
        : current.folderId;
      const name = body.name ?? current.name;
      if (
        folderId !== null &&
        !(await tx.documentMedia.folder(documentId, folderId, "share"))
      )
        throw notFound();
      await tx.documentMedia.updateItem({
        documentId,
        itemId,
        version: current.version,
        name,
        folderId,
      });
      const updated = await tx.documentMedia.item(
        documentId,
        itemId,
        d.headRevisionId,
      );
      await tx.audit.append({
        ...audit,
        resourceId: itemId,
        resourceVersion: updated.version,
        details: {
          documentId,
          assetId: current.assetId,
          folderId,
          renamed: name !== current.name,
          moved: folderId !== current.folderId,
        },
      });
      const value = itemView(updated);
      return { value, etag: value.etag };
    });
  }

  async function deleteItem(input) {
    closedInput(input, [
      "actor",
      "documentId",
      "itemId",
      "ifMatch",
      "requestId",
    ]);
    const { actor, documentId, itemId, ifMatch, requestId } = input;
    requireUuid(documentId);
    requireUuid(itemId);
    preconditions.validateIfMatch(ifMatch);
    const audit = commandAudit(
      actor,
      MEDIA_AUDIT_ACTIONS.deleteItem,
      requestId,
    );
    await c.store.transaction(async (tx) => {
      // The document row FOR SHARE keeps the head this check reads: a save
      // linking the picture waits for the delete, or the delete for it.
      const { d } = await writable(tx, actor, documentId);
      await tx.documentMedia.lock(documentId);
      const current = await tx.documentMedia.item(
        documentId,
        itemId,
        d.headRevisionId,
        { lock: "update" },
      );
      if (!current) throw notFound();
      preconditions.requireIfMatch({
        ifMatch,
        tenantId,
        kind: "media-item",
        id: itemId,
        lockedVersion: current.version,
      });
      if (current.linkedInHead) throw new StoreError("media-in-use");
      await tx.documentMedia.deleteItem({
        documentId,
        itemId,
        version: current.version,
      });
      await tx.audit.append({
        ...audit,
        resourceId: itemId,
        resourceVersion: current.version,
        details: {
          documentId,
          assetId: current.assetId,
          folderId: current.folderId,
        },
      });
    });
  }

  return Object.freeze({
    limits,
    list,
    authorizeUpload,
    upload,
    createFolder,
    updateFolder,
    deleteFolder,
    updateItem,
    deleteItem,
  });
}
