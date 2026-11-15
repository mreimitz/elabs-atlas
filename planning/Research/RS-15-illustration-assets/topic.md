---
type: "Research Topic"
title: "Illustration assets and the illustration diagram kind"
description: "Define how Atlas gets brand-consistent 2D and isometric illustrations: an SVG asset contract with tokens, named parts and declared hover, their storage and reuse in documents and diagrams, an authoring skill built on a parametric drawing kit with audits, the hover and story runtime, and a free-layout illustration diagram kind that composes them."
tags: ["research", "RS-15"]
timestamp: "2026-11-01T13:12:39Z"
status: "active"
---

# Illustration assets and the illustration diagram kind

## Objective

Define how Atlas gets brand-consistent 2D and isometric illustrations: an SVG asset contract with tokens, named parts and declared hover, their storage and reuse in documents and diagrams, an authoring skill built on a parametric drawing kit with audits, the hover and story runtime, and a free-layout illustration diagram kind that composes them.

## Why now / what it feeds

The owner wants the figures of the organization whitepapers (flat line art) and the isometric illustrations of current SaaS design (stacked layers, exploded product views, hover motion) in Atlas documents and diagrams, reusable across them, with one look regardless of which LLM session draws them (owner, 2026-10-18); RS-14 covers the document look and leaves figures to this topic.

## Scope

**In:** Asset contract and validator, design standard, storage tiers (catalog design family, Image assets), reuse references in documents and diagrams, the authoring skill and its kit (2D and isometric cameras, primitives, audits, captures), the hover and story runtime, the illustration kind, the item split.

**Out:** Document designs and print styles (RS-14), charts (DG-162), the diagram tool set (DG-164), photographic or raster artwork, 3D or WebGL rendering.

## Technical illustration rethink — 2026-11-01

Owner direction extends the original scope toward richer technical primitives and assemblies, independently usable assets, and gray hairlines with chart-1/chart-2 highlights. Read the [revised concept](outputs/2026-11-01-technical-illustration-system-concept.md), [skill redesign](outputs/2026-11-01-technical-illustration-skill-redesign.md) and [practical trial](outputs/2026-11-01-technical-illustration-skill-trial.md). These are research proposals; existing contracts and active authoring instructions are unchanged.

## Deliverable

A concept output with the contract, the comparison of storage and authoring options, the kit plan, the runtime, the kind, fixtures and the proposed roadmap items; audience: the owner and the implementing sessions.

## Success criteria

Every element of the owner's reference figures (five whitepaper figures, three isometric references) is covered by a primitive, an asset or a kind feature; the contract is validatable by a script; the owner has confirmed the item split.


## External authoring roadmap (2026-11-01)

Owner requested allocation of the one-server, focused-skills architecture. [Delivery plan](../../Roadmap/plans/2026-11-01-external-authoring-skills-plan.md) links DG-302–DG-307: distribution, capability discovery, focused workflows, shared illustration toolkit, hosted builder and evaluation. Existing story MCP and motion playback work is retained without duplication.
