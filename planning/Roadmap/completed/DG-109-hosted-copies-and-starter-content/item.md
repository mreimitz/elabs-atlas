---
type: "Roadmap Item"
title: "Hosted copies and starter content on every server"
description: "Every hosted Atlas server, Azure included, lets a person make a private copy of any published document they can read, with no per-person limit, and starts with the same Examples, Templates and Components folders as the Docker Desktop stack, so templates are usable everywhere."
tags: ["roadmap", "DG-109"]
timestamp: "2026-10-11T20:10:51Z"
status: "done"
depends_on: []
effort: "M (estimate; revalidate before implementation)"
milestone: "M3b"
priority: "P0"
release: "internal-v1"
---

# Hosted copies and starter content on every server

## Goal

Every hosted Atlas server, Azure included, lets a person make a private copy of any published document they can read, with no per-person limit, and starts with the same Examples, Templates and Components folders as the Docker Desktop stack, so templates are usable everywhere.

## Why it matters

Owner decisions 2026-10-10: no copy limit, and the same starter content on every hosted server. Today Azure offers Make a copy and then fails, and has no templates, which blocks retiring local file mode.

## Owner decisions (2026-10-10)

- G-CAPACITY copy part: **no per-person copy limit** on any hosted server (Business Owner; Technical Owner co-sign-off not recorded). Storage growth is watched by operations, not blocked.
- Every hosted server, Azure included, gets the same starter Examples, Templates and Components as the Docker Desktop stack; edits made afterwards are never overwritten.
- File-based local mode is being retired (DG-113); hosted is the one product.
- Second round: on a new Azure server the **first Atlas administrator adds the starter content with one click** on Home (folders owned by them, starters published with their own approval, so the history is truthful). Everyone reads the starter folders through a new built-in access entry, **"everyone signed in to Atlas"** (sign-in already admits only approved employees; no extra Entra permission). Declined: silent seeding at first administrator sign-in, and a non-person system owner.

## Steps and checks

1. Copies: map `CreateCopy.destinationFolderId` in `copyAdapter` (`server/managed/routes/copies.mjs`), add `copyRoutes` to `server/managed/routes/index.mjs`, compose `dependencies.copies`, mark `createPrivateCopy` implemented in `schema/managed-api.v1.json`, record the G-CAPACITY copy decision in `docs/managed-platform-contract.md`, and drop the local-stack-only mount in `infra/local/start-local.mjs`. Check: contract and route tests pass; no test still expects copies to be unmounted; `docs/managed-server.md` copy text updated.
2. Starter content: carry the `workspace/examples/`, `workspace/templates/` and `workspace/components/` YAML into the runtime image as release content (not only `infra/local/seed/`) and run the idempotent seed (today `infra/local/seed-local.mjs`) from the managed startup for every deployment. Check: the seed suite of `node scripts/test-managed-db.mjs` passes on a disposable database; a second start changes nothing; an edited seeded document survives a restart.
2b. Azure starter content (owner decisions, second round): (a) a built-in grant principal "everyone signed in to Atlas" in policy, contract and folder-access UI, enforced in the server like any grant and never an anonymous bypass; (b) an administrator-only "Add starter content" action on hosted Home when the starter folders are absent, running the shared seed as that administrator and granting read to everyone signed in; a lasting database-backed completion marker. Check: PostgreSQL suites for the new principal (a signed-in non-member reads, an anonymous request does not, revocation still applies) and for the one-click seed; the Docker Desktop stack keeps seeding at start.
3. Templates: a template opens read-only with **Use template**, which makes a private copy in Personal and opens it. Check: the managed e2e browser run covers it; the copy keeps the template text byte for byte.

## Acceptance

- On a plain managed image (no local layer), Make a copy on a published document creates a private copy and opens it; no "Copying is not available" message remains.
- A fresh database shows Examples, Templates and Components folders readable by every signed-in person.
- `pnpm check`, `pnpm build:managed`, the database suites and the managed e2e browser run pass.

## Prerequisites and stop conditions

- Stop and ask the owner if seeded folders on Azure need an owner or reader group that the identity configuration cannot name (G-IDENTITY): who owns the starter folders, and which group may read them, must not be invented.
- Content that references catalog parts the release catalog lacks stays a private draft, as the import rules already require.

## Amendment (2026-10-10): Personal, Shared and Public areas

Owner decisions of 2026-10-10 (recorded in the [areas plan](../../plans/2026-10-10-personal-shared-public-areas-plan.md), delivered by [DG-126](../DG-126-public-area-personal-folders/item.md)): the starter Examples, Templates and Components stop being three top-level roots and become the fixed children of the Public area. DG-126 moves the folders this seed recorded in `starter_content.folder_ids` under Public, ids unchanged, so `folders()` keeps resolving them; on a new server the seed creates straight into Public/Examples, Public/Templates and Public/Components, found by slot. The Azure "Add starter content" action first sets up the Public area as the clicking administrator. Use template (step 3) copies into Personal/Diagrams. The acceptance line "a fresh database shows Examples, Templates and Components folders readable by every signed-in person" now means those folders under Public.

## Milestones

- [x] Copy route mounted on every hosted server, destination folder honoured, contract marked implemented
- [x] Starter Examples, Templates and Components seeded on first start of every hosted server, never overwriting edits
- [x] Use a template creates a private copy and opens it

## Linked research

- [RS-07](/Research/RS-07-hosted-platform-architecture/topic.md)
