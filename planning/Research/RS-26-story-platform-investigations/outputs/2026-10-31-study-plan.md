---
type: "Research Output"
title: "Study plan: the ten bounded investigations before the storytelling build"
description: "Defines, without conducting, the ten RS-26 studies: for each the question, why it blocks a roadmap item, the alternatives to compare, the evidence to produce, the decision sentence the item will receive, the bound that ends the study, and the inputs already in the repository. Order: 1, 9, 10 first; then 3, 6; then 2, 4, 5, 7, 8 alongside DG-287 to DG-289."
tags: ["research", "output", "RS-26"]
timestamp: "2026-11-18T10:43:51Z"
status: "review"
---

# Study plan: the ten bounded investigations before the storytelling build

**Standing.** This plan defines the studies; none has run. Each study ends with a decision
sentence copied into the roadmap item it unblocks and one note under `notes/` holding the
evidence. "Research more" is not an outcome: a study that cannot decide within its bound ends
with the narrowest decision the evidence supports and names the single experiment that would
change it. The items it feeds are the approved items of the
[storytelling delivery plan](../../RS-18-presentation-asset-governed-slide/outputs/2026-10-31-storytelling-delivery-plan.md)
(owner decision S23, 2026-10-31); studies 1, 9 and 10 may start now, and each item starts only
after its studies close.

**Owner decisions every study honours.** P1–P46 (2026-10-24), S1–S11 and S12–S22 (2026-10-31):
signed-in colleagues only (S12); slide-sized scenes only (S13); revisions fixed at session
start, revocation at once (S14); notes visible to everyone who can read (S15); nothing stored
about sessions (S16); no steering of external frames (S17); offline is a PDF of the default
route (S18); Presentations become Stories and extend (S19); the kinds are renamed now (S20);
authored named routes with a default (S21); full reuse in the first release (S22). Atlas calls
no model and stores no model key.

**Evidence rules.** A spike lives under `.local/review/story/study-N/` (ignored by git, like the
existing reveal spike under `.local/review/presentations/spike/`); its decisive numbers, screenshots'
descriptions and conclusions are transcribed into the study note so the evidence that matters is
inside the repository. Fixtures and tests that outlive the study land under `tests/` where the
item will keep them. Every measured number states the machine, browser and dataset.

## Order

1. **Studies 1, 9, 10 first**, in parallel: they decide DG-287's grammar and DG-223's scope,
   and every later study reads the envelope they settle.
2. **Studies 3 and 6 next**: resolver rules and the session manifest, before DG-288 is briefed.
3. **Studies 2, 4, 5, 7, 8 alongside DG-287 to DG-289**: each ends before the item that cites it
   starts (DG-289, DG-291, DG-290, DG-290, DG-291/DG-292).

## Study 1: Identity scheme and envelope grammar

- **Question** — Which identity scheme and source grammar keep story, scene, section, section
  instance, route and beat identifiers stable across edits, reordering, linked reuse and
  nesting, inside the governed Markdown envelope DG-221 shipped?
- **Why it blocks** — DG-287 (envelope and story diagnostic stage); every later item reads the
  identities (DG-288 manifest entries, DG-289 return stack, DG-294 instances, DG-296
  references); comment anchors (DG-229) and deep links (DG-289) address them.
- **Alternatives to compare** —
  (a) Author-written ids on every block (`{#id}` as the document kind uses): stable and
  explicit, but every insert needs a name and MCP writes must invent them.
  (b) Content-derived ids (hash of heading plus position): no authoring burden, but a retitle
  or move changes the id and breaks links and return stacks.
  (c) Author-written ids on scenes, sections and routes with generated, source-recorded ids for
  beats and instances (the compiler writes them back on first save): stable for navigation,
  one byte-exact rewrite per new element, and the instance id is what nested reuse needs.
- **Evidence to produce** — Grammar draft in the note; fixtures under
  `tests/fixtures/presentations/` extended with a story fixture set (slides-only deck, a
  branching story with two routes, a nested linked section used twice) and `expected.json`
  entries for the new story stage; a byte-diff test showing that reorder, retitle and insert
  keep every existing id and change only the inserted lines.
