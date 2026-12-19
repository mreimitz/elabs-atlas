---
type: "Research Note"
title: "Study 8: why the editor did not feel right"
description: "A separate design reviewer finds five causes in the first tables prototype; the rebuilt editor fixes them, shows tables as assets of their own, and lists what is still missing."
tags: ["research", "note", "RS-45"]
timestamp: "2026-12-17T18:30:00Z"
status: "review"
---

# 8. Design validation

Date: 2026-12-17. A separate reviewer used the first prototype without reading anything, then measured it against `DESIGN.md` at 1440 px, at 390 px and in dark, and rebuilt it. A second pass added the folder tree and closed the gaps named below.

**Verdict.** The owner is right. The prototype could do a lot, but it felt like a form with a table in it, not like a sheet you work in. Most of the missing movements exist in the elabs grid; the prototype had switched them off.

## Five causes and what changed

| Cause | Seen | Now |
| --- | --- | --- |
| Three bars before the first row, tools in five places | Data started 185 px down; a filter pushed the grid down by 40 px | One header and one toolbar. Filter, order and grouping show their state inside their own button, so nothing moves |
| The grid was a grey box | Dark lines, grey header, a floating card | A flat white sheet with hairlines, rows of 36 px, the new row inside the grid, totals in the footer |
| Direct handling was missing | No fill handle, no dragging of rows, no boxes to tick, no sum of a selection | Fill handle, dragging rows and columns, ticking rows with a bar for all of them, sum and average of a selection, three row heights |
| Opening a row squeezed the grid and showed a form | Four columns lost; the date read 01/14/2027 beside "14 Jan" | The row slides over the sheet, its name is the title, fields show an edge only when used, one date format |
| Weak feedback, and the table louder than the text | No sign of saving; full tools inside the document | "Saving" and "Saved"; in the document the tools appear on hover, and all rows show |

## Tables as assets of their own

- The folder tree shows the standalone table beside documents, and a document's own table and charts under it.
- Create offers Table beside Document. "Put into Rollout plan" and "Move to library" change the home; nothing that reads the table breaks.
- A chart in a document may read any table the author can open, and names it.
- "Used in" on the table lists who reads it.

## Found in the second pass

| Finding | State |
| --- | --- |
| A chart that reads another table was not fixed at publishing | Fixed. Every chart keeps its numbers |
| The document's table was wider than the document | Fixed. The document has its own view. The publish dialog names columns that go along without being shown |
| Linked rows looked like plain text | Fixed. They are small cards that can be opened |
| Content showed through beside the first column while scrolling | Fixed |
| Updating a published list after a price change took three hidden clicks | Fixed. An update icon stands beside the older column |

## Still open

- The fill handle fills down only, and makes no series.
- Rows can be dragged up to 80 rows and not inside a group.
- Ticked rows can be duplicated or deleted, but not changed together. A selection of neighbouring cells can.
- Group headings neither fold nor stay in sight.
- The form looks different from the row view.
- Children of diagrams and stories are not shown, only those of a document.
- Several looks override classes of the library. A real build needs them as options of the elabs grid.

## Questions for the owner

Decided on 2026-12-17, all as recommended.

| Question | Recommendation |
| --- | --- |
| Filter, order and group as icons only, or with words? | Icons, as the rule says; words if new users miss them in the test with five people |
| A row slides over the sheet, or opens in the centre? | Over the sheet. The list stays in sight |
| Fill handle, tick boxes and drag grip as options of the elabs grid? | Yes. Every product gets them |

## Checks

86 interaction steps pass in Chromium (editing 23, connecting 25, red team 20, new handling 18) without browser errors. Looked at in light, dark and at 390 px. No person has tried it. The comparison with Airtable and other products rests on working knowledge, not on a trial.

# Citations

- [One concept](../outputs/2026-12-17-one-concept.md), which this study feeds.
- [Airtable grid view](https://support.airtable.com/docs/airtable-grid-view), [row height](https://support.airtable.com/docs/row-height).
