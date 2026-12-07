---
type: "Roadmap Item"
title: "Theme bindings: hero + default profiles per theme family; AWS/Azure/GCP theme families app-side; neutral theme owner colouring; theme menu wording"
description: "Theme bindings: hero + default profiles per theme family; AWS/Azure/GCP theme families app-side; neutral theme owner colouring; theme menu wording"
tags: ["roadmap", "DG-42", "unscheduled", "deferred", "P2"]
timestamp: "2026-12-07T09:37:11Z"
status: "done"
depends_on: ["DG-37"]
effort: "M (2–3 days)"
mcp: "n/a: dropped by owner decision 2026-10-10, no hosted capability"
priority: "P2"
release: "unscheduled"
source: "planning/Research/RS-04-visual-lens/outputs/2026-09-27-visual-lens-concept.md, planning/Research/RS-05-style-system/outputs/2026-09-27-style-system-concept.md — S1, S2, S3; style-system concept §6.1"
track: "deferred"
---

# DG-42 Theme bindings

## Current scope — 2026-10-02

The organization Bright/Dark/System presentation and bindings are delivered. Broader vendor/theme-family expansion remains deferred and requires a new product decision; it is not part of the organization internal launch.

The remaining historical feature specification below is design input, not an instruction to override [CURRENT.md](../../plans/current.md).

Read both concept docs (`2026-09-27-visual-lens-concept.md`, `2026-09-27-style-system-concept.md`, decisions S1–S9) and `docs/verified-apis.md` first.

## Finding

- The hero is app-level and attached to the theme (S1): a theme family binds hero + default technical/visual profiles; AWS/Azure/GCP need theme families that do not exist yet — built app-side first (S2), promoted to the repo's `themes/` later with the usual fidelity review; the neutral theme has no hero and colours by owner (S3).

## Change

1. `AtlasThemeBinding` type + `atlas.ts` per family; the resolver takes the active theme's binding as the cascade root. 2. New families aws/azure/gcp: tokens from the vendors' published palettes (AWS Squid Ink `#232F3E` etc.; Azure/GCP approximate), light + dark, `theme.ts`, `atlas.ts` (hero = vendor, profiles = their reference/solution profiles from DG-39; until then atlas-*). 3. Theme menu: 'the organization · hero the organization · the organization marketecture'. 4. Neutral: owner-coloured visual lens.

## Acceptance

- Switching theme the organization → Snowflake changes hero (Snowflake boxes turn hero-coloured, the organization turns other) and the default profiles; neutral theme shows four owner fills; the three new families pass the app's audit and render the shell correctly light/dark.

## Test / gate

When this deferred item is explicitly scheduled, revalidate its APIs and scope against the current standalone repository. Run `pnpm check`, focused tests, and real browser evidence appropriate to the change. Preserve local mode, existing organization presentation, and read-only diagram guards. Old monorepo/off-CI commands are not applicable.

## Scheduling boundary

Closed without further delivery (owner decision 2026-10-10); it was never a dependency of the Azure internal release. Re-harden before implementation; filing or retaining it does not authorize implementation, external publication, or changes in another repository.

## Original roadmap metadata

Preserved verbatim from `roadmap/DG-42-theme-bindings.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-42
title: "Theme bindings: hero + default profiles per theme family; AWS/Azure/GCP theme families app-side; neutral theme owner colouring; theme menu wording"
status: planned
track: deferred
priority: P2
effort: M (2–3 days)
depends_on: [DG-37]
touches:
  - themes/<slug>/atlas.ts (new per family: org, snowflake, clickhouse, salesforce, neutral)
  - themes/{aws,azure,gcp}/ (new app-side families: css + theme.ts + atlas.ts)
  - scripts/copy-themes.mjs (merge repo families + app-side families)
  - src/shell/theme-menu.tsx (hero + profiles in the label)
  - src/style/resolve-style.ts (theme as the cascade root)
source: docs/2026-09-27-visual-lens-concept.md, docs/2026-09-27-style-system-concept.md — S1, S2, S3; style-system concept §6.1
release: unscheduled
```
