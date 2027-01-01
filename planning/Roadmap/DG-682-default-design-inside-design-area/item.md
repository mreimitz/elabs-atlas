---
type: "Roadmap Item"
title: "Default design stays inside the Design area"
description: "A kind's default design is always a live design inside the Design area; a design restored elsewhere never becomes the default again."
tags: ["roadmap", "DG-682"]
timestamp: "2027-01-01T04:13:53Z"
status: "planned"
milestone: "Now"
mcp: "n/a: no new capability, existing reads answer the corrected default"
---

# Default design stays inside the Design area

## Goal

A kind's default design is always a live design inside the Design area; a design restored elsewhere never becomes the default again.

## Why it matters

A default design that is deleted, leaves the area with its folder and is then restored becomes everyone's default again, although only the Design area's owners should decide it.

## Milestones

- [ ] A default counts only while its design is live and inside the Design area; otherwise the newest earlier default inside it applies, and the database case that fails today passes
- [ ] Every place that reads the default design follows the same rule, each with a test

## Linked research

No linked research yet.
