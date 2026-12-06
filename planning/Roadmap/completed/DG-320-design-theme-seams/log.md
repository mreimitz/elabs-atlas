# Theme and design seams: schemas, kinds, slots, migrations, routes Update Log

## 2026-12-06

* **Retirement check (lead decision 2026-12-06 under the owner's delegation of 2026-12-06)**: all four milestones met on main: migrations 080-design-kinds-slots.sql and 081-design-records.sql, scripts/integration/hosted-design-area.test.mjs, managed-design-seed.test.mjs and scripts/tests/managed-design-area.test.mjs (24, 13, 14, 11 passing in the 2026-11-08 DB run, log below). Full gate green on 2c50ae7d9 (docs/releases/0.1.0-rc.4/release-note.md, Verification limitations: the exact-tree full gate passed with no failures and stamped that tree). No owner step is left.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-05. 0 milestone(s) ticked. (task board waived)

## 2026-11-08

* **Review round 2**: wp-reviewer (opus) PASS on `wp/DG-320-seams` `a77f69ed3`, no blocking findings; its `pnpm gate` exit 0 (affected checks 627 s, 832 unit test files). Revert proof: the round-2 fixes fail on `7ed7ba0f6` (design schemas, asset grants, Design root kinds, "opening the area names nobody", zero-owner area, mark outside the area fails closed, N1 by hand).
* **DB run (lead)**: on `a77f69ed3`, exit 0: hosted-design-area 24, managed-asset-grants 13, managed-areas 14, managed-db-roles 11, managed-folder-workflows 6, managed-public-assets 7, managed-catalog-area-migration 11, managed-public-auto-publish 1, all passing.
* **Merged** into the story integration branch `wp/story` (merge `0b2dd4572`). The item stays active until it lands on main with the story track and the proof runs pass.
* **Carry-over (non-blocking, for DG-322 and later items)**: (1) the grants listing does not carry the provisioning mark, so the Design UI would show the provisioner as Co-owner; expose it when the Design UI is built. (2) Once an administrator removes the marked grant, every later owner of record is a design owner; say so in the Design section of `docs/managed-policy.md` or mark owner-of-record grants explicitly. (3) Folder-owner notification queries count the marked grant, so a former administrator keeps getting Design owner notifications; add `AND NOT g.provisioned`. (4) `platform.mjs` checks the `provisioned` type after its inserts; move the check first. (5) Rewrap the long header line of migration 081. Also open: `docs/managed-storage.md` does not describe migration 081; `image:managed`, `smoke:managed`, `image:ops` and `smoke:ops` not run (the operations allowlist changed).

## 2026-11-07

* **Initialization**: Created roadmap item [item.md](item.md).
* **Decision (lead)**: A diagram's existing `theme:` field keeps one meaning, the name of a theme. The existing value `org` resolves to the shipped base theme. The diagram file format does not change in this item.
* **Decision (lead-accepted)**: The Design area (root and its sections Themes, Story designs and Document designs) is created at runtime on an administrator's first `GET /api/v1/design-area`, as Public and Catalog are, not by a migration: a migration has nobody to name as owner.
* **Decision (lead-accepted)**: Design ownership reuses folder-owner grants with no new role. A grant on the Design root owns the whole area; a grant on one section owns only that section. Only an administrator changes the grants of the root and the sections, so a design owner cannot name further design owners.
* **Decision (lead-accepted)**: The theme and document-design kinds have no proposal slots yet (review into Design is deferred), and ordinary kinds are not refused in the Design sections.
* **Decision (lead-accepted)**: Theme artwork is referenced as `image: sha256:` rather than `ref`; the `extends` chain is not checked at inspection (no lookup there); logos are not cross-checked against artwork keys.
* **Decision (lead-accepted)**: The DG-178 behind-next anchor is omitted, and widening review targets to the design kinds is deferred.
* **Decision (lead-accepted)**: No MCP tool for the Design area yet; `GET /api/v1/design-area` has no MCP counterpart and the tool contract version is unchanged.
* **Decision (lead, fix round 1)**: Opening the Design area makes nobody a design owner; only an administrator naming someone does. A folder cannot have a group as owner (owners are people and must match the person folder-owner grants), so the provisioning administrator stays owner of record and their grants on the root and the sections carry a provisioning mark (`folder_grants.provisioned`, migration 081) that does not count as design ownership. The area works with no design owner at all.
* **Decision (lead, fix round 1)**: The theme name `org` is reserved like `base`: a stored theme may not take either name, in the theme check and in migration 081.
* **Fix round 1**: A refused create or grant change in the Design area answers 404 like every other folder denial (the DB suite expected 403); only a non-administrator opening the area gets 403. Only an administrator adds a section; the Design root itself takes no theme or document design; asset sharing in Design is refused with its own reason; Design folders never appear on the orphaned-folders list; runtime grants, the operations image allowlist, the reference picker and the kind list were aligned.
