---
type: "Roadmap Item"
title: "Slide editor shell: filmstrip, insert, placeholders, one undo"
description: "A non-coder can fill, extend and restyle a slide without opening Source: a filmstrip beside the canvas, an insert menu (text, picture, every primitive of the design, diagram, box), a placeholder in every empty region, layout thumbnails of the real design, a Scene tab (layout, surface, transition, visibility, footnote), one undo history for every view, and validation in sentences with an action."
tags: ["roadmap", "DG-365"]
timestamp: "2026-11-21T14:03:18Z"
status: "active"
mcp: "in-item"
---

# Slide editor shell: filmstrip, insert, placeholders, one undo

## Goal

A non-coder can fill, extend and restyle a slide without opening Source: a filmstrip beside the canvas, an insert menu (text, picture, every primitive of the design, diagram, box), a placeholder in every empty region, layout thumbnails of the real design, a Scene tab (layout, surface, transition, visibility, footnote), one undo history for every view, and validation in sentences with an action.

## Why it matters

Verified in the running app on 2026-11-21: a new slide's body cannot be filled (the slot layer skips empty regions, regions with a directive and a missing title), a layout change blanks the slide, the slash menu offers two list types, Cmd+Z does nothing in Slides, and the panel holds one Layout dropdown. Views shrink to Story, Slides and Source (RS-32 decision D3).

## Milestones

- [ ] Every region of every layout has a click target; an empty region shows a placeholder and takes typed text; a missing title or subtitle can be added
- [ ] Insert menu with text, picture, each primitive (starter text from the design contract), diagram and box; duplicateBlock passes its fixture
- [ ] Filmstrip grouped by route and section with add, duplicate, hide and delete; layout picker with thumbnails; changing layout never blanks a slide without an offered remedy
- [ ] One undo and redo for Story, Slides and Source; no Save or Discard and no Confirm bar anywhere in the story editor
- [ ] Validation wording in sentences with a fix action; codes and lines only in Source
- [ ] Views are Story, Slides, Source; Split is a toggle inside Source; browser walk step with a person filling a new slide end to end

## Linked research

- [RS-32](/Research/RS-32-stories-rework/topic.md)

## Contract, fixtures and scope

- Binding: [rework plan](../../Research/RS-32-stories-rework/outputs/2026-11-21-stories-rework-plan.md) decisions D3, D6, D8 and section 3.1; [operations contract](../../Research/RS-32-stories-rework/outputs/2026-11-21-contract-operations.md) (duplicateBlock, the
  UI-to-operation table, the primitive starter text served by story_contract).
- Fixtures: `tests/fixtures/stories-rework/operations/duplicate-block.*`.
- Root cause to remove: `textSlots()` in `src/story-editor/slot-layer.tsx` gives no target to an
  empty region, a region holding a directive, or a missing title or subtitle.
- Takes over: the open milestones of [DG-225](../DG-225-editors-source-split-and/item.md).
- Primitives get ids in [DG-366](../completed/DG-366-element-identity/item.md); duplicating a primitive
  works once that item is in.
