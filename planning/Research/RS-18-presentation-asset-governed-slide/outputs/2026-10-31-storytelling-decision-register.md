---
type: "Research Output"
title: "Storytelling decision register: confirmed owner decisions, recommended defaults and unresolved decisions"
description: "The register of every decision the storytelling plan rests on: owner decisions P1–P46 (2026-10-24) and S1–S24 (2026-10-31, including the approval of the plan) as confirmed, the defaults the approved plan carries, and the decisions still open with what they block."
tags: ["research", "output", "RS-18", "storytelling", "decisions"]
timestamp: "2026-11-06T14:01:30Z"
status: "review"
---

# Storytelling decision register

A decision is **confirmed** only when the owner said it, in the interview of 2026-10-24 (P) or
on 2026-10-31 (S). Everything else is a **recommended default** of this plan or an
**unresolved** decision. No default below has been approved by being written here.

## 1. Confirmed owner decisions

### From the interview of 2026-10-24 (P1–P46)

Recorded in full in the [owner interview note](../notes/2026-10-24-owner-interview.md). The ones
the storytelling plan rests on:

| Id | Decision | Carried by |
| --- | --- | --- |
| P1 | Decks are presented live in the browser and exported as a PDF handout | DG-291, DG-226 |
| P2 | PPTX export and external sharing later, for all assets | G-items; S12 confirms |
| P15 | Own primitives on a fixed 16:9 canvas; reveal.js 6 as the engine for navigation, fragments, presenter view ("decide on evidence"). **Amended 2026-11-06** by the owner after RS-26 study 10: the Atlas static renderer with Atlas stepping is the engine; reveal.js is not used | DG-223; RS-26 study 10 |
| P18 | Notes and presenter view, fragments, curated transitions, overview and deep links in v1 | DG-291, DG-289, DG-223 |
| P24 | Offline presenting: PDF is enough, no self-contained HTML | DG-226; S18 confirms |
| P28 | Items cut after RS-16 and RS-17 work | historical: DG-221–DG-230 allocated |
| P30 | Name "Presentation", 16:9 only | superseded in name by S19/S20; 16:9 stays for slide scenes |
| P37 | Everyone who can read may present, presenter window included | DG-288, DG-291; S15 confirms for notes |
| P46 | MCP writes: whole-source write and small edit operations | DG-227 |

### From 2026-10-31, morning note (S1–S11)

Recorded in the [owner direction note](../notes/2026-10-31-storytelling-owner-direction.md):
S1 scenes across assets; S2 linear and multiple paths; S3 mind-map structure, right continues and
down explores; S4 concept before implementation; S5 presenting and exploration both in the first
version; S6 visual editing and AI assistance; S7 the brand-ui flow components Atlas already uses;
S8 refine slide editing, reuse and the starting point before building; S9 "notify me only" —
dynamic references, no adoption gate; S10 substantially more UI/UX definition; S11 first-class
premium feature, concept refinement authorised, not implementation.

### From 2026-10-31, afternoon answers (S12–S22)

Asked through the question tool in three batches; each answer was a choice among options with
consequences stated. "(Recommended)" marks where the owner took the plan's default.

