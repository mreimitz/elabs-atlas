import { randomUUID } from "node:crypto";
import { StoreError } from "./store-errors.mjs";
import { SUPPORTED_SCHEMA_VERSION } from "./schema-version.mjs";
import {
  allocateExportPaths,
  collisionKey,
  sanitizeSegment,
} from "./export-paths.mjs";
import { assetKind } from "./asset-kinds.mjs";
import { themeArtworkFormat } from "../../src/spec/theme-artwork-rules.mjs";
import { themeFontFormat } from "../../src/spec/theme-font-rules.mjs";
import { mayBelong } from "./owned-charts.mjs";
import {
  BACKUP_PAGE,
  CONTENT_HASH,
  PICTURE_EXTENSIONS,
  UUID,
  asCount,
  asId,
  asIdOrNull,
  byKey,
  bytePages,
  capacity,
  inconsistent,
  iso,
  jsonBytes,
  sha256,
  textOrNull,
  writeStoredFiles,
} from "./backup-rows.mjs";
import {
  planReviewHistory,
  readReviewHistory,
  reviewHistoryManifest,
} from "./backup-review-history.mjs";
import {
  contentDetailsManifest,
  planContentDetails,
  readContentDetails,
} from "./backup-content-details.mjs";

export { BACKUP_PAGE, bytePages };

/**
 * Nightly backup export of every live managed document (owner decisions
 * 2026-10-05). Backup-only: never staged into the runtime image
 * (BACKUP_ONLY_MODULES in scripts/build-managed.mjs), and no route,
 * composition, MCP or identity module may import it
 * (scripts/tests/managed-boundary.test.mjs).
 *
 * Authority is the dedicated backup database credential, not a person: there
 * is no session, no directory call and no policy evaluation, so it runs
 * unattended and during a directory outage. It exports the current head
 * revision of EVERY live document of every kind, in team folders and in
 * everyone's Personal area, private drafts included, as the exact stored
 * bytes. Deleted (tombstoned) documents are not exported, and neither are
 * folders in the Trash (GitHub #16): they hold only deleted documents and do
 * not count against maxFolders. Current hosted
 * catalog vendor, parts and hierarchy YAML is also exported under catalog/.
 * Its mutable source text is copied inside the metadata snapshot (at most
 * BACKUP_MAX_CATALOG_BYTES). The images that
 * each exported head revision links go under document-images/ (DG-151, owner
 * decision 2026-11-02): which head links which image is read inside the
 * snapshot, the immutable bytes afterwards and checked against the snapshot's
 * hash; an upload no head, published or proposed version links and no media
 * folder holds is not exported. The comments of
 * every exported document (threads, entries with deleted ones as stored
 * tombstones, participants, the pictures entries use)
 * and every marker colour go under comments/ (DG-203): the mutable rows are
 * read inside the snapshot (at most BACKUP_MAX_COMMENT_BYTES), the immutable
 * picture bytes afterwards and checked against the snapshot's hash. Each
 * person's Shared with me arrangement (their own folders there and where
 * they put each shared item, DG-300, owner decision 2026-11-01) goes under
 * shared-arrangements/, one file per person, read inside the snapshot (at
 * most BACKUP_MAX_ARRANGEMENT_BYTES). The tags of every exported document
 * and every exported folder (DG-319, also a project's tags, which live on its
 * project folder) go into one file under tags/, read inside the snapshot (at
 * most BACKUP_MAX_TAG_BYTES); the tags of deleted documents and of folders in
 * the Trash are left out with them.
 *
 * The whole review history goes under review-history/, and what belongs to a
 * document or the organization beside the texts (media, imported files, copy
 * origins, theme packages, default designs, catalog images and catalog
 * history) under content-details/ (DG-572; backup-review-history.mjs and
 * backup-content-details.mjs). Their files are named by the hash of their
 * bytes, so a run takes unchanged ones from the previous backup (`reuse`)
 * instead of reading them from the database again.
 *
 * Consistency: one REPEATABLE READ READ ONLY snapshot reads all metadata
 * (folders, live documents with their head revision ID, content hash and
 * length, owners, root authors, catalog descriptors) and fixes the plan. The
 * bytes are then fetched by revision ID in short read-only transactions, one
 * bounded page at a time. Revisions are immutable rows (database trigger;
 * never deleted), and every fetched row must match the snapshot's document
 * and content hash, so the files are exactly the snapshot's heads. Hosted
 * catalog bytes are retained from that same snapshot, so no mutable catalog
 * read occurs after its transaction closes. No
 * transaction stays open across file writes (the store's statement and
 * idle-in-transaction timeouts hold). Memory holds one document page plus
 * the bounded catalog snapshot.
 *
 * The module reads and writes no files. exportBackup() drives an injected
 * writer: the documents, then the manifest (last, the completion marker),
 * then a verification of everything. It records nothing. recordRun() then
 * records one immutable backup_runs row, and the caller calls it only once
 * the destination holds the backup: scripts/backup-managed.mjs after its
 * directory is verified (destination 'directory'), scripts/backup-nightly.mjs
 * after the pushed or unchanged commit is confirmed as the remote branch head
 * (destination 'git' with that commit). Any failure before that, including an
 * exceeded limit or a rejected push, leaves no row.
 */
export const BACKUP_FORMAT = "atlas-backup";
export const BACKUP_FORMAT_VERSION = 1;
export const BACKUP_MANIFEST_NAME = "atlas-backup-manifest.json";
/**
 * DG-572 C6c: every optional part of the manifest this writer knows, by the
 * manifest key. A part is left out of the manifest when there is nothing of
 * its kind, so the manifest names them all in `parts`: a part named here but
 * absent was empty, and a part not named (or a manifest without the list,
 * written before it) is unknown to the backup. A new part is added here in
 * the release that first writes it.
 */
export const BACKUP_MANIFEST_PARTS = Object.freeze([
  "blocks",
  "catalogSources",
  "comments",
  "contentDetails",
  "documentImages",
  "reviewHistory",
  "reviews",
  "sharedArrangements",
  "tags",
  "themeArtwork",
  "themeFonts",
]);
export const BACKUP_TEAM_AREA = "team";
export const BACKUP_PERSONAL_AREA = "personal";
export const BACKUP_DEFAULT_LIMITS = Object.freeze({
  maxDocuments: 20000,
  maxTotalBytes: 1000000000,
  maxFolders: 50000,
  maxFolderDepth: 256,
  // The review history and the content details together, beside the two
  // limits above: they only grow, and a full history must not stop the
  // backup of today's documents from fitting.
  maxHistoryFiles: 50000,
  maxHistoryBytes: 2000000000,
});
/** Upper bounds an operator may configure; beyond them the run design changes. */
export const BACKUP_HARD_LIMITS = Object.freeze({
  maxDocuments: 200000,
  maxTotalBytes: 20000000000,
  maxFolders: 200000,
  maxFolderDepth: 256,
  // Keeps the manifest below the size a restore reads.
  maxHistoryFiles: 200000,
  maxHistoryBytes: 20000000000,
});
export const BACKUP_SCOPE = Object.freeze({
  documents: "every-live-document",
  revisions: "current",
  privateDrafts: "included",
  deleted: "not-exported",
  history: "published-or-proposed",
  permissions: "not-exported",
  proposals: "every-state",
  publications: "every-publication",
  lineage: "copy-origins",
  assets: "head-revision-images",
  hostedCatalog: "current-yaml-and-history",
});
// Mutable catalog sources are retained in the snapshot, with a bounded memory budget.
export const BACKUP_MAX_CATALOG_BYTES = 64 * 1024 * 1024;
const VISIBILITY = new Set(["shared", "private"]);
const nfc = (v) =>
  typeof v === "string" && v.isWellFormed() ? v.normalize("NFC") : "";

/** Validated limits: defaults, overridden only by integers within the hard bounds. */
export function resolveBackupLimits(overrides = {}) {
  const out = { ...BACKUP_DEFAULT_LIMITS };
  for (const [key, value] of Object.entries(overrides ?? {})) {
    if (value === undefined || value === null) continue;
    if (
      !Object.hasOwn(BACKUP_HARD_LIMITS, key) ||
      !Number.isSafeInteger(value) ||
      value < 1 ||
      value > BACKUP_HARD_LIMITS[key]
    )
      throw new StoreError("invalid-input");
    out[key] = value;
  }
  return Object.freeze(out);
}

/**
 * Directory names of the Personal areas: `<display name>-<first 8 ID
 * characters>`, deterministic by normalized name and ID, collision-free
 * (also case- and normalization-insensitively) with the full ID and then
 * `_<id>` as fallbacks.
 */
export function allocatePersonalAreas(owners) {
  const ordered = [...owners].sort((a, b) => {
    const ka = [nfc(a.displayName), a.id],
      kb = [nfc(b.displayName), b.id];
    return ka[0] !== kb[0] ? (ka[0] < kb[0] ? -1 : 1) : ka[1] < kb[1] ? -1 : 1;
  });
  const used = new Set(),
    out = new Map();
  for (const owner of ordered) {
    const { segment } = sanitizeSegment(owner.displayName, "person");
    let chosen = null;
    for (const candidate of [
      `${segment}-${owner.id.slice(0, 8)}`,
      `${segment}-${owner.id}`,
      `_${owner.id}`,
    ])
      if (!used.has(collisionKey(candidate))) {
        chosen = candidate;
        break;
      }
    if (chosen === null) throw new StoreError("conflict");
    used.add(collisionKey(chosen));
    out.set(owner.id, `${BACKUP_PERSONAL_AREA}/${chosen}`);
  }
  return out;
}

/**
 * Pure plan of one backup from a consistent snapshot. Every live document
 * lands in exactly one area: the Personal area of the person whose Personal
 * root holds it (folder chain below that root), otherwise `team/` (folder
 * chain from the team root). Each area has its own kind roots, so a restore
 * can point the --root of the import CLI at the area directory. Items come back in
 * path order with the manifest metadata attached.
 */
