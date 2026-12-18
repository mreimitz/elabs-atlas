---
type: "Research Output"
title: "User tables: one concept"
description: "Tables in Atlas as one concept: edited in place like Airtable, connected to each other by an offer and one click, one home per table, rows that exist once, and publishing that moves a table instead of copying it. Joins studies of the backend, scale, governance, experience and market, after an independent attempt to break it."
tags: ["research", "output", "RS-45"]
timestamp: "2026-12-18T16:23:33Z"
status: "review"
---

# User tables: one concept

Date: 2026-12-17. Status: direction decided by the owner (section 11). Nothing is built in Atlas and no roadmap item exists.

This paper replaces the parts of `2026-12-17-user-tables-concept.md` and `2026-12-17-connected-tables.md` that it contradicts (section 12). It joins five separate studies: [links](../notes/2026-12-17-study-1-links.md), [scale](../notes/2026-12-17-study-2-scale.md), [governance](../notes/2026-12-17-study-3-governance.md), [experience](../notes/2026-12-17-study-4-experience.md) and [market](../notes/2026-12-17-study-5-market.md). A [sixth reviewer](../notes/2026-12-17-study-6-red-team.md), who had seen none of it, then tried to break the result: five findings broke the first draft. In a [second round](../notes/2026-12-17-study-7-red-team-2.md) two of the repairs failed. The fixes from both rounds are in this version; the second set was not attacked again. A [design review](../notes/2026-12-17-study-8-design.md) then found why the editor did not feel right, and it was rebuilt. Last, [ten agents](../notes/2026-12-17-study-9-break-it.md), five as people in a browser and five as assistants, tried to break it; their findings are in this version. Where the studies disagreed, this paper decides.

Marks: **VERIFIED** (run, or read in the repository), **REPORTED** (a vendor page or forum), **JUDGEMENT**. Rules without a mark are proposals.

## 1. The concept in seven sentences

1. A table is a **first-class asset**. It stands on its own in a folder, or is the child of any other asset. Either way it has **one home**, and any number of assets take their data from it without copying it.
2. **Rows exist once.** Columns, rules and views have versions; rows have a change log.
3. People **edit in place**. There is no edit mode and no edit page.
4. A column can be **connected** to another table. Atlas notices the match and offers it; a person confirms with one click. The text that was typed stays.
5. Connected and added-up values are **worked out when someone looks**, never stored, and only for people who may open the other table.
6. **Publishing a table moves it.** Publishing a document takes its tables along live, and its charts with today's numbers.
7. Whatever only the author can open goes into Public **as it is today, and only what is shown**, or it stays out.

### A table as an asset of its own

Owner ruling, 2026-12-17: a table only inside a document is not enough. It must be a first-class asset, a child of any other asset, and a standalone source for all of them.

**On its own.** Create › Table beside Document, Diagram and Story. It has its own page, address, icon and place in the folder tree, and everything an asset has: sharing, comments, history, versions of its columns, proposals, tags, search, "Used in", Trash, publishing and MCP.

**As a child.** Any asset may hold tables of its own. They are listed under it, move, are shared and go to the Trash with it, and "Move to library" makes one stand alone. It keeps its identity, so nothing that reads it breaks. Today only charts can be children, and only of documents, stories and whiteboards (VERIFIED, `server/managed/owned-charts.mjs`); this widens that rule.

*A chart inside a document:* its table is shown under the chart, but belongs to the document. People see document, chart, table; rights, moving and publishing have one owner. A second chart of the same document can use it at once.

**As a source.** Every asset that can show data asks the same question, "Use a table", with the same picker:

| Asset | What it takes from a table |
| --- | --- |
| Chart | Rows, grouped and added up |
| Document | The list itself, a view of it, a key figure in a sentence, a chart; later one document per row |
| Story, slides | The same as a document, per slide |
| Diagram | Labels, status and figures on its parts; later parts made from rows |
| Whiteboard | A view of the table, cards from rows |
| Page | Everything it shows and saves |
| Product, project | Lists such as releases, contacts or prices |
| Another table | Connected columns and sums |

