---
type: "Research Note"
title: "Atlas Sites: five independent reviews of the concept and prototype"
description: "Asked for by the owner on 31 December 2026: independent reviewers looked at the Sites concept end to end, each from one perspective (reader, creator, designer, builder, head of digital workplace), operated the prototype in Chrome and reported plainly what they like and do not like. Holds what they agree on, four mistakes in the prototype and plan that the reviews exposed, and the five reports as written."
tags: ["research", "note", "RS-52"]
timestamp: "2026-12-31T20:26:25Z"
status: "review"
---

# Atlas Sites: five independent reviews of the concept and prototype

Owner, 31 December 2026: "a round with a subagent who looks at this concept end to end, from multiple perspectives: user, creator, designer etc. They should be critical and tell us plain what they like and what they do not like."

Five reviewers, each a separate assistant session without the history of this work. Each got the same brief, the [decision record](../outputs/2026-12-31-sites-decision-record.md) (D1 to D48), the [records plan](../outputs/2026-12-31-records-on-a-page-plan.md), the [canvas concept](../outputs/2026-12-31-canvas-concept.md), the [concept challenge](2026-12-31-concept-challenge.md), the [market comparison](2026-12-31-governed-composition-market.md), the app's design description and the [prototype](../outputs/prototype/sites-canvas.html), which each operated in Chrome before judging. No reviewer saw another's report. The reports are model judgement from a prototype with example content; no real user was asked.

## 1. What they agree on

| | Finding | Who | Seen in |
| --- | --- | --- | --- |
| 1 | **The form needs a right to add a row without the right to change rows.** As drawn, colleagues who should only ask must be able to change and delete every request | Creator, builder, reader | Read as the reader: the form is disabled |
| 2 | **Blocks have no identity in the stored page, and the short form moves them.** Comments on blocks, live editing and one-block patches need an address that survives a move; a pin is not in the YAML | Builder | Two identical blocks give identical YAML; setting a spacing step rewrites the section |
| 3 | **"Change one, every page follows" is not what is specified**: assets are pinned on save, follow is v1 | Head of digital workplace, builder | The chart's "Update the pin" |
| 4 | **No draft.** Every edit, a new page and an assistant's first try are live to readers at once; a reader's change cannot be undone | Creator, reader | "Saved" on the canvas; a new page lands in the menu |
| 5 | **One bar removes the double structure but does not say where one is**, and has no rule for a long menu. Tab, brand, menu and page title differ; no current page is marked; the primary colour goes to the site's button | Reader, designer | Read, One bar; ten menu items at 1100 px |
| 6 | **Pills as input controls do not scale**, and a modal does not hold 30 fields; a record has no address | Designer, reader, head of digital workplace, builder | Record modal |
| 7 | **Things are set somewhere else, without a link and without saying what they reach**: buttons and the modal design on the table, the header in the site. The site's own page has no owner, no access and no header controls | Creator, head of digital workplace | Tools tab, Site screen |
| 8 | **The launch blocks are for marketing pages** (pricing, comparison, logo strip, quote) while the target is hubs; nothing for people, dates, news or links | Creator, builder, head of digital workplace | Catalog |
| 9 | **The launch cannot be proven before everything is built** | Head of digital workplace, builder | D18, D34, D39, D43 |
| 10 | **Keyboard**: focus stays behind an open modal; blocks and sections cannot be reached without a pointer | Reader, designer | Read and Canvas |
| 11 | **Words collide**: site, page, hub, application; data table, list, table; record as block, modal and tab | Creator, head of digital workplace | Throughout |
| 12 | **Lists at scale are unspecified**: page size, per-reader counts, search, export of rows outside the rights system | Builder | YAML of the list |

Liked by more than one: rights that come from the table and that a page can only narrow; a page made from a table; the record modal designer; the plain line that tells a reader why a record cannot be changed; no script and always on theme; the quiet site screen; the host drawing the header (as a model).

## 2. Mistakes of the prototype and plan that the reviews exposed

1. **The form.** The tables contract already has the right `form.answer` (section 5): whoever may read the form may answer, and never gets a right on the table. The prototype tied the form to `table.rows.write`, and the plan did not say otherwise. The concept was right before this prototype; finding 1 is a mistake of this work.
2. **The pin is not in the YAML the prototype shows**, although D3 says the stored page is the YAML.
3. **The Columns tab says "The record always shows every field"**; with the modal designer that is false.
4. **A page made from a table offers "add" and "change"** on a table whose rows only owners may change.

Mistakes 1, 3 and 4 were corrected in the prototype and the plan the same evening and checked in Chrome: a reader without the right to change rows can send the form and still cannot change a record. Mistake 2 waits for the decision on block identity.

