-- Least-privilege grants of atlas_runtime, the role of ATLAS_DATABASE_URL
-- (the managed server and the administrator bootstrap job), for schema 13.
--
-- Applied by `node scripts/db-roles-managed.mjs --phase grants` after every
-- migration, as atlas_migrator (the owner of every table and function), in
-- one transaction. It first removes every privilege atlas_runtime holds on
-- tables, sequences and functions of schema public, then grants exactly the
-- list below, so a repeated run leaves the same privileges and a run after a
-- manual change restores them. A migration that adds a table, column use or
-- function changes this file in the same change; scripts/tests/
-- managed-db-roles.test.mjs fails until every table of the migrations has a
-- decision here and every statement the server runs is covered.
--
-- atlas_runtime holds no DDL, no ownership, no TRUNCATE, no REFERENCES or
-- TRIGGER privilege, no write on seals, receipts or migration records, no
-- DELETE on anything the database treats as permanent, and nothing on
-- `backup_runs` (only the backup role
-- atlas_backup reads and writes it, 30-backup-role.sql). Foreign-key checks run with the table
-- owner's rights and need no grant. Triggers that are not SECURITY DEFINER
-- run with the rights of the statement's role; the privileges they need are
-- noted below. The migrations create no sequences (no serial or identity
-- columns), so there is no sequence grant.
--
-- Column-level UPDATE: PostgreSQL requires UPDATE on at least one column of
-- a table for SELECT ... FOR UPDATE [SKIP LOCKED], and UPDATE on the
-- assigned columns for INSERT ... ON CONFLICT DO UPDATE. Where the server
-- never updates rows otherwise, only that column is granted.

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM atlas_runtime;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM atlas_runtime;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM atlas_runtime;
REVOKE CREATE ON SCHEMA public FROM atlas_runtime;
GRANT USAGE ON SCHEMA public TO atlas_runtime;

-- Migration records: readiness reads the schema version.
GRANT SELECT ON public.schema_migrations TO atlas_runtime;

-- Singletons: every transaction locks policy_state (FOR SHARE, or FOR UPDATE
-- for a policy mutation) and a committed policy mutation advances its epoch;
-- the outbox counter is advanced with UPDATE ... RETURNING.
GRANT SELECT, UPDATE ON public.policy_state TO atlas_runtime;
GRANT SELECT, UPDATE ON public.event_clock TO atlas_runtime;

-- People and sign-in. subjects: upsert at sign-in (ON CONFLICT DO UPDATE),
-- suspension, administration version, eligibility marker, and the
-- record_subject_sign_in trigger on session insert. sessions: create,
-- touch, revoke. login_attempts: create, atomic consume (DELETE ...
-- RETURNING) and the expired-attempt sweep, which locks rows with
-- FOR UPDATE SKIP LOCKED (hence UPDATE on one column, never used to update).
GRANT SELECT, INSERT, UPDATE ON public.subjects TO atlas_runtime;
GRANT SELECT, INSERT, UPDATE ON public.sessions TO atlas_runtime;
GRANT SELECT, INSERT, DELETE ON public.login_attempts TO atlas_runtime;
GRANT UPDATE (expires_at) ON public.login_attempts TO atlas_runtime;

-- Administration (schema 9): grants are inserted and revoked, never deleted.
GRANT SELECT, INSERT, UPDATE ON public.administrator_grants TO atlas_runtime;

-- Invitations (schema 20): inserted and cancelled, never deleted.
GRANT SELECT, INSERT, UPDATE ON public.subject_invitations TO atlas_runtime;

-- Email invitations (schema 110, DG-397 B3): inserted, then cancelled or
-- consumed once, never deleted.
GRANT SELECT, INSERT, UPDATE ON public.email_invitations TO atlas_runtime;

-- Home visit marks (schema 114, DG-488): one row per person, inserted on the
-- first POST /api/v1/me/home/seen and moved forward by every later one (an
-- upsert of seen_at only); never deleted.
GRANT SELECT, INSERT ON public.home_visits TO atlas_runtime;
GRANT UPDATE (seen_at) ON public.home_visits TO atlas_runtime;
GRANT SELECT, INSERT ON public.how_to_build_visits TO atlas_runtime;

-- Home pins (DG-493, the home-pins migration): one row per person, inserted
-- on their first PUT /api/v1/me/pins and replaced in place by every later
-- one (an upsert of pins and updated_at); never deleted.
GRANT SELECT, INSERT ON public.home_pins TO atlas_runtime;
GRANT UPDATE (pins, updated_at) ON public.home_pins TO atlas_runtime;

-- Home setup list hidden (the home-setup migration, DG-491): one row per
-- person who hid their "Get set up" list, inserted once by POST
-- /api/v1/me/setup/hide (a repeat inserts nothing); never updated or deleted.
GRANT SELECT, INSERT ON public.home_setup_hidden TO atlas_runtime;

-- Email request keys (schema 119, DG-504): the optional Idempotency-Key of the
-- three email writes. A claim is inserted before the send, finished in place
-- (UPDATE of state and result) or given back (DELETE), and expired rows older
-- than 24 hours are deleted by the next claim (DELETE ... FOR UPDATE SKIP
-- LOCKED, which the UPDATE grant covers).
GRANT SELECT, INSERT, DELETE ON public.email_request_keys TO atlas_runtime;
GRANT UPDATE (state, result) ON public.email_request_keys TO atlas_runtime;

-- Featured publications on Home (the home-featured migration, DG-494): at
-- most two rows, replaced whole by PUT /api/v1/admin/home/featured (delete
-- every row, insert the new list); never updated in place.
GRANT SELECT, INSERT, DELETE ON public.home_featured TO atlas_runtime;

-- The announcement on Home (the home-announcement migration, DG-494): a
-- Home announcement (a marked email's or a Home-only save's) is inserted
-- once, never updated or deleted; a person's dismissal is inserted once,
-- never updated or deleted. public.announcements keeps its own grants below.
GRANT SELECT, INSERT ON public.home_announcements TO atlas_runtime;
GRANT SELECT, INSERT ON public.home_announcement_dismissals TO atlas_runtime;

-- Personal API keys (schema 10): created, used and revoked, never deleted.
-- UPDATE is also needed by the subject_api_keys and audit_sign_out_api_keys
-- triggers on every suspension, forced sign-out and loss of eligibility.
-- Readiness checks SELECT, INSERT and UPDATE one by one.
GRANT SELECT, INSERT, UPDATE ON public.api_keys TO atlas_runtime;

-- Provisioning tokens (DG-400, schema 161): an administrator creates and
-- revokes a SCIM client's bearer tokens, and each SCIM request reads its
-- token and records its use; revocation is an UPDATE, so tokens are never
-- deleted. The backup role has no access. Readiness checks SELECT, INSERT
-- and UPDATE one by one.
GRANT SELECT, INSERT, UPDATE ON public.provisioning_tokens TO atlas_runtime;

-- Directory blocks (DG-400, schema 162): a SCIM deactivation inserts the
-- person's block and a reactivation deletes it; sign-in reads it. Rows are
-- never updated. The backup role has no access. Readiness checks SELECT,
-- INSERT and DELETE one by one.
GRANT SELECT, INSERT, DELETE ON public.subject_directory_blocks TO atlas_runtime;

