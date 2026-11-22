---
type: "Roadmap Item"
title: "Story page: one storyline strip, a route picker and a scene inspector"
description: "The story page fits one screen in reading and in Edit: a searchable route picker, one storyline strip (thumbnails over the chosen route and one comparison route, detours stacked under their scene, a grid for arranging), and an inspector for the picked scene with one click to its editor. A scene's number is its position on the chosen route everywhere."
tags: ["roadmap", "DG-363"]
timestamp: "2026-11-22T10:21:14Z"
status: "done"
mcp: "in-item"
---

# Story page: one storyline strip, a route picker and a scene inspector

## Goal

The story page fits one screen in reading and in Edit: a searchable route picker, one storyline strip (thumbnails over the chosen route and one comparison route, detours stacked under their scene, a grid for arranging), and an inspector for the picked scene with one click to its editor. A scene's number is its position on the chosen route everywhere.

## Why it matters

Measured on 2026-11-21: the page in Edit carries 49 controls in 9 heights and 9 styles, type jumps from 48 px to 14 px, three numbering schemes disagree, and a scene card is four steps away from editing its slide. The owner judges the page clunky; RS-32 decisions D2 to D6 and D8 replace it.

## Milestones

- [x] Route picker with search; the storyline strip draws the chosen route and one comparison route; 20 routes and 40 scenes stay within one screen height plus horizontal scroll
- [x] Scene inspector at the top right with Edit slide (or Edit steps, Edit demo) in one click; reading page has at most 8 controls besides thumbnails; type ladder 32/20/16/14/13/12
- [x] Edit mode on the same page: inline title, description and audience; add scene, add detail scene, duplicate; the eye control per route (setSceneVisibility); grid with drag, range select and bulk actions; Undo instead of Confirm or Discard
- [x] Operations duplicateScene, addDetailScene and setSceneVisibility pass their RS-32 fixtures and are in story_write and the story guide
- [x] Validation on the page speaks in sentences with an action; backup scenes are listed, not counted as problems; hidden=true in a routed story raises L-413 with its fix
- [x] Browser walk step for the page in light and dark, desktop and phone

## Linked research

- [RS-32](/Research/RS-32-stories-rework/topic.md)

## Contract, fixtures and scope

- Binding: [rework plan](../../../Research/RS-32-stories-rework/outputs/2026-11-21-stories-rework-plan.md) (decisions D2 to D6, D8; sections 3.2, 3.6, 3.7), [operations contract](../../../Research/RS-32-stories-rework/outputs/2026-11-21-contract-operations.md) (duplicateScene,
  addDetailScene, setSceneVisibility and the UI-to-operation table), [motion contract](../../../Research/RS-32-stories-rework/outputs/2026-11-21-contract-motion.md) section 7 (the
  retired hidden flag, L-413, backup scenes).
- Fixtures: `tests/fixtures/stories-rework/operations/duplicate-*`, `detail-scene`, `visibility-*`, their refusals, and
  `tests/fixtures/stories-rework/motion/hidden-retired.*`.
- Design: `scripts/spikes/rs32/design/` (`story-page-reading.html`, `story-page-editing.html`
  and its README) holds the source of the design canvas. It is a reference for structure, order
  and type sizes; colours and components come from the active theme and brand-ui.
- Takes over: what is still open of [DG-361](../../DG-361-story-page-route-map/item.md) (the page
  and its edit tools) and the sorter role that
  [DG-225](../../DG-225-editors-source-split-and/item.md) handed to
  [DG-293](../../DG-293-story-studio/item.md). The Map canvas of DG-293 stays reachable from the
  grid until this item's grid has parity; it is not extended.
- Not in this item: the Play entry and the player ([DG-364](../../DG-364-one-player/item.md)); the
  slide editor ([DG-365](../DG-365-slide-editor-shell/item.md)).