## 3. The reports, as written

### Reader (a colleague who uses the hub and its Requests page)

#### 1. Verdict

I find the Requests page and read the list in seconds; that part beats our spreadsheet. I would not trust it for updating yet: every click is final, nothing can be undone, and a request I mark done disappears from the page.

#### 2. What I like

- Requests is two clicks away under Partners; the list is clear at once (status pills, faces, overdue date in orange).
- Search also matches partner, owner and status, and is still set when I come back.
- Status and owner change with one click; History says who changed what.
- The partner opens in the same modal with Back and lists its requests.
- The form answers 'Sent. "…" is in Partner requests with the status New' and offers "Send another".

#### 3. What I do not like

1. **blocker: done requests vanish.** Read, Requests, open a row, "Mark done", close: the row is gone. The chips are New, In progress, Waiting only. Searching for it gives "No requests match. Clear the search or the filter"; that does not help. The "Done" figure counts it and cannot be clicked.
2. **serious: no Save and no Undo.** Escape keeps a half-typed note. Emptying the Request field is accepted and the modal title becomes "New request". "Open this partner" puts me in an editable partner: one click changes its tier. The delete message has no Undo and says "restored from the table"; I do not know where the table is.
3. **serious: adding is confusing.** "New request" opens an empty record whose primary button is "Mark done". There is no Add button; the row appears once I type and lands at the bottom. The same page has a second way, the form "Ask the partner team".
4. **serious: One bar does not tell me where I am.** The tab says "Partner hub", the bar "Kestrel", the menu "Requests", the page "Partner requests" twice. On Requests no menu item is marked (Home is bold on Home). Two Homes, rail and site. The only primary colour is "Apply", which I never use.
5. **serious: read-only is explained in an author's words.** "Changing rows is for contributors of Partner requests; that is set on the table, not on this page." No name to ask. As reader the link to the partner is gone. "New request" is silently missing; the reason stands at the page's end, under a complete disabled form.
6. **serious: keyboard.** Enter on a row opens the modal, but focus stays behind it: 17 Tab stops (rows, form, footer links) come before the modal. Focus is lost after each status click and after the delete icon. Escape does not close a menu.
7. **serious: phone (430 px).** The list keeps Request and Partner; status, owner and due are hidden.
8. **minor.** After "Mark done" the primary button becomes "Assign to me", which reopens the request. Empty values have three wordings ("Empty", "Nobody yet", "No date"). On the web the text still says "Open a request to read or change it"; the export date stands under the list, with no link to Atlas.

**Site in Atlas.** I want One bar, with what Tree does better: the tab title "Partner hub: Requests" and the current page marked. Tree shows me the author's things (a greyed "Security" page, the table "Partner requests" beside the page "Requests"). Full view suits presenting; its way back is an X in a dark pill.

#### 4. What is missing

- A link to one request, to send to a colleague.
- "Mine" and "All" (the table has these views, the page does not offer them); a click on a key figure to filter.
- A sign that a colleague changed the record I have open.

#### 5. The one change

Undo in the toast after every change (a field, Mark done, Delete), and a "Done" chip, so nothing I touch disappears.

#### Not checked

Browser Back and page addresses (the file has one address). Two people on one field: with the modal open, Dana's change did not show and my click overwrote it unasked; the plan lists this as not in the prototype. More than 7 rows or 3 people. Touch, a screen reader, other browsers.

### Creator (a programme manager who builds the hub)

#### 1. Verdict

"From a table" and the record modal designer would get me from nothing to a working Requests page in minutes. I would still not move my team: the intake form only works for people who may already change every row, and every edit I or an assistant make is live to readers at once.

#### 2. What I like

- "From a table": the dialog says what Atlas makes; the Partners page came out usable, with a "Partner requests 2" tab in the modal I never configured.
- Modal designer: the modal at real width; my label, help line and field order showed in the live modal on Read.
- The reader's line in the modal: "Changing rows is for contributors of Partner requests; that is set on the table, not on this page."
- Chips that warn: "Shared, on 9 pages", "Pinned at version 3, version 5 exists".
- Rebinding the list to Partners and cancelling restored my columns and buttons; undo took back all five canvas steps.

#### 3. What I do not like

