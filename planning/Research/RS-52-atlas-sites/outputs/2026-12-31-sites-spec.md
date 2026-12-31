---
type: "Research Output"
title: "Atlas Sites: product spec, consolidated"
description: "One spec that reads straight through, written from the 60 owner decisions of 31 December 2026 (D1 to D60) after two rounds of independent review. What Sites is and is not, the model, the blocks, editing, draft and release, reading inside Atlas, records on a page, assistants, export, accessibility, administration, what is in the launch and what waits, what is still open, and a proposed split into sixteen roadmap items that are not allocated. Replaces the spec of 29 December as the copy to build from."
tags: ["research", "output", "RS-52"]
timestamp: "2026-12-31T21:43:40Z"
status: "review"
---

# Atlas Sites: product spec, consolidated

Written on 31 December 2026 from the [decision record](2026-12-31-sites-decision-record.md), whose sections 10 to 14 overrule earlier ones. Each statement names the decisions it rests on. Where this spec and the [spec of 29 December](2026-12-29-sites-prd.md) differ, this one is the copy to build from; where this spec and the decision record differ, the record wins and this spec has a mistake. "Sites" is the working name; the name and the claim are open (section 15). Nothing here is built.

## 1. What it is

Atlas Sites lets people and assistants build **hubs**: sets of pages, inside Atlas, for people who are signed in. A hub is made of assets that already live in Atlas and each have an owner, a version and a history, and of blocks from the elabs library, drawn with the workspace's design system (D1, D37). A page can also work with the rows of Atlas tables: list them, open one, add, change and delete, without code (D44, D46, D55).

It is not a builder for public websites or marketing pages (D37). A site carries no code, no database and no build of its own (D46). Putting a site on the web waits for v1 (D38).

The first hubs are internal: team, product, project and account-team hubs. Partners and customers as readers arrive in v1 (D40). Nobody outside the installation tries the launch (D43).

## 2. Who

| Who | Does what |
| --- | --- |
| Reader | Signed in; reads released pages, works with rows where the table allows, sends forms, comments (D38) |
| Editor | Builds pages on the canvas, releases them, sets up a site |
| Table owner | Is told when a page reads the table; says yes or no to a form, a wider audience and an export (D54) |
| Assistant | Does over MCP what a person can do, in the draft; a person confirms what reaches readers or leaves Atlas (D30, D50) |
| Administrator | Sees every site, its owner, its drafts and the tables it reads (D58) |

## 3. The model

- **Site**: a title, a main button, a footer, a tree of pages of any depth (D23), and people (owner, editors, readers). Its name, menu and main button are data; the host draws them (D48).
- **Page**: its own asset kind (D4). Sections with a named layout (one column, two columns, grid), a spacing step and an alignment step (D7, D11, D12). Each section holds blocks.
- **Block**: one kind from one catalog shared with documents (D2). Inline in the page, or shared by reference from the workspace (D5, D6).
- **Stored form**: YAML block definitions; the library's tree is generated for drawing only (D3). Every section and block carries a short id; there is one spelling (D49). See the [page language draft](2026-12-31-page-language-draft.md).
- **Assets** are named by reference and followed: inside Atlas a page shows each asset's latest published version (D8, D51).
- **A page holds no HTML, style sheet, script, colour or font**, and never leaves the theme (RS-44, D1).

## 4. Blocks in the launch

| Group | Kinds |
| --- | --- |
| Content | hero, text, image, cards, key figures, call to action, FAQ, people, link list, updates, dates, pricing, comparison, typed table (D19, D52) |
| Assets shown | chart, diagram view, illustration, whiteboard, table (D8, D9, D55) |
| Assets linked | asset card for a document or a story (D8) |
| Data | list, record card, form; key figures, people, dates and updates can read a table (D55, D57) |
| Frame | site header and footer, drawn by the host (D48) |

Logo strip and quote come later (D52). Every block that shows an asset or a number says who maintains it and when it last changed; a typed number is marked as typed (D57).

## 5. Editing

- **A canvas** with sections and blocks, drag and drop, text typed in place, and a dialog with proper controls on double-click; no side panel (D10, D13). Pages now, documents later (D14).
- **Every canvas action is also a named command** on the block or section (move, add after, settings); dragging is a shortcut for it (D56).
- **The YAML source** is a toggle beside the canvas and can be edited (D15).
- **Live editing** by several people and assistants, on the draft (D16, D50). **Comments** on blocks (D17) and on a record (D57).
- **Approved as drawn in the prototype** (D60): the character budget shown to authors; comments as marks with a thread beside the block; a plus between sections; the block dialog beside the block; the dimension line for a spacing step; the reading view.

