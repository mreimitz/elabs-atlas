---
type: "Research Output"
title: "Stories UI v2: owner rulings, the visual target and three work packages"
description: "What the owner ruled on 2026-11-22 about the story page, the player and the flow view, the rendered target that shows it, and the three roadmap items that build it with visual acceptance."
tags: ["research", "output", "RS-32"]
timestamp: "2026-11-22T10:45:00Z"
status: "review"
---

# Stories UI v2

Date: 2026-11-22. Target: `scripts/spikes/rs32/design/v2/` (`story-page.html`, `player.html`, `target-*.png`, `README.md`). Items: DG-411, DG-412, DG-413.

## Why a second round

The first round (DG-363 to DG-368) was built from unrendered markup and countable criteria. Every milestone was ticked and the owner judged the result a poor page. This round has a rendered, working target that was corrected with the owner in several rounds, and acceptance by looking.

## Owner rulings (binding)

1. A route never wraps: one route is one row that scrolls sideways.
2. No route dropdown: all routes are shown one under the other.
3. Detours are collapsed by default and show their number.
4. A tab control switches between the routes and a grid of all scenes, grouped by section.
5. Controls: mainly icons with tooltips, one accent control per screen for the most likely next step, no border inside a border, a state shown once (`.claude/rules/ui-controls.md`).
6. The flow view is the main place to build complex routes and to navigate quickly. It is the existing flow component, enhanced; never a second component.
7. Detours need a visible way in and out: navigation has two directions (along the route, down into a detour and up out of it).

## Decided by default, open to the owner

- Right inside a detour returns to its scene (one clicker button is enough to get back).
- In the reader the flow opens on demand (M); in the presenter it is always visible.
- Removed: comparing two routes on one line, the previous-scene preview, the resize splitters, the Play next to the title, Download PDF on the page, the transition tiles.
- "Create follow-up draft" moves into the More menu; the end-of-route card becomes one line.
- All route rows use the same frame size.

## Work packages, in this order

1. DG-411, the story page: Routes tab, Scenes tab, edit on the same page, control rules. Needs the acceptance story first.
2. DG-412, the player: one bar and one line, the pad, two-direction navigation, the presenter without panels.
3. DG-413, the flow component: compact navigator, any route on the canvas, the Flow tab. Its last two milestones wait for a picture of the Flow tab in edit that the owner agrees.

## Acceptance

Visual, once per item, at the end: screenshots of the built view in the states of the targets, with the acceptance story, beside the targets; signed off by a reviewer who did not build it. No gate run per detail. `pnpm gate` as usual before READY.

## Prompt for the orchestrator

```text
/next-wp DG-411, then DG-412, then DG-413 (first five milestones only).

Read first: scripts/spikes/rs32/design/v2/README.md, .claude/rules/ui-controls.md, and the item.
Open the target files in a browser before writing code; the picture is the target.

Rules for this run:
- Build each view so that it looks like its target-*.png. Do not add a control, badge, panel or
  status line that the target does not show. If something seems missing, stop and ask.
- Reuse brand-ui components and theme tokens. Use the existing flow component (StudioMap);
  never a second map.
- Start DG-411 with the acceptance story (content is in the data block of story-page.html).
- One browser pass per item, at the end: screenshot the states of the targets, put each beside
  its target in the run log, and have the reviewer compare by looking. No gate per detail.
- DG-413: stop after milestone five and report; the Flow tab in edit has no picture yet.
```

## Not designed yet

The Flow tab in edit mode, section boundaries on a route line, selecting several scenes, edit and presenting on a phone, an empty story, a scene the reader may not see, resuming where a reader stopped.

# Citations

- The target and its checks: `scripts/spikes/rs32/design/v2/` (`story-page.html`, `player.html`, `target-*.png`, `README.md`), rendered in Chrome and driven by script on 2026-11-22.
- Measurements of the built views: the running app at `localhost:6181` on 2026-11-22 (story page, edit mode, Map, reader, presenter), at 1440x900.
- The flow component: `src/story-studio/studio-map.tsx`, mounted by `src/story-player/present/presenter-story-map.tsx`.
- Owner rulings: the review session of 2026-11-22.
