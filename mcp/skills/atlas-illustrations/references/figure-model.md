<!-- Canonical craft reference; works through hosted MCP alone, no repository checkout needed. -->

# Writing an object figure as a model

An object figure is saved as a model, not as a drawing: an illustration file whose body is `figure`, one `atlas-figure/1` model of solids, how the parts mount on one another, the hero and its states. Atlas derives the still from the model in the line look ([the line look](line-look.md)): ground-filled faces, one outline, the 2:1 camera, the fitted 5:4 plate, the crease where a solid asks for it and the hero in the accent line. The still is never written and never stored: do not write an `svg` key, a drawing or a built SVG beside the model, and do not save the still you were shown. The model is the whole figure: a file with `figure` has no `elements`, `arrows`, `scene` or `svg`.

This works through hosted MCP alone (tool contract 4.17.0). Check that `authoring_capabilities` lists the schema `atlas-figure` version `1`; `guide` (verb `write`, kind `illustration`) carries a figure example. If it is not listed, a bespoke object cannot be built through this server: say so and stop.

## From the plan to the model

The plan message, the hero and the assembly table ([the assembly table](assembly-table.md)) map onto the model one to one:

| In the plan                                | In the model                                                                                                                                             |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Assembly table, in order                   | `parts`, in the same order: the base first (it mounts on nothing), the hero last                                                                         |
| Mounts on                                  | the part's `mounts.on`: an earlier part                                                                                                                  |
| Arrives from                               | the part's `mounts.from`: `up`, `front`, `side`, or a unit axis vector such as `[0, 0, -1]` (from below)                                                 |
| The hero                                   | `hero`: its part id, or a list of 2 to 12 identical parts (a hero family)                                                                                |
| Its one move                               | the hero's `states`, and `on.click` naming the state the move ends in                                                                                    |
| Secondary detail                           | a flat mark in a solid's `marks`, or nothing                                                                                                             |
| Repeated parts (feet, slats, keys)         | one solid with `repeat`                                                                                                                                  |
| Part titles, the marked metaphor, the move | the file's `parts: { <part id>: { title, documentation } }`, beside `figure`; every model part gets a title, and the hero's documentation names its move |

## The fields

The model is data: numbers, part and state ids, words from closed lists and `true` or `false`. There is no colour, no expression, no script and no reference outside the file. An unknown field is refused at every level.

- `model: atlas-figure/1` (required).
- `intro` (required), how the figure assembles when it is first drawn live and in the assembly frames: `stack` (in the assembly frames each part arrives along its `mounts.from`, in model order, the hero last), `draw` (each part appears in place, in the same order) or `none` (every assembly frame is the still). An object figure built from its assembly table takes `stack`.
- `hero` (required): one part id, or a hero family: a list of 2 to 12 part ids that have the same solids up to a move and the same `states`, `on` and `clock`, written out on every member.
- `parts` (required): 1 to 24 parts. Each has:
  - `id`: a letter, then up to 63 letters, digits, `-` or `_`; unique in the figure.
  - `mounts: { on, from }` on every part but the first. A part mounts on an earlier part, with no cycle, and must rest on the face it arrives at: touching it, not reaching into it, and not floating further from it than its own thickness.
  - `solids`: one or more (below).
  - `tone`: `edge` (the default), `mid` or `lo`, the outline tone `ink-edge`, `ink-mid` or `ink-mark`. The hero takes no tone.
  - `states`, `on` and `clock`: only on the hero or a member of its family (see States below).
- `dense: true` when the figure has more than 16 solids (repeats counted).

A solid is one footprint extruded along an axis:

- Exactly one footprint: `rrect: [x0, y0, x1, y1]` with an optional corner radius `r`; `circle: <radius>` with its centre `at: [x, y]`; or `polygon:` of 3 to 64 points `[x, y]`.
- `axis`: `z` (the default, upright), `y` or `x`, and `span: [from, to]`, the extent along it. The world is `x` across, `y` towards the front, `z` up. The footprint lies in the plane across the axis: `(x, y)` for `z`, `(x, z)` for `y`, `(y, z)` for `x`. The faces are `up` (`+z`), `front` (`+y`) and `side` (`+x`).
- `crease`: the inset of the thin ring round an upright solid's top, in model units. Only on an axis `z` solid that does not repeat; under half the footprint's shorter side, and 1 to 2.5 % of the object's width. Give it to a few large solids, never to repeated parts.
- `marks`: flat line drawings on one face, `{ face: up | front | side, ... }` with `line: [[x, y], [x, y]]` (two different ends), an `rrect` (with `r`) or a `circle` with `at`, in that face's plane and inside it. A repeated solid carries no marks. At most 32 in the figure.
- `repeat: { count: 2..24, step: [x, y, z] }`: the solid repeated along a step that is not `[0, 0, 0]`.

