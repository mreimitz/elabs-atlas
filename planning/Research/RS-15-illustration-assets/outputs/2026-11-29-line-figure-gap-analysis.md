---
type: "Research Output"
title: "Line figures: what Atlas lacks in skill, kit, contract and runtime"
description: "Gap analysis between the current Atlas illustration stack and the owner's line-figure reference of 2026-11-29: what already exists and must not be rebuilt, what is missing in the look, the engine, the runtime, the contract and the authoring skill, and what the reference cannot do that Atlas must keep."
tags: ["research", "RS-15", "output"]
timestamp: "2026-11-29T16:45:00Z"
status: "review"
---

# Line figures: what Atlas lacks

Read the [direction and evidence note](../notes/2026-11-29-line-figure-direction-and-evidence.md) first. "The reference" is the owner-supplied skill and engine described there.

## Summary

Atlas is not short of geometry. The kit already builds rounded boxes, cylinders, frustums, extrusions and pipes, outlines only silhouettes and creases, and sorts by depth. The [spike](2026-11-29-line-look-spike.mjs) proves it: the reference's subject drawn through the unchanged kit, with zero audit findings.

What Atlas lacks is, in order of size:

1. **A live figure.** The kit projects once into a still SVG. Nothing in Atlas holds a 3D model at view time, so nothing can be turned, assembled or posed.
2. **A declarative model of an object.** A figure today is either builder code in a repository checkout or one of six fixed recipes through hosted MCP. There is no data format for "these solids, mounted like this, with this hero".
3. **The look's rules.** One line width, tone hierarchy, ground-coloured faces, a crease ring, a fitted plate. Each is a small kit or standard change.
4. **The skill's first half.** Choosing the object, the hero and its one move before drawing.

## What exists and stays

| Area | Exists now | Evidence |
| --- | --- | --- |
| Solids | `boxSolid` (rounded), `cylinderSolid`, `frustumSolid`, `extrudeSolid`; face tones overridable per solid; outline token and weight per solid | [kit solids](../../../../src/illustration/kit/solid.mjs) |
| Hidden lines | Faces filled and painted back to front; parts depth-sorted by world box | same file, `orderSolids`; [scene](../../../../src/illustration/kit/scene.mjs) |
| Named parts | `data-part`, roles, hover kinds, slots, sidecar, per-part documentation | [illustration standard](../../../../docs/illustration-standard.md) |
| Safety | Closed SVG contract, no script, byte and element caps, an audit | [SVG contract](../../../../server/managed/svg-contract.mjs) |
| Theme | Tokens resolved from the theme on screen and in print | [screen tokens](../../../../src/illustration/inline/tokens.ts) |
| Motion | Per-part `draw`, `flow`, `pulse`; reveal and step playback; reduced motion and print rest state | [runtime](../../../../docs/illustration-runtime.md) |
| Hosted build | `illustration_build`, `illustration_validate`, `illustration_preview` on a closed input | [authoring contract](../../../../src/illustration/authoring/contract.mjs) |

The reference has none of the governance in the lower five rows. Its vector export is a flat list of paths with literal colours and no part identity, so it could not be saved as an Atlas asset as it stands.

## Gap 1: the look

| Rule of the line look | Atlas today | Change needed |
| --- | --- | --- |
| Every face filled with the ground colour | Top `paper`, left `wash`, right `shade` by default | None in the kit (`faces` already overrides). A profile sets it as the default. |
| One line width, about 1 px | Three weights; outlines default to 1.5 | A profile default of 1; an audit rule for the profile. |
| Four line tones plus one accent | Two line tones (`ink`, `ink-faint`) | Two more tokens in the closed list, with theme roles. |
| A second line at 0.5 px | Thinnest weight 0.75 | Decide: keep 0.75 (no contract change) or admit 0.5. |
| One crease ring inside each top edge | Dropped on 2026-10-18; possible today only as a face detail | A solid option that draws it in the solid's own depth order, and owner review. |
| 2:1 view (elevation 30 degrees) | 30 degree isometric (elevation 35.26 degrees) | A second camera in the kit. |
| Object fills 60 to 75 % of a 5:4 plate | viewBox is the content bounds plus 16 px; with the floor grid the hero is small | A plate fit in `render` for the profile; no floor grid by default. |
| No text, no floating cards, no leader | The house style has all three | A profile rule and an audit rule. |
| Smooth curves at any size | Circles in face details have 24 segments, rounded detail corners 4 per corner; facets show at 2 times | Emit elliptical arcs for circles and rounded corners. |

The last row was found by the spike, not by reading: see the crease on the lid and on the base plate in [the capture](2026-11-29-line-look-spike.png). The same change would cut the spike's 50 KB considerably, because every curve is a polyline today.

## Gap 2: the engine and the runtime

