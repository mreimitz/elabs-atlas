---
type: "Roadmap Item"
title: "Whiteboard review and recovery"
description: "Reviewers share or comment at a specific place on a board; authors check where a board's frames, layouts and steps are used before changing them, recover unsaved edits after a failed save, compare revisions visually and restore a deleted object or group without undoing newer work."
tags: ["roadmap", "DG-541"]
timestamp: "2026-12-19T06:45:10Z"
status: "done"
depends_on: ["DG-534"]
mcp: "in-item"
---

# Whiteboard review and recovery

## Goal

Reviewers share or comment at a specific place on a board; authors check where a board's frames, layouts and steps are used before changing them, recover unsaved edits after a failed save, compare revisions visually and restore a deleted object or group without undoing newer work.

## Why it matters

Boards change while documents and Stories depend on them. Scoped review, impact checks and selective recovery make that safe without a parallel review system.

## Milestones

- [x] Copy link here and Add comment here for objects, frames and areas; links focus the view; effective audience shown before sharing in the existing Access dialog, headed "Who can open this" (decision 2026-12-17); scoped links available on a phone
- [x] Anchored comments follow object IDs or area coordinates; a removed target keeps its thread discoverable with its last location
- [x] Used in and readiness list consumers of a board and of one frame or layout from part-level reference edges (a step's list comes with DG-539's step list, decision 2026-12-17); consumers the viewer cannot read are counted, not named; proven here with seeded edges
- [x] Durable recovery: unsaved edits survive reload, crash and a closed tab on the same device, reopen only for the same signed-in author, and are compared with the current head
- [x] Visual revision compare and selective restore of a deleted object or group with its internal connectors, keeping later changes; original IDs reused where possible
- [x] MCP: scoped links with effective access, anchored threads, Used in scopes, selective restore with dependency diagnostics; share-email sending stays UI-only
- [x] Craft review: a named reviewer checks comment markers, the recovery prompt, compare and restore in Light and Dark, on desktop and phone, before READY (no mock exists; the reviewer's captures become the reference)

## Scope

- Scoped review links and anchored comments; Used in and readiness for board scopes; durable recovery; visual compare; selective restore; MCP equivalents.
- **Order changed 2026-12-05.** This item depended on [DG-540](/Roadmap/completed/DG-540-whiteboard-document-embeds/item.md) only because Used in needs consumers. Comments, scoped links, recovery, compare and restore need nothing from Stories or Documents. The part-level reference edge is defined in [DG-533](/Roadmap/completed/DG-533-whiteboard-asset-kind/item.md); this item reads it and proves Used in with edges seeded by the DB suite. Real consumers arrive as they are built: [DG-537](/Roadmap/completed/DG-537-whiteboard-asset-placement/item.md) writes placement edges, [DG-539](/Roadmap/completed/DG-539-whiteboard-walkthrough-story/item.md) Story scene edges, DG-540 Document embed edges, and DG-540 carries the browser proof that a real Document shows up. This item now depends on [DG-534](/Roadmap/completed/DG-534-whiteboard-canvas-editing/item.md) only and can run beside ink, media, placement and layouts.
- **Recovery boundary** (table in DG-534): DG-534 keeps edits through failures while the tab stays open. This item adds what does not exist anywhere in Atlas today: a durable store of unsaved edits, and selective restore.

## Dependencies

- [DG-534](/Roadmap/completed/DG-534-whiteboard-canvas-editing/item.md): objects, IDs, the save loop and its in-session recovery.
- Removed 2026-12-05: [DG-540](/Roadmap/completed/DG-540-whiteboard-document-embeds/item.md), which now depends on this item instead.

## Affected interfaces

Read on 2026-12-05.

- **Comment anchors, server:** `registerAnchorStrategy` in `server/managed/comment-anchors.mjs` (strategies `element`, `rect`, `story`, `entry` are registered at the end of the file; `readSource` knows doc, diagram, component and catalog entry). A new `whiteboard` strategy (object ID, frame ID, or a rectangle in board units, plus the last known box) and a whiteboard branch in `readSource`. `READER_COPY_KINDS` in `server/managed/comment-services.mjs`. Contract: `CommentAnchor` gains a member.
- **Comment anchors, client:** `MarkAnchor` in `src/comments/marks/types.ts`; `useAnchorGeometry`, `resolveAnchor`, `fractionsToSheetRect` in `src/comments/marks/use-anchor-geometry.ts`. This file imports the flow canvas and works in sheet fractions; the board needs a second geometry provider in board units behind the same hook result, so the comment panel and markers are reused unchanged. `diagramCommentMarksWalk`, `documentCommentMarksEveryViewWalk` and `assetCommentsWalk` must stay green.
- **Used in:** `SOURCE_KINDS` and `createUsedIn` in `server/managed/used-in-services.mjs`. Today it reads document-level edges only, skips unreadable sources without counting them, and its contract (`DocumentUsedIn`: `items`, `nextCursor`; `UsedInEntry.kind` enum) has neither a part filter nor an unreadable count. This item adds `part` to the query, `unreadableCount` to the answer and the whiteboard to the kinds. Story consumers have their own operation (`getStoryConsumers`), which already counts unreadable ones and is the model. `productUsedInWalk` must stay green.
- **Durable recovery:** nothing exists. `src/managed/editing/kept-edits.ts` writes to session storage at session end only. A new store `src/whiteboard/pending-edits.ts` on IndexedDB (proposal), keyed by person ID, board ID and base revision ID; written at most once a second while unsaved edits exist; deleted on a successful save, on discard and on sign-out.
- **Compare and restore:** `VisualTab` in `src/history/compare/visual-tab.tsx`, the per-kind preview in `src/history/compare/revision-preview.tsx`, `restoreRevision` in `compare-review.tsx` (whole revision only). The board adds a whiteboard preview with added, removed and changed objects marked, and a selective restore that writes a new revision through the ordinary save (no new server route): the client takes the chosen objects from the old revision and adds them to the head.
- **Scoped links:** the grammar of DG-533 in `src/routes/use-hash.ts`; effective access comes from the existing folder access preview (the `access` facade over MCP).
- **MCP:** the `comments` group's tools (anchor schema), the Used in read in `activity`, `whiteboard` verbs `link` and `restore`. Share emails are already an owner exclusion (family `sharing-emails`, 2026-10-11) and stay one.
- **Tests to add:** `scripts/tests/whiteboard-restore.test.mjs`, `whiteboard-pending-edits.test.mjs`, walk steps `whiteboardReviewWalk` and `whiteboardDurableRecoveryWalk`, DB suites `managed-whiteboard-comments` and `managed-whiteboard-used-in`.

## Ownership

experience-engineer; platform-engineer for links, Used in and MCP.

## Settled decisions

- Whiteboard is a first-class governed asset. Desktop and tablet get full editing; phones read, explore and present (owner 2026-12-05).
- Simultaneous editing stays in [DG-530](/Roadmap/DG-530-real-time-asset-collaboration/item.md); this item works for one author at a time with revision preconditions. Workshop facilitation is a separate question.
- Review and recovery cover scoped review links, anchored comments, Used in, lost-save recovery, compare and selective restore, with permissions enforced throughout (owner 2026-12-05).

## Proposed defaults

- Pending edits live in the browser's IndexedDB, never on the server; kept at most 14 days; one entry per board and person.
- Selective restore gives restored objects their original IDs when free, otherwise new IDs with every internal connector rebound; a connector to an object that no longer exists is restored unbound and reported.
- A comment on a drawn area stores the rectangle in board units; on an object, the object ID and its box at that time.
- Link spelling as proposed in DG-533.

## Open decisions

- None.

## Acceptance (pass/fail)

Shared cast and fixtures (defined once in the [delivery plan](/Roadmap/plans/2026-12-05-whiteboards-plan.md), "Fixtures and cast"): **Author** (edit on the board's folder), **Reader** (read on the board, no access to the restricted source), **Outsider** (no access to the folder), **Admin**; boards `wb-small` (12 objects, 2 frames), `wb-representative` (100 objects, 20 placements, 8 steps) and `wb-stress` (500 objects, 50 images).

| # | Fixture | Actor and access | Action | Observable result | Proof |
| --- | --- | --- | --- | --- | --- |
| R1 | `wb-small` | Author, Light | "Copy link here" on an object, a frame and a drawn area; open each link in a new page | The view centres on the target with a 2 s highlight; the link text matches the DG-533 grammar | Walk `whiteboardReviewWalk` |
| R2 | `wb-small` | Author | Open the share panel from a scoped link | "Who can open this" lists the effective audience before anything is sent | Walk |
| R3 ◆ | the R1 links | Outsider; signed-out visitor | Open each | Not-found page with no board title, no object text and no frame name in the page or its metadata | Walk and DB suite |
| R4 | `wb-small` | Reader at 390×844, Dark | Open a scoped link, "Add comment here", post | Lands at the place; the marker shows at the target; the thread is listed | Walk, phone part |
| R5 | a board with comments on an object, a frame and an area | Author | Move the object; delete the frame; reload | The object's marker moved with it; the frame's thread is listed as "Target removed" and its marker shows at the last location, dashed | Walk; DB suite `managed-whiteboard-comments` |
| R6 | same | Reader; Outsider; Reader's key | Read threads; post; resolve another person's thread | Reader reads and posts, cannot resolve others' unless the comment rules allow; Outsider gets not-found; MCP answers match | DB suite |
| R7 ◆ | `wb-small` with seeded edges: two readable consumers of frame F1, one consumer the viewer cannot read, one consumer of the whole board | Author; Reader | Used in for the board and for F1 | F1: two named, "1 more that you cannot open"; board: all four as counts allow; the unreadable one is never named, and its ID is in no response | DB suite `managed-whiteboard-used-in` |
| R8 | same | Author | Delete F1 | A readiness warning names the two readable live consumers before the delete is confirmed | Walk |
| R9 ◆ | `wb-small` | Author | Edit with every save failing (routed 500); reload the page; then in a second run, close the tab and reopen | The recovery prompt offers the edits with their time; "Restore my changes" brings back every edit; after saving, one revision and no prompt on the next open | Walk `whiteboardDurableRecoveryWalk` |
| R10 ◆ | the stored pending edits of R9 | a different author signed in on the same browser profile; the same author after losing edit access | Open the board | No prompt and no trace of the edits for the other author; the same author without edit access is offered only "Download a copy" and "Discard" | Walk; unit `whiteboard-pending-edits.test.mjs` |
| R11 ◆ | pending edits based on revision 3 while the head is revision 5 | Author | Open the board | The prompt says the board changed since; "Compare" opens the visual compare of the edits against the head; "Restore my changes" goes through the DG-534 conflict choice, never a silent overwrite | Walk |
| R12 | revision A with a group of three shapes and two internal connectors; revision B deletes the group; revision C adds a sticky | Author, keyboard only | History, compare A with head, select the removed group, "Restore selected" | The group and both connectors are back with their original IDs; the sticky of C is still there; one new revision | Unit `whiteboard-restore.test.mjs` and walk |
| R13 | same, with one original ID reused by a new object | Author's key | `whiteboard` verb `restore` with `validate` first | Diagnostics list the ID collision and the rebinding; the write stores the result once (repeat with the same retry key gives one revision) | DB suite `managed-mcp` |
| R14 | `wb-small` | Author's key; Reader's key | `link` for a scope; comment create, reply, resolve, reattach to a new target; Used in with `part` | `link` answers the URL and effective access; threads match the browser; Reader's forbidden actions refused | `managed-mcp.test.mjs`, DB suite |
| R15 | registry and contract | n/a | Run the contract test | No tool references an operation of the `sharing-emails` exclusion | `managed-contract.test.mjs` |
| R16 ◆ | `wb-small` | Reader posting a comment; Admin | The comment POST is held; Admin removes Reader's access; the POST is released | Refused; no thread created; the composer keeps the text and says "You no longer have access to this whiteboard." | Walk and DB suite |

- Bug-shaped checks (marked ◆) each carry fail-without-fix proof: revert only the non-test change, see the test fail, restore, see it pass; the READY message quotes both results.

Proof needed: unit (restore, pending-edit store), walk steps `whiteboardReviewWalk` and `whiteboardDurableRecoveryWalk` (desktop and phone), DB (links, comments, Used in access), MCP parity and negative tests, contract test.

## MCP slice

- **`whiteboard` verbs added:** `link` (`documentId`, `scope`; answers the URL and the effective audience summary) and `restore` (`documentId`, `fromRevisionId`, `ids`, `etag`, `expectedRevisionId`, optional `retryKey`; `validate: true` answers the dependency diagnostics without storing).
- **Comments group:** the anchor schema of the existing comment tools gains the whiteboard anchor (`object`, `frame` or `rect`); no new tool.
- **Used in:** the existing read gains `part` and answers `unreadableCount`.
- **Excluded:** sending share emails stays in the existing `sharing-emails` exclusion; no operation is added to it by this item.
- **Docs rows:** the two verbs, the anchor member and the Used in argument in `docs/managed-mcp.md`, regenerated.
- **Versions:** MCP contract next minor; API contract next minor (`CommentAnchor`, `DocumentUsedIn`).
- **Budget:** nothing in the default list. About 1,500 bytes in `whiteboards`, about 400 in `comments` (52,274 bytes today, no asserted ceiling).

## Interaction specification

Tokens, components, save states and the base keyboard map are those of [DG-534](/Roadmap/completed/DG-534-whiteboard-canvas-editing/item.md); only what this item adds is written here. Every transition is instant under reduced motion.

No mock exists for this item. The states below are the specification; the craft reviewer's captures in both themes become the reference.

**Copy link here and Add comment here:** entries of the quick menu on an object, a frame, a selection and empty canvas (an area: the entry "Comment on an area" arms a crosshair and a drag draws the rectangle). "Copy link here" copies and shows the toast "Link copied". Opening a scoped link animates to the target over `--t-slow` and pulses a 2 px accent outline twice (no pulse under reduced motion: a steady outline for 2 seconds).

**Comment markers:** the existing comment pin at the target's top right corner; an area comment shows its rectangle as a 1 px dashed accent outline while its thread is open. A marker whose target was removed is dashed and muted, at the last location, with the tooltip "The commented item was removed." Markers scale with neither zoom nor theme. Keyboard: the existing comment keys (`useCommentKeys`); Enter on a marker opens its thread, and opening a thread from the panel moves the view to its marker.

**Sharing a place:** the share panel shows "Who can open this" with the effective audience and, when the link's audience is narrower than the board's, "People without access to this whiteboard will not see it."

**Used in:** in the Properties of a frame, layout or step, a line "Used in 2 places" opens a list of consumer names with kind icons; unreadable ones as "1 more that you cannot open". Deleting or retargeting a used scope asks: "This frame is shown in 2 places. They will show a missing-target note until they are updated." with "Delete anyway" and "Cancel".

**Recovery prompt:** on opening a board with stored unsaved edits, a banner above the canvas (not a blocking dialog): "You have unsaved changes from {time}." with "Restore my changes", "Compare" and "Discard". When the board changed meanwhile, the first line adds "This whiteboard has changed since then." The board below shows the saved head until the author chooses. Discard asks once: "Discard your unsaved changes? This cannot be undone."

**Compare and restore:** History opens the existing compare view with the board preview. Added objects carry a green outline, removed ones a red dashed outline at their old place, changed ones an amber outline; a legend names the three with icons as well as colors. Removed objects are selectable (click, or Tab through them in outline order); "Restore selected" is enabled with a selection and shows the count. After restore the toast reads "{n} items restored" with "Undo".

**States:** read-only readers get links and comments (as their rights allow) but no recovery and no restore; a phone gets links, comments and reading the Used in list; restore and compare are desktop and tablet.

**Exact wording:** "Copy link here", "Add comment here", "Comment on an area", "Link copied", "The commented item was removed.", "Target removed", "Who can open this", "People without access to this whiteboard will not see it.", "Used in {n} places", "{n} more that you cannot open", "You have unsaved changes from {time}.", "This whiteboard has changed since then.", "Restore my changes", "Compare", "Discard", "Discard your unsaved changes? This cannot be undone.", "Restore selected", "{n} items restored", "You no longer have access to this whiteboard."

## Visual states

- No mock exists for review, recovery or compare. The interaction specification above describes every state; the craft review milestone captures each in Light and Dark and those captures become the reference for later changes.

## Test / gate

`pnpm gate` while building, plus the database suites (`pnpm gate --db` or one named suite) and the walk steps (`pnpm gate --walk -- --only <step>`) the change reaches. When MCP tools, guides or skills change: `pnpm mcp:reference --check`, `scripts/tests/managed-contract.test.mjs`, `scripts/tests/managed-authoring-capabilities.test.mjs` and `scripts/tests/managed-mcp-guide-size.test.mjs`. `pnpm words:check` before READY. The full proof runs once, on merged main, by the test supervisor.

## Linked research

- [RS-40](/Research/RS-40-atlas-whiteboards/topic.md)
- RS-40 outputs: [Whiteboard concept](/Research/RS-40-atlas-whiteboards/outputs/2026-12-04-whiteboard-concept.md), [MCP concept](/Research/RS-40-atlas-whiteboards/outputs/2026-12-05-whiteboard-mcp.md)
