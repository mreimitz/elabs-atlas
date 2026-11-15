---
type: "Roadmap Item"
title: "Neutral-pack test expectations"
description: "The database suites and the hosted browser walk pass on a fresh clone under the neutral organization pack, reading every pack-specific expectation (seed versions, colours, catalog vendor entries, story decks, project tags) from the active pack instead of hard-coding the previous one."
tags: ["roadmap", "DG-359"]
timestamp: "2026-11-15T03:00:00Z"
status: "active"
mcp: "n/a: test expectations only; adds or changes no hosted capability"
---

# Neutral-pack test expectations

## Goal

The database suites and the hosted browser walk pass on a fresh clone under the neutral organization pack, reading every pack-specific expectation (seed versions, colours, catalog vendor entries, story decks, project tags) from the active pack instead of hard-coding the previous one.

## Why it matters

The open repository cannot prove itself before it goes public: on the first clean-clone proof (2026-11-14) 24 database suites and 39 of 192 walk steps failed, many because tests expect another organization's content.

## Milestones

- [x] Starter-content and design-seed database suites read the shipped story design version and project tags from the active pack and pass under the neutral pack
- [ ] Walk steps that check the illustration palette, the pack vendor's catalog entry, the project logo, story surfaces, story decks and design counts take their expectations from the active pack and pass
- [ ] A fresh baseline run separates the remaining database suite failures that already occur on the source repository from any caused by the neutral cut, and each is fixed or recorded with evidence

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
- Failing on the source repository's main too (baseline 2026-11-14, each step run alone, same reasons): `documentTemplateWalk`, `imageAssetWalk`, `pictureClickWalk`, `customerStoryWalk`, `themedDiagramWalk` (reads a fixture DG-351 moved into the pack), `referencePickerInsertWalk`, `iconBrowserWalk`, `createDialogWalk`, `notificationsWalk`, `workspaceCompositionWalk`, `storyNavigationWalk`, `storyStudioWireWalk`, `designPickerWalk`.
- Database suites failing on the source repository's main too (22, same tests): left for the source repository.

## Fixed: a click on a picker row's detail text (2026-11-15)

`productFromCatalogWalk` failed because a mouse click on the searched catalog entry did nothing. The tree's accessory slot stops clicks (it is made for buttons, `@elabs-ai/components-ui` `TreeNode.accessory`), and the reference picker puts each row's plain detail text there (the entry path, `aws/ai/apache-mxnet-on-aws`), which with a long path covered the middle of the row where a click lands. Evidence from probes: the click reached the row, the row's own handler and the Enter key selected it, and `pickRow` was never called for the mouse click. Fix: the detail text is marked `data-row-detail`, and `src/index.css` lets clicks through an accessory slot that holds that text alone; slots with an owner's avatar stay interactive. The step fails with the fix reverted and passes with it; `productBindingWalk`, `elementEditProductIdentityWalk` and `profileRowsAndProjectLinksWalk` pass too. The same click was lost for real users clicking the grey path text on any pack.

## Owner decision 2026-11-15: the move gate

The source repository may move onto this repository once this repository fails nothing the source does not: every check still failing here fails the same way on the source's main (13 walk steps, 22 database suites), and the two light-theme contrast checks are accepted (owner decision 2026-11-15, above). The shared failures are fixed once, here, after the move, as the next work item. A full green run is no longer the condition for the move.

Shared failures, by likely cause (from the first error of each; not yet investigated further):

- Test harness, not product: `virtual:atlas-pack` cannot load under Node (`managed-areas`); a pack log line on stdout breaks JSON parsing (`managed-db-roles`); the schema-10 runtime copy misses a module (`managed-backup`); `documents_kind_check` expectations of older schemas (`managed-presentation-kinds-migration`, `managed-products-migration`, `managed-projects-migration`); `themedDiagramWalk` reads a fixture path DG-351 moved.
- Likely stale walk checks after UI changes: `customerStoryWalk` (kind radio), `designPickerWalk`, `documentTemplateWalk` (card count), `notificationsWalk` (text found twice), `referencePickerInsertWalk` (dialog description), `createDialogWalk` (kind column scrolls), `workspaceCompositionWalk`.
- Possibly real product behaviour, to check first: `pictureClickWalk` (gallery arrows not drawn), `iconBrowserWalk` (icons filter cannot be clicked), `imageAssetWalk` (an expected request never answers), `storyNavigationWalk` (opens another stop), `storyStudioWireWalk` (phone layout picker and document workspace not reached).
- Unknown until run alone: `store-unavailable` or `identity-unavailable` in seven suites, and assertion differences in `managed-auth-routes`, `managed-catalog-conversion-race`, `managed-components`, `managed-copy-routes`, `managed-document-owner`, `managed-history-routes`, `managed-template-versions-migration`, `managed-workflow-read-models`.