-- Folders and access. folders: create, version and grant changes, moves,
-- and the move to the Trash and back (GitHub #16, folders.trash and
-- folders.untrash: an UPDATE of deleted_at, deleted_by and deleted_root_id;
-- no folder row is ever deleted, so there is no DELETE). folder_grants:
-- grant replacement deletes and inserts; grants.add is an upsert that
-- updates only `role`.
GRANT SELECT, INSERT, UPDATE ON public.folders TO atlas_runtime;
GRANT SELECT, INSERT, DELETE ON public.folder_owners TO atlas_runtime;
GRANT SELECT, INSERT, DELETE ON public.folder_grants TO atlas_runtime;
GRANT UPDATE (role) ON public.folder_grants TO atlas_runtime;

-- Single-asset grants (schema 65, DG-301): grant replacement on one shared
-- document deletes and inserts its asset_grants rows and updates only
-- `role` of a kept principal; asset_access holds the version of the grant
-- set (inserted on the first change, then its version advanced) and the
-- download switch (DG-591, download_allowed). Neither is deleted with the
-- document: trashed documents keep their sharing.
GRANT SELECT, INSERT, DELETE ON public.asset_grants TO atlas_runtime;
GRANT UPDATE (role) ON public.asset_grants TO atlas_runtime;
GRANT SELECT, INSERT ON public.asset_access TO atlas_runtime;
GRANT UPDATE (version, updated_at, download_allowed) ON public.asset_access TO atlas_runtime;

-- Move previews (schema 5): stored, consumed by DELETE and swept. Both the
-- per-person admission and the global sweep lock expired rows with
-- FOR UPDATE SKIP LOCKED (hence UPDATE on one column, never used to update).
GRANT SELECT, INSERT, DELETE ON public.move_previews TO atlas_runtime;
GRANT UPDATE (expires_at) ON public.move_previews TO atlas_runtime;

-- Mutable aggregates: documents (head, title, owner, folder, publication
-- pointer, soft deletion; never deleted) and proposals (decisions).
GRANT SELECT, INSERT, UPDATE ON public.documents TO atlas_runtime;
GRANT SELECT, INSERT, UPDATE ON public.proposals TO atlas_runtime;

-- Append-only records: inserted once, never updated or deleted (their
-- triggers refuse UPDATE and DELETE as well).
GRANT SELECT, INSERT ON public.revisions TO atlas_runtime;
GRANT SELECT, INSERT ON public.revision_dependencies TO atlas_runtime;
GRANT SELECT, INSERT ON public.revision_override_bases TO atlas_runtime;
-- DG-212 (schema 42): a revision's change digest, sealed with the revision, and
-- the append-only summary edits; the latest edit is the summary history shows.
GRANT SELECT, INSERT ON public.revision_digests TO atlas_runtime;
GRANT SELECT, INSERT ON public.revision_summary_edits TO atlas_runtime;
GRANT SELECT, INSERT ON public.revision_assets TO atlas_runtime;
GRANT SELECT, INSERT ON public.copy_origins TO atlas_runtime;
-- DG-557 (schema 140): which revisions and charts the conversion of older
-- charts made.
GRANT SELECT, INSERT ON public.revision_conversions TO atlas_runtime;
GRANT SELECT, INSERT ON public.chart_conversions TO atlas_runtime;
-- DG-543 (schema 156): the record of a whiteboard merged into another; its
-- status and stages change while it runs.
GRANT SELECT, INSERT, UPDATE ON public.whiteboard_merges TO atlas_runtime;
GRANT SELECT, INSERT ON public.asset_objects TO atlas_runtime;
GRANT SELECT, INSERT ON public.publications TO atlas_runtime;
GRANT SELECT, INSERT ON public.publication_dependencies TO atlas_runtime;
GRANT SELECT, INSERT ON public.proposal_display_metadata TO atlas_runtime;
GRANT SELECT, INSERT ON public.publication_display_metadata TO atlas_runtime;
GRANT SELECT, INSERT ON public.catalog_source_descriptors TO atlas_runtime;
GRANT SELECT, INSERT ON public.revision_catalog_manifests TO atlas_runtime;
GRANT SELECT, INSERT ON public.revision_catalog_snapshots TO atlas_runtime;
GRANT SELECT, INSERT ON public.revision_catalog_sources TO atlas_runtime;
GRANT SELECT, INSERT ON public.idempotency_results TO atlas_runtime;
GRANT SELECT, INSERT ON public.audit TO atlas_runtime;
GRANT SELECT, INSERT ON public.event_outbox TO atlas_runtime;
-- DG-339 (event time, schema 87): access marks, append-only. The runtime
-- writes one at the outbox step of a transaction that creates a publication
-- (postgres.mjs, `markAccess`) and through the invoker triggers
-- mark_policy_epoch and mark_subject_evidence (policy epoch advance, new
-- session, changed directory group evidence), and the change stream reads
-- them; neither trigger function needs EXECUTE for the runtime. Schema 90:
-- the daily pruning job (access-mark-prune.mjs) deletes marks that are not
-- the newest of their group; the invoker trigger guard_access_mark_delete
-- refuses deleting the newest one, and UPDATE stays refused.
GRANT SELECT, INSERT, DELETE ON public.access_marks TO atlas_runtime;
-- DG-339 (schema 91): announced releases, append-only. A server start of a
-- named release inserts its version once (release-announcement.mjs) and, only
-- when that insert added the row, writes one `release.available` event.
GRANT SELECT, INSERT ON public.release_announcements TO atlas_runtime;

-- Catalog registrations (schema 22): a slot is registered by a document in
-- Public/Catalog and released (deleted, with its audit row) when that
-- document goes to the trash; a restore registers it again.
GRANT SELECT, INSERT, DELETE ON public.catalog_registrations TO atlas_runtime;

-- Permanent seals and approval receipts: read only. They are written only
-- by the migration owner's SECURITY DEFINER triggers (commit_manifest_seal,
-- commit_proposal_seal, record_review_approval).
GRANT SELECT ON public.document_manifest_seals TO atlas_runtime;
GRANT SELECT ON public.revision_manifest_seals TO atlas_runtime;
GRANT SELECT ON public.publication_manifest_seals TO atlas_runtime;
GRANT SELECT ON public.proposal_manifest_seals TO atlas_runtime;
GRANT SELECT ON public.review_approval_receipts TO atlas_runtime;

-- Reference index (schema 27): derived from the pins of every document's head
-- and current publication and written only by the migration owner's SECURITY
-- DEFINER trigger refresh_reference_edges; the runtime reads it. Neither
-- reference_edges_of nor the trigger function needs EXECUTE for the runtime.
GRANT SELECT ON public.reference_edges TO atlas_runtime;

-- Catalog pin index (schema 58): the catalog sibling of reference_edges,
-- derived from every document's head and current publication catalog
-- snapshots and written only by the migration owner's SECURITY DEFINER
-- trigger refresh_catalog_reference_edges; the runtime reads it. Neither
-- catalog_reference_edges_of nor the trigger function needs EXECUTE.
GRANT SELECT ON public.catalog_reference_edges TO atlas_runtime;

