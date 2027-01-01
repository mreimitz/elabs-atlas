/**
 * What the nightly backup carries and what the operator restore puts back
 * (DG-572): one entry for every asset kind and for every database table, so
 * nothing new is left out of a recovery without a written decision. Pure
 * data: no I/O and no imports.
 *
 * `scripts/tests/content-coverage.test.mjs` fails when
 * - an asset kind (asset-kinds.mjs) or a table of the migrations has no entry
 *   here, or an entry names one that does not exist;
 * - a table marked `carried` is not read by the backup, or the backup reads a
 *   table or a column this register does not say it carries;
 * - a column of a carried table is neither read nor listed in `omits` with
 *   its reason.
 *
 * So a new kind, a new table and a new column each need a line here before the
 * tests pass.
 */

/**
 * The asset kinds. `restore`:
 * - `restored`: the restore tool writes the kind's text back;
 * - `open`: the text is in the backup and the tool refuses the kind; `reason`
 *   says why. The test pins the exact list of open kinds, so a new kind
 *   cannot enter as open unnoticed.
 */
export const KIND_COVERAGE = Object.freeze({
  diagram: { restore: "restored" },
  component: { restore: "restored" },
  "catalog-entry": { restore: "restored" },
  doc: { restore: "restored" },
  image: { restore: "restored" },
  story: { restore: "restored" },
  "story-template": { restore: "restored" },
  theme: { restore: "restored" },
  "document-design": { restore: "restored" },
  "design-package": { restore: "restored" },
  project: { restore: "restored" },
  product: { restore: "restored" },
  whiteboard: { restore: "restored" },
  chart: { restore: "restored" },
  // DG-594: the definition comes back with its rows from the nightly row
  // dump (scripts/restore-managed.mjs --table-rows, runbook 8c).
  table: { restore: "restored" },
  // DG-587: its text comes back first, then its tables in their order.
  workbook: { restore: "restored" },
  // DG-590: its text. It takes answers again once its author publishes it.
  form: { restore: "restored" },
});

/** The kinds the operator restore writes back. */
export const RESTORABLE_KINDS = Object.freeze(
  Object.entries(KIND_COVERAGE)
    .filter(([, entry]) => entry.restore === "restored")
    .map(([kind]) => kind),
);

const WHEN = "when the row was written; the restore writes its own time",
  WHO = "who wrote the row; the restore's audit rows name the operator",
  LOCKING = "a counter or transaction mark the running server sets itself";

/**
 * The tables of schema `public`. `backup`:
 * - `carried`: the backup reads the table. `restore` says what comes back:
 *   `restored`; `context` (the restore reads it to place or name content and
 *   never creates it); or `open` (in the backup, not written back yet).
 *   `omits` lists the columns left out, by reason.
 * - `open`: content the backup does not carry yet.
 * - `derived`: rebuilt by the server from what is restored.
 * - `excluded`: left out on purpose.
 * Every entry but a `restored` one has a `reason`.
 */
