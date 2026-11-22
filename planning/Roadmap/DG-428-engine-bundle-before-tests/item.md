---
type: "Roadmap Item"
title: "DB suites build the managed engine bundle when it is missing or stale"
description: "Before any DB suite or unit-test run that loads the private content engine, the gate and the DB suite runner build the engine bundle when it is absent or no longer matches its sources, so a fresh worktree never fails tests for want of a build step."
tags: ["roadmap", "DG-428"]
timestamp: "2026-11-22T22:17:33Z"
status: "planned"
mcp: "n/a: test tooling only; no hosted capability, tool, argument or result changes"
---

# DB suites build the managed engine bundle when it is missing or stale

## Goal

Before any DB suite or unit-test run that loads the private content engine, the gate and the DB suite runner build the engine bundle when it is absent or no longer matches its sources, so a fresh worktree never fails tests for want of a build step.

## Why it matters

A fresh worktree has no engine bundle. The DB runner and the gate never build it, so 35 DB suites fail with StoreError unavailable (review-preparation prepareCompatibility) and search-text-degraded ERR_MODULE_NOT_FOUND, and managed-dev-identity fails in plain gate. On 2026-11-22 this cost the night proof 40 minutes and hit two builder sessions.

## Milestones

- [ ] Before DB suites (test-managed-db.mjs, gate --db, gate --full) and the gate's unit tests, the engine bundle is built with scripts/build-managed-engine.mjs when absent or when its recorded source digest differs from the current sources; otherwise the run refuses with one line naming the build command.
- [ ] A unit test shows a missing or stale bundle is rebuilt before the run, a current one is left alone, and a missing bundle no longer yields 'unavailable' failures; fail-without-fix proof.
- [ ] docs/testing.md, 'The gate', says the gate and the DB runner build the engine bundle when it is missing or stale.

## Linked research

No linked research yet.
