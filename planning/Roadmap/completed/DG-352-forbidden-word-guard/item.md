---
type: "Roadmap Item"
title: "Open-source split 5: forbidden-word guard in the gate"
description: "A gate check fails on forbidden words (the organization, Data Integration, source, the tenant and subscription names) in any tracked file outside pack/, planning/, docs/findings/ and docs/releases/."
tags: ["roadmap", "DG-352"]
timestamp: "2026-11-14T08:53:28Z"
status: "done"
mcp: "n/a: repository check only, no hosted capability"
---

# Open-source split 5: forbidden-word guard in the gate

## Goal

A gate check fails on forbidden words (the organization, Data Integration, source, the tenant and subscription names) in any tracked file outside pack/, planning/, docs/findings/ and docs/releases/.

## Why it matters

Atlas becomes an open platform: a neutral repository (elabs-atlas) is the main place of development and the source repository becomes a fork that adds one organization pack. A fork changes theme and seed content only, never code (RS-30 plan, owner approval 2026-11-14). Without a guard, new work landing on main puts organization specifics back into the core.

## Milestones

- [x] Guard script wired into pnpm gate, with the word list and the allowed folders in one place
- [x] Acceptance check (plan section 6, phase 5): zero hits on main; a planted hit fails the gate

## Linked research

- [RS-30](/Research/RS-30-open-source-split/topic.md)