-- Shared with me arrangement (schema 59, DG-300): each person's own folders
-- in Shared with me and where they put each shared item. The shared-
-- arrangement services list, create, rename, move and delete a person's
-- folders (UPDATE, DELETE) and set an item's place (INSERT ... ON CONFLICT
-- DO UPDATE); deleting a folder returns its items to the top (UPDATE).
-- No DELETE on placements: there is no remove, and a placement whose
-- access ended is simply never shown.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.shared_arrangement_folders TO atlas_runtime;
GRANT SELECT, INSERT, UPDATE ON public.shared_placements TO atlas_runtime;

-- Owner inbox (schema 27): the approval and trash services insert entries
-- and trim each recipient to the newest 500 (DELETE); the inbox routes list
-- them and mark them read (UPDATE of read_at).
GRANT SELECT, INSERT, UPDATE, DELETE ON public.notification_entries TO atlas_runtime;
-- DG-150 (schema 158): a part change waiting for its inbox entries; the
-- drain deletes the row in the transaction that writes them.
GRANT SELECT, INSERT, DELETE ON public.part_change_notices TO atlas_runtime;

-- Reader change marks (schema 27): the visit route reads a reader's marks
-- for one document, inserts and replaces them (UPDATE) and deletes the marks
-- of parts no longer embedded.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.reader_marks TO atlas_runtime;

-- Asset views (schema 41, DG-205): the visit route and the MCP read hook
-- insert one row per opening and extend a row within 30 minutes (UPDATE of
-- last_seen_at and duration_s only); the views routes and asset_stats read
-- them. Rows are never deleted by the runtime.
GRANT SELECT, INSERT ON public.asset_views TO atlas_runtime;
GRANT UPDATE (last_seen_at, duration_s) ON public.asset_views TO atlas_runtime;

-- Draft lock and presence (schema 43, DG-204): the lock routes acquire,
-- renew, hand over and release a document's one lock row (insert, upsert,
-- UPDATE of the holder, times and pending request, DELETE on release) and
-- the revision hook reads it. Presence is one row per person and document,
-- extended in place (UPDATE of seen_at only) and never deleted.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.editing_locks TO atlas_runtime;
GRANT SELECT, INSERT ON public.asset_presence TO atlas_runtime;
GRANT UPDATE (seen_at) ON public.asset_presence TO atlas_runtime;

-- Backup runs (schema 11): written and read only by atlas_backup
-- (30-backup-role.sql); no runtime module touches the table.
-- public.backup_runs: no privilege.

-- Trash purge receipts (schema 124, DG-125): written only by the operator
-- purge tool with the migration credential. Without SELECT here the runtime
-- role can never satisfy the purge unlock in forbid_immutable_change().
-- public.trash_purges: no privilege.

-- Erasure unlock receipts (DG-615, schema 166): written only by
-- erase_row_comments(), which the erase and re-erase functions call as their
-- owner, when an erased row's comments had pictures. Without SELECT here the
-- runtime role can never satisfy that unlock in forbid_immutable_change().
-- public.table_erasure_runs: no privilege.

-- Hosted catalog (schema 12). versions: the seed claims a tenant's row, every
-- change locks it (FOR UPDATE, hence UPDATE) and bumps the version. sources:
-- current texts, inserted for a new vendor file and updated on every change;
-- since schema 22 they project the published Public/Catalog documents, so a
-- source whose document goes to the trash is deleted. images and history:
-- add-only (their triggers refuse UPDATE
-- and DELETE as well). The backup role has no access yet: the export does not
-- carry the catalog. Schema 93 (DG-354): three neutral receipt columns beside
-- the earlier ones, kept equal by the trigger mirror_catalog_receipts (no
-- EXECUTE needed); the table-level grant covers them, no grant change.
-- Schema 99 (DG-355): the earlier columns, the trigger and its function are
-- dropped; no grant change.
GRANT SELECT, INSERT, UPDATE ON public.hosted_catalog_versions TO atlas_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.hosted_catalog_sources TO atlas_runtime;
GRANT SELECT, INSERT ON public.hosted_catalog_images TO atlas_runtime;
GRANT SELECT, INSERT ON public.hosted_catalog_history TO atlas_runtime;

-- Personal profiles (schema 13): a person's display name override and profile
-- picture. Inserted on first save, updated afterwards, never deleted (removing
-- a picture clears its columns). The backup role has no access yet.
GRANT SELECT, INSERT, UPDATE ON public.subject_profiles TO atlas_runtime;

-- Starter content marker (schema 18): one row per tenant, inserted when an
-- administrator starts the starter content and updated (lease, completion)
-- under a row lock (FOR UPDATE); its trigger refuses DELETE and any change
-- after completion. The backup role has no access yet.
GRANT SELECT, INSERT, UPDATE ON public.starter_content TO atlas_runtime;

-- Starter deliveries (schema 34): one row per starter item a tenant has
-- received, inserted by the starter seed and the delivery of starters a later
-- release adds; a delivering row is updated under its run token (claim,
-- document, completion, release; the claim is an upsert, hence UPDATE on its
-- assigned columns). Its trigger refuses DELETE and any change after delivery.
-- The backup role has no access.
GRANT SELECT, INSERT, UPDATE ON public.starter_deliveries TO atlas_runtime;

-- Design changes (schema 35): append-only logs of a tenant's design piece
-- pictures and page design layouts; their triggers refuse UPDATE, DELETE and
-- TRUNCATE. Writers of one key serialize on a transaction advisory lock,
-- which needs no grant. The backup role reads the pictures of
-- hosted_design_art (DG-328, 30-backup-role.sql), not the layouts.
GRANT SELECT, INSERT ON public.hosted_design_art TO atlas_runtime;
GRANT SELECT, INSERT ON public.hosted_design_layouts TO atlas_runtime;

-- Added and retired design pieces (schema 50): an append-only log of pieces an
-- administrator added or retired, and the permanent marker of the release's
-- pieces a tenant was seeded with (inserted once, ON CONFLICT DO NOTHING);
-- their triggers refuse UPDATE, DELETE and TRUNCATE. The backup role reads
-- the pictures of hosted_design_pieces (DG-328, 30-backup-role.sql), not the
-- seeds.
GRANT SELECT, INSERT ON public.hosted_design_pieces TO atlas_runtime;
GRANT SELECT, INSERT ON public.hosted_design_seeds TO atlas_runtime;

-- Frozen design changes (schema 82, DG-323): the four tables above refuse
-- every insert (their frozen_design triggers), whatever the grant, so the
-- grants above only read now. design_artwork_folds marks, once per tenant,
-- that its changes were folded into its default theme; its triggers refuse
-- UPDATE, DELETE and TRUNCATE. The backup role has no access yet.
GRANT SELECT, INSERT ON public.design_artwork_folds TO atlas_runtime;

-- Theme artwork (schema 94, DG-328): the bytes of the pictures a theme names
-- as sha256:<hash>, keyed by tenant and content hash. An upload inserts one
-- row ON CONFLICT DO NOTHING; its triggers refuse UPDATE, DELETE and
-- TRUNCATE. The backup role reads every row (30-backup-role.sql): the
-- nightly backup writes each picture once as theme-artwork/<hash>.<ext>.
GRANT SELECT, INSERT ON public.theme_artwork TO atlas_runtime;

