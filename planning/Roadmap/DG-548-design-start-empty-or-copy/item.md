---
type: "Roadmap Item"
title: "Start a design empty or as a copy of the published one"
description: "Starting a design, the authorized person chooses a neutral empty design or a copy of the current published version, for the package and each member kind, in the browser and over MCP; a copy may also take a new name and become a separate design."
tags: ["roadmap", "DG-548"]
timestamp: "2026-12-17T17:22:55Z"
status: "active"
depends_on: ["DG-547"]
mcp: "in-item"
---

# Start a design empty or as a copy of the published one

## Goal

Starting a design, the authorized person chooses a neutral empty design or a copy of the current published version, for the package and each member kind, in the browser and over MCP; a copy may also take a new name and become a separate design.

## Why it matters

Owner 2026-12-05. Story designs have no empty start today (only a PowerPoint import that drops artwork), and a copy can only become the same design's next version, so the 2027 update worked around it by copying documents.

## Milestones

- [x] Empty start for every kind, story designs included
- [x] Copy of the published package or member as next version or as a separate design under a new name
- [x] Same two choices over MCP

## Scope

- **Empty:** the neutral base theme with the base templates, for the package and for each member kind. Story designs get an empty start for the first time.
- **Copy:** the current published package or member as a draft of its next version, or, under a new name, as a separate design that publishes next to the original without changing it.
- The same choices in the Design area's New dialog and over MCP.
- Not here: PowerPoint import keeping its artwork (a separate follow-up if wanted).

## Dependencies

- [DG-547](/Roadmap/completed/DG-547-theme-package/item.md): starts and copies are of packages.

## Affected interfaces

Read on 2026-12-05.

- Draft creation: `server/managed/routes/copies.mjs` (`createDesignDraft`), `server/managed/content-services.mjs` (new theme and new document design paths).
- Story design import, today the only way to a new story design: `server/managed/template-import-services.mjs`, `server/managed/routes/template-imports.mjs`.
- MCP: `server/managed/mcp/design-area-tools.mjs` (`design` draft verb).

## Acceptance (pass/fail)

| # | Action | Observable result | Proof |
| --- | --- | --- | --- |
| S1 | Start an empty package, browser and MCP | Draft with the base theme and base templates, private to the author | DB suite and walk |
| S2 | Start an empty story design | Draft story design on the base theme, valid, previewable | DB suite and walk |
| S3 | Copy the published package as next version | Draft linked to it; approval publishes a new version of the same package | DB suite |
| S4 ◆ | Copy the published package under a new name | Separate package; after approval both are published and the original is unchanged | DB suite and walk |
| S5 | Reader | Any start | Refused | DB suite |

## MCP slice

- `design` draft verb, as the API has it: `newPackage` and `newStoryDesign` (empty), `packageId` or `sourcePublicationId` (the next version), and either of those with `asNew {name, label}` (a separate design). Rows, skill reference, contract next minor.

## Test / gate

`pnpm gate` while building, plus the DB suites and walk steps (`--only`) the change reaches. MCP changes: `pnpm mcp:reference --check`, `scripts/tests/managed-contract.test.mjs`, `scripts/tests/managed-authoring-capabilities.test.mjs` and `scripts/tests/managed-mcp-guide-size.test.mjs`. `pnpm words:check` before READY. Bug-shaped checks carry fail-without-fix proof. The full proof runs once, on merged main, by the test supervisor.

## Settled decisions

- Starting a design, the authorized person chooses a neutral empty design or a copy of the current published version (owner 2026-12-05).

## Linked research

- [RS-41](/Research/RS-41-complete-theme-ai-operable/topic.md)
- [RS-41 plan](/Research/RS-41-complete-theme-ai-operable/outputs/2026-12-05-complete-theme-plan.md)
