---
type: "Research Output"
title: "Atlas: the organization-internal Azure deployment concept"
description: "Research output of RS-07: Hosted platform architecture and security."
tags: ["research","RS-07"]
timestamp: "2026-10-03T00:00:00Z"
status: "final"
---

# Atlas: the organization-internal Azure deployment concept

Date: 2026-10-02.

Status: **Implementation authorized and started. Internal V1 prioritizes the professional organization platform; owner-designated enhancements and formal onboarding are V2. Production prerequisites remain pending.** The owner authorized implementation with subagents on 2026-10-02. Azure provisioning and production deployment have not started.

Current execution scope: [internal V1 delivery plan](../../../Roadmap/plans/2026-10-02-internal-v1-delivery-plan.md) and [roadmap](../../../Roadmap/plans/item-index.md). Internal V1/V2 are new delivery labels, separate from the historical local R1 and the older document titled Atlas v2.

## 1. Outcome and agreed requirements

Provide a centrally hosted Atlas for organization employees, with corporate sign-in, governed publication, personal editing, complete saved-version history, and automatic application updates.

| Area                | Confirmed decision                                                                        |
| ------------------- | ----------------------------------------------------------------------------------------- |
| Users               | Approximately 400 eligible employees; 5–10 concurrent users                               |
| Identity            | Approved organization employees only; eligibility assigned through company-managed Entra groups   |
| Network access      | Employees may connect from anywhere, subject to corporate sign-in/security policies       |
| GitHub accounts     | Employees do not need GitHub accounts for any Atlas workflow                              |
| Infrastructure      | An existing corporate Azure subscription can provide databases and application services   |
| Application updates | Automatically deploy stable releases after automated checks; stop or roll back on failure |
| Folder rights       | Inherit by default; folder owners may establish restricted subfolders                     |
| Personal copies     | Users may privately modify accessible published diagrams and submit proposed changes      |
| Revocation          | Personal copies become inaccessible when source-folder access is revoked                  |
| Approval            | Assigned diagram owner or folder owner; self-approval is explicitly allowed               |
| History             | Keep every saved version for as long as the document exists                               |
| Downloads           | Allowed; a download creates an ungoverned copy                                            |
| Recovery            | At most one hour of lost saved work; restore service within four hours                    |
| Criticality         | Noncritical internal application; recovery measured in hours is acceptable                |

The recovery baseline below concerns an in-region recovery. Whole-region disaster recovery is a separate unresolved operating requirement, not an implied guarantee.

## 2. Scope and prerequisites

### First managed release

- Corporate sign-in and group-based eligibility.
- Folder access, diagram ownership, private copies, proposals, and approved publication.
- Revision history, comparison, restore-as-new-revision, and authenticated downloads.
- Managed backend, repeatable Azure deployment, stable-release automation, monitoring, and tested recovery.
- Preservation of the existing local filesystem mode.

### Deferred scope

Explicit V2 items: DG-29 catalog insertion, DG-32 advanced presentation, DG-33 live-ops, DG-39 vendor profiles, DG-40 editable PowerPoint, DG-63 library harvest, and DG-66 formal employee onboarding/adoption. They are not internal V1 launch dependencies. DG-34/41/42 remain unscheduled.

- External guests, anonymous hosted links, and multi-organization tenancy.
- Simultaneous collaborative editing of the same draft.
- Multi-region active-active operation and microservice decomposition.
- Recall or enforcement of permissions on downloaded files.

Hosted MCP must remain disabled until its own token validation and shared authorization tests pass. It must never inherit the unauthenticated local MCP deployment model.

### Open prerequisites

These are not resolved by this concept and must be assigned before implementation or production rollout as appropriate:

