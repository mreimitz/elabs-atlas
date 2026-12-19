---
type: "Roadmap Item"
title: "Present mode: presenter view, audience window, interruptions, detail and return"
description: "Let anyone who can read a story present it: a presenter view with notes, next stop, route progress and timer, an audience window that follows native state only (scene, beat, diagram camera, video play state), interruptions handled by Explore-and-return and Go-to, resume to the actual origin, revocation and demo failure shown as authored fallbacks, on desktop with keyboard and remote-clicker keys."
tags: ["roadmap", "DG-291"]
timestamp: "2026-12-19T08:59:10Z"
status: "done"
depends_on: ["DG-289", "DG-290", "DG-223"]
effort: "L (8–10 days)"
mcp: "follow-up DG-335 (global waiting-screen design authoring; story overrides and reads in-item)"
priority: "P1"
---

# Present mode: presenter view, audience window, interruptions, detail and return

## Goal

Let anyone who can read a story present it: a presenter view with notes, next stop, route progress and timer, an audience window that follows native state only (scene, beat, diagram camera, video play state), interruptions handled by Explore-and-return and Go-to, resume to the actual origin, revocation and demo failure shown as authored fallbacks, on desktop with keyboard and remote-clicker keys.

## Why it matters

Journey 3 of the storytelling brief and owner decision S5: live presenting belongs in the first usable release. This is where routes, beats, detours and recovery meet a real audience.

## Milestones

- [x] Presenter view and audience window synchronized through the navigation controller in the browser (two windows, native state only, per S17).
- [x] Interruption cases: Explore detour and return, Go-to and Back over actual history, deep link into the middle without fabricated history (browser test).
- [x] Failure cases: revoked scene, unavailable demo, missing video each show the authored fallback and the story continues (browser test).
- [x] Performance within the RS-26 study 8 budgets on the representative story; keyboard, light/dark, reduced motion and phone-width presenter view (on that device only, owner decision 2026-11-06) states recorded.

## Linked research

- [RS-18](/Research/RS-18-presentation-asset-governed-slide/topic.md)
- [RS-26](/Research/RS-26-story-platform-investigations/topic.md)

## Commitment

Approved roadmap commitment: the owner approved the storytelling delivery plan ([delivery plan](/Research/RS-18-presentation-asset-governed-slide/outputs/2026-10-31-storytelling-delivery-plan.md)) on 2026-10-31 (decision S23). The item stays planned until it is briefed and starts only after RS-26 studies 4 (presenter and audience window ownership and channel) and 8 (observed shell, scene and map times) have closed. Phase 3, with DG-292 in parallel; it absorbs the presenter window and deep-link milestones of DG-223 (amended) and is the item DG-295 and DG-296 wait for.

## Story workflow correction (owner 2026-11-13)

The owner approved the [workflow review](../../../Research/RS-18-presentation-asset-governed-slide/outputs/2026-11-13-story-workflow-ux-review.md) for implementation. These requirements supersede any ambiguous default-entry or presentation-return wording below:

- A fresh open of an existing story shows **Storyline in viewing mode**: an ordered overview of all permitted scenes and routes with previews. Opening never writes content or implicitly enables editing. Explicit scene links keep their scene.
- Storyline, reading a scene and authoring share one correctly titled story asset tab. Storyline is directly reachable, including from scene reading and authoring. Edit story deliberately enters authoring; creation remains an explicit authoring flow. Activating an existing authoring tab preserves its unsaved context.
- Present uses the version currently being viewed or edited, clearly labelled, after saves complete successfully. Failure blocks launch with a recovery message; it never substitutes an older publication.
- Exit presentation returns to its launch context; a direct presentation link returns to Storyline. Scene and route context and keyboard focus are retained where applicable.
- Verification covers Home/tree/search/direct links, one tab identity, explicit edit/Done, preview and route discovery, published versus draft presentation, save failure, direct presentation exit, keyboard and desktop/phone in both themes. Restricted scenes disclose no title or thumbnail.

