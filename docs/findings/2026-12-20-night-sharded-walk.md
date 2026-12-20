# The night's sharded browser walk (2026-12-20)

**Verdict: the night's walk did not run in parallel slices. It was asked for 3 slices and started 2, and
slice 1 failed before its first step when its example content could not be created. Slice 2 ran
alone. The walk-sharding milestone of DG-597 is therefore not ticked (supervisor decision
2026-12-20).** The per-step times below are still a full record: slice 2 plus the unsharded rerun of
everything slice 1 did not run cover all 337 steps once, with 341 results.

## What ran

- **Command**: the supervisor's night proof, stage 3, `pnpm gate --walk` with `ATLAS_WALK_SHARDS=3` and
  `ATLAS_PROOF=1`, on merged main `12d6da82d4`, from 2026-12-20 00:26 to 02:27 local time (7,236 s; times marked Z below are UTC).
- **Slice 1**: started 23:26:44Z, ended 23:27:03Z with 0 steps. Its server log shows
  `{"event":"catalog-seed-failed","code":"ERR_MODULE_NOT_FOUND"}`, then "Creating the example content
  failed (unavailable)". Its 151 steps never ran.
- **Slice 2**: 186 steps, 182 passed, from 23:26:54Z to 01:27:17Z.
- **Rerun**: the 155 steps slice 2 did not pass or slice 1 never ran, one after another without
  slices, from 01:27:55Z to 03:02:46Z: 151 passed.
- **Evidence**: `report.json` under `.local/evidence/managed-e2e/` (the rerun) and its `shard-1/` and
  `shard-2/` folders, in the proof worktree of that night; the supervisor's run log of 2026-12-18,
  entries 02:27 and 04:05.

## Open defects

1. **3 slices asked, 2 started.** `ATLAS_WALK_SHARDS=3` produced the folders `shard-1` and `shard-2`
   only. This is the walk's load rule, not a fault: once it holds the test lock, it starts
   `floor((12 - load) / 3)` slices (`shardsForLoad` in `scripts/tests/helpers/walk-steps.mjs`; each
   slice counted as about 3 of load, ceiling 12), so 2 slices means a one-minute load from 3 to
   below 6 at the start. The machine-wide load counts the other sessions' work, and on 2026-12-18
   the same rule started 1 of 3 slices at load 6.7. A third slice needs a load below 3 at the start,
   or a different rule.
2. **Slice start-up race.** Slice 1's example content failed on `ERR_MODULE_NOT_FOUND` while slice 2,
   started 10 s later in the same tree, seeded fine. Cause, found by reading the code (not yet
   reproduced): every `pnpm dev:managed` start rebuilds the private content engine
   (`scripts/build-managed-engine.mjs`), and the rebuild first deletes `.managed/content-engine.mjs`,
   then writes it about a second or more later. Every slice shares that file. Slice 1 seeded its
   catalog, which imports the engine, while slice 2's rebuild had deleted it.

Both are part of DG-597's walk-sharding milestone and are fixed there. The next night's sharded walk
decides the tick.

## Slowest steps

Passed runs only; a failed run measures the failure, not the step.

| Step | Seconds |
| --- | --- |
| `liveFigureWalk` | 282 |
| `toolbarsWalk` | 256 |
| `explorerWalk` | 242 |
| `whiteboardPlacementWalk` | 239 |
| `designPackageWalk` | 237 |

`storyStudioWireWalk` is the slowest step but failed in both runs (661 s in slice 2, 684 s in the rerun) on an outdated assertion, fixed test-only in `550dbc85e`; its 2026-12-18 time of 717 s stands. The median step took 23 s.

## Per-step times

Every result of the night, in run order: slice 2 first, then the rerun. Four steps appear twice: they
failed in slice 2 and were run again.