- **Decision unlocked** — "DG-287 uses scheme (x): scenes, sections and routes carry authored
  ids, beats and instances carry compiler-recorded ids, and these are the keys the manifest,
  the return stack, deep links and comment anchors use."
- **Bound** — 2 days. Ends when the three fixtures compile to the proposed structure and the
  byte-diff test passes for the chosen scheme.
- **Inputs already in the repository** — `server/managed/presentation-source.mjs` and
  `server/managed/presentation-compile.mjs` (`compilePresentation(text, contract, resolver)`,
  pure; `STAGES` per rule family); `tests/fixtures/presentations/` (`expected.json`, 33 lint
  fixtures, `pilot-ai-analysis.md`); `server/managed/document-references.mjs` for the id and
  reference grammar documents already use; `server/managed/comment-anchors.mjs` (anchor kinds
  `element`, `rect`, `story`, `entry`; `registerAnchorStrategy` is defined at line 55 and the four
  registrations sit at lines 261–264).

## Study 2: Nested reuse, contextual return and repeated instances

- **Question** — When a linked section is used twice in one story, or nests another linked
  section, how does Return bring the presenter back to the actual origin of the detour, and
  what does the controller keep to do that without server state (S16)?
- **Why it blocks** — DG-289 (navigation controller, return stack); DG-294 (nested and
  repeated instances); the owner direction that presenters return to the actual origin.
- **Alternatives to compare** —
  (a) A return stack of `(instance id, scene id, beat)` frames kept in the tab: exact origin,
  bounded memory, lost when the tab closes (acceptable under S16).
  (b) Return edges authored in the source per connection: visible to authors, but wrong for a
  section used twice unless every instance is named.
  (c) Return to the section's parent scene by structure only: simplest, but a repeated instance
  returns to the first occurrence.
- **Evidence to produce** — A pure controller prototype under `.local/review/story/study-2/` with a
  Node test over the study-1 fixture (section used twice, nested once): a scripted walk enters
  each instance, goes two levels deep, returns twice, and the test asserts the scene reached
  each time; the table of frames the stack held at each step goes into the note.
- **Decision unlocked** — "DG-289 keeps a tab-local return stack of instance-scene-beat frames;
  Return pops one frame; a route switch clears it; DG-294 names every instance so the frame is
  unambiguous."
- **Bound** — 1 day. Ends when the scripted walk returns to the correct origin in every case
  of the fixture or the note states which case needs a source change.
- **Inputs already in the repository** — `src/story/story-store.ts` (the diagram walkthrough's
  step index lives in the URL hash, line 45) and `src/story/story-nav.ts` as the existing
  stepping model; `src/managed/account-storage.ts` (per-account browser storage removed at
  sign-out, lines 4–7 and 66) as the pattern for anything the tab may remember.

## Study 3: Source compatibility, removed targets and publication impact

- **Question** — When the source of a linked section republishes with its exits renamed or
  removed, or a scene's target asset is withdrawn or deleted, what does each consuming story
  do, and where is the change refused rather than propagated?
- **Why it blocks** — DG-288 (resolver rules and placeholders); DG-294 (breaking change refused
  at approval unless aliases or a new identity; impact view; informational inbox notification,
  no Apply/Adopt gate).
- **Alternatives to compare** —
  (a) Compatibility checked at the source's approval (like the template version rules of
  DG-222-D): breaking exits refused unless aliases or a new identity are given; consumers never
  break, authors of sources carry the burden.
  (b) Compatibility checked at the consumer's next compile with a readiness error: no burden on
  the source, but a story can break between rehearsal and presenting.
  (c) Pins by default: nothing ever changes under a consumer, which contradicts the owner's
  automatic-update direction.
- **Evidence to produce** — A contract trace in the note from the existing approval refusal
  (template version rules) and the follow model (live and pinned views, approved publications)
  to the proposed section rules; a DB test plan listing each case (rename exit with alias,
  remove exit, withdraw publication, delete source, restricted source) with the expected
  consumer state (`follows`, `placeholder`, `refused at approval`) and the expected inbox event.
