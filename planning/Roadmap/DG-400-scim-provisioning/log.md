# SCIM provisioning Update Log

## 2026-12-01

* **S0, contract**: Status active. The SCIM provisioning contract is written (contract 1.57.0: the provisioning token scheme and models reserved; routes, token operations, linking, group mapping, deactivation, errors, limits and logging in the contract document), with the lead's decisions of 2026-12-01 and the open recommendations marked. The mcp field now records the owner's administration exclusion for the token routes. Steps S1 to S4 and the revocation-window inventory added with their checks.
* **S0, review fixes**: The deactivation is split into an engine part (the admission decision, in the engine's SCIM transaction) and one Atlas transaction (block, sessions, keys), with the plugin's retries, both failure directions and how each converges stated. Linking needs a provider-asserted email. Deferred operations listed under S1; measurable checks added to S1 to S4; contract version marked a placeholder.
* **S0, second review fixes**: The call order follows the plugin: the projection runs before the hook, and after the hook come only the session deletion (inactive only), the connection fence and the commit; group writes call only the projection. The S2 forced-failure checks inject the failure after the hook. Pre-S1 single sign-on users get the marker only at their next sign-on (no backfill); the plugin's concurrent-change 409 is retryable; S1 updates the admin family's MCP exclusion text.

## 2026-11-21

* **Initialization**: Created roadmap item [item.md](item.md).
