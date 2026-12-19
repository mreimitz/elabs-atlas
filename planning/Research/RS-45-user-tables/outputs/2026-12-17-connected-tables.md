---
type: "Research Output"
title: "Connected tables: one home, many uses"
description: "How tables, charts, documents and stories stay connected: data sits in the chart, moves into the document when a second chart needs it, and into the library when another asset does. Ownership stays one level deep, as DG-574 built it. Tested on Atlas's own chart reader: thirty charts stay the same when their data moves out."
tags: ["research", "output", "RS-45"]
timestamp: "2026-12-17T16:30:00Z"
status: "review"
---

# Connected tables

> Partly replaced on the same day by [One concept](2026-12-17-one-concept.md): its section on a view page and an edit page, and the rules on pinning and removal. Where the two differ, the newer one counts.

Date: 2026-12-17. Atlas read at commit c82d733f84. Answers the owner's question of the same day: how tables, charts and documents that own and reuse each other are handled and shown. Continues the [concept](2026-12-17-user-tables-concept.md). Decided before this paper: the document leads (direction B), rows change without a review, every asset follows the theme, outside websites stay as windows.

## 1. The model

Two ties, and no third:

- **Home.** Every asset lives in a folder, or belongs to one document, story or whiteboard. What belongs to an asset owns nothing itself. This is the one level DG-574 already enforces for charts.
- **Use.** Any number of charts, documents, slides and pages read a table. A use never copies.

"A document owns a chart which owns a table" is therefore not a chain of three. Either the data is part of the chart, or the document holds chart and table side by side.

| Step | Where the data is | Who can read it | What moves it up |
| --- | --- | --- | --- |
| 1 | In the chart, in its text, as today | That chart | "New chart from this data" |
| 2 | In the document, as a table of its own | Everything in that document | Another asset chooses the table |
| 3 | In the library, as a table in the folder | Every asset whose author may read it | |

Data moves up because of what a person asks for, never because they plan storage. "Move to library" does the last step by hand, with the words charts already use. There is no way down; "Make a local copy" makes a separate one, as for charts.

## 2. Rules

1. A table that belongs to a document is read only inside that document. Choosing it elsewhere asks once, because the folder's readers can open it afterwards, and then moves it.
2. A chart moved to the library takes the table it reads along. Other charts of the document go on reading it.
3. A chart has exactly one source: its own rows, or one table.
4. Trash takes along what belongs to the document. A table something else still reads is refused, and the refusal names the reader.
5. A column has a key that never changes, so renaming breaks nothing. Removing a column a chart needs is refused and names the chart. Readers the person may not see are counted, not named.
6. Publishing a document pins one state of each table. All its charts show the same state. See decision C1.
7. A reader who may not read a table gets the placeholder charts have today. Publishing warns the author first.

## 3. The chart format

A chart's `data` holds `columns` and `rows`, as today, or a reference:

```yaml
data:
  table: ws/<table id>
  where: { status: { not: Done } }
  group: { by: area, weight: sum }
  sort: -weight
```

The server resolves the reference to ordinary `columns` and `rows`, so everything after it (encoding, marks, computed text, walkthrough, exports) stays untouched. `where` and `group` are new: a chart today draws the rows it has and cannot add them up. They also keep a table of 100,000 rows within the 5,000 a chart may draw. Existing charts need no conversion.

A document places a table with `::table{ref=ws/<table id> view=<view id>}`, as it places a chart with `::chart-asset`.

## 4. What people see

| Place | Shows |
| --- | --- |
| Sidebar | A document opens to the charts and tables that belong to it, in one flat list. A library table lies beside the document |
| Path above an asset | Its home: `Shared › Northwind rollout › Rollout plan` |
| Under a chart | Two icons: new chart from this data, open the data |
| **Table, view page** | The rows. Whoever may change rows does it here, without Edit. Views: table, board, form. "Connections" lists home and readers |
| **Table, edit page** | The table itself: columns, calculations, form, who may add. This part is reviewed |
| **Chart, Data tab** | The tab that exists today, with the same grid. Beside it: which rows the chart takes and how it adds them up. Rows left out are dimmed |

One grid serves all three places. A chart with its own data shows the same tab without the line that names a table.

## 5. Tested

[Probe](2026-12-17-connected-tables-probe.mjs), with Atlas's real chart reader, runs from the repository root:

| Check | Result |
| --- | --- |
| Move the data out of all 29 starting charts and one with a formula, read it back | 30 of 30: same text, same computed values |
| Three charts read one table, each filtered and summed its own way | Valid charts; one cell change reaches all that use it |
| Rename a column, remove one | Rename: nothing breaks. Removal: names exactly the chart that uses it |
| 200,000 random creations, shares, copies, moves and deletions | Always one home, one level, nothing pointing into another document or at nothing |

Grid, `DataGrid` 6.0.0 in Chromium with the neutral theme, closing the open point of the concept (section 10): typing, undo, pasting a block, refusing an invalid value and locking a computed column all work, and two charts followed an edited cell. The grid needs a stable `data` array: a new one on every render sends it into an endless loop. The comment in `src/chart/chart-editor-data.tsx` that the published grid does not edit is out of date.

The probe's resolver and home rules are drafts of the contract, not shipped code.

## 6. Order, changed

Replaces items 4 to 6 of the concept. No numbers are allocated.

1. Contract with fixtures, now including the reference in `data`, the home rules and the refusals
2. Row store, with `table` as a kind that may belong to a document, story or whiteboard
3. Table view and edit page
4. "New chart from this data", "Chart from a table", the Data tab on the shared grid
5. List, poll and form in documents, on the same tables
6. Sidebar list of what belongs to a document; Connections on every asset

Item 4 comes before polls because it meets charts people already have.

## 7. Open

| # | Question | Recommendation |
| --- | --- | --- |
| C1 | Does a chart in a published document follow the table at once? | No. Publishing fixes the numbers, as it fixes everything else. Lists, polls and forms stay live, because people fill them in. An author can set a single chart to live, and the page then says so |

- `group` covers sum, average and count. Grouping by month or by two columns is not designed.
- An older document revision pins a change number; how long the change log must live follows from that (T4 of the concept).
- A published chart holds the values it draws. Whether its source text shows the reference only, or the values too, is for the contract.
- Boards, pages and phones were not drawn.

# Citations

- [Connected tables probe](2026-12-17-connected-tables-probe.mjs)
- [DG-574](/Roadmap/completed/DG-574-chart-owned-by-parent/item.md), [RS-42](/Research/RS-42-chart-studio-charts-as/topic.md) (decision 3: shared datasets later), [RS-44](/Research/RS-44-artifact-type-coverage/topic.md)
- Atlas: `docs/chart-format.md`, `docs/managed-platform-contract.md` ("Charts made in a document", "Publishing with a document's own charts", "Used in"), `server/managed/owned-charts.mjs`, `src/managed/charts/owned-charts.ts`, `src/spec/chart-source.mjs`
- `@elabs-ai/components-data` 6.0.0: `DataGrid`, `applyCellChanges`
