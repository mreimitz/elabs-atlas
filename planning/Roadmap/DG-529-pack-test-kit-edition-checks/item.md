---
type: "Roadmap Item"
title: "Pack test kit covers the first edition's checks"
description: "Every check of the first edition's pack runs in a source-free builder through @atlas/pack-test-kit alone, its assertions unchanged: zero imports outside the kit and no reads of core source paths."
tags: ["roadmap", "DG-529"]
timestamp: "2026-12-06T09:50:00Z"
status: "active"
milestone: "Now"
mcp: "n/a: build-time pack test kit, no hosted capability"
---

# Pack test kit covers the first edition's checks

## Goal

Every check of the first edition's pack runs in a source-free builder through @atlas/pack-test-kit alone, its assertions unchanged: zero imports outside the kit and no reads of core source paths.

## Why it matters

The first edition cannot be converted (DG-394) while 133 of its check files reach 76 core files, helpers and packages the published builder does not carry. The fix is stable observation interfaces in the kit, not publishing core internals.

## Milestones

- [x] The edition's gap list (against the 0.1.0-rc.3 builder: 325 imports in 131 check files, plus 102 files with source-path probes) is classified: each name mapped to a kit capability or to a check rewrite that keeps the assertion; the mapping recorded as a finding ([2026-12-05 classification](../../../docs/findings/2026-12-05-dg-529-kit-gap-classification.md))
- [x] Compile and inspection: the kit publishes stable high-level observations for the compiler, catalog, story, theme and document assertions the checks make, available in the builder image
- [x] UI observation: a kit-owned test server and render surface (server-side and DOM rendering of named surfaces) that works in the builder without the source tree
- [x] Portable fixtures: dialect, story and presentation fixture views ship in the builder image; nothing in the kit stays source-checkout-only for these names
- [x] Builder completeness: the `presentation-fixtures` kit name resolves in the released builder (its file is missing from the 0.1.0-rc.3 image), and the authoring-package build and check command is available there for pack guidance checks
- [ ] Released and proven: a release's builder runs the edition's checks with no kit refusal and the neutral pack's checks still on the kit alone; KIT_VERSION bumped as a minor version

## Owner decisions (2026-12-05)

- This is split work for the first edition (DG-394). The kit is generic: its interfaces name no edition, and after the split the repository holds no knowledge of that edition.
- The release that ships the kit also closes the two gaps its predecessor's notes left open (one failing complete database check and the unfinished hosted browser walk), so the edition does not pin a release with known red proof.

- Kit design (owner, 2026-12-05): grouped capability façades plus a few helpers (option C of the classification finding), not one name per core file and not result functions only. Edition checks change their import lines; their assertions stay unchanged. The façade export lists are the contract under `KIT_VERSION`.
- Lead decisions (2026-12-05, within the owner's choice): packages a check needs are re-exported through the kit, not allowed by a guard exception list; `testServer()` keeps its 1.0 behaviour and takes the pack as an opt-in argument; `atlas pack check` gains a core-source-path probe scan, first as a warning, a refusal once the first edition is clean. The two first-edition assertions on the retired local mode cannot be kept; retiring or replacing them is that edition's decision.

## Test / gate

`pnpm gate` while building; the neutral pack's checks run on the kit alone; the full proof runs once, on merged main, by the test supervisor.

## Linked research

- [RS-35](/Research/RS-35-open-source-distribution/topic.md)