- **Decision unlocked** — "DG-288 resolves linked sections through the follow model with these
  per-case outcomes, and DG-294 refuses a breaking republish at approval unless aliases or a new
  identity are provided; consumers receive an informational notification and never an Apply
  gate."
- **Bound** — 1.5 days. Ends when every case has one outcome and one event, or the note names
  the case the owner must decide.
- **Inputs already in the repository** — `server/managed/document-resolution.mjs` (views,
  budgets, `MAX_DOCUMENT_PINS` = 99 at line 124) and `server/managed/document-references.mjs`
  (`DOCUMENT_BUDGETS` at lines 335–339: include depth 3, 60 embeds, 2,000,000 resolved bytes,
  4,000,000 source bytes); the approval refusal for template versions in
  `schema/managed-api.v1.json` (proposal approve description, DG-222-D); `part-republished` and
  `part-withdrawn` events and `PART_KINDS` in `server/managed/notification-services.mjs`
  (line 166: diagram, component, doc, image; no story kind yet);
  `src/managed/figures/embed-placeholder.tsx` for the restricted-part placeholder.

## Study 4: Presenter and audience state synchronization and focus ownership

- **Question** — Between the presenter view and an audience window on the same machine, which
  channel carries scene, beat and native focus state, who owns focus when both windows receive
  input, and what happens when one window closes or reloads?
- **Why it blocks** — DG-291 (Present mode: audience window with native-state sync).
- **Alternatives to compare** —
  (a) `BroadcastChannel` between same-origin windows with the presenter as the single owner and
  the audience as a follower: no server, no storage (S16), fails across machines (out of scope
  under S17 and the no-remote-co-presenting line).
  (b) URL hash replication (audience window re-reads a hash the presenter writes): simplest,
  but native focus state (diagram camera, beat) does not fit in a hash without a grammar.
  (c) A server-relayed channel over the existing SSE stream: works across machines, but SSE is
  target-only and carries no document bodies, and it stores or relays session state (S16).
- **Evidence to produce** — A two-window spike under `.local/review/story/study-4/` on the hosted
  dev app: scripted Playwright run opening presenter and audience, stepping through slide beats
  and one diagram walkthrough step, closing and reopening the audience, with a table of what the
  audience showed after each action; the note records latency per action (median of 5 runs,
  machine and browser named).
- **Decision unlocked** — "DG-291 syncs the audience window over (x); the presenter window owns
  focus; an audience window that reopens receives the current frame from the presenter; nothing
  is written to the server."
- **Bound** — 1.5 days. Ends when one alternative passes every action in the table or the
  note states the action that no alternative passes.
- **Inputs already in the repository** — `src/interaction/presentation-mode.ts` (DG-18 present
  mode in the URL, `#present`, lines 2–8) and `src/interaction/presentation-view.tsx`;
  `docs/managed-platform-contract.md` line 103 (SSE frames carry events and resume ids, never
  bodies); `server/managed/http.mjs` line 9 (`connect-src 'self'`).

## Study 5: Diagram walkthrough integration

- **Question** — Are a diagram's `story.steps` the beats of a diagram scene without change,
  and what does `CanvasPane` need to be hosted full-stage inside a story with the story's own
  navigation owning Next and Previous?
- **Why it blocks** — DG-290 (diagram and illustration adapters); DG-289 (adapter contract:
  beats, focus, capture and restore).
- **Alternatives to compare** —
  (a) Host `CanvasPane` as is and drive `story-store` from the story controller (steps become
  beats one to one): no duplicate stepping model, but the pane's own story bar and URL writes
  must be suppressed in scene context.
  (b) A new read-only canvas component for scenes: clean control, duplicates layout and lens
  behaviour that the pane already owns.
  (c) Pre-rendered frames per step (static images): trivial hosting, loses interaction and lens
  switching the owner expects in a native scene.
- **Evidence to produce** — A spike under `.local/review/story/study-5/` mounting `CanvasPane`
  inside a stage container with the story bar hidden and steps driven by an external index; a
  browser recording described in the note (which element of the walkthrough is highlighted per
  beat, camera behaviour, lens switch while on a beat); a list of the pane props and store calls
  the adapter needs, and of the URL writes it must not make.
