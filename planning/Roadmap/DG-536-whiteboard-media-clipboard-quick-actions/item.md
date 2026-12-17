---
type: "Roadmap Item"
title: "Whiteboard images, clipboard and quick actions"
description: "Authors bring content onto a board fast: external image drops and paste, plain text paste, Paste as stickies with a preview, a stored copy from a public image link, and the same insert commands from right-click, keyboard and tablet quick actions, all reusing the managed media pipeline and its fetch protections."
tags: ["roadmap", "DG-536"]
timestamp: "2026-12-17T19:30:00Z"
status: "active"
depends_on: ["DG-534"]
mcp: "in-item"
---

# Whiteboard images, clipboard and quick actions

## Goal

Authors bring content onto a board fast: external image drops and paste, plain text paste, Paste as stickies with a preview, a stored copy from a public image link, and the same insert commands from right-click, keyboard and tablet quick actions, all reusing the managed media pipeline and its fetch protections.

## Why it matters

Capture speed decides whether a board is used for real review work. Reusing the existing upload, image and fetch-protection paths avoids a second media pipeline and its security review.

## Milestones

- [x] Boards own media: the media pipeline accepts a whiteboard as owner, with the same staging, limits and read policy as a document
- [x] External image drop and image paste placed at the board point, with editing possible while the upload runs; failed uploads retry without duplicates
- [x] Plain paste stays editable text; Paste as stickies previews count and order before one commit
- [x] Public image link import stores a copy through the existing fetch protections; blocked and oversize links give a clear reason
- [x] Quick actions from right-click, keyboard and tablet run the same insert commands as the toolbar
- [x] MCP: stage images by bytes or public image link, attach, crop, resize, replace or remove; Paste as stickies with the same preview and result
- [x] Craft review: a named reviewer checks the quick menu, the paste dialog and upload states against the mocks in Light and Dark, on desktop and tablet, before READY

## Scope

- External image drops and paste at the board point; plain text paste; Paste as stickies with a preview; public image link import through stored copy; quick actions from right-click, keyboard and tablet; MCP media staging and Paste as stickies.
- Code finding (2026-12-05): the media pipeline is tied to documents. `server/managed/media-services.mjs` sets `DOCUMENT_KIND = "doc"` and its `requireKind` refuses every other kind; `server/managed/asset-services.mjs` stages an image only for kinds whose registry entry has `references: "follow"` and a format other than story; the upload dialog needs a document's Media folder. The first-pass text assumed plain reuse. This item therefore starts with a narrow generalization: the owner check becomes "a kind whose registry entry allows owned media", set for documents and whiteboards only.
- **First part, needed for rc.5 (owner 2026-12-07):** boards own media, image file drop and paste with a retry that never doubles an image, plain text paste, "Image from file…" in the quick menu, and images over MCP.
- **Second part, after rc.5:** Paste as stickies, import from an image link in the browser, crop, the "Paste here" fallback and the tablet's Image and Paste tools. The item stays open for it.
- The browser has no link-import screen today; the server side exists (`createImageFetch`). This item adds the screen.

## Dependencies

- [DG-534](/Roadmap/completed/DG-534-whiteboard-canvas-editing/item.md)

## Affected interfaces

Read on 2026-12-05.