| Reference behaviour | Atlas today | Kind of gap |
| --- | --- | --- |
| The model is redrawn each frame | Projected once at build time | No view-time model, no view-time renderer |
| Turn within limits, spring back | None | Camera state, per-frame projection and ordering |
| Zoom toward the pointer, lines stay 1 px | Canvas zoom only; strokes are non-scaling already | Small, once a figure owns its view |
| Parts assemble along their mounting normal | `draw` on strokes; reveal in at most 8 steps of 2 parts; no part travel | A new intro kind, driven by model data |
| One hero part poses on hover and click, on a spring or a tween | Whole-part `lift` of 6 px, `tint`, `glow`, `float` | Declared states and transitions per part |
| Action event to the host | None | Small; needs a host contract |
| Scrub by a progress value | Story steps hold a highlight on parts | A progress input on the figure |
| Deterministic seek and a still per frame | The still frame is the asset | Falls out of a declarative model |
| Styles chosen at render time | One look, colours baked as token fallbacks | A style input on the figure; shader styles need a GPU path |
| Many figures on one page share one context | Each inline SVG is independent | Only relevant on a GPU path |

The fixed view direction is written into the kit: `VIEW = [1, 1, 1]` in [the solid module](../../../../src/illustration/kit/solid.mjs), with `orientation` and `facesViewer` built on it, and `project` in [the camera](../../../../src/illustration/kit/camera.mjs) has no azimuth or elevation. A live figure needs that generalised, whichever renderer draws it.

## Gap 3: the contract

- **No model format.** The illustration file has three bodies: placed `elements`, a `scene`, or a free `svg`. None describes solids, mounting or states. The reference describes a figure as JavaScript, which Atlas refuses in every asset and every hosted build input.
- **Hosted authoring cannot model a new object.** The closed build input offers six recipes (`processor`, `cartridge`, `socket-bank`, `dashboard`, `storage`, `carrier`) and at most 12 top-level parts. A compass, a safe or a scale cannot be expressed at all. See [recipes](../../../../src/illustration/authoring/recipes-v1.mjs).
- **Token list.** Seven tokens, two of them line tones. The list is closed in several places that must change together (see the look profile output).

## Gap 4: the skill

| Reference skill | Atlas skill | Gap |
| --- | --- | --- |
| Starts with what the figure sits beside and three object concepts; one is picked before drawing | Starts with a semantic pattern and one of six archetypes | No concept step for an object figure |
| A reference on choosing an object for a message | "Draw the subject directly, never as a metaphor" in the repository workflow; "do not turn every logical service into fictional hardware" in technical assemblies | The current rules are right for explanations and forbid the object figure |
| One hero part, named with its move, hover and click before building | One accent per figure; no notion of a move | No hero rule |
| An assembly table planned from how the real thing is put together, with patterns by object type | None | No assembly planning |
| Restraint: few solids, no small detail, one line where two would crowd | Recipes with nine fins and sixteen contacts on one processor | Opposite advice, with no rule for which applies when |
| Frozen frames at the start, middle and end of each move, every style, both themes | Audit, then light and dark captures at two widths | No frames of motion |
| The look rules are in the skill body | The canonical skill body is procedure (tools, versions, revisions); craft sits in a repository-only reference | An MCP-only client gets little craft guidance |

See the [canonical skill](../../../../mcp/skills/atlas-illustrations/SKILL.md), [repository authoring](../../../../mcp/skills/atlas-illustrations/references/repository-authoring.md) and [technical assemblies](../../../../mcp/skills/atlas-illustrations/references/technical-assemblies.md).

## What the reference cannot do, and Atlas must keep

- **More than one object.** No scenes, no connectors between objects, no architectures. The archetypes and the technical illustrations stay as they are; the object figure is a third family, not a replacement.
- **Words.** No labels or leaders. Atlas's per-part titles and documentation in the hover card, and the keyboard walk through parts, have no counterpart there.
- **A static-first contract.** Its still is a by-product. Atlas publishes to print, PDF, slides and script-free story pages, where the still is the figure.
- **Theme binding.** It takes one brand colour and derives tones from it. Atlas resolves every role from a theme.
- **Determinism.** Its capture depends on a GPU path. Atlas builds are byte-identical for the same input.

## Open questions this analysis does not settle

- The crease: the owner decided on 2026-11-29 that it returns for line figures. How it reads at small sizes is still checked on the contact sheet.
- The hero: decided on 2026-11-29 as an accent line by default, with the dark line and the solid accent part selectable. Which theme colour feeds the accent role (the current accent or the first chart colour of the 2026-11-01 direction) belongs to the theme item.
- The engine: decided on 2026-11-29. The shader styles are wanted, so a GPU path is required, and the reference engine is bundled. See the engine concept output.

# Citations

- [Direction and evidence note](../notes/2026-11-29-line-figure-direction-and-evidence.md)
- [Line look profile](2026-11-29-line-look-profile.md)
- [Live figure engine concept](2026-11-29-live-figure-engine-concept.md)
- [Object figure skill redesign](2026-11-29-object-figure-skill-redesign.md)
- [Delivery proposal](2026-11-29-line-figure-delivery-proposal.md)
- [Technical illustration system concept, 2026-11-01](2026-11-01-technical-illustration-system-concept.md)
- [Illustration standard](../../../../docs/illustration-standard.md)
- [Illustration runtime](../../../../docs/illustration-runtime.md)
