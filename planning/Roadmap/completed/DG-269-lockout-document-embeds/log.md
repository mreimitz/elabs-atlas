# Lockout warning for documents and images that embed a part Update Log

## 2026-11-22

* **Found built, proven (run 2026-11-22 (7))**: the lockout decision already counts documents (`server/managed/move-lockout.mjs`: Markdown documents as users through their `::diagram`, `::story`, `::element` embeds and `ws/` images, and Image assets as moved parts), documented in `docs/managed-server.md` (Moves) and `docs/managed-platform-contract.md`; it arrived with the neutral repository's first commit, so no commit names this item. Proof on `cab9dda7`: `node scripts/test-managed-db.mjs --suite managed-move-lockout` exit 0, 10/10. Fail-without-fix: with `'doc'` dropped from the use query's source kinds, exit 1, subtests 8 (a document that embeds the part) and 9 (a document whose Markdown image moves away) fail, the other 7 pass. Negative-security: subtest 7 (a mover who cannot read the affected diagrams learns yes or no only) and the DG-269 subtests' exact preview keys and refusal without the acknowledgement.
* **Completion**: Found built (it arrived with the neutral repository's first commit) and retired after a DB proof with fail-without-fix evidence.

## 2026-10-27

* **Initialization**: Created roadmap item [item.md](item.md).
