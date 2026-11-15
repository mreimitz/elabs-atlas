---
type: "Research Note"
title: "Look and depth rules from the owner's second review"
description: "The owner's reviews of the sample figures on 2026-10-18 and the rules they produced: three audit rules (paint order, line ends, the plane a prop belongs to), the opening-stack composition, method baseline (Hairline) with two deliberate departures, depth (rounded prisms, crease, two face greys, see-through faces, hidden edges dashed, ground shadow), gentle emphasis, construction guides and dimensions, sheet stacks, the organization accents; the further references looked at; the sample page kept as the fixture DG-171 builds the kit against."
tags: ["research", "RS-15", "decisions", "standard"]
timestamp: "2026-10-18T15:10:00Z"
status: "final"
---

# Look and depth rules (owner review, 2026-10-18)

A sample page of seven figures was drawn from a few primitives to show what the track will
produce; the owner reviewed it twice. The page as it stands after the review is
[2026-10-18-sample-figures.html](../outputs/2026-10-18-sample-figures.html): it is the
fixture DG-171's kit is built against, and the rules below are read off it.

## What the owner asked for

1. Depth was missing: ground shadows and slightly different grey shades on the faces.
2. Emphasis was too heavy: a focused part was coloured whole; it should be a gentle mode.
3. Overlaying elements must let the viewer see what is beneath (see-through faces, hidden
   edges, ghosted sheets, construction lines), as in the references below.
4. "A little more the organization": grey as it is, organization colours for accents only, Atlas's hairline design.
5. Hover animation on the illustrations.
6. Stacks of document sheets as a figure family (a filled top sheet; ghosted sheets above a
   stack with a dimension line).

## References looked at (not stored in the repository)

- **Hairline** (lucasmarkes/hairline, MIT): six pointer-driven isometric line figures, a
  `hairline-create` agent skill with ten rules, a `look.mjs` check and a twelve-question
  contact-sheet review. This is the **method baseline**: rounded-ring prisms (rule 09),
  back-to-front paint and opaque plates in the ground colour (06), hit-testing against the rest
  pose (01), stagger by distance (02), clamped reach (03), designed rest pose (05), sleeping
  loops with reduced motion honoured (07), two fixed clocks: 700 ms ease-out for discrete
  changes, a spring k 100 c 18 m 1 for pointer tracking (08).
- **shadcnstudio illustrations**, a stacked-card size set and an isometric UI illustration set
  (orange two-tone): the depth reference: two or three face greys, a soft ground shadow, one
  accent, light fills on a few parts only.
- **A healthcare SaaS set** (sheet stacks, construction lines, a `40% less` dimension, mono
  bracket labels, four-step strips): the see-through and construction-line reference.
- **Tailark expandable features**: list item ↔ figure part, both ways, with the description
  unfolding; the interaction pattern of the layer pile.
- **shadcnstudio Beam**: animated connectors (a dot or gradient travelling a path); a later
  `flow` hover kind on connectors, not part of the contract now.
- An AI-stack isometric poster in saturated blue with labelled tabs: the stack-with-labels
  composition, not the colouring.

## Two deliberate departures from Hairline

Hairline's rule 04 is "the stroke is the only highlight: no fills, glows, shadows, gradients"
and rule 10 is "no words inside the figure". Atlas figures **do** carry labels, a wash on the
subject, two face greys and a ground shadow. The standard says so explicitly, so a session
that knows Hairline does not "correct" Atlas figures back to pure line. Everything else of
Hairline's construction and motion rules is adopted.

## Rules (the standard, as drawn on the sample page)

**Construction**

- A solid is a rounded prism: two rounded rings (top and base), a silhouette, and one dim
  crease inset from the top edge; vertical corners are never drawn. Sheets use a 2.5-unit
  corner, slabs 6.
- Faces: top `--paper`; the right face `--shade`, the left face `--shade-2` (one step
  darker); faces are see-through at 82 % so a stack reads as one object.
- Hidden edges are drawn, dashed (`2 3`), behind the faces: the back of every ring, the back
  edges of a prism.
