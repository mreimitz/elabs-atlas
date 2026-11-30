# Release artifacts

Status: the release name, the release manifest and the release-note skeleton are written by scripts (DG-389). Image labels and the version route's `release` field are built by the other deliverables of the same item (DG-389), not by the scripts on this page. The builder image and the `atlas` command are built locally (DG-390). The build, push and release scripts of DG-391 exist and are tested against a recording stand-in for Docker; no release has yet been run against a registry (see [Release path](#release-path)). What remains is listed under [Still planned](#still-planned). This page is the current form of contract A of the open-source distribution research (RS-35); it covers what DG-389 and DG-390 build.

## Images

| Image           | Purpose                                                                                      | Built from                   |
| --------------- | -------------------------------------------------------------------------------------------- | ---------------------------- |
| `atlas`         | The hosted server with the neutral pack.                                                     | `Dockerfile`, runtime stage  |
| `atlas-ops`     | Operations commands: migrate, backup, restore, export, starter content.                      | `Dockerfile`, ops stage      |
| `atlas-render`  | The render service (documents and images through a browser).                                 | `services/render/Dockerfile` |
| `atlas-builder` | Build tool for editions: the Atlas sources, pinned dependencies and `atlas`. Never deployed. | `Dockerfile`, builder stage  |

Every image of one release carries the same version and commit. The registry release task builds the first three; it does not build `atlas-builder` until DG-391, and the release manifest keeps it optional.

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

Every image of one release carries the same values, the render image included: its `org.atlas.pack` names the release's pack although it compiles in no pack (owner decision 2026-11-21: all images carry the same release facts). The one exception is `atlas-builder`, whose `org.atlas.pack` is always `neutral`, the only pack it carries. `pnpm image:managed`, `image:ops`, `image:render` and `image:builder` take the values from `scripts/release/version.mjs` and the host-resolved pack; `pnpm image:labels` then reads them back from all four with `docker image inspect` and exits 1 on a missing, empty or wrong label, and 2 when it could not run (docker or one of the images absent).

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

## The atlas command

`atlas` (`scripts/atlas.mjs`, `bin` of `package.json`, `pnpm atlas`) is the one command a pack author runs. It wraps the repository's own scripts and never uses the network. Contract A3; the `atlas-builder` image ships it (DG-390).

| Command                                                             | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `atlas pack check [--pack <id>]`                                    | Loads and validates the pack as the app does (`ATLAS_PACK` or the default rule when no `--pack`), then runs the pack's own checks. Checking an Atlas range is planned (DG-392). `atlas pack check --edition <path> [--manifest <file>] [--in-build]` checks an edition repository's declaration instead, and `atlas edition args <path>` and `atlas edition tag <path>` print an edition image's build arguments and tag (`docs/edition-repository.md`). |
| `atlas build [--pack <id>] [--out <dir>] [--ops] [--ops-out <dir>]` | The release Dockerfile's build stage: the managed build, then `--stage-runtime` (default `/runtime`), and with `--ops` `--stage-ops` (default `/ops`).                                                                                                                                                                                                                                                                                                   |
| `atlas dev [--pack <id>] [--port <n>] [--no-seed]`                  | Runs the app against the database named by `ATLAS_DATABASE_URL`, which is read from the environment and never from a command line. Without it: exit 2. `--pack` selects the pack as `build` does.                                                                                                                                                                                                                                                        |
| `atlas version`                                                     | One JSON line: `version`, `build`, `commit`, `packContract`, `schema`, `runtimeBase`, `source`. Baked `ATLAS_VERSION`, `ATLAS_BUILD`, `ATLAS_COMMIT`, `ATLAS_SOURCE` win over git; a value neither gives is `null`.                                                                                                                                                                                                                                      |

Exit codes: 0 success, 1 a failed check or build step, 2 wrong usage (unknown command or flag, missing value; the usage text is printed). `pack check` runs the pack's checks as `pnpm test` does, so a pack whose checks read the built content engine needs `atlas build` first; when a check fails because `.managed/content-engine.mjs` is missing, the command says so. `atlas dev --port 0` picks a free port, as `pnpm dev` does. `atlas dev` passes SIGINT and SIGTERM on to the app it runs, so `docker stop` and Ctrl+C stop it cleanly (exit 0).

