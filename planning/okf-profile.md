---
type: "Standard Profile"
title: "Atlas Planning OKF Profile"
description: "The metadata, lifecycle, evidence and validation rules for the Atlas planning bundle."
tags: ["okf", "standard", "validation"]
timestamp: "2026-11-14T14:05:10Z"
status: "active"
---

# Atlas Planning OKF Profile

This bundle targets [Open Knowledge Format v0.1 Draft](https://github.com/GoogleCloudPlatform/knowledge-catalog/blob/main/okf/SPEC.md).
The machine-readable profile is [`.claude/okf/okf-profile.json`](../.claude/okf/okf-profile.json)
and the dependency-free validator is [`.claude/okf/okf.py`](../.claude/okf/okf.py) (Research
Scaffold profile 1.1.0, adapted for Atlas).

## Conformance layers

1. **Official OKF v0.1** checks concept frontmatter, a non-empty `type`, and reserved files.
2. **The profile** adds required metadata, controlled types and statuses, managed directory
   structure, complete indexes, source companions, citations, links, stable tags and the
   delivery-record lifecycle.

## Atlas adaptations

- The roadmap domain uses the `DG` prefix. Numbers continue from the tag registry in
  `.claude/okf/tag-registry.json`, so a number is never issued twice.
- `Roadmap/plans/` holds program-level `Roadmap` concepts that span many items.
- `runs/` holds one `Run Log` concept per `next-wp` batch (`runs/YYYY-MM-DD.md`, status
  `draft` while the batch runs, `final` after). Run logs are append-only history.
- `repository_root` lets links reach code and contract documents elsewhere in the repository; a
  link outside the repository is still an error.
- The tool, profile, tag registry and templates live in the repository's `.claude/okf/`, not in
  the bundle; the bundle holds no `.claude/` folder or `CLAUDE.md` of its own (PROFILE040).
- A template placeholder is an upper-case name between double braces; quoted JSX object
  literals in engineering records are not placeholders.
