---
type: "Research Note"
title: "Study 3: governance"
description: "Personal tables, publishing, tables inside other assets, rights, leaks and personal data, with a decision table and worked cases."
tags: ["research", "note", "RS-45"]
timestamp: "2026-12-17T17:50:00Z"
status: "review"
---

# 3. Governance of user tables

Date: 2026-12-17. Atlas read at commit c82d733f84. Marks: **VERIFIED** (I read it in the repository; file named), **REPORTED** (a vendor page or forum says it), **JUDGEMENT** (my proposal or opinion). Every rule in this paper that has no mark is a proposal.

## 1. Verdict

1. **Definitions may have versions and copies. Rows have exactly one home.** This one rule answers the owner's question. Publishing a personal table does not copy its rows. It hands them over: the list now lives in Public, and the Personal table stays behind as the draft of its *columns*, showing the same live rows. Two lists that drift apart cannot arise, because the second list never exists.
2. **Two choices, not five.** "The list itself" (default) or "A fixed copy" (read-only in Public, changes only when you publish again). "Start empty" is a switch on the first choice, switched on for polls and forms.
3. **What you place goes live; what a chart draws is fixed.** A chart takes its *result* into Public, never the table behind it. That removes most of the "what else gets published with it" problem.
4. **Public has no contributors today.** Without a new kind of right, nobody but owners could ever tick a task or answer a poll there. The right to change rows must be a setting of the table, not a folder role.
5. **The numbers a published chart shows must not be written into the revision text.** That text goes to a git backup from which nothing can be erased. The text holds the reference; the values stand beside it.
6. Seven earlier proposals conflict with rules Atlas has today (section 10). All can be solved, but none may be discovered while building.

## 2. What Atlas does today (VERIFIED)

| Rule today | Source | Meaning for tables |
| --- | --- | --- |
| A Personal document reaches Public as a new document; the original stays and is linked once (`publishedAs`). Later proposals change that Public document | managed-policy.md, DG-128 | Right for columns, wrong for rows |
| Own Personal parts are copied along. A part the publisher may not publish refuses the whole publication and is named | contract, DG-315 | Keep the refusal. Replace "copy" by "hand over" for rows |
| A part already in Public is used there, not copied again | same | Two documents, one table: already solved |
| In Public, everyone is at most a reader, except administrators and people named co-owner. Contributor and group grants count for nothing or are refused | managed-policy.md, DG-126, DG-134 | Verdict 4 |
| An owner's save in Public publishes itself | DG-315 | Verdict on numbers, section 10 no. 5 |
| "A direct private source cannot satisfy audience proof" | managed-policy.md, Closure | Live reading of a Personal table from Public is impossible, rightly |
| Readers of a shared *Personal* folder see drafts. Readers elsewhere see published states only | DG-75 | A poll in a shared Personal document collects real answers, not tests |
| A leaver's unshared Personal content stays locked; administrators get no access | DG-75 | Nothing live may depend on a Personal table |
| Hidden users of an asset are never listed or counted | contract, "Used in" | Conflicts with connected-tables rule 5 |
| Permanent deletion is denied; no retention period may be set yet | PRODUCT.md N8, managed-data-handling.md | Erasing an answer would be the first permanent deletion inside Atlas |

## 3. Personal tables

- **What.** A table in the person's Personal area, or inside a Personal document. It is an ordinary asset and only its owner sees it. It appears in the sidebar beside other Personal assets; one inside a document appears under that document. Same limits as any table. An administrator sees the total number and size, never titles.
- **Feeding others.** It may feed any Personal chart, document or other table of the same person, live.
- **Read by someone else's asset.** Only if that person can open the table, and *every viewer is checked again*. Ada may chart Bea's shared table. Dan, who may not open it, sees "not available", even in a document Ada shared with him.
- **Sharing with one person.** Works as today (DG-301): reader, contributor or co-owner of that table alone. A table inside a document is shared only with the document.
- **Shared folder uses a Personal table.** Nothing leaks, but the team sees gaps. Atlas says so when the link is made: "Only you can open Prices. Move it here, or the team will not see these columns."
- **The person leaves.** Unshared: locked, as today. Shared with a co-owner of the folder: that person carries on. Public: unaffected, because the rows live there. This alone rules out "Public reads the Personal original".

## 4. Publishing a personal table

### Options against real uses