## The builder image

`atlas-builder` is the `Dockerfile`'s `builder` target (contract A3). It starts from the same pack-independent `source` stage as the in-tree build, so its sources and dependencies are exactly the ones the release build reads. It runs as `node`, and its default command prints the `atlas` usage.

| Path or thing       | Content                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/app`              | The files the release build copies (the `source` stage), the neutral pack `pack/neutral/` (without its `checks/`), the operations build inputs (the operator scripts and `infra/azure/sql/`, so `atlas build --ops` works), the `atlas` command and the modules it imports, and the `Dockerfile` (the runtime base `atlas version` prints). Root-owned. No `.git`, `planning/`, `docs/` or tests of the core (`.dockerignore`). |
| `/app/node_modules` | Installed with the frozen lockfile, development dependencies included.                                                                                                                                                                                                                                                                                                                                                          |
| `/app/pack/<id>/`   | Empty apart from `neutral/` until an edition copies its pack there.                                                                                                                                                                                                                                                                                                                                                             |
| Writable by `node`  | `/app/pack`, the build outputs `/app/dist`, `/app/.managed`, `/app/.viewer`, the Vite caches `/app/node_modules/.vite` and `/app/node_modules/.vite-atlas-managed` (`atlas dev`), and `/out`. `/app` itself stays root-owned: nothing writes at its top level. As `node`, stage to `/out`: `atlas build --pack <id> --out /out/runtime` (and `--ops-out /out/ops`); see the deviation below.                                    |
| `atlas` on `PATH`   | `/usr/local/bin/atlas`, which runs `node /app/scripts/atlas.mjs`.                                                                                                                                                                                                                                                                                                                                                               |
| Node and pnpm       | The pinned Node 22 base of every stage; pnpm of the `packageManager` pin, kept in `COREPACK_HOME=/usr/local/share/corepack` with `COREPACK_ENABLE_NETWORK=0`, so it runs without a network.                                                                                                                                                                                                                                     |
| Release name        | `ATLAS_VERSION`, `ATLAS_BUILD` and `ATLAS_COMMIT` are baked as in the runtime image, and `ATLAS_SOURCE` too, so `atlas version` reports them and the source without `.git`.                                                                                                                                                                                                                                                     |

**Deviation from contract draft A3: the output folder.** The draft says the builder "stages /runtime". Inside the builder, `atlas build` stages to `/out/runtime` (and `/out/ops`) instead. The staging step (`scripts/build-managed.mjs --stage-runtime`) deletes and recreates its output folder, and the builder runs as `node`, which cannot create a folder at the top level of `/`. The builder therefore provides a `node`-owned `/out`. The command's own default stays `/runtime`, which works as root (the release `Dockerfile`'s build stage) and in a checkout.

**`atlas dev` in the builder.** It runs the app against your own PostgreSQL (the external-database mode of `scripts/dev-managed.mjs`, [managed-server.md](managed-server.md)). Use a disposable database only: it gets the managed migrations and the seeded development users. `ATLAS_DATABASE_URL` must name a loopback host, so the builder shares the database container's network instead of reaching a published port:

```sh
docker run -d --name my-pg --network none -e POSTGRES_PASSWORD -e POSTGRES_USER=atlas -e POSTGRES_DB=atlas postgres:16
docker run --rm --network container:my-pg -e ATLAS_DATABASE_URL <edition-or-builder> atlas dev --pack <id> --port 6290
```

with `POSTGRES_PASSWORD` and `ATLAS_DATABASE_URL=postgresql://atlas:<password>@127.0.0.1:5432/atlas` set in your shell, so neither appears on a command line. The app answers on loopback only (`scripts/dev-managed.mjs` refuses anything else), inside that shared network namespace: reach it from the same namespace (`docker exec`); a published port does not reach a loopback listener. On a Linux host, `--network host` for both containers puts it on the host's own loopback instead. On Docker Desktop (macOS and Windows) a browser on the host cannot open `atlas dev` in the builder at all; for browser work run `pnpm dev` in a checkout. Stopping the builder container leaves the database untouched; remove it yourself.

Not in the builder yet:

- The pack test kit, `/app/test-kit/` (contract B4): DG-392.

Commands:

