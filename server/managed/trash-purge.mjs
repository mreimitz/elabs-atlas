import { createHash, randomUUID } from "node:crypto";
import { holdsOrigins } from "./table-rows.mjs";

/**
 * DG-125: the permanent purge of old Trash entries. Built and switched off
 * (owner decision 2026-12-01): it never runs without a retention period, and
 * no period may be set until gate G-RETENTION records one. Only the operator
 * CLI (scripts/purge-managed.mjs) loads this module; no route, job or MCP
 * tool reaches it (scripts/tests/managed-boundary.test.mjs). It runs on a
 * dedicated connection with the migration credential, because the runtime
 * role holds no DELETE on content history (infra/azure/sql/20-runtime-grants.sql).
 *
 * A Trash entry is a deleted document that is its own entry
 * (`deleted_with_folder_id` null) or a deleted folder that is its own root
 * (`deleted_root_id = id`, with every folder and document deleted with it).
 * An entry is due when it was deleted at or before the cutoff: the
 * database's now() minus the period (a test may inject its own clock).
 *
 * Each due entry is decided and removed in its own transaction:
 *
 * 1. lock the entry's documents and folders (FOR UPDATE) and check again that
 *    it is still in the Trash and due; a restore that committed first makes
 *    it a skip; then lock the row stores of those documents (`lockStores`);
 * 2. collect every row the entry owns by following the "owner" foreign keys
 *    of `PURGE_FOREIGN_KEYS` (and the owner columns of `PURGE_SOFT_COLUMNS`)
 *    from the entry's documents and folders;
 * 3. skip the entry, removing nothing, when that set reaches a document or
 *    folder outside the entry, a permanent folder (an area slot or a Personal
 *    root), a row another kept row also owns, or when any kept row refers to
 *    a row of the set (a "reference" key, such as a copy's source, a
 *    dependency, a review target or a published design), or while a copy
 *    outside the entry still carries values of a table in it (`copiesKept`);
 * 4. otherwise write the entry's `trash_purges` receipt, which unlocks the
 *    immutability trigger for this transaction only (migration 124), delete
 *    the set in one statement, then delete the uploaded images the set used
 *    that nothing else uses (their `asset_bytes` rows go with them), and
 *    write an audit row.
 *
 * A skipped entry gets an audit row with the reason; a failed one is rolled
 * back alone and audited in a transaction of its own. Image bytes live in
 * the database (`asset_bytes`, the only storage adapter, byte-store.mjs), so
 * they leave in the same transaction as their rows: no row can point at a
 * missing image. A storage adapter outside the database would have to delete
 * its objects only after this commit.
 */
export class PurgeError extends Error {
  constructor(code, message) {
    super(message ?? code);
    this.code = code;
  }
}

export const PURGE_PERIOD_ENV = "ATLAS_TRASH_PURGE_AFTER_DAYS";
export const PURGE_PERIOD_MAX_DAYS = 36500;
export const PURGE_OFF_NOTICE =
  "The Trash purge is built and switched off. No retention period may be set until gate G-RETENTION records one (owner decision 2026-12-01).";

/** The retention period in days from its configuration text; unset refuses. */
export function parsePurgePeriod(value) {
  if (value === undefined || value === null || value === "")
    throw new PurgeError(
      "purge-period-unset",
      `No retention period is set, so nothing is purged. ${PURGE_OFF_NOTICE}`,
    );
  if (
    typeof value !== "string" ||
    !/^[1-9][0-9]{0,4}$/.test(value) ||
    Number(value) > PURGE_PERIOD_MAX_DAYS
  )
    throw new PurgeError(
      "purge-period-invalid",
      `${PURGE_PERIOD_ENV} must be a whole number of days from 1 to ${PURGE_PERIOD_MAX_DAYS}.`,
    );
  return Number(value);
}

/**
 * Every foreign key into a table the purge can remove rows from, by
 * `<child table>.<constraint>`:
 *
 * - `owner`: the child row belongs to the parent and goes with it; a child
 *   row that also points at a kept row blocks the purge (shared ownership).
 * - `cascade`: the child row goes with the parent and blocks nothing (a
 *   container edge, a notification, a preview, a search index row).
 * - `reference`: a kept child row pointing into the purge set blocks it.
 * - `asset`: the child uses an uploaded image; the image goes only when no
 *   row uses it any more.
 * - `asset-bytes`: the stored bytes of an image, removed with it.
 * - `partition-owner`: like `owner`, for a partitioned child table (DG-584,
 *   `table_rows`). Row ids (`ctid`) repeat across partitions, so such rows
 *   are never collected by `ctid`: they are removed by key, every child row
 *   whose key names a parent row of the set, in the set's one removal
 *   statement. Nothing may refer to such a child (it is no parent here):
 *   a key into it refuses the run, even one this map names.
 *   A partition's copy of the key (`conparentid` set) is not listed.
 * - `unlink` (DG-594): the child row is a kept row's index entry pointing
 *   into the set (a kept table's link into a purged table). It is removed by
 *   key in the set's one removal statement and blocks nothing; the kept row's
 *   own data stays (a link cell keeps the linked row's name as text, RS-45
 *   contract, section 4.2). It is never collected, so it never makes the
 *   kept row's owner part of the set.
 *
 * A key into such a table that this map does not name refuses the whole run
 * (`purge-schema-unclassified`), so a new table can never be purged, or left
 * dangling, by accident. scripts/integration/managed-trash-purge.test.mjs
 * compares the map with the migrated schema.
 */