| | Price list | Team tasks | Poll | Answers with personal data | Reference list | Data behind one chart | Verdict |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Move the table | good | good | good, if emptied | exposes | good | exposes too much | Right for rows; loses the private draft and the link other assets have |
| Copy once | drifts | **drifts** | splits answers | doubles personal data | drifts | drifts | **Rejected**: two lists by design |
| Read-only snapshot | good if updated | useless | results only | only as totals | goes stale | good | Keep as the second choice |
| Columns only | no | empty | good | good | no | no | A switch, not a choice of its own |
| Public reads the original | leaver locks it | same | same | same | same | same | **Rejected**: breaks audience proof |
| **Hand over the rows, keep the column draft** | good | good | good (start empty) | good (start empty) | good | not needed | **Default** |

Technically the table and its rows need separate identities, so that a handover changes one pointer and not 100,000 rows. For agents 1 and 2: the row store needs its own id, and exactly one table may own it.

### What the person sees

> **Publish "Price list" to Public › Sales**
> ● **The list itself.** From now on there is one list, and it is in Public. Changes show at once.
> &nbsp;&nbsp;&nbsp;Who may change rows: *Only me* ▾ (chosen people, everyone signed in)
> &nbsp;&nbsp;&nbsp;☐ Start empty (128 rows now)
> ○ **A fixed copy, as it is today.** Your list stays here. Public changes only when you publish again.
> *Everyone signed in will see 128 rows and all 9 columns, also the 2 hidden in this view: Cost, Supplier note.*

The last line is not small print. A list itself always goes with all its columns. Publishing fewer is possible as a fixed copy "from this view", where hidden columns are really not sent.

**Defaults.** From Personal: the list itself. From a Shared folder: the fixed copy, since the team would otherwise lose a list it works with. Poll or form: the list itself, started empty.

### Afterwards

| Event | The list itself | A fixed copy |
| --- | --- | --- |
| Opening the Personal one | Shows the live rows, read-only, with "Open the live list" | The working list, as before |
| Publishing again | Only column changes are proposed. No difference in rows can exist | Replaces the rows. Preview: "12 changed, 3 new, 1 removed" |
| Both sides changed | Columns merge by their fixed key. A clash goes back to the author, as today | Cannot happen: the Public one is read-only |
| Public one withdrawn | Goes to the Trash *with its rows*; the Personal one says so. "Take the list back" only while no one else has added rows and nothing in Public reads it | Goes to the Trash; the Personal list is untouched |
| Personal one deleted | Nothing happens to the list | Copy stays and can no longer be updated. Its owner may "Continue as a list" |
| Change of mind | List to fixed copy: make a separate fixed copy | Copy to list: allowed, one way |
| Private copy or proposal of it | Shows live rows, read-only. A new column is empty until approved. No voting in a copy | Shows the fixed rows |

**History stays private.** The change log from before the handover remains readable only to the person who published. Otherwise a value deleted the day before would be public.

**The reviewer.** Today a reviewer sees exactly the submitted state. Rows go on changing while the request waits. So the reviewer sees the current rows, and approval carries the change number they saw. If rows changed since, approval stops once and shows them.

## 5. As part of another asset

Three rules decide nearly everything:

1. **Placed** (a list, poll or form standing in the text): the table goes along, as in section 4. One line per table in the publish dialog, changeable there.
2. **Drawn** (a chart or key figure): the result goes along as fixed numbers. The table is not published. "Open the data" in Public shows only the rows drawn.
3. **Looked up** (a column that shows values of another table): follow only the columns *shown*. In Public nothing may appear as "not available" (the same line DG-574 takes for charts). So each looked-up table must be published too, turned into fixed text, or its columns left out.

**Taking numbers out of someone else's table.** Atlas refuses today to publish another person's unpublished part. Fixed numbers would be a way around that. So a result drawn from a table may go to a wider audience only if the publisher owns or manages that table, or its owner ticked "Others may publish charts from this table". PRODUCT.md section 3 says copies lose access when source access ends; a published result stays. That is a deliberate difference and must be written down.

### Decision table

"Asked" means a question in the publish dialog with the default named. Everything else is only shown.

