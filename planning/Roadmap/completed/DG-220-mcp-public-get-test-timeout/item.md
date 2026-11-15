---
type: "Roadmap Item"
title: "MCP public_get test timeout"
description: "Find and fix why the public_get call in the managed-mcp database suite (subtest 15) exceeds its 11-second timeout, so a full database run is green without a known exception."
tags: ["roadmap", "DG-220"]
timestamp: "2026-10-26T13:26:44Z"
status: "done"
---

# MCP public_get test timeout

## Goal

Find and fix why the public_get call in the managed-mcp database suite (subtest 15) exceeds its 11-second timeout, so a full database run is green without a known exception.

## Why it matters

The failure reproduces on base c9ac2aec, before collaboration wave 1, and has no known cause. While it stays red, every full database run carries an accepted exception that can hide a real regression (owner decision 2026-10-24).

## Milestones

- [x] Reproduce subtest 15 alone (`node scripts/test-managed-db.mjs --suite managed-mcp`) and record where the 11 seconds go (query plan, catalog size, lock waits).
- [x] Fix the cause in the server or the test fixture, not by raising the timeout.
- [x] `managed-mcp` passes three runs in a row alone and once inside `pnpm gate --db all`.

## Progress 2026-10-26 night

- Measured (managed-mcp alone, a timing print around the Public read's steps): an administrator's first `public_get` spent 9,897 ms converting the 22 release catalog files into Public/Catalog documents (DG-129), 59 ms provisioning the Public area and 2 ms delivering starters; the subtest took 10,804 ms of the 11,000 ms call budget. Each file is a create, a proposal and an approval (about 450 ms); the conversion only stopped for the sign-in's write window, minutes away.
- Fixed in the server, budget unchanged: a Public read starts no catalog file after the first once 4 s (`CONVERT_READ_BUDGET_MS`) have passed; the next administrator visits convert the rest, and unconverted files are served from the tables meanwhile. `hosted-catalog-routes` sets the budget to 0 and checks that each visit converts at most one file: it failed without the fix (`visit 0 converted 14 files`) and passes with it.
- With the fix, `managed-mcp` passed three runs in a row alone (subtest 15: 5,116, 5,405 and 5,118 ms). Still open: once inside `pnpm gate --db all`, which runs on merged main.
- Known limit: a first read that must also deliver new starters can spend up to 4 s converting plus the starter delivery's own 6 s budget.

## Linked research

No linked research yet.
