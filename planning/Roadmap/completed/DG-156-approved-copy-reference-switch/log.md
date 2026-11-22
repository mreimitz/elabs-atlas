# Switch references to the approved Public copy Update Log

## 2026-11-22

* **Built** (branch `wp/DG-156`, head `557092a9`, base `cab9dda7`): approving a no-target proposal into Public appends one revision per referencing document the author may write. The revision is by the author, with the summary "References moved to the approved Public copy", plus a `publication.copy-switch` audit row naming the approver. Checked inside the approval transaction: stored folder role (the author must still read the folder; Trash refused); group-only and document-grant writers fail closed; documents in the Public area, documents locked by someone else (`FOR UPDATE SKIP LOCKED`), and documents moved between the scan and the lock are held. At most 50 switched of 200 examined, with `truncated` reported. The scan runs on its own read allowance.
* **Review**: wp-reviewer FIX (round 1: read budget drained, inconclusive unit tests), FIX (round 2: private copy switched without the reader check), PASS (round 3).
* **Checks on `557092a9`**: `pnpm gate` exit 0 (261 s). DB suites: `managed-approved-copy-switch` 12/12, plus 7 existing approval suites green. `managed-document-references` fails 5 subtests on the base code too (pre-existing diagnostic-range failures, reported to the supervisor). The remaining reached suites, of 79, go to the supervisor's proof run.
* **Landing**: READY sent to the supervisor, who lands it on main (owner decision 2026-11-22: the supervisor owns merging for the document sessions).
* **Open**: documents already in the Public area are held, not switched (default logged for the owner). Follow-ups: the MCP `proposal_approve` description; a test that trashes through the service; a test of the 200-candidate bound.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 0 milestone(s) ticked. (task board waived)

## 2026-10-17

* **Initialization**: Created roadmap item [item.md](item.md).
