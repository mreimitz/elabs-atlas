---
type: "Roadmap Item"
title: "Whiteboard scoped references in Documents"
description: "Document authors embed a whole board, one walkthrough step or excerpt, or a named or drawn area, choose and edit the scope in the shared picker and figure settings, and resolve live or approved revisions with pins, in Web, Pages and PDF."
tags: ["roadmap", "DG-540"]
timestamp: "2026-12-18T07:30:37Z"
status: "planned"
depends_on: ["DG-539", "DG-541"]
mcp: "in-item"
---

# Whiteboard scoped references in Documents

## Goal

Document authors embed a whole board, one walkthrough step or excerpt, or a named or drawn area, choose and edit the scope in the shared picker and figure settings, and resolve live or approved revisions with pins, in Web, Pages and PDF.

## Why it matters

Documents are where most readers meet a board. Scoped embeds let one board feed several documents without copies drifting apart.

## Milestones

- [ ] Scope selector and area chooser in the shared reference picker and figure settings; insert, edit, open source and update pins reuse existing flows
- [ ] Whole board, step, step excerpt and area render in Web, Pages and PDF with exact scope and caption order
- [ ] Live and pinned reads, Update pins, renamed or reordered steps and removed targets each behave as specified, including a reader with reduced source access
- [ ] Embed edges written with their scope; Used in on the board names a real Document consumer of a frame and of a step
- [ ] Document typing and figure navigation stay within budget with six scoped embeds, hidden previews out of the editing path
- [ ] MCP: insert and edit a scoped Whiteboard embed in a Document; read returns the resolved scope and revision
- [ ] Craft review: a named reviewer checks the picker's scope page, the area chooser and the three outputs against the mock in Light and Dark before READY

## Scope

- Whiteboard scope selector and area chooser in the shared reference picker and figure settings; scoped figure rendering in Web, Pages and PDF; live and pinned resolution; MCP embed operations.

## Dependencies

- [DG-539](/Roadmap/completed/DG-539-whiteboard-walkthrough-story/item.md): steps and excerpts are scopes a Document can embed.
- [DG-541](/Roadmap/completed/DG-541-whiteboard-review-recovery/item.md): added 2026-12-05. Used in with part scopes is built there; this item writes the embed edges and proves them with a real Document.

## Affected interfaces

Read on 2026-12-05.

- **Picker:** `PICKABLE` in `src/managed/reference-picker/model.ts` gains the whiteboard for every caller that embeds (Documents, and Story sections through the same dialog); `PartPick`; in `reference-picker-dialog.tsx` the `EmbedForm`, `formsFor`, `directiveFor`, `directiveLine` and `ChooseRule`. **No area selector exists**: the picker chooses whole assets and listed parts. The area chooser is new, a second page of the dialog for whiteboards only, and returns a scope in the DG-533 grammar. The picker walks (`referencePickerWalk`, `referencePickerInsertWalk`, `referencePickerSourceWalk`, `referencePickerLoadingWalk`) and `documentReferencesWalk` must stay green.
- **Embed model:** `EmbedView` (`live`, `pinned`, `approved`) in `src/managed/document-embeds.ts`; stale pins in `src/managed/stale-pins.ts` (`useStalePins`, `updatePins`, the "Update pins" action).
- **Figures:** `FigureGalleryScope`, `useOpenFigure` and `ExpandablePicture` in `src/managed/figures/figure-lightbox.tsx`; the figure settings dialog used for diagrams.
- **Rendering:** the board's static renderer (the adapter fallback of DG-539) draws the scope for Web and Pages; Document PDF is made in the browser today (`documentExportWalk`), so the same renderer serves it. No server render kind is added.
- **Edges and Used in:** Document saves write the embed's edge with its scope as part target (table from DG-533, reader from DG-541).
- **MCP:** `server/managed/mcp/document-tools.mjs`. The embed is a directive line in the Document's text, so the Document write needs no new argument; the Document guide gains the directive's whiteboard form and the Document read answers the resolved scope and revision per embed.
- **Tests to add:** `scripts/tests/whiteboard-embed-directive.test.mjs`, walk step `whiteboardEmbedWalk`, DB suite `managed-whiteboard-embeds`.

## Ownership

experience-engineer; platform-engineer for resolution and MCP.

## Settled decisions

- Whiteboard is a first-class governed asset. Desktop and tablet get full editing; phones read, explore and present (owner 2026-12-05).
- Simultaneous editing stays in [DG-530](/Roadmap/DG-530-real-time-asset-collaboration/item.md); this item works for one author at a time with revision preconditions. Workshop facilitation is a separate question.
- Documents embed the whole board, one step or an excerpt, or a named or drawn area, with live and approved revision resolution (owner 2026-12-05).

