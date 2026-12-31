---
type: "Roadmap Item"
title: "Design system: usage, health and DESIGN.md export"
description: "A Usage and export page with adoption by version and kind, health items with one action each, and export of the design system as DESIGN.md, readable over MCP as part=design-md."
tags: ["roadmap", "DG-607"]
timestamp: "2026-12-31T12:15:00Z"
status: "active"
depends_on: ["DG-603", "DG-604"]
mcp: "in-item"
---

# Design system: usage, health and DESIGN.md export

## Goal

A Usage and export page with adoption by version and kind, health items with one action each, and export of the design system as DESIGN.md, readable over MCP as part=design-md.

## Why it matters

U-138 and owner decision 3 (2026-12-19): DESIGN.md is the first export; it is the format Claude Design and Open Design read.

## Milestones

- [x] Usage and health sections from the package read model
- [x] DESIGN.md writer: brand, colours (both modes), type, logos, artwork list and rules; fixture-tested round trip with the importer's parser
- [x] GET export endpoint and MCP read part=design-md
- [x] Later formats (CSS variables, token JSON, brand pack) recorded as follow-up, not built
- [ ] Claude Design and Open Design read an exported DESIGN.md: moved to DG-456

## Linked research

- [RS-50](/Research/RS-50-design-system-first-class/topic.md)
