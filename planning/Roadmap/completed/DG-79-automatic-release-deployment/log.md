# DG-79 log

## 2026-12-07

* **Completion**: Dropped by owner decision, not delivered; moved out of the open list.

## 2026-12-05

* **Archived by owner decision (DG-553)**: a release publishes images only and never deploys. `.github/workflows/release.yml` and `infra/azure/release-task.yaml` are deleted by DG-553; the reference deploy kit (`edition-template/deploy/`) stays. The open live checks from this item in DG-456 are reworded as checks on a live installation.

## 2026-12-01

* **Gap closed in code (from DG-61, base e31ae319)**: `/release` passes `origin/main`'s full tested SHA as the run value `commit`; the task's first step (`scripts/deploy/release-commit.sh`) refuses the run unless its clone is exactly that commit, and the release step records it as `ATLAS_RUN_COMMIT`, so the revision's `ATLAS_RELEASE_COMMIT` is the real SHA and `/release` step 1 can use it as `<live>`. Releases made before this still show `acr-run-<id>`. Unit-tested in throwaway git repositories; the live registry run stays in pilot acceptance (DG-456).

## 2026-11-24

* **Gap added (from DG-61)**: the release task does not record the real commit; every hand-started `/release` run records `acr-run-<id>`, which `/release` step 3 cannot use as a git ref. Wanted: `/release` passes `origin/main`'s SHA as a run value and the task checks its clone matches. Until then `/release` step 3 takes the previous release's commit from its report or notes, or asks the owner. The live proof is in pilot acceptance (DG-456).

* **Guard and queue tested**: `scripts/tests/deploy-scripts.test.mjs` now runs `scripts/deploy/azure-release.sh` itself against the Azure CLI stand-in (`scripts/tests/helpers/azure-cli-stub.mjs`, which gains sign-in, `acr show`, `acr task show-run` and `acr task list-runs`; a run can finish after a set number of listings). Three tests: an older running run holds the release until it finishes while a finished older run and a younger queued run do not, after which the release migrates on the run's ops image and serves a newer version; an older run that never finishes ends the release at the queue timeout with production unchanged; a version not newer than production, an unreadable production version and a run outside a registry task are each refused with production unchanged (no job, no revision, same traffic). Each fails when its rule is removed from the script (guard, queue, older-only ordering). `node --test scripts/tests/deploy-scripts.test.mjs` 27/27. Local only: no GitHub or Azure run. The "new version is live" notice stays open.

## 2026-10-26

* **Owner decisions**: Forward fix only is accepted for a release that changes the database: it is not undone by switching traffic back, and a fault is fixed by a newer release. The "new version available" notice is later work and does not hold the release. This item does not hold the next release (owner decision 2026-10-26: app gaps hold it, operations gaps do not). The live rollback step moved to DG-123; the notice and the guard and queue tests stay open as later work.

* **Audit**: milestones checked against main 8e3162e3's code and tests (not this log); digest deploys, rollout checks, rollback switch and service identities met; stable-release trigger superseded (releases on command, 2026-10-11); see "Open gaps (audit 2026-10-26)".

## 2026-10-05

* **Status and wording (2026-10-05)**: Status set to `active` because the release workflow has landed (never run on GitHub or Azure). The item now lists the owner decisions that change its text (`released` trigger, production only, the superseded launch boundary). Still missing: observed runs, quarantine and missed-release reconciliation.

* **Owner decisions (2026-10-05)**: Updates deploy automatically when a stable GitHub release is published; drafts and pre-releases never deploy; an older release never replaces a newer one; production only (this replaces the item's test-then-production path for now).

* **Implemented, not run on GitHub or Azure (2026-10-05)**: `.github/workflows/release.yml` on `release: released` plus a manual dispatch (`tag`, `allow_older`, `push_only`): resolve the exact tagged commit; verify (format, `pnpm check`, all PostgreSQL suites, managed build, runtime image and smoke, ops image and smoke); push both images once by digest with locked version tags (OIDC, environment `production`); deploy under the `atlas-production` concurrency group with a version guard, migrations, grants, job image updates and `scripts/deploy/rollout.sh` (new revision at 0 % traffic, `/health/ready` on its own FQDN, checks, switch, re-check and switch back on failure, older revisions deactivated). A release with a migration is forward-fix only and has a short window in which the old revision serves against the new schema. Orchestrator gates on the integration branch `wp/azure-integration` (all three slices merged): pnpm check exit 0 (1730/1730); node scripts/test-managed-db.mjs exit 0 (28 suite files, 319 tests); build:managed, image:managed, smoke:managed exit 0; image:ops, smoke:ops exit 0 (22 checks); pnpm infra:lint exit 0 (actionlint, shellcheck, Bicep 0.47.16 build and lint). Not verified: OIDC, the `released` event, artifacts, every Azure CLI semantic the scripts rely on. Open: SHA-pinned actions, a narrower deployer role, missed-release reconciliation.

## 2026-10-03

* **Migration**: Moved from `roadmap/DG-79-automatic-release-deployment.md` into the OKF planning bundle. The body is unchanged apart from rewritten relative links; the original metadata is preserved at the end of the item.
