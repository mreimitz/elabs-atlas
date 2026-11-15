---
type: "Research Note"
title: "Story authoring study — local verification and limits"
description: "Browser checks of the actual brand-ui flow concept artifact, including focused editing, live-reference simulation, source ownership and an audience opening."
tags: ["research", "RS-18", "evidence"]
timestamp: "2026-10-31T09:59:22Z"
status: "final"
---

# Local interaction evidence

The [authoring study](../outputs/2026-10-31-story-authoring-study.md) was bundled with the installed
Atlas dependencies and served from localhost. No Atlas runtime files, fixtures or data were
changed. An isolated browser exercised only the sample in-memory study.

## Checks

Fifteen checks passed:

1. Real branded flow nodes render.
2. Main-route connectors render.
3. Focused slide editing updates the canvas draft.
4. Native node dragging survives an editor roundtrip.
5. Reuse inserts one reference between introduction and closing.
6. Sequence inspection includes the optional security branch.
7. Source-owned content is read-only; a declared instance input is editable.
8. Simulated publication updates sample shared content with no adoption operation.
9. Audience Home provides guided start plus three topic choices.
10. Audience preview uses the edited local draft.
11. Present shows sample notes; Explore omits that panel.
12. An optional detail returns to its topic, and the topic returns Home.
13. Phone Home has no horizontal document overflow.
14. Outline provides a compact selection alternative.
15. No browser page errors or external HTTP requests occurred.

The brand-ui static audit of the study source reported zero style issues and zero blocking or
advisory content issues. This is a static check, not a WCAG contrast certification.

Browser evidence is retained locally under `.evidence/story-authoring/`: the check script,
results, build source and desktop/phone light/dark captures. Canvas light/dark and audience Home
captures were visually inspected. Screenshots settle theme animations before capture.

## Limits

This is interaction evidence for a research artifact, not an Atlas end-to-end test. There is no
persisted story source, hosted API, source-publication validation, real notification delivery,
permission enforcement, native asset loading, production template rendering or export proof.
All sample data is in the HTML; hiding presenter notes from Explore establishes no confidentiality.

Node positioning is tested. Complete graph editing, undo, conflict recovery, cross-reload resume,
multiple sequence-instance identity, full navigation history and source-revocation behaviour are
requirements in the concept and remain unimplemented/unverified here. The fixture-driven slide
compiler and existing roadmap contracts were not modified.

# Citations

- [Study provenance and scope](../outputs/2026-10-31-story-authoring-study.md).
- [Refined authoring and reuse concept](../outputs/2026-10-31-story-authoring-and-reuse.md).
- [Confirmed owner direction](2026-10-31-storytelling-owner-direction.md).
- [Earlier navigation study evidence](2026-10-31-storytelling-study-evidence.md).
