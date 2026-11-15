---
type: "Roadmap Item"
title: "Comments on diagrams: pins, panel and composer"
description: "Diagrams and components show numbered comment pins on elements, areas and story steps, a quiet Comments toggle in the view group, and a docked Comments panel with filters, hover-to-focus, thread view and a composer with modes and mentions."
tags: ["roadmap", "DG-207"]
timestamp: "2026-10-27T16:35:21Z"
status: "done"
---

# Comments on diagrams: pins, panel and composer

## Goal

People comment on diagrams in view mode: numbered amber pins on nodes, flows, zones, marked areas and story steps; a Comments toggle and panel with filters and a thread view; a composer with Comment and Question modes and mentions; deep links that open a thread; and the shared comment client and components that the document, Reviews and parity items reuse.

## Why it matters

This is the first visible comment surface and the one the owner's plan leads with (§2, criterion 1 of §8). It also builds the client model every later comment surface reuses.

## Problem

Plan §2.1 to §2.4, §6 and §7 (`.review/comments/PLAN-comments.md`) specify pins (numbered in reading order, 24 px clusters with a count, hidden when the toggle is off, grey when resolved), anchors (`element`, `rect` for a marked area, `story` for a step), a right-side panel that shares the slot with Details (Open, Resolved, All; Mine, Mentions; sort by position or recent; hover a card to focus its anchor), a thread view (Resolve, Reopen, Edit, Delete, Copy link, Mute), a composer (mentions with keyboard, Markdown subset, picture, Ctrl+Enter), the keyboard shortcuts C and Shift+C, and a "on v3" pill for threads made on an earlier publication. Owner decisions (§11): rows 2 (Question mode: pill "Question", resolve reads "Answered"), 3 (publication pill), 6 (orphaned threads in a panel section with Re-attach), 9 (no via-MCP badge). Prototype: comments prototype scene 1, "Diagram: pins on nodes, flows and zones".

## Design

