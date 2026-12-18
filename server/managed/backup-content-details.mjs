import {
  PICTURE_EXTENSIONS,
  asCount,
  asHash,
  asId,
  asIdOrNull,
  byKey,
  inconsistent,
  iso,
  memoryBudget,
  peopleFile,
  readPages,
  recordFile,
  storedFiles,
  textOrNull,
} from "./backup-rows.mjs";

/**
 * What belongs to a live document or to the organization beside the text
 * itself (DG-572). Backup-only (BACKUP_ONLY_MODULES in
 * scripts/build-managed.mjs).
 *
 * - `content-details/documents/<document id>.json`: what one live document was
 *   copied from, the document its approval created, its media folders and
 *   pictures, the file it was imported from, its place in a theme package, and
 *   what the conversion of older charts (DG-557) recorded about its current
 *   version and, for a chart, about where it came from. Only documents that
 *   have any of these get a file.
 * - `content-details/files/<sha256>.<extension>`: those pictures and files.
 * - `content-details/design-defaults.json`: every choice of a default design.
 * - `content-details/catalog/`: the catalog's own images, and every earlier
 *   state of its sources with its texts.
 * - `content-details/people.json`: the names of everyone named by ID.
 */
export const BACKUP_CONTENT_DETAILS_ROOT = "content-details";
export const BACKUP_CONTENT_DETAILS_SCOPE = Object.freeze({
  media: "live-documents",
  importedFiles: "live-documents",
  copyOrigins: "live-documents",
  designPackages: "live-documents",
  chartConversions: "live-documents",
  designDefaults: "every-choice",
  catalogImages: "current",
  catalogHistory: "every-change",
  restore: "media-and-imported-files",
});
export const BACKUP_MAX_DETAILS_RECORD_BYTES = 128 * 1024 * 1024;

// The file types an imported document may come from.
const IMPORT_EXTENSIONS = Object.freeze({
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
    "docx",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation":
    "pptx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
});
const CATALOG_IMAGE_EXTENSIONS = Object.freeze({
  "image/svg+xml": "svg",
  "image/png": "png",
});
const hashName = (contentHash) => contentHash.slice("sha256:".length);

export function detailsFilePath({ contentHash, contentType }) {
  const extension =
    PICTURE_EXTENSIONS[contentType] ?? IMPORT_EXTENSIONS[contentType];
  if (!extension) throw inconsistent();
  return `${BACKUP_CONTENT_DETAILS_ROOT}/files/${hashName(contentHash)}.${extension}`;
}

/**
 * Reads the details inside the metadata snapshot: names, IDs, hashes and
 * lengths, never file bytes or catalog texts.
 */
