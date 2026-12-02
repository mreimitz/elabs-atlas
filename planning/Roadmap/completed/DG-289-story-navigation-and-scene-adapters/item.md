---
type: "Roadmap Item"
title: "Story navigation controller and the scene adapter contract"
description: "Build the pure navigation model shared by Present and Explore (Continue, Explore with contextual return, Return, Back over actual history, Go to, Map, deep links without fabricated history, per-instance return for repeated linked sections) and the scene adapter contract (load, render, focus, local beats, pause, dispose, capture/restore, static fallback, accessible description) that every scene type implements, with session state living only in the open tab."
tags: ["roadmap", "DG-289"]
timestamp: "2026-12-02T04:57:15Z"
status: "done"
depends_on: ["DG-288"]
effort: "M (4–5 days)"
mcp: "n/a: navigation controller in the viewer, no new capability"
priority: "P1"
---

# Story navigation controller and the scene adapter contract

## Goal

Build the pure navigation model shared by Present and Explore (Continue, Explore with contextual return, Return, Back over actual history, Go to, Map, deep links without fabricated history, per-instance return for repeated linked sections) and the scene adapter contract (load, render, focus, local beats, pause, dispose, capture/restore, static fallback, accessible description) that every scene type implements, with session state living only in the open tab.

## Why it matters

Owner decisions S2, S3 and S16: branching stories with a clear main route, detours that return to the actual origin, and nothing stored about a session. One controller keeps both modes, the handout order and MCP navigation claims consistent; the adapter contract is what lets a diagram, a demo or a video take the whole stage without the controller knowing their internals.

## Milestones

- [x] Navigation model as a React-free module with the 15 concept cases encoded as unit tests, including nested detours and the same linked section visited twice.
- [x] Adapter contract typed and documented; a placeholder adapter and a test-only stub adapter prove it (the slide adapter is DG-223's, the native adapters DG-290's); capability flags drive the controls shown.
- [x] Keyboard map (Right/Continue, Down/Explore, Up/Return, Left/Back, M/Map, Escape rules for frames) and reduced-motion behaviour documented in docs/keyboard.md.
- [x] State survives a reload within the tab only (URL plus session storage under the account prefix); closing the tab ends the session; nothing is written to the server (test).

## Linked research

- [RS-18](/Research/RS-18-presentation-asset-governed-slide/topic.md)
- [RS-26](/Research/RS-26-story-platform-investigations/topic.md)

## Commitment

Approved roadmap commitment: the owner approved the storytelling delivery plan ([delivery plan](/Research/RS-18-presentation-asset-governed-slide/outputs/2026-10-31-storytelling-delivery-plan.md)) on 2026-10-31 (decision S23). The item stays planned until it is briefed and starts only after RS-26 studies 2 (nested reuse and contextual return) and 10 (renderer ownership between reveal.js and the controller) have closed. Phase 1, last item; DG-223 (amended), DG-290, DG-291 and DG-292 wait for it.

## User problem and resulting behaviour

A presenter who takes a question, dives into the architecture detail and dives again into security must come back to exactly where the conversation left off, with the diagram's camera where it was (S3, concept §4). A reader who opens a deep link into a detail must not get an invented "Back" to a scene they never saw. The same demo scene entered from the main route continues to Evidence, entered from Architecture returns to Architecture (concept §5, the decisive test). Nothing of this is derivable from the canvas layout or from a slide index.

After this item:

