# Line-level review diffs Update Log

## 2026-11-22

* **Landed**: reviewer round 1 FIX (adversarial test did not prove the line shape; an old-shape test passed without the fix), round 2 PASS. `pnpm gate` exit 0 after 640 s (reviewer); DB suites managed-mcp, managed-history-routes, managed-proposal-routes, managed-document-kind, managed-content-workflows, managed-facts-reads, managed-document-reference-policy exit 0 after 815 s; walk steps reviewsModalWalk, reviewWalk, compareReviewWalk, designReviewWalk, documentDesignEditorWalk, sourceUpdateWalk, researchBundleWalk: 251 of 252 checks, the DG-362 checks in reviewsModalWalk and documentDesignEditorWalk pass. The one failure (researchBundleWalk: the saved outline has no `design:` line) fails the same way on main c9ceda76 and is not this change.
* **Built**: The proposal and history diff stays one whole-file unified hunk (the shape every reader and every older diff has), but unchanged lines are now context and changed lines are removed then added, so a one-line change reads as one line and the review's line tile reads "+1 / −0" for one added line. The edit script (`server/managed/line-diff.mjs`) is bounded: lines interned, common head and tail trimmed, Myers O(ND) with at most 1000 edits and 20,000,000 steps; past either cap the changed middle is written as a replacement between the common head and tail, still exact. Both texts rebuild byte for byte (2,000 random cases with CR, BOM, marker-like lines and open last lines, each also checked minimal against an LCS); ~1.8 MB adversarial inputs compare in under 300 ms. The review's line counter no longer skips a changed line that reads like a file line ("-- x"). MCP reads the same service as the browser (`proposals.getReview`, `history_compare`), so no MCP change; the `mcp:` field holds. Checks added: a reviewsModalWalk check and a managed-mcp DB-suite assertion, both for the lead to run. Branch `wp/DG-362-diffs`.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 0 milestone(s) ticked. (task board waived)

## 2026-11-20

* **Initialization**: Created roadmap item [item.md](item.md).
