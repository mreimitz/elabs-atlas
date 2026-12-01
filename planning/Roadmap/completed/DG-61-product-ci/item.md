---
type: "Roadmap Item"
title: "Managed contract, corpus, browser, and migration CI gates"
description: "Managed contract, corpus, browser, and migration CI gates"
tags: ["roadmap", "DG-61", "internal-v1", "azure-internal", "M1", "P0"]
timestamp: "2026-12-01T20:09:08Z"
status: "done"
depends_on: ["DG-57", "DG-60"]
effort: "M (estimate; revalidate before implementation)"
mcp: "n/a: CI gates, no hosted capability"
milestone: "M1"
priority: "P0"
release: "internal-v1"
source: "planning/Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md"
track: "azure-internal"
---

# DG-61 — Managed contract, corpus, browser, and migration CI gates

**Internal V1 priority: professional organization employee platform.** No deferred V2 item is a release prerequisite.

Planning only. Read [CURRENT.md](../../plans/current.md), the [deployment concept](../../../Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md), and dependency contracts first. This item is not implementation or deployment authorization.

## Finding and scope

Standalone CI already runs pnpm check on pushes and pull requests. Do not recreate old off-CI monorepo exclusions; remaining work is managed integration, compatibility, browser, and release quality gates.

## Steps and checks

1. Extend .github/workflows/ci.yml and reusable checks while preserving the existing frozen-lockfile gate and production-build memory setting.
2. Add database/storage integration fixtures, adapter contracts, YAML corpus, and forward/current-previous migration compatibility tests. Keep the previous release's engine bundle as a release artifact and replay the frozen compatibility corpus against it (`pnpm compat:corpus --engine`), so a rollback is proven to read what the current release saved (moved from DG-60 by owner decision 2026-10-10).
3. Add focused local-mode browser smoke and managed multi-user authorization/publication suites as their implementation items land. Mocks are labeled and cannot substitute for live tenant acceptance.
4. Run checks on the exact release commit/image used by DG-79. Upload actionable reports, sanitized diagnostics, and scoped browser evidence.
5. Pin workflow dependencies appropriately, limit permissions, and demonstrate deliberate failures prevent promotion.

## Acceptance

- Existing standalone checks still execute; local-mode smoke remains credential-free after dependencies are installed.
- A deliberately broken contract, migration, or authorization fixture fails CI and blocks its release.
- Results identify tested commit/image and distinguish pending, skipped, failed, and passed checks.
- Browser fixtures do not modify real user workspace data or production documents.

## Validation and evidence

Workflow syntax validation, one successful and one intentionally failing isolated run, report inspection, and coverage of current/previous application migrations. Remote CI must be observed before calling it green.

Record the tested commit/image/environment and actual outcomes. Do not label pending CI, mocked corporate integration, or unexercised recovery as verified. UI changes need browser evidence; data/security changes need direct negative and transaction tests. Preserve the current local-mode workflow.

## Prerequisites and stop conditions

None beyond the dependencies and the common planning boundaries in CURRENT.md.

Stop the affected implementation slice if a required policy, API compatibility decision, or external authorization is missing; continue independent authorized work. The common constraints in CURRENT.md apply.

## Original roadmap metadata

Preserved verbatim from `roadmap/DG-61-product-ci.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-61
title: "Managed contract, corpus, browser, and migration CI gates"
status: planned
priority: P0
track: azure-internal
milestone: M1
effort: M (estimate; revalidate before implementation)
depends_on: [DG-57, DG-60]
source: docs/2026-10-02-azure-deployment-concept.md
updated: 2026-10-02
release: internal-v1
```

## Open gaps (audit 2026-10-26)

Checked against main `8e3162e3`'s code and tests, not against this log. Still missing:

- Nothing keeps the previous release's engine to replay the compatibility corpus against it, so no check proves a rollback can read what the new version saved (`--engine` exists, nothing feeds it). Since 2026-11-24: `pnpm compat:corpus --previous <git-ref>` builds the given commit's engine from git and reads the current corpus through its own adapter, and `/release` step 3 runs it against the live commit; it still runs by hand, not in an automatic release check. Kept that way by the owner decision of 2026-12-01 (tests stay in `/release` on the operator's machine).
- The live release path (the registry task) runs no tests on the exact commit and image it ships, and a hand-started run records `acr-run-<id>` instead of the commit. Closed in code 2026-12-01: the tests stay in `/release` on the operator's machine (owner decision 2026-12-01, following the owner decision of 2026-11-06; the owner may switch to in-task tests later), and the task refuses any commit but the one `/release` tested and records its SHA (`scripts/deploy/release-commit.sh`). The live run is in DG-456.
- `release.yml` still pins its actions by tag, not by commit SHA. Closed 2026-11-24: every action in `release.yml` is pinned by full commit SHA, the same commit `ci.yml` uses, and `scripts/tests/ci-workflow.test.mjs` guards both workflows (the workflows stay disabled).
- No failing check has ever been seen to stop a release (GitHub Actions is blocked by billing).

## Release scope (2026-10-26)

This item does not hold the next release (owner decision 2026-10-26: app gaps hold it, operations gaps do not). Its live step moved to DG-456: a deliberately failing check is seen to stop a release on the live release path. The other open gaps above (previous-engine corpus replay, tests on the exact released commit and image) stay open as later work; the action pins were closed on 2026-11-24.