All of them store the same reference (table, view or filter, grouping), read through one service, with the rights of the person looking. So one change reaches every asset, and the table can name all of them.

**Order.** The standalone table comes first, because it is what the others refer to. Then chart and document, then table to table, then story and whiteboard, then diagram, page, product and project.

## 2. The owner's questions, answered

| Question | Answer |
| --- | --- |
| How does automatic lookup to other tables work? | You paste or type supplier names. Atlas sees that they are in *Suppliers* and offers to connect the column. After that, Phone and Day rate are one switch away, and *Suppliers* can add up the days of its points |
| What is a personal table? | Not a kind. It is a table whose home is the person's Personal area, or one of their Personal documents. The path above it says so, nothing else does |
| What happens when a personal table is published? | It moves. There is one table before and one after. The Personal entry opens the same table in Public. Who wants to keep their own list chooses "A fixed copy". They can take it back at any time; Atlas first names who else uses it |
| What happens when it is published as part of another asset? | Placed in the document: it goes along and stays live (where others may change its rows today, it goes as a fixed copy, so they keep their list). Read by a chart: only the drawn numbers go. Looked up by a column: a fixed copy goes, holding only the rows in use and the columns shown |
| And when the table belongs to someone else? | If everyone who will read the document may open it: it is used where it is. Otherwise publishing stops, names the table, and offers to ask its owner |

## 3. Connected columns

| Term inside Atlas | What people read |
| --- | --- |
| Link column: an ordered list of row ids of one other table | "Connected to Suppliers" |
| Lookup | "Show more from Suppliers" |
| Rollup | "For each supplier, add up Days of its points" |
| Primary column | The first column; its value names the row elsewhere |

- **The offer** comes after a paste or import, or once a text column has five different values. It is plain matching, no model. Rules: at least five different values hit a column that is at least 98% unique, and either the names agree and 40% match exactly (60% with near matches), or they do not agree and 80% match. Mostly numeric columns need both agreement of names and 90%.
- VERIFIED on invented, messy data that was not used for tuning: 95.5% of offers right, 74% of real connections found. The obvious rule "80% of the values occur there" reached 39% and 24%.
- Tables a person may not open are never searched, and nothing hints that a match exists.
- **What does not match stays as typed and is marked.** Two rows with the same name: marked, never guessed.
- **Enter never makes a row in another table.** "Add 'Nortwind' to Suppliers" is its own line, never preselected. Unwanted rows in the other table are a known complaint about the market leader (REPORTED).
- The other table never gets a column nobody asked for. Its row panel lists the rows that point to it.
- Renaming a supplier changes nothing that has to be repaired, because cells hold ids. A cell also keeps its text as it was when connected. Who may not open the other table sees that text, so connecting never takes away what a team typed. A later choice removes the kept text, and that person then reads "Not available to you" in this cell. Erasing a row for good erases its kept names.
- A deleted supplier is marked as deleted and returns with Undo or from the Trash. Its name shows only to people who may open that Trash, or as the kept text.
- Circles are refused per column and named, as far as the person may open the tables in it. Limits: 3 tables deep, 20 in one chain. The limit stops the reader at the far end, never the owner of a table in the middle.
- A table where everyone sees only their own rows cannot be connected or added up.

## 4. Who may connect what

One test replaces a list of areas: **can everyone who may open this table also open the other one?** If yes, connect. If no, Atlas refuses or says that some people will see nothing. It names them only to someone who manages both tables. "In Public" alone is not enough, because a Public folder can be limited to chosen people (VERIFIED, folder publications).

The table shows the usual outcome; the test decides.

| From | Same document | Another document | Shared folder | My Personal area | Public |
| --- | --- | --- | --- | --- | --- |
| In a document | yes | offer "Move to library" | yes | only from a Personal document | yes |
| In Personal | yes | yes, if I may open it | yes, if I may open it | yes | yes |
| In Shared | offer the move | offer the move | yes | refused: "Move Suppliers here first" | yes |
| In Public | yes | no | fixed copy at publishing | fixed copy at publishing | yes |