export async function readContentDetails(tx, { documents, tenantId }) {
  const live = new Set(documents.map((d) => d.id));
  const budget = memoryBudget(BACKUP_MAX_DETAILS_RECORD_BYTES);
  const keep = (...texts) => budget("x".repeat(256), ...texts);
  const personIds = new Set();
  const person = (v) => {
    const id = asIdOrNull(v);
    if (id !== null) personIds.add(id);
    return id;
  };
  const byDocument = new Map();
  const detailsOf = (v) => {
    const id = asId(v);
    if (!live.has(id)) throw inconsistent();
    if (!byDocument.has(id))
      byDocument.set(id, {
        copiedFrom: null,
        publishedAs: null,
        mediaFolders: [],
        mediaItems: [],
        importedFrom: null,
        memberOfPackage: null,
        packageDraftMembers: [],
        headConversion: null,
        convertedFrom: null,
      });
    return byDocument.get(id);
  };
  // Asset IDs to where their bytes lie; the key stays out of the records.
  const objects = new Map();
  const asset = (r) => {
    const file = {
      assetId: asId(r.asset_id),
      contentType: textOrNull(r.content_type),
      contentHash: asHash(r.content_hash),
      byteLength: asCount(r.byte_length),
    };
    if (typeof r.object_key !== "string" || !r.object_key) throw inconsistent();
    detailsFilePath(file);
    objects.set(file.assetId, r.object_key);
    return file;
  };

  await readPages(
    tx,
    "SELECT o.document_id, o.source_document_id, o.source_publication_id, o.source_revision_id FROM copy_origins o JOIN documents d ON d.id=o.document_id AND d.deleted_at IS NULL WHERE ($1::uuid IS NULL OR o.document_id>$1) ORDER BY o.document_id LIMIT $2",
    (r) => [r?.document_id ?? null],
    (r) => {
      keep();
      detailsOf(r.document_id).copiedFrom = {
        documentId: asId(r.source_document_id),
        publicationId: asId(r.source_publication_id),
        revisionId: asId(r.source_revision_id),
      };
    },
  );
  await readPages(
    tx,
    "SELECT d.id, d.published_as FROM documents d WHERE d.deleted_at IS NULL AND d.published_as IS NOT NULL AND ($1::uuid IS NULL OR d.id>$1) ORDER BY d.id LIMIT $2",
    (r) => [r?.id ?? null],
    (r) => {
      keep();
      detailsOf(r.id).publishedAs = asId(r.published_as);
    },
  );
  await readPages(
    tx,
    "SELECT f.id, f.document_id, f.root, f.parent_id, f.name FROM document_folders f JOIN documents d ON d.id=f.document_id AND d.deleted_at IS NULL WHERE ($1::uuid IS NULL OR f.id>$1) ORDER BY f.id LIMIT $2",
    (r) => [r?.id ?? null],
    (r) => {
      keep(r.name);
      detailsOf(r.document_id).mediaFolders.push({
        folderId: asId(r.id),
        root: textOrNull(r.root),
        parentId: asIdOrNull(r.parent_id),
        name: textOrNull(r.name),
      });
    },
  );
  await readPages(
    tx,
    "SELECT i.id, i.document_id, i.root, i.folder_id, i.kind, i.name, i.asset_id, a.object_key, a.content_type, a.content_hash, a.byte_length FROM document_media_items i JOIN documents d ON d.id=i.document_id AND d.deleted_at IS NULL JOIN asset_objects a ON a.id=i.asset_id WHERE ($1::uuid IS NULL OR i.id>$1) ORDER BY i.id LIMIT $2",
    (r) => [r?.id ?? null],
    (r) => {
      keep(r.name);
      detailsOf(r.document_id).mediaItems.push({
        itemId: asId(r.id),
        root: textOrNull(r.root),
        folderId: asIdOrNull(r.folder_id),
        kind: textOrNull(r.kind),
        name: textOrNull(r.name),
        ...asset(r),
      });
    },
  );
  await readPages(
    tx,
    "SELECT i.document_id, i.file_name, i.media_type, i.asset_id, a.object_key, a.content_type, a.content_hash, a.byte_length FROM document_import_sources i JOIN documents d ON d.id=i.document_id AND d.deleted_at IS NULL JOIN asset_objects a ON a.id=i.asset_id WHERE ($1::uuid IS NULL OR i.document_id>$1) ORDER BY i.document_id LIMIT $2",
    (r) => [r?.document_id ?? null],
    (r) => {
      keep(r.file_name);
      detailsOf(r.document_id).importedFrom = {
        fileName: textOrNull(r.file_name),
        mediaType: textOrNull(r.media_type),
        ...asset(r),
      };
    },
  );
  await readPages(
    tx,
    "SELECT g.member_document_id, g.tenant_id, g.package_document_id, g.kind, g.name, g.joined_at FROM design_package_memberships g JOIN documents d ON d.id=g.member_document_id AND d.deleted_at IS NULL WHERE ($1::uuid IS NULL OR g.member_document_id>$1) ORDER BY g.member_document_id LIMIT $2",
    (r) => [r?.member_document_id ?? null],
    (r) => {
      if (asId(r.tenant_id) !== tenantId) throw inconsistent();
      keep(r.name);
      detailsOf(r.member_document_id).memberOfPackage = {
        packageDocumentId: asId(r.package_document_id),
        kind: textOrNull(r.kind),
        name: textOrNull(r.name),
        joinedAt: iso(r.joined_at),
      };
    },
  );
  await readPages(
    tx,
    "SELECT g.package_draft_document_id, g.member_document_id, g.member_draft_document_id, g.created_at FROM design_package_draft_members g JOIN documents d ON d.id=g.package_draft_document_id AND d.deleted_at IS NULL WHERE ($1::uuid IS NULL OR (g.package_draft_document_id, g.member_document_id)>($1::uuid, $2::uuid)) ORDER BY g.package_draft_document_id, g.member_document_id LIMIT $3",
    (r) => [
      r?.package_draft_document_id ?? null,
      r?.member_document_id ?? null,
    ],
    (r) => {
      keep();
      detailsOf(r.package_draft_document_id).packageDraftMembers.push({
        documentId: asId(r.member_document_id),
        draftDocumentId: asId(r.member_draft_document_id),
        createdAt: iso(r.created_at),
      });
    },
  );

  // A current version the conversion of older charts wrote (DG-557), and the
  // version a person saved that it was made from; null for a chart's first.
  await readPages(
    tx,
    "SELECT h.revision_id, h.document_id, h.authored_revision_id FROM revision_conversions h JOIN documents d ON d.id=h.document_id AND d.head_revision_id=h.revision_id AND d.deleted_at IS NULL WHERE ($1::uuid IS NULL OR h.revision_id>$1) ORDER BY h.revision_id LIMIT $2",
    (r) => [r?.revision_id ?? null],
    (r) => {
      keep();
      detailsOf(r.document_id).headConversion = {
        authoredRevisionId: asIdOrNull(r.authored_revision_id),
      };
    },
  );
  // Where a converted chart was written before: the document, the version and
  // its place there. Only the ID of that version is kept, not its text.
  await readPages(
    tx,
    "SELECT x.chart_id, x.chart_revision_id, x.document_id, x.source_revision_id, x.block_id, x.source_name, x.source_title, x.source_hash, x.occurrence, x.changed_from_publication, x.created_at FROM chart_conversions x JOIN documents d ON d.id=x.chart_id AND d.deleted_at IS NULL WHERE ($1::uuid IS NULL OR x.chart_id>$1) ORDER BY x.chart_id LIMIT $2",
    (r) => [r?.chart_id ?? null],
    (r) => {
      if (typeof r.changed_from_publication !== "boolean") throw inconsistent();
      keep(r.source_name, r.source_title);
      detailsOf(r.chart_id).convertedFrom = {
        documentId: asId(r.document_id),
        sourceRevisionId: asId(r.source_revision_id),
        chartRevisionId: asId(r.chart_revision_id),
        blockId: asIdOrNull(r.block_id),
        sourceName: textOrNull(r.source_name),
        sourceTitle: textOrNull(r.source_title),
        sourceHash: asHash(r.source_hash),
        occurrence: asCount(r.occurrence),
        changedFromPublication: r.changed_from_publication,
        createdAt: iso(r.created_at),
      };
    },
  );

  // Append-only: the newest row of a kind is its current default.
  const designDefaults = [];
  await readPages(
    tx,
    "SELECT c.id, c.kind, c.document_id, c.actor_id, c.created_at FROM design_defaults c WHERE c.tenant_id=$1 AND ($2::uuid IS NULL OR c.id>$2) ORDER BY c.id LIMIT $3",
    (r) => [r?.id ?? null],
    (r) => {
      keep();
      designDefaults.push({
        id: asId(r.id),
        kind: textOrNull(r.kind),
        documentId: asIdOrNull(r.document_id),
        actorId: person(r.actor_id),
        createdAt: iso(r.created_at),
      });
    },
    [tenantId],
  );
  const catalogImages = [];
  await readPages(
    tx,
    "SELECT m.name, m.media_type, m.revision, octet_length(m.image_bytes)::bigint AS byte_length FROM hosted_catalog_images m WHERE m.tenant_id=$1 AND ($2::text IS NULL OR m.name>$2) ORDER BY m.name LIMIT $3",
    (r) => [r?.name ?? null],
    (r) => {
      const image = {
        name: textOrNull(r.name),
        contentType: textOrNull(r.media_type),
        contentHash: asHash(`sha256:${r.revision}`),
        byteLength: asCount(r.byte_length),
      };
      if (!image.name || !CATALOG_IMAGE_EXTENSIONS[image.contentType])
        throw inconsistent();
      keep(image.name);
      catalogImages.push(image);
    },
    [tenantId],
  );
  // A text is missing only where the change had none: an added source has no
  // text before, a removed one none after, an image change neither.
  const catalogHistory = [];
  const text = (revision, length) =>
    length === null || length === undefined
      ? null
      : {
          contentHash: asHash(`sha256:${revision}`),
          byteLength: asCount(length),
        };
  await readPages(
    tx,
    "SELECT x.id, x.version, x.action, x.role, x.vendor, x.old_revision, x.new_revision, octet_length(x.old_text)::bigint AS old_length, octet_length(x.new_text)::bigint AS new_length, x.actor_id, x.created_at FROM hosted_catalog_history x WHERE x.tenant_id=$1 AND ($2::uuid IS NULL OR x.id>$2) ORDER BY x.id LIMIT $3",
    (r) => [r?.id ?? null],
    (r) => {
      keep(r.vendor);
      catalogHistory.push({
        id: asId(r.id),
        version: asCount(r.version),
        action: textOrNull(r.action),
        role: textOrNull(r.role),
        vendor: textOrNull(r.vendor),
        actorId: person(r.actor_id),
        createdAt: iso(r.created_at),
        oldRevision: textOrNull(r.old_revision),
        newRevision: textOrNull(r.new_revision),
        oldText: text(r.old_revision, r.old_length),
        newText: text(r.new_revision, r.new_length),
      });
    },
    [tenantId],
  );
  return {
    documents: byDocument,
    objects,
    designDefaults,
    catalogImages,
    catalogHistory,
    personIds: [...personIds],
  };
}

