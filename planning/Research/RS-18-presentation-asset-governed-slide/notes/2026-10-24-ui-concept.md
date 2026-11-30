---
type: "Research Note"
title: "UI concept — six scenes of the Presentation asset in the Atlas frame"
description: "Where the UI concept and mockups for presentations live (.local/review/presentations), what the six scenes show (create, editor, reference wizard, presenter view, template pin and compare, validation), the interaction model they fix, and the open points for the owner."
tags: ["research", "RS-18", "ui", "mockups"]
timestamp: "2026-10-24T19:40:00Z"
status: "final"
---

# UI concept (2026-10-24)

The UI concept follows the house pattern of the comments and history concepts: a scene-based
HTML prototype in the Atlas frame plus a PLAN write-up, both in `.local/review/presentations/`
(outside the bundle, gitignored like the other reviews):

- `atlas-presentation-concept.html` — six scenes, rendered and checked in Chromium;
  screenshots `scene-1.png` … `scene-6.png`.
- `PLAN-presentations.md` — surfaces, editor interaction model, presenting, governance surfaces,
  component mapping to brand-ui, open points.

## The six scenes

| # | Scene | What it fixes |
| --- | --- | --- |
| 1 | Create — Kind · Template · Starter · Name & folder stepper | templates in review visible but disabled; starters from Public/Templates; "From a document" generates once (P19) |
| 2 | Editor — sorter strip · slide canvas · docked panel (Slide / Validation / Notes) | regions outlined on hover, fixed chrome locked with hint and snap edges, box handles + `x y w h` read-out, bubble toolbar on embeds, layout picker, region budgets, build and visibility controls |
| 3 | Reference wizard — "How it appears" | the four diagram modes (P16) with live preview; restricted-part notice (D9) |
| 4 | Presenter view | current with build state, next step, notes with `[click]` markers highlighted, elapsed/pace, shortcuts |
| 5 | Template pin and compare | Following latest / Pinned, what changed (minor/major), side-by-side with changed slides marked, Pin / Keep following (P26) |
| 6 | Validation — one list for humans and Claude | rule ids with location and fix, presentation-level findings, last MCP session, approval gate |

## Interaction decisions fixed by the concept

- Source is the model; the editor writes span-scoped attribute splices, never a re-serialised
  file (reference study, browser-editor note).
- One live block editor on the focused slot; all other slots static.
- Fixed chrome: not selectable, lock hint on hover, snap target (Keynote master tier).
- Snapping: region edges/centres, sibling edges, fixed chrome; 8 px screen threshold, one snap
  per axis.
- Sorter thumbnails are live scaled slide components, lazily mounted, showing the last build state.
- Validation runs on save and after each MCP write; errors block Submit; warnings travel with
  the proposal.
- Chrome per RS-16: one item menu, `<Dialog size>` with a stepper, docked panel for metadata,
  Escape pops one layer.

## Open points for the owner

1. Bubble toolbar and panel both expose the embed controls — keep both or bubble only?
2. Sorter thumbnail state: last build state (proposed) or first?
3. Present/presenter view allowed for every reader of the asset (proposed yes).
4. Template compare offered to the reviewer of a template proposal as the brand team's
   acceptance step (proposed yes).

# Citations

- `.local/review/presentations/atlas-presentation-concept.html` and `PLAN-presentations.md` (outside the bundle).
- [Presentation concept](../outputs/2026-10-24-presentation-concept.md), [template contract](../outputs/2026-10-24-template-contract.md), [reference study](../outputs/2026-10-24-reference-study.md) — the decisions the scenes render.
- [RS-16 topic](../../RS-16-ui-ux-consistency-review/topic.md) for the chrome rules; [RS-17 topic](../../RS-17-collaboration-comments-history-reviews-views/topic.md) for comments and compare.
