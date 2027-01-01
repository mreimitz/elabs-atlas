---
type: "Research Output"
title: "Atlas editors: mockups of the shared editor parts (Drafting marks)"
description: "Ten sheets and three editors in context that draw every part of the shared editor set (D70) in one design language for Atlas, called Drafting marks, with a motion system for how each part arrives and leaves. Forty-one parts on eight sheets, the language itself and an interactive motion sheet. People are drawn with the one face Atlas has (DG-664), not with a face of the mockups' own. Each part names what exists in the code today and what is new. Mockups, not screens of the app; nothing is built."
tags: ["research", "output", "RS-52"]
timestamp: "2027-01-01T05:11:37Z"
status: "review"
---

# Atlas editors: mockups of the shared editor parts (Drafting marks)

## 1. What this is

The owner asked on 1 January 2027 for mockups of all shared editor parts, with a design that is Atlas's own, and then for micro-animations when a part appears and disappears. The parts are the ones listed in the [shared editor parts plan](2026-12-31-shared-editor-parts.md) and the [inventory from the code](../notes/2027-01-01-editor-parts-inventory.md).

The mockups are ten sheets of parts and, since D82, three editors in context. They live in two places:

- The design canvas "Atlas editor parts" in the owner's Claude account, private to him: <https://claude.ai/artifact/YK8hq1nhqiyqbECY2CJzRk>. This is the working copy; a sheet can be opened, commented and exported there.
- A plain copy of each sheet as one HTML file in [editor-parts](editor-parts/). The files need a network connection for the two fonts and nothing else.

Sheets 1 to 10 draw each part alone with its rule. Screens 11 to 13 draw the parts inside a document, a page of a site and a table (section 6). None of it is a screen of the app. Colours are example values from the neutral theme.

## 2. The language: Drafting marks

Atlas's design north star is the drafting table (`DESIGN.md`). The language takes six marks from a technical drawing and gives each one meaning, the same in every editor:

| Mark | Means | Used for |
| --- | --- | --- |
| Tick | A place | Where a new thing will go, where a line ends, which tab or tool is open |
| Corner | Selected | Four ink corners and the thing's name; never a coloured box |
| Dimension | How far | A size, a spacing step, a budget, how far a change reaches |
| Stamp | State, once | A word on a filled plate with a square dot, no border (D83); colour never alone |
| Hatch | Not yours yet | A place that waits, a landing place, a thing edited elsewhere |
| Pen | The next step | The one lime mark on a surface: the next step, the open tab, the focus ring |

Everything else is ink on paper: hairlines, mono capitals for labels, no fill colour for selection, one lime element on a surface.

## 3. The sheets

| Sheet | Parts | Already in the code | New |
| --- | --- | --- | --- |
| 1 Language | The six marks, all six at work on one block, the fourteen words | | The language |
| 2 Motion | Nine behaviours that can be switched on and off, a table of how each mark arrives and leaves, six rules | | The motion system |
| 3 The frame | The bar in seven states, view switch, problems on Done, undo and redo | The asset bar (DG-454), save status, edit problems | One stamp for the state, lime only for the next step |
| 4 Add | Add point in four places and four states, Add menu with a typed start, reference menu, catalog, tool tray | Slash and at-sign menus, the gallery of previews, the plus after a table's last column, whiteboard tools | The plus on a tick line between blocks and sections |
| 5 Move and select | Handle, landing line, selected (one, several, by keyboard, not yours), size and snap, position fields, zoom, keys | Drag handle, a landing line, snap on slides | The landing place said in words, the hatched place left behind, one set of keys |
| 6 Act | Four tools and all commands, bubble on a selection, right-click, tabs with a menu, header menu | Block menu, selection bubble, context menus, view tabs | One list of commands reached three ways (D77) |
| 7 Settings | Edit dialog, docked panel, record modal, field control per kind of column | Block dialog, docked panels, the opened row | One dialog for a block (D79), one record view (D80), one field control |
| 8 State | Stamps for eight states, six block states, source line, toast with the way back, saved and the budget | Status tag, fallbacks, toast | Source line, budget as a dimension |
| 9 People | The face, comment mark and card, record of changes, request card, publish check | The face and its stack (DG-664), the comment mark (DG-207-b), history, proposals, publish dialog | Reach and the way back in every row, one request card |
| 10 Find and get around | Asset picker, find and replace, strip and outline, walk-through, drop from outside, crop | Three pickers, find, filmstrip, outline, tour | One picker with a drawing of the chosen thing |