1. **blocker** The form needs row-write rights. Read as Noor, "Ask the partner team": fields disabled, "Adding rows is for contributors of Partner requests". To let colleagues ask, I must let them change and delete everyone's requests.
2. **blocker** No draft. The canvas says "Saved"; "Done" only returns to the site; the Pages tab tracks "Since the last snapshot", which is v1. An assistant's first draft is in front of my team while it is wrong.
3. **serious** Five places to set one page, with dead ends. Tools tab: "Buttons are defined once on the table", no link, no way to make one. Catalog: "Frame, set once in the site", but the Site screen has no control for brand, the "Apply" button or footer. "Readers" is view statistics; I never found where I decide who may read.
4. **serious** Nothing tells me what depends on a table. A shared block says "9 pages in 3 sites"; the modal designer and the table say nothing. The list "reads a view, does not copy it" and key figures hold literal values (`"<>Done"`): a colleague renaming a status or editing the "Open" view changes my page silently. The designer for Partners (owner MK) opened from my page without any notice.
5. **serious** Typing in place on the shared call to action gave no warning. Its dialog says changes go "through review" and, below, "Changes show on the page as you type".
6. **serious** Everything I came for is v1. At launch I get hero, pricing, comparison, logo strip, quote. Nothing for a team hub (people, dates, news, link list). My wiki already does that.
7. **serious** Words collide: "Data table" (rows you type), "List", the table asset; "Record" is a block, a modal and a dialog tab; columns, fields, questions. Bound key figures are raw formulas in a dialog that says "Typed values at launch", with no table picker. About twenty concepts to hold.
8. **minor** "From a table" made a second "Partners" at `/partners`, at the root of the tree, without asking where.
9. **minor** Hidden rules: filter "by the first choice column shown"; the board groups by a column I cannot pick; phone width drops Status and Due.
10. **minor** The "add section" plus shows only on hovering a thin band.

#### 4. What is missing

- A way in from my spreadsheets: import, or "new table" from the list's Data tab.
- A hidden or draft state per page.
- "Used on N pages" on a table, its views, columns and modal.
- A link from each "set on the table" or "set in the site" note to that place.

#### 5. The one change

Give the form a submit-only right: anyone who can read the page may add a row, without being able to change the table.

#### Not checked

The table editor (rights, buttons, views, columns), table creation, header and footer editing, YAML editing, empty and template pages, an assistant building a whole page, form rules in DG-590. Eleven screenshots viewed; the rest read from page text.

### Designer (a senior product designer)

#### 1. Verdict

