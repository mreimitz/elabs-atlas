# Open-source split 5: forbidden-word guard in the gate Update Log

## 2026-11-14

* **Initialization**: Created roadmap item [item.md](item.md).
* **Landed** (with DG-351, one commit): `scripts/check-organization-words.mjs` is the first step of `pnpm gate`; words, allowed history folders, pinned files and ignored strings live in `pack/<org>/pack.json` (`guard`). On the tree: zero hits outside the packs. Planted proof: a file `src/spec/planted-hit.ts` naming the organization made the check exit 1 with the file and line; removed, exit 0. `scripts/tests/organization-words-guard.test.mjs` 10 of 10. Decisions taken for the owner: 13 pinned files keep the words (six migrations that already ran, seven illustration kit and provenance files bound by source hashes); `Claude outputs/`, `.claude/handoff/` and `mcp/evaluation/` are allowed history; the GitHub account name is not a guard word. Limit: binary files are not read (noted in the contract).
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-09. 0 milestone(s) ticked. (task board waived)
