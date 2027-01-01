---
type: "Roadmap Item"
title: "More than one app replica: Redis and limits counted once"
description: "Every Atlas installation runs Redis beside the app and PostgreSQL, the limits that are counted per process today are counted once for all replicas, and the app is proven on three replicas."
tags: ["roadmap", "DG-654"]
timestamp: "2026-12-31T15:19:11Z"
status: "planned"
milestone: "R2-C"
mcp: "n/a: no new hosted capability; existing limits keep their documented answers"
---

# More than one app replica: Redis and limits counted once

## Goal

Every Atlas installation runs Redis beside the app and PostgreSQL, the limits that are counted per process today are counted once for all replicas, and the app is proven on three replicas.

## Why it matters

Owner decisions D19 and D20 of 2026-12-31 ([plan](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-plan.md), section 7): Atlas must work at enterprise scale, proven for about 500 people online and 100 editing at once on 2 to 4 replicas, with Redis required in every installation. Today the Azure template runs one replica on purpose, because the MCP and people-search limits are counted per process (`docs/managed-deployment.md`, "Scale"), product policy N4 sizes Atlas for a handful of concurrent users, and the only load proof on record is ten sessions ([DG-62](/Roadmap/DG-62-performance-harness/item.md)). Live editing cannot be at scale on a platform that is not.

## Milestones

- [ ] The owner chooses the server the templates name and the Docker stack runs, recorded here with the date. Facts for the choice ([source note](/Research/RS-17-collaboration-comments-history-reviews-views/sources/2026-12-31-live-collaboration-landscape.md), L81 to L83): on Azure, Azure Managed Redis is the service for new work, because Azure Cache for Redis is being retired; Redis from version 8 is offered under RSALv2, SSPLv1 or AGPLv3; Valkey is BSD 3-Clause. Nothing below starts before this
- [ ] Redis is part of every way Atlas runs: `pnpm dev` (`scripts/dev-managed.mjs`), the local stack (`compose.yaml`), the Azure templates (`infra/azure/main.bicep` with a module of its own: no public access, private endpoint, sign-in by managed identity or a secret in Key Vault, TLS), and every CI job that starts the server. Proof: `pnpm dev` and the local stack start with it; the template builds
- [ ] The server refuses to start without a reachable Redis and says so in one plain line; `/health/ready` reports Redis, `/health/live` does not depend on it. Proof: integration test with Redis absent, and with Redis stopped after start
- [ ] Redis down while the app runs: reads and saves go on, no request answers 5xx because of it, every shared limit falls back to its per-process counter (never to no limit), and the shared state returns by itself when Redis is back. Atlas stores nothing in Redis that may not be lost. Proof: integration test that stops and restarts Redis under requests
- [ ] An inventory in `docs/managed-deployment.md` lists every limit and every cache that is per process today, each with a verdict: counted once for all replicas, or kept per replica with the reason. Known entries: the MCP limits per credential and per person (`server/managed/mcp/rate-limit.mjs`), people search (`server/managed/principal-search.mjs`), invitation and sharing emails per hour (`server/managed/invitation-email.mjs`), open streams per person (`server/managed/event-stream.mjs`, `server/managed/table-live.mjs`), read slots (`server/managed/read-slots.mjs`), the tree and role map cache (`server/managed/service-context.mjs`)
- [ ] Every limit with the verdict "counted once" is counted in Redis. Proof: for each such limit, a test client that spreads its requests over three server processes meets the same limit as on one
- [ ] Access changes hold on every replica: a person removed through one replica is refused by the others within the time the platform contract already states, with the caches on. Proof: database suite with three server processes
- [ ] `appMaxReplicas` up to 4 is allowed and documented (the template's comment, `docs/managed-deployment.md` "Scale", `docs/deploy-to-azure.md`), with the PostgreSQL connections that needs: pool per replica times replicas, plus the fixed ones
- [ ] Proof at size: `scripts/load-managed.mjs` runs 100 concurrent sessions and 500 open streams against three replicas for 30 minutes: no lost save, no cross-person leak, no connection exhaustion, and the route budgets hold
- [ ] `docs/managed-runbooks.md` has entries for Redis: down, slow, full, failover
- [ ] On the owner's yes, PRODUCT.md changes: policy N4 (from a handful of concurrent users to the size of D19) and the Hosting row (Redis). Owner step

## Scope

In: the above.

Out: live editing itself; WebSockets; a second region; anything durable in Redis.

**Size:** L: more than two weeks. Split it at the start if a part can ship on its own: Redis in every installation; limits and caches; the proof at size.

**Needs:** nothing. It can start now.

**Needed by:** [DG-660](/Roadmap/DG-660-live-documents/item.md) Live documents.

**Parallel work:** [DG-62](/Roadmap/DG-62-performance-harness/item.md) owns `scripts/load-managed.mjs` and is active; agree the change to that script with its session before editing it.

## MCP

No new tool or argument. The MCP limits keep their documented answers (`rate-limited`) and are now the same on every replica; `docs/managed-mcp.md` says so.

## Test / gate

`pnpm gate`; the database suites the change reaches; the integration tests named in the milestones; the load run at size once, at the end, as a proof run (supervisor only, at night, as `docs/testing.md` says for proof runs).

## For the coding agent

- One small module wraps Redis: connect, health, and the fallback when it is away. Every caller goes through it; nothing else imports the client library.
- Keys carry an expiry and no personal data beyond ids. The key names and their expiry are documented in `docs/managed-deployment.md`.
- The client library's licence goes into `NOTICE` as the repository does for other dependencies.
- Change one limit at a time, each with its three-process test and its fail-without-fix proof.
- Follow `.claude/CLAUDE.md`: list the checks with time estimates first, one squash commit, READY to the supervisor.

## Linked research

- [RS-17](/Research/RS-17-collaboration-comments-history-reviews-views/topic.md), in particular the [plan](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-plan.md), section 7 (D19, D20)
- [Delivery plan](/Roadmap/plans/2026-12-31-live-editing-plan.md)
