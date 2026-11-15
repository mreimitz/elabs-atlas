# DG-76 log

## 2026-10-10

* **Landed (next-wp v1 close-out)**: Server side of steps 2 and 5. Reviewers list proposals they may decide on (`listProposals` `view=reviewable`, narrowed by `proposal.read`); the library list takes `folderId` and `query` filters. A stale approval is 409 `stale-base`; the author reconciles a stale proposal into a new private revision through a pure structural three-way YAML merge (`server/managed/three-way-merge.mjs`, `server/managed/reconcile-services.mjs`), with conflicts returned as `{path, base, ours, theirs}`, unmergeable input reported as a root conflict, `__proto__` and number/string key collisions handled, and combined merge input capped at 2,000,000 bytes (413). The catalog routes' local-operation-inventory statuses were corrected in the same seam (the DG-108 follow-up). Commits 4c342301..f23f3a89, merged into `wp/v1-closeout` as 419bd70c after one read-only review round (six findings, all fixed). Agent gates: pnpm check 3112 pass, 0 fail; Prettier clean; database suites proposal-routes 19/19, review-publication 20/20, history-routes 8/8, content-workflows 28/28, write-routes 9/9; `--mcp-only` 46 !== 45 tool count is pre-existing. Open: the browser journey (reviewer list, decision, self-approval, stale and reconcile UI) is in progress; the 2 MB cap is an owner decision still to confirm; a YAML `.nan` value produces a spurious conflict.

* **Landed (next-wp v1 close-out)**: Review screen: reviewers can request changes, the reviewable list no longer falls back to the author's own list, a stale decision shows a 409 message, and authors reconcile a stale proposal against the current head in a three-way view (`src/managed/reviews-view.tsx`, new `proposal-reconcile.tsx` and `proposal-reconcile-model.ts`; tests in `scripts/tests/managed-proposal-reconcile.test.mjs`; browser walk step 13). Merge `f523db33`.

* **Owner decision (2026-10-10)**: The 2 MB size limit on a reconcile request stays; a larger request is refused with 413.

* **Gates before retirement (next-wp v1 close-out)**: `pnpm check` (3,151 tests pass, 0 fail) and `pnpm format:check` at `31a03ed5`; full `node scripts/test-managed-db.mjs` 362/362 at `31a03ed5`; browser walk `scripts/tests/managed-e2e-browser.mjs` 280/280 at `30ce4ec1` (the only code change after `31a03ed5` is one walk wait, ESLint clean). Walk step 13 passed in that run: the review shows what changed with Approve, Request changes and Reject, the self-approved version lists author and approver, a stale proposal cannot be approved and is reconciled. The `.nan` false conflict in the three-way merge is fixed (`78589054`).
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 0 milestone(s) ticked. (task board waived)

## 2026-10-05

* **Wording (2026-10-05)**: The item text now reflects later owner decisions (and no longer says "Planning only"); the scope is otherwise unchanged. An independent read-only assessment against its acceptance found it not complete; it stays `active`.

## 2026-10-03

* **Migration**: Moved from `roadmap/DG-76-proposal-approval-publication.md` into the OKF planning bundle. The body is unchanged apart from rewritten relative links; the original metadata is preserved at the end of the item.

## 2026-10-03

* **Landed (next-wp batch 5)**: Route module `server/managed/routes/proposals.mjs` (submit, get, decide, approve with Idempotency-Key, review, publications, published document, publication snapshot, proposal snapshot, `listProposals` view=mine, `listLibrary` without filters) with `proposalAdapter`, implemented but not yet mounted; a read `proposal()` in review-services supplies the ETag clients need before decide/approve. Commits faf3c05..b606242, merged to main. Independent security review: approval wrapper, idempotency (per actor, fingerprinted, replay re-authorized), self-approval after losing folder access, ETag order and cursors clean; one medium (publication history distinguished unreadable from unknown documents) fixed in round 1 by authorizing the document before the scan, with a negative-control test. Orchestrator gates on the branch merged with main: pnpm check exit 0 (1054/1054); full DB suites plus the proposal suite (temporary runner) exit 0; Prettier clean. Open: `view=reviewable` and library filters need service support; registration and contract flip run in the batch's wiring step.

* **Owner decision (next-wp batch 5)**: Change requests (proposals) belong to a diagram's review history. When a diagram moves to another folder, its new reviewers (the destination's folder owners) may see all of its earlier proposals, open or closed, including withdrawn or rejected ones. A move is therefore not blocked by other people's proposals; it is still blocked by other people's unpublished drafts in the document's own history.

* **Mounted (next-wp batch 5)**: Proposal and publication operations are live on the managed server (seam merge; contract flipped; integration through `createManagedServer`); `listProposals` view=reviewable and `listLibrary` filters still refused (400).
