---
type: "Roadmap Item"
title: "MCP call cost and refusal codes"
description: "A hosted MCP read completes in one transaction with one API-key check, the recommended discovery calls finish well inside the call budget, a read-budget refusal is distinguishable from a rate limit and names what to narrow, and work stops when a call times out."
tags: ["roadmap", "DG-332"]
timestamp: "2026-11-12T14:17:17Z"
status: "done"
depends_on: []
effort: "M (3 days)"
mcp: "in-item"
priority: "P1"
---

# MCP call cost and refusal codes

## Goal

A hosted MCP read completes in one transaction with one API-key check, the recommended discovery calls finish well inside the call budget, a read-budget refusal is distinguishable from a rate limit and names what to narrow, and work stops when a call times out.

## Why it matters

RS-29 production telemetry (14 days to 2026-11-07): workspace_tree and component_list at p50 about 11 s (the call budget), diagram_write and product writes 6 to 9 s, image_create failing 22 percent with capacity-exceeded; each call still runs 300 to 470 statements at about 2.2 ms. Three different failures (limiter, folderMembers read budget re-charged per load, image download) share one error text, so clients retry into the same failure. The once-per-request API-key recheck exists only on a worktree branch (eab6eb186).

## Milestones

- [x] One check, one transaction: the API key and subject are rechecked once per request (review and land the worktree commit eab6eb186 or an equivalent); validate, layout, flatten and the reference_search catalog phase run in one read transaction. Check: scripts/integration/managed-mcp-call-cost.test.mjs caps lowered (workspace_tree at most 200, diagram_read at most 250, layout_report at most 250) and subject read once per call.
- [x] Read budget: folderMembers is charged once per distinct folder per request; a read-budget refusal gets its own code (read-budget) with advice naming the folder chain; capacity-exceeded is reserved for the limiter and always carries Retry-After; image download limits get their own code. Check: the folderMembers repro in scripts/integration/managed-facts-reads.test.mjs passes with Public chains loaded several times; fail-without-fix proof.
- [x] Folder roles: the per-actor role map is cached for a short process TTL keyed by policy epoch and invalidated on grant change. Check: search statement count; a negative test that a revoked grant is honoured at once.
- [x] Timeouts and walks: an abort signal reaches the service context so a timed-out answer stops database work and frees its in-flight slot; component_list uses a kind-filtered candidate query with batched summaries instead of up to 30 listing pages; statement caps exist for reference_search, catalog_search, document_read, document_read_flattened and component_list. Check: integration tests.
- [x] Evidence after release: workspace_tree, component_list and diagram_write p50 under 3 s and image_create error share under 2 percent over 14 days, recorded in the run log; live-only confirmation moves to DG-123.

## Linked research

- [RS-29](/Research/RS-29-hosted-mcp-review/topic.md)