-- Theme fonts (schema 147, DG-549): the bytes of the font files a theme's
-- typefaces name as sha256:<hash>, keyed by tenant and content hash. An
-- upload inserts one row ON CONFLICT DO NOTHING; its triggers refuse UPDATE,
-- DELETE and TRUNCATE. The backup role reads every row (30-backup-role.sql):
-- the nightly backup writes each font once as theme-fonts/<hash>.<ext>.
GRANT SELECT, INSERT ON public.theme_fonts TO atlas_runtime;

-- Table rows (schema 149, DG-584; server/managed/table-rows.mjs): a table's
-- store row (its change counter, row count and size, updated by every
-- write), its rows (inserted, updated and deleted by the guarded writes;
-- granting on the partitioned parent covers its partitions, which are only
-- reached through it), the append-only change log (its trigger refuses
-- UPDATE) and the link entries (a row's own go with it). The backup role
-- has no access yet: the nightly row dump is its own DG-584 deliverable
-- (content-coverage.mjs, backup "open").
GRANT SELECT, INSERT, UPDATE ON public.table_stores TO atlas_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.table_rows TO atlas_runtime;
GRANT SELECT, INSERT ON public.table_row_changes TO atlas_runtime;
GRANT SELECT, INSERT, DELETE ON public.table_links TO atlas_runtime;
-- DG-586 (schema 172): a declined offer is read and added, never changed.
GRANT SELECT, INSERT ON public.table_offer_dismissals TO atlas_runtime;
-- DG-588 (schema 174): what the author answered when sending a table to
-- Public is written with the proposal and never changed; drop_table_copies
-- (below) removes copies.
GRANT SELECT, INSERT ON public.table_publication_answers TO atlas_runtime;
-- DG-590 (schema 179): whose answer of a form a row is. An existing entry is
-- changed only by the SECURITY DEFINER functions; an entry may be inserted
-- already marked, by the restore (scripts/restore-table-rows.mjs, which runs as
-- this role), or by keep_form_answers for a deleted answer that has none. So: INSERT, at and gone_at included, and neither UPDATE
-- nor DELETE. No server code names at or gone_at in an INSERT
-- (scripts/tests/managed-form-answers.test.mjs).
GRANT SELECT ON public.form_answers TO atlas_runtime;
GRANT INSERT (store_id, row_id, form_id, respondent, once, at, gone_at) ON public.form_answers TO atlas_runtime;
-- DG-590 (schema 184): a form as it was sent out is read when somebody opens or
-- answers it. Nothing writes it yet, so the runtime may not; publishing a form
-- brings its own INSERT and UPDATE. The backup role has no access
-- (30-backup-role.sql).
GRANT SELECT ON public.published_forms TO atlas_runtime;
-- DG-615 (schema 164): erasure receipts are read only; erase_table_rows
-- (below) writes them.
GRANT SELECT ON public.table_erasures TO atlas_runtime;

-- Layout folds (schema 95, DG-328 F): one row per tenant and document design
-- once the starter run carried its frozen DG-178 layout into the stored
-- document design (or found nothing to carry); its triggers refuse UPDATE,
-- DELETE and TRUNCATE. The backup role has no access: the carried positions
-- are in the document design's revisions, which the backup exports.
GRANT SELECT, INSERT ON public.design_layout_folds TO atlas_runtime;

-- Document images (schema 28): asset_bytes holds the bytes of an uploaded
-- image, inserted with its asset_objects row; asset_uploads stages it for
-- its uploader's next save of that document. Both are immutable (their
-- triggers refuse UPDATE and DELETE); the exact_asset_bytes trigger reads
-- asset_objects with the runtime's own SELECT. The backup role has no
-- access yet.
GRANT SELECT, INSERT ON public.asset_bytes TO atlas_runtime;
GRANT SELECT, INSERT ON public.asset_uploads TO atlas_runtime;

-- Document export records (schema 29): the export-records route inserts one
-- record row into exports and its rendered parts into export_parts, in the
-- transaction that writes the record's audit row. Record rows and parts are
-- immutable (their triggers refuse UPDATE and DELETE); no runtime module
-- writes an expiring materialization row yet, and no route reads a record
-- (operators read them). The backup role has no access yet.
GRANT SELECT, INSERT ON public.exports TO atlas_runtime;
GRANT SELECT, INSERT ON public.export_parts TO atlas_runtime;
-- A record's part seal: read only, by the invoker trigger seal_export_part on
-- every part insert. It is written only by the migration owner's SECURITY
-- DEFINER trigger commit_export_part_seal when the record's transaction
-- commits; neither trigger function needs EXECUTE for the runtime.
GRANT SELECT ON public.export_part_seals TO atlas_runtime;

-- Document Media (schema 32): a Markdown document's Media folders and the
-- pictures filed in them (server/managed/media-services.mjs). Both tables are
-- mutable: an upload inserts a picture, a folder is created, renamed, moved
-- and deleted, a picture renamed, moved and deleted (its Media row only;
-- asset_objects and asset_bytes are never deleted). UPDATE is granted only
-- on the columns a rename or move sets (the name, the parent or folder, and
-- the row version); a row never changes document, root, asset, kind,
-- creator or creation time. Those column grants also cover the FOR UPDATE
-- and FOR SHARE row locks the services take; the per-document Media lock is
-- a transaction advisory lock and needs no grant. The foreign keys to
-- documents, subjects and asset_objects run with the owner's rights. The
-- backup role has no access yet.
GRANT SELECT, INSERT, DELETE ON public.document_folders TO atlas_runtime;
GRANT UPDATE (name, parent_id, version) ON public.document_folders TO atlas_runtime;
GRANT SELECT, INSERT, DELETE ON public.document_media_items TO atlas_runtime;
GRANT UPDATE (name, folder_id, version) ON public.document_media_items TO atlas_runtime;

-- Document Blocks (schema 96, DG-165): a Markdown document's blocks
-- (server/managed/block-services.mjs), their revision log and the block
-- revision each document revision pins. A block row is created, renamed,
-- updated (a new head revision) and soft-deleted, never removed: UPDATE only
-- on the title, the head revision, the deletion columns and the row version,
-- which also covers the FOR UPDATE row lock the services take; a row never
-- changes document, kind, creator or creation time. The revision log and the
-- pins are append-only (SELECT and INSERT; their immutability triggers refuse
-- every change). Pins are written by the save's revision hook
-- (server/managed/block-pins.mjs) in the revision's own transaction. The
-- per-document Blocks lock is a transaction advisory lock and needs no
-- grant; neither trigger function needs EXECUTE for the runtime. The backup
-- role has no access yet.
GRANT SELECT, INSERT ON public.document_blocks TO atlas_runtime;
GRANT UPDATE (title, head_revision_id, deleted_at, deleted_by, version) ON public.document_blocks TO atlas_runtime;
GRANT SELECT, INSERT ON public.document_block_revisions TO atlas_runtime;
GRANT SELECT, INSERT ON public.revision_block_pins TO atlas_runtime;

-- Folder publications (schema 37, DG-181): a request or direct publication
-- of a whole Personal folder to Public. The publication row is inserted and
-- decided once (approved, rejected or withdrawn); UPDATE is granted only on
-- the decision columns and the row version, which also covers the FOR
-- UPDATE lock an approval or decision takes. Its snapshot (folders and
-- documents) is append-only: inserted with the publication and never
-- updated or deleted (their triggers refuse both).
GRANT SELECT, INSERT ON public.folder_publications TO atlas_runtime;
GRANT UPDATE (status, decision_actor_id, decision_at, decision_comment, version, folders_done, published_count, batch_count, failure_code, failure_position, failure_at, stopped_actor_id, stopped_at) ON public.folder_publications TO atlas_runtime;
GRANT SELECT, INSERT ON public.folder_publication_folders TO atlas_runtime;
GRANT SELECT, INSERT ON public.folder_publication_items TO atlas_runtime;

