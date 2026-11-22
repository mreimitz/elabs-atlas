---
type: "Research Output"
title: "Contract: deck rebuild one-to-one"
description: "The story design keys, issued classes, primitive looks, defaults, drawing rules and diagnostics that let a company rebuild every slide of its corporate deck as a story slide: region weight, ink and alignment, a mirrored section layout and the box budget; panel fill, border and header label; layout and weight utilities; labelled arrows; a generated legend; card, callout and step-list looks; design table styling; and the open story page following a new revision."
tags: ["research", "output", "RS-37"]
timestamp: "2026-11-23T12:00:00Z"
status: "review"
---

# Contract: deck rebuild one-to-one

Builds on [RS-36](../../RS-36-deck-fidelity-base-features/outputs/contract.md) (custom tokens B1, outlines B2, arrows B3, icons B4, size-qualified contrast B5, ink on a fill B6, Markdown tables B8, kicker flow B10, type scale on grids B11), which shipped. Fixtures: [fixtures.md](fixtures.md). Numbers in brackets are the owner brief's item numbers (2026-11-22).

Rules for every part:

- **Additive.** A design and a story without the new keys, classes and attributes produce byte-identical slide HTML and the same stylesheet rules as today, apart from rules for classes the design newly issues. Existing story tests stay green and unweakened.
- **Design-controlled.** Every new look is a design key or an issued class. Slide content gets no inline `style`, no literal colour and no inline SVG; the validator's refusals (L-102 unissued class, literal colours, inline styles, inline SVG) are unchanged.
- **Generic names.** No company or product name in code, schema, class names, look names or fixtures.

## F. Slide frame

### F1. Footnote beside the logo [1]

Already supported: a slide's `footnote=` header fills the design's `fixed.<zone>` with `text: footnote`; a layout's `fixed` map moves the zone or leaves it out. A design that puts its logo bottom-left places the footnote zone beside it. No engine change; the fixture design proves it on the content layouts and a test pins footnote text beside a logo zone.

### F2. Region type keys [3, 4]

`layouts.<id>.regions.<name>` gains five optional keys:

| Key | Values | Effect |
| --- | --- | --- |
| `weight` | `light`, `regular`, `medium`, `bold` (the design's `fonts.weights`) or a number 100–900 | font weight of the region **and of the heading the compiler makes inside it** (a title is `h1`, a subtitle `h2`; today they keep the browser's bold) |
| `ink` | a token name | text colour of the region (`var(--pr-<token>)`), over the surface's role |
| `align` | `start`, `center`, `end` | horizontal text alignment |
| `valign` | `top`, `middle`, `bottom` | where the content sits in the region's box |
| `scale` | a type-scale step | the region's type size, over the engine's step for its name (a kicker set to the subtitle step, for example); an undefined step is an error naming the nearest |

No default: a region without them renders as today. An unknown token is an error naming the nearest token. The Design area's slide preview (`regionLook`) reads the same keys, so preview and slide agree.

### F3. Mirrored section layout [2]

The neutral design gains a layout `section-mirrored`: artwork on the left (an artwork piece with `anchor: left` and `flip: true`), title and kicker in the bottom-right quarter with `align: end` and `valign: bottom`, the kicker flowing under a title of up to three lines as on `section` (RS-36 B10). Stories that use `section` are unchanged.

### F4. Box budget [5]

The neutral `title-content`, `title-content-light` and `title-2-content` layouts raise `maxBoxes` from 8 to 24, `freeform` from 16 to 24. Over budget stays the warning L-008. Rendering is unchanged.

## P. Panels, layout utilities, arrows, legend

### P1. Panel frame and header label [7, 20]

`vocabulary.panels.<name>` gains optional keys:

| Key | Values | Effect on `pr-<name>` |
| --- | --- | --- |
| `fill` | token | background colour; the text colour stays inherited unless `ink` is set |
| `ink` | token | text colour |
| `border` | token | `1px solid` border (width from `borderWidth`) |
| `borderWidth` | 1 or 2 | border width, default 1 |
| `label` | `{ scale, weight, ink, caps }` | issues `pr-<name>-label`: a header label at the panel's top-left, `scale` a type-scale step, `weight` as F2, `ink` a token, `caps` boolean (uppercase with 0.04em letter spacing) |

A written `pr-fill-*`, `pr-outline-*` or `u-ink-*` on the same element wins over the panel's own fill, border and ink (panel appearance rules come first in the stylesheet). A panel without the keys issues the same rule as today. Two-line tiles [20] are a composition of issued classes: a bold line and a smaller regular line (`u-bold`, `t-<step> u-regular`) inside a filled tile (`pr-fill-*`, `u-col u-middle u-center`).

### P2. Layout and weight utilities [9–12]

Issued by every design, after the arrows, in this order:

