/**
 * What the nightly backup carries and what the operator restore puts back
 * (DG-572): one entry for every asset kind and for every database table, so
 * nothing new is left out of a recovery without a written decision. Pure
 * data: no I/O and no imports.
 *
 * `scripts/tests/backup-coverage.test.mjs` fails when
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
  "catalog-entry": {
    restore: "open",
    reason: "needs its catalog descriptor, which the manifest carries",
  },
  doc: { restore: "restored" },
  image: {
    restore: "open",
    reason: "its text only names a picture; the picture must come with it",
  },
  story: { restore: "open", reason: "DG-572" },
  "story-template": { restore: "open", reason: "DG-572" },
  theme: { restore: "open", reason: "DG-572, with the pictures it names" },
  "document-design": { restore: "open", reason: "DG-572" },
  "design-package": {
    restore: "open",
    reason: "DG-572, with the designs it names and the versions it froze",
  },
  project: {
    restore: "open",
    reason: "one project file per folder, checked against the folder",
  },
  product: {
    restore: "open",
    reason: "one product file per folder, checked against the folder",
  },
  whiteboard: { restore: "open", reason: "DG-572, with the pictures it names" },
  chart: {
    restore: "open",
    reason: "belongs to a document, story or whiteboard and follows its access",
  },
});

/** The kinds the operator restore writes back. */
export const RESTORABLE_KINDS = Object.freeze(
  Object.entries(KIND_COVERAGE)
    .filter(([, entry]) => entry.restore === "restored")
    .map(([kind]) => kind),
);

