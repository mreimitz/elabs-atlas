---
type: "Roadmap Item"
title: "Public area, fixed Personal folders and the in-place deployment upgrade"
description: "Every hosted server has one Public area owned by administrators with the fixed folders Diagrams, Components, Templates, Examples and Catalog, every person has permanent Diagrams and Components folders inside Personal, Shared lists only folders a person was invited to, and an existing deployment reaches this structure in place after a verified backup."
tags: ["roadmap", "DG-126"]
timestamp: "2026-10-11T20:10:50Z"
status: "done"
---

# Public area, fixed Personal folders and the in-place deployment upgrade

## Goal

Every hosted server has one Public area owned by administrators with the fixed folders Diagrams, Components, Templates, Examples and Catalog, every person has permanent Diagrams and Components folders inside Personal, Shared lists only folders a person was invited to, and an existing deployment reaches this structure in place after a verified backup.

## Why it matters

The sidebar today shows three unrelated top-level folders next to Personal and Shared, library kinds are guessed from folder names, and nothing stops a person from creating or renaming top-level content. The owner decided on 2026-10-10 that the product has three areas, Personal, Shared and Public, with Public modifiable only by administrators; the Docker Desktop deployment already holds data that must survive the change.

## Plan and dependencies

Phase A of the [areas plan](../../plans/2026-10-10-personal-shared-public-areas-plan.md). Depends on [DG-109](../DG-109-hosted-copies-and-starter-content/item.md) (the recorded starter folders move under Public) and on the retired DG-73 folder policy. The Docker Desktop backup, rehearsal and in-place upgrade runbook is part of this item. Server work: migration 019 (folder slots and guards), administrator-as-owner inside Public, `ensurePublicArea` and `ensurePersonalArea`, `GET /api/v1/public`, Shared without Public.

## Milestones

- [x] Migration and startup upgrade: one Public root per tenant with its five fixed children, marked by a slot the database guards (no rename, move, delete or second copy); the three starter roots move under Public and keep their ids
- [x] Administrators act as folder owners inside the Public tree (documented policy exception); everyone signed in reads it; nobody else can create, rename, move or delete there
- [x] Every Personal area gains permanent Diagrams and Components children at the next visit; root-level personal documents move into them by kind; people create any folder structure below (children built 2026-10-10; the move by kind built with DG-127 on 2026-10-11, see the log)
- [x] Shared lists only folders the person was invited to, never the Public tree or the own Personal area; GET /api/v1/public is in the contract with tests
- [x] Dropped by owner decision 2026-10-11 (Atlas is live on Azure): the in-place Docker Desktop upgrade after a pg_dump backup and a restore rehearsal. The runbook stays in docs/local-operations.md; the owner's Docker Desktop stack stays at schema 18.

## Log

- 2026-10-10: Phase A tasks A1 to A4 built on the `wp/areas` branch: migration 019 (`server/managed/migrations/019-areas.sql`, schema version 19), administrators as folder owners inside Public and nowhere else, `ensurePublicArea` with the adoption of the recorded starter folders, `ensurePersonalArea` with the fixed Diagrams and Components children, `GET /api/v1/public`, Shared without the Public root, the MCP `workspace_tree` with areas, and the local Docker start provisioning Public before the starter seed whatever the completion marker says. Docs written (A5): `docs/managed-policy.md` "Public area (DG-126)", `docs/managed-storage.md` "Areas (schema 19)", `docs/managed-platform-contract.md`, `docs/managed-server.md`, `docs/local-operations.md` "Upgrading a release that changes the schema". Open: root-level personal documents are not moved by kind (documented as such in `docs/managed-policy.md`), the A6 gate result is recorded in the plan, and the Docker Desktop upgrade (A7) has not run.
- 2026-10-11: Reading the owner's live Docker Desktop database read-only (schema 18, 22 folders, 36 documents) showed a stack seeded on 2026-10-06, before DG-109 added the `starter_content` marker: the file marker is complete, there is no marker row, and the roots Components, Examples and Templates carry only the owner's grant. `ensurePublicArea` adopts from the marker and requires the everyone-signed-in reader grant, so the upgrade would have left the three roots outside Public next to five empty fixed children. Added `recordLegacyRun` to `server/managed/starter-content-services.mjs` and its call in `infra/local/start-local.mjs` (file marker complete, no marker row): administrators only, the caller's own top-level starter folders by fixed name, one per group, each gaining the everyone-signed-in reader grant as an audited policy change, the marker claimed and completed with those ids, audit `admin.starter-content.record`, log `starter-marker-recorded`. Tests in `scripts/integration/local-seed.test.mjs` (mirrors the live stack) and `scripts/integration/managed-starter-content.test.mjs` (non-administrator refused, only own folders, once). Docs: runbook, `docs/managed-server.md`, `docs/managed-policy.md`, `docs/managed-platform-contract.md`. The e2e browser script needed two fixes for the new structure (sidebar expansion helper; the admin create under Public/Diagrams sends the owner and the folder-owner grant); one e2e run failed because files were edited while it ran, not a product failure, and the rerun passed with every check. Review follow-ups, not built: (1) adoption moves a legacy root with restricted descendants unchanged (none on the live stack); (2) the first `GET /api/v1/personal` of a visit during the read-only grace answers 503 because it provisions; (3) `folder.manage` on a fixed Personal child reaches the database guard (400) instead of a policy refusal. Gate run green the same day (`pnpm check`, the database suite, build, image, smoke, e2e 295 of 295; details in the plan's task A6). Owner decisions 2026-10-11: phase A committed on `wp/areas`; the Docker Desktop upgrade (A7) runs after phase B so the live stack never shows empty library rows.
- 2026-10-11: Owner decision on the open milestone (plan task A3, "Decide before phase B"): root-level Personal documents move. On the person's next visit, the documents at their Personal root move by kind, diagrams into Personal/Diagrams and components into Personal/Components, through the move service as that person and audited, with ids and links unchanged; catalog entries stay at the root until phase D. Built in phase B (DG-127) inside `ensurePersonalArea` (`server/managed/folder-services.mjs`); `docs/managed-policy.md` changes from "not implemented" to the shipped behaviour in the same change.
- 2026-10-11: Owner decision: the in-place Docker Desktop upgrade (plan task A7) is dropped because Atlas is live on Azure; the runbook stays in `docs/local-operations.md` for anyone who upgrades a desktop stack. The root-level move by kind is built and tested (`sortPersonalRoot`, `scripts/integration/managed-areas.test.mjs`). The item is retired with phases A to C.

## Linked research

- [RS-07](/Research/RS-07-hosted-platform-architecture/topic.md)
