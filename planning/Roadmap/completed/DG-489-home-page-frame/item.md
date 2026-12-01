---
type: "Roadmap Item"
title: "Home page: hero, slots and hairline seams"
description: "Home becomes the page of the RS-39 prototype for a returning author: the kept hero with the search field, Continue with the Earlier list, New in Public, the side column with Needs you and Since your last visit, the hairline elements between bands, and the quiet, loading, failed and narrow states. The Library and Folders bands are removed."
tags: ["roadmap", "DG-489"]
timestamp: "2026-12-01T13:05:05Z"
status: "done"
depends_on: ["DG-487", "DG-488"]
mcp: "n/a: browser surface over the reads of DG-487 and DG-488"
release: "unscheduled"
---

# Home page: hero, slots and hairline seams

## Goal

Home becomes the page of the RS-39 prototype for a returning author: the kept hero with the search field, Continue with the Earlier list, New in Public, the side column with Needs you and Since your last visit, the hairline elements between bands, and the quiet, loading, failed and narrow states. The Library and Folders bands are removed.

## Why it matters

Two of today's four bands repeat the sidebar, the cards carry no information, and the page says nothing a person could not get from the sidebar or search.

## Milestones

- [x] Returning-author page matches state image 01 in layout, order and wording
- [x] Every colour, type size, radius and line comes from a theme token or an existing utility; the literal scan covers the Home files and passes
- [x] No straight line, border or filled bar between the hero and the first band, in every shipped theme, light and dark
- [x] Each slot loads and fails on its own; the quiet day and the narrow order match state images 05 and 04
- [x] Library and Folders bands and their strings are gone; the tests that named them are moved or deleted with the code

## Linked research

- [RS-39](/Research/RS-39-home-page/topic.md)

## Steps and checks

Checks stay light while building (owner preference, and step 4 of the `next-wp` skill): an implementer runs only the test files it wrote or changed, with `node --test`, and names every DB suite and walk step it wrote or changed. The lead runs `pnpm gate`, those suites and those walk steps once, on the item's branch before it lands (the "End checks" step). `pnpm gate --full`, `pnpm check`, `pnpm test`, `--db all` and the whole walk are the test supervisor's: send READY with the SHA, what ran, and what changed but did not run. Browser checks are named walk steps at the end, not after every step.

