---
type: "Roadmap Item"
title: "Edit Slides: scene keys, notes that keep their size, a resizable story panel"
description: "In Edit, Slides a person changes scene from the keyboard as in a slide editor, the speaker notes field fills its panel and keeps its size from scene to scene, and the story panel can be made wider and stays that wide."
tags: ["roadmap", "DG-381"]
timestamp: "2026-11-24T09:15:25Z"
status: "active"
mcp: "n/a: editor ergonomics in the browser, no hosted capability"
---

# Edit Slides: scene keys, notes that keep their size, a resizable story panel

## Goal

In Edit, Slides a person changes scene from the keyboard as in a slide editor, the speaker notes field fills its panel and keeps its size from scene to scene, and the story panel can be made wider and stays that wide.

## Why it matters

Three notes of the review of 2026-11-20: the notes field has to be enlarged again on every scene, the right panel cannot be widened as the left one can, and only the Previous and Next buttons change scene. Small, independent of the slide editor shell (DG-365), and felt on every scene an author edits. RS-34 items 6 and 7.

## Milestones

- [x] PageDown and PageUp change scene always, Home and End go to the first and last slide; the arrow keys change scene when nothing is selected and the focus is not in a text field, and keep nudging a selected box; typing in a slot never changes scene
- [x] Wheel over the stage (decision D6 of RS-34, accepted by the owner 2026-11-24): one scene per gesture, a trackpad swipe's inertia included, only with nothing selected, Ctrl or Cmd plus wheel stays zoom
- [x] On the Notes tab the field fills the panel's height; changing scene keeps the field's size
- [x] The story panel has a sash on its left edge with the sidebar sash's pointer and keyboard behaviour, from today's width to half the window; the width is kept per person in the browser across scenes and reloads
- [x] Browser test: a five-slide story walked forward and back by PageDown, PageUp and arrows; with a box selected an arrow moves the box and PageDown changes scene; the panel's width survives a scene change and a reload

## Linked research

- [RS-34](/Research/RS-34-user-feedback-solutions/topic.md)

## Scope and references

- Solution: [RS-34 solutions paper](../../Research/RS-34-user-feedback-solutions/outputs/2026-11-21-feedback-solutions.md), sections 3.6 and 3.7.
- Files: `src/story-editor/slides-pane.tsx` (Previous and Next), `src/story-editor/rect-layer.tsx` (the arrow keys nudge a selected box), `src/story-editor/story-panel.tsx` (`NotesField`, the panel body keyed by slide), `src/shell/sidebar-sash.tsx` (the behaviour to reuse), `src/compat/flow/inspector-panel.tsx` (the published panel).
- Decision D6 (the wheel over the stage): accepted by the owner on 2026-11-24, one scene per gesture with the trackpad's inertia debounced (`src/story-editor/scene-wheel.ts`).
- Order: any time; independent of [DG-365](../completed/DG-365-slide-editor-shell/item.md), which this entry does not change. Proposed for DG-365 when it is built: the wheel over its filmstrip scrolls the filmstrip, and the notes move under the stage as a strip.