Limits: at most 24 parts and 80 solids (repeats counted); every coordinate, radius, move and step within plus or minus 1000; a turn within plus or minus 360 degrees.

Not in version 1: openings and cut-outs, free curves, text on a face, more than one hero family, and any colour or style inside the model: the style and the hero drawing are the file's `display`, beside the model (Style, below). A figure that needs these is not a model yet; choose another object.

## States

A state is one named pose of the hero: `{ move: [x, y, z] }`, `{ turn: { about: [x, y, z], axis: x | y | z, degrees } }`, or both, relative to the hero at rest. `rest` is the pose every part returns to; it is not a state name.

- Only the hero, or each member of its hero family, has states: 1 to 4 per part. Its one move needs one or two (a lid that lifts a little, and off).
- `on` names which state each pointer event shows: `click: <state>`, or `click: { to: <state>, hold: <0 to 5000 ms> }`; `hover: <state>` is allowed too. A part with states needs a `clock` (`tween` or `spring`) and takes `on`; a part without states has neither.
- The click state is the hero's move, finished. The preview draws it as the `click` frame, so give the hero a click: a hero without one has no click frame to check.
- No state may push the hero into the part it mounts on: a drawer pulls out to the front, a lid lifts up, a knob turns about its own axis.

Where the figure is drawn live (on the canvas, on a published page, in a playing story and on a slide in `mode=live`), hover shows the hero's `on.hover` state, leaving returns it to rest and a click plays its move to the `on.click` state on its `clock`. On the still, where nothing draws live (print, exports, a document embed, a browser without WebGL), the hero stands at rest and `on.hover` gives it only Atlas's small hover lift. The intro, the hero's answer, turning, zoom, the keyboard walk, reduced motion and what a host may drive are in [live figures and their hosts](live-figures.md).

## Validate, preview, save

