---
type: "Research Output"
title: "Search modal: build specification"
description: "What an implementer needs beside the prototype to build the search modal exactly: where the wireframes are and how to open every state, measured sizes and positions, type, colour roles mapped to Atlas tokens, the component each part is built from, exact strings and icons, the timeline and tag popovers, Open and Open tab with the landing on the first finding, motion, narrow windows, and what the prototype only pretends."
tags: ["research", "output", "RS-38"]
timestamp: "2026-11-30T13:55:00Z"
status: "review"
---

# Search modal: build specification

For the modal item of the search track. Three sources, in this order when they disagree:

1. Behaviour: [Contract 4](./2026-11-30-contract-search-modal.md) (and contracts 2 and 3 for the
   data).
2. Layout, sizes, states: this document, the prototype and the state images.
3. Colour, radius, shadow, type face: the Atlas theme tokens and `DESIGN.md`. Where a token
   renders a slightly different colour than the prototype, the token wins. Never copy a colour
   value out of the prototype into Atlas.

## 1. The wireframes

| What | Where |
| --- | --- |
| Interactive prototype (one HTML file, no server) | [search-modal-prototype.html](./search-modal-prototype.md) in this folder |
| One image per state | `scripts/spikes/rs38/states/NN-name.png` |
| The list of states with their addresses | `scripts/spikes/rs38/states/states.json` |
| Measured box, type and colour of every named part | `scripts/spikes/rs38/states/measurements.json` (`light`, `dark`, `timeline`, `tags`) |
| The script that makes the three above from the prototype | `scripts/spikes/rs38/capture-states.mjs` |

Open the prototype in a browser from the file system. Every state has an address: add the query
string from `states.json` to the file's URL. The parameters:

| Parameter | Values | Sets |
| --- | --- | --- |
| `q` | text | the question (empty shows Recent) |
| `mode` | `reference` | insert mode |
| `theme` | `dark` | dark theme |
| `tab` | `all`, `doc`, `diagram`, `story`, `component`, `product`, `image`, `comment`, `catalog` | the kind tab |
| `scope` | `all`, `public`, `shared`, `personal` | the In chip |
| `tags` | names, comma separated | the Tags chip |
| `field` | `created` | the date field (default updated) |
| `from`, `to` | `YYYY-MM-DD` | the range |
| `preset` | `7`, `30`, `90`, `year` | a quick range |
| `titles`, `literal` | `1` | Titles only; the literal question after a correction |
| `sort` | `newest` | Newest first |
| `sel`, `part` | number | the selected row; the part picked in the outline |
| `pop` | `when`, `tags`, `scope` | an open popover |
| `opened` | asset ids, comma separated | assets that already have a tab |
| `go` | `open`, `tab` | performs Open or Open tab on the selected row |
| `bar` | `0` | hides the prototype's own control bar |

To re-make the images after a change to the prototype:
`node scripts/spikes/rs38/capture-states.mjs` (uses the repository's `@playwright/test`; set
`ATLAS_CHROME` to use an installed browser).

### States

| Image | Shows |
| --- | --- |
| `01-recent` | Empty question: recent assets, then actions |
| `02-results` | Titles and headings, then In the text; first row selected; preview with outline. **The reference state for all measurements** |
| `03-content` | Content hits: part label, snippet, "+n", owner avatar, date |
| `04-corrected`, `05-literal` | The corrected stage with its notice; the literal question after refusing it |
| `06-closest` | The any stage: "Closest matches", missing words struck through |
| `07-none` | No result, full width |
| `08-actions` | Actions after `>` |
| `09-kind-tab` | A kind tab selected, counts on every tab |
| `10-scope-menu`, `11-scope-set` | The In menu; the chip when set |
| `12-tags-menu`, `13-tags-set` | The Tags menu; two tags set, preview tags pressed |
| `14-timeline`, `15-timeline-range`, `16-range-set` | The timeline popover; Created with a range, band and handles; the chip when set |
| `17-titles-only`, `18-newest` | The two toggle buttons pressed |
| `19-part-picked` | A part picked in the preview outline |
| `20-open-tab` | After Open tab: modal stays, tab mark on the row, tab behind, status text |
| `21-open` | After Open: modal closed, asset in a tab at the first finding, marks, find bar |
| `22-reference`, `23-reference-part` | Insert mode: whole asset; a part row |
| `24-comments` | A comment row and its thread in the preview |
| `30` to `35` | Dark: results, content, timeline, tags, insert mode, after Open |
| `40-width-1100`, `41-width-860`, `42-width-390` | Narrow windows |

