---
type: "Roadmap Item"
title: "The release task proves a workflow rollback by default"
description: "Every release run by the release task checks that the previous release can be rolled back to through the release workflow, by passing the previous release's ops image to the upgrade check."
tags: ["roadmap", "DG-497"]
timestamp: "2026-11-30T20:34:22Z"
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

- [ ] The release task resolves the previous release's ops image from the registry tag it already knows, pulls it explicitly and passes it to the upgrade check as --previous-ops
- [ ] When that tag does not exist in the registry (a first release), the task skips the rollback check with a stated reason in its output and record, never a silent pass; a failed pull of a tag that exists fails the release
- [ ] Unit tests cover both paths, each with a revert proof
- [ ] One live release-task upgrade check, like run 25402-3cb24502, passes with the previous ops image

## Notes

- Lead's choice (supervisor, 2026-11-30): the release task pulls the previous ops image explicitly, using the registry access it already has for its own push, and the upgrade check keeps `--pull never`. Skipping whenever the image is missing locally would skip on almost every fresh machine, so "by default" would mean nothing. The check is skipped, with its reason stated, only when the tag does not exist in the registry (a first release); a failed pull of a tag that exists is a failure, not a skip.

## Linked research

No linked research yet.