| Step | Run | Result | Seconds |
| --- | --- | --- | --- |
| `homePinFromExplorerWalk` | slice 2 | passed | 17 |
| `homePinReorderWalk` | slice 2 | passed | 6 |
| `homePinAccessLostWalk` | slice 2 | passed | 14 |
| `homePinNinthRefusedWalk` | slice 2 | passed | 5 |
| `homePublishedWorkCountsWalk` | slice 2 | passed | 59 |
| `homeFeaturedShownFirstWalk` | slice 2 | passed | 11 |
| `homeFeaturedWithdrawnWalk` | slice 2 | passed | 8 |
| `homeNewUserStartHereWalk` | slice 2 | passed | 8 |
| `homeNewUserKeyTicksSetupWalk` | slice 2 | passed | 3 |
| `homeNewUserHideSetupWalk` | slice 2 | passed | 7 |
| `homeNewUserFlipsToAuthorWalk` | slice 2 | passed | 4 |
| `homeAnnouncementDismissWalk` | slice 2 | passed | 14 |
| `assetCoverWalk` | slice 2 | passed | 10 |
| `referenceDrawingWalk` | slice 2 | passed | 15 |
| `blockEditorShellWalk` | slice 2 | passed | 45 |
| `chartEditorTabsWalk` | slice 2 | passed | 31 |
| `inspectorDetailsExclusiveWalk` | slice 2 | passed | 4 |
| `templatePreviewWalk` | slice 2 | passed | 4 |
| `storyManifestWalk` | slice 2 | passed | 2 |
| `storyEditorWalk` | slice 2 | passed | 20 |
| `ownerTransferWalk` | slice 2 | passed | 45 |
| `publicOwnerHandoverWalk` | slice 2 | passed | 36 |
| `compareReviewWalk` | slice 2 | passed | 26 |
| `inviteWalk` | slice 2 | failed | 44 |
| `escapeLayersWalk` | slice 2 | passed | 45 |
| `sessionExpiryWalk` | slice 2 | passed | 26 |
| `searchModalWalk` | slice 2 | passed | 31 |
| `searchTimelineWalk` | slice 2 | passed | 20 |
| `searchTagsWalk` | slice 2 | passed | 16 |
| `searchOpenFindingWalk` | slice 2 | passed | 13 |
| `searchOpenTabWalk` | slice 2 | passed | 20 |
| `searchKeyboardScrollWalk` | slice 2 | passed | 19 |
| `searchFindLinkWalk` | slice 2 | passed | 27 |
| `searchStoryFindWalk` | slice 2 | passed | 22 |
| `searchCommentsWalk` | slice 2 | passed | 28 |
| `elementEditModalWalk` | slice 2 | passed | 18 |
| `canvasUndoSaveIdsWalk` | slice 2 | passed | 13 |
| `elementEditSequenceWalk` | slice 2 | passed | 14 |
| `elementEditProcessWalk` | slice 2 | passed | 13 |
| `elementModalLayersWalk` | slice 2 | passed | 15 |
| `catalogChooserWalk` | slice 2 | passed | 12 |
| `elementEditTreeWalk` | slice 2 | passed | 14 |
| `elementEditMarketectureWalk` | slice 2 | passed | 15 |
| `elementEditErdWalk` | slice 2 | passed | 16 |
| `elementEditCraftWalk` | slice 2 | passed | 33 |
| `elementEditIdentityWalk` | slice 2 | passed | 12 |
| `elementEditProductIdentityWalk` | slice 2 | passed | 8 |
| `elementEditAddNodeWalk` | slice 2 | passed | 14 |
| `elementLinksWalk` | slice 2 | passed | 16 |
| `contextMenuWalk` | slice 2 | passed | 32 |
| `documentContextMenuWalk` | slice 2 | passed | 29 |
| `draftLockWalk` | slice 2 | passed | 26 |
| `diagramCommentsWalk` | slice 2 | passed | 37 |
| `diagramCommentMarksWalk` | slice 2 | passed | 37 |
| `notificationsWalk` | slice 2 | passed | 48 |
| `commentSearchWalk` | slice 2 | passed | 24 |
| `assetCommentsWalk` | slice 2 | passed | 147 |
| `collaborationProofWalk` | slice 2 | passed | 52 |
| `historyTimelineWalk` | slice 2 | passed | 72 |
| `statsWalk` | slice 2 | passed | 72 |
| `reviewsModalWalk` | slice 2 | passed | 70 |
| `documentCommentsWalk` | slice 2 | passed | 68 |
| `documentChartIdentityWalk` | slice 2 | passed | 33 |
| `documentCommentEntriesWalk` | slice 2 | passed | 25 |
| `documentSectionEditWalk` | slice 2 | passed | 13 |
| `documentCommentMarksEveryViewWalk` | slice 2 | passed | 47 |
| `documentCommentsReaderWalk` | slice 2 | passed | 66 |
| `documentSuggestionsWalk` | slice 2 | passed | 34 |
| `atlasLinksWalk` | slice 2 | passed | 114 |
| `workspaceCompositionWalk` | slice 2 | passed | 110 |
| `viewOptionsFoldsWalk` | slice 2 | passed | 20 |
| `instantTabSwitchWalk` | slice 2 | passed | 29 |
| `sharedWithMeTreeWalk` | slice 2 | passed | 14 |
| `personalSharedMarkWalk` | slice 2 | passed | 7 |
| `workspaceReadingWalk` | slice 2 | passed | 19 |
| `workspaceSearchWalk` | slice 2 | passed | 13 |
| `workspaceUnderlayWalk` | slice 2 | passed | 15 |
| `productTreeWalk` | slice 2 | passed | 40 |
| `profileRowsAndProjectLinksWalk` | slice 2 | passed | 23 |
| `publicEditWalk` | slice 2 | passed | 41 |
| `singleAssetShareWalk` | slice 2 | passed | 17 |
| `feedbackWalk` | slice 2 | passed | 23 |
| `feedbackCaptureWalk` | slice 2 | passed | 14 |
| `feedbackFixesWalk` | slice 2 | passed | 19 |
| `announcementsWalk` | slice 2 | passed | 11 |
| `storyNavigationWalk` | slice 2 | passed | 9 |
| `presentWalk` | slice 2 | passed | 54 |
| `storyStampWalk` | slice 2 | failed | 1 |
| `storyCompareFullSizeWalk` | slice 2 | passed | 9 |
| `storyVersionLinkWalk` | slice 2 | passed | 5 |
| `presentPointerWalk` | slice 2 | passed | 25 |
| `presentDiagramWalk` | slice 2 | passed | 9 |
| `storyScenesWalk` | slice 2 | passed | 14 |
| `storyFigureWalk` | slice 2 | passed | 9 |
| `storySessionIsolationWalk` | slice 2 | passed | 44 |
| `presentInterruptionsWalk` | slice 2 | passed | 10 |
| `presentFallbacksWalk` | slice 2 | passed | 8 |
| `exploreWalk` | slice 2 | passed | 18 |
| `storyKeyboardWalk` | slice 2 | passed | 6 |
| `storyLinksWalk` | slice 2 | passed | 3 |
| `storyPageReaderWalk` | slice 2 | passed | 22 |
| `storyExploreFallbacksWalk` | slice 2 | passed | 2 |
| `storyExplorePhoneWalk` | slice 2 | passed | 12 |
| `storyWorkflowWalk` | slice 2 | passed | 81 |
| `storyFollowUpWalk` | slice 2 | passed | 3 |
| `storyPartEmbedWalk` | slice 2 | passed | 3 |
| `storyStartersWalk` | slice 2 | passed | 12 |
| `storyStudioMapWalk` | slice 2 | passed | 24 |
| `storyStudioWalk` | slice 2 | passed | 31 |
| `storyCommentsHistoryWalk` | slice 2 | passed | 6 |
| `storyCommentsWalk` | slice 2 | passed | 11 |
| `storyCommentsPlayerWalk` | slice 2 | passed | 12 |
| `storyStudioConflictWalk` | slice 2 | passed | 22 |
| `storyReadinessWalk` | slice 2 | passed | 59 |
| `storyPageEditWalk` | slice 2 | passed | 20 |
| `storyFlowTabWalk` | slice 2 | passed | 11 |
| `storyRouteMapEditWalk` | slice 2 | passed | 34 |
| `storyPageWalk` | slice 2 | passed | 22 |
| `storyPageReadingWalk` | slice 2 | passed | 17 |
| `storySceneEditWalk` | slice 2 | passed | 17 |
| `storyHeadFollowWalk` | slice 2 | passed | 3 |
| `sceneMotionWalk` | slice 2 | passed | 10 |
| `sceneKindsMotionWalk` | slice 2 | passed | 6 |
| `slideEditorWalk` | slice 2 | passed | 27 |
| `slideKeysWalk` | slice 2 | passed | 27 |
| `detourKeysWalk` | slice 2 | passed | 19 |
| `buildModeWalk` | slice 2 | passed | 11 |
| `storyStudioWireWalk` | slice 2 | failed | 661 |
| `reusableSectionsWalk` | slice 2 | passed | 67 |
| `storyStudioGroupsWalk` | slice 2 | passed | 6 |
| `storyExportWalk` | slice 2 | passed | 8 |
| `itemTagsWalk` | slice 2 | passed | 20 |
| `designReviewWalk` | slice 2 | passed | 160 |
| `designAreaWalk` | slice 2 | failed | 19 |
| `designPackageWalk` | slice 2 | passed | 237 |
| `designPickerWalk` | slice 2 | passed | 126 |
| `themeEditorWalk` | slice 2 | passed | 46 |
| `storyDesignEditorWalk` | slice 2 | passed | 23 |
| `documentDesignEditorWalk` | slice 2 | passed | 98 |
| `designStartsWalk` | slice 2 | passed | 127 |
| `enterpriseUxWalk` | slice 2 | passed | 31 |
| `privateFollowUpWalk` | slice 2 | passed | 9 |
| `sourceEditorRecoveryWalk` | slice 2 | passed | 15 |
| `trashSearchWalk` | slice 2 | passed | 18 |
| `whiteboardCreateWalk` | slice 2 | passed | 30 |
| `whiteboardRecoveryWalk` | slice 2 | passed | 46 |
| `whiteboardEditWalk` | slice 2 | passed | 187 |
| `whiteboardPrecisionWalk` | slice 2 | passed | 100 |
| `whiteboardInkWalk` | slice 2 | passed | 141 |
| `whiteboardDurableRecoveryWalk` | slice 2 | passed | 103 |
| `whiteboardReviewWalk` | slice 2 | passed | 79 |
| `whiteboardLayoutWalk` | slice 2 | passed | 77 |
| `whiteboardPlacementWalk` | slice 2 | passed | 239 |
| `whiteboardMediaWalk` | slice 2 | passed | 59 |
| `whiteboardPasteWalk` | slice 2 | passed | 96 |
| `chartCreateWalk` | slice 2 | passed | 19 |
| `chartMapWalk` | slice 2 | passed | 12 |
| `chartTreeWalk` | slice 2 | passed | 36 |
| `chartInsertWalk` | slice 2 | passed | 13 |
| `documentPercentAreaWalk` | slice 2 | passed | 34 |
| `ownedChartWalk` | slice 2 | passed | 27 |
| `chartPlaceWalk` | slice 2 | passed | 39 |
| `chartFormsWalk` | slice 2 | passed | 8 |
| `chartEditWalk` | slice 2 | passed | 83 |
| `documentFormulaWalk` | slice 2 | passed | 45 |
| `whiteboardFormulaWalk` | slice 2 | passed | 6 |
| `chartOnChartWalk` | slice 2 | passed | 25 |
| `chartStoryWalk` | slice 2 | passed | 76 |
| `whiteboardStoryWalk` | slice 2 | passed | 9 |
| `whiteboardWalkthroughWalk` | slice 2 | passed | 33 |
| `whiteboardEmbedWalk` | slice 2 | passed | 42 |
| `whiteboardEmbedClosingWalk` | slice 2 | passed | 88 |
| `whiteboardCopyExportWalk` | slice 2 | passed | 34 |
| `whiteboardMergeWalk` | slice 2 | passed | 20 |
| `whiteboardCombineWalk` | slice 2 | passed | 15 |
| `whiteboardJourneyWalk` | slice 2 | passed | 106 |
| `whiteboardAccessWalk` | slice 2 | passed | 117 |
| `chartExportWalk` | slice 2 | passed | 22 |
| `securityHeadersWalk` | slice 2 | passed | 11 |
| `setupWizardWalk` | slice 2 | passed | 39 |
| `setupPasswordWalk` | slice 2 | passed | 27 |
| `setupEnterpriseSsoWalk` | slice 2 | passed | 29 |
| `ssoSignInWalk` | slice 2 | passed | 101 |
| `ssoSignInSettingsWalk` | slice 2 | passed | 43 |
| `ssoProvisioningWalk` | slice 2 | passed | 51 |
| `ownerOnlyPasswordWalk` | slice 2 | passed | 31 |
| `howToBuildWalk` | rerun | passed | 15 |
| `beaWalk` | rerun | passed | 27 |
| `editWalk` | rerun | passed | 31 |
| `keysWalk` | rerun | passed | 13 |
| `adminWalk` | rerun | failed | 19 |
| `keysEndWithAccess` | rerun | passed | 24 |
| `homeReaderUpdatedSinceWalk` | rerun | passed | 13 |
| `homeReaderNoContinueWalk` | rerun | passed | 3 |
| `handoverWalk` | rerun | passed | 38 |
| `parityWalk` | rerun | passed | 43 |
| `starterWalk` | rerun | passed | 54 |
| `componentLinkWalk` | rerun | passed | 15 |
| `readerOpenWalk` | rerun | passed | 8 |
| `componentPublishWalk` | rerun | passed | 10 |
| `fullTextSearchWalk` | rerun | passed | 6 |
| `storySlideSearchWalk` | rerun | passed | 6 |
| `componentOpenWalk` | rerun | passed | 5 |
| `sourceUpdateWalk` | rerun | passed | 11 |
| `folderAccessWalk` | rerun | passed | 30 |
| `accessDialogWalk` | rerun | passed | 27 |
| `areasWalk` | rerun | passed | 1 |
| `publicReaderWalk` | rerun | passed | 5 |
| `publicCreateWalk` | rerun | passed | 8 |
| `publicCoOwnerWalk` | rerun | passed | 18 |
| `explorerWalk` | rerun | passed | 242 |
| `publishToPublicWalk` | rerun | passed | 17 |
| `publishStepWalk` | rerun | passed | 8 |
| `catalogScopeWalk` | rerun | passed | 29 |
| `folderPublishWalk` | rerun | passed | 40 |
| `folderPublishBatchesWalk` | rerun | passed | 23 |
| `historyWalk` | rerun | passed | 87 |
| `sourceUpdateReaderWalk` | rerun | passed | 19 |
| `reviewWalk` | rerun | passed | 79 |
| `newerFormatWalk` | rerun | passed | 0 |
| `flowOnSaveWalk` | rerun | passed | 12 |
| `labelPlacementWalk` | rerun | passed | 11 |
| `shareLabelWalk` | rerun | passed | 10 |
| `crosscutWalk` | rerun | passed | 10 |
| `stagesWalk` | rerun | passed | 26 |
| `detailLevelWalk` | rerun | passed | 39 |
| `publishedDrillInWalk` | rerun | passed | 2 |
| `crossKindFrameWalk` | rerun | passed | 3 |
| `referencePopupWalk` | rerun | passed | 44 |
| `actsWalk` | rerun | passed | 9 |
| `deploymentWalk` | rerun | passed | 5 |
| `flowAnimationWalk` | rerun | passed | 5 |
| `storyStepWalk` | rerun | passed | 25 |
| `remoteMoveWalk` | rerun | passed | 7 |
| `changeStreamWalk` | rerun | passed | 49 |
| `lockoutWarningWalk` | rerun | passed | 13 |
| `folderImportWalk` | rerun | passed | 8 |
| `markdownImportWalk` | rerun | passed | 18 |
| `fileImportWalk` | rerun | passed | 30 |
| `copyTableWalk` | rerun | passed | 9 |
| `surfaceMenusWalk` | rerun | passed | 32 |
| `documentWalk` | rerun | passed | 25 |
| `documentTemplateWalk` | rerun | passed | 23 |
| `documentReferencesWalk` | rerun | passed | 24 |
| `documentFiguresWalk` | rerun | passed | 16 |
| `documentAuthoringWalk` | rerun | passed | 23 |
| `sourceTypeOverWalk` | rerun | passed | 15 |
| `documentChangeAwarenessWalk` | rerun | passed | 33 |
| `documentIncludesWalk` | rerun | passed | 29 |
| `researchBundleWalk` | rerun | passed | 43 |
| `documentExportWalk` | rerun | passed | 45 |
| `imageAssetWalk` | rerun | passed | 37 |
| `projectsWalk` | rerun | passed | 29 |
| `projectsBoardWalk` | rerun | passed | 21 |
| `projectsPeopleWalk` | rerun | passed | 32 |
| `productsWalk` | rerun | passed | 27 |
| `productBindingWalk` | rerun | passed | 38 |
| `productPageWalk` | rerun | passed | 65 |
| `productUsedInWalk` | rerun | passed | 26 |
| `productEditWalk` | rerun | passed | 55 |
| `productFromCatalogWalk` | rerun | passed | 22 |
| `documentSectionLinkWalk` | rerun | passed | 11 |
| `publicationLinkWalk` | rerun | passed | 4 |
| `diagramDownloadWalk` | rerun | passed | 2 |
| `documentMediaWalk` | rerun | passed | 46 |
| `documentBlocksWalk` | rerun | passed | 95 |
| `documentBlocksExplorerWalk` | rerun | passed | 37 |
| `whitepaperWalk` | rerun | passed | 35 |
| `nativeDocumentPrintWalk` | rerun | passed | 25 |
| `documentPrintRolesWalk` | rerun | passed | 24 |
| `documentClosingBandWalk` | rerun | passed | 43 |
| `designChangesWalk` | rerun | passed | 26 |
| `brandBlocksWalk` | rerun | passed | 41 |
| `webPresentationWalk` | rerun | passed | 33 |
| `stalePinsWalk` | rerun | passed | 6 |
| `documentReaderWalk` | rerun | passed | 23 |
| `documentWebTextTrackWalk` | rerun | passed | 47 |
| `documentReaderLayoutWalk` | rerun | passed | 38 |
| `documentReaderPanelWalk` | rerun | passed | 26 |
| `documentOutlineWalk` | rerun | passed | 26 |
| `documentWebFiguresWalk` | rerun | passed | 66 |
| `readerArchetypesWalk` | rerun | passed | 37 |
| `readerEndMatterWalk` | rerun | passed | 26 |
| `readerChangedSinceVisitWalk` | rerun | passed | 45 |
| `figureLightboxWalk` | rerun | passed | 37 |
| `documentGalleriesWalk` | rerun | passed | 34 |
| `pictureClickWalk` | rerun | passed | 35 |
| `mcpPictureDocumentWalk` | rerun | passed | 8 |
| `documentNotesWalk` | rerun | passed | 19 |
| `customerStoryWalk` | rerun | passed | 48 |
| `twoChartEditWalk` | rerun | passed | 10 |
| `tableCopyRowsWalk` | rerun | passed | 11 |
| `blockPanelWalk` | rerun | passed | 38 |
| `toolbarsWalk` | rerun | passed | 256 |
| `honestLoadingWalk` | rerun | passed | 17 |
| `craftProofWalk` | rerun | passed | 58 |
| `visualRoundTripWalk` | rerun | passed | 53 |
| `illustrationAuthoringWalk` | rerun | passed | 22 |
| `illustrationAssetWalk` | rerun | passed | 16 |
| `solidIllustrationWalk` | rerun | passed | 11 |
| `illustrationKindWalk` | rerun | passed | 30 |
| `illustrationStoryWalk` | rerun | passed | 12 |
| `lineIllustrationWalk` | rerun | failed | 78 |
| `figureModelWalk` | rerun | passed | 26 |
| `liveFigureWalk` | rerun | passed | 282 |
| `figureStylesWalk` | rerun | passed | 215 |
| `themedDiagramWalk` | rerun | passed | 174 |
| `deckFidelityWalk` | rerun | passed | 42 |
| `diagramFrameWalk` | rerun | passed | 21 |
| `deckRebuildWalk` | rerun | passed | 86 |
| `deckLayoutFitWalk` | rerun | passed | 44 |
| `illustrationPrimitivesWalk` | rerun | passed | 7 |
| `structureBlocksWalk` | rerun | passed | 21 |
| `suggestionMenuWalk` | rerun | passed | 31 |
| `mentionMenuWalk` | rerun | passed | 17 |
| `referencePickerWalk` | rerun | passed | 27 |
| `referencePickerLoadingWalk` | rerun | passed | 8 |
| `referencePickerInsertWalk` | rerun | passed | 50 |
| `referencePickerSourceWalk` | rerun | passed | 12 |
| `iconBrowserWalk` | rerun | passed | 27 |
| `catalogUploadWalk` | rerun | passed | 12 |
| `referenceMentionSourceWalk` | rerun | passed | 20 |
| `pageGridWalk` | rerun | passed | 8 |
| `createDialogWalk` | rerun | passed | 85 |
| `createTemplateWalk` | rerun | passed | 6 |
| `handoverEmptyWalk` | rerun | passed | 3 |
| `detailsPanelWalk` | rerun | passed | 31 |
| `adminTabStatesWalk` | rerun | passed | 44 |
| `auditExportWalk` | rerun | passed | 6 |
| `dialogShellWalk` | rerun | passed | 43 |
| `detailsPanelHomeWalk` | rerun | passed | 10 |
| `homeJoinSeamWalk` | rerun | passed | 7 |
| `homeContinueSecondContextWalk` | rerun | passed | 9 |
| `homeNeedsRetryWalk` | rerun | passed | 5 |
| `homeNoHorizontalScrollWalk` | rerun | passed | 12 |
| `homeOneAccentWalk` | rerun | passed | 7 |
| `homeFolderSharedWalk` | rerun | passed | 5 |
| `inviteWalk` | rerun | passed | 31 |
| `storyStampWalk` | rerun | passed | 3 |
| `storyStudioWireWalk` | rerun | failed | 684 |
| `designAreaWalk` | rerun | failed | 23 |