## 2. Frame

Measured in `02-results` at a 1440 by 900 window. Positions are from the dialog's top left
corner, in CSS pixels.

| Part | Position | Size | Notes |
| --- | --- | --- | --- |
| Scrim | whole window | | scrim token, no blur; dialog starts `max(48px, 9vh)` from the top, centred |
| Dialog | 0, 0 | 1040 × 664 | `min(1040px, 100vw - 48px)` by `min(664px, 100vh - 120px)`; radius 8; the dialog shadow; no border |
| Question row | 0, 0 | 1040 × 56 | padding 0 12 0 18; gap 12; dashed 1 px rule below |
| Kind row | 0, 56 | 1040 × 40 | padding 0 12 0 10; solid 1 px rule below |
| Body | 0, 96 | 1040 × 532 | two columns: list `1fr` (628), preview 412 |
| Result list | 0, 96 | 628 × 532 | padding 4 0 12; scrolls |
| Preview | 628, 96 | 412 × 532 | 1 px rule on its left; head, scrolling middle, action row |
| Key row | 0, 628 | 1040 × 36 | padding 0 14 0 18; gap 16; 1 px rule above |

The grid is four rows: `auto auto minmax(0, 1fr) auto`, one column `minmax(0, 1fr)`.

## 3. Parts

### Question row

| Part | Position | Size | Type | Notes |
| --- | --- | --- | --- | --- |
| Search icon | 18, 19 | 18 × 18 | | muted |
| Field | 48, 8 | fills × 40 | 400 16/24 | no border, no ring of its own: the row is the field. Placeholder in the faint ink |
| Tags chip | right group | auto × 28 | 400 13/18 | tag icon, "Tags", chevron; padding 0 8; gap 6; radius 4. Set: the first tag name, then "+n", in the green text |
| In chip | right group | auto × 28 | 400 13/18 | "In" muted, value 600 in ink; set: value in the green text |
| Close | 1000, 14 | 28 × 28 | | icon button, tooltip "Close (Esc)" |

In insert mode a context chip sits between the icon and the field: reference icon 13 px, "Insert
into" muted and the target's title 600, height 24, tray background, radius 4, at most 300 px
wide with an ellipsis.

### Kind row

| Part | Size | Type | Notes |
| --- | --- | --- | --- |
| Tab | auto × 39 | 400 13/18, selected 600 | padding 0 10; gap 6 to the count; selected: ink-strong text and a 2 px green bar inset 10 px left and right on the rule; a tab with count 0 is disabled and faint |
| Tab count | | 500 12/16, tabular figures | faint; selected: muted |
| Time chip | auto × 28 | 400 13/18 | field word ("Updated" or "Created") muted, value 600; set: value in the green text |
| Titles only, Newest first | 28 × 28 each | | icon toggle buttons with tooltips; pressed: green text on the wash |

The filters group sits at the right end and is hidden (keeps its space) while the list shows
Recent or Actions.

### Result list

- Section heading: height 32, padding 12 18 4, 500 12/16, upper case, letter spacing 0.04em,
  faint; the count follows the name after 8 px.
- Row: margin 0 6; padding 8 12; radius 4; grid `16px minmax(0, 1fr) auto` with a 10 px column
  gap; a one-line row is 36 high, a row with evidence 58. Selected: wash background and a 2 px
  green bar at the left, inset 8 px top and bottom. Hover: the same wash, without the bar. No
  dividers between rows.

