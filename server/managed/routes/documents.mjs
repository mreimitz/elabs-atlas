import { defineRoutes } from "./table.mjs";
import {
  invalid,
  keyedSaveError,
  keyedWriteError,
  paginate,
  protectedRead,
  protectedWrite,
  queryValue,
  writeError,
} from "./domain.mjs";
import { tableRowsError } from "./table-rows.mjs";
import { TableRowsError } from "../table-rows.mjs";

/**
 * Document command bodies: 4 MiB. The content service bounds one revision's
 * YAML source (G-CAPACITY document-size decision; see content-services);
 * the rest is headroom for JSON escaping and dependency selections.
 */
export const DOCUMENT_BODY_BYTES = 4 * 1024 * 1024;

/** PATCH /api/v1/documents/{id} carries only {title}: 16 KiB. */
export const DOCUMENT_RENAME_BODY_BYTES = 16 * 1024;

const page = { cursor: queryValue.cursor, limit: queryValue.limit };

/**
 * GET /api/v1/documents?view=mine|shared-drafts[&folderId]: authoring
 * documents. `mine` is the caller's private documents; `shared-drafts` is
 * shared documents the caller may author. The `query` text filter is not
 * implemented yet and is refused as 400 instead of being silently ignored.
 */
const listDocuments = protectedRead(
  {
    query: {
      ...page,
      view: queryValue.oneOf("mine", "shared-drafts"),
      folderId: queryValue.uuid,
      query: () => {
        throw invalid();
      },
    },
    required: ["view"],
  },
  async ({ actor, query, reads }) => {
    const filters = { view: query.view, folderId: query.folderId ?? null };
    return {
      body: await paginate({
        actor,
        reads,
        purpose: "documents.list",
        filters,
        query,
        list: ({ position, limit }) =>
          reads.listDocuments({ actor, ...filters, position, limit }),
      }),
    };
  },
);

/** `?include=design`, the one extra a document read takes (at most once); else 400. */
const documentInclude = (value) => {
  if (value !== "design") throw invalid();
  return value;
};

/**
 * GET /api/v1/documents/{documentId}: authoring document with its ETag. DG-611 (milestone 6):
 * with `?include=design` also its design and where it comes from. That form has no ETag: a
 * folder's design changes without the document, and the document's tag would not say so.
 */
const getDocument = protectedRead(
  { query: { include: documentInclude } },
  async ({ actor, params, query, reads }) => {
    // DG-543: a whiteboard retired by a merge answers the board it went into (`id` names it).
    const { value, etag } = await reads.getDocument({
      actor,
      documentId: params.documentId,
      forward: true,
    });
    if (query.include === undefined) return { body: value, etag };
    const design = await reads.getDocumentDesign({ actor, document: value });
    return { body: { ...value, design } };
  },
);

/** GET /api/v1/documents/{documentId}/revisions: newest-first history page. */
const listRevisions = protectedRead(
  { query: page },
  async ({ actor, params, query, reads }) => ({
    body: await paginate({
      actor,
      reads,
      purpose: "revisions.list",
      filters: { documentId: params.documentId },
      query,
      list: ({ position, limit }) =>
        reads.listRevisions({
          actor,
          documentId: params.documentId,
          position,
          limit,
        }),
    }),
  }),
);

/**
 * GET /api/v1/documents/{documentId}/revisions/{revisionId}: exact YAML. DG-338: conditional,
 * under the tag of its body (the author's current display name is part of it).
 */
const getRevision = protectedRead(
  { conditional: true },
  async ({ actor, params, reads }) => ({
    body: await reads.getRevision({
      actor,
      documentId: params.documentId,
      revisionId: params.revisionId,
    }),
  }),
);

/**
 * POST /api/v1/documents: CreateDocument (shared). 201 Document, no ETag.
 * DG-504: an optional Idempotency-Key, DG-343's `content.create` key; a
 * repeat answers the first document, read again as the caller.
 */
const createDocument = protectedWrite(
  { status: 201, idempotency: "optional", mapError: keyedWriteError },
  async ({ actor, body, requestId, writes, idempotencyKey }) => {
    const { value } = await writes.createDocument({
      actor,
      input: body,
      requestId,
      ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
    });
    return { body: value };
  },
);

