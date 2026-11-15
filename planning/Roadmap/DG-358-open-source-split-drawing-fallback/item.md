---
type: "Roadmap Item"
title: "Open-source split: neutral backup colours in drawing files"
description: "A drawing file saved under the neutral pack carries the neutral theme's colours as its standalone backup colours, so it looks neutral when opened outside Atlas; the organization pack's files keep their green."
tags: ["roadmap", "DG-358"]
timestamp: "2026-11-14T12:23:41Z"
status: "planned"
mcp: "n/a: changes drawing file colours only; no new hosted capability"
---

# Open-source split: neutral backup colours in drawing files

## Goal

A drawing file saved under the neutral pack carries the neutral theme's colours as its standalone backup colours, so it looks neutral when opened outside Atlas; the organization pack's files keep their green.

## Why it matters

Inside Atlas every drawing already paints with the active theme, but the drawing kit's file palette, the shape primitives and the authoring profile still write organization green (#009845, #2BB463, #10CFC9) as the var() fallback a standalone file needs. Owner decision 2026-11-14: not a blocker for the elabs-atlas cut; fix it afterwards as its own item.

## Milestones

- [ ] The drawing kit's file palette, icon-core mapping, authoring profile and illustration primitives read their backup colours from the active pack; neutral values come from the default component theme
- [ ] organization pack output unchanged: the pinned provenance and file-palette checks hold byte-identical under the organization pack
- [ ] A neutral check finds no organization palette value in any drawing file the neutral pack writes or serves

## Linked research

- [RS-30](/Research/RS-30-open-source-split/topic.md)
