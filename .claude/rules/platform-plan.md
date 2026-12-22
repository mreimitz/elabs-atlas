---
paths:
  - "docs/managed-*.md"
  - "schema/managed-api.v1.json"
  - "planning/Roadmap/plans/**"
---

# Hosted platform plan

- The hosted platform's agreed behavior is `PRODUCT.md` (sections 3 to 6) and its normative contract `docs/managed-platform-contract.md` with `schema/managed-api.v1.json`. Program-level plans live in `planning/Roadmap/plans/` (start with `current.md` once it exists).
- The platform is one hosted service per installing organization: Entra sign-in and eligibility, folder grants with restricted subfolders, exact-YAML revisions, private copies, proposals with owner self-approval, full history, operator-installed releases and in-region recovery. Hosted MCP uses personal API keys acting as the person, behind the operator switch `ATLAS_MCP_ENABLED`; the Azure deployment turns it and people search (`ATLAS_ENTRA_PRINCIPAL_SEARCH`) on by default.
- Implementation is authorized for bounded slices. Cloud provisioning, spending, identity registration in a tenant and production promotion are separate owner or operator actions; never perform or assume them. Ask unresolved business decisions one at a time and do not re-ask settled ones recorded in `docs/managed-platform-contract.md`.
- `schema/managed-api.v1.json` is the normative contract. Change it together with the contract document and the contract tests; a target route is not enabled until its slice is reviewed.
- Enforce authorization in the server for every read, write, export, asset, event and MCP call, including source-lineage revocation of personal copies. Unknown identity or policy state fails closed and never falls back to local unauthenticated behavior.
- A slice is done only with its focused contract, transaction and negative-security tests green. The whole-suite proof is the test supervisor's nightly run, not a step of the slice. Cloud outcomes (sign-in, deployment, restore) need observed evidence; mocks and configuration screenshots do not prove them. Do not mark a work package done because scaffolding landed.