| Prerequisite                                                                                               | Needed by                                                 |
| ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Azure region, resource group, allowed service tiers, network controls, and budget                          | Infrastructure design and provisioning                    |
| Entra tenant registration, eligibility groups, directory lookup permissions, and corporate access policies | Identity integration                                      |
| Authorization for GitHub deployment federation and runner connectivity                                     | Release automation                                        |
| Named service operator, alert recipients, backup owner, and incident ownership                             | Production readiness                                      |
| Access-revocation window and acceptable directory outage behavior                                          | Authorization acceptance tests                            |
| Deleted-document retention, backup/archive retention, and data deletion requirements                       | Retention automation; no permanent purge before agreement |
| Regional disaster recovery requirement and permitted backup locations                                      | Backup configuration                                      |
| Whether protected reusable components may be detached and edited in personal copies                        | Personal-copy and composition specification               |

Working defaults in this document are proposals, not additional accepted business decisions. The owner has authorized implementation; unresolved corporate and policy decisions still gate the affected capabilities.

## 3. Current implementation and architectural change

Atlas currently serves workspace and catalog APIs through local Vite middleware. The local session explicitly reports that user authorization is not enforced. Local history reads Git commits; it is not a managed revision, permission, or approval service.

Relevant files:

- `server/workspace-plugin.mjs`: local API and MCP mounting.
- `server/session.mjs`: local capability contract.
- `server/local-guard.mjs`: localhost boundary.
- `server/workspace-fs.mjs`: filesystem operations and Git history.
- `src/workspace/client.ts`: existing frontend API seam.
- `.github/workflows/ci.yml`: existing application verification.

This proposal adds a production backend. Deploying the existing development server is not the production approach.

The earlier platform concepts proposed Git-first managed storage and used paths from a former monorepo. This concept recommends PostgreSQL-first managed storage for the expanded collaboration requirements. That recommendation has not yet been implemented; do not interpret old roadmap descriptions as shipped capability or use obsolete package paths for new work.

## 4. Recommended system architecture

```text
Employee browser -- HTTPS --> Azure App Service: frontend + managed API
       |                                      |
       +---- organization Entra sign-in --------------+
                                              |
                               Shared authorization and domain services
                                              |
                           +------------------+-----------------+
                           |                                    |
                    PostgreSQL                           Private Blob Storage
             documents, raw YAML revisions,              attachments and
             folders, grants, ownership,                 published artifacts
             proposals, sessions, audit

Private GitHub release --> validation/build --> Azure Container Registry
                                                    |
                                    test environment and candidate slot
                                                    |
                                          checks --> production swap

Cross-cutting: managed identities, Key Vault, telemetry, protected backups.
```

### Hosting choice

Recommend a small Azure App Service Linux container deployment, a managed PostgreSQL database, and private Blob Storage in one approved region. Size using the confirmed 5–10 concurrent users and measured document sizes; 400 accounts alone does not justify a large deployment.

| Option                                          | Benefits                                                        | Trade-offs                                                                  |
| ----------------------------------------------- | --------------------------------------------------------------- | --------------------------------------------------------------------------- |
| App Service with deployment slots — recommended | Familiar application hosting; controlled promotion and rollback | Baseline compute cost; candidate and production capacity must be considered |
| Azure Container Apps                            | Revision routing and flexible independent workers               | More deployment/scaling concepts than this workload currently requires      |

Do not add Kubernetes, a dedicated cache cluster, or multi-region operation without a measured need. A single production application instance is a proposed starting point given the accepted downtime tolerance; test availability and restart behavior before accepting it. Recovery remains mandatory.

The production candidate slot is part of the production security boundary. A separate test environment uses separate data and secrets. Database/storage endpoints are private; public employee ingress remains authenticated. Deployment slots and private endpoints require explicit configuration rather than assumed inheritance.

### Module boundaries

Use a modular monolith, keeping interfaces explicit:

