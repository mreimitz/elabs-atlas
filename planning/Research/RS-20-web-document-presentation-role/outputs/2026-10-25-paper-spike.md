---
type: "Research Output"
title: "Paper spike: the role table over three real documents"
description: "RS-20 spike: every block of the whitepaper recreation, the composed Partner Reference (with its densest part) and the solution-design template, with the web track and print form the role table gives it, and the seven rule changes the exercise forced before anything is built."
tags: ["research", "RS-20"]
timestamp: "2026-10-25T00:00:00Z"
status: "draft"
---

# Paper spike: the role table over three real documents

Run 2026-10-25 against the hosted instance, head revisions. No code; the role table of the
concept (§5) applied by hand to every block. The point was to find where the defaults
misfire before DG-1 exists. Result: **all three documents lay out without an author
touching them, after seven rule changes** (§5 below), which are now part of the contract.

Documents:

- **W** — *Maximizing Data Value in the Age of AI* (`139cf64b…`, design whitepaper, published v6): the RS-14 recreation of a organization whitepaper, 7 diagrams, bands, columns, features, steps, footnotes, decorations.
- **P** — *Analytics Cloud Capacity — A Partner Reference* (`19f30aa3…`): a composed document of 18 `::include{heading=false}` parts, no body of its own.
- **A** — *Assessing and Sizing a Move to Capacity* (`2bfefedf…`, v39): the densest part of P — wide tables, charts, callouts with title lines, features without icons.
- **S** — `workspace/templates/solution-design.md`: the kind template (seven h1 chapters with guidance blocks).

## 1. Document W — whitepaper, 92 blocks

| # | Block (source order) | Web track | Print |
|---|---|---|---|
| 1 | front matter (title, subtitle, category, author) | **synthesised main hero** (editorial) — see rule R1 | cover (exists) |
| 2 | `band tone=dark` › `decoration streak-on-dark` › `lead` | full; the band merges into the hero as its dek area (R2); decoration kept (inside a full block) | band with page art (exists) |
| 3 | `columns 1:1` (two text columns, bullets) | wide; two columns above 48rem, stacked below | two columns (exists) |
| 4 | footnote `[^1]` | margin, inline fallback | footnote area |
| 5 | `pagebreak` ×9 (throughout) | ignored (R3) | page break |
| 6 | `# Shifting data management approaches` + 4 further `#` chapters, `##` sections | chapters = **top-most heading level in the body** (R4), here h1 | chapter headings |
| 7 | `columns 7:5` › (`diagram` \| `## heading` + text) ×2, `columns 1:1` › (text \| `diagram`) | wide; the figure column keeps the figure centred, stack puts the figure first on narrow containers (R5) | as today |
| 8 | `***` thematic break | body | rule |
| 9 | `decoration` ×8 at page positions (data-lines, streak-light, swoosh behind-next) | **dropped in Web** except inside full-track blocks (R6); `behind-next` swoosh stays as the figure's backdrop | page art (exists) |
| 10 | `features columns=2 layout=grid size=small` (4 features) | wide | print block (exists) |
| 11 | `callout icon=…` ×3 (Gartner 50%, dataset note, HBR 90%) | body; ~40–60 words each, so `placement=margin` would fit two of them — left inline by default, author's call | inline |
| 12 | `features columns=2 layout=list` (6), `features columns=1 layout=list` (4) | wide / body (a one-column list stays body) | print blocks |
| 13 | `band tone=teal page=true` › `diagram` + paragraph + `steps columns=2` (10 steps) | full; **the band re-establishes the grid inside it** (R7): diagram wide, steps wide, paragraph body | full page band (exists) |
| 14 | `diagram width=80% align=center frame=card` ×2, `diagram` bare ×2 | wide; author `width` applies inside the track | print area |
| 15 | `steps columns=2 size=small` (7) | wide | print block |
| 16 | Markdown table 3 columns, long cells (catalog comparison) | **wide by content width** (R8: ≥4 columns *or* average cell > 60 chars) | print area |
| 17 | `quote tone=dark by role` | full | band quote (exists) |
| 18 | `quote` (light) | body | pull quote |
| 19 | `columns 1:1` › (`# Conclusion` + text \| `cta`) | wide; the h1 inside a column still counts as a chapter | as today |
| 20 | `band tone=dark` › `## About the organization` + legal text | full; a band whose first child is a heading is a chapter opener (R9) → sub hero *band* look | band (exists) |

Verdict for W: the whitepaper reads as a long-form web page with no edits. What the author
wrote for paper (pagebreaks, page decorations) disappears on the web; what she wrote for
meaning (bands, columns, features, steps, quotes) carries over.

## 2. Document P — composed Partner Reference, 18 includes

| # | Block | Web | Print |
|---|---|---|---|
| 1 | front matter | synthesised main hero (R1) | cover |
| 2 | `include{heading=false}` ×18, each a whole document with its own h1 chapters | **each include is a menu group named by the included title** even with `heading=false` (R10); its own top-level headings are the group's sections | as today (continuous chapters) |

Menu consequence: 18 groups cannot sit in one bar. With R10 the bar shows the first ~6
groups and *More*; the phone tree shows all 18. A reader of P navigates by part first, then
by section — exactly how the PDF's contents page reads today. Without R10 the bar would have
received ~70 chapters from the parts and been useless; this is the finding that paid for
the spike.

## 3. Document A — Assessing and Sizing, 41 blocks

