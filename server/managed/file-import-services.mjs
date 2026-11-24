import { createHash, randomUUID } from "node:crypto";
import { StoreError } from "./store-errors.mjs";
import { requireUuid, closedInput, FACTS_LIMITS } from "./facts.mjs";
import {
  createServiceContext,
  commandAudit,
  requireDecision,
} from "./service-context.mjs";
import { evaluatePolicy } from "./policy.mjs";
import {
  createSourceSelection,
  CONTENT_RENDERER,
  exactSource,
} from "./source-selection.mjs";
import { lockSourceDocuments } from "./content-services.mjs";
import { assetKind } from "./asset-kinds.mjs";
import { kindsPlaceable } from "./catalog-documents.mjs";
import {
  DEFAULT_MAX_IMAGE_BYTES,
  validateImageUpload,
} from "./asset-validation.mjs";
import { newObjectKey } from "./byte-store.mjs";
import { INFRASTRUCTURE } from "./source-selection.mjs";
import { createReadSlots } from "./read-slots.mjs";
import { fileIntoMedia } from "./asset-services.mjs";
import { importedDocument } from "./convert-import.mjs";
import { createFileImportJobs } from "./file-import-jobs.mjs";
import { convertSetupError } from "./convert-service-client.mjs";

/**
 * DG-388 milestone 4: a PDF or Office file imported as the caller's private draft, through the
 * deployment's convert service (convert-service-client.mjs, protocol v1).
 *
 * - `available()` says whether this deployment has a usable convert service (no URL, token or
 *   reason).
 * - `authorize({ actor, folderId })`: the folder is visible (else 404) and open to document
 *   creation by the actor (else 403 `forbidden`), decided before the upload is read.
 * - `importFile({ actor, folderId, fileName, bytes, requestId })`: the file type comes from the
 *   file name's extension (`.pdf`, `.docx`, `.pptx`, `.xlsx`; else 415). The file goes to the
 *   convert service (its `ConvertError` propagates: 503 `convert-unavailable` without one), the
 *   answer becomes the draft text (convert-import.mjs `importedDocument`), and one transaction
 *   stores each picture as a validated asset, creates the document (kind `doc`, visibility
 *   `private`, one revision of kind `import` linking the pictures) and files the pictures in its
 *   Media as "Picture N". The same transaction keeps the uploaded file itself (RS-34 decision
 *   D2, owner decision 2026-11-24): its exact bytes as an asset of the file's own type and a
 *   `document_import_sources` row naming it, the file name and the type. The source is not one
 *   of the draft's pictures (no revision links it, it is not in its Media and no save may
 *   reference it), so it never travels into a copy, a proposal or a publication. Returns
 *   `{ documentId, revisionId, title, report }`; the report is answered once and not stored.
 *   A file over `MAX_IMPORT_SOURCE_BYTES` is 413 before anything is converted.
 * - `source({ actor, documentId, signal })`: the source file of an imported document for anyone
 *   who may read that document, `{ fileName, mediaType, contentHash, byteLength, body,
 *   release }`, streamed as the image routes stream (`body`, one of the person's read slots;
 *   the caller calls `release`). No source, an unknown document and a document the actor may
 *   not read are the same `not-found`; the bytes are read only after the decision.
 * - `start` and `status` (milestone 5, MCP `file_import` and `file_import_status`): the same
 *   import as a job (file-import-jobs.mjs), with the file sent as bytes or downloaded from a
 *   public https address by `fetchFile` (image-fetch.mjs built with the import's types). Only
 *   when the composition passes `describeFailure` (routes/file-imports.mjs `fileImportFailure`).
 *
 * Refusals that name the file, not a defect: StoreError `invalid-upload` with `upload`
 * `{ status, code, message }` (415 a type Atlas does not import; 422 a file whose content is not
 * the type its name says, a picture Atlas cannot store, or a text or pictures larger than a
 * document may hold). Nothing here logs or echoes the file's name or content.
 */

const DOC = "doc";
const SCHEMA_VERSION = assetKind(DOC).schemaVersion;
const KEYS = ["actor", "folderId", "fileName", "bytes", "requestId"];
/** The largest file kept as an import source: one stored object (asset_bytes, migration 028). */
export const MAX_IMPORT_SOURCE_BYTES = 16 * 1024 * 1024;
const FAIL_CLOSED = new Set([
  "authentication-required",
  "policy-unavailable",
  "capacity-exceeded",
]);

/** The file types the import accepts, by lower-case extension. */
export const FILE_IMPORT_TYPES = Object.freeze({
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
});

export const FILE_IMPORT_MESSAGES = Object.freeze({
  unsupported: "Atlas imports PDF, Word, PowerPoint and Excel files.",
  unreadable:
    "The file's content is not the PDF, Word, PowerPoint or Excel file its name says.",
  picture: "A picture in the file is not one Atlas can store.",
  tooLarge: "The converted file is larger than a document may hold.",
  sourceTooLarge: "Atlas imports files of at most 16 MiB.",
});

function refusal(status, code, message) {
  const failure = new StoreError("invalid-upload");
  failure.upload = { status, code, message };
  return failure;
}

