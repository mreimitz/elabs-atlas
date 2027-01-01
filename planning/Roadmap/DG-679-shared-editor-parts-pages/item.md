---
type: "Roadmap Item"
title: "Shared editor parts for pages of a site"
description: "The six parts a page of a site needs beyond a document's exist as shared parts: the catalog, the source line, the budget, the row of the record of changes, the publish check and the walk-through."
tags: ["roadmap", "DG-679"]
timestamp: "2027-01-01T00:34:02Z"
status: "planned"
milestone: "R1-B"
depends_on: ["DG-676"]
mcp: "n/a: display components and on-screen words; no hosted capability is added or changed"
---

# Shared editor parts for pages of a site

## Goal

The six parts a page of a site needs beyond a document's exist as shared parts: the catalog, the source line, the budget, the row of the record of changes, the publish check and the walk-through.

## Why it matters

Atlas Sites (DG-648) builds its page editor from the shared parts from the start. These six are new or scattered today; built once here, documents, folders and tables take the same publish check and the same record row.

## Milestones

Each part's checks are the contract's; a part is done when they pass.

- [ ] **4.4 Catalog** (change; today `src/document-editor/toolbar/insert-previews.tsx`, `src/managed/reference-picker/catalog-chooser.tsx`, `src/story-studio/studio-chooser.tsx`). Every kind has a drawing of itself in the theme's colours. Choosing adds with defaults and opens no second dialog. Keys: Arrow keys move between tiles; Enter adds. Arrives: --t-slow --ease-standard: the dialog rises. Leaves: --t-fast --ease-standard. Proof: one unit test per check; a walk screenshot in both themes where it first shows
- [ ] **8.3 Source line** (new; new, nothing draws it today). Every block that shows a table, a diagram or a shared block carries it. It names the source, its view or publication, and live or held. It stands in the same place under every such block. Arrives: --t-slow --ease-standard: the line draws from the left when the block is first shown. Leaves: none. Proof: one unit test per check; a walk screenshot in both themes where it first shows
- [ ] **8.5 Saved, and the budget** (change; today `src/managed/editing/save-status.tsx`). Saving is said once, in the bar, in words. A page's size in the definition language is a dimension with its limit. Near the limit it says what to move out. Arrives: --t-fast --ease-standard: the fill follows typing. Leaves: none. Proof: one unit test per check; a walk screenshot in both themes where it first shows
- [ ] **9.3 Record of changes** (change; today `src/managed/history-panel.tsx`). A row says who, what, how far it reached and the way back. Who is drawn by PersonFace, an assistant as an assistant. The same row serves a document's history and a site's changes. Keys: Enter on a row opens what changed. Arrives: --t-slow --ease-standard: a new row slides in. Leaves: none. Proof: one unit test per check; a walk screenshot in both themes where it first shows
- [ ] **9.5 Publish check** (change; today `src/managed/publish-folder-dialog.tsx`, `src/managed/publish-to-public.tsx`, `src/managed/publish-steps.tsx`, `src/managed/tables/publish-table.tsx`). It says what changed, who sees it, what is not ready, and the way back. A warning never blocks; only a broken reference does. Its buttons read Cancel and Publish. Keys: Esc cancels. Arrives: --t-slow --ease-standard: the dialog rises; lines appear 60 ms apart. Leaves: --t-fast --ease-standard. Proof: one unit test per check; a walk screenshot in both themes where it first shows
- [ ] **10.4 Walk-through** (keep; today `src/chart/chart-walkthrough.tsx`). It points at the real part and never dims the screen. Skip ends it for good. Keys: Esc skips. Arrives: --t-slow --ease-standard: the note travels along its tick line. Leaves: --t-fast --ease-standard. Proof: one unit test per check; a walk screenshot in both themes where it first shows
- [ ] **Shown before Sites exists.** The source line stands under a document's block that shows a table or a diagram; the publish check replaces the dialog of one existing publication (a document's) so it is proven on a shipped surface. Proof: walk screenshots in both themes
- [ ] **The budget** is built as a dimension that takes a number and a limit; what it measures on a page comes with Sites. Proof: unit tests at zero, near the limit and over it

## Mockups

The [mockups of the shared editor parts](/Research/RS-52-atlas-sites/outputs/2027-01-01-editor-parts-mockups.md): Sheets 4, 8, 9 and 10 and the page in context (`12-page.html`). Plain copies are in [editor-parts](/Research/RS-52-atlas-sites/outputs/editor-parts/). Until the parts exist, the mockups are the target.

## Scope

In: the six parts and their first use on a shipped surface.

Out: the page editor itself, the page language and its limits (DG-648); the publish check on folders and tables (DG-681).

**Size:** M: one to two weeks. A rough estimate, not a commitment.

**Needs:** [DG-676](/Roadmap/DG-676-shared-editor-parts-ground/item.md).

**Needed by:** [DG-648](/Roadmap/DG-648-atlas-sites/item.md) and [DG-681](/Roadmap/DG-681-shared-editor-parts-people/item.md).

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