## Proposed defaults

- Default scope is the whole board at its saved overview; default view is live, as for diagrams.
- An excerpt lists its steps as numbered captions under the figure, in walkthrough order.
- A drawn area is stored as a rectangle in board units, or as a named area when the author names it on the board.
- Figures of a board render at the Document's figure width with the scope's aspect, at most 2× the page width in pixels.

## Open decisions

- None.

## Acceptance (pass/fail)

Shared cast and fixtures (defined once in the [delivery plan](/Roadmap/plans/2026-12-05-whiteboards-plan.md), "Fixtures and cast"): **Author** (edit on the board's folder), **Reader** (read on the board, no access to the restricted source), **Outsider** (no access to the folder), **Admin**; boards `wb-small` (12 objects, 2 frames), `wb-representative` (100 objects, 20 placements, 8 steps) and `wb-stress` (500 objects, 50 images).

Extra fixtures: `wb-walk` and `src-restricted` from DG-539 and DG-537; `doc-embeds` = a Document with six board embeds (whole, step, two-step excerpt, named area, drawn rectangle, one pinned).

| # | Fixture | Actor and access | Action | Observable result | Proof |
| --- | --- | --- | --- | --- | --- |
| D1 | directive lines for each scope, with bad IDs and a rectangle of zero size | n/a | Parse and write back | Round trip is byte-equal; each bad line gives its typed diagnostic | Unit `whiteboard-embed-directive.test.mjs` |
| D2 | an empty Document, `wb-walk`, Light | Author, pointer | Insert reference: choose the board, "Whole board"; again with "Walkthrough excerpt" (steps 1 and 2); again with "Selected area" drawn on the preview | Three figures; each shows exactly its scope; captions in step order | Walk `whiteboardEmbedWalk` |
| D3 | same, Dark | Author, keyboard only | Insert "Selected area" by typing X, Y, Width, Height; then edit the second figure's scope from its settings | The typed rectangle is stored exactly; only the second figure changes | Walk |
| D4 | `doc-embeds` | Reader | Open in Web and Pages, export PDF | Six figures with the same scopes in all three; PDF text holds the captions in order | Walk and render check (as `documentExportWalk`) |
| D5 | `doc-embeds` | Author | Rename and reorder steps on the board; delete the named area; reload the Document | Live figures follow renames and order; the pinned one is unchanged and offers "Update pins"; the deleted area's figure shows "This part of the whiteboard was removed." | Walk; DB suite `managed-whiteboard-embeds` |
| D6 ◆ | `doc-embeds` where the board holds `src-restricted` | Reader | Open the Document in Web, Pages and PDF; search for the restricted word | The restricted tile is a placeholder inside every figure and in the PDF; no text of it in the PDF text layer; no search hit | Walk, render check, DB suite |
| D7 ◆ | `doc-embeds` | a reader of the Document who cannot read the board | Open the Document; read it with the API and MCP | Each figure is the restricted placeholder with no board title; the API answers the embed with access restricted and no scope names | Walk, DB suite |
| D8 ◆ | `doc-embeds` open in Reader's page | Admin removes Reader's access to the board; Reader reloads; separately the PDF export is running when access is removed | Placeholders after reload; the export is stopped with its message and no file | Walk |
| D9 | `doc-embeds` | Author | Open Used in on the board's frame F1 and on step 2 | The Document is named for both | Walk (real consumer; the service is proven in DG-541) |
| D10 | `doc-embeds` | Author | Type 200 characters in a paragraph between figures; open and step through the figure lightbox | Typing meets the document input budget; previews outside the viewport start no request | Timing script and request log |
| D11 ◆ | a Document | Author in two pages; then a lost acknowledgement | Page 2 saves, page 1 inserts an embed; separately insert with the response aborted | The Document's own conflict flow; one embed, not two | Walk |
| D12 | a Document, `wb-walk` | Author's key; Reader's key | Document write adding the directive for a step scope; Document read; edit the scope; the same with Reader's key | Author: figure equal to the browser's; read answers scope, resolved revision and access; Reader refused | `managed-mcp.test.mjs`, DB suite `managed-mcp` |
| D13 | `doc-embeds` | Reader at 390×844 | Open the Document | Figures fit the width; tap opens the lightbox; pinch zooms the figure | Walk, phone part |
| D14 | existing picker and reference walks | Author | Run them | Pass unchanged | Existing walk steps |

- Bug-shaped checks (marked ◆) each carry fail-without-fix proof: revert only the non-test change, see the test fail, restore, see it pass; the READY message quotes both results.

Proof needed: unit (directive), walk step `whiteboardEmbedWalk` (desktop and phone), render check for Pages and PDF, DB (pins, access, edges), MCP parity and negative tests.

## MCP slice

- **No new tool and no new argument.** A scoped embed is a directive line in the Document's text; the Document write tools already take text.
- **Guide:** the Document authoring guide section gains the whiteboard directive with its scope forms and one worked example (must stay within the 20 KiB section limit).
- **Read:** the Document read answers, per board embed, `scope`, `view`, `resolvedRevisionId` and `access`.
- **Docs rows:** the embed forms in `docs/managed-mcp.md`, regenerated; `docs/dialect-v1.md` only if the directive grammar lives there.
- **Versions:** MCP contract next minor (guide and read shape); API contract next minor (embed answer).
- **Budget:** nothing in the default list; the `documents` group grows by the answer schema only (155,073 bytes today, no asserted ceiling).

## Interaction specification

Tokens, components, save states and the base keyboard map are those of [DG-534](/Roadmap/completed/DG-534-whiteboard-canvas-editing/item.md); only what this item adds is written here. Every transition is instant under reduced motion.

**Scope page of the picker** (mock: embed-area-picker): after choosing a board in the dialog "Insert reference", a second page shows "Show in document" with three radio choices, "Whole board", "Walkthrough excerpt" and "Selected area".

- Whole board: the preview shows the saved overview.
- Walkthrough excerpt: a list of the board's steps with check boxes, in walkthrough order; at least one must be ticked; the preview shows the first ticked step. A board without steps disables this choice with "This whiteboard has no walkthrough steps."
- Selected area: "Area" (a select with the board's named areas and frames, then "Custom rectangle"), the hint "Drag to select an area or enter its bounds.", the fields X, Y, Width, Height, and "Preview crop". Dragging on the preview draws a rectangle with eight handles; the fields and the rectangle update each other; arrow keys move the rectangle by 8 units when it has focus (Shift: 1).
- Buttons "Cancel" and the primary "Insert" (in edit mode "Save"). Insert is disabled until the scope is valid; the reason shows under the fields ("Enter a width and height greater than 0.").
- Focus order: the radios, the controls of the chosen scope, the preview (one tab stop), Cancel, Insert. Escape goes back one page, then closes.
- The preview loads with the tile loading state of DG-537; an error reads "This preview could not be loaded." with "Try again" and does not block Insert.

**In the Document:** the figure behaves like a diagram figure: click opens the lightbox, the figure menu has "Open whiteboard", "Edit reference…", "Update pins" when stale, and "Remove". A live figure updates on the next load, without animation.

**Figure states:** loading (grey block of the scope's aspect); ready; restricted ("You do not have access to this whiteboard.", no title); removed target ("This part of the whiteboard was removed."); board in trash ("This whiteboard is no longer available.").

**Phone:** reading only; the picker is not offered under 600 px width.

**Exact wording:** "Show in document", "Whole board", "Walkthrough excerpt", "Selected area", "Area", "Custom rectangle", "Preview crop", "Drag to select an area or enter its bounds.", "This whiteboard has no walkthrough steps.", "Enter a width and height greater than 0.", "Open whiteboard", "Edit reference…", "You do not have access to this whiteboard.", "This part of the whiteboard was removed.", "This whiteboard is no longer available."

## Visual states

- Area picker (mock: embed-area-picker): dialog "Insert reference" with "Show in document" and the three choices; "Area" set to "Custom rectangle", "Preview crop", the hint line, X, Y, Width, Height, Cancel and Insert.
- The excerpt check list, the figure states and the edit mode have no mock; the descriptions above are the specification.

## Test / gate

`pnpm gate` while building, plus the database suites (`pnpm gate --db` or one named suite) and the walk steps (`pnpm gate --walk -- --only <step>`) the change reaches. When MCP tools, guides or skills change: `pnpm mcp:reference --check`, `scripts/tests/managed-contract.test.mjs`, `scripts/tests/managed-authoring-capabilities.test.mjs` and `scripts/tests/managed-mcp-guide-size.test.mjs`. `pnpm words:check` before READY. The full proof runs once, on merged main, by the test supervisor.

## Linked research

- [RS-40](/Research/RS-40-atlas-whiteboards/topic.md)
- RS-40 outputs: [Whiteboard concept](/Research/RS-40-atlas-whiteboards/outputs/2026-12-04-whiteboard-concept.md), [MCP concept](/Research/RS-40-atlas-whiteboards/outputs/2026-12-05-whiteboard-mcp.md)
