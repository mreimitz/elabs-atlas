---
type: "Roadmap Item"
title: "Open-source split: callout icons and source pins without an organization"
description: "With a pack that has no illustration icon set, a callout can be written valid (owner decision: icon optional there, or base icons accepted), and the illustration source pins no longer bind core code to one organization's theme files."
tags: ["roadmap", "DG-356"]
timestamp: "2026-11-14T13:46:21Z"
status: "done"
mcp: "in-item"
---

# Open-source split: callout icons and source pins without an organization

## Goal

With a pack that has no illustration icon set, a callout can be written valid (owner decision: icon optional there, or base icons accepted), and the illustration source pins no longer bind core code to one organization's theme files.

## Why it matters

Found in the split's neutral tests and review (DG-351): under the neutral pack every callout icon is refused while the icon is required, so no callout is valid; and core provenance pins hold hashes of the organization pack's theme files, so a fork that edits its theme must edit a core file. Both break the rule that a fork changes pack content only.

## Milestones

- [x] Callout icon rule under a pack without an illustration set (owner decision 2026-11-14: the icon stays required, and the freely licensed base line icons are accepted); hosted contract and MCP guidance updated with it
- [x] Illustration source pins on pack files move into that pack (or pin the active pack), with the provenance self-hash updated and the guard pin refreshed
- [x] The remaining organization words in the illustration kit and authoring files (profiles-v1, icon-core, primitives, solid, svg, tokens; comments and descriptions) are rewritten neutrally, and all seven illustration files leave `guard.pinned`; only the six old migrations stay pinned (owner decision 2026-11-14)
- [x] Acceptance: the tolerances in web-document-contract and story-parts tests are removed and the unit gate passes under both packs

## Linked research

- [RS-30](/Research/RS-30-open-source-split/topic.md)
