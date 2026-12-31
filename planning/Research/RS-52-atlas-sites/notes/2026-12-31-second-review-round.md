---
type: "Research Note"
title: "Atlas Sites: second round, six independent reviews with other profiles"
description: "Second review round asked for by the owner on 31 December 2026, after the rework: a first-day employee, an account team lead, an assistant writing pages from the language draft alone, an accessibility specialist, a table owner with a privacy brief and an administrator each operated the reworked prototype and reported plainly. Holds what they agree on, what was corrected in the prototype afterwards, and the six reports as written."
tags: ["research", "note", "RS-52"]
timestamp: "2026-12-31T21:32:42Z"
status: "review"
---

# Atlas Sites: second round, six independent reviews with other profiles

Owner, 31 December 2026: "then do another round of review with other profiles." Six separate assistant sessions without the history of this work, and without the reports of the [first round](2026-12-31-five-reviews.md). Each got the [decision record](../outputs/2026-12-31-sites-decision-record.md) (D1 to D52), the [page language draft](../outputs/2026-12-31-page-language-draft.md), the [records plan](../outputs/2026-12-31-records-on-a-page-plan.md), the [rework note](../outputs/2026-12-31-rework-after-reviews.md) and the reworked [prototype](../outputs/prototype/sites-canvas.html), which each operated in Chrome. The reports are model judgement from a prototype with example content; no real user was asked.

## 1. What held up

Liked by two or more: rights that come from the table, with a plain note that names the owner; a linked record that opens read-only for someone without rights on its table; undo, the views a reader may switch, previous and next and a link in the record modal; a page made from a table, as a draft; an export check that names what leaves; the stored form (the assistant wrote four files from the draft alone that match the prototype almost line for line, and ids cost 8% of a page); focus rings, contrast and real elements (table, select, labels, a named navigation with a current page).

## 2. What they agree on

| | Finding | Who |
| --- | --- | --- |
| 1 | **A released page changes under four rules, and nothing records why.** Its own release; a shared block (review); an asset published anew (at once, D51); the record design and a table's buttons and views (at once, no draft). No preview of what a change reaches, no way back, no record of who released, exported or changed what | Administrator, assistant, table owner |
| 2 | **A table's owner is never asked and never told** when a page reads the table, shows it to more people, adds a form that writes into it, or exports its rows. A form on a table whose rows only owners change let a reader add rows | Table owner, administrator |
| 3 | **A launch hub without data blocks loses to the spreadsheet beside it.** The list is v1; the front page is kept by hand (figures, people, dates, updates typed) and will go stale | Account lead; in the first round the creator and the head of digital workplace |
| 4 | **Nothing on a hub page says who maintains it or when it changed**, and a typed number looks like a live one | First-day employee, table owner, account lead |
| 5 | **The canvas needs a pointer.** Every arranging action hangs on a bar that follows the selection; no target level is stated and the audit waits for v1. Alternative text exists for images only; heading levels are not constructed | Accessibility specialist |
| 6 | **The changes an assistant makes are named, not defined**: no written form, no revision per block, no rule for who allots an id, no refusals. Items in a block have no identity. A missing `can` reads as "everything". Order carries meaning nobody wrote down. YAML version and quoting are unstated; a page has no version key | Assistant, administrator |
| 7 | **Text written by other people reaches an assistant unmarked** (form answers, comments, shared blocks) | Assistant |
| 8 | **The export check understates what leaves**: names from a third table, people with faces, figures over all rows; the table owners are not asked | Table owner |
| 9 | **Nothing notifies anyone**: no word on assignment, no reminder, no "changed since your last visit", no comment on a record | Account lead, first-day employee |
| 10 | **A reader still meets an author's words**: "owns the table" beside a field "Owner"; "Ask for access" where the reader has a question; a sent request is not under "Mine" | First-day employee |
| 11 | **No limits and no screen for an administrator**: pages from tables without a brake, data blocks without a page size, no inventory of sites, drafts and tables read | Administrator |
| 12 | **The customer stays outside**, also in v1: a static export cannot open a design document or close an action | Account lead |

## 3. Corrected in the prototype after this round

Checked in Chrome with the five scripts, no script error:

- A page that is not released no longer shows in a reader's menu.
- A page made from a table gets a form only where its maker may add rows; otherwise the dialog says who can add one. This is a cautious default, not the rule: who may place a form on someone else's table is the owner's decision.
- A page made from a table gets an address of its own.
- The canvas status follows an assistant's edit.
- Enter and Backspace on a toolbar button no longer act on the selected block.
- A date that is not a date is shown as typed.
- An asset card shows a padlock only in an export.
- The site's main button, on the page it leads to, goes to the place where a row is added.