export function planBackup({
  tenantId,
  folders,
  documents,
  subjects,
  catalogSources = new Map(),
  limits = BACKUP_DEFAULT_LIMITS,
}) {
  const person = (id) => {
    const s = subjects.get(id);
    if (!s || s.tenantId !== tenantId) throw inconsistent();
    return { id, displayName: s.displayName };
  };
  const chains = new Map();
  const chainOf = (folderId) => {
    const known = chains.get(folderId);
    if (known) return known;
    const chain = [],
      seen = new Set();
    for (let id = folderId; id !== null;) {
      const f = folders.get(id);
      if (!f || seen.has(id) || chain.length >= limits.maxFolderDepth)
        throw inconsistent();
      seen.add(id);
      chain.unshift(f);
      id = f.parentId;
    }
    chains.set(folderId, chain);
    return chain;
  };
  const byArea = new Map(),
    personalOwners = new Map(),
    byId = new Map(documents.map((d) => [d.id, d]));
  // DG-574: a chart's parent is in the same backup and the same folder, or
  // the link could not be rebuilt from it.
  const parentOf = (d) => {
    const id = d.parentDocumentId ?? null;
    if (id === null) return null;
    const parent = byId.get(id);
    if (!mayBelong(parent?.kind, d.kind) || parent.folderId !== d.folderId)
      throw inconsistent();
    return id;
  };
  for (const d of documents) {
    if (!assetKind(d.kind) || !VISIBILITY.has(d.visibility))
      throw inconsistent();
    const chain = chainOf(d.folderId),
      root = chain[0];
    let area, folderPath;
    if (root.personalOwnerId) {
      personalOwners.set(root.personalOwnerId, {
        ...person(root.personalOwnerId),
        rootFolderId: root.id,
      });
      area = root.personalOwnerId;
      folderPath = chain.slice(1);
    } else {
      area = BACKUP_TEAM_AREA;
      folderPath = chain;
    }
    const catalog = catalogSources.get(d.id) ?? null;
    if ((assetKind(d.kind).catalog === true) !== (catalog !== null))
      throw inconsistent();
    const item = {
      documentId: d.id,
      revisionId: d.headRevisionId,
      contentHash: d.contentHash,
      byteLength: d.byteLength,
      kind: d.kind,
      visibility: d.visibility,
      title: d.title,
      owner: person(d.ownerId),
      author: person(d.authorId),
      folderId: d.folderId,
      folderPath: folderPath.map((f) => ({ id: f.id, name: f.name })),
      fullFolderPath: chain.map((f) => ({ id: f.id, name: f.name })),
      catalogSource: catalog,
      parentDocumentId: parentOf(d),
      position: d.position ?? null,
      basePublicationId: d.basePublicationId ?? null,
      createdAt: d.createdAt ?? null,
    };
    if (!byArea.has(area)) byArea.set(area, []);
    byArea.get(area).push(item);
  }
  const personalPaths = allocatePersonalAreas([...personalOwners.values()]);
  const areas = [],
    items = [];
  for (const [key, list] of byArea) {
    const prefix =
      key === BACKUP_TEAM_AREA ? BACKUP_TEAM_AREA : personalPaths.get(key);
    const owner = key === BACKUP_TEAM_AREA ? null : personalOwners.get(key);
    areas.push(
      owner
        ? {
            path: prefix,
            kind: "personal",
            rootFolderId: owner.rootFolderId,
            owner: { id: owner.id, displayName: owner.displayName },
            documentCount: list.length,
          }
        : { path: prefix, kind: "team", documentCount: list.length },
    );
    for (const allocated of allocateExportPaths(list, { prefix }))
      items.push({
        path: allocated.path,
        area: prefix,
        importPath: allocated.path.slice(prefix.length + 1),
        documentId: allocated.documentId,
        revisionId: allocated.revisionId,
        contentHash: allocated.contentHash,
        byteLength: allocated.byteLength,
        kind: allocated.kind,
        visibility: allocated.visibility,
        title: allocated.title,
        owner: allocated.owner,
        author: allocated.author,
        folderId: allocated.folderId,
        folderPath: allocated.fullFolderPath,
        catalogSource: allocated.catalogSource,
        // Only on a chart that belongs to a document, so a backup without
        // such charts keeps its bytes.
        ...(allocated.parentDocumentId
          ? { parentDocumentId: allocated.parentDocumentId }
          : {}),
        // The place of a table among the tables it belongs with (DG-587).
        ...(allocated.position !== null
          ? { position: allocated.position }
          : {}),
        // The publication its current text started from (DG-572): a draft
        // that was behind its published version stays behind after a restore.
        ...(allocated.basePublicationId
          ? { basePublicationId: allocated.basePublicationId }
          : {}),
        // When the document was made (DG-572): a restore keeps the date. A backup of an
        // older release lacks it, and its restore dates the document to the restore.
        ...(allocated.createdAt ? { createdAt: allocated.createdAt } : {}),
        pathAdjustments: allocated.pathAdjustments,
      });
  }
  const byPath = (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  areas.sort(byPath);
  items.sort(byPath);
  // Defense in depth: one file per path, even case-insensitively.
  if (
    new Set(items.map((i) => collisionKey(i.path))).size !== items.length ||
    items.some((i) => i.path === BACKUP_MANIFEST_NAME)
  )
    throw new StoreError("conflict");
  return { areas, items };
}

/**
 * The manifest written last into the backup. Deterministic for the same
 * content (no run ID or time), so an unchanged database yields identical
 * bytes and the nightly git sync makes no commit. Contains no YAML.
 */
export function buildBackupManifest({
  tenantId,
  sourceSchemaVersion,
  areas,
  items,
  catalogSources = [],
  documentImages = null,
  comments = null,
  sharedArrangements = null,
  tags = null,
  blocks = null,
  reviews = null,
  themeArtwork = null,
  themeFonts = null,
  reviewHistory = null,
  contentDetails = null,
}) {
  const imageFiles = documentImages?.files ?? [];
  const artworkFiles = themeArtwork?.files ?? [];
  const fontFiles = themeFonts?.files ?? [];
  const commentFiles = comments
    ? [...comments.files, ...comments.pictures, comments.people]
    : [];
  const arrangementFiles = sharedArrangements?.files ?? [];
  const tagFiles = tags?.files ?? [];
  const blockFiles = blocks?.files ?? [];
  const reviewFiles = reviews
    ? [...reviews.files, ...reviews.revisionFiles]
    : [];
  return {
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_FORMAT_VERSION,
    tenantId,
    sourceSchemaVersion,
    scope: BACKUP_SCOPE,
    // Keep document counts and items backward compatible. Catalog counts are
    // separate; totalBytes and yamlFileCount cover every exported YAML file.
    documentCount: items.length,
    totalBytes: [
      ...items,
      ...catalogSources,
      ...imageFiles,
      ...commentFiles,
      ...arrangementFiles,
      ...tagFiles,
      ...blockFiles,
      ...reviewFiles,
      ...artworkFiles,
      ...fontFiles,
      ...sectionFiles(reviewHistory),
      ...sectionFiles(contentDetails),
    ].reduce((n, i) => n + i.byteLength, 0),
    ...(catalogSources.length
      ? {
          catalogSources,
          catalogSourceCount: catalogSources.length,
          yamlFileCount: items.length + catalogSources.length,
        }
      : {}),
    privateDraftCount: items.filter((i) => i.visibility === "private").length,
    // The optional parts this writer knows, present or empty (DG-572 C6c).
    parts: [...BACKUP_MANIFEST_PARTS],
    areas,
    items,
    // Present only when an exported head links an image (DG-151).
    ...(documentImages ? { documentImages } : {}),
    // Present only when there are comments or marker colours (DG-203).
    ...(comments ? { comments } : {}),
    // Present only when someone arranged Shared with me (DG-300).
    ...(sharedArrangements ? { sharedArrangements } : {}),
    // Present only when an exported document or folder has a tag (DG-319).
    ...(tags ? { tags } : {}),
    // Present only when a live document has a block (DG-165, DG-80).
    ...(blocks ? { blocks } : {}),
    // Present only when a live document has a publication or an open
    // proposal, or a live folder an open publication request (DG-80).
    ...(reviews ? { reviews } : {}),
    // Present only when the tenant holds a theme picture (DG-328).
    ...(themeArtwork ? { themeArtwork } : {}),
    // Present only when the tenant holds a theme font (DG-549).
    ...(themeFonts ? { themeFonts } : {}),
    // Present, if empty, in every backup this release writes (DG-572).
    ...(reviewHistory ? { reviewHistory } : {}),
    // Present only when there are such details (DG-572).
    ...(contentDetails ? { contentDetails } : {}),
  };
}
// The files of a manifest section that splits them into records, people and
// stored files.
const sectionFiles = (section) =>
  section ? [...section.files, section.people, ...section.storedFiles] : [];
/**
 * Every file a parsed manifest lists besides itself, as `{path, contentHash}`:
 * the documents, the hosted catalog sources, the document images, the comment
 * files, the Shared with me arrangement files, the tag file, the block
 * files, the publication and proposal files with their bytes, the theme
 * pictures and fonts, the review history and the content details. Readers
 * that check a stored backup against its manifest use this one list.
 */
export function backupManifestFiles(manifest) {
  const comments = manifest?.comments;
  return [
    ...(manifest?.items ?? []),
    ...(manifest?.catalogSources ?? []),
    ...(manifest?.documentImages?.files ?? []),
    ...(comments
      ? [...comments.files, ...comments.pictures, comments.people]
      : []),
    ...(manifest?.sharedArrangements?.files ?? []),
    ...(manifest?.tags?.files ?? []),
    ...(manifest?.blocks?.files ?? []),
    ...(manifest?.reviews?.files ?? []),
    ...(manifest?.reviews?.revisionFiles ?? []),
    ...(manifest?.themeArtwork?.files ?? []),
    ...(manifest?.themeFonts?.files ?? []),
    ...sectionFiles(manifest?.reviewHistory),
    ...sectionFiles(manifest?.contentDetails),
  ].map((f) => ({ path: f.path, contentHash: f.contentHash }));
}
export const manifestBytes = (manifest) =>
  Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, "utf8");

// Document images (DG-151, owner decision 2026-11-02): every image the head
// revision of an exported document links, one file per document and image,
// so a restored text finds its pictures beside it. An image two documents
// link is written once for each. The operator restore puts
// them back with their document (DG-572).
export const BACKUP_DOCUMENT_IMAGES_ROOT = "document-images";
export const BACKUP_DOCUMENT_IMAGES_SCOPE = Object.freeze({
  images: "linked-by-head-revision",
  unlinkedUploads: "not-exported",
  restore: "supported",
});

/**
 * Reads, inside the metadata snapshot, which image each live document's head
 * revision links, with the image's stored type, hash and length. Every
 * statement is one bounded page. The bytes are fetched after the snapshot.
 */
async function readDocumentImages(tx, { documents }) {
  const heads = new Map(documents.map((d) => [d.headRevisionId, d.id]));
  const links = [];
  for (let after = [null, null]; ;) {
    const rows = (
      await tx.query(
        "SELECT ra.revision_id, ra.asset_id, a.object_key, a.content_type, a.content_hash, a.byte_length FROM documents d JOIN revision_assets ra ON ra.revision_id=d.head_revision_id JOIN asset_objects a ON a.id=ra.asset_id WHERE d.deleted_at IS NULL AND ($1::uuid IS NULL OR (ra.revision_id, ra.asset_id)>($1::uuid, $2::uuid)) ORDER BY ra.revision_id, ra.asset_id LIMIT $3",
        [...after, BACKUP_PAGE.metadataRows],
      )
    ).rows;
    for (const r of rows) {
      const documentId = heads.get(asId(r.revision_id));
      if (
        !documentId ||
        !PICTURE_EXTENSIONS[r.content_type] ||
        typeof r.object_key !== "string" ||
        !r.object_key ||
        !/^sha256:[a-f0-9]{64}$/.test(r.content_hash)
      )
        throw inconsistent();
      links.push({
        documentId,
        assetId: asId(r.asset_id),
        objectKey: r.object_key,
        contentType: r.content_type,
        contentHash: r.content_hash,
        byteLength: asCount(r.byte_length),
      });
    }
    if (rows.length < BACKUP_PAGE.metadataRows) break;
    after = [rows.at(-1).revision_id, rows.at(-1).asset_id];
  }
  return links;
}

/**
 * The image files of one backup: `document-images/<documentId>/<assetId>.<ext>`
 * per linked image, tied to the exported text's path. Deterministic: sorted,
 * no run ID or time. Null when no exported head links an image.
 */
export function planDocumentImages({ items, links }) {
  if (!links?.length) return null;
  const textPaths = new Map(items.map((i) => [i.documentId, i.path]));
  const files = links
    .map((l) => {
      const documentPath = textPaths.get(l.documentId);
      if (!documentPath) throw inconsistent();
      return {
        path: `${BACKUP_DOCUMENT_IMAGES_ROOT}/${l.documentId}/${l.assetId}.${PICTURE_EXTENSIONS[l.contentType]}`,
        documentId: l.documentId,
        documentPath,
        assetId: l.assetId,
        contentType: l.contentType,
        contentHash: l.contentHash,
        byteLength: l.byteLength,
        objectKey: l.objectKey,
      };
    })
    .sort(byKey("path"));
  if (new Set(files.map((f) => f.path)).size !== files.length)
    throw inconsistent();
  return { files };
}

/** The manifest's `documentImages` section: file descriptors only, no object keys. */
export function documentImagesManifest(plan) {
  return {
    scope: BACKUP_DOCUMENT_IMAGES_SCOPE,
    documentCount: new Set(plan.files.map((f) => f.documentId)).size,
    imageCount: plan.files.length,
    files: plan.files.map((f) => ({
      path: f.path,
      documentId: f.documentId,
      documentPath: f.documentPath,
      assetId: f.assetId,
      contentType: f.contentType,
      contentHash: f.contentHash,
      byteLength: f.byteLength,
    })),
  };
}

// Theme artwork (DG-328, lead decision 2026-11-19: user data a published
// theme depends on is never left out): every picture the tenant holds for
// a theme to name by `sha256:<hash>`, written once per hash as
// `theme-artwork/<hash>.<svg|png|jpg|webp>`. That is the theme artwork store
// (migration 094) and the frozen DG-178 pictures (migrations 035 and 050,
// read only) a folded default theme names by the same hash, so every hash a
// restored theme names has its bytes in the backup. Unnamed uploads are
// included: the store does not know which drafts name them. The operator
// restore puts back those a restored theme names (DG-572).
export const BACKUP_THEME_ARTWORK_ROOT = "theme-artwork";
export const BACKUP_THEME_ARTWORK_SCOPE = Object.freeze({
  images: "every-stored-theme-picture",
  frozenDesignPictures: "included",
  restore: "supported",
});
const THEME_ARTWORK_SOURCES = Object.freeze([
  "theme-artwork",
  "design-art",
  "design-pieces",
]);

/**
 * Lists, inside the metadata snapshot, every theme picture of the tenant
 * (hash, type, length) from the three stores, in bounded pages. The bytes
 * are immutable rows, fetched after the snapshot by hash.
 */
async function readThemeArtwork(tx, { tenantId }) {
  const listings = {
    "theme-artwork":
      "SELECT content_hash AS hash, media_type AS type, octet_length(image_bytes)::bigint AS size FROM theme_artwork WHERE tenant_id=$1 AND ($2::text IS NULL OR content_hash>$2) ORDER BY content_hash LIMIT $3",
    "design-art":
      "SELECT DISTINCT revision AS hash, media_type AS type, octet_length(image_bytes)::bigint AS size FROM hosted_design_art WHERE tenant_id=$1 AND revision IS NOT NULL AND ($2::text IS NULL OR revision>$2) ORDER BY 1 LIMIT $3",
    "design-pieces":
      "SELECT DISTINCT revision AS hash, media_type AS type, octet_length(image_bytes)::bigint AS size FROM hosted_design_pieces WHERE tenant_id=$1 AND revision IS NOT NULL AND ($2::text IS NULL OR revision>$2) ORDER BY 1 LIMIT $3",
  };
  const pictures = [];
  for (const source of THEME_ARTWORK_SOURCES)
    for (let after = null; ;) {
      const rows = (
        await tx.query(listings[source], [
          tenantId,
          after,
          BACKUP_PAGE.metadataRows,
        ])
      ).rows;
      for (const r of rows) {
        if (!/^[a-f0-9]{64}$/.test(r.hash ?? "") || !themeArtworkFormat(r.type))
          throw inconsistent();
        pictures.push({
          source,
          hash: r.hash,
          contentType: r.type,
          byteLength: asCount(r.size),
        });
      }
      if (rows.length < BACKUP_PAGE.metadataRows) break;
      after = rows.at(-1).hash;
    }
  return pictures;
}

/**
 * The theme picture files of one backup, one per hash (the first store in
 * THEME_ARTWORK_SOURCES order names its type). Deterministic: sorted, no run
 * ID or time. Null when the tenant holds no theme picture.
 */