/**
 * POST /api/v1/documents/{documentId}/revisions: SaveRevision under the
 * document If-Match. 201 Revision with the updated document ETag.
 * DG-534: an optional Idempotency-Key, DG-343's `content.save` key. A repeat
 * with the same key and body replays the first revision (before the If-Match
 * check, so a retry after a lost answer is never a stale save); the same key
 * with another body is 409 idempotency-conflict. A keyed replay reports a
 * past outcome and writes nothing, so it answers through history read, not
 * the save's write check (lead decision 2026-12-06, DG-534).
 */
const saveRevision = protectedWrite(
  {
    status: 201,
    ifMatch: "required",
    idempotency: "optional",
    mapError: keyedSaveError,
  },
  async ({
    actor,
    params,
    body,
    ifMatch,
    requestId,
    writes,
    idempotencyKey,
  }) => {
    const { value, etag } = await writes.saveRevision({
      actor,
      documentId: params.documentId,
      input: body,
      ifMatch,
      requestId,
      ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
    });
    return { body: value, etag };
  },
);

/**
 * PATCH /api/v1/documents/{documentId}: renameDocument under the document
 * If-Match, 200 Document with its new ETag. Only a current writer may rename
 * (else 404, like an unknown or deleted document). Audited as `document.rename`.
 */
const renameDocument = protectedWrite(
  { ifMatch: "required" },
  async ({ actor, params, body, ifMatch, requestId, writes }) => {
    const { value, etag } = await writes.renameDocument({
      actor,
      documentId: params.documentId,
      input: body,
      ifMatch,
      requestId,
    });
    return { body: value, etag };
  },
);

/** The two chart commands of DG-574 carry IDs at most: 16 KiB. */
export const OWNED_CHART_BODY_BYTES = 16 * 1024;

/**
 * POST /api/v1/documents/{documentId}/local-copy: makeLocalCopy (DG-574), a
 * new chart of `parentDocumentId` with the text of one revision of this chart.
 * 201 Document, no ETag, as createDocument. Audited as `document.create`.
 */
const makeLocalCopy = protectedWrite(
  { status: 201 },
  async ({ actor, params, body, requestId, writes }) => {
    const { value } = await writes.makeLocalCopy({
      actor,
      documentId: params.documentId,
      input: body,
      requestId,
    });
    return { body: value };
  },
);

/**
 * POST /api/v1/documents/{documentId}/copy: copyWhiteboard (DG-542), the
 * board copied into the caller's Personal area with its own pictures and
 * charts. 201 Document, no ETag, as the other copies. Audited as `copy.create`.
 */
const copyWhiteboard = protectedWrite(
  { status: 201 },
  async ({ actor, params, body, requestId, writes }) => {
    const { value } = await writes.copyWhiteboard({
      actor,
      documentId: params.documentId,
      input: body,
      requestId,
    });
    return { body: value };
  },
);

/**
 * POST /api/v1/documents/{documentId}/new-document: createFromTemplate
 * (DG-557), a document, story or whiteboard made from the template with this
 * ID, with its own copies of the template's charts. 201 Document naming the
 * template's publication, no ETag. An optional Idempotency-Key as on the other
 * creates. Audited as `document.create`, naming the template.
 */
const createFromTemplate = protectedWrite(
  { status: 201, idempotency: "optional", mapError: keyedWriteError },
  async ({ actor, params, body, requestId, writes, idempotencyKey }) => {
    const { value } = await writes.createFromTemplate({
      actor,
      templateDocumentId: params.documentId,
      input: body,
      requestId,
      ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
    });
    return { body: value };
  },
);

/**
 * POST /api/v1/documents/{documentId}/move-to-library: moveToLibrary (DG-574)
 * under the chart's If-Match, 200 Document with its new ETag. Audited as
 * `document.library.move`; advances the policy epoch.
 */
const moveToLibrary = protectedWrite(
  { ifMatch: "required" },
  async ({ actor, params, body, ifMatch, requestId, writes }) => {
    const { value, etag } = await writes.moveToLibrary({
      actor,
      documentId: params.documentId,
      input: body,
      ifMatch,
      requestId,
    });
    return { body: value, etag };
  },
);

/**
 * POST /api/v1/workbooks: createWorkbook (DG-587), a workbook and its tables
 * together. 201 `{ document, tables }`, no ETag, as createDocument; an optional
 * Idempotency-Key is the content create's. Audited as `document.create`.
 */