| # | Block | Web | Print |
|---|---|---|---|
| 1 | `band tone=dark size=small` › `# Sizing a move…` | full; chapter opener → sub hero *band* (R9) | band (exists) |
| 2 | `callout icon tone=teal` (3 sentences) | body | inline |
| 3 | `## The toolset` + 4-column table with very long cells | **wide** by R8 (the old ">5 columns" rule left it in a 68ch column: unreadable) | print area |
| 4 | `diagram titlecard=false legend=false background=none caption=…` | wide | print area |
| 5 | `features columns=2 size=small` (3, no icons) | wide | print block |
| 6 | bullet list with bold leads, inline links | body | body |
| 7 | 4-column step table (9 rows) | wide (R8) | print area |
| 8 | `###` prerequisite sections ×3 with 2-column tables | h3 = sections in the menu? No: chapters are h2 here (R4: top-most level inside the include is h1 → chapters h1, sections h2, h3 hidden). Tables wide (R8) | as today |
| 9 | `callout size=small` with a bold title line | body | inline |
| 10 | `chart type=bar height=170` ×2 (horizontal bars, long labels) | body (a chart keeps its own `width`); a horizontal bar chart with labels > 24 chars would benefit from wide — left to the chart's own `width`, no rule | as today |
| 11 | 2-column decision table, long cells | wide (R8) | print area |
| 12 | `pagebreak` ×5 | ignored | page break |
| 13 | plain paragraph used as a table caption ("Content Monitor troubleshooting, the short version") | body — a wide table under a body paragraph is the one visible seam (caption narrower than table); acceptable, the caption attribute is the fix on the author side | as today |
| 14 | "Reading" bold line + 3 bare links | body | body |

Verdict for A: dense technical content is where the 68ch column hurt most; R8 fixes it. The
chapter-level mismatch between A alone (h1 chapter, h2 sections) and A inside P (group =
title, sections = h1) is handled by R4 + R10 without the author renumbering headings.

## 4. Template S — solution design

Seven h1 chapters, a `guidance` block each, placeholders. Web: synthesised editorial hero
(kind default), seven chapter entries, guidance blocks visible only in edit. The template
needs nothing; the customer-story kind (§7 of the concept) will be its sibling.

## 5. Rule changes the spike forced

| Rule | Change | Where it lands |
|---|---|---|
| **R1** Main hero from front matter | None of the real documents has a `:::hero`; the whitepaper design builds its cover from front matter. So the Web main hero is **synthesised from front matter** (title, subtitle/dek, category or kind as eyebrow, customer, author, version, date) with the kind's default variant; a `:::hero` block only adds a picture, links or a variant override. | contract §2, §4 |
| **R2** Opening band merges into the hero | A `band` that is the first block of the body and holds a `lead` becomes the hero's dek area (variant stays; the band's tone colours the hero on cover/split). Otherwise two openers stack. | role table, rhythm rules |
| **R3** Pagebreaks are print-only | `::pagebreak` renders nothing in Web; no spacing either. | role table |
| **R4** Chapter level is relative | The menu's chapter level is the top-most heading level present in the body (or in an include's body), not literally h2; one level below it is the section level; everything deeper is hidden. | menu model |
| **R5** Figure-first stacking | A `columns` grid whose one column holds only a figure puts the figure first when the grid stacks, whatever the source order. | engine |
| **R6** Decorations in Web | Page-positioned `decoration`s are dropped in Web; a decoration inside a full-track block (band, hero) is kept and positioned inside that block; `at=behind-next` stays as the next figure's backdrop. | role table |
| **R7** Full-track containers re-establish the grid | A band (or hero) on the `full` track lays its children out on the same named tracks (subgrid), so a diagram inside a band is wide and a paragraph inside it is body. | engine |
| **R8** Tables go wide by content | A table goes `wide` when it has ≥ 4 columns **or** its average cell length is > 60 characters; otherwise body. Charts and datatables keep the ">5 columns / >2 series" rule. | role table |
| **R9** Band with a heading is a chapter opener | A `band` whose first child is a heading renders as the sub hero *band* look; the `hero variant=band` sub variant is therefore an alias of this and is dropped from the vocabulary. | grammar (fewer variants), role table |
| **R10** Includes are menu groups | A whole-document `::include` contributes a menu group named by its `title` attribute or the included title, even with `heading=false`; its top-level headings are the group's sections. A section/part include contributes nothing of its own. | menu model |

Net effect on the vocabulary: one variant fewer (hero sub: `split`, `plain` only), nothing
added. Net effect on authors: none of the four documents needs an edit to look right on the
web; two callouts in W *could* take `placement=margin` and one table caption in A *could*
become a `caption` attribute — both optional improvements, not fixes.

## 6. What the spike did not test

Galleries, FAQ and metrics (no real document has them yet — the customer-story pilot will);
the lightbox on story chapters (no `::story` embed in these three); phone layout (paper
only). These are covered by the contract fixtures instead.

# Citations

- Atlas hosted instance, documents `139cf64b-5685-48f9-9456-b7db5c633fff`, `19f30aa3-63ec-4348-b856-1ac4064dd679`, `2bfefedf-7ba4-42f8-a70d-517c9dd5aa01` (head revisions, read 2026-10-25 through the Atlas MCP)
- `workspace/templates/solution-design.md`
- RS-20 concept output, §5 role table and §6 print translation