export function planThemeArtwork({ pictures }) {
  if (!pictures?.length) return null;
  const byHash = new Map();
  for (const picture of [...pictures].sort(
    (a, b) =>
      THEME_ARTWORK_SOURCES.indexOf(a.source) -
      THEME_ARTWORK_SOURCES.indexOf(b.source),
  )) {
    if (!THEME_ARTWORK_SOURCES.includes(picture.source)) throw inconsistent();
    const known = byHash.get(picture.hash);
    if (known) {
      if (known.byteLength !== picture.byteLength) throw inconsistent();
      if (!known.sources.includes(picture.source))
        known.sources.push(picture.source);
      continue;
    }
    byHash.set(picture.hash, {
      path: `${BACKUP_THEME_ARTWORK_ROOT}/${picture.hash}.${PICTURE_EXTENSIONS[picture.contentType]}`,
      hash: picture.hash,
      contentType: picture.contentType,
      contentHash: `sha256:${picture.hash}`,
      byteLength: picture.byteLength,
      sources: [picture.source],
    });
  }
  return { files: [...byHash.values()].sort(byKey("path")) };
}

/** The manifest's `themeArtwork` section: file descriptors only. */
export function themeArtworkManifest(plan) {
  return {
    scope: BACKUP_THEME_ARTWORK_SCOPE,
    imageCount: plan.files.length,
    files: plan.files.map((f) => ({
      path: f.path,
      contentType: f.contentType,
      contentHash: f.contentHash,
      byteLength: f.byteLength,
      sources: [...f.sources],
    })),
  };
}

// Theme fonts (DG-549, as the theme artwork above): every font file the
// tenant holds for a theme's typefaces to name by `sha256:<hash>`, written
// once per hash as `theme-fonts/<hash>.<woff2|ttf|otf>` from the theme font
// store (migration 147). Uploads no theme names yet are included: the store
// does not know which drafts name them. The operator restore puts back those
// a restored theme names.
export const BACKUP_THEME_FONTS_ROOT = "theme-fonts";
export const BACKUP_THEME_FONTS_SCOPE = Object.freeze({
  fonts: "every-stored-theme-font",
  restore: "supported",
});

/**
 * Lists, inside the metadata snapshot, every theme font of the tenant (hash,
 * type, length) in bounded pages. The bytes are immutable rows, fetched after
 * the snapshot by hash.
 */
async function readThemeFonts(tx, { tenantId }) {
  const fonts = [];
  for (let after = null; ;) {
    const rows = (
      await tx.query(
        "SELECT content_hash AS hash, media_type AS type, octet_length(font_bytes)::bigint AS size FROM theme_fonts WHERE tenant_id=$1 AND ($2::text IS NULL OR content_hash>$2) ORDER BY content_hash LIMIT $3",
        [tenantId, after, BACKUP_PAGE.metadataRows],
      )
    ).rows;
    for (const r of rows) {
      if (!/^[a-f0-9]{64}$/.test(r.hash ?? "") || !themeFontFormat(r.type))
        throw inconsistent();
      fonts.push({
        hash: r.hash,
        contentType: r.type,
        byteLength: asCount(r.size),
      });
    }
    if (rows.length < BACKUP_PAGE.metadataRows) break;
    after = rows.at(-1).hash;
  }
  return fonts;
}

/**
 * The theme font files of one backup, one per hash. Deterministic: sorted,
 * no run ID or time. Null when the tenant holds no theme font.
 */
export function planThemeFonts({ fonts }) {
  if (!fonts?.length) return null;
  const byHash = new Map();
  for (const font of fonts) {
    const format = themeFontFormat(font.contentType);
    if (!format || byHash.has(font.hash)) throw inconsistent();
    byHash.set(font.hash, {
      path: `${BACKUP_THEME_FONTS_ROOT}/${font.hash}.${format}`,
      hash: font.hash,
      contentType: font.contentType,
      contentHash: `sha256:${font.hash}`,
      byteLength: font.byteLength,
    });
  }
  return { files: [...byHash.values()].sort(byKey("path")) };
}

/** The manifest's `themeFonts` section: file descriptors only. */
export function themeFontsManifest(plan) {
  return {
    scope: BACKUP_THEME_FONTS_SCOPE,
    fontCount: plan.files.length,
    files: plan.files.map((f) => ({
      path: f.path,
      contentType: f.contentType,
      contentHash: f.contentHash,
      byteLength: f.byteLength,
    })),
  };
}

// Comments (DG-203, owner decisions 2026-10-24): the current threads of every
// exported document with their entries (deleted entries as the stored
// tombstones), participants and referenced pictures, plus every person's
// marker colour. The operator restore puts back the threads with their pictures
// (DG-572), not the marker colours.
export const BACKUP_COMMENTS_ROOT = "comments";
export const BACKUP_COMMENTS_PEOPLE = "comments/people.json";
export const BACKUP_COMMENTS_SCOPE = Object.freeze({
  threads: "current",
  entries: "current-deleted-as-tombstones",
  participants: "included",
  pictures: "referenced-by-exported-entries",
  markerColors: "included",
  restore: "supported",
});
// Mutable comment rows are retained in the snapshot, with a bounded memory budget.
export const BACKUP_MAX_COMMENT_BYTES = 64 * 1024 * 1024;
const byTimeThenId = (a, b) =>
  a.createdAt !== b.createdAt
    ? a.createdAt < b.createdAt
      ? -1
      : 1
    : a.id < b.id
      ? -1
      : a.id > b.id
        ? 1
        : 0;

/**
 * Reads the comments of the live documents inside the metadata snapshot.
 * Every statement is one bounded page. Returns the threads per document,
 * the referenced pictures (metadata only; their immutable bytes are fetched
 * after the snapshot) and the IDs of every person the comments name or who
 * holds a marker colour.
 */
async function readComments(tx, { liveDocumentIds }) {
  let budget = 0;
  const spend = (row) => {
    budget += Buffer.byteLength(JSON.stringify(row), "utf8");
    if (budget > BACKUP_MAX_COMMENT_BYTES) throw capacity();
  };
  const threads = new Map();
  for (let after = null; ;) {
    const rows = (
      await tx.query(
        "SELECT t.id, t.document_id, t.anchor, t.anchor_label, t.revision_id, t.publication_id, t.proposal_id, t.mode, t.patch, t.status, t.created_by, t.created_at, t.resolved_by, t.resolved_at, t.resolved_note, t.resolved_revision_id, t.orphaned, t.orphaned_revision_id, t.published_anchor, t.published_anchor_label FROM comment_threads t JOIN documents d ON d.id=t.document_id WHERE d.deleted_at IS NULL AND ($1::uuid IS NULL OR t.id>$1) ORDER BY t.id LIMIT $2",
        [after, BACKUP_PAGE.metadataRows],
      )
    ).rows;
    for (const r of rows) {
      spend(r);
      const documentId = asId(r.document_id);
      if (
        !liveDocumentIds.has(documentId) ||
        typeof r.anchor !== "object" ||
        r.anchor === null ||
        typeof r.anchor_label !== "string" ||
        typeof r.orphaned !== "boolean" ||
        (r.published_anchor !== null &&
          (typeof r.published_anchor !== "object" ||
            typeof r.published_anchor_label !== "string"))
      )
        throw inconsistent();
      threads.set(asId(r.id), {
        documentId,
        thread: {
          id: asId(r.id),
          anchor: r.anchor,
          anchorLabel: r.anchor_label,
          revisionId: asId(r.revision_id),
          publicationId: asIdOrNull(r.publication_id),
          proposalId: asIdOrNull(r.proposal_id),
          mode: r.mode,
          patch: r.patch ?? null,
          status: r.status,
          createdBy: asId(r.created_by),
          createdAt: iso(r.created_at),
          resolvedBy: asIdOrNull(r.resolved_by),
          resolvedAt: iso(r.resolved_at),
          resolvedNote: r.resolved_note ?? null,
          resolvedRevisionId: asIdOrNull(r.resolved_revision_id),
          orphaned: r.orphaned,
          orphanedRevisionId: asIdOrNull(r.orphaned_revision_id),
          publishedAnchor: r.published_anchor ?? null,
          publishedAnchorLabel: r.published_anchor_label ?? null,
          entries: [],
          participants: [],
        },
      });
    }
    if (rows.length < BACKUP_PAGE.metadataRows) break;
    after = rows.at(-1).id;
  }
  const pictureIds = new Map();
  for (let after = null; ;) {
    const rows = (
      await tx.query(
        "SELECT e.id, e.thread_id, e.author_id, e.body, e.mentions::text[] AS mentions, e.mention_groups, e.picture_id, e.via, e.created_at, e.edited_at, e.deleted_at FROM comment_entries e JOIN comment_threads t ON t.id=e.thread_id JOIN documents d ON d.id=t.document_id WHERE d.deleted_at IS NULL AND ($1::uuid IS NULL OR e.id>$1) ORDER BY e.id LIMIT $2",
        [after, BACKUP_PAGE.metadataRows],
      )
    ).rows;
    for (const r of rows) {
      spend(r);
      const owner = threads.get(asId(r.thread_id));
      if (
        !owner ||
        typeof r.body !== "string" ||
        !Array.isArray(r.mentions) ||
        !Array.isArray(r.mention_groups)
      )
        throw inconsistent();
      const pictureId = asIdOrNull(r.picture_id);
      if (pictureId) {
        if (pictureIds.has(pictureId)) throw inconsistent();
        pictureIds.set(pictureId, owner.documentId);
      }
      owner.thread.entries.push({
        id: asId(r.id),
        authorId: asId(r.author_id),
        body: r.body,
        mentions: r.mentions.map(asId),
        mentionGroups: [...r.mention_groups],
        pictureId,
        via: r.via ?? null,
        createdAt: iso(r.created_at),
        editedAt: iso(r.edited_at),
        deletedAt: iso(r.deleted_at),
      });
    }
    if (rows.length < BACKUP_PAGE.metadataRows) break;
    after = rows.at(-1).id;
  }
  for (let after = [null, null]; ;) {
    const rows = (
      await tx.query(
        "SELECT p.thread_id, p.subject_id, p.last_read_at, p.muted FROM comment_participants p JOIN comment_threads t ON t.id=p.thread_id JOIN documents d ON d.id=t.document_id WHERE d.deleted_at IS NULL AND ($1::uuid IS NULL OR (p.thread_id, p.subject_id)>($1::uuid, $2::uuid)) ORDER BY p.thread_id, p.subject_id LIMIT $3",
        [...after, BACKUP_PAGE.metadataRows],
      )
    ).rows;
    for (const r of rows) {
      spend(r);
      const owner = threads.get(asId(r.thread_id));
      if (!owner || typeof r.muted !== "boolean") throw inconsistent();
      owner.thread.participants.push({
        subjectId: asId(r.subject_id),
        lastReadAt: iso(r.last_read_at),
        muted: r.muted,
      });
    }
    if (rows.length < BACKUP_PAGE.metadataRows) break;
    after = [rows.at(-1).thread_id, rows.at(-1).subject_id];
  }
  const pictures = [],
    wantedPictures = [...pictureIds.keys()].sort();
  for (let i = 0; i < wantedPictures.length; i += BACKUP_PAGE.metadataRows)
    for (const r of (
      await tx.query(
        "SELECT c.asset_id, c.document_id, c.uploaded_by, c.created_at, a.object_key, a.content_type, a.content_hash, a.byte_length FROM comment_pictures c JOIN asset_objects a ON a.id=c.asset_id WHERE c.asset_id=ANY($1::uuid[])",
        [wantedPictures.slice(i, i + BACKUP_PAGE.metadataRows)],
      )
    ).rows) {
      const pictureId = asId(r.asset_id),
        extension = PICTURE_EXTENSIONS[r.content_type];
      if (
        pictureIds.get(pictureId) !== asId(r.document_id) ||
        !extension ||
        typeof r.object_key !== "string" ||
        !/^sha256:[a-f0-9]{64}$/.test(r.content_hash)
      )
        throw inconsistent();
      pictures.push({
        path: `${BACKUP_COMMENTS_ROOT}/pictures/${pictureId}.${extension}`,
        pictureId,
        documentId: asId(r.document_id),
        uploadedBy: asId(r.uploaded_by),
        createdAt: iso(r.created_at),
        contentType: r.content_type,
        contentHash: r.content_hash,
        byteLength: asCount(r.byte_length),
        objectKey: r.object_key,
      });
    }
  if (pictures.length !== pictureIds.size) throw inconsistent();
  pictures.sort(byKey("path"));
  // Everyone holding a marker colour, also without an exported comment.
  const people = new Set();
  for (let after = null; ;) {
    const rows = (
      await tx.query(
        "SELECT s.id FROM subjects s WHERE s.marker_color IS NOT NULL AND ($1::uuid IS NULL OR s.id>$1) ORDER BY s.id LIMIT $2",
        [after, BACKUP_PAGE.metadataRows],
      )
    ).rows;
    for (const r of rows) {
      spend(r);
      people.add(asId(r.id));
    }
    if (rows.length < BACKUP_PAGE.metadataRows) break;
    after = rows.at(-1).id;
  }
  const byDocument = new Map();
  for (const { documentId, thread } of threads.values()) {
    people.add(thread.createdBy);
    if (thread.resolvedBy) people.add(thread.resolvedBy);
    for (const e of thread.entries) {
      people.add(e.authorId);
      for (const m of e.mentions) people.add(m);
    }
    for (const p of thread.participants) people.add(p.subjectId);
    thread.entries.sort(byTimeThenId);
    thread.participants.sort(byKey("subjectId"));
    if (!byDocument.has(documentId)) byDocument.set(documentId, []);
    byDocument.get(documentId).push(thread);
  }
  for (const p of pictures) people.add(p.uploadedBy);
  const files = [...byDocument]
    .map(([documentId, list]) => ({
      path: `${BACKUP_COMMENTS_ROOT}/${documentId}.json`,
      documentId,
      threads: list.sort(byTimeThenId),
    }))
    .sort(byKey("path"));
  return { files, pictures, personIds: people };
}

