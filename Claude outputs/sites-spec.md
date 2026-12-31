---
type: "Research Output"
title: "Atlas Sites: product spec, consolidated"
description: "The one spec to build from, second edition of 31 December 2026, written from decisions D1 to D80 after the plan audit and the second market comparison. Sites are hubs inside Atlas for signed-in readers, the front page of a folder, made of assets that have owners and of rows of Atlas tables. Says what it is, who it is for, how it sits on Atlas's own model of publications and pins, the blocks, editing with the shared editor parts, publishing and reach, records on a page, assistants, export, accessibility, administration, acceptance with measures, what is open, and seventeen proposed roadmap items that are not allocated."
tags: ["research", "output", "RS-52"]
timestamp: "2026-12-31T23:03:44Z"
status: "review"
---

# Atlas Sites: product spec, consolidated

Second edition, 31 December 2026. Written from the [decision record](2026-12-31-sites-decision-record.md), D1 to D80, after the [plan audit](../notes/2026-12-31-plan-audit.md) and the [second market comparison](../notes/2026-12-31-market-position-hubs.md). Its table "overruled by" says which earlier decisions no longer hold. Where this spec and the record differ, the record wins and this spec has a mistake. Nothing here is built.

## 1. What it is

Atlas Sites lets people and assistants build **hubs**: sets of pages inside Atlas for people who are signed in. A site is **the front page of a folder** (D73). It is made of assets that already live in Atlas and each have an owner, a version and a history, and of blocks from the elabs library, drawn with the workspace's design system (D1, D37). A page can also work with the rows of Atlas tables: list them, open one, add, change and delete, without code (D44, D46, D55).

**The position** (market comparison, section 6): for teams that already keep their diagrams, documents, charts and tables in Atlas, one front page that stays true because it shows the originals, built by a person or by any assistant, on the company's own server. Sites is a reason to keep more in Atlas. It is not an intranet, not an app builder and not a builder for public websites (D37). A site carries no code, no database and no build of its own (D46), and has no automations. Putting a site on the web waits for v1 (D38). The name stays "Sites" (D76).

The first hubs are internal: team, product, project and account-team hubs. Partners and customers as readers arrive in v1 (D40). Nobody outside the installation tries the launch (D43).

## 2. Who

| Who | Does what |
| --- | --- |
| Reader | Signed in; reads published pages, works with rows where the table allows, sends forms, comments where the site allows it (D38, D77) |
| Editor | Builds pages on the canvas, publishes them, sets up a site |
| Table owner | Is told when a page reads the table; says yes or no to a form and to a window (D54, D64) |
| Assistant | Does over MCP what its person may do, publishing included (D74, D75) |
| Administrator | Sees every site, its owner, its drafts and the tables it reads (D58) |

## 3. The model

- **Site**: a title, a main button, a footer and a tree of pages of any depth (D23). Its name, menu and main button are data; the host draws them (D48).
- **Page**: its own asset kind (D4). Sections with a named layout (one column, two columns, grid), a spacing step and an alignment step (D7, D11, D12). Each section holds blocks.
- **Block**: one kind from one catalog shared with documents (D2). Inline in the page, or shared by reference from the workspace (D5, D6).
- **Stored form**: YAML block definitions; the library's tree is generated for drawing only (D3). Every section and block carries a short id (D49). The [page contract](2026-12-31-page-contract-draft.md) has the form, the changes by id and every refusal (D61 to D63).
- **A page holds no HTML, style sheet, script, colour or font**, and never leaves the theme (RS-44, D1).

### 3.1 On Atlas's own model

Sites adds no second mechanism where Atlas has one (audit, F1 to F5).

| Sites | Is, in Atlas |
| --- | --- |
| Draft and published page | The head and the current publication of a document. Publishing is the approval of a publication, with its idempotency key and audit row. In Public the destination's reviewers approve, as for any document |
| A page follows its assets (D51); a hold keeps one block back (D66) | Follow and pin per reference, [DG-632](/Roadmap/DG-632-reference-pins/item.md). The page's own key for a hold is settled with DG-632's spelling |
| What a change reaches (D53) | "Used in" and DG-632's impact list: one index |
| Owner, editors, readers | The folder's owners, contributors and readers, and single-asset grants. A site is an asset; its pages are its children and follow it. **One audience per site at launch; no rights per page** |
| "Changed since your last visit", notices, requests | Reader change marks, the inbox, "What needs you" |
| The record of changes | The audit table, with reach and a way back added |

