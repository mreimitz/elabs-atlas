---
type: "Source Reference"
title: "Story authoring — actual brand-ui flow interaction study"
description: "Local concept study using Atlas's installed flow components to illustrate focused editing, live sequence reuse and an authored audience opening."
resource: "2026-10-31-story-authoring-study.html"
tags: ["research", "RS-18", "source"]
timestamp: "2026-10-31T10:40:24Z"
status: "captured"
---

# Story authoring interaction study

**Second iteration.** The [Story Studio study](2026-10-31-story-studio.md) is the latest authoring
review surface, including actual expandable sections, insertion, asset browsing and drag reorder.
This second iteration remains useful for Home and the publication-notification simulation.

Open [the study](2026-10-31-story-authoring-study.html). It supplements the
[authoring and reuse concept](2026-10-31-story-authoring-and-reuse.md).

## Provenance

Created for this research review, using sample content and the installed Atlas dependencies.
The canvas uses the real brand-ui `CanvasShell`, `FlowNode`, `FlowEdge`, `ZoomControls` and
`ReactFlowProvider` through Atlas's stable flow import. Buttons and the reuse dialog use the
installed UI package. The installed organization light/dark themes supply semantic colours. Bundled
components are version 6.0.0 in this checkout. No package install or product source edit was made.
The HTML is bundled into a standalone local artifact; no external resources are needed.

## Review journeys

1. Select the introduction and **Open scene**. Edit its title and key message. The focused view
   updates immediately. Return to the story and inspect the same node, or drag it on the canvas.
2. **Reuse sequence** shows the sample published Platform essentials section. Set an audience
   name, inspect the entry and Done exit, then insert it between the introduction and conclusion.
   One live sequence node appears; its internal scenes are not duplicated into the consumer.
3. **Inspect sequence** reveals its overview, architecture, optional security detail and demo.
   **Inspect shared slide** shows source-owned content read-only and a declared audience input
   that remains editable for this instance.
4. **Simulate source publication** changes sample shared content and emits a notification. There
   is no Apply/Adopt step. This is in-memory simulation, not an Atlas publication operation.
5. **Audience preview** opens an authored Home with a guided start and three topic destinations.
   Open Architecture, explore Security, return to Architecture and then return to topics.
6. Follow the guided route to see the edited local slide. Switch Present/Explore to inspect the
   notes treatment. This study exposes all data in its source; it proves no note confidentiality.
7. Inspect light/dark and a narrow viewport. The Outline supplies a compact selection alternative.

## Proof boundary

Implemented locally: actual branded flow pan/zoom/drag/select, focused sample title/message/notes
editing, preserved node position across view changes, a branded reference-insertion dialog,
collapsed sequence inspection, source/instance editing distinction, declared input substitution,
a simulated publication notification with automatic sample update, audience Home, sample main
route and detail return, Present/Explore notes UI, and responsive theme switching.

The new study is intentionally narrower than the full concept. Home and conclusion are fixed
examples. Connections are pre-wired and cannot be edited. Native diagrams, frames, video and the
full slide compiler/template editor are represented by explanatory sample content. There is no
saving, server, authorization, actual publishing, notification delivery, source editing, search,
AI generation, concurrency handling, source-change validation, deep linking, durable resume,
export or complete navigation history. Full nested returns and demo fallback are illustrated in
the [earlier study](2026-10-31-storytelling-walkthrough.md), also with explicitly limited proof.

The prototype supports concept review; it does not establish Atlas feature readiness.

## Evidence

See [local checks and limits](../notes/2026-10-31-story-authoring-study-evidence.md).
