---
type: "Research Output"
title: "Atlas Sites: decision record of 31 December 2026"
description: "Every owner decision on Atlas Sites taken on 31 December 2026, in one place: one block system, YAML block definitions as the stored page, the page-builder canvas, the launch scope with 19 block kinds, publishing, technology, and the programme. The product spec, the library RFC, the launch kit and DG-648 are to be rewritten from this record; where they differ, this record wins."
tags: ["research", "output", "RS-52"]
timestamp: "2027-01-01T16:30:00Z"
status: "review"
---

# Atlas Sites: decision record of 31 December 2026

Manuel, 31 December 2026. Taken in eight rounds of questions after the [review](../notes/2026-12-31-concept-review.md), the [market comparison](../notes/2026-12-31-governed-composition-market.md) and the [code, format and static drawing note](../notes/2026-12-31-code-format-and-static-drawing.md). Each line names what was decided and, in brackets, what was offered and not chosen. **Section 10 was added later the same day and changes D20, D21 and D25 to D29: the launch is for signed-in readers, and the snapshot on the web moves to v1.**

This record is the source for rewriting the [product spec](2026-12-29-sites-prd.md), the [library RFC](2026-12-29-elabs-components-rfc.md), the [launch kit](2026-12-29-launch-kit.md) and [DG-648](/Roadmap/DG-648-atlas-sites/item.md). Until they are rewritten, this record wins where they differ. Nothing here is built.

## Overruled by later decisions

Later sections win. This table names what no longer holds, so that nobody builds from it (plan audit, F6).

