---
type: "Research Output"
title: "Chart Studio verdict and concept"
description: "Why the current chart editor fails, how Atlas compares with editorial chart platforms, and the concept the owner chose on 2026-12-05: one chart asset kind, a story-first full-screen workbench, on-chart editing and chart walkthroughs."
tags: ["research", "output", "RS-42"]
timestamp: "2026-12-19T12:55:19Z"
status: "review"
---

# Chart Studio verdict and concept

## Verdict

The chart library Atlas already ships is stronger than what Datawrapper offers in analytics,
annotations and accessibility. The Atlas editor hides most of it. The gap is the editor and the
place a chart lives, not the charts.

What is wrong today:

- A chart exists only inside one document, in two different stored forms. It cannot be reused,
  shared, reviewed, commented on or found on its own. Stories can embed a chart but cannot own one;
  whiteboards cannot hold one at all.
- The dedicated editor opens only for one of the two stored forms. The other form gets a generic
  form where the design settings are a text field marked as editable only as text.
- The editor is a small dialog with five tabs. The preview is at most 720 pixels wide, there is no
  undo, nothing on the chart can be clicked or dragged, and the data sits on a separate tab from
  the chart it changes.
- Roughly half of what the library can draw is unreachable: axis scale and exact ticks, most
  analytics (bands, forecast, error bars), small multiples, tooltip and legend choices, missing
  value handling, per-series emphasis.
- A chart has no walkthrough, while diagrams, illustrations and (planned) whiteboards do.

## How the others compare

Seen first-hand in Datawrapper's editor: four steps (upload, check and describe, visualize,
publish). Its strengths are a typed, colour-coded data grid, a clear path, many number and date
formats, phone, tablet and desktop previews, a colour-blind check and per-chart language. Its
weaknesses are two data screens before any chart appears, almost no analytics, no storytelling,
weak tooltips, themes only the vendor can build, no pinned reuse and no review flow.

Flourish adds stories that step through chart states and a data tab with column bindings, but
binds columns by letter. Everviz offers basic and advanced modes and lets an administrator hide
options. Spreadsheet tools let people click the part they want to format. Notion offers a tiny
option set that nobody outgrows gracefully.

Where Atlas can lead on every angle: analytics on the chart, headline and description proposed
from computed facts (Atlas calls no model), walkthroughs, pinned reuse with "update available",
comments anchored to a chart part, review and approval, brand themes owned by the customer,
identical output in print and PDF, a table view for screen readers, and the same capability
through the hosted MCP endpoint.

## Concept

### One chart, two homes

A chart is one asset kind with one format and one editor. It lives either in a folder (shared,
reusable, with its own permissions, history, comments and "used in" list) or under a parent
document, story or whiteboard. "Move to library" and "Make a local copy" change the home. A
placement pins a revision and shows when a newer one exists.

### Start from the story

A new chart starts with the question "what should the reader understand", not with a file
upload. Nine intents lead to illustrated chart forms, each with one line on the story it tells
and one example headline: something changed over time, one thing stands out, how a whole
divides, how values spread, two things move together, how things flow, where it happens, one
number that matters, a table that still scans. Pasting data first and starting from a house
template remain as second doors. When data is present, forms that do not fit are dimmed with the
reason, and one form is suggested with its reason.

### The workbench

One full screen. The chart takes the centre and as much room as the window gives. Around it:

- **Top:** name, undo and redo, history, comments, checks, export, done.
- **Left:** the walkthrough steps. Hidden in focus mode.
- **Right:** settings in sections (chart type, axes, series and colour, analytics, notes and
  highlights, text and source, accessibility and language). A search box finds any setting by
  name. A Basic and All switch keeps the default list short. Only options that apply to the
  chosen form are shown.
- **Bottom:** the data in a drawer: typed grid, paste, file upload, column roles, computed
  column, swap rows and columns. Editing a cell redraws the chart at once.

### The chart is the editor

Clicking a part of the chart is the main way to edit. It selects the part, opens a small toolbar
beside it and the matching settings on the right.

- **A series:** rename, recolour, fade, highlight, or "make this the story" (it keeps its
  colour, everything else turns grey).
- **An axis:** range, fit to data, grid, format.
- **Headline and description:** typed in place. Series names in the description take their
  series colour, so many charts need no legend.
- **Notes, ranges and markers:** added with a tool or a double-click; text dragged freely; the
  pointing end dragged to another value; range edges dragged to resize.
- **The period shown:** dragged on a bar under the chart.
- **Preview:** phone, tablet and desktop widths, light and dark, a colour-blind check. On phones
  a note that would cover the data becomes a numbered key below the chart.

### Walkthrough

A step is a saved state of the chart: which series are visible or in focus, the period shown,
which notes and ranges appear, which analytics are on, plus a title and narration. The author
arranges the chart the way the reader should see it and saves it as a step. Steps animate from
one to the next and play in the chart's own reader, as a scene in a story, and as click-through
in a document. Scroll-driven play and steps suggested from the data come later.

### Cards and pages