## 6. Draft, release and reach

- **Edits are a draft** that only editors see. **A person releases** a page; a new page starts hidden and is not in a reader's menu (D50). The release shows what was added, changed and removed, by block.
- **A record design and a table's buttons** have a draft and a release like a page (D53).
- **Before a change that reaches other people's pages** (a record design, a table's buttons, a shared block), Atlas shows what it reaches (D53). A shared block goes through review (D36).
- **An asset published anew shows on every page at once** (D51); Atlas shows what it will reach before publishing.
- **One record for the installation** holds every release, followed change and export, with the person, the assistant session where there is one and the pages reached, and offers a way back (D53).

## 7. Reading inside Atlas

- **One bar**: the tab's toolbar carries the site's name, its menu and its main button, then Atlas's own icons. One name across tab, bar and export; the current page is marked; what does not fit moves under "More". The site's main button is not in the primary colour. A **full view** without the Atlas shell opens on demand (D48).
- **Notices**: when a record is assigned to you, before a due date, and what changed on a page since your last visit (D57).
- **Reading statistics** for a site's owner come from Atlas's own view counts, under the "seen by" rules (D41). The privacy position is open (section 15).

## 8. Records on a page

- **The table is the database.** A site has no store of its own (D46).
- **List**: reads a view of a table; the author chooses columns, the views a reader may switch to, search and filter, the buttons, and rows or board. **Key figures** count with the one formula language.
- **A record opens in a modal** (D45), with one field per column in the control of its type (a select for choices, people and links), tabs for related tables and history, the table's buttons, previous and next, and a link to the record. Each change is kept as made and can be undone; a new record is added with one button (D60).
- **The record modal is designed on the canvas** and belongs to the table (D47).
- **Rights come from the table**; a page can only narrow them. A reader who may not change rows is told why and by whom. **A form** adds a row with the right to answer a form, not the right to change rows.
- **The table's owner** is told when a page reads the table and the page is listed on the table; a form, a wider audience than the table's readers, and an export of rows need the owner's yes (D54).
- **A page made from a table** in one step: key figures, a list and, where allowed, a form; it starts as a draft.

## 9. Assistants

An assistant can do over MCP everything a person can do in the interface (owner rule of 18 December). It changes one block by its id, against a revision. Releasing a page, releasing a record design, exporting and the other actions of D30 are prepared by an assistant and confirmed by a person in Atlas, whatever way the assistant signed in. Text written by other people (rows, form answers, comments, shared blocks) must reach an assistant marked as data; how is part of the contract (section 15).

## 10. Export

A site leaves Atlas as a **full archive** (the site, its pages as YAML, its assets with history) or as a **static HTML ZIP** of the released pages, without script (D42). Static pages are drawn on the server (D31); questions and tabs use static forms (D24); the drawn proof runs on library, theme and template changes (D32). The export check is confirmed by a person and names private or off-brand assets, cards that need a sign-in, rows that leave and that versions are fixed. Naming every column, person column and linked row waits for v1 (D58).

## 11. Accessibility

WCAG 2.2 AA for reading and for editing, and an audit before launch (D56). Alternative text for every asset block, heading levels built by Atlas, a focus contract for dialogs and redraws, and announcements of saved, sent and failed states follow from that target.

## 12. Administration

An administrator's screen in the launch: every site with its owner, drafts by age, last opened and the tables it reads, built on the record of section 6 (D58). When an owner leaves, the folder's owners name a new one. Limits (a page size for lists, a cap on pages made from tables, rate limits for assistants) wait for v1 (D58).

## 13. Launch, v1, later

| When | What |
| --- | --- |
| **Launch, complete** (D18, D39) | Everything in sections 3 to 12 |
| **v1** | A site on the web: snapshot, content host, unlisted address and password, search basics, counting by the host (D38). Partners and customers as readers (D40). Published copies of linked documents (D29). Dashboards. Limits. An export check that names every column and linked row (D58) |
| **Later** | An own domain and several languages (D22). Logo strip and quote (D52). The canvas for documents (D14). A company's own block library (D1) |

