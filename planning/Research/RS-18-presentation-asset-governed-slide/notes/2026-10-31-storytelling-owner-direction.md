---
type: "Research Note"
title: "Interactive storytelling — owner direction and decision register"
description: "Records the change from slide decks to branching stories across Atlas assets, the confirmed delivery modes and authoring channels, the eleven scope decisions of 2026-10-31 (S12–S22), the approval of the delivery plan and of P27 the same evening (S23, S24) and the provisional concept choices."
tags: ["research", "RS-18", "decisions"]
timestamp: "2026-11-01T09:48:00Z"
status: "draft"
---

# Interactive storytelling — owner direction

This records the current Atlas task conversation of 2026-10-31. These decisions extend the
October 24 presentation brief; they do not claim that the new experience is implemented.

## Confirmed by the owner

| ID | Direction | Consequence |
| --- | --- | --- |
| S1 | Support interactive storytelling across platform assets, beyond a simple presentation. | A slide is one possible scene. A scene can also give a diagram, illustration, external demo or video the whole stage. |
| S2 | Permit linear stories and multiple paths chosen during presenting. | An ordered slide list alone cannot describe the experience. |
| S3 | Use a mind-map-like structure; right can continue the story and down can explore details. | Keep a clear main route with optional depth and a visual way to understand connections. |
| S4 | Develop the concept before implementation. | Deliver research and a reviewable interaction study; no runtime, schema or roadmap commitment in this task. |
| S5 | Presenting and independent exploration both belong in the first version. | Both consume the same story; neither is a later retrofit. |
| S6 | Support both visual editing and AI assistance. | Both authoring channels must operate on the same source and validation model. |
| S7 | Use the brand-ui flow components already used in Atlas for the creator canvas. | Compose the existing flow surface and primitives rather than a separate lookalike canvas. |
| S8 | Refine individual-slide editing, reuse of a story subsequence, and the interactive starting point before building. | Work through complete authoring and audience journeys, ownership and failure behaviour. |
| S9 | “notify me only, the whole idea is to keep references dynamic to avoid that people recreating assets over and over again” | Reused sequences follow published source updates automatically with notification only. No consumer adoption gate; live references are the primary reuse operation. |
| S10 | Spend substantially more time defining UI/UX: canvas cards, expandable/collapsible sub-stories, drag-and-drop rearrangement, adding scenes/pages/assets, and connected flows. | Produce detailed state/interaction design and an improved studio study before implementation. |
| S11 | Make this a first-class premium storytelling feature; enhance the concept with the proposed experience priorities. | Extend design across route preparation, presenting/rehearsal, scene beats, independent exploration, reuse, readiness and follow-up. This authorizes concept refinement, not implementation or blanket acceptance of proposed defaults. |
| S12 | Share stories with signed-in colleagues only (2026-10-31, question tool, recommended option taken). | No guest or public entitlement; the P2 deferral stays the boundary. |
| S13 | Slide-sized scenes only; no scrollable reading pages (2026-10-31, recommended option taken). | No reading-page grammar or asset contract. |
| S14 | Revisions are fixed when a session starts; access revocation applies at once (2026-10-31, recommended option taken). | A session manifest resolves one revision set; a revoked scene becomes a placeholder on the next navigation. |
| S15 | Presenter notes are visible to everyone who can present, which is everyone who can read (2026-10-31, recommended option taken). | No separate notes permission; consistent with P37. |
| S16 | Nothing is stored about sessions; history lives only in the open tab (2026-10-31, recommended option taken). | No session tables, no resume, no analytics; follow-up builds from the tab. |
| S17 | No steering of external frames; only native scene state is synchronised (2026-10-31, recommended option taken). | Demo frames are shown, activated deliberately and never driven by Atlas. |
| S18 | Offline delivery is a PDF handout of the default route only (2026-10-31, recommended option taken). | No offline interactive package; confirms P24. |
| S19 | "Presentations become Stories and extend. A story can be a simple presentation but also much more" (owner's words, 2026-10-31). | One kind; a slide deck is a story with one default route. |
| S20 | Rename the stored kinds to story and story-template now, before any user content exists (2026-10-31, recommended option taken). | A migration renames the kinds; fixtures, schema, template and MCP refusals follow. |
| S21 | Routes are authored and named; the default route is the author's main path (2026-10-31, recommended option taken). | Route grammar in the envelope; a route editor in the studio. |
| S22 | Full reuse in the first release: nested linked sections, per-instance inputs, exit compatibility and repeated instances (2026-10-31; the owner rejected the recommended single-level default). | The reuse item carries the full scope; two investigations precede it. |
| S23 | The storytelling delivery plan, the ten items DG-287 to DG-296 and the amendment sections of DG-223 to DG-230 are approved (2026-10-31, evening, question tool). | The items are roadmap commitments; each stays planned until it is briefed. RS-26 studies 1, 9 and 10 may start. |
| S24 | Comments on story scenes stay in the first usable release, as P27 decided on 2026-10-24 (2026-10-31, evening, question tool). | DG-229 stays in phase 5; no deferral slot. |

The owner gave this illustrative sequence: slide → large diagram or illustration → slide →
external website demo → slide → embedded video. The order and scene names in the prototype are
invented examples, not a requested customer narrative.

## Pending scope clarification — resolved 2026-10-31

- New pages: resolved by S13 (slide-sized scenes only).
- Shared stories: resolved by S12 (signed-in colleagues only).
- Also resolved the same afternoon, having been forbidden to assume: S14 (live revision
  consistency and revocation), S15 (notes confidentiality), S16 (session storage and analytics),
  S17 (external frame synchronisation), S18 (offline delivery). Nothing in these was assumed
  before the owner answered.
- Still open (not owner-assumable, listed in the
  [decision register](../outputs/2026-10-31-storytelling-decision-register.md)): confirm or amend
  P15 after the renderer-ownership study; video sourcing after the media study; the revocation
  window for client caches after the permissions study. The plan itself and the amendments were
  approved the same evening (S23), and P27 was confirmed (S24).

## Concept recommendations, not owner decisions

- Working product name: **Story**. Existing diagram `story.steps` remain diagram walkthroughs.
- A default route, explicit detours with a return point, and named links across sections.
- Scene position on the authoring map does not implicitly change navigation.
- Resolve followed references when starting a session; do not replace content mid-session.
- Reader view excludes presenter notes. Per P37, a reader may enter Present; notes are therefore
  not a confidential field unless a separate access rule is approved.
- Keep Markdown and governed templates for slide content; add an explicit story structure above
  those scenes. Persisted naming and exact source syntax need a compatibility spike.
- First version excludes guest access unless explicitly selected, audience remote control,
  scoring/conditional training logic, real-time co-editing, and interactive offline packages.

## Concept review criteria

The [complete premium experience concept](../outputs/2026-10-31-premium-story-experience.md) adds
screen-level workflows, a shared realistic scenario, research methods and testable gates. Named
routes, scene beats, reviewed follow-up sharing and session-state defaults remain recommendations.
The page and guest decisions were resolved on 2026-10-31 (S12, S13). Source/API contracts, session storage/retention and
presenter/audience synchronization require evidence before implementation commitments.

The [authoring and reuse refinement](../outputs/2026-10-31-story-authoring-and-reuse.md) specifies
focused scene editing, live sequence boundaries, update behaviour and audience Home. Session
stability and compatibility validation are recommendations, not additional owner decisions.

The review should settle the main route and detour behaviour, decide whether the creator map is
understandable, confirm the two consumption modes, and identify any missing scene types. Product
implementation requires a separate approved source/API contract, revised delivery items, and the
proof gates listed in the new concept.

## Further experience direction — 2026-11-01

The owner asked to invest substantially more time in planning and design so that creation,
presenting and the audience experience feel exceptional from the first demonstration. When asked
which audience the showcase should serve, the owner answered “can be all of it.” The new study
therefore uses business, technical and leadership routes through the same story. This is a
concept-review direction, not a new platform scope or renderer decision.

See the [unified experience design](../outputs/2026-11-01-story-experience-design.md) and its
[reviewable prototype](../outputs/2026-11-01-story-experience.md). Existing confirmed scope remains
in the decision register; unvalidated design defaults remain proposals.

# Citations

- Owner requests and answers in the current Atlas task, 2026-10-31; this note is the source record.
- [Previous owner decisions](2026-10-24-owner-interview.md), especially P2, P3, P4, P15, P24, P30 and P37.
