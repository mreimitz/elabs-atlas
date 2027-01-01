---
type: "Roadmap Item"
title: "Lineage study: the modal, the mark and the card from Atlas's own components"
description: "A development-only study page shows the Lineage modal, the mark in the asset bar, the card with its two ends and the list, built from Atlas's own components and tokens, so the look is settled before the feature is built."
tags: ["roadmap", "DG-685"]
timestamp: "2027-01-01T16:00:00Z"
status: "planned"
milestone: "R1-C"
mcp: "n/a: a development-only study page; it adds no hosted capability"
---
# Lineage study: the modal, the mark and the card from Atlas's own components

## Goal

A development-only study page shows the Lineage modal, the mark in the asset bar, the card with its two ends and the list, built from Atlas's own components and tokens, so the look is settled before the feature is built.

## Why it matters

The prototypes of RS-53 settle behaviour, structure and words but are hand-drawn in a planned language. Building the feature from them directly would copy a look Atlas does not have.

## Milestones

- [ ] **A study behind a flag.** As the whiteboard study (`src/whiteboard-study/flag.ts`, `study-surface.tsx`): development builds only, opened by a flag in the page address, inside the real shell, with sample data in memory. Nothing is saved and no user path changes. Proof: a unit test of the flag; the managed image holds no study code
- [ ] **The modal.** The design system's `Dialog` at its `full` size, as the Explorer (`src/explorer/explorer.tsx`). One header line: the word Lineage, the asset it is about, Map or List, Close. Proof: screenshots at 1440 and 1024 px in both schemes
- [ ] **The map on the flow canvas.** `CanvasShell` through `src/compat/flow`; zoom and the small overview from `src/chrome/canvas-navigation.tsx`; the dotted ground; arrow-key walking after the model of `src/story-player/explore/line-map.tsx`. Proof: screenshots; a unit test of the key model
- [ ] **The card.** On `FlowNodeCard`: the kind icon (`src/managed/asset-kinds.ts`), the title, the owner's `PersonFace`, the standing, and the two ends with their counts. Three sizes by zoom: full, compact, dot. "8 more" on `FlowPlaceholderCard`. A hub folded into one card after `src/story-studio/studio-groups.tsx`. Proof: screenshots of each
- [ ] **The lines.** After `src/edges/edge-style.ts`: one neutral gray, one width. Follows is plain, a fixed copy is dotted, hidden assets on the way are long dashes, held is a shape on the line and never a colour. Proof: screenshots; the edge gallery shows them
- [ ] **The mark.** In a slot of `AssetBar` (`src/shell/asset-bar.tsx`): parts, a line, uses. Proof: `scripts/tests/asset-bar.test.mjs` passes; screenshots on a document, a diagram and a story
- [ ] **The list.** In the Details panel (`src/managed/details-panel.tsx`): parts, then uses, then "Open the map". Proof: screenshot
- [ ] **Actions above a selected card** are bare icon buttons with tooltips, at most four, then the item menu (`src/managed/menu-entries.tsx`). Proof: screenshot; no words on the buttons
- [ ] **The states:** loading, "Could not load" with Retry, nothing reused yet, a count that was stopped ("at least 200"), an asset the person may not open, 60 cards. Proof: one screenshot each
- [ ] **Small and themed:** 390 px shows the list; both schemes; two organization packs. Proof: screenshots
- [ ] **The owner's yes.** The mark, the ends of a card and the Lineage entry are new controls. They are shown in the design target (`scripts/spikes/rs32/design/v2/` or its successor) and the owner agrees. Proof: a dated entry in this item's log
- [ ] **Library gaps are named.** For the mark, the ends of a card, stable columns and a shape on a line: what the library lacks and the generic form each would take. Proof: a note in RS-53

## Prototypes

[Lineage modal prototype](/Research/RS-53-governed-reuse-trust-reuse/outputs/prototype/asset-lineage-modal.html) (behaviour, actions, list, ways in), [lineage view prototype](/Research/RS-53-governed-reuse-trust-reuse/outputs/prototype/asset-lineage-v2.html) (publish check, replay, the empty state, a hub). The [mock on real screens](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-reuse-in-the-current-ui.md) says where each piece sits.

## Scope

In: the study page and its screenshots; the design target; the list of library gaps. Out: any server work; any change to a user path; the moments (Create window, story note, Publish dialog), which are designed in their own items on existing surfaces.

**Size:** M: one to two weeks. A rough estimate, not a commitment.

**Needs:** nothing. It can start now.

**Needed by:** [DG-686](/Roadmap/DG-686-lineage-mark-modal-list/item.md).

## To settle at the start

- Decided for this study: build toward the components Atlas ships today. Marks of the shared editor parts are used only where [DG-676](/Roadmap/DG-676-shared-editor-parts-ground/item.md) has landed them.
- Escape: the layer stack (`src/shell/layer-stack.ts`) closes the topmost layer. Does Escape with a selected card close the modal at once, or clear the selection first? The prototype clears first.

## MCP

None: a development page.

## Test / gate

`pnpm gate`; the unit files this item writes or changes. The builder lists them with time estimates first. No full walk for this item alone. The screenshots are taken in the running app under `pnpm dev`.

## For the coding agent

- Compose on the component library (`@elabs-ai/components-ui`) and the flow bridge (`src/compat/flow`); style with tokens only. The [inventory of existing components](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-existing-components-inventory.md) says, need by need, what exists and where. If the library cannot do something, report it; do not patch the package.
- `.claude/rules/ui-controls.md` holds: one accent per screen; three kinds of button (accent, gray plate, bare icon); the default control is a bare icon whose name is in the tooltip; one border per thing; a state is shown once. The prototypes break it in four places (words above a card, a dark button, a blue line mark, the standing shown twice): do not copy those.
- The prototypes show behaviour, order and words, never code or look to copy. Their colours and type are not Atlas's.
- A person is drawn by `PersonFace` (`src/managed/person-face.tsx`). Say "assistant", never "agent" or "bot", on screen.
- A read that has not answered after 8 seconds shows "Could not load" with Retry (`src/managed/timed-loader.ts`, `load-failure.tsx`).
- Ask the library's tool for a component's properties (`brand-ui search`, `info`, `docs`) instead of guessing them.
- Sample data: the 65 assets of the modal prototype, moved into a fixture. Use no real content.
- Build and check in hosted mode (`pnpm dev`). Follow `.claude/CLAUDE.md`: list the checks with time estimates first, fail-without-fix proof for every bug-fix test, one squash commit, READY to the supervisor.
- Run `pnpm words:check` before READY: this work adds text.

## Linked research

- [RS-53](/Research/RS-53-governed-reuse-trust-reuse/topic.md): [inventory of existing components](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-existing-components-inventory.md), [placement on today's screens](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-reuse-in-the-current-ui.md) (section 8), [lineage concept](/Research/RS-53-governed-reuse-trust-reuse/outputs/2027-01-01-lineage-concept.md), [experience design](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-lineage-experience-design.md), [explorer note](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-lineage-explorer-design.md)
- [Delivery plan](/Roadmap/plans/2027-01-01-governed-reuse-plan.md)
