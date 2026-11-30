---
type: "Roadmap Item"
title: "Figure model: an object described as data"
description: "An object figure is written as data (solids, mounting, one hero and its states) under a closed schema. Atlas validates it, derives the still from it in the line look, accepts it as the body of an illustration file and builds it through hosted MCP. Nothing in the file runs."
tags: ["roadmap", "DG-472"]
timestamp: "2026-11-30T03:01:00Z"
status: "blocked"
depends_on: ["DG-471"]
mcp: "in-item"
release: "unscheduled"
---

# Figure model: an object described as data

## Goal

An object figure is written as data (solids, mounting, one hero and its states) under a closed schema. Atlas validates it, derives the still from it in the line look, accepts it as the body of an illustration file and builds it through hosted MCP. Nothing in the file runs.

## Why it matters

Owner direction of 2026-11-29 (RS-15). A figure today is builder code in a checkout or one of six fixed recipes through MCP, so an MCP-only client cannot model a new object at all, and a live figure has nothing to read. The model is the contract both the still and the live engine draw from.

## Milestones

- [ ] Round trip first, a stop condition: six real objects written as models (the three line look fixtures, a container with a hinged lid, an instrument with a turning part, a device with a family of keys); each fits version 1, or the missing field is named, the draft in the RS-15 engine concept is amended and the owner is asked before anything else is built
- [ ] Schema and validation in a pure module without React (files: `src/illustration/figure/`; check: tests refuse a mounting cycle, a missing parent, a part mounted on a later part, an out-of-bound value and an unknown field, each with a message naming the field; limits of 24 parts, 80 solids and 4 states per part enforced)
- [ ] Still derivation: a model becomes kit parts under the line look profile at the rest view, with the plate fitted over every declared state and each model part one named part (check: the six models derive twice byte-identically with zero findings; reordering parts changes no id)
- [ ] Named frames from the kit: the assembly at a quarter, a half and three quarters and the hero in its click state, deterministic and without a GPU (check: unit tests; frames of the spike subject reviewed)
- [ ] Illustration file body `figure`, exactly one of the four bodies: parse, normalise, validate, compile, generated schema, editor help and `docs/dialect-v2.md` (dialect definitions are a shared seam: solo)
- [ ] Hosted build and MCP, solo and last: `illustration_build`, `illustration_validate` and `illustration_preview` accept a figure and return the still and the named frames; saved through the existing diagram tools; contract version, documented row in `docs/managed-mcp.md` and kind guide updated
- [ ] Hosted proof: a figure created through MCP opens in the canvas as its still, embeds in a document and prints; the hosted browser proof still passes

## Linked research

- [RS-15](/Research/RS-15-illustration-assets/topic.md)

## Steps and checks

Each milestone above is one bounded deliverable that ends in a commit. Implementers check their own work with direct `node --test` runs of the test files they wrote or changed and report at once. The orchestrator runs one `pnpm gate` on the merged result, and the browser proof milestone runs once, at the end of the item, not per deliverable (owner preference: full browser and app checks only at the end of larger work).

- Milestone 1 is a gate: nothing else starts until the six models are written and the schema draft is settled.
- Milestones 2, 3 and 4 follow in order (each builds on the one before) inside `src/illustration/figure/`.
- Milestone 5 touches the dialect definitions, a shared seam: solo.
- Milestone 6 touches the MCP tools and `docs/managed-mcp.md`: solo and last before the proof.
- Milestone 7 is the one browser proof.

## Inputs

- [Live figure engine concept](../../Research/RS-15-illustration-assets/outputs/2026-11-29-live-figure-engine-concept.md), sections "The model replaces figure code", "Fields" and "What the model guarantees": the draft shape, every field and bound.
- The identifier `atlas-figure/1` and the field names are working names; settle them in milestone 1.

## Boundaries

- A model is data: no expressions, no script, no reference outside the file, no colour, no timing value other than a hold.
- Not in version 1: a part that follows the pointer continuously, cut-outs and openings, more than one hero family, free curves, text on a face, camera moves written in the file.
- The still is derived, never stored beside the model in the file.
- The existing recipe input of the build tools keeps working unchanged.

## Stop conditions

Milestone 1 is one. Also stop if deriving the still needs a kit capability that [DG-470](../completed/DG-470-illustration-kit-camera-as/item.md) or [DG-471](../completed/DG-471-line-look-profile-for/item.md) did not deliver: name it and reopen that item, do not work around it here.

## Delivery track

[Line figures and live figures: order and how one orchestrator runs it](../plans/2026-11-29-line-figures-plan.md).
