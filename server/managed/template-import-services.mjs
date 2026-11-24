import { StoreError } from "./store-errors.mjs";
import { closedInput, requireUuid } from "./facts.mjs";
import { DESIGN_SLUGS } from "./design-catalog.mjs";
import { PACKAGE_LIMITS } from "./ooxml-package.mjs";
import { importPresentation, PackageError } from "./story-import.mjs";

/**
 * DG-222-C: a brand template imported from a PowerPoint template
 * (`POST /api/v1/folders/{folderId}/template-imports`).
 *
 * The importer (story-import.mjs, a bounded ZIP and XML reader with no filesystem or
 * network access) turns the uploaded `.potx`/`.pptx` into a draft manifest; the content service
 * creates it as a `story-template` document in the folder (`document.create`, the
 * folder's kind refusals, the audit), unpublished. The upload's bytes are not stored: only the
 * draft's text is. The deck's artwork is not stored either: the draft names it by catalog slug
 * (`design/<slug>`), and `report.pieces[].inCatalog` says which of those the release's design
 * catalog already holds (adding pieces to the catalog is a release change, not an upload).
 *
 * An upload the reader refuses is `invalid-upload` carrying the transport mapping: a bound
 * (archive or inflated size, entry count, compression ratio, XML size) is 413
 * `request-too-large`; anything else (not a ZIP, encrypted, damaged, unsafe entry names, no slide
 * master) is 422 `validation-failed`. Messages are fixed per reason and never echo the file.
 */

/** The reader's bound codes: 413. Every other reader refusal is 422. */
const BOUNDS = new Set([
  "package-too-large",
  "too-many-entries",
  "entry-too-large",
  "compression-ratio",
  "xml-too-large",
]);

/** Limits of an import: the reader defaults, with the archive held to the upload route cap. */
export const TEMPLATE_IMPORT_LIMITS = Object.freeze({
  ...PACKAGE_LIMITS,
  maxArchiveBytes: 16 * 1024 * 1024,
});

function refused(error) {
  const bound = BOUNDS.has(error.code);
  const failure = new StoreError("invalid-upload");
  failure.upload = bound
    ? {
        status: 413,
        code: "request-too-large",
        message: `The template is larger than an import may be (${error.code}).`,
      }
    : {
        status: 422,
        code: "validation-failed",
        message: `The file is not a PowerPoint template Atlas can import (${error.code}).`,
      };
  return failure;
}

/**
 * The report's list bounds (the contract's maxItems). Layouts, artwork and pieces cannot exceed
 * the package's entry bound; the "not imported" list names shapes and is cut at its bound, the
 * rest counted in `notImportedOmitted`.
 */
export const REPORT_LIMITS = Object.freeze({
  list: PACKAGE_LIMITS.maxEntries,
  notImported: 1000,
});

/** The import report the route returns: the importer's findings without media bytes. */
function report(result) {
  const list = (items) => items.slice(0, REPORT_LIMITS.list);
  return {
    canvas: { width: result.canvas.width, height: result.canvas.height },
    theme: { roles: result.theme.roles },
    zones: result.zones,
    layouts: list(result.layouts).map((l) => ({
      index: l.index,
      name: l.name,
      suggested: l.suggested,
      reason: l.reason,
      surface: l.surface ?? null,
    })),
    draftSources: result.draftSources,
    artwork: list(result.artwork).map((a) => ({
      id: a.id,
      slug: a.slug,
      layout: a.layout,
      shape: a.shape,
      at: a.at,
      anchor: a.anchor,
      flip: a.flip,
    })),
    pieces: list(result.pieces).map((p) => ({
      slug: p.slug,
      mediaType: p.mediaType,
      inCatalog: p.inCatalog,
      usedBy: list(p.usedBy),
    })),
    notImported: result.notImported
      .slice(0, REPORT_LIMITS.notImported)
      .map((n) => ({
        layout: n.layout,
        shape: n.shape,
        reason: n.reason,
        ...(n.label ? { label: n.label } : {}),
      })),
    notImportedOmitted: Math.max(
      0,
      result.notImported.length - REPORT_LIMITS.notImported,
    ),
  };
}

/**
 * `contentServices` must provide `authorizeCreate` and `createTemplate` (content-services.mjs);
 * a missing one fails composition.
 */
export function createTemplateImportServices({ contentServices }) {
  if (
    typeof contentServices?.authorizeCreate !== "function" ||
    typeof contentServices?.createTemplate !== "function"
  )
    throw new Error("Template import requires content services.");
  return Object.freeze({
    /** Whether the actor may create a document in the folder; before a body is read. */
    authorize({ actor, folderId }) {
      return contentServices.authorizeCreate({ actor, folderId });
    },
    /**
     * Imports `bytes` and creates the draft template titled `title` in `folderId`.
     * Returns `{ value: { document, report }, etag }`. `revisionKind` (DG-335 E3, optional)
     * is the first revision's kind: the hosted MCP passes "mcp"; the route passes none (edit).
     */
    async importTemplate(args) {
      closedInput(args, [
        "actor",
        "folderId",
        "title",
        "bytes",
        "requestId",
        "revisionKind",
      ]);
      const { actor, folderId, title, bytes, requestId, revisionKind } = args;
      requireUuid(folderId);
      if (!Buffer.isBuffer(bytes)) throw new StoreError("invalid-input");
      let result;
      try {
        result = importPresentation(bytes, {
          template: title,
          catalogSlugs: DESIGN_SLUGS,
          limits: TEMPLATE_IMPORT_LIMITS,
        });
      } catch (error) {
        if (error instanceof PackageError) throw refused(error);
        throw error;
      }
      const created = await contentServices.createTemplate({
        actor,
        folderId,
        title,
        manifest: result.yaml,
        requestId,
        ...(revisionKind !== undefined ? { revisionKind } : {}),
      });
      return {
        value: { document: created.value, report: report(result) },
        etag: created.etag,
      };
    },
  });
}
