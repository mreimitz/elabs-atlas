# Cross-client authoring evaluation and release evidence Update Log

## 2026-12-06

* **Retirement check (lead decision 2026-12-06 under the owner's delegation of 2026-12-06)**: the deterministic parts (frozen benchmark definition, adapters, validators, explicit-review assembler, reference checks, syntax audit) are built and pass in the full gate; Full gate green on 2c50ae7d9 (docs/releases/0.1.0-rc.4/release-note.md, Verification limitations: the exact-tree full gate passed with no failures and stamped that tree). What cannot be proven here moves to DG-456 (G-AZURE and G-DEPLOYMENT): the 192-cell coding and MCP-only comparison, the hosted 24-task guidance benchmark (at least 20 of 24 within two rounds from Claude Code and Claude Desktop, finding appended to docs/findings; moved in from DG-333 on 2026-11-24) and the DG-304 routing evaluation. The harness and frozen task set live in the source repository named in the 2026-11-24 entries of DG-307 and DG-333, not in this checkout. Milestones are reworded and ticked as closed by that move.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-07. 0 milestone(s) ticked. (task board waived)

## 2026-11-24

* **Milestone moved in from DG-333 (supervisor decision 2026-11-24)**: new open milestone "Hosted MCP guidance evaluation": the DC-07 24-task benchmark runs once against the hosted server from Claude Code and Claude Desktop with recorded transcripts, at least 20 of 24 tasks completed within two rounds, finding appended to docs/findings. It moved from [DG-333](/Roadmap/completed/DG-333-mcp-served-guidance/item.md) because this item already owns the frozen benchmark (built in the source repository) and the two-client trials; the Claude Desktop half runs on the owner's machine. Not run yet.

## 2026-11-01

* **Initialization**: Created roadmap item [item.md](item.md).
