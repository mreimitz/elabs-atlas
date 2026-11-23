---
type: "Roadmap Item"
title: "Story player: reliable arrow keys on detours, and detours that move up and down"
description: "In the reader and the presenter every arrow key does what the route shows on a story with detours, also while a scene is still loading, and a step into or out of a detour moves vertically."
tags: ["roadmap", "DG-442"]
timestamp: "2026-11-23T11:39:00Z"
status: "active"
mcp: "n/a: player keyboard and motion in the browser, no hosted capability"
---

# Story player: reliable arrow keys on detours, and detours that move up and down

## Goal

In the reader and the presenter every arrow key does what the route shows on a story with detours, also while a scene is still loading, and a step into or out of a detour moves vertically.

## Why it matters

Owner report 2026-11-23: on routes with vertical detours the arrows do not always work, and a detour step slides sideways like an ordinary next scene, so the detour's direction is lost.

## Milestones

- [x] A key pressed while a scene loads acts on the scene it lands on, in the reader and the presenter (no stale state, no dropped valid key)
- [x] A detour that rejoins the route by its own continue leaves the detour: on the rejoined scene Right goes on along the route, Up and Down follow that scene's own connections
- [x] Down inside a detour that has its own detour enters it, otherwise moves to the next sibling detour (owner decision 2026-11-23)
- [x] Left after coming back up from a detour goes to the previous scene on the route, not back into the detour (owner decision 2026-11-23)
- [x] The four arrows move the story while a diagram box has focus in the reader and the presenter (DG-412 rule)
- [x] A step into a detour (and Back over it) slides vertically, the new scene pushing up from below; coming back up pushes down; zoom and fade keep their own motion
- [x] Each cause has a test that fails without its fix, and a walk step proves the keys and the vertical motion in the hosted app

## Linked research

- [RS-32](/Research/RS-32-stories-rework/topic.md)
