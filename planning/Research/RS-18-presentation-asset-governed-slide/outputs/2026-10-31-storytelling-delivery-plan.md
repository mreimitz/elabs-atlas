---
type: "Research Output"
title: "Storytelling delivery plan: phases, dependency graph, first usable release and gates"
description: "Proposed delivery order for the premium interactive storytelling feature: ten new items, eight amended deck items, one investigations topic, the first usable release boundary with both Present and Explore, and the design, research and validation gates per milestone."
tags: ["research", "output", "RS-18", "storytelling", "plan"]
timestamp: "2026-12-20T07:50:27Z"
status: "review"
---

# Storytelling delivery plan

**Standing of this document.** Prepared on 2026-10-31 as a roadmap proposal and approved by the
owner the same evening (decision S23 in the [decision register](2026-10-31-storytelling-decision-register.md)):
the ten items DG-287 to DG-296 and the amendment sections of DG-223 to DG-230 are approved
roadmap commitments. Every item keeps status planned until it is briefed, and nothing here changes
a shipped contract. The orchestrator brief of 2026-10-24 inside DG-223 to DG-230 remains binding
for the scope those items keep, as amended. The next release is not held by any item in this plan (the
release scope of 2026-10-26 in [current.md](../../../Roadmap/plans/current.md) says the
Presentations items do not hold it; the storytelling items inherit that).

Owner decisions this plan rests on: P1–P46 of 2026-10-24, S1–S11 of 2026-10-31 (morning) and
S12–S22 of 2026-10-31 (afternoon), all in the
[decision register](2026-10-31-storytelling-decision-register.md). The shipped and unshipped state
it builds on is in the [current-state assessment](2026-10-31-storytelling-current-state-and-reconciliation.md);
requirement coverage is in the [traceability matrix](2026-10-31-storytelling-traceability-matrix.md).

## 1. Shape of the plan

One kind, **story**, replaces the presentation kind before any user content exists (S19, S20).
A story with slides only is a story with one default route; the governed slide foundation
(DG-221, DG-222, shipped) is kept as the slide-scene grammar and brand enforcement. Everything
above the slide is new: scenes of six types, owned and linked sections, connections with
meanings, authored named routes, a permission-checked session manifest, one navigation
controller for Present and Explore, scene adapters, the studio on the brand-ui flow canvas, live
reuse, readiness, follow-up, and MCP parity.

Items are vertical slices where possible: each ends in something a person can see or a contract a
test proves, never in scaffolding alone (platform-plan rule: no item is done because scaffolding
landed).

## 2. Items

### New items (allocated 2026-10-31, status planned, approved by S23)

| Item | Slice | Depends on | Journeys | Effort (estimate) |
| --- | --- | --- | --- | --- |
| [DG-287](../../../Roadmap/completed/DG-287-story-kind-and-envelope/item.md) | Story kind rename; envelope with scenes, sections, connections, routes; story diagnostics | DG-221, DG-222 (done); RS-26 studies 1, 9 | 1, 2 | M |
| [DG-288](../../../Roadmap/completed/DG-288-story-resolver-and-session-manifest/item.md) | Resolver, follow pins, placeholders, notifications, session manifest, revocation | DG-287; RS-26 studies 3, 6 | 6, 7 | M |
| [DG-289](../../../Roadmap/completed/DG-289-story-navigation-and-scene-adapters/item.md) | Navigation controller (pure), adapter contract, tab-only state, keyboard map | DG-288; RS-26 studies 2, 10 | 3, 4, 5 | M |
| [DG-290](../../../Roadmap/completed/DG-290-native-scene-adapters/item.md) | Diagram, illustration, document excerpt, image, demo, video adapters | DG-289; RS-26 studies 5, 7 | 4 | M |
| [DG-291](../../../Roadmap/completed/DG-291-present-mode/item.md) | Present: presenter view, audience window, interruptions, return, fallbacks | DG-289, DG-290, DG-223 (amended); RS-26 studies 4, 8 | 3, 4 | L |
| [DG-292](../../../Roadmap/completed/DG-292-explore-mode/item.md) | Explore: opening, map, explanations, endings, phone, accessibility | DG-289, DG-290, DG-223 (amended); RS-26 study 8 | 5 | M |
| [DG-293](../../../Roadmap/completed/DG-293-story-studio/item.md) | Studio: map, outline, scene, connection, route editing; recovery | DG-287, DG-225 (amended), DG-292; DG-284 and DG-226 (amended) soft | 1, 2, 7 | L |
| [DG-294](../../../Roadmap/completed/DG-294-reusable-sections/item.md) | Live linked sections, nesting, inputs, repeated instances, impact, breaking changes | DG-288, DG-289, DG-293; RS-26 studies 2, 3 | 6 | L |
| [DG-295](../../../Roadmap/completed/DG-295-story-readiness-and-recovery/item.md) | Readiness report; authoring and presenting recovery; walk step | DG-291, DG-292, DG-293, DG-294 | 7 | S |
| [DG-296](../../../Roadmap/completed/DG-296-story-follow-up/item.md) | Follow-up document from the tab's session history | DG-291, DG-292, DG-224 (amended) | 8 | S |

