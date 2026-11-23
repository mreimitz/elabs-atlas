---
type: "Roadmap Item"
title: "Bound the remaining stored-YAML readers"
description: "Every server read of a stored YAML text checks the YAML resource bounds before any parser runs, so a revision stored before the DG-64 bounds cannot stall or exhaust the server through a path DG-440 did not cover."
tags: ["roadmap", "DG-441"]
timestamp: "2026-11-23T11:05:46Z"
status: "planned"
mcp: "n/a: security hardening, no new capability"
---

# Bound the remaining stored-YAML readers

## Goal

Every server read of a stored YAML text checks the YAML resource bounds before any parser runs, so a revision stored before the DG-64 bounds cannot stall or exhaust the server through a path DG-440 did not cover.

## Why it matters

DG-440 bounded the merge, review-override and import paths; the story readers and several other stored-text readers still parse without the pre-check, and an approval can still publish an over-bound revision stored before DG-64.

## Milestones

- [ ] Story readers (story-source, story-envelope, story-ids, story-template) check the bounds before parsing; coordinated with the story session's items.
- [ ] The other stored-text readers check the bounds before parsing: revision-digest, component-services, catalog-entry-text, product-text, project-text, block-kinds and design-fold; each with a test that fails without its check.
- [ ] Approving a proposal whose submitted revision is past a YAML bound is refused before anything is published, with a test.
- [ ] Remove the stale Buffer comment in the document export actions (safe-yaml uses TextEncoder and runs in the browser).

## Linked research

No linked research yet.