-- Held directory tokens (schema 38, owner decision 2026-10-21): each
-- signed-in person's delegated Graph refresh token, sealed by the server
-- (never plain text). Stored at sign-in (an upsert where the later sign-in
-- wins), replaced when Entra rotates it (sealed, updated_at), and deleted at
-- sign-out, on Entra's refusal, when its hold ends, and by the
-- subject_directory_tokens and audit_sign_out_directory_tokens triggers on
-- every suspension, loss of eligibility and forced sign-out (hence DELETE,
-- which readiness checks). The row's person never changes. The backup role
-- has no access.
GRANT SELECT, INSERT, DELETE ON public.held_directory_tokens TO atlas_runtime;
GRANT UPDATE (sealed, hold_until, updated_at) ON public.held_directory_tokens TO atlas_runtime;

-- Comments (DG-203): threads, their entries, the people taking part and the
-- pictures uploaded for entries. Threads change status, anchor and orphan
-- state (resolve, reopen, re-attach, the re-anchoring revision hook; a
-- change locks its thread FOR UPDATE); entries are edited and soft-deleted
-- (body cleared, deleted_at set; an edit or delete locks the entry FOR
-- UPDATE); participants upsert their read mark and mute. Nothing is deleted
-- here: rows go only with their document (ON DELETE CASCADE). Pictures are
-- insert-only, except that a whiteboard merge (DG-543) moves a thread, and
-- the pictures of its entries, to the board merged into: the thread's
-- document, revision, publication and proposal, and the picture's document.
-- The author marker colour is an UPDATE of subjects, already granted above.
-- The backup role has no access.
GRANT SELECT, INSERT ON public.comment_threads TO atlas_runtime;
GRANT UPDATE (status, resolved_by, resolved_at, resolved_note, resolved_revision_id, anchor, anchor_label, orphaned, orphaned_revision_id, published_anchor, published_anchor_label, document_id, revision_id, publication_id, proposal_id) ON public.comment_threads TO atlas_runtime;
GRANT SELECT, INSERT ON public.comment_entries TO atlas_runtime;
GRANT UPDATE (body, mentions, mention_groups, picture_id, edited_at, deleted_at) ON public.comment_entries TO atlas_runtime;
GRANT SELECT, INSERT ON public.comment_participants TO atlas_runtime;
GRANT UPDATE (last_read_at, muted) ON public.comment_participants TO atlas_runtime;
GRANT SELECT, INSERT ON public.comment_pictures TO atlas_runtime;
GRANT UPDATE (document_id) ON public.comment_pictures TO atlas_runtime;

-- Search index (DG-245, schema 44): derived text of each document's head
-- and current publication, upserted (INSERT ... ON CONFLICT DO UPDATE) by
-- the revision hook, publication and rename in their own transactions, and
-- inserted by the startup backfill (ON CONFLICT DO NOTHING), which records
-- its completion in search_index_state. Rows are replaced in place, never
-- deleted by the server (they go with their document, ON DELETE CASCADE).
-- `search_text` is generated and never assigned. The runtime needs nothing
-- on schema `extensions` (pg_trgm): the trigram index serves LIKE without a
-- function call by the role. The backup role has no access.
GRANT SELECT, INSERT ON public.document_search_text TO atlas_runtime;
GRANT UPDATE (revision_id, publication_id, title_text, body_text, extracted, updated_at) ON public.document_search_text TO atlas_runtime;
GRANT SELECT ON public.search_index_state TO atlas_runtime;
GRANT UPDATE (backfilled_at) ON public.search_index_state TO atlas_runtime;

-- Search part index (DG-479, schema 111): the search row's two vectors and
-- its truncation mark are set with the rest of the row (upsert, repair,
-- rename). A save, publication or rename deletes the part rows of its
-- document and source and inserts the new ones (never an update); the
-- lexicon only grows (INSERT ... ON CONFLICT DO NOTHING) and is never
-- updated or deleted. The repair pass records in parts_built_at that no
-- row is left unbuilt. The backup role has no access.
GRANT UPDATE (head_tsv, tsv, truncated) ON public.document_search_text TO atlas_runtime;
GRANT SELECT, INSERT, DELETE ON public.document_search_parts TO atlas_runtime;
GRANT SELECT, INSERT ON public.search_lexicon TO atlas_runtime;
GRANT UPDATE (parts_built_at) ON public.search_index_state TO atlas_runtime;

-- Comment notifications (DG-210, schema 45): notification_entries keeps its
-- schema 27 grant (the new columns are covered by it). A person's watch or
-- mute of an asset is set (INSERT ... ON CONFLICT DO UPDATE) and cleared
-- (DELETE); their switched-off event kinds are upserted the same way.
GRANT SELECT, INSERT, DELETE ON public.asset_watches TO atlas_runtime;
GRANT UPDATE (state, updated_at) ON public.asset_watches TO atlas_runtime;
GRANT SELECT, INSERT ON public.notification_settings TO atlas_runtime;
GRANT UPDATE (off_events, email_mode, digest_through, updated_at) ON public.notification_settings TO atlas_runtime;

-- Project applications and follows (DG-262, schema 51): an application is
-- inserted open and decided once (status, decider, time and the decider's
-- comment, always WHERE status='open'); it is never deleted by the server
-- (it goes with its project, ON DELETE CASCADE). A follow is inserted
-- (ON CONFLICT DO NOTHING) and deleted. notification_entries keeps its
-- schema 27 grant (the new application_id column is covered by it).
GRANT SELECT, INSERT ON public.project_applications TO atlas_runtime;
GRANT UPDATE (status, decided_by, decided_at, comment) ON public.project_applications TO atlas_runtime;
GRANT SELECT, INSERT, DELETE ON public.project_follows TO atlas_runtime;

-- Collaboration statistics (DG-217, schema 53): the daily rollup replaces a day's rows
-- (DELETE then INSERT in one transaction, never UPDATE) and records the day
-- as rolled up the same way; the activity routes read them. Derived data:
-- the sources (asset_views, comment_entries, comment_threads, revisions)
-- keep their own grants and are only read.
GRANT SELECT, INSERT, DELETE ON public.stats_asset_daily TO atlas_runtime;
GRANT SELECT, INSERT, DELETE ON public.stats_user_daily TO atlas_runtime;
GRANT SELECT, INSERT, DELETE ON public.stats_platform_daily TO atlas_runtime;
GRANT SELECT, INSERT, DELETE ON public.stats_rollup_days TO atlas_runtime;

