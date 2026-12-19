---
type: "Roadmap Item"
title: "Demo scenes can open in a new tab"
description: "A story author can set a demo scene to open in a new tab, in the story file and in the studio, so the readiness report's Switch to a new tab fix works in hosted Atlas."
tags: ["roadmap", "DG-622"]
timestamp: "2026-12-19T21:09:42Z"
status: "planned"
priority: "P2"
mcp: "in-item"
---

# Demo scenes can open in a new tab

## Goal

A story author can set a demo scene to open in a new tab, in the story file and in the studio, so the readiness report's Switch to a new tab fix works in hosted Atlas.

## Why it matters

DG-295 found that hosted Atlas reports demos that refuse framing but cannot apply the fix: the story envelope has no open-mode setting for a demo, only the studio harness wires newTab (gap against DG-295 criterion 6).

## Milestones

- [ ] The story envelope accepts an open-mode setting for a demo scene, documented in the dialect and the schema
- [ ] The studio's readiness fix Switch to a new tab sets it, and a re-check clears the row (hosted walk step)
- [ ] MCP story authoring can set it (tool reference and skill updated)

## Linked research

No linked research yet.
