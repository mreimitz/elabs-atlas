---
type: "Roadmap Item"
title: "Featured publications and the announcement line on Home"
description: "An administrator features up to two Public publications, shown first in New in Public with a Featured label, and may show an announcement as one dismissible line on Home."
tags: ["roadmap", "DG-494"]
timestamp: "2026-12-02T12:15:29Z"
status: "done"
depends_on: ["DG-489"]
mcp: "in-item"
release: "unscheduled"
---

# Featured publications and the announcement line on Home

## Goal

An administrator features up to two Public publications, shown first in New in Public with a Featured label, and may show an announcement as one dismissible line on Home.

## Why it matters

Whoever runs a rollout has no way to steer what everyone sees first; announcements exist as email only.

## Milestones

- [x] Administrators set and clear featured publications; everyone else reads them
- [x] An announcement can be marked to show on Home until a date; each person can dismiss it
- [x] Featured reaches MCP for administrators and is documented; the announcement flag follows the standing rule that announcements have no MCP tools
- [x] The label and the line take their colours from the theme

## Linked research

- [RS-39](/Research/RS-39-home-page/topic.md)

## Steps and checks

Checks stay light while building (owner preference, and step 4 of the `next-wp` skill): an implementer runs only the test files it wrote or changed, with `node --test`, and names every DB suite and walk step it wrote or changed. The lead runs `pnpm gate`, those suites and those walk steps once, on the item's branch before it lands (the "End checks" step). `pnpm gate --full`, `pnpm check`, `pnpm test`, `--db all` and the whole walk are the test supervisor's: send READY with the SHA, what ran, and what changed but did not run. Browser checks are named walk steps at the end, not after every step.

1. **Read first.** The [build specification](../../../Research/RS-39-home-page/outputs/2026-11-30-home-build-spec.md); the [draft contract](../../../Research/RS-39-home-page/outputs/2026-11-30-contract-home-reads.md) section 5; the [prototype](../../../Research/RS-39-home-page/outputs/home-prototype.md) states `#returning` and `#reader` (the Featured label, the announcement line); `docs/managed-platform-contract.md`, "Announcements" (DG-312); `server/managed/announcement-services.mjs`; `src/settings/announcements-tab.tsx`, `announcements-client.ts`; the library listing route; the administration tools in `docs/managed-mcp.md`.
2. **Confirm the contract** and write section 5 into the platform contract. Featured: the ordered list of at most two publication ids, set by administrators (`PUT /api/v1/admin/home/featured`, everyone else 404), read by everyone who may read publications (`GET /api/v1/home/featured`); a withdrawn publication or one that left Public is dropped by the read. Announcement: "show on Home until" on an announcement, `GET /api/v1/home/announcement`, and a per-person dismissal. Additive migrations. DB suite for each rule.
3. **Setting them.** Featured: "Feature on Home" and "Stop featuring" in a Public publication's item menu for administrators, refused with a clear message when two are set. Announcement: one switch and a date in the existing announcement editor. Showing on Home needs no email: on a server with email off the editor still offers it, where today it offers nothing to send.
4. **Home.** New in Public shows featured publications first with "Featured" in `text-primary-text` before the kind, never repeated in the row. The announcement is one row above Continue: icon, one sentence, its link, and Dismiss as a bare icon button with a tooltip; absent with none.
5. **MCP.** Administrators set and clear featured publications on the administration facade; documented, with the skill reference and the contract version bump. Announcements have no MCP tools (platform contract, "Announcement emails"); the Home flag keeps to that.
6. **End checks.** `pnpm gate`; the DB suites; in `pnpm dev`, in every shipped theme, light and dark. Walk steps: an administrator features a publication and a second account sees it first with the label; withdrawing it removes it; an announcement marked for Home shows for a second account, is dismissed there and stays for a third.

## Inputs

- [build specification](../../../Research/RS-39-home-page/outputs/2026-11-30-home-build-spec.md) sections 4, 6, 7; [draft contract](../../../Research/RS-39-home-page/outputs/2026-11-30-contract-home-reads.md) section 5.
- [prototype](../../../Research/RS-39-home-page/outputs/home-prototype.md) states `#returning`, `#reader`.

## Decisions already taken

- Owner, 2026-11-30: the colours in the prototype and the state images are an example (the hosted light theme as read that day, and an approximated dark set). They are not the design. Every colour, type size, radius, shadow and line measure comes from a theme token or an existing utility as mapped in build specification sections 4 and 5. No hex, `rgb()` or `oklch()` literal, no arbitrary Tailwind colour value, no value read off the prototype, no new token. The result is checked in every shipped theme, light and dark.
- Controls follow `.claude/rules/ui-controls.md`: one accent control on the page (New asset), gray plates where the prototype draws outlined buttons, bare icon buttons with tooltips, one border per thing (build specification section 7).
- At most two featured publications.
- One announcement on Home at a time: the newest one marked for it.
- Featured is a label, not a badge with a border and not a second accent.

## Boundaries

- No ranking by popularity and no personal recommendations.
- The announcement email does not change.
- Hosted mode only; nothing may work only in the retiring local mode.

## Stop conditions

1. A colour, type, shape or line role has no token or utility in build specification sections 4 and 5: stop and ask; do not add a token, a utility or a local value.
2. The announcement text is stored as formatted blocks that cannot be reduced to one plain sentence on the server: stop and ask how to cut it.

## Delivery track

[Home: order and how one orchestrator runs it](../../plans/2026-11-30-home-plan.md).