- Frontend: editor, browsing, history, proposals, permission explanations.
- Identity/policy: sessions, company membership, resource authorization.
- Documents: folders, YAML revisions, lineage, references, and private copies.
- Publication: immutable proposal snapshots, reviews, published versions.
- Integrations: Entra directory resolution, Azure storage, authenticated MCP.
- Shared contracts/spec: OpenAPI, JSON Schema, parsing, validation, compilation.

Local mode uses a filesystem adapter; managed mode uses the database adapter. Managed failures must never enable local-mode access. Session storage must work across candidate/production changes without depending on one process's memory.

## 5. Identity and permission model

Entra owns employee identities, app eligibility, and group membership. Atlas stores folder grants referencing Entra object IDs and diagram ownership referencing stable user IDs. Email addresses are display/contact attributes, not identity keys.

Use single-tenant OpenID Connect, a server-side authorization-code flow, secure HTTP-only session cookies, CSRF protection, and corporate Conditional Access policies. Validate issuer, audience, tenant, expiry, and login state through a maintained identity library.

Proposed folder roles:

| Role         | Rights                                                                           |
| ------------ | -------------------------------------------------------------------------------- |
| Reader       | Read published content/history, download, make personal copies, submit proposals |
| Contributor  | Reader rights plus creation of shared documents/drafts                           |
| Folder owner | Manage folder permissions and ownership; approve publication                     |

A diagram owner may approve that diagram only while retaining access through its folder. Ownership does not bypass folder restrictions or grant the right to change folder permissions.

Subfolders inherit by default. A restricted subfolder creates an explicit access boundary: inherited parent grants no longer automatically confer content access. The final policy specification must define who administers that boundary and prevent accidental ownerless folders. Exceptional platform-admin recovery access is explicit and audited, not routine visibility into personal work.

Every operation uses the same policy service: API reads/writes, tree/search results, history, comparisons, thumbnails, downloads, events, jobs, and MCP. UI capabilities explain decisions but never authorize them.

Entra token group claims can be incomplete or stale. Resolve relevant groups through an approved directory integration with bounded caching, handling group overage and nested-membership policy explicitly. A proposed five-minute revocation target requires validation against corporate identity propagation; it is not yet an accepted guarantee.

Folder moves require rights at source and destination and an exposure preview. Broadening access must not silently reveal restricted historical content. Folder hierarchy changes and authorization changes must invalidate relevant policy caches.

## 6. Personal copies and publication

```text
Published version 7
  -> personal copy based on version 7
  -> private edits and saved revisions
  -> submit immutable revision for review
  -> approve / request changes / reject / withdraw
  -> approval creates published version 8
```

- Personal copies are visible to their author, not automatically to source-folder owners.
- A proposal exposes the submitted snapshot and necessary comparison context to authorized reviewers; it does not expose the author's entire private history.
- Owners may approve their own proposals. Record the author and approver even when they are the same person.
- Approval revalidates current permissions, content validity, reference visibility, and the expected published base.
- Publication, decision metadata, and its audit record commit atomically.
- A stale proposal cannot overwrite a newer publication. Reconcile against the common base and submit the resulting revision for renewed approval.
- Publishing a private proposal must not expose private-only referenced components. Validate the complete reference closure for the intended audience.
- Copies retain immutable source lineage. Revocation also applies to managed duplicates and referenced restricted material; it must cover cached content and event streams, not just the editor screen.
- Offboarding suspends access and places orphaned ownership into a folder-owner reassignment workflow.

Downloads are intentionally ungoverned. Show that boundary at export and include source/revision/export metadata where practical. Content already delivered to a browser or downloaded cannot be recalled. Reimported or edited downloads cannot reliably be identified as governed derivatives; do not promise otherwise.

## 7. Versioning and comparison

### Storage recommendation

Use Git for application code and releases. Store managed document revisions as immutable PostgreSQL rows containing exact YAML text, preserving comments and formatting. Derived normalized structures are not the only source representation.

