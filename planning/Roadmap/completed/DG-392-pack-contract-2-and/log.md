# Pack contract 2 and the pack test kit Update Log

## 2026-12-02

* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08, DC-09. 4 milestone(s) ticked. (task board waived)

## 2026-11-29

* **Landed (lead)**: Reviewer PASS after fix rounds (schema v2 and the test kit in the images; every checks script scanned, `node:module` refused; symbolic links under checks refused). Evidence on 4414f714: `pnpm build:managed && pnpm image:managed && pnpm smoke:managed` exit 0, 32 of 32 checks, migrations 101 of 101; `pnpm image:builder && pnpm smoke:builder` exit 0: `atlas pack check --pack acme` and `atlas build --pack acme --ops` pass in the builder image with no network (contract B criterion 3); DB suite hosted-catalog-store exit 0 (2 pass, 4 skipped because the neutral pack seeds no curated catalog collection, as at base). The full proof runs once on the merged batch.
* **Builder (branch wp/DG-392)**: Pack contract 2 implemented on the owner decision of 2026-11-29: the loader reads contract 2 only and refuses a contract 1 pack with the conversion steps; `atlas` (a version range) is required and checked at every load, at `atlas pack check` and before any `atlas build` step; `deploy` is refused and the deploy settings moved to `deploy/azure/settings.json` at the repository root, with `signIn.accountLabel` as a product wording key. The pack test kit (`@atlas/pack-test-kit`, `test-kit/`) is the only import a pack check may use besides Node's modules and its own checks folder; `atlas pack check` refuses any other. The neutral pack's 10 checks run on the kit alone. Schema `schema/organization-pack.v2.json` replaces v1, and `scripts/tests/organization-pack-docs.test.mjs` compares the docs' field table with it. The acme contract 2 fixture passes `atlas pack check` in the unit path; the builder-image run stays unverified, because the root `Dockerfile` and `.dockerignore` (not owned by this item) still copy schema v1 and do not copy `test-kit/`. Spike S1's unverified points (operations and render images, reproducibility, registry push and pull, builder leak review) stay open.

## 2026-11-21

* **Initialization**: Created roadmap item [item.md](item.md).
