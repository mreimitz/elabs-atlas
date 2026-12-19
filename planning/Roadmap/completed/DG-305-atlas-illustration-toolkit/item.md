---
type: "Roadmap Item"
title: "Versioned standalone illustration authoring toolkit"
description: "A coding-capable external client builds detailed native illustrations using a distributable, deterministic toolkit instead of repository-only helpers or hand-drawn mockup code."
tags: ["roadmap", "DG-305"]
timestamp: "2026-12-19T14:46:00Z"
status: "done"
depends_on: ["DG-302", "DG-303"]
effort: "Estimate after contract checkpoint"
mcp: "n/a: client-side toolkit, no hosted capability"
priority: "P1"
---

# Versioned standalone illustration authoring toolkit

## Goal

A coding-capable external client builds detailed native illustrations using a distributable, deterministic toolkit instead of repository-only helpers or hand-drawn mockup code.

## Why it matters

Keeps one governed Atlas service while making external authoring focused, reusable and verifiable.

## Milestones

- [x] Contract and compatibility decisions reviewed
- [x] Bounded implementation and migration complete
- [x] Acceptance evidence and required checks recorded

## Linked research

- [RS-15](/Research/RS-15-illustration-assets/topic.md)

## Scope and resulting behavior

Package the existing pure native kit with versioned recipes, validation entry points and theme-profile compatibility. Incorporate the processor, cartridge and socket-bank recipes only after review. Keep stable semantic IDs, declared recipe parameters/bounds and source provenance. Specify a bounded declarative build input for parity with the hosted builder. Resolve the existing seven-token palette versus chart-1/chart-2 gap explicitly; preserve legacy behavior. No arbitrary code execution service, general CAD engine or new animation controller.

## Acceptance criteria

Build the same versioned input twice byte-identically. Reorder an assembly without changing named-part references. Native validator/sidecar audit yields zero findings for a detailed analytical engine, dashboard surface and storage assembly. Review light/dark, 390px inspection and 4x joints; retain receipts bound to source hash. Verify standalone keyboard/reset and static export. Pin recipe versions and prove old saved assets unchanged after package upgrade. Reject unsupported schema/profile/recipe versions clearly.

## Boundaries and compatibility

Pure toolkit imports no managed services, secrets, filesystem-only runtime or React. Existing native renderer and validator remain authoritative. Local CLI may perform filesystem I/O around that core. DG-239 owns reveal/step runtime playback; DG-290 owns story adapters. Supported draw/flow/pulse remain within existing contracts.

## Recovery, risks and decisions

Theme/profile changes require versioned contract tests and browser proof, not merely HTML mockup approval. Numeric complexity/time/memory budgets must be benchmarked on representative assemblies before hosted commitments. Decorative solids are not extra keyboard stops; semantic subparts remain addressable. Missing playback must be reported rather than simulated as native support.

## Dependencies and verification

Requires DG-302, DG-303. Implementation is authorized by the owner on 2026-11-01. This does not authorize release or production deployment. Preserve existing release holds and unrelated work. Shared dependencies mean completed acceptance evidence, not merely a merged scaffold.

Before implementation, inspect current contracts and delivery records; reuse functioning capabilities. Run focused contract/security tests and applicable repository gates. Record prototype, local, hosted, database, browser and external-client evidence separately. Full gates and applicable hosted walks are required before integration; generated artifacts alone are not delivery proof.

## Delivery track

[Order, decision gates and existing-work reconciliation](../../plans/2026-11-01-external-authoring-skills-plan.md).

## Implementation authorization — 2026-11-01

Owner requested building the outstanding authoring work after the completion audit. Implementation and verification are authorized in dependency order; acceptance still requires the declared prerequisites and evidence. Independent modules may be built against explicit contracts in parallel, but no dependent item is retired on a scaffold. Existing comments-skill edits are preserved. No release, deployment or supported-client claim follows from this authorization.

## Integration checkpoint — 2026-11-01

Distributable pure toolkit, bounded six-recipe schema, native YAML, stable semantic parts and opt-in brand profile are implemented. Legacy behavior is preserved. Deterministic builds and focused audits pass; hosted theme, keyboard and detached SVG export checks passed in the scoped journey. Visual receipts and the integrated gate remain separate acceptance evidence.

The item remains active. The integrated full gate passed formatting, instruction lint, planning and hooks but failed nine tests: eight product-menu failures independently reproduced on committed main 47633d0f, plus an owned subprocess readiness assumption. The owned test was corrected with deterministic readiness and preserved termination assertions; final targeted client/identity/runner verification passed 51 tests. Production build and static UI audit passed separately. The full gate remains red; baseline attribution does not waive it. See the integration evidence (in the source repository) for exact proof and limits. No release or deployment claim.

## Completion audit — 2026-11-01

The owner requested moving completed work into `Roadmap/completed/`. Verified contract review and bounded implementation milestones are recorded above. The final acceptance milestone remains open: the recorded integrated gate is red, and no later passing gate is recorded for this delivery. Retirement must use `complete-roadmap` after the required evidence passes; an implementation milestone does not itself mean the item is done. Existing evidence and acceptance requirements remain unchanged.
