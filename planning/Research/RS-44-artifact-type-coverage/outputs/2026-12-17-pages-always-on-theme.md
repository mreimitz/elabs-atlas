---
type: "Research Output"
title: "Pages always on theme: built from the component library, never stored as HTML"
description: "Owner decision of 2026-12-17: no asset may leave the applied theme. A page is therefore a description made of elabs components, not HTML. Tested on the installed library: one page follows three themes unchanged, but the library's own check lets five kinds of custom colour through, so Atlas needs its own."
tags: ["research", "output", "RS-44"]
timestamp: "2026-12-17T16:10:00Z"
status: "review"
---

# Pages always on theme

Date: 2026-12-17. Library read and run at `@elabs-ai/components-*` 6.0.0, the version Atlas installs.

## 1. Decision

Owner, 2026-12-17: the applied theme must be maintained under all circumstances. An off-theme page or form is unacceptable and off-theme assets are out of scope. The elabs component library is the source for every kind of web page; an agent builds with its components and templates.

This answers D1 of the [coverage paper](2026-12-17-artifact-type-coverage.md) with **no**. It withdraws the "contained" tier, the "as made" label, the sealed HTML route and shell frame, and the `file` kind as a way to show foreign work.

## 2. What a page is now

A `page` is a tree of catalog components (A2UI surface, shipped in `@elabs-ai/components-ai`), plus the tables it reads and writes ([RS-45](/Research/RS-45-user-tables/outputs/2026-12-17-user-tables-concept.md)) and formulas. It holds no HTML, style sheet or script. Atlas draws it, so a theme change reaches every page, old ones included.

It also removes work: no foreign code runs, so no sandbox, no signed file addresses and no packing of outside libraries. The source is short text that compares line by line.

The cost: a page can do only what the library offers. The catalog has 70 types. Missing abilities are added to the library, never to one page.

## 3. Tested

A calculator page (two sliders, two key figures, a chart, a saved table) was drawn by the real `A2uiSurface` in Chromium.

| Check | Result |
| --- | --- |
| Same page under the neutral theme light, dark, and the library's own theme | Follows each, no change to the page |
| Move a slider, save a scenario | Figures, chart and table follow |

Then attempts to leave the theme ([probe](2026-12-17-theme-lock-probe.mjs), runs from the repository root):

| Attempt | Library check | Drawn in the browser | With the lock |
| --- | --- | --- | --- |
| Inline style, class name, HTML element, inner HTML | refused | not drawn | refused |
| HTML inside a text | accepted | shown as plain text, harmless | accepted |
| `Slider.thumbProps` with a style | **accepted** | **custom colour painted** | refused |
| `Gauge.activeFill` | **accepted** | **custom colour painted** | refused |
| Colour on a chart note | **accepted** | **tints the note** | refused |
| Colour on a chart series or shape | **accepted** | no effect seen | refused |

So the library alone does not keep the promise. Three locks do:

1. **Storage.** Atlas stores a page only as components. There is no field for HTML, CSS or script.
2. **Allow list.** Atlas checks every setting against its own list and refuses any paint value. The probe uses a deny list, which is enough to show the holes and not enough to ship. Chart settings go through Atlas's own chart format, which names roles and not colours.
3. **Drawn proof.** A test draws each template and fixture and fails when a painted colour is not the theme's.

The holes should also be closed in the library: take `thumbProps`, the fills of `Gauge` and colours in the chart spec out of the A2UI catalog.

## 4. How foreign work comes in

| From | Becomes | Who converts |
| --- | --- | --- |
| HTML page | `page`, rebuilt from components | The person's own assistant over MCP. Atlas calls no model; it refuses the HTML and returns the catalog and templates |
| Excel, CSV | `table` | Atlas |
| PowerPoint | story | Atlas |
| Mermaid, Vega-Lite | diagram, chart | Atlas, as planned |
| Anything with no on-theme form | not accepted | |

Atlas records which assistant made a piece. The look does not show it.

## 5. Changed order

Replaces items 2, 3, 4 and 7 of section 6 in the coverage paper. No numbers are allocated.

1. **Page contract**: the component tree, the allow list, formulas, table bindings, with the attacks above as fixtures.
2. **`page` kind**: read, draw, edit, compare, publish, MCP tool with catalog and templates.
3. **Templates**: calculator, quiz, feedback page, team overview, taken from the library's blocks.
4. **Rebuild help for assistants**: the refusal names what to use instead.

## 6. Open

- **Outside websites** in a link preview and in a story's demo scene ([RS-31](/Research/RS-31-outside-pages-that-refuse-embedding/topic.md)) stay: they are windows onto a site, not assets (owner, 2026-12-17).
- Formulas in a page are not part of A2UI. The probe's host computed them in code. Atlas's chart formula reader is the candidate; not tested for this.
- The registry's blocks and templates are copied code, not catalog types. Which of them become usable in a page is not worked out.
- Only Chromium was used, and only the settings listed above were attacked.

# Citations

- [Theme lock probe](2026-12-17-theme-lock-probe.mjs)
- `@elabs-ai/components-ai` 6.0.0: `dist/a2ui/`, `schemas/a2ui-surface.v1.schema.json`; `@elabs-ai/components-charts` 6.0.0: `dist/a2ui/`; `brand-ui a2ui catalog`
- Atlas: `README.md`, `docs/chart-format.md`, `server/managed/http.mjs`, `pack/neutral/theme/`
