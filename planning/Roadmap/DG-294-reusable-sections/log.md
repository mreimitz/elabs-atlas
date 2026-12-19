# Reusable sections: live references, nested reuse, inputs, repeated instances and maintenance Update Log

## 2026-12-19

* **S1, proof restore (criterion 1)**. The sections browser proof could not start: the pilot fixtures it reads (`pilot-sections.md`, `pilot-island.md`, `edits/section-created.md`) were missing from the repository. They are now neutral fixtures in the pack's checks (`pack/neutral/checks/fixtures/stories/`), built from the neutral pilot deck:
  * `sections/pilot-sections.md`: the pilot with a story (a diagram scene, four explore connections, one route). Story and section stages report nothing.
  * `sections/pilot-island.md`: the same story with a section whose detail is linked to none of the rest; the compiler reports exactly one L-501 naming `sc-perf` (the criterion's story diagnostic fixture).
  * `edits/section-created.md`: the bytes `createReusableSection` writes for the browser test's selection (three stops, one detail, exits `done` and `deep`, two inputs).
  * `scripts/tests/story-sections-compile.test.mjs` now checks every section fixture against its `expected.json` byte for byte (its header claimed this; no test did) and the island diagnostic exactly. `pack-test-kit-fixtures` expects the pack's section files beside the base ones.
  * `node scripts/tests/story-studio-sections-browser.mjs` ran green, 28 checks, with no product change. It is a harness test run directly, like the other studio harness tests; S1 adds no walk step.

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