/**
 * The comment files of one backup from the snapshot's comments and people:
 * `comments/<documentId>.json` per document with threads, the referenced
 * pictures under `comments/pictures/`, and `comments/people.json` (every
 * named person and every marker colour). Deterministic: sorted, no run ID or
 * time. Null when there are neither comments nor marker colours.
 */
export function planComments({ tenantId, comments, subjects }) {
  if (!comments || (!comments.files.length && !comments.personIds.size))
    return null;
  const people = [...comments.personIds].sort().map((id) => {
    const s = subjects.get(id);
    if (!s || s.tenantId !== tenantId) throw inconsistent();
    return { id, displayName: s.displayName, markerColor: s.markerColor };
  });
  const files = comments.files.map((f) => {
    const bytes = jsonBytes({
      format: "atlas-backup-comments",
      formatVersion: 1,
      documentId: f.documentId,
      threads: f.threads,
    });
    return {
      path: f.path,
      documentId: f.documentId,
      threadCount: f.threads.length,
      entryCount: f.threads.reduce((n, t) => n + t.entries.length, 0),
      contentHash: sha256(bytes),
      byteLength: bytes.byteLength,
      bytes,
    };
  });
  const peopleBytes = jsonBytes({
    format: "atlas-backup-comment-people",
    formatVersion: 1,
    people,
  });
  return {
    files,
    pictures: comments.pictures,
    people: {
      path: BACKUP_COMMENTS_PEOPLE,
      personCount: people.length,
      contentHash: sha256(peopleBytes),
      byteLength: peopleBytes.byteLength,
      bytes: peopleBytes,
    },
  };
}

/** The manifest's `comments` section: file descriptors only, no comment text. */
export function commentsManifest(plan) {
  return {
    scope: BACKUP_COMMENTS_SCOPE,
    documentCount: plan.files.length,
    threadCount: plan.files.reduce((n, f) => n + f.threadCount, 0),
    entryCount: plan.files.reduce((n, f) => n + f.entryCount, 0),
    pictureCount: plan.pictures.length,
    personCount: plan.people.personCount,
    files: plan.files.map((f) => ({
      path: f.path,
      documentId: f.documentId,
      threadCount: f.threadCount,
      entryCount: f.entryCount,
      contentHash: f.contentHash,
      byteLength: f.byteLength,
    })),
    pictures: plan.pictures.map((p) => ({
      path: p.path,
      pictureId: p.pictureId,
      documentId: p.documentId,
      uploadedBy: p.uploadedBy,
      createdAt: p.createdAt,
      contentType: p.contentType,
      contentHash: p.contentHash,
      byteLength: p.byteLength,
    })),
    people: {
      path: plan.people.path,
      personCount: plan.people.personCount,
      contentHash: plan.people.contentHash,
      byteLength: plan.people.byteLength,
    },
  };
}

// Shared with me arrangements (DG-300, owner decision 2026-11-01: "Yes, back
// them up"): each person's own folders in Shared with me and every stored
// placement, one file per person. Inside Atlas the arrangement stays private
// to its person; the backup role reads it like private drafts. Restore is out
// of scope; the files are a readable record.
export const BACKUP_ARRANGEMENTS_ROOT = "shared-arrangements";
export const BACKUP_ARRANGEMENTS_SCOPE = Object.freeze({
  folders: "current",
  placements: "as-stored",
  restore: "not-supported",
});
// Arrangement rows are retained in the snapshot, with a bounded memory budget.
export const BACKUP_MAX_ARRANGEMENT_BYTES = 64 * 1024 * 1024;
const PLACEMENT_KINDS = new Set(["folder", "document"]);
const PLACEMENT_AREAS = new Set(["top", "everyone", "folder"]);
const byPlacement = (a, b) =>
  a.itemKind !== b.itemKind
    ? a.itemKind < b.itemKind
      ? -1
      : 1
    : a.itemId < b.itemId
      ? -1
      : a.itemId > b.itemId
        ? 1
        : 0;

/**
 * Reads every person's Shared with me arrangement inside the metadata
 * snapshot, in bounded pages. Returns the arrangements by person ID (sorted)
 * with folders (oldest first, then by ID) and placements (by kind, then item
 * ID). A placement's `basis` is kept in its stored order. A row of another
 * tenant or a placement in a folder that is not its person's fails the run.
 */
async function readSharedArrangements(tx, { tenantId }) {
  let budget = 0;
  const spend = (row) => {
    budget += Buffer.byteLength(JSON.stringify(row), "utf8");
    if (budget > BACKUP_MAX_ARRANGEMENT_BYTES) throw capacity();
  };
  const people = new Map();
  const of = (subjectId) => {
    if (!people.has(subjectId))
      people.set(subjectId, { folders: [], placements: [] });
    return people.get(subjectId);
  };
  for (let after = null; ;) {
    const rows = (
      await tx.query(
        "SELECT f.id, f.tenant_id, f.subject_id, f.parent_id, f.name, f.version, f.created_at, f.updated_at FROM shared_arrangement_folders f WHERE ($1::uuid IS NULL OR f.id>$1) ORDER BY f.id LIMIT $2",
        [after, BACKUP_PAGE.metadataRows],
      )
    ).rows;
    for (const r of rows) {
      spend(r);
      if (
        String(r.tenant_id).toLowerCase() !== tenantId ||
        typeof r.name !== "string"
      )
        throw inconsistent();
      of(asId(r.subject_id)).folders.push({
        id: asId(r.id),
        parentId: asIdOrNull(r.parent_id),
        name: r.name,
        version: asCount(r.version),
        createdAt: iso(r.created_at),
        updatedAt: iso(r.updated_at),
      });
    }
    if (rows.length < BACKUP_PAGE.metadataRows) break;
    after = rows.at(-1).id;
  }
  for (let after = null; ;) {
    const rows = (
      await tx.query(
        "SELECT p.subject_id, p.item_kind, p.item_id, p.area, p.folder_id, p.basis::text[] AS basis, p.placed_at FROM shared_placements p WHERE ($1::uuid IS NULL OR (p.subject_id, p.item_kind, p.item_id)>($1::uuid, $2::text, $3::uuid)) ORDER BY p.subject_id, p.item_kind, p.item_id LIMIT $4",
        [
          after?.subject_id ?? null,
          after?.item_kind ?? null,
          after?.item_id ?? null,
          BACKUP_PAGE.metadataRows,
        ],
      )
    ).rows;
    for (const r of rows) {
      spend(r);
      const area = r.area,
        folderId = asIdOrNull(r.folder_id);
      if (
        !PLACEMENT_KINDS.has(r.item_kind) ||
        !PLACEMENT_AREAS.has(area) ||
        (area === "folder") !== (folderId !== null) ||
        !Array.isArray(r.basis)
      )
        throw inconsistent();
      of(asId(r.subject_id)).placements.push({
        itemKind: r.item_kind,
        itemId: asId(r.item_id),
        area,
        folderId,
        basis: r.basis.map(asId),
        placedAt: iso(r.placed_at),
      });
    }
    if (rows.length < BACKUP_PAGE.metadataRows) break;
    after = rows.at(-1);
  }
  const arrangements = [...people]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([subjectId, a]) => {
      const own = new Set(a.folders.map((f) => f.id));
      for (const f of a.folders)
        if (f.parentId !== null && !own.has(f.parentId)) throw inconsistent();
      for (const p of a.placements)
        if (p.folderId !== null && !own.has(p.folderId)) throw inconsistent();
      return {
        subjectId,
        folders: a.folders.sort(byTimeThenId),
        placements: a.placements.sort(byPlacement),
      };
    });
  return arrangements;
}

/**
 * The arrangement files of one backup: `shared-arrangements/<subjectId>.json`
 * per person with at least one folder or placement. Deterministic: sorted, no
 * run ID or time. Null when nobody arranged Shared with me.
 */
export function planSharedArrangements({ tenantId, arrangements, subjects }) {
  if (!arrangements?.length) return null;
  const files = arrangements.map((a) => {
    const s = subjects.get(a.subjectId);
    if (!s || s.tenantId !== tenantId) throw inconsistent();
    const bytes = jsonBytes({
      format: "atlas-backup-shared-arrangement",
      formatVersion: 1,
      person: { id: a.subjectId, displayName: s.displayName },
      folders: a.folders,
      placements: a.placements,
    });
    return {
      path: `${BACKUP_ARRANGEMENTS_ROOT}/${a.subjectId}.json`,
      subjectId: a.subjectId,
      folderCount: a.folders.length,
      placementCount: a.placements.length,
      contentHash: sha256(bytes),
      byteLength: bytes.byteLength,
      bytes,
    };
  });
  return { files };
}

/** The manifest's `sharedArrangements` section: file descriptors only, no names. */
export function sharedArrangementsManifest(plan) {
  return {
    scope: BACKUP_ARRANGEMENTS_SCOPE,
    personCount: plan.files.length,
    folderCount: plan.files.reduce((n, f) => n + f.folderCount, 0),
    placementCount: plan.files.reduce((n, f) => n + f.placementCount, 0),
    files: plan.files.map((f) => ({
      path: f.path,
      subjectId: f.subjectId,
      folderCount: f.folderCount,
      placementCount: f.placementCount,
      contentHash: f.contentHash,
      byteLength: f.byteLength,
    })),
  };
}

// Tags (DG-319, owner design "Tags everywhere" 2026-11-07): the free-text
// tags of every exported document and every exported folder, a project's
// tags included (they live on its project folder since DG-319, no longer in
// its YAML). Tags are small and many items have a few, so they go into one
// file rather than one per item: one more file against maxDocuments, and a
// tag change shows as one line in the nightly commit. The operator
// restore puts back a document's tags (DG-572), not a folder's.
export const BACKUP_TAGS_ROOT = "tags";
export const BACKUP_TAGS_FILE = "tags/tags.json";
export const BACKUP_TAGS_SCOPE = Object.freeze({
  documents: "live",
  folders: "live",
  order: "as-stored",
  restore: "documents-only",
});
// Tag rows are retained in the snapshot, with a bounded memory budget.
export const BACKUP_MAX_TAG_BYTES = 64 * 1024 * 1024;
// The order the app shows tags in (repositories/tags.mjs): position, then key.
const byPositionThenKey = (a, b) =>
  a.position !== b.position
    ? a.position - b.position
    : a.key < b.key
      ? -1
      : a.key > b.key
        ? 1
        : 0;

/**
 * Reads, inside the metadata snapshot, the tags of the live documents and of
 * the folders outside the Trash, in bounded pages by primary key. Returns two
 * maps by item ID (sorted) of labels in the stored order and spelling. A tag
 * of an item the snapshot does not export fails the run.
 */
async function readTags(tx, { liveDocumentIds, liveFolderIds }) {
  let budget = 0;
  const spend = (row) => {
    budget += Buffer.byteLength(JSON.stringify(row), "utf8");
    if (budget > BACKUP_MAX_TAG_BYTES) throw capacity();
  };
  const read = async (sql, column, live) => {
    const byItem = new Map();
    for (let after = [null, null]; ;) {
      const rows = (await tx.query(sql, [...after, BACKUP_PAGE.metadataRows]))
        .rows;
      for (const r of rows) {
        spend(r);
        const itemId = asId(r[column]);
        if (
          !live.has(itemId) ||
          typeof r.label !== "string" ||
          !r.label ||
          typeof r.tag_key !== "string"
        )
          throw inconsistent();
        if (!byItem.has(itemId)) byItem.set(itemId, []);
        byItem.get(itemId).push({
          label: r.label,
          key: r.tag_key,
          position: asCount(r.position),
        });
      }
      if (rows.length < BACKUP_PAGE.metadataRows) break;
      after = [rows.at(-1)[column], rows.at(-1).tag_key];
    }
    return new Map(
      [...byItem]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([itemId, list]) => {
          if (new Set(list.map((t) => t.key)).size !== list.length)
            throw inconsistent();
          return [itemId, list.sort(byPositionThenKey).map((t) => t.label)];
        }),
    );
  };
  const documents = await read(
    "SELECT t.document_id, t.label, t.position, t.tag_key FROM document_tags t JOIN documents d ON d.id=t.document_id WHERE d.deleted_at IS NULL AND ($1::uuid IS NULL OR (t.document_id, t.tag_key)>($1::uuid, $2::text)) ORDER BY t.document_id, t.tag_key LIMIT $3",
    "document_id",
    liveDocumentIds,
  );
  const folders = await read(
    "SELECT t.folder_id, t.label, t.position, t.tag_key FROM folder_tags t JOIN folders f ON f.id=t.folder_id WHERE f.deleted_at IS NULL AND ($1::uuid IS NULL OR (t.folder_id, t.tag_key)>($1::uuid, $2::text)) ORDER BY t.folder_id, t.tag_key LIMIT $3",
    "folder_id",
    liveFolderIds,
  );
  return { documents, folders };
}

/**
 * The tag file of one backup: `tags/tags.json` with `documents` and
 * `folders`, each `{ <id>: [label, ...] }` by ID, labels in their stored
 * order and spelling. Deterministic: sorted, no run ID or time. Null when no
 * exported document or folder has a tag.
 */
export function planTags({ tags }) {
  if (!tags || (!tags.documents.size && !tags.folders.size)) return null;
  const bytes = jsonBytes({
    format: "atlas-backup-tags",
    formatVersion: 1,
    documents: Object.fromEntries(tags.documents),
    folders: Object.fromEntries(tags.folders),
  });
  const count = (m) => [...m.values()].reduce((n, l) => n + l.length, 0);
  return {
    files: [
      {
        path: BACKUP_TAGS_FILE,
        documentCount: tags.documents.size,
        folderCount: tags.folders.size,
        tagCount: count(tags.documents) + count(tags.folders),
        contentHash: sha256(bytes),
        byteLength: bytes.byteLength,
        bytes,
      },
    ],
  };
}