export const PURGE_FOREIGN_KEYS = Object.freeze({
  // Container edges: what lies inside a folder, below a folder, in an entry.
  "documents.documents_folder_id_fkey": "cascade",
  "documents.documents_deleted_with_folder_id_fkey": "cascade",
  // DG-574: a chart goes with the document, story or whiteboard it belongs to.
  "documents.documents_parent_document_id_fkey": "cascade",
  "folders.folders_parent_id_fkey": "cascade",
  "folders.folders_deleted_root_id_fkey": "cascade",
  "documents.document_head_fk": "owner",
  "documents.document_publication_fk": "owner",
  "documents.documents_published_as_fkey": "reference",
  // DG-584: a table's row store goes with its document: its rows (a
  // partitioned table, removed by store), its change log and its own link
  // entries. DG-594: a kept table's link into a purged one no longer blocks
  // the purge; its index entry goes and its cell keeps the name as text.
  "table_stores.table_stores_document_id_fkey": "owner",
  // DG-588: a copy goes with the document it is shown in.
  "table_stores.table_stores_shown_in_fkey": "owner",
  "table_publication_answers.table_publication_answers_proposal_id_fkey":
    "cascade",
  // DG-590: a form as it was sent out goes with the form.
  "published_forms.published_forms_form_id_fkey": "cascade",
  "table_rows.table_rows_store_id_fkey": "partition-owner",
  "table_row_changes.table_row_changes_store_id_fkey": "owner",
  "table_links.table_links_store_id_fkey": "owner",
  "table_links.table_links_target_store_id_fkey": "unlink",
  // DG-586: a declined offer goes with either of its two tables.
  "table_offer_dismissals.table_offer_dismissals_store_id_fkey": "cascade",
  "table_offer_dismissals.table_offer_dismissals_target_store_id_fkey":
    "cascade",
  // DG-557: the conversion's record of a chart goes with the chart or with
  // the document it was written in, whichever is purged first.
  "chart_conversions.chart_conversions_chart_fk": "cascade",
  "chart_conversions.chart_conversions_source_fk": "cascade",
  "revision_conversions.revision_conversions_revision_fk": "owner",
  // DG-543: the record of a merge goes with either board, whichever is
  // purged first; an old link to the retired source then answers not-found.
  "whiteboard_merges.whiteboard_merges_source_fk": "cascade",
  "whiteboard_merges.whiteboard_merges_target_fk": "cascade",
  "revision_conversions.revision_conversions_authored_fk": "owner",
  // Folder-scoped rows.
  "folder_grants.folder_grants_folder_id_fkey": "owner",
  "folder_owners.folder_owners_folder_id_fkey": "owner",
  "folder_tags.folder_tags_folder_id_fkey": "owner",
  // DG-611: a folder's design system goes with the folder, and with the
  // package it names (the folder then follows the next folder up). Both
  // cascade: as an owner key, the kept folder would make the row shared and
  // hold the package's purge back.
  "folder_design_systems.folder_design_systems_folder_fk": "cascade",
  "folder_design_systems.folder_design_systems_package_fk": "cascade",
  "move_previews.move_previews_destination_folder_id_fkey": "cascade",
  // Document-scoped rows.
  "asset_access.asset_access_document_id_fkey": "owner",
  "asset_grants.asset_grants_document_id_fkey": "owner",
  "asset_presence.asset_presence_document_id_fkey": "cascade",
  "asset_uploads.asset_uploads_document_id_fkey": "owner",
  "asset_uploads.asset_uploads_document_id_expected_revision_id_fkey": "owner",
  "asset_views.asset_views_document_id_fkey": "cascade",
  "asset_views.asset_views_revision_id_fkey": "cascade",
  "asset_views.asset_views_document_id_publication_id_fkey": "cascade",
  "asset_watches.asset_watches_document_id_fkey": "cascade",
  "catalog_source_descriptors.catalog_source_descriptors_document_id_fkey":
    "owner",
  "catalog_registrations.catalog_registrations_document_id_fkey": "reference",
  "comment_pictures.comment_pictures_document_id_fkey": "owner",
  "comment_threads.comment_threads_document_id_fkey": "owner",
  "comment_threads.comment_threads_document_id_publication_id_fkey": "owner",
  "comment_threads.comment_threads_document_id_revision_id_fkey": "owner",
  "comment_threads.comment_threads_document_id_orphaned_revision_id_fkey":
    "owner",
  "comment_threads.comment_threads_document_id_resolved_revision_id_fkey":
    "owner",
  "comment_threads.comment_threads_proposal_id_fkey": "owner",
  "comment_entries.comment_entries_thread_id_fkey": "owner",
  "comment_entries.comment_entries_picture_id_fkey": "owner",
  "comment_participants.comment_participants_thread_id_fkey": "owner",
  "copy_origins.copy_origins_document_id_fkey": "owner",
  "copy_origins.copy_origins_source_document_id_fkey": "reference",
  "copy_origins.copy_origins_source_publication_id_source_document_id_sour_fkey":
    "reference",
  "design_artwork_folds.design_artwork_folds_theme_document_id_fkey":
    "reference",
  "design_artwork_folds.design_artwork_folds_theme_publication_id_fkey":
    "reference",
  "design_defaults.design_defaults_document_id_fkey": "reference",
  "design_layout_folds.design_layout_folds_document_id_fkey": "reference",
  "design_layout_folds.design_layout_folds_publication_id_fkey": "reference",
  "design_samples.design_samples_design_document_id_fkey": "cascade",
  "design_samples.design_samples_document_id_fkey": "cascade",
  "document_blocks.document_blocks_document_id_fkey": "owner",
  "document_blocks.document_blocks_head": "owner",
  "document_block_revisions.document_block_revisions_document_id_block_id_fkey":
    "owner",
  "document_folders.document_folders_document_id_fkey": "owner",
  "document_folders.document_folders_document_id_root_parent_id_fkey": "owner",
  "document_import_sources.document_import_sources_document_id_fkey": "owner",
  "document_manifest_seals.document_manifest_seals_document_id_fkey": "owner",
  "document_media_items.document_media_items_document_id_fkey": "owner",
  "document_media_items.document_media_items_document_id_root_folder_id_fkey":
    "owner",
  "document_publication_designs.document_publication_designs_document_id_publication_id_fkey":
    "owner",
  "document_publication_designs.document_publication_designs_design_document_id_design_pub_fkey":
    "reference",
  "document_search_text.document_search_text_document_id_fkey": "cascade",
  "document_search_text.document_search_text_publication_id_fkey": "cascade",
  "document_search_text.document_search_text_revision_id_fkey": "cascade",
  "document_search_parts.document_search_parts_document_id_source_fkey":
    "cascade",
  "document_tags.document_tags_document_id_fkey": "owner",
  "editing_locks.editing_locks_document_id_fkey": "cascade",
  "file_import_jobs.file_import_jobs_document_id_fkey": "owner",
  "home_featured.home_featured_document_id_fkey": "cascade",
  "project_applications.project_applications_project_document_id_fkey": "owner",
  "project_follows.project_follows_project_document_id_fkey": "cascade",
  "starter_deliveries.starter_deliveries_document_id_fkey": "reference",
  "stats_asset_daily.stats_asset_daily_document_id_fkey": "cascade",
  // Revisions and what hangs on one revision.
  "revisions.revisions_document_id_fkey": "owner",
  "revisions.revisions_document_id_parent_revision_id_fkey": "owner",
  "revisions.revisions_document_id_restored_from_revision_id_fkey": "owner",
  "revisions.revisions_review_target_id_fkey": "reference",
  "revisions.revision_base_fk": "reference",
  "revision_assets.revision_assets_revision_id_fkey": "owner",
  "revision_block_pins.revision_block_pins_revision_id_fkey": "owner",
  "revision_block_pins.revision_block_pins_document_id_block_id_block_revision_id_fkey":
    "owner",
  "revision_catalog_manifests.revision_catalog_manifests_revision_id_fkey":
    "owner",
  "revision_catalog_snapshots.revision_catalog_snapshots_revision_id_fkey":
    "owner",
  "revision_catalog_sources.revision_catalog_sources_revision_id_reference_fkey":
    "owner",
  "revision_catalog_sources.revision_catalog_sources_document_id_fkey":
    "reference",
  "revision_catalog_sources.revision_catalog_sources_document_id_source_revision_id_co_fkey":
    "reference",
  "revision_catalog_sources.revision_catalog_sources_source_publication_id_source_targ_fkey":
    "reference",
  "revision_dependencies.revision_dependencies_revision_id_fkey": "owner",
  "revision_dependencies.revision_dependencies_document_id_dependency_revision_id_fkey":
    "reference",
  "revision_dependencies.dependency_exact_publication": "reference",
  "revision_digests.revision_digests_revision_id_fkey": "owner",
  "revision_manifest_seals.revision_manifest_seals_revision_id_fkey": "owner",
  "revision_override_bases.revision_override_bases_revision_id_fkey": "owner",
  "revision_override_bases.revision_override_bases_basis_revision_id_fkey":
    "reference",
  "revision_summary_edits.revision_summary_edits_document_id_revision_id_fkey":
    "owner",
  "template_migration_diagnostics.template_migration_diagnostics_document_id_revision_id_fkey":
    "owner",
  "template_migration_diagnostics.template_migration_diagnostic_template_document_id_publica_fkey":
    "reference",
  "catalog_reference_edges.catalog_reference_edges_source_document_id_revision_id_fkey":
    "owner",
  "catalog_reference_edges.catalog_reference_edges_source_document_id_publication_id_fkey":
    "owner",
  "reference_edges.reference_edges_source_document_id_revision_id_fkey":
    "owner",
  "reference_edges.reference_edges_source_document_id_publication_id_fkey":
    "owner",
  "reader_marks.reader_marks_revision_id_fkey": "cascade",
  "reader_marks.reader_marks_part_document_id_publication_id_fkey": "cascade",
  "exports.exports_document_id_revision_id_fkey": "owner",
  "exports.export_record_publication": "reference",
  "export_parts.export_parts_export_id_fkey": "owner",
  "export_parts.export_parts_revision_id_fkey": "reference",
  "export_parts.export_part_draft_revision": "reference",
  "export_parts.export_part_publication": "reference",
  "export_part_seals.export_part_seals_export_id_fkey": "owner",
  "folder_publication_items.folder_publication_items_source_document_id_source_revisio_fkey":
    "reference",
  // Publications and what hangs on one publication.
  "publications.publications_document_id_fkey": "owner",
  "publications.publication_reviewed_source": "owner",
  "publications.publications_revision_document_id_fkey": "reference",
  "publications.publications_revision_document_id_revision_id_fkey":
    "reference",
  "publication_dependencies.publication_dependencies_publication_id_fkey":
    "owner",
  "publication_dependencies.publication_dependencies_document_id_revision_id_fkey":
    "reference",
  "publication_dependencies.dependency_exact_publication": "reference",
  "publication_display_metadata.publication_display_metadata_publication_id_fkey":
    "owner",
  "publication_display_metadata.publication_display_metadata_publication_id_source_reviewe_fkey":
    "owner",
  "publication_manifest_seals.publication_manifest_seals_publication_id_fkey":
    "owner",
  "content_theme_publications.content_theme_publications_document_id_publication_id_fkey":
    "owner",
  "content_theme_publications.content_theme_publications_theme_document_id_theme_publica_fkey":
    "reference",
  "story_publication_templates.story_publication_templates_document_id_publication_id_fkey":
    "owner",
  "story_publication_templates.story_publication_templates_template_document_id_template__fkey":
    "reference",
  // DG-547: theme packages. A package's own rows go with the package; a
  // kept package (or content approved on it) blocks the purge of a member
  // or package publication it names.
  "design_package_memberships.design_package_memberships_package_fk": "owner",
  "design_package_memberships.design_package_memberships_member_fk":
    "reference",
  "design_package_members.design_package_members_package_fk": "owner",
  "design_package_members.design_package_members_member_fk": "reference",
  // DG-629: a copied design draft's recorded source goes with the draft, and
  // with the source publication. Both cascade: as an owner key, the kept copy
  // would make the row shared and hold the original's purge back.
  "design_copy_sources.design_copy_sources_document_fk": "cascade",
  "design_copy_sources.design_copy_sources_publication_fk": "cascade",
  "design_package_draft_members.design_package_draft_members_draft_fk": "owner",
  "design_package_draft_members.design_package_draft_members_member_fk":
    "reference",
  "design_package_draft_members.design_package_draft_members_member_draft_fk":
    "owner",
  "design_package_proposal_members.design_package_proposal_members_proposal_fk":
    "owner",
  "design_package_proposal_members.design_package_proposal_members_revision_fk":
    "owner",
  "design_package_proposal_members.design_package_proposal_members_expected_fk":
    "reference",
  "content_package_publications.content_package_publications_content_fk":
    "owner",
  "content_package_publications.content_package_publications_package_fk":
    "reference",
  // Proposals: owned by every document they name, so a proposal between a
  // purged and a kept document blocks the purge.
  "proposals.proposals_target_document_id_fkey": "owner",
  "proposals.proposals_submitted_document_id_fkey": "owner",
  "proposals.proposals_created_document_id_fkey": "owner",
  "proposals.proposal_base_fk": "owner",
  "proposals.proposal_approved_revision": "owner",
  "proposals.proposal_created_revision": "owner",
  "proposals.proposal_resealed_revision": "owner",
  "proposals.proposal_submitted_revision": "owner",
  "proposals.proposals_submitted_revision_id_submitted_document_id_targ_fkey":
    "owner",
  "proposal_display_metadata.proposal_display_metadata_proposal_id_fkey":
    "owner",
  "proposal_manifest_seals.proposal_manifest_seals_proposal_id_fkey": "owner",
  "review_approval_receipts.review_approval_receipts_proposal_id_fkey": "owner",
  "template_review_stories.template_review_stories_proposal_id_fkey": "owner",
  // Notifications go with what they are about.
  "notification_entries.notification_entries_thread_id_fkey": "cascade",
  "notification_entries.notification_entries_comment_id_fkey": "cascade",
  "notification_entries.notification_entries_application_id_fkey": "cascade",
  "notification_entries.notification_entries_proposal_id_fkey": "cascade",
  "notification_entries.notification_entries_part_document_id_publication_id_fkey":
    "cascade",
  // DG-150: a part change still waiting to reach the inboxes goes with the
  // publication it names.
  "part_change_notices.part_change_notices_publication_fk": "cascade",
  // Uploaded images and their bytes.
  "asset_bytes.asset_bytes_object_key_fkey": "asset-bytes",
  "asset_uploads.asset_uploads_asset_id_fkey": "asset",
  "comment_pictures.comment_pictures_asset_id_fkey": "asset",
  "document_import_sources.document_import_sources_asset_id_fkey": "asset",
  "document_media_items.document_media_items_asset_id_fkey": "asset",
  "exports.exports_asset_id_fkey": "asset",
  "publications.publication_artifact_fk": "asset",
  "revision_assets.revision_assets_asset_id_fkey": "asset",
});