/** The media type of `fileName` by its extension, else null. */
export function fileImportType(fileName) {
  const dot = fileName.lastIndexOf(".");
  if (dot <= 0) return null;
  return Object.hasOwn(FILE_IMPORT_TYPES, fileName.slice(dot + 1).toLowerCase())
    ? FILE_IMPORT_TYPES[fileName.slice(dot + 1).toLowerCase()]
    : null;
}

export function createFileImportServices(config) {
  const {
    convertService,
    byteStore,
    readSlots = createReadSlots(),
    fetchFile,
    describeFailure,
    jobTimers,
    jobLimits,
    ...rest
  } = config ?? {};
  if (
    typeof convertService?.convert !== "function" ||
    typeof byteStore?.put !== "function" ||
    typeof byteStore?.chunks !== "function"
  )
    throw new Error("File import requires a convert service and a byte store.");
  const c = createServiceContext(rest),
    sources = createSourceSelection({ ...rest, context: c });

  function allowed(decision) {
    if (decision.allowed) return true;
    if (FAIL_CLOSED.has(decision.code)) requireDecision(decision);
    return false;
  }

  /** The folder: visible (else 404) and open to document creation (else 403). */
  async function target(tx, actor, state, folderId) {
    const resource = { kind: "folder", id: folderId };
    const facts = await c.load(tx, actor, state, "folder.read", resource);
    c.decide(facts, actor, state.now, "folder.read", resource);
    if (
      !allowed(
        evaluatePolicy({
          facts,
          actor,
          now: state.now,
          action: "document.create",
          resource,
          operation: { contentValidated: true },
        }),
      )
    )
      throw new StoreError("forbidden");
  }

  async function authorize({ actor, folderId }) {
    requireUuid(folderId);
    await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      await target(tx, actor, state, folderId);
    });
  }

  /** Each picture's checked bytes, within the per-image and per-document caps. */
  function checkedPictures(pictures, textBytes) {
    const maxClosure = (c.settings.limits ?? FACTS_LIMITS).maxClosureBytes;
    const maxBytes = Math.min(DEFAULT_MAX_IMAGE_BYTES, maxClosure);
    let total = textBytes;
    return pictures.map((picture) => {
      const checked = validateImageUpload({
        bytes: picture.bytes,
        declaredType: picture.mediaType,
        maxBytes,
      });
      if (!checked.ok)
        throw refusal(422, "validation-failed", FILE_IMPORT_MESSAGES.picture);
      total += checked.byteLength;
      if (total > maxClosure)
        throw refusal(422, "validation-failed", FILE_IMPORT_MESSAGES.tooLarge);
      return { ...picture, checked };
    });
  }

  async function importFile(input) {
    closedInput(input, KEYS);
    const { actor, folderId, fileName, bytes, requestId } = input;
    requireUuid(folderId);
    if (
      typeof fileName !== "string" ||
      !fileName.length ||
      !(bytes instanceof Uint8Array)
    )
      throw new StoreError("invalid-input");
    const mediaType = fileImportType(fileName);
    if (!mediaType)
      throw refusal(
        415,
        "unsupported-media-type",
        FILE_IMPORT_MESSAGES.unsupported,
      );
    if (bytes.length > MAX_IMPORT_SOURCE_BYTES)
      throw refusal(
        413,
        "request-too-large",
        FILE_IMPORT_MESSAGES.sourceTooLarge,
      );
    await authorize({ actor, folderId });

    let answer;
    try {
      answer = await convertService.convert({ fileName, mediaType, bytes });
    } catch (error) {
      // The request was refused before it left: the content is not the type its name says
      // (or the name is not one the protocol carries). Nothing else is the caller's file.
      if (error?.name === "ConvertError" && error.code === "invalid-request")
        throw refusal(
          422,
          "validation-failed",
          FILE_IMPORT_MESSAGES.unreadable,
        );
      throw error;
    }

    const assetIds = new Map(
      answer.pictures.map((picture) => [picture.id, randomUUID()]),
    );
    const draft = importedDocument(answer, { fileName, assetIds });
    const textBytes = Buffer.byteLength(draft.text, "utf8");
    if (textBytes > assetKind(DOC).maxBytes)
      throw refusal(422, "validation-failed", FILE_IMPORT_MESSAGES.tooLarge);
    const pictures = checkedPictures(draft.pictures, textBytes);

    const captured = await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      return sources.capture(tx, {
        actor,
        state,
        selections: [],
        completion: { kind: DOC, yamlText: draft.text },
        overlay: () => sources.ownArea(tx, actor, state, folderId),
        references: { documentId: null, excludePrivate: true, parentPins: [] },
      });
    });
    const handle = await sources.inspect(captured, {
      kind: DOC,
      yamlText: draft.text,
    });
    const id = randomUUID();
    const created = await c.store.transaction(async (tx) => {
      const state = await c.authenticate(tx, actor);
      await sources.load(
        tx,
        actor,
        state,
        "document.create",
        { kind: "folder", id: folderId },
        { contentValidated: true },
      );
      if (!(await kindsPlaceable(tx, c, state, folderId, [DOC])))
        throw new StoreError("invalid-input");
      const data = sources.get(handle);
      if (data.documentIds.length)
        await lockSourceDocuments(c, tx, data.documentIds, actor, state);
      await sources.recheck(tx, { actor, state, prepared: handle });
      for (const picture of pictures) {
        const objectKey = newObjectKey();
        await tx.assets.createValidated({
          id: picture.assetId,
          objectKey,
          contentHash: picture.checked.contentHash,
          byteLength: picture.checked.byteLength,
          contentType: picture.checked.contentType,
        });
        await byteStore.put(tx, objectKey, picture.bytes);
      }
      const d = await tx.documents.createWithRevision({
        id,
        folderId,
        ownerId: actor.id,
        title: draft.title,
        kind: DOC,
        visibility: "private",
        revision: {
          sourceBytes: exactSource(draft.text),
          actorId: actor.id,
          schemaVersion: SCHEMA_VERSION,
          rendererVersion: CONTENT_RENDERER,
          summary: "",
          kind: "import",
          valid: data.valid === true,
          diagnostics: data.diagnostics,
          reviewBasePublicationId: null,
          dependencies: data.dependencies,
          overrideBases: data.overrideBases ?? [],
          manifest: data.manifest.version === 2 ? data.manifest : undefined,
          assetIds: pictures.map((picture) => picture.assetId),
        },
        audit: commandAudit(actor, "document.create", requestId),
      });
      // RS-34 D2: the uploaded file, kept beside the draft and linked to no revision.
      const sourceKey = newObjectKey();
      const sourceAsset = await tx.assets.createValidated({
        objectKey: sourceKey,
        contentHash: `sha256:${createHash("sha256").update(bytes).digest("hex")}`,
        byteLength: bytes.length,
        contentType: mediaType,
      });
      await byteStore.put(tx, sourceKey, bytes);
      await tx.importSources.put({
        documentId: d.id,
        assetId: sourceAsset.id,
        fileName,
        mediaType,
        createdBy: actor.id,
      });
      await fileIntoMedia(tx, {
        documentId: d.id,
        revisionId: d.headRevisionId,
        pictures: pictures.map((picture) => ({
          assetId: picture.assetId,
          name: null,
        })),
        createdBy: actor.id,
        createdAt: new Date(state.now).toISOString(),
      });
      // Prove the inserted record under ordinary private authoring policy before commit.
      await sources.load(tx, actor, state, "document.write", {
        kind: "document",
        id: d.id,
      });
      return d;
    });
    return {
      documentId: created.id,
      revisionId: created.headRevisionId,
      title: draft.title,
      report: draft.report,
    };
  }

  async function source(input) {
    closedInput(input, ["actor", "documentId", "signal"]);
    const { actor, documentId, signal } = input;
    requireUuid(documentId);
    const found = await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      const resource = { kind: "document", id: documentId };
      try {
        // The draft is the document's head revision: whoever may read the head reads the
        // file it came from. A reader of a publication only reads that revision, not the draft.
        const facts = await c.load(tx, actor, state, "document.read", resource);
        const head = facts.documents[documentId]?.headRevisionId;
        if (!head) throw new StoreError("not-found");
        c.decide(facts, actor, state.now, "document.read", {
          ...resource,
          revisionId: head,
        });
      } catch (error) {
        // A refusal is the 404 of a missing source; a fact failure stays infrastructure.
        if (
          error instanceof StoreError &&
          !INFRASTRUCTURE.has(error.code) &&
          error.code !== "policy-unavailable"
        )
          throw new StoreError("not-found");
        throw error;
      }
      const record = await tx.importSources.get(documentId);
      if (!record) throw new StoreError("not-found");
      return { record, asset: await tx.assets.get(record.assetId) };
    });
    const byteLength = Number(found.asset.byteLength);
    if (!Number.isSafeInteger(byteLength) || byteLength < 1)
      throw new StoreError("unavailable");
    const release = await readSlots.acquire(actor?.id, signal);
    async function* body() {
      try {
        yield* byteStore.chunks(found.asset.objectKey, byteLength);
      } finally {
        release();
      }
    }
    return {
      fileName: found.record.fileName,
      mediaType: found.record.mediaType,
      contentHash: found.asset.contentHash,
      byteLength,
      body: body(),
      release,
    };
  }

  const jobs =
    typeof describeFailure === "function"
      ? createFileImportJobs({
          context: c,
          authorize,
          importFile,
          fileImportType,
          maxBytes: MAX_IMPORT_SOURCE_BYTES,
          unavailable: () =>
            convertService.configured === true
              ? undefined
              : convertSetupError(
                  convertService.status === "invalid"
                    ? "config-invalid"
                    : "not-configured",
                ),
          fetchFile,
          describeFailure,
          ...(jobTimers ? { timers: jobTimers } : {}),
          ...(jobLimits ? { limits: jobLimits } : {}),
        })
      : undefined;

  return Object.freeze({
    available: () => convertService.configured === true,
    authorize,
    importFile,
    source,
    ...(jobs
      ? { start: jobs.start, status: jobs.status, idle: jobs.idle }
      : {}),
  });
}
