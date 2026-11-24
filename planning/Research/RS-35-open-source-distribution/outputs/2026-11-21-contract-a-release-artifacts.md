---
type: "Research Output"
title: "Contract draft A: release artifacts"
description: "Proposal, not a current contract: the four published images, their tags and channels, what the builder image contains, the labels every image carries, the upgrade guarantee, what a release note must state, and a release path that works with and without GitHub Actions."
tags: ["research", "output", "RS-35"]
timestamp: "2026-11-25T01:00:00Z"
status: "review"
---

# Contract draft A: release artifacts

Status: proposal for owner review. Nothing here is in `docs/` or `schema/`, and no release follows it yet. Fixtures: `scripts/tests/fixtures/release-artifact/`.

Update 2026-11-25: DG-389 made the parts it builds current: A2 versions and the build name, A4 labels on atlas, atlas-ops and atlas-render, the manifest schema (now `schema/release-manifest.v1.json`, with `atlas-builder` optional and a build pattern without leading zeros) and the A6 note, documented in `docs/release-artifacts.md`. The builder image (A3) stays planned under DG-390; push, tags and channels under DG-391.

## Where Atlas is today

- One release path: the registry task (`infra/azure/release-task.yaml`) builds `atlas` and `atlas-ops`, tagged with the registry run ID, and deploys by digest. The GitHub Actions path (`release.yml`) is disabled and tags by `vX.Y.Z` and commit.
- The release name is a date name (`1.<yymmdd>.<hhmmss>`), set as `ATLAS_RELEASE_VERSION` on the running app, shown in Settings, About. `package.json` says `0.1.0` and nothing reads it.
- No image carries a label. The pack is compiled in, chosen by the build argument `ATLAS_PACK`.
- The render service has its own `render-service/Dockerfile`; the build scripts never push it.

## The contract

### A1. Images

| Image           | Purpose                                                                                           | Built from                              | Runs as  |
| --------------- | ------------------------------------------------------------------------------------------------- | --------------------------------------- | -------- |
| `atlas`         | The hosted server with the neutral pack. Runnable as is.                                          | `Dockerfile`, runtime stage             | `node`   |
| `atlas-ops`     | Operations commands: migrate, backup, restore, export, starter content.                           | `Dockerfile`, ops stage                 | `node`   |
| `atlas-render`  | The render service (documents and images through a browser).                                      | `render-service/Dockerfile`             | non-root |
| `atlas-builder` | Build tool for editions: the Atlas source, pinned dependencies and the `atlas` command. Never deployed. | `Dockerfile`, new `builder` stage | `node`   |

One registry namespace holds all four; the namespace is a release setting, not part of this contract. Every image is published for `linux/amd64` and `linux/arm64`.

### A2. Versions, tags and channels

- The version is semantic: `MAJOR.MINOR.PATCH`, starting at `1.0.0` at public launch (owner decision 7). The date name of today becomes build metadata: label `org.atlas.build` and the `build` field of `GET /api/version`.
- Tags per image:

| Tag                | Moves? | Meaning                                                     |
| ------------------ | ------ | ----------------------------------------------------------- |
| `1.4.2`            | never  | Exactly this release.                                       |
| `1.4`, `1`         | yes    | Newest stable release of that line.                         |
| `stable`           | yes    | Newest stable release.                                      |
| `1.5.0-rc.1`, `rc` | `rc` moves | A release candidate; `rc` is the newest one.            |
| `edge`             | yes    | Newest build of `main` that passed the proof runs.          |
| `sha-<12 hex>`     | never  | Exactly that commit (every `edge` build has one).           |

- A fixed tag is never pushed twice. Deployments pin a digest; the deploy kit resolves a tag to a digest before it rolls out.
- All four images of one release carry the same version and commit.

### A3. What `atlas-builder` contains

