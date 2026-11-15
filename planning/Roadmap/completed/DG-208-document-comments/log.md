# Comments on documents: text, block, chart and embed anchors Update Log

## 2026-10-27

* **Owner decisions**: nine design questions from the first build answered by the owner and recorded under Decisions in [item.md](item.md); the two-charts ambiguity moved to [DG-268](../../DG-268-document-chart-comment-identity/item.md).
* **Owner decisions, second round**: points 10 to 15 under Decisions in [item.md](item.md); marks in the remaining views moved to [DG-271](../DG-271-document-comment-marks-every-view/item.md) (DG-269 and DG-270 are held by other branches).
* **Blocked-by satisfied**: the DG-194 bubble toolbar is on main (6e9eda57), so Add comment went into that toolbar as planned.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 6 milestone(s) ticked. (task board waived)

## 2026-10-24

* **Note from DG-203 review**: when this item registers text, block, chart or embed anchors, decide per kind whether an editor's draft-access re-attach may move the reader copy. Today `comment-services.mjs` (re-attach) keeps the reader copy only for `rect` and moves it for every other kind; the contract allows it only for element and story step. Prefer an allow-list (element, story) so a new kind stays put unless opted in.
* **Initialization**: Created roadmap item [item.md](item.md).
