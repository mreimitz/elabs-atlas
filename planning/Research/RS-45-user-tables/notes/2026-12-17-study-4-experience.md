---
type: "Research Note"
title: "Study 4: experience"
description: "Fifteen rules from complaints about other products, the words and steps of connecting and publishing, and a review of the first prototype."
tags: ["research", "note", "RS-45"]
timestamp: "2026-12-17T17:50:00Z"
status: "review"
---

# 4. The experience around tables

Date: 2026-12-17. Atlas read at commit c82d733f84. Marks: **VERIFIED** (I read the file or ran it), **REPORTED** (a page or forum says so; I read it through a page reader), **JUDGEMENT**. Unmarked design rules are proposals. I used agent 3's governance paper and say where I differ.

## 1. Verdict

1. **People never set up a link. They type or paste a name, and Atlas notices.** One quiet offer per column, one click, undo gives back exactly what was typed. Typing a name never creates a row elsewhere.
2. **One table, one page, one place.** No edit page beside the view page, no "personal table" as a kind. Where a table lies is said by the path above it and nothing else.
3. **"The table moves" is the easiest publishing model to understand**, then "a fixed copy", then "answers start empty", which people only expect for polls and forms. For this to stay true, the person must never meet two entries for one list afterwards (section 4).
4. **Publishing asks at most one question per table, usually none.** The default for a looked-up private table should be "keep today's values", not "publish that table too". Here I differ from agent 3.
5. **The prototype's editing is the right base, but it is not safe yet.** One pasted American date empties the whole screen, changing a type empties a column without a word, and on a phone seven of eight columns cannot be reached (section 11). These matter more than any new feature.

## 2. What people love and hate: 15 rules