1. **Validate.** Call `illustration_validate` with `figure` (the model as JSON: the value under `figure:` in the file) and `title` (the file's title). It answers `valid` and `diagnostics`. Every refusal of the model is `bad-figure`, and its message begins with the path of the field it names, for example `figure.parts[2].mounts.on` for a mounting cycle. Fix the model at that path and validate again. A call that gives both `input` and `figure`, or a figure that is not plain JSON within the build bounds, is refused as `invalid-request` before any build starts: never send `input` and `figure` together.
2. **Preview.** Call `illustration_preview` (or `illustration_build`) with the same `figure` and `title`. It answers the still as `svg` and `sidecar`, the named frames as `frames`, and `omitted`. Check them (below) before you save. Nothing is stored and no link is made.
3. **Save.** Write the illustration file: `diagram: "2"`, `kind: illustration`, `title`, the model under `figure`, and `parts` with a title for every model part. Run `spec_validate` on it (`yaml`, `schemaVersion: "2"`), then `diagram_create` (`folderId`, `title`, `yaml`, `schemaVersion: "2"`) or `diagram_write` (`documentId`, `etag`, `expectedRevisionId`, `yaml`, `schemaVersion: "2"`) with the real permission and fresh `etag` and `expectedRevisionId`. Save the model only: never the still, never an SVG. A successful preview is not permission to save or publish.

**Style.** A figure is shown in one of five styles: `line` (the default), `accent`, `dots`, `pencil` or `walls`. The style is how the file is shown, never part of the model. To choose one, give `style` (and, for `line`, optionally `hero`: `accent-line` or `dark-line`) with `figure` to any of the three tools. The answer adds `display`; save it as the file's root `display:` beside `figure:` (only the line style keeps a `hero`). Line and accent are drawn in the answer. Dots, pencil and walls are drawn by the browser and the exports only: their answer is the line still with `styleDrawn: false` and a `note`, so check the model on that still and say the style itself was not seen. An unknown style or hero is `bad-figure` at `style` or `hero`. A document or slide embed may show the file in another style without changing it (`figurestyle`, `figurehero`; [live figures and their hosts](live-figures.md)). Choose the style with the page it sits on: `line` is the quiet default, `accent` makes the hero a solid accent part, and `dots`, `pencil` and `walls` are textures for a page that wants one; say in the plan message which you chose.

## The named frames

The preview's `frames` are keyed in this order:

| Frame         | What it shows                                                                                 | What to check                                                                                                              |
| ------------- | --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `assembly-25` | the assembly a quarter of the way through: the first parts arriving, later ones not yet drawn | the base is there first; nothing is drawn before the part it mounts on                                                     |
| `assembly-50` | half way                                                                                      | each part comes in along its `mounts.from` without passing through another                                                 |
| `assembly-75` | three quarters                                                                                | the hero is still to come, or arriving last                                                                                |
| `click`       | every part at rest and the hero (each family member) in its click state                       | the move reads as the real part's move; the hero stays on the plate and clear of the part it mounts on; nothing else moved |

An assembly frame carries `at` (0.25, 0.5 or 0.75), `time` (milliseconds into the assembly) and `parts` (each drawn part with its remaining offset); the click frame carries `parts` with each part's state. Every frame is drawn into the still's plate, so frames line up with the still and with each other. The still is the rest pose: the figure once its intro has played, before the reader touches it, and what print and exports show, and where a reader who asks for reduced motion starts.

`omitted` lists each frame that was not drawn, as `{ name, reason }`: a hero with no click has no `click` frame; a frame the figure contract refuses or over 256 KiB is left out; and when the still and every frame together would pass the 768 KiB result, whole frames are left out from the last (`click` first) with a reason beginning `size:`. An omitted frame is not a refusal: the still is valid and can be saved. Name every omitted frame in the report as not checked; for a size omission, fewer solids or marks bring it back.

## Example

A cabinet whose top drawer opens: nine solids, the carcass first, the hero drawer last with one click state.

```yaml
diagram: "2"
kind: illustration
title: A cabinet whose top drawer opens
figure:
  model: atlas-figure/1
  intro: stack
  hero: drawer
  parts:
    - id: carcass
      solids:
        - { rrect: [-50, -35, 50, 35], r: 3, span: [0, 90] }
    - id: feet
      mounts: { on: carcass, from: [0, 0, -1] }
      tone: mid
      solids:
        - rrect: [-46, -31, -38, -23]
          r: 1
          span: [-6, 0]
          repeat: { count: 2, step: [84, 0, 0] }
        - rrect: [-46, 23, -38, 31]
          r: 1
          span: [-6, 0]
          repeat: { count: 2, step: [84, 0, 0] }
    - id: top
      mounts: { on: carcass, from: up }
      solids:
        - { rrect: [-53, -38, 53, 38], r: 4, span: [90, 96], crease: 2 }
    - id: drawers
      mounts: { on: carcass, from: front }
      solids:
        # Along y on the front face: the footprint is (x, z).
        - rrect: [-44, 8, 44, 26]
          r: 2
          axis: y
          span: [35, 38]
          repeat: { count: 2, step: [0, 0, 22] }
    - id: drawer
      mounts: { on: carcass, from: front }
      solids:
        - rrect: [-44, 56, 44, 82]
          r: 2
          axis: y
          span: [35, 38]
          marks:
            - { face: front, rrect: [-14, 66, 14, 72], r: 2 }
      states:
        open: { move: [0, 24, 0] }
      on: { click: { to: open, hold: 800 } }
      clock: tween
parts:
  carcass: { title: Cabinet }
  feet: { title: Feet }
  top: { title: Top }
  drawers: { title: Drawers }
  drawer:
    title: Top drawer
    documentation: Pulls open to show what is kept. Stands for the archive the page describes.
```

Its assembly table: carcass (the base), feet from below, top from above, the lower drawers from the front, the top drawer (the hero) last from the front. The handle is a flat mark on the drawer's front face, not a solid, and the feet are one repeated solid per row.