1. **Read first, in this order.** The [build specification](../../../Research/RS-39-home-page/outputs/2026-11-30-home-build-spec.md), all of it; the [concept](../../../Research/RS-39-home-page/outputs/2026-11-30-home-concept.md) sections 3 to 8; the [owner review notes](../../../Research/RS-39-home-page/notes/2026-11-30-owner-review-of-home.md); the [prototype](../../../Research/RS-39-home-page/outputs/home-prototype.md) (open `planning/Research/RS-39-home-page/outputs/home-prototype.html`, states `#returning`, `#narrow`, `#states`, and switch the example theme once to see that only token values change); state images `scripts/spikes/rs39/states/01`, `04`, `05`; `.claude/rules/ui-controls.md` and `.claude/rules/one-hosted-ui.md`; `DESIGN.md`; then today's code: `src/managed/managed-home.tsx`, `src/home/landing-parts.tsx`, `src/home/sheet-marks.tsx`, `src/shell/sign-in-art.tsx`, `src/managed/managed-landing.ts`, `src/managed/page-grid.tsx`, `src/themes/app-theme.ts`.
2. **Model first, pure and tested.** New folder `src/managed/home/`. `model.ts` with no React: `personState(facts)` (concept section 3), `slotsFor(state, narrow)` (the slots and their order, concept sections 4 and 6), `continueLine(entry, now)` (the one reason line of a card), `whenLabel(at, now)` (relative up to a week, then a short date), `splitRecent(entries)` (three cards, the rest for Earlier). Unit test `scripts/tests/home-model.test.mjs`: every state, the narrow order, each `lastAction` with and without `unseen` and `unpublishedChanges`, the date steps.
3. **Slots load on their own.** One loader per slot with the Settings loader rule (`createTimedLoader`): a skeleton in the slot's final shape (`Skeleton`), a failure text with "Try again", and no slot waiting for another. Unit test of the slot state machine.
4. **Hero.** `HeroWelcome` stays. The description gives way to the search field (build specification section 6); the actions are New asset as the accent and "Start from a template"; `AddStarterContent` leaves the hero (its state is a Needs you row from DG-488, whose action runs today's flow). Reduce the band's height through the part's own layout classes so the Continue cards sit above the fold at 1440 by 900; the drawing scales with the band.
5. **Bands and hairline elements.** The body is one band with `hairline-rails`; the hero band keeps `[--hairline-rails-top:none]`; the page ends on the last band's bottom seam. No border under the hero and no change of ground between the bands (build specification section 5). Add `src/managed/home/`, `src/managed/managed-home.tsx` and `src/home/landing-parts.tsx` to the scan in `scripts/tests/brand-literal-scan.test.mjs`, or add a scan like it for these paths, and show it fails on a planted literal.
6. **Continue and Earlier.** Three `CoverCard`s from the recent read with the kind-and-place line, the title and the one state line; no "Draft" badge, owner or view count on the person's own work; the item menu as today. Earlier: one card with the filter (All, Diagrams, Documents, Stories, By assistant; the filter asks the read again) and the rows; "All recent" opens the Explorer sorted by recent.
7. **New in Public.** The library listing, newest first, four cards with owner, date and the 30-day view count; "Browse Public" opens the Public area. Featured comes with DG-494.
8. **Side column.** Needs you from the needs read: the count in a `Badge`, one row per cause with its one action as a link; the card keeps its place with a zero on a quiet day. Since your last visit from the since read; send `seen` after the slot has been on screen for five seconds; with nothing new, "Nothing changed since" and the date. "Inbox" opens the inbox.
9. **Remove.** The Library band and the Folders band with `LibraryLinks`, the folder and document tiles, `FolderGroup`, the collection links if nothing else uses them (grep), and their labels. Tests that name them (`scripts/tests/hosted-home-collections.test.mjs`, `home-titles.test.mjs`, `managed-landing.test.mjs`, and the walk steps in `scripts/tests/managed-e2e-browser.mjs` that look for `data-managed-home-folder`, "Your folders" or the library tiles): move each assertion to the new page or delete it with the code it tested; never weaken one to pass.
10. **Narrow.** Under about 960 px of content width: one column in the order of concept section 6; Needs you shows two rows and "N more in your inbox"; the hero drops the drawing and keeps the ruler, rails, seam and arc.
11. **New user and reader, until their items land.** The state rule runs now. A new user and a reader get this page with its empty rules: Continue and Earlier are absent, New in Public leads, the side column as above. DG-491 and DG-492 add their slots.
12. **End checks.** `pnpm gate`. In `pnpm dev` at 1440 by 900 compare with state images 01, 04 and 05 for layout, order and wording (not colour). Switch through every theme in `src/themes/app-theme.ts`, light and dark, and check build specification section 10 lines 3 and 4. Walk steps for: the join under the hero has no border (computed style of both bands); a second browser context shows the same Continue row; a failed needs read shows its retry while Continue stays; no horizontal scroll at 1440, 1100, 860 and 390; one accent control on the page. Run them with `pnpm gate --walk -- --only <steps>`.

## Inputs

- [build specification](../../../Research/RS-39-home-page/outputs/2026-11-30-home-build-spec.md) (binding for colour, type, lines, components and controls); [concept](../../../Research/RS-39-home-page/outputs/2026-11-30-home-concept.md); [owner review notes](../../../Research/RS-39-home-page/notes/2026-11-30-owner-review-of-home.md).
- [prototype](../../../Research/RS-39-home-page/outputs/home-prototype.md) and state images `scripts/spikes/rs39/states/01-returning-light.png`, `04-narrow-light.png`, `05-states-light.png` (layout and wording only).
- [draft contract](../../../Research/RS-39-home-page/outputs/2026-11-30-contract-home-reads.md) sections 2 to 4 as confirmed by DG-487 and DG-488.

## Decisions already taken

- Owner, 2026-11-30: the colours in the prototype and the state images are an example (the hosted light theme as read that day, and an approximated dark set). They are not the design. Every colour, type size, radius, shadow and line measure comes from a theme token or an existing utility as mapped in build specification sections 4 and 5. No hex, `rgb()` or `oklch()` literal, no arbitrary Tailwind colour value, no value read off the prototype, no new token. The result is checked in every shipped theme, light and dark.
- Owner, 2026-11-30: the tick ruler, the dashed rails, the registration crosses with their fading seams, the drafting arc with its dotted lines and the corner crop marks stay, drawn by the existing utilities and components.
- Owner, 2026-11-30: no hard line between the hero and the content below; the join is the seam inked only at the rails.
- The hero stays; the owner likes it.
- Controls follow `.claude/rules/ui-controls.md`: one accent control on the page (New asset), gray plates where the prototype draws outlined buttons, bare icon buttons with tooltips, one border per thing (build specification section 7).
- Defaults taken, shown in the approved canvas and not ruled on one by one (concept section 9): the Library and Folders bands leave Home, the hero carries the search field, band numbers go, Needs you comes first in a narrow window.

## Boundaries

- Not in this item: covers for documents and stories (DG-490; until then today's placeholder), the new user's and the reader's own slots (DG-491, DG-492), Pinned (DG-493), Featured and the announcement (DG-494), Your published work (DG-495).
- The sidebar, the Explorer, the inbox popover and the search modal do not change.
- No new font size, colour, radius, shadow or utility in the theme.
- Hosted mode only; nothing may work only in the retiring local mode.

## Stop conditions

1. A colour, type, shape or line role has no token or utility in build specification sections 4 and 5: stop and ask; do not add a token, a utility or a local value.
2. `hairline-rails` cannot ink the seam under the hero for a two-column band without a second implementation of the rails: stop and ask.
3. The hero cannot be made shorter through `HeroWelcome` and the sign-in drawing's own sizing without a copy of either: stop and ask.
4. A shipped theme shows a hard line under the hero that comes from the theme's own tokens: stop and report it with a screenshot; do not patch it locally.

## Delivery track

[Home: order and how one orchestrator runs it](../../plans/2026-11-30-home-plan.md).