A document and its Public version count as **one home**. Atlas keeps the original when it publishes (VERIFIED, DG-128); the original then shows the same live rows, **read-only**, with "This list is in Public. Open it". Otherwise someone typing in a document that says "Personal" would be publishing.

- A value shows only if the viewer may open the table it comes from. Otherwise its column says "Not available to you" once, in the header.
- **That spreads.** Everything calculated, added up, filtered, sorted, grouped or charted from such a column is not available either. A saved view that uses it opens without that filter or order and says so; saving it again keeps the parts this person cannot see. Otherwise the values could be worked out.
- Sums are all or nothing. A sum of only the readable rows would look right and be wrong.
- Counts and lists of users ("used in", "12 rows point here") cover only what this person may open.
- Every way out (export, assistants, search, notifications, change log) gives exactly what this person sees on the screen.
- Other products are weaker here (REPORTED: Dataverse, SmartSuite and Smartsheet show such values; NocoDB had two security reports in 2026).

## 5. Publishing

### A table

| Choice | What happens | Default for |
| --- | --- | --- |
| **The table itself** | Its home changes. Rows, ids and change log stay where they are; one pointer moves. What was deleted before the move (rows, columns), old values and old comments stay with the person who published | Personal |
| **A fixed copy** | Public gets today's rows, read-only, dated. The table stays | Shared, because the team would otherwise lose its list |

**Sending fixes what is approved.** Columns, fixed copies and chart numbers are taken when the request is sent. Approval publishes exactly those. Rows go on living; the reviewer sees them as they are and how many changed since, but approves the rest. Columns may be changed while the request waits; they are simply not in it. "Take it back" is always in sight.

**A form or poll is published without its table.** The table stays with its owner ([forms and polls](2026-12-17-forms-and-polls.md)). Changes to columns later go through the usual review if they can break something (section 6). Rows are never part of what is approved.

### A document

| Inside it | In Public |
| --- | --- |
| A list that belongs to the document or to the author | Live. Who may change rows is shown and can be changed there. A table from a folder goes to the folder of the document, not into it, so a second document can use it too |
| A list whose rows other people may change today (Shared, or a Personal folder shared with contributors) | A fixed copy, unless its owner chooses the move |
| A chart or key figure | Today's numbers, "As of 17 December 2026". The author sees an update icon once there are newer ones. Correcting a typo in the text does not change the numbers |
| A column that shows values of a table only the author can open | One question, answered already: **as they are today** · leave the column out · publish that table too |
| A column added up from such a table | As it is today · leave it out |
| A table of someone else that the new readers may not open | Refused, named, with "Ask Cyril" |
| Numbers that come, through any number of tables, from one the author does not own | Refused, unless that owner allowed "Others may publish numbers from this table" |

**The fixed copy for looked-up values** is a small table inside the published document: only the rows in use, only the columns shown. It is the same thing as "A fixed copy" above, so there are two mechanisms in total and not three. When its owner later connects a row that is not in it, the picker says "Also makes its Phone public" before the choice. That row carries the date on which it joined. A row nobody uses any more leaves the picker at once, and the copy at the next "Update". Other people choose among the rows it holds; another name stays as text. Fixed columns carry their date, and so does everything calculated from them. If the source itself becomes public later, Atlas offers once to use it directly.

### After publishing: one question, always

Four testers got private data into Public after the publication, because the question was asked only at publishing. Therefore one rule covers every moment:

**Whenever something that only some can open would become visible to more people, Atlas asks before it happens, names what and whose, and shows it as a fixed copy of today.** It applies to connecting a column, switching on one more column, choosing a row that is not in the copy yet, a chart, an added-up column, a new table inside a public document, and to assistants. Cancel changes nothing. The owner's yes is enough; no reviewer has to agree again.

