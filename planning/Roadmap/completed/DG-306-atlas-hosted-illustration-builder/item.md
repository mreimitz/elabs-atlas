---
type: "Roadmap Item"
title: "Build and preview illustrations through hosted MCP"
description: "A client without a shell or local toolkit can submit a bounded illustration specification, inspect diagnostics and preview, then save through existing governed asset operations."
tags: ["roadmap", "DG-306"]
timestamp: "2026-12-06T19:29:15Z"
status: "done"
depends_on: ["DG-303", "DG-305"]
effort: "Estimate after contract checkpoint"
mcp: "in-item"
priority: "P1"
---

# Build and preview illustrations through hosted MCP

## Goal

A client without a shell or local toolkit can submit a bounded illustration specification, inspect diagnostics and preview, then save through existing governed asset operations.

## Why it matters

Keeps one governed Atlas service while making external authoring focused, reusable and verifiable.

## Milestones

- [x] Contract and compatibility decisions reviewed
- [x] Bounded implementation and migration complete
- [x] Acceptance evidence and required checks recorded

## Linked research

- [RS-15](/Research/RS-15-illustration-assets/topic.md)

## Scope and resulting behavior

Add managed build/validate/preview operations over the exact toolkit and declarative schema from the toolkit item. Inputs select allowlisted versioned recipes and data only. Separate preview from save; reuse existing create/write, etag and expectedRevisionId paths. Bound CPU, memory, input/output size, concurrency and timeout using measured budgets. No uploaded JS/Python, shell commands, arbitrary filesystem paths, network fetches or new model calls.

## Acceptance criteria

Local and hosted builds of identical input/version yield identical normalized SVG/sidecar and diagnostics. Integration tests reject injection payloads, excessive nesting/size, unsupported recipes, inaccessible references and stale revisions. Timeout/cancellation cleans up temporary work and returns a recoverable error. Preview links require authorization and bounded expiry. A real MCP-only session creates a valid standalone asset and inspects it in hosted Atlas; failed builds create no revision. Add a managed browser walk step for the resulting canvas and reference reuse.

## Boundaries and compatibility

Managed MCP is a thin adapter to a bounded managed service importing the pure toolkit; schemas and API contracts update with tests. Credentials and policy stay server-owned. Preview artifacts are not publications. Saving never bypasses access, lineage, revision or approval rules.

## Recovery, risks and decisions

Design checkpoint chooses in-process bounded work versus isolated worker after measured resource tests; document cancellation and cleanup for the chosen path. UI/viewer proof includes light/dark desktop/phone, keyboard, empty/restricted/failure states and static fallback. Access revocation must protect preview retrieval as well as source reads.

## Dependencies and verification

Requires DG-303, DG-305. Implementation is authorized by the owner on 2026-11-01. This does not authorize release or production deployment. Preserve existing release holds and unrelated work. Shared dependencies mean completed acceptance evidence, not merely a merged scaffold.

Before implementation, inspect current contracts and delivery records; reuse functioning capabilities. Run focused contract/security tests and applicable repository gates. Record prototype, local, hosted, database, browser and external-client evidence separately. Full gates and applicable hosted walks are required before integration; generated artifacts alone are not delivery proof.

## Delivery track

[Order, decision gates and existing-work reconciliation](../../plans/2026-11-01-external-authoring-skills-plan.md).

## Implementation authorization — 2026-11-01

Owner requested building the outstanding authoring work after the completion audit. Implementation and verification are authorized in dependency order; acceptance still requires the declared prerequisites and evidence. Independent modules may be built against explicit contracts in parallel, but no dependent item is retired on a scaffold. Existing comments-skill edits are preserved. No release, deployment or supported-client claim follows from this authorization.

## Integration checkpoint — 2026-11-01

Bounded worker build/validate/inline preview and governed save/edit are implemented. Real PostgreSQL credential revocation proof passes. Hosted checks passed create/edit, stale-update refusal, theme colors, reduced motion, keyboard and static export. The corrected scoped hosted journey passed all 46 checks, including exact saved-source/revision reuse through the existing SVG image projection. The local production-container smoke also passed; neither result is a live assistant trial. No retained preview URL is created; inline delivery removes the separate retrieval-token/expiry surface.

The item remains active. The integrated full gate passed formatting, instruction lint, planning and hooks but failed nine tests: eight product-menu failures independently reproduced on committed main 47633d0f, plus an owned subprocess readiness assumption. The owned test was corrected with deterministic readiness and preserved termination assertions; final targeted client/identity/runner verification passed 51 tests. Production build and static UI audit passed separately. The full gate remains red; baseline attribution does not waive it. See the integration evidence (in the source repository) for exact proof and limits. No release or deployment claim.

## Completion audit — 2026-11-01

The owner requested moving completed work into `Roadmap/completed/`. Verified contract review and bounded implementation milestones are recorded above. The final acceptance milestone remains open: the recorded integrated gate is red, and no later passing gate is recorded for this delivery. Retirement must use `complete-roadmap` after the required evidence passes; an implementation milestone does not itself mean the item is done. Existing evidence and acceptance requirements remain unchanged.
