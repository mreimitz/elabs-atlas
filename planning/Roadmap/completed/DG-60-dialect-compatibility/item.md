---
type: "Roadmap Item"
title: "YAML and API compatibility, migrations, and frozen corpus"
description: "YAML and API compatibility, migrations, and frozen corpus"
tags: ["roadmap", "DG-60", "internal-v1", "azure-internal", "M1", "P0"]
timestamp: "2026-10-10T15:46:44Z"
status: "done"
depends_on: ["DG-71"]
effort: "M (estimate; revalidate before implementation)"
milestone: "M1"
priority: "P0"
release: "internal-v1"
source: "planning/Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md"
track: "azure-internal"
---

# DG-60 — YAML and API compatibility, migrations, and frozen corpus

**Internal V1 priority: professional organization employee platform.** No deferred V2 item is a release prerequisite.

Implementation authorized; diagram/compiler and whole-file catalog adapters have passed their scoped reviews. Storage/workflow integration and release compatibility acceptance remain in progress. Read [CURRENT.md](../../plans/current.md), the [deployment concept](../../../Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md), and dependency contracts first. Cloud rollout remains separately gated.

## Finding and scope

Dialect upgrade code already exists. Managed lifetime history and automatic releases need an explicit compatibility window, reproducible historical references, and corpus tests beyond the delivered local upgrader.

## Steps and checks

1. Document supported YAML/API versions, additive changes, deprecation behavior, and the current/previous application compatibility window.
2. Freeze representative diagrams, components, references, comments/formatting, stories, visual content, and malformed drafts as fixtures.
3. Add dry-run, idempotent dialect upgrade paths and deprecation diagnostics; preserve original saved revisions rather than rewriting history.
4. Define revision dependency manifests and renderer compatibility with DG-74/DG-77. Keep API, YAML, database migration, and application versions separate.
5. Feed corpus/contract checks into DG-61; give actionable diagnostics for unsupported versions without autosaving a destructive conversion.

## Acceptance

- Supported saved content parses, validates, and compiles against the declared compatibility window.
- An upgrade dry run changes no persisted file; repeating an applied upgrade creates no extra change.
- Unsupported/newer content is retained with a clear error, not silently downgraded.
- Existing local upgrade behavior remains covered; newly deprecated syntax has a documented replacement.

## Validation and evidence

Corpus and adapter contract tests, upgrade round trips with comments, unsupported-version cases, and browser diagnostics. Quick-fix UI should be scoped against the existing editor before adding it.

Scoped evidence (2026-10-03): the exact-byte diagram adapter and frozen corpus passed 22 compatibility tests and independent review. Catalog commits `3a762ac` / `e396560` preserve vendor/parts/hierarchy YAML, explicit source provenance and the original manifest-v1 hashes; the new catalog-aware manifest is v2. The original affected suite passed 53 tests, and the review fix passed 37 affected tests. Type checking and focused lint/format checks passed; independent spec/quality review is clear. See [compatibility](../../../../docs/managed-compatibility.md) and [catalog adapter](../../../../docs/managed-catalog.md). This is adapter evidence, not completed authorization, historical renderer retention, browser, Azure or release acceptance.

Record the tested commit/image/environment and actual outcomes. Do not label pending CI, mocked corporate integration, or unexercised recovery as verified. UI changes need browser evidence; data/security changes need direct negative and transaction tests. Local file mode was retired by owner decision on 2026-10-10 (DG-113); verify in hosted mode (`pnpm dev:managed`) instead of preserving a local-mode workflow.

## Prerequisites and stop conditions

None beyond the dependencies and the common planning boundaries in CURRENT.md.

Stop the affected implementation slice if a required policy, API compatibility decision, or external authorization is missing; continue independent authorized work. The common constraints in CURRENT.md apply.

## Original roadmap metadata

Preserved verbatim from `roadmap/DG-60-dialect-compatibility.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-60
title: "YAML and API compatibility, migrations, and frozen corpus"
status: in-progress
priority: P0
track: azure-internal
milestone: M1
effort: M (estimate; revalidate before implementation)
depends_on: [DG-71]
source: docs/2026-10-02-azure-deployment-concept.md
updated: 2026-10-03
release: internal-v1
```
