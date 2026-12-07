import { row } from "./common.mjs";
import { StoreError } from "../store-errors.mjs";
import { requireUuid } from "../facts.mjs";

/**
 * Advisory lock class of a document's Media (pg_advisory_xact_lock with the
 * document id's hashtext). Classes 742913001 (migrations), 742913002
 * (imports), 742913005 (move previews) and 742913010 (API keys) are taken.
 */
export const MEDIA_LOCK_CLASS = 742913011;

/** The bounds of one document's Media (RS-13 section 3; schema `MediaLimits`). */
export const MEDIA_LIMITS = Object.freeze({
  maxItems: 1000,
  maxFolders: 100,
  maxDepth: 4,
});

/** A MediaName is at most this many characters (code points). */
export const MEDIA_NAME_CHARACTERS = 100;

const ROOT = "media";
/** The unique name index of each kind of Media entry (`mediaKind` on `media-name-taken`). */
const NAME_INDEXES = new Map([
  ["document_folders_name", "folder"],
  ["document_media_items_name", "picture"],
]);

/**
 * The stored name rule (migration 032): a string of 1 to 100 code points
 * with no white space at either end. The services check the whole
 * `MediaName` schema first; this keeps a direct caller inside the table's
 * own CHECK.
 */
function requireName(name) {
  if (
    typeof name !== "string" ||
    name !== name.trim() ||
    name.length === 0 ||
    [...name].length > MEDIA_NAME_CHARACTERS
  )
    throw new StoreError("invalid-input");
  return name;
}
const optionalUuid = (value) => (value === null ? null : requireUuid(value));
const limit = (value, max) => {
  if (!Number.isSafeInteger(value) || value < 1 || value > max)
    throw new StoreError("invalid-input");
  return value;
};

/**
 * `name` with " (n)" appended, the base cut (by code point) so the result
 * stays within 100 characters and the base keeps no trailing white space.
 */
export function suffixedMediaName(name, n) {
  const suffix = ` (${n})`;
  const base = [...name]
    .slice(0, MEDIA_NAME_CHARACTERS - suffix.length)
    .join("")
    .trimEnd();
  return `${base}${suffix}`;
}

/**
 * A unique violation of a Media name index as `media-name-taken`, its
 * `mediaKind` "folder" or "picture" (folder and picture names are unique
 * separately); anything else unchanged.
 */
async function named(run) {
  try {
    return await run();
  } catch (error) {
    if (error?.code === "23505" && NAME_INDEXES.has(error.constraint)) {
      const taken = new StoreError("media-name-taken");
      taken.mediaKind = NAME_INDEXES.get(error.constraint);
      throw taken;
    }
    throw error;
  }
}

const folderModel = (r) =>
  row({
    id: r.id,
    parent_id: r.parent_id,
    name: r.name,
    version: String(r.version),
    created_at: r.created_at,
  });
const ITEM_SELECT =
  "SELECT i.id,i.folder_id,i.name,i.kind,i.asset_id,i.version,i.created_at,o.content_type,o.byte_length,o.content_hash,s.id AS created_by,s.display_name AS created_by_name,EXISTS(SELECT 1 FROM revision_assets a WHERE a.revision_id=$2 AND a.asset_id=i.asset_id) AS linked_in_head FROM document_media_items i JOIN asset_objects o ON o.id=i.asset_id JOIN subjects s ON s.id=i.created_by";
const itemModel = (r) => ({
  id: r.id,
  folderId: r.folder_id,
  name: r.name,
  kind: r.kind,
  assetId: r.asset_id,
  contentType: r.content_type,
  byteLength: Number(r.byte_length),
  contentHash: r.content_hash,
  createdAt: new Date(r.created_at).toISOString(),
  createdBy: { id: r.created_by, displayName: r.created_by_name },
  linkedInHead: r.linked_in_head === true,
  version: String(r.version),
});

/**
 * DG-157: the Media of a document that owns pictures (a Markdown document;
 * DG-536: a whiteboard; migration 032), the folders
 * (document_folders, root 'media') and the pictures filed in them
 * (document_media_items). Authorization belongs to the Media services
 * (media-services.mjs); these statements bind the exact rows of one
 * document, so a folder or item of another document is never found.
 *
 * Every write first holds the document row FOR SHARE (documents.lockShared)
 * and then the document's Media lock (`lock`), in that order, so Media
 * writes on one document serialize only for their short Media step while a
 * save excludes them all. Folder rows are locked after the Media lock.
 */
