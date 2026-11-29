# Edition repository template Update Log

## 2026-11-29

* **Milestone 1 landed (lead)**: reviewer (sonnet) round 1 FIX: the builder image's `atlas` command imported `edition-check.mjs` and the schema, which neither `.dockerignore` nor the builder stage carried (`builder-image.test.mjs` 12/13). Fix round 1 copies both and puts the digest caveat in the success line; the lead verified it: 84/84 unit tests (edition-check, atlas-command, builder-image, managed-packaging), `image:builder` and `smoke:builder` exit 0, and inside the built image (`--network none`) `atlas pack check --edition` refuses the template without a pack (exit 1), refuses Atlas 1.4.2 against the fixture pack's `>=0.1.0 <1.0.0` (exit 1), and passes with 0.1.0 (exit 0, digests not compared). Item set active.
  - Open: a wrong digest is caught only with `--manifest`; whether step 1 must require a manifest is decided with the Dockerfile milestone. Milestones 2 to 4 remain.
* **Declaration and check built (milestone 1, branch wp/DG-393-a)**: `edition-template/` holds `atlas.edition.json` and its schema; `atlas pack check --edition <path> [--manifest <file>]` is step 1 of contract C5, documented in `docs/edition-repository.md`. Every refusal of Contract C criterion 2 names its key or value and has a test. Digests are compared against a release manifest passed with `--manifest`; without it they are checked for shape only. The Dockerfile and `deploy/` stay in `scripts/tests/fixtures/edition-repository/` until their milestones. The item stays `planned`.

## 2026-11-21

* **Initialization**: Created roadmap item [item.md](item.md).