- One React-free module, the **navigation controller**, owns the current scene, the current beat, the active route, a return stack of visit contexts (origin scene, beat, native view state capture, route and next planned stop), and the actual history. Its operations are Continue, Explore (with a choice list when several branches exist), Return, Back, Go to, Continue main story, Jump from map, and Enter by deep link.
- Repeated instances of one linked section are distinct nodes (instance path + source scene id, authoring §7); the return point belongs to the visit, never to the shared scene.
- A deep link `#story/<id>/<scene-id>[/<beat>]` opens the scene with no return stack and no history, offering "Story overview" and "Start the main route" instead of Back (concept §4). The URL identifies story, revision or publication and scene, never confidential context.
- The **scene adapter contract** is the only way a scene type meets the controller: `load`, `render`, `focus`, optional `beats` (count, go to, next, previous), `pause`, `dispose`, optional `capture`/`restore` of transient state, `staticFallback`, `accessibleDescription`, and capability flags that decide which controls the chrome shows. A placeholder adapter (for restricted, withdrawn, missing) and a test-only stub adapter with beats and capture prove the contract; the slide adapter is DG-223's (amended) over whichever renderer study 10 decides, the native adapters are DG-290's.
- Session state lives in the open tab only (S16): the URL carries scene and beat; the return stack and history live in `sessionStorage` under the account prefix of [account-storage.ts](../../../../src/managed/account-storage.ts) so a reload within the tab restores them, another account on the browser never reads them, and closing the tab ends the session. Nothing is written to the server.
- Keyboard: Right or Space = Continue (labelled "Next reveal", "Next scene", "Finish section" or "Return to …" by what it will do), Down = Explore, Up = Return, Left = Back, M = Map, Home = story overview; Escape leaves a frame or closes the map but is never the only way out of a cross-origin frame (concept §4). Reduced motion: same destinations with instant changes.

## Scope