/**
 * Identifier columns without a foreign key (`*document_id`, `*folder_id`,
 * `*revision_id`, `*asset_id`, `*publication_id`, `resource_id`,
 * `object_key`), by `<table>.<column>`: `owner` rows go with the row they
 * name, `reference` rows block its purge, `ignore` columns are history or an
 * identity of their own. Every such column of the schema must be named here,
 * or the run refuses (`purge-schema-unclassified`).
 */
export const PURGE_SOFT_COLUMNS = Object.freeze({
  "notification_entries.document_id": { use: "owner", target: ["documents"] },
  "move_previews.resource_id": {
    use: "owner",
    target: ["documents", "folders"],
  },
  "reader_marks.document_id": { use: "reference", target: ["documents"] },
  "reference_edges.target_document_id": {
    use: "reference",
    target: ["documents"],
  },
  "template_review_stories.document_id": {
    use: "reference",
    target: ["documents"],
  },
  "document_search_text.closure_revision_id": {
    use: "reference",
    target: ["revisions"],
  },
  "document_search_parts.revision_id": {
    use: "reference",
    target: ["revisions"],
  },
  "file_import_jobs.folder_id": { use: "reference", target: ["folders"] },
  "file_import_jobs.revision_id": { use: "reference", target: ["revisions"] },
  "folder_publication_folders.public_folder_id": {
    use: "reference",
    target: ["folders"],
  },
  "folder_publication_folders.source_folder_id": {
    use: "reference",
    target: ["folders"],
  },
  "folder_publication_items.public_document_id": {
    use: "reference",
    target: ["documents"],
  },
  "folder_publications.destination_folder_id": {
    use: "reference",
    target: ["folders"],
  },
  "folder_publications.public_folder_id": {
    use: "reference",
    target: ["folders"],
  },
  "folder_publications.source_folder_id": {
    use: "reference",
    target: ["folders"],
  },
  "proposals.publication_document_id": {
    use: "reference",
    target: ["documents"],
  },
  "proposals.publication_revision_document_id": {
    use: "reference",
    target: ["documents"],
  },
  "proposals.publication_revision_id": {
    use: "reference",
    target: ["revisions"],
  },
  "proposals.target_folder_id": { use: "reference", target: ["folders"] },
  // History keeps naming what it was about; an identity of its own.
  "audit.resource_id": { use: "ignore" },
  // DG-150: a waiting part change names the publication it replaced and the
  // document an owned chart was published with only to leave them out of
  // the inbox entries; it goes with its own publication.
  "part_change_notices.previous_publication_id": { use: "ignore" },
  "part_change_notices.parent_document_id": { use: "ignore" },
  // DG-593: the table document a chart's fixed copy was taken of. The copy
  // goes with the document it is shown in (`shown_in`), and nothing is read
  // through this id. What keeps the table while the copy is there is the copy's
  // `source_store_id` and its origins (`copiesKept`), not this column.
  "table_stores.source_document_id": { use: "ignore" },
  // DG-590: whose answer of a form a row is goes with the row's store. It has
  // no foreign key; the triggers of migration 179 then find nothing to do.
  "form_answers.store_id": { use: "owner", target: ["table_stores"] },
  // DG-590: the publication a form went out with is the form's own, so the row
  // goes with the form (its foreign key, above).
  // `published_forms.table_id` needs no entry: SOFT_COLUMN_PATTERN does not
  // match the name, and an entry for a column the scan does not report stops
  // every purge as unclassified. A purged table never keeps a form alive, and
  // the form then takes no answers (published-forms.mjs, form-answers.mjs).
  "published_forms.publication_id": { use: "ignore" },
  // DG-615: the receipts of erased rows outlive their table.
  "table_erasures.store_id": { use: "ignore" },
  "table_erasure_runs.store_id": { use: "ignore" },
  // DG-592: where the tables of an unfinished import are to go. The import
  // lives half an hour, and every step of it looks the folder up first; a
  // folder is never kept for it.
  "table_imports.folder_id": { use: "ignore" },
  "event_outbox.resource_id": { use: "ignore" },
  "asset_objects.object_key": { use: "ignore" },
});