| Path or thing                         | Content                                                                                       |
| ------------------------------------- | --------------------------------------------------------------------------------------------- |
| `/app`                                | The repository files the release build reads (what the build stage copies today), including `pack/neutral/`. No `.git`, no `planning/`, no `docs/`, no tests of the core. |
| `/app/node_modules`                   | Dependencies installed with the frozen lockfile, development dependencies included.           |
| `/app/pack/<id>/`                     | Empty until an edition copies its pack there.                                                 |
| `atlas` on `PATH`                     | The edition command, see below.                                                               |
| `/app/test-kit/`                      | The pack test kit (contract B4).                                                              |
| Node and pnpm                         | Pinned by digest and by `packageManager`, as today.                                           |

The `atlas` command (a thin wrapper over existing scripts; exit 0 on success, 1 on a failed check, 2 on wrong usage):

| Command                 | Does                                                                                                         | Today's equivalent                                   |
| ----------------------- | ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------- |
| `atlas pack check`      | Validates `pack.json` against its contract and the declared Atlas range, then runs the pack's own checks.    | `loadOrganizationPack` plus `node scripts/pack-checks.mjs` |
| `atlas build`           | Builds the frontend and server for the pack and stages `/runtime` (and `/ops` with `--ops`).                 | `pnpm build:managed`, `build-managed.mjs --stage-runtime` |
| `atlas dev`             | Runs the hosted server with test sign-in against a PostgreSQL the caller provides (`ATLAS_DATABASE_URL`).    | `pnpm dev` without its own Docker control            |
| `atlas version`         | Prints version, commit and the pack contract range as JSON.                                                  | none                                                 |

The runtime base for editions is the same pinned Node image the core's runtime stage uses; the edition template names it by digest and `atlas version` prints that digest so the template can be checked against it.

### A4. Image labels

Every image carries:

| Label                                 | Value                                              |
| ------------------------------------- | -------------------------------------------------- |
| `org.opencontainers.image.version`    | The semantic version, or `0.0.0-edge.<sha>`.       |
| `org.opencontainers.image.revision`   | The full commit.                                   |
| `org.opencontainers.image.created`    | Build time, UTC.                                   |
| `org.opencontainers.image.source`     | The public repository URL.                         |
| `org.atlas.build`                     | The date name.                                     |
| `org.atlas.pack-contract`             | The accepted range, for example `1-2`.             |
| `org.atlas.schema`                    | The database schema version the code supports.     |
| `org.atlas.pack`                      | The compiled-in pack ID (`neutral` for `atlas`).   |

An edition image adds `org.atlas.edition` and `org.atlas.edition.version` (contract C).

### A5. Upgrade guarantee

1. Within one major version, a newer `atlas` runs against the database of any older release of that major after `atlas-ops migrate`; migrations only add.
2. The previous minor release keeps running against the migrated database (roll back the app, never the database). This is today's rule, "application rollback must never require a destructive database restore", stated as a promise.
3. A pack that declares a range containing the release builds without change. A pack contract is supported for at least one major version after its successor ships.
4. Environment keys are not renamed within a major version; a replaced key is read under both names and the old one logs a notice.
5. What is not promised: skipping a major version in one step, and downgrading across a migration that a release note marks "no rollback".

### A6. Release notes

Every release note has these fields, in this order; a release without them is not published:

| Field                 | Content                                                                 |
| --------------------- | ----------------------------------------------------------------------- |
| Version and build     | Semantic version, date name, commit.                                    |
| Migration             | `none`, or the schema versions added and whether the previous release still runs afterwards. |
| Contract changes      | Pack contract, hosted API, MCP contract, environment keys: `none` or the change and what the operator does. |
| Changes               | The user-facing notes as today (`RELEASE_NOTES`).                       |
| Image digests         | One line per image.                                                     |

`scripts/tests/fixtures/release-artifact/release-note.example.md` is a filled example; `release-manifest.example.json` is the machine-readable form the deploy kit and editions read.

### A7. Release path

The steps are plain commands; a workflow file only calls them.

