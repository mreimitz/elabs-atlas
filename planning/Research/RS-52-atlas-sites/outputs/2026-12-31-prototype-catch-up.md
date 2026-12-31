---
type: "Research Output"
title: "Atlas Sites: prototype catch-up for D53 to D63"
description: "What the prototype shows since the catch-up of 31 December 2026: draft and release for a record design with what it reaches, the record of changes with a way back, the table owner's notice and consent for a form, named commands for every canvas action, comments on a record, who maintains what a block shows, a dates block that fills itself from a table, the administrator's screen, and the stored form of contract draft 1. Lists what it still does not show and how it was checked in Chrome."
tags: ["research", "output", "RS-52"]
timestamp: "2026-12-31T22:10:51Z"
status: "review"
---

# Atlas Sites: prototype catch-up for D53 to D63

The [prototype](prototype/sites-canvas.html) was behind the decisions taken after the second review round. This note says what it shows now, what it still leaves out, and how it was checked. It adds to the [rework note](2026-12-31-rework-after-reviews.md); the [consolidated spec](2026-12-31-sites-spec.md) stays the copy to build from.

## 1. What it shows now

| Decision | In the prototype |
|---|---|
| D53, one rule for changes that reach other pages | A record design has a draft and a release. The bar says "Draft, changed since the release" and how many lists use the design. Release opens a dialog that names the lists and pages it reaches and the owners who are told. A reader sees the released modal until then. The site has a **Changes** tab: every release, every consent and every export, each with what it reached, and **Take back** on the ones that can be undone. |
| D54, the table's owner | Choosing a table that someone else owns says that the owner is told and that the page is listed on the table. The release dialog repeats it. A form on a table whose rows only owners change is created closed and says whose yes it waits for. **See the owner's request** shows what the owner reads before answering: who asks, how many readers could add rows, which columns the form fills, and that the yes can be taken back. Allow opens the form and is recorded. |
| D55, all data blocks at launch | The "v1" marks are gone from the picker, the dialogs and the canvas. |
| D56, named commands | Every block and every section has a command menu: move up, move down, add, settings, duplicate, delete. It opens from the toolbar ("All commands") and from the keyboard with Shift+F10 or the menu key, and it is walked with the arrow keys. Focus stays on the block that moved. |
| D57, for people | A record has a **Comments** tab; sending one says who is told. Setting a person on a record says that this person is told. Under a chart, a diagram, key figures and a block that fills itself there is one quiet line: who maintains it and whether it is live. The "Coming up" block reads its entries from the table Partner events. A reader who returns after a release sees one line naming the blocks that changed. |
| D58, the administrator's screen | **Admin** lists the sites of the installation with owner, pages, drafts and their age, last opened and the tables each site reads. Two rows carry a flag: a site whose owner has left, and a site that reads a very large table. |
| D61 to D63, the stored form | The YAML pane writes the form of [contract draft 1](2026-12-31-page-contract-draft.md): `page: 1` and `record-design: 1`, the key names `title`, `text`, `label` and `note` on the new kinds, the old keys on the six existing kinds, `can` always written, and the column a filter or a board is grouped by. |

## 2. What it still does not show

- Draft and release for a table's buttons, and the preview for a changed shared block (D53). Only the record design is drawn.
- The owner's consent for a wider audience and for an export (D54). Only the form is drawn.
- The record of changes for the whole installation as its own screen; the site's tab stands for it.
- People and updates that fill themselves (D57). Only dates is drawn.
- The place where a person reads their notices. The prototype says who is told and stops there.
- Named commands for a section's layout and spacing, which today sit in the section toolbar only.
- Revisions per block and section (D62). They belong to the changes an assistant sends, not to the file.

## 3. How it was checked

All in Chrome at 1440 by 900, driven by scripts, on the build with the SHA-256 prefix `52398b2112e58775` (239087 bytes).

| Check | Result |
|---|---|
| The four earlier drives (canvas, records, site in Atlas, rework) | no page error, no console error |
| New drive, 9 parts | no page error, no console error |
| Contract checker on the prototype's YAML | Home 3,814 characters, Requests 1,446, record design 479: all three accepted |
| Command menu by keyboard | "Move down" takes the block into the next section, "Move up" brings it back, focus stays on it; a section moves down and back |
| Record design | Draft after removing a field; a reader still sees 7 fields; after the release 6 |
| Form on a table only owners change | closed with 7 disabled controls before the owner's yes, open after it, closed again after Take back |
| Changed since your last visit | shown to the reader, not to the person who released; gone after "Got it" |
| Width 430 | no sideways scroll in the reading view |

Not checked: Firefox, Safari, touch, and a real screen reader. The command menu is built to the menu pattern and was only driven by keyboard.

# Citations

- [Decision record](2026-12-31-sites-decision-record.md), D53 to D63; [consolidated spec](2026-12-31-sites-spec.md), sections 5, 6, 8, 11 and 12.
- [Page contract, draft 1](2026-12-31-page-contract-draft.md) and its checker in [contract/](contract/check.mjs).
- [Second review round](../notes/2026-12-31-second-review-round.md), the findings this catch-up draws.
