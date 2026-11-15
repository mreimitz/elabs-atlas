# MCP comment tools Update Log

## 2026-10-26

* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-07. 0 milestone(s) ticked. (task board waived)

## 2026-10-25

* **Milestone audit against main** (`9e557172`): all three milestones ticked. Evidence: DB suite managed-mcp-comments 7/7 (`tools/list` with the seven schemas, Reader create stored `via = mcp`, owner list and resolve after a fix, Reader refused on someone else's thread, outsider gets the `diagram_read` refusal); the four steps run alone with `--only keysWalk,compareReviewWalk,contextMenuWalk,draftLockWalk` on a throwaway hosted server from `9e557172`: 117/117 checks passed, `keysWalk` check "comment_create makes a thread her browser shows under Bea's own name, with no channel badge". `comment_read` and `comment_reopen` take the default cost of 1. Fixed: the contract's comments section no longer says there is no MCP tool. Not done: "resolved by <owner>" in the Reader's inbox, which needs DG-210; the no-badge check reads the browser's API, since no comment screen exists before DG-207.

## 2026-10-24

* **Initialization**: Created roadmap item [item.md](item.md).
* **Merged into `wp/collab-1`** (`01486309`, from branch `wp/DG-211-mcp-comments` at `e4de4abe`, review PASS in round 3): seven MCP comment tools (`server/managed/mcp/comment-tools.mjs`) acting as the key's person with `via = mcp`, the same refusal as `diagram_read` for an asset the key's person cannot read, closed input schemas, a body limit of the comment routes' 64 KiB plus the envelope, and one walk step ("Comment written by her assistant (e2e)"). No migration. Checks: lead's DB runs of managed-mcp-comments 7/7 at `c31d5559`, `477d5697` and `e4de4abe`; managed-mcp failed only on subtest 15 ([DG-220](../DG-220-mcp-public-get-test-timeout/item.md)). On the merged head: `pnpm gate` 733 s, green except the known hook-test and swimlane timing artifacts. Open: the resolve notification in the Reader's inbox needs [DG-210](../DG-210-comment-notifications/item.md); the item stays active. Non-blocking: the suspension transaction in the DB test has no rollback on failure.
