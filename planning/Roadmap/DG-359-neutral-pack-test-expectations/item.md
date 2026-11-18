---
type: "Roadmap Item"
title: "Neutral-pack test expectations"
description: "The database suites and the hosted browser walk pass on a fresh clone under the neutral organization pack, reading every pack-specific expectation (seed versions, colours, catalog vendor entries, story decks, project tags) from the active pack instead of hard-coding the previous one."
tags: ["roadmap", "DG-359"]
timestamp: "2026-11-18T23:30:00Z"
status: "active"
mcp: "n/a: test expectations plus display-only fixes (Create dialog, reference picker, Story panel tabs, a story opened at a diagram scene); adds or changes no hosted capability or route"
---

# Neutral-pack test expectations

## Goal

The database suites and the hosted browser walk pass on a fresh clone under the neutral organization pack, reading every pack-specific expectation (seed versions, colours, catalog vendor entries, story decks, project tags) from the active pack instead of hard-coding the previous one.

## Why it matters

The open repository cannot prove itself before it goes public: on the first clean-clone proof (2026-11-14) 24 database suites and 39 of 192 walk steps failed, many because tests expect another organization's content.

## Milestones

- [x] Starter-content and design-seed database suites read the shipped story design version and project tags from the active pack and pass under the neutral pack
- [ ] Walk steps that check the illustration palette, the pack vendor's catalog entry, the project logo, story surfaces, story decks and design counts take their expectations from the active pack and pass
- [x] A fresh baseline run separates the remaining database suite failures that already occur on the source repository from any caused by the neutral cut, and each is fixed or recorded with evidence

## Linked research

No linked research yet.

## Starting evidence (2026-11-14, clean clone of the first push)

- Database suites, all 24 run: 24 failed. The same run on the source repository's main failed 22 identically; `managed-starter-content` (16 tests) and `managed-design-seed` fail only here. They expect story design `version: 1.2.0` (the neutral pack ships `1.0.0`) and the project tag `presales`.
- Hosted walk, all 192 steps: 39 failed (4615 of 4661 checks passed). Clearly pack-bound: `starterWalk` (project logo), `productBindingWalk`, `productFromCatalogWalk`, `elementEditProductIdentityWalk` and `customerStoryWalk` (no catalog entry of the pack vendor), `illustrationAuthoringWalk`, `illustrationAssetWalk`, `solidIllustrationWalk`, `illustrationKindWalk` and `themedDiagramWalk` (accent `#009845` expected), `presentPointerWalk` (layout quote has no surface accent), `storyManifestWalk` and `storyEditorWalk` (pilot deck), `designReviewWalk`, `designAreaWalk` and `designPickerWalk` (design counts). The rest (`explorerWalk`, `reviewWalk`, `detailLevelWalk`, `documentWalk`, `documentTemplateWalk`, `documentExportWalk`, `imageAssetWalk`, `pictureClickWalk`, `toolbarsWalk`, `craftProofWalk`, `referencePickerInsertWalk`, `iconBrowserWalk`, `catalogUploadWalk`, `createDialogWalk`, `notificationsWalk`, `documentCommentsWalk`, `atlasLinksWalk`, `workspaceCompositionWalk`, `profileRowsAndProjectLinksWalk`, `publicEditWalk`, `storyNavigationWalk`, `storyStudioWireWalk`, `enterpriseUxWalk`) need a source baseline: the last full source walk (2026-11-06, 165 steps) is too old to compare.

## Progress (2026-11-15)

Milestone 1 is met: `managed-starter-content` and `managed-design-seed` pass under the neutral pack (`pnpm gate --db`). The tests read the shipped story design version, the project tags, the project logo (`decorations.logo.light`) and the first-release starters from the active pack; the upgrade cases replay the release after the shipped one.

Walk steps that now pass under the neutral pack, each run alone with `pnpm gate --walk -- --only`: `starterWalk`, `explorerWalk`, `reviewWalk`, `detailLevelWalk`, `documentWalk`, `illustrationAuthoringWalk`, `illustrationAssetWalk`, `solidIllustrationWalk`, `illustrationKindWalk`, `productBindingWalk`, `elementEditProductIdentityWalk`, `profileRowsAndProjectLinksWalk`, `catalogUploadWalk`, `storyManifestWalk`, `storyEditorWalk`, `presentPointerWalk`, `atlasLinksWalk`, `publicEditWalk`, `designReviewWalk`, `designAreaWalk`, `documentExportWalk`, `documentCommentsWalk`, `enterpriseUxWalk`. What changed for them:

