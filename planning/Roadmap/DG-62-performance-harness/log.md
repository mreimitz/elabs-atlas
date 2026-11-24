# DG-62 log

## 2026-11-24

* **Load test records what its numbers cover; a deliberate slowdown fails the budget (local slice)**: built on the DG-339 load test (`pnpm load:managed`), no second harness. The summary now carries `environment` (this machine, not Azure; platform, CPUs, memory, Node; `image` says source checkout at `commit`, not a release image), `workload` (concurrent sessions and distinct people, never accounts; documents, revisions per document, YAML bytes), `budgetStatus` (the 1000 ms p95 is proposed, pending the owner's workload sizes) and, on an `--ephemeral` run, `serverRoutes` from the server's own `request-complete` log (server time p50/p95/max, database statements and database time per request). `--inject-delay METHOD:/api/path-prefix:ms` slows matching measured requests inside the load test (the server is untouched) and marks the run as not a measurement. Evidence, smoke-sized, `--ephemeral` only: `--sessions 3 --minutes 0.3` passed (exit 0); the same with `--inject-delay GET:/api/v1/personal:1200` failed with `GET personal: p95 1222 ms is over 1000 ms` (exit 1), every other route within budget. Unit tests in `scripts/tests/load-managed-checks.test.mjs` fail when the injected wait is disabled. Documented in `docs/testing.md`. Not done here: step 1 (workload sizes with the owner, open; DG-123), the 10-session timing run (supervisor's proof window), copy/approve/download sessions, connection-pool use, history pagination under load, blob throughput, cold/restart, browser responsiveness, Azure sizing.

## 2026-10-03

* **Migration**: Moved from `roadmap/DG-62-performance-harness.md` into the OKF planning bundle. The body is unchanged apart from rewritten relative links; the original metadata is preserved at the end of the item.