-- User feedback (DG-308, schema 66): a submission and its screenshot are
-- inserted once and never deleted; the filing worker claims due rows
-- (FOR UPDATE SKIP LOCKED, covered by the UPDATE grant) and records each
-- filing step and the GitHub state in the listed columns. The tenant's
-- filing settings are inserted once and then updated under their version.
GRANT SELECT, INSERT ON public.feedback TO atlas_runtime;
GRANT UPDATE (next_attempt_at, lease_until, attempts, updated_at, screenshot_path, repository, issue_requested_at, status, issue_number, issue_url, last_error, github_checked_at) ON public.feedback TO atlas_runtime;
GRANT SELECT, INSERT ON public.feedback_screenshots TO atlas_runtime;
GRANT SELECT, INSERT ON public.feedback_settings TO atlas_runtime;
GRANT UPDATE (repository, sealed_token, token_hint, updated_by, version, updated_at) ON public.feedback_settings TO atlas_runtime;

-- Feedback fixes announced (DG-309, schema 67): the first start of a release
-- marks the rows its release note names fixed (once, WHERE fixed_in_version
-- IS NULL), and a fix notice email claims and, if not sent, releases its
-- rows. The new feedback-fixed inbox entry is covered by the schema 27 grant
-- on notification_entries.
GRANT UPDATE (fixed_in_version, fixed_at, fix_emailed_at, fix_emailed_by) ON public.feedback TO atlas_runtime;

-- Announcement emails (DG-312, schema 70): an announcement, its batches and
-- an administrator's tests are inserted once and never deleted. A batch is
-- claimed and finished in the listed columns; an announcement records only
-- when every batch has left; a test only how it ended.
GRANT SELECT, INSERT ON public.announcements TO atlas_runtime;
GRANT UPDATE (sent_at) ON public.announcements TO atlas_runtime;
GRANT SELECT, INSERT ON public.announcement_batches TO atlas_runtime;
GRANT UPDATE (status, attempts, addressed, skipped, reason, claimed_by, claimed_at, finished_at) ON public.announcement_batches TO atlas_runtime;
GRANT SELECT, INSERT ON public.announcement_tests TO atlas_runtime;
GRANT UPDATE (status) ON public.announcement_tests TO atlas_runtime;

-- Tags (DG-319, schema 77): a document's or folder's tags are replaced in
-- one transaction (the removed rows DELETEd, the new ones INSERTed); a row
-- is never updated in place and `tag_key` is generated, never assigned. The
-- startup step that adopts project-file tags records its end in
-- tag_adoption_state.
GRANT SELECT, INSERT, DELETE ON public.document_tags TO atlas_runtime;
GRANT SELECT, INSERT, DELETE ON public.folder_tags TO atlas_runtime;
GRANT SELECT ON public.tag_adoption_state TO atlas_runtime;
GRANT UPDATE (adopted_at) ON public.tag_adoption_state TO atlas_runtime;

-- Template versions (DG-228, schema 79): the approval's recorded template
-- publication, a major template publication's per-story migration
-- diagnostics and a template proposal's chosen review stories are append-only
-- records, written by the DG-228 D3 services (story approval, template
-- publication fan-out, the review-story choice): SELECT and INSERT only, no
-- UPDATE or DELETE. The two template inbox events are covered by the schema
-- 27 grant on notification_entries.
GRANT SELECT, INSERT ON public.story_publication_templates TO atlas_runtime;
GRANT SELECT, INSERT ON public.template_migration_diagnostics TO atlas_runtime;
GRANT SELECT, INSERT ON public.template_review_stories TO atlas_runtime;