- **Media owner:** `requireKind` and `DOCUMENT_KIND` in `server/managed/media-services.mjs`; the staging rule in `server/managed/asset-services.mjs` (about line 558); a new registry flag in `server/managed/asset-kinds.mjs` and its client mirror. Callers that must keep passing: `documentMediaWalk`, `mcpPictureDocumentWalk`, `imageAssetWalk`, the media DB suites.
- **Upload client:** `uploadForDocument`, `attachPastedPicture` and `IMAGE_LABELS` in `src/managed/authoring/images.ts`; `MediaUploadDialog` in `src/managed/authoring/media-upload-dialog.tsx`. The board calls the upload function with the board as owner and does not open the dialog for drops and pastes; `insertMarkdownFor` is document-only and is not used.
- **Fetch:** `createImageFetch` and `IMAGE_FETCH_LIMITS` in `server/managed/image-fetch.mjs` (https only, public addresses pinned after DNS, 8 s, 12 MB, 3 redirects, 10 per minute, 4 in flight, PNG, JPEG, WebP, SVG), `isBlockedAddress` in `server/managed/address-guard.mjs`. Unchanged; the board's import route calls the same function. `server/managed/link-info.mjs` (link previews) is **not** used: its MCP exposure is an owner exclusion, and an image import is not a link preview.
- **Quick menu:** `CanvasContextMenu` and `registerContextAction` (`src/interaction/context-menu.tsx`, `context-actions.ts`), with the board targets added in DG-534.
- **MCP:** the existing media facade in `server/managed/mcp/media-tools.mjs` (`stage`, `upload` with `data` base64 up to 3 MiB or `url`, `promote`) gains a whiteboard owner; `whiteboard write` gains `image` and `stickies`.
- **Not verified:** whether the browser upload route answers a keyed repeat from the retry ledger. The builder checks `media-services.mjs`; if it does not, the board dedupes a retried upload by content hash within the board, and the choice is logged.
- **Tests to add:** `scripts/tests/whiteboard-stickies.test.mjs` (splitter), walk step `whiteboardMediaWalk`, DB suite `managed-whiteboard-media` (registered in `scripts/db-suites.mjs`; `db-suite-order.test.mjs` pins the order).

## Ownership

experience-engineer for the editor; platform-engineer for import and MCP.

## Settled decisions

- Whiteboard is a first-class governed asset. Desktop and tablet get full editing; phones read, explore and present (owner 2026-12-05).
- Simultaneous editing stays in [DG-530](/Roadmap/DG-530-real-time-asset-collaboration/item.md); this item works for one author at a time with revision preconditions. Workshop facilitation is a separate question.
- External image drops and paste and stored public image link import reuse the media pipeline and its fetch protections (owner 2026-12-05).
- Right-click, keyboard and tablet quick actions are part of the first release (owner 2026-12-05).

## Proposed defaults

- Placed images keep their natural size, capped at 480×360 board units and at least 16 units a side, before the author resizes them; a small image is never enlarged.
- Paste as stickies: one sticky per line, or per cell for tab-separated text, at most 100 per paste; laid out as a grid with the columns of the table, or 5 columns for plain lines, 16-unit gap.
- Upload types and the limit for one image are the media pipeline's own (12,000,000 bytes). All images of a board together may have 60,000,000 bytes, a limit of the whiteboard's own.

## Open decisions

- None.

## Acceptance (pass/fail)

