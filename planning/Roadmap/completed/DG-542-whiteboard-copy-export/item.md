---
type: "Roadmap Item"
title: "Whiteboard copy and scoped export"
description: "Authors make an independent copy of a board, copy a frame or selection across boards with internal links kept, and export a frame or selection as PNG or chosen frames and steps as an ordered PDF with a preview; AI clients get the same exports as short-lived links under the same checks."
tags: ["roadmap", "DG-542"]
timestamp: "2026-12-19T12:07:25Z"
status: "done"
depends_on: ["DG-539"]
mcp: "in-item"
---

# Whiteboard copy and scoped export

## Goal

Authors make an independent copy of a board, copy a frame or selection across boards with internal links kept, and export a frame or selection as PNG or chosen frames and steps as an ordered PDF with a preview; AI clients get the same exports as short-lived links under the same checks.

## Why it matters

Handoff and reuse are part of the first release. Copy shares its object remapping with the later merge slice, and export reuses the Story and figure rendering so output matches the board.

## Milestones

- [x] Whole-board copy with independent native objects and Atlas references kept (b559c78d1); starters stay a create from the built-in starter text, which has no source board, pictures or IDs to carry, so they need no copy path (Whiteboards product owner, 2026-12-19)
- [x] Frame or selection copy across boards with new local IDs, preserved layout, internal connectors and a list of excluded items or unresolved bindings (b559c78d1; a retried paste is stored once through the board's keyed save, see the 2026-12-19 log)
- [x] PNG of a frame or selection; ordered PDF of chosen frames or steps with preview, titles, theme and readable sizing; surrounding material excluded; restricted tiles stay placeholders; revocation during export discards the output (aa6a70cc0, 5045d17b9; fixes 0e7b4d8f5, 7c4cec28b, 366027685)
- [x] Contract amendment: the exports exclusion gains a dated Whiteboard exception, recorded in the managed contract, its document and the contract test (aa6a70cc0)
- [x] MCP: copy and frame copy; whiteboard render and export return the exact scope, revision and an expiring authorized link (whole-board copy b559c78d1, render and export aa6a70cc0, frame or selection copy as `copy` with `ids` in the closing commit of 2026-12-19, MCP 5.8.0)
- [x] Craft review: a named reviewer checks the export dialog, its preview and the produced PNG and PDF in Light and Dark before READY (no mock exists; the reviewer's captures become the reference) (verdict PASS on the second pass after the fixes in the M29 commit of 2026-12-19, see the log)

## Scope

- Whole-board copy and starters; frame and selection copy across boards; scoped PNG and ordered PDF export with preview; MCP copy, render and export; the contract amendment for Whiteboard exports.
- **One remapping module.** Copy across boards, paste (DG-536), selective restore (DG-541) and merge (DG-543) all give objects new IDs and rebind connectors, groups, layouts and steps. This item owns that module (`src/whiteboard/remap.ts`, pure, also run by the server for whole-board copy) and its report of what was left out.
- **Export runs on the server for both callers.** Today every Atlas export is made in the browser and only recorded on the server, and the diagram exporter is bound to the flow canvas, so it cannot draw a board. A board export needs a link an AI client can fetch, so it is rendered by the render service from a static board page, the same static renderer the Story scene uses (DG-539), under a short-lived grant. The browser uses the same operation and downloads the result.

## Dependencies

- [DG-539](/Roadmap/completed/DG-539-whiteboard-walkthrough-story/item.md): export orders frames and steps and reuses the static board renderer and its placeholder handling.

## Affected interfaces

Read on 2026-12-05.

- **Copy:** `canMakeCopy` and `makeCopy` in `src/managed/copy-document.ts`; the server copy in `server/managed/content-services.mjs` behind `POST /api/v1/copies` (`server/managed/routes/copies.mjs`), which makes a private same-kind copy in the Personal folder. The whiteboard is added as a kind; placements keep their document IDs and views, uploaded images are copied as the board's own media (DG-536), comments and history are not copied. `copy-document-link-kind.test.mjs`, `managed-copy-routes.test.mjs` and `managed-copy-data.test.mjs` must stay green.
- **Frame and selection copy:** no server route. The client reads the source scope, remaps, and writes to the target through the ordinary board save (etag, retry key). The clipboard payload of DG-536 carries the same shape.
- **Export today:** `ExportMenu` in `src/io/export-menu.tsx`; `src/io/export.ts` captures the flow canvas element and cannot be reused; `server/managed/export-records.mjs` only records an export.
- **Render service:** `RENDER_JOB_KINDS`, `MAX_RENDER_PAGES` (30) and the 60 s deadline in `server/managed/render-jobs.mjs`; `render-service-client.mjs`; `render-grant.mjs` (90 s grant bound to person, document and revision); expiring links as in `story-render-images.mjs` (5 minutes). A board export adds a job kind and a static page route that draws one scope per page. Without the render service configured, the operation answers "not available" (as the Story PDF does), and the browser offers no export.
- **Contract:** a new operation (proposed ID `createWhiteboardExport`) with `x-authorization-action: export.create`, like `createStoryPdf`. The `exports` entry under `x-managed-mcp.exclusions.excluded` in `schema/managed-api.v1.json` keeps its two operations (`createExportRecord`, `createStoryPdf`); see "Contract wording" below.
- **MCP:** `server/managed/mcp/whiteboard-tools.mjs` (verbs `copy`, `render`, `export`).
- **Docs:** `docs/managed-mcp.md`, `docs/managed-platform-contract.md`.
- **Tests to add:** `scripts/tests/whiteboard-remap.test.mjs`, walk step `whiteboardCopyExportWalk`, DB suite `managed-whiteboard-export`, additions to `scripts/tests/managed-contract.test.mjs`.

## Ownership

experience-engineer for copy and export UI; platform-engineer for export service, contract and MCP.

## Settled decisions

- Whiteboard is a first-class governed asset. Desktop and tablet get full editing; phones read, explore and present (owner 2026-12-05).
- Simultaneous editing stays in [DG-530](/Roadmap/DG-530-real-time-asset-collaboration/item.md); this item works for one author at a time with revision preconditions. Workshop facilitation is a separate question.
- AI clients may export boards (owner 2026-12-05): a narrow Whiteboard-only exception to the `exports` exclusion of 2026-11-12. An AI client gets a short-lived link to a scoped PNG or ordered PDF under the same permission checks; every other export stays browser-only. The exclusion entry is amended with the new date and the contract takes a minor version bump.
- Copy and merge share the same object remapping and permission checks.

## Proposed defaults

- Export link lifetime 5 minutes (the Story image value); one export at most 30 pages (the render limit); PNG at 2× up to 8,192 px on the long side.
- PDF pages are A4 landscape; each page holds one frame or step fitted with a 10 mm margin, its title above and its caption below; the theme is the one chosen in the dialog, Light by default.
- A copy is named "Copy of {title}" and lands in the Personal folder, as for other kinds.
- Items left out of a cross-board copy: placements the copier cannot read, and connectors with an end outside the selection (kept unbound when one end is inside).

## Open decisions

- None.

## Contract wording

Written so `scripts/tests/managed-contract.test.mjs` can enforce it. The test today requires every `excluded` entry to have exactly the keys `family`, `reason`, `decided`, `decision`, `operations`, requires each listed operation to exist and to be referenced by no tool, and pins each family's date in one map.

- The `exports` entry keeps `operations: ["createExportRecord", "createStoryPdf"]`.
- Its `decided` becomes `2026-12-05`, the pinned map in the test changes in the same commit, and `decision` names both owner decisions (2026-11-12, and 2026-12-05 for the Whiteboard exception).
- Its `reason` gains one sentence: Whiteboard scoped export is the single exception; an AI client receives a short-lived link under the same permission checks.
- **New assertion:** among all contract operations whose `x-authorization-action` is `export.create`, exactly one is referenced by an MCP tool, the Whiteboard export operation, and every other one is listed in the `exports` exclusion. A future export operation therefore fails the test until it is either excluded or the owner widens the exception.
- Fail-without-fix proof for the assertion: point a test-only tool at `createStoryPdf` and see the test fail.

## Acceptance (pass/fail)

Shared cast and fixtures (defined once in the [delivery plan](/Roadmap/plans/2026-12-05-whiteboards-plan.md), "Fixtures and cast"): **Author** (edit on the board's folder), **Reader** (read on the board, no access to the restricted source), **Outsider** (no access to the folder), **Admin**; boards `wb-small` (12 objects, 2 frames), `wb-representative` (100 objects, 20 placements, 8 steps) and `wb-stress` (500 objects, 50 images).

Extra fixtures: `wb-walk`, `src-restricted` (DG-537, DG-539); `wb-target` (an empty board the Author can edit); `wb-readonly` (a board the Author can only read).

| # | Fixture | Actor and access | Action | Observable result | Proof |
| --- | --- | --- | --- | --- | --- |
| C1 | object sets with groups, connectors in and out of the selection, a layout, steps, colliding IDs | n/a | Remap into a target | New unique IDs; internal connectors, groups, layout cells and steps rebound; outside connectors unbound and reported; geometry offset exact | Unit `whiteboard-remap.test.mjs` |
| C2 | `wb-walk` | Author | "Make a copy"; edit a sticky in the copy; open the original | The copy is in Personal, private; the original is unchanged; placements point at the same sources and views; no comments or history copied | Walk `whiteboardCopyExportWalk`; DB suite |
| C3 ◆ | `wb-walk` with `src-restricted` | Reader with copy rights on the board | Make a copy; read it over the API | The copy holds the placement as a restricted reference; the response and the copy's stored text contain no title or text of the restricted source | DB suite `managed-whiteboard` |
| C4 | `wb-walk`, `wb-target` | Author, keyboard only | Select a frame, Copy, open `wb-target`, Paste | Frame with contents at the viewport centre, internal connectors kept, a notice lists what was left out | Walk |
| C5 | `wb-walk`, `wb-readonly` | Author | Paste into `wb-readonly` | Refused with "You can only view this whiteboard." and nothing written | Walk |
| C6 ◆ | `wb-target` | Author | Paste with the save response aborted, then the automatic retry | One set of pasted objects, one revision | Walk; DB suite `managed-content-idempotency` |
| C7 | `wb-walk`, Light and Dark | Author | Export, "PNG", scope a frame | A PNG whose pixel size equals the frame's box × scale, nothing outside the frame, the chosen theme | Render check (image size and a pixel probe outside the frame) |
| C8 | `wb-walk` | Author | Export, "PDF", tick two frames and one step, drag the second above the first in the preview, export | Three pages in the previewed order; each title and caption in the PDF text in that order; no object outside each scope | Render check (text extraction as in `pdf-page-extent.test.mjs`) |
| C9 ◆ | `wb-walk` with `src-restricted` | Reader | Export PNG and PDF of the frame holding the restricted tile | Placeholder in both; no text of the source in the PDF text layer or the PNG's metadata | Render check; DB suite `managed-whiteboard-export` |
| C10 ◆ | `wb-walk` | Reader; Admin | The render job is held after the grant; Admin removes Reader's access; the job is released | No file, no link, no export record; "This export was stopped because your access changed." | DB suite and walk |
| C11 ◆ | an issued export link | Reader; Outsider; signed-out visitor | Fetch within lifetime; after expiry; after Reader's access is removed; by the others | Reader gets the file once valid; expired and revoked answer not-found; the others never get it | DB suite |
| C12 | `wb-walk` | Author's key; Reader's key; Outsider's key | `whiteboard` verbs `copy`, `render` (PNG of a scope), `export` (ordered PDF) | Author and Reader: scope, revision ID, expiry and link, the file equal to the browser's for the same input; Outsider: not-found; every export writes an export record | `managed-mcp.test.mjs`, DB suite `managed-mcp` |
| C13 | the contract | n/a | Run the contract test | The assertions of "Contract wording" hold | `managed-contract.test.mjs` |
| C14 ◆ | the contract with a test-only tool on `createStoryPdf` | n/a | Run the contract test | Fails | Planted regression, quoted in READY |
| C15 | server without the render service | Author; Author's key | Open Export; call `export` | The browser shows "Export is not available on this server."; MCP answers the typed not-available error | DB suite |
| C16 | `wb-stress` | Author | Export a 30-page PDF; ask for 31 | 30 pages within the deadline; 31 is refused before rendering with "Choose at most 30 pages." | DB suite, timing recorded |

- Bug-shaped checks (marked ◆) each carry fail-without-fix proof: revert only the non-test change, see the test fail, restore, see it pass; the READY message quotes both results.
- Not proved here: the render service on the hosted deployment ([DG-382](/Roadmap/completed/DG-382-render-service-in-deployment/item.md)); the hosted run is a line of DG-544.

Proof needed: unit (remap), walk step `whiteboardCopyExportWalk`, render checks, DB (copy and export access, links), contract test with planted regression, MCP parity and negative tests.

## MCP slice

- **`whiteboard` verbs added:** `copy` (`documentId`; optional `title`; or `scope` plus `targetId`, `etag`, `expectedRevisionId`, `retryKey` for a frame or selection copy; answers new IDs and the left-out list), `render` (`documentId`, `scope`, `theme`, `scale`; answers a PNG link), `export` (`documentId`, `pages`: ordered list of `{frame}` or `{step}`, `theme`; answers a PDF link). Each answer carries `scope`, `revisionId`, `expiresAt`, `url`.
- **Docs rows:** the three verbs in `docs/managed-mcp.md`; the exception paragraph in `docs/managed-platform-contract.md`.
- **Versions:** MCP contract next minor; API contract next minor (new operation, amended exclusion).
- **Budget:** nothing in the default list. About 2,000 bytes in the `whiteboards` group.

## Interaction specification

Tokens, components, save states and the base keyboard map are those of [DG-534](/Roadmap/completed/DG-534-whiteboard-canvas-editing/item.md); only what this item adds is written here. Every transition is instant under reduced motion.

No mock exists for this item.

**Make a copy:** the entry in the board's menu, as for other kinds. A toast "Copy created" with "Open".

**Copy across boards:** ordinary Copy and Paste. After a paste that left something out, a notice above the canvas: "{n} items were not copied." with "Details" (a list: "A reference you cannot open", "A connector to something outside the selection").

**Export dialog** ("Export whiteboard"), opened from the board menu or the selection's quick menu:

- Format: "PNG image" or "PDF document".
- PNG: "What to export" (the current selection, or a frame from a select); "Scale" (1×, 2×, 3×); "Theme" (Light, Dark).
- PDF: a check list of frames and steps in board order with "Select all"; ticked entries appear in the preview column as page thumbnails that can be reordered by drag or with Alt+Up and Alt+Down; each thumbnail shows its page number and title.
- The preview draws with the same static renderer as the output; while it loads, grey pages of the right aspect.
- Buttons: "Cancel" and the primary "Export". While rendering the button shows a spinner and "Exporting…", the dialog stays open and "Cancel" stops the job.
- Focus order: format, the scope controls, the preview list, Cancel, Export.

**States:** nothing chosen (Export disabled, "Choose at least one frame or step."); more than 30 pages ("Choose at most 30 pages."); done (the file downloads, toast "Export ready"); failed ("The export could not be made. Try again." with "Try again"); stopped for access ("This export was stopped because your access changed."); render service absent ("Export is not available on this server.").

**Phone:** no export dialog under 600 px width.

**Exact wording:** as quoted above, plus "Export whiteboard", "What to export", "Scale", "Theme", "Select all", "Exporting…", "Copy created", "You can only view this whiteboard."

## Visual states

- No mock exists for copy or export. The interaction specification above describes every state; the craft review captures each in Light and Dark and those captures become the reference.

## Test / gate

`pnpm gate` while building, plus the database suites (`pnpm gate --db` or one named suite) and the walk steps (`pnpm gate --walk -- --only <step>`) the change reaches. When MCP tools, guides or skills change: `pnpm mcp:reference --check`, `scripts/tests/managed-contract.test.mjs`, `scripts/tests/managed-authoring-capabilities.test.mjs` and `scripts/tests/managed-mcp-guide-size.test.mjs`. `pnpm words:check` before READY. The full proof runs once, on merged main, by the test supervisor.

## Linked research

- [RS-40](/Research/RS-40-atlas-whiteboards/topic.md)
- RS-40 outputs: [Whiteboard concept](/Research/RS-40-atlas-whiteboards/outputs/2026-12-04-whiteboard-concept.md), [MCP concept](/Research/RS-40-atlas-whiteboards/outputs/2026-12-05-whiteboard-mcp.md)

## Log

- 2026-12-18: Plan approved by the lead (elabs-atlas, "Roadmap work packages planning"): slice A (copy and paste) lands first, slice B (export) after it; the item stays active between them.
- 2026-12-18: Product decision (Whiteboards product owner, accepted by the lead): a board gets a copy of its own. A reader copies the version they read into their own Personal area, private, with no proposal link back to the original. The pictures go into the copy's own Media, and the board's own charts are cloned under the copy. Every other kind keeps the copy of its publication. For whiteboards this replaces the DG-574 rule that a copy does not duplicate its charts. Three conditions, all met by slice A:
  1. The server checks read rights on the board and on every chart it clones; a chart the copier cannot open is left out, and a placement of a source the copier cannot read stays a restricted reference whose title and text appear neither in the answer nor in the copy.
  2. A setting that forbids copying is honoured too. None exists today for an area, a publication or a design; the board copy goes through the same `copy.create` permission as every other copy, so a future one applies to both.
  3. Recorded here.
- 2026-12-18: How the whole-board copy works. A new operation `POST /api/v1/documents/{documentId}/copy` (API 1.94.0, MCP 4.73.0, `whiteboard` verb `copy`) copies the head for a person who reads the board's authoring view, otherwise its publication. Only the copier's own Personal area is a destination. A reader with no access beyond the publication copies the publication; a person who may read neither gets not-found. Each cloned chart gets a new ID, written into the copy's text in place of the old one at the same length; a text that cannot be rebound exactly (a chart ID written in upper case, an escaped scalar) keeps the original IDs and clones nothing. Comments and history are not copied.
- 2026-12-18: Smaller calls made while building slice A.
  - The copy is named "{title} (copy)", as every other kind's copy is, not the proposed "Copy of {title}"; the notice is the existing "Copy made: {title}" with "Open copy".
  - The board menu's plain "Make a copy" makes the board's own copy. A reader's copy made to edit or to suggest a change stays a copy of the publication, because a proposal goes back to that publication.
  - The remapping module lives in `src/spec/whiteboard-remap.mjs`, not `src/whiteboard/remap.ts`, because the server runs it and `src/spec/` is the React-free core the server image already carries.
  - Pasting always gives new IDs. The clip travels inside the copied HTML, so a paste into another tab or browser window works; pictures are uploaded again into the target board's Media. When a group loses all but one member, the survivor takes the group's place.
  - Copy is offered on selected objects only, not on an empty selection. The notice of what was left out sits in the bottom row of the editor. A paste in view mode is refused with "You can only view this whiteboard." and writes nothing.
  - A reader of the board reads its publication, so a reader's copy is of the published version; before the board is published a reader gets not-found, like an outsider (DB suite `managed-whiteboard-media`).
- 2026-12-18: Slice A accepted by the lead and landed as b559c78d1. Walk step `whiteboardCopyExportWalk` green (26 checks); it found that the paste notice's Details and Close buttons ignored a mouse press (the canvas captured the pointer), fixed in the same commit. Two clarifications of the entry above: in view mode a paste is refused with "Choose Edit to paste on this whiteboard."; "You can only view this whiteboard." is for a person who may only read the board. Gap: C6 (a paste whose save answer is lost, then retried, writes one set of objects) has no proof of its own yet; slice B carries it.
- 2026-12-18: Slice B plan approved by the lead: B1 (the export service, its page, its HTTP route and the MCP verbs) and B2 (the "Export whiteboard" dialog and its walk checks). Version numbers are taken at landing; after DG-581 took API 1.95.0 / MCP 4.74.0 and DG-557 and DG-563 hold 1.96.0 / 4.75.0 to 4.76.0, B1 is built as API 1.97.0 / MCP 4.77.0.
- 2026-12-18: Product calls made while building slice B1 (Whiteboards product owner).
  - Placed documents and the board's own pictures draw as neutral placeholders in an export. The render grant then never reads a placed source, so an export cannot carry text its person could not open. Drawing readable placed content in an export is a later item; no number is allocated yet.
  - A PDF page is addressed by its position on the board (`f<n>` for the n-th frame, `s<n>` for the n-th step), so the page address of 30 pages stays within 2,047 characters. A PNG address carries the resolved box and the pixel size, and the page must draw exactly that size or nothing is handed out.
  - A PNG longer than 8,192 pixels on its long side is drawn smaller to fit, not refused. Any scope works for a PNG: the board, a frame, an object, a layout, a step, an area or a rectangle.
  - In a PDF an object wholly outside a page's box is not drawn; one partly inside is clipped at the page edge.
  - The export record is written after the draw, in its own write transaction that decides `export.create` again. Access lost meanwhile is 409 `export-access-changed` in the browser and `not-found` over MCP, with no file, link or record.
  - An MCP export answers a link, not the file: it lasts 5 minutes, is bound to the person (their browser session or personal API key), and reads the board again as that person on each fetch. A newer publication closes a link drawn from the older one. The link route joins the raw-bytes family the exports exclusion already names.
  - MCP `render` defaults to scale 1 and the whole board. A scope or page naming nothing answers `target`. The `whiteboard` tool now weighs 8 in the request budget (export 8, render 6).
- 2026-12-18: Slice B1 checks. Unit tests: the export service (`managed-whiteboard-export`, 11 tests; removing the other-publication refusal, the drawn-size check or the expiry check each fails a test), the export page (`whiteboard-export-page`, 5), the MCP verbs (`managed-mcp-whiteboard`) and the 21-file batch the change reaches (471 tests, the one failure a stale weight table in `docs/managed-mcp.md`, fixed); after the rebase onto DG-557, the 33 test files the change and the merged version pins reach, `managed-revocation-window` included (659 tests, all pass; slice B adds no gated transaction). Database suite `managed-whiteboard`, new subtest C9 to C12: Bob's PNG pins his head revision and Rita's PDF the publication, each with its record and one audit row; each link serves its own person only; a second publication closes Rita's link; an outsider's export reads nothing and starts no job; a grant removed during the draw leaves no record. Typecheck, ESLint, the UI audit, the words check and the MCP reference check are clean. Gap: the browser download and its dialog come with slice B2.
- 2026-12-18: Product calls made while building slice B2 (Whiteboards product owner).
  - Export opens from the bar of a board that is read (a bare Download icon, "Export" in its tooltip; under a narrow bar it moves into More as "Export…") and from the editor's quick menu on selected objects ("Export…", with that selection as the PNG's scope). The editor's bar offers no Export, as for charts: what is exported is a saved version, and the board being edited may hold unsaved changes.
  - The export draws the saved version the person reads (the head, or the publication for a reader); the preview draws the text on screen at once with the board's own static renderer, with no server round trip. When the two differ (unsaved edits), the file follows the saved version.
  - "What to export" offers "Current selection" (when one was given), "Whole board" and each frame. "Whole board" is added to the specification's choices because a board without frames would otherwise have nothing to export as a picture.
  - No Export entry and no dialog under 600 px width; a dialog open when the window narrows closes.
  - The dialog stays open on a failure and keeps the choice; its Export becomes "Try again". "Export is not available on this server." disables Export for the rest of the tab, because the server's answer will not change until it is restarted.
  - The theme starts as the app's own theme.
- 2026-12-18: Slice B2 checks. Unit tests: the dialog's logic and its request (`whiteboard-export-dialog`, 9 tests: the choices of `wb-small`, the selection's rectangle, PNG and PDF requests, page moves, the 0 and 31 page sentences, each refusal's sentence, a saved, cancelled and refused run, and the real client's path, body and file name); the editor's quick menu opens the dialog on the selected objects (`whiteboard-copy-paste`); `whiteboard-context-menu`, `whiteboard-paste-menu`, `story-pdf-export`, `document-export-menu`, `asset-bar` and `managed-contract` unchanged and passing. Typecheck, ESLint, Prettier, the UI audit and the words check are clean. Walk step `whiteboardCopyExportWalk` with the render service: green (37 checks, no page error), with Light and Dark captures of the dialog. Its new checks: C7, the frame "Ingest path" at 2× in Dark gives a 1520 × 1040 PNG and the request names the frame; C8, a drag and Alt+↑ order Storage, "Where requests enter", "Ingest path", the move is announced and the moved page keeps the focus, and the request and the PDF's three page titles follow that order; C10 and C15, each refusal keeps the dialog open with its sentence, the second disabling Export. Its first run found that Alt with an arrow key threw a page error (the key handler read the event's target after React had cleared it), fixed in the same commit; that run is the fail-without-fix proof, the second run the pass. Gaps: C6 (a paste whose save answer is lost, then retried) still has no proof of its own; C10 and C15 in the browser are shown with answers the walk fulfils, the server's own refusals being proven by the database suite `managed-whiteboard` (C10) and the unit test `managed-whiteboard-export` (C15).
- 2026-12-19: Closing plan approved by the lead, with one change: frame or selection copy over MCP is built here, not left as a gap. It is the existing `whiteboard` verb `copy` with `ids` (and `targetId`, `etag`, `expectedRevisionId`, optional `at` and `steps`); `copy` without `ids` is unchanged. It pastes by the browser paste's rules in one save of the target: a container brings its contents, a taken ID gets a new one, connectors to outside stay behind, and a placement the person cannot open or a picture that cannot be uploaded stays out, listed in `notes` (`left-out` with reason `restricted` or `picture`). The server reads the source as that person and checks write on the target; a person who cannot read either gets not-found. Pictures are read from the source revision and uploaded into the target's Media as that person. MCP contract 5.8.0, API contract unchanged.
- 2026-12-19: lead 2026-12-19: ceiling 32→34 KiB, opt-in group; the group grew 12.8 to 34.2 KB since DG-533, so the next growth past 34 KiB needs a split or a trim, not another raise. Measured: the `whiteboards` group went from 32,693 to 34,195 bytes; the default list is unchanged.
- 2026-12-19: Closing checks. Unit tests: `managed-mcp-whiteboard` (44 tests, among them three for copy with `ids`: a frame across boards, then the same request sent again after the target moved on, refused with nothing saved and no second picture; the same board and a picture that cannot be read; the refusals); with the shipped `whiteboard-tools.mjs` the three new tests fail, restored they pass. `managed-mcp-guide-size`, `managed-contract`, `mcp-tool-reference`, `managed-changed-since-visit` and `managed-authoring-capabilities` pass; `pnpm mcp:reference --check` matches. DB suite `managed-whiteboard-media` green (22 tests): over MCP a writer of both boards pastes a frame, the picture lands in the target's Media as that writer, one revision more; a reader, an outsider and a writer who lost the source get not-found and nothing changes.
- 2026-12-19: C6 (a paste whose save answer is lost, then retried) is closed by the shared save path, not by a test of its own. A browser paste is an edit of the board text and is stored by the editor's ordinary save, which sends one retry key per request (DG-534); a lost answer and its retry are stored once (unit `whiteboard-save`, "Try again after a lost answer is answered with the first revision"; `whiteboard-save-states`, "DG-534 E"; DB suite `managed-content-idempotency`). Over MCP the same request sent again after a lost answer names a target that has moved on and is refused with precondition-failed (unit above).
- 2026-12-19: Craft review (milestone 6) by the reviewer subagent `brand-ui:brand-ui-visual-ux-reviewer`, read-only, on existing walk captures, no new browser run. Captures judged: `16-whiteboard-export-dialog-light.png` and `17-whiteboard-export-dialog-dark.png` (walk of 2026-12-19 03:20), `05-…-light.png` and `06-…-dark.png` (2026-12-18 17:06), `07-whiteboard-export-pdf-pages-dark.png`, `18-whiteboard-export-unavailable-dark.png`, and the produced `whiteboard-export-copy-source-6afa18d1` and `-ea77d165` PNG and PDF (all Dark). Verdict: FIX. Defects: the PDF page list's thumbnails are cropped at the top and inconsistent (titles and captions on some pages only, heights differ), so they do not show the produced pages; the produced PNG cuts an edge leaving the frame at its right side with no margin or arrowhead. Notes: the PDF text layer doubles labels ("wwrriitteess"), so copy and search return garbage; the page title repeats the frame label; the caption is small and faint; the selected option reads weaker in Dark than in Light; the placeholder wording differs between preview and PDF; the unavailable sentence is quiet. Missing views: the PDF dialog tab in Light, a PNG preview with a frame chosen, and the produced PNG and PDF in Light. Milestone 6 stays open for the lead's call.
- 2026-12-19: M29, the craft review's fixes, decided by the lead as Whiteboards product owner: fix in the item, no rewording around a FIX verdict. (1) PDF page list: every thumbnail already draws its whole produced page; the "cropped" ones were the list (at most 28rem high) scrolled part-way after Alt+arrow focused page 3. The list now scrolls by whole rows (`snap-y`), so no page is shown cut off at its top. (2) A connector leaving the exported box stops inside it instead of being cut at the picture's border, which keeps the rule that the PNG holds the frame box and nothing more (the lead approved a clean end over widening the picture). The first build added an outward arrowhead at every end it moved; the reviewer found that a connector coming into a frame then read as a two-headed stub, with its label against the shape it reaches. Final rule: an end keeps the arrowhead it was drawn with and no other (the drawn direction is never misstated); an end with a head stops 24 units inside the box, one without a head 8 units inside. (3) A connector's label was drawn with a canvas-coloured stroke round its letters, which Chromium writes into a PDF as a second text run (copy and search read "writeswrites"); it is now one plain run on a small plate of the canvas colour (`whiteboard-label-plate`).
- 2026-12-19: M29 checks. Unit tests: `whiteboard-export-page` gains two tests, "a connector's label is one plain run of text on a plate, and a connector leaving the frame ends inside it with an arrowhead" and "a connector coming into the frame keeps only its own arrowhead, and its label stays clear of the shape it reaches"; with the shipped `whiteboard-view.tsx` (the stroked label) or the shipped `board-export-picture.tsx` the first fails, with the first build's clipping (heads added at moved ends) the second fails ("one arrowhead"), restored both pass. The 17 whiteboard unit files that reach the drawing pass (304 tests), and after the final clipping change `whiteboard-export-page`, `whiteboard-export-dialog`, `managed-whiteboard-export` and `whiteboard-view` pass (45). Typecheck, ESLint, Prettier, the UI audit and the words check are clean. Walk step `whiteboardCopyExportWalk` with the render service, run twice (once per build of the edge rule), green both times (42 checks, nothing skipped); it now also captures the Light views the review asked for (`whiteboard-export-png-frame-light`, `whiteboard-export-pdf-pages-light`), produces the frame "Ingest path" as a PNG and the three pages as a PDF in Light, and checks that the PDF page of "Ingest path" reads "writes" once, in Dark and in Light (the PDF of 2026-12-18 reads "writeswrites").
- 2026-12-19: Craft review, second round, by the same reviewer subagent (`brand-ui:brand-ui-visual-ux-reviewer`, read-only), on the walk's captures of 2026-12-19 12:59: the dialog in Light and Dark, the PNG preview with a frame chosen and the PDF tab in Light, the PDF tab in Dark, the unavailable sentence, and the produced PNG (frame "Ingest path", 2x) and the three PDF pages, each in Light and in Dark (the PDF pages rendered to images with PDFKit for the review). First pass: FIX on the line ends only (the two-headed stub above); thumbnails and label plate PASS. Second pass, after the final rule: PASS for all three fixes in Light and Dark; nothing on the known polish got worse. These captures are the reference for the export's look.
- 2026-12-19: Known polish, logged and not fixed in this item (none was cheap enough to fit without a design call): a PDF page's title repeats the frame's own label; the page caption under a thumbnail is small and faint; the selected option of a segmented choice reads weaker in Dark than in Light; the picture placeholder's wording differs between the preview and the PDF; the "not available on this server" sentence is quiet; the page list gives no hint that it scrolls (a bottom fade); a connector entering a frame close to its edge leaves a short stub; a connector crossing a placeholder runs over its text area.
- 2026-12-19: The lead accepted the line-end rule as a deviation from the approved "outward arrowhead": an end that leaves the exported box keeps only the arrowhead it was drawn with, so the drawn direction is never misstated; a line that leaves through its head end (as in the frame "Ingest path") still ends with an outward head. M29 landed on main as 05eb8e11b (a cherry-pick of cc0be652e); the lead's combined run passed 276 unit tests in 14 files, among them `whiteboard-export-page`, `whiteboard-export-dialog`, `managed-whiteboard-export` and `whiteboard-view`, with the UI audit and the words check clean.
