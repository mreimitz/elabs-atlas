---
type: "Research Output"
title: "Line figures and live figures: proposed item split and order"
description: "Proposed work packages for the owner's line-figure direction of 2026-11-29, both halves: spikes first, then the kit camera and curves, the line look profile, the figure model with its hosted build, the live engine, the skill, story integration and the styles; dependencies, MCP disposition, acceptance evidence, links to open roadmap items and the decisions the owner must take before intake."
tags: ["research", "RS-15", "output"]
timestamp: "2026-12-19T14:46:00Z"
status: "review"
---

# Proposed item split and order

Status: taken in. The owner confirmed the split on 2026-11-29 and the bundle's tool allocated the items below; the [delivery plan](../../../Roadmap/plans/2026-11-29-line-figures-plan.md) holds the order. This document stays as the reasoning behind them. Where an item is narrower than a package here, the item governs.

| Package | Item | Title |
| --- | --- | --- |
| A | [DG-470](../../../Roadmap/completed/DG-470-illustration-kit-camera-as/item.md) | Kit: camera as a parameter and exact curves |
| B | [DG-471](../../../Roadmap/completed/DG-471-line-look-profile-for/item.md) | Line look profile |
| C | [DG-472](../../../Roadmap/completed/DG-472-figure-model-an-object/item.md) | Figure model |
| D | [DG-473](../../../Roadmap/completed/DG-473-illustration-skill-object-figures/item.md) | Skill: object figures |
| E | [DG-474](../../../Roadmap/completed/DG-474-live-figures-assembly-hero/item.md) | Live figures |
| F | [DG-475](../../../Roadmap/completed/DG-475-figures-in-stories-and/item.md) | Figures in stories and slides |
| G | [DG-476](../../../Roadmap/completed/DG-476-figure-styles-on-screen/item.md) | Figure styles on screen and in print |

Two things changed at intake so one orchestrator can run the track: the spikes became the first milestones of the items that need them, and the exact-arc option is off for every existing profile so no saved asset changes a byte.

The owner decided on 2026-11-29 that Atlas needs both the still look and the live figure. The order below gets a usable still early and makes the live figure a later frame of the same source, so no package is thrown away whichever engine wins.

## Owner decisions already taken (2026-11-29)

- **Both halves are wanted:** the still look and the live figure.
- **The crease returns** for line figures.
- **The shader styles are wanted** (dot matrix, pencil, wall textures, glow). A GPU engine for live figures is therefore part of the plan, not an option at its end.
- **The engine is the reference, bundled.** Its notice goes into the repository's notice files; this bundle does not name it.
- **The hero is an accent line by default;** the dark line and the solid accent part are selectable.
- **A shader style keeps its look in print and exports.** The engine redraws a frame at the target's resolution; tested, see the note.
- **A captured frame may be up to 50 MB, with no loss of quality:** lossless, grain kept.
- **The thin line is 0.5 px,** a fourth stroke weight for the line profile.

## Before any package: the spikes

| | What | Decides | Size |
| --- | --- | --- | --- |
| S1 | The draft figure model against six real objects | The model's version 1 fields | Small |
| S2 | A model driving the GPU engine through an adapter | Whether figure data can replace figure code | Small |
| S3 | Parity of the GPU line look with the kit still | The tolerance the parity check uses | Small |
| S4 | Bundle and load cost of the GPU path | Whether it loads only on pages with a figure | Small |
| S5 | Frames on a named laptop and phone | The frame budget | Small |
| S6 | Capture of a shader style in the render service, at print resolution | Whether server exports can carry the styles inside the 50 MB budget | Small |

Details and pass conditions are in the [engine concept](2026-11-29-live-figure-engine-concept.md). The spikes are research work inside this topic; their results are recorded here as outputs before intake. S2 to S6 run against the bundled reference engine.

## Packages

### A. Kit: camera as a parameter, exact curves

- **Outcome.** The kit projects for any azimuth and elevation; `flat` and `iso` are fixed cases; a 2:1 camera exists. Circles and rounded corners are emitted as arcs.
- **Changes.** Kit camera, the view vector in the solid module, the serialiser's path writing.
- **Proof.** Every existing fixture rebuilds byte-identically for the camera change. For arcs: fixtures re-captured, reviewed and their byte counts recorded; archetype determinism tests still pass.
- **Contract.** None.
- **MCP.** n/a: no hosted capability changes.
- **Depends on.** Nothing. Can start at once; needed by every later package.

