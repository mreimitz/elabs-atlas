---
type: "Roadmap"
title: "Internal V1 delivery plan — professional organization platform"
description: "The governing Internal V1 delivery plan: scope, stages M0-M5, acceptance ownership and control."
tags: ["roadmap", "plan"]
timestamp: "2026-10-10T15:35:25Z"
status: "active"
---

# Internal V1 delivery plan — professional organization platform

Date: 2026-10-02. Status: **implementation started; managed platform not yet complete**. This replan follows the owner's instruction to prioritize the organization's internal platform and postpone DG-29/32/33/39/40/63/66 to V2.

Read with [PRODUCT.md](../../../PRODUCT.md), the [Azure architecture](../../Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md), and [CURRENT](current.md). The owner authorized implementation with subagents on 2026-10-02. Corporate provisioning, spending, external messaging, and production promotion remain separate external actions.

## 1. Scope and measurable outcome

Internal V1 delivers one professional employee service: corporate identity and eligibility; centrally managed folders/ownership; durable personal editing and reviewed publication; complete saved history; reliable release automation; and accountable recovery/operation. Existing authoring features are preserved, not expanded into another feature-development wave.

Accepted baseline: 400 eligible users, 5–10 concurrent, access from anywhere under the organization sign-in/security policies, no employee GitHub accounts, source-linked managed-copy revocation, owner/folder-owner self-approval, inherited/restrictable folder access, all saved versions retained while the document exists, ungoverned downloads, automatic stable releases, <=1-hour data-loss target and <=4-hour in-region recovery target.

## 2. Scope boundary

| In internal V1                                                              | Not a V1 dependency                                                 |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Entra authentication, employee eligibility, sessions, offboarding           | External guests, anonymous links, multi-organization tenancy        |
| Folder grants, restricted subfolders, ownership and recovery administration | Catalog insertion/palette expansion (DG-29, V2)                     |
| Exact-YAML revisions, assets, concurrency, import and data migration        | Advanced presenter/recording features (DG-32, V2)                   |
| Private copies, proposals, owner approval including self-approval           | Live-ops/phase/metrics feature layer (DG-33, V2)                    |
| Internal publication links, comparison, restore, current download formats   | Vendor profiles (DG-39) and editable PowerPoint (DG-40), V2         |
| Azure infrastructure, checks, release promotion/rollback and backups        | Library harvest (DG-63, V2)                                         |
| Security, audit, monitoring, service ownership and release acceptance       | Formal onboarding/adoption program (DG-66, V2)                      |
| Approved employee test accounts and operator handover                       | Cohort recruitment, training videos, office hours, adoption targets |

DG-34/41/42 remain unscheduled. DG-82 is optional; keep hosted MCP disabled without its independent authorization/identity evidence. None is required to ship the web platform.

## 3. Delivery stages

### M0 — contracts and feasibility

Work: [DG-71](../completed/DG-71-platform-decisions-contracts/item.md). Begin infrastructure/identity feasibility, threat modeling, asset inventory, and operational-owner identification here.

Deliver: one permission matrix, versioned API/data model, revision/publication invariants, allowed employee-group model, and a decision register with responsible people and gating dates. Confirm corporate region, network, identities, runner connectivity, budget, retention and revocation constraints before dependent work.

Exit: the accepted business rules have test cases; unresolved prerequisites are assigned and bound to a later gate rather than silently assumed. Authentication and Azure feasibility are checked before committing to a delivery estimate.

### M1 — deployable foundation and corporate sign-in

Work: DG-57 -> DG-60 -> DG-74 -> DG-61 -> DG-78 -> DG-72, respecting each item's dependencies.

Deliver: production backend sharing local contracts/spec code; exact-YAML persistence and safe schema migration; frozen compatibility corpus; repeatable isolated Azure environment; container/image provenance; baseline CI; real employee sign-in and durable sessions.

Exit: an approved employee can authenticate to the test service; unauthenticated/incorrect-tenant access fails; revisions persist through restart; local mode still opens/edits/exports. Test data is separate from production. No real shared content is exposed before M2 authorization passes.

### M2 — enforceable access and administration

Work: DG-73 -> DG-56. Folder management no longer waits for private-copy/proposal UI.

Deliver: group-to-folder policy, inherited and restricted children, ownership management, source revocation, direct-route/event/search/asset checks, and administration screens driven by real server decisions.

Exit: two employee accounts prove permitted and denied access through UI and direct requests. Moving folders/documents cannot silently broaden restricted history. Offboarding and ownerless-resource recovery have an accountable path.

### M3 — complete the collaboration workflow

