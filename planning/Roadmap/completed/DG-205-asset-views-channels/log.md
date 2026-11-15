# Asset views event with user and MCP channels Update Log

## 2026-10-24

* **Merged into `wp/collab-1`** (`40ac89bf`, from branch `worktree-agent-aeae496abeec51c2f` at `d3769b7d`, review PASS in round 2) after DG-203: its migration is renumbered `040-asset-views.sql` and the supported schema version is 40; both sides of the shared registration files were kept. Checks on the merged head: `pnpm gate` green except the known nested-worktree repo-scope hook-test artifact; DB suites managed-store, managed-db-roles, managed-backup, managed-comments and managed-asset-views (21/21) green. On the branch earlier: `pnpm check` 5800/0, every DB suite green except the pre-existing managed-mcp subtest 15 (`public_get` timeout, [DG-220](../DG-220-mcp-public-get-test-timeout/item.md)). Open: the browser proof step, not run yet.
* **Initialization**: Created roadmap item [item.md](item.md).
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 5 milestone(s) ticked. (task board waived)
