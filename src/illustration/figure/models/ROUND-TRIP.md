# Figure model round trip (DG-472 milestone 1)

Six real objects written as `atlas-figure/1` models against the draft in the RS-15 live figure engine concept (`planning/Research/RS-15-illustration-assets/outputs/2026-11-29-live-figure-engine-concept.md`, sections "Shape (draft)", "Fields" and "What the model guarantees").

**Result: all six fit version 1 as amended on 2026-11-30.** The first pass found two missing fields: flat marks on a face, and a way to name the hero family. The owner accepted both as proposed, and the draft was amended (see "The two amendments" below). The crate, the gauge and the keypad were then rewritten against the amended draft.

## Verdict per model

| Model                                 | Object                                                                           | Parts | Solids | Marks                | Fits v1                       |
| ------------------------------------- | -------------------------------------------------------------------------------- | ----- | ------ | -------------------- | ----------------------------- |
| `line-compute-store.figure.yaml`      | Line look fixture: compute block and three-disc store with a lid                 | 5     | 12     | 0                    | **Yes**                       |
| `line-crate.figure.yaml`              | Line look fixture: crate with a lift-off lid                                     | 5     | 10     | 1 (the label plate)  | **Yes**, with `marks`         |
| `line-gauge.figure.yaml`              | Line look fixture: gauge with a pointer                                          | 6     | 8      | 11 (the scale ticks) | **Yes**, with `marks`         |
| `hinged-lid-case.figure.yaml`         | Container with a hinged lid                                                      | 5     | 9      | 0                    | **Yes**                       |
| `turning-dial-instrument.figure.yaml` | Instrument with a turning part (a selector knob turning about a horizontal axis) | 5     | 9      | 0                    | **Yes**                       |
| `key-family-device.figure.yaml`       | Device with a family of keys (six identical keys)                                | 9     | 9      | 0                    | **Yes**, with the hero family |

## How the models were checked

- The figure model validator (`src/illustration/figure/model.mjs`, milestone 2, the commit after this one) accepts all six with zero findings (`scripts/tests/illustration-figure-model.test.mjs`).
- A geometry check for the three fixture models, run once with plain `node` and not committed: each model solid's box (repeats expanded, axis mapping applied) against the box of the solid the fixture's own builder makes (`.claude/skills/atlas-illustration/fixtures/line-*.mjs`, divided by its 2.4 pixels per unit). Result: all 16 parts of the three fixtures match within 0.05 units (circles are polygons in the kit). The creases were checked by reading: every creased solid in the fixtures carries the 2.6 inset in the model, and no other solid has one. The gauge's ticks and the crate's label plate were computed from the fixtures' own decal formulas (face pixels from the face's back top corner, divided by 2.4, moved into the face's plane).

## The two amendments (owner decision 2026-11-30)

1. **`parts[].solids[].marks`**: flat marks on one face of a solid, drawn thin in the mark tone. Each mark has a `face` (`up`, `front`, `side`) and one shape (`line`, `rrect` with `r`, `circle` with `at`), in model units in the face's plane. At most 32 per figure, each inside its face, not on a repeat, never text. It was needed by the crate's label plate and the gauge's ticks. A thin solid is no substitute: the gauge fixture replaced a one-unit dial with marks because its two edges drew as a doubled ring at 320 px.
2. **`figure.hero` as a list (the hero family)**: one part id, or 2 to 12 ids whose solids are the same up to a move, with at most one family. Every member has the same `states`, `on` and `clock`, written out on each. It was needed by the keypad, whose keys each press alone. The kit's render already accepted a family of identical hero parts.

## Fields used

