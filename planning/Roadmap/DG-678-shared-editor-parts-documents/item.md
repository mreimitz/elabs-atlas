---
type: "Roadmap Item"
title: "Shared editor parts in documents"
description: "A document is edited with the shared parts: blocks are selected by four corners, moved by a handle that only moves, acted on through four tools and all commands, added at a plus between two blocks through the one Add menu, and edited in the one dialog in place of the Block panel."
tags: ["roadmap", "DG-678"]
timestamp: "2027-01-01T00:33:44Z"
status: "planned"
milestone: "R1-B"
depends_on: ["DG-676"]
mcp: "n/a: display components and on-screen words; no hosted capability is added or changed"
---

# Shared editor parts in documents

## Goal

A document is edited with the shared parts: blocks are selected by four corners, moved by a handle that only moves, acted on through four tools and all commands, added at a plus between two blocks through the one Add menu, and edited in the one dialog in place of the Block panel.

## Why it matters

The owner decided that a block is edited in one shared dialog in documents and on pages alike (D79) and that the command menu holds every action (D77). Pages of a site are built from the same block parts, so documents are where they are proven on a shipped editor.

## Milestones

Each part's checks are the contract's; a part is done when they pass.

- [ ] **5.1 Handle** (change; today `src/document-editor/block-handle.tsx`). The grip only moves. Its former menu is the command menu of part 6.1. It shows on hover and by keyboard. Keys: Alt+Up and Alt+Down move the block; Tab reaches the grip from the text. Arrives: --t-base --ease-standard. Leaves: --t-fast --ease-standard. Proof: one unit test per check; a walk screenshot in both themes where it first shows
- [ ] **5.2 Landing line** (change; today `src/document-editor/block-handle.tsx`, `src/story-editor/snap-lines.tsx`). Exactly one line shows where the thing will land. Words beside it say where. A hatched place stays where the thing was. Keys: Alt+Up and Alt+Down show the same line. Arrives: --t-base --ease-land: the line jumps between places; --t-slow --ease-standard: the drop settles. Leaves: --t-fast --ease-standard. Proof: one unit test per check; a walk screenshot in both themes where it first shows
- [ ] **6.2 Bubble on a selection** (keep; today `src/document-editor/toolbar/floating-toolbar.tsx`). Text and a picture get the same bar. It ends with all commands. Keys: Esc closes. Arrives: --t-base --ease-standard from the selection. Leaves: --t-fast --ease-standard. Proof: one unit test per check; a walk screenshot in both themes where it first shows
- [ ] **7.1 Edit dialog** (change; today `src/document-editor/block-editor-shell.tsx`, `src/shell/dialog-shell.tsx`, `src/document-editor/block-panel-dock.tsx`). A block is edited in this one dialog in documents and on pages (D79). Every change is kept as typed and Undo undoes it. Done closes and is the dialog's one accent. The block is drawn beside the fields and follows every key. Closing returns focus to the block. Keys: Enter on a selected block opens it; Esc closes; Tab stays inside. Arrives: --t-fast --ease-standard: the scrim; --t-slow --ease-standard: the sheet rises 10 px, then its rule draws. Leaves: --t-fast --ease-standard. Proof: one unit test per check; a walk screenshot in both themes where it first shows
- [ ] **8.2 Block states** (change; today `src/document-editor/`, `src/managed/`). Every kind of block draws the six states the same way. A block that cannot show its content keeps its place and height. A problem is one line and offers one way out. Arrives: --t-fast --ease-standard: the content fades in over the loading bars. Leaves: none. Proof: one unit test per check; a walk screenshot in both themes where it first shows
- [ ] **4.3 Reference menu** (keep; today `src/document-editor/mention-menu.tsx`, `src/managed/authoring/source-mention-menu.tsx`, `src/managed/reference-picker/use-mentions.ts`). A person's row draws PersonFace. An asset's row shows its kind and version. A mentioned person is told. Keys: Enter adds the asset; Tab mentions only. Arrives: --t-base --ease-standard. Leaves: --t-fast --ease-standard. Proof: one unit test per check; a walk screenshot in both themes where it first shows
- [ ] **3.3 Problems** (keep; today `src/shell/edit-problems.tsx`). Problems never disable Done. Each problem names its place and jumps there. Keys: Enter on a problem jumps to its place. Arrives: --t-base --ease-standard: the list opens from the button. Leaves: --t-fast --ease-standard. Proof: one unit test per check; a walk screenshot in both themes where it first shows
- [ ] **10.5 Drop from outside** (keep; today `src/document-editor/`, `src/whiteboard/`). A file shows the same landing place as a moved block. Words say what will happen. Arrives: at once. Leaves: --t-fast --ease-standard. Proof: one unit test per check; a walk screenshot in both themes where it first shows
- [ ] **The document takes the ground's parts:** a block is selected by four corners and its name; the add point stands between every two blocks; the plus, the bar and a typed slash open the one Add menu; the handle's former menu is the command menu, opened also by Shift+F10 on a selected block. Blocks stand at least 38 px apart where tools show. Proof: walk screenshots of a selected block, the add point and the command menu in both themes
- [ ] **The Block panel is gone (D79).** A block is edited in the edit dialog; `src/document-editor/block-panel-dock.tsx` keeps serving the story panel only. Proof: unit tests of the dialog for every kind of block the panel edited; the document walk passes
- [ ] **Not touched while others work on it.** The visual editor is also the ground of the live-editing track ([DG-656](/Roadmap/DG-656-live-spike-visual-editor/item.md), [DG-660](/Roadmap/DG-660-live-documents/item.md)); the builder coordinates before editing a file they hold

