# Upgrade a hosted server across many releases Update Log

## 2026-12-07

* **Two milestones added (lead decision 2026-12-07), from requests of the first edition**: the rollout script's move back after a migration, and the template after a restore. The edition reports that a restore to a new server with a private endpoint and a DNS zone group in the existing subnet worked in its rehearsals on 2026-12-06; this is its report, not evidence from this repository, and moving production onto the restored server is unproven. The live restore proof stays in DG-456. Until the script is changed, `docs/deploy-to-azure.md` says when not to use it.

## 2026-12-05

* **Owner decisions**: generic deliverables; part of the first edition split, clean cut afterwards.

## 2026-12-04

* **Initialization**: Created roadmap item [item.md](item.md).
