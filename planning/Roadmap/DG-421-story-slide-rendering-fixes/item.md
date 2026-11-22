---
type: "Roadmap Item"
title: "Story slide rendering fixes: tables, product cards, kicker, grid type scale"
description: "Markdown tables render on story slides, product cards resolve in document-excerpt scenes, the section kicker flows below a long title, and a type-scale class on a grid wrapper behaves as documented (RS-36 contract B8 to B11)."
tags: ["roadmap", "DG-421"]
timestamp: "2026-11-22T16:56:28Z"
status: "planned"
mcp: "n/a: fixes existing rendering of stories; no new capability"
---

# Story slide rendering fixes: tables, product cards, kicker, grid type scale

## Goal

Markdown tables render on story slides, product cards resolve in document-excerpt scenes, the section kicker flows below a long title, and a type-scale class on a grid wrapper behaves as documented (RS-36 contract B8 to B11).

## Why it matters

Authors rebuilding a slide deck see raw pipes instead of tables, stuck placeholders that push content off the slide, and a kicker printed over the title, so the slides cannot be presented.

## Milestones

- [ ] Markdown table on a content-region slide renders as a table, with a test that fails without the fix
- [ ] product card in a document-excerpt scene resolves, with a test that fails without the fix
- [ ] section kicker flows below a three-line title, with a test that fails without the fix
- [ ] grid wrapper type-scale behaviour decided, implemented or documented, with a test

## Linked research

- [RS-36](/Research/RS-36-deck-fidelity-base-features/topic.md)
