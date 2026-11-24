---
type: "Roadmap Item"
title: "Explore mode: independent exploration with orientation, explanations and endings"
description: "Let a reader open a story alone: an opening that orients, a map that shows where they are, scene explanations in place of spoken narration, accessible navigation on desktop and phone, optional detail they can enter and leave, and endings that suggest what to read next; it consumes the same session manifest and navigation controller as Present and hides presenter notes as a mode, not as a secret."
tags: ["roadmap", "DG-292"]
timestamp: "2026-11-24T11:59:34Z"
status: "done"
depends_on: ["DG-289", "DG-290", "DG-223"]
effort: "M (4 days)"
mcp: "n/a: explore UI, no new capability"
priority: "P1"
---

# Explore mode: independent exploration with orientation, explanations and endings

## Goal

Let a reader open a story alone: an opening that orients, a map that shows where they are, scene explanations in place of spoken narration, accessible navigation on desktop and phone, optional detail they can enter and leave, and endings that suggest what to read next; it consumes the same session manifest and navigation controller as Present and hides presenter notes as a mode, not as a secret.

## Why it matters

Journey 5 and owner decision S5: independent exploration is part of the first usable release, not a retrofit. Readers who were not in the room must understand the story without a presenter.

## Milestones

- [x] Opening, map, explanation panel, detail entry and return, endings; keyboard-only run of the pilot story recorded.
- [x] Phone width: one-column stage, touch navigation, no horizontal scroll; light and dark.
- [x] Restricted and withdrawn scenes, missing demo and video shown as fallbacks; the reader is never shown a presenter note.
- [ ] Moved to DG-123 (pilot acceptance), 2026-11-24: reader comprehension check with three colleagues on the pilot story recorded as a finding. Only the owner can run it; it does not hold this item open.

## Linked research

- [RS-18](/Research/RS-18-presentation-asset-governed-slide/topic.md)
- [RS-26](/Research/RS-26-story-platform-investigations/topic.md)

## Commitment

Approved roadmap commitment: the owner approved the storytelling delivery plan (RS-18 output "Storytelling delivery plan") on 2026-10-31 (decision S23). The item stays planned until it is briefed and starts only after RS-26 study 8 (large-story performance budgets) has closed; studies 2 (contextual return) and 10 (renderer ownership) must have closed before its dependencies DG-289 and DG-223 could land.

## Story workflow correction (owner 2026-11-13)

The owner approved the [workflow review](../../../Research/RS-18-presentation-asset-governed-slide/outputs/2026-11-13-story-workflow-ux-review.md) for implementation. These requirements supersede any ambiguous default-entry or presentation-return wording below:

- A fresh open of an existing story shows **Storyline in viewing mode**: an ordered overview of all permitted scenes and routes with previews. Opening never writes content or implicitly enables editing. Explicit scene links keep their scene.
- Storyline, reading a scene and authoring share one correctly titled story asset tab. Storyline is directly reachable, including from scene reading and authoring. Edit story deliberately enters authoring; creation remains an explicit authoring flow. Activating an existing authoring tab preserves its unsaved context.
- Present uses the version currently being viewed or edited, clearly labelled, after saves complete successfully. Failure blocks launch with a recovery message; it never substitutes an older publication.
- Exit presentation returns to its launch context; a direct presentation link returns to Storyline. Scene and route context and keyboard focus are retained where applicable.
- Verification covers Home/tree/search/direct links, one tab identity, explicit edit/Done, preview and route discovery, published versus draft presentation, save failure, direct presentation exit, keyboard and desktop/phone in both themes. Restricted scenes disclose no title or thumbnail.

This is a coordinated correction across Explore, Studio, Present and shell navigation. Existing broader milestones remain open until independently proven. The UI correction itself adds no hosted mutation or MCP capability; any necessary API change must carry its own documented contract and MCP disposition.

## User problem and resulting behaviour

A colleague who was not in the room receives a link to a story. Today Atlas can show them a diagram walkthrough (`story.steps`, `&step=n`) or a document, but nothing that joins slides, diagrams, demos and video into one path with an explanation per scene. They do not know what the story is about, how long it takes, where to start, where they are, or whether they have seen what matters.

