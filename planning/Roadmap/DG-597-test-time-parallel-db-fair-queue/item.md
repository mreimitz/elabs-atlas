---
type: "Roadmap Item"
title: "Test time: parallel DB suites, a fair gate queue and walk timing"
description: "A whole DB run takes 20 minutes or less, a focused fix rerun starts within 10 minutes of being queued, and no proof run starts in the daytime, with results unchanged."
tags: ["roadmap", "DG-597"]
timestamp: "2026-12-19T15:00:00Z"
status: "active"
milestone: "Now"
mcp: "n/a: test tooling only, no hosted capability changes"
---

# Test time: parallel DB suites, a fair gate queue and walk timing

## Goal

A whole DB run takes 20 minutes or less, a focused fix rerun starts within 10 minutes of being queued, and no proof run starts in the daytime, with results unchanged.

## Why it matters

On 2026-12-18 the full proof (every DB suite 81 min, the whole walk 75 min, the CI verify job 28 min) held the machine-wide lock and builders waited up to 210 minutes. The owner's new policy lands an item after its focused checks and runs the full proof once a night, so focused runs must not queue behind proof runs.

## Baseline (measured 2026-12-18)

From the proof run of 2026-12-18 (DB log `2026-12-18T11-27-05-823Z-db.log`, walk log
`2026-12-18T12-48-19-076Z-walk.log`, both in the proof worktree's gate cache):

- Every DB suite: 207 suites, run one after another, 80.8 min. 175 suites under 30 s take 36.3 min;
  32 suites take 44.5 min. Slowest: read-differential 379 s, starter-content 286 s,
  navigation-cost 284 s, design-package-releases 140 s, design-packages 139 s, restore-history
  127 s.
- The three slowest are correctness proofs, not cost measurements: read-differential proves the
  set reads answer exactly as the per-item reads for every reader (an access-control proof);
  navigation-cost counts statements and compares listings with the per-item checks (one test
  has a 150 ms bound); starter-content tests the seed and upgrade rules. None moves to a
  night-only list; parallel workers absorb them instead.
- 204 of 207 suites create their own database. Only store, identity and seals share the
  harness database, in that order. Store restarts the container and seals and workflow read
  models run docker commands against it, so a worker needs its own container, not only its
  own database.
- Migrations: a fresh migration of all 147 files takes about 0.93 s on the harness image and
  0.65 s natively; a template copy 0.03–0.08 s. About 270 suites' migrations cost 3–4 min of
  the 81. The harness image `postgres:16` is amd64 here, run under emulation on an arm64 Mac.
- Gate selection: a change to one migration file already reaches 12 of the 14 migration-history
  suites, but 28 suites in all, which is more than 8 and so a proof run a builder may not
  start; builders then ran a hand-picked list and missed the history suites (migration 144).
- Walk: 211 steps report a time, 113.9 min in all under daytime load (175 min wall). The ten
  slowest take 28.5 min (auditExport 306 s, liveFigure 281 s, toolbars 254 s, explorer 245 s,
  figureStyles 155 s); 129 steps under 30 s take 31.4 min.

## Milestones

In delivery order (lead's order of 2026-12-18, after the test audit of that day):

- [x] The heavy-lock queue serves every focused run before any waiting proof run, and a proof run starts only from 22:00 to 07:00 (ATLAS_PROOF_DAYTIME=1 only on the owner's yes for that run); tested in the lock's unit tests
- [x] Pinned numbers come from their source of truth: the contract version pinned in 15 test files, the schema version in the better-auth suite, the backup statement count in the backup suite, and the hand-kept kind lists in the migration-history suites; each derived assertion still fails on a planted wrong value
- [ ] DB suites run in 4 workers, each with its own disposable PostgreSQL container, longest first by recorded duration; the store, identity and seals chain stays in one worker; every suite passes as it does serially; the whole DB run measured before and after, target 20 min or less
- [x] The focused DB run is capped by estimated time from recorded durations instead of 8 suites, and a change under the migrations folder selects every migration-history suite; tested in the gate plan's unit tests
- [ ] The test PostgreSQL runs natively on Apple silicon at the version the tests run today (16.16, arm64 variant), the platform pinned explicitly, one tag, its digest recorded in the DB evidence as before; migration and suite times measured before and after
- [x] The audit export walk step no longer sleeps 306 s on the server's 5-minute clamp: the clamp is injectable in test mode
- [x] Unit selection keeps the literal scan, after a replay of the last 20 commits against the real import graph found that 410 of the 417 picks the import graph would drop are real loads through file lists (lead decision 2026-12-19); per-file start-up time (plain, Vite, jsdom, both) measured, and the replay estimates the unit run time of each selection from it
- [ ] The walk (about 3 h, 304 steps) is sharded into 3 or 4 parts after a dependency audit, with per-step times recorded and the slowest steps (story studio wire 717 s, mostly screenshots) examined
- [x] Flaky tests go to a retry register (lead decision 2026-12-19, not a quarantine) with an owner, a reason, evidence and an expiry at most 14 days out: in `--full`, `--db` and `--walk` a failure the register lists is run once more alone, a pass counts as a known flake on its entry, a second failure, an unlisted or an expired one is red; failed DB suites and walk steps are named with the command that reruns only them
- [x] The browser probe scripts referenced nowhere are deleted in one commit, once a search confirms nothing calls them (the owner's call, relayed 2026-12-18): 12 of the 15 found, the other 3 kept because feature items still run them by hand
- [ ] Only if the DB run misses 20 min: migrate once per worker and give each suite a template copy where its assertions allow it; migration-history suites keep their own path; measured before and after

## Linked research

No linked research yet.
