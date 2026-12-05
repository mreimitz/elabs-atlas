# A release publishes images only; the deploy kit is a labelled reference Update Log

## 2026-12-05

* **Initialization**: Created roadmap item [item.md](item.md).

* **Delivered on the item branch**: the release command is publish-only and its report names the operator's sequence (A, with `scripts/tests/release-command.test.mjs`); the GitHub deploy workflow, the build-and-deploy registry task and the four helpers only they used are deleted, every kept deploy file says it is a reference Atlas's release never runs, and `scripts/tests/release-publish-only.test.mjs` pins that (B); instructions, README, product policy and docs say a release publishes images and deployment is the operator's separate act (C, and the lead). DG-79 archived, DG-456 reworded, DG-382 notes the deleted task.
* **Deviation, milestone 2 reworded**: the root deploy settings file is kept without its registry task context. Removing it would change the settings validator, two tests and the Azure setup guide, which still reads `azure.host`; the local operations service reads `repository.slug`. Nothing in it is read by a release.
* **Review**: A+C round 1 FIX (writers were stopped by a scale-to-zero that cannot hold); fixed by taking the app out of service and deploying outside the backup schedule, the replica command marked unverified. B round 1 PASS, revert proof 4/4 proven, no weakening. Non-blocking findings applied: deploy identities named as such, the threat model names the publish workflow's registry sign-in, the convert script names the image it needs, the pack doc says who reads the root settings.
* **Follow-ups, not in this item**: the deploy kit's own self-build mode and the convert script's run-ID image are unused by a published release; the deploy kit stamps a deploy-time release name, so the release notes history in an image does not name that deploy; `pnpm infra:lint` fails before this item on the disabled publish workflow's `if: false`.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 0 milestone(s) ticked. (task board waived)
