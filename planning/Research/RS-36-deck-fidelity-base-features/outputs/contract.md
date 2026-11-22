---
type: "Research Output"
title: "Contract: deck fidelity base features"
description: "The keys, values, defaults, drawing rules and diagnostics for theme-role fills, outlines, the dark canvas, presentation density, two-way arrows, layer label cells and legends on diagrams; custom tokens, outlines, arrows, icons and size-qualified contrast in story designs; the two story bugs; and admin MCP access to designs and themes."
tags: ["research", "output", "RS-36"]
timestamp: "2026-11-22T13:40:00Z"
status: "review"
---

# Contract: deck fidelity base features

Status: the implementing items (listed in the topic) make this the current contract by documenting it in `docs/dialect-v2.md`, `docs/dialect-v0.md`/`v1.md` and `docs/managed-mcp.md`. Fixtures: [fixtures.md](fixtures.md).

Rules for every part:

- **Additive.** A diagram, story or design without the new keys draws exactly as today (pixel-identical canvas, viewer and export). Existing tests stay green and unweakened.
- **No literal colours** in diagram YAML or slide HTML. Every colour is a theme role or a design token. A literal (`#…`, `rgb(…)`, `oklch(…)`, a CSS colour name) where a fill name belongs is an error.
- **Generic names.** No organization or product name in code, schema, class names or role names. Brand values live only in themes and story designs.
- **Enforcement stays.** No inline `style`, no inline SVG in slide content; new drawing comes from issued classes and renderer code.
- **Parity.** Canvas, live view, published offline viewer, document embeds and story embeds draw the same thing.

## Part A: diagrams

### A1. `fill` (marketecture tiles and regions; architecture nodes and zones)

