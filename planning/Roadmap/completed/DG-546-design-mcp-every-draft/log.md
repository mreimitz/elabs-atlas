# Design MCP works on every draft Update Log

## 2026-12-07

* **Built**: design drafts are written over MCP whenever the caller owns them, a brand-new theme, story design or document design included, with one write verb and a dry run. New drafts stay shared in Personal.
* **Approval stays in the browser** (owner decision 2026-12-05): `proposal_approve` over MCP refuses a theme, a story design and a document design.
* **Fixed in review**: the refusal did not reach a brand-new design, because its proposal names no document and the check asked the documents for their kind. It now uses the kind the proposal records, for every decision; an approval without a known kind is refused. A new story or story design proposed into a folder is now also left to a person for review and withdrawal, as `docs/managed-mcp.md` already said.
* **Proof**: 2004 unit tests in 135 files. On the commit that also holds [DG-571](/Roadmap/completed/DG-571-document-design-print-roles/item.md): DB suites `managed-mcp-design-area`, `managed-mcp` and `hosted-design-review`, 65 of 65, and walk steps `designReviewWalk` and `documentPrintRolesWalk`, 100 of 100 checks. After the review fix: DB suites `managed-mcp-design-area`, `managed-mcp`, `managed-mcp-comment-proposal-access` and `managed-mcp-document-lifecycle`, 66 of 66.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-07. 0 milestone(s) ticked. (task board waived)
* **Fixed after completion**: a story design inside a folder could still reach everyone over MCP, because publishing the folder published its copy. `folder_publish` at once and `folder_publication_approve` now refuse a new or changed story design and leave it to a person in Atlas (or leave it out with `leaveOut`); a request may still be filed, and the browser is unchanged. `folder_publish_preview`, which had failed for every folder over MCP (a read call carried no request ID), works and names the designs that need a person. Proof: the DB suite `managed-mcp-folder-designs`.

## 2026-12-05

* **Initialization**: Created roadmap item [item.md](item.md).
