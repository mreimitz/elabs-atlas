---
type: "Roadmap Item"
title: "Home for a new user: start here, examples and setup"
description: "A person with no asset of their own sees three ways to start (connect an assistant, start from a template, import a file), one approved example per kind, a short setup list derived from facts the server already holds, and what was shared with them."
tags: ["roadmap", "DG-491"]
timestamp: "2026-12-19T13:04:20Z"
status: "done"
depends_on: ["DG-489"]
mcp: "excluded: hiding the setup list (hideMySetup, family home-setup-hide) stays the person's own click on Home; the setup read is in-item as the inbox verb setup (getMySetup, MCP contract 5.15.0) (owner 2026-12-01)"
release: "unscheduled"
---

# Home for a new user: start here, examples and setup

## Goal

A person with no asset of their own sees three ways to start (connect an assistant, start from a template, import a file), one approved example per kind, a short setup list derived from facts the server already holds, and what was shared with them.

## Why it matters

A first visit shows recently changed Public diagrams and nine links, with no path to a first asset and no word about connecting an assistant, which is the product's premise.

## Milestones

- [x] New-user page matches state image 02 in layout, order and wording; the state comes from server facts, not from browser storage
- [x] Connect an assistant opens the MCP settings tab, whose first section after the server address is the personal key; the setup list ticks from stored facts and can be hidden
- [x] Examples come from the Examples section of Public, one per kind
- [x] Colours, type and lines from the theme; the three start buttons are gray plates, not outlined

## Linked research

- [RS-39](/Research/RS-39-home-page/topic.md)

## Steps and checks

Checks stay light while building (owner preference, and step 4 of the `next-wp` skill): an implementer runs only the test files it wrote or changed, with `node --test`, and names every DB suite and walk step it wrote or changed. The lead runs `pnpm gate`, those suites and those walk steps once, on the item's branch before it lands (the "End checks" step). `pnpm gate --full`, `pnpm check`, `pnpm test`, `--db all` and the whole walk are the test supervisor's: send READY with the SHA, what ran, and what changed but did not run. Browser checks are named walk steps at the end, not after every step.

1. **Read first.** The [build specification](../../../Research/RS-39-home-page/outputs/2026-11-30-home-build-spec.md); the [concept](../../../Research/RS-39-home-page/outputs/2026-11-30-home-concept.md) sections 3 and 4; the [draft contract](../../../Research/RS-39-home-page/outputs/2026-11-30-contract-home-reads.md) section 7; the [prototype](../../../Research/RS-39-home-page/outputs/home-prototype.md) state `#new-user` and state image `02`; `src/managed/home/` as DG-489 left it; `src/settings/mcp-tab.tsx`, `src/settings/key-connect.tsx`, `src/settings/settings-sheet.tsx` (how a tab is opened by address); `src/managed/managed-create-dialog.tsx`, `src/home/browser-navigation.tsx` (`browseCollection`), `src/managed/file-import-flow.ts`; `src/home/kind-illustrations.tsx` and `document-kind-illustrations.tsx`.
2. **Setup facts.** Confirm contract section 7 against the server and write it into the platform contract. `GET /api/v1/me/setup` and `POST /api/v1/me/setup/hide` with the one stored flag (additive migration). DB suite: each fact turns true on the event that makes it true; `hidden` is per person.
3. **Start here.** Three cards. Their pictures are drawn like the create dialog's kind illustrations (line drawings in the theme's ink with the accent for one thread), not copied from the prototype's SVG. Actions, as gray plates: "Connect an assistant" opens Settings on the MCP tab at the key step; "Browse templates" is `browseCollection("templates")`; "Import a file" starts the file import flow. `hairline-corners` frames the first card.
4. **See what good looks like.** One publication per kind from Public, Examples: the newest of each kind; a kind without an example is left out; the row is absent on a server without examples (an administrator sees the starter-content row in Needs you instead).
5. **Side column.** "Get set up" with its four steps and progress, "Hide this list", and absent once all are done or it is hidden; it shows for any person state until then. "Shared with you" from the since read's share entries and the shared listing. "Active projects" from the project listing with Follow.
6. **State.** `personState` picks this page for a person who owns no document and whose recent read is empty; unit tests in `scripts/tests/home-model.test.mjs`.
7. **End checks.** `pnpm gate`; the DB suite; in `pnpm dev` with a fresh test account compare with state image 02 for layout, order and wording, in every shipped theme, light and dark. Walk steps: a fresh account sees Start here and no Continue; creating a document flips the page to the author's on the next visit; creating a key ticks the second step; Hide removes the list for that account only.

## Inputs

- [build specification](../../../Research/RS-39-home-page/outputs/2026-11-30-home-build-spec.md); [concept](../../../Research/RS-39-home-page/outputs/2026-11-30-home-concept.md); [draft contract](../../../Research/RS-39-home-page/outputs/2026-11-30-contract-home-reads.md) section 7.
- [prototype](../../../Research/RS-39-home-page/outputs/home-prototype.md) state `#new-user`; `scripts/spikes/rs39/states/02-new-user-light.png` (layout and wording only).

## Decisions already taken

- Owner, 2026-11-30: the colours in the prototype and the state images are an example (the hosted light theme as read that day, and an approximated dark set). They are not the design. Every colour, type size, radius, shadow and line measure comes from a theme token or an existing utility as mapped in build specification sections 4 and 5. No hex, `rgb()` or `oklch()` literal, no arbitrary Tailwind colour value, no value read off the prototype, no new token. The result is checked in every shipped theme, light and dark.
- Controls follow `.claude/rules/ui-controls.md`: one accent control on the page (New asset), gray plates where the prototype draws outlined buttons, bare icon buttons with tooltips, one border per thing (build specification section 7).
- Crop marks frame the "Ask your assistant" card only: it marks the recommended path without a second accent control.
- The setup list is derived from stored facts; only its hidden flag is new state.
- No product tour, no tips carousel.

## Boundaries

- No change to the create dialog, the templates page, the import flow or the MCP settings beyond opening them.
- No new font size, colour or utility in the theme.
- Hosted mode only; nothing may work only in the retiring local mode.

## Stop conditions

1. A colour, type, shape or line role has no token or utility in build specification sections 4 and 5: stop and ask; do not add a token, a utility or a local value.
2. Settings cannot be opened on the MCP tab's key step by address without changing the settings sheet's routing: stop and ask.
3. Following a project is the only kind of following the server has: build the fourth step on it and say so in the finding; do not add another.

## Delivery track

[Home: order and how one orchestrator runs it](../../plans/2026-11-30-home-plan.md).
