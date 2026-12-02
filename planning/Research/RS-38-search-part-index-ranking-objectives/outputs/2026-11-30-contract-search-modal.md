---
type: "Research Output"
title: "Contract 4: the search modal"
description: "The binding rules for the one search surface of the app: its frame and sizes, the four rows, kind tabs, the result list and its sections, the row, the preview with its figure and outline, filters, the insert-reference mode, every state, the keys, accessibility, and what must not be added."
tags: ["research", "output", "RS-38"]
timestamp: "2026-11-30T12:45:00Z"
status: "review"
---

# Contract 4: the search modal

Binding for the modal item (WP5) and the insert mode (WP6). Visual target:
[the prototype](./search-modal-prototype.md), first version; where the two differ, this contract
holds. It needs the answer of [contract 3](./2026-11-30-contract-search-api-and-mcp.md).

Built from `@elabs-ai/components-ui` primitives the palette already uses (`Dialog`, `Command`,
`Kbd`, `Button`) plus `Tabs` and `DropdownMenu`; every colour, radius and shadow from the theme
tokens (`DESIGN.md`), light and dark.

## 1. One surface

The modal replaces the result list of the command palette (`src/shell/command-palette.tsx`) and
is what the sidebar field, the Home field and Cmd/Ctrl+K open. The reference picker's search
step opens the same component in insert mode. There is no second search UI.

## 2. Frame

- 1040 px wide (at most the viewport minus 48 px), 664 px high (at most the viewport minus
  120 px), top edge at 9 percent of the viewport height, at least 48 px. Floating radius 8 px,
  the Dialog shadow, the flat 60 percent scrim, no blur.
- Four rows: the question (56 px), kinds and filters (40 px), results beside the preview, the
  keys (36 px).
- Results take the rest; the preview is 412 px. Below 900 px of viewport the preview is not
  drawn; below 640 px the filters' words and the key hints are not drawn.
- The question row sits on a dashed rule with the hairline stripes at its end, as dialog headers
  do.

## 3. The question row

A search icon, the field (16 px text, no border), the tag chip, the scope chip ("In Everywhere")
and close.

The tag chip (owner request 2026-11-30) sits beside the scope chip: a tag icon and "Tags", or the
first chosen tag and "+N" in the green text colour. It opens a menu of 264 px: a "Find a tag"
field, then the tags of `tagCounts` (contract 3), the chosen ones first, each with its count and a
check when chosen. Choosing keeps the menu open; several tags narrow together (a result carries
every chosen tag); "Clear" removes them all. Enter in the field toggles the first listed tag. The
list scrolls past eight rows. Tags are user text: shown as written, never interpreted.
Placeholder: "Search titles and content, or type > for actions". In insert mode a context chip
before the field names the target ("Insert into <title>").

Typing `>` lists actions only. `kind:`, `in:` and `tag:` terms move into the tabs, the scope chip
and the tag filter as they are typed and leave the field.

## 4. Kinds and filters

- Tabs: "All" and one tab per kind that has hits, each with its count, in the order Documents,
  Diagrams, Stories, Components, Products, Images, Catalog, Comments. A kind without hits has no
  tab. The active tab has the 2 px green underline. With `capped` a count reads "1,000+".
- Filters at the row's end: the time range as a chip that opens the timeline (below); "Titles
  only" and "Newest first" as icon toggles with tooltips.
- An active filter shows its value in the green text colour. No separate "filters applied" bar.

The timeline (owner request 2026-11-30) is a popover of 384 px under the chip:

- a switch "Updated" and "Created": which date the chart counts, the range keeps, the rows show
  and "Newest first" orders by. The chip reads "Updated any time", "Created 1 Feb – 31 Jul 2026",
  "Updated in 30 days";
- a bar chart of the matches over time: one bar per bucket of `timeline` (contract 3), from the
  oldest match to today, years on the axis. Bars inside the range take the first chart colour,
  bars outside it the hairline grey; hovering a bar names its month and count;
- a range to drag: two handles (sliders, arrow keys move one bucket) and a band between them;
  dragging across the bars sets a new range, a click keeps one bucket. The list follows while
  dragging, because the range filters the answer already loaded for its first page and the
  request for the narrowed search follows on release;
