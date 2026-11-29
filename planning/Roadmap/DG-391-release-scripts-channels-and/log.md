# Release scripts, channels and the upgrade check Update Log

## 2026-11-29

* **Reviewer findings closed; live proof prepared, not run (builder DG-391-b).** `release.mjs` now refuses a staging registry equal to the release registry and an unreadable `--changes` file before any build, each with a test that fails without the fix. The workflow (still off) takes `staging_registry`, `previous_release_runs` and four contract-change inputs, and its header names QEMU for arm64, the staging registry and the inputs it cannot take. The proof-stamp comment now says a stamp is trusted local state. `release-build-images.test.mjs` removes its temporary directories. `scripts/release/live-proof.sh` (and "Live proof" in `docs/release-artifacts.md`) is the one-run proof against a throwaway registry on a Docker network; it has not been run.

## 2026-11-24

* **Built, partly proven, still open (wind-down, next-wp run 2026-11-24-6).** The owner wound the batch down for the weekly token budget: no further fix round or reviewer. All three deliverables passed review and land in one commit. The item stays `active`, because the live push half of the proof did not run.
  - Landed:
    - D1, `scripts/release/push.mjs`: reviewer PASS in round 1.
    - D3, `scripts/release/upgrade-check.mjs`: reviewer PASS in round 1, FIX in round 2, fix verified by the lead.
    - D2, `scripts/release/build-images.mjs` and `scripts/release/release.mjs`: reviewer PASS in round 1. With them came `--build` for `manifest.mjs`, `--source-registry` for `push.mjs`, the disabled workflow `.github/workflows/release-artifacts.yml`, four package scripts and the "Release path" section of `docs/release-artifacts.md`.
    - 131 release unit tests pass with a stub `docker` on the PATH.
  - Live proof, the one run the supervisor approved: commit `9ea00722`, rc `0.1.0-rc.1`, registry:2 pinned by digest on 127.0.0.1.
    - `build-images.mjs` built all four images in about 2 minutes, exit 0. `docker image inspect` showed every A4 label on all four, with one version, commit, created time and build name (`1.261124.170747`) and pack `neutral`. Acceptance 1 is proven live.
    - `push.mjs` passed its registry reads (`imagetools`, run from the client) and then failed at the first `docker push` with "connect: connection refused". The Docker Desktop engine runs in its VM and cannot reach a registry published on the Mac's loopback. This is a limit of the test setup, not a script fault.
    - The second push (refusal of an existing fixed tag), the upgrade check and the manifest were not reached. Everything the run created was removed; it left no container, volume or tag behind.
  - Still open (this item):
    - A live push run. Publish the throwaway registry where the engine can reach it, for example on the engine's own network. Then run the second push, the upgrade check (acceptance 4) and the manifest.
    - Reviewer findings from D2, all non-blocking:
      - `release.mjs` does not refuse a staging registry equal to the release registry before the build.
      - The `--changes` file is checked only after the push.
      - The workflow cannot pass `--staging-registry`, `--contract-change` or `--previous-release-runs` and sets up no QEMU. Its "Before enabling" header must name these.
      - The proof-stamp comment overstates: a stamp file is trusted local state.
      - `release-build-images.test.mjs` leaves two temporary directories behind.
  - Moved to DG-456 (pilot acceptance): the live push to a real registry (GHCR), the multi-platform build from 1.0.0, and a workflow run on a fresh runner once the owner enables the workflow.

* **Review-time decisions.**
  - The `sha-<12 hex>` tag is an edge-only fixed tag. Contract A2 defines it as "every `edge` build has one" and never lists it for stable or rc. A stable or rc image of a commit that already had an edge build has a different digest, because its version label differs. Pushing a `sha-` tag for it would therefore be refused as an existing fixed tag. Stable pushes `X.Y.Z` plus `X.Y`, `X` and `stable`; rc pushes `X.Y.Z-rc.N` plus `rc`.
  - A moving tag never moves backwards. It is skipped, per tag and per image, when the registry already points it at a newer release, so a patch on an older line moves only that line's tags.
  - Contract finding (D3): readiness accepts exactly one schema version. A previous release therefore answers 503 on a database that a newer release migrated, and from 1.0.0 the upgrade check would block every release that adds a migration. That contradicts A5.2, and changing it is server work outside this item, so it moved to DG-457, created now. Until 1.0.0 the check reports it as a warning.
  - The live push to a real registry (GHCR) belongs to DG-456 (pilot acceptance). This item proves the scripts only against a throwaway local registry.

* **Started (next-wp run 2026-11-24-6, base `f73501fc`).** Next in delivery order after DG-390 (RS-35 allocated DG-389 to DG-405 in delivery order). Lead decisions:
  - Steps 2 and 6 of contract A7 already exist (`scripts/release/version.mjs`, `scripts/release/manifest.mjs`, DG-389).
  - D1, push: `scripts/release/push.mjs`. Tags per contract A2. A fixed tag (`X.Y.Z`, `X.Y.Z-rc.N`, `sha-<12 hex>`) is refused when the registry already has it. Moving tags (`X.Y`, `X`, `stable`, `rc`, `edge`) move by channel. The registry namespace is a setting.
  - D3, upgrade check: `scripts/release/upgrade-check.mjs`. A throwaway database is migrated by the new release's operations image, and then the previous release's smoke runs against it. It is enforced from 1.0.0, as the owner decided.
  - D2, after D1 and D3: `scripts/release/build-images.mjs` builds the four images with the A4 labels, one version and one commit, for `linux/amd64` and `linux/arm64` from 1.0.0. `scripts/release/release.mjs` runs the six steps; it proposes major, minor or patch from the note's contract changes and waits for the owner to confirm before any push. A new workflow file, triggered by hand only, with its job switched off, calls only these commands.
  - The existing `release.yml` (the Azure deploy) and `/release` stay unchanged until a later item replaces them.
  - Bounds: no push to any remote registry; no Azure; a live proof only against a throwaway local registry and database, if the supervisor allows.

## 2026-11-21

* **Initialization**: Created roadmap item [item.md](item.md).
