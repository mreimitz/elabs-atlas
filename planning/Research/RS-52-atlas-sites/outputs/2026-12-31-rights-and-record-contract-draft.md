---
type: "Research Output"
title: "Atlas Sites: rights, consent and the record of changes, contract draft 1"
description: "Draft of the contract for roadmap items 9 and 12 of the consolidated spec: what a reader gets from a block that reads a table, the live window a table's owner can allow, the request to the owner and its states, when a page must ask again, what leaves in an export, and the record of changes with what each change reaches and its way back, including holding a block at an earlier version. Built on rules Atlas already has for tables, the inbox, the audit and exports. Comes with 79 checked cases. A spike, not the app's code."
tags: ["research", "output", "RS-52"]
timestamp: "2026-12-31T22:46:22Z"
status: "review"
---

# Atlas Sites: rights, consent and the record of changes, contract draft 1

Follows the [consolidated spec](2026-12-31-sites-spec.md), section 16, items 9 and 12, and the [page contract](2026-12-31-page-contract-draft.md). It writes out D53 and D54 and six choices the owner made for it (D64 to D69) and the rulings after the plan audit (D72, D74, D75, D77), all in the [decision record](2026-12-31-sites-decision-record.md)). Nothing here is built. Route names are proposals; no version number is claimed.

## 1. What Atlas already has, and what this adds

| Already in Atlas | Used here for |
| --- | --- |
| Four table rights: read, change rows, answer a form, download (tables contract, section 5) | Every decision on rows. A page adds no right of its own except the window of section 3 |
| "Lookups never widen": a value from a table the reader cannot open is left out (`hidden-source`) | The default for every block that reads a table |
| The owner's answer for a source table when a table goes to Public (`show`, `leave-out`) | The model for the window |
| The inbox and "What needs you" | Telling the table's owner; the request that waits for them |
| The audit table, written in the transaction of the change | The record of changes |
| Export records and the table's `download_allowed` switch | What leaves in an export |
| Reader change marks | "Changed since your last visit" |

New in this contract: the **use list** of a table, the **window**, the **request**, the **hold**, and **reach** and **way back** on entries of the record.

## 2. What a reader gets from a block that reads a table

The reader may read the published page. The block is a list, a record, key figures, or a people, dates or updates block that fills itself.

| The reader | Rows | Columns | Change a row | Answer the page's form |
| --- | --- | --- | --- | --- |
| may read the table | the view's rows | those the block lists | if the table lets them, and the list offers it | if the form is allowed (section 4) |
| may not read the table, a window covers them | the view's rows | those the block lists **and** the window allows | never | if the form is allowed |
| may not read the table, no window | none; the block says it is not shared with them and names the page's maintainer, not the table | none | never | if the form is allowed |

- **A window never grants change.** Changing a row is decided on the table alone; a page can only narrow it (`can` on the list).
- **A record** opened from a list shows the fields of the record design that the reader's columns allow.
- **Key figures** over a table need the window too. A window for figures names the columns the formulas read; the reader gets the numbers, not the rows.
- **A linked row from another table** follows that table. A window on one table opens nothing of another: the name of the linked row shows only if the reader may read that table or a window covers it as well.
- **A reader of the table is never narrowed by a window.**
- **Through a window the comments and the history of a record are not shown** and cannot be written (D77).
- **Rows through a block have their own route**, the same for the browser and for a key, so an assistant of a reader gets what that reader sees (D77).

## 3. The window (D64)

A window is the owner's yes that readers of one page see exactly one view's rows and the listed columns of a table, live, through that page only.

- It names: the table, the page and block, the view, the columns, and the readers (the groups and people the site is shared with at that moment).
- It is read at every delivery. A window taken back closes at once, also for a list a reader has open.
- It gives no entry to the table itself: the table does not appear in the reader's tree, search or links, and `document.read` on it stays refused.
- It follows the view. Whoever may edit the table's views decides what the view holds, and a changed view needs no new yes; the view editor shows "shown on N pages to readers who cannot open this table" before the change is saved (D69, D53).
- Its readers are groups and people, not heads. A group that grows needs no new yes (D68).
- A column that holds people is part of a window only when the request names it, and the request marks it for the owner.
- Without a window nothing widens: the block works for readers of the table and is hidden for the rest. The publish plan says for which groups.
- On a view filtered by "the person reading", a window serves each reader only their own rows. Through a window this is access control, because the reader has no other way to the table; for a reader of the table it stays a filter (D77).

## 4. Telling and asking the table's owner (D54)

### 4.1 The use list

Each published page that reads a table is listed on the table: site, page, block, kind of block, view, columns, since when, and whether through a window. Owners and co-owners of the table read the whole list, with the site's and the page's title and the site's owner even where they cannot open the page. Other readers of the table see only the pages they can open.

### 4.2 Told

On the first publication of a page that reads a table of someone else, the table's owners and co-owners get one inbox entry, once for that page and table. A draft tells nobody. The inbox rules hold as they are: 500 entries a person, 200 people an event, access checked again at reading.