- Ground shadow: a radial-gradient ellipse under the plan (22 % at the centre to 0 at the
  rim, in `--shadow`), drawn before the solid. A gradient, not a filter, so the upload rules
  accept it without `filter` elements.
- Construction guides are a primitive: dotted verticals (`1.5 3.5`) at the plan's corners,
  a dashed footprint on the ground, a dashed bounding box, and a dimension line (arrowheads,
  a mono label such as `40% less`).
- Strokes: 1 px hairline, 1.5 px for the accent only; `vector-effect: non-scaling-stroke`.
- Camera: true isometric (30°); flat figures orthographic. `+x` runs down-right, `+y`
  down-left, `+z` up; a hexagon prism has a vertex toward the viewer.

**Colour**

- Tokens only: `--ink`, `--ink-faint`, `--paper`, `--wash`, `--shade`, `--shade-2`,
  `--shadow`, `--accent`, `--accent-2`. The contract's token list (DG-170) gains `shade`,
  `shade-2` and `shadow`.
- Grey ink on paper; organization green `--accent` for the subject, teal `--accent-2` second; navy
  only as a band or page ground, where the same tokens draw the figure in white.
- One subject per figure carries the accent: a sparkline, a check, a mark, a dimension.

**Emphasis (hover and story)**

- A lit part gets: its silhouette in `--accent` at 1.5 px, a faint wash on its top face only
  (45 % of `--wash` over `--paper`), a 2.5 px accent dot at its front corner, and its leader
  solid in `--accent`. Side faces, props and neighbours do not change. Never a whole object
  filled.
- Hover kinds: `lift` (6–10 px along the declared axis, the shadow unchanged), `tint`
  (the rule above without the lift), `float`, `glow`; `spread` on a stack (layers move apart);
  `flow` on connectors later.
- Both ways between a list and a figure: hovering or focusing a list item lights its part and
  vice versa; one part is lit at rest so the still frame has a starting point.
- Transitions 250 ms ease on screen; none under `prefers-reduced-motion`; print draws the
  rest state.

**Type inside a figure**

- Captions in the whitepaper's uppercase tracked style (`0.12em`, 9.5 px, muted, 600);
  numbered leaders `01…05`; mono bracket labels `[ ingest · transform · govern ]` in the
  accent for the one technical annotation a figure may carry. Body font Inter.

**Sheet family**

- `sheet` (a slab 0.9 units thick), `sheet stack` (N sheets with a 0.4-unit jitter), `sheet
  content` (header dots and rule, sparkline, avatar, rules, checkboxes with one accent check,
  a corner mark), `ghost sheet` (dashed ring), `loose ring` (two offset ellipses) around a
  hero figure.
- Refinement left to the kit: the stack's front faces drawn as N hairlines rather than one
  shaded band; a proper head-and-shoulders avatar from the icon set.

## Audit rules from the third review (the organization engine figure, 2026-10-18)

A second fixture, [the organization engine anatomy](../outputs/2026-10-18-org-engine-anatomy.html)
(one stack of six layers that opens at the focused layer, the layers above lifted, the
others faded, names off the stack on leaders), produced three rule breaks the owner called
out as "to avoid at all cost". Each becomes a kit guarantee and an audit check, never an
author's duty:

1. **Paint order is the kit's job.** Every element on a layer is painted back to front by
   its plan depth (`x + y`, then `z`); the author never orders by hand. Break seen: bars
   behind a prism appended after it, drawn across its faces.
