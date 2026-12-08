---
type: "Research Output"
title: "Create dialog concept: the live sheet"
description: "The design of the one Create dialog: pick a picture, see the result beside it, name it there. Layout, choices per type, preview sources, states, keyboard, phone, what is kept, moved and removed, the approaches considered and who decided what."
tags: ["research", "output", "RS-43"]
timestamp: "2026-12-07T23:30:00Z"
status: "final"
---

# Create dialog concept: the live sheet

**Status: approved by the owner on 2026-12-08**, with every call marked (proposed) and everything listed as removed. Nothing here is built. Prototype: [create-dialog-prototype](./create-dialog-prototype.md). Where the prototype and this text differ, this text wins.

Decisions are marked **(owner)** when the owner made them and **(proposed)** when they were the author's call and were confirmed by that approval. Everything unmarked describes today's product or follows from a project rule.

## 1. Intent

The owner looked at the dialog on 2026-12-07, said it looks terrible and asked for a much better concept. What is wrong, as found by using it and reading its code:

- It is a form about a file, not a choice of a thing. The person sees tiny or generic pictures, a path, a "saved as" sentence, a layout engine and the YAML, but never what they will get.
- Each type has its own "Start from": a three-way switch with a list, a radio list, cards, icons. Whiteboard is half empty while Document, Story and Chart scroll in two columns.
- Name is squeezed beside the five-way type switch and turns red the first time the person clicks anywhere else.
- The button changes its words with every type ("Create component and open"), beside an outlined Cancel, inside boxes within boxes.

The new dialog answers one question, "what do you want to make?", with pictures, and shows the answer at once.

## 2. Goals, non-goals, anti-goals

**Goals**

1. All five types use one layout, one kind of tile and one place for the name.
2. The preview shows the actual start that Create will write, with the chosen design, before anything is created.
3. A person who knows what they want types a word, presses Enter, types a name, presses Enter.
4. Every type's common case needs one choice and a name.

**Non-goals:** new types, new starters, new chart forms; the editors; the New folder, project and product dialogs; the layout of the chart insert dialog; server routes and MCP tools.

**Anti-goals.** It failed if: the preview shows something other than what is created; a type gets its own layout again; the window changes size between types; a red message appears before the person did something wrong; it becomes slower to open than today because previews are drawn for every tile.

## 3. Approaches

| Approach | What it is | Trade-off |
| --- | --- | --- |
| **Live sheet, chosen (owner)** | One window: types left, pictures in the middle, the result with its name and few choices right | Best view of the result; needs real previews for five types |
| Two steps | First a full window of pictures, then name and details | Calmest first look; one more click every time, and the picture is gone when naming |
| Quick list | A search-first list like the command window | Fastest for experts; shows a newcomer nothing |

The live sheet was recommended because it alone shows the result while the person chooses and names it. The owner picked it and gave no further reason. The search field brings in the quick list's speed.

## 4. The window

Title "New asset" (proposed; today "Create"), the words already on Home's button. For a diagram the title follows what will be saved (proposed): "New template" while the folder is under Public/Templates, and "New component" when the entry point asked for a component, in any folder. No folder makes a component. This replaces the "Saved as a component…" sentence and the long button labels.

1024 wide and `min(648px, 100dvh - 32px)` high, the same for every type. Three columns: 160, flexible, 424. From 861 to 1000 px of window width: 140, flexible, 350 and two tiles per row. At 860 px and below: section 10.

| Column | Holds |
| --- | --- |
| Types | The title and the five types, icon and word. A type the target does not offer is left out, as today |
| Gallery | "Search all types" over the tiles |
| Sheet | Close, the preview with its title block, and below it the folder (gray plate) and Create (the accent) |

There is no Cancel button (proposed): Close and Esc do it. `DialogShell` stacks title, body and footer and its form variant always draws a second button. It therefore needs a variant with three columns, whose title sits in the first column and whose actions sit in the last, without a second button. The variant belongs in the shell, which keeps its focus, Esc, busy and phone behaviour; the dialog does not get a frame of its own.

Columns are separated by one hairline each. The sheet is the only bordered thing. The chosen tile has an ink ring, not the accent, so that Create is the only accent control. Accent inside pictures is drawing colour. All colours, sizes and radii come from the theme tokens; the prototype's values are examples.

## 5. The gallery

One tile for every type: picture, name, and one short line where the type has one. Three per row; two when the type has fewer than four tiles.

