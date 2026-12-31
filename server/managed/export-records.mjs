import { randomUUID } from "node:crypto";
import { StoreError } from "./store-errors.mjs";
import { commandAudit, createServiceContext } from "./service-context.mjs";
import { requireUuid } from "./facts.mjs";
import { assetKind } from "./asset-kinds.mjs";
import {
  createSourceSelection,
  requireAuthoring,
} from "./source-selection.mjs";
import { createDocumentResolution } from "./document-resolution.mjs";
import { boundedYaml, frontMatterOf } from "./document-inspection.mjs";
import { rowsCause } from "./table-row-services.mjs";
import { STORY_ID } from "./story-envelope.mjs";
import { storyStamp } from "./story-stamp.mjs";
import { validateManagedModel } from "./projections.mjs";
import {
  MAX_EXPORT_PARTS,
  exportPartList,
  exportPartSet,
  samePartSet,
} from "./export-record-parts.mjs";

/**
 * DG-141 step 1: the export record. Before the browser hands over a branded
 * PDF or a flattened Markdown file it asks the server to record the export;
 * no record, no file. The record is audit evidence, not a control: downloads
 * stay ungoverned, and only operators read records (database and backups;
 * there is no read or list API).
 *
 * `record({actor, documentId, input, requestId})`:
 *
 * - `input` is exactly `{acknowledgeUngoverned: true, format, audience,
 *   revisionId | publicationId, parts, partsView?}`; anything else is
 *   `invalid-input`. `partsView` is the references view the browser rendered
 *   (`live` by default; `pinned` for a revision, `approved` for a
 *   publication).
 * - The document is resolved again as the person, with the DG-137 resolver
 *   exactly as the references routes resolve it (outside the write
 *   transaction, as the visit route does). A document or publication the
 *   person cannot read, or a publication of another document, is
 *   `not-found`.
 * - Inside one write transaction: the session is rechecked (a read-only
 *   session is refused), the `export.create` policy decides (acknowledged as
 *   ungoverned, read scope as the person: the revision directly, or the
 *   publication's revision through the publication), and the exported
 *   revision's front matter gives the audience (`customer`, otherwise
 *   `internal`) and the customer it names. An `audience` that differs from
 *   the front matter is `invalid-input`. The server's own part set
 *   (`exportPartSet` of the embeds and, DG-145, the `ws/` images; the same
 *   set for both audiences) must equal `parts`;
 *   otherwise `export-parts-changed` and nothing is written. A resolution of
 *   more than 2000 parts is `invalid-input`. Then the record row, its parts and one
 *   `export.record` audit row are written together.
 *
 * DG-58: a diagram download (`png`, `svg`, `html`: the picture, Copy as
 * PNG, the interactive page) is recorded the same way, with
 * `{acknowledgeUngoverned: true, format, revisionId | publicationId}` and
 * nothing else. Its document is a `closure` kind (diagram, component,
 * catalog entry; any other kind is `invalid-input`); it draws from its
 * revision's own pins, so the record is `pinned` (a revision) or `approved`
 * (a publication), `internal`, and lists no parts. The browser does not wait
 * for it: a failed record never holds the download back (owner decision
 * 2026-10-27).
 *
 * DG-560: a chart download is recorded exactly as a diagram's. A chart draws
 * from its own data and pins nothing, so it lists no parts either. It may also
 * be a `pdf`, the browser's print of the one drawing: a `pdf` without
 * `audience`, `parts` and `partsView` is such a download, and for any kind but
 * a chart it is `invalid-input`.
 *
 * DG-591: a table's or a workbook's download is recorded with
 * `{acknowledgeUngoverned: true, format, audience, columns, view?}`: a body
 * with `columns` and without a source, for `html`, `xlsx`, `csv` or `pdf`.
 * The plan (table-downloads.mjs `planIn`) is decided again inside the write
 * transaction, so the evidence kept (`exports.download_plan`: tables,
 * columns, what stayed out and why, row counts; never a cell) is the
 * server's, not the browser's. The record names what this person read: the
 * document's head revision, or its publication. It is `live` and lists no
 * parts. Any other kind is `invalid-input`.
 *
 * Browser sessions only: a personal API key is `not-found`.
 */