### B. Line look profile

- **Outcome.** An author builds a still object figure in the line look; it is a valid illustration asset everywhere Atlas shows one.
- **Changes.** Two line tokens with theme roles in every closed list; a fourth stroke weight (0.5 px) scoped to the profile; the crease option; the profile's defaults, plate fit and audit rules; the standard; three fixtures. The full file list is in the [profile proposal](2026-11-29-line-look-profile.md).
- **Proof.** That document's acceptance evidence: three fixtures, zero findings, the owner's contact sheet, measured contrast per theme, the files opened in hosted Atlas (canvas, document, print, published viewer).
- **Contract.** The token list grows by two; the stroke weights grow by one, for this profile only; a new profile identifier. Old assets unchanged.
- **MCP.** In-item: the profile is advertised by `authoring_capabilities` and accepted by the build tools; the theme-profile enum and the contract version change.
- **Depends on.** A.
- **Touches open items.** [Theme reading](../../../Roadmap/completed/DG-324-diagrams-illustrations-read-theme/item.md) owns how illustrations take colours from a theme: the two new roles must land in step with it, not beside it. [Toolkit](../../../Roadmap/completed/DG-305-atlas-illustration-toolkit/item.md) owns the portable toolkit's versioning.

### C. Figure model

- **Outcome.** An object is described as data: solids, mounting, hero, states. The schema validates it; the kit derives the still from it under the line look; an illustration file may carry it as its body.
- **Changes.** The model's schema and validation; the fourth body of the illustration file in the dialect; the still derivation; editor help; the dialect document.
- **Proof.** The six objects of S1 as model files; each derives a still with zero findings, twice, byte-identically; a cycle, a missing parent, an out-of-bound value and an unknown field are each refused with a message that names the field; ids survive reordering.
- **Contract.** A new model identifier; a new body in the illustration file.
- **MCP.** In-item: `illustration_build`, `illustration_validate` and `illustration_preview` accept a figure; save through the existing diagram tools; documented row; kind guide; contract version.
- **Depends on.** B.
- **Touches open items.** [Hosted builder](../../../Roadmap/completed/DG-306-atlas-hosted-illustration-builder/item.md): this is a second input kind for the same tools.

### D. Skill: object figures

- **Outcome.** An external client chooses the family, sends the plan message with three concepts, and produces an object figure.
- **Changes.** The canonical skill and four new references; the changed sentences; regenerated adapters. See the [skill proposal](2026-11-29-object-figure-skill-redesign.md).
- **Proof.** That document's acceptance, recorded per client kind.
- **Staging.** Stage 0 (concept, object choice, hero, assembly table, restraint) needs no capability and can be released at once. Stages 1 to 3 follow B, C and E.
- **MCP.** In-item: the skill is served through the hosted skill sources.
- **Touches open items.** [Focused skills](../../../Roadmap/completed/DG-304-atlas-focused-authoring-skills/item.md) and [authoring evaluation](../../../Roadmap/completed/DG-307-atlas-authoring-evaluation/item.md).

### E. Live figure runtime

- **Outcome.** A figure file is live in the canvas and the published viewer, drawn by the GPU engine in the line look: the assembly intro, the hero's hover and click, turn and zoom with return, reduced motion, keyboard, touch. Print, exports, script-free pages and any place without a GPU show the kit's still.
- **Changes.** The reference engine and its 3D library, bundled at pinned versions and loaded only where a figure is shown; its notice in the repository's notice files; the adapter from the model; a runtime beside the existing illustration runtime; the motion contract's clock text; the published viewer; the runtime document.
- **Proof.** In hosted mode, in a real browser: the three fixtures driven by pointer, keyboard and touch; reduced motion; two instances independent; dispose leaves the still; frames stop when nothing moves; a page without a figure loads nothing new; the hosted browser proof still passes; print and export captures equal the still; the parity check of S3 passes for each fixture. Frame cost measured on the hardware named in S5.
- **Contract.** The motion contract gains the spring and the live modes. The topic's scope line on 3D rendering is amended.
- **MCP.** In-item: named preview frames for a figure, from the kit; nothing else is hosted behaviour.
- **Depends on.** C; spikes S2 to S5.

