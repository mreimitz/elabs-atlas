---
type: "Research Note"
title: "Study 6: attempt to break the concept"
description: "A reviewer who had not seen the work attacks the concept and the prototype: five findings that break it, fifteen to decide, sixteen defects."
tags: ["research", "note", "RS-45"]
timestamp: "2026-12-17T17:50:00Z"
status: "review"
---

# 6. Red team: where the concept breaks

Date: 2026-12-17. Repository read at c82d733f84. Prototype build tested: md5 `50ea408c`, scripts and the tested build were not kept here. If the prototype changed since, run them again.

Marks: **RUN** (I did it in the prototype), **READ** (in the repository, file named), **REASONED** (follows from the concept's own text, and every case without another mark). Nothing here was tested with a server or two real browsers.

## 1. Verdict

The core holds: one home, ids in cells, values worked out per viewer, charts with fixed numbers. **Publishing does not hold yet.** The concept describes it as one moment. Atlas has a request, a wait, an approval, an original that stays, and a Public version that can go to the Trash. Most serious findings live between those steps.

Five findings break the concept (B1 to B5). Each has a small fix. None needs a new mechanism.

## 2. Breaks the concept

### B1. "The table moves", but the document does not
**Steps.** Cyril publishes his Personal report with a risk list in it. In Atlas the approval creates a *new* Public document. His original stays, linked by `publishedAs`, and he goes on editing it and proposes from it again (READ: `managed-policy.md`, "Proposals into Public folders (DG-128)"; `managed-platform-contract.md`, "Into a Public folder", which gives the Public document charts of its own).

**Why it breaks.** There are now two documents and one table with one home. If the home is the Public report, the Personal one reads a table inside *another* document, which section 4 forbids ("offer the move"). The same happens to Bea's *Suppliers*: it adds up Days from *Rollout plan*, allowed "if the document is mine and Personal". Publishing the plan makes that sum illegal. The prototype hides this: it has only one document and moves it.

**Smallest fix.** "A document and its Public version count as one home for their tables. The original shows the same live rows." And in the matrix, Personal to a table in a document: "yes, if I may open it".

### B2. A team loses its list
**Steps.** Ada, Dan and Eva work in *Tasks*, in a Shared folder. Bea, a folder owner, publishes a Shared plan that shows *Tasks*. Section 5, "A document": a placed list goes along **live**. Sentence 6: the table **moves**.

**Why it breaks.** Public has no contributors (READ: `managed-policy.md`, DG-134), so Ada and Dan lose the right to edit the moment Cyril approves. Section 5, "A table", says the opposite: from Shared, a fixed copy is the default. The governance paper, row 14, had it right.

**Smallest fix.** One line in the document table: "A list from a Shared folder goes as a fixed copy, unless its owner chooses the move." A list that belongs to the Shared document needs the same default.

### B3. What is approved is not what was sent
**Steps (RUN).** Bea sends *Rollout plan* for review. While it waits she types 500 into Days and "SECRET typed after review" into a row. Cyril approves. Both are public. The chart jumps from Open 26 to Open 518 and still says "As of 17 December 2026".

**Worse (RUN).** After sending, Bea connects Supplier and shows Phone and Contact. Cyril approves. Private phone numbers are public, and *nobody was ever asked*: the dialog had no question when it was sent.

**Why it breaks.** Atlas approves "exactly the pinned revisions"; later saves stay drafts (READ: DG-574, "Approving the parent"). The concept also says rows never appear in a review, so Cyril cannot notice. Bea was told "Until he approves, nothing changes."

**Smallest fix.** "Sending fixes the columns, the fixed copies and the chart numbers, with that date. Approval publishes exactly those. Before approving, Cyril sees the rows as they are now; if rows changed since sending, approval says so once." Rows typed while waiting carry the line "goes public with the request".

### B4. A value that is hidden still shows in other places
**Steps (REASONED).** *Tasks* is Shared. Day rate comes from *Suppliers*, which Dan may not open. The concept blocks Dan's own sorting and filtering. But:

| Path | What Dan learns |
| --- | --- |
| Bea saves a view "for everyone": Day rate above 1,300 | Which suppliers cost more than 1,300 |
| Bea saves the order "most expensive first" | The ranking |
| Calculation Price = Days × Day rate | Price ÷ Days = the rate |
| An add-up "only where Day rate is above 1,300", or a chart grouped by it | The same |

**Why it breaks.** Section 4 speaks only of the column itself.

**Smallest fix.** "*Not available* spreads: everything calculated, filtered, sorted, grouped or charted from such a column is not available either. A saved view that uses it opens without that filter or order and says so." Check this at the server's query, not in the grid.

### B5. Connecting can take away what a team typed
**Steps (REASONED).** Ada typed 40 supplier names in the Shared *Tasks*. Everyone reads them. Bea takes the offer and connects the column to her *Personal* Suppliers; section 4 allows it with a warning. Now the cell holds an id, and the name comes from a table Dan cannot open. Dan sees "Not available to you" where he read "Brightline" a minute ago. Bea leaves: unshared Personal content stays locked (READ: DG-75). The names Ada typed are gone for good.

**Why it breaks.** It is data loss caused by the person with one click. Section 4 shows the danger only to Bea.

**Smallest fix.** "A cell keeps the text as it was when connected. Who cannot open the other table sees that text." It reveals nothing new, as the text was there before. A name *chosen* later from a private list is a new disclosure, so also: Shared to Personal is refused, with "Move Suppliers here first".

## 3. Must be decided

| # | Steps | Why it matters | Smallest rule |
| --- | --- | --- | --- |
| D1 | **Public is not always everyone.** Bea publishes a folder for "people: Cyril", with *Prices* in it. Later Dan's document for everyone uses *Prices*, "already in Public: used there" | Hidden Public folders with chosen readers exist (READ: contract, Folder publications, `access: people`). "Everyone signed in" is false there, and Dan's readers see gaps | Replace "in Public" by "can be opened by everyone who can open the target". Otherwise the same question as for a Personal table |
| D2 | **Withdrawing.** Bea publishes her Personal *Prices*, regrets it, and the Public one goes to the Trash. Or a co-owner of the Public folder trashes it | There is only one table, so her own list and two Personal documents go with it. Before, deleting the Public copy never touched the original | "Take it back to Personal" for the publisher while all rows are hers. Otherwise it goes to the Trash and she is offered a copy. Deleting in Public names this |
| D3 | **What a move carries.** Bea deleted the column *Cost* last week, deleted 3 rows, and wrote a cell comment "he is too expensive". She publishes | "Rows, ids and change log stay where they are." Only earlier *values* are protected. A co-owner could restore *Cost* or open the Trash; deleted columns may still be in `cells`. Today readers see only comments made on a published state (READ: contract, "Who sees") | "Deleted rows, deleted columns and comments from before the move stay with the publisher." API and MCP never return cell keys without a live column |
| D4 | **The fixed copy grows by itself (RUN).** After approval Bea picks *Fern Logistics* in the live list. Her private phone number is public at once, with no message. The card still says "As of 17 December" | One click in an ordinary cell publishes private data without review, with a wrong date | The picker marks rows not yet public: "Fern Logistics, also publishes Phone". Each row of a copy carries its own date; the column shows the oldest |
| D5 | **The copy never shrinks.** Bea replaces *Delta Works* by *Elm*. Delta stays in the copy | Breaks "only the rows in use". Others still see it in the picker, by API or MCP | A row leaves the copy when no cell uses it |
| D6 | **Laundering.** Eva may read *Salaries* (Ada's). She adds up Salary per team in her own table, then publishes a chart of *her* table | Section 5 looks only at the table the chart reads, and that is her own. A contributor also escapes: "can only read" does not fit a person who may edit rows | "Every table in the chain is checked. Only its owner, or an owner's permission, lets numbers out" |
| D7 | **Counts and names leak.** Dan deletes a supplier in Public: "10,000 rows link here" (links paper; the prototype says "2 rows elsewhere"). Or Cyril gets "circle through Bea's *Cost plan*" | Tells about tables he cannot open; section 6 forbids numbers for columns but not for rows | Count and name only what the person can open. Else "also used in places you cannot open" and "a circle through a table you cannot open" |
| D8 | **The depth limit is a veto.** Bea's private table reads A, A reads B: 3 deep. Cyril, owner of B, wants to read C. Refused, because of a table he cannot see | Breaks "Nobody can block an owner" | The limit hits the reader at the far end: *Bea's* column stops with "chain too long" |
| D9 | **Mixed ages.** Price = live Days × Day rate of 17 December. In February Days change | The product belongs to no date, and shows none. A chart updated in February reads "As of February" with December rates | What is calculated from a fixed value carries that date too |
| D10 | **Next week's report.** Cyril duplicates *Weekly report* with its task list | "Never copied" and "one home" give him a document without a list, or two reports with one list. A private copy of a Public document (`document_copy`) meets the same gap | Duplicate: new table, asked once "with rows / empty". Private copy for a proposal: live rows, read-only |
| D11 | **Own rows only.** A poll shows each person only their own answer. Dan may "open" it and adds up its answers elsewhere | "May open the other table" is true, so he gets everyone's total | Bring back the governance rule: such a table cannot be connected or added up |
| D12 | **Two documents, one Personal table.** Cyril publishes report A with *Risks* in it, then report B | If *Risks* moved *into* A, B can never use it. The concept does not say where it goes | A table from a folder goes to the folder of the document, never into it. Atlas already moves references in other documents to the Public version (READ: contract, DG-156) |
| D13 | **Folder publishing in batches.** Dan publishes 300 documents; batch 2 fails and he stops | Finished batches stay (READ: DG-341). His table has moved, while half his documents are Personal | A table moves in the batch of its *first* user; the preview says moves stay |
| D14 | **After both are public (RUN).** Bea publishes the plan with a fixed copy, then *Suppliers* itself | The plan keeps the old phone number for ever, beside a live public table | Offer once: "Suppliers is in Public now. Use it here" |
| D15 | **Deleted names.** "Delta Works, deleted" shows to everyone | The experience paper says: the name only for who may read the Trash, else "Deleted" | Take the experience paper's rule, plus the text kept under B5 |

The concept is also silent on export, MCP, search, notifications and the change log. The governance paper has those rules (section 7). One sentence must carry them over: "Every way out gives exactly what this person sees on the screen."

## 4. Defects in the prototype (RUN; P12 read in its source)

| # | Steps | Result |
| --- | --- | --- |
| P1 | Connect Supplier, show Phone, add a second column connected to Suppliers, choose Fern there, publish with the default | **Nine supplier names and their phones vanish.** The second copy overwrites the first. Undo is off. Fix: one copy per source, holding the rows of *all* its columns |
| P2 | *Rollout readiness* adds up Day rate from Personal Suppliers; publish the document | No question. The Public document shows live private values: I set 7,777 in Personal and it was public |
| P3 | After publishing, delete Delta Works in Suppliers, then "Update" in the plan | Supplier and phone become blank. Fix: keep the row, marked deleted |
| P4 | Suppliers adds up Days; show that sum in the plan; make Days a calculation of it | Circle accepted, no message. Days shows 0 or nothing. Section 3 promises a named refusal |
| P5 | Hide Day rate in Suppliers, publish | The line "Includes 1 column hidden here" never appears: in Personal, hiding is not saved. The document dialog has no such line at all |
| P6 | Personal table: hide, sort or filter, then open another tab | All lost, with no save button. Rule: in Personal, views save by themselves |
| P7 | Paste one Excel cell with a line break | Read as two rows; the next row is overwritten ("Decide who approves new sources" was gone) |
| P8 | Paste two columns at the last column; paste 99 into Weight | Values dropped, message says only "1 row pasted". Breaks rule 1 of section 8 |
| P9 | Paste `1.234` into Days; `03/04/2027` into Due; `2 Dec` | 1.23; 3 April without a question; a year nobody typed (always 2027) and nobody sees |
| P10 | Connect, show nothing more, publish | Only "as today" or "publish Suppliers too". "Leave the column out" is missing |
| P11 | Leave Day rate out, while Price uses it | Price stays as an empty column, unmentioned |
| P12 | Any published fixed column or sum | No date in the header. Only a menu or a message shows it. Breaks rule 6 |
| P13 | Type "Elm" for a new supplier, Enter | Elm Academy is chosen. "Keep as text" shows only when nothing matches. Offer it always |
| P14 | Delete Supplier, keep Phone, press Enter on Phone | "Phone comes from undefined" |
| P15 | Publish a fixed copy, then Publish again | The dialog does not know the first copy; no "Update it" |
| P16 | Keyboard: Escape from the connection card or the publish dialog | Focus falls to the page, not to the cell or button |

The prototype has only Bea's eyes. "Not available to you", "Ask Cyril", the sum rule and two people at once **cannot be seen in it**. Do not call it the specification of those parts.

**First-time confusion (JUDGEMENT).** "Nothing changes until he approves" is wrong for a live list. And "Show them as they are today" next to "Stays live" needs one example line: "Days changes, Phone does not".

## 5. Small

- Undo must stop at a publication. The prototype does this; the concept does not say it.
- Undo after sending silently pulls back the request. It should be a named action.
- A contributor's live "add column" is no way around review only if a *connection* counts as "widens", owner only.

## 6. Tried hard, could not break

- **Ids in cells (RUN).** A deleted supplier stayed readable, and undo of a deleted connected column gave everything back. I found no case against renaming (REASONED).
- **Enter never creates a row in another table.** Held each time I tried, also when nothing matched.
- **Fixed charts.** Once published they stayed until updated. The fault is only *when* they are taken (B3).
- **Fixed copy against edits.** Changing a private phone number never reached the Public plan.
- **All six combinations** of publish choices for both tables: no crash, names stayed. P1 needs a second connection.
- **Impossible dates and numbers** (`29.02.2027`, `(500)`, `1e5`) were kept, marked and counted.
- **20,000 letters in a cell, dark mode, 390 px:** no overflow, readable, dialog fits. No page errors in any run.
- **No hint about private tables in offers (REASONED).** I found no path through the offer itself.
- **Leaver after a move (REASONED).** Public carries on, as the rows live there.
- **All-or-nothing sums** are right, once B4 and D11 are added.

## 7. Order of repair

B3, B1 and B2 first: they change the publish sentence the owner will read. Then B4 and B5, one rule each. D1, D2 and D6 need the owner. P1 to P3 must be fixed before he clicks "Publish", because the prototype loses or leaks data there.


# Citations

- [One concept](../outputs/2026-12-17-one-concept.md), which this study feeds and which decides where studies disagree.
- Links to outside pages stand beside the statements they support.