- The walk reads the pack's illustration palette (light from `theme/themes.css`, dark from `theme/content-theme.json`), slide accent and inverse ink, starter files layered with the pack's, and the project logo setting.
- Product and catalog steps take entries from the base AWS catalog (and switch to Azure) when the pack names no vendor.
- The neutral pack gained a pilot deck fixture (`checks/fixtures/presentations/pilot-ai-analysis.md`, checked by `checks/presentation-fixtures.test.mjs`), a diagram template (`workspace/templates/web-application.yaml`), and the accent surface on its quote layout.
- `detailLevelWalk` reads its own fixture (`tests/fixtures/story-player/detail-level-gateway.yaml`).
- Stale checks updated: Create writes the chosen document design (DG-329); a publication names proposer and approver on their own lines with avatars; "Open docs" only for an entry with docs; the DG-318 earlier-address checks run only when the pack names an earlier address (logged as skipped otherwise).

`documentExportWalk`, `documentCommentsWalk`, `enterpriseUxWalk` and `designAreaWalk` failed in the full walk but pass alone: they depend on what earlier steps leave behind. The next full walk shows whether that stays.

## Still open

- `toolbarsWalk` and `craftProofWalk` fail on contrast in the light theme: the selection outline (`--primary`, the lime, 1.3:1 on white) and the text field edge (`--input`). Owner decision 2026-11-15: keep the neutral look identical to the design system's reference theme, which accepts this; the two checks stay as they are and keep failing.
- Failing on the source repository's main too (baseline 2026-11-14, each step run alone, same reasons): `documentTemplateWalk`, `imageAssetWalk`, `pictureClickWalk`, `customerStoryWalk`, `themedDiagramWalk` (reads a fixture DG-351 moved into the pack; with that fixed, a story opened at a diagram scene also stayed on "Opening the story...", fixed 2026-11-18 below), `referencePickerInsertWalk`, `iconBrowserWalk`, `createDialogWalk`, `notificationsWalk`, `workspaceCompositionWalk`, `storyNavigationWalk`, `storyStudioWireWalk`, `designPickerWalk`.
- Database suites failing on the source repository's main too (22, same tests): left for the source repository.

## Fixed: a click on a picker row's detail text (2026-11-15)

`productFromCatalogWalk` failed because a mouse click on the searched catalog entry did nothing. The tree's accessory slot stops clicks (it is made for buttons, `@elabs-ai/components-ui` `TreeNode.accessory`), and the reference picker puts each row's plain detail text there (the entry path, `aws/ai/apache-mxnet-on-aws`), which with a long path covered the middle of the row where a click lands. Evidence from probes: the click reached the row, the row's own handler and the Enter key selected it, and `pickRow` was never called for the mouse click. Fix: the detail text is marked `data-row-detail`, and `src/index.css` lets clicks through an accessory slot that holds that text alone; slots with an owner's avatar stay interactive. The step fails with the fix reverted and passes with it; `productBindingWalk`, `elementEditProductIdentityWalk` and `profileRowsAndProjectLinksWalk` pass too. The same click was lost for real users clicking the grey path text on any pack.

## Owner decision 2026-11-15: the move gate

The source repository may move onto this repository once this repository fails nothing the source does not: every check still failing here fails the same way on the source's main (13 walk steps, 22 database suites), and the two light-theme contrast checks are accepted (owner decision 2026-11-15, above). The shared failures are fixed once, here, after the move, as the next work item. A full green run is no longer the condition for the move.

Shared failures, by likely cause (from the first error of each; not yet investigated further):

- Test harness, not product: `virtual:atlas-pack` cannot load under Node (`managed-areas`); a pack log line on stderr breaks JSON parsing (`managed-db-roles`); the schema-10 runtime copy misses a module (`managed-backup`); `documents_kind_check` expectations of older schemas (`managed-presentation-kinds-migration`, `managed-products-migration`, `managed-projects-migration`); `themedDiagramWalk` reads a fixture path DG-351 moved.
- Likely stale walk checks after UI changes: `customerStoryWalk` (kind radio), `designPickerWalk`, `documentTemplateWalk` (card count), `notificationsWalk` (text found twice), `referencePickerInsertWalk` (dialog description), `createDialogWalk` (kind column scrolls), `workspaceCompositionWalk`.
- Possibly real product behaviour, to check first: `pictureClickWalk` (gallery arrows not drawn), `iconBrowserWalk` (icons filter cannot be clicked), `imageAssetWalk` (an expected request never answers), `storyNavigationWalk` (opens another stop), `storyStudioWireWalk` (phone layout picker and document workspace not reached).
- Unknown until run alone: `store-unavailable` or `identity-unavailable` in seven suites, and assertion differences in `managed-auth-routes`, `managed-catalog-conversion-race`, `managed-components`, `managed-copy-routes`, `managed-document-owner`, `managed-history-routes`, `managed-template-versions-migration`, `managed-workflow-read-models`.

