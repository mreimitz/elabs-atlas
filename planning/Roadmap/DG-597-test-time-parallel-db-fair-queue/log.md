# Test time: parallel DB suites, a fair gate queue and walk timing Update Log

## 2026-12-18

* **Initialization**: Created roadmap item [item.md](item.md).
* **Milestones reordered and extended**: the lead accepted the plan (native arm64 PostgreSQL at 16.16, step (c) dropped because the three slowest suites are correctness proofs) and added the test audit's actions of 2026-12-18 (pinned numbers, time cap, audit export clamp, import-graph selection, walk sharding, flaky quarantine, unused probe scripts) in the lead's order.
* **Fair queue delivered**: focused runs go before proof runs in the heavy-lock queue, and a proof run starts only from 22:00 to 07:00; tested in `scripts/tests/heavy-lock-queue.test.mjs` and `scripts/tests/gate.test.mjs`, each new test failing without its change.
