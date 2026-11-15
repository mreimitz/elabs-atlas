---
type: "Roadmap Item"
title: "MCP parity workflow"
description: "Every roadmap item that adds or changes a hosted capability states its MCP disposition at intake (reaches MCP in this item, follows in a named item, or is excluded by an owner decision with date and reason), and the planning tool, the reviewer briefs, the contract test and the retirement command enforce that disposition; the API contract carries an explicit MCP exclusion list so that a coverage test can tell a forgotten family from an excluded one."
tags: ["roadmap", "DG-330"]
timestamp: "2026-11-12T14:12:48Z"
status: "done"
depends_on: []
effort: "M (3 days)"
mcp: "in-item"
priority: "P1"
---

# MCP parity workflow

## Goal

Every roadmap item that adds or changes a hosted capability states its MCP disposition at intake (reaches MCP in this item, follows in a named item, or is excluded by an owner decision with date and reason), and the planning tool, the reviewer briefs, the contract test and the retirement command enforce that disposition; the API contract carries an explicit MCP exclusion list so that a coverage test can tell a forgotten family from an excluded one.

## Why it matters

RS-29 found that no rule, template, test, reviewer check or gate asks whether a feature reaches MCP; the UI has such a sentence (one-hosted-ui.md) and MCP has none. 114 of 218 contract operations have no tool, and history shows capability items shipping with zero MCP commits while MCP arrives months later as its own item (DG-82, DG-112, DG-144, DG-211, DG-227, DG-313, DG-314). Owner decision 2026-11-08: the disposition is decided at item intake.

## Milestones

- [x] Rule text: the Working agreement in .claude/CLAUDE.md and .claude/rules/managed-server.md gain one sentence mirroring .claude/rules/one-hosted-ui.md:12 (a new hosted capability reaches MCP in the same item, names its follow-up item, or records an owner exclusion in the contract); the stale statements that MCP is optional or off (PRODUCT.md, planning/Roadmap/plans/current.md, planning/Roadmap/plans/execution-guidance.md) and that the skill is served (RS-22 section 8) are corrected. Check: pnpm lint:claude.
- [x] Intake: the roadmap item template and /new-roadmap gain a required mcp disposition field (in-item, follow-up DG-NN, or excluded with reason and owner decision date); the OKF validator rejects a Roadmap Item without it (same mechanism as the Documentation section rule PROFILE039); every active and planned item receives a disposition in one pass. Check: pnpm planning:check; a fixture item without the field fails the validator.
- [x] Coverage test: scripts/tests/managed-contract.test.mjs asserts that every operationId with x-status implemented is referenced by a tool in x-managed-mcp.tools or listed in a new x-managed-mcp.exclusions entry with reason and decision date. Seed exclusions: auth, health, SSE events, API-key management, raw bytes, announcements (owner 2026-11-03), sharing emails, Markdown folder import (owner 2026-10-27), admin, statistics and feedback (owner 2026-11-08). Locks, inbox, suggestions, history, compare, exports, media and people lookup are listed as planned under DG-335. Check: fail-without-fix proof by removing one operation from both lists.
- [x] Guidance tests: a hosted test asserts the served guide names every hosted tool and that skill version equals the contract version (port of scripts/tests/mcp-guidance.test.mjs:393); the description contract (purpose sentence, when not to use, at least one input example, error list, no name of a tool that does not exist) replaces the length-over-20 check in scripts/tests/managed-mcp.test.mjs. Check: fail-without-fix on one tool.
- [x] Review and retirement: .claude/agents/wp-reviewer.md and the next-wp implementer and reviewer briefs gain the check MCP disposition honoured, and the seam list names server/managed/mcp/tools.mjs, docs/managed-mcp.md and mcp/skills; /complete-roadmap refuses an item whose disposition is unset or whose follow-up item does not exist; the run-log template gains an MCP telemetry line (top slow tools, error share, unused tools, unknown-method count) and docs/managed-mcp.md the saved Log Analytics query. Check: pnpm planning:check, pnpm hooks:test.

## Linked research

- [RS-29](/Research/RS-29-hosted-mcp-review/topic.md)
