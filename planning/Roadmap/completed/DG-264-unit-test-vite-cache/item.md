---
type: "Roadmap Item"
title: "Unit tests start Vite without sharing its cache"
description: "Every unit test that starts a Vite dev server gets its own dependency cache and no HMR port, through one shared test helper, so parallel test files no longer fail each other with ENOTEMPTY on node_modules/.vite/deps or 'Port 24678 is already in use'."
tags: ["roadmap", "DG-264"]
timestamp: "2026-10-26T12:50:01Z"
status: "done"
---

# Unit tests start Vite without sharing its cache

## Goal

Every unit test that starts a Vite dev server gets its own dependency cache and no HMR port, through one shared test helper, so parallel test files no longer fail each other with ENOTEMPTY on node_modules/.vite/deps or 'Port 24678 is already in use'.

## Why it matters

pnpm test runs each test file in its own process, many at once; about 80 of them started Vite with its defaults on the shared node_modules/.vite cache and the fixed HMR port, so a whole test file failed at random under load (seen in gate --full on 2026-10-26) and gates had to be re-run with --force.

## Milestones

- [x] A shared helper (scripts/tests/helpers/vite-server.mjs) gives each test server its own cache directory, removed on close, no dependency discovery and no HMR socket in middleware mode; every test file and every scripts/ module a test imports starts Vite through it.
- [x] A guard test fails, naming the files and the helper to use instead, when a test or a script a test imports starts Vite's createServer directly; it fails on the base commit and passes with the fix.
- [x] A reproduction that clears node_modules/.vite and starts 8 servers at once for 3 rounds fails 23 of 24 processes the old way and 0 of 24 through the helper.
- [x] pnpm gate --full and the DB suite for the touched integration test pass, with the unit test count equal to base plus the guard's tests.

## Evidence

`node scripts/vite-cache-race.mjs old 8 3` against `node scripts/vite-cache-race.mjs new 8 3` (8 test-like processes at once, 3 rounds, each from an empty `node_modules/.vite`), on base 306d404a plus the helper, two runs on 2026-10-26: the old way failed 23 and 21 of 24 processes (ENOTEMPTY renaming `.vite/deps_temp_*` to `deps`, "Port 24678 is already in use"); the helper failed 0 of 24 both times and never created `node_modules/.vite`.

## Linked research

No linked research yet.
