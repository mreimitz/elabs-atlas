# DG-78 log

## 2026-11-30

* **Remaining work closed (branch wp/DG-78, base f9bbf126)**: the stale docs are corrected (`docs/managed-deployment.md`, `docs/deploy-to-azure.md`); the narrower deployer role moved to DG-64 (lead decision 2026-11-30, supervisor session) with its live proof in DG-456. Already handed off: the live steps (private endpoints, live what-if, monthly cost) to DG-456, measured capacity to DG-62, budget alerts to DG-81; the separate test environment is superseded (owner decision 2026-10-05, production only).
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 0 milestone(s) ticked. (task board waived)

## 2026-10-26

* **Release scope**: This item does not hold the next release (owner decision 2026-10-26: app gaps hold it, operations gaps do not). The live steps (private endpoints, live what-if, monthly cost) moved to DG-123; the narrower release role and the stale docs stay open as later work.

* **Audit**: milestones checked against main 8e3162e3's code and tests (not this log); infrastructure as code, per-workload identities and the live provisioning met; separate test environment superseded (production only, 2026-10-05); see "Open gaps (audit 2026-10-26)".

## 2026-10-05

* **Least-privilege secrets (2026-10-05)**: An independent assessment found that the app identity had Key Vault Secrets User on the whole vault (it could read the PostgreSQL administrator URL and the write-capable backup deploy key) and that all jobs shared one identity. Fixed: five workload identities (app, db-roles, migrate, admin, backup) replace the earlier two, each with AcrPull and Key Vault Secrets User on exactly its own secrets (secret-scoped role assignments in the workloads stage, so a first workloads run may need a retry while roles propagate); the vault no longer allows template deployments to read secrets. `scripts/tests/deploy-infra.test.mjs` pins the identity-to-secret table and refuses any vault-wide data role. Gates: pnpm check exit 0 (1804/1804); pnpm infra:lint exit 0 (Bicep build and lint clean); Prettier clean. Not verified on Azure: secret-scoped assignments, their propagation time, Container Apps Key Vault references with a single-secret role. Remaining: the deployer's Contributor role can still change a workload to reach its secrets (narrower custom role open).

* **Status and wording (2026-10-05)**: Status set to `active` because implementation has landed (not deployed). The item now lists the owner decisions that change its text (Container Apps, production only). An independent read-only assessment found no acceptance point met by observed Azure evidence; the item stays open.

* **Owner decisions (2026-10-05)**: Hosting is Azure Container Apps (not the concept's App Service with slots), with one production environment and no separate test environment. The nightly git backup goes to a separate private GitHub repository with an owner-provided SSH deploy key. Recorded as owner decisions only; G-AZURE (region, tiers, network, budget) still needs the corporate subscription owner.

* **Implemented, not deployed (2026-10-05)**: Bicep in `infra/azure/` (Log Analytics, VNet with delegated subnets, private DNS, PostgreSQL 16 flexible server with private access only and a 35-day backup retention placeholder, Container Registry, Key Vault with RBAC and purge protection, two user-assigned identities with AcrPull and Key Vault Secrets User only, a workload-profiles Container Apps environment, the `atlas` Container App in multiple-revision mode, and the jobs `atlas-db-roles-init`, `atlas-db-roles`, `atlas-migrate`, `atlas-backup` and `atlas-admin`); `scripts/db-roles-managed.mjs` with `infra/azure/sql/` (three login roles and the complete least-privilege runtime grants, proven on PostgreSQL 16 by composing the real services under `atlas_runtime`; it corrected three documented grants that would have broken move previews, the sign-in attempt sweep and grant upserts); the `atlas-ops` image target and its smoke; reference `docs/managed-deployment.md` and the how-to `docs/deploy-to-azure.md`. Steady-state readiness probe is `/health/live` (orchestrator decision so an Entra/Graph outage cannot take the single replica out of rotation, in line with G-REVOCATION's read-only grace); the release gate still uses `/health/ready`. Gates: see the DG-79 entry. Not verified: anything on Azure (no ARM validation or deployment, Key Vault references, VNet, Azure PostgreSQL administrator model, CA chain). The item stays planned until a real provisioning run is observed.

## 2026-10-03

* **Migration**: Moved from `roadmap/DG-78-azure-infrastructure.md` into the OKF planning bundle. The body is unchanged apart from rewritten relative links; the original metadata is preserved at the end of the item.
