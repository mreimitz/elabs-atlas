---
type: "Research Note"
title: "Storytelling interaction study — verification and limits"
description: "Records the local browser checks and visual inspection of the standalone concept walkthrough, without implying product implementation proof."
tags: ["research", "RS-18"]
timestamp: "2026-10-31T09:35:25Z"
status: "final"
---

# Storytelling interaction study — verification

## Local result

The final standalone walkthrough passed 20 browser checks in headless Chromium on 2026-10-31.
The checks exercised real DOM controls against a localhost static server; no Atlas data or
production service was accessed. A second pass followed improvements to map fit and focus
preservation. Both passes were green.

- Map and Outline expose all ten sample scenes.
- Editing a sample explanation changes the corresponding Explore view.
- Explore and its navigation map omit presenter controls and notes from rendered UI.
- A nested detour restores its origin and the diagram's selected focus.
- The sandboxed sample demo responds to a region selection.
- The shared demo returns to Architecture when entered as a detour, but continues to Video on
  the main route. Back restores the actual prior visit and its detour context.
- The simulated unavailable-demo state replaces the frame while keeping story controls usable.
- The labelled video simulation pauses across navigation.
- Down opens a choice dialog when multiple branches exist; Up returns to the correct origin.
- Audience view hides the presenter workspace.
- Reader and author Outline views at 390 px have no document-level horizontal overflow.
- No browser script errors or external network requests were observed.

Screenshots cover the map, presenting in light/dark at 1440 px, Explore in light/dark at 390 px,
and the phone authoring Outline. Desktop map clipping seen in the first capture was addressed
with a fit-to-width overview. Narrow screens retain the equivalent Outline and a scrollable map.

## Evidence location

Local scratch evidence is in `.evidence/storytelling-concept/`: `check.mjs`, `results.json`,
`map-light-desktop.png`, `present-light-desktop.png`, `present-dark-desktop.png`,
`explore-light-phone.png`, `explore-dark-phone.png` and `outline-light-phone.png`.
These ignored files are local evidence, not required dependencies of the delivered HTML.

## Limits

This establishes the sample's interaction behaviour only. The sample diagrams and illustration
are not Atlas renderers; its frame is a local stand-in, and video playback is simulated. All
sample data, including notes, is present in the standalone HTML source. Hiding the notes in
Explore is UI proof only, not a confidentiality or authorization test. No publication, DB, real
external demo, video codec, separate presenter-window synchronization, AI integration, export,
permission revocation or production load was tested. The concept's acceptance matrix still
applies to future product implementation.

# Citations

- [Interaction study and proof boundary](../outputs/2026-10-31-storytelling-walkthrough.md).
- [Product and experience concept](../outputs/2026-10-31-interactive-storytelling-concept.md).
