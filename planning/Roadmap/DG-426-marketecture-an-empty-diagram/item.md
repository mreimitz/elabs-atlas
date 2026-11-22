---
type: "Roadmap Item"
title: "Marketecture: an empty diagram warns, and bands or tiles point to the right key"
description: "A marketecture that draws nothing says so, and the common wrong keys (bands, layers or rows at the root; tiles or items on a region) name the key to write instead, so a file written in a guessed shape no longer draws an empty frame with only a generic unknown-key warning."
tags: ["roadmap", "DG-426"]
timestamp: "2026-11-22T21:10:53Z"
status: "planned"
mcp: "in-item"
---

# Marketecture: an empty diagram warns, and bands or tiles point to the right key

## Goal

A marketecture that draws nothing says so, and the common wrong keys (bands, layers or rows at the root; tiles or items on a region) name the key to write instead, so a file written in a guessed shape no longer draws an empty frame with only a generic unknown-key warning.

## Why it matters

RS-36 side finding (2026-11-22): a marketecture written with bands: and tiles: drew an empty frame; the only report was a generic unknown-prop warning that does not say regions with type: band and children are the shape to write, and a file with no regions at all got no report.

## Milestones

- [ ] A marketecture without regions (absent or an empty list) gets one empty-marketecture warning, placed on the regions key or on kind, and still compiles
- [ ] unknown-prop on root bands, layers or rows names regions with type: band; on a region's tiles or items names children; code and severity unchanged
- [ ] Every starter, example, template, fixture and guide sample of the marketecture kind stays free of the new warning; dialect guide row and dialect-v2 section for the new code

## Linked research

- [RS-36](/Research/RS-36-deck-fidelity-base-features/topic.md)
