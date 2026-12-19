# Reusable sections: live references, nested reuse, inputs, repeated instances and maintenance Update Log

## 2026-12-19

* **S6, timing and retirement audit (criterion 15; every criterion against its evidence)**.
  * Criterion 15: `managed-story-manifest` now resolves a story whose sections nest exactly to the depth budget of 3 (Nest 0 to Nest 3): all three instances and every scene `ok`, only the four stories read, 3 lookups. Seven resolves took 33 to 37 ms on a local PostgreSQL (load about 8), against 55 ms for the study 8 story in the same run. Study 8 had no server budget; the note now sets one by its own rule, 50 ms, recorded in the [study 8 note](/Research/RS-26-story-platform-investigations/notes/2026-11-06-study-8-large-story-budgets.md). The suite asserts the work (rows, lookups, statuses), not the wall time. DB run: 1/1 green (9.4 s); the first run failed only on an over-strict assertion of my own (the policy also loads two documents besides the four stories), relaxed to "each story is loaded".
  * Audit, criterion by criterion:
    * 1 boundary, 2 insert, 4 inputs (studio half), 12 copy (UI half): `scripts/tests/story-studio-sections-browser.mjs` (S1, 28 checks green) with the byte fixtures of `story-sections-compile`; 2 also in the hosted walk (S5, the studio chooser).
    * 3 no duplication: the fixtures' bytes (S1) and the walk's check that the consumer holds the link and none of the source's stops (S5).
    * 4 inputs (approval half), 6 depth and cycles, 13 read-only: DB `managed-story-sections`; 6 also `managed-story-manifest` (depth 4 refused, cycles).
    * 5 twice and nested: `story-navigation.test.mjs` (same section twice, two origins, nested stack, study 2 nested walk); the browsers walk one shared instance in Explore (`story-explore-browser.mjs`, `in-gov`) and in Present through its completion exit (S5). Milestone 2 is reworded to say so.
    * 7 compatible republish: DB `managed-story-consumers` (S2), the inbox row (S4), the walk's republish and inbox entry with no Apply (S5).
    * 8 breaking republish: DB `managed-story-consumers` (refused naming readable consumers; alias; new identity) and `story-exit-aliases`.
    * 9 withdrawal, 11 restriction: DB `managed-story-consumers` and `managed-story-manifest` (placeholders, `part-withdrawn`), and the studio browser test (neutral state, "Content unavailable"). Restricted inbox: no entry at all (S4 note).
    * 10 impact view: S3 unit tests and DB `managed-story-consumers`.
    * 14 parity: S2 replay fixtures.
    * 15: above.
  * UI-states table, "Preview here" in the expanded frame: superseded on 2026-12-19, not built. The instance card's three miniatures, its read-only stop list in the panel and Open source already let the author inspect the section; the reader's own story is previewed from Preview my story in the inbox. A second preview inside the frame would be a new control the design target does not show (controls rule of 2026-11-22). Lead's ruling, relayed for S6.
  * Moved to DG-456: the authoring study's §12 demonstrations 2 to 5 and 7 with the owner on the real app (the item's observed evidence). The live check "if the owner asks" was already there.
  * MCP: in item. The `story` verb `used-by` (S3); insert, exits, inputs, copy and recovery were already `story` operations (DG-227 parity, criterion 14).

