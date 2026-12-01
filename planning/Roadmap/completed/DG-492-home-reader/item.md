---
type: "Roadmap Item"
title: "Home for a reader: featured lead, continue reading, products"
description: "A person who reads and does not author gets New in Public first with the featured item as a wide card, Continue reading with a mark on what changed since they read it, and product tiles."
tags: ["roadmap", "DG-492"]
timestamp: "2026-12-01T15:15:22Z"
status: "done"
depends_on: ["DG-487", "DG-489"]
mcp: "n/a: browser surface; the change mark is part of the recent read"
release: "unscheduled"
---

# Home for a reader: featured lead, continue reading, products

## Goal

A person who reads and does not author gets New in Public first with the featured item as a wide card, Continue reading with a mark on what changed since they read it, and product tiles.

## Why it matters

Most people in a rollout never author; for them today's Home is an empty recent list.

## Milestones

- [x] Reader page matches state image 03 in layout, order and wording
- [x] Updated since you read it comes from the recent read, one request for the list
- [x] Product tiles open the product page; the row is absent on a server without products
- [x] Colours, type and lines from the theme

## Linked research

- [RS-39](/Research/RS-39-home-page/topic.md)

## Steps and checks

Checks stay light while building (owner preference, and step 4 of the `next-wp` skill): an implementer runs only the test files it wrote or changed, with `node --test`, and names every DB suite and walk step it wrote or changed. The lead runs `pnpm gate`, those suites and those walk steps once, on the item's branch before it lands (the "End checks" step). `pnpm gate --full`, `pnpm check`, `pnpm test`, `--db all` and the whole walk are the test supervisor's: send READY with the SHA, what ran, and what changed but did not run. Browser checks are named walk steps at the end, not after every step.

1. **Read first.** The [build specification](../../../Research/RS-39-home-page/outputs/2026-11-30-home-build-spec.md); the [concept](../../../Research/RS-39-home-page/outputs/2026-11-30-home-concept.md) sections 3 and 4; the [prototype](../../../Research/RS-39-home-page/outputs/home-prototype.md) state `#reader` and state image `03`; `src/managed/home/` as DG-489 left it; the product listing and page (`src/managed/product*`, DG-256 to DG-259).
2. **State and order.** `personState` picks this page for a person who owns no document and has recent entries; `slotsFor` puts New in Public first. Unit tests.
3. **Lead card.** With a featured publication (DG-494) the first is a wide card: cover at the start, kind, title, the publication's summary if it has one, owner, date and views. Without DG-494 or without a featured publication: four ordinary cards, no wide card.
4. **Continue reading.** The recent read as rows: kind, title, owner, and at the end either "Updated since you read it" in `text-primary-text` when `changedSinceVisit` is true, or the relative date of the last read.
5. **Products.** Tiles with `hairline-corners` for the top products and their direct sub-products, at most five, "All products" opening Public, Products. Absent when the server has no product.
6. **End checks.** `pnpm gate`; in `pnpm dev` with a reading-only test account compare with state image 03, in every shipped theme, light and dark. Walk steps: a publication republished after the reader opened it shows "Updated since you read it" and loses the mark after they open it again; a reader sees no Continue cards.

## Inputs

- [build specification](../../../Research/RS-39-home-page/outputs/2026-11-30-home-build-spec.md); [concept](../../../Research/RS-39-home-page/outputs/2026-11-30-home-concept.md).
- [prototype](../../../Research/RS-39-home-page/outputs/home-prototype.md) state `#reader`; `scripts/spikes/rs39/states/03-reader-light.png` (layout and wording only).

## Decisions already taken

- Owner, 2026-11-30: the colours in the prototype and the state images are an example (the hosted light theme as read that day, and an approximated dark set). They are not the design. Every colour, type size, radius, shadow and line measure comes from a theme token or an existing utility as mapped in build specification sections 4 and 5. No hex, `rgb()` or `oklch()` literal, no arbitrary Tailwind colour value, no value read off the prototype, no new token. The result is checked in every shipped theme, light and dark.
- Controls follow `.claude/rules/ui-controls.md`: one accent control on the page (New asset), gray plates where the prototype draws outlined buttons, bare icon buttons with tooltips, one border per thing (build specification section 7).
- One layout for every person: the reader's page is the same slots in another order, not a second page.

## Boundaries

- No new read: everything comes from DG-487, the library listing and the product listing.
- The wide card needs DG-494 for its content; this item draws it only when a featured publication exists.
- Hosted mode only; nothing may work only in the retiring local mode.

## Stop conditions

1. A colour, type, shape or line role has no token or utility in build specification sections 4 and 5: stop and ask; do not add a token, a utility or a local value.
2. The recent read cannot carry `changedSinceVisit` for the whole list within its budget: stop and report; do not ask once per row.

## Delivery track

[Home: order and how one orchestrator runs it](../../plans/2026-11-30-home-plan.md).
