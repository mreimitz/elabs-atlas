# The organization's name set at setup everywhere it is shown Update Log

## 2026-12-01

* **Initialization**: Created roadmap item [item.md](item.md).
* **Origin** (supervisor 2026-12-01): the gaps DG-401 slice C2 left (its log, 2026-12-01, "Gaps left"). C2 serves the stored name as two escaped meta tags read at start (`server/managed/organization-meta.mjs`, `src/pack/runtime-organization.ts`); this item builds on that once C2 has landed. The walk step `setupWizardWalk` checks only the pack's fallback name, because the stored name takes effect after a restart; the unit test `scripts/tests/organization-meta.test.mjs` proves the escaping (accepted by the supervisor).
