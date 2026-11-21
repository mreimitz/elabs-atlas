---
type: "Roadmap Item"
title: "Element identity: ids on primitives, pairing and duplicate operations"
description: "Every directive of a slide has an id written at save (primitives gain the p- prefix), the renderer marks text blocks, one pairing function implements the four rules of the identity contract, and duplicateScene keeps element ids so a copy pairs with its source."
tags: ["roadmap", "DG-366"]
timestamp: "2026-11-21T14:03:17Z"
status: "done"
mcp: "in-item"
---

# Element identity: ids on primitives, pairing and duplicate operations

## Goal

Every directive of a slide has an id written at save (primitives gain the p- prefix), the renderer marks text blocks, one pairing function implements the four rules of the identity contract, and duplicateScene keeps element ids so a copy pairs with its source.

## Why it matters

Auto-animate, builds on primitives and links all need an element that can be named. Today only boxes, embeds and content headings get ids; cards, stats and the other primitives, the title and text have none (RS-32 identity contract).

## Milestones

- [x] The save pass writes p- ids; ids-primitives fixture passes byte for byte and a second run adds nothing
- [x] The renderer writes data-block on the top-level blocks of a region
- [x] The pairing function passes the 11 cases of matching.cases.json
- [x] duplicateScene passes duplicate-slide and duplicate-asset-scene and their refusals; it is in story_write and the guide
- [x] L-010 is a warning evaluated per incoming step

## Linked research

- [RS-32](/Research/RS-32-stories-rework/topic.md)

## Contract, fixtures and scope

- Binding: [identity contract](../../../Research/RS-32-stories-rework/outputs/2026-11-21-contract-element-identity.md) (all of it), [operations contract](../../../Research/RS-32-stories-rework/outputs/2026-11-21-contract-operations.md) (duplicateScene).
- Fixtures: `tests/fixtures/stories-rework/identity/ids-primitives.*`, `tests/fixtures/stories-rework/identity/matching.cases.json`,
  `tests/fixtures/stories-rework/operations/duplicate-slide.*`, `duplicate-asset-scene.*` and their refusals.
- Reference for the pairing rules: `scripts/spikes/rs32/morph/morph.js` (`pairElements`).
- Small and without UI of its own; it can run in parallel to
  [DG-363](../../DG-363-story-page-storyline-strip/item.md) and
  [DG-365](../../DG-365-slide-editor-shell/item.md).
