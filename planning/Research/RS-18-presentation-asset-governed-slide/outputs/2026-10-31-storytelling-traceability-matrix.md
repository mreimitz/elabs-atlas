---
type: "Research Output"
title: "Storytelling traceability matrix: requirement to decision, coverage, gap, item and acceptance evidence"
description: "Every storytelling requirement of the 2026-10-31 brief and concept documents traced to its source and decision status (confirmed, recommended default, unresolved owner decision, optional future capability), the existing Atlas coverage, the evidence gap, the proposed item or research prerequisite, and the acceptance evidence that will close it."
tags: ["research", "output", "RS-18", "storytelling", "traceability"]
timestamp: "2026-10-31T19:45:00Z"
status: "review"
---

# Storytelling traceability matrix

Decision status: **C** confirmed by the owner (P = 2026-10-24 interview, S = 2026-10-31 note and
answers), **D** recommended default proposed by this plan and not yet approved, **U** unresolved
owner decision, **O** optional future capability (outside the first usable release).
Coverage: shipped / partial / none, as established in the
[current-state assessment](2026-10-31-storytelling-current-state-and-reconciliation.md).
Evidence kinds: prototype, local, database, browser, hosted (walk step), production. Items marked
`*` are existing items with a proposed amendment.

## A. Story model and scope

| # | Requirement | Source and status | Coverage | Gap | Item / prerequisite | Acceptance evidence |
| --- | --- | --- | --- | --- | --- | --- |
| A1 | One kind, story; a story can be a simple presentation and much more | S19, S20 **C** | partial: presentation kind shipped, no content | rename, envelope | DG-287; RS-26 study 9 | local: migration and fixture suite green with the new kind; database: kind enum accepted on save |
| A2 | Scenes span governed slides, native diagrams/illustrations, documents, external demos, video | S1 **C**; brief | partial: slides compile; diagram walkthrough exists | scene types, adapters | DG-287, DG-290; RS-26 studies 5, 7 | browser: each scene type renders full-stage on the pilot story |
| A3 | Linear and branching stories; presenter enters optional detail and returns to the actual origin | S2, S3 **C**; brief | none | connections with meaning, return stack | DG-287, DG-289; RS-26 study 2 | local: controller tests for return from nested and repeated instances; browser: 15 concept cases |
| A4 | Canvas position alone never changes navigation | owner direction **C** | none | envelope holds no layout-as-navigation | DG-287, DG-293 | local: moving a card changes no connection (byte-diff test); browser: drag test |
| A5 | Authored, named routes; the default route is the author's main path | S21 **C** | none | route grammar and editor | DG-287, DG-293 | local: slides-only source compiles to one default route; browser: route editor |
| A6 | Slide-sized scenes only; no scrollable reading pages | S13 **C** | n/a | — | exclusion in DG-287, DG-292 | review: no reading-page grammar in the envelope |
| A7 | Scene beats: fragments on slides, walkthrough steps on diagrams | P18 **C**; S1 | partial: fragments compile, `story.steps` shipped | beats under one controller | DG-223*, DG-290; RS-26 study 5 | browser: beat stepping on a slide and a diagram scene with one key map |
| A8 | Stable identities for story, scene, section, instance, route, beat | brief; concept §3 | none | identity scheme | RS-26 study 1 → DG-287 | local: fixtures prove ids survive edits and reuse |

## B. Presenting and exploring

