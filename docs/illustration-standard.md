# Illustration standard

The look every Atlas illustration asset shares: flat line art or isometric solids on a small set of colour tokens, three stroke weights and one grid. The upload validator ([server/managed/asset-validation.mjs](../server/managed/asset-validation.mjs)) enforces the file contract; the authoring kit and its audits ([.claude/skills/atlas-illustration](../.claude/skills/atlas-illustration/SKILL.md)) enforce the rest of this standard. Research and the decision record: [RS-15](../planning/Research/RS-15-illustration-assets/topic.md); delivery: [DG-171](../planning/Roadmap/completed/DG-171-illustration-authoring-skill-kit/item.md); the solid isometric style: [DG-182](../planning/Roadmap/completed/DG-182-solid-isometric-illustrations/item.md).

Status: the kit, the audits and the twenty-one fixtures implement this standard. Atlas paints the tokens per theme and in print and plays hover and story parts ([illustration runtime](illustration-runtime.md)); the illustration diagram kind draws figures in this standard, flat and isometric ([dialect v2, sections 14 and 15](dialect-v2.md#14-the-illustration-kind-dg-174)).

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

The owner approved the seven tokens on 2026-10-18 and added `shade` on 2026-10-20 (DG-182). The hex values are not fixed: since toolkit 1.1.0 (DG-358) a file's fallback colours are the `illustration` roles of the theme in use, written as six-digit hex ([src/themes/drawing-palette.mjs](../src/themes/drawing-palette.mjs)). Every Atlas caller passes them: the hosted build service (and through it the MCP build tools), the command-line author (`--palette`), the skill kit's icon conversion, and the screen and print fallbacks. The table shows the defaults a build without a palette writes, which are the neutral default component theme's colours; an organization pack whose theme names hex roles gets exactly those values in its files. On a page the theme paints every token directly; the fallback matters only where nothing defines the tokens. The kit's print capture uses the light values.

## Strokes, grid and corners

- Exactly three stroke weights: **0.75 px** (detail: lines drawn onto a face, and the seam between a face and its neighbour), **1 px** (hairline: texture, leaders, secondary edges, the floor grid) and **1.5 px** (emphasis: outlines, connectors). Every stroked shape carries `vector-effect="non-scaling-stroke"`, so the weight holds at any display size. Line joins and caps are round.
- An 8 px grid for flat positions and sizes; corner radius 4 px; at least 4 px clear space between parts that do not nest.
- No shadows: a solid's right face in `shade` is its only darkness. No gradients, filters, blur or images inside an illustration.

## Cameras

- **Flat** places parts at `[x, y]` pixels on the 8 px grid.
- **Isometric** uses a 30° projection: screen `x = (x - y)·cos 30°`, screen `y = (x + y)·0.5 - z`. Positions are `[col, row, level]` cells, a cell 32 px across and a level 16 px high. Every face takes its tone from the way it faces: tops `paper`, faces turned to the left `wash`, faces turned to the right `shade`. Outlines are drawn only on a solid's silhouette and its creases (where two faces meet at an angle); a curved surface shows no seams. Parts are drawn back to front by their world boxes, inside a group too.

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
- **Mapping (what the kit records and the audit enforces)**: `reveal` and `step` are written in the sidecar as `motion: { mode, clock, steps }`, `steps` being part ids per step; the audit checks that record. The step sequence lives in the sidecar only, and per-part `data-motion` (`draw`, `flow`, `pulse`) stays exactly as it is, so the upload validator's closed `data-*` set is unchanged. In a `reveal`, every named part must carry `data-motion="draw"` (audited). `loop` uses `flow` and `pulse` on one or two parts and records no steps. Not built yet: runtime playback of `reveal` and `step`. The existing runtime plays per-part `draw`, `flow` and `pulse` only and does not read the sidecar `motion`, so the still frame is what Atlas shows for the sequence today. Authoring rule, not yet audited: in a `step` sequence, story step i should target the parts of motion step i.
- **Audit**: the kit's audit refuses an unknown mode, a clock other than 160, 480 and 720 ms, more than 8 steps, more than 2 items in a step, a step naming a part that does not exist or is named twice, a `reveal` part without `draw`, a `none` or `loop` mode with steps, and any part whose static frame is hidden or empty (rule `static-frame`).

## Archetypes

Six archetypes give the same figure the same geometry whoever draws it: fan-out, hub-and-spokes, cycle ring, stacked cards, exploded stack and layered platform. Each is a function of plain inputs ([kit/archetypes.mjs](../.claude/skills/atlas-illustration/kit/archetypes.mjs)) with a reference file for its inputs, formulas, budget, checklist and anti-patterns ([references](../.claude/skills/atlas-illustration/references/selection-and-plan.md)) and a fixture; two builds from the same inputs are byte-identical.

## Sidecar metadata

Each asset `<name>.svg` has a sidecar `<name>.meta.json` (the file carries no `<metadata>`): `contract` (`"atlas-illustration/1"`), `title`, `family`, `projection` (`flat` or `iso`), `camera`, `size`, `viewBox`, `anchor` (default `centre`), `bleed`, `source`, `slots` and `hover` (part ids by slot and by hover effect), `motion` (only when the figure declares a sequence: `{mode, clock, steps}`, above) and `parts`, one entry per part in file order: `{id, role, parent?, hover?, axis?, slot?, motion?, for?, box?}`. `for` names the part a label describes; `box` is an isometric part's world box `[x0, y0, z0, x1, y1, z1]` in pixels. The sidecar lists exactly the parts the SVG holds.
