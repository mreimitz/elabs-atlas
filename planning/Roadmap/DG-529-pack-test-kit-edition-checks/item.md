---
type: "Roadmap Item"
title: "Pack test kit covers the first edition's checks"
description: "Every check of the first edition's pack runs in a source-free builder through @atlas/pack-test-kit alone, its assertions unchanged: zero imports outside the kit and no reads of core source paths."
tags: ["roadmap", "DG-529"]
timestamp: "2026-12-03T14:52:59Z"
status: "planned"
mcp: "n/a: build-time pack test kit, no hosted capability"
---

# Pack test kit covers the first edition's checks

## Goal

Every check of the first edition's pack runs in a source-free builder through @atlas/pack-test-kit alone, its assertions unchanged: zero imports outside the kit and no reads of core source paths.

## Why it matters

The first edition cannot be converted (DG-394) while 133 of its check files reach 76 core files, helpers and packages the published builder does not carry. The fix is stable observation interfaces in the kit, not publishing core internals.

## Milestones

- [ ] The edition's gap list (327 imports, 133 files, 76 names, 102 files with source-path probes) is classified: each name mapped to a kit capability or to a check rewrite that keeps the assertion; the mapping recorded as a finding
- [ ] Compile and inspection: the kit publishes stable high-level observations for the compiler, catalog, story, theme and document assertions the checks make, available in the builder image
- [ ] UI observation: a kit-owned test server and render surface (server-side and DOM rendering of named surfaces) that works in the builder without the source tree
- [ ] Portable fixtures: dialect, story and presentation fixture views ship in the builder image; nothing in the kit stays source-checkout-only for these names
- [ ] Released and proven: a release's builder runs the edition's checks with no kit refusal and the neutral pack's checks still on the kit alone; KIT_VERSION bumped as a minor version

## Linked research

- [RS-35](/Research/RS-35-open-source-distribution/topic.md)
