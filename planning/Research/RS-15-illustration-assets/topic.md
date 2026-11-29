---
type: "Research Topic"
title: "Illustration assets and the illustration diagram kind"
description: "Define how Atlas gets brand-consistent 2D and isometric illustrations: an SVG asset contract with tokens, named parts and declared hover, their storage and reuse in documents and diagrams, an authoring skill built on a parametric drawing kit with audits, the hover and story runtime, and a free-layout illustration diagram kind that composes them."
tags: ["research", "RS-15"]
timestamp: "2026-11-29T17:40:00Z"
status: "active"
---

# Illustration assets and the illustration diagram kind

## Objective

Define how Atlas gets brand-consistent 2D and isometric illustrations: an SVG asset contract with tokens, named parts and declared hover, their storage and reuse in documents and diagrams, an authoring skill built on a parametric drawing kit with audits, the hover and story runtime, and a free-layout illustration diagram kind that composes them.

## Why now / what it feeds

The owner wants the figures of the organization whitepapers (flat line art) and the isometric illustrations of current SaaS design (stacked layers, exploded product views, hover motion) in Atlas documents and diagrams, reusable across them, with one look regardless of which LLM session draws them (owner, 2026-10-18); RS-14 covers the document look and leaves figures to this topic.

## Scope

**In:** Asset contract and validator, design standard, storage tiers (catalog design family, Image assets), reuse references in documents and diagrams, the authoring skill and its kit (2D and isometric cameras, primitives, audits, captures), the hover and story runtime, the illustration kind, the item split.

**Out:** Document designs and print styles (RS-14), charts (DG-162), the diagram tool set (DG-164), photographic or raster artwork, 3D or WebGL rendering of stills (a GPU path for live figures was admitted by the owner on 2026-11-29).

## Technical illustration rethink — 2026-11-01

Owner direction extends the original scope toward richer technical primitives and assemblies, independently usable assets, and gray hairlines with chart-1/chart-2 highlights. Read the [revised concept](outputs/2026-11-01-technical-illustration-system-concept.md), [skill redesign](outputs/2026-11-01-technical-illustration-skill-redesign.md) and [practical trial](outputs/2026-11-01-technical-illustration-skill-trial.md). These are research proposals; existing contracts and active authoring instructions are unchanged.

## Line figures and a live runtime — 2026-11-29

Owner direction: object figures in fine line art (one line width, faces filled with the ground, one hero part) and the same figures live (turnable, assembling, the hero answering the pointer). Both halves are wanted. Read the [direction and evidence note](notes/2026-11-29-line-figure-direction-and-evidence.md), the [gap analysis](outputs/2026-11-29-line-figure-gap-analysis.md), the [line look profile](outputs/2026-11-29-line-look-profile.md), the [live figure engine concept](outputs/2026-11-29-live-figure-engine-concept.md), the [skill proposal](outputs/2026-11-29-object-figure-skill-redesign.md) and the [delivery proposal](outputs/2026-11-29-line-figure-delivery-proposal.md). The owner's reference is not named in this bundle and not stored in the repository.

These are research proposals; existing contracts, saved assets and active authoring instructions are unchanged.

Owner decisions of 2026-11-29: both halves are wanted; the crease ring returns for line figures; the shader styles (dot matrix, pencil, wall textures, glow) are wanted. The last one admits a GPU path for **live figures**, so the Out line below was amended on that day. Stills, print and every script-free surface stay on the SVG kit. Also decided that day: the reference engine is bundled (its notice goes into the repository's notice files; this bundle does not name it); the hero is an accent line by default with the dark line and the solid accent part selectable; a shader style keeps its look in print and exports because the engine redraws a frame at the target's resolution. The thin line is 0.5 px, a fourth stroke weight for the line profile; a captured frame may be up to 50 MB with no loss of quality. Nothing raised that day is left open. Roadmap items DG-470 to DG-476 were allocated from the delivery proposal the same day; see the [delivery plan](../../Roadmap/plans/2026-11-29-line-figures-plan.md).

## Deliverable

A concept output with the contract, the comparison of storage and authoring options, the kit plan, the runtime, the kind, fixtures and the proposed roadmap items; audience: the owner and the implementing sessions.

## Success criteria

Every element of the owner's reference figures (five whitepaper figures, three isometric references) is covered by a primitive, an asset or a kind feature; the contract is validatable by a script; the owner has confirmed the item split.


## External authoring roadmap (2026-11-01)

Owner requested allocation of the one-server, focused-skills architecture. [Delivery plan](../../Roadmap/plans/2026-11-01-external-authoring-skills-plan.md) links DG-302–DG-307: distribution, capability discovery, focused workflows, shared illustration toolkit, hosted builder and evaluation. Existing story MCP and motion playback work is retained without duplication.