| Approach                                     | Strengths                                                                         | Costs                                                                                                                      |
| -------------------------------------------- | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Git-backed managed content                   | Native text history, portable files, familiar branching                           | Permissions remain custom; concurrent writes need coordination; content and approval state are harder to transact together |
| PostgreSQL immutable revisions — recommended | Atomic publication and access metadata; straightforward filtering and concurrency | Implement history/diff UI and monitor revision storage growth                                                              |

Keep a storage interface and YAML export for portability; no production Git mirror is required for the first release.

### Separate version identities

- Application release: semantic release version, source commit, immutable image digest.
- Saved document revision: stable document ID plus immutable revision ID and parent/base relationships.
- Published diagram version: approved snapshot referencing a revision and pinned dependencies.
- YAML dialect/schema version: explicit compatibility information independent of the above.

Every accepted content-changing save creates a revision. Group autosaves visually without deleting them. Retain every saved revision while the document exists, as agreed. Paths can change without changing document identity or breaking history.

Revision records include actor, timestamp, summary, content hash, parent revision, source lineage, and schema version. Published snapshots include pinned component/asset revisions and renderer information.

Provide a paginated timeline, exact YAML diff, structured node/edge/property comparison, and preview of both versions. Restore appends a new revision; restoring published content goes through publication approval. Invalid YAML may be retained as a private draft with diagnostics but cannot be published.

Historical architecture must not silently change because a referenced component changed. Exact historical visual appearance additionally requires retaining a compatible renderer or the published rendering artifact.

## 8. API contracts and concurrency

Define versioned OpenAPI/JSON Schema before managed implementation. Core resources: folders, documents, revisions, personal copies, proposals, publications, session, and audit.

- Use stable resource IDs rather than caller-supplied filesystem paths as managed identities.
- Reads and listings are permission-filtered and paginated.
- Writes include an expected revision; stale writes return a conflict without replacing another user's work.
- Proposal submission pins its submitted revision and published base.
- Approval uses idempotency protection and a database transaction that rechecks base revision and authority.
- Standardize unauthorized, forbidden, not-found, conflict, validation, and unavailable responses without leaking inaccessible resource metadata.
- Version managed session capabilities and retain compatibility adapters for the existing local client contract.
- Keep schema migrations backward-compatible across the current and previous supported application release.

## 9. Automatic private-repository releases

Employees use Entra only. The release workflow accesses the private repository; the running application does not need a user's GitHub account or a repository token.

1. A stable GitHub release triggers the deployment workflow. Exclude drafts/prereleases and validate the release channel/version.
2. Resolve the release tag to an exact commit and run the existing application gate plus managed-backend, policy, migration, and security checks.
3. Build one container image. Record its digest, source commit, release version, and dependency/provenance metadata. Exclude real workspace/customer content and secrets from build context and served assets.
4. Authenticate to Azure using short-lived OIDC federation restricted to the approved repository/deployment environment. Restrict release/tag/workflow changes and use least-privilege deployment identities.
5. Push to private Azure Container Registry; the application pulls through managed identity.
6. Validate the same image in the isolated test environment, including identity and migration compatibility.
7. Under a deployment lock, perform additive production migrations once and deploy to the production candidate slot.
8. Run readiness, authentication-boundary, and narrowly scoped synthetic checks. Explicitly swap the candidate into production.
9. Observe errors, latency, and critical user flows. Roll back the application image if checks fail and compatibility permits it.
10. Record deployment outcome and show release/version information in Atlas. Notify active clients of an update after outstanding saves settle.

Use eligible App Service tiers with deployment slots. Linux/container deployments need an explicit workflow-controlled swap; do not rely on App Service's built-in auto-swap feature.

Serialize production deployments, retain the previous image, prevent delayed older jobs from promoting over newer versions, and make retries idempotent. A scheduled release reconciliation job detects missed triggers and uses the same checks; it must respect explicitly failed/quarantined releases and operator rollback holds rather than continually redeploying a broken release.

