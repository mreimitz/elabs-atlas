---
type: "Roadmap Item"
title: "Illustration reveal and step playback"
description: "The published viewer and the canvas play an illustration's recorded reveal and step sequence (from the illustration sidecar), honour reduced motion, and the skill's dry run producing the plan message before any file is written is machine-checked."
tags: ["roadmap", "DG-239"]
timestamp: "2026-11-23T14:55:00Z"
status: "planned"
mcp: "n/a: playback rendering, no new capability"
---

# Illustration reveal and step playback

## Goal

The published viewer and the canvas play an illustration's recorded reveal and step sequence (from the illustration sidecar), honour reduced motion, and the skill's dry run producing the plan message before any file is written is machine-checked.

## Why it matters

DG-237 shipped the motion contract and audit rules but no runtime playback, and its dry-run criterion was proven by reading only; without playback the motion data is recorded but never seen.

## Milestones

- [ ] Viewer and canvas playback of reveal and step, reduced-motion static frame, parity (owner 2026-11-23: step playback is the existing illustration story walk; see the log)
- [ ] Machine-checked skill dry run: plan message before any write

## Linked research

- [RS-19](/Research/RS-19-editorial-layout-archetypes-for/topic.md)
