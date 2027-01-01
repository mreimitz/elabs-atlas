---
type: "Roadmap Item"
title: "The reuse rate"
description: "Whoever runs an installation sees the share of new assets that build on an existing part, for people and for assistants, with three guard figures."
tags: ["roadmap", "DG-692"]
timestamp: "2027-01-01T16:00:00Z"
status: "planned"
milestone: "R1-C"
depends_on: ["DG-684"]
mcp: "in-item"
---
# The reuse rate

## Goal

Whoever runs an installation sees the share of new assets that build on an existing part, for people and for assistants, with three guard figures.

## Why it matters

It is the one number that says whether governed reuse works, and the answer to who cares.

## Milestones

- [ ] **The figure is stored daily** per installation and per folder: assets made, assets that build on at least one existing part, and the same for assets whose first version an assistant made. Designs and templates are not counted as reuse. Proof: database suite whose figure equals the query of [DG-684](/Roadmap/DG-684-reuse-baseline-measurements/item.md) on the same fixture
- [ ] **Three guards,** each shown as "not measured yet" until its item has landed: offers passed with a reason ([DG-687](/Roadmap/DG-687-already-in-atlas/item.md)), days from needs review to confirmed ([DG-688](/Roadmap/DG-688-standing-and-confirm/item.md)), presentations started with every part confirmed ([DG-689](/Roadmap/DG-689-changed-since-last-shown/item.md)). Proof: database suite with and without each source
- [ ] **On the statistics page,** by month, for the installation and for a folder. A folder a person may not open is not in their figure. Proof: unit tests; walk step
- [ ] **MCP:** the same figures, in the stats tools or as `figures` on the `lineage` facade if [DG-686](/Roadmap/DG-686-lineage-mark-modal-list/item.md) has landed. Proof: database suite over MCP

## Scope

In: the figure, its guards, one page, MCP. Out: figures per person; any ranking.

**Size:** S: about a week.

**Needs:** [DG-684](/Roadmap/DG-684-reuse-baseline-measurements/item.md) for the tested query and the baseline to compare with.

**Needed by:** nothing.

## MCP

The reuse figures for an installation or a folder.

## Test / gate

`pnpm gate`; the unit files this item writes or changes; the database suite it adds (`scripts/integration/managed-reuse-figures.test.mjs`, run with `node scripts/test-managed-db.mjs --suite`); the walk steps that show the changed surfaces, with `--only`. The builder lists them with time estimates first. No full walk for this item alone.

## For the coding agent

- Build from this item and slice 6 of the [contract draft](/Research/RS-53-governed-reuse-trust-reuse/outputs/2027-01-01-first-release-contract-draft.md). The query is `reuse_rate_90d` in [lineage-baseline.sql](/Research/RS-53-governed-reuse-trust-reuse/outputs/spikes/lineage-baseline.sql); it ran on the real schema with synthetic data.
- A version records how it was made: `revisions.revision_kind` is `mcp` for an assistant. The first version decides who made the asset.
- The statistics page and its shared parts: `src/stats/statistics-page.tsx`, `stats-parts.tsx`; the daily jobs: `server/managed/daily-jobs.mjs`; the MCP stats tools: `server/managed/mcp/stats-tools.mjs`.
- Use the library's `MetricCard` and charts; draw no tile by hand.
- Permissions are enforced on the server, per item, for the caller. Nothing in an answer names an asset the caller may not open; such assets are a number only. A count that was stopped says so.
- The capability reaches MCP in this item: the tool or verb, its row in `docs/managed-mcp.md`, the skill reference, the contract version (project rule, DG-330).
- Build and check in hosted mode (`pnpm dev`). Follow `.claude/CLAUDE.md`: list the checks with time estimates first, fail-without-fix proof for every bug-fix test, one squash commit, READY to the supervisor.
- Run `pnpm words:check` before READY: this work adds text.

## Linked research

- [RS-53](/Research/RS-53-governed-reuse-trust-reuse/topic.md): [Reuse people feel](/Research/RS-53-governed-reuse-trust-reuse/outputs/2027-01-01-reuse-people-feel.md) (section 8), [contract draft](/Research/RS-53-governed-reuse-trust-reuse/outputs/2027-01-01-first-release-contract-draft.md) (slice 6, facts F2 and F5)
- [Delivery plan](/Roadmap/plans/2027-01-01-governed-reuse-plan.md)