This is a coordinated correction across Explore, Studio, Present and shell navigation. Existing broader milestones remain open until independently proven. The UI correction itself adds no hosted mutation or MCP capability; any necessary API change must carry its own documented contract and MCP disposition.

### Presenter chrome correction — owner decision 2026-11-13

Remove the entire extra row above the presenter containing the version label and Storyline button. This supersedes the earlier requirement to display a source-version label in that row. Present still uses the selected saved or published version, and the existing End/Close controls retain their launch-context and direct-link return behavior. The presenter must occupy the available viewport without outer-page scrolling when resized; its notes and compact layout may scroll within their own panels.

### Presenter panel resizing — owner decision 2026-11-13

The presenter can resize the divider between the two columns, the divider between the current scene and story map, and the divider between scene previews and notes. Use shared accessible split controls with pointer dragging, keyboard resizing, visible focus and minimum panel sizes. Resizing changes only the presenter's workspace: it must not advance a scene, alter story content, or change the audience window. Keep the selected proportions during the current presentation and window resizing; reset them for every new presentation, with no browser persistence. The compact phone layout remains available without desktop split controls or outer-page overflow.

## Independent presentation sessions — owner decision 2026-11-13

Every fresh presentation launch is independent, even when the same person presents the same story twice in one browser. Each presenter uses its own audience window, projector or screen share. The owner explicitly retained same-browser audience synchronization; live audience delivery across devices and a server relay remain excluded.

This supersedes the story-wide "last presenter wins" decision from study 4. Each launch has an opaque session identity, and audience windows join that exact presentation, never a wildcard story channel. Scene, beat, pointer, blanking, native media/camera state, forwarded keys, readiness and End affect only the matching session. Reloading a presenter or its audience retains the pairing; reopening the audience rejoins the same presentation. A fresh launch or copied presenter link must not silently take control of an existing presentation.

Missing or malformed audience identity fails closed with a usable message. Account changes close the active transport. Session identity routes messages but grants no content access; every audience still fetches and authorizes its own content. Rehearsal remains local and sends no audience claims or frames. No story content, presentation session, or navigation state is written to the server.

Required proof: two presenters and two audiences in one browser context, on the same story, stay independent through navigation, blanking, pointer activity, audience keyboard input, reload/reopen, and End. Separate browser contexts alone do not prove this boundary. Existing source-version selection, saved-edit flush, Storyline return and scroll/focus behavior must continue to pass.

## User problem and resulting behaviour

A presenter in a customer meeting needs two surfaces: what the audience sees, and what only the presenter sees (notes, the next action, where the route stands, the detours available from here with their lengths and a promise that each returns here). The presenter is interrupted by questions, leaves the route to answer, and must come back to exactly where the story was, not to a guess (premium §5 interruption-and-return contract 1–5; concept §4 "deep link fabricates no history"). The audience follows as the presenter moves; it must never see presenter notes, a search box, or a dialog the presenter opens to find something (premium §5 "Show to audience" commit). A revoked scene, a demo site that refuses framing, or a missing video must not stop the meeting (S14, concept §10).

Today Atlas has a canvas presentation mode for one diagram (`#present`, [presentation-mode.ts](../../../../src/interaction/presentation-mode.ts)) and DG-223's draft plans a reveal.js presenter window over the notes plugin with BroadcastChannel sync. Neither knows routes, sections, connections or scenes of other kinds.

After this item:

