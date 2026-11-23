---
type: "Roadmap Item"
title: "Security follow-ups left by the DG-64 hardening"
description: "Close the residual gaps the DG-64 threat model records as follow-ups, each with a negative test that fails without its fix."
tags: ["roadmap", "DG-440"]
timestamp: "2026-11-23T11:23:45Z"
status: "active"
mcp: "n/a: security hardening, no new capability"
---

# Security follow-ups left by the DG-64 hardening

## Goal

Close the residual gaps the DG-64 threat model records as follow-ups, each with a negative test that fails without its fix.

## Why it matters

DG-64 mitigated the main threats but left a few narrow windows and unguarded read paths; leaving them unnamed would let them drift.

## Milestones

- [x] The story PDF record transaction decides read access on every drawn part (document.read or publication.read) inside its own transaction, closing the window between the post-drawing reread and the export record (server/managed/export-records.mjs).
- [x] YAML resource bounds (server/managed/safe-yaml.mjs) also guard the story readers, read paths over stored revisions (merge and review overrides) and the Markdown/YAML import plan before it is mounted; the story readers wait for the story session's items and moved to DG-441 with the other stored-text readers this item did not name (2026-11-23). Add a test that a block scalar whose body starts with # stays held to the token bound (only a real comment is exempt).
- [x] The icon SVG check refuses XHTML elements or external src/data/poster/srcset/action values outside foreignObject, and treats named character references by the XML NameStartChar rule. Its slow-input test runs each case in a worker thread with a deadline (a regression now hangs instead of failing) and pins each case's expected result.
- [x] A hosted browser walk step proves the CSP, XSS and CSRF behaviour in a real browser (served Markdown, uploaded SVG, a cross-origin unsafe request).

## Linked research

No linked research yet.
