---
type: "Roadmap Item"
title: "Refresh the mocked design browser scripts"
description: "Bring the mocked design-area and theme-editor browser scripts up to the current Design system pages, so they pass at main and check the Design home system cards line up."
tags: ["roadmap", "DG-619"]
timestamp: "2026-12-19T20:27:08Z"
status: "planned"
mcp: "n/a: test scripts, plus a names-only listing of the design systems list for the sidebar; the MCP design overview keeps the full list"
priority: "P2"
---

# Refresh the mocked design browser scripts

## Goal

Bring the mocked design-area and theme-editor browser scripts up to the current Design system pages, so they pass at main and check the Design home system cards line up.

## Why it matters

DG-603 lead runs 2026-12-19: the mocked design-area script fails 25 checks and the theme-editor script 10, identically on the base before DG-603 (layout drift, stored-art drawing, timeouts, missing comments, autosave, catalog logos, Source fixture). Scripts that fail at main prove nothing for the wave 2 Design system pages.

## Milestones

- [ ] Mocked design-area browser script passes at main with fixtures matching the design system read and the design area read
- [ ] Mocked theme-editor browser script passes at main
- [ ] A check that the Design home system cards line up in one row grid at desktop width

## Linked research

- [RS-50](/Research/RS-50-design-system-first-class/topic.md)