const createWorkbook = protectedWrite(
  { status: 201, idempotency: "optional", mapError: keyedWriteError },
  async ({ actor, body, requestId, writes, idempotencyKey }) => {
    const { value } = await writes.createWorkbook({
      actor,
      input: body,
      requestId,
      ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
    });
    return { body: value };
  },
);

/** GET /api/v1/documents/{documentId}/tables: describeTables (DG-587). */
const describeTables = protectedRead(
  { services: ["writes"], mapError: writeError },
  async ({ actor, params, writes }) => ({
    body: await writes.describeTables({
      actor,
      documentId: params.documentId,
    }),
  }),
);

/** POST /api/v1/documents/{documentId}/tables: addTables (DG-587), 201. */
const addTables = protectedWrite(
  { status: 201 },
  async ({ actor, params, body, requestId, writes }) => {
    const { value } = await writes.addTables({
      actor,
      documentId: params.documentId,
      input: body,
      requestId,
    });
    return { body: value };
  },
);

/**
 * POST /api/v1/documents/{documentId}/template: saveTableTemplate (DG-587), a table or a
 * workbook saved as a template in the caller's Personal folder. 201 Document, as createDocument.
 * It reads example rows, so a refusal of the rows is answered as the rows routes answer it.
 */
const saveTableTemplate = protectedWrite(
  {
    status: 201,
    idempotency: "optional",
    mapError: (error) =>
      error instanceof TableRowsError
        ? tableRowsError(error)
        : keyedWriteError(error),
  },
  async ({ actor, params, body, requestId, writes, idempotencyKey }) => {
    const { value } = await writes.saveTableTemplate({
      actor,
      documentId: params.documentId,
      input: body,
      requestId,
      ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
    });
    return { body: value };
  },
);

/** GET /api/v1/table-templates: ownTableTemplates (DG-587), the caller's own templates. */
const ownTableTemplates = protectedRead(
  { services: ["writes"], mapError: writeError },
  async ({ actor, writes }) => ({
    body: await writes.ownTableTemplates({ actor }),
  }),
);

/** A command on one table under its If-Match (DG-587); the answer's ETag is of what it answers. */
const tableCommand = (name) =>
  protectedWrite(
    { ifMatch: "required" },
    async ({ actor, params, body, ifMatch, requestId, writes }) => {
      const { value, etag } = await writes[name]({
        actor,
        documentId: params.tableId,
        input: body,
        ifMatch,
        requestId,
      });
      return { body: value, etag };
    },
  );

/** PUT /api/v1/documents/{id}/owner carries only {owner}: 16 KiB. */
export const DOCUMENT_OWNER_BODY_BYTES = 16 * 1024;

/**
 * PUT /api/v1/documents/{documentId}/owner: setDocumentOwner (DG-73) under
 * the document If-Match, 200 Document with its new ETag. Only a current
 * owner of the document's folder may reassign a shared document, and only to
 * an eligible employee who can already read that folder; the owner change
 * never widens access. Every refusal that would reveal the document (unknown,
 * deleted, private, unreadable, caller without folder ownership, assignee not
 * eligible or without access) is the same non-leaking 404. Stale If-Match is
 * 412 (also for the loser of two concurrent changes), a directory outage 503.
 * Audited as `document.owner.manage`; advances the policy epoch.
 */
const setDocumentOwner = protectedWrite(
  { ifMatch: "required" },
  async ({ actor, params, body, ifMatch, requestId, writes }) => {
    const { value, etag } = await writes.setDocumentOwner({
      actor,
      documentId: params.documentId,
      input: body,
      ifMatch,
      requestId,
    });
    return { body: value, etag };
  },
);

/**
 * GET /api/v1/documents/{documentId}/owner: getDocumentOwner (DG-276), the
 * shared document's owner `{documentId, ownerId}` with the document ETag that
 * setDocumentOwner needs, for whoever may change the owner: a current owner
 * of its folder, or the document's own owner while they can read the folder
 * (in Public a reader, whom the authoring read refuses). Everyone else, and
 * an unknown, deleted or private document, gets the same non-leaking 404.
 */
