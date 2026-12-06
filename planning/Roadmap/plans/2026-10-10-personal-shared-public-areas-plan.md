---
type: "Roadmap"
title: "Personal, Shared and Public areas — implementation plan"
description: "Phase-by-phase build plan for DG-126 to DG-129: one Public area owned by administrators with fixed Diagrams, Components, Templates, Examples and Catalog folders, permanent Diagrams and Components folders in Personal, the reorganised sidebar, proposals that publish new documents into Public, the catalog as governed documents, and the in-place upgrade of the owner's Docker Desktop deployment."
tags: ["roadmap", "plan"]
timestamp: "2026-12-06T19:28:56Z"
status: "active"
---

# Personal, Shared and Public areas — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Implementation starts only after the owner approves this plan (brainstorming hard gate, 2026-10-10).

**Goal:** Hosted Atlas organises everything into three areas. **Personal** is the person's own tree with permanent Diagrams and Components folders (Catalog follows in phase D) and any folder structure below them. **Shared** lists only the folders the person was invited to. **Public** is one area per server, owned by administrators, with the fixed folders Diagrams, Components, Templates, Examples and Catalog; nobody else creates, renames, moves or deletes there. Publishing means proposing a Personal document into a Public folder; it lands in Review and an administrator approves it. The sidebar shows Home, search, Personal, Shared, Public and, as a final section directly above the account footer, Review and Trash. Recent disappears because Home already shows recently opened documents. The owner's Docker Desktop deployment reaches this structure in place, after a verified backup.

**Architecture:** The server learns the structure, the browser only shows it. A nullable `slot` column on `folders` marks the Public root, its five fixed children and the fixed Personal children; database guards make slot folders unrenamable, unmovable, undeletable and unique, exactly as the Personal root is guarded today (`guard_personal_root`, migration 008). Policy treats administrator evidence as folder-owner inside the Public tree (the one documented exception to "administrators have no content access") and reads the tree through the existing "everyone signed in to Atlas" grant (migration 018). The Public area is created and the three starter roots moved under it by an idempotent startup upgrade that runs through the real services as a real person, following the starter seed and hosted-catalog precedents (`starter-seed.mjs`, `repositories/hosted-catalog.mjs`); Personal children are provisioned lazily at the person's next visit, as the Personal root is today (`ensurePersonalRoot`). Proposals gain a folder target so a new document can enter Public through Review. The catalog becomes catalog-entry documents under Public/Catalog and Personal/Catalog, with the DG-108 hosted catalog tables kept as a projection of the published Public entries.

**Owner decisions (2026-10-10, this plan):**

1. Navigation: Review and Trash in their own section at the very end, directly above the account footer; Recent removed; top level Personal, Shared, Public.
2. Public exists on the server as a real folder tree that administrators own (not a browser-side grouping of roots).
3. Diagrams and Components inside Personal are permanent server-created folders (not browser filters).
4. Personal catalog structures, cloning and publishing to the Public catalog work through governed catalog-entry documents (not a second copy of the hosted catalog tables).
5. The Docker Desktop deployment is backed up and then upgraded in place (not rebuilt from scratch).

**Spec:** [DG-126](/Roadmap/completed/DG-126-public-area-personal-folders/item.md) (phase A), [DG-127](/Roadmap/completed/DG-127-sidebar-personal-shared-public/item.md) (phase B), [DG-128](/Roadmap/completed/DG-128-publish-into-public-folders/item.md) (phase C), [DG-129](/Roadmap/completed/DG-129-catalog-as-governed-documents/item.md) (phase D). Current delivery order: [current.md](current.md), stage M3b.

## Roadmap impact review

Items read on 2026-10-10 against the three requirements. "Amendment" means a dated section was added to the item in this plan's commit; completed items are never edited.

