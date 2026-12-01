---
type: "Roadmap Item"
title: "Revert proof uses dependencies that match the tree under test"
description: "The next-wp revert proof (.claude/skills/next-wp/scripts/revert-proof.mjs) runs a branch's tests in a throwaway tree whose installed packages match that branch's lockfile, so a branch that adds a dependency is proven or refuted instead of reported fails-at-head."
tags: ["roadmap", "DG-513"]
timestamp: "2026-12-01T18:58:10Z"
status: "active"
mcp: "n/a: test tooling, no hosted capability"
---

# Revert proof uses dependencies that match the tree under test

## Goal

The next-wp revert proof (.claude/skills/next-wp/scripts/revert-proof.mjs) runs a branch's tests in a throwaway tree whose installed packages match that branch's lockfile, so a branch that adds a dependency is proven or refuted instead of reported fails-at-head.

## Why it matters

Today the proof symlinks the main checkout's node_modules into the scratch tree. Any branch that adds or changes a dependency (DG-400 D3 added @better-auth/scim) therefore cannot load at its own head, every new test reports fails-at-head, and reviewers fall back to hand-built mutation copies; the fail-without-fix rule loses its tool exactly for dependency changes.

## Milestones

- [ ] The proof picks a node_modules whose recorded lockfile equals the head's pnpm-lock.yaml (the reviewed worktree first, then the main checkout), and otherwise installs offline from the lockfile into the scratch tree; when neither works it reports inconclusive with the reason, never fails-at-head
- [ ] A fail-without-fix test: a fixture repository whose branch adds a dependency is proven with the fix and reported fails-at-head without it

## Linked research

No linked research yet.
