---
type: "Research Output"
title: "Atlas illustration skill redesign: technical meaning before archetypes"
description: "Proposed capability-aware authoring workflow for richer standalone technical illustrations with theme roles, semantic assemblies and verifiable output."
tags: ["research", "RS-15", "output"]
timestamp: "2026-11-01T12:45:07Z"
status: "review"
---

# Proposed replacement workflow for the illustration skill

Status: design specification, not an installed replacement. Read alongside the [system concept](2026-11-01-technical-illustration-system-concept.md). Preserve the current skill's source regeneration, native validator and evidence discipline. Do not claim proposed geometry, theme roles or runtime capabilities exist.

## Purpose and invocation

Create a standalone technical explanation: wireframe, architecture, spatial assembly or inspection sequence. Use a native illustration document with semantic parts when interaction is needed; an Image asset is an explicitly static projection, not an equivalent interactive deliverable. Stories/slides reference the source asset.

## 1. Understand the subject

Record the reader, the question answered, the actual entities, their relationships and the intended takeaway. Distinguish logical flow, deployment, physical assembly and interface behavior. Identify synthetic content, metaphors and unknown facts. Never turn a logical service into hardware without labelling the metaphor.

Use owner-provided direction already in the session. Ask only for a missing decision that changes meaning, scope or delivery. A request for a bounded trial authorizes that trial; do not repeatedly ask for the same approval. If required concepts are omitted for a visual budget, disclose them and agree a second view instead of silently deleting relationships.

## 2. Check capabilities before drawing

Read the current standard and relevant kit/runtime contracts. Classify each needed feature as supported, supported by composition, or blocked on implementation. Do not invent functions, CSS tokens, part attributes or motion modes. For unsupported openings or assembly transforms, produce a labelled design study or explain the gap; never loosen the validator.

Choose native primitives and face motifs first, technical recipes second, and a composition archetype last. An archetype's geometry is helpful only when it preserves the subject. The reference warehouse demonstrates recognizable detail; a slab stack alone is not the default answer for every architecture.

## 3. Write a semantic construction plan

Plan includes:

- Subject, viewpoint (flat or consistent 30-degree iso), actual vs metaphorical structure.
- Semantic part IDs and assembly parents; IDs based on meaning, not list position.
- Object recipes and parameters; face content; named attachment points.
- Typed connections and direction; essential labels and local explanations.
- Rest view and any inspect/exploded views, with exact entry/reset behavior.
- Primary and secondary highlight meanings; neutral edge/label roles.
- Supported capability inventory, missing features and explicit exclusions.
- Output ownership, review surfaces and measurable pass conditions.

A fixed layout is not a semantic model. Maintain source-to-output provenance and recipe versions; don't make a screenshot the editable source.

## 4. Build deterministic source

Generate through the kit, preserving semantic identities, role ownership, bounds and declared connection endpoints. Keep decorations inside their semantic parent. No external scripts/CDNs in an SVG. No embedded model calls or keys. No manual edits of generated paths. Do not use canvas-colored overlays to pretend a solid has a real opening; validate depth and intersection behavior.

Until a new profile is implemented, use the supported palette and explicitly flag its difference from the proposed chart-1/chart-2 direction. Once supported, theme roles resolve from the host profile, with self-contained export snapshots. Theme switching changes appearance, not topology, labels, part identity or source history.

## 5. Specify interaction as a state table

For each action list origin state, target state, affected semantic IDs, text explanation, keyboard/touch action, reduced-motion alternative and reset/disposal result. Focus is separate from selected component and operational state. An illustration has its own controls without a story host. An embedded host may suppress duplicated chrome only if equivalent accessible controls remain available.

Default to no motion for a technical asset unless it explains a transition. The complete static view remains understandable. Sequential concepts may require several complete labelled static views, not hidden critical information. Use current bounded motion only; extensions depend on the shared playback contract.

## 6. Verify in separate layers

