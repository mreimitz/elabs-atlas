---
type: "Roadmap Item"
title: "Whiteboard walkthrough and Story scene"
description: "Authors define one ordered walkthrough per board (steps from an object, frame, layout or drawn area, with title and narration), and a Whiteboard Story scene inherits it: the player traverses every step before the next scene, supports direct step navigation, Explore and return, a zero-step overview, and permission-aware thumbnails and Story PDF."
tags: ["roadmap", "DG-539"]
timestamp: "2026-12-20T09:52:04Z"
status: "done"
depends_on: ["DG-537", "DG-538"]
mcp: "in-item"
---

# Whiteboard walkthrough and Story scene

## Goal

Authors define one ordered walkthrough per board (steps from an object, frame, layout or drawn area, with title and narration), and a Whiteboard Story scene inherits it: the player traverses every step before the next scene, supports direct step navigation, Explore and return, a zero-step overview, and permission-aware thumbnails and Story PDF.

## Why it matters

The walkthrough is how a board is presented and reused. Sharing one step model between the standalone reader and the Story player keeps the authored route identical wherever it plays.

## Milestones

- [x] Walkthrough authoring: add a step from a selection, frame, layout or drawn area; title, narrate, reorder, preview; stable step IDs and optional step links
- [x] Board reader plays the walkthrough with step forward, back, jump and Explore and return; moving a frame moves its step; a removed target gives a diagnostic and a draft fallback
- [x] Whiteboard in the Story scene picker; the native adapter supplies step count, IDs, captions and camera to the existing navigation contract; zero-step and unavailable boards handled
- [x] The Story PDF renders one readable board view per scene (the overview, its steps listed in words) through the print sheet, which reads nothing placed and draws every placement as a placeholder, so no restricted tile can reach it (decision 2026-12-17); a reader who may not open the board gets the scene placeholder and nothing of the board. The render-backed thumbnail and PDF text check on the deployment is DG-544 row G8
- [x] Live and approved Story routes after a source update, checked with two readers with different source permissions; a story shows a board's current publication and never its unapproved draft, as for every pinned kind (decision 2026-12-18)
- [x] MCP: create, edit, reorder and delete steps; read captions, camera bounds and navigation targets; play, jump and explore through the existing Story facilities

## Scope

- Walkthrough authoring and playback in the board reader; Whiteboard as a Story scene type in the Story authoring that exists when the item starts; inherited steps in the Story page and Explore; thumbnails and Story PDF; MCP step operations.
- **What ships without Present mode.** [DG-291](/Roadmap/completed/DG-291-present-mode/item.md) (Present mode) is active with all four milestones open, and it was a dependency of this item. It is removed: the contract this item needs, `SceneAdapter`, shipped with DG-289 and is on main. This item implements the whole contract, including `capture`, `restore`, `staticFallback` and `accessibleDescription`, so presenter and audience views get a working board scene through the contract. It proves the Story page, Explore, thumbnails and PDF. The presenter-and-audience proof for a board scene (two windows in step, static fallback for the audience) is a line of [DG-544](/Roadmap/completed/DG-544-whiteboard-launch-acceptance/item.md) that needs DG-291 retired.
- Story PDF and thumbnails need no new render kind: the render service loads the Story page, and the board scene draws through its adapter's static fallback. A board's own PNG and PDF export is [DG-542](/Roadmap/completed/DG-542-whiteboard-copy-export/item.md).

## Dependencies

- [DG-537](/Roadmap/completed/DG-537-whiteboard-asset-placement/item.md): steps and thumbnails must show placements and their placeholders.
- [DG-538](/Roadmap/completed/DG-538-whiteboard-layouts/item.md): a step may target a layout or cell; focus uses the shared cell geometry.
- Removed 2026-12-05: [DG-291](/Roadmap/completed/DG-291-present-mode/item.md). See Scope and the log.
- Not a dependency but a neighbour: [DG-293](/Roadmap/completed/DG-293-story-studio/item.md) (Story studio, blocked) owns map editing; if it lands first, the scene type is added to its chooser too.

## Affected interfaces

Read on 2026-12-05.

