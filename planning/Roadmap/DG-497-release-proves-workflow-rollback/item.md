---
type: "Roadmap Item"
title: "The release task proves a workflow rollback by default"
description: "Every release run by the release task checks that the previous release can be rolled back to through the release workflow, by passing the previous release's ops image to the upgrade check."
tags: ["roadmap", "DG-497"]
timestamp: "2026-11-30T20:24:33Z"
status: "planned"
mcp: "n/a: release tooling, no hosted capability"
depends_on: ["DG-496"]
---

# The release task proves a workflow rollback by default

## Goal

Every release run by the release task checks that the previous release can be rolled back to through the release workflow, by passing the previous release's ops image to the upgrade check.

## Why it matters

DG-496 made the previous release's migrate and grants jobs accept a newer add-only schema, and the upgrade check proves it with --previous-ops, but only when someone runs it by hand. Without it in the release task, a release that breaks the workflow rollback ships unnoticed.

## Milestones

- [ ] The release task resolves the previous release's ops image from the registry tag it already knows and passes it to the upgrade check as --previous-ops
- [ ] A first release, or a previous release without an ops image, skips the rollback check with a stated reason in the task's output and record, never a silent pass
- [ ] Unit tests cover both paths, each with a revert proof
- [ ] One live release-task upgrade check, like run 25402-3cb24502, passes with the previous ops image

## Linked research

No linked research yet.
