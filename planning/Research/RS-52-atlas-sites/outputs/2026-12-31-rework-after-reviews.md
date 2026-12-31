---
type: "Research Output"
title: "Atlas Sites: rework after the first review round"
description: "What was changed in the concept and the prototype on 31 December 2026 after five independent reviews and the decisions D49 to D52: what the reviewers liked and how it was strengthened, each finding with what was done about it, and what is still open. The owner's instruction: double down on what they like and solve what they do not like."
tags: ["research", "output", "RS-52"]
timestamp: "2026-12-31T21:13:59Z"
status: "review"
---

# Atlas Sites: rework after the first review round

Owner, 31 December 2026: "double down on what they like and solve what they don't like, then do another round of review with other profiles." Source: the [five reviews](../notes/2026-12-31-five-reviews.md) and D49 to D52 of the [decision record](2026-12-31-sites-decision-record.md). The [prototype](prototype/sites-canvas.html) carries every change listed as done; the stored form is in the [page language draft](2026-12-31-page-language-draft.md).

## 1. What they liked, made stronger

| Liked | Now |
| --- | --- |
| Rights come from the table; the reader is told why | The line names the table's owner and offers "Ask for access". A record reached through a link opens with the rights of its own table. A page made from a table offers only what its maker may do there |
| A page made from a table | The new page is a draft that readers do not see until it is released |
| The record modal designer | Its toolbar says how many lists on how many pages it reaches. Only what applies to a field is offered. A table one does not own cannot be redesigned from a page, and the dialog says who can |
| The quiet site screen | Gains Settings (name, main button, menu, footer, owner, editors, readers, asking for access, hand-over) and Export |
| The host draws the site header | One name for the site in tab, bar and export; the current page is marked; a menu that does not fit moves under "More"; the site's main button is not in the primary colour |
| Chips that warn, honest cancel | A shared block says what a change reaches while typing, and its dialog no longer says two things |

## 2. What they did not like, and what was done

| Finding | Done |
| --- | --- |
| The form needed the right to change rows | The form uses the right to answer a form. A reader can send it and still cannot change a record |
| Blocks had no identity; the short form moved them (D49) | Every section and block has an id in the YAML; one spelling. The release dialog lists added, changed and removed blocks by id |
| Assets were pinned, against the claim (D51) | A page follows its assets; the chip and the dialog say so; the export check says versions are fixed there |
| No draft (D50) | The canvas shows one status (Released, or Draft with changes) and a Release button only when there is something to release. Readers see the released page; an editor can switch between Released and Draft when reading |
| Marketing blocks, no hub blocks (D52) | People, link list, updates and dates exist; logo strip and quote are marked "later". The example is now an internal hub |
| A request marked done vanished | A row changed by the reader stays in the list until the view is switched, with a note. The reader can switch between the views the author offers (Open, Mine, All) |
| No undo for readers | Every change, action, add and delete shows Undo |
| Adding was confusing | A new record has "Add" as its one main button and nothing is created before it; Cancel leaves nothing |
| Pills as input controls | A select for choice, person and link fields; the pill is a read-only tag. One wording for empty values |
| No address for a record; no way through a list | Copy a link to the record; previous and next in the modal |
| The reader's note used an author's words and named nobody | It names the table's owner and offers to ask |
| A linked record was editable in one click | It follows the rights of its own table |
| Keyboard | A dialog takes the focus, keeps it and gives it back. Blocks and sections can be focused; Enter opens the dialog, Delete removes, Alt and an arrow key moves a block |
| One bar did not say where one is; no rule for width | See section 1. The reading view has no artboard and no crop marks |
| Settings elsewhere without a link | "Open the table" from the list's dialog; "Used by N lists on M pages" on the record design |
| Words | "Typed table" for rows typed into a page, "List" for rows of a table, "Record card" for the block, "Record modal" for the dialog; "Export" instead of "On the web"; "since the last release" |
| The phone list dropped status and due | On a narrow page each row becomes a small card with every shown column |
| Key figures had no table picker | The key figures dialog has a Data tab |
| Rows leave Atlas in an export unnoticed | The export check names how many rows of which tables leave |
| The designer showed page controls on a field | Share, comment, duplicate and spacing steps are gone there |

## 3. Still open

- A record with many fields: the modal scrolls; sections help; a full-page record is not designed.
- The block dialog beside the block still covers part of the page (a proposal the owner has not ruled on).
- Bubble bars can sit on neighbouring content in tight layouts.
- Lists at scale: page size, sorting and searching on the server, counts per reader. Proposed keys are in the page language draft, section 4.
- Two people on one field while a modal is open.
- What a table owner is told when a page starts to read the table, and what a page owner is told when a view, a column or a button changes.
- A review queue for shared blocks and an administrator's view across sites.
- The name "Sites" and the claim.
- The launch size and learning without interviews stand as the owner ruled.

## 4. How it was checked

Five scripts in Chrome at 1440 by 900, 900 and 430 wide, about 150 steps in all: the canvas, the site screen and the export view; records, the form and a page from a table; the modal designer and the full view; and the reworked flows (status and release, reading the released page as a reader, the keyboard on the canvas, the focus in dialogs, the bar at 900 pixels, views, a row that stays, undo, adding, a linked record without rights, the list at 430 pixels, settings, export, a draft page a reader cannot see). No script error. Not checked: Firefox, Safari, touch, a screen reader.

# Citations

- [Five reviews](../notes/2026-12-31-five-reviews.md); [decision record](2026-12-31-sites-decision-record.md), section 12; [records plan](2026-12-31-records-on-a-page-plan.md); [page language draft](2026-12-31-page-language-draft.md).
