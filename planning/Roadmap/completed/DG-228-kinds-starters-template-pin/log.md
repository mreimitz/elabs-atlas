# Kinds, starters, template pin and compare, migration Update Log

## 2026-11-24

* **All six steps met, with evidence** (lead, this run). The code shipped before the neutral open repository squash; this entry records the checks that prove it in this checkout and adds the one missing verification.
  - Steps 1 and 2 (narrative starters, placeholders as information): `scripts/tests/story-starters-browser.mjs` passes, one case per starter (6, 7 and 5 scenes; the walkthrough has the default route `rt-main` and the named route `rt-deep-dive`). The new hosted walk step `storyStartersWalk` (amendment verification addition) creates a story from the walkthrough starter in hosted Atlas, checks the offered starters, the listed placeholders (no duration), seven scenes with one default and one named route, every scene in the studio outline and no problem on Done: 6/6 checks pass. Its screenshots `story-starters-create-walkthrough` and `story-starters-outline-walkthrough` are the scene-1 recording.
  - Scene 5 (Properties › Template, Follow latest / Pin / Switch) is recorded by the hosted walk step `designPickerWalk` (screenshot `design-picker-story-properties`), which passes.
  - Steps 3 to 6: DB suites `managed-template-versions` (as-approved vs live after a minor republish), `managed-template-migration-inbox` (a major version removing the layout every slide uses, per-slide diagnostics grouped per story), `managed-template-proposal-review`, `managed-template-publication`, `managed-template-versions-migration` and `managed-starter-content` pass (exit 0; 10 skips are DG-259/DG-129 organization-pack cases). `scripts/tests/story-template-browser.mjs` passes 7/7: two pinned versions in Properties › Template, Compare marks only the cover changed under 1.0.0 vs the test 1.1.0, Follow latest / Pin / Switch by keyboard, the inbox, the proposal review under both versions, light and dark at 1280 and 390. Unit tests of the panel, inbox, slide diff and seeded starters pass (35/35).
  - Harness fix: the story-template harness read the organization pack's contract sample, which the neutral pack does not ship, so every case timed out. It now uses the core samples (`tests/fixtures/presentation-contract/corporate.mjs`, `corporate-sample-versions.mjs`), answers the story's own contract read from those versions, and its stand-in client answers the Design area with 404 (empty list). The A2 "What changed" pattern admits the "Show more" control the heading row gained in DG-329; version and summary are still asserted in order.
  - Walk run: both steps passed; the run's teardown check reported the dev server's exit code 130 on stop (container removed). The change does not touch the dev harness; earlier walks in this worktree stopped cleanly.
  - The amendment's two open questions (a fourth starter; a pin for the story-level template) do not block: the item ships three starters and the story-level template follows latest, as the amendment assumes.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-05. 0 milestone(s) ticked. (task board waived)

## 2026-11-07

* **Step 2 amended** (lead decision): DG-292 defines the opening's estimated duration as the sum of authored scene estimates on the default route; it is not a field of the story file, so starters list no placeholder for it and no field is added. The D5 corporate 1.1.0 test version with a moved cover title lives in test fixtures only; the shipped 1.1.0 keeps the 1.0.0 layouts (no unrequested brand change).

## 2026-10-24

* **Initialization**: Created roadmap item [item.md](item.md).
