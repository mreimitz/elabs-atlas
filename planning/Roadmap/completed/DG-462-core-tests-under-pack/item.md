---
type: "Roadmap Item"
title: "Core tests pass under an organization pack"
description: "Every core unit test passes with a fork's pack active as well as with the neutral pack, and no product test depends on upstream's planning bundle."
tags: ["roadmap", "DG-462"]
timestamp: "2026-12-02T11:03:50Z"
status: "done"
mcp: "n/a: test repairs, no hosted capability added"
---

# Core tests pass under an organization pack

## Goal

Every core unit test passes with a fork's pack active as well as with the neutral pack, and no product test depends on upstream's planning bundle.

## Why it matters

A fork must equal upstream outside its pack, so it cannot fix core tests that assume the neutral pack; today about fifteen tests fail in the fork for that reason alone.

## Milestones

- [x] managed-mcp-coverage-inventory no longer reads planning/ to check planned entries
- [x] drawing-palette, diagram-illustration-theme, illustration-authoring-profile, drawing-palette-shipped, document-cover-logo and document-design-look follow the active pack
- [x] mcp-tool-reference generates and compares under the neutral organization, or renders the catalog example per pack
- [x] Story example fixtures with hidden slides become an explicit backup route (owner decision 2026-11-29), and story operations that write a first envelope do not leave hidden slides that raise L-413
- [x] Load hardening: managed-catalog-references identity timeout and managed-mcp subtest 22 tolerate a dropped layout summary

## Linked research

No linked research yet.

## Source

- Fork handoff, 2026-11-25, relayed 2026-11-29 (notes kept in the fork repository). Upstream pin 168c7a96.