After this item: opening a story without `present` lands on an **opening** that states the title, a one-paragraph promise, the audience, the number of scenes on each route (amended 2026-11-24: stories carry no per-scene time, owner 2026-11-19) and labelled entrances to the named routes and top-level sections. **Start** enters the default route at its first scene. Each scene shows the stage (the DG-290 adapter) and a **reader explanation** written by the author (P-free text per scene, distinct from presenter notes). A quiet navigation band shows the current section, progress on the current route only ("3 of 8 on this route", never a percentage of the whole graph), Back, Continue and the scene's Explore choices with their authored labels. A **map** opens the compiled story structure read-only with visited, current and available scenes marked by text and icon, not colour alone. Entering a detail pushes it; **Return** goes to the actual origin instance (DG-289 return stack). A route **ending** is one line under the route's last scene: the end of that route, and that the other routes are on the story page (amended 2026-11-24: a route carries no takeaway or next action, and the story file format gains no field for them, owner 2026-11-24). Presenter notes are never in the Explore payload the server returns for the mode; they stay readable to the same people in Present (S15: notes are visible to everyone who can read), so hiding them here is a mode choice, not a confidentiality measure, and the UI says so in the map's help text.

## Scope

- Opening screen built from the story envelope (DG-287 fields: title, promise, audience, routes, entrances) with Start, route entrances, section entrances and an optional authored overview asset whose hotspots are mirrored by a keyboard list.
- Scene view: stage from the DG-290 adapter, explanation panel beside the stage on desktop and below it on phone, navigation band, Explore choices, Return, Back, Map, Go to (route stops only).
- Map: read-only view of the compiled structure (scenes, sections collapsed by default, connections with meaning glyphs), visited and current marks, click or Enter to go.
- Endings: per named route, one line pointing to the story page; detail-branch ending offers Return to the named origin.
- Deep links: `#story/<id>/<scene-id>[/<beat>]` (DG-289) opens that scene with its section context, no fabricated Back history, and the bar's back leading to the story page (amended 2026-11-24, as DG-412 built it; concept §14, Deep link).
- Phone layout: one column, fitted stage, explanation and outline as the primary reading structure, large diagrams open an intentional full-screen viewer with a clear return; no horizontal scroll at 360 px.
- Fallbacks: a restricted scene shows the DG-288 placeholder (status only, no title or thumbnail), a withdrawn source shows "no longer available" with the section entry, a demo that cannot be framed shows the authored fallback and Open externally, a missing video shows poster and explanation.
- Mode switch: a person who may present sees "Present" in the story's menu; the switch keeps the current scene (same controller state).
- Walk step `exploreWalk`.

## Exclusions

- Presenter surfaces (presenter view, audience window, timer): DG-291.
- Scene rendering, beats and media lifecycle: DG-290 and DG-223.
- Resume, bookmarks, progress storage, reading analytics, "Continue where you left off" (owner decision S16, 2026-10-31: nothing is stored about sessions; state lives only in the open tab). The premium document's "Resume is offered only when progress is available" is therefore not built.
- Guest or anonymous readers (S12: signed-in colleagues only).
- Scrollable reading pages as a scene type (S13: slide-sized scenes only).
- Steering of external frames or reading their state (S17).
- Offline interactive delivery (S18: PDF handout of the default route only, DG-226).
- Polls, remote co-presenting, recording, adaptive routes, detailed analytics (brief: optional, later).
- Comments on scenes: DG-229, after the first usable release.

## Dependencies and blocking decisions

- DG-289 (navigation controller, adapter contract, tab-only state, deep links) and DG-290 (native adapters) and DG-223 as amended (slide scenes): the stage and every control come from them; this item adds no navigation semantics.
- DG-288 session manifest: the reader's manifest fixes the revision set at session start and revocation applies at once (S14); Explore consumes it unchanged.
- RS-26 study 8: the shell and scene timing budgets Explore must meet.
  - Study 8 decision ([note](../../../Research/RS-26-story-platform-investigations/notes/2026-11-06-study-8-large-story-budgets.md)): DG-291 and DG-292 adopt these budgets for the client side: shell open 55 ms (phone viewport 60 ms, phone at 4x CPU throttle 115 ms), scene switch 45 ms, beat 45 ms, route switch 45 ms, map render 45 ms, script and layout of any one action 5 ms; no manifest resolve budget until DG-288 can be measured; measured on an Apple M4 Max with the 40-scene synthetic fixture (`tests/fixtures/stories/synthetic-large-story.json`), under load 6 to 12; DG-62's harness inherits them when it lands. Diagram budgets are provisional until DG-290 measures a real React Flow diagram.