- one line under the chart: "3 of 17 results" and the range, or the total and a hint when no
  range is set; "Reset" clears the range;
- quick ranges: Any time, 7 days, 30 days, 90 days, This year.

The chart counts what the search found in the open tab with every other filter applied and
before the range, so the bars do not move when the range does. It is the charts package's bar
chart on a time axis with its brush (`BarChart`, `ChartBrush` or the `ChartNavigator` window of
`@elabs-ai/components-charts`; the item's first step is to pick the one that fits with the
component CLI), never a hand-drawn chart.

## 5. Results

One list, in this order, each section with an eyebrow label and its count:

1. "Titles and headings" (tiers 0 to 2)
2. "In the text" (tier 3)
3. "Closest matches" (stage `any`), "Fragments" (stage `infix`)
4. "Catalog" (catalog entries, only in "All")
5. "Comments"

Empty query: "Recent" (five assets), "Actions" (four). No request is sent.

A row:

- Line 1: the kind icon, the title (medium weight, the matched words marked), a state word
  ("Draft" in the caution colour, "Your copy" muted; nothing for a published asset), and at the
  end the folder path, the date (of the chosen date field) in the muted and faint inks, and the
  owner's avatar (owner request 2026-11-30): the shared `PersonAvatar` at 18 px with "Owner:
  <name>" as its tooltip. A comment row keeps its author's avatar in the icon position.
- Line 2, only for tiers 2 to 5: the part (its type icon and label, marked) and after a hairline
  the snippet on one line; "+N" when more parts match.
- Line 3, only for stage `any`: "Missing:" and the lacking words struck through.
- 36 px for one line, 54 px for two. The selected row has the hover wash and the 2 px green bar;
  nothing else changes on selection.
- 2026-12-01: two-line evidence row is 58 px (build spec), measured light and dark (DG-482).

Marks use the search-hit yellow at reduced strength with the ink unchanged; neighbouring marked
words join into one mark. A title mark is also semibold, so the hit does not rest on colour.

A notice line above the list, one at a time, in the tray tone:

| When | Text |
| --- | --- |
| stage `corrected` | "Showing results for **sovereign**." and the link "Search for “soverign” instead" (sends `literal`) |
| stage `any` | "No asset holds every word. Showing the closest, most words first." |
| `capped` | "Showing the best of the 1,000 most recent matches. Narrow with a filter." |
| `partial` | "The search took too long and stopped early." and the link "Try again" |

## 6. Preview

For the selected row, top to bottom:

- the folder path; the title (20 px semibold, not marked); one meta line: kind word, state
  ("Published · v4" with the green dot, or "Draft"), "Updated <date>", the owner with avatar;
- the asset's tags (owner request 2026-11-30), when it has any: one wrapping line of tag badges
  (20 px, the badge radius) in the order the asset holds them. A badge is a toggle: choosing it
  adds the tag to the filter, a chosen one has the green outline and removes it. The existing
  `item-tags` badge is the component; editing tags stays where it is today, not in the modal;
- the figure, by kind: a document shows the part as a sheet (its number, heading, text with
  marks); a diagram or component shows the drawing with the matched element outlined in green
  or the matched flow drawn in green; a story shows the slide; a comment shows the thread; a
  catalog entry shows its icon and reference. For tiers 0 and 1 the figure is the first part.
  Figures are the existing renderers (`render-figure`, the story preview) at the pane's width,
  never a second implementation;
- "Contents": the asset's parts as one outline (at most 8, then "N more"), the current one with
  the green bar, each part that holds a match with a dot. Choosing a part moves the figure and
  is where Enter then opens;
- the action row (owner request 2026-11-30, section 6a): the primary button "Open", the outline
  button "Open tab", then icon buttons with tooltips: Edit, Copy link to this match, Copy
  reference, Show in folder. "Used in N" is the last entry of the meta line when the asset is
  referenced. In insert mode the row is the primary button "Insert", one icon button "Open tab"
  and "Used in N places" at the end.

The preview reads only what the answer and the document's existing part and figure routes give;
it loads after 120 ms on a row, and a newer selection cancels an older load.

## 6a. Open and Open tab

Two ways to open a result (owner request 2026-11-30). Both use the app's own document tabs
(`mode-store` `openPaths`, the strip of `doc-tabs.tsx`), never a browser tab.

