---
type: "Roadmap Item"
title: "Layout plan and report"
description: "Separate layout intent from geometry: a pure plan step that turns authored hints into engine constraints with a per-zone trace, a layout_report MCP tool returning canvas and zone sizes, the quality-harness metrics, the rule trace and deterministic advisories with suggested YAML patches, and spec_guide Layout sections generated from the dialect table."
tags: ["roadmap", "DG-117", "v2", "V2", "P3"]
timestamp: "2026-10-10T19:15:36Z"
status: "done"
deferred_by: "V2 by roadmap boundary (owner decision 2026-10-02); allocated 2026-10-10 from RS-09 in delivery order 1 of 6"
effort: "M (3 days)"
milestone: "V2"
priority: "P3"
release: "v2"
source: "planning/Research/RS-09-layout-intent/outputs/2026-10-10-layout-intent-proposal.md"
---

# Layout plan and report

## Goal

Separate layout intent from geometry: a pure plan step that turns authored hints into engine constraints with a per-zone trace, a layout_report MCP tool returning canvas and zone sizes, the quality-harness metrics, the rule trace and deterministic advisories with suggested YAML patches, and spec_guide Layout sections generated from the dialect table.

## Why it matters

Every later layout item is judged by this report, and an LLM session currently has no layout key documented and no way to read what the layout did short of a screenshot.

## Milestones

- [x] Plan trace for architecture and marketecture with unit coverage
- [x] layout_report tool and diagram_write summary line in managed MCP
- [x] Advisories for peers, label growth and absolute nested direction with patches
- [x] spec_guide Layout sections generated from definitions.ts for both kinds

## Linked research

- [RS-09](/Research/RS-09-layout-intent/topic.md)
