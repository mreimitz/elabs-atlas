# DG-71 log

## 2026-10-10

* **Owner decision (2026-10-10, close-out batch)**: Every live-only Azure/Entra acceptance (DG-72 live sign-in, DG-71 corporate decisions, DG-82 sign-off, DG-56 group grants, DG-74 object storage, DG-73 revocation window, DG-65 retention/operations decisions) moves into the new pilot item DG-123 (in the source repository), so code-complete items can retire on their code and local evidence. DG-83 now depends on DG-123.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 0 milestone(s) ticked. (task board waived)

## 2026-10-05

* **Owner decisions (2026-10-05), partial**: G-HOSTED-MCP (`deployment-default`: hosted MCP on by default in Azure deployments) and G-IDENTITY (`people-search-default`: people search on by default in Azure deployments) now carry `partialDecisions` by the Business Owner in `x-decision-gates` and the contract register; both gates stay open with their co-sign-offs not recorded. The contract test pins both parts.

## 2026-10-03

* **Migration**: Moved from `roadmap/DG-71-platform-decisions-contracts.md` into the OKF planning bundle. The body is unchanged apart from rewritten relative links; the original metadata is preserved at the end of the item.

* **Owner gate (next-wp batch 1)**: Steps 1, 3, 4, 5 are implemented. Step 2 cannot close: all eleven decision gates in the register (G-AZURE, G-IDENTITY, G-REVOCATION, G-RESTRICTED-ADMIN, G-PROTECTED-DETACH, G-RETENTION, G-DEPLOYMENT, G-OPS, G-REGIONAL-DR, G-CAPACITY, G-HOSTED-MCP) are still open. Skipped until the owner resolves or defers each.

* **Owner decision (next-wp batch 2), G-RESTRICTED-ADMIN**: The Business Owner chose a named company administrator group that may create top-level folders and reassign ownership of an orphaned folder. Every such action is audited, and administrator membership grants no content read access without an ordinary folder grant. Security co-sign-off is not recorded. Still to do: record it in `x-decision-gates` and the contract document (deferred while the batch 2 route slice owns the schema file); the group identity itself waits on G-IDENTITY.

* **Owner decision (next-wp batch 2), G-REVOCATION**: The Business Owner set a 15-minute revocation window: Atlas re-checks each signed-in user's company eligibility at least every 15 minutes. Directory outage rule: once the last successful check is older than 15 minutes and the directory cannot be reached, the session becomes read-only (no saves, approvals, publication, grant changes or downloads) for at most one further hour, then access is refused until a check succeeds. A check that positively reports loss of eligibility revokes at once. Identity/security co-sign-off is not recorded. Still to do: record it in `x-decision-gates` and the contract document.

* **Recorded (next-wp batch 2)**: G-RESTRICTED-ADMIN and G-REVOCATION are now `decided` in `x-decision-gates` (`schema/managed-api.v1.json`) and the register table of `docs/managed-platform-contract.md`, with `decidedBy`, `decidedOn` and a `coSignOff` note that security/identity co-sign-off is not recorded; the contract test validates the decided-gate shape. Nine gates remain open, so step 2 stays open.

* **Owner decision (next-wp batch 3), G-PROTECTED-DETACH**: The Business Owner decided that protected reusable components cannot be detached in Internal V1. In a private copy, a published component owned by someone else can only be used as published or replaced by a different component; detach requests are refused. Technical Owner co-sign-off is not recorded. Still to do: mark the gate decided in `x-decision-gates` and the contract register (deferred while the batch 3 write-route slice owns the schema file).

* **Owner decision (next-wp batch 3), G-CAPACITY (partial)**: The Business Owner set the maximum size of one saved diagram revision's YAML text on the hosted service to 2 MB (2,097,152 bytes of UTF-8 source). Attachments/assets are counted separately and remain undecided, as does the latency target; G-CAPACITY stays open for those. Technical Owner co-sign-off is not recorded.

* **Recorded (next-wp batch 3)**: G-PROTECTED-DETACH is `decided` in `x-decision-gates` and the contract register; G-CAPACITY carries a `partialDecisions` document-size entry and stays open for assets and latency. The document limit is implemented as 2,000,000 bytes, inside the decided 2 MB ceiling, because every read/history/snapshot path is already bounded there. Merged with the DG-57 write-route slice.

* **Owner decision (next-wp batch 4), G-CAPACITY**: No per-person private-copy cap was chosen; the copy route therefore stays unmounted until a copy/storage limit is decided. Private copies will live in a personal "My copies" area (see the DG-75 log).
