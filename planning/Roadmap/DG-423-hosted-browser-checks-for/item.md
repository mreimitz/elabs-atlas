---
type: "Roadmap Item"
title: "Hosted browser checks for the deck fidelity features"
description: "The hosted end-to-end browser script checks the user-visible deck fidelity features: a dark-canvas diagram with theme fills, dashed outlines, a two-way arrow and a legend in a document and on a story slide; a story slide with design tokens, outline classes, arrow utilities and an icon in slide HTML; and the four slide rendering fixes (table, excerpt product card, section kicker, grid type scale)."
tags: ["roadmap", "DG-423"]
timestamp: "2026-11-22T18:11:05Z"
status: "planned"
mcp: "n/a: test coverage for features already reachable over MCP; no new capability"
---

# Hosted browser checks for the deck fidelity features

## Goal

The hosted end-to-end browser script checks the user-visible deck fidelity features: a dark-canvas diagram with theme fills, dashed outlines, a two-way arrow and a legend in a document and on a story slide; a story slide with design tokens, outline classes, arrow utilities and an icon in slide HTML; and the four slide rendering fixes (table, excerpt product card, section kicker, grid type scale).

## Why it matters

DG-415 to DG-421 shipped with unit tests and one manual browser check; the one-hosted-UI rule asks every new user-visible hosted feature for a check in the hosted browser proof, so a regression would otherwise go unseen.

## Milestones

- [ ] checks in scripts/tests/managed-e2e-browser.mjs for the dark-canvas diagram in a document and on a story slide
- [ ] checks for the story slide classes (tokens, outlines, arrows, HTML icon) and the four rendering fixes

## Linked research

- [RS-36](/Research/RS-36-deck-fidelity-base-features/topic.md)
