---
type: "Research Output"
title: "Open-source split: neutral core, organization pack and the organization fork"
description: "Plan for turning Atlas into a neutral open repository (elabs-atlas) as the main place of development, with the source repository as a fork that adds one organization pack (theme and seed) and pulls upstream without conflicts: findings from the repository at commit cc0f2f224, owner decisions of 2026-11-13 and 2026-11-14, three approaches compared, the pack contract, eight phases with acceptance checks, guard rules and proposed roadmap items."
tags: ["research", "output", "RS-30"]
timestamp: "2026-11-14T00:06:15Z"
status: "review"
---

# Open-source split: neutral core, organization pack and the organization fork

Date: 2026-11-14. Repository at commit cc0f2f224 (main). Read-only survey: no product file was changed, no gate or test was run.

## 1. Intent

Atlas was always meant to be an open platform for many companies. Today it lives in one repository, the source repository, that mixes the product with the organization's brand, catalog, sample content and planning history.

Target state:

- **elabs-atlas** is a new repository, free of anything the organization-specific, and the place where all product development happens.
- **the source repository** is a fork of it. It carries the organization's adjustments and can pull every new elabs-atlas version without those adjustments breaking.
- A company that forks elabs-atlas changes the **theme** and the **seed content** and nothing else. It never has to edit code or logic (owner, 2026-11-14).

## 2. Owner decisions

| Date       | Decision                                                                                                                                                                              |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-13 | The code is the owner's intellectual property, built in spare time; publishing is cleared. The organization benefits from ongoing development in elabs-atlas.                                       |
| 2026-11-13 | First open version: Microsoft sign-in only, for any company's own tenant, on Azure or on its own servers with Docker. Other sign-in systems are a later item.                           |
| 2026-11-13 | Licence: free for all uses, Apache 2.0.                                                                                                                                                 |
| 2026-11-14 | The `@elabs-ai/components-*` interface packages are installable by outside users.                                                                                                       |
| 2026-11-14 | Approach: fork with an organization pack (section 4, option B).                                                                                                                         |
| 2026-11-14 | Generic catalog section in the open version: the plain-named entries keep their names and get freely licensed line icons. The organization fork puts its own artwork back and adds its extras. |
| 2026-11-14 | Icons of other vendors (AWS, Azure, Google Cloud, Kubernetes and others) stay in the open version; the owner states they are open source.                                               |

## 3. Findings

### 3.1 Size of the entanglement

1,121 of 9,813 tracked files mention the organization (case-insensitive search).

| Area                                                                                  | Files | Treatment                                             |
| ------------------------------------------------------------------------------------- | ----- | ----------------------------------------------------- |
| Tests and fixtures (`scripts/tests`, `tests`, `scripts/integration`, `scripts/fixtures`) | ~380  | Rewrite on neutral sample data; the organization-only tests move to the pack |
| Planning records and findings (`planning`, `docs/findings`, `docs/releases`)           | ~370  | Stay in the source repository as history; elabs-atlas starts a fresh bundle |
| Product code (`src`, `server`, `schema`)                                              | ~170  | Neutralize, or read from the pack                     |
| Catalog, icons, starters, templates, examples                                         | ~70 plus 1,694 icon files | Move to the pack                    |
| Tooling (`scripts/org-curation`, importers, `mcp/skills`, `.claude`)                  | ~30   | Curation tools move to the pack; skills are neutralized |

### 3.2 The catalog seed

- `catalog/parts/generic.yaml` has 571 entries. **Every one** points at the icon pack `org-generic` (1,652 files in `public/icons/org-generic`), which is the organization's official artwork taken from the organization's internal toolkit (`scripts/org-catalog-source-inventory.json`, `scripts/org-catalog-icons.json`).
- 132 of the 571 entries have plain names (`users`, `browser`, `database` and so on). 439 carry the prefix `qds-` and exist only because the organization artwork exists.
- `catalog/<org>.yaml` (67 products) and `catalog/parts/<org>.yaml`, `catalog/parts/<org>-capabilities.yaml` are the organization's product catalog; 38 entries use `org-generic` artwork, 42 files sit in `public/icons/org`.
- `catalog/design.yaml`: 15 of 25 document decorations were extracted from the organization slide master, one more is derived from the organization logo. 9 were drawn for Atlas and are neutral.
- `catalog/parts/connectivity.yaml` already uses the freely licensed Lucide line icons (17 entries). This is the set the neutral Generic section will use.
- Server logic is tied to the organization seed: `server/managed/curated-generic-catalog.mjs` requires `qds-` entries and `org-generic/` icon paths to accept a catalog release, and `server/managed/catalog-curation-baseline.json`, `official-catalog-icons.mjs`, `official-catalog-collection.mjs` and the MCP guides name the organization entries. The illustration kit (`src/illustration/kit`) and the dialect's illustration definitions in `src/spec/dialect` reference the same artwork.
- `THIRD_PARTY_ICONS.md` records an internal-use ruling ("no licensing stops apply in this folder"). That text does not fit a public repository and is replaced by a notice file listing source, version and licence per icon set.