export const EXPORT_RECORD_AUDIT_ACTION = "export.record";
const FORMATS = ["pdf", "markdown"],
  PICTURE_FORMATS = ["png", "svg", "html"],
  PICTURE_KEYS = new Set([
    "acknowledgeUngoverned",
    "format",
    "revisionId",
    "publicationId",
  ]),
  DOWNLOAD_KEYS = new Set([
    "acknowledgeUngoverned",
    "format",
    "audience",
    "columns",
    "view",
  ]),
  AUDIENCES = ["internal", "customer"],
  PART_VIEWS = {
    revision: ["live", "pinned"],
    publication: ["live", "approved"],
  },
  INPUT_KEYS = new Set([
    "acknowledgeUngoverned",
    "format",
    "audience",
    "revisionId",
    "publicationId",
    "parts",
    "partsView",
  ]),
  MAX_CUSTOMER = 256;

const invalidInput = () => new StoreError("invalid-input");

function plain(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype ||
      Object.getPrototypeOf(value) === null)
  );
}

/**
 * DG-591: the plan request of a table's or a workbook's download record, or
 * null when `input` is not one. `downloadInput` (table-downloads.mjs) checks
 * its values once the document's kind is known.
 */
export function downloadRecordInput(input) {
  if (!plain(input) || !Object.hasOwn(input, "columns")) return null;
  if (input.acknowledgeUngoverned !== true) throw invalidInput();
  for (const key of Object.keys(input))
    if (!DOWNLOAD_KEYS.has(key)) throw invalidInput();
  const { acknowledgeUngoverned: _, ...request } = input;
  return request;
}

/** The strict request body, normalized. */
export function exportRecordInput(input) {
  if (!plain(input)) throw invalidInput();
  for (const key of Object.keys(input))
    if (!INPUT_KEYS.has(key)) throw invalidInput();
  if (input.acknowledgeUngoverned !== true) throw invalidInput();
  const picture =
    PICTURE_FORMATS.includes(input.format) ||
    (input.format === "pdf" &&
      Object.keys(input).every((key) => PICTURE_KEYS.has(key)));
  if (picture) {
    for (const key of Object.keys(input))
      if (!PICTURE_KEYS.has(key)) throw invalidInput();
  } else if (
    !FORMATS.includes(input.format) ||
    !AUDIENCES.includes(input.audience)
  )
    throw invalidInput();
  const byRevision = Object.hasOwn(input, "revisionId"),
    byPublication = Object.hasOwn(input, "publicationId");
  if (byRevision === byPublication) throw invalidInput();
  const kind = byRevision ? "revision" : "publication";
  let sourceId;
  try {
    sourceId = requireUuid(byRevision ? input.revisionId : input.publicationId);
  } catch {
    throw invalidInput();
  }
  if (picture)
    return {
      format: input.format,
      audience: "internal",
      picture: true,
      kind,
      revisionId: byRevision ? sourceId.toLowerCase() : null,
      publicationId: byPublication ? sourceId.toLowerCase() : null,
      partsView: byRevision ? "pinned" : "approved",
      parts: [],
    };
  // An absent partsView is `live`; a present one is one of the view's names
  // (null included is refused).
  const partsView = Object.hasOwn(input, "partsView")
    ? input.partsView
    : "live";
  if (!PART_VIEWS[kind].includes(partsView)) throw invalidInput();
  let parts;
  try {
    parts = exportPartList(input.parts);
  } catch {
    throw invalidInput();
  }
  return {
    format: input.format,
    audience: input.audience,
    picture: false,
    kind,
    revisionId: byRevision ? sourceId.toLowerCase() : null,
    publicationId: byPublication ? sourceId.toLowerCase() : null,
    partsView,
    parts,
  };
}