- **Leaving out means others do not get it.** The column or chart stays with its owner, with a lock. Everything worked out from it is locked too. Atlas remembers the choice for the next publication.
- **Deleting a row takes its details out of every fixed copy, chart and published copy at once.** Where its name was typed, the text stays. Undo brings it back.
- **Take back from Public** is always possible for the owner. Everything that went along comes back with it, named before.
- **Hiding a column is a matter of the view**, never of protection. A hidden column can be read in the opened row; only the lock keeps it from others.
- While a request waits, columns and charts are fixed. A new one is refused with a message, never dropped at approval.
- The right to change rows belongs to each table. The window names every table that goes along, its columns, and who may change it.

**Afterwards.** Undo ends at a publication; taking a request back is its own action. Who deletes a table in Public sees what uses it, and it waits in the Trash like any asset. A duplicate of a document gets new tables and asks once, "with rows" or "empty". A private copy made for a proposal shows the live rows, read-only. In a folder publication a table moves with the first document that uses it, and the preview says that moves stay.

The whole dialog is one page, opens on the result, and asks at most one question per table. In the common case it asks nothing.

## 6. Rights

- The roles of folders stay as they are. A table has one setting more: **who may change rows** (only owners, people who may edit here, chosen people, everyone who can open it; all rows or only their own). It is needed because Public has no contributors today (VERIFIED, DG-134), so nobody could tick a task there.
- **Columns.** Adding a column, a choice or a view is live at once. A *connection* is not an addition: it can show more to more people, so it is an owner's decision. Removing, retyping, or changing a formula first shows what stops working; an owner decides, a contributor's change becomes a proposal. Letting more people see rows is always an owner's question.
- **Nobody can block an owner.** A column that others use can be deleted after the list of what stops; "Hide it instead" is offered first. Users the owner may not see are mentioned without a number.
- Assistants have the rights of their person. Writing rows in Public needs an explicit flag and never falls back to a copy.
- Renaming a choice carries through to rows, views, charts, sums and formulas. Changing a type first shows what stops, like deleting.
- Whoever fills in a form has a right to the form and none to the table. Rows with such answers never go to Public, totals may.
- A hidden respondent is "not shown", never "anonymous". After the first answer that promise cannot be widened.

## 7. Backend

| Part | Decision | Evidence |
| --- | --- | --- |
| Rows | One shared store in PostgreSQL. The **store has its own id and one owning table**, so a move changes one pointer | JUDGEMENT; the earlier benchmark for the store |
| Links | Ids in the cell (truth), an index table for the other direction (rebuildable) | VERIFIED on 994,550 rows and 1 million links |
| Values from other tables | Worked out when read | VERIFIED: a change that 10,000 rows look at costs 1.4 ms, against 243 ms and 6.4 MB of log if copied |
| Page of 100 rows, two tables deep | 2 ms | VERIFIED |
| Sorting by a looked-up value | 15 to 32 ms at 10,000 rows, 47 to 252 ms at 100,000 | VERIFIED, quietest of three runs |
| Adding up over 100,000 rows for a page of 100 | 38 ms; 298 ms when sorted by it | VERIFIED |
| Published numbers | **What is shown is stored**, beside the revision and not in it. All tables are read in one statement, so they fit together. Nothing points into the change log, so it can be shortened and answers can be erased | VERIFIED: right in 60 of 60; separate reads in 52 of 60. Reading a stored state of 10,000 rows 20 ms; replaying it from the log 1.5 s |
| Query settings | Whole-table queries switch off row-by-row joins and compiled code; a large import ends with `ANALYZE` | VERIFIED: 33 s became 44 ms |
| Circles | Definition saves that touch links take one common lock | VERIFIED: without it two people saved a circle |

### Size, speed and operation