| Row part | Type | Notes |
| --- | --- | --- |
| Kind icon | 16 × 16 | muted; top aligned with the title's line (2 px down) |
| Title | 500 14/20 | ink-strong; one line, ellipsis; matched words marked |
| State word | 500 12/16 | after the title, 8 px gap: "Your copy" muted, "Draft" in the orange text. Published shows nothing |
| Right side | 400 12/20 | at most 290 px; gap 6; path muted with ellipsis, date faint with tabular figures, tab mark, owner avatar |
| Tab mark | 18 × 18 | only when the asset has a tab: 14 px tab icon in the green text, tooltip "Open in a tab" |
| Owner avatar | 18 × 18 | `PersonAvatar`, tooltip "Owner: <name>" |
| Evidence line | 400 13/18 | second grid row under the title, gap 6: part icon 13 px and part label 500 in ink; then the snippet, muted, with a 1 px rule on its left and 8 px padding, one line with ellipsis; then "+n" 500 12/16 faint |
| Missing words | 400 12/16 | "Missing:" then each word struck through, faint (any stage only) |
| Mark | | the search-hit yellow behind the word, radius 2, padding 1 2 with the same negative margin so text does not move; weight unchanged in snippets, 600 in titles |

A comment row has the author's avatar (18 px) in the icon column, the title "<author> on <asset
title>", the thread state as the state word, and an evidence line with the part and the comment
text. A part row (insert mode) has the part's icon, its label, its type word, and on the right
the asset's title and the owner avatar.

Notice (above the first section, when the stage is corrected or any): margin 8 12 4, padding
7 10, the tray background, radius 4, 13/18 muted, the corrected word 600 in ink; the link button
in the link colour.

### Preview

| Part | Position | Size | Type | Notes |
| --- | --- | --- | --- | --- |
| Head | 629, 96 | 411 × auto | | padding 16 20 12 |
| Path | 649, 112 | 371 × 16 | 400 12/16 | folder icon 13 px, muted, ellipsis |
| Title | 649, 134 | 371 × 26 | 600 20/26 | ink-strong, never marked, at most two lines |
| Meta | below, 8 px | wraps | 400 12/16 | gap 4 10: kind word; state (6 px dot, green for published, orange for draft, and the word); "Updated <date>" or "Created <date>" following the date field; owner avatar 16 px and name; "Used in N" |
| Tags | below, 10 px | wraps, gap 6 | 500 12/16 | badge height 20, padding 0 6, radius 2, tray background. Pressed (in the filter): paper background, green text, 1 px green outline |
| Figure | 20 px side margins | 371 × by kind | | 1 px hairline, radius 4, paper; document sheet padding 16 18 14 |
| Caption | 14 px above the outline | | 500 12/16 upper case, 0.04em, faint | "Contents · n with a match" |
| Outline row | | 387 × 30 | 400 14/20 | padding 6 8 6 12; radius 4; part icon 13 px; current: wash and the 2 px green bar, text 500; a 6 px amber dot at the right end when the part holds a match |
| Action row | 629, 571 | 411 × 57 | | padding 12 20; gap 4; 1 px rule above |
| Open | 649, 584 | 91 × 32 | 600 14/20 | primary button with the Enter key cap |
| Open tab | 750, 584 | 128 × 32 | 600 14/20 | outline button with the Shift+Enter key cap; 10 px after Open |
| Icon buttons | from 888, 586 | 28 × 28 each | | Edit, Copy link to this match, Copy reference, Show in folder; 10 px after Open tab, 4 px apart |

Figures by kind, at the 371 px width: document sheet (section number 500 12/16 faint, heading
600 16/20, text 13/20 with marks, three grey bars for the text that follows); diagram or
component drawing at its own aspect on the canvas ground, the matched element outlined 2 px
green or the matched flow drawn green; story slide 16:9 with a 4 px green bar at the left and
"Slide n of m" bottom right; comment thread (avatar, name 600, time faint, text); insert mode
adds "Writes this line" with the directive in the mono face 12.5/20, padding 12 14.

### Key row

Key cap: 20 high, min width 20, padding 0 5, 1 px hairline with a 2 px bottom edge, radius 4,
500 11 px. Entries, each hidden when it does not apply: "↑ ↓ move", "↵ open at match" (Recent:
"open"; insert mode: "insert"; actions: "run"), "⇧ ↵ open tab", "⌘ ↵ edit", "⌥ ↑ ↓ match
inside", "esc close". At the right end the status text (role status, polite): "n results", "No
results", or after Open tab "Opened in a tab · n open" / "Already open in a tab · n open". On
Windows and Linux the caps read Ctrl and Alt (`docs/keyboard.md`).

