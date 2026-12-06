---
type: "Research Output"
title: "Object figures: what the illustration skill must add"
description: "Proposed additions to the Atlas illustration skill for wordless one-object line figures: a family selection step, a concept step with three objects, the hero and its one move, assembly planning, restraint rules, frame verification, the existing sentences that must change, what can be taught now and what must wait for the model and the engine."
tags: ["research", "RS-15", "output"]
timestamp: "2026-12-06T19:29:17Z"
status: "review"
---

# Object figures: what the skill must add

Status: a design proposal, not an installed skill. The canonical skill and its references are unchanged. This document follows the rule set on 2026-11-01: the active skill teaches nothing that Atlas cannot host. Each addition below is marked **now** (teachable with today's kit) or **after** (needs the line look profile, the figure model or the engine).

## The problem in one paragraph

The current skill answers "which of six archetypes shows this relationship?" and, since 2026-11-01, "which technical objects carry this explanation?". Both start from a subject to be explained and both are right for that. Neither can produce the figure the owner's reference produces: one object, without words, that stands for a message. The skill forbids it outright ("draw the subject directly, never as a metaphor") and has no step in which an object is chosen. The reference's skill spends its first third on exactly that step.

## 1. Three families, chosen first

A selection step before anything else. The author names the family and says why in one sentence.

| Family | Use it when | Carries words | Existing or new |
| --- | --- | --- | --- |
| Explanation | The reader must understand a relationship: one to many, a loop, tiers | Yes: labels and leaders | Existing: the six archetypes |
| Technical assembly | The reader must understand how a system is built or behaves | Yes: part documentation, optional labels | Existing: recipes and the house style |
| Object figure | The figure stands beside words that already explain; it gives the idea a body: a hero image, an empty state, a section opener, a slide | No | **New** |

The rule that decides between the second and the third: if removing every word leaves the figure useless, it is an explanation or an assembly. If the page's own words do the explaining, it is an object figure.

Status: **now**. It is a judgement and needs no new capability.

## 2. The concept step (object figures only)

Before any geometry:

1. Say what the figure sits beside, in one sentence.
2. Write three concepts, each in this form: "Object, hero part, because ..., how it appears, its one move."
3. Drop any concept that needs a caption to be understood.
4. Recommend one.

This becomes part of the existing plan message, not a second round of questions. The working agreement stands: a new, ambiguous commission gets one plan message and waits; work already authorised proceeds.

```text
Plan: object figure, line look.
Beside: <what the figure sits next to, one sentence>.
Concepts:
  1. <object>, hero <part>, because <reason>; <intro>; it <move>.
  2. ...
  3. ...
Recommended: <n>, because <one sentence>.
Parts (<n>, 8 to 12): <list, base first, hero last>.
Metaphor: <yes: what stands for what | no: the literal subject>.
Output: <illustration file | image asset>; stills in both themes reviewed.
Confirm, or tell me what to change.
```

Status: **now**.

## 3. Choosing the object

A new reference file. Its content, in Atlas's words:

An object earns its place when it does three things at once.

- **It says the message without words.** Someone who sees only the figure gets the idea.
- **Its structure echoes the content.** Three groups become three trays; stages become steps. The echo must work unlabelled, or not be needed.
- **It belongs to the subject's world.** A set of figures for one product or customer is drawn from one world of tools and instruments, so the set reads as a family.

Then three checks.

- **Can it be built from a few rounded solids?** Boxes, discs, rings and extrusions draw cleanly. Soft, organic and figurative subjects (people, animals, cloth) do not belong in this family.
- **Does it have one plain move?** A lid opens, a key turns, a needle settles. If only a choreography would animate it, choose something simpler.
- **Is it specific?** Prefer the object that belongs to this message over the stock picture for the idea, unless the stock object is the literal subject.

Signs of the wrong object: it needs a legend; it makes sense only once labelled; it needs colour, shading or fine detail to be recognised; the move is a dramatic event, not how the thing is used.

Two Atlas rules are kept on top of this:

- **A metaphor is marked.** The 2026-11-01 direction stands: where an object stands for something logical, the part's documentation says so. The figure stays wordless; the hover card and the keyboard walk carry the sentence.
- **Nobody's property.** No logos, products or people, in the figure or in its part titles.

Status: **now**.

## 4. The hero and its one move

A new reference file.

- Every object figure has exactly one hero part, or one family of identical parts that each behave the same way. It is chosen in the concept step and written down before building.
- The hero is the part the message is about. Usually that is the control the user acts on, not the thing that responds. When the message is about the contents, the contents are the hero.
- The hero takes the hero tone, makes the one move, and is the only part that answers the pointer. Everything else is still.
- Its hover and click are what the real part does when approached and when used. If a part has no natural response, choose another hero or another object.
- Glass, openings and the middle of a ring stay the ground colour, so they read as clear.

Status: the choice and the tone are **now**; hover and click poses are **after** (the figure model's states).

## 5. Planning the assembly

A new reference file. The assembly is worked out per object from how that kind of thing is really put together, and written as a table before any model is written:

| Order | Part | Mounts on | Arrives from |
| --- | --- | --- | --- |

1. Name the kind of object and its base: the part everything else is fixed to.
2. Give every other part the face it mounts on and that face's outward direction.
3. A part arrives only after the part it mounts on. Coaxial parts go innermost first; nested parts go outer frame first.
4. The hero comes last, then makes its move.

Starting patterns: a container (carcass, trays from the front, hinges from the side, lid from above); an instrument on a stand (foot, uprights, pivots along their axis, cradle, instrument, pointer); a front-facing device (body, top plate, front panels from the front, rings along their axis, top controls); a layered structure (courses bottom to top); a mechanism (frame, axles along their own axis, parts threaded onto them, the pointer last).

If the plan has a part arriving through another, or before what it mounts on, the plan is wrong. Fix the plan, not the timing.

Status: the table is **now** (it also gives the paint order and the `mounts` tree); playing it is **after**.

## 6. Restraint

The technical-assembly reference asks for mounted detail. For object figures the rule is the opposite, and the skill must say which applies when:

- 8 to 12 solids. Fewer reads as a placeholder; more reads as noise.
- Keep the parts that make the outline specific. A feature that changes the silhouette is worth more than one that sits inside it.
- Secondary detail is a flat mark in the faintest line tone, or it is left out.
- No part smaller than about 4 % of the figure's width.
- Where parts repeat densely, one line in place of two: no crease on repeated parts.
- The silhouette must be nameable at thumbnail size.

Status: **now**.

## 7. Verifying frames

Added to the existing finish step, for object figures:

- Stills in both themes at a small and a large plate width, plus 4 times crops of every junction.
- Check: one line width; one hero; tones step clearly from hero to silhouette to inner line to flat mark, measured on rendered pixels; near parts hide far ones with no line showing through a fill; nothing outside the plate.
- With motion (**after**): frames at the start, middle and end of the assembly and of the hero's move, and the reduced-motion frame. Through hosted MCP these come from the preview tool's named frames.
- A reviewer who sees only the figure names the object. If they cannot, the concept failed, not the drawing.

## 8. Sentences in the current skill that must change

| Where | Today | Change |
| --- | --- | --- |
| [Repository authoring](../../../../mcp/skills/atlas-illustrations/references/repository-authoring.md), workflow step 1 | "Draw the subject directly, never as a metaphor." | Scope it to explanations and assemblies; point object figures to the concept step. |
| [Technical assemblies](../../../../mcp/skills/atlas-illustrations/references/technical-assemblies.md), construction point 1 | "Do not turn every logical service into fictional hardware." | Keep. Add: an object figure is the place for a marked metaphor. |
| [Selection and plan](../../../../mcp/skills/atlas-illustrations/references/selection-and-plan.md) | Starts at "semantic pattern first" | Put the family selection before it. |
| [Canonical skill](../../../../mcp/skills/atlas-illustrations/SKILL.md), description | Technical illustrations and isometric assemblies | Add object figures, once they can be hosted. |
| Same, "Construction and craft" | "Distinct top/left/right tones, real thickness, mounted detail" | Scope to the shaded profiles; name the line look as the object figure's profile. |
| Same, body | Mostly procedure | Move the look rules "in brief" into the body, so an MCP-only client reads them without a repository reference. |

The canonical files are under `mcp/skills/atlas-illustrations/`. The repository adapters are generated from them by [the adapter script](../../../../scripts/authoring-package-adapters.mjs) and are never edited by hand.

## 9. What can be taught when

| Stage | Depends on | The skill may teach |
| --- | --- | --- |
| 0 | Nothing: the owner reviewed the spike and decided the look on 2026-11-29 | Family selection, the concept step, object choice, hero choice, the assembly table, restraint. In a repository checkout only: a still object figure with the current kit options the spike uses (`faces`, outline token, weight 1). |
| 1 | The line look profile | The profile by name, its tones, the crease option, the plate, the 2:1 camera, its audit rules. |
| 2 | The figure model and its hosted build | Writing a figure as a model through MCP; states; named preview frames. |
| 3 | The live engine | Turn, zoom, the assembly intro, hero response, the host contract. |

Stage 0 changes no capability and could be released on its own.

## 10. Acceptance of the redesigned skill

- From a one-line brief, an external client produces the plan message with three concepts and no file, for three different briefs.
- After confirmation it produces the figure with zero audit findings and the named evidence.
- A reviewer who sees only each figure names its object.
- The same client, given an explanation brief, still chooses an archetype and draws labels: the new family did not swallow the old ones.
- An MCP-only client completes the same journeys once stage 2 exists. Evidence is recorded under the authoring evaluation item, separately per client kind.

# Citations

- [Direction and evidence note](../notes/2026-11-29-line-figure-direction-and-evidence.md)
- [Gap analysis](2026-11-29-line-figure-gap-analysis.md)
- [Line look profile](2026-11-29-line-look-profile.md)
- [Live figure engine concept](2026-11-29-live-figure-engine-concept.md)
- [Skill redesign of 2026-11-01](2026-11-01-technical-illustration-skill-redesign.md)
- [Canonical illustration skill](../../../../mcp/skills/atlas-illustrations/SKILL.md)
- [Focused authoring skills item](../../../Roadmap/completed/DG-304-atlas-focused-authoring-skills/item.md)
- [Authoring evaluation item](../../../Roadmap/completed/DG-307-atlas-authoring-evaluation/item.md)
