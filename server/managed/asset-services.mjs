import { StoreError } from "./store-errors.mjs";
import { requireUuid, closedInput, FACTS_LIMITS } from "./facts.mjs";
import {
  createServiceContext,
  commandAudit,
  validateRequest,
} from "./service-context.mjs";
import { evaluatePolicy } from "./policy.mjs";
import * as tags from "./preconditions.mjs";
import { assetKind } from "./asset-kinds.mjs";
import {
  DEFAULT_MAX_IMAGE_BYTES,
  validateImageUpload,
} from "./asset-validation.mjs";
import { newObjectKey } from "./byte-store.mjs";
import { createReadSlots } from "./read-slots.mjs";
import { INFRASTRUCTURE } from "./source-selection.mjs";
import { referenceDiagnostic, referenceRefusal } from "./document-pins.mjs";
import { documentImageReferences } from "./document-assets.mjs";
import { isMediaId, whiteboardImageReferences } from "./whiteboard-media.mjs";
import { MEDIA_NAME_CHARACTERS } from "./repositories/document-media.mjs";

/** How long a staged image stays usable for its uploader's next save. */
export const STAGED_IMAGE_TTL_MS = 24 * 60 * 60 * 1000;
/** At most this many distinct images per document revision (the policy's closure budget). */
export const MAX_DOCUMENT_IMAGES = 500;

/** The fixed texts of image diagnostics on a document save (DG-139 step 5). */
export const IMAGE_MESSAGES = Object.freeze({
  missing:
    "This image is not available to this document: upload it again in this document.",
  tooMany: `A document can show at most ${MAX_DOCUMENT_IMAGES} different images.`,
  tooLarge:
    "This image would make the document larger than the server allows: use a smaller image.",
});

/** DG-536: the texts for a whiteboard's image objects; `tooLarge` is the browser editor's sentence. */
export const WHITEBOARD_IMAGE_MESSAGES = Object.freeze({
  missing:
    "This image is not available to this whiteboard: upload it again in this whiteboard.",
  tooMany: `A whiteboard can show at most ${MAX_DOCUMENT_IMAGES} different images.`,
  tooLarge:
    "This board's images are larger than 60 MB together. Remove an image or use a smaller one.",
});

/**
 * How a source of each format that owns pictures (asset-kinds.mjs
 * `ownedMedia`) names them, and the texts of its refusals.
 */
const IMAGE_SOURCES = Object.freeze({
  markdown: {
    references: documentImageReferences,
    messages: IMAGE_MESSAGES,
    // DG-331: the refusal quotes the reference as written and names the finder call (an
    // Image asset is the shareable alternative to an upload).
    missing: ({ id }) =>
      referenceRefusal(IMAGE_MESSAGES.missing, {
        image: true,
        reference: `asset:${id}`,
      }),
    tooLarge: () => IMAGE_MESSAGES.tooLarge,
  },
  whiteboard: {
    references: whiteboardImageReferences,
    messages: WHITEBOARD_IMAGE_MESSAGES,
    // Its pictures are counted on their own, not with the text.
    maxBytes: assetKind("whiteboard").ownedMediaBytes,
    missing: ({ label }) => `${label}: ${WHITEBOARD_IMAGE_MESSAGES.missing}`,
    tooLarge: ({ label }) => `${label}: ${WHITEBOARD_IMAGE_MESSAGES.tooLarge}`,
  },
});

/** DG-572: the ids of the uploaded pictures `text` names, each once; none for a kind that owns none. */
export function sourcePictureIds(kind, text) {
  const { format, ownedMedia } = assetKind(kind) ?? {};
  return ownedMedia
    ? [...new Set(IMAGE_SOURCES[format].references(text).map(({ id }) => id))]
    : [];
}

/**
 * DG-536: the picture of whiteboard `document`'s Media that already holds
 * the validated upload `checked`, or null; always null for another kind. The
 * upload routes take no idempotency key, so this is what makes an upload to
 * a board safe to repeat after a lost answer. Takes the board's Media lock
 * first (the caller holds the document row), so of two equal uploads at once
 * the second finds the first's picture.
 */
export async function repeatedPicture(tx, document, checked) {
  if (assetKind(document.kind)?.format !== "whiteboard") return null;
  await tx.documentMedia.lock(document.id);
  return tx.documentMedia.itemByContent(
    document.id,
    document.headRevisionId,
    checked,
  );
}

