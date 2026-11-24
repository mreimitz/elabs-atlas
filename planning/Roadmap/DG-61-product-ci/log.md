# DG-61 log

## 2026-11-24

* **Previous-version corpus check (open gap 1, local slice; base 00a40278)**: `pnpm compat:corpus --previous <git-ref>` (`scripts/compat-previous.mjs`) extracts that commit with `git archive` into a throwaway directory, reuses this checkout's `node_modules` when the lockfile, manifest and patches match (otherwise a frozen-lockfile install), builds that commit's own content engine, and reads every current corpus fixture through that commit's own adapter. It fails when the previous version throws, does not keep the exact text, reports an error without a location, previews an upgrade that is not a dry run or not idempotent, or draws a valid document with other nodes or edges; documents it cannot read (text kept) are listed, not failed. `/release` step 3 now runs it against the live commit. Evidence: `node --test scripts/tests/compat-previous.test.mjs` 5/5 and `scripts/tests/compat-corpus.test.mjs` 6/6; revert proof (the redraw rule disabled) fails one test; real runs `--previous HEAD` (same dependencies) and `--previous a7443d1c` (2026-11-14, other dependencies, install path) both 21/21, 0 unreadable, throwaway directories removed. Not done: an automatic run on the live release path, and the other open gaps (tests on the exact released commit and image, release workflow actions pinned by SHA). The live step (a failing check seen to stop a release) stays moved to pilot acceptance (DG-123, not yet in this repo).

## 2026-10-26

* **Release scope**: This item does not hold the next release (owner decision 2026-10-26: app gaps hold it, operations gaps do not). The live step (a failing check seen to stop a release) moved to DG-123; the code gaps stay open as later work.

* **Audit**: milestones checked against main 8e3162e3's code and tests (not this log); CI jobs, DB fixtures, migration tests and the hosted proof met; local smoke superseded (DG-113); see "Open gaps (audit 2026-10-26)".

## 2026-10-24

* **Step 5 slice landed (workflow hardening, next-wp run 2026-10-24)**: `.github/workflows/ci.yml` now gives the workflow token read-only `contents` permission by default, pins every action by full commit SHA (checkout, pnpm/action-setup, setup-node, upload-artifact), and adds a `managed-db` job that builds the managed engine, pulls `postgres:16` and runs `node scripts/test-managed-db.mjs`. `scripts/tests/ci-workflow.test.mjs` guards these properties; `docs/testing.md` describes the CI jobs. Commit `7b20dc9f`, fast-forwarded to main from `wp/DG-61-ci` after a reviewer PASS in round 1. Revert proof: the read-only token, SHA pins and database job tests fail without the workflow change; the verify, compatibility corpus and hosted browser proof tests pass without it because they guard jobs that already existed.
* **Gates**: `pnpm gate` exit 0 in 114s on the rebased branch (reviewer run 87s).
* **Not verified**: GitHub Actions is still blocked by billing, so the new `managed-db` job has never run remotely and no deliberately failing run was observed; the item stays active. `release.yml` still uses tag-pinned actions (follow-up for step 5).

## 2026-10-11

* **Step 4 slice landed (503 cause diagnostics)**: Every caught 5xx now writes one `request-failed` log entry naming its cause chain: error names, Atlas codes, SQLSTATEs and Node system codes, the store transaction stage, the policy site and the first repository frame, never messages, SQL, values or identifiers. Public responses are unchanged. The hosted proofs (`scripts/tests/managed-e2e-browser.mjs`, `scripts/tests/managed-refresh-browser.mjs`) write the server's output to `server.log` in the `--evidence` directory. The identity and session wrappers, OIDC discovery, MCP connect and the sign-in callback (which answers a browser with a redirect, so the app never logged it) keep the failure they replace. Commits `9f59d586` and `4409a233` (merge `0fbfdc3f`), `a8a91213` and `437e72e5` on `wp/batch-1011`. The 2026-10-11 folder-create 503s were not reproduced: the final walk's `server.log` holds no `request-failed` entry. The leading hypothesis (the folder policy lock wait exceeding `lock_timeout` under heavy machine load) stays unconfirmed until the next occurrence names its cause.
* **Cause gaps left for follow-up** (files other sessions were editing during this batch): `server/managed/api-keys.mjs` catch-alls, `requireAllowed` and `ManagedReadError` in the read services, `effectiveFolderAccess` in `server/managed/policy.mjs` dropping the policy failure, the catch-alls in `server/managed/directory.mjs`, and the fallback throws and `authenticate` catch in `server/managed/identity.mjs`. Each still answers the same 503; only its logged cause is thinner.
* **Gate fix**: The full database suite failed on main `8a6a934b` alone: DG-130 composes one shared, default-sized people-search limiter, which overrode the smaller limit `scripts/integration/managed-folder-delete-search.test.mjs` sets through its folder-services seam, so its sixth search was allowed. The test now gives folder services its own limiter again; production always used the default limit and is unaffected.
* **Gates (`wp/batch-1011` at `0502bdd2`, main merged)**: `pnpm check` exit 0 (3589 tests, 3587 pass, 0 fail); `pnpm format:check` clean; `pnpm planning:check` OK; hosted walk `scripts/tests/managed-e2e-browser.mjs --evidence` 456/456 with `server.log` written. `node scripts/test-managed-db.mjs` failed 2 tests in the people-search file (the gate fix above); after the fix it passed 410/410, exit 0.

## 2026-10-10

* **Owner decision (2026-10-10, close-out batch)**: The previous-release engine replay of the frozen compatibility corpus moves here from DG-60 and is added to step 2: the release process keeps the previous engine bundle and runs `pnpm compat:corpus --engine` against it.

## 2026-10-03

* **Migration**: Moved from `roadmap/DG-61-product-ci.md` into the OKF planning bundle. The body is unchanged apart from rewritten relative links; the original metadata is preserved at the end of the item.
