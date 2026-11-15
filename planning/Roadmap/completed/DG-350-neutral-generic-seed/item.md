---
type: "Roadmap Item"
title: "Open-source split 3: neutral Generic seed on Lucide icons"
description: "The base seed holds the 132 plain-named Generic entries with their ids on Lucide icons; the organization pack overrides their artwork and adds the 439 qds- entries, the organization product catalog and the 16 the organization-derived decorations."
tags: ["roadmap", "DG-350"]
timestamp: "2026-11-14T04:39:41Z"
status: "done"
mcp: "n/a: seed content change; catalog tools unchanged, no new hosted capability"
---

# Open-source split 3: neutral Generic seed on Lucide icons

## Goal

The base seed holds the 132 plain-named Generic entries with their ids on Lucide icons; the organization pack overrides their artwork and adds the 439 qds- entries, the organization product catalog and the 16 the organization-derived decorations.

## Why it matters

Atlas becomes an open platform: a neutral repository (elabs-atlas) is the main place of development and the source repository becomes a fork that adds one organization pack. A fork changes theme and seed content only, never code (RS-30 plan, owner approval 2026-11-14). The open version needs a usable Generic catalog that carries no the organization artwork, while the organization production must look exactly as today.

## Milestones

- [x] Base seed: 132 plain-named Generic entries, ids unchanged, each on a Lucide icon
- [x] organization pack: per-id artwork overrides for the 132, plus the 439 qds- entries, the organization product catalog and the 16 decorations
- [x] THIRD_PARTY_ICONS.md internal-use ruling replaced by a notice listing source, version and licence per icon set
- [x] Acceptance check (plan section 6, phase 3): with the organization pack, catalog output and rendered diagrams are identical to today, proven with the existing baselines

## Linked research

- [RS-30](/Research/RS-30-open-source-split/topic.md)
