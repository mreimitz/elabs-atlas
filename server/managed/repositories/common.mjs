import { createHash } from "node:crypto";
import { StoreError } from "../store-errors.mjs";
export function row(value) {
  if (!value) return null;
  return Object.fromEntries(
    Object.entries(value).map(([key, val]) => [
      key.replace(/_([a-z])/g, (_, c) => c.toUpperCase()),
      val instanceof Date ? val.toISOString() : val,
    ]),
  );
}
/**
 * The one INSERT of a `documents` row, for a new document and an operator restore alike
 * (DG-572). A restore passes `createdAt`, the date its backup recorded, so the document is
 * as old as it was; without one the column's default dates it now. The identity guard
 * (migrations 001, 005) refuses any later change, so the date is written here or never.
 * A column left at its default is not named: a library document names no parent, as before
 * migration 136.
 */
export async function insertDocumentRow(
  tx,
  {
    id,
    folderId,
    ownerId,
    title,
    kind,
    visibility,
    headRevisionId,
    parentDocumentId = null,
    position = null,
    createdAt = null,
  },
) {
  const columns = [
      "id",
      "folder_id",
      "owner_id",
      "title",
      "kind",
      "visibility",
      "head_revision_id",
    ],
    values = [id, folderId, ownerId, title, kind, visibility, headRevisionId];
  if (parentDocumentId !== null) {
    columns.push("parent_document_id");
    values.push(parentDocumentId);
    // DG-587: the parent's row is held, so two tables never get one place.
    if (kind === "table") {
      columns.push("position");
      values.push(
        position ??
          (
            await tx.query(
              "SELECT COALESCE(max(position)+1,0)::int AS n FROM documents WHERE parent_document_id=$1",
              [parentDocumentId],
            )
          ).rows[0].n,
      );
    }
  }
  if (createdAt !== null) {
    const date = typeof createdAt === "string" ? new Date(createdAt) : null;
    if (!date || Number.isNaN(date.getTime()))
      throw new StoreError("invalid-input");
    columns.push("created_at");
    values.push(date.toISOString());
  }
  const places = values.map((_, i) => "$" + (i + 1)).join(",");
  await tx.query(
    "INSERT INTO documents(" + columns.join(",") + ") VALUES(" + places + ")",
    values,
  );
}

export function requireRow(value) {
  if (!value) throw new StoreError("not-found");
  return row(value);
}
export function hashBytes(bytes) {
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}
export function exactBytes(value) {
  if (!(value instanceof Uint8Array)) throw new StoreError("invalid-input");
  const bytes = Buffer.from(value);
  try {
    new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new StoreError("invalid-input");
  }
  return bytes;
}
export function hash(value) {
  if (!/^[a-f0-9]{64}$/.test(value)) throw new StoreError("invalid-input");
  return value;
}
export function precondition(document, expectedVersion, expectedHead) {
  if (!/^[1-9][0-9]*$/.test(expectedVersion ?? ""))
    throw new StoreError("invalid-input");
  if (document.version !== expectedVersion)
    throw new StoreError("precondition-failed");
  if (expectedHead !== undefined && document.headRevisionId !== expectedHead)
    throw new StoreError("conflict");
}

/**
 * DG-212: which history tables an older schema lacks. The upgrade suites run
 * the services (and so the revision hooks) against databases migrated only
 * up to an earlier migration: before 040 there are no comment threads,
 * before 042 no `revisions.revision_kind`, `revision_digests` or
 * `revision_summary_edits`, before 044 no search index
 * (`document_search_text`, DG-245), before 111 no part index
 * (`document_search_parts`, DG-479). One catalog read per transaction,
 * cached on it. DG-337: it also answers the other presence probes (folder
 * publications, migration 037; override bases, 026; editing locks), so a
 * transaction sends one probe, not one per repository. DG-547: before 138
 * no theme package tables (`designPackages`, all five together). DG-150:
 * before 158 no part change queue (`partChangeNotices`), before 159 no
 * email choice (`notificationEmail`, `notification_settings.email_mode`).
 * DG-400: before 162 no directory blocks (`directoryBlocks`).
 * DG-611: before 167 no folder design systems (`folderDesignSystems`).
 * DG-629: before 169 no copied design sources (`designCopySources`).
 * DG-610: before 170 no brand settings (`brandSettings`).
 *
 * DG-337: a store hands every transaction an object of its own
 * (`tx[STORE_SCHEMA]`, one per store and so per pool, never a global).
 * Once a probe finds every table present, that answer is kept there and
 * later transactions of the store send no probe. Only that answer is kept:
 * migrations only add these tables (none drops one, and a rollback never
 * restores an older database under a running store), so a table found
 * present stays present, while an older schema (an upgrade suite's) is
 * probed in every transaction, as before, and sees a migration that adds a
 * table at its next transaction.
 */