| Class | CSS |
| --- | --- |
| `u-fill` | `flex: 1 1 0; min-width: 0; min-height: 0;` (grows to fill its row or column) |
| `u-stretch` | `align-self: stretch; align-items: stretch;` and its grid or flex children stretch |
| `u-middle` | `align-items: center;` on a row; `justify-content: center;` on a column (`.u-col.u-middle`) |
| `u-span-2`, `u-span-3`, `u-span-4` | `grid-column: span N;` inside a `u-grid-*` |
| `u-regular` | `font-weight: <fonts.weights.regular>;` |
| `u-light` | `font-weight: <fonts.weights.light>;`, only when the design defines `light` |

`u-regular` and `u-light` count for size-qualified contrast (RS-36 B5) as their weights.

### P3. Arrow labels [13]

Text inside a `u-arrow-*` element (at most 16 characters, plain text, no child elements) is drawn as a small label at the middle of the line: above it for horizontal arrows, to the right of it for vertical ones, at the design's `caption` step (or the smallest step), in `currentColor`. The line keeps its length; the label never covers the heads. An empty arrow element renders as today. Longer text or a child element is a validator error.

### P4. Generated legend [19]

`<div class="u-legend"></div>` (empty) is replaced by the renderer with one entry per distinct coloured element on the same slide that carries a `data-legend="<label>"` attribute (plain text, at most 40 characters), in first-use order: a small swatch with that element's `pr-fill-*` and `pr-outline-*` classes (a dashed outline shows dashed) and the label. `data-legend` is allowed on any element of slide HTML; it draws nothing by itself. A `u-legend` with content, or a `data-legend` longer than 40 characters, is a validator error. No `data-legend` on the slide: the legend renders empty.

## L. Primitive looks [14, 15, 17, 18]

`primitives.<id>.looks.<name>` (at most 8 per primitive, name pattern as other names) defines a named look; a story selects it with `look=<name>` on the primitive (an enum the contract adds to the primitive's attributes when it has looks). A primitive without `look=` renders as today. Keys, all optional:

| Key | Values | Effect |
| --- | --- | --- |
| `fill`, `ink` | token | primitive background and text colour |
| `border` | token or `none` | 1px border, or none |
| `radius` | 0–48 px | corner radius |
| `titleInk`, `titleWeight`, `titleScale` | token; weight as F2; scale step | the `title` part |
| `bodyWeight`, `bodyScale` | weight as F2; scale step | the body |
| `fit` | `box` | the primitive grows to fill its positioned box, content kept at the top (cards of equal height) |
| `icon` | `top` (today) or `inline` | `inline`: the icon sits left of the title on one row, the body below spanning both |
| `iconSize` | an `icons.sizes` key | the icon size |
| `marker` | token | a round dot before the title, in that token |
| `kickerInk` | token | the `kicker` part (callout and band declare a `kicker` string attribute; its part renders before the body) |
| `header` | `chevron` | step-list: each step's title and date sit on one filled chevron in a row; under it, a spacing step down, the icon and body on a panel that takes the look's `border` and `radius` (the list itself then draws none) |
| `headerFill`, `headerInk`, `lastFill` | token | chevron fill and text, the last step's fill |
| `bodyFill`, `bodyInk` | token | each step's body panel under its header |

A look key naming an unknown token or size is an error naming the nearest. The step primitive may declare a `date` string attribute; its part renders between the title and the body. Bullets in a step body come from the step's `body.bullets` as today.

## T. Design table styling [16]

`vocabulary.table` (optional) styles Markdown tables on slides (RS-36 B8):

| Key | Values | Effect |
| --- | --- | --- |
| `header` | `{ fill, ink, weight }` | header row background, text colour, weight |
| `stripe` | token | background of every second body row |
| `firstColumn` | `{ weight, ink }` | the first cell of each body row |
| `body` | `{ weight }` | body cell weight |
| `rule` | token | the row rule colour |
| `note` | scale step | a paragraph directly under the table renders as its footnote at that step |
| `scale` | scale step | the cell type size |
| `padding` | spacing step 1–99 | top and bottom padding of every cell |
| `valign` | `top`, `middle` | vertical alignment of every cell |

Without `vocabulary.table` tables render as today.

## R. The open story page follows a new revision [24]

An open story page in the hosted app (the story view inside a document route, Present included) that shows the head revision re-reads the story when its head revision changes, as documents do (the events stream and `followManagedDocument`). A page pinned to a revision (`revision=` in the address) or a published view stays as it is. The current slide stays selected when it still exists.

## MCP

The story contract the MCP `story_contract` tool returns carries issued classes, primitive attributes (so `look`, `kicker`, `date`) and layouts from the design, so P1–P4, L and F3 reach MCP clients with the design; the story guide (`server/managed/mcp/story-guide.mjs`) and `docs/managed-mcp.md` name the new classes, `data-legend` and `look=` in the same item, and the tool contract's patch version moves. R adds no hosted capability.

# Citations

- [Topic](../topic.md)
- [Fixtures](fixtures.md)
- [RS-36 contract](../../RS-36-deck-fidelity-base-features/outputs/contract.md)
- [Story template code](../../../../server/managed/story-template.mjs)
- [Story renderer](../../../../server/managed/story-render.mjs)
- [Story look](../../../../server/managed/story-look.mjs)
