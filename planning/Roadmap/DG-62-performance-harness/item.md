---
type: "Roadmap Item"
title: "Managed workload capacity and browser performance budgets"
description: "Managed workload capacity and browser performance budgets"
tags: ["roadmap", "DG-62", "internal-v1", "azure-internal", "M4", "P0"]
timestamp: "2026-12-07T09:37:04Z"
status: "active"
depends_on: ["DG-74", "DG-75", "DG-76", "DG-58"]
effort: "M (estimate; revalidate before implementation)"
mcp: "n/a: performance budgets, no hosted capability"
milestone: "Now"
priority: "P0"
release: "internal-v1"
source: "planning/Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md"
track: "azure-internal"
---

# DG-62 — Managed workload capacity and browser performance budgets

**Internal V1 priority: professional organization employee platform.** No deferred V2 item is a release prerequisite.

Planning only. Read [CURRENT.md](../plans/current.md), the [deployment concept](../../Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md), and dependency contracts first. This item is not implementation or deployment authorization.

## Finding and scope

Earlier local measurements cover bounded diagrams, not the hosted workload. Size for 400 eligible accounts and 5–10 concurrent sessions without inventing a 400-concurrent requirement.

Measured 2026-10-20 (DG-181 work, scratch timing on a throwaway database): one per-document policy decision (`document.write` facts for a single document) costs about 27 queries and 28 ms, because the facts loader reads documents, folder grants, proposals, subjects, publications and display metadata one at a time; a policy scan costs about 34 ms per item. The component replacement review (DG-110) paid this for every scanned document, so its 5-second pages examined only a few dozen documents and the hosted walk timed out under machine load. `withoutOccurrences` in `server/managed/component-services.mjs` now rules out documents without an occurrence in one read (pages about 4 s in the walk); batching the facts loader for many documents was the remaining fix; on 2026-11-08 the owner approved the hosted read path concept ([RS-28](../../Research/RS-28-hosted-read-path-concept/outputs/2026-11-08-hosted-read-path-concept.md)), and that fix now belongs to [DG-337](../completed/DG-337-hosted-reads-access-once-per-request/item.md), whose stage-0 counters ([DG-336](../completed/DG-336-hosted-read-cost-counters/item.md)) this item's load test reuses.

## Progress (2026-12-01)

Status stays `active`: the local load test is built, the representative sizes and the 10-session run are not (the 10-session run was done on 2026-12-20; see Milestones).

- Done, local slice 1 (2026-11-24): `pnpm load:managed` records its environment and workload, and a deliberate slowdown fails the budget.
- Done, local slice 2 (2026-12-01): each session also publishes, copies and downloads, the test walks history pages under a page-size guard, and it samples the database connections in use (`--ephemeral` only). Run on this machine, 3 sessions for 0.3 minutes, under a load of 50 to 60: passed, 0 leaks, 0 data-loss findings.
- Left: step 1 (the owner's representative document sizes, reference depth and history volume, an owner step tracked in the pilot acceptance item [DG-456](../DG-456-pilot-acceptance/item.md)); the 10-session timing run; blob throughput, cold start and restart, browser responsiveness; Azure sizing, cost and regression gates (steps 3 to 5).
- Next concrete step: once the owner's sizes are recorded, run `node scripts/load-managed.mjs --ephemeral --sessions 10` in the supervisor's proof window (never while the night proof runs) and record the p95 figures here.

## Milestones

Rewritten as checkboxes on 2026-12-20 (supervisor decision, option A): the plan below had none, so `okf status` could never offer the item. The owner-only and live parts are in the pilot acceptance item [DG-456](../DG-456-pilot-acceptance/item.md): the owner's workload sizes (step 1), and Azure region, tier and sizing with the ten-session three-person load test against the live installation's sign-in (steps 3 and 5 on Azure).

- [x] Ten concurrent sessions complete without data loss, cross-user leaks, connection exhaustion or unbounded history queries: the proof run of `pnpm load:managed --ephemeral --json` on main `550dbc85e` (2026-12-20, recorded under [DG-339](../completed/DG-339-hosted-events-and-safety-nets/log.md)) exited 0: 7205 requests, every one of 40 routes under the proposed 1000 ms p95 (highest 791 ms), 0 leaks, 0 data-loss findings, 80 history walks within their page guard, database connections peaked at 13. A development server on this machine, not a release image and not Azure.
- [x] A deliberate regression fails a selected budget, and the results do not equate account count with concurrent load: `--inject-delay GET:/api/v1/personal:1200` failed with `GET personal: p95 1222 ms is over 1000 ms` (exit 1) while the same run without it passed (2026-11-24, `bb3edebc9`); the summary's `workload` counts concurrent sessions and distinct people, never accounts.
- [ ] The load test runs on a release-derived local image (the local image, built FROM the release web image): one person, up to 8 sessions, no leak probes (they need a second person); the summary records the image id and labels.
- [ ] Blob throughput is measured: picture uploads and downloads in the load test, in MB/s and per-route p95, under a proposed budget.
- [ ] Cold start and restart are timed on the same image: from container start until `/health/ready` answers 200, and again after a restart, under proposed budgets.
- [ ] Browser responsiveness is measured: the key screens and interactions timed in a browser over several rounds, under proposed budgets.

## Steps and checks

1. Define representative document sizes/reference depth/history volume with the owner; retain existing layout/particles/lens/Home baselines.
2. Generate isolated multi-folder documents, revision histories, assets, and 10 concurrent read/edit/copy/compare/approve/download sessions.
3. Measure API p95, save/conflict rates, DB/connection use, history pagination, blob throughput, cold/restart behavior, and browser responsiveness.
4. Validate a proposed sub-second p95 for routine metadata reads/saves separately from layout/export work; finalize budgets before treating them as contractual.
5. Record smallest adequate Azure sizing, cost inputs, capacity headroom, storage growth, and regression gates.

## Acceptance

- Ten concurrent representative sessions complete without data loss, cross-user leaks, connection exhaustion, or unbounded history queries.
- Measured results identify region/tier, fixture sizes, release image, and latency distribution.
- A deliberate regression fails a selected budget and the results do not equate account count with concurrent load.

## Validation and evidence

Load test against isolated managed infrastructure, browser performance/keyboard checks, representative large history/ref graphs, and comparison with existing local rendering budgets.

Record the tested commit/image/environment and actual outcomes. Do not label pending CI, mocked corporate integration, or unexercised recovery as verified. UI changes need browser evidence; data/security changes need direct negative and transaction tests. Preserve the current local-mode workflow.

## Prerequisites and stop conditions

Maximum document complexity and budget thresholds are proposed until agreed/measured; do not quote a fixed Azure cost without the approved region/tier/pricing.

Stop the affected implementation slice if a required policy, API compatibility decision, or external authorization is missing; continue independent authorized work. The common constraints in CURRENT.md apply.

## Original roadmap metadata

Preserved verbatim from `roadmap/DG-62-performance-harness.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-62
title: "Managed workload capacity and browser performance budgets"
status: planned
priority: P0
track: azure-internal
milestone: M4
effort: M (estimate; revalidate before implementation)
depends_on: [DG-74, DG-75, DG-76, DG-58]
source: docs/2026-10-02-azure-deployment-concept.md
updated: 2026-10-02
release: internal-v1
```
