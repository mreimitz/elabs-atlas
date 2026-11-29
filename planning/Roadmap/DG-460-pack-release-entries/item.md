---
type: "Roadmap Item"
title: "An organization pack adds its own release entries"
description: "A pack can add whole release entries, with fixedFeedback, to Settings About; they merge with the core history newest first and a pack entry wins over a core entry of the same version."
tags: ["roadmap", "DG-460"]
timestamp: "2026-11-29T08:33:23Z"
status: "planned"
mcp: "n/a: pack wording and settings page, no hosted capability added"
---

# An organization pack adds its own release entries

## Goal

A pack can add whole release entries, with fixedFeedback, to Settings About; they merge with the core history newest first and a pack entry wins over a core entry of the same version.

## Why it matters

A fork that releases to its own production cannot record its releases or mark fixed feedback without editing the shared release-notes file, so the fork owns that file today and fails its fork-difference check.

## Milestones

- [ ] product.releaseNotes accepts { entries, texts } as well as the current object form; entries pass the same shape and wording checks as core entries and merge newest first by date then version
- [ ] First start marks a pack entry's fixedFeedback fixed, as for core entries; tests prove both
- [ ] docs/organization-pack.md (Wording) documents the form, the pack contract version stays, and /release step 1a tells a fork to write its entry into the pack file

## Linked research

No linked research yet.

## Source

- Fork handoff from first-edition-atlas, 2026-11-25, relayed 2026-11-29 (notes in that repo, .claude/handoff/elabs-*.md). Upstream pin 168c7a96.
