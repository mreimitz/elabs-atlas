---
type: "Roadmap Item"
title: "Open-source split: neutral story design, document template and starters"
description: "A fresh install with the neutral pack alone has a story design with slide artwork, a document template and showcase starters (capability tree, marketecture), all built on the default light and dark themes of the shared interface packages; and the snapshot export leaves out the authoring evaluation scripts."
tags: ["roadmap", "DG-357"]
timestamp: "2026-11-14T13:47:04Z"
status: "done"
mcp: "n/a: adds pack content only; no new hosted capability"
---

# Open-source split: neutral story design, document template and starters

## Goal

A fresh install with the neutral pack alone has a story design with slide artwork, a document template and showcase starters (capability tree, marketecture), all built on the default light and dark themes of the shared interface packages; and the snapshot export leaves out the authoring evaluation scripts.

## Why it matters

Without the organization pack those features show nothing in the open repository (cut handoff, open decision 2). Owner decisions 2026-11-14: ship simple neutral versions based on the default theme of the shared interface packages, built here before the cut; leave the evaluation scripts out of the open copy, since their benchmark data and tests stay in this repository.

## Milestones

- [x] Neutral story design with slide artwork in the neutral pack, on the default component theme; story studio and presenter show it with the neutral pack; design review PASS
- [x] Neutral whitepaper-style document template in the neutral pack; document view and published view render it
- [x] Neutral capability-tree and marketecture showcase starters on base catalog ids; they open and render with the neutral pack
- [x] Snapshot export leaves out scripts/evaluate-authoring*.mjs and docs/authoring-evaluation.md (data, not a name in the export script); export test covers it
- [x] Acceptance: unit gate passes under both packs; hosted walk steps for story and documents pass with the neutral pack; organization pack output unchanged

## Linked research

- [RS-30](/Research/RS-30-open-source-split/topic.md)