| # | Where the table is | Used how | Target | Published | Asked | Refused when | Stays live |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Personal library, mine | On its own | Public | Columns and rows, handed over | List itself / fixed copy | Columns have errors | Rows |
| 2 | Personal library, mine | Placed in my document | Public | Same, into the document's folder as a library table | Same | Same | Rows |
| 3 | Inside my Personal document | Placed | Public | Same, inside the Public document | Same | Same | Rows |
| 4 | Any, mine | Only drawn by a chart | Public | Fixed result only | Nothing | Never | Nothing; "newer numbers available" for the author |
| 5 | Any, mine | Chart the author set to live | Public | The table too | "This chart needs the list in Public" | Author declines | Rows and chart |
| 6 | Mine, not published | Looked up by a placed table | Public | As chosen | Publish it too (default) / fixed text / leave columns out | None chosen | If published too |
| 7 | Mine, chain of lookups | A shows B, B shows C | Public | Each table whose values are *seen* | One list of all, one decision | More than 20 tables | Those published |
| 8 | Someone else's, I can open it | Placed or looked up | Public | Nothing of it | "Ask Cyril to publish it" | **Always**, naming it, as today | No |
| 9 | Someone else's, I can open it | Drawn | Public | Fixed result | Nothing | Owner did not allow it | No |
| 10 | Someone else's, I cannot open it | Any | Public | Nothing | Nothing | **Always**: "a table you cannot open", no name | No |
| 11 | Already in Public | Any | Public | Nothing new; used as it is | Nothing | Never | Rows; charts fixed |
| 12 | My Personal table, already handed over | Any, also by a second document | Public | The Public table is used, where it is | Nothing | Never | Rows |
| 13 | As 12, but first published as a fixed copy | Second document wants the live list | Public | The copy becomes the list | "The report 'Q4' shows this table too" | Author may not change it | Rows |
| 14 | Shared folder | Placed | Public | Fixed copy; the team keeps its list | Fixed copy (default) / the list itself | List itself: not a folder owner, or it holds answers others gave privately | Team's list |
| 15 | Shared folder | Placed or drawn | Same folder, published in place | Columns; no row moves | Nothing | As for documents today | Rows; charts fixed |
| 16 | Personal, poll or form | Placed | Public | The list, started empty | "5 answers so far, 3 from others" | Keeping others' private answers | New answers |
| 17 | Poll in Shared, people have answered | Placed | Public | Fixed totals | Totals (default) / new empty poll | Taking over the answers | Team's poll |
| 18 | Personal folder published as a whole | Any of the above | Public | Each table by its own line | Once per table, on one page | Documents using it are left out too, as today | As per line |
| 19 | Public document's table, changed in a private copy | Placed | Back to Public | Column changes only | Nothing | Column clash | Rows throughout |
| 20 | Any | Placed | Downloaded page or PDF | Values as of now | Today's "leaves Atlas" notice | May not see all rows | Nothing |

"Partly allowed" never leads to a partly published document, except in a folder publication, where Atlas already leaves single documents out by name.

**Do test answers go public?** No. Starting empty puts the earlier answers in the publisher's Trash as "Release poll, answers before publishing". They can be restored as a Personal table.

## 6. Rights

### Roles and row rules are two things

The folder role decides who may change the *table*. The table's **row rule** decides who may change *rows*: owners only, contributors, chosen people or groups, or everyone who can open it. The existing role list stays as it is. **"Respond" is therefore an action a reader gains from the row rule, not a fifth role**; the concept left that open. Row rules are stored with access settings, count in Public, and never allow editing the document.

| Action | Owner, co-owner | Contributor | Reader | Reader with a row rule (respondent) | Administrator |
| --- | --- | --- | --- | --- | --- |
| See rows | yes; not who answered, where names are hidden | yes; same | by rule: all, totals, or none | own; others by rule | In Public as owner; elsewhere nothing |
| Add or change rows | yes | yes in Shared, unless the rule says owners | no | own, until closed; or all, for a team list | same |
| Add a column, choice or shared view | yes, live | Shared: yes, live. Public: no such role | suggest | suggest | same |
| Change or remove a column | yes, after seeing who uses it | proposes | suggest | suggest | same |
| Change who sees or fills | yes, asked | no | no | no | same |
| Own view (filter, sort) | yes | yes | yes, private | yes, private | yes |
| Export rows | yes | yes | if all rows are visible to them | own | same |
| Row history | yes | yes | "last changed" only | own | same |
| Erase for good | yes | no | no | own answer | count only, see section 8 |

An assistant over MCP has exactly its person's rights. Each row it writes is marked "via assistant". In Public it must say `editLive`, and it must *not* fall back to a Personal copy: a copied list would be a second list. Media and document blocks have this refusal already (VERIFIED, managed-mcp.md).

### Column changes without an edit mode