/**
 * Audience and customer from a revision's text. A missing, unreadable or
 * unknown `audience` is `internal`; `customer` is the front matter's text,
 * trimmed and cut to 256 characters, or null when it is absent, not text,
 * empty or holds a control character. DG-443: a front matter past the YAML
 * write bounds (document-inspection.mjs `boundedYaml`) is unreadable, so never
 * parsed: `internal`, no customer.
 */
export function exportFrontMatter(text) {
  const front = typeof text === "string" ? frontMatterOf(text) : null;
  const read = front?.yaml != null ? boundedYaml(front.yaml) : null;
  const value = read?.ok && plain(read.value) ? read.value : {};
  const audience = value.audience === "customer" ? "customer" : "internal";
  let customer = null;
  if (typeof value.customer === "string") {
    const trimmed = value.customer.trim();
    // eslint-disable-next-line no-control-regex
    if (trimmed && !/[\u0000-\u001f\u007f-\u009f]/u.test(trimmed))
      customer = [...trimmed].slice(0, MAX_CUSTOMER).join("").trimEnd();
  }
  return { audience, customer: customer || null };
}

/**
 * DG-386: the stamp word a story's front matter names (`stamp: Draft`), as the compiler draws
 * it on every slide, or null when there is none or it is not one line of text within budget
 * (the compiler refuses such a story, so a drawn PDF never has one).
 */
export function exportStamp(text) {
  const front = typeof text === "string" ? frontMatterOf(text) : null;
  const read = front?.yaml != null ? boundedYaml(front.yaml) : null;
  return read?.ok && plain(read.value) ? storyStamp(read.value.stamp) : null;
}

/** Placeholder statuses an export part keeps; any other placeholder is `restricted`. */
const KEPT_PLACEHOLDER_STATUSES = new Set(["cycle", "too-deep", "over-budget"]);

/**
 * DG-226: the parts of a story PDF, one per planned page in page order (render-jobs.mjs
 * `planRenderPages`), depth 0, named `story`. A drawn scene is `published` with the publication
 * it was read through, or `draft` with its revision when it was read without one; a placeholder
 * page carries only its status (`restricted`, or `cycle`, `too-deep`, `over-budget` as the
 * resolution named it), never an id. DG-575: what a slide places (`placed`, the manifest's
 * `placedAssets`, story-placed-assets.mjs) follows its page at depth 1, and the diagram a placed
 * scene of another story shows at depth 2. A placed asset the person may not read carries only its
 * status (`restricted` for a trashed one); a refused scene inside a placed story has no part.
 */
export function storyPdfParts(plan, placed = null) {
  if (!Array.isArray(plan) || plan.length > MAX_EXPORT_PARTS)
    throw invalidInput();
  const parts = plan.flatMap((page) => [
    pagePart(page),
    ...(placed?.pages.get(page.key)?.parts ?? []),
  ]);
  if (parts.length > MAX_EXPORT_PARTS) throw invalidInput();
  return parts;
}

function pagePart(page) {
  if (page.page === "placeholder")
    return {
      depth: 0,
      name: "story",
      status: KEPT_PLACEHOLDER_STATUSES.has(page.status)
        ? page.status
        : "restricted",
      documentId: null,
      revisionId: null,
      publicationId: null,
    };
  const entry = page.entry ?? {};
  let documentId, revisionId;
  try {
    documentId = requireUuid(entry.documentId).toLowerCase();
    revisionId = requireUuid(entry.revisionId).toLowerCase();
  } catch {
    throw invalidInput();
  }
  let publicationId = null;
  if (entry.publicationId != null)
    try {
      publicationId = requireUuid(entry.publicationId).toLowerCase();
    } catch {
      throw invalidInput();
    }
  return {
    depth: 0,
    name: "story",
    status: publicationId ? "published" : "draft",
    documentId,
    revisionId,
    publicationId,
  };
}

