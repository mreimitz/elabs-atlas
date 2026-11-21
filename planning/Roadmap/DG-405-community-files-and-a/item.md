---
type: "Roadmap Item"
title: "Community files and a public-ready repository tree"
description: "The repository has what a public project needs for contributors and reporters, and holds nothing that should stay internal: run logs and hand-off notes move out of the public tree."
tags: ["roadmap", "DG-405"]
timestamp: "2026-11-21T17:17:11Z"
status: "planned"
mcp: "n/a: repository files, no hosted capability"
---

# Community files and a public-ready repository tree

## Goal

The repository has what a public project needs for contributors and reporters, and holds nothing that should stay internal: run logs and hand-off notes move out of the public tree.

## Why it matters

A repository opened as it is today would publish internal run logs and offer newcomers no way to report a problem, a vulnerability or to contribute.

## Milestones

- [ ] CONTRIBUTING, CODE_OF_CONDUCT, SECURITY, GOVERNANCE, MAINTAINERS, CODEOWNERS and SUPPORT
- [ ] Issue forms and a pull request template
- [ ] Run logs and hand-off notes moved out of the public tree (owner decision 8), with the instruction package and the planning checks adjusted
- [ ] A check that fails when an internal-only path returns to the public tree

## Acceptance

Taken from the contract draft `planning/Research/RS-35-open-source-distribution/outputs/2026-11-21-open-source-concept.md` (a proposal until this item makes it a current contract).

1. Each listed file exists and names a working contact or process; the security file states how to report privately.
2. No run log or hand-off note is in the tree that would be published; `pnpm planning:check` and `pnpm lint:claude` pass after the move.
3. A scan of the tree and its history plan finds no secret, internal host name or personal address (the scan's scope and result are recorded).
4. The repository is not made public by this item.

## Dependencies

None.

## Notes

- Licensing, trademarks and contribution terms are out of scope here; the owner handles them.
- When the repository goes public is the owner's later decision (owner answer 2026-11-21).
- Opening the components repository (owner decision 5) is work in another repository and is not part of this item.

## Test / gate

`pnpm gate` while building, plus the database suites and walk steps the change reaches; the full proof runs once, on merged main, by the test supervisor.

## Linked research

- [RS-35](/Research/RS-35-open-source-distribution/topic.md)
