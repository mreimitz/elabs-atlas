---
type: "Roadmap Item"
title: "Release versions, image labels and the release manifest"
description: "Every Atlas release has a semantic version, every image carries labels that say what it is, and a machine-readable release manifest plus a release note with fixed fields describe it."
tags: ["roadmap", "DG-389"]
timestamp: "2026-11-24T15:07:23Z"
status: "done"
mcp: "n/a: release metadata; GET /api/version gains a field but no hosted capability is added (the route is in the MCP exclusion family health, DG-330 seed list 2026-11-08)"
---

# Release versions, image labels and the release manifest

## Goal

Every Atlas release has a semantic version, every image carries labels that say what it is, and a machine-readable release manifest plus a release note with fixed fields describe it.

## Why it matters

Editions, the deploy kit and operators can only pin and upgrade a release that states its version, its database schema, its pack contract range and whether the previous release still runs after its migration.

## Milestones

- [x] Semantic version from one script; the date name becomes the build field of GET /api/version and Settings, About
- [x] Labels of contract A4 on atlas, atlas-ops and atlas-render, checked by a test that inspects the built images
- [x] Release manifest and release-note skeleton written by a script and validated against the manifest schema

## Acceptance

Taken from the contract draft `planning/Research/RS-35-open-source-distribution/outputs/2026-11-21-contract-a-release-artifacts.md` (a proposal until this item makes it a current contract).

1. Contract A, criterion 1, for the three runtime images: the labels of A4 are on `atlas`, `atlas-ops` and `atlas-render`; a test reads them with `docker image inspect` and fails on a missing label.
2. Contract A, criterion 5: `GET /api/version` returns version, build and commit; Settings, About shows the version and the build date.
3. Contract A, criterion 6: the release manifest validates against `scripts/tests/fixtures/release-artifact/release-manifest.schema.json` (moved to `schema/release-manifest.v1.json` by this item) and names a digest for every image.
4. The release note skeleton carries every field of A6, as in `scripts/tests/fixtures/release-artifact/release-note.example.md`.

## Dependencies

None.

## Notes

- The schema moves from the fixture folder to `schema/` and the contract to `docs/` in this item; until then both are proposals.

## Owner decisions (2026-11-21, question round)

- All Atlas images, the render service included, carry the same version in every release.

## Test / gate

`pnpm gate` while building, plus the database suites and walk steps the change reaches; the full proof runs once, on merged main, by the test supervisor.

## Linked research

- [RS-35](/Research/RS-35-open-source-distribution/topic.md)