| Id | Question | Owner's answer | Consequence carried by |
| --- | --- | --- | --- |
| S12 | Who may a story be shared with? | Signed-in colleagues only (recommended) | No guest entitlement; P2 boundary stays; DG-288 manifest resolves only signed-in subjects |
| S13 | New page types? | Slide-sized scenes only (recommended) | No reading-page grammar; DG-287, DG-292 exclusions |
| S14 | Content changes during a live session? | Fix revisions at session start; revocation applies at once (recommended) | DG-288 session manifest; RS-26 study 6 settles the window |
| S15 | Who sees presenter notes? | Everyone who can present, which is everyone who can read (recommended) | DG-288, DG-291; no separate notes permission |
| S16 | Session history, progress, retention, analytics? | Nothing stored; history lives only in the open tab (recommended) | DG-289 tab-only state; DG-296 builds from the tab; no tables, no resume, no analytics |
| S17 | Synchronising external frames? | No steering of external frames; native state only (recommended) | DG-290 demo adapter; DG-291 syncs native scenes only |
| S18 | Offline delivery? | PDF handout of the default route only (recommended) | DG-226 amendment; no offline HTML |
| S19 | Relation of stories to presentations? | "Presentations become Stories and extend. A story can be a simple presentation but also much more" (owner's words) | DG-287; one kind |
| S20 | When to rename the kind? | Rename to story now, before any content exists (recommended) | DG-287 migration; RS-26 study 9 |
| S21 | How are routes defined? | Authored, named routes; the default route is the author's main path (recommended) | DG-287 grammar; DG-293 route editor |
| S22 | How much reuse in the first release? | Full reuse (nested linked sections, per-instance inputs, exit compatibility, repeated instances) — the plan had recommended single-level reuse first | DG-294 scope; RS-26 studies 2, 3 before it |
| S23 | Does the storytelling plan start, so the first three investigations can begin? | Approve the plan: DG-287–DG-296 and the amendment sections of DG-223–DG-230 are approved; every item stays planned until it is briefed (resolves U4) | every storytelling item; RS-26 studies 1, 9 and 10 start |
| S24 | Do comments on story scenes stay in the first release, as decided on 24 October (P27)? | Keep them in the first release (resolves U5) | DG-229 in phase 5; no phase 6 slot |

## 2. Defaults the approved plan carries (not decided one by one by the owner)

| Id | Default | Reason | Where it would be approved |
| --- | --- | --- | --- |
| R1 | Seven scene types: slide, diagram, illustration, document excerpt, image, demo, video (video sourcing: outside link first, uploads later; U2 resolved 2026-11-06) | S1 names these kinds; no other kind exists | plan approval |
| R2 | Connection meanings continue / explore-and-return / go-to with author labels | S3 and the brief's "go to" | plan approval |
| R3 | Story diagnostics as a compiler stage after structure/brand/references | fits the shipped stage scheme | DG-287 |
| R4 | Presenter and audience as two windows of one browser session; presenter owns focus; BroadcastChannel; audience opened with `noopener`; no phone remote or relay in the first release (owner, 2026-11-06, after study 4) | S16 forbids server state | DG-291 after study 4 |
| R5 | Slide scenes on reveal.js 6 under the DG-289 controller (P15 stands); study 10 may recommend the shipped static renderer plus Atlas stepping instead, with evidence | P15 is an owner decision; the plan does not reverse it on its own | owner, after study 10 (U1) |
| R6 | A linked section is a follow reference to a published section; pinned only on the author's choice | mirrors DG-137 | DG-294 |
| R7 | A breaking source change (exit removed or renamed) is refused at approval unless aliases or a new identity are given | keeps consumers presenting (S9) | DG-294 |
| R8 | "At once" for revocation means on the next navigation and no later than the existing 10-minute recheck | contract line 103 has no agreed window | study 6, then owner (U3) |
| R9 | Comments on scenes (DG-229) inside the first usable release, phase 5 (P27: comments and history thumbnails from day one) | P27 is an owner decision, confirmed by S24 | S24 (2026-10-31) |
| R10 | Order of work: studies 1, 9, 10 first; then DG-287 → DG-288 → DG-289 | they decide the grammar and the renderer | plan approval |
| R11 | The first usable release ends with DG-230's mixed-asset pilot walked through all nine journeys | "an authoring-only milestone is not delivery" | plan approval |

## 3. Unresolved decisions

| Id | Decision | Blocks | Who | When |
| --- | --- | --- | --- | --- |
| — | None open | | | |

U4 (approval of the plan and the amendments) and U5 (deferral of DG-229) were resolved on
2026-10-31 in the evening: S23 approves the plan, S24 keeps DG-229 in the first usable release.
U1 (P15) was resolved on 2026-11-06: the owner amended P15 as study 10 recommended.
U2 was resolved on 2026-11-06 after RS-26 study 7: video comes from an outside https link with a poster in the
first usable release (one added CSP directive `media-src 'self' https:`); uploaded video is later work, outside
that release. U3 was resolved on 2026-11-06 after RS-26 study 6: an open tab drops a revoked scene at the reader's next
step and at the latest at the existing 10-minute browser check (R8 confirmed); no extra polling.
The phone remote was decided on 2026-11-06 after RS-26 study 4: not in the first usable release; Present
runs in one browser and a phone is a reader of the published story; no server relay.

Unresolved decisions are also appended to the project's open-decisions file outside the
repository so they are not lost; they are not approved by being listed.

## 4. Decisions this plan did not take

The brief forbade silent approval of: external guest sharing, scrollable reading pages,
active-session revision consistency with revocation, session history/progress/retention/
analytics, presenter-note confidentiality, generic synchronisation of external frames, offline
interactive delivery. Each was put to the owner (S12–S18) and is now confirmed, not assumed.
Nothing else outside the confirmed list has been treated as approved.

# Citations

- [Owner interview 2026-10-24](../notes/2026-10-24-owner-interview.md) (P1, P2, P15, P18, P24, P28, P30, P37, P46).
- [Owner direction note 2026-10-31](../notes/2026-10-31-storytelling-owner-direction.md) (S1–S22).
- [Delivery plan](2026-10-31-storytelling-delivery-plan.md); [traceability matrix](2026-10-31-storytelling-traceability-matrix.md); [current-state assessment](2026-10-31-storytelling-current-state-and-reconciliation.md).
- [Managed platform contract](../../../../docs/managed-platform-contract.md) (G-REVOCATION, line 103).