A card that shows key figures with a chart below is a chart form and is made in the workbench.
A whole page or article is not: it is a document with charts embedded in it.

### Combined charts

A combined chart is one frame with parts in rows. The example the owner gave: a headline, a
subheader, three key figures in a row and a larger line chart below.

**The frame.** Headline, subheader, note, source, byline, data download and logo belong to the
frame, once, never to a part. Every text is switched on or off in two equal places: on the chart
itself (an empty text shows a faint "Add a subheader" only while editing; pointing at a filled
one shows an eye to hide it) and in one switch list in the settings. A placement can hide the
headline and subheader for that place only, for a document that already has its own heading.

**Parts.** Key figure, line chart, bar chart, small chart and short text in the first release;
every chart form of the workbench can become a part later. A part may carry a small part title,
off by default. When charts are combined:

- one headline and one footer serve the whole;
- a series keeps the same colour in every part, and one colour key serves all (the key figures
  carry it when present, otherwise one key line under the subheader);
- parts are linked: pointing at a year in a chart moves every figure and bar to that year,
  clicking a figure or a key entry highlights that series everywhere;
- figures are computed from the data (latest value, change, peak, total), never typed, so they
  cannot disagree with the chart beside them;
- a walkthrough step can put one part in focus and dim the others.

**The grid: rows with snapping.** No free positioning. The author starts from an illustrated
arrangement (figures over a chart, chart beside figures, two charts side by side, small charts in
a row) and changes it on the chart: a plus at the end of a row or between rows adds a part; a
part is dragged by its handle and a line shows where it will land; the divider between two parts
is dragged and snaps to quarters, thirds and halves, with the split shown while dragging; the
lower edge of a row is dragged between short, medium and tall. Limits: six parts, three rows,
four parts in a row. Beyond that the work is a document.

**Narrow places: automatic, with overrides.** The chart reacts to the width it is given, not to
the screen, so a half-width column in a document behaves like a phone. Each part has a smallest
readable width. When a row no longer fits: key figures become a compact strip, four or more
become two columns, charts take the full width and their own height, and notes drawn on a chart
become a numbered key under it. There are three arrangements (wide, medium, narrow). On medium
and narrow the author may move a row up or down, hide a part, or force a row side by side or
stacked. The settings name what the automatic rule chose; a changed size carries a visible mark
and one "Back to automatic" action. The wide arrangement is never changed from a narrow view.

The third mockup round shows all of this as a clickable page.

### The complexity yardstick

The owner named twelve patterns from the component library's gallery as examples of the
complexity an author must be able to build, "beside the normal charts", and added two rules:
Atlas tells stories and is not a business-intelligence or dashboard tool, and the twelve are
examples of complexity, not a list of templates. Read from the library's source, they sort into
four kinds:

| Pattern | What it is made of | Covered by |
| --- | --- | --- |
| Annotated trend | line, notes, trend line | workbench and on-chart editing |
| Variance bridge | waterfall, largest step called out | workbench, emphasis, computed text |
| Waterfall with subtotals | waterfall grouped by a column, closing total | workbench |
| Gap to benchmark | two-point rows, reference line, worst rows emphasised | reference marks, emphasis |
| Area against a threshold | line with two-colour fill above and below a value, notes | reference marks |
| Cohort retention | heat grid, one row and cell emphasised | emphasis, computed text |
| Small multiples | line split into panels, outlier panel emphasised | panels, emphasis |
| Column panels with ranges | bars split into panels, shaded ranges, statistic in panel title | panels, reference marks, computed text |
| Chart multiples | the panel mechanism itself | panels |
| Scorecard | table rows with target bar, small line and status | table form |
| KPI tree | hierarchy of metric cards, operators on connectors, computed parents | driver tree form |
| Filled map | regions coloured by value, symbols, labels, inset | map form |

The finding that shapes the product: eight of the twelve are not chart types. They are an
ordinary chart plus one or more of four **devices** that must work on every form: panels,
reference marks, emphasis of a single mark, and text computed from the data. With the devices,
authors compose patterns nobody listed. Three patterns need a new form each (table, driver tree,
map). None needs a diagram.

**Chart or diagram.** Product call: all twelve are chart assets. The rule is where the content
comes from. If the picture is drawn from data (values, a hierarchy with numbers, regions with
values), it is a chart, with data grid, checks and walkthrough. If the author draws the structure
by hand (systems, steps, relations), it is a diagram. A driver tree computes its parents from
its children, so it is a chart. Charts can be placed on a whiteboard, in a document and in a
story, which covers "a diagram using charts" without a second chart editor.

**Story, not dashboard.** Every form has a headline that states the finding, one thing in
emphasis, and an authored reading order. Interactions that exist in the library's patterns as
exploration (zoom, minimap, expand and collapse, hover across panels) are offered to the reader
second; the authored walkthrough comes first. Left out on purpose: live data connections,
reader filters, drill-down, refresh schedules and free dashboard grids.

### Grouping of forms

Three ways in, one catalogue. The author can start from the story, from the data, or by name.

**By story (the front door).** Ten questions a reader might ask, each with illustrated forms:

