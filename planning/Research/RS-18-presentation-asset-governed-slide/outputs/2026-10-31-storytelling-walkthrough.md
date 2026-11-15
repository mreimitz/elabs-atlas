---
type: "Source Reference"
title: "Interactive story walkthrough — local interaction study"
description: "Standalone, sample-content walkthrough of a story map, main route, nested detours, shared demo destinations and separate Present/Explore views."
resource: "2026-10-31-storytelling-walkthrough.html"
tags: ["research", "RS-18", "source"]
timestamp: "2026-10-31T09:57:20Z"
status: "captured"
---

# Interactive story walkthrough

**First iteration.** For the actual Atlas brand-ui flow canvas, focused slide editing, live
sequence reuse and audience Home, use the [new authoring study](2026-10-31-story-authoring-study.md).
This earlier sketch remains useful for nested route/return and demo-fallback behaviour.

Open [the local interaction study](2026-10-31-storytelling-walkthrough.html).

## Provenance

Created for this concept review on 2026-10-31. All scene content and diagram shapes are invented
examples. Semantic light/dark colour values come from the installed brand-ui reference themes;
the standalone study uses native HTML controls and no production Atlas components or services.
This is an explanatory interaction model, not a final visual specification.

## Suggested walkthrough

1. In **Build story**, inspect the map and switch to its Outline equivalent. Select a scene and
   edit its explanation or notes; Apply changes only this in-memory sample.
2. Choose **Present**. At Platform overview, enter Architecture, change its focus, open Security,
   then Return. The diagram's selected focus is restored.
3. From Architecture, open Demo. Change the region in the local frame, then Continue: the action
   returns to Architecture because the demo was entered as a detour.
4. Return to Overview and continue through Business value to Demo. Here Continue leads to Video.
5. Simulate an unavailable demo to inspect a prepared fallback.
6. In **Explore**, read audience explanations, choose branches and open the map. Presenter notes
   are not rendered in this mode. This static prototype contains all sample data in its source;
   it does not prove server-side note isolation.
7. Try dark/light, a phone-width window, keyboard navigation with scene focus, and the labelled
   video playback simulation. Video timing is simulated; no recording is loaded.

## Proof boundary

Implemented in the study: graph navigation, nested contextual returns, visit history, map/outline,
sample text editing, local scene focus and step state, a sandboxed local interactive frame,
fallback switching, mode separation, theme switch and responsive layout.

Not implemented here: saving to Atlas, real diagrams/illustrations, an external website session,
actual video playback, AI generation, graph editing, permissions, publications, deep links,
cross-reload resume, synchronized presenter screens, comments, export or production performance.
Those remain requirements in the concept, not claims established by this artifact.

## Local artifact

- [HTML walkthrough](2026-10-31-storytelling-walkthrough.html).
- [Product and experience concept](2026-10-31-interactive-storytelling-concept.md).
- [Verification and limits](../notes/2026-10-31-storytelling-study-evidence.md): 20 local browser checks passed; light/dark and desktop/phone captures reviewed.