The quiet parts (Site screen, insert dialog, reader's modal) could ship as Atlas; the data parts (pill inputs, the list, One bar) read as a second product and break at real size. The v1 centrepiece, the record modal, rests on what the owner already rejects: pills everywhere.

#### 2. What I like

- Site screen: one tree table, status as dot plus word.
- Reader's record modal: plain values, one sentence says why.
- Insert dialog: 22 kinds as drawn thumbnails.
- Section selection by corner marks, not a box.
- "New page, from a table" says what Atlas will make.

#### 3. What I do not like

1. **blocker: pills are the input control.** Record modal: Kind, Status and Owner are 12 pill buttons; at 430px Owner takes four rows. Unselected pills are tinted too, so selection is only a 2px ring. Twelve options or 200 people cannot work. Four pill dialects coexist (status, filter, choice, block chip); Atlas's badge is a 2px tag.
2. **blocker: One bar has no rule for width.** Ten top-level items at 1100px (cloned in the running page): labels wrap in the 48px bar; "Reading as", edit and More leave the screen. Also: no breadcrumb, no current-page mark, tab says "Partner hub" and bar "Kestrel", page still on the dotted artboard. Tree looks most like Atlas but drops brand and main button. Only Full view keeps the site's identity; its floating pill covers content.
3. **serious: primary colour rule broken.** One bar gives the toolbar's primary slot to the site's "Apply"; the same page has a lime "Send" and primary-tinted "In progress" pills. Canvas "Done" is primary but only repeats the breadcrumb. The modal designer shows two lime buttons.
4. **serious: the modal does not hold 30 fields.** 27 fields at 1100 by 700 (cloned): 437px visible of 1,620, with no address, next/previous or full-page form. Fine for 7.
5. **serious: the block dialog is a side panel in disguise.** Docked to one side under a scrim, it covers the headline it edits and the list's first column.
6. **serious: bars sit on content and on buttons.** The Field bar covers the Request input (designer); the chart's bar lies on "Add a block"; the section bar sits on the gap "+"; at phone width it spans 361 of 390px. A selected, commented block carries six marks.
7. **serious: keyboard.** Blocks and sections are not focusable, so layout, spacing, move and delete are pointer-only; grip and gap "+" appear only on hover. A record opens with Enter, but focus stays behind, is not trapped, and is lost on close.
8. **serious: a second product.** Against DESIGN.md: weight 700, -0.025em tracking and a 34px title on the Site screen; list header on a black rule, not the tray; scrim 12 to 32%, not 60%; black fills as a second accent (pressed filter, three pressed groups in the section bar).
9. **minor: one thing, several times.** Status pills and "Mark done" do the same; board columns, filter pills and key figures repeat one breakdown; footer line and History repeat the last change. No Save is right, but the modal lacks a "Saved" sign.
10. **minor: the designer copies the page bar.** Share, Comment and Duplicate on a field; spacing steps on a form; nothing says the design reaches every list. The list dialog has six tabs; two hold one control.
11. **minor: contrast and craft.** Dark "In progress" pill text 3.8:1; filter pill border 1.3 to 1.4:1; overdue shown by colour and weight alone; the phone list drops Status; the eye means "read" on the canvas and "in the menu" on Site. Muted text passes (6.0:1 light, 6.5:1 dark).

#### 4. What is missing

An overflow rule for the bar; the list at scale (paging, sticky header, bulk actions, loading and error states); a record address; a focus contract for dialogs.

#### 5. The one change

Use a select and a people picker (the table editor's, if it has them) in the record modal, form and filters; keep the pill only as a read-only status tag.

Not checked: the real Atlas app (DESIGN.md only), screen readers, touch, Firefox, Safari, a real 30-field table. Contrast computed from styles.

### Builder (an engineer who implements it and connects assistants)

#### 1. Verdict

The page language is cheap to write (Requests: 1,251 characters) but not safe to patch, comment on or edit live: blocks have no identity and one section has two spellings. "Rights come from the table" covers changing rows and is silent on adding, aggregating and exporting, where the application and 1M-row claims get decided.

#### 2. What I like

- Rights, record layout and actions live with the table (D47): one place to enforce.
- Actions are declared field sets (`set: {status: Done}`): no code, auditable.
- The host draws the site header (D48): the right model.
- No outside images, embeds or script.
- As Noor Reader the modal showed plain values, the reason, and only Close.

#### 3. What I do not like

1. **blocker: blocks have no identity.** Duplicating the text block gave two byte-identical YAML entries; the prototype keeps `b3`/`b144` in memory only and drops the chart's pin from the YAML (`ref: ws/ch-revenue`, no version). D17 (comments on blocks), D16 (live), default 17 ("a patch of one block") and default 6 (pins) need an address that survives a move. D3's "the stored page is YAML" is already untrue for pins.
2. **blocker: the short form moves addresses.** Setting spacing on the FAQ section turned `- faq:` at `sections[5]` into `- spacing: roomy` / `blocks:` / `- faq:`. Index paths, anchors and concurrent patches break. Unruled (canvas concept 3.1): refuse it.
3. **blocker: no add-only right.** As a reader the form is disabled: "Adding rows is for contributors of Partner requests". An intake form then needs every asker to hold `table.rows.write`: each can change and delete everyone's rows.
4. **serious: `can` is presentation, filed under rights.** The table editor and MCP still allow what the page hides. All four switches off removes `can:` (absent = nothing); D12 says absent = default. With `can: [open]`, `actions: [done, take]` stays stored and dead. The designer accepted `rules: [required, locked]` together; both bind only this modal.
5. **serious: key figures leak and do not scale.** `'=COUNTIF({status}, "<>Done")'` counts the table, not the list's `view`. The server must count only rows each reader may see, so results cannot be shared: several counts over 1M rows per reader per change. Needs a formula subset compiled to indexed SQL. Models will get the nested quotes wrong.
6. **serious: the list has no limits.** No page size, sort or search columns in the YAML. Filter and board group by "the first choice column shown" (`as: board` names no column), so reordering `columns` changes behaviour. Counts, search and live membership for 500 subscribers are unspecified.
7. **serious: export takes rows out of the rights system.** The export view printed every row, owners' names, and all partner names in the form's select. No row cap.
8. **serious: the MCP surface is short.** Default 17 has no move, insert or delete of a block, nothing for the site's bar or tree, no base revision. Modal design and actions belong to the table tool. Row text typed by others reaches an assistant through a page read: return bindings, not rows.
9. **serious: the launch contradicts its target.** D19 keeps pricing, comparison, logo strip and quote after D37 chose hubs. D42 keeps the ZIP, so D31, D24 and D32 (second renderer, 19 static forms, parity proof) stay for a file D43 gives no outsider. D40 sends partners to the v1 snapshot, where D44's form "works in Atlas". D48 costs three renderers of one header.
10. **minor.** D47 "same modal" against per-list `actions`; the Columns tab says "The record always shows every field", the designer removes fields. D35 "every site follows" against default 6 (pinned).

#### 4. What is missing

Stable ids and a revision for patches; insert-only and own-rows rights; `limit`, `sort`, `group` on the list; the site's stored form (not shown); a record address (plan 7.6); the four human-only actions (D30 names none).

#### 5. The one change

Give every section and block a short stored id, drop the short form, and specify patch, anchor, pin and live operation against it before any spike. Then launch page, site, MCP and canvas with eight kinds and read-only lists; no ZIP.

Not checked: tables contract, DG-659, DG-590, DG-596, editable YAML, real load.

### Head of digital workplace (decides whether the tool comes in)

#### 1. Verdict

I would not let this in as "one place for hubs and small apps": at launch it does what my intranet and wiki do, for readers who first need an Atlas account, and in v1 it becomes a second list tool without workflow. I would allow it for teams whose assets already live in Atlas.

After the demo, in one sentence: an on-brand page builder with a request tracker, inside a diagram workspace. The documents claim "a front page for living assets"; the demo shows a partner marketing page ("Become a partner", "Apply") and a tracker, not an internal hub (D37, D40).

#### 2. What I like

- One bar (D48): the hub sits in the Atlas shell with no second header.
- Rights come from the table; a page can only take away.
- "New page, from a table" made a working page in one click; 824 characters of YAML I could audit.
- No script, always on theme: nothing to security-review per hub.
- Full archive and static ZIP at launch (D42): an exit route.

#### 3. What I do not like

1. **blocker: no reason to switch at launch.** Team and project front pages (D40) have a home in every intranet and wiki. The concept challenge (section 2) says the value grows with the number of assets; my company starts with none. The strong cases, customer and partner hubs, are v1.
2. **blocker: "change one, every page follows" is not what is specified.** Default 6 pins assets at saving. The diagram dialog says "The page pins the version you save with"; the chart offers "Update the pin". At 5,000 pages somebody clicks page by page. Follow is v1 (DG-632).
3. **blocker: nothing can be proven before everything is built.** One complete launch (D18, D39), 13 new block kinds (D19), canvas, live editing, comments (D10, D16, D17), no interviews (D34), no outsiders (D43), kill criteria void (section 10). Then an application builder in nine work packages (D44 to D47).
4. **serious: nobody visibly owns a site.** The breadcrumb reads "Personal > Partner hub": a hub with 2,114 views in one person's folder. The Site screen has no owner and no access tab; "Readers" is statistics.
5. **serious: two "changes everywhere" mechanisms, two rule sets.** A shared block's dialog says "used on 9 pages in 3 sites ... goes through review". The record modal and buttons (D47) are reached from one page's list dialog, and Done gives a toast: no affected pages, no review, no word on who may do it.
6. **serious: the differentiator is a caption.** Shared block rows do not open: no "Used in" list, no review queue, no impact preview. Readers never see it; I looked and it is not there.
7. **serious: the tracker loses to the list tool my teams have.** No workflow (D46), no notification on "Assign to me", no address for a record (plan 7.6).
8. **serious: the words promise a website.** "Sites", an "On the web" tab, a "Since the last snapshot" column. Site, page, hub, application and "site page" (default 18) name one thing.
9. **serious: no rule for which thing to make.** Page versus document is open (challenge 4.6); list block versus table view versus dashboard is not addressed.
10. **minor:** the shared block dialog says both "goes through review" and "Changes show on the page as you type".

#### 4. What is missing

- Lifecycle: transfer when the builder leaves, a stale and orphaned hub report.
- An administrator's view across all sites, tables and shared blocks.
- Who is told when a pinned asset, shared block or table design changes.
- Request access from the locked note.
- The accessibility audit (default 15 defers it to v1).

#### 5. The one change

Before the canvas: one real team runs one real hub for four weeks on a thin slice (the six existing blocks plus text and asset card, assets followed instead of pinned), with a written kill criterion.

#### Not checked

Nothing is built. No site access screen, "More" menus (inert), locked block, board, MCP, scale. Rivals judged from general knowledge.

# Citations

- [Decision record](../outputs/2026-12-31-sites-decision-record.md), [records plan](../outputs/2026-12-31-records-on-a-page-plan.md), [canvas concept](../outputs/2026-12-31-canvas-concept.md), [concept challenge](2026-12-31-concept-challenge.md), [market comparison](2026-12-31-governed-composition-market.md).
- [Tables contract](/Research/RS-45-user-tables/outputs/2026-12-18-contract.md), section 5 (`form.answer`).
- The reviewers' scripts and screenshots stayed in the session that ran them and are not filed.