/** The manifest's `tags` section: file descriptors only, no tag text. */
export function tagsManifest(plan) {
  return {
    scope: BACKUP_TAGS_SCOPE,
    documentCount: plan.files.reduce((n, f) => n + f.documentCount, 0),
    folderCount: plan.files.reduce((n, f) => n + f.folderCount, 0),
    tagCount: plan.files.reduce((n, f) => n + f.tagCount, 0),
    files: plan.files.map((f) => ({
      path: f.path,
      documentCount: f.documentCount,
      folderCount: f.folderCount,
      tagCount: f.tagCount,
      contentHash: f.contentHash,
      byteLength: f.byteLength,
    })),
  };
}

// Document blocks (DG-165, migration 096; DG-80): a Markdown document's
// charts, tables, comparisons, pricing tables, diagram views and heroes are
// stored beside its text, and its body only names them (::block{ref=...}).
// Without them a restored text shows empty references. Per live document
// that has blocks, one file holds every live block at its current revision
// and every block revision the document's current version pins (a pin can
// name an older revision, or a block deleted since, and the text shows
// exactly that one). Each definition is checked against its stored hash.
// The operator restore puts them back with their document (DG-572).
export const BACKUP_BLOCKS_ROOT = "blocks";
export const BACKUP_BLOCKS_SCOPE = Object.freeze({
  documents: "live",
  blocks: "live-or-pinned-by-current-revision",
  revisions: "current-and-pinned",
  restore: "supported",
});
// Block definitions are retained in the snapshot, with a bounded memory
// budget (one definition is at most 1 MiB, migration 096).
export const BACKUP_MAX_BLOCK_BYTES = 64 * 1024 * 1024;
const BLOCK_KIND_NAMES = new Set([
  "chart",
  "datatable",
  "comparison",
  "pricing",
  "diagram-view",
  "hero",
]);

/**
 * Reads, inside the metadata snapshot, the blocks of the live documents:
 * every live block at its head revision, and every block revision a live
 * document's head revision pins. Bounded pages by primary key, a memory
 * budget, and each definition checked against its content hash (a mismatch
 * fails the run as `backup-integrity-failed`). Returns a map by document ID
 * (sorted) of `{revisionId, blocks}`, blocks sorted by ID.
 */
async function readBlocks(tx, { documents }) {
  const heads = new Map(documents.map((d) => [d.id, d.headRevisionId]));
  let budget = 0;
  const byDocument = new Map();
  const blockOf = (documentId, r) => {
    if (!heads.has(documentId) || !BLOCK_KIND_NAMES.has(r.kind))
      throw inconsistent();
    if (!byDocument.has(documentId)) byDocument.set(documentId, new Map());
    const blocks = byDocument.get(documentId);
    const blockId = asId(r.block_id);
    if (!blocks.has(blockId))
      blocks.set(blockId, {
        blockId,
        kind: r.kind,
        title: r.title,
        deleted: r.deleted === true,
        headRevisionId: asId(r.head_revision_id),
        pinnedRevisionId: null,
        revisions: new Map(),
      });
    const block = blocks.get(blockId);
    if (block.kind !== r.kind || block.title !== r.title) throw inconsistent();
    return block;
  };
  const revisionOf = (block, r) => {
    const revisionId = asId(r.revision_id);
    if (block.revisions.has(revisionId)) return revisionId;
    if (
      typeof r.definition_yaml !== "string" ||
      !r.definition_yaml.isWellFormed() ||
      !/^sha256:[a-f0-9]{64}$/.test(r.content_hash ?? "")
    )
      throw inconsistent();
    const bytes = Buffer.from(r.definition_yaml, "utf8");
    budget += bytes.byteLength;
    if (budget > BACKUP_MAX_BLOCK_BYTES) throw capacity();
    if (sha256(bytes) !== r.content_hash)
      throw new StoreError("backup-integrity-failed");
    block.revisions.set(revisionId, {
      revisionId,
      number: asCount(r.number),
      contentHash: r.content_hash,
      definitionYaml: r.definition_yaml,
    });
    return revisionId;
  };
  const pages = async (sql, take) => {
    for (let after = [null, null]; ;) {
      const rows = (await tx.query(sql, [...after, BACKUP_PAGE.metadataRows]))
        .rows;
      for (const r of rows) take(r);
      if (rows.length < BACKUP_PAGE.metadataRows) break;
      after = [rows.at(-1).document_id, rows.at(-1).block_id];
    }
  };
  // Every live block of a live document, at its head revision.
  await pages(
    "SELECT b.document_id, b.id AS block_id, b.kind, b.title, b.head_revision_id, false AS deleted, r.id AS revision_id, r.number, r.definition_yaml, r.content_hash FROM document_blocks b JOIN documents d ON d.id=b.document_id AND d.deleted_at IS NULL JOIN document_block_revisions r ON r.id=b.head_revision_id AND r.document_id=b.document_id AND r.block_id=b.id WHERE b.deleted_at IS NULL AND ($1::uuid IS NULL OR (b.document_id, b.id)>($1::uuid, $2::uuid)) ORDER BY b.document_id, b.id LIMIT $3",
    (r) => revisionOf(blockOf(asId(r.document_id), r), r),
  );
  // Every block revision a live document's current revision pins.
  await pages(
    "SELECT p.document_id, p.block_id, b.kind, b.title, b.head_revision_id, b.deleted_at IS NOT NULL AS deleted, r.id AS revision_id, r.number, r.definition_yaml, r.content_hash FROM revision_block_pins p JOIN documents d ON d.id=p.document_id AND d.head_revision_id=p.revision_id AND d.deleted_at IS NULL JOIN document_blocks b ON b.document_id=p.document_id AND b.id=p.block_id JOIN document_block_revisions r ON r.id=p.block_revision_id AND r.document_id=p.document_id AND r.block_id=p.block_id WHERE ($1::uuid IS NULL OR (p.document_id, p.block_id)>($1::uuid, $2::uuid)) ORDER BY p.document_id, p.block_id LIMIT $3",
    (r) => {
      const block = blockOf(asId(r.document_id), r);
      if (block.deleted !== (r.deleted === true)) throw inconsistent();
      block.pinnedRevisionId = revisionOf(block, r);
    },
  );
  const byIdOrder = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  return new Map(
    [...byDocument]
      .sort(([a], [b]) => byIdOrder(a, b))
      .map(([documentId, blocks]) => [
        documentId,
        {
          revisionId: heads.get(documentId),
          blocks: [...blocks.values()]
            .sort((a, b) => byIdOrder(a.blockId, b.blockId))
            .map((b) => ({
              ...b,
              revisions: [...b.revisions.values()].sort(
                (x, y) => x.number - y.number,
              ),
            })),
        },
      ]),
  );
}

/**
 * The block files of one backup: `blocks/<document id>.json` per live
 * document with blocks, each with the document's current revision ID and
 * its blocks by ID (kind, title, whether deleted, head and pinned revision
 * IDs, and the exported revisions with their exact definition text).
 * Deterministic: sorted, no run ID or time. Null when no live document has
 * a block.
 */
export function planBlocks({ blocks }) {
  if (!blocks || !blocks.size) return null;
  const files = [...blocks].map(
    ([documentId, { revisionId, blocks: list }]) => {
      const bytes = jsonBytes({
        format: "atlas-backup-blocks",
        formatVersion: 1,
        documentId,
        revisionId,
        blocks: list,
      });
      return {
        path: `${BACKUP_BLOCKS_ROOT}/${documentId}.json`,
        documentId,
        blockCount: list.length,
        revisionCount: list.reduce((n, b) => n + b.revisions.length, 0),
        contentHash: sha256(bytes),
        byteLength: bytes.byteLength,
        bytes,
      };
    },
  );
  return { files };
}

/** The manifest's `blocks` section: file descriptors only, no definitions. */
export function blocksManifest(plan) {
  return {
    scope: BACKUP_BLOCKS_SCOPE,
    documentCount: plan.files.length,
    blockCount: plan.files.reduce((n, f) => n + f.blockCount, 0),
    revisionCount: plan.files.reduce((n, f) => n + f.revisionCount, 0),
    files: plan.files.map((f) => ({
      path: f.path,
      documentId: f.documentId,
      blockCount: f.blockCount,
      revisionCount: f.revisionCount,
      contentHash: f.contentHash,
      byteLength: f.byteLength,
    })),
  };
}

// Proposals and publications (DG-80, owner decision 2026-11-24): what is
// published and what waits for review. Per live document, its current
// publication (the record, its frozen title and kind, the approval's
// comment, its dependencies) and the exact published bytes; per open
// proposal on a live document or folder, the record, the submitted title,
// kind and summary, and the exact submitted bytes; per open folder
// publication request of a live folder, the record with its folders and
// documents (IDs, names, hashes). Bytes the backup already holds as an
// exported document (same content hash) are not written twice; the record
// names that file. This part is the readable view of what is current and
// open; every publication, proposal and folder request of any state, with its
// bytes, is in the review-history/ part (backup-review-history.mjs). Grants,
// owners and reader lists stay out (the database restore carries
// permissions). Restore is out of scope here.
export const BACKUP_REVIEWS_SCOPE = Object.freeze({
  documents: "live",
  publications: "current",
  proposals: "open",
  folderPublications: "open",
  history: "review-history-section",
  permissions: "not-exported",
  restore: "not-supported",
});
export const BACKUP_PUBLICATIONS_ROOT = "publications";
export const BACKUP_PROPOSALS_ROOT = "proposals";
export const BACKUP_FOLDER_PUBLICATIONS_ROOT = "folder-publications";
// Titles, summaries and comments are retained in the snapshot, with a
// bounded memory budget.
export const BACKUP_MAX_REVIEW_BYTES = 64 * 1024 * 1024;

/**
 * Reads, inside the metadata snapshot, the current publications of the
 * live documents, the open proposals on live targets and the open folder
 * publication requests of live folders. Bounded pages by key, a memory
 * budget, and every row checked against the snapshot (a document, folder
 * or tenant outside it fails the run as `backup-inconsistent`). Returns
 * `{publications, proposals, folderPublications, personIds}`, each list
 * sorted by its key.
 */