1. **How did it change?** Line, area, stacked area, stream, columns over time, slope, ranking
   over time, calendar, price candles.
2. **Which is bigger?** Bars, ranked bars, grouped and stacked bars, dot plot, radar, parallel
   lines.
3. **How far from the goal?** Two-point rows, arrow plot, target bar, bars against a reference
   line, area against a threshold, before and after.
4. **What makes up the whole?** Stacked bar, pie, donut with total, treemap, unit chart.
5. **What drove the change?** Waterfall, bridge with subtotals, driver tree.
6. **How is it spread?** Histogram, box, strip, scatter, bubble, density.
7. **Where is the pattern?** Heat grid, cohort grid, calendar grid.
8. **How does it flow or connect?** Funnel, flow between stages, tree, network.
9. **Where does it happen?** Filled map, map with sized symbols.
10. **What is the number?** Key figure, figure with trend, gauge, table with small charts.

A form may sit under two questions. Combined arrangements are offered beside the questions, not
as an eleventh group.

**By data.** After pasting or uploading, the forms that fit the columns are listed first with
the reason ("one date column and three number columns: a line fits"), unfit forms are dimmed
with the reason.

**By name.** Search finds a form by its common names ("bridge", "cascade", "waterfall").

**Devices are not in the catalogue.** Panels, reference marks, emphasis, notes and computed text
are offered on the chart and in the settings of every form they apply to, and as ready
variations under a form ("line, split into panels"), so an author finds them from either side.

## Owner decisions, 2026-12-05

1. **Editor shape:** one full-screen workbench, not a wizard.
2. **Existing charts:** converted once into the new chart asset kept under their document. One
   format and one editor remain. The conversion is proven on real documents before it runs.
3. **Data in the first release:** paste and file upload (CSV and Excel), stored and versioned
   with the chart. Shared datasets and live links later.
4. **Library gaps:** Atlas builds on the library as released, with its own editing layer; the
   needed library changes go to its owners as a hand-off note. Atlas does not edit that
   repository.
5. **Output:** placements in documents, stories and whiteboards; downloads as PNG, SVG, PDF and
   CSV; and a chart published as its own self-contained interactive page with a playable
   walkthrough. No embedding on external sites.
6. **Walkthrough:** full state steps in the first release.
7. **Layout:** the general arrangement works; it needs much more refinement, illustrated chart
   types, more intuitive on-chart interaction and a larger chart surface.
8. **Editing:** clicking the chart comes first; the settings panel follows.
9. **Depth:** Basic and All, plus search.
10. **Front door:** story first.
11. **Composed work:** a card with key figures and a chart below belongs in the chart editor; a
    page or article belongs in a document.

12. **Combined-chart grid:** rows with snapping, not free placement and not fixed arrangements
    only.
13. **Narrow places:** automatic rearrangement, with per-size overrides.
14. **Ownership:** the owner approved the direction and delegated the remaining product details
    of this area to the product lead of the track ("i approve but you research and own it").
    Detail calls are from now on recorded under "Product calls" below instead of being asked.

15. **Maps:** the first release covers the countries of the world and the first-level regions
    (states, provinces) inside every country.

### Product calls (made under decision 14)

- A combined chart is a chart asset like any other: same two homes, history, checks, walkthrough
  and outputs. It is not a new asset kind.
- Frame texts exist once per chart; parts get at most a small title. No per-part source lines.
- Part kinds in the first release: key figure, line, bar, small chart, short text. Limits: six
  parts, three rows, four in a row.
- Responsiveness follows the container width with three arrangements; overrides are limited to
  row order, hiding a part and side-by-side or stacked. No separate phone design.
- Colour and highlight are shared across parts; this cannot be switched off in the first release.

- All twelve yardstick patterns are chart assets; none is a diagram. Three new forms (table,
  driver tree, map) and four devices (panels, reference marks, emphasis, computed text) are added
  as work items.
- Ten story questions replace the earlier nine intents as the front door; data-first and search
  are equal entries.
- Computed text and headline suggestions are rule-based. Atlas calls no model.
- Atlas renders forms through the library's components directly where the declarative chart
  description cannot express a pattern, and hands the gaps to the library's owners.
- Exploration features are secondary to the walkthrough; no filters, drill-down or live data.
- The start screen is a list of the ten questions with the forms of the chosen question beside
  it; the data entry ranks fitting forms and states the reason for each; search matches every
  common name of a form. Arrangements of several parts sit below all three entries.
- Forms that are not buildable yet are shown and labelled (new form, later), not hidden.
- The four devices are switches with few options beside the chart, and each has a direct gesture
  on the chart: drag the reference line, click a mark or panel to emphasise it.
- Emphasis can follow a rule (for example the mark furthest below the reference) so it stays
  right when data or target change; a hand-picked mark is the alternative.
- A headline with typed numbers that no longer match the chart is flagged to the author; this
  becomes a chart check.

Scope round (charts track, 2026-12-06 and 2026-12-07).

- A chart owned by a document, story or whiteboard keeps the one chart kind, with a parent link,
  and is built as its own item (DG-574), after the chart kind. Reusing document Blocks was
  rejected: it would split one chart format across two stores and cover only Markdown documents.
