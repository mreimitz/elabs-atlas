---
type: "Roadmap Item"
title: "Chart editor: brand-ui charts from a spec, edited in a modal"
description: "A :::chart block stores a design head (YAML) above its CSV data and is drawn by @elabs-ai/components-charts in the editor, the preview, the published view and the paged print view; a chart editor modal with a three-step picker (category, chart, direction and arrangement, with the editorial recipes as presets), a live preview with selectable parts, a contextual inspector (text, series colours, labels, legend, reference lines, editorial notes, patterns, hero bar) and data, source and notes drawers replaces the inline form."
tags: ["roadmap", "DG-176"]
timestamp: "2026-10-26T13:10:53Z"
status: "done"
---

# Chart editor: brand-ui charts from a spec, edited in a modal

## Goal

A `:::chart` block stores a design head (YAML) above a `---` line and its CSV data below it, and is drawn by brand-ui's chart library (`@elabs-ai/components-charts`) in the editor, the preview, the published view and the paged print view; a chart editor modal with a three-step picker (category, chart, direction and arrangement, with the editorial recipes as presets), a live preview with selectable parts, a contextual inspector (text, series colours, labels, legend, reference lines, editorial notes, patterns, hero bar) and data, source and notes drawers replaces the inline form.

## Why it matters

Owner review 2026-10-18: the DG-162 chart block is a basic editor over a hand-rolled SVG with seven types and cannot produce any of the advanced brand-ui visualizations (KPI and stat cards, distributions, editorial charts); the reviewed mock-up (RS-14, "Atlas Chart Editor") is the acceptance reference.

## Decisions

- Stored form: the design is a YAML head above a line that is exactly `---`, the data stays CSV below it. The grammar (`document-references.mjs`) splits the body and keeps its CSV checks; the head's rules live in `server/managed/chart-head.mjs` with an injected bounded YAML reader (the server passes `safeYaml`, the client its mirror), hooked into inspection like the decoration check. A CSV-only body (every block written before this item) reads as the default head; the editor writes only what differs from the defaults.
- Drawing: brand-ui's `AutoChart` from a `ChartSpec` built on the client (`chart-head.ts`), for every type but `kpi`. A bar chart is composed from the same parts `AutoChart` uses, because the spec has no field for a bar's value labels, its hero bar or a hatch fill. The library is loaded lazily; the DG-162 SVG is the fallback (and the `kpi` drawing). On paper the reveal animation is off.
- The hero bar with one series paints the hero in ink and the rest one quiet neutral (a row colouring by category); brand-ui's colour key for that colouring is hidden, since the title or a note names the bar. With several series brand-ui's own `highlightKey` convention applies (the hero in ink, the rest from the neutral ladder).
- The figure draws the title, dek, caption, source and method lines itself; the spec carries none of them (AutoChart would draw a second title and source).
- `scale` (owner request 2026-10-18, the whitepaper's overage figure) is a chart, not an illustration: numbers drive its geometry (markers, segment bounds, the break, the stop). It reuses the bar engine — one horizontal percent stack, one series per segment — with an Atlas overlay drawn into the chart's plot through its value scale (segment texts, markers with labels and callouts, bracket, stop bar, axis break, ticks). The percent stack is used because brand-ui's plain horizontal stack misplaces its segments (`barW = valuePos - x` against the offset; reported upstream as a limit). In the editor, segments are the grid (tone as a choice), the markers, bracket, stop, break, ticks and unit an inspector section; a click on a segment selects it.
- The picker's chart list is brand-ui's catalogue grouped by what the reader should see (RS-14); a recipe is a preset (category, chart, direction, head patch, sample data), never a type. Sample data follows the chart choice until a person types their own rows.

## Milestones

- [x] Grammar and server: `splitChartBody`, the head's keys, enums and diagnostics, the extended type list, number checks skipped for label-valued types; unit tests (`scripts/tests/chart-head.test.mjs`).
- [x] Client: `chart-head.ts` (read, write, spec builder), `chart-block.tsx` and `chart-spec-view.tsx` (brand-ui drawing on every surface), the chart model carrying the head.
- [x] The modal (`chart-editor-dialog.tsx`): rail with the three steps, search and recipes; stage with width presets and Light/Dark/Print; preview with selectable title, dek, source and datapoints; inspector sections; data grid, source and notes drawers; Cancel / Insert chart / Save chart; wired to "Edit chart" on the block.
- [x] Browser proof without a server: `scripts/tests/chart-editor-probe.mjs` (Playwright Chromium over a Vite page; run by hand) walks the modal and checks the drawing, the selection, the written head and six chart families.
- [x] Contract text in `docs/managed-platform-contract.md`; the hosted e2e step (`managed-e2e-browser.mjs`, the brand blocks walk) drives the modal.
- [x] The `scale` type: grammar, head keys, spec, overlay drawing, inspector, the "Overage scale" recipe, unit test and probe checks (segments, markers, bracket, break, stop, tone edit, callout, written head).
- [x] Edit chart opens the editor on the hosted build: on production (2026-10-24, UI/UX review [106], [107]) the button sets `aria-expanded="true"` and no dialog appears, although the lazily loaded document-pane chunk contains the editor; diagnose the runtime fault, fix it, add a hosted-proof step that clicks Edit chart in a published-path document and sees the dialog, and record the cause in the log. See [RS-16](/Research/RS-16-ui-ux-consistency-review/topic.md).
- [x] Hosted proof: the managed e2e walk (`pnpm dev` + `scripts/tests/managed-e2e-browser.mjs`) and the print probe green on the owner's machine (not runnable in the authoring container: no Docker).

## Known limits

- An outline-only fill exists for no bar: brand-ui's bar fill styles are `solid` and `hatch` (the hatch is its outlined hairline pattern, the print-safe form). A segment or series can be a tone or colour token and solid or striped; "outline" would need a brand-ui fill style.

- Value labels on bars are a Bar prop, not a spec field, so they draw only on the composed bar chart; on line and area charts `labels: outside|inside` draws brand-ui's last-point labels.
- Value labels are offered for bar, line and area only (the renderers that read them); the other types have no label switch.
- Below the `lg` breakpoint the modal stacks its rail, stage and inspector; it is a desktop editor first.
- A note or the hero names a category by its first-column value; renaming that value in the grid leaves the note or hero without a point (it is kept in the head, not drawn).
- `direction.layout: multiples` passes `facet { by }` to the spec; the facet column must be one of the CSV's columns.

## Linked research

- [RS-14](/Research/RS-14-document-designs/topic.md)