const WHEN = "when the row was written; the restore writes its own time",
  WHO = "who wrote the row; the restore's audit rows name the operator",
  LOCKING = "a counter or transaction mark the running server sets itself",
  REVIEW = "part of the review history the backup does not carry yet (DG-572)";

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
      [WHEN]: ["created_at", "updated_at"],
      "Trash state; the backup holds live documents only": [
        "deleted_with_folder_id",
      ],
      [REVIEW]: ["published_as"],
    },
  },
  revisions: {
    backup: "carried",
    restore: "restored",
    omits: {
      "earlier saved versions that were never published or proposed stay out: the backup is a second readable copy of the current content, and PostgreSQL recovery brings back the full history (owner decision 2026-10-05)":
        [
          "restored_from_revision_id",
          "created_at",
          "summary",
          "revision_kind",
          "review_target_id",
          "review_base_publication_id",
        ],
      "worked out again from the text when it is restored": [
        "schema_version",
        "renderer_version",
        "valid",
        "diagnostics",
        "whiteboard_ids",
        "whiteboard_placements",
      ],
      [LOCKING]: ["creation_xid"],
    },
  },
  catalog_source_descriptors: {
    backup: "carried",
    restore: "open",
    reason: "comes back with the catalog entry kind (DG-572)",
  },
  document_blocks: {
    backup: "carried",
    restore: "open",
    reason: "the charts and tables a document's text names (DG-572)",
    omits: {
      [LOCKING]: ["version"],
      [WHO]: ["created_by", "deleted_by"],
      [WHEN]: ["created_at"],
    },
  },
  document_block_revisions: {
    backup: "carried",
    restore: "open",
    reason: "the text of each block (DG-572)",
    omits: { [WHO]: ["actor_id"], [WHEN]: ["created_at"] },
  },
  revision_block_pins: {
    backup: "carried",
    restore: "open",
    reason: "which version of each block a document shows (DG-572)",
  },
  revision_assets: {
    backup: "carried",
    restore: "open",
    reason: "which pictures a document uses (DG-572)",
  },
  asset_objects: {
    backup: "carried",
    restore: "open",
    reason: "the record of each picture (DG-572)",
    omits: {
      "the result of the upload check, which every stored picture passed": [
        "status",
      ],
      [WHEN]: ["created_at"],
    },
  },
  asset_bytes: {
    backup: "carried",
    restore: "open",
    reason: "the bytes of each picture (DG-572)",
  },
  document_tags: {
    backup: "carried",
    restore: "open",
    reason: "a document's tags (DG-572)",
    omits: { [WHEN]: ["created_at"] },
  },
  folder_tags: {
    backup: "carried",
    restore: "open",
    reason: "a folder's tags (DG-572)",
    omits: { [WHEN]: ["created_at"] },
  },
  document_folders: {
    backup: "open",
    reason: "the folders of a document's Media (DG-572)",
  },
  document_media_items: {
    backup: "open",
    reason: "the pictures in a document's Media, used or not (DG-572)",
  },
  document_import_sources: {
    backup: "open",
    reason: "the file a document was imported from (DG-572)",
  },

  // Comments.
  comment_threads: {
    backup: "carried",
    restore: "open",
    reason: "comes back with comments (DG-572)",
  },
  comment_entries: {
    backup: "carried",
    restore: "open",
    reason: "comes back with comments (DG-572)",
  },
  comment_participants: {
    backup: "carried",
    restore: "open",
    reason: "comes back with comments (DG-572)",
  },
  comment_pictures: {
    backup: "carried",
    restore: "open",
    reason: "comes back with comments (DG-572)",
  },

  // Review: publications, proposals and folder requests.
  publications: {
    backup: "carried",
    restore: "open",
    reason:
      "the current publication only; earlier ones are not carried yet (DG-572)",
    omits: {
      "the rendered copy; it is rendered again from the published text": [
        "artifact_asset_id",
      ],
      [LOCKING]: ["creation_xid"],
    },
  },
  publication_dependencies: {
    backup: "carried",
    restore: "open",
    reason: "the exact versions a publication used (DG-572)",
  },
  publication_display_metadata: {
    backup: "carried",
    restore: "open",
    reason: "the title a publication was recorded with (DG-572)",
    omits: { [REVIEW]: ["source_reviewed_proposal_id"] },
  },
  proposals: {
    backup: "carried",
    restore: "open",
    reason: "open proposals only; closed ones are not carried yet (DG-572)",
    omits: {
      [LOCKING]: ["version", "creation_xid"],
      [REVIEW]: [
        "decision_actor_id",
        "comment",
        "created_document_id",
        "created_revision_id",
        "publication_document_id",
        "publication_revision_document_id",
        "publication_revision_id",
        "approved_revision_id",
      ],
    },
  },
  proposal_display_metadata: {
    backup: "carried",
    restore: "open",
    reason: "the title and summary of a proposal (DG-572)",
  },
  folder_publications: {
    backup: "carried",
    restore: "open",
    reason: "open requests only; decided ones are not carried yet (DG-572)",
    omits: {
      [LOCKING]: ["version", "creation_xid"],
      [REVIEW]: [
        "decision_actor_id",
        "decision_at",
        "decision_comment",
        "published_count",
        "stopped_actor_id",
        "stopped_at",
      ],
      "a reader list; sharing is not part of the content backup": [
        "reader_ids",
      ],
      "the progress of a publishing run": [
        "folders_done",
        "batch_count",
        "failure_code",
        "failure_position",
        "failure_at",
      ],
    },
  },
  folder_publication_folders: {
    backup: "carried",
    restore: "open",
    reason: "the folders of a folder request (DG-572)",
  },
  folder_publication_items: {
    backup: "carried",
    restore: "open",
    reason: "the documents of a folder request (DG-572)",
  },
  story_publication_templates: {
    backup: "open",
    reason: "the template version a published story used (DG-572)",
  },
  content_theme_publications: {
    backup: "open",
    reason: "the theme version published content used (DG-572)",
  },
  document_publication_designs: {
    backup: "open",
    reason: "the design version a published document used (DG-572)",
  },
  template_review_stories: {
    backup: "open",
    reason: "the stories a template review showed (DG-572)",
  },
  review_approval_receipts: {
    backup: "open",
    reason: "the record of an approval's decision (DG-572)",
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
    backup: "open",
    reason: "the icons an administrator added to the catalog (DG-572)",
  },
  hosted_catalog_history: {
    backup: "open",
    reason: "earlier states of the catalog files (DG-572)",
  },
  design_defaults: {
    backup: "open",
    reason:
      "which theme, template and document design a new asset starts with (DG-572)",
  },
  design_package_memberships: {
    backup: "open",
    reason: "which theme package a design belongs to (DG-572)",
  },
  design_package_members: {
    backup: "open",
    reason: "the design versions each package version froze (DG-572)",
  },
  design_package_draft_members: {
    backup: "open",
    reason: "the design drafts opened inside a package draft (DG-572)",
  },
  design_package_proposal_members: {
    backup: "open",
    reason: "the design versions a package proposal submitted (DG-572)",
  },
  content_package_publications: {
    backup: "open",
    reason: "the package version published content used (DG-572)",
  },
  theme_artwork: {
    backup: "carried",
    restore: "open",
    reason: "the pictures a theme names (DG-572)",
    omits: { [WHO]: ["uploaded_by", "request_id"], [WHEN]: ["created_at"] },
  },
  hosted_design_art: {
    backup: "carried",
    restore: "open",
    reason: "older pictures a theme may name (DG-572)",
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
    restore: "open",
    reason: "older pictures a theme may name (DG-572)",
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
    backup: "excluded",
    reason:
      "a note of what a document was copied from; the copy stands on its own",
  },
  revision_override_bases: {
    backup: "derived",
    reason: "worked out from the text of a document as it is restored",
  },
  revision_dependencies: {
    backup: "derived",
    reason: "worked out from the references in the text as it is restored",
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
    backup: "derived",
    reason: "the catalog parts a text uses, captured as it is restored",
  },
  revision_catalog_snapshots: {
    backup: "derived",
    reason: "the catalog parts a text uses, captured as it is restored",
  },
  revision_catalog_sources: {
    backup: "derived",
    reason: "the catalog parts a text uses, captured as it is restored",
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

  // Notices and feedback.
  home_featured: {
    backup: "excluded",
    reason: "what Home shows; an administrator chooses again",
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
  file_import_jobs: {
    backup: "excluded",
    reason: "the progress of a file import; the imported document is carried",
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
      "atlasSsoMember",
      "passkey",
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