Work: DG-75 -> DG-76 -> DG-77 -> DG-58 -> DG-65.

Deliver: managed private copies, immutable proposal snapshots, authorized self-approval, atomic publication/audit, pinned reference snapshots, history/diff/restore, authenticated internal links and existing downloads, and approved soft-delete/retention behavior.

Exit: edit -> propose -> approve -> publish -> compare -> restore works without a GitHub account. Concurrent/stale writes cannot silently overwrite; rejected proposals do not alter publications. Every accepted content-changing save remains in history. Permanent purge stays off until policy is approved.

### M4 — automatic delivery and reliable operation

Work: DG-79, DG-80, DG-81, DG-59, DG-64, DG-62. Security/operations design starts in M0; this stage completes integrated proof.

Deliver: private-repo stable-release workflow, immutable promotion, compatibility-aware application rollback, protected backups and exercised restore, dashboards/alerts, asset notices, negative-security cases, and capacity/cost evidence for ten concurrent sessions.

Exit: a release promotes in the approved rehearsal environment; a bad release is stopped/rolled back while user writes survive. Recovery proves <=1-hour data loss and <=4-hour restoration including assets and access reconciliation. Runtime cannot delete protected recovery copies. Operators can diagnose failed saves/releases/backups.

### M5 — initial production acceptance and handover

Work: DG-83 (in the source repository), directly dependent on the required platform evidence. There is no DG-66 or V2 dependency.

Deliver: actual environment/commit/image acceptance record, authorized initial promotion, operator handover, and activation of automatic stable-release deployment. Verify the critical employee workflows with approved employee test accounts and repeat relevant checks after promotion.

Exit: required security/IT/data decisions are resolved, operations have named owners, and acceptance evidence is real. The platform does not wait for a formal onboarding program, customer adoption metric, or feature showcase.

## 4. Acceptance ownership

| Criterion                                                         | Primary items       |
| ----------------------------------------------------------------- | ------------------- |
| Corporate eligibility and secure sessions                         | DG-72               |
| Folder policy, restricted descendants, owner admin and revocation | DG-73, DG-56        |
| Exact revisions, concurrency, migration and assets                | DG-74, DG-60        |
| Personal copies and source confidentiality                        | DG-75               |
| Reviewed publication, self-approval, stale-base rejection         | DG-76               |
| Complete history, meaningful diff, restore without rewriting      | DG-77               |
| Authenticated publication/downloads and unmanaged-export boundary | DG-58               |
| Deletion/retention/classification decisions                       | DG-65               |
| Repeatable isolated environments and least-privilege identities   | DG-78               |
| Automated stable releases and safe fallback                       | DG-79, DG-61        |
| Recovery targets and backup protection                            | DG-80               |
| Monitoring, audit and operator accountability                     | DG-81               |
| Actual shipped asset review, negative security and capacity       | DG-59, DG-64, DG-62 |
| Integrated launch evidence and authorization                      | DG-83               |

## 5. Failure and operational boundaries

- Unknown/unavailable required identity or policy state fails closed; managed mode never falls back to local unauthenticated behavior.
- Save failures keep unsaved changes visible; only acknowledged commits appear as saved.
- Stale revisions/proposals return a recoverable conflict; renewed content needs renewed review.
- Application rollback retains new user data. A destructive database restore is a separate recovery procedure.
- Production automatic updates activate only after initial readiness acceptance. Failed/quarantined releases are not reinstalled by reconciliation.
- Restores reconcile current access before reopening. Downloads and already delivered content cannot be recalled.

## 6. Planning and control

There are **21 required internal V1 work packages**, one optional MCP package, seven explicitly deferred V2 packages, and three unscheduled items. Dependency validation must prove that the V1 closure excludes every V2/unscheduled/disabled-optional package.

Do not reinterpret “professional” as a requirement for Kubernetes, active-active regions, microservices, or a new design system. The priorities are a coherent permission model, data integrity, safe change management, observability, recovery, usable employee/admin flows, and maintainable boundaries.

The prior 12–18 engineer-week allowance is historical preliminary sizing, not a new commitment. Re-estimate the 21 V1 packages after the identity/infrastructure feasibility and contract work; removing the enablement program does not remove security, acceptance, or operating work. Corporate provisioning lead time remains separate.

Implementation is authorized. The first tranche covers DG-71 contracts and the DG-57 managed server/container foundation; full persistence, identity, authorization, and employee workflows remain subsequent work. Ask unresolved business decisions one concise question at a time, retain prior answers, and distinguish verified outcomes from planned capabilities.