- A chart on a whiteboard is the board's generic placement with a chart target; the whiteboard
  track builds it (DG-537). There is no chart-specific board item.
- A story's PDF prints only the caption of what is placed on a slide; drawing it is its own item
  (DG-575) for every kind, not a chart feature.
- A chart on a board is drawn as its printed sheet, without hover or controls, laid out at 960 px
  and scaled to fit its place; it has no card or outline of its own. The suggested size of a new
  placement is 720 by 480. While the fit scale times the zoom is 0.75 or more the chart is read as
  it is. Below that the drawing stays and its title stands outside it at a constant size. Below
  about 120 px of width on the screen only the kind's icon and the title remain. These sizes are a
  proposal to the whiteboard track (DG-537), not yet tried on a board.

Atlas-fit round (owner, 2026-12-05, on the fourth mockup: "looks funny, concept it so its fits to
atlas"). These calls replace the start screen layout and the device switches above where they
differ; the ten questions, the three ways in and the four devices themselves stand.

- Charts use Atlas's existing frame and controls, with no look of their own: the shared asset
  bar, the right inspector, the Create dialog, neutral gray surfaces, one accent-filled control
  per screen, three button kinds, one border per thing (the design guide and the controls rule).
- A chart is created in the existing Create dialog. Chart is a fourth choice beside Diagram,
  Document and Story. The step shows the ten questions as a list, the forms of the chosen
  question as the dialog's illustrated choice cards, and one search field for a form's name, all
  in one surface instead of three tabs. Pasted data marks fitting cards "Fits your data" and the
  preview states why. A form that cannot be built yet carries the dialog's "Coming next" badge.
- The editor is an asset view like the others, not a separate full-screen studio. Its bar shows
  place, draft state and saved state at left, the views Chart, Data and Source in the centre,
  and undo, redo, Done and More at right. Done is the only accent-filled control.
- The chart sits on a white sheet on the gray ground, at the width it will be read at; three
  preview widths (full width, text column, phone) are bare icons above the sheet.
- Settings follow the selection, as in the story editor. Nothing selected: the inspector is
  titled with the chart and its form, and holds Change form, Panels, the list of things on the
  chart with an add control, and switches for headline, subheader and source line. Clicking a
  thing on the chart (reference line, panel, headline) retitles the inspector with that thing
  and shows only its settings, with remove as a bare icon in the inspector header.
- Devices are therefore things on the chart, not a row of switch cards: they are added from the
  "On the chart" list and edited by selecting them. The direct gestures stay (drag the reference
  line; click a panel for emphasis).
- Numbers in the headline and subheader that come from the data are marked in place; selecting
  the text lists the values used; typing "/" inserts a value, like the slash menu of the
  document editor.
- The walkthrough is a numbered step line under the sheet, in the vocabulary of the story route
  line; a step is a saved state of the chart.
- Data is a view of the chart (the Data switch in the bar), not a drawer under it. Source shows
  the chart as text, the same text an external AI client reads and writes.
- Chart colours on the sheet: one mark in the first chart colour, the rest in flow gray, the
  reference line in ink. No red for "below target"; the word and the position carry it.
- Rarely used library options sit behind More in the inspector section they belong to, and the
  inspector's search finds any option by name. This replaces the Basic and All switch.
- A combined chart needs no separate editor and no mode. Every chart has a Parts list in the
  inspector; a plain chart has one part. Key figures and a short text are added from that list
  and sit on the same sheet, under the one headline and above the one source line. The Create
  step offers three starting arrangements (chart only, key figures above, key figures and a
  note); parts can be added or removed at any time.
- A part is selected like anything else on the sheet. Its inspector holds what it shows, its
  width on a wide page (named fractions, not pixels or a free grid), whether it shows on a
  phone, and move earlier, move later and remove as bare icons.
- Narrow widths need no second design: in a text column the chart and text take the full width
  and figures keep theirs; on a phone figures sit two in a row and everything else stacks.
- A key figure is a value from the chart's data with a label written from the data. It follows
  the chart (a moved reference line changes the count) and takes the emphasis colour when it is
  about the emphasised mark.
- The add controls open a short menu with one line of explanation per entry (Parts: key figure,
  short text, second chart; On the chart: reference line, shaded range, note at a point).

Conversion round (owner, 2026-12-17, on the before-and-after pictures of the old charts).

- A chart with two value axes becomes two drawings, one above the other, each with its own scale.
  No form with two axes in one drawing is added.
- A converted line chart keeps a value axis that starts at 0 where it had one. Starting at 0 is a
  setting of every line chart; a new line chart keeps an axis that fits its values.
- Accepted as they are: straight lines in one colour with the name at the end, smaller pies, rings
  and radars, larger calendars, full numbers (1,500) for short ones (1.5K), and the chart types
  that drew nothing before and draw now.
- Product calls with it: the measures of a former two-axis chart are columns with the last one as
  a line, and all lines from 31 periods on or on uneven dates; at most six measures.
- Lead decision, not the owner's: more than two measures also get one drawing each. The owner was
  asked about two.
- A converted line chart with a single line takes the dark blue of new charts; no special case for
  the old lime.
- Product call: the old scale becomes the form `scale` of the chart asset, one bar cut into named
  segments. It answers "How far from the goal?".
- Product calls: a waterfall can lie and show its increases or its decreases first. A missing
  value of a line or an area stays a gap, is bridged, or counts as 0 and is then drawn at 0.

Devices round (product calls, 2026-12-17, DG-563).

- A text is about one series: the emphasised one, else the first. "Latest", "change" and "gap to
  the line" read that one, so moving the emphasis moves the sentence with it.
- "Rose by 7 pp" and "6 pp below Target" are values too, whole phrases in the chart's language with
  their unit. An author who types "rose" has a false headline as soon as the number falls; one who
  inserts the phrase does not.
- The largest contributor is a share of the sum only where a sum means something: not for rates
  outside a form that shows a whole, and without a share where amounts are negative.
- The menu that inserts a value lists only what has a value now, under four headings.
- Emphasis of single marks: a pick names a whole series, every value at one x, or one value; up to
  20 together. The largest, the smallest and the latest value are rules that follow the data. A
  value set apart keeps its colour and every other mark turns grey; a line gets a dot there and no
  new label. A drawing that cannot tell its marks apart (areas, streams, heat grids, waterfalls,
  funnels) says so in a check instead of drawing something wrong.
- A first click on a mark selects its series, a second one the value; the toolbar makes it the
  story, so a click keeps meaning "select" everywhere on the chart.
- Two colours against a threshold are two more values of a reference line's shade ("good above",
  "good below"), not a new control. The line chart fills between the line and the value, the good
  side in the story colour and the other in red; it follows the one line, else the emphasised one,
  and fills nothing when that is unclear.
