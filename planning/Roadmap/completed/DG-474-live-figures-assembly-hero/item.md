---
type: "Roadmap Item"
title: "Live figures: assembly, hero response, turn and zoom"
description: "A figure file is live in the canvas and the published viewer: it assembles, its hero answers hover and click, and the viewer can turn and zoom it. The reference engine draws it from the model; the kit still shows wherever no engine can run. A page without a figure loads nothing new."
tags: ["roadmap", "DG-474"]
timestamp: "2026-12-02T10:33:01Z"
status: "done"
depends_on: ["DG-472"]
mcp: "n/a: screen behaviour only; the hosted preview frames of a figure ship with the figure model item"
release: "unscheduled"
---

# Live figures: assembly, hero response, turn and zoom

## Goal

A figure file is live in the canvas and the published viewer: it assembles, its hero answers hover and click, and the viewer can turn and zoom it. The reference engine draws it from the model; the kit still shows wherever no engine can run. A page without a figure loads nothing new.

## Why it matters

Owner decisions of 2026-11-29 (RS-15): the live figure is wanted, with the shader styles, so a GPU engine is required, and the owner chose to bundle the reference engine rather than write one.

## Milestones

- [x] Engine in place: the reference engine files with their licence file are in `src/illustration/live/vendor/` (placed by the owner or a session the owner directs; an implementer never fetches them), its 3D library is a dependency pinned to the version the engine needs, its notice is in `NOTICE`, and both load only where a figure is shown (check: production build; a page without a figure requests neither; sizes recorded)
- [x] Adapter: a model drives the engine with no figure code; part ids are reachable from pointer hits; theme roles are mapped onto the engine tone variables (check: the spike subject draws, assembles in mounting order and its hero reaches each declared state)
- [x] Parity with the kit still: the engine line look at the rest view against the still of the same model, overlaid (check: camera, plate fit and outlines agree within a recorded pixel tolerance, tones within a recorded contrast tolerance, for the three fixtures)
- [x] Runtime beside the existing illustration runtime (files: `src/illustration/live/`): the stack, draw and none intros; hero hover, click and leave on the tween or the spring; turn inside the limits with return; zoom with the scrolling-page rule; reduced motion; keyboard (part walk, Enter or Space on the hero, Escape); touch; pause when off screen or hidden; two instances independent; dispose leaves the still
- [x] Canvas and published viewer use the runtime for a figure body and fall back to the still when the engine cannot start; print and exports show the still
- [x] Contract text: the motion contract in `docs/illustration-standard.md` gains the spring and the live modes; `docs/illustration-runtime.md` describes the live runtime
- [x] Browser proof in hosted mode, once, at the end: pointer, keyboard, touch emulation and reduced motion on the three fixtures; frame time recorded on this machine while turning one figure and six, and frames stop when nothing moves; the hosted browser proof still passes (a measurement on a named phone is an owner step and moves to DG-456)

## Linked research

- [RS-15](/Research/RS-15-illustration-assets/topic.md)

## Steps and checks

Each milestone above is one bounded deliverable that ends in a commit. Implementers check their own work with direct `node --test` runs of the test files they wrote or changed and report at once. The orchestrator runs one `pnpm gate` on the merged result, and the browser proof milestone runs once, at the end of the item, not per deliverable (owner preference: full browser and app checks only at the end of larger work).

- Milestone 1 is a precondition: if the engine files are not in `src/illustration/live/vendor/`, record that in this item's log and skip the item. Do not fetch them.
- Milestones 2 and 3 follow in order. Milestone 4 needs 2. Milestone 5 needs 4. Milestone 6 is prose and can run beside 4.
- Milestone 7 is the one browser proof.

## Inputs

- [Live figure engine concept](../../../Research/RS-15-illustration-assets/outputs/2026-11-29-live-figure-engine-concept.md): "Runtime behaviour" (every starting value), "Host contract", "Safety and limits" and the spikes table (the adapter, parity, bundle and frame checks are milestones 2, 3, 1 and 7 here).
- [Direction and evidence note](../../../Research/RS-15-illustration-assets/notes/2026-11-29-line-figure-direction-and-evidence.md): what the engine was seen to do, and the limits of that evidence.

## Decisions already taken (owner, 2026-11-29)

The reference engine is bundled, not rewritten. Its notice goes into `NOTICE`; the planning bundle does not name it. Do not re-ask.

## Boundaries

- The engine and its 3D library are bundled with the app. Nothing is imported from another origin at run time; the content policy is not widened.
- The vendored files are not edited. Behaviour Atlas needs lives in the adapter and the runtime; a needed engine change is reported, not patched in place.
- The model stays the only source. No engine-specific format is stored in a file.
- No feature works only on screen without a still.

## Stop conditions

Stop and ask if the adapter cannot drive the engine without figure code, or if parity with the kit still cannot be reached within a tolerance the owner would accept: record the measured difference.

## Delivery track

[Line figures and live figures: order and how one orchestrator runs it](../../plans/2026-11-29-line-figures-plan.md).