| # | Requirement | Source and status | Coverage | Gap | Item / prerequisite | Acceptance evidence |
| --- | --- | --- | --- | --- | --- | --- |
| B1 | Both live presenting and independent exploration in the first version | S5 **C** | partial: diagram present mode only | Present and Explore over one story | DG-291, DG-292 | hosted: `presentWalk`, `exploreWalk` on the pilot story |
| B2 | Presenter view with notes, next, timer, map; audience window | P18 **C**; premium §5 | none | sync and focus ownership | DG-291; RS-26 study 4 | browser: two-window test; keyboard-only run |
| B3 | Notes visible to everyone who can present, which is everyone who can read | S15, P37 **C** | none | manifest field | DG-288, DG-291 | database: reader without edit right sees notes; restricted reader sees nothing |
| B4 | Interruptions: detail entry, return, jump, skip failed content | brief; premium §5 | none | controller states | DG-289, DG-291, DG-295 | browser: concept cases; recovery states |
| B5 | Revisions fixed at session start; revocation applies at once | S14 **C** | partial: G-REVOCATION on sessions; caches window not agreed | manifest, mid-session revocation | DG-288; RS-26 study 6 | database: manifest resolves one revision set; browser: revoked scene becomes placeholder on the next navigation |
| B6 | Nothing stored about sessions; history only in the open tab | S16 **C** | n/a | — | DG-289, DG-296 | review: no table, no storage key beyond conveniences; local: reload loses history (asserted) |
| B7 | No steering of external frames; native state sync only | S17 **C** | n/a | demo adapter without postMessage control | DG-290; RS-26 study 7 | browser: demo frame activates on a deliberate action, no outgoing messages |
| B8 | Explore: opening, orientation, explanations, accessible navigation, endings | brief; premium §8 | none | Explore mode | DG-292 | browser: phone and desktop, screen-reader description per scene, reduced motion |
| B9 | Media behaviour consistent across scene types (pause, dispose, capture, restore) | premium §6 | none | adapter contract | DG-289 | local: adapter conformance tests per type |
| B10 | Performance budgets for shell, scene switch, map | brief ("do not invent guarantees") | none; DG-62 has no numbers | measurement first | RS-26 study 8 → DG-291, DG-292 | prototype: measured table; then browser assertions against the reported budgets |

## C. Authoring and reuse

| # | Requirement | Source and status | Coverage | Gap | Item / prerequisite | Acceptance evidence |
| --- | --- | --- | --- | --- | --- | --- |
| C1 | Visual editing on the brand-ui flow components Atlas already uses | S7 **C** | shipped: `src/compat/flow`, `CanvasPane` | studio composition | DG-293 | browser: studio walk; review gates 1–10 of the studio design §12 |
| C2 | Slide editing (source / split / slides, slots, layouts) | P4, P13, P14; DG-225 brief | none | slide editor | DG-225* | browser: DG-225 acceptance; byte-exact round trips |
| C3 | Reusable sections are dynamic references with automatic updates and informational notifications; no Apply/Adopt gate; duplication never the normal workflow | S9 **C**; owner direction | partial: follow model, inbox for four kinds | linked sections, PART_KINDS, impact | DG-288, DG-294 | database: republish flows to consumers, inbox row created; review: no adopt action exists |
| C4 | Full reuse in the first release: nested linked sections, per-instance inputs, exit compatibility, repeated instances | S22 **C** (owner overrode the single-level default) | none | nesting, inputs, compatibility at approval | DG-294; RS-26 studies 2, 3 | database: breaking exit change refused at approval unless aliased; browser: repeated instance returns to each origin |
| C5 | Discover sections (picker), insert, personalise with inputs, maintain | brief journey 6 | none | picker, inputs | DG-294 | hosted: `reusableSectionsWalk` |
| C6 | External AI assistance through MCP with the same contracts and permissions; Atlas calls no model | S6, P46 **C**; CLAUDE.md | partial: refusals shipped | `story_*` tools | DG-227* | local: operation fixtures; database: permission parity tests; review: no model key |
| C7 | Review changes (history, compare) for stories | premium §12 | shipped for documents (DG-212–214) | story-aware digest | DG-229* (phase 5 per P27, confirmed S24) / DG-213 reuse | database: history list for a story |
| C8 | Narrative starters; create flow creates a story | DG-228 brief; S19 | partial: template version rules | starters | DG-228* | browser: create a story from a starter |

## D. Readiness, recovery, follow-up, handout

| # | Requirement | Source and status | Coverage | Gap | Item / prerequisite | Acceptance evidence |
| --- | --- | --- | --- | --- | --- | --- |
| D1 | Readiness per route: unavailable content, restricted parts, failed demos, missing media, stale pins | brief journey 7; premium §10 | partial: restricted placeholders | readiness report | DG-295 | browser: report lists each seeded fault; hosted walk step |
| D2 | Recovery from failed demos and save conflicts | brief journey 7; authoring §11 | partial: document save conflicts | story conflicts, demo fallback | DG-293, DG-295, DG-290 | browser: conflict dialog; demo timeout shows static fallback |
| D3 | Follow-up: review and share what was covered via live references | brief journey 8; premium §11 | shipped: references grammar | draft from tab history | DG-296 | browser: draft document lists covered scenes as live references; nothing persisted |
| D4 | Offline: PDF handout of the default route only | S18, P24 **C** | partial: browser PDF for documents | server PDF of the route with static substitutes | DG-226* | local: PDF page count equals default-route scenes; review: no restricted leak |
| D5 | Thumbnails and history previews never leak restricted parts | P36; contract G-REVOCATION | shipped placeholders | thumbnails | DG-226*, DG-229* | database: restricted reader's thumbnail is the placeholder |