// A policy refusal, never an infrastructure failure: a raw database or Node
// error (57014, 55P03, 40001, 25P02, ERR_*) is not a StoreError and is
// rethrown (the codebase convention, source-selection.mjs).
const refusal = (error) =>
  error instanceof StoreError && !INFRASTRUCTURE.has(error.code);
// The byte routes also treat a fact failure as infrastructure (503), as
// document-resolution.mjs does, never as the 404 of a refusal.
const readRefusal = (error) =>
  refusal(error) && error.code !== "policy-unavailable";
const byteCount = (value) => {
  const text = String(value);
  if (!/^[0-9]{1,16}$/.test(text)) throw new StoreError("unavailable");
  const n = Number(text);
  if (!Number.isSafeInteger(n)) throw new StoreError("unavailable");
  return n;
};

/**
 * DG-139 step 5: the images a document revision links. A document's client
 * never sends `assetIds`; on every save the server derives them from the
 * `asset:<id>` image references of the saved Markdown (document-assets.mjs),
 * in order of first use. An id is linked when, at the save, it is:
 *
 * 1. staged for this document by the saver and not expired
 *    (asset_uploads), or
 * 2. linked to the current head or to the restored revision, or
 * 3. shown by the publication the save names as its review base
 *    (`baseAssetIds`, DG-536; content-services' `checkBase` authorizes reading
 *    it, here and at the commit), so a copy can start from its updated
 *    original, or
 * 4. filed in this document's Media (DG-157), whoever uploaded it, so a
 *    second writer may save a picture the first uploaded into Media, or
 * 5. linked to an earlier revision of this document the saver may read
 *    (content-services' `assets` check, passed in as `linkedEarlier`).
 *
 * Every other id (unknown, uploaded for another document, staged by someone
 * else and not filed here, expired, or linked only elsewhere) gets the same
 * error diagnostic,
 * `ref-missing` with IMAGE_MESSAGES.missing, at its first reference. Past
 * MAX_DOCUMENT_IMAGES distinct ids, the first further id is `out-of-range`
 * once; an image that would take the revision past the policy's closure byte
 * limit (its source bytes plus every linked image) is `out-of-range` at its
 * first reference. One diagnostic per id keeps the count within the
 * inspection's 1000-diagnostic bound.
 *
 * DG-165: `blockImageIds` (the pictures the block revisions the save pins
 * name, block-pins.mjs `pinnedBlockImageIds`) follow the text's ids in
 * `order` and are admitted by the same five rules and limits; one that is
 * not admitted, or past a limit, is left unlinked with no diagnostic (a
 * block's definition is not part of the saved text, so it never makes a
 * save fail).
 *
 * DG-536: a whiteboard's images are derived the same way (`format:
 * "whiteboard"`) from the `media` of its image objects (whiteboard-media.mjs).
 * A name that is no picture id is missing like an unknown one. Its diagnostics
 * name the object, and any of them refuses the save (content-services.mjs).
 *
 * The classes are tried in that order. The Media comes before the earlier
 * revisions (DG-536): it is one lookup, while that search reads every
 * revision linking the picture and is refused past the request's read budget.
 * A Media delete can take an id the Media admitted (`images.media`) away
 * before the commit (`recheck`, 412; the next save tries class 5). An id of
 * any other class that the Media no longer holds is filed again at the commit
 * (`fileMissingPictures`, owner decision 10).
 */