- **Decision unlocked** — "DG-290 hosts `CanvasPane` with `story.steps` as beats; the story
  controller owns Next, Previous and Return; the pane's own story bar and hash writes are
  suppressed in scene context; the illustration adapter follows the same path."
- **Bound** — 1 day. Ends when the spike steps through the pilot's diagram walkthrough from the
  external index without a hash write.
- **Inputs already in the repository** — `docs/dialect-v1.md` lines 301–325 (`story.steps`:
  title, targets, text, duration, callouts; at most 100 steps); `src/story/` (`story-store.ts`,
  `story-nav.ts`, `resolve-story.ts`, `story-bar.tsx`, `use-story-camera.ts`); `src/panes/canvas-pane.tsx`
  and `src/panes/visual-canvas-pane.tsx`; `src/compat/flow/` over `@elabs-ai/components-flow`
  6.0.0 (`package.json` line 47).

## Study 6: Cross-asset permissions, session manifest and revocation mid-session

- **Question** — How does one session manifest resolve read permission across slide, diagram,
  document, image, demo and video scenes at session start (S14), what does the audience see for
  a scene the reader may not read, and what exactly happens when a grant is revoked while the
  story is open?
- **Why it blocks** — DG-288 (session manifest, placeholders, revocation); DG-291 and DG-292
  (restricted and revoked states).
- **Alternatives to compare** —
  (a) Manifest computed once at session start from the follow model's resolution of every
  scene's target, restricted targets replaced by placeholders, and a positive loss received
  through the existing eligibility check closing the session: matches S14 and G-REVOCATION.
  (b) Per-scene permission check at each navigation: always fresh, but the revision set is no
  longer fixed for the session and a slow check lands on every Next.
  (c) Manifest plus periodic re-resolution: fresher than (a), but changes revisions mid-session,
  which S14 forbids.
- **Evidence to produce** — A contract trace in the note from `G-REVOCATION` (15-minute
  re-check, one-hour read-only grace, immediate on positive loss; the 10-minute browser check)
  and the not-yet-agreed cache window (contract line 103) to the manifest's behaviour; a DB test
  plan: manifest for a reader lacking one folder (placeholder, nothing leaked), revocation of the
  story's own folder (session closed at the next check), revocation of one scene's folder
  (that scene becomes a placeholder at the next check, the rest continues).
- **Decision unlocked** — "DG-288 fixes the revision set at session start, replaces unreadable
  scenes with non-leaking placeholders, and applies a positive loss at the next eligibility
  check: the story's own folder closes the session, a scene's folder turns that scene into a
  placeholder; notes are part of the story and follow its read permission (S15)."
- **Bound** — 1 day. Ends when the three DB cases have one expected answer each and the note
  states whether the cache window needs a platform-contract decision first.
- **Inputs already in the repository** — `docs/managed-platform-contract.md` lines 85, 103 and
  145 (`session-read-only`, stream and cache invalidation "within the eventual agreed window",
  G-REVOCATION); `server/managed/document-resolution.mjs`; `src/managed/figures/embed-placeholder.tsx`;
  `server/managed/asset-kinds.mjs` (the presentation kind pins nothing, `references: "none"`,
  lines 212–224).

## Study 7: Media lifecycle and external-demo fallback

- **Question** — Does a video scene come from an uploaded asset kind, an external URL, or
  both, under which content-security rules; and how is a demo frame activated, kept alive,
  timed out and replaced by its static fallback without Atlas steering it (S17)?
- **Why it blocks** — DG-290 (video and demo adapters); an owner decision on video sourcing
  that this study must prepare with its alternatives and consequences (not decided yet).
- **Alternatives to compare** —
  (a) Upload-only video as a new asset kind: fully governed, needs a storage path and size
  bound Atlas has no precedent for (uploads are images only today) and a `media-src` rule.
  (b) External URL only (https): no storage, needs `media-src https:` or an iframe player under
  `frame-src https:`, availability outside Atlas's control, so every video needs a poster
  fallback.
  (c) Both, external first: the smallest first slice is (b) with a poster; (a) follows when
  storage exists.
