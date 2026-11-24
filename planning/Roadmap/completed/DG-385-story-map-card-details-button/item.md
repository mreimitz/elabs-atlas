---
type: "Roadmap Item"
title: "Story map: the card's panel button always answers"
description: "Pressing the panel button on a story map card always has a visible result, its name says what it opens, and a card with a linked asset has its own way to open that asset."
tags: ["roadmap", "DG-385"]
timestamp: "2026-11-24T03:05:56Z"
status: "done"
mcp: "n/a: a control of the story map in the browser, no hosted capability"
---

# Story map: the card's panel button always answers

## Goal

Pressing the panel button on a story map card always has a visible result, its name says what it opens, and a card with a linked asset has its own way to open that asset.

## Why it matters

Review of 2026-11-20: "Inspect button does not work" on a document excerpt card. Not reproduced on hosted on 2026-11-21 (25 cards of five kinds opened the panel), but the button does nothing visible when the panel already shows that card, its name and icon suggest a preview rather than a properties panel, and the excerpt kind is not in the browser walk. RS-34 item 9.

## Milestones

- [ ] The reviewer's steps are obtained (view, panel open or closed, what was expected) and the report is reproduced or closed as not reproducible, noted in this item's log (moved to DG-123, pilot acceptance, on 2026-11-24: only the reviewer of 2026-11-20 can give these steps)
- [x] Pressing the button moves focus to the panel's heading; when the panel already shows that card it pulses once
- [x] The button is named "Details" with the panel icon (decision D7 of RS-34, owner 2026-11-23: Details)
- [x] A card with a linked asset has a separate control that opens the asset (owner 2026-11-23: no second control on the card; the scene panel's existing "Open asset" is that control)
- [x] The story walk presses the button on a document excerpt card and reads the panel's heading

## Linked research

- [RS-34](/Research/RS-34-user-feedback-solutions/topic.md)

## Scope and references

- Solution: [RS-34 solutions paper](../../../Research/RS-34-user-feedback-solutions/outputs/2026-11-21-feedback-solutions.md), section 3.9.
- Files: `src/story-studio/studio-map.tsx` (`InspectButton`, `onInspect`), `src/story-studio/story-studio.tsx` (the panel), `src/story-player/present/presenter-story-map.tsx` (the same map without a panel), the story walk.
- Decision D7 (the name "Details"): settled by the owner on 2026-11-23.
- Order: with the story map work of the stories rework ([RS-32](../../../Research/RS-32-stories-rework/topic.md)); the first milestone, the question to the reviewer, can go out at once.
