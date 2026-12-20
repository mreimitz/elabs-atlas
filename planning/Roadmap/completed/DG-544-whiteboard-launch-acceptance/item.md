---
type: "Roadmap Item"
title: "Whiteboard launch acceptance"
description: "Prove the first Whiteboard release on the integrated hosted build: user and MCP journeys, the 100-object and 500-object fixtures against the thresholds the study fixed, failed-save and retry recovery, keyboard, stylus, phone reading, both themes, scoped thumbnails, live versus approved behavior, and the paired first-use task study."
tags: ["roadmap", "DG-544"]
timestamp: "2026-12-20T09:52:04Z"
status: "done"
depends_on: ["DG-535", "DG-536", "DG-540", "DG-541", "DG-542", "DG-545", "DG-382", "DG-291"]
mcp: "n/a: acceptance proof on the integrated build, no hosted capability"
---

# Whiteboard launch acceptance

## Goal

Prove the first Whiteboard release on the integrated hosted build: user and MCP journeys, the 100-object and 500-object fixtures against the thresholds the study fixed, failed-save and retry recovery, keyboard, stylus, phone reading, both themes, scoped thumbnails, live versus approved behavior, and the paired first-use task study.

## Why it matters

Each slice proves itself in isolation; only the integrated build shows whether a dense board stays fast and correct with every feature on. The launch criteria require this rerun before release.

## Milestones

- [x] Representative and stress fixtures meet the fixed open, frame-interval and discrete-feedback thresholds on the named desktop (G1, 2026-12-20); the tablet run (G2) moved to DG-456, where the owner's first tablet run sets its thresholds
- [x] Recovery runs with injected failed upload, failed save, stale save and lost acknowledgement show zero lost edits, duplicate items or duplicate uploads
- [x] Mixed-asset journey across editor, Document embed, Story route, review link and export, by two readers with different source permissions, in browser and over MCP, on the local hosted server; the deployed-build and hosted-MCP runs moved to DG-456 (G5 to G7)
- [x] Keyboard-only, phone reader, reduced motion, Light and Dark checks pass (G9 to G11); the stylus check moved to DG-456 with the tablet session (G2)
- [x] Hosted run: render-backed thumbnails, Story PDF and board export on the deployed build moved to DG-456 with the deployed-build run sheet (G5 to G8)
- [x] Presenter and audience windows show a board scene in step (G12, presentWalk with DG-620, after Present mode was retired)
- [x] Paired first-use task study with at least six people moved to DG-456 with the study kit (G14); its result and the owner's call on any missed target go into a finding there
- [x] Release notes draft names the shipped scope and the deferred items; the owner's read moved to DG-456 (G15)

## Scope

- Integrated proof on the final hosted build of every first-release slice: fixtures, recovery, journeys in browser and MCP, accessibility and devices, themes, scoped thumbnails, live versus approved behavior, paired first-use study. Merge ([DG-543](/Roadmap/completed/DG-543-whiteboard-merge/item.md)) is outside the first release.
- This item writes no feature. A failure found here is fixed in a change that names the item it belongs to, with fail-without-fix proof, and the affected line is run again.
- **Two outside dependencies; the release waits for both** (owner decision 2026-12-05):
  - [DG-382](/Roadmap/completed/DG-382-render-service-in-deployment/item.md) (render service in the deployment; active, its hosted-proof milestone open). Everything render-backed is proven locally in the earlier items; the hosted milestone above needs it.
  - [DG-291](/Roadmap/completed/DG-291-present-mode/item.md) (Present mode; active). The presenter-and-audience milestone needs it.
  - Neither proof moves to pilot acceptance and nothing ships with a named gap: this item stays open until both are retired and both milestones pass.

## Dependencies

- [DG-535](/Roadmap/completed/DG-535-whiteboard-ink/item.md), [DG-536](/Roadmap/completed/DG-536-whiteboard-media-clipboard-quick-actions/item.md), [DG-545](/Roadmap/completed/DG-545-whiteboard-precision-line-styles/item.md): the editing slices.
- [DG-540](/Roadmap/completed/DG-540-whiteboard-document-embeds/item.md): added 2026-12-05. It was reached through DG-541 before the order changed; it brings placement, layouts and the walkthrough with it.
- [DG-541](/Roadmap/completed/DG-541-whiteboard-review-recovery/item.md), [DG-542](/Roadmap/completed/DG-542-whiteboard-copy-export/item.md).
- [DG-382](/Roadmap/completed/DG-382-render-service-in-deployment/item.md): hosted render proof.
- [DG-291](/Roadmap/completed/DG-291-present-mode/item.md): added 2026-12-05 by owner decision; the presenter-and-audience proof for a board scene.

## Affected interfaces

