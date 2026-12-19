<!-- Canonical craft reference; the kit options in "In a repository checkout" require a checkout. -->

# The line look (`atlas-line/1`)

The line look is the object figure's profile: the same solids drawn as a fine line figure. Name it in the plan message ("a live figure in the line look", or "a still in the line look" for a recipe build). A figure model is always drawn in it; a recipe build asks for it by name: `themeProfile: "atlas-line/1"` (tool contract 4.15.0; check that `authoring_capabilities` advertises it). The shaded profiles (`atlas-legacy/1`, `atlas-brand/1`) stay the look of explanations and technical assemblies; they refuse every line option below, and a line figure never uses their wash and shade.

## What the profile draws

- **Faces.** Every face is filled with the ground (`paper`). A face is not toned by the way it turns, so depth comes from the outlines and from which part hides which.
- **One outline weight.** 1 px for every silhouette. No part is made important by a heavier line. The seam between a solid's own faces stays 0.75 px in the face's own fill and never shows.
- **Four line tones**, from strong to faint:

| Token         | Use                                                                                            |
| ------------- | ---------------------------------------------------------------------------------------------- |
| `ink-edge`    | The outline of every part but the hero                                                         |
| `ink-mid`     | A crease or an edge inside a part                                                              |
| `ink-mark`    | A flat mark on a face, or a dashed guide: the faintest tone                                    |
| `accent-side` | The side faces of a solid accent hero only; computed from the accent, never written by a theme |

Use these tokens by name, never a colour value. An asset outside the line profile that names one of them is refused. The `ink-*` tones follow the theme in light and dark.

- **The crease** is one ring on a solid's top: its top outline pulled in by a small distance, drawn 0.5 px thin in `ink-mid`. The inset is 1 to 2.5 % of the object's width and under half the solid's shorter top side. Repeated parts (keys, slats, fins, feet, latches) carry no crease, and neither does a solid whose shorter top side is under 4 px as drawn. The crease is a quiet second line, never a doubled outline: if it reads as one at a small size, change the inset or drop it.
- **The one thin weight.** 0.5 px is only for the crease and flat marks. No other weight appears.
- **The hero** is exactly one part (or one family of identical parts) in the accent slot, drawn one of three ways: `accent-line` (the default: its outline in `accent`), `dark-line` (its outline in `ink`, no colour anywhere: the choice for monochrome print) or `solid-accent` (accent tops, `accent-side` sides). Choose it with `hero`. The hero drawing is how the figure is shown, not what it is.
- **The plate.** The figure sits centred on a 5:4 plate that is fitted for you, its bounds taking 70 % of the plate's width (60 to 75 % is allowed). It has no background, no floor grid and no plinth: a still derived from a figure model draws only the model's own parts, and the kit refuses a floor grid that a stage added unasked. The plate is sized to the largest pose, so nothing leaves it.
- **The camera.** The line look's own camera is the 2:1 view: azimuth 45 degrees, ground axes falling at 26.57 degrees (two across for one down). It shows the same three faces as the isometric camera.
- **Wordless.** No label, leader, text, chart or screen, and no `text`, `bars`, `spark`, `grille`, `ports` or `screen` detail. Titles and documentation stay in the part documentation, where the hover card and the keyboard walk read them.

## How it is built

**Hosted, as a figure model.** A bespoke object figure is written as an `atlas-figure/1` model and built through MCP alone ([writing a figure as a model](figure-model.md)). Its still is always drawn in this profile, at the 2:1 camera, with the crease where a solid gives one and the hero in the accent line; the model has no profile, hero-drawing or plate option, and says `dense: true` itself above 16 solids. Its refusals are `bad-figure` diagnostics at the field they name.

**Hosted, from recipes.** `illustration_build` with a recipe `input` takes `themeProfile: "atlas-line/1"` and two optional fields: `hero` and `dense`. Mark exactly one recipe `emphasis: true`: that recipe is the hero, and under this profile emphasis paints nothing else. A figure of more than 16 solids needs `dense: true`. A line input that cannot hold is refused with a diagnostic and never drawn differently: `profile-option` (`hero` or `dense` under a shaded profile), `line-recipe` (the `dashboard` recipe), `line-hero` (no recipe has `emphasis`) and `line-dense` (more than 16 solids without `dense`). A recipe build offers the fixed recipes of the contract, drawn at the isometric camera and without a crease: read what the contract advertises before promising a recipe shape, and do not promise a crease or the 2:1 camera from a recipe build. For a bespoke object use the figure model.

**In a repository checkout.** A bespoke object figure is written as a figure model there too; the kit draws the whole look for figures built in code. Pass `profile: "atlas-line/1"` to `render` with the options `hero`, `fit`, `poses`, `plateWidth` and `dense`, use the `dimetric()` camera, give an upright solid `crease: <inset in world pixels>` (and `repeated: true` on repeated parts), and set `arcs: true` on a part so curves are drawn as exact arcs. The three `line-*` fixtures (`line-compute-store`, `line-crate`, `line-gauge`) show each rule at its working size. The same options outside the line profile are refused.

## The audit refuses

Under `atlas-line/1` the audit reports a finding, and a build with findings is not finished, for:

- a plate that is not 5:4, a background rectangle covering the plate, a figure outside 60 to 75 % of the plate's width, an off-centre figure, or a drawing outside its recorded bounds
- no hero, or more than one hero (a family of identical parts counts as one)
- the hero's outline in any token but its hero drawing's (`accent`, or `ink` for `dark-line`, or `accent-side` for `solid-accent`), and any accent or `accent-side` fill outside a solid accent hero's faces
- a crease on congruent (repeated) solids
- more than 16 solids without `dense`
- any stroke width other than 1 px outlines, 0.5 px thin lines and 0.75 px seams in the face's own fill
- any face fill but the ground (any `wash` or `shade`), and any label, leader or text

Fix the input, never the audit. A figure model's still is not run through this audit: the model's own checks refuse what it cannot draw (`bad-figure`, among them the crease bounds and a part that does not rest on its mount), and the preview's still and frames are what you inspect.

## Known limit

On an ordinary-resolution screen the 0.5 px lines are anti-aliased and read lighter than their target; they meet it at device pixel ratio 2 (owner decision 2026-11-29). Check a small and a large width, and say in the report that this is the known limit, not a defect. In plain print a line figure prints its accent one step darker so the hero line stays readable on white paper; other pictures keep their print colours.
