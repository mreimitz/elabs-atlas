---
type: "Roadmap Item"
title: "Release scripts, channels and the upgrade check"
description: "One set of scripts builds, tags and pushes the four images for a release, moves the channel tags, and proves the previous minor release still runs on the migrated database, with no dependency on GitHub Actions."
tags: ["roadmap", "DG-391"]
timestamp: "2026-11-21T17:16:51Z"
status: "planned"
depends_on: ["DG-389", "DG-390"]
mcp: "n/a: release tooling, no hosted capability"
---

# Release scripts, channels and the upgrade check

## Goal

One set of scripts builds, tags and pushes the four images for a release, moves the channel tags, and proves the previous minor release still runs on the migrated database, with no dependency on GitHub Actions.

## Why it matters

GitHub Actions are disabled, so the release path must work as plain commands; the same commands run under a workflow once the owner enables it. The upgrade check is what makes a release safe to roll back.

## Milestones

- [ ] Release script for the six steps of contract A7, runnable on a machine with Docker and a registry sign-in
- [ ] Fixed tags are never overwritten; moving tags and the channels stable, rc and edge follow contract A2
- [ ] Upgrade check: the previous minor release's smoke test passes against a database migrated by the new release
- [ ] A workflow file that runs the same commands, left disabled

## Acceptance

Taken from the contract draft `planning/Research/RS-35-open-source-distribution/outputs/2026-11-21-contract-a-release-artifacts.md` (a proposal until this item makes it a current contract).

1. Contract A, criterion 1: a build of `main` produces four images whose labels match A4.
2. Contract A, criterion 4: pushing an existing fixed tag is refused by the push script.
3. Contract A, criterion 7: the whole path of A7, left column, runs on a machine with Docker and a registry sign-in and no GitHub token.
4. Contract A, criterion 8: the previous minor release's smoke test passes against a database migrated by the new release.
5. The workflow file has no step that exists only there, and stays disabled until the owner asks (owner decision 2026-11-06; owner answer 2026-11-21: enable once public).

## Dependencies

- DG-389
- DG-390

## Notes

- Publishing to a public registry or repository waits until the owner says so (owner answer 2026-11-21); until then every step runs against a local or private registry.
- The existing `/release` path through the registry task keeps working until this item replaces it.

## Owner decisions (2026-11-21, question round)

- The public core images are published to GitHub's container registry; the exact name is set when the repository goes public.
- The release command proposes major, minor or patch from the release note's contract changes; the owner confirms or overrides before anything is published.
- Images are built for `linux/amd64` and `linux/arm64` from version 1.0.0.
- The `edge` channel publishes only from the public launch; until then builds stay in the private registry.
- The upgrade guarantee (acceptance 4) applies from version 1.0.0. Before that, a release may break older builds: Atlas runs nowhere in production except the first-edition copy (owner, 2026-11-21).

## Test / gate

`pnpm gate` while building, plus the database suites and walk steps the change reaches; the full proof runs once, on merged main, by the test supervisor.

## Linked research

- [RS-35](/Research/RS-35-open-source-distribution/topic.md)
