---
type: "Research Note"
title: "Filled map library trial and chart file proposal"
description: "Record which choropleth features the installed library draws with inline geometry and propose an Atlas chart file shape."
tags: ["research", "note", "RS-42", "DG-566"]
timestamp: "2026-12-07T19:49:41Z"
status: "draft"
---

# Filled map library trial and chart file proposal

## Evidence

The trial mounted Atlas's installed `@elabs-ai/components-charts` 6.0.0 in the test DOM. Four synthetic rectangles supplied three finite values (including zero) and one missing value. The direct composition exercised the low-level chart, and `AutoChart` received an inline feature collection and separate data rows. The trial measured DOM output with mocked 760 px desktop, 340 px phone and 680 px print-preview containers. It used no real borders and made zero fetch requests.

| Capability | Where it belongs | Prop or trial result |
| --- | --- | --- |
| Colour in steps | Library | `scale: { type: stepped, method: equidistant, steps: 2 }` painted two colour classes across the three valued regions. Use custom `breaks` when the author supplies thresholds. |
| Continuous colour | Library | `scale: { type: continuous, domain: [0, 10] }` painted all three values with distinct colours. |
| Key | Library | `legend` paints colour and any symbol or emphasis keys. The trial rendered an explicit key below the map. At phone width the direct component hides its default key, while `legend: true` keeps it below the plot. |
| No-data appearance | Library | The feature component accepts `noDataFill: hatch` or `muted`. Both rendered, and zero remained a finite value in the colour scale. The inline `AutoChart` trial filled unmatched shapes with the muted token. |
| Fit to regions with data | Library | `fitToData` changed the projection path and `hideNoData` reduced four drawn shapes to three. This used the colour scale's value field. The low-level composition exposes both options. |
| Proportional symbols | Library | `symbols.sizeKey` read an independent numeric field. Values 9, 4 and 1 produced radii 20, 13.33 and 6.67 px at desktop width. The component supports centroids or explicit coordinates. |
| Place labels | Library | `labels` painted four desktop names in the trial with collision detection disabled. The narrow layout omitted the place labels. Atlas can use the chart's accessible text or a data list when the reader needs all names visible. |
| Keyboard navigation | Library and Atlas | The `keyboardNav` region list moved focus with arrows, Home and End. Its accessible labels distinguished zero from missing data. When two maps were mounted, both lists used the same option IDs and the second map's `aria-activedescendant` resolved to an option in the first. The map form needs unique option IDs per chart, or a region list owned by Atlas. Screen reader behavior still needs a browser check. |
| Inset | Library | `inset: { kind: main }` rendered a locator beside the synthetic map. The API also exposes a globe inset. |
| Emphasis | Library and Atlas | `overlayBy` painted a stripe overlay on the one synthetic region carrying the category. Atlas supplies the selected region flags from author choices and walkthrough steps. |
| Notes on regions | Library and Atlas | `annotations` drew a text note at longitude and latitude. Atlas resolves an authored region ID to a suitable point in its shape. The narrow layout placed a numbered marker on the map and the note in the key below it. |
| Phone width | Library and Atlas | At 340 px, the explicit key was below the map, the largest symbol narrowed from 20 to 13.94 px and the note moved to its numbered key. Actual visual layout and touch behavior remain unverified. |
| Print | Atlas layout, library drawing | The inline chart mounted inside `StaticChartPreviewProvider` and drew four SVG paths, the key and the inline note. The DOM trial did not run browser print, PDF pagination or print stylesheet checks. |
| Inline geometry | Library and Atlas | `AutoChart.geo` accepted the inline collection and joined the data rows with `match`. It drew after mounting at a measured width with zero fetches. Server markup contained no map paths in either `AutoChart` or the direct composition, including with a fixed plot height and the print wrapper. A published page must mount the drawing using its embedded layer, or Atlas must provide a static SVG. |

The direct chart composition exposes fit, inset, no-data, and emphasis controls that the current `AutoChart` choropleth adapter does not forward. Its row join compares string keys and retains the last row per key. Atlas should resolve region values and surface ambiguity, omissions and duplicates before handing data to the renderer.

