---
type: "Roadmap Item"
title: "Side notes inline: asides, footnotes and margin callouts"
description: "Side notes stay inline (owner decision 2026-10-29, \"Notes inline\"): the `aside` container (`long-aside` warning past 90 words, at most one picture), `callout placement=margin`, footnotes and the captions of wide figures stay inside the one shared column, styled as notes with existing components and tokens. There is no strip beside the text at any width; every Web block shares one left and right edge and only full-bleed band fills run past it. In print the footnotes keep the page-foot footnote area."
tags: ["roadmap", "DG-253"]
timestamp: "2026-10-29T19:04:31Z"
status: "done"
---

# Side notes inline: asides, footnotes and margin callouts

## Goal

Side notes stay inline (owner decision 2026-10-29, "Notes inline"): the `aside` container (`long-aside` warning past 90 words, at most one picture), `callout placement=margin`, footnotes and the captions of wide figures stay inside the one shared column, styled as notes with existing components and tokens. There is no strip beside the text at any width; every Web block shares one left and right edge and only full-bleed band fills run past it. In print the footnotes keep the page-foot footnote area.

## Why it matters

Side notes and footnotes interrupt the reading line today; wide containers have unused space beside the body.

## Milestones

- [x] Grammar: `aside` (size, internal; at most one image) and callout `placement`; `long-aside` warning that promises no margin.
- [x] Contract amended (owner decision 2026-10-29): §1, §5 (table, R3), §6 and §7 say the margin track is never present; every margin item takes the inline fallback; fixture 07-rhythm's margin and R3 rows changed to that fallback.
- [x] Web view: the engine places every margin item on the body track; asides and margin callouts are drawn as notes in the text column; no margin grid at any width.
- [x] Print: footnotes at the page foot (contract §7 footnote area); asides and margin callouts in the text column.
- [x] Hosted walk step: all four kinds in the Web view, edges measured at four widths, wide and narrow, light and dark, and a print preview.

## Acceptance criteria

Taken from the [contract](../../../Research/RS-20-web-document-presentation-role/outputs/contract.md) (it wins over the [concept](../../../Research/RS-20-web-document-presentation-role/outputs/2026-10-25-web-document-presentation-concept.md)) and the fixtures in `scripts/tests/fixtures/web-document-contract/`.

- `web-document-contract.test.mjs` is green with the amended rows of `07-rhythm` (every aside `body`/`fallback`, `long-aside` with its diagnostic) and the DG-253 keys pass, none `todo`.
- At pane widths 800, 1200, 1600 and 2200 px the left and right edges of an aside, a margin callout, the footnote list and a wide figure's caption equal the body paragraph's edges, asserted numerically in the hosted walk step.
- The print preview shows the footnotes at the page foot.
- Each new behaviour test fails without its fix.

## Dependencies

[DG-247](../DG-247-web-presentation-grid/item.md).

## Gates

- `pnpm gate` while working; `pnpm gate --full` once on the final commit.
- The contract adapter test `scripts/tests/web-document-contract.test.mjs` over every fixture in `scripts/tests/fixtures/web-document-contract/`: the keys this item owns pass, keys owned by later items run as `todo` naming their item. A fixture is never edited to make a test pass (contract §10); the 07-rhythm margin rows change only with the contract amendment of the owner decision of 2026-10-29.
- The affected hosted browser walk steps alone (`node scripts/tests/managed-e2e-browser.mjs --only <steps>`), light and dark.
- `brand-ui audit --strict` clean on the new views; tokens only (concept §7.2).
- Every bug fix carries a test shown to fail without the fix.

## Linked research

- [RS-20](/Research/RS-20-web-document-presentation-role/topic.md)
