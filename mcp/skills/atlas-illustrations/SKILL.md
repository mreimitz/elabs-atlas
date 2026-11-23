---
name: atlas-illustrations
description: Create or refine standalone Atlas technical illustrations, isometric assemblies and safe SVG assets with semantic parts and supported local interaction. Use for AI, analytics, database and dashboard illustrations; not a replacement for structured diagrams or a Story asset player.
---

# Atlas illustrations

Read the [entry skill](../atlas/SKILL.md) and [shared workflow](../atlas/references/shared-workflow.md). Preserve previously agreed subject, audience, destination and permission scope.

## Hosted path (default)

Enable the `diagrams` group (one `tools_enable` call; the person reconnects the Atlas connection to see it). Read live `guide` (verb `write`, kind `illustration`) and the illustration section of [kinds](../atlas/references/kinds.md). Call `authoring_capabilities` to pin the build schema, recipe and theme-profile versions before building.

Inspect the input schemas of `illustration_build`, `illustration_validate` and `illustration_preview`, then supply only the closed declarative `input` object: the advertised schema/toolkit/profile versions, title, source provenance and named recipe parts. Read recipes and bounds from the current contract; never submit JavaScript, shell, arbitrary SVG, remote URLs or file paths as a build recipe.

Since contract 3.18.0 the toolkit is 1.1.0: name the toolkit version the contract advertises (an input naming 1.0.0 still builds). The built file's backup colours come from the content theme of the workspace's pack, and the sidecar lists them as `authoring.palette`; never hand-edit them.

Use `illustration_validate` for diagnostics and `illustration_preview` for the drawing. Previews are returned inline, are not retained as a public link, and are not saved assets. A successful build returns SVG, sidecar, normalized input and provenance hashes; keep them together. Capacity refusal or timeout creates no revision: reduce the input or retry once capacity is available.

Save only after the user-authorized checks: wrap the SVG as a native illustration file, preserve semantic part IDs and part documentation, run `spec_validate`, then `diagram_create` or `diagram_write` with the real permission and fresh `etag` and `expectedRevisionId`. A successful preview is not permission to publish. The standalone illustration must work before a document, slide or story references it. If a hosted tool is not listed, existing-source inspection and valid edits can continue; stop a new geometry build and report the missing capability.

## Repository checkout only

These apply only in an Atlas repository checkout; installed skill packages do not carry them. Follow `.claude/skills/atlas-illustration/SKILL.md` and its references: [repository authoring](references/repository-authoring.md), [selection and plan](references/selection-and-plan.md), [technical assemblies](references/technical-assemblies.md) and the archetypes ([cycle ring](references/archetype-cycle-ring.md), [exploded stack](references/archetype-exploded-stack.md), [fan-out](references/archetype-fan-out.md), [hub and spokes](references/archetype-hub-and-spokes.md), [layered platform](references/archetype-layered-platform.md), [stacked cards](references/archetype-stacked-cards.md)). The toolkit (`scripts/illustration-author.mjs`, `src/illustration/authoring/`) builds into a **new** output directory and never overwrites an existing asset. Hosted tools use the same schema, recipes and renderer; a repository build still needs the server's validation before saving.

## Construction and craft

- Establish the technical explanation and separate real architecture from a physical metaphor. Reuse existing assets before drawing.
- Plan stable semantic part IDs, assembly structure, mounting surfaces, connection endpoints, local views and static fallback. No mandatory part-count quota; decorative fins and contacts are not extra focus targets.
- Use deterministic native solids and depth sorting. Distinct top/left/right tones, real thickness, mounted detail and clean joins carry depth. Avoid generic slabs with arbitrary texture, doubled outlines and fake canvas-colored holes.
- Respect the current SVG validator and palette. The opt-in `atlas-brand/1` profile maps neutral hairlines and chart-1/chart-2 emphasis through the native runtime and uses the versioned theme rounding at generation time. Verify that the server advertises this profile before using it. `atlas-legacy/1` preserves older assets and their palette. Never insert arbitrary theme variables or change a saved legacy drawing merely because the theme changed.
- The illustration owns local inspection and supported animation on its own canvas. Stories/slides reference it. Use only implemented motion modes; recorded sequence metadata and HTML research playback are not native runtime proof. Where processing is simulated, derive readout and motion state from the same explicit model and label synthetic values.

## Finish

Audit generated SVG and sidecar with the native validator. Validate/save through governed tools with fresh revisions. Inspect normal and 4x views, both themes, narrow-width inspection, keyboard, reset, reduced motion and static fallback as applicable. Record unsupported or untested behavior. Never weaken validation, inject an arbitrary script, or mistake a successful import for visual-quality proof.

## Comments and review

For collaboration threads, load [atlas-comments](../atlas-comments/SKILL.md). Keep thread and anchor context when applying an authorized content fix, then return to that skill for separately authorized feedback or resolution. Source comments are not collaboration threads.