- A target per row is a column of the data, one tick per row at its x; the mark only names the
  column. Dragging a tick writes the cell. It follows the one series, else the emphasised one, like
  the two-colour fill, and is added from the inspector, since it needs a column chosen.
- Headline suggestions are written by rule, never by a model, as text with placeholders, at most
  four, in the order a reader asks: what stands out, the change, the gap at the end, how many are
  below, the highest, the largest share. Only forms whose values are amounts of series get them.
  They head the headline's value menu, so no control is added, and MCP `read` answers the same.

Table round (product calls, 2026-12-18, DG-564).

- A table is a chart's own `table`, not a new asset: the form `table-with-small-charts` draws it as
  the whole chart, and a chart part of that form draws it beside other parts, from the same data
  and with the same emphasis and steps.
- Seven column kinds: text, number, change (an arrow toned by which way is good), bar (one scale for
  every row), small line (2 to 24 number columns, with an optional grey comparison line), target
  bar and status (met, near or missed, in words and a tone). At most 12 columns. Changing a
  column's kind keeps what it shows, its label and its phone setting, takes the new kind's width
  and drops the fields the new kind has no use for; a small line made from another kind runs
  through every number column.
- A small line takes at most 24 values, two years of months, about three pixels apart in a narrow
  column. A larger limit could not be reached: the data holds at most 50 columns.
- Widths are three words, 72, 120 and 200 pixels, beside a 96-pixel name column. A phone either
  leaves out the columns marked to hide there (the default) or draws each row as a card. A check
  warns when what a phone shows is wider than 360 pixels.
- The sort is fixed by the author on one number column; there is no reader sorting. The row that
  carries the story is chosen from a list of the row names and is the emphasis; only a `y` column
  can be set apart as a column.
- A chart switched to the table form keeps its data and its encoding: with a series column it has
  one number column per series and takes only the phone setting.
- Removing a data column takes it out of the table columns that show it; a small line loses only
  that point.
- The format's JSON Schema describes a table column in one shape whose kinds are listed in words,
  so the schema the MCP guide hands out stays within its 20 KB answer.

Map round (product calls, 2026-12-18, DG-566).

- Borders follow the owner's decision of 2026-12-18: Natural Earth's de facto lines only, with a
  source line "Borders: Natural Earth (de facto lines)" on every map, disputed areas kept as
  regions of their own under Natural Earth's codes, and the viewpoint recorded in every border
  file. No ISO set and no per-chart choice in the first release.
- The map ships in two landings. The first adds the format, the checks, the editor settings and
  the drawing, but no border files; until the second, the Create dialog and MCP `contract` list
  the filled map as later, MCP offers no starter, and `setMap` says it draws once border layers
  ship. MCP never offers more than the screen.
- A map's settings are flat fields of one `map` key: layer, scale (steps with a count or bounds,
  or smooth), circles from a number column, region names, a locator map and the frame (regions
  with data or all regions). The border edition is always written, so a later edition never
  redraws an old chart silently.
- A map takes notes only, placed at a point inside the region its `at.x` names; emphasis stripes
  the chosen regions and zooms the frame to them. A filled map counts as a form whose values are
  drawn, so the colour and emphasis checks apply to it.
