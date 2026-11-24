# Managed operator runbooks

Runbooks for the audited administrator recovery and offboarding defined by DG-73 step 5. Each one uses only commands and routes that exist today. Where the code offers no operation, the runbook says so instead of improvising one. Background: [managed-policy.md](managed-policy.md#administration-owner-decisions-2026-10-04), [managed-identity.md](managed-identity.md#eligibility-re-check-window-and-directory-outage-g-revocation), [managed-deployment.md](managed-deployment.md) and the [platform contract](managed-platform-contract.md#administration).

## Common ground

- **Who may act.** An administrator is a member of the configured company administrator group (none is named until G-IDENTITY) or the holder of an active Atlas administrator grant. A suspended person is never an administrator. Administrators read no content without an ordinary folder grant. A non-administrator gets 404 `not-found` for every `/api/v1/admin/*` call, the same answer as for an unknown person (`server/managed/routes/admin.mjs:25-40`).
- **How to call the routes.** The routes need the administrator's own signed-in browser session: the `__Host-atlas_session` cookie, an exact `Origin` header and the session-bound `X-CSRF-Token` from `GET /api/auth/csrf` on every unsafe request (POST, PUT, DELETE). There is no API-key or service credential for them (`docs/managed-identity.md:131`: the `/api` routes never accept a key). `Idempotency-Key` is refused. `If-Match` is required where a step says so; read the ETag from the matching GET first (a missing one is 428, a stale one 412).
- **Where the audit record is.** Every step below appends a row to the `audit` table (`actor_id`, `action`, `resource_id`, `request_id`, `details`; `server/managed/migrations/001-foundation.sql:28`) in the same transaction as the change. Atlas has no audit-reading route or CLI today. Read the rows with SQL as a role that holds `SELECT` on `audit`: `atlas_runtime` does (`infra/azure/sql/20-runtime-grants.sql:102`), `atlas_backup` does not (`infra/azure/sql/30-backup-role.sql:13`), and no dedicated read-only audit role exists today. Connect as the PostgreSQL administrator or through a reviewed ad hoc session; that access is itself not audited by Atlas. Query example for any step: `SELECT created_at, actor_id, action, resource_id, details FROM audit WHERE action = '<action>' ORDER BY created_at DESC LIMIT 20;`
- **Not verified live (applies to every runbook).** Nothing here has run against a real Entra tenant or on Azure. The development identity provider (`pnpm dev:managed`) and the PostgreSQL integration suites exercise the code paths. Real directory behavior (group membership removal, account deletion, guest conversion) is the DG-123 pilot acceptance item (`planning/Roadmap/DG-123-pilot-acceptance/item.md`).

## 1. Offboarding an employee

**What happens without any operator action.** On every authenticated request the identity layer re-checks eligibility against Microsoft Graph at least every 15 minutes. A definitive answer of lost eligibility revokes every active session of the person and records `subjects.eligibility_revoked_at` in one transaction before the 401 returns; API keys older than that mark are refused as well. Definitive means: a Guest, an account with `accountEnabled:false`, a Graph 404 with error code `Request_ResourceNotFound` (deleted account), or no configured eligibility group. Anything else (Graph outage, other 404) is not a loss; see runbook 3 for the window (`docs/managed-identity.md:67-80`).

**What stays locked.** Content the person owned alone stays where it is, readable only by whoever holds an ordinary grant. Their Personal area stays locked unless it contains a folder shared with a co-owner. Administrators gain no access to it (`docs/managed-policy.md`, Personal and Shared areas, Leavers rules):

- A co-owner of a shared Personal folder may keep managing it while the leaver stays listed as owner, but only when fresh, complete directory evidence proves the leaver ineligible. An outage is never treated as ineligibility.
- Unshared Personal content has nobody who can manage it and the `recovery.reassign` policy action refuses folders inside a Personal tree, so it stays locked.
- The leaver cannot be removed from their root or from a restricted folder in their area, and only the area's owner moves content into or out of it.

**Preconditions.** You are an administrator. You know the leaver's Atlas person ID (`subjectId`); find it with `GET /api/v1/admin/users?status=all`.

**Steps.**

1. If the directory has not yet disabled the account and access must end now, suspend the person in Atlas: `GET /api/v1/admin/users/{subjectId}` (note the `ETag`), then `POST /api/v1/admin/users/{subjectId}/suspension` with `If-Match: <etag>` and body `{"reason":"<one line, at most 500 characters>"}`. This revokes all of the person's sessions and personal API keys and refuses new sign-ins, even while the directory still allows them. You cannot suspend yourself.
2. If you only need to end current sessions and keys without blocking sign-in: `POST /api/v1/admin/users/{subjectId}/sign-out` (no body, no `If-Match`).
3. List team folders the leaver left without an owner: `GET /api/v1/admin/orphaned-folders`. A folder is listed when every explicit owner on its inherited path is last known ineligible (stored evidence) or suspended by a different administrator, and no group owns it. Hand each one over with runbook 2. A suspension counts only for administrators other than the one who made it (separation of duties), so handing over a suspended person's folders takes two administrators.
4. Ask the owners of any shared Personal folder to let the co-owner take over; there is no administrator route for Personal areas.
5. If the person was an Atlas administrator, the suspension makes the grant inactive. Remove it for good with `PUT /api/v1/admin/users/{subjectId}/administrator` and body `{"granted":false}` with `If-Match`. Group-based administrators cannot be removed in Atlas; remove them from the Entra group. With no group configured, the last Atlas administrator cannot be removed.
6. Lift the suspension later (for example for a returning employee) with `DELETE /api/v1/admin/users/{subjectId}/suspension` and `If-Match`.

**Expected audit records.** `admin.user.suspend` (reason), `admin.user.sign-out`, `admin.role.revoke`, `admin.user.unsuspend` (`ADMIN_AUDIT_ACTIONS`, `server/managed/admin-services.mjs:41-47`). Directory-driven revocation is a state change on the person (`eligibility_revoked_at`, revoked sessions), not an administrator action.

**Verify.** `GET /api/v1/admin/users/{subjectId}` shows status `suspended` and eligibility. The leaver's next request returns 401 and their sign-in is refused. The folder no longer appears in `GET /api/v1/admin/orphaned-folders` after handover.

**Not verified live.** That Entra reports a real leaver as Guest, disabled or 404 within the window, and the behavior of Graph for accounts deleted in Entra.

## 2. Orphaned or ownerless folder recovery

**Who may act.** An administrator only, never for the same person's suspension they performed themselves, never for a folder inside a Personal area (answered as not found). Recovery requires a truly orphaned path: no owning group, every explicit owner ineligible (live directory check) or suspended by a different administrator. The new owner must be eligible, must not be the acting administrator, and the folder's access mode stays unchanged. The administrator gains no content access (`docs/managed-policy.md`, Administrator root bootstrap and orphan-owner recovery).

**Preconditions.** Administrator session. The new owner has signed in to Atlas once (so a person ID exists; find it with `GET /api/v1/admin/users`). A ticket reference exists.

**Steps.**

1. `GET /api/v1/admin/orphaned-folders`. Each item carries the folder ID, name, former owners' display names and the folder `etag`.
2. `POST /api/v1/recovery/{folderId}/owner` with header `If-Match: <item etag>` and body `{"reason":"<text>","ticketReference":"<reference>","newOwnerId":"<new owner person ID>"}` (`RecoveryRequest`: all three fields required, each at most 4,096 characters, no other fields).
3. The reply is a `Recovery` record (`id`, `resourceId`, `actorId`, `newOwnerId`, `reason`, `ticketReference`, `createdAt`).

**Expected audit record.** Action `admin.folder.owner.recover` on the folder (`ADMINISTRATOR_AUDIT_ACTIONS.ownerRecovery`, `server/managed/folder-services.mjs:136-139`, used at `:894-897`), with `reason` and `ticketReference` in `details` (`:1071-1084`), committed atomically with an owner swap and a policy-epoch advance. The policy action it is authorized under is named `recovery.reassign`. Listing is audited as `admin.orphan.list`.

**Verify.** The folder drops out of the orphaned list. The new owner sees the folder in Shared and can manage its grants. The audit row exists.

**Known failure modes.** A former owner deleted from the directory counts as ineligible only on a Graph 404 with `Request_ResourceNotFound`; any other failure fails closed (recovery refused). A deleted owner group blocks recovery; restore the group in Entra. An administrator can still name an accomplice as new owner; the control is the audit and the second-administrator rule, not prevention.

**Not verified live.** Real Entra deletion behavior and the real administrator group.

## 3. Revoking a group's access and emergency revocation

There are two different actions, with different speeds.

**A. Remove a group from a folder (Atlas side).** Immediate.

1. `GET /api/v1/folders/{folderId}` for the `ETag` and `GET /api/v1/folders/{folderId}/grants` for the current grants. You must be a current folder owner (administrator status is not enough).
2. `PUT /api/v1/folders/{folderId}/grants` with `If-Match: <folder etag>` and the complete desired set: `{"accessMode":"inherited"|"restricted","grants":[...without the group...],"owners":[...]}`. At least one eligible owner must remain. The change runs in an exclusive policy transaction that advances the policy epoch on commit, so every later request sees it.
3. Audit: action `folder.manage` on the folder, written in the same transaction (`server/managed/folder-services.mjs:618-619`).
4. Verify: `GET /api/v1/folders/{folderId}/grants` no longer lists the group, and a member of that group gets 404 for the folder. Open cursors are bound to the old policy version and restart.

**B. A person or group loses directory eligibility (Entra side).** Atlas follows within the G-REVOCATION window, which is code constants, not an environment variable:

- `recheckWindowMs`, default and maximum 900000 (15 minutes), and `outageGraceMs`, default and maximum 3600000 (one hour), optional inputs of `validateIdentityConfig`. No environment variable sets them; the runtime uses the decided values (`docs/managed-identity.md:72`).
- Reachable directory: the next request after the 15-minute evidence age re-checks; a positive loss revokes all sessions at once. Personal API keys use a shorter evidence age (4 minutes fresh).
- Directory unreachable: full access until the last successful check is 15 minutes old, then read-only (no saves, approvals, publication, grant changes or downloads) for up to one more hour, then refusal (503 `service-unavailable`) until a check succeeds.
- There is no positive cache of eligibility. Public list cursors expire after 15 minutes by default and are bound to the policy version.

**Emergency revocation of one person** (do not wait for the window): runbook 1, step 1 (suspend) or step 2 (sign-out). Both take effect on the person's next request. Removing a whole group in an emergency is done in Entra; Atlas has no "revoke group" administrator route, and no operation ends every session at once: sessions are database rows, and editing them by hand is not a supported procedure.

**Owner gate.** The 15-minute window and one-hour grace were decided by the Business Owner on 2026-10-03 (G-REVOCATION), but the security and identity co-sign-off is not recorded and the measured, agreed window is accepted only in the pilot acceptance item DG-123 ("offboarding within the measured revocation window"). Do not quote these numbers to employees as a guarantee until that item is closed.

**Not verified live.** Revocation timing against real Entra, and the live outage grace.

## 4. Restricted-subfolder administration

**Rule.** Inheritance stops at a restricted subfolder. Only a current effective owner of that boundary may manage it; an owner of an ancestor is no bypass, and administrators are no bypass either: administrator evidence is accepted only for root folder creation and orphan-owner recovery (`docs/managed-policy.md:64`, `docs/managed-platform-contract.md` G-RESTRICTED-ADMIN).

**Operations.**

1. Create a restricted child: `POST /api/v1/folders` with `{"parentId":"<parent>","name":"...","accessMode":"restricted","owners":[...],"grants":[...]}`. The caller must be a current manager of the parent.
2. Restrict or reopen an existing folder, or change its owners and grants: `PUT /api/v1/folders/{folderId}/grants` with `If-Match` and `accessMode` set to `restricted` or `inherited`. The caller must own the folder itself.
3. Rename: `PATCH /api/v1/folders/{folderId}` with `{"name":"..."}`. Delete an empty folder: `DELETE /api/v1/folders/{folderId}` with `If-Match`. Both need folder ownership.
4. Orphaned restricted subfolder: runbook 2. The administrator reassigns the owner only; read access still needs an ordinary grant granted by the new owner.
5. A top-level (root) folder for a new team: `POST /api/v1/folders` with `"parentId":null` and explicit `owners`; this is the one place administrator evidence creates anything.

**Expected audit records.** `folder.create`, `folder.manage`, `folder.rename`, `folder.delete` (`server/managed/folder-services.mjs:170-172`, `:618-619`); `admin.folder.root.create` for a root folder (`:136`); `admin.folder.owner.recover` for step 4.

**Verify.** A parent-folder reader cannot find the child through its ID, search, history, thumbnails, counts or events (DG-73 acceptance; table-driven policy tests and PostgreSQL cases cover it). Open `GET /api/v1/folders/{folderId}/grants` as the owner to see the boundary.

**Not verified live.** Anything with real Entra groups. Creating a restricted subfolder inside a leaver's Personal area is refused by design.

## 5. Audited administrator recovery of a document

**What exists.** Soft-deleted documents can be restored by someone who has an ordinary right, not by administrator status. `document.restore` is authorized only for a genuine selected tombstone under current folder access plus current shared-owner or effective folder-owner authority, or for the immutable private author. Administrator evidence plays no part; there is no `includeDeleted` bypass and no historic-ACL replay (`docs/managed-policy.md`, Current-authority tombstone actions; `server/managed/deletion-services.mjs:243-290`).

**What administrators can and cannot see.** An administrator sees people, statuses, orphaned-folder metadata (folder ID, name, former owner names, ETag) and audit rows through the database. An administrator cannot read documents, history, deleted content, publications or exports without an ordinary folder grant. A deleted document's content is not readable by administrators as such.

**Steps (as the authorized folder owner, or an administrator who has been given the owner role on that folder through runbook 2 or a normal grant).**

1. `GET /api/v1/deleted-documents` lists restorable tombstones the caller may see; `GET /api/v1/deleted-documents/{documentId}` reads one.
2. `POST /api/v1/documents/{documentId}/restore-deleted` with `If-Match: <document etag>` and body `{}` (`RestoreDeletedRequest`, no fields).
3. Moves and restores recheck policy and refuse to silently expose restricted history.

**Expected audit record.** `document.restore` (and `document.delete` for the deletion) on the document, written with the restore in one transaction (`deletion-services.mjs:247`).

**Verify.** The document is back in its folder list; the audit row exists.

**Gap.** There is no supported "break glass" path that lets an administrator read or restore content they have no grant for. If that is needed, the owner must decide a procedure (DG-71 retention and recovery decisions); do not edit rows by hand. The deleted-document retention period is also an open owner decision.

**Not verified live.** Restore on a real deployment.

## 6. Rotating secrets that affect sessions

- **Session secrets: nothing to rotate.** Sessions are random 256-bit opaque tokens; PostgreSQL stores only their SHA-256 hashes (`docs/managed-identity.md:86`). Atlas has no session-signing secret. To end sessions use runbook 1 (per person) or the Entra side. A fleet-wide session revocation command does not exist.
- **Cursor keys (`ATLAS_CURSOR_KEYS`): supported.** The value is `keyId:base64url(32 bytes)` entries, comma-separated, current key first, at most four (`server/managed/cursors.mjs:44`, `:235-250`; `docs/managed-deployment.md:116`).
  1. Generate 32 random bytes as base64url, for example `openssl rand -base64 32 | tr '+/' '-_' | tr -d '='`, choose a new unused key ID of 1 to 16 characters from `A-Z a-z 0-9 _ -`.
  2. Prepend `newId:newKey,` to the existing value and store it as a new version of the Key Vault secret `atlas-cursor-keys` (`az keyvault secret set`).
  3. Roll a new app revision or wait for the Key Vault refresh.
  4. After old cursors have expired (default 15 minutes, at most 24 hours), drop the old entry in a later version. Dropping a key earlier only makes clients restart their lists.
  - Expected audit record: none; a secret change is a Key Vault event. Verify: `GET /health/ready` stays ready, a list route answers with a new `nextCursor`, and an old cursor still decodes until its entry is removed. A missing or invalid keyring keeps readiness at 503.
- **API key pepper (`ATLAS_API_KEY_PEPPER`):** replacing it invalidates every personal API key (`docs/managed-deployment.md:101,154`). It is a deliberate fleet-wide revocation of keys, not of sessions.
- **Entra client secret:** rotate before expiry with a new revision or Key Vault refresh (`docs/managed-deployment.md:401`).

**Not verified live.** Rotation on Azure (Key Vault refresh timing, revision behavior).

## 7. Story rendering answers `render-unavailable`

A story's PDF, its slide thumbnails and the `story` verb `render` MCP tool are drawn by the private render service (`render-service/`, [managed-policy.md](managed-policy.md#render-grant-dg-226)). When one of them answers 503 `render-unavailable`, the cause is one failed precondition, named by a reason code (DG-419, `server/managed/render-reasons.mjs`). No reason value carries the service URL, the token or any message.

**Find the reason.**

1. `story` verb `render` answers it in its refusal: `{error, code: "render-unavailable", requestId, reason, hint}`. The PDF and thumbnail routes answer only the code.
2. Every 503 writes one `request-failed` line with the request ID; its `cause` chain carries `reason` (and, for `unreachable`, the Node system code such as `ECONNREFUSED` or `ENOTFOUND`). In Log Analytics: `ContainerAppConsoleLogs_CL | where Log_s contains '"requestId":"<request id>"' | project TimeGenerated, Log_s`. Before DG-419 the line has no `reason`; its `cause[].frame` still tells: `server/managed/composition.mjs` or `server/managed/story-exports.mjs` means no render path was composed (`not-configured`, `config-invalid` or `keys-required`), `server/managed/render-service-client.mjs` means the service was called and failed.
3. At start the web server logs `managed-services-composed`. It has a `render` field only when the render settings are present: `configured`, `invalid` (`config-invalid`) or `keys-required`. No `render` field means no render service is configured (`not-configured`).

**Check by reason.**

| Reason                | What failed                                                                                                                                                                                                                                                                                                                                                      | Check and fix                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `not-configured`      | `ATLAS_RENDER_SERVICE_URL` and `ATLAS_RENDER_SERVICE_TOKEN` are not set on the web app.                                                                                                                                                                                                                                                                          | `az containerapp show -n <app> -g <rg> --query "properties.template.containers[0].env[].name"` lists neither. **Gap:** the Azure definitions in this repository (`infra/azure/`, the registry task `infra/azure/release-task.yaml`) neither build the render image (`pnpm image:render`) nor deploy a render service or set these two settings, so a deployment made from them answers this reason for every render. Provisioning the service is not defined yet. |
| `config-invalid`      | The settings are present but the URL is not an `http(s)` origin without a path, is plain `http` on a host that is not private to the network (DG-226 F6: `https` is required except for a single-label name such as compose's `render`, `localhost`, `*.internal`, or a loopback or private IP address), or the token is not 32 to 512 visible ASCII characters. | The URL is exactly `scheme://host[:port]`, and `https` unless the host is private to the network. The token has no space and no trailing newline (a secret read from a file often has one: the render service starts with it, the web server refuses it). Both sides hold the same value. Roll a new revision after the change.                                                                                                                                   |
| `keys-required`       | The settings are valid but `ATLAS_CURSOR_KEYS`, the identity settings or the database are missing: render grants are sealed with the cursor keys.                                                                                                                                                                                                                | `GET /health/ready` is 503 too in that case; fix that first ([runbook 6](#6-rotating-secrets-that-affect-sessions) for the cursor keys).                                                                                                                                                                                                                                                                                                                          |
| `unreachable`         | The web server got no answer: unknown host, refused or reset connection, TLS failure.                                                                                                                                                                                                                                                                            | From the web app's network, `GET <ATLAS_RENDER_SERVICE_URL>/healthz` (no credential) answers `{ok, ready, rendererVersion}`. Check that the service runs, its internal ingress and port (8090 by default), and DNS.                                                                                                                                                                                                                                               |
| `browser-unavailable` | The service answered 503: its Chromium is not up.                                                                                                                                                                                                                                                                                                                | The service's own `/healthz` is 503; its log shows `browser-launch-failed` (it retries with back-off up to 30 s). The image must have been built from `render-service/Dockerfile`, which installs the browser; give the container enough memory. Retrying later may cure it.                                                                                                                                                                                      |
| `token-rejected`      | The service answered 401.                                                                                                                                                                                                                                                                                                                                        | `ATLAS_RENDER_SERVICE_TOKEN` differs between the web app and the service. Set the same secret on both and roll both.                                                                                                                                                                                                                                                                                                                                              |
| `wrong-endpoint`      | The service answered 404, 405 or a redirect: the URL leads to something else.                                                                                                                                                                                                                                                                                    | The URL is the service's origin, not a path and not another app. An ingress that redirects `http` to `https` (Container Apps does when insecure traffic is not allowed) answers a redirect, which is never followed: name the `https` address, or allow `http` on the internal ingress.                                                                                                                                                                           |
| `cancelled`           | The caller went away while the job ran.                                                                                                                                                                                                                                                                                                                          | Nothing to fix.                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

A render service whose `ATLAS_RENDER_ALLOWED_ORIGINS` names a plain `http` origin on a host that is not private to the network does not start (it exits 2 with "Allowed origin must be https unless its host is private to the network"). A service that answers but refuses the job's origin (its `ATLAS_RENDER_ALLOWED_ORIGINS` lacks the web server's public origin, `ATLAS_PUBLIC_ORIGIN`) is 400 `origin-not-allowed` there, which the web server answers as 500 `render-failed`, not `render-unavailable`.

**Verify.** `story` verb `render` on a saved story answers its measured diagnostics; the next `request-failed` line for a render no longer appears.

**Not verified live.** No render service has been run on Azure from this repository; the Log Analytics query is written against the log fields in `server/managed/http.mjs` and `server/managed/error-chain.mjs`.

## What these runbooks do not cover

- Fleet-wide session revocation, a group-level "revoke" route, reading audit rows through Atlas, and break-glass access to content: not implemented.
- The agreed revocation window, deleted-document retention and the real administrator group: owner decisions and live Entra checks in DG-123 (pilot acceptance) and G-IDENTITY.