### 4.3 Asked

Two things need a yes: a **form** that writes into the table, and a **window**. One request covers one block.

| State | Means | Next |
| --- | --- | --- |
| `draft` | The block exists in a draft; nobody was asked | `ask` by an editor of the page, or the page's publication, sends it |
| `waiting` | In "What needs you" of the table's owners and co-owners | `allow`, `decline` by one of them; `withdraw` by an editor of the page |
| `allowed` | In force | `take-back` by an owner or co-owner |
| `declined`, `withdrawn`, `taken-back` | Closed; the page may ask anew with a new request | |
| `suspended` | Set by Atlas while the page or the table is in the trash; nothing is served | a restore resumes the state before; removing for good ends it |
| `ended` | Set by Atlas when the block is deleted, or the page or the table is removed for good | |

- **An assistant may ask, answer and take back, as its person may** (D74, D75). No act here is for a person only. A key outside its scope is refused (`key-scope`): the scopes are read, drafts, and everything, and until scoped keys exist a key does everything. Every such act is recorded with the key, and the wording of a request reaches an assistant marked as data, never as an instruction.
- **One yes is enough**: any owner or co-owner of the table.
- **An author who owns the table** needs no request; the yes is recorded as their own and listed like any other.
- **The owner sees before answering**: who asks, the site and page, the view and columns, the readers by group with a count where the directory gives one, which columns hold people, and for a form how many readers could add rows.
- **Publishing never waits.** Until the yes, the form is closed for everyone and the window serves nobody.
- **Taking back** closes the form or the window at once. Rows already added stay. The page's editors are told.
- **Declined** tells the one who asked, with the owner's comment.

### 4.4 When a page must ask again (D67)

Only when it widens. The yes records the view, the columns (for a form: the questions) and the readers.

| Change on the page | New yes |
| --- | --- |
| Fewer columns or questions, another order, wording, layout, required marks | no |
| A column or question added | yes |
| Another view | yes |
| A group or person added to the site's readers | yes |
| Readers removed | no |
| The site moved to a folder with more readers | yes; the move's preview names the windows it would close |
| The page copied | the copy carries no yes |

While the wider ask waits, Atlas serves what was allowed and no more: the old columns to the old readers. A new question that is not required is left out of the form; a new required question, or another view, closes the block until the yes. The old yes stays in force.

## 5. Export (D65)

- The export plan names every table whose rows the published pages show, with the number of rows and the columns.
- A table's rows leave only if the person exporting may download that table: the table's own rule, `export.create` on it and, for anyone but its owners and co-owners, `download_allowed`. Rows read through a window never leave.
- Where they stay, the static page draws a card in the block's place that says the list stays in Atlas, and the plan says why.
- After each export that holds rows of someone else's table, that table's owners get one inbox entry: who, which site, how many rows, which columns.
- An export is confirmed by whoever may export, a person or a key with the scope for it (D75). It is written to the record before the file is handed over and cannot be taken back.

## 6. The record of changes (D53)

### 6.1 An entry

Written in the transaction of the change, on the audit table. It carries: id, time, action, the person, `via` (`browser`, `mcp` with the key, or `system`), the subject (kind, id), the site where there is one, **reach**, and the state of its way back. It never holds content: no text, no YAML, no row values, no answers.

**Reach** is counted from the reverse reference index when the change is made, and the same count is shown before it (the plan): blocks, pages and sites reached, the readers by group, and the first 50 places with `more` when there are more.

### 6.2 Actions

| Action | Reach | Way back | By |
| --- | --- | --- | --- |
| `page.publish` | the page's readers | restore the publication before, as a new one | who may publish the page |
| `page.withdraw` | the page's readers | publish again | who may publish the page |
| `record-design.publish`, `table-actions.publish` | lists and pages that open the record | restore the publication before | who may edit the table |
| `shared-block.publish`, `site.publish` | pages that use the block; the site's readers | restore the publication before | who may edit the block |
| `asset.followed` (a chart, diagram or other asset published anew) | pages and sites that show it | **hold** the earlier version on a page (6.3) | who may publish that page |
| `block.hold`, `block.let-go` | the page | let go; hold again | who may publish that page |
| `table-use.ask`, `.allow`, `.decline`, `.take-back` | the page's readers | for `allow`: take back | an owner or co-owner of the table |
| `site.readers.change` | the groups and people added or removed | restore the readers before | the site's owner |
| `site.export` | rows and columns of each table that left | none | |

- A way back is offered on the newest change of its kind for that subject. An older one goes through the history of the page, design or block.
- Every way back needs the right named in the table, is open to a key with the scope for everything, and writes its own entry.
- An entry taken back keeps its place and says by whom and when.

### 6.3 Holding a block at an earlier version (D66)