Not corrected: everything in section 2 that is a matter of concept.

## 4. The reports, as written

### First-day employee (reader, small laptop and phone)

#### 1. Verdict

In ten seconds I knew what this is, and the Requests page answered my questions fast. But Home asks me to believe it is current without one date or name on it, most of it leads nowhere, and on my phone the menu falls apart.

#### 2. What I like

- Requests: "7 Open, 1 Past due" at a glance; typing "tender" leaves one row; one click opens it.
- The record's first line says I may only read and names a person (Bea Author).
- Copy link is one click and the message shows the address.
- The form works for a reader and confirms: "Sent ... with the status New."
- Full view is calm, "Back to Atlas" has a label, Escape leaves it; the phone list as cards is readable.

#### 3. What I do not like

- **blocker (phone)** Full view at 390: the opened menu is blue underlined default links squeezed into the top bar and "Requests" is 17 px high and runs off the edge. It is styled only for the Export view. Nobody says which view a phone reader gets.
- **serious** Home says "kept current", but figures, diagram, chart, "Who to ask" and "Coming up" carry no date and no maintainer. Only "Updates" is dated. I would not trust "412 active partners".
- **serious** The three handbook cards show a padlock without explanation (the tooltip exists only for editors). I read "locked for you".
- **serious** The diagram cannot be enlarged, and nothing hints at it. On the phone its labels are about 6 px high.
- **serious** "New request" in the bar drops me at the top of a list; the form sits at about 970 px on a 720 screen. On the Requests page the button does nothing.
- **serious** The reader's note is in a builder's words: "Changing rows is for contributors of Partner requests. Bea Author owns the table", beside the field "Owner: None". Two meanings of "own"; I could not say who owns the request.
- **serious** "Ask Bea for access" sends at once: no message, no confirm, and it asks to change the whole table when I only had a question. The button looks the same afterwards.
- **serious** My own sent request is not under "Mine" ("No requests match"), and I can neither correct nor withdraw it.
- **serious** After an editor made a page from a table, my menu showed a second "Partners" leading to "This page is not released yet." A dead end, against "a new page starts hidden"; "released" is not my word.
- **minor** Late is only a brown date; "1 Past due" is not clickable; no late filter. The phone list cannot be sorted.
- **minor** "Open requests" (verb or state?), the view "Open", the chip "New" beside the button "New request". In Full view "New request" is primary-coloured beside the primary "Open requests"; the rework says it is not.
- **minor** Nine unlabelled rail icons, four tabs I never opened and a "4" come before the hub.
- **minor** Two bar menus can be open and overlap. Corner marks remain under the reading view. Phone controls are 26 to 32 px high.

#### 4. What is missing for someone like me

- Reaching a person from "Who to ask"; registering from "Coming up" (no year, no link).
- A question on a request, instead of asking for edit rights.
- "Sent by me", and what happens after sending.
- What changed on a page since my last visit.

#### 5. The one change

Put "maintained by, updated on" on every block that shows an asset or a number, and make each open or enlarge on click, with a plain label instead of a padlock.

#### Already intended, and what I could not check

Intended and working: record link, previous and next, a reader sending the form, the owner named, phone cards. Intended but not achieved: reader's words, hidden drafts, no crop marks, main button colour. The rest appears in neither `what-changed.md` nor section 12.

Not checkable: every button, card, diagram, person and date on Home does nothing for a reader in the prototype, as do notifications and tabs. Also other pages, real touch, Safari, a screen reader.

### Account team lead (the person a deal hub is for)

#### 1. Verdict

No, not yet. My team would open the action list daily and I would show the Full view to my boss, but the launch ships without the list (v1, D44), and the customer, who owns half the actions, can do nothing here even in v1.

#### 2. What I like

- Requests list (Read, Partners > Requests): Open / Mine / All, overdue date in colour, a "Past due" figure; assign, mark done and Undo worked first time.
- Record modal: previous/next ("3 of 7"), a link to one item, History. Good for the weekly call.
- At 430 px each row is a readable card with status, owner and due.
- "New page, from a table": a working Stakeholders page in under a minute, created as a draft.
- The export check is honest: "3 cards lead to Atlas, with sign-in", "9 rows of 2 tables leave Atlas".

