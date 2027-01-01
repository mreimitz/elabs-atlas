---
type: "Roadmap Item"
title: "Shared editor parts where people meet"
description: "Asking, answering, picking and finding look the same everywhere: one request card for proposals and access requests, the publish check for documents, folders and tables, one asset picker in place of three, and the record row in history."
tags: ["roadmap", "DG-681"]
timestamp: "2027-01-01T00:34:39Z"
status: "planned"
milestone: "R1-B"
depends_on: ["DG-676", "DG-679"]
mcp: "n/a: display components and on-screen words; no hosted capability is added or changed"
---

# Shared editor parts where people meet

## Goal

Asking, answering, picking and finding look the same everywhere: one request card for proposals and access requests, the publish check for documents, folders and tables, one asset picker in place of three, and the record row in history.

## Why it matters

What reaches other people must say so and be possible to take back, in the same words wherever it happens (D81, D85). Today a proposal, an access request and a publication each have a surface of their own, and picking something from Atlas has three dialogs.

## Milestones

Each part's checks are the contract's; a part is done when they pass.

- [ ] **9.4 Request card** (change; today `src/managed/proposals.tsx`, `src/reviews/proposal-entry.tsx`, `src/managed/inbox.ts`). It says who asks, what exactly, who gains, and that it can be taken back. It looks the same in the inbox and at the place it concerns. The one who asked can take the request back. Keys: Enter allows only when the accent button has focus. Arrives: --t-base --ease-standard. Leaves: --t-slow --ease-standard: the card folds to one line. Proof: one unit test per check; a walk screenshot in both themes where it first shows
- [ ] **10.1 Asset picker** (change; today `src/managed/reference-picker/reference-picker-dialog.tsx`, `src/catalog/image-picker.tsx`, `src/managed/tables/table-cell-link-picker.tsx`). Picking anything from Atlas is one dialog. A result shows where it lives and its version. The chosen one is drawn before it is added. Its button reads Add. Keys: Up and Down move; Enter adds. Arrives: --t-fast --ease-standard: the preview cross-fades. Leaves: --t-fast --ease-standard. Proof: one unit test per check; a walk screenshot in both themes where it first shows
- [ ] **10.2 Find and replace** (keep; today `src/shell/find-marks/find-bar.tsx`). One bar at the top right of the content in every editor. The current match differs from the others by more than colour. Keys: F3 goes to the next finding, Shift+F3 to the previous; Esc clears the marks. Arrives: --t-base --ease-standard: drops 6 px. Leaves: --t-fast --ease-standard. Proof: one unit test per check; a walk screenshot in both themes where it first shows
- [ ] **9.2 Comment mark and card** (keep; today `src/comments/marks/comment-chip.tsx`, `src/comments/marks/comment-mark.tsx`). The mark is the one Atlas has; nothing is redrawn. It can stand on a page's block and on a record's field. Keys: Enter or Space opens the thread. Arrives: --t-base --ease-standard: the card opens from the chip. Leaves: --t-fast --ease-standard. Proof: one unit test per check; a walk screenshot in both themes where it first shows
- [ ] **The publish check of DG-679 on folders and tables:** the dialogs of `publish-folder-dialog.tsx`, `publish-to-public.tsx` and `tables/publish-table.tsx` are the one check. Proof: each publication's existing tests pass; walk screenshots in both themes
- [ ] **The record row of DG-679 in history:** `src/managed/history-panel.tsx` draws its rows with it: who, what, reach, the way back. Proof: unit tests; a walk screenshot
- [ ] **Taking back (D85):** a proposal, a request to publish a folder and a project application are taken back by the one who made them, from the request card. Proof: unit tests per kind

## Mockups

The [mockups of the shared editor parts](/Research/RS-52-atlas-sites/outputs/2027-01-01-editor-parts-mockups.md): Sheets 9 and 10 and the request on the table in context (`13-table.html`). Plain copies are in [editor-parts](/Research/RS-52-atlas-sites/outputs/editor-parts/). Until the parts exist, the mockups are the target.

## Scope

In: the four parts and the move of proposals, access requests, three publications and history to them.

Out: a table owner's consent for a page (Sites); the comment mark on a page's block and on a record's field (Sites); notices to people.

**Size:** M: one to two weeks. A rough estimate, not a commitment.

**Needs:** [DG-676](/Roadmap/DG-676-shared-editor-parts-ground/item.md) and [DG-679](/Roadmap/DG-679-shared-editor-parts-pages/item.md).

**Needed by:** nothing in this track.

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