| Layer | Required receipt | Failure action |
| --- | --- | --- |
| Safe SVG / source | Validator output, schema version, bytes/elements | Fix source or report unsupported feature; never disable checks. |
| Semantic model | IDs unique/stable, endpoints exist, docs match, duplicate-instance isolation | Repair semantic source; parser acceptance alone is insufficient. |
| Visual correctness | Final source hash, renderer/profile versions, light/dark desktop/phone captures, visual inspection | Fix builder and regenerate; old screenshots cannot certify new source. |
| Theme accessibility | Computed role values, readable text, essential contour contrast, grayscale | Preserve chart hues with neutral boundaries/labels; do not invent new brand colors. |
| Behavior | Keyboard/touch/reset/interruption/dispose/reduced-motion results | Preserve complete static fallback; report interactive gap explicitly. |
| Integration | Standalone canvas first; same source on slide and full-stage story when adapters exist | Separate local mockup, native runtime harness, hosted browser and production proof. |

Do not execute an upstream helper that installs packages or writes outside the authorized workspace merely because a skill recommends it. Read scripts first. Preserve source provenance and licenses when adapting examples. Benchmark rendering before promising density/performance targets.

## 7. Handoff

Deliver native source, builder and recipe versions, static projection, semantic part index, local view/step explanations, theme/profile identity, final hashes and evidence. Explain exactly what was verified, failed or unsupported. Publishing/uploading is a separate authorized action, not implicit in drawing a local research example.

## Proposed skill package structure

Keep SKILL.md as a short workflow/router. Separate references for technical intent, neutral line/dual highlight style, geometry capability matrix, face motifs, recipe catalogue, assembly/identity, standalone interaction, compatibility and evidence. Provide the three reference assets from the concept as small executable recipes with accepted inputs and explicit expected failures. Preserve the existing working examples and commands until replacements have parity proof.

Skill-only improvements can teach clearer semantic plans and more thorough evidence now. New profile tokens, geometry APIs, stable recipe identities and view controls must land with their implementation and tests before the active skill teaches them. This avoids an impressive-looking skill that generates assets Atlas cannot host.

## Acceptance of the redesigned skill

An external author must produce all three technical proof assets from documented inputs without undocumented helper APIs or SVG hand-edits. Reorder/add a component without retargeting existing references. Produce a second independent instance. Render the identical semantic model in registered light/dark themes with verified chart highlight mapping. Show standalone keyboard inspection/reset and usable static fallback. Fail clearly for unsupported compound geometry. Record hosted import and reuse proof separately when that scope is implemented.

## Craft gate added after owner rejection of the examples

The current four-example gallery is not an approved visual benchmark. Before generating a set, build and review one representative technical assembly. Require a construction plan with face-tone roles, real thickness/recesses, shared-edge ownership, mounted details and connection endpoints. Inspect normal size plus 4x crops in both themes, including intermediate motion poses. Reject floating line ends, doubled contours, uniformly shaded sides, clipping mismatches and decorative marks used as substitutes for objects.

Learn Anatomy’s construction and verification discipline without importing its universal physical-machine metaphor or part quotas: Atlas must also explain logical architectures and UI wireframes accurately. Richness must follow the subject. Preserve theme radii and gray contours; chart-1/chart-2 express deliberate emphasis. Keep current safety limits until changes are explicitly implemented and verified.

For dynamic explanations, require a small deterministic model whose state drives both the picture and the readout. Selection alone cannot pass the animation criterion. Check supported native runtime capabilities first; separate missing playback work from skill improvements. See the system concept's quality correction for the analytical-query benchmark and explicit acceptance evidence.

# Citations

- [Revised system concept](2026-11-01-technical-illustration-system-concept.md)
- [Prior practical trial](2026-11-01-technical-illustration-skill-trial.md)
- [Current native skill](../../../../.claude/skills/atlas-illustration/SKILL.md)
- [Current standard and motion limits](../../../../docs/illustration-standard.md)
- [Illustration runtime](../../../../docs/illustration-runtime.md)
- [Owner-supplied references](../sources/2026-11-01-primitive-design-references.md)

- [Anatomy authoring skill](https://github.com/wheresryan22/anatomy/blob/main/SKILL.md)
- [Anatomy craft](https://github.com/wheresryan22/anatomy/blob/main/references/craft.md)
- [Anatomy motion](https://github.com/wheresryan22/anatomy/blob/main/references/motion.md)
- [Iso-glow system stack](https://isoglow.dev/demo/objects#stack)
