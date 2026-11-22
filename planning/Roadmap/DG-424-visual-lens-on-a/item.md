---
type: "Roadmap Item"
title: "Visual lens on a diagram kind without one draws the technical lens in documents"
description: "A document embed that asks for lens=visual on a diagram kind with only one look (a marketecture, for example) draws that kind's technical lens, as story scenes and studio cards already do, instead of a placeholder card with the note that the kind has no visual lens."
tags: ["roadmap", "DG-424"]
timestamp: "2026-11-22T18:16:47Z"
status: "planned"
mcp: "n/a: fixes existing document rendering; no new capability"
---

# Visual lens on a diagram kind without one draws the technical lens in documents

## Goal

A document embed that asks for lens=visual on a diagram kind with only one look (a marketecture, for example) draws that kind's technical lens, as story scenes and studio cards already do, instead of a placeholder card with the note that the kind has no visual lens.

## Why it matters

The embed validates and the same lens renders on a story slide, so authors see the document and story paths disagree and get an empty card with no way to fix it.

## Milestones

- [ ] reproduced on the hosted dev server with a screenshot
- [ ] document embeds (page, web frame and lightbox) fall back to the technical lens for kinds without a visual one; a step with lens=visual keeps its note; test that fails without the fix
- [ ] screenshot of the fixed embed

## Linked research

- [RS-36](/Research/RS-36-deck-fidelity-base-features/topic.md)
