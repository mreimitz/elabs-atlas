---
type: "Roadmap Item"
title: "Retire local file mode and guard hosted parity"
description: "Atlas has one runtime: developers and the owner run the hosted server locally with test sign-in; the file-based local mode, its separate screens and local-only APIs are removed; CI builds and drives the hosted UI on every push so no feature can work in one place and not the other."
tags: ["roadmap", "DG-113"]
timestamp: "2026-11-24T17:02:57Z"
status: "active"
depends_on: ["DG-109", "DG-110", "DG-111", "DG-112"]
effort: "L (estimate; revalidate before implementation)"
milestone: "M3b"
priority: "P0"
release: "internal-v1"
mcp: "n/a: removes local-mode code; the hosted MCP endpoint is unchanged"
---

# Retire local file mode and guard hosted parity

## Goal

Atlas has one runtime: developers and the owner run the hosted server locally with test sign-in; the file-based local mode, its separate screens and local-only APIs are removed; CI builds and drives the hosted UI on every push so no feature can work in one place and not the other.

## Why it matters

Owner decision 2026-10-10. Two runtimes let about 7,000 lines of hosted screens drift from local ones unseen: 311 of 339 shared-UI commits since 2026-10-03 never touched hosted code, CI never built or opened the hosted UI, and the owner's debug run showed local mode only (switched to hosted on 2026-10-10).

## Owner decision (2026-10-10)

Drop the file-based local mode rather than keep two runtimes in step. This reverses PRODUCT.md policy N2 ("pnpm dev and the local smoke remain supported") and release gate 8; the policy text changes in this item, not before.

## Steps and checks

1. Guard first, now: CI builds the managed bundle and runs the managed e2e browser flow against a disposable PostgreSQL on every push; a checked-in rule (scoped to `src/`) forbids new local-only UI. Check: a deliberately hidden hosted feature fails CI.
2. Fold the duplicated screens into one: hosted sidebar (`src/managed/navigation.tsx`) and local tree (`src/shell/workspace-tree.tsx`), hosted and local Home, File menus, recents, tabs persistence, search, cover compile. Keep the hosted behaviour, drop the local one. Check: render tests; no `version === 2` branch left in shared UI except capability checks.
3. Remove local-only runtime: `server/*.mjs` localhost middleware, local MCP, the session v1 path, the local share link, workspace file APIs and their client, and the local browser scripts that only test them (port the flows that still matter to the hosted e2e). `pnpm dev` runs the hosted dev server. Check: `pnpm check`; the hosted e2e suite covers every flow `docs/testing.md` lists.
4. Moved from DG-112 step 4: switch the project's MCP client config (`.mcp.json`) and the diagram-authoring skill (`.claude/skills/atlas-diagram`) to the hosted endpoint with a personal API key, and check the skill's flow against `pnpm dev:managed`.
5. Update PRODUCT.md, README.md, `.claude/CLAUDE.md`, rules, docs and the Codex pointer for one runtime; decide where `workspace/` examples live (release content seeded by DG-109).

## Acceptance

- One runtime; the debug run, `pnpm dev`, Docker Desktop and Azure show the same screens.
- CI fails when a UI feature works in one place and not another.
- `pnpm check` and the hosted e2e suite pass in CI.

## Prerequisites and stop conditions

- DG-109, DG-110, DG-111 and DG-112 delivered; nothing local-only may be removed before its hosted replacement exists.
- Step 1 does not wait for the others.
- Running Atlas locally then always needs Docker for PostgreSQL; stop and ask if an offline, Docker-free mode is still required.

## Amendment (2026-10-10): Personal, Shared and Public areas

Per the [areas plan](../plans/2026-10-10-personal-shared-public-areas-plan.md): [DG-127](../completed/DG-127-sidebar-personal-shared-public/item.md) makes the hosted sidebar the one navigation (Home, search, Personal, Shared, Public, then Review and Trash above the account footer; no Recent), so step 2 only removes the local tree and local Home and keeps that order. Step 4 is answered: the workspace examples live in Public/Examples, seeded by DG-109.

## Owner decisions (2026-10-11)

After trying the hosted version ("works!"): Docker is always required to run Atlas locally; no Docker-free offline mode is kept. The switch-over lands first: `pnpm dev` starts hosted Atlas, the project's MCP config and the `atlas-diagram` skill use the hosted endpoint with a personal API key, and policy, instructions and docs describe one runtime (steps 4 and 5). Removing the local code and porting or deleting its browser tests (steps 2 and 3) follows as one change after [DG-127](../completed/DG-127-sidebar-personal-shared-public/item.md) has made the hosted sidebar the one navigation; until then the local mode stays reachable as `pnpm dev:local`.

## Owner decision (2026-11-24): switch the entry off first

The order of steps 2 and 3 changes. Step 2 cannot start while the local mode still starts, because deleting the local tree or local Home would leave it without navigation. So slice 4 switches the entry off first: the `pnpm dev:local` script is removed, the app refuses a version 1 (local mode) session with the sign-in screen and a notice that the local mode was removed, and every doc and rule stops telling people to run it. Later slices then delete the dead local screens (the local tree and local Home among them), `/api/workspace` and its client, and the local browser scripts in `tests/`, porting a flow that still matters to the hosted proof.

Still open after slice 4 (2026-11-24, paused for the weekly budget): deleting the dead local screens (the local tree, local Home and the other duplicated screens of step 2), the session v1 type and its local UI wording, `/api/workspace` with its client and the `server/*.mjs` localhost middleware, and the local browser scripts in `tests/` (porting a flow that still matters to the hosted proof); then `pnpm check` and the hosted e2e suite as step 3 requires.

## Milestones

- [x] CI builds the hosted bundle and runs the hosted browser flow on every push
- [x] Product policy, instructions and docs describe one hosted runtime
- [ ] Local-only screens, adapters, APIs and local MCP removed; duplicated hosted screens folded into one

## Linked research

- [RS-07](/Research/RS-07-hosted-platform-architecture/topic.md)