### Timeline popover (`14`, `15`)

Opens under the time chip, right aligned, 4 px below; 384 wide; padding 12 16 10; radius 8; the
popover shadow.

| Part | Size | Notes |
| --- | --- | --- |
| Head | 352 × 28 | left: the switch "Updated / Created" (tray track, padding 2, radius 4; button 24 high, padding 0 12, 600 13/18 when on, on the paper with the hairline shadow). Right: "Reset" link, disabled while no range is set |
| Chart | 352 × 132 | one bar per bucket (at most 36), 2 px gap, bars in the first chart series colour, bars outside the range in the hairline grey; a band behind the range in the series colour at 8 percent; two handles on the band's edges, each a 2 px green line over the chart's height with a small paper grip outlined green (filled green when focused), 14 px wide to grab; the axis line and three labels below (first bucket, a middle year, "Today") 11 px faint |
| Summary | 352 × 18 | 12.5/18: left "**n** of m results", right the range in words |
| Quick ranges | 26 high each | "Any time", "7 days", "30 days", "90 days", "This year"; padding 0 8; radius 4; pressed: wash and 600; a 1 px rule above the group |

Behaviour: dragging across the bars sets the range; dragging a handle moves one edge; arrow keys
on a focused handle move it one bucket, with Shift five; a click on one bar selects that bucket;
hovering a bar shows its period and count in the summary line. The switch redraws the bars from
the other array of the same answer (no request). Build it from the charts package (`BarChart`
with `ChartBrush` or `useRangeSelect` from `@elabs-ai/components-charts`), not from hand-drawn
SVG as the prototype does.

2026-12-01 (owner, DG-483): range handles sit on a navigator strip under the bars; charts 6.0.0
`ChartBrush` crashes on a band scale and its handles are `aria-hidden`, so the handles cannot be
over the bars. The chart is a `BarChart` (bars outside the range dimmed through `selectionStates`)
with a `ChartNavigator` directly beneath it.

2026-12-01 (DG-483 review): the strip adds 10 px of popover height against `measurements.json` (265 px against 255 px; the chart box itself is 132 px as measured).

### Tags menu (`12`, `13`)

Opens under the Tags chip; 264 wide; radius 8; the popover shadow.

| Part | Size | Notes |
| --- | --- | --- |
| Find row | 264 × 36 | search icon 14 px, field 13 px "Find a tag", rule below |
| List | up to 264 high, scrolls | padding 4 4 0 |
| Row | 256 × 32 | padding 0 8; gap 8; radius 4; check icon when chosen (green), name 13/20, count 500 12/16 faint at the right end |
| Foot | 264 × 25 | 12/16 faint: "Counts are of the results" or "n chosen"; "Clear" link at the right when any is chosen |

Counts come from the answer's `tagCounts` (contract 2). Choosing a row keeps the menu open.
Enter in the find field toggles the first listed tag. Typing `tag:name ` in the question moves
the tag into the chip.

### After Open (`21`, `35`)