async function readReviews(tx, { documents, liveFolderIds, tenantId }) {
  const live = new Map(documents.map((d) => [d.id, d]));
  let budget = 0;
  const keep = (...texts) => {
    for (const t of texts) if (t) budget += Buffer.byteLength(t, "utf8");
    if (budget > BACKUP_MAX_REVIEW_BYTES) throw capacity();
  };
  const tenantOf = (v) => {
    if (String(v ?? "").toLowerCase() !== tenantId) throw inconsistent();
  };
  const revisionOf = (r, documentId) => {
    if (!CONTENT_HASH.test(r.content_hash ?? "")) throw inconsistent();
    return {
      documentId,
      revisionId: asId(r.revision_id),
      contentHash: r.content_hash,
      byteLength: asCount(r.byte_length),
    };
  };
  // Keyset pages: `cursorOf(row)` gives the key values the next page
  // starts after (null for the first page).
  const pages = async (sql, cursorOf, take) => {
    for (let cursor = cursorOf(null); ;) {
      const rows = (await tx.query(sql, [...cursor, BACKUP_PAGE.metadataRows]))
        .rows;
      for (const r of rows) take(r);
      if (rows.length < BACKUP_PAGE.metadataRows) break;
      cursor = cursorOf(rows.at(-1));
    }
  };
  const personIds = new Set();
  // The current publication of every live document.
  const publications = new Map();
  await pages(
    "SELECT d.id AS document_id, p.id, p.number, p.revision_document_id, p.revision_id, p.proposal_id, p.author_id, p.approver_id, p.renderer_version, p.created_at, r.content_hash, octet_length(r.source_bytes)::bigint AS byte_length, m.tenant_id, m.status AS display_status, m.title, m.kind AS display_kind, q.decision_comment, q.decision_at FROM documents d JOIN publications p ON p.id=d.publication_id AND p.document_id=d.id JOIN revisions r ON r.id=p.revision_id AND r.document_id=p.revision_document_id JOIN proposals q ON q.id=p.proposal_id LEFT JOIN publication_display_metadata m ON m.publication_id=p.id WHERE d.deleted_at IS NULL AND ($1::uuid IS NULL OR d.id>$1) ORDER BY d.id LIMIT $2",
    (r) => [r?.document_id ?? null],
    (r) => {
      const documentId = asId(r.document_id);
      if (!live.has(documentId) || publications.has(documentId))
        throw inconsistent();
      if (r.display_status !== null && r.display_status !== undefined)
        tenantOf(r.tenant_id);
      const record = {
        documentId,
        publicationId: asId(r.id),
        number: asCount(r.number),
        proposalId: asId(r.proposal_id),
        authorId: asId(r.author_id),
        approverId: asId(r.approver_id),
        rendererVersion: textOrNull(r.renderer_version),
        createdAt: iso(r.created_at),
        title: r.display_status === "recorded" ? textOrNull(r.title) : null,
        kind: textOrNull(r.display_kind ?? null),
        approval: {
          comment: textOrNull(r.decision_comment),
          decidedAt: iso(r.decision_at),
        },
        documentKind: live.get(documentId).kind,
        revision: revisionOf(r, asId(r.revision_document_id)),
        dependencies: [],
      };
      if (record.number < 1) throw inconsistent();
      keep(record.title, record.approval.comment, record.rendererVersion);
      personIds.add(record.authorId).add(record.approverId);
      publications.set(documentId, record);
    },
  );
  const byPublication = new Map(
    [...publications.values()].map((p) => [p.publicationId, p]),
  );
  await pages(
    "SELECT dp.publication_id, dp.reference, dp.kind, dp.document_id, dp.revision_id, dp.content_hash, dp.hash_meaning, dp.source_publication_id, dp.source_target_document_id FROM documents d JOIN publication_dependencies dp ON dp.publication_id=d.publication_id WHERE d.deleted_at IS NULL AND ($1::uuid IS NULL OR (dp.publication_id, dp.reference)>($1::uuid, $2::text)) ORDER BY dp.publication_id, dp.reference LIMIT $3",
    (r) => [r?.publication_id ?? null, r?.reference ?? null],
    (r) => {
      const publication = byPublication.get(asId(r.publication_id));
      if (
        !publication ||
        typeof r.reference !== "string" ||
        !r.reference.isWellFormed() ||
        !CONTENT_HASH.test(r.content_hash ?? "")
      )
        throw inconsistent();
      keep(r.reference);
      publication.dependencies.push({
        reference: r.reference,
        kind: r.kind,
        documentId: asId(r.document_id),
        revisionId: asId(r.revision_id),
        contentHash: r.content_hash,
        hashMeaning: r.hash_meaning,
        sourcePublicationId: asIdOrNull(r.source_publication_id),
        sourceTargetDocumentId: asIdOrNull(r.source_target_document_id),
      });
    },
  );
  // Every open proposal on a live document or a live folder.
  const proposals = [];
  await pages(
    "SELECT q.id, q.target_document_id, q.target_folder_id, q.submitted_document_id, q.submitted_revision_id AS revision_id, q.expected_publication_id, q.resealed_revision_id, q.redraw_design, q.author_id, q.created_at, sd.kind AS document_kind, r.content_hash, octet_length(r.source_bytes)::bigint AS byte_length, m.tenant_id, m.status AS display_status, m.submitted_title, m.submitted_kind, m.submission_summary FROM proposals q JOIN documents sd ON sd.id=q.submitted_document_id JOIN revisions r ON r.id=q.submitted_revision_id AND r.document_id=q.submitted_document_id LEFT JOIN documents td ON td.id=q.target_document_id LEFT JOIN folders tf ON tf.id=q.target_folder_id LEFT JOIN proposal_display_metadata m ON m.proposal_id=q.id WHERE q.status='submitted' AND ((td.id IS NOT NULL AND td.deleted_at IS NULL) OR (tf.id IS NOT NULL AND tf.deleted_at IS NULL)) AND ($1::uuid IS NULL OR q.id>$1) ORDER BY q.id LIMIT $2",
    (r) => [r?.id ?? null],
    (r) => {
      const targetDocumentId = asIdOrNull(r.target_document_id);
      const targetFolderId = asIdOrNull(r.target_folder_id);
      if (
        (targetDocumentId === null) === (targetFolderId === null) ||
        (targetDocumentId !== null && !live.has(targetDocumentId)) ||
        (targetFolderId !== null && !liveFolderIds.has(targetFolderId)) ||
        !assetKind(r.document_kind)?.exportExtension
      )
        throw inconsistent();
      if (r.display_status !== null && r.display_status !== undefined)
        tenantOf(r.tenant_id);
      const recorded = r.display_status === "recorded";
      const record = {
        proposalId: asId(r.id),
        targetDocumentId,
        targetFolderId,
        expectedPublicationId: asIdOrNull(r.expected_publication_id),
        resealedRevisionId: asIdOrNull(r.resealed_revision_id),
        redrawDesign: textOrNull(r.redraw_design),
        authorId: asId(r.author_id),
        createdAt: iso(r.created_at),
        documentKind: r.document_kind,
        title: recorded ? textOrNull(r.submitted_title) : null,
        kind: textOrNull(r.submitted_kind ?? null),
        summary: recorded ? textOrNull(r.submission_summary) : null,
        revision: revisionOf(r, asId(r.submitted_document_id)),
      };
      keep(record.title, record.summary);
      personIds.add(record.authorId);
      proposals.push(record);
    },
  );
  // Every open folder publication request of a live folder, with the
  // folders and documents it captured. Each statement is one plain string,
  // so the backup role review (managed-db-roles.test.mjs) reads it.
  const folderPublications = new Map();
  await pages(
    "SELECT p.id, p.tenant_id, p.mode, p.status, p.requester_id, p.source_folder_id, p.destination_folder_id, p.public_folder_id, p.summary, p.created_at FROM folder_publications p JOIN folders s ON s.id=p.source_folder_id AND s.deleted_at IS NULL WHERE p.status IN ('submitted','publishing') AND ($1::uuid IS NULL OR p.id>$1) ORDER BY p.id LIMIT $2",
    (r) => [r?.id ?? null],
    (r) => {
      tenantOf(r.tenant_id);
      const sourceFolderId = asId(r.source_folder_id);
      if (
        !liveFolderIds.has(sourceFolderId) ||
        !["request", "direct"].includes(r.mode) ||
        !["submitted", "publishing"].includes(r.status)
      )
        throw inconsistent();
      const record = {
        folderPublicationId: asId(r.id),
        mode: r.mode,
        status: r.status,
        requesterId: asId(r.requester_id),
        sourceFolderId,
        destinationFolderId: asId(r.destination_folder_id),
        publicFolderId: asId(r.public_folder_id),
        summary: textOrNull(r.summary),
        createdAt: iso(r.created_at),
        folders: [],
        items: [],
      };
      keep(record.summary);
      personIds.add(record.requesterId);
      folderPublications.set(record.folderPublicationId, record);
    },
  );
  const requestOf = (v) => {
    const record = folderPublications.get(asId(v));
    if (!record) throw inconsistent();
    return record;
  };
  await pages(
    "SELECT f.folder_publication_id, f.source_folder_id, f.public_folder_id, f.public_parent_id, f.action, f.name, f.depth FROM folder_publication_folders f JOIN folder_publications p ON p.id=f.folder_publication_id JOIN folders s ON s.id=p.source_folder_id AND s.deleted_at IS NULL WHERE p.status IN ('submitted','publishing') AND ($1::uuid IS NULL OR (f.folder_publication_id, f.source_folder_id)>($1::uuid, $2::uuid)) ORDER BY f.folder_publication_id, f.source_folder_id LIMIT $3",
    (r) => [r?.folder_publication_id ?? null, r?.source_folder_id ?? null],
    (r) => {
      const name = textOrNull(r.name);
      keep(name);
      requestOf(r.folder_publication_id).folders.push({
        sourceFolderId: asId(r.source_folder_id),
        publicFolderId: asId(r.public_folder_id),
        publicParentId: asId(r.public_parent_id),
        action: r.action,
        name,
        depth: asCount(r.depth),
      });
    },
  );
  await pages(
    "SELECT i.folder_publication_id, i.position, i.source_document_id, i.source_revision_id, i.source_folder_id, i.public_document_id, i.action, i.kind, i.title, i.content_hash FROM folder_publication_items i JOIN folder_publications p ON p.id=i.folder_publication_id JOIN folders s ON s.id=p.source_folder_id AND s.deleted_at IS NULL WHERE p.status IN ('submitted','publishing') AND ($1::uuid IS NULL OR (i.folder_publication_id, i.position)>($1::uuid, $2::int)) ORDER BY i.folder_publication_id, i.position LIMIT $3",
    (r) => [r?.folder_publication_id ?? null, r?.position ?? null],
    (r) => {
      if (!CONTENT_HASH.test(r.content_hash ?? "")) throw inconsistent();
      const title = textOrNull(r.title);
      keep(title);
      requestOf(r.folder_publication_id).items.push({
        position: asCount(r.position),
        sourceDocumentId: asId(r.source_document_id),
        sourceRevisionId: asId(r.source_revision_id),
        sourceFolderId: asId(r.source_folder_id),
        publicDocumentId: asId(r.public_document_id),
        action: r.action,
        kind: r.kind,
        title,
        contentHash: r.content_hash,
      });
    },
  );
  const byIdOrder = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  for (const p of publications.values())
    p.dependencies.sort((a, b) => byIdOrder(a.reference, b.reference));
  for (const f of folderPublications.values()) {
    f.folders.sort((a, b) => byIdOrder(a.sourceFolderId, b.sourceFolderId));
    f.items.sort((a, b) => a.position - b.position);
  }
  return {
    publications: [...publications.values()].sort((a, b) =>
      byIdOrder(a.documentId, b.documentId),
    ),
    proposals: proposals.sort((a, b) => byIdOrder(a.proposalId, b.proposalId)),
    folderPublications: [...folderPublications.values()].sort((a, b) =>
      byIdOrder(a.folderPublicationId, b.folderPublicationId),
    ),
    personIds: [...personIds],
  };
}

/**
 * The review files of one backup: `publications/<document id>.json` per
 * live document with a current publication, `proposals/<proposal id>.json`
 * per open proposal and `folder-publications/<id>.json` per open folder
 * publication request, each naming its people by ID and display name
 * (every one must belong to `tenantId`). Exact published and submitted
 * bytes go beside their record (`<id><extension>`) unless an exported
 * document already holds the same bytes; the record's `bytesPath` names
 * the file either way. Deterministic: sorted, no run ID or time. Null when
 * there is nothing to export.
 */
export function planReviews({ tenantId, reviews, subjects, items }) {
  if (
    !reviews ||
    !(
      reviews.publications.length ||
      reviews.proposals.length ||
      reviews.folderPublications.length
    )
  )
    return null;
  const person = (id) => {
    const s = subjects.get(id);
    if (!s || s.tenantId !== tenantId) throw inconsistent();
    return { id, displayName: s.displayName };
  };
  // The path of an exported document with these exact bytes, if any.
  const exported = new Map();
  for (const item of [...items].sort((a, b) =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
  ))
    if (!exported.has(item.contentHash))
      exported.set(item.contentHash, item.path);
  const files = [],
    revisionFiles = [];
  const bytesOf = (root, id, kind, revision) => {
    const extension = assetKind(kind)?.exportExtension;
    if (!extension) throw inconsistent();
    const known = exported.get(revision.contentHash);
    if (known) return known;
    const path = `${root}/${id}${extension}`;
    revisionFiles.push({ path, ...revision });
    return path;
  };
  const record = (path, kind, value, counts) => {
    const bytes = jsonBytes(value);
    files.push({
      path,
      kind,
      ...counts,
      contentHash: sha256(bytes),
      byteLength: bytes.byteLength,
      bytes,
    });
  };
  for (const p of reviews.publications) {
    record(
      `${BACKUP_PUBLICATIONS_ROOT}/${p.documentId}.json`,
      "publication",
      {
        format: "atlas-backup-publication",
        formatVersion: 1,
        documentId: p.documentId,
        publicationId: p.publicationId,
        number: p.number,
        proposalId: p.proposalId,
        author: person(p.authorId),
        approver: person(p.approverId),
        rendererVersion: p.rendererVersion,
        createdAt: p.createdAt,
        title: p.title,
        kind: p.kind,
        approval: p.approval,
        revision: {
          ...p.revision,
          bytesPath: bytesOf(
            BACKUP_PUBLICATIONS_ROOT,
            p.documentId,
            p.documentKind,
            p.revision,
          ),
        },
        dependencies: p.dependencies,
      },
      { documentId: p.documentId },
    );
  }
  for (const q of reviews.proposals)
    record(
      `${BACKUP_PROPOSALS_ROOT}/${q.proposalId}.json`,
      "proposal",
      {
        format: "atlas-backup-proposal",
        formatVersion: 1,
        proposalId: q.proposalId,
        targetDocumentId: q.targetDocumentId,
        targetFolderId: q.targetFolderId,
        expectedPublicationId: q.expectedPublicationId,
        resealedRevisionId: q.resealedRevisionId,
        redrawDesign: q.redrawDesign,
        author: person(q.authorId),
        createdAt: q.createdAt,
        title: q.title,
        kind: q.kind,
        summary: q.summary,
        revision: {
          ...q.revision,
          bytesPath: bytesOf(
            BACKUP_PROPOSALS_ROOT,
            q.proposalId,
            q.documentKind,
            q.revision,
          ),
        },
      },
      { proposalId: q.proposalId },
    );
  for (const f of reviews.folderPublications) {
    const { requesterId, ...rest } = f;
    record(
      `${BACKUP_FOLDER_PUBLICATIONS_ROOT}/${f.folderPublicationId}.json`,
      "folder-publication",
      {
        format: "atlas-backup-folder-publication",
        formatVersion: 1,
        ...rest,
        requester: person(requesterId),
      },
      { folderPublicationId: f.folderPublicationId },
    );
  }
  return { files, revisionFiles };
}

/** The manifest's `reviews` section: file descriptors only, no titles or text. */
export function reviewsManifest(plan) {
  const count = (kind) => plan.files.filter((f) => f.kind === kind).length;
  return {
    scope: BACKUP_REVIEWS_SCOPE,
    publicationCount: count("publication"),
    proposalCount: count("proposal"),
    folderPublicationCount: count("folder-publication"),
    files: plan.files.map(({ bytes: _bytes, ...f }) => f),
    revisionFiles: plan.revisionFiles.map((f) => ({
      path: f.path,
      documentId: f.documentId,
      revisionId: f.revisionId,
      contentHash: f.contentHash,
      byteLength: f.byteLength,
    })),
  };
}

