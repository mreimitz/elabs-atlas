---
type: "Research Topic"
title: "Atlas Whiteboards and Story walkthroughs"
description: "Design a first-class Atlas Whiteboard for spatial authoring, governed reuse of existing assets and a walkthrough that plays inside a Story scene."
tags: ["research", "RS-40"]
timestamp: "2026-12-04T23:19:22Z"
status: "active"
---

# Atlas Whiteboards and Story walkthroughs

## Objective

Design a first-class Atlas Whiteboard for spatial authoring, governed reuse of existing assets and a walkthrough that plays inside a Story scene.

## Why now / what it feeds

Give the Business Owner a product concept and testable launch scope before committing to implementation.

## Scope

**In:** Hosted board creation, desktop and tablet editing, native drawing and text, image and clipboard import, sizing and alignment, light and dark colors, grouping, frames and layout containers for text and assets, phone reading and presentation, readable Atlas asset previews with an explicit Open asset action, Atlas sharing and review, board walkthrough authoring, the same steps as beats in a Story scene, and document embeds for a whole board, walkthrough excerpt or selected area. Compare published whiteboard interaction patterns and relevant canvas foundations.

Authors can change the line style of a whole board, a selection or an individual
object. Existing objects that follow the board update when the default changes.

The plan also covers focused review, dependency impact checks, partial recovery,
board reuse, scoped export, and consolidation into an existing board with
reference updates and source retirement.

Hosted MCP has action parity with the Whiteboard UI, including authoring, sharing,
review, recovery, exports, Document references and Story navigation. Board
consolidation and sending sharing emails run in Atlas.

**Out:** Product implementation and full embedded asset players for the first release.
Simultaneous editing belongs to the [Atlas-wide collaboration roadmap](/Roadmap/DG-530-real-time-asset-collaboration/item.md).

## Deliverable

A product concept, an interaction concept, a media and precision concept, a
[line style concept](outputs/2026-12-05-whiteboard-line-styles.md) and an
[MCP concept](outputs/2026-12-05-whiteboard-mcp.md) for the Business Owner,
with sourced findings, wireframes, release scope and architectural options. The
[editor launch criteria](outputs/2026-12-05-whiteboard-editor-acceptance.md)
cover editing speed, precision and recoverability.

## Success criteria

A reader can trace how to create and publish a board, what happens to source links under revision changes or access loss, and how Story controls traverse board steps before changing scenes. The concepts specify how authors draw, write, import media, align and size objects, place Atlas assets, group and frame items, and assemble a walkthrough, with measurable tasks to prove the experience before selecting a canvas foundation.

A review can start at an exact location, and the plan explains how to recover,
copy, merge or export board content with its references and permissions intact.
A client can trace the MCP path from an empty draft to a reviewed board with reusable
scopes and an ordered walkthrough. The plan identifies the UI-only workflows and
the behavior of existing references after consolidation.