#### 3. What I do not like

1. **blocker** The list is not in the launch. The insert dialog marks List, Record card and Form "v1"; the key figures dialog says "Typed values at launch". The launch hub cannot replace the spreadsheet, so we keep both and the hub loses.
2. **blocker** The customer stays outside. In the Export view the list is frozen ("Rows as they were at export"), rows do not open, the form is disabled, and the cards to the solution design and the story need a sign-in the customer lacks. Their project lead cannot read the design or close an action. I cannot mail a ZIP of HTML to an enterprise customer, and there is no PDF (approved default 13), so I am back in the deck.
3. **serious** The front page is kept by hand. Of 15 blocks on Home, five follow an asset (diagram, chart, three cards); key figures, people, dates, updates and links are typed. One update costs: pencil, double-click Updates, Add, date typed as 2026-12-31, Done, Release, confirm; editors only. By month three it is the out-of-date deck again.
4. **serious** Nothing tells anyone anything: no notification on assignment, no due reminder, no "new since your last visit" in prototype or documents.
5. **serious** An item has one Notes box: no comments, no mention, no attachment. The discussion stays in chat.
6. **serious** Stakeholders and meetings. The People block takes directory people; a typed customer CIO got a "?" face. A stakeholder map needs a table (v1). Each meeting note needs a hand-placed card and a release; no block lists "latest in this deal folder".
7. **serious** Starting and ending. Launch templates are product page and partner microsite, not a deal hub. I saw no way to copy a hub for the next account, and nothing for "deal closed" beyond "Hand over" and a 180-day unopened list in Settings.
8. **minor** List tools: one sort column (Owner then Due sorts by Due only), one status filter, grouping only as a board, no bulk change, no sorting at phone width.
9. **minor** The Dates dialog is a text box: "next Tuesday" shows "NaN INVALID DATE" on the page, and a past date stays under "Coming up".
10. **minor** "Assign to me" is offered on an item I already own.

#### 4. What is missing

- "My items across all hubs", and a roll-up across accounts for my boss.
- Deal facts (stage, value, close date) from the CRM, not typed twice.
- A customer-facing subset: I saw no way to export selected pages.
- Import of the existing spreadsheet and deck.

#### 5. The one change

Ship the list with the launch, inside a "deal hub" template whose front page fills itself: my open items, next dates and the folder's newest documents, read from tables and the folder instead of typed.

#### Could not check

Whether Atlas tables already notify or remind; an assistant drafting a hub from a deck (the prototype plays a canned edit); a site from nothing or from a template (not drawn); a copied item link opening for a colleague; Atlas on a real phone; one deal folder's rights carrying to site, tables and documents.

### An assistant as author (wrote pages from the language draft alone)

#### 1. Verdict

From the language draft alone I wrote four files that parse and match the prototype's block spelling almost line for line, so the page grammar is learnable and cheap. I cannot yet work against it: the change operations, the refusals and everything outside a page's blocks are unspecified, and hidden rules fill the gaps.

Characters: hub 3,109 (11 blocks; prototype Home 4,038 with 15), bugs page 986 (prototype Requests 1,444), record design 537 (prototype 459), patches 1,938.

#### 2. What I like

- Kind tables plus three examples were enough: my `can: [open, change]` list equals what the prototype writes after the same switches.
- Ids cost 8% of a page (330 of 4,038 characters) and make one-block changes possible.
- Rights come from the table and `can` only narrows; I cannot over-grant.
- References, not copies; no pins to maintain (D51).

#### 3. What I do not like

