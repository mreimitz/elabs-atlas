# Managed operator runbooks

Runbooks for the audited administrator recovery and offboarding defined by DG-73 step 5. Each one uses only commands and routes that exist today. Where the code offers no operation, the runbook says so instead of improvising one. Background: [managed-policy.md](managed-policy.md#administration-owner-decisions-2026-10-04), [managed-identity.md](managed-identity.md#eligibility-re-check-window-and-directory-outage-g-revocation), [managed-deployment.md](managed-deployment.md) and the [platform contract](managed-platform-contract.md#administration).

## Common ground

- **Who may act.** An administrator is a member of the configured company administrator group (none is named until G-IDENTITY) or the holder of an active Atlas administrator grant. A suspended person is never an administrator. Administrators read no content without an ordinary folder grant. A non-administrator gets 404 `not-found` for every `/api/v1/admin/*` call, the same answer as for an unknown person (`server/managed/routes/admin.mjs:25-40`).
- **How to call the routes.** The routes need the administrator's own signed-in browser session: the `__Host-atlas_session` cookie, an exact `Origin` header and the session-bound `X-CSRF-Token` from `GET /api/auth/csrf` on every unsafe request (POST, PUT, DELETE). There is no API-key or service credential for them (`docs/managed-identity.md:131`: the `/api` routes never accept a key). `Idempotency-Key` is refused. `If-Match` is required where a step says so; read the ETag from the matching GET first (a missing one is 428, a stale one 412).
- **Where the audit record is.** Every step below appends a row to the `audit` table (`actor_id`, `action`, `resource_id`, `request_id`, `details`; `server/managed/migrations/001-foundation.sql:28`) in the same transaction as the change. Administrators read and download the rows in Atlas: Administration, Audit tab, or `GET /api/v1/admin/audit?from=<time>` (DG-499; the newest five minutes are held back, and every page read is itself audited as `admin.audit.read`); see [Read the audit record](#read-the-audit-record). Without an Atlas administrator, read the rows with SQL through the read-only role `atlas_audit_reader`, which holds `SELECT` on `audit` and nothing else (`infra/azure/sql/40-audit-reader.sql`); see [Read the audit record](#read-the-audit-record). `atlas_runtime` also holds it (`infra/azure/sql/20-runtime-grants.sql:102`) but is the app's credential, not a person's; `atlas_backup` does not (`infra/azure/sql/30-backup-role.sql:13`). That access is itself not audited by Atlas. Query example for any step: `SELECT created_at, actor_id, action, resource_id, details FROM audit WHERE action = '<action>' ORDER BY created_at DESC LIMIT 20;`
- **Not verified live (applies to every runbook).** Nothing here has run against a real Entra tenant or on Azure. The development identity provider (`pnpm dev:managed`) and the PostgreSQL integration suites exercise the code paths. Real directory behavior (group membership removal, account deletion, guest conversion) is the DG-456 pilot acceptance item (`planning/Roadmap/DG-456-pilot-acceptance/item.md`).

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

**Expected audit record.** Action `admin.folder.owner.recover` on the folder (`ADMINISTRATOR_AUDIT_ACTIONS.ownerRecovery`, `server/managed/folder-services.mjs:136-139`, used at `:894-897`), with `reason` and `ticketReference` in `details` (`:1071-1084`), committed atomically with an owner swap and a policy-epoch advance. The policy action it is authorized under is named `recovery.reassign`. The orphaned-folder listing is authorized under `admin.orphan.list` and writes no audit row.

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

**Owner gate.** The 15-minute window and one-hour grace were decided by the Business Owner on 2026-10-03 (G-REVOCATION), but the security and identity co-sign-off is not recorded and the measured, agreed window is accepted only in the pilot acceptance item DG-456 ("offboarding within the measured revocation window"). Do not quote these numbers to employees as a guarantee until that item is closed.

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

A story's PDF, its slide thumbnails and the `story` verb `render` MCP tool are drawn by the private render service (`services/render/`, [managed-policy.md](managed-policy.md#render-grant-dg-226)). When one of them answers 503 `render-unavailable`, the cause is one failed precondition, named by a reason code (DG-419, `server/managed/render-reasons.mjs`). No reason value carries the service URL, the token or any message.

**Find the reason.**

1. `story` verb `render` answers it in its refusal: `{error, code: "render-unavailable", requestId, reason, hint}`. The PDF and thumbnail routes answer only the code.
2. Every 503 writes one `request-failed` line with the request ID; its `cause` chain carries `reason` (and, for `unreachable`, the Node system code such as `ECONNREFUSED` or `ENOTFOUND`). In Log Analytics: `ContainerAppConsoleLogs_CL | where Log_s contains '"requestId":"<request id>"' | project TimeGenerated, Log_s`. Before DG-419 the line has no `reason`; its `cause[].frame` still tells: `server/managed/composition.mjs` or `server/managed/story-exports.mjs` means no render path was composed (`not-configured`, `config-invalid` or `keys-required`), `server/managed/render-service-client.mjs` means the service was called and failed.
3. At start the web server logs `managed-services-composed`. It has a `render` field only when the render settings are present: `configured`, `invalid` (`config-invalid`) or `keys-required`. No `render` field means no render service is configured (`not-configured`).

**Check by reason.**

| Reason                | What failed                                                                                                                                                                                                                                                                                                                                                      | Check and fix                                                                                                                                                                                                                                                                                                                                                                                                                          |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `not-configured`      | `ATLAS_RENDER_SERVICE_URL` and `ATLAS_RENDER_SERVICE_TOKEN` are not set on the web app.                                                                                                                                                                                                                                                                          | `az containerapp show -n <app> -g <rg> --query "properties.template.containers[0].env[].name"` lists neither. **Gap:** the Azure definitions in this repository (`infra/azure/`, the deployment scripts) neither build the render image (`pnpm image:render`) nor deploy a render service or set these two settings, so a deployment made from them answers this reason for every render. Provisioning the service is not defined yet. |
| `config-invalid`      | The settings are present but the URL is not an `http(s)` origin without a path, is plain `http` on a host that is not private to the network (DG-226 F6: `https` is required except for a single-label name such as compose's `render`, `localhost`, `*.internal`, or a loopback or private IP address), or the token is not 32 to 512 visible ASCII characters. | The URL is exactly `scheme://host[:port]`, and `https` unless the host is private to the network. The token has no space and no trailing newline (a secret read from a file often has one: the render service starts with it, the web server refuses it). Both sides hold the same value. Roll a new revision after the change.                                                                                                        |
| `keys-required`       | The settings are valid but `ATLAS_CURSOR_KEYS`, the identity settings or the database are missing: render grants are sealed with the cursor keys.                                                                                                                                                                                                                | `GET /health/ready` is 503 too in that case; fix that first ([runbook 6](#6-rotating-secrets-that-affect-sessions) for the cursor keys).                                                                                                                                                                                                                                                                                               |
| `unreachable`         | The web server got no answer: unknown host, refused or reset connection, TLS failure.                                                                                                                                                                                                                                                                            | From the web app's network, `GET <ATLAS_RENDER_SERVICE_URL>/healthz` (no credential) answers `{ok, ready, rendererVersion}`. Check that the service runs, its internal ingress and port (8090 by default), and DNS.                                                                                                                                                                                                                    |
| `browser-unavailable` | The service answered 503: its Chromium is not up.                                                                                                                                                                                                                                                                                                                | The service's own `/healthz` is 503; its log shows `browser-launch-failed` (it retries with back-off up to 30 s). The image must have been built from `services/render/Dockerfile`, which installs the browser; give the container enough memory. Retrying later may cure it.                                                                                                                                                          |
| `token-rejected`      | The service answered 401.                                                                                                                                                                                                                                                                                                                                        | `ATLAS_RENDER_SERVICE_TOKEN` differs between the web app and the service. Set the same secret on both and roll both.                                                                                                                                                                                                                                                                                                                   |
| `wrong-endpoint`      | The service answered 404, 405 or a redirect: the URL leads to something else.                                                                                                                                                                                                                                                                                    | The URL is the service's origin, not a path and not another app. An ingress that redirects `http` to `https` (Container Apps does when insecure traffic is not allowed) answers a redirect, which is never followed: name the `https` address, or allow `http` on the internal ingress.                                                                                                                                                |
| `cancelled`           | The caller went away while the job ran.                                                                                                                                                                                                                                                                                                                          | Nothing to fix.                                                                                                                                                                                                                                                                                                                                                                                                                        |

A render service whose `ATLAS_RENDER_ALLOWED_ORIGINS` names a plain `http` origin on a host that is not private to the network does not start (it exits 2 with "Allowed origin must be https unless its host is private to the network"). A service that answers but refuses the job's origin (its `ATLAS_RENDER_ALLOWED_ORIGINS` lacks the web server's public origin, `ATLAS_PUBLIC_ORIGIN`) is 400 `origin-not-allowed` there, which the web server answers as 500 `render-failed`, not `render-unavailable`.

**Verify.** `story` verb `render` on a saved story answers its measured diagnostics; the next `request-failed` line for a render no longer appears.

**Not verified live.** No render service has been run on Azure from this repository; the Log Analytics query is written against the log fields in `server/managed/http.mjs` and `server/managed/error-chain.mjs`.

## 8. Restoring after data loss

DG-80. Five recovery paths exist; pick by what was lost. The restore inventory below says what each one brings back and what it does not. Owner decision 2026-11-24: restoring into a running server never overwrites anything, and rebuilding an empty server from the git backup alone is out of scope.

| Situation                                                                       | Path                                                                                                                                   |
| ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| One document or folder was deleted and is still in the Trash                    | The person with the right restores it from the Trash ([runbook 5](#5-audited-administrator-recovery-of-a-document)). No operator step. |
| A document was changed badly, but its history is intact                         | Its owner restores an earlier revision from the document's own history. No operator step.                                              |
| Documents are gone from the database or damaged, and the server otherwise works | **8a**: the restore tool brings them back from a nightly git backup as new versions or new documents.                                  |
| The database is lost, corrupted or changed in a way the history cannot undo     | **8b**: PostgreSQL point-in-time restore into a new server, checked in isolation, access reconciled, then cut over. 8a can follow it.  |
| A table's rows are gone or damaged, and its document is intact                  | **8c**: the restore script puts rows, links and change log back from a nightly row dump, without overwriting anything.                 |

### 8a. Documents from the nightly git backup

**Preconditions.**

- The restore job `atlas-restore` exists. It is deployed only with `restoreJob=true` ([managed-deployment.md](managed-deployment.md#key-vault-secrets)), which needs the Key Vault secret `atlas-backup-git-read-key`: the private half of a **read-only** deploy key on the backup repository, added by the owner (DG-456, pilot acceptance). The job never falls back to the nightly job's push key; without the read key there is no job and the start script refuses.
- You are an Atlas administrator. You sign in to Atlas in a browser **no more than 15 minutes** before each run: the restore refuses an older session (`session-too-old`).
- You are signed in with `az login` as someone who may read and start jobs in the resource group (an operator; the deploy identities' roles do not reach `atlas-restore`, [managed-deployment.md](managed-deployment.md#the-deploy-role)), on a machine with `bash`, `jq` and a checkout of this repository.

**Steps.**

1. Pick the commit to restore from: the last nightly run before the damage, or a later one after an 8b restore (step 9 there). Each commit of the backup repository is one nightly run; `backup_runs` names the commit of each recorded run. The job takes the full 40-character SHA and fetches exactly that commit.
2. Preview, which writes nothing:

   ```sh
   bash scripts/deploy/start-restore.sh --resource-group <rg> --actor <your Atlas person ID> \
     --commit <40-character SHA> (--document <id>… | --path <backup path>… | --all) [--fallback-folder <folderId>] \
     [--skip-review-history] [--without-table-rows]
   ```

   A selection that holds tables (usually `--all`) needs `--without-table-rows` here: the job restores their definitions empty, and their rows come back with 8c ("Tables" below). Paste the value of your `__Host-atlas_session` cookie at the hidden prompt. The script starts one execution of `atlas-restore` on the image `atlas-migrate` runs (the live release), waits, and prints where its console log is. The log holds the report: one decision per item, documents named by ID only (no titles or paths reach Log Analytics), and the plan digest. A whole-backup preview is the usual first run; name documents afterwards when only some should come back.

3. Read every decision. `append` adds the backed-up bytes as a new version of a live document; `create` brings back a deleted or absent one in its original owner's original folder; `skip-identical` needs nothing. For each `rejected` item the reason says why: `folder-missing` needs `--fallback-folder <folderId>` (a team folder, or the owner's own Personal area), `personal-area-missing` needs the person to sign in once so that their Personal area exists (content of a Personal area is never put anywhere else), `author-missing` means the draft's author is not a person of this server, so nobody may read it, `audience-wider-now` means more people read the document today than when the backup was made, so its author must decide, `parent-missing` means a chart whose document is neither on the server nor part of this restore (name that document, its charts come with it), `image-file-missing` means neither the server nor the backup holds the picture, `invalid-content-on-shared-document` needs the owner to fix the text by hand, `kind-not-restorable` has no restore path (see the inventory). Each written item also says what comes back with it (pictures, blocks, tags, comments, Media pictures, the imported file) and what does not: `pictures missing` and `blocks missing` show as gaps in the document, `comments left out` were written by people this server does not know or on an open proposal. A document that is created again also says how many `published versions` and `proposals` return with it, and how many are left out and why. A copy that a published version was approved from, and that does not come back by itself, says `back beside document <id>, private to its author: release needs its text`: it comes back all the same, as its author's private draft in the folder of that document, because the published version holds its text and Atlas never moves such a copy to the Trash. Nobody but its author reads it there. With `--fallback-folder` a copy whose own folder is gone goes into that folder instead, still private to its author. When the report ends with "Some published versions or proposals need documents that are not restored here", preview again with those documents added, or with `--all`; a document is never half published. Add `--skip-review-history` only to bring back the texts alone. A line "This backup holds no …" names the parts an older backup lacks; a later commit may have them. The report ends with the list of everything that will not be restored: keep it, and tell the owners.
4. Tell the owners of the documents that will change before you apply: an `append` becomes the document's current version with the pictures and blocks that version showed (its comments, tags and Media stay as they are today), and a restored private draft comes back private to the person who wrote it (shared text that no longer checks becomes its owner's private draft, together with the charts that belong to it). A team document that names something you may not read does not check for you, so ask for read access to the folders concerned, or expect such a draft. A document that is still in the Trash is better brought back from there: it keeps its ID, and what refers to it keeps working. Tell the author of a copy that comes back beside another document where it lies. A private draft goes into the fallback folder only if its author can read that folder, else to the top of the author's Personal area; `fallback-unreadable-by-author` means the author has neither, and Atlas grants nobody a folder, so give the author access or let them sign in once, then preview again. The same holds for shared text that becomes its owner's draft, with `fallback-unreadable-by-owner`.
5. Apply exactly the reviewed plan: the same command with `--apply --expect-plan <plan digest from step 2> --confirm <app> --confirm <app>`, naming the Container App (`atlas` unless you deployed another name) twice. There is no target parameter: the job writes into the database of the server it belongs to. If anything changed since the preview, it refuses with `precondition-failed` and writes nothing; preview again. A failed item does not stop the others; the execution fails when any item failed.
6. Rerun the same command if it stopped half way: what was written is skipped (`skip-identical`, `restored-earlier`).
7. **Sign out of Atlas** right after the last run. The session token is part of the execution's template, which anyone who may read the restore job's executions (an operator with rights on the resource group; a deploy identity too until the owner redeploys the narrower deploy roles, DG-64) can read until the session ends.

Without the job (a deployment that has not added the read key), the same restore runs from a machine that reaches the private database: `node scripts/restore-managed.mjs --backup <checkout of the commit> …` with the environment in [managed-storage.md](managed-storage.md), "Restore into a running server (DG-80)". The same rules apply, including the 15-minute session.

**Tables (DG-594).** A table's definition is a document of the backup; its rows, links and change log are in the nightly row dump ([8c](#8c-table-rows-from-the-nightly-row-dump)). A selection that holds a table needs `--table-rows <dump>` (a `table-rows-<YYYY-MM-DD>.dump` file of the day the backup commit was made, a regular file, not a link) or `--without-table-rows` to bring the tables back empty on purpose; without either the restore stops with `table-rows-required`, and `--table-rows` for a selection without a table stops with `table-rows-unused`. The dump is read and checked whole (digest, counts, the backup's installation) before the database is opened. The preview lists, by document ID, how many rows the dump holds for each table and the dump's SHA-256. The apply writes the documents first and then, in one transaction, the rows, links and change log of every table that came back under its own ID, never overwriting, with the checks of 8c step 3 (`store-in-use` and `store-differs` are left as they are and named). A table that comes back as a new document (its old one is in the Trash) leaves its rows with the old one: restore that one from the Trash instead. If the rows step fails, the documents stay restored, no row is written, and the run ends failed: preview and apply again with the same dump. The plan digest covers the documents, not the dump, so apply with the dump file whose SHA-256 the preview showed. The restore job has no storage for row dumps yet: restore tables from a machine with `node scripts/restore-managed.mjs`, or through the job with `--without-table-rows` and then the rows alone with 8c. `--test` checks the documents only and takes neither option.

**As a restore test.** Run step 2 with `--test`, usually with `--all`. The job fetches the commit, checks every file and plans the restore exactly as a preview does (with the same limit of 5,000 documents and 256 MiB a run, so name documents of a larger backup), writes no content, and records how it ended (an `operator.restore.test` audit row). The execution fails when the test failed. What counts as a failure, and what to do then: [9h](#9h-restore-test).

**Expected audit record.** One `operator.restore.append` or `operator.restore.create` row per written document, with you as actor and the backed-up document and revision IDs, content hash, path, manifest hash and plan digest in `details`. A document that returns with published versions or proposals adds `operator.restore.history` rows; they record that you put the history back, not that you approved anything.

**Verify.** Every applied item reports success; the restored documents open for their owners; `SELECT count(*) FROM audit WHERE action IN ('operator.restore.append', 'operator.restore.create') AND details->>'planDigest' = '<digest>'` equals the number of written items.

**After a restore with an earlier release.** Releases up to 0.1.0-rc.5 had two faults: a restored private draft named the operator as its author, so its real author could not open it and the operator could where they reach the folder; and content of a Personal area whose folder was gone went to the fallback folder, where others can read it. On a server where such a release ran a restore, list both:

```sql
SELECT CASE WHEN d.visibility = 'private' THEN 'draft under the operator''s name'
         ELSE 'Personal content outside its area' END AS fault,
       a.resource_id AS document_id, a.details->>'sourceDocumentId' AS backed_up_document_id,
       a.created_at, a.actor_id
FROM audit a
JOIN documents d ON d.id = a.resource_id AND d.deleted_at IS NULL
JOIN revisions r ON r.document_id = d.id AND r.parent_revision_id IS NULL
WHERE a.action = 'operator.restore.create'
  AND ((d.visibility = 'private' AND r.actor_id = a.actor_id)
    OR (d.visibility = 'shared' AND a.details->>'path' LIKE 'personal/%' AND NOT EXISTS (
      WITH RECURSIVE up AS (
        SELECT id, parent_id, personal_owner_id FROM folders WHERE id = d.folder_id
        UNION ALL
        SELECT f.id, f.parent_id, f.personal_owner_id FROM folders f JOIN up ON f.id = up.parent_id)
      SELECT 1 FROM up WHERE personal_owner_id IS NOT NULL)))
ORDER BY a.created_at;
```

A draft the operator wrote personally is listed too and is right. For the other drafts, restore `backed_up_document_id` again with this release, from a commit made **before** the faulty restore (later backups name the operator as author): the real author gets a copy of their own. Move Personal content that lies in a team folder back, or to the Trash, after asking its owner, and tell them who could read it since `created_at`.

**Not verified live.** The tool is tested against a disposable PostgreSQL only (`scripts/integration/managed-restore.test.mjs`, `managed-restore-privacy.test.mjs`, `managed-restore-kinds.test.mjs`, `managed-restore-details.test.mjs`), as the runtime role with the production grants; the job and the start script are tested with stand-ins for `git` and `az`. No restore job has been deployed or started on Azure: that is DG-456 (pilot acceptance), together with adding the read-only deploy key.

### 8c. Table rows from the nightly row dump

DG-584. A table's definition (columns, views) is a document and travels with 8a or 8b. Its rows, links and change log live in four database tables (`table_stores`, `table_rows`, `table_links`, `table_row_changes`) that the git backup does not hold. They have their own nightly dump **outside git**: one file `table-rows-<YYYY-MM-DD>.dump` a night (gzip of one JSON line per store, row, link and change, ending in a line with the counts and a SHA-256 of everything before it). The file is deletable on purpose: an erased row leaves the backups when its dump ages out (`--keep-days`, 35 by default).

Since schema 174 (DG-588) the dump also holds what tables in Public show: fixed copies, and the rows or numbers taken from tables their readers may not open. They are stores without a document of their own and come back with the document they are shown in. Since schema 177 (DG-593) the dump is format version 3: a fixed copy that another kind of document shows also names its table and view. The restore still reads files of versions 1 and 2.

**Take the dump.** Same environment as the git backup (`ATLAS_BACKUP_DATABASE_URL`, the `atlas_backup` role, which holds `SELECT` on the four tables only: `infra/azure/sql/30-backup-role.sql`; `ATLAS_BACKUP_TENANT_ID`; `ATLAS_BACKUP_DATABASE_TLS`/`_CA`). The job runs `node scripts/backup-table-rows.mjs --out-dir <directory> [--keep-days <n>]` from the operations image. The directory must exist, belong to the job and not be writable by group or others, and it must be storage that outlives the job and is **not** the backup repository. The script reads one consistent snapshot, writes a hidden partial file (mode 0600), reads it back to check the digest and counts, renames it into place, then deletes dumps older than `--keep-days`. A second run on the same day replaces that day's file. It prints one JSON line (`"tableRowsDump":"written"` with the counts, or `"failed"` with a code).

**Restore.** Nothing else is restored destructively; this step only adds. With 8a, pass the dump to the operator restore (`--table-rows <dump>`, 8a "Tables"): documents and rows come back in one run. The steps below restore the rows alone, for example after 8b or after an 8a run with `--without-table-rows`.

1. Bring the documents back first (8a or 8b). A table's rows can come back only into a server that has the table's document.
2. Pick the dump of the day you want (usually the newest before the damage) and copy it to the machine that reaches the database.
3. Preview. Set `ATLAS_RESTORE_DATABASE_URL` to the `atlas_runtime` credential (the restore needs `SELECT` and `INSERT` on `table_stores`, `table_rows`, `table_row_changes` and `table_links`, `UPDATE` on `table_stores`, and `SELECT` on `documents` and `subjects`; `infra/azure/sql/20-runtime-grants.sql` already grants exactly that, and the DB suite runs the restore as that role), `ATLAS_RESTORE_TENANT_ID` and, from a machine outside the private network, `ATLAS_RESTORE_DATABASE_TLS`/`_CA`, then run `node scripts/restore-table-rows.mjs --file <dump>`. The file is verified first (digest, counts, tenant); then the plan is worked out in a transaction that is rolled back. The report lists how many stores, rows, links and changes would come back and, under `skipped`, each store left alone: `document-missing` (no live table document of this tenant with that id: restore the document first), `store-in-use` (the table already has rows or changes, or got them while the restore ran; nothing is overwritten), `store-differs` (the document has another store, or the store's id belongs to another document or another tenant).
4. Apply with the same command and `--apply`. One transaction: all or nothing. The change log comes back with the rows, so a table's history and its numbering continue where the dump stopped. Each store is locked before it is checked, so a write by a person at the same moment either lands first (the store is then `store-in-use`) or waits for the restore; a clash with an existing row or change aborts the whole restore.
5. **Erasures after the dump.** Rows erased after the dump was taken return with it, so the restore erases them again. With `--apply`, after the counter check and in the same transaction, it deletes every row of the workspace that has a receipt in `table_erasures`, with its changes, its link entries in both directions and the comments on it with their pictures (migration 166), and lowers the counters; the report says how many under `reErased` (the preview shows the same number and writes nothing; the operator restore prints "N erased row(s) erased again from their receipts"). This uses the receipts that are in the database the rows go into. They are **not in any backup** (content coverage: excluded), so when the database itself came back from a backup (8b, or a server rebuilt with 8a) the receipts written after its restore point are missing there: carry them over with **Erasure receipts** below before or after this step. Re-erasure does not read `ATLAS_TABLE_ERASURE`. A receipt is a promise already made, and it must hold even if the switch is later turned off. It also works when the person who erased a row is no longer in the workspace or the database.
6. Check: open two restored tables; `SELECT row_count FROM table_stores` matches the rows read from the table.

**How long changes are kept (DG-594).** The change log keeps each change `ATLAS_TABLE_CHANGES_DAYS` days (90 by default, never fewer: [managed-server.md](managed-server.md)). The daily job `table-changes` deletes older ones, in batches, through the database function `prune_table_row_changes`; the runtime role may run that function and cannot delete changes itself. A dump restored after more than that many days brings older changes back; the next daily run deletes them again. Rows, links and stores are never pruned.

**What protects the database.** The SHA-256 in the dump finds damage, not tampering: it has no key, and whoever can edit the file can write a matching one. What keeps a restore inside its installation is checked against the database itself: the document must be a live table whose owner belongs to `ATLAS_RESTORE_TENANT_ID`, a store of another document or tenant is never written, a link only targets a store of that tenant, and every store written must hold exactly the rows, changes and bytes its counters say; a dump that names one store twice writes nothing. The restore does not check the table limits again (rows, bytes per row and per table): a dump made by Atlas was within them when it was taken. Keep dumps where only the backup job and the operator can read or change them.

**Erasure receipts (DG-615).** Each erased row leaves a receipt in `table_erasures`: the store, the row's id, the workspace, who erased it and when, never content. Receipts are kept in the live database only and are excluded from every backup. Their source after a restore is therefore **the database being replaced**: the damaged server that 8b step 2 keeps, or the server an 8a run is replacing. If that server can no longer be reached, restore it to its latest moment with 8b step 3 into a separate server and read the receipts there; receipts written after the latest moment Azure kept are lost, together with everything else of that server. A receipt is a promise already made, and it must hold even if the switch is later turned off. Neither command reads `ATLAS_TABLE_ERASURE`.

1. **Export** from the database being replaced, with the same environment as step 3 above pointed at it: `node scripts/restore-table-rows.mjs erasures export --since <ISO time> --out <new file>`. `--since` is the restore point `T` after 8b, whose restored copy still holds every receipt written before `T`. A server rebuilt with 8a starts with **no** receipts at all, so export every receipt: `--since 1970-01-01T00:00:00Z`; with a later time, the receipts before it are lost there, and a later 8c restore of an older dump (still within its keep days) would bring back rows erased before that time with nothing to erase them again. An earlier time than needed is always harmless. Once every receipt is carried over, a later restore of an older dump needs no new export: the row dump restore erases again from the receipts in the server. The command reads in a transaction that is rolled back, writes a new file only (never overwrites: `table-erasures-file-exists`), readable by its owner alone (mode 0600), and prints `{"tableErasures":"exported","receipts":N}`. The file holds ids and times, no content; keep it with the restore's other evidence and delete it when the restore is complete.
2. **Preview** on the restored database (environment pointed at it): `node scripts/restore-table-rows.mjs erasures apply --file <file>`. The file is checked before the database is opened (kind, version, ids, times, and its workspace must equal `ATLAS_RESTORE_TENANT_ID`: `table-erasures-tenant-mismatch`). In a transaction that is rolled back it records the receipts and erases again; the report gives `receipts` (in the file), `recorded` (new to this database) and `reErased` (rows deleted).
3. **Apply** with the same command and `--apply`: one transaction. Receipts keep their original person and time, even if that person no longer exists. A receipt naming a store of another workspace, or one already recorded for another workspace, stops the whole run (`22023`) and writes nothing. Applying the same file again records 0 and erases 0.
4. Run it after the table rows are back (8a with `--table-rows`, or 8c), or before: a later row dump restore erases again from the receipts it finds, so the order does not matter. Run it again after an 8a restore without `--table-rows` that brought a table's comments back: comments on erased rows come back with the document and only a re-erasure removes them. A table restored as a new document keeps its comments on its new id, which no receipt names: tell the owners which rows were erased.

The database functions behind both steps (`restore_table_erasures`, `reapply_table_erasures`, migrations 165 and 166) are tenant-checked against the store; the runtime credential may call them and cannot write or delete a receipt any other way (the same known limit as `erase_table_rows`: the switch is enforced in the application).

**Not verified live.** The dump has run against PostgreSQL in the DB suite `managed-table-rows-dump`, not as a scheduled job on Azure: the deployment has no job or storage for it yet (DG-456, pilot acceptance).

### 8b. Point-in-time restore of the database

Azure Database for PostgreSQL keeps automatic backups for `postgresBackupRetentionDays` (35 by default, a placeholder until G-RETENTION) and restores them only into a **new** server; the damaged server is never changed by a restore ([managed-deployment.md](managed-deployment.md#azure-resources)). Images live in the database (`asset_bytes`), so this path covers them; there is no Blob Storage.

**Preconditions.** Contributor rights on the resource group, held by an operator (the deploy identities' custom deploy role is not enough: it cannot create a server), Key Vault Secrets Officer on the vault, the PostgreSQL administrator login (`atlas-db-admin-password`), and the moment `T` just before the damage, in UTC.

**Steps.**

1. **Stop changes.** Atlas has no maintenance mode. Take the app out of service so that no one keeps working on the damaged data (for example `az containerapp ingress disable`, or scale it to zero replicas), and record the time. A nightly backup that runs meanwhile adds a new commit; the earlier ones stay in the backup repository's history.
2. **Keep the evidence.** Do not delete or change the damaged server. Its audit rows after `T` are what step 6 reconciles, and its data is the only copy of work saved after `T`.
3. **Restore into isolation.** `az postgres flexible-server restore --resource-group <rg> --name <new server> --source-server <old server> --restore-time <T>`, where `<old server>` is the template's `postgresServerName` output. Nothing points at the new server yet, so no one can reach it through Atlas. Place it on the network as the template would, because a later template run takes it over (step 7) and Azure fixes these settings when a server is created:
   - **Private network** (`privateNetwork=true`): add `--subnet <ID of vnet-<p>/snet-postgres> --private-dns-zone <p>.private.postgres.database.azure.com`, the subnet and zone of the original. The subnet holds both servers.
   - **Existing network** (`existingAppsSubnetId` set): no network arguments; the restored server is reached through a private endpoint of its own. Give it exactly the names the template gives, so the template later finds it instead of adding a second one: `az network private-endpoint create --resource-group <rg> --name pe-<new server> --subnet <postgresEndpointSubnetId, or privateEndpointSubnetId> --private-connection-resource-id <new server's resource ID> --group-id postgresqlServer --connection-name postgres`, then `az network private-endpoint dns-zone-group create --resource-group <rg> --endpoint-name pe-<new server> --name default --private-dns-zone privatelink.postgres.database.azure.com --zone-name postgres`. The old server's endpoint stays, with its own address and name.
   - **No network**: no network arguments.
   - **Geo-redundant backup** (`postgresGeoRedundantBackup=true`): add `--geo-redundant-backup Enabled`; a restore leaves it off unless asked, and a template run cannot switch it on afterwards.
4. **Check the schema and its integrity.** As the PostgreSQL administrator, on the new server:
   - `SELECT max(version) FROM schema_migrations` must equal the `SUPPORTED_SCHEMA_VERSION` of the release you will run (`server/managed/schema-version.mjs`). **Lower** (the restore point is older than the last release's migration): run `atlas-migrate` against it in step 5; migrations only add. **Higher** (the release that ran is newer than the one you would deploy): deploy that release or a newer one; never move a database back to an older schema, and never run an older release against it. The readiness probe refuses any other version, so a mismatch shows as `/health/ready` 503, not as damage.
   - The manifest seals (migration 002) come back with the database and are mandatory: [managed-recovery-seals.md](managed-recovery-seals.md) describes what the readiness query checks.
   - The last recorded backup: `SELECT started_at, git_commit FROM backup_runs WHERE destination = 'git' ORDER BY started_at DESC LIMIT 1`; later nightly commits may exist in the backup repository (step 9).
5. **Credentials and roles.** The login roles and their passwords are server-level and come back as of `T`. Point the four database URL secrets (`atlas-database-url`, `atlas-migration-database-url`, `atlas-backup-database-url`, `atlas-db-admin-url`) at the new server's FQDN as new versions in Key Vault. Then run, in order: `atlas-db-roles-init` (sets each role's password to the Key Vault value again, in case one was rotated after `T`), `atlas-migrate` when step 4 said so, and `atlas-db-roles` (grants, refuses an unsupported schema version).
6. **Reconcile access changed after `T`.** The restored database has forgotten every access decision made after `T`: suspensions, sign-outs, removed administrators, revoked API keys, removed folder access and recorded losses of eligibility are undone, and the sessions and keys they ended are live again. Before reopening:
   - On the **damaged** server, if it is still readable, list them: `SELECT created_at, actor_id, action, resource_id FROM audit WHERE created_at > '<T>' ORDER BY created_at`, looking first at `admin.user.suspend`, `admin.user.sign-out`, `admin.role.revoke`, `admin.session.revoke`, `api-key.revoke` and changes to folder access. Repeat each change that removed access with runbook 1 (suspend, sign out, remove administrator), runbook 3 (group access) or the folder's sharing settings. `admin.user.sign-out` also ends the person's API keys.
   - People who lost eligibility in the directory after `T` lose it again at their next re-check, but only while the server holds a directory token for them ([managed-identity.md](managed-identity.md), "Without a held token"); for anyone whose access must end now, sign them out with runbook 1.
   - If the damaged server is not readable, there is no record of those decisions: ask the people who made them, and sign out everyone whose access is in doubt. **Gap:** a fleet-wide session revocation does not exist; replacing `ATLAS_API_KEY_PEPPER` ends every API key at once (runbook 6), there is no equivalent for sessions.
7. **Cut over.** Start a new app revision so it reads the new secrets, re-enable ingress, and check `GET /health/ready` is 200 on the new revision. Then set `postgresServerName` to the new server's name in your template parameter file and keep it there. Without it, the next template run derives the old server's name: it manages the damaged server again (its alerts, its endpoint), or, once that server is deleted, creates an empty one under that name. The run with the new name also restores the server settings the template owns (TLS required, the `pg_trgm` allow-list, the firewall rule without a network).
8. **Verify.** Sign in as an ordinary employee and as an administrator; open documents saved shortly before `T`; the next nightly backup records a `backup_runs` row on the new server.
9. **Bring back later work.** Documents saved between `T` and the last good nightly backup are in that backup's git commit: restore them with 8a from that commit. Anything saved after that backup, and everything the backup does not carry (inventory), is lost unless it can be read from the damaged server. Erasure receipts written after `T` are carried over from the damaged server with 8c "Erasure receipts", which also erases those rows again.
10. **Retire the old server** only after the owner agrees the restore is complete; until then it is evidence.

**As a restore test.** Steps 3 and 4 alone, into a server that nothing points at and that you delete afterwards, show that the database comes back; note how long they took. Atlas cannot see that server, so record the result yourself on the running one: `bash scripts/deploy/start-restore.sh --resource-group <rg> --actor <your Atlas person ID> --record-database-test passed` (or `failed`), with the preconditions of 8a. It writes one `operator.restore.test` audit row and changes nothing else.

**Expected audit record.** None from Atlas for the database restore itself (it is an Azure operation in the activity log). Step 6 writes the audit rows of each repeated change; step 9 writes `operator.restore.*` rows.

**Not verified live.** No point-in-time restore has run on Azure from this repository, and no restore has been timed against the one-hour and four-hour targets; both are DG-456 (pilot acceptance). The `az` arguments in step 3 are checked against the Azure CLI's own help (version 2.85.0) and, by `scripts/tests/deploy-infra.test.mjs`, against the names the templates give; whether Azure accepts them, and a template run that takes over the restored server, are not yet seen on Azure.

### Restore inventory

What each path brings back. "As of `T`" means the state at the restore point, including access that was removed after it. The full list of content kinds and tables, with the reason for each one the backup or the tool leaves out, is `server/managed/content-coverage.mjs`; a test keeps it complete.

| What                                                                               | Point-in-time restore (8b)                                                                                                   | Nightly git backup and restore tool (8a)                                                                                                                                                                                                                                                |
| ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Schema version (`schema_migrations`)                                               | As of `T`; must match the release (8b step 4).                                                                               | Not applicable: the tool needs a running server at the supported version and reads backup format version 1.                                                                                                                                                                             |
| Documents of all kinds: their current text                                         | As of `T`.                                                                                                                   | Restored as a new version or a new document; nothing is overwritten.                                                                                                                                                                                                                    |
| Their history (earlier revisions)                                                  | As of `T`.                                                                                                                   | Every published or proposed version, and every version one of them pins, is in the backup (`review-history/`) and returns with a document the tool creates under its own ID. Other saved versions are only in git history, as far as a nightly run saw them.                            |
| Theme packages                                                                     | As of `T`.                                                                                                                   | Restored with their designs, the versions each release froze and their draft.                                                                                                                                                                                                           |
| Pictures, blocks, comments, tags, Media, imported file, theme artwork, theme fonts | As of `T`.                                                                                                                   | Restored with a document the tool creates; a live document gets only the pictures and blocks of the restored version. Folder tags and comment marker colours are in the backup, not restored.                                                                                           |
| Shared with me arrangements                                                        | As of `T`.                                                                                                                   | In the backup, not restored by the tool.                                                                                                                                                                                                                                                |
| Publications and proposals                                                         | As of `T`.                                                                                                                   | Restored with a document the tool creates, with who decided and when; an open proposal is open again. A restore never counts as a new approval. A live document keeps the history it has.                                                                                               |
| Table rows, links and change log (`table_*`)                                       | As of `T`.                                                                                                                   | Not in the git backup. The nightly row dump outside git carries them; the tool restores them with their table (`--table-rows`, DG-594), or [8c](#8c-table-rows-from-the-nightly-row-dump) alone, without overwriting.                                                                   |
| Folder publication requests                                                        | As of `T`.                                                                                                                   | In the backup (`review-history/`), not restored by the tool yet.                                                                                                                                                                                                                        |
| Default designs                                                                    | As of `T`.                                                                                                                   | Restored: every earlier choice, and the backup's default unless an administrator chose a newer one here. A chooser this server does not know is replaced by you.                                                                                                                        |
| Chart conversion records (which versions the conversion of older charts wrote)     | As of `T`.                                                                                                                   | Restored with the versions they name, on a document that comes back under its own ID; the report counts the ones left out.                                                                                                                                                              |
| Catalog icons                                                                      | As of `T`.                                                                                                                   | Restored by name, by you and now. An icon here of the same name and other bytes is refused and named; it is never replaced.                                                                                                                                                             |
| Catalog history                                                                    | As of `T`.                                                                                                                   | Restored with its own versions, times and people (you in place of a person this server does not know), and the catalog's version raised above them. A change whose version this server used for another change is refused and its version named; it is never overwritten or renumbered. |
| Catalog sources                                                                    | As of `T`.                                                                                                                   | In the backup (`catalog/`, `content-details/`), not restored by the tool; an administrator puts them back.                                                                                                                                                                              |
| Folders and ownership                                                              | As of `T`.                                                                                                                   | Folder paths and document owners are in the backup; a restored document goes to its original folder if it still exists, else a named one.                                                                                                                                               |
| Grants (folder access, administrator grants)                                       | As of `T`, including grants removed after `T`: reconcile (8b step 6).                                                        | Not in the backup; a restored document has its folder's current access.                                                                                                                                                                                                                 |
| Audit rows                                                                         | Up to `T`; later rows only on the damaged server.                                                                            | Not in the backup; the tool appends one row per write.                                                                                                                                                                                                                                  |
| Sessions                                                                           | As of `T`, including sessions ended after `T`: reconcile (8b step 6). Stored as token hashes.                                | Not in the backup.                                                                                                                                                                                                                                                                      |
| Personal API keys                                                                  | As of `T`, including keys revoked after `T`. The pepper is in Key Vault, unchanged.                                          | Not in the backup.                                                                                                                                                                                                                                                                      |
| Held directory tokens                                                              | As of `T`; readable while their cursor key is still listed in `atlas-cursor-keys`.                                           | Not in the backup.                                                                                                                                                                                                                                                                      |
| Database login roles and passwords                                                 | As of `T` (server-level); reset with `atlas-db-roles-init` (8b step 5).                                                      | Not applicable.                                                                                                                                                                                                                                                                         |
| Key Vault secrets (cursor keys, pepper, client secret, tokens)                     | Not in the database. Key Vault keeps every version, with 90-day soft delete and purge protection.                            | Not in the backup.                                                                                                                                                                                                                                                                      |
| Infrastructure (network, server settings, app, jobs)                               | Not restored; re-deploy the templates in `infra/azure/` ([managed-deployment.md](managed-deployment.md#provisioning-order)). | Not applicable.                                                                                                                                                                                                                                                                         |
| Container images                                                                   | In the container registry; rebuild from the release commit if lost.                                                          | Not applicable.                                                                                                                                                                                                                                                                         |
| Render and convert services                                                        | Hold no data; nothing to restore.                                                                                            | Not applicable.                                                                                                                                                                                                                                                                         |

**Who can delete a recovery copy.** The app's credential (`atlas_runtime`) and the backup role cannot reach the automatic database backups; deleting them takes Azure rights on the server, which a Contributor on the resource group has; the deploy identities' custom role has none, once it has replaced their Contributor role ([managed-deployment.md](managed-deployment.md#the-deploy-role)). The nightly backup pushes without force, but its deploy key has write access to the backup repository; branch protection against a forced push is not set up by this repository. Neither has been checked on a live deployment.

**Not verified live.** The whole inventory is read from the code and templates of this repository, not from a restored deployment.

## 9. An alert fires

The alerts, their queries and their thresholds are in [managed-deployment.md](managed-deployment.md#monitoring-and-alerts) (DG-81). Each alert email names the rule (`alert-<prefix>-<key>`). Read the matching lines with the queries there before acting. Nothing here has run against a deployed alert yet (DG-456).

### 9a. Job failed

A backup, migration or database-role job printed its failure line. The line carries the job's error code and a message. Find the execution in the job's history (`atlas-backup`, `atlas-migrate`, `atlas-db-roles`) and read its console lines.

- **Backup:** the next nightly run tries again. If it fails again, check the deploy key and the backup repository, then [runbook 8a](#8a-documents-from-the-nightly-git-backup) for what the backup holds.
- **Migration:** the deployment stops before traffic moves ([Deploying a release](managed-deployment.md#deploying-a-release)). Fix the cause and deploy again. Keep the writers stopped until the database is at a schema the version you start reads; recovery after a schema change is a restore of the backup to a new server, never a switch back on the migrated database.
- **Database roles:** rerun the job after fixing the cause; both phases are safe to repeat ([Database roles and grants](managed-deployment.md#database-roles-and-grants)).

### 9b. Backup stale

No nightly backup printed `pushed` or `unchanged` in 26 hours: the job did not run, or it failed (then 9a fired too). Check the job's schedule and its last executions, then start it once by hand and watch for its result line.

### 9c. Server errors

The app answered many requests with 5xx. Run the `request-failed` query: each line names the route, the status and the code. `policy-unavailable` and `store-unavailable` point at the database (its connections, the policy lock, storage); `render-unavailable` at the render service. Readiness keeps a replica without a working store and policy out of traffic, so a lasting burst on all replicas usually means the database.

### 9d. Login refused

Many sign-ins were refused. Read the `login-refused` lines for their reason. A configuration change (redirect URI, Entra application, group) refuses everyone; a burst from one place is a guessing attempt, which the G-AZURE edge controls would limit (not built).

### 9e. Probe failed

The platform reported a failed health probe. A probe fails while a replica starts and while its dependencies are down: compare with `/health/ready` and with 9c. A revision whose replicas never become ready gets no traffic in a release; an existing one that stays unready needs the database checked first.

### 9f. PostgreSQL storage

Database storage is above the threshold. Grow the server's storage (it cannot shrink again) or find what grew with the server's own metrics, now in the workspace through its diagnostic settings.

### 9g. Directory unavailable

Session eligibility checks got no usable answer from the directory (`directory-check` lines with `outcome` `unavailable`; `mode` says whether a request waited for the check or it ran in the background). Sessions keep working on their last good check, then turn read-only, then end ([managed-identity.md](managed-identity.md#eligibility-re-check-window-and-directory-outage-g-revocation)). Check Entra and Microsoft Graph service health and the app registration's secret or certificate first; under delegated access, a basic profile instead of a full one also counts as unavailable. `lost` outcomes are revocations and never raise this alert.

### 9h. Restore test

A restore test failed, or one of the two kinds, documents and database, has not passed within `alertRestoreTestDays` days. Each kind is judged by itself. A restore needs an administrator's fresh sign-in, so no test runs by itself: the alert says that a person has to act. Read the matching line:

- **`"restoreTest":"failed"` from the job `atlas-restore`:** the test that just ran. `kind` says which one (`documents` is 8a with `--test`, `database` is a result recorded after 8b) and `code` why. `git-fetch-failed` or `git-commit-mismatch`: the commit, the read key or the backup repository. `backup-integrity-failed`, `backup-manifest-invalid` or `backup-unreadable`: the files of that commit are not what the backup wrote; test the commit of another night and keep the damaged one as evidence. `backup-tenant-mismatch`: the backup of another installation. `backup-format-unsupported`: a backup that this release cannot read. `restore-history-unsettled`: a fault of this release, not of the backup: the restore could not settle what history each document takes back and stopped, having written nothing; report it with the release. `documents-unusable`: the backup reads, but `unusable` documents in it can never be restored; the report above the line names them and the reason. `recorded` `false`: the result could not be written to the database, so this line is the only sign of it; run the test again.
- **`"restoreTest":"failed"` from the app:** the daily line (`restore-test-status`). The newest test of a kind is still a failed one; `kinds` names it. Only a passed test of the **same** kind clears it, because the documents and the database come back by different ways.
- **`"restoreTest":"overdue"` from the app:** `kinds` names each kind whose last passed test is older than `limitDays`; `documentsPassDays` and `databasePassDays` say how old, and `null` means that kind never passed and the installation itself is older than that. For `documents`, run 8a with `--test` on last night's commit. For `database`, do steps 3 and 4 of 8b into a separate server and record the result (8b, "As a restore test").

Documents that this server holds back (`heldBack`: their folder is gone, for example, or more people would read them today) do not fail a test: the same backup restores them with a fallback folder or after a change here. A test that could not run at all (an old session, no administrator, the database down) fails its execution and records nothing.

The daily line stays readable for 26 hours, so the alert clears up to a day after a passed test.

## Read the audit record

**In Atlas (DG-499).** An administrator opens Administration, Audit tab, picks a time range and optionally an action prefix or a person, and pages through the rows or downloads them as NDJSON (one JSON record per line). The same rows come from `GET /api/v1/admin/audit` (`from` required; `to`, `action`, `actorId`, `cursor`, `limit` up to 100) and from the MCP tool `admin_audit_list`. Rows come oldest first with the actor's display name. The newest five minutes are never returned (rows of transactions still open could otherwise appear later inside a window already exported), and each page's `to` says where it stopped. Known limit: each statement and each idle wait inside a transaction is capped at one minute, but a whole transaction is not, so a row written by a transaction open longer than five minutes (none does today) can still commit behind a window already exported. When an export must be complete, export the same window again later and compare the row IDs. Every page read appends one `admin.audit.read` row with its filters, so reading the record leaves a trace in it. Use the database role below only when no Atlas administrator can do it (break-glass), or for columns the route leaves out.

**Break-glass, with SQL.** `atlas_audit_reader` (DG-81, [managed-deployment.md](managed-deployment.md#database-roles-and-grants)) has no login and no password. It can read the `audit` table and nothing else: not `subjects`, so a row names its actor by ID only, and no document, session, key or grant. It can write nothing. The grants phase of every release creates it and resets it to exactly that.

1. **Who.** The owner names the people who may read the audit record (DG-456, pilot acceptance). Each needs their own database login on the server; never share the administrator's or a role's credential.
2. **Grant.** As the PostgreSQL administrator, in the application database: `GRANT atlas_audit_reader TO <their login>;`. Nothing else is granted to them.
3. **Read and export.** They connect with their own login and copy the rows to a CSV file on their own machine with `psql`'s client-side `\copy`, which needs no server file access:

   ```sh
   psql "host=<server>.postgres.database.azure.com dbname=atlas user=<their login> sslmode=verify-full" \
     -c "SET ROLE atlas_audit_reader" \
     -c "\copy (SELECT created_at, actor_id, action, resource_id, resource_version, request_id, details FROM audit WHERE created_at >= '<from>' AND created_at < '<to>' ORDER BY created_at, id) TO 'audit-<from>.csv' WITH (FORMAT csv, HEADER)"
   ```

   Narrow it with `AND action = '<action>'` or `AND resource_id = '<id>'`. The file holds person and resource IDs and the details of each change; keep it as access-restricted as the database.

4. **Revoke** when the task is done: `REVOKE atlas_audit_reader FROM <their login>;`.

Not verified on Azure: an Entra-authenticated login holding the role, and the connection string above against a real server. The PostgreSQL suite proves the role's limits through a test login (`scripts/integration/managed-db-roles.test.mjs`).

## 10. Ownership and maintenance

DG-81 step 5. This section names each operating role and what it does. **The owner fills in the names, recipients, response times and cadences** (pilot acceptance, DG-456, gate G-OPS). Until a placeholder is filled, nobody holds that role, and no one is paged by an alert.

| Role              | What it holds                                                                                                                            | Who                         |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| Service owner     | Decides releases and accepted risks; owns these runbooks and the open items in [managed-deployment.md](managed-deployment.md#open-items) | _Not named (DG-456, G-OPS)_ |
| Incident owner    | Receives the alerts (`alertEmails`), works section 9, escalates                                                                          | _Not named (DG-456, G-OPS)_ |
| Backup owner      | Watches the backup alerts (9a, 9b, 9h), runs restore tests (section 8), keeps the restore inventory current                              | _Not named (DG-456, G-OPS)_ |
| Maintenance owner | Releases, base image and dependency patches (10e), secret rotation (10d)                                                                 | _Not named (DG-456, G-OPS)_ |

### 10a. Incidents

- **What raises one:** an alert email (section 9; `alert-<prefix>-<key>`), a failed release, or a person's report.
- **Severity:** the alert's own. Severity 1: `job-failed`, `backup-stale` and `restore-test`. Severity 2: `server-errors`, `login-refused`, `directory-unavailable`, `probe-failed` and the storage alert.
- **Response time per severity:** _owner sets (DG-456, G-OPS)_.
- **Escalation path** when the incident owner cannot resolve it (the Azure subscription's owner, the Entra tenant's administrators, the database's administrator): _owner names (DG-456, G-OPS)_.
- **Afterwards:** record what happened, when it was noticed, the cause and the fix as a finding under `docs/findings/`.

### 10b. Backups

- **What runs:** the nightly git backup job `atlas-backup` (parameter `backupSchedule`, default `0 2 * * *`) and the server's own automatic backups (point-in-time restore; the 35-day retention is a placeholder until G-RETENTION is decided). What each one holds and how to restore it: section 8 and its restore inventory.
- **Daily check:** none by hand; alerts 9a and 9b fire on a failed or missing run once recipients are set.
- **Restore tests:** a person runs them, 8a with `--test` and 8b into a separate server, and each result is recorded. Alert 9h fires when one failed, and when either kind has not passed within the cadence.
- **Restore test cadence:** _owner sets (DG-456, G-OPS)_ as `alertRestoreTestDays`; 90 days until then.

### 10c. Releases and maintenance

- **Releases:** a release reaches the installation only when its operator deploys it ([Deploying a release](managed-deployment.md#deploying-a-release)). Which release serves, and which one went before it: `scripts/deploy/current-release.sh` (the script that reads both from the Container App, [managed-deployment.md](managed-deployment.md#deploying-a-release)).
- **Grants after a migration:** a new table has no rights for `atlas_runtime` until the grants phase runs again (`node scripts/db-roles-managed.mjs --phase=grants`, the job `atlas-db-roles`), so run it after every migration on a live server. After schema 178 this gives the runtime `SELECT` on `form_answers` and `INSERT` of five of its columns; without it the database refuses an answer to a form, "My answers", the erase of one person's answers, and every change, delete and erase by someone who may change only their own rows. The runtime needs no `UPDATE` or `DELETE`: database triggers mark and remove the entries.
- **Going back to a release from before schema 178:** such a release does not read `form_answers`. Of an answer whose form hides names it shows no person, because the row holds the form's ID. It also finds that answer for nobody: "My answers" leaves it out, the person cannot change it under `rows.own`, and an erase of one person's answers (by the person or an administrator) misses it and does not say so. Do not run such an erase on the older release when a form with hidden names has taken answers; go forward to a release with schema 178 or later first, then erase. An erase already run on the older release has to be run again there. A deleted answer that is undone on the older release comes back as an ordinary row, and its entry in `form_answers` stays marked as deleted until the daily clean-up removes the first of its old changes. Until then "My answers" leaves it out, also after going forward, and with hidden names no page names its person. The newer release's erase of that person's answers finds and removes it all the same.
- **Maintenance window:** the templates set none. The PostgreSQL server has no custom maintenance window, so Azure applies its own schedule for minor-version and platform updates. Atlas has no maintenance mode (section 8).
- **Release and maintenance cadence:** _owner sets (DG-456, G-OPS)_.

### 10d. Secret rotation

Every secret is in [Key Vault secrets](managed-deployment.md#key-vault-secrets). Written procedures exist for the cursor keys, the API key pepper and the Entra client secret (section 6). The database role passwords, the backup deploy key and the render and convert service tokens have no written rotation procedure yet.

- **Entra client secret:** rotate before the expiry set at registration (section 6).
- **Rotation cadence for the others:** _owner sets (DG-456, G-OPS)_.

### 10e. Patch cadence

- **Base images:** every Dockerfile (the app, the operations image, the render and convert services) pins its base image by digest. A security patch is a digest bump, shipped in a release.
- **Dependencies:** the lockfile pins every package. No automated dependency-update tool is configured. The design system packages are updated with `/update-brand-ui`.
- **Database engine:** PostgreSQL 16 minor versions are applied by Azure (10c).
- **Patch cadence and who watches advisories:** _owner sets (DG-456, G-OPS)_.

## 11. Permanently purging old Trash entries (switched off)

**Switched off.** The purge is built and switched off (owner decision 2026-12-01, DG-125). It never runs without a retention period, and **no retention period may be set until gate G-RETENTION records one**. Until then this runbook is not to be followed: without `ATLAS_TRASH_PURGE_AFTER_DAYS` the tool refuses with `purge-period-unset` before it connects. Purged data stays in the backups until backup retention ends: the database's point-in-time backups for `postgresBackupRetentionDays` (runbook 8b) and the nightly git backup's history (runbook 8a), so a purge does not remove a document from them ([managed-data-handling.md](managed-data-handling.md#permanent-purge-built-and-switched-off)).

**Preconditions.** G-RETENTION has recorded a retention period for deleted documents, and the person who set it has written down the value. You hold the migration credential (`atlas-migration-database-url`, with the server's CA certificate if TLS uses a private one) and your own Atlas person ID; that person must hold an active Atlas administrator grant and not be suspended (membership of the company administrator group alone is not enough: the tool cannot see groups). You have a checkout of this repository at the release the server runs, with `pnpm install` done. The tool is not in the operations image, so there is no Azure job for it.

**Steps.**

1. Tell the people concerned: what is in the Trash longer than the period is gone from Atlas for good after this run; restore anything that should stay first.
2. Preview, which writes nothing: `ATLAS_TRASH_PURGE_AFTER_DAYS=<days> ATLAS_MIGRATION_DATABASE_URL=<url> node scripts/purge-managed.mjs --actor <your Atlas person ID>`. The cutoff is the database's now() minus the period.
3. Read every entry. `purge` will go; `skip` stays, with a reason: `referenced:<key>` (another document still uses a revision, publication or image of this entry, or names it), `shared:<key>` (a row of this entry also belongs to a kept document, for example a proposal between the two), `contains-other-entry` or `permanent-folder` (an area folder or Personal root, which is never purged). A skipped entry stays in the Trash and is offered again on the next run.
4. Apply exactly the reviewed plan: the same command with `--apply --expect-plan <plan digest from step 2>`. If the due entries changed since the preview, it refuses with `precondition-failed` and removes nothing; preview again. Each entry is removed in its own transaction; an entry restored meanwhile is skipped (`not-in-trash-or-not-due`). A failed entry is rolled back alone and does not stop the others; the exit code is 1 when any entry failed.
5. Rerun the same steps if it stopped half way: purged entries are gone from the plan, the rest are offered again.

**Expected audit record.** One row per due entry, with you as actor, the entry's ID as `resource_id` and `purge-<run ID>` as `request_id`: `operator.trash.purge` (with the rows removed per table and the number of images), `operator.trash.purge-skipped` (with the reason) or `operator.trash.purge-failed` (with the error code). Each purged entry also has an undeletable receipt in `trash_purges`.

**Verify.** `SELECT action, count(*) FROM audit WHERE request_id = 'purge-<run ID>' GROUP BY action` matches the report's counts; `SELECT count(*) FROM trash_purges WHERE run_id = '<run ID>'` equals the purged count; the purged entries no longer appear in anyone's Trash.

**Not verified live.** The tool is tested against a disposable PostgreSQL only (`scripts/integration/managed-trash-purge.test.mjs`), as the test database's owner in place of the migration role. It has never run on Azure.

## 12. Convert chart formulas (DG-596)

**What it does.** `scripts/convert-chart-formulas.mjs` moves every saved chart's formulas from the chart language of DG-559 (`revenue / total(revenue, month)`) to the Atlas formula language (`{revenue} / SUM(ALLROWS({revenue}, {month}))`; the table is in `planning/Roadmap/completed/DG-596-formula-language/item.md`, "Chart conversion"). It reads each chart, in the Trash too, at its **head revision only**; published revisions and pins keep drawing from what they hold. Before it writes anything for a chart it proves, on the chart's current data, that the old language and the new formulas compute the same values (an empty cell the old language reported may become an error cell). A chart that passes gets **one** new revision, message "Formulas moved to the Atlas formula language". Where a formula reads an empty cell, the stored formula is wrapped to keep today's result, and the chart is listed as `wrapped`. A chart that fails the proof, or changed or was being edited while the run read it, **keeps its old formulas** and is listed with a reason. Until a chart is converted, the server keeps drawing its old formula with the old language, so nothing changes for anyone before the run.

**Rule of the item (decision 48).** The dry run on a **copy of production** comes first, and the owner reads its report before the command runs in production.

**Preconditions.**

- The server runs a release that carries this command; use that release's **atlas-ops** image (the image the `atlas-migrate` job runs: `az containerapp job show --resource-group <rg> --name atlas-migrate --query 'properties.template.containers[0].image' -o tsv`). No Azure job runs the conversion: you run the image yourself, with Docker, on a machine that reaches the private database (as for 8a without the job); pull it first with `az acr login --name <registry>`, which needs the AcrPull role on the registry.
- The database credential: the runtime credential, `atlas-database-url` in Key Vault (the one `atlas-admin` uses as `ATLAS_ADMIN_DATABASE_URL`). TLS is verified unless `ATLAS_ADMIN_DATABASE_TLS=disable`; for a private CA, mount its certificate read-only and name the file in `ATLAS_ADMIN_DATABASE_CA`. The command never falls back to `PG*` variables or defaults.
- For `--apply`, your own Atlas person ID (`GET /api/v1/admin/users`), holding an active **Atlas administrator grant**, not suspended and not ineligible. Membership of the company administrator group alone is not enough: the command cannot see groups.

**Command.** Put the database URL in your shell's environment without typing it into the history (`read -rs ATLAS_ADMIN_DATABASE_URL; export ATLAS_ADMIN_DATABASE_URL`, then paste it) and pass it to the container by name, never as a value on the command line:

```sh
docker run --rm --read-only --cap-drop=ALL --env ATLAS_ADMIN_DATABASE_URL \
  <atlas-ops image> node scripts/convert-chart-formulas.mjs --dry-run
```

| Argument          | Meaning                                                                                                                            |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `--dry-run`       | The proof: works out every chart, writes nothing. Exactly one of `--dry-run` and `--apply` is required; there is no default.       |
| `--apply`         | Writes the revisions. Needs `--actor`.                                                                                             |
| `--actor <uuid>`  | The Atlas administrator the audit rows carry (each revision keeps its author). Refused with `--dry-run`.                           |
| `--json`          | Prints the full report as JSON on standard output (redirect it to a file on your machine: `… --dry-run --json > report.json`).     |
| `--report <path>` | Writes the full JSON report to a new file inside the container (never overwrites one); needs a writable mount, so prefer `--json`. |

Exit codes: 0 done and no chart failed, 1 refused or at least one chart failed (the report is still printed), 2 usage. A refusal prints only a code and a fixed message, never the connection string.

**The report.** One line of counts, `Charts <n>: converted <n>, wrapped <n>, skipped <n>, failed <n>`, then the skipped charts by reason (`no-formulas`, `already-new` from an earlier run, `unchanged` when the formulas read the same in both languages, `gone`) and the number of old reported cells that become error cells, then one line per wrapped chart (its wrapped columns) and per failed chart (reason and message). Failure reasons: `values-differ` (with the first differing cells), `too-long` (over the chart format's 1,000-character formula limit), `unreadable-formula`, `mixed-formulas`, `text-rewrite`, `invalid-result`, `proof-failed`, `plan-failed`; with `--apply` also `changed-during-run`, `locked` (someone was editing: the next run tries again) and `write-failed`. The JSON report adds the run ID (`run`), each converted chart's ID and its old and new revision, and the ID and title of each wrapped and failed chart. It holds production content (titles and cell values): give it to the owner, not to a shared channel.

**Steps.**

1. **Copy production.** Restore the production database into a new, isolated server as of now, as in 8b step 3 (`az postgres flexible-server restore … --restore-time <now>`). Its roles and passwords are production's; point the URL's host at the copy's FQDN.
2. **Proof on the copy.** `--dry-run --json > copy-dry-run.json` against the copy, and once more without `--json` for the readable summary. Optionally rehearse the writes on the copy: `--apply --actor <your person ID>`, then a second `--dry-run`, which must report `converted 0` (every converted chart is now `already-new`) and fail only the charts the first run listed.
3. **The owner reads the copy's report** and agrees to the production run. Charts listed as failed stay in the old language after the run; the item decides what happens to them.
4. **Production, dry run.** The same dry run against production. Its counts should match the copy's, apart from charts saved since the copy; read any new failure before you go on.
5. **Production, apply.** `--apply --actor <your person ID>`, keeping the report (`--json > production-apply.json`). Each chart is its own transaction, so an interruption leaves every chart fully old or fully new.
6. **Rerun** the same command whenever it stopped half way or listed `changed-during-run` or `locked`: converted charts are skipped as `already-new`, failed ones are tried again, and nothing is written twice. A run that converts nothing writes nothing.
7. Remove the copy of production once the owner agrees; it holds production data.

**Expected audit record.** One row per converted chart, with you as actor (the revision itself keeps the chart's author), action `chart.formulas.convert`, the chart's ID as `resource_id` and `chart-formula-conversion:<run ID>` as `request_id` (the run ID is the first line of the text report, and the `run` field of the JSON report).

**Verify.** `SELECT count(*) FROM audit WHERE action = 'chart.formulas.convert' AND request_id = 'chart-formula-conversion:<run ID>'` equals the report's `converted`; each converted chart's history shows one revision "Formulas moved to the Atlas formula language"; a dry run after the run reports `converted 0`.

**Not verified live.** The command is tested with a stand-in database (`scripts/tests/chart-formula-conversion.test.mjs`) and against a disposable PostgreSQL (`scripts/integration/managed-chart-formula-conversion.test.mjs`); `pnpm smoke:ops` runs its dry run in the atlas-ops image as `atlas_runtime` on an empty database. It has never run against a copy of production or on Azure: that run is part of the item's acceptance.

## What these runbooks do not cover

- Fleet-wide session revocation, a group-level "revoke" route, reading audit rows through Atlas (DG-499; today through the reader role above), and break-glass access to content: not implemented.
- A scheduled Trash purge, and any retention period for it (runbook 11, switched off until G-RETENTION).
- A maintenance mode, an Azure job for the restore tool, and rebuilding an empty server from the git backup: not implemented (runbook 8).
- An Azure job for the chart formula conversion: the operator runs the atlas-ops image by hand (runbook 12).
- A rehearsed alert: no alert has fired on a deployment yet, and no owner or escalation path is named (DG-456).
- Measured restore times, and a restore run by an operator other than the runbook's author: DG-456 (pilot acceptance).
- The agreed revocation window, deleted-document retention and the real administrator group: owner decisions and live Entra checks in DG-456 (pilot acceptance) and G-IDENTITY.