| Class | Examples | What happens |
| --- | --- | --- |
| **Adds** | Column, choice, view, new label, order | Live at once, recorded as a version, undoable. No approval |
| **Can break** | Remove column or choice, change type, tighten a check, change a formula or a view others show | Preview names what is affected. An owner confirms; a contributor's change becomes a proposal |
| **Widens** | More people see rows, names shown, a lookup into a table fewer people can open | Owner only, always a question with the number of people |

This bends "the definition is reviewed". The bend is needed: rows are live, so a column waiting for approval could not be filled in, and Airtable-like editing would be gone. An owner can switch on "Review every column change" for a table that needs it. A required column in a form counts as "can break".

## 7. How values could leak

| Path | Rule |
| --- | --- |
| Chart or figure over a table the viewer cannot open | Live: "not available". Published: fixed result, with consent as in section 5 |
| Lookup | Shown only if the viewer can open the other table. No exception in the first version |
| Rollup or sum | **All or nothing.** Never a sum of only the readable rows: it would look right and be wrong |
| Table where each person sees only their own rows | Cannot be looked up. Charts get totals only, from 5 answers on |
| Hidden column, filter in a view | Comfort, not protection. Said in the publish dialog. Real protection is a separate table or a fixed copy from a view |
| History | No deleted or earlier values for readers; nothing from before the handover for anyone else |
| A pinned older state | Readable only where a publication they may read shows it, the rule DG-574 set for charts |
| Export | Never wider than the screen. Cells beginning with `=`, `+`, `-`, `@` are made harmless for Excel |
| Search | Title and column names as today. Cell contents only inside the table in version one; never for private answers |
| "Used in" | Unseen users stay unlisted. Before deletion, the owner only reads "also used in places you cannot open", without a number |
| MCP | Same reads, same refusals. New risk: an open list in Public lets *anyone signed in* place text that other people's assistants read. Until now Public text was reviewed. Cells are returned as data with their author, and the threat model needs a row for this |
| Comments | A comment on a cell stores row and column, never the value. Off for private answers, because comments go into the git backup |
| Notifications and live events | "Changed", with the table's id; no values, no respondent |
| View statistics | **Existing trap:** an asset's owner sees who opened it and when (`readers`, contract "views"). With an answer time beside it, a hidden name is easy to guess. So no times, and mixed order, where names are hidden |
| Backups | Definitions in git, rows only in the database backup |

## 8. Personal data

This describes product behaviour. It is not legal advice.

- **"Names are not shown", never "anonymous".** Atlas must know who answered to allow one answer each. The text under the poll: "Nobody sees your name in Atlas, not even the owner. Atlas keeps it so that each person answers once. Whoever runs the server could find out."
- **A promise cannot be taken back.** After the first answer, hidden names cannot be switched on, and "only owners see this" cannot be widened. The owner starts a new round instead.
- **Live totals give people away** (41 becomes 42 just after Eva was there). With hidden names, results show after closing or from 5 answers on.
- **Erase for good** removes the row, its log entries, the Trash copy and its appearance in fixed copies, which then say "1 row removed". Totals already published stay. What remains is a receipt: table, count, time, who; no value.
- **Why values stay out of the revision text.** Revisions are immutable and go to git, "and what is in git cannot be erased". Fixed numbers stand beside the revision, with the row ids they came from. The price: git alone cannot rebuild a published chart's numbers; the database backup can.
- **Backups.** Erased data remains until the backup window ends, and Atlas says so. After a restore the receipts are applied again, or erased answers would come back.
- **Out of reach:** downloads, and local copies others made. The erase dialog says so.
- **Keeping time per table:** "Delete answers 90 days after closing", off by default. Blocked until gate G-RETENTION is decided.
- **One person's data.** Everyone gets "My answers" across all tables they still may open, with export and erase. For a leaver: an administrator action "erase or export this person's answers" that shows counts, never content, so that the rule "administrators gain no content access" holds.
- **An employee leaves.** Their rows in team lists stay under their name. Their private answers follow the table's keeping time. An unshared Personal table stays locked, also if it holds others' data. That gap needs the operator.

## 9. Where it comes from, who uses it

| Who | Sees | When |
| --- | --- | --- |
| Owner | Connections: home, what reads it, which columns. "Remove Cost" names 2 charts, and "also used in places you cannot open" | Before changing or deleting |
| Publisher | One page: what goes live, what is fixed, what is left out, who can see it then, how many rows other people wrote | Before publishing |
| Reviewer | The same page, plus rows changed since submission | Before approving |
| Reader | Under a chart: "From Risks, 3 December 2026". A link if they can open the table, otherwise "from a table you cannot open" | Always |
| Reader | Beside a list: "Live", last change, who may add | Always |
| Author | "Newer numbers available. Update" | After publishing |

