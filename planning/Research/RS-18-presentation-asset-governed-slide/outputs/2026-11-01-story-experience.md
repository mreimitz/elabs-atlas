---
type: "Source Reference"
title: "Atlas story experience — unified creator, presenter and audience study"
description: "Interactive review prototype connecting a story brief, three audience routes, narrative outline, sample asset library, actual brand-ui flow canvas, focused scene work, rehearsal, a separate audience window, independent exploration and local follow-up preview."
resource: "2026-11-01-story-experience.html"
tags: ["research", "RS-18", "source"]
timestamp: "2026-11-01T09:42:00Z"
status: "captured"
---

# Atlas story experience — interactive study

Open [the unified study](2026-11-01-story-experience.html). Read the companion
[experience and motion design](2026-11-01-story-experience-design.md) for proposed product behavior,
remaining design work and the handoff to existing roadmap items.

## Purpose

This is the primary end-to-end experience review surface. The same in-memory story drives the
brief, outline, asset binding, map, scene editor, presenter and reader. Three prepared routes
serve business, technical and leadership conversations without duplicating scene content.

Earlier studies remain useful for specific interactions this study does not reimplement: detailed
connected insertion and drag reorder in [Story Studio](2026-10-31-story-studio.md), reusable-instance
inputs and publication notification in [the reuse study](2026-10-31-story-authoring-study.md).
This study does not silently supersede their documented requirements or the later owner decisions.

## Recommended review: a complete conversation

1. **Define the story.** Change its title, audience, outcome and takeaway. Inspect the three
   audience route previews. Open the external-assistant brief; it uses your inputs and explains
   that no model is called here.
2. **Shape the narrative.** Change a moment's title, switch audience routes and observe the same
   changed scene. Reorder with Move earlier/later; Undo restores the route. Add a new moment and
   define its message before finding support.
3. **Connect the evidence.** Select a narrative moment, search the sample library, and attach an
   asset. Return to the outline to inspect its source binding. The picker holds the destination
   context so the creator understands which point is being supported.
4. **Compose the scenes.** Explore the actual branded flow canvas. Select a scene, open it and
   edit its message/explanation. Preview its attention beats. Change its entrance preset and
   scene transition. Shared content opens as inspect-only. Arrange map cards without changing
   the route; narrative reorder remains in the outline.
5. **Prepare.** Choose a route and review the sample demo fallback. Rehearse or preview as reader.
6. **Present.** Open the separate audience window. Inspect a topic through Find a topic; the
   audience stays on its current scene. Show the architecture, select Context, enter the trust
   detail, and return. The origin focus is restored. Pause/resume the audience intentionally.
7. **Demonstrate.** Select a region in the invented local demo; switch to the prepared fallback.
   This is native sample state, not a remote website or actual iframe synchronization.
8. **Follow up.** End, review what was covered, select moments and preview the resulting sequence.
   No share link, publication, storage or external message is created.
9. **Explore independently.** Open Explore, choose another audience route or enter a topic, read
   its explanation and return from optional depth. Try phone width and both themes.

## Construction

Uses installed Atlas/brand-ui flow components through `src/compat/flow`: CanvasShell, FlowNodeCard,
FlowPort, FlowEdgePath, FlowEdgeLabel, ReactFlowProvider and ZoomControls. Shared Button and Dialog
components supply actions, modal focus and dismissal. Installed organization themes and bundled Source
Sans 3 supply semantic roles and typography. The original signal artwork and diagram shapes are
illustrative. There are no downloaded vendor assets and no added dependencies.

The opening/closing use a governed dark sample surface independent of workspace theme. Other
scenes inherit the workspace theme. The same React stage composition is used by editor, presenter,
audience window and reader. It is deliberately a sample renderer: the production slide compiler,
Atlas-native diagram renderer and hosted contracts are not invoked.

The second window uses a same-origin browser channel carrying sample state. Serve the HTML over
localhost for that interaction; a file URL is not the review environment for cross-window behavior.
All story edits and progress reset on reload. The study contains no personal information or real
workspace assets. Its sample content is not a factual claim about a customer or product deployment.

## Exact proof boundary

| Implemented in this local artifact | Still design or product work |
| --- | --- |
| Editable brief and exportable assistant brief | Actual external-assistant integration, asset retrieval or AI drafting |
| Three route configurations sharing scenes; outline editing, insertion, reorder and Undo | General route creation, source-preserving operations, persistence, collaborative conflict handling |
| Sample asset search, empty-result recovery and scene binding | Hosted Explorer, permission-aware suggestions, live source resolution, unsupported asset errors |
| Actual branded flow map, spatial drag, shared-section expansion and inspection | Full nested section frames, reconnect gestures, boundary-aware drag reorder and semantic zoom |
| Local heading/message/explanation/notes editing; sample reveal strip and presets | Granular object selection/grouping/positioning, per-object timing, region layout remapping, governed slide renderer |
| Appear/slide-up/grow on sample reveal groups; incoming fade/immediate | Crossfade ownership, slide/zoom, matching-object interpolation, a complete animation editor |
| Presenter notes, next action, topic inspection, deliberate show, nested returns, pause and elapsed timer | Hosted player, keyboard contract for every asset, conference-tool proof and full-screen interaction design |
| Separate audience window with native sample synchronization | Native Atlas adapters, reconnect/lost-window recovery, auth/revocation, external frame steering |
| Local invented demo and prepared text fallback | Actual remote demo, uploaded/external video, media captions and provider lifecycle |
| Audience Home, routes, direct topics, explanations and in-tab navigation | Full phone diagram inspection, verified accessibility, publication and permissions |
| Selected follow-up sequence preview from visited scenes | Saving/publishing follow-up, recipient access checks and sharing |

Undo covers structural sample operations; text fields retain edits through view changes but do not
implement a complete production text-edit history. Asset associations are sample identifiers;
“live” communicates the proposed reference relationship, not a network-backed update in the study.
The fallback readiness marker is a local review action, not verification of a remote website.

## Review evidence

[Verification and critique](../notes/2026-11-01-story-experience-review.md) records exercised flows,
visual inspection and remaining gaps. Automated checks demonstrate the study's mechanics. No
creator or audience usability sessions have been conducted, and no production readiness is claimed.

# Citations

- [Experience design](2026-11-01-story-experience-design.md).
- [Local verification and critique](../notes/2026-11-01-story-experience-review.md).
- [Confirmed owner decisions](2026-10-31-storytelling-decision-register.md).
