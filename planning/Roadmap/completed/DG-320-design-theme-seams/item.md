---
type: "Roadmap Item"
title: "Theme and design seams: schemas, kinds, slots, migrations, routes"
description: "Every shared seam of the design home lands once: the theme and document-design schemas, the two kinds, the Design root and its sections, the defaults and as-approved tables, the shipped base theme's version and token table, and the Design routes."
tags: ["roadmap", "DG-320"]
timestamp: "2026-12-06T19:28:58Z"
status: "done"
depends_on: ["DG-228"]
effort: "M (3 days)"
mcp: "follow-up DG-335"
priority: "P1"
---

# Theme and design seams: schemas, kinds, slots, migrations, routes

## Goal

Every shared seam of the design home lands once: the theme and document-design schemas, the two kinds, the Design root and its sections, the defaults and as-approved tables, the shipped base theme's version and token table, and the Design routes.

## Why it matters

The theme model (H9, H10) and the parallel design items all build on these seams; landing them alone first avoids conflicting migrations and schema edits.

## Milestones

- [x] Schemas and kinds: theme.v1, document-design.v1, additive story-template change, kinds registered
- [x] Design root and sections exist per tenant, readable by all, writable by named owners (DB suite)
- [x] Shipped base theme: version 1.0.0 and generated token table from src/themes/org
- [x] Migrations additive, earlier checksums unchanged; Design routes in managed-api.v1

## Linked research

- [RS-27](/Research/RS-27-design-home/topic.md)

## Concept

[RS-27 design home concept](../../../Research/RS-27-design-home/outputs/2026-11-07-design-home-concept.md) (item table §10, quality bar §6). Owner decisions H1–H10 in [the decisions note](../../../Research/RS-27-design-home/notes/2026-11-07-owner-decisions.md).

## Scope

**In:**

- `schema/theme.v1.json` (base-token overrides by scheme, validated against `THEME_TOKEN_NAMES` of `@elabs-ai/components-tokens` 6.0.0; the extension groups `brand`, `fonts`, `logos`, `artwork`, `slide`, `document`, `diagram`, `illustration`; `extends` with depth at most 2).
- `schema/document-design.v1.json` (`family: plain | whitepaper`, `theme`, overrides, zones) and the shared `$defs/zone`.
- Additive change to `schema/story-template.v1.json` (`theme`, `theme-version`, zone, conditional requirements); optional `theme` in diagram front matter.
- Kinds `theme` and `document-design` in `server/managed/asset-kinds.mjs`; migrations for kinds and slots (`design-root`, `design-themes`, `design-stories`, `design-documents`) and for defaults and as-approved records (concept §3.6).
- Shipped base: `version: "1.0.0"` beside `orgThemes` in `src/themes/org/theme.ts`, a build step generating a React-free token table from `org-light.css` and `org-dark.css`, and the extension defaults module (each role's default base token, concept §3.3).
- Empty design services wired in `server/managed/composition.mjs` and `app.mjs`; Design routes in `schema/managed-api.v1.json`.

**Out:** Any UI, any data migration, resolution logic (DG-321).

## Depends on

DG-228.

## Files to reuse

Migrations 064 (slots), 078 (kind checks), 079 (sealed records); `server/managed/content-compatibility.mjs`; the `story-template` kind entry; `THEME_TOKEN_NAMES`.

## Steps and checks

- [ ] A fresh tenant has the Design root and three sections, readable by every signed-in account and writable only by named owners; an administrator grant on one section lets that owner write only there (new DB suite, proposed `hosted-design-area`).
- [ ] Both new schemas validate the fixtures; a theme with an unknown token key, a colour outside `tokens`/extension groups, or `extends` deeper than 2 is refused with a plain sentence (unit tests).
- [ ] Every stored story template still validates against the widened schema (unit test over the seed and fixtures).
- [ ] The generated token table has 241 tokens for each of `org-light` and `org-dark`, and a unit test fails when the CSS and the table disagree.
- [ ] Migration checksums of 001 to the last existing migration unchanged; `pnpm gate` and the new DB suite green.
- [ ] `pnpm gate` green on the item's tree, plus the DB suites and walk steps named above (`--only`), reported with exact results.

## Effort

M (3 days).

## Owner-gated steps

None.