| Finding | Evidence | Decision |
| --- | --- | --- |
| A row edit built like today's smallest write takes 15 round trips and about 70 ms; the whole server manages 35 to 55 a second | VERIFIED through Atlas's own store and policy, with 2.2 ms per round trip | **One guarded statement** that rechecks policy epoch, session and version: 2.8 ms, about 1,000 a second. A revoked session was refused on its next edit. Prototype |
| At 20 edits a second 2 of 6 sharing changes by other people were refused, at 30 all of them, even with a lighter edit of 11 round trips | VERIFIED; the lock is in `server/managed/postgres.mjs`, every transaction holds it | A weakness Atlas has **today**, on any busy day. Its own repair, before tables |
| The store holds at 10 million rows; mixed rows cost up to 20 times more reads than the first benchmark showed | VERIFIED | 32 partitions by table from the first day. Never an index inside the cells |
| Live updates cannot use today's event stream: off on Azure, 11 statements per open page per event, rows that can never be deleted | VERIFIED | Same browser connection, the table's own change number. 500 open grids per server (JUDGEMENT) |
| The change log is the audit for rows: who, when, old and new value | 251 bytes an edit | Kept 90 days, adjustable |
| The nightly git backup would bring back empty tables; outside Azure the guide has no database backup | follows from storing rows outside the text; the guide was read | A nightly dump of the rows, outside git, deletable |
| The limits first proposed allowed 100 GB in one table | calculated | 100,000 rows, 100 MB a table, 32 KB a row, 2 million rows a workspace on the default database |

Two people in the same row both keep their change. Two in the same cell: the first wins, the second is asked "Keep his or use mine". The default Azure database suits 50 people, is acceptable for 500 at first, and is wrong for 5,000 (JUDGEMENT).

### What an assistant gets

A table is worth more to an assistant than its rows. In a test with 1,200 orders, the assistant with the tool below answered every answerable question in 20 calls without writing code; one that could only read rows left six of twelve unanswered and got one wrong.

1. **Meaning is part of the table:** what one row is, one sentence about the table, and for a column its unit and one sentence. The editor asks for the unit where a number column is made, and offers the rest in the column's card. Nothing is mandatory.
2. **`describe` first:** meaning, units, links, ranges, and the table's own weaknesses: values that do not fit, names not connected, dates after today.
3. **`query` calculates in the database:** filter, group, add up, over links ("project.status"), between two columns ("paid above due"), with conditions on the result. Rows never have to travel to be counted.
4. **Every answer says what it left out, how old each value is, and carries an address** that opens the same question in Atlas. An assistant can cite it, and a person can check it.
5. **No wrong call answers "success".** Unknown arguments are refused with the known ones, values are read as when writing, a trial run works for every write, a repeated key belongs to its content.
6. Each row written is marked "Bea, via assistant", with the time. Text in cells is data and is handed on with its author.

The nine rules and what is open stand in [study 9](../notes/2026-12-17-study-9-break-it.md).

### Several at once

Values and typed text survived people and assistants working in one table. What was missing is seeing it: a cell changed by someone else shows their name for a moment, the opened row lists its last changes with name and time, and in a sorted or filtered view rows move only when the person asks ("3 rows changed. Show"), never under the pointer.

## 8. Experience

The prototype is the specification of the feel. Rules that decide it:

1. Nothing is dropped in silence. What does not fit stays as typed, is marked, and the message counts it.
2. A row stays where it is while someone works in it, even if the filter or the order would move it. It settles when they leave it, and Atlas says where it went.
3. Filter, order and grouping are yours until you save them for everyone.
4. Undo touches your own changes only.
5. Every cell works the same way: click selects, typing replaces, Enter opens, Tab goes on.
6. Fixed things carry a date. Live things carry nothing.
7. On a phone the table is a list of rows; one tap opens the row.
8. The words relation, lookup, rollup and field do not appear.
9. The sheet is the screen: one header, one toolbar, then rows. Tools show their state in their own button, so nothing moves.
10. Hands first: the fill handle, dragging rows and columns, ticking rows and the sum of a selection work without a menu. A change in one ticked row changes all ticked rows. A table is dragged onto a document to belong to it.
    Nothing large happens by a double-click.
11. A document shows a table through a view of its own, so it may show fewer columns. Publishing names the columns that go along unseen.

## 9. The prototype

A working page made of the real library components, with a folder tree: a Personal document with its own table and charts, and a standalone Personal table of suppliers that other assets read. New tables can be created, put into the document and taken out again. It covers sections 1, 3, 5 and 8, and can be looked at as a colleague without rights. 156 interaction steps pass in Chromium, among them the defects the reviewers and testers found.

