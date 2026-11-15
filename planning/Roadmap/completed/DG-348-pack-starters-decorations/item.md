---
type: "Roadmap Item"
title: "Open-source split 2c: starter content and decorations through the pack"
description: "Starters, templates, examples, components and document decorations that belong to the organization organization are read from the pack; the base keeps only neutral ones."
tags: ["roadmap", "DG-348"]
timestamp: "2026-11-14T03:55:40Z"
status: "done"
mcp: "n/a: existing content is seeded from a new location; no new hosted capability"
---

# Open-source split 2c: starter content and decorations through the pack

## Goal

Starters, templates, examples, components and document decorations that belong to the organization organization are read from the pack; the base keeps only neutral ones.

## Why it matters

Atlas becomes an open platform: a neutral repository (elabs-atlas) is the main place of development and the source repository becomes a fork that adds one organization pack. A fork changes theme and seed content only, never code (RS-30 plan, owner approval 2026-11-14). Starter content and slide-master decorations are organization brand material that must not reach the open repository.

## Milestones

- [x] The 16 the organization-derived decorations and their artwork live under pack/; the 9 neutral ones stay in the base, ids unchanged
- [x] the organization starters, templates, examples and components live under pack/ and are seeded through the loader
- [x] Acceptance check (plan section 6, phase 2): the app starts with the neutral pack and with the organization pack; seeded content with the organization pack is unchanged

## Linked research

- [RS-30](/Research/RS-30-open-source-split/topic.md)
