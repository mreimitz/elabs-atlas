# Illustration standard

The look every Atlas illustration asset shares: flat line art or isometric solids on a small set of colour tokens, three stroke weights (four in the line profile, below) and one grid. The upload validator ([server/managed/asset-validation.mjs](../server/managed/asset-validation.mjs)) enforces the file contract; the authoring kit and its audits ([.claude/skills/atlas-illustration](../.claude/skills/atlas-illustration/SKILL.md)) enforce the rest of this standard. Research and the decision record: [RS-15](../planning/Research/RS-15-illustration-assets/topic.md); delivery: [DG-171](../planning/Roadmap/completed/DG-171-illustration-authoring-skill-kit/item.md); the solid isometric style: [DG-182](../planning/Roadmap/completed/DG-182-solid-isometric-illustrations/item.md).

Status: the kit, the audits and the twenty-four fixtures implement this standard (three of them, `line-*`, in the line profile). Atlas paints the tokens per theme and in print and plays hover and story parts ([illustration runtime](illustration-runtime.md)); the illustration diagram kind draws figures in this standard, flat and isometric ([dialect v2, sections 14 and 15](dialect-v2.md#14-the-illustration-kind-dg-174)).

## Colour tokens

An asset names colour only as `var(--<token>, <light hex>)`, `none` or `url(#id)` of its own pattern or marker. The fallback is always the light value as sRGB hex, so the file reads correctly where nothing defines the tokens. No other colour and no gradient. Opacity is allowed only inside the decorative floor grid (role `decor`, below); the kit's audit refuses it anywhere else.

| Token       | Meaning                                           | Default light and print | Default dark |
| ----------- | ------------------------------------------------- | ----------------------- | ------------ |
| `ink`       | Outlines, connectors, label text                  | `#414853`               | `#EDEFF1`    |
| `ink-faint` | Dotted texture, the floor grid                    | `#9CA1A5`               | `#A1A5AB`    |
| `paper`     | Top faces and card fills; the page colour         | `#FFFFFF`               | `#15191E`    |
| `wash`      | Left faces and quiet fills                        | `#F0F2F4`               | `#25292F`    |
| `shade`     | Right faces (the side in shadow)                  | `#D6D7DA`               | `#23272C`    |
| `accent`    | The one emphasised part or path in a figure       | `#4F5A00`               | `#D0E268`    |
| `accent-2`  | A second emphasis, used sparingly beside `accent` | `#006696`               | `#4EB8F4`    |

A line figure (profile `atlas-line/1`, below) may also paint with four line tones; any other figure that names one is refused by the audits. The hosted validator accepts all eleven tokens.

| Token         | Meaning                                                | Default light and print | Default dark |
| ------------- | ------------------------------------------------------ | ----------------------- | ------------ |
| `ink-edge`    | A line figure's outlines (its silhouette and creases)  | `#5F646A`               | `#A1A5AB`    |
| `ink-mid`     | An inner line or crease                                | `#8C8F94`               | `#6A6F77`    |
| `ink-mark`    | A flat mark or dashed guide on a face                  | `#A8ABAF`               | `#51565C`    |
| `accent-side` | The side faces of a solid accent hero, one step darker | computed from `accent`  | computed     |

The three `ink-*` tones are theme roles like the seven (a theme's `illustration` roles, else the screen tokens `muted-foreground`, `border-strong` and `rule-strong`); a hosted line build writes the theme's values as their fallbacks. `accent-side` is never written by a theme: it is `accent` mixed with black in OKLab (`color-mix(in oklab, var(--accent) 85%, black)`), so it follows whatever accent is in use.

The owner approved the seven tokens on 2026-10-18 and added `shade` on 2026-10-20 (DG-182). The hex values are not fixed: since toolkit 1.1.0 (DG-358) a file's fallback colours are the `illustration` roles of the theme in use, written as six-digit hex ([src/themes/drawing-palette.mjs](../src/themes/drawing-palette.mjs)). Every Atlas caller passes them: the hosted build service (and through it the MCP build tools), the command-line author (`--palette`), the skill kit's icon conversion, and the screen and print fallbacks. The table shows the defaults a build without a palette writes, which are the neutral default component theme's colours; an organization pack whose theme names hex roles gets exactly those values in its files. On a page the theme paints every token directly; the fallback matters only where nothing defines the tokens. The kit's print capture uses the light values.

## Strokes, grid and corners

- Exactly three stroke weights in the shaded profiles, four in the line profile: **0.5 px** (thin, the line profile only: its crease ring and its flat marks), **0.75 px** (detail: lines drawn onto a face, and the seam between a face and its neighbour), **1 px** (hairline: texture, leaders, secondary edges, the floor grid) and **1.5 px** (emphasis: outlines, connectors). Every stroked shape carries `vector-effect="non-scaling-stroke"`, so the weight holds at any display size. Line joins and caps are round.
- An 8 px grid for flat positions and sizes; corner radius 4 px; at least 4 px clear space between parts that do not nest.
- No shadows: a solid's right face in `shade` is its only darkness. No gradients, filters, blur or images inside an illustration.

## Cameras

- **Flat** places parts at `[x, y]` pixels on the 8 px grid.
- **Camera and projection.** The sidecar's `projection` names the space the parts live in: `flat` (the page) or `iso` (3D world boxes in cells, whatever the camera). The sidecar's `camera` records how that space was drawn. `iso` records `{kind: "iso", cell, level, angle: 30}`. Every other 3D camera is orthographic and records `{kind, cell, level, angle, azimuth, elevation}`: its kind (`dimetric` or `orthographic`), the cell and level sizes, `angle` the screen angle of the x ground axis below the horizontal (degrees, two decimals) and the azimuth and elevation (degrees) it was made with. The 2:1 `dimetric` camera is azimuth 45°, elevation 30°, angle 26.57 (two across for one down); it sees the same three faces as `iso`. A flat figure records `{kind: "flat", grid}`.
- **Isometric** uses a 30° projection: screen `x = (x - y)·cos 30°`, screen `y = (x + y)·0.5 - z`. Positions are `[col, row, level]` cells, a cell 32 px across and a level 16 px high. Every face takes its tone from the way it faces: tops `paper`, faces turned to the left `wash`, faces turned to the right `shade`. Outlines are drawn only on a solid's silhouette and its creases (where two faces meet at an angle); a curved surface shows no seams. Parts are drawn back to front by their world boxes, inside a group too.

## The line profile (`atlas-line/1`, DG-471)

A versioned second look on the same kit, recorded in the sidecar's `authoring.themeProfile` and its `line` record; the file itself carries no profile marker. It draws the same solids as a fine line figure:

- Faces are filled `paper` (the ground), not toned by the way they face. One outline of **1 px** in `ink-edge` draws each solid's silhouette and creases; a **0.5 px** crease ring and flat marks on a face use the thin weight (`ink-mid`, `ink-mark`); the seam between a solid's own faces keeps 0.75 px in the face's fill.
- Exactly **one hero**, the part in the `accent` slot, drawn one of three ways (`line.hero`): `accent-line` (the default, its outline in `accent`), `dark-line` (its outline in `ink`) or `solid-accent` (its tops filled `accent`, its sides `accent-side`, outlined in `accent-side`). Under `solid-accent` the audits refuse a top face that lies below the edge it shares with a side face.
- The figure sits centred on a **5:4 plate**, its bounds taking 0.7 of the plate's width (0.6 to 0.75 allowed). More than 16 solids needs `dense: true`. No labels, text, charts, wash or shade decor: a line figure is wordless.
- Hosted builds (`illustration_build`, tool contract 4.15.0) take `themeProfile: "atlas-line/1"` with `hero` and `dense`; the emphasised recipe is the hero, and the `dashboard` recipe is refused ([illustration authoring](illustration-authoring.md)).
- **Known limit (owner decision 2026-11-29).** On an ordinary-resolution screen (device pixel ratio 1) the 0.5 px lines are anti-aliased and read lighter than their target contrast; they meet it at device pixel ratio 2. This is accepted, not a defect to fix in the file.
- **Plain print.** In the plain print design a line figure prints its accent one fixed step darker: `color-mix(in oklab, <accent> 60%, black)`, so the hero line reaches at least 4.5:1 on the white print paper. A theme that writes its own `#hex` accent below 4.5:1 on that paper (a translucent one measured composited on it) takes the same mix; one that already meets 4.5:1 keeps its value. The whitepaper design, the screen and every other profile keep their colours.

## Shapes

- **Solids** (isometric): boxes and rounded boxes, cylinders and disc stacks, cones, hexagons, any outline raised (extrusion), pipes whose legs run along one axis, and upright panels. A **slab** is a box 8 px thick; a textured slab carries the dotted surface.
- **Face details**: text lines, bar and line charts, grilles, ports, a status light, a screen and icons are drawn onto a solid's face in the face's own frame, at the 0.75 px detail weight. They make an object readable without a label.
- **Floor grid**: dashed `ink-faint` hairlines on the isometric floor, fading in three bands (opacity 0.7, 0.4 and 0.15) from the centre outwards. It is the one decorative layer (role `decor`): no hover, drawn behind everything, never a keyboard stop.
- **Dotted texture**: dots on an 8 px pitch, drawn as zero-length 1.5 px `ink-faint` strokes with round caps, placed only inside the face (no mask or clip path).
- **Arrowheads**: a filled triangle 8 px long and 7 px wide (11 px for a double line) in the connector's colour; double connectors are two lines 2 px apart. Connectors route orthogonally and end on another part.
- Icons come from the active pack's generic icon set and are recoloured to tokens; an icon that uses text, `use`, a mask or a clip path is refused.

## Scene composition (isometric)

The house style for an isometric figure (owner decisions of 2026-10-20, DG-182): one hero object carries the idea and holds the figure's single accent; one to three floating cards (panels raised above the scene) carry the secondary story; labels are optional; the faded floor grid lies behind; and the whole scene floats gently as one group. Objects stand straight on the grid: a plinth (a low rounded base) is drawn only when asked for, never by default.

## Labels and leaders

- Typography: the theme's body stack `'Source Sans 3', 'Source Sans Pro', Inter, Arial, sans-serif`, 12 px for labels, 10 px for small captions, weight 600 only for the figure's subject. Labels are `ink` on no fill, never outlined, and never cross another part's lines or text.
- A **leader** starts with a dot of radius 2 px on its part, runs to one elbow, ends in a 16 px horizontal tail, and its text starts 6 px beyond the tail. Every leader dot and every arrow tip touches a part.

## Parts and file contract

- The root is `<svg>` with a `viewBox` (the content bounds plus 16 px), `role="img"`, an `aria-label` and a first-child `<title>`. Every top-level child is a part: a `<g>` with `data-part` (a unique id, a letter then up to 63 letters, digits, `_` or `-`) and `data-role` (`slab`, `prop`, `label`, `connector`, `group` or `decor`, the decorative floor grid). A group's children are parts.
- Optional part attributes: `data-hover` (`lift`, `tint`, `glow`, `float` or `none`), `data-axis` (`x`, `y` or `z`, the direction a lift or float moves) and `data-slot` (`label`, `icon` or `accent`: a place Atlas may fill or recolour) and `data-motion` (`draw`, `flow` and `pulse`, space separated: the strokes draw on at load, dashes run along the line, a soft light; Atlas stops all motion under reduced motion and in print; DG-183).
- Caps: 256 KiB and 4,000 elements per file. The upload validator's own rules (no script, no external reference, no event attribute) apply as to any SVG.

## Motion contract (DG-237)

Motion never carries meaning: it only reveals what the still frame already shows.

- **Modes**: `none` (the default), `reveal` (parts draw on in steps), `step` (parts follow the story's steps) and `loop` (a live thing flows or pulses and repeats).
- **One clock**: fast 160 ms (a hover or a tint), step 480 ms (one step of a reveal or story), hold 720 ms (the pause on a finished frame). No figure sets its own timing. A sequence has at most **8 steps** and **2 items per step**.
- **The static frame is always complete.** The SVG as authored shows every part: no `display: none`, `visibility: hidden`, zero opacity, half-drawn dash offset or empty part. Motion is added by Atlas on top of that frame, and under reduced motion and in print Atlas shows the frame and plays nothing.
- **Mapping (what the kit records and the audit enforces)**: `reveal` and `step` are written in the sidecar as `motion: { mode, clock, steps }`, `steps` being part ids per step; the audit checks that record. The step sequence lives in the sidecar only, and per-part `data-motion` (`draw`, `flow`, `pulse`) stays exactly as it is, so the upload validator's closed `data-*` set is unchanged. In a `reveal`, every named part must carry `data-motion="draw"` (audited). `loop` uses `flow` and `pulse` on one or two parts and records no steps. Not built yet: runtime playback of `reveal` and `step` (a live figure's own intro and hero motion, below, is separate and does not read the sidecar `motion`). The existing runtime plays per-part `draw`, `flow` and `pulse` only and does not read the sidecar `motion`, so the still frame is what Atlas shows for the sequence today. Authoring rule, not yet audited: in a `step` sequence, story step i should target the parts of motion step i.
- **The spring (live figures)**: the one physical clock beside the three durations, used only by a live figure's hero. A part with `clock: spring` in its figure model moves between its states on the reference engine's spring (stiffness 100, damping 18), which has no fixed length; a part with `clock: tween` moves on the tween, which is the motion contract's 720 ms hold step on the curve `cubic-bezier(.32, .72, 0, 1)`. The figure model carries no duration of its own: the only timing value it holds is a click's `hold`, 0 to 5000 ms, how long the clicked state stays before the hero goes back to its hover state (if the pointer is still on it) or to rest. Under reduced motion every state is reached at once.
- **Live modes (live figures)**: a live figure draws the figure model in the browser over its still, and its motion is of three kinds. _Intro_ (once, when the figure first comes on screen): `stack` (the parts travel in along their mounting rows and settle, the hero last), `draw` (the lines draw on) or `none`; the model names its own, a host may name another, and reduced motion forces `none`. _Hero_: hover selects a part's hover state, leave returns it to rest, click selects its click state, each on the part's tween or spring. _View_: the figure turns by drag inside fixed limits and zooms (see [illustration runtime](illustration-runtime.md#live-figures-dg-474)). Like every motion in this contract it only reveals what the still frame already shows: the still is complete, stays the fallback where nothing can draw live, and is what print shows and what a page shows before the live figure has drawn. Under reduced motion the live figure plays no intro and settles every state at once.
- **The stack's travel is not one of the steps.** The `stack` intro moves each part for the reference engine's own 700 ms. That is neither the timeline's 600 ms nor the 720 ms tween above, and no figure option changes it. It is recorded here so nobody reads it as part of the clock.
- **Audit**: the kit's audit refuses an unknown mode, a clock other than 160, 480 and 720 ms, more than 8 steps, more than 2 items in a step, a step naming a part that does not exist or is named twice, a `reveal` part without `draw`, a `none` or `loop` mode with steps, and any part whose static frame is hidden or empty (rule `static-frame`).

## Archetypes

Six archetypes give the same figure the same geometry whoever draws it: fan-out, hub-and-spokes, cycle ring, stacked cards, exploded stack and layered platform. Each is a function of plain inputs ([kit/archetypes.mjs](../.claude/skills/atlas-illustration/kit/archetypes.mjs)) with a reference file for its inputs, formulas, budget, checklist and anti-patterns ([references](../.claude/skills/atlas-illustration/references/selection-and-plan.md)) and a fixture; two builds from the same inputs are byte-identical.

## Sidecar metadata

Each asset `<name>.svg` has a sidecar `<name>.meta.json` (the file carries no `<metadata>`): `contract` (`"atlas-illustration/1"`), `title`, `family`, `projection` (`flat` or `iso`), `camera`, `size`, `viewBox`, `anchor` (default `centre`), `bleed`, `source`, `slots` and `hover` (part ids by slot and by hover effect), `motion` (only when the figure declares a sequence: `{mode, clock, steps}`, above) and `parts`, one entry per part in file order: `{id, role, parent?, hover?, axis?, slot?, motion?, for?, box?}`. `for` names the part a label describes; `box` is an isometric part's world box `[x0, y0, z0, x1, y1, z1]` in pixels. The sidecar lists exactly the parts the SVG holds.