const SOFT_COLUMN_PATTERN =
  "(document_id|folder_id|revision_id|asset_id|publication_id)$|^resource_id$|^object_key$|^store_id$";

const quote = (name) => `"${String(name).replaceAll('"', '""')}"`;
const table = (name) => `public.${quote(name)}`;
const match = (childAlias, childColumns, parentAlias, parentColumns) =>
  childColumns
    .map(
      (column, i) =>
        `${childAlias}.${quote(column)}=${parentAlias}.${quote(parentColumns[i])}`,
    )
    .join(" AND ");

/**
 * The purge graph of the connected database: every edge the purge follows or
 * checks, and the names of keys and columns the maps above do not classify.
 */
export async function readPurgeSchema(client) {
  const keys = (
    await client.query(
      `SELECT c.conname AS name, ch.relname AS child, pa.relname AS parent,
        ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY k(n,i)
          JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.n ORDER BY k.i) AS child_columns,
        ARRAY(SELECT a.attname::text FROM unnest(c.confkey) WITH ORDINALITY k(n,i)
          JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.n ORDER BY k.i) AS parent_columns
       FROM pg_constraint c JOIN pg_class ch ON ch.oid=c.conrelid
       JOIN pg_class pa ON pa.oid=c.confrelid JOIN pg_namespace n ON n.oid=ch.relnamespace
       WHERE c.contype='f' AND n.nspname='public' AND c.conparentid=0 ORDER BY ch.relname, c.conname`,
    )
  ).rows.map((row) => ({
    name: `${row.child}.${row.name}`,
    child: row.child,
    parent: row.parent,
    childColumns: row.child_columns,
    parentColumns: row.parent_columns,
  }));
  // The tables the purge can remove rows from: the entry's documents and
  // folders, everything reachable from them by owner, cascade or
  // partition-owner keys, and uploaded images with their bytes. A
  // partition-owner child is purgeable too, so a new key into it is reported
  // below and refuses the run.
  const purgeable = new Set(["documents", "folders"]);
  for (let grew = true; grew;) {
    grew = false;
    for (const key of keys) {
      const use = PURGE_FOREIGN_KEYS[key.name];
      if (
        (use === "owner" || use === "cascade" || use === "partition-owner") &&
        purgeable.has(key.parent) &&
        !purgeable.has(key.child)
      ) {
        purgeable.add(key.child);
        grew = true;
      }
    }
  }
  purgeable.add("asset_objects");
  purgeable.add("asset_bytes");
  const unclassified = [];
  const known = new Set(keys.map((key) => key.name));
  // A partition-owner child is never collected by row, so the purge cannot
  // follow or check a key into it: such a key refuses the run even when the
  // map names it.
  const partitionChildren = new Set(
    keys
      .filter((key) => PURGE_FOREIGN_KEYS[key.name] === "partition-owner")
      .map((key) => key.child),
  );
  for (const key of keys)
    if (
      purgeable.has(key.parent) &&
      (!PURGE_FOREIGN_KEYS[key.name] || partitionChildren.has(key.parent))
    )
      unclassified.push(key.name);
  for (const name of Object.keys(PURGE_FOREIGN_KEYS))
    if (!known.has(name)) unclassified.push(name);
  const soft = (
    await client.query(
      `SELECT c.table_name AS child, c.column_name AS column
       FROM information_schema.columns c
       WHERE c.table_schema='public' AND c.column_name ~ $1
        AND NOT EXISTS(SELECT 1 FROM pg_constraint k
          JOIN pg_attribute a ON a.attrelid=k.conrelid AND a.attnum=ANY(k.conkey)
          WHERE k.contype='f' AND k.conrelid=format('public.%I', c.table_name)::regclass
           AND a.attname=c.column_name)
        AND EXISTS(SELECT 1 FROM pg_class r JOIN pg_namespace n ON n.oid=r.relnamespace
          WHERE n.nspname='public' AND r.relname=c.table_name AND r.relkind='r')
       ORDER BY 1, 2`,
      [SOFT_COLUMN_PATTERN],
    )
  ).rows;
  const softKnown = new Set();
  const softEdges = [];
  for (const { child, column } of soft) {
    const name = `${child}.${column}`;
    softKnown.add(name);
    const rule = PURGE_SOFT_COLUMNS[name];
    if (!rule) {
      unclassified.push(name);
      continue;
    }
    for (const parent of rule.target ?? [])
      softEdges.push({
        name,
        child,
        parent,
        childColumns: [column],
        parentColumns: ["id"],
        use: rule.use,
      });
  }
  for (const name of Object.keys(PURGE_SOFT_COLUMNS))
    if (!softKnown.has(name)) unclassified.push(name);
  const edges = keys
    .filter((key) => PURGE_FOREIGN_KEYS[key.name])
    .map((key) => ({ ...key, use: PURGE_FOREIGN_KEYS[key.name] }));
  return {
    unclassified: unclassified.sort(),
    purgeable: [...purgeable].sort(),
    follow: [...edges, ...softEdges].filter(
      (edge) =>
        (edge.use === "owner" || edge.use === "cascade") &&
        edge.child !== "asset_bytes",
    ),
    owned: [...edges, ...softEdges].filter((edge) => edge.use === "owner"),
    references: [...edges, ...softEdges].filter(
      (edge) => edge.use === "reference",
    ),
    assets: edges.filter((edge) => edge.use === "asset"),
    partitioned: edges.filter((edge) => edge.use === "partition-owner"),
    unlinked: edges.filter((edge) => edge.use === "unlink"),
  };
}

