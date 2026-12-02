# Folders holding a legacy over-long title answer unavailable Update Log

## 2026-12-02

* **Initialization**: Created roadmap item [item.md](item.md).
* **Decided fix (A2) and build**: Supervisor decision recorded in [item.md](item.md#decided-fix): legacy titles shown as their first 511 characters and "…" on every read, stored value untouched, rename still capped; B (migration) and C (relaxed contract) rejected. The red DB test (milestone 1) failed with unavailable on the folder listing before the fix.
* **Writes (W1) and proposals (P2), milestone 3**: Supervisor decisions recorded in [item.md](item.md#decided-fix): the mutation header's title bound widened alone to a fixed 64 KiB ceiling (past it still refused), rename caps at 512 with only the stored title's exact echo kept, proposing refused with invalid-request until renamed; W2 and P1 rejected. The DB tests are green (save, rename echo, refused proposal, rename to a short title, proposal, trash, ceiling), and each fix failed its test when reverted alone: the read fix (folder and legacy suites at the first listing), the header bound (save, and the 513-character read in the store suite) and the rename echo (stored title cut).
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 0 milestone(s) ticked. (task board waived)