| Field                                         | compute-store | crate                 | gauge         | hinged lid                 | turning knob  | keypad       |
| --------------------------------------------- | ------------- | --------------------- | ------------- | -------------------------- | ------------- | ------------ |
| `figure.model`, `figure.hero`, `figure.parts` | yes           | yes                   | yes           | yes                        | yes           | yes          |
| `figure.intro`                                | `stack`       | `stack`               | `stack`       | `stack`                    | `draw`        | `stack`      |
| `parts[].id`, `parts[].solids`                | yes           | yes                   | yes           | yes                        | yes           | yes          |
| `mounts.on`                                   | yes           | yes                   | yes           | yes                        | yes           | yes          |
| `mounts.from` word                            | `up`, `side`  | `up`, `front`, `side` | `up`          | `up`, `front`              | `up`, `front` | `up`, `side` |
| `mounts.from` vector                          |               |                       |               | `[0, 0, -1]`, `[0, -1, 0]` | `[0, 0, -1]`  |              |
| `rrect` with `r`                              | yes           | yes                   | yes           | yes                        | yes           | yes          |
| `circle` with `at`                            | yes           |                       | yes           | yes                        | yes           | yes          |
| `polygon`                                     |               |                       | yes           |                            |               |              |
| `axis`                                        | `x`           |                       |               | `x`                        | `y`           | `x`          |
| `span`                                        | yes           | yes                   | yes           | yes                        | yes           | yes          |
| `crease`                                      | yes           | yes                   | yes           | yes                        | yes           | yes          |
| `marks` (`face`, `line` / `rrect`)            |               | `front`, `rrect`      | `up`, `line`  |                            |               |              |
| `figure.hero` as a family                     |               |                       |               |                            |               | yes          |
| `repeat` (`count`, `step`)                    | yes           | yes                   | yes           | yes                        | yes           | yes          |
| `tone`                                        |               |                       |               | `lo`, `mid`                | `lo`, `mid`   | `lo`, `mid`  |
| `states` with `move`                          | yes           | yes                   |               |                            |               | yes          |
| `states` with `turn`                          |               |                       | yes (about z) | yes (about x)              | yes (about y) |              |
| `on.hover`                                    | yes           | yes                   | yes           | yes                        | yes           | yes          |
| `on.click` with `hold`                        | yes           | yes                   | yes           | yes                        |               | yes          |
| `on.click` short form                         |               |                       |               |                            | yes           |              |
| `clock`                                       | `spring`      | `tween`               | `spring`      | `spring`                   | `tween`       | `tween`      |
| File `parts` map (`title`, `documentation`)   | yes           | yes                   | yes           | yes                        | yes           | yes          |

Every field in the draft's table is used by at least one model; `tone: edge` (the default) is used implicitly by every part without a tone.

## Where the draft was ambiguous, and how the models read it

