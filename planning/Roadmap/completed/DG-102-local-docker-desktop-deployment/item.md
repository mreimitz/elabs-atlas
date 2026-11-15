---
type: "Roadmap Item"
title: "Local Docker Desktop deployment of hosted Atlas without sign-in"
description: "One docker compose command runs the hosted Atlas on a developer's own computer the way Azure runs it (PostgreSQL 16 over verified TLS, the atlas-ops database-roles, migration and grants jobs, the unchanged runtime image plus a thin local layer), signed in automatically as a single local owner with administrator rights, reachable only on localhost."
tags: ["roadmap", "DG-102"]
timestamp: "2026-10-10T11:40:44Z"
status: "done"
---

# Local Docker Desktop deployment of hosted Atlas without sign-in

## Goal

One docker compose command runs the hosted Atlas on a developer's own computer the way Azure runs it (PostgreSQL 16 over verified TLS, the atlas-ops database-roles, migration and grants jobs, the unchanged runtime image plus a thin local layer), signed in automatically as a single local owner with administrator rights, reachable only on localhost.

## Why it matters

Lets the owner use and try the hosted platform locally without Entra, Azure or a login, and exercises the same images, database accounts, grants and migrations as Azure so deployment problems show up before the first Azure run.

## Milestones

- [x] Development identity provider gains a single-user automatic sign-in mode and a guarded container allowance (loopback origin, explicit flag, never production), with unit tests
- [x] Local layer image and entry point: Azure runtime image plus the development identity provider; page loads without a valid session sign in automatically
- [x] compose.yaml with secrets/certificate init, TLS-only PostgreSQL, db-roles-init, migrate, db-grants and the app published on 127.0.0.1 only
- [x] Real Docker Desktop run: all setup steps succeed, readiness ready, automatic sign-in, writes persist across restart, second up is idempotent; README and managed-server docs updated

## Owner decisions (2026-10-06)

- No sign-in at all: Atlas opens directly as one local owner with administrator rights.
- Reachable only from this computer (published on 127.0.0.1).
- Database setup as on Azure: separate least-privilege accounts, verified TLS, and the same one-off roles, migration and grants steps.
- The development identity provider may answer inside a container when the local image switches it on and the public origin is loopback; loopback-only exposure then rests on the compose port binding (chosen over a forwarding sidecar).
- Starts empty (no example content); no nightly git backup; no first-administrator bootstrap job.

## Owner decisions that change this item (2026-10-06, after implementation)

- A fresh deployment must contain the catalog and the workspace examples, starters, templates and components. Hosted Atlas has no catalog or starters at all today (also on Azure); the owner chose to build them into hosted Atlas (stored in the database, served by the server) rather than a local-only shortcut.
- Settings must offer a check for a newer release and, after the owner approves, download it and update the containers.
- Settings must configure the git backup: the owner creates a GitHub secret (token) and enters it in the local Atlas to back up into a private repository.
- These are new scope beyond this item's acceptance and are to be planned as their own roadmap items; "starts empty" and "no nightly git backup" above describe what this item delivered.

## Design

Services in a root `compose.yaml` (project `atlas-local`), each started only after the previous one completed successfully:

1. `secrets`: one-off, `postgres:16` image as root. On first run writes into the volume `atlas-local-secrets` the PostgreSQL administrator password, the three role passwords, the cursor keyring, the API key pepper, a local CA and a server certificate for the host `db`, and one environment file per consumer. Never regenerates an existing file (a new pepper would invalidate every API key).
2. `db`: `postgres:16` with `ssl=on`, an `hba_file` that accepts network connections only over `hostssl`, data in the volume `atlas-local-pgdata`, no published port.
3. `db-roles-init`, `migrate`, `db-grants`: the atlas-ops image (main Dockerfile, target `ops`) with the Azure jobs' commands; TLS verified against the local CA (`ATLAS_DB_ADMIN_CA`, `ATLAS_MIGRATION_DATABASE_CA`).
4. `atlas`: the runtime image (main Dockerfile, default target) plus a local layer (`infra/local/Dockerfile`); connects as `atlas_runtime` with `ATLAS_DATABASE_TLS=verify` and the local CA in `NODE_EXTRA_CA_CERTS`; published on `127.0.0.1:${ATLAS_LOCAL_PORT:-8080}`; read-only root filesystem, all capabilities dropped, `no-new-privileges`; hosted MCP on.

The local layer adds `server/managed/dev-identity.mjs` and `infra/local/start-local.mjs` to the runtime image and sets `NODE_ENV=development` and the development identity flags. The entry point loads the production configuration, composes the real managed services with the development identity provider through `seams.identityProvider`, answers the sign-in requests before the managed routes, and redirects a page load without a valid session to sign-in. The production Dockerfile, its runtime stage and the runtime allowlist do not change; if compose cannot build the local layer on top of the runtime image, a `local` stage before `runtime` in the main Dockerfile is the fallback.

Changes to the development identity provider:

- Single-user automatic sign-in: with exactly one user and the automatic option, `GET /api/auth/login` records the real attempt, authorizes that user and redirects to the real callback. Sessions, CSRF, cookies and eligibility checks stay the shared code.
- A "Local owner" user in the development administrator group, also the readiness probe user.
- Container allowance: a non-loopback listen host only with an explicit container flag and a loopback public origin. `NODE_ENV=production` stays refused and sign-in still requires the configured Host.
- Still listed in `DEVELOPMENT_ONLY_MODULES`, never staged into the runtime image.

## Acceptance

- `docker compose up -d --build` on Docker Desktop completes every setup step and `/health/ready` answers `{"status":"ready","mode":"managed","mcp":"enabled"}`.
- Opening `http://localhost:8080/` in Chrome lands in Atlas signed in as the local owner, without a sign-in page; administrator settings are visible.
- A folder and diagram created through the app survive `docker compose restart` and `down`/`up` without `-v`; a second `up` changes nothing and reports success.
- The app port is bound to 127.0.0.1 only; PostgreSQL publishes no port and refuses non-TLS network connections.
- The provider refuses the container allowance without its flag, with a non-loopback origin, and under `NODE_ENV=production`; automatic mode refuses more than one user. `pnpm check` passes; the runtime image smoke is unchanged.

## Known limits

- Chrome or Edge only: Safari drops secure cookies on `http://localhost`.
- Anyone who can reach this computer's localhost has full access; there is no per-person control.
- No backup beyond the Docker volume; `docker compose down -v` deletes all data.

## Linked research

- [RS-07](/Research/RS-07-hosted-platform-architecture/topic.md)