When a source holds newer values than a published list shows, an update icon stands beside the column, as it does on charts.

It is stricter than the concept in one place: while a request waits, it locks the columns. It does not show: the surviving original, two people at once, "Ask Cyril", Shared folders, polls, and anything that needs a server. For those parts this text is the specification, not the page.

Found in the library on the way: the column resize handle covers the click target of narrow headers; `DataGrid` loops without end when its `data` array changes on every render; five component properties accept a colour of their own and can leave the theme.

## 10. What stays out of the first version

Values lent to people who cannot open the other table; links by matching text instead of ids; totals over sub-tasks; formulas across tables; sorting a large table by a formula.

## 11. Decisions

The owner decided all of them on 2026-12-17.

| # | Question | Decision |
| --- | --- | --- |
| 1 | What happens to a personal table when it is published? | It moves. A table from a Shared folder goes as a fixed copy by default |
| 2 | Charts in a published document | Keep their numbers until the author updates them. Lists, polls and forms stay live |
| 3 | May people without an editing role change rows in Public? | Yes, if the owner of the table allows it |
| 4 | Numbers from someone else's table | Only with that owner's permission |
| 5 | Changes to columns in Public | Added columns go live at once. For changes that break something the owner decides after seeing what stops |
| 6 | Erasing, history, backup | Rows and answers can be erased for good, the change history lives 90 days, rows get their own nightly backup |
| 7 | Sharing changes refused under load | Repaired now, as its own item, before tables |
| 8 | Filter, sort and group | Icons with tooltips |
| 9 | Opening a row | It slides over the sheet |
| 10 | Fill handle, tick boxes, drag grip | Become options of the elabs grid |
| 11 | A document for every row | The bet, after version one. It needs its own concept |
| 12 | Version one also gets | Several links in one cell; formulas with conditions, dates and text; colour by condition |
| 13 | Version two | Calendar, files and pictures in a row, automatic messages |
| 14 | Next step | Agents with different characters instead of people try to break it, with assistants among them: done, [study 9](../notes/2026-12-17-study-9-break-it.md) |
| 15 | Is the owner's yes enough when private data becomes visible after publishing? | Yes. Atlas asks each time and shows a fixed copy |
| 16 | Is "show" or "leave out" preselected for private values? | Neither. The person must choose |
| 17 | What packs several tables? | A workbook, beside tables in documents. [Details](2026-12-17-create-templates-workbooks.md) |
| 18 | Which templates? | Six from Atlas, and your own |
| 19 | Does a table from a template start with rows? | No, empty. Examples by choice |
| 20 | Are workbooks part of version one? | Yes |
| 21 | Publish a form without its table | Yes. [Details](2026-12-17-forms-and-polls.md) |
| 22 | Rows with answers in Public later | Never, only totals |
| 23 | Forms in the Create window | Their own type, Form |
| 24 | Hide the names of those who answer | Possible, chosen before publishing; names shown by default |
| 25 | Forms and polls in version one | Yes |
| 26 | What goes into a file? | One plan for every format; what stays out is named |
| 27 | May people let in download a copy? | Yes, unless the owner switches it off |
| 28 | Excel with values or with formulas? | Values and an About sheet |
| 29 | "Only for us" columns | Yes, the table counterpart of internal parts |
| 30 | Rights of a table in a Shared folder | The folder's roles, widened by the table's own setting |
| 31 | Two people in one cell | The first counts, the second is asked |
| 32 | Show who is here | Yes, in the top right as on every other asset; which cell someone is in comes later, with real-time collaboration |
| 33 | Working offline | Not in version one |
| 34 | Formula language | Revised 2026-12-18: Excel syntax and functions, one language and engine for all Atlas assets (DG-596) |
| 35 | Row-order functions in tables | Not in tables |
| 36 | Colours | Four meanings from the theme plus a palette of the theme's chart colours; no free colours |
| 37 | An Excel file: workbook or document? | Atlas asks |
| 38 | Compare imported results with the file | Always, differences shown |
| 39 | Formulas Atlas cannot translate | Kept as values, marked, listed |
| 40 | Importing the same file again | Update after showing the changes; after version one |
| 41 | Size of a table | 1,000,000 rows, 200 columns |
| 42 | Restore a table to a moment | Yes, within the 90 days |
| 43 | Tables on story slides and whiteboards in version one | Documents, stories and whiteboards in version one |
| 44 | Chart data as a table | Moved automatically: every chart's own rows become a table the chart reads |
| 45 | Respondents outside the organization | Later, with sharing with outsiders for all assets |
| 46 | Live changes without the event outbox | A stream of its own per table |
| 47 | How a formula names a column | `{Column}`; the whole column through `ALLROWS` |
| 48 | Existing chart formulas | Converted automatically, with proof of equal results |
| 49 | Calculations in documents, stories and whiteboards | Part of DG-596 |