People praise Airtable for ease of use, flexibility and its views ([Product Hunt](https://www.producthunt.com/products/airtable/reviews?page=2)). The complaints are more useful. All REPORTED.

| # | What goes wrong elsewhere | Rule for Atlas |
| --- | --- | --- |
| 1 | Mistyped names silently become rows in the linked table, and no setting stops it ([Airtable](https://community.airtable.com/t/how-to-stop-creating-new-records-automatically-in-linked-table/24367/7)) | Enter never creates a row elsewhere. "Add to Suppliers" is its own entry, last, never preselected |
| 2 | A mirror column appears in the other table, possibly hidden, and people build a second one ([Airtable](https://community.airtable.com/other-questions-13/the-confusion-of-linking-tables-7799)) | Never add a column nobody asked for. The other side shows in the row panel |
| 3 | "Link" is taken to mean "these two columns match" ([Airtable](https://community.airtable.com/other-questions-13/linked-fields-linking-wrong-field-8964), [Baserow](https://community.baserow.io/t/why-is-linking-joining-tables-so-complicated/11206)) | Build on that idea: matching values are how a connection begins |
| 4 | A pasted name containing commas splits into three ([Airtable](https://community.airtable.com/t5/other-questions/pasting-new-record-with-linked-field-doesn-t-work-as-expected/m-p/28071)) | Match the whole cell first; split only if every piece matches |
| 5 | Lookup cells suddenly needed the mouse; a two-minute job took five to ten ([SharePoint](https://techcommunity.microsoft.com/discussions/sharepoint_general/behavior-change-to-look-up-fields-in-sharepoint-list-quick-edit-view/985398/replies/995774)) | Every cell kind: type, Enter, next |
| 6 | Guests open a page and find its list empty, because the source was not shared ([tutorial](https://matthiasfrank.de/en/share-part-of-a-notion-database/), [Notion](https://www.notion.com/help/data-sources-and-linked-databases)) | Tell the author before sharing; tell the reader "Not available to you", never "0 rows" |
| 7 | Filters are mistaken for protection; everything could still be taken out ([tutorial](https://matthiasfrank.de/en/share-part-of-a-notion-database/), [Coda](https://connect.superhuman.com/t/data-from-synced-doc-not-showing-bug-or-fearure/54497)) | Publishing names the hidden columns that go along |
| 8 | A colleague's filter changes your screen while you work ([Airtable](https://community.airtable.com/other-questions-13/help-with-query-on-collaboration-9927)) | Filter and sort are yours until you press "Save for everyone" |
| 9 | Undo removes another person's entry ([Excel](https://learn.microsoft.com/en-us/answers/questions/5177880/excel-workbook-open-by-multiple-users-has-random-u)) | Undo touches your own changes only |
| 10 | A column behind 4,000 entries is deleted by accident; "Delete" sits beside "Hide" ([Airtable](https://community.airtable.com/legacy-product-ideas-75/field-lock-to-avoid-delete-41576)) | Say what uses it first; Delete stands apart; 30 days to restore |
| 11 | Phone edits are lost or arrive hours later ([Airtable](https://community.airtable.com/product-discussions-71/will-airtable-ever-make-the-mobile-apps-functional-47388)) | An unsaved cell shows that it is unsaved |
| 12 | Copies between documents are fragile: renames do not arrive, a broken source loads for ever ([Coda](https://connect.superhuman.com/t/cross-docs-delicate-flowers-and-major-blockers/22884)) | One table read in many places. Every wait ends in an answer |
| 13 | No visible focus, wrong reading order, tick boxes announced as pictures ([Wisconsin](https://kb.wisc.edu/136037)) | A real grid for screen readers, tested, not assumed |
| 14 | Busy pages with many tables, and sorting on computed columns, slow everything ([Notion](https://www.notion.com/help/optimize-database-load-times-and-performance)) | Rows come by pages; only tables in sight load |
| 15 | Editing in a dialog hides the neighbouring rows people compare with ([NN/g](https://www.nngroup.com/articles/data-tables/)) | A row opens in the side panel |

Two studies agree. In one, most of 14 people managed a first manual join, liked automatic ones, and stumbled over *at which level a sum belongs* ([SIEUFERD](https://people.csail.mit.edu/karger/Papers/sieuferd.pdf)). So Atlas asks for a sum as a sentence that names the level: "For each supplier, add up Amount". In the other, Excel users mostly filtered and hardly sorted ([Related Worksheets](https://www.slideshare.net/eirikbakke/related-worksheets)).

## 3. Connecting, without the word "link"

The interface says **connect**. "Link" already means a web or asset link in Atlas. *Relation, lookup, rollup* and *field* never appear.

**When Atlas offers it.** Plain exact matching, no model: same text after trimming, ignoring case, against the first column of tables *this person may open*. Same document first, then same folder, then recent. Conditions: at least three different values and four of five match, or fewer if the column's name is the table's name. One offer at a time, only after the cell is finished.

| Step | What happens | Exact words |
| --- | --- | --- |
| Bea types "North" in Orders › Supplier (text) | A small list under the cell: one match. **Enter keeps what she typed.** `↓` then Enter takes the match | "Northwind · in Suppliers" |
| She pastes 40 names | The paste message carries the offer. It stays until her next edit | "40 rows pasted. 38 names are in Suppliers." **Connect** · Undo |
| She ignores it | The message goes. A small icon with a tooltip stays in the column header. No banner, no badge | Tooltip: "38 of 40 names are in Suppliers" |
| She opens it | Card at the header with the two misfits shown | "Connect Supplier to Suppliers? You can then show more about each one, such as Price." **Connect** · ✕ |
| She connects | 38 connect. 2 stay as typed, with a "?" icon | "Connected. 2 names are not in Suppliers." Show · Undo |
| `Mod Z` | Column is text again, letter for letter | none |
| ✕ | Never again for this column and table. After three in a row, Atlas stops offering for this table | Tooltip on ✕: "Don't ask again here" |
| Never at all | Settings › Editing | "Suggest connections between tables" |

By hand: column menu › Edit column › type **From another table**, then the existing reference picker, showing tables only.

**A connected cell** is ordinary text with a small table icon in the column header. Chips stay for choices, avatars for people.

| Action | Result |
| --- | --- |
| Click, arrows, Tab | Selects, like any cell |
| Type or Enter | List of suppliers with a second column to tell them apart ("Northwind · Zurich"). Enter takes the marked one, Tab takes it and moves right, Esc leaves it |
| Rest the pointer half a second | Card: the first five filled columns, and Open |
| `Mod Enter` | Opens the supplier in the same side panel, with Back to the order. Never a second panel |
| Space | Opens *this* row, as everywhere |
| `Delete` | Empties the cell; the supplier stays |

**Show the price, too.** Menu on Supplier › **Show more from Suppliers**: its columns with switches. Price appears to the right. Shorter: press `+` and type "Price"; the first suggestion is "Price, from Suppliers". Typing into such a cell opens a one-line note: "Price comes from Suppliers." **Open Northwind**.

**Count and sum.** In Suppliers, `+` › **Add up from Orders**, offered only because Orders points here:

> For each supplier, **add up** ▾ **Amount** ▾ of its orders ▾
> First row: Northwind, 12,400

First choice: count, add up, average, smallest, largest, latest date, list. Last choice: "of its orders", or "only where Status is Open". The preview is the lesson. The row panel of Northwind shows "Orders (12)" by itself, without any column.

| Case | What the cell does | Way out |
| --- | --- | --- |
| No match | Keeps the text, "?" icon. Counts as empty in sums | List: "Did you mean Northwind?", then last "Add 'Nortwind' to Suppliers" |
| Two matches | Pasted: keeps the text, icon "2". Never picks one | Enter lists both with their second column |
| Supplier renamed | New name everywhere | none needed |
| Supplier in the Trash | "Northwind, deleted", while the reader may read Trash of it; else "Deleted" | Panel: Restore, or choose another |
| Reader may not open Suppliers | Said once in the header, "Not available to you" (the words Atlas uses today, VERIFIED `asset-access.ts`). Cells show a lock icon, and screen readers hear the words | Ask the table's owner, if the reader may know who that is |
| A sum needs rows the reader may not see | Same; never a partial sum | same |
| Shared table connects to a Personal one | Asked when connecting: "Only you can open Prices. Others will see 'Not available to you'." **Move Prices here** · Connect anyway | Can be changed later |

## 4. Where tables live, and what they are called

| Table is | Where it shows | Told apart by | Called |
| --- | --- | --- | --- |
| In a document | Under the document in the sidebar, beside its charts | Path: `Personal › Rollout plan › Risks` | "a table in Rollout plan" |
| In Personal | Personal tree | Path | "Price list" |
| In Shared or Public | Folder tree | Path | "Price list" |

No badge, lock or coloured word. Icon: the one table icon everywhere. The sidebar opens a document to one flat list of what it owns, hidden when there is nothing.

**Moving.** "Move to…" and dragging work as for any asset. From a document: "Move to library" (existing words). If someone picks a document's table from another asset, the picker asks once: "Risks is in Rollout plan. To use it here too, it moves to the folder Northwind rollout. Cyril and 4 others can then open it." **Move and use** · Cancel. If moving *takes away* access (agent 3, conflict 2), the sentence says so: "Eva can no longer open it. Share it with her too ☑".

**After publishing, one entry.** Agent 3 keeps the Personal table as a draft of the columns, showing live rows read-only with "Open the live list". In the data model, fine. On screen it is the trap: two entries with one name, one of which refuses typing. Instead, the Personal entry *opens the one live table*, with its path (`Public › Sales › Price list`). Column changes happen there, under the same rules. The separate draft only appears when there is something in it: a breaking change waiting for approval. In the sidebar the moved table stays where Bea left it for 30 days as a shortcut (arrow on the icon, tooltip "Now in Public › Sales"), then goes.

## 5. Publishing: the one dialog

It is today's "Publish to Public" dialog with its Review step (VERIFIED: `proposals.tsx`, `publish-steps.tsx`), not a new one. One change: it opens **on Review** when a matching Public folder is known, with "Change" beside the folder. Today it opens on Where. The button is "Send for review", or "Publish" for someone who may approve their own.

**Easy case, nothing to decide**

> **Publish table to Public**
> "Price list" moves to **Public › Sales** with its 128 rows. Everyone signed in can read it. Only you can change it.
> *Includes 2 columns you have hidden here: Cost, Supplier note.* (only if true)
> Reviewed by Cyril Frei. Until he approves, nothing changes.
> Cancel · **Send for review**

Folder, readers, "who may change rows" and "how it goes" stand as facts, each with the existing Change. "How it goes" offers **The table itself** and **A fixed copy** ("Your table stays here. Public changes only when you publish again."). Nobody has to open it.

**Easy case, a document**

> **Publish document to Public**
> "Rollout plan" goes to **Public › Projects** with everything in it. Everyone signed in can read it.
> **Risks** stays live: you and Cyril go on changing it there.
> **2 charts** show the numbers of today, 17 December.
> Cancel · **Send for review**

**One question: test answers.** The question is the only control, and it is already answered.

> **Release poll** starts empty for everyone. 5 answers so far, 3 from others, are kept for you as "Release poll, before publishing". *Start empty* ☑

For a poll in a *Shared* folder the sentence is: "The 41 answers stay with your team. Public shows the totals." Change: "Start a new poll".

**One question: a linked table that is not public**

> Risks shows **Phone** from **Contacts**, which only you can open.
> ● Show the phone numbers as they are today
> ○ Leave Phone out
> ○ Publish Contacts too. Everyone would see all 212 contacts.

Agent 3's default is the third. I recommend the first: it shows readers what the author sees on the page and nothing more, and it is the only answer that is safe when the person just clicks on. The number in the third line does the warning. If nothing private is *seen*, there is no question.

**Refused, with a way out**

> **"Rollout plan" cannot go to Public yet**
> It shows the table **Suppliers**. It belongs to Cyril Frei and is not in Public.
> **Ask Cyril** · Show me where
> *Or remove the column Supplier, then publish again.*

Ask puts one entry in Cyril's inbox ("Bea would like to publish Rollout plan. It needs your table Suppliers in Public." Publish… · Not now) and tells Bea when he answers. If Bea may not even open the table: "It shows a table you cannot open. Remove it, or ask the person who added it." No name. Several blockers come in one list, never one after the other.

**The second time**

> **Publish changes to Public**
> Text changed. Risks: 1 new column, **Priority**. Its rows are already live.
> Charts show 3 December. *Update them to today* ☐
> Cancel · **Send for review**

Rows are never listed as a change. The switch stays off, so fixing a typo cannot change the figures.

| Model | What people will think | Verdict |
| --- | --- | --- |
| The table moves | "It is over there now." Like moving a file | Easiest. Default from Personal |
| A fixed copy | "Like a PDF." Then: "Why is it old?" "As of" answers that | Second. Default from Shared |
| Answers start empty | Natural for a poll, alarming for a list | Only polls and forms, always with where the old answers went |
| Copy that goes its own way | "Which one is right?" | Never offered |

## 6. Who may change what

**One place: Access.** For a table the dialog gets one more choice under General access: **Who may change rows**: Only owners · People who can edit here · Chosen people · Everyone who can open it. With the last, a second line: "All rows" or "Only rows they added". A poll shows "Who may answer" and "Who sees results" instead. Nothing about this on the page itself.

**How a reader notices.** Through what is there, not through a notice.

| May | Sees |
| --- | --- |
| Only read | No "Add" line, no `+` column. Selecting, copying, filtering and opening work |
| Add | The "Add" line. Own rows behave as editable |
| Change all rows | Everything |

Typing in a cell one may not change never does nothing. A short note at the cell: "Ada added this row. You can change rows you added." or "Bea and Cyril change this table." with **Suggest changes** where Atlas offers it.

**Two people**

| Moment | What I see |
| --- | --- |
| Cyril is in a cell | His avatar at the cell's corner, no lock |
| His change arrives elsewhere | Value changes, soft tint for one second; none with reduced motion |
| His change arrives in the cell *I am typing in* | My text stays. Under it: "Cyril just wrote 8." Enter keeps mine, Esc takes his. His value stays in the row's history |
| Rows are added, or sorting would move a row | Nothing moves while my cursor is in the table. Order settles when I leave the row or press the icon "3 changes" that takes the place of the row count |
| My change takes a row out of the filter | The row stays, faded, until I leave it. Then: "Moved out of 'Still open'." Show · Undo |

**Live or fixed.** Mark only the fixed: "As of 3 December 2026" in the chart's caption. Live lists say nothing; a mark on both would be the same state twice. For the author, an icon beside the date, tooltip "Newer numbers. Update".

## 7. The first minute

| From | Steps | What is there |
| --- | --- | --- |
| Blank | Create › Table | The table itself, one column "Name", cursor in the add line: "Type the first one, or paste a list" |
| Paste | Paste anywhere on the empty table | First line becomes headings if it looks like headings; message "12 rows. First line used as names." Not a heading? |
| Excel, CSV | Drop on Create, a folder or the table | Review only if something is unclear (section 10) |
| Chart | Data tab › "Open as a table" | Same rows; the chart goes on reading them |
| Document | `/table`, `/list`, `/poll`, `/form` | In the text at once, cursor in it. No dialog, no name asked; the name comes from the heading above |
| Assistant | It calls the `table` tool and gives the address | The table in Personal or in the named document. One step in history, one undo: "Claude for Bea added 12 rows" |

In the slash menu these must **replace** today's "Data table" and the alias "table" of Document block (VERIFIED, `document-tools.tsx`). Otherwise `/table` offers three different tables. A Markdown table stays as text and offers "Turn into a table" in its menu.

Starters, six, with three example rows that vanish on the first edit: To-do list, Risks, Decisions, Contacts, Inventory, Sign-up. Empty states are one line in the place where the content will be. A filter with no hits says: "No rows match. 14 hidden by the filter." Clear filter.

## 8. Views

- **Yours until saved.** Change a filter and only you see it. "Only you see this" with Save for everyone, Keep as my view, and Back. Contributors see all three; readers see the last two.
- **Shared views first, then yours**, in the same switch in the asset bar. Yours carry a person icon with the tooltip "Only you". More than four fold into "More".
- **In a document** the placed table shows one view. Its menu: View ▾, Rows shown (10, 25, all), Open. The author's filter is fixed for readers; if it hides rows, the foot says "11 of 14 rows" and opens the table.
- A placed view that is deleted falls back to the first view; the author's menu says so. Documents that use a view count as its users: deleting it names them.

## 9. Phone, accessibility, size, network, undo

**Phone.** Under 640 px the grid becomes a list of rows: name, then up to three values, tap opens the row full width with large fields and Previous and Next. "As a grid" is one tap away, with only the *name column* frozen, at 45% of the width at most. Controls are 44 px. Adding a row and answering a poll are the two jobs that must be perfect.

**Keyboard.** The whole map follows the [W3C grid pattern](https://www.w3.org/WAI/ARIA/apg/patterns/grid).

| Key | Does |
| --- | --- |
| Arrows, Home, End, Page keys, with `Mod` to the edge | Move. One Tab stop for the whole table |
| Letters, Enter, F2 | Write: letters replace, Enter and F2 continue |
| Enter / Tab while writing | Save and go down / right |
| Esc | List, then text, then range, then out of the table. Only then Atlas's own Esc |
| Space / `Mod Enter` / `Shift Enter` | Open this row / open the connected row / new row below |
| Enter on a column header | Its menu |

**A conflict with Atlas.** The shell listens for single letters: `E` Edit, `P` Present, `C` comment, `/` search. It skips text fields, not grids (VERIFIED, `keymap.ts`; the effect was not run). On a cell that takes no typing, a reader's "E" would change the mode. The grid must own its letters, also when it refuses them. The `E` shortcut has no meaning for a table.

**Screen readers.** Table named; name column announced as row header; total row count; calculated and forbidden cells announced as read-only; changes by others summed up at most every ten seconds ("3 rows changed"). No meaning by colour: choices carry their word, a fixed copy its date.

**Large.** Up to 100,000 rows with no pages to click: rows load while scrolling, headings and the add line always in sight, count and sums from the server. Sorting by a column that comes from another table may take a moment (agent 1 measured medians up to 0.7 seconds at 100,000 rows); the old order stays until the new one is ready.

**Slow or no network.** A cell takes the value at once. After one second without an answer it shows a small clock icon; refused, it returns to the old value with the reason and my text offered back. Offline: one line in the asset bar where Atlas shows "Not saved" today; cells stay editable for what is loaded.

**Undo.** Mine only, per table, 200 steps. If someone changed the cell since: "Cyril changed this after you. Nothing undone." In a document, where the cursor is decides: table or text. "Undo" in a message always undoes *that* action.

## 10. Moments of trust

| Moment | Exact words |
| --- | --- |
| Delete a column others use | "**Delete Days?** 2 charts and 1 calculation stop working: Days by status, Weight by area, Weight." **Hide it instead** · Delete anyway. Owner only. Filters, boards and forms count as uses |
| Delete an unused column | No question. "Cost deleted" Undo. Then 30 days in the table's menu: Deleted columns |
| Change a type | Shown before it happens: "14 values do not fit Number. They stay as they are, marked, and are left out of sums." **Change** · Show them |
| Remove a choice in use | "3 rows are Done. Change them to:" [None ▾] |
| Delete a table others read | Same form as a column, naming what reads it, then "Also used in places you cannot open." when true. **Move to Trash**. Readers there see "Withdrawn", as for other parts today |
| Import with problems | Everything comes in. "412 rows. 9 values were unclear and are marked." **Show them** · Undo. Dates that could be read both ways get one question with an example: "Is 03/04 the 3rd of April or March 4th?" |

Nothing is dropped in silence, anywhere: if something did not fit, the message says what and where.

## 11. The prototype: what I found

Build of 16:45 (`editor.jsx` 46526c3f). Probes: `4-probe/usability.mjs`, `4-probe/parse.mjs`. All VERIFIED in Chromium unless noted. The file changed while I worked; two faults (a header covered by the resize handle, an old Undo reversing the wrong step) were fixed meanwhile.

**Must not survive**

| # | Fault | Remedy |
| --- | --- | --- |
| 1 | Pasting `12/31/2027` into Due **empties the whole app** ("Invalid time value"): month 31 is stored | Check the date exists; never format without a guard |
| 2 | Changing Point to Number **empties all 14 cells, no message** | Keep, mark, warn first |
| 3 | Phone, 390 px: number, name and `+` column are frozen and fill the width. **The other seven columns can never be seen** | Section 9 |
| 4 | Pasting "Zoe", "about 3" and a wrong date says only **"1 rows added"** | Say what did not fit; also fix "1 rows" |
| 5 | Ordinary text is quietly misread: `1.234,56` becomes 1.234, `1.200` becomes 1.2, "3-4" becomes 3, "Phase 2" becomes 1 February 2001, "maybe" becomes No, "A" becomes Ada Lindt | Read numbers by the table's language; accept only the whole text; a person only on a single match |
| 6 | Removing the choice Done keeps the rows but **hides 3 of 14** in Board and in groups, while the count says 14 | Ask (section 10); always draw leftovers under their old name |

**Hurts every day**

| # | Fault | Remedy |
| --- | --- | --- |
| 7 | Pasting "done" makes a second choice beside "Done" | Compare without case |
| 8 | `Delete` empties text, numbers and dates, not choices or people | All of them |
| 9 | Setting a row to Done in "Still open": it vanishes, focus falls to the page, no message | Section 6 |
| 10 | A row added during a search is invisible, unsaid | Keep it in sight until the search changes |
| 11 | In a sorted view an edited row jumps at once (6th to 14th place) | Settle on leaving the row |
| 12 | Tab in a choice list saves but stays in the cell | Move right |
| 13 | Deleting Owner, which the Board groups by, is allowed; the Board is then empty | Views count as uses |
| 14 | On 314 rows, headings, tools and the add line scroll away | Keep all three in sight |
| 15 | One click beside the column card throws away the half-made column | Keep the draft until Cancel |

**Access**

| # | Fault |
| --- | --- |
| 16 | Column menus cannot be opened by keyboard: focus reaches the header, Enter and Alt-Down do nothing |
| 17 | The grid has no name, no row headers and marks no cell read-only |
| 18 | The ✕ that removes a filter is a picture inside a button; keyboard users cannot reach it (read in the source) |
| 19 | The "open row" icon appears only under a mouse. After a tap it stays hidden |

**Fit with Atlas (JUDGEMENT).** "Connections" does what "Used in" does today; keep the name "Used in" and extend it. Undo and Redo buttons are fine in the bar, but the last message's Undo lives four seconds, so a deleted row also needs a way back later. "Add a point" is a good trick: the add line uses the first column's name.

## 12. Ten interactions that decide it

Each test: under a minute, a person who has never seen it, no help.

| # | Interaction | Passes when |
| --- | --- | --- |
| 1 | Make a list from nothing | Within 30 s there are three rows with an owner each |
| 2 | Paste 20 messy rows from Excel | Every value is either right or visibly marked, and the person can say which |
| 3 | Connect names | After pasting supplier names, the person has the price beside each within 45 s, and Suppliers has no new row |
| 4 | Keyboard only | Fill one row of every column type without touching the mouse, then open a column's menu |
| 5 | Two people, one cell | Both type at once. Neither loses text, and each can say what the cell holds and why |
| 6 | Undo after a colleague | Bea edits, Cyril edits, Bea presses undo three times. Cyril's value is untouched |
| 7 | Publish a document with a list and two charts | One click after the menu. Asked "what will happen?", the person answers correctly: the list stays live, charts stay at today |
| 8 | Find the list after publishing | Asked to change one price, the person does it in the right place at the first try |
| 9 | Delete a column that a chart uses | The person names the chart before deciding |
| 10 | Phone | Tick a task and read its due date on a 390 px screen within 15 s |

Test 8 is the most important: the publishing model rests on it. Try it with five people before building (agent 3 asks for the same).

## 13. Contradictions found

1. The connected-tables paper has a table *view page* and *edit page*. That is an edit mode, which owner decision 5 rules out. One page; only column changes that break something go through review.
2. Its "a used column is refused" and agent 3's "preview, owner may go on" differ. I follow agent 3. The prototype still refuses.
3. Tables in a document are left out of lists and search, if they copy DG-574. People will look for "Risks" by name: search must find it and say "in Rollout plan".
4. Agent 3's "Live" mark beside lists conflicts with "never show the same state twice". Mark only the fixed.
5. Publishing today makes a Public copy and keeps the Personal original as a draft. For tables, the words "a copy appears" in today's dialog would be wrong.

## 14. Decisions only the owner can make

| # | Question | Recommendation |
| --- | --- | --- |
| E1 | After publishing, does the Personal entry open the one live table rather than a read-only twin? | Yes |
| E2 | A private table is looked up in something published: keep today's values by default? | Yes. Publishing that table too is a deliberate choice |
| E3 | One page per table, no edit page? | Yes |
| E4 | Suggest connections automatically, on by default? | Yes: exact matches only, one offer per column, off in Settings |
| E5 | Words: "Connect", and "Used in" instead of "Connections"? | Yes |

## 15. Not proven

- No person has tried any of this. Wordings, the 30-day shortcut and the thresholds (three values, four of five) are judgement.
- The complaints are single voices, some years old; a few may be fixed. Pages were read through a page reader that shortens them. A few pages could not be opened and are not used.
- The shortcut conflict was read in the code, not run. Screen readers were not run; only what the page exposes was checked.
- Phone findings come from an emulated phone. Safari, Firefox and touch tablets were not tried.
- Offering matches while typing needs a fast search over the first columns of all tables a person may open. Not measured; agents 1 and 2 should.


# Citations

- [One concept](../outputs/2026-12-17-one-concept.md), which this study feeds and which decides where studies disagree.
- Links to outside pages stand beside the statements they support.
