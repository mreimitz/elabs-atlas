---
type: "Roadmap Item"
title: "Illustration reuse references: image slots and art on tiles and nodes"
description: "A document reference to an illustration can set its label, icon, accent and highlight, and marketecture tiles and architecture nodes can draw an illustration asset instead of their icon."
tags: ["roadmap", "DG-172"]
timestamp: "2026-10-18T21:48:42Z"
status: "done"
---

# Illustration reuse references: image slots and art on tiles and nodes

## Goal

A document reference to an illustration can set its label, icon, accent and highlight, and marketecture tiles and architecture nodes can draw an illustration asset instead of their icon.

## Why it matters

Assets are only reusable if a document or diagram can place them and adjust the declared slots without copying the file.

## Milestones

- [x] ::image accepts label, icon, accent and highlight attributes, applied to the asset's declared slots.
- [x] art: on marketecture tiles and architecture nodes, with the icon's supply precedence, drawn in canvas and viewer.
- [x] The design catalog family's plumbing (catalog page, MCP search) stays with RS-14's decoration item; the kit's drawings are reached through the catalog's Illustration Primitives folder instead (owner decision 2026-10-18), which `art:` names as catalog/illustration-primitives/<slug>.

## Linked research

- [RS-15](/Research/RS-15-illustration-assets/topic.md)
