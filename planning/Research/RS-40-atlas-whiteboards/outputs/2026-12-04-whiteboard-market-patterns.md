---
type: "Research Output"
title: "Whiteboard market patterns and implications for Atlas"
description: "A comparison of documented whiteboard capabilities across authoring, imported media, structured work, guided presentation, review and reuse."
tags: ["research", "output", "RS-40"]
timestamp: "2026-12-04T23:19:22Z"
status: "review"
---

# Whiteboard market patterns and implications for Atlas

## What the comparison found

Eleven additional products illustrate the range from sketching and spatial notes to live
facilitation, formal review and artifact reuse. The research uses first-party help,
released-behavior descriptions and an open format specification. It is a qualitative
capability comparison. Packaging can vary, and hands-on usability and speed are open
questions. Identifiable sources and a product-by-product matrix belong in ignored local
evidence.

Basic editing quality is the entry condition for a team board. For Atlas, the interesting
product claim is the complete workflow: use authoritative assets on the canvas, put the
composition through review, and carry its authored steps into a separate, mixed-asset Story.
Leading tools already offer individual pieces of that workflow, including formal approval
and board presentation. How well the complete sequence works is what Atlas needs to prove.

## Documented patterns

| Capability | What products offer | Implication for Atlas |
| --- | --- | --- |
| Quick drawing and correction | Connected shape insertion, connector rerouting, keyboard flowcharts, optional ink-to-shape, straight-line rulers, annotation and zoom-to-item. Some editors import diagram text as editable objects or reuse saved shape libraries. | The compact toolset is viable if repetitive actions stay quick. Compare one-action connected insertion and the speed of undoing or correcting a connection. Treat the board as a composition surface that can reference full technical diagrams. |
| Paste and arrange | Rich clipboard input, image drops, copy of design objects, table or notes from pasted cells, fit and crop, note grids and selection-level equal spacing. Some tools reflow frame contents persistently as items are added. | Test paste intent with everyday documents and screenshots. Prototype a visible, undoable selection cleanup action before committing to persistent layout containers. |
| Collect and reuse assets | File and media cards, source subranges such as headings, card replacement, live components shared across work surfaces, board previews inside docs and private embeds. Some products include scans, videos or slide documents. | Make readable Atlas document excerpts and explicit source opening easy. Preserve a tile's placement when its source changes, and clarify live, approved and unavailable states. Consider additional media types based on what users bring to real reviews. |
| Find and present | Searchable outlines, shareable object links, saved camera views, ordered frames, live audience following, content reveal and scene or section PDF. Some products let authors create several presentations from one board. | Capture a board-space area or target an item, with a durable identity for either step. When a step targets an item, fit its position in the selected revision. Test desktop and portrait layouts with narration. Preserve the one-route launch scope and measure demand for separate routes. |
| Get feedback and approve | Anchored comments, mentions, task status, visual history, compare and restore, approval requests and exports of approved boards. One suite's enterprise repository add-on documents a formal compare, approve and publish flow for board assets. | Keep Atlas's ordinary review pipeline. An optional review entry point focused on a frame or item is a stronger candidate than adding general task management. Verify that review, approved view and Story use a consistent reference resolution policy. |
| Facilitate a workshop | Presence, shared timers, voting, private contribution and reveal, facilitator-only locks and tools, participant summon, breakout boards, and activities with structured results. | The owner selected prepared reviews and presentations. The [Atlas-wide collaboration roadmap](/Roadmap/DG-530-real-time-asset-collaboration/item.md) covers simultaneous editing. Workshop facilitation activities are a separate product question. |
| Handoff and portability | Whole-board or selection images, section PDF exports, editable board import from other products, open formats for spatial notes, and in some products agent-driven edits with attributed history. | Keep the exact board source and durable IDs. Maintain readable Story PDF output. Evaluate generic editable exchange separately from backup and lossless Atlas restoration. Cross-tool mappings need a clear outcome for confidential references and unsupported objects. |

## Ideas added to the Whiteboard plan

1. **Add connected item** supports quick structured drawing. Show it on selection where it
   helps, create and focus a labeled shape or sticky at a sensible distance, and bind it
   in the same undoable action. Let keyboard users choose a direction and type immediately.
2. **Paste as stickies** supports multiline capture. Keep ordinary paste as
   editable text. Offer an explicit conversion preview for one note per meaningful line
   or tabular cell. Preserve content and order, and undo as one action.
3. **Tidy selection** provides a preview of first-pass arrangement. Preview a row, column or
   grid and a spacing value for the selected items. Press Apply to rearrange only those
   items. Keep original references, frame membership and connector identities. Persistent
   auto-layout is a separate choice when repeated layout is a real need.
## Related ideas for later study

- **Present from here** makes a frame or saved viewpoint immediately useful. The
   interaction concept already proposes preview from the selected step. Test a short path
   from a selected frame to that preview, and preserve orientation when jumping into a
   larger Story or returning from a source.
- **Link to the review area** is a candidate for asynchronous work. A reviewer lands
   at an object, frame or step through a stable link in an authorized revision. Opening the
   referenced source and returning preserves the current board location. An authored comment
   anchor should stay useful when the target moves or is removed.

The owner approved adding the three authoring ideas to the Whiteboard plan. The first
editor study exercises them together. The planned Tidy command uses explicit preview and
Apply. Persistent containers are an option for future workflows that need automatic reflow.

## Comparison task

Use the [editor launch criteria](2026-12-05-whiteboard-editor-acceptance.md)
for the paired comparison on basic editing and the measured launch checks.
Use the journey below to prove the Atlas review and Story handoff.

Start from a blank board. Draw a short flow, paste ten notes and two screenshots,
tidy a selection, place two source assets and focus a document excerpt. Capture three
presentation stops, then navigate them across desktop and portrait views. Add a review
comment and move its target. Where available, approve the composition, update a source,
and reopen both the approved and live versions as two readers with different source access.

For Atlas, the final step is to open the same board in a Story with slides before and after it.
The Story must advance through all board steps and respect the selected board revision and
source permissions. The approved route should keep its reviewed references, and the live
route can indicate an update. Record action count, incorrect placements, unintended
layout shifts, clipping on smaller screens, and whether the user can tell what was approved.

# Citations

- [Whiteboard product concept](./2026-12-04-whiteboard-concept.md).
- [Editor and reader interaction concept](./2026-12-04-whiteboard-interaction-concept.md).
- [Media and precision concept](./2026-12-04-whiteboard-media-and-precision.md).
- [Atlas product policies](../../../../PRODUCT.md) and
  [managed revision and Story contracts](../../../../docs/managed-platform-contract.md).
- Primary external product and format documentation reviewed on 2026-12-04. The named
  comparison and source links are retained in ignored local evidence.
