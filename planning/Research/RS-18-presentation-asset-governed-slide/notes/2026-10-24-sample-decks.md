---
type: "Research Note"
title: "Sample the organization sales decks — what the brand template and primitives must cover"
description: "Analysis of the three the organization sales decks handed over on 2026-10-24 (127 slides): the PowerPoint master and theme, the fixed zones, which layouts are really used, the recurring content patterns that become Atlas primitives, and the off-palette drift that the enforcement stack must catch."
tags: ["research", "RS-18", "samples", "brand"]
timestamp: "2026-10-24T17:40:00Z"
status: "final"
---

# Sample the organization sales decks (2026-10-24)

The owner handed over three decks as examples of what the organisation produces; they are kept
outside the bundle (large binaries, the organization-internal). Analysed with python-pptx on the package
XML and rendered through LibreOffice for the visual review.

| Deck | Slides | Layouts used |
| --- | --- | --- |
| The organization Sales Presentation 2026 | 74 (3 hidden) | Dark Title/Subtitle/Content 61, Divider 8, Cover 2, End 2, Appendix 1 |
| Data Products & Semantic Layer Sales Presentation | 38 (13 hidden) | Dark Title/Subtitle/Content 32, light variant 3, Cover 1, Divider 1, Appendix 1 |
| Why do I need the organization for AI-powered analysis | 15 (6 hidden) | Dark Title/Subtitle/Content 12, Cover 1, Divider 1, End 1 |

## 1. Master, theme and fixed zones

