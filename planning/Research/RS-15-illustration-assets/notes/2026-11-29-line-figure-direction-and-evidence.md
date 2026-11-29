---
type: "Research Note"
title: "Line figures: owner direction of 2026-11-29 and the evidence gathered"
description: "The owner's new target look for object illustrations (one fine line, faces filled with the ground, a hero part, a live turnable figure), what the owner-supplied reference does, what was run and measured against the current kit, and which earlier owner decisions this direction reverses."
tags: ["research", "RS-15", "note"]
timestamp: "2026-11-29T17:20:00Z"
status: "final"
---

# Line figures: owner direction and evidence (2026-11-29)

## Direction

The owner supplied a reference on 2026-11-29: an authoring skill with its own rendering engine that "draws the kind of illustrations I was always after". After a first comparison the owner decided that Atlas needs **both** halves of what the reference does:

1. the **look** (a static result the existing SVG pipeline can carry everywhere), and
2. the **live figure** (the same object turnable, assembling itself, with one part that answers the pointer).

The reference is held locally by the owner and is not stored in the repository. By owner direction of the same day it is **not named** in this bundle; it is called "the reference" throughout. That is why this topic has no Source Reference concept for it. Its files carry a permissive licence; see "Licence boundary" below.

## What the reference is

Read from its skill text, its eleven reference files and its engine source.

- **One object per figure**, built from 8 to 12 rounded solids (a rounded footprint or a circle, extruded). Each solid shows its silhouette and one crease ring inset from its top edge. No text in the figure.
- **One camera**: orthographic, azimuth 45 degrees, sine of the elevation 0.5 (the 2:1 view; ground axes at 26.57 degrees on screen). The object is centred and fills 60 to 75 % of a 5:4 plate.
- **Faces are filled with the ground colour** and painted back to front, so depth comes from occlusion alone. There is no face shading in the base look.
- **One line width**, about 1 px on screen at any size. A second line, where truly needed, is 0.5 px. Hierarchy is carried by tone only: `hi` (the one bright part), `edge` (silhouettes), `mid` (creases and inner edges), `lo` (flat marks and background parts), on a `plate`.
- **One hero part** per figure: the part the message is about. It takes the brightest tone, makes the one move, and is the only part that answers hover and click.
- **A live model**: the figure is redrawn from a 3D model each frame. The user can turn it (azimuth within 40 degrees of rest, elevation 15 to 60 degrees; it springs back about 2 s after release) and zoom it (0.8 to 2.5 times, toward the pointer; in a scrolling page only with Ctrl or a pinch).
- **An assembly intro**: parts arrive in the real order of assembly, each along the outward normal of the face it mounts on, travelling 15 to 25 % of the object's size, staggered by 120 to 180 ms, about 1.6 to 2 s in all. A draw-on intro is the alternative.
- **Two clocks**: a 700 ms tween on `cubic-bezier(.32,.72,0,1)` for discrete moves and a spring (k 100, c 18) for parts that should overshoot and settle.
- **Host hooks**: an action event when the hero reaches its open state, a scrub call that maps a progress value onto the assembly and then the hero's move, a slow turntable mode, deterministic seek, and a still export per frame (bitmap or flat vector).
- **Styles chosen at render time** from the same model: the line look, a look with the hero as a solid part in one brand colour, a dot-matrix look, a look with wall textures, and a pencil look. The last three are shader work.
- **A concept step in the skill**: three object concepts are written and one is picked before anything is drawn; a reference file says how to choose an object for a message.

The reference's line palette, for comparison (contrast against its own plate in brackets):

| Tone | Light plate `#f7f7f8` | Dark plate `#111111` |
| --- | --- | --- |
| hi | `#17171a` (16.7) | `#e6eaf0` (15.6) |
| edge | `#6a6a72` (5.0) | `#a8aab1` (8.1) |
| mid | `#8f8f97` (3.0) | `#797b82` (4.5) |
| lo | `#b6b6bc` (1.9) | `#4f5056` (2.4) |