| | Open | Open tab |
| --- | --- | --- |
| Trigger | Enter; the "Open" button; a double click on a row | Shift+Enter; the "Open tab" button; Cmd/Ctrl+click or a middle click on a row |
| Tab | the asset's tab is added when it has none, and shown | the asset's tab is added when it has none, behind the modal; the shown tab does not change |
| Modal | closes | stays open: question, filters, tab, scroll position and the selected row unchanged; focus returns to the question field |
| Lands on | the first finding (below), findings marked | the same, the first time that tab is shown |
| Feedback | the destination itself | the row gets the tab mark; the status text at the end of the key row reads "Opened in a tab · N open", or "Already open in a tab · N open"; the same text is announced (polite) |

- The first finding is the part the row shows as evidence (`parts[0]` for tiers 2 to 5), or the
  part the person picked in the preview outline. For tiers 0 and 1 (the title matched) the asset
  opens at its top, with no finding to land on.
- At the destination the question's words are marked wherever they occur in the shown asset: the
  search-hit yellow for every finding, the amber for the current one. A document or story scrolls
  the first finding into view below the toolbar; a diagram selects and frames the element or flow
  (`&focus=`, DG-206) and marks the words in its labels where the drawing's text allows it. The marks are drawn over the text, never
  written into it: the asset's source, undo history and saved state do not change, and an
  authored highlight (`:mark[...]`, DG-194) stays what it is.
- A find bar sits at the top right of the destination while marks show: the words, "n of m",
  previous, next, clear. F3 and Shift+F3 step; Escape, the clear button or the first edit removes
  the marks. Leaving the tab keeps them; closing the tab forgets them.
- The link carries the words (`&find=`, contract 3 section 4), so "Copy link to this match" gives
  a link that lands and marks the same way.
- A tab opened with "Open tab" keeps its first finding until that tab is first shown, in memory
  only: a reload restores the tab (as today) without the finding.
- The tab mark on a row (a small tab icon before the owner avatar, tooltip "Open in a tab") shows
  for every asset that has a tab, whoever opened it.
- "Open tab" never steals focus and never closes a menu the person did not close. Up to the
  strip's own limits it may be used any number of times; the status text counts the tabs opened
  from this modal session.
- An action row has no "Open tab". In insert mode "Open tab" opens the asset to look at it; the
  modal and the insert target stay.

## 7. Insert mode

Opened by the reference picker and the editor's insert commands with a target document.

- Tabs are part types: All, Whole assets, Elements, Sections, Slides, Story steps.
- Sections: "Whole assets", then "Parts". A part row shows the part's label, its type word and
  at the end the asset it belongs to.
