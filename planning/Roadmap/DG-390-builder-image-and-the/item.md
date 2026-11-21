---
type: "Roadmap Item"
title: "Builder image and the atlas command"
description: "A fourth image, atlas-builder, holds everything needed to build an edition from a pack, behind one command: atlas pack check, atlas build, atlas dev and atlas version."
tags: ["roadmap", "DG-390"]
timestamp: "2026-11-21T17:16:49Z"
status: "planned"
depends_on: ["DG-389"]
mcp: "n/a: build tooling, no hosted capability"
---

# Builder image and the atlas command

## Goal

A fourth image, atlas-builder, holds everything needed to build an edition from a pack, behind one command: atlas pack check, atlas build, atlas dev and atlas version.

## Why it matters

An edition can only stop being a fork of the source when the core ships a builder it can start from. Spike S1 showed the builder-based build gives the same runtime as the in-tree build.

## Milestones

- [ ] atlas-builder image with the contents of contract A3 and the labels of A4
- [ ] The atlas command with pack check, build, dev and version, running with no network
- [ ] The S1 comparison as a script: builder-based and in-tree builds of one pack and commit have identical runtime file trees

## Acceptance

Taken from the contract draft `planning/Research/RS-35-open-source-distribution/outputs/2026-11-21-contract-a-release-artifacts.md` (a proposal until this item makes it a current contract).

1. Contract A, criterion 2: an edition built from `atlas-builder` and the same pack built in-tree from the same commit have identical runtime file trees (the S1 comparison, as a script).
2. Contract A, criterion 3: `atlas pack check`, `atlas build` and `atlas version` run inside `atlas-builder` with no network and exit 0 for the `acme` reference pack (`scripts/tests/fixtures/pack-contract-2/acme/`).
3. Contract A, criterion 1, for the fourth image: `atlas-builder` carries the labels of A4.

## Dependencies

- DG-389

## Notes

- Spike S1 left unverified: the operations and render images, current main, a registry push and reproducibility across machines. This item closes the first two.

## Owner decisions (2026-11-21, question round)

- Whether a slimmer builder variant is worth publishing is measured in this item; it was not an owner question.

## Test / gate

`pnpm gate` while building, plus the database suites and walk steps the change reaches; the full proof runs once, on merged main, by the test supervisor.

## Linked research

- [RS-35](/Research/RS-35-open-source-distribution/topic.md)
