---
type: "Roadmap Item"
title: "The release task proves a workflow rollback by default"
description: "Every release run by the release task checks that the previous release can be rolled back to through the release workflow, by passing the previous release's ops image to the upgrade check."
tags: ["roadmap", "DG-497"]
timestamp: "2026-12-01T17:34:17Z"
status: "done"
depends_on: ["DG-496"]
mcp: "n/a: release tooling, no hosted capability"
---

# The release task proves a workflow rollback by default

## Goal

Every release run by the release task checks that the previous release can be rolled back to through the release workflow, by passing the previous release's ops image to the upgrade check.

## Why it matters

DG-496 made the previous release's migrate and grants jobs accept a newer add-only schema, and the upgrade check proves it with --previous-ops, but only when someone runs it by hand. Without it in the release task, a release that breaks the workflow rollback ships unnoticed.

## Milestones

- [x] The release task resolves the previous release's ops image from the registry tag it already knows, pulls it explicitly and passes it to the upgrade check as --previous-ops
- [x] When that tag does not exist in the registry (a first release), the task skips the rollback check with a stated reason in its output and record, never a silent pass; a failed pull of a tag that exists fails the release
- [x] Unit tests cover both paths, each with a revert proof
- [x] One live release-task upgrade check, like run 25402-3cb24502, passes with the previous ops image

## Notes

- Lead's choice (supervisor, 2026-11-30): the release task pulls the previous ops image explicitly, using the registry access it already has for its own push, and the upgrade check keeps `--pull never`. Skipping whenever the image is missing locally would skip on almost every fresh machine, so "by default" would mean nothing. The check is skipped, with its reason stated, only when the tag does not exist in the registry (a first release); a failed pull of a tag that exists is a failure, not a skip.
- Design (2026-11-30): `previousOpsImage` in `scripts/release/release.mjs` names the previous ops image from `--previous-image` (`[<registry>/]atlas:<tag>` becomes `atlas-ops`, same registry and tag); any other reference (a digest, another repository) is refused before anything runs (`release_previous_ops_unresolvable`). At step 5, `fetchPreviousOps` reads the tag (`docker buildx imagetools inspect`) and pulls it (`docker pull`); the upgrade check gets `--previous-ops`. Absence is decided by `registrySaysAbsent` from `scripts/release/push.mjs`, the same rule the push uses; the skip is logged (`Skipped: …`) and recorded in `release-run.json` as `previousOps: { image, status: "skipped", reason }`, else `status: "pulled"`. A failed read is `release_previous_ops_unreadable`, a failed pull `release_previous_ops_pull_failed`; both stop before the upgrade check and the push.
- Proof for milestones 1 to 3 (2026-11-30): `scripts/tests/release-path.test.mjs` (21 tests; all `scripts/tests/release-*.test.mjs` 142 pass). Revert proof: skipping on any failed read fails the failure test; never passing `--previous-ops` fails the two step-order tests; the HEAD script fails the file.
- Proof for milestone 4 (2026-12-01): live upgrade check run 94777-707c6eec on throwaway postgres:16, enforced at 1.0.0, status pass, with a real add-only migration instead of a probe: the new ops image from main 3a30036d migrated the database to schema 120 (`120-search-closure.sql`), then the previous release's own ops image, built from 041012ee (schema 119, with DG-496), ran its migrate job (`{version:120, applied:0, newer:1}`) and its grants phase (complete, 120 runtime-readable tables), and the previous runtime answered live 200, version 200 and ready 503 for the unreachable identity provider only (store and policy ready). Images: new ops sha256:386546d36d69a31411dd297d1fee0e5eff17491b924c6f8031b39aa7ae9206a8, previous runtime sha256:7d5d7b112fbe581dcc5945070b83dfa692ca03fd034c6e3e990888e0ba02a8e7, previous ops sha256:6b07f1e5fdd1f189f247018e91d928227367e0cc38c09ebe09050030216958ef, built locally with their own tags and passed to `scripts/release/upgrade-check.mjs` exactly as step 5 of the release task passes them. The registry half (the release task reading and pulling the previous ops tag from a real registry) cannot run on this machine: the Docker Desktop engine cannot reach a registry on the Mac's loopback, and the production registry's newest release (2026-11-25) predates DG-496, so a rollback to it cannot pass; that step moved to DG-456. Its code path (read, absent, unreadable, failed pull) is covered by the unit tests above.

## Linked research

No linked research yet.