export function createDocumentImages(c) {
  async function derive(tx, actor, state, input) {
    const {
      documentId,
      format = "markdown",
      text,
      sourceBytes,
      current,
      inherited,
      baseAssetIds = [],
      linkedEarlier,
      lineage,
      blockImageIds = [],
    } = input;
    const source = IMAGE_SOURCES[format];
    const references = source.references(text);
    const order = [];
    const at = new Map();
    const diagnostics = [];
    let overflow = false;
    for (const reference of references) {
      if (!at.has(reference.id)) {
        if (order.length >= MAX_DOCUMENT_IMAGES) {
          if (!overflow)
            diagnostics.push(
              referenceDiagnostic(
                "out-of-range",
                "error",
                source.messages.tooMany,
                reference.range,
              ),
            );
          overflow = true;
          continue;
        }
        order.push(reference.id);
        at.set(reference.id, []);
      }
      at.get(reference.id).push(reference);
    }
    // DG-165: then the pictures the pinned block revisions name, after the
    // text's own, under the same rules and limits but without a diagnostic:
    // one the document cannot link is left out (its block draws the alt).
    const quiet = new Set();
    for (const id of blockImageIds) {
      if (at.has(id)) continue;
      if (order.length >= MAX_DOCUMENT_IMAGES) break;
      order.push(id);
      at.set(id, []);
      quiet.add(id);
    }
    const report = (id, message, code = "ref-missing") => {
      if (!quiet.has(id))
        diagnostics.push(
          referenceDiagnostic(
            code,
            "error",
            message(at.get(id)[0]),
            at.get(id)[0].range,
          ),
        );
    };
    // Only a picture id is ever looked up; a board may name anything else.
    const ids = order.filter(isMediaId);
    const staged = new Set(
      documentId === null
        ? []
        : await tx.assetUploads.listUsable({
            documentId,
            subjectId: actor.id,
            assetIds: ids,
            now: new Date(state.now).toISOString(),
          }),
    );
    const own = (id) =>
      staged.has(id) ||
      current?.assetIds.includes(id) ||
      inherited?.assetIds.includes(id) ||
      baseAssetIds.includes(id);
    // One statement for every other id: only an id some revision of this
    // document links can be linked earlier, so made-up ids cost no check each.
    const rest = ids.filter((id) => !own(id));
    const known = new Set(
      documentId === null || rest.length === 0
        ? []
        : await tx.assetUploads.linkedInDocument({
            documentId,
            assetIds: rest,
          }),
    );
    // DG-157: the same for this document's Media, one statement.
    const filed = new Set(
      documentId === null || rest.length === 0
        ? []
        : await tx.assetUploads.filedInMedia({ documentId, assetIds: rest }),
    );
    const linked = [],
      earlier = [],
      media = [];
    let documentIds = [];
    for (const id of order) {
      if (own(id)) {
        linked.push(id);
        continue;
      }
      if (filed.has(id)) {
        linked.push(id);
        media.push(id);
        continue;
      }
      if (documentId !== null && known.has(id)) {
        try {
          const ids = await linkedEarlier([id]);
          documentIds = [...new Set([...documentIds, ...ids])];
          linked.push(id);
          earlier.push(id);
          continue;
        } catch (error) {
          if (!refusal(error)) throw error;
        }
      }
      report(id, source.missing);
    }
    // The revision's closure as the policy counts it: its own source bytes,
    // a copy's source revision with its images, and every linked image, each
    // distinct image once. DG-536: a whiteboard's images are counted alone,
    // against a limit of their own.
    const separate = source.maxBytes !== undefined;
    const maxBytes = separate
      ? source.maxBytes
      : (c.settings.limits ?? FACTS_LIMITS).maxClosureBytes;
    let bytes = separate ? 0 : sourceBytes;
    const counted = new Set();
    if (lineage) {
      if (!separate) bytes += byteCount(lineage.byteLength);
      const inheritedLengths = await tx.assetUploads.byteLengths(
        lineage.assetIds,
      );
      for (const id of lineage.assetIds) {
        bytes += byteCount(inheritedLengths[id]);
        counted.add(id);
      }
    }
    const lengths = await tx.assetUploads.byteLengths(linked);
    const kept = [];
    for (const id of linked) {
      const length = counted.has(id) ? 0 : byteCount(lengths[id]);
      if (bytes + length > maxBytes) {
        report(id, source.tooLarge, "out-of-range");
        continue;
      }
      bytes += length;
      kept.push(id);
    }
    return {
      assetIds: kept,
      diagnostics,
      images: {
        staged: kept.filter((id) => staged.has(id)),
        earlier: kept.filter((id) => earlier.includes(id)),
        media: kept.filter((id) => media.includes(id)),
      },
      documentIds: documentIds.sort(),
    };
  }
  /**
   * At the commit, under the save's document lock: the same staged uploads
   * still usable, the Media still holding every picture the Media admitted
   * (a delete that committed first is 412, and the next prepare admits the
   * id through an earlier revision or reports it missing), the earlier links
   * re-authorized.
   */
  async function recheck(tx, actor, state, documentId, images, linkedEarlier) {
    const usable = await tx.assetUploads.listUsable({
      documentId,
      subjectId: actor.id,
      assetIds: images.staged,
      now: new Date(state.now).toISOString(),
    });
    if (usable.length !== images.staged.length)
      throw new StoreError("precondition-failed");
    const media = images.media ?? [];
    if (
      media.length &&
      (await tx.assetUploads.filedInMedia({ documentId, assetIds: media }))
        .length !== media.length
    )
      throw new StoreError("precondition-failed");
    return images.earlier.length ? linkedEarlier(images.earlier) : [];
  }
  return Object.freeze({ derive, recheck });
}

