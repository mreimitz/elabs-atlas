-- Grants of the nightly backup database role `atlas_backup` (owner decisions
-- 2026-10-05; scripts/backup-managed.mjs, server/managed/backup-*.mjs).
--
-- Applied by the migration owner after the migrations, in file-name order
-- with the other infra/azure/sql/*.sql files. This file neither creates the
-- role nor sets a password or role attributes; the deployment runner creates
-- atlas_migrator, atlas_runtime and atlas_backup first. Idempotent: it first
-- removes every table and function privilege the role holds in schema public
-- (column privileges go with REVOKE ... ON TABLE), then grants exactly the
-- read set the backup needs plus recording its own run. Nothing else: no
-- UPDATE, DELETE or TRUNCATE anywhere, no audit or other content writes, no
-- DDL (schema CREATE stays revoked from PUBLIC by migration 001), and no
-- access to sessions, login_attempts, api_keys, grants, audit or any other
-- table.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM atlas_backup;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM atlas_backup;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM atlas_backup;
REVOKE CREATE ON SCHEMA public FROM atlas_backup;
GRANT USAGE ON SCHEMA public TO atlas_backup;
-- The backup refuses any schema version it does not know.
GRANT SELECT (version) ON public.schema_migrations TO atlas_backup;
-- Folder tree and Personal areas (names, parents, Personal owner); folders
-- in the Trash (GitHub #16) are left out.
GRANT SELECT (id, parent_id, name, personal_owner_id, deleted_at) ON public.folders TO atlas_backup;
-- Live documents and their current head revision, and the document a chart
-- or table belongs to, with a table's place in it (DG-574, DG-587).
GRANT SELECT (id, folder_id, owner_id, title, kind, visibility, head_revision_id, deleted_at, parent_document_id, position) ON public.documents TO atlas_backup;
-- Exact bytes and hash of the head, of every published or proposed revision
-- and of every revision one of those pins; root author (first revision's
-- actor).
GRANT SELECT (id, document_id, parent_revision_id, actor_id, source_bytes, content_hash) ON public.revisions TO atlas_backup;
-- Owner, author, Personal-area and comment people names, tenant check, and
-- each person's comment marker colour (DG-203).
GRANT SELECT (id, tenant_id, display_name, marker_color) ON public.subjects TO atlas_backup;
-- Catalog document descriptors, recorded in the manifest for restore.
GRANT SELECT (document_id, format, role, vendor) ON public.catalog_source_descriptors TO atlas_backup;
-- One immutable row per completed backup (no UPDATE or DELETE).
GRANT SELECT, INSERT ON public.backup_runs TO atlas_backup;

-- Mutable hosted catalog YAML is captured inside the repeatable-read snapshot.
GRANT SELECT (tenant_id, role, vendor, source_text, revision) ON public.hosted_catalog_sources TO atlas_backup;

-- public.reference_edges (schema 27): no access. The reference index is
-- derived from the pins and rebuilt as content is restored; the backup does
-- not read it.

-- public.catalog_reference_edges (schema 58): no access. The catalog pin
-- index is derived from the catalog snapshots and rebuilt as content is
-- restored; the backup does not read it.

-- Shared with me arrangements (schema 59, DG-300, owner decision
-- 2026-11-01): each person's own folders in Shared with me and where they
-- put each shared item, read inside the snapshot and exported one file per
-- person. Inside Atlas the arrangement stays private to its person,
-- administrators included; the backup reads it as it reads private drafts.
GRANT SELECT (id, tenant_id, subject_id, parent_id, name, version, created_at, updated_at) ON public.shared_arrangement_folders TO atlas_backup;
GRANT SELECT (subject_id, item_kind, item_id, area, folder_id, basis, placed_at) ON public.shared_placements TO atlas_backup;

-- public.asset_grants and public.asset_access (schema 65, DG-301): no
-- access, as for folder_grants. Sharing is not part of the content backup.

-- public.notification_entries (schema 27): no access. Inbox entries are
-- per-person notices that only point at documents and publications; the
-- backup does not read them.

-- public.reader_marks (schema 27): no access. Reader change marks are
-- per-person state that only points at documents, revisions and
-- publications; after a restore every reader's next visit starts again as a
-- first visit. The backup does not read them.

-- public.how_to_build_visits (DG-579): no access. This flag controls only
-- the guide shown on a first browser visit.
-- public.home_visits (schema 114, DG-488): no access. A Home visit mark is
-- per-person state; after a restore each person's next Home read starts
-- again from 7 days back. The backup does not read it.

-- public.home_pins (DG-493, the home-pins migration): no access. A person's
-- pins on Home are per-person state that only points at folders and
-- documents; after a restore each person's Home starts without pins. The
-- backup does not read them.

-- public.home_setup_hidden (the home-setup migration, DG-491): no access.
-- Hiding the Home setup list is a per-person display choice; after a restore
-- the list shows again until its four steps are done or it is hidden again.
-- The backup does not read it.

-- public.email_request_keys (schema 119, DG-504): no access. A claim of an
-- email write's Idempotency-Key lives 24 hours; after a restore a repeat of
-- a request sent before it is a new request. The backup does not read it.

-- public.home_featured (the home-featured migration, DG-494): no access. The
-- publications featured on Home are a display choice that only points at
-- documents; after a restore Home shows none until an administrator sets
-- them again. The backup does not read it.

-- public.design_samples (schema 145, DG-552): no access. The documents a
-- design is tried out on only point at documents; after a restore a design
-- owner chooses them again. The backup does not read it.

-- Comments of the exported documents (DG-203, owner decision 2026-10-24):
-- threads, entries (deleted ones as their stored tombstones), participants
-- and the pictures entries use, read inside the snapshot; picture bytes are
-- immutable and fetched afterwards by object key.
GRANT SELECT (id, document_id, anchor, anchor_label, revision_id, publication_id, proposal_id, mode, patch, status, created_by, created_at, resolved_by, resolved_at, resolved_note, resolved_revision_id, orphaned, orphaned_revision_id, published_anchor, published_anchor_label) ON public.comment_threads TO atlas_backup;
GRANT SELECT (id, thread_id, author_id, body, mentions, mention_groups, picture_id, via, created_at, edited_at, deleted_at) ON public.comment_entries TO atlas_backup;
GRANT SELECT (thread_id, subject_id, last_read_at, muted) ON public.comment_participants TO atlas_backup;
GRANT SELECT (asset_id, document_id, uploaded_by, created_at) ON public.comment_pictures TO atlas_backup;
GRANT SELECT (id, object_key, content_type, content_hash, byte_length) ON public.asset_objects TO atlas_backup;
GRANT SELECT (object_key, bytes) ON public.asset_bytes TO atlas_backup;
-- Images the head revision of every live document, and since DG-572 every
-- published or proposed revision, links (DG-151 milestone 1,
-- owner decision 2026-11-02, migration 069): which revision links which
-- image; the image rows and bytes come through the two grants above.
GRANT SELECT (revision_id, asset_id) ON public.revision_assets TO atlas_backup;
-- Theme pictures (DG-328, schema 94, lead decision 2026-11-19: user data a
-- published theme depends on is never left out): every picture of the
-- theme artwork store, listed inside the snapshot (hash, type, length) and
-- fetched afterwards by hash (rows are immutable), written once per hash as
-- theme-artwork/<hash>.<svg|png>. The frozen DG-178 pictures a folded
-- default theme names by the same hash (migrations 035 and 050, immutable,
-- never written since 082) are read the same way, so every hash a restored
-- theme names has its bytes in the backup.
GRANT SELECT (tenant_id, content_hash, media_type, image_bytes) ON public.theme_artwork TO atlas_backup;
GRANT SELECT (tenant_id, revision, media_type, image_bytes) ON public.hosted_design_art TO atlas_backup;
GRANT SELECT (tenant_id, revision, media_type, image_bytes) ON public.hosted_design_pieces TO atlas_backup;
-- Theme fonts (DG-549, schema 147): every font file of the theme font store,
-- read as the theme pictures above: listed inside the snapshot (hash, type,
-- length), fetched afterwards by hash (rows are immutable) and written once
-- per hash as theme-fonts/<hash>.<woff2|ttf|otf>.
GRANT SELECT (tenant_id, content_hash, media_type, font_bytes) ON public.theme_fonts TO atlas_backup;
-- Row store of user tables (schema 149, DG-584, contract RS-45 section 4.6):
-- the nightly row dump outside git (scripts/backup-table-rows.mjs) reads every
-- column of the five tables, the change log included, so history survives a
-- restore, and whose answer of a form a row is (form_answers, schema 179,
-- DG-590), deleted answers' entries included. table_rows is partitioned: the
-- grant on the parent covers a read through the parent, which is the only way
-- the dump reads.
GRANT SELECT (id, tenant_id, document_id, change_seq, row_count, bytes, tail, created_at, kind, shown_in, source_store_id, proposal_id, shown_columns, history_from, source_document_id, source_view) ON public.table_stores TO atlas_backup;
GRANT SELECT (store_id, id, position, cells, version, created_by, created_at, updated_by, updated_at, via_form, private_answer) ON public.table_rows TO atlas_backup;
GRANT SELECT (store_id, seq, row_id, actor, via, before, after, at) ON public.table_row_changes TO atlas_backup;
GRANT SELECT (store_id, row_id, column_key, target_store_id, target_row_id) ON public.table_links TO atlas_backup;
GRANT SELECT (store_id, row_id, form_id, respondent, once, at, gone_at) ON public.form_answers TO atlas_backup;
-- public.published_forms (schema 184, DG-590): no access. A form's text is in
-- its revisions, which the export reads. After a restore a form takes no
-- answers until its author publishes it again; its answers come back with the
-- rows of its table.
-- public.asset_views (schema 41): no access. View rows are per-person
-- activity that only points at documents and publications; the backup does
-- not read them.
-- public.revision_digests and public.revision_summary_edits (schema 42): no
-- access. A change digest is worked out from two revisions, and an edited
-- summary is history metadata the backup does not read.
-- public.editing_locks and public.asset_presence (schema 43): no access. A
-- draft lock and who had an asset open are short-lived editing state, not
-- content; the backup does not read them.
-- public.document_search_text and public.search_index_state (schema 44): no
-- access. The search index is derived from revisions the export already
-- carries; a restored database rebuilds it with the startup backfill.
-- public.asset_watches and public.notification_settings (schema 45): no
-- access. Who watches or muted an asset and which notifications a person
-- switched off are per-person preferences, not content; the backup does not
-- read them.
-- public.project_applications and public.project_follows (schema 51): no
-- access. Who applied to or follows a project is people's activity around
-- a project, not content; the project's members are in its revisions,
-- which the export carries.
-- public.stats_asset_daily, public.stats_user_daily,
-- public.stats_platform_daily and public.stats_rollup_days (DG-217, schema 53): no
-- access. Daily statistics are derived from views, comments and revisions;
-- a restored database rolls its days up again on demand.
-- public.feedback, public.feedback_screenshots and public.feedback_settings
-- (DG-308, schema 66): no access. Feedback is filed as GitHub issues, the
-- screenshots are people's screens, and the settings hold a sealed token
-- that only this deployment's keyring opens.
-- The fix columns of schema 67 (DG-309) and the feedback-fixed inbox entries
-- (notification_entries, see above) add no access.
-- public.announcements, public.announcement_batches and
-- public.announcement_tests (DG-312, schema 70): no access. Announcements are
-- emails already sent from an administrator's mailbox (its Sent Items keep
-- them), not content. public.home_announcements and
-- public.home_announcement_dismissals (the home-announcement migration,
-- DG-494): no access either; like announcements they are administrators'
-- notices, not content. Neither is exported, so after a restore Home shows
-- no announcement until an administrator marks one again.
-- Tags of the exported documents and folders (DG-319, schema 77): each tag's
-- item, stored spelling, position and key, read inside the snapshot and
-- exported in one file. A project's tags live on its project folder, so they
-- are here too. public.tag_adoption_state: no access; it only records that
-- the one-time copy of project YAML tags onto their folders ran.
GRANT SELECT (document_id, label, position, tag_key) ON public.document_tags TO atlas_backup;
GRANT SELECT (folder_id, label, position, tag_key) ON public.folder_tags TO atlas_backup;
-- Document blocks (DG-165, schema 96; DG-80): a Markdown document's charts,
-- tables, comparisons, pricing tables, diagram views and heroes, which its
-- text only names. Each live block at its current revision and every block
-- revision a live document's current revision pins, with the definition text
-- and its hash, read inside the snapshot. Who created, changed or deleted a
-- block (created_by, actor_id, deleted_by) and when are not read.
GRANT SELECT (id, document_id, kind, title, head_revision_id, deleted_at) ON public.document_blocks TO atlas_backup;
GRANT SELECT (id, document_id, block_id, number, definition_yaml, content_hash) ON public.document_block_revisions TO atlas_backup;
GRANT SELECT (revision_id, document_id, block_id, block_revision_id) ON public.revision_block_pins TO atlas_backup;
-- Publications and proposals (DG-80, owner decision 2026-11-24; complete since
-- DG-572): every publication of every live document (which revision, its
-- number, who proposed and approved it, the approval comment, its recorded
-- title and kind, every dependency it pinned, and the exact template, theme,
-- design and package version it used), every proposal on a live document or
-- folder whatever its state (the proposed revision, its recorded title, kind
-- and summary, and the decision with who made it), and every folder
-- publication request of a live folder, read inside the snapshot. The exact
-- texts they name are revisions, pictures and block revisions, read through
-- the grants above. Nothing here reads a reader list
-- (folder_publications.reader_ids), a grant or an owner change; only whether
-- a request was for named people (folder_publications.named_audience, DG-572),
-- without naming them, so a restore never opens a request to everyone;
-- documents.publication_id names the current publication, and
-- documents.published_as the document an approval created.
GRANT SELECT (publication_id) ON public.documents TO atlas_backup;
GRANT SELECT (id, document_id, number, revision_document_id, revision_id, proposal_id, author_id, approver_id, renderer_version, created_at) ON public.publications TO atlas_backup;
GRANT SELECT (publication_id, reference, kind, document_id, revision_id, content_hash, hash_meaning, source_publication_id, source_target_document_id) ON public.publication_dependencies TO atlas_backup;
GRANT SELECT (publication_id, tenant_id, status, title, kind) ON public.publication_display_metadata TO atlas_backup;
GRANT SELECT (id, target_document_id, target_folder_id, submitted_document_id, submitted_revision_id, expected_publication_id, resealed_revision_id, redraw_design, author_id, status, created_at, decision_comment, decision_at) ON public.proposals TO atlas_backup;
GRANT SELECT (proposal_id, tenant_id, status, submitted_title, submitted_kind, submission_summary) ON public.proposal_display_metadata TO atlas_backup;
GRANT SELECT (id, tenant_id, mode, status, requester_id, source_folder_id, destination_folder_id, public_folder_id, summary, created_at) ON public.folder_publications TO atlas_backup;
GRANT SELECT (folder_publication_id, source_folder_id, public_folder_id, public_parent_id, action, name, depth) ON public.folder_publication_folders TO atlas_backup;
GRANT SELECT (folder_publication_id, position, source_document_id, source_revision_id, source_folder_id, public_document_id, action, kind, title, content_hash) ON public.folder_publication_items TO atlas_backup;
GRANT SELECT (published_as) ON public.documents TO atlas_backup;
GRANT SELECT (source_reviewed_proposal_id) ON public.publication_display_metadata TO atlas_backup;
GRANT SELECT (version, created_document_id, created_revision_id, publication_document_id, publication_revision_document_id, publication_revision_id, approved_revision_id, decision_actor_id, comment) ON public.proposals TO atlas_backup;
GRANT SELECT (proposal_id, proposal_version, approver_id) ON public.review_approval_receipts TO atlas_backup;
GRANT SELECT (decision_actor_id, decision_at, decision_comment, published_count, stopped_actor_id, stopped_at) ON public.folder_publications TO atlas_backup;
GRANT SELECT (publication_id, document_id, template_document_id, template_publication_id, template_name, template_version, pinned, created_at) ON public.story_publication_templates TO atlas_backup;
GRANT SELECT (publication_id, document_id, theme_document_id, theme_publication_id, theme_name, theme_version, pinned, created_at) ON public.content_theme_publications TO atlas_backup;
GRANT SELECT (publication_id, document_id, design_document_id, design_publication_id, design_name, design_version, pinned, created_at) ON public.document_publication_designs TO atlas_backup;
GRANT SELECT (publication_id, document_id, package_document_id, package_publication_id, name, version, pinned, created_at) ON public.content_package_publications TO atlas_backup;
GRANT SELECT (proposal_id, position, document_id, created_at) ON public.template_review_stories TO atlas_backup;
-- Theme packages (DG-547, schema 138): what each version froze, what a
-- proposal submitted, which design belongs to which package, and the drafts
-- opened inside a package draft.
GRANT SELECT (publication_id, package_document_id, member_document_id, member_publication_id, kind, name, version, changed, created_at) ON public.design_package_members TO atlas_backup;
GRANT SELECT (proposal_id, member_document_id, submitted_document_id, submitted_revision_id, expected_publication_id, created_at) ON public.design_package_proposal_members TO atlas_backup;
GRANT SELECT (member_document_id, tenant_id, package_document_id, kind, name, joined_at) ON public.design_package_memberships TO atlas_backup;
GRANT SELECT (package_draft_document_id, member_document_id, member_draft_document_id, created_at) ON public.design_package_draft_members TO atlas_backup;
-- What a restore needs to put a published or proposed revision back as it was
-- (DG-572): when and how it was made and checked, where its changes were meant
-- to go, every revision it pins, the versions its overrides started from, and
-- the catalog parts it was saved with. And how far a folder request came.
GRANT SELECT (created_at, summary, revision_kind, schema_version, renderer_version, valid, diagnostics, review_target_id, review_base_publication_id) ON public.revisions TO atlas_backup;
GRANT SELECT (revision_id, reference, kind, document_id, dependency_revision_id, content_hash, hash_meaning, source_publication_id, source_target_document_id) ON public.revision_dependencies TO atlas_backup;
GRANT SELECT (revision_id, directive, reference, fragment, occurrence, body_hash, source_hash, basis_revision_id) ON public.revision_override_bases TO atlas_backup;
GRANT SELECT (revision_id, registration_snapshot) ON public.revision_catalog_manifests TO atlas_backup;
GRANT SELECT (revision_id, reference, position, requested_references, canonical_metadata, metadata_hash, adapter_version, icon_index_hash, provenance) ON public.revision_catalog_snapshots TO atlas_backup;
GRANT SELECT (revision_id, reference, position, role, vendor, document_id, source_revision_id, content_hash, source_publication_id, source_target_document_id) ON public.revision_catalog_sources TO atlas_backup;
GRANT SELECT (folders_done, batch_count, failure_code, failure_position, failure_at) ON public.folder_publications TO atlas_backup;
GRANT SELECT (named_audience) ON public.folder_publications TO atlas_backup;
-- What belongs to a live document beside its text (DG-572): the document it
-- was copied from, the folders and pictures of its Media, and the file it was
-- imported from. The bytes come through the asset grants above.
GRANT SELECT (document_id, source_document_id, source_publication_id, source_revision_id) ON public.copy_origins TO atlas_backup;
GRANT SELECT (id, document_id, root, parent_id, name) ON public.document_folders TO atlas_backup;
GRANT SELECT (id, document_id, root, folder_id, kind, name, asset_id) ON public.document_media_items TO atlas_backup;
GRANT SELECT (document_id, file_name, media_type, asset_id) ON public.document_import_sources TO atlas_backup;
-- What the conversion of older charts recorded (DG-557): which versions it
-- wrote and from which, and which older chart a converted chart was.
GRANT SELECT (revision_id, document_id, authored_revision_id) ON public.revision_conversions TO atlas_backup;
GRANT SELECT (chart_id, chart_revision_id, document_id, source_revision_id, block_id, source_name, source_title, source_hash, occurrence, changed_from_publication, created_at) ON public.chart_conversions TO atlas_backup;
-- What belongs to the organization (DG-572): every choice of a default
-- design, the catalog's own images, and every earlier state of the catalog
-- sources with who changed it.
GRANT SELECT (id, tenant_id, kind, document_id, actor_id, created_at) ON public.design_defaults TO atlas_backup;
GRANT SELECT (tenant_id, name, media_type, revision, image_bytes) ON public.hosted_catalog_images TO atlas_backup;
GRANT SELECT (id, tenant_id, version, action, role, vendor, old_revision, new_revision, old_text, new_text, actor_id, created_at) ON public.hosted_catalog_history TO atlas_backup;
-- When each document was made (DG-572, schema 143): a restore keeps that
-- date instead of dating every document to the restore.
GRANT SELECT (created_at) ON public.documents TO atlas_backup;