### 3.3 Seams that already exist

- A neutral theme in `src/themes/corporate` next to `src/themes/org` (which holds the organization's fonts, a brand asset).
- A content root indirection in `src/themes/content-root.mjs`.
- Sign-in and deployment are configured by `ATLAS_*` settings (tenant, client, groups, registry, resource group); the Bicep template takes parameters.
- Icon packs are registered in one place (`src/icons/register-packs.ts`, `src/icons/index.json`).

### 3.4 History

Commit messages, file names and old file contents name the organization throughout. No rewrite of the existing history can be shown to be clean, so elabs-atlas starts with a fresh history.

## 4. Approaches

| Option                             | How it works                                                                                                                                                 | Trade-off                                                                                                              |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| A. Plain fork, edits in place      | the source repository changes shared files wherever the organization needs something different.                                                                                    | No preparation, but every upstream pull conflicts and forks must edit code. Rejected.                                  |
| B. Fork with an organization pack  | The core reads theme and seed from one pack folder. elabs-atlas ships a neutral pack; a fork replaces or adds a pack and touches nothing else.               | Needs the seam built first. Pulls stay conflict-free because the two repositories change different paths. **Chosen.**  |
| C. No fork, pack-only repository   | the source repository holds only the pack and deploys a released elabs-atlas image with the pack mounted.                                                              | Cleanest, but needs a frozen, versioned pack contract and a runtime-loaded theme. A later step that B prepares.        |

## 5. The organization pack

One folder, `pack/`, is the only place a fork edits. Everything in it is data or styling; none of it is logic.

| Part                  | Content                                                                                           | Today                                                         |
| --------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Manifest              | Organization name, product wording, default theme, which seed files apply                         | Scattered strings in `src/shell`, `src/settings`, `src/home`, email text |
| Theme                 | Light and dark styles, tokens, fonts, logo, document and story designs                            | `src/themes/org`, `src/themes/corporate`                     |
| Icon packs            | Extra icon folders and per-id icon overrides                                                      | `public/icons/org`, `public/icons/org-generic`              |
| Catalog seed          | Vendor files, parts, hierarchy, curation baseline                                                 | `catalog/`, `server/managed/catalog-curation-baseline.json`   |
| Decorations           | Document artwork                                                                                  | `catalog/design.yaml`, `public/icons/design`                  |
| Starter content       | Starters, templates, examples, components                                                         | `workspace/`                                                  |
| Deploy parameters     | Tenant, groups, registry, resource names, release task values                                     | `infra/azure` parameter files, `scripts/deploy` settings      |
| Pack tests            | Checks that only make sense for this organization's content                                       | Parts of `scripts/tests`, `tests`                             |

Rules of the contract:

1. **Layering.** The neutral base seed always loads. A pack adds entries and may override the icon, name and description of a base entry by its id. A pack never removes a base id, so a diagram written against base names renders in every fork.
2. **Stable ids.** The organization pack keeps every id and theme name stored in production content today (`qds-*`, `org/*`, `org-generic/*`, theme names). No data migration is needed.
3. **Core names nothing.** Core code accepts any pack that passes a schema check; it holds no organization name, id prefix or icon path. The check in `curated-generic-catalog.mjs` becomes "the pack's entries are well-formed" instead of "entries are the organization's".
4. **No logic in the pack.** A pack contains YAML, JSON, CSS, fonts, images and settings. If a fork needs behaviour, that is a feature request upstream, guarded by a setting.
5. **Versioned.** The manifest states the contract version it was written for; the core refuses a pack that is too old with a clear message, and upstream release notes list every contract change.

Neutral base seed in elabs-atlas: the 132 plain-named Generic entries on Lucide icons, the vendor sections other than the organization, Connectivity, the 9 neutral decorations, the neutral theme, and neutral starters and examples.

## 6. Phases

Phases 1 to 5 happen inside the source repository, so the organization production keeps releasing and every step is proven on the live product before anything is cut.

| #   | Phase                    | What happens                                                                                                                                                      | Acceptance check                                                                                              |
| --- | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| 1   | Inventory                | Every the organization-mentioning file is classified: neutralize, move to pack, or the organization history. The dialect and schema are audited first.                                    | A checked-in list covers all files; zero unclassified.                                                        |
| 2   | Pack seam                | The manifest, the loader and the layering rule are built; theme, icons, catalog, decorations, starters, wording and deploy parameters are read through the pack. | The app starts with the neutral pack and with the organization pack; the hosted walk passes with the organization pack.        |
| 3   | Neutral seed             | The 132 Generic entries get Lucide icons in the base; the organization pack overrides them and adds the 439 extras, the organization catalog and the 16 the organization decorations.        | With the organization pack, catalog output and rendered diagrams are identical to today (existing baselines).          |
| 4   | Neutral tests            | Fixtures and tests use base ids; the organization-only checks move into the pack.                                                                                              | The unit gate passes with the neutral pack alone.                                                              |
| 5   | Guard                    | A gate check fails on forbidden words (the organization, Data Integration, source, tenant and subscription names) outside `pack/` and the history folders.                               | Zero hits; a planted hit fails the gate.                                                                       |
| 6   | Cut elabs-atlas          | A snapshot without the organization pack and without the planning history becomes one fresh commit in a private repository: Apache 2.0 licence, notice file for icon sets, secrets scan, neutral product description, empty planning bundle, instruction package. | A clean clone installs and passes the gate without private credentials; the word check over files and history is empty; it runs with Docker and a Microsoft tenant by the documented steps. |
| 7   | Re-root the source repository      | New main is elabs-atlas main plus commits that add the organization pack and the planning history. The old history is kept as an archive branch.                          | Merging a new upstream commit gives zero conflicts; full proof and hosted walk pass; production looks unchanged after release. |
| 8   | Go public, move the work | elabs-atlas becomes public. Features are built there; the source repository receives pack changes, upstream merges and releases.                                             | A feature built upstream reaches the organization production by merge and release alone.                                   |

## 7. Rules that keep the fork healthy

- **Fork-diff check** in the source repository: any file that differs from upstream outside `pack/`, `planning/`, `docs/findings/`, `docs/releases/` and a short written allowlist fails the gate.
- **Database migrations exist only upstream.** A fork adds none; seed content is data loaded through the pack.
- **Upstream first.** A fix needed by the organization production is made in elabs-atlas and pulled; an emergency fix made in the fork is sent upstream the same day and the fork-diff check stays red until it is.
- **Release from the fork.** the organization's Azure release keeps running from the source repository with the pack's deploy parameters.

## 8. Risks

- **Stored content.** Production documents reference catalog ids and theme names. Rule 2 of the contract covers this; phase 3's identical-output check is the proof.
- **Depth in the file format.** `src/spec` has 33 files mentioning the organization, and three generated schema files do. Phase 1 decides for each whether it is sample text or a real format dependency. A real dependency would add a dialect change to phase 2.
- **Concurrent work.** Other sessions and the story branch keep landing while phases 2 to 5 run. Each phase is a normal roadmap item on main, so no freeze is needed until the day of phase 7.
- **Vendor artwork.** The owner ruled that other vendors' icons may ship. The notice file records source, version and licence per set so the ruling can be checked later; the vendors' terms were not read for this plan.
- **Brand leakage.** organization fonts, logos and slide-master artwork must never reach elabs-atlas. Phase 5's check covers words; phase 6 adds a file-hash check against the organization icon inventory.

## 9. Proposed roadmap items

One item per phase 1 to 7, created with the planning tool after approval; phase 8 is an owner step. Phase 2 is the largest and is split by pack part (theme and wording; catalog and icons; starters and decorations; deploy parameters) so parts can be built in parallel. Later items, not part of this plan: other sign-in systems; the pack-only repository (option C).

Work in elabs-atlas itself (phase 6 onward) is done by a session opened in that repository; this repository's sessions do not write there.

## 10. Not verified

- Whether the `@elabs-ai/components-*` packages contain organization themes or fonts (the owner confirmed only that they install).
- The licence terms of each vendor icon set.
- Whether the organization mentions in `src/spec` and `schema` are format dependencies or sample text.

# Citations

- Catalog and icons: `catalog/README.md`, `catalog/parts/generic.yaml`, `catalog/<org>.yaml`, `catalog/parts/<org>.yaml`, `catalog/parts/<org>-capabilities.yaml`, `catalog/parts/connectivity.yaml`, `catalog/design.yaml`, `public/icons/`, `THIRD_PARTY_ICONS.md`, `scripts/org-catalog-source-inventory.json`, `scripts/org-catalog-icons.json`, `scripts/org-curation/README.md`.
- Seed and catalog code: `server/managed/curated-generic-catalog.mjs`, `server/managed/catalog-curation-baseline.json`, `server/managed/official-catalog-icons.mjs`, `server/managed/official-catalog-collection.mjs`, `server/managed/hosted-catalog-seed.mjs`, `src/icons/register-packs.ts`, `src/icons/index.json`.
- Theme: `src/themes/org/`, `src/themes/corporate/`, `src/themes/content-root.mjs`.
- Deployment and sign-in: `infra/azure/`, `infra/local-entra/`, `scripts/deploy/`, `server/managed/config.mjs`.
- Product policy: `PRODUCT.md`, `package.json`.
- Counts: `git grep -il org` and `git ls-files` at commit cc0f2f224; entry counts by key pattern in `catalog/parts/generic.yaml`.
- Owner decisions: session of 2026-11-13 and 2026-11-14, recorded in section 2.
