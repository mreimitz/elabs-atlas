---
type: "Roadmap Item"
title: "Collaboration: comments on slides and areas, thumbnails in history and compare"
description: "Parity proof against DG-218's checklist for the presentation kind."
tags: ["roadmap", "DG-229"]
timestamp: "2026-12-19T15:22:29Z"
status: "done"
depends_on: ["DG-224", "DG-226", "DG-203", "DG-207", "DG-208", "DG-211", "DG-212", "DG-213", "DG-214", "DG-218"]
effort: "S (2 days)"
mcp: "in-item"
priority: "P1"
---

# Collaboration: comments on slides and areas, thumbnails in history and compare

## Goal

Parity proof against DG-218's checklist for the presentation kind.

## Why it matters

Realises comments on slides and on marked areas of a slide, and slide thumbnails in history and compare, from day one (P27).

## Milestones

- [x] Anchors `slide:<id>`, `element:<id>`, `rect:{slide,x,y,w,h}` in canvas %
- [x] The context menu's Add comment / Mark an area on slides
- [x] Pins on the slide canvas
- [x] History entries with changed-slide thumbnails side by side
- [x] Comment search covers presentations
- [x] MCP comment tools (DG-211) accept presentation anchors.

## Linked research

- [RS-18](/Research/RS-18-presentation-asset-governed-slide/topic.md)

## Item draft (RS-18 PR-9)

**Effort** S (2 days) · **depends on** DG-203 (comments core), DG-207/DG-208 patterns, DG-212–DG-214 (history/compare), PR-4, PR-6.

**Design (binding).** P27: anchors `slide:<id>`, `element:<id>`, `rect:{slide,x,y,w,h}` in canvas %; the context menu's Add comment / Mark an area on slides; pins on the slide canvas; history entries with changed-slide thumbnails side by side; comment search covers presentations; MCP comment tools (DG-211) accept presentation anchors.

**Acceptance.** Parity proof against DG-218's checklist for the presentation kind.

## Brief for the orchestrator (binding, owner 2026-10-24)

Every item reads the same four documents first: [concept](../../../Research/RS-18-presentation-asset-governed-slide/outputs/2026-10-24-presentation-concept.md), [template contract](../../../Research/RS-18-presentation-asset-governed-slide/outputs/2026-10-24-template-contract.md), [MCP contract](../../../Research/RS-18-presentation-asset-governed-slide/outputs/2026-10-24-mcp-contract.md), [fidelity spike note](../../../Research/RS-18-presentation-asset-governed-slide/notes/2026-10-24-fidelity-spike.md); the fixtures are in `tests/fixtures/presentations/`. Decisions are P-numbers of [the owner interview](../../../Research/RS-18-presentation-asset-governed-slide/notes/2026-10-24-owner-interview.md).

- **The spike is evidence, not implementation.** `.local/review/presentations/spike/` uses the old
  colour-named tokens and hand-placed geometry. The template contract and the manifest are the
  source; copying the spike's CSS into Atlas is a mistake.
- **Nothing in code names a company or a colour** (P39, P44). Role tokens and generic kinds only;
  "the organization" and `#009845` live in the template asset, the catalog and starter content.
- **Fixtures are the definition of done** for PR-1, PR-6 and PR-7: `tests/fixtures/presentations/`
  plus the byte-exact operation fixtures PR-7 adds.
- **Gate cadence** as the owner set it: iterate with `pnpm gate`, full browser and app checks once
  at the end of each item, not per step.

Draft tags in this text: PR-1 = DG-221, PR-2 = DG-222, PR-3 = DG-223, PR-4 = DG-224, PR-5 = DG-225, PR-6 = DG-226, PR-7 = DG-227, PR-8 = DG-228, PR-9 = DG-229, PR-10 = DG-230.

## Amendment 2026-10-31 (approved by the owner on 2026-10-31, decision S23)