If release creation itself is automated with GitHub's default workflow token, invoke deployment explicitly through the workflow design instead of assuming the resulting release event starts another workflow.

Candidate-slot identities, callback URLs, database connections, session keys, networking, and slot-specific settings must be tested through a real swap. Background jobs need leader/lease control so two live slots cannot perform the same work twice.

### Migration and rollback boundary

Application rollback must not overwrite new user data with an old database backup. Use expand/contract migrations, compatibility tests, and a retained previous image. Destructive schema removal is a separate controlled migration after its compatibility window. If rollback is unsafe, stop promotion or enter a declared recovery procedure; never report automatic rollback as universally available.

## 10. Backup, retention, and recovery

Accepted targets: **RPO <= 1 hour** of lost saved work and **RTO <= 4 hours** to restore service for the baseline recovery scenario. These are acceptance targets, not verified results.

| Layer            | Proposed protection                                                                                                               |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Database         | Managed point-in-time recovery, proposed 35-day window; monitor recoverability and exercise restore                               |
| Required assets  | Immutable/content-addressed object keys, versioning/soft delete, and protected backup capable of meeting the same recovery target |
| Audit            | Transactional event append plus protected export; alert on export backlog                                                         |
| Longer retention | Consistent database exports with asset manifests in a separately protected backup location; schedule/retention pending policy     |
| Infrastructure   | Versioned infrastructure definitions, configuration inventory, identity/network recovery runbook                                  |
| Application      | Retained release images and deployment metadata                                                                                   |

Keep YAML and authoritative metadata in the database to avoid a split transaction for each saved revision. Asset uploads complete before a transaction references their immutable keys. Do not purge objects that a retained revision or recoverable database snapshot may reference.

A daily export alone cannot meet the one-hour data-loss target. The managed recovery path and required assets must both satisfy it. Recoverable copies must be protected from ordinary application credentials; encryption and key recovery are part of the procedure.

Restore into an isolated environment, validate hashes/assets/history/permissions, reconcile current Entra membership and post-backup revocations, then reopen access. Restoring an old permission table must not blindly reinstate removed access.

Proposed operational cadence: automated backup health monitoring, monthly sample restores, and quarterly timed end-to-end recovery drills. Test database loss, accidental deletion, and a failed release separately. Regional outage recovery needs separate agreement.

Deleted-document retention remains undecided. Do not silently interpret the agreed lifetime-history policy as either immediate permanent deletion or indefinite retention. Do not enable automatic permanent purge until that policy is approved.

## 11. Security and operations

- Deny access when identity or required policy state cannot be resolved; no local-mode fallback.
- Bound session and membership caches to the agreed revocation behavior. Reauthorize sensitive writes at execution time.
- Preserve unsaved editor state visibly on save failure; never display an unacknowledged write as saved. Clear managed cached content on sign-out/revocation where technically possible.
- Reject untrusted filesystem paths, excessive YAML expansion, oversized documents/assets, unsafe SVG/HTML, and unauthorized references. Apply CSP, sanitization, request limits, and output escaping.
- Use managed identities and Key Vault; omit tokens, secrets, and diagram bodies from logs.
- Record structured request logs, correlation IDs, health/readiness, error/latency metrics, database saturation, revision growth, backup freshness, deployment failures, and audit-export backlog.
- Commit privileged state changes with their audit records; failure to persist the transaction fails the operation.
- Retry only safe/idempotent operations with bounded backoff; use transaction/idempotency identifiers for publication and deployment retries.
- Establish cost budgets and alerts. Cost estimates require the approved region/tier, corporate pricing, storage assumptions, and telemetry retention.

## 12. Implementation milestones and evidence

The [internal V1 delivery plan](../../../Roadmap/plans/2026-10-02-internal-v1-delivery-plan.md) is the detailed schedule and acceptance map. The formal DG-66 onboarding/adoption program is V2. Real identity/workflow acceptance and operational handover remain V1 responsibilities under DG-83; do not recreate a cohort, training, or adoption gate there.