All decisions are taken (owner, 2026-12-18); the questions are in the papers of 2026-12-18 listed in the [topic](../topic.md).

**What decision 12 changes.** Sections 3 to 8 were written and measured for one link per cell. With several links, a lookup can return several values: text is listed, numbers offer a sum, and a calculation uses the sum. "Add up" counts a row once for each supplier it names, so the totals of all suppliers can exceed the total of the list; the column says so. Colours come from the theme only. A colour or formula that reads a column someone may not open follows the rule of section 4: it is not available to them. None of this is in the prototype, and the speed with several links is not measured. The contract settles both.

## 12. What this changes in the earlier papers

| Earlier | Now |
| --- | --- |
| A table has a view page and an edit page | One page |
| Links between tables come later | Row ids, first column and link index belong to the first contract |
| A column in use cannot be removed | The owner decides after seeing the list |
| Publishing pins one change number; old revisions too | What is shown is stored. Drafts and old revisions follow the live table |
| Live updates use the existing event stream | They use the same connection, but not its event table |
| Publishing makes a Public copy of a table | The table moves |
| Hidden users are counted | Said without a number |
| "Contributors add rows" | The setting "who may change rows" |

It also needs three changes to rules Atlas has today: lists in a published document are live and marked by having no date (`PRODUCT.md`, principles 1 and 3); readers may gain the right to change rows in Public (DG-134); erasing an answer for good would be the first permanent deletion (N8, G-RETENTION).

## 13. Not proven

- **People.** Agents have tried it, people have not. A [script for five people](2026-12-17-user-test.md) is ready. All five agents changed the price in the right place; two searched for the step that shows it to everyone, before and after the icon was added.
- **Assistants.** The tool is a simulation on the page's own data: one process, invented tables, one run per variant. Whether the calculations are fast enough in PostgreSQL over links was measured only in part (section 7).
- **Azure.** All times come from two shared cores. Ratios should hold, times will not.
- The guarded statement exists for one kind of edit. The full rights decision without the shared lock, needed for large polls, is not built.
- Live updates with real rights, two servers, lookups under the same load as edits, three tables deep, and sorting by a formula were not measured.
- The offer to connect was tested on invented tables only. The prototype uses a simpler rule than section 3.
- Facts about other products come from their help pages and forums. None was tried.

# Citations

- [Links, lookups and rollups](../notes/2026-12-17-study-1-links.md)
- [Scale, consistency and operations](../notes/2026-12-17-study-2-scale.md)
- [Governance](../notes/2026-12-17-study-3-governance.md)
- [Experience](../notes/2026-12-17-study-4-experience.md)
- [Market facts](../notes/2026-12-17-study-5-market.md)
- [Attempt to break it](../notes/2026-12-17-study-6-red-team.md)
- [Design validation](../notes/2026-12-17-study-8-design.md)
- [Test with five people](2026-12-17-user-test.md)
- [Ten testers try to break it](../notes/2026-12-17-study-9-break-it.md)
- [The Create window, templates and workbooks](2026-12-17-create-templates-workbooks.md)
- [Forms and polls](2026-12-17-forms-and-polls.md)
- [DG-582](/Roadmap/completed/DG-582-sharing-changes-turn-under-load/item.md), the repair of decision 7
