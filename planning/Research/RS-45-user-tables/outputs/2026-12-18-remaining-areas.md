---
type: "Research Output"
title: "User tables: short concepts for the remaining areas"
description: "Large tables, history and recovery, notifications, tables in stories and whiteboards, assistants and administration: what each needs, a proposal and the open questions, so the contract has no blind spots."
tags: ["research", "output", "RS-45"]
timestamp: "2026-12-18T03:00:00Z"
status: "review"
---

# User tables: short concepts for the remaining areas

One short concept per area, as the owner asked on 2026-12-18. None is built in the prototype.

## 1. Large tables

- **Proposal:** a table holds up to 100,000 rows and 200 columns in version one; a workbook up to 20 tables. The grid draws only the rows on screen; sorting, filtering and sums run in the database, never in the browser; a sort by a formula is stored with the view and worked out when the rows change.
- **Import:** rows arrive in pages; the window shows progress and can be stopped. Past the limit Atlas says how many rows stay out.
- **Limits per organization** are an operator setting, like the existing ones.
- **To measure before the contract:** a lookup over 100,000 rows under edits, and a sort by a formula (both open in study 2).

## 2. History and recovery

- **Rows:** every change is kept 90 days (decision 6), with person, time and old value. The opened row shows them; "Restore" brings back one cell, one row or the table as it was at a moment.
- **Columns and views** are part of the table's revisions, as for every asset, kept as long as Atlas keeps revisions today.
- **Deleted tables and workbooks** wait in the Trash like any asset; restoring brings back their connections where the other tables still exist, otherwise the names as text.
- **Answers erased for good** (decision 6) leave no history; this is the first permanent deletion in Atlas and waits for gate G-RETENTION.

## 3. Notifications

Through the existing inbox and its rules (no values in a notice, only names and links):

| Who | When |
| --- | --- |
| Owner of a form | New answers, grouped per hour; the form closes |
| Anyone | Mentioned in a comment on a row; a row assigned to them (a person column marked "notify") |
| People who follow a table | A column removed or retyped |

Automatic messages to outsiders remain version two (decision 13).

## 4. Tables in other assets

| Asset | Proposal |
| --- | --- |
| Document | As decided: a table placed in it, live; charts from it fixed when published |
| Story | A slide shows a table's view, fixed at publishing like a chart; a step can highlight rows |
| Whiteboard | A card shows a table's view and opens it; no editing on the board |
| Chart | Its Data tab can read a table instead of its own rows; existing charts keep their rows, and "Make this a table" moves them out |
| Diagram | A node can show a value from a row (for example the owner of an application), as a later step |

## 5. Assistants

Every capability reaches the hosted MCP endpoint in the same roadmap item (owner decision 2026-11-08). For tables that means: `describe` and `query` for tables and workbooks (study 9), writing rows with a trial run, forms (describe, answer, read one's own answer), downloads as a plan without a file, and the import window as a trial run that returns the plan and the comparison. An assistant acts with its person's rights; a form's respondent never gets the table.

## 6. Administration

- **Limits:** rows, tables, file size, as operator settings.
- **Records:** every download and every import is recorded like other exports (owner-readable only by operators, as today).
- **Templates and forms for everyone** go through review (decisions 18 and 21).
- **A leaver:** their tables follow the existing owner handover; their answers stay under their name; an administrator can export or erase one person's answers, seeing counts, never content.

## 7. Open questions for the owner

| # | Question | Decision |
| --- | --- | --- |
| 41 | Size of a table in version one | 100,000 rows, 200 columns |
| 42 | Restore a table to a moment | Decided 2026-12-18: Yes, within the 90 days |
| 43 | Tables on story slides and whiteboards in version one | Decided 2026-12-18: Documents, stories and whiteboards in version one |
| 44 | Chart data as a table | Decided 2026-12-18: Moved automatically: every chart's own rows become a table the chart reads |

# Citations

- [Scale, consistency and operations](../notes/2026-12-17-study-2-scale.md)
- [Governance](../notes/2026-12-17-study-3-governance.md)
- [Ten testers try to break it](../notes/2026-12-17-study-9-break-it.md)
- [One concept](2026-12-17-one-concept.md)
- [Hosted MCP](../../../../docs/managed-mcp.md)