async function readSnapshot(tx, { limits, tenantId }) {
  const schema = (
    await tx.query(
      "SELECT count(*)::int AS count, max(version)::int AS version FROM schema_migrations",
    )
  ).rows[0];
  if (
    schema?.count !== SUPPORTED_SCHEMA_VERSION ||
    schema?.version !== SUPPORTED_SCHEMA_VERSION
  )
    throw new StoreError("backup-schema-unsupported");
  const startedAt = (await tx.query("SELECT now() AS started_at")).rows[0]
    .started_at;
  // Limits are checked before anything is listed or written.
  const totals = (
    await tx.query(
      "SELECT (SELECT count(*) FROM documents d JOIN revisions r ON r.id=d.head_revision_id AND r.document_id=d.id WHERE d.deleted_at IS NULL)::bigint AS documents, (SELECT coalesce(sum(octet_length(r.source_bytes)),0) FROM documents d JOIN revisions r ON r.id=d.head_revision_id AND r.document_id=d.id WHERE d.deleted_at IS NULL)::bigint AS bytes, (SELECT count(*) FROM folders WHERE deleted_at IS NULL)::bigint AS folders",
    )
  ).rows[0];
  const catalogTotals = (
    await tx.query(
      "SELECT count(*)::bigint AS sources, coalesce(sum(octet_length(source_text)),0)::bigint AS bytes FROM hosted_catalog_sources WHERE tenant_id=$1",
      [tenantId],
    )
  ).rows[0];
  if (BigInt(catalogTotals.bytes) > BigInt(BACKUP_MAX_CATALOG_BYTES))
    throw capacity();
  if (
    BigInt(totals.documents) + BigInt(catalogTotals.sources) >
      BigInt(limits.maxDocuments) ||
    BigInt(totals.bytes) + BigInt(catalogTotals.bytes) >
      BigInt(limits.maxTotalBytes) ||
    BigInt(totals.folders) > BigInt(limits.maxFolders)
  )
    throw capacity();
  const folders = new Map();
  for (let after = null; ;) {
    const rows = (
      await tx.query(
        "SELECT id, parent_id, name, personal_owner_id FROM folders WHERE deleted_at IS NULL AND ($1::uuid IS NULL OR id>$1) ORDER BY id LIMIT $2",
        [after, BACKUP_PAGE.metadataRows],
      )
    ).rows;
    for (const r of rows)
      folders.set(asId(r.id), {
        id: asId(r.id),
        parentId: r.parent_id === null ? null : asId(r.parent_id),
        name: r.name,
        personalOwnerId:
          r.personal_owner_id === null ? null : asId(r.personal_owner_id),
      });
    if (folders.size > limits.maxFolders) throw capacity();
    if (rows.length < BACKUP_PAGE.metadataRows) break;
    after = rows.at(-1).id;
  }
  const documents = [];
  let totalBytes = 0;
  for (let after = null; ;) {
    const rows = (
      await tx.query(
        "SELECT d.id, d.folder_id, d.owner_id, d.title, d.kind, d.visibility, d.head_revision_id, d.parent_document_id, d.position, d.created_at, r.review_base_publication_id, r.content_hash, octet_length(r.source_bytes)::bigint AS byte_length, ARRAY(SELECT a.actor_id::text FROM revisions a WHERE a.document_id=d.id AND a.parent_revision_id IS NULL ORDER BY a.id LIMIT 2) AS root_actor_ids FROM documents d JOIN revisions r ON r.id=d.head_revision_id AND r.document_id=d.id WHERE d.deleted_at IS NULL AND ($1::uuid IS NULL OR d.id>$1) ORDER BY d.id LIMIT $2",
        [after, BACKUP_PAGE.metadataRows],
      )
    ).rows;
    for (const r of rows) {
      if (
        r.root_actor_ids?.length !== 1 ||
        !/^sha256:[a-f0-9]{64}$/.test(r.content_hash)
      )
        throw inconsistent();
      const byteLength = asCount(r.byte_length);
      const createdAt = new Date(r.created_at);
      if (r.created_at === null || Number.isNaN(createdAt.getTime()))
        throw inconsistent();
      totalBytes += byteLength;
      documents.push({
        id: asId(r.id),
        folderId: asId(r.folder_id),
        ownerId: asId(r.owner_id),
        authorId: asId(r.root_actor_ids[0]),
        title: r.title,
        kind: r.kind,
        visibility: r.visibility,
        headRevisionId: asId(r.head_revision_id),
        parentDocumentId:
          r.parent_document_id === null ? null : asId(r.parent_document_id),
        position: (r.position ?? null) === null ? null : Number(r.position),
        basePublicationId: asIdOrNull(r.review_base_publication_id),
        createdAt: createdAt.toISOString(),
        contentHash: r.content_hash,
        byteLength,
      });
    }
    if (
      documents.length > limits.maxDocuments ||
      totalBytes > limits.maxTotalBytes
    )
      throw capacity();
    if (rows.length < BACKUP_PAGE.metadataRows) break;
    after = rows.at(-1).id;
  }
  if (documents.length !== asCount(totals.documents)) throw inconsistent();
  const documentImages = await readDocumentImages(tx, { documents });
  const themeArtwork = await readThemeArtwork(tx, { tenantId });
  const themeFonts = await readThemeFonts(tx, { tenantId });
  const comments = await readComments(tx, {
    liveDocumentIds: new Set(documents.map((d) => d.id)),
  });
  const sharedArrangements = await readSharedArrangements(tx, { tenantId });
  const tags = await readTags(tx, {
    liveDocumentIds: new Set(documents.map((d) => d.id)),
    liveFolderIds: new Set(folders.keys()),
  });
  const blocks = await readBlocks(tx, { documents });
  const reviews = await readReviews(tx, {
    documents,
    liveFolderIds: new Set(folders.keys()),
    tenantId,
  });
  const reviewHistory = await readReviewHistory(tx, {
    documents,
    liveFolderIds: new Set(folders.keys()),
    tenantId,
  });
  const contentDetails = await readContentDetails(tx, { documents, tenantId });
  const wanted = new Set([
    ...comments.personIds,
    ...reviews.personIds,
    ...reviewHistory.personIds,
    ...contentDetails.personIds,
  ]);
  for (const a of sharedArrangements) wanted.add(a.subjectId);
  for (const d of documents) wanted.add(d.ownerId).add(d.authorId);
  for (const f of folders.values())
    if (f.personalOwnerId) wanted.add(f.personalOwnerId);
  const subjects = new Map(),
    ids = [...wanted].sort();
  for (let i = 0; i < ids.length; i += BACKUP_PAGE.metadataRows)
    for (const r of (
      await tx.query(
        "SELECT id, tenant_id, display_name, marker_color FROM subjects WHERE id=ANY($1::uuid[])",
        [ids.slice(i, i + BACKUP_PAGE.metadataRows)],
      )
    ).rows) {
      const markerColor = r.marker_color ?? null;
      if (
        markerColor !== null &&
        !(Number.isInteger(markerColor) && markerColor >= 0 && markerColor <= 5)
      )
        throw inconsistent();
      subjects.set(asId(r.id), {
        tenantId: String(r.tenant_id).toLowerCase(),
        displayName: r.display_name,
        markerColor,
      });
    }
  const catalogSources = new Map(),
    catalogIds = documents
      .filter((d) => assetKind(d.kind)?.catalog)
      .map((d) => d.id);
  for (let i = 0; i < catalogIds.length; i += BACKUP_PAGE.metadataRows)
    for (const r of (
      await tx.query(
        "SELECT document_id, format, role, vendor FROM catalog_source_descriptors WHERE document_id=ANY($1::uuid[])",
        [catalogIds.slice(i, i + BACKUP_PAGE.metadataRows)],
      )
    ).rows)
      catalogSources.set(asId(r.document_id), {
        format: r.format,
        role: r.role,
        vendor: r.vendor,
      });
  // Unlike document revisions these texts are mutable: copy their exact bytes
  // inside the same repeatable-read transaction, never refetch after it closes.
  const hostedCatalog = [];
  let catalogBytes = 0;
  const paths = new Set();
  for (const row of (
    await tx.query(
      "SELECT tenant_id, role, vendor, source_text, revision FROM hosted_catalog_sources WHERE tenant_id=$1 ORDER BY role,vendor",
      [tenantId],
    )
  ).rows) {
    if (
      row.tenant_id !== tenantId ||
      !["vendor", "parts", "hierarchy"].includes(row.role) ||
      (row.role === "hierarchy"
        ? row.vendor !== ""
        : !/^[a-z0-9][a-z0-9-]{0,63}$/.test(row.vendor ?? "")) ||
      typeof row.source_text !== "string" ||
      !row.source_text.isWellFormed() ||
      !/^[a-f0-9]{64}$/.test(row.revision ?? "")
    )
      throw inconsistent();
    const bytes = Buffer.from(row.source_text, "utf8");
    const contentHash = sha256(bytes);
    if (contentHash !== `sha256:${row.revision}`)
      throw new StoreError("backup-integrity-failed");
    const path =
      row.role === "hierarchy"
        ? "catalog/.folders.yaml"
        : row.role === "parts"
          ? `catalog/parts/${row.vendor}.yaml`
          : `catalog/${row.vendor}.yaml`;
    if (paths.has(collisionKey(path))) throw inconsistent();
    paths.add(collisionKey(path));
    catalogBytes += bytes.byteLength;
    hostedCatalog.push({
      path,
      role: row.role,
      vendor: row.vendor || null,
      contentHash,
      byteLength: bytes.byteLength,
      bytes,
    });
    if (
      hostedCatalog.length + documents.length > limits.maxDocuments ||
      catalogBytes + totalBytes > limits.maxTotalBytes ||
      catalogBytes > BACKUP_MAX_CATALOG_BYTES
    )
      throw capacity();
  }
  if (
    hostedCatalog.length !== asCount(catalogTotals.sources) ||
    catalogBytes !== asCount(catalogTotals.bytes)
  )
    throw inconsistent();
  hostedCatalog.sort((a, b) =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
  );
  return {
    hostedCatalog,
    documentImages,
    themeArtwork,
    themeFonts,
    comments,
    sharedArrangements,
    tags,
    blocks,
    reviews,
    reviewHistory,
    contentDetails,
    startedAt: new Date(startedAt).toISOString(),
    sourceSchemaVersion: schema.version,
    folders,
    documents,
    subjects,
    catalogSources,
  };
}

function requireWriter(writer) {
  for (const name of ["writeDocument", "writeManifest", "verify"])
    if (typeof writer?.[name] !== "function")
      throw new StoreError("invalid-input");
  return writer;
}

/** Where a recorded backup went (backup_runs.destination). */
export const BACKUP_DESTINATIONS = Object.freeze(["git", "directory"]);
// A SHA-1 or SHA-256 git object ID (backup_runs.git_commit).
const GIT_COMMIT = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/;

/**
 * `store` is a backup store (backup-store.mjs) or an equivalent with
 * snapshot/read/write. `tenantId` is the Entra tenant every person in the
 * database must belong to; anything else fails the run.
 */
