---
type: "Research Output"
title: "Whiteboard editor launch acceptance"
description: "Release criteria for fast, precise, recoverable Whiteboard editing on desktop and tablet, with paired task benchmarks and hosted browser proof."
tags: ["research", "output", "RS-40"]
timestamp: "2026-12-04T23:19:22Z"
status: "review"
---

# Whiteboard editor launch acceptance

## Launch outcome

One author can open a board and reliably capture, connect, arrange and revise content
without waiting for source previews or saves. Make speed, placement accuracy and
recovery acceptance criteria of the first release. The
[shared real-time collaboration roadmap](/Roadmap/DG-530-real-time-asset-collaboration/item.md)
owns simultaneous editing across Atlas asset kinds.

## Build around the frequent edits

| Workflow | Required behavior in the hosted editor |
| --- | --- |
| Capture notes and images | A new sticky starts with its caret ready to type. Paste an image or text at the intended board-space point and keep typing or moving objects while an image uploads. Paste as stickies previews the number and order of notes before one commit. Plain paste stays editable text. |
| Draw a short flow | One **Add connected item** command adds a labeled shape or note and binds it to the source. Focus the new label immediately. Direction, route and attachment are previewed. Moving or resizing a bound object keeps the connector attached. Undo restores the entire operation. |
| Select and arrange | Click, box and keyboard selection agree on item membership. Align, distribute, snap and tidy preview the exact final coordinates and affected scope. Locked or out-of-scope objects stay in place and the UI explains exclusions. One undo restores the previous selection edit without undoing other work. |
| Make precise corrections | Coordinates and sizes use board units in Properties. Check snap to grid, object edges, centers, equal gaps and guides at different zoom levels. Preserve the last displayed preview on release. Support cancellation, temporary snap bypass and a keyboard alternative. |
| Keep editing across slow work | Use local feedback during gestures. Load media and governed preview content independently into fixed-size containers. Saving, late previews and camera movement preserve the current caret, selection and geometry. An upload or save failure has a retry path. |
| Recover the current draft | After a failed save or a conflicting revision, reopen the authorized author's recoverable edits and compare them with the current head. Retry safely or reapply the intended change. Exercise duplicate responses, lost acknowledgments, undo and redo. Recover all eligible edits acknowledged by the editor. |

Start with Atlas's existing shell, picker, canvas primitives, layout geometry and
revision services. Keep shared commands for pointer, keyboard and MCP equivalents.
If the editor study shows recurring failures on the same tasks after focused fixes,
compare a rendering or interaction alternative using the same fixture and proof.
Run the interaction study before choosing the production editor foundation.

## Proof fixtures and initial targets

The performance values below are proposed study targets. Run the baseline on a named
60 Hz desktop and a named physical tablet. Record device, browser, viewport, refresh
rate, release revision and hosted network conditions. Set the release thresholds from
that evidence before expanding the feature set. Measure normal editing through the
hosted app with its real persistence and asset resolver.

| Check | Proposed target and method |
| --- | --- |
| Representative board | 100 objects, 20 governed asset placements and eight walkthrough steps. On a signed-in board open with cold board data, record p95 time from navigation to a working canvas. Initial target ≤ 2 seconds at a documented 50 ms round trip. Prove the board can select, type and begin a drag while the previews load. Initial p95 interval between presented frames ≤ 20 ms during active gestures on the 60 Hz targets. |
| Stress board | 500 objects including 50 images, connectors, grouped items, mixed styles and a set of governed previews. Trace pan, zoom, drag, resize and selection of many objects while previews arrive. Initial p95 interval between presented frames ≤ 33 ms during active gestures on the named devices. Track the worst pauses as well. |
| Discrete feedback | Press a key to type, insert a connected object, or undo and record input to first visible feedback. Initial p95 ≤ 50 ms on the representative board, including a run with uploads and saves in flight. Record remote completion separately. |
| Precision | On both sides of the board origin at 25%, 100% and 400% zoom, verify the release matches the displayed snap target. Compare typed and pointer geometry, lock and aspect overflow behavior, and edge cases with adjacent snap candidates. Assert unchanged bindings and exact before and after coordinates through undo, redo and reload. |
| Recovery | Inject a failed upload, a failed save, a stale save, and a lost response to a committed save in separate runs. Show the failure and the recovery choice, then verify zero lost edits, duplicate items or duplicate uploads. Confirm the exact saved revision after retry and reload. |
| First-use task speed | In a paired, counterbalanced study, ask at least five people to create a connected flow, paste ten notes and two images, tidy a selection, correct one connector, undo a group move and reopen the saved board. Run equivalent tasks with a mature comparison editor under equivalent input conditions. Initial targets are at least 80% completing each task unassisted and a median end-to-end time at most 110% of the comparison. Record failed attempts and wrong placements as well as time. Treat the small study as formative. |

Use browser automation for repeatable commands, coordinates, history, fault cases and
desktop timings. Use real touch and pen for the tablet run and actual system clipboard
content for paste tests. Report how many repetitions feed the percentiles and preserve
the traces with the tested fixture. Reuse the hosted browser and performance harnesses
where they measure the same event. Demonstrate that a deliberate delay or placement
regression makes its check fail.

Before release, rerun on the integrated hosted build. Require passing correctness and
recovery checks, measured budgets on both target devices, and successful user tasks.
Review visual polish and measured regressions on the same fixture so a dense or slow
board cannot pass on a small demo alone.

# Citations

- [Whiteboard product concept](2026-12-04-whiteboard-concept.md),
  [interaction concept](2026-12-04-whiteboard-interaction-concept.md) and
  [media and precision](2026-12-04-whiteboard-media-and-precision.md).
- [Managed workload and browser performance budgets](/Roadmap/DG-62-performance-harness/item.md)
  and [Atlas testing workflow](../../../../docs/testing.md).
- [Real-time collaboration across Atlas assets](/Roadmap/DG-530-real-time-asset-collaboration/item.md).