## Mockups

The [mockups of the shared editor parts](/Research/RS-52-atlas-sites/outputs/2027-01-01-editor-parts-mockups.md): Sheets 3 to 8 and 10 and the document in context (`11-document.html`). Plain copies are in [editor-parts](/Research/RS-52-atlas-sites/outputs/editor-parts/). Until the parts exist, the mockups are the target.

## Scope

In: the eight parts, the move of the document editor to them and to the ground's parts.

Out: the source view of a document; live editing; any new kind of block.

**Size:** L: two to three weeks. A rough estimate, not a commitment.

**Needs:** [DG-676](/Roadmap/DG-676-shared-editor-parts-ground/item.md).

**Needed by:** [DG-648](/Roadmap/DG-648-atlas-sites/item.md): a page's blocks use the same handle, dialog, block states and landing line.

## MCP

None: display components and on-screen words; no hosted capability is added or changed.

## Test / gate

`pnpm gate`; the unit files this item writes or changes; the walk steps that show the changed surfaces, with `--only`. The builder lists them with time estimates first.

## For the coding agent

- Build from this item and the [contract draft](/Research/RS-52-atlas-sites/outputs/2027-01-01-shared-editor-parts-contract-draft.md); its section 7 has each part's states, keys and motion, and `parts.json` beside it has the same for a program. The [mockups](/Research/RS-52-atlas-sites/outputs/2027-01-01-editor-parts-mockups.md) show behaviour and look, never code to copy. Their colours are examples: every value comes from the theme.
- Compose on the component library (`@elabs-ai/components-ui`) and style with tokens only. If the library cannot do something, report it; do not patch the package.
- `.claude/rules/ui-controls.md` holds: one accent per surface, three kinds of button (accent, gray plate, bare icon), one border per thing, a state shown once. The first mockups broke it in four places and were corrected; do not take an outline button or a bordered badge from an older picture.
- The fourteen words of the contract's section 4 have one meaning each. Say "assistant", never "agent" or "bot", on screen.
- A person is drawn by `PersonFace`, several by `FaceStack` (DG-664). Draw no person another way.
- Motion uses `--t-fast`, `--t-base`, `--t-slow` and `--ease-standard`; `--ease-land` only for what lands. Every part stands still under the system's reduced-motion setting and under `data-motion-pref`.
- Build and check in hosted mode (`pnpm dev`). Follow `.claude/CLAUDE.md`: list the checks with time estimates first, fail-without-fix proof for every bug-fix test, one squash commit, READY to the supervisor.
- Run `pnpm words:check` before READY: this work adds text.

## Linked research

- [RS-52](/Research/RS-52-atlas-sites/topic.md): [contract for the shared editor parts, draft 1](/Research/RS-52-atlas-sites/outputs/2027-01-01-shared-editor-parts-contract-draft.md), [mockups](/Research/RS-52-atlas-sites/outputs/2027-01-01-editor-parts-mockups.md), [inventory of editor parts in the code](/Research/RS-52-atlas-sites/notes/2027-01-01-editor-parts-inventory.md), [decision record](/Research/RS-52-atlas-sites/outputs/2026-12-31-sites-decision-record.md), D70 to D72, D77, D79 to D88
- [RS-46](/Research/RS-46-shared-editor-shell/topic.md)
- [RS-47](/Research/RS-47-ui-states-feedback-undo/topic.md)
- [RS-49](/Research/RS-49-navigation-shared-surfaces/topic.md)
- [Delivery plan](/Roadmap/plans/2027-01-01-shared-editor-parts-plan.md)