| Command               | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm image:builder`  | Builds `<imagePrefix>-builder-test` (`--target builder`) with the A4 label arguments.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `pnpm smoke:builder`  | Copies the reference pack `scripts/tests/fixtures/pack-contract-2/acme/` into a throwaway image from the builder and runs, each with `--network none`: `atlas pack check --pack acme`, `atlas build --pack acme --out /out/runtime --ops --ops-out /out/ops`, `atlas version` (version and commit set, the commit equal to the revision label, the runtime base equal to the `Dockerfile`'s) and `pnpm --version`. Then `atlas dev --pack acme --port 6290` against a throwaway `postgres:16` (unique container name, no volume, no network, a random password passed only through docker's environment), with the builder in the database's network namespace: `/health/ready` and `GET /api/version` must answer 200 and `docker stop` must end it with exit 0; both containers are removed on every path. It also checks the user (`node`), the labels and the exclusions above. Exit 0 pass, 1 fail, 2 not run. |
| `pnpm builder:parity` | The S1 comparison: builds an edition from the builder with `scripts/edition/Dockerfile` and `scripts/edition/.dockerignore` (context: those two files and `pack/acme/`) onto the pinned runtime base, builds the in-tree runtime of the same commit with `ATLAS_PACK=acme` from a temporary `git archive HEAD`, exports `/app` of both and compares every path, SHA-256 and permission bits. Exit 0 identical, 1 different or a build failed, 2 not run (docker or the builder absent, a builder not built from `HEAD`, changed tracked files, or untracked files `.dockerignore` admits, which are named). Throwaway images, containers and folders are removed on every path.                                                                                                                                                                                                                                     |

`scripts/edition/` is the minimal edition build the comparison needs. `pnpm builder:parity --template` runs the same comparison with the edition template of contract C instead and checks its labels too ([edition repository](edition-repository.md)).

## Release path

`pnpm release` (`node scripts/release/release.mjs`) runs the six steps of contract A7 on a machine with Docker and a registry sign-in. It needs no GitHub token and uses no `docker login` of its own; it contacts only the registry it is given (and the staging registry, from 1.0.0). Each step is also a command of its own:

| Step             | Command                                           | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------------- | ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Proof         | (inside `pnpm release`)                           | Refuses unless the checkout is clean, at the commit, and a green `pnpm gate --full` stamp exists for that commit's tree.                                                                                                                                                                                                                                                                                                                                          |
| 2. Version       | `node scripts/release/version.mjs`                | Names the release from `package.json` and the channel.                                                                                                                                                                                                                                                                                                                                                                                                            |
| 3. Build         | `pnpm release:build`                              | Builds `atlas`, `atlas-ops`, `atlas-render` and `atlas-builder`, each tagged `<image>:sha-<12 hex>`, with the label values of the version script, then reads every label back and refuses on any mismatch. Below 1.0.0: the machine's own platform, loaded locally. From 1.0.0: `linux/amd64` and `linux/arm64` through a throwaway builder pushed to `--staging-registry`, then the native platform pulled for the smokes; the builder is removed on every path. |
| 4. Smokes        | `pnpm smoke:managed` and the others               | `scripts/smoke-managed-image.mjs`, `smoke-ops-image.mjs`, `smoke-render-image.mjs` and `smoke-builder-image.mjs`, each given the `sha-<12>` tag.                                                                                                                                                                                                                                                                                                                  |
| 5. Upgrade, push | `pnpm release:upgrade-check`, `pnpm release:push` | The upgrade check of the new `atlas-ops` against the previous release's image (by hand, `--previous-ops <previous atlas-ops>` also runs the previous release's migrate and grants jobs on the migrated database, DG-496; the release task does not pass it); then the push, which refuses to overwrite a fixed tag and moves the channel tags of A2. From 1.0.0 it copies the whole multi-platform index from the staging registry (`--source-registry`).         |
| 6. Manifest      | `pnpm release:manifest`                           | Writes the release manifest and note into `--out-dir` from the pushed digests and the build name the images carry (`--build`, their `org.atlas.build` label), so a release has one build name; `pnpm release` also writes `image-digests.json` and `release-run.json` (the plan, the proof stamp and the confirmed version).                                                                                                                                      |

Any failed step stops the run before the push; Ctrl-C ends it with exit 130. `--dry-run` prints the plan and writes and runs nothing beyond reading git.

- **Bump proposal.** For `rc` and `stable`, `--previous-version x.y.z` is required. The script proposes major for any `--contract-change key=breaking: …`, minor for any `added`, patch otherwise. The proposal is advice: the version published is the one in the commit's `package.json`, which must be newer than the previous version.
- **Confirmation.** Nothing is built or pushed without the owner's confirmation. On a terminal the script asks: `y` accepts the proposal, a typed version overrides it. Without a terminal, `--confirm <exact version>` is required. Either way the confirmed version must equal the version the commit builds; otherwise the script stops and asks for that version to be committed to `package.json` first.
- **Edge.** `--channel edge` is refused without `--public-launch`, and only for the newest local `main` (the commit must equal `refs/heads/main`). Edge takes no contract changes.
- **Migrations.** When the commit adds migrations since `--previous-ref`, `--previous-release-runs true|false` is required.

The workflow `.github/workflows/release-artifacts.yml` is the same command on a runner: a manual trigger only, its job switched off (`if: false`), its steps a checkout, Node, the pinned dependencies, the registry sign-in through a secret reference, and `node scripts/release/release.mjs`. GitHub Actions stay off until the owner asks; a fresh runner has no proof stamp, so the proof evidence for a workflow run is still an open owner decision.

Refusals before the build: a registry or staging registry that is not `<host[:port]/namespace>`, a staging registry equal to the release registry, a `--changes` file that cannot be read, a used `--out-dir`, a dirty tree, a missing proof stamp and a version not newer than the previous one. The proof stamp is a plain file in trusted local state: whoever can write the stamps directory can write one, so it guards against releasing untested code by mistake, not against forged evidence.

The workflow takes `staging_registry`, `previous_release_runs` and one input per contract key (`contract_change_pack`, `_api`, `_mcp`, `_environment`) besides the rest. Before it is enabled, a runner needs QEMU for the arm64 build from 1.0.0 (`docker/setup-qemu-action`), a staging registry it can reach, and an owner decision on proof evidence; `--changes` and several changes of one key are not inputs.

### Live proof against a throwaway registry

`scripts/release/live-proof.sh` is the proof that the scripts work against a real registry. It is run by hand, once, with the owner's go-ahead; no test, gate or release calls it. Docker Desktop's engine runs in a VM and cannot reach a registry published only on the Mac's `127.0.0.1` (the first run, 2026-11-24, failed this way), so the script starts `registry:2` on its own Docker network with the port published on all interfaces, reached as `localhost:<port>`. A preflight push of an empty image stops the run before any build when the engine still cannot reach it. Then: build `rc.1`, push, a second push that must be refused (fixed tags never move), the upgrade check (the new ops image against the same release's runtime image, which exercises the script but is not a real upgrade) and the manifest. Everything it created (container and volume, network, images, the local tags under its registry prefix `localhost:<port>/dg391-proof/` that `push.mjs` adds before each `docker push`, work directory) is removed on every exit, and the script exits 1 if anything it created is still present afterwards.

```sh
ATLAS_PROOF_REGISTRY_IMAGE='registry:2@sha256:<pinned digest>' bash scripts/release/live-proof.sh
```

Run it from a clean checkout of the commit to prove. Exit 0 means every step behaved as expected; 2 means the digest was not given; 3 means the engine cannot reach the registry (nothing built); 4 means a local `<image>:sha-<12 hex>` tag of the commit, or a local tag under the run's registry prefix, already exists, which the run would delete on cleanup, so it refuses before starting anything.

Not live-proven yet: a real build, smoke and push into a registry, the multi-platform build through a staging registry, and the workflow. The tests run every command against a recording stand-in for Docker and git.

## Still planned

- Building `atlas-builder` in the registry release task, which still builds the first three (the release path above builds all four and names them in the manifest): DG-391.
- The pack test kit in the builder and checking a pack's declared Atlas range: DG-392.
- A live release through the release path above (a real build, smoke and push into a registry, and the multi-platform build from 1.0.0): DG-391.
- The upgrade guarantee (contract A5) as a tested promise: not yet.

Until those exist, nothing here claims that a release has been published to a registry.