| No longer holds | Overruled by |
| --- | --- |
| Default 6: assets pinned when the page is saved; pin or follow in v1 | D51 (a page follows its assets), D66 (hold), built on DG-632 |
| D9 and default 7: a table on a page and key figures from a table in v1 | D55 (all data blocks at launch) |
| D19: 19 kinds; D52: 21 kinds | D55; the count is 23 in the contract, 6 that exist and 17 new |
| D20, D21, D25 to D29 and default 14: search basics, visitor numbers, the content host, snapshots, unlisted address | D38 (the web in v1), D41 (Atlas's own view statistics) |
| Default 12: templates "product page" and "partner microsite" | D37, D39, D77 (four hub templates and the page from a table) |
| Default 15: the accessibility audit in v1 | D56 (audit before launch) |
| Default 17: the verbs `repin` and `publish-snapshot` of the `site` tool | D38, D51 |
| D30, and "by a person" in D50 and D53: acts only a person may confirm | D74 (assistants publish sites), D75 (no act is for a person only) |
| D44: records on a page in v1 | D55 |
| The words "release" and "released" in sections 12 to 16 | D72 ("publish" and "published") |
| D13 read as a rule for Sites only | D78, as narrowed by D79 (a block is edited in one dialog in documents and on pages) |
| D78: "no inspector side panel anywhere" | D79 (chart, slides and whiteboard keep their docked panel) |

## 1. Blocks and the page language

| # | Decision |
| --- | --- |
| D1 | **Elabs blocks only, for now.** A company's own component library is not accepted. (Not chosen: registered customer components; deciding after interviews.) |
| D2 | **One block system.** Document Blocks (DG-165) and the blocks of a site are one catalog with one set of editor parts. (Not chosen: separate systems, renamed or not.) |
| D3 | **The stored page is YAML block definitions; the library tree is generated for drawing only.** Rewords RS-44 of 17 December: no HTML, style sheet or script and always on theme stay; the stored form changes. (Not chosen: the library tree as stored; YAML with the tree allowed inside.) |
| D4 | **A page is its own kind**, a YAML list of blocks. (Not chosen: a document with a page layout.) |
| D5 | **Blocks live inline in the page and can be shared by reference.** (Not chosen: every block its own asset; inline only.) |
| D6 | **A shared block lives in the workspace and any site may use it**, with "Used in", review, and one change reaching every site. (Not chosen: shared inside one site only.) |
| D7 | **A page is a list of sections; each section picks a layout by name** (one column, two columns, grid). (Not chosen: free nesting; a flat list only.) |
| D8 | **Every asset is a potential block.** Charts, diagrams, illustrations and whiteboards are shown. Documents and stories appear as link cards, not fully shown (owner's own wording). |
| D9 | **A table asset on a page comes in v1**, with the live data rules. (Not chosen: at launch with rows fixed at saving.) |

## 2. The editor for people

| # | Decision |
| --- | --- |
| D10 | **A new page-builder canvas** with drag and drop. (Not chosen: the document editor reused; source with preview first.) |
| D11 | **On the canvas a person arranges, fills, picks named variants, and sets spacing and alignment steps.** (Not chosen: without the steps; free positioning.) |
| D12 | **The steps are set per section only**: spacing (compact, normal, roomy) and alignment (start, centre), named steps of the design system, written to the YAML only when they differ from the default. (Not chosen: per block too.) |
| D13 | **Text is edited in place; everything else in a dialog** opened by a double-click, with proper controls. No side panel. (Not chosen: a side panel; dialog only.) |
| D14 | **The canvas serves pages now and documents later.** Shared parts (insert dialog, per-kind forms, asset picker) are built once for both. (Not chosen: pages only for good; both from the start.) |
| D15 | **The YAML source is shown as a toggle next to the canvas**, editable. (Not chosen: read-only; canvas only.) |
| D16 | **Live editing from the start.** Pages are built on the live-editing contract (DG-659), so the Sites build cannot start before that contract is done. (Not chosen: one editor at a time first.) |
| D17 | **Comments at launch, anchored to blocks**, readable and resolvable over MCP. (Not chosen: in v1.) |

## 3. Launch scope

| # | Decision |
| --- | --- |
| D18 | **One complete launch.** Page and site kinds, one catalog, canvas, static drawing, snapshots, search basics and visitor numbers ship together. (Not chosen: assistants first; canvas first.) |
| D19 | **All 19 block kinds at launch.** Frame: site header with navigation, site footer. Content: hero, pricing, comparison, data table (these four exist), text, image, cards, key figures, call to action, FAQ, logo strip, quote. Assets shown: chart, diagram view (these two exist), illustration, whiteboard. Assets linked: asset card. Six exist as Document Blocks; thirteen are new. (Not chosen: 16 without logo strip, quote and whiteboard; a minimum of 12.) |
| D20 | **Search basics in the launch**: sitemap, robots rules, social cards, canonical address. |
| D21 | **Visitor numbers in the launch.** |
| D22 | **An own domain and several languages come later.** |
| D23 | **Navigation may be any depth.** (Not chosen: two levels; one level.) |

## 4. Publishing

| # | Decision |
| --- | --- |
| D24 | **A snapshot draws interactive blocks in static forms**: accordions as native `details` elements, tabs with all panels in order. No script on a published site. (Not chosen: shipping the library's script; leaving them out.) |
| D25 | **One content host, a path per site**, until own domains arrive. (Not chosen: a subdomain per site.) |
| D26 | **A new snapshot is hidden from search engines until the owner switches it on**, per site, in the release check. (Not chosen: findable by default.) |
| D27 | **Visitors are counted on the server, without cookies**: page views per page and day and the referring site, by the content host; no script, no stored addresses. (Not chosen: an analytics snippet, also not as an admin option.) |
| D28 | **A snapshot starts at an unlisted address; a password comes in v1.** (Not chosen: password at launch; neither.) |
| D29 | **A link card to a document or story leads to Atlas with sign-in at launch; a published copy comes in v1.** The release check warns about cards a web visitor cannot open. (Not chosen: PDF at launch; a published copy at launch.) |
| D30 | **The four human-only actions are always confirmed by a person in Atlas**, whatever way an assistant signed in, OAuth included. This settles the question left open in LB-1. (Not chosen: allowed with an explicit permission.) |

## 5. Technology

| # | Decision |
| --- | --- |
| D31 | **Static HTML is drawn on the server**, not by the render service's browser. Needs a build step for the library and a parity test against the canvas. (Not chosen: the render service browser.) |
| D32 | **The drawn proof runs on library, theme and template changes**, not per preview or per release. (Not chosen: on every publish and export; on every preview.) |

## 6. Programme

| # | Decision |
| --- | --- |
| D33 | **Contract and spikes now, build later.** Three spikes: the YAML compiler with budget fixtures, server-side drawing with its style sheet build, the canvas mockup. (Not chosen: build now as a parallel track; a fixed place after Presentations v1 and live documents.) |
| D34 | **No interviews; learn from testers.** The validation steps V-1 and V-2 of the spec fall away. (Not chosen: five interviews before the lock; alongside the build.) |
| D35 | **The claim leads with the asset graph.** Direction chosen; wording still to approve (section 8). (Not chosen: cost and control; the claim of 29 December.) |
| D36 | **The product-owner decisions of 29 December are approved**: "on the web" as the term; minor design changes roll out automatically and major ones wait for each owner of a site on the web; saved block patterns in v1; hosted edition deferred; static ZIP and full archive count as releases with the same checks; scoped API keys before any outside tester. |

## 7. Approved defaults

Approved as a set on 31 December 2026.

1. Text blocks use a Markdown subset in the document grammar.
2. Images come from Atlas image assets only; no outside image addresses.
3. No outside embeds (video, frames) at launch. Outside links are allowed; the release check lists them.
4. A document or story is a link card. Document sections are not embedded at launch (the spec of 29 December had them in the launch).
5. The hero's `tone: teal` becomes a role name. Every content block also works in documents; site header and footer are site-only. No migration of existing documents.
6. Asset blocks are pinned when the page is saved, with a stale notice and **Update pins**, as in documents. Pin or follow per reference comes in v1 (DG-632). A snapshot is frozen at publishing.
7. Key figures hold typed values at launch and bind to tables in v1.
8. One language per site at launch.
9. A published site follows the visitor's light or dark setting unless the owner fixes one.
10. Page addresses come from titles, can be edited, and old addresses redirect. Withdrawing a snapshot keeps its address reserved.
11. Each page has a title, a description and a social picture, taken from the hero unless chosen.
12. Two templates at launch: product page and partner microsite.
13. Static ZIP and full archive stay in the launch. No print or PDF of a page.
14. Visitor numbers are seen by the site's owner and editors, next to Atlas views; daily totals are kept 13 months. The privacy and legal check is the owner's.
15. Accessibility by construction at launch (page metadata, alt text, heading order, landmarks); the full audit comes in v1.
16. Atlas calls no model, so the canvas has no prompt box. Assistants work over MCP and appear live on the canvas.
17. The MCP tool stays `site`: a two-level catalog, create, read (outline, then one page or block), write (a whole page or a patch of one block), repin, preview, check, export, publish-snapshot, and a logging-only request for a missing block.
18. The kinds are `page` and `site`. Where "page" could be confused with a document's Pages view, the interface says "site page".
19. The work that starts now is the contract and the three spikes of D33.

## 8. Still open

| Item | Owner |
| --- | --- |
| The wording of the claim. Draft: "Websites made of your assets. Change one, every site follows. Any assistant, your server." | Manuel |
| The privacy and legal check for visitor numbers | Manuel |
| The release plan of the library for the Sites work (LB-0), now for thirteen new block kinds with static forms | Manuel |
| The sign-in for outside testers (LB-5); recommended: GitHub sign-in | Manuel |
| How the six Document Block kinds and the thirteen new kinds become one catalog, kind by kind | Contract work |
| How navigation of any depth behaves on a phone | Contract work |
| The canvas concept and its mockup | Spike |
| Dashboards (v1): where a shared metric definition lives and who may change it | Before the v1 work |

## 9. Tensions to keep in view

Recorded so they are not rediscovered late. None reopens a decision.

- **The launch is large for one library maintainer.** One complete launch (D18) with thirteen new block kinds (D19), a canvas (D10), live editing (D16) and comments (D17) depends on a library whose last commit on `main` was 7 October 2026. The release plan (LB-0) is the first thing the contract needs.
- **The lead persona stays an assumption** until testers arrive (D34). The tester round is then the only check of who would run Atlas; the measures V-3 (reuse on a second site) and V-4 (blind test) carry it.
- **Live from the start (D16) puts the live-editing contract on the path of Sites.**
- **Any depth of navigation (D23) and short YAML pull against each other**; the contract needs a compact form for the menu and a rule for phones.
- **Spacing and alignment steps (D11, D12) add keys.** They stay cheap only because a default is never written.

## 10. After the concept challenge

Taken later on 31 December 2026, in two rounds of questions after the [concept challenge](../notes/2026-12-31-concept-challenge.md). Where a line here differs from sections 3, 4 and 6, this section wins.

| | Decision |
| --- | --- |
| D37 | **Sites is built and launched first for hubs for a known audience**: customer, partner, product and team hubs made of Atlas assets. Marketing sites are not the target. (Not chosen: public websites; both, as decided before.) |
| D38 | **The launch is for signed-in readers only; the snapshot on the web moves to v1.** (Not chosen: a published copy of linked documents at launch; keeping the sign-in card of D29 with a web snapshot.) |
| D39 | **One complete launch stays** (D18), with the scope as D38 and D40 to D43 change it. (Not chosen: a first slice to five testers; interviews first.) |
| D40 | **Internal hubs first**: team, product, project and account-team deal hubs. Partner and customer readers arrive in v1 with the snapshot on the web. (Not chosen: guest sign-in for outside readers at launch.) |
| D41 | **At launch a hub owner sees Atlas's own view statistics**: views of signed-in readers per page, under the existing "seen by" rules. Changes D21. (Not chosen: nothing until v1.) |
| D42 | **A site exports as a full archive and as a static HTML ZIP at launch.** Server-side drawing (D31), the static forms (D24) and the drawn proof (D32) therefore stay in the launch. (Not chosen: full archive only; no export.) |
| D43 | **"No outsiders for now"** (the owner's words, typed instead of an offered option): at launch nobody outside the installation tries Sites. (Offered and not chosen: a sandbox with tester sign-in; invited testers only with the public launch in v1.) |

### What these move

| Part | Was | Now |
| --- | --- | --- |
| Publish snapshot on the web, the content host (D25), the unlisted address and password (D28) | Launch | v1 |
| The switch that hides a site from search engines (D26), search basics (D20) | Launch | v1, with the snapshot on the web |
| Counting by the content host (D27) | Launch | v1; at launch D41 |
| Published copy of a linked document or story (D29) | v1 | v1, unchanged; in a static ZIP the card leads to Atlas with sign-in |
| Server-side drawing, static forms, drawn proof (D31, D24, D32) | Launch | Launch, for the static ZIP |
| Release check and confirmation by a person (D30, D36) | Launch | Launch, for the two exports |

### Follows from D43, not ruled on one by one

- The tester sign-in (LB-5), the private invite form (LB-11) and the public demo sites (LB-12) are not needed for this launch.
- "Learn from testers" (D34) means people inside the installation.
- The launch kit and its public launch wait.

### Opened by these decisions

- **The name and the claim.** "Sites" and the draft claim "Websites made of your assets" promise the public web. The claim of D35 needs new wording for hubs read by signed-in people.
- **A rule for page versus document** (proposed: a document is read from start to end and can be printed; a page is an entry point that leads elsewhere).
- **The kill criteria and acceptance** in the spec and in DG-648 were written for outside testers.
- **The prototype**: its "On the web" screen and tab show v1; at launch that tab is the export.

## 11. Records on a page

Taken on 31 December 2026 after the owner asked whether the concept covers tables, a CRUD application, and list and detail to edit records. As written until then it did not: pages read tables from v1 (D9), a row could be added only through forms "later" (DG-590), and changing or deleting a row from a page was not planned. The page rule of 17 December ([RS-44](/Research/RS-44-artifact-type-coverage/outputs/2026-12-17-pages-always-on-theme.md)) had said "the tables it reads and writes"; the spec of 29 December narrowed it to reading.

| | Decision |
| --- | --- |
| D44 | **A page can change table rows, in v1 together with table bindings.** Three blocks bound to an Atlas table: a list (a table view), a record (one row, editable where the table's rules allow) and a form (adds a row). No code on the page; permissions come from the table. The page language reserves the three in the contract now. Extends D9. (Not chosen: at launch; reading only; reading in v1 and deciding on changes later.) |
| D45 | **A record opens in a modal over the page** (the owner's words: "I'm thinking more about a modal", typed instead of an offered option). (Offered and not chosen: a page per record; both.) |
| D46 | **Atlas builds applications without code.** Asked what "also this" covers: pages plus Atlas tables as the database, with lists, records, forms, buttons that set fields, and a page made from a table. No server code, database or build per site. (Not chosen: declared steps that run a short workflow; custom code per site.) |
| D47 | **The record modal is designed on the canvas, and its design belongs to the table.** The same canvas as for pages, with the table's fields as blocks; every list on every page, the table's own editor and assistants open the same modal. (Not chosen: a design per list; the table's design with an override per list.) |
| D48 | **Inside Atlas a site is shown with one bar; a Full view is opened on demand.** The site's name, menu and main button are data of the site and the host draws them: in Atlas the tab's toolbar, in an export and on the web the page's header. The Full view hides the Atlas shell for presenting. Changes the frame blocks of D19: site header and site footer stay kinds, drawn by the host. (Not chosen: one bar only; a tree beside the rail; full view only.) |

The plan and the prototype for D44 to D46 are in the [records on a page plan](2026-12-31-records-on-a-page-plan.md). To settle in the contract: what an export shows of a list (the rows as they were), whether a record in a modal gets an address that can be linked, and the order against DG-593 (tables in other assets) and DG-590 (forms and polls).

## 12. After the five reviews

Taken on 31 December 2026 after [five independent reviews](../notes/2026-12-31-five-reviews.md) of the concept and the prototype. Where a line here differs from earlier sections, this section wins.

| | Decision |
| --- | --- |
| D49 | **Every section and block carries a short id in the stored YAML, and there is one spelling.** The short form (a default section with one block written as the block alone) is dropped. Comments, pins, live edits and one-block patches address a block by its id. Rewords D3 and the rules of the page language; the character budgets are measured again. (Not chosen: ids with the short form kept; no ids in the YAML.) |
| D50 | **Edits are a draft; a person releases the page.** Only editors see a draft. A new page starts hidden. Live editing (D16) happens on the draft. (Not chosen: hidden until switched on and then live; always live.) |
| D51 | **Inside Atlas a page follows its assets; an export fixes what it shows.** A page shows each asset's latest published version. Changes the approved default 6 (pinned on save) and makes "change one, every page follows" true at launch. (Not chosen: follow by default with a pin the author may set; pinned on save.) |
| D52 | **The launch has 21 block kinds.** People, link list, updates and dates come in for hubs; logo strip and quote move to later. Changes D19. (Not chosen: adding the four and keeping all 23; the 19 as decided.) |

### What follows from these, not ruled on one by one

- **D50:** releasing a page is done by a person, so it joins the actions a person confirms in Atlas (D30). The site's page list shows "since the last release" instead of "since the last snapshot". An assistant's work stays in the draft until a person releases it.
- **D51 with D50:** a released page changes when one of its assets is published anew, without a new release of the page. The owner chose this knowingly; the release check of an export is where versions are fixed. The item for pin or follow per reference (DG-632, v1) needs a new scope.
- **D52:** fifteen kinds are new for the library instead of thirteen (LB-0).
- **The form** on a page uses the right to answer a form (`form.answer` of the tables contract), not the right to change rows. This was a mistake of the prototype, corrected the same evening; it is not a new decision.

### Raised by the reviews and still open

- One bar: a mark for the current page, one name across tab, bar and page, and a rule for a menu that does not fit.
- The record modal: a select and a people picker instead of pills as input; records with many fields; an address for one record.
- Links from "set on the table" and "set in the site" to those places, and what a change there reaches. An owner and access on the site's own page.
- A reader's undo, and what happens to a row that leaves the view it was opened from.
- A focus contract for dialogs and keyboard reach on the canvas.
- Lists at scale: page size, counts per reader, search, and rows in an export.
- The words: site, page, hub, application; data table, list, table.

## 13. After the second review round

Taken on 31 December 2026 after [six further independent reviews](../notes/2026-12-31-second-review-round.md) of the reworked concept and prototype. Where a line here differs from earlier sections, this section wins.

| | Decision |
| --- | --- |
| D53 | **One rule for changes that reach other people's pages: preview, release, record.** A record design and a table's buttons get a draft and a release like a page. Every such change, and a change to a shared block, shows what it reaches before it is made. One record for the whole installation holds every release, every followed change and every export, with the person, the assistant session where there is one, and the pages reached, and offers a way back. (Not chosen: record only; approval by each page owner.) |
| D54 | **A table's owner is told when a page reads the table, and asked for more.** The page is listed on the table. A form that writes into it, an audience wider than the table's readers, and an export of its rows need the owner's yes. (Not chosen: notice for everything and consent for nothing; the table's rights alone.) |
| D55 | **All data blocks ship at launch**: the list, the record modal, the form, key figures that read a table, and the record modal designer. Changes D44 and D9, which placed them in v1. (Not chosen: reading at launch and changing in v1; v1 as decided.) |
| D56 | **Accessibility: WCAG 2.2 AA for reading and for editing, every canvas action also as a named command, and an audit before launch.** Dragging is a shortcut for a command (move, add after, settings) on the block or section. Changes the approved default 15. (Not chosen: AA for reading at launch and editing in v1; by construction with an audit in v1.) |

### What follows from these, not ruled on one by one

- **D55:** tables in other assets (DG-593) and forms and polls (DG-590) are on the launch path, and the nine work packages of the records plan belong to the launch. The launch is the largest considered so far; D18 and D39 (one complete launch) stand. The marks "v1" on the data blocks in the prototype are out of date.
- **D55 with D54:** a page made from someone else's table reads at once and tells the owner; its form waits for the owner's yes.
- **D53 with D51:** an asset published anew still shows on every page at once; what D53 adds is the preview before publishing, the record afterwards and the way back.
- **D56:** the editable YAML pane (D15) is a second path for editing, not the answer to it.

### Raised in the second round and still open

- The changes an assistant makes, as a contract: written form, a revision per block, who allots an id, identity for the items of a block, every refusal with its remedy; the YAML version and quoting rules; a version key on a page.
- Marking text written by other people (form answers, comments, shared blocks) as data when an assistant reads a page.
- "Maintained by, updated on" on blocks, and a typed number that looks like a live one. Blocks for people, dates and updates that read a table, so that a front page fills itself.
- Notices to people: on assignment, before a due date, "changed since your last visit"; a comment on a record.
- What an export names: linked rows from other tables, person columns, figures.
- Limits (page size of a list, pages made from tables, assistant sessions) and an administrator's screen.
- Alternative text for charts, diagrams, illustrations and whiteboards; heading levels built by Atlas.
- A reader's words: "owner" of a table beside a field named Owner; a question instead of "ask for access"; "sent by me".
- The customer as a reader who can act (the account lead's finding); D40 stands.

## 14. Before the consolidated spec

Taken on 31 December 2026, in one round of questions before the [consolidated spec](2026-12-31-sites-spec.md) was written.

| | Decision |
| --- | --- |
| D57 | **In the launch, for people:** notices (a record assigned to you, before a due date, what changed on a page since your last visit); comments on a record; "maintained by, updated on" on every block that shows an asset or a number, with a typed number marked as typed; people, dates and updates that can read a table. (All four were offered; none was left for v1.) |
| D58 | **In the launch, for operating: the administrator's screen** (every site with its owner, drafts by age, last opened, tables read). **Limits** (page size, a cap on pages made from tables, rate limits for assistants) **and an export check that names every column, person column and linked row wait for v1.** |
| D59 | **The owner commits the day's work himself.** Nothing was committed by an assistant. |
| D60 | **The open design proposals of the prototypes are approved as drawn:** the character budget shown to authors; comments as marks with a thread beside the block; a plus between sections; the block dialog beside the block; the dimension line for a spacing step; no Save button in the record modal, each change kept and undoable; deleting a row from a page when the list allows it; the board layout; the reading view inside Atlas. (Not chosen: centring the block dialog; going through them one by one.) |

## 15. For the page contract

Taken on 31 December 2026 before the [page contract draft](2026-12-31-page-contract-draft.md) was written.

| | Decision |
| --- | --- |
| D61 | **An entry inside a block is addressed by its position, guarded by the block's revision.** Entries carry no ids. (Not chosen: ids on entries; replacing the whole block.) |
| D62 | **A change is checked against a revision per block and per section**, not one revision for the page draft. (Not chosen: one revision per draft.) |
| D63 | **The new kinds use one small set of key names** (`title`, `text`, `label`, `note`); the six kinds that exist as Document Blocks keep theirs. (Not chosen: tidying all with a migration; leaving the names.) |

## 16. For the contract on rights, consent and the record

Taken on 31 December 2026 before the [rights and record contract draft](2026-12-31-rights-and-record-contract-draft.md) was written. They say how D53 and D54 work.

| | Decision |
| --- | --- |
| D64 | **The owner's yes for a wider reach is a live window.** Readers of the page who may not open the table see exactly the view's rows and the listed columns, live, through that page only; it gives no entry to the table and never lets a reader change a row. (Not chosen: the owner shares the table the ordinary way; a fixed copy as for a table sent to Public.) |
| D65 | **An export follows the table's download switch.** Rows of someone else's table leave only where the person exporting may download that table; elsewhere they stay and the export says so. The table's owner is told after each export. (Not chosen: asking the owner for each export; asking once per site.) |
| D66 | **The way back for a followed change is a hold.** A page's editor holds one block at the earlier version on that page; the block is marked and the editors are reminded while a newer version exists. (Not chosen: only the asset's owner can go back; a hold that ends by itself.) **Amended by the owner on 1 January 2027:** a hold covers every use of that asset on the page, not one block, and is stored beside the page. "Hold all for today" (DG-690) ends by itself at the end of the day, as the one exception; a hold on a single block's asset stays until someone lets it go. See the [owner decisions](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-owner-decisions-for-the-roadmap.md), answers 8 and 11. |
| D67 | **A page asks the table's owner again only when it widens**: a column or question added, another view, or more readers. Fewer columns, wording and layout need no new yes. (Not chosen: on every change to the block; never until taken back.) |
| D68 | **A window's readers are groups and people, not heads.** A group that grows needs no new yes. (Not chosen: a notice to the owner when a group grows; a new yes past a size.) |
| D69 | **A window follows its view.** Whoever may edit the table's views decides what the view holds, and a changed view needs no new yes; the view editor shows what the change reaches before it is saved. (Not chosen: only owners edit a view that a window shows; the window fixes the filter as it was at the yes.) |

Three further points in the contract draft are assumptions of the draft, not rulings: its section 10 lists them.

## 17. After the plan audit and the second market comparison

Taken on 31 December 2026 after the [plan audit](../notes/2026-12-31-plan-audit.md), the [second market comparison](../notes/2026-12-31-market-position-hubs.md) and the owner's requirement of that evening for the editors.

| | Decision |
| --- | --- |
| D70 | **One shared set of parts for all in-app editors of Atlas.** The owner: "we must make sure we create a shared component set for all atlas in app editors. they should look the same and mean the same across all assets where possible." The [shared editor parts](2026-12-31-shared-editor-parts.md) maps Sites onto it. |
| D71 | **The shared set is built first, as its own work**, with the table editor as its first user. (Not chosen: Sites builds it as first user; words and header now and the rest as needed.) |
| D72 | **"Published" everywhere.** A page is published like a document; a site on the public web stays "on the web" (D36). (Not chosen: "released" everywhere; "released" inside and "published" on the web.) |
| D73 | **A site is the front page of a folder.** Any folder, also a project's or a product's, can have one; Projects and Products link to it and Home lists the hubs a person can read. (Not chosen: an area of its own in the sidebar; hubs replacing project and product pages.) |
| D74 | **Assistants may publish sites as well.** The owner's own words: "agents should be allowed to publish sites as well." Overrules D30 and "by a person" in D50 for publishing. |
| D75 | **No act is for a person only.** An assistant does what its person may do, inside the scope of its key (read; drafts; everything); until scoped keys exist (D36) a key does everything, as today. Every act by a key is recorded with the key. Decided by the author of the spec on the owner's instruction "i dont know, you decide, make it easy to use and intuitive"; the owner can overrule it. Putting a site on the web is decided with v1. |
| D76 | **The name stays Sites.** (Not chosen: Hubs; deciding before launch.) |
| D77 | **The twenty-one rules of the plan audit are approved**, section 3 of the audit, with its two additions (a "review by" date per page; comments by readers when the site's owner switches them on), and the command menu holds every action while the toolbar repeats up to four. |
| D78 | **The selected thing is edited in one shared dialog, in every editor.** An editor that is itself a form keeps its tabs; no inspector side panel anywhere. (Not chosen: a panel for text editors; deciding with the shared-set item.) |

The [consolidated spec](2026-12-31-sites-spec.md) is in its second edition with these.

## 18. After the inventory of editor parts in the code

Taken on 1 January 2027 after the [inventory](../notes/2027-01-01-editor-parts-inventory.md), which the owner asked for ("im not sure if you found all the components"). D78 had been recommended without reading the editors.

| | Decision |
| --- | --- |
| D79 | **A block is edited in the one shared dialog, in documents and on pages alike; editors that draw on a canvas keep their docked panel.** The document's Block panel is replaced by the dialog. Chart, slides and whiteboard keep their panel, because the drawing must stay visible while a value changes. Narrows D78. (Not chosen: the dialog everywhere, which rebuilds five shipped surfaces; a docked panel everywhere, which reverses D13.) |
| D80 | **One view of a record: the modal.** The table editor opens the same designed modal a page opens (D45, D47); its slide-over from the side is rebuilt. (Not chosen: the slide-over everywhere; keeping both.) |

## 19. After the mockups of the editor parts

Taken on 1 January 2027 on the [mockups of the shared editor parts](2027-01-01-editor-parts-mockups.md).

| | Decision |
| --- | --- |
| D81 | **One vocabulary for every Atlas editor, ten words.** Add: put a new thing here (not Insert, New or Create). New: only for a new asset in the tree. Delete: the thing is gone, and Undo brings it back. Remove: out of this place, the thing stays. Done: leave editing, everything is saved. Close: shut a dialog that changed nothing. Undo: your own last step. Restore: bring back an earlier version. Take back: undo what already reached others. Publish: readers see it (D72). This settles the open word for undoing someone's act. (Not chosen: one word for Undo, Restore and Take back, which loses the difference between an own edit and something others saw; deciding later, in context.) |
| D82 | **The next mockup is three editors in context**: a document, a page canvas and a table drawn with the shared parts, to show whether the marks hold together at full size. (Not chosen: a dark theme of the sheets first; going straight to the roadmap item.) |

## 20. After reading the controls rule and counting the words

Taken on 1 January 2027, before the [contract for the shared editor parts](2027-01-01-shared-editor-parts-contract-draft.md) was written. Reading `.claude/rules/ui-controls.md` showed that the first mockups broke it in four places (outline buttons, a boxed plus, bordered chips, a bordered stamp); three were corrected without a ruling because the rule is clear, the stamp was put to the owner. A count of the on-screen strings showed three acts the ten words did not cover, and a second word for taking something back.

| | Decision |
| --- | --- |
| D83 | **The stamp is filled.** A state is a square dot and mono capitals on a light plate of its own colour, without a border, as the controls rule asks of a badge. (Not chosen: a bordered stamp with an exception to the rule.) |
| D84 | **Cancel, Save and Discard join the vocabulary**, thirteen words in all. Cancel: leave a dialog without doing what it offers. Save: keep a form that is not kept as you type. Discard: throw away changes not yet kept. (Not chosen: Cancel only, with everything kept as typed; leaving the three out of the contract.) |
| D85 | **"Take back" everywhere, "Withdraw" nowhere.** A proposal, a request and an application are taken back; a page that is no longer published reads "Taken back". Adds to D81. (Not chosen: Withdraw for an own ask and Take back for what was done.) |

## 21. While the contract's open points were closed

Taken on 1 January 2027, when the strings were read one by one and the keys were checked against the editors.

| | Decision |
| --- | --- |
| D86 | **What lands may overshoot once.** One new easing token, `--ease-land`, for the plus, a dropped block and the landing line, with a single overshoot of about 6 per cent. Everything else keeps `--ease-standard`. (Not chosen: no overshoot, which stays inside "damped motion" without an exception.) |
| D87 | **MCP names stay, their descriptions follow the words.** Tool and argument names are not renamed (`withdraw` as an action, the names with `insert` and `create`); the text an assistant reads about them uses the vocabulary. (Not chosen: new names with aliases; leaving MCP as it is.) |
| D88 | **Create stays a word, fourteen in all.** New names a new asset in menus and titles; Create is the button that makes an asset or a key; Add puts a part into the asset being edited. Changes D81, which had Add in place of Create. (Not chosen: Add everywhere, which renames the Create window and three permission names; Create for assets only.) |

# Citations

- This topic: [review](../notes/2026-12-31-concept-review.md), [market comparison](../notes/2026-12-31-governed-composition-market.md), [code, format and static drawing note](../notes/2026-12-31-code-format-and-static-drawing.md), [product spec](2026-12-29-sites-prd.md), [library RFC](2026-12-29-elabs-components-rfc.md), [launch kit](2026-12-29-launch-kit.md).
- [DG-648 Atlas Sites](/Roadmap/DG-648-atlas-sites/item.md), [DG-659 live editing contract](/Roadmap/DG-659-live-editing-contract/item.md), [DG-632 reference pins](/Roadmap/DG-632-reference-pins/item.md).
- [Pages always on theme](/Research/RS-44-artifact-type-coverage/outputs/2026-12-17-pages-always-on-theme.md), the decision D3 rewords.
