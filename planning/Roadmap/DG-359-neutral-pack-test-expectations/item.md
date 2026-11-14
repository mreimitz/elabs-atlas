---
type: "Roadmap Item"
title: "Neutral-pack test expectations"
description: "The database suites and the hosted browser walk pass on a fresh clone under the neutral organization pack, reading every pack-specific expectation (seed versions, colours, catalog vendor entries, story decks, project tags) from the active pack instead of hard-coding the previous one."
tags: ["roadmap", "DG-359"]
timestamp: "2026-11-14T18:35:33Z"
status: "planned"
mcp: "n/a: test expectations only; adds or changes no hosted capability"
---

# Neutral-pack test expectations

## Goal

The database suites and the hosted browser walk pass on a fresh clone under the neutral organization pack, reading every pack-specific expectation (seed versions, colours, catalog vendor entries, story decks, project tags) from the active pack instead of hard-coding the previous one.

## Why it matters

The open repository cannot prove itself before it goes public: on the first clean-clone proof (2026-11-14) 24 database suites and 39 of 192 walk steps failed, many because tests expect another organization's content.

## Milestones

- [ ] Starter-content and design-seed database suites read the shipped story design version and project tags from the active pack and pass under the neutral pack
- [ ] Walk steps that check the illustration palette, the pack vendor's catalog entry, the project logo, story surfaces, story decks and design counts take their expectations from the active pack and pass
- [ ] A fresh baseline run separates the remaining database suite failures that already occur on the source repository from any caused by the neutral cut, and each is fixed or recorded with evidence

## Linked research

No linked research yet.

## Starting evidence (2026-11-14, clean clone of the first push)

- Database suites, all 24 run: 24 failed. The same run on the source repository's main failed 22 identically; `managed-starter-content` (16 tests) and `managed-design-seed` fail only here. They expect story design `version: 1.2.0` (the neutral pack ships `1.0.0`) and the project tag `presales`.
- Hosted walk, all 192 steps: 39 failed (4615 of 4661 checks passed). Clearly pack-bound: `starterWalk` (project logo), `productBindingWalk`, `productFromCatalogWalk`, `elementEditProductIdentityWalk` and `customerStoryWalk` (no catalog entry of the pack vendor), `illustrationAuthoringWalk`, `illustrationAssetWalk`, `solidIllustrationWalk`, `illustrationKindWalk` and `themedDiagramWalk` (accent `#009845` expected), `presentPointerWalk` (layout quote has no surface accent), `storyManifestWalk` and `storyEditorWalk` (pilot deck), `designReviewWalk`, `designAreaWalk` and `designPickerWalk` (design counts). The rest (`explorerWalk`, `reviewWalk`, `detailLevelWalk`, `documentWalk`, `documentTemplateWalk`, `documentExportWalk`, `imageAssetWalk`, `pictureClickWalk`, `toolbarsWalk`, `craftProofWalk`, `referencePickerInsertWalk`, `iconBrowserWalk`, `catalogUploadWalk`, `createDialogWalk`, `notificationsWalk`, `documentCommentsWalk`, `atlasLinksWalk`, `workspaceCompositionWalk`, `profileRowsAndProjectLinksWalk`, `publicEditWalk`, `storyNavigationWalk`, `storyStudioWireWalk`, `enterpriseUxWalk`) need a source baseline: the last full source walk (2026-11-06, 165 steps) is too old to compare.
