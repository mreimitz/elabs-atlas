---
type: "Roadmap Item"
title: "Story page v2: routes as rows, a Scenes tab and the control rules"
description: "The story page looks like the v2 target in reading and in edit: every route is one row that scrolls sideways and never wraps, detours are a counted toggle, a Scenes tab shows every scene once grouped by section, and every control is one of three kinds with one accent per screen."
tags: ["roadmap", "DG-411"]
timestamp: "2026-11-22T10:37:25Z"
status: "planned"
mcp: "n/a: a page layout over existing story operations; no new hosted capability"
---

# Story page v2: routes as rows, a Scenes tab and the control rules

## Goal

The story page looks like the v2 target in reading and in edit: every route is one row that scrolls sideways and never wraps, detours are a counted toggle, a Scenes tab shows every scene once grouped by section, and every control is one of three kinds with one accent per screen.

## Why it matters

Owner review of 2026-11-22: the DG-363 page met every countable criterion and was still judged a poor page, because no picture existed to match. The v2 target is that picture; it was rendered, checked and corrected with the owner in six rounds.

## Milestones

- [ ] The acceptance story exists with real content (nine scenes of mixed kinds, three detours, eight routes, one optional stop, one scene on no route) and every screenshot uses it
- [ ] Routes tab in reading matches target-01 to target-04, target-09, target-10 and target-12
- [ ] Scenes tab in reading matches target-05 and target-11
- [ ] Edit mode matches target-06 to target-08: one inspector, drag along a route and onto another route, the route checklist of a scene
- [ ] A raw template token is never shown: reading falls back to the document name, edit shows a prompt
- [ ] The control rules hold on the page: one accent control, icons with tooltips, no bordered button, each state shown once
- [ ] A reviewer who did not build it signs off the side-by-side screenshots

## Linked research

- [RS-32](/Research/RS-32-stories-rework/topic.md)

## Contract, fixtures and scope

- Target (binding): `scripts/spikes/rs32/design/v2/story-page.html` and `target-01` to `target-12`, with the rules and measured values in `scripts/spikes/rs32/design/v2/README.md` (sections "Owner rulings", "Binding rules", "Controls", "Measured values"). The picture is the target; build the page so that it looks like the picture.
- Rule: `.claude/rules/ui-controls.md`.
- Acceptance is visual and runs once, at the end: screenshot the built page in the states of the targets with the acceptance story, put each beside its target, and have a reviewer who did not build it sign off. No per-detail gate runs.
- Takes over the look of [DG-363](../completed/DG-363-story-page-storyline-strip/item.md): its operations, fixtures and validation stay; its page layout, route dropdown, comparison route, inspector card and transition tiles go.
- Reuse: brand-ui components and theme tokens only; no company names or colours in code.
- Not in this item: the player ([DG-412](../DG-412-story-player-v2-pad-navigation/item.md)); the flow canvas and the Flow tab ([DG-413](../DG-413-flow-component-navigator-routes/item.md)); section boundaries on a route line, selecting several scenes, edit on a phone (not designed).