The asset shows in its tab (the strip's own tab, nothing new). The first finding is in view with
at least 24 px above it. Every occurrence of the question's words in the shown asset has the
search-hit yellow; the current one has the amber. Find bar: top right of the asset's pane, 16 px
from the top, 24 from the right; height 36; padding 0 4 0 12; radius 8; popover background,
hairline and popover shadow; the words 600 13 px (at most 200 px, ellipsis), "n of m" muted with
tabular figures, then three 28 px icon buttons: previous, next, clear, each with a tooltip.

## 4. Type

Face: the app's sans (Source Sans 3) everywhere; the mono face only for the directive line and
section numbers. Sizes used, and nothing else: 20/26 600 (preview title), 16/24 400 (question),
16/22 600 (figure heading), 14/20 400, 500, 600 (rows, buttons, outline), 13/18 400, 500, 600
(chips, tabs, evidence), 12/16 400, 500 (meta, counts, captions, key row), 11 500 (key caps).
Use the app's text utilities where one has this size (`text-meta` is the 12 px step); do not add
font sizes to the theme.

## 5. Colour roles

The prototype's variable, what it is for, and the Atlas token to use. Check each token in
`src/index.css` and `@elabs-ai/components-tokens` before using it; if a role has no token, stop
and ask (stop condition of the item), do not add a colour.

| Prototype | Role | Atlas token |
| --- | --- | --- |
| `--paper` | dialog, popovers, figure | `popover` (dialog and popovers), `card` (figure) |
| `--ground`, `--canvas` | the app behind | unchanged, not part of the modal |
| `--wash` | selected row, hover, pressed toggle | `surface-2` (the palette's selected row today) |
| `--tray` | tag badge, context chip, notice, switch track | `surface-muted` |
| `--hairline` | figure border, key cap border, chart bars outside the range | `border` |
| `--rule` | row rules between the four rows, left edge of the snippet | `rule` |
| `--field-edge` | outline button border | `button-outline-border` |
| `--ink-strong` | titles | `foreground` |
| `--ink` | text | `foreground-1` |
| `--muted` | paths, snippets, meta | `muted-foreground` |
| `--faint` | dates, counts, captions, placeholder | `foreground-3` |
| `--green`, `--on-green` | Open button, selection bars, timeline handles | `primary`, `primary-foreground` |
| `--green-text` | set chip value, pressed tag, tab mark | `primary-text` |
| `--link` | notice link, Reset, Clear | `link` |
| `--orange-text` | "Draft" | `warning-text` |
| `--mark` | a search hit | `highlight` with `highlight-foreground` |
| `--mark-current` | the current finding, the match dot | `highlight-active` with `highlight-active-foreground` |
| `--series` | timeline bars and band | `chart-1` |
| `--scrim` | scrim | `scrim` |
| dialog and popover shadows | | the dialog's and the popover's own elevation (ui `Dialog`, `Popover`) |

## 6. Built from

| Part | Component | Notes |
| --- | --- | --- |
| Dialog, scrim, focus trap, Escape | ui `Dialog` through `src/shell/dialog-shell.tsx` (frame variant) | add the size to `src/shell/dialog-sizes.ts`; do not write a second dialog |
| Field and list semantics | ui `Command` primitives as `command-palette.tsx` uses them today, or a combobox with a listbox by hand if `Command` cannot hold two-line rows and sections with counts | filtering is off: the server ranks |
| Chips with menus | ui `Popover` (tags, timeline), `DropdownMenu` with radio items (In) | |
| Kind tabs | ui `Tabs` (list and triggers only) | |
| Icon buttons with tooltips | ui `IconButton` in `src/shell/with-tooltip.tsx` | every icon button has a tooltip |
| Buttons | ui `Button` (default, outline), ui `Kbd` for key caps | |
| Updated/Created switch | ui `ToggleGroup` (single) | |
| Timeline | `BarChart`, `ChartBrush` or `useRangeSelect` from `@elabs-ai/components-charts` | |
| Owner and author avatar | `PersonAvatar` (`src/managed/person-avatar.tsx`) | |
| Tags in the preview | `TagList` (`src/managed/item-tags.tsx`) with a press handler; add the pressed look there if it has none | |
| Marked text | `HighlightedText` (`src/shell/search-evidence.tsx`), given the answer's ranges | the ranges come from the server; no matching in the browser |
| Kind icons | `kindListIcon` (`src/managed/asset-kinds.ts`) | |
| Figures | the existing figure and story preview renderers | never a second renderer |
| Tabs behind the modal | `modeActions.addTab` (`src/shell/mode-store.ts`), titles through `updateExternalDocument` | as `src/managed/tabs-persistence.ts` does on restore |

Icons (lucide): search `Search`; close `X`; tags `Tag`; chevron `ChevronDown`; titles only
`Type`; newest first `ArrowDownUp`; edit `Pencil`; copy link `Link`; copy reference `Braces`;
show in folder `Folder`; open tab and tab mark `PanelTop`; previous and next finding `ChevronUp`,
`ChevronDown`; part icons: section `Hash`, element `Square`, flow `Spline`, slide `Presentation`,
story step `ListOrdered`, card `LayoutGrid`. Check each name in the installed `lucide-react`
before use and pick the nearest when one is missing.

## 7. Strings

Dialog name "Search Atlas". Placeholder: "Search titles and content, or type > for actions";
insert mode: "Find a diagram, an element, a section or a slide". Sections: "Recent", "Actions",
"Titles and headings", "In the text", "Closest matches", "Catalog", "Comments"; insert mode:
"Used recently in your documents", "Whole assets", "Parts". Part words: "Section", "Element",
"Flow", "Story step", "Slide", "Card". Notices: "Showing results for **word**." with the link
"Search for “typed” instead"; "No asset holds every word. Showing the closest, most words
first." Empty: heading "Nothing matches “typed”", text "No title, heading, text or comment you
can read holds these words. Check the spelling, or try fewer words.", with filters "No result
with these filters. The search itself may still have matches." and the button "Clear filters";
without filters the button "New document “typed”".
Hint line under Recent: "Narrow as you type with `kind:story` `in:public` `tag:security` (each
followed by a space), or run an action with `>`". Buttons: "Open", "Open tab", "Insert".
Tooltips: "Close (Esc)", "Titles only", "Newest first", "Edit (⌘↵)", "Copy link to this match",
"Copy reference", "Show in folder", "Opens in a tab behind the search", "Already open in a tab",
"Open tab, keep choosing (⇧↵)", "Open in a tab", "Owner: name", "Filter by this tag", "Remove
this filter", "Previous finding (⇧F3)", "Next finding (F3)", "Clear the marks (esc)". Status:
"n results", "No results", "Opened in a tab · n open", "Already open in a tab · n open". All
strings live in one labels object beside the component (as `PALETTE_LABELS` today).

## 8. Motion

Dialog and popovers use the components' own enter and exit. Row selection and hover: background
120 ms. A tab added by Open tab appears in the strip with the strip's own behaviour. While an answer is
awaited the previous rows stay at full strength; after 400 ms a 2 px progress line shows under
the question row. No spinner, no skeleton, no list reordering animation. With reduced motion:
none.

## 9. Narrow windows

- Up to 900 px wide: no preview; the list takes the width; the right side of a row is at most
  150 px. Open and Open tab stay reachable by key, double click and Cmd/Ctrl+click.
- Up to 640 px wide: the dialog is the window width less 16 px; the chips in the question row,
  the path in rows and the key row's entries are hidden (the status text stays); the kind tabs
  scroll sideways.
- No horizontal scroll at 1440, 1100, 860 and 390 px.

## 10. What the prototype only pretends

Do not copy these: its data and its search and ranking in the browser (the server ranks:
contracts 2 and 3); its hand-drawn timeline SVG, avatars with initials, figures and icons (use
the components in section 6); its colour variables (use tokens); the app shell, tab strip and
destination page behind the modal (they stand for the real shell, tabs and asset views); the
toast after an action (the real action is the feedback); the control bar at the bottom.

## 11. Checks for the builder

1. `node scripts/spikes/rs38/capture-states.mjs` runs and re-makes the images unchanged before
   any work (the baseline is intact).
2. For each state in the table of section 1, the built modal at the same question and filters,
   1440 by 900, shows the same parts in the same places: compare by eye against the image, and
   by number against `measurements.json` for the dialog, the four rows, the list and preview
   widths, the row heights, the Open and Open tab buttons (each within 2 px).
3. Light and dark.
4. The acceptance list of contract 4 section 13.

# Citations

- [Contract 4: the search modal](./2026-11-30-contract-search-modal.md), [contract 3](./2026-11-30-contract-search-api-and-mcp.md), [contract 2](./2026-11-30-contract-ranking-and-query.md).
- [Prototype](./search-modal-prototype.md); `scripts/spikes/rs38/capture-states.mjs`, `scripts/spikes/rs38/states/measurements.json`, `scripts/spikes/rs38/states/states.json`.
- `DESIGN.md`; `src/index.css`; `src/shell/command-palette.tsx`, `src/shell/dialog-shell.tsx`, `src/shell/dialog-sizes.ts`, `src/shell/search-evidence.tsx`, `src/shell/mode-store.ts`, `src/shell/doc-tabs.tsx`, `src/managed/person-avatar.tsx`, `src/managed/item-tags.tsx`, `src/managed/tabs-persistence.ts`.
- Owner review of 2026-11-30: [notes](../notes/2026-11-30-owner-review-of-the-modal.md).