* **S5, hosted browser proof (milestones 1, 2 and 4; DG-293 gate 8)**. Test only: walk step `reusableSectionsWalk` in `scripts/tests/managed-e2e-browser.mjs`. No product change, no MCP tool or argument, no route; tool and API contracts unchanged.
  * Setup: the admin publishes a story with a shared section (two stops, exits `done` and `deep`, one required text input) to the shared Public folder. Chris, another person, has his own story.
  * DG-293 gate 8, in order: Chris reuses the live section from the Add a stop chooser (its row names the owner); the story saves a link and none of the source's stops; the card says shared and the panel names the owner with Open source; he personalises the one declared input (the incomplete note goes); he maps the `deep` exit to his own detail; the section's stops are listed with no field, select or editable text; he drags the card and only the story's layout changes (topology, link and input byte-identical).
  * Milestone 1: the revision's manifest resolves the instance to the source's publication (status `ok`, the first publication's id).
  * Milestone 2, partly: Chris walks his story through the instance in the player and leaves it at its completion exit to the next stop (Who the customer is, What they ask for, The live app). Nested and repeated instances stay covered by the navigation unit tests only; the walk inserts one instance.
  * Milestone 4: the input is edited per instance in the studio. The Used by list is not walked (S3 covered it by unit tests).
  * After the admin republishes, Chris's inbox shows one entry with What changed (the new publication), Open source and Preview my story, and no Apply, in light and dark; Preview my story opens his story.
  * Checks: walk `--only reusableSectionsWalk` green (gate 105 s, step 72 s, 19 checks, no page errors, no 5xx). The first run failed on a wrong test locator (the New-section title field instead of the reuse row); the screenshot showed the product right, and only the locator changed. ESLint and Prettier on the walk file clean.

* **S4, inbox entry for story parts (criterion 7's inbox, and the "What changed / Open source / Preview my story" contract line)**. UI only.
  * The server already wrote what the item asks: one `part-republished` or `part-withdrawn` entry per consuming story and publication, never one per instance, with no action fields (DG-288; S2's `managed-story-consumers` DB test checks the count and the missing Apply). What was missing is the inbox row.
  * Inbox: a story's entry about a story whose shared section it shows now links **What changed** (the source version the entry announces, the DG-58 publication page `#m/pub/<id>`), **Open source** (the source story) and **Preview my story** (the reader's own story in the player, which resolves the source's newest publication at its start). The row's title still opens the reader's story, and it keeps Mark read as its only button: no Apply. A withdrawn source keeps only Preview my story, where the section shows as unavailable. Each link's accessible name names the entry, as Mark read's does. Document parts and override entries are unchanged.
  * Product call (recorded here): What changed opens the announced version rather than a revision comparison. The entry carries the publication, not its revisions, and a comparison would need an API change and `history.read` on the source; the version page needs only the read the server already proved when it listed the entry.
  * Restricted state: the server lists no entry at all to a person who may not read the source (S2's DB test: written for Erin, listed to no one). That is stricter than the item's "says only that a part is unavailable", and leaks nothing; no change.
  * MCP: unchanged. The `inbox` tool already returns the entry's part (kind, document, publication), which is everything the three links use. No tool, no argument, no route; tool and API contracts unchanged.
  * Checks: `managed-inbox` new test (fails with the product files reverted, passes with them), plus the inbox and history-check files listed in the READY.
* **S3, Used by and MCP (criterion 10, the MCP disposition)**.
  * Story studio: an owned section selected in the Scene tab now shows "Used by", the stories that use it as the person may read them, each with how often and the exits it leaves at (a link opens the story). Stories the person cannot open are counted, never named; a note says when more stories use it than one read examines. A reader (403) or an unknown story (404) sees nothing, a section no story uses shows nothing, and a failed read says so. One read serves every section the author selects for 30 s.
  * Client: `getStoryConsumers` with a strict guard (`parseStoryConsumers`), checked against the contract's `StoryConsumers`. The hosted section library gains `usedBy(sectionId)`; the harness library has none, so it shows nothing.
  * MCP: `story` verb `used-by` (read, weight 2) calls the same service as `GET /api/v1/stories/{documentId}/consumers`, with the route's refusal sentence for a non-editor. Tool contract 5.23.0 (placeholder; the lead numbers at landing), API contract unchanged. The planned list (`x-managed-mcp.exclusions.planned`) is now empty; the coverage-inventory and planned-items tests accept an empty list and keep a sample entry for their scratch checks. Skill `atlas-stories` says to read `used-by` before changing a linked section.
  * Not changed: the route and the service (S2's DB suite `managed-story-consumers` stays the proof of who sees what), so no DB run. No new store transaction. The walk step comes with S5.
* **S2, server proofs (criteria 7, 9, 12, 14)**. No product change apart from one fix carried over from 2026-11-07.
  * Criterion 7: `managed-story-consumers` now also checks that a session started before a compatible republish keeps its revisions. After the republish, Bob still reads the publication his earlier manifest named (`publicationSnapshot`), with the text it had then.
  * Criterion 9: the Trash is Atlas's only withdrawal; there is no separate publication-withdraw operation. The existing database test already covers the withdrawn placeholder and `part-withdrawn`. It now also checks that the source's first publication, which an earlier session named, reads `not-found` once the source is in the Trash, so nothing of it stays reachable.
  * Criterion 12: a new database subtest makes a copy of a section whose scene shows a diagram. The host's story link to the library goes. The copied diagram scene resolves the diagram's current publication, and after the diagram republishes, the next session shows the new one. A republish of the library story then writes nothing for Bob. New fixtures: `reuse-diagram-library.md`, `edits/section-arch-linked.md` and `edits/section-arch-copied.md` (with `expected.json`), plus a `makeSectionCopy` replay entry in `section-operations.json`; `diaglib` joins the test-kit libraries.
  * Criterion 14: the replay set had no `createReusableSection` case. `pack/neutral/checks/fixtures/stories/edits/section-operations-neutral.json` replays the browser test's selection on `pilot-sections.md` and matches `edits/section-created.md` byte for byte, with its preview, and is idempotent. Insertion, exit mapping and input setting were already in the base replay set.
  * Fix: `sectionRemovalPlan` gave a connection written without an id the id "". It now gives `null`, and `removeSection` still refuses such a connection ("in-use"). New unit test; it fails with the old code.
  * Checks: unit `story-section-ops`, `story-envelope`, `story-validation`, `story-ids`, `story-resolution`, `pack-test-kit-fixtures`, `story-studio-sections` 188/188; `tsc --noEmit` exit 0; DB `managed-story-consumers` 9/9 (8.1 s); `words:check` 0; Prettier clean. No new store transaction and no new server import.
* **S1, proof restore (criterion 1)**. The sections browser proof could not start: the pilot fixtures it reads (`pilot-sections.md`, `pilot-island.md`, `edits/section-created.md`) were missing from the repository. They are now neutral fixtures in the pack's checks (`pack/neutral/checks/fixtures/stories/`), built from the neutral pilot deck:
  * `sections/pilot-sections.md`: the pilot with a story (a diagram scene, four explore connections, one route). Story and section stages report nothing.
  * `sections/pilot-island.md`: the same story with a section whose detail is linked to none of the rest; the compiler reports exactly one L-501 naming `sc-perf` (the criterion's story diagnostic fixture).
  * `edits/section-created.md`: the bytes `createReusableSection` writes for the browser test's selection (three stops, one detail, exits `done` and `deep`, two inputs).
  * `scripts/tests/story-sections-compile.test.mjs` now checks every section fixture against its `expected.json` byte for byte (its header claimed this; no test did) and the island diagnostic exactly. `pack-test-kit-fixtures` expects the pack's section files beside the base ones.
  * `node scripts/tests/story-studio-sections-browser.mjs` ran green, 28 checks, with no product change. It is a harness test run directly, like the other studio harness tests; S1 adds no walk step.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-05. 4 milestone(s) ticked. (task board waived)

## 2026-11-07

* **Recovery choices merged into wp/story** (8960ca20c, branch wp/DG-294-recover-ui at a14ad7865).
  * An editor can now replace, remove or keep as unavailable a shared section whose source is withdrawn or restricted. The choices are in the section panel and, on a phone, in a sheet opened from the card. A sheet is the studio's existing pattern, which the critic cleared as the only way to Replace on a phone.
  * Focus returns to the neighbouring outline row after Remove and to the instance row after Keep.
  * The Remove confirm counts links from the same plan as removal (`sectionRemovalPlan`).
  * The phone card buttons are 44 px as drawn at the map's 0.8 first-open zoom.
  * Visible "linked section" wording now reads "shared section", including the MCP tools and guide.
  * Reviews:
    * Reviewer PASS in round 1 (gate exit 0, 313 s) and round 2. Round 2's gate exited 1 on an unrelated story-media-adapter timing flake; that file passes 30/30 alone.
    * Design critic FIX in round 1 (targets, focus, wording), PASS in round 2.
  * Carried over:
    * Replace in the outline row menu on phone, which would be new UI and was not requested.
    * Escape on the section sheets leaves focus on the page, as the existing pattern does.
    * "linked section" text in the server story-readiness, diagnostics, compile, references and resolution modules: check whether it is user-visible and the same concept.
    * The phone Remove focus target is asserted only as "not the page".
    * `sectionRemovalPlan` gives an id-less connection the id "".
    * The hosted mount of the section studio, while hosted save is parked.
* **Owner decision: "Shared section"** (2026-11-07, asked by the story design critic): a section that comes from another story and keeps following it has one name everywhere — map card badge, outline badge, panel eyebrow, chooser kind, "Insert shared section", and on the source side "Make shared section". Replaces "Live section", "Reusable section" and "Use live section" in the UI wording; the item's prose keeps its terms.
* **Lead decisions on the studio part (P3)**: discovery stays in the studio chooser (the item's "reference picker" is the document-side picker; one picker inside the studio); the expanded read-only frame with "Open source" and "Preview here" is carried over with the shell work; the recovery choices ship together (replace, remove, keep as unavailable) once the remove and replace operations (wp/DG-294-recover) and the studio UI have both merged.
* **Criterion 13 amended** (lead decision): a reader's save stays the existing hosted refusal, 404 `not-found` (`scripts/integration/managed-component-source.test.mjs` 666-671), not 403, so a save refusal never depends on what is being saved. Section findings L-312, L-314 and L-501..L-504 keep their server-written sentence through the reference-diagnostics channel; every other compiler message stays replaced by the scoped wording.
* **Started**: P1 (story grammar, compiler diagnostics and section operations, React-free) is being built on wp/DG-294-spec from wp/story 3cf333c44. RS-26 studies 2 and 3 are closed, and both owner questions of study 2 were settled on 2026-11-06, so `exit-route-mismatch` is a save-time warning. P2 (server consumer index, approval compatibility, notifications) and P3 (studio UI) follow.

## 2026-10-31

* **Initialization**: Created roadmap item [item.md](item.md).
