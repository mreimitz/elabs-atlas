---
type: "Documentation"
title: "Lenses, styles and stories"
description: "Interaction, flow particles, story engine, style system and the technical and visual lens switch."
tags: ["documentation", "DC-05"]
timestamp: "2027-01-02T11:07:03Z"
status: "current"
---

# Lenses, styles and stories

## Subject

Interaction, flow particles, story engine, style system and the technical and visual lens switch.

## Scope

**In:** Interaction, flow particles, story engine, style system and the technical and visual lens switch.

**Out:** The managed Internal V1 platform, which is recorded in DC-08.

## Where the code lives

- `src/interaction/`
- `src/particles/`
- `src/story/`
- `src/style/`
- `src/visual/`

## Delivered increments

### DG-114 — Reference parity for connections and hover cards

Completed 2026-10-14. Roadmap item: [DG-114](/Roadmap/completed/DG-114-reference-parity-connections-cards/item.md).

**Shipped:** A connection may name any catalog item or any workspace diagram (protocolRef catalog/... or ws/...) and draws it as a chip with that item's icon and name; missing and unreadable diagrams are reported at the connection. One reference card in two sizes (320 px catalog, 480 px diagram with a 352 px preview) opens on nodes, chips, sequence participants, marketecture tiles and regions, process steps and tree nodes, in the technical and visual views and in the offline published page; protocolRef completion lists ws/ diagrams and every catalog item. Merged in e808a0e9; retired on 0ea18d2f with pnpm check green (3759 pass, 0 fail) and the reference-cards browser proof green in both themes at 1440 and 390 px plus the offline page, three runs in a row.

**Planned vs delivered:** The 352 px preview shows in hover cards only; the inspector and the detail aside keep the 176 px preview, and catalog cards name the item's kind (a2cde568).; Retirement found the browser proof failing at phone width: Radix hands focus back a task after a card closes, and when ? opened a keyboard card in that gap the hand-back moved focus to the node and dismissed the new card. Fixed in details-card.tsx (no hand-back while a card is open) with a deterministic browser step that fails without the fix (0ea18d2f).; The browser proof's visual-view chip lookup is scoped to the visual lens pane: both lens panes stay mounted and the hidden technical chip came first, so the hover could wait on an invisible element (0ea18d2f).

**Known gaps:** ERD tables and process lanes as reference holders, a catalog protocol placed as a node, and published-page participant, tile, region and drill-in subprocess references stay with DG-115; inline expansion of another kind's diagram stays with DG-116.; The hosted browser walk (managed-e2e) was not re-run at retirement; the reference-cards proof runs in an isolated local-mode sandbox.

**Where the code lives:**

- `src/spec/dialect/`
- `src/spec/compose/`
- `src/interaction/`
- `src/edges/`
- `src/nodes/`
- `src/visual/`
- `src/viewer/`
- `src/editor/`
- `tests/reference-cards.mjs`

### DG-116 — Inline expansion of other kinds' diagrams

Completed 2026-11-24. Roadmap item: [DG-116](/Roadmap/completed/DG-116-inline-expansion-other-kinds/item.md).

**Shipped:** expand: true beside a ws/ ref naming another kind draws that diagram read-only in a frame on an architecture node, sequence participant, tree node, ERD table, marketecture tile or region and process subprocess (a lane reports expand-lane and stays a drill-in); View toggles without saving, Edit writes or removes expand:, a published page draws authored frames as the canvas does and lets readers toggle the rest, stories fit the frame. Landed as 8b1ce02b (feature) and 10d007f1 (MCP guidance); proof on merged main 95c1b585: pnpm gate --full exit 0 (929 s), pnpm gate --db all exit 0 (2537 s); walk step crossKindFrameWalk green on 590d935e (117.5 s).

**Planned vs delivered:** Owner decision 2026-10-27 changed dialect v2 sections 8.10 and 9.11: a file whose expand: true names another kind, which warned expand-kind and drilled in before, now draws a frame; the old-behaviour tests changed are listed in the item log (2026-11-23).; MCP stays n/a (rendering of existing content); the kind guide and authoring prompt were updated as guidance text only, contract version unchanged.

**Known gaps:** A per-step expand or collapse in stories is not part of this item (owner decision 2026-10-27, question 5).; Frames are not resizable; size is the natural layout capped at about 640 x 480.; The local-mode browser scripts tests/process-subprocess.mjs and tests/drill-in-promote.mjs were edited but not run (local mode retires with DG-113).

**Where the code lives:**

- `src/spec/compose/`
- `src/spec/compile/`
- `src/spec/dialect/`
- `src/layout/families/`
- `src/nodes/`
- `src/viewer/`
- `src/state/`

### DG-138 — Document figures, story figures and cards

Completed 2026-10-16. Roadmap item: [DG-138](/Roadmap/completed/DG-138-document-figures-and-cards/item.md).

**Shipped:** A document's embeds draw as figures. A diagram embed of a published, draft or withdrawn part becomes an image rendered in the browser, lazily near the viewport, one at a time and cached, with a caption and an Open in Atlas link; lens=visual draws the visual lens through a read-only visual canvas. A story step embed draws a figure cropped to the step's targets with its highlight and callouts and the rest dimmed, then the step's title and text; a story embed without a step draws every step as a chapter. Element and catalog embeds show cards, a documentation include shows the diagram's documentation as safe Markdown under the current heading, and internal blocks and embeds carry an Internal mark. Architecture nodes and zones accept audience internal or customer in the dialect; a customer figure omits internal elements with their flows, notes, callouts, step targets and emptied zones and is laid out again. A container embed overrides one source text of its part: migration 026 (revision_override_bases, schema 26) records each override's body hash, source hash and basis revision, and the references routes report sourceChanged, which the preview shows as the note 'Source changed since your override' with the text then and now. Evidence: walk Step 21j (documentFiguresWalk) 34 of 34 and the integration slice 113 of 113, no page errors; full DB run 475 of 475; pnpm check 4241 pass, 0 fail on 01457a09; a 30-figure document measured first figure median about 1.0 s and all figures median 8.8 s. The full hosted browser walk on main c688cf3a on 2026-10-16 passed 718 of 722 checks: every document step (21g to 21l) passed with no page errors, and the four failures were the end-of-run 5xx sweep catching policy-lock 503s (PostgreSQL 55P03; three POST /api/v1/folders, one GET /api/v1/personal); every feature check after them passed.