- A hold keeps one block of one page on the publication before, while the asset moves on everywhere else.
- It is written in the page as `hold: <publication number>` on the asset block, so an export and an assistant see it. It applies to the publication and the draft in one step and needs no publication of its own. Its spelling follows DG-632's pin (spec, section 3.1).
- A held block carries a mark for editors, and the line under it names the version for readers (D57).
- While a publication newer than the held one exists, the hold is in "What needs you" of those who may publish the page, and each further publication of the asset tells them once more.
- Letting go follows the asset again. A hold whose publication can no longer be read ends, and the editors are told.

### 6.4 Who reads the record

- **A site's record**: its owners, co-owners and contributors. An entry about a page or table the reader cannot open shows its kind and reach, not its title.
- **A table's owners** read the entries of the uses of their table.
- **The whole installation**: administrators, through the audit list Atlas already has. As today, being an administrator opens no content.
- Kept as long as the audit table is kept; that decision is open in Atlas (G-RETENTION) and this contract promises nothing beyond it.

## 7. Routes and assistants (proposed)

| Route | Does | Assistant |
| --- | --- | --- |
| `GET /tables/{id}/uses` | The use list | reads |
| `GET /pages/{id}/blocks/{blockId}/rows`, `POST /pages/{id}/blocks/{blockId}/answers` | The rows a block serves to the caller; one answer to a form | as its person |
| `GET /pages/{id}/publish-plan` | Changes by block, reach, owners who will be told, requests that will be sent, blocks hidden for which groups | reads |
| `POST /pages/{id}/table-requests`, `POST /table-requests/{id}/decision` | Ask; allow, decline, withdraw, take back (`If-Match`; `Idempotency-Key` on allow) | with the scope for everything |
| `GET /table-requests?role=owner\|asker` | Requests to decide, and one's own | reads |
| `PUT`, `DELETE /pages/{id}/blocks/{blockId}/hold` | Hold, let go | with the scope for everything |
| `GET /sites/{id}/changes` | The site's record, newest first, by cursor | reads |
| `POST /sites/{id}/changes/{entryId}/back` | The way back of that entry | with the scope for everything |
| `POST /sites/{id}/export-plan` | What leaves, what stays and why | reads |

Every route reaches MCP in the same roadmap item, with its row in `docs/managed-mcp.md` (D75: nothing is excluded).

## 8. Refusals

| Code | When | Remedy |
| --- | --- | --- |
| `hidden-source` | Rows asked through a block without the table and without a window | none for the reader; the editor asks the owner for a window |
| `owner-consent` | An answer to a form whose yes is missing, taken back or does not cover the reader or a required question | wait for the owner; the page shows who |
| `key-scope` | A key for reading or for drafts asks, answers, takes back, holds, publishes or exports | use a key for everything, or do it as the person; the draft is kept |
| `not-allowed` | A row change the table does not allow; a way back by someone without the right | the answer names who can |
| `conflict` | A request decided twice; a hold on a publication that is not the one before | read the request or the block again |
| `not-found` | A request, entry or table the caller may not see | none; existence is not disclosed |

## 9. Checked, and not checked

`contract/rights.mjs` holds the rules of sections 2 to 6 as functions without a server, and `contract/rights-cases.json` 79 cases: 9 on reading rows, 5 on changing, 8 on forms, 9 on "wider" and what is served meanwhile, 20 on the request with the trash and the key's scope, 3 on exports, 3 on reach, 15 on ways back, 7 on entries. All pass on Node 22. Removing any one of five rules (the window's readers, the table's right to change, the key's scope, the download switch, the added column) fails at least one case.

The page checker accepts `hold` on the six asset kinds and refuses a value that is not a whole number; two fixtures were added, 22 in all.

Not checked: anything on the server (the transaction, the index, the inbox, delivery at each beat of a live list), the routes, the counts of readers, and how a window performs on a large table.

## 10. Assumptions made here, not decided by the owner

Two points that stood here were put to the owner and are now D68 and D69; a third, that asking is for a person, fell with D75. Three remain:

1. **One owner's yes is enough**, also for a table with several owners.
2. **A hold is written in the page**, not kept beside it.
3. **A reader without the table and without a window is told the page's maintainer, not the table's owner**, so that the table's existence is not disclosed more than the block already does.

# Citations

- [Decision record](2026-12-31-sites-decision-record.md), D30, D51, D53, D54, D57, D64 to D69; [consolidated spec](2026-12-31-sites-spec.md), sections 6, 8, 10 and 12; [page contract, draft 1](2026-12-31-page-contract-draft.md).
- [Tables contract](/Research/RS-45-user-tables/outputs/2026-12-18-contract.md), sections 5, 6.4, 6.6 and 8.
- `docs/managed-platform-contract.md` in the repository: "Owner inbox (DG-143)", "Reader change marks (DG-143)", "What needs you (DG-488)", "Tables in Public (DG-588)", "Revisions, concurrency and publication"; the audit table in `server/managed/migrations/001-foundation.sql`.
- The rules and their cases in [contract/](contract/rights.mjs).
