---
type: "Roadmap Item"
title: "Theme resolution, light and dark, versions across content"
description: "Any story, document, diagram, illustration or design resolves to one effective theme and design by the same-major follow rule, with light and dark values, as-approved records and the tenant defaults."
tags: ["roadmap", "DG-321"]
timestamp: "2026-11-11T08:48:16Z"
status: "done"
depends_on: ["DG-320", "DG-228"]
effort: "M (3 days)"
priority: "P1"
---

# Theme resolution, light and dark, versions across content

## Goal

Any story, document, diagram, illustration or design resolves to one effective theme and design by the same-major follow rule, with light and dark values, as-approved records and the tenant defaults.

## Why it matters

H2 and H10 need one resolution rule so that a reviewed theme change reaches all following content predictably and approved content stays as approved.

## Milestones

- [x] Resolution chain content to design to theme to parent to base, with pins and same-major follow
- [x] Light and dark resolution and the React-free CSS emitter for content roots
- [x] Effective-manifest bumps and as-approved theme records (DB test)
- [x] Defaults and MCP read tools serve the effective contract

## Linked research

- [RS-27](/Research/RS-27-design-home/topic.md)

## Concept

[RS-27 design home concept](../../../Research/RS-27-design-home/outputs/2026-11-07-design-home-concept.md) (item table §10, quality bar §6). Owner decisions H1–H10 in [the decisions note](../../../Research/RS-27-design-home/notes/2026-11-07-owner-decisions.md).

## Scope

**In:**

- The resolution chain content → design → theme → parent theme → base, with pins (`template-version`, `design-version`, `theme-version`) and the same-major follow rule; key-by-key merge, artwork by slug (concept §3.5).
- Light and dark resolution; a React-free emitter in `src/spec/` that writes `data-atlas-theme` and the inline custom properties (base tokens under brand-ui names, extension roles as `--atlas-brand-<group>-<role>`) for a content root.
- `requiredBump` and `checkPublication` generalised to the three kinds on effective manifests; as-approved theme records for stories, documents, diagrams and designs; tenant defaults; resolution cached per publication id, lookups batched.
- `presentation_contract` and the MCP read tools serve the effective contract.

**Out:** UI; moving existing values (DG-323); diagram and illustration renderers (DG-324).

## Depends on

DG-320, DG-228.

## Files to reuse

`server/managed/story-template.mjs` (`compareVersions`, `requiredBump`, `checkPublication`, `refusalSentences`), `server/managed/story-templates.mjs` (`resolveTemplate`), `server/managed/document-kinds.mjs`.

## Steps and checks

- [x] Unit tests: follow latest, pin, same-major follow, a theme major held back until a design accepts it, nearest layer wins key by key, an override in `dark` only leaves `light` inherited, artwork merges by slug.
- [x] Moving the corporate tokens from the template into a theme computes a patch; removing an extension role computes a major (unit tests).
- [x] An approved story's as-approved view is unchanged by a later theme minor while its live view changes (DB test).
- [x] The emitter's output for a fixture theme equals a checked-in snapshot and contains no key outside `THEME_TOKEN_NAMES` and the extension schema.
- [x] Resolving 500 stories issues a bounded number of queries (DB test asserts the count, not only the result).
- [x] `pnpm gate` green on the item's tree, plus the DB suites and walk steps named above (`--only`), reported with exact results.

## Effort

M (3 days).

## Owner-gated steps

None.
