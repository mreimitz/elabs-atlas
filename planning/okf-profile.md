---
type: "Standard Profile"
title: "Atlas Planning OKF Profile"
description: "The metadata, lifecycle, evidence and validation rules for the Atlas planning bundle."
tags: ["okf", "standard", "validation"]
timestamp: "2026-11-15T04:00:00Z"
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

- The roadmap domain uses the `DG` prefix. Numbers continue from the bundle's own tag
  registry, [`tag-registry.json`](tag-registry.json), so a number is never issued twice. It
  lives in the bundle, not under `.claude/`, so a fork's bundle numbers its own items
  without touching the controls. Each domain has a number range (`range_rm`, `range_rs`,
  `range_dc` as `[low, high]`, `high` may be null): this bundle issues 1 to 4999, and a fork
  sets a disjoint range in its own registry (for example `[5000, null]`), so its tags never
  collide with upstream's. A used-up range refuses to allocate.
- `Roadmap/plans/` holds program-level `Roadmap` concepts that span many items.
- Run logs (one `Run Log` concept per `next-wp` batch, status `draft` while the batch runs,
  `final` after) are not in the bundle: they live in the git-ignored `.local/runs/` on the
  maintainer's machine (DG-405). Older ones stay in git history.
- `repository_root` lets links reach code and contract documents elsewhere in the repository; a
  link outside the repository is still an error.
- The tool, profile, tag registry and templates live in the repository's `.claude/okf/`, not in
  the bundle; the bundle holds no `.claude/` folder or `CLAUDE.md` of its own (PROFILE040).
- A template placeholder is an upper-case name between double braces; quoted JSX object
  literals in engineering records are not placeholders.