- **Adapter contract:** `SceneAdapter` in `src/story-player/adapter.ts` (`load`, `render`, `focus`, `beats` with `count`, `goTo`, `next`, `previous`, `pause`, `dispose`, optional `capture`, `restore`, `live`, and `staticFallback`, `accessibleDescription`), `SCENE_CAPABILITIES` in the same file. The board adapter is a new file `src/story-player/adapters/whiteboard-scene.tsx` modelled on `adapters/canvas-scene.tsx` (one beat per walkthrough step, viewport capture).
- **Registry and every list of scene types** (a type outside the list is diagnostic L-410, `docs/story-envelope.md`): `sceneFactories` in `src/story-player/page/adapter-registry.ts`; `SceneType` in `src/story-player/manifest.ts`; `src/spec/story-ops/story-ops.ts`; `src/story-studio/studio-model.ts`; `SCENE_TYPE_OF` in `src/managed/story-section-library.ts`; `src/story-studio/studio-chooser.tsx` (two places); the server's `story-envelope.mjs`. The builder greps the existing type names and lists each hit as handled.
- **Present:** `adapterFor` in `src/story-player/present/presenter-session.ts`, `audience-window.tsx`, `channel.ts`. Not changed here; they call the contract.
- **Render:** the Story render path (`server/managed/render-jobs.mjs`, `render-service-client.mjs`, `render-grant.mjs` with a 90 s grant, `story-render-images.mjs` with 5-minute links). Unchanged; the page it loads gains the board scene. `MAX_RENDER_PAGES` (30) and the 60 s deadline apply.
- **Links:** the `step` parameter in `src/routes/use-hash.ts` and `partLink` in `server/managed/search-query.mjs` (scope grammar from DG-533).
- **Edges:** a Story scene that names a board writes its edge (with the step or scope as part target) in the Story save; a board step that targets an object writes nothing (it is inside the board).
- **MCP:** `server/managed/mcp/whiteboard-tools.mjs` (`step` operations); `server/managed/mcp/story-tools.mjs` (the scene type enum of the `write` operations; no new verb).
- **Docs:** `docs/story-envelope.md` (scene type row), `docs/managed-mcp.md`.
- **Callers that must keep passing:** `storyScenesWalk`, `storyNavigationWalk`, `storyExportWalk`, `storyExplorePhoneWalk`, `presentWalk`, `scripts/tests/story-present-timing.mjs`.
- **Tests to add:** `scripts/tests/whiteboard-walkthrough.test.mjs`, walk steps `whiteboardWalkthroughWalk` and `whiteboardStoryWalk`, DB suite `managed-whiteboard-story`.

## Ownership

experience-engineer for authoring and player; platform-engineer for render, access and MCP.

## Settled decisions

- Whiteboard is a first-class governed asset. Desktop and tablet get full editing; phones read, explore and present (owner 2026-12-05).
- Simultaneous editing stays in [DG-530](/Roadmap/DG-530-real-time-asset-collaboration/item.md); this item works for one author at a time with revision preconditions. Workshop facilitation is a separate question.
- One ordered walkthrough per board; a native Story scene inherits its steps and traverses them before the next scene, with direct step navigation, Explore and return, a zero-step overview, and permission-aware thumbnails and exports (owner 2026-12-05).
- Story studio map editing is [DG-293](/Roadmap/completed/DG-293-story-studio/item.md)'s; this item adds the scene kind to the Story authoring that exists when it starts.

## Proposed defaults