export function documentMediaRepositories(tx) {
  /** The document's Media lock, held until the transaction ends. */
  async function lock(documentId) {
    tx.write();
    requireUuid(documentId);
    await tx.query(
      `SELECT pg_advisory_xact_lock(${MEDIA_LOCK_CLASS}, hashtext($1))`,
      [documentId],
    );
  }
  async function folder(documentId, folderId, mode) {
    requireUuid(documentId);
    requireUuid(folderId);
    if (mode !== undefined) tx.write();
    const found = (
      await tx.query(
        `SELECT id,parent_id,name,version,created_at FROM document_folders WHERE id=$1 AND document_id=$2 AND root='${ROOT}'${mode === "update" ? " FOR UPDATE" : mode === "share" ? " FOR SHARE" : ""}`,
        [folderId, documentId],
      )
    ).rows[0];
    return found ? folderModel(found) : null;
  }
  async function counts(documentId) {
    requireUuid(documentId);
    const found = (
      await tx.query(
        `SELECT (SELECT count(*)::int FROM document_media_items WHERE document_id=$1) AS items,(SELECT count(*)::int FROM document_folders WHERE document_id=$1 AND root='${ROOT}') AS folders`,
        [documentId],
      )
    ).rows[0];
    return { items: found.items, folders: found.folders };
  }
  async function item(documentId, itemId, headRevisionId, { lock: mode } = {}) {
    requireUuid(documentId);
    requireUuid(itemId);
    requireUuid(headRevisionId);
    if (mode !== undefined) {
      if (mode !== "update") throw new StoreError("invalid-input");
      tx.write();
    }
    const found = (
      await tx.query(
        `${ITEM_SELECT} WHERE i.id=$1 AND i.document_id=$3${mode === "update" ? " FOR UPDATE OF i" : ""}`,
        [itemId, headRevisionId, documentId],
      )
    ).rows[0];
    return found ? itemModel(found) : null;
  }
  return {
    documentMedia: {
      lock,
      counts,
      /**
       * DG-536: the oldest picture of the document's Media whose stored
       * object holds exactly these bytes (`contentHash`) under this type, or
       * null. Under the Media lock (`lock`) the answer stays true until the
       * transaction ends, so two equal uploads never both file one.
       */
      async itemByContent(
        documentId,
        headRevisionId,
        { contentHash, contentType },
      ) {
        requireUuid(documentId);
        requireUuid(headRevisionId);
        if (typeof contentHash !== "string" || typeof contentType !== "string")
          throw new StoreError("invalid-input");
        const found = (
          await tx.query(
            `${ITEM_SELECT} WHERE i.document_id=$1 AND o.content_hash=$3 AND o.content_type=$4 AND o.status='validated' ORDER BY i.created_at,i.id LIMIT 1`,
            [documentId, headRevisionId, contentHash, contentType],
          )
        ).rows[0];
        return found ? itemModel(found) : null;
      },
      /** Every folder of the document's Media, by parent and then name ignoring case. */
      async folders(documentId, { max = MEDIA_LIMITS.maxFolders } = {}) {
        requireUuid(documentId);
        const rows = (
          await tx.query(
            `SELECT id,parent_id,name,version,created_at FROM document_folders WHERE document_id=$1 AND root='${ROOT}' ORDER BY parent_id NULLS FIRST,lower(name),name,id LIMIT $2`,
            [documentId, limit(max, MEDIA_LIMITS.maxFolders) + 1],
          )
        ).rows;
        if (rows.length > max) throw new StoreError("capacity-exceeded");
        return rows.map(folderModel);
      },
      /**
       * Every picture of the document's Media with its object and uploader,
       * by folder and then name ignoring case; `linkedInHead` against
       * `revisionId` (the head for a writer). `linkedOnly` keeps only the
       * pictures `revisionId` links (revision_assets), so each is linked.
       */
      async items(
        documentId,
        revisionId,
        { max = MEDIA_LIMITS.maxItems, linkedOnly = false } = {},
      ) {
        requireUuid(documentId);
        requireUuid(revisionId);
        if (typeof linkedOnly !== "boolean")
          throw new StoreError("invalid-input");
        const rows = (
          await tx.query(
            `${ITEM_SELECT} WHERE i.document_id=$1${linkedOnly ? " AND EXISTS(SELECT 1 FROM revision_assets l WHERE l.revision_id=$2 AND l.asset_id=i.asset_id)" : ""} ORDER BY i.folder_id NULLS FIRST,lower(i.name),i.name,i.id LIMIT $3`,
            [documentId, revisionId, limit(max, MEDIA_LIMITS.maxItems) + 1],
          )
        ).rows;
        if (rows.length > max) throw new StoreError("capacity-exceeded");
        return rows.map(itemModel);
      },
      /** One folder of this document's Media, or null; `mode` "share" or "update" locks it. */
      folder,
      /** One picture of this document's Media, or null; `{lock: "update"}` locks it. */
      item,
      /** Every folder row of the document's Media locked FOR UPDATE, in id order. */
      async lockFolders(documentId) {
        tx.write();
        requireUuid(documentId);
        return (
          await tx.query(
            `SELECT id,parent_id,name,version,created_at FROM document_folders WHERE document_id=$1 AND root='${ROOT}' ORDER BY id FOR UPDATE`,
            [documentId],
          )
        ).rows.map(folderModel);
      },
      /** Whether the folder holds a folder or a picture. */
      async folderHolds(documentId, folderId) {
        requireUuid(documentId);
        requireUuid(folderId);
        return (
          await tx.query(
            `SELECT EXISTS(SELECT 1 FROM document_folders WHERE document_id=$1 AND root='${ROOT}' AND parent_id=$2) OR EXISTS(SELECT 1 FROM document_media_items WHERE document_id=$1 AND folder_id=$2) AS holds`,
            [documentId, folderId],
          )
        ).rows[0].holds;
      },
      /** Inserts a folder; a name its parent holds is `media-name-taken`. */
      async createFolder({
        id,
        documentId,
        parentId,
        name,
        createdBy,
        createdAt,
      }) {
        tx.write();
        [id, documentId, createdBy].forEach(requireUuid);
        const created = await named(() =>
          tx.query(
            `INSERT INTO document_folders(id,document_id,root,parent_id,name,created_by,created_at) VALUES($1,$2,'${ROOT}',$3,$4,$5,$6) RETURNING id,parent_id,name,version,created_at`,
            [
              id,
              documentId,
              optionalUuid(parentId),
              requireName(name),
              createdBy,
              new Date(createdAt),
            ],
          ),
        );
        return folderModel(created.rows[0]);
      },
      /**
       * Renames or moves a folder at `version`, bumping it; a stale version
       * is `precondition-failed`, a name the new parent holds
       * `media-name-taken`.
       */
      async updateFolder({ documentId, folderId, version, name, parentId }) {
        tx.write();
        requireUuid(documentId);
        requireUuid(folderId);
        const updated = await named(() =>
          tx.query(
            `UPDATE document_folders SET name=$4,parent_id=$5,version=version+1 WHERE id=$1 AND document_id=$2 AND root='${ROOT}' AND version=$3 RETURNING id,parent_id,name,version,created_at`,
            [
              folderId,
              documentId,
              version,
              requireName(name),
              optionalUuid(parentId),
            ],
          ),
        );
        if (!updated.rows[0]) throw new StoreError("precondition-failed");
        return folderModel(updated.rows[0]);
      },
      /** Deletes an empty folder at `version`. */
      async deleteFolder({ documentId, folderId, version }) {
        tx.write();
        requireUuid(documentId);
        requireUuid(folderId);
        const deleted = await tx.query(
          `DELETE FROM document_folders WHERE id=$1 AND document_id=$2 AND root='${ROOT}' AND version=$3 RETURNING id`,
          [folderId, documentId, version],
        );
        if (!deleted.rows[0]) throw new StoreError("precondition-failed");
      },
      /**
       * Files one picture (an asset_objects row) into the document's Media,
       * the step every upload path shares; the caller has authorized the
       * write and holds the document row (FOR SHARE or FOR UPDATE) in `tx`.
       * Takes the Media lock, then: a `folderId` that is not a folder of
       * this Media is `not-found`; an object this Media already files is
       * `conflict`; a Media already holding `maxItems` pictures is
       * `media-full` (`limit: "items"`); a name the folder already holds
       * (ignoring case) gets " (2)", " (3)" and so on, never refused.
       * Returns the item as `item` reads it, with `linkedInHead` false and
       * the uploader's display name.
       */
      async file({
        documentId,
        folderId = null,
        assetId,
        name,
        createdBy,
        createdAt,
        maxItems = MEDIA_LIMITS.maxItems,
      }) {
        tx.write();
        [documentId, assetId, createdBy].forEach(requireUuid);
        requireName(name);
        limit(maxItems, MEDIA_LIMITS.maxItems);
        await lock(documentId);
        if (folderId !== null && !(await folder(documentId, folderId, "share")))
          throw new StoreError("not-found");
        // An object already filed here is a conflict, decided before the
        // name loop (the insert below skips every unique violation).
        if (
          (
            await tx.query(
              "SELECT 1 FROM document_media_items WHERE document_id=$1 AND asset_id=$2",
              [documentId, assetId],
            )
          ).rows.length
        )
          throw new StoreError("conflict");
        if ((await counts(documentId)).items >= maxItems) {
          const error = new StoreError("media-full");
          error.limit = "items";
          throw error;
        }
        const taken = new Set(
          (
            await tx.query(
              "SELECT lower(name) AS name FROM document_media_items WHERE document_id=$1 AND folder_id IS NOT DISTINCT FROM $2::uuid",
              [documentId, optionalUuid(folderId)],
            )
          ).rows.map((r) => r.name),
        );
        let candidate = name;
        // A free name exists within maxItems + 1 candidates; the insert is
        // the authority (PostgreSQL's lower() may differ from JavaScript's).
        for (let n = 2; n <= MEDIA_LIMITS.maxItems + 2; n++) {
          if (!taken.has(candidate.toLowerCase())) {
            const inserted = (
              await tx.query(
                `INSERT INTO document_media_items(id,document_id,root,folder_id,asset_id,kind,name,created_by,created_at) VALUES(gen_random_uuid(),$1,'${ROOT}',$2,$3,'picture',$4,$5,$6) ON CONFLICT DO NOTHING RETURNING id`,
                [
                  documentId,
                  optionalUuid(folderId),
                  assetId,
                  candidate,
                  createdBy,
                  new Date(createdAt),
                ],
              )
            ).rows[0];
            if (inserted) {
              const filed = (
                await tx.query(
                  `${ITEM_SELECT} WHERE i.id=$1 AND i.document_id=$3`,
                  [inserted.id, null, documentId],
                )
              ).rows[0];
              // A brand-new item: no revision can link it yet.
              return itemModel({ ...filed, linked_in_head: false });
            }
          }
          taken.add(candidate.toLowerCase());
          candidate = suffixedMediaName(name, n);
        }
        throw new StoreError("conflict");
      },
      /**
       * Renames or moves a picture at `version`, bumping it; a stale
       * version is `precondition-failed`, a name the target folder holds
       * `media-name-taken`.
       */
      async updateItem({ documentId, itemId, version, name, folderId }) {
        tx.write();
        requireUuid(documentId);
        requireUuid(itemId);
        const updated = await named(() =>
          tx.query(
            "UPDATE document_media_items SET name=$4,folder_id=$5,version=version+1 WHERE id=$1 AND document_id=$2 AND version=$3 RETURNING id",
            [
              itemId,
              documentId,
              version,
              requireName(name),
              optionalUuid(folderId),
            ],
          ),
        );
        if (!updated.rows[0]) throw new StoreError("precondition-failed");
      },
      /** Removes a picture from Media at `version`; its asset rows stay. */
      async deleteItem({ documentId, itemId, version }) {
        tx.write();
        requireUuid(documentId);
        requireUuid(itemId);
        const deleted = await tx.query(
          "DELETE FROM document_media_items WHERE id=$1 AND document_id=$2 AND version=$3 RETURNING id",
          [itemId, documentId, version],
        );
        if (!deleted.rows[0]) throw new StoreError("precondition-failed");
      },
    },
  };
}