- Rows that name no region are a chart check that suggests the nearest region name. Its Rename
  button writes only the suggestions whose row still holds the name the check saw, and undo takes
  the renaming back in one step.
- The source line for borders arrives with the border files, not before.

Checks round (product calls, 2026-12-19, DG-561).

- Product call (chart track): publishing refuses a chart with a blocking check, in every folder,
  through the hosted app and MCP alike. There is no folder setting. The rule holds only at
  publication: a draft still saves, Export and preview still draw it, and a version published
  before stays as it is.
- Product call (chart track): `bars-from-zero` (a waterfall zoomed to its changes) is a warning,
  not blocking. The zoom is an option the editor offers and the library draws honestly; an offered
  option must not make a chart unpublishable.
- Product call (chart track): MCP checks colours against the shipped theme's light chart palette,
  the colours the editor reads; the server's publish refusal reads no palette, so colour checks
  never decide a publication.

Emphasis round (product calls, 2026-12-19, DG-563).

- Product call (chart track): a heat grid sets one cell apart and a waterfall one step; every other
  cell or step turns grey, as on lines and bars. Areas, streams, funnels and the other drawings
  still colour whole series only, and the check `emphasis-whole-series` keeps saying so for them.
- Product call (chart track): the heat grid needed no new drawing. It already greys every cell but
  the selected ones; the earlier verdict that it could not came from a test page that never told
  the grid it was on screen, so the grid drew nothing.
- Product call (chart track): the waterfall gets the selection states every other form already
  gets, by a two-line patch to the chart library (`docs/brand-ui-updates.md`), until a library
  release does it itself. Added to the library requests below.
- Product call (chart track): a walkthrough step sets its own marks with the same click and the
  same "Make this the story" button, while that step is shown. The chart's own picks stay and
  come back on the whole chart. No new control.
- Product call (chart track): a second click on a heat grid's cell selects that value, as on a
  line. A drawing with no plot area of its own is read as a whole, so the selection's toolbar
  stands where the click was.
- Product call (chart track): no MCP or API version change. The tool shapes are unchanged; only
  the check's answer for these two forms changes, and MCP already returns the checks.

Driver tree round (product calls, 2026-12-19, DG-565).

- Product call (chart track): a tree is written in the grid one row per item, wide: the item's
  name, its parent, its operator and one number column per period. A long table (one row per item
  and period) was the other option; wide won because the grid then reads as the tree, the parent
  and the operator are written once, and switching the chart to a table keeps every row.
- Product call (chart track): `encoding.x` is the item column (names unique), `encoding.y` the
  period columns in order; the first is the start and the last the latest, as `{change.*}` reads
  them everywhere else.
- Product call (chart track): a new field `tree` names the parent column (required), the operator
  column and the unit column (both optional, one unit per item) and the direction, `down` or
  `right`.
- Product call (chart track): operators are `+`, `−`, `×` and `÷`; the typed `-`, `*`, `x` and `/`
  are accepted and kept as typed. An empty operator takes its siblings' kind: `+` among items
  that add, `×` among items that multiply. So the first item of a sum or a product needs no
  operator, and `÷` on the second of two children reads first ÷ second.
- Product call (chart track): changing a chart to the driver tree reads the tree from its data:
  the parent column is the first text column whose filled cells all name an item and that leaves
  at least one item empty; the operator column the first other text column holding only
  operators. Without such a column the change is refused and says what to add. Changing away
  from the driver tree lets the tree go; its columns stay in the data.
- Product call (chart track): one parent's children either all add or all multiply. A mix is
  refused with the parent named; the author adds an intermediate item instead. Precedence rules
  inside one parent would be a formula language, which a tree is meant to avoid.
- Product call (chart track): exactly one top item. A parent that names no item, a loop, a second
  top item and an unknown operator are refused, each naming the row.
- Product call (chart track): a parent whose cells are empty is computed from its children. A
  parent with its own values keeps them and is checked: off by more than 0.5 % of the larger of
  the two is the blocking check `tree-adds-up`, naming the item and the period. The card shows the
  authored value, so an author can see what they wrote.
- Product call (chart track): an empty value of a child leaves the computed parent empty for that
  period; Atlas never guesses a zero.
- Product call (chart track): the drawing is the library's tree with Atlas's own cards (name,
  latest value, a small line over the periods, the change) and the operator written on each
  connector. `down` draws top to bottom, `right` left to right; the default is `down`.
- Product call (chart track): the largest driver (the second part of the item) is the leaf whose
  own change, with every other leaf at its first value, moves the top item most. It is
  computed one leaf at a time, so it stays explainable in a sentence.
- Product call (chart track): the whole open tree fits the sheet's width. The cards narrow from
  176 px to 112 px at least so it does; below 136 px a card leaves its small line out and keeps
  the name, the value and the change. A tree that does not fit even then scrolls in its box. The
  tree is drawn once its box is measured, so it never jumps from the full card width to the
  fitted one; nothing draws a tree on the server, so no export waits on that measurement.
- Product call (chart track): a value never wraps inside its card; the small line beside it gives
  way first.
