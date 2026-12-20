# Brand restrictions per design system Update Log

## 2026-12-20 (slice A, stopped at wind-down)

* **Progress (slice A, contract and settings)**: built on `wp/DG-610-A`, stacked on batch 3 (f5f8bb76a); nothing has been run but Prettier. Built:
  * the `brand_settings` table, migration 170 (base plus one, renamed at landing);
  * `GET` and `PUT /api/v1/admin/brand-settings`: If-Match, administrators only (404 for anyone else, the existing administration convention), audited as `admin.brand-settings.update`;
  * `brand` on the document read;
  * `document.brand-off` and `document.brand-on` audit rows in a switching save's transaction;
  * the Public check at proposal submit and again at approval (rules `off-brand-public` and `folder-design-system-public`, each following its setting);
  * `folderSystemsPublic` replacing the interim refusal of a design system started in a Public folder;
  * the `design` verb `brand-settings`, read only, with the update an MCP exclusion by owner decision 2026-12-20;
  * the contract section "Brand mode and Public", including which kinds have a brand mode, and a pure unit test file for the brand-mode helpers.
  Placeholders are API 1.980.0 and tool contract 5.980.0.
* **Remaining (slice A, lead decisions accepted by the orchestrator 2026-12-20)**:
  * redraw: a proposal column in migration 170, `redraw` on the proposal input, and approval publishing the redrawn text while the private copy stays unchanged;
  * the refusal details in the HTTP and MCP error bodies;
  * a design package allowed in Public when `folderSystemsPublic` is on (three placement refusals still ignore the setting);
  * an asset's own choice of a folder system counting as drawn with one;
  * the check on every other path to Public (publish head, unpublished Public, folder publications);
  * an audit row when a document is created off brand;
  * confirming that the document read has the head text and that the story parser reads `brand: off`;
  * the server image lists for the new imports;
  * the service unit tests and the DB tests for every case.
  The handoff names the line anchors for each.
* **Checks owed before landing**:
  * Unit tests:
    * brand and contract: brand-mode, managed-contract, managed-route-conformance, managed-administration;
    * database access: managed-lock-access, managed-db-roles, managed-revocation-window;
    * packaging and boundaries: managed-boundary, managed-packaging, managed-shared-spec-staging;
    * migrations and backup: migration rollback marks and content coverage;
    * MCP: managed-authoring-capabilities (its input-schema hash), managed-mcp-design-area, managed-mcp-guide-size, and the MCP reference check.
  * Static checks: the words guard, typecheck and ESLint.
  * DB suites: managed-better-auth, the admin settings suite, managed-design-starts, managed-mcp-design-area, the folder design-system suite, and the older-schema suites (folder-publications-migration, search-index, search-part-index, reference-edges).

## 2026-12-19

* **Initialization**: Created roadmap item [item.md](item.md).
