# Test time: parallel DB suites, a fair gate queue and walk timing Update Log

## 2026-12-19

* **Delivered 2026-12-18, recorded today**: these commits landed without ticking their milestones: 5aca591d8 (pinned numbers derived), 7ac45c39f (DB suites on parallel workers, each with its own PostgreSQL), b42825f3d (focused DB run capped by planned time; a migration change selects every migration suite), 7b9a2e97d (PostgreSQL 16.16 by digest in the machine's native build), fde086805 (audit export settle time injectable, the walk waits 3 s), 4eb17881f (unit and DB selection by what code loads), 80b952add (12 unused browser probes deleted) and 3c827c94d (walk in time-balanced slices).
* **Pinned numbers: planted-value proof**: each derived assertion failed on a planted wrong value and passed again when restored. A schema version of 147 makes `scripts/integration/migration-expectations.mjs`, which the better-auth suite loads, refuse to load. An extra `GRANT UPDATE ON public.folders` in the backup grants fails managed-backup. An extra kind in 048 and 057 fails the projects and products migration suites right after their own migration; an extra kind in 138's document check fails presentation-kinds, and one in 078's revision pin check fails story-kinds. An MCP contract constant of 5.4.1 fails 3 tests of managed-mcp, and an API contract version of 1.101.0 fails managed-contract's version check. Gap kept: presentation-kinds and story-kinds measure the document kind checks before their migration and after the full one, not right after their own, as they did before the derivation.
* **Ticked**: pinned numbers (proof above), the time-capped focused DB run (tested in `scripts/tests/db-suite-plan.test.mjs` and `scripts/tests/gate.test.mjs`), the injectable audit export clamp (tested in `scripts/tests/dev-managed.test.mjs`, `scripts/tests/managed-composition-routes.test.mjs` and the managed-administration DB suite) and the probe deletion, reworded to the 12 deleted and the 3 kept.
* **Left open**: the parallel workers, native PostgreSQL and import-graph milestones are built but lack their measured before and after times (whole DB run against the 20 min target, migration and suite times, per-file start-up); walk sharding waits for the nightly sharded walk, which the supervisor ticks when it passes; flaky quarantine and template copies are not started.

* **Import-graph selection: replayed, not adopted (lead decision 2026-12-19, option A)**: `scripts/gate-selection-replay.mjs` replays what the gate picks for each of the last 20 commits' change, pinned to the tree of 2d59e4b48c, once with today's literal scan and once with a candidate graph that drops a code-file literal in non-test source unless TypeScript's import scan or a load call (`new URL`, `require.resolve`, `ssrLoadModule`, a spawn, `new Worker`) names it (commit e0aafc5bfd on the side branch `wp/DG-597-import-graph-candidate`, kept as evidence, not landed). The candidate drops 417 picks (187 distinct unit test files and 11 DB suites) over 12 of the 20 commits, and adds 107, nearly all DB suites: on two commits the candidate reaches no more than half the DB suites, so the rule that narrows a run reaching more than half to the suites touched directly no longer applies, and it runs about 50 DB suites more (c5a455c19e 7 to 60, 9277c0535a 2 to 48). Its graph takes about 10.7 s to build against 2.5 s, 8 s more on every gate run.

  | commit | changed | today | candidate | dropped | added |
  |---|---|---|---|---|---|
  | 2d59e4b48c | 10 | 29 unit, 1 DB | 29 unit, 1 DB | 0 | 0 |
  | 5e5f40d110 | 34 | 1052 unit, 106 DB | 1044 unit, 106 DB | 9 | 1 |
  | 7a105d1752 | 2 | 29 unit, 1 DB | 29 unit, 1 DB | 0 | 0 |
  | c5a455c19e | 13 | 505 unit, 7 DB | 495 unit, 60 DB | 11 | 54 |
  | 070362c114 | 18 | 29 unit, 1 DB | 29 unit, 1 DB | 0 | 0 |
  | 118d349519 | 9 | 302 unit, 53 DB | 260 unit, 43 DB | 53 | 1 |
  | 98e204ad43 | 59 | 711 unit, 134 DB | 710 unit, 134 DB | 1 | 0 |
  | dd15c3baab | 16 | 341 unit, 96 DB | 318 unit, 96 DB | 23 | 0 |
  | 6058f398dd | 133 | 41 unit, 1 DB | 41 unit, 1 DB | 0 | 0 |
  | 5e6db05459 | 9 | 63 unit, 2 DB | 62 unit, 2 DB | 2 | 1 |
  | 32fc014dcb | 7 | 29 unit, 1 DB | 29 unit, 1 DB | 0 | 0 |
  | 68850ec461 | 20 | 29 unit, 1 DB | 29 unit, 1 DB | 0 | 0 |
  | b538e2b2e3 | 35 | 582 unit, 56 DB | 546 unit, 46 DB | 47 | 1 |
  | 25440b3086 | 12 | 683 unit, 12 DB | 681 unit, 12 DB | 3 | 1 |
  | 1f39632711 | 20 | 221 unit, 13 DB | 151 unit, 2 DB | 81 | 0 |
  | d015e98167 | 4 | 30 unit, 2 DB | 29 unit, 2 DB | 1 | 0 |
  | 05059bbe43 | 2 | 29 unit, 1 DB | 29 unit, 1 DB | 0 | 0 |
  | aeea232af5 | 1 | 29 unit, 1 DB | 29 unit, 1 DB | 0 | 0 |
  | 9277c0535a | 14 | 916 unit, 2 DB | 782 unit, 48 DB | 135 | 47 |
  | d15cc44174 | 7 | 449 unit, 54 DB | 409 unit, 44 DB | 51 | 1 |

* **Why the drops are real**: 13 lost edges explain all 417 drops, and 10 of them (410 drops) are real loads through a list of files the import scan cannot see: the provenance pins in `src/illustration/authoring/provenance-v1.mjs`, whose audit hashes every pinned file, to `inline-illustration.tsx` (104); the viewer build's bundle entries and inputs to `diagram-shell`, `viewer/main` and `document-section-link` (81, 53, 31); the hosted build's staged image file to `convert-charts-managed` (22); the content engine build's `resolve(root, ...)` entry (9); the command's test kit (2); the test kit's Vite surface list to `story-studio.ts` (2); and the image reproducibility check's spawned build (1). The other 3 edges (7 drops: the DB suite list, a planning research script) are names. Selecting by these loads needs the literal scan, so it stays; the tables stay here, since they show no gap in today's selection.
* **Per-file start-up time, measured 2026-12-19** (`node scripts/test-startup-timing.mjs --per-class 20`, 80 files at 1469502ff8, 16 cores, one file at a time, each run started only below load 12; it finished at 18:37, before its 21:40 stop, without stopping for load): each file runs once with a test name pattern that matches nothing (start-up: imports, a Vite server, jsdom) and once whole. Medians, start-up against whole: plain 1.26 s of 1.50 s (627 files), Vite 2.31 s of 3.00 s (661), Vite and jsdom 5.26 s of 4.95 s (244), jsdom 5.32 s of 6.36 s (51). Start-up is most of a file's time in every class: the tests themselves are fractions of a second, so fewer files saves more than faster tests. One sample, `scripts/tests/document-comments.test.mjs`, hung for the full 600 s when no test matched (whole run 8.5 s) and is left out of the class means; the others: start-up 1.17, 2.77, 4.59 and 5.08 s, whole 3.65, 3.17, 4.88 and 6.85 s.
* **Before and after, by estimated unit time**: with the class means of whole runs, the replay (`--timing`) puts the 20 commits' unit selections at 23,327 s with the literal scan and 22,002 s with the import-graph candidate, one file at a time: 1,325 s less (5.7 %), about 66 s per commit, about 17 s at the gate's four files at once, against the candidate's 8 s more graph build on every run and the 410 real loads it misses. The largest saving is 9277c0535a, 3,561 to 3,079 s. Milestone ticked as reworded.
* **Measurement tools landed**: `scripts/gate-selection-replay.mjs` (replay, with `--timing` for estimated unit time), `scripts/test-startup-timing.mjs` (each sampled file run start-up only and whole, below load 12) and `scripts/test-trace.mjs` (opt-in preload recording what a test process loads, reads, lists, probes and spawns; no default `--import` anywhere), tested in `scripts/tests/gate-selection-replay.test.mjs`; described in `docs/testing.md`, "The gate".

## 2026-12-18

* **Initialization**: Created roadmap item [item.md](item.md).
* **Milestones reordered and extended**: the lead accepted the plan (native arm64 PostgreSQL at 16.16, step (c) dropped because the three slowest suites are correctness proofs) and added the test audit's actions of 2026-12-18 (pinned numbers, time cap, audit export clamp, import-graph selection, walk sharding, flaky quarantine, unused probe scripts) in the lead's order.
* **Fair queue delivered**: focused runs go before proof runs in the heavy-lock queue, and a proof run starts only from 22:00 to 07:00; tested in `scripts/tests/heavy-lock-queue.test.mjs` and `scripts/tests/gate.test.mjs`, each new test failing without its change.