Shared cast and fixtures (defined once in the [delivery plan](/Roadmap/plans/2026-12-05-whiteboards-plan.md), "Fixtures and cast"): **Author** (edit on the board's folder), **Reader** (read on the board, no access to the restricted source), **Outsider** (no access to the folder), **Admin**; boards `wb-small` (12 objects, 2 frames), `wb-representative` (100 objects, 20 placements, 8 steps) and `wb-stress` (500 objects, 50 images).

| # | Fixture | Actor and access | Action | Observable result | Proof |
| --- | --- | --- | --- | --- | --- |
| M1 | ten lines; a 2×5 tab-separated table; 101 lines; text with empty lines | n/a | Split for Paste as stickies | 10, 10 (row order), refused with the limit diagnostic, empty lines skipped | Unit `whiteboard-stickies.test.mjs` |
| M2 | `wb-small`, a 200 KB PNG, Light | Author | Drop the file at a chosen point; type into a sticky while the upload is held by a routed delay | A tile with a progress ring appears at the point at once; typing works; on completion the image fills the tile without moving it | Walk `whiteboardMediaWalk` |
| M3 ◆ | same | Author | The upload POST fails once (routed 500), then "Try again"; in a second run the upload reaches the server and its response is aborted, then retries | One image on the board and one stored media row in both runs | Walk and DB assertion on the media count |
| M4 | `wb-small`, Dark | Author, clipboard permission granted | Copy an image, Mod+V; copy plain text, Mod+V; Mod+Shift+V with ten lines | Image at the last pointer position; one editable text object; preview "10 notes", then ten stickies in order; one undo removes all ten | Walk |
| M5 | `wb-small` | Author, clipboard read denied | Right-click, Paste | The "Paste here" dialog opens; pasting into its field places the content at the menu point; the chip "1 image placed" shows | Walk (synthetic clipboard event) |
| M6 | a local test image server; links to a public image, a loopback address, a private address, a 13 MB file, an HTML page, a redirect chain of 4 | Author | Import each link | One stored copy for the first; each other refused with its own reason line; no outbound request reaches the loopback or private address | DB suite `managed-whiteboard-media` with the fetch seam used by the existing image-fetch tests |
| M7 | `wb-small` | Author, keyboard only | Open the quick menu with Shift+F10, add a sticky, a text, a shape, a frame, open Add Atlas asset, Image from file | Each command gives the same object as the tool row | Walk |
| M8 | `wb-small` | Author on a touch context | Long-press, choose each insert command; drop is replaced by the Image button | Same objects as M7 | Walk, touch part |
| M9 | `wb-small` with one image | Reader; Outsider | Read the board and the image URL; try upload and import | Reader sees the image and cannot upload or import; Outsider gets not-found for the board and for the image URL | DB suite and walk |
| M10 ◆ | `wb-small` | Author; Admin | An upload is held; Admin removes Author's edit right; the upload is released | Upload refused; the tile shows "This image was not added."; no media row remains attached | Walk and DB assertion |
| M11 ◆ | `wb-small` | Author in two pages | Page 2 saves; page 1 pastes ten stickies | Conflict banner; "Keep mine" stores ten, not twenty | Walk |
| M12 | `wb-small` | Author's key | Media `upload` with `data`, with `url`; `whiteboard write` `image` (attach, crop, resize, replace, remove); `stickies` through `validate` then `write`; the write repeated with the same retry key | Same stored objects as the browser for the same inputs; validate answers count and boxes and stores nothing; one revision after the repeat | `managed-mcp.test.mjs`, DB suite `managed-mcp` |
| M13 | `wb-small` | Reader's key | The M12 calls | Each refused; no media row | DB suite |
| M14 | contract | n/a | Run the contract test | No whiteboard tool references `getLinkInfo` | `managed-mcp-comment-proposal-access.test.mjs` |
| M15 | `wb-stress` (50 images) | Author | Open and pan | Thresholds of DG-532 met; images outside the viewport are not decoded | `whiteboard-timing.mjs` |

- Bug-shaped checks (marked ◆) each carry fail-without-fix proof: revert only the non-test change, see the test fail, restore, see it pass; the READY message quotes both results.
- Phone: readers see images scaled within the board; no insert command exists on a phone.

Proof needed: unit (splitter), walk step `whiteboardMediaWalk` (desktop clipboard, drops, touch), DB (owner rule, import, access), MCP parity, contract test.

## MCP slice

- **Existing media facade:** `stage`, `upload` (`data` or `url`) and `promote` accept `ownerId` of a whiteboard. No new tool.
- **Operations added to `whiteboard write`:** `image` (`mediaId`, `box` or `at`, optional `crop`, `replace: id`), `stickies` (`text`, `split`: lines or cells, `at`, optional `columns`). `validate` with `stickies` answers the count and boxes.
- **Excluded stays excluded:** link previews (`getLinkInfo`) are an owner exclusion of 2026-11-23; image import by link is the media facade's existing `url` argument and is a different operation.
- **Docs rows:** media owner kinds and the two operations in `docs/managed-mcp.md`, regenerated.
- **Versions:** MCP contract next minor at landing; API contract next minor (media owner).
- **Budget:** nothing in the default list unless the media facade is in it; the builder measures and records the delta. About 1,000 bytes in the `whiteboards` group.

## Interaction specification

Tokens, components, save states and the base keyboard map are those of [DG-534](/Roadmap/completed/DG-534-whiteboard-canvas-editing/item.md); only what this item adds is written here. Every transition is instant under reduced motion.

**Quick menu** (mock: canvas-quick-menu): right-click, Shift+F10 or long-press opens a menu at the point with, in order: "Paste" (shortcut shown), "Paste as stickies", separator, "Sticky note", "Text", "Shape" (submenu), "Frame", separator, "Add Atlas asset", "Image" (submenu: "From file…", "From link…"). On a selection the object entries of DG-534 come first. Arrow keys move, Enter chooses, Escape closes and returns focus to the canvas. The menu opens over `--t-fast`.

**Drop:** dragging a file over the canvas shows a 2 px dashed accent outline around the canvas pane and the hint "Drop to place the image here"; the outline leaves in the frame the drag leaves. Several files are placed in a row with a 16-unit gap.

**Upload states on the tile:** placing (progress ring on a surface-colored tile of the image's aspect, capped at 480×360); done (image fades in over `--t-base`); failed (tile keeps its box, shows a warning icon, "This image was not added." and "Try again" / "Remove"); offline (ring pauses, status line "Waiting to upload 1 image").

**Paste**

- Mod+V: an image goes to the last pointer position on the canvas, or the viewport centre; text becomes one text object; an Atlas link is handed to [DG-537](/Roadmap/completed/DG-537-whiteboard-asset-placement/item.md) when that item has landed and is pasted as text before.
- Mod+Shift+V or "Paste as stickies": ghost stickies appear at their final places with a bar "{n} notes" and the buttons "Cancel" and "Place"; Enter places, Escape cancels.
- When the browser refuses clipboard reading, the dialog "Paste here" (mock: canvas-paste-fallback) opens: "Press ⌘V or use your device's Paste action. Atlas will place the content where you opened the menu.", with a field labelled "Paste text or an image here". After a paste the dialog closes and a chip confirms "1 image placed" (or "Text placed") for 3 seconds. The key name follows the platform.

**From link:** a small dialog "Add image from link" with one field "Image link", "Cancel" and "Add". While fetching the button shows its pending state. Failures stay in the dialog under the field:

- "This link is not a public image link."
- "The image is larger than 12 MB."
- "This file type is not supported. Use PNG, JPEG, WebP or SVG."
- "The image could not be fetched. Try again."
- "Too many imports. Wait a minute and try again."

**Tablet:** the tool row in the bar carries Image and Paste, with 44 px targets (DG-534 built no bottom dock); drag and drop from another app works where the system allows it and is not required.

## Visual states

- Canvas quick menu (mock: canvas-quick-menu): Paste with its shortcut, Paste as stickies, Sticky note, Text, Shape with a submenu arrow, Frame, Add Atlas asset, Image with a submenu arrow, in Light and Dark. The first-pass text listed other entry names; the mock is the reference.
- Paste fallback (mock: canvas-paste-fallback): the "Paste here" dialog and the "1 image placed" chip.
- Drop outline, upload tile states, the stickies ghost preview and the link dialog have no mock; the descriptions above are the specification.

## Test / gate

`pnpm gate` while building, plus the database suites (`pnpm gate --db` or one named suite) and the walk steps (`pnpm gate --walk -- --only <step>`) the change reaches. When MCP tools, guides or skills change: `pnpm mcp:reference --check`, `scripts/tests/managed-contract.test.mjs`, `scripts/tests/managed-authoring-capabilities.test.mjs` and `scripts/tests/managed-mcp-guide-size.test.mjs`. `pnpm words:check` before READY. The full proof runs once, on merged main, by the test supervisor.

## Linked research

- [RS-40](/Research/RS-40-atlas-whiteboards/topic.md)
- RS-40 outputs: [media and precision](/Research/RS-40-atlas-whiteboards/outputs/2026-12-04-whiteboard-media-and-precision.md), [interaction concept](/Research/RS-40-atlas-whiteboards/outputs/2026-12-04-whiteboard-interaction-concept.md), [MCP concept](/Research/RS-40-atlas-whiteboards/outputs/2026-12-05-whiteboard-mcp.md)
