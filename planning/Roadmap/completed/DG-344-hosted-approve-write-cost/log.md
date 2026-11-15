# Publish approval and grant add at their write targets Update Log

## 2026-11-12

* **Initialization**: Created roadmap item [item.md](item.md).

* **Landing**: approve and grant add reach their write targets (branch `wp/write-approve`, squashed onto main).
  * Approve (POST proposals/{id}/approve, publish): 153 → 90 statements (passes 90/90/90), enforced at target 115, ceiling 115. The ceiling stays at the target (rule count + max(3, 5 %) gives 95, below the target; the suite asserts ceiling ≥ target, so ceiling = max(rule, target) as for earlier rows). A facts load of a proposal or publication reads the documents its header names as one set (`documents.prefetchRecords`, entry resource only, per transaction, answers equal to the per-item SQL); no access decision is kept between requests and the policy evaluator, epoch and FOR SHARE read are untouched.
  * Grant add (PUT folders/{id}/grants, one grant): 48 → 45 (41/43/45), enforced at 47, ceiling 48. `invitedSelections` runs last inside the precheck read instead of its own transaction; error order (412 If-Match, leaver, invitation errors) unchanged. Side effects: folder create 37 → 34 (ceiling 40), submit 59 → 43 (ceiling 62).
  * New test in managed-write-statement-budget: "the approval's facts are the same with the documents read as a set" (24 loads, set path vs per-item path, deep-equal facts and policy decisions in read and write transactions; 420 vs 816 statements). Fail-without-fix: with the two server files at base it fails ("set 34, per item 34") and the budget rows fail (grant add 48 > 47, approve 153 > 115).
  * Checks on the rebased branch (main bdb2fbca3): `pnpm gate` exit 0 (331 s); DB suites managed-read-differential, managed-write-statement-budget, managed-event-stream all pass (569 s). Builder and reviewer runs: managed-proposal-routes, managed-folder-workflows, managed-invitations, managed-folder-publications, managed-publish-together green.
  * Review: wp-reviewer (opus) PASS round 1. Non-blocking: the differential uses one actor (add a non-reviewer, a foreign-tenant actor and render: true); a proposal load prefetches createdDocumentId even when its branch never reads it.
  * Not this item: managed-review-publication fails at base and with the change alike (its schema-5 upgrade create at line 262 answers store-unavailable before the approval runs); it needs its own fix.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 0 milestone(s) ticked. (task board waived)
