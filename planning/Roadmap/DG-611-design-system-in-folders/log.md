# Design system as an asset kind in folders; the nearest design system Update Log

## 2026-12-19

* **Initialization**: Created roadmap item [item.md](item.md).
* **Decision**: data model approved A/A/A, lead decision 2026-12-19. (1) A folder's design-system setting lives in a new table folder_design_systems (folder_id key, package_id, set_by, set_at), one add-only migration; every set and clear writes an audit event, so history comes from the audit log; one indexed lookup per ancestor keeps the nearest-folder walk cheap, and the folders table that trash, move and publication read stays unchanged. (2) A folder design system publishes without review through self-approval in the review services' core, in one transaction, as component and project publishing already do, so there is one publication path and history, audit and impact reports stay unchanged. (3) "Based on" an official system stays in the package document as data, the theme member's existing starts-from reference with a follow rule; no schema change and no second source of truth.
