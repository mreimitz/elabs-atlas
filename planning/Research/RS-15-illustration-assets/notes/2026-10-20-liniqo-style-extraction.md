---
type: "Research Note"
title: "Liniqo isometric line art: how it is built and what Atlas lacks"
description: "Analysis of 47 isometric SVG illustrations from the liniqo library (owner, 2026-10-20) as the target look for Atlas illustrations: a projected solid-modelling engine with face shading by orientation, silhouette and crease edges only, face decals, a plinth and floating cards; the gap to the Atlas standard and kit; a working prototype; the owner's decisions."
tags: ["research", "RS-15", "sample"]
timestamp: "2026-10-20T07:42:00Z"
status: "final"
---

# Liniqo isometric line art

The owner's first illustration made with the authoring skill was "very disappointing"; the
target is the look of the liniqo library, the organization branded (owner, 2026-10-20). The owner supplied
47 SVG examples in eight families (AI and machine learning, analytics and charts, basics, cloud
and networking, data and databases, developer tools, manufacturing, mobile and UX components).
They were analysed from their source, not only from screenshots.

## How the examples are built

They are the output of a small 3D line-art engine, not hand drawings.

- **Camera.** 1000 by 1000 viewBox, true isometric (30 degrees). Every object is a real solid
  (box, rounded box, cylinder made of many strips, thin panel, pipe) projected to the screen.
- **Shading by face orientation.** Top faces white; faces turned to screen left a very light
  grey (about 242); faces turned to screen right a little darker (about 230). Three tones only,
  no gradients, no transparency in the objects.
- **Seams hidden.** Each face is stroked in its own fill colour at a hairline so the strips of
  a curved side merge into one smooth surface.
- **Outline only where the shape turns.** A dark grey outline (about 90, width 1.7) is drawn as
  separate strokes, only on silhouette edges and real creases. Curved sides have no seam lines;
  a cylinder reads as one outline plus its top ellipse.
- **Painter's order.** Back to front, per object.
- **Details as decals on faces.** Ports, grilles, screens, sketched text lines, small charts
  and LEDs are drawn flat onto a face in the face's own projection, in light greys at thinner
  weights (about 0.9 and 0.6).
- **One accent.** Exactly one near-black (in Atlas: green) accent per scene, as a dot or a
  filled bar.
- **No text.** Labels and pointer lines are absent; any lettering is outlined paths.
- **Composition.** One hero object or a small cluster stands on a large rounded plinth (about
  16 px thick, light sides). Upright UI cards float beside it. Generous empty space.
- **Background.** A dashed isometric floor grid (dash 2.5 3, width 0.9) that fades out from the
  centre, marked as decoration.
- **Motion.** The whole scene floats (up 16 px over about 2.8 s); parts draw on in a staggered
  order.

## Why Atlas results look different

Compared with the eight kit fixtures
([before](../outputs/2026-10-20-kit-fixtures-before.png)):

1. **Shading.** The standard paints the right face with ink-faint (#A9B3B6), much darker than
   the target, and slabs carry a 4 px grey drop band. Both make the drawing heavy.
2. **No solids.** Each primitive hand-codes its faces. There are no rounded boxes, no smooth
   curved surfaces, and no edge rule that draws only silhouettes and creases, so curved or
   segmented shapes either look faceted or are missing.
3. **No face details.** Beyond icons there is no way to put ports, screens, charts or text
   lines onto a face in its projection, and that is where the liniqo richness comes from.
4. **Diagram composition.** The skill and fixtures steer towards labelled layers with pointer
   lines, not a hero object on a plinth.
5. **Scale.** Small figures at fixed stroke widths look heavy; the target draws large and lets
   the 1 to 1.7 px lines stay thin relative to the objects.
6. **Weights and tones.** Two stroke weights and one side shade are too few; the target uses
   a lighter second side shade and a thinner detail weight.

## Prototype

A 140-line engine ([engine](../outputs/2026-10-20-solid-spike-engine.mjs),
[scenes](../outputs/2026-10-20-solid-spike-scenes.mjs)) reproduces the look in Atlas tokens:
solids become faces with normals; a face is visible when it faces the viewer; its tone follows
its normal (top paper, screen-left wash, screen-right a new light shade #E3E8E7); edges are
drawn only when one adjacent face is hidden or the two faces belong to different smooth groups;
solids are ordered back to front by a separating-axis test on their world boxes; decals are
mapped through a face frame. The three scenes (server rack, data warehouse, analytics panel)
are in [the rendering](../outputs/2026-10-20-solid-spike.png). Known prototype limits: decals
only on the top, screen-left and screen-right faces of a solid's box; ordering by boxes only
(interpenetrating solids are not split); no floor grid or motion.

## Owner decisions (2026-10-20)

- **Shading: match the target.** A new light side-shade token for screen-right faces, and the
  slab drop band is removed.
- **Labels optional.** The default scene is a hero object on a plinth with floating cards and
  no labels; labels with pointer lines remain available when a figure needs them.
- **Float and floor grid.** Offer both: the whole-scene float (off under reduced motion and in
  print) and the faded dashed floor grid, which means allowing transparency for that one
  decorative layer.
- **Scope: everywhere.** Solid engine in the kit, face details, today's primitives rebuilt on
  it, the same solids in illustration diagram files, the skill and its fixtures rewritten for
  the new style; tracked as a new roadmap item.

# Citations

- The 47 liniqo SVG examples were supplied by the owner on 2026-10-20 as local downloads; they
  are third-party artwork and are not stored in the repository.
- Current standard and kit: [illustration standard](../../../../docs/illustration-standard.md),
  [tokens](../../../../src/illustration/kit/tokens.mjs),
  [primitives](../../../../src/illustration/kit/primitives.mjs),
  [scene](../../../../src/illustration/kit/scene.mjs),
  [authoring skill](../../../../.claude/skills/atlas-illustration/SKILL.md),
  [asset validation](../../../../server/managed/asset-validation.mjs).
- Runtime: [illustration runtime](../../../../docs/illustration-runtime.md).
