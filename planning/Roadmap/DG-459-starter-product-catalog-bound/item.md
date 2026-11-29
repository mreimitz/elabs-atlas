---
type: "Roadmap Item"
title: "Starter run survives a renamed product that holds its catalog entry"
description: "A starter run completes and writes the design defaults when people renamed a starter product and it still binds the starter's catalog entry."
tags: ["roadmap", "DG-459"]
timestamp: "2026-11-29T08:33:21Z"
status: "planned"
mcp: "n/a: starter delivery on the server, no hosted capability added"
---

# Starter run survives a renamed product that holds its catalog entry

## Goal

A starter run completes and writes the design defaults when people renamed a starter product and it still binds the starter's catalog entry.

## Why it matters

In the fork's production the starter run stopped with 409 product-catalog-bound on every retry after people renamed a Public starter product. The run never completed, so no story design, document designs or theme defaults were written and nobody could create a story.

## Milestones

- [ ] seedStarterProduct treats product-catalog-bound from the create path as an existing product representing the entry, counts it delivered and does not throw; deliverNewStarters does the same
- [ ] Sub-products whose trail names the missing starter slug resolve their parent by catalog reference, or the starter docs state that they are skipped
- [ ] Unit test with fail-without-fix proof, and the managed-starter-content DB suite proves a run with a renamed bound product ends complete with the three design defaults

## Linked research

No linked research yet.

## Source

- Fork handoff from first-edition-atlas, 2026-11-25, relayed 2026-11-29 (notes in that repo, .claude/handoff/elabs-*.md). Upstream pin 168c7a96.
