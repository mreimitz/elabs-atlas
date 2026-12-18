---
type: "Research Note"
title: "Study 9: ten testers try to break it"
description: "Five invented people in a browser and five assistants with table tools use the prototype and try to break it. They find four ways private data reached Public, two crashes and one lost column, and show what tables are worth to an assistant."
tags: ["research", "note", "RS-45"]
timestamp: "2026-12-17T21:00:00Z"
status: "review"
---

# 9. Ten testers try to break it

Date: 2026-12-17. On the owner's order, agents with different characters tested instead of people. Five used a real browser: they could only look, click and type. Three assistants used a simulated `table` tool with the rights of Bea, Ada and Eva, partly in the same workspace at the same time as a person. Two analysts answered questions from management. None could read the code.

**Agents are not people.** They read every word and do not get bored. That they managed a task proves less than that they broke something.

## The eight tasks

| Task | Ruth, Excel | Marco, Airtable | Helga, little tech | Tom, data protection | Nina, chaotic |
| --- | --- | --- | --- | --- | --- |
| 1 Status and date | yes | yes | yes | yes | yes |
| 2 Three rows in one go | slowly | slowly | **no** | slowly | yes |
| 3 Show phone and rate | yes | yes | yes | yes | yes |
| 4 Days per supplier | yes, by grouping | yes | yes, by grouping | yes | yes, by grouping |
| 5 Own list into the plan | hardly | yes | hardly | yes | yes |
| 6 Publish; say who sees what | right | right, written down afterwards | right | right | right |
| 7 Live change | yes | yes | yes | yes | yes |
| 8 New price for everyone | after a detour | yes | after a search | yes | yes |

Task 2: four ticked rows and changed one, expecting all to change. Task 5: three dragged the list onto the plan; nothing happened. The publish window was understood by all five.

## What broke

| Found | By | State in the prototype |
| --- | --- | --- |
| After publishing, private data reached Public without a question: by connecting a private table, by a chart from one, by an added-up column, by choosing a supplier that was not yet in the list | Tom, Marco, Nina | Closed. One question before anything private becomes visible, at any time |
| A chart from a private table was published, and the window said only "3 charts" | Tom | Closed. The window names it and can leave it out |
| A deleted supplier stayed public with its phone: in the list, in charts, in a fixed copy | Tom | Closed. Deleting removes it everywhere at once |
| "Leave it out" deleted the author's own column | Nina, Tom | Closed. The owner keeps the column, with a lock; others do not get it |
| Nothing could be taken back from Public | Tom | Closed. Everything that went along comes back |
| White page: a column changed to "Another table"; a column deleted that another list adds up | Marco | Closed |
| Renaming a choice set sums to zero and changed views and charts, in silence | Marco | Closed. The new name is carried through |
| A column's form was applied to the next column | Nina | Closed |
| A chart added during the review disappeared | Tom, Marco | Closed. Refused with a message, like columns |
| Delete, Ctrl+D and pasting one value skipped choice and person columns | Ruth | Closed |
| A typed new row was lost when clicking away | Helga | Closed |
| Undo changed a table that was not open, without a word | Nina | Closed. A message names the table |
| A double-click on the small square overwrote a whole column | Helga | Removed |

24 checks repeat these from a fresh start, beside the 86 older ones; all 110 pass in Chromium. Tom repeated his attacks on the first repair, closed five of eight, and found leftovers. Those are repaired too and have checks, but he has not attacked that last version.

**Held from the start:** totals after a paste of 40 messy rows, long chains of undo, dates and numbers in several formats, circles, division by zero, a colleague opening private tables, guessing hidden values by filter or sort, names such as `<b>x</b>`.

## People and assistants at the same time

- Nothing was lost: 1,500 imported rows matched the testers' own totals; 50 parallel changes to different cells all landed; of 50 to one cell, one won and 49 were told who was first.
- Half-typed text stayed in its row while others added and deleted rows. Undo took back only a person's own changes.
- **Weak:** nobody could see that someone else had changed something, or who. Sorted rows moved between looking and clicking, and once the wrong row was renamed. Not in the prototype yet; the rules are in the concept.

## The tool for assistants

Wrong calls that answered "success" were the main fault. Every rule below comes from a failure and is tried in the [simulated tool](evidence/table-tool-simulation.mjs).

1. **Unknown arguments are refused**, with the list of known ones. A small model wrote `where` instead of `filter` and got all rows as the answer.
2. Filter values are read like written values: "20.1.2027", "Bea", "4" as text.
3. `dryRun` works on every write.
4. A key for repeated calls belongs to its content. With other content it is refused.
5. A table is found by its id first, then by name, only among tables the person may open. Two with one name: refused, both named.
6. A new table inside a public document needs the same flag as a row in Public.
7. The preview of a publication lists every table, column and row count that goes along.
8. History pages inside one change, and names time and author. Text in cells is data; nothing marks it as trusted.
9. Every value with an age carries its date, also when it was used only to filter or sort.

Still open: paging that survives deleted rows, the author beside each row in `read`, a size limit for answers, undoing a column change.

## What tables are worth to an assistant

Three linked tables, 1,200 orders, planted errors, twelve questions with known answers. Ten can be answered, one cannot (quality of suppliers), one is a briefing.

| | First round, scripts allowed | Second round, as in a chat |
| --- | --- | --- |
| Full table tool | All right; about half the questions needed scripts | **All right, 20 calls, 21 KB of answers, no scripts.** One side note was off (15 missing prices, 13 of them in spending) |
| Only listing and reading rows | Numbers right with scripts; unit and definitions guessed | **Six of twelve not answered, three only in part, one wrong** (21 projects over budget instead of 17) |

What made the difference:

- **Meaning beside the data.** "Cancelled orders never count", "thousand CHF". Without it the second analyst guessed the unit and used a misleading column.
- **The tool calculates**, over links ("project.status"), between columns ("paid above due") and with conditions on totals.
- **The table states its own weaknesses**: 15 prices that are no numbers, 13 suppliers not connected, 44 payment dates in the future.
- **Every answer says what it left out and carries an address to check it.** The board briefing had a source for each number.

So the value of a table for an assistant lies less in its rows than in units, definitions, links and checks. The editor must ask for them where it costs a person nothing: a unit at a number column, one sentence about a table, one about a column.

The same data and questions are in [evidence](evidence/table-questions-data.py); one run per variant, one model.

# Citations

- [One concept](../outputs/2026-12-17-one-concept.md), which this study changes.
- [Test script](../outputs/2026-12-17-user-test.md), whose eight tasks were used.