const SET = "pg_temp.atlas_purge_set";

/** Every row the locked entry owns, by following owner and cascade edges. */
async function collect(client, schema) {
  for (let added = 1; added > 0;) {
    added = 0;
    for (const edge of schema.follow) {
      const result = await client.query(
        `INSERT INTO ${SET}(tbl,tid)
         SELECT $1, c.ctid FROM ${SET} s
         JOIN ${table(edge.parent)} p ON s.tbl=$2 AND p.ctid=s.tid
         JOIN ${table(edge.child)} c ON ${match("c", edge.childColumns, "p", edge.parentColumns)}
         ON CONFLICT DO NOTHING`,
        [edge.child, edge.parent],
      );
      added += result.rowCount;
    }
  }
}

/** Why the collected set must stay, or null when it may go. */
async function blocker(client, schema, entry) {
  const outside = async (tableName, ids) =>
    (
      await client.query(
        `SELECT 1 FROM ${SET} s JOIN ${table(tableName)} r ON s.tbl=$1 AND r.ctid=s.tid
         WHERE NOT r.id=ANY($2::uuid[]) LIMIT 1`,
        [tableName, ids],
      )
    ).rowCount > 0;
  if (
    (await outside("documents", entry.documentIds)) ||
    (await outside("folders", entry.folderIds))
  )
    return "contains-other-entry";
  if (
    (
      await client.query(
        `SELECT 1 FROM ${SET} s JOIN public.folders f ON s.tbl='folders' AND f.ctid=s.tid
         WHERE f.slot IS NOT NULL OR f.personal_owner_id IS NOT NULL LIMIT 1`,
      )
    ).rowCount
  )
    return "permanent-folder";
  for (const edge of schema.owned) {
    const nonNull = edge.childColumns
      .map((column) => `c.${quote(column)} IS NOT NULL`)
      .join(" AND ");
    const shared = await client.query(
      `SELECT 1 FROM ${SET} s JOIN ${table(edge.child)} c ON s.tbl=$1 AND c.ctid=s.tid
       WHERE ${nonNull} AND EXISTS(SELECT 1 FROM ${table(edge.parent)} p
        WHERE ${match("c", edge.childColumns, "p", edge.parentColumns)}
         AND NOT EXISTS(SELECT 1 FROM ${SET} t WHERE t.tbl=$2 AND t.tid=p.ctid))
       LIMIT 1`,
      [edge.child, edge.parent],
    );
    if (shared.rowCount) return `shared:${edge.name}`;
  }
  for (const edge of schema.references) {
    const referenced = await client.query(
      `SELECT 1 FROM ${SET} t JOIN ${table(edge.parent)} p ON t.tbl=$1 AND p.ctid=t.tid
       JOIN ${table(edge.child)} c ON ${match("c", edge.childColumns, "p", edge.parentColumns)}
       WHERE NOT EXISTS(SELECT 1 FROM ${SET} s WHERE s.tbl=$2 AND s.tid=c.ctid)
       LIMIT 1`,
      [edge.parent, edge.child],
    );
    if (referenced.rowCount) return `referenced:${edge.name}`;
  }
  return null;
}