export function createExportRecords(config) {
  const c = config.context ?? createServiceContext(config),
    sources =
      config.sources ?? createSourceSelection({ ...config, context: c }),
    resolution =
      config.resolution ??
      createDocumentResolution({ ...config, context: c, sources });

  /** The references the browser rendered, resolved again as the person. */
  async function resolve(actor, documentId, request) {
    const references =
      request.kind === "publication"
        ? await resolution.publicationReferences({
            actor,
            publicationId: request.publicationId,
            view: request.partsView,
            // DG-557: the parts of the text the browser was answered.
            convertCharts: true,
          })
        : await resolution.revisionReferences({
            actor,
            documentId,
            revisionId: request.revisionId,
            view: request.partsView,
            // DG-557: the parts of the text the browser was answered.
            convertCharts: true,
          });
    if (references.documentId !== documentId) throw new StoreError("not-found");
    return references;
  }

  /**
   * DG-440: read access to every part a story PDF drew, decided again as the person in the
   * record's own transaction (the post-drawing reread runs in its own read transaction, so a
   * grant change committing after it would otherwise still be delivered). Each distinct part
   * once: a part read through a publication is `publication.read` of that publication (which
   * must still be the drawn revision's), a draft part `document.read` of the drawn revision,
   * directly, and authoring of its document, exactly as the manifest read it (source-selection
   * `selected`). A refused part of the story itself is `not-found` (the story became
   * unreadable, as the reread answers); any other refused part is `export-parts-changed`.
   * Infrastructure, budget and session failures propagate unchanged; the caller's transaction
   * rolls back either way, so nothing is recorded.
   */
  async function requireDrawnParts(tx, actor, state, storyId, parts) {
    const decided = new Set();
    for (const part of parts) {
      if (part.documentId === null) continue;
      const key = part.publicationId
        ? `publication:${part.publicationId}`
        : `revision:${part.documentId}:${part.revisionId}`;
      if (decided.has(key)) continue;
      decided.add(key);
      try {
        if (part.publicationId) {
          const resource = { kind: "publication", id: part.publicationId };
          const facts = await c.load(
            tx,
            actor,
            state,
            "publication.read",
            resource,
          );
          c.decide(facts, actor, state.now, "publication.read", resource);
          const p = facts.publications[part.publicationId];
          if (
            p?.revisionId !== part.revisionId ||
            ![p.documentId, p.revisionDocumentId].includes(part.documentId)
          )
            throw new StoreError("not-found");
        } else {
          const resource = {
            kind: "document",
            id: part.documentId,
            revisionId: part.revisionId,
          };
          const facts = await c.load(
            tx,
            actor,
            state,
            "document.read",
            resource,
          );
          c.decide(facts, actor, state.now, "document.read", resource);
          requireAuthoring(facts, actor, state.now, part.documentId);
        }
      } catch (error) {
        if (error instanceof StoreError && error.code === "not-found")
          throw new StoreError(
            part.documentId === storyId ? "not-found" : "export-parts-changed",
          );
        throw error;
      }
    }
  }

  /**
   * DG-58, DG-560: a picture may be recorded of a drawn kind only: a chart (also as a `pdf`) or
   * a `closure` kind (as png, svg or html).
   */
  const drawnPicture = (kind, format) =>
    kind === "chart" ||
    (format !== "pdf" && assetKind(kind)?.references === "closure");

  /**
   * `request` (exportRecordInput's shape) recorded for `documentId` in one write transaction;
   * `pictureOf(kind, format)` says whether a picture of that document kind may be recorded.
   */
  async function write({
    actor,
    documentId,
    request,
    requestId,
    pictureOf = drawnPicture,
  }) {
    const audit = commandAudit(actor, EXPORT_RECORD_AUDIT_ACTION, requestId);
    // A picture lists no parts: nothing to resolve.
    const references = request.picture
      ? null
      : await resolve(actor, documentId, request);
    return c.store.transaction(async (tx) => {
      const state = await c.authenticate(tx, actor);
      // The facts loader takes no `acknowledgeUngoverned` (a decision
      // input only); the policy gets it from `decision` below.
      let resource,
        operation = { render: true };
      if (request.kind === "publication") {
        // The publication's exact source; policy reads the publication's
        // revision through the publication (readScope view "publication").
        const { rows } = await tx.query(
          `SELECT p.revision_document_id, p.revision_id
               FROM public.publications p
              WHERE p.id=$1 AND p.document_id=$2`,
          [request.publicationId, documentId],
        );
        if (rows.length !== 1) throw new StoreError("not-found");
        resource = {
          kind: "document",
          id: rows[0].revision_document_id,
          revisionId: rows[0].revision_id,
        };
        operation = {
          ...operation,
          view: "publication",
          publicationId: request.publicationId,
        };
      } else
        resource = {
          kind: "document",
          id: documentId,
          revisionId: request.revisionId,
        };
      const facts = await c.load(
        tx,
        actor,
        state,
        "export.create",
        resource,
        operation,
      );
      const decision = { ...operation, acknowledgeUngoverned: true };
      c.decide(facts, actor, state.now, "export.create", resource, decision);
      const revision = facts.revisions[resource.revisionId];
      if (
        !revision ||
        revision.documentId !== resource.id ||
        (references && references.revisionId !== resource.revisionId)
      )
        throw new StoreError("not-found");
      let front, parts;
      if (request.picture) {
        // DG-58, DG-560: a drawn kind only; its front matter is not read.
        const { rows } = await tx.query(
          `SELECT kind FROM public.documents WHERE id=$1`,
          [documentId],
        );
        if (rows.length !== 1) throw new StoreError("not-found");
        if (!pictureOf(rows[0].kind, request.format)) throw invalidInput();
        front = { audience: "internal", customer: null };
        parts = [];
      } else {
        front = exportFrontMatter(revision.yaml);
        if (front.audience !== request.audience) throw invalidInput();
        // A private draft may hold up to 2000 directives and include more
        // parts below them: a resolution past MAX_EXPORT_PARTS cannot be
        // recorded (the browser's own exportPartSet refuses it first).
        try {
          parts = exportPartSet(references, { audience: front.audience });
        } catch (error) {
          if (error instanceof RangeError) throw invalidInput();
          throw error;
        }
        if (!samePartSet(parts, request.parts))
          throw new StoreError("export-parts-changed");
      }
      const id = randomUUID(),
        createdAt = new Date(state.now);
      await tx.query(
        `INSERT INTO public.exports
                  (id, document_id, revision_id, subject_id, format, audience,
                   source_kind, parts_view, publication_id,
                   publication_document_id, customer, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          id,
          resource.id,
          resource.revisionId,
          actor.id,
          request.format,
          front.audience,
          request.kind,
          request.partsView,
          request.publicationId,
          request.kind === "publication" ? documentId : null,
          front.customer,
          createdAt,
        ],
      );
      if (parts.length)
        await tx.query(
          `INSERT INTO public.export_parts
                    (export_id, ordinal, depth, name, status, document_id,
                     revision_id, publication_id)
             SELECT $1, p.ordinal, p.depth, p.name, p.status, p.part,
                    p.revision, p.publication
               FROM unnest($2::int[], $3::int[], $4::text[], $5::text[],
                           $6::uuid[], $7::uuid[], $8::uuid[])
                    AS p(ordinal, depth, name, status, part, revision, publication)`,
          [
            id,
            parts.map((_, i) => i),
            parts.map((p) => p.depth),
            parts.map((p) => p.name),
            parts.map((p) => p.status),
            parts.map((p) => p.documentId),
            parts.map((p) => p.revisionId),
            parts.map((p) => p.publicationId),
          ],
        );
      await tx.audit.append({
        ...audit,
        resourceId: id,
        details: {
          documentId,
          format: request.format,
          audience: front.audience,
          view: request.kind,
          partsView: request.partsView,
          revisionId: resource.revisionId,
          publicationId: request.publicationId,
          parts: parts.length,
        },
      });
      return validateManagedModel("ExportRecord", {
        id,
        documentId,
        format: request.format,
        audience: front.audience,
        view: request.kind,
        partsView: request.partsView,
        revisionId: resource.revisionId,
        publicationId: request.publicationId,
        customer: front.customer,
        createdAt: createdAt.toISOString(),
        parts,
      });
    });
  }

  /**
   * DG-591: a table's or a workbook's download, with the plan of what it holds.
   * The store hands on only its own errors, so the plan's refusal is taken out
   * of the one it was wrapped in.
   */
  async function writeDownload(given) {
    try {
      return await downloadWritten(given);
    } catch (error) {
      throw rowsCause(error);
    }
  }

  async function downloadWritten({ actor, documentId, request, requestId }) {
    if (typeof config.tableDownloads?.planIn !== "function")
      throw new StoreError("unavailable");
    const audit = commandAudit(actor, EXPORT_RECORD_AUDIT_ACTION, requestId);
    return c.store.transaction(async (tx) => {
      const state = await c.authenticate(tx, actor);
      // Who may read it, and whether it may be downloaded, decided here again.
      const { read, evidence } = await config.tableDownloads.planIn(tx, {
        actor: state.actor ?? actor,
        state,
        documentId,
        input: request,
      });
      const { revisionId, revisionDocumentId, publicationId } = read;
      const view = publicationId ? "publication" : "revision";
      const resource = {
        kind: "document",
        id: revisionDocumentId,
        revisionId,
      };
      const operation = {
        render: true,
        ...(publicationId ? { view: "publication", publicationId } : {}),
      };
      const facts = await c.load(
        tx,
        actor,
        state,
        "export.create",
        resource,
        operation,
      );
      c.decide(facts, actor, state.now, "export.create", resource, {
        ...operation,
        acknowledgeUngoverned: true,
      });
      const id = randomUUID(),
        createdAt = new Date(state.now),
        { format, audience } = request;
      await tx.query(
        `INSERT INTO public.exports
                  (id, document_id, revision_id, subject_id, format, audience,
                   source_kind, parts_view, publication_id,
                   publication_document_id, customer, created_at, download_plan)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'live', $8, $9, NULL, $10, $11::jsonb)`,
        [
          id,
          revisionDocumentId,
          revisionId,
          actor.id,
          format,
          audience,
          view,
          publicationId,
          publicationId === null ? null : documentId,
          createdAt,
          JSON.stringify(evidence),
        ],
      );
      await tx.audit.append({
        ...audit,
        resourceId: id,
        details: {
          documentId,
          format,
          audience,
          view,
          partsView: "live",
          revisionId,
          publicationId,
          parts: 0,
          kind: evidence.kind,
          tables: evidence.tables.length,
        },
      });
      return validateManagedModel("ExportRecord", {
        id,
        documentId,
        format,
        audience,
        view,
        partsView: "live",
        revisionId,
        publicationId,
        customer: null,
        createdAt: createdAt.toISOString(),
        parts: [],
      });
    });
  }

  return Object.freeze({
    async record({ actor, documentId, input, requestId } = {}) {
      if (actor?.credential !== undefined) throw new StoreError("not-found");
      try {
        requireUuid(documentId);
      } catch {
        throw new StoreError("not-found");
      }
      documentId = documentId.toLowerCase();
      const download = downloadRecordInput(input);
      if (download)
        return writeDownload({
          actor,
          documentId,
          request: download,
          requestId,
        });
      const request = exportRecordInput(input);
      return write({ actor, documentId, request, requestId });
    },

    /**
     * DG-542: the record of one whiteboard export (a PNG of one area, or a PDF of chosen frames
     * and steps) the render service drew from the version `revisionId` or `publicationId`. It is
     * written after the drawing, in one write transaction that decides `export.create` again
     * as the person: an export whose access was lost meanwhile is refused with
     * `export-access-changed` and nothing is written, so no file or link is handed out. A
     * personal API key may export (the hosted MCP tool). The record is a picture's: `internal`,
     * `pinned` (a revision) or `approved` (a publication), no parts.
     */
    async recordWhiteboardExport({
      actor,
      documentId,
      revisionId,
      publicationId,
      format,
      requestId,
    } = {}) {
      if (!["png", "pdf"].includes(format)) throw invalidInput();
      const byRevision = typeof revisionId === "string";
      if (byRevision === (typeof publicationId === "string"))
        throw invalidInput();
      let request;
      try {
        documentId = requireUuid(documentId).toLowerCase();
        const sourceId = requireUuid(
          byRevision ? revisionId : publicationId,
        ).toLowerCase();
        request = {
          format,
          audience: "internal",
          picture: true,
          kind: byRevision ? "revision" : "publication",
          revisionId: byRevision ? sourceId : null,
          publicationId: byRevision ? null : sourceId,
          partsView: byRevision ? "pinned" : "approved",
          parts: [],
        };
      } catch {
        throw invalidInput();
      }
      try {
        return await write({
          actor,
          documentId,
          request,
          requestId,
          pictureOf: (kind) => kind === "whiteboard",
        });
      } catch (error) {
        if (error instanceof StoreError && error.code === "not-found")
          throw new StoreError("export-access-changed");
        throw error;
      }
    },

    /**
     * DG-226: the record of one story PDF the render service drew. `manifest` is the
     * requester's own manifest the PDF was drawn from and `plan` its pages; `route` is the id of
     * the route drawn (the default route's own id when the request named none; owner decision
     * 2026-11-20: any route may be exported). Without `revisionId` the PDF is of the story's
     * current publication (`publication-live`): `export.create` decides on the publication's
     * revision through the publication, and the publication must still be the one the manifest
     * named (else `export-parts-changed`: render again); the record is view `publication`.
     * With `revisionId` it is of that story revision, the head draft the person was viewing
     * (`revision-live`): `export.create` decides on the revision directly, as `record` does for
     * a revision, the manifest must be rooted at it, and the record is view `revision` with no
     * publication. Either way in one write transaction with the session rechecked, acknowledged
     * as ungoverned; the audience and customer come from the story revision's front matter; the
     * record is `pdf`, parts view `live`, and its parts are `storyPdfParts(plan, manifest.placedAssets)`. DG-440: in
     * the same transaction the person's read access to every drawn part is decided again
     * (`requireDrawnParts`): a refused part of the story is `not-found`, any other
     * `export-parts-changed`, and nothing is written.
     */
    async recordStoryPdf({
      actor,
      storyId,
      manifest,
      plan,
      requestId,
      route,
      revisionId: draftId,
    } = {}) {
      if (actor?.credential !== undefined) throw new StoreError("not-found");
      let documentId, publicationId, draftRevisionId;
      try {
        documentId = requireUuid(storyId).toLowerCase();
        requireUuid(manifest?.revisionId);
        if (draftId === undefined)
          publicationId = requireUuid(manifest?.publicationId).toLowerCase();
        else {
          draftRevisionId = requireUuid(draftId).toLowerCase();
          publicationId = null;
        }
      } catch {
        throw new StoreError("not-found");
      }
      if (String(manifest.story).toLowerCase() !== documentId)
        throw new StoreError("not-found");
      if (typeof route !== "string" || !STORY_ID.test(route))
        throw invalidInput();
      // The draft drawn is the manifest's root, or nothing is recorded.
      if (
        draftRevisionId !== undefined &&
        manifest.revisionId.toLowerCase() !== draftRevisionId
      )
        throw new StoreError("not-found");
      const view = draftRevisionId === undefined ? "publication" : "revision";
      const parts = storyPdfParts(plan, manifest.placedAssets);
      const audit = commandAudit(actor, EXPORT_RECORD_AUDIT_ACTION, requestId);
      return c.store.transaction(async (tx) => {
        const state = await c.authenticate(tx, actor);
        let resource,
          operation = { render: true };
        if (draftRevisionId === undefined) {
          const { rows } = await tx.query(
            `SELECT p.revision_document_id, p.revision_id
               FROM public.publications p
              WHERE p.id=$1 AND p.document_id=$2`,
            [publicationId, documentId],
          );
          if (rows.length !== 1) throw new StoreError("not-found");
          resource = {
            kind: "document",
            id: rows[0].revision_document_id,
            revisionId: rows[0].revision_id,
          };
          operation = { ...operation, view: "publication", publicationId };
        } else
          resource = {
            kind: "document",
            id: documentId,
            revisionId: draftRevisionId,
          };
        const facts = await c.load(
          tx,
          actor,
          state,
          "export.create",
          resource,
          operation,
        );
        c.decide(facts, actor, state.now, "export.create", resource, {
          ...operation,
          acknowledgeUngoverned: true,
        });
        const revision = facts.revisions[resource.revisionId];
        if (!revision || revision.documentId !== resource.id)
          throw new StoreError("not-found");
        if (resource.revisionId !== manifest.revisionId.toLowerCase())
          throw new StoreError("export-parts-changed");
        // DG-440: the authority on every drawn part's access, in this transaction.
        await requireDrawnParts(tx, actor, state, documentId, parts);
        const front = exportFrontMatter(revision.yaml);
        const stamp = exportStamp(revision.yaml);
        const id = randomUUID(),
          createdAt = new Date(state.now);
        await tx.query(
          `INSERT INTO public.exports
                  (id, document_id, revision_id, subject_id, format, audience,
                   source_kind, parts_view, publication_id,
                   publication_document_id, customer, created_at)
           VALUES ($1, $2, $3, $4, 'pdf', $5, $6, 'live', $7, $8, $9, $10)`,
          [
            id,
            resource.id,
            resource.revisionId,
            actor.id,
            front.audience,
            view,
            publicationId,
            publicationId === null ? null : documentId,
            front.customer,
            createdAt,
          ],
        );
        if (parts.length)
          await tx.query(
            `INSERT INTO public.export_parts
                    (export_id, ordinal, depth, name, status, document_id,
                     revision_id, publication_id)
             SELECT $1, p.ordinal, p.depth, p.name, p.status, p.part,
                    p.revision, p.publication
               FROM unnest($2::int[], $3::int[], $4::text[], $5::text[],
                           $6::uuid[], $7::uuid[], $8::uuid[])
                    AS p(ordinal, depth, name, status, part, revision, publication)`,
            [
              id,
              parts.map((_, i) => i),
              parts.map((p) => p.depth),
              parts.map((p) => p.name),
              parts.map((p) => p.status),
              parts.map((p) => p.documentId),
              parts.map((p) => p.revisionId),
              parts.map((p) => p.publicationId),
            ],
          );
        await tx.audit.append({
          ...audit,
          resourceId: id,
          details: {
            documentId,
            format: "pdf",
            audience: front.audience,
            view,
            partsView: "live",
            route,
            revisionId: resource.revisionId,
            publicationId,
            parts: parts.length,
            stamp,
          },
        });
        return validateManagedModel("ExportRecord", {
          id,
          documentId,
          format: "pdf",
          audience: front.audience,
          view,
          partsView: "live",
          route,
          revisionId: resource.revisionId,
          publicationId,
          customer: front.customer,
          stamp,
          createdAt: createdAt.toISOString(),
          parts,
        });
      });
    },
  });
}