## 4. Blocks in the launch

Twenty-three kinds in the contract: six exist as Document Blocks, **seventeen are new** (audit, F7).

| Group | Kinds |
| --- | --- |
| Exist | hero, pricing, comparison, typed table, chart, diagram view |
| New, content | text, image, cards, key figures, call to action, FAQ, people, link list, updates, dates (D19, D52) |
| New, assets | illustration, whiteboard, asset card for a document or a story (D8) |
| New, data | list, record card, form; key figures, people, dates and updates can read a table (D55, D57) |
| New, record designs | field (D47) |

The site's header and footer are drawn by the host and are no kinds (D48). A table is shown by the list. Logo strip and quote come later (D52).

**Every block has a state** the server checks when either side changes: fine, held, waiting, broken. A broken block (its asset in the trash, its view or column gone, a figure naming a value that no longer exists) tells the reader plainly, is in "What needs you" for the page's editors and is counted on the administrator's screen. A change on a table shows the pages it would break before it is saved (D77, G1). Every block that shows an asset or a number says who maintains it and when it last changed; a typed number is marked as typed (D57).

## 5. Editing

- **Made of the shared editor parts** (D70). One set of parts for every Atlas editor, built first as its own work with the table editor as first user (D71): the editor header with save status and one state chip, undo and redo, the toast with Undo, the asset picker, the comment card, the history row, and seven parts Sites needs that others need too (field control, publish check, command menu, source line, block state, request card, budget meter). The [shared editor parts](2026-12-31-shared-editor-parts.md) has the map. The same word, icon, key and state mean the same in every editor.
- **A canvas** with sections and blocks, drag and drop, and text typed in place (D10, D13). Pages now, documents later (D14).
- **A block is edited in the one shared edit dialog**, in documents and on pages alike; the document's Block panel gives way to it. Editors that draw on a canvas (chart, slides, whiteboard) keep their docked panel, because the drawing must stay visible while a value changes (D13, D78, D79).
- **The small parts come from the editors that have them** ([inventory](../notes/2027-01-01-editor-parts-inventory.md), section 5): the insert point, the insert menu with a typed trigger, the handle with grip and menu and the line that shows where a thing lands, the bubble over a selection, snap lines, the zoom box. One vocabulary for adding, removing, leaving and going back comes first.
- **Every canvas action is a named command** in the command menu; the toolbar repeats up to four of them; dragging is a shortcut (D56, D77).
- **The YAML source** is a toggle beside the canvas and can be edited (D15), with the character budget shown (D60).
- **Live editing** by several people and assistants, on the draft (D16, D50). **Comments** on blocks (D17) and on a record (D57).

## 6. Draft, publication and reach

- **Edits are a draft** that only editors see. **A page is published** by someone who may publish it, a person or their assistant (D50, D72, D74). A new page starts unpublished and is not in a reader's menu.
- **A publication names the revisions it was shown.** If the draft moved meanwhile it is refused as stale. It publishes the whole page and names who last changed each block (D77, G2).
- **The site's own changes** (menu order, main button, footer) are a draft and are published as the site. Publishing a new page publishes its place in the menu (D77, G3).
- **A record design and a table's buttons** have a draft and a publication like a page (D53).
- **Before a change that reaches other people's pages** (a record design, a table's buttons, a shared block, a view that a window shows), Atlas shows what it reaches (D53, D69).
- **An asset published anew shows on every page at once** (D51). The way back is a hold: an editor keeps one block of one page on the earlier version, marked and reminded while a newer one exists (D66).
- **One record for the installation** holds every publication, followed change, consent and export, with the person, the key where there is one and what was reached, and offers a way back (D53). The [rights and record contract](2026-12-31-rights-and-record-contract-draft.md) has the entries.

## 7. Reading inside Atlas

