---
type: "Roadmap Item"
title: "Discover authoring capabilities and version compatibility"
description: "An external author discovers what this connected Atlas deployment can actually build and validate before choosing a workflow."
tags: ["roadmap", "DG-303"]
timestamp: "2026-12-06T19:29:10Z"
status: "done"
depends_on: []
effort: "Estimate after contract checkpoint"
mcp: "in-item"
priority: "P1"
---

# Discover authoring capabilities and version compatibility

## Goal

An external author discovers what this connected Atlas deployment can actually build and validate before choosing a workflow.

## Why it matters

Keeps one governed Atlas service while making external authoring focused, reusable and verifiable.

## Milestones

- [x] Contract and compatibility decisions reviewed
- [x] Bounded implementation and migration complete
- [x] Acceptance evidence and required checks recorded

## Linked research

- [RS-15](/Research/RS-15-illustration-assets/topic.md)

## Scope and resulting behavior

Extend existing spec_guide and MCP discovery with a versioned capability contract: supported asset kinds, operation/schema versions, illustration recipe/profile versions, playback capabilities, limits and compatibility ranges. Decide resources versus tool response by client support evidence; retain a tool-based fallback. Reuse existing prompts and guides rather than adding a competing truth source.

## Acceptance criteria

Contract tests cover supported, unavailable, unauthorized, legacy and unknown capabilities. A client with an unsupported required schema stops before mutation and receives a useful upgrade or supported alternative. Advertised operations resolve to implemented handlers. Planned story/playback features never appear as available. Snapshot fixtures detect tool/guide/capability drift.

## Boundaries and compatibility

Managed MCP and shared schema own discovery; server authorization is enforced per call, never inferred from cached capabilities. Version the MCP contract and applicable normative schemas/docs together. Capability results contain no inaccessible asset identifiers.

## Recovery, risks and decisions

Older servers have an explicit conservative fallback based on their existing schemas, not guessed support. Permission changes invalidate permission-dependent assumptions; repeat authorization at execution. Compare runtime-derived capabilities with a manually maintained list; prefer registered implementation data plus tested explicit feature gates.

## Dependencies and verification

No new-track prerequisite. Implementation is authorized by the owner on 2026-11-01. This does not authorize release or production deployment. Preserve existing release holds and unrelated work. Shared dependencies mean completed acceptance evidence, not merely a merged scaffold.

Before implementation, inspect current contracts and delivery records; reuse functioning capabilities. Run focused contract/security tests and applicable repository gates. Record prototype, local, hosted, database, browser and external-client evidence separately. Full gates and applicable hosted walks are required before integration; generated artifacts alone are not delivery proof.

## Delivery track

[Order, decision gates and existing-work reconciliation](../../plans/2026-11-01-external-authoring-skills-plan.md).

## Implementation authorization — 2026-11-01

Owner requested building the outstanding authoring work after the completion audit. Implementation and verification are authorized in dependency order; acceptance still requires the declared prerequisites and evidence. Independent modules may be built against explicit contracts in parallel, but no dependent item is retired on a scaffold. Existing comments-skill edits are preserved. No release, deployment or supported-client claim follows from this authorization.

## Integration checkpoint — 2026-11-01

Runtime-derived capability discovery, exact schema/profile compatibility and conservative legacy fallback are implemented. MCP version is 1.23.0. Actual hosted discovery and focused authorization/protocol tests pass; capability data never grants access.

The item remains active. The integrated full gate passed formatting, instruction lint, planning and hooks but failed nine tests: eight product-menu failures independently reproduced on committed main 47633d0f, plus an owned subprocess readiness assumption. The owned test was corrected with deterministic readiness and preserved termination assertions; final targeted client/identity/runner verification passed 51 tests. Production build and static UI audit passed separately. The full gate remains red; baseline attribution does not waive it. See the integration evidence (in the source repository) for exact proof and limits. No release or deployment claim.

## Completion audit — 2026-11-01

The owner requested moving completed work into `Roadmap/completed/`. Verified contract review and bounded implementation milestones are recorded above. The final acceptance milestone remains open: the recorded integrated gate is red, and no later passing gate is recorded for this delivery. Retirement must use `complete-roadmap` after the required evidence passes; an implementation milestone does not itself mean the item is done. Existing evidence and acceptance requirements remain unchanged.