2. **Lines end on silhouettes.** A connector or leader ends on an outline, a dot or a
   silhouette vertex, never inside a solid; the audit counts loose ends and fails on any
   (Hairline's "line ends: 0"). Break seen: flow links run to a prism's centre through its
   faces.
3. **A prop is drawn in the plane it belongs to.** Content of a screen, sheet or tile lies in
   that surface (`flatBars`, `sparkline`, `cells` take the plane); only solids stand up
   (`solidBars`, `prism`, `cylinder`). There is no line-with-a-thick-stroke shortcut in the
   kit. Break seen: a bar chart on a sheet tile drawn as vertical posts.

Also read off that figure: the **opening stack** composition (closed gaps of 14 units; the
focused layer opaque and gently lit; layers above lifted by one fixed distance with the
700 ms ease-out; the others at 22 % with their annotations hidden; names on leaders to the
right, moving with their layer; a row list that focuses both ways) is a reusable asset
family, `stack-reveal`, and a story target per layer.

## Rules from the fourth review (the same figure, 2026-10-18, later)

The engine figure went through five more corrections in one sitting. Each one is a kit
guarantee; together they replace the earlier "Emphasis" and parts of "Construction" above
where they differ.

**Drawing a solid: one line per edge**

- A solid is **filled faces without strokes plus exactly one silhouette path**: the top ring,
  the two extreme verticals, the front arc of the base. No crease (the crease read as a
  double line at every size and is dropped from the standard), no vertical corner lines, no
  dashed hidden ring under an opaque face. The line-count audit fails any edge stroked twice.
- A **sheet-thin solid** (under 4 px of edge at the drawn scale) shows its top outline only;
  a base arc there reads as a double.
- **Ring orientation is the kit's**: corners run right → front → left → back; the front run is
  right → front → left. (Bug seen: the runs swapped, so the silhouette traced the hidden back
  arc and the base line of every layer was missing.)
- Strokes: hairline 0.75 px, focused silhouette 1.1 px, accent 1 px.

**Plates are opaque, always**

- Dimming a layer fades its **strokes, text and content**, never its fills. Group opacity is
  forbidden for plates: a translucent plate shows the layers behind it through the focused
  one (bug seen) and breaks occlusion.
- A stack's **base layer never fades below 60 %**: the figure keeps its footprint in both
  themes. Unfocused strength is a theme token (`--unfocused`: 0.22 light, 0.38 dark), not a
  constant.

**Focus = lift, shadow, weight; never hue**

- The focused layer's surface stays `--paper`; its silhouette goes one weight up; its side
  faces go one grey step darker; the layer above casts its outline onto it (three nested
  steps, offset toward the viewer, no filter). No tint on the surface, no accent on the
  outline, no accent on the text, no marker dot (the corner dot of the earlier rule is
  withdrawn).
- Hue is reserved for the **subject elements** of the focused layer, as a light wash with a
  thin accent outline (`.subject`): a selected cell, the one bar, the sparkline, a key
  column, the `LOAD`/`STORE` lines. Unfocused layers show no accent at all. Mono annotations
  are muted; at most one `key` tag per layer in the accent.

**Opening a stack**

- The open distance is **computed from the layer's depth** (`d × scale`, plus the closed
  gap) so lifted layers clear the focused layer's back corner; it is never a chosen number.
- The list reads in the stack's order, top layer first; the top layer is focused at rest.

**Props**

- A prop is drawn in the plane it belongs to (`flatBars`, `cells`, `sparkline` on a surface;
  `solidBars`, `prism`, `cylinder` standing). Labels sit beside a box, never across its edge.

## What the sample does not settle

- The isometric prop shapes (cloud, hexagon prism, screen card) are first drafts; the kit's
  versions go through the audits and the contact sheet.
- Whether `spread` is its own hover kind or `lift` applied to a group.
- The exact face opacity and shadow strength in the dark theme (the sample uses 8 % white
  for `--shade` and 25 % black for `--shade-2` on navy).

# Citations

- [Sample figures page](../outputs/2026-10-18-sample-figures.html) and [the organization engine anatomy](../outputs/2026-10-18-org-engine-anatomy.html) (the fixtures).
- [Concept output](../outputs/2026-10-18-illustration-assets-concept.md) and [reference figures](2026-10-18-reference-figures.md).
- [DG-170](../../../Roadmap/completed/DG-170-illustration-asset-contract/item.md), [DG-171](../../../Roadmap/completed/DG-171-illustration-authoring-skill-kit/item.md), [DG-173](../../../Roadmap/completed/DG-173-illustration-hover-story-runtime/item.md).
- The upload rules the shadow and tokens must pass: [asset-validation.mjs](../../../../server/managed/asset-validation.mjs).
