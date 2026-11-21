---
type: "Research Output"
title: "Contract: element identity and pairing in stories"
description: "Which parts of a slide have an identity, where it is written, what copies keep, and the four ordered rules that pair the elements of two scenes. Extends the existing id pass by one prefix and adds no id to plain Markdown."
tags: ["research", "output", "RS-32", "contract"]
timestamp: "2026-11-21T11:30:00Z"
status: "review"
---

# Contract: element identity and pairing

Date: 2026-11-21. Commit 8ad5c9d. Binding for the roadmap items that implement the object model
(WP3) and auto-animate (WP6) of the [rework plan](2026-11-21-stories-rework-plan.md). Fixtures:
`tests/fixtures/stories-rework/identity/`.

## 1. What exists and stays

- `server/managed/story-source.mjs` already gives ids at save (`addPresentationIds`): slides
  `s-`, boxes `b-`, embeds `e-`, content headings `h-`. Three base36 characters, growing to eight
  when taken; only the element's own line changes; a second run adds nothing.
- An element id is unique on its slide, and the same element id on two slides is one element
  moving between them (the ruling in `story-compile.mjs`, L-010). This contract keeps that rule:
  it is what makes a duplicated slide pair with its source.
- The renderer writes `data-id` on every node that has an id, `data-region` on regions,
  `data-embed` and `data-ref` on embeds.

The plan's earlier statement that only hand-written ids exist was too strong: boxes, embeds and
content headings get ids at save. What has none is every primitive (card, stat, timeline and the
rest), the title, the subtitle and plain text.

## 2. The identity of every element

| Element | Identity | Written |
|---|---|---|
| Slide | `{#s-…}` | at save (today) |
| Box | `{#b-…}` | at save (today) |
| Embed | `{#e-…}` | at save (today) |
| Content heading | `{#h-…}` | at save (today) |
| Primitive: any other container or leaf directive | `{#p-…}` | at save (**new**) |
| Title, subtitle | their role on the slide: `title`, `subtitle` | never |
| Text block of a region (paragraph, list, table, code, quote) | its region, kind and text | never |
| List item | none; it belongs to its list | never |

Plain Markdown stays plain: no `{#id}` on a paragraph or a list.

## 3. The save-time pass

`ID_PREFIXES` gains `primitive: "p-"`. The pass gives a `{#p-…}` to every container (`:::name`)
or leaf (`::name`) directive without an id, except: `box` (its own prefix), the embeds
(`EMBED_LEAVES`, `EMBED_CONTAINERS`), and `slot`, `notes`, `internal`, `guidance`, `incremental`.
The rule is syntactic, so the pass still knows no template. Nested primitives each get an id
(a `card` inside a `card-row`).

Placement and behaviour are the existing ones: `#p-xxx ` after the `{`, or `{#p-xxx}` after the
name when the directive has no braces; a line whose attributes do not parse is left alone; every
other byte stays; a second run adds nothing; the same saves run the pass as today.

Fixture: `ids-primitives.json` (`randomIds` are handed out in source order).

## 4. What the renderer marks

- `data-id` on every node with an id (today).
- The title and subtitle are the elements `[data-region="title"]` and `[data-region="subtitle"]`.
- **New:** every top-level block of a region carries `data-block` with its kind: `paragraph`,
  `list`, `table`, `code`, `quote`, `heading`.

## 5. Pairing two scenes

Given the scene left and the scene entered, pair elements in this order. Each element pairs at
most once; a later rule only sees what is still unpaired.

1. **Id.** The same `data-id` on both sides. Kind does not matter.
2. **Role.** Title with title, subtitle with subtitle, whatever their words.
3. **Text.** The same `data-block` kind and the same text after collapsing white space, in
   document order (the first unpaired with the first unpaired).
4. **Reference.** The same embed kind and the same `data-ref`.

What is left on the entered side enters; what is left on the side left leaves. A paired element
inside a paired ancestor keeps its pair, but only the outermost pair moves: the child travels
with its parent.

A slide renders into its own shadow root, so the two sides are read inside each scene's shadow
root. Pairing never compares ids across kinds of scene other than slides in this version.

Fixture: `matching.cases.json` (11 cases). Reference implementation of the four rules:
`scripts/spikes/rs32/morph/morph.js` (`pairElements`).

## 6. What a copy keeps

- `duplicateScene` on a slide keeps every element id (so source and copy pair by rule 1).
- `duplicateBlock` gives the copy and every directive inside it new ids (an id is unique on its
  slide).
- A block pasted onto another slide keeps its id when the slide has none of that id, else gets a
  new one.

## 7. L-010

Today: an error when a slide with `auto-animate=true` shares no element id with the previous
slide in source order. New: a warning, raised when no scene that can lead into the slide (its
predecessor on any route, or the source of a connection to it) pairs at least one element with
it by rules 1 to 4. Auto-animate with no pair simply plays the scene's ordinary transition.

## 8. Options considered

- **Ids on every block, written into Markdown** (`paragraph {#t-abc}`): one mechanism, but it
  litters prose and breaks the "Markdown is the source" promise. Rejected.
- **No written ids, pair by content only**: nothing to maintain, but a moved and restyled box
  with changed text loses its pair, and shapes without text cannot pair at all. Rejected.
- **Ids on directives, roles for title and subtitle, text for prose** (chosen): the existing
  pass grows by one prefix, and prose pairs the way Slides.com and reveal.js pair text.

## 9. Not in this contract

Pairing a slide element with a node of a diagram scene; ids on list items; stable ids across
stories.

## 10. Done when

- The id-pass fixture passes byte for byte, and its second run adds nothing.
- All 11 pairing cases pass against the shipped pairing function.
- A slide duplicated in the UI pairs every box and primitive with its source.

# Citations

- Shipped code: `server/managed/story-source.mjs` (`ID_PREFIXES`, `addPresentationIds`),
  `server/managed/story-compile.mjs` (L-010 and the element-id ruling),
  `server/managed/story-render.mjs` (`data-id`, `data-region`, `data-embed`, `data-ref`).
- Fixtures: `tests/fixtures/stories-rework/identity/`, generated on 2026-11-21 by running the
  shipped parser and compiler on them.
- Spike: `scripts/spikes/rs32/morph/` and [the spike note](2026-11-21-stage-spike.md).
- Slides.com documentation, "Auto-animate" (matching by text content, by source, by a block
  name that copies keep), read 2026-11-21; reveal.js documentation, "Auto-Animate", read
  2026-11-21.
- [Rework plan](2026-11-21-stories-rework-plan.md), section 3.4.
