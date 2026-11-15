---
type: "Roadmap Item"
title: "Projects board: Kanban, cards, filters, stage moves"
description: "Home › Projects and the section root open the Kanban board over Planning, Building, Testing and Released (Archived behind a filter) with the designed cards, filters (text, type, tag, product, owner, Mine, Contributing, Following, Show archived), a Mine toggle that overlays Personal drafts, drag-to-stage for owner and co-owners published at once, a list view, and the ::project card directive."
tags: ["roadmap", "DG-261"]
timestamp: "2026-10-27T06:13:28Z"
status: "done"
depends_on: ["DG-260"]
---

# Projects board: Kanban, cards, filters, stage moves

## Goal

Home › Projects and the section root open the Kanban board over Planning, Building, Testing and Released (Archived behind a filter) with the designed cards, filters (text, type, tag, product, owner, Mine, Contributing, Following, Show archived), a Mine toggle that overlays Personal drafts, drag-to-stage for owner and co-owners published at once, a list view, and the ::project card directive.

## Why it matters

RS-23: the board is the reason the area exists — one place where everyone sees what is planned, built, tested and released.

## Milestones

- [x] Board component over `GET /api/v1/projects`: four columns, Archived as a fifth behind "Show archived", cards sorted by last activity; empty-column state
- [x] Card as drawn (board chapter 02): logo or default type icon on its tint, name, type, two-line summary, three tags + n, owner and contributor avatars, follower count, product icons, last release, cover band from the first gallery picture, Draft ribbon; Follow and Open on hover
- [x] Filters: text, type, tag (autocomplete from tags in use), product, owner, Mine, Contributing, Following, Show archived; persisted per person in the browser; Board/List switch to the Explorer list with the same filters
- [x] Mine toggle overlays the person's Personal projects marked Draft (never anyone else's)
- [x] Stage moves: drag by owner and co-owners writes `stage` and publishes in one step (self-approved, audited, history entry "Moved to Testing"); others cannot lift a card; Archive asks for an optional reason; the page's stepper does the same
- [x] `::project{ref show=card|name}` directive for documents and presentations with the card rendering, PDF and Markdown-zip forms; `reference_search want: "project"` returns it (moved here from DG-260)
- [x] Gates: `pnpm gate --full`, the UI audit, hosted walk steps dragging a card, filtering by tag and product, toggling Mine, in both themes and on the phone (stage tabs)

## Acceptance criteria

Taken from the [contract](../../../Research/RS-23-projects-area/outputs/contract.md) (it wins over the [concept](../../../Research/RS-23-projects-area/outputs/2026-10-26-projects-area-concept.md)); the board `concept-board.html` beside the concept draws the screens; the [reuse spikes](../../../Research/RS-23-projects-area/notes/2026-10-26-reuse-spikes.md) name the modules to extend.

- `listProjects` answers every filter of contract §4 and §7; the board's drop rules live in `src/managed/stage-drop.ts` and are unit-tested without a browser (spike 2).

- The board and the list show the same set under the same filters (one query, two views).
- A non-member's drag does nothing and shows no error; an owner's drag publishes the stage within one request and the inbox of a follower shows the move.
- The card renders identically on the board, in the Explorer grid and as the `::project` card.

## Linked research

- [RS-23](/Research/RS-23-projects-area/topic.md)