The current Atlas defaults give two line tones: `ink` 9.2 and `ink-faint` 2.6 on light paper, 15.3 and 7.1 on dark.

## What was run

All of it on 2026-11-29, in headless Chrome with software rendering, with network access blocked except the local test server.

| Run | Result |
| --- | --- |
| The reference engine served from the owner's local copy, with its 3D library from the package registry | Drew its starter figure. Seven local requests in all; nothing was fetched from outside. |
| A probe figure written for this comparison: the subject of the `data-warehouse` fixture (a compute block, a three-disc store, a pipe, a base plate) | About 25 lines of model. Drew correctly at the first attempt in the line look, light and dark, and in the four other styles. |
| The reference's flat vector export of that probe at the settled frame | 31 paths, 18.7 KB. Every stroke width 1. Four greys and the plate as literal hex. No part ids, roles, title or colour tokens. |
| The current `data-warehouse` fixture | 114 paths, 42.9 KB, 7 named parts. Strokes: 93 at 0.75, 4 at 1, 7 at 1.5. Token colours with fallbacks. |
| [The line look spike](../outputs/2026-11-29-line-look-spike.mjs): the same subject through the **current kit, unchanged** | 30 paths, 50.3 KB, 5 named parts, zero audit findings. Strokes: 12 at 1, 18 at 0.75. |
| The same spike with the thin lines at 0.5 px (`THIN=0.5`), after the owner's decision | [Drawn](../outputs/2026-11-29-line-look-spike-0.5.svg) by the unchanged kit. The audit reports six findings, all of its `stroke-weight` rule, one per crease. That rule is the contract change the decision needs; nothing else objects. |

[The comparison sheet](../outputs/2026-11-29-line-figure-comparison.png) shows the fixture, the kit spike and the reference side by side; [the spike capture](../outputs/2026-11-29-line-look-spike.png) shows the kit spike in the light and the dark theme.

## Earlier decisions this direction reverses

The owner has been here before, and the record matters for whoever implements this.

- **2026-10-18.** The method baseline adopted then is the same family of rules as the reference (rounded prisms, opaque plates in the ground colour, back-to-front paint, the 700 ms tween and the k 100 c 18 spring). Atlas departed from it on purpose in two places: figures carry labels, and faces carry greys and a ground shadow. See [look and depth rules](2026-10-18-look-and-depth-rules.md).
- **2026-10-18, fourth review.** The crease ring was **dropped**: it "read as a double line at every size". The reference keeps the crease, a step dimmer than the silhouette, and drops it on dense repeated parts. The spike draws it at 0.75 px in `ink-faint`. Whether it now reads as a crease or again as a double line is an owner review, not a settled point.
- **2026-10-20.** The target became shaded solids (top, left and right in three tones) with face details, a hero on a floor grid and floating cards. See [the style extraction](2026-10-20-liniqo-style-extraction.md). The line look has no face shading, no floor grid by default, no floating cards and no face text.
- **2026-11-01.** The direction was richer technical assemblies (mounted chips, fins, contacts). The reference argues the opposite for object figures: few solids, no small detail.
- **Scope.** This topic lists "3D or WebGL rendering" as out of scope. A live turnable figure reopens that line for investigation.

None of these is withdrawn by this note. The proposal in the outputs keeps the shaded look and the technical recipes as they are and adds the line look as a separate, versioned profile, so no saved asset changes.

## Owner decisions after the first review (2026-11-29)

Taken the same day, after the owner had seen the spike capture and the comparison sheet.

