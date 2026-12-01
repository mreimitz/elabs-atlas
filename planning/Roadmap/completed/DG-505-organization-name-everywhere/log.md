# The organization's name set at setup everywhere it is shown Update Log

## 2026-12-01

* **Landed (supervisor, 2026-12-01)**: squashed onto main as 2ef8e79a; the supervisor's fast gate was green (276 unit files, typecheck, lint, format, planning). Before landing, the walk step `setupWizardWalk` passed 29 of 29 checks, including the stored name `Walk & "Setup" <Co>` reaching the entry page's meta tag exactly and the sign-in banner, without a restart. The owner's server on port 6181 was restarted on it.

* **Built (lead, 2026-12-01)**: branch `wp/DG-505` on ac1696a3. Supervisor decisions: the names apply live in production too, through one code path, with the environment still winning (no development-only path, `.claude/rules/one-hosted-ui.md`); MCP `n/a` confirmed.
  * Finishing setup puts the organization's names in effect at once: the setup service reads the names in effect (environment, else the stored value once setup is complete) and hands them to the same override a start sets (`applyOrganization`, wired in composition). A failure to read them back logs `setup-organization-not-applied` with a code only and never fails the completion. Another running instance picks the names up at its next start (the pilot runs one instance).
  * `pnpm dev` passes the names a completed setup stored to its server at start, as a deployment's start does, so a restart keeps them.
  * The development sign-in banner names the organization in effect when the page is drawn, escaped.
  * A published self-contained page carries the two organization meta tags (`atlas-organization`, `atlas-organization-short`), escaped; without names the page is byte for byte as before.
  * The print view and cover logos needed no change: they run in the app and read the entry page's meta tags, which the server writes from the names in effect on every request.
  * Tests: setup apply at finish with the environment winning, and a failed read-back that still completes (`managed-setup-connections`); the published page's meta escaping and the unchanged page without names (`illustration-live-host`); the banner's escaped name (`managed-dev-identity`). Each fails without its fix (revert proofs: the apply line removed; `html.ts` reverted, and its escaping removed; `dev-identity.mjs` reverted). `setupWizardWalk` now stores `Walk & "Setup" <Co>` and checks, without a restart, the entry page's meta tag equals it exactly and the sign-in banner names it.
  * Docs: `docs/managed-server.md` (setup and the organization keys row) and `docs/managed-platform-contract.md` (applied at start).

* **Initialization**: Created roadmap item [item.md](item.md).
* **Origin** (supervisor 2026-12-01): the gaps DG-401 slice C2 left (its log, 2026-12-01, "Gaps left"). C2 serves the stored name as two escaped meta tags read at start (`server/managed/organization-meta.mjs`, `src/pack/runtime-organization.ts`); this item builds on that once C2 has landed. The walk step `setupWizardWalk` checks only the pack's fallback name, because the stored name takes effect after a restart; the unit test `scripts/tests/organization-meta.test.mjs` proves the escaping (accepted by the supervisor).
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-09. 0 milestone(s) ticked. (task board waived)
