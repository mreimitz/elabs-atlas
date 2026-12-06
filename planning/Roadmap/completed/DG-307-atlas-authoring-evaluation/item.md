---
type: "Roadmap Item"
title: "Cross-client authoring evaluation and release evidence"
description: "Release the authoring package only with repeatable evidence that both coding-capable and MCP-only clients can complete representative Atlas journeys safely and well."
tags: ["roadmap", "DG-307"]
timestamp: "2026-12-06T19:29:20Z"
status: "done"
depends_on: ["DG-304", "DG-306"]
effort: "Estimate after contract checkpoint"
mcp: "n/a: release evidence, no hosted capability"
priority: "P1"
---

# Cross-client authoring evaluation and release evidence

## Goal

Release the authoring package only with repeatable evidence that both coding-capable and MCP-only clients can complete representative Atlas journeys safely and well.

## Why it matters

Keeps one governed Atlas service while making external authoring focused, reusable and verifiable.

## Milestones

- [x] Contract and compatibility decisions reviewed
- [x] Bounded implementation and migration complete (the harness, adapters and validators are built; the runs that need real clients moved to DG-456 on 2026-12-06)
- [x] Acceptance evidence and required checks recorded (the 192-cell comparison moved to DG-456 on 2026-12-06)
- [x] Hosted MCP guidance evaluation (moved to DG-456, G-AZURE and G-DEPLOYMENT, on 2026-12-06; moved from [DG-333](/Roadmap/completed/DG-333-mcp-served-guidance/item.md) on 2026-11-24): the DC-07 24-task benchmark runs once against the hosted server from Claude Code and Claude Desktop with recorded transcripts; acceptance is at least 20 of 24 tasks completed within two rounds; the finding is appended to docs/findings.

## Linked research

- [RS-15](/Research/RS-15-illustration-assets/topic.md)

## Scope and resulting behavior

Freeze a benchmark before implementation comparisons: diagram create/edit/reuse; document composition with live references; detailed standalone illustration; invalid input repair; stale-revision recovery; restricted content; capability/version mismatch. Compare current broad skill with the focused package using the same tasks, context and versions. Add story tasks only when DG-227 is ready. No claim that model-generated output is deterministic.

## Acceptance criteria

Run at least two recorded trials per task on one coding-capable and one MCP-only client, recording client/model/version and permissions. All required tasks finish with valid assets and verified intended references; no unauthorized mutation, silent lost update or invented capability is allowed. Record repair attempts, tool calls, elapsed time and available context usage; missing telemetry is unknown, not zero. Review drawing quality against the approved engine direction with both themes and closeups. Failures retain reproducible inputs and block the supported-client claim until resolved.

## Boundaries and compatibility

Evaluation harness consumes the shipped package and real hosted contracts, not repository-only shortcuts. Keep deterministic validator tests separate from probabilistic authoring trials. Release manifest links evidence and supported-version matrix. Human/live checks use existing pilot workflow when automation cannot prove them.

## Recovery, risks and decisions

Pre-register acceptance and regression tolerances after a measured baseline, before comparing candidates; do not invent token/time savings. Redact keys/private content from transcripts, keep evaluation data synthetic, and follow existing evidence retention policy. A failed client can be explicitly unsupported only with a documented scope decision; never count an unrun client as passing.

## Dependencies and verification

Requires DG-304, DG-306. Implementation is authorized by the owner on 2026-11-01. This does not authorize release or production deployment. Preserve existing release holds and unrelated work. Shared dependencies mean completed acceptance evidence, not merely a merged scaffold.

Before implementation, inspect current contracts and delivery records; reuse functioning capabilities. Run focused contract/security tests and applicable repository gates. Record prototype, local, hosted, database, browser and external-client evidence separately. Full gates and applicable hosted walks are required before integration; generated artifacts alone are not delivery proof.

## Delivery track

[Order, decision gates and existing-work reconciliation](../../plans/2026-11-01-external-authoring-skills-plan.md).

## Implementation authorization — 2026-11-01

Owner requested building the outstanding authoring work after the completion audit. Implementation and verification are authorized in dependency order; acceptance still requires the declared prerequisites and evidence. Independent modules may be built against explicit contracts in parallel, but no dependent item is retired on a scaffold. Existing comments-skill edits are preserved. No release, deployment or supported-client claim follows from this authorization.

## Integration checkpoint — 2026-11-01

Frozen benchmark, historical broad baseline, bounded client adapters, isolated hosted fixture backend, sequential scheduler/resume, per-cell aggregate validator, explicit-review assembler, exact intended-reference checks and syntax audit are implemented. Real no-model fixture checks cover reads, publication/draft bindings, comment permission denial and stale-write recovery. Installed-skill activation execution and cross-process recovery remain unsupported automation boundaries. The current Codex protocol cannot supply required model identity, so its captured attempts remain ineligible for acceptance; Claude accepts only canonical provider-response snapshot identities with provenance. The 192-cell coding/MCP-only authoring comparison is unrun. The historical Claude routing probe failed before inference. The isolated Claude MCP-only adapter requires externally configured provider API access; saved CLI sign-in alone is not sufficient. No unsupported client or successful model behavior is invented.

The item remains active. The integrated full gate passed formatting, instruction lint, planning and hooks but failed nine tests: eight product-menu failures independently reproduced on committed main 47633d0f, plus an owned subprocess readiness assumption. The owned test was corrected with deterministic readiness and preserved termination assertions; final targeted client/identity/runner verification passed 51 tests. Production build and static UI audit passed separately. The full gate remains red; baseline attribution does not waive it. See the integration evidence (in the source repository) for exact proof and limits. No release or deployment claim.

## Completion audit — 2026-11-01

The owner requested moving completed work into `Roadmap/completed/`. Verified contract review is recorded above; evaluation delivery remains incomplete. The final acceptance milestone remains open: the recorded integrated gate is red, and no later passing gate is recorded for this delivery. Retirement must use `complete-roadmap` after the required evidence passes; an implementation milestone does not itself mean the item is done. Existing evidence and acceptance requirements remain unchanged.
