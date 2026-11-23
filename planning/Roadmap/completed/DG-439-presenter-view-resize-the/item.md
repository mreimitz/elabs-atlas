---
type: "Roadmap Item"
title: "Presenter view: resize the stage and the side column again"
description: "The presenter view's areas can be resized again: dragging the hairline between the stage and the right column (Next press, Notes) changes their widths, and the map row's top edge changes its height, with the v2 look kept (the hairline is the handle, no visible splitter chrome), the sizes remembered per viewer, and the handles usable from the keyboard; the stage fills its area."
tags: ["roadmap", "DG-439"]
timestamp: "2026-11-23T10:06:03Z"
status: "done"
mcp: "n/a: presenter-local layout and a per-viewer preference; no hosted capability changes"
---

# Presenter view: resize the stage and the side column again

## Goal

The presenter view's areas can be resized again: dragging the hairline between the stage and the right column (Next press, Notes) changes their widths, and the map row's top edge changes its height, with the v2 look kept (the hairline is the handle, no visible splitter chrome), the sizes remembered per viewer, and the handles usable from the keyboard; the stage fills its area.

## Why it matters

Owner report 2026-11-23: DG-412 rebuilt the presenter to the RS-32 v2 target without splitters, and presenters lost the ability to give the notes or the stage more room; on a wide screen the stage also leaves empty space beside the hairline.

## Milestones

- [x] The hairline between the stage and the right column is a drag handle; the column widths follow the drag within limits, double-click resets, and no splitter chrome shows beyond the hairline.
- [x] The map row's top edge resizes the map row the same way.
- [x] The sizes are remembered per viewer across presentations (browser storage, guarded), and the handles take arrow keys with a name and a focus ring.
- [x] The stage fills its area at every width (no empty space between the slide and the hairline at 2157 px).
- [x] A unit test that fails without the fix, a walk step that drags and keys the handles, and the presenter's header comment corrected.

## Linked research

- [RS-32](/Research/RS-32-stories-rework/topic.md)