/** The name of a picture filed without one (owner decision 10: "Picture N"). */
export const DEFAULT_PICTURE_NAME = "Picture";
/** At most this many documents whose Media files a picture are decided per content read. */
export const MEDIA_READ_CANDIDATES = 3;

/**
 * DG-157: the Media name of an uploaded file, as the browser's Media upload
 * names it (src/managed/authoring/media-upload-queue.ts `defaultMediaName`):
 * the file name without its last extension, control characters as spaces,
 * runs of white space as one space, trimmed and cut to 100 characters;
 * "Picture" when nothing is left or there is no file name.
 */
const BIDI_CONTROLS = /[\u202A-\u202E\u2066-\u2069]/gu;

export function mediaNameFromFile(fileName) {
  if (typeof fileName !== "string") return DEFAULT_PICTURE_NAME;
  const dot = fileName.lastIndexOf(".");
  const stem = dot > 0 ? fileName.slice(0, dot) : fileName;
  // Bidi embedding, override and isolate controls are dropped: a file name
  // could otherwise show reversed. Other format characters (zero-width
  // joiners in emoji and some scripts) stay.
  const clean = stem
    .replace(BIDI_CONTROLS, "")
    .replace(/[\p{Cc}\p{Cs}]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  const cut = [...clean].slice(0, MEDIA_NAME_CHARACTERS).join("").trim();
  if (!cut) return DEFAULT_PICTURE_NAME;
  try {
    validateRequest("MediaName", cut);
    return cut;
  } catch (error) {
    if (error?.code !== "invalid-input") throw error;
    return DEFAULT_PICTURE_NAME;
  }
}

/**
 * DG-157: files `pictures` (`[{assetId, name}]`, `name` null for
 * "Picture N") at the top level of `documentId`'s Media, in the caller's
 * transaction, through the Media repository's `file` (which takes the
 * document's Media lock). Every caller already holds the document row
 * `FOR UPDATE` (a save, `uploadAsset`), or files into a document it created
 * in the same transaction (a copy, an approval into a folder), so no Media
 * write of that document is running: each holds the row `FOR SHARE` before
 * it takes the Media lock. Named pictures are filed first (a taken name
 * gets " (2)" as on an upload); each other one is "Picture N", the smallest
 * N no top-level picture name holds ignoring case (migration 032's backfill
 * naming). `revisionId` is the document's head. Returns the filed items.
 */
export async function fileIntoMedia(
  tx,
  { documentId, revisionId, pictures, createdBy, createdAt },
) {
  if (!pictures.length) return [];
  const taken = new Set(
    (await tx.documentMedia.items(documentId, revisionId))
      .filter((item) => item.folderId === null)
      .map((item) => item.name.toLowerCase()),
  );
  const filed = [];
  const put = async (assetId, name) => {
    const item = await tx.documentMedia.file({
      documentId,
      folderId: null,
      assetId,
      name,
      createdBy,
      createdAt,
    });
    taken.add(item.name.toLowerCase());
    filed.push(item);
  };
  for (const picture of pictures)
    if (picture.name !== null) await put(picture.assetId, picture.name);
  let n = 0;
  for (const picture of pictures) {
    if (picture.name !== null) continue;
    do n++;
    while (taken.has(`${DEFAULT_PICTURE_NAME} ${n}`.toLowerCase()));
    await put(picture.assetId, `${DEFAULT_PICTURE_NAME} ${n}`);
  }
  return filed;
}

/**
 * DG-157: the Media names `actor` may carry from `documentId`'s Media into
 * a document made from its revision `revisionId` (a private copy, an
 * approval into a folder): `Map(assetId -> name)` of the pictures that
 * revision links, or an empty map. The names are shown only to whom
 * `listMedia` shows them: someone `document.write` allows on the head
 * (decided as the listing decides it, over the facts of a `document.read`
 * load), or someone who may read exactly that revision of that document
 * directly (the policy allows a folder reader that only while it is the
 * document's own published revision). Whoever reads only a publication or
 * a proposal snapshot gets no names, so every picture becomes "Picture N"
 * and no upload file name or later rename leaks to them.
 */
export async function sourceMediaNames(
  tx,
  c,
  actor,
  state,
  { documentId, revisionId },
) {
  const resource = { kind: "document", id: documentId };
  const facts = async (target) => {
    try {
      return await c.load(tx, actor, state, "document.read", target);
    } catch (error) {
      if (!readRefusal(error)) throw error;
      return undefined;
    }
  };
  const may = (f, action, id) =>
    evaluatePolicy({
      facts: f,
      actor,
      now: state.now,
      action,
      resource: { ...resource, revisionId: id },
      operation: {},
    }).allowed === true;
  const head = await facts(resource);
  const d = head?.documents[documentId];
  if (d === undefined) return new Map();
  // A writer sees the whole listing, whichever document the revision is of.
  if (!may(head, "document.write", d.headRevisionId)) {
    const f = await facts({ ...resource, revisionId });
    if (
      f === undefined ||
      f.revisions[revisionId]?.documentId !== documentId ||
      !may(f, "document.read", revisionId)
    )
      return new Map();
  }
  return new Map(
    (
      await tx.documentMedia.items(documentId, revisionId, {
        linkedOnly: true,
      })
    ).map((item) => [item.assetId, item.name]),
  );
}

/**
 * DG-157 (owner decision 10): the save's half of the invariant "every
 * picture the head links is in the document's Media". Of `assetIds` (the
 * new revision's images, each admitted by `derive` and `recheck`), files
 * every one the Media does not hold at the top level as "Picture N"; one
 * already filed (an upload's, another save's) is never filed twice.
 */
export async function fileMissingPictures(
  tx,
  { documentId, revisionId, assetIds, createdBy, createdAt },
) {
  if (!assetIds.length) return [];
  const filed = new Set(
    await tx.assetUploads.filedInMedia({ documentId, assetIds }),
  );
  return fileIntoMedia(tx, {
    documentId,
    revisionId,
    pictures: assetIds
      .filter((id) => !filed.has(id))
      .map((assetId) => ({ assetId, name: null })),
    createdBy,
    createdAt,
  });
}

/**
 * DG-139 step 5: `uploadAsset` and the three image byte reads. Image bytes
 * go through the composition's byte store (byte-store.mjs); nothing here
 * builds a URL.
 */
export function createAssetServices(config) {
  const { byteStore, readSlots = createReadSlots(), ...rest } = config;
  if (
    typeof byteStore?.put !== "function" ||
    typeof byteStore?.get !== "function" ||
    typeof byteStore?.chunks !== "function"
  )
    throw new Error("Asset services need a byte store.");
  const c = createServiceContext(rest);
  const preconditions = config.preconditions ?? tags;

  /**
   * The upload route's check before it reads the body: a short read-only
   * `asset.write` decision on the document, so a reader, a non-member and an
   * unknown document get the same 404 without their body being parsed. The
   * write transaction of `upload` repeats every check.
   */
  async function authorizeUpload(input) {
    closedInput(input, ["actor", "documentId"]);
    const { actor, documentId } = input;
    requireUuid(documentId);
    await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      const resource = { kind: "document", id: documentId },
        operation = { uploadValidated: true };
      // The facts loader takes no `uploadValidated`: it is an operation of
      // the decision only (policy.mjs asset.write), so the facts are loaded
      // for the document and the decision gets the operation.
      const f = await c.load(tx, actor, state, "asset.write", resource);
      c.decide(f, actor, state.now, "asset.write", resource, operation);
    });
  }

  /**
   * Stages one image for a document. The image is validated first (400 for
   * the declared type, 413, 422 for the content), then in one transaction:
   * the session, `asset.write` on the document (the saveRevision rule: a
   * reader, a non-member and an unknown document are all 404), the locked
   * document's If-Match (412) and head (409), the kind (one that owns
   * pictures, asset-kinds.mjs `ownedMedia`, or a profile file: else 400; a
   * whiteboard that already holds these bytes answers that picture and stores
   * nothing, DG-536 `repeatedPicture`), then the
   * asset_objects row, its bytes, the staging row, the picture filed at the
   * top of the document's Media (DG-157, named from `fileName` as the Media
   * upload names it, " (2)" on a taken name; a full Media is 409
   * `media-full`) and the audit row.
   */
  async function upload(input) {
    closedInput(input, [
      "actor",
      "documentId",
      "expectedRevisionId",
      "declaredType",
      "bytes",
      "ifMatch",
      "requestId",
      "fileName",
    ]);
    const { actor, documentId, expectedRevisionId, ifMatch, requestId } = input;
    if (input.fileName != null && typeof input.fileName !== "string")
      throw new StoreError("invalid-input");
    requireUuid(documentId);
    if (typeof expectedRevisionId !== "string")
      throw new StoreError("invalid-input");
    requireUuid(expectedRevisionId);
    preconditions.validateIfMatch(ifMatch);
    const audit = commandAudit(actor, "asset.write", requestId);
    // An image no save could link is refused at once: the cap is the smaller
    // of 16 MiB and the closure limit a save of the document checks.
    const checked = validateImageUpload({
      bytes: input.bytes,
      declaredType: input.declaredType,
      maxBytes: Math.min(
        DEFAULT_MAX_IMAGE_BYTES,
        (c.settings.limits ?? FACTS_LIMITS).maxClosureBytes,
      ),
    });
    if (!checked.ok) {
      const error = new StoreError("invalid-upload");
      error.upload = checked;
      throw error;
    }
    return c.store.transaction(async (tx) => {
      const state = await c.authenticate(tx, actor);
      // The save's order (content-services execute): lock the document row,
      // refresh the session, then authorize against the locked state.
      await tx.documents.lockIds([documentId]);
      await c.refresh(tx, actor, state);
      const resource = { kind: "document", id: documentId },
        operation = { uploadValidated: true };
      // The facts loader takes no `uploadValidated`: it is an operation of
      // the decision only (policy.mjs asset.write), so the facts are loaded
      // for the document and the decision gets the operation.
      const f = await c.load(tx, actor, state, "asset.write", resource);
      c.decide(f, actor, state.now, "asset.write", resource, operation);
      const locked = f.documents[documentId];
      preconditions.requireIfMatch({
        ifMatch,
        tenantId: c.settings.tenantId,
        kind: "document",
        id: documentId,
        lockedVersion: locked.version,
      });
      if (locked.headRevisionId !== expectedRevisionId)
        throw new StoreError("conflict");
      // DG-288: a story follows its references but links no picture object.
      const kind = assetKind(locked.kind);
      if (
        kind?.ownedMedia !== true &&
        (kind?.references !== "follow" || kind.format === "story")
      )
        throw new StoreError("invalid-input");
      const answer = (assetId, stagedAt, expiresAt) => ({
        value: {
          id: assetId,
          documentId,
          expectedRevisionId,
          contentType: checked.contentType,
          byteLength: checked.byteLength,
          contentHash: checked.contentHash,
          createdAt: new Date(stagedAt).toISOString(),
          expiresAt: new Date(expiresAt).toISOString(),
          status: "validated",
        },
        etag: preconditions.aggregateEtag({
          tenantId: c.settings.tenantId,
          kind: "document",
          id: documentId,
          version: String(locked.version),
        }),
      });
      const held = await repeatedPicture(tx, locked, checked);
      if (held)
        return {
          ...answer(
            held.assetId,
            held.createdAt,
            state.now + STAGED_IMAGE_TTL_MS,
          ),
          repeated: true,
        };
      const objectKey = newObjectKey();
      const asset = await tx.assets.createValidated({
        objectKey,
        contentHash: checked.contentHash,
        byteLength: checked.byteLength,
        contentType: checked.contentType,
      });
      await byteStore.put(tx, objectKey, input.bytes);
      const createdAt = new Date(state.now);
      const staged = await tx.assetUploads.stage({
        assetId: asset.id,
        documentId,
        subjectId: actor.id,
        expectedRevisionId,
        createdAt: createdAt.toISOString(),
        expiresAt: new Date(state.now + STAGED_IMAGE_TTL_MS).toISOString(),
      });
      // DG-157: the picture is in the document's Media as soon as it is
      // uploaded, as through uploadMedia; the document row is held FOR
      // UPDATE above, then `file` takes the Media lock (the save's order).
      const item = await tx.documentMedia.file({
        documentId,
        folderId: null,
        assetId: asset.id,
        name: mediaNameFromFile(input.fileName),
        createdBy: actor.id,
        createdAt: createdAt.toISOString(),
      });
      await tx.audit.append({
        ...audit,
        resourceId: documentId,
        resourceVersion: locked.version,
        details: {
          assetId: asset.id,
          contentType: checked.contentType,
          byteLength: checked.byteLength,
          contentHash: checked.contentHash,
          mediaItemId: item.id,
          folderId: null,
        },
      });
      return answer(asset.id, staged.createdAt, staged.expiresAt);
    });
  }

  const allowed = (facts, actor, state, resource, operation = {}) =>
    evaluatePolicy({
      facts,
      actor,
      now: state.now,
      action: "asset.read",
      resource,
      operation,
    }).allowed === true;

  /** Whether `actor` reads `asset` through `revisionId` of `documentId`: one facts load. */
  async function readsThrough(tx, actor, state, asset, documentId, revisionId) {
    try {
      const f = await c.load(tx, actor, state, "history.read", {
        kind: "document",
        id: documentId,
        revisionId,
      });
      // DG-301: an image of a diagram the reader opens with some parts not
      // available to them (a partial render read) stays readable; an image
      // of an unreadable part does not (the policy's partial asset read).
      return allowed(
        f,
        actor,
        state,
        { kind: "asset", id: asset.id, documentId, revisionId },
        { partial: true },
      );
    } catch (error) {
      if (!readRefusal(error)) throw error;
      return false;
    }
  }

  /** The uploader, while the staging lasts and they may still save the document. */
  async function stagedReader(tx, actor, state, asset) {
    const staged = await tx.assetUploads.getUsable({
      assetId: asset.id,
      subjectId: actor.id,
      now: new Date(state.now).toISOString(),
    });
    if (!staged) return false;
    try {
      const resource = { kind: "document", id: staged.documentId };
      const f = await c.load(tx, actor, state, "document.write", resource);
      c.decide(f, actor, state.now, "document.write", resource);
      return true;
    } catch (error) {
      if (!readRefusal(error)) throw error;
      return false;
    }
  }

  /**
   * DG-157 (owner decision 9): whether `actor` may write a document whose
   * Media files `asset`, saved in a revision or not (the explorer's preview
   * of an unsaved picture). Write authority as `listMedia` decides it: the
   * policy's `document.write` on the head over the facts a `document.read`
   * load returns, so a writer in a read-only session previews what its
   * listing shows. At most MEDIA_READ_CANDIDATES documents are decided: the
   * one the picture was uploaded for, then the actor's own (a private copy),
   * then others (`mediaDocuments`: bounded lookups, no order among the
   * last two). The explorer passes `revisionId` for every picture a revision
   * links, so this path serves only pictures no revision links yet.
   */
  async function mediaWriter(tx, actor, state, asset) {
    const documentIds = await tx.assetUploads.mediaDocuments({
      assetId: asset.id,
      ownerId: actor.id,
      max: MEDIA_READ_CANDIDATES,
    });
    for (const documentId of documentIds) {
      try {
        const resource = { kind: "document", id: documentId };
        const f = await c.load(tx, actor, state, "document.read", resource);
        const d = f.documents[documentId];
        if (
          d !== undefined &&
          evaluatePolicy({
            facts: f,
            actor,
            now: state.now,
            action: "document.write",
            resource: { ...resource, revisionId: d.headRevisionId },
            operation: {},
          }).allowed === true
        )
          return true;
      } catch (error) {
        if (!readRefusal(error)) throw error;
      }
    }
    return false;
  }

  /**
   * Whether `actor` reads `asset` in the revision scope. With `revisionId`:
   * exactly that revision (one facts load), else the uploader's staging.
   * Without: the uploader's staging, then the document the image was
   * uploaded for: its head when the head links the image, then its newest
   * published revision that links it (at most two facts loads), then a
   * writer of a document whose Media files it (`mediaWriter`, at most three).
   * A reader who may not write gets a picture only through a revision it may
   * read that links it; an unsaved Media picture is 404 for it. Never a scan
   * across other documents, so the cost does not depend on how many copies
   * link the image.
   */
  async function revisionReader(tx, actor, state, asset, revisionId) {
    if (revisionId !== undefined) {
      const documentId = await tx.assetUploads.revisionDocument(revisionId);
      if (
        documentId !== null &&
        (await readsThrough(tx, actor, state, asset, documentId, revisionId))
      )
        return true;
      return stagedReader(tx, actor, state, asset);
    }
    if (await stagedReader(tx, actor, state, asset)) return true;
    const home = await tx.assetUploads.homeRevisions(asset.id);
    if (home)
      for (const id of [...new Set([home.head, home.published])])
        if (
          id !== null &&
          (await readsThrough(tx, actor, state, asset, home.documentId, id))
        )
          return true;
    return mediaWriter(tx, actor, state, asset);
  }

  /** Whether `actor` reads `asset` through the publication's or proposal's own revision. */
  async function scopedReader(tx, actor, state, asset, scope) {
    const publication = scope.type === "publication";
    const action = publication ? "publication.read" : "proposal.read";
    const resource = publication
      ? { kind: "publication", id: scope.publicationId }
      : { kind: "proposal", id: scope.proposalId };
    try {
      const f = await c.load(tx, actor, state, action, resource);
      c.decide(f, actor, state.now, action, resource);
      const root =
        f.revisions[
          publication
            ? f.publications[scope.publicationId].revisionId
            : f.proposals[scope.proposalId].submittedRevisionId
        ];
      return allowed(
        f,
        actor,
        state,
        {
          kind: "asset",
          id: asset.id,
          documentId: root.documentId,
          revisionId: root.id,
        },
        publication
          ? { view: "publication", publicationId: scope.publicationId }
          : { view: "proposal-snapshot", proposalId: scope.proposalId },
      );
    } catch (error) {
      if (!readRefusal(error)) throw error;
      return false;
    }
  }

  /**
   * The stored image `assetId` for `actor` in `scope` (`{type: "revision"}`
   * with an optional `revisionId`,
   * `{type: "publication", publicationId}` or `{type: "proposal",
   * proposalId}`): `{contentType, contentHash, byteLength, body, release}`.
   * Every refusal, an unknown id included, is `not-found`; the bytes are read
   * only after the decision.
   *
   * DG-151: `body` streams the bytes (`byteStore.chunks`) under one of the
   * person's read slots (read-slots.mjs), taken after the decision: a read
   * past the limit waits, and `capacity-exceeded` when it cannot. The caller
   * must call `release` once the response ends or the client goes away
   * (`signal` aborts a read still waiting); `body` releases on its own end.
   */
  async function content(input) {
    closedInput(input, ["actor", "assetId", "scope", "signal"]);
    const { actor, assetId, scope, signal } = input;
    requireUuid(assetId);
    if (scope?.type === "publication") requireUuid(scope.publicationId);
    else if (scope?.type === "proposal") requireUuid(scope.proposalId);
    else if (scope?.type === "revision") {
      closedInput(scope, ["type", "revisionId"]);
      if (scope.revisionId !== undefined) requireUuid(scope.revisionId);
    } else throw new StoreError("invalid-input");
    const asset = await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      let found;
      try {
        found = await tx.assets.get(assetId);
      } catch (error) {
        if (error?.code === "not-found") throw new StoreError("not-found");
        throw error;
      }
      const readable =
        scope.type === "revision"
          ? await revisionReader(tx, actor, state, found, scope.revisionId)
          : await scopedReader(tx, actor, state, found, scope);
      if (!readable) throw new StoreError("not-found");
      return found;
    });
    const byteLength = byteCount(asset.byteLength);
    const release = await readSlots.acquire(actor?.id, signal);
    async function* body() {
      try {
        yield* byteStore.chunks(asset.objectKey, byteLength);
      } finally {
        release();
      }
    }
    return {
      contentType: asset.contentType,
      contentHash: asset.contentHash,
      byteLength,
      body: body(),
      release,
    };
  }
  return Object.freeze({ authorizeUpload, upload, content });
}