| Step | Command (proposed script names)                    | Without GitHub Actions                              | With GitHub Actions                 |
| ---- | -------------------------------------------------- | --------------------------------------------------- | ----------------------------------- |
| 1    | Proof runs on merged `main`                        | The test supervisor, as today                       | The CI workflow                     |
| 2    | `node scripts/release/version.mjs`                 | Local                                               | Same script in the job              |
| 3    | `node scripts/release/build-images.mjs`            | Local `docker buildx`, or a registry build task     | Same script in the job              |
| 4    | `pnpm smoke:managed`, `smoke:ops`, `smoke:render`  | Local                                               | Same                                |
| 5    | `node scripts/release/push.mjs --channel <c>`      | Local `docker push` with a registry sign-in, or the registry task pushes | Same script with the workflow's registry token |
| 6    | `node scripts/release/manifest.mjs`                | Writes the release manifest and the note skeleton   | Same; the job attaches them to the release |

Until the repository is public (owner decision 9) only the left column exists.

## Options compared

**How an edition gets the core.**

| Option                                  | For                                                                    | Against                                                                 |
| --------------------------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| 1. Builder image (chosen, decision 1)   | No fork, no source checkout; spike S1 showed file-level parity.        | About 930 MB; every edition still runs the full 3-minute build.         |
| 2. Pack read at run time                | One image for everyone; an edition is a volume or a second small image. | The pack is compiled into the frontend today; a large change. Later.    |
| 3. Fork with `fork.json` (today)        | Works now; full freedom.                                               | Every edition tracks the source by merge; the cost the concept removes. |

**Version scheme.**

| Option                              | For                                             | Against                                            |
| ----------------------------------- | ----------------------------------------------- | -------------------------------------------------- |
| 1. Semantic versions (chosen, decision 7) | Carries the upgrade promise; packs can declare a range. | Someone must decide major, minor or patch at each release. |
| 2. Keep date names                  | No decision per release; sorts by time.         | Says nothing about compatibility.                  |

## Acceptance criteria

1. A build of `main` produces four images whose labels match A4; a test reads them with `docker image inspect` and fails on a missing label.
2. An edition built from `atlas-builder` and the same pack built in-tree from the same commit have identical runtime file trees (the S1 comparison, as a script).
3. `atlas pack check`, `atlas build` and `atlas version` run inside `atlas-builder` with no network and exit 0 for the `acme` reference pack.
4. Pushing an existing fixed tag is refused by the push script.
5. `GET /api/version` returns version, build and commit; Settings, About shows the version and the build date.
6. The release manifest validates against `release-manifest.schema.json` and names a digest for every image.
7. The whole path of A7, left column, runs on a machine with Docker and a registry sign-in and no GitHub token.
8. The previous minor release's smoke test passes against a database migrated by the new release.

## Open questions

1. Registry and namespace for the public images. Not decided; contract C and the deploy kit only need the name as a setting.
2. Who decides major, minor or patch: the release command from the "Contract changes" field, or the owner at release time?
3. Does `edge` publish before the repository is public, or only from launch?
4. Is `atlas-render` part of every release, or versioned on its own, since it changes rarely?
5. `linux/arm64`: required at launch or later? Today's builds are single-platform.
6. Should the builder also publish a slim variant without the development dependencies that only the core's tests need? Not measured.

# Citations

- Today's release path: `infra/azure/release-task.yaml`, `scripts/deploy/azure-release.sh`, `scripts/deploy/push-images.sh`, `.claude/commands/release.md`.
- Build and staged runtime: `Dockerfile`, `.dockerignore`, `scripts/build-managed.mjs`, `render-service/Dockerfile`.
- Version shown to people: `server/managed/config.mjs`, `server/managed/app.mjs` (`/api/version`), `src/settings/release-notes.ts`.
- Rollback rule: `.claude/rules/managed-server.md`, `docs/managed-storage.md`.
- Spike S1: `planning/Research/RS-35-open-source-distribution/outputs/2026-11-21-spike-s1-builder-parity.md`.
- Owner decisions 1, 7 and 9: `planning/Research/RS-35-open-source-distribution/topic.md`.
