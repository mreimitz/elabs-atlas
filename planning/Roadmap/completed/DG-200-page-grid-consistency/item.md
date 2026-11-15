---
type: "Roadmap Item"
title: "Page grid, Catalog columns and Create dialog sizing"
description: "Home, Reviews and Trash share one page grid; `main` is not a scroll container so scrolling a block into view never moves the app header; the Explorer shows Catalog folders with catalog columns instead of empty Owner and Created columns; the Create dialog shows every kind without an inner scroll."
tags: ["roadmap", "DG-200"]
timestamp: "2026-10-26T15:55:36Z"
status: "done"
---

# Page grid, Catalog columns and Create dialog sizing

## Goal

Home, Reviews and Trash share one page grid; `main` is not a scroll container so scrolling a block into view never moves the app header; the Explorer shows Catalog folders with catalog columns instead of empty Owner and Created columns; the Create dialog shows every kind without an inner scroll.

## Why it matters

Trash is a centred 560 px column while Reviews is full width [85], [86]; scrollIntoView pushes the header off-screen (review part 2 §0); Catalog rows show dashes in every column [89]; the Create dialog cuts off its seventh kind and scrolls inside 600 px [14].

## Problem

- Reviews [85] is full width, Trash [86] a centred 560 px column, Home a third layout; Reviews lists seven identical Published rows from one folder and shows "No description" lines. Code: [reviews-view.tsx](../../../../src/managed/reviews-view.tsx), [trash-view.tsx](../../../../src/managed/trash-view.tsx), [managed-home.tsx](../../../../src/managed/managed-home.tsx).
- `scrollIntoView` on a block scrolls the `<main>` element about 68 px and pushes the header off-screen (review part 2 §0; the screenshots it cites, 141 and 142, are not in the folder). Code: [app.tsx](../../../../src/app.tsx), [document-workspace.tsx](../../../../src/shell/document-workspace.tsx), [markdown-document-workspace.tsx](../../../../src/managed/markdown-document-workspace.tsx).
- Catalog root in the Explorer: 20 vendor rows with "—" in Kind-adjacent columns [89]. Code: [explorer-columns.tsx](../../../../src/explorer/explorer-columns.tsx), [explorer-catalog.ts](../../../../src/explorer/explorer-catalog.ts).
- Create dialog [14], [15], [99]: seventh kind card cut off, inner scroll, read-only YAML box. Code: [create-dialog.tsx](../../../../src/home/create-dialog.tsx), [managed-create-dialog.tsx](../../../../src/managed/managed-create-dialog.tsx).

## Acceptance criteria

Each criterion is checked by a step in the hosted browser proof unless it names another test.

- On Home, Reviews and Trash the content column has the same left edge and maximum width at 1456 px.
- In a long document, jumping to a block from the contents leaves the app header's top at 0 px.
- The Explorer at Public › Catalog shows an entry count for every vendor row.
- At 1456×821 the Create dialog shows all diagram kinds without scrolling.
- Reviews › My proposals shows one group per folder with a publication count.
- Choosing Template in the Create dialog shows the template list in the same dialog; no second dialog opens.
- On hosted Atlas, Create's Template choice lists the published diagrams of Public › Templates that the person can read, for the chosen kind, by title and searchable like Example; a kind with no such template, a failed read and a person who cannot read Public › Templates all show the existing "No … templates" sentence, with no error.
- Creating from such a template writes a new diagram in the chosen folder whose YAML is the template's published YAML with the entered name as `title:` and the entered description (the same text Example starters get, through the same `textFor`); the walk checks the created diagram's text came from the template. Unit tests cover the mapping and grouping.

## Milestones

- [x] One page grid component used by Home, Reviews and Trash; shared empty state component (icon, sentence, action) for Reviews, Trash and handover.
- [x] `main` no longer scrolls; the scrolling element is the page body below the header; a block's scrollIntoView keeps the header in place.
- [x] Catalog columns in the Explorer list: Name, Entries, Vendor, Kind.
- [x] Create dialog: all kinds visible at 1456×821 without scrolling the kind grid; What Atlas will write collapsed into a disclosure; keyboard hint in a tooltip.
- [x] Starter choice inside the Create dialog: Blank, Template or Example, the list below when chosen; the second Start from dialog is removed.
- [x] Reviews grouped by folder or diagram with a count, and No description hidden.
- [x] Hosted browser proof steps: header top stays at 0 after jumping to a block; Trash and Reviews share the same content width; Catalog columns non-empty.
- [x] Hosted Create's Template lists Public › Templates' readable diagrams of the chosen kind, read through the client calls the Document step already uses (no new server route); walk step proves a diagram created from one carries the template's YAML.

## Files to touch

- [reviews-view.tsx](../../../../src/managed/reviews-view.tsx)
- [trash-view.tsx](../../../../src/managed/trash-view.tsx)
- [managed-home.tsx](../../../../src/managed/managed-home.tsx)
- [app.tsx](../../../../src/app.tsx)
- [explorer-columns.tsx](../../../../src/explorer/explorer-columns.tsx)
- [create-dialog.tsx](../../../../src/home/create-dialog.tsx)
- [start-from.tsx](../../../../src/home/start-from.tsx)

Source areas: `src/managed`, `src/app.tsx` and `src/shell`, `src/explorer`, `src/home`.

## Dependencies

[DG-188](../DG-188-dialog-shell-workspace-dialogs/item.md) (the Create dialog's size). Explorer column work coordinates with [DG-153](../DG-153-sidebar-sash-and-explorer/item.md) and [DG-154](../../DG-154-explorer-sort-group-dates-multiselect/item.md).

## Gates

- `pnpm check` (typecheck, ESLint, Node tests, production build).
- `pnpm format:check`.
- The hosted browser proof `scripts/tests/managed-e2e-browser.mjs` (CI job `managed-e2e`) with the new steps listed under Acceptance criteria, run against `pnpm dev`, light and dark themes.

## Out of scope

Explorer as a route (owner decision first); the starter picker's placement (owner decision); Home's hero and recents content.

## Decisions needed

- Decided 2026-10-24 by the owner: The Explorer stays a modal window, registered as a layer by DG-186; it does not become a route.
- Decided 2026-10-24 by the owner: The starter choice moves into the Create dialog as Blank, Template or Example, with the list shown below when chosen; no second dialog.
- Decided 2026-10-26 by the owner: Create lists the Public Templates folder's diagrams under Template.

## Linked research

- [RS-16](../../../Research/RS-16-ui-ux-consistency-review/topic.md), UI/UX consistency review 2026-10-24.