1. **Controller module** `src/story-player/navigation.ts` (name per study 2; React-free, no DOM): state type, operations, deep-link parsing, and the capability negotiation with adapters. Pure functions over the DG-288 manifest; no fetches.
2. **Fifteen concept cases as tests** (concept §14): linear path, nested detail, shared destination, actual history, deep link, native interaction (keys stay local), resource lifecycle (pause and dispose called in order), reader comprehension (explanation present per scene), permission loss (placeholder replaces the scene and clears captured state), demo failure (fallback keeps navigation), stable session (manifest unchanged after a republish), authoring parity (not this item; recorded as covered by DG-227), device/accessibility (keyboard map), handout order (default route order equals the controller's Continue chain from the entry scene), pilot review (not this item; DG-230). Plus the authoring §7 cases: same section twice, section reached from two origins, source scene deleted, nested instance stack bounded.
3. **Adapter contract** `src/story-player/adapter.ts`: TypeScript interface, lifecycle order documented (load → render → focus; pause and capture on leave; dispose when evicted from the adjacent-scene cache), the capability flags (`beats`, `capture`, `native`, `frame`, `media`), the static fallback and accessible description every adapter must supply. The runtime keeps the active scene and a bounded cache of adjacent scenes (concept §12); the cache size is a parameter set by study 8.
4. **Placeholder adapter and stub adapter.** The placeholder adapter renders the DG-288 placeholder with the authored fallback. A stub adapter under `tests/` exposes beats, capture and restore and records every lifecycle call; it exists to prove the contract and the control strip without a renderer. The slide adapter (fragments and story stepping as beats) is DG-223's as amended and is not in this item.
5. **Tab-only state.** Serialisation of controller state to the URL (scene, beat) and `sessionStorage` (return stack, history, captures that are serialisable); the storage key uses the account prefix and is cleared at sign-out with the rest of `atlas.managed.*`.
6. **Keyboard map and reduced motion** documented in `docs/keyboard.md` under a new "Stories" section; shortcuts stop when a text field, media control, active canvas or frame owns focus (concept §4; `docs/keyboard.md` "When shortcuts are ignored").
7. **Chrome controls** (shared by DG-291 and DG-292): the control strip component that renders the controller's available operations with their computed labels; it is the only UI this item ships, and it is used by the stub-adapter browser test.

## Exclusions

- Native adapters (diagram, illustration, document excerpt, image, demo, video): DG-290. Presenter view and audience window: DG-291. Explore opening, map screen, endings: DG-292 (the map data comes from this controller; the map UI does not).
- No server storage, resume across tabs or devices, progress or analytics (S16). No guest sessions (S12). No steering or mirroring of external frames (S17). No offline player (S18). No polls, co-presenting, recording or adaptive routes.
- No change to the diagram walkthrough's own controls ([src/story/story-nav.ts](../../../../src/story/story-nav.ts), `story-store.ts`): a diagram scene reuses them through its adapter in DG-290.

## Dependencies and blocking decisions

- Owner decision U3 (2026-11-06, after RS-26 study 6 [note](../../../Research/RS-26-story-platform-investigations/notes/2026-11-06-study-6-session-manifest.md)): an open tab replaces a scene the reader may no longer read with its placeholder at the reader's next step and at the latest at the existing 10-minute browser recheck; no extra polling. This item's tab test asserts both; the platform contract's revocation line is updated when this item lands.

- Items: DG-288 (manifest shape, placeholder shape), DG-287 (ids, routes, connections).
- Studies: RS-26 study 2 (blocking: the instance-context model and the bound on nested depth), study 10 (blocking for the slide adapter only: reveal.js under the controller versus the static renderer with Atlas stepping; confirms or amends P15). Study 8 sets the adjacent-cache size; until then the parameter defaults to one scene each side and the item says so.
  - Study 10 decision, **confirmed by the owner 2026-11-06** (recommended by the study on 2026-11-01, [note](../../../Research/RS-26-story-platform-investigations/notes/2026-11-01-study-10-renderer-ownership.md); it amends P15; the owner confirmed the amendment): "Slide scenes render with the shipped static renderer plus an Atlas stepper, in Present, Explore and export alike; the controller owns every key and gesture; DG-223 keeps milestones 1, 2, 5 and 6 (milestone 5 reads "fonts self-hosted", its "controls off" part becomes moot) and gains a task to rebuild the template's transitions, animations and auto-animate in CSS; DG-223 gives up the reveal.js `SlideDeck` with `@revealjs/react`, reveal's key handling and acceptance addition 4 (self-hosted reveal assets), and acceptance addition 2 holds trivially; P15 is amended as follows: own primitives on the fixed 16:9 canvas stay (P30 unchanged), reveal.js is not used as the engine."
  - What it means here if confirmed: the slide adapter steps beats itself (every step form of the compiler: open, closed, `only` and list), so no second fragment index exists and the reveal risk below no longer applies. If the owner keeps P15, the risk and its mitigation stand, and the study measured the drift they guard against (with reveal's keyboard on, End and ArrowDown moved reveal while the controller stayed put).
  - Study 2 decision ([note](../../../Research/RS-26-story-platform-investigations/notes/2026-11-06-study-2-nested-reuse-and-return.md)): DG-289 keeps an explicit, tab-local return stack of frames `{origin, beat, capture, routeIndex, via}` whose origin is the instance path plus the element id; Explore pushes one frame (refused at 8 frames), Return and Continue at a branch end pop one and hand its capture back to the scene, Go to, Map and a route switch clear the stack, Back restores the stack it had, a deep link starts with an empty stack and history, and a reload restores the stack from the tab only when every origin still resolves; Continue inside a reused section follows the section's own scene list, and a section that ends as a stop of the active route or enclosing section continues that sequence, its completion exit applying only when it was reached off the sequence (owner decision 2026-11-06); DG-294 names every instance by its instance path, maps exits per instance in the consumer's coordinates, keeps the include budget of 3 nested levels, and has the compiler report an exit that contradicts the route.
  - What it means here: `navigation.ts` carries the frame stack, the history snapshots and the entry flag; the session entry is restored only when every frame's origin resolves in the manifest, otherwise the hash's scene opens as a deep link; `history` needs a cap the study did not measure. Two choices await the owner (the note's questions 1 and 2): what Continue does when a reused section ends on the main path, and what the ninth side trip does.
- Owner decisions: S2, S3, S16, S21 (routes), S14 (manifest fixed), P18 (fragments, deep links, overview as live features), P37 (every reader may present, so the controller has no presenter-only operation; presenter-only surfaces are DG-291's).

## Module boundaries and contracts

- New folder `src/story-player/` with `navigation.ts`, `adapter.ts`, `state-storage.ts`, `controls.tsx`; `navigation.ts` and `adapter.ts` are React-free and import nothing from `src/spec/` beyond types.
- Reuses `src/managed/account-storage.ts` for the prefix and sign-out clearing; reuses the hash route helpers in `src/routes/use-hash.ts` for the deep-link form.
- The adapter interface is the contract DG-290, DG-223 (amended) and DG-291/292 implement or consume; it is documented in `docs/` (a "Story player" section) with the lifecycle order and the capability flags.
- Server: nothing. Every content fetch an adapter makes goes through the existing authorized asset and document routes (DG-288 scope 5).

## UI states and recovery

Only the control strip is UI here; the stage is the adapters'.

- **Light and dark, desktop and phone.** The strip uses brand-ui buttons with the computed labels; on phone widths it collapses to Continue, Return and Map with the rest behind a menu, and never covers the stage's focus target.
- **Keyboard.** Every control has the key from the map and a visible focus ring; the strip is in the tab order before the stage so a frame can never trap the keyboard (concept §4).
- **Empty.** A story with one scene shows Continue disabled and no Explore; a story without routes (impossible after DG-287, but a stale manifest could) shows "Story overview" only.
- **Populated.** At a branch end Continue reads "Return to <origin title>"; with several branches Down opens a labelled list with estimates; "4 of 6 main scenes visited" never counts revisits (concept §4).
- **Restricted.** A placeholder scene shows the fallback text and keeps every navigation control; Explore into a restricted branch is listed as "unavailable", title withheld.
- **Failure.** An adapter that throws in `load` is replaced by its static fallback and the controller logs the scene id (no notes, no URLs); if the fallback is missing the placeholder adapter is used.
- **Recovery.** A reload restores scene, beat, stack and history from the tab; a corrupt storage entry is discarded and the scene opens as a deep link (no history), with a one-line notice.

## Acceptance criteria

1. The fifteen concept §14 cases and the authoring §7 cases each exist as a named unit test over `navigation.ts` and pass (local).
2. The demo scene entered from Architecture returns to Architecture; entered on the main route it continues to Evidence; both assertions in one test over the concept §5 story (local).
3. Back after a Go-to restores the actual previous scene and its detour context, including a captured native state object passed through unchanged (local).
4. A deep link into a detail scene produces an empty stack, an empty history, and the operations `overview` and `start-main-route` only (local).
5. Visiting the same linked section instance twice and two instances of the same section keep separate return points; the test asserts no cross-talk of captures (local).
6. Leaving a scene calls `pause` then `capture` on its adapter and `dispose` when it leaves the adjacent cache; returning calls `restore` before `focus`; the order is asserted with a recording adapter (local).
7. A manifest re-fetched mid-session with a scene turned `restricted` replaces that scene by the placeholder adapter and drops its capture (local).
8. State round-trips through the URL and `sessionStorage` under the account prefix; a second account's prefix reads nothing; sign-out clears it; no network request is made by the controller (browser test with request logging).
9. The keyboard map works on the stub adapter in the hosted app, shortcuts stop in a text field and inside a frame, and `prefers-reduced-motion` yields instant transitions (browser test).
10. `docs/keyboard.md` has the Stories section; `pnpm format:check` passes on it, and a unit test asserts that every shortcut the controller exposes appears in that section's table (`pnpm check` has no docs link check today).
11. The control strip's screenshots in light and dark at 1280 px and 390 px match committed baselines; a clipped or off-viewport control fails the test (screenshot test with brand-ui themes).

## Verification and evidence

- Local: `node --test` suites for `navigation.ts`, `adapter.ts` and `state-storage.ts`.
- Browser: Playwright on the hosted app for criteria 8, 9 and 11, using the pilot story with a synthetic envelope fixture that has one detour and one deep link.
- Hosted: walk step `storyNavigationWalk` opens the pilot story in the player, takes a detour, returns, deep-links into the detour and asserts the absent Back (rule one-hosted-ui).
- Database: none (no server change).
- Production: none until DG-291.
- Milestones map: 1 local; 2 local + browser; 3 docs + browser; 4 browser.

## Compatibility and migration

- The diagram walkthrough's `&step=n` hash, `story-store.ts` and DG-18 `#present` keep working unchanged; the story player uses a distinct hash prefix (`#story/…`) chosen so `presentation-mode.ts` does not treat it as its own.
- No stored data; nothing to migrate (S16).
- The adapter contract is new; the DG-223 renderer adopts it under the amendment rather than keeping reveal.js's own navigation as the outer loop.

## Risks and assumptions

- Risk: study 10 keeps reveal.js and its internal navigation fights the controller (two sources of truth for the current fragment). Mitigation: the slide adapter owns the reveal instance and exposes only `beats`; the controller never reads reveal's index as identity (concept §12).
- Risk: `sessionStorage` quotas with large captures (a diagram camera is small; a demo frame captures nothing per S17). Mitigation: captures are typed per adapter and bounded; the storage test writes the largest allowed capture.
- Assumption: a bounded stack depth from study 2 (the document include depth of 3 is the starting point) is enough for nested detours in real stories.
- Assumption: phone widths need Continue, Return and Map only; DG-292 validates with an unbriefed reader.
