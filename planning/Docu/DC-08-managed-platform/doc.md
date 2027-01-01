---
type: "Documentation"
title: "Managed platform"
description: "What has been implemented of the managed Internal V1 platform, slice by slice, and what remains open."
tags: ["documentation", "DC-08", "managed-platform"]
timestamp: "2027-01-01T18:34:55Z"
status: "current"
---

# Managed platform foundation — implementation record

> **How to read this file (added 2026-11-07).** The status, delivered scope, evidence, and "Next implementation boundary" sections are the foundation snapshot (verified tree `d8f7593`). Their sentences stay the record of that snapshot, including "No Azure resource was provisioned and no image, release or branch was pushed." Later delivered increments record work the owner treated as live on Azure. The address users were given is in `src/settings/release-notes.ts`, release `1.261103.140001`. The host `<app-host>` is decommissioned (owner, 2026-11-07) and will not return; do not target it. This file does not name the subscription, resource group, registry, or database for the recorded host, and it does not record a checked restore. Live acceptance remains DG-123 (in the source repository).

Status: first foundation tranche implemented and verified; full Internal V1 remains in progress. This is not the complete employee platform or a production deployment.

The owner authorized implementation with subagents. Work is isolated on `feat/internal-v1-foundation` in `.worktrees/internal-v1`; the original shared checkout and its existing documentation edits remain intact. The prior roadmap baseline is committed separately from implementation. No Azure resource was provisioned and no image, release or branch was pushed.

## Delivered scope

- [Managed target contract](../../../docs/managed-platform-contract.md): versioned OpenAPI, permission/action matrix, local REST/MCP operation inventory, exact-YAML revision/concurrency/publication invariants, accepted business scenarios and accountable prerequisite gates. Target domain routes and managed session v2 are explicitly future implementations.
- [Managed runtime and image](../../../docs/managed-server.md): separate Node HTTP entry, structured errors/request correlation, liveness versus dependency readiness, graceful shutdown and restricted static assets. Protected APIs and hosted MCP remain denied; no local filesystem service or Vite middleware is mounted.
- Managed build and container: frozen dependencies, pinned base image, nonroot runtime, read-only execution smoke, private-content exclusions and a fresh offline viewer. An empty diagram/catalog replaces filesystem content in the managed bundle. Existing local build behavior is preserved. A managed-build marker is required at startup, emitted only after a successful managed build and invalidated before rebuilding; ordinary local output cannot accidentally be served by the managed entry point.
- Roadmap status: DG-71 and DG-57 are in progress. Their full work-package acceptance is not claimed by this slice. Deferred V2 work remains deferred.

## Evidence

| Check                                        | Outcome                                                                                                                                                                                   |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Baseline local unit suite                    | 582 passed before implementation                                                                                                                                                          |
| Contract checks                              | 9 semantic tests; official OpenAPI 3.1 structural validation; 53 embedded schemas and grant/proposal/reconciliation payload fixtures passed                                               |
| Managed HTTP checks                          | 19 live HTTP/startup tests passed, including ordered request-limit errors and refusal of ordinary local build output                                                                      |
| Packaging                                    | 5 focused tests; managed build and Docker context audit passed; all 11 final image smoke checks passed                                                                                    |
| Local browser regression                     | Bright/Dark editing, failed-save recovery, rapid navigation, component/template phone layouts and offline exports passed in disposable data copy; no page errors or remote media requests |
| Managed browser rendering                    | Final image: Bright/Dark desktop YAML editor and synthetic diagram, plus narrow viewport shell, passed without page exceptions/CSP failures; protected data calls correctly returned 401  |
| Full repository check and independent review | pnpm check passed: typecheck, lint, 615 tests, production build and strict UI audit; independent task and whole-branch reviews approved                                                   |

Managed browser evidence proves asset delivery only: the existing local-data UI receives expected 401 responses and shows unavailable-workspace messages. It is not a completed employee experience. Do not route employee traffic to this foundation; default readiness remains 503. Real sign-in, managed session/client adaptation and authorized data services are required first.

Verified source tree: `d8f7593` (the later delivery-record commit changes documentation only). Final local image `atlas-internal-v1-test`: `sha256:586ff7b45efbe42cf9106cf2c056dea9baf197f74d35b9163f64d412f15ebf82`. All seven runtime files in the image match the committed source. Smoke containers were removed; the image is retained locally, with no registry push.

Commands: `NODE_OPTIONS=--max-old-space-size=4096 pnpm check`; `pnpm image:managed`; `pnpm smoke:managed`; isolated `node tests/documentation-ui.mjs`; final image Playwright rendering/editor probe. Running `pnpm start:managed` against the actual ordinary output produced by `pnpm check` refused startup with exit 1 as intended. The final image also refused startup when its marker was removed in a disposable container.

Existing build warnings about encoded SVG fragments and large chunks, plus three nonblocking UI-audit advisories, remain. No pending CI run is claimed green. Local evidence is retained in `.superpowers/sdd/2026-10-02-internal-platform-delivery-plan/`; the repeatable browser probe is under `.evidence/managed-foundation/`.

The local Docker build is ARM64 evidence only. The Azure deployment target architecture, image registry/release provenance and actual cloud health remain future validation.

## Next implementation boundary

Continue the compatibility corpus and persistence foundation, then real Entra/session integration and folder authorization in dependency order. The current local session v1 must remain compatible while a managed client adopts session v2 and ID/revision-based APIs. Implement transactional saves and failure recovery before enabling user writes. DG-71 corporate/policy gates remain explicit; a subscription's existence does not resolve tenant/group access, region, retention or release federation.

Follow the [delivery plan](../../Roadmap/plans/2026-10-02-internal-v1-delivery-plan.md) and [current roadmap](../../Roadmap/plans/current.md). PostgreSQL persistence, identity, folder administration, copies/proposals/history, release automation, Azure infrastructure, backup/restore and production acceptance remain outstanding. No claim of verified corporate authorization, recovery targets or automatic deployment is made by this record.

## Where the code lives

- `server/managed/`
- `schema/managed-api.v1.json`
- `scripts/build-managed.mjs`, `scripts/migrate-managed.mjs`, `scripts/smoke-managed-image.mjs`

## Delivered increments

The v1 close-out on 2026-10-10 retired DG-57, DG-60, DG-65, DG-71, DG-73, DG-75, DG-76 and DG-82; each is recorded below with its gaps. Their live Azure and organization Entra acceptance is the pilot item DG-123, and permanent purge is DG-125. DG-56, DG-72, DG-74 and DG-77 are still in progress; further completed items are recorded here with the complete-roadmap command.

### DG-100 — Browser editing of managed diagrams

Completed 2026-10-11. Roadmap item: [DG-100](/Roadmap/completed/DG-100-browser-editing-of-managed/item.md).

**Shipped:** Hosted documents can be edited in the browser: Edit opens the YAML editor beside the live picture; each settled change autosaves as a new revision under If-Match; a conflict with another tab or person shows a banner that keeps the text and offers Compare, Keep mine and Use theirs; broken YAML in a shared diagram is not sent; Submit for approval proposes the edit. In main since 2026-10-05 and covered by every hosted browser walk since (step 3a).

**Planned vs delivered:** The final owner-review milestone closed by owner decision 2026-10-11 to retire the item as built; live pilot observations moved to DG-123 (pilot acceptance).

**Known gaps:** Not observed on the live Azure server with Entra sign-in; recorded under DG-123.; As observed on 2026-10-05, the review page's exact diff showed every line replaced (server exactDiff, DG-77), not caused by this item.

**Where the code lives:**

- `src/managed/editing/`

### DG-102 — Local Docker Desktop deployment of hosted Atlas without sign-in

Completed 2026-10-10. Roadmap item: [DG-102](/Roadmap/completed/DG-102-local-docker-desktop-deployment/item.md).

**Shipped:** Hosted Atlas runs on Docker Desktop without sign-in as a local stack (972b94cd, 92ebdefb); a real Docker Desktop run met the acceptance; pnpm check green 2026-10-10 on hosted-parity (3029 pass, 0 fail)

**Planned vs delivered:** A parallel 'up --build' crashed Docker Desktop; building the images one at a time is the documented fallback; The 'starts empty' and 'no git backup' decisions were reversed after delivery by DG-104 and DG-106; Since the 2026-10-10 retirement of file mode this stack is one of three hosted entry points, beside the developer run with test sign-in and Azure

**Known gaps:** None.

**Where the code lives:**

- `infra/local/`

### DG-103 — Catalog, starters, templates and components in hosted Atlas

Completed 2026-10-10. Roadmap item: [DG-103](/Roadmap/completed/DG-103-catalog-starters-templates-and/item.md).

**Shipped:** Hosted Atlas ships the release catalog, built-in catalog selections, starters and diagram format 2 in the managed engine (c7be8f1f), and a read-only catalog in the hosted sidebar and entry pages (094333c1); pnpm check green 2026-10-10 on hosted-parity (3029 pass, 0 fail)

**Planned vs delivered:** The release-only catalog was replaced on 2026-10-07 by DG-108's editable database catalog, which also mounted the catalog API routes; 'Workspace stays out of the Azure image' and 'no seeding on Azure' were overruled by DG-109 (starter content in the runtime image, 98e95428)

**Known gaps:** Catalog ref suggestions in the hosted Monaco editor were never verified in a browser

**Where the code lives:**

- `server/managed/`
- `src/catalog/`

### DG-104 — Seed catalog and workspace content into a fresh local stack

Completed 2026-10-10. Roadmap item: [DG-104](/Roadmap/completed/DG-104-seed-catalog-and-workspace/item.md).

**Shipped:** A fresh local stack is seeded with catalog and workspace content (c7be8f1f); pnpm check green 2026-10-10 on hosted-parity (3029 pass, 0 fail)

**Planned vs delivered:** The seed script was replaced by the shared server/managed/starter-seed.mjs (98e95428, DG-109), and the local-only scope was overruled by DG-109's starter content on every server

**Known gaps:** 'A copy of a template opens as the owner's draft' moved to DG-109 steps 1 and 3

**Where the code lives:**

- `server/managed/starter-seed.mjs`

### DG-105 — Check for updates and approve updating the local stack from Settings

Completed 2026-10-10. Roadmap item: [DG-105](/Roadmap/completed/DG-105-check-for-updates-and/item.md).

**Shipped:** Settings in the local Docker stack checks GitHub for a newer stable release and updates the stack after approval, with recovery (e8932a21, docs/local-operations.md); pnpm check green 2026-10-10 on hosted-parity (3029 pass, 0 fail)

**Planned vs delivered:** Closed as delivered by owner decision on 2026-10-10: after file mode was retired the owner runs hosted Atlas without Docker, so the Docker-only real run no longer gates anything

**Known gaps:** The real release-to-release update and the failed-update run were never performed: no stable release tag exists (docs/findings/2026-10-08-local-operations.md); the updater refuses releases that change the database schema

**Where the code lives:**

- `infra/local/operations/`

### DG-106 — Git backup configured in Settings with a GitHub token

Completed 2026-10-10. Roadmap item: [DG-106](/Roadmap/completed/DG-106-git-backup-configured-in/item.md).

**Shipped:** Settings in the local Docker stack configures a nightly git backup over HTTPS with a GitHub token, including catalog sources; a live backup commit with 42 YAML files was observed (e8932a21, docs/findings/2026-10-08-local-operations.md); pnpm check green 2026-10-10 on hosted-parity (3029 pass, 0 fail)

**Planned vs delivered:** Closed as delivered by owner decision on 2026-10-10 (Docker stack is no longer the owner's daily run)

**Known gaps:** The 'unchanged night without a commit' and 'changed diagram with a commit' runs were never observed; the developer run does not start the operations gateway

**Where the code lives:**

- `infra/local/operations/backup.mjs`

### DG-107 — Hosted UI parity with local mode

Completed 2026-10-10. Roadmap item: [DG-107](/Roadmap/completed/DG-107-hosted-ui-parity-with/item.md).

**Shipped:** Hosted documents open in the shared document workspace with Edit/Done and the shared Create dialog (f265fe26, merge f47e44c7, 115367ac); the hosted e2e proof passed 117/117 at the time; pnpm check green 2026-10-10 on hosted-parity (3029 pass, 0 fail)

**Planned vs delivered:** Owner review moved from the Docker Desktop stack to the hosted debug run; the code was merged before that review; Local-only actions it listed as 'not offered' (Import YAML, share link, Promote lens, open component, documentation reader) were later ported by DG-111 and DG-110

**Known gaps:** The remaining parity goal continues in DG-111 and DG-113

**Where the code lives:**

- `src/shell/document-workspace.tsx`
- `src/state/managed-path.ts`

### DG-108 — Editable database catalog in hosted Atlas

Completed 2026-10-10. Roadmap item: [DG-108](/Roadmap/completed/DG-108-editable-database-catalog-in/item.md).

**Shipped:** Hosted Atlas keeps an editable catalog in PostgreSQL (migration 012, server/managed/routes/catalog.mjs, 27a39fbe); the catalog is part of the git backup; pnpm check green 2026-10-10 on hosted-parity (3029 pass, 0 fail)

**Planned vs delivered:** Delivered as planned.

**Known gaps:** The sidebar 'Create Templates/Components folder' action sends a root without owners and gets a 400 (logged in DG-109); needs its own fix; schema/managed-api.v1.json still marks the implemented catalog routes as target-only in the local-operation list (contract drift)

**Where the code lives:**

- `server/catalog-core.mjs`
- `server/managed/routes/catalog.mjs`

### DG-124 — Live event feed with event-time visibility

Completed 2026-11-24. Roadmap item: [DG-124](/Roadmap/completed/DG-124-live-event-feed/item.md).

**Shipped:** Nothing new for this item: the live change stream and its per-type filters shipped in DG-338 (stream mounted, off in production until the owner switches it on) and DG-339 (event time for pre-grant events), which the owner accepted as covering the item.

**Planned vs delivered:** Closed by owner decision on 2026-11-24 as covered by DG-338 and DG-339, not built as planned; milestones stay unticked on purpose. docs/managed-policy.md now says the per-row revision is not planned.

**Known gaps:** No migration records the revision and visibility state on each outbox row; events are judged against the reader's current access, which never widens what a reader who lost access receives.

**Where the code lives:**

- `docs/managed-policy.md`

### DG-126 — Public area, fixed Personal folders and the in-place deployment upgrade

Completed 2026-10-11. Roadmap item: [DG-126](/Roadmap/completed/DG-126-public-area-personal-folders/item.md).

**Shipped:** Every tenant has one Public area with five fixed folders (Diagrams, Components, Templates, Examples, Catalog) that nobody can rename, move or delete; administrators act as its folder owners and everyone signed in reads it. Every Personal area has permanent Diagrams and Components folders, and documents left at the Personal root move into them by kind on the next visit. Shared lists only folders a person was invited to. GET /api/v1/public is in the contract. Merged into main 2026-10-11 as f3cec2c9 (schema 19).

**Planned vs delivered:** The move of root-level Personal documents by kind was built with DG-127 inside ensurePersonalArea (owner decision 2026-10-11).; The in-place Docker Desktop upgrade (plan task A7) is dropped by owner decision 2026-10-11 because Atlas is live on Azure; the runbook stays in docs/local-operations.md.

**Known gaps:** The owner's Docker Desktop stack was not upgraded and stays at schema 18.; Review follow-ups not built: adoption keeps a legacy root's restricted descendants unchanged; the first GET /api/v1/personal during read-only grace answers 503; folder.manage on a fixed Personal child reaches the database guard (400) instead of a policy refusal.

**Where the code lives:**

- `server/managed/migrations/019-areas.sql`
- `server/managed/folder-services.mjs`
- `server/managed/policy.mjs`
- `src/managed/areas.ts`

### DG-127 — Sidebar and Home organised by Personal, Shared and Public

Completed 2026-10-11. Roadmap item: [DG-127](/Roadmap/completed/DG-127-sidebar-personal-shared-public/item.md).

**Shipped:** The hosted sidebar reads Home, search, Personal, Shared with me, Public, then Reviews and Trash in a final section above the account; Recent is gone from the sidebar and the collection list. Library rows and Home read the Public and Personal fixed folders by slot, not by folder name. New diagram, Import and Promote default to Personal/Diagrams and New component to Personal/Components; only administrators see create actions inside Public. Merged into main 2026-10-11 (d3f4fe0c, baseline 45fbecb3); hosted browser walk 404 of 404.

**Planned vs delivered:** A reader's create under Public is refused with 404 not-found, not the 403 the plan named, so Public's existence stays hidden for writes.; Make a copy still lands at the Personal root; the next visit moves it by kind.; The root-level move by kind for DG-126 was built here, inside ensurePersonalArea (owner decision 2026-10-11).

**Known gaps:** scripts/tests/settings-browser.mjs mocks the managed API without /api/v1/public and still expects the old move legend; not updated or run.; Home's Add starter content hint still describes the folders as owned by the administrator, while they are adopted under Public; wording follow-up.

**Where the code lives:**

- `src/shell/rail-nav.tsx`
- `src/managed/navigation.tsx`
- `src/managed/library-collections.ts`
- `src/managed/areas.ts`
- `server/managed/folder-services.mjs`

### DG-128 — Propose a new document into a Public folder through Review

Completed 2026-10-11. Roadmap item: [DG-128](/Roadmap/completed/DG-128-publish-into-public-folders/item.md).

**Shipped:** A person proposes a Personal diagram or component into a Public folder with Publish to Public… (File menu, folders of the matching kind only); Review and To review show the destination; an administrator's approval creates the Public document with revision 1 and publication 1 and links the Personal original to it (published_as) in one transaction, so the original's next Submit for approval goes to the Public document. Hosted MCP proposal_submit takes targetFolderId and workspace_tree reports proposal kinds. Merged into main 2026-10-11 (c6656d8c, migration 021, schema 21); hosted browser walk 472 of 472.

**Planned vs delivered:** No copy origin as the plan named: the Public document is an ordinary shared document and the original carries published_as, written once.; target_folder_id has no foreign key: a proposal whose folder is gone, moved out of Public or into Public/Catalog is refused at approval with 400 and stays withdrawable by its author.; Migration 021 (schema 21), because DG-130 took 020.

**Known gaps:** Catalog entries cannot be proposed into Public/Catalog until DG-129.; Folder proposals have no reconcile; a stale one is withdrawn and submitted again.

**Where the code lives:**

- `server/managed/migrations/021-folder-proposals.sql`
- `server/managed/review-services.mjs`
- `server/managed/policy.mjs`
- `server/managed/mcp/tools.mjs`
- `src/managed/move-dialog.tsx`
- `src/managed/document-chrome.tsx`

### DG-129 — Public and Personal catalog as governed catalog-entry documents

Completed 2026-10-26. Roadmap item: [DG-129](/Roadmap/completed/DG-129-catalog-as-governed-documents/item.md).

**Shipped:** Public/Catalog holds the published catalog entries and the hosted catalog tables are their projection; people create and clone catalog files in Personal/Catalog and propose them through Review; administrators write Public/Catalog directly; catalog screens and MCP tools show the Public catalog plus the caller's own entries (migration 022, built 2026-10-12, in main).

**Planned vs delivered:** Accepted as built by owner decision 2026-10-26, without a new test: the last milestone (a test that publishing a diagram which uses an own unapproved catalog entry is refused, and that a reader without access sees the entry as missing) was not written. The refusal is built (review-services.mjs, dependency-unpublished); only its wording is tested.; A catalog entry never moves into or out of the Public area, and the hosted conversion runs over several administrator visits rather than in one step (recorded in the item log, 2026-10-12).

**Known gaps:** No test drives the owner-decision-3 refusal end to end or the missing-entry view for a reader without access; no test reads catalog documentation in the Mine scope.

**Where the code lives:**

- `server/managed/`

### DG-130 — Administrator invitations and user administration

Completed 2026-10-11. Roadmap item: [DG-130](/Roadmap/completed/DG-130-admin-invitations/item.md).

**Shipped:** Settings → Administration → Users gains Invite colleague: an administrator searches the directory, invites a colleague, copies the invitation message or sends it as an email from their own mailbox, and can cancel it. An invitation admits an enabled member of the organization tenant who is outside every eligibility group; cancelling it ends their sessions and API keys at once. Guests, disabled accounts and other tenants cannot be invited or admitted; non-administrators get 404 on every new route. Merged into main 2026-10-11 (2e91dc61, 8948be47, f184e9c3; migration 020); hosted browser walk 416 of 416 including step 23.

**Planned vs delivered:** The invitation email is sent with the delegated Graph permission Mail.Send, asked on first use, superseding the original no-email decision (owner decision 2026-10-11).; Directory reads use delegated access (the requester's own token) and a browser session reuses its last directory check for up to 10 minutes (owner decisions 2026-10-11).

**Known gaps:** Live Entra sign-in with an invitation and the Mail.Send consent are not proven; moved to DG-123 (pilot acceptance).; The orphaned-folders list still judges owners by stored evidence, so it can list a folder whose owner was invited again (owner decision 2026-10-11).

**Where the code lives:**

- `server/managed/admin-services.mjs`
- `server/managed/routes/admin.mjs`
- `server/managed/directory.mjs`
- `server/managed/invitation-email.mjs`
- `server/managed/migrations/020-invitations.sql`

### DG-131 — Reference review when importing YAML

Completed 2026-10-11. Roadmap item: [DG-131](/Roadmap/completed/DG-131-import-reference-review/item.md).

**Shipped:** Folder menus offer Import YAML… directly under New diagram/component/template… wherever creating is allowed (every Personal folder and the Personal heading, Shared folders that allow creating, Public folders for administrators); several files at once, each its own document (a component inside a Components folder), nothing opens, and toasts give the count and the failures. Before anything is created, the browser checks every ref, protocolRef and component.catalog of every file: published ws/ references that resolve are pinned automatically, and broken ones are listed once for the whole import in one Review references dialog, where the person picks a file of the import, a catalog entry or a published diagram or component (the checker's close match pre-selected) or leaves Remove link. Picks are written at the reference's own position, every other byte unchanged, and sent with their pins. Files imported together link to each other by file name: the linked-to file is created first and the linking file pins its first revision; circular links go to the review; a file linking to a file that was refused or could not be read is not created. The File menu's Import YAML… uses the same review. Branch wp/folder-import (09ce9960, 91fead0c, 3c420724, acdb5fd4, 896c149f, 1ead6561); unit and render tests 34 of 34, pnpm check 3658 tests with 0 failures, hosted browser walk 506 of 506 including step 21f.

**Planned vs delivered:** No product deviation from the item. The hosted browser walk waits for the folder menu to close before it uses the review, because automation picks files instantly and the closing menu can take focus back within about 200 ms; a person choosing files in the system dialog does not reach that.

**Known gaps:** The import on the live Azure server is not proven; moved to DG-123 (pilot acceptance).; Remove link, or a catalog pick, on a missing diagram reference whose inner nodes are used by connections (web.basket -> pay) leaves the file invalid: it is refused after Import with the checker's own reason, and the review does not warn first. What Remove link should do to such connections is open.; A ref whose value sits on the line after a comment fails its file with the wrong reason (shared through a YAML anchor).; A file the browser check passes but the server refuses (catalog drift between browser and server) still shows Content failed validation.; server diagnostics are out of scope.; The review is not mounted on the published view route, which offers no import; that saving a linking document keeps its revision pin is shown by reading the save code, not by a test; the dialog was captured at 390 px and in the light theme, not in the dark theme at full width.

**Where the code lives:**

- `src/managed/import-yaml.ts`
- `src/managed/import-scan.ts`
- `src/managed/import-rewrite.ts`
- `src/managed/import-review-model.ts`
- `src/managed/import-review-store.ts`
- `src/managed/import-review.tsx`
- `src/managed/navigation.tsx`

### DG-132 — Warn before a move locks people out of diagrams

Completed 2026-10-27. Roadmap item: [DG-132](/Roadmap/completed/DG-132-warn-before-move-locks-out/item.md).

**Shipped:** A move or a narrower folder access list that would lock readers out of diagrams using a moved part now warns with one fixed sentence and needs an 'I understand' acknowledgement (5aba652c): the move preview and a new grants preview return only locksOutDiagramUsers; the move commit and setFolderGrants decide again in their transaction and refuse with 409 conflict unless acknowledgeLockout is true; diagram_move and folder_access_set take the same flag. Groups warn when unsure. Evidence: pnpm gate --full green (stamp ef276e6a), DB managed-move-lockout 8/8 with fail proofs, walk slice lockoutWarningWalk, accessDialogWalk, folderAccessWalk, remoteMoveWalk green.

**Planned vs delivered:** Coverage is decided per grant principal; since the server stores no group memberships, a group dropped by the change counts as a lockout (owner decision 2026-10-27, warn when unsure).; The refusal reuses 409 conflict with the warning sentence, no new error code; folder_access_set has no preview step and its refusal is the warning.; The lockout is not in the move preview's proof digest; the commit decides again in its own transaction.

**Known gaps:** Markdown documents and image targets that embed a part are not checked (owner decision 2026-10-27: not now); follow-up DG-269.; Public-area administrators, who read Public without a grant, are not modelled as readers.

**Where the code lives:**

- `server/managed/move-lockout.mjs`
- `server/managed/`
- `src/managed/`

### DG-133 — Sharing email and branded Atlas emails

Completed 2026-10-14. Roadmap item: [DG-133](/Roadmap/completed/DG-133-sharing-email/item.md).

**Shipped:** Sharing email: every person a saved folder share adds is emailed from the sharer's own mailbox through delegated Microsoft Graph Mail.Send, with consent asked once; groups, everyone signed in, role changes and removals get none; each person is reported emailed or not emailed; one branded renderer, bright and dark with the organization logo, for invitation and sharing emails; POST /api/v1/folders/{folderId}/grants/email in the contract with audit; hosted browser walk checks the request and notice.

**Planned vs delivered:** AI clients sharing through MCP send no sharing email (owner decision 2026-10-11).

**Known gaps:** Real delivery through Microsoft Graph Mail.Send and its one-time consent in the corporate tenant are live checks moved to DG-123.

**Where the code lives:**

- `server/managed/atlas-email.mjs`
- `src/managed/share-email.ts`

### DG-134 — One access dialog and folder co-owners inside Public

Completed 2026-10-12. Roadmap item: [DG-134](/Roadmap/completed/DG-134-access-dialog-public-co-owners/item.md).

**Shipped:** One fixed-size Access dialog replaces the Access and Share dialogs for Personal, Shared and Public folders: owners search colleagues by name, add them with a role, change roles and remove them; it stays read-only for people who do not own the folder. Inside Public, a person made co-owner of an ordinary folder manages that folder and everything below it (edit, approve proposals into it, create subfolders, add or remove its people) and nothing else; the Public root and its five fixed folders stay administrator-only, and only the Co-owner role can be granted inside Public.

**Planned vs delivered:** Adding a person by directory ID appears only where name search is unavailable.; The owner chose to finish without a run of the whole hosted browser walk (2026-10-12); the co-owner walk passed with the other Public walks (46 of 46) before main's catalog work (DG-129) was merged in.; The sharing-email database test (DG-133) now grants a co-owner inside Public, since a contributor grant there is refused.

**Known gaps:** Co-owners on the Public root and its fixed folders, contributors and groups inside Public, and owner names shown to readers are out of scope by owner decision.; The settings-browser check of the employee Access dialog cannot run: that section already fails on main with stale mocks.; Database suites after hosted MCP (db-roles, backup, local-seed, starter-content, component-source, components, shutdown) and the full hosted browser walk run once on main after all open branches merge (owner request 2026-10-12). The personal-areas and hosted MCP database suites fail on main itself after DG-129 (the new Personal Catalog folder and Public/Catalog proposal kinds are not expected by those tests).

**Where the code lives:**

- `server/managed/`
- `src/managed/`

### DG-136 — Asset-kind spine and the Document kind

Completed 2026-10-15. Roadmap item: [DG-136](/Roadmap/completed/DG-136-asset-kind-spine-document/item.md).

**Shipped:** A fourth asset kind, the Markdown document (kind doc), next to diagrams. The server reads one asset-kind registry for content inspection, size limits, export, backup and folder sorting; migration 024 adds doc to the stored-kind checks (schema 24) and the contract and client guards accept it. Documents live in Personal and Public Diagrams, Public Templates and Examples and any Shared folder, and are refused in Components and Catalog. The document page shows the Markdown source beside a live safe preview, autosaves revisions and gives readers the preview only; its top bar, wording, unsaved-changes warning and proposal review are a document's. The create dialog has a Document step, history previews documents as rendered Markdown and compares them as exact text. MCP lists and reads documents and refuses every change to one until DG-144. The hosted browser proof's document walk (Step 21g) passed in full inside the full walk on main 6ee67653 (2026-10-15): 581 of 583 checks passed with no uncaught page error on any page.

**Planned vs delivered:** MCP's read-only guard fails closed: a tool runs only when the read succeeds or answers not-found, so an approver who cannot read a Public first-publication draft cannot approve it through MCP while the review read reports capacity exceeded (the web app is unaffected; diagrams behave the same way).; Retired by owner decision (2026-10-15) without a fully green full walk: the two failed checks were the end-of-run 5xx sweep in the owner-transfer and invite walks, not the document walk.

**Known gaps:** After typing in a document whose text has mixed line endings, the editor's single line ending is saved.; A refused shared save shows no line position, because the client error drops the server's diagnostics.; The page's use of the listed kind and the Markdown editor binding are checked against source text, not by rendering the page.; Under load the hosted server can answer 503 service-unavailable when a transaction waits about 2 s for the policy row lock (PostgreSQL 55P03 at stage policy-lock, behind slow library listings or a policy change); the full walk's 5xx sweep fails on it even when the walk's retry then succeeds. Seen on POST /api/v1/folders and GET /api/v1/personal on main 6ee67653; not caused by DG-136.

**Where the code lives:**

- Not recorded.

### DG-137 — Document references and follow-publication resolution

Completed 2026-10-16. Roadmap item: [DG-137](/Roadmap/completed/DG-137-document-references-resolution/item.md).

**Shipped:** Documents reference other assets. Directives with ws/ and catalog/ references and step, node, section and part fragments are parsed with positioned diagnostics, headings carry stable ids, and story steps gain an id key in the dialect. Migration 025 lets documents pin (pin kind doc, schema 25): the server derives a document's pins from its references on every create, save, restore and import, treats them as followed references rather than closure, and refuses approval while a part is still a draft. A follow-publication resolver answers, for a revision (live, or exactly its pins) and for a publication (live, or as approved), each embed's status: published, draft (only for someone who may author the part), restricted (identical to unknown), withdrawn, cycle, too deep or over budget; a part whose policy facts fail is a 503. Saves in the hosted diagram and document editors and MCP diagram writes give id-less story steps and headings ids that avoid the ids the head already has; in the text editor those ids join the person's undo step, and a reference to an id-less step gets the fix-it diagnostic. The document preview draws each embed as a status placeholder without showing heading ids, and a published document offers the as-approved view with the number of parts changed since approval. Evidence: full DB run 474 of 474 on e06449e2; walk Step 21i (documentReferencesWalk) passed in slice runs (118 of 118, and inside DG-138's 113 of 113); pnpm check 4243 pass, 0 fail on 7b8ce372; MCP suite 25 of 25. The full hosted browser walk on main c688cf3a on 2026-10-16 passed 718 of 722 checks: every document step (21g to 21l) passed with no page errors, and the four failures were the end-of-run 5xx sweep catching policy-lock 503s (PostgreSQL 55P03; three POST /api/v1/folders, one GET /api/v1/personal); every feature check after them passed.

**Planned vs delivered:** Owner decision 2026-10-15: ids a save adds join the person's undo step in the text editor, and an id typed past is moved back to the end of its heading, in safe cases only.; Owner decision 2026-10-15: undo on the diagram canvas following the same rule moved to the follow-up DG-149 (canvas undo for save-time ids).; Owner decision 2026-10-15: the slice run's GET /api/v1/personal 503 policy-lock timeouts were accepted as a known gap, with no re-run before the merge to main.; A part whose policy facts fail answers 503 service-unavailable on the references routes (review finding, commit da396cd3); save-time derivation and approval still read such a part as unreadable.; 2026-10-16 fixes on main: a new save-time id never repeats one the head has (commit 623f917f), and MCP saves reserve the replaced revision's step ids (commit 7d4f59c8).; Stored reference diagnostics read back with a generic message per severity, so fix-it texts appear only in a refused save; an operator import always applies the shared-document private-draft rule (assumptions, step 3a).; Retired together with DG-140, DG-138, DG-143 and DG-139 after the one full hosted walk on main c688cf3a; the owner accepted its four policy-lock 503 sweep failures and asked for the fix to be planned as DG-152 (owner decisions 2026-10-16).

**Known gaps:** Under load the hosted server can answer 503 service-unavailable when a transaction waits about 2 s for the policy row lock (PostgreSQL 55P03 at stage policy-lock); the full walk's 5xx sweep can fail on it, as it did four times on main c688cf3a (owner accepted 2026-10-15 and 2026-10-16; fix planned as DG-152).; Undo on the diagram canvas still records a save's added step ids as their own step; follow-up DG-149.; A part probe spends the shared read budget, so an author who knows a part's id can tell an existing unreadable part from an unknown one by 429 versus 200 (accepted limit).; A history import locks pinned documents in two sorted batches; a resulting deadlock surfaces as the retryable transaction-retry-required.; Restore and import have no save-time read-budget hook; the shared-save refusal is tested for ref-cycle only; the test that a kept pin survives a concurrent trash may not prove its claim.; MCP refused-save diagnostics can shift by one line per added id, and MCP does not give a lost id back to its step.; A heading whose text after a moved id ends in a closing brace can leave the cursor after the id; after an undo, repeated headings and identical steps get fresh ids; typing right after a save that wrote ids starts a new undo step.; Lists and block quotes hold no directives (a documented departure from remark-directive).

**Where the code lives:**

- `server/managed/migrations/025-document-references.sql`
- `server/managed/document-references.mjs`
- `server/managed/document-pins.mjs`
- `server/managed/document-resolution.mjs`
- `server/managed/routes/mcp.mjs`
- `src/spec/dialect/story-step-ids.ts`
- `src/managed/editing/managed-editing.ts`
- `src/managed/editing/editor-write-back.ts`
- `src/managed/document-embeds.ts`
- `src/managed/document-embeds-extension.tsx`
- `src/managed/use-document-references.ts`
- `src/managed/document-heading-ids-extension.ts`

### DG-138 — Document figures, story figures and cards

Completed 2026-10-16. Roadmap item: [DG-138](/Roadmap/completed/DG-138-document-figures-and-cards/item.md).

**Shipped:** A document's embeds draw as figures. A diagram embed of a published, draft or withdrawn part becomes an image rendered in the browser, lazily near the viewport, one at a time and cached, with a caption and an Open in Atlas link; lens=visual draws the visual lens through a read-only visual canvas. A story step embed draws a figure cropped to the step's targets with its highlight and callouts and the rest dimmed, then the step's title and text; a story embed without a step draws every step as a chapter. Element and catalog embeds show cards, a documentation include shows the diagram's documentation as safe Markdown under the current heading, and internal blocks and embeds carry an Internal mark. Architecture nodes and zones accept audience internal or customer in the dialect; a customer figure omits internal elements with their flows, notes, callouts, step targets and emptied zones and is laid out again. A container embed overrides one source text of its part: migration 026 (revision_override_bases, schema 26) records each override's body hash, source hash and basis revision, and the references routes report sourceChanged, which the preview shows as the note 'Source changed since your override' with the text then and now. Evidence: walk Step 21j (documentFiguresWalk) 34 of 34 and the integration slice 113 of 113, no page errors; full DB run 475 of 475; pnpm check 4241 pass, 0 fail on 01457a09; a 30-figure document measured first figure median about 1.0 s and all figures median 8.8 s. The full hosted browser walk on main c688cf3a on 2026-10-16 passed 718 of 722 checks: every document step (21g to 21l) passed with no page errors, and the four failures were the end-of-run 5xx sweep catching policy-lock 503s (PostgreSQL 55P03; three POST /api/v1/folders, one GET /api/v1/personal); every feature check after them passed.

**Planned vs delivered:** Migration renumbered from 027 to 026 on main because DG-138 reached main before DG-143; its content is unchanged.; Owner decision 2026-10-16: text in kept fields (a title, a description, a step's text) that names an internal element stays as the author wrote it in the customer view (omission, not redaction).; Step 9, a pilot presales user confirming figure fidelity and the override note's wording on a real solution design, moved to DG-123 (owner decision 2026-10-11: live-only steps move there).; The figure cost was measured in a scratch run outside the repository and recorded in the log, not asserted by a test.; Retired together with DG-140, DG-137, DG-143 and DG-139 after the one full hosted walk on main c688cf3a; the owner accepted its four policy-lock 503 sweep failures and asked for the fix to be planned as DG-152 (owner decisions 2026-10-16).

**Known gaps:** Under load the hosted server can answer 503 service-unavailable when a transaction waits about 2 s for the policy row lock (PostgreSQL 55P03 at stage policy-lock); the full walk's 5xx sweep can fail on it, as it did four times on main c688cf3a (owner accepted 2026-10-15 and 2026-10-16; fix planned as DG-152).; Drawing a figure stalls the main thread for 0.1 to 0.27 s once per figure (recorded, not fixed).; No screen requests customer figures yet; DG-141 applies them to exports. A customer chapter of a story the author did not write is refused once anything is removed, and component.extensionPoints is not read by the omission.; An internal list, table or quote that a closing line follows directly can draw outside its mark; closing lines of guidance and unknown outer containers show as text; inline raw HTML in documentation renders as a separate block.; The open link opens the part's current version at the pinned step number; failed part reads are not retried.; Crops of process, tree and sequence steps and of a step inside a collapsed zone are unit-tested only, not seen in a browser.; Overrides of qualified inner elements and of catalog entries are never flagged as source changed.

**Where the code lives:**

- `server/managed/migrations/026-document-override-bases.sql`
- `server/managed/document-overrides.mjs`
- `src/spec/override-source.ts`
- `src/managed/figures/`
- `src/visual/visual-live-canvas.tsx`
- `src/viewer/customer-omission.ts`
- `src/managed/document-embeds-extension.tsx`

### DG-139 — Document authoring aids and attached images

Completed 2026-10-16. Roadmap item: [DG-139](/Roadmap/completed/DG-139-document-authoring-aids/item.md).

**Shipped:** Authors insert references without typing ids. The document source editor gains Atlas slash commands (diagram, story step, whole story, element, catalog entry, section of a document, diagram documentation, internal block and image) and an @ and [[ picker over the existing search and list reads, with fragment completion for step, section and node, inserting directives with resolved ws/ references; autosave waits while the picker is open. Resolved titles show beside ids in the source, and a restricted reference shows no title. An embed inspector in the document side panel shows the directive at the cursor with its target, lens, a step picker with thumbnails, override state and Open source; choosing a step rewrites only the step attribute and one undo reverts it. Images can be uploaded or pasted: the server sniffs the bytes and accepts PNG, JPEG, WebP and safe SVG up to 16 MiB, stages them for the document, links them to the revision from asset: image references on save, copy and restore, and serves them only to readers of that revision, proposal or publication with nosniff, a restrictive content security policy and private caching. Migration 028 (schema 28) keeps the staging records and the bytes in the database behind a byte-store interface. A sanitisation review of the preview pipeline added a hostile-document corpus test and a nesting depth limit. Evidence: walk Step 21k (documentAuthoringWalk) passed in slice o-2 (138 of 139; only the accepted policy-lock 5xx sweep failed); full DB run 549 of 549 in 54 suites; pnpm check 4467 pass, 0 fail on 87d3dd83. The full hosted browser walk on main c688cf3a on 2026-10-16 passed 718 of 722 checks: every document step (21g to 21l) passed with no page errors, and the four failures were the end-of-run 5xx sweep catching policy-lock 503s (PostgreSQL 55P03; three POST /api/v1/folders, one GET /api/v1/personal); every feature check after them passed.

**Planned vs delivered:** Owner decisions 2026-10-15: image bytes are stored in the database behind a byte-store interface (no Blob Storage work), and the embed inspector is a section in the document side panel.; Autosave waits while the reference picker is open and saves once when it closes (orchestrator decision, finding C); explicit saves still go.; An upload now holds autosave so it cannot end in a 412 or 409 (review fix d1582eec).; Sanitisation finding F1 (deep nesting made the renderer throw) is fixed with a depth limit of 100; findings F2 to F7 are recorded, not fixed.; Image housekeeping (backup, clean-up of unlinked uploads, read limits, Cmd/Ctrl+S during an upload) moved to the follow-up DG-151.; Retired together with DG-140, DG-137, DG-138 and DG-143 after the one full hosted walk on main c688cf3a; the owner accepted its four policy-lock 503 sweep failures and asked for the fix to be planned as DG-152 (owner decisions 2026-10-16).

**Known gaps:** Under load the hosted server can answer 503 service-unavailable when a transaction waits about 2 s for the policy row lock (PostgreSQL 55P03 at stage policy-lock); the full walk's 5xx sweep can fail on it, as it did four times on main c688cf3a (owner accepted 2026-10-15 and 2026-10-16; fix planned as DG-152).; Follow-up DG-151 (attached image housekeeping): image bytes are not in the nightly backup; uploads no document links are never cleaned up; the content request buffers the whole image with no per-person limit on concurrent reads; an explicit Cmd/Ctrl+S during an upload can still race it.; Sanitisation findings recorded, not fixed: parse cost grows faster than the text in the Markdown library (F2); HTTPS in capitals gets no new-tab rel (F3); directive attributes and unlabelled text directives never show (F4); a paragraph inside a paragraph and reference-form images draw nothing useful (F5, F6); an entity-encoded asset: address renders an image the server does not record (F7).; No per-person upload quota, no pixel-dimension cap, EXIF and GPS metadata kept; the 15-second request timeout may cut off a 16 MiB upload; SVGs that use style, foreignObject or colons in text attributes are refused.; The image scanner over-matches in indented code and HTML comments and misses an escaped exclamation mark; reference-style images and raw img tags are not linked; images of included documents are not served through the publication or proposal routes.; The autosave hold ends on Escape or blur; a pasted image does not replace a selection; accepting a completion takes two undos to remove (library filterText follow-up); the step picker is not exercised in a browser.; A GET /api/v1/public 500 seen in some slice runs is recorded, not traced.

**Where the code lives:**

- `server/managed/migrations/028-document-asset-uploads.sql`
- `server/managed/asset-validation.mjs`
- `server/managed/asset-services.mjs`
- `server/managed/document-assets.mjs`
- `server/managed/byte-store.mjs`
- `server/managed/repositories/asset-uploads.mjs`
- `server/managed/routes/assets.mjs`
- `src/managed/authoring/`
- `src/managed/document-asset-images-extension.tsx`
- `src/documentation/documentation-markdown.tsx`
- `scripts/tests/document-sanitisation-corpus.test.mjs`

### DG-140 — Document kinds, front matter and templates

Completed 2026-10-16. Roadmap item: [DG-140](/Roadmap/completed/DG-140-document-kinds-and-templates/item.md).

**Shipped:** Documents have kinds. One server registry defines four kinds (solution design, reference architecture, product description, research) with their required front-matter fields, suggested sections with guidance and export style; the document check reports one diagnostic per missing, empty, wrongly typed or out-of-range field and per unknown kind. A solution-design template ships in the image as starter content and is seeded once as a published document in Public/Templates. The Create dialog's Document step shows a Blank card and the four kinds with illustrations; Start from lists the kind's outline and its readable templates, and Create sends the template's published text with the name filled in for {{title}} and no template link. The document page lists unfilled placeholders as fields to fill in (one undo takes back a fill alone) and shows front-matter problems on their lines; the editor preview, reading page and revision preview show a section's guidance only while that section is empty. No migration. Evidence: walk Step 21h (documentTemplateWalk) 27 of 27 in slice runs with no page errors; pnpm check 3977 pass, 0 fail on 1c0f918d; full DB run 434 of 434; image build and smoke test on 42abfd9c with the template in /app/starter-content/templates/. The full hosted browser walk on main c688cf3a on 2026-10-16 passed 718 of 722 checks: every document step (21g to 21l) passed with no page errors, and the four failures were the end-of-run 5xx sweep catching policy-lock 503s (PostgreSQL 55P03; three POST /api/v1/folders, one GET /api/v1/personal); every feature check after them passed.

**Planned vs delivered:** Templates are offered from their published text only, so a document in Public/Templates that was never published is not listed (lead assumption, step 4a).; A template whose header cannot take the name blocks Create and says why, instead of leaving {{title}} in the text (review fix, step 4a).; The renderer extension seam built here (commit ca21ccf8) is shared with DG-137, which cherry-picked it; guidance follows the editor preview's rule on the reading page and in the revision preview too (lead assumption, step 4b).; An unclosed guidance block, or one spanning a heading, reads as ordinary content instead of hiding later sections (coordinator review fix e2461ca5).; Retired together with DG-137, DG-138, DG-143 and DG-139 after the one full hosted walk on main c688cf3a; the owner accepted its four policy-lock 503 sweep failures and asked for the fix to be planned as DG-152 (owner decisions 2026-10-16).

**Known gaps:** Under load the hosted server can answer 503 service-unavailable when a transaction waits about 2 s for the policy row lock (PostgreSQL 55P03 at stage policy-lock); the full walk's 5xx sweep can fail on it, as it did four times on main c688cf3a (owner accepted 2026-10-15 and 2026-10-16; fix planned as DG-152).; An unclosed guidance block in a file whose last line is three or more spaces with no final line break still reads as closed.; A paste right after a field fill staying out of the fill's undo step, and the lazy template load with its cancellation, are covered by code reading and fake-editor tests, not a browser.; Phone width and dark theme were not checked.; The client's code-fence rules duplicate DG-136's body split; parity tests hold them to the server's (accepted).; A server whose starter content is already complete, such as the live server, does not receive the template through the starter seed; the Templates folder owner adds it there. No owner review of the template's wording is recorded.; Seen outside this item: the Create dialog's default folder is the Personal root while create-target names Personal/Diagrams (DG-127).

**Where the code lives:**

- `server/managed/document-kinds.mjs`
- `server/managed/document-inspection.mjs`
- `workspace/templates/solution-design.md`
- `scripts/build-managed.mjs`
- `src/managed/document-kinds.ts`
- `src/managed/document-front-matter.ts`
- `src/managed/document-placeholders.ts`
- `src/managed/document-guidance.ts`
- `src/managed/document-guidance-block.tsx`
- `src/managed/document-fields-panel.tsx`
- `src/managed/document-create-templates.ts`
- `src/home/document-create-start.tsx`
- `src/home/document-kind-illustrations.tsx`

### DG-141 — Branded PDF and flattened Markdown export

Completed 2026-10-17. Roadmap item: [DG-141](/Roadmap/completed/DG-141-document-pdf-and-markdown-export/item.md).

**Shipped:** A document exports as a branded PDF and as a flattened Markdown zip from the document page's Export menu (PDF, Markdown (zip)). The PDF is laid out in the browser by Paged.js 0.4.3 (exact pin, loaded only on export): a cover with only the fields the document's front matter has, a contents page with page numbers, running header and footer, page numbers after the cover, and 'Internal' in the footer of the internal kinds; one shared branded layout. The zip holds one .md built by DG-144's flattening with includes inlined, figures and story steps as PNG and SVG beside it, attached images, and safe names (stored zip writer with CRC-32, no new dependency). A customer-audience export drops every internal container, internal embed, internal figure element and story step, and a bundle part whose whole body is internal; a customer display always draws for the customer. A research bundle exports its parts in reading order under their titles. Before the file is handed over the browser writes an export record (POST /api/v1/documents/{documentId}/export-records, browser session, Origin and CSRF, 404 for unreadable documents and API keys, 409 when the parts changed): migration 029 extends exports with format, audience, view, publication, customer and creation time and adds export_parts with the server's own resolution of every part, immutable rows, creation-transaction sealing with a durable seal table (export_part_seals, as 002) and composite keys; the runtime gets SELECT and INSERT only and operators alone read records (no list in the app).

**Planned vs delivered:** Delivered as planned.

**Known gaps:** No real customer PDF was saved and reviewed in Chrome or Edge; moved to DG-123 (pilot acceptance); Served notices for Paged.js and its helpers are not built; moved to DG-59 (licences listed in docs/findings/2026-10-17-pagedjs-licences.md); Step 11, image assets (DG-145 ws/ references) in exports, waits for DG-145 on main (owner decision 4: follow-up, not blocking); No front matter field names a customer logo yet; the cover draws one only when passed, and no real logo was tested; In a customer bundle export, a part whose only content is a plain include of an internal section, or only an HTML comment, still prints its title; The restricted-parts warning's focus return and its opening after the menu closes are unit-tested only; No per-person rate limit on the export-record POST (no cookie route has one); references are resolved outside the record's write transaction; The readiness seal-coverage query omits export_part_seals, docs/managed-server.md, docs/managed-storage.md and docs/managed-recovery-seals.md do not name it, and the xid-reuse test forges the xid in one cluster rather than through a real dump and restore; No MCP tool for export records and no idempotency key for the record POST

**Where the code lives:**

- `src/managed/document-export`
- `src/io/zip.ts`
- `src/io/export-menu.tsx`
- `server/managed/export-records.mjs`
- `server/managed/export-record-parts.mjs`
- `server/managed/routes/export-records.mjs`
- `server/managed/migrations/029-document-export-records.sql`

### DG-142 — Seamless document and section includes

Completed 2026-10-16. Roadmap item: [DG-142](/Roadmap/completed/DG-142-document-section-includes/item.md).

**Shipped:** A document includes another document or one of its sections seamlessly: headings re-levelled under the heading the include stands under, the included part's figures, cards and images resolved in place for the reader, and a provenance card (source, owner, publication number or Draft, Open) on hover or keyboard focus, hidden in print. Cycles, depth past 3 and budgets show placeholders, and a missing section shows a note. The expansion module and the section rule are ready for the MCP flattened read, the Markdown export and node docs.

**Planned vs delivered:** Owner decision 2026-10-16: the boundary is a line on hover; the passage reads as the document's own text and the margin line and card appear only on hover or keyboard focus.; Added after the security review: a source budget of 4,000,000 bytes of distinct included document text per resolution, so section includes cannot make one read parse many large documents.; The provenance card uses the shared library's Card, Text and ProseLink revealed by the passage's own CSS, because the library's hover card cannot be reached by Tab; no compatibility bridge was needed.

**Known gaps:** Checked in Chromium only: Firefox, Safari, screen readers and high-contrast mode were not tried.

**Where the code lives:**

- `server/managed/document-includes.mjs`
- `server/managed/document-resolution.mjs`
- `src/managed/figures/document-include.tsx`
- `src/managed/figures/include-provenance.tsx`

### DG-143 — Used in, owner notifications and reader change marks

Completed 2026-10-16. Roadmap item: [DG-143](/Roadmap/completed/DG-143-document-change-awareness/item.md).

**Shipped:** Atlas knows where every asset is used. Migration 027 (schema 27) adds the reverse reference index reference_edges, backfilled from every live head and current publication and kept exact in the same transaction as every head or publication change, plus notification_entries and reader_marks. GET /api/v1/documents/{documentId}/used-in lists the live diagrams, components and documents whose draft, publication or both pin an asset and that the viewer may read, paged; a Used in entry in the File menu opens it for every kind, and the hover card shows it for a ws/ target. Document owners get in-app inbox entries when a part they use gets a new publication, moves to the trash, or changes text one of their overrides recorded; entries are checked again on every read, kept to 500 per person, and shown under a bell with an unread badge in the top bar, with mark read and mark all read. Nothing is emailed. Opening a document records the reader's visit (POST /api/v1/documents/{documentId}/visit); on the next visit a changed part's embed carries an Updated marker and the page lists what changed, with compare or open. Evidence: walk Step 21l passed all 19 change-awareness checks in the integration slice (144 of 147; only the accepted policy-lock 5xx sweep failed); full DB run 535 of 535; pnpm check 4290 pass, 0 fail; independent security review PASS. The full hosted browser walk on main c688cf3a on 2026-10-16 passed 718 of 722 checks: every document step (21g to 21l) passed with no page errors, and the four failures were the end-of-run 5xx sweep catching policy-lock 503s (PostgreSQL 55P03; three POST /api/v1/folders, one GET /api/v1/personal); every feature check after them passed.

**Planned vs delivered:** Owner decision 2026-10-15: this item builds the in-app inbox only; email per change, the daily digest and their settings (step 8) moved to the follow-up DG-150.; Owner decision 2026-10-15: the inbox is a bell beside the theme switcher with a popover; no left-rail entry, full page or email settings.; Migration renumbered from 026 to 027 because DG-138 took 026 on main; a database that applied the old 026 must be reset.; Technical defaults set by the orchestrator, not owner policy: Used in is ordered by title; the as-approved view shows Updated from the live answer; the backup role has no access to notification_entries or reader_marks; the inbox fan-out cap moved to DG-150.; The live check of the bell, Used in and the Updated marker after the next release, and the reset of databases that applied the old 026, moved to DG-123 (owner decision 2026-10-11: live-only steps move there).; Retired together with DG-140, DG-137, DG-138 and DG-139 after the one full hosted walk on main c688cf3a; the owner accepted its four policy-lock 503 sweep failures and asked for the fix to be planned as DG-152 (owner decisions 2026-10-16).

**Known gaps:** Under load the hosted server can answer 503 service-unavailable when a transaction waits about 2 s for the policy row lock (PostgreSQL 55P03 at stage policy-lock); the full walk's 5xx sweep can fail on it, as it did four times on main c688cf3a (owner accepted 2026-10-15 and 2026-10-16; fix planned as DG-152).; The inbox fan-out has no recipient cap and runs inside the trash transaction under the policy lock; follow-up DG-150 (change notification email, digest and inbox fan-out limit).; Used in is ordered by the source's current title, so a publication-only reader can infer the relative order of draft titles (never their text).; The as-approved view shows the Updated marker from the live answer.; Reader marks are not backed up, so after a restore every reader's next visit counts as a first visit; two concurrent first visits both answer first; a visit resolved before a concurrent publication reports the change again next time.; The default read budget stops the unread count at about 73, so the badge shows 73+ before it could reach 100.; An override source that changes from B to unreadable and back to B can notify twice; the time approval spends on the override check is not measured.; Untested: catalog-pin exclusion from the index, a possible deadlock in the retention delete under concurrent approvals, and the 503 when the directory is down.; The Updated marker was not checked in dark theme or at phone width; its placement on story, element and documentation embeds is unit-tested only.

**Where the code lives:**

- `server/managed/migrations/027-reference-edges.sql`
- `server/managed/used-in-services.mjs`
- `server/managed/notification-services.mjs`
- `server/managed/reader-marks-services.mjs`
- `server/managed/routes/used-in.mjs`
- `server/managed/routes/inbox.mjs`
- `server/managed/routes/reader-marks.mjs`
- `src/managed/used-in.ts`
- `src/managed/used-in-panel.tsx`
- `src/managed/used-in-card.tsx`
- `src/managed/inbox.ts`
- `src/managed/inbox-button.tsx`
- `src/managed/reader-marks.ts`
- `src/managed/reader-marks-view.tsx`

### DG-144 — Document MCP tools and drafting guidance

Completed 2026-10-16. Roadmap item: [DG-144](/Roadmap/completed/DG-144-document-mcp/item.md).

**Shipped:** Hosted MCP document tools, acting as the person with a personal API key: document_read (the stored Markdown, metadata and reference table resolved as the person), document_read_flattened (one Markdown text with embedded parts and includes as the person may read them; every unreadable, unknown or raced part is one neutral note), reference_search, document_create (blank, from text or from a Public/Templates template), document_write and document_validate (the editor's save and heading-id rules; validate is always a dry run) and template_fields. Rename, move, trash, restore (deleted and from history) and submit for publication accept documents through the same services and checks as their HTTP routes (owner decision 2026-10-16); review, approve, reject, request changes and withdraw of a document proposal stay with a person and are refused over MCP. Document drafting guidance in spec_guide (kind doc), the server instructions, the atlas-diagram skill and docs/managed-mcp.md; the managed API schema lists the seven tools (tool contract 1.8.0). The editor's heading-id save rules moved into a shared server module with a linear code-span finder and a 4096-character bound per heading.

**Planned vs delivered:** Scope widened by owner decision 2026-10-16: besides the seven new tools, MCP renames, moves, trashes, restores and submits documents; approval decisions stay human.

**Known gaps:** Browser coverage is the document walks on Chromium only (190/190 checks); the MCP tools themselves are covered by unit and PostgreSQL tests, not by a real external LLM client.; Trashing a document hides its publication; its open proposals stay submitted but cannot be decided until the document is restored. Moving a document changes its publication's audience and reviewers, as the HTTP route does.; The MCP server instructions are at 19,983 of the 20,000-character cap; the next addition needs room made first.; Follow-ups not done: submitted-kind hardening of the proposal guard; a refusal may name a tool not registered for the session; an over-budget part is fetched once before it is cut; no early ETag check before write preparation; component_replace does not check kind (already on main); lostHeadingIds is quadratic in heading count (editor only, the person's own browser).; Recorded notes below review threshold: the root text of a flattened read is not neutralized (an author can fake a part-unavailable note in their own document); included code fences get a backslash before a leading quoted [; document_validate is a read tool that runs a rolled-back write transaction.

**Where the code lives:**

- `server/managed/mcp/document-tools.mjs`
- `server/managed/mcp/document-write-tools.mjs`
- `server/managed/mcp/document-flatten-tool.mjs`
- `server/managed/document-flatten.mjs`
- `server/managed/document-heading-ids.mjs`
- `server/managed/mcp/document-guide.mjs`
- `server/managed/mcp/documents.mjs`
- `server/managed/mcp/tools.mjs`

### DG-145 — Image asset

Completed 2026-10-17. Roadmap item: [DG-145](/Roadmap/completed/DG-145-image-asset/item.md).

**Shipped:** Image assets (DG-145): a new document kind image (migration 030, schema 30) holds one picture with its title, alt text, caption and credit, edited as text beside the picture. A picture attached to a Markdown document is promoted from the editor side panel's image section into a chosen folder as an Image asset; the document's reference is rewritten to ws/<id>, idempotently, and only from a shared original (a private copy or draft is refused with 409). An Image asset has its own page with preview, history, publication through Review and Used in; documents draw it in the preview and the export record lists it as image parts. Hosted MCP tool contract 1.9.0 reads an Image asset's head and etag for rename, trash and history restore.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** The Markdown zip and the PDF do not write an Image asset's picture yet (the export record lists it), and no browser step or PDF test exports a document that holds one: DG-155.; After a proposal with no target document is approved into Public, references stay on the Personal draft (owner decision 2026-10-17): DG-156.; Replacing an Image asset's picture is not built (owner decision 2026-10-16); no item is allocated unless the owner asks.; History previews and a proposal's Markdown preview draw ws/ images as their alt text, and after a promote the sidebar and folder lists show the new Image asset only once they next load.; history_restore of an Image asset through MCP is tested with unit fakes only; a promote refusal that reaches the dialog shows the generic conflict sentence (the button is hidden for a private copy or draft).; Image parts count toward the 2,000-part export limit (documented); a development database that applied an earlier migration 030 from DG-145's branches fails the checksum and needs pnpm dev:managed:reset --yes.; The live check (promote, caption, approval into Public, Used in, no promote on a private copy) moved to DG-123.

**Where the code lives:**

- `server/managed/image-asset-services.mjs`
- `server/managed/routes/image-assets.mjs`
- `server/managed/migrations/030-image-asset.sql`
- `server/managed/export-record-parts.mjs`
- `src/managed/image-asset-preview.tsx`
- `src/managed/authoring/image-inspector.ts`
- `scripts/integration/managed-image-promote.test.mjs`

### DG-146 — OKF research bundles

Completed 2026-10-16. Roadmap item: [DG-146](/Roadmap/completed/DG-146-okf-research-bundles/item.md).

**Shipped:** OKF research bundles: a research document (front matter kind: research) is one document revision holding a tree of parts (::part{path=notes/...|outputs/...|sources/...} markers, each with its own front matter). Server and editor check the OKF rules (type and status per folder, title, description, tags, timestamp, Citations as warnings; a topic type or status outside the choices is a warning). The bundle is proposed and published as one unit. The bundle page shows a parts list on the right, grouped like folders, each part opening to its chapters; picking a part or chapter changes the address (#part:<path>, #part:<path>/section:<id>), and ws/ links and includes with part= open or draw one part. History and review compare use the same list, marking parts added, removed or changed, with each part's own diff and the whole-text diff. Parts exist only in research documents; in any other document a ::part line is one warning. Hosted browser walk step 21n researchBundleWalk.

**Planned vs delivered:** Parts are recognised by a front-matter line kind: research (a line rule shared by server and browser), not by the parsed YAML; an unusual YAML form of the kind key does not make a research document.

**Known gaps:** Presentation and canvas-only modes show no parts list, so a presented bundle cannot move between parts (no item allocated).; MCP cannot read or write one part, and the flattened MCP read does not know part markers (DG-144 area; no item allocated).; Not checked in a browser: phone width, light and dark themes, a screen reader; Chromium only.

**Where the code lives:**

- `server/managed/research-bundle.mjs`
- `server/managed/document-references.mjs`
- `src/managed/bundle-parts.ts`
- `src/managed/bundle-parts-list.tsx`
- `src/managed/part-diff.ts`

### DG-147 — Diagram node docs linking to document sections

Completed 2026-10-17. Roadmap item: [DG-147](/Roadmap/completed/DG-147-node-docs-to-document-sections/item.md).

**Shipped:** A diagram node's own docs may link to a section of a hosted document (ws/<document id>#section:<heading id>, or #part:<part path>/section:<heading id> in a research document); any other ws/ docs value gets one docs-section-link warning, never an error. In the hosted app the node's card shows one Open linked section action in place of Open docs (also on a document figure's card); its dialog reads nothing until opened, then reads the document as the viewer (the head for someone who may author it, else its current publication), cuts the section with DG-146's part and section reader, keeps an internal mark, and offers Open document, which opens the document scrolled to that heading. Any failed read shows one fixed line, byte for byte the same for an unknown and an unreadable document; a section the document does not hold shows another fixed line. A published standalone HTML diagram shows nothing for a section link: the publisher writes every ws/ docs value as an empty value and the viewer build swaps the action for an adapter that draws nothing. The docs field description and generated schemas name both forms. Browser walk Step 21q covers the flow. Main 0897d9b6; orchestrator gates: pnpm check 4807/0, format, planning, build:managed, the section-link browser check, content-workflows database suite 29/29, document slice 108/108.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** Edit mode, the phone's Preview tab and presenting at a section were not checked in a browser; the live check moved to DG-123.; The research-part link form is covered by component and unit tests only, not by the browser walk.; Document exports (DG-141, not on main yet) were not checked with a section link.; The viewer build's forbidden-module check was not seen stopping a build on a real leak.; In the published viewer an element node whose own docs was a section link falls back to its catalog's web link; the hosted card shows the section action instead.; The docs-section-link warning is given for zones and nodes only.

**Where the code lives:**

- `src/spec/dialect/docs-link.ts`
- `src/managed/document-section-link.tsx`
- `src/managed/section-heading-line.ts`
- `src/viewer/create-snapshot.ts`
- `src/viewer/adapters/document-section-link.ts`

### DG-150 — Change notification email, daily digest and inbox fan-out limit

Completed 2026-12-19. Roadmap item: [DG-150](/Roadmap/completed/DG-150-change-notification-email/item.md).

**Shipped:** A person chooses in Settings › Personal › Notifications (or over MCP) whether changes to parts their documents use also come by email: never (the default), one email per change, or one daily summary; emails carry counts and a link only, from the system sender; inbox and email entries are written after the change commits, capped at 200 recipients per event (S1 d814a194cb, S2 45b356e871, S3 this commit).

**Planned vs delivered:** One three-way choice replaces the two separate per-person settings of RS-10 D23 to D25 (plan decision): per change and daily summary are mutually exclusive.; Without a configured mail sender the choice stays visible but disabled, with the reason; the hosted walk proves that state (its server runs without mail), while the database suite proves sending through a recording transport.

**Known gaps:** Real delivery from a live mail tenant is checked in DG-456 (pilot acceptance), never faked.; Emails name no documents or parts, by design: counts and a link only.

**Where the code lives:**

- `server/managed/notification-services.mjs`
- `server/managed/atlas-email.mjs`
- `src/settings/notifications-section.tsx`

### DG-151 — Attached image housekeeping: backup export, unused uploads and read limits

Completed 2026-11-05. Roadmap item: [DG-151](/Roadmap/completed/DG-151-attached-image-housekeeping/item.md).

**Shipped:** The nightly backup writes every image a live document's head revision links (document-images/, manifest documentImages), image reads stream in 1 MiB chunks under a per-person limit of 4 (500 waiting, 60 s, then 429), and an explicit save waits for an image upload in flight (2ac07a602; gate --full green at 40c2545d and --db all green at 241404a0 on 2026-11-05, walk imageAssetWalk passed).

**Planned vs delivered:** The unused-upload cleanup milestone was dropped by owner decision 2026-11-02: every upload is kept and the immutability triggers and runtime grants are unchanged.; Migration 069 adds exactly one column-level grant to the backup role (SELECT revision_id, asset_id ON revision_assets), owner decision 2026-11-02.

**Known gaps:** The read-limit numbers (4 concurrent, 500 waiting, 60 s) are a supervisor decision the owner has not yet confirmed.; Migration 069 and the backup export on live Azure data belong to DG-123 (pilot acceptance).

**Where the code lives:**

- `server/managed/`
- `src/managed/editing/`
- `infra/azure/sql/`

### DG-152 — Policy lock waits no longer fail requests under load

Completed 2026-12-01. Roadmap item: [DG-152](/Roadmap/completed/DG-152-policy-lock-wait-under-load/item.md).

**Shipped:** A transaction whose wait for the policy row lock times out (PostgreSQL 55P03, stage policy-lock) is retried up to three times with a short random pause before its work runs, so concurrent long reads no longer turn a folder create or a queued read into a 503; three full hosted walks on 2026-11-30 (4d2d7952, fd2ff75b, b21868ed) passed the 5xx sweep with no policy-lock 503 (code proven at landing 2026-11-01, managed-store subtest with fail-without-fix proof).

**Planned vs delivered:** Chosen design is a bounded server-side retry, compared against a longer lock timeout, a narrower or absent read lock, and shorter holds (log 2026-11-01).; Milestone 3 read literally (supervisor 2026-12-01): the 5xx sweep of consecutive full walks passed while those walks were red on unrelated order-dependent UI steps; the whole unit suite was not re-run for the retirement (supervisor proof run).

**Known gaps:** Contention lasting longer than about three lock timeouts still answers 503 transaction-retry-required, as before.; No server.log was kept for walk fd2ff75b; its walk log shows no policy-lock line.

**Where the code lives:**

- `server/managed/postgres.mjs`

### DG-153 — Resizable sidebar and the file explorer

Completed 2026-10-26. Roadmap item: [DG-153](/Roadmap/completed/DG-153-sidebar-sash-and-explorer/item.md).

**Shipped:** The explorer's error panel is tested: a jsdom test mounts the real browser with a failing listing and proves the reason and Try again are shown and that Try again reloads the folder; a failed next page keeps the items with a small panel whose Try again continues. Mutation proof: removing the panel's Retry, making Retry a no-op or hiding the small panel each fails the test. pnpm gate green.

**Planned vs delivered:** The explorer was reworked by the owner on 2026-10-17 after the first build (centred full-size dialog, no Explorer button in the sidebar row, Show in Explorer, compact cover cards); the milestones now describe that design, which the code and walk check.

**Known gaps:** The error panel is proven in a Node jsdom test, not by a hosted walk step; making a real listing fail on purpose in the walk was not attempted.

**Where the code lives:**

- `src/explorer/`

### DG-155 — Image assets in document exports

Completed 2026-10-31. Roadmap item: [DG-155](/Roadmap/completed/DG-155-image-asset-exports/item.md).

**Shipped:** A document export now carries its Image asset pictures: the Markdown zip writes each readable ws/ Image asset once under images/ from the version the page draws and links every use to that file, and one the exporter may not read, withdrawn, over budget or unloadable becomes the one-line > [Part not available.] note with no id, title or alt text left; the PDF draws a readable picture and the reading page's restricted box for an unreadable one. Evidence: commit 470cb51d on main; pnpm gate --full green on tree 14d2c353 (374 s); walk --only documentExportWalk 100/100 checks on 470cb51d; DB suites managed-document-exports 16/16 and managed-image-asset 19/19.

**Planned vs delivered:** The PDF already drew Image assets through the reading page's own boxes (DG-145), so no PDF code changed; walk step 21o now proves it by printing both an admin and a reader PDF, which were opened and checked by hand (green and blue pictures for the admin; green picture, 'This image is not available to you.' box for the reader).; Coordinator decision 2026-10-31: a withdrawn Image asset exports as the standard Part not available note in the zip, while the PDF draws the page's withdrawn box; written into the item and docs/managed-platform-contract.md.; Fail-without-fix: with the three export source files reverted, the 4 new unit tests fail (49/0 with the fix) and the walk fails 4 zip checks (no files or links, ws/ left, restricted id/title/alt leaked, no note) while its PDF checks pass, matching the pre-existing PDF drawing.

**Known gaps:** A standalone ::image{src=...} directive outside a gallery (asset: or ws/) stays as written in the Markdown zip; gallery pictures and Markdown images are written as files. Recorded, not built.; Printed pictures fill the text width (320 px on screen); this is the existing print styling, unchanged here.; No full walk on main has run since this change; the end-of-batch walk covers it.

**Where the code lives:**

- `src/managed/document-export/`
- `scripts/tests/managed-e2e-browser.mjs`

### DG-156 — Switch references to the approved Public copy

Completed 2026-11-22. Roadmap item: [DG-156](/Roadmap/completed/DG-156-approved-copy-reference-switch/item.md).

**Shipped:** Approving a no-target proposal into Public moves the author's own references (pins of diagrams, Image assets and included sections) to the approved Public copy: one author revision per referencing document the author may still write, an audit row naming the approver, at most 50 of 200 examined with truncated reported, the scan on its own read allowance. Group-only and document-grant writers, documents in the Public area, documents locked by someone else and documents moved mid-approval are held. Landed as 32f95cd8; suite managed-approved-copy-switch.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** Documents already in the Public area are held, not switched and republished (default logged for the owner). The MCP proposal_approve description does not mention the switch yet. No test of the 200-candidate bound. The DB proof of the other reached suites runs in the supervisor's batch.

**Where the code lives:**

- `server/managed/review-services.mjs`
- `server/managed/public-copies.mjs`

### DG-157 — Document Media folder and picture upload dialog

Completed 2026-10-18. Roadmap item: [DG-157](/Roadmap/completed/DG-157-document-media-and-upload-dialog/item.md).

**Shipped:** Every Markdown document has its own Media folder of pictures, with sub-folders, rename, move and delete; it appears when the document is expanded in the sidebar and is browsed in the explorer with a preview. The / Image command opens an upload dialog for several pictures at once with per-file progress and the server's own refusal sentence, a choice of sub-folder, and inserts only the pictures the person ticks at the caret. A pasted picture is still added at once, into the Media folder root, with an Adding picture notice that turns into the error if the upload fails. Pictures already in documents are filed as Picture N, a save that shows a picture deleted from Media files it again, a picture the saved text uses cannot be deleted, a copy's Media holds the pictures its text uses, and readers see only published pictures. The slash menu opens above the line when there is no room below. Server: migration 032 (schema 32) adds document_folders and document_media with routes to list, upload, create, rename, move and delete.

**Planned vs delivered:** Inside a document's Media folder the explorer's column layout (DG-153) shows the list, because the column view browses library folders only (open decision for the owner).; The slash menu fix is a patch of the published editor package (patches/@elabs-ai__components-editor@6.0.0.patch) until the package fixes it at the source; an upstream report is a follow-up for the package owner.

**Known gaps:** The full hosted browser walk (steps 21k, 21p and 21r) has not run on main since DG-153 merged; before that merge 21k passed 27/27, 21p 35/35 and 21r 67/67 on a scratch runner. The owner checked the feature by hand on 2026-10-18 and accepted it. On main 982746df: pnpm check, format check and the full database run (702/702) passed.

**Where the code lives:**

- `server/managed/migrations/032-document-media.sql`
- `server/managed/repositories/document-media.mjs`
- `src/explorer/media-actions.tsx`
- `src/managed/media-store.ts`
- `patches/@elabs-ai__components-editor@6.0.0.patch`

### DG-170 — Illustration asset contract, validator and inline drawing

Completed 2026-10-18. Roadmap item: [DG-170](/Roadmap/completed/DG-170-illustration-asset-contract/item.md).

**Shipped:** The managed upload validator accepts the illustration contract (data-part, data-role, data-hover, data-axis, data-slot and var(--token[, fallback]) for the six tokens) and still refuses everything it refused before. docs/illustration-standard.md states the contract and design standard. A contract SVG is fetched, sanitised and drawn inline with tokens set on its own root; a plain SVG still draws through an image element; print takes the document design's palette. The hosted walk uploads a contract asset and sees it drawn with the page colours.

**Planned vs delivered:** Screen tokens follow the page theme only: owner decision 2026-10-18 keeps the approved light and dark palette in every diagram style. Resolution from the style profiles was dropped (the Atlas clean profile's accents are border grey).

**Known gaps:** The isolated full walk on 2026-10-18 passed every illustration check (1225 of 1231); the six failures were the known policy-lock 503 flake under load (fix planned in DG-152).

**Where the code lives:**

- `src/illustration/inline`
- `server/managed/asset-validation.mjs`
- `docs/illustration-standard.md`

### DG-180 — Documents sections in Public and Personal

Completed 2026-10-20. Roadmap item: [DG-180](/Roadmap/completed/DG-180-documents-sections/item.md).

**Shipped:** Public and every Personal area have a permanent Documents section (migration 036, schema 36; slots public-documents and personal-documents, created for every existing area). It takes documents, pictures and diagrams and refuses components and catalog entries; new documents start in Personal/Documents; Publish to Public offers Public/Documents first for documents and pictures and last for diagrams. Evidence on wp/documents-publish at bf90da27: pnpm check (5596 unit tests pass), format:check clean, PostgreSQL suites 716 pass 0 fail, hosted browser walk 1106 of 1108 with every Documents-section check passing.

**Planned vs delivered:** Documents filed at a Personal root before 036 stay where they are: migration 036 created the Documents folder for every existing area, so the DG-127 root sort never runs for it; the create dialog sends a document started from the Personal root or Personal/Diagrams to Personal/Documents instead.; The reference-index fixture (scripts/integration/managed-reference-edges.test.mjs), which runs today's services at schema 26, widens the two folder slot constraints with migration 036's own statement (bf90da27).

**Known gaps:** Two hosted walk checks fail from DG-178's 2026-10-19 changes, not from this item (Design shelf snippet check, Insert menu past the window height); owner decision 2026-10-20: tracked in DG-178 and fixed before the combined release.; docs/managed-data-handling.md still has one stale 'through 022' line.

**Where the code lives:**

- `server/managed/`
- `src/managed/`
- `src/home/create-dialog.tsx`

### DG-181 — Publish a whole folder to Public

Completed 2026-10-20. Roadmap item: [DG-181](/Roadmap/completed/DG-181-publish-folder-to-public/item.md).

**Shipped:** A person publishes a whole Personal folder (documents, diagrams, pictures, subfolders) to Public as a copy in one action; the Personal folder stays the draft (migration 037, schema 37). Preview lists every item and every blocker; owners of the destination publish directly, everyone else files one folder request that an administrator or destination owner approves or rejects as a whole; republishing publishes changed items as new versions. In-folder ws/ references point at the Public copies; a single document from a published folder may still be submitted alone and its approval switches references to Public copies. Routes, API schema, 7 MCP tools (contract 1.10.0), Publish folder to Public in the Home tile and sidebar folder menus, folder requests in Reviews with a review page. Evidence on wp/documents-publish: PostgreSQL suites 731 pass 0 fail at 8e533057, then the components, MCP and reference-edges suites pass again after d20ce2c1 (the only later server change); pnpm check at d20ce2c1 (5614 pass, 0 fail); hosted browser walk at 6f8eec73 1125 of 1127 with every folder publication check (step 17f) passing.

**Planned vs delivered:** The component replacement review (DG-110) timed out in the walk under machine load (pages 8 to 11 s); d20ce2c1 rules out documents without an occurrence in one read before the per-document write check, pages now about 4 s; results unchanged (owner chose this quick fix 2026-10-20; the per-document policy facts load, about 27 queries each, is recorded in DG-62).; The walk's folder check first read the Public figure's draft as a non-owner, which is a 404 by contract; it now reads it through /published (127aea59).

**Known gaps:** Two hosted walk checks still fail from DG-178's 2026-10-19 changes (Design shelf snippet, Insert menu past the window height); tracked in DG-178 and fixed before the combined release. The Insert menu failure ends the walk, so the steps after it did not run.; Review lists show no requester names; the reviewer list reads the newest 200 open requests before filtering, so a reviewer may miss one beyond that; lists hold at most 50 with no cursor.; No standalone test of the approve permission check on its own; pnpm image:managed and smoke:managed not run; the folder dialog and review page not inspected in both themes at phone width.

**Where the code lives:**

- `server/managed/folder-publication-services.mjs`
- `server/managed/routes/folder-publications.mjs`
- `server/managed/migrations/`
- `src/managed/`
- `src/spec/dialect/ws-refs.ts`

### DG-183 — Free-drawn animated SVG illustrations

Completed 2026-10-20. Roadmap item: [DG-183](/Roadmap/completed/DG-183-free-drawn-animated-svg/item.md).

**Shipped:** An illustration file holds a freely drawn SVG (root svg plus a parts map of titles and documentation per data-part); Atlas draws it on the canvas, in the viewer, the export and documents with hover part cards, its walkthrough story, declared draw-on, flowing-line and pulse motion and the drawing's own SMIL and keyframes, all at rest under reduced motion and in print; hosted saves and MCP writes refuse an unsafe drawing as a bad-svg error at its YAML position; the kit writes motion markers and wraps a build into a file; the MCP kind guide and skill teach it. Evidence: pnpm check 5654/5654, format and planning checks green at 9ec5280d; DB suite green with the MCP subtest 27/27 after the contract fix

**Planned vs delivered:** Hosted diagnostic messages stay generic by contract; the bad-svg and unknown-part codes were added to the hosted contract enum so the code and the YAML line reach MCP clients; The hosted walk ran once (185/186) and stopped at an older step, the starter History panel not closing on Escape, before the new drawing checks; the owner moved that run to DG-123

**Known gaps:** Draw-on is skipped for shapes whose length the browser cannot measure; pulse replaces the scene float on the same part

**Where the code lives:**

- `src/spec/dialect/`
- `src/illustration/`
- `src/nodes/illustration/`
- `server/managed/svg-contract.mjs`
- `server/managed/mcp/`
- `mcp/skills/atlas/`

### DG-185 — Referenced documents read as part of the host

Completed 2026-10-20. Roadmap item: [DG-185](/Roadmap/completed/DG-185-referenced-documents-read-as/item.md).

**Shipped:** A whole referenced document reads as a chapter of the host: its title becomes a heading one level below where it sits (renamable or hidden with title= / heading=false, also from the reference's Edit window), its headings shift under it, it starts on a new page in the pages view and the PDF, its own page breaks still break, and its cover, contents page and a closing full-page band are left out; preview, published copy, PDF, Markdown export and the MCP flattened read agree (commits 4faa8641, 7bc64e44; pnpm check 5703 pass, 0 fail).

**Planned vs delivered:** Reverses DG-142's no-title rule (owner decision 2026-10-20). The full hosted walk ran once (1138/1141): every DG-185 step passed except the Edit-window step, whose expectation of the editor card was wrong; corrected and re-run alone on a dev server at the owner's request (2026-10-20: test only the fixed parts, no full walk). The same walk exposed two unrelated failures, fixed with it: the Insert menu ran past the window bottom (now scrolls), and the Design shelf check read placement text that had moved to a hover hint.

**Known gaps:** Section and part includes have no settings window. A band not marked as a full page is kept. A heading equal to the title is not repeated (an assumption, not an owner decision). The PDF and contents panel were not reviewed by eye.

**Where the code lives:**

- `server/managed/document-includes.mjs`
- `src/managed/figures/`
- `src/managed/document-export/paged-layout.ts`
- `src/document-editor/`

### DG-197 — One Access dialog with Publish and Submit steps

Completed 2026-10-25. Roadmap item: [DG-197](/Roadmap/completed/DG-197-access-dialog-unification/item.md).

**Shipped:** Folders, diagrams, documents and components share one Access dialog: add people with a role, a role select per row, inherited rows locked with their source and a Manage link, owner change inside the dialog, a change summary on Done with nothing written before; Publish to Public and Submit for approval are steps of it with a searchable folder picker and named reviewers. Evidence: main gate --full green on 0ef28aa8; accessDialogWalk and publishStepWalk passed in the step-isolated full walk of 2026-10-25 20:59 UTC.

**Planned vs delivered:** Delivered in two branches (wp/DG-197-a dialog body, wp/DG-197-b Publish and Submit steps) merged through wp/ui-track-2.

**Known gaps:** The generic reviewer line for private and Public copies has no walk check; Escape while the owner search shows results closes the whole dialog (no separate layer).

**Where the code lives:**

- `src/managed/`

### DG-198 — Users table and invite flow

Completed 2026-10-26. Roadmap item: [DG-198](/Roadmap/completed/DG-198-users-table-invite/item.md).

**Shipped:** Settings › Users is a table with search, Status, Role and Directory filters, row actions (View folders owned, Change role, Suspend, Sign out and revoke keys, Hand over folders), Resend and Revoke invitation, a bulk bar, and an Invite that takes several people with a role and a preview (ca93d49e); the dev directory gains Fay Newcomer and inviteWalk invites two people and revokes both (3bfb54e6). Proof: wp/ui-walk-gaps on 46d07b4e, two fresh-database walk runs of eight steps (adminWalk, handoverWalk, folderPublishWalk, surfaceMenusWalk, detailsPanelWalk, adminTabStatesWalk, dialogShellWalk, inviteWalk), 355/355 each.

**Planned vs delivered:** The browser proof landed after the table, in the walk-gaps branch.

**Known gaps:** None.

**Where the code lives:**

- `src/managed/admin/`

### DG-201 — Markdown file and folder import

Completed 2026-10-27. Roadmap item: [DG-201](/Roadmap/completed/DG-201-markdown-folder-import/item.md).

**Shipped:** Documents folders offer Import folder…: a dropped folder or a .zip of Markdown files (up to 1,000 files, 50 MB) is previewed as New/Updated/Unchanged/Skipped/Links to fix tiles and applied exactly as previewed (plan digest); sub-folders become Atlas folders, each content .md a document titled from front matter, first heading or file name; relative links become ws/<id> references that open in the reader; re-import updates changed documents as new revisions with receipts in the audit table; broken front matter lands as a private draft marked needs fixing; a document's title menu offers Replace from Markdown… in place of Import YAML (commit c92735dc; gate --full green, managed-markdown-import DB suite and walk step 21f2 green)

**Planned vs delivered:** Owner decisions 2026-10-27: a drop area plus Choose .zip file…, no folder-picker button; on a conflict the file wins and the Atlas edit stays in history with a review flag; a trashed document is not recreated, a published one gets a new draft, a moved or renamed one is found through its receipt; no migration, no MCP tool, no new dependency

**Known gaps:** The receipt lookup on the audit table has no index; adding one needs a migration (owner to decide); An update whose text is invalid fails at apply instead of becoming a draft; Links to documents that failed to import stay unresolved until the next import; Indented code blocks and multi-line links are not rewritten; No DB test for a contributor without access to a sub-folder of the target; Dragging a real folder in a browser is untested; the walk uses the .zip chooser; The import dialog is not checked at phone width or in dark mode

**Where the code lives:**

- `server/managed/markdown-import-services.mjs`
- `server/managed/markdown-import-plan.mjs`
- `server/managed/routes/markdown-imports.mjs`
- `src/managed/import-folder-dialog.tsx`
- `src/managed/markdown-import.ts`
- `src/managed/replace-markdown.ts`

### DG-203 — Comments core: threads, entries, participants and routes

Completed 2026-10-24. Roadmap item: [DG-203](/Roadmap/completed/DG-203-comments-core/item.md).

**Shipped:** Comment threads, entries and participants (migration 040), comment policy and routes, revision hook registry with element re-anchoring, limits and picture upload; DB suites green on wp/collab-1 f82db7ba.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** Hosted browser proof (managed-e2e walk) not re-run on this batch: the owner skipped the walk on 2026-10-25; carried into the wave-2 handoff.

**Where the code lives:**

- Not recorded.

### DG-204 — Draft lock and presence

Completed 2026-10-26. Roadmap item: [DG-204](/Roadmap/completed/DG-204-draft-lock-presence/item.md).

**Shipped:** One person edits a hosted diagram or document at a time: entering edit mode takes a 120-second lock kept alive every 10 seconds, other editors see who is editing and who has it open in the tab bar, can ask to take over, and the holder hands over keeping unsaved text as a draft; a save, an approval or a folder publish into a held document is refused with 409 locked naming the holder, for the browser and MCP alike. Proven by DB suite managed-locks and walk step draftLockWalk (21/21).

**Planned vs delivered:** Only people who may edit see the holder and presence; a Reader of the published version sees no draft activity (owner decision 2026-10-25).; Approving a proposal or publishing a folder into a held document is also refused with 409 locked (owner decision 2026-10-25).

**Known gaps:** Rename, move, trash and Media writes are not locked; only new revisions are.; The 2-minute expiry is proven by the DB suite, not in the browser; the banner in dark theme, at phone width and keyboard-only was not seen.

**Where the code lives:**

- `server/managed/`
- `src/managed/`
- `scripts/tests/managed-e2e-browser.mjs`

### DG-205 — Asset views event with user and MCP channels

Completed 2026-10-24. Roadmap item: [DG-205](/Roadmap/completed/DG-205-asset-views-channels/item.md).

**Shipped:** Asset views and channels (migration 041), views and stats routes, reader-marks visit writes, embed and presentation sources, MCP read hook and asset_stats; DB suites green on wp/collab-1 f82db7ba.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** Browser proof step (open, reload within a minute, views route shows one view) not run: the owner skipped the walk on 2026-10-25; carried into the wave-2 handoff.

**Where the code lives:**

- Not recorded.

### DG-207 — Comments on diagrams: pins, panel and composer

Completed 2026-10-26. Roadmap item: [DG-207](/Roadmap/completed/DG-207-diagram-comments/item.md).

**Shipped:** Hosted diagrams carry comments: hand-drawn marks and chips on nodes, flows, zones, areas and story steps in both lenses, clusters that open the panel on their threads, a docked Comments panel (filters, Orphaned with Re-attach, on-vN pill), thread view and composer (Comment and Question, mentions, a picture), Add comment on right-click, a drag in comment mode, C and Shift+C, and a persisted toggle. Proven by walk steps diagramCommentsWalk and diagramCommentMarksWalk (commit 75bc4fd3).

**Planned vs delivered:** Numbered pins were replaced by hand-drawn marks in author inks (owner decision 2026-10-24), so the amber token question no longer applies.; Comment mode also opens the composer from a drag on the sheet; an area can still be marked through the right-click menu.

**Known gaps:** Comment surfaces in presentation mode, catalog and image views stay with DG-218; the panel is not drawn while presenting.

**Where the code lives:**

- `src/comments/`
- `src/managed/document-view.tsx`
- `scripts/tests/managed-e2e-browser.mjs`

### DG-208 — Comments on documents: text, block, chart and embed anchors

Completed 2026-10-27. Roadmap item: [DG-208](/Roadmap/completed/DG-208-document-comments/item.md).

**Shipped:** Markdown documents take comments on text ranges, blocks and sections, chart parts and embedded figures, with marks and margin chips in the editor and the read view, server re-anchoring on every write (block fallback with old quote, orphaned with Re-attach, restore re-anchors), byte-identical saved Markdown, on-vN pills and MCP document anchors (5d6adff7; gate --full and gate --db green, walk documentCommentsWalk + documentCommentsReaderWalk 125/125 both themes)

**Planned vs delivered:** Owner round-3 decisions 10-15: Cmd/Ctrl+Alt+M kept with its three clashes documented in docs/keyboard.md; split view shows chips in the result; the read view offers Comment on right-click and shows figure threads in View mode; placement comments mark the whole section; marks in the remaining views moved to DG-271

**Known gaps:** Two charts with the same name in one document share comment identity: DG-268; Comment marks in the remaining views (history, compare, published pages): DG-271; An inline include with no selection gets no right-click comment menu; Decorations and page breaks have no comment target; Menu key and Shift+F10 do not open the comment menu in the read view; An embed inside an included text gets a block target only; At 1100 px with the comments panel open no margin chips are drawn, only marks, which still open their threads

**Where the code lives:**

- `src/comments/`
- `server/managed/comment-anchors-document.mjs`
- `src/document-editor/engine/comment-marks.ts`

### DG-209 — Suggest a change: comment patches with Accept and Reject

Completed 2026-10-27. Roadmap item: [DG-209](/Roadmap/completed/DG-209-comment-suggestions/item.md).

**Shipped:** Documents take suggested changes: a reader picks Suggest a change in the composer or the right-click menu on plain words, the text shows the old words struck with the new ones written above, and the owner accepts (a new revision 'Accepted suggestion by <name>', 409 suggestion-stale or locked when it cannot apply) or anyone who may resolve rejects with a note. Commits 7e91dc4d and 454e0a54; pnpm gate --full green on 454e0a54; walk step documentSuggestionsWalk 48/48 light and dark; DB suite managed-comment-suggestions green with the first commit.

**Planned vs delivered:** Accept and reject live in the existing comment services and routes, not new suggestion files; the in-text marks reuse the shared hand-drawn mark layer (mark kind strike) rather than a new suggestion-marks.ts; Suggest is offered only on plain words (owner decision 2026-10-27), and the author may withdraw a suggestion with Reject.

**Known gaps:** Diagrams have no Suggest mode (owner decision 2026-10-24, later item); MCP comment tools stay Comment and Question.; Found while building the DG-218 proof (walk step 38, parked on wp/DG-218-proof fd9aa301): a reader who opens an inbox link to a resolved thread does not see the Comments panel open with the reply; not fixed here.

**Where the code lives:**

- `src/comments/`
- `server/managed/`

### DG-210 — Comment and collaboration notifications

Completed 2026-10-26. Roadmap item: [DG-210](/Roadmap/completed/DG-210-comment-notifications/item.md).

**Shipped:** Comment, reply, mention, resolve and reopen, take-over and review notifications reach the inbox after commit, grouped by document and linking to the thread or review; Watch and Mute in the File menu and in the tree's and explorer's item menus; Settings, Personal, Notifications switches per event kind (migration 045; DB suite managed-comment-notifications 16/16; walk notificationsWalk 38/38 light and dark).

**Planned vs delivered:** Delivered as planned.

**Known gaps:** Email (immediate mention emails and the daily digest) waits for DG-150 by owner decision 2026-10-26; that milestone stays open.; A library entry's tree row still has no menu, so Watch for it is in the File menu and the explorer.

**Where the code lives:**

- `server/managed/notification-services.mjs`
- `src/managed/document-watch.ts`
- `src/managed/inbox.ts`
- `src/settings/notifications-section.tsx`

### DG-212 — History server: revision kind, digest and compare endpoints

Completed 2026-10-24. Roadmap item: [DG-212](/Roadmap/completed/DG-212-history-digest-compare-server/item.md).

**Shipped:** Revision kind and digest (migration 042) with backfill, history paging, filters, search, summary edit and compare routes; works on older schemas; DB suites green on wp/collab-1 f82db7ba.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** Hosted browser proof (managed-e2e walk) not re-run on this batch: the owner skipped the walk on 2026-10-25; carried into the wave-2 handoff.

**Where the code lives:**

- Not recorded.

### DG-213 — History panel as a release timeline

Completed 2026-10-27. Roadmap item: [DG-213](/Roadmap/completed/DG-213-history-release-timeline/item.md).

**Shipped:** The hosted History panel is a release timeline (commit 49ecd40b): day headers, autosaves collapsed into sessions with author and time span, status dots, digest chips, Published-as markers, resolved and orphaned thread counts, inline summary editing for the revision's author, the document owner or a folder owner (additive author and canEditSummary on history entries, one rule shared with the edit route), server-side filters and search, Load older 50 per page with Retry when the list changed, Copy link (#history=<id>), a compare bar opening the DG-214 compare review, Compare with previous, arrow-key and Enter navigation, &section= heading links and reader version links. Evidence: pnpm gate --full green on 49ecd40b (stamped); gate --db green (13 touched suites) on 37bb3fba; walk slice historyWalk, historyTimelineWalk, researchBundleWalk, detailsPanelWalk 131/131 on f940ac32; span check fail proof (mutated label fails historyWalk).

**Planned vs delivered:** Server addition approved by the supervisor under the owner's overnight rule (2026-10-27 01:25, owner reviews): optional author and canEditSummary on history entries; no existing field or route changed.; historyWalk now waits for each page's history response before checking Retry (no assertion loosened) and its group-header check requires the shown span to equal the span computed from the group's own rows.

**Known gaps:** Part compare dropped from History per owner decision 2026-10-26; part-by-part compare stays in proposal review and source update.; OPEN owner question, not decided: the tenant-wide policy epoch refuses every open history cursor on any document create or sign-in, so the panel shows The list changed and Retry recovers; whether a new item narrows the epoch and whether it holds the release is the owner's call (item Known limits).; The final full walk on merged main still has to cover historyWalk and historyTimelineWalk after DG-218's picture-comments wrapper around the document view.

**Where the code lives:**

- `src/history/`
- `src/managed/history-panel.tsx`
- `server/managed/history-services.mjs`

### DG-214 — Compare review: tiles, Visual, Structured and Text

Completed 2026-10-26. Roadmap item: [DG-214](/Roadmap/completed/DG-214-compare-review/item.md).

**Shipped:** A compare review dialog on the xl shell compares two revisions with summary tiles and Visual, Structured and Text tabs (hunks, word highlights, folded context), J and K stepping, a shareable compare link, swap and Restore; documents open on Text (fec093f2 merged-main walk incl. compareReviewWalk green; 999eba7d)

**Planned vs delivered:** Squashed with DG-205 and DG-212 as one commit (999eba7d) at the orchestrating session's request instead of one commit per item.

**Known gaps:** The Versions tab's Compare selected still opens the old inline compare, which says 'no structural comparison' for Markdown; DG-213 replaces it with this review from its compare bar (its acceptance: Compare opens the compare review).; Keyboard-only use beyond J, K and Escape was not walked.

**Where the code lives:**

- `src/managed/`

### DG-215 — Reviews modal

Completed 2026-10-27. Roadmap item: [DG-215](/Roadmap/completed/DG-215-reviews-modal/item.md).

**Shipped:** Reviews is one modal over the current page (c6218cb5): filters To review, Mine and Done with search, a proposal as a release entry with digest tiles, open-thread count, the publication's audience line and one compare review per document, a Decision block over the existing routes and confirmations, folder publications in the same list; the old Reviews, proposal and folder-publication addresses open the modal and their page bodies are deleted. A nested confirmation (decision, compare Restore) takes its own Escape. Evidence: pnpm gate --full green (stamp 1123e393), walk slice green, decision-escape 5/5 with fail proof.

**Planned vs delivered:** The old addresses #m/reviews, #m/review/<id> and #m/folder-review/<id> are kept and open the modal; no new address. The decision is a choice of radios plus the existing confirmation dialogs.; Nested-dialog Escape handled by a window-capture listener (useNestedDialogEscape) because of a Radix DismissableLayer race; a walk wait was not accepted as the fix.

**Known gaps:** The open-thread count is shown but not stored with the decision (no new server field).; Done lists proposals only; decided folder publications have no list. Folder publications have no threads column and one decision for the whole folder.; Search reads every page of the current filter only. No 2nd-submission line (server does not link resubmissions).; Add comment needs named changed elements: Markdown block anchors wait for DG-208; a copied document offers none.; List and entry retry and error states are covered by unit and render tests only, not by a walk step.

**Where the code lives:**

- `src/reviews/`
- `src/managed/`
- `src/history/compare/`
- `src/shell/layer-stack.ts`

### DG-216 — Comment search

Completed 2026-10-26. Roadmap item: [DG-216](/Roadmap/completed/DG-216-comment-search/item.md).

**Shipped:** Workspace search and the command palette find comment text: the first page of a search with words returns up to 20 readable comment threads (newest first, every word contained), shown as Comment results that open the thread; migration 046 adds the trigram index (commit 003d4c69; gate --full green, gate --db 83 of 84 suites with managed-store passing 22/22 on rerun, walk steps paletteWalk and commentSearchWalk green).

**Planned vs delivered:** The comment side runs on its own read connection in parallel with the document search (2 of 10 pool connections per first-page search), with a 2 s statement and 1 s lock timeout and a 250 ms cap past the document results, degrading to no comment hits with a logged comment-search-degraded line (owner decision 2026-10-26, option A).; The 10% response-time criterion is not met: +~9 ms (~40%) on first pages with words, accepted by the owner on 2026-10-26 (median of 20 at load 15.4: 21.9 ms without comments, 31.1 ms with them; p95 24.9 and 35.3 ms).; Matching is a substring match on lower-cased text through a trigram index, without accent folding.

**Known gaps:** Comment hits come with the first page only; later pages carry documents alone.; MCP search does not return comments.; No idle timing: the machine stayed at a load of about 15 throughout, so only loaded numbers exist.

**Where the code lives:**

- `server/managed/comment-search.mjs`
- `server/managed/read-services.mjs`
- `src/shell/command-palette.tsx`
- `src/managed/full-text-search.ts`

### DG-217 — Collaboration statistics

Completed 2026-10-27. Roadmap item: [DG-217](/Roadmap/completed/DG-217-collaboration-statistics/item.md).

**Shipped:** Collaboration statistics (9badf517): migration 053 (schema 53) adds daily per-channel rollups filled by a nightly and on-demand job (server/managed/daily-jobs.mjs, stats-rollup.mjs); routes documents/{id}/activity, me/activity, admin/statistics (administrators only) with format=csv and a batched stats/views; the Details panel Activity tab (stacked sparkline, All/Users/MCP, readers list for owners only), Settings > Activity, Administration > Statistics, and 30-day view counts on Home cards and Explorer items fetched in one request per screen. Owner views on their own drafts are never counted. Evidence: pnpm gate and pnpm gate --full green on the final tree; DB suites managed-store, managed-stats-rollup, managed-asset-views, managed-projects-migration, managed-projects, managed-administration, managed-db-roles, managed-backup green; walk step statsWalk 34/34 (light and dark) against dev-managed --ephemeral.

**Planned vs delivered:** The Home view count sits on the managed Home cards (src/managed/managed-home.tsx), not in src/home/recent-card.tsx as the item listed.; The screens' Download CSV buttons build the file in the browser from the same rows they draw; the routes' format=csv answer exists as well for API clients.; The Azure grants for the four new tables (infra/azure/sql/20-runtime-grants.sql, 30-backup-role.sql) take effect at the next deploy; no Azure change was made.; Built while the owner was away under the owner's overnight rule of 2026-10-27; the supervising session decided open design questions and logged them.

**Known gaps:** Statistics retention or deletion screens, as the item scoped out.

**Where the code lives:**

- `src/stats/`
- `server/managed/stats-rollup.mjs`
- `server/managed/routes/stats.mjs`
- `server/managed/daily-jobs.mjs`

### DG-218 — Collaboration parity, accessibility and browser proof

Completed 2026-11-24. Roadmap item: [DG-218](/Roadmap/completed/DG-218-collaboration-parity-proof/item.md).

**Shipped:** Collaboration parity proved in the hosted browser: walk step collaborationProofWalk (flow comment, MCP comment_reply resolving it, Inbox entry naming the resolver, sentence kept through an edit, section orphaned with the hint naming element or section, reader refused by API and screen, keyboard-only at phone width in dark, accessible names) and the compare dialog name check in compareReviewWalk; 6294b112. Combined proof on 9a49e719: gate --full exit 0 (811 s), gate --db all exit 0 (2965 s).

**Planned vs delivered:** The orphaned hint text changed to cover documents as well as diagrams (src/comments/comments-panel.tsx); builder walk steps ran with --only (collaborationProofWalk 49/49, compareReviewWalk 29/29) with a 43/43 mutation failure proof; the whole walk was not rerun for this item.

**Known gaps:** The mention email is not proved: DG-150 has not merged.; The DG-339 ten-session load test was not run.

**Where the code lives:**

- `scripts/tests/managed-e2e-browser.mjs`
- `src/comments/`

### DG-219 — Untangle core-to-UI imports so a change reaches fewer unit tests

Completed 2026-10-28. Roadmap item: [DG-219](/Roadmap/completed/DG-219-untangle-core-ui-imports/item.md).

**Shipped:** Core modules (undo history, layout bridge, catalog and style services, compile registry) no longer import shell, pane, workspace or edge UI modules; a ratchet test lists the 29 remaining core-to-UI imports and bounds the largest import cycle at 36 files (commit 3a5b6e1f).

**Planned vs delivered:** Milestone 2 shipped as the owner's ratchet (exact list of today's 29 other imports, cycle bound 36 with no margin) instead of a clean sweep (owner decisions 2026-10-27).; Re-measured 2026-10-27 on 570 unit tests after the gate selection fix 1d5666ac: 144.1 to 122.0 tests per change, 9.1% to 8.5% of changes past 60%, largest cycle 171 to 36 files.; Final proof on merged main eb44ce23: gate --full stamped (also on f1aa281e and c62debd3), DB all green, isolated full hosted walk 3247/3256 with all 9 sequence-failing steps passing alone.

**Known gaps:** The 29 listed core-to-UI imports remain; the ratchet only stops new ones.

**Where the code lives:**

- `src/state/`
- `src/layout/`
- `src/interaction/`
- `src/spec/compile/`

### DG-220 — MCP public_get test timeout

Completed 2026-10-26. Roadmap item: [DG-220](/Roadmap/completed/DG-220-mcp-public-get-test-timeout/item.md).

**Shipped:** An administrator's first Public read converts catalog files for at most 4 seconds; later visits convert the rest, so public_get stays well inside the 11-second MCP call budget (b0931633; DB suites on fec093f2: managed-mcp 27/27).

**Planned vs delivered:** The three solo timing runs are recorded only in the item; in the full DB run listing-cost and navigation-cost failed on a stale engine and passed when run alone.

**Known gaps:** None.

**Where the code lives:**

- `server/managed/catalog-publisher.mjs`
- `server/managed/composition.mjs`
- `scripts/integration/hosted-catalog-routes.test.mjs`

### DG-221 — Registry entry, source grammar, compiler and validator

Completed 2026-10-24. Roadmap item: [DG-221](/Roadmap/completed/DG-221-registry-entry-source-grammar/item.md).

**Shipped:** Presentation source grammar and pure compiler shared by server and client: slide splitter and header parser, ::slot, :::box, ::notes, ==key phrase==, reveal/only/{.fragment}, visibility flags, generated ids on save (idempotent); typed primitive vocabulary with parent rules and budgets; custom-HTML sanitizer with every removal a diagnostic; brand rules L-106, L-108..L-110 and reference rules L-301..L-303 through an injected resolver; the expected.json fixture runner is part of pnpm gate and every fixture in tests/fixtures/presentations/ passes. Asset kinds presentation and presentation-template in the server and client registries, migration 039 widening the stored-kind checks, the stored-kind enums in schema/managed-api.v1.json, MCP tool contract 1.11.0: every diagram and Markdown tool refuses a presentation naming presentation_write and a template as changed in Atlas; a person decides their proposals; operator import refuses presentations/ and presentation-templates/ as not-a-document. Inspection keeps both kinds unvalidated until DG-222 supplies the template contract.

**Planned vs delivered:** Owner decision 2026-10-24: the measured fixtures L-201, L-202, L-203 (and the measured L-107) need the rendered DOM; the runner checks their static stage and lists them as pending; DG-223 owns the measured stage (milestone added there).; Owner decision 2026-10-24: the pilot deck's real text wins over the template contract's budgets (card title 48, comparison sides 32, highlight 72), with role-named tones and two contrast pairs adjusted; the template contract carries the amendment.; The fixtures settle two contract wordings: the template is named corporate (not org-corporate) and an unknown slot is L-003. The kind id is presentation-template (hyphen, as the item, concept and every kind id); the MCP contract's presentation_template underscore is for DG-222/DG-227 to correct.

**Known gaps:** Not run on the merged result: pnpm gate --db all and the hosted browser walk (machine load average 120-210 from parallel sessions). The implementer's --db run passed 28 suites including migration 039; managed-mcp timed out on public_get on base code too, so its new proposal-kind assertions have not run on PostgreSQL. DG-222's end-of-item walk covers both.

**Where the code lives:**

- `server/managed/presentation-source.mjs`
- `server/managed/presentation-html.mjs`
- `server/managed/presentation-compile.mjs`
- `server/managed/asset-kinds.mjs`
- `server/managed/migrations/039-presentation-kinds.sql`
- `scripts/tests/presentation-fixtures.test.mjs`

### DG-222 — Brand template asset, manifest, class vocabulary and `.potx` importer

Completed 2026-10-25. Roadmap item: [DG-222](/Roadmap/completed/DG-222-brand-template-asset-manifest/item.md).

**Shipped:** Brand templates are a document kind (presentation-template): one YAML document whose versioned manifest derives the compiler contract (deep-equal to the test contract), a layered stylesheet stack with a fixed class vocabulary, recolourable inlined icons, and the corporate 1.0.0 template seeded as starter content. Approval enforces semver rules under a lock on the template name and returns a migration report for a major step. Administrators import a .potx master into the catalog design section within fixed bounds. The template's page shows every layout, surface and primitive in a sandboxed frame; a contract route serves the derived contract.

**Planned vs delivered:** The template write tool over MCP stays with DG-227; MCP refuses template writes.

**Known gaps:** Owner screenshot review of the corporate template's preview page moved to DG-123.

**Where the code lives:**

- `server/managed/presentation-templates.mjs`
- `server/managed/presentation-render.mjs`
- `src/managed/template-preview.tsx`

### DG-229 — Collaboration: comments on slides and areas, thumbnails in history and compare

Completed 2026-12-19. Roadmap item: [DG-229](/Roadmap/completed/DG-229-collaboration-comments-on-slides/item.md).

**Shipped:** Comments on a story's slides, slide areas, slide elements, scenes and connections: anchors, search, reader copy and MCP comment_create (API 1.116.0, MCP 5.18.0, migration 157); Add comment and Mark an area on the slide canvas and the story map, with pins, the re-attach flow and the refusal inside a linked section; read-only scene comments in the presenter view's notes column and as a count on Explore's scene bar, never in the audience window; history and compare show a story revision's changed scenes side by side with each scene's comment count; an opened thread takes the editor to its slide, card or connection.

**Planned vs delivered:** The presenter view shows a scene's comments in its notes column, not behind a notes toggle: the presenter view has no such toggle and the design target shows none (lead decision 2026-12-19, recorded in the log).

**Known gaps:** Comments on a slide element are not listed in the presenter view or Explore (their scene is known only from the story text).; The presenter list and Explore count ignore the comments on/off setting and read the list once on load (refresh only while the panel is open or the setting is on).; Not checked in a browser: a keyboard-only run of every story comment flow, map pins and the presenter list in dark theme and at phone width, and a story export free of comment text (the published viewer's module graph is unit-checked).; The story editor's compact (phone) bar has no comments entry, as a diagram's has none.

**Where the code lives:**

- `src/comments/story-read-comments.tsx`
- `src/comments/story-anchors.ts`
- `src/history/story-scene-comments.ts`
- `server/managed/comment-services.mjs`

### DG-238 — Comment reader anchors follow publication

Completed 2026-10-27. Roadmap item: [DG-238](/Roadmap/completed/DG-238-comment-reader-anchors-follow-publication/item.md).

**Shipped:** Each approved publication moves a comment thread's reader copy to the thread's current anchor when the published revision contains it, in the same transaction as the publication insert (both insert sites through insertPublication and followPublicationAnchors); readers never see a draft-only anchor, and a reader copy already at the current anchor is untouched (commit 00dbf3da; managed-comments 1/1, fail-without-fix 0/1; gate --db 45 suites green; walk slice 108/108; gate --full green).

**Planned vs delivered:** Supervisor decision 2026-10-27 06:55 under the owner's overnight rule: the moved reader copy gets an empty label, not the editor's label as milestone 2 first said, because the contract guarantees no draft-only label reaches a reader; a rect reader copy never moves on publish, matching the draft-access re-attach rule. Both logged for owner review.

**Known gaps:** A rect anchor's reader copy does not follow publication (by decision), so readers keep such a thread at its last published rect; a reader copy that does move shows no anchor label.

**Where the code lives:**

- `server/managed/comment-anchors.mjs`
- `server/managed/repositories/comments.mjs`
- `server/managed/review-services.mjs`

### DG-245 — Search and navigation stay fast at any size

Completed 2026-10-26. Roadmap item: [DG-245](/Roadmap/completed/DG-245-search-and-navigation-speed/item.md).

**Shipped:** Full-text search, the reference search, catalog search, the navigation tree and folder expansion answer in a fixed number of database queries whatever the number of documents (a search page costs 34 queries for 140 or 1,400 documents and 100 or 1,000 hidden ones; the old scan took about 3,000 to 6,000), backed by a trigram-indexed search table (migration 044, pg_trgm) written in the save, publish and rename transactions and backfilled at startup; commits 6836ca40, 32b9293e, abf9537f, 8c64ef49, b0931633

**Planned vs delivered:** Proof on main fec093f2 (contains b0931633), run by the coordinating session: pnpm gate --full green in 505 s; hosted walk 80 of 81 steps with detailsPanelWalk green alone; pnpm gate --db all failed only managed-listing-cost and managed-navigation-cost on a stale .managed/content-engine.mjs, both green alone on the same tree with a fresh engine (11 of 11, 8 of 8), the latter holding the equivalence test 'index search shows exactly what the old scan shows' (see planning/runs/2026-10-26-2.md); Release milestone: production azure.extensions already allows PG_TRGM (set 2026-10-25 with the owner's approval, re-read 2026-10-26); the live release and the comparison of production durations with the baseline moved to DG-123 (pilot acceptance) under the owner's 2026-10-11 rule, so this item retires now

**Known gaps:** Search with words shorter than three characters gives the same answers but uses no trigram index; Search still skips the Public-area administrator binding that the listings apply (pre-existing, kept for equivalence)

**Where the code lives:**

- `server/managed/`

### DG-246 — Browser walk reports every failing step and runs selected steps alone

Completed 2026-10-26. Roadmap item: [DG-246](/Roadmap/completed/DG-246-browser-walk-reports-every/item.md).

**Shipped:** One hosted browser walk run reports every failing step with a screenshot and continues; --only and --from rerun selected steps through pnpm gate --walk or against a running dev:managed, and the gate prints the failed steps and their rerun command. The fourteen steps the first full run exposed are fixed (two product fixes, Escape past a fading menu and the Details panel's double mount; the reference picker reads every page; stale checks updated, none dropped). Evidence: full pnpm gate --walk on main 15d4acd8 passed 80 of 81 steps (1841/1842 checks); its one failure, escapeLayersWalk's stale click below a scrolling folder list, fixed in e7cf3448 and rerun alone on main (pnpm gate --walk -- --only escapeLayersWalk) green in both themes, 53/53 checks; pnpm gate --full green on fb0cb1c6.

**Planned vs delivered:** Closed on 80 of 81 full-walk steps plus a single-step rerun of the 81st on main, not a further full walk (owner decision 2026-10-26).; escapeLayersWalk's deliberately routed save 500s are marked as expected rather than tripping the end-of-run 5xx check.

**Known gaps:** The full walk still shows load-dependent flakes outside this item: the policy-lock 55P03 timeout (DG-152) and detailsPanelWalk in one supervisor run.

**Where the code lives:**

- `scripts/tests/managed-e2e-browser.mjs`
- `scripts/tests/helpers/walk-steps.mjs`
- `scripts/gate-plan.mjs`

### DG-247 — Web presentation and grid for documents

Completed 2026-10-26. Roadmap item: [DG-247](/Roadmap/completed/DG-247-web-presentation-grid/item.md).

**Shipped:** Documents open in a new Web view, now the default in the view controls and the editor's result pane: a container-query grid with the named lines full, wide, body and margin (contract §6), each top-level block placed on a track by its role from one role table, rhythm rules R1-R4, and a layout report entry {block, role, track, rule} per block; a wide diagram sits on the wide track, a band spans the full width, and below 40rem every block stacks on the body track. Pages is unchanged, Continuous stays selectable. Proof: contract adapter test over all seven fixtures (this item's keys pass, the rest run as todo naming their item); hosted walk step webPresentationWalk (light, dark, phone) plus documentWalk, createDialogWalk, brandBlocksWalk, structureBlocksWalk, referenceDrawingWalk, suggestionMenuWalk and whitepaperWalk green on the merged tree; brand-ui audit --strict clean

**Planned vs delivered:** Contract clarifications written into RS-20's contract: avgCell is the mean of each content column's longest cell; a measured table's rule reads table[<facts>]; R2 exempts galleries and measured tables; block ids are name#n (a heading with an id is 'heading <id>'); children of full blocks are placed but rhythm runs only over top-level blocks; a stored 'continuous' without the web flag reads as Web; A diagram narrower than the wide track keeps its natural width inside it (contract §5: author width and align apply inside the assigned track); The walk caught the phone grid widening past the pane (body at 48px, sideways scroll at 390px); the phone container now uses its own one-column template

**Known gaps:** Margin blocks take their own row until DG-253 flows them beside the body; The hero's subgrid is DG-249's; brand-ui audit scans the TSX only; web-grid.css uses lengths and no colours

**Where the code lives:**

- `src/managed/document-web/`
- `src/managed/markdown-document-workspace.tsx`
- `src/managed/preview-view-store.ts`

### DG-248 — Section menu inside the document

Completed 2026-10-28. Roadmap item: [DG-248](/Roadmap/completed/DG-248-document-section-menu/item.md).

**Shipped:** The Web presentation, in the reader and at the top of the editor's result pane, draws a sticky section menu derived from the document's own headings (RS-20 contract §4): the document entry (menu-title, else title, else a lone opening heading), chapters at the relative chapter level with section dropdowns, includes as groups, ::menu rename and hide with stray-menu and bad-value diagnostics, overflow under More, scroll spy, a reading-progress line and a compact tree menu at phone width; the contents panel is hidden in Web and stays in Continuous and Pages. Code 5b5f4150. Proof: contract adapter test over all seven fixtures (04-menu-levels and the ::menu entries of 02-roles-diagnostics pass, 35 pass, 11 todo each naming a later item); hosted walk menu checks in documentExportWalk (menu reach, More, phone compact tree); final proof on main eb44ce23: isolated full walk 3247/3256 with all 9 sequence-failing steps passing alone, DB all suites green, gate --full stamped on f1aa281e, c62debd3 and eb44ce23; brand-ui audit --strict clean on web-section-menu.tsx

**Planned vs delivered:** Menu title rule (decision 2026-10-28, written into RS-20's contract §3 and §4): a lone opening heading is the menu's title and chapters start one level below it; includes keep their literal levels; Contents and Comments tabs (decision 2026-10-27): the DG-184 contents-panel walk checks moved to the Continuous view unchanged; Web adds menu-reach, comment-thread and reply checks

**Known gaps:** Band and FAQ headings (DG-253) and gallery and story entries (DG-252) run as todo in the contract test until those items land; brand-ui audit scans the TSX only; the rendered cross-theme review is the walk's light and dark captures

**Where the code lives:**

- `src/managed/document-web/`
- `src/managed/markdown-document-workspace.tsx`
- `server/managed/document-references.mjs`

### DG-249 — Main and sub heroes with picture backgrounds

Completed 2026-10-28. Roadmap item: [DG-249](/Roadmap/completed/DG-249-document-heroes-picture-backgrounds/item.md).

**Shipped:** Every document opens in the Web view with a main hero (authored :::hero or synthesised from front matter with the kind's default variant); a hero under an h2 is a sub hero taking that heading (split alternates sides, plain numbers itself); band, dark quote and ::image background=true draw a picture background. Commits 68c502b6 and 169ef552. Final proof on main eb44ce23: isolated full walk 3247/3256 with all 9 sequence-failing steps passing alone; DB all green; gate --full stamped on f1aa281e, c62debd3 and eb44ce23.

**Planned vs delivered:** An opening band merges into the hero's dek and lends its tone and picture; a first heading that repeats the title is drawn once as the hero title, keeping its contents entry and comment anchors. Print keeps the paper's existing hero block.; Regression fix 169ef552: the band's new image key fell into a Content tab of the Block panel (blockPanelWalk red); it now sits under Appearance, with a unit test shown to fail without the fix and blockPanelWalk 47/47 alone.

**Known gaps:** None beyond the deviations; hosted walk checks live in webPresentationWalk (light and dark).

**Where the code lives:**

- `src/managed/document-web/`
- `src/document-editor/block-panel.tsx`
- `server/managed/document-references.mjs`

### DG-250 — Metrics and FAQ blocks for documents

Completed 2026-10-28. Roadmap item: [DG-250](/Roadmap/completed/DG-250-document-metrics-faq/item.md).

**Shipped:** A :::metrics block (CSV value,label,note, at most 8 records) draws MetricCards in the card tone and plain tiles between hairlines in the rule tone and on paper; four tiles take the full track. A :::faq block turns each heading into a question: an accordion by default (the section address opens that answer), a list in one or two columns with style=list, always the list on paper. Commit 32241dcb. Final proof on main eb44ce23: isolated full walk 3247/3256 with all 9 sequence-failing steps passing alone; DB all green; gate --full stamped on f1aa281e, c62debd3 and eb44ce23.

**Planned vs delivered:** Each CSV problem carries its own code (ragged, empty, no-data, empty-name); the data table keeps wrong-type. An faq with no question shows its text as written. inFaq marking comes from DG-248's bindMenus rather than a second pass.

**Known gaps:** None; hosted walk checks live in webPresentationWalk (light and dark).

**Where the code lives:**

- `src/managed/document-web/`
- `server/managed/document-references.mjs`

### DG-251 — Expand and lightbox for every document figure

Completed 2026-10-28. Roadmap item: [DG-251](/Roadmap/completed/DG-251-figure-expand-lightbox/item.md).

**Shipped:** Every figure the Web presentation draws (diagram, story step, include, framed picture, Markdown image) has a decimal data-figure-id, is focusable and carries a faint Expand corner control; Expand opens a fitted vector lightbox with title, Open in Atlas, caption and provenance, a carousel for sequences, and an &figure=<id> deep link (commit ae932a2d).

**Planned vs delivered:** The lightbox also zooms like a photo viewer (supervisor decision 2026-10-27): pinch, double tap or click, wheel, + / - / 0 and buttons, drag to pan; zoom stays in the lightbox and resets on close and on the next figure.; Figure ids are decimal (f-0..f-N in document order); RS-20 contract section 8 was updated to say so.; Walk steps webPresentationWalk and figureLightboxWalk cover ids, Expand, fitted vector picture, deep link, carousel, zoom reset and phone double tap. Final proof on merged main eb44ce23: gate --full stamped (also on f1aa281e and c62debd3), DB all green, isolated full hosted walk 3247/3256 with all 9 sequence-failing steps passing alone.

**Known gaps:** None.

**Where the code lives:**

- `src/managed/figures/`
- `src/routes/use-hash.ts`

### DG-252 — Galleries in documents and their print sequences

Completed 2026-10-29. Roadmap item: [DG-252](/Roadmap/completed/DG-252-document-galleries/item.md).

**Shipped:** A :::gallery{style columns caption pages} block holds image, diagram, story and element figures; a story without a step expands to one tile per step (P7). The Web view draws grid tiles, a feature (lead plus BentoGrid) or a strip of expanding panels that stack as cards on a phone, and every item opens the lightbox as one carousel sequence. Print forms: sheet (2-up), feature (lead full width, the rest 2-up), sequence (one figure per page); a strip is adaptive, measured in the Paged.js afterPageLayout pass, so tall panels print one per page, and pages= overrides the form. The flattened Markdown export writes a gallery as a list of its figures. The Continuous preview view is retired: the switch offers Web and Pages, and a stored Continuous choice opens in Web. Commit 0f3dadb9 (fixture 06 and the gallery rows of 01 and 02 pass in the contract adapter test; gate --full stamped on its tree; documentGalleriesWalk and webPresentationWalk pass alone in light and dark).

**Planned vs delivered:** Every gallery and its caption stand on the one shared Web column (owner rule 2026-10-28): the strip keeps its full role track for the contract but its gallery is placed on wide; grid pictures start on their labels' left edge; feature card media runs edge to edge from the card's top. documentGalleriesWalk asserts these as fatal geometry checks. Walk correction: webPresentationWalk's diagram check now asserts the one-column rule (diagram edges equal paragraph edges) instead of a wider diagram track.

**Known gaps:** The metrics block still spans the full track minus the gutter, outside the one shared column; webPresentationWalk asserts that layout today, so changing it needs its own item.

**Where the code lives:**

- `src/managed/blocks/gallery-block.tsx`
- `src/managed/document-web/`
- `src/managed/document-export/`
- `scripts/tests/managed-e2e-browser.mjs`

### DG-253 — Side notes inline: asides, footnotes and margin callouts

Completed 2026-10-29. Roadmap item: [DG-253](/Roadmap/completed/DG-253-document-margin-track/item.md).

**Shipped:** Owner decision 2026-10-29 (notes inline): asides, callout placement=margin, footnotes and wide-figure captions stay inside the one shared Web column, styled as notes with existing components and tokens; there is no margin strip beside the text at any width, and every Web block shares one left and right edge (only full-bleed band fills run past it). The grammar gains :::aside (long-aside warning above its word limit, message names no margin) and callout placement inline|margin; the Web layout keeps ROLE_TRACKS' margin keys as data but always places a margin block on body with the fallback rule, so R3 never fires and its number stays reserved; web-grid.css loses its margin column at 1100px and up. A margin callout reads as a note (caption type, 1.5rem icon, tone kept). Print keeps footnotes at the page foot; asides and margin callouts print in the text column. The RS-20 contract (§1, §5 table and R3, §6, §7) and the 07-rhythm fixture changed in the same commit; the editors insert the aside. Tests: grammar, contract and render tests, each shown failing without its fix; documentNotesWalk proves the aside, the margin callout, the footnote list and the wide figure's caption stand on a body paragraph's edges at panes 800, 1200, 1600 and 2200 in light and dark, and the print preview puts the note at the foot of its call's page (20/20).

**Planned vs delivered:** The item was rewritten from a margin track to inline notes by the owner's 2026-10-29 decision; its title, goal, milestones and acceptance changed with it. Only footnotes use the print footnote area; the contract's heading shape gains inBand, which fixture 01 needs.

**Known gaps:** The MCP document guide (server/managed/mcp/document-guide.mjs) does not list aside or the other new RS-20 document blocks.; The full walk and the full DB run are owed to merged main.

**Where the code lives:**

- `server/managed/document-references.mjs`
- `src/managed/document-web/web-layout.ts`
- `src/managed/document-web/web-grid.css`
- `src/managed/blocks/whitepaper-blocks.tsx`
- `src/managed/blocks/whitepaper-blocks.css`
- `scripts/tests/web-document-contract.test.mjs`
- `scripts/tests/managed-e2e-browser.mjs`
- `docs/managed-platform-contract.md`

### DG-254 — Section-scoped editing of documents

Completed 2026-10-29. Roadmap item: [DG-254](/Roadmap/completed/DG-254-section-scoped-editing/item.md).

**Shipped:** Section-scoped editing of Markdown documents per RS-20 contract §9 (commit a8918aaf). On wide screens every chapter's dropdown in the Web view's section menu ends with Edit this section, in View and Edit mode (from View it switches to Edit, from the result-only layout to split); the source editor then shows that chapter alone. Opening writes every heading id into the draft first; the section is kept as two heading ids and its span is recomputed from them after every change, never cached. The editor keeps its one Monaco model: the lines outside are hidden, cursor, selection and Backspace/Delete stay inside, a typed change that reaches outside (front matter included) is taken back in the same undo step, and undo, redo, an id write-back or a store sync that leaves the slice ends section mode. The editor header row shows the breadcrumb Document › Chapter › Section; Document returns to the whole text with the caret on the section's heading. Unit tests section-edit (11) and section-editing (7) with 21 of 22 mutations killed (the survivor removes a redundant prefix/suffix fast path); walk step documentSectionEditWalk green alone, light and dark (22 checks); pnpm gate --full green on a8918aaf (367 s); docs/managed-server.md describes the behaviour.

**Planned vs delivered:** Supervisor defaults, not owner-visible design: a section that can no longer be found is written first, then editing falls back to the whole document; an included group gets no Edit this section entry (its sections belong to another document), nor does a chapter shown under More or one without sections (no dropdown); the breadcrumb's first crumb shows the document's title.; Owner answers 2026-10-29 narrowed the item: the entry is the last item of a chapter's dropdown, not a heading control; the source editor only (the visual editor keeps editing the whole document); not offered in the phone layout.

**Known gaps:** A typed change outside the section that had started its own undo step is taken back but leaves one empty undo step behind; one more undo then continues with the person's own steps.; Hiding the lines outside the section uses Monaco's internal setHiddenAreas (not public API); a Monaco upgrade can break it, and section-editing.ts returns null (no section edit) when the method is missing.; The RS-17 edit lock was not changed and stays document-wide (entering goes through Edit mode as any edit); no test proves the lock behaviour of a section edit directly.; pnpm gate --db ran the one suite the change touches directly (managed-backup, green); the change reaches 86 DB suites, which the full DB run on merged main still has to cover.

**Where the code lives:**

- `src/managed/section-edit.ts`
- `src/managed/section-editing.ts`
- `src/comments/section-ids.ts`
- `src/managed/editing/editor-write-back.ts`
- `src/managed/markdown-document-workspace.tsx`
- `src/managed/document-web/web-section-menu.tsx`
- `scripts/tests/section-edit.test.mjs`
- `scripts/tests/section-editing.test.mjs`
- `scripts/tests/managed-e2e-browser.mjs`

### DG-255 — Customer-story document kind and pilot

Completed 2026-10-31. Roadmap item: [DG-255](/Roadmap/completed/DG-255-customer-story-kind-pilot/item.md).

**Shipped:** The customer-story document kind (commit 4bb15e27): fields title, customer, industry and audience; sections Summary, Challenge, Approach, Results, What this means and Questions; a split main hero with the eyebrow "Customer story · <customer>" and the export style customer-cover. It is offered in the Create dialog with its own illustration, as an outline for document_create and as the seeded template workspace/templates/customer-story.md. spec_guide kind doc gains a web section (the Web view's front matter and the blocks of DG-247 to DG-253) with a customer-story example its test validates with no diagnostics. Fixes in the same commit: a hero on the full track no longer falls into the first gutter (its text was 0px wide); the Pages view and the PDF no longer lose the lines of a paragraph that runs over a page's foot (Paged.js 0.4.3 compared a line's raw left with the rounded page edge; a handler now starts the next page at the first line past the foot); the print contents leave out the "Q" an FAQ question is drawn with ("QHow many..." became "How many..."). Pilot: the Acme Cinemas customer story recreated on an isolated hosted dev instance; document_validate reports no diagnostics; Web and Pages checked in organization Light and organization Dark (the metrics row at 187..1301 px, the body paragraph's edges, at 1440 px); the print PDF's text holds all 11 paragraphs and its contents list every heading without the Q. Evidence: walk steps customerStoryWalk, documentTemplateWalk and webPresentationWalk alone, 94 of 94 checks; fail-without-fix shown for the page break, the metrics edges and the contents entries (unit and walk); pnpm gate, pnpm gate --db and pnpm gate --full (365 s) green on 4bb15e27.

**Planned vs delivered:** Owner decision 2026-10-30 ("Line up with text"): a row of four metrics stays on the one column every Web block shares, at every width, like the strip gallery exception of DG-252. The RS-20 contract's role-table row metrics[columns=4]@wide: full is removed; the expected rows moved with it in the contract test (wide container: full to wide), the render test (data-wide-track="full" to none) and walk step 21t3 (the metrics edges equal a paragraph's, not the grid's). No contract fixture file changed.; The Paged.js overflow fix changes page breaking for every document, not only customer stories: a paragraph that ran over a page's foot, and lost lines there, now continues on the next page, so an existing document may print one page longer.; The pilot was recreated on an ephemeral hosted dev instance and is not kept in the repository or in a shared folder; its text and evidence stay with the delivery run.

**Known gaps:** The pilot holds placeholders where the research has no material: the pictures (a grey hero picture and two grey gallery pictures standing in for the attendance forecast and Answers Assistant screens), the customer's own words about the situation before the organization, the architecture diagram of the model, a quote from a named VRG person and what VRG plans next; the FAQ questions and answers are worded from the research, not confirmed by the customer.; pnpm gate --db ran the 5 DB suites the change touches directly (local-seed, managed-facts-reads, managed-listing-cost, managed-mcp, managed-starter-content); the change reaches 93. The full walk and the full DB run (pnpm gate --db all) on merged main are still to come.

**Where the code lives:**

- `server/managed/document-kinds.mjs`
- `server/managed/mcp/document-guide.mjs`
- `workspace/templates/customer-story.md`
- `src/home/document-kind-illustrations.tsx`
- `src/managed/document-export/paged-layout.ts`
- `src/managed/document-export/print-view.tsx`
- `src/managed/document-web/role-tracks.ts`
- `src/managed/document-web/web-grid.css`
- `scripts/tests/managed-document-kinds.test.mjs`
- `scripts/tests/managed-mcp-document-guide.test.mjs`
- `scripts/tests/document-designs.test.mjs`
- `scripts/tests/web-document-contract.test.mjs`
- `scripts/tests/managed-e2e-browser.mjs`
- `docs/managed-platform-contract.md`
- `docs/managed-mcp.md`

### DG-256 — Products area foundation: slot, product kind, hierarchy rules, MCP read

Completed 2026-11-01. Roadmap item: [DG-256](/Roadmap/completed/DG-256-products-foundation/item.md).

**Shipped:** Products area foundation: the fixed Public slot Products (migration 056), the product kind and its bounded descriptor (migration 057), the server rules for one product file per folder, nested sub-products at any depth, defaults, people and slugs, the products API (GET and POST /api/v1/products, GET /api/v1/products/{id}), Products in the sidebar and Home, New product… in the New menus, product search hits, outward reference pins with Used in on pinned assets, the MCP tools product_list and product_get with the diagram-tool refusals, and products in the MCP skill's reuse order. Evidence: everything landed on main; the last landing is 94d23ce3. gate --full on 47633d0f found 10 unit failures. Eight were stale menu pins, fixed by 94d23ce3. Two MCP pins were already fixed by later main commits. gate --full on 94d23ce3 was still running at retirement time. gate --db all on 47633d0f failed 4 suites: managed-document-kind, managed-template-import, managed-mcp-document-write and managed-free-personal. All four are in the folder-rules area (Components/Catalog refusals, free-form Personal) owned by the free-folders work DG-297 to DG-301. They are not in these items' files. The full browser walk on 47633d0f was still running. Product walk steps (productPageWalk, productEditWalk, productUsedInWalk) passed 90/0 on 6ab33a16.

**Planned vs delivered:** The cards-and-tabs product page planned here was rejected by the owner on 2026-10-31 and removed before landing; the one-page reading page is DG-257's (8188b416), and a product folder now opens it.

**Known gaps:** The sidebar draws the Package glyph for a product folder rather than the product's default icon. The trail falls back to the parent product alone while the folder index has not loaded. The results of gate --full on 94d23ce3 and of the full browser walk on 47633d0f (which includes productTreeWalk) are not claimed here.

**Where the code lives:**

- `server/managed/`
- `src/managed/product/`
- `mcp/skills/atlas/`

### DG-257 — Product page: one reading page, then editing in place

Completed 2026-11-01. Roadmap item: [DG-257](/Roadmap/completed/DG-257-product-page/item.md).

**Shipped:** Product page: a product file opens on one reading page built from the owner's editorial concept of 2026-10-31: its own trail, a header with the icon once, name, summary, Edit product, Copy reference (the ::product directive) and the update date; the illustration, the documentation as page content, the presentation header with Present, and the gallery (three tiles, View all, the ordered lightbox); a facts column with people by category with avatars, attributes, the catalog link, sub-products with Show all and Used in; container-query geometry down to a phone layout with 44 px targets; a bare product shows its header alone; loading, failed (with Retry) and restricted states. Editing in place on the same page: name and summary in the header, defaults through the scope-locked picker, gallery order, add and remove, people and attributes (comments and key order kept), sub-product reorder, Move out… and Move here…, with the draft lock, presence and Save/Discard; MCP product_set_default, product_people_set, product_children_set and product_gallery_set. Evidence: everything landed on main; the last landing is 94d23ce3. gate --full on 47633d0f found 10 unit failures. Eight were stale menu pins, fixed by 94d23ce3. Two MCP pins were already fixed by later main commits. gate --full on 94d23ce3 was still running at retirement time. gate --db all on 47633d0f failed 4 suites: managed-document-kind, managed-template-import, managed-mcp-document-write and managed-free-personal. All four are in the folder-rules area (Components/Catalog refusals, free-form Personal) owned by the free-folders work DG-297 to DG-301. They are not in these items' files. The full browser walk on 47633d0f was still running. Product walk steps (productPageWalk, productEditWalk, productUsedInWalk) passed 90/0 on 6ab33a16.

**Planned vs delivered:** The tabbed page with default-asset cards was superseded by the owner's one-page editorial concept (2026-10-31). The editing behaviours not yet decided by the owner were built as supervisor defaults; the owner's answers moved to DG-123 (pilot acceptance). Fixes after landing: the page's top bar shows no folder beside the tab's name (c2ba86ed), and an open document shows the children a move rewrote before the next edit (89b6e144).

**Known gaps:** The inline slide with Previous/Next waits for DG-223 (presentations on reveal.js), which is still planned; the page shows the presentation's header and Present. The owner's answers on the supervisor-default editing behaviours are in DG-123. The results of gate --full on 94d23ce3 and of the full browser walk on 47633d0f are not claimed here.

**Where the code lives:**

- `src/managed/product/`
- `server/managed/mcp/product-tools.mjs`

### DG-258 — Product catalog binding, the ::product directive and Used in

Completed 2026-11-01. Roadmap item: [DG-258](/Roadmap/completed/DG-258-product-catalog-binding/item.md).

**Shipped:** Product catalog binding, the ::product directive and Used in: a product file's catalog key binds one Public catalog entry (unique both ways, refused at save with the owning product's name); publishing the product, or republishing its default icon, projects the icon into the bound entry through the DG-129 administrator-write path; the catalog page and catalog_get name and link the product; ::product{ref show=card|icon|name} and the documentation include render in the editor, preview, published viewer and PDF; the usage read GET /api/v1/products/{documentId}/uses and the MCP tool product_uses (migration 058); and the Used in block on the Product page with counts, representative links and View all. Evidence: everything landed on main; the last landing is 94d23ce3. gate --full on 47633d0f found 10 unit failures. Eight were stale menu pins, fixed by 94d23ce3. Two MCP pins were already fixed by later main commits. gate --full on 94d23ce3 was still running at retirement time. gate --db all on 47633d0f failed 4 suites: managed-document-kind, managed-template-import, managed-mcp-document-write and managed-free-personal. All four are in the folder-rules area (Components/Catalog refusals, free-form Personal) owned by the free-folders work DG-297 to DG-301. They are not in these items' files. The full browser walk on 47633d0f was still running. Product walk steps (productPageWalk, productEditWalk, productUsedInWalk) passed 90/0 on 6ab33a16.

**Planned vs delivered:** The Used in tab of the earlier tabbed product page became a block in DG-257's facts column, following the owner's one-page design of 2026-10-31. The Used in walk binds a catalog entry nothing uses yet (6ab33a16).

**Known gaps:** The results of gate --full on 94d23ce3 and of the full browser walk on 47633d0f (which includes productBindingWalk) are not claimed here.

**Where the code lives:**

- `server/managed/`
- `src/managed/product/`
- `src/managed/figures/product-embed.tsx`

### DG-259 — Create product from catalog entry and organization starter products

Completed 2026-11-01. Roadmap item: [DG-259](/Roadmap/completed/DG-259-product-seeding/item.md).

**Shipped:** Create product from catalog entry and organization starter products: "Create product from this entry" on a catalog entry and "From catalog entry…" wherever New product… is offered make the folder, the bound product file and an Image asset from the entry's icon in three checked steps, refusing an entry already bound (POST /api/v1/products/from-catalog, createProductFromCatalog, contract 1.20.0); a product whose icon the Image check refuses shows its entry's built-in icon; the Public starter content seeds Analytics › Analytics Cloud (Answers Assistant, Analytics, Automation Service) and Data Integration › Data Integration Cloud, bound and iconed, once per tenant (starter group products, migration 061); the release catalog gains the analytics-cloud entry, delivered by a receipted startup correction or, for a converted catalog, by the starter seed. Evidence: everything landed on main; the last landing is 94d23ce3. gate --full on 47633d0f found 10 unit failures. Eight were stale menu pins, fixed by 94d23ce3. Two MCP pins were already fixed by later main commits. gate --full on 94d23ce3 was still running at retirement time. gate --db all on 47633d0f failed 4 suites: managed-document-kind, managed-template-import, managed-mcp-document-write and managed-free-personal. All four are in the folder-rules area (Components/Catalog refusals, free-form Personal) owned by the free-folders work DG-297 to DG-301. They are not in these items' files. The full browser walk on 47633d0f was still running. Product walk steps (productPageWalk, productEditWalk, productUsedInWalk) passed 90/0 on 6ab33a16.

**Planned vs delivered:** Create from a catalog entry runs as three steps, each its own transaction, instead of one transaction (owner 2026-10-31). The earlier separate fixture icon for Automation Service was superseded by showing the entry's catalog icon (owner 2026-10-31). The eight stale menu pins that gate --full on 47633d0f found were updated for "From catalog entry…" after "New product…" (94d23ce3).

**Known gaps:** The results of gate --full on 94d23ce3 and of the full browser walk on 47633d0f (which includes productFromCatalogWalk) are not claimed here.

**Where the code lives:**

- `server/managed/product-from-catalog.mjs`
- `server/managed/starter-product.mjs`
- `server/managed/starter-seed.mjs`
- `src/managed/product/`
- `src/managed/product-from-catalog.ts`

### DG-260 — Profile-kind foundation and the Projects slot

Completed 2026-10-26. Roadmap item: [DG-260](/Roadmap/completed/DG-260-profile-kind-foundation-projects/item.md).

**Shipped:** Projects exist as a profile kind: a folder plus a project file (one per folder, its name renaming the folder, the folder's own rename refused), created from the New menu in Personal › Documents or by an administrator in the fixed Public › Projects slot (migrations 047 and 048), with a project page (header, tabs, Form/Source, organizer, People with Make co-owner, the folder-scoped picker and upload), search fields, pins that follow its references, a Used in route, MCP project_list/get/create/set and spec_guide kind project; publishing the folder rewrites its references to the Public copies. Evidence: squash d1e654e4 on fd4d0ef7, pnpm gate --full green (344 s, stamped), managed-projects DB suite 10/10 with fail-without-fix proof for the rename and one-file refusals, earlier branch DB run (85 suites plus managed-store 22/22, 7/7) accepted by the supervisor, walk step 21p2 projectsWalk 184/184 (create, publish, Public page in organization Dark, organization Light and phone width).

**Planned vs delivered:** The reference picker gained a choose mode on DG-195's split ReferencePickerPanel rather than on the old dialog; the Home section page reads Folder.profile rather than the listProjects route (the DG-261 board replaces it); a reader of the publication alone gets a PublishedDocumentItem document and no ETag, and ProjectCard carries etag and permissions.setStage.

**Known gaps:** The products picker stays empty until the Products kind exists (DG-256).; The Releases picker offers every readable document, not only release-notes documents.; The Gallery adds images by upload only, not by picking existing images.; On phone width the page tabs wrap to two rows.; The pins assertion has no isolated fail-without-fix proof: the same references block validates and pins.; Public projects cannot hold contributors (folders in Public take co-owner grants only); raised before DG-262.

**Where the code lives:**

- `server/managed/`
- `src/managed/project/`
- `src/managed/profile/`
- `src/managed/reference-picker/`

### DG-261 — Projects board: Kanban, cards, filters, stage moves

Completed 2026-10-27. Roadmap item: [DG-261](/Roadmap/completed/DG-261-projects-board/item.md).

**Shipped:** Public › Projects opens the Kanban board (Planning, Building, Testing, Released, Archived behind Show archived) with the designed cards, Follow and Open on hover, server-side filters persisted per person, a Board/List switch, Mine overlaying the person's drafts, drag-to-stage for owner and co-owners published in one request with an optional Archive reason, project cards in the Explorer grid, the ::project directive and reference_search want: "project" (5e5d3a7b; Follow on the card and the page stepper made usable outside the form by DG-262, 623d3bc8). Evidence: pnpm gate --full green on 623d3bc8; walk steps projectsWalk, projectsBoardWalk and projectsPeopleWalk green (tag and product filter, drag, Mine, organization Dark and Light, phone stage tabs, Explorer grid card).

**Planned vs delivered:** Follow on the card arrived with DG-262's follows, so the item was retired with DG-262's landing instead of its own.; The page's stage stepper rendered read-only outside the profile form until DG-262 (623d3bc8) passed the editor's rights through; the board's drag was the only working move before that.

**Known gaps:** The page's stage stepper has no walk check of its own; only the board drag is walked (supervisor 2026-10-27).; Earlier logged gaps stand: server type declarations lack project among reference kinds, no settings window for ::project in the visual editor, no Home Projects tile in hosted mode, the Explorer grid matches only the first 100 projects per read and shows an old stage until reload, PDF print and Markdown zip of ::project not checked by hand.

**Where the code lives:**

- `src/managed/project/`
- `src/managed/stage-drop.ts`
- `server/managed/project-services.mjs`

### DG-262 — Project page flows: apply to contribute, owner transfer, follow, releases

Completed 2026-10-27. Roadmap item: [DG-262](/Roadmap/completed/DG-262-project-page-people-follow-releases/item.md).

**Shipped:** Project pages: apply to contribute with owner approve or decline in the inbox (one transaction with the co-owner grant), owner hand-over by the owner or an administrator, a suspended owner's Public project in the administrators' orphaned list, Follow and Unfollow on the page and the board card with inbox entries per release and stage move, the Releases tab from a release-notes document with Add release, and the MCP tools project_stage_set, project_apply, project_application_decide, project_follow and project_release_add (623d3bc8, 7af55674; gate --full green on both; DB managed-projects 22/22; walk projectsWalk, projectsBoardWalk, projectsPeopleWalk 76/76)

**Planned vs delivered:** ProjectCard gains following (nullable, required), which RS-23 contract section 4 does not list; Email for follows waits on DG-150 (owner decision 2026-10-26); Follow ships with inbox entries only

**Known gaps:** The first copy of a releases document into Public by folder publication sends no project-release inbox entry; project_release_add creates and attaches the releases document in two transactions; Follow and unfollow are not written to the audit log; The release parser does not skip fenced code blocks; Whether an administrator may approve applications to an orphaned project is undecided; Approving an application and changing contributors or owner save the project head unpublished; Removing a contributor has no confirmation; Add release appears only when a releases document is named; a board card infers membership from owner and session

**Where the code lives:**

- `server/managed/project-services.mjs`
- `server/managed/folder-services.mjs`
- `server/managed/mcp/project-tools.mjs`
- `src/settings/releases-from-document.ts`

### DG-263 — Projects seeding and pilot: Atlas as the first project

Completed 2026-10-27. Roadmap item: [DG-263](/Roadmap/completed/DG-263-projects-seeding-pilot/item.md).

**Shipped:** A new server's starter content puts Atlas on the Projects board as the first project: project file (software, released, tags platform and presales, links to the repository and the hosted instance), about document, a releases document written at build time from the About Atlas release notes in the contract §6 grammar, and the logo as an Image document, all published by the seeding administrator; a server seeded earlier receives it once (ecdce97e, migration 052). Evidence: pnpm gate --full green on ecdce97e; gate --db green on the 42 suites it touches directly; walk starterWalk, projectsWalk, projectsBoardWalk, projectsPeopleWalk 126/126 with the new Atlas-on-board checks.

**Planned vs delivered:** Releases come from RELEASE_NOTES (src/settings/release-notes.ts), not CHANGELOG.md: the only one is the R0/R1 engineering log without versions (supervisor decision 2026-10-27, overnight rule; owner confirms in DG-123).; The about text is PRODUCT.md §1's outcome paragraph, because the first paragraph says the platform is not yet deployed; one migration (052) widens the starter_deliveries key check by projects/.; The owner's fidelity review and the gallery screenshots moved to DG-123 (pilot acceptance); no gallery is seeded yet.

**Known gaps:** No gallery screenshots ship; pictures placed in src/settings/atlas-project/gallery/ seed with no code change.; pnpm image:managed and pnpm smoke:managed were not run on the branch (the release gate runs them).; The seeded logo also lists under the About Atlas document's Media, as every upload through the real service does.

**Where the code lives:**

- `server/managed/starter-project.mjs`
- `server/managed/starter-seed.mjs`
- `src/settings/release-notes-document.ts`
- `src/settings/atlas-project/`

### DG-264 — Unit tests start Vite without sharing its cache

Completed 2026-10-26. Roadmap item: [DG-264](/Roadmap/completed/DG-264-unit-test-vite-cache/item.md).

**Shipped:** Unit tests start Vite through scripts/tests/helpers/vite-server.mjs (ssrTestServer/testViteServer): each server gets its own cache directory, removed on close, no dependency discovery and no HMR socket in middleware mode, so parallel test files no longer fail each other with ENOTEMPTY on node_modules/.vite/deps or 'Port 24678 is already in use'; a guard test names any test or test-imported script that calls Vite's createServer directly (e7f77979; gate --full green 343s, 6797 tests = base 364597a2's 6793 + 4 guard tests, 0 failed; managed-mcp DB suite 27/27).

**Planned vs delivered:** Swept 82 files, not the 75 first counted: 3 test files with a lazy import('vite'), the managed-mcp integration test, and the 3 scripts tests import (layout-baseline, layout-quality, acts-measure).; The first full gate caught session-contract relying on vite.config.ts; configFile: false now applies only in ssrTestServer, and a guard test fails if testViteServer forces it.; Reproduction kept as scripts/vite-cache-race.mjs: old way 23 and 21 of 24 processes failed in two runs, helper 0 of 24.

**Known gaps:** The dev harness (scripts/dev-managed.mjs) and the browser probes keep Vite's createServer: the harness already sets its own cache, and the probes serve browsers that need optimized client dependencies.

**Where the code lives:**

- `scripts/tests/helpers/`

### DG-265 — DB suites run in the full run's order when selected

Completed 2026-10-27. Roadmap item: [DG-265](/Roadmap/completed/DG-265-db-suites-run-in/item.md).

**Shipped:** The DB runner takes a --suite selection in the full run's order (the store suite first), wherever the gate or a person lists it; --list prints that order. Evidence: db-suite-order.test.mjs (fails with the old given-order splice), a real run of --suite managed-comments,managed-store that ran store first and passed both.

**Planned vs delivered:** The fix sits in the runner, not the gate: one ordered list (scripts/db-suites.mjs) serves the full run, the gate and direct --suite runs alike; a test keeps the list equal to scripts/integration/.

**Known gaps:** None.

**Where the code lives:**

- `scripts/db-suites.mjs`
- `scripts/test-managed-db.mjs`

### DG-267 — History paging survives unrelated tenant changes

Completed 2026-11-02. Roadmap item: [DG-267](/Roadmap/completed/DG-267-history-paging-per-document-epoch/item.md).

**Shipped:** History lists (history.list, revisions.list, MCP history_list) keep paging through sign-ins, creates and changes elsewhere: cursors bind a per-document access stamp (d1: + SHA-256 over the document, its folder ancestry, grants and the reader's access outcome) instead of the tenant-wide policy epoch, and restart only when this document's access changes (f2854744)

**Planned vs delivered:** Evidence: proof on main ef5033a3 (2026-11-02): DB managed-history-routes green incl. subtest 'history cursors survive unrelated tenant changes and restart on this document's access (DG-267)'; full walk historyTimelineWalk passed incl. a colleague's sign-in and creates during Load older with no 'The list changed'; fail-without-fix: reverting history-services.mjs fails the new subtest (8/10, 400 on page 2); No migration and no cursor format change; cursors issued before deploy are refused once

**Known gaps:** MCP history_list paging across an unrelated change is not tested on its own (same scan() path as the routes); Trash then restore followed by continued paging is not tested end to end

**Where the code lives:**

- `server/managed/history-services.mjs`

### DG-268 — Document chart comments name their chart

Completed 2026-11-22. Roadmap item: [DG-268](/Roadmap/completed/DG-268-document-chart-comment-identity/item.md).

**Shipped:** Document chart comments name their chart: charts carry a hidden id written by the visual editor, chart anchors take chartId (chartIndex for an older chart without one) and re-anchor by id across reorders and retitles; proven by DB suites with two charts in one section and the document comments walk.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- Not recorded.

### DG-269 — Lockout warning for documents and images that embed a part

Completed 2026-11-22. Roadmap item: [DG-269](/Roadmap/completed/DG-269-lockout-document-embeds/item.md).

**Shipped:** The lockout warning of a move or a narrower folder access list also counts Markdown documents that embed a moved diagram, component or story (::diagram, ::story, ::element) or show a moved Image asset (ws/ images), and Image assets as moved parts; readers of such a document are warned about before they lose it. Proven on cab9dda7: managed-move-lockout 10/10; with documents dropped from the use query, the two document subtests fail.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- `server/managed/move-lockout.mjs`
- `scripts/integration/managed-move-lockout.test.mjs`

### DG-270 — Operator export overall time limit

Completed 2026-11-02. Roadmap item: [DG-270](/Roadmap/completed/DG-270-operator-export-time-limit/item.md).

**Shipped:** An operator export (preview or apply, with or without history) stops as a whole after 15 minutes (OPERATOR_EXPORT_LIMITS.maxDurationMs, the G-REVOCATION window) with deadline-exceeded, including inside the receipt transaction, which rolls back; export-managed --time-limit <minutes> may only shorten it (1-15, larger is a usage error, exit 2); out of time the command exits 1, says how to export a smaller part and writes no output directory (1cd6a0b6)

**Planned vs delivered:** Evidence: proof on main ef5033a3 (2026-11-02): gate --full green including the 7 unit tests of managed-operator-export-deadline.test.mjs (limit, shorten only, no further transaction, CLI message, exit 1 with nothing written); DB managed-operator-export green including the deadline-exceeded preview, apply and receipt-transaction cases; fail-without-fix: 5 of 7 unit tests and the DB receipt case fail without the change

**Known gaps:** pnpm image:ops / smoke:ops and a real 15-minute export against a large tenant were not run

**Where the code lives:**

- `server/managed/operator-export-services.mjs`
- `scripts/export-managed.mjs`

### DG-271 — Document comment marks in every view

Completed 2026-11-05. Roadmap item: [DG-271](/Roadmap/completed/DG-271-document-comment-marks-every-view/item.md).

**Shipped:** Document comments draw their marks and chips in the source editor's split view, the edit-mode result-only layout, the paged view and presentation mode; side-by-side pages draw marks only, presentation is read-only with the comments reader, and its chips give way while the reader is open (025141a3d, after DG-268's chart anchor; walk documentCommentMarksEveryViewWalk passed light and dark on 2026-11-05; gate --full green at 40c2545d, --db all green at 241404a0).

**Planned vs delivered:** Three layout defaults were supervisor decisions on 2026-11-02 (marks only for side-by-side pages, read-only presentation, chips give way to the open reader); the owner may overrule them.

**Known gaps:** None.

**Where the code lives:**

- `src/comments/`

### DG-272 — Document comments: right-click on a word, one panel, button by Edit

Completed 2026-10-27. Roadmap item: [DG-272](/Roadmap/completed/DG-272-document-comments-owner-fixes/item.md).

**Shipped:** A right-click on a document's text, in View and Edit mode, selects the word under the pointer (or keeps the selection the click is inside) and offers Add comment on it; Contents and Comments are tabs of one 18rem Inspector panel (title = active tab, X closes, phone = full-width overlay); the document's Comments button sits right of Edit, as on diagrams (012977c0; pnpm gate --full green and stamped on tree 0006da22; walk slice 253/253 incl. light, dark and 390 px; 6 unit tests fail without the right-click fix)

**Planned vs delivered:** Two existing walk checks changed with the layout: the inspector-panel count counts open panels only (closed ones stay mounted), and the chart's chips, now full width beside one panel instead of compact, are checked as a stack hanging under the axis

**Known gaps:** The comment panel's own redesign (cards, inline replies, filters) is a separate item, built next

**Where the code lives:**

- `src/managed/document-contents-panel.tsx`
- `src/interaction/`
- `src/comments/`
- `src/shell/top-bar.tsx`

### DG-273 — Comment panel redesign: one shared panel of cards with inline replies

Completed 2026-10-27. Roadmap item: [DG-273](/Roadmap/completed/DG-273-comment-panel-redesign/item.md).

**Shipped:** The Comments panel on diagrams, documents and catalog assets is one list of cards: a card expands in place to show its replies on a thin thread line with the reply field (one card open at a time; closed cards show the first comment, N replies and a small Reply link); Open / Resolved / All pills with a search box under them; Everyone / Mine / Mentions and Position / Recent in a filter menu; a check mark resolves and a more menu holds Edit, Copy link and Mute; suggestion cards show struck and inserted text with Accept / Reject; an empty panel shows a picture, No comments yet and how to add one. Commit 85a5098d; pnpm gate --full green and stamped on tree 7067a6a6; walk steps draftLockWalk, diagramCommentsWalk, commentSearchWalk, diagramCommentMarksWalk, assetCommentsWalk, documentCommentsWalk, documentCommentsReaderWalk, documentSuggestionsWalk 340/340 with screenshots in light, dark and phone width; comments-panel-list test 3 fails with the keep-open line reverted.

**Planned vs delivered:** Inline replies expand one card at a time instead of showing every card's replies (batch supervisor decision 2026-10-27, owner away). The separate thread page and its All comments back button are gone; the walk now collapses the card in place, and Copy link is checked through the more menu.

**Known gaps:** An inbox link to a resolved thread does not open the Comments panel (found by DG-218's parked walk, step 38); the link opening path in the diagram and document hosts is unchanged.; Showing every card's replies at once (all cards expanded) is left for later.

**Where the code lives:**

- `src/comments/`

**Addendum (2026-10-28):** After the owner rejected this first version's look, commit 949bdcad (2026-10-27) replaced the panel's visual design: a tinted panel whose header, composer, search, filter and pills stay fixed while only the list scrolls; raised cards that lift on hover; the open card marked by a primary edge with its reply field inline; soft-tint pills, long bodies clamped with Show all, and avatars on replies. Thread summaries gained participantIds and participantCount, so cards show a participant stack, the panel heading shows who commented, and canvas pins show their authors' avatars. Covered by a PostgreSQL test of the new fields and two walk checks (heading count and stack, participants label).

### DG-274 — One avatar colour from identity everywhere

Completed 2026-10-29. Roadmap item: [DG-274](/Roadmap/completed/DG-274-avatar-colour-identity/item.md).

**Shipped:** Every person's avatar initials take one ink hashed from their id (personInk, FNV-1a mod 6) on every hosted surface (comment cards and chips, admin, explorer, access and share dialogs, project cards, page and people, Home, document hero, editing banner, history, mentions, pickers, Settings profile and the sidebar account row), and an open thread's marks draw in the author's same ink; evidence: commit 3962e4c2, pnpm gate --full green in 534s stamping tree 3cbccd8c, pnpm gate --db green (managed-backup) per supervisor, unit tests in scripts/tests/person-surfaces-avatars.test.mjs and scripts/tests/comment-marks-shapes.test.mjs, light and dark screenshots reviewed by the supervisor.

**Planned vs delivered:** Reverses DG-207-b (stored ink wins) by owner decision 2026-10-29 (option B, one avatar colour everywhere): subjects.marker_color is still stored and sent as markerColor, but no colour reads it, so every commenter's colour changed once and two people may share an ink.; The initials letters mix 45% ink instead of DG-273's 50%, because the light coral initials read 4.44:1 at 50%; every ink now clears 4.5:1 in light (4.7-6.2:1) and dark (5.6-6.0:1). The six-ink palette is unchanged.; Two avatars the design system draws itself also take the wash: the Settings profile picture (inline) and the sidebar NavUser row (data-person-ink wrapper plus one rule in src/index.css).

**Known gaps:** A resolved thread's marks and author avatar stay pencil grey (owner confirmed 2026-10-29: no change); people not known by id (handed-over folder former owners, groups) keep grey initials.; No server change and no migration: markerColor stays in the API, database and backup export.

**Where the code lives:**

- `src/comments/marks/ink.ts`
- `src/managed/person-avatar.tsx`
- `src/comments/`
- `src/settings/profile-section.tsx`
- `src/shell/access-section.tsx`

### DG-275 — User actions survive an in-progress catalog conversion

Completed 2026-10-29. Roadmap item: [DG-275](/Roadmap/completed/DG-275-catalog-conversion-race/item.md).

**Shipped:** A Move, a create or a save no longer fails while an administrator's Public read converts catalog files into Public/Catalog documents. Catalog slot registration and release run in a new exclusive 'registry' transaction mode that does not advance the policy epoch, so outstanding move previews stay valid (a real policy change still invalidates them); create, save, createImage, createTemplate and linkComponent prepare again, every check included, at most three attempts in all, when the only refusal was a changed catalog registration namespace. No migration. Proof: DB suite managed-catalog-conversion-race (fails without the fix: move 409, create and save 412); walk steps createTemplateWalk, lockoutWarningWalk and handoverWalk pass alone without the catalogConverted setup (71/71 checks).

**Planned vs delivered:** The administrator grant 409 for a person who never signed in has a separate cause (eligibility evidence comes only from a sign-in) and is unchanged; handoverWalk keeps Dana's sign-in.

**Known gaps:** The import, markdown-import, project, comment and image-asset paths call the prepared content commands directly without the bounded re-prepare, so a conversion that registers a catalog file mid-command still refuses them once with 412 precondition-failed.

**Where the code lives:**

- `server/managed/postgres.mjs`
- `server/managed/repositories/catalog.mjs`
- `server/managed/content-services.mjs`
- `server/managed/review-services.mjs`
- `server/managed/source-selection.mjs`
- `scripts/integration/managed-catalog-conversion-race.test.mjs`

### DG-276 — Asset owner hands over ownership

Completed 2026-10-29. Roadmap item: [DG-276](/Roadmap/completed/DG-276-asset-owner-handover/item.md).

**Shipped:** The owner of a shared asset, in Public or a shared folder, hands its ownership to another person from the Access dialog's existing Change owner panel, at once after the confirmation and with no accept step; folder owners and administrators keep Change owner, private drafts are refused by the server and offer nothing, the previous owner keeps only folder access, and the new owner gets an owner-handover inbox entry (migration 055). Every inbox row that names a person now shows that person's shared avatar. New read GET /api/v1/documents/{id}/owner gives a Public owner, who is only a reader, the owner and ETag. Proof: commit e22615f3; policy and inbox unit tests and DB suite managed-document-owner fail without the fix (subtests 6 and 7); walk steps ownerTransferWalk and publicOwnerHandoverWalk 70/70 with light and dark screenshots; pnpm gate --db green (75 suites) and pnpm gate --full green.

**Planned vs delivered:** Fixed a policy bug found on the way: an administrator named as the new owner of a Public asset was judged on administrator rights instead of their own folder access; the assignee access check now ignores administrator status.; Three older assertions changed because they asserted the former rule: the DB test no longer expects the owner 'former' to be refused, the write-routes test expects the owner GET to be mounted (POST and PATCH stay unmounted), and ownerTransferWalk now expects Chris, the owner, to be offered Change owner and his PUT to succeed.

**Known gaps:** A Public reader's Access dialog still says 'This diagram is owned by someone else.' because the publication read carries no owner name.; A published Public asset's owner is the approver or publisher, not the author, so the person who can hand it over may not be the author.; The full walk did not run on the branch, only the two owner steps; MCP exposes no handover operation.

**Where the code lives:**

- `server/managed/policy.mjs`
- `server/managed/folder-services.mjs`
- `server/managed/routes/documents.mjs`
- `server/managed/migrations/055-owner-handover-event.sql`
- `src/managed/access-owner.tsx`
- `src/managed/inbox-button.tsx`
- `scripts/integration/managed-document-owner.test.mjs`

### DG-277 — Walk steps own their state

Completed 2026-10-29. Roadmap item: [DG-277](/Roadmap/completed/DG-277-walk-steps-own-their-state/item.md).

**Shipped:** The browser walk's steps own the state they depend on: adminWalk and handoverWalk send Bea to Home before each reload, statsWalk and publicOwnerHandoverWalk take Dana's administrator role away for their run and give it back, and figureLightboxWalk sets aside and restores the stored document preview views (commit f274752e). Each fix is proven by an --only pair that fails without it and passes with it; pnpm gate --full green on f274752e (346 s).

**Planned vs delivered:** The one full sequential walk ran on 0c82f84c (3379/3386 checks), the commit before the publicOwnerHandoverWalk fix and the rebases onto main; that fix was proven by its own pair (71/72 without, 80/80 with), and the end-of-batch walk on main is the full proof of f274752e.; publicOwnerHandoverWalk (DG-276) was not on the original list; it failed in the full walk for the same reason as statsWalk and got the same fix. designChangesWalk got no walk change: DG-279 fixed it in the product.

**Known gaps:** createTemplateWalk still fails in the full walk because of a product bug: an icon upload republishes the catalog folder file, and a create that mixes parts pinned before and after it answers 400; tracked by DG-280.; reviewsModalWalk still fails in the full walk because of a product bug: after a document with proposals is deleted, proposal lists answer 404; tracked by DG-281.; publishedDrillInWalk failed in two full walks but passes alone and after adminWalk and handoverWalk; its cause is not found and the 28 steps between were not bisected, so it is treated as intermittent.; documentReferencesWalk, diagramDownloadWalk and documentContextMenuWalk failed in the 0c82f84c full walk; they were outside this item's list and were not investigated (the end-of-batch walk on main shows whether they fail there too).

**Where the code lives:**

- `scripts/tests/managed-e2e-browser.mjs`

### DG-278 — Session end brings the person back

Completed 2026-10-29. Roadmap item: [DG-278](/Roadmap/completed/DG-278-session-end-sign-in/item.md).

**Shipped:** When a signed-in page's session ends (a 401 authentication-required from any client: the managed client, and every same-origin /api/ fetch through one watcher), the page shows the existing sign-in screen once, keeping the address as the return path, instead of the in-place 'Your session has ended' message. Before leaving, the open managed editor's unsaved text (dirty, invalid, conflict or failed) is kept in this tab's session storage under the signed-in account, keyed by document id with its base revision; the planned move asks no 'Leave site?' once everything unsaved is kept. After the same person signs in, the document opens with the kept text as unsaved changes and autosave stores it; a head that moved since, or a conflict already shown, opens as the ordinary conflict and sends nothing. Text kept for another account is discarded unread; sign-out clears all kept text. The published-link view is a signed-in page and is under the same handler. Proof: commit b8dc50ec; unit tests scripts/tests/session-expiry.test.mjs 12/12, each fix piece fails its tests when reverted; walk step sessionExpiryWalk 25/25 in light and dark, failing without the fix, without the restore and without the planned-move exemption; pnpm gate and pnpm gate --full green.

**Planned vs delivered:** The published-link view's own 'expired' view stays as a fallback for pages where the handler never armed.; The walk step awaits the restored save after the editor check, so a missing restore fails by name instead of as a response timeout.

**Known gaps:** The kept text lives in this tab's session storage, so closing the tab before signing in again loses it.; Only the open editor's text is kept; with unsaved text also in another document or a diagram at another path, the browser's 'Leave site?' prompt still appears for the rest (unit tests only).; The DB suite this change reaches was not run on the branch; it is owed to the end-of-batch full DB run (pnpm gate --db all on merged main).; The full sequential walk did not run on the branch, only sessionExpiryWalk.

**Where the code lives:**

- `src/managed/session-end.ts`
- `src/managed/editing/kept-edits.ts`
- `src/managed/editing/managed-editing.ts`
- `src/managed/editing/use-managed-editing.ts`
- `src/managed/client.ts`
- `src/shell/sign-in-screen.tsx`
- `src/io/files.ts`
- `scripts/tests/session-expiry.test.mjs`

### DG-279 — Open pages follow design changes

Completed 2026-10-29. Roadmap item: [DG-279](/Roadmap/completed/DG-279-design-live-refresh/item.md).

**Shipped:** GET /api/catalog/design answers a strong ETag (the SHA-256 of its JSON) and 304 with no body when If-None-Match names it. The client design state, while a view uses it in a visible hosted tab, asks again every 4 s and on focus or visibility with If-None-Match, installs only a changed state so views lay out again, and stops after its first 401 (the session ended, DG-278); local mode and the PDF's ready() are unchanged. Tests: a client refresh unit test and a route ETag/304 test, both shown failing without the fix; designChangesWalk drops its two reader reloads and proves a reader's open Pages view follows a change and its undo without a reload, light and dark (58/58 on the branch, failing by name with the product fix reverted).

**Planned vs delivered:** A poll of the design state alone (option B) was chosen over riding on the 15 s catalog revision probe, which design changes do not move and which fails within a few seconds; the client does not import the session-end module (core folders may not import src/managed), so a page that already saw the session end asks at most once more and stops on that 401.

**Known gaps:** The server still computes the design state on every 4 s poll; the 304 only saves the body.; Every visible tab with a document open polls.; The full walk and the full DB run are owed to merged main.

**Where the code lives:**

- `server/managed/routes/catalog.mjs`
- `src/catalog/design-overrides.ts`
- `scripts/tests/design-live-refresh.test.mjs`
- `scripts/tests/managed-catalog-routes.test.mjs`
- `scripts/tests/managed-e2e-browser.mjs`
- `docs/managed-platform-contract.md`

### DG-280 — Catalog edits keep diagram creation working

Completed 2026-10-31. Roadmap item: [DG-280](/Roadmap/completed/DG-280-catalog-edit-keeps-create-working/item.md).

**Shipped:** An icon upload or removal, which republishes the catalog's folder file, no longer makes Create, Save or Publish answer 400 "Invalid request.": source pins are per catalog entry, so one create may carry several publications of the same catalog source file, while snapshots must still agree on each document's slot and each registered target, and an entry and the icon entries that supply its icon must pin the same source; the save's inspection, the stored manifest and the policy's closure traversal apply the same rule (catalogPinsProblem), every pin is still authorized on its own, and two linked diagrams that pin one entry differently are refused as 422 validation-failed with a catalog diagnostic naming the reference (6cdc284a). Proof: DB suite managed-catalog-mixed-pins fails without the fix (400 !== 201) and passes with it; walk --only catalogScopeWalk,documentTemplateWalk,catalogUploadWalk,createTemplateWalk green; the full walk on merged main dc3022e6 passed createTemplateWalk; pnpm gate --db all green on dc3022e6 (1577 s).

**Planned vs delivered:** The one-pin-per-catalog-document rule became one pin per catalog entry (decided 2026-10-29): older parts are not re-resolved to the newest publication, so no drawing changes and no migration is needed. The rule also had to cover the stored manifest and the policy's closure traversal, not only the compile, after review found the same 400 on a save across a catalog change.

**Known gaps:** The full walk on dc3022e6 ended 3425/3429: publishedDrillInWalk (known intermittent), documentGalleriesWalk, suggestionMenuWalk and documentCommentsWalk failed; none is a DG-280 step, and a separate investigation owns them.

**Where the code lives:**

- `server/managed/catalog-snapshot.mjs`
- `server/managed/content-compatibility.mjs`
- `server/managed/source-selection.mjs`
- `server/managed/repositories/catalog.mjs`
- `server/managed/policy.mjs`
- `scripts/integration/managed-catalog-mixed-pins.test.mjs`
- `docs/managed-catalog.md`

### DG-281 — Proposal lists survive a deleted document

Completed 2026-10-31. Roadmap item: [DG-281](/Roadmap/completed/DG-281-proposal-list-skips-deleted-documents/item.md).

**Shipped:** A proposal list whose page holds a proposal for a document in the Trash answers 200 and leaves that proposal out (a store not-found on the candidate's load is skipped and counted as examined; policy refusals and other failures still fail the page); the proposals are unchanged and listed again when the document is restored, so Reviews keeps working after a document with proposals is deleted (ec00c80b). Proof: DB suite managed-proposal-routes fails without the fix (404 !== 200) and passes 21/21 with it; walk --only surfaceMenusWalk,reviewsModalWalk 68/68 with the fix and red without; the full walk on merged main dc3022e6 passed surfaceMenusWalk and reviewsModalWalk; pnpm gate --db all green on dc3022e6 (1577 s).

**Planned vs delivered:** Delivered as planned; the suspected cause (scanPage in server/managed/read-services.mjs rethrowing one candidate's failed load) was confirmed, and only a store not-found is skipped rather than widening SCAN_SKIPPED_DENIALS.

**Known gaps:** Folder proposals that hold a trashed document are untested.; The full walk on dc3022e6 ended 3425/3429: publishedDrillInWalk (known intermittent), documentGalleriesWalk, suggestionMenuWalk and documentCommentsWalk failed; none is a DG-281 step, and a separate investigation owns them.

**Where the code lives:**

- `server/managed/read-services.mjs`
- `scripts/integration/managed-proposal-routes.test.mjs`
- `docs/managed-server.md`

### DG-282 — Gallery walk waits for its pictures

Completed 2026-10-31. Roadmap item: [DG-282](/Roadmap/completed/DG-282-gallery-walk-waits-for-pictures/item.md).

**Shipped:** The hosted walk's documentGalleriesWalk now waits until all ten gallery pictures (grid 3, feature 4, strip 3) have mounted and loaded before measuring the layout, and times out with the plain message 'all 10 gallery pictures mounted and loaded before measuring' instead of falling through; before, the tiles mounted before their pictures and an empty list passed every(), so the layout was measured on unloaded pictures (painted left and right null). Test-only change, no product change, the assertions that follow unchanged (cfce113f). Proof: the step was red alone at 97b07f2c, a8918aaf and dc3022e6; green alone twice with the fix (44.1 s, 42.8 s); red with only the wait reverted (same 'each feature picture fills its card's media area' failure as main) and green again when restored; pnpm gate and pnpm gate --full green on tree 2f195a36. suggestionMenuWalk and documentCommentsWalk, which also failed the full walk on dc3022e6, were each green alone twice: load flakes, no change made.

**Planned vs delivered:** No product change: a diagnostic poll sampled 10 tiles with 0 pictures while the old wait already passed, and screenshots after loading show the galleries drawn correctly in light and dark, so the fix is the walk's wait, not the gallery.

**Known gaps:** The new timeout message has never been seen in a real run: the pictures always arrived in time.; Why the pictures mount after their tiles has not been explained; the wait covers it without finding the cause.; No full walk on main has run since this change; the end-of-batch walk shows whether documentGalleriesWalk, suggestionMenuWalk and documentCommentsWalk pass together.

**Where the code lives:**

- `scripts/tests/managed-e2e-browser.mjs`

### DG-297 — Free-form Personal and kind-free placement

Completed 2026-11-02. Roadmap item: [DG-297](/Roadmap/completed/DG-297-free-form-personal/item.md).

**Shipped:** Personal is free-form: the fixed Diagrams, Documents, Components and Catalog folders became ordinary folders (migration 059, ids, contents, grants and history kept), a new Personal area starts empty, every kind can be created in, copied to and moved into any Personal folder, items stay where they are made, and New and MCP create default to the open folder or the Personal top.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** Live check on real data after the next release (migration 059 keeps every person's former fixed folders and their contents): moved to DG-123 pilot acceptance.

**Where the code lives:**

- `server/managed/content-services.mjs`, `server/managed/folder-services.mjs`, `server/managed/asset-kinds.mjs`, `server/managed/migrations/059-free-form-personal.sql`
- `server/managed/mcp/` (create defaults)
- `src/home/create-dialog.tsx`, `src/explorer/explorer-new-items.tsx`

### DG-298 — Public's five sections: Products, Assets, Projects, Templates, Examples

Completed 2026-11-02. Roadmap item: [DG-298](/Roadmap/completed/DG-298-public-five-sections/item.md).

**Shipped:** Public has five fixed sections, Products, Assets, Projects, Templates and Examples: the former Diagrams, Documents and Components sections moved below Assets as ordinary folders (migration 063), Assets takes any folder structure, items are placed by kind and section, components are found anywhere, and Publish to Public starts on Public / Assets / Diagrams.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** Live check on real data after the next release (migration 063 moves the former sections below Assets with their contents): moved to DG-123 pilot acceptance.

**Where the code lives:**

- `server/managed/content-services.mjs, server/managed/folder-services.mjs, server/managed/asset-kinds.mjs, server/managed/migrations/063-public-assets.sql`
- `src/managed/areas.ts, src/managed/navigation.tsx, src/managed/create-target.ts, src/managed/promote-target.ts`

### DG-300 — Shared with me as each person's own tree

Completed 2026-11-02. Roadmap item: [DG-300](/Roadmap/completed/DG-300-shared-with-me-own-tree/item.md).

**Shipped:** Shared with me is each person's own tree (migration 060): every shared folder or single asset appears exactly once, new ones loose at the top, Everyone-signed-in items in one group; people make, rename, move and delete their own folders there and move items between them, with no remove action; deleting a folder returns its items to the top; the arrangement is private to its person (administrators included) and only the backup role reads it; API, MCP tools and the existing sidebar, Explorer, Move dialog and drag handle it.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** Live check on real data after the next release (migration 060 creates every person's arrangement): moved to DG-123 pilot acceptance.

**Where the code lives:**

- `server/managed/routes/shared-arrangement.mjs, server/managed/mcp/shared-arrangement-tools.mjs, server/managed/backup-export-services.mjs, server/managed/migrations/060-shared-arrangement.sql`
- `src/explorer/explorer-items.ts, src/explorer/explorer-store.ts, src/explorer/explorer-panel.tsx`

### DG-301 — Share a single asset

Completed 2026-11-02. Roadmap item: [DG-301](/Roadmap/completed/DG-301-share-single-asset/item.md).

**Shipped:** A single diagram or document can be shared on its own with named people or groups (migration 065): the colleague gets the branded sharing email and finds it loose at the top of Shared with me; API and MCP tools manage the grant. Owner decision 2026-11-01: editors keep opening, saving, renaming, restoring and sharing a diagram whose pinned part they cannot read; the part is drawn as not available, named nowhere, its pin stays byte-identical, and its own history, compare and copy stay closed.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** Live checks after the next release: the sharing email sent from the sharer's own mailbox on the live server, and migration 065 on real data: moved to DG-123 pilot acceptance.

**Where the code lives:**

- `server/managed/asset-services.mjs, server/managed/atlas-email.mjs, server/managed/policy.mjs, server/managed/read-services.mjs, server/managed/source-selection.mjs, server/managed/migrations/065-asset-grants.sql`
- `src/managed/access-dialog.tsx, src/managed/access-people.tsx, src/managed/asset-access.ts, src/explorer/shared-actions.tsx`

### DG-308 — User feedback: marked-up screenshots filed as GitHub issues

Completed 2026-11-02. Roadmap item: [DG-308](/Roadmap/completed/DG-308-user-feedback-to-github/item.md).

**Shipped:** The lightbulb left of the notification bell freezes the screen as a PNG rendered in the browser (screen-share fallback) and opens a full-screen overlay with Box, Arrow, Pen, Undo and Delete, numbered marks and a comment per mark; Send files one GitHub issue per submission (Bug or Feature request, numbered mark comments, page, document, version, browser) with the screenshot committed to the atlas-feedback branch; the token is sealed with the deployment keyring and never returned; My feedback on the Personal tab and the administrator Feedback tab (repository, token, connection test, every submission, Resend) (bc595fa5, 3c9985aa, walk checks 465b2ac8, tooltip fix d04def34)

**Planned vs delivered:** Evidence: proof on main ef5033a3 (gate --full green; DB managed-feedback 12/12; full walk feedbackWalk passed); feedbackCaptureWalk on d04def34 green in focused reruns (atlasLinksWalk,feedbackCaptureWalk 110/110; feedbackWalk,feedbackCaptureWalk,feedbackFixesWalk 74/74): capture on a diagram canvas, the YAML editor and a Markdown document, Undo, Delete selected mark and Escape's Discard this feedback? pressed in the browser, each check shown failing against a broken product; Undo takes back the last mark's comment first, then the mark (two presses); The central walk on 465b2ac8 found the lightbulb's tooltip left open after the overlay handed focus back, covering Edit; fixed in d04def34 (tooltip on keyboard focus only, as on the document tabs) with a fail-without-fix unit test

**Known gaps:** The screen-share fallback (getDisplayMedia), used only when the in-browser capture fails, is not exercised by any test

**Where the code lives:**

- `src/feedback/feedback-button.tsx`
- `src/feedback/feedback-overlay.tsx`
- `src/feedback/capture.ts`
- `server/managed/feedback-services.mjs`

### DG-309 — Feedback fixes announced: release notes, inbox and email

Completed 2026-11-02. Roadmap item: [DG-309](/Roadmap/completed/DG-309-feedback-fixes-announced/item.md).

**Shipped:** A release note can list the feedback it fixed (issue number, kind, plain title) and /release proposes the atlas-feedback issues closed since the previous release; About Atlas and the Atlas project's releases document show a collapsed 'Fixed from your feedback (n)' subsection with titles only; on a new version's first start the named feedback rows are marked fixed once, idempotent across replicas, each submitter gets one inbox notice per release opening the notes at that release, My feedback shows 'Fixed in <version>', and the administrator Feedback tab sends one fix notice email per submitter from the pressing administrator's mailbox, never twice (2698d0df, walk check 465b2ac8)

**Planned vs delivered:** Evidence: proof on main ef5033a3 (gate --full green with release-notes-document, settings-ui, managed-feedback and feedback-ui tests; DB managed-feedback 12/12; full walk feedbackFixesWalk passed); the collapsed fold checked in the browser by feedbackFixesWalk with a walk-only release note injected into the page (never shipped), green in the whole walk on 465b2ac8 and in focused reruns on d04def34 (74/74), each check shown failing against a broken product

**Known gaps:** A real fix notice email from an administrator's mailbox was not sent (the walk's hosted mode has no mail); moved to pilot acceptance DG-123; No shipped release note carries fixedFeedback yet; the fold is checked with a walk-only note

**Where the code lives:**

- `src/settings/release-notes.ts`
- `server/managed/feedback-services.mjs`
- `src/feedback/feedback-lists.tsx`

### DG-311 — Product page fits the shared layout; icon and asset pickers fixed

Completed 2026-11-02. Roadmap item: [DG-311](/Roadmap/completed/DG-311-product-page-fits-the/item.md).

**Shipped:** Product page fits the shared layout: its folder trail is the top bar's (the same as a document's in that folder, compact with the whole path on hover when nested), the Form/Source switch sits in the toolbar centre, Edit product and Copy reference are gone, and the name is a document's title. In edit mode the header icon opens a menu: Choose from catalog… (defaults.icon takes catalog/<vendor>/<entry>, read back as iconCatalog; contract, server checks, PUT …/defaults and MCP accept it), Upload image… (SVG only, as a product icon is an SVG Image asset) and Remove icon. Documentation and illustration have New… beside Choose… (makes the file in the product folder, sets it as the default, opens it in its own tab). Product and project rows in the tree, tabs, lists and search draw their icon in a 16 px box; links on product and project pages go through the shared link layer; Details › Products names each product with its logo. Uploads on product and project pages work: the image-asset promote takes a product or project file as its source when the picture is the caller's own unexpired upload staged there (checked in the read and again in the writing transaction; reader, other person's, expired or elsewhere staging one 404, copy 409, other kinds 400, Markdown checks unchanged), and a saved product or project file re-reads its folder so the sidebar row shows the new name and icon. A fact's name field shows the label and writes the key (design review M8). Page view keeps its laid-out pages across a tab switch. Evidence: main 553068b2 (supervisor LAND, independent review PASS), with 0d143752 (row icons, link layer, Details › Products) and 0d6f12ff (Page view tab fix) before it; pnpm gate green; DB suites managed-products 17/17, managed-image-promote 12/12, managed-image-asset 19/19, managed-mcp 28/28, managed-projects 23/23; the new promote subtest goes red with 400 when the old kind check is restored and the managed-folder-reload unit test red without the put-in-place; walk steps productTreeWalk, productPageWalk, productEditWalk, productUsedInWalk and projectsWalk pass in light, dark and at phone width (projectsWalk on a rerun alone after a start-up fetch failure).

**Planned vs delivered:** The owner's review of 2026-11-02 added the shared link layer on product and project pages and tree-sized row icons; the walk found that product and project uploads had failed since DG-260 (the promote took only Markdown sources), fixed here under supervisor decision A, that a product icon must be SVG, and that the sidebar row kept a stale icon after a save.

**Known gaps:** Presentation New… waits on DG-227: no presentation can be made from a product yet.; The top bar's crumbs are plain text, as on every page (the shared trail).; Follow-up N1: no test covers the promote's re-check inside the writing transaction; it needs a clock seam.

**Where the code lives:**

- `src/managed/product/`
- `src/managed/project/`
- `src/managed/profile/`
- `server/managed/image-asset-services.mjs`

### DG-312 — Announcement emails to all Atlas users

Completed 2026-12-06. Roadmap item: [DG-312](/Roadmap/completed/DG-312-announcement-emails/item.md).

**Shipped:** An administrator writes, previews, test-sends and sends an Atlas announcement email to every user in batches with history and retry of failed batches.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** A real send to a live mailbox is in DG-456 (G-AZURE and G-DEPLOYMENT)

**Where the code lives:**

- Not recorded.

### DG-314 — MCP product facts and catalog tools

Completed 2026-11-05. Roadmap item: [DG-314](/Roadmap/completed/DG-314-mcp-product-facts-and/item.md).

**Shipped:** Hosted MCP (contract 1.28.0) sets a product's facts (product_attributes_set: replace or merge, dryRun, stale etag precondition-failed, bad value validation-failed with its path, same input idempotent), binds or clears its Public catalog entry (product_catalog_set) and reads several products in one call (product_list include attributes, gallery, defaults); the product page shows fact keys as title-cased words, https values as links and a picture's credit only in the full-size viewer. Evidence: 241404a0 (feature, pnpm gate green, managed-products and MCP DB suites green incl. the end-to-end acceptance test), 2093e4fb (viewer caption shown once; test fails without the fix; pnpm gate green 2026-11-05), screenshots of the hosted product page and viewer in light and dark reviewed 2026-11-05.

**Planned vs delivered:** Screenshot review found the product gallery viewer repeating a picture's caption under its heading (present since 2026-10-31); fixed in 2093e4fb so the line under the heading carries only a caption that differs from it, as the project gallery does.

**Known gaps:** Fact values are shown as written (for example ga, true); no value formatting beyond https links. A credit can only be set through MCP image_create; the web upload has no credit field. Whole-suite proof and the walk run on merged main by the test supervisor.

**Where the code lives:**

- `server/managed/mcp/`
- `src/managed/product/`

### DG-315 — Public edit workflow: copy, suggest, approve, no publish step

Completed 2026-11-05. Roadmap item: [DG-315](/Roadmap/completed/DG-315-public-edit-workflow/item.md).

**Shipped:** Public has no publish step: saves in shared Public folders publish on commit and a one-time catch-up publishes old drafts; Edit on an own Public item asks (copy in Personal by default, or live with a warning), a reader's Edit makes a Personal copy; approving a suggestion writes it into the Public document and out-of-date suggestions merge three ways (clash = 409 merge-conflict); publishing a project, product, folder or document takes its own About page and the author's Personal drafts it names along in one transaction (migration 072); a project or product is one tree item, a product lists only sub-products, a new one opens its page; MCP 1.29.0 copies to Personal unless editLive, new document_copy tool. Commit e2c193df1; pnpm gate green, 16 focused DB suites green, walk steps publicEditWalk, productsWalk, projectsWalk, folderPublishWalk, documentReferencesWalk, publishStepWalk, surfaceMenusWalk, productFromCatalogWalk green.

**Planned vs delivered:** Owner reports of 2026-11-05 added two milestones mid-item: parts publish together, and the one-item tree rule for projects and products. Landed on main by owner choice before the full proof (no supervisor session that day).

**Known gaps:** Full walk, pnpm check and --db all not yet run on merged main (supervisor proof pending).; An approval already merged cannot take a newly named Personal draft along; an update-along needs the approver's authority over the twin's folder; the folder publication preview does not list twin updates.; MCP copy and save are not one transaction (a failure between them can leave an orphan copy); deleted_restore, folder_* tools, catalog_update and component_publish are not yet guarded by the Public copy rule.; Home tiles and the command palette still open product folders rather than the product page; a share made in another tab shows only after a reload; document menus may wait up to 2 s on first open; items moved into Public are published only by the catch-up; the import fallback does not auto-publish.

**Where the code lives:**

- `server/managed/`
- `src/managed/`
- `scripts/tests/managed-e2e-browser.mjs`

### DG-317 — Every stored heading gets its comment id

Completed 2026-11-22. Roadmap item: [DG-317](/Roadmap/completed/DG-317-server-heading-ids-every-write/item.md).

**Shipped:** The server gives every id-less Markdown heading a {#id} on REST and MCP create and save, the Markdown folder import, private copies and the starter seed, keeping existing ids and all other bytes, so a reader or publication viewer can comment on every section; the Web reader's margin + beside a heading now belongs to that heading's section (5f124026).

**Planned vs delivered:** Delivered as planned.

**Known gaps:** Not covered yet: the git-history import, folder-publication copies, and the comment, move and component services' prepared saves store text without adding heading ids; the refused-write diagnostic mapping has no DB test.

**Where the code lives:**

- Not recorded.

### DG-319 — Tags on every asset

Completed 2026-11-07. Roadmap item: [DG-319](/Roadmap/completed/DG-319-tags-on-every-asset/item.md).

**Shipped:** Free-text tags on every document and folder (projects and products through their folder): editor with suggestions in the details panel, tags on Explorer cards and rows, an Explorer tag filter, a tag: search term, tags carried into Public publications, MCP tools tags_get/tags_set/tags_suggest, and tags in the nightly backup (d770476c5, 8f13bca7b, 6d869cf1c; pnpm gate green, managed-tags 9/9, managed-mcp, managed-projects, managed-folder-publications, managed-backup, managed-db-roles, managed-facts-reads, managed-listing-cost DB suites green, walk step itemTagsWalk passed)

**Planned vs delivered:** Existing project tags became folder tags; the phone Explorer shows the first tag plus a +N count instead of every chip; Backup export gained an optional tags section (tags/tags.json) and atlas_backup column grants on document_tags and folder_tags; the live check after release moved to DG-123

**Known gaps:** No tag filter in the Explorer columns view; A single shared document shown outside its folder may show no tags; Proposals from a private copy do not carry tags; The project-search prefilter does not fold diacritics; No MCP tool dedicated to tag search; A tagged folder with no live documents is exported by ID only in the backup; No row in the data-handling document for tags; No image build or smoke run; full walk and full DB run left to the supervisor proof on merged main

**Where the code lives:**

- `server/managed/repositories/tags.mjs`
- `server/managed/routes/tags.mjs`
- `server/managed/mcp/tag-tools.mjs`
- `server/managed/backup-export-services.mjs`
- `src/managed/`

### DG-321 — Theme resolution, light and dark, versions across content

Completed 2026-11-11. Roadmap item: [DG-321](/Roadmap/completed/DG-321-theme-resolution-versions/item.md).

**Shipped:** Every story, document, diagram, illustration and design resolves to one effective theme and design by the same-major follow rule, with light and dark values, as-approved theme records, batched resolution and tenant defaults, readable over MCP (landed on main in ae9cd25e8; branch gate and six DB suites green).

**Planned vs delivered:** Landed on main inside the story and design squash commit ae9cd25e8 rather than on its own; the supervisor's full proof has not run on that commit.

**Known gaps:** None.

**Where the code lives:**

- `server/managed/`
- `src/design/`

### DG-326 — Drafts, review and impact report for themes and designs

Completed 2026-12-19. Roadmap item: [DG-326](/Roadmap/completed/DG-326-design-review-impact/item.md).

**Shipped:** Themes, story designs, document designs and theme packages go through draft, proposal, review and publication with one impact report per proposal (followers per kind, light and dark samples, contrast drops, what stays on an old major); Approve waits for the report and owners may approve their own; a package proposal and its report name each design by its document's title (API 1.102.0, MCP 5.4.0). Evidence: designReviewWalk 114/114 and managed-design-packages 21/21 on dff84aad1.

**Planned vs delivered:** Reworded for the theme package by the owner on 2026-12-06; the package proposal entry counts as covered by the owner's look approval of 2026-11-09 (lead, 2026-12-19).; Design critic gave FIX twice; both rounds' findings were fixed in this item (design titles on rows and in the report, Changed shown once) and the lead waived a third round once the walk passed (2026-12-19).; No pnpm gate before READY (lead rule); the focused unit, contract, DB and walk checks ran, and the full proof runs nightly on merged main.

**Known gaps:** No walk step draws a document after a package major; the unit test document-package-design covers the browser's choice of the approved major (lead, 2026-12-19).; Critic polish not taken: the count repeated in the package heading, no words on a row without Open, mixed version formats, and the app-wide ghost Open button.

**Where the code lives:**

- `server/managed/package-plan.mjs`
- `server/managed/design-impact.mjs`
- `src/reviews/`

### DG-336 — Hosted read cost counters and statement budgets

Completed 2026-11-09. Roadmap item: [DG-336](/Roadmap/completed/DG-336-hosted-read-cost-counters/item.md).

**Shipped:** Every hosted request logs dbStatements and dbMs on request-complete, counted per request in the store. A DB suite measures 14 hosted read route rows on a seeded workspace and fails when a route exceeds its ceiling (today's count plus a small margin); RS-28's targets are recorded and not yet enforced. docs/managed-server.md documents the fields and the Log Analytics query. The baseline table is in the item's log.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** One day's production reading of p95 statements and dbMs per route moved to DG-123: no release carries the fields yet.

**Where the code lives:**

- `server/managed/request-cost.mjs`
- `scripts/integration/managed-statement-budget.test.mjs`

### DG-337 — Hosted reads decide access once per request and read in sets

Completed 2026-12-07. Roadmap item: [DG-337](/Roadmap/completed/DG-337-hosted-reads-access-once-per-request/item.md).

**Shipped:** Hosted reads decide access once per request from a cached folder tree and role map, and read in sets; listings and search query only documents the caller could read.

**Planned vs delivered:** The browser proof is green on two heads, not one: 279 of 284 walk steps on 37fc6798d, the other five on b4556ece1 after its fixes.

**Known gaps:** Production p95 after a release is a pilot acceptance milestone (DG-456).

**Where the code lives:**

- `server/managed/role-map-cache.mjs`

### DG-338 — Hosted freshness and page loading: conditional reads, one change stream, pages in one hop

Completed 2026-11-24. Roadmap item: [DG-338](/Roadmap/completed/DG-338-hosted-freshness-and-page-loading/item.md).

**Shipped:** Hosted reads answer 304 from one version statement, one change stream per tab delivers document.changed and replaces the one-second poll, the remaining pollers share one 30 s cadence, product and project pages load each section in one request from a page cache

**Planned vs delivered:** The change stream ships switched off in production until DG-339's event-time step (owner decision 2026-11-12); product resolve held to its measured 21 reads (deliverable D); proof: gate --full and --db all on 95c1b585 (exit 0) and productPageWalk 69/69 on the same tree

**Known gaps:** Project chips are not counted by the walk; MCP excludes subscribeEvents (owner 2026-11-08)

**Where the code lives:**

- `server/managed/`
- `src/managed/`

### DG-339 — Hosted events for the rest and read safety nets retired

Completed 2026-12-20. Roadmap item: [DG-339](/Roadmap/completed/DG-339-hosted-events-and-safety-nets/item.md).

**Shipped:** The hosted change stream carries the rest of the change notices: comment.changed, design.changed, catalog.changed, inbox.changed, publication.created (to the publication's readers) and release.available (once per release, migration 091), each payload-free and checked per reader at delivery; folder.policy.changed and access.revoked stay withheld from everyone. A reader is shown only notices from after their access began (access_marks, migration 087; pruned daily by server/managed/access-mark-prune.mjs). The inbox count, comments, design state, catalog revision and navigation follow the stream with a 60 s fallback and read every 30 s only while it is down. The route statement budgets are contract and the test statement-budget-contract holds the harness equal to them (main cf487e6a). The one-command load test (pnpm load:managed --ephemeral) ran ten concurrent sessions on main 550dbc85e on 2026-12-20: exit 0, 7205 requests, every one of 40 routes under the 1000 ms p95 budget (highest 791 ms), 0 leaks, 0 data loss, connections peaked at 13 (recorded in fb501e216).

**Planned vs delivered:** Per-person sign-in marks were not built: owner decision 2026-11-12 left the epoch path as is; a notice dropped by a sign-in inside the delivery window is caught by the fallback read.; folder.policy.changed and access.revoked got no reader rule: the owner decided on 2026-11-12 that both stay withheld from everyone, so the milestone closes on the negative test instead of a delivered rule.; Switching the change stream on in production (ATLAS_EVENT_STREAM_ENABLED at a release) is an owner step and moved to DG-456 on 2026-12-06; until then production stays on the 30 s stream-down reads.; The milestone Budgets as contract was reworded to what was proven and ticked: the 1000 ms p95 budget stays proposed until the owner sets workload sizes (DG-62 step 1, formerly DG-123), on DG-456's existing line, which now names DG-339 too.

**Known gaps:** The ten-session run used an ephemeral server and PostgreSQL on a development machine (Apple M4 Max), not a release image or Azure; a reading on the production platform belongs to DG-62 and DG-456.; Notices are checked against current access, not access at the time of the event (stated per type in docs/managed-policy.md).; Inbox rows deleted by a cascade send no inbox.changed and the built-in design fallback sends no design.changed; both rely on the 60 s fallback read.; The earlier DC-02 and DC-08 records that say the DG-339 ten-session load test was not run predate the 2026-12-20 run; this record supersedes them.

**Where the code lives:**

- `server/managed/event-services.mjs`
- `server/managed/event-stream.mjs`
- `server/managed/access-mark-prune.mjs`
- `src/state/poll-cadence.ts`
- `src/managed/tab-change-stream.ts`
- `src/managed/navigation-freshness.ts`
- `scripts/load-managed.mjs`
- `scripts/load-managed-checks.mjs`
- `scripts/tests/statement-budget-contract.test.mjs`
- `docs/managed-platform-contract.md`
- `docs/managed-policy.md`

### DG-34 — Closure: Atlas showcases, harvest inventory v2, assumptions confirmed, maintainer acceptance

Completed 2026-12-06. Roadmap item: [DG-34](/Roadmap/completed/DG-34-closure/item.md).

**Shipped:** Nothing was built: the showcases, harvest inventory v2 and recorded tour were superseded by the hosted platform, the starter content and the story pilot.

**Planned vs delivered:** Not delivered: superseded by the hosted platform, the starter content and the story pilot.

**Known gaps:** Obsolete by lead decision 2026-12-06 under the owner's delegation of 2026-12-06; superseded by the hosted platform, starter content and the story pilot

**Where the code lives:**

- Not recorded.

### DG-341 — Publish big folders to Public in batches

Completed 2026-11-10. Roadmap item: [DG-341](/Roadmap/completed/DG-341-folder-publish-in-batches/item.md).

**Shipped:** A Personal folder of up to 1000 documents and 250 folders publishes to Public with one click (the DG-181 caps of 50 documents and 25 folders are gone). The server publishes in ordered batches, each its own transaction, with Public ids allocated up front and documents in dependency order; status publishing with progress, POST /api/v1/folder-publications/{id}/continue (and its MCP tool) and stop, which keeps what is published; migration 078 guards the transitions. The dialog and the review page show batch progress, a failure with Try again and Stop here, pause on close and resume on reopen.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** Live: the owner's real folder of more than 50 documents publishing on production moved to DG-123 (pilot acceptance).

**Where the code lives:**

- `server/managed/folder-publication-services.mjs`
- `src/managed/folder-publish-progress.tsx`
- `server/managed/migrations/078-folder-publish-batches.sql`

### DG-342 — Hosted writes send fewer database statements

Completed 2026-11-12. Roadmap item: [DG-342](/Roadmap/completed/DG-342-hosted-write-statement-budget/item.md).

**Shipped:** Hosted writes make about a third fewer database statements: a write-route statement harness with ceilings and targets (17 routes plus the identity transaction) and a trace of where each statement comes from; the CSRF check runs inside the authentication transaction (5 statements per write, after a security review); a save or create outside Public skips the Public auto-publish transaction; a write transaction drops only the memo entries of tables it wrote, and a policy write drops everything; the document read, the event clock and outbox insert, and grant and owner writes each take one statement. Save 60 to 39, create 47 to 26, move 47 to 37, trash 35 to 25; 15 of 17 routes meet their target and are enforced.

**Planned vs delivered:** The session recheck once inside the write transaction (owner decision 4) was dropped by the lead: it saves one statement and would need the revocation-window inventory test loosened.

**Known gaps:** Grant add (48, target 47) and approve (153, target 115) stay above target. Production p95 of document save under 250 ms over one day moved to DG-123 (live step).

**Where the code lives:**

- Not recorded.

### DG-344 — Publish approval and grant add at their write targets

Completed 2026-11-12. Roadmap item: [DG-344](/Roadmap/completed/DG-344-hosted-approve-write-cost/item.md).

**Shipped:** Approving a proposal (publish) sends 90 statements instead of 153 and adding a folder grant 45 instead of 48; both are enforced in the write statement budget suite (targets 115 and 47). Commit 96876e81e; gate exit 0 (331 s); read-differential, write-statement-budget and event-stream DB suites pass.

**Planned vs delivered:** Approve's ceiling stays at its target of 115 rather than the rule's 95, because the suite requires ceiling >= target (same precedent as earlier rows). Folder create (34) and submit (43) fell as side effects and their ceilings were lowered.

**Known gaps:** managed-review-publication fails at base and with this change alike (schema-5 upgrade create at line 262 answers store-unavailable before the approval runs); it needs its own fix. The differential test covers one actor; a non-reviewer, a foreign-tenant actor and render: true are not yet covered.

**Where the code lives:**

- `server/managed/facts.mjs`
- `server/managed/folder-services.mjs`

### DG-355 — Open-source split: drop the organization-named receipt columns

Completed 2026-11-23. Roadmap item: [DG-355](/Roadmap/completed/DG-355-drop-old-receipt-columns/item.md).

**Shipped:** Migration 099 drops the mirror trigger, its function and the three organization-named catalog receipt columns; the server requires schema 99; the word guard pins 099 by hash; managed-storage and data-handling docs describe the drop and the forward-fix update path.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** Production confirmation that every serving revision is at schema 93 or later is an owner/live step (recorded in the owner's open decisions). The 13 DB suites reached through the schema version bump but not run in this item go into the supervisor's --db all tonight.

**Where the code lives:**

- `server/managed/migrations/099-drop-earlier-catalog-receipts.sql`
- `server/managed/schema-version.mjs`
- `scripts/integration/managed-neutral-receipts-migration.test.mjs`

### DG-362 — Line-level review diffs

Completed 2026-11-22. Roadmap item: [DG-362](/Roadmap/completed/DG-362-line-level-review-diffs/item.md).

**Shipped:** Proposal and history review diffs stay one whole-file unified hunk but mark only changed lines as removed and added, with unchanged lines as context, through a bounded exact line edit script (server/managed/line-diff.mjs); a one-line change reviews as one line in the browser and over MCP, and the review's line counter counts a changed line that reads like a file line. Commit 937101a2.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- Not recorded.

### DG-372 — Document reader: reading frame and type

Completed 2026-11-21. Roadmap item: [DG-372](/Roadmap/completed/DG-372-reader-frame-and-type/item.md).

**Shipped:** The Web view reads on a frame of its own: a 608 px text measure with a 280 px lane beside it, wide blocks across both, an empty rail column on the left (its content is DG-375), and five width templates that stack below 640 px. Web type scale body 19/31, dense blocks 16/26 minimum, h2 30/36; Web chapters are h2 (Pages unchanged); spacing by role; a paper surface for the reading pane; the footnotes list takes the lane. Page breaks draw nothing on the web (owner decision D10, 2026-11-21); the visual editor keeps its mark and the Pages view and the PDF still break the page. Landed in fad1f19 (with DG-373 and DG-376) and 73bb703; measured 68.2 characters per full line at 1392 px, no running text below 16 px.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- Not recorded.

### DG-373 — Document reader: masthead and trust strip

Completed 2026-11-21. Roadmap item: [DG-373](/Roadmap/completed/DG-373-reader-masthead-trust-strip/item.md).

**Shipped:** Web view masthead and trust strip (fad1f19): the synthesised main hero draws as a masthead on the wide track with eyebrow, title h1, dek and a trust strip (owner, state, date, reading time with included documents, references chip, Copy link, Copy Markdown without an export record), text on the body's start line, at most 400 px at 1440 by 900 (293 px measured, first paragraph at 742); heroPicture, referencesChip and readingMinutes pass their RS-33 fixtures; a qualifying picture sits beside the title, kept in shape; Web chapters h2, sections h3, subsections h4, Pages and PDF unchanged; document-heroes and web-type-scale updated; documentReaderWalk and customerStoryWalk green light and dark at 1392 and 390 px.

**Planned vs delivered:** Reading time follows includes one level deep. A document with no authored hero opens with the masthead, so a customer story's eyebrow is the kind's label and category without the customer's name (contract 3 section 2).

**Known gaps:** None.

**Where the code lives:**

- `src/managed/document-web/masthead.tsx`
- `src/managed/document-web/masthead-extension.tsx`
- `src/managed/document-web/hero-picture.ts`
- `src/managed/document-web/reading-time.ts`

### DG-374 — Document reader: figure system

Completed 2026-11-22. Roadmap item: [DG-374](/Roadmap/completed/DG-374-reader-figure-system/item.md).

**Shipped:** Every figure in the Web view sits in one frame with a size class (wide, body or lane, from its natural width unless an authored width, align or crop wins), a reserved box before it draws, a number, a caption line, provenance and a draft or withdrawn badge; stories take one number per step, galleries letter their items, element cards are numbered, and the lens switch sits in a drawn figure's controls. Lane groups replace R3, and comments and section editing still address the blocks inside a group. Every figure draws its frame before the references answer and remembers its drawn size (atlas:figure-size:v1, 500 entries), so a repeat visit keeps its scroll height from first paint. Landed as d6b461f.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- Not recorded.

### DG-375 — Document reader: outline rail

Completed 2026-11-22. Roadmap item: [DG-375](/Roadmap/completed/DG-375-reader-outline-rail/item.md).

**Shipped:** The Web view has an outline rail from 1040 px wide (chapters and sections from the document's outline, progress line, percent read and minutes left, the current heading by the reading line, one open chapter, a figures tab, Up, Down, Enter and the [ and ] keys) and below that width a 40 px Contents bar with the current heading and percent; the older chapter overflow is retired. On a Web document route the masthead's title is the page's one h1 and the top bar keeps the name as a plain crumb. Landed as f0e954d.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- Not recorded.

### DG-376 — Document reader: bands, tinted sections and dense blocks

Completed 2026-11-21. Roadmap item: [DG-376](/Roadmap/completed/DG-376-reader-bands-and-dense-blocks/item.md).

**Shipped:** Web view bands and dense blocks (fad1f19): bandForm passes its RS-33 fixture (the opening band and a band that opens with a heading keep their form, print forms unchanged); a band over 120 words is marked long and drawn as a tinted section in the page's scheme on the wide track, text on the body track at 16/26, a 10 % theme tint of its tone, 12 px radius; stat callout (metrics with tone=rule: 56 px number, 20/28 sentence, hairlines) and pull quote (26/36, attribution 14/20); no designed block below 16/26; documentReaderWalk green light and dark at 1392 and 390 px: tallest band 100 px (152 at 390), no running text below 16 px, lowest contrast 4.65:1.

**Planned vs delivered:** The stat callout is the metrics block with tone=rule (one record, or a strip of 2 to 4); the dialect refuses columns=1. The 480 px band limit excludes the tinted long section (982 px at 1392), which the concept treats as a section rather than a band.

**Known gaps:** None.

**Where the code lives:**

- `src/managed/document-web/band-form.ts`
- `src/managed/document-web/web-bands.css`
- `src/managed/document-web/web-blocks.ts`

### DG-377 — Document reader: archetypes and the hub

Completed 2026-11-22. Roadmap item: [DG-377](/Roadmap/completed/DG-377-reader-archetypes-and-hub/item.md).

**Shipped:** A document reads as an article, a reference or a hub: the front matter's reader key chooses (another value is a warning) or the document's shape decides. A reference sets its body at 17/27 with numbered sections, the numbers also in the headings' accessible names; a hub draws directory rows (meta from the resolved asset, restricted links as plain text) and routes cards; tables with equal headers share one column template. In the Web view an include right under a heading becomes one outline chapter named by that heading and draws no opener that repeats the included title (M1, M2); the Pages view keeps today's levels. The document guide the MCP serves teaches reader, hub blocks and include headings; MCP contract 3.9.0, no tool or argument changes. Landed as 691f378.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- Not recorded.

### DG-378 — Document reader: the end of the document and reader affordances

Completed 2026-11-22. Roadmap item: [DG-378](/Roadmap/completed/DG-378-reader-end-and-affordances/item.md).

**Shipped:** The Web reader ends with its end matter in the contract's order: notes, the assets the page uses (one row per resolved embed with title, kind and state), a closing band, previous and next in the folder by the folder's order for documents the reader may open, and a colophon, on the text track in the caption role. Footnotes stand in the lane beside the paragraph that refers to them, open as a popover without a lane, and are always listed at the end. Every heading's anchor copies its section link on hover and focus and is keyboard reachable. A repeat visit keeps its scroll height from first paint. Landed as 3f234fd.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** No walk check yet with a second reader who cannot open a neighbouring document; previous and next read the reader's own server-scoped folder listing. Carried to DG-379's browser step with its two readers.

**Where the code lives:**

- Not recorded.

### DG-379 — Document reader: changed since your last visit

Completed 2026-11-22. Roadmap item: [DG-379](/Roadmap/completed/DG-379-reader-changed-since-last-visit/item.md).

**Shipped:** DB suite managed-changed-since-visit and walk step readerChangedSinceVisitWalk (two revisions, two readers and the owner); DG-378 carry-overs: failed references read lifts the assets hold, failed folder listing gives no neighbours, previous and next skip a draft the reader cannot open.

**Planned vs delivered:** Sections are compared by heading id in a new linear-time pure function rather than history.compareRevisions, which is line-based and carries no heading ids; a research part boundary ends a section.

**Known gaps:** None.

**Where the code lives:**

- `server/managed/document-section-changes.mjs`
- `server/managed/view-services.mjs`
- `src/managed/document-web/since-visit.tsx`

### DG-382 — Render service in the hosted deployment

Completed 2026-12-06. Roadmap item: [DG-382](/Roadmap/completed/DG-382-render-service-in-deployment/item.md).

**Shipped:** A deployment made from the repository runs the render service with internal ingress; without one every render feature answers render-unavailable (not retryable); administrators see the service state in Settings; the story guide says what a client does without a renderer.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** The hosted proof of story_render on a live installation is in DG-456 (G-AZURE and G-DEPLOYMENT)

**Where the code lives:**

- Not recorded.

### DG-387 — Compare versions: scenes at full size

Completed 2026-11-23. Roadmap item: [DG-387](/Roadmap/completed/DG-387-compare-scenes-full-size/item.md).

**Shipped:** Compare versions on a story: a click or Enter on a changed scene pair opens both versions at full size (the thumbnail service's 960px picture of each revision), side by side, or overlaid with a draggable, keyboard-operable divider behind a two-way switch (owner answer 2026-11-23). J and K step through the changed scenes inside the view and move the review's current row; Escape returns focus to the pair shown last. A restricted scene shows the server's placeholder at full size. A sketch card says it is one: pictures unavailable on this deployment (HTTP 503) or this scene's picture could not be made. Fixed on the way: a story's Compare versions never opened on the hosted server, because the story page dropped &compare= when it moved to the story address. Checks: three history-harness browser checks (fail with the product code reverted) and walk step storyCompareFullSizeWalk on a story with one changed, one added and one removed scene. Commit 6df5ca7e.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** A story's version link (&history=) is still dropped the same way; filed as DG-446.

**Where the code lives:**

- `src/history/story-scene-lightbox.tsx`
- `src/history/story-scene-media.tsx`
- `src/history/story-scene-tiles.tsx`
- `src/managed/document-view.tsx`

### DG-388 — File import in the app through a convert service

Completed 2026-12-02. Roadmap item: [DG-388](/Roadmap/completed/DG-388-file-import-convert-service/item.md).

**Shipped:** One Import file entry takes YAML, PDF, Word, PowerPoint and Excel files and routes each by its type: YAML through the YAML import, PDF and Office files through a private Docling convert service into a Personal draft with its pictures, an import report and the source file kept beside it. MCP file_import covers the same path, and without the service the app says converting is not set up (main 08efd462, convert service 62d81d17).

**Planned vs delivered:** Delivered as planned.

**Known gaps:** Measuring the convert service size on Azure and watching its traffic during a live import moved to DG-456 (pilot acceptance)

**Where the code lives:**

- `src/managed/`
- `server/managed/`

### DG-389 — Release versions, image labels and the release manifest

Completed 2026-11-24. Roadmap item: [DG-389](/Roadmap/completed/DG-389-release-versions-image-labels/item.md).

**Shipped:** One script (scripts/release/version.mjs) names a release: semantic version (stable from package.json, rc with -rc.N, edge 0.0.0-edge.<12 hex>), the date-name build without leading zeros as azure-release.sh makes it, schema, pack contract range, runtime base and source URL. GET /api/version adds release {version, build, commit} (API contract 1.22.0); Settings, About shows the semantic version and the build date; pnpm dev fills the values from HEAD. The atlas, atlas-ops and atlas-render images carry the eight contract A4 labels from build arguments, and pnpm image:labels reads them back with docker image inspect (exit 1 on a missing, empty or wrong label, 2 when not run). scripts/release/manifest.mjs writes the release manifest, validated against schema/release-manifest.v1.json and naming a digest for every image, and the A6 release-note skeleton. RS-35 contract A is current for these parts in docs/release-artifacts.md.

**Planned vs delivered:** The manifest schema's build pattern accepts the zero-stripped date name (1.260105.30507) instead of the fixture's six fixed digits, because production compares release names as semantic versions; atlas-builder stays optional until DG-390.

**Known gaps:** The registry release task (infra/azure/release-task.yaml) does not pass the label arguments yet, so a registry-built image carries placeholder labels and no ATLAS_VERSION until DG-391; builder image A3 under DG-390.

**Where the code lives:**

- `scripts/release/version.mjs`
- `scripts/release/manifest.mjs`
- `scripts/image-labels.mjs`
- `schema/release-manifest.v1.json`
- `docs/release-artifacts.md`

### DG-390 — Builder image and the atlas command

Completed 2026-11-24. Roadmap item: [DG-390](/Roadmap/completed/DG-390-builder-image-and-the/item.md).

**Shipped:** pnpm dev --external-database (ATLAS_DATABASE_URL, loopback only, no Docker) and a guard refusing the shared dev database under a test runner or review run

**Planned vs delivered:** Inside the builder atlas build stages to /out/runtime (node-owned), not /runtime as draft A3 says; the command default stays /runtime

**Known gaps:** Pack test kit /app/test-kit (contract B4): DG-392; Registry push and multi-platform builds of atlas-builder: DG-391; S1 comparison on a second machine: DG-456; Slim builder variant measured (saves about 10-15%), not published; atlas dev in the builder is not reachable from a host browser on Docker Desktop (documented)

**Where the code lives:**

- `Dockerfile`
- `scripts/atlas.mjs`
- `scripts/dev-managed.mjs`
- `scripts/smoke-builder-image.mjs`
- `scripts/builder-parity.mjs`

### DG-391 — Release scripts, channels and the upgrade check

Completed 2026-11-29. Roadmap item: [DG-391](/Roadmap/completed/DG-391-release-scripts-channels-and/item.md).

**Shipped:** Release scripts run contract A7's six steps locally (build four labelled images, push with fixed tags that never move and rc/stable moving tags that keep the pushed digest, upgrade check, manifest) with a disabled workflow running the same commands; live proof at 7a8074cc passed all six steps against a throwaway registry with clean cleanup; landed 865cc09c, gate green (392 s).

**Planned vs delivered:** The first live proof (2026-11-24) could not push from the Docker Desktop VM to a loopback registry and the second (2026-11-29, 24b9704a) failed because a single-source imagetools copy re-wrapped the index; fix round wp/DG-391-c added --prefer-index=false and prefix-tag cleanup.

**Known gaps:** Upgrade guarantee is enforced from 1.0.0 (owner decision 2026-11-21): the check ran unenforced against the same release, so a real previous-minor upgrade is first proven at the first release after 1.0.0.; Nothing published to a public registry and the workflow stays disabled until the owner asks; multi-arch builds from 1.0.0.; live-proof.sh cleanup and refusal have no automated test (reviewer non-blocking finding).

**Where the code lives:**

- `scripts/release/`

### DG-392 — Pack contract 2 and the pack test kit

Completed 2026-12-02. Roadmap item: [DG-392](/Roadmap/completed/DG-392-pack-contract-2-and/item.md).

**Shipped:** Organization packs use contract 2: the atlas version range is required and checked at load, at atlas pack check and before every build step; deploy settings left the pack for deploy/azure/settings.json, and local and guard stay for source forks only. Pack checks run on the pack test kit alone, and a test compares the contract 2 schema with the docs.

**Planned vs delivered:** The loader reads contract 2 only and refuses a contract 1 pack with the steps to convert it, instead of accepting both (owner decision 2026-11-29); acceptance 1 and 4 are replaced accordingly

**Known gaps:** None.

**Where the code lives:**

- Not recorded.

### DG-393 — Edition repository template

Completed 2026-12-02. Roadmap item: [DG-393](/Roadmap/completed/DG-393-edition-repository-template/item.md).

**Shipped:** An edition repository template declares its edition in atlas.edition.json, checked by atlas pack check --edition; it builds the organization's image in the Atlas builder with the contract labels and tag scheme, ships a one-machine compose setup of edition, operations, render and PostgreSQL whose sign-in needs no cloud account (a sign-in on that stack was not shown: the proof ran before the setup wizard, DG-401, shipped), and runs the release steps as plain commands with a matching workflow left disabled.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** A smoke run of the compose stack reaching readiness on a working Docker engine, with the published host port and the render service's outbound route, moved to DG-456 (pilot acceptance); Release step 5 by digest after a registry push, and step 1 with a builder pulled by registry digest, moved to DG-456 (pilot acceptance)

**Where the code lives:**

- Not recorded.

### DG-395 — Identity port with the Entra adapter

Completed 2026-12-06. Roadmap item: [DG-395](/Roadmap/completed/DG-395-identity-port-with-the/item.md).

**Shipped:** Sign-in, directory lookups and readiness go through one identity port with the Entra adapter and the development sign-in as adapters, a 76-case conformance suite, and no change when no provider is configured.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- Not recorded.

### DG-396 — Subject key for more than one identity provider

Completed 2026-12-06. Roadmap item: [DG-396](/Roadmap/completed/DG-396-subject-key-for-more/item.md).

**Shipped:** A person's subject records its identity provider and that provider's own subject, with an add-only migration 103, a unique index, a session recheck that reads the new columns on older schemas, and backup and restore carrying both columns.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- Not recorded.

### DG-397 — Personal sign-in with Better Auth

Completed 2026-11-30. Roadmap item: [DG-397](/Roadmap/completed/DG-397-personal-sign-in-with/item.md).

**Shipped:** A deployment without a corporate identity provider runs for one person through a Better Auth adapter of the identity port: an owner account with email and password, an optional passkey, optional Google sign-in (on only when both Google keys are set), and further people admitted only by an administrator's email invitation; every sign-in ends in an ordinary Atlas session with the standard cookies, and deleting the engine account ends that session within the re-check window. Commits ac652dd9, 31ff1856, 8021fd14, fd2ff75b, 6460157f, 7d486c0e, 402b8fc2 (migration 110, contract 1.30.0), 051772c0; browser proof scripts/tests/managed-personal-sign-in-browser.mjs 24/24 twice on 2026-11-30; DB suite managed-better-auth green.

**Planned vs delivered:** People other than the owner are admitted by an invitation by email (owner decision 2026-11-30), which needed migration 110 and a refusal in the engine's user-create hook, so a refused person leaves no rows; this was not in the original plan.; The browser proof runs on a throwaway deployment started by pnpm dev:managed --ephemeral --identity better-auth; account deletion is driven by SQL in that throwaway database because no browser path deletes an engine account.; GET /api/auth/login redirects over http only to the identity's own origin, so the loopback sign-in page works in the browser proof; production origins are https and unchanged.

**Known gaps:** The Google browser leg with a real Google OAuth client moved to DG-456 (pilot acceptance); Google sign-in is covered by unit and DB tests only.; Removing a passkey from Settings is not built; the owner can add one and sign in with it.; Cancelling a person's open email invitations together with the person stays an open question (owner 2026-11-30); an administrator cancels one by hand.

**Where the code lives:**

- `server/managed/identity-port/`
- `server/managed/routes/auth.mjs`
- `server/managed/migrations/110-email-invitations.sql`
- `src/shell/`
- `src/managed/admin/`
- `src/settings/personal-tab.tsx`
- `scripts/dev-managed.mjs`

### DG-398 — Team sign-in: invite anyone by email

Completed 2026-12-01. Roadmap item: [DG-398](/Roadmap/completed/DG-398-team-sign-in-invite/item.md).

**Shipped:** A Better Auth deployment admits people by invitation only: an administrator invites an address, the invitation goes through the mail port in the Atlas email design or, without mail, the dialog shows a one-time link to copy; the invited person sets a name and password from the sign-in page; anyone not invited is refused; Forgot password sends a 30-minute single-use reset link with the same answer and a 500 ms floor for every address, and a reset and its Atlas sign-out everywhere commit as one unit (0e5d5a81, d431d705; supervisor fast gate green 868 s, DB managed-better-auth 19/19, managed-personal-sign-in-browser 30/30 on d431d705)

**Planned vs delivered:** Milestone 1 narrowed by owner decision 2026-11-21: invitation is the only admission form; the domain and open forms of contract D3 were not built; Milestone 4 met by construction (supervisor decision 2026-12-01): an unset ATLAS_ADMISSION_POLICY resolves to the one form the sign-in method enforces and any other value stops the start; a test named after the milestone proves it; The reset's Atlas sign-out runs in a verification delete hook inside Better Auth's reset transaction instead of after the commit, so a failed sign-out keeps the old password and answers 503

**Known gaps:** The domain and open admission forms (owner decision 2026-11-21); Carried to DG-399 deliverable B2: a single sign-on flag in the sign-in methods answer for the invite dialog wording, an error when the dialog closes before a copy-link answer, a shown-only-once line, a reset-screen finishReset test

**Where the code lives:**

- `server/managed/identity-port/`
- `src/managed/sign-in/`
- `src/managed/admin/`
- `server/managed/migrations/116-email-invitation-link.sql`

### DG-399 — Enterprise single sign-on over OIDC or SAML

Completed 2026-12-01. Roadmap item: [DG-399](/Roadmap/completed/DG-399-enterprise-single-sign-on/item.md).

**Shipped:** An organization signs in through its own identity provider over OIDC or SAML (service-provider initiated), set up in the setup wizard with a test sign-in before saving and changed afterwards on Administration > Sign-in; passwords are off for everyone except the break-glass owner, whose every password or passkey sign-in writes auth.break-glass.sign-in; admission and administrator groups come from the signed token claim or assertion attribute; an environment key wins key by key. API contract 1.54.0; MCP excluded (owner 2026-11-08). Evidence: identity-port-conformance (better-auth sso, better-auth sso saml), DB managed-better-auth (single sign-on as the runtime role; stored single sign-on applies, an environment key wins), walk steps ssoSignInWalk (oidc and saml), ssoSignInSettingsWalk, setupEnterpriseSsoWalk; image proof on fb90439a.

**Planned vs delivered:** The administrator settings page after setup was added to scope by owner decision 2026-12-01 (Q3); stored settings and the wizard form, first planned for DG-401, shipped here.; Break-glass is the owner account from the owner claim (lead decision 2026-11-30); passkey sign-in follows the same rule and is audited the same way.; Directory groups are read from the signed token or assertion at sign-in and recorded in auth.atlasSsoMember (migration 113), because a generic provider cannot be asked again at the recheck.

**Known gaps:** SAML identity-provider initiated sign-in (unsolicited responses) is not built.; Stored sign-in settings apply at the next server start, not live.; The domain and open admission forms are not built (owner 2026-11-21, DG-398).; Follow-up: the setup wizard's test sign-in can stay pending in the browser (src/managed/setup/setup-api.ts).

**Where the code lives:**

- `server/managed/`
- `src/managed/setup/`
- `src/settings/`

### DG-400 — SCIM provisioning

Completed 2026-12-19. Roadmap item: [DG-400](/Roadmap/completed/DG-400-scim-provisioning/item.md).

**Shipped:** An identity provider provisions Atlas over SCIM 2.0 when single sign-on is configured: users are created, updated and deactivated (a deactivation blocks the person and revokes their sessions and personal API keys at once), SCIM groups decide admission and the administrator role by externalId, and administrators create, copy and revoke provisioning tokens under Administration → Provisioning (S0 to S4; last slice main 6f96f7cc9a; unit, PostgreSQL managed-scim and managed-better-auth, and walk step ssoProvisioningWalk 29/29 green)

**Planned vs delivered:** SCIM counts as in use from the first provisioning token, not the first SCIM write, so the first token can sign out people who signed in through single sign-on; the create form says so and the sign-in screen waits until the secret's dialog closes (lead decision 2026-12-19, follow-up DG-617; shipped by DG-617 on 2026-12-20: SCIM is in use from the identity provider's first successful SCIM write, so a new token alone signs nobody out); The directory block is a separate table (subject_directory_blocks), not the suspension columns; Provisioning is its own Administration tab after Audit; The development server's single sign-on engine had no SCIM seam; S4 shares the production seam with it

**Known gaps:** No limit on SCIM requests with a wrong token: the failed-authentication limiter proposed on 2026-12-01 was not built and is not in the contract (recorded in the threat model; planned as DG-621, shipped by DG-621 on 2026-12-20: 20 failed token checks a sliding minute per TCP peer, per replica; behind a proxy every client shares one bucket until DG-456's trusted-proxy decision); The token limits (5 active; 1, 365 and 730 days) wait for the owner, and a live check that the pilot provider's group push sends a group externalId: both moved to DG-456; The administration list shows a SCIM-blocked person as active; the last administrator can be blocked by SCIM (the break-glass owner remains); mention and notification lookups include blocked people; The admission audit runs after the engine commit, so an Atlas failure there loses the audit (logged as scim-admission-audit-failed); the five-token cap is proven in unit tests only; the walk does not assert the creator's sign-out after Done (superseded by DG-617 on 2026-12-20: creating a token no longer signs its creator out, and the walk asserts the creator stays signed in)

**Where the code lives:**

- `server/managed/identity-port/`
- `server/managed/provisioning-tokens.mjs`
- `src/settings/`
- `src/managed/session-end.ts`

### DG-401 — Setup wizard on an empty database

Completed 2026-12-01. Roadmap item: [DG-401](/Roadmap/completed/DG-401-setup-wizard-on-an/item.md).

**Shipped:** On an empty database the server prints a one-time setup address; only that token opens the setup wizard, and every setup route is one uniform 404 without it or once setup is closed. The wizard sets the organization, how people sign in (with a test sign-in), email (with a test message) and the first administrator, including an email-and-password administrator; a setting fixed by an environment key is shown as fixed and cannot be typed in; the Enterprise single sign-on form is offered after DG-399. Evidence: managed-setup.test.mjs (token printed once, uniform 404, environment key wins), setup-wizard-model.test.mjs, managed-setup-apply.test.mjs, walk steps setupWizardWalk (incl. 'the address set by the environment is shown as fixed'), setupPasswordWalk, setupEnterpriseSsoWalk; DB managed-db-roles.

**Planned vs delivered:** The stored email-and-password setting applied at server start moved to DG-509.; The enterprise single sign-on form and stored sign-in settings shipped under DG-399 (owner 2026-12-01).

**Known gaps:** Stored settings apply at the next server start; the walk harness cannot restart onto the same database, so the stored-to-sign-in chain is covered by the DB suite managed-better-auth and the walk ssoSignInWalk, not one walked flow.

**Where the code lives:**

- `server/managed/`
- `src/managed/setup/`

### DG-402 — Deploy kit with the compose and Azure targets

Completed 2026-12-02. Roadmap item: [DG-402](/Roadmap/completed/DG-402-deploy-kit-with-the/item.md).

**Shipped:** An edition deploys with one kit that reads deploy/<target>/settings.json: the compose target starts the new digest as a candidate, checks its image, version and readiness and only then switches, and the azure target carries today's registry task and rollout scripts. Backup schedules are documented and ready-made for both targets.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** A live compose rollout on a real Docker engine, an Azure target rollout, an edition registry task run, and a backup and restore on both targets moved to DG-456 (pilot acceptance); Follow-ups not built and not yet filed as an item: a lock against two compose rollouts at once, checking the candidate without a loopback port, and the edition's own version in /api/version

**Where the code lives:**

- Not recorded.

### DG-403 — Mail, scheduler and storage ports

Completed 2026-11-30. Roadmap item: [DG-403](/Roadmap/completed/DG-403-mail-scheduler-and-storage/item.md).

**Shipped:** Mail, scheduler and byte-store ports: mail through graph-delegated, smtp or none (email off answers with a link to copy, never a server error; an unknown ATLAS_MAIL stops the server); daily jobs in-process or triggered from outside through the token-protected POST /internal/jobs/run-due; image bytes through the database byte store; one conformance suite per port. Landed as deliverables A, B, B2 and C (C as e867745f); supervisor full proof green on e867745f (landed as 7a42cad7, planning-only after it).

**Planned vs delivered:** Storage ships the database adapter only: s3 and filesystem were declined for the first version (owner 2026-11-30), so contract E storage criterion 3 does not apply.; The run-due trigger is mounted and excluded from MCP (owner 2026-11-30, contract 1.32.0).

**Known gaps:** No send through a real SMTP relay or a live Microsoft Graph mailbox was made; the adapters are proven against stubs and the existing Graph path.; An outside timer on a real platform calling run-due belongs to the deploy kit (contract E scheduler criterion 5); mail criterion 4 (engine verification and reset messages) belongs to DG-398.

**Where the code lives:**

- `server/managed/mail.mjs`
- `server/managed/mail-smtp.mjs`
- `server/managed/scheduler.mjs`
- `server/managed/scheduler-trigger.mjs`

### DG-408 — Heading ids on the remaining write paths

Completed 2026-11-22. Roadmap item: [DG-408](/Roadmap/completed/DG-408-remaining-heading-id-writes/item.md).

**Shipped:** Landed as main cf70b0a7. The git-history import (private draft, shared, and both history chains, each version given the previous version's ids back), an accepted comment suggestion and a merged Public suggestion now store every id-less Markdown heading with its {#id}, as DG-317's five paths do; import receipts keep the file's sourceContentHash and byteLength while the stored-revision check compares the stored text; import diagnostics are reported in the file as sent. The move and component saves pass the same option (YAML only, so nothing changes there). A refused save's diagnostic range is positioned in the text the caller sent, proven by a DB test. DB suites: managed-document-references 25/25, managed-comment-suggestions 2/2, managed-folder-publications 20/20, managed-public-merge 8/8; pnpm gate exit 0 (251 s).

**Planned vs delivered:** Folder-publication copies and single-document approvals into Public moved to DG-425: migration 084's check_folder_publication_outcome trigger requires each copy to equal the snapshot's exact bytes, so ids must be added inside the snapshot, deterministically. Restore, project profile files and the Markdown import's update stay unwired by design.

**Known gaps:** Published copies of heads stored before DG-317 still carry no heading ids until DG-425.; Of the 90 DB suites the change reaches, 4 were run on the branch; the rest ride the supervisor's --db all proof run.

**Where the code lives:**

- `server/managed/import-services.mjs`
- `server/managed/comment-services.mjs`
- `server/managed/review-services.mjs`

### DG-419 — Story ink-on-fill and render-unavailable fixes

Completed 2026-11-22. Roadmap item: [DG-419](/Roadmap/completed/DG-419-story-ink-and-render-fixes/item.md).

**Shipped:** slide ink on filled regions follows the fill's contrast, with a regression test that fails without the fix; the render-unavailable conditions of story_render are traced and documented in docs/managed-runbooks.md

**Planned vs delivered:** landed on main as squash ef931c0b; builder gate exit 0 (8 steps, 894 unit tests) on fce38b6f; one manual hosted browser check on port 6295; render-unavailable on the hosted deployment proved environmental, so it is documented as runbook checks rather than fixed in code

**Known gaps:** no hosted end-to-end browser check added (follow-up DG-423); the 81 reached DB suites and the walk run in the supervisor's proof batch on main; the deployed render service itself was not inspected (no deploy, owner decision)

**Where the code lives:**

- `server/managed/`
- `docs/managed-runbooks.md`

### DG-420 — Admin MCP access to story designs and themes

Completed 2026-11-23. Roadmap item: [DG-420](/Roadmap/completed/DG-420-admin-mcp-designs-themes/item.md).

**Shipped:** Administrators' MCP clients read and write story designs and themes (story_template_read, story_template_write, theme_read, theme_write) as drafts through the Design area's validation, revision and audit path; other people get the not-found refusal (ef931c0b; supervisor proof on main a717fb40: pnpm gate --full PASS, --db all PASS).

**Planned vs delivered:** Writes land as drafts for review, as the Design area does; the item text said read and write without naming the draft step.

**Known gaps:** None beyond the Design area's own review flow: publishing a design draft stays with a person.

**Where the code lives:**

- `server/managed/mcp/design-tools.mjs`
- `server/managed/mcp/tools.mjs`

### DG-425 — Heading ids on publication copies

Completed 2026-11-23. Roadmap item: [DG-425](/Roadmap/completed/DG-425-heading-ids-on-publication/item.md).

**Shipped:** Landed as 6a9033f3: a folder publication's copies store every id-less Markdown heading with an id derived from the copy and the heading (sha256 of copy id, level, text, occurrence), so the snapshot hash, the reviewer's item snapshot and the copy at approval are the same bytes (migration 084 holds) and a heading that keeps its level and text keeps its id on republication; copy diagnostics move forward with the inserted ids. Gate exit 0 (913 s); managed-folder-publications DB suite green.

**Planned vs delivered:** A single document's approval into Public does not add ids yet; that milestone moved to DG-434.

**Known gaps:** None.

**Where the code lives:**

- `server/managed/public-copies.mjs`
- `server/managed/folder-publication-services.mjs`

### DG-428 — DB suites build the managed engine bundle when it is missing or stale

Completed 2026-11-22. Roadmap item: [DG-428](/Roadmap/completed/DG-428-engine-bundle-before-tests/item.md).

**Shipped:** The gate and the DB suite runner build the private content engine bundle when it is missing or its recorded source digest is stale, and leave a current one alone; landed as 3e601390 (builder gate exit 0 in 247 s; managed-proposal-routes with the bundle moved aside rebuilt it and passed 21/21).

**Planned vs delivered:** The ensure step lives in its own script, scripts/ensure-managed-engine.mjs, shared by the gate and the DB runner, rather than inline in each.

**Known gaps:** No guard for a bundle edited by hand without a source change; the digest covers sources only.

**Where the code lives:**

- `scripts/`

### DG-434 — Heading ids on single-document approvals into Public

Completed 2026-11-23. Roadmap item: [DG-434](/Roadmap/completed/DG-434-heading-ids-on-single/item.md).

**Shipped:** Approvals into Public of a single Markdown document store heading ids: every publicRevision caller in review-services writes ids by copyHeadingIds (deterministic from the Public document id), migration 097 lets check_review_publication accept the submitted bytes with only trailing {#s-…} runs inserted on id-less heading lines, and assertRewriteOnly checks the same in the service (landed 8a9e9bcd; supervisor --db all green on 8a9e9bcd, 2375 s)

**Planned vs delivered:** Delivered as planned.

**Known gaps:** A Public document's own legacy head approved as it is (plan === null in publishDocumentProposal) publishes the existing revision unchanged, so an id-less legacy head there still publishes without ids; The on-top, reseal and merged-append update paths had no DB test that fails without their wiring, and update approvals were byte-checked by neither layer; continued in DG-437

**Where the code lives:**

- `server/managed/migrations/097-heading-ids-on-approval.sql`
- `server/managed/public-copies.mjs`
- `server/managed/review-services.mjs`

### DG-435 — Seven DB suites follow stored heading ids

Completed 2026-11-23. Roadmap item: [DG-435](/Roadmap/completed/DG-435-seven-db-suites-follow/item.md).

**Shipped:** Landed as 3dbac6ed: the seven DB suites that compared stored Markdown with the submitted bytes (comments, flatten, write, lifecycle, starter content, resolution, story follow-up) expect the heading ids DG-317 stores where it intends them, and a renamed legacy starter whose first revision is the shipped text with generated heading ids is found again (code fix in the starter seed, fail-without-fix proven). Supervisor proof on main cf76de18: pnpm gate --db all green (2312 s).

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- `server/managed/starter-seed.mjs`

### DG-437 — Byte check on update approvals into Public

Completed 2026-11-23. Roadmap item: [DG-437](/Roadmap/completed/DG-437-byte-check-on-update/item.md).

**Shipped:** Update approvals into the Public area store only the approved bytes: the service runs the rewrite-only byte check (heading ids included) before appending on every update path, and migration 098 adds the matching database check. Landed as 2d282f25; pnpm gate green on the landed head; supervisor pnpm gate --db all on 2d282f25 green (exit 0, 2,708 s).

**Planned vs delivered:** Delivered as planned.

**Known gaps:** An unmarked reseal is checked by the service only, not by the database constraint.; No raw-SQL subtests exercise migration 098's constraints directly.; The faulty-engine DB proof covers only the switched path.; The regular expression in the byte check has a performance note, not a measured bound.

**Where the code lives:**

- `server/managed/review-services.mjs`

### DG-440 — Security follow-ups left by the DG-64 hardening

Completed 2026-11-23. Roadmap item: [DG-440](/Roadmap/completed/DG-440-security-follow-ups-left/item.md).

**Shipped:** The story PDF export record checks read access on every drawn part again inside its own transaction, so an access change after the reread is refused (409 export-parts-changed). YAML resource bounds guard the three-way merge, the proposal merge view, reconcile, review overrides and the Markdown/YAML import plan: a stored text past a bound is 422 invalid-content, never parsed, nothing written. The icon SVG check refuses unprefixed XHTML elements and non-local src/data/poster/srcset/action values outside foreignObject, follows the XML NameStartChar rule for character references, and refuses markup hidden in comments and any '<' inside CDATA; its slow-input test runs each case in a worker with a deadline. The hosted walk step securityHeadersWalk proves CSP, XSS and CSRF behaviour in a real browser. Landed as 35a4e987.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** Story readers, the other stored-text readers and approval of a submitted revision past a YAML bound are not bounded yet: follow-up DG-441.; The app page's own CSP under the dev server comes from Vite; only the managed-server unit test covers the production app-shell policy.

**Where the code lives:**

- `server/managed/export-records.mjs`
- `server/managed/safe-yaml.mjs`
- `server/catalog-core.mjs`
- `scripts/tests/managed-e2e-browser.mjs`

### DG-441 — Bound the remaining stored-YAML readers

Completed 2026-11-23. Roadmap item: [DG-441](/Roadmap/completed/DG-441-bound-the-remaining-stored/item.md).

**Shipped:** Every remaining server reader of stored YAML named in DG-441 checks the YAML write bounds before any parser runs: story source, envelope, ids and template readers; the revision digest; component reads and catalog links; catalog entry text; block definitions; product and project text; design folds. Past a bound each reader takes its existing unreadable path or answers 422 invalid-content, never a 500 or a partial parse. Approving a proposal whose submitted revision is past a bound answers 422 before anything is branched, read further or written, also when the proposal is stale; the proposal stays open. Landed as 8534e634 (gate exit 0 in 973 s, 8 DB suites green with 109 tests, opus reviewer PASS on all four deliverables).

**Planned vs delivered:** Delivered as planned.

**Known gaps:** The other stored-text readers and publish paths (snapshot comparison, raw parseDocument readers, safeYaml/front-matter/checkText readers, folder publication, together runs, server revision, Public catch-up, design defaults, profileOf) and the reviewer notes move to DG-443.; 73 reached DB suites and the browser walk were not run on this item; they run in the supervisor's nightly --db all on main.

**Where the code lives:**

- `server/managed/safe-yaml.mjs`
- `server/managed/review-services.mjs`
- `server/managed/story-source.mjs`
- `server/managed/story-envelope.mjs`
- `server/managed/revision-digest.mjs`
- `server/managed/component-services.mjs`
- `server/managed/catalog-entry-text.mjs`
- `server/managed/block-kinds.mjs`
- `server/managed/product-text.mjs`
- `server/managed/project-text.mjs`
- `server/managed/design-fold.mjs`

### DG-443 — Bound the stored-YAML readers DG-441 left

Completed 2026-11-23. Roadmap item: [DG-443](/Roadmap/completed/DG-443-bound-the-stored-yaml/item.md).

**Shipped:** a538e5f0: every server reader of stored YAML (raw parsers, profile, resolution, document, image and MCP readers, checkText callers, publish paths, hosted catalog startup corrections) holds the YAML write bounds before it parses; a stored text past one is refused with 422 naming the bound or treated as unreadable, before anything is published. Browser design-default reader bounded; product edit answers 422 naming the bound; a project release is refused before its releases document is made. Hostile-YAML test budget measured in CPU time. pnpm gate exit 0 789s on source-identical 2bca455c; DB suites managed-publish-yaml-bound, managed-folder-publications, managed-publish-together, hosted-catalog-store, managed-catalog-references, managed-projects, managed-document-block-publication, managed-products green (114 tests, 236s); the other 123 reached DB suites run in tonight's supervisor --db all. Opus reviewer PASS on all six deliverables.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** The browser's own front-matter reader is not yet bounded (DG-444).; A concurrent project save between the releases document's create and its link can still leave that document orphaned; reviewer cleanups collected there (DG-445).

**Where the code lives:**

- `server/managed/safe-yaml.mjs`
- `server/managed/document-inspection.mjs`
- `server/managed/review-services.mjs`
- `server/managed/folder-publication-services.mjs`
- `server/managed/repositories/hosted-catalog.mjs`
- `server/managed/project-services.mjs`

### DG-444 — Bound the browser's front-matter reader

Completed 2026-11-23. Roadmap item: [DG-444](/Roadmap/completed/DG-444-bound-the-browser-s/item.md).

**Shipped:** The browser's YAML reader (readYamlValue in src/managed/document-front-matter.ts, used by the front matter, research bundle rules, brand-block chart heads and block definitions) holds a text to the YAML write bounds (yamlWriteProblem with YAML_WRITE_LIMITS) before it parses, like the server's boundedYaml (DG-443): a long scalar, a %YAML 1.1 directive, more than 5000 keys, or a !!set/!!omap/!!pairs tag is unreadable in the tab as on the server. Landed as e856c4bd (source identical to gated 3a60d154; pnpm gate exit 0 in 958 s; no DB suite or walk step reached); opus reviewer PASS, its three non-blocking notes applied before the gate; six new tests fail without the check and pass with it.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** No browser run opened a document past a bound in the hosted UI; the proof is the unit tests through the same reader the editor, preview and brand blocks call.

**Where the code lives:**

- `src/managed/document-front-matter.ts`
- `scripts/tests/document-front-matter-client.test.mjs`
- `scripts/tests/document-brand-blocks.test.mjs`

### DG-445 — Release add leaves no releases document on a stale project save

Completed 2026-11-23. Roadmap item: [DG-445](/Roadmap/completed/DG-445-release-add-leaves-no/item.md).

**Shipped:** 3f9da02f (DG-445): adding a first release creates its releases document and links it in one store transaction, so a stale If-Match answers 412 and leaves no releases document (unit test proven fail-without-fix; new managed-projects DB case green); approvalError lives once in routes/domain.mjs for the proposal and folder-publication approvals; the four product editing MCP tools answer a product past a YAML bound with the routes' 422 naming the bound (proven); each hosted catalog seed correction holds its output to the catalog bounds and skips with reason "output" (proven). pnpm gate exit 0 301s on eadad197; 8 DB suites green (129/0, 263s); the other 98 reached DB suites run in tonight's supervisor --db all. Opus reviewers: FIX then lead-verified small fixes on both builder branches.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** Not done (no milestone): the repeated yamlWriteProblem passes per MCP save named in the why-text; the release-entry and Illustration Primitives seed corrections still stamp their receipt silently when their output would be past a bound (documented in docs/managed-catalog.md). Staleness found at execute is covered by the unit fake only, not on PostgreSQL.

**Where the code lives:**

- `server/managed/project-services.mjs`
- `server/managed/content-services.mjs`
- `server/managed/routes/domain.mjs`
- `server/managed/mcp/product-tools.mjs`
- `server/managed/repositories/hosted-catalog.mjs`

### DG-446 — Story version links open that version

Completed 2026-11-23. Roadmap item: [DG-446](/Roadmap/completed/DG-446-story-version-links-open/item.md).

**Shipped:** A story's version link (#m/doc/<id>&history=<revision>) opens Details on Versions with that version expanded and focused, whether pasted in a fresh tab or followed from the open story page; the address then moves on to the story page, and Escape leaves it as before. The story redirect in document-view waits while &history= is set, as it does for &compare= (DG-387). Walk step storyVersionLinkWalk covers both ways (the open-tab check fails without the fix). Landed 98cdd90f.

**Planned vs delivered:** The item assumed every story version link was dropped; a link pasted in a fresh tab already worked, only one followed from an open story page lost the version.

**Known gaps:** None.

**Where the code lives:**

- `src/managed/document-view.tsx`
- `scripts/tests/managed-e2e-browser.mjs`

### DG-447 — smoke:managed rejects every staged shared spec module (assertIllustrationRuntimeTree)

Completed 2026-11-24. Roadmap item: [DG-447](/Roadmap/completed/DG-447-smoke-managed-rejects-every/item.md).

**Shipped:** The managed image smoke test accepts the shared spec modules and generated designs the build stages on purpose and still rejects any other source directory under /app/src (beca8a3a). Evidence: combined proof on main 1ef8573f (task b9o5kc2ew): ATLAS_PROOF=1 gate --full green 880s (check 673s), 17-step walk green 838s, --db all 1 suite red (managed-mcp-tool-groups, DG-335 E3 tools without a group, unrelated to this item).

**Planned vs delivered:** None.

**Known gaps:** None.

**Where the code lives:**

- `scripts/`

### DG-450 — managed-search DB suite stores a 1.2 MB scalar the write bound now refuses

Completed 2026-11-23. Roadmap item: [DG-450](/Roadmap/completed/DG-450-managed-search-db-suite/item.md).

**Shipped:** The managed-search DB suite's large-text security-review case stores ~1.2 MB per document split over two ~600 KB scalars (description and a node's description), within the 1 MiB lexeme write bound; the bound is unchanged. node scripts/test-managed-db.mjs --suite managed-search: 10/10 on 92b3ecbb (2 pages, slowest 61 ms).

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- `scripts/integration/managed-search.test.mjs`

### DG-451 — Folder restore answer shows the folder's parent

Completed 2026-11-24. Roadmap item: [DG-451](/Roadmap/completed/DG-451-folder-restore-answer-shows/item.md).

**Shipped:** Restoring a folder from the Trash answers, through the route and the MCP trash restore-folder verb, with the folder a read then serves: its parent (visible-parent facts as getFolder), tags and profile (04cbe357)

**Planned vs delivered:** The answer also gains the tags and profile a read adds (withProfile), beyond the planned parentId; the route DB test uses a restricted folder, since an inherited folder loads its parent anyway and passed without the fix

**Known gaps:** The other 26 DB suites the change reaches run in the supervisor's combined proof on merged main

**Where the code lives:**

- `server/managed/deletion-services.mjs`

### DG-457 — Readiness accepts a newer add-only database schema

Completed 2026-11-30. Roadmap item: [DG-457](/Roadmap/completed/DG-457-readiness-accepts-a-newer/item.md).

**Shipped:** A release stays ready on a database a newer release migrated when every newer migration starts with -- rollback: add-only; migrations record that mark in schema_migrations.rollback, and an unmarked or no-rollback newer migration or an older schema keeps readiness at 503 (a846ec0a; live proof: upgrade-check run 72569-7fda4301 passed, enforced, previous image 61e686f6 on schema 111)

**Planned vs delivered:** 'Within the same major' is a rule for migration authors (a breaking change marks its first migration no-rollback), not a version comparison in code; Milestone 3 used a probe migration 111 that was never committed, on own image tags; the real previous-release pair is checked by DG-456

**Known gaps:** Rollback through the release workflow (migrate and grants jobs) moved to DG-496; the backup export and pnpm dev still require the exact schema version; The upgrade check still probes a database migrated only by the new release; migrating with the previous ops image first and writing a row is not done

**Where the code lives:**

- `server/managed/schema-version.mjs`
- `server/managed/postgres.mjs`
- `scripts/migrate-managed.mjs`

### DG-458 — Render grants for people in many directory groups

Completed 2026-11-29. Roadmap item: [DG-458](/Roadmap/completed/DG-458-render-grant-many-groups/item.md).

**Shipped:** Render grants seal a SHA-256 digest of the person's groups (claims version 2), so a person in any number of groups can render; verify admits only when the rechecked session or API-key row's groups hash to that digest (48c848ea). Checks on merged main e347c732: pnpm gate --base 168c7a96 exit 0 (981 of 1167 unit tests, 973 s); DB suites managed-render-grant, managed-job-permission-change, managed-api-keys, managed-starter-content, hosted-design-changes, hosted-design-layout-fold, managed-auth-routes, managed-areas, managed-mcp-document-write, managed-mcp-document-lifecycle, managed-story-create all green. Full proof (pnpm check, --db all, walk) not run: it needs the ATLAS_PROOF mark.

**Planned vs delivered:** Delivered as planned; the actor group cap became a 10 000 read bound instead of none.

**Known gaps:** None.

**Where the code lives:**

- `server/managed/render-grant.mjs`
- `server/managed/repositories/api-keys.mjs`

### DG-459 — Starter run survives a renamed product that holds its catalog entry

Completed 2026-11-29. Roadmap item: [DG-459](/Roadmap/completed/DG-459-starter-product-catalog-bound/item.md).

**Shipped:** A starter run completes when a renamed Public product already holds a starter's catalog entry: the bound product counts as delivered, and sub-products find their parent by slug or by catalog reference under Public › Products (a8be9743). Checks on merged main e347c732: pnpm gate --base 168c7a96 exit 0 (981 of 1167 unit tests, 973 s); the 11 reached DB suites green (managed-starter-content 60 pass, 10 pack-only skips, both new DG-459 cases ok; managed-areas, managed-auth-routes, managed-mcp-document-write, managed-mcp-document-lifecycle, managed-story-create among them). Full proof (pnpm check, --db all, walk) not run: it needs the ATLAS_PROOF mark.

**Planned vs delivered:** Parent lookup by catalog reference searches only Public › Products, not the whole Public tree.

**Known gaps:** A renamed product moved outside Public › Products leaves its starter sub-products skipped-dependency; docs/managed-platform-contract.md states it.

**Where the code lives:**

- `server/managed/starter-product.mjs`

### DG-461 — Tests red on main after DG-343 and recent landings

Completed 2026-11-29. Roadmap item: [DG-461](/Roadmap/completed/DG-461-red-tests-after-dg343/item.md).

**Shipped:** Tests red on main after DG-343 pass again at their causes: the design fold approves its own proposal of the current head beside another person's (internal besideOpen, not reachable from HTTP or MCP), MCP error checks assert idempotencyKey separately, auth-routes scopes its UPDATE to one session, plus the L-414 fixture, revocation-window rows, plain-string backup SQL, import-history pattern and gate-plan ~ token (1539f511, e347c732). Checks on merged main e347c732: pnpm gate --base 168c7a96 exit 0 (981 of 1167 unit tests, 973 s); the 11 reached DB suites green (managed-starter-content 60 pass, 10 pack-only skips, both new DG-459 cases ok; managed-areas, managed-auth-routes, managed-mcp-document-write, managed-mcp-document-lifecycle, managed-story-create among them). Full proof (pnpm check, --db all, walk) not run: it needs the ATLAS_PROOF mark.

**Planned vs delivered:** managed-areas now expects 409 revision-already-proposed (the rule is per revision, as DG-343 documents) rather than accepting a second proposal; storyStudioMapWalk needed no change (its reset exists since DG-359; walk 85/85).

**Known gaps:** None.

**Where the code lives:**

- `server/managed/review-services.mjs`
- `server/managed/design-fold.mjs`

### DG-465 — Story render: first call answers, image links last their lifetime

Completed 2026-11-29. Roadmap item: [DG-465](/Roadmap/completed/DG-465-story-render-first-call/item.md).

**Shipped:** The story verb render declares longCall and gets a 45 s call budget once the MCP route holds the socket, so a cold first call answers with renders; each render imageUrl links its own render for 5 minutes from that call (a cache hit too), apart from the shared LRU, and serves repeated and concurrent loads. Landed on main as e6d31182 (squash of wp/deck-fixes); pnpm gate exit 0 (1121 s) on the rebased branch

**Planned vs delivered:** No warm-up job: the renderer already keeps one warm browser, and the two page loads per first call are what needed more time. The cold-call check against the real render service and the production proxy moved to DG-456.

**Known gaps:** Links are served only by the replica that minted them; concurrent loads with an API key still count against its four in-flight slots.

**Where the code lives:**

- `server/managed/mcp/`
- `server/managed/story-render-images.mjs`
- `server/managed/routes/mcp.mjs`

### DG-469 — Stale embed pins are shown to the author and can be updated

Completed 2026-11-29. Roadmap item: [DG-469](/Roadmap/completed/DG-469-stale-embed-pins/item.md).

**Shipped:** A writer of a document sees, once in the document bar, 'N embed(s) changed since this revision pinned it' with an Update pins action; it re-saves the stored text with every stale ws/ embed pinned to its current readable head as one new revision on the review base with If-Match, and a concurrent edit shows the reload message. The server answer lists stale pins (reference, pinned and head revision ids and times) to writers only and never names an unreadable head; proposals list the stale embeds by target document id. MCP: document_write repin changes no text (docs/managed-mcp.md row, skill reference, tool contract 4.14.0; API contract 1.23.0); document_read view=pinned then returns the head. Proof: managed-stale-pins and managed-stale-pins-ui unit tests, the managed-document-resolution DB case (12 of 12), and stalePinsWalk (12 of 12). Landed in fad3dbd9 and 8436b45a.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** Embeds inside view blocks, story roots and pins to a publication are not flagged as stale; review rows name a stale embed by ws/ id, not by title.; Update pins on a published shared document is proven by unit and DB tests, not by a browser step.

**Where the code lives:**

- `src/managed/stale-pins.ts`
- `server/managed/document-resolution.mjs`

### DG-477 — Folder listings in alphabetical order

Completed 2026-12-01. Roadmap item: [DG-477](/Roadmap/completed/DG-477-folder-listings-in-alphabetical/item.md).

**Shipped:** A folder's documents list A to Z by title (numbers by value, case ignored) on every page, keyset-paged on (title, id) with migration 108's collation and partial indexes; an old cursor is refused with 400 invalid-cursor. Home, the explorer, the side bar tree and the reference picker follow the server order; MCP document_list and library_list page the same order (API 1.28.0, MCP 4.16.0). DB suite managed-folder-title-order and walk step referencePickerWalk (a 52-diagram folder across Load more) prove it.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- `scripts/integration/managed-folder-title-order.test.mjs`
- `src/spec/natural-order.ts`

### DG-478 — Search: index story slides, diagram narration and flow labels

Completed 2026-11-30. Roadmap item: [DG-478](/Roadmap/completed/DG-478-search-index-missing-content/item.md).

**Shipped:** Search finds a word that occurs only in a story slide's body or speaker notes, a diagram story step, a flow label (every written form) or an image document's alt text, caption or credit. The index and the matcher read the same fields (DG-245 holds). Migration 109 marks existing diagram, component, story and image rows for re-extraction, and the startup backfill rebuilds them. Landed as 867d0f1e on main. The supervisor ran its fast gate, walk steps storySlideSearchWalk, fullTextSearchWalk and paletteWalk, and the DB suites managed-search-index, managed-search, managed-folder-delete-search and managed-better-auth before landing. The rebuild test d4dd1033 seeds schema-108 rows, migrates and backfills; it has fail-without-fix proof.

**Planned vs delivered:** The migration is 109, not the 107 the plan expected: 107 and 108 were taken by other items. It bumps the schema version to 109.; Images are included: their alt text, caption and credit live in the source bytes, so stop condition 3 did not apply.; The end check runs as the walk step storySlideSearchWalk in hosted mode instead of a manual pnpm dev check.

**Known gaps:** Milestone 3 is met through the item's own cases, not the fixture corpus. The three fixture cases this text serves (F1 story slide, F2 flow label, F2 step narration) cannot run against real documents until DG-480's fixture runner loads tests/fixtures/search/corpus.json through the services. Here the same text classes are proven by unit cases (a) to (e) in hosted-full-text-search.test.mjs and the walk step. DG-480 runs all 25 cases through the HTTP route.

**Where the code lives:**

- `src/spec/`
- `server/managed/migrations/`

### DG-480 — Search: ranked query and the search answer

Completed 2026-12-01. Roadmap item: [DG-480](/Roadmap/completed/DG-480-search-ranked-query/item.md).

**Shipped:** The hosted search answers from the part index, ranked in tiers over the stages all, infix, corrected and any (none when nothing matches), with the matched parts as evidence, counts per kind, a timeline and tag counts in one facets statement, a cursor, and contract 1.45.0; it never counts a document the caller cannot open (main a5bc66c1 in 6792cc7d; fast gate green, 9 steps, 930 unit files, 983 s; DB suites managed-search 25, managed-search-index 8, managed-search-part-index 1, managed-search-ranked 11, managed-store 10, managed-mcp-call-cost 3, managed-read-routes 4, managed-statement-budget 1, all 0 fail)

**Planned vs delivered:** Timing milestone not met (owner 2026-12-01, Land now, speed up later): the search statements meet 20 ms (one word median 15.2 ms, p95 18.3 ms) but the whole search is about 52 ms median because the policy page costs about 37 ms, measured on one small database with scripts/search-timing.mjs, not at 20,000 documents; DG-503 makes the permission check fast enough; Counts, timeline and tag counts are taken only from rows with no pins, no catalog sources and no copy origin (owner 2026-11-30, Safe now, exact later), so they may read low; a first page the policy step empties answers stage none (lead decision 2026-12-01); DG-500 makes both exact

**Known gaps:** Exact counts from stored closure targets and removal of the stage-none rule: DG-500; A faster permission check for a results page: DG-503; MCP find with evidence: DG-481 (mcp follow-up); Not verified: the browser walk (until tonight's whole walk), the palette in pnpm dev, a real Azure PostgreSQL

**Where the code lives:**

- `server/managed/search-query.mjs`
- `server/managed/read-services.mjs`
- `server/managed/postgres.mjs`

### DG-486 — Search: comments in the ranked list

Completed 2026-12-02. Roadmap item: [DG-486](/Roadmap/completed/DG-486-search-comments-ranked/item.md).

**Shipped:** Search finds comment threads with the same words, spelling correction and fallback ladder as documents (contract 2), on its own index (migration 129, partial GIN expression indexes) and its unchanged comment policy; the answer's comments carry the anchored part, marked snippet ranges, thread link, stage, corrected/missing words and the document's folder (null when the caller cannot read it); the search window lists them in a Comments section after assets and catalog, with folder path, the whole thread in the preview (matched entry marked), Open and Open tab landing on the thread; MCP find takes comments: true (contract 1.65.0 / 4.31.0). Landed as 06aea88b (phase A: gate green 1346 s, DB managed-comment-search 1/1, managed-mcp-comments 9/9) and a05c3298 (phase B: gate green 519 s, walk searchCommentsWalk, catalogChooserWalk, iconBrowserWalk passed).

**Planned vs delivered:** MCP asks for comments only with comments: true; no kind comment value, which would have pushed tools/list past its 61,440-byte budget (61,435 modern / 61,265 classic as shipped).; Contract 4 section 5 'a comment shows the thread' read as: the preview loads the whole thread through the comments panel's existing route after the 120 ms settle and marks the matched entry; the matched entry alone is the fallback while loading, on refusal or when the entry is gone (supervisor decision, option 2).; Added after planning: folderId on each comment hit (folder.read over the facts the thread's access already loaded, no extra read) so comment rows draw the folder path like asset rows; no Copy link and no Show in folder for comment rows.; The walk step is searchCommentsWalk, step 24g (DG-520 took 24f).

**Known gaps:** Search highlights are faint in the dark theme (pre-existing, all search highlights, not only comments); follow-up to be allocated by the supervisor.; At phone width the preview is hidden but the thread read still runs, as the cover read does for asset rows.; tools/list has 5 bytes of headroom under its budget after this item.

**Where the code lives:**

- `server/managed/comment-search.mjs`
- `server/managed/read-services.mjs`
- `server/managed/mcp/`
- `server/managed/migrations/129-comment-search-vector.sql`
- `src/shell/search-modal/`

### DG-496 — Rollback through the release workflow after an add-only migration

Completed 2026-11-30. Roadmap item: [DG-496](/Roadmap/completed/DG-496-workflow-rollback-after-add-only/item.md).

**Shipped:** The previous release's migrate and grants jobs accept a database a newer release extended with add-only migrations, so a rollback runs through the release workflow; the upgrade check proves it with --previous-ops (live run 25402-3cb24502 passed at 1.0.0).

**Planned vs delivered:** The rollback proof is an optional upgrade-check flag run by hand; the release task does not pass it yet.

**Known gaps:** The previous release's backup job still requires its exact schema version; backups wait for the forward release.; The previous release's grants leave tables only the newer release uses without runtime grants until the newer release is installed again.

**Where the code lives:**

- `scripts/migrate-managed.mjs`
- `scripts/db-roles-managed.mjs`
- `server/managed/schema-version.mjs`
- `scripts/release/upgrade-check.mjs`

### DG-479 — Search: part index and word lexicon

Completed 2026-11-30. Roadmap item: [DG-479](/Roadmap/completed/DG-479-search-part-index/item.md).

**Shipped:** Every save writes a weighted search row, one row per part (section, element, flow, step, slide) and the corpus words in the same transaction, and startup rebuilds rows whose vectors are empty (ecbeba33, landed on main ffbbdcd6).

**Planned vs delivered:** Part rows and lexicon words are staged per transaction and flushed in one sorted statement through a new store hook (tx.beforeCommit), so two saves cannot deadlock on the lexicon; a part's label, identifiers and body share one 120,000-character vector budget.; Migration 111 is marked no-rollback: a release before 111 rewrites rows without the vectors, so a rollback leaves them stale until the next startup repair.; Evidence: supervisor landing of ecbeba33 with the fast gate green (1925 s) and DB suites managed-search-index, managed-search-part-index, managed-write-statement-budget, managed-better-auth and managed-db-roles passing; the owner's dev server on port 6181 restarted on migration 111 with readiness 200.

**Known gaps:** No reader: the HTTP search, the palette and MCP find still use the old path (DG-480).; Five reviewer hardening points deferred: a dry-run constraint check that also flushes staged rows, a test for a last write with no index, reset or refuse a stage after the flush, chunking the backfill flush by size, and beforeCommit calling the guard directly.; Not verified: migration 111 on a real Azure PostgreSQL (DG-456 pilot acceptance), the browser, and a revert run of the part-index DB suite.

**Where the code lives:**

- `server/managed/search-text.mjs`
- `server/managed/migrations/`
- `src/spec/search-parts.ts`

### DG-497 — The release task proves a workflow rollback by default

Completed 2026-12-01. Roadmap item: [DG-497](/Roadmap/completed/DG-497-release-proves-workflow-rollback/item.md).

**Shipped:** pnpm release proves a workflow rollback by default: it names the previous atlas-ops image from --previous-image, reads its tag in the registry, pulls it and passes --previous-ops to the upgrade check; a tag the registry reports absent (a first release) skips the check with a stated reason in the log and release-run.json, and a failed read or pull stops the release before the upgrade check and the push. Landed as b26f1461; unit release-path and release-upgrade-check 56/56; live upgrade check 94777-707c6eec passed at 1.0.0 with the previous release's own ops image (041012ee, schema 119) on a database the new release (3a30036d) migrated to 120 with a real add-only migration; main f02c1d19 full gate green (supervisor).

**Planned vs delivered:** The live proof built the previous and new images locally and ran the upgrade check as step 5 passes them, rather than reading and pulling them from a registry: the Docker Desktop engine here cannot reach a loopback registry, and the production registry's newest release (2026-11-25) predates DG-496, so a rollback to it cannot pass. The registry read and pull run live moved to DG-456. The upgrade check's note now says the release task passes --previous-ops whenever the tag exists.

**Known gaps:** A release-task run against a real registry, with a previous release that contains DG-496 (DG-456).

**Where the code lives:**

- `scripts/release/release.mjs`
- `scripts/release/upgrade-check.mjs`

### DG-498 — Search: write-path hardening of the part index

Completed 2026-12-02. Roadmap item: [DG-498](/Roadmap/completed/DG-498-search-part-index-hardening/item.md).

**Shipped:** The search part-index writer checks staged part and lexicon rows in a dry run, resets or refuses a stage after its flush, flushes the backfill in size-bounded chunks and calls the write guard directly from beforeCommit, with a test for a last write that has no index (main 463f0563).

**Planned vs delivered:** Delivered as planned.

**Known gaps:** A row whose vectors are left NULL by a failed write stays unfindable until a restart runs the repair

**Where the code lives:**

- `server/managed/`

### DG-499 — Audit record export route for administrators

Completed 2026-12-01. Roadmap item: [DG-499](/Roadmap/completed/DG-499-audit-export-route/item.md).

**Shipped:** Administrators read and download the audit record in Atlas: Administration, Audit tab (time range, optional action prefix and person, a table page and an NDJSON download), GET /api/v1/admin/audit (listAuditRecords, API contract 1.56.0) and the MCP tool admin_audit_list (contract 4.25.0); oldest first, at most 100 rows a page with sealed cursors, decided as admin.audit.read for platform administrators, every page itself audited; migration 121 adds the (created_at, id) index. Landed as 6be97bfb on main; fast gate green on 64746a77 (891 unit tests), auditExportWalk 17/17, DB suites managed-administration 15/15 and managed-mcp 30/30.

**Planned vs delivered:** The window's end defaults to now and is clamped to five minutes before now, fixed by the first page and carried in the cursor, so rows of still-open transactions cannot appear later inside a window already exported.; The action filter is a plain prefix compared with starts_with (no wildcards to escape), and the export is paged at 100 rows; the Audit tab's Download follows the cursor and writes NDJSON only, no CSV.; Hosted MCP gives a read tool no audit request ID, so admin_audit_list makes one on the server per call, as the HTTP route does (unit test failed without the fix).

**Known gaps:** A transaction open longer than five minutes (none today) could still commit a row behind a window already exported; the runbook says to export the window again and compare row IDs when completeness matters.; The database reader role atlas_audit_reader and its psql copy recipe stay as break-glass for when no Atlas administrator is available, or for columns the route leaves out.

**Where the code lives:**

- `server/managed/admin-services.mjs`
- `server/managed/routes/admin.mjs`
- `server/managed/repositories/platform.mjs`
- `server/managed/mcp/tools.mjs`
- `server/managed/migrations/121-audit-export.sql`
- `src/managed/admin/audit-tab.tsx`
- `src/managed/admin/audit-model.ts`

### DG-500 — Search: exact counts from stored closure targets

Completed 2026-12-01. Roadmap item: [DG-500](/Roadmap/completed/DG-500-search-exact-counts-from/item.md).

**Shipped:** Search counts, the timeline and tag counts are exact again and never include a document the caller cannot open: migration 120 stores each search row's closure (documents, revisions, publications, targets) through a trigger and a batched start-up repair, and the ranked scope SQL leaves out every row whose closure the caller cannot fully read, mirroring the policy walk (folders, deletions, private drafts, readers without drafts, publication targets, copy lineage, unsettled folders, depth/node/byte limits, publication cap). The DG-480 safe-row rule and stage-none rule are gone. Landed in main d0a8d931 (DG-500 commit 17f8087b); proof on that tree: fast gate --base 041012ee green (words, format, lint, typecheck, planning, 1248 unit tests, 1464 s); DB 8/8 green (managed-search, managed-search-closure 4/4 incl. scope SQL vs policy conformance, managed-search-ranked with the 25 fixture cases via HTTP, managed-mcp, managed-mcp-comments, managed-mcp-request-keys, managed-story-create, managed-better-auth); walk green (beaWalk, keysWalk, parityWalk, readerOpenWalk, home walks). Reviewer PASS; unit red proofs reproduced.

**Planned vs delivered:** Timing was met against the lead's measurable target on the builder's 20,050-row synthetic fixture (every case: after statements median <= before statements p95, after whole-search median <= before whole-search p95, same answer stages), after a closure_rows MATERIALIZED rewrite; the slow path of the publication bound (pinned parts plus a document published many times) was not timed here and went to DG-503.; The read-budget stop (a part with more than 100 authorities) and the integrity stops are not mirrored in the scope SQL: they are stops, not denials, the same for every caller, so the page stops instead (reviewer judgement 2026-12-01). Rows in an unsettled folder are now left out silently instead of failing their page.; Migration number 119 went to DG-504, which landed first; this item's migration is 120.

**Known gaps:** Not verified: a browser check of the search palette counts, Azure PostgreSQL, and the closure backfill's duration on a large database (a release-notes line).; No DB red run of the closure conformance suite; its red rests on unit red proofs and the reviewer's reading.

**Where the code lives:**

- `server/managed/search-query.mjs`
- `server/managed/search-text.mjs`
- `server/managed/migrations/120-search-closure.sql`

### DG-501 — Search: rows without vectors are rebuilt without a restart

Completed 2026-12-01. Roadmap item: [DG-501](/Roadmap/completed/DG-501-search-rebuild-unbuilt-rows/item.md).

**Shipped:** A search row stored without the content engine (a save, publication or rename while the engine could not load) is rebuilt by a bounded repair pass seconds after its write commits, on the store that wrote, at most one pass waiting and one running per store, logging counts or a code only; a daily search-index-repair job, after db-telemetry, rebuilds what is left under the backfill lock. The platform contract lists every daily job.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- `server/managed/search-text.mjs`
- `server/managed/composition.mjs`
- `server/managed/postgres.mjs`

### DG-503 — Search: faster permission check for a results page

Completed 2026-12-19. Roadmap item: [DG-503](/Roadmap/completed/DG-503-search-faster-permission-check/item.md).

**Shipped:** The publication-bound slow path of DG-500's scope SQL is bounded; on a fixture with pinned parts and one part published 600 times every statements median stays at most DG-500's before p95 (closest: a word in every document, 93.5 against 95.1 ms, load 6 to 8)

**Planned vs delivered:** Milestone 4 reworded by the lead on 2026-12-19: about 5 ms for the policy page cannot be reached by a whole service search of 19 sequential round trips (a bare BEGIN costs 0.3 ms), so the bound now covers the permission check's database statements (about 15 ms; measured 11.6 to 11.9) and the whole policy page (36.8 ms; measured 32.3); Every timing ran at load 6 to 20 (the machine never reached load 3); the targets were judged on loaded numbers, which only overstate the cost

**Known gaps:** The permission step with its program work (18.2 to 18.6 ms median), a one-word whole search at DG-480's 20 ms median, and the timing script's double count of the ladder move to DG-601; The follow-up for DG-500's owner (the publication bound is stricter than the policy near the node limit) is recorded in this item's log, not changed here

**Where the code lives:**

- `server/managed/repositories/read-models.mjs`
- `server/managed/postgres.mjs`
- `scripts/search-timing.mjs`

### DG-504 — Optional Idempotency-Key on repeated HTTP writes, emails first

Completed 2026-12-02. Roadmap item: [DG-504](/Roadmap/completed/DG-504-idempotency-key-repeated-writes/item.md).

**Shipped:** The sharing and invitation emails and the creation of comment threads, replies, documents, stories and folders accept an optional Idempotency-Key, so a repeated request with the same key answers the first result and sends no second email or record; the matching MCP tools pass the same key through (contract 4.21.0; main 0898889c, 6a33cf1d, d0a8d931).

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- `server/managed/`

### DG-507 — Users administration in Settings: list, filters and detail panel

Completed 2026-12-01. Roadmap item: [DG-507](/Roadmap/completed/DG-507-users-admin-settings-redesign/item.md).

**Shipped:** The Users tab in Settings is one list with counted status chips (Everyone, Active, Suspended, Administrators, Not signed in yet, Needs new owner), three columns (person with stored sign-in address, role, last sign-in with a status dot) and a details panel holding every action; Select mode shows checkboxes and the bulk bar; Invite is the one accent. AdminUser carries email (API 1.51.0, MCP admin_users_list and admin_user_get, MCP 4.22.0). Landed as e25edad8 on main; settings-browser, users-tab-flow, administration DB suite and the inviteWalk and handoverWalk steps green on the merged result (supervisor).

**Planned vs delivered:** Email is shown only where Atlas already stores it (personal sign-in account); company directory and development sign-in rows show the name alone. Chip counts cover the people loaded so far (50+ while more pages exist), no server change. Panel actions keep the three-word labels Hand over folders and Sign out everywhere (recorded exception).

**Known gaps:** Storing the sign-in address at every sign-in (company directory, development sign-in) is a later item.

**Where the code lives:**

- `src/managed/admin/`
- `server/managed/repositories/administration.mjs`
- `server/managed/admin-services.mjs`

### DG-506 — Who has access: inherited people shown, one General access choice

Completed 2026-12-01. Roadmap item: [DG-506](/Roadmap/completed/DG-506-access-dialog-inherited-and-general-access/item.md).

**Shipped:** The access dialog for a folder or document lists people who reach it through a folder above (Through "<folder>", or Through a folder above when the caller cannot read that folder), not removable there; one General access choice (Only people listed, Everyone signed in, Same as parent folder) replaces the Restricted checkbox and Add everyone; the role is a quiet menu holding Remove access and Make owner, and the Change owner button is gone (add the person, then Make owner). Folder and document access reads return inherited rows and General access, a folder save takes generalAccess or accessMode (exactly one), and MCP folder_access_get, asset_access_get and folder_access_set carry the same (API 1.53.0, MCP tool contract 4.24.0). No migration: General access is derived. Landed as ac1696a3 by the supervisor; checks before landing are in the item log (access unit tests, managed-asset-grants DB suite 14 of 14, eight walk steps green).

**Planned vs delivered:** Delivered as planned.

**Known gaps:** In Public, Catalog and Design the corner Close of the access dialog is hidden from the start (raised with the supervisor, not yet decided); Make owner on an inherited row is not offered; a possible follow-up, no item yet.

**Where the code lives:**

- `server/managed`
- `src`

### DG-508 — Shared mark in Personal

Completed 2026-12-01. Roadmap item: [DG-508](/Roadmap/completed/DG-508-personal-shared-mark/item.md).

**Shipped:** Personal marks what others can open: one shared mark on a folder or item shared on itself, +N for an item with people of its own inside a shared folder, and the explorer header says Shared with N; folder and document listings (HTTP and the five MCP listing tools) carry an optional sharing summary for whoever may change the item's sharing (contract 1.51.0, MCP 4.22.0). Landed as 8cc30aad on main (stack34, supervisor's landing gate and walk).

**Planned vs delivered:** Group names are never shown (no local store, one directory call per group); groups count only in the people total.; Names are the item's own grants first, then inherited ones, in stored grant order, not the order people were added.

**Known gaps:** displayNames throws above 200 ids and nameSharing swallows that, so names silently disappear on a page of more than 100 shared items; counts stay.

**Where the code lives:**

- `server/managed/`
- `server/managed/mcp/`
- `src/managed/`

### DG-509 — Stored email-and-password setting applied at server start

Completed 2026-12-01. Roadmap item: [DG-509](/Roadmap/completed/DG-509-email-password-setting-at-start/item.md).

**Shipped:** The setup wizard's stored email-and-password choice applies at server start; ATLAS_AUTH_EMAIL_PASSWORD (true, false or unset, unset true) wins over it. Off without single sign-on: only the owner signs in with a password (break-glass gate, audited auth.break-glass.sign-in), a passkey stays everyone's, a reset is mailed only to the owner, invitations carry no link; GET methods names password (API 1.55.0) and the sign-in page puts Google first and words the form for the owner. Landed as ca4306ca (stack expectations 4053de79); unit, DB managed-better-auth 22/22 with the documented query run, walk ownerOnlyPasswordWalk and ssoSignInWalk green after the restack onto DG-399; stack land/482 full gate green, main f02c1d19 (supervisor).

**Planned vs delivered:** The needs-Google-or-single-sign-on start check runs after the stored setup is applied (review finding), so Google saved only in the wizard satisfies it. The break-glass gate was narrowed to the password method without single sign-on rather than a second rule, so a passkey stays everyone's. Existing non-owner password users lose password sign-in when it is turned off: owner 2026-12-01 accepted this with a pilot note in DG-456 and a check query in the identity docs, run by the DB suite.

**Known gaps:** No migration path for non-owner password users when the setting is turned off (owner 2026-12-01: accept, pilot note).

**Where the code lives:**

- `server/managed/identity-port/better-auth.mjs`
- `server/managed/config.mjs`
- `server/managed/setup-apply.mjs`
- `server/managed/start.mjs`
- `src/managed/sign-in/`

### DG-510 — Sharing names on large pages

Completed 2026-12-01. Roadmap item: [DG-510](/Roadmap/completed/DG-510-sharing-names-on-large/item.md).

**Shipped:** Sharing summaries keep their names on large listing pages: the people lookup runs in batches of at most 200 ids (a Personal page, root plus 100 children, picks 202), so Personal, the explorer and the five MCP listing tools show up to two names per shared item. A failed batch leaves its summaries with counts only and logs sharing-names-failed (error code and number of people, never an id or a name). Landed as d0b83fea; unit managed-sharing-summary 10/10 with revert proof, DB managed-personal-areas 14/14; stack land/482 full gate green, main f02c1d19 (supervisor).

**Planned vs delivered:** Batched rather than capped, so every shared item keeps its names. MCP is in-item by pass-through: the listing tools copy the sharing summary whole, so no tool, argument or contract version changed; the MCP and platform-contract docs say how names are read and when they are missing. If one summary's picks fall into two batches and one fails, that summary shows the names from the other batch (supervisor review: accepted).

**Known gaps:** None.

**Where the code lives:**

- `server/managed/sharing-summary.mjs`
- `server/managed/read-services.mjs`
- `server/managed/composition.mjs`

### DG-511 — Access dialog: the corner Close stays until a new owner is staged

Completed 2026-12-01. Roadmap item: [DG-511](/Roadmap/completed/DG-511-access-dialog-the-corner/item.md).

**Shipped:** The access dialog keeps its corner Close in every area, Public, Catalog and Design included, while the owner search is open; it hides the corner Close only while a new owner is staged, so that choice has one way out (Cancel, Keep the current owner or Done). The DG-506 Public mount test proves it (fails without the fix) and publicOwnerHandoverWalk checks the Close before and after staging. Landed as ccfb861d.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- `src/managed/access-dialog.tsx`

### DG-512 — Access dialog: Make owner on an inherited person's row

Completed 2026-12-01. Roadmap item: [DG-512](/Roadmap/completed/DG-512-make-owner-inherited-row/item.md).

**Shipped:** Outside Public, Catalog and Design, where the viewer may change a diagram's owner, the access dialog's inherited row for a person (someone who reaches the diagram through a folder above) has a quiet role menu holding Make owner alone, under the same rule as a listed row: a person, never a group or everyone signed in, not the owner and not already staged. The row stays not removable; staging writes no grant, and Done writes only the owner change, which the server judges as before (document.owner.manage, unchanged). UI only; MCP n/a. Landed as 64746a77 by the supervisor: fast gate green, accessDialogWalk and ownerTransferWalk green; a mount test with revert proof, and the owner-transfer walk step makes a contributor of the folder above owner from his inherited row with no grant written.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- `src/managed/access-people.tsx`
- `src/managed/access-dialog.tsx`

### DG-513 — Revert proof uses dependencies that match the tree under test

Completed 2026-12-01. Roadmap item: [DG-513](/Roadmap/completed/DG-513-revert-proof-uses-dependencies/item.md).

**Shipped:** The next-wp revert proof now runs a branch's tests with dependencies matching that branch's lockfile: it takes the reviewed worktree's node_modules, then the main checkout's, when the recorded lockfile (node_modules/.pnpm/lock.yaml) equals the head's pnpm-lock.yaml, cloned copy-on-write into the scratch tree (symlink fallback); otherwise it installs offline (--frozen-lockfile --offline --ignore-scripts); otherwise every added test is inconclusive with the reason, never fails-at-head. The report names the source (dependencies.source). Evidence: landed as f1e42cc0; supervisor: hooks:test, lint:claude, words:check green on f1e42cc0; reviewer PASS with an end-to-end proven run on the DG-400 D3 branch, which adds @better-auth/scim; fixture test .claude/hooks/tests/revert-proof.test.mjs fails without the fix.

**Planned vs delivered:** node_modules is a copy-on-write clone (cp -cR, about 20 s), not a symlink as planned: the managed packaging test rejects a package that resolves outside the tree. The lead added --ignore-scripts to the offline install and a source-naming fix for the no-lockfile fallback (reviewer non-blocking findings).

**Known gaps:** The real offline-install path (source installed) is covered only by a stand-in installer; it has not run against pnpm's store. Volumes that are not APFS were not tested: there cp -c may copy in full, or fail over to a symlink.

**Where the code lives:**

- `.claude/skills/next-wp/scripts/`
- `.claude/hooks/tests/revert-proof.test.mjs`

### DG-514 — Search: timeline and tag facets counted before the date range and per kind

Completed 2026-12-02. Roadmap item: [DG-514](/Roadmap/completed/DG-514-search-timeline-and-tag/item.md).

**Shipped:** The search answer's timeline and tag counts are counted before the date range, whichever ladder stage answers, and per kind (timeline.byKind, at most 64 kinds), so the search window's bars stay put while the range moves and sum to the open kind tab's count; find returns the same values to agents (API 1.63.0, MCP 4.29.0). Landed as ad792ef2 (36dca105); supervisor gate on 36dca105: 1289 unit tests, typecheck, UI audit green; DB managed-search-ranked 4/4; walk searchTimelineWalk and searchTagsWalk green.

**Planned vs delivered:** The DG-483 client stopgap src/shell/search-modal/kept-timeline.ts is deleted; the window now picks the open tab's series with timelineOfTab, and a test fails if a client timeline cache returns. The DC-04 known-gap line naming that stopgap is superseded by this increment.; find's tool text kept main's wording to stay inside the default tools/list budget; the per-kind explanation lives in the guide and docs/managed-mcp.md.

**Known gaps:** With more than 64 kinds in one answer the per-kind series no longer add up to the totals (accepted by the review as an edge case beyond today's kinds).

**Where the code lives:**

- `server/managed/`
- `src/shell/search-modal/`
- `schema/`

### DG-515 — Search: reference lookup knows its target, answers whole documents, and writes the part's line

Completed 2026-12-02. Roadmap item: [DG-515](/Roadmap/completed/DG-515-search-reference-target/item.md).

**Shipped:** A reference search takes target (route, schema and MCP find with partTypes): it never answers the target, its parts or any document that already includes it, directly or through others; partTypes asset answers whole documents of the pickable kinds (diagram, component, doc, project, product, story) and images; each item's directive carries the part in the picker's bytes. Contract 3 amended, API 1.60.0, MCP 4.28.0. Landed as 5b26aa48; night proof green: whole walk on bf5ad382 plus reruns, --db all, full gate on 92c01983.

**Planned vs delivered:** The MCP tools/list grew past its 60 KB budget with find's target; the cap stayed and find text the schema already states was trimmed (61596 to at most 61440 bytes). Versions were placeholders renumbered at the rebase after DG-493.

**Known gaps:** partTypes ["asset"] alone also answers every other part type (the statement's base type list), so a whole-document search returns matching parts too; DG-485 settles with the supervisor whether asset alone means whole documents only (a server change) or the picker filters.; The legacy search (part index not built) ignores target.

**Where the code lives:**

- `server/managed/search-query.mjs`
- `server/managed/read-services.mjs`
- `server/managed/routes/proposals.mjs`
- `server/managed/mcp/document-tools.mjs`

### DG-518 — Read-models DB suite: XID bump too small when it runs alone or first

Completed 2026-12-06. Roadmap item: [DG-518](/Roadmap/completed/DG-518-read-models-db-suite/item.md).

**Shipped:** The read-models restore subtest sizes its transaction-id bump from the fresh server, so the suite passes alone and in a whole DB run.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- Not recorded.

### DG-519 — Migration 108 fails on a legacy title over the index row limit

Completed 2026-12-02. Roadmap item: [DG-519](/Roadmap/completed/DG-519-migration-108-fails-on/item.md).

**Shipped:** Migration 108 installs on a database holding a live document title past the btree index row limit: both folder title indexes key on lower(left(title, 512)) COLLATE public.atlas_title, the read services' keyset uses the same expression, and add-only migration 125 rebuilds the indexes on a database that ran 108's first text (landed as 446f765f; supervisor gate green on the merged tree, 476 unit files plus dev-managed 46/46; DB suites managed-folder-title-order 4/4 and managed-better-auth 22/22; walk step referencePickerWalk green).

**Planned vs delivered:** 108's text was changed after it landed, so the migrator accepts exactly one superseded checksum (SUPERSEDED_CHECKSUMS: version 108, its file name, its first sha); safe because no release carried the first text.; Also fixed: a title page position counted UTF-16 units and now counts code points, as PostgreSQL's left() does.; No entry in src/settings/release-notes.ts: a hand-added core draft breaks the pack release-entry tests; the release wording is in this item's log for /release.

**Known gaps:** A folder holding a legacy title over 512 characters (the API schema's maxLength) or 2048 bytes (projections title-bytes) still answers unavailable; tracked as a follow-up item.

**Where the code lives:**

- `server/managed/migrations/`
- `server/managed/repositories/read-models.mjs`
- `scripts/migrate-managed.mjs`

### DG-521 — Prune stored request answers and guard the mailer and sign-in engine addresses

Completed 2026-12-02. Roadmap item: [DG-521](/Roadmap/completed/DG-521-prune-stored-request-answers/item.md).

**Shipped:** Landed as 2bcc4461 (supervisor landing gate on 798d02be green except one write-gate inventory test, fixed in 2bcc4461: managed-revocation-window 29/29). Stored request answers (idempotency_results) are deleted after a 7-day replay window (docs/managed-repeated-requests.md) by the daily job request-answers in bounded batches (1000 a batch, 100 a run) through prune_idempotency_results, the only delete path (migration 126; a trigger refuses deleting a younger answer for every role; DB suite managed-mcp-request-keys). The running mailer connects only to the address the guard checked (managed-mail-address-guard), and OIDC single sign-on discovery, token, keys and user info go through the same guard, pinned to the checked address, with rebinding and redirects refused (managed-sso-network, walk step ssoSignInWalk). Threat-model rows for stored answers and connection probes cite these tests.

**Planned vs delivered:** Milestone 2: no jobs database role exists (the daily jobs run as atlas_runtime), so the delete runs through a SECURITY DEFINER function owned by the migrator that the runtime may only execute; the runtime holds no DELETE on idempotency_results (supervisor approval 2026-12-02).; Milestone 5: @better-auth/sso takes no fetch option, so the guard wraps globalThis.fetch once, idempotently, and routes requests through guardedFetch only inside an AsyncLocalStorage scope limited to the engine's sign-in/sso and /sso/* paths; outside the scope (Google sign-in included) the call passes through unchanged. guardedFetch moved to server/managed/guarded-fetch.mjs (setup-probes re-exports it). Option A of three, supervisor decision 2026-12-02.

**Known gaps:** Known gap: when the guard refuses the single sign-on user-info request, the engine answers 500 with an empty body instead of the error redirect the other refusals give, because the plugin rethrows a user-info failure (the same answer as any user-info network failure before this item). No session or user is created. No fix in DG-521 (supervisor, 2026-12-02).

**Where the code lives:**

- `server/managed/request-answer-prune.mjs`
- `server/managed/migrations/126-request-answer-pruning.sql`
- `server/managed/sso-network.mjs`
- `server/managed/guarded-fetch.mjs`
- `server/managed/mail-smtp.mjs`
- `server/managed/identity-port/better-auth.mjs`

### DG-522 — Edition compose rollout hardening: a rollout lock, a candidate check without a loopback port, and the edition's own version

Completed 2026-12-02. Roadmap item: [DG-522](/Roadmap/completed/DG-522-edition-compose-rollout-hardening/item.md).

**Shipped:** The edition compose rollout takes a lock (a second rollout exits 1 naming the running one, a stale lock is refused with its removal line, every ending releases it), checks the candidate from inside its own container with no host port, and GET /api/version names the edition's id and version (managed API contract 1.62.0); landed as 46bf5b71, landing gate green on the stack (supervisor), touched tests 401 pass, revert proof 14 fail.

**Planned vs delivered:** A stale lock is refused with its rm -r line rather than taken over automatically, so two rollouts cannot both claim it; deploy.sh does not require the edition in the version answer, so a builder older than this release still rolls out; the app (not the candidate) is still checked through its host port with curl.

**Known gaps:** No rollout ran on a real Docker engine; the candidate check from inside, the lock and the edition answer on a real engine are a DG-456 step (from DG-522).

**Where the code lives:**

- `edition-template/deploy/compose/`
- `edition-template/Dockerfile`
- `server/managed/config.mjs`
- `server/managed/app.mjs`

### DG-523 — Folders holding a legacy over-long title answer unavailable

Completed 2026-12-02. Roadmap item: [DG-523](/Roadmap/completed/DG-523-folders-holding-a-legacy/item.md).

**Shipped:** A document whose stored title is over 512 characters or 2048 bytes (a legacy title) no longer makes its folder, view or search listing answer unavailable: every read surface (listings, open, search, proposals, publications and library, Trash, Home pins, MCP) shows its first 511 characters and an ellipsis through one helper (server/managed/shown-title.mjs), the stored value untouched. The mutation header's title bound alone is widened to a fixed 64 KiB (HEADER_TITLE_BYTES), so such a document saves, renames and moves to the Trash; a rename echoing the shown form keeps the stored title, any other rename caps at 512, and proposing it is refused (invalid-request) until renamed. Landed as 24874cba; landing gate green on the stack with DB suite managed-legacy-title 1/1; each fix failed its test when reverted alone.

**Planned vs delivered:** The plan covered reads only; the DB test showed the DG-342 mutation header also refused every write to such a document, so the supervisor added W1 (title-only header bound 64 KiB) and P2 (proposals refused until renamed, no new error code or schema change). W2 and P1 were rejected.

**Known gaps:** Four gaps moved to DG-525: a specific refusal sentence for a refused proposal (contract change); folder publication holding a legacy title (migration 037 CHECK); the used-in listing never lists a source over 512 characters or 2048 bytes; the folder-trash blocker message quotes titles unvalidated and untested.

**Where the code lives:**

- `server/managed/shown-title.mjs`
- `server/managed/projections.mjs`
- `server/managed/repositories/content.mjs`
- `scripts/integration/managed-legacy-title.test.mjs`

### DG-525 — Legacy over-long titles: the four gaps left after DG-523

Completed 2026-12-02. Roadmap item: [DG-525](/Roadmap/completed/DG-525-legacy-over-long-titles/item.md).

**Shipped:** A document with a legacy title (over 512 characters or 2048 bytes) is handled everywhere DG-523 left it: a proposal is refused with rule title-too-long (400 invalid-request; browser rename message, MCP rename hint naming diagram_rename); a folder publication leaves it out with blocker title-too-long naming it (shown shortened) and publishes the rest; Used in lists it shortened, ordered by lower(left(title,512)), id; Home counts it; a folder Trash refusal quotes it shortened. No write stores a shortened title. API contract 1.66.0, MCP contract 4.32.0. Landed as 9b725ef1; gate green 1150 s; DB legacy-title, folder-publications, used-in, home-published, review-publication, folder-title-order, store and mcp-documents green; fail-without-fix proofs red then green for each fix.

**Planned vs delivered:** Milestone 2 took the blocker branch (owner decision 2026-12-02: no write persists a shortened title), and the blocker also fires when only the Public copy's title is legacy, since an update proposal carries the copy's title; the browser names both. Used in needed no index, so the reserved migration 129 was released unused.

**Known gaps:** A folder publication's title-too-long branch for a part pulled in by reference, and for a legacy title on the Public copy only, has no DB test (reviewer finding, 2026-12-02).; Four other proposal inserts copy a title into proposal display metadata (publish-along twin, updated-along, publishHeadIn, project stage); a legacy title there still answers a generic invalid request with no rule.; The browser rename message and the blocker text were not checked in a browser walk (it needs a legacy title in the database); they are proven by unit tests only.; A Used in position token issued before this change may land one row off when a listed title is over 512 characters (supervisor decision: no compatibility code).

**Where the code lives:**

- `server/managed/`
- `src/managed/`

### DG-528 — Try Atlas on Docker Desktop from published images

Completed 2026-12-03. Roadmap item: [DG-528](/Roadmap/completed/DG-528-try-atlas-on-docker-desktop/item.md).

**Shipped:** Each release publishes atlas-local (single-person Atlas, automatic sign-in as Local owner; name and picture set in Settings) beside the four images, and one Compose file (deploy/docker-desktop/compose.yaml) runs it on Docker Desktop from published images alone; the README carries a paste-ready prompt. Shipped in 933054dd4, 0cd225740, 1143c45e0, 5df86c9c0; full proof green on 5df86c9c0 (gate --full, 1278 s); 0.1.0-rc.2 published for linux/amd64 and linux/arm64 with digests in .local/releases/0.1.0-rc.2; README steps run end to end on 2026-12-03 from the registry images (arm64 in Chrome: auto sign-in, name and picture changed and kept after reload; amd64 under emulation: health, version and signed-in home answer).

**Planned vs delivered:** Owner decision 2026-12-03: below 1.0.0 a release given --staging-registry builds and pushes both platforms, so 0.1.0-rc.2 is amd64 and arm64 (rc.1 was arm64 only).; The release builder joins the host network only for a staging registry on this machine; on Docker Desktop the host network timed out the render image's browser download (fix 5df86c9c0, with a fail-without-fix test).

**Known gaps:** Backups, restore and upgrade checks are not offered in the Docker Desktop stack; they answer 503.; Making the atlas-local package public, pushing main so the README's Compose link resolves, and a clean-machine run by another person moved to DG-456.

**Where the code lives:**

- `infra/local/`
- `deploy/docker-desktop/`
- `scripts/release/`

### DG-547 — Theme package: one version for a theme and its templates

Completed 2026-12-17. Roadmap item: [DG-547](/Roadmap/completed/DG-547-theme-package/item.md).

**Shipped:** A theme and its story designs and document designs are one package: one version, one draft, one proposal, one impact report, one approval, in the browser and over MCP; content follows or pins the package version (2e3336cd57, schema 138, API 1.82.0, MCP 4.58.0)

**Planned vs delivered:** Designs of a package keep their own version numbers, which the server raises at submit; a person sets only the package's number; A theme major reaches content only through a package major, and then every design in the package

**Known gaps:** After a server start, Design shows no packages until an administrator first reads Public; a tenant with more than 10,000 stories or documents gets no packages from the migration and resolves as before; Releasing a package without a limit is DG-573; the empty and copy starts are DG-548

**Where the code lives:**

- `server/managed/package-plan.mjs`
- `server/managed/design-resolution.mjs`
- `server/managed/migrations/138-design-packages.sql`

### DG-548 — Start a design empty or as a copy of the published one

Completed 2026-12-17. Roadmap item: [DG-548](/Roadmap/completed/DG-548-design-start-empty-or-copy/item.md).

**Shipped:** A theme, story design, document design or theme package starts empty, as the next version of a published one, or as a separate copy under a new name that leaves the original as it is, in the browser and over MCP; a new package is approved with all its designs at once (API 1.83.0, MCP 4.62.0, no migration)

**Planned vs delivered:** The MCP arguments mirror the API (newStoryDesign, newPackage, asNew) instead of the planned start and as arguments; An empty story design carries the neutral starter's own fonts and colours, because slides are drawn from the story design alone

**Known gaps:** A theme's colours and fonts do not reach the slides of the story designs that name it; a follow-up item is to be created; A design draft that names a theme which is itself a draft is drawn with the base theme, and an approver does not see the contents of a new design before approval, until DG-552; Adding a further new design to an open package draft has no screen or tool yet; it is part of DG-551

**Where the code lives:**

- `server/managed/design-start.mjs`
- `server/managed/package-plan.mjs`
- `src/design/new-design-dialog.tsx`
- `src/design/new-story-design-dialog.tsx`

### DG-549 — Fonts as files in the theme

Completed 2026-12-18. Roadmap item: [DG-549](/Roadmap/completed/DG-549-theme-fonts/item.md).

**Shipped:** A theme carries its own font files (WOFF2, TrueType, OpenType, stored once per organization by hash, with an optional source and licence for information); stories, document pages, print, the server story PDF and the offline published viewer draw with them through a private face name, the application keeps its own fonts, a missing or damaged file falls back to the base font with a font-unknown or font-broken save warning, design bundles and backups carry the files, and MCP's design tool lists, adds and retires typefaces. Evidence: cd86d30b6 (parts 1 and 2), 6fb36cc49 (part 3, walk themedDiagramWalk 55 of 55 with fail-without-fix), image proof build:managed, image:managed and smoke:managed green at cd86d30b6.

**Planned vs delivered:** F3 (licence record) became a deviation by owner decision 2026-12-18: no licence rule, policy N6 unchanged, a font without a licence is neither refused nor flagged.; F4's diagnostic is the save answer's font-unknown and font-broken warnings (also over MCP); the walk reads it from the save answer, not from the Design area's screen.; Part 3's walk found and fixed a real miss: the server story PDF drew no theme font because the print sheet's slide never received its scene's content theme.

**Known gaps:** The design impact sample pictures still draw the base font.; The presenter's slide is not walked.; Documents and standalone diagrams in the browser rely on the typeface property's fallback for a missing file, not the server's stored-file filter.; A story design that names its own font family (every starter names Inter) wins over its theme's typeface; follow-up DG-600.; Seen, not investigated: in a document's print the lead paragraph of a dark band draws the application's sans font while the body draws the theme face.

**Where the code lives:**

- `server/managed/theme-font-services.mjs`
- `src/spec/theme-typefaces.mjs`
- `src/spec/theme-resolution.mjs`
- `src/story-player/`
- `src/managed/document-export/`

### DG-550 — The diagram look in the theme

Completed 2026-12-19. Roadmap item: [DG-550](/Roadmap/completed/DG-550-theme-diagram-look/item.md).

**Shipped:** A theme's diagram group holds the technical and visual look (cards, lines, spacing, labels) as overrides of the shipped style profiles, validated with a field path and plain sentence; canvas, story stage, documents, PDF and the published viewer draw it. Under the application's colours a visual diagram draws every non-colour field its theme's look sets (lane radius and accent, title weight and alignment, item icon and bullet, pills, flow width, dash and marker). A hosted diagram naming a theme waits for it (at most 3 s) and never draws the default look first. An edition's own profile values reach every theme as its base package's look. MCP design write takes the group (contract 5.1.0); API contract 1.100.0. Evidence: b566edb17, 36e751651, 352a91672; walk visualRoundTripWalk (D1) and themedDiagramWalk (D2) green; DB suite managed-mcp-design-area 18/18 (D4); unit theme-diagram-look 11/11 (D1, D3, D5) and standalone-diagram-theme 6/6, 17/17 on main after landing.

**Planned vs delivered:** The pack's profile files stay for fields a look cannot hold (title, owners, vocabulary, typography family); removing them needs the partner pack changed outside this repository. Look fields reach drawing through the base theme as M2 asks.; No MCP schema read gained a field: MCP has no theme-schema read, so the design write description and its diagnostics tell a client the fields.; publishedStyle.resolved in the published file is still checked against the shipped profiles; the viewer draws under the snapshot's content theme, which carries the look (lead checked 2026-12-19).; Lead decision 2026-12-19, in-item: under followTheme colours keep following the application while non-colour fields draw from the theme's look; only fields the theme writes draw, so the base theme stays pixel-identical (D1). D2 extended with lane radius and flow width checks and a first-draw check, each failing without its fix.

**Known gaps:** The technical lens draws no non-colour look field under the application's theme: its zone radius carries the zone kind and its dash the flow style, so one look value would erase that meaning (lead accepted 2026-12-19).

**Where the code lives:**

- `src/spec/`
- `src/style/`
- `src/visual/`
- `src/managed/`
- `server/managed/`

### DG-551 — Theme image library, bulk upload and bundle import and export

Completed 2026-12-17. Roadmap item: [DG-551](/Roadmap/completed/DG-551-design-bulk-upload-bundle/item.md).

**Shipped:** A theme holds up to 400 pictures of its own in SVG, PNG, JPEG or WebP, each with a kind and backgrounds up to 8 MB, named alike by story and document designs; a whole theme package, its designs and its pictures, is imported and exported as one bundle over short-lived links, in one transaction and without a picture passing through the model; an open package draft takes a further new design in the browser and over MCP (API 1.85.0, MCP 4.65.0, migrations 140 and 141)

**Planned vs delivered:** One link takes a whole upload pass instead of one link per file, and lasts one to five minutes; what was sent stays available to the same key for 15 minutes; The bundle's description is itself a file sent over the link, so the model writes no design text again; Adding a further new design to an open package draft was not planned and came in here; a restore takes the new formats and sizes back, joined with DG-572

**Known gaps:** Font files in a bundle follow with DG-549, which holds the font half of check B1 as its own check F6; Pictures of a story design that live outside its theme are listed in the export as not carried; The new first sentence of a refused export has no test of its own

**Where the code lives:**

- `server/managed/design-bundle-services.mjs`
- `server/managed/design-transfer-services.mjs`
- `server/managed/theme-artwork-services.mjs`
- `src/design/artwork-editor.tsx`

### DG-552 — Preview real content against a draft design

Completed 2026-12-18. Roadmap item: [DG-552](/Roadmap/completed/DG-552-design-draft-preview/item.md).

**Shipped:** Before a design is published, its author and a design owner try a draft on real stories, documents, diagrams and illustrations, light and dark, as page pictures and PDF, from a sample set the section keeps; approvers of a proposal see the same before deciding; the dry run names the version the change needs; over MCP the design tool's preview verb gives the same, and a personal API key opens the pictures (API contract 1.90.0, MCP contract 4.69.0; commits a2c7a9468, 179be04cc and the V4 commit on ecafd4e6c).

**Planned vs delivered:** V2: the 2027 update's 422 render-failed was not reproduced as such; documents had no server PDF at all, so part 2 added one for drafts (getDesignDraftPdf), proven by unit tests with a stand-in render service; no database suite draws a real PDF.; V4 was the owner's call: answered yes on 2026-12-18 (rights checked on every request, nothing kept past the five-minute picture cache); the switch is on.; The backup leaves the sample set out; after a restore a design owner chooses the samples again.

**Known gaps:** The design area's own browser test (scripts/tests/design-area-browser.mjs) has 25 failing checks of 78, older than this item; a follow-up item, opened by the lead, fixes them.

**Where the code lives:**

- `server/managed/design-preview.mjs`
- `server/managed/design-samples.mjs`
- `server/managed/story-exports.mjs`
- `server/managed/routes/story-exports.mjs`
- `server/managed/design-picture-keys.mjs`
- `server/managed/mcp/design-area-tools.mjs`
- `src/reviews/`
- `src/managed/profile/design-draft-page.tsx`

### DG-553 — A release publishes images only; the deploy kit is a labelled reference

Completed 2026-12-05. Roadmap item: [DG-553](/Roadmap/completed/DG-553-a-release-publishes-images/item.md).

**Shipped:** A release publishes images only (65718bb02): /release and pnpm release build, check and publish images with a manifest and release notes and read or change no cloud resource; the GitHub deploy workflow, the build-and-deploy registry task and the release's Azure steps are deleted; the deploy-from-published-images template and Azure setup files stay as a labelled operator reference; docs, README, product policy and instructions describe deployment as the operator's separate act, and tests pin the publish-only wording.

**Planned vs delivered:** Milestone 2 reworded at delivery: the root deploy settings file stays without its task context, because the Azure setup guide and the local operations service still read it.

**Known gaps:** None.

**Where the code lives:**

- Not recorded.

### DG-56 — Folder access and ownership management UI

Completed 2026-10-26. Roadmap item: [DG-56](/Roadmap/completed/DG-56-sharing-permissions-ui/item.md).

**Shipped:** The Access dialog names a diagram's owner to everyone who can open it ("This diagram's owner is Dana Reviewer."), from the owner field every read carries since DG-153; it falls back to "owned by someone else" only when the read has no name for the current owner. Unit test fails without the fix; pnpm gate green; walk step ownerTransferWalk green (named owner before and after the transfer, dark phone width, keyboard).

**Planned vs delivered:** Owner names come from the owner field on the ordinary document read (DG-153), not from the planned getDocumentAccess/getFolderAccess routes; those contract operations stay target-only and are not needed for names.; Theme, width and keyboard proof for the access screens comes from the walk's existing dark phone-width and keyboard checks (DG-134, ownerTransferWalk), not from a separate step.

**Known gaps:** Granting a real organization Entra company group and seeing it enforced live stays with DG-123 milestone 3 (G-IDENTITY).; The folderAccess read service still has no route; it is kept because the database integration tests exercise policy through it.

**Where the code lives:**

- `src/managed/access-dialog.tsx`
- `server/managed/`

### DG-57 — Production server and shared service boundaries

Completed 2026-10-10. Roadmap item: [DG-57](/Roadmap/completed/DG-57-atlas-server/item.md).

**Shipped:** Atlas now has its own production server: it serves the app and API from one address without Vite, refuses protected operations until sign-in is configured, and reports liveness, readiness and release information. The container image is built from an explicit allowlist and rebuilds identically. A save is only reported saved after it commits; shutdown, hard kill, dropped database connection and lock timeout are tested against real PostgreSQL.

**Planned vs delivered:** Local-mode acceptance no longer applies: file-based local mode was retired by owner decision on 2026-10-10 (DG-113).

**Known gaps:** A write stalled past the 10-second shutdown grace is not tested on its own (the server closes connections, which the hard-kill test covers).; No two-machine rebuild or registry digest comparison; image reproducibility was checked on one machine.

**Where the code lives:**

- `server/managed`

### DG-570 — Approved design drafts leave the Personal list

Completed 2026-12-18. Roadmap item: [DG-570](/Roadmap/completed/DG-570-approved-design-drafts-leave/item.md).

**Shipped:** An approved design draft leaves its author's Personal tree, document list, search and MCP find and folder listing; its proposal and history still open it by id, and editing it again brings it back. A draft whose proposal was rejected, withdrawn or had changes requested, or that was never proposed, goes to the Trash and restores; a draft under a submitted proposal is refused the Trash (409 proposal-open naming the design), alone or in a folder. Contract API 1.93.0 / MCP 4.72.0 (landed cb0f9ecaf). Proof: hosted-design-review DB suite (fail-without-fix on the new list test, 22/23 without the fix), unit fail-without-fix 5/7 to 7/7, walk check in designReviewWalk.

**Planned vs delivered:** Archived is derived from the approved proposal, not stored: no migration, and drafts already piled up clear at once.; Only a submitted proposal holds its draft out of the Trash; changes requested lets it go, because such a proposal can no longer be withdrawn or decided (plan said submitted or changes-requested).; The walk check extends designReviewWalk instead of adding a step.; Fixed a pre-existing bug the walk found (cause in DG-326): after a design went to the Trash, every list of a person holding a published draft of it answered 404. The document scans now skip a candidate whose facts load finds a record gone, the DG-281 rule of the proposals scan.

**Known gaps:** No index on proposals.submitted_document_id for the archived-draft check; folder item counts may still count archived drafts.

**Where the code lives:**

- `server/managed/archived-drafts.mjs`
- `server/managed/read-services.mjs`
- `server/managed/read-models.mjs`

### DG-572 — Backup restore covers every content kind

Completed 2026-12-19. Roadmap item: [DG-572](/Roadmap/completed/DG-572-backup-restore-covers-every/item.md).

**Shipped:** The nightly backup carries the full review history and the operator restore tool brings back every content kind a person saved: the texts of all 13 kinds, pictures, blocks, tags, comments, theme artwork, publications, proposals, folder requests, proposal comment threads, design defaults, chart conversion records, catalog icons and catalog history; the import command takes charts, stories and whiteboards; the manifest tells a missing part from an empty one; a missed or failed restore test fires the restore-test alert (C6a 5614b1542, C6b bab4323fe, C6c 777ad3cca, C7a 1d9529000, C7b 77b5f6fcf; DB suite managed-restore-details 5/5 on 77b5f6fcf)

**Planned vs delivered:** Scope widened on 2026-12-19 (repo lead, under the owner's delegation) to a fifth milestone: design defaults, chart conversion links, the manifest's part list, catalog icons and catalog history (C6a-C7b); the restore and import of charts, stories and whiteboards came over from DG-574; Two privacy faults in the restore shipped by DG-80 were found and fixed first (a private draft named the operator as author; Personal-area content could land in a team folder), and three more during the work (C3b, C5)

**Known gaps:** hosted_catalog_sources are not restored: an administrator puts the source files back; Shared with me arrangements (shared_arrangement_folders, shared_placements) are not restored, by decision: sharing is not restored; table rows are owned by DG-594; Live restore drills, the alert on Azure and its email delivery, and the restore-test cadence (90 days is a placeholder) are in DG-456

**Where the code lives:**

- `server/managed/`
- `scripts/restore-managed.mjs`
- `scripts/backup-managed.mjs`

### DG-573 — A design can be released any number of times

Completed 2026-12-17. Roadmap item: [DG-573](/Roadmap/completed/DG-573-design-releases-without-limit/item.md).

**Shipped:** A theme, story design, document design or theme package can be changed, proposed and approved any number of times: a copy of a release is decided at the design's first release, and the releases in between are passed over only when a check in every load proves that they need nothing but the design itself. Landed on wp/packages-2026-12 as 9d67cc7a1f.

**Planned vs delivered:** No stored list of ancestors and no backfill, as the plan expected: the proof is computed in each load. No clearer refusal at the limit, because a design's releases no longer reach it.; The case of another document at the start of the chain cannot exist in storage, so the security test withdraws access to the design and forces a deletion in the chain instead.

**Known gaps:** A chart that belongs to a document or story, and a release whose approval published another revision than the proposed one, keep the 32 levels; a design with more than 10,000 releases is read release by release; search leaves out a design whose newest release number is above the node limit of one read (1,000 by default).; Not run when the item was retired: a browser walk and the full proof of the combined branch.

**Where the code lives:**

- `server/managed/facts.mjs`
- `server/managed/policy.mjs`
- `server/managed/migrations/139-design-releases.sql`

### DG-58 — Authenticated published diagrams and ungoverned downloads

Completed 2026-10-27. Roadmap item: [DG-58](/Roadmap/completed/DG-58-hosted-publishing/item.md).

**Shipped:** A publication has a stable signed-in link (#m/pub/<id>) that opens the pinned published version read-only with Copy link, with the same not-found screen for no access and a missing publication and its own expired and unsupported screens; every hosted diagram download (PNG, PNG sheets, SVG, the interactive page, Copy as PNG) carries its source link, revision, version, export time and the uncontrolled-copy words in its file metadata and is recorded on the server as an internal export record (migration 054, schema 54) without the body; commit 19bb1192, gate --full green (stamp 7097439e), managed-document-exports 16/16 with fail-without-fix, walk publicationLinkWalk and diagramDownloadWalk 21/21.

**Planned vs delivered:** Owner decision 2026-10-27: no on-screen notice for diagrams or documents; the unmanaged-copy words live only in the file metadata, and the picture is unchanged.; A download is recorded after the file is saved and a failed record never blocks it (owner decision 2026-10-27); Markdown documents keep their record-before-hand-over rule.; There is no export job: the browser renders the file and the server checks access per call when it records the download, so the delayed-revocation case is the record route's own policy check (404 for a reader without access).

**Known gaps:** A hosted diagram has no YAML download, so nothing is stamped there.

**Where the code lives:**

- `src/managed/publication-view.tsx`
- `src/managed/diagram-download.ts`
- `src/io/download-stamp.ts`
- `server/managed/export-records.mjs`
- `server/managed/migrations/054-diagram-download-records.sql`

### DG-582 — Sharing changes get their turn under load

Completed 2026-12-18. Roadmap item: [DG-582](/Roadmap/completed/DG-582-sharing-changes-turn-under-load/item.md).

**Shipped:** A sharing change succeeds within two seconds while others keep saving: a fair queue (transaction advisory lock atlas.policy-queue in the policy-lock statement, shared for ordinary transactions, alone for changes), a policy pool of 2 connections with 500 ms per attempt and 10 attempts, the DB suite managed-sharing-under-load with its harness and measuring CLI, and the removed-right and revoked-session guards under load

**Planned vs delivered:** Owner decision 2026-12-18: the 60 saves a second target counts with two server processes; one process is held to 40 a second, the most its save pool sustains

**Known gaps:** More than two concurrent policy changes in one process queue for the policy pool's two connections and are not retried after the 3 s connection wait; untested; A rolling deploy with processes of an earlier release starves changes as before until every process runs this release; not tested with mixed processes; The load tool's rare sign-in refusal (1 in 780 saves) is unexplained

**Where the code lives:**

- `server/managed/postgres.mjs`
- `scripts/integration/managed-sharing-under-load.test.mjs`
- `scripts/integration/helpers/sharing-load.mjs`

### DG-583 — Formula columns in tables

Completed 2026-12-20. Roadmap item: [DG-583](/Roadmap/completed/DG-583-table-formula-module/item.md).

**Shipped:** A table column can be a formula in the Atlas formula language, written with column labels and stored with keys; its result kind is derived by the checker. Rows pages, the opened row and queries work formula columns out when read, and a formula reading a column the reader may not open answers hidden-source. Formulas whose functions have a PostgreSQL form sort, filter, group and add up in the database (to-sql translation, JavaScript-equals-SQL conformance proof); the others do so up to 100,000 rows and are refused beyond with too-large-to-sort. Circles are refused at save, RUNNING, PREVIOUS and FIRSTVALUE are order-function, ALLROWS is worked out once per read. Over MCP the table tool's define adds and changes formula columns with a dry-run sample, describe answers formulas with labels and hidden sources, query and read sort and filter by formula columns (tool contract 5.35.0, API contract 1.129.0). At 1,000,000 rows the filter target answers in 433 ms and the sorted first page in 1421 ms.

**Planned vs delivered:** Milestone 3 (lists): list-kind results and list functions over ALLROWS shipped; lists from several links in a cell and from lookups, with the acceptance rows that need them, come with the link columns of DG-586, which also holds sorting and grouping by a list-kind formula. Milestone 5: the server answers the too-large words; the column menu that shows them in the browser is the table editor's, DG-585. Milestone 9: the fresh assistant session over MCP moved to DG-456.

**Known gaps:** The fresh assistant session test over MCP (DG-456); the 1,000,000-row count re-measure on a quiet machine (supervisor's night run); TODAY() is the server's date until an organization time zone exists; the 55 s slow-answer hold assumes the 5 s statement timeout; ROUND beyond 300 digits differs between database and JavaScript (documented).

**Where the code lives:**

- `src/spec/formula/to-sql.mjs`
- `src/spec/table-formula.mjs`
- `server/managed/table-define.mjs`

### DG-584 — Table row store and table kind

Completed 2026-12-19. Roadmap item: [DG-584](/Roadmap/completed/DG-584-table-row-store/item.md).

**Shipped:** Tables keep their rows in a row store beside a YAML definition (migrations 149 to 152): a new asset kind with create, rename, move, Trash, restore, access, tags, copy with or without rows, comments on a row and found rows; the rows API with every rights rule proven against the raw server answer and the session checked inside the write transaction; prepared statements and a cached folder tree in write transactions; a nightly row dump outside git with runbook 8c; the MCP table tool (describe, read, write) in its own opt-in tool group, MCP contract 5.5.0, API contract 1.103.0.

**Planned vs delivered:** Edit rate: about 503 single-cell edits a second on the reference machine instead of 1,000; accepted by the owner 2026-12-19, the 1,000 goal moved to DG-602 (docs/findings/2026-12-19-table-api-edit-rate.md).; MCP: find returns found rows as a top-level rows list linking the table until DG-585 addresses a row; comment_create names a row as anchor {kind: row, rowId}, not as a part.; The table tool sits in an opt-in tool group of its own, tables (migration 152), like whiteboards and charts.

**Known gaps:** Moved to pilot acceptance, DG-456: the nightly row dump as a scheduled Azure job with one restore drill, the table targets on production-sized hardware, and a fresh assistant session over the hosted MCP.; Pruning the change log after 90 days, erasure and restoring a table's definition with its rows belong to DG-594.

**Where the code lives:**

- Not recorded.

### DG-585 — Table editor

Completed 2026-12-22. Roadmap item: [DG-585](/Roadmap/completed/DG-585-table-editor/item.md).

**Shipped:** The table page as a sheet at /tables/{id}: edit in place, paste, fill down by keyboard, tick rows, views (grid and board), filter, sort and group kept per person until saved for everyone, the opened row with history and restore, column and formula cards, 'Only for us' columns, undo of one's own changes and undelete with the same row ids, and a phone list; one bar, 28 px rows with 13 px words (Short 24, Tall 44). MCP table define adds, changes and removes columns and views. Evidence: commits 5f80501df and 7d1cfe283; the table editor walk passes 475 of 475 checks; database suites managed-table, managed-table-rows-api, managed-table-history and managed-mcp-table-history pass; the released page scrolls 100,000 rows at a median of 59.9 frames a second (p95 18.5 ms, 3.5 % long frames).

**Planned vs delivered:** Two earlier decisions were replaced on 2026-12-22 to match the prototype: dates read '14 Jan' in the grid and the totals sit in the footer.; Row heights are 24, 28 and 44 px instead of 30, 36 and 52 (owner decision 2026-12-22).; The scroll reading was taken by day on the quiet development machine, not in a night run.

**Known gaps:** The mouse fill handle waits for the grid library; fill down by keyboard and paste stand in.; The development page (pnpm dev) scrolls 100,000 rows at about 30 frames a second and misses the limit; the released page meets it.; The scroll reading on the owner's reference machine and the fresh assistant session over the hosted MCP are in DG-456; no database suite calls define over MCP.

**Where the code lives:**

- `src/managed/tables/`
- `server/managed/table-define.mjs`
- `server/managed/mcp/table-tools.mjs`

### DG-586 — Links, lookups, rollups and colour rules

Completed 2026-12-22. Roadmap item: [DG-586](/Roadmap/completed/DG-586-table-links-and-colour/item.md).

**Shipped:** Tables connect. Atlas offers once to connect a text column whose names are in another table; a connected column can show more from there, the other table can add up in return, one cell can hold several links, and up to five colour rules mark rows or cells. Values are worked out when read, in the database, and a value from a table the reader cannot open is absent from the answer. Over MCP: the offers, all of the column and colour operations, and table query across tables.

**Planned vs delivered:** Offers need at least five different names, 80 % found once and 98 % unique in the other table, so tiny tables are not offered. A sort by a value two links away is refused; one link away works at 1,000,000 rows (1,079 ms on an Apple M4 Max, not the owner's reference machine).

**Known gaps:** The fresh assistant session with only MCP and the served skill moved to DG-456. Not proven by a test of their own: restoring a linked table from Trash, undoing a cell whose earlier value linked to a deleted row, typing several names into one cell over MCP, and an MCP define against a real database. The images were not built or smoke tested.

**Where the code lives:**

- `server/managed/table-offers.mjs`
- `server/managed/table-linked-from.mjs`
- `src/spec/table-define.mjs`
- `src/managed/tables/table-column-define.ts`

### DG-587 — Workbooks, templates and the Create window

Completed 2026-12-22. Roadmap item: [DG-587](/Roadmap/completed/DG-587-table-workbooks-and-create/item.md).

**Shipped:** Fixed on the way: a table edit still being saved is no longer replaced on screen by an older re-read.

**Planned vs delivered:** The fresh assistant session moved to DG-456; the publish steps of the prototype check books.mjs and the rights of Save as a template moved to DG-588.

**Known gaps:** Until DG-588, a workbook created in Public or approved from a proposal publishes only its own text, not its tables' rows. A choice renamed in a standalone table does not reach other tables' filters. Undo across tables is lost on reload. Shared choices were not checked at phone width or read-only. The images and their smoke tests were not run.

**Where the code lives:**

- `server/managed/workbook-services.mjs`
- `src/managed/tables/table-read-guard.ts`

### DG-588 — Publishing tables and workbooks

Completed 2026-12-23. Roadmap item: [DG-588](/Roadmap/completed/DG-588-table-publishing/item.md).

**Shipped:** A table or a workbook goes to Public with its rows: a personal one moves, one from a Shared folder goes as a fixed copy; values from a table the readers may not open are asked about once per source with nothing preselected; a workbook goes and comes back as one; after publishing, whatever would show more is asked once; the same over MCP.

**Planned vs delivered:** Fixed copies are table stores of their own kinds, not entries in table_shown_states. The publish window keeps its two steps. Documents, stories and whiteboards that hold tables, charts as of a date, copying a workbook, and folder publications that take tables moved to DG-593.

**Known gaps:** The production image was not built or smoke-tested. No test of its own: a change by another person carried into Public, the As-of date, connections through two tables, connections to a table taken back, and a document sent with its tables. The run by a fresh assistant session is in DG-456.

**Where the code lives:**

- `server/managed/table-publishing.mjs`
- `src/managed/tables/publish-table.tsx`

### DG-589 — Live changes and presence in tables

Completed 2026-12-22. Roadmap item: [DG-589](/Roadmap/completed/DG-589-table-live-changes/item.md).

**Shipped:** People who have one table open see each other's changes and who is here: a stream per open table on the browser connection carries row ids, changed columns, author and the values the reader may see, decided again at every delivery; the grid tints a cell another person changed, keeps rows in place in a sorted or filtered view and says how many others changed, and a clash on one cell asks before it overwrites, in the grid and in the opened row. Over MCP: table changes, and who is here and the caller's row right in describe.

**Planned vs delivered:** The stream is off unless the operator sets ATLAS_TABLE_LIVE=on; switching it on belongs to pilot acceptance (DG-456).

**Known gaps:** Not measured: 500 real open streams, and a live grid at 100,000 rows. A browser that loses its network without closing the connection may stay shown for more than 30 s. The fresh assistant session with only MCP and the served skill moved to DG-456. A change to a row of another table does not notify an open table that shows or adds up its values.

**Where the code lives:**

- `server/managed/table-live.mjs`
- `src/managed/tables/table-live-rows.ts`

### DG-594 — Table history, restore and erasure

Completed 2026-12-19. Roadmap item: [DG-594](/Roadmap/completed/DG-594-table-history-and-erasure/item.md).

**Shipped:** Table history and restore: a row's changes for 90 days, restore of a cell, a row or the table at a moment as one new change with a dryRun list of what changes, Trash restore with links (names as text when the other table is gone), the daily prune of changes older than 90 days with the limit as an operator setting, and the operator restore of a table with its rows (--table-rows); MCP table history and restore with dryRun (API contract 1.118.0, MCP 5.21.0, migration 160)

**Planned vs delivered:** Erasure moved to DG-615: the retention decision (G-RETENTION) is not made

**Known gaps:** The screens (the opened row's changes, restore with the list of what changes) are DG-585's; the fresh assistant session over the hosted MCP is in DG-456; no browser walk, the item changed no screen

**Where the code lives:**

- `server/managed/table-history.mjs`
- `server/managed/table-changes-prune.mjs`
- `scripts/restore-managed.mjs`

### DG-60 — YAML and API compatibility, migrations, and frozen corpus

Completed 2026-10-10. Roadmap item: [DG-60](/Roadmap/completed/DG-60-dialect-compatibility/item.md).

**Shipped:** Saved YAML is kept byte for byte and every dialect version Atlas reads is covered by a frozen compatibility corpus that runs in its own CI job. The hosted upgrade preview reports exactly what an editor save would change, and content written in a newer dialect than the server reads is refused plainly (422) with nothing stored.

**Planned vs delivered:** The previous-release replay (rollback check) moved to the release-checks item DG-61 by owner decision on 2026-10-10.

**Known gaps:** Saving newer-format content into an existing document was not exercised; that state can only arise after an application rollback, which DG-61's replay covers.

**Where the code lives:**

- `server/managed/content-compatibility.mjs`
- `scripts/compat-corpus.mjs`

### DG-601 — Search: a one-word search in one transaction at 20 ms

Completed 2026-12-20. Roadmap item: [DG-601](/Roadmap/completed/DG-601-search-one-word-20ms/item.md).

**Shipped:** A search's permission, folder and listing reads reuse their plans: they are sent as DG-584's named prepared statements (prepared in server/managed/statement-names.mjs, plan_cache_mode left at auto) and list their columns, while the statements that match the words stay unnamed and are planned for their words each time; on 0A000 the store logs store-plan-stale and retries a read once on a fresh connection. A one-word search fell from about 41 to 37 ms median under load 8 to 13, the permission step from about 20 to 15.3 ms, with every timing digest unchanged. scripts/search-timing.mjs times a whole search as one service transaction with the ladder counted once, prints a digest per case, records the load over the timed cases (scripts/load-watch.mjs) and exits 4 without judging a target when the peak load is over ATLAS_TIMING_LOAD_LIMIT (default 3). The policy and search unit tests (239 of 239) and 13 DB suites pass unchanged.

**Planned vs delivered:** Milestone 2 (folding the closure walk, publication set and record prefetch into fewer statements) was not pursued: folding saves at most 3 to 5 ms against an 18 ms gap (lead decision 2026-12-19).; Milestone 5 (a one-word search at DG-480's 20 ms p95) is not met. It was closed on the 2026-12-20 night run, which was not quiet (load 3.5 to 3.9, over the limit of 3, which sits at this machine's idle load): p95 38.2 ms, of which the rest of the search alone is 20.0 ms median (lead call 2026-12-20, under the item's own rule).; The item first built its own statement naming (a name option on tx.query with name generations and DEALLOCATE); rebased onto DG-584, it uses DG-584's one mechanism instead (lead request 2026-12-19).; A first build also named the statements that match the words; PostgreSQL then took a generic plan and a word in every document went to 282.7 ms median, so they stay unnamed.

**Known gaps:** A one-word search's p95 is 38.2 ms against 20 ms, and a word in every document (107.2 against 80), a two-letter prefix (113.5 against 80) and a question (127.7 against 120) also miss their p95 targets on the night run: moved to DG-624 (search: the rest of a search under 20 ms, or a target that fits it).; Every timing here ran under load (8 to 13 by day, 3.5 to 3.9 at night); no quiet run exists on this machine.

**Where the code lives:**

- `server/managed/postgres.mjs`
- `server/managed/repositories/read-models.mjs`
- `server/managed/repositories/tags.mjs`
- `server/managed/search-query.mjs`
- `scripts/search-timing.mjs`
- `scripts/load-watch.mjs`

### DG-602 — Table edits at 1,000 a second

Completed 2026-12-20. Roadmap item: [DG-602](/Roadmap/completed/DG-602-table-edit-rate-1000/item.md).

**Shipped:** One table keeps about 750 single-cell edits a second on the reference machine (16 browser sessions, database held to 2 CPUs and 4 GB), against about 503 after DG-584: 755 a second on 13ad53c53 at host load about 7, every one of 60,000 edits and 20 sharing changes succeeding (docs/findings/2026-12-20-table-edit-rate-after-dg602.md). Hot edit statements run on cached generic plans: database CPU per edit from 4.05 ms to about 2.0 ms, with every rights check and the version check unchanged. The session recheck parses on databases older than migration 007 (6fde88d74).

**Planned vs delivered:** Edit rate: the target was 1,000 single-cell edits a second with no edit answered 503 at first try; the owner lowered it on 2026-12-20 to about 750 a second on one table (owner decision 2026-12-20, option b). The run that kept 755 a second answered 1,353 of 60,000 edits 503 at first try, all succeeding on retry. Cause: every row write locks the table's one table_stores record and takes its change number from it, so one table's edits run one after another; no group-commit item is opened.

**Known gaps:** The full-size run on main fb501e216 kept 478 edits a second at host load 12 to 17 (a backup process near 96% of a CPU); it is recorded as overload, not as the rate, and no quiet-machine rerun on main was made. Its large-table filter-and-sort read missed its limit (1,500 ms median against 1,000) and needs a quiet-machine run before anyone acts on it.; Production-sized hardware: the table targets measured through the API there stay with DG-456 (from DG-584).

**Where the code lives:**

- `server/managed/postgres.mjs`
- `server/managed/repositories/read-models.mjs`
- `server/managed/table-row-services.mjs`
- `scripts/table-api-bench.mjs`

### DG-61 — Managed contract, corpus, browser, and migration CI gates

Completed 2026-12-01. Roadmap item: [DG-61](/Roadmap/completed/DG-61-product-ci/item.md).

**Shipped:** /release gates the exact origin/main SHA on the operator's machine and passes it to the registry task, whose first step (scripts/deploy/release-commit.sh) refuses any other clone before building; the revision records that SHA as ATLAS_RELEASE_COMMIT instead of acr-run-<id>. Release workflow actions are pinned by commit SHA; pnpm compat:corpus --previous <git ref> replays the corpus against the live commit's engine in /release. Evidence: d0c28209, supervisor fast gate green (179 unit files), deploy-infra and deploy-scripts tests with revert proof.

**Planned vs delivered:** CI stays disabled (owner decision 2026-11-06, billing): the gates run in /release on the operator's machine, not in GitHub Actions or in the registry task (owner decision 2026-12-01; the owner may switch to in-task tests later).; The previous-release replay builds the live commit's engine from git (pnpm compat:corpus --previous <git ref>) instead of keeping an engine bundle as a release artifact.

**Known gaps:** Live proofs moved to pilot acceptance DG-456 (rows 74-76): a failing check seen to stop a live release, a live run recording the real commit (with the registry clone, step-image git and --set questions), and SHA-pinned workflow actions once the owner re-enables GitHub workflows.

**Where the code lives:**

- `scripts/deploy/release-commit.sh`
- `infra/azure/release-task.yaml`
- `.claude/commands/release.md`

### DG-615 — Erasure of table answers and rows

Completed 2026-12-20. Roadmap item: [DG-615](/Roadmap/completed/DG-615-table-erasure/item.md).

**Shipped:** Erasure of table answers and rows, built and switched off behind ATLAS_TABLE_ERASURE: one database function erases rows of one table with their changes, link entries both ways, private answers and row comments with their pictures, writing a receipt without content (migrations 163 to 166); a restore applies the receipts again, whatever the switch says; a delete keeps the private mark on the change's before side; My answers lets a person list, download and erase their own form answers, and an administrator erases one person's answers seeing counts only (migration 167); MCP table verbs erase, my-answers and erase-my-answers (tool contract 5.39.0, API 1.132.0).

**Planned vs delivered:** Milestone 1 closes as built and switched off: erasure is in no use until the owner decides the retention rules (G-RETENTION) and switches it on (owner decision 2026-12-19).

**Known gaps:** Moved to pilot acceptance, DG-456: the owner's retention decision and the switch-on of ATLAS_TABLE_ERASURE, which also waits for shown-state entries to be erased with the row (DG-588) and for answers in a table a person can no longer open to be shown and erased by the form's page (DG-590), or for the owner to accept the administrator route.

**Where the code lives:**

- `server/managed/table-row-services.mjs`
- `src/managed/profile/my-answers-page.tsx`

### DG-617 — SCIM in use from the first successful SCIM write, not the first token

Completed 2026-12-20. Roadmap item: [DG-617](/Roadmap/completed/DG-617-scim-in-use-from/item.md).

**Shipped:** SCIM is in use (groups decide admission) from the identity provider's first successful SCIM write, not the first provisioning token: the SCIM mount records the write after the engine answers a POST, PUT, PATCH or DELETE on Users or Groups with a success; reads, refusals and failed writes record nothing. createScimUse (inUse, recordWrite) sets a token's first_write_at once under the tenant's token lock (add-only migration 163-scim-first-write.sql) and audits scim.in-use on the tenant's first write; a failed record is logged as scim-write-record-failed and the next write retries. Creating a token no longer signs out its creator who signed in through single sign-on; the create dialog's warning names the new rule. Main ddda0dcc6; DB managed-scim 20 of 20, managed-better-auth 22 of 22, managed-identity passed, 2026-12-20 on the branch tree rebased onto fb501e216; walk ssoProvisioningWalk green (30 of 30) 2026-12-20 on the same tree; on the reverted server it fails at the signed-in check (27 of 28, status 401).

**Planned vs delivered:** Builder decision: the create dialog keeps DG-400 S4's session-end hold, because a session can still end while it is open (another token's first write, a suspension, the next re-check) and the secret shows only once.; Review fix N1 (lead call 2026-12-20): a write record for a token that is not this tenant's is thrown instead of returning early, so the process never counts SCIM as in use while the database says no.

**Known gaps:** Revoking or expiring every token does not switch SCIM off once the provider has written: a lead recommendation, moved to DG-456 (pilot acceptance) for the owner.; No backfill: first_write_at starts empty, which is right because no release carried SCIM before this item.

**Where the code lives:**

- `server/managed/provisioning-tokens.mjs`
- `server/managed/repositories/provisioning-tokens.mjs`
- `server/managed/identity-port/scim.mjs`
- `server/managed/identity-port/better-auth.mjs`
- `server/managed/migrations/163-scim-first-write.sql`
- `src/settings/provisioning-tab.tsx`

### DG-621 — SCIM failed-authentication limiter

Completed 2026-12-20. Roadmap item: [DG-621](/Roadmap/completed/DG-621-scim-failed-authentication-limiter/item.md).

**Shipped:** SCIM limits failed authentication per TCP peer, per replica: after 20 failed token checks (a well-formed secret that is unknown, revoked or expired) in a sliding minute a peer gets 429 with Retry-After and the SCIM error body before any token lookup, its valid token included; a missing or malformed bearer stays 401 and is not counted; peers are counted apart; at most 10000 peers are remembered, oldest forgotten first. The key is the TCP peer address (never a forwarded header), injectable through createScimMount({ peerKey }). Main 2a053b9d78; DB suite managed-scim green on the DG-617 tree (managed-scim 20 of 20, managed-better-auth 22 of 22, managed-identity passed, under 1 min, 2026-12-20 on the DG-617 tree rebased onto main fb501e216, the code that landed as ddda0dcc6 (evidence .local/evidence/DG-617/db-scim-identity.log in that worktree); managed-scim also passed in the night --db all on e31b44365e).

**Planned vs delivered:** The numbers (20 a minute, 10000 remembered peers) are a lead recommendation pending the owner (moved to DG-456); the DB proof ran on the DG-617 tree, which holds this change unchanged, in one run shared with DG-617.

**Known gaps:** Behind a proxy every client shares the proxy's bucket, so a guesser can hold back the identity provider's requests for a minute at a time; the trusted-proxy decision is in DG-456 (pilot acceptance).

**Where the code lives:**

- `server/managed/identity-port/scim.mjs`
- `docs/managed-platform-contract.md`
- `docs/managed-threat-model.md`

### DG-64 — Managed threat model and cross-surface security hardening

Completed 2026-12-02. Roadmap item: [DG-64](/Roadmap/completed/DG-64-security-hardening/item.md).

**Shipped:** The hosted platform has a reviewed threat model covering every surface added up to 2026-12-01, each row with its defence and the test that proves it or a named disposition, and hardening across the API and /mcp: HSTS, a JSON depth limit, hostile SVG refusals, YAML resource bounds at every write, the address guard on connection tests with an 'address refused' result, cross-person Idempotency-Key and unreadable-evidence tests, the edition kit's owner-only env file and the single sign-on reset limits. The two release identities no longer hold Contributor: three custom release roles are assigned only on the resources a release touches, so neither reaches the restore job or its executions (static test with revert proof).

**Planned vs delivered:** Delivered as planned.

**Known gaps:** Stored request answers are never pruned, and the running mailer and the enterprise sign-in engine connect without the address guard: DG-521; Every check against a deployed environment, the ingress limit in front of /mcp, the log sink and its retention, and a full /release under the release roles (with the group-wide app list, the secret-list actions and the role replication delay) moved to DG-456 (pilot acceptance); Owner decisions moved to DG-456: HSTS subdomain scope, icon allowlist, media cache lifetime, /api/version contents, the prompt-injection stance, and which proxies the sign-in limiters trust; Not closed by the release roles: a release identity sets the atlas-migrate image, which a restore copies; mitigated by the 15-minute session check and signing out (threat model, DG-80 rows)

**Where the code lives:**

- Not recorded.

### DG-649 — Database roles on Neon: plaintext password literal

Completed 2026-12-31. Roadmap item: [DG-649](/Roadmap/completed/DG-649-neon-db-roles-plaintext/item.md).

**Shipped:** The database role script detects a Neon administrator and sends an escaped plaintext password literal there; every other provider keeps the locally computed SCRAM verifier. ATLAS_DB_PASSWORD_FORMAT overrides the detection.

**Planned vs delivered:** Built as DG-582 in GitHub pull request #5 and brought in under this number. Checked 2026-12-31: pnpm gate green with all unit test files, the production build passes, and the 96 database suites the batch reaches pass on Colima (95 in one run; managed-mcp-tool-groups after its outdated tool list was corrected in 44d6c7edc).

**Known gaps:** The live Neon run stays with DG-456 (pilot acceptance).

**Where the code lives:**

- `scripts/db-roles-managed.mjs`

### DG-65 — Data lifecycle, deletion recovery, and approved retention

Completed 2026-10-10. Roadmap item: [DG-65](/Roadmap/completed/DG-65-data-classification-retention/item.md).

**Shipped:** Deleting a diagram or folder moves it to Trash instead of erasing it; people with access to its folder can restore it from the Trash screen with every saved version intact. Saved history is kept for the document's whole lifetime, and permanent deletion is refused by policy. The data-handling document covers every table and credential the platform stores.

**Planned vs delivered:** Permanent purge and recording the approved retention periods moved to their own internal-v1 item DG-125 by owner decision on 2026-10-10; nothing is permanently deleted until it ships.

**Known gaps:** Retention periods (G-RETENTION) and the operations gate (G-OPS) are undecided owner gates, recorded through DG-123.

**Where the code lives:**

- `server/managed`

### DG-650 — Owner sign-in form hidden until asked for

Completed 2026-12-31. Roadmap item: [DG-650](/Roadmap/completed/DG-650-owner-sign-in-hidden/item.md).

**Shipped:** Where email and password are the owner's alone, the sign-in page shows only Google and a passkey; the owner opens the email-and-password form at /sign-in#owner.

**Planned vs delivered:** Rebuilt from GitHub pull request #4, written as DG-597, on the page of 2026-12-20; it replaces the folded Owner sign-in button. Checked 2026-12-31: pnpm gate green with all unit test files, the production build passes, and the 96 database suites the batch reaches pass on Colima (95 in one run; managed-mcp-tool-groups after its outdated tool list was corrected in 44d6c7edc).

**Known gaps:** None: password sign-in for everyone and the single sign-on break-glass section are unchanged.

**Where the code lives:**

- `src/managed/sign-in/`

### DG-682 — Default design stays inside the Design area

Completed 2027-01-01. Roadmap item: [DG-682](/Roadmap/completed/DG-682-default-design-inside-design-area/item.md).

**Shipped:** A kind's default design counts only while its design is live and inside the Design area; otherwise the newest earlier default inside it applies, or none. Every read, the operator restore and the change notice use one definition.

**Planned vs delivered:** The story design the starter itself published keeps counting where it lies until the starter's own move marks it, so older installations keep saving stories that name no design

**Known gaps:** An installation whose only recorded default of a kind is another design outside the Design area has no default after the upgrade: a story naming no design is refused until an administrator chooses one in Design or moves the design there; the server logs design-default-without-effect

**Where the code lives:**

- `server/managed/repositories/design-records.mjs` — `countingDefaults`, the one definition of a default that counts
- `server/managed/design-resolution.mjs` — the lookups that use it
- `scripts/integration/hosted-design-defaults.test.mjs`, `scripts/integration/managed-design-seed.test.mjs` — database cases


### DG-71 — Managed platform decisions, permission matrix, and API contracts

Completed 2026-10-10. Roadmap item: [DG-71](/Roadmap/completed/DG-71-platform-decisions-contracts/item.md).

**Shipped:** One versioned OpenAPI contract for the managed platform; every operation names its authorization action and accountable work item, checked by the contract test. The permission matrix and the error, concurrency, idempotency and pagination rules are fixed and tested. Every open corporate decision is a named gate with an accountable owner in the decision register; recording the owners' live decisions is DG-123 milestone 1.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** The asset and latency parts of the G-CAPACITY gate are still open; they are due before DG-62.

**Where the code lives:**

- `schema/managed-api.v1.json`
- `docs/managed-platform-contract.md`

### DG-72 — organization Entra sign-in, employee eligibility, and session lifecycle

Completed 2026-10-26. Roadmap item: [DG-72](/Roadmap/completed/DG-72-entra-identity/item.md).

**Shipped:** organization Entra sign-in with eligibility re-checks, shared database sessions, CSRF protection and sign-out, and the managed account display (audit of main 8e3162e3, 2026-10-26).

**Planned vs delivered:** A deployment slot means a Container Apps revision (owner 2026-10-05).; Directory evidence is reused for up to 10 minutes rather than cached per group; eligibility comes from Graph membership and the token's groups claim is ignored.; The local-mode session part is superseded by DG-113; sign-in from outside the corporate network and a session surviving a release moved to DG-123 (pilot acceptance).

**Known gaps:** None.

**Where the code lives:**

- `server/managed/identity.mjs`
- `server/managed/directory.mjs`
- `server/managed/`
- `src/settings/`

### DG-73 — Folder authorization, restricted subfolders, and revocation

Completed 2026-10-10. Roadmap item: [DG-73](/Roadmap/completed/DG-73-folder-policy-revocation/item.md).

**Shipped:** Folder access is enforced on the server: grants to people and groups, restricted subfolders that do not inherit access, moves that preview who gains access, audited owner changes for folders and diagrams, administration by platform administrators, and a 15-minute revocation window after someone loses eligibility.

**Planned vs delivered:** The live event feed moved to the V2 item DG-124 by owner decision on 2026-10-10.

**Known gaps:** Live checks against organization Entra (sign-in, offboarding within the revocation window, company-group grants) are DG-123 milestones 2 and 3.; Known operator gaps recorded in the runbooks: no fleet-wide session revocation, no group-revoke route, no audit-read route, no administrator break-glass.

**Where the code lives:**

- `server/managed`

### DG-74 — PostgreSQL document revisions, assets, and migration tooling

Completed 2026-10-27. Roadmap item: [DG-74](/Roadmap/completed/DG-74-managed-revisions-store/item.md).

**Shipped:** PostgreSQL document revisions, exact YAML bytes, immutable lineage, atomic audit, migrations and the dry-run operator import/export; the history export now reads any length of history newest first in pages of 25, each in its own short read transaction, with each document's authorization in its own transaction (1a6cf639; pnpm gate --full green and stamped on 1a6cf639 over main a279af56; DB suites managed-operator-export, managed-import-history, managed-facts-reads, managed-listing-cost green; fail-without-fix proof: the 1,000 cap put back fails with capacity-exceeded, one-transaction reading fails the short-transactions assertion).

**Planned vs delivered:** Eight contract operations stay target-only and tagged DG-74, unbuilt here by owner decision 2026-10-27 (option b); each one's feature shipped elsewhere: listAssets with DG-157, readReference with DG-137, getDocumentAccess and getFolderAccess with DG-56, listCatalog and resolveCatalog with DG-108, getExportMaterialization and authorizeExportDownload with DG-58.; The overall export time limit was parked by the owner on 2026-10-27; it is tracked as DG-270 (planned), with the parked code kept at cf6a0b58 on wp/DG-74-export.; Object storage was dropped by owner decision 2026-10-15 (DG-74 item.md, "Open gaps (audit 2026-10-26)", line 113): pictures live in PostgreSQL, so step 4's attachment storage is the database and DG-123's object-storage milestone reads as a database restore.

**Known gaps:** Overall export time limit (DG-270).; Restore evidence for pictures on the live Azure database stays with DG-123.

**Where the code lives:**

- `server/managed/`
- `scripts/export-managed.mjs`
- `scripts/import-managed.mjs`

### DG-75 — Private diagram copies, provenance, and source restrictions

Completed 2026-10-10. Roadmap item: [DG-75](/Roadmap/completed/DG-75-personal-diagram-copies/item.md).

**Shipped:** Anyone with access can make a private copy of a published diagram; it lands in their Personal area, keeps a permanent link to the exact source version and stays private. When the original publishes again, the copy shows a notice offering compare, take the update, or keep their own version, and never overwrites private edits; readers of the original can take the update too, and compare shows a plain unavailable note to people who are not its authors. If access to the source is withdrawn, the copy closes too. Protected components cannot be detached.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** Compare across two different documents is not offered.; Phone width, dark theme and keyboard-only use of the copy notice were not checked.; The contract tags POST /api/v1/components/link with DG-75, but that operation is DG-110 work.

**Where the code lives:**

- `src/managed/source-update.tsx`
- `server/managed/routes/copies.mjs`

### DG-76 — Change proposals, owner self-approval, and atomic publication

Completed 2026-10-10. Roadmap item: [DG-76](/Roadmap/completed/DG-76-proposal-approval-publication/item.md).

**Shipped:** People can submit a private copy for approval. Folder and diagram owners find it under To review, see what changed, and approve and publish it, request changes, or reject it, each with a note; publication is atomic and safe against racing approvals. Owners may approve their own proposals, and the record keeps author and approver separately. If another version is published first, the proposal is marked out of date and cannot be approved; its author brings it up to date in a three-way view and submits again.

**Planned vs delivered:** The 2 MB limit on a reconcile request stays by owner decision on 2026-10-10; larger requests are refused with 413.

**Known gaps:** The 413 message, phone width, dark theme and UI races were not checked in the browser; finding the copy among more than 1,000 documents was not tested.; Withdrawing a proposal and self-approval are exercised through the API in the browser walk, not by clicking.

**Where the code lives:**

- `src/managed/reviews-view.tsx`
- `server/managed/routes/proposals.mjs`

### DG-77 — Full saved history, YAML comparison, and restore as a new revision

Completed 2026-10-24. Roadmap item: [DG-77](/Roadmap/completed/DG-77-version-history-compare-restore/item.md).

**Shipped:** Hosted history timeline, exact YAML compare and restore-as-new-revision with restore provenance; restore of published shared content makes a working draft and publication still needs a proposal; keyset-paged history (1,002 revisions tested), invalid YAML, revocation and concurrent-write handling; browser walk step 11 covers timeline, compare and restore. Every acceptance bullet met per the item log.

**Planned vs delivered:** Owner decision 2026-10-24: the four open steps moved to the collaboration track instead of being finished here (publication markers to DG-213, structured change labels to DG-212, reproduction wording to DG-214, accessibility/phone/dark checks to DG-213, DG-214 and DG-218). Restore never creates a proposal automatically (owner decision in the item log).

**Known gaps:** Timeline does not yet mark published versions or test history after rename/move (DG-213); server labels only nodes and edges, not flows, references, labels or settings (DG-212); previews do not say they use today's renderer (DG-214); phone width, dark theme, keyboard-only and screen-reader checks of history, compare and restore not yet run (DG-213, DG-214, DG-218).

**Where the code lives:**

- `src/managed/`
- `server/managed/`

### DG-78 — Repeatable Azure infrastructure and isolated environments

Completed 2026-11-30. Roadmap item: [DG-78](/Roadmap/completed/DG-78-azure-infrastructure/item.md).

**Shipped:** Repeatable Azure infrastructure from reviewed Bicep templates (infra/azure/): Container Apps with one production environment, PostgreSQL, registry, Key Vault with per-secret roles and five per-workload identities, the jobs; provisioned live (audit 2026-10-26) and updated only by /release through the registry release task. Docs now state that a production deployment runs and that the GitHub workflows have never run (branch wp/DG-78).

**Planned vs delivered:** Azure Container Apps with one production environment instead of App Service slots and a separate test environment (owner decision 2026-10-05).; The narrower deployer role, replacing Contributor on the resource group, moved to DG-64 with its live proof in DG-456 (lead decision 2026-11-30).

**Known gaps:** Live steps in DG-456: the database and Key Vault off public endpoints once IT allows a private network, a what-if against the live resource group with no changes, the monthly cost next to the owner's budget, and a /release under the narrower role.; Measured capacity for 5-10 concurrent users and sizing: DG-62.; Budget alerts: DG-81.; Separate test environment: superseded, production only (owner decision 2026-10-05).

**Where the code lives:**

- `infra/azure/`
- `scripts/deploy/`

### DG-79 — Stable-release automatic deployment and application rollback

Completed 2026-12-07. Roadmap item: [DG-79](/Roadmap/completed/DG-79-automatic-release-deployment/item.md).

**Shipped:** Nothing ships from this item: dropped by owner decision of 2026-12-05. A release publishes images only and never deploys; DG-553 deleted the deploying workflow and registry task.

**Planned vs delivered:** Not delivered: dropped by owner decision of 2026-12-05.

**Known gaps:** None.

**Where the code lives:**

- Not recorded.

### DG-80 — Protected backups and verified one-hour/four-hour recovery

Completed 2026-12-06. Roadmap item: [DG-80](/Roadmap/completed/DG-80-backup-restore/item.md).

**Shipped:** Nightly git backup of live documents with proposals, publications and document blocks, an operator restore tool, an Azure restore job with its own read-only key, and the recovery runbooks.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** Full review-history export, restoring blocks, images, comments, tags, publications, proposals, folder requests and theme artwork, and the recovery-test alert are in DG-572; live restore drills are in DG-456 (G-OPS)

**Where the code lives:**

- Not recorded.

### DG-81 — Operational telemetry, audit, alerting, and service ownership

Completed 2026-12-06. Roadmap item: [DG-81](/Roadmap/completed/DG-81-managed-observability/item.md).

**Shipped:** Monitoring and ownership: an email-only alert module, PostgreSQL diagnostics, request IDs forwarded to the render and convert services, a daily database telemetry line, a read-only audit reader role, bounded retries and rate limits pinned by a test, failure injection for every log alert, an operations workbook and runbook section 10.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** Alert recipients, the deployed monitoring run, the alert delivery exercise and named owners are in DG-456 (G-OPS); the recovery-test alert is in DG-572

**Where the code lives:**

- Not recorded.

### DG-82 — Optional authenticated hosted MCP using shared policy

Completed 2026-10-10. Roadmap item: [DG-82](/Roadmap/completed/DG-82-hosted-mcp-authorization/item.md).

**Shipped:** AI clients connect to hosted Atlas over MCP with a personal API key and act exactly as that person, through the same permission checks. Each person may hold at most five keys, each with an expiry; keys are revoked on suspension or forced sign-out. The endpoint is rate limited and audited; bad, expired, revoked and foreign keys are refused; an operator switch turns the endpoint off before authentication.

**Planned vs delivered:** Security sign-off (G-HOSTED-MCP), the ingress rate limit and a deployed-client check moved to the pilot acceptance item DG-123 (MCP milestone).

**Known gaps:** Claude Desktop loading the generated connection settings was not observed.; The settings browser test (settings-browser.mjs) had 7 failures that predate this work.

**Where the code lives:**

- `server/managed/mcp`

### DG-109 — Hosted copies and starter content on every server

Completed 2026-10-10. Roadmap item: [DG-109](/Roadmap/completed/DG-109-hosted-copies-and-starter-content/item.md).

**Shipped:** Every hosted server mounts private copies (POST /api/v1/copies) with no per-person limit; destinationFolderId is enforced inside the caller's Personal tree. Every runtime image carries the starter Examples, Templates and Components as /app/starter-content/, seeded by one shared module (server/managed/starter-seed.mjs). On a new Azure server the first administrator adds them with one click on Home, in browser-driven batches under a run-token lease (202 with progress, takeover after lease expiry, audited); the folders are owned by that administrator and readable through the new built-in reader principal 'everyone signed in to Atlas'. Create from template copies a published hosted template into Personal. Hosted e2e steps 9-10 cover copies, templates, starter content and the everyone grant.

**Planned vs delivered:** Owner decisions 2026-10-10: one-click by the first administrator instead of silent seeding on Azure; takeover by another administrator after the lease; the starter POST runs in short browser-driven batches so no server work continues outside a live request.

**Known gaps:** Creating a top-level Templates/Components folder from the sidebar library menu sends owners: [] and is refused (pre-existing since DG-108). Two same-named top-level library folders show only the first in the sidebar.

**Where the code lives:**

- `server/managed/routes/copies.mjs`
- `server/managed/starter-seed.mjs`
- `server/managed/starter-content-services.mjs`
- `src/managed/starter-content.tsx`

### DG-110 — Component lifecycle in hosted Atlas

Completed 2026-10-10. Roadmap item: [DG-110](/Roadmap/completed/DG-110-hosted-component-lifecycle/item.md).

**Shipped:** Hosted Atlas has local mode's full component workflow with the same screens: Create component from a catalog entry; component status, catalog matches, catalog link, replacements review and replace (component routes, authorized per call, per-document transactions, partial results); Publish as proposal plus self-approval where allowed (republish re-saves with the current review base); linking published components from the editor (ws/<document id>, one publication pin per save, ref-missing shown in the browser); opening a component's hosted document from the reference card, inspector and drill breadcrumb when the read-checked snapshot source allows it. The replacements review runs in bounded pages with a sealed continuation cursor. Approval names an unpublished linked draft (409) when the approver may read it. Hosted e2e steps 11, 13 and 15 cover these.

**Planned vs delivered:** No separate publish route: publish is submit then approve, as the contract translates local publication. Render snapshots carry a component source only when the caller may read that document (owner rule: no existence leaks); publication pins name the shared target document.

**Known gaps:** Matches are computed per page, not across the tenant. Heavy grant churn (tenant-wide policy epoch) can restart a long replacements review.

**Where the code lives:**

- `server/managed/component-services.mjs`
- `server/managed/routes/components.mjs`
- `src/managed/component-publication.tsx`
- `src/managed/hosted-references.ts`
- `src/state/component-files.ts`

### DG-111 — Hosted UI features that only local mode had

Completed 2026-10-10. Roadmap item: [DG-111](/Roadmap/completed/DG-111-hosted-ui-feature-parity/item.md).

**Shipped:** Hosted Atlas offers every browser feature that only local mode had: catalog documentation and open-in-catalog on diagram nodes and connection chips; local mode's Diagrams, Components, Templates and Catalog collection pages over hosted data (sidebar rows link to them); Import YAML (new document beside an editable source, else Personal; byte for byte); Promote lens to a new hosted marketecture whose tiles pin the source revision; a command palette and editor ws/ completions over hosted documents; and server full-text search (GET /api/v1/search) over every document the caller may read, matching local search's fields, authorized per result, bounded per page, used by the sidebar, Home and the palette. Readers now see and open published documents in folders they can read (library listing and published read). Hosted e2e steps 9, 12 and 14 cover these.

**Planned vs delivered:** Search was hardened after an independent security review: matching work bounded per page, schema-safe snippets, metadata-first loading, superseded requests aborted; a remaining page-boundary size signal is documented in the contract.

**Known gaps:** Search cost grows with the number of candidate documents (up to 400 examined per page, client stops after 4 pages); a stored index would be the next step for large tenants.

**Where the code lives:**

- `src/managed/full-text-search.ts`
- `src/spec/search-fields.ts`
- `src/managed/import-yaml.ts`
- `src/managed/promote-target.ts`
- `src/managed/published-read.ts`

### DG-112 — Hosted MCP parity with local MCP

Completed 2026-10-10. Roadmap item: [DG-112](/Roadmap/completed/DG-112-hosted-mcp-parity/item.md).

**Shipped:** The hosted MCP endpoint offers every local MCP tool and prompt under the API-key holder's own permissions: compose_set/add_nodes/add_flows, spec_compile (resolves ws/ through a document's pins), spec_schema, diagram_kinds, catalog_search/get/missing, catalog_update (administrators only), the seven component tools, the local prompts, diagram_create from a bundled starter or the org-app data-model starter (shared server/org-erd.mjs), and library_list with folder and query filters. The contract inventory lists no local tool or prompt as not-offered (tool contract 1.4.0, 63 tools).

**Planned vs delivered:** Step 4 (switch the project's MCP client config and the diagram-authoring skill to the hosted endpoint) moves to DG-113, because local mode stays in use until it is retired.

**Known gaps:** Hosted catalog_update never fetches docs URLs (marks them unverified); local checks reachability.

**Where the code lives:**

- `server/managed/mcp/tools.mjs`
- `server/managed/mcp/component-tools.mjs`
- `server/managed/mcp/prompts.mjs`
- `server/compose-edits.mjs`