- Product call (chart track, part B): the largest driver is an emphasis rule of its own,
  `largest-driver`, offered only on the driver tree. On any other form it is refused
  (`rule-needs-tree`), because no other form has a top item for a change to move. A leaf whose
  first or latest value is empty is passed over; a tree with fewer than two periods, or with
  nothing that moves the top item, has no largest driver; on a tie the first row wins.
- Product call (chart track, part B): changing a chart to the driver tree turns an emphasis by
  rule into `largest-driver`; changing away lets it go (no emphasis), in the chart and in every
  walkthrough step, so a switch never leaves a refused rule behind. An emphasis by pick stays.
- Product call (chart track, part B): the driver-tree starter sets the largest driver apart, so
  the form shows what it is for on first sight.
- Product call (chart track, part B): the set-apart card takes the emphasis colour on its border
  and its value; the small lines of the other cards turn grey, as the context marks of every
  other form do. Nothing else is added to the card.
- Product call (chart track, part B): three placeholders name it in text: `{driver.name}`,
  `{driver.effect}` (the change it alone makes to the top item, signed, in the chart's own
  decimals, as every placeholder is written) and `{driver.top}`. The headline suggestion on a
  driver tree is one sentence naming them.
- Product call (chart track, part B): the description for screen readers names the largest driver
  after the count of items whatever the emphasis, because it is the tree's main finding.
- Product call (chart track, part C): a walkthrough step on a driver tree names the items it
  opens (`open`, a list of item names). Naming an item also opens every item above it; an empty
  list shows the top item alone; a step without the key shows the whole tree. An unknown name is
  refused at that place in the step, and the key is refused on every other form.
- Product call (chart track, part C): an item a step sets apart by pick is brought into sight by
  opening the items above it. The chart's own emphasis (the largest driver) opens nothing, so a
  step that closes branches stays closed.
- Product call (chart track, part C): the reader sees the whole tree before and after the
  walkthrough, and may open and close branches at any time; at a step their choice lasts until
  the step changes. Closing an item forgets what was open below it.
- Product call (chart track, part C): the cards keep the width at which the whole tree fits, so
  nothing moves sideways as branches open.
- Product call (chart track, part C): on a phone the tree is an indented list: per row a bare
  open/close icon button ("Open X", "Close X"), the operator, the name, the latest value and the
  change. The set-apart item's value takes the emphasis colour; a worked-out value is in italics.
  The library's tree already carries an open/close control, so the list adds none of its own
  kind.
- Product call (chart track, part C): in the editor, opening and closing branches with a step
  selected writes that step's `open`; with every branch open again the key is left out. Without
  a selected step nothing is stored. Leaving the driver-tree form clears `open` on every step;
  removing an item drops its name.
- Product call (chart track, part D): the plain tree (`tree`) reads the same rows as a driver
  tree but works nothing out: each card shows its own values, nothing has to add up, and it
  takes no operator (the key is refused on it). Moving a chart from the driver tree to the plain
  tree drops the operator; moving back finds it again from the data.
- Product call (chart track, part D): a flow (`flow`, a sankey) and a network (`network`) read
  one row per link: `encoding.x` where it starts, `encoding.series` where it goes, `encoding.y`
  the amount or weight. Rows of one pair add up. A flow runs one way: a row that leads back to a
  stage already passed, or has no amount above zero, is left out; both leave out a name linked
  to itself and any name past the 60th. The warning check `links-drawn` names each row left out,
  so nothing disappears silently.
- Product call (chart track, part D): the network is laid out by force with a fixed seed, so the
  same data always stands the same way; a node is as large as the weight of its links.
- Product call (chart track, part D): on a phone a flow or a network is a list, one row per link
  ("from → to" or "from – to" with its amount): bands and a cloud of nodes are unreadable at 360
  pixels.
- Product call (chart track, part D): emphasis is not drawn on a flow or a network yet; the
  library's sankey and network take no per-node colour that keeps one accent.
- Product call (chart track, part D): changing a chart's form to a flow or a network picks the
  first two text columns as start and end when `x` and `series` are not both text, so a chart
  moved there from another form draws at once or says which column is missing.

The owner also asked that the design think like someone who makes all sorts of charts and tells
stories with them, and use the full breadth of the library and the public gallery.

## Proposed delivery order

1. [DG-554](/Roadmap/completed/DG-554-chart-asset-kind/item.md): The chart asset kind: format, server, reader, permissions, history, MCP.
2. [DG-555](/Roadmap/completed/DG-555-chart-workbench-core/item.md): The workbench core: story-first start, illustrated forms, large canvas, settings, data
   drawer, undo.
