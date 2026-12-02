---
type: "Roadmap Item"
title: "Your published work on Home"
description: "An author sees their three most viewed publications of the last 30 days with views, open comments and how many assets use each, linking to the statistics of the asset."
tags: ["roadmap", "DG-495"]
timestamp: "2026-12-02T08:47:14Z"
status: "done"
depends_on: ["DG-489"]
mcp: "excluded: Home-only aggregation of reads MCP already has (owner 2026-12-01)"
release: "unscheduled"
---

# Your published work on Home

## Goal

An author sees their three most viewed publications of the last 30 days with views, open comments and how many assets use each, linking to the statistics of the asset.

## Why it matters

Authors cannot see at a glance that their work is read and used, which is what keeps them publishing.

## Milestones

- [x] One read returns the three rows; own views and MCP reads follow the statistics rules
- [x] The block matches the prototype in layout and is absent for a person without publications
- [x] Colours, type and lines from the theme

## Linked research

- [RS-39](/Research/RS-39-home-page/topic.md)

## Steps and checks

Checks stay light while building (owner preference, and step 4 of the `next-wp` skill): an implementer runs only the test files it wrote or changed, with `node --test`, and names every DB suite and walk step it wrote or changed. The lead runs `pnpm gate`, those suites and those walk steps once, on the item's branch before it lands (the "End checks" step). `pnpm gate --full`, `pnpm check`, `pnpm test`, `--db all` and the whole walk are the test supervisor's: send READY with the SHA, what ran, and what changed but did not run. Browser checks are named walk steps at the end, not after every step.

1. **Read first.** The [build specification](../../../Research/RS-39-home-page/outputs/2026-11-30-home-build-spec.md); the [draft contract](../../../Research/RS-39-home-page/outputs/2026-11-30-contract-home-reads.md) section 8; the [prototype](../../../Research/RS-39-home-page/outputs/home-prototype.md) state `#returning` (the side column's third block); `docs/managed-platform-contract.md` on statistics (DG-205, DG-217); `server/managed/stats-rollup.mjs`; `src/stats/stats-client.ts`, `stats-model.ts`; `src/managed/used-in.ts`; the comment listing.
2. **Confirm the contract** and write section 8 into the platform contract. `GET /api/v1/me/published`: the person's publications ordered by people's views in the last 30 days, with `views30d`, `mcpReads30d`, `openComments`, `usedIn`. Built from the rollup, the comment threads and the used-in index, one bounded query each. DB suite: own views are not counted; MCP reads are separate; a withdrawn publication is absent; the limit holds.
3. **Block.** Under Since your last visit: a heading with "Statistics" (opens the statistics page), three rows of title and one line of figures, each row opening the asset's statistics. A figure of zero is left out of its line. Absent for a person without publications.
4. **End checks.** `pnpm gate`; the DB suite; in `pnpm dev`, in every shipped theme, light and dark. One walk step: a second account views a publication and the owner's row counts it; the owner's own view does not.

## Inputs

- [build specification](../../../Research/RS-39-home-page/outputs/2026-11-30-home-build-spec.md) sections 3, 4; [draft contract](../../../Research/RS-39-home-page/outputs/2026-11-30-contract-home-reads.md) section 8.
- [prototype](../../../Research/RS-39-home-page/outputs/home-prototype.md) state `#returning`.

## Decisions already taken

- Owner, 2026-11-30: the colours in the prototype and the state images are an example (the hosted light theme as read that day, and an approximated dark set). They are not the design. Every colour, type size, radius, shadow and line measure comes from a theme token or an existing utility as mapped in build specification sections 4 and 5. No hex, `rgb()` or `oklch()` literal, no arbitrary Tailwind colour value, no value read off the prototype, no new token. The result is checked in every shipped theme, light and dark.
- Three rows, the last 30 days, the statistics rules as they are.
- No charts on Home.

## Boundaries

- No new statistics and no change to how views are counted.
- Hosted mode only; nothing may work only in the retiring local mode.

## Stop conditions

1. A colour, type, shape or line role has no token or utility in build specification sections 4 and 5: stop and ask; do not add a token, a utility or a local value.
2. The three figures cannot be read in one bounded query each on the pilot data: stop and report the numbers.

## Delivery track

[Home: order and how one orchestrator runs it](../../plans/2026-11-30-home-plan.md).