## Preparing chart data

A second synthetic trial compared the library's row join with Atlas resolving the rows first. In the library join, a column named `name` replaced the boundary name in the accessible label. Two rows for the same region took the last value, and a lowercase region code missed its shape.

Resolving rows first matched the lowercase code and an accent-folded region name. Passing only the resolved values to the drawing kept the boundary names in the accessible labels, showed zero as data and left regions with duplicate rows or no rows hatched. The matcher reported the omitted region with its coverage reason and gave the mistyped name a suggestion. The drawing made zero requests and left the boundary data unchanged. The proposed map form should keep boundary identity and imported values in separate fields and withhold values for duplicates until the author resolves them.

At Atlas's 5,000-row chart limit with 250 synthetic regions, limiting the edit-distance search to the allowed distance reduced the median suggestion time from 4.17 seconds to 112 ms for unrelated names and from 4.36 seconds to 251 ms for near names. Exact codes stayed at about 2 ms. The matcher returned identical results in all three runs of each case. Timings measure the matcher on one machine.

## Chart file proposal

Reuse Atlas's table, encoding and marks. Give the map a compact typed configuration with a versioned Atlas layer ID. The example uses fictional identifiers and describes a proposed form.

```yaml
chart: 1
title: Synthetic regional measures
form: map
data:
  columns:
    - { key: region, type: text }
    - { key: measure, type: number }
    - { key: volume, type: number }
  rows:
    - [SAA, 0, 1]
    - [SBB, 10, 9]
encoding: { x: region, y: measure }
map:
  layer: { version: 1, id: world }
  colour: { mode: stepped, method: equidistant, steps: 2 }
  symbols: { sizeColumn: volume, shape: circle }
  labels: auto
marks:
  - { id: sample-note, kind: note, at: { region: SBB }, text: Synthetic example }
parts:
  - { id: map, kind: chart }
```

- **Layer.** `map.layer` identifies the Atlas boundary edition and selects `world` or a country ID from it. Store the edition so a chart revision can be rendered against the same geometry. The map form resolves the layer through Atlas. A self-contained publication embeds just that layer.
- **Region and value.** `encoding.x` is the region column and `encoding.y` is one numeric colour column. Prefer text for codes with leading zeros. An empty measure is missing data and zero is a value. Apply the matcher before projecting regions and show its separate outcomes for unavailable, ambiguous, duplicate and unmatched input. Require the author to resolve competing rows before applying a value.
- **Colour, symbols and labels.** The colour mode is continuous or stepped. A stepped method sets a class count or increasing numeric thresholds for custom breaks. `symbols`, when present, names a numeric size column and a marker shape. `labels` switches automatic place labels on or off. The renderer owns responsive placement, the no-data appearance and the key.
- **Notes and emphasis.** `marks[].at.region` references a canonical region ID. Translate it to a point in the relevant layer when drawing. The same ID can anchor later walkthrough emphasis without storing rendering callbacks or screen coordinates.

An alternative is to pass the library's `geo`, `match` and visual options through the free-form `design` block. That is closer to the current library adapter and faster to prototype. It couples saved charts to the library's join behavior, duplicates geometry across chart sources and gives Atlas fewer fields to validate. Prefer the typed layer and column references, then translate them to the installed library.

# Citations

- [Atlas chart file contract](../../../../docs/chart-format.md) · [Boundary source decision](2026-12-07-map-boundary-sources.md) · [Pure region matcher](../../../../src/geography/match-map-regions.ts)
- Installed chart library 6.0.0 in the Atlas lockfile and published declarations for `ChoroplethChart`, `ChoroplethFeatureComponent`, `ChartSpecGeo` and `ChartSpecGeoMatch`. The scripts and results are local evidence under `.local/evidence/DG-566/`. Run `map-library-trial.mjs`, `map-matcher-render-trial.mjs`, `map-static-markup-trial.mjs` and `map-keyboard-trial.mjs` from the worktree root using the registered CSS test loader and one test process. Run `map-matching-load-compare.mjs` with Node from the same worktree to compare the matcher against the original calculation.