Deleting a table that others use: Atlas refuses nothing like this today. A part can go to the Trash, its users show "withdrawn", and their owners are told (VERIFIED, "Owner inbox"; `document.delete` refuses only a retained foreign publication). **Keep that behaviour and add the preview.** A refusal would let anyone block an owner by making one chart.

## 10. Conflicts with today's rules and with our own proposals

| # | Proposal | Rule it meets | Way out |
| --- | --- | --- | --- |
| 1 | Presets say "contributors add rows" | Public has no contributors; such grants are refused (DG-134) | Row rules, section 6 |
| 2 | A table moves to the library as soon as another asset needs it | Moving up can also *take access away*: people who had only the document lose it (DG-574, "Who can open it after the move") | Never silently. Name who gains and who loses |
| 3 | Same ladder, after publishing | An own chart linked to its Public version cannot move to the library (`linked`, owned-charts.mjs) | Move both table versions in one step. The rows do not move |
| 4 | Rule 2 of connected tables: a chart moved to the library takes its table along | Same widening, unasked | Ask, or give the chart its own fixed rows |
| 5 | Publishing fixes the numbers | Every owner save in Public publishes itself, so correcting a typo would silently renew all figures | Numbers change only through "Update numbers", as outdated parts are re-pinned today |
| 6 | Hidden readers are counted, not named | "never listed, counted or reflected" ("Used in") | Yes/no for the owner, no number |
| 7 | Trash is refused while something reads the table | Not how Atlas treats parts | Section 9 |
| 8 | Rows live without review | PRODUCT.md principles 1 and 3: reviewed, traceable, text is the truth | Amend both: a published *document* is reviewed, a *list* in it is live and marked so |
| 9 | Erase answers | N8; policy denies permanent deletion | Owner decision G5 |
| 10 | Fixed numbers without their table in Public | The audience proof wants a published version of each dependency | The fixed result is content, not a dependency. Needs its own policy rule with consent |
| 11 | Compare audiences between folders for lookups | The proof compares named people and groups exactly and refuses some valid cases (by design) | For lookups only warn; the check per viewer protects |

## 11. How others do it