| Type | Tiles |
| --- | --- |
| Diagram | The seven kinds with today's illustrations and `KIND_BEST_FOR` lines |
| Document | Blank document and the document kinds |
| Story | Linear deck, Walkthrough with detours, Demo story |
| Whiteboard | Blank, Architecture review, Decision board, then a "Templates" group with the Public templates |
| Chart | The 41 forms Atlas can draw, under their questions; then a "Templates" group with the house templates |

- **Charts that cannot be created yet are not shown (proposed).** Today 18 of the 59 forms appear as "Coming next" and refuse the click. The gallery shows what a person can make. The rule is `buildable` in the chart schema, so a form appears on the day it can be drawn. The chart insert dialog keeps its own behaviour.
- After a person adds chart data, a group "Fits your data" comes first, from today's fit logic (`formFit`). Forms that do not fit stay available where today's dialog leaves them available; section 7 says where the reason appears.
- A chart form that answers two questions appears under both, and is one choice.
- A story starter the chosen design cannot draw stays visible, dimmed, with today's reason as its line. Choosing it says the reason in the live region.
- Pictures for documents, stories, whiteboards and chart forms are small static drawings in the style of the existing kind illustrations. A house template's tile uses its real cover where the product already has one, otherwise the drawing of its form or a plain board.

**Search** covers the tile names, lines and chart questions of all types, and the names of the diagram starts (templates and examples). Results are grouped by type. An exact name comes first, then a name that starts with the words, before a name that contains them, and both come before a match in a line or question; the group with the best match comes first (proposed). A hit on a diagram start chooses the kind and that start together. Enter takes the first hit and moves to Name; with nothing typed it keeps the choice and moves to Name. Esc clears the field first and closes the window only when it is empty. No hit: "Nothing matches “…”." Choosing a type clears the search.

## 6. The sheet

The preview on top, the title block under it. The name is always in the same place.

| Type | Title block |
| --- | --- |
| Diagram | Name; Start from, Description (optional) |
| Document | Name; Start from, Design |
| Story | Name; Slides for (linear deck only), Design |
| Whiteboard | Name |
| Chart | Name; Data, Arrangement |

- **Name is required (owner).** Create is unavailable until a name is typed, and no error appears while the person is still choosing. The placeholder is "Name this diagram" (document, story, board, chart). Until then the preview says "Your title". The unavailable button stays focusable; its tooltip says "Type a name first", and pressing it puts the cursor in Name. The name survives every other change.
- **Description stays, for diagrams only.** It is drawn under the diagram's title and in exports, and no other form to edit it was found, only the source text. It is one optional line. It survives a change of type and is written only for a diagram, component or template.
- **Start from (diagram):** Blank, then Templates, then Examples, in one menu. **Start from (document):** the kind's outline (for Blank: an empty page), then that kind's templates, then for Blank the group Import with "A file".
- **Slides for** is today's "Slides follow": the slide kinds of the chosen design.
- **Arrangement:** today's five. It is left out for card forms, which have none, and for a house template, which brings its own.
- **Data:** Sample numbers, Paste data, A file. For the card forms, which always start from their own example, it is the plain text "Example figures". See section 7.
- A choice with one option is plain text without an arrow. A menu with more than ten options has a search field at its top (proposed).
- Moving through a menu with the pointer or the arrow keys shows each option in the preview. Leaving the menu without choosing puts the old one back.

**Folder** is the existing `FolderPicker` in a gray plate, showing the folder's name, with the whole trail in the tooltip. Rules kept from today: each type starts in its own default folder until the person picks one; a picked folder that the new type refuses is replaced by that type's default. The picker already leaves out the folders that a document, story, whiteboard or chart may not go in, so no sentence about refused folders is needed.

## 7. Two special starts

**A document from a file.** The preview area becomes the place for the file: one sentence, "Atlas turns the file into a private draft", and "Choose file"; dropping a file there works too (proposed). Name is unavailable and reads "Taken from the file". There is no Design. Create waits for a file. When this Atlas has no conversion service, only YAML is accepted and the sentence says so, as today.

**A chart with own data.** "Paste data" turns the preview into a paste field; once rows are read the chart is drawn from them and the gallery shows what fits. The Data cell then reads "Pasted, 12 rows", and opening it offers to paste again. "A file" (proposed, new in this dialog) reads CSV or Excel with `readUploadFile` and `buildTable`, which the chart editor uses today. A workbook with several sheets takes the first sheet that has a table; the others are chosen in the chart's Data view. Data that cannot be read shows the reader's own sentence in the preview area, and Create stays unavailable until it is replaced or Sample numbers is chosen.

