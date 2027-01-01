---
type: "Roadmap Item"
title: "Diagram tool set for the shared toolbar shell"
description: "The diagram page's toolbar shell carries the full diagram tool set decided with the on-canvas editing work (owner decision 2026-10-10): element and connector insertion with the catalog, selection actions, layout intents, lenses, stories and present mode, with the floating presentation over a selected element."
tags: ["roadmap", "DG-164", "v2", "V2", "documents", "editor"]
timestamp: "2026-12-19T15:26:18Z"
status: "active"
milestone: "Now"
release: "v2"
depends_on: ["DG-158"]
mcp: "n/a: toolbar UI, no new capability"
---

# Diagram tool set for the shared toolbar shell

## Goal

The diagram page's toolbar shell carries the full diagram tool set decided with the on-canvas editing work (owner decision 2026-10-10): element and connector insertion with the catalog, selection actions, layout intents, lenses, stories and present mode, with the floating presentation over a selected element.

## Why it matters

Owner decision 2026-10-17 (RS-12 D3): the shell ships first with a minimal set; the full diagram set is defined and built as its own item.

Owner decision 2026-10-19: the minimal tool row was taken off the diagram page because it duplicated the top bar's controls. The diagram page shows no second toolbar until this item's tool set is agreed with the owner; it must replace the top bar's controls, not repeat them.

## Order and dependencies

Delivery order 8 of 8 in the visual editor track (RS-12 concept §5). Depends on DG-158.

## Milestones

- [x] Tool set defined with the owner against the on-canvas editing decision of 2026-10-10 and the right-side panel question (owner approved the RS-12 proposal on 2026-12-19)
- [x] Tools built over the canvas state with the same registry, fixed and floating presentations; keyboard operable
- [ ] Gates: pnpm check, hosted browser walk steps for the diagram toolbar in both themes

## Linked research

- [RS-12](/Research/RS-12-visual-document-editor/topic.md)
