---
type: "Roadmap Item"
title: "Render grants for people in many directory groups"
description: "A person in any number of directory groups can render story PDFs and thumbnails; the render grant seals a digest of their groups instead of the group list."
tags: ["roadmap", "DG-458"]
timestamp: "2026-11-29T08:33:20Z"
status: "planned"
mcp: "n/a: server-internal render grant, no hosted capability added"
---

# Render grants for people in many directory groups

## Goal

A person in any number of directory groups can render story PDFs and thumbnails; the render grant seals a digest of their groups instead of the group list.

## Why it matters

The fork's production refused every story PDF and thumbnail with 413 render-scope-too-large for an owner in 290 groups. The grant sealed every group id and refused more than 64, so in a large tenant most staff cannot render.

## Milestones

- [ ] The grant carries a SHA-256 digest of the actor's group ids (claims version 2, version 1 refused); verify admits only when the rechecked credential row's eligibility groups hash to that digest, and runs the route with those groups
- [ ] Minting no longer limits group count; the read limit binds before the size limit; API-key getValid selects eligibility_group_ids, and rememberedValidKey answers it too
- [ ] Unit and PostgreSQL tests: 290 groups mint, verify and read (session and API key), changed stored groups refuse with 401, every grant within the read limit fits; each fails on the old code; docs/managed-policy.md states the new contract

## Linked research

No linked research yet.

## Source

- Fork handoff from first-edition-atlas, 2026-11-25, relayed 2026-11-29 (notes in that repo, .claude/handoff/elabs-*.md). Upstream pin 168c7a96.