1. **blocker** Section 6 names operations but defines none: no written form, no page argument, no way to read the base revision, no rule for who allots a new id, no `before`, and not one refusal in the whole draft. I invented every patch. As written, one revision covers the whole draft, so a person typing anywhere voids my change. Default 17 still describes another tool (`repin`, `publish-snapshot`, no release).
2. **serious** Items have no identity. Adding one key figure meant resending all four formulas (280 characters). "Play an assistant edit" appends one FAQ item, which no listed operation can express.
3. **serious** A missing key means the opposite of what the draft suggests. With all four rights off the prototype writes no `can` at all; the draft says `can` "only narrows", so a model reads absence as "all the table allows".
4. **serious** Order carries hidden meaning. The filter is "by the first choice column shown" (list dialog, Tools) and the form's first question is required (records plan). My `columns: [title, area, severity, ...]` silently filters by area. Neither rule is in the draft.
5. **serious** Release by a person misses what reaches furthest and shows nothing. The record designer has only "Done"; its change is live on every list, while a typo in a text block waits for a release. The release dialog said "1 changed, List" after I removed every right, tool and button. After the assistant edit the toolbar still read "Released", without a Release button, until I changed screens.
6. **serious** "One spelling" stops before the values: no YAML version, quoting rule or key order. The prototype writes `date: 2027-01-14` bare; PyYAML returns a date object, `heading: No` is `false`, `4.20` is 4.2, and since directory ids are initials, `who: NO` is `false`.
7. **serious** Other people's text reaches me unmarked: form answers (any reader may send one), block comments ("Can we show the 2026 numbers here?" reads as a task), shared blocks, button labels, `help`. No read result says who wrote a text or that it is data.
8. **minor** The prototype never writes `to` (hero links and link list carry labels only), so link targets are undefined. Title and address live in page and site; "New page, from a table" produced a second `/partners`.
9. **minor** Twelve key names for two roles (`title, heading, caption, label`; `text, body, lead, about, note, a, intro, help`). `field` has two spellings despite rule 3; `rules: [locked, required]` is accepted. Ids are 34% of a record design. The pane's 4,800 budget is not in the draft; Home is at 84%.
10. **minor** Stale: the records plan shows the dropped short form; D49 speaks of pins D51 removed.

#### 4. What is missing

Operations for the site tree, record design, shared blocks, page title and address, page from a table, comments. A release request carrying my note and a diff. Every refusal with its remedy.

#### 5. The one change

Write the operations as a contract first: wire form, per-block revision, server-allotted ids, item addressing and refusals, for pages, record designs and the site alike.

Not checked: any refusal, section 6 in action, `to`, formulas beyond COUNTIF and COUNTIFS, the tables contract.

### Accessibility specialist (keyboard, screen reader semantics, WCAG 2.2 AA)

#### 1. Verdict

A reader can get through the Requests page by keyboard; an author cannot build a page without a pointer, and two keys do the wrong thing. The concept's whole commitment is one line (default 15), D24 and an "open" focus contract, and the audit waits for v1, the release where lists, modals and forms arrive.

#### 2. What I like

- Focus ring on every control reached: 2px, 7.5:1 light, 10.8:1 dark.
- Text contrast: every token at least 5.4:1 in both themes; input borders 3.4 to 3.5:1.
- Real elements: a table with column headers, native select and date, labels tied with `for`, a named `nav` with `aria-current="page"`; 0 of 43 icon buttons unnamed.
- Dialogs: role, name, `aria-modal`; focus stayed inside for 40 Tabs; the record modal returns focus to its row.
- Pills carry text; D24 is right; 320px reflows without sideways scrolling.

#### 3. What I do not like

1. **blocker, hole in concept. The canvas needs a pointer.** The bubble bar follows the selection and Tab changes the selection: 120 Tabs reached only the last block's bar; section layout, spacing and alignment were not reached in 200. Blocks move only inside their section, sections not at all; a block cannot be added to an existing section. No click-only alternative to dragging. 134 tab stops for 15 blocks. (2.1.1, 2.5.7)
2. **blocker, prototype bug; the documents have no shortcut rule.** With a block selected (focus selects), Enter on Release, on "Add a section" and on a page-menu item opened that block's dialog instead. Backspace on a toolbar button deleted a section without notice. Space works. (2.1.1, 3.2.1)
3. **serious. Focus drops to `body`** after page navigation, view switch, filter, sort, Mark done, form sent, Full view and every canvas dialog (Escape and Done). A colleague's change threw focus out of the search field. Prototype redraw, but the documents are silent on focus under live edits (D16). (2.4.3)
4. **serious, hole, worse than "open". Undo:** 7 seconds, outside the modal's focus trap, afterwards stop 58 of 58 (56 presses), target 34x20. It is the only correction for a delete. (2.2.1, 2.1.1, 2.5.8)
5. **serious, prototype. Nothing is announced:** "Saved", "It was put back", the form error, "Sent." and the row count have no live region; no `aria-invalid`, `aria-sort` or `required`. Send is a `span` that ignores Space. Inputs in block dialogs (Headline, Lead, Label) have no name. (4.1.3, 3.3.1, 4.1.2)
6. **serious, hole. Alternative text:** the page language gives `alt` to `image` only; chart, diagram view, illustration and whiteboard have `ref`. A diagram's alternative is its title, yet the release dialog says "Every picture has alternative text". (1.1.1)
7. **serious, hole. Heading order is not constructed:** Home jumps h2 to h4 and h3 to h6; Requests has no h1; the language has no level rule. The export view has no `main`, no h1, an unnamed `nav`, no current page. (1.3.1, 2.4.6)
8. **serious. Zoom:** at 200% (720px) the Due column disappears; at 320px rows lose column labels (a bare "None") and sorting; the modal's close icon is clipped. (1.4.4, 1.4.10)
9. **serious, prototype. Rows** are `tr tabindex="0"` with no role, Enter only; a read-only record is labels pointing at nothing; no skip link, 21 stops before content; a late date is colour and bold only. (4.1.2, 2.4.1, 1.4.1)
10. **minor.** Pressed view fill differs by 1.10:1; placeholder #757575 is no token, 3.47:1 in dark; sort buttons 20px high, "Add a section" 20x20; tabs without arrow keys.