## E. Defaults (D) the approved plan carries, not decided one by one by the owner

| # | Default | Where it applies | Why | Alternative kept open |
| --- | --- | --- | --- | --- |
| E1 | Seven scene types in the first release (slide, diagram, illustration, document excerpt, image, demo, video; video's sourcing pending C-U2) | DG-287, DG-290 | Owner listed these asset kinds (S1); nothing else is a kind today | fewer types if study 7 rules out video sourcing |
| E2 | Three connection meanings: continue, explore-and-return, go-to | DG-287, DG-289 | S3's right/down model plus the brief's "go to" | more meanings later |
| E3 | Story diagnostics as a new compiler stage, codes L-4xx | DG-287 | matches L-0/1/2/3 stage scheme | — |
| E4 | Presenter and audience in two browser windows of one session; same-origin channel; presenter owns focus | DG-291 | S16 forbids server state; two windows need no storage | study 4 may choose BroadcastChannel vs window reference |
| E5 | Slide scenes rendered by reveal.js 6 under the DG-289 controller (P15 stands); study 10 may recommend the shipped static renderer plus Atlas stepping, with evidence | DG-223* | P15 is an owner decision of 2026-10-24 | the owner amends P15 on study 10's evidence (U1) |
| E6 | Linked section = follow reference to a published section of another story, pinned only by the author's choice | DG-294 | mirrors documents (DG-137) | — |
| E7 | Breaking source change refused at approval unless aliases or a new identity are given | DG-294 | keeps consumers working (S9) | warn-and-publish was rejected as it breaks presenting |
| E8 | DG-229 inside the first usable release, phase 5 (P27) | plan | P27 asks for comments and history thumbnails from day one; confirmed by S24 (2026-10-31) | — |

## F. Unresolved owner decisions (U)

| # | Decision | Blocks | Default this plan assumes until answered |
| --- | --- | --- | --- |
| U1 | Reveal.js remains the slide engine (P15) or the controller plus static renderer replaces it | DG-223*, DG-290 | decided by RS-26 study 10's evidence, then put to the owner |
| U2 | Video sourcing: uploaded video kind, external URL, or both (CSP has no `media-src` today) | DG-290 | study 7 proposes; owner decides |
| U3 | Revocation window for client caches and streams (contract: "eventual agreed window") | DG-288 | "at once" = on the next navigation, no later than the 10-minute recheck |

U4 (approval of the plan and the amendments) and U5 (deferral of DG-229) were resolved on
2026-10-31 in the evening as S23 and S24 in the decision register.

## G. Optional future capabilities (O)

| # | Capability | Status | Where recorded |
| --- | --- | --- | --- |
| G1 | External guest sharing | out (S12) | decision register |
| G2 | Scrollable reading pages | out (S13) | decision register |
| G3 | Server-side session history, resume, analytics | out (S16) | decision register |
| G4 | Steering of arbitrary external frames | out (S17) | decision register |
| G5 | Offline interactive HTML | out (S18, P24) | decision register |
| G6 | Polls, remote co-presenting, recording, adaptive routes, detailed analytics | later (brief) | not allocated; DG-32 keeps recording in V2 |
| G7 | Comments on scenes and connections | phase 5 of the first usable release (P27, confirmed S24) | DG-229* |
| G8 | PPTX export of stories | V2 | DG-40 unchanged |

# Citations

- [Interactive storytelling concept](2026-10-31-interactive-storytelling-concept.md) §3, §4, §6, §8, §10, §14, §15.
- [Premium story experience](2026-10-31-premium-story-experience.md) §5, §6, §8, §10, §11, §12, §14, §15.
- [Story authoring and reuse](2026-10-31-story-authoring-and-reuse.md) §6, §7, §11, §12.
- [Story studio interaction design](2026-10-31-story-studio-interaction-design.md) §12.
- [Owner direction and decision register note](../notes/2026-10-31-storytelling-owner-direction.md); [owner interview](../notes/2026-10-24-owner-interview.md) (P1, P2, P15, P18, P24, P37, P46).
- [Current-state assessment](2026-10-31-storytelling-current-state-and-reconciliation.md); [delivery plan](2026-10-31-storytelling-delivery-plan.md); [decision register](2026-10-31-storytelling-decision-register.md).
- [Managed platform contract](../../../../docs/managed-platform-contract.md) (G-REVOCATION, line 103 window).
