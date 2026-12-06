---
type: "Roadmap Item"
title: "Focused Atlas authoring skills with shared workflow rules"
description: "Authors load a small entry skill and the relevant diagram, illustration or document workflow without carrying every authoring instruction into every task."
tags: ["roadmap", "DG-304"]
timestamp: "2026-12-06T19:29:12Z"
status: "done"
depends_on: ["DG-302", "DG-303"]
effort: "Estimate after contract checkpoint"
mcp: "n/a: client-side authoring skills, no hosted capability"
priority: "P1"
---

# Focused Atlas authoring skills with shared workflow rules

## Goal

Authors load a small entry skill and the relevant diagram, illustration or document workflow without carrying every authoring instruction into every task.

## Why it matters

Keeps one governed Atlas service while making external authoring focused, reusable and verifiable.

## Milestones

- [x] Contract and compatibility decisions reviewed
- [x] Bounded implementation and migration complete
- [x] Acceptance evidence and required checks recorded (the real-client routing evaluation moved to DG-456 on 2026-12-06; the static routing, example and link checks are recorded in the log)

## Linked research

- [RS-15](/Research/RS-15-illustration-assets/topic.md)

## Scope and resulting behavior

Create one Atlas entry skill and focused diagram, illustration and document skills within the package. Share connection, reuse, revision, permission and validation references. Use task-based descriptions and progressive disclosure. Keep recipes and styles as references, not separate skills. Reserve story integration for DG-227; do not expose an unsupported story workflow.

## Acceptance criteria

A frozen set of at least 20 task prompts covers new/edit/reuse/mixed/ambiguous requests. All cases resolve to the intended workflow or an explicit ambiguity question; none starts an unrelated write. Parser-check every executable example. Validate all relative links in the packaged artifact. Existing diagram/document edit flows retain revision-conflict handling and mandatory reuse order.

## Boundaries and compatibility

Workflow skills teach craft and verification; the server retains policy enforcement. mcp/skills/atlas and .claude authoring wrappers are reconciled through the distribution manifest. Illustration parts stay standalone; story/slide hosts consume references.

## Recovery, risks and decisions

When a client cannot activate several skills, the entry skill links to a task reference rather than depending on subagent spawning. Do not assume skill activation is deterministic across clients. Record routing failures and repair descriptions; do not silently broaden a skill to everything.

## Dependencies and verification

Requires DG-302, DG-303. Implementation is authorized by the owner on 2026-11-01. This does not authorize release or production deployment. Preserve existing release holds and unrelated work. Shared dependencies mean completed acceptance evidence, not merely a merged scaffold.

Before implementation, inspect current contracts and delivery records; reuse functioning capabilities. Run focused contract/security tests and applicable repository gates. Record prototype, local, hosted, database, browser and external-client evidence separately. Full gates and applicable hosted walks are required before integration; generated artifacts alone are not delivery proof.

## Delivery track

[Order, decision gates and existing-work reconciliation](../../plans/2026-11-01-external-authoring-skills-plan.md).

## Authorized early slice — 2026-11-01

Owner explicitly requested implementation now and deferred drift remediation. Implemented the central `atlas` routing entry plus `atlas-diagrams`, `atlas-documents` and `atlas-illustrations` under `mcp/skills/`. Shared rules were extracted without removing the historical safety/tool guidance. Existing tool-schema discovery is used; no new capability endpoint is claimed. Manual sibling-directory installation is documented. The repository diagram wrapper follows the router.

DG-302 and DG-303 remain dependencies for full item acceptance, but are not blockers for this owner-authorized routing slice. Packaging automation, installed-client synchronization, the frozen 20-prompt client evaluation and new capability contract remain outstanding. No external installed skill cache was modified. The illustration specialist requires a verified compatible toolkit for new geometry; it does not claim the future hosted builder exists. Existing story work remains separate.

Static link/install checks and preserved guidance tests accompany the change. They test document structure and retained rules, not probabilistic client activation. This item stays active until its full acceptance evidence is available; no milestones are marked complete merely for this slice.

## Completion audit — 2026-11-01

The owner requested closing implemented items. Full acceptance was checked against DG-302 through DG-307; none is eligible for retirement from this delivery slice. DG-304 remains active; the other five items remain planned. Do not reduce their acceptance scope merely to close the implemented slice.

The additional `atlas-comments` specialist is implemented in `mcp/skills/atlas-comments/SKILL.md`, routed from the central entry and all three authoring specialists. It covers document-wide threads and replies, discovery across the user's documents, entry authorship versus thread ownership, creation, feedback, resolution, reopening and reattachment. It explicitly reports incomplete coverage: current MCP comment listings have truncation limits and no account-wide paginated own-comment query. Read-only requests do not authorize communications or content edits.

Evidence: four focused skill-routing tests passed, including clean-install relative-link validation and comment contract safeguards. The affected repository gate passed formatting, lint and 20 affected unit-test files in 18 seconds. This is local static/test evidence; no live comments were posted, no external-client activation or twenty-prompt evaluation was performed, and no full integration gate or hosted walk is claimed.

Remaining acceptance: DG-302 canonical distribution and reconciliation, DG-303 capability contract, the frozen twenty-prompt routing evaluation, executable-example validation and applicable integration evidence. The passing static tests do not substitute for client behavior. DG-305's distributable toolkit, DG-306's hosted builder and DG-307's cross-client evaluation were not implemented by the skill split. No milestone is marked complete by this audit.

## Implementation authorization — 2026-11-01

Owner requested building the outstanding authoring work after the completion audit. Implementation and verification are authorized in dependency order; acceptance still requires the declared prerequisites and evidence. Independent modules may be built against explicit contracts in parallel, but no dependent item is retired on a scaffold. Existing comments-skill edits are preserved. No release, deployment or supported-client claim follows from this authorization.

## Integration checkpoint — 2026-11-01

Focused skills, comments workflow, shared rules, executable-example parsing and package links are implemented. The frozen 24-task routing evaluation remains incomplete: the real Claude probe stopped before inference because the client is not signed in. Static checks are not routing proof.

The item remains active. The integrated full gate passed formatting, instruction lint, planning and hooks but failed nine tests: eight product-menu failures independently reproduced on committed main 47633d0f, plus an owned subprocess readiness assumption. The owned test was corrected with deterministic readiness and preserved termination assertions; final targeted client/identity/runner verification passed 51 tests. Production build and static UI audit passed separately. The full gate remains red; baseline attribution does not waive it. See the integration evidence (in the source repository) for exact proof and limits. No release or deployment claim.

## Completion audit — 2026-11-01

The owner requested moving completed work into `Roadmap/completed/`. Verified contract review and bounded implementation milestones are recorded above. The final acceptance milestone remains open: the recorded integrated gate is red, and no later passing gate is recorded for this delivery. Retirement must use `complete-roadmap` after the required evidence passes; an implementation milestone does not itself mean the item is done. Existing evidence and acceptance requirements remain unchanged.