- **Present** is a button on a story for everyone who may read it (P37). It opens the presenter view in the current tab and offers "Open audience window"; the audience window is the DG-289 player in stage-only layout, following the presenter's scene, beat and the native state DG-290 adapters expose (diagram camera and step, video play state), nothing else (S17: no external-frame steering; the audience's demo frame is activated by the presenter's Start demo as a scene-level command and loads independently).
- The presenter view shows: the current scene as a reduced stage, the notes for the scene (S15: notes are visible to everyone who can read), the next action label ("Continue: Evidence", "Explore: Engine"), the route position (section n of m, scene i of k, beats), the elapsed time and the planned time per section when authored, the Explore list for the current scene with each detour's length and the "returns here" or "continues to …" mark (concept §5), and a search over the story's scenes that commits only through "Show to audience".
- Interruptions: Explore from the presenter view runs the detour on both windows; Return brings both back to the origin scene with its restored state; Go-to jumps and records a real history entry; Back goes over actual history only; a deep link into the middle starts there with an empty history and an "Up" to the section (concept §4).
- Waiting screen and pause: B shows the authored waiting screen and pauses media. The active control is red and the presenter preview shows an explanatory overlay. Navigation stays private until explicit resume (owner amendment below).
- Failure: a scene whose capability changed to `fallback-only` or `none` since the manifest was fetched shows the authored fallback and the presenter view says why in one line ("Access to <title> was removed") without leaking details; a demo that cannot frame shows the DG-290 fallback on both windows; the story continues.
- Ends: the last scene of the route shows the authored ending; "End story" closes the audience window's stage to the ending card and returns the presenter view to the story page.

## Waiting screen amendment (owner 2026-11-13)

The owner replaces black audience output with a designed waiting screen, approves one Atlas-wide default maintained through Design, and permits a story-specific override. Both use ordinary slide composition with layouts, text, logos and artwork. The owner explicitly chose private navigation while waiting: the audience remains covered until the presenter presses the toggle again to resume.

Acceptance:

- One published shared default applies regardless of a story's chosen design. A story override takes precedence; removing it restores inheritance. Existing stories need no migration.
- Design owners maintain the shared screen through the normal draft, review and publication flow. Story editors maintain their own override through normal source edits, undo and save. Readers cannot change either through the UI or API.
- Both authoring paths use the existing slide editor and renderer, with one static slide and authorised artwork. Waiting content is not a story route stop and is excluded from slide numbering, navigation and handouts.
- Clicking the waiting-screen button or pressing B covers the audience immediately and pauses media. Next, Back, search and other navigation remain private; explicit resume reveals the presenter's current selection. Navigating to media while waiting must not start audience playback.
- While active, the button is visibly red and exposes its pressed state accessibly. A clear, nonblocking overlay over the presenter's current-slide preview says “Audience is seeing the waiting screen.” The slide and notes stay available to the presenter. Without an audience window, the status accurately describes the waiting screen as armed.
- Missing, invalid or unreadable waiting content shows a built-in neutral waiting message, never an uncovered slide. The audience resolves content under its own permissions and never receives presenter notes.
- Verify default/override precedence, save/reload, permission refusal, missing artwork, two-window waiting/resume, media pause and keyboard behavior. Inspect desktop and phone, light and dark. Unit results alone do not establish hosted-browser proof.

The amendment supersedes earlier references in this item to black output and navigation automatically unblanking. It does not complete the wider Present-mode item. Live presenting remains hosted-only; offline presenting stays excluded.

## Scope