3. [DG-556](/Roadmap/completed/DG-556-chart-on-chart-editing/item.md): On-chart editing: select, toolbar, drag, notes, ranges, markers, period bar.
4. [DG-557](/Roadmap/DG-557-chart-conversion/item.md): One-time conversion of every existing chart, after items 1 and 2.
5. [DG-558](/Roadmap/completed/DG-558-chart-walkthrough/item.md): Chart walkthrough, story scene and document click-through.
6. [DG-559](/Roadmap/completed/DG-559-chart-data-upload/item.md): File upload and the deeper data grid (roles, computed column).
7. [DG-560](/Roadmap/completed/DG-560-chart-page-export/item.md): Chart page and downloads.
8. [DG-561](/Roadmap/completed/DG-561-chart-checks/item.md): Chart checks: phone, colour, screen reader, missing source.
9. [DG-562](/Roadmap/completed/DG-562-chart-figure-cards/item.md): Combined charts: key figures and charts in one frame, rows with snapping,
   text switches, linked parts, automatic narrow arrangement with overrides.
10. [DG-563](/Roadmap/completed/DG-563-chart-devices/item.md): Devices on every form: panels, reference marks, emphasis, computed text. Placed
    directly after on-chart editing in delivery, because eight of the twelve yardstick patterns
    depend on it.
11. [DG-564](/Roadmap/completed/DG-564-chart-table-form/item.md): Table charts with small charts in cells.
12. [DG-565](/Roadmap/completed/DG-565-chart-driver-tree/item.md): Driver trees and hierarchy charts.
13. [DG-566](/Roadmap/completed/DG-566-chart-map-form/item.md): Map charts.

## Library requests (hand-off, no edits from Atlas)

A drag callback and a selection hook for annotations and chart parts; hero series, bar value
labels and hatch in the chart specification; validated custom colours; per-chart language and
custom date patterns; a published field-level schema; a fix for line and area charts keeping the
first value axis when data changes; highlight, brush and zoom as stored state; the waterfall taking the selection states (and
dimming) from the automatic chart, as every other form does (DG-563).

## Not verified

- The twelve yardstick patterns were read from the component repository's source at its commit
  of 2026-10-01, not from the live gallery pages, which may be newer.
- The library ships real boundaries for world countries only; its United States set is a
  schematic grid. Decision 15 needs first-level regions for every country: the source, its
  licence, its size and how disputed borders are shown are not yet researched. Product call for
  the shape: one open global source, stored with Atlas, loaded per country on demand and never
  fetched from a third party at reading time.
- The fourth mockup round builds one yardstick-level example (line panels with a target line,
  rule-based emphasis and computed headline) and the grouped start screen. It was exercised by
  scripted events and screenshots in one browser. The other eleven patterns, the three new
  forms and touch or keyboard use were not built or tried.

- The fifth mockup round (Atlas-fit) redraws Atlas's frame by hand from the design guide, the
  controls rule, the design target and the source of the asset bar and Create dialog. The
  owner's running Atlas was not reachable, so it was not compared side by side with the live
  product. Checked by script and screenshot in one browser: the Create step, search, the three
  inspector states, dragging the reference line (headline follows), the three steps, the three
  views and the phone width. A sixth round added parts to the same page (three key figures, a
  short text, the two add menus, width, phone visibility, order, removal), checked the same
  way. Not built: a second chart as a part, shaded range and note, dragging a part to move it,
  the slash insert, More and search in the inspector, dark theme, keyboard and touch use. The earlier mockups (rounds 1 to 4) keep their
  old look and are superseded in look, not in content.

- Flourish's help centre refused automated reading; its description rests on public pages.
- Datawrapper's publish step needs an account and was not seen. Option lists were seen for the
  area chart; other chart types were not opened one by one.
- The list of code places a new asset kind touches is taken from the whiteboard asset kind item,
  not re-derived.
- The mockup draws only lines, area and columns live; other forms are thumbnails.
- The combined-chart mockup was exercised by scripted pointer events and screenshots in one
  browser; touch dragging and keyboard operation of the grid were not tried.
- Whether the chart library can share hover and highlight across several charts without Atlas
  code was not checked; the item assumes an Atlas layer.

# Citations

- [Current chart editor dialog](../../../../src/document-editor/views/chart-editor-dialog.tsx),
  [chart design head](../../../../src/document-editor/blocks/chart-head.ts) and
  [chart catalog](../../../../src/document-editor/blocks/chart-catalog.ts).
- [Server chart head keys](../../../../server/managed/chart-head.mjs),
  [block kinds](../../../../server/managed/block-kinds.mjs) and the
  [block form model](../../../../src/managed/block-form-model.ts), which marks chart design as
  text-only.
- [Asset kind registry](../../../../server/managed/asset-kinds.mjs).
- [Scene adapter contract](../../../../src/story-player/adapter.ts) and the
  [story envelope](../../../../docs/story-envelope.md).
- [Whiteboard asset kind](/Roadmap/completed/DG-533-whiteboard-asset-kind/item.md) and
  [Whiteboard walkthrough and Story scene](/Roadmap/completed/DG-539-whiteboard-walkthrough-story/item.md),
  the models for a new kind and a new scene type.
- [Atlas product policies](../../../../PRODUCT.md) and the
  [hosted MCP reference](../../../../docs/managed-mcp.md).
- Datawrapper's editor, the public visualizations gallery, the chart library's Storybook and its
  source at version 6.0.0 were reviewed on 2026-12-05. The named sources and URLs, the two
  clickable mockups and the library hand-off note are kept in ignored local research evidence.
