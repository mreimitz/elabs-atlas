---
type: "Research Output"
title: "Fixtures: a generic twenty-slide deck and its design"
description: "The fixture design (tokens, weights, panels, looks, table styling, layouts) and the slide-by-slide plan of the twenty-slide fixture story that recreates the owner's reference deck with generic labels, and how the side-by-side check is made."
tags: ["research", "output", "RS-37"]
timestamp: "2026-11-22T23:20:00Z"
status: "review"
---

# Fixtures: a generic twenty-slide deck and its design

Implements the acceptance check of the [contract](contract.md). The reference slides are the owner's twenty PNGs (outside this repository, 1467 × 825, used only as a visual target). Nothing company- or product-specific enters the repository: labels are generic ("Platform", "Service A", "Site 1"), the logo is the neutral pack's, and the colours are values in a fixture design.

## The fixture design

File: `tests/fixtures/design/deck-rebuild.story-template.yaml` (canvas 1920 × 1080). Values sampled from the reference slides:

| Token | Value | Use |
| --- | --- | --- |
| `night` | `#19416c` | dark ground, table header |
| `deep` | `#123a63` | group panels, callout panels, step bodies |
| `frame` | `#2c5c91` | panel borders, infrastructure tiles, last chevron |
| `steel` | `#3b6a9e` | row label tiles |
| `leaf` | `#009845` | tiles, chevrons, light-slide subtitle, card marker |
| `lagoon` | `#10cfc9` | tiles, dark-slide subtitle, kickers |
| `petrol` | `#006580` | cloud tiles |
| `violet` | `#93579c` | tiles |
| `paper` | `#ffffff` | light ground, data tiles |
| `mist` | `#f6f7f8` | card fill, table stripe |
| `graphite` | `#545659` | light-slide title and body |

Type: one sans family; weights light 300, regular 400, medium 500, bold 600 (the deck's semibold). Regions: `title` bold, `subtitle` light in `lagoon` on dark surfaces and `leaf` on light ones (one layout per surface), `kicker` light.

Panels: `group` (fill `deep`, border `frame`, radius 6, label in capitals at the smallest step, bold, ink `paper`), `tile` (radius 4, centred column), `card` (fill `mist`, radius 8). Outlines: `paper` (dashed customer-owned tiles). Fills: every tile token with its implied ink (`paper` text on dark fills, `night` on `paper`, `lagoon`).

Looks: `card.looks.inline` (fill `mist`, no border, icon inline, title bold in `night` on light, larger icon), `card.looks.marked` (as inline, plus `marker: leaf`, no icon), `callout.looks.kicker` (fill `deep`, border `frame`, `kickerInk: lagoon`), `band.looks.kicker` (fill `night`, `kickerInk: lagoon`), `step-list.looks.chevron` (header chevron, `headerFill: leaf`, `lastFill: frame`, `bodyFill: deep`, border `frame`).

Table: header `night`/`paper` bold, stripe `mist`, first column bold, body regular, rule `mist`, note at the smallest step.

Fixed zones: the neutral logo bottom-left (x 64, y 990), the footnote beside it (x 256, y 1004), the page number bottom-right; content layouts keep all three, cover, section and end leave the footnote out.

## The fixture story: slide by slide

File: `tests/fixtures/story/deck-rebuild.story.md` (generic labels only).

| # | Reference | Layout and surface | Built from |
| --- | --- | --- | --- |
| 1 | cover, four-line title, subtitle, presenter, date | `cover`, dark | regions; subtitle `lagoon` light |
| 2 | 3 × 2 grey cards, inline icon, bold title, text | `title-content`, light | six `card look=inline` in `u-grid-3` |
| 3 | section divider, three-line title, kicker | `section`, dark | kicker flows under the title (RS-36 B10) |
| 4 | five rows of label + four tiles, shared-services column, legend, footnote | `title-content`, dark | `pr-group` rows (`u-row`), `u-fill` tiles with `pr-fill-*` / `pr-outline-dashed-paper` and `data-legend`, side `pr-group` with `pr-group-label`, `u-legend`, `footnote=` |
| 5 | grouped node panels, tiles, labelled `sync` arrow, key and ports panels | `title-content`, dark | nested `pr-group`, `u-grid-2` tiles, `u-arrow-right` with text, two-line tiles |
| 6 | sources, ingest, targets, consume groups with arrows, three callouts | `title-content`, dark | `pr-group` columns, `u-arrow-right`, `callout look=kicker` × 3 |
| 7 | writers, lakehouse, readers, racks, three callouts | `title-content`, dark | as 6, nested groups |
| 8 | stack, worker pool, GPU pool, control plane, storage | `title-content`, dark | `u-grid-3` of groups, `u-span-2` |
| 9 | clients, inference, gateway, platform, ↔ arrows, callouts | `title-content`, dark | `u-arrow-both`, `callout look=kicker` |
| 10 | resilience table, navy header, zebra, bold first column, note | `title-content-light`, light | Markdown table + note paragraph |
| 11 | 2 × 2 grey cards with icon, title, bullets | `title-content`, light | `card look=inline` with bullets |
| 12 | mirrored section, art left, title and kicker bottom-right | `section-mirrored`, light | F3 |
| 13 | control plane, three sites with ↔, ↕ to fabric row | `title-content`, dark | `u-arrow-both`, `u-arrow-both-v`, groups |
| 14 | three cards with bullets, navy band with teal kicker | `title-content`, light | `card look=inline`, `band look=kicker` |
| 15 | patterns table, note | `title-content-light`, light | Markdown table + note |
| 16 | six grey cards with a dot before the title | `title-content`, light | `card look=marked` in `u-grid-3` |
| 17 | tiers table, empty corner cell | `title-content-light`, light | Markdown table |
| 18 | two grey cards with bullets and bold leads | `title-content`, light | `card look=inline` without icon, `**lead:**` bullets |
| 19 | four chevron steps, the last another colour, date line, bullet panels | `title-content`, dark | `step-list look=chevron`, `step` with `date=` |
| 20 | end, logo, two lines | `end`, light | regions |

## The side-by-side check

1. The fixture design and story are loaded into an isolated hosted dev app (own checkout, own port, own database), never the owner's running app.
2. Every slide is screenshotted at the reference aspect (1467 × 825) in Present mode.
3. A script pairs each screenshot with its reference PNG (reference left, rebuild right) into one sheet; the sheet stays outside the repository.
4. Each slide that still differs is listed with the reason (artwork, logo and product wording are expected differences: the fixture uses the neutral pack's art and logo and generic labels).
5. Additivity: the existing story fixtures render to the same HTML before and after (a test compares the renderer's output for the neutral design's stories with a stored snapshot taken before the change).

# Citations

- [Contract](contract.md)
- [Topic](../topic.md)
- [Neutral story design](../../../../pack/neutral/workspace/templates/corporate.story-template.yaml)
