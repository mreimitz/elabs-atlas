---
type: "Roadmap"
title: "Line figures and live figures: order and how one orchestrator runs it"
description: "Delivery order of DG-470 to DG-476 (kit camera and curves, line look profile, figure model, skill, live figures, stories, styles), their dependencies, the batches one orchestrator can run, the single owner prerequisite, and the decisions already taken."
tags: ["roadmap", "plan"]
timestamp: "2026-12-19T14:21:00Z"
status: "planned"
---

# Line figures and live figures

The owner asked on 2026-11-29 for object figures in a fine line look and for the same figures live, decided every open question of the research that day, and asked for roadmap items that one orchestrator agent can run. The items were allocated by the bundle's tool. Their release is `unscheduled`: they are not part of internal V1 and change no release hold. Starting the run is the owner's call.

Research: [RS-15](../../Research/RS-15-illustration-assets/topic.md), in particular the [delivery proposal](../../Research/RS-15-illustration-assets/outputs/2026-11-29-line-figure-delivery-proposal.md), the [line look profile](../../Research/RS-15-illustration-assets/outputs/2026-11-29-line-look-profile.md), the [engine concept](../../Research/RS-15-illustration-assets/outputs/2026-11-29-live-figure-engine-concept.md) and the [skill proposal](../../Research/RS-15-illustration-assets/outputs/2026-11-29-object-figure-skill-redesign.md).

## Delivery order

| Item | Demonstrable outcome | Hard dependencies |
| --- | --- | --- |
| [DG-470](../completed/DG-470-illustration-kit-camera-as/item.md) | The kit projects for any view, has the 2:1 camera and can write exact arcs; every existing fixture keeps its bytes | None |
| [DG-471](../completed/DG-471-line-look-profile-for/item.md) | A still object figure in the line look is a valid asset in the canvas, a document, print and the published viewer | DG-470 |
| [DG-472](../completed/DG-472-figure-model-an-object/item.md) | A figure written as data validates, derives its still and is built through hosted MCP | DG-471 |
| [DG-473](../completed/DG-473-illustration-skill-object-figures/item.md) | An external client sends a plan message with three concepts and produces an object figure | None for stage 0; later stages wait for DG-471, DG-472, DG-474, DG-476 |
| [DG-474](../completed/DG-474-live-figures-assembly-hero/item.md) | A figure assembles, its hero answers, and it turns and zooms, in the canvas and the published viewer | DG-472; the engine files in place |
| [DG-475](../completed/DG-475-figures-in-stories-and/item.md) | A story beat drives a figure; a slide embeds one | DG-474, DG-290 |
| [DG-476](../completed/DG-476-figure-styles-on-screen/item.md) | Five styles on screen, each printing and exporting as itself | DG-474 |

```text
DG-470 ── DG-471 ── DG-472 ── DG-474 ─┬─ DG-475   (also needs DG-290)
                                   └─ DG-476
DG-473 stage 0 at once; stage 1 after DG-471; stage 2 after DG-472; stage 3 after DG-474 and DG-476
```

## How one orchestrator runs it

Run `/next-wp` with an explicit item list, because the items are outside the default release: `/next-wp DG-470 DG-473` for the first batch, then the next item in the chain each time the one before is retired.

| Batch | Items and deliverables | Notes |
| --- | --- | --- |
| 1 | DG-470 all three milestones; DG-473 milestone 1 | Disjoint files: the kit and `mcp/skills`. The skill deliverable merges last (shared seam). |
| 2 | DG-471 milestones 1 to 5, then 6 solo, then 7 | 1 and 2 are not parallel (shared files); 3 runs beside them. |
| 3 | DG-472 milestone 1 as a gate, then 2 to 4, then 5 solo, 6 solo, 7; DG-473 milestone 2 | Milestone 1 of DG-472 may end in a question to the owner. |
| 4 | DG-474 milestones 1 to 7; DG-473 milestone 3 | Needs the owner prerequisite below. |
| 5 | DG-476 milestones 1 to 7 | DG-475 joins this batch only if DG-290 is retired. |
| 6 | DG-473 milestones 4 and 5; DG-475 when ready | |

Rules the orchestrator keeps, on top of the skill's own:

- **Checks stay light until the end of an item.** Implementers run only the test files they wrote or changed. One `pnpm gate` per merged batch. Each item has exactly one browser proof milestone, its last, run once in hosted mode.
- **Shared seams run solo and last:** `mcp/skills`, the MCP tools, `docs/managed-mcp.md`, the dialect definitions.
- **Decisions are settled.** Each item lists the owner's decisions of 2026-11-29; they are not asked again.
- **Stop conditions are real.** Each item names when to stop and ask. A stopped item is parked with its blocker in its log; the chain behind it waits.
- **No name of the reference** in any planning file, commit message, code comment or skill text. Its licence notice in `NOTICE` and its own licence file in the vendored folder are the only places it appears.

## The one owner prerequisite

DG-474 needs the reference engine's files, with their licence file, in `src/illustration/live/vendor/`. An implementer never downloads them. Until they are there, DG-474 is skipped and DG-475 and DG-476 wait; DG-470 to DG-473 are unaffected.

## Decisions already taken (owner, 2026-11-29)

- Both the still look and the live figure are wanted.
- The crease ring returns for line figures; the thin line is 0.5 px.
- The hero is an accent line by default; the dark line and the solid accent part are selectable.
- All five styles are wanted, so a GPU engine is required; the reference engine is bundled.
- A styled figure prints and exports as itself: the engine redraws a frame at the target's resolution. One frame may be up to 50 MB, lossless, grain kept.

## What this track does not touch

Existing illustrations, profiles, recipes, archetypes and saved assets keep their bytes and their behaviour. The internal V1 order, the release holds and the open items of the external authoring track (DG-302 to DG-307) are unchanged; where an item here meets one of them, the item says which one owns the seam.
