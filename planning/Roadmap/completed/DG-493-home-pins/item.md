---
type: "Roadmap Item"
title: "Pins: a person's own shortcuts on Home"
description: "A person pins folders and assets from any item menu; Home shows them as a row of tiles under Continue, in the order the person chose, and the list reaches MCP."
tags: ["roadmap", "DG-493"]
timestamp: "2026-12-02T04:58:14Z"
status: "done"
depends_on: ["DG-489"]
mcp: "in-item"
release: "unscheduled"
---

# Pins: a person's own shortcuts on Home

## Goal

A person pins folders and assets from any item menu; Home shows them as a row of tiles under Continue, in the order the person chose, and the list reaches MCP.

## Why it matters

The Folders band is removed from Home; pins give back fast access to the few places a person actually goes, chosen by them.

## Milestones

- [x] Pin and Unpin in the item and folder menus; at most eight pins; reorder and remove in an Edit pins dialog
- [x] Pins are stored per person on the server and drop silently when access ends
- [x] Pinned row matches the prototype in layout, with crop marks from the hairline utility
- [x] MCP reads and sets pins; documented

## Linked research

- [RS-39](/Research/RS-39-home-page/topic.md)

## Steps and checks

Checks stay light while building (owner preference, and step 4 of the `next-wp` skill): an implementer runs only the test files it wrote or changed, with `node --test`, and names every DB suite and walk step it wrote or changed. The lead runs `pnpm gate`, those suites and those walk steps once, on the item's branch before it lands (the "End checks" step). `pnpm gate --full`, `pnpm check`, `pnpm test`, `--db all` and the whole walk are the test supervisor's: send READY with the SHA, what ran, and what changed but did not run. Browser checks are named walk steps at the end, not after every step.

1. **Read first.** The [build specification](../../../Research/RS-39-home-page/outputs/2026-11-30-home-build-spec.md); the [draft contract](../../../Research/RS-39-home-page/outputs/2026-11-30-contract-home-reads.md) section 6; the [prototype](../../../Research/RS-39-home-page/outputs/home-prototype.md) state `#returning` (the Pinned row) and state image `01`; `src/explorer/item-context-menu.tsx`, `src/explorer/item-actions-menu.tsx`, `src/managed/menu-entries.tsx` and the sidebar and Explorer folder menus (`folderMenuItems` in `src/managed/navigation.tsx`, `src/explorer/item-context-menu.tsx`), where an entry is added once for every menu (DG-489 removed Home's folder-tile menu); `src/shell/dialog-shell.tsx`; `docs/managed-mcp.md`, "Facade convention".
2. **Confirm the contract** and write section 6 into the platform contract. Store and routes: `GET` and `PUT /api/v1/me/pins` (additive migration). DB suite: eight is the limit and the ninth is refused with a clear error; order is kept; a pin whose target the person can no longer read or that is in Trash is absent from the answer and gone after the next write; another person's pins are never returned.
3. **Menus.** One entry, "Pin to Home" or "Unpin from Home", in the shared menu entries so the Explorer, the sidebar tree and Home's cards all get it. At eight pins the entry is disabled and its tooltip says why.
4. **Pinned row.** Under the Continue cards: tiles with `hairline-corners`, no border, the kind or folder icon, the name on one line, the place below; one row, wrapping only in a narrow window; absent with no pins. "Edit pins" opens a small dialog through `DialogShell`: the list with drag to reorder, keyboard reorder and Remove.
5. **MCP.** Verbs to read and set pins on the facade that holds the person's own settings; its row in `docs/managed-mcp.md`; the skill reference; the contract version bump.
6. **End checks.** `pnpm gate`; the DB suite; in `pnpm dev` compare the row with state image 01, in every shipped theme, light and dark. Walk steps: pin from the Explorer, see it on Home; reorder; remove access to a pinned folder as another account and see the tile gone; the ninth pin is refused.

## Inputs

- [build specification](../../../Research/RS-39-home-page/outputs/2026-11-30-home-build-spec.md) sections 4, 5, 6; [draft contract](../../../Research/RS-39-home-page/outputs/2026-11-30-contract-home-reads.md) section 6.
- [prototype](../../../Research/RS-39-home-page/outputs/home-prototype.md) state `#returning`; `scripts/spikes/rs39/states/01-returning-light.png` (layout and wording only).

## Decisions already taken

- Owner, 2026-11-30: the colours in the prototype and the state images are an example (the hosted light theme as read that day, and an approximated dark set). They are not the design. Every colour, type size, radius, shadow and line measure comes from a theme token or an existing utility as mapped in build specification sections 4 and 5. No hex, `rgb()` or `oklch()` literal, no arbitrary Tailwind colour value, no value read off the prototype, no new token. The result is checked in every shipped theme, light and dark.
- Controls follow `.claude/rules/ui-controls.md`: one accent control on the page (New asset), gray plates where the prototype draws outlined buttons, bare icon buttons with tooltips, one border per thing (build specification section 7).
- Pins are a person's own; no shared or default pins.
- At most eight.
- Crop marks mean a tile a person goes to.

## Boundaries

- No favourites elsewhere (no star in lists, no Pinned area in the sidebar).
- No new font size, colour or utility in the theme.
- Hosted mode only; nothing may work only in the retiring local mode.

## Stop conditions

1. A colour, type, shape or line role has no token or utility in build specification sections 4 and 5: stop and ask; do not add a token, a utility or a local value.
2. The shared menu entries cannot take one entry for every menu without a change per caller: stop and say which callers differ.

## Delivery track

[Home: order and how one orchestrator runs it](../../plans/2026-11-30-home-plan.md).
