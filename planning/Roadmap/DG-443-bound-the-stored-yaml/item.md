---
type: "Roadmap Item"
title: "Bound the stored-YAML readers DG-441 left"
description: "Every remaining server read of stored YAML checks the YAML write bounds of its kind before any parser runs, not only the safeYaml read budget, so no stored text past a bound is parsed on any path."
tags: ["roadmap", "DG-443"]
timestamp: "2026-11-23T12:18:20Z"
status: "planned"
mcp: "n/a: security hardening, no new capability"
---

# Bound the stored-YAML readers DG-441 left

## Goal

Every remaining server read of stored YAML checks the YAML write bounds of its kind before any parser runs, not only the safeYaml read budget, so no stored text past a bound is parsed on any path.

## Why it matters

DG-441's reviewers found about 30 server readers outside its list that still parse stored text under the safeYaml read budget only (no key-comparison, token, YAML 1.1 or tag bound), and some unguarded publish paths besides proposal approval.

## Milestones

- [ ] Snapshot comparison (snapshot-assembly compareExactTexts, used by history and review) and the raw parseDocument readers (component-edit, catalog-compatibility, curated-generic-catalog, theme, profile-descriptor) check the bounds before parsing, each with a test that fails without its check.
- [ ] The safeYaml readers of stored text (comment anchors, document flatten, source selection, document and design resolution, MCP document tools, image descriptor and image asset services, profile descriptor and save) and the front-matter readers (profile checks, export records, document inspection, MCP document write tools, markdown import plan) and engine.checkText callers (content compatibility, authoring services) check the bounds of their kind first.
- [ ] Publish paths other than proposal approval (folder publication approve, whose batch parses the requester's stored source before any check; the publish-together heads, reseals and updates along inside an approval; server revision publish; Public catch-up publishes) refuse a stored revision past a bound before anything is published, with a test.
- [ ] The browser design-default reader and project-services profileOf are bounded or recorded as covered; review notes from DG-441 (bare 400 on over-bound product edits, orphan releases document, revision digest of an over-bound parent, fold log reasons, the approve route's bare validation-failed without the bound's diagnostic, no own test for folder-target and stale over-bound approvals) are fixed or recorded.

## Linked research

No linked research yet.
