---
type: "Roadmap Item"
title: "Measure layout and document usage on design system pages"
description: "The Slides and Documents pages of a design system show how many stories use each slide layout and how many documents use each document design, with a control that lists them, and the Slides page carries the story designs' version and theme."
tags: ["roadmap", "DG-623"]
timestamp: "2026-12-19T23:27:17Z"
status: "planned"
mcp: "in-item"
---

# Measure layout and document usage on design system pages

## Goal

The Slides and Documents pages of a design system show how many stories use each slide layout and how many documents use each document design, with a control that lists them, and the Slides page carries the story designs' version and theme.

## Why it matters

DG-606 shipped the new design system pages with layout and document usage reading null, removed the unwired list link shown in the prototype, and left the former story-design cards' version and theme off the Slides page (gaps recorded in the DG-606 log).

## Milestones

- [ ] The design system read model counts, per slide layout and per document design, the readable stories and documents that use it, within the existing caps, and the MCP design tool returns the same counts
- [ ] The Slides and Documents pages show Used on with the count and a control named in the design target that lists the uses; a reader sees only what they may read
- [ ] The Slides page shows each story design's version and theme where the target places them, or the owner excludes them
- [ ] Unit, DB and hosted walk checks prove the counts and the list

## Linked research

- [RS-50](/Research/RS-50-design-system-first-class/topic.md)