| Product | What it does (REPORTED) | Lesson |
| --- | --- | --- |
| Airtable | A filter is "a convenience, not a permission" ([interfaces](https://support.airtable.com/docs/interface-designer-permissions)). A shared link leaves hidden fields out, except those used for grouping and similar ([links](https://support.airtable.com/docs/hidden-fields-in-view-share-links)). Synced tables can be read without access to the source; sync stops when the source view is no longer shared ([sync](https://support.airtable.com/docs/sync-permissions)) | Sync keeps two places. We avoid the need |
| Notion | Access per column exists, but owners always see everything, and a rollup can stop working for someone who cannot see its column ([properties](https://www.notion.com/en-gb/help/database-property-access)). Forms let respondents see or edit their own answer; only people with database access read all ([forms](https://www.notion.com/en-gb/help/forms)) | Own answers: copy. Silent gaps: avoid |
| Smartsheet | Linked values show to people without access to the source, which appears as "Unknown Sheet" ([forum](https://community.smartsheet.com/discussion/76857/do-shared-users-need-access-to-other-sheets-from-which-cells-are-linked)). Any viewer of the source who may edit the target can create the link ([help](https://help.smartsheet.com/articles/861579-cell-linking)) | The leak of section 7: a reader passes values on |
| SharePoint Lists | Practitioners warn that views are no security boundary ([forum](https://techcommunity.microsoft.com/discussions/sharepoint_general/sharepoint-view-level-permissions/4468877)) | Say it in the dialog |
| Google Sheets, Looker Studio | Publishing can follow the original automatically; a published chart shows its data ([Sheets](https://support.google.com/docs/answer/183965?hl=en)). Hidden sheets stay reachable for viewers ([protect](https://support.google.com/docs/answer/1218656?hl=en)). Reports run with the *owner's* or the *viewer's* access ([credentials](https://docs.cloud.google.com/data-studio/data-credentials-article)) | The same two modes: fixed result with consent, or the viewer's rights |

None of the pages read describes handing a personal list over while keeping a draft of its columns. That part is our own design and has to be tried with people.

## 12. Worked cases

| # | Case | Result |
| --- | --- | --- |
| 1 | Bea publishes her Price list, then opens the Personal one and wants to change a price | She sees the live rows and "Open the live list". One price, one place |
| 2 | Bea wants to prepare next year's prices unseen | Fixed copy from the start; or a local copy "Prices 2027", published as its own table |
| 3 | Cyril's Personal report contains a risk list and three charts on it. He publishes | Risks go live in the Public report. The charts show 3 December. His draft goes on showing live risks |
| 4 | Ada adds a risk in Public. Cyril corrects a typo in the report | The risk stays. The charts keep 3 December until Cyril presses "Update numbers" |
| 5 | Dan's Orders show prices from his unpublished Products; Products show a margin from Costs | One page: Products needed, Costs needed only if the margin is shown. Dan leaves the margin out; Costs is never mentioned in Public |
| 6 | Eva can read the Salaries table in a Shared folder, draws a chart and publishes it | Refused: "Ask Ada, who owns Salaries". Had Ada allowed charts, only the drawn averages would go |
| 7 | Dan tries a poll in his Personal document; he shared it with Eva and Cyril, who answered. He publishes | "3 answers, 2 from others. The poll starts empty." Theirs go to Dan's Trash |
| 8 | Northwind's team has a task list in Shared. Bea publishes the plan that contains it | Public gets a fixed copy. The team works on. "The list itself" would take the team's rights away, and the dialog says so |
| 9 | Two reports by Cyril use the same Personal table | The second uses the Public table made by the first. Nothing is copied |
| 10 | Ada (reader) improves the Public poll in a private copy, adding a question, while 40 people vote | Her copy shows live totals without voting. Approval adds the question; all 40 votes remain |
| 11 | Dan's copy removes the column "Area" while Bea, the owner, renames it | Same key, two changes: back to Dan. Removed values stay restorable for the owner |
| 12 | Eva asks for her feedback to be removed; it also stands in a fixed copy from March | Row, log and copy are cleared; the copy says "1 row removed"; the March average stays |
| 13 | Cyril leaves. His Public price list is used daily, his Personal one was never shared | Public goes on, administrators name a new owner. The Personal one stays locked |
| 14 | Bea looks at who opened the poll and tries to work out who voted no | Names hidden: no times, mixed order, totals after closing. With 5 voters she may still guess; Atlas does not claim otherwise |
| 15 | Ada's assistant is asked to "tidy up the Public task list" | Without `editLive` refused, no copy made. With it, Ada's own rights apply and rows read "Ada, via assistant" |
| 16 | Bea deletes her Personal table after publishing | The list remains. If it was a fixed copy, it says it can no longer be updated |
| 17 | Cyril wants his Public list back in Personal; Ada and Dan have added rows | Refused: 12 rows are from others. He can withdraw it to the Trash, or make a copy |

## 13. Decisions only the owner can make

| # | Question | Recommendation |
| --- | --- | --- |
| G1 | Does publishing hand over the list instead of copying it? | Yes. From a Shared folder a fixed copy is the default, so the team keeps its list |
| G2 | May someone publish numbers drawn from a table they can only read? | No, unless its owner allowed it for that table |
| G3 | May people without any editing role change rows in Public, if the table's owner says so? | Yes. Otherwise polls and team lists cannot work there |
| G4 | May added columns go live without a review? | Yes; removal and widening not. A switch per table for strict review |
| G5 | May an owner or a respondent erase an answer for good? | Yes, for rows only, with a receipt. It is the first permanent deletion in Atlas and belongs to G-RETENTION, together with keeping times and the backup window |
| G6 | Is the promise about names final once someone has answered? | Yes |

## 14. Not proven

- Nothing was built or run. Handover by pointer, erasure in fixed copies and applying receipts after a restore are designs; agents 1 and 2 should test them.
- People may expect to edit the Personal list after publishing it. "Open the live list" needs a test with five people before anything else here, because the whole model rests on it.
- "5 answers" and "20 tables" are judgement, not measured.
- Cost of checking every viewer for every lookup column is unmeasured.
- The vendor pages were read in extracts, two of them forum threads, and no product was tried. What SharePoint shows for a lookup without access was not found in an official source.
- Whether hidden names and erasure satisfy a given law or works council is for the installing organisation.


# Citations

- [One concept](../outputs/2026-12-17-one-concept.md), which this study feeds and which decides where studies disagree.
- Links to outside pages stand beside the statements they support.