`fill: <name>`, optional, no default (today's look). `<name>` is one of:

| Name | Theme role painted | Notes |
| --- | --- | --- |
| `hero`, `other`, `zone`, `pill`, `muted` | `diagram.<name>` | the existing diagram roles |
| `zone-<x>` | `diagram.zone-<x>` | any `zone-*` role the theme defines (today `zone-vendor-cloud`, `zone-sources`, `zone-customer-managed`, `zone-customer-vpc`, `zone-targets`) |
| `accent`, `highlight`, `contrast` | `brand.<name>` | the family set |
| `paper` | `brand.surface` | white data blocks |
| `infra` | `diagram.infra` | **new diagram role**, default `brand.accent-2`; theme schema, pack defaults, theme editor list and preview learn it |

- The fill paints the box background; the stroke becomes transparent unless `outline` is written.
- **Text ink is automatic:** the renderer computes, per scheme, the WCAG contrast of `brand.ink-inverse` and `brand.ink-strong` against the resolved fill colour and uses the higher one (labels, captions and icon strokes inside the box). It is computed from the resolved theme values (the content root's theme), never from a hard-coded table, and recomputed when the theme or scheme changes.
- An unknown name is `not-in-enum` (error) with the nearest name as `suggestion`; a literal colour is `not-in-enum` with the message "Use a theme fill name (…), not a colour." The value is not used.
- `tone` (semantic) and `emphasis` keep their meaning. When both `fill` and `tone`/`emphasis: hero` are written, `fill` paints the background; tone keeps its badge/marker.
- Architecture: `fill` on a node paints the node card; on a zone it paints the zone body. `owner` colours stay for zones without `fill`.

### A2. `style.canvas: dark` (root; marketecture and architecture)

The root `style` map gains the entry `canvas`, values `default` (today) or `dark`. `selectionIssues` accepts it; any other value is `style-selection`.

Under `canvas: dark`, in every lens and host:

- the ground (the sheet in the Slide lens, the canvas background in the Canvas lens, the embed frame in a document or story) is `diagram.ground`;
- region frames (marketecture panels, bands, columns, layer rows; architecture zones without `fill`) fill with `diagram.zone`, stroke with `diagram.muted`;
- titles, labels, captions, arrow labels and unfilled tile text are `diagram.typography`; arrows and chevrons are `diagram.typography`;
- unfilled tiles keep a frame in `diagram.muted` with transparent fill; filled tiles follow A1.

The dark canvas does not depend on the app's light/dark mode: it is a property of the diagram, so a dark diagram embedded in a light document is still dark.

### A3. `outline: solid | dashed` (marketecture tiles and regions; architecture nodes and zones)

Optional, no default. `solid` draws a 2 px border, `dashed` a 2 px dashed border (dash 8, gap 6 at canvas scale), in `diagram.typography` on a dark canvas and `diagram.muted` otherwise. A dashed box without `fill` has a transparent background. `badges` (marketecture) and `badge` (architecture zone) stay available as an optional extra. Bad value: `not-in-enum`.

### A4. Two-way arrows (marketecture)

- Sugar `a <-> b` (and `a <-> b: label`) beside the existing `a -> b`.
- Object key `direction: forward | both`, default `forward`.
- `both` draws an arrowhead at each end; route and label as today. Default id for sugar `a <-> b` is `<from>-><to>` as today.
- `direction` with another value: `not-in-enum`.

### A5. `density: presentation` (root; marketecture)

Values `standard` (default, today) and `presentation`. Under `presentation`:

- tile labels are bold (the theme's bold weight) at 26 px canvas size, captions 18 px regular, region titles 18 px bold uppercase with letter spacing;
- tiles stretch to fill their cell on both axes (no shrink-to-content), centred text, radius 6;
- icons stay optional and sit left of the label on a `tile`.

The layout family accounts for the larger text in its measurement, so labels never overflow their tile.

### A6. `titlePlacement: header | cell` (marketecture regions)

Default `header` (today). `cell` draws the region's title as a filled label cell at the start of a horizontal region (`row`, `band`, or `role: layer|platform|foundation`), taking one cell of the row as wide as a tile, centred bold text. The cell's fill is `titleFill` (same names as A1), default `infra`. `cell` on a vertical region or a region without a title is `bad-region` (error on the key, value not used). `titleFill` without `titlePlacement: cell` is a `bad-region` warning.

### A7. Legend (marketecture)

The root `legend` in a marketecture file takes:

- `none` (default for marketecture, today's look);
- `auto`: one entry per distinct `fill` and `outline` used in the file, in first-use order, labelled with the theme role's label (`Accent`, `Infrastructure`, `Dashed outline`);
- a map `{ <fill name or outline value>: <label> }`: exactly those entries in written order, with those labels; an unknown key is `not-in-enum`.

The legend draws as one row of swatches (a 16 px square in the fill, or a dashed/solid square outline) with labels, under the regions, inside the sheet, in `diagram.typography` on a dark canvas. It takes part in layout (the regions shrink to leave room).

### A8. Schema, editor, docs and MCP

Every key above lands in the generated schema (`schema/arch-diagram.v2.schema.json` and the v1 schema for architecture), completions and hovers, `docs/dialect-v2.md` §8 and `docs/dialect-v0.md`/`v1.md` for architecture, and the MCP `spec_schema`/`spec_guide` output (generated from the dialect; contract version bump in `docs/managed-mcp.md`). `diagram_render` sketches ignore colour as today.

## Part B: stories

### B1. Custom design tokens

A story design's `tokens` may add names beyond the fixed role names: pattern `^[a-z][a-z0-9-]*$`, at most 24 added, value a hex colour as today. Added names may appear in `vocabulary.ink`, `vocabulary.fills` (as fill or implied ink), `vocabulary.outlines`, `surfaces` and `contrast`. The issued classes `pr-fill-<name>` and `u-ink-<name>` follow as for fixed roles. A vocabulary entry naming a token that does not exist stays an error.

### B2. `vocabulary.outlines`

A list of token names. Each issues `pr-outline-<name>` (2 px solid border in the token) and `pr-outline-dashed-<name>` (2 px dashed border). Both may combine with a `pr-fill-*` class or stand alone (transparent background).

### B3. Arrow utilities

Fixed utilities issued by every design: `u-arrow-right`, `u-arrow-left`, `u-arrow-down`, `u-arrow-up`, `u-arrow-both` (horizontal, heads both ends) and `u-arrow-both-v` (vertical). An empty element with the class draws a 2 px line with a CSS-drawn head (borders or `clip-path` on pseudo-elements), in `currentColor`, filling its box along the arrow axis (min 32 px). No SVG.

### B4. Icons in free HTML

`<span data-icon="<set>/<name>" class="ic-<size>"></span>` is allowed in free slide HTML when `<set>` is one of the design's icon sets and `<name>` exists in it; the renderer draws it as primitives do (stroke roles from the surface). Unknown set or name is a validator error naming the nearest icon. No other attribute on the span besides `class`, `data-icon`, `aria-label`.

### B5. Size-qualified contrast

An entry of `contrast.allowed` may add `minPx` (number, canvas px) and `weight` (`bold` or a number 100–900). The pair is allowed only for text whose effective size (its `t-*` class, inherited) is at least `minPx` and whose weight (`u-bold` or a primitive's bold title) is at least `weight`. Smaller or lighter text on that pair falls back to the other rules (forbidden, or the minimum ratio). Validator message names the size and weight required.

### B6. Bug: ink class on a fill

`u-ink-<role>` written on the same element as `pr-fill-<other>` (or on a descendant) wins over the fill's implied ink. Cause found during intake: fills are emitted after ink utilities in the same layer at equal specificity. Fix so a written `u-ink-*` always wins; regression test with `u-ink-ink-strong` on `pr-fill-highlight`.

### B7. Bug: `story_render` answers `render-unavailable` on the hosted deployment

Investigate from code and logs available locally (the hosted request id `6c06a765-aa92-43ee-ae9c-0e5e8f222e29`, 2026-11-22 12:43 UTC, cannot be read from here). Establish the conditions under which `render-unavailable` is answered, reproduce one locally if possible, fix a code cause, and record the operator checks (render service health, browser binary, queue) in `docs/managed-runbooks.md` when the cause is environmental. No deploy.

### B8. Bug: Markdown tables in a slide content region

A GFM table in the Markdown content region of a story slide (for example the `title-content-light` layout) renders as a table, as it does inside a document-excerpt scene, with the design's table styling. Regression test with a two-column table.

### B9. Bug: product cards in document-excerpt scenes

A `::product` (or other catalog include) card in a section shown by a document-excerpt scene resolves as it does in the document, instead of staying on the "shows after saving, or while loading" placeholder; an unresolved card never pushes the rest of the section out of the visible frame.

### B10. Bug: the section layout's kicker under a long title

In the section layout, a title that wraps to three lines (up to 50 characters) never overlaps the kicker: the kicker flows in the same column below the title.

### B11. Type-scale class on a grid wrapper

A `t-*` type-scale class on a `u-grid-*` wrapper either reaches plain child elements (inherited font size), or the documented rule says it applies only to the element that carries it and the validator says so. Decided during the fix and recorded in the story design docs.

## Part C: admin MCP access to designs and themes (owner decision 2026-11-22: read and write)

- `story_template_read` (story design by name or id: YAML text, version, revision, publication), `story_template_write` (new text for a design, `expectedRevision` required, validated by the story template schema and the design validator; saves a new revision through the design draft/review path the UI uses).
- `theme_read`, `theme_write`: the same for theme documents, validated by the theme schema.
- Admin only, enforced on the server (the same permission the Design area's edit uses); anyone else gets the same refusal as an unknown id. Audit rows as the UI's writes.
- Rows in `docs/managed-mcp.md`, skill reference, contract version bump.

# Citations

- [Topic](../topic.md)
- [Fixtures](fixtures.md)
- [Dialect v2, marketecture](../../../../docs/dialect-v2.md)
- [Story template code](../../../../server/managed/story-template.mjs)