/** How many of the documents that hold an entry the report names. */
export const PURGE_HOLDERS_LISTED = 20;

/**
 * DG-593 (supervisor decision 2027-01-02): what outside the collected set still
 * carries values of a table in it, or null. A copy names the store it was taken
 * from (`source_store_id`); a cell worked out with a row of a further table has
 * an origin entry that names that table's store. Both always name the store of
 * the table itself, never one of a copy, so one look finds them all. While such
 * a copy is there the table stays: a person's answer can then still be removed
 * from both. Copies of earlier publications, of requests and of documents that
 * were moved out of Public count; an ordinary link does not, it is unlinked.
 *
 * `holders`: the documents those copies are shown in, by id, each with the
 * tables of the entry it holds. Two tables that hold each other name each other.
 * `other-request` is a request that is missing, or was decided otherwise: its
 * copies should be gone, so an operator has to look (runbook 11).
 */
async function copiesKept(client) {
  const { rows } = await client.query(
    `WITH going AS (
       SELECT s.id, s.document_id FROM ${SET} t
       JOIN public.table_stores s ON t.tbl='table_stores' AND s.ctid=t.tid
     ), tie AS (
       SELECT h.id, h.shown_in, h.proposal_id, g.document_id AS held, true AS taken
        FROM going g JOIN public.table_stores h ON h.source_store_id=g.id
       UNION ALL
       SELECT h.id, h.shown_in, h.proposal_id, l.held, false
        FROM (SELECT DISTINCT k.store_id, g.document_id AS held
               FROM going g JOIN public.table_links k ON k.target_store_id=g.id) l
        JOIN public.table_stores h ON h.id=l.store_id AND ${holdsOrigins("h")}
     ), kept AS (
       SELECT tie.* FROM tie WHERE NOT EXISTS(SELECT 1 FROM going g WHERE g.id=tie.id)
     )
     SELECT k.shown_in::text AS id, d.parent_document_id::text AS parent_id,
       d.deleted_at IS NOT NULL AS in_trash, bool_or(k.taken) AS taken,
       array_agg(DISTINCT CASE
         WHEN p.id IS NOT NULL AND p.id IS NOT DISTINCT FROM d.publication_id THEN 'published'
         WHEN p.id IS NOT NULL THEN 'earlier-publication'
         WHEN r.status='submitted' THEN 'waiting-request'
         WHEN r.status='changes-requested' THEN 'sent-back-request'
         ELSE 'other-request' END) AS copies,
       array_agg(DISTINCT k.held::text) AS tables
      FROM kept k LEFT JOIN public.documents d ON d.id=k.shown_in
      LEFT JOIN public.publications p
       ON p.document_id=k.shown_in AND p.proposal_id=k.proposal_id
      LEFT JOIN public.proposals r ON r.id=k.proposal_id
      GROUP BY k.shown_in, d.id ORDER BY k.shown_in`,
  );
  if (!rows.length) return null;
  return {
    reason: `copied:${rows.some((row) => row.taken) ? "table_stores.source_store_id" : "table_links.target_store_id"}`,
    heldBy: rows.length,
    holders: rows.slice(0, PURGE_HOLDERS_LISTED).map((row) => ({
      documentId: row.id,
      parentDocumentId: row.parent_id,
      inTrash: row.in_trash,
      copies: row.copies,
      tables: row.tables,
    })),
  };
}

/**
 * Remove the collected set in one statement, with the rows of partitioned
 * children (`partition-owner`) whose parent row is in the set; rows removed
 * by table.
 */
async function removeSet(client, schema) {
  const tables = (
    await client.query(`SELECT DISTINCT tbl FROM ${SET} ORDER BY tbl`)
  ).rows.map((row) => row.tbl);
  if (!tables.length) return {};
  const ctes = tables.map(
    (name, i) =>
      `d${i} AS (DELETE FROM ${table(name)} WHERE ctid IN (SELECT tid FROM ${SET} WHERE tbl=${`$${i + 1}`}) RETURNING 1)`,
  );
  const names = [...tables];
  for (const edge of schema.partitioned) {
    if (!tables.includes(edge.parent)) continue;
    const parent = tables.indexOf(edge.parent) + 1;
    const childKey = edge.childColumns.map(quote).join(",");
    const parentKey = edge.parentColumns.map((c) => `p.${quote(c)}`).join(",");
    ctes.push(
      `d${names.length} AS (DELETE FROM ${table(edge.child)} WHERE (${childKey}) IN (SELECT ${parentKey} FROM ${table(edge.parent)} p WHERE p.ctid IN (SELECT tid FROM ${SET} WHERE tbl=$${parent})) RETURNING 1)`,
    );
    names.push(edge.child);
  }
  // DG-594: kept rows' index entries into the set (`unlink`); a row the set
  // itself holds is removed by its ctid above, never twice.
  for (const edge of schema.unlinked ?? []) {
    if (!tables.includes(edge.parent)) continue;
    const parent = tables.indexOf(edge.parent) + 1;
    const childKey = edge.childColumns.map(quote).join(",");
    const parentKey = edge.parentColumns.map((c) => `p.${quote(c)}`).join(",");
    const own = tables.includes(edge.child)
      ? ` AND ctid NOT IN (SELECT tid FROM ${SET} WHERE tbl=$${tables.indexOf(edge.child) + 1})`
      : "";
    ctes.push(
      `d${names.length} AS (DELETE FROM ${table(edge.child)} WHERE (${childKey}) IN (SELECT ${parentKey} FROM ${table(edge.parent)} p WHERE p.ctid IN (SELECT tid FROM ${SET} WHERE tbl=$${parent}))${own} RETURNING 1)`,
    );
    names.push(`${edge.child}:unlinked`);
  }
  const counts = names
    .map((_, i) => `(SELECT count(*) FROM d${i})::int AS c${i}`)
    .join(",");
  const row = (
    await client.query(`WITH ${ctes.join(",")} SELECT ${counts}`, tables)
  ).rows[0];
  const removed = {};
  names.forEach((name, i) => {
    removed[name] = (removed[name] ?? 0) + row[`c${i}`];
  });
  return removed;
}

/** Images the set used; after removal, those nothing else uses go too. */
async function candidateAssets(client, schema) {
  const ids = new Set();
  for (const edge of schema.assets) {
    const column = quote(edge.childColumns[0]);
    for (const row of (
      await client.query(
        `SELECT DISTINCT c.${column}::text AS id FROM ${SET} s
         JOIN ${table(edge.child)} c ON s.tbl=$1 AND c.ctid=s.tid
         WHERE c.${column} IS NOT NULL`,
        [edge.child],
      )
    ).rows)
      ids.add(row.id);
  }
  return [...ids].sort();
}

