---
type: "Research Output"
title: "Contract 2: figures"
description: "The binding rules for every picture in the Web view: one frame, the size classes and their tracks, the box a figure keeps before it is drawn, numbering and the caption line, provenance, author status, and the lane group that puts a margin block beside its text."
tags: ["research", "output", "RS-33"]
timestamp: "2026-11-21T12:10:00Z"
status: "review"
---

# Contract 2: figures

Binding for the figure item. Fixtures: `tests/fixtures/document-reader/figures/`. Reference rules:
`scripts/spikes/rs33/fixtures/gen.mjs` (`sizeFigure`, `reserveFigure`, `numberFigures`,
`laneGroups`).

## 1. Scope

In: `src/managed/figures/diagram-figure.tsx`, `story-figure.tsx`, `framed-picture.tsx`,
`framing.ts`, `figure-lightbox`, and the block wrappers of
`src/managed/document-web/web-layout-extension.tsx`. Applies to the Web presentation. The Pages
view and the PDF keep their figure rules. Out: the lightbox's own layout, galleries' inner layout.

## 2. Size classes

A figure whose author wrote no `width`, `align` or `crop` is sized by `sizeFigure`. An authored
value wins as it does today (`framing.ts`). Cases: `size-class.cases.json`.

| Class | When | Track | Size |
| --- | --- | --- | --- |
| Lane | the frame has a lane, width / height is at most 0.8, width is at most lane + 40 | margin | natural, at most the lane's width |
| Wide | wider than the text track | wide | natural, at most the wide track's width |
| Body | everything else | body | natural |

A figure is never drawn above its natural size. Its height is at most 70 percent of the viewport
height, never less than 320 px; the lightbox shows the rest. A figure narrower than its track is
centred on it (today: pinned to the start, `items-start` in `diagram-figure.tsx`). The reviewed
261 by 703 process diagram becomes 234 by 630 in the lane at a 900 px viewport.

The figure sets `data-size` (`margin`, `body`, `wide`) on its block once its size is known; the
grid reads that. The role table is not involved: it cannot know a size before the browser draws
(spike F7).

## 3. Reserved space

Before a figure is drawn its block keeps the box `reserveFigure` returns. Cases:
`reserve.cases.json`.

1. A size in memory (the figure is `ready`): that size.
2. A remembered size: the last drawn size of the same request, kept in `localStorage` under
   `atlas:figure-size:v1` (key: publication or revision, lens, step, audience; not the theme),
   capped at 500 entries, least recently used dropped. Reads and writes are guarded; without
   storage rule 3 applies.
3. A default ratio by directive on the wide track: diagram, story and chart 16:9, element 4:3,
   image 3:2 unless its own `width` and `height` are known.

Today the box is at most 240 px high (`RESERVED_HEIGHT`), which grew the reviewed whitepaper by
1163 px after load. Target: on a second visit the scroll height does not change after first paint;
on a first visit only figures whose ratio differs from the default move the page.

## 4. Lane groups

A block on the margin track stands beside body blocks. Grid auto-placement cannot do that for
sibling blocks without stretching rows, so the layout wraps a group: the margin blocks in the lane,
the body blocks they accompany in the text column. `laneGroups` decides membership. Cases:
`lane-groups.cases.json`.

- A heading or a breakout (wide, full) is a boundary.
- A margin block anchors to the body block before it. With none since the last boundary it waits
  for the next body block. A boundary first sends it back to the body track.
- A group runs from its anchor to the next boundary or the next anchor. Two margin blocks on one
  anchor stack in the lane.
- The margin block's top aligns with its anchor's top. If the lane content is taller than the body
  blocks, the space falls after the group.
- Without a lane there are no groups: a note is drawn inline after its anchor, a lane figure on the
  body track, centred.

The group is one wrapper element around existing block wrappers; block identity, comment anchors
and section editing keep addressing the blocks inside it. The item proves that with the comment
marks test before anything else.

## 5. Frame, caption, provenance, status

| Part | Rule |
| --- | --- |
| Frame | one for every figure: 1 px border, 10 px radius, muted surface, 28 px padding (18 in the lane), picture centred. `frame=card` keeps meaning "on a card" and maps to this frame |
| Number | `numberFigures`, cases in `numbering.cases.json`: document order, includes continue the count; an image without caption and title is decorative and gets none; a gallery takes one number and letters its items; a story with several steps takes one number per step |
| Caption line | "Figure N", a middle dot, then the authored caption, else the reference's title, else the part's title. 14/20, starts on the frame's left edge, under the frame |
| Provenance | a second line: kind label, publication number when the part has one, "changed since approval" when true, and "Open in Atlas". All from `EmbedEntry` and `EmbedPart` as they are; no new server field |
| Controls | expand (exists); the lens switch where the part has a visual lens and the embed did not pin one; both visible at rest at reduced contrast, not only on hover |
| Author status | "Draft, only you see this" or "Withdrawn" as a badge inside the frame's top start corner. Never in the caption position. Not drawn on paper, as today |
| Placeholder | the same frame at the reserved size, with the part's title and kind; `aria-busy` while loading |

## 6. Acceptance

On the three reviewed documents at 1392 px: no figure off its track's centre by more than 1 px; no
figure above natural size; every non-decorative figure has a number and a caption line; the draft
note is a badge; scroll height after a reload differs from first paint by 0 px. The lane group
passes the existing comment-anchor and section-editing tests unchanged.

# Citations

- [Concept paper](./2026-11-21-document-reader-concept.md), section 5.5.
- [Live frame spike](./2026-11-21-live-frame-spike.md), finding F7.
- Code: `src/managed/figures/diagram-figure.tsx` (`RESERVED_HEIGHT`, `items-start`),
  `render-figure.tsx` (the cache note), `framing.ts`, `src/managed/document-embeds.ts`
  (`EmbedEntry`, `EmbedPart`, `EmbedAttributes`).
- [Contract 1](./2026-11-21-contract-frame-and-type.md).
