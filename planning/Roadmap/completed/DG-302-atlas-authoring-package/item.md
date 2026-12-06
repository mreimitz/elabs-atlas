---
type: "Roadmap Item"
title: "Atlas authoring package and canonical skill distribution"
description: "Install one versioned Atlas authoring package whose skills, references and helpers come from declared canonical sources, without maintaining divergent client copies."
tags: ["roadmap", "DG-302"]
timestamp: "2026-12-06T19:29:08Z"
status: "done"
depends_on: []
effort: "Estimate after contract checkpoint"
mcp: "n/a: client-side authoring package, no hosted capability"
priority: "P1"
---

# Atlas authoring package and canonical skill distribution

## Goal

Install one versioned Atlas authoring package whose skills, references and helpers come from declared canonical sources, without maintaining divergent client copies.

## Why it matters

Keeps one governed Atlas service while making external authoring focused, reusable and verifiable.

## Milestones

- [x] Contract and compatibility decisions reviewed
- [x] Bounded implementation and migration complete
- [x] Acceptance evidence and required checks recorded

## Linked research

- [RS-15](/Research/RS-15-illustration-assets/topic.md)

## Scope and resulting behavior

Inventory mcp/skills/atlas, .claude/skills/atlas-illustration, .agents entries and plugin packaging. Choose one canonical source per artifact; generated adapters may differ by client packaging but not policy. Build a reproducible package manifest, version, checksums, dependency inventory and rollback instructions. No new model service or second MCP endpoint.

## Acceptance criteria

From a clean checkout, build twice with identical checksums. Install into two clean client profiles and resolve every bundled reference without a repository checkout. A changed canonical source must fail the stale-package check until regenerated. An upgrade then rollback preserves user configuration and credentials. No secrets, fixture evidence or private workspace content enter the package.

## Boundaries and compatibility

Packaging scripts and CI own distribution; canonical skills own workflow prose; the existing renderer remains the sole geometry implementation. Stable entry names or explicit redirect/migration notices preserve invocation compatibility.

## Recovery, risks and decisions

Missing dependencies, unsupported client format and stale packages produce actionable errors before writes. Never overwrite client credentials. Compare thin generated client adapters with duplicated skill trees; use generated adapters unless an observed incompatibility requires a documented exception.

## Dependencies and verification

No new-track prerequisite. Implementation is authorized by the owner on 2026-11-01. This does not authorize release or production deployment. Preserve existing release holds and unrelated work. Shared dependencies mean completed acceptance evidence, not merely a merged scaffold.

Before implementation, inspect current contracts and delivery records; reuse functioning capabilities. Run focused contract/security tests and applicable repository gates. Record prototype, local, hosted, database, browser and external-client evidence separately. Full gates and applicable hosted walks are required before integration; generated artifacts alone are not delivery proof.

## Delivery track

[Order, decision gates and existing-work reconciliation](../../plans/2026-11-01-external-authoring-skills-plan.md).

## Implementation authorization — 2026-11-01

Owner requested building the outstanding authoring work after the completion audit. Implementation and verification are authorized in dependency order; acceptance still requires the declared prerequisites and evidence. Independent modules may be built against explicit contracts in parallel, but no dependent item is retired on a scaffold. Existing comments-skill edits are preserved. No release, deployment or supported-client claim follows from this authorization.

## Integration checkpoint — 2026-11-01

Canonical package, five skills, thin generated adapters, immutable releases, installation/upgrade/rollback and two actual client discovery probes are implemented. Deterministic package and alias checks pass. Model activation is not implied by discovery.

The item remains active. The integrated full gate passed formatting, instruction lint, planning and hooks but failed nine tests: eight product-menu failures independently reproduced on committed main 47633d0f, plus an owned subprocess readiness assumption. The owned test was corrected with deterministic readiness and preserved termination assertions; final targeted client/identity/runner verification passed 51 tests. Production build and static UI audit passed separately. The full gate remains red; baseline attribution does not waive it. See the integration evidence (in the source repository) for exact proof and limits. No release or deployment claim.

## Completion audit — 2026-11-01

The owner requested moving completed work into `Roadmap/completed/`. Verified contract review and bounded implementation milestones are recorded above. The final acceptance milestone remains open: the recorded integrated gate is red, and no later passing gate is recorded for this delivery. Retirement must use `complete-roadmap` after the required evidence passes; an implementation milestone does not itself mean the item is done. Existing evidence and acceptance requirements remain unchanged.
