# Release versions, image labels and the release manifest Update Log

## 2026-11-24

* **Started (next-wp run 2026-11-24-4, base `506c160a`).** This item promotes RS-35 contract A from proposal to current: the manifest schema moves from `scripts/tests/fixtures/release-artifact/` to `schema/`, and the parts of the contract this item builds (A2 versions, A4 labels, A6 release notes, the version route) go into `docs/`. The builder image (A3), push and channels (A2 tags, A7 step 5) stay planned under DG-390 and DG-391. Lead decisions (the owner asked the orchestrator to decide how):
  - `GET /api/version` keeps `version: 1` (the answer's shape version, a `const` in the API contract), `mode`, `releaseVersion` and `releaseCommit`, which announcements and feedback key on. It adds `release: {version, build, commit}`: the semantic version, the date name, and the commit. Compared with repurposing `version` for the semantic version, which breaks the `const` and every client reading it. The API contract takes the next free minor.
  - One script, `scripts/release/version.mjs`, names a release: the semantic version comes from `package.json` (`0.1.0` until the owner sets `1.0.0` at public launch, decision 7) for `stable`, with an `-rc.N` suffix for `rc`, and `0.0.0-edge.<12 hex>` for `edge`; the build is today's date name `1.<UTC yymmdd>.<UTC hhmmss>`.
  - The images take the version, build and commit as build arguments that become the A4 labels and the app's `ATLAS_VERSION`. The registry release task (`infra/azure/release-task.yaml`) is not changed in this item (no Azure work); passing the arguments there moves to DG-391 (release scripts and channels), and until then a registry-built image carries the placeholder labels.
  - The manifest schema keeps `atlas-builder` optional until DG-390 builds that image.
  - The build field keeps the date name exactly as `scripts/deploy/azure-release.sh` makes it, each part without its leading zeros (`1.260105.30507`), because production compares release names as semantic versions and a leading zero is not one. The RS-35 fixture's build pattern (`^1\.[0-9]{6}\.[0-9]{6}$`) rejects such names; the schema moved to `schema/` uses `^1\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})$`. Compared with a zero-padded build, which would differ from every deployed `releaseVersion` and from what `releaseTime()` in the release notes already parses.
  - Build-time bounds from the supervisor: images built locally only, at most once per image; never pushed or tagged for a registry.
* **Landed.** Deliverables D0 to D3 merged into `wp/DG-389` (run log `planning/runs/2026-11-24-4.md`); main merged at `96e014dc`, the API contract takes 1.22.0. Checks: touched unit tests 265/265, revert-proofs proven, the beaWalk About check green (61 s), the managed and render images built and smoked, `image:labels` exit 0 on all three images. `smoke:ops` fails for a reason older than this item (the ops image stages `src/` since DG-321). Squashed onto main through the supervisor.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 3 milestone(s) ticked. (task board waived)

## 2026-11-21

* **Initialization**: Created roadmap item [item.md](item.md).
