# Release artifacts

Status: the release name, the release manifest and the release-note skeleton are written by scripts (DG-389). Image labels and the version route's `release` field are built by the other deliverables of the same item (DG-389), not by the scripts on this page. The builder image, the build, push and tag scripts, and the channels are **planned** and are listed under [Still planned](#still-planned). This page is the current form of contract A of the open-source distribution research (RS-35); it covers only what DG-389 builds.

## Images

| Image          | Purpose                                                                 | Built from                  |
| -------------- | ----------------------------------------------------------------------- | --------------------------- |
| `atlas`        | The hosted server with the neutral pack.                                | `Dockerfile`, runtime stage |
| `atlas-ops`    | Operations commands: migrate, backup, restore, export, starter content. | `Dockerfile`, ops stage     |
| `atlas-render` | The render service (documents and images through a browser).            | `render-service/Dockerfile` |

A fourth image, `atlas-builder`, is planned (DG-390). Every image of one release carries the same version and commit.

## Versions

`node scripts/release/version.mjs` names a release; `scripts/release/version.mjs` is the one source. The image build and `pnpm dev` take the release facts from it, and so does the manifest script; none computes a name itself. The running server's version route reports what the image or the deployment gives it: `ATLAS_VERSION`, `ATLAS_BUILD` and `ATLAS_COMMIT`, where the deploy-time `ATLAS_RELEASE_VERSION` and `ATLAS_RELEASE_COMMIT` win for the build and the commit.

- The version is semantic, `MAJOR.MINOR.PATCH`, read from `package.json` for the `stable` channel.
- Channels: `stable` is the plain version (`1.4.2`), `rc` adds `-rc.N` (`1.5.0-rc.1`, `--rc N` required), `edge` is `0.0.0-edge.<first 12 hex of the commit>`.
- The build is the date name `1.<UTC yymmdd>.<UTC hhmmss>` with each part read as a decimal number, so leading zeros drop: 5 January 2026 at 03:05:07 UTC is `1.260105.30507`. This is how `scripts/deploy/azure-release.sh` makes it; production compares release names as semantic versions and a leading zero is not one.
- The same call also reports the database schema version (the highest `server/managed/migrations/NNN-*.sql`), the pack contract range the build accepts, the pinned runtime base of the `Dockerfile` and the public source URL of the git remote.

The version script and the manifest script read the repository only. Neither contacts a registry.

## Image labels

Every image carries these labels. The values come from the release facts above.

| Label                               | Value                                                |
| ----------------------------------- | ---------------------------------------------------- |
| `org.opencontainers.image.version`  | The semantic version, or `0.0.0-edge.<12 hex>`.      |
| `org.opencontainers.image.revision` | The full commit.                                     |
| `org.opencontainers.image.created`  | Build time, UTC.                                     |
| `org.opencontainers.image.source`   | The public repository URL.                           |
| `org.atlas.build`                   | The date name.                                       |
| `org.atlas.pack-contract`           | The accepted pack contract range, for example `1-2`. |
| `org.atlas.schema`                  | The database schema version the code supports.       |
| `org.atlas.pack`                    | The compiled-in pack id (`neutral` for `atlas`).     |

Every image of one release carries the same values, the render image included: its `org.atlas.pack` names the release's pack although it compiles in no pack (owner decision 2026-11-21: all images carry the same release facts). `pnpm image:managed`, `image:ops` and `image:render` take the values from `scripts/release/version.mjs` and the host-resolved pack; `pnpm image:labels` then reads them back with `docker image inspect` and exits 1 on a missing, empty or wrong label, and 2 when it could not run.

An image built without the build arguments carries placeholder values, so a plain local `docker build` still works. Passing the arguments in the registry release task is planned (DG-391).

## The version route

`GET /api/version` also answers `release: {version, build, commit}`: the semantic version, the date name and the commit. Each member is a string or `null` when the server was not told. The route itself is documented in [managed platform contract](managed-platform-contract.md); `version`, `mode`, `releaseVersion` and `releaseCommit` keep their meaning.

## Release manifest

`node scripts/release/manifest.mjs` writes the machine-readable form of a release, `release-manifest.json`, and the note skeleton, `release-note.md`, into `--out-dir`. The manifest is checked against [`schema/release-manifest.v1.json`](../schema/release-manifest.v1.json) (JSON Schema 2020-12) before anything is written; an invalid manifest, including a required image without a digest, exits 1 with the problems on stderr and writes nothing.

Fields: `version`, `build`, `commit`, `channel`, `schema` (database schema version), `packContract` (`oldest`, `current`), `runtimeBase` (`image@sha256:...`), `migration` (`added`: schema versions added since the previous release; `previousReleaseRuns`: whether the previous release still runs afterwards), `contractChanges` (`pack`, `api`, `mcp`, `environment`: `none` or the change and what the operator does) and `images` (name to `sha256:` digest). `atlas`, `atlas-ops` and `atlas-render` must each have a digest; `atlas-builder` is optional until it exists (DG-390).

Inputs the script does not invent:

- Image digests: `--digests <file.json>` (a JSON object of name to digest) or `--image <name>=sha256:<hex>`, repeated.
- Migrations added (required; missing input is an error, exit 2, never read as none): `--previous <git ref>` diffs the migration file names at `--commit` against that ref, or `--migrations-added 100,101` gives them; `--migrations-added ""` states that none were added.
- `--previous-release-runs true|false` is required when migrations are added (exit 2 without it): it records whether the previous release still runs against the migrated database. `--previous-version` names that release in the note.
- Contract changes: `--contract-change <pack|api|mcp|environment>=<text>`, repeated; each defaults to `none`; a trailing period in the text is dropped because the note adds one.
- Changes: `--changes <file.md>`; without it the note holds a `TODO` line to fill in.
- Release facts: `--channel`, `--rc`, `--commit` as for the version script. The manifest does not need an `origin` remote.

Exit codes: 0 written, 1 a refused value or an invalid manifest, 2 wrong usage. `scripts/tests/fixtures/release-artifact/` holds an invented example manifest and note used as test fixtures; no such release exists.

## Release note

Every release note has these fields, in this order; the skeleton writes all of them and a person fills in Changes:

1. Version and build: semantic version and channel, date name, full commit.
2. Migration: `None.`, or the schema versions added and whether the previous release still runs afterwards.
3. Contract changes: pack contract (with the accepted range), hosted API, MCP contract and environment keys, each `none` or the change and what the operator does.
4. Changes: the user-facing notes.
5. Image digests: one line per image.

## Still planned

- `atlas-builder` image and the `atlas` command inside it (contract A3): DG-390.
- Build, push and tag scripts, the tags (`1.4`, `stable`, `rc`, `edge`, `sha-<12 hex>`), the refusal to push a fixed tag twice, and the registry task passing the build arguments (contract A2 tags and A7 step 5): DG-391.
- The upgrade guarantee (contract A5) as a tested promise: not yet.

Until those exist, nothing here claims that a release has been published to a registry.
