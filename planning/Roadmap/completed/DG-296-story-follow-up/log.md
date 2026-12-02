# Follow-up from a session: the scenes covered, as live references in a reviewed document Update Log

## 2026-12-02

* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-05. 0 milestone(s) ticked. (task board waived)

## 2026-11-24

- **Acceptance audit, second half (browser, database, walk) — all three milestones ticked**:
  - Browser `scripts/tests/story-follow-up-browser.mjs`: 9/9, exit 0 (criteria 1, 2, 7 and 9: the reader's More menu creates one draft of fourteen entries, the detour nested and labelled, two deep links open Explore at their scene, 403 keeps the draft with Copy, 503 offers Retry; 1280 and 390, light and dark).
  - Database suite `managed-story-follow-up`: 6/6 (criterion 5: the session leaves the document and its history, nothing else; criterion 6: Bob sees the secret section as a placeholder without its title; criterion 8: the Markdown export; criterion 10: `document_validate` and `document_read`).
  - Walk step `storyFollowUpWalk`: passed, 2026-11-24T13:14:13Z, 50.7 s.
  - Milestone 1 is ticked under the owner ruling of 2026-11-22 (DG-412): the follow-up starts from the reader, not the presenter view; the milestone's wording stays as planned and the deviation stands as recorded below.
  - Criterion 6's browser half stays the recorded gap: no browser test shows a restricted entry; the two-principal database test and the unit test are the evidence.
  - No `pnpm gate` (owner decision 2026-11-24).

- **Acceptance audit, first half (unit tests only; main frozen for the proof run)**. The item was built under DG-412 and never audited; each criterion is mapped to the test that carries it. Nothing is ticked yet: the browser test, the database suite and the walk step run after the proof.
  - Criterion 1: unit `story-follow-up-session.test.mjs` ("eleven route scenes and a three-scene detour make fourteen entries in session order") and `story-follow-up.test.mjs` (detour nested and labelled), green; browser half in `scripts/tests/story-follow-up-browser.mjs`, not run yet.
  - Criterion 2: unit (every directive accepted by the document parser, every deep link opens the player at its scene), green; browser half (two links open Explore at their scene) in the same browser test, not run yet.
  - Criterion 3: unit (revisit at its first position, and end to end through Back in the player), green.
  - Criterion 4: unit (no notes, timings, durations, attendees or raw path; `coveredFrom` reads only node, route and detour depth), green.
  - Criterion 5: database suite `managed-story-follow-up` (rows in every managed table before and after), not run yet.
  - Criterion 6: unit ("no scene title reaches the draft", restricted entry without title, directive or link), green; database half (Bob reads the host story, not the secret source) in `managed-story-follow-up`, not run yet. **Gap**: the criterion asks for a browser test as well; the browser test does not cover a restricted entry. The two-principal database test and the unit test are the evidence.
  - Criterion 7: browser test (403 keeps the draft with Copy; 503 offers Retry, which creates it), not run yet; unit half (a refused create rejects with the API error, a permission refusal is not savable), green.
  - Criterion 8: Markdown in `document-export-markdown.test.mjs` ("a follow-up's ::scene parts export as live content, internal and customer") and PDF in `document-print-view.test.mjs` (DG-296 paper, internal and customer), green; the database suite reads it back through `document_read_flattened`.
  - Criterion 9: the browser test starts every case from the Explore reader, so it is the reader's own path; not run yet.
  - Criterion 10: database suite (`document_validate` accepts the saved document, `document_read` opens it with its exact text), not run yet.
  - Hosted walk step `storyFollowUpWalk` (the reader creates the follow-up, opens the document, follows one deep link): not run yet.
- **Deviation, owner ruling 2026-11-22 (DG-412)**: the presenter has no follow-up; the reader starts one from its bar's More menu ("Create follow-up draft"). Milestone 1 still says "from the presenter view"; criterion 1's scenes are walked in the reader.
- **Sensitivity of the unit tests** (each change reverted with `git checkout`): never marking a revisit fails 3 tests (criterion 3 twice and criterion 6); a detour without its label fails 4 (criterion 1 twice, named routes, criterion 6); keeping a scene shown twice as two entries fails 3.
- **Runs**: `node --import ./scripts/register-css-test-loader.mjs --test` over `story-follow-up.test.mjs`, `story-follow-up-session.test.mjs` and `story-page-follows-head.test.mjs`: 31/31; over `document-print-view.test.mjs` and `document-export-markdown.test.mjs`: 56/56.

## 2026-10-31

* **Initialization**: Created roadmap item [item.md](item.md).