| Item | Status | Impact | Recorded as |
| --- | --- | --- | --- |
| [DG-109](/Roadmap/completed/DG-109-hosted-copies-and-starter-content/item.md) hosted copies and starter content | active | Starter Examples, Templates and Components stop being three top-level roots and become the fixed Public children (phase A moves the recorded folders, ids unchanged, so the seed's `starter_content.folder_ids` keep working). Use template copies into Personal/Diagrams. The Azure "Add starter content" action also sets up the Public area. Acceptance line "Examples, Templates and Components folders readable by every signed-in person" now reads "under Public". | Amendment in the item |
| [DG-110](/Roadmap/completed/DG-110-hosted-component-lifecycle/item.md) hosted component lifecycle | planned | "Components live in the Components folder seeded by DG-109" becomes Personal/Components for drafts and Public/Components for published ones. Publish component for a personal component is a folder-targeted proposal into Public/Components (phase C); for a component already in Public it stays a change proposal. Create component defaults to Personal/Components. | Amendment in the item |
| [DG-111](/Roadmap/completed/DG-111-hosted-ui-feature-parity/item.md) hosted UI feature parity | active | Step 2 (Home grids) reads the Public fixed folders by slot and depends on phase B; step 3 (Import YAML) and step 4 (Promote lens) default to Personal/Diagrams; steps 1, 5 and 6 are unaffected. | Amendment in the item |
| [DG-112](/Roadmap/completed/DG-112-hosted-mcp-parity/item.md) hosted MCP parity | planned | Step 2 (catalog tools) follows the phase D scope: everyone reads the Public catalog plus their own entries; writes are proposals or administrator writes inside Public/Catalog. Proposal tools and `workspace_tree` carry the folder target and the three areas (phases A and C). | Amendment in the item |
| [DG-113](/Roadmap/completed/DG-113-retire-local-file-mode/item.md) retire local file mode | planned | Step 2 "fold hosted sidebar and local tree into one" shrinks: phase B makes the hosted sidebar the one navigation; DG-113 only deletes the local tree. Step 4 "decide where workspace examples live" is answered: Public/Examples, seeded by DG-109. | Amendment in the item |
| [DG-56](/Roadmap/completed/DG-56-sharing-permissions-ui/item.md) folder access and ownership UI | active | Slot folders have fixed access: the Access dialog shows the Public tree's access read-only (administrators own it, everyone signed in reads it) and offers no grant editing, owner change, rename, move or delete for the Public root, its fixed children or the fixed Personal children. People still manage grants on their own folders below Personal and on folders they own in Shared. | Amendment in the item |
| [DG-58](/Roadmap/completed/DG-58-hosted-publishing/item.md) authenticated published links | planned | No scope change. The published documents people link to are those in Public; links and downloads work the same for any readable publication. Noted so the item is not re-planned against the old three-roots layout. | Amendment in the item |
| [DG-125](/Roadmap/DG-125-permanent-purge/item.md) permanent purge | planned | Purge must never remove a slot folder (the database guard refuses it; purge code must skip, not fail). Trash moves to the final sidebar section in phase B, a UI change only. | Amendment in the item |
| DG-73, DG-75, DG-76, DG-104, DG-105, DG-108 (completed) | done | Their shipped shapes constrain this plan: grants roll up to the first restricted boundary; copies are private and follow source revocation; proposals today need an existing shared target of the same kind (phase C relaxes this additively); the in-app updater refuses schema changes, so the Docker upgrade is manual; the hosted catalog tables stay as the projection. Nothing in those items is rewritten. | No edit (retired items) |
| [DC-08](/Docu/DC-08-managed-platform/doc.md) managed platform delivery record | current | Receives the delivery record of each phase when its item is retired with `/complete-roadmap`. | Updated at completion only |

## Global constraints

- One hosted UI (`.claude/rules/one-hosted-ui.md`): change the component everyone uses, never add a hosted look-alike; every new hosted feature adds a `check(...)` to `scripts/tests/managed-e2e-browser.mjs`.
- Managed server rules (`.claude/rules/managed-server.md`): `server/managed/` never imports local middleware; every database change is a versioned migration under `server/managed/migrations/` (next numbers 019, 020), contiguous, additive, applied by `scripts/migrate-managed.mjs`; `SUPPORTED_SCHEMA_VERSION` in `server/managed/schema-version.mjs` is bumped with each migration (readiness and backup export need an exact match); application rollback never requires a destructive restore, so no migration drops or rewrites existing rows.
- Platform plan rules (`.claude/rules/platform-plan.md`): `schema/managed-api.v1.json` is normative; every contract change lands with `docs/managed-platform-contract.md` and the contract tests; authorization is enforced in the server for every read, write and MCP call; unknown state fails closed.
- Data moves run through the services as a real person so the `require_folder_audit` and version guards (migrations 001 and 005) hold and history stays truthful. No SQL moves documents or folders directly. A non-person system owner was declined by the owner (DG-109, second round); the acting person is the local owner on Docker Desktop and the administrator who clicks "Add starter content" on Azure.
- Folders are found by recorded id or slot, never by name (the starter seed's rule). Roots that the seed did not record stay where they are and keep appearing under Shared.
- No new strings beyond those named in the tasks; no UI or behaviour change the owner did not ask for (memory: one UI, no unrequested design).
- Work happens on a `wp/` worktree beside the checkout, merged once at the end; no commit without the owner's go-ahead; stage paths explicitly. Browser runs use the disposable PostgreSQL that `node scripts/test-managed-db.mjs` starts, never the shared `workspace/` or `catalog/`.
- The running Docker Desktop stack (project `atlas-local`, containers `atlas-local-db-1`, `atlas-local-atlas-1`, `atlas-local-operations-1`, schema version 18) is touched only in the runbook step, after its backup is restored successfully on a scratch stack.

## Target structure

```
Home
Search
Personal                          (restricted root, personal_owner_id = me; exists today)
  Diagrams                        slot personal-diagrams   (new, permanent, inherits access)
  Components                      slot personal-components (new, permanent, inherits access)
  Catalog                         slot personal-catalog    (phase D, permanent)
  <any folders the person creates, any depth; documents may live anywhere in the tree>
Shared                            (computed: top-most readable folders outside my Personal tree and outside Public)
Public                            slot public-root  (new restricted root; owner = creating administrator; grant everyone-signed-in: reader)
  Diagrams                        slot public-diagrams
  Components                      slot public-components   (today's starter root, moved, id unchanged)
  Templates                       slot public-templates    (today's starter root, moved, id unchanged)
  Examples                        slot public-examples     (today's starter root, moved, id unchanged)
  Catalog                         slot public-catalog
-----------------------------------------------------------------------------------
Review   (offered when proposal.read is offered)        } final section
Trash    (offered when document.deleted.read is offered) } directly above the account footer
[account footer]
```

Rules the server enforces: slot folders cannot be renamed, moved or deleted and exist once per parent (once per database for `public-root`); only administrators create, rename, move or delete anything inside the Public tree; everyone signed in reads it; a document enters Public either by an administrator creating it there or by an approved proposal (phase C); Personal keeps today's rules below the fixed children.

## Phase A — DG-126: Public area, fixed Personal folders, in-place upgrade

### Task A1: Migration 019 and schema version

**Files:** create `server/managed/migrations/019-areas.sql`; modify `server/managed/schema-version.mjs` (`SUPPORTED_SCHEMA_VERSION = 19`), the migration tests under `scripts/integration/` that list migrations and checksums, `docs/managed-storage.md`.

- [x] Add `folders.slot text` with `CHECK (slot IS NULL OR slot IN ('public-root','public-diagrams','public-components','public-templates','public-examples','public-catalog','personal-diagrams','personal-components'))` (phase D adds `personal-catalog` in migration 022, additive).
- [x] Uniqueness: a partial unique index on `(slot)` where `slot = 'public-root'` (one Public root per database; `folders` has no tenant column); a partial unique index on `(parent_id, slot)` where `slot IS NOT NULL`.
- [x] Trigger `guard_area_slot` (BEFORE INSERT OR UPDATE OR DELETE): a row with a slot keeps its slot, name and `parent_id` forever and cannot be deleted; a slot may be set once on a row whose slot is null (this is how the three moved starter roots receive theirs); the name must be the slot's fixed name (Public, Diagrams, Components, Templates, Examples, Catalog); `public-root` requires `parent_id IS NULL` and `access_mode = 'restricted'`; `public-*` children require a parent with slot `public-root`; `personal-*` children require a parent with `personal_owner_id IS NOT NULL`. Use `ERRCODE '23514'` and the same `SET search_path` style as migration 018.
- [x] Check: the migration suite applies 001-019 on a fresh database and on a database at 18 with the starter folders present; checksum drift test updated; a direct `UPDATE folders SET name='X'` on a slot folder and a `DELETE` are refused by the database in a negative test.

### Task A2: Policy — administrators own the Public tree, slot folders are fixed

**Files:** `server/managed/policy.mjs` (`folderPrincipals`, `folderRole`, `folder.create`, rename, move, delete decisions), the folder load path in `service-context.mjs` / repositories so each loaded folder carries `slot` and its root's slot, `docs/managed-policy.md` ("Administration" section), policy unit tests and the PostgreSQL negative suites.

- [x] A folder whose tree root has slot `public-root` gives `folder-owner` to a context that passes `administrator(ctx)`; a context without complete administrator evidence gets whatever the grants give (reader through everyone-signed-in). Everywhere else administrators keep no content access.
- [x] `folder.create` with a parent inside the Public tree requires `administrator(ctx)`; kind `root` keeps requiring an administrator and refuses when a `public-root` already exists and the request asks for one; new kind `personal-child` (server-only, like `personal-root`) provisions the fixed Personal children. (Built with kind `public-root` for the Public root and the ordinary `folder.create` plus a `fixedChild` check for every fixed child; there is no `personal-child` kind.)
- [x] Rename, move and delete decisions refuse a slot folder with a stable code (`fixed-folder`) before the database guard would; moving a folder or document into the Public tree requires `administrator(ctx)`.
- [x] Document the exception in `docs/managed-policy.md`: "Administrators are folder owners inside Public and nowhere else".
- [x] Check: policy tests for admin-as-owner inside Public, non-admin refused to create, rename, move or delete there, admin still refused in a colleague's Personal area; PostgreSQL suite proving an administrator cannot read a Personal area and a reader cannot write in Public.

### Task A3: Area services — provisioning and the startup upgrade

**Files:** create `server/managed/area-services.mjs` (built inside `server/managed/folder-services.mjs` instead; no separate module); modify `server/managed/folder-services.mjs` (`ensurePersonalRoot` becomes `ensurePersonalArea`), `server/managed/starter-content-services.mjs`, `server/managed/starter-seed.mjs`, `infra/local/start-local.mjs`, `server/managed/composition.mjs`.

- [x] `ensurePublicArea({ actor, requestId })`: in one transaction, create the Public root (restricted, owner = the acting administrator, grants owner + `everyoneSignedIn(tenantId)` reader) if no `public-root` exists; create missing fixed children (access inherited); for each group recorded in `starter_content.folder_ids` whose folder has no slot yet, move it under Public through the move service and set its slot (the moved folders keep their own grants); idempotent, audited, refused without administrator evidence.
- [x] `ensurePersonalArea`: after the root, create missing `personal-diagrams` and `personal-components` children (kind `personal-child`, `policyMutation: true`) and move the person's root-level documents into them by kind (diagram to Diagrams, component to Components, catalog-entry untouched until phase D) through the move service as that person; runs on the first `GET /api/v1/personal` of a visit, as the root does today. (Partly built 2026-10-10: the children are created on the first `GET /api/v1/personal`; the move of root-level documents by kind is not implemented and is documented as open in `docs/managed-policy.md`. Decide before phase B whether to move them or to leave them where they are. Owner decision 2026-10-11: move them. On the person's next visit their root-level documents move by kind, diagrams into Personal/Diagrams and components into Personal/Components, through the move service as that person, audited, with ids and links unchanged; catalog entries stay at the root until phase D. Built in phase B, 2026-10-11: `sortPersonalRoot` in `server/managed/folder-services.mjs`, documented in `docs/managed-policy.md`.)
- [x] Docker start (`infra/local/start-local.mjs`) calls `ensurePublicArea` as the local owner before the starter seed; the Azure "Add starter content" action (`starter-content-services.mjs`) calls it first as the clicking administrator. Declined paths stay declined: no silent run at sign-in, no system owner.
- [x] Legacy stack record (added 2026-10-11 after reading the owner's live database read-only): the Docker Desktop stack was seeded on 2026-10-06, before DG-109 added the `starter_content` marker, so it has the file marker `seed-complete.json` complete, no marker row, and its three starter roots carry only the owner's grant. Adoption works from the marker and requires the everyone-signed-in reader grant, so the upgrade would have created five empty fixed children next to the legacy roots. The local start now calls `recordLegacyRun` (`starter-content-services.mjs`) before `ensurePublicArea` when the file marker is complete and no marker row exists: administrators only; for each group, exactly one top-level, slot-less, non-personal folder of the fixed name owned by the caller; the folder gains the everyone-signed-in reader grant (an explicit, audited policy change by the owner on their own folder, the only person on that stack); the marker is claimed and completed with those ids; audit `admin.starter-content.record`; log line `starter-marker-recorded`. Adoption itself still never widens an audience.
- [x] `starter-seed.mjs`: `folders()` resolves each group to the Public child by slot (recorded ids still win when present); new servers seed straight into Public/Examples, Templates and Components.
- [x] Check: PostgreSQL suite: fresh database gets Public with five children; database at 18 with the three starter roots gets them moved with ids unchanged and the seed finds them; a second run changes nothing; a root the seed did not record is left alone; a person's root-level diagram appears in Personal/Diagrams after their first visit and nowhere else. (All but the last clause pass in `node scripts/test-managed-db.mjs` (`--areas-only`, `--local-seed-only`, and the starter-content suite inside the full run; there is no per-suite flag for it); the last clause passed on 2026-10-11 once phase B built the move: `--areas-only` subtest "the first area visit sorts the documents at a Personal root by kind". Added 2026-10-11: `local-seed.test.mjs` mirrors the live stack (complete file marker, no marker row, three owner-only roots, Templates twice, no Examples) and proves the record, the in-place adoption of Components with its document, the untouched duplicates and the one-row marker on a second start; `managed-starter-content.test.mjs` proves the record refuses a non-administrator, names only the caller's own folders, and runs once.)

### Task A4: Read side and contract

**Files:** `schema/managed-api.v1.json`, `docs/managed-platform-contract.md`, create `server/managed/routes/public.mjs` (built as the `public-get` route in `server/managed/routes/personal.mjs` instead), modify `server/managed/routes/index.mjs`, `server/managed/read-services.mjs` (`shared()`), the folder DTO, contract tests, `server/managed/mcp/tools.mjs` (`workspace_tree`).

- [x] `Folder` gains `slot` (nullable enum); `GET /api/v1/public` returns `PublicArea { root, children }` for every signed-in person (readers), 503-safe like `/personal`.
- [x] `shared()` excludes the Public tree and the own Personal area; a colleague's shared Personal root stays listed as today.
- [x] `workspace_tree` lists Personal, Shared and Public with the fixed children first.
- [x] Check: contract tests for the new operation and the DTO; read-services test that Shared never contains a Public folder; MCP tool test.

### Task A5: Docs and runbook text

**Files:** `docs/local-operations.md` (new section "Upgrading a release that changes the schema", with the runbook below), `docs/managed-deployment.md` (reference the runbook from the "schema change = forward fix only" paragraph), `docs/managed-storage.md`, `docs/managed-policy.md`.

- [ ] Check: every path and command in the docs resolves and was executed once on the scratch stack. (Docs written 2026-10-10 and every cited path verified; the commands run for the first time in the A7 rehearsal. 2026-10-11: the runbook, `docs/managed-server.md`, `docs/managed-policy.md` and `docs/managed-platform-contract.md` describe the legacy marker record, its log line, audit action and the `starter_content` query in steps 1, 4 and 5.)

### Task A6: Gate

- [x] `pnpm check`; `node scripts/test-managed-db.mjs` (all suites); `pnpm build:managed`, `pnpm image:managed`, `pnpm smoke:managed`; the managed e2e browser run still passes with its sidebar check adjusted to the new structure (phase B replaces it). (Run 2026-10-11 on `wp/areas` after the legacy marker record: `pnpm check` 3221 tests, 3219 pass, 0 fail; the database suite 373 pass, 0 fail, the two new DG-126 tests included; `pnpm build:managed`, `pnpm image:managed` and `pnpm smoke:managed` green; `node scripts/tests/managed-e2e-browser.mjs` 295 of 295 checks, exit 0, screenshots and report in the session scratchpad. The e2e script needed two fixes for the new structure: a helper that expands the sidebar, and the administrator's create under Public/Diagrams sends the owner and the folder-owner grant the Public policy requires. One e2e run before that failed only because files were edited while it walked (a Vite reload destroyed the page context), not a product failure; the rerun with the tree frozen passed every check. The transaction-site inventory test (`scripts/tests/managed-revocation-window.test.mjs`) pins one more gated site in `starter-content-services.mjs` for the record.)

### Task A7: Upgrade the owner's Docker Desktop deployment (runbook execution)

Runs only after A1-A6 are merged and the owner says go. Steps are in the runbook section; the result (the `schema_migrations` version 19 read with psql, readiness `ready`, the `public-area-ready` log line, the backup file name) goes into the item's log. Timing note (2026-10-10): the current sidebar finds the Components and Templates library rows by top-level folder name (`src/managed/library-collections.ts`); once the starter folders sit under Public those rows are empty until phase B reads them by slot. Running A7 before phase B is therefore a visible, temporary regression in the sidebar; the content stays reachable through Shared and `GET /api/v1/public`. The owner decides whether A7 runs after phase A or after phase B. Owner decision 2026-10-11: A7 runs after phase B, so the live stack never shows the empty library rows; the stack stays on schema 18 until then, and the backup, rehearsal and in-place upgrade follow the runbook unchanged.

## Phase B — DG-127: sidebar and Home

### Task B1: Rail order and the final section

**Files:** `src/shell/rail-nav.tsx`, `src/shell/diagram-shell.tsx`, `src/managed/navigation.tsx`.

- [x] Order: Home, search, `ManagedNavigation` (Personal, Shared, Public), then a final section with the Reviews and Trash links directly above `SessionAccount`; gating unchanged (`offered(session, "proposal.read")`, `offered(session, "document.deleted.read")`).
- [x] Check: `scripts/tests/managed-ui-render.test.mjs` asserts the DOM order; e2e `check` "sidebar ends with Review and Trash above the account".

### Task B2: Remove Recent

**Files:** `src/home/browser-navigation.tsx` (`BROWSER_COLLECTIONS`), `src/shell/workspace-tree.tsx`, `src/shell/doc-tabs.tsx`, `src/managed/managed-home.tsx`, `src/managed/recent.ts`.

- [x] Drop the `recent` collection from the list and every consumer; Home keeps "Recently opened" from `recent.ts`; deep links to the old Recent route fall back to Home.
- [x] Check: render test; e2e `check` "sidebar shows no Recent".

### Task B3: Areas and library kinds by slot

**Files:** `src/managed/areas.ts` (add `public()`), `src/managed/library-collections.ts` (`libraryFolderKind`, `libraryFolderId`, `collectionFolderIds` by slot), `src/home/landing-recents.ts` (`EXAMPLES_FOLDER` by name removed), `src/managed/navigation.tsx` (`ManagedNavigation`, `ManagedLibrary`), `src/managed/guards.ts` (`slot` on the folder type).

- [x] Personal shows the fixed children first, then the person's own folders; Public shows its five fixed children and their subfolders; Shared unchanged.
- [x] Check: unit tests for the slot-based helpers; render test with a fixture carrying slots and a decoy folder named "Examples" under Shared that must not be treated as the examples library.

### Task B4: Create targets, fixed-folder menus, administrator-only Public actions

**Files:** `src/managed/create-target.ts`, `src/managed/create-component.tsx`, `src/managed/import-yaml.ts`, `src/managed/promote-target.ts`, `src/managed/folder-commands.ts`, `src/managed/folder-tile-menu.tsx`, `src/managed/new-folder-dialog.tsx`, `src/managed/access-dialog.tsx`, `src/settings/settings-tabs.ts` (`isAdministratorSession`).

- [x] Defaults: New diagram, Import YAML and Promote lens target Personal/Diagrams; New component targets Personal/Components; a folder's own "New…" entry points keep targeting that folder.
- [x] Slot folders offer no rename, move, delete, share or owner change; their Access dialog is read-only; the create-root actions ("Create Templates folder…", "Create Components folder…") are removed, which also removes the known 400 (root created without owners).
- [x] Inside Public, "New folder", "New diagram", "New component" and "Import" appear only for an administrator session; everyone else sees the content and the Publish to Public action from phase C.
- [x] Check: e2e `check`s: administrator creates a folder under Public/Diagrams; a non-administrator sees no create action there and a direct API call is refused with 403; both see the five fixed children.

### Task B5: Tests and docs

- [x] Update the existing e2e sidebar check (around line 582) and the Templates-root creation (around line 2370, now uses Public/Templates by slot); add the checks named above; update the documentation page that describes the sidebar (find it with `grep -rl "Shared with me" docs/`).
- [x] Gate: `pnpm check`, render tests, managed e2e browser run, `pnpm build:managed`. (Run 2026-10-11 on `wp/areas`: `pnpm check` exit 0, 3228 pass, 0 fail, 2 skipped, render tests included; `node scripts/test-managed-db.mjs` 375 pass, 0 fail; `pnpm build:managed`, `pnpm image:managed` and `pnpm smoke:managed` green; `pnpm planning:check` and `pnpm format:check` pass. Managed e2e browser run: the last three runs of `node scripts/tests/managed-e2e-browser.mjs` passed every phase B check and stopped at step 11 (version history, untouched by phase B) when a history listing answered a bare 500 while another session's checks held the load average at 48 to 100; a copy of the walk that differs only in import paths and in dumping the server output passed 311 of 311 checks with no server errors. The owner accepted this result on 2026-10-11 without another run; the analysis is in the DG-127 log. After main was merged in on 2026-10-11 the gate ran again on the merged tree: `pnpm check` 3319 pass, 0 fail, 2 skipped; database suites 407 pass; build, image and smoke green; the managed e2e browser run passed 386 of 386 checks; planning and format checks pass. After main's layout work and its content-engine build fix were merged in, the final gate passed: `pnpm check` 3567 pass, 0 fail, 2 skipped; database suites 408 pass; build, image and smoke green; the managed e2e browser run passed 402 of 402 checks on a rerun (the first run stopped once at main's component replacement review under a load average of 41; see the DG-127 log); planning and format checks pass.)

## Phase C — DG-128: propose a new document into a Public folder

### Task C1: Migration 021 and schema version 21

**Files:** create `server/managed/migrations/021-folder-proposals.sql`; `server/managed/schema-version.mjs`; migration tests.

- [x] `proposals.target_document_id` becomes nullable; add `proposals.target_folder_id uuid REFERENCES folders(id)`; `CHECK ((target_document_id IS NULL) <> (target_folder_id IS NULL))`; the composite foreign key to `revisions` stays (it is not checked when `target_document_id` is null); for a folder-targeted proposal the submitted revision's `review_target_id` is the submitted document itself.
- [x] Check: migration suite; existing proposal rows untouched.

### Task C2: Contract

**Files:** `schema/managed-api.v1.json` (`CreateProposal`, `Proposal`), `docs/managed-platform-contract.md`, contract tests.

- [x] `CreateProposal` takes exactly one of `targetDocumentId` or `targetFolderId`; `Proposal` exposes `targetFolderId` and, after approval, `createdDocumentId`.
- [x] Check: contract tests for both shapes and the exactly-one rule.

### Task C3: Review services

**Files:** `server/managed/review-services.mjs`, `server/managed/policy.mjs` (`reviewer`), `server/managed/repositories/` (proposals, documents), `server/managed/content-services.mjs` (shared create path reused).

- [x] Submit: the submitter must read the target folder; the submitted document must be their own (Personal or private copy); kind rules: `catalog-entry` only into Public/Catalog (phase D), others into any Public folder that is not Catalog; an open proposal per (submitted document, target folder) at a time.
- [x] Reviewer of a folder-targeted proposal = folder-owner of the target folder (administrators for Public through task A2); self-approval allowed as for every proposal.
- [x] Approve: in the decision transaction create the shared document in the target folder (owner = the approving administrator, so later changes still need administrator approval; title from the submitted revision), its revision 1 with the submitted bytes, publication 1, and `origin { sourceDocumentId, revisionId }`; record `createdDocumentId` on the proposal; link the submitted personal document to the created Public document so a later change proposal from the same personal document targets it (new nullable `documents.published_as` column in migration 021, written once).
- [x] Reject, request changes and withdraw work unchanged; a stale target (folder deleted, slot missing) refuses with `invalid-input` and a clear detail.
- [x] Check: PostgreSQL suites for submit, approve (document, publication and lineage appear atomically), reject, non-owner cannot approve, kind rule, and that the submitter's personal document is unchanged.

### Task C4: Browser

**Files:** `src/managed/document-chrome.tsx` (menu), create `src/managed/publish-to-public.tsx` (folder picker over the Public children of a matching kind, reusing the move dialog's folder list), `src/managed/proposals.tsx`, `src/managed/reviews-view.tsx`, `src/managed/proposal-reconcile.tsx` (no reconcile for a new document).

- [x] "Publish to Public…" on a Personal document chooses the Public folder and submits; Review lists folder targets with the destination path; approval opens the created Public document.
- [x] Check: e2e `check`s: a non-administrator proposes a Personal diagram into Public/Diagrams, an administrator approves, the document appears under Public/Diagrams with publication 1, the Personal original is unchanged, a second proposal from the same original targets the Public document.

### Task C5: MCP

**Files:** `server/managed/mcp/tools.mjs` (proposal tools and hints), `docs/managed-mcp.md`.

- [x] Proposal tools accept `targetFolderId`; `workspace_tree` marks Public folders a person may propose into.
- [x] Check: tool tests for both target shapes.

### Task C6: Gate

- [x] `pnpm check`, database suites, managed e2e browser run, `pnpm build:managed`. Clone (Make a copy into Personal) already exists from DG-109 step 1 and is checked once more for a Public document.

## Phase D — DG-129: catalog as governed documents

### Task D1: Personal/Catalog and unregistered personal entries

**Files:** migration `022-personal-catalog.sql` (adds `personal-catalog` to the slot check; schema version 22), `server/managed/area-services.mjs`, `server/managed/content-services.mjs` (registration only for documents inside Public/Catalog), `server/managed/review-services.mjs` (registration at approval into Public/Catalog, refusal `catalog-slot-taken`), `src/managed/copy-document.ts`.

- [ ] A catalog-entry created or copied anywhere in a Personal tree claims no tenant-wide (role, vendor) slot; approval into Public/Catalog registers the slot or refuses with a clear reason.
- [ ] Check: PostgreSQL suites: two people create entries for the same role and vendor privately; only the approved one registers; the second approval is refused.

### Task D2: Public catalog projection

**Files:** `server/managed/repositories/hosted-catalog.mjs`, `server/managed/catalog-services.mjs`, `server/managed/hosted-catalog-provider.mjs`, `docs/` catalog page for hosted mode (find it with `grep -rl "hosted catalog" docs/`).

- [ ] Publishing a document in Public/Catalog (approval or administrator direct write) refreshes the matching `hosted_catalog_sources` row in the same transaction; the administrator write APIs under `/api/catalog/*` write catalog-entry documents in Public/Catalog instead of bare table rows, so the tables become derived.
- [ ] Check: suite proving the projection equals the published entries after approve, update and delete-to-trash.

### Task D3: Per-person catalog view

**Files:** `server/catalog-core.mjs` (pure merge), `server/managed/hosted-catalog-provider.mjs`, `server/managed/composition.mjs` (`currentCatalog` per request), `src/catalog/*` (scope switch "Public" and "Mine", "Clone to Personal" on a Public entry, entry editor creating in Personal/Catalog), `src/managed/library-collections.ts` (`catalogMenuOffered`).

- [ ] Catalog browse, search and documentation show the Public catalog plus the entries the caller may read; nothing unreadable leaks; results are cached per set of revision ids.
- [ ] Check: suite with two people and one shared folder; e2e: clone a Public entry, edit it, propose it into Public/Catalog, approve, see the projection update.

### Task D4: MCP catalog tools

- [ ] `catalog_search`, `catalog_get`, `catalog_missing` use the per-person view; `catalog_update` becomes "write inside Public/Catalog as administrator"; DG-112 step 2 wording follows.

### Task D5: Gate

- [ ] `pnpm check`, database suites, managed e2e browser run, `pnpm build:managed`, docs updated.

## Docker Desktop upgrade runbook (phase A, task A7)

Context: the stack runs as Compose project `atlas-local` from this checkout on port 127.0.0.1:8080 with PostgreSQL 16 (database `atlas`, roles `atlas_migrator`, `atlas_runtime`, `atlas_backup`). The in-app updater refuses releases that change the schema version (DG-105), so this is a manual, operator-run upgrade. Never `docker compose down -v` the live project. The executable version of this runbook, with the exact commands, is the section "Upgrading a release that changes the schema" in `docs/local-operations.md`; where the two differ, the docs win. Readiness (`/health/ready`) carries no schema version: it answers `ready` only when the database is at the version the runtime requires, so the version itself is read with psql (`select max(version) from schema_migrations`).

1. Confirm state. `docker compose -p atlas-local ps` shows db, atlas and operations healthy; `curl -s http://127.0.0.1:8080/health/ready` answers `ready`; `schema_migrations` reports 18 (psql through `docker compose -p atlas-local exec -T db`); `select state, folder_ids from starter_content` answers no row on this stack (seeded 2026-10-06, before the marker existed), which is what the start's legacy record expects. Read on 2026-10-11: schema 18, 22 folders, 36 documents, the roots Components, Examples, Templates and Personal owned by the local owner alone, no marker row.
2. Back up. From the db container's superuser (confirm its name in the `db` service of `compose.yaml` before running):

   ```sh
   mkdir -p ~/atlas-backups
   docker compose -p atlas-local exec -T db pg_dump -U postgres -Fc atlas > ~/atlas-backups/atlas-before-019-$(date +%Y%m%d-%H%M).dump
   ```

   Verify the file is not empty and `pg_restore --list` on it names the `folders`, `documents` and `starter_content` tables.
3. Rehearse on a scratch stack. Start a second Compose project (`-p atlas-rehearsal`, fresh volumes, a different host port), restore the dump into it with `pg_restore` as the migrator-owned roles the db-grants job expects, build and start the new release there, and check: `schema_migrations` reports 19 and readiness answers `ready`; `GET /api/v1/public` lists the five fixed children and the three starter folders keep their ids under Public; the `atlas` log shows one `starter-marker-recorded` line with the groups `components`, `examples`, `templates`, then `public-area-ready` with `"created":true`, then `starter-seed-skipped`; `starter_content` has one complete row naming the three ids from step 1; a personal diagram opens (the sidebar order itself is phase B). Remove the rehearsal project afterwards (`down -v` is fine there).
4. Upgrade in place. In the checkout at the merged release: build the images sequentially as `docs/local-operations.md` describes (`docker compose build runtime-image`, `ops-image`, `secrets`, `atlas`, `operations`), then `docker compose up -d`. The jobs run roles, migration 019 and grants; `atlas` starts, runs `ensurePublicArea` as the local owner and the starter seed.
5. Verify. `schema_migrations` reports 19 and readiness answers `ready`; the owner's existing documents stay where they were (phase A moves no personal document) and open; `docker compose -p atlas-local logs atlas` shows `starter-marker-recorded`, then `public-area-ready` with `"created":true`, then `starter-seed-skipped`, and no error; `starter_content` has one complete row with the three ids; the adoptions are `folder.area.adopt` audit rows and the grant changes `admin.starter-content.record` rows.
6. Rollback (only if step 5 fails). Stop `atlas`, restore the dump from step 2 into a fresh database volume following the rehearsal procedure, and start the previous image. Record the failure in the item log before anything else.

## Verification matrix

| Change | Check |
| --- | --- |
| Migrations 019, 021, 022 | migration and checksum suites in `node scripts/test-managed-db.mjs`; negative database tests for guards |
| Policy | policy unit tests; PostgreSQL negative suites (non-admin writes in Public, admin reads in Personal, reader writes anywhere) |
| Contract | contract tests for `PublicArea`, `Folder.slot`, `CreateProposal`, `Proposal` |
| Services | PostgreSQL suites named per task; idempotence of `ensurePublicArea` and `ensurePersonalArea` |
| Browser | `scripts/tests/managed-ui-render.test.mjs`; `scripts/tests/managed-e2e-browser.mjs` with one `check` per new behaviour |
| Image | `pnpm build:managed`, `pnpm image:managed`, `pnpm smoke:managed` per phase |
| Whole repository | `pnpm check` per phase; `pnpm planning:check` after every planning edit |
| Deployment | runbook steps 1-5 with the readiness JSON and a sidebar screenshot in the DG-126 log |

## Assumptions and stop conditions

- Assumed: the Public root's recorded owner is the administrator who created it (local owner on Docker Desktop, the clicking administrator on Azure); every administrator manages it through policy. Stop and ask if the owner wants a different recorded owner.
- Assumed: a document approved into Public is owned by the approving administrator. Stop and ask if the submitter should own it instead (that would let a non-administrator self-approve later changes to Public content).
- Assumed: Personal gets a permanent Catalog folder in phase D, matching Diagrams and Components. Stop and ask if the owner prefers a Catalog folder that appears only when the person first creates an entry.
- Assumed: a `catalog-entry` can only be proposed into Public/Catalog, every other kind into any Public folder except Catalog; Templates and Examples stay diagram folders (there is no template kind on the server).
- Stop if the rehearsal restore (runbook step 3) fails for any reason; the live stack is not touched until a restore from the backup has been proven.
- Stop if any existing Azure deployment appears (none exists on 2026-10-10): its upgrade path is the administrator's "Add starter content" action, which needs an owner decision on who clicks it.
- Phase D changes the meaning of the administrator catalog write APIs (DG-108); the exact mapping is settled in task D2 with the owner before code is written.

## Order and gating

A (DG-126) before B (DG-127): the browser needs slots. B before C (DG-128): the Publish to Public action needs the Public navigation. C before D (DG-129): the catalog publishes through folder-targeted proposals. The Docker Desktop upgrade (A7) runs after A is merged; later phases re-run runbook steps 1, 2, 4 and 5 for their migrations. Each phase ends with `pnpm check`, its suites and the e2e run, and each item is retired with `/complete-roadmap --no-task-board` into DC-08.

## Citations

- Sidebar and collections: `src/shell/rail-nav.tsx`, `src/home/browser-navigation.tsx`, `src/managed/navigation.tsx`, `src/managed/library-collections.ts`, `src/home/landing-recents.ts`, `src/managed/areas.ts`, `src/managed/create-target.ts`.
- Server: `server/managed/policy.mjs`, `server/managed/folder-services.mjs`, `server/managed/read-services.mjs`, `server/managed/review-services.mjs`, `server/managed/content-services.mjs`, `server/managed/move-services.mjs`, `server/managed/starter-seed.mjs`, `server/managed/starter-content-services.mjs`, `server/managed/catalog-services.mjs`, `server/managed/schema-version.mjs`, `server/managed/migrations/001-foundation.sql`, `005-*.sql`, `008-personal-areas.sql`, `018-starter-content.sql`.
- Contract and docs: `schema/managed-api.v1.json`, `docs/managed-platform-contract.md`, `docs/managed-policy.md`, `docs/managed-deployment.md`, `docs/local-operations.md`.
- Deployment: `compose.yaml`, `infra/local/start-local.mjs`, `infra/local/init-secrets.sh`.
- Owner decisions of 2026-10-10 in this conversation; starter content decisions in [DG-109](/Roadmap/completed/DG-109-hosted-copies-and-starter-content/item.md).