- `scripts/tests/managed-e2e-browser.mjs`: the Whiteboard walk steps of the earlier items, run together on the integrated build, plus one new journey step `whiteboardJourneyWalk`.
- `scripts/tests/whiteboard-timing.mjs` and the fixtures `tests/fixtures/whiteboards/representative-v2.yaml` and `stress-v2.yaml` from [DG-532](/Roadmap/DG-532-whiteboard-editor-study/item.md), unchanged since the study (a changed fixture gets a new version and a new baseline).
- `scripts/load-managed.mjs` for the HTTP side (board read, save, search) under the DG-62 budgets; it measures no frames.
- The hosted deployment's render service ([DG-382](/Roadmap/completed/DG-382-render-service-in-deployment/item.md)).
- Results are recorded as a finding in `docs/findings/` and a release note, written when the item is built.

## Ownership

The test supervisor runs the proof; the owner runs the tablet and paired user sessions. Steps only the owner or a live system can do move to [DG-456](/Roadmap/DG-456-pilot-acceptance/item.md).

## Settled decisions

- Whiteboard is a first-class governed asset. Desktop and tablet get full editing; phones read, explore and present (owner 2026-12-05).
- Simultaneous editing stays in [DG-530](/Roadmap/DG-530-real-time-asset-collaboration/item.md); this item works for one author at a time with revision preconditions. Workshop facilitation is a separate question.
- The launch gate reruns on the integrated hosted build and requires passing correctness and recovery checks, measured budgets on both devices and successful user tasks.

- The release waits for the hosted render proof (DG-382) and for Present mode (DG-291); neither proof moves to pilot acceptance (owner 2026-12-05).
- The desktop reference device is the owner's development Mac; the tablet is the owner's Android tablet, with model details recorded in the DG-532 baseline (owner 2026-12-05).

## Proposed defaults

- Thresholds are the ones [DG-532](/Roadmap/DG-532-whiteboard-editor-study/item.md) fixed from its measured baseline. Until then every number in the research (2 s open, 20 ms frame interval, 100 ms feedback) is a starting target, not a gate.
- Repetitions as in the study: 40 cold opens per fixture and device for the open percentile; 5 runs of at least 200 frames per gesture; 50 samples per discrete action. The finding states the counts beside each percentile.
- Paired study: six people (the research asks for at least five; six balances the order); at least 80% unassisted completion per task and a median end-to-end time at most 110% of the comparison; formative, with failed attempts and wrong placements recorded.

## Open decisions

- Whether a missed first-use target blocks release or ships with a recorded gap (owner, when the results are in).

## Paired first-use study

- **Who runs it:** the owner, or a facilitator the owner names. An agent prepares the script, the two content sets and the result sheet, and does not run sessions or stand in for a participant.
- **Participants:** six people who have not used Atlas Whiteboards and who use a whiteboard editor at least weekly. No personal data is recorded beyond a participant number.
- **Comparison:** a mature general-purpose whiteboard editor that the participant already uses. The class is recorded, never a product name, in any tracked file.
- **Conditions:** the same desktop, mouse and keyboard, browser and network for both editors; the Atlas side on the integrated hosted build.
- **Tasks, in this order, each with a written success state:** 1 create a connected flow of five steps; 2 paste ten notes and two images from prepared clipboard content; 3 tidy a selection of eight objects; 4 correct one connector to the right target; 5 undo a group move; 6 close and reopen the saved board and confirm the content.
- **Counterbalancing:** two editors × two equivalent content sets (X and Y). Participants 1 to 3 start with Atlas, 4 to 6 with the comparison; within each half the content set alternates, so neither editor is always first and neither is tied to one content set.
- **Measures per task:** completed without help (yes or no), time from the prompt to the success state, failed attempts, wrong placements. A hint from the facilitator makes the task "assisted".
- **Pass:** each task completed unassisted by at least five of six; median total time on Atlas at most 110% of the comparison median. With six people this is a formative signal, not a statistical claim; the finding says so.
- **Outcome:** numbers and observed stumbling points go into the finding. A missed target is an owner decision (Open decisions).

## Acceptance (pass/fail)