async function removeUnusedAssets(client, schema, ids) {
  if (!ids.length) return 0;
  const unused = schema.assets
    .map(
      (edge) =>
        `NOT EXISTS(SELECT 1 FROM ${table(edge.child)} c WHERE c.${quote(edge.childColumns[0])}=a.id)`,
    )
    .join(" AND ");
  const result = await client.query(
    `WITH gone AS (SELECT a.id, a.object_key FROM public.asset_objects a
       WHERE a.id=ANY($1::uuid[]) AND ${unused} FOR UPDATE),
     b AS (DELETE FROM public.asset_bytes WHERE object_key IN (SELECT object_key FROM gone) RETURNING 1),
     o AS (DELETE FROM public.asset_objects WHERE id IN (SELECT id FROM gone) RETURNING 1)
     SELECT (SELECT count(*) FROM o)::int AS removed`,
    [ids],
  );
  return result.rows[0].removed;
}

async function requireAdministrator(client, actorId) {
  const found = await client.query(
    `SELECT 1 FROM public.subjects WHERE id=$1 AND atlas_administrator
      AND suspended_at IS NULL AND eligibility_revoked_at IS NULL`,
    [actorId],
  );
  if (!found.rowCount)
    throw new PurgeError(
      "administrator-required",
      "--actor must be an active Atlas administrator (an Atlas administrator grant, not suspended).",
    );
}

async function audit(client, { actorId, runId, action, entryId, details }) {
  await client.query(
    `INSERT INTO public.audit(id,actor_id,action,resource_id,request_id,details)
     VALUES($1,$2,$3,$4,$5,$6::jsonb)`,
    [
      randomUUID(),
      actorId,
      action,
      entryId,
      `purge-${runId}`,
      JSON.stringify(details),
    ],
  );
}

/**
 * SQL: whether the trashed `documents` row is an entry by itself. One that
 * belongs to a document goes with that document, except a table that was
 * trashed alone while its parent is live (DG-587), or whose parent is a chart:
 * it never goes back there (DG-593).
 */
const ownEntry = (alias) =>
  `(${alias}.parent_document_id IS NULL OR (${alias}.trashed_alone AND EXISTS(SELECT 1 FROM public.documents p WHERE p.id=${alias}.parent_document_id AND (p.deleted_at IS NULL OR p.kind='chart'))))`;

/** Lock the entry's documents and folders; null when it left the Trash or is not due. */
async function lockEntry(client, entry, cutoff) {
  if (entry.kind === "document") {
    const row = (
      await client.query(
        `SELECT id::text FROM public.documents WHERE id=$1 AND deleted_at IS NOT NULL
          AND deleted_with_folder_id IS NULL AND ${ownEntry("documents")}
          AND deleted_at<=$2::timestamptz FOR UPDATE`,
        [entry.id, cutoff],
      )
    ).rows[0];
    if (!row) return null;
    const owned = (
      await client.query(
        // DG-593: and the tables of its charts.
        `SELECT id::text FROM public.documents WHERE parent_document_id=$1
          OR parent_document_id IN (SELECT m.id FROM public.documents m WHERE m.parent_document_id=$1)
          ORDER BY id FOR UPDATE`,
        [entry.id],
      )
    ).rows.map((chart) => chart.id);
    return { documentIds: [row.id, ...owned], folderIds: [] };
  }
  const root = (
    await client.query(
      `SELECT id FROM public.folders WHERE id=$1 AND deleted_root_id=id
        AND deleted_at<=$2::timestamptz FOR UPDATE`,
      [entry.id, cutoff],
    )
  ).rows[0];
  if (!root) return null;
  const folderIds = (
    await client.query(
      `SELECT id::text FROM public.folders WHERE deleted_root_id=$1 ORDER BY id FOR UPDATE`,
      [entry.id],
    )
  ).rows.map((row) => row.id);
  const documentIds = (
    await client.query(
      // A table that went to the Trash before its parent did goes with it.
      `SELECT id::text FROM public.documents WHERE deleted_with_folder_id=$1
        OR parent_document_id IN (SELECT p.id FROM public.documents p WHERE p.deleted_with_folder_id=$1)
        ORDER BY id FOR UPDATE`,
      [entry.id],
    )
  ).rows.map((row) => row.id);
  return { documentIds, folderIds };
}

/**
 * DG-593: lock the row stores of the entry's documents, tables before copies,
 * each by id: the order of `hold` in table-publishing.mjs. `source_store_id` has
 * no foreign key, so only this lock settles who comes first. Whoever takes a
 * copy holds the stores it reads until it commits. It was first: this waits,
 * and `copiesKept`, a later statement, sees the copy. The purge was first: the
 * copier waits, then finds no store and is refused.
 */
const lockStores = (client, documentIds) =>
  client.query(
    `SELECT id FROM public.table_stores WHERE document_id=ANY($1::uuid[]) OR shown_in=ANY($1::uuid[])
      ORDER BY kind<>'table', id FOR NO KEY UPDATE`,
    [documentIds],
  );

/** `skipped`: why the entry stays, or null when it may go. */
async function decideEntry(client, schema, entry, cutoff) {
  const locked = await lockEntry(client, entry, cutoff);
  if (!locked) return { skipped: { reason: "not-in-trash-or-not-due" } };
  await lockStores(client, locked.documentIds);
  await client.query(
    `INSERT INTO ${SET}(tbl,tid)
     SELECT 'documents', ctid FROM public.documents WHERE id=ANY($1::uuid[])
     UNION ALL SELECT 'folders', ctid FROM public.folders WHERE id=ANY($2::uuid[])`,
    [locked.documentIds, locked.folderIds],
  );
  await collect(client, schema);
  const reason = await blocker(client, schema, locked);
  return { locked, skipped: reason ? { reason } : await copiesKept(client) };
}

/** sha256 over the period and the due entries: what an --apply must match. */
export function purgePlanDigest({ purgeAfterDays, entries }) {
  return `sha256:${createHash("sha256")
    .update(
      JSON.stringify({
        purgeAfterDays,
        entries: entries.map((e) => [e.kind, e.id, e.deletedAt]),
      }),
    )
    .digest("hex")}`;
}

/**
 * Preview (the default; writes nothing) or apply the purge on a dedicated
 * connection `client` (pg.Client, migration credential).
 *
 * - `purgeAfterDays`: the retention period; null or undefined refuses with
 *   `purge-period-unset` before anything is read.
 * - `apply` with `expectPlan`: the digest of a reviewed preview; a changed
 *   plan refuses with `precondition-failed`.
 * - `now`: tests only; the cutoff otherwise uses the database's now().
 * - `hooks`: tests only (`beforeEntry(entry)`, `beforeCommit(entry)`).
 *
 * The report lists every due entry with `purge`/`skip` (preview) or
 * `purged`/`skipped`/`failed` (apply) and counts; codes and identifiers only.
 * One skipped for copies (`copied:`) also has `heldBy`, the number of documents
 * that hold it, and `holders`, the first of them.
 */
