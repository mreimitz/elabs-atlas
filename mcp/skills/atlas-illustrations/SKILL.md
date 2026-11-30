---
name: atlas-illustrations
description: Create or refine standalone Atlas technical illustrations, isometric assemblies, wordless one-object figures and safe SVG assets with semantic parts and supported local interaction. Use for AI, analytics, database and dashboard illustrations and for an object that stands for a message; not a replacement for structured diagrams or a Story asset player.
---

# Atlas illustrations

Read the [entry skill](../atlas/SKILL.md) and [shared workflow](../atlas/references/shared-workflow.md). Preserve previously agreed subject, audience, destination and permission scope.

## Choose the family first

Name one family and say why in one sentence before anything else. An **explanation** shows a relationship (one to many, a loop, tiers) and carries labels: pick an archetype ([selection and plan](references/selection-and-plan.md)). A **technical assembly** shows how a system is built or behaves: follow [technical assemblies](references/technical-assemblies.md). An **object figure** is one wordless object that gives an idea a body beside words that already explain it (a hero image, an empty state, a section opener, a slide). If removing every word leaves the figure useless, it is an explanation or an assembly. The explanation and assembly workflows below are unchanged; an explanation brief still gets an archetype and its labels.

For an object figure send one plan message and no file: say what the figure sits beside, write three concepts (object, hero part, why, how it appears, its one move), drop any that needs a caption, recommend one, and wait for confirmation unless the work is already authorized. Choose the object ([choosing the object](references/choosing-the-object.md)), the one hero and its move ([hero and one move](references/hero-and-one-move.md)), and write the assembly as a table of order, part, what it mounts on and where it arrives from ([assembly table](references/assembly-table.md)). Keep to 8 to 12 solids, one accent on the hero, flat marks for secondary detail, no part under about 4 % of the width, no logos, products or people, and mark any metaphor in the part documentation. Draw it in the line look ([the line look](references/line-look.md)). An object figure is a still: do not promise motion, hover or click poses. The rest is in [object figures](references/object-figures.md).

## Hosted path (default)

Enable the `diagrams` group (one `tools_enable` call; the person reconnects the Atlas connection to see it). Read live `guide` (verb `write`, kind `illustration`) and the illustration section of [kinds](../atlas/references/kinds.md). Call `authoring_capabilities` to pin the build schema, recipe and theme-profile versions before building.

Inspect the input schemas of `illustration_build`, `illustration_validate` and `illustration_preview`, then supply only the closed declarative `input` object: the advertised schema/toolkit/profile versions, title, source provenance and named recipe parts. Read recipes and bounds from the current contract; never submit JavaScript, shell, arbitrary SVG, remote URLs or file paths as a build recipe.

Since contract 3.18.0 the toolkit is 1.1.0: name the toolkit version the contract advertises (an input naming 1.0.0 still builds). The built file's backup colours come from the content theme of the workspace's pack, and the sidecar lists them as `authoring.palette`; never hand-edit them.

Use `illustration_validate` for diagnostics and `illustration_preview` for the drawing. Previews are returned inline, are not retained as a public link, and are not saved assets. A successful build returns SVG, sidecar, normalized input and provenance hashes; keep them together. Capacity refusal or timeout creates no revision: reduce the input or retry once capacity is available.

Save only after the user-authorized checks: wrap the SVG as a native illustration file, preserve semantic part IDs and part documentation, run `spec_validate`, then `diagram_create` or `diagram_write` with the real permission and fresh `etag` and `expectedRevisionId`. A successful preview is not permission to publish. The standalone illustration must work before a document, slide or story references it. If a hosted tool is not listed, existing-source inspection and valid edits can continue; stop a new geometry build and report the missing capability.

## Repository checkout only

