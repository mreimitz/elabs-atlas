# Migrate the template, artwork and document designs onto the corporate theme Update Log

## 2026-11-19

* **Closed on merged main (`c4e1c93`).** DB suite `hosted-design-changes` 14/14 (fold keeps a replaced and a retired piece; the four DG-178 tables refuse inserts). `pnpm gate` on main's tree green the same day (963 unit files, brand-literal scan included); walk steps `whitepaperWalk` and `designChangesWalk` green (DG-325 Catalog clean-up run). Parity: 0 differing pixels in the 11 pairs of 2026-11-08.
* **Owner step moved (owner decision 2026-11-19, AskUserQuestion "Move it to pilot checks").** The owner's confirmation of the corporate values and the parity shots moves to DG-328's owner-gated steps (DG-123, the pilot acceptance item, is not in this repository). The whitepaper PDF export stalling on a whole document stays unverified, as logged on 2026-11-08 and 2026-11-09.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-05. 0 milestone(s) ticked. (task board waived)

## 2026-11-09

* **Walk steps on merged wp/story** (`3433da134`): `whitepaperWalk`, `designChangesWalk`, `templatePreviewWalk` and `storyManifestWalk` pass, 88/88 checks. Still open: owner confirmation of the corporate values and parity shots. The whole whitepaper as a PDF stalling at page 1 of 516 was seen in the parity run and is not settled by these steps.

## 2026-11-08

* **Close builder (`wp/DG-323-close`)**: the no-literal scan now covers all of `src/story-player` (the print route too), with a planted-literal case that fails on `#009845`; tree clean. Before/after parity against `bcb1d3d4a`: 0 differing pixels in 11 pairs (editor, Pages, PDF at 100 DPI, viewer; light, and dark where the view has both); the five dark pairs and the dark viewer differ by 1,020 px each, all in the left-rail avatar, whose ink hashes the user id and each side had its own database. The whitepaper PDF export never finishes on either side (pre-existing, unverified).
* **A starter project's bare card, not fixed**: a crash before `setProject` can still end in a bare card through the Public catch-up: it publishes the project file as it stands, and that publication makes every later start `existing`. It is older than this work; writing the file before the parts' wait narrows it. A person's releases text without the `kind: release-notes` front matter reaches the same end, because `setProject` refuses to name it (found by reading the code, no test).
* **The fold's and starter's waits**: both need a visible state and a way out; today each is only a log line. Carried into DG-326 (drafts, review and impact report for themes and designs).
* **A2 and A3 merged into `wp/story`** (`b43b7e243`). A2 (`wp/DG-323-theme`): the starter run seeds the shipped corporate theme, story design 1.1.1 and the plain and whitepaper document designs as data, publishes the theme before any design that names it, and holds the template republish until the theme is published; the corporate fallback stylesheet is generated as `src/themes/corporate/themes.css` (`pnpm theme:corporate`). wp-reviewer (opus) round 1 FIX, round 2 PASS (gate exit 0, 1632 s wall). Lead DB suites at `995802727` (managed-design-seed, managed-starter-content, managed-db-roles): 48/48. Lead revert proofs: without the order fix the fresh-tenant test fails; without the hold the republish test fails. A3 (`wp/DG-323-roots` `7f1378937`): content roots draw from the resolved theme; parity 0 px in 12 pairs and the story print page (0 of 6,998,400 px, PDFs byte-identical); lead-verified PASS. Integration fix `fba8dd67f`: A3's parity test read the pre-rename path. Gate on the merged branch: exit 0 (659 s, 845 unit tests).
* **Carried into deliverable B**: while the theme is unpublished, leave out story designs that name a shipped theme in the later delivery path and the initial run; hold the republish when the shipped theme has no live publication; say the audit allow marker in `themes.css` is documentation only, or drop its assertion. Also the MCP pre-check and `src/managed/document-front-matter.ts` still use built-in names.
* **Still open**: owner confirmation of the corporate values and parity shots; the PDF and walk checks (`whitepaperWalk`, `templatePreviewWalk`, `storyManifestWalk`); deliverable B (DG-178 fold and freeze, migration 082, refused writes, `designChangesWalk` rewrite); the no-literal scan.

## 2026-11-07

* **Initialization**: Created roadmap item [item.md](item.md).
