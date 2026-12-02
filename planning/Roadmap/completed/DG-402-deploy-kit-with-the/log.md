# Deploy kit with the compose and Azure targets Update Log

## 2026-12-02

* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 0 milestone(s) ticked. (task board waived)

## 2026-11-30

* **Built (wp/DG-402-a)**: `edition-template/deploy/deploy.sh <target>`, one entry for every target, checks that `deploy/<target>/settings.json` names its folder and runs that target's `deploy.sh`. The compose target now starts the digest as a `candidate` service first (same image, environment and checks as the app, the migration and grants run before it), checks the running image, `/api/version` against the image's release labels and `/health/ready`, and only then switches `EDITION_IMAGE`; a failed candidate is removed and the app is not switched. The azure target holds today's release and rollout scripts as byte-identical copies of Atlas's `scripts/deploy/` (regular files, compared by a test; an earlier draft linked them, replaced before landing because a registry task's clone or an archive may drop a link), adds an edition mode to `release.sh` (three images by digest from the registry), an edition `release-task.yaml`, and a `deploy.sh` that starts the task and waits for its run. Backup: a `backup` service and `backup.sh` with a cron line and a systemd timer for compose (02:00 UTC, the Azure job's schedule); both targets documented in Atlas's `docs/edition-repository.md`.
* **Ran**: `node --import ./scripts/register-css-test-loader.mjs --test` on `deploy-scripts`, `edition-check`, `edition-compose`, `edition-release`, `edition-template`, `edition-deploy-kit`, `deploy-infra`, `deployment-artifacts`, `pack-deploy`, `check-public-tree` (164 of 164 pass); revert proofs (old `compose/deploy.sh`: 4 fail; old `release.sh`: 2 fail; kit scripts removed: 9 fail; old `compose.yaml`: 5 fail); Prettier, ESLint, `sh -n`/`bash -n`, `shellcheck -x` on every deploy script. No Docker, Azure or registry command ran.
* **Left to the owner**: the live runs listed under "Owner-only verification (moved to DG-456)" in item.md.

* **Review and move (lead)**: reviewer round 1 PASS with no blocking finding; the five small findings fixed in one commit (an interrupted rollout removes the candidate, wording, the azure print sentence, a Notes line on the registry task, the backup key no longer printed). The lead's own revert proof: without the trap line, edition-release fails 1 of 21 (the interrupt test); with it, 98 of 98 across five deploy test files. The four live steps are now listed in DG-456. Follow-ups, not built: a lock against two compose rollouts at once, checking the candidate without a loopback port, the edition's own version in `/api/version`.

## 2026-11-21

* **Initialization**: Created roadmap item [item.md](item.md).