### F. Story and slide integration

- **Outcome.** A story beat or a scroll position drives a figure's progress or names a state; a slide embeds a figure by reference.
- **Changes.** The figure's host contract wired into the illustration scene adapter.
- **Proof.** One story with a figure scene: beats step the assembly and the hero; going back shows the settled figure; a figure that leaves the stage is stopped.
- **MCP.** Follows the story tools' existing rules; decided at intake.
- **Depends on.** E.
- **Touches open items.** [Scene adapters](../../../Roadmap/completed/DG-290-native-scene-adapters/item.md) owns the adapter; this package must be reconciled with it, not built beside it.

### G. Styles

Wanted by the owner (2026-11-29); no longer optional.

- **Outcome, first half.** The accent style: the same figure with its hero as a solid part in the theme's accent, chosen by the host. Live on the GPU engine and as a kit still inside the SVG contract.
- **Outcome, second half.** The dot-matrix, pencil and textured styles and the glow, live on screen, chosen by the host from the same model.
- **Away from the screen.** Decided: the style keeps its look. The engine redraws one settled frame at the target's resolution, in the browser on the print event, in the render service for server exports, and at publish time for script-free story pages. Nothing is stored in the file and no bitmap enters an SVG. See "Styles away from the screen" in the engine concept.
- **Budget.** Decided: up to 50 MB per captured frame, lossless, grain kept. The measured frames (5.6 and 13.4 MB for the grainy styles at 3600 by 2880 px) are well inside it.
- **Proof.** First half: both themes, measured tones, monochrome print still legible, parity between the live view and the still. Second half: each style in both themes with at least two accent colours, measured on rendered pixels; reduced motion holds every animated texture still; one document printed from the browser, one PDF and one slide export from the server and one published script-free story, each showing the style at print resolution inside the size budget; the line still shown, and said, where a capture fails.
- **MCP.** A style argument on preview. For a shader style the preview is a captured frame from the render service, so it depends on S6; decided at intake.
- **Depends on.** B for the accent still; E for everything live.

## Order

```text
A ── B ── C ── E ─┬─ F
     │    │       └─ G second half
     │    └─ D stages 2, 3
     └─ D stage 1,  G first half (still)
D stage 0 can start at once.
S1 runs beside A and B. S2 to S5 must finish before E is taken in, S6 before the second half of G.
```

A and the stage 0 skill text can start now. B delivers the first figures the owner can use in documents, and it is also the fallback every live style depends on. C opens hosted authoring of new objects. E is the live figure; G brings the styles.

## What each package must not do

- A and B change no existing asset and no existing profile's output.
- C adds no script path: a model is data.
- E and G add no feature that works only on screen without a still or a stated fallback.
- None of them raises a byte or element cap, loosens the validator or the audit, or teaches the skill something Atlas cannot host.
- None names the owner's reference. Its techniques are described in this bundle; its name stays out, by owner direction.

## Decisions still open before intake

None that blocks a package. Every question raised on 2026-11-29 was answered by the owner the same day and is listed at the top of this document.

Left for a later model version: a hero that follows the pointer continuously.

## Evidence boundary

What exists today: this proposal, the measurements in the [note](../notes/2026-11-29-line-figure-direction-and-evidence.md), and one spike that draws the look with the unchanged kit and passes the kit audit. Nothing was built into Atlas, nothing was run in hosted mode, and no gate was run, because no product file changed.

# Citations

- [Direction and evidence note](../notes/2026-11-29-line-figure-direction-and-evidence.md)
- [Gap analysis](2026-11-29-line-figure-gap-analysis.md)
- [Line look profile](2026-11-29-line-look-profile.md)
- [Live figure engine concept](2026-11-29-live-figure-engine-concept.md)
- [Object figure skill redesign](2026-11-29-object-figure-skill-redesign.md)
- [External authoring skills plan](../../../Roadmap/plans/2026-11-01-external-authoring-skills-plan.md)
- [Current plan](../../../Roadmap/plans/current.md)
- [Hosted MCP contract](../../../../docs/managed-mcp.md)