const getDocumentOwner = protectedRead(
  { services: ["writes"], mapError: writeError },
  async ({ actor, params, writes }) => {
    const { value, etag } = await writes.getDocumentOwner({
      actor,
      documentId: params.documentId,
    });
    return { body: value, etag };
  },
);

/** Document and history reads plus create/save commands (DG-57 step 2). */
export const documentRoutes = defineRoutes([
  {
    name: "documents-list",
    method: "GET",
    path: "/api/v1/documents",
    handler: listDocuments,
  },
  {
    name: "documents-get",
    method: "GET",
    path: "/api/v1/documents/{documentId}",
    handler: getDocument,
  },
  {
    name: "documents-rename",
    method: "PATCH",
    path: "/api/v1/documents/{documentId}",
    maxBodyBytes: DOCUMENT_RENAME_BODY_BYTES,
    handler: renameDocument,
  },
  {
    name: "documents-owner-get",
    method: "GET",
    path: "/api/v1/documents/{documentId}/owner",
    handler: getDocumentOwner,
  },
  {
    name: "documents-owner-set",
    method: "PUT",
    path: "/api/v1/documents/{documentId}/owner",
    maxBodyBytes: DOCUMENT_OWNER_BODY_BYTES,
    handler: setDocumentOwner,
  },
  {
    name: "documents-local-copy",
    method: "POST",
    path: "/api/v1/documents/{documentId}/local-copy",
    maxBodyBytes: OWNED_CHART_BODY_BYTES,
    handler: makeLocalCopy,
  },
  {
    name: "documents-copy",
    method: "POST",
    path: "/api/v1/documents/{documentId}/copy",
    maxBodyBytes: OWNED_CHART_BODY_BYTES,
    handler: copyWhiteboard,
  },
  {
    name: "documents-from-template",
    method: "POST",
    path: "/api/v1/documents/{documentId}/new-document",
    maxBodyBytes: OWNED_CHART_BODY_BYTES,
    handler: createFromTemplate,
  },
  {
    name: "documents-move-to-library",
    method: "POST",
    path: "/api/v1/documents/{documentId}/move-to-library",
    maxBodyBytes: OWNED_CHART_BODY_BYTES,
    handler: moveToLibrary,
  },
  {
    name: "workbooks-create",
    method: "POST",
    path: "/api/v1/workbooks",
    maxBodyBytes: DOCUMENT_BODY_BYTES,
    handler: createWorkbook,
  },
  {
    name: "table-templates",
    method: "GET",
    path: "/api/v1/table-templates",
    handler: ownTableTemplates,
  },
  {
    name: "documents-template",
    method: "POST",
    path: "/api/v1/documents/{documentId}/template",
    maxBodyBytes: OWNED_CHART_BODY_BYTES,
    handler: saveTableTemplate,
  },
  {
    name: "documents-tables",
    method: "GET",
    path: "/api/v1/documents/{documentId}/tables",
    handler: describeTables,
  },
  {
    name: "documents-tables-add",
    method: "POST",
    path: "/api/v1/documents/{documentId}/tables",
    maxBodyBytes: DOCUMENT_BODY_BYTES,
    handler: addTables,
  },
  {
    name: "tables-workbook",
    method: "POST",
    path: "/api/v1/tables/{tableId}/workbook",
    maxBodyBytes: DOCUMENT_BODY_BYTES,
    handler: tableCommand("workbookAroundTable"),
  },
  {
    name: "tables-stand-alone",
    method: "POST",
    path: "/api/v1/tables/{tableId}/stand-alone",
    maxBodyBytes: OWNED_CHART_BODY_BYTES,
    handler: tableCommand("tableStandAlone"),
  },
  {
    name: "documents-create",
    method: "POST",
    path: "/api/v1/documents",
    maxBodyBytes: DOCUMENT_BODY_BYTES,
    handler: createDocument,
  },
  {
    name: "revisions-create",
    method: "POST",
    path: "/api/v1/documents/{documentId}/revisions",
    maxBodyBytes: DOCUMENT_BODY_BYTES,
    handler: saveRevision,
  },
  {
    name: "revisions-list",
    method: "GET",
    path: "/api/v1/documents/{documentId}/revisions",
    handler: listRevisions,
  },
  {
    name: "revisions-get",
    method: "GET",
    path: "/api/v1/documents/{documentId}/revisions/{revisionId}",
    handler: getRevision,
  },
]);