## Progress (2026-11-18): database test harness

Twelve of the 22 shared database suites pass again, each run alone (`node scripts/test-managed-db.mjs --suite <name>`). None of them was a product fault in a built image:

- `managed-db-roles` (11/11): the roles job imported the schema version through `postgres.mjs`, whose imports load the organization pack, and in a checkout without the built engine the pack loader printed its plain choice line on stderr, breaking the job's one-JSON-line output. The job now imports `schema-version.mjs` alone. The ops image ships the built engine, which never prints that line.
- `managed-presentation-kinds-migration` (4/4), `managed-projects-migration` (10/10), `managed-products-migration` (13/13): migration 080 (DG-320) added `theme` and `document-design` to three stored-kind checks; the suites' lists of kinds added later now name both, for those three checks only.
- `managed-backup` (2/2) and `managed-review-publication` (20/20): their copies of an older runtime rewrote a hand list of `postgres.mjs` imports that had gone stale; they now rewrite every relative import.
- `managed-areas` (14/14): the suite loads hosted editor modules that read `virtual:atlas-pack`; its loader now passes the pack plugin, as other suites do.
- `managed-reference-edges` (14/14), `managed-document-media-migration` (7/7), `managed-documents-sections-migration` (8/8), `managed-folder-publications-migration` (6/6), `managed-story-kinds-migration` (7/7), and `managed-review-publication`: fixtures built at an older schema call today's services, which now read `subjects.marker_color` (migration 040) and write `access_marks` (migration 087). The fixtures add those parts from the migrations' own statements and drop them right before the real migration runs, like the existing tag and design helpers.
- `hosted-catalog-store` (2 pass, 4 skipped as before: the neutral pack has no curated collection): caused by the neutral cut. Migration 093 (DG-354) renamed the official-icon receipts; the older-schema fixtures now write the earlier names. The schema-15 fixture sits in a test the neutral pack skips, so it is proven by reading only.

`managed-auth-routes` passes here (7/7) without a change; it failed in the fork's run of 2026-11-18 only.

The last eight shared suites pass again, each run alone (2026-11-18, evening). All eight were stale tests or harness faults that the source repository shares; no product code changed:

- `managed-identity` (8/8): the suite never migrated its database and passed only after `managed-store` had; it now migrates itself. Then the revocation subtest failed `identity-unavailable`: each identity harness freezes its clock before generating its keys, so the second slot's clock ran ahead, its stored evidence was dated after the first slot's clock, and DG-339's stored-evidence rule refused it. The test puts both slots on one clock, as its times already assumed. The two later subtests failed only because the revocation subtest skipped its cleanup.
- `managed-catalog-conversion-race` (5/5): conversion runs vendors first, then parts by vendor name, so the create test's conversion through Snowflake had already converted SAP, which the save test expected unconverted. The two tests swap vendors; Snowflake's parts file converts last.
- `managed-components` (14/14): the suggestion score is 100 for a title equal to the catalog label plus 30 for the same icon; the component title never equalled the label "Amazon SageMaker AI", so 30 was right. The test checks 30, then 130 for a component titled with the label.
- `managed-template-versions-migration` (1/1): migration 083 (DG-326) adds a fifth check (`outcome`) to the template diagnostics table.
- `managed-history-routes` (10/10): DG-338 made the revision snapshot a conditional read with an ETag. The test checks the tag, the 304 with no body, and that every refused reader sending the author's tag still gets the same 404; `docs/managed-server.md` said "no ETag" and is corrected.
- `managed-copy-routes` (10/10): over the real content services the copy adapter also carries DG-326's design-draft command; the suite expected the copy command alone and stopped before its subtests.
- `managed-document-owner` (8/8): an owner change now tells the new owner (DG-276), which writes an inbox notice and one `inbox.changed` event addressed to that person only (DG-339). The counts and per-person event lists include it; the former owner, the outsider and the reader still hear nothing, now and on replay.
- `managed-workflow-read-models` (22/22): DG-337 moved the document size check into the fetching statement, so the probe waiting for a separate size statement never fired. The probe now grows the title past the limit first and checks one fetch row with only its size filled in and `read-budget-exceeded`; breaking the statement's size filter fails it.

