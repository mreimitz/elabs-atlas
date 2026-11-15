# Seed catalog and workspace content into a fresh local stack Update Log

## 2026-10-10

* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 0 milestone(s) ticked. (task board waived)

## 2026-10-06

* **Initialization**: Created roadmap item [item.md](item.md).

* **Implemented (2026-10-06, uncommitted on `dg-102-local-docker`)**: `infra/local/seed-local.mjs` creates Examples, Templates and Components as the local owner, components in dependency order, pins component links to publications, completes catalog parts as built-ins, publishes through self-approval, heals an unpublished seeded document on a later start, and writes a completion marker in the `state` volume so deleted or renamed seeded documents are not recreated. Evidence: `--local-seed-only` 5/0; real run: 10 of 10 published, restart and down/up logged `existing`, then with the marker `local-seed-skipped`; folders appear once. Not met: "a copy of a template" — the copy route (`POST /api/v1/copies`) is not mounted pending the owner's copy-limit decision, so the hosted UI has no Make a copy action.