#### 4. What is missing

- A stated target and an audit of editor and reader before launch.
- The editable YAML pane (D15) named as the supported non-pointer path.
- Generated text alternatives for diagrams and charts (Atlas has their YAML); a release check that tests them.
- A record that opens outside a modal.

Not checked: a real screen reader, Firefox, Safari, touch, voice control, forced colours; zoom was emulated by viewport width.

#### 5. The one change

Make every canvas action a named command on the block and section (move up, down, to a section; add a block after; section settings in the dialog). Drag becomes its shortcut.

### Table owner with a privacy brief

#### 1. Verdict

I would not sign this for v1: "a page can only narrow" holds for the record modal and nowhere else. A form, key figures, linked names and the export reach further than my table allows, and I am never asked or told.

#### 2. What I like

- A linked partner opens read-only for a non-owner and names me.
- A non-owner cannot redesign my record modal; the dialog says who can.
- A page made from Partners by a non-owner gets `can: [open]` only.
- A person confirms an export, and it names rows.

#### 3. What I do not like

1. **blocker. The form goes around the table's rights.** Site, "+", from Partners (owner MK, `change: owners`), as Bea, no owner. The dialog promises "Who may change rows stays as the table says"; the page carries a form "New partner". After release Bea and the plain reader Noor each added a row: Partners went from 6 to 8. Nothing rules who may place a form.
2. **blocker. No consent, no notice.** I rebound the Requests list to Partners; the release dialog says "1 changed, List, 49 readers see it at once" and names neither table nor owner. "Used by 1 list on 1 page" counts lists only, not figures, forms, record cards or link columns. Known as open; worse than stated.
3. **blocker. The export check understates what leaves.** It says "9 rows of 2 tables". The export view of Requests shows 7 request rows, 1 rota row, figures over all 9 rows, six partner names from a third, unnamed table (Castellan only in the dead form's select) and three employees with faces. Bea confirms, not the table owners. The full archive ("assets with their history") shows the identical check.
4. **serious. Person data is unanswered.** Readers tab: "Readers who are counted, not named: 6", which implies the other 43 are named. The "seen by" rules (D41) are in no document I was given; 13 months was approved for anonymous totals; the privacy check is still open. The reader Noor sees History with names. "Reading as" shows named colleagues: role or person, logged or not? The rota is a staff schedule any author can show to 49 readers.
5. **serious. Wrong numbers, silently.** I renamed the choice value Done to Closed in the table data: the released page showed "9 Open, 3 Past due, 0 Done", still "Released", no warning anywhere. A dropped column just vanished. Figures carry no source or date; Home's typed "412 Active partners" looks live while Partners has 6 rows.
6. **serious. Figures and names ignore the reader.** Noor sees Bea's counts; "only rows the reader may read" is only proposed (page language, section 4). The Partner column and the form's select show my row titles to every reader of Requests.
7. **serious. The record design has no draft.** The designer ends with "Done" and "saved", no release, although it reaches every page.
8. **serious. Delete.** The question says nothing about restoring; Undo is gone after 7 seconds; "restore for 90 days" is proposed, not decided (plan 7.3). Who restores, and is the owner told?
9. **minor.** Rebound to Partners, the list's YAML keeps `can: [open, add, change, remove]` and stale `views`.
10. **minor.** Hand-over covers a site owner who leaves, not a table owner.

#### 4. What is missing

- A register on the table: every page, block kind, audience, form and export, with date and person.
- A reader set on tables; `TABLES` declares only `owner` and `change`.
- Column classes (person data, not for export), an export log, a statistics rule a works council can read.

#### 5. The one change

A "use on pages" policy per table: reading notifies the owner; a wider audience, a form or an export needs the owner's yes; the export check lists rows, columns and person columns per table.

#### Could not check

The locked block for a reader without read rights, row rights, what "Review" shows, "Hand over", reading as the table owner, MCP, the tables contract. Finding 5 came from changing table data by script; the prototype has no table editor.

### Administrator of the installation

#### 1. Verdict

The concept is careful for one site with one owner and has no operating model for 500 sites and assistants drafting all day. I would not switch on follow (D51), data blocks (D44) or MCP drafting before there is a record of what changed what, limits, and one screen for me.

#### 2. What I like

- Rights come from the table; a page can only narrow them (`can`). As Noor Reader the modal offered "Ask Bea for access".
- Release and export are confirmed by a person (D30, D50); the assistant's edit stayed in the draft.
- The export check names what leaves: "9 rows of 2 tables leave Atlas".
- No code or store per site (D46): nothing to patch.
- Block ids and a base revision per change (D49) make audit possible.

#### 3. What I do not like

1. **blocker: Follow has no preview, rollback or explanation.** Asset dialog: "a new published version shows here at once". A released page changes under four regimes: its own release; a shared block ("9 pages in 3 sites ... goes through review"); an asset publish (same reach, no review); the record modal design ("Done", no draft, "Used by 2 lists on 2 pages") and the table's views and buttons (immediate). Asked why a page changed on Tuesday, I have nothing to show.
2. **blocker: No audit trail.** Found: 90 days of row changes and "Last export 12 December 2026 by Bea Author". Nothing records who released which page, who could read a site on a given date (site, folder "unless set here", table, asset: four layers), who got in through "can ask", or who exported which rows, although "whoever has the file needs no right on the table".
3. **serious: Data blocks have no limits.** `limit` and `sort` are "proposed and still open"; key figures are formulas counted per reader; lists follow the change stream. Worse than "lists at scale" admits: such a page is one click or one call. I made seven in a minute, no brake.
4. **serious: Drafts have no queue and no attribution.** The page list says "Draft has changes" without who or since when, per site only. With the assistant's change and mine in one draft, the release dialog said "1 changed FAQ, 1 removed Cards, Release as Bea Author": not whose. After the assistant's edit the canvas still said "Released", with no Release button, until I changed something (maybe the prototype). The session is an avatar "Claude, over MCP": no key, no session.
5. **serious: Unreleased pages show in the reader's menu.** As Noor the bar listed "Partners Partners Partners Partners Copy 3 Copy 4 Copy 5". D50 says hidden; on a deal hub the title is the leak.
6. **serious: Lifecycle is two sentences in Settings.** Folder owners "are asked"; a dead site "is listed for ... administrators", on a list that does not exist. Nothing on deleting a site whose shared blocks ("14 pages in 5 sites") others use, on restore, or on duplicates: five pages titled "Partners" all got `/partners`, an existing page's address.
7. **serious: Upgrades.** A page has no version key (only `title`, `address`, `sections`; the proposed site has `site: 1`, the record design none) while kinds still move (D52). D36 holds major design changes only for sites "on the web"; at launch none is, so all sites change at once.
8. **minor: The full archive** ("for moving") says nothing about ids on import or other people's tables. Redirects (default 10) have no place in the site YAML.

#### 4. What is missing

An inventory of sites (owner, drafts by age, last opened, tables read); a lookup from any table, asset or shared block to every page using it; quotas and rate limits for MCP; a kill switch per block kind; restore of one site.

#### 5. The one change

One installation-wide ledger of every release, followed publish, shared-block and record-design change, export and access grant, with the person, the MCP key and session, and the pages reached. Build the administrator's screen and rollback on it.

**Not checked:** server behaviour, MCP, real conflicts, the shared-block review flow, the tables contract and "seen by" rules (not in the materials).

# Citations

- [First round](2026-12-31-five-reviews.md); [decision record](../outputs/2026-12-31-sites-decision-record.md); [page language draft](../outputs/2026-12-31-page-language-draft.md); [records plan](../outputs/2026-12-31-records-on-a-page-plan.md); [rework note](../outputs/2026-12-31-rework-after-reviews.md).
- The reviewers' scripts, screenshots and the assistant's four files stayed in the session that ran them and are not filed.