## 14. Acceptance, by area

| Area | Passes when |
| --- | --- |
| Stored form | A page, a record design and a site round-trip through YAML without loss; every fixture stays inside its character budget; a page that names a colour, a style or a script is refused with the reason |
| Draft and release | A reader never sees a draft or an unreleased page, in the page, the menu, search or over MCP; a release lists its changes by block |
| Reach | For a record design, a table's buttons, a shared block and an asset, the pages reached are shown before the change and found in the record afterwards; one change can be taken back |
| Rights | A raw request by a reader without the right cannot read, change, add or delete a row through a page; a form adds a row for a reader and nothing else; a form, a wider audience and an export wait for the table owner's yes |
| Assistants | A fresh assistant session with only MCP and the served skill builds a hub and a working page, changes one block by id, and cannot release or export |
| Accessibility | Every reading and editing flow is done by keyboard alone; the audit against WCAG 2.2 AA has no open failure |
| Export | The static ZIP opens without Atlas and without script; the drawn proof finds no value outside the theme |

## 15. Open

- **The name and the claim.** "Sites" and "websites" promise the public web (owner).
- **The privacy position** on reading statistics and on person columns (owner).
- **The contract for an assistant's changes**: written form, a revision per block, who allots an id, identity for the items of a block, every refusal with its remedy, the YAML version and quoting rules, a version key on a page, marking other people's text as data.
- **Lists at scale**: page size, sorting and searching on the server, counts per reader.
- **A record with many fields**, and a record that opens outside a modal.
- **The reader's words**: "owner" of a table beside a field named Owner; a question instead of "ask for access"; "sent by me".
- **The customer as a reader who can act**; D40 stands.
- **A rule for page versus document** (proposed: a document is read from start to end and can be printed; a page is an entry point that leads elsewhere).
- **The library release plan** for fifteen new kinds (LB-0).

## 16. Proposed roadmap items

Not allocated; the tool gives the numbers when the owner asks. One launch (D18): the order is the order of building, not of releasing.

| | Item | Depends on |
| --- | --- | --- |
| 1 | Contracts: page language 1.0, site file, record design, operations by id with refusals, fixtures and budgets | none |
| 2 | Library: fifteen new block kinds with static forms | 1 |
| 3 | Page and site on the server: storage, draft and release, rights, the `site` tool over MCP | 1 |
| 4 | Reading in Atlas: one bar, full view, menu, "maintained by, updated on" | 2, 3 |
| 5 | Canvas: sections and blocks, named commands, dialogs, catalog, YAML toggle | 2, 3 |
| 6 | Comments on blocks and live editing on the draft | 5, live documents (DG-660) |
| 7 | Lists and key figures that read a table; blocks that fill themselves | 3, [DG-593](/Roadmap/DG-593-table-in-other-assets/item.md) |
| 8 | The record modal: reading, changing, adding, deleting, undo, comments on a record | 7 |
| 9 | The form on a page, and the table owner's notice and consent | 7, [DG-590](/Roadmap/DG-590-table-forms-and-polls/item.md) |
| 10 | The record modal designer and a table's buttons, with draft and release | 5, 8 |
| 11 | A page made from a table, in the interface and over MCP | 7, 9 |
| 12 | The record of changes, what a change reaches, the way back; the administrator's screen | 3 |
| 13 | Notices to people | 8, 12 |
| 14 | Export: drawing on the server, static ZIP, full archive, export check | 2, 3 |
| 15 | Accessibility: alternative text, headings, focus and announcements, the audit | 4, 5, 8 |
| 16 | Launch acceptance | all |

# Citations

- [Decision record](2026-12-31-sites-decision-record.md), D1 to D60; [page language draft](2026-12-31-page-language-draft.md); [records on a page, plan](2026-12-31-records-on-a-page-plan.md); [rework note](2026-12-31-rework-after-reviews.md); [prototype](prototype/sites-canvas.html).
- Reviews: [concept challenge](../notes/2026-12-31-concept-challenge.md), [first round](../notes/2026-12-31-five-reviews.md), [second round](../notes/2026-12-31-second-review-round.md).
- [Pages always on theme](/Research/RS-44-artifact-type-coverage/outputs/2026-12-17-pages-always-on-theme.md); [tables contract](/Research/RS-45-user-tables/outputs/2026-12-18-contract.md).
