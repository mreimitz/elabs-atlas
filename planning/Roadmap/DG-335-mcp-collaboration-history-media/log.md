# MCP coverage for collaboration, history and media Update Log

## 2026-11-23

* **Collaboration facade landed separately** (supervisor direction: each deliverable lands on its own): the `lock`, `thread` and `inbox` facades in group `comments`, the tool error codes `locked` and `suggestion-stale`, and the `locks`, `suggestions` and `inbox` families move from planned to covered. MCP contract `3.17.0` (after DG-386's `3.16.0`); the HTTP API version is unchanged. The inbox services admit a personal API key only through the MCP inbox adapter; `/api/v1/me/inbox` stays browser-session only. Reviewer (opus) round 1: FIX for five stale `3.16.0` mentions in `docs/managed-mcp.md`, fixed and checked by the lead; the API-key admission tests moved to `scripts/tests/managed-inbox-api-key.test.mjs` with fail-without-fix proof. `pnpm gate` exit 0 in 636 s; DB suites managed-mcp-collaboration 9/9 and managed-inbox 15/15. Next: the history facade.
* **Started** (next-wp run 2026-11-23 (8), base `8c5b30fc`): the item is built as serial deliverables on `wp/DG-335`, one per milestone, because every one touches the shared seams (the contract, the tool registry, `docs/managed-mcp.md`, the guide). First: the collaboration facade.

## 2026-11-12

* **Owner decision 2026-11-12 (hosted MCP end-to-end review)**: exported files stay in the browser. The `exports` family (`createExportRecord`, `createStoryPdf`) leaves this item and is excluded in the contract (`3.1.0`); the History facade milestone no longer carries the export request and record. Catalog curation and the person's profile and avatar are excluded by the same decision. Review: `docs/findings/2026-11-12-mcp-end-to-end-review.md`; the server work it found is DG-343.

## 2026-11-11

* **Owner decision 2026-11-11 (during DG-330 deliverable B)**: the 33 implemented operations that had neither a tool, an owner exclusion nor a planning item go to MCP, all of them, under this item ("Give AI all of them"). New milestone "Remaining operations"; the contract lists them as `planned` entries under DG-335 with the decision in their `note`.
* **Decision**: Owner decision 2026-11-11: the design area's MCP reach folds into DG-335 (asked during next-wp run 2026-11-11).

## 2026-11-08

* **Initialization**: Created roadmap item [item.md](item.md).