- **Evidence to produce** — A CSP trace in the note (what `server/managed/http.mjs` allows
  today: `img-src https:`, `frame-src 'self' https:`, `connect-src 'self'`, no `media-src`);
  a spike under `.local/review/story/study-7/` with one https video and one demo page in a sandboxed
  frame: activation on a deliberate action, timeout to a static fallback after a stated number
  of seconds, dispose on scene exit, measured on the hosted dev app; a one-page option sheet for
  the owner with the consequences of (a), (b) and (c).
- **Decision unlocked** — "DG-290's video adapter sources video by (x) under the CSP rule (y)
  with a poster fallback; the demo adapter activates on a deliberate action, falls back to its
  static capture after (n) seconds, never sends input into the frame, and disposes the frame on
  exit." The sourcing letter is the owner's decision; the study delivers the sheet.
- **Bound** — 1.5 days. Ends when the sheet is written and the fallback spike works for one
  video and one demo page.
- **Inputs already in the repository** — `server/managed/http.mjs` line 9 (CSP);
  `server/managed/presentation-render.mjs` line 1061 (the static render's own CSP, no script);
  `server/managed/image-asset-services.mjs` (the only upload path, images); the Image kind in
  `server/managed/asset-kinds.mjs` (line 189).

## Study 8: Representative large-story performance and budgets

- **Question** — What are the observed times for opening, navigating and mapping a
  representative large story on the hosted app, and which numerical budgets follow for DG-291
  and DG-292?
- **Why it blocks** — DG-291 and DG-292 acceptance criteria say "within the budgets RS-26
  study 8 reports" until this study runs; the brief forbids invented performance guarantees.
- **Alternatives to compare** —
  (a) Measure on a synthetic story generated by a script and committed as a fixture: repeatable,
  may not resemble real content.
  (b) Measure on the pilot story of DG-230 once it exists: real, but arrives last.
  (c) Both: the synthetic fixture now, the pilot later as a check that the budgets hold.
- **Evidence to produce** — Measurement protocol, executed and recorded in the note:
  - *Story*: 40 scenes (24 slide, 6 diagram, 4 illustration, 2 document excerpt, 2 image,
    1 demo, 1 video poster), 6 sections (3 owned, 3 linked, of which 2 nest one level and 1 is
    used twice), 3 named routes, the 4 largest diagrams drawn at the size of the largest
    diagram in `workspace/` at measurement time (record its node and edge counts), generated by
    a script under `scripts/` and committed under `tests/fixtures/`.
  - *Timed*: shell open (navigation to the story URL until the first scene is interactive),
    scene switch slide to slide, slide to diagram, diagram beat to beat, route switch, map
    render, manifest resolve on the server, Explore opening on a phone viewport.
  - *Runs*: one cold and five warm runs per metric; median and worst of five recorded.
  - *Where*: the owner's Mac (model, macOS and Chrome version named) against `pnpm dev`, and
    the hosted deployment if the owner permits one read-only run; the walk's load wait applies.
  - *Budgets*: derived from the observed numbers only (proposal: the worst warm run plus 25 %
    headroom, rounded up), never set before the measurement.
- **Decision unlocked** — "DG-291 and DG-292 adopt these budgets: shell open (n) ms, scene
  switch (n) ms, beat (n) ms, map render (n) ms, manifest resolve (n) ms, measured on (machine)
  with (fixture); DG-62's harness inherits them when it lands."
- **Bound** — 2 days. Ends when the table is filled for every metric or the note names the
  metric that could not be measured and why.
- **Inputs already in the repository** — `planning/Roadmap/DG-62-performance-harness/item.md`
  (status planned, no budgets yet); `scripts/tests/managed-e2e-browser.mjs` (walk steps,
  `--only`/`--from`, load wait); `tests/fixtures/presentations/pilot-ai-analysis.md` (15 slides)
  as the slide material; `workspace/` diagrams.

## Study 9: Migration of the presentation kind to the story kind

- **Question** — How do the kinds `presentation` and `presentation-template` become `story`
  and `story-template` (S20) across the migration, the kind registry, the API schema, the
  client labels, the MCP refusals, the seeded corporate template and the fixtures, without
  losing DG-221/DG-222 behaviour, given that no user content of these kinds exists?
- **Why it blocks** — DG-287's first milestone; DG-227's tool names (`story_*`); DG-228's
  create flow.
- **Alternatives to compare** —
  (a) Rename in place by a new migration that updates the enum and the seeded template's
  kind, with registry, schema and refusals renamed in the same commit: one identity, no
  compatibility layer, acceptable because no content exists (S20).
  (b) Add the story kinds beside the presentation kinds and retire the old ones later: a
  compatibility window nobody needs, two sets of fixtures and refusals.
  (c) Keep the stored kind and change only labels: the stored name would lie about what the
  kind is for every later item.
- **Evidence to produce** — A dry run on a fresh database in a worktree: migration applied,
  `pnpm check` and the DB suites that reach the kinds green, the fixture runner green with the
  kind name replaced, the corporate template re-seeded as `story-template`, the schema
  regenerated; the note lists every file the rename touched and the one refusal message per
  tool that changed.
- **Decision unlocked** — "DG-287 renames in place by migration (x) with registry, schema,
  labels, refusals, template and fixtures in one commit; no compatibility alias is kept."
- **Bound** — 1 day. Ends when the dry run is green or the note names the failing suite.
- **Inputs already in the repository** — `server/managed/migrations/039-presentation-kinds.sql`;
  `server/managed/asset-kinds.mjs` lines 212–268; `schema/managed-api.v1.json` (kind enums,
  `/api/v1/presentation-contract`, `TemplateMigrationReport`); `schema/presentation-template.v1.json`;
  `src/managed/asset-kinds.ts` lines 94–111; `server/managed/content-services.mjs` lines
  259–263 (generic create refuses kinds with `references: "none"`); `server/managed/mcp/errors.mjs`
  lines 62–78 (`presentation_read`/`presentation_write` refusals); `workspace/templates/corporate.story-template.yaml`;
  `tests/fixtures/presentations/` and `tests/fixtures/presentation-contract/`.

## Study 10: Renderer ownership

- **Question** — Under a navigation controller that owns Next, Previous, Return and routes,
  does reveal.js 6 remain the slide renderer (P15) with the controller driving its instance,
  or does the shipped static renderer plus Atlas stepping of fragments replace it?
- **Why it blocks** — DG-223's scope (which milestones stay); DG-289's adapter contract for
  slide scenes; P15 confirmed or amended.
- **Alternatives to compare** —
  (a) reveal.js as the slide adapter's engine, controls off, instance driven by the controller:
  keeps the spike's fidelity (fragments, transitions, overview) and the P15 decision; two
  stepping models must be kept in agreement and reveal's own key handling disabled.
  (b) Static renderer (`presentation-render.mjs`, no script) plus an Atlas fragment stepper
  and CSS transitions: one stepping model, no engine inside the stage, the measured lint and
  export already use this renderer; overview and some transitions must be rebuilt.
  (c) reveal.js for Present only, static for Explore and export: two renderings of one slide
  that may differ.
- **Evidence to produce** — Two spikes under `.local/review/story/study-10/` on the pilot deck:
  (a) reveal driven by an external index with its keyboard disabled, (b) the static render
  with a fragment stepper; a comparison table in the note: fragment fidelity against the
  spike's `steps.png`, keyboard ownership, reduced-motion behaviour, bundle size added, time
  to first slide (median of 5 runs, machine named), and whether the export and Present render
  the same slide.
- **Decision unlocked** — "Slide scenes render with (x); the controller owns every key and
  gesture; DG-223 keeps milestones (list) and gives up (list); P15 is confirmed / amended as
  follows."
- **Bound** — 2 days. Ends when the table is complete for both spikes.
- **Inputs already in the repository** — `.local/review/presentations/spike/` (reveal.js 6 spike
  with `steps.png`, ignored by git); `server/managed/presentation-render.mjs` line 6 ("No
  reveal, no script, no measurement") and `presentation-html.mjs`, `presentation-preview.mjs`,
  `presentation-stylesheet.mjs`; the DG-223 item draft and binding brief in
  `planning/Roadmap/completed/DG-223-renderer-on-reveal-js/item.md`; P15 and P30 in the owner interview.

## Summary

| Study | Unblocks | Bound |
| --- | --- | --- |
| 1 Identity scheme and envelope grammar | DG-287 grammar; keys for DG-288, DG-289, DG-294, DG-296, DG-229 | 2 days |
| 2 Nested reuse and contextual return | DG-289 return stack; DG-294 instances | 1 day |
| 3 Source compatibility and publication impact | DG-288 resolver rules; DG-294 approval refusal | 1.5 days |
| 4 Presenter/audience sync and focus | DG-291 | 1.5 days |
| 5 Diagram walkthrough integration | DG-290 adapters; DG-289 adapter contract | 1 day |
| 6 Permissions, manifest, revocation | DG-288; restricted states of DG-291, DG-292 | 1 day |
| 7 Media lifecycle and demo fallback | DG-290 video and demo adapters; owner decision on video sourcing | 1.5 days |
| 8 Large-story performance budgets | DG-291, DG-292 acceptance numbers; DG-62 | 2 days |
| 9 Presentation to story migration | DG-287 first milestone; DG-227, DG-228 names | 1 day |
| 10 Renderer ownership | DG-223 scope; DG-289 slide adapter; P15 | 2 days |

Total bound: 14.5 study-days, of which 1, 9 and 10 (5 days) precede DG-287 and the rest run
alongside DG-287 to DG-289.

# Citations

- [Storytelling delivery plan](../../RS-18-presentation-asset-governed-slide/outputs/2026-10-31-storytelling-delivery-plan.md) (items, dependency graph, phases, gates).
- [Interactive storytelling concept](../../RS-18-presentation-asset-governed-slide/outputs/2026-10-31-interactive-storytelling-concept.md).
- [Premium story experience](../../RS-18-presentation-asset-governed-slide/outputs/2026-10-31-premium-story-experience.md).
- [Story authoring and reuse](../../RS-18-presentation-asset-governed-slide/outputs/2026-10-31-story-authoring-and-reuse.md).
- [Story studio interaction design](../../RS-18-presentation-asset-governed-slide/outputs/2026-10-31-story-studio-interaction-design.md).
- [Owner direction 2026-10-31](../../RS-18-presentation-asset-governed-slide/notes/2026-10-31-storytelling-owner-direction.md) (S1–S11) and [owner interview 2026-10-24](../../RS-18-presentation-asset-governed-slide/notes/2026-10-24-owner-interview.md) (P1–P46).
- [DG-223 renderer item](../../../Roadmap/completed/DG-223-renderer-on-reveal-js/item.md); [DG-62 performance harness](../../../Roadmap/DG-62-performance-harness/item.md).
- [Managed platform contract](../../../../docs/managed-platform-contract.md) (G-REVOCATION, SSE and cache window); [Dialect v1, Stories](../../../../docs/dialect-v1.md).
- Code: [asset-kinds.mjs](../../../../server/managed/asset-kinds.mjs), [migration 039](../../../../server/managed/migrations/039-presentation-kinds.sql), [presentation-compile.mjs](../../../../server/managed/story-compile.mjs), [presentation-render.mjs](../../../../server/managed/story-render.mjs), [document-references.mjs](../../../../server/managed/document-references.mjs), [document-resolution.mjs](../../../../server/managed/document-resolution.mjs), [notification-services.mjs](../../../../server/managed/notification-services.mjs), [comment-anchors.mjs](../../../../server/managed/comment-anchors.mjs), [mcp/errors.mjs](../../../../server/managed/mcp/errors.mjs), [http.mjs](../../../../server/managed/http.mjs), [story-store.ts](../../../../src/story/story-store.ts), [presentation-mode.ts](../../../../src/interaction/presentation-mode.ts), [canvas-pane.tsx](../../../../src/panes/canvas-pane.tsx), [account-storage.ts](../../../../src/managed/account-storage.ts), [embed-placeholder.tsx](../../../../src/managed/figures/embed-placeholder.tsx), [managed-e2e-browser.mjs](../../../../scripts/tests/managed-e2e-browser.mjs).