export async function runTrashPurge({
  client,
  actorId,
  purgeAfterDays,
  apply = false,
  expectPlan = null,
  now = null,
  hooks = {},
  runId = randomUUID(),
}) {
  if (purgeAfterDays === undefined || purgeAfterDays === null)
    throw new PurgeError(
      "purge-period-unset",
      `No retention period is set, so nothing is purged. ${PURGE_OFF_NOTICE}`,
    );
  if (
    !Number.isInteger(purgeAfterDays) ||
    purgeAfterDays < 1 ||
    purgeAfterDays > PURGE_PERIOD_MAX_DAYS
  )
    throw new PurgeError("purge-period-invalid");
  if (apply && !expectPlan)
    throw new PurgeError(
      "usage",
      "--apply requires --expect-plan <digest> from a reviewed preview.",
    );
  await client.query("SET TIME ZONE 'UTC'");
  await requireAdministrator(client, actorId);
  const schema = await readPurgeSchema(client);
  if (schema.unclassified.length)
    throw new PurgeError(
      "purge-schema-unclassified",
      `The purge does not know how to treat: ${schema.unclassified.join(", ")}. Nothing was purged.`,
    );
  await client.query(
    `CREATE TEMP TABLE IF NOT EXISTS atlas_purge_set(tbl text NOT NULL, tid tid NOT NULL,
      PRIMARY KEY(tbl,tid)) ON COMMIT DELETE ROWS`,
  );
  const cutoff = (
    await client.query(
      `SELECT (COALESCE($1::timestamptz, now()) - make_interval(days => $2))::text AS cutoff`,
      [
        now === null || now === undefined
          ? null
          : typeof now === "string"
            ? now
            : new Date(now).toISOString(),
        purgeAfterDays,
      ],
    )
  ).rows[0].cutoff;
  // Documents first (an entry's own documents may sit in a folder entry),
  // then folders, oldest first (an older sub-folder entry before its parent).
  const entries = (
    await client.query(
      `SELECT 'document' AS kind, id::text, deleted_at::text AS deleted_at, 0 AS rank, deleted_at AS at
        FROM public.documents WHERE deleted_at IS NOT NULL AND deleted_with_folder_id IS NULL
         AND ${ownEntry("documents")} AND deleted_at<=$1::timestamptz
       UNION ALL
       SELECT 'folder', id::text, deleted_at::text, 1, deleted_at
        FROM public.folders WHERE deleted_root_id=id AND deleted_at<=$1::timestamptz
       ORDER BY rank, at, id`,
      [cutoff],
    )
  ).rows.map((row) => ({
    kind: row.kind,
    id: row.id,
    deletedAt: row.deleted_at,
  }));
  const planDigest = purgePlanDigest({ purgeAfterDays, entries });
  const report = {
    purge: apply ? "applied" : "preview",
    runId,
    purgeAfterDays,
    cutoff,
    planDigest,
    counts: apply
      ? { due: entries.length, purged: 0, skipped: 0, failed: 0 }
      : { due: entries.length, purge: 0, skip: 0 },
    entries: [],
  };
  if (apply && expectPlan !== planDigest)
    throw new PurgeError(
      "precondition-failed",
      "The due entries changed since the preview. Nothing was purged; preview again.",
    );
  for (const entry of entries) {
    if (!apply) {
      await client.query("BEGIN READ WRITE");
      try {
        await client.query("SET LOCAL lock_timeout='10s'");
        const { skipped } = await decideEntry(client, schema, entry, cutoff);
        report.entries.push(
          skipped
            ? { ...entry, result: "skip", ...skipped }
            : { ...entry, result: "purge" },
        );
        report.counts[skipped ? "skip" : "purge"]++;
      } finally {
        await client.query("ROLLBACK");
      }
      continue;
    }
    await hooks.beforeEntry?.(entry);
    const base = {
      runId,
      entryKind: entry.kind,
      deletedAt: entry.deletedAt,
      cutoff,
      purgeAfterDays,
    };
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL lock_timeout='10s'");
      await requireAdministrator(client, actorId);
      const { locked, skipped } = await decideEntry(
        client,
        schema,
        entry,
        cutoff,
      );
      if (skipped) {
        await audit(client, {
          actorId,
          runId,
          action: "operator.trash.purge-skipped",
          entryId: entry.id,
          details: { ...base, ...skipped },
        });
        await client.query("COMMIT");
        report.entries.push({ ...entry, result: "skipped", ...skipped });
        report.counts.skipped++;
        continue;
      }
      const assets = await candidateAssets(client, schema);
      const purgeId = randomUUID();
      await client.query(
        `INSERT INTO public.trash_purges(id,run_id,actor_id,entry_kind,entry_id,deleted_at,purge_after_days,cutoff)
         VALUES($1,$2,$3,$4,$5,$6::timestamptz,$7,$8::timestamptz)`,
        [
          purgeId,
          runId,
          actorId,
          entry.kind,
          entry.id,
          entry.deletedAt,
          purgeAfterDays,
          cutoff,
        ],
      );
      await client.query("SELECT set_config('atlas.purge_run',$1,true)", [
        purgeId,
      ]);
      const rows = await removeSet(client, schema);
      const removedAssets = await removeUnusedAssets(client, schema, assets);
      await audit(client, {
        actorId,
        runId,
        action: "operator.trash.purge",
        entryId: entry.id,
        details: {
          ...base,
          purgeId,
          documents: locked.documentIds.length,
          folders: locked.folderIds.length,
          rows,
          assets: removedAssets,
        },
      });
      await hooks.beforeCommit?.(entry);
      await client.query("COMMIT");
      report.entries.push({
        ...entry,
        result: "purged",
        rows,
        assets: removedAssets,
      });
      report.counts.purged++;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      if (error?.code === "administrator-required") throw error;
      const code =
        typeof error?.code === "string" && /^[a-z0-9-]{1,64}$/i.test(error.code)
          ? error.code
          : "purge-failed";
      try {
        await audit(client, {
          actorId,
          runId,
          action: "operator.trash.purge-failed",
          entryId: entry.id,
          details: { ...base, code },
        });
      } catch {
        /* the report and exit code still say the entry failed */
      }
      report.entries.push({ ...entry, result: "failed", code });
      report.counts.failed++;
    }
  }
  return report;
}
