# Reviews modal Update Log

## 2026-10-27

* **Building**: Built on branch `wp/dg-215-reviews-modal` from base 6014b68a. Reviews is one modal (`src/reviews/`), opened from the rail's Reviews entry, every review link (a plain click opens it in place) and the inbox. The old addresses `#m/reviews`, `#m/review/<id>` and `#m/folder-review/<id>` open the modal over the page shown before (Home on a fresh load) and give way to that page's address. The old Reviews, proposal and folder-publication page bodies are removed (`src/managed/folder-publication-review.tsx` deleted, the page body of `src/managed/reviews-view.tsx` removed; its labels, confirmation dialog and reconcile button stay and are reused). `CompareReview` is split into `CompareReviewBody` and the dialog wrapper; the History compare and DG-214's compare steps use the wrapper unchanged.
* **Decision**: Supervisor 2026-10-27 approved: the open-thread count shows in the entry (a tile and "N open" over the threads) and in the Approve confirmation ("1 thread stays open on the published document."). Approving with open threads is allowed; the Decision block says so. Recording the count with the decision is a gap (below).
* **Decision**: Supervisor 2026-10-27 approved: the audience line "v1 was viewed 143 times · 38 people in the last 30 days", the views from `byPublication` of `GET /documents/{id}/views?window=30d` for the proposal's base publication and the people from `uniqueViewers`; hidden when the proposal has no publication to compare with.
* **Decision**: Supervisor 2026-10-27 approved: the filters To review, Mine and Done. A search first reads every remaining page of the filter's lists, then filters them, so it covers every review the person could reach; no new UI beyond the search box. Folder publications keep the existing list of at most 50. In the walk the search found a proposal that was not on the first page within its 60 s limit, so search was not parked.
* **Decision**: Supervisor 2026-10-27 approved: three columns at desktop width (900 px and wider); at phone width one column, the list or the entry with "Back to list"; `DialogShell` size `xl`; Escape closes the topmost layer only (a confirmation first, then the modal).
* **Decision**: Supervisor 2026-10-27 approved: `CompareReview` split into a body and the dialog wrapper; a proposal row falls back to the review's own comparison (the previous Changes / Submitted / Published tabs) when the History compare cannot load, for a new document, and for image documents.
* **Decision**: Supervisor 2026-10-27 approved, on condition of the inventory below: the old Reviews, proposal and folder-publication page bodies are deleted; every action they offered is reachable in the modal, and a walk check was added for each action no existing step covered.
* **Interpretation**: The old addresses are kept (no new `#reviews=` address): the plan does not name one, and every existing link, inbox entry and bookmark keeps working. The rail's Reviews entry is marked current while the modal is open. "My proposals" is now "Mine". The radio label is "Approve and publish" (not "… to Public"): it also publishes to restricted folders. The decision is a choice of radios with the note beside them and a button that opens the existing confirmation, so every confirmation, its etag and idempotency checks are unchanged. The DG-200 page-grid checks now say that Reviews opens over Home's grid. The label tables in `src/reviews/decision-block.tsx` are built on first use, which breaks an import cycle through the shell.
* **Gap**: Done lists proposals only: the server lists only waiting folder publications to a reviewer, so decided folder publications have no list to come from.
* **Gap**: The search reads every page of the current filter's lists only, not of the other two filters.
* **Gap**: No "2nd submission" line: the server does not link a resubmission to the proposal it follows.
* **Gap**: A folder publication's document row shows the exact submitted snapshot, not a comparison; folder publications have no threads column (comments carry a proposal id, not a folder publication id); and the server takes one decision for the whole folder, so there is no per-document decision (per document the reviewer views the snapshot).
* **Gap**: Add comment needs the comparison to have named the changed elements: a Markdown document's block anchors wait for DG-208, and a proposal whose submitted document is a copy of the target offers no anchors.
* **Gap**: The open-thread count is not stored with the decision (no new server field).
* **Gap**: The list's and entry's retry and error states are covered by unit and render tests only, not by a walk step.
* **Fix**: Supervisor 2026-10-27 chose a window-capture Escape listener for the decision confirmation (cause in the item's Findings). New `scripts/tests/decision-escape.test.mjs` renders the confirmation over a dialog: an Escape inside it closes it and no document listener hears it, the modal stays and the window listener goes on close; an Escape from outside is left to the dialogs; with no confirmation open Escape closes the modal. 3/3 pass; with only the window listener removed, 2/3, failing at "no document listener heard the Escape"; restored, 3/3. The walk check is unchanged and every debug probe added while diagnosing it is removed.
* **Restore confirmation**: Supervisor 2026-10-27 asked for the same hook on the compare review's Restore confirmation. It moved into `CompareRestoreConfirm` (`src/history/compare/compare-review.tsx`), which uses `useNestedDialogEscape` through a hidden marker inside the `ConfirmDialog` (it takes no ref); the hook now finds the dialog around the element it is given. Two new cases in the same test: an Escape inside the confirmation closes only it, with the listener added and removed; with no confirmation open, Escape closes the compare review. 5/5 pass; with only the hook call removed, 4/5, failing at "no document listener heard the Escape"; restored, 5/5.
* **Inventory**: Every action of the removed pages, where it is now, and the walk step that runs it. `rv` is `src/managed/reviews-view.tsx` and `fr` is `src/managed/folder-publication-review.tsx`, both at 6014b68a.

| Action | Old file:line | Now in the modal | Walk step |
| --- | --- | --- | --- |
| To review / My proposals tabs | rv:240-241 | Filter tabs To review, Mine, Done | pageGridWalk, reviewWalk, reviewsModalWalk |
| Open a review from the list | rv:329 | List row (a link to the review's address) | reviewWalk, reviewsModalWalk |
| Load more | rv:381 | Load more under the list | reviewsModalWalk |
| Retry a failed list, review or item | rv:283, 296, 376, 475; fr:148, 318 | List alert, entry alert, folder item body | Not in the walk; unit and render tests |
| Back / All reviews | rv:478, 514; fr:153, 185 | The list column beside the entry; Back to list at phone width | reviewsModalWalk |
| Open the created document | rv:544 | Destination link in the entry header | publishToPublicWalk |
| Approve and publish | rv:579 | Decision block, Approve and publish… | reviewWalk, reviewsModalWalk |
| Request changes | rv:585 | Decision block, Request changes… | reviewWalk, reviewsModalWalk |
| Reject with a note | rv:594 | Decision block, Reject… with the note | reviewWalk |
| Withdraw | rv:600 | Decision block (author), Withdraw… | reviewsModalWalk |
| Reconcile a stale proposal | rv:622 | Stale alert in the entry header | reviewWalk |
| Changes / Submitted / Published tabs | rv:732-734 | The document row's fallback review body | reviewWalk |
| Confirmation dialogs | rv:996-1021 | Unchanged, opened by the Decision block | every step above |
| Approve a folder publication | fr:227 | Folder entry Decision block | folderPublishWalk |
| Reject a folder publication | fr:233 | Folder entry Decision block | reviewsModalWalk |
| Withdraw a folder publication | fr:239 | Folder entry Decision block (requester) | reviewsModalWalk |
| Open a document's Public copy | fr:268 | Title link of the folder entry's document row | folderPublishWalk (check added) |
| Open a document's snapshot | fr:289 | Expandable document row | reviewsModalWalk |
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 5 milestone(s) ticked. (task board waived)

## 2026-10-26

* **Release scope**: owner decision 2026-10-26 (about 15:05): never-started items without a release now hold this release, this item among them; Presentations (DG-223 to DG-230) does not. See [the current plan](/Roadmap/plans/current.md), "Release scope (2026-10-26)".

## 2026-10-24

* **Initialization**: Created roadmap item [item.md](item.md).