### Amended deck items (existing, status planned; amendments approved by S23)

| Item | Recommendation | Kept scope | Proposed change |
| --- | --- | --- | --- |
| [DG-223](../../../Roadmap/completed/DG-223-renderer-on-reveal-js/item.md) | Amend | Slide rendering, fragments and stepping as beats, fonts, measured lint L-201..L-203 | Presenter window and deep links move to DG-291/DG-289; renderer ownership (reveal.js under the controller) decided by RS-26 study 10 |
| [DG-224](../../../Roadmap/completed/DG-224-embeds-and-parts-diagram/item.md) | Amend (keep in-slide scope) | In-slide embeds (diagram modes, document parts), `::scene`/`::section` parts in documents, restricted placeholders, wizard step | Full-stage scenes are DG-290, not here; "presentation parts" become story parts |
| [DG-225](../../../Roadmap/completed/DG-225-editors-source-split-and/item.md) | Amend (split) | Slide editor: source/split/slides, slot editing, box drag, layout picker, validation tab | Sorter becomes the default-route view inside DG-293's outline; the story map, routes and sections are DG-293 |
| [DG-226](../../../Roadmap/completed/DG-226-export-and-visual-gate/item.md) | Amend | Server-side PNG and PDF, measured rules, thumbnails | PDF covers the default route (S18, P24) with static substitutes for native scenes; thumbnails must not leak restricted parts |
| [DG-227](../../../Roadmap/completed/DG-227-mcp-tools-spec-guide/item.md) | Amend | Tools over the shared compiler, byte-exact operations, guide, skill | Tools renamed `story_*`; operations cover scenes, connections, sections and routes; `spec_guide kind story`; same validation and permissions as the studio |
| [DG-228](../../../Roadmap/completed/DG-228-kinds-starters-template-pin/item.md) | Amend | Kinds, `from: outline`, template pin/compare, migration report | Starters become narrative starters (linear deck, walkthrough with detours, demo story); create flow creates a story |
| [DG-229](../../../Roadmap/completed/DG-229-collaboration-comments-on-slides/item.md) | Amend; inside the first usable release per P27 (confirmed S24) | Comment anchors on slides and areas, history thumbnails, comment search | Anchors gain `scene:<id>` and `connection:<id>`; not needed by the nine journeys, kept in phase 5 by P27 |
| DG-230 (in the source repository) | Amend | AI-analysis deck recreated, fidelity sheet | Also a mixed-asset branching pilot (slide, diagram, slide, demo, slide, video) walked through all nine journeys with the owner |