These apply only in an Atlas repository checkout; installed skill packages do not carry them. Follow `.claude/skills/atlas-illustration/SKILL.md` and its references: [repository authoring](references/repository-authoring.md), [selection and plan](references/selection-and-plan.md), [technical assemblies](references/technical-assemblies.md), [object figures](references/object-figures.md), [the line look](references/line-look.md) and the archetypes ([cycle ring](references/archetype-cycle-ring.md), [exploded stack](references/archetype-exploded-stack.md), [fan-out](references/archetype-fan-out.md), [hub and spokes](references/archetype-hub-and-spokes.md), [layered platform](references/archetype-layered-platform.md), [stacked cards](references/archetype-stacked-cards.md)). The toolkit (`scripts/illustration-author.mjs`, `src/illustration/authoring/`) builds into a **new** output directory and never overwrites an existing asset. Hosted tools use the same schema, recipes and renderer; a repository build still needs the server's validation before saving.

## Construction and craft

- Establish the technical explanation and separate real architecture from a physical metaphor. Reuse existing assets before drawing.
- Plan stable semantic part IDs, assembly structure, mounting surfaces, connection endpoints, local views and static fallback. No mandatory part-count quota; decorative fins and contacts are not extra focus targets.
- Use deterministic native solids and depth sorting. In the shaded profiles (`atlas-legacy/1`, `atlas-brand/1`), distinct top/left/right tones, real thickness, mounted detail and clean joins carry depth. Explanations and assemblies use it fully; an object figure does not use it: it takes the line look below, with the restraint rules in [object figures](references/object-figures.md) (fewer parts, secondary detail as flat marks). Avoid generic slabs with arbitrary texture, doubled outlines and fake canvas-colored holes.
- Respect the current SVG validator and palette. The opt-in `atlas-brand/1` profile maps neutral hairlines and chart-1/chart-2 emphasis through the native runtime and uses the versioned theme rounding at generation time. Verify that the server advertises this profile before using it. `atlas-legacy/1` preserves older assets and their palette. Never insert arbitrary theme variables or change a saved legacy drawing merely because the theme changed.
- An object figure is drawn in the line profile `atlas-line/1`; the shaded profiles belong to explanations and assemblies. Ground-filled faces, one 1 px outline, a 0.5 px crease on a few solids, the line tones `ink-edge`, `ink-mid`, `ink-mark` (and `accent-side` for a solid hero's sides), exactly one hero, a fitted 5:4 plate and the 2:1 camera, with no labels or text: the profile, its audit rules and how hosted and checkout builds differ are in [the line look](references/line-look.md). Ask for it with `themeProfile: "atlas-line/1"` (tool contract 4.15.0; verify the server advertises it), mark exactly one recipe `emphasis: true` as the hero, choose its drawing with `hero` (`accent-line` by default, `dark-line`, `solid-accent`), and set `dense: true` above 16 solids. `dashboard` is refused; `hero` and `dense` are refused under the shaded profiles. On an ordinary-resolution screen the 0.5 px lines read lighter than their targets; they meet them at device pixel ratio 2 (owner decision 2026-11-29).
- The illustration owns local inspection and supported animation on its own canvas. Stories/slides reference it. Use only implemented motion modes; recorded sequence metadata and HTML research playback are not native runtime proof. Where processing is simulated, derive readout and motion state from the same explicit model and label synthetic values.

## Finish

Audit generated SVG and sidecar with the native validator. Validate/save through governed tools with fresh revisions. Inspect normal and 4x views (for an object figure, 4x crops of every junction, and a reviewer who sees only the figure names the object), both themes, narrow-width inspection, keyboard, reset, reduced motion and static fallback as applicable. Record unsupported or untested behavior. Never weaken validation, inject an arbitrary script, or mistake a successful import for visual-quality proof.

## Comments and review

For collaboration threads, load [atlas-comments](../atlas-comments/SKILL.md). Keep thread and anchor context when applying an authorized content fix, then return to that skill for separately authorized feedback or resolution. Source comments are not collaboration threads.