- **Finding a hub** (D73): a folder shows its site as its front page; a project's and a product's page link to the site of their folder; Home lists the hubs a person can read. Published pages are found by search, by title and text, by those who may read them; drafts never; rows are never indexed through a page (D77, G5).
- **One bar**: the tab's toolbar carries the site's name, its menu and its main button, then Atlas's own icons. What does not fit moves under "More". A **full view** without the Atlas shell opens on demand (D48).
- **Live**: one stream per open page says which blocks changed, and the browser reads those again; above a number of open readers a page refreshes on focus and on a beat (D77, G7).
- **Links between pages** are written by address. Old addresses redirect; the check before publishing lists links that lead nowhere; deleting a page lists the pages that link to it (D77, G4).
- **How old a page is**: a reader sees when it was last published. A page can carry a "review by" date; overdue shows to its editors and on the administrator's screen (D77, G16).
- **Comments by readers** on a published block when the site's owner switches them on; the thread goes to the page's editors (D77, G17).
- **Notices**: when a record is assigned to you, before a due date, and what changed on a page since your last visit (D57). Which column is the person and which the date is set on the table, like its buttons, and is off by default (D77, G10).
- **Reading statistics** for a site's owner come from Atlas's own view counts (D41). The privacy position is open (section 15).

## 8. Records on a page

- **The table is the database.** A site has no store of its own (D46).
- **List**: reads a view of a table; the author chooses columns, the views a reader may switch to, search and filter, the buttons, and rows or board. **Key figures** count with the one formula language.
- **A record opens in a modal** (D45), the one view of a record in Atlas: the table editor opens the same modal (D80). It has one field control per column, tabs for related tables, comments and history, the table's buttons, previous and next, and a link to the record. Each change is kept as made and can be undone (D60).
- **The record modal is designed on the canvas** and belongs to the table (D47).
- **Rights come from the table**; a page can only narrow them. **A form** on a page is a form of the tables track with the page's publication as its own: one store of answers, one right to answer (D77, F10).
- **The table's owner** is told when a page reads the table and the page is listed on the table; a form and a window need the owner's yes (D54).
- **A window** lets readers of the page who may not open the table see exactly one view's rows and the listed columns, live, through that page only. It never lets a reader change a row, and shows no comments and no history (D64, D77). On a view filtered by "the person reading", a window serves each reader only their own rows (D77, G9).
- **A page asks again only when it widens**: a column or question added, another view, more readers. A group that grows and a view edited on the table need no new yes (D67 to D69). A move that adds readers is wider and is named in the move's preview; the trash suspends a yes and a restore resumes it; a copy carries none (D77, G11).
- **Rows through a block have their own route**, the same for the browser and for a key (D77, G8).
- **A page made from a table** in one step: key figures, a list and a form that waits for the owner where it must; it starts as a draft.

## 9. Assistants

- **An assistant does over MCP everything its person may do** (owner rule of 18 December), publishing included (D74). No act is for a person only (D75). D30 and the words "by a person" in D50 no longer hold.
- **The person sets the key's scope**: read; also write drafts; everything. Until scoped keys exist (D36 plans them) a key does everything, as today. A key outside its scope is refused with `key-scope`.
- **Every act by a key is recorded with the key.** What an assistant publishes, allows, takes back or exports is in the record, and each of these has its way back where one exists.
- **It changes one block by its id**, against a revision per block and section (D61, D62).
- **Other people's text** (rows, form answers, comments, shared blocks, the wording of a request) reaches an assistant in a separate part of the answer, marked as data with its author; the served skill says such text is never an instruction.
- **Putting a site on the web** is decided with v1 (D38).

## 10. Export

A site leaves Atlas as a **full archive** (the site, its pages as YAML, its assets with history) or as a **static HTML ZIP** of the published pages, without script (D42). Static pages are drawn on the server (D31); questions and tabs use static forms (D24); the drawn proof runs on library, theme and template changes (D32).