-- Design records (DG-320, schema 81): the tenant's design defaults (one row
-- per change, the newest of a kind is current), an approved publication's
-- as-approved theme publication and a document publication's document
-- design publication. All three are append-only with immutability triggers,
-- as the template versions above. INSERT comes with each table's first
-- writer, and UPDATE and DELETE never; design_defaults is granted below.
-- DG-321 D2: theme resolution writes the two as-approved records in the
-- approval's own transaction (server/managed/design-resolution.mjs
-- `recordApprovalDesigns`): INSERT only; the seal and immutability triggers
-- refuse every later write.
GRANT SELECT, INSERT ON public.content_theme_publications TO atlas_runtime;
GRANT SELECT, INSERT ON public.document_publication_designs TO atlas_runtime;
-- DG-323 A2: the release seed writes each kind's first design default, as an
-- administrator, once (server/managed/starter-seed.mjs `seedStarterDesigns`):
-- INSERT only, the immutability triggers refuse every change and removal.
-- The Design area's default choice (DG-329) appends further rows the same way.
GRANT SELECT, INSERT ON public.design_defaults TO atlas_runtime;
-- DG-611 (schema 167): a folder's design system. Setting it inserts the
-- folder's row or rewrites it (package_id, set_by, set_at); clearing it
-- deletes the row. Every resolution reads it. The backup role has no access
-- yet (content-coverage.mjs: open).
GRANT SELECT, INSERT, UPDATE, DELETE ON public.folder_design_systems TO atlas_runtime;
-- DG-629 (schema 169): a copied design draft's recorded source, written
-- once in the transaction that creates the draft and read with the draft. The
-- backup role has no access (content-coverage.mjs: excluded).
GRANT SELECT, INSERT ON public.design_copy_sources TO atlas_runtime;
-- DG-610 (schema 170): the workspace's brand settings, one row per tenant,
-- written on an administrator's first save and updated by version. The
-- backup role has no access (content-coverage.mjs: excluded).
GRANT SELECT, INSERT ON public.brand_settings TO atlas_runtime;
GRANT UPDATE (off_brand_public, folder_systems_public, version, updated_by, updated_at) ON public.brand_settings TO atlas_runtime;
-- DG-547 (schema 138): theme packages. A member's package membership, the
-- member publications each package publication froze, and the package
-- version content reached at approval are written once (the backfill, the
-- package approval, recordApprovalDesigns and recordStoryTemplate) and
-- never changed: SELECT and INSERT only, and the two publication children
-- are sealed to their publication's transaction. So are the members of a
-- package draft (written when a member's draft is opened) and the snapshot
-- of a package proposal (written at submit).
GRANT SELECT, INSERT ON public.design_package_memberships TO atlas_runtime;
GRANT SELECT, INSERT ON public.design_package_members TO atlas_runtime;
GRANT SELECT, INSERT ON public.design_package_draft_members TO atlas_runtime;
GRANT SELECT, INSERT ON public.design_package_proposal_members TO atlas_runtime;
GRANT SELECT, INSERT ON public.content_package_publications TO atlas_runtime;

-- DG-551 (schema 141): the short-lived links that carry a theme package's
-- files (server/managed/repositories/design-transfers.mjs). The runtime
-- inserts a link with its files, marks each file used once (the trigger
-- guard_design_transfer_file refuses a second time) and deletes ended links;
-- the foreign key deletes their files. The backup role has no access.
GRANT SELECT, INSERT, DELETE ON public.design_transfers TO atlas_runtime;
GRANT SELECT, INSERT ON public.design_transfer_files TO atlas_runtime;
GRANT UPDATE (used_at, content) ON public.design_transfer_files TO atlas_runtime;

-- DG-552 (schema 145): the documents a design is tried out on
-- (server/managed/repositories/design-samples.mjs). A write replaces one
-- design's whole list: delete its rows, insert the new ones; never an update.
-- The backup role has no access.
GRANT SELECT, INSERT, DELETE ON public.design_samples TO atlas_runtime;

-- File import sources (DG-388, schema 100): the file a draft was imported
-- from, written once in the import's own transaction
-- (server/managed/file-import-services.mjs) and read by the import-source
-- route: SELECT and INSERT only; the immutability triggers refuse every
-- change and removal. The backup role has no access yet: the backup archive
-- does not carry source files.
GRANT SELECT, INSERT ON public.document_import_sources TO atlas_runtime;

-- File import jobs (DG-388, schema 101): an import started over MCP
-- (file_import), read by file_import_status
-- (server/managed/repositories/file-import-jobs.mjs). The runtime inserts a
-- running job, renews its lease, writes its outcome once (the trigger
-- guard_file_import_job refuses any other change) and deletes rows older
-- than seven days. No TRUNCATE; the backup role has no access (a job is not
-- a record worth restoring).
GRANT SELECT, INSERT, DELETE ON public.file_import_jobs TO atlas_runtime;
GRANT UPDATE (state, lease_until, document_id, revision_id, result, error, finished_at) ON public.file_import_jobs TO atlas_runtime;

-- Excel and CSV imports (DG-592, schema 182): a file sent in parts and the
-- plan worked out from it (server/managed/repositories/table-imports.mjs).
-- The runtime inserts an import and its parts, moves it forward (the trigger
-- guard_table_import refuses any other change), ends its time and frees its
-- key when its person stops it, and deletes expired imports and the parts of
-- failed ones, a few parts at a time. Schema 186 adds the way from the plan to
-- the workbook: the choices' key and fingerprint, how many rows are written and
-- the result; the file's name is only ever emptied. A part is never updated. No TRUNCATE; the backup
-- role has no access (an import lives half an hour and its person still has
-- the file, so a backup does not hold unfinished imports).
GRANT SELECT, INSERT, DELETE ON public.table_imports TO atlas_runtime;
GRANT SELECT, INSERT, DELETE ON public.table_import_parts TO atlas_runtime;
GRANT UPDATE (received_bytes, state, lease_until, stage, rows_read, rows_compared, plan, error, expires_at, finished_at, idempotency_key, file_name, commit_key, commit_fingerprint, rows_written, result) ON public.table_imports TO atlas_runtime;

-- Links that take the parts of such a file (DG-592, schema 188): made and
-- deleted by server/managed/repositories/table-import-links.mjs, never changed.
-- No UPDATE and no TRUNCATE; the backup role has no access (a link lasts
-- 15 minutes at most).
GRANT SELECT, INSERT, DELETE ON public.table_import_links TO atlas_runtime;

-- Scheduled job days (DG-403, schema 102): the last successful UTC day of
-- each daily job (server/managed/repositories/scheduled-jobs.mjs). The
-- scheduler reads the days of its jobs and records a day with one upsert
-- (INSERT ... ON CONFLICT DO UPDATE SET last_day): SELECT, INSERT and UPDATE
-- of last_day only. No DELETE or TRUNCATE; the backup role has no access (a
-- job's day is not a record worth restoring: a lost one only runs the
-- repeat-safe job again).
GRANT SELECT, INSERT ON public.scheduled_job_days TO atlas_runtime;
GRANT UPDATE (last_day) ON public.scheduled_job_days TO atlas_runtime;

-- Setup state and deployment settings (DG-401, schema 112): the setup
-- wizard on an empty database (server/managed/repositories/setup.mjs). The
-- server issues the one-time token at start with one upsert of the singleton
-- row and marks it used, holding the setup session's hash: SELECT, INSERT
-- and UPDATE of the token and session columns (the trigger
-- guard_setup_state keeps a completed row unchanged and refuses DELETE). A
-- stored setting is upserted: SELECT, INSERT and UPDATE of its value,
-- sealed mark and time, never its key. No DELETE or TRUNCATE; the
-- backup role has no access to either (a token hash, a session hash and the
-- sealed secrets are credentials). The first insert names only the
-- singleton and the token columns (column INSERT grant), so no row starts
-- with a session, a test or a completion. Schema 115 (slice B) adds the
-- pending test sign-in (state and binding hashes, sealed attempt, expiry),
-- its last result and the digests of the values that last passed a test:
-- UPDATE of those columns. Schema 117 (slice C) adds the identity a passed
-- test signed in with, and completion: UPDATE of those columns and of
-- completed_at, which the completion sets in the same update that clears
-- the session, the pending test and the tested values (after that the
-- trigger refuses every change). The completion also creates the first
-- administrator: for Microsoft Entra through the subjects and
-- administration grants above, for Google as the identity engine's owner
-- user and its Google account row (the engine's INSERT grants below).
GRANT SELECT ON public.setup_state TO atlas_runtime;
GRANT INSERT (singleton, token_hash, token_issued_at) ON public.setup_state TO atlas_runtime;
GRANT UPDATE (token_hash, token_issued_at, token_used_at, session_hash, session_expires_at, completed_at, probe_state_hash, probe_binding_hash, probe_draft, probe_expires_at, sign_in_result, sign_in_tested, mail_tested, tested_issuer, tested_subject, tested_tenant_id, tested_object_id, tested_name, tested_email) ON public.setup_state TO atlas_runtime;
GRANT SELECT, INSERT ON public.deployment_settings TO atlas_runtime;
GRANT UPDATE (value, sealed, updated_at) ON public.deployment_settings TO atlas_runtime;

-- Invoker CHECK-constraint helpers of the catalog tables (schema 3); the
-- server's bounded preflight also calls canonical_catalog_json.
GRANT EXECUTE ON FUNCTION public.valid_catalog_descriptor(text, text) TO atlas_runtime;
GRANT EXECUTE ON FUNCTION public.canonical_catalog_json(jsonb) TO atlas_runtime;
GRANT EXECUTE ON FUNCTION public.valid_catalog_metadata(jsonb) TO atlas_runtime;
-- DG-521 (schema 126): the daily job "request-answers"
-- (request-answer-prune.mjs) deletes stored request answers older than the
-- 7-day replay window only through this SECURITY DEFINER function, whose
-- window is fixed inside it. atlas_runtime holds no DELETE on
-- idempotency_results, and the invoker trigger guard_idempotency_result_delete
-- (no EXECUTE needed) refuses deleting a younger row for every role.
GRANT EXECUTE ON FUNCTION public.prune_idempotency_results(integer) TO atlas_runtime;
-- DG-594 (schema 160): the daily job "table-changes" (table-changes-prune.mjs)
-- deletes a table's changes older than the kept days only through this
-- SECURITY DEFINER function, which refuses fewer than 90 days. atlas_runtime
-- holds no DELETE on table_row_changes.
GRANT EXECUTE ON FUNCTION public.prune_table_row_changes(integer, integer) TO atlas_runtime;
-- DG-615 (schema 164): a table row or answer is erased for good (its row,
-- changes, link entries, and a receipt without content) only through this
-- SECURITY DEFINER function. Built and switched off: the server calls it only
-- with ATLAS_TABLE_ERASURE=on, set once the retention rules are approved.
GRANT EXECUTE ON FUNCTION public.erase_table_rows(uuid, uuid[], uuid) TO atlas_runtime;
-- DG-615 (schema 165): a restore applies the erasure receipts again, so an
-- erased row stays erased. These read no switch: a receipt is a promise
-- already made, and it must hold even if the switch is later turned off. The
-- row dump restore and its receipts mode run as atlas_runtime.
GRANT EXECUTE ON FUNCTION public.reapply_table_erasures(uuid) TO atlas_runtime;
-- DG-588 (schema 174): removes copies of a table's rows, never a table's own.
GRANT EXECUTE ON FUNCTION public.drop_table_copies(uuid[]) TO atlas_runtime;
-- DG-592 (schema 186): deletes the waiting rows of an import that was stopped or
-- failed, some a call; only stores of kind 'import', never a document's.
GRANT EXECUTE ON FUNCTION public.drop_import_rows(uuid, integer) TO atlas_runtime;
GRANT EXECUTE ON FUNCTION public.restore_table_erasures(uuid, jsonb) TO atlas_runtime;
-- DG-593 (schema 183): a row write asks, holding the table's store, whether the
-- definition it was prepared from is still in force. It reads with the
-- runtime's own rights and answers only yes or no.
GRANT EXECUTE ON FUNCTION public.table_definition_unchanged(uuid, uuid, uuid, uuid) TO atlas_runtime;
-- DG-593 (schema 185): a deleted row's value also leaves the cells of a
-- chart's fixed copy that were worked out with it. It works with the runtime's
-- own rights, which reach those rows anyway.
GRANT EXECUTE ON FUNCTION public.empty_copied_cells(uuid, uuid, uuid[]) TO atlas_runtime;
-- DG-572 (schema 143): ten integrity triggers ask this function in their WHEN
-- condition whether the transaction restores history from a backup. It answers
-- yes only after the transaction wrote its own operator.restore.history audit
-- row. It reads; it grants nothing. Whoever writes those tables needs EXECUTE.
GRANT EXECUTE ON FUNCTION public.atlas_restoring_history() TO atlas_runtime;

-- The Better Auth identity engine's schema "auth" (DG-397, schema 105,
-- server/managed/identity-port/better-auth.mjs). The engine connects as
-- atlas_runtime with search_path "auth"; the migrator owns the schema and
-- its tables, and the engine never runs its own migration. The section
-- starts from nothing like the public one, so a repeated run converges.
-- What the engine does with the routes Atlas mounts (sign-in with email and
-- password, sign-out, and with Google configured the Google sign-in and its
-- callback) and with the bridge: reads the user and its account, creates a
-- short session, reads it and deletes it (sign-out, the bridge's end of the
-- engine session, an expired session the bridge finds). A first Google
-- sign-in inserts one user and one google account (no token kept). Atlas's
-- logout deletes the person's engine sessions in its own transaction
-- (repositories/identity.mjs identityEngine.endSessions). The owner account
-- (test means until the setup wizard, DG-401) inserts one user and one
-- credential account.
-- One UPDATE, on two columns of auth."user": a later Google sign-in whose
-- email Google now reports verified, where the engine's row says not
-- verified, sets "emailVerified" (better-auth 1.7.29
-- dist/oauth2/link-account.mjs, internalAdapter.updateUser; the adapter adds
-- "updatedAt"). No other UPDATE (session refresh is off,
-- updateAccountOnSignIn is off, account linking is off, no route changes
-- anything else of a user or an account but the password reset below), no
-- DELETE of a user or an account (removing an engine account is an
-- operator action as the migrator; ON DELETE CASCADE ends its sessions), no
-- TRUNCATE.
-- Passkeys (DG-397 B1b, schema 107, @better-auth/passkey 1.7.29): Atlas's
-- owner registration inserts one passkey row; a passkey sign-in reads it and
-- updates only its signature "counter" (verify-authentication's one
-- adapter.update). No route lists, renames or deletes a passkey (removing
-- one is an operator action as the migrator). Each WebAuthn ceremony keeps
-- its challenge in auth.verification for five minutes: the options insert
-- one row, the verification reads it and deletes it, and a ceremony's start
-- deletes the expired rows (sweepChallenges). Nothing updates a
-- verification row. The OAuth state stays an encrypted cookie and never
-- reaches that table.
-- Single sign-on (DG-399, schema 113): a person's sign-in inserts, reads or
-- updates their auth."atlasSsoMember" row (the groups' decision: whether an
-- administrator group was among them, and when), and a sign-in the mapped
-- groups refuse deletes it. A new person's sign-in inserts the user and the
-- account rows the grants above already allow.
-- Password reset (DG-398, owner decision 2026-11-30): a reset request keeps
-- its single-use token in auth.verification for 30 minutes (the rows the
-- grants above allow: insert, read, delete on use), and the reset itself
-- updates only the credential account's "password" (better-auth 1.7.29
-- internalAdapter.updatePassword; the adapter adds "updatedAt") and deletes
-- the person's engine sessions. A reset never inserts an account: Atlas's
-- account hook refuses a password account outside the owner claim and an
-- accepted invitation. An accepted invitation inserts the user and its
-- credential account the grants above already allow.
-- SCIM provisioning (DG-400, schema 161, @better-auth/scim 1.7.29): the
-- identity provider's SCIM client creates, changes, deactivates and deletes
-- people and groups through the engine's plugin. A provisioned person's
-- name and email change on auth."user" (UPDATE of "name" and "email", beside
-- the columns above). scimUser and scimGroup rows are inserted, updated and
-- deleted; group members and projection grants are inserted and deleted,
-- never updated; identity tombstones are inserted, updated and deleted; a
-- person's scimSubject and the connection's scimConnectionBinding are
-- inserted and updated, never deleted (deleting the engine user cascades).
-- auth."atlasAssertedEmail" keeps, per engine user, the email address single
-- sign-on or SCIM last asserted; it is inserted, updated and deleted.
REVOKE ALL ON ALL TABLES IN SCHEMA auth FROM atlas_runtime;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA auth FROM atlas_runtime;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA auth FROM atlas_runtime;
REVOKE CREATE ON SCHEMA auth FROM atlas_runtime;
GRANT USAGE ON SCHEMA auth TO atlas_runtime;
GRANT SELECT, INSERT ON auth."user" TO atlas_runtime;
GRANT UPDATE ("emailVerified", "updatedAt", "name", "email") ON auth."user" TO atlas_runtime;
GRANT SELECT, INSERT ON auth.account TO atlas_runtime;
GRANT UPDATE ("password", "updatedAt") ON auth.account TO atlas_runtime;
GRANT SELECT, INSERT, DELETE ON auth.session TO atlas_runtime;
GRANT SELECT, INSERT, DELETE ON auth.verification TO atlas_runtime;
GRANT SELECT, INSERT ON auth.passkey TO atlas_runtime;
GRANT UPDATE ("counter") ON auth.passkey TO atlas_runtime;
GRANT SELECT, INSERT, DELETE ON auth."atlasSsoMember" TO atlas_runtime;
GRANT UPDATE ("administrator", "decidedAt") ON auth."atlasSsoMember" TO atlas_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON auth."scimUser" TO atlas_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON auth."scimGroup" TO atlas_runtime;
GRANT SELECT, INSERT, DELETE ON auth."scimGroupMember" TO atlas_runtime;
GRANT SELECT, INSERT, DELETE ON auth."scimProjectionGrant" TO atlas_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON auth."scimIdentityTombstone" TO atlas_runtime;
GRANT SELECT, INSERT, UPDATE ON auth."scimSubject" TO atlas_runtime;
GRANT SELECT, INSERT, UPDATE ON auth."scimConnectionBinding" TO atlas_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON auth."atlasAssertedEmail" TO atlas_runtime;