- Slide size 13.333 × 7.5 in (16:9); one master ("Office Theme") with 38 layouts in the base
  template, plus 30 deck-specific layout variants ("ProductMessaging — KeyPoint — Green/Blue/
  Purple", "Capability Detail — Left Text", "Product Introduction — Desktop/Laptop") that two of
  the decks carry along — a sign that sellers extend the master ad hoc.
- Theme colours: dk1 `#545659` (body grey), lt1 `#FFFFFF`, dk2 `#19416C` (navy), lt2 `#F6F7F8`,
  accent1 `#009845` (organization green), accent2 `#19416C`, accent3 `#006580` (teal), accent4 `#10CFC9`
  (bright teal), accent5 `#93579C` (purple), accent6 `#A9B3B6` (cool grey), hyperlink `#19406C`.
  The slide background of the dominant layout is a dark navy (`#09233A`/`#123051` family, as a
  picture).
- Fonts: Inter throughout (Inter, Inter SemiBold, Inter Medium, Inter Light); Arial appears only
  in pasted content. Sizes cluster at 44 pt titles, 18–24 pt subtitles and card headings,
  10–14 pt body, 7–9 pt captions and footnotes.
- Fixed zones of "Dark Title, Subtitle and Content w/ Contrail" (per cent of the canvas):
  title 3.7 / 7.0 / 92.6 × 8.4; subtitle 3.7 / 15.4 / 92.6 × 6.3; content 3.7 / 26.8 / 92.6 × 61.2;
  "contrail" artwork picture 18.0 / 0.0 / 82.0 × 11.1 (top right); organization logo 3.2 / 91.7 /
  6.5 × 6.4 (bottom left); footer text 12.5 / 94.2 / 58.4 × 2.9; slide number 73.8 / 92.9.
- Title convention: two lines, white, with the key phrase in organization green (`#009845`) —
  "Making Data Work With **Trust**".

## 2. The finding that matters

**104 of 127 slides use one layout.** Covers, dividers, end slides and a handful of light-background
slides are the only places a PowerPoint layout carries design; everything else is free-form
content drawn by hand inside the content region. The PowerPoint layouts are therefore not the
vocabulary — the recurring content patterns are. The Atlas template needs few layouts and a
strong primitive set with positioning (P13/P14), which is exactly the model the concept chose.

## 3. Content patterns → primitives

Counted by eye across the rendered slides; the number is slides where the pattern appears.

| Pattern in the decks | Occurrences | Atlas primitive (concept §3) |
| --- | --- | --- |
| Row of 3 (sometimes 2–4) framed cards: heading in teal, two-line body; often with a green "footer band" line underneath the row | ~25 | `card`, `card-row`, `band` |
| Big-number stat tile: 44 pt number in green/teal, small caps label, on navy or green gradient; stacked 2×3 grids with customer logos | ~15 | `stat`, `stat-grid` |
| Feature list: heading + 2–4 teal subheadings each with one-line body, icons optional, with a screenshot or illustration on the right | ~20 | `feature-list`, `image` (screenshots as Image assets) |
| Customer story: bullets left, green quote panel right with logo, quote marks, name and role | ~18 | `quote-panel`, `logo` |
| Before/without vs with-the organization comparison: two stacked bar/column figures with a "70 % savings" callout | 6 | `comparison`, `stat` |
| Logo wall (partners, customers, analysts) | 6 | `logo-grid` |
| Hub illustration (gears, circuit, donut, plane, three pillars) with labelled satellites | ~10 | Atlas illustration asset / `::image`; later `illustration` kind |
| Architecture/stack diagrams (layers, capability stack, flow Data → Engine → Agents) | 6 | `::diagram` (marketecture/architecture kinds) |
| Agenda / divider with large text and contrail artwork | 11 | `section` layout |
| Analyst recognition (Gartner/IDC badges + bullet lists) | 3 | `badge-list` |
| Legal disclaimer / notice full-text slide | 3 | `text` (plain), `legal` starter slide |
| Process/chain of steps (chain-of-thought boxes with arrows) | 3 | `step-list`, `::diagram process` |
| Table (capacity offerings, before/after) | 3 | document table block |
| Timeline / roadmap columns | 2 | `timeline`, `columns` |

Twelve to fifteen primitives cover the decks, which sits inside the 20–40 budget of the
enforcement note. Colour roles are consistent: navy surfaces, teal `#10CFC9` for card headings and
highlights, green `#009845` for the title key phrase, quotes and stat bands, purple `#93579C`
only in "without the organization" comparisons and the roadmap, grey `#A9B3B6` for captions.

## 4. Drift the enforcement stack must catch

- Off-palette literal colours in the slide XML: `#000000` (199 runs), `#696969`, `#2D7F1D` (a
  second green), `#B8C5D0`, `#AAAAAA`, `#123051` — pasted or hand-tuned, not theme roles. In Atlas
  these would be rejected by layer 4 (no literal colours) and replaced by token roles.
- Deck-specific layout variants (30 of them) are the PowerPoint way of adding primitives without
  governance; in Atlas they become proposals against the template's primitive vocabulary.
- Hidden slides (22 across the decks) serve as "extra material"; Atlas's `:::internal` and an
  explicit `hidden: true` slide flag cover both uses.
- Screenshots are pasted pictures with no provenance; in Atlas they are Image assets (D20) so a
  new product UI can replace them centrally.

## 5. Consequences for the template manifest

- Layouts: `cover` (6 cover variants collapse to one layout with an artwork choice), `section`
  (dividers, 6 variants → artwork choice), `agenda`, `title-content` (the dark workhorse),
  `title-content-light`, `title-2-content`, `title-content-image`, `image`, `quote`, `end`,
  `appendix`, `freeform` — twelve, versus 38 + 30 in PowerPoint.
- The "contrail" artwork, the logo and the footer are fixed master elements; the artwork variant
  per cover/divider is a template-curated choice (P9 artwork list).
- Tokens map one-to-one onto `@elabs-ai/components-tokens` roles already used by documents; the
  navy slide surface is the one new surface token.
- The pilot (P32) should be the "Why do I need the organization for AI-powered analysis" deck: 15 slides, every
  major pattern once (cards, stat, feature list with figure, hub illustration, comparison figure,
  stat board, legal), small enough to reach fidelity quickly.

# Citations

- The three decks handed over by the owner on 2026-10-24 (the organization-internal; not stored in the bundle): "the organization Sales Presentation 2026", "Data Products & Semantic Layer Sales Presentation", "Why Do I Need the organization for AI-Powered Analysis — Presentation Slides".
- Package analysis with python-pptx 1.0.2 (theme XML, layouts, placeholder geometry, run fonts and colours) and renders via LibreOffice 2026-10-24.
- [Owner interview](2026-10-24-owner-interview.md) P9, P13, P14, P32; [enforcement note](2026-10-24-brand-enforcement-patterns.md) for the 20–40 primitive budget and layer 4.
- [RS-14 gap analysis](../../RS-14-document-designs/outputs/2026-10-18-gap-analysis.md) for Inter and the token package already used by documents.