export const TABLE_COVERAGE = Object.freeze({
  // People and folders.
  subjects: {
    backup: "carried",
    restore: "context",
    reason:
      "people are created by signing in; the restore finds owners and authors among them",
    omits: {
      "identity, sign-in and access state of a person, never content": [
        "object_id",
        "identity_provider",
        "external_subject",
        "atlas_administrator",
        "admin_version",
        "admin_changed_xid",
        "eligibility_revoked_at",
        "suspended_at",
        "suspended_by",
        "suspension_reason",
        "last_sign_in_at",
        "created_at",
      ],
    },
  },
  folders: {
    backup: "carried",
    restore: "context",
    reason:
      "content goes back to its original folder, or to the folder the operator names",
    omits: {
      "access settings; sharing is not part of the content backup": [
        "access_mode",
        "policy_revision",
      ],
      [LOCKING]: ["version"],
      "the fixed areas every server creates for itself": ["slot"],
      [WHEN]: ["created_at", "updated_at"],
      "Trash state; the backup holds live folders only": [
        "deleted_by",
        "deleted_root_id",
      ],
    },
  },

  // Documents and their parts.
  documents: {
    backup: "carried",
    restore: "restored",
    omits: {
      [LOCKING]: ["version", "creation_xid"],
      // created_at is carried (DG-572): a restore keeps the date a document was made.
      [WHEN]: ["updated_at"],
      "Trash state; the backup holds live documents only": [
        "deleted_with_folder_id",
        "trashed_alone",
      ],
    },
  },
  revisions: {
    backup: "carried",
    restore: "restored",
    omits: {
      "earlier saved versions that were never published or proposed stay out: the backup is a second readable copy of the current content, and PostgreSQL recovery brings back the full history (owner decision 2026-10-05)":
        ["restored_from_revision_id"],
      "worked out again from the text when it is restored": [
        "whiteboard_ids",
        "whiteboard_placements",
        // DG-540: a document's board scopes (migration 146).
        "board_scopes",
      ],
      [LOCKING]: ["creation_xid"],
    },
  },
  catalog_source_descriptors: {
    backup: "carried",
    restore: "restored",
  },
  document_blocks: {
    backup: "carried",
    restore: "restored",
    omits: {
      [LOCKING]: ["version"],
      [WHO]: ["created_by", "deleted_by"],
      [WHEN]: ["created_at"],
    },
  },
  document_block_revisions: {
    backup: "carried",
    restore: "restored",
    omits: { [WHO]: ["actor_id"], [WHEN]: ["created_at"] },
  },
  revision_block_pins: {
    backup: "carried",
    restore: "restored",
  },
  revision_assets: {
    backup: "carried",
    restore: "restored",
  },
  asset_objects: {
    backup: "carried",
    restore: "restored",
    omits: {
      "the result of the upload check, which every stored picture passed": [
        "status",
      ],
      [WHEN]: ["created_at"],
    },
  },
  asset_bytes: {
    backup: "carried",
    restore: "restored",
  },
  document_tags: {
    backup: "carried",
    restore: "restored",
    omits: { [WHEN]: ["created_at"] },
  },
  folder_tags: {
    backup: "carried",
    restore: "context",
    reason:
      "a restore creates no folder, so a folder that still exists keeps the tags it has",
    omits: { [WHEN]: ["created_at"] },
  },
  document_folders: {
    backup: "carried",
    restore: "restored",
    omits: {
      [LOCKING]: ["version"],
      [WHO]: ["created_by"],
      [WHEN]: ["created_at"],
    },
  },
  document_media_items: {
    backup: "carried",
    restore: "restored",
    omits: {
      [LOCKING]: ["version"],
      [WHO]: ["created_by"],
      [WHEN]: ["created_at"],
    },
  },
  document_import_sources: {
    backup: "carried",
    restore: "restored",
    omits: { [WHO]: ["created_by"], [WHEN]: ["created_at"] },
  },

  // Comments.
  comment_threads: {
    backup: "carried",
    restore: "restored",
  },
  comment_entries: {
    backup: "carried",
    restore: "restored",
  },
  comment_participants: {
    backup: "carried",
    restore: "restored",
  },
  comment_pictures: {
    backup: "carried",
    restore: "restored",
  },

  // Review: publications, proposals and folder requests.
  publications: {
    backup: "carried",
    restore: "restored",
    omits: {
      "the rendered copy; it is rendered again from the published text": [
        "artifact_asset_id",
      ],
      [LOCKING]: ["creation_xid"],
    },
  },
  publication_dependencies: {
    backup: "carried",
    restore: "restored",
  },
  publication_display_metadata: {
    backup: "carried",
    restore: "restored",
  },
  proposals: {
    backup: "carried",
    restore: "restored",
    omits: {
      [LOCKING]: ["creation_xid"],
    },
  },
  proposal_display_metadata: {
    backup: "carried",
    restore: "restored",
  },
  folder_publications: {
    backup: "carried",
    restore: "restored",
    omits: {
      [LOCKING]: ["version", "creation_xid"],
      "a reader list; sharing is not part of the content backup": [
        "reader_ids",
      ],
    },
  },
  folder_publication_folders: {
    backup: "carried",
    restore: "restored",
  },
  folder_publication_items: {
    backup: "carried",
    restore: "restored",
  },
  story_publication_templates: {
    backup: "carried",
    restore: "restored",
  },
  content_theme_publications: {
    backup: "carried",
    restore: "restored",
  },
  document_publication_designs: {
    backup: "carried",
    restore: "restored",
  },
  template_review_stories: {
    backup: "carried",
    restore: "restored",
  },
  review_approval_receipts: {
    backup: "carried",
    restore: "restored",
  },

  // Catalog and design.
  hosted_catalog_sources: {
    backup: "carried",
    restore: "open",
    reason:
      "the catalog files are in the backup; an administrator puts them back",
    omits: { [WHEN]: ["updated_at"], [WHO]: ["updated_by"] },
  },
  hosted_catalog_images: {
    backup: "carried",
    restore: "restored",
    omits: { [WHO]: ["created_by"], [WHEN]: ["created_at"] },
  },
  hosted_catalog_history: {
    backup: "carried",
    restore: "restored",
  },
  // DG-611: a folder's design system (migration 168).
  folder_design_systems: {
    backup: "excluded",
    reason:
      "a folder's design-system setting (DG-611); a restore creates no folder, and restored content resolves as approved from its own design records, so a folder follows the workspace default until its owner sets it again",
  },
  design_defaults: {
    backup: "carried",
    restore: "restored",
    omits: { [WHO]: ["request_id"] },
  },
  design_package_memberships: {
    backup: "carried",
    restore: "restored",
  },
  design_package_members: {
    backup: "carried",
    restore: "restored",
  },
  // DG-629: a copied design draft's recorded source (migration 169).
  design_copy_sources: {
    backup: "excluded",
    reason:
      "a copied design draft's recorded source (DG-629), which only marks what the copy changed; a restored draft shows no was marks, and its text and history are carried as any draft's",
  },
  design_package_draft_members: {
    backup: "carried",
    restore: "restored",
  },
  design_package_proposal_members: {
    backup: "carried",
    restore: "restored",
  },
  content_package_publications: {
    backup: "carried",
    restore: "restored",
  },
  theme_artwork: {
    backup: "carried",
    restore: "restored",
    omits: { [WHO]: ["uploaded_by", "request_id"], [WHEN]: ["created_at"] },
  },
  // DG-549: the font files a theme's typefaces name, carried and restored as
  // the theme artwork is.
  theme_fonts: {
    backup: "carried",
    restore: "restored",
    omits: { [WHO]: ["uploaded_by", "request_id"], [WHEN]: ["created_at"] },
  },
  // DG-584: a table's rows live beside its definition, outside the
  // revisions. The nightly git export keeps the definition; the nightly row
  // dump outside git (scripts/backup-table-rows.mjs) carries these tables
  // (form_answers below too) whole, and scripts/restore-table-rows.mjs puts
  // them back without overwriting anything (docs/managed-runbooks.md, 8c).
  table_stores: {
    backup: "carried",
    restore: "restored",
    omits: {
      "the unfinished import a store waits for; such stores are left out whole (DG-592)":
        ["import_id"],
    },
  },
  table_rows: { backup: "carried", restore: "restored" },
  table_row_changes: { backup: "carried", restore: "restored" },
  table_links: { backup: "carried", restore: "restored" },
  // DG-590: whose answer of a form a row is; it belongs to its row.
  form_answers: { backup: "carried", restore: "restored" },
  // DG-590: a form as it was sent out; the form's text is in its revisions.
  published_forms: {
    backup: "excluded",
    reason:
      "a form as it was sent out; a restored form takes no answers until its author publishes it again (DG-590)",
  },
  // DG-588: what the author of a publication answered about its tables. The
  // copies those answers made are stores of `table_stores` and come back.
  table_publication_answers: {
    backup: "excluded",
    reason:
      "the answers of one sent proposal; a restored table keeps the copies they made, and the next publication asks again (DG-588)",
  },
  table_offer_dismissals: {
    backup: "excluded",
    reason:
      "a declined offer to connect a column; after a restore Atlas offers it once more (DG-586)",
  },
  // DG-615: the receipts of erased rows (built and switched off).
  table_erasures: {
    backup: "excluded",
    reason:
      "receipts of erased table rows hold no content; after a restore they are exported from the database being replaced and applied to the restored one, which erases those rows again (DG-615, runbook 8c)",
  },
  table_erasure_runs: {
    backup: "excluded",
    reason:
      "receipts that unlocked the removal of an erased row's comment pictures; ids and a count, no content (DG-615)",
  },
  hosted_design_art: {
    backup: "carried",
    restore: "context",
    reason:
      "a picture a restored theme names comes back as theme artwork; the frozen table is never written",
    omits: {
      "the frozen design tables of before DG-323; only the pictures are used": [
        "id",
        "slug",
        "undoes",
        "actor_id",
        "created_at",
      ],
    },
  },
  hosted_design_pieces: {
    backup: "carried",
    restore: "context",
    reason:
      "a picture a restored theme names comes back as theme artwork; the frozen table is never written",
    omits: {
      "the frozen design tables of before DG-323; only the pictures are used": [
        "id",
        "slug",
        "entry",
        "undoes",
        "actor_id",
        "created_at",
      ],
    },
  },
  hosted_design_layouts: {
    backup: "excluded",
    reason:
      "frozen since migration 082; the layouts in use were folded into the story templates",
  },
  hosted_design_seeds: {
    backup: "excluded",
    reason: "frozen since migration 082; records that a first delivery ran",
  },
  design_artwork_folds: {
    backup: "excluded",
    reason: "records that the one-time move of old pictures into a theme ran",
  },
  design_layout_folds: {
    backup: "excluded",
    reason: "records that the one-time move of old layouts ran",
  },

  // Each person's own arrangement.
  shared_arrangement_folders: {
    backup: "carried",
    restore: "open",
    reason:
      "a person's own folders in Shared with me; readable in the backup, sharing itself is not restored",
  },
  shared_placements: {
    backup: "carried",
    restore: "open",
    reason:
      "where a person put shared items; readable in the backup, sharing itself is not restored",
  },
  subject_profiles: {
    backup: "excluded",
    reason:
      "a person's chosen name and portrait; without it every page shows the sign-in name (lead decision 2026-12-17)",
  },

  // History details of a revision or copy.
  copy_origins: {
    backup: "carried",
    restore: "restored",
  },
  revision_conversions: {
    backup: "carried",
    restore: "restored",
    omits: { "the time of the version it names": ["saved_at"] },
  },
  chart_conversions: {
    backup: "carried",
    restore: "restored",
  },
  part_change_notices: {
    backup: "excluded",
    reason:
      "a part change waiting a moment for its inbox entries (DG-150); the inbox entries themselves are not in the backup either",
  },
  whiteboard_merges: {
    backup: "excluded",
    reason:
      "the record of a whiteboard merged into another (DG-543); a restore brings back the merged board, and an old link to the retired original then answers not-found",
  },
  revision_override_bases: {
    backup: "carried",
    restore: "restored",
  },
  revision_dependencies: {
    backup: "carried",
    restore: "restored",
  },
  revision_digests: {
    backup: "derived",
    reason: "a change digest, worked out from two revisions",
  },
  revision_summary_edits: {
    backup: "excluded",
    reason:
      "a reworded summary of a saved version; saved versions are not in the backup",
  },
  template_migration_diagnostics: {
    backup: "derived",
    reason: "what a template change did to each story; checked again on demand",
  },
  revision_catalog_manifests: {
    backup: "carried",
    restore: "restored",
    omits: {
      "the format of the record; the server writes one format only": [
        "version",
      ],
    },
  },
  revision_catalog_snapshots: {
    backup: "carried",
    restore: "restored",
    omits: {
      "the same part as canonical_metadata, parsed": ["catalog_entry"],
    },
  },
  revision_catalog_sources: {
    backup: "carried",
    restore: "restored",
  },
  catalog_registrations: {
    backup: "derived",
    reason:
      "which catalog document holds a place; set when an entry enters the Catalog",
  },
  document_manifest_seals: {
    backup: "derived",
    reason: "marks a finished write; every restored write sets its own",
  },
  revision_manifest_seals: {
    backup: "derived",
    reason: "marks a finished write; every restored write sets its own",
  },
  publication_manifest_seals: {
    backup: "derived",
    reason: "marks a finished write; every restored write sets its own",
  },
  proposal_manifest_seals: {
    backup: "derived",
    reason: "marks a finished write; every restored write sets its own",
  },

  // Indexes and counters the server rebuilds.
  reference_edges: {
    backup: "derived",
    reason: "the index of references, rebuilt as content is restored",
  },
  catalog_reference_edges: {
    backup: "derived",
    reason: "the index of catalog references, rebuilt as content is restored",
  },
  document_search_text: {
    backup: "derived",
    reason: "the search index, rebuilt from the restored text",
  },
  document_search_parts: {
    backup: "derived",
    reason: "the search index, rebuilt from the restored text",
  },
  search_lexicon: {
    backup: "derived",
    reason: "the words of the search index, rebuilt with it",
  },
  search_index_state: {
    backup: "derived",
    reason: "the state of the search index, rebuilt with it",
  },
  stats_asset_daily: {
    backup: "derived",
    reason: "daily statistics, counted again from activity",
  },
  stats_user_daily: {
    backup: "derived",
    reason: "daily statistics, counted again from activity",
  },
  stats_platform_daily: {
    backup: "derived",
    reason: "daily statistics, counted again from activity",
  },
  stats_rollup_days: {
    backup: "derived",
    reason: "which days were counted",
  },
  hosted_catalog_versions: {
    backup: "derived",
    reason: "a counter of catalog changes; it moves on with every write",
  },

  // Access and sharing (owner decision 2026-11-24: not in the backup).
  folder_owners: {
    backup: "excluded",
    reason:
      "who owns a folder; access stays out of the backup (owner decision 2026-11-24)",
  },
  folder_grants: {
    backup: "excluded",
    reason:
      "who may open a folder; access stays out of the backup (owner decision 2026-11-24)",
  },
  asset_grants: {
    backup: "excluded",
    reason:
      "who a document is shared with; access stays out of the backup (owner decision 2026-11-24)",
  },
  asset_access: {
    backup: "excluded",
    reason:
      "a document's own sharing setting; access stays out of the backup (owner decision 2026-11-24)",
  },
  administrator_grants: {
    backup: "excluded",
    reason:
      "who administers Atlas; access stays out of the backup (owner decision 2026-11-24)",
  },
  access_marks: {
    backup: "excluded",
    reason: "marks an access change so open pages reload",
  },
  policy_state: {
    backup: "excluded",
    reason: "a counter of access changes; the running server has its own",
  },

  // Sign-in, keys and invitations.
  sessions: { backup: "excluded", reason: "sign-ins; people sign in again" },
  login_attempts: {
    backup: "excluded",
    reason: "sign-ins in progress, minutes long",
  },
  api_keys: {
    backup: "excluded",
    reason: "credentials never go into the backup; people create new keys",
  },
  held_directory_tokens: {
    backup: "excluded",
    reason: "credentials never go into the backup",
  },
  provisioning_tokens: {
    backup: "excluded",
    reason:
      "credentials never go into the backup; an administrator creates new tokens",
  },
  subject_directory_blocks: {
    backup: "excluded",
    reason:
      "access state set by the identity provider; its SCIM client sets it again",
  },
  subject_invitations: {
    backup: "excluded",
    reason: "invitations to sign in; an administrator invites again",
  },
  email_invitations: {
    backup: "excluded",
    reason: "invitations to sign in; an administrator invites again",
  },
  setup_state: {
    backup: "excluded",
    reason: "the first-run setup of one server, with its token",
  },
  deployment_settings: {
    backup: "excluded",
    reason:
      "settings of one server, some sealed with a key only that server holds",
  },

  // A person's own state.
  notification_entries: {
    backup: "excluded",
    reason: "a person's inbox; it only points at content",
  },
  notification_settings: {
    backup: "excluded",
    reason: "which notices a person wants; they choose again",
  },
  reader_marks: {
    backup: "excluded",
    reason: "what a person has read; the next visit counts as the first",
  },
  asset_views: {
    backup: "excluded",
    reason: "who opened what, per person",
  },
  asset_watches: {
    backup: "excluded",
    reason: "who follows a document; they follow it again",
  },
  project_applications: {
    backup: "excluded",
    reason: "people's activity around a project, not its content",
  },
  project_follows: {
    backup: "excluded",
    reason: "people's activity around a project, not its content",
  },
  home_visits: {
    backup: "excluded",
    reason: "when a person last opened Home",
  },
  home_pins: {
    backup: "excluded",
    reason: "a person's pins on Home; they only point at content",
  },
  how_to_build_visits: {
    backup: "excluded",
    reason: "whether a person has seen the guide",
  },
  home_setup_hidden: {
    backup: "excluded",
    reason: "that a person hid Home's setup list, not content",
  },

  // Notices and feedback.
  home_featured: {
    backup: "excluded",
    reason: "what Home shows; an administrator chooses again",
  },
  design_samples: {
    backup: "excluded",
    reason: "the documents a design is tried out on; its owner chooses again",
  },
  home_announcements: {
    backup: "excluded",
    reason: "administrators' notices on Home, not content",
  },
  home_announcement_dismissals: {
    backup: "excluded",
    reason: "who closed a notice",
  },
  announcements: {
    backup: "excluded",
    reason: "emails already sent; the sender's mailbox keeps them",
  },
  announcement_batches: {
    backup: "excluded",
    reason: "the sending of an email, already done",
  },
  announcement_tests: {
    backup: "excluded",
    reason: "test emails to administrators",
  },
  release_announcements: {
    backup: "excluded",
    reason: "records that a release was announced",
  },
  feedback: {
    backup: "excluded",
    reason: "feedback is filed as issues outside Atlas",
  },
  feedback_screenshots: {
    backup: "excluded",
    reason: "pictures of people's screens",
  },
  feedback_settings: {
    backup: "excluded",
    reason: "holds a token only this server can open",
  },
  // DG-610: the workspace's brand settings (migration 170).
  brand_settings: {
    backup: "excluded",
    reason:
      "two workspace switches an administrator sets (DG-610); a restored workspace starts with both off, the safe default, until an administrator sets them again",
  },

  // Work in progress, hours or days long.
  editing_locks: { backup: "excluded", reason: "who is editing right now" },
  asset_presence: {
    backup: "excluded",
    reason: "who has a document open right now",
  },
  asset_uploads: {
    backup: "excluded",
    reason: "uploads not used yet; they expire after 24 hours",
  },
  move_previews: {
    backup: "excluded",
    reason: "previews of a move; they expire after 5 minutes",
  },
  design_transfers: {
    backup: "excluded",
    reason: "links to send or fetch a theme's files; they last 15 minutes",
  },
  design_transfer_files: {
    backup: "excluded",
    reason: "the files such a link names; the pictures themselves are carried",
  },
  file_import_jobs: {
    backup: "excluded",
    reason: "the progress of a file import; the imported document is carried",
  },
  table_imports: {
    backup: "excluded",
    reason: "an Excel or CSV file on its way in, half an hour long",
  },
  table_import_parts: {
    backup: "excluded",
    reason: "the parts of such a file; its person still has it",
  },
  table_import_links: {
    backup: "excluded",
    reason: "links to send such a file's parts; they last 15 minutes",
  },
  exports: {
    backup: "excluded",
    reason: "downloads a person made; they export again",
  },
  export_parts: {
    backup: "excluded",
    reason: "downloads a person made; they export again",
  },
  export_part_seals: {
    backup: "excluded",
    reason: "downloads a person made; they export again",
  },
  idempotency_results: {
    backup: "excluded",
    reason: "guards against a repeated request, hours long",
  },
  email_request_keys: {
    backup: "excluded",
    reason: "guards against a repeated request, 24 hours long",
  },

  // Operation of one server.
  audit: {
    backup: "excluded",
    reason:
      "the audit record stays in the database and its point-in-time backups; it names people's actions",
  },
  event_clock: {
    backup: "excluded",
    reason: "a counter for live updates; the running server has its own",
  },
  event_outbox: {
    backup: "excluded",
    reason: "live updates on their way to open pages",
  },
  scheduled_job_days: {
    backup: "excluded",
    reason: "records that a daily job ran",
  },
  starter_content: {
    backup: "excluded",
    reason: "records that the starter content was delivered",
  },
  starter_deliveries: {
    backup: "excluded",
    reason: "records that the starter content was delivered",
  },
  tag_adoption_state: {
    backup: "excluded",
    reason: "records that a one-time change ran",
  },
  trash_purges: {
    backup: "excluded",
    reason: "receipts of permanent deletions from the Trash",
  },
  backup_runs: {
    backup: "excluded",
    reason: "the backup's own record of each run",
  },
  schema_migrations: {
    backup: "excluded",
    reason:
      "the backup reads it to refuse a schema it does not know; every server has its own",
  },
});

/** The tables of schema `auth`, the sign-in engine's. */
export const AUTH_TABLE_COVERAGE = Object.freeze(
  Object.fromEntries(
    [
      "account",
      "atlasAssertedEmail",
      "atlasSsoMember",
      "passkey",
      "scimConnectionBinding",
      "scimGroup",
      "scimGroupMember",
      "scimIdentityTombstone",
      "scimProjectionGrant",
      "scimSubject",
      "scimUser",
      "session",
      "user",
      "verification",
    ].map((table) => [
      table,
      {
        backup: "excluded",
        reason: "sign-in accounts and credentials never go into the backup",
      },
    ]),
  ),
);
