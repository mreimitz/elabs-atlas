---
type: "Roadmap Item"
title: "Marketecture: a two-way arrow between neighbours keeps a minimum length"
description: "A two-way arrow between two adjacent regions or tiles is drawn long enough that both heads and a line between them read, instead of two overlapping heads in a 16 px gap."
tags: ["roadmap", "DG-427"]
timestamp: "2026-11-22T21:49:30Z"
status: "planned"
mcp: "n/a: layout only; no hosted capability, tool, argument or result changes"
---

# Marketecture: a two-way arrow between neighbours keeps a minimum length

## Goal

A two-way arrow between two adjacent regions or tiles is drawn long enough that both heads and a line between them read, instead of two overlapping heads in a 16 px gap.

## Why it matters

Between adjacent rows a two-way arrow spans only the 12-16 px sibling gap, less than its two 9 px heads, so the heads overlap and the arrow reads as a blot on every deck slide that uses one.

## Milestones

- [ ] A two-way arrow (labelled or not) between adjacent siblings of a row or column region is at least 40 px long: the gap it crosses widens to fit, counting the padding between each end and that gap; a pinned gaps entry stays as written
- [ ] One-way arrows, channel arrows, grids and arrows that are not between adjacent siblings lay out exactly as before
- [ ] The editor canvas and the published viewer share the one layout, so both draw the same length; a unit test with fail-without-fix proof

## Linked research

No linked research yet.