- The preview adds "Writes this line" with the directive in the code face. The primary button is
  "Insert"; Enter inserts. How a diagram appears (the picker's existing step) follows as today.
- Only what the target may reference is listed (the picker's rules: no self-reference, no
  cycle, kinds the target kind takes).
- Amended 2026-12-02 by DG-516: choosing a catalog entry (a new product from an entry, an
  element's catalog-only identity) or an icon (an element's, a product's) opens the modal on a
  local catalog source, one view without kind tabs. Entries: typed, best first as the
  completion ranks them; nothing typed, every entry by vendor. Icons: the picture grid with the
  vendor select, Recent first, arrows and Enter, each tile named by its label. The browser
  reads `/api/catalog/all`; no server search is asked (contract 3 section 5). Choosing answers
  at once; Escape and the close button cancel. The insert picker's own Catalog and Icons views
  stay as they are (a known gap, DG-516 log).

## 8. States

| State | What shows |
| --- | --- |
| First open | Recent and Actions; one hint line with the typed filters |
| Waiting for an answer | the previous rows stay, at full strength, until the new answer arrives; after 400 ms without one, a 2 px progress line under the question row. No spinner, no skeleton rows |
| No results | the list spans the whole width (no empty preview): an icon, "Nothing matches “…”", one sentence, and at most two outline buttons: "Clear filters" when filters are set, "New document “…”" otherwise |
| Search failed | one row with the reason and "Try again", as today |
| Offline or signed out | the dialog's existing session handling; no state of its own |

The same fact is shown once: no badge and banner for one state, no count in two places.

## 9. Keys

| Key | Does |
| --- | --- |
| Cmd/Ctrl+K | opens; again while open: selects the field's text |
| Up, Down | move the selection across sections, wrapping |
| Enter | Open: opens at the first finding and closes the modal (insert mode: inserts; an action: runs) |
| Shift+Enter | Open tab: opens in a tab behind the modal, which stays |
| Cmd/Ctrl+Enter | opens for editing and closes the modal |
| Cmd/Ctrl+click, middle click on a row | Open tab |
| Alt+Up, Alt+Down | move to the previous or next part with a match in the selected asset |
| Tab, Shift+Tab | move focus through field, scope, tabs, filters, list, preview actions |
| Escape | closes an open menu; else clears the field; else closes the modal (DG-186) |

The key row shows only the keys that apply to the current state. Hover selects a row only when
the pointer moved.

## 10. Accessibility

- The field is a combobox owning the list (`aria-controls`, `aria-activedescendant`); rows are
  options; section labels are presentational with the count read by the group label.
- The count ("38 results", "No results") is a polite live region, spoken once per answer.
- Tabs are a tab list; filter toggles carry `aria-pressed`; menus are radio menu items.
- Contrast: every text at least 4.5 to 1 on its surface in both themes; the mark keeps the ink
  colour; focus is the 2 px green ring.
- Reduced motion: no transition.

## 11. Not to be added

- No second primary button, no button row under each result, no per-row menus.
- No "pro tip" cards, illustrations, gradients, or blur.
- No status shown twice, no chips that repeat the tab.
- No new icon style: the kind icons of `asset-kinds`, part icons from the same set.
- No persistence of a query between openings beyond the last query in the field for the session.

## 12. Timing

- The field waits 60 ms after the last key before a request; an answer for an older query is
  dropped.
- From the last key to drawn rows: at most 150 ms at the median on the reference deployment with
  the answer times of contract 2.
- Recents, actions and tab switches (same answer) draw in the same frame.

## 13. Acceptance

Hosted browser proof steps, light and dark, at 1440 by 900:

- "disaster recovery": the first row's second line shows the section and Enter lands on it.
- A typo shows the notice and its link runs the literal search.
- A slide's sentence finds the story and opens the slide.
- "warehouse": no catalog row above an asset row.
- Tabs show counts and switch without a request (network log).
- The timeline: dragging across the bars narrows the list and the chip names the range; the
  switch to "Created" redraws the bars without a request; the handles move with the arrow keys;
  the bars' counts sum to the tab's count.
- Every asset row ends with its owner's avatar.
- The tag chip lists the results' tags with counts; choosing two keeps only results with both,
  and each count shown equals the result count after choosing that tag; the preview shows the
  asset's tags and a click on one filters by it; `tag:security ` typed in the field moves into
  the chip.
- Insert mode writes the directive the preview showed.
- Open: Enter on a content hit closes the modal, shows the asset in a tab, the first finding is in
  view and marked, the find bar reads "1 of m", and the saved source of the asset is byte-equal
  to before.
- Open tab: Shift+Enter on three rows leaves the modal open with the same question, selection and
  scroll position, adds three tabs without showing them, marks the three rows, and the status
  text reads "Opened in a tab · 3 open"; showing one of those tabs lands on its first finding.
- No horizontal scroll at 1440, 1100, 860 and 390 px; the dialog measures 1040 by 664 at 1440 by
  900.
- Escape order: menu, field, modal.

# Citations

- [Prototype](./search-modal-prototype.md) and [search concept](./2026-11-30-search-concept.md), decision D7.
- [Contract 3](./2026-11-30-contract-search-api-and-mcp.md).
- `DESIGN.md` (surfaces, the One Pen Rule, search-hit yellow, shapes, elevation), `docs/keyboard.md`.
- Code: `src/shell/command-palette.tsx`, `src/shell/palette-model.ts`, `src/shell/search-evidence.tsx`, `src/managed/reference-picker/reference-picker-dialog.tsx`, `src/managed/asset-kinds.ts`.
- [DG-192](/Roadmap/completed/DG-192-workspace-command-palette/item.md) (layout decisions of 2026-10-24 and 2026-10-26 that section 5 changes).
- Owner's interface rules of 2026-11-22: icons with the word in a tooltip, one primary action, the same status shown once, no border on every element.