1. **Footprint plane for each axis.** The draft names `u, v` without saying which world axes they are. Read as the kit does (`axisPoint` in `src/illustration/kit/solid.mjs`): axis `z` gives (x, y), axis `x` gives (y, z), axis `y` gives (x, z). The draft's own feed pipe (`at: [-6, 12]`, axis `x`) only makes sense this way: it sits at y -6, z 12.
2. **`from` words.** Read as `up` = +z, `front` = +y, `side` = +x, matching the kit's visible faces (its `left` face is +y, its `right` face +x). A "unit axis vector" is read as one of the six signed axis vectors; a slanted vector is not used and should be refused until a model needs it.
3. **`from` and placement.** Coordinates are absolute model units; `from` does not offset a part, it names the face it seats on and the direction it arrives from in the intro. The validator cannot check that the part actually touches that face; milestone 2 does not check it.
4. **One root.** "The first part has none" is read as: exactly the first part is unmounted and every later part mounts on an earlier one (one tree). The crate mounts its body on its feet, so the fixture's paint order and the mounting order agree.
5. **Crease on a repeat.** The Fields table says the crease is "omitted on repeats by rule", but the draft's own example gives the store's repeated discs `crease: 2`. The line fixture draws them without one (the dense rule). Read as: a solid with `repeat` may not carry `crease` (a validation error, not a silent drop). The amended draft's example has lost that `crease: 2`.
6. **Crease insets.** The draft example carries the spike's insets (2.2, 1.4, 2, 2.6); the line look fixture uses 2.6 throughout because 1.4 fell under the profile's floor. The compute-store model uses the fixture's 2.6; the keypad's and the dial's bodies use 2.5 since milestone 3, because the deriver refuses 2.6 there as above 2.5 % of the drawn width. The draft example still carries the spike's numbers (the amendment left them); the validator accepts both.
7. **Crease on a solid along x or y.** Milestone 1 read "from the top edge" as the edge of the extrusion's end face, so the knob's crease rang its front cap. Milestone 3 found that the line look rings only an upright solid's top, and the kit has no end-cap crease; the lead decided not to add one (and not to reopen DG-471). So a crease on a solid along `x` or `y` is now refused by the validator at that solid's `crease` field, and the knob has lost its crease (see "Model changes in milestone 3").
8. **`r` on `rrect`.** Read as optional, default 0 (a sharp box). Every model writes it.
9. **`repeat.step`.** Read as a world move `[dx, dy, dz]`, whatever the solid's axis (the draft's two examples agree with this for axis z). A repeat is one-dimensional, so the crate's four corner feet are two solids of two.
10. **`turn`.** `about` is a point in model units, `axis` one of `x`, `y`, `z`, and `degrees` follow the right-hand rule about the positive axis (positive turns counter-clockwise seen from that axis's positive end). When a state has both `move` and `turn`, the turn is read as applied first, then the move; no model uses both.
11. **`on.click` without `hold`.** The draft shows only the `{ to, hold }` form. Read as: `click: <state>` is allowed and keeps that state until the pointer leaves (leave always returns to rest); `{ to, hold }` returns after `hold` ms. `hold` is required in the long form.
12. **`clock` and `tone` placement.** Both are part fields: `clock` on a part with states (the draft puts it on the lid), `tone` on a part that is not the hero.
13. **What moves with a state.** A state moves its own part. Whether parts mounted on the hero follow it is not said; every model keeps what must move together inside the hero part (the crate's and the case's handle, the gauge's hub, the knob's grip bar), so none depends on the answer. The reading here is that mounted parts follow; milestone 2 validates the model only and does not decide it.
14. **Hero drawing.** The crate fixture uses the dark line hero and the gauge the solid accent part. That is not a model field: the line look profile (rule 9) makes it a property of how a figure is shown. Where the author's default for a file is written is a milestone 5 question (the illustration file, outside `figure`). Milestone 5 answer (lead decision): in version 1 a file does not choose the hero drawing; the still derived from a file uses the kit's default, the accent line hero (`docs/dialect-v2.md` §16.5).
15. **Solid count above 16.** The line profile refuses more than 16 solids unless the build says `dense: true`; the model allows 80 and has no such field. None of the six models needs it (the largest has 12). Decided by the lead for milestone 2: an optional `figure.dense`, mirroring the kit's rule exactly (a boolean; `true` is required above 16 solids, repeats counted; the kit never refuses it on a smaller figure, so neither does the model).
16. **Segments and hover.** The fixtures draw discs with 72 segments and the pipe and knobs with 48, and give the hero a CSS hover lift. Neither is in the model; both are read as the deriver's choice. So a derived still is not byte-equal to the fixture's committed SVG, and milestone 3's check (twice byte-identical, zero findings) does not ask it to be.

## Settled names

- Model identifier: **`atlas-figure/1`**, kept. It follows the line look profile's `atlas-line/1` pattern (name, slash, integer version).
- Body key in the illustration file: **`figure`**, kept, beside `elements`, `scene` and `svg`.
- Field names: kept as drafted: `model`, `intro` (`stack`, `draw`, `none`), `hero`, `parts`, `id`, `mounts` (`on`, `from`: `up`, `front`, `side` or a signed unit axis vector), `solids`, `rrect` with `r`, `circle` with `at`, `polygon`, `axis`, `span`, `crease`, `repeat` (`count`, `step`), `tone` (`edge`, `mid`, `lo`), `states` (`move`; `turn` with `about`, `axis`, `degrees`), `on` (`hover`, `click`, long form `to`, `hold`), `clock` (`tween`, `spring`). Added by the amendment: `marks` with `face`, `line`, `rrect`, `r`, `circle`, `at`, and `hero` as a list. Added by the lead for milestone 2: `dense`.
- One name was weighed and kept: `on` means two things, the parent in `mounts.on` and the pointer map in a part's `on`. They sit at different depths and every validation message names the full path (`figure.parts[4].mounts.on` against `figure.parts[4].on`), so renaming one (to `pointer`, say) buys little. The owner may still prefer a rename; only the validator and these six files would have to change.
- File naming of these models: `<object>.figure.yaml`. They are ordinary illustration files (`kind: illustration`); the suffix only marks them as figure fixtures in this folder.

## Choices the validator makes where the draft is silent (milestone 2)

`src/illustration/figure/model.mjs` enforces every bound in the amended Fields table. Where the draft says nothing, it chooses the stricter reading, which can be loosened later without breaking a file:

- **Paths** start at the body, `figure.parts[2].mounts.on`, so they never collide with the file's own `parts` map.
- **Required:** `model`, `intro`, `hero`, `parts`; per part `id` and `solids`, and `mounts` on every part but the first; per solid `span` and one footprint; `at` with a circle; `clock` on a part with states; `to` and `hold` in the long click form. A part without states may not have `on` or `clock`. A hero without states is a valid still.
- **Coordinates:** every coordinate, radius, move, step and turn point within plus or minus 1000 model units (the fixtures stay within 80). `turn.degrees` -360 to 360. `hold` a whole number of milliseconds.
- **Ids:** parts and states use the kit's and the audit's part id pattern (`^[A-Za-z][A-Za-z0-9_-]{0,63}$`); `rest` is not a state name.
- **`r`** on an rrect is 0 up to half the shorter side (on a solid and on a mark); a crease is above 0 and under half the shorter side of the footprint's bounding box, as the kit measures it.
- **Repeat step** may not be `[0, 0, 0]`. A state needs a `move`, a `turn` or both; `on` needs `hover`, `click` or both. Empty `states`, `marks` and `solids` lists are refused.
- **Polygon:** no two consecutive points equal, no crossing or touching between non-adjacent edges, and a non-zero area.
- **Mark inside its face:** the end cap of the extrusion (the face whose normal is the solid's axis) is the footprint itself, rounded corners included. A side face is flat only on an rrect, between its rounded corners, along the whole span. A circle or polygon solid takes marks on its end cap only. The check is exact on every face, a concave polygon cap included: a whole mark must lie in the face, its outline allowed. A line, and each edge of an rrect mark, must have both ends in the face, cross no edge of the face, and stay in the face between every two points where it meets the face's outline. A circle mark's centre must be in the face and every edge of a polygon face at least its radius away (on a rounded or round face, the circle is tested against the face shrunk by its radius). An rrect mark's rounded corners are judged as square ones, so a mark that is partly outside is never accepted, and one whose corners only fit once rounded is refused.
- **Hero family "the same up to a move":** compared in order, solid by solid, after moving the first member's solids by the difference of the two first solids' low corners. A missing `r` counts as `r: 0`, on a solid and on a mark, as a missing `axis` counts as `z`. `states`, `on` and `clock` must be exactly equal, `turn.about` included, so a family of turning parts must turn about one shared point. A family of parts that each turn about their own hinge (a row of flaps, say) cannot be written in version 1; the lead records it for the later live-figure item.
- **Dense:** an optional boolean `figure.dense`, mirroring the kit's line render (`src/illustration/kit/scene.mjs`) exactly. `true` is required above 16 solids, repeats counted. At 16 or fewer, `true` and `false` are both accepted, because the kit does not refuse them either.
- **Crease axis (milestone 3):** a crease on a solid along `x` or `y` is refused at that solid's `crease` field; the deriver keeps its own guard as well.
- **Not checked here:** whether a part is seated on the face it mounts on, the crease's share of the object width (1 to 2.5 %) and the 4 px thin-face crease rule. Those depend on the derived geometry or scale, so the deriver checks them (`src/illustration/figure/derive.mjs`, milestone 3; see below).

## Model changes in milestone 3

Deriving every model with zero derive and audit findings needed four data changes. The three fixture models are unchanged.

- **Keypad (`key-family-device`):** the body's crease 2.6 to 2.5. The deriver refused 2.6 as above the line look's 2.5 % share of the drawn object width; 2.5 is the fixture-like value nearest 2.6 that passes.
- **Dial (`turning-dial-instrument`):** the case's crease 2.6 to 2.5, for the same reason.
- **Dial knob:** the knob runs along y and loses its `crease: 2` (see reading 7).
- **Hinged case (`hinged-lid-case`):** the hinge knuckles move from `[-37, 34]` to `[-38.5, 31.5]` in (y, z), so they sit against the body's back face and just under the lid instead of reaching into both; both lid turns now turn about `[0, -38.5, 31.5]`, the knuckles' axis. The lid's front lip span moves from `[33, 41]` to `[34, 41]`, so the lid no longer reaches below its seat on the body's top. Before, the mount rule below refused both parts, and the audit's overlap rule found the knuckles inside the lid.

## Model changes in milestone 4

- **Keypad (`key-family-device`):** the six keys' span moves from `[20, 26]` to `[22, 28]`, so they rest 2 units above the body's top and a pressed key (`move: [0, 0, -2]`) touches it exactly. Before, a pressed key sank 2 units into the body; the kit painted three of the six keys before the body in the click frame, so the body covered them. The deriver now refuses a state that pushes a part into the part it mounts on (see below).

## Choices the deriver makes where the draft is silent (milestone 3)

- **A part is seated on the face it mounts on.** Along the mount direction (`from`), take the parent's outermost face: the furthest any of its solids reaches that way. The mounted part must not reach back past that face; some solid of the part must overlap, in the other two axes, a parent solid that reaches that face; and the gap between the face and the part's nearest point along the mount direction must be at most the part's own extent along it. Otherwise the deriver refuses the part at its `mounts` field and names the distance ("reaches 1 units into it past that face", "sits 4.01 units away from that face, more than its own extent of 4 units", "has no solid over that face"). The gap allowance lets a part stand a little off its face without letting it float free. Repeated solids count, each copy on its own; the comparisons allow only float rounding.
- **A state does not push a part into its parent** (lead decision, milestone 4). Each state of a mounted part is posed as the frames draw it (its move, then its turn), with the parent at rest, and only the first check applies: the posed part may not reach back past the face, where it overlaps a parent solid that reaches that face in the other two axes. The refusal names the state (`figure.parts[3].states.pressed`). A raised state may stand further off than the rest pose allows, and a part swung wholly beside its parent may reach below the face: the hinged lid, open, hangs behind the case's back face.
- **Paint order** is the kit's: its line render depth-sorts parts along the camera's view (`depthSort` in `src/illustration/kit/scene.mjs`). The deriver hands the kit its parts in id order, so the order of the model's parts changes neither an id nor a drawing; the id order decides only between parts whose drawings do not overlap on screen. That is why the crate's grip and the gauge's terminals are painted in a different order than their fixtures, which list parts in build order: those parts do not overlap any part they are reordered against, so the picture is the same.
