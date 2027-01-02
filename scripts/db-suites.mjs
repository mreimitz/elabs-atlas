// The DB integration suites in the order a full run takes them. They share one database, so
// the order matters: the store suite migrates it first, and later suites rely on what earlier
// ones left (a migration suite checks the state before its migration).
export const DB_SUITES = [
  "scripts/integration/managed-store.test.mjs",
  "scripts/integration/managed-byte-store.test.mjs",
  "scripts/integration/managed-scheduled-jobs.test.mjs",
  "scripts/integration/managed-identity.test.mjs",
  "scripts/integration/managed-seals.test.mjs",
  "scripts/integration/managed-catalog-store.test.mjs",
  "scripts/integration/hosted-catalog-store.test.mjs",
  "scripts/integration/hosted-catalog-routes.test.mjs",
  "scripts/integration/managed-catalog-conversion-race.test.mjs",
  "scripts/integration/managed-catalog-mixed-pins.test.mjs",
  "scripts/integration/hosted-design-changes.test.mjs",
  "scripts/integration/hosted-design-layout-fold.test.mjs",
  "scripts/integration/managed-catalog-references.test.mjs",
  "scripts/integration/profile.test.mjs",
  "scripts/integration/managed-workflow-read-models.test.mjs",
  "scripts/integration/managed-facts-reads.test.mjs",
  "scripts/integration/managed-folder-workflows.test.mjs",
  "scripts/integration/managed-content-workflows.test.mjs",
  "scripts/integration/managed-content-idempotency.test.mjs",
  "scripts/integration/managed-whiteboard.test.mjs",
  "scripts/integration/managed-whiteboard-placement.test.mjs",
  // DG-541: each its own database (template-versions-fixture).
  "scripts/integration/managed-whiteboard-comments.test.mjs",
  "scripts/integration/managed-whiteboard-used-in.test.mjs",
  // DG-539: its own database (template-versions-fixture).
  "scripts/integration/managed-whiteboard-story.test.mjs",
  // DG-229: comments on a story's slides, scenes and connections; its own database
  // (template-versions-fixture).
  "scripts/integration/managed-story-comments.test.mjs",
  // DG-540: its own database (template-versions-fixture).
  "scripts/integration/managed-whiteboard-embeds.test.mjs",
  // DG-543: its own databases (template-versions-fixture).
  "scripts/integration/managed-whiteboard-merge.test.mjs",
  // DG-567: its own databases (template-versions-fixture).
  "scripts/integration/managed-whiteboard-combine.test.mjs",
  // DG-544: its own database (template-versions-fixture).
  "scripts/integration/managed-mcp-whiteboard-journey.test.mjs",
  "scripts/integration/managed-chart.test.mjs",
  "scripts/integration/managed-chart-formula-conversion.test.mjs",
  "scripts/integration/managed-mcp-assets.test.mjs",
  "scripts/integration/managed-document-kind.test.mjs",
  "scripts/integration/managed-image-asset.test.mjs",
  "scripts/integration/managed-image-promote.test.mjs",
  "scripts/integration/managed-template-import.test.mjs",
  "scripts/integration/managed-template-publication.test.mjs",
  "scripts/integration/managed-template-versions.test.mjs",
  "scripts/integration/managed-template-migration-inbox.test.mjs",
  "scripts/integration/managed-template-proposal-review.test.mjs",
  "scripts/integration/managed-theme-resolution.test.mjs",
  // DG-547 P5: its own database (template-versions-fixture), at the current schema.
  "scripts/integration/managed-design-packages-migration.test.mjs",
  // DG-547 P1 to P4 and the package lock: a database per test, as above.
  "scripts/integration/managed-design-packages.test.mjs",
  // DG-548: packages and story designs started empty or as a copy; a database per test, as above.
  "scripts/integration/managed-design-starts.test.mjs",
  // DG-551: a theme package in and out as one bundle over links; a database per server, as above.
  "scripts/integration/managed-design-bundles.test.mjs",
  // DG-603: the design system reads over HTTP and MCP; its own database (template-versions-fixture).
  "scripts/integration/hosted-design-systems.test.mjs",
  // DG-611: a folder names a design system for everything below it (template-versions-fixture).
  "scripts/integration/hosted-folder-design-systems.test.mjs",
  // DG-573: a hundred releases in a row, the second file those of a theme package.
  "scripts/integration/managed-design-releases.test.mjs",
  "scripts/integration/managed-design-package-releases.test.mjs",
  "scripts/integration/hosted-design-review.test.mjs",
  "scripts/integration/hosted-theme-artwork.test.mjs",
  "scripts/integration/hosted-theme-fonts.test.mjs",
  "scripts/integration/managed-markdown-import.test.mjs",
  "scripts/integration/managed-file-import.test.mjs",
  "scripts/integration/managed-review-publication.test.mjs",
  "scripts/integration/managed-auth-routes.test.mjs",
  "scripts/integration/managed-read-routes.test.mjs",
  "scripts/integration/managed-listing-cost.test.mjs",
  "scripts/integration/managed-navigation-cost.test.mjs",
  "scripts/integration/managed-folder-title-order.test.mjs",
  "scripts/integration/managed-legacy-title.test.mjs",
  "scripts/integration/managed-area-tree-reads.test.mjs",
  "scripts/integration/managed-document-open-cost.test.mjs",
  "scripts/integration/managed-mcp-call-cost.test.mjs",
  "scripts/integration/managed-mcp-call-timeout.test.mjs",
  "scripts/integration/managed-statement-budget.test.mjs",
  "scripts/integration/managed-read-differential.test.mjs",
  "scripts/integration/managed-write-statement-budget.test.mjs",
  "scripts/integration/managed-catalog-all-products.test.mjs",
  "scripts/integration/managed-write-routes.test.mjs",
  "scripts/integration/managed-document-owner.test.mjs",
  "scripts/integration/managed-event-stream.test.mjs",
  "scripts/integration/managed-composed-folders.test.mjs",
  "scripts/integration/managed-folder-delete-search.test.mjs",
  "scripts/integration/managed-history-routes.test.mjs",
  "scripts/integration/managed-deletion-routes.test.mjs",
  "scripts/integration/managed-design-seed.test.mjs",
  "scripts/integration/managed-copy-routes.test.mjs",
  "scripts/integration/managed-personal-areas.test.mjs",
  "scripts/integration/managed-shared-arrangement.test.mjs",
  "scripts/integration/managed-asset-grants.test.mjs",
  "scripts/integration/managed-areas.test.mjs",
  "scripts/integration/managed-proposal-routes.test.mjs",
  "scripts/integration/managed-search.test.mjs",
  "scripts/integration/managed-move-routes.test.mjs",
  "scripts/integration/managed-import.test.mjs",
  "scripts/integration/managed-operator-export.test.mjs",
  "scripts/integration/managed-import-history.test.mjs",
  "scripts/integration/managed-import-linked.test.mjs",
  "scripts/integration/managed-administration.test.mjs",
  "scripts/integration/managed-admin-mounted.test.mjs",
  "scripts/integration/managed-invitations.test.mjs",
  "scripts/integration/managed-api-keys.test.mjs",
  "scripts/integration/managed-illustration-build.test.mjs",
  "scripts/integration/managed-mcp.test.mjs",
  "scripts/integration/managed-mcp-documents.test.mjs",
  "scripts/integration/managed-mcp-document-flatten.test.mjs",
  "scripts/integration/managed-mcp-document-write.test.mjs",
  "scripts/integration/managed-mcp-document-lifecycle.test.mjs",
  "scripts/integration/managed-mcp-comments.test.mjs",
  "scripts/integration/managed-mcp-collaboration.test.mjs",
  "scripts/integration/managed-mcp-history.test.mjs",
  "scripts/integration/managed-mcp-image-create.test.mjs",
  "scripts/integration/managed-mcp-file-import.test.mjs",
  "scripts/integration/managed-mcp-media.test.mjs",
  "scripts/integration/managed-mcp-design-area.test.mjs",
  "scripts/integration/managed-mcp-folder-designs.test.mjs",
  "scripts/integration/managed-mcp-comment-proposal-access.test.mjs",
  "scripts/integration/managed-mcp-request-keys.test.mjs",
  "scripts/integration/managed-mcp-activity-trash.test.mjs",
  "scripts/integration/managed-mcp-remaining-operations.test.mjs",
  "scripts/integration/managed-mcp-tool-groups.test.mjs",
  "scripts/integration/managed-db-roles.test.mjs",
  "scripts/integration/managed-backup.test.mjs",
  "scripts/integration/managed-restore.test.mjs",
  "scripts/integration/managed-restore-privacy.test.mjs",
  "scripts/integration/managed-restore-kinds.test.mjs",
  "scripts/integration/managed-restore-details.test.mjs",
  "scripts/integration/managed-restore-history.test.mjs",
  "scripts/integration/managed-restore-folder-requests.test.mjs",
  "scripts/integration/local-seed.test.mjs",
  "scripts/integration/managed-starter-content.test.mjs",
  "scripts/integration/managed-component-source.test.mjs",
  "scripts/integration/managed-components.test.mjs",
  "scripts/integration/managed-shutdown.test.mjs",
  "scripts/integration/managed-document-references.test.mjs",
  "scripts/integration/managed-document-reference-policy.test.mjs",
  "scripts/integration/managed-document-resolution.test.mjs",
  "scripts/integration/managed-document-includes.test.mjs",
  "scripts/integration/managed-document-assets.test.mjs",
  "scripts/integration/managed-reference-edges.test.mjs",
  "scripts/integration/managed-used-in.test.mjs",
  "scripts/integration/managed-move-lockout.test.mjs",
  "scripts/integration/managed-inbox.test.mjs",
  // DG-150: its own database.
  "scripts/integration/managed-part-change-notices.test.mjs",
  // DG-150 S2: its own database.
  "scripts/integration/managed-change-email.test.mjs",
  "scripts/integration/managed-home-needs-since.test.mjs",
  "scripts/integration/managed-how-to-build-upgrade.test.mjs",
  "scripts/integration/managed-home-pins.test.mjs",
  "scripts/integration/managed-home-published.test.mjs",
  "scripts/integration/managed-home-featured.test.mjs",
  "scripts/integration/managed-home-announcement.test.mjs",
  "scripts/integration/managed-home-setup.test.mjs",
  "scripts/integration/managed-reader-marks.test.mjs",
  "scripts/integration/managed-comments.test.mjs",
  "scripts/integration/managed-document-comments.test.mjs",
  "scripts/integration/managed-comment-suggestions.test.mjs",
  "scripts/integration/managed-asset-views.test.mjs",
  "scripts/integration/managed-recent-work.test.mjs",
  "scripts/integration/managed-changed-since-visit.test.mjs",
  "scripts/integration/managed-revision-digest.test.mjs",
  "scripts/integration/managed-search-index.test.mjs",
  "scripts/integration/managed-search-part-index.test.mjs",
  "scripts/integration/managed-search-ranked.test.mjs",
  "scripts/integration/managed-search-closure.test.mjs",
  "scripts/integration/managed-comment-search.test.mjs",
  "scripts/integration/managed-document-overrides.test.mjs",
  "scripts/integration/managed-override-inbox.test.mjs",
  "scripts/integration/managed-document-exports.test.mjs",
  "scripts/integration/managed-item-times.test.mjs",
  "scripts/integration/managed-document-media-migration.test.mjs",
  "scripts/integration/managed-document-media.test.mjs",
  "scripts/integration/managed-document-media-save.test.mjs",
  "scripts/integration/managed-whiteboard-media.test.mjs",
  "scripts/integration/managed-document-blocks.test.mjs",
  "scripts/integration/managed-document-block-routes.test.mjs",
  "scripts/integration/managed-document-block-publication.test.mjs",
  "scripts/integration/managed-mcp-document-blocks.test.mjs",
  // DG-557: the chart conversion dry run reads every form and writes nothing.
  "scripts/integration/managed-chart-conversion.test.mjs",
  // DG-557: converted charts of private copies, their originals and Public.
  "scripts/integration/managed-chart-conversion-copies.test.mjs",
  "scripts/integration/managed-documents-sections-migration.test.mjs",
  "scripts/integration/managed-folder-publications-migration.test.mjs",
  "scripts/integration/managed-folder-publications.test.mjs",
  "scripts/integration/managed-approved-copy-switch.test.mjs",
  "scripts/integration/managed-held-directory-tokens.test.mjs",
  "scripts/integration/managed-subject-key-migration.test.mjs",
  // DG-531: its own databases, seeded by the schema 101 release from git.
  "scripts/integration/managed-upgrade-rehearsal.test.mjs",
  // DG-457: its own scratch databases, cloned from one at the current schema.
  "scripts/integration/managed-rollback-readiness.test.mjs",
  // DG-397: its own database, migrated from 104 to the current schema.
  "scripts/integration/managed-better-auth.test.mjs",
  // DG-400 S1: its own database at the current schema; SCIM over the engine.
  "scripts/integration/managed-scim.test.mjs",
  "scripts/integration/managed-presentation-kinds-migration.test.mjs",
  "scripts/integration/managed-locks.test.mjs",
  "scripts/integration/managed-comment-notifications.test.mjs",
  "scripts/integration/managed-projects-migration.test.mjs",
  "scripts/integration/managed-projects.test.mjs",
  "scripts/integration/managed-products-migration.test.mjs",
  "scripts/integration/managed-products.test.mjs",
  "scripts/integration/managed-free-personal-migration.test.mjs",
  "scripts/integration/managed-free-personal.test.mjs",
  "scripts/integration/managed-public-assets-migration.test.mjs",
  "scripts/integration/managed-public-assets.test.mjs",
  "scripts/integration/managed-placement.test.mjs",
  "scripts/integration/managed-public-auto-publish.test.mjs",
  "scripts/integration/managed-brand-save.test.mjs",
  "scripts/integration/managed-public-merge.test.mjs",
  "scripts/integration/managed-mcp-public-copy.test.mjs",
  "scripts/integration/managed-publish-together.test.mjs",
  "scripts/integration/managed-owned-charts.test.mjs",
  "scripts/integration/managed-publish-yaml-bound.test.mjs",
  "scripts/integration/managed-catalog-area-migration.test.mjs",
  "scripts/integration/hosted-design-area.test.mjs",
  // DG-625: its own database.
  "scripts/integration/hosted-design-overview.test.mjs",
  "scripts/integration/hosted-design-defaults.test.mjs",
  "scripts/integration/managed-story-kinds-migration.test.mjs",
  "scripts/integration/managed-story-manifest.test.mjs",
  "scripts/integration/managed-story-references.test.mjs",
  "scripts/integration/managed-story-parts.test.mjs",
  "scripts/integration/managed-story-sections.test.mjs",
  "scripts/integration/managed-story-create.test.mjs",
  "scripts/integration/managed-story-follow-up.test.mjs",
  "scripts/integration/managed-story-consumers.test.mjs",
  "scripts/integration/managed-story-readiness.test.mjs",
  "scripts/integration/managed-render-grant.test.mjs",
  "scripts/integration/managed-stats-rollup.test.mjs",
  "scripts/integration/managed-feedback.test.mjs",
  "scripts/integration/managed-announcements.test.mjs",
  "scripts/integration/managed-template-versions-migration.test.mjs",
  "scripts/integration/managed-tags.test.mjs",
  "scripts/integration/managed-neutral-receipts-migration.test.mjs",
  "scripts/integration/managed-job-permission-change.test.mjs",
  "scripts/integration/managed-audit-rollback.test.mjs",
  "scripts/integration/managed-trash-purge.test.mjs",
  // DG-582: its own database; sharing changes under a stream of saves.
  "scripts/integration/managed-sharing-under-load.test.mjs",
  // DG-584: its own database; the guarded row writes of tables.
  "scripts/integration/managed-table-rows.test.mjs",
  // DG-584: its own databases; the nightly row dump and its restore.
  "scripts/integration/managed-table-rows-dump.test.mjs",
  // DG-584: its own database; the rows API over HTTP and its rights.
  "scripts/integration/managed-table-rows-api.test.mjs",
  // DG-588: its own database; tables in requests, copies and Public.
  "scripts/integration/managed-table-publishing.test.mjs",
  // DG-593: its own database; the fixed copies a published document shows.
  "scripts/integration/managed-table-fixed-copies.test.mjs",
  // DG-593: its own database; a published chart and the rows it was sent with.
  "scripts/integration/managed-published-chart-tables.test.mjs",
  // DG-593: its own database; a published chart and a waiting one read from their fixed rows.
  "scripts/integration/managed-chart-copy-reads.test.mjs",
  // DG-594: its own database; a row's changes and restore over HTTP.
  "scripts/integration/managed-table-history.test.mjs",
  // DG-589: its own database; what others change in a table and who is in
  // it, as pages and as the stream, over two server processes' hubs.
  "scripts/integration/managed-table-live.test.mjs",
  // DG-615 (milestones 3 and 4): its own databases; my answers and the
  // administrator's answer erase over HTTP, switched off and on.
  "scripts/integration/managed-table-answers.test.mjs",
  // DG-590: its own database; sending, changing and reading a form's answers.
  "scripts/integration/managed-form-answers.test.mjs",
  // DG-590: its own database; the kind form over HTTP and MCP, and who may read what of it.
  "scripts/integration/managed-forms.test.mjs",
  // DG-594: its own database; the table tool's history and restore over /mcp.
  "scripts/integration/managed-mcp-table-history.test.mjs",
  // DG-584: its own database; the table kind through the document routes.
  "scripts/integration/managed-table.test.mjs",
  // DG-594: its own database; a table in the Trash, its links and restore.
  "scripts/integration/managed-table-trash.test.mjs",
  // DG-593: its own databases; a table that belongs to a chart, and every closed way to make one.
  "scripts/integration/managed-owned-tables-in-charts.test.mjs",
  // DG-594: its own database; the daily prune of a table's changes.
  "scripts/integration/managed-table-changes-prune.test.mjs",
  // DG-583: its own database; formula columns worked out on read, and their rights.
  "scripts/integration/managed-table-formula.test.mjs",
  // DG-583: a temporary table only; the SQL form of formulas against evaluate.mjs.
  "scripts/integration/formula-to-sql-conformance.test.mjs",
  // DG-583: its own database; sorting, filtering and adding up by formula columns.
  "scripts/integration/managed-table-formula-query.test.mjs",
  // DG-586: its own database; links, lookups and rollups between tables, and their rights.
  "scripts/integration/managed-table-links.test.mjs",
  // DG-587: its own database; workbooks, their tables, shared choices and Trash.
  "scripts/integration/managed-workbooks.test.mjs",
  // DG-591: its own database; what a download of a table or a workbook may hold, and its record.
  "scripts/integration/managed-table-downloads.test.mjs",
  // DG-592: its own database; an Excel or CSV file in parts, its plan, its end and its clean-up.
  "scripts/integration/managed-table-imports.test.mjs",
];

/**
 * `suites` (paths) in the full run's order, any not in it after them in the order given. A
 * selection such as the gate's (sorted by file name) would otherwise run a suite after one that
 * already migrated the shared database past what it checks.
 */
export function inRunOrder(suites) {
  const rank = (suite) => {
    const at = DB_SUITES.indexOf(suite);
    return at === -1 ? DB_SUITES.length : at;
  };
  return suites
    .map((suite, given) => ({ suite, given }))
    .sort((a, b) => rank(a.suite) - rank(b.suite) || a.given - b.given)
    .map(({ suite }) => suite);
}
