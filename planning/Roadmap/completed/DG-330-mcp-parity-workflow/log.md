# MCP parity workflow Update Log

## 2026-11-12

* **Guidance tests closed (ledger audit 2026-11-12 after the hosted MCP end-to-end review)**: no-ghost-names is met (`managed-mcp-guide.test.mjs`; the skills by `scripts/tests/mcp-skills-hosted.test.mjs`, DG-333, 2026-11-12). The rest moves to DG-333, whose rewrite owns it, as this log said on 2026-11-11: "skill version equals contract version" is DG-333 "Served skill"; the description contract and "the served guide names every hosted tool" are added to DG-333 "One source". Not claimed here.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-07. 0 milestone(s) ticked. (task board waived)

## 2026-11-11

* **Deliverable B landed (Coverage test met; Review and retirement met)**: reviewed `wp/DG-330-b` (round 1 PASS) squashed onto main. `x-managed-mcp.exclusions` (tool contract 1.37.0) accounts for every implemented operation no tool references; `managed-contract.test.mjs` ("hosted MCP coverage") fails on a forgotten, doubled or tool-referenced operation, a missing reason or date, a planned entry whose item is not open, and any change to the pinned unclassified list. Fail-without-fix: removing `getDocumentLock` (builder) and `getViewStats` (reviewer) from both lists fails the test; a classified operation left in the pinned list fails it (lead). The saved Log Analytics queries (per tool and per method) are in docs/managed-mcp.md, unverified against live data; unknown methods are logged only as `other` until DG-333's "No ghost names". Carry-overs done: one item lookup in `complete_roadmap`, five negative `mcp` note rows, DG-335 names the Design area.
* **Lead fixes after the PASS (reviewer's non-blocking findings)**: the five seed families (auth, health, events, api-keys, raw-bytes) now say they come from this item's seed list, not a separate owner answer; the pinned unclassified list must equal the contract's; the PDF export entry notes that DG-335 decides between a link and a raw-bytes exclusion; the KQL filters use `contains`.
* **Owner decision 2026-11-11**: the 33 unclassified operations all go to MCP, planned under DG-335 (logged there, new milestone). The unclassified list is empty.
* **Guidance tests wait for DG-333**: the per-tool description contract overlaps DG-333's "One source" rewrite of every tool description, and the served-guide check needs DG-333's guide facade. The milestone stays open; the item stays active for it.
* **Open follow-ups, not filed**: the coverage test's "open item" check accepts any folder under `planning/Roadmap/`, whatever its status (read `status`, reject `done` and `archived`); the test-weakening audit's comment stripper reads `/*` inside a `//` comment as a block comment (`.claude/hooks/lib/test-weakening.mjs`), which raised a false WEAKENED on this branch.

* **Deliverable A landed (Rule text and Intake milestones met)**: reviewed `wp/DG-330-a`
  (round 1 FIX: PRODUCT.md formatting, story follow-up target, design dispositions, vacuous
  complete-roadmap test; round 2 PASS) squashed onto main. Every active and planned item carries
  an `mcp` disposition; the validator (PROFILE041, PROFILE042), `/new-roadmap --mcp`, the
  reviewer check and the `/complete-roadmap` refusal enforce it. Evidence: `pnpm gate` green on
  the branch rebased on main (118 s), `pnpm planning:check`, `pnpm lint:claude` and
  `pnpm hooks:test` green in review; the refusal test proven fail-without-fix by the reviewer.
  The rebase conflicted only in the frontmatter of the DG-331 and DG-337 items (main's timestamp
  and status kept). Review and retirement stays open for the saved Log Analytics query in
  docs/managed-mcp.md, which deliverable B adds after DG-334 lands; Coverage test and Guidance
  tests are deliverable B.
* **Decision (owner, 2026-11-11)**: the design-area items take the follow-up DG-335 rather than
  `n/a`; DG-335 gained the design-area milestone.
* **Carry-over to deliverable B (non-blocking review findings)**: the early disposition check in
  `complete_roadmap` repeats the item lookup; the note feature lacks negative test rows (a note
  on `n/a` or `in-item`, an unclosed parenthesis); DG-335's title and description do not yet name
  the design area.

## 2026-11-08

* **Initialization**: Created roadmap item [item.md](item.md).
