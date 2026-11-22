# Document reader: the end of the document and reader affordances Update Log

## 2026-11-22

* **Landed 2026-11-22 (`3f234fd`)**: end matter in contract 4's order (notes, assets from the resolved embeds, closing band, previous and next by the folder's order from the reader's own listing, colophon) on the text track, caption role 14/20; footnotes in the lane beside their paragraph, a popover without a lane, always listed at the end; heading anchors copy the section link on hover and focus; the end matter holds its remembered height on a repeat visit. DG-374 carry-overs done (story caption under the hold, size store parsed once, figure-mark tests). Fix round 2 answered eight findings from the integration gate and walk (two lane-group type tests given their own note, the 13 px end labels, the reload height, the section-link Tab check, the notes walk's caption line, comment chips). Reviewer: round 1 PASS, fix round 2 PASS. `pnpm gate` exit 0, 738 s, on main `691f378`. Walk (`documentReaderWalk`, `documentWebFiguresWalk`, `readerArchetypesWalk`, `readerEndMatterWalk`, `documentNotesWalk`, `documentCommentsReaderWalk`): every step passed, 376 of 377; the failed check is the hosted server's shutdown (exit 130 under load 17; its throwaway database was removed). Carried to DG-379 part B: a failed references fetch keeps the assets hold; an unknown folder with a failed listing keeps the neighbours hold; no walk check yet with a second reader who cannot open a neighbour (holds by construction: the listing is the server's, scoped to the reader). One DB suite reaches the change; handed to the supervisor. Batch run log `planning/runs/2026-11-21-3.md`.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-03, DC-08. 6 milestone(s) ticked. (task board waived)

## 2026-11-21

* **Initialization**: Created roadmap item [item.md](item.md).