Two cases need a sentence, and it has one place: a single line at the foot of the preview, shown only in these cases (proposed).

- The chosen form may not fit the data: today's reason ("… may not fit: it needs …"). Create stays available, as today.
- The chosen form is a card and the person has added data: "Uses example figures. Put yours in after creating." The added data is kept and used again when they choose a form that can draw it.

**A chart from a house template** chooses the template's own form, card or not, and is created from the template's text (proposed). Today choosing a card template leaves the earlier form chosen, and choosing the card form as well writes that card's built-in example instead of the template.

## 8. Where the preview comes from

The rule from today stays: Create writes exactly the previewed text. The sheet draws that same text, so there is one source. Until a name is typed the text is made with "Your title".

| Type | Drawn with |
| --- | --- |
| Diagram | `compileText` and `CompiledPreview`. An empty architecture has nothing to draw: its illustration, faded, and "Opens as an empty canvas" |
| Document | The first page of the PDF layout, `layoutPrintDocument`, which takes the text and reads the chosen design, an organization's own included. The paged view uses it today |
| Story | The first scene as a real slide in the chosen design: `useLiveSlides` and `SlideCardPicture`, which the story map uses today for unsaved text. Below it the route as a strip of small sketches, detours included: `storyScene` and `CardSchematic`. A first scene that is not a slide shows its sketch large |
| Whiteboard | `WhiteboardView` or `sceneOfText`, fitted. The blank board shows its empty dotted surface |
| Chart | `loadChart` and `ChartSheet` |

The small card pictures of documents (`DocumentCoverPage`) and stories (`CardSchematic`) are not enough for the large preview: they do not show the chosen design, and showing it is goal 2.

These pieces were read, not tried in this place. **The first building step is a proof of all five from unsaved text.** The document is the one to try first: its layout makes every page, so the proof also measures how long a starter takes. While it is laid out again the last page stays, and an older run is cancelled. If one cannot be drawn faithfully, that type shows its static drawing in the preview until it can, and the item's log says so; an invented likeness is not allowed.

Only the sheet renders live, never the tiles. Each renderer loads when its type is first shown. A change redraws without moving the title block; typing in Name redraws after a short pause. A new preview fades in within 120 to 200 ms, and at once with reduced motion. The preview is a picture for assistive technology: it has a text alternative naming the form, the start and the design, and nothing inside it takes focus.

## 9. States

| State | What the person sees |
| --- | --- |
| Starters, templates or designs loading | The tiles and the window are there at once. The waiting cell reads "Loading…"; the preview keeps its size. Create is unavailable with that reason |
| Templates cannot be read | The built-in starts remain, as today. No message |
| Designs cannot be read | The Design cell reads "Did not load" with a Try again button. A document can be created; a story cannot |
| No design available | Document: Design reads "Plain", and it can be created. Story: the preview area says today's sentence and names who manages the designs; Create is unavailable |
| Several designs, no default | The Design cell reads "Choose a design". Create is unavailable with that reason |
| A new design cannot draw the chosen story starter | The starter moves to one it can draw, as today, and the live region says so |
| Atlas cannot write the text | The reason in the preview area. Create is unavailable |
| Creating | Create shows progress; nothing closes the window, and the fields are locked |
| Create failed | The reason on its own line directly above the folder and Create. Every field is kept and focus returns to Create, for all types (today only whiteboard and chart) |
| Created but not opened | The window closes and today's toast says it |

An unavailable Create always has one reason, shown as its tooltip and spoken as its description, and pressing it moves focus to what is missing. On touch, where there is no tooltip, moving focus to the missing thing is the answer. When several things are missing, the first in this order counts: loading, file or data, design, name.

## 10. Keyboard and phone

- Opening puts the cursor in the search field (proposed), so that a person can type what they want at once (goal 3). When the entry point already says what is being made (a preset kind, name or role), the cursor starts in Name. Tab goes from search to the gallery, Name, the choices, the folder and Create.
- The types and the gallery are each one tab stop; arrows move and choose. Groups of chart tiles count as one gallery.
- Enter in Name or Description creates. Cmd or Ctrl with Enter creates from anywhere in the window. A popover keeps its own keys.
- Closing returns focus to where the window was opened from.
- The live region says the chosen type, form, start and design, shortly.

