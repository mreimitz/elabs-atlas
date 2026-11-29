---
type: "Roadmap Item"
title: "Tests red on main after DG-343 and recent landings"
description: "Every test the fork's handoff of 2026-11-25 found failing on upstream main with the neutral pack passes again, each for a stated reason."
tags: ["roadmap", "DG-461"]
timestamp: "2026-11-29T08:33:24Z"
status: "planned"
mcp: "n/a: test repairs and one review-rule fix, no hosted capability added"
---

# Tests red on main after DG-343 and recent landings

## Goal

Every test the fork's handoff of 2026-11-25 found failing on upstream main with the neutral pack passes again, each for a stated reason.

## Why it matters

Red tests on main hide new breaks and block every proof run; the fork released with them by owner decision.

## Milestones

- [ ] managed-areas: a revision proposed into a second Public folder is accepted again, or the test states the rule; the design fold approves its own proposal of the current head even when someone else proposed the same head (owner decision 2026-11-29: fold anyway)
- [ ] MCP error deep-equal checks in managed-mcp-document-write, managed-mcp-document-lifecycle and managed-story-create compare without idempotencyKey and assert it separately
- [ ] story-envelope has an L-414 lint fixture; managed-revocation-window lists mcp-retries.mjs and restore-services.mjs or gates them; managed-db-roles covers the backup statements; managed-import-history keeps git reading out of the request-serving runtime; gate.test leaf-change share passes
- [ ] managed-auth-routes scopes its session UPDATE to one session; storyStudioMapWalk resets the theme before reading fills

## Linked research

No linked research yet.

## Source

- Fork handoff from first-edition-atlas, 2026-11-25, relayed 2026-11-29 (notes in that repo, .claude/handoff/elabs-*.md). Upstream pin 168c7a96.