Shared cast and fixtures (defined once in the [delivery plan](/Roadmap/plans/2026-12-05-whiteboards-plan.md), "Fixtures and cast"): **Author** (edit on the board's folder), **Reader** (read on the board, no access to the restricted source), **Outsider** (no access to the folder), **Admin**; boards `wb-small` (12 objects, 2 frames), `wb-representative` (100 objects, 20 placements, 8 steps) and `wb-stress` (500 objects, 50 images).

Every line runs on the integrated build (all first-release items merged), on the hosted deployment unless marked local.

| # | Fixture | Actor and access | Action | Observable result | Proof |
| --- | --- | --- | --- | --- | --- |
| G1 | `wb-representative`, `wb-stress` (v1 files) | Author on the named desktop | Cold open ×40; pan, zoom, drag, marquee, draw ×5 runs; 50 discrete actions | Each percentile within the threshold fixed by DG-532; counts stated | `whiteboard-timing.mjs`, traces kept |
| G2 | same | Author on the named tablet, finger and pen | The same gestures by hand; pen latency filmed at 240 frames per second | Within the tablet thresholds of DG-532 | Tablet run sheet and footage, by the owner or a named tester |
| G3 ◆ | `wb-representative` | n/a | Plant the three regressions of DG-532 (a 30 ms frame delay, a 1-unit snap offset, a delayed first paint) | G1 fails for each and passes when removed | Timing script, both results in the finding |
| G4 ◆ | `wb-small` | Author | In separate runs: failed upload, failed save, stale save, lost acknowledgement of a committed save | Failure shown with its choice; after retry and reload zero lost edits, zero duplicate objects, zero duplicate uploads; the revision count is exact | Walk steps `whiteboardRecoveryWalk`, `whiteboardMediaWalk`, `whiteboardDurableRecoveryWalk`; DB suite `managed-content-idempotency` |
| G5 | a new board | Author; then Reader and a second reader who can read `src-restricted` | `whiteboardJourneyWalk`: create, add objects, place a diagram, a document, an image and the restricted source, lay out, add three steps, embed a frame in a Document, add the board to a Story, copy a review link, comment, export a PDF | Each reader sees exactly what their access allows at every stop (placeholder versus content) in the editor, the Document, the Story, the link and the PDF | Walk step, hosted |
| G6 | the same journey | Author's key; Reader's key | The same steps as MCP calls with the `whiteboards` group enabled | The resulting board, Document and Story equal the browser's (same object counts, scopes, revisions); Reader's key sees placeholders and is refused writes | DB suite `managed-mcp` and a hosted MCP run |
| G7 | `story-wb`, `doc-embeds` | Reader | Live route and approved route after a source gained an unapproved revision | Live shows the new revision only to those who may see it; approved shows the approved one | Walk, hosted |
| G8 ◆ | `story-wb`, `doc-embeds`, board cards in the folder view | Reader | Fetch every thumbnail, the Story PDF and the board export on the deployment | No text or pixel content of `src-restricted`; placeholders in place | Render check on hosted (DG-382) |
| G9 | `wb-small` | Author, keyboard only, Dark | Create, edit, arrange, connect, add a step, export | All reachable; focus always visible | Walk |
| G10 | `wb-walk`, `story-wb`, `doc-embeds` | Reader at 390×844, Light and Dark | Read the board, the Story and the Document | Board-owned controls at least 44 px; shared top bar, story reader and document chrome tracked in DG-616; no horizontal page scroll, steps and Explore work | Walk, phone part |
| G11 | `wb-small` | Author, reduced motion | The motion checks of the earlier items | No transition runs | Walk |
| G12 | `story-wb` | Presenter and audience windows | Present; next through the board's steps | Both windows show the same step; the audience shows the static fallback when it cannot go live | `presentWalk` extended |
| G13 | the MCP surface | n/a | Measure the tool list | Default list within its 61,440-byte limit with at least 2,000 bytes free; the `whiteboards` group within its asserted ceiling | `managed-mcp-guide-size.test.mjs` |
| G14 | six participants | Facilitator | The paired study as specified | Targets met, or the gap and the owner's call recorded | Result sheet and finding |
| G15 | the release | Owner | Read the release notes | Shipped scope and deferred items (merge, simultaneous editing, anything moved to pilot acceptance) named | Release notes |

- Bug-shaped checks (marked ◆) each carry fail-without-fix proof: revert only the non-test change, see the test fail, restore, see it pass; the READY message quotes both results.
- The whole browser walk and the whole DB run are proof runs: the supervisor runs them once on merged main, with the owner's approval for the walk.

Proof needed: full browser walk (owner-approved), DB suites, MCP journey local and hosted, render and export on hosted, tablet and phone runs, paired study notes.

## Visual states

- All visual states of the earlier items, checked in both themes on the integrated build.

## Test / gate

`pnpm gate` while building, plus the database suites (`pnpm gate --db` or one named suite) and the walk steps (`pnpm gate --walk -- --only <step>`) the change reaches. When MCP tools, guides or skills change: `pnpm mcp:reference --check`, `scripts/tests/managed-contract.test.mjs`, `scripts/tests/managed-authoring-capabilities.test.mjs` and `scripts/tests/managed-mcp-guide-size.test.mjs`. `pnpm words:check` before READY. The full proof runs once, on merged main, by the test supervisor.

## Linked research

- [RS-40](/Research/RS-40-atlas-whiteboards/topic.md)
- RS-40 outputs: [editor launch acceptance](/Research/RS-40-atlas-whiteboards/outputs/2026-12-05-whiteboard-editor-acceptance.md), [Whiteboard concept](/Research/RS-40-atlas-whiteboards/outputs/2026-12-04-whiteboard-concept.md), [MCP concept](/Research/RS-40-atlas-whiteboards/outputs/2026-12-05-whiteboard-mcp.md)