Forty-one parts on sheets 3 to 10. Each part carries a line saying what exists, a rule in one or two sentences, and a motion line.

## 4. People: the one face

The owner pointed out on 1 January 2027 that the faces of people had just been redesigned. That is DG-664, built on 31 December 2026 (`src/managed/person-face.tsx`, `person-face-parts.ts`, `person-face-stack.tsx`). The first sheets had drawn a person as a ring with initials of their own making; that was wrong and is gone.

Every person on every sheet is now the face as the code draws it: a wash of the person's ink behind darker initials, six sizes from 16 to 64 px, a ring in one of four hands (round, open, heavy, double) from 20 px when the person is here, a square with a spark in its person's ink for an assistant, and a state shown as a shape or a badge. The eight inks are the neutral pack's `--person-ink-0` to `-7`; the four ring shapes are computed with the code's own formula. Which ink and hand a person has is an example here: Atlas takes both from the person's id.

Part 9.1 shows the face on its own: sizes, hands, kinds, nine states and the stack. It is marked "used as it is". The comment mark of part 9.2 was corrected for the same reason: Atlas has a comment mark (a pen underline in the author's ink and a chip with their ringed face, pencil grey when resolved), and the sheet now draws that one in place of a numbered pin.

Not drawn: a picture in place of initials, the dark theme's inks, the guest mark, and the states out, you follow, reconnecting, reading and paused.

## 5. Motion

Tokens: arrive in 120, 160 or 200 ms on a fast ease-out; leave in 90 to 110 ms on an ease-in; one small spring for things that land (the plus, a stamp, a dropped block, a comment pin).

Rules, as drawn on sheet 2:

1. Arrive in 120 to 200 ms and leave in about 100. Leaving is always faster.
2. From where it belongs: a menu from its button, a line from its centre, corners from outside, a bubble from the selection.
3. Only position, size and opacity move. Nothing blurs, bounces twice or loops.
4. One small spring, for what lands.
5. Motion that lasts means something is happening: the ten seconds left to undo, a save.
6. With reduced motion on, everything appears and disappears at once.

How it can be tried:

- Sheet 2 has nine switches on one small page editor: select a block, point between two blocks, open the Add menu, select text, edit the block, delete it (with the toast and its ten-second hairline), publish (the stamp turns), drag a block (the landing line), break its source.
- On sheets 3 to 10 every part that has marks has a small switch in its header, "Shown" or "Hidden". Switching it off makes the part's marks leave; switching it on makes them arrive, each kind in its own way: corners travel inward, lines draw from their centre, the plus lands with the spring, menus and dialogs rise from their anchor, toasts rise from below.
- Buttons, icon buttons and menu rows answer to the pointer and to a press.
- A face's ring draws once in 480 ms when it appears, a second ring keeps writing while the person edits, and typing dots move, with the timings of DG-664. The part switch makes the rings leave and draw again.

All of it is plain CSS (`:has()` on a checkbox, transitions); the sheets run no script.

## 6. Three editors in context

Decided as D82. Three screens of 1,440 by 900 px in Atlas's shell (rail, open assets, the bar), each built only from the parts of sheets 3 to 10 and each one usable: hidden radios and checkboxes hold the state and CSS reads it; no script.

| Screen | What it shows | What can be done on it |
| --- | --- | --- |
| 11 A document | Outline, a document with a heading, text, key figures from a table, a held diagram, a list that waits for its owner, a comment chip in the margin, who is here | Select any block (corners, name, handle and tools arrive); point between two blocks and use the plus; add a text block and undo it; on Key figures: edit dialog, all commands, delete and Undo; open the comment thread |
| 12 A page of a site | The pages of the site, the page with its site bar, a hero, key figures beside a live list, people; the budget and the state in the bar | The same block acts; add a section; Publish opens the publish check, the stamp turns to Published, the lime button leaves, Take back returns the draft |
| 13 A table | Views as tabs, the grid with person cells and choices, the plus for a column and a row, a request that waits | Switch the views Open, Mine, All; open a row as its record and go to the next; the menu on Status; open the request, Allow it, take it back |

What the screens show that the sheets could not: the tools above a selected block overlap the block before it unless blocks stand at least 38 px apart, so the screens use that distance; one lime element per surface holds in all three (Done or Publish in the bar, and one in an open dialog); the corners read as selection also on a table cell.

What is not wired: tools on blocks other than Key figures, dragging, typing, the keyboard beyond the arrow keys that move the selection and Tab that reaches a plus (both tried), and anything in the bar except Publish and the request.

## 7. Checks

- Every sheet was drawn in Chrome at 1,200 px wide; heights were measured from the drawn page, none clips and none scrolls sideways.
- The 29 part switches on sheets 3 to 10 were driven in Chrome, by pointer to hide and by the space key to show again: 112 marks, none visible when hidden, all visible again, no page error. The check counted one mark as hidden at rest; it is the carried block on sheet 5, which is turned by under one degree and was misread by the check.
- The nine switches of sheet 2 were driven earlier in five combinations without a page error; that sheet has since gained one table row and was drawn again, not driven again.
- The canvas was looked at as the owner sees it, twice: ten artboards, all drawn. The second look reported two overlaps, both meant: the carried block on sheet 5 and the stroke across a person who is gone. Three rows of the bar on sheet 3 had text running under the view switch; they were shortened and the sheet was sent again.

- The three screens in context were driven in Chrome through 51 steps (17 on the document, 21 on the page, 13 on the table), each step checked by what is visible afterwards: all as expected, no page error, nothing scrolls. A look at the canvas shows all three drawn; it also shows a faint short line under the bar of the table screen that Chrome does not draw from the same file, and its cause was not found.

- After the restyle against the controls rule, the 29 part switches and the 51 steps of the three screens were driven again with the same result. Three wording changes made after that run (Add on the asset picker, the name of part 4.1, one source label) were not driven again; the contract's checker reads all thirteen files and passes.

Not checked: Firefox, Safari, touch, a screen reader, a dark theme, the part switches on the canvas itself (they were driven on the plain copies), and anything in the app.

## 8. Decided, and what is open

Decided by the owner on 1 January 2027 ([decision record](2026-12-31-sites-decision-record.md), section 19): the ten words of sheet 1 are the vocabulary of every Atlas editor (D81), and the next mockup is three editors in context (D82), which is section 6. Section 20 of the same record: the stamp is filled (D83), Cancel, Save and Discard join the vocabulary (D84), and "Take back" replaces "Withdraw" (D85). Section 21: what lands may overshoot once (D86), MCP names stay while their descriptions follow the words (D87), and Create stays a word, fourteen in all (D88).

Corrected against `.claude/rules/ui-controls.md` on the same day, on every sheet and screen: labelled buttons that are not the accent are gray plates and no longer outlined, the plus of an add point is a bare icon, a choice is a filled chip, the stamp is filled, and the asset picker's button reads Add. What each part must do is in the [contract draft](2027-01-01-shared-editor-parts-contract-draft.md). The parts are built by the roadmap items DG-676 to DG-681 ([delivery plan](/Roadmap/plans/2027-01-01-shared-editor-parts-plan.md)).

- **The plus line the owner remembers in documents** was not found in this checkout ([inventory](../notes/2027-01-01-editor-parts-inventory.md)). Sheet 4 draws it as new.
- **More editors in context.** Slides, the whiteboard, charts and diagrams are not drawn in context; their docked panel and tool tray exist only on the sheets.
- **Dark theme, a second pack and touch sizes** are not drawn.
- **Hold against pin** stays with DG-632.

# Citations

- [Shared editor parts plan](2026-12-31-shared-editor-parts.md); [inventory of editor parts in the code](../notes/2027-01-01-editor-parts-inventory.md); [decision record](2026-12-31-sites-decision-record.md), D70 to D72, D77, D79, D80; [rights and record contract draft](2026-12-31-rights-and-record-contract-draft.md) for the request card, the record of changes and the hold.
- In the repository: `DESIGN.md` (the drafting table), `src/shell/asset-bar.tsx`, `src/shell/dialog-shell.tsx`, `src/managed/person-face.tsx`, `src/managed/person-face-parts.ts`, `src/managed/person-face-stack.tsx`, `src/comments/marks/comment-chip.tsx`, `src/comments/marks/ink.ts`, `pack/neutral/theme/light.css`.
- [DG-664](/Roadmap/completed/DG-664-one-face-for-every-person/item.md), one face for every person.
- The sheets and screens: [editor-parts](editor-parts/), files `01-language.html` to `10-find.html`, and `11-document.html`, `12-page.html`, `13-table.html`.