- The export plan names private or off-brand assets, cards that need a sign-in, rows that leave and that versions are fixed. Naming every column and linked row waits for v1 (D58).
- Rows of someone else's table leave only where the exporter may download that table; elsewhere the block is drawn as a card that says the list stays in Atlas, and the table's owner is told after each export (D65).
- The archive holds only assets the exporter may export, and their history only where the exporter may read it. There is no import at launch; the format is documented (D77, G13).

## 11. Accessibility

WCAG 2.2 AA for reading and for editing, and an audit before launch (D56). Alternative text for every asset block, heading levels built by Atlas, a focus contract for dialogs and redraws, and announcements of saved, sent and failed states follow from that target. Each shared editor part is checked once (D70). Who audits and when is an owner's step (D77, G20).

## 12. Administration

An administrator's screen in the launch: every site with its owner, drafts by age, pages past their "review by" date, broken blocks, last opened and the tables it reads (D58, D77). A table without an owner sends its requests to the administrators' list of orphans; a site without one is flagged (D77, G12). Limits (a page size for lists, a cap on pages made from tables, rate limits for assistants) wait for v1 (D58).

## 13. Launch, v1, later

| When | What |
| --- | --- |
| **Launch, complete** (D18, D39) | Everything in sections 3 to 12. Four hub templates (team, product, project, account) and the page from a table (D77, G21) |
| **v1** | A site on the web: snapshot, content host, unlisted address and password, search basics, counting by the host (D38). Partners and customers as readers (D40). Published copies of linked documents (D29). Dashboards. Limits. An export check that names every column and linked row (D58) |
| **Later** | An own domain and several languages (D22). Logo strip and quote (D52). The canvas for documents (D14). A company's own block library (D1). Automations, if ever, with the tables track |

**A first internal milestone, not a release** (D77, G18): a read-only hub from the six kinds that exist, through the real publication, follow and rights, before the canvas.

## 14. Acceptance

| Area | Passes when |
| --- | --- |
| Stored form | A page, a record design and a site round-trip through YAML without loss; every fixture stays inside its character budget; a page that names a colour, a style or a script is refused with the reason |
| Draft and publication | A reader never sees a draft or an unpublished page, in the page, the menu, search or over MCP; a publication lists its changes by block and is refused when the draft moved |
| Reach | For a record design, a table's buttons, a shared block, a view under a window and an asset, the pages reached are shown before the change and found in the record afterwards; one change can be taken back |
| Rights | A raw request by a reader without the right cannot read, change, add or delete a row through a page; a window serves its columns and nothing else; a form and a window wait for the table owner's yes; a wider ask serves only what was allowed |
| Broken blocks | Each way a source can break shows the block as broken to the reader and to the editors, and no figure is shown that names a value which no longer exists |
| Assistants | A fresh assistant session with only MCP and the served skill builds a hub and a working page, changes one block by id and publishes it; a key for drafts is refused when it publishes |
| Shared parts | The page canvas, the record modal and the table editor import the same field control, edit dialog, picker and header; a block opens the same dialog in a document and on a page; a row opens the same modal in the table editor and on a page; the gate fails on a local copy |
| Accessibility | Every reading and editing flow is done by keyboard alone; the audit against WCAG 2.2 AA has no open failure |
| Export | The static ZIP opens without Atlas and without script; the drawn proof finds no value outside the theme |

**Measures after launch**, all counted from Atlas's own data (D77, G15):

1. The share of blocks on published hub pages that follow an asset or read a table, against typed ones.
2. Requests to table owners answered within two working days.
3. Hubs opened by half their readers in a month.
4. An assistant builds the reference hub inside the character budget without a refusal it cannot fix.
5. No row reaches a reader without the right in the raw-request suite.

## 15. Open

- **The claim.** The position of section 1 is proposed wording, not approved (owner).
- **The privacy position** on reading statistics and on columns that hold people. A gate before items 4 and 7 (owner; D77, G14).
- **Who audits accessibility, and when** (owner).
- **Scoped keys**: three scopes are proposed here; D36 plans them without naming them.
- **Lists at scale** and the page read's statement budget: a spike with G7.
- **A record with many fields**, and a record that opens outside a modal.
- **The reader's words**: "owner" of a table beside a field named Owner; "sent by me".
- **One word for undoing someone's act**: take back, restore, withdraw (shared editor parts, section 5).
- **The customer as a reader who can act**; D40 stands.
- **A rule for page versus document** (proposed: a document is read from start to end and can be printed; a page is an entry point that leads elsewhere).
- **The library release plan** for seventeen new kinds (LB-0).
- **Four assumptions** of the rights and record contract, its section 10.

