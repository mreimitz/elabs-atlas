import { randomUUID } from "node:crypto";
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
import { fileIntoMedia } from "./asset-services.mjs";
import { importedDocument } from "./convert-import.mjs";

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
 *   Media as "Picture N". Returns `{ documentId, revisionId, title, report }`; the report is
 *   answered once and not stored. The source file itself is never stored (RS-34 decision D2 is
 *   open: until the owner decides, nothing of the upload but the draft and its pictures stays).
 *
 * Refusals that name the file, not a defect: StoreError `invalid-upload` with `upload`
 * `{ status, code, message }` (415 a type Atlas does not import; 422 a file whose content is not
 * the type its name says, a picture Atlas cannot store, or a text or pictures larger than a
 * document may hold). Nothing here logs or echoes the file's name or content.
 */

const DOC = "doc";
const SCHEMA_VERSION = assetKind(DOC).schemaVersion;
const KEYS = ["actor", "folderId", "fileName", "bytes", "requestId"];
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
  const { convertService, byteStore, ...rest } = config ?? {};
  if (
    typeof convertService?.convert !== "function" ||
    typeof byteStore?.put !== "function"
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

  return Object.freeze({
    available: () => convertService.configured === true,
    authorize,
    importFile,
  });
}