| Milestone                             | Deliverable                                                                                                    | Exit evidence                                                                                                                  |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| 1. Design closure                     | Permission matrix, domain model, API schemas, threat model, infrastructure choices, remaining policy decisions | Business and IT constraints recorded; testable acceptance criteria agreed                                                      |
| 2. Managed foundation                 | Backend boundaries, storage adapter, Entra login, test environment, infrastructure definitions                 | Two employee test accounts sign in; no unauthenticated managed access; local mode still works                                  |
| 3. Permissions and revisions          | Folder policy, revision storage, private copies, lineage, concurrency                                          | Direct API isolation tests; restricted subfolder behavior; revocation; no silent overwrites                                    |
| 4. Review and publication             | History, comparison, restore, immutable proposals, self-approval, dependency pinning                           | Precisely reviewed snapshot publishes; stale proposal blocked; restore preserves history                                       |
| 5. Release delivery                   | Private repository workflow, immutable images, migrations, promotion and rollback                              | A stable test release auto-deploys; failed release does not remain live; user data survives rollback                           |
| 6. Recovery and production acceptance | Backups, runbooks, telemetry, security/load tests, approved employee test accounts                             | Timed restore meets RPO/RTO; 10 concurrent realistic sessions pass; operator accepts handover; no formal pilot/onboarding gate |

Use policy unit tests, transactional integration tests, multi-user browser tests, and real Azure deployment/recovery exercises. Test negative paths directly without relying on hidden UI controls. Hosted MCP, if included, needs equivalent token and resource-isolation evidence before enablement.

Initial performance target for validation: routine metadata reads/saves at p95 below one second under 10 concurrent representative sessions, excluding client-side layout/rendering. Confirm maximum document size and complexity before treating this as a commitment.

The existing `pnpm check` remains a local gate. Add managed contract/integration checks and focused browser tests; do not equate a production frontend build with a working hosted backend.

The earlier preliminary 12–18 engineer-week allowance must be re-estimated for the current 21-item internal V1 scope after identity/deployment feasibility; it is not a delivery commitment. Small concurrency reduces hosting needs but does not remove permissions, publication, migration, and recovery engineering. Corporate provisioning lead time is separate.

## 13. Primary references

External capabilities were checked during the planning discussion. Subscription-specific availability and policy still require live validation before provisioning.

- [Azure App Service deployment using GitHub Actions and OIDC](https://learn.microsoft.com/en-us/azure/app-service/deploy-github-actions)
- [App Service deployment slots, settings, and auto-swap limitations](https://learn.microsoft.com/en-us/azure/app-service/deploy-staging-slots)
- [Private container images and managed identity](https://learn.microsoft.com/en-us/azure/app-service/configure-custom-container)
- [GitHub release workflow events](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#release)
- [GitHub workflow-trigger behavior](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow)
- [Entra group claims and app roles](https://learn.microsoft.com/en-us/security/zero-trust/develop/configure-tokens-group-claims-app-roles)
- [PostgreSQL managed backup and restore](https://learn.microsoft.com/en-us/azure/postgresql/backup-restore/concepts-backup-restore)
- [Azure Container Apps revisions](https://learn.microsoft.com/en-us/azure/container-apps/revisions)

# Citations

* <https://learn.microsoft.com/en-us/azure/app-service/deploy-github-actions>
* <https://learn.microsoft.com/en-us/azure/app-service/deploy-staging-slots>
* <https://learn.microsoft.com/en-us/azure/app-service/configure-custom-container>
* <https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#release>
* <https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow>
* <https://learn.microsoft.com/en-us/security/zero-trust/develop/configure-tokens-group-claims-app-roles>
* <https://learn.microsoft.com/en-us/azure/postgresql/backup-restore/concepts-backup-restore>
* <https://learn.microsoft.com/en-us/azure/container-apps/revisions>