Left unchanged, with reasons, in the [reconciliation record](2026-10-31-storytelling-current-state-and-reconciliation.md#reconciliation):
DG-221, DG-222 (done), DG-32 and DG-40 (V2), DG-87 (archived), DG-123, DG-284, DG-285.

### Investigations ([RS-26](../../RS-26-story-platform-investigations/topic.md))

| Study | Question | Unlocks |
| --- | --- | --- |
| 1 | Which identity scheme and envelope grammar keep story, scene, section, instance, route and beat ids stable across edits, reuse and nesting? | DG-287 grammar |
| 2 | How does a linked section used twice, or nested, return to the right origin? | DG-289 navigation model; DG-294 |
| 3 | What happens to consumers when a linked section's source changes its exits, a target is removed, or a publication is withdrawn? | DG-288 resolver rules; DG-294 approval behaviour |
| 4 | Who owns focus and state between the presenter view and the audience window, and over which channel? | DG-291 |
| 5 | Are diagram walkthrough steps the beats of a diagram scene, and what does the canvas pane need to be hosted as a scene? | DG-290 adapter |
| 6 | How does the session manifest resolve permissions across kinds, and what exactly happens on revocation mid-session? | DG-288 |
| 7 | Video: upload kind, external URL, or both; media CSP; frame lifecycle for demos | DG-290 video and demo adapters; an owner decision on video sourcing |
| 8 | What are the observed shell, scene and map times for a representative large story, and which budgets follow? | DG-291, DG-292 acceptance numbers |
| 9 | How does the presentation kind become story without losing the seeded template, fixtures, schema and MCP refusals? | DG-287 migration |
| 10 | Does reveal.js stay as the slide renderer under the navigation controller, or does the static renderer plus Atlas stepping replace it? | DG-223 scope; confirm or amend P15 |

Every study must end with a decision line, evidence inside the repository and the item it
unblocks; "research more" is not an outcome.

## 3. Dependency graph

```
DG-221 ─┐                               RS-26.1, RS-26.9
DG-222 ─┴─► DG-287 (kind + envelope) ◄──────────────┘
               │
               ├─► DG-288 (resolver + manifest) ◄── RS-26.3, RS-26.6
               │        │
               │        └─► DG-289 (navigation + adapter contract) ◄── RS-26.2, RS-26.10
               │                  │
               │                  ├─► DG-223* (slide scenes) ──────────┐
               │                  ├─► DG-290 (native adapters) ◄── RS-26.5, RS-26.7
               │                  │          │                           │
               │                  │          ├─► DG-291 (Present) ◄── RS-26.4, RS-26.8
               │                  │          └─► DG-292 (Explore) ◄── RS-26.8
               │                  │                     │
               ├─► DG-225* (slide editor) ─► DG-293 (studio) ◄── DG-292; DG-284, DG-226* (soft)
               │                                   │
               │        DG-288 + DG-289 ───────────┴─► DG-294 (reuse)
               │                                              │
               │   DG-291 + DG-292 + DG-293 + DG-294 ─────────┴─► DG-295 (readiness)
               │   DG-291 + DG-292 + DG-224* ────────────────────► DG-296 (follow-up)
               ├─► DG-227* (MCP story_*)        DG-223* ─► DG-226* (PDF, thumbnails)
               └─► DG-228* (starters)            DG-224* (in-slide embeds, parts) ◄── DG-223*
                                                 DG-229* (comments)  ◄── DG-224*, DG-226*, DG-291–DG-293
          all of the above ─► DG-230* (pilot, nine journeys)
```

`*` = existing item, amended. No edge points at a V2 item (DG-32, DG-40 stay untouched) and no
cycle exists: every hard edge points from a lower phase to a higher one. DG-284 and DG-226* are
soft dependencies of DG-293: the studio adopts the workspace tab and pane contracts and the scene
thumbnails when they land and does not wait for them.

## 4. Phases

| Phase | Items | Parallel? | Ends with |
| --- | --- | --- | --- |
| 0 Investigations | RS-26 studies 1–10 | Yes (studies 1, 9, 10 first) | Decisions and budgets written; P15 confirmed or amended |
| 1 Foundation | DG-287 → DG-288 → DG-289 | Sequential | A story compiles, resolves, and navigates in tests; nothing visible yet except the renamed kind |
| 2 Scenes | DG-223*, DG-290, DG-224* | Yes | Every scene type renders full-stage in the real app |
| 3 Modes | DG-291, DG-292 | Yes | Present and Explore walk the pilot story in the hosted app |
| 4 Authoring | DG-225* → DG-293 → DG-294; DG-227*, DG-228*, DG-226* | Partly | Studio, reuse, MCP, starters, handout |
| 5 Proof | DG-295, DG-296, DG-229* (P27, confirmed S24), DG-230* | Yes | Readiness, follow-up, comments on scenes, nine journeys walked with the owner |
| 6 After the first usable release | later capabilities (section 6) | — | — |

## 5. First usable release boundary

The first usable release is the end of phase 5: a signed-in colleague can **start** a story in
the studio (journey 1), **route** it for two audiences (2), **present** it with interruptions and
return (3) across slide, diagram, demo and video scenes (4), another colleague can **explore** it
alone on desktop and phone (5), sections are **reused live** with nesting, inputs and
notifications (6), the author sees **readiness** and recovers from failures (7), the presenter
sends a reviewed **follow-up** (8), and an external AI client does the same authoring through
MCP (9). Both Present and Explore are inside the boundary (S5); an authoring-only milestone is
not a delivery.

Outside the boundary, by owner decision: guest sharing (S12), scrollable reading pages (S13),
server-side session storage, resume or analytics (S16), steering of external frames (S17),
offline interactive delivery (S18), polls, remote co-presenting, recording and adaptive routes
(brief). DG-229 (comments on scenes) is inside the release per P27, confirmed by S24.

## 6. Gates per milestone

Evidence vocabulary: **prototype** (RS-26 spike), **local** (unit or fixture test), **database**
(managed DB suite), **browser** (Playwright on the hosted app), **hosted** (walk step in
`scripts/tests/managed-e2e-browser.mjs`), **production** (observed on the live deployment,
recorded in DG-123 when only the owner can do it).

| Phase | Design gate | Research gate | Validation gate |
| --- | --- | --- | --- |
| 0 | Each study compares at least two alternatives | Evidence in the repository, numbers with machine and dataset | The unlocked decision is written into the item |
| 1 | Envelope grammar reviewed against the studio's needs (S10) | Studies 1, 3, 6, 9 closed | Fixture runner green incl. story stage; DB tests for manifest and revocation; schema regenerated |
| 2 | Scene adapter states (loading, ready, fallback, restricted) drawn for light/dark, desktop/phone | Studies 5, 7, 10 closed | Browser tests per adapter; demo fallback on timeout; no network from the stage beyond declared assets |
| 3 | Presenter view and Explore opening reviewed by the owner on screenshots before landing | Studies 4, 8 closed; budgets copied into acceptance | Browser tests for the 15 concept cases; walk steps `presentWalk`, `exploreWalk`; keyboard-only run; reduced motion |
| 4 | Ten studio review gates and eight authoring demonstrations (RS-18 study documents) | Study 2 closed | Byte-diff tests for every edit; operation fixtures for MCP; DB tests for reuse and breaking changes; walk steps `storyStudioWalk`, `reusableSectionsWalk` |
| 5 | Readiness report and follow-up reviewed by the owner | — | Walk steps for readiness and follow-up; pilot sheet; `pnpm gate --full`, `pnpm gate --db all`, `pnpm gate --walk` on the merged result |

Every UI item lists light/dark, desktop/phone, keyboard, empty, populated, restricted and failure
states in its own acceptance section. Performance numbers appear only after study 8 reports them;
until then items say "within the budgets of RS-26 study 8".

## 7. Suggested order of work and the first actionable item

1. RS-26 studies 1, 9 and 10 (envelope, migration, renderer ownership) — they decide DG-287's
   grammar and DG-223's scope; studies 3 and 6 follow at once.
2. DG-287, then DG-288, then DG-289.
3. Studies 2, 4, 5, 7, 8 alongside phase 1.
4. Phases 2 to 5 as in section 4.

**First actionable item:** RS-26 study 1 together with study 9 (identity scheme and envelope
grammar; migration of the kind). Its output lets DG-287 be briefed. The owner approved this plan
on 2026-10-31 (S23); the studies may start, and no code item starts before its studies close.

# Citations

- [Interactive storytelling concept](2026-10-31-interactive-storytelling-concept.md), §13–§15.
- [Premium story experience](2026-10-31-premium-story-experience.md), §13–§15.
- [Story authoring and reuse](2026-10-31-story-authoring-and-reuse.md), §12–§13.
- [Story studio interaction design](2026-10-31-story-studio-interaction-design.md), §12.
- [Owner direction and decision register](../notes/2026-10-31-storytelling-owner-direction.md) (S1–S22).
- [Owner interview 2026-10-24](../notes/2026-10-24-owner-interview.md) (P1–P46).
- [Current plan and release scope](../../../Roadmap/plans/current.md).
- [RS-26 investigations topic](../../RS-26-story-platform-investigations/topic.md).
- [Platform plan rule](../../../../.claude/rules/platform-plan.md) and [one hosted UI rule](../../../../.claude/rules/one-hosted-ui.md).
