---
type: "Roadmap Item"
title: "Compare versions: scenes at full size"
description: "In Compare versions a person opens a changed scene's two versions at full size, side by side or one over the other, and steps through the changes there."
tags: ["roadmap", "DG-387"]
timestamp: "2026-11-21T14:03:18Z"
status: "planned"
depends_on: ["DG-382"]
mcp: "n/a: a view of the browser's compare, no hosted capability"
---

# Compare versions: scenes at full size

## Goal

In Compare versions a person opens a changed scene's two versions at full size, side by side or one over the other, and steps through the changes there.

## Why it matters

Review of 2026-11-20: the compare did not show the two scenes. The pictures come with the render service (the sketch cards in the screenshot are the fallback without it); with pictures the tiles are still too small to find a small edit on a dense slide. RS-34 item 10.

## Milestones

- [ ] A click or Enter on a scene pair opens a lightbox with both versions at full size, side by side or overlaid with a slider; J and K step through the changed scenes inside it; Escape returns to the pair
- [ ] A scene the reader may not read shows the server's placeholder in both sizes
- [ ] Without pictures the pair says that pictures are unavailable on this deployment, so a sketch card is not taken for the slide
- [ ] Browser test on a story with one changed, one added and one removed scene

## Linked research

- [RS-34](/Research/RS-34-user-feedback-solutions/topic.md)

## Scope and references

- Solution: [RS-34 solutions paper](../../Research/RS-34-user-feedback-solutions/outputs/2026-11-21-feedback-solutions.md), section 3.10.
- Files: `src/history/story-scene-tiles.tsx`, `src/history/use-scene-thumbnail.ts`, `src/history/compare/visual-tab.tsx`.
- Depends on [DG-382](../DG-382-render-service-in-deployment/item.md) for pictures on hosted; the third milestone (saying that pictures are unavailable) does not.
- Not in this item: changed elements outlined inside the picture, which needs the element identity of [DG-366](../completed/DG-366-element-identity/item.md) and is a later item.