/** The files of the details; null when there are none. Deterministic. */
export function planContentDetails({ tenantId, details, subjects }) {
  if (
    !details ||
    (!details.documents.size &&
      !details.designDefaults.length &&
      !details.catalogImages.length &&
      !details.catalogHistory.length)
  )
    return null;
  const stored = storedFiles();
  const storeAsset = (file) =>
    stored.add({
      path: detailsFilePath(file),
      contentHash: file.contentHash,
      byteLength: file.byteLength,
      source: "asset",
      key: details.objects.get(file.assetId),
    });
  const files = [];
  for (const documentId of [...details.documents.keys()].sort()) {
    const d = details.documents.get(documentId);
    for (const item of d.mediaItems) storeAsset(item);
    if (d.importedFrom) storeAsset(d.importedFrom);
    files.push(
      recordFile(
        `${BACKUP_CONTENT_DETAILS_ROOT}/documents/${documentId}.json`,
        {
          format: "atlas-backup-document-details",
          formatVersion: 1,
          documentId,
          ...d,
        },
        { kind: "document", id: documentId },
      ),
    );
  }
  if (details.designDefaults.length)
    files.push(
      recordFile(
        `${BACKUP_CONTENT_DETAILS_ROOT}/design-defaults.json`,
        {
          format: "atlas-backup-design-defaults",
          formatVersion: 1,
          choices: [...details.designDefaults].sort(
            (a, b) => byKey("createdAt")(a, b) || byKey("id")(a, b),
          ),
        },
        { kind: "design-defaults", id: null },
      ),
    );
  if (details.catalogImages.length) {
    for (const image of details.catalogImages)
      stored.add({
        path: `${BACKUP_CONTENT_DETAILS_ROOT}/catalog/images/${hashName(image.contentHash)}.${CATALOG_IMAGE_EXTENSIONS[image.contentType]}`,
        contentHash: image.contentHash,
        byteLength: image.byteLength,
        source: "catalog-image",
        key: image.name,
      });
    files.push(
      recordFile(
        `${BACKUP_CONTENT_DETAILS_ROOT}/catalog/images.json`,
        {
          format: "atlas-backup-catalog-images",
          formatVersion: 1,
          images: [...details.catalogImages].sort(byKey("name")),
        },
        { kind: "catalog-images", id: null },
      ),
    );
  }
  if (details.catalogHistory.length) {
    for (const change of details.catalogHistory)
      for (const [text, source] of [
        [change.oldText, "catalog-text-before"],
        [change.newText, "catalog-text-after"],
      ])
        if (text)
          stored.add({
            path: `${BACKUP_CONTENT_DETAILS_ROOT}/catalog/texts/${hashName(text.contentHash)}.yaml`,
            ...text,
            source,
            key: change.id,
          });
    files.push(
      recordFile(
        `${BACKUP_CONTENT_DETAILS_ROOT}/catalog/history.json`,
        {
          format: "atlas-backup-catalog-history",
          formatVersion: 1,
          changes: [...details.catalogHistory].sort(
            (a, b) => a.version - b.version || byKey("id")(a, b),
          ),
        },
        { kind: "catalog-history", id: null },
      ),
    );
  }
  return {
    files,
    people: peopleFile(`${BACKUP_CONTENT_DETAILS_ROOT}/people.json`, {
      tenantId,
      personIds: details.personIds,
      subjects,
    }),
    stored: stored.sorted(),
    documentCount: details.documents.size,
    catalogChangeCount: details.catalogHistory.length,
  };
}

const descriptor = ({ path, contentHash, byteLength }) => ({
  path,
  contentHash,
  byteLength,
});

/** The manifest's `contentDetails` section: file descriptors only, no names or text. */
export function contentDetailsManifest(plan) {
  return {
    scope: BACKUP_CONTENT_DETAILS_SCOPE,
    documentCount: plan.documentCount,
    catalogChangeCount: plan.catalogChangeCount,
    files: plan.files.map(({ kind, id, ...f }) => ({
      ...descriptor(f),
      kind,
      id,
    })),
    people: descriptor(plan.people),
    storedFiles: plan.stored.map(descriptor),
  };
}
