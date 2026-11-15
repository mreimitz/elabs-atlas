# DG-79 log

## 2026-10-26

* **Owner decisions**: Forward fix only is accepted for a release that changes the database: it is not undone by switching traffic back, and a fault is fixed by a newer release. The "new version available" notice is later work and does not hold the release. This item does not hold the next release (owner decision 2026-10-26: app gaps hold it, operations gaps do not). The live rollback step moved to DG-123; the notice and the guard and queue tests stay open as later work.

* **Audit**: milestones checked against main 8e3162e3's code and tests (not this log); digest deploys, rollout checks, rollback switch and service identities met; stable-release trigger superseded (releases on command, 2026-10-11); see "Open gaps (audit 2026-10-26)".

## 2026-10-05

* **Status and wording (2026-10-05)**: Status set to `active` because the release workflow has landed (never run on GitHub or Azure). The item now lists the owner decisions that change its text (`released` trigger, production only, the superseded launch boundary). Still missing: observed runs, quarantine and missed-release reconciliation.

* **Owner decisions (2026-10-05)**: Updates deploy automatically when a stable GitHub release is published; drafts and pre-releases never deploy; an older release never replaces a newer one; production only (this replaces the item's test-then-production path for now).

* **Implemented, not run on GitHub or Azure (2026-10-05)**: `.github/workflows/release.yml` on `release: released` plus a manual dispatch (`tag`, `allow_older`, `push_only`): resolve the exact tagged commit; verify (format, `pnpm check`, all PostgreSQL suites, managed build, runtime image and smoke, ops image and smoke); push both images once by digest with locked version tags (OIDC, environment `production`); deploy under the `atlas-production` concurrency group with a version guard, migrations, grants, job image updates and `scripts/deploy/rollout.sh` (new revision at 0 % traffic, `/health/ready` on its own FQDN, checks, switch, re-check and switch back on failure, older revisions deactivated). A release with a migration is forward-fix only and has a short window in which the old revision serves against the new schema. Orchestrator gates on the integration branch `wp/azure-integration` (all three slices merged): pnpm check exit 0 (1730/1730); node scripts/test-managed-db.mjs exit 0 (28 suite files, 319 tests); build:managed, image:managed, smoke:managed exit 0; image:ops, smoke:ops exit 0 (22 checks); pnpm infra:lint exit 0 (actionlint, shellcheck, Bicep 0.47.16 build and lint). Not verified: OIDC, the `released` event, artifacts, every Azure CLI semantic the scripts rely on. Open: SHA-pinned actions, a narrower deployer role, missed-release reconciliation.

## 2026-10-03

* **Migration**: Moved from `roadmap/DG-79-automatic-release-deployment.md` into the OKF planning bundle. The body is unchanged apart from rewritten relative links; the original metadata is preserved at the end of the item.
