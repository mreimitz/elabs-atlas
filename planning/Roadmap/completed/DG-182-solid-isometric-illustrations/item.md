---
type: "Roadmap Item"
title: "Solid isometric illustrations (liniqo look)"
description: "Illustrations made with the kit, the authoring skill or illustration diagram files look like the liniqo library in organization colours: real 3D solids shaded by face orientation, outlines only on silhouettes and creases, details drawn onto faces, a hero object standing on the floor grid with floating cards (a plinth only when asked), optional labels, an optional faded floor grid and a whole-scene float."
tags: ["roadmap", "DG-182"]
timestamp: "2026-10-20T09:19:49Z"
status: "done"
---

# Solid isometric illustrations (liniqo look)

## Goal

Illustrations made with the kit, the authoring skill or illustration diagram files look like the liniqo library in organization colours: real 3D solids shaded by face orientation, outlines only on silhouettes and creases, details drawn onto faces, a hero object standing on the floor grid with floating cards (a plinth only when asked), optional labels, an optional faded floor grid and a whole-scene float.

## Why it matters

The owner's first illustration from the skill was very disappointing next to the target look (owner, 2026-10-20); the hand-coded primitives, the dark right face and the label-first composition cannot reach it.

## Milestones

- [x] Solid engine in the kit: box, rounded box, cylinder, cone, extruded outline, panel, pipe and plinth become faces with normals; tone by orientation; silhouette and crease edges with smooth groups; back-to-front order; unit tests on visibility, edges and order.
- [x] Face details: ports, grilles, screens, sketched text lines, charts and LEDs mapped onto any visible face, with a thinner detail weight.
- [x] Standard and validator: a new light side-shade token with a dark value, the slab drop band removed, the detail weight, and transparency allowed only on the decorative floor-grid layer; the server validator and the audit accept exactly that.
- [x] Today's kit primitives rebuilt on the engine; the existing fixtures regenerate without contract errors.
- [x] Scene defaults: hero object, no plinth unless asked (owner, 2026-10-20: the baseplate is not an enforced default), floating cards, one accent, labels optional; the faded dashed floor grid and the whole-scene float (off under reduced motion and in print) in the runtime; part hover still plays only the hovered part.
- [x] Illustration diagram files can place the solids and face details; canvas, viewer and export draw them the same way.
- [x] The authoring skill and its reference gallery rewritten for the new style, with at least six fixtures across data, cloud, analytics, AI, developer and device subjects, and the capture tool showing them in both themes.
- [x] pnpm check passes and the hosted walk carries a check that opens a solid illustration in both themes; running that walk moved to pilot acceptance (owner, 2026-10-20: ship now, prove later; DG-123 (in the source repository)).

## Linked research

- [RS-15](/Research/RS-15-illustration-assets/topic.md); the style analysis, the gap, the prototype and the owner's decisions of 2026-10-20 are in [the liniqo note](/Research/RS-15-illustration-assets/notes/2026-10-20-liniqo-style-extraction.md).