- Story PDF shows one readable board view per scene (the saved overview, or the first step's camera when no overview is saved) with step titles and captions as a numbered list under it where space allows; confirm the composition in the browser.
- Camera for a step: the target's box plus 10% margin, fitted to the stage; drawn-area steps use their rectangle exactly.
- Camera moves take `--t-slow` (200 ms) with `--ease-standard`; instant under reduced motion and in thumbnails.
- At most 100 steps per board (DG-533 limit); a step caption at most 600 characters.

## Open decisions

- None. Settled 2026-12-05: the first release waits for [DG-291](/Roadmap/completed/DG-291-present-mode/item.md); that wait sits in DG-544's `depends_on`, not here, so this item can still be built and retired earlier.

## Acceptance (pass/fail)

Shared cast and fixtures (defined once in the [delivery plan](/Roadmap/plans/2026-12-05-whiteboards-plan.md), "Fixtures and cast"): **Author** (edit on the board's folder), **Reader** (read on the board, no access to the restricted source), **Outsider** (no access to the folder), **Admin**; boards `wb-small` (12 objects, 2 frames), `wb-representative` (100 objects, 20 placements, 8 steps) and `wb-stress` (500 objects, 50 images).

Extra fixtures: `wb-walk` = `wb-placed` of DG-537 plus one Bento layout and three steps (a frame, a layout cell, a drawn area); `wb-zero` (no steps, saved overview); `story-wb` = a Story with a text scene, `wb-walk`, a text scene; `story-zero` and `story-gone` (the board scene names `wb-zero`, and a board moved to trash).

| # | Fixture | Actor and access | Action | Observable result | Proof |
| --- | --- | --- | --- | --- | --- |
| W1 | step sets with a moved frame, a removed target, duplicate IDs | n/a | Resolve cameras and diagnostics | Camera follows the moved frame; the removed target yields the typed diagnostic and a fallback camera (the step's last stored box); duplicates refused | Unit `whiteboard-walkthrough.test.mjs` |
| W2 | `wb-small`, Light | Author, pointer | Walkthrough tab: add a step from a selection, a frame and a drawn area; title, caption, reorder by drag, "Preview walkthrough", reload | Three steps in the new order with stable IDs; preview plays them | Walk `whiteboardWalkthroughWalk` |
| W3 | `wb-small`, Dark | Author, keyboard only | Same with the keyboard (Alt+arrows to reorder) | Same result | Walk |
| W4 | `wb-walk` | Reader | Play: next, previous, jump to step 3 by link, Explore, pan away, "Back to step" | Camera equals each step's computed box (within 1 px at the stage size); return restores step 3 | Walk |
| W5 | `story-wb` | Reader | Next from scene 1 through to scene 3; previous back | Three stops inside the board before scene 3; footer reads "Scene 2 of 3 · Whiteboard · Step 2 of 3" at the second stop; previous from scene 3 lands on step 3 | Walk `whiteboardStoryWalk` |
| W6 | `story-zero`, `story-gone` | Reader | Play through | Zero steps: one stop on the overview. Gone: the scene's static fallback with "This whiteboard is not available." and Next still works | Walk |
| W7 ◆ | `story-wb` with `src-restricted` on the board | Reader; Author | Play the live route and the approved route after the board got a new unapproved revision, then after that revision is approved | Reader sees the placeholder in both routes and can advance; Author sees the approved board while the new revision is unapproved (a story never shows a part's draft once it has a publication, log 2026-12-18), then the new revision live and the one the story was approved with on the approved route | Walk and DB suite `managed-whiteboard-story` |
| W8 ◆ | `story-wb` | Reader | Request thumbnails and the Story PDF; extract PDF text and compare the scene image region | The restricted tile is the placeholder in both; neither the title nor any text of `src-restricted` is in the PDF text layer or the thumbnail's alt text | Render check (`storyExportWalk` extended, text extraction as in `pdf-page-extent.test.mjs`) |
| W9 ◆ | `story-wb` | Reader; Admin | The PDF job is held after the grant (test seam in the suite); Admin removes Reader's access to the board; the job is released | No file is delivered; the reader sees "This export was stopped because your access changed."; no export record | DB suite and walk |
| W10 | `story-wb` | Reader at 390×844 | Play and Explore by touch (tap Next, swipe, pinch) | Same stops; controls at least 44 px; "Back to board" present | Walk, phone part |
| W11 | `story-wb` | Reader, reduced motion | Next between steps | Camera cuts, no transition | Walk |
| W12 | `wb-small` | Author's key; Reader's key | `whiteboard write` `step` add, update, reorder, remove; `read` with `scope: {step}`; `story write` adding a scene of type whiteboard; the write repeated with the same retry key; an old etag | Author: same steps as W2, camera bounds equal W1's; one revision after the repeat; conflict on the old etag. Reader: writes refused, reads show placeholders | `managed-mcp.test.mjs`, DB suite `managed-mcp` |
| W13 | every list of scene types | n/a | Parse a Story manifest with the new type through client and server | Accepted by both; a made-up type still gives L-410 | Unit (existing envelope tests extended) |
| W14 | existing Story walks | Reader | Run `storyScenesWalk`, `storyNavigationWalk`, `storyExportWalk`, `presentWalk` | Pass unchanged | Existing walk steps |
| W15 | `story-wb` on `wb-representative` | Reader | Step through 8 steps | Step-change feedback within the DG-532 threshold; no frame over the long-task limit of `story-present-timing.mjs` | Timing script |

- Bug-shaped checks (marked ◆) each carry fail-without-fix proof: revert only the non-test change, see the test fail, restore, see it pass; the READY message quotes both results.
- Not proved here: presenter and audience windows for a board scene (DG-544, needs DG-291). `presentWalk` staying green proves only that nothing broke.

Proof needed: unit (cameras, diagnostics, envelope), walk steps `whiteboardWalkthroughWalk` and `whiteboardStoryWalk` (desktop and phone), render check on thumbnails and PDF, DB (access, revocation), MCP parity.

## MCP slice

- **Operations added to `whiteboard write`:** `step` with `add` (`target`: `{object}`, `{frame}`, `{layout, cell?}` or `{rect}`; `title`; `caption`; optional `after`), `update`, `reorder` (`ids`), `remove`.
- **`read`** with `scope: {step: id}` or `steps: true` answers title, caption, target, camera bounds and the step link.
- **Story facade:** no new verb. The scene type enum of `story write` operations gains `whiteboard` with `documentId` and optional `steps` (an excerpt). Playing, jumping and exploring stay the Story facade's existing reads; the board adds nothing to them.
- **Docs rows:** `step` operations in the whiteboard section, the scene type in the Story section of `docs/managed-mcp.md`; `docs/story-envelope.md`.
- **Versions:** MCP contract next minor; API contract next minor (scene type).
- **Budget:** nothing in the default list. About 1,500 bytes in the `whiteboards` group and about 200 in the `stories` group (31,040 bytes today, no asserted ceiling).

## Interaction specification

Tokens, components, save states and the base keyboard map are those of [DG-534](/Roadmap/completed/DG-534-whiteboard-canvas-editing/item.md); only what this item adds is written here. Every transition is instant under reduced motion.

**Walkthrough tab** (mock: walkthrough-editor): the right panel's second tab. A list of numbered step cards, each with its title and the target's kind underneath ("1 Current architecture" / "Frame"); the selected card has the accent border and its camera is outlined on the canvas with a 2 px accent rectangle and the step number at its top left. Under the list: "Step title" (text field), "Caption" (text area with a character count), "Save step", and the primary "Preview walkthrough". Above the list: "Add step" (enabled with a selection; otherwise its tooltip reads "Select something, or draw an area, to add a step.") and "Draw area".

- Empty: "No steps yet. Select a frame, an object or an area and choose Add step."
- Reorder: drag a card (a 2 px insertion line shows the place) or Alt+Up and Alt+Down; the numbers update at once.
- Draw area: the cursor becomes a crosshair; a drag draws the rectangle; Escape cancels.
- A step whose target was removed shows a warning icon and "This step's target was removed. It shows its last position." with "Choose a new target" and "Remove step".
- Focus order: Add step, Draw area, the list (arrow keys move, Enter selects), Step title, Caption, Save step, Preview walkthrough.

**Reader and Story stage** (mocks: story-scene, phone-story): the board fills the stage. A header with "Back to board" (shown after Explore) and a footer with the position ("Scene 2 of 3 · Whiteboard · Step 2 of 3" in a Story; "Step 2 of 3" in the board reader), the step title, the caption, and "Previous" and the primary "Next".

- Keys: Right, Space and Page Down for next; Left and Page Up for previous; Home and End for the first and last step; Escape leaves Explore. These are the Story keys that exist (`useStoryKeys`); the board adds none.
- Explore: any pan or zoom by the reader enters Explore; the footer dims and "Back to step" appears beside the position; choosing it animates back to the step's camera.
- Camera change: `--t-slow` with `--ease-standard`; under reduced motion a cut.
- Loading a step whose tiles are not ready shows the tiles' own loading state; the camera does not wait.
- Zero steps: the overview and a footer without step count.
- Unavailable board in a Story: a centred card on the stage, "This whiteboard is not available.", and the Story's Next and Previous stay active.
- Phone: footer buttons are full-width halves, at least 44 px high; the caption collapses to two lines with "More"; swipe left and right change steps when not exploring.

**Exact wording:** "Add step", "Draw area", "Step title", "Caption", "Save step", "Preview walkthrough", "No steps yet. Select a frame, an object or an area and choose Add step.", "Select something, or draw an area, to add a step.", "This step's target was removed. It shows its last position.", "Choose a new target", "Remove step", "Back to board", "Back to step", "Previous", "Next", "This whiteboard is not available.", "This export was stopped because your access changed."

## Visual states

- Walkthrough editor (mock: walkthrough-editor): numbered step cards with the kind line, the selected card in green, "Step title", "Caption", "Save step" and the green "Preview walkthrough".
- Story scene and phone Story (mocks: story-scene, phone-story): header "Back to board"; footer "Scene 2 of 3 · Whiteboard · Step 2 of 3" with the step title, caption, Previous and the green Next.
- Removed-target warning, Explore state, the zero-step and unavailable scenes have no mock; the descriptions above are the specification.

## Test / gate

`pnpm gate` while building, plus the database suites (`pnpm gate --db` or one named suite) and the walk steps (`pnpm gate --walk -- --only <step>`) the change reaches. When MCP tools, guides or skills change: `pnpm mcp:reference --check`, `scripts/tests/managed-contract.test.mjs`, `scripts/tests/managed-authoring-capabilities.test.mjs` and `scripts/tests/managed-mcp-guide-size.test.mjs`. `pnpm words:check` before READY. The full proof runs once, on merged main, by the test supervisor.

## Linked research

- [RS-40](/Research/RS-40-atlas-whiteboards/topic.md)
- RS-40 outputs: [Whiteboard concept](/Research/RS-40-atlas-whiteboards/outputs/2026-12-04-whiteboard-concept.md), [interaction concept](/Research/RS-40-atlas-whiteboards/outputs/2026-12-04-whiteboard-interaction-concept.md), [MCP concept](/Research/RS-40-atlas-whiteboards/outputs/2026-12-05-whiteboard-mcp.md)