export const STORE_SCHEMA = Symbol("atlas.storeSchema");
const historySchemas = new WeakMap();
export async function historySchema(tx) {
  let schema = historySchemas.get(tx);
  if (schema) return schema;
  const store = tx[STORE_SCHEMA];
  if (store?.complete) {
    historySchemas.set(tx, store.complete);
    return store.complete;
  }
  const found = (
    await tx.query(
      "SELECT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='public.revisions'::regclass AND attname='revision_kind' AND attnum>0 AND NOT attisdropped) AS revision_kind, to_regclass('public.revision_digests') IS NOT NULL AS digests, to_regclass('public.revision_summary_edits') IS NOT NULL AS summary_edits, to_regclass('public.comment_threads') IS NOT NULL AS comments, to_regclass('public.document_search_text') IS NOT NULL AS search_text, to_regclass('public.document_search_parts') IS NOT NULL AS search_parts, to_regclass('public.asset_grants') IS NOT NULL AS asset_grants, to_regclass('revision_override_bases') IS NOT NULL AS override_bases, to_regclass('public.folder_publications') IS NOT NULL AS folder_publications, to_regclass('public.folder_publication_items') IS NOT NULL AS folder_publication_items, to_regclass('public.editing_locks') IS NOT NULL AS editing_locks, to_regclass('public.design_package_members') IS NOT NULL AND to_regclass('public.design_package_memberships') IS NOT NULL AND to_regclass('public.design_package_draft_members') IS NOT NULL AND to_regclass('public.design_package_proposal_members') IS NOT NULL AND to_regclass('public.content_package_publications') IS NOT NULL AS design_packages, to_regclass('public.chart_conversions') IS NOT NULL AS chart_conversions, to_regclass('public.whiteboard_merges') IS NOT NULL AS whiteboard_merges, to_regclass('public.part_change_notices') IS NOT NULL AS part_change_notices, EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('public.notification_settings') AND attname='email_mode' AND attnum>0 AND NOT attisdropped) AS notification_email, to_regclass('public.subject_directory_blocks') IS NOT NULL AS directory_blocks, to_regclass('public.folder_design_systems') IS NOT NULL AS folder_design_systems, to_regclass('public.design_copy_sources') IS NOT NULL AS design_copy_sources, to_regclass('public.brand_settings') IS NOT NULL AS brand_settings",
    )
  ).rows[0];
  schema = Object.freeze({
    revisionKind: found.revision_kind === true,
    digests: found.digests === true,
    summaryEdits: found.summary_edits === true,
    comments: found.comments === true,
    searchText: found.search_text === true,
    searchParts: found.search_parts === true,
    assetGrants: found.asset_grants === true,
    overrideBases: found.override_bases === true,
    folderPublications: found.folder_publications === true,
    folderPublicationItems: found.folder_publication_items === true,
    editingLocks: found.editing_locks === true,
    designPackages: found.design_packages === true,
    chartConversions: found.chart_conversions === true,
    whiteboardMerges: found.whiteboard_merges === true,
    partChangeNotices: found.part_change_notices === true,
    notificationEmail: found.notification_email === true,
    directoryBlocks: found.directory_blocks === true,
    folderDesignSystems: found.folder_design_systems === true,
    designCopySources: found.design_copy_sources === true,
    brandSettings: found.brand_settings === true,
  });
  historySchemas.set(tx, schema);
  if (
    store !== null &&
    typeof store === "object" &&
    Object.values(schema).every((v) => v === true)
  )
    store.complete = schema;
  return schema;
}
