---
type: "Roadmap Item"
title: "Theme package: one version for a theme and its templates"
description: "A theme and its story designs and document designs form one package with one version number, one draft, one proposal, one impact report, one approval and one publication; content follows the package version."
tags: ["roadmap", "DG-547"]
timestamp: "2026-12-07T14:42:10Z"
status: "planned"
depends_on: ["DG-546"]
mcp: "in-item"
---

# Theme package: one version for a theme and its templates

## Goal

A theme and its story designs and document designs form one package with one version number, one draft, one proposal, one impact report, one approval and one publication; content follows the package version.

## Why it matters

Owner 2026-12-05: a rebrand is one change, not several separately versioned and approved designs. Today a theme, each story design and each document design are versioned, proposed and approved apart.

## Milestones

- [ ] Package record pinning one revision of each member; package versions and version rules
- [ ] One proposal, impact report and approval for the whole package, browser and MCP
- [ ] Follow and pin move to the package; today's corporate designs migrate to package 1.0.0 with no visible change

## Scope

- A package is a theme plus its story designs and document designs. It has one name, one version number, one draft, one proposal, one impact report, one approval and one publication.
- Recommended storage: each member stays its own document; a new package record pins one revision of each member. Merging the members into one document would break every existing reference and is not the recommendation.
- Authors still choose a story design or document design inside a package; content follows the package version. Follow and pin (today per design) move to the package.
- Version rules apply across the package: a removal or narrowing in any member is a major release of the package.
- Migration: today's corporate theme and the designs that name it become package 1.0.0. Every as-approved view and every pinned story or document keeps its exact look.
- Browser: the Design area shows packages with their members; one proposal reviews them together. MCP: the design write verb and the proposal verbs take a package.
- Not here: the empty and copy starts ([DG-548](/Roadmap/DG-548-design-start-empty-or-copy/item.md)); fonts, diagram look, bulk upload, preview (DG-549 to DG-552).

## Dependencies

- [DG-546](/Roadmap/completed/DG-546-design-mcp-every-draft/item.md): the generic design write verb this item extends to packages.
- Coordination, not dependency: [DG-326](/Roadmap/DG-326-design-review-impact/item.md) (review and impact), [DG-329](/Roadmap/completed/DG-329-design-picker-defaults/item.md) (picker and defaults) and [DG-340](/Roadmap/completed/DG-340-slides-follow-design-contract/item.md) are active and version designs one by one. Before this item is built, their remaining milestones are checked against the package model and reworded where they would build per-design versioning twice; the owner confirms each rewording.

## Affected interfaces

Read on 2026-12-05.

- Version rules: `server/managed/design-versions.mjs` (renaming any kind is major; the theme link is a patch).
- Resolution, follow and pin: `server/managed/design-resolution.mjs`.
- Impact: `server/managed/design-impact.mjs`, `server/managed/design-impact-services.mjs` (already samples stories, documents, diagrams and illustrations for a theme).
- Defaults: `server/managed/design-default-services.mjs`.
- Story design manifest: `server/managed/story-template-schema.mjs` (`theme` field); document design: `server/managed/document-design.mjs` (`theme: base` start).
- Migrations in `server/managed/migrations/` (append-only, rollback mark on the first line).
- Contracts: `docs/managed-platform-contract.md` (design area, defaults, drafts, review and impact), `docs/managed-mcp.md`.

## Acceptance (pass/fail)

| # | Fixture | Action | Observable result | Proof |
| --- | --- | --- | --- | --- |
| P1 | Package with a theme, two story designs, two document designs | Submit one proposal, open impact, approve | One review, one approval, one new package version; every member published together | DB suite and walk |
| P2 | Same | Change one document design only | The package needs a new version; the impact report lists only content that changes | DB suite |
| P3 ◆ | Same | Remove a layout from one story design | Dry run and approval require a major package release | Unit `design-versions` and DB suite |
| P4 | Story and document following the package | Approve a minor package version | Both change; their as-approved views do not | Walk, light and dark |
| P5 ◆ | Current corporate designs and pinned content | Run the migration | Package 1.0.0 exists; pinned and following content is pixel-identical before and after, light and dark | DB suite and walk screenshots |
| P6 | Design owner's key | Package proposal over MCP | Same result as P1 | DB suite `managed-mcp-design-area` |
| P7 | Migration rollback mark | Older code on the migrated database | Keeps working (`add-only`) or the mark says `no-rollback` with the reason | `migration-rollback-marks.test.mjs` |

## MCP slice

- Design write, draft, impact and proposal verbs accept a package; `published_read` and `publications_list` show packages. Rows, skill reference, contract next minor.

## Test / gate

`pnpm gate` while building, plus the DB suites and walk steps (`--only`) the change reaches. MCP changes: `pnpm mcp:reference --check`, `scripts/tests/managed-contract.test.mjs`, `scripts/tests/managed-authoring-capabilities.test.mjs` and `scripts/tests/managed-mcp-guide-size.test.mjs`. `pnpm words:check` before READY. Bug-shaped checks carry fail-without-fix proof. The full proof runs once, on merged main, by the test supervisor.

## Settled decisions

- A theme and its templates move as one package: one version, one proposal, one review, one approval, one publication (owner 2026-12-05, chosen over separate linked designs).

## Open decisions

- How content pinned to an old story or document design version maps to a package version during migration (RS-41 open question 2). Resolve with the owner before building.

## Linked research

- [RS-41](/Research/RS-41-complete-theme-ai-operable/topic.md)
- [RS-41 plan](/Research/RS-41-complete-theme-ai-operable/outputs/2026-12-05-complete-theme-plan.md)