1. **Presenter view** (`src/story-player/present/presenter-view.tsx`): the layout above with light and dark variants; the notes rendered with the safe Markdown renderer; the next-action label computed by the DG-289 controller (`nextAction()`), never by the view.
2. **Audience window** (`src/story-player/present/audience-window.tsx`): the DG-289 player with `stageOnly`, no control strip, a visible outside-frame "Leave demo" control (DG-290); opened with `window.open` on the same origin; refuses to render notes under any state.
3. **Window channel** (`src/story-player/present/channel.ts`): the presenter holds the controller; the audience window holds a follower that applies controller events (scene, beat, native state) and reports readiness and media state back; the channel is scoped to the independent presentation session under the owner decision above. Study 4 selected BroadcastChannel; its earlier story-wide takeover rule is superseded. Messages carry ids and state only, never content; the audience window fetches its own manifest with its own session (DG-288), so a reader who may not read a scene sees the placeholder even when following a presenter who may.
4. **Interruption-and-return**: Explore, Return, Go-to, Back and deep link exactly as DG-289 defines; this item adds the presenter-view affordances (the Explore list with lengths, Go-to search, Return button with the origin's title) and the browser tests over two windows.
5. **Timer and planned time**: elapsed since Present started, per-section planned minutes from the envelope (DG-287), a pace indicator (ahead or behind by m:ss); kept in the tab only (S16).
6. **Keyboard and clicker**: the DG-289 map plus B (blank), N (notes focus), S (search), Escape backs out of search and dialogs before anything else ([docs/keyboard.md](../../../../docs/keyboard.md) "Escape backs out one layer"); remote clickers send PageDown/PageUp or Right/Left: both advance and go back; documented in the keyboard page's Stories section.
7. **Phone width**: the presenter view at phone width keeps notes, next action and Continue/Back/Return for use on that device. It is not a remote control for another device. Audience synchronization stays within one browser; a phone on another device is a reader. Cross-device remote control and a server relay remain excluded by the owner decisions above.
8. **Deep links**: `#story/<id>/<scene-id>[/<beat>]` from DG-289 opens in Present when `&present` is appended, mirroring the diagram page's `&present` ([use-hash.ts](../../../../src/routes/use-hash.ts)); this absorbs DG-223's "presentation page and deep links" milestone for story scenes.
9. **Revocation mid-session**: the follower and presenter re-authorize a scene at every fetch (DG-288); on 404 or a `restricted` status the placeholder adapter renders; the presenter view's one-line notice; no retry storm (one re-fetch on the next navigation).
10. **Rehearse**: Present without an audience window, started from the story menu by anyone who may present (P37); the same presenter view, timer, pace and next-action label, with the stage shown inline in the presenter view instead of the second window; ending the rehearsal returns to the story page and leaves nothing behind (S16).

## Exclusions

- Explore chrome for a reader alone (map, explanations, endings): DG-292. Readiness report before presenting: DG-295. Follow-up document: DG-296.
- Server-side session storage, resume on another device, analytics (S16); guest sharing of the audience window (S12: signed-in colleagues only; the audience window is a signed-in tab); steering, mirroring or screen-sharing the external demo (S17); offline presenting (S18); polls, remote co-presenting, recording, adaptive routes (brief); slide rendering itself (DG-223 amended).

## Dependencies and blocking decisions

- Items: DG-289 (controller, history, state storage, keyboard map), DG-290 (native adapters with capture/restore and fallbacks), DG-223 amended (slide scenes under the controller; study 10 decides whether reveal.js stays), DG-288 (manifest, re-authorization), DG-287 (planned minutes, notes, endings in the envelope).
- Studies: RS-26 study 4 (blocking: who owns focus and state between the two windows, which channel, two-presenter conflict, cross-device), study 8 (blocking for the acceptance numbers: the representative story's observed times become the budgets this item is measured against).
  - Study 4 decision ([note](../../../Research/RS-26-story-platform-investigations/notes/2026-11-06-study-4-presenter-audience-sync.md)): DG-291 syncs the audience window over BroadcastChannel; the presenter window owns focus and all navigation state, the audience forwards its keys to the presenter and never navigates alone; the original study used story-wide newer-claim takeover (superseded by independent presentation sessions above); an audience window that reopens or reloads receives the current frame from the presenter; the audience shows "Reconnecting" after 1.5 s without a presenter; nothing is written to the server. Transport budgets (M4 Max, Chromium 153, same browser): presenter step to audience 5 ms, audience key to presenter step 5 ms, camera frame 5 ms, reload or reopen to current frame 55 ms, presenter reload to audience frame 15 ms, second-tab detection 25 ms.
  - Study 4 decisions (2026-11-06): the phone remote and cross-device sync are not in the first release (owner); Present runs in one browser and a phone opens the published story as a reader; no server relay. The audience window opens with `noopener` (lead ruling; an audience crash took the presenter down in 5/5 runs when the opener was kept) and asks for the current frame with `hello`.
  - Study 8 decision ([note](../../../Research/RS-26-story-platform-investigations/notes/2026-11-06-study-8-large-story-budgets.md)): DG-291 and DG-292 adopt these budgets for the client side: shell open 55 ms (phone viewport 60 ms, phone at 4x CPU throttle 115 ms), scene switch 45 ms, beat 45 ms, route switch 45 ms, map render 45 ms, script and layout of any one action 5 ms; no manifest resolve budget until DG-288 can be measured; measured on an Apple M4 Max with the 40-scene synthetic fixture (`tests/fixtures/stories/synthetic-large-story.json`), under load 6 to 12; DG-62's harness inherits them when it lands. Diagram budgets are provisional until DG-290 measures a real React Flow diagram.
- Owner decisions: S5, S14, S15, S16, S17, P18, P37; P36 if the audience window carries the draft-versus-publication banner DG-223 drafted.
- Resolved 2026-11-06 (owner): no phone remote and no server relay in the first release; a phone is a reader of the published story.

## Module boundaries and contracts

- `src/story-player/present/` owns both views, the channel and the timer; it imports the DG-289 controller and the DG-290 adapters and nothing from `src/managed/` beyond the manifest client and account storage.
- The controller stays React-free and window-agnostic: Present registers a listener and a follower, nothing more; one controller instance per presenter tab and one channel namespace per independent presentation session.
- Channel message contract: `{ type: "state", storyId, sessionId, revisionId|publicationId, sceneId, beat, native?: { camera?, step?, media?: { position, paused } }, blank }` and `{ type: "ready" | "media", ... }` from the follower; ids only; documented beside the DG-289 contract.
- Server: no route; the audience window uses the same manifest route and asset routes as any reader. If study 4 chooses a relay for phones, that is a new item, not a silent extension here.
- `docs/keyboard.md` Stories section lists the Present keys; `docs/managed-platform-contract.md` gains a sentence that story sessions store nothing server-side (S16) under the stories section DG-288 adds.

## UI states and recovery

Each for light and dark, desktop (1280 px) and phone (390 px), keyboard-only:

- **Before Present**: the story page's Present button; disabled with "Nothing to present" when the manifest has no scene.
- **Presenter view, populated**: reduced stage, notes, next action, route position, timer, Explore list, Return (when inside a detour, with the origin title), audience status ("Audience window open · scene 4" or "No audience window").
- **Presenter view, empty notes**: "No notes for this scene"; the next action still shown.
- **Audience window**: stage only; blank state; ending card; placeholder for restricted scenes; "Leave demo" control over frames.
- **Restricted**: the presenter who lost access to the story mid-session sees the manifest refusal as "This story is no longer available to you" on both windows; the audience follower shows the same when its own session lost access.
- **Failure**: audience window closed by the audience operator: status becomes "No audience window", presenting continues in one window; channel lost for more than the study-4 interval: audience window shows "Reconnecting…" over the last scene and never navigates on its own; presenter tab reloaded: state restored from the tab's session storage (DG-289), audience window re-attaches only to that presentation session.
- **Reduced motion**: no transitions between scenes; the diagram adapter's instant framing applies; timers still tick.
- **Keyboard**: every control reachable in the presenter view; focus returns to the stage after a dialog; the audience window takes no focus from the presenter.
- **Phone**: presenter view as remote (notes, next action, Continue/Back/Return); if cross-device is not available, the page says "Opens on this device only".

## Acceptance criteria

1. On the pilot story, Present opens the presenter view and "Open audience window" opens a second same-origin window that shows the current scene without notes; Continue on the presenter advances both windows to the same scene id and beat (browser test over two pages).
2. Explore from the presenter view enters the detour on both windows; Return lands both on the origin scene with the diagram camera and step restored (browser test, assertions on the DG-290 adapter state).
3. Go-to jumps and records a history entry; Back after Go-to returns to the scene before the jump; a deep link with `&present` into the middle starts with Back disabled and Up to the section (browser test).
4. The presenter's search dialog is never mirrored: the audience page's DOM contains no search or notes elements at any point of the test; "Show to audience" moves both (browser test).
5. B shows the waiting screen and pauses media; navigation keeps the waiting screen visible until explicit resume. The active button is red and an overlay explains the audience state above the presenter preview (browser test; owner amendment below).
6. Revoking access to a scene's folder mid-session (database fixture) makes the next navigation to that scene show the placeholder on both windows with the one-line notice, and the following Continue works (database + browser test).
7. A demo scene whose test page refuses framing shows the fallback on both windows and the story continues (browser test with a local page, as DG-290).
8. Closing the audience window sets the status to "No audience window" and presenting continues; reopening re-attaches to the same scene (browser test).
9. Nothing about the session reaches the server: the browser test's request log over a full run contains only manifest, asset and existing session routes, no POST or PUT (S16).
10. Remote-clicker keys PageDown/PageUp advance and go back; Escape in the search dialog closes it and not the story (browser test).
11. Light and dark screenshots of the presenter view (populated, empty notes, detour, blank, restricted) and the audience window (scene, blank, ending, placeholder) at 1280 px and 390 px match committed baselines; a clipped or off-viewport element fails the test (screenshot test).
12. Within the RS-26 study 8 budgets for scene change in the audience window after a presenter key press on the representative story: scene switch 45 ms and beat 45 ms in the player, script and layout 5 ms, plus the study 4 transport budget of 5 ms from presenter step to audience.
13. Two independent presenter/audience pairs for the same story in one browser context never steer, blank, point into, or end each other; reload and audience reopening retain the matching session.
14. Rehearse opens the presenter view with the stage inline and no audience window, walks the default route with the same keys, and leaves no server trace (browser test; request log as in criterion 9).

## Verification and evidence

- Local: unit tests for the timer and pace arithmetic and for the channel message encoding (ids only).
- Database: criterion 6 through the managed DB suite `story-manifest` (DG-288) extended with a revocation-during-session case.
- Browser: Playwright with two pages in one context for criteria 1–5, 7–8, 10 and 11.
- Hosted: walk step `presentWalk` opens the pilot story in Present, opens the audience window, continues three scenes, explores and returns, and reads the audience scene id after each move (rule one-hosted-ui: every hosted feature adds a walk step).
- Production: a presenter on a real projector with an outside demo is a DG-456 pilot observation, together with the demo framing behaviour of DG-290.
- Milestones map: 1 browser two-page; 2 browser; 3 database + browser with local page; 4 study-8 budgets plus the screenshot set.

## Compatibility and migration

- The diagram page's `#present` mode and `&present` parameter are untouched; a story's Present is a separate route under `#story/…`.
- DG-223's presenter-window and deep-link milestones move here (DG-223 amendment of 2026-10-31, approved by S23); DG-223's brief stands as amended.
- Nothing is stored server-side; nothing migrates. The tab's session storage keys follow the DG-289 state-storage module under the account prefix ([account-storage.ts](../../../../src/managed/account-storage.ts)) and are cleared at sign-out like the rest.

## Risks and assumptions

- Risk: study 10 may replace reveal.js, which changes how slide fragments appear as beats in the audience window; the channel carries beat indices, not reveal state, so Present is insulated by design, but the risk is scheduled by making DG-223 (amended) a dependency.
- Constraint: BroadcastChannel is same-browser only. Independent presenters use their own audience window, projector or screen share; live joining and remote control from another device require separately approved work.
- Risk: the audience follower that re-authorizes per scene may show a placeholder the presenter does not see (different rights); this is correct behaviour (concept §10 demo honesty, S14) and is stated in the presenter view's status.
- Assumption: everyone who can read may present (P37) means no new permission or audit event; the audit of reads stays as today.
- Assumption: the representative story for study 8 is the pilot story with the DG-290 scene mix; if the owner names a larger one, the budgets change, not the criteria.