**Planned vs delivered:** Migration renumbered from 027 to 026 on main because DG-138 reached main before DG-143; its content is unchanged.; Owner decision 2026-10-16: text in kept fields (a title, a description, a step's text) that names an internal element stays as the author wrote it in the customer view (omission, not redaction).; Step 9, a pilot presales user confirming figure fidelity and the override note's wording on a real solution design, moved to DG-123 (owner decision 2026-10-11: live-only steps move there).; The figure cost was measured in a scratch run outside the repository and recorded in the log, not asserted by a test.; Retired together with DG-140, DG-137, DG-143 and DG-139 after the one full hosted walk on main c688cf3a; the owner accepted its four policy-lock 503 sweep failures and asked for the fix to be planned as DG-152 (owner decisions 2026-10-16).

**Known gaps:** Under load the hosted server can answer 503 service-unavailable when a transaction waits about 2 s for the policy row lock (PostgreSQL 55P03 at stage policy-lock); the full walk's 5xx sweep can fail on it, as it did four times on main c688cf3a (owner accepted 2026-10-15 and 2026-10-16; fix planned as DG-152).; Drawing a figure stalls the main thread for 0.1 to 0.27 s once per figure (recorded, not fixed).; No screen requests customer figures yet; DG-141 applies them to exports. A customer chapter of a story the author did not write is refused once anything is removed, and component.extensionPoints is not read by the omission.; An internal list, table or quote that a closing line follows directly can draw outside its mark; closing lines of guidance and unknown outer containers show as text; inline raw HTML in documentation renders as a separate block.; The open link opens the part's current version at the pinned step number; failed part reads are not retried.; Crops of process, tree and sequence steps and of a step inside a collapsed zone are unit-tested only, not seen in a browser.; Overrides of qualified inner elements and of catalog entries are never flagged as source changed.

**Where the code lives:**

- `server/managed/migrations/026-document-override-bases.sql`
- `server/managed/document-overrides.mjs`
- `src/spec/override-source.ts`
- `src/managed/figures/`
- `src/visual/visual-live-canvas.tsx`
- `src/viewer/customer-omission.ts`
- `src/managed/document-embeds-extension.tsx`

### DG-173 — Illustration hover and story runtime

Completed 2026-10-18. Roadmap item: [DG-173](/Roadmap/completed/DG-173-illustration-hover-story-runtime/item.md).

**Shipped:** Parts of an inline illustration play their declared hover effect (lift, tint, glow, float) in the canvas, document preview, paged view and published viewer from data in the asset, with prefers-reduced-motion respected and print drawing the rest state; story steps target asset parts (element#part) and hold the effect; arrow keys step a focused asset's parts and announce each label. The hosted walk hovers the layer pile's top layer, returns it to rest, and steps a two-step story that holds layer-3 then layer-5.

**Planned vs delivered:** The six contract tokens follow the page theme only; the style-profile hook was dropped because it created an import cycle (the follow-up stays with DG-170).

**Known gaps:** Full hosted walk on main e606840c (isolated checkout, 1225/1231): every illustration check passed; the six failures are the end-of-run server-error sweep (five folder creations, one Personal read) answering 503 on the known policy-lock timeout (PostgreSQL 55P03), planned fix DG-152. Retired with this gap by owner decision 2026-10-18.; Hover in the published viewer is covered by the shared node code and the viewer parity test, not by a browser check of a published page.; The media editor's preview draws illustrations without slots.

**Where the code lives:**

- `src/illustration/runtime`
- `src/illustration/inline`
- `scripts/tests/illustration-runtime.test.mjs`
- `scripts/tests/illustration-story-parts.test.mjs`

### DG-178 — Editable document design parts

Completed 2026-11-20. Roadmap item: [DG-178](/Roadmap/completed/DG-178-editable-design-parts/item.md).

**Shipped:** Its last open check, page design editing and adding a picture to a design, shipped through DG-328 (commit 14032b2): document design colours, fonts, logos and page art positions, and theme artwork add, replace and retire, all into a draft that reaches documents only after review approval.

**Planned vs delivered:** Owner decision H2 (RS-27, 2026-11-07) replaced DG-178's live-edit design changes with draft-and-review editing; its change tables are frozen since DG-323 (migration 082) and its page moves were carried into stored document designs by DG-328.

**Known gaps:** Header and footer editing is not part of the document design editor; it stays later work.

**Where the code lives:**

- Not recorded.

### DG-18 — Interactive layer

Recorded complete in the 2026-10-02 completion archive. Roadmap item: [DG-18](../../Roadmap/completed/DG-18-interactive-layer/item.md).

**Shipped:** Interactive layer: hover details, zone collapse from the canvas, step-through of numbered flows, presentation mode

**Planned vs delivered:** Completion applies to the accepted or slimmed scope recorded in the archive, not every broad historical idea in the item.

**Evidence:** DG-18-interactive-layer.md (in the source repository)

### DG-182 — Solid isometric illustrations (liniqo look)

Completed 2026-10-20. Roadmap item: [DG-182](/Roadmap/completed/DG-182-solid-isometric-illustrations/item.md).

**Shipped:** Isometric illustrations are drawn as solids (box, rounded box, cylinder, cone, extruded outline, panel, pipe): faces toned by facing with a new light and dark side-shade token, outlines on silhouettes and creases only, depth-ordered back to front, with face details (text lines, bars, sparklines, grilles, ports, LEDs, screens, icons) at a thinner detail weight. A scene is a hero on a faded dashed floor grid with a gentle whole-scene float; a plinth appears only when asked (owner, 2026-10-20). The kit stage, six gallery scenes in both themes, the rewritten skill, and illustration diagram files (block, panel, pipe, cone, face details, root scene) all draw the same way. Evidence: branch wp/dg-182-solid-illustrations (af511ceb), pnpm check 5620 pass 0 fail, format check and planning check green, kit fixtures audit 0 findings.

**Planned vs delivered:** Owner, 2026-10-20 during the build: the baseplate is not an enforced default, so the plinth became opt-in in the kit (stage plinth: true) and in YAML (scene plinth: true) instead of a scene default.; Owner, 2026-10-20: ship now, prove later. The hosted walk gained a solid-illustration check (light and dark, floor grid, no plinth, shade token, part-only hover) that was syntax- and lint-checked but not run; running it moved to DG-123.

**Known gaps:** The hosted browser walk with the new solid-illustration check has not been run (moved to DG-123).; Cone and extruded outline have no kit gallery scene of their own; the cone is exercised only by the YAML fixtures.

**Where the code lives:**

- `src/illustration/kit/`
- `src/spec/dialect/`
- `.claude/skills/atlas-illustration/`
- `docs/illustration-standard.md`

### DG-183 — Free-drawn animated SVG illustrations

Completed 2026-10-20. Roadmap item: [DG-183](/Roadmap/completed/DG-183-free-drawn-animated-svg/item.md).

**Shipped:** An illustration file holds a freely drawn SVG (root svg plus a parts map of titles and documentation per data-part); Atlas draws it on the canvas, in the viewer, the export and documents with hover part cards, its walkthrough story, declared draw-on, flowing-line and pulse motion and the drawing's own SMIL and keyframes, all at rest under reduced motion and in print; hosted saves and MCP writes refuse an unsafe drawing as a bad-svg error at its YAML position; the kit writes motion markers and wraps a build into a file; the MCP kind guide and skill teach it. Evidence: pnpm check 5654/5654, format and planning checks green at 9ec5280d; DB suite green with the MCP subtest 27/27 after the contract fix

**Planned vs delivered:** Hosted diagnostic messages stay generic by contract; the bad-svg and unknown-part codes were added to the hosted contract enum so the code and the YAML line reach MCP clients; The hosted walk ran once (185/186) and stopped at an older step, the starter History panel not closing on Escape, before the new drawing checks; the owner moved that run to DG-123

**Known gaps:** Draw-on is skipped for shapes whose length the browser cannot measure; pulse replaces the scene float on the same part

**Where the code lives:**

- `src/spec/dialect/`
- `src/illustration/`
- `src/nodes/illustration/`
- `server/managed/svg-contract.mjs`
- `server/managed/mcp/`
- `mcp/skills/atlas/`

### DG-223 — Slide renderer: static renderer with Atlas stepping and the slide scene adapter

Completed 2026-11-18. Roadmap item: [DG-223](/Roadmap/completed/DG-223-renderer-on-reveal-js/item.md).

**Shipped:** Story slides render through SlideView and SlideDeck: the pilot deck shows its 15 counted slides, fragments follow Atlas story stepping, fonts are self-hosted, and the fixture runner's measured lint stage reports L-201, L-202 and L-203. The presentation page and deep links moved to DG-289, the presenter window to DG-291.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- `src/story-player/slide`

### DG-224 — Embeds and parts: diagram modes, document parts, presentation parts

Completed 2026-12-02. Roadmap item: [DG-224](/Roadmap/completed/DG-224-embeds-and-parts-diagram/item.md).

**Shipped:** Diagrams embed on slides and in documents in figure, stepping, expand and live modes; a document can embed a presentation as thumbnails, and a story can embed another story's slide or scene, drawn from the resolved references. The reference dialog has a How it appears step with a live preview, and restricted or withdrawn parts show placeholders (main a04962ff).

**Planned vs delivered:** Delivered as planned.

**Known gaps:** About 200 sequential reference lookups on a large story remain a performance follow-up with no acceptance criterion

**Where the code lives:**

- `src/managed/`

### DG-225 — Editors: source, split and slides views; sorter; slot editing; box drag

Completed 2026-12-19. Roadmap item: [DG-225](/Roadmap/completed/DG-225-editors-source-split-and/item.md).

**Shipped:** The story editor's source, split and slides views keep the slide and the selection; typing in a slot rewrites only that line; a box drop rewrites only that box's line; the layout picker rewrites layout= and flags orphaned regions L-003 with a fix; the Validation tab lists the save's diagnostics with fix actions. Evidence: commit cff3d0b484, the four browser proofs (views 18/18, slot, box, validation) and storyEditorWalk green; the pilot idempotence test in slide-source-edit.test.mjs.

**Planned vs delivered:** The sorter with thumbnails and reorder moved to DG-293 (owner decision S23, amendment 2026-10-31); its 'no reorder control in the slide views' check stays with DG-293.; The owner's browser recording moved to DG-456 (pilot acceptance).; The closing proof found the item's four browser proofs had not run green since the open-repository split; they were repaired to read the active pack's design, and the locked-zone check gets its overlap from a harness flag because no shipped design puts a locked zone over a title.

**Known gaps:** The four browser proofs are not part of any automated run; the hosted walk step storyEditorWalk is the one that runs.

**Where the code lives:**

- `src/story-editor/`
- `src/story/slide-source-edit.ts`

### DG-228 — Kinds, starters, template pin and compare, migration

Completed 2026-11-24. Roadmap item: [DG-228](/Roadmap/completed/DG-228-kinds-starters-template-pin/item.md).

**Shipped:** Stories are created from three narrative starters (placeholders listed as information), pin or follow their template version, compare slides under two versions, get per-slide migration diagnostics for a major template version in the inbox, and template proposals are reviewed against the chosen stories under both versions. Evidence: log entry 2026-11-24 (story-starters and story-template browser tests, six template DB suites, the hosted walk steps storyStartersWalk and designPickerWalk), landed in f0451885.

**Planned vs delivered:** Presentations became Stories (DG-287) before delivery, so the item's presentation wording is delivered on the story kind; the walkthrough starter's create flow is proved by the hosted walk step storyStartersWalk added in f0451885.

**Known gaps:** The amendment's open questions stay out: no fourth starter, and the story-level template follows latest (no pin), as the amendment assumes.

**Where the code lives:**

- `src/managed/`
- `server/managed/story-template.mjs`

### DG-237 — Illustration archetype references and motion contract

Completed 2026-10-25. Roadmap item: [DG-237](/Roadmap/completed/DG-237-illustration-archetypes-motion/item.md).

**Shipped:** Six illustration archetypes (cycle ring, exploded stack, fan-out, hub and spokes, layered platform, stacked cards) with reference files, deterministic fixtures built by build-all.mjs and audited to zero findings; skill workflow with pattern selection, archetype choice and one plan message before drawing; motion contract in illustration-standard.md with audit rules for step count, items per step and the static frame; sequence recorded in the illustration sidecar; every fixture captured in light and dark and reviewed by the lead (next-wp run 2026-10-25).

**Planned vs delivered:** The step sequence is stored in the illustration sidecar rather than as a data-motion SVG attribute, because the upload validator allows only a closed set of data attributes.

**Known gaps:** Runtime playback of reveal and step is not built, and the skill dry run (plan message before any write) was checked by reading only; both moved to DG-239.

**Where the code lives:**

- Not recorded.

### DG-239 — Illustration reveal and step playback

Completed 2026-11-23. Roadmap item: [DG-239](/Roadmap/completed/DG-239-illustration-motion-playback/item.md).

**Shipped:** An illustration's step playback is its story walk: walk step illustrationStoryWalk proves the story on the canvas and in the Interactive HTML export, with motion and under reduced motion as a static frame (data-motion-off, no SMIL, no running animations), same parts per step (parity); illustration-skill-plan.test.mjs (7 tests) guards that the skill sends its plan before any write (f100a780; illustrationStoryWalk 31/0 in 66s; pnpm gate exit 0 183s)

**Planned vs delivered:** Owner decision 2026-11-23: step playback is the existing illustration story walk; no stored reveal sequence, dialect key or MCP work. Milestone 2 is a structural check because Atlas calls no model

**Known gaps:** The hosted path of the illustrations skill does not state the plan-message rule itself (it links it only for a repo checkout); the whole walk runs in tonight's supervisor proof

**Where the code lives:**

- `scripts/tests/helpers/illustration-story-walk.mjs`
- `scripts/tests/illustration-skill-plan.test.mjs`

### DG-242 — Calm flow lines for architecture

Completed 2026-10-26. Roadmap item: [DG-242](/Roadmap/completed/DG-242-calm-flow-lines/item.md).

**Shipped:** Architecture flows draw as one thin neutral gray line with an open circle where they leave and a small arrowhead where they arrive; only focal flows are green (audit of main 8e3162e3, 2026-10-26).

**Planned vs delivered:** The owner's look review of the before and after captures moved to DG-123 (pilot acceptance).

**Known gaps:** None.

**Where the code lives:**

- `src/edges/`
- `src/chrome/diagram-legend.tsx`
- `src/nodes/port-visibility.ts`
- `src/themes/org/`

### DG-243 — Flow animation styles

Completed 2026-10-26. Roadmap item: [DG-243](/Roadmap/completed/DG-243-flow-animation-styles/item.md).

**Shipped:** Flow motion is a short green beam (none, pulse or continuous at slow, medium or fast); only data flows move by default, at a speed set by their schedule, and pause and reduced motion stop it (audit of main 8e3162e3, 2026-10-26).

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- `src/particles/`
- `src/edges/`
- `src/spec/dialect/`
- `src/spec/compile/`
- `server/compose-edits.mjs`
- `server/managed/mcp/`

### DG-244 — Calm organization look for the other diagram kinds

Completed 2026-10-26. Roadmap item: [DG-244](/Roadmap/completed/DG-244-calm-other-kinds/item.md).

**Shipped:** Sequence, process, tree, ERD and marketecture drawings use the organization neutrals with green as the one accent and at most one dashed style besides solid (audit of main 8e3162e3, 2026-10-26).

**Planned vs delivered:** The owner's look review of the before and after captures moved to DG-123 (pilot acceptance).

**Known gaps:** None.

**Where the code lives:**

- `src/edges/`
- `src/nodes/erd/`
- `src/nodes/sequence/`
- `src/nodes/marketecture/`
- `src/chrome/diagram-legend.tsx`

### DG-287 — Story kind: Presentations become Stories; the envelope gains scenes, sections, connections and routes

Completed 2026-11-24. Roadmap item: [DG-287](/Roadmap/completed/DG-287-story-kind-and-envelope/item.md).

**Shipped:** Story kind: Presentations are Stories whose envelope carries scenes, sections, connections and routes; the pilot deck compiles to a story with one default route over its shown slides, checked by the pack (f9288e47)

**Planned vs delivered:** Evidence: combined proof on main fa58d739 (2026-11-24): every DB suite but the DG-388 managed-mcp pin green; the unit check red only on DG-388's gate (fix 5fbeac36) and a render-service load flake that passes alone 2/2; neither touches this item

**Known gaps:** MCP reach is DG-227's (follow-up)

**Where the code lives:**

- `src/story/`
- `src/spec/`

### DG-288 — Story resolver, references and the session manifest

Completed 2026-11-24. Roadmap item: [DG-288](/Roadmap/completed/DG-288-story-resolver-and-session-manifest/item.md).

**Shipped:** Story resolver, references and the session manifest: a story resolves its referenced documents and scenes and records them in a session manifest; acceptance audit found every criterion met (9352e4ea)

**Planned vs delivered:** Evidence: combined proof on main fa58d739 (2026-11-24): every DB suite but the DG-388 managed-mcp pin green; the unit check red only on DG-388's gate (fix 5fbeac36) and a render-service load flake that passes alone 2/2; neither touches this item

**Known gaps:** MCP reach is DG-227's (follow-up)

**Where the code lives:**

- `src/story/`

### DG-289 — Story navigation controller and the scene adapter contract

Completed 2026-12-02. Roadmap item: [DG-289](/Roadmap/completed/DG-289-story-navigation-and-scene-adapters/item.md).

**Shipped:** Stories are navigated by a React-free controller with Continue, Explore, Return, Back and Map, nested detours, and a typed scene adapter contract whose capability flags decide which controls show. The keyboard map and reduced-motion behaviour are documented, and the reading position survives a reload in the same tab without writing anything to the server (main 97ebf91c).

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- `src/story-player/`

### DG-290 — Native scene adapters: diagram, illustration, document excerpt, image, demo and video

Completed 2026-12-02. Roadmap item: [DG-290](/Roadmap/completed/DG-290-native-scene-adapters/item.md).

**Shipped:** A story scene of any native kind (diagram, illustration, document excerpt, image, demo, video) draws in the story player with captions, beats, placeholders, print fallbacks and a privacy-safe demo and video frame; an already-loaded scene comes back within the warm budget (45 ms) and a canvas-to-canvas switch within 105 ms (story-scene-visible-timing.mjs exit 0 on main b2be85f1; milestones 1-4 evidence in the 2026-11-23 log; full gate green on 92c01983, check 895 s)

**Planned vs delivered:** Owner decision 2026-11-07: a canvas-to-canvas switch remounts the one live canvas and has its own derived budget (105 ms) instead of 45 ms; The final timing run was green at a 1-minute load average of 16 to 19, above study 8's 12; the budgets are unchanged; The timing harness's first page load got a 180 s bound (b2be85f1) after the media harness grew to 688 modules

**Known gaps:** The demo poster's outline-style Leave demo button and the empty next-scene preview for a demo scene were seen and left as follow-ups

**Where the code lives:**

- `src/story-player/`
- `scripts/tests/story-scene-visible-timing.mjs`

### DG-291 — Present mode: presenter view, audience window, interruptions, detail and return

Completed 2026-12-19. Roadmap item: [DG-291](/Roadmap/completed/DG-291-present-mode/item.md).

**Shipped:** Anyone who can read a story can present it: a presenter view with notes, next action, route position, timer and resizable panels drives a same-browser audience window over an independent presentation session; Explore and Return, Go-to, Back over actual history and deep links behave as specified; revoked scenes, refused demos and unplayable videos show their authored fallback on both windows; the waiting screen covers the audience while navigation stays private. Evidence: walk steps presentWalk, presentDiagramWalk, storySessionIsolationWalk, presentInterruptionsWalk and presentFallbacksWalk green on 2026-12-18 (keyboard, light and dark, reduced motion and phone-width presenter states recorded in presentWalk); timing run E on 2026-12-19 after fix 17725c3dd, load 2.8 to 3.0, exit 0: presenter step worst 0.8 ms against 5, audience scene change 31.4 ms and beat 32.0 ms against 45, apply 1.0 ms and transport 0.3 ms against 5.

**Planned vs delivered:** Milestone 4 reworded on 2026-12-17 to the owner decision of 2026-11-06: a phone shows the presenter view for use on that device, not a remote for another device.; The timing is measured on the two-page harness at 46 scenes with stand-in adapters and Vite's development React build, not on a real pilot story; run E's load read 3.0 in five of seven contexts, accepted by the lead on 2026-12-19 given the margin.; A presenter-step regression found by the 2026-12-19 timing (back steps up to 11.6 ms) was fixed in 17725c3dd: the busy notice now waits one task, so the audience frame is posted before the presenter view re-renders.

**Known gaps:** No Up-to-the-section or Start-the-main-route control in the presenter (lead decision 2026-12-17); a deep link offers them in the player's control strip only.; Cross-device remote control and a server relay stay excluded (owner decisions 2026-11-06 and 2026-11-13).; A presenter on a real projector with an outside demo is a DG-456 pilot observation.; The 0.6 ms presenter step of 2026-11-07 was measured on a commit no longer in history, so the slowdown before the busy-render fix could not be bisected.

**Where the code lives:**

- `src/story-player/present/`

### DG-292 — Explore mode: independent exploration with orientation, explanations and endings

Completed 2026-11-24. Roadmap item: [DG-292](/Roadmap/completed/DG-292-explore-mode/item.md).

**Shipped:** Explore mode: a reader explores a story freely with orientation, explanations, route endings with one line back to the story page, keyboard reading of the main route, phone touch reading and every fallback on the hosted server (d444bed6, c441b3e9, e5a2f851, 3e101399)

**Planned vs delivered:** Evidence: combined proof on main fa58d739 (2026-11-24): every DB suite but the DG-388 managed-mcp pin green; the unit check red only on DG-388's gate (fix 5fbeac36) and a render-service load flake that passes alone 2/2; neither touches this item; The reader comprehension check with three colleagues moved to DG-123 (pilot acceptance, in the source repository) under the owner's 2026-10-11 rule; its milestone stays unticked

**Known gaps:** Reader comprehension finding with real colleagues (DG-123)

**Where the code lives:**

- `src/story/`

### DG-293 — Story studio: map, outline, scene, connection and route editing on the brand-ui flow canvas

Completed 2026-12-19. Roadmap item: [DG-293](/Roadmap/completed/DG-293-story-studio/item.md).

**Shipped:** Story studio: a map on the brand-ui flow canvas and an outline over the compiled story, with insertion through one chooser, sections (groups), connections with meanings, scene editing (slides in the DG-225 editor with return to the same card, selection and camera; native scenes' entry state and explanation), source-preserving saves with Undo, read-only and phone modes, recovery states including the shared hosted conflict and rejected-save states; a card select redraws only the cards whose selection changed. Evidence: storyStudioWalk, storyStudioMapWalk, storyStudioWireWalk, storyStudioGroupsWalk, storyStudioConflictWalk, storyRouteMapEditWalk, the story-studio harness browser tests, managed-story-write-parity and managed-story-create (main d015e98167).

**Planned vs delivered:** Gate 4 follows the owner's change of 2026-11-07: a reorder drop changes the order at once with an Undo message, no preview then confirm.; Gate 7's audience preview is the story's own reading view in the same tab (workflow correction 2026-11-13), proven by DG-292's exploreWalk; the studio proves the labelled Explore connection.; The route editor moved to the story page's Flow canvas (DG-413 milestone 7); the studio's list editor is gone.; Conflicting save uses the whole-story conflict every hosted editor has (Compare, Keep mine, Use theirs), not a per-scene choice; a rejected save offers Try again and a download, not an explicit Discard (lead ruling 2026-12-19). The parked per-scene merge is gone with its blocking finding open; DG-456 asks the owner whether a per-scene choice is wanted.; Timing budgets re-derived on 2026-12-19 with RS-26 study 8's own rule from post-fix numbers (map 90 / 115 ms, phone 50, select 60, script 15); the timing script and the render check run by hand only.

**Known gaps:** Gate 8's reuse of a live section is proven by DG-294; this item ships its extension points.; The owner's design review (criterion 16) and creator usability sessions are on DG-456.; The video entry of the chooser stays hidden (RS-26 study 7).

**Where the code lives:**

- `src/story-studio/`

### DG-294 — Reusable sections: live references, nested reuse, inputs, repeated instances and maintenance

Completed 2026-12-19. Roadmap item: [DG-294](/Roadmap/completed/DG-294-reusable-sections/item.md).

**Shipped:** Shared sections: an editor makes a connected set of scenes a shared section, and another person reuses it live from the studio chooser (owner named, one link, no copied stops), maps its exits, fills its inputs and sees its stops read-only; the section follows the source's newest publication, a breaking republish is refused at approval unless an alias or a new identity is used, consumers get one inbox entry (What changed, Open source, Preview my story, no Apply), the source shows Used by, and Make a copy is the labelled exception. MCP: story operations plus the used-by verb. Evidence: S1 to S6 (5e6db05459, c5a455c19e, 37157cf80d, 36fee16758, bf6f2baa2e and S6), the studio sections browser test, DB suites managed-story-sections, managed-story-consumers and managed-story-manifest, walk step reusableSectionsWalk.

**Planned vs delivered:** Discovery is the studio chooser, not the document reference picker (lead decision 2026-11-07).; Criterion 13: a reader's save is refused 404 not-found like any reader's save, not 403 (lead decision 2026-11-07).; Criterion 7: What changed opens the announced source version, not a revision comparison (S4 product call).; Criterion 11: a person who may not read the source gets no inbox entry at all, stricter than an unavailable note (S4).; Milestone 2 reworded: nested and repeated return is proven by the navigation unit tests; the browsers walk one shared instance in Explore and in Present.; Criterion 15: study 8 set no server budget; S6 measured the depth-3 resolve (33 to 37 ms) and set 50 ms by the note's rule.

**Known gaps:** Preview here inside the expanded instance frame: superseded 2026-12-19 by the card's miniatures, the read-only stop list and Open source; not built.; The authoring study's section 12 demonstrations with the owner on the real app, and a live check if the owner asks: DG-456.; Nested and repeated instances in a browser: unit tests only.

**Where the code lives:**

- `src/story-studio/`
- `src/spec/story-ops/`
- `src/managed/`
- `server/managed/`

### DG-295 — Story readiness and recovery: readiness check before presenting, failures during authoring and presenting

Completed 2026-12-20. Roadmap item: [DG-295](/Roadmap/completed/DG-295-story-readiness-and-recovery/item.md).

**Shipped:** Story readiness: one report per route (default route first) from the resolver plus link-info and media checks; each problem names its stop, class (Unavailable, Restricted, Demo cannot be framed, Media missing, Unreachable stop, Source changed, Over budget) and fix, and an empty report says 'Ready on this device'. It runs from the studio's Readiness tab and, for editors only, from the story page's More menu (e31b44365e). Recovery states across authoring and presenting are proven by walk step storyReadinessWalk (storyReadinessWalk 34/34, 2026-12-20 on the DG-622 tree 1a9015609 (the step as landed in 98f8ce1f9); night --full at e31b44365e green) and the readiness harness (story-readiness-browser.mjs 16/16, 2026-12-20 on main dfd27cf76); DB suite managed-story-readiness holds the report to a median of 50.5 ms against a 250 ms budget.

**Planned vs delivered:** Owner decision 2026-12-19: Check readiness outside the studio is in the story page's More menu for editors only, not on the Explore opening page or in the presenter view's overflow menu; the presenter view gets no new control. Milestone 1 was reworded to this decision; the item's desktop table row and its shared-list note keep the original plan as written.; Lead decisions 2026-12-19: Unreachable stop means a stop naming nothing or an owned section leading to no scene; Source changed compares the pin with the source's current revision in every view and covers DG-613 scene and route links; unchecked demo framing is listed in notChecked; reachability is an additive result of MCP story validate, no contract bump; the per-route badge in a route editor is dropped (routes are built on the map, DG-413); the report's budget is a median of at most 250 ms over five runs.; Recovery evidence reuses each surface's own proof: storyStudioConflictWalk and managed-story-create (rejected and conflicting save), the studio map and chooser harness tests (invalid drop, unavailable asset), presentFallbacksWalk and storyExploreFallbacksWalk (revoked scene, blocked demo, missing video); storyReadinessWalk adds report-cannot-run, permission lost (403) and a failed start in Explore and Present (302304fc62).

**Known gaps:** Criterion 6 hosted half: at DG-295's landing the hosted studio could not apply 'Switch to a new tab' because the story envelope had no demo open mode; DG-622 (Demo scenes can open in a new tab) added it with its walk check in storyReadinessWalk, so the gap is closed by DG-622.; Observed journey 7 walked with the owner on the real app is owner-only: moved to DG-456 (pilot acceptance), next to its live readiness check with a real external demo URL.

**Where the code lives:**

- `server/managed/story-readiness.mjs`
- `src/spec/story-reachability.mjs`
- `src/managed/story-readiness-list.tsx`
- `src/story-player/page/story-page-readiness.tsx`

### DG-296 — Follow-up from a session: the scenes covered, as live references in a reviewed document

Completed 2026-12-02. Roadmap item: [DG-296](/Roadmap/completed/DG-296-story-follow-up/item.md).

**Shipped:** A reader creates a follow-up draft from the story reader's More menu (Create follow-up draft): one document in their personal Documents area listing the covered scenes in session order with live ::scene references and Explore deep links, detours nested and labelled, a revisit once at its first position, restricted scenes without title, no notes, timings or path; nothing else about the session is stored. Built under DG-412 and audited 2026-11-24 (commit 11d54f0e). Re-verified on main 56c787c9 on 2026-12-02: unit story-follow-up, story-follow-up-session, story-page-follows-head, document-print-view and document-export-markdown 87/87; DB suite managed-story-follow-up 6/6 (criteria 5, 6, 8, 10); hosted walk step storyFollowUpWalk passed (15 s).

**Planned vs delivered:** Owner ruling 2026-11-22 (DG-412): the follow-up starts from the reader (its bar's More menu), not from the presenter view; milestone 1 keeps its planned wording. The presenter-side entry waits for Present mode (DG-291, still active); nothing delivered here relies on it.

**Known gaps:** Criterion 6's browser half: no browser test shows a restricted entry; the two-principal DB test and the unit test are the evidence.; A live follow-up on the owner's story stays an owner step under DG-456 if the owner asks.

**Where the code lives:**

- `src/managed/`
- `src/story-player/`

### DG-30 — Flow particles

Recorded complete in the 2026-10-02 completion archive. Roadmap item: [DG-30](../../Roadmap/completed/DG-30-flow-particles/item.md).

**Shipped:** Flow particles: canvas overlay, cadence/sprite/density from schedule/kind/volume, reduced motion, export-excluded

**Planned vs delivered:** Completion applies to the accepted or slimmed scope recorded in the archive, not every broad historical idea in the item.

**Evidence:** DG-30.md (in the source repository)

### DG-31 — Story engine v2

Recorded complete in the 2026-10-02 completion archive. Roadmap item: [DG-31](../../Roadmap/completed/DG-31-story-engine-v2/item.md).

**Shipped:** Story engine v2: story: in YAML, camera choreography (fit + follow-the-edge), dimming, callouts, narration, story bar, autoplay

**Planned vs delivered:** Completion applies to the accepted or slimmed scope recorded in the archive, not every broad historical idea in the item.

**Evidence:** DG-31.md (in the source repository)

### DG-320 — Theme and design seams: schemas, kinds, slots, migrations, routes

Completed 2026-12-06. Roadmap item: [DG-320](/Roadmap/completed/DG-320-design-theme-seams/item.md).

**Shipped:** The design seams: theme and document-design schemas, kinds, the Design root and sections, defaults, the base theme token table and additive migrations 080 and 081.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- Not recorded.

### DG-321 — Theme resolution, light and dark, versions across content

Completed 2026-11-11. Roadmap item: [DG-321](/Roadmap/completed/DG-321-theme-resolution-versions/item.md).

**Shipped:** Every story, document, diagram, illustration and design resolves to one effective theme and design by the same-major follow rule, with light and dark values, as-approved theme records, batched resolution and tenant defaults, readable over MCP (landed on main in ae9cd25e8; branch gate and six DB suites green).

**Planned vs delivered:** Landed on main inside the story and design squash commit ae9cd25e8 rather than on its own; the supervisor's full proof has not run on that commit.

**Known gaps:** None.

**Where the code lives:**

- `server/managed/`
- `src/design/`

### DG-322 — Design area high-fidelity prototype

Completed 2026-11-11. Roadmap item: [DG-322](/Roadmap/completed/DG-322-design-area-prototype/item.md).

**Shipped:** An interactive prototype of the Design area overview, theme editor, story design editor and design picker, built from real brand-ui components on fixture data, approved by the owner and the design critic; it is the reference the built Design screens were checked against (findings docs/findings/DG-322-design-area-prototype.md; landed on main in ae9cd25e8).

**Planned vs delivered:** The built editors draw drafts on the draft page in Personal, not inside Design as the prototype does (owner decision 2026-11-10, recorded on DG-327).

**Known gaps:** None.

**Where the code lives:**

- `src/design/`

### DG-323 — Migrate the template, artwork and document designs onto the corporate theme

Completed 2026-11-19. Roadmap item: [DG-323](/Roadmap/completed/DG-323-migrate-to-themes/item.md).

**Shipped:** The tenant's design artwork, page layouts and document designs moved onto the stored corporate theme: the release seeds corporate theme 1.0.0, story design 1.1.2 and the plain and whitepaper document designs as data; content roots draw from the resolved theme; the DG-178 changes fold into each tenant's default theme and migration 082 freezes their tables (writes answer 409 design-moved); a brand-literal scan keeps colours and the company name out of code. Parity 0 px in 11 pairs.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** Owner confirmation of the corporate values and parity shots moved to DG-328's owner-gated steps (2026-11-19).; Whole-whitepaper PDF export stalls (pre-existing, unverified).

**Where the code lives:**

- Not recorded.

### DG-324 — Diagrams and illustrations read their theme

Completed 2026-12-18. Roadmap item: [DG-324](/Roadmap/completed/DG-324-diagrams-illustrations-read-theme/item.md).

**Shipped:** Diagram style profiles and illustrations take every brand colour from their theme: an embedded one from its story's or document's theme (including a slide's live canvas), a standalone one from its own theme or the tenant default, on the canvas, in the Pages view and PDF and in the published viewer (commits 66892ad7b and c4d8e444c, on the render work the neutral repository started with); on the corporate theme all 16 parity pairs show 0 differing pixels (theme-parity-probe, aa6a70cc0 against c4d8e444c, 2026-12-18).

**Planned vs delivered:** Milestone 4: the owner trusted the machine parity result without before/after pictures (owner decision 2026-12-18), as for DG-323.; Role fill contrast was closed by DG-415 (useFillInk reads the nearest content theme scope); DG-324 added the rendered test with revert proof.; A slide's live canvas is not yet mounted by product code; it carries the story's theme when it is (unit test with revert proof), so no walk proves it.

**Known gaps:** The architecture visual lens in its theme-following profile paints application tokens only and reads no content theme departure; follow-up DG-599 (lead's ruling 2026-12-18).; The render half's pre-change parity baseline (fa19e6ada) is not in this repository; the parity run against aa6a70cc0 proves milestones 2 and 3 only.

**Where the code lives:**

- `src/style/`
- `src/illustration/`
- `src/themes/`
- `src/managed/figures/`
- `src/managed/standalone-theme.tsx`
- `src/managed/document-export/`

### DG-325 — Design area: navigation, overview and read screens

Completed 2026-12-06. Roadmap item: [DG-325](/Roadmap/completed/DG-325-design-area-screens/item.md).

**Shipped:** The Design area is in the main navigation with its overview and read screens for themes, artwork, story designs and document designs.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** The owner's approval of the look is in DG-456 (Owner review and judgement); no design-critic PASS was logged after the last correction

**Where the code lives:**

- Not recorded.

### DG-326 — Drafts, review and impact report for themes and designs

Completed 2026-12-19. Roadmap item: [DG-326](/Roadmap/completed/DG-326-design-review-impact/item.md).

**Shipped:** Themes, story designs, document designs and theme packages go through draft, proposal, review and publication with one impact report per proposal (followers per kind, light and dark samples, contrast drops, what stays on an old major); Approve waits for the report and owners may approve their own; a package proposal and its report name each design by its document's title (API 1.102.0, MCP 5.4.0). Evidence: designReviewWalk 114/114 and managed-design-packages 21/21 on dff84aad1.

**Planned vs delivered:** Reworded for the theme package by the owner on 2026-12-06; the package proposal entry counts as covered by the owner's look approval of 2026-11-09 (lead, 2026-12-19).; Design critic gave FIX twice; both rounds' findings were fixed in this item (design titles on rows and in the report, Changed shown once) and the lead waived a third round once the walk passed (2026-12-19).; No pnpm gate before READY (lead rule); the focused unit, contract, DB and walk checks ran, and the full proof runs nightly on merged main.

**Known gaps:** No walk step draws a document after a package major; the unit test document-package-design covers the browser's choice of the approved major (lead, 2026-12-19).; Critic polish not taken: the count repeated in the package heading, no words on a row without Open, mixed version formats, and the app-wide ghost Open button.

**Where the code lives:**

- `server/managed/package-plan.mjs`
- `server/managed/design-impact.mjs`
- `src/reviews/`

### DG-327 — Visual editor I: theme editor and story design master and layouts

Completed 2026-11-11. Roadmap item: [DG-327](/Roadmap/completed/DG-327-theme-story-design-editor/item.md).

**Shipped:** Design owners edit a theme draft (colours in light and dark, fonts, logos, inherited or overridden, contrast chips, live preview of slide, page, diagram and illustration) and a story design draft (master parts, layouts, duplicate layout, source split) visually on the draft's own page in Personal; New theme starts an unlinked draft that publishes into Design > Themes on approval; every edit writes back through span splices that keep comments (main ae9cd25e8; walk themeEditorWalk and storyDesignEditorWalk green; theme and story design editor harnesses pass; pnpm gate green; brand-ui audit --strict clean).

**Planned vs delivered:** Drafts are edited on their page in Personal, not inside Design as the DG-322 prototype drew (owner decision 2026-11-10).; No design-critic PASS: after six critic rounds the owner chose to wrap up and approved the look from screenshots on 2026-11-11.; The supervisor's full proof (pnpm check, gate --full) has not run on the landed commit; evidence is pnpm gate, the named walk steps, harnesses and DB suites on wp/editor.

**Known gaps:** Follow-ups from critic round 6: invalid-colour message from the first keystroke; propose dialog says Reviewed by you. before review; story layout fixture footer boxes overlap; some harness shots taken before the page settles.; Document design editor and artwork stay in DG-328; deleting layouts stays source only.

**Where the code lives:**

- `src/design/`
- `src/spec/design-splice.mjs`
- `src/story-editor/rect-layer.tsx`

### DG-328 — Visual editor II: document design settings and artwork

Completed 2026-11-20. Roadmap item: [DG-328](/Roadmap/completed/DG-328-document-design-artwork-editor/item.md).

**Shipped:** Design edits document designs and theme artwork under review (commit 14032b2): the document design editor (family, colours and fonts with live repaint at p95 18.1 ms, cover and inverse logos, page art zones moved by drag or arrow keys with Escape and Reset position, a read-only contents page fact, undo, Form/Source parity in light, dark and 390 px phone, every state); the theme artwork editor (add, replace, retire and undo-retire pieces in a theme draft); retired pieces flag the documents naming them; earlier DG-178 page moves carried exactly into stored document designs; documents follow a moved or replaced logo in the paged view and PDF; drafts made from shipped designs drop the build header; the cover sample draws the brand lockup as it prints. Every deliverable reviewer PASS; final design critic PASS 9/9/9/9 on 81c242a; pnpm gate exit 0, walk six steps 195/195, eight DB suites exit 0.

**Planned vs delivered:** DG-323 was retired into this item (owner 2026-11-19); DG-178's live-edit page design editing is delivered under review instead of live (owner decision H2).

**Known gaps:** The owner approved the look of the result on 2026-11-21 (AskUserQuestion, "Yes, I approve the look"); on 2026-11-21 the owner also accepted the DG-323 machine parity result (0 differing pixels in 11 pairs) without new pictures (AskUserQuestion, "Trust the machine result"); on 2026-11-21 the owner confirmed the corporate theme 1.0.0 colour values from screenshots of every theme tab in light and dark (AskUserQuestion, "Yes, confirm colours"), so no owner step of DG-328 stays with DG-123 (pilot acceptance).; Follow-ups: line-level review diffs (DG-362); MCP design tools and document_validate wording (DG-335); inherited artwork not listed in a theme draft; Design overview cards draw the pack lockup, not a design's logo override; contents page control in a draft.

**Where the code lives:**

- Not recorded.

### DG-329 — Design and theme picker, defaults, Properties › Design

Completed 2026-12-06. Roadmap item: [DG-329](/Roadmap/completed/DG-329-design-picker-defaults/item.md).

**Shipped:** Authors pick a story or document design when creating and switch in Properties, standalone diagrams pick a theme, and content with no name uses the tenant default and says so.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** The owner's approval of the look is in DG-456 (Owner review and judgement); no design-critic PASS was logged after the last correction

**Where the code lives:**

- Not recorded.

### DG-340 — Slides follow the corporate story design's contract

Completed 2026-12-06. Roadmap item: [DG-340](/Roadmap/completed/DG-340-slides-follow-design-contract/item.md).

**Shipped:** Nothing was built under this item: its slide-contract fixes were superseded by DG-429 and the neutral pack design.

**Planned vs delivered:** Not delivered by this item: superseded by DG-429 and the neutral pack design.

**Known gaps:** Obsolete by lead decision 2026-12-06 under the owner's delegation of 2026-12-06; superseded by DG-429 and the neutral pack design

**Where the code lives:**

- Not recorded.

### DG-360 — Story opening redesign: story page with Routes and Scenes tabs, route story map, editable cover

Completed 2026-11-19. Roadmap item: [DG-360](/Roadmap/completed/DG-360-story-opening-redesign/item.md).

**Shipped:** The story opens on a story page: title, description, audience and the main route's scene count beside a chosen cover; Routes and Scenes tabs of live-picture cards (restricted scenes show Content unavailable); a route card opens a read-only route story map at its own address; a lone scene has only Back to story; Edit makes the page editable (title, description, routes, scenes, cover). Evidence: commits 339ae02, de63c52, 384165d, 7db6b8c; walk steps exploreWalk, storyKeyboardWalk, storyPageEditWalk, storyPageReaderWalk, storyStudioMapWalk (57 checks, 0 failed); the owner-requested proof run (full check and the CI verify job) green on 7db6b8c, 2026-11-19.

**Planned vs delivered:** Owner 2026-11-19: the header and route cards count scenes instead of showing about N min, since stories carry no per-scene time.; Owner 2026-11-19: Edit opens the story page itself, editable, with title-renames-library-entry and a cleaned-up Edit bar; added to this item rather than a new one.

**Known gaps:** Linked-section placeholders on the story page and a shared-link preview of the page (not possible behind sign-in) were not built.

**Where the code lives:**

- `src/story-player/explore/`
- `src/story-player/page/`
- `src/managed/story-library-title.ts`

### DG-361 — Story page as a route map: compare routes, preview scenes, and edit routes on the map

Completed 2026-12-02. Roadmap item: [DG-361](/Roadmap/completed/DG-361-story-page-route-map/item.md).

**Shipped:** The story page is a route map: a route chooser with Start or Continue, a preview stage, a map of every route's stops and detours, scene cards, a reader progress rail and an ending that lists unseen detours and scenes. Routes and stops are edited on the page with undo, each edit maps to a story_write operation (new setRouteAudience, contract 3.5.0), and phones show the chosen route as a vertical line (main 708af2ee).

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- `src/story-player/`
- `server/managed/`

### DG-363 — Story page: one storyline strip, a route picker and a scene inspector

Completed 2026-11-22. Roadmap item: [DG-363](/Roadmap/completed/DG-363-story-page-storyline-strip/item.md).

**Shipped:** The story page is one storyline strip with a route picker (search, one comparison route) and a scene inspector with Edit slide in one click; edit mode on the same page (inline title, description, audience; add, detail and duplicate scene; eye per route; grid with drag, range select, bulk actions; Undo); sentence validation, backup scenes listed, L-413 for hidden in routed stories; operations duplicateScene, addDetailScene, setSceneVisibility in story_write and the guide; walk storyPageWalk light and dark, desktop and phone (commits 382ef9e, c6a8d52, 8da2181).

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- Not recorded.

### DG-364 — One player for reading and presenting

Completed 2026-11-24. Roadmap item: [DG-364](/Roadmap/completed/DG-364-one-player/item.md).

**Shipped:** One Play entry opens one player: its caret menu offers Present and Rehearse, an empty story shows Play disabled; presenter view is a layout of the same session (S), with labelled controls, next build and next scene, a 16:9 live stage fitted to its pane with the whole diagram inside it, and End story in one step; Edit from a scene opens that scene in the slide editor and Done returns to it; readiness, follow-up, pointer, waiting screen and audience window keep their walk steps (commits 25d46e89, e3cdf5b5, 59307abf).

**Planned vs delivered:** The reader and presenter chrome shipped as one bar above and one below the scene, then DG-412 replaced it with one top bar (icons with names and tooltips) and the pad; the labelled-controls part of the presenter milestone is met through that bar.; The diagram fit is checked in the hosted walk on one three-node diagram scene (presentDiagramWalk); the harness browser test fits a stand-in box.

**Known gaps:** None.

**Where the code lives:**

- `src/story-player/present/`
- `src/story-player/chrome/`

### DG-365 — Slide editor shell: filmstrip, insert, placeholders, one undo

Completed 2026-11-22. Roadmap item: [DG-365](/Roadmap/completed/DG-365-slide-editor-shell/item.md).

**Shipped:** The slide editor has a click target for every region of every layout, placeholders that take typed text, an Insert menu (text, picture, each primitive, diagram, box; duplicateBlock), a filmstrip grouped by route and section with add, duplicate, hide and delete, a layout picker with thumbnails and a remedy before a layout change blanks a slide, one undo and redo for Story, Slides and Source, sentence validation, and Split as a toggle in Source; walk slideEditorWalk (commits e87b8dc, 2c88a3e).

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- Not recorded.

### DG-366 — Element identity: ids on primitives, pairing and duplicate operations

Completed 2026-11-21. Roadmap item: [DG-366](/Roadmap/completed/DG-366-element-identity/item.md).

**Shipped:** Every story save writes a stable id on each primitive (p- prefix) and a second save adds nothing; the slide renderer marks the top-level blocks of a region with data-block; one shared pairing function (src/spec/story-pairing.mjs) passes the 11 matching cases; duplicateScene keeps element ids so a copy pairs with its source and is in story_write and the story guide (MCP contract 3.6.0); L-010 warns per incoming step when an auto-animate slide pairs with nothing. Commits ffd565d, 382ef9e, 96daed9, 39f7e11; wave-1 gate, 8 story and MCP DB suites, six story walk steps and the stage harness (15 of 15) green on 39f7e11.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- `src/spec/story-pairing.mjs`
- `server/managed/story-source.mjs`
- `server/managed/story-render.mjs`
- `src/spec/story-ops/scene-structure-ops.ts`

### DG-367 — Motion in the player: one stage, transitions for every scene kind

Completed 2026-11-22. Roadmap item: [DG-367](/Roadmap/completed/DG-367-motion-one-stage/item.md).

**Shipped:** The player keeps two layers for every scene kind (slide, diagram, illustration, document excerpt, image, demo, video) with at most one leave layer on quick steps; transitions resolve per the 15 RS-32 cases with mirrored Back and Return; the design motion block (exits, speeds, easings, meaning) reaches story_contract and setTransition; transition pickers with hover preview in the Design area, story settings, scene inspector and connection panel; reduced motion and render mode play nothing; presenter and audience show the same transition; walks sceneKindsMotionWalk and sceneMotionWalk (commits d3dd9aa, d79b3c2, 3b5cb93, f3b51ac, a953873).

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- Not recorded.

### DG-368 — Builds: build mode, beat scrubber, exit effects and timing

Completed 2026-11-23. Roadmap item: [DG-368](/Roadmap/completed/DG-368-builds-ui/item.md).

**Shipped:** Build mode on a story slide: click to add or remove an element's build, numbered badges, drag to reorder, previous, effect and behaviour per step, clear builds, plus the beat scrubber; walk step buildModeWalk proves drag-to-reorder (d705b77b; buildModeWalk exit 0, 12/12; pnpm gate exit 0 152s)

**Planned vs delivered:** The last milestone needed no product change: build mode drag already worked, so d705b77b only adds the drag proof to the walk step

**Known gaps:** The whole walk and the DB suites run in tonight's supervisor proof on merged main

**Where the code lives:**

- `src/story-editor/`
- `scripts/tests/helpers/build-mode-walk.mjs`

### DG-369 — Auto-animate: morph paired elements between scenes

Completed 2026-11-22. Roadmap item: [DG-369](/Roadmap/completed/DG-369-auto-animate-morph/item.md).

**Shipped:** Auto-animate morphs paired elements between two slides by translate and width/height with fill interpolated and no text stretch, pairing by the step taken (route, detour, go-to, back), with per-element speed, delay and easing from setBuild; Duplicate and animate in the scene inspector menu and the filmstrip; hosted browser proof at the midpoint forward, back and after a detour, light and dark (commit 76b336c).

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- Not recorded.

### DG-37 — Style system

Recorded complete in the 2026-10-02 completion archive. Roadmap item: [DG-37](../../Roadmap/completed/DG-37-style-system/item.md).

**Shipped:** Style system: profile schema + loader + cascade, four box anatomies, lens renderers, profile linter, atlas-clean / atlas-visual / org-marketecture

**Planned vs delivered:** Completion applies to the accepted or slimmed scope recorded in the archive, not every broad historical idea in the item.

**Evidence:** DG-37.md (in the source repository)

### DG-370 — Links from slide elements and text to scenes and addresses

Completed 2026-11-22. Roadmap item: [DG-370](/Roadmap/completed/DG-370-slide-links/item.md).

**Shipped:** A link key on a directive and Markdown links to a scene id compile (unknown target is a diagnostic); linkElement is in story_write and the guide; the player follows a scene link as a go-to with Return in reader and presenter, the manifest lists it as a derived connection (managed API 1.12.0) and the storyline draws link chips; the slide editor has a Link control with a scene picker and a web address (commits e87b8dc, 96daed9, d0ec955).

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- Not recorded.

### DG-371 — Autoplay for unattended screens and a remote audience

Completed 2026-12-06. Roadmap item: [DG-371](/Roadmap/completed/DG-371-autoplay-remote-audience/item.md).

**Shipped:** A story plays by itself: per-scene durations, Play automatically, loop, a pause control and a time-left line, switched on per session.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** The follower device and phone remote are DG-455

**Where the code lives:**

- Not recorded.

### DG-38 — Lens switch

Recorded complete in the 2026-10-02 completion archive. Roadmap item: [DG-38](../../Roadmap/completed/DG-38-lens-switch/item.md).

**Shipped:** Lens switch: Technical / Visual control, profile chip (view-only swap, Apply to…), lane layout (ELK partitions + control-plane band), the smooth animated lens transition (S10), box hover/⌥-click, export/present honour the lens

**Planned vs delivered:** Completion applies to the accepted or slimmed scope recorded in the archive, not every broad historical idea in the item.

**Evidence:** No separate findings file; see the roadmap item and the R1 engineering handoff.

### DG-380 — Audience window: the connection state is proven by the audience

Completed 2026-11-23. Roadmap item: [DG-380](/Roadmap/completed/DG-380-audience-connection-probe/item.md).

**Shipped:** The audience window stays connected while the control window is hidden or slowed (fullscreen audience); a closed control window still shows Reconnecting within about 3 s (c20e82d1 from 1c9fead9; pnpm gate exit 0 287s and walk steps presentWalk, sceneMotionWalk, detourKeysWalk, storySessionIsolationWalk, storyWorkflowWalk exit 0 on source-identical 3ed0a042; new browser script story-audience-hidden-browser.mjs: 120 s throttled control page without label, label 2339 ms after close)

**Planned vs delivered:** Built as option C of RS-34 section 3.5: a repeated frame or ping restores connected without re-applying, a hello probe after 1.5 s, the label only after 3 s, an audience pong heartbeat every 300 ms

**Known gaps:** Real hidden or fullscreen window throttling is emulated (a headless page cannot be hidden); the owner's live check with a real second screen is still open

**Where the code lives:**

- `src/story-player/present/channel.ts`

### DG-381 — Edit Slides: scene keys, notes that keep their size, a resizable story panel

Completed 2026-11-24. Roadmap item: [DG-381](/Roadmap/completed/DG-381-edit-slides-keys-notes-panel/item.md).

**Shipped:** Edit Slides moves by scene keys and by the mouse wheel one scene per gesture, notes fill their panel, the story panel resizes (fdfe0302, 0363770c; combined proof on 0363770c green 2026-11-24 (gate --full 1120 s, gate --db, image:render, smoke:render))

**Planned vs delivered:** Wheel navigation added after the first delivery

**Known gaps:** None

**Where the code lives:**

- `src/story/`

### DG-385 — Story map: the card's panel button always answers

Completed 2026-11-24. Roadmap item: [DG-385](/Roadmap/completed/DG-385-story-map-card-details-button/item.md).

**Shipped:** The story map card's panel button is named Details with the panel icon; pressing it selects the card, opens the panel on its scene tab and moves focus to the panel's heading, and pulses the panel once when it already shows that card (0a31872a)

**Planned vs delivered:** No second card control opens a linked asset: the scene panel's existing Open asset is that control (owner 2026-11-23)

**Known gaps:** The reviewer's own steps for the 2026-11-20 report moved to DG-123 (pilot acceptance, tracked outside this repository); on a phone the map is read-only and Details only selects the card

**Where the code lives:**

- `src/story-studio/`

### DG-386 — Story status stamp: Draft on exports of an unpublished version

Completed 2026-11-23. Roadmap item: [DG-386](/Roadmap/completed/DG-386-story-status-stamp/item.md).

**Shipped:** A story's front matter key stamp (one line, at most 40 characters, such as Draft or Confidential) is drawn in the design's fixed confidentiality zone on every slide in Present, on the print page and in the story PDF; without the key nothing is drawn. The compiler refuses a value that is not one line of text (L-001) or over 40 characters (L-004); setFrontmatter sets and unsets it; the story PDF's export record and audit row name the stamp (null when none). API contract 1.14.0, MCP contract 3.16.0 with the story guide, the atlas-stories skill and docs/managed-mcp.md. Commit 88afb9b8.

**Planned vs delivered:** Owner answers 2026-11-23 (D5 'Off by default', 'No new switch'): no automatic Draft stamp on an unpublished head and no export dialog control; the stamp is the story's own word, drawn on head and publication alike.; The stamp place reuses the design's existing fixed text zone confidentiality instead of a new fixed text kind; the default design's title-content-image layout narrows it to 800 wide. On the full-canvas image layout there is no place outside the figure, so the stamp is drawn over the image, as the page number is.

**Known gaps:** The PDF made by the live render service was not checked; the print page it loads was walked (storyStampWalk). Owner or live step.; Organisations already seeded with the default design keep its earlier stamp geometry; the design version was not bumped.

**Where the code lives:**

- `server/managed/story-stamp.mjs`
- `server/managed/story-compile.mjs`
- `server/managed/story-render.mjs`
- `server/managed/export-records.mjs`
- `src/spec/story-ops/slide-ops.ts`
- `scripts/tests/story-stamp.test.mjs`

### DG-41 — Styles page + profile editor with live preview; folder settings; inspector Diagram section; MCP style.*; completions

Completed 2026-12-06. Roadmap item: [DG-41](/Roadmap/completed/DG-41-styles-page/item.md).

**Shipped:** Nothing was built: a Styles page was superseded by the Design area (DG-320 to DG-329) and DG-420.

**Planned vs delivered:** Not delivered: superseded by the Design area.

**Known gaps:** Obsolete by lead decision 2026-12-06 under the owner's delegation of 2026-12-06; superseded by the Design area

**Where the code lives:**

- Not recorded.

### DG-411 — Story page v2: routes as rows, a Scenes tab and the control rules

Completed 2026-11-22. Roadmap item: [DG-411](/Roadmap/completed/DG-411-story-page-v2-routes-scenes/item.md).

**Shipped:** Story page v2 (landed as 577b1c15): routes as rows with their detours, a Scenes tab, reading and Edit on one board with one inspector, drag along and across routes, the route checklist of a scene, '+' inserting after a frame, the v2 document bar (Private draft, Saved, Story/Slides/Source, Undo, Redo, Done, More; Download PDF behind Export, Rehearse in More, page problems in Done's list), template tokens never shown, and insertScene taking a section (MCP contract 3.13.0). Reviewer round 3 PASS; side-by-side visual review of targets 01 to 12 PASS; pnpm gate exit 0 (838 s); the 14 reached walk steps green. Proof batch (DB all, gate --full, full walk) running on 577b1c15 by the test supervisor.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- Not recorded.

### DG-412 — Story player v2: one bar, the pad and two-direction navigation

Completed 2026-11-23. Roadmap item: [DG-412](/Roadmap/completed/DG-412-story-player-v2-pad-navigation/item.md).

**Shipped:** Story player v2 (landed as fbeb4a5f): the reader is one bar and one line, with draft and saved state shown once in the document bar; the pad, arrow keys and J navigate in two directions in reader and presenter, also when a diagram has the focus, and right inside a detour returns to its scene; detours are named under the scene and dotted on the route line; the presenter is a top bar with five icons, scene, pad, next-press preview, detours and notes; a route ends in one line with its takeaway and the way back to the story. Code review round 3 and visual round 3 PASS beside targets 20 to 28 (planning/runs/2026-11-22-4.md).

**Planned vs delivered:** Delivered as planned.

**Known gaps:** Non-blocking carry-overs from review: J takes the first link only; the tooltip swallows the first Escape; end-slide focus outline, bar title weight, reader-view icon, plate inset ring and the Next-press letterbox differ slightly from the targets; the presenter's step fallback gives no reason; no wiring test for the control handle assigned in render.

**Where the code lives:**

- Not recorded.

### DG-413 — Flow component: compact navigator, any route on the canvas, the Flow tab

Completed 2026-12-02. Roadmap item: [DG-413](/Roadmap/completed/DG-413-flow-component-navigator-routes/item.md).

**Shipped:** The story Flow component shows compact scene nodes, follows the current scene while playing and draws the route being played or selected, with a navigate mode in reader and presenter. Flow is the story page's third tab, where any route is built on the canvas and a selected connection is edited in an inspector beside it; the Map and Arrange entries are gone (main 427bd661).

**Planned vs delivered:** The Flow route chooser also offers Whole story, which shows the free story map (owner decision 2026-11-24)

**Known gaps:** No reviewer has compared the five Flow tab walk screenshots with their target images

**Where the code lives:**

- `src/story-player/`
- `src/story-studio/`

### DG-418 — Story design tokens, outlines, arrows, icons and contrast conditions

Completed 2026-11-22. Roadmap item: [DG-418](/Roadmap/completed/DG-418-story-design-tokens-outlines-arrows-icons/item.md).

**Shipped:** story designs take custom tokens and vocabulary.outlines classes; u-arrow utilities and data-icon icons in slide HTML pass the sanitizer and render; contrast.allowed takes minPx and weight

**Planned vs delivered:** landed on main as squash ef931c0b; builder gate exit 0 (8 steps, 894 unit tests) on fce38b6f; one manual hosted browser check on port 6295

**Known gaps:** no hosted end-to-end browser check added (follow-up DG-423); the 81 reached DB suites and the walk run in the supervisor's proof batch on main; the hosted validator does not check icon names inside slide HTML

**Where the code lives:**

- `server/managed/`
- `src/design/`
- `src/story-player/`

### DG-419 — Story ink-on-fill and render-unavailable fixes

Completed 2026-11-22. Roadmap item: [DG-419](/Roadmap/completed/DG-419-story-ink-and-render-fixes/item.md).

**Shipped:** slide ink on filled regions follows the fill's contrast, with a regression test that fails without the fix; the render-unavailable conditions of story_render are traced and documented in docs/managed-runbooks.md

**Planned vs delivered:** landed on main as squash ef931c0b; builder gate exit 0 (8 steps, 894 unit tests) on fce38b6f; one manual hosted browser check on port 6295; render-unavailable on the hosted deployment proved environmental, so it is documented as runbook checks rather than fixed in code

**Known gaps:** no hosted end-to-end browser check added (follow-up DG-423); the 81 reached DB suites and the walk run in the supervisor's proof batch on main; the deployed render service itself was not inspected (no deploy, owner decision)

**Where the code lives:**

- `server/managed/`
- `docs/managed-runbooks.md`

### DG-42 — Theme bindings: hero + default profiles per theme family; AWS/Azure/GCP theme families app-side; neutral theme owner colouring; theme menu wording

Completed 2026-12-07. Roadmap item: [DG-42](/Roadmap/completed/DG-42-theme-bindings/item.md).

**Shipped:** Nothing more ships from this item: the organization part came with DG-37 and DG-88; the vendor theme families were dropped by owner decision of 2026-10-10.

**Planned vs delivered:** Not delivered by this item: the vendor theme families were dropped by owner decision of 2026-10-10; the organization part came with DG-37 and DG-88.

**Known gaps:** None.

**Where the code lives:**

- Not recorded.

### DG-421 — Story slide rendering fixes: tables, product cards, kicker, grid type scale

Completed 2026-11-22. Roadmap item: [DG-421](/Roadmap/completed/DG-421-story-slide-rendering-fixes/item.md).

**Shipped:** Markdown tables render on content-region slides, ::product cards resolve in document-excerpt scenes, the section kicker flows below a long title, and t-* type-scale classes apply on u-grid wrappers; each with a test that fails without the fix

**Planned vs delivered:** landed on main as squash ef931c0b; builder gate exit 0 (8 steps, 894 unit tests) on fce38b6f; one manual hosted browser check on port 6295

**Known gaps:** no hosted end-to-end browser check added (follow-up DG-423); the 81 reached DB suites and the walk run in the supervisor's proof batch on main

**Where the code lives:**

- `server/managed/`
- `src/story-player/`

### DG-423 — Hosted browser checks for the deck fidelity features

Completed 2026-11-22. Roadmap item: [DG-423](/Roadmap/completed/DG-423-hosted-browser-checks-for/item.md).

**Shipped:** The hosted browser walk has a deckFidelityWalk step: with a seeded walk design it checks a dark-canvas marketecture (fills, dashed outline, two-way arrow with both heads, cell titles, legend) alone, in a document figure and on a story slide embed; the slide classes for fill, outline, two-way arrow, written ink and an HTML icon; and the four slide fixes (Markdown table, section kicker under a long title, grid type scale, product card in an excerpt scene). Landed as main 65da79d8 (squash of c3667b8d); pnpm gate green; pnpm gate --walk -- --only deckFidelityWalk passed all 19 step checks.

**Planned vs delivered:** The walk ran before a lint-only change (four regexes written with {2} instead of two literal spaces, same match); the post-fix proof is the supervisor's full walk on merged main. That walk run's harness teardown check exited 130 (container already gone); the run before passed it.

**Known gaps:** The step leaves its product behind, as productTreeWalk does; the standalone diagram page uses the built-in theme, so the design's added fills are checked on the slide, not on the diagram page.

**Where the code lives:**

- `scripts/tests/managed-e2e-browser.mjs`

### DG-429 — Story slide frame: region weight, ink and alignment, mirrored section, box budget

Completed 2026-11-23. Roadmap item: [DG-429](/Roadmap/completed/DG-429-story-slide-frame-region/item.md).

**Shipped:** A story design region sets its own weight (title and subtitle headings included), ink and horizontal and vertical alignment; the neutral design gains a mirrored section layout and a 24-box budget on content layouts; a design without the keys renders byte-identically (landed as 7dcea678; story-slide-frame tests and the dg429 base digest; walk --only batch of the reached steps on 71078a36 green for deckFidelityWalk, deckRebuildWalk, presentWalk, slideEditorWalk, storyDesignEditorWalk, storyPageWalk and designAreaWalk)

**Planned vs delivered:** The footnote beside a logo was already right and is pinned by a test only; the MCP story guide, docs/managed-mcp.md row and skill reference changed in the same commit (mcp: in-item).

**Known gaps:** storyPageEditWalk is red on main from the DG-413 fallout, owned by the story session; it is not one of this item's steps.

**Where the code lives:**

- `server/managed/story-look.mjs`
- `server/managed/story-template.mjs`
- `server/managed/story-render.mjs`
- `schema/story-template.v1.json`

### DG-430 — Story panels, layout utilities, labelled arrows and a generated legend

Completed 2026-11-23. Roadmap item: [DG-430](/Roadmap/completed/DG-430-story-panels-layout-utilities/item.md).

**Shipped:** Design panels draw a fill, border and a header label class; every design issues u-fill, u-stretch, u-middle, u-span-2/3/4, u-regular and u-light; text inside an arrow draws as its label; an empty u-legend lists the slide's data-legend fills and outlines, with validator rules (landed as 755d75b4; story-panels-utilities tests; reached walk steps green)

**Planned vs delivered:** The MCP story guide, docs/managed-mcp.md row and skill reference changed in the same commit (mcp: in-item).

**Known gaps:** None beyond the RS-37 contract scope.

**Where the code lives:**

- `server/managed/story-html.mjs`
- `server/managed/story-template.mjs`
- `server/managed/story-render.mjs`
- `src/story-editor/validation-model.ts`

### DG-431 — Story primitive looks and design table styling

Completed 2026-11-23. Roadmap item: [DG-431](/Roadmap/completed/DG-431-story-primitive-looks-and/item.md).

**Shipped:** A design defines named looks per primitive (fill, border, inline icon, title marker, kicker colour, chevron headers) selected with look=, plus callout kickers and step dates; vocabulary.table styles Markdown tables (header, stripe, first column, note) (landed as 5e0b5ee6; story-looks-table tests; reached walk steps green)

**Planned vs delivered:** The MCP story guide, docs/managed-mcp.md row and skill reference changed in the same commit (mcp: in-item).

**Known gaps:** Looks cover card, callout, band and step-list only, as the contract names.

**Where the code lives:**

- `server/managed/story-render.mjs`
- `server/managed/story-template-schema.mjs`
- `schema/story-template.v1.json`

### DG-432 — Open story page follows a new head revision

Completed 2026-11-23. Roadmap item: [DG-432](/Roadmap/completed/DG-432-open-story-page-follows/item.md).

**Shipped:** An open story page that shows the head revision takes a newer saved head (for example one saved through MCP), also while a diagram scene is on screen, as a document page does; pages opened at a named revision or at the publication stay as they are. Fix d6467dbf with unit test story-page-follows-head.test.mjs (fails without the fix, passes with it); hosted walk step storyHeadFollowWalk landed as 68d302c7. Supervisor walk of storyPageEditWalk and storyHeadFollowWalk on 985bb31f green (exit 0); the supervisor's full proof gate on 985bb31f green (827 s).

**Planned vs delivered:** No new refresh path: the existing document head-follow gave up when a story scene drew its own diagram in the diagram store; it now takes the new head into the Markdown store in that case and leaves the scene's drawing alone (managed editing gained follow and a shared takeHead).

**Known gaps:** A page opened at a named revision or a publication does not offer to jump to the new head; unchanged behaviour.

**Where the code lives:**

- `src/managed/document-view.tsx`
- `src/managed/editing/managed-editing.ts`
- `scripts/tests/helpers/story-head-follow-walk.mjs`

### DG-433 — Deck rebuild fixtures and side-by-side check

Completed 2026-11-23. Roadmap item: [DG-433](/Roadmap/completed/DG-433-deck-rebuild-fixtures-and/item.md).

**Shipped:** A generic deck-rebuild fixture design and a twenty-slide fixture story, with a render test (story-deck-rebuild) and the deckRebuildWalk step, recreate the reference deck; each slide was screenshotted on an isolated hosted dev app beside its reference and the remaining differences listed (landed as c2da38eb; deckRebuildWalk green in the walk --only batch on 71078a36)

**Planned vs delivered:** The side-by-side sheet and the differences list stay outside the repository, because the reference slides are company material; they go to the owner in the session report, not into the repository.

**Known gaps:** The remaining differences on the list are not fixed here.

**Where the code lives:**

- `tests/fixtures/story/deck-rebuild.story.md`
- `scripts/tests/story-deck-rebuild.test.mjs`

### DG-439 — Presenter view: resize the stage and the side column again

Completed 2026-11-23. Roadmap item: [DG-439](/Roadmap/completed/DG-439-presenter-view-resize-the/item.md).

**Shipped:** Landed as 91944c5f (cherry-pick of 4accec01, same tree). The presenter resizes again with the v2 look: the hairline between the scene column and the notes column and the story map's top edge are grip-less resize handles (no splitter chrome), named, with orientation, a focus ring, arrow keys and Home/End; a double-click fits again. The starting split is fitted so the 16:9 stage fills its area (no empty page at 2157 px), refitted while the window changes until the presenter sizes an edge. Chosen sizes are remembered per browser (atlas.presenter.layout.v1, guarded read/save/forget); a double-click forgets them. A focused edge keeps the arrows, Home, End, Space and Enter; letters and a clicker's Page Down/Up still reach the story. Phone width has no edges. Proof on 4accec01 (tree = 91944c5f): pnpm gate exit 0 in 494s; walk --only storyWorkflowWalk,presentWalk green in 472s; unit tests presenter-layout, story-presenter-layout, story-route-modes with revert proof.

**Planned vs delivered:** Reverses DG-412's no-splitter rule by owner request (2026-11-23); the edges are the target's existing hairline and map edge, not new controls, so the ten-controls count stands. The DG-412 route-modes test now asserts exactly the two named edges.

**Known gaps:** None.

**Where the code lives:**

- `src/story-player/present/presenter-layout.ts`
- `src/story-player/present/presenter-panels.tsx`
- `src/story-player/present/presenter-view.tsx`
- `src/story-player/chrome/story-keys.ts`

### DG-442 — Story player: reliable arrow keys on detours, and detours that move up and down

Completed 2026-11-23. Roadmap item: [DG-442](/Roadmap/completed/DG-442-story-player-reliable-arrow/item.md).

**Shipped:** In the reader and the presenter each arrow key acts on the scene the previous key reached, also while a scene loads; a detour that rejoins the route leaves its detour; Down inside a detour goes deeper when it has its own; Left after coming up returns along the route; arrows move the story while a diagram box has focus; a step into or out of a detour slides vertically (ba2fb9b0 from 23a81942; pnpm gate --force green 855s on that tree after a load-caused timing failure outside the change; DB suite managed-story-follow-up green; walk step detourKeysWalk 14/14 green on the same source before a renumber-only rebase)

**Planned vs delivered:** Renumbered from DG-441 to DG-442 after a number collision with the stored-YAML-reader item; the DG-412 present-session test now expects Down from s-arch to go deeper (owner decision 2026-11-23), sibling Down covered one level deeper

**Known gaps:** The reader pad's own click gate in scene-view.tsx still reads snapshot state, so a pad click during a scene load may do nothing; keys are fixed

**Where the code lives:**

- `src/story-player/`
- `src/interaction/node-nav.ts`
- `src/panes/canvas-pane.tsx`

### DG-448 — Demo scene: Leave demo as a bare control

Completed 2026-11-24. Roadmap item: [DG-448](/Roadmap/completed/DG-448-demo-scene-leave-demo/item.md).

**Shipped:** The demo scene's Leave demo control is a borderless gray plate on the poster and while the demo runs, keeping its keyboard reach and Continue behaviour (3ce873a9). Evidence: combined proof on main 1ef8573f (task b9o5kc2ew): ATLAS_PROOF=1 gate --full green 880s (check 673s), 17-step walk green 838s, --db all 1 suite red (managed-mcp-tool-groups, DG-335 E3 tools without a group, unrelated to this item).

**Planned vs delivered:** Delivered in one commit with DG-449.

**Known gaps:** None.

**Where the code lives:**

- `src/story-player/page/`

### DG-449 — Presenter Next press preview draws demo scenes

Completed 2026-11-24. Roadmap item: [DG-449](/Roadmap/completed/DG-449-presenter-next-press-preview/item.md).

**Shipped:** The presenter's Next press preview draws a demo scene as its poster card (title, site, poster picture) or its kind glyph and title, never an empty box (3ce873a9). Evidence: combined proof on main 1ef8573f (task b9o5kc2ew): ATLAS_PROOF=1 gate --full green 880s (check 673s), 17-step walk green 838s, --db all 1 suite red (managed-mcp-tool-groups, DG-335 E3 tools without a group, unrelated to this item).

**Planned vs delivered:** Delivered in one commit with DG-448.

**Known gaps:** None.

**Where the code lives:**

- `src/story-player/page/`

### DG-464 — Story slide layout: stretching columns, middle tiles, region-fit diagrams

Completed 2026-11-29. Roadmap item: [DG-464](/Roadmap/completed/DG-464-story-slide-layout-stretching/item.md).

**Shipped:** On story slides u-col u-stretch hands its children equal shares of the column height, u-middle on a panel centres its content vertically, and ::diagram{ref=… fit=region} scales the drawing to its slide region without the sheet frame, through the one figure path used by player, print and viewer. Landed on main as e6d31182 (squash of wp/deck-fixes); pnpm gate exit 0 (1121 s) on the rebased branch; walk step deckLayoutFitWalk green (53 s) with screenshots in .evidence/managed-e2e/

**Planned vs delivered:** One drawing path covers player, print and viewer, so no separate viewer change was needed.

**Known gaps:** A 16:9 sheet fitted into a wider region can still leave side gaps; fit keeps the aspect ratio.

**Where the code lives:**

- `src/story-player/slide/`
- `src/managed/figures/`
- `server/managed/story-template.mjs`

### DG-475 — Figures in stories and slides

Completed 2026-12-19. Roadmap item: [DG-475](/Roadmap/completed/DG-475-figures-in-stories-and/item.md).

**Shipped:** A story beat drives an illustration's live figure: the envelope beat key figure ({progress?, state?: {part, name|null}}) reaches the manifest as beatFigures (API contract 1.108.0); an illustration scene with figure beats plays the story's beats, each setting the figure's progress (assembly then hero move) or a part's named state, going back shows the settled figure, and a figure leaving the stage is stopped and hidden. The live figure host contract (progress, state, release, turntable, driven) is typed over the vendored engine. A slide embeds a figure by reference (figurestyle, figurehero; mode=live mounts it in Present) and its still is the settled figure at the slide's last beat, as the static export shows. MCP 5.11.0: story setSceneBeats takes figure on add and the new action figure; create, write and validate check each figure step against the illustration (L-317). Browser walk step storyFigureWalk proves stepping forward and back in hosted mode.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- `src/story-player/adapters/figure-drive.ts`
- `src/illustration/live/runtime.mjs`
- `server/managed/mcp/story-figure-check.mjs`

### DG-520 — Search marks on a story, and one Escape closes the board's hover tip and clears them

Completed 2026-12-02. Roadmap item: [DG-520](/Roadmap/completed/DG-520-search-marks-on-story/item.md).

**Shipped:** Search marks reach a story: a hit opened on a story marks the found words inside the slide (open shadow roots, the slide's own highlight sheet), the story player keeps the address's find words as it moves between scenes, a find-only address change no longer remounts the story, and on the story board one Escape closes the hover tip and clears the marks (owner pass-through ruling 2026-10-25); landed as 097e4d92, landing gate green on 87532353, walk storyKeyboardWalk plus searchStoryFindWalk 25 of 25 green light and dark

**Planned vs delivered:** Milestones 3 and 4, then the title, description and Goal, were reworded from 'the tooltip outlives the Escape' to the owner's pass-through ruling (supervisor decisions 2026-12-02, old wording in log.md); A selected scene beneath the board's hover tip still takes the tip's Escape first (takeKey in the layer stack); storyKeyboardWalk's route-map title locator now names the map's own heading, since the map's live slide previews carry headings in open shadow roots

**Known gaps:** Every marks recount scans the whole asset for open shadow roots (querySelectorAll of every element), a known performance gap on very large diagrams; no item allocated (supervisor decision 2026-12-02)

**Where the code lives:**

- `src/shell/find-marks/`
- `src/story-player/`
- `src/shell/layer-stack.ts`
- `src/routes/find-param.ts`

### DG-547 — Theme package: one version for a theme and its templates

Completed 2026-12-17. Roadmap item: [DG-547](/Roadmap/completed/DG-547-theme-package/item.md).

**Shipped:** A theme and its story designs and document designs are one package: one version, one draft, one proposal, one impact report, one approval, in the browser and over MCP; content follows or pins the package version (2e3336cd57, schema 138, API 1.82.0, MCP 4.58.0)

**Planned vs delivered:** Designs of a package keep their own version numbers, which the server raises at submit; a person sets only the package's number; A theme major reaches content only through a package major, and then every design in the package

**Known gaps:** After a server start, Design shows no packages until an administrator first reads Public; a tenant with more than 10,000 stories or documents gets no packages from the migration and resolves as before; Releasing a package without a limit is DG-573; the empty and copy starts are DG-548

**Where the code lives:**

- `server/managed/package-plan.mjs`
- `server/managed/design-resolution.mjs`
- `server/managed/migrations/138-design-packages.sql`

### DG-548 — Start a design empty or as a copy of the published one

Completed 2026-12-17. Roadmap item: [DG-548](/Roadmap/completed/DG-548-design-start-empty-or-copy/item.md).

**Shipped:** A theme, story design, document design or theme package starts empty, as the next version of a published one, or as a separate copy under a new name that leaves the original as it is, in the browser and over MCP; a new package is approved with all its designs at once (API 1.83.0, MCP 4.62.0, no migration)

**Planned vs delivered:** The MCP arguments mirror the API (newStoryDesign, newPackage, asNew) instead of the planned start and as arguments; An empty story design carries the neutral starter's own fonts and colours, because slides are drawn from the story design alone

**Known gaps:** A theme's colours and fonts do not reach the slides of the story designs that name it; a follow-up item is to be created; A design draft that names a theme which is itself a draft is drawn with the base theme, and an approver does not see the contents of a new design before approval, until DG-552; Adding a further new design to an open package draft has no screen or tool yet; it is part of DG-551

**Where the code lives:**

- `server/managed/design-start.mjs`
- `server/managed/package-plan.mjs`
- `src/design/new-design-dialog.tsx`
- `src/design/new-story-design-dialog.tsx`

### DG-549 — Fonts as files in the theme

Completed 2026-12-18. Roadmap item: [DG-549](/Roadmap/completed/DG-549-theme-fonts/item.md).

**Shipped:** A theme carries its own font files (WOFF2, TrueType, OpenType, stored once per organization by hash, with an optional source and licence for information); stories, document pages, print, the server story PDF and the offline published viewer draw with them through a private face name, the application keeps its own fonts, a missing or damaged file falls back to the base font with a font-unknown or font-broken save warning, design bundles and backups carry the files, and MCP's design tool lists, adds and retires typefaces. Evidence: cd86d30b6 (parts 1 and 2), 6fb36cc49 (part 3, walk themedDiagramWalk 55 of 55 with fail-without-fix), image proof build:managed, image:managed and smoke:managed green at cd86d30b6.

**Planned vs delivered:** F3 (licence record) became a deviation by owner decision 2026-12-18: no licence rule, policy N6 unchanged, a font without a licence is neither refused nor flagged.; F4's diagnostic is the save answer's font-unknown and font-broken warnings (also over MCP); the walk reads it from the save answer, not from the Design area's screen.; Part 3's walk found and fixed a real miss: the server story PDF drew no theme font because the print sheet's slide never received its scene's content theme.

**Known gaps:** The design impact sample pictures still draw the base font.; The presenter's slide is not walked.; Documents and standalone diagrams in the browser rely on the typeface property's fallback for a missing file, not the server's stored-file filter.; A story design that names its own font family (every starter names Inter) wins over its theme's typeface; follow-up DG-600.; Seen, not investigated: in a document's print the lead paragraph of a dark band draws the application's sans font while the body draws the theme face.

**Where the code lives:**

- `server/managed/theme-font-services.mjs`
- `src/spec/theme-typefaces.mjs`
- `src/spec/theme-resolution.mjs`
- `src/story-player/`
- `src/managed/document-export/`

### DG-550 — The diagram look in the theme

Completed 2026-12-19. Roadmap item: [DG-550](/Roadmap/completed/DG-550-theme-diagram-look/item.md).

**Shipped:** A theme's diagram group holds the technical and visual look (cards, lines, spacing, labels) as overrides of the shipped style profiles, validated with a field path and plain sentence; canvas, story stage, documents, PDF and the published viewer draw it. Under the application's colours a visual diagram draws every non-colour field its theme's look sets (lane radius and accent, title weight and alignment, item icon and bullet, pills, flow width, dash and marker). A hosted diagram naming a theme waits for it (at most 3 s) and never draws the default look first. An edition's own profile values reach every theme as its base package's look. MCP design write takes the group (contract 5.1.0); API contract 1.100.0. Evidence: b566edb17, 36e751651, 352a91672; walk visualRoundTripWalk (D1) and themedDiagramWalk (D2) green; DB suite managed-mcp-design-area 18/18 (D4); unit theme-diagram-look 11/11 (D1, D3, D5) and standalone-diagram-theme 6/6, 17/17 on main after landing.

**Planned vs delivered:** The pack's profile files stay for fields a look cannot hold (title, owners, vocabulary, typography family); removing them needs the partner pack changed outside this repository. Look fields reach drawing through the base theme as M2 asks.; No MCP schema read gained a field: MCP has no theme-schema read, so the design write description and its diagnostics tell a client the fields.; publishedStyle.resolved in the published file is still checked against the shipped profiles; the viewer draws under the snapshot's content theme, which carries the look (lead checked 2026-12-19).; Lead decision 2026-12-19, in-item: under followTheme colours keep following the application while non-colour fields draw from the theme's look; only fields the theme writes draw, so the base theme stays pixel-identical (D1). D2 extended with lane radius and flow width checks and a first-draw check, each failing without its fix.

**Known gaps:** The technical lens draws no non-colour look field under the application's theme: its zone radius carries the zone kind and its dash the flow style, so one look value would erase that meaning (lead accepted 2026-12-19).

**Where the code lives:**

- `src/spec/`
- `src/style/`
- `src/visual/`
- `src/managed/`
- `server/managed/`

### DG-551 — Theme image library, bulk upload and bundle import and export

Completed 2026-12-17. Roadmap item: [DG-551](/Roadmap/completed/DG-551-design-bulk-upload-bundle/item.md).

**Shipped:** A theme holds up to 400 pictures of its own in SVG, PNG, JPEG or WebP, each with a kind and backgrounds up to 8 MB, named alike by story and document designs; a whole theme package, its designs and its pictures, is imported and exported as one bundle over short-lived links, in one transaction and without a picture passing through the model; an open package draft takes a further new design in the browser and over MCP (API 1.85.0, MCP 4.65.0, migrations 140 and 141)

**Planned vs delivered:** One link takes a whole upload pass instead of one link per file, and lasts one to five minutes; what was sent stays available to the same key for 15 minutes; The bundle's description is itself a file sent over the link, so the model writes no design text again; Adding a further new design to an open package draft was not planned and came in here; a restore takes the new formats and sizes back, joined with DG-572

**Known gaps:** Font files in a bundle follow with DG-549, which holds the font half of check B1 as its own check F6; Pictures of a story design that live outside its theme are listed in the export as not carried; The new first sentence of a refused export has no test of its own

**Where the code lives:**

- `server/managed/design-bundle-services.mjs`
- `server/managed/design-transfer-services.mjs`
- `server/managed/theme-artwork-services.mjs`
- `src/design/artwork-editor.tsx`

### DG-552 — Preview real content against a draft design

Completed 2026-12-18. Roadmap item: [DG-552](/Roadmap/completed/DG-552-design-draft-preview/item.md).

**Shipped:** Before a design is published, its author and a design owner try a draft on real stories, documents, diagrams and illustrations, light and dark, as page pictures and PDF, from a sample set the section keeps; approvers of a proposal see the same before deciding; the dry run names the version the change needs; over MCP the design tool's preview verb gives the same, and a personal API key opens the pictures (API contract 1.90.0, MCP contract 4.69.0; commits a2c7a9468, 179be04cc and the V4 commit on ecafd4e6c).

**Planned vs delivered:** V2: the 2027 update's 422 render-failed was not reproduced as such; documents had no server PDF at all, so part 2 added one for drafts (getDesignDraftPdf), proven by unit tests with a stand-in render service; no database suite draws a real PDF.; V4 was the owner's call: answered yes on 2026-12-18 (rights checked on every request, nothing kept past the five-minute picture cache); the switch is on.; The backup leaves the sample set out; after a restore a design owner chooses the samples again.

**Known gaps:** The design area's own browser test (scripts/tests/design-area-browser.mjs) has 25 failing checks of 78, older than this item; a follow-up item, opened by the lead, fixes them.

**Where the code lives:**

- `server/managed/design-preview.mjs`
- `server/managed/design-samples.mjs`
- `server/managed/story-exports.mjs`
- `server/managed/routes/story-exports.mjs`
- `server/managed/design-picture-keys.mjs`
- `server/managed/mcp/design-area-tools.mjs`
- `src/reviews/`
- `src/managed/profile/design-draft-page.tsx`

### DG-569 — Design pictures resolve through their own theme

Completed 2026-12-17. Roadmap item: [DG-569](/Roadmap/completed/DG-569-design-pictures-resolve-through/item.md).

**Shipped:** A design's picture resolves through the theme of the design that names it, then the default theme, then the release: on screen, in the PDF, in the hosted published view, in the Web reader's hero and in an assistant's document check (0efa882f31)

**Planned vs delivered:** Frozen design pictures from before themes held artwork are served too, by their hash and only when the bytes match it

**Known gaps:** The exported HTML file holds no design pictures and draws a tile's icon, which is its contract; a figure already drawn follows a later change of the default theme's picture only after a reload

**Where the code lives:**

- `server/managed/design-resolution.mjs`
- `src/catalog/design-overrides.ts`

### DG-581 — A document design decorates the closing band

Completed 2026-12-18. Roadmap item: [DG-581](/Roadmap/completed/DG-581-closing-band-artwork/item.md).

**Shipped:** A document design can place artwork and a logo in a document's closing band (zone rule on: closing): drawn in the last band when nothing printed follows it, on whatever page it lands, in the page view and the PDF; the design editor shows a Closing band page; MCP API 1.95.0 / MCP 4.74.0 accepts, returns and previews the rule. Evidence: commit on 744b9f0e9, walk documentClosingBandWalk 43/43, document-closing-band.test.mjs 9/9 (fail-without-change 9/9), DB hosted-design-review 24/24 and managed-mcp-design-area 17/17.

**Planned vs delivered:** The rule is named on: closing (option 1); the closing band is the body's last outermost band when nothing printed follows it; a closing logo resolves its theme role as an every zone does; story designs refuse the rule naming the zone. B4 needed no version rule change (a same-name move is a patch already), so its DB test has no revert proof.; Contract numbers were renumbered at landing to API 1.95.0 / MCP 4.74.0 because DG-542 slice A landed first with 1.94.0 / 4.73.0.

**Known gaps:** A dragged (rect) closing zone keeps its centre as a share of the page, and band art is not clipped to the band, so where the real closing band sits elsewhere than the editor's sample band the picture can fall outside the band, over text above it. Anchored zones (the default) stay in the band. Follow-up item to be allocated: place a dragged closing zone by its share of the band.

**Where the code lives:**

- `src/managed/document-export/designs/`
- `server/managed/document-design.mjs`

### DG-599 — The visual lens follows a content theme's diagram roles

Completed 2026-12-19. Roadmap item: [DG-599](/Roadmap/completed/DG-599-visual-lens-follows-theme/item.md).

**Shipped:** A diagram's visual lens drawn with a theme-following profile inside a story or document now paints its ground, lanes, boxes, box text and muted captions from the content theme's diagram roles (ground, zone, other, typography, muted), as the marketecture drawing does; on the default theme, a fixed profile or a dark canvas every colour stays as before. Evidence: scripts/tests/visual-follow-theme.test.mjs 6/6 (three rendered tests fail without the wiring), hosted walk step themedDiagramWalk green in light and dark (2026-12-19).

**Planned vs delivered:** The browser proof is the hosted walk step themedDiagramWalk, whose theme now writes the five diagram roles, not the DG-324 harness or visualRoundTripWalk: the latter drives the document visual editor, not a diagram's visual lens. The milestone was reworded to say so.

**Known gaps:** Edges, box borders and process pills take no theme role, as in the marketecture paint. A SaaS box keeps its hatch and no fill. A frameless canvas keeps a transparent ground.

**Where the code lives:**

- `src/visual/`
- `src/panes/`

### DG-600 — Theme typeface reaches story slides

Completed 2026-12-19. Roadmap item: [DG-600](/Roadmap/completed/DG-600-theme-typeface-reaches-story/item.md).

**Shipped:** A theme's own uploaded typeface now draws on story slides even when the story design names a family without font files (the starter's Inter): per role, the design's family yields to the nearest theme layer's family when only that one has files; a design naming a family with files keeps it; themes without typefaces resolve byte-identically. Evidence: theme-resolution unit tests (2 fail without the fix), 50 reached unit files 590/590, walk themedDiagramWalk --render 64/64 (reader draws the private face, loaded; story server PDF embeds AtlasWalkFace).

**Planned vs delivered:** Precedence chosen by the lead on 2026-12-19 (option B, design yields to the theme's files) instead of starters naming no family, which would have left existing copies on Inter and needed a schema change; cost: a design naming Inter on purpose over a theme with a face loses Inter for that role.; The live reader re-resolves the theme on each read, so published stories follow at once; stored PDFs and pictures change only when made again (lead decision 2026-12-19). Release-note text for the next release is in the item log.

**Known gaps:** Stories have no offline HTML file; the published-view proof is the reader and the story server PDF.

**Where the code lives:**

- `src/spec/theme-resolution.mjs`

### DG-603 — Design system: routes, read model and overview page

Completed 2026-12-19. Roadmap item: [DG-603](/Roadmap/completed/DG-603-design-system-overview/item.md).

**Shipped:** Design shows each design system as one system: Design home has one card per system (brand board, owner avatars, usage, last publisher) with reviews and owners panels; each system has an overview page with local navigation, Colours and Health blocks under #m/design/<system>[/<page>], old theme, story-design and document-design addresses redirect; one read endpoint GET /api/v1/design-systems[/{id}] returns home, members, colours for both modes, contrast pairs, health items and usage; the MCP design read verb gains part=overview (MCP 5.26.0, API 1.122.0). Landed as main 91ea13e5be; lead units 312/0, tsc, ESLint, Prettier, audit-ui, words, okf clean; DB hosted-design-systems 7/7; walk designReviewWalk and designAreaWalk green; hosted screenshots against RS-50 after-home and after-overview prototypes.

**Planned vs delivered:** Overview Type block, brand hero in the system's colours and navigation icons moved to DG-604; Logos block to DG-605; Slides, Documents and Diagrams blocks to DG-606 (lead decision 2026-12-19, overview blocks follow their page items).; Five fix rounds; round 5 after the hosted prototype check limited overview swatches to #rrggbb values in both modes and gave built-in systems' list pages their page bar, each with fail-without-fix proof.

**Known gaps:** Base theme ships ink-strong, surface-dark and accent-2 values that fail 28 of 52 Health pairs: DG-618.; Mocked design-area and theme-editor browser scripts fail at base (25 and 10 checks) and lack a home cards line-up check: DG-619.; Hosted screenshots covered the built-in Base system only; no filled-in organization system was shot.

**Where the code lives:**

- `src/design/`
- `server/managed/design-systems.mjs`

### DG-606 — Design system: Slides, Documents and Diagrams pages

Completed 2026-12-20. Roadmap item: [DG-606](/Roadmap/completed/DG-606-design-system-slides-documents-diagrams/item.md).

**Shipped:** Each design system has Slides, Documents and Diagrams pages in place of the former story-design and document-design list pages; the design overview shows Slides, Documents and Diagrams blocks with thumbnails, counts and links to their pages; the Artwork page draws each piece as the DG-325 tiles did, on grounds from the viewed system's own theme; MCP design read answers parts slides, documents and diagrams (tool contract 5.33.0, API contract 1.127.0). Landed on main as 82819f357; lead units, tsc, ESLint, Prettier, audit-ui, words, planning and mcp:reference --check green; designAreaWalk green (606 walk at 571474db7, reviewer 0c9004 PASS).

**Planned vs delivered:** The former list pages' actions moved: New story design, New draft and Set as default (administrators) to each page's More menu, the Default badge beside the design; a former list address without an id opens the default system's page, member addresses still open the editors.; The Slides page's design switcher, not in the prototype, stays and shows only when a system holds more than one story design (owner decision 2026-12-20).; The Artwork page (DG-605) now draws pieces through ArtworkPicture with panel share, anchor pin and mirror tag, and its grounds follow the viewed system's theme instead of a centred plate on corporate grounds (lead decisions 2026-12-20).; The Slides page's underlined list link after Used on (after-slides.jpg) was removed, since the UI controls rules allow no text links and it was unwired.

**Known gaps:** Layout and document usage read null; listing the slides that use a layout and the former cards' version and theme moved to DG-623 (owner decision 2026-12-20).; The new pages show no restricted notice; layout cards have no copy icon; Diagrams Edit opens the theme (lead decisions 2026-12-19).; A system theme's own artwork pieces carry only an anchor, so they draw without panel share or mirror; carrying both is a candidate additive schema follow-up, no number allocated.; The hosted design-systems DB suite did not run on the landed tree before retirement; the nightly proof covers it.

**Where the code lives:**

- `src/design/system-slides-page.tsx`
- `src/design/system-documents-page.tsx`
- `src/design/system-diagrams-page.tsx`
- `src/design/system-overview-slides.tsx`
- `src/design/system-overview-documents-diagrams.tsx`
- `server/managed/design-system-slides.mjs`
- `server/managed/design-system-documents-diagrams.mjs`

### DG-607 — Design system: usage, health and DESIGN.md export

Completed 2026-12-31. Roadmap item: [DG-607](/Roadmap/completed/DG-607-design-system-usage-design-md/item.md).

**Shipped:** A design system's Usage and export page shows usage by kind and health items with their fixes, and exports DESIGN.md by Download and Copy; GET /api/v1/design-systems/{system}/export?format=design-md; MCP design read part=usage and part=design-md (API contract 1.134.0, tool contract 5.41.0; commit 8a79e683c)

**Planned vs delivered:** The round trip is tested with Atlas's own DESIGN.md parser, written in this item before the importer; the DG-609 import reuses it; The export row held DESIGN.md only; CSS variables, token JSON and brand pack went to follow-up DG-628, since built (lead decision 2026-12-20)

**Known gaps:** No All N assets link, no pinned share in the version legend, no MCP card draft line (prototype items)

**Where the code lives:**

- `src/design/`
- `server/managed/`

### DG-608 — Design system editor with live preview

Completed 2026-12-31. Roadmap item: [DG-608](/Roadmap/completed/DG-608-design-system-editor/item.md).

**Shipped:** A design system's Edit opens one editor on its package's theme draft with Colours, Type, Artwork and Layouts tabs, a contrast-aware colour picker, marks on changed values and Only changed, a live preview of real content in light, dark and side by side, and the impact line before proposing; one New design system dialog; GET /api/v1/design-drafts/{id}/impact; MCP design draft with colours by role name, MCP impact with documentId (API contract 1.135.0, tool contract 5.42.0; commits b8c656cc2, 60a816e2a)

**Planned vs delivered:** The Layouts tab opens the Design area's story designs, not the system's own story design draft; the header does not show the save time; A theme on its own starts from New theme on the Themes list, not from the New design system dialog; Changed marks on a copy came with DG-629

**Known gaps:** A colours conflict covers only a draft whose head its design publishes now; a theme outside a package gets no expectedRevision conflict; Search replaces the tabs, so an open artwork dialog or a font list's scroll is lost while searching; Colours Edit, before the system's read arrives, opens the old theme page

**Where the code lives:**

- `src/design/`
- `server/managed/`

### DG-609 — Start a design system from DESIGN.md, PowerPoint or PDF

Completed 2026-12-31. Roadmap item: [DG-609](/Roadmap/completed/DG-609-design-system-import/item.md).

**Shipped:** New design system offers Import a file: a DESIGN.md maps straight to roles and round-trips with the export; a PowerPoint gives colours, fonts, text sizes, logos and artwork from its master; a PDF brand guide, read through the convert service, gives colours, typefaces and logos; every PowerPoint or PDF value carries a Check this mark, and the system cannot be proposed or published until a person confirms them; POST /api/v1/design-systems/imports and /design-drafts/{id}/checks/confirm; MCP design import and open checks on the read (API contract 1.137.0, tool contract 5.43.0; last import fix 26a787f3c)

**Planned vs delivered:** Slide layouts from the PowerPoint moved to DG-652 (supervisor 2026-12-31); this item lists their names only; Marks live as a list in the package text, not a table; an ordinary save may neither add nor drop them (lead decision 2026-12-20); Confirming a mark is a person's act; MCP and personal API keys cannot confirm (owner decision 2026-12-05)

**Known gaps:** An import file is at most 5 MiB (DG-651); Marks on scale steps, layouts and the brand name show only on the package page; No real customer PowerPoint or PDF brand guide was tried (DG-456); no walk covers a PDF import; a refused row Confirm reading again has no test

**Where the code lives:**

- `server/managed/design-import.mjs`
- `server/managed/design-import-pptx.mjs`
- `server/managed/design-import-pdf.mjs`
- `src/design/`

### DG-611 — Design system as an asset kind in folders; the nearest design system

Completed 2026-12-31. Roadmap item: [DG-611](/Roadmap/completed/DG-611-design-system-in-folders/item.md).

**Shipped:** A design system is an asset kind that lives in any folder, and a folder can name a design system for everything below it. An asset uses its own choice, else the nearest folder's design system, else the workspace default. Folder design systems can be based on an official one and follow its updates, and their owners publish versions without review. Moving, copying and trashing them shows counts and offers Undo. A single document read, over HTTP on request and always over MCP, tells which design applies and which step supplied it.

**Planned vs delivered:** 'Use it for this folder' starts unticked, while the RS-50 concept has it ticked: ticking it changes what other people in the folder see (supervisor decision 2026-12-31).

**Known gaps:** The owner still confirms that folder editors may create folder design systems (DG-456). A design read handed a finished transaction answers null without a log line.

**Where the code lives:**

- `server/managed/folder-design-system-services.mjs`
- `server/managed/design-resolution.mjs`
- `src/spec/theme-resolution.mjs`
- `scripts/integration/hosted-folder-design-systems.test.mjs`

### DG-612 — Add stop reuses this story's scenes and shared sections

Completed 2026-12-19. Roadmap item: [DG-612](/Roadmap/completed/DG-612-add-stop-reuses-this/item.md).

**Shipped:** Add stop on a story's route opens on Existing stop: this story's scenes and sections not yet on that route, with pictures, search and the routes each is on, inserted at the + point in one undo step; the story page's Add stop offers shared sections and Make shared section is on its frame and Scenes-tab card menus; naming a story fills its template's {{title}} in the slides in the same undo step and a {{...}} token is never shown as a name (main 53daf2481; walk storyRouteMapEditWalk 30/30; story units 112/112)

**Planned vs delivered:** Owner decision A's Existing scene ships as Existing stop under the stop-noun rule of 2026-11-09; behaviour unchanged; The story page's shared-section wiring is proven by the walk; the library list and preview by their existing unit tests

**Known gaps:** Scenes and whole routes from other stories, live (owner decisions C and D), are DG-613, waiting for DG-293 and DG-294

**Where the code lives:**

- `src/story-studio/`
- `src/managed/story-page-edit.tsx`
- `src/story-player/explore/`
- `server/managed/story-slide-name.mjs`

### DG-613 — Live scenes and routes from other stories

Completed 2026-12-19. Roadmap item: [DG-613](/Roadmap/completed/DG-613-live-scenes-and-routes/item.md).

**Shipped:** Add stop's Other story inserts any scene, or a whole route, of another published story the person may read as one live instance (link `ws/<story>#<id>`, exit done, no inputs): a route plays its stops in order, the card names the source and opens it, the source's republish reaches the next session with one informational inbox entry per consuming story, and a removed source scene or route resolves as missing with the shared section's recovery (Replace, Remove, Keep as unavailable); an unreadable source shows the placeholder that leaks nothing. MCP: find verb parts gives each linkable scene, slide and route its link, and story verb write inserts it with the studio's insertSectionInstance; tool contract 5.25.0. Evidence: S1 16b5bd98ec, S2 0cc3dcd5c5, S3 f0d0d2f139, S4 5e8d3c9791; unit story-sections-compile, story-resolution, story-studio-ui, story-studio-sections, managed-mcp-documents, managed-story-write-parity; DB suites managed-story-manifest and managed-story-consumers; walk step reusableSectionsWalk (35/35).

**Planned vs delivered:** The Add stop kind is labelled Other story, not From another story: the controls rule allows two words on a button and the longer label wrapped in the kind grid (S2).; Removing a linked scene or route is not refused at approval as a shared section's breaking interface change is; the consumer is notified and recovers, because a scene or route was never offered for reuse (S3 lead decision).; Only published stories are listed in Other story, as in the shared-section picker (S2 lead decision).; Milestone 4 needed no new MCP tool or argument: story verb write already ran insertSectionInstance; find verb parts gained the link (S4).

**Known gaps:** Follow-up: the insertSectionInstance preview still says Inserts the shared section for a scene or a route, because the operation is not told what the link names; the studio shows its own preview. Not shipped.; Used by lists a scene or route instance under its id but the studio asks Used by only for owned sections; a Used by view for a scene or route is not part of this item.; MCP and server-only slices (S3, S4) have no browser step (owner decision 2026-12-18); DB and unit tests are the evidence.

**Where the code lives:**

- `src/spec/`
- `src/story-studio/`
- `src/managed/`
- `server/managed/`

### DG-616 — Phone hit areas of at least 44 px in the shared top bar, story reader and document chrome

Completed 2026-12-20. Roadmap item: [DG-616](/Roadmap/completed/DG-616-phone-hit-areas-of/item.md).

**Shipped:** On a touch phone (pointer: coarse) every control of the shared top bar (Menu, View only, More), the story opening (view tabs, Play), the story reader (Back, Presenter view, More, Flow, pad Back/Up/Down/Next) and a document heading's Copy link to section has a hit area of at least 44 x 44 px, in Light and Dark; below 720 px the current stop's dot gets a 44 px ring; the Menu button sits wholly on screen (no x = -4). One unlayered stylesheet, src/shell/touch-targets.css, carries the sizes. Proven by walk check G10 in whiteboardAccessWalk (406/406, 177 G10 checks at 390 x 844, both themes) and unit tests touch-targets and phone-shell-bar; landed on main 748a02516.

**Planned vs delivered:** The browser check is G10 inside the existing whiteboardAccessWalk step, not a new walk step; it measures every listed control in every state it shows in, in both themes.; Stop dots keep their drawn size; below 720 px, where only the current stop's dot shows, a transparent ring (inset -12 px) gives it the 44 px hit area. The pad's buttons sit in a flex stack with a 2 px gap so their 44 px areas do not overlap.

**Known gaps:** G10 skips its hit test for a control already measuring 44 px or more, so a ring overlapping a neighbouring control would not be caught by the walk; today's layout keeps them apart (ring only below 720 px, one dot shown).

**Where the code lives:**

- `src/shell/touch-targets.css`
- `src/shell/doc-tabs.tsx`
- `src/story-player/chrome/story-pad.tsx`
- `scripts/tests/helpers/whiteboard-access-walk.mjs`

### DG-618 — Base theme roles pass Health

Completed 2026-12-20. Roadmap item: [DG-618](/Roadmap/completed/DG-618-base-theme-roles-pass-health/item.md).

**Shipped:** The built-in Base design system's Health block reports no failing contrast pair in light or dark (0 of 68; was 28 failing). Its dark surface, strong ink and second accent are the sidebar, the foreground and the info text (owner decision 2026-12-19, option A), and its text accent, contrast and diagram other and muted follow Corporate's mapping (owner decision "Base colours: Match Corporate"): the primary's text rung, the info colour, the chart blue and the chart grey. Landed as main cc643d047; lead units on cc643d047: managed-design-systems 14/0, theme-resolution 38/0, theme-css 7/0, revert proof 13/1; walk steps themeEditorWalk and themedDiagramWalk green (2 steps, 88 checks).

**Planned vs delivered:** Option A alone left 10 of 68 pairs failing (the lime primary as text on white, the grey contrast, diagram other equal to its ground, and diagram muted on the newly dark ground, a regression option A added), so the item also took Corporate's mapping for those roles under the owner's decision "Base colours: Match Corporate" (lead call 2026-12-20); diagram other on ground was not structural, it only followed the same role as the ground. The fix re-points role aliases at existing tokens in pack/neutral/theme/extension-defaults.json instead of adding colour values. The lime primary stays a fill: the vendor-cloud and customer-managed zones are pinned to their former colours. Four diagram roles (other, muted, zone-vendor-cloud, zone-customer-managed) enter follows with their former source, so a theme built on Base that writes the source keeps its colours; the theme-root snapshot changed only in accent-2 and diagram.infra (option A's info text). Content drawn with Base looks different: dark surfaces turn dark navy instead of pale blue, accent text turns dark lime, contrast turns info blue and diagram other turns chart blue. A theme that writes only the --primary token, not brand.accent, now takes Base's --primary-text as its accent text.

**Known gaps:** In light, Base's ink-strong and surface-dark share one value (oklch(0.3 0.021 257)). Health has no ink-strong-on-surface-dark pair (src/spec/colour-contrast.mjs pairs surface-dark only with ink-inverse and highlight), so strong ink on a dark surface is not measured; no pair was added.; Twelve of Base's 68 Health pairs stay unmeasured, as on main before this item: accent-strong, link and link-visited on brand and slide surfaces, and diagram hero on ground, whose defaults are var() aliases Health cannot read. Unmeasured is not failing; Health's contrast item is ok.; Base's Health block was not looked at on a hosted server; the unit test runs the server's own contrastRows and healthItems over the shipped roles, and the walk steps themeEditorWalk and themedDiagramWalk (green on cc643d047) render Corporate and the walk's own themes, not Base.

**Where the code lives:**

- `pack/neutral/theme/extension-defaults.json`

### DG-619 — Refresh the mocked design browser scripts

Completed 2026-12-31. Roadmap item: [DG-619](/Roadmap/completed/DG-619-refresh-mocked-design-browser-scripts/item.md).

**Shipped:** The mocked browser scripts of the Design area and the theme editor follow the current Design system pages and pass; they check that the Design home cards share one grid, and time the first view of the page built as the product is built against one second. On a phone the design editor offers no control that changes the draft.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- Not recorded.

### DG-622 — Demo scenes can open in a new tab

Completed 2026-12-20. Roadmap item: [DG-622](/Roadmap/completed/DG-622-demo-scenes-open-in-new-tab/item.md).

**Shipped:** A demo scene takes open: frame | tab (default frame; any other value is the warning L-415 and falls back to the frame). A tab demo shows its card with Open in a new tab (no Start demo, no frame, nothing for Present to follow); readiness drops the refused-framing problem for it and keeps the address problem; the studio's Switch to a new tab sets it as one undoable story operation, waits for the save, then checks again; MCP story authoring sets it through setSceneEntry (tool contract 5.27.0, API contract unchanged). Landed 98f8ce1f9: units, DB suites managed-story-readiness, managed-story-create and managed-mcp, the studio harness, walk step storyReadinessWalk 34/34 and five fail-without-fix proofs.

**Planned vs delivered:** No new control in the studio's Scene tab (lead decision 2026-12-19, controls rule): the readiness fix, YAML and MCP set open. No JSON schema describes story scenes, so docs/story-envelope.md carries the setting and L-415, and the API contract's lint enum lists L-415 without a version bump, as L-414 did.

**Known gaps:** The walk injects the refused row into one readiness report, because the hosted server cannot reach a site that refuses framing; its check that the switch is offered no more passes without the server change. The server half (a tab demo drops the refused problem and keeps the address problem) is proven by the story-readiness unit test only.

**Where the code lives:**

- `server/managed/story-envelope.mjs`
- `server/managed/story-readiness.mjs`
- `src/spec/story-ops/scene-ops.ts`
- `src/story-player/adapters/demo.tsx`
- `src/story-studio/readiness-panel.tsx`

### DG-623 — Measure layout and document usage on design system pages

Completed 2026-12-20. Roadmap item: [DG-623](/Roadmap/completed/DG-623-design-system-layout-document-usage/item.md).

**Shipped:** The design system Slides and Documents pages count real usage instead of null: each slide layout shows Used on with the number of readable slides drawn with it and a List uses control naming up to five readable stories, most slides first; each document design shows its readable documents the same way; each story design carries a muted Version · theme caption; the design tool's read parts slides and documents return the same counts and each story design's theme (tool contract 5.34.0, API contract 1.128.0). Landed as 9e1000b43; unit files, DB suite hosted-design-systems 9 of 9 and walk step designAreaWalk green on 84e11d605, with fail-without-fix proofs (log).

**Planned vs delivered:** A slide counts under the layout set on it, else its story kind's default layout, else title-content; a story or document without a design of its own counts under the tenant default design (lead criteria C1). A read that stops at its bound, or a story over 1,000 slides, makes every layout's usage null rather than undercount it (C4).; The walk check reloads the design system page after creating its story and document, because a move to another view of the open page reads nothing (test-only fix in the slot 8c proof).

**Known gaps:** Usage is keyed by design name, not version: a story pinned to an older version of a design counts under the version the page shows.; A layout= value longer than 128 characters counts as no layout and goes to the default layout, while the compiler reports L-002; left as is because it is rare.; No unit test covers the contentSubjects wiring line in read-services; only the hosted-design-systems DB suite does (lead note at landing).

**Where the code lives:**

- `server/managed/design-systems.mjs`
- `server/managed/design-system-slides.mjs`
- `server/managed/design-system-documents-diagrams.mjs`
- `src/design/uses-list.tsx`
- `src/design/system-slides-page.tsx`
- `src/design/system-documents-page.tsx`

### DG-626 — Insert previews name a linked scene or route of another story

Completed 2026-12-20. Roadmap item: [DG-626](/Roadmap/completed/DG-626-insert-previews-name-a/item.md).

**Shipped:** An insertSectionInstance preview names what a live link really is: a shared section, a scene of another story, or a route of another story; the studio passes the kind it chose, and MCP story write fills source.kind from a readable link when the caller leaves it out (MCP contract 5.29.0, main 55ad8c09e). This closes the preview gap recorded at DG-613's retirement.

**Planned vs delivered:** Built under the number DG-625 and renumbered DG-626 at landing, because DG-625 was taken by the Design overview item; the MCP number was a placeholder until landing order set 5.29.0. A figure step naming an unreadable illustration now gets the misfit instead of not-found, a review fix made in the same item.

**Known gaps:** No browser step: the studio change is covered by the story-studio-chooser unit test and MCP by managed-story-tools (owner decision 2026-12-18 on server-only and unit-provable slices); the full proof runs in the nightly supervisor run.; When the target of a link cannot be read by the caller, the preview keeps the shared-section wording.

**Where the code lives:**

- `src/spec/story-ops/`
- `src/story-studio/`
- `server/managed/mcp/`

### DG-629 — Design system copy source

Completed 2026-12-31. Roadmap item: [DG-629](/Roadmap/completed/DG-629-design-system-copy-source/item.md).

**Shipped:** A design system or theme copied as a new design records the publication it came from, and its draft and reads answer it as copiedFromPublicationId over HTTP and MCP; the editor marks changed colours on a copy against that source (API contract 1.141.0, tool contract 5.47.0, migration 169; commit c72aece40)

**Planned vs delivered:** A copy of a copy keeps the first source

**Known gaps:** A source the person can no longer read marks nothing

**Where the code lives:**

- `server/managed/repositories/design-records.mjs`
- `src/design/`

### DG-652 — Slide layouts from an imported PowerPoint master

Completed 2027-01-01. Roadmap item: [DG-652](/Roadmap/completed/DG-652-design-import-slide-layouts/item.md).

**Shipped:** Starting a design system from a PowerPoint fills the story design of the new system with the slide layouts of the file's master: up to twelve Atlas layouts, each with a Check this mark, with the deck's slide colours, footers and logo. The import report counts the filled layouts and names what was not taken. The MCP design import gives the same result.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** Masters that are not 16:9 keep the starter layouts; pictures inside layouts are left out and reported. Checked with files built by the tests, not with a real company master.

**Where the code lives:**

- `server/managed/design-import-slide-layouts.mjs` — picks one PowerPoint layout for each Atlas layout and writes them into the story design
- `scripts/tests/design-import-slide-layouts.test.mjs`, `scripts/integration/hosted-folder-design-systems.test.mjs` — unit and database cases
- `scripts/tests/managed-e2e-browser.mjs` — browser step `designImportWalk`

### DG-693 — Large and faulty stories save quickly

Completed 2027-01-02. Roadmap item: [DG-693](/Roadmap/completed/DG-693-large-and-faulty-stories/item.md).

**Shipped:** Large or faulty stories save in time proportional to their length. Very deep nesting is reported with its line, at most 1,000 findings are listed with a line that counts the rest, and slides that embed each other in a circle are found in one reading.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** A stored story with circular embeds can still be published as it is, and the MCP check of a text does not report the circle.

**Where the code lives:**

- `server/managed/story-compile.mjs`, `server/managed/story-source.mjs`, `server/managed/story-html.mjs`, `server/managed/story-links.mjs`, `server/managed/story-linktext.mjs` — compiler, nesting limit, cleaner and link readers
- `server/managed/source-selection.mjs` — the listed findings a save stores
- `src/spec/document-formulas.mjs`, `src/spec/markdown-search-fields.ts` — formula and search-text readers
- `scripts/tests/story-compile-slow.test.mjs`, `scripts/tests/story-compile-limits.test.mjs`, `scripts/tests/story-slow-scans.test.mjs`, `scripts/tests/story-slow-patterns.test.mjs`, `scripts/tests/story-tags-slow.test.mjs` — unit cases

### DG-86 — Canvas entry, lens control and navigation

Completed 2026-10-10. Roadmap item: [DG-86](/Roadmap/completed/DG-86-ui-canvas-entry-lens-navigation/item.md).

**Shipped:** Opening a diagram plays the canvas entry, the lens control and the navigation map follow the drafting concept (2a2ea722, f8de0fb9, merge 4c927ba9); pnpm check green 2026-10-10 on hosted-parity (3029 pass, 0 fail)

**Planned vs delivered:** Reversed on 2026-10-07: the lens control became icon-only and the visible L key badge was removed (b50bda3e, 52a71f96); the key stays announced through aria-keyshortcuts

**Known gaps:** None.

**Where the code lives:**

- `src/panes/canvas-entry.ts`
- `src/shell/top-bar.tsx`

### DG-87 — Present mode as cinema

Completed 2026-12-07. Roadmap item: [DG-87](/Roadmap/completed/DG-87-ui-present-mode-cinema/item.md).

**Shipped:** Nothing ships from this item: built in bd2dd5fe and reverted by the owner on 2026-10-07 (347e05ac); only the data-presenting hook remains.

**Planned vs delivered:** Not delivered: built, then reverted by the owner on 2026-10-07.

**Known gaps:** None.

**Where the code lives:**

- Not recorded.

### DG-92 — Sequence diagram kind

Completed 2026-10-04. Roadmap item: [DG-92](/Roadmap/completed/DG-92-sequence-kind/item.md).

**Shipped:** Sequence diagram kind under diagram "2" + kind: sequence: participants, messages (sync/async/return/self/create/destroy, sugar ->, ->>, -->), nested fragments (alt with else, par with and), notes; deterministic in-house sequence layout family with activation bars, fragment padding, sheets and a geometry check; renderers with UML heads and protocol chips; drawn in canvas, live view and the offline viewer (sequence notes published); stories over messages; Full/Compact lenses, message-kind legend, per-sheet export; participant reorder under layout: manual writing only the order; Create option and four starters (blank, request-response, HTTPS handshake with TLS 1.3 PSK alt, OAuth code with PKCE); catalog protocols as kind: protocol with usableIn. Merges 3cb05e6, 33f92e0, d49f9d4, e889131, d6589ea, eeb0b23; evidence docs/findings/2026-10-04-dg92-acceptance.md (pnpm check 1515/1515; browser suites 38+29+13+4+13+23 all passing).

**Planned vs delivered:** Owner decision: par operands use and (Mermaid convention), alt keeps else; published sequence files include their notes while architecture still omits notes.; Authored message positions are 1-based; notes gained after for vertical placement and participants an icon override; ws/ participant refs are dropped on publish because they supply nothing to the picture yet.; Stories draw the Full lens while a step is selected; exports with more than one sheet offer one PNG/SVG file per sheet (there is no PDF export); the Auto/Manual control shows only for kinds with their own layout family.

**Known gaps:** Not verified: Firefox/WebKit, screen reader, touch or phone-width dragging, Alt+arrow reorder on Windows/Linux, #dev/spec-check page in a browser, drill-down or component preview of a sequence file; any text edit re-lays out the whole sequence.; catalog usableIn is stored but not filtered (DG-93); the internal platform still reports diagram "2" files as unsupported by design.

**Where the code lives:**

- `src/spec/dialect/`
- `src/spec/compile/compile-sequence.ts`
- `src/layout/families/sequence.ts`
- `src/nodes/sequence/`
- `src/edges/message-edge.tsx`
- `src/state/sequence-graph.ts`
- `src/story/sequence-story.ts`
- `workspace/starters/sequence/`

### DG-93 — Marketecture kind and lane-grid layout family

Completed 2026-10-05. Roadmap item: [DG-93](/Roadmap/completed/DG-93-marketecture-kind/item.md).

**Shipped:** Marketecture kind under diagram "2" + kind: marketecture: nestable regions (panel, band, column, row, grid, stack, hub; direction, gap, padding, align, justify, weight, columns, chevron connector), tiles chip/tile/card/bullet with members and badges, captions, badges and arrows (straight/elbow, a -> b sugar), ids derived when omitted; in-house lane-grid layout family (bottom-up intrinsic sizes, top-down distribution, integer deterministic rects, geometry check, 16:9 sheet with a 1.5x upscale cap); renderers in canvas, live view and offline viewer; Slide/Canvas lenses, 16:9 export, theme: org selects the organization visual profile; reorder tiles and resize region weights under layout: manual (order and weights only, no free xy); nine starters (blank, stack, pillars, hub, capability map, journey and three showcases: AI foundation, platform overview, Answers/MCP ecosystem); the architecture visual lens laid out by lane-grid with lane-layout.ts removed and exact parity; Promote lens to marketecture diagram; drill-in references across kinds (navigation only, read-only &into= route, 16-hop bounded chain, none in published files) and replacement review for tiles, regions and participants; catalog usableIn facet with org-capabilities and connectivity parts, Capabilities and Connectivity roots, Use in row and tile snippets, MCP catalog_search(usableIn) and kind-filtered ref completions. Merges 447084e, 03a2aa3, 5f2b52b, 4cb41ef, d1e4ad9, 0ccb85e, 022c857, 6e22b48; evidence docs/findings/2026-10-05-dg93-acceptance.md (pnpm check 1799/1799; browser suites 63+12+23+8+23+13+38 passing, visual-lens parity 37/37 DOM digests).

**Planned vs delivered:** Owner decision: the three reference pictures are not in the repository, so the showcase starters are good-looking original examples built from the RS-08 §1 descriptions rather than copies.; Owner decision: navigation-only links may point both ways; drill-ins take no part in cycle detection or depth limits, inline expansion keeps both (refines RS-08 §5).; No marketecture legend: tiles draw no categories and the organization profile forbids per-node colour.; In a region with spare room and no weights, the first resize hands that spare room to the resized pair (documented in docs/dialect-v2.md §8.9).; The visual lens keeps today's router on lane-grid rectangles (exact parity); the engine's own arrows serve authored marketecture only.

**Known gaps:** Not verified: Firefox/WebKit, screen reader, touch or phone-width dragging and resizing, story playback or presenting with a drill-in open, drilling inside a published viewer, a 17-hop bounce in a browser (unit-tested), the #dev/spec-check page and Monaco completions for the kind in a browser.; A nested marketecture opens in the Slide lens, so a small file is drawn small; small kind starters sit at the 1.5x cap with generous empty sheet.; Pre-existing browser failures unchanged by DG-93 (lens-navigation, lens-motion, lens-recovery, layout-composition, publish-viewer) and older tests/*.mjs scripts that still resolve Playwright through a stale path are follow-ups.

**Where the code lives:**

- `src/layout/families/`
- `src/spec/dialect/`
- `src/spec/compile/compile-marketecture.ts`
- `src/nodes/marketecture/`
- `src/edges/mk-arrow-edge.tsx`
- `src/state/marketecture-graph.ts`
- `src/visual/lens-lane-grid.ts`
- `src/visual/promote-lens.ts`
- `src/interaction/drill-refs.ts`
- `workspace/starters/marketecture/`
- `catalog/parts/<org>-capabilities.yaml`
- `catalog/parts/connectivity.yaml`

### DG-94 — Process diagram kind with swimlanes

Completed 2026-10-05. Roadmap item: [DG-94](/Roadmap/completed/DG-94-process-kind/item.md).

**Shipped:** Process kind under diagram "2" + kind: process: lanes (persona catalog refs supply title and icon), optional phases, ten step types (start, end, task, decision, gateway exclusive/parallel, document, data, event, annotation with at, subprocess), next edges with a -> b: label sugar or map form (label, condition, default, step), direction default TB, strict lanes, positioned diagnostics; in-house swimlane-layered layout family (ELK layered ranking with model order and phase partitions, lane and phase banding with measured headers, an own orthogonal router with branch side rules, labels at the branch origin, default marks, 24 px final segments, deterministic work budget; checkProcessGeometry); renderers for every step shape, lane and phase bands, next and association edges; drawn on canvas, live view, drill-down, preview and the published viewer; lane legend; stories over next edges; export at the layout size; Create offers Process with Blank, With swimlanes, Approval and the Sales hand-off showcase; four personas (developer, data steward, executive, support engineer); drag within a lane under layout: manual writing only the step's cross-axis position; subprocess drill-in (navigation only, any kind) and inline expansion of process subprocesses (prefixed ids, host lane and phase, cycle and depth limits). Merges 3688a78, 5ad1a6d, 8211303, 91eedbc, aa832a4, 196c22e, 613af78, c436da1, 0646e9e; evidence docs/findings/2026-10-05-dg94-acceptance.md (pnpm check 2356/2356; process-activation 50/50, process-render 13/13, process-drag 24/24, process-subprocess 13/13; sales hand-off zero geometry errors and zero edge-node crossings in TB and LR).

**Planned vs delivered:** Owner decision: the owner's sales hand-off picture is not in the repository, so the acceptance starter is an original sales hand-off flowchart built from the item's description.; Drag within a lane ships as dragging across the flow only: a step keeps its row and slides sideways within its lane and phase (position written relative to the cell); free placement inside the cell produced against-flow edges and overlaps in most measured drops.; Layout pass 3 is an in-house orthogonal router instead of ELK INTERACTIVE re-routing (interactive mode moved fixed nodes; the fixed algorithm routed through shapes); the DG-95 ERD family reuses the router with its own defaults.; Inline expansion places the child's steps in the host step's lane and phase with the host kept as the entry and no frame; published files keep expansions (child embedded) and drop drill-ins.

**Known gaps:** Not verified: Firefox/WebKit, screen reader, real touch devices, story playback with motion on.; Narrow lanes give a dragged step only a small sideways range; Re-layout under Manual keeps written positions; a step dropped onto another step can get a line through its label; about 430 unrelated edge-overlap pairs across a 360-layout random sweep are reported as info, not errors.; tests/create-dialog.mjs and tests/kind-chrome.mjs expectations went stale through DG-95/DG-96 (Data model selectable; no undrawn stand-in kind left); owned by those items.

**Where the code lives:**

- `src/spec/dialect/normalize-process.ts`
- `src/spec/dialect/validate-process.ts`
- `src/spec/dialect/process-edit.ts`
- `src/spec/compile/compile-process.ts`
- `src/spec/compose/expand-process.ts`
- `src/spec/flow-spec/process.ts`
- `src/spec/flow-spec/process-layout.ts`
- `src/layout/families/swimlane-layered.ts`
- `src/nodes/process/`
- `src/edges/process-edge.tsx`
- `src/state/process-graph.ts`
- `src/story/process-story.ts`
- `src/layout/use-process-drag.ts`
- `workspace/starters/process/`

### DG-95 — Entity-relationship kind with organization data-model import

Completed 2026-10-06. Roadmap item: [DG-95](/Roadmap/completed/DG-95-erd-kind/item.md).

**Shipped:** ERD diagrams (kind: erd) draw in Atlas: schemas, entities and typed columns (pk, fk, nullable, pii), relations with crow's-foot cardinality attached to column rows, view modes (all columns, keys, names) that keep relations attached, a star-schema arrangement with the fact centred and dimensions on ring 1, organization hints (synthetic key, link table, data island, fact/dimension), renderers adapted from the brand-ui data-model block, ERD starters, and a From the organization app import that maps organization tables-and-keys into ERD text. Evidence: merges 62db365, 009e769, cb7d955, f429d98, 257184f, 8299566, 5c16576, d2fd925, 43921b1; pnpm check green on main (2497 tests, 2495 pass, 0 fail at 6efaf3f); docs/findings/2026-10-05-dg95-erd-activation/ and docs/findings/2026-10-05-dg95-erd-render/.

**Planned vs delivered:** The published @elabs-ai/components-data has no entity node or relation edge, so the table node and relation edge were copied from the brand-ui copy-own data-model block with a provenance note (owner decision 2026-10-05).; Below zoom 1 crow's-foot end marks are enlarged to at least 9 px on screen, capped by the stub, so they read at fit-to-screen (orchestrator decision).

**Known gaps:** Acceptance bullet 2 (Demo Banking through the vendor's MCP server) is proven on a hand-made banking sample only; the owner waived the real-model check for retirement on 2026-10-06 and it is tracked as DG-101 (created, not scheduled).; Follow-ups recorded in the DG-95 log: starters/ writability and non-atomic exclusive create in the local file service, a shared font wait for every family, one generic keep-layout helper, penalised track reservation in DG-94's router, completions inside map-form entity/column/center, and story playback over an ERD in a browser.

**Where the code lives:**

- `src/spec/dialect/`
- `src/layout/families/`
- `src/nodes/erd/`
- `src/edges/`
- `src/state/erd-graph.ts`
- `server/mcp/org-erd.mjs`
- `workspace/starters/erd/`

### DG-96 — Tree kind: tidy tree and radial variants

Completed 2026-10-06. Roadmap item: [DG-96](/Roadmap/completed/DG-96-tree-kind/item.md).

**Shipped:** Tree diagrams (kind: tree) draw in Atlas: nested nodes with title shorthand, catalog and ws/ refs, dashed labelled cross links; tidy TB/LR (d3-hierarchy) and radial variants with cross links routed clear of cards; a story step frames a whole subtree; ws/ drill-in navigates; export and offline viewer parity; Create starters Blank, Capability tree (60 nodes, LR) and Decomposition (radial); manual sibling reorder by drag or Alt+arrow with atomic, comment-preserving YAML write-back. Evidence: merges f835a08, 1a9a391, 53d1e5d, 3050dd8, acca25a, 9bd52b3, 974d218, fix 6efaf3f; pnpm check 2497 tests, 2495 pass, 0 fail on main; tests/tree-activation.mjs 32/32 in the orchestrator's own run; docs/findings/2026-10-06-dg96-tree-activation/, docs/findings/2026-10-06-dg96-tree-render/, docs/findings/2026-10-05-dg96-tree-parity/.

**Planned vs delivered:** Tidy cross links use a deterministic orthogonal channel router (the layout contract's cross route became a 1+3k cubic spline) after three rounds of single-curve tuning traded card crossings against hugs, labels and speed.; The Capability tree starter opens left to right (owner decision 2026-10-06): top-down it is 6528 px wide and fits at about 12 %.; d3-hierarchy (the one new dependency) draws tidy trees after a parity test against ELK mrtree; radial uses the family's own wedge and ring placement because ELK radial overlapped.; Alt+arrow is claimed on the canvas only in edit mode on cards of the reorder kinds (tree, marketecture, sequence, process), with held repeats tracked until key-up; elsewhere it stays the browser's Back/Forward. direction-ignored is info, and the shape toggle never deletes an authored direction.

**Known gaps:** The pre-existing YAML reader crash on self-referencing or exploding aliases is tracked as DG-98 (created, not scheduled); until then editor completions on valid alias-using tree files may offer ids the compile does not produce.; Not verified: touch dragging, real OS key auto-repeat, Safari and Firefox, presenting and the font-priming late re-layout in a browser.; Latent edge cases recorded in the DG-96 log: touching-card reach caps in radial routing (cards never touch today) and widget-in-card keyboard handling (no widgets live inside cards).

**Where the code lives:**

- `src/spec/dialect/`
- `src/spec/compile/compile-tree.ts`
- `src/layout/families/`
- `src/nodes/tree/`
- `src/edges/`
- `src/state/tree-graph.ts`
- `src/story/tree-story.ts`
- `src/interaction/card-keys.ts`
- `src/layout/use-tree-reorder.ts`
- `workspace/starters/tree/`
