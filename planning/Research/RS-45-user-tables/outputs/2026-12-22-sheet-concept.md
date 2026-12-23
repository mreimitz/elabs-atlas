---
type: "Research Output"
title: "The table page as a sheet"
description: "Why the built table looked plainer than the prototype, detail by detail, and the page concept that replaces it: one bar, a real sheet, sums in the footer, the row opened beside it, and a fixed place for every control the later table items bring."
tags: ["research", "output", "RS-45"]
timestamp: "2026-12-23T01:55:52Z"
status: "review"
---

# The table page as a sheet

Date: 2026-12-22. Answers the owner's question why the prototypes look more finished than the table that was built, and gives [the table editor](/Roadmap/completed/DG-585-table-editor/item.md) and the items after it one layout to build into. Drawings: [sheet-concept.html](sheet-concept/sheet-concept.html) and the pictures beside it.

## 1. What was wrong

The built page did everything the prototype did, but it drew the grid library's standard data table: a boxed table on a page. The prototype drew a sheet: the page is the table. The difference is not one large thing but many small ones.

| Detail | Prototype | Built before | Now |
| --- | --- | --- | --- |
| Bars above the first row | Two, quiet | Two, one of them six icons and a row of chips | One; first row starts at 132 px instead of 176 px |
| Row lines | Pale hairlines, white header | Dark lines, gray header, a frame | Pale hairlines, paler column lines, white header |
| Start of a row | Row number; tick box and grip on pointing | Tick box and grip always drawn on every row | As the prototype |
| Column widths | Fit the content | One width for all | From the type, the name and the longest choice |
| Dates | 14 Jan 2027 | 2027-01-14 | 14 Jan in the grid, with the year when the day is more than 200 days away; 14 Jan 2027 in the opened row |
| Sums | In the footer | A second gray row in the grid | In the footer, beside the row count |
| New row | Directly under the last row | At the foot of the window, far from short tables | Directly under the last row |
| New column | Plus after the last header | Only in a column's menu | Plus after the last header, and the menu |
| Column menu | Eleven entries in four groups, each with an icon; sorting in words ("Earliest first"); filter, group and hide in it | The library's own list, with four ways to size a column first; no filter, group or hide | As the prototype |
| Column card | Opens at its column | A window in the middle of the page | Opens at its column |
| Opened row | Its name large, as the title you type in; delete in the panel | Its name twice, as title and as a value; no delete | As the prototype |
| Board | Add in every lane; numbers say what they are | No Add; bare numbers | As the prototype |

One fault came to light on the way: on a low window the last rows of a short table were cut off and could not be reached. That is fixed and tested.

## 2. Two layouts

| | A: a row for the view's look | B: one bar |
| --- | --- | --- |
| Above the first row | Views, then a second row with filter, sort and group in words | Views left; Find, Filter and View options right |
| First row starts at | 176 px | 132 px |
| Where the look is shown | Always, in its own row | Only when there is one, in words in the footer |
| Cost | 44 px on every table, also when nothing is filtered | One more press to reach Sort and Group |
| Pictures | [plain and with a look](sheet-concept/a-own-row-look.png) | [plain](sheet-concept/b-one-bar.png), [with a look](sheet-concept/b-one-bar-look.png), [dark](sheet-concept/b-dark.png) |

**B is built.** Most tables are opened unfiltered, so A spends a row on nothing. B's extra press falls away where people already are: a column's menu sorts, filters and groups by that column. A state still shows once: a sort on its header, a group by its headings, a filter in words in the footer.

## 3. The page, part by part

1. **Bar.** Views as tabs, a plus for a new view; Find, Filter, View options. View options holds sort, group, columns and row height.
2. **Sheet.** Fills the page without a frame. The row number and the first column stay in view when the sheet scrolls sideways.
3. **Footer.** Row count, the person's own look in words with "Only you see this" and "Save for everyone", then the sums. While cells are selected, their sum takes the place of the column sums.
4. **Column menu.** Edit and add; sort, filter and group; move, hide and "Only for us"; delete. Editors only.
5. **Column card.** [At its column](sheet-concept/b-column-card.png): name, type as tiles, what the type needs, how it is summed.
6. **Opened row.** [Beside the sheet](sheet-concept/b-row-open.png): previous, next, delete and close at the top, the name as title, every value edited in place, then what changed.
7. **Phone.** Rows as a list; one tap opens a row at full width. Views and tools stay above the list, because a phone has no pointer to reveal them with.
8. **Board.** The same bar and footer; lanes with their count and Add.

## 4. Where later work goes

Every control of the open items has a place now, so none of them adds a bar.

| Item | What it brings | Where |
| --- | --- | --- |
| [Links and colour](/Roadmap/completed/DG-586-table-links-and-colour/item.md) | The offer to connect; "Show from"; adding up; colour rules | Icon in the column's header; the column card; a line "Colour" in View options |
| [Several people at once](/Roadmap/completed/DG-589-table-live-changes/item.md) | Who is here; rows changed by others | Avatars in the asset bar as on every asset; a sentence in the footer with Show |
| [Workbooks](/Roadmap/completed/DG-587-table-workbooks-and-create/item.md) | Several tables, the map | [Tabs under the footer](sheet-concept/b-workbook.png), only when there is more than one table |
| [Publishing](/Roadmap/completed/DG-588-table-publishing/item.md) | The questions before publishing | The asset bar's Publish, as for a document |
| [Excel import](/Roadmap/DG-592-table-excel-import/item.md) | The import window | The Create window; nothing on the table page |
| [Forms](/Roadmap/DG-590-table-forms-and-polls/item.md) | A form for a table | One more kind behind the views' plus |
| [Downloads](/Roadmap/DG-591-table-downloads/item.md) | The download window | The asset bar's More |
| [Tables in other assets](/Roadmap/DG-593-table-in-other-assets/item.md) | The table inside a document, story or board | The sheet without the bar; the footer keeps the row count |

## 5. Kept different on purpose

- **No drag handle to fill cells.** The grid library has none yet. Ctrl+D and pasting into a selection do the same.
- **Yes and no as icons**, not as a box that looks clickable to a reader.
- **Numbers in cells without thousands separators**, as typed; sums have them.

## 6. What this does not prove

The comparison was made by one reviewer from pictures of both, not by people using them. The test with five people belongs to [the acceptance item](/Roadmap/DG-595-table-launch-acceptance/item.md).

# Citations

- [Prototype source](prototype/)
- [Design study of the prototype](../notes/2026-12-17-study-8-design.md)
- [Break-it study](../notes/2026-12-17-study-9-break-it.md)
