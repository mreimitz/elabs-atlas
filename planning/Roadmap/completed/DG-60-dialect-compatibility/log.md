# DG-60 log

## 2026-10-10

* **Landed (next-wp v1 close-out)**: Compatibility corpus extended with 12 fixtures (each v2 kind, a v1 component, a composed v2 diagram, a v2 file without kind, invalid and malformed inputs) and `scripts/tests/compat-corpus-kinds.test.mjs`; `docs/managed-compatibility.md` updated. Merge `01ea0784`. Corpus run: pass 43, fail 0. Open: no N-1 engine artifact exists to replay the corpus against the previous release; the upgrade preview reports a v2 file as "unsupported-version", which is misleading wording.

* **Landed (next-wp v1 close-out)**: The upgrade preview now runs the authoring upgrade (`upgradeText` with `authoring: true`), so its reason matches what an editor save would do; tests in `scripts/tests/dialect-kind-managed.test.mjs` and `scripts/tests/compat-corpus-kinds.test.mjs`. Browser walk step 14 proves the managed server refuses newer-format content on create (422) and stores nothing. Merge `7be4ed53`.

* **Owner decision (2026-10-10)**: The previous-release replay (step 5's rollback check) moved to the release-checks item DG-61. Note: the newer-format editor state cannot be reached on the managed server today because newer content is refused on create; it can only arise after an application rollback, which DG-61's previous-release replay now covers. Saving newer content into an existing document was not exercised.

* **Gates before retirement (next-wp v1 close-out)**: `pnpm check` (3,151 tests pass, 0 fail) and `pnpm format:check` at `31a03ed5`; full `node scripts/test-managed-db.mjs` 362/362 at `31a03ed5`; browser walk `scripts/tests/managed-e2e-browser.mjs` 280/280 at `30ce4ec1` (the only code change after `31a03ed5` is one walk wait, ESLint clean). Walk step 14 passed in that run (newer-format content refused with 422, nothing stored).
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 0 milestone(s) ticked. (task board waived)

## 2026-10-03

* **Migration**: Moved from `roadmap/DG-60-dialect-compatibility.md` into the OKF planning bundle. The body is unchanged apart from rewritten relative links; the original metadata is preserved at the end of the item.

* **Landed (next-wp batch 1)**: Step 5 frozen-corpus runner `scripts/compat-corpus.mjs` (`pnpm compat:corpus`, optional `--engine` for a prior engine bundle) plus separate CI job `compat-corpus` (commit ab0b84e). Orchestrator re-run: corpus 9/9 pass; runner tests 6/6 pass; agent pnpm check 852/852. Not verified: CI job has not run on GitHub; N-1 compatibility unproven (no retained previous engine artifact exists); exact diagnostic offsets are not frozen in the corpus. Follow-up: duplicated dependency fixture list in runner vs. compatibility test; `--update` rewrites content hashes and is untested.