**Recommendation.** Retain, with two added anchors, in phase 5. The slide anchors (`slide:<id>`, `element:<id>`, `rect:{slide,x,y,w,h}`), the context menu, canvas pins, history thumbnails, comment search and the DG-211 MCP anchors stay exactly as briefed. The story model adds two anchor kinds, `scene:<id>` and `connection:<id>`, so that a reviewer can comment on a native scene (diagram walkthrough, demo, video) and on a branch. Owner decision P27 (2026-10-24) puts comments per slide and history with thumbnails in from day one, so this item stays inside the first usable release (phase 5 of the delivery plan) although none of the nine journeys needs it to complete; the owner confirmed this on 2026-10-31 (S24). Collaboration parity (DG-218's checklist) is kept as the proof.

Reasons: (1) the comment core registers anchor strategies by kind (`registerAnchorStrategy` in `server/managed/comment-anchors.mjs`), so scene and connection anchors are additions, not a redesign; (2) the nine journeys of the plan complete without comments, which is why a deferral was put to the owner (U5) and declined (S24, 2026-10-31); (3) comments on a linked section's internals belong to the source story (DG-294), which this item must honour.

**Scope that stays**

- Everything in the binding design: the three slide anchors in canvas percent, Add comment / Mark an area on slides, pins on the slide canvas, history entries with changed-slide thumbnails side by side, comment search over the kind, MCP comment tools accepting the anchors.
- Parity proof against DG-218's checklist, now for the story kind (S20).

**Scope that moves**

- Nothing leaves. Two anchors are added: `scene:<id>` (a scene of the story, any kind) and `connection:<id>` (a connection between two scenes, shown on the DG-293 map as a pin on the edge). Both resolve through the story's identity scheme (DG-287) and are reattached by the existing reattach flow when a scene or connection is removed.
- Anchors inside a linked section (DG-294) are refused on the consumer with "comment on the source story" and a link; the source's comments are not shown in the consumer.
- Thumbnails in history and compare cover native scenes as well (DG-226 as amended produces them).
- Scheduling: starts after DG-291, DG-292 and DG-293 have reached main and lands inside the first usable release (P27, confirmed S24); it is not on the path of the nine journeys.

**New dependencies**

- DG-287 (identity scheme for scenes and connections), DG-291 and DG-292 (presenter view and Explore surfaces that show scene comments), DG-293 (map surface for connection pins), DG-294 (ownership rule for linked sections), in addition to the briefed DG-203, DG-207/208, DG-212–214, DG-224 and DG-226.

**Acceptance additions**

- A comment anchored to `scene:<id>` on a diagram scene, a demo scene and a video scene is shown on the DG-293 map, in Present's presenter view and in Explore, never in the audience view (browser test).
- A comment anchored to `connection:<id>` is shown as a pin on the map edge; removing the connection moves the comment to the reattach flow (DB test plus browser test).
- A comment attempt inside a linked section on the consumer is refused with the source link; the same anchor on the source succeeds (DB test with two stories).
- Comment search returns story comments by scene title; MCP `comment_create` accepts the two new anchors and refuses malformed ones with the existing code (MCP test).

**Verification additions**

- A hosted walk step covering one comment on a scene anchor and one on a connection anchor, with the reattach flow after removing the connection (`storyCommentsWalk`).
- The parity checklist run is recorded in the item's log, as the brief requires.

**Owner decisions this amendment relies on**

- S12 (signed-in colleagues only: no comments from guests), S15 (notes and, by extension, comments visible to readers of the story, never to the audience view), S20 (kind rename), P27 (comments and thumbnails from day one for the slide kind; the later slot applies to the two new anchors and native-scene thumbnails only).

**Open question for the owner**

- Whether comments on a scene should be visible in the presenter view during a live session or only in the studio; the amendment shows them in the presenter view behind the notes toggle, because a presenter may want a reviewer's note before a scene, and hides them in the audience view in every case.
- Whether the first usable release is allowed to ship without any comment anchor on native scenes; the plan says yes and this amendment follows it.

**Status.** Amendment approved by the owner on 2026-10-31 (S23 in the RS-18 decision register); the brief of 2026-10-24 stays binding as amended here. The item stays planned until it is briefed.