- Owner decisions: S5 (both modes in the first version), S12, S13, S15, S16, S17, S18, S21 (named routes, default route = author's main path), P37 (everyone who can read may present).
- Not blocking, noted: the premium document's optional interactive overview asset on the opening is in scope only as an authored image or diagram scene with hotspots mirrored by the keyboard list; a new "overview asset" kind is not created.

## Module boundaries and contracts

- `src/story/` keeps the diagram walkthrough as it is; Explore hosts it through the DG-290 diagram adapter and never imports its stores directly.
- New `src/story-player/explore/` (beside DG-291's `src/story-player/present/`): opening, scene view, map, ending as React components over the DG-289 controller; no compile or resolve logic in React (that stays in `src/spec/` and `server/managed/`).
- Server: the DG-288 manifest route answers one `mode` query (`explore` omits presenter notes from the payload; `present` includes them for anyone who can read, S15). Permissions are enforced on the server per scene through the manifest; the client never decides visibility.
- Tab-only state: route, position, return stack and visited set live in the controller's in-memory state; `src/managed/account-storage.ts` (keys `atlas.managed.<name>.v1:<tenant>:<subject>`, cleared at sign-out) may hold only conveniences such as "explanation panel collapsed", never progress (S16).
- Deep links follow the DG-289 hash grammar; the existing `#…&present` (DG-18 present mode) and `&step=n` grammars keep working for diagrams opened on their own.
- Walk: `exploreWalk` in `scripts/tests/managed-e2e-browser.mjs` under the `walkSteps` convention (`--only exploreWalk`).

## UI states and recovery

| State | What the person sees and can do |
| --- | --- |
| Light / dark | Opening, scene view, map and ending use brand-ui tokens only; both themes screenshot in the browser test. |
| Desktop | Stage left, explanation right (collapsible), navigation band bottom; Map as an overlay that keeps the scene mounted. |
| Phone (≤ 480 px) | One column: stage fitted to width, explanation below, outline behind a "Contents" button, Continue/Back as thumb-reachable buttons; full-screen viewer for diagrams with Close. |
| Keyboard | Tab reaches opening entrances, every control in the band, every Explore choice and every map node; Right/Left or Enter on Continue/Back; Escape closes map, full-screen viewer or explanation in that order; focus returns to the control that opened them. Screen reader hears the scene's accessible description (adapter contract) and route position on every change via a live region. |
| Empty (story without scenes or with no default route) | Opening shows "This story has no route yet" with Open in studio for editors, nothing else. |
| Populated | As described in "Resulting behaviour". |
| Restricted (reader lacks a referenced asset) | Scene shows the placeholder "Content unavailable" (amended 2026-11-24, as DG-411 and DG-288 built it), its title and thumbnail are absent from map, opening and ending, Continue still works. |
| Failure: withdrawn source, missing media, unframeable demo | Neutral unavailable state, authored fallback when present, Open externally for demos, Continue/Return remain; the surrounding route stays usable. |
| Failure: manifest refused (revoked during the session) | Scene is replaced at once by the restricted state (S14), no cached title or content remains visible; the reader can continue on the route. |
| Reduced motion | No camera flights or transitions; the same navigation and focus destinations (DG-289). |

## Acceptance criteria

1. Opening: for the mixed fixture story (DG-287), the opening shows title, promise, audience, the scene count of each route (amended 2026-11-24: no "about N min", stories carry no per-scene time, owner 2026-11-19) and one entrance per named route and top-level section; a story without routes shows the empty state (browser test).
2. Linear path: the default route of the pilot is walked with Continue only; no optional detail is forced (browser test; concept §14 "Linear path").
3. Nested detail: overview → architecture → security → Return → architecture → Return → overview restores the correct scene and adapter state each time (controller unit test in DG-289 plus browser test here).
4. Actual history: Back after a Go-to restores the actual previous scene and detour context (browser test).
5. Deep link: `#story/<id>/<detail-scene-id>` opens the detail with section context, Back is disabled, and the bar's back leads to the story page (amended 2026-11-24, DG-412) (browser test).
6. Explanations: every scene of the pilot shows its authored explanation; the Explore manifest payload contains no `notes` field for any scene (DB test on the manifest route; browser test on the DOM).
7. Map: visited, current and available scenes are distinguished by icon and text; a restricted scene appears as "Content unavailable" without title (amended 2026-11-24, DG-411) (browser test).
8. Endings: each named route ends with one line naming the route's end and pointing to the story page, with no takeaway or next action (amended 2026-11-24, owner: the story file format gains no field for them); a detail branch ends with Return to the named origin (browser test).
9. Phone: at 360 × 740 the page has no horizontal scroll, every control is reachable by touch, the diagram full-screen viewer opens and closes (browser test at phone viewport, both themes).
10. Keyboard: the whole pilot default route plus one detail and return is completed with keyboard only; the run is recorded in the item's log by its walk log and screenshot (browser test with keyboard events; amended 2026-11-24: the hosted walk step `storyKeyboardWalk` is the recording).
11. Fallbacks: restricted, withdrawn, unframeable demo and missing video each show the specified state and the route continues (browser test on a fixture story with every case).
12. Revocation: revoking the reader's access to a referenced diagram during a session replaces the scene within the DG-288 revocation window and leaves no title in the map (DB test plus browser test).
13. Timing: shell open within 55 ms (phone 60 ms), scene switch, beat, route switch and map render within 45 ms, script and layout of any one action within 5 ms (RS-26 study 8 budgets, client side), measured in the browser on the representative story.
14. Moved to DG-123 (pilot acceptance), 2026-11-24. Reader comprehension: three colleagues not briefed on the story find the takeaway, enter one topic, return and name the next action on desktop and phone; the observation is written as a finding in `docs/findings/` (observed evidence, not a test).

## Verification and evidence

- Local: controller behaviours are DG-289's unit tests; this item adds component tests for opening, map and ending rendering from a compiled fixture story.
- Database: manifest `mode=explore` omits notes; revocation case (managed DB suite, `pnpm gate --db`).
- Browser: Playwright against the hosted app for criteria 1–12 at desktop and phone viewports, light and dark, keyboard run recorded.
- Hosted: walk step `exploreWalk` (open pilot story, Start, Continue ×3, enter a detail, Return, open Map, reach the ending) — every hosted feature adds a walk step (`.claude/rules/one-hosted-ui.md`).
- Production: none required; a live check of a shared story link is recorded under DG-123 if the owner wants one.
- Not evidence: the RS-18 walkthrough prototype (`2026-10-31-storytelling-walkthrough.html`) proves prototype mechanics only.

## Compatibility and migration

- No story content exists before DG-287 (S20), so nothing migrates.
- The diagram walkthrough (`story.steps`, `&step=n`, `src/story/*`) and the DG-18 present mode (`src/interaction/presentation-mode.ts`, `#…&present`) keep working unchanged for diagrams opened directly; Explore reuses them through the adapter, never replaces them.
- Document references to a scene (`::scene`/`::section` parts, DG-224 amended) resolve to the Explore deep link of that scene.
- Inbox events and comment anchors are untouched here (DG-288, DG-229).

## Risks and assumptions

- Assumption: the reader explanation is an authored envelope field (DG-287), not derived at runtime; AI drafting of explanations happens in an external client through MCP (DG-227), never in Atlas.
- Risk: phone layout for large diagrams depends on the DG-290 adapter's full-screen behaviour; if the adapter cannot re-fit, the phone criterion fails here — covered by the adapter contract's `capture/restore`.
- Risk: without study 8 budgets the timing criterion cannot be stated numerically; the item must not land with "fast enough" as evidence.
- Assumption: S15 holds (notes are not confidential from readers); if the owner later restricts notes, the server payload rule here needs no change, only the Present mode payload does.