| Question | Decision |
| --- | --- |
| Does the crease ring return for line figures? | **Yes.** It reverses the fourth-review decision of 2026-10-18 for the line look only. The shaded profiles keep that decision. |
| Are the shader styles (dot matrix, pencil, wall textures, glow) wanted? | **Yes.** A GPU path for live figures is therefore required, not optional. This withdraws the topic's exclusion of 3D or WebGL rendering as far as live figures go; stills stay on the SVG kit. |
| How is the hero drawn by default (dark line, accent line, solid accent part)? | **Accent line by default; the other two selectable.** Decided on [the three-way picture](../outputs/2026-11-29-hero-options.png). |
| Bundle the reference's engine or write an own one? | **Bundle the reference.** Its notice, with its name, therefore ships in the repository's notice files; this bundle still does not name it. |
| The thin line (creases, flat marks): 0.75 px or 0.5 px? | **0.5 px.** A fourth stroke weight for the standard. See [both weights side by side](../outputs/2026-11-29-thin-weight-compare.png). |
| How large may one captured frame of a styled figure be? | **Up to 50 MB.** No practical limit was wanted. |
| May print quality be reduced to save size (grain held off, a lossy format)? | **No.** No sacrifice of quality. |
| What does a shader style show in print, PDF and slides? | **The style itself, not a fallback.** The owner rejected both a plain-line fallback and a stored picture as the only choices and asked for a solution; see the capture test below. |

## Print capture test (2026-11-29)

The owner's question: why can a styled figure not simply be drawn and printed like anything else. It can, with one condition. Tested in headless Chrome with software rendering:

| Run | Result |
| --- | --- |
| The page printed by the browser as it stands, the live drawing surface untouched | **Blank.** The figure does not reach the page. Printing "like normal" in this literal sense fails. |
| The engine asked for a frame of the probe figure at 3600 by 2880 px (30 cm wide at 300 dpi), settled, per style | **Drawn at that resolution, not enlarged.** Pencil 5.6 MB in 3.7 s; dot matrix 1.1 MB in 1.9 s; textured walls 13.4 MB in 3.8 s; accent part 0.4 MB in 1.0 s. Times are with software rendering. |

[Crops at 100 %](../outputs/2026-11-29-print-capture-crops.png) show hatching, dots and wall digits sharp at print size. So the rule is: for print and export the engine redraws the figure at the target's resolution and Atlas places that frame. File sizes are the cost: the grainy styles compress badly as lossless images.

Not tested: the same call inside Atlas's own render service; a real printer; a full document export.

## Licence boundary

The reference's skill and engine files carry a permissive licence whose condition is that its copyright notice travels with copies of the software. Two consequences, for the owner to weigh (this is not legal advice):

- Shipping the reference's code inside Atlas would put its notice, and so its name, into the repository's notice files, even if the planning bundle never names it.
- An Atlas implementation of the same techniques, written against the documented rules and not copied from the reference's source, carries no such notice. The techniques themselves (extruded rounded footprints, ground-coloured fills, one line width, an assembly table) are also the method baseline already recorded on 2026-10-18.

The reference's finished gallery figures are not part of its open files and were not used.

## Evidence limits

- Pointer behaviour (hover, drag, zoom, the hero's response) was read from the source and the documentation, not exercised by hand: the capture mode holds the hand off.
- No measurement of frame rate, memory or battery on real hardware. Software rendering in a headless browser says nothing about either.
- Nothing was imported into hosted Atlas. The spike's SVG passed the kit audit; it was not uploaded, saved or opened in the canvas or the published viewer.
- The owner has not yet reviewed the spike capture. Zero audit findings is not visual approval.
- The probe figure and the spike are one subject. A wider gallery was not drawn.

# Citations

- [Line look spike, source](../outputs/2026-11-29-line-look-spike.mjs)
- [Line look spike, result](../outputs/2026-11-29-line-look-spike.svg)
- [Line look spike, capture in both themes](../outputs/2026-11-29-line-look-spike.png)
- [Comparison sheet](../outputs/2026-11-29-line-figure-comparison.png)
- [Look and depth rules, 2026-10-18](2026-10-18-look-and-depth-rules.md)
- [Style extraction, 2026-10-20](2026-10-20-liniqo-style-extraction.md)
- [Illustration standard](../../../../docs/illustration-standard.md)
- [Kit solids](../../../../src/illustration/kit/solid.mjs)
- [Current data-warehouse fixture](../../../../.claude/skills/atlas-illustration/fixtures/data-warehouse.svg)
