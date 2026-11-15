---
type: "Roadmap Item"
title: "MCP surface shape: tool groups and facades"
description: "A connecting client receives a default group of about fifteen tools whose tools/list is under 60 KB, can enable named groups, and every new capability arrives as a facade tool with a verb parameter, an output schema and one rich description; existing tool names keep working inside their groups until a published deprecation date (replaced by owner decision 2026-11-11: no deprecation date; each facade removes the family it replaces in the same change, with the contract major bump)."
tags: ["roadmap", "DG-334"]
timestamp: "2026-11-12T14:15:08Z"
status: "done"
depends_on: []
effort: "M (3 days)"
mcp: "in-item"
priority: "P1"
---

# MCP surface shape: tool groups and facades

## Goal

A connecting client receives a default group of about fifteen tools whose tools/list is under 60 KB, can enable named groups, and every new capability arrives as a facade tool with a verb parameter, an output schema and one rich description; existing tool names keep working inside their groups until a published deprecation date (replaced by owner decision 2026-11-11: no deprecation date; each facade removes the family it replaces in the same change, with the contract major bump).

## Why it matters

RS-29: 127 tools in one flat list cost about 246 KB (about 61,000 tokens) before any work, 69 of them were never called in 14 days, shared schema fragments are inlined per tool because the test forbids references, and stories would add seven more. Owner decision 2026-11-08: new entries as facades, groups as the bridge for existing tools.

## Milestones

- [x] Groups: each registry entry carries a group (core, documents, diagrams, catalog, projects, products, comments, admin, stories); tools/list honours a connection parameter and a tools_enable meta tool; the default group is defined and documented. Check: a size test (default tools/list at most 60 KB) and the contract test.
- [x] Schemas: shared fragments become definitions inside each schema (the test ban on references is narrowed to external references); every facade declares an output schema; read-only and destructive annotations are documented per verb. Check: measured size reduction recorded in the item; Claude Code and Claude Desktop verified against the new schemas (moved to DG-123 on 2026-11-11: needs live clients).
- [x] Facade convention: a written rule in docs/managed-mcp.md (verb parameter, one example per verb, error list, output schema); find, guide and story are the first facades; a deprecation calendar names when each existing family folds into a facade and the contract major bump that goes with it. Replaced by owner decision 2026-11-11: no calendar; each facade removes its family in the same change with the major bump. Check: contract test asserts every facade follows the rule.
- [x] Budgets written down: tools/list default under 60 KB, instructions under 8,000 characters, first useful result within three round trips from a cold start; a cold-start test counts the calls of the start guide against a seeded workspace. Check: tests exist and pass. The 8,000-character instructions budget is met by DG-333's rewrite (moved 2026-11-11); the test here holds the interim 20,000 ceiling.

## Linked research

- [RS-29](/Research/RS-29-hosted-mcp-review/topic.md)
