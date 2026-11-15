# DG-77 log

## 2026-10-24

* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 0 milestone(s) ticked. (task board waived)

## 2026-10-10

* **Landed (next-wp v1 close-out)**: Timeline UI (history panel with grouped autosaves, compare, preview and restore), merged as d9762ec5; the browser walk passed 207/207 afterwards. The 412-vs-409 follow-up is resolved: a stale `expectedRevisionId` under a current If-Match is now 409 on save, restore, reconcile and linkComponent, and 412 stays for a stale If-Match (commit 21244615, merged with DG-76 as 419bd70c). Open: readers have no published-history screen (proved through the API only); the MCP precondition hint wording still describes the old status.

* **Assessment (next-wp v1 close-out)**: Stays active; the open steps are now listed under "Remaining work (2026-10-10)" in the item. The MCP tool text now says a stale `expectedRevisionId` is a 409 conflict and a stale etag is precondition-failed (commit `4e7809b0`).

## 2026-10-05

* **Wording (2026-10-05)**: The item text now reflects later owner decisions (and no longer says "Planning only"); the scope is otherwise unchanged. An independent read-only assessment against its acceptance found it not complete; it stays `active`.

## 2026-10-03

* **Migration**: Moved from `roadmap/DG-77-version-history-compare-restore.md` into the OKF planning bundle. The body is unchanged apart from rewritten relative links; the original metadata is preserved at the end of the item.

## 2026-10-03

* **Owner decision (next-wp batch 4)**: Restoring an older version of a published shared diagram makes it the working draft only; readers keep the published version until the author submits it through the normal proposal and approval flow. No automatic proposal is created. This refines step 4 ("restore shared published content by creating a new approval proposal"): the proposal is the author's explicit next step, and old revisions are never rewritten.

* **Landed (next-wp batch 4)**: Route module `server/managed/routes/history.mjs` (compareRevisions, getRevisionSnapshot, restoreRevision) with `historyAdapter`, implemented but not yet mounted (registration and contract flip run in the batch's solo wiring step). Restore appends a revision with restore provenance; for published shared content it changes only the working draft (owner decision). Commits 39476ed..ba463a8 plus suite registration, merged to main. Independent security review: one low-medium leak (compare answered 503 instead of 404 for another document's revision already in the target's closure, revealing a pin) fixed in round 1 in `facts.mjs` for caller-chosen IDs, with a regression test proven to fail on the old code. Orchestrator gates on the branch merged with main: pnpm check exit 0 (988/988); node scripts/test-managed-db.mjs exit 0 (15 suites, 0 fail); Prettier clean. Not verified: through `createManagedServer` (unmounted), browser UI. Open: timeline UI, structured diff presentation, stale `expectedRevisionId` 412 vs contract 409, per-user rate limiting of compare.

* **Mounted (next-wp batch 4)**: compareRevisions, getRevisionSnapshot and restoreRevision are live on the managed server (composition wires `historyAdapter` over the shared service instances; contract `x-status: implemented`; integration through `createManagedServer`). Commit 1c1f18c..8f3525d, merged to main. Orchestrator gates on the branch merged with main: pnpm check exit 0 (1037/1037); node scripts/test-managed-db.mjs exit 0 (18 suites, 0 fail); build:managed, image:managed, smoke:managed exit 0; Prettier clean. Steps 1 (timeline UI), 2 (presentation and previews), 3 (renderer/visual reproduction) and 5 (large histories at volume) remain open, plus the 412-vs-409 contract follow-up.
