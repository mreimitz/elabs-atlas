---
type: "Roadmap Item"
title: "One player for reading and presenting"
description: "One Play button opens one player. Presenter view (notes, next scene, timer, audience window) is a layout of that player, switched with S; the caret next to Play offers presenter view and rehearse. Around the scene there are two bars instead of seven, and Edit from a scene opens that scene's editor."
tags: ["roadmap", "DG-364"]
timestamp: "2026-11-22T10:20:53Z"
status: "active"
depends_on: ["DG-363"]
mcp: "n/a: a player layout over the existing session manifest; no new hosted capability"
---

# One player for reading and presenting

## Goal

One Play button opens one player. Presenter view (notes, next scene, timer, audience window) is a layout of that player, switched with S; the caret next to Play offers presenter view and rehearse. Around the scene there are two bars instead of seven, and Edit from a scene opens that scene's editor.

## Why it matters

The owner asked on 2026-11-21 why the page has both Start and Present. Today reader and presenter are two sessions with different chrome; the reader stacks seven bars around the slide, the presenter has five unlabelled icon buttons, and ending takes two steps. RS-32 decision D1; the owner confirms the merge before this item starts.

## Milestones

- [x] Owner confirms decision D1 (one player) before work starts (owner, 2026-11-21, next-wp brief)
- [x] One Play entry with a caret menu; the reader's chrome is one bar above and one below the scene; Draft is a badge, the next button names the next scene
- [ ] Presenter view as a layout of the same session (S): labelled controls, next build as well as next scene, diagrams fitted to the stage, one step to end
- [x] Edit from a scene opens that scene in the slide editor; Done returns to the same scene
- [x] Readiness, follow-up, pointer, waiting screen and the audience window keep working (their existing walk steps pass)

## Linked research

- [RS-32](/Research/RS-32-stories-rework/topic.md)

## Contract, fixtures and scope

- Binding: [rework plan](../../Research/RS-32-stories-rework/outputs/2026-11-21-stories-rework-plan.md) decision D1 and the review findings on the reader and presenter. The first
  milestone is the owner's confirmation: D1 was proposed on 2026-11-21 and not objected to, and
  it changes [DG-291](../DG-291-present-mode/item.md)'s two-surface design.
- Design: `scripts/spikes/rs32/design/playing-a-scene.html` and the README beside it.
- Keeps: the session manifest, navigation controller, presenter channel, readiness and
  follow-up as they are. This item changes layout and entry points, not the session model.
- Depends on [DG-363](../completed/DG-363-story-page-storyline-strip/item.md) for the page's Play entry.