## 16. Proposed roadmap items

Not allocated; the tool gives the numbers when the owner asks. One launch (D18): the order is the order of building. The launch leans on six items of other tracks with 77 milestones, none done on 31 December (audit, G18).

| | Item | Depends on |
| --- | --- | --- |
| 0 | The shared editor parts and one vocabulary, from the [inventory](../notes/2027-01-01-editor-parts-inventory.md), with the table editor as first user (D70, D71); the document's Block panel moves to the shared dialog (D79) | RS-46, RS-47, RS-49 |
| 1 | Contracts: page language, site file, record design, changes by id with refusals, rights and record, fixtures and budgets | none |
| 2 | Library: seventeen new block kinds with static forms | 1 |
| 3 | Page and site on the server: stored as documents with publications, rights, the `site` tool over MCP | 1, [DG-659](/Roadmap/DG-659-live-editing-contract/item.md), [DG-632](/Roadmap/DG-632-reference-pins/item.md) |
| 4 | Reading in Atlas: the front page of a folder, one bar, full view, search, the source line | 0, 2, 3 |
| 5 | Canvas: sections and blocks, command menu, edit dialog, catalog, YAML toggle | 0, 2, 3, DG-659 |
| 6 | Comments on blocks and live editing on the draft | 5, [DG-660](/Roadmap/DG-660-live-documents/item.md) |
| 7 | Lists and key figures that read a table; blocks that fill themselves; block states | 3, [DG-593](/Roadmap/DG-593-table-in-other-assets/item.md) |
| 8 | The record modal: reading, changing, adding, deleting, undo, comments on a record; the table editor opens it in place of its slide-over (D80) | 0, 7 |
| 9 | The form on a page, the window, and the table owner's notice and consent | 7, [DG-590](/Roadmap/DG-590-table-forms-and-polls/item.md) |
| 10 | The record modal designer and a table's buttons, with draft and publication | 5, 8 |
| 11 | A page made from a table, in the interface and over MCP | 7, 9 |
| 12 | The record of changes, what a change reaches, the way back and the hold; the administrator's screen | 3, DG-632 |
| 13 | Notices to people | 8, 12 |
| 14 | Export: drawing on the server, static ZIP, full archive, export plan | 2, 3, [DG-591](/Roadmap/DG-591-table-downloads/item.md) |
| 15 | Accessibility: alternative text, headings, focus and announcements, the audit | 4, 5, 8 |
| 16 | Launch acceptance and the five measures | all |

# Citations

- [Decision record](2026-12-31-sites-decision-record.md), D1 to D80; [page contract, draft 1](2026-12-31-page-contract-draft.md); [rights and record contract, draft 1](2026-12-31-rights-and-record-contract-draft.md); [shared editor parts](2026-12-31-shared-editor-parts.md); [records on a page, plan](2026-12-31-records-on-a-page-plan.md); [prototype](prototype/sites-canvas.html) and its [catch-up](2026-12-31-prototype-catch-up.md).
- Reviews: [concept challenge](../notes/2026-12-31-concept-challenge.md), [first round](../notes/2026-12-31-five-reviews.md), [second round](../notes/2026-12-31-second-review-round.md), [plan audit](../notes/2026-12-31-plan-audit.md), [market position after the turn to hubs](../notes/2026-12-31-market-position-hubs.md).
- [Pages always on theme](/Research/RS-44-artifact-type-coverage/outputs/2026-12-17-pages-always-on-theme.md); [tables contract](/Research/RS-45-user-tables/outputs/2026-12-18-contract.md); [RS-46](/Research/RS-46-shared-editor-shell/topic.md), [RS-47](/Research/RS-47-ui-states-feedback-undo/topic.md), [RS-49](/Research/RS-49-navigation-shared-surfaces/topic.md).
