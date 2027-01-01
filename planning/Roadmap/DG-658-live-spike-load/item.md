---
type: "Roadmap Item"
title: "Live editing spike D: load"
description: "A load test on three replicas with Redis proves or refutes that live editing holds for about 500 people online and 100 editing at once, and finds where it breaks."
tags: ["roadmap", "DG-658"]
timestamp: "2026-12-31T15:19:11Z"
status: "planned"
milestone: "R2-C"
depends_on: ["DG-655"]
mcp: "n/a: throwaway spike code, nothing hosted"
---

# Live editing spike D: load

## Goal

A load test on three replicas with Redis proves or refutes that live editing holds for about 500 people online and 100 editing at once, and finds where it breaks.

## Why it matters

Owner decision D19 of 2026-12-31 sets that size ([plan](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-plan.md), section 7). The earlier test was four typists on one draft, and the only load proof on record is ten sessions ([DG-62](/Roadmap/DG-62-performance-harness/item.md)). Two designs in the plan are bets until measured: PostgreSQL as the durable log under about 12 small writes a second per typing person, and heavy work on the server's request thread.

## Setup

Three server processes of the relay chosen in [DG-655](/Roadmap/DG-655-live-spike-text-relay/item.md) (both candidates, if that verdict is still open), Redis, and a PostgreSQL of the size the deployment guide documents. 500 open streams; 100 typists at 5 characters a second across 40 drafts, one of them with 16 editors; 10 scripted assistants; 30 minutes.

## Milestones

Each is a pass mark. The targets are proposals; the owner sets the final ones from the numbers.

- [ ] Keystroke to another person's screen: p95 at most 250 ms on one replica, at most 400 ms across replicas
- [ ] Every participant's cursor is visible from every replica
- [ ] Killing a replica mid-run, and a rolling update mid-run, lose and double nothing; clients on the old version are told to reload
- [ ] Event-loop delay p99 at most 50 ms on every replica while 2 MB texts are validated and merged; if missed, with that work moved to worker threads
- [ ] The database's processor is at most half used; connections stay within pool per replica times replicas
- [ ] Behind a proxy that buffers streams, the fallback delivers a change within 2 s
- [ ] Ten times the load is run to find where it breaks first: reported, not a pass mark
- [ ] The finding is written: a Research Output in RS-17 with the verdict per mark, a capacity statement per replica and per database size, and the service targets proposed for the runbook

## Scope

In: throwaway code in `scripts/spikes/rs17/d/`, built in the manner of `scripts/load-managed.mjs`.

Out: the real app's routes ([DG-654](/Roadmap/DG-654-redis-and-shared-limits/item.md) proves the platform at size); any change under `src/` or `server/`.

**Size:** M: one to two weeks.

**Needs:** [DG-655](/Roadmap/DG-655-live-spike-text-relay/item.md), for the relay under test.

**Needed by:** [DG-659](/Roadmap/DG-659-live-editing-contract/item.md).

## Test / gate

No app gate applies. `pnpm words:check` and `pnpm format:check` on the added files. The runs are the proof; each is repeated three times and the worst is reported.

## For the coding agent

- Decisions it rests on ([plan](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-plan.md), sections 1 and 7): D6, D19, D20.
- Read `scripts/load-managed.mjs` for how a load run is shaped here: it names no default server, cleans up what it created, and exits 1 on a loss, a leak or a budget missed.
- State the machine: processors, memory, the PostgreSQL size. A number without its machine is not a finding.
- This is throwaway code. Nothing under `src/` or `server/` changes, and nothing from the spike is copied into the product later; the contract item ([DG-659](/Roadmap/DG-659-live-editing-contract/item.md)) carries what was learned.
- The spike has its own `package.json` inside its folder. Do not add its libraries to the root `package.json` or the lockfile.
- It starts its own PostgreSQL and Redis in Docker. Never point it at the dev server on port 6181 or at any shared database.
- Report every pass mark as met, missed or not tested, with the number. A missed mark is a finding, not a failure to hide.
- Follow `.claude/CLAUDE.md`: list the checks with time estimates first; `pnpm words:check` before READY, because the spike adds text.

## Linked research

- [RS-17](/Research/RS-17-collaboration-comments-history-reviews-views/topic.md): [plan](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-plan.md) section 7
- [Delivery plan](/Roadmap/plans/2026-12-31-live-editing-plan.md)