- Shared client in `src/comments/`: `model.ts` (types matching [DG-203](../DG-203-comments-core/item.md)'s routes), `client.ts`, `store.ts` (threads per asset; polls every 20 seconds while the panel is open or pins are shown; no realtime), `deep-link.ts` (`#comment=<threadId>` opens the asset, the panel and the thread, and focuses the anchor).
- Shared components: `comments-panel.tsx`, `thread-card.tsx`, `thread-view.tsx`, `comment-composer.tsx` (modes are pluggable; this item ships Comment and Question; [DG-209](../DG-209-comment-suggestions/item.md) adds Suggest for documents), `comments-toggle.tsx`, `comment-pin.tsx`.
- Diagram surface: `diagram-comments.tsx` mounts pins in the canvas overlay layer; `use-anchor-geometry.ts` maps `element`, `rect` and `story` anchors to screen positions through pan and zoom in both the technical and the visual lens.
- Entry points: the Add comment action registered in [DG-206](../DG-206-canvas-text-context-menu/item.md)'s registry (on an element, a marquee or a story step); C toggles comment mode (the next click on an element or a drag opens the composer there); Shift+C comments on the current selection.
- The panel's Orphaned section lists threads whose element is gone, with Re-attach (pick an element; calls the re-attach route).
- The toggle state persists per person in local settings. The default is on when an asset has open threads (plan §6).
- Pin colour uses an amber token from brand-ui; see Decisions needed.

## Design update 2026-10-24: hand-drawn marks replace pins

The owner replaced numbered comment pins with hand-drawn marks on 2026-10-24. The UI contract is the marker prototype `.review/comments/atlas-marker-concept.html` (kept on the owner's machine and ignored by git, so cited as text; a light-theme board). Where this item says pin, read mark plus chip.

- A thread is drawn as a mark in its author's marker ink, beside a chip: avatar ringed in the author's ink, name, age, a hand-written number and the first line of the comment (two-line clamp). There are no numbered teardrop pins.
- Mark kinds: text range, a wide highlighter stroke (multiply blend, about 55 % opacity, slight wobble, 6 to 8 px overshoot per line); short passage, a pen underline; block, section or lead, a bracket in the margin; diagram area or free rectangle, a two-pass sketched frame hugging the element box with about 6 px slack; point target (node, flow, badge, chart bar), a curved pen arrow from the chip stopping about 4 px short, or a circle for small targets (flow label, value label); chart category, a bracket under the bars.
- Colour is the author: six marker inks, assigned per person and stable across assets (stored server side by [DG-203](../DG-203-comments-core/item.md)). Dark theme derives its variants from the same six inks with lifted luminance; both themes are tested. This supersedes the single amber or warning-token colour.
- States: rest (highlighter 55 %, pen 90 %); hover or focus (chip lifts, ink to 100 % with a second pass, other marks dim to 30 %); open (chip expands to the full first comment with Reply and Resolve); cluster (chips closer than 24 px collapse into an avatar stack with a count, marks stay drawn); resolved (pencil grey at 35 %, strike-through in the chip, hidden unless the Resolved filter is on).
- Marks are generated from the anchor geometry with a seeded jitter (seed = thread id), so they are identical across renders and recomputed on every layout change; nothing is stored as pixels.
- Components: `CommentMark` (an SVG overlay per surface) and `CommentChip` replace `CommentPin`. The rough-path generator lives in `src/comments/rough.ts` (highlight, underline, bracket, frame, arrow, circle; seeded jitter; Catmull-Rom for curves, straight segments for frames), ported from the prototype's reference script rather than rewritten. Host adapters supply geometry only and never draw. Chip placement is a layout step per surface. `data-thread` links chip, mark and panel card for hover-to-focus.
- The Comments panel, context menu, composer modes and toggle stay as specified in the plan; only the on-asset representation changes. The panel's anchor glyphs match the mark kinds (highlight, underline, bracket, frame, arrow, circle).
- Diagram surface: the adapter supplies the element box, the rectangle, or the flow-label box. Chips sit in whitespace (top and bottom gutters) and connect to their target with the arrow or a leader. Nodes, flows and badges take an arrow; zones and marked areas take a frame; flow labels take a circle.
- Files: `src/comments/comment-mark.tsx`, `src/comments/comment-chip.tsx` and `src/comments/rough.ts` replace `src/comments/comment-pin.tsx`; the canvas overlay mounts the mark layer instead of a pin layer.
- Added acceptance (browser proof): a zone comment renders a frame that stays attached after switching lens and layout direction; marks and chips are identical after a reload; hovering a panel card raises its mark to 100 % and dims the others; resolved marks are grey and hidden under the Open filter.

## Acceptance criteria

Checked in the hosted browser proof with two test sign-ins unless stated otherwise.

- A Reader right-clicks a node in view mode, chooses Add comment, writes "Is this the prod endpoint? @Owner" and posts with Ctrl+Enter; pin 1 appears on the node in both lenses and stays on it while panning, zooming and changing layout direction (plan §8 criterion 1). The toolbar shows only the quiet icon toggle, no primary comment button.
- The owner opens the asset, sees pin 1 within 20 seconds, replies and resolves; the pin turns grey, and the thread moves to Resolved.
- Dragging a rectangle and choosing Add comment creates a `rect` thread whose pin sits at the area's corner; a thread on a story step shows while that step is playing.
- Three threads on nodes 10 px apart show as one cluster with the count 3; clicking it opens the panel filtered to them.
- Hovering a card focuses its anchor on the canvas; Copy link on a thread opens the same thread when pasted in a fresh tab.
- C enters comment mode and Escape leaves it without closing anything else; Shift+C on a selected node opens the composer there; the keyboard path C, Shift+C, Tab to an element, Enter opens the composer (plan §8 criterion 6).
- A Question thread shows the pill "Question" and its resolve button reads "Answered".
- A thread made on publication v1 shows "on v1" when the asset is at v2. A thread on a deleted node appears under Orphaned and can be re-attached.
- Turning the toggle off hides every pin and the panel; the choice survives a reload.
- The screen reader name of a pin is "Comment 2 by <name>, open" and the panel is a labelled region (accessibility tree assertion, plan §8 criterion 6).
- A Reader sees no Resolve control on another person's thread (plan §8 criterion 5, UI half).

## Milestones

- [x] Shared client, store, polling and deep link.
- [x] Panel, thread card, thread view and composer with Comment and Question modes, mentions and picture upload.
- [x] Diagram pins, clustering and anchor geometry in both lenses; marquee and story anchors.
- [x] Entry points: context action, C and Shift+C, toggle with persisted state.
- [x] Orphaned section with Re-attach; publication pill.
- [x] Browser proof steps; keyboard document updated.

## Files to touch

New (owned by this item):

- `src/comments/model.ts`, `src/comments/client.ts`, `src/comments/store.ts`, `src/comments/deep-link.ts`
- `src/comments/comments-panel.tsx`, `src/comments/thread-card.tsx`, `src/comments/thread-view.tsx`, `src/comments/comment-composer.tsx`, `src/comments/comments-toggle.tsx`, `src/comments/comment-pin.tsx`
- `src/comments/diagram-comments.tsx`, `src/comments/use-anchor-geometry.ts`
- `scripts/tests/comments-store.test.mjs`

Changed:

- [canvas-overlays.tsx](../../../../src/interaction/canvas-overlays.tsx) and [visual-canvas-pane.tsx](../../../../src/panes/visual-canvas-pane.tsx): mount the pin layer.
- [interaction-controls.tsx](../../../../src/interaction/interaction-controls.tsx): the Comments toggle.
- [keymap.ts](../../../../src/shell/keymap.ts) and [keyboard.md](../../../../docs/keyboard.md): C and Shift+C.

Shared (additive): [managed-e2e-browser.mjs](../../../../scripts/tests/managed-e2e-browser.mjs).

Source areas: `src/comments`, `src/interaction`, `src/panes`, `src/shell`, `docs`.

## Dependencies

[DG-203](../DG-203-comments-core/item.md) (routes), [DG-206](../DG-206-canvas-text-context-menu/item.md) (context menu registry).

## Parallel work

- [DG-186](../DG-186-overlay-layers-escape-contract/item.md): blocked-by. The panel and comment mode must follow its layer and Escape contract.
- [DG-190](../DG-190-details-panel-loader-timeouts/item.md): blocked-by. The Comments panel shares the right-side slot with the Details panel that DG-190 rebuilds; build on its panel shell and loader.
- [DG-192](../DG-192-workspace-command-palette/item.md): blocked-by for [keymap.ts](../../../../src/shell/keymap.ts), which it changes for the palette shortcuts; must rebase on [keyboard.md](../../../../docs/keyboard.md).
- [DG-194](../DG-194-bubble-and-node-toolbars/item.md): independent files; its node toolbar may later add a Comment button, which is not part of this item.
- Independent of every other item in DG-186 to DG-202.

## Gates

- `pnpm check`, `pnpm format:check`.
- The hosted browser proof (CI job `managed-e2e`) with the steps above; affected browser flows for both lenses and presentation mode, light and dark.

## Out of scope

Comments on documents ([DG-208](../DG-208-document-comments/item.md)), suggestions ([DG-209](../DG-209-comment-suggestions/item.md)), notifications ([DG-210](../DG-210-comment-notifications/item.md)), catalog, image and presentation surfaces ([DG-218](../../DG-218-collaboration-parity-proof/item.md)); suggested changes on diagrams (owner decision 2026-10-24: a later item). Plan-wide exclusions: no realtime sync (polling only); no comments in exports or in the published interactive HTML (decision 10); no audit or GDPR screens (decision 11); no visible "via MCP" badge (decision 9).

## Decisions needed

- Open: which brand-ui token is the comment amber (plan §10 question 7). The prototype uses a raw amber; Atlas allows only tokens. Default if the owner does not choose: the brand-ui warning token, with a contrast check in both themes.
- Decided 2026-10-24 by the owner: diagrams get Comment and Question only in v1; Suggest a change is documents-only.

## Linked research

- [RS-17](../../../Research/RS-17-collaboration-comments-history-reviews-views/topic.md), Collaboration: comments, history, reviews, views.