**Phone (860 px and below):** the window fills the screen. From top to bottom: title and Close, types in one row that scrolls sideways, search, tiles in one row that scrolls sideways without their lines, the sheet, folder and Create. Controls are 44 px high and inputs 16 px. With the keyboard open, the preview gives up its height first; Name and Create stay reachable. Opening puts the cursor in no field, so the keyboard does not cover the pictures (proposed); focus is on the window itself.

## 11. Entry points

All of today's entry points open this one component: Home's button, the explorer's menus, the browser toolbar, the catalog's Create component and the component workflow. A preset type, folder, kind, name or description is filled in and can be changed. A preset role is fixed: a window opened to make a component makes a component in every folder, as today.

From a catalog entry, the window opens with the entry's name and description. It also asks for a component, so the catalog link is always written while the person makes a diagram, and picking another folder cannot lose it. Today's sentence about the link is therefore removed (proposed). If the person switches to another type, the title says so and no link is written, as today.

## 12. Kept, moved, removed

**Moved:** the component or template role goes from the sentence and the button into the title; the path becomes the folder's tooltip; the reasons go from the disclosure to the preview area.

**Removed (proposed), for the owner to see:**

| Removed | Why |
| --- | --- |
| "What Atlas will write" (the YAML) | The preview shows the result; the text is one click away in the editor |
| Layout engine, Draggable, Lenses, and the longer note per kind | Says how Atlas works, not what the person gets. The organization wording `erd.createNote` then has no reader and goes with its line in `docs/organization-pack.md` and its test |
| The story's "Left to fill in" list | It only lists the open fields; nothing can be filled in there. The story editor has no such list (searched, not tried), so after this change the fields are seen where they stand in the slides and the text, and nowhere as a list |
| Cancel, the keyboard-hint button, the helper sentences under Name and Folder | Close and Esc; tooltips |
| The sentence about the catalog link | Section 11 |
| Chart forms "Coming next" | Section 5 |

Everything else the dialog does today is kept.

## 13. Constraints

- One component for every entry point, in hosted mode; published components first. Rules: `.claude/rules/ui-controls.md`, `one-hosted-ui.md`, `experience-and-publishing.md`.
- No server, YAML or MCP change. A roadmap item made from this records that MCP is not affected: every create it offers exists there or is unchanged.
- Light and dark, desktop and phone, keyboard only, and legible without colour.
- The existing tests and browser walk name today's dialog title, button labels and fields. They change with the dialog; what they prove does not.

## 14. Acceptance

1. At 1456×821 the window has the same size for all five types, and Name does not move between them.
2. For every built-in start, what Create saves is the text the sheet drew. Changing the design changes the preview of a document and of a story.
3. With the keyboard only: search a form, Enter, type a name, Enter; the asset opens.
4. Choosing, clicking and leaving Name empty never shows an error.
5. Each state in section 9 can be reached in a test and shows one reason.
6. All five types can be created at 390×667 without sideways page scrolling.
7. The five types are walked in the hosted browser check, in light and dark.

## 15. Left to the builder

Component and file boundaries (the dialog is one file of 1876 lines today; splitting it per type is expected); how previews are cached and cancelled; the exact short texts where this document gives none; the static drawings, in the style of the kind illustrations; order of work after the preview proof, as long as people never see a window that mixes old and new types.

# Citations

- `src/home/create-dialog.tsx`, `src/home/document-create-start.tsx`, `src/home/story-create-start.tsx`, `src/managed/story-starters.ts`, `src/managed/document-kinds.ts`, `src/whiteboard/create-start.tsx`, `src/chart/chart-create.tsx`, `src/chart/chart-upload.mjs`, `src/spec/chart-schema.mjs`, `src/shell/dialog-shell.tsx`, read at `6eb0f4ca8e`.
- `src/interaction/component-preview.tsx`, `src/home/asset-cover-model.ts`, `src/home/document-cover.tsx`, `src/story-studio/card-schematic.tsx`, `src/managed/studio-scene-render.tsx`, `src/managed/document-export/print-document.tsx`, `src/managed/paged-view.tsx`, `src/chart/chart-sheet.tsx`, `src/chart/chart-create-model.mjs`, `src/managed/create-target.ts`.
- `DESIGN.md`; `docs/component-lifecycle.md`; `docs/organization-pack.md`.
- The owner's answers of 2026-12-07: the live sheet; the name stays required. The owner's approval of this document, 2026-12-08.
- [Prototype](./create-dialog-prototype.md).