Found on the way, recorded only: two server replicas whose clocks differ would refuse a session for as long as the difference right after a sign-in on the faster one (the `checkedAt > now` guard in `server/managed/identity.mjs`). Today's single container has one clock; a skew allowance belongs before any multi-replica deployment.

Prerequisite found on the way, not yet addressed: several suites (among them `managed-areas` and those using the default content compatibility) need the gitignored `.managed/content-engine.mjs`, which `scripts/test-managed-db.mjs` neither builds nor names; a fresh clone fails them until `pnpm build:managed` has run. Old-schema fixtures now need four shims (tags, design defaults, subject shape, access marks); each new runtime read of a newer column can break them the same way.

## Progress (2026-11-18): walk checks and product fixes

Owner decision 2026-11-18: the Story panel's four tabs fit on one row again in the default look; the walk's check stays as it is.

Product fixes, each with a test that fails without it or a walk step that fails with it reverted:

- The reference picker's kind switch (eight kinds) wraps inside its column; its last segments sat under the preview pane, which took their clicks (`iconBrowserWalk`, `referencePickerInsertWalk`).
- The Create dialog fits every diagram kind at 1456x821 (Name and "What are you making" share a row once the column is 32rem wide), and the first click on a kind after Name loses focus is no longer lost (`createDialogWalk`, `imageAssetWalk`, `customerStoryWalk`).
- The Story panel's tab triggers are narrower, so the four tabs fit on one row (5.4 px to spare).
- A story opened at a diagram scene shows the scene: the story page decided whether to show its document from the shared diagram store, which the scene loads into, and now decides from its own Markdown text (`themedDiagramWalk`, `storyStudioWireWalk`; jsdom test `scripts/tests/story-scene-page.test.mjs`).

Walk checks brought up to today's UI and the active pack: `customerStoryWalk`, `designPickerWalk`, `documentTemplateWalk`, `pictureClickWalk` (lightbox arrows by their figure labels), `imageAssetWalk` (promote rows, image Edit), `workspaceCompositionWalk` (tabs the tab list owns), `storyStudioWireWalk` (opens on the Storyline, closed More menu; the access-failure check now refuses only the studio's own manifest read, made once the map mounts, because the Storyline reads the same URL first), `themedDiagramWalk` and two other browser scripts (fixture path moved by DG-351).

Test-order faults fixed in the walk:

- `notificationsWalk` waits for the one-time catalog conversion before its live mention. Each conversion publication moves every reader's event-time fence (DG-339), and one landing before the mention's `inbox.changed` reaches the bell drops it, so the bell waited for its 60 s fallback read. Whether a person's own inbox events should skip that fence is an open owner question.
- Every step that saves and restores the theme preference also saves and restores the applied theme (`<prefix>-theme`), which `readStored()` falls back to; `storyStudioMapWalk` sets Light itself before its outline-fill check (found by the fork, 2026-11-18).

`storyNavigationWalk` passes without a change once the scene fix is in; its earlier 409 ("starter content was not complete within 5 minutes") did not recur. Branch `wp/DG-359-story-nav` keeps an unmerged change to the starter catalog conversion in case it does.

A worktree without installed packages builds and walks without error but generates none of the classes used only inside the brand packages (`src/index.css` scans `../node_modules/@elabs-ai/*/dist`); walks there fail on layout that is fine for users. Run `pnpm install --frozen-lockfile` in every new worktree.

Carry-overs, not blocking:

- The story page's live follower (`src/managed/document-view.tsx`, `apply`) and `markdownBinding.get` (`src/state/use-managed-editing.ts`) still check the diagram store's path, so while a diagram scene holds it a story drops live updates; share one story-route test.
- The Create dialog near a 32rem column and the Story panel tabs' 5.4 px spare under other fonts are untested.
- `workspaceCompositionWalk` presses the Comments toggle twice 400 ms apart, a timing weakness.
- `wearTheme` lives beside `storyStudioWireWalk` but now serves other steps; move it beside `preferTheme`. Theme restores at step ends are skipped when a step throws.
