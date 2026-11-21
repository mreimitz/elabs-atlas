---
type: "Research Output"
title: "Contract 1: reading frame and type"
description: "The binding rules for the Web view's tracks, type scale, spacing and surface: how the frame resolves for any container width, what changes in the role table and the rhythm rules, which shipped tests change, and the fixtures that define done."
tags: ["research", "output", "RS-33"]
timestamp: "2026-11-21T12:10:00Z"
status: "review"
---

# Contract 1: reading frame and type

Binding for the frame item. Decisions D1, D2, D4, D5 and D10 of the
[concept paper](./2026-11-21-document-reader-concept.md). Fixtures:
`tests/fixtures/document-reader/frame/`. Reference rules:
`scripts/spikes/rs33/fixtures/gen.mjs` (`FRAME`, `resolveFrame`).

## 1. Scope

In: `src/managed/document-web/web-grid.css`, `role-tracks.ts`, `web-layout.ts`, the Web view's
container in `src/managed/markdown-document-workspace.tsx`, the page-break rule in `src/index.css`
for the Web presentation only. Out: the Pages view, the PDF, the visual editor's own surface, the
product and project pages (they keep `--atlas-web-measure` as it is today; see section 7).

## 2. The frame

The container is the Web presentation's inline-size container (`atlas-web`). All values are CSS
pixels of that container; `tracks.cases.json` holds 16 widths with every edge.

| Token | Value | Rule |
| --- | --- | --- |
| Rail | 248 | a column of the reader's grid, present from a 1040 px container |
| Text | 608 | `min(608, area - gutters)` |
| Gap | 40 | between text and lane |
| Lane | 280, at least 200 | present when the document area (container minus rail) is at least 960 px |
| Wide | text + gap + lane | without a lane: `min(928, area - gutters)`, extending past the text's end |
| Full | the document area, start to end | never under the rail |
| Gutters | 48 start, 40 end | 20 and 20 when the document area is below 760 px |

Named lines stay `full`, `wide` and `body`; the lane adds `lane-start` and `lane-end`, and
`wide-end` moves to `lane-end`. `body` and `wide` share their start line at every width: one left
edge. With the rail hidden the block (gutters and wide track) is centred in the container.

The rail is a grid column of the reader, never a margin on the prose (spike F4). Until the outline
item ships, the column is empty and the section bar stays; the tracks are final either way.

## 3. Type and spacing

`frame/tokens.json` holds every value. Summary for a wide container:

| Role | Size / line | Weight |
| --- | --- | --- |
| Title | 44/48, tracking -0.02em | 600 |
| Chapter | 30/36, tracking -0.012em; number 13/18 | 600 |
| Section | 22/28 | 600 |
| Subsection | 17/24 | 600 |
| Lead | 22/33 | 400 |
| Body | 19/31 (reference archetype 17/27) | 400 |
| Dense blocks: columns, features, steps, band text, tables, directory | 16/26 | 400 |
| Caption, note, provenance | 14/20 | 400 |

Below a 640 px container: title 32/36, chapter 24/30, section 20/26, body 17/28.

Spacing: 20 between paragraphs; 8 between list items; 72 before a chapter, then a 1 px hairline,
26, the number, the title; 48 before a section; 32 before a subsection; 12 from a heading to its
content; 40 above and 20 below a figure, table or tinted section. The grid's uniform `gap: 1rem`
goes: spacing is by role.

Headings take the strong foreground token; body takes the foreground token. Colours and surfaces
come from the theme: the reading pane uses the card surface, figure frames the muted surface.

## 4. Role table and rhythm

`frame/role-tracks.delta.json` lists the change. In words:

- The margin track exists whenever the frame has a lane. `aside`, `footnotes` and
  `callout[placement=margin]` go there again. Without a lane they fall back to the body, as today.
- `figcaption[of wide]` is removed: a caption stays under its figure.
- `band[long]`, `table[directory]`, `list[directory]` and `list[routes]` are added (contract 4).
- R2 no longer demotes `columns` (spike F1). A column block whose own inline size is below 640 px
  stacks to one column.
- A margin block is drawn beside body blocks through a lane group (contract 2, section 4).

## 5. Print artefacts

In the Web presentation a page break draws nothing: no rule, no margin (D10; today a 2 px rule in
the primary colour with 2.5rem above and below, DG-159). The chapter opener marks a new chapter.
The visual editor keeps its dashed, labelled mark. `space` and `decoration` are unchanged.

## 6. Shipped tests that change

| Test | Today it pins | After |
| --- | --- | --- |
| `scripts/tests/web-column-width.test.mjs` | one shared column, 68ch to 64rem | the frame of section 2, read from `tracks.cases.json` |
| `scripts/tests/web-type-scale.test.mjs` | 40/44, 28/34, 22/28, 18/24, body 16/26, tables 14/21 | the scale of `tokens.json` |
| `scripts/tests/web-document-contract.test.mjs` with `05-tracks-whitepaper.expected.json` | the role table of RS-20 | the same file, updated by the delta; `figcaption[of wide]` leaves it |
| `scripts/tests/web-document-render.test.mjs` | block wrappers and tracks | unchanged except the margin track |

Each changed test must fail on today's stylesheet before the change and pass after it.

## 7. Open points the item decides

- Whether the product and project pages (DG-311, sharing the Web view's measure) follow the new
  text measure. Default: they keep today's measure; the two variables are split.
- The exact tokens for "strong foreground" and "card surface" in the active theme. No colour is
  hard-coded.

## 8. Acceptance

At 1718, 1392, 1208, 1040, 800 and 390 px containers, light and dark: every edge equals
`tracks.cases.json`; body lines of the whitepaper fixture average 62 to 76 characters; no running
text below 16 px; one left edge for body and wide blocks; no page-break rule; no sideways scroll.

# Citations

- [Concept paper](./2026-11-21-document-reader-concept.md), sections 5.1, 5.2 and 6.
- [Live frame spike](./2026-11-21-live-frame-spike.md), findings F1, F4 and F6.
- Code: `src/managed/document-web/web-grid.css`, `role-tracks.ts`, `web-layout.ts`; `src/index.css`.
- Tests: `scripts/tests/web-column-width.test.mjs`, `web-type-scale.test.mjs`,
  `web-document-contract.test.mjs`, `web-document-render.test.mjs`.
- [RS-20 contract](../../RS-20-web-document-presentation-role/outputs/contract.md).