export function createBackupExportServices({
  store,
  tenantId,
  limits: overrides,
  page = BACKUP_PAGE,
  idFactory = randomUUID,
} = {}) {
  if (typeof tenantId !== "string" || !UUID.test(tenantId))
    throw new StoreError("invalid-input");
  for (const name of ["snapshot", "read", "write"])
    if (typeof store?.[name] !== "function")
      throw new StoreError("invalid-input");
  const limits = resolveBackupLimits(overrides);
  // Exports this service produced and has not recorded yet: a run row can be
  // written only for a real, completed export, and only once.
  const unrecorded = new WeakSet();
  return Object.freeze({
    limits,
    /**
     * Exports one complete backup into `writer`:
     * `writeDocument({path,bytes,contentHash})` per document in path order,
     * `writeManifest({name,bytes,digest})` last, then
     * `verify({documents:[{path,contentHash,byteLength}],manifest:{name,digest,byteLength}})`.
     * `reuse({path,contentHash,byteLength})` may give the bytes the previous
     * backup holds for an unchanged file of the history or details, or null;
     * they are checked like bytes from the database.
     * Writes nothing to the database. Returns the frozen export summary
     * (run ID, counts, digest; no titles, paths or YAML) for recordRun().
     */
    async exportBackup({ writer, reuse } = {}) {
      requireWriter(writer);
      if (reuse !== undefined && typeof reuse !== "function")
        throw new StoreError("invalid-input");
      const runId = idFactory();
      if (!UUID.test(runId)) throw new StoreError("invalid-input");
      const snapshot = await store.snapshot((tx) =>
        readSnapshot(tx, { limits, tenantId }),
      );
      const { areas, items } = planBackup({
        tenantId,
        limits,
        ...snapshot,
      });
      const imagePlan = planDocumentImages({
        items,
        links: snapshot.documentImages,
      });
      const imageFiles = imagePlan?.files ?? [];
      const commentPlan = planComments({
        tenantId,
        comments: snapshot.comments,
        subjects: snapshot.subjects,
      });
      const commentFiles = commentPlan
        ? [...commentPlan.files, ...commentPlan.pictures, commentPlan.people]
        : [];
      const arrangementPlan = planSharedArrangements({
        tenantId,
        arrangements: snapshot.sharedArrangements,
        subjects: snapshot.subjects,
      });
      const arrangementFiles = arrangementPlan?.files ?? [];
      const tagPlan = planTags({ tags: snapshot.tags });
      const tagFiles = tagPlan?.files ?? [];
      const blockPlan = planBlocks({ blocks: snapshot.blocks });
      const blockFiles = blockPlan?.files ?? [];
      const reviewPlan = planReviews({
        tenantId,
        reviews: snapshot.reviews,
        subjects: snapshot.subjects,
        items,
      });
      const reviewFiles = reviewPlan
        ? [...reviewPlan.files, ...reviewPlan.revisionFiles]
        : [];
      const artworkPlan = planThemeArtwork({
        pictures: snapshot.themeArtwork,
      });
      const artworkFiles = artworkPlan?.files ?? [];
      const fontPlan = planThemeFonts({ fonts: snapshot.themeFonts });
      const fontFiles = fontPlan?.files ?? [];
      const historyPlan = planReviewHistory({
        tenantId,
        history: snapshot.reviewHistory,
        subjects: snapshot.subjects,
      });
      const detailsPlan = planContentDetails({
        tenantId,
        details: snapshot.contentDetails,
        subjects: snapshot.subjects,
      });
      const recordFiles = [historyPlan, detailsPlan].flatMap((p) =>
          p ? [...p.files, p.people] : [],
        ),
        storedFiles = [historyPlan, detailsPlan].flatMap(
          (p) => p?.stored ?? [],
        ),
        historyFiles = [...recordFiles, ...storedFiles];
      // The history and the details have limits of their own.
      if (
        historyFiles.length > limits.maxHistoryFiles ||
        historyFiles.reduce((n, i) => n + i.byteLength, 0) >
          limits.maxHistoryBytes
      )
        throw new StoreError("backup-history-capacity-exceeded");
      // Image, comment, arrangement, tag, block, publication, proposal,
      // theme picture and theme font files count towards the same limits,
      // checked before any write.
      if (
        items.length +
          snapshot.hostedCatalog.length +
          imageFiles.length +
          commentFiles.length +
          arrangementFiles.length +
          tagFiles.length +
          blockFiles.length +
          reviewFiles.length +
          artworkFiles.length +
          fontFiles.length >
          limits.maxDocuments ||
        [
          ...items,
          ...snapshot.hostedCatalog,
          ...imageFiles,
          ...commentFiles,
          ...arrangementFiles,
          ...tagFiles,
          ...blockFiles,
          ...reviewFiles,
          ...artworkFiles,
          ...fontFiles,
        ].reduce((n, i) => n + i.byteLength, 0) > limits.maxTotalBytes
      )
        throw capacity();
      let written = 0,
        totalBytes = 0;
      // Asset bytes are immutable rows: fetch them by object key in bounded
      // pages after the snapshot and check them against its hash and length.
      const writeAssetFiles = async (files) => {
        for (const batch of bytePages(files, page)) {
          const rows = await store.read(
            async (tx) =>
              (
                await tx.query(
                  "SELECT b.object_key, b.bytes FROM asset_bytes b WHERE b.object_key=ANY($1::text[])",
                  [[...new Set(batch.map((f) => f.objectKey))]],
                )
              ).rows,
          );
          const byKeyMap = new Map(rows.map((r) => [r.object_key, r.bytes]));
          for (const file of batch) {
            const bytes = byKeyMap.get(file.objectKey);
            if (!Buffer.isBuffer(bytes)) throw inconsistent();
            if (
              bytes.byteLength !== file.byteLength ||
              sha256(bytes) !== file.contentHash
            )
              throw new StoreError("backup-integrity-failed");
            await writer.writeDocument({
              path: file.path,
              bytes,
              contentHash: file.contentHash,
            });
            totalBytes += file.byteLength;
          }
        }
      };
      // Revisions are immutable rows: fetch their bytes by ID in bounded
      // pages after the snapshot and check them against its document, hash
      // and length.
      const writeRevisionFiles = async (files) => {
        for (const batch of bytePages(files, page)) {
          const rows = await store.read(
            async (tx) =>
              (
                await tx.query(
                  "SELECT id, document_id, content_hash, source_bytes FROM revisions WHERE id=ANY($1::uuid[])",
                  [[...new Set(batch.map((i) => i.revisionId))]],
                )
              ).rows,
          );
          const byId = new Map(
            rows.map((r) => [String(r.id).toLowerCase(), r]),
          );
          for (const item of batch) {
            const r = byId.get(item.revisionId);
            if (
              !r ||
              String(r.document_id).toLowerCase() !== item.documentId ||
              r.content_hash !== item.contentHash ||
              !Buffer.isBuffer(r.source_bytes)
            )
              throw inconsistent();
            if (
              r.source_bytes.byteLength !== item.byteLength ||
              sha256(r.source_bytes) !== item.contentHash
            )
              throw new StoreError("backup-integrity-failed");
            await writer.writeDocument({
              path: item.path,
              bytes: r.source_bytes,
              contentHash: item.contentHash,
            });
            written++;
            totalBytes += item.byteLength;
          }
        }
      };
      await writeRevisionFiles(items);
      if (written !== items.length) throw inconsistent();
      const catalogSources = [];
      for (const source of snapshot.hostedCatalog) {
        const { bytes, ...descriptor } = source;
        await writer.writeDocument({
          path: source.path,
          bytes,
          contentHash: source.contentHash,
        });
        catalogSources.push(descriptor);
        totalBytes += bytes.byteLength;
      }
      await writeAssetFiles(imageFiles);
      if (commentPlan) {
        for (const file of commentPlan.files) {
          await writer.writeDocument({
            path: file.path,
            bytes: file.bytes,
            contentHash: file.contentHash,
          });
          totalBytes += file.byteLength;
        }
        await writeAssetFiles(commentPlan.pictures);
        await writer.writeDocument({
          path: commentPlan.people.path,
          bytes: commentPlan.people.bytes,
          contentHash: commentPlan.people.contentHash,
        });
        totalBytes += commentPlan.people.byteLength;
      }
      for (const file of [
        ...arrangementFiles,
        ...tagFiles,
        ...blockFiles,
        ...(reviewPlan?.files ?? []),
      ]) {
        await writer.writeDocument({
          path: file.path,
          bytes: file.bytes,
          contentHash: file.contentHash,
        });
        totalBytes += file.byteLength;
      }
      if (reviewPlan) {
        await writeRevisionFiles(reviewPlan.revisionFiles);
        if (written !== items.length + reviewPlan.revisionFiles.length)
          throw inconsistent();
      }
      // Theme pictures are immutable rows: fetch them by hash in bounded
      // pages after the snapshot, each from the store that listed it, and
      // check them against the hash and length.
      const fetches = {
        "theme-artwork":
          "SELECT content_hash AS hash, image_bytes AS bytes FROM theme_artwork WHERE tenant_id=$1 AND content_hash=ANY($2::text[])",
        "design-art":
          "SELECT revision AS hash, image_bytes AS bytes FROM hosted_design_art WHERE tenant_id=$1 AND revision=ANY($2::text[]) AND image_bytes IS NOT NULL",
        "design-pieces":
          "SELECT revision AS hash, image_bytes AS bytes FROM hosted_design_pieces WHERE tenant_id=$1 AND revision=ANY($2::text[]) AND image_bytes IS NOT NULL",
      };
      for (const batch of bytePages(artworkFiles, page)) {
        const found = new Map();
        for (const source of THEME_ARTWORK_SOURCES) {
          const hashes = batch
            .filter((f) => f.sources[0] === source)
            .map((f) => f.hash);
          if (!hashes.length) continue;
          const rows = await store.read(
            async (tx) =>
              (await tx.query(fetches[source], [tenantId, hashes])).rows,
          );
          for (const r of rows)
            if (!found.has(r.hash) && Buffer.isBuffer(r.bytes))
              found.set(r.hash, r.bytes);
        }
        for (const file of batch) {
          const bytes = found.get(file.hash);
          if (!Buffer.isBuffer(bytes)) throw inconsistent();
          if (
            bytes.byteLength !== file.byteLength ||
            sha256(bytes) !== file.contentHash
          )
            throw new StoreError("backup-integrity-failed");
          await writer.writeDocument({
            path: file.path,
            bytes,
            contentHash: file.contentHash,
          });
          totalBytes += file.byteLength;
        }
      }
      // Theme fonts are immutable rows too: fetched by hash in bounded pages
      // after the snapshot and checked against the hash and length (DG-549).
      for (const batch of bytePages(fontFiles, page)) {
        const rows = await store.read(
          async (tx) =>
            (
              await tx.query(
                "SELECT content_hash AS hash, font_bytes AS bytes FROM theme_fonts WHERE tenant_id=$1 AND content_hash=ANY($2::text[])",
                [tenantId, batch.map((f) => f.hash)],
              )
            ).rows,
        );
        const found = new Map(
          rows
            .filter((r) => Buffer.isBuffer(r.bytes))
            .map((r) => [r.hash, r.bytes]),
        );
        for (const file of batch) {
          const bytes = found.get(file.hash);
          if (!Buffer.isBuffer(bytes)) throw inconsistent();
          if (
            bytes.byteLength !== file.byteLength ||
            sha256(bytes) !== file.contentHash
          )
            throw new StoreError("backup-integrity-failed");
          await writer.writeDocument({
            path: file.path,
            bytes,
            contentHash: file.contentHash,
          });
          totalBytes += file.byteLength;
        }
      }
      for (const file of recordFiles) {
        await writer.writeDocument({
          path: file.path,
          bytes: file.bytes,
          contentHash: file.contentHash,
        });
        totalBytes += file.byteLength;
      }
      const { reusedCount } = await writeStoredFiles({
        files: storedFiles,
        store,
        tenantId,
        writer,
        page,
        reuse,
      });
      totalBytes += storedFiles.reduce((n, f) => n + f.byteLength, 0);
      const manifest = buildBackupManifest({
        tenantId,
        sourceSchemaVersion: snapshot.sourceSchemaVersion,
        areas,
        items,
        catalogSources,
        documentImages: imagePlan ? documentImagesManifest(imagePlan) : null,
        comments: commentPlan ? commentsManifest(commentPlan) : null,
        sharedArrangements: arrangementPlan
          ? sharedArrangementsManifest(arrangementPlan)
          : null,
        tags: tagPlan ? tagsManifest(tagPlan) : null,
        blocks: blockPlan ? blocksManifest(blockPlan) : null,
        reviews: reviewPlan ? reviewsManifest(reviewPlan) : null,
        themeArtwork: artworkPlan ? themeArtworkManifest(artworkPlan) : null,
        themeFonts: fontPlan ? themeFontsManifest(fontPlan) : null,
        reviewHistory: historyPlan ? reviewHistoryManifest(historyPlan) : null,
        contentDetails: detailsPlan
          ? contentDetailsManifest(detailsPlan)
          : null,
      });
      const bytes = manifestBytes(manifest),
        digest = sha256(bytes);
      await writer.writeManifest({ name: BACKUP_MANIFEST_NAME, bytes, digest });
      await writer.verify({
        documents: [
          ...items,
          ...catalogSources,
          ...imageFiles,
          ...commentFiles,
          ...arrangementFiles,
          ...tagFiles,
          ...blockFiles,
          ...reviewFiles,
          ...artworkFiles,
          ...fontFiles,
          ...historyFiles,
        ].map((i) => ({
          path: i.path,
          contentHash: i.contentHash,
          byteLength: i.byteLength,
        })),
        manifest: {
          name: BACKUP_MANIFEST_NAME,
          digest,
          byteLength: bytes.byteLength,
        },
      });
      const exported = Object.freeze({
        runId,
        tenantId,
        startedAt: snapshot.startedAt,
        formatVersion: BACKUP_FORMAT_VERSION,
        sourceSchemaVersion: snapshot.sourceSchemaVersion,
        documentCount: items.length,
        ...(catalogSources.length
          ? {
              catalogSourceCount: catalogSources.length,
              yamlFileCount: items.length + catalogSources.length,
            }
          : {}),
        ...(imagePlan ? { documentImageCount: imageFiles.length } : {}),
        ...(commentPlan ? { commentFileCount: commentFiles.length } : {}),
        ...(arrangementPlan
          ? { arrangementFileCount: arrangementFiles.length }
          : {}),
        ...(tagPlan ? { tagFileCount: tagFiles.length } : {}),
        ...(blockPlan ? { blockFileCount: blockFiles.length } : {}),
        ...(reviewPlan ? { reviewFileCount: reviewFiles.length } : {}),
        ...(artworkPlan ? { themeArtworkCount: artworkFiles.length } : {}),
        ...(fontPlan ? { themeFontCount: fontFiles.length } : {}),
        ...(historyFiles.length
          ? {
              historyFileCount: historyFiles.length,
              reusedFileCount: reusedCount,
            }
          : {}),
        totalBytes,
        privateDraftCount: manifest.privateDraftCount,
        teamDocumentCount:
          areas.find((a) => a.kind === "team")?.documentCount ?? 0,
        personalAreaCount: areas.filter((a) => a.kind === "personal").length,
        manifestDigest: digest,
      });
      unrecorded.add(exported);
      return exported;
    },
    /**
     * Records one immutable backup_runs row for an export of this service,
     * once. Call it only when `destination` holds the backup: 'directory'
     * (gitCommit null) after the directory was verified, or 'git' with the
     * commit confirmed as the remote branch head. Returns the report.
     */
    async recordRun({ exported, destination, gitCommit = null } = {}) {
      if (
        !unrecorded.has(exported) ||
        !BACKUP_DESTINATIONS.includes(destination) ||
        (destination === "git"
          ? typeof gitCommit !== "string" || !GIT_COMMIT.test(gitCommit)
          : gitCommit !== null)
      )
        throw new StoreError("invalid-input");
      unrecorded.delete(exported);
      const completedAt = await store.write(
        async (tx) =>
          (
            await tx.query(
              "INSERT INTO backup_runs(id, tenant_id, started_at, document_count, total_bytes, manifest_digest, format_version, source_schema_version, destination, git_commit) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING completed_at",
              [
                exported.runId,
                exported.tenantId,
                exported.startedAt,
                exported.documentCount,
                exported.totalBytes,
                exported.manifestDigest,
                exported.formatVersion,
                exported.sourceSchemaVersion,
                destination,
                gitCommit,
              ],
            )
          ).rows[0].completed_at,
      );
      return {
        backup: "complete",
        ...exported,
        completedAt: new Date(completedAt).toISOString(),
        destination,
        gitCommit,
      };
    },
  });
}
