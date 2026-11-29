# Edition repository: the declaration and the image

An edition is an organization's own build of Atlas: a pack plus a declaration that pins one released Atlas. This page is the proposed contract C for the edition repository: the declaration and its check (C2), the Dockerfile and its labels (C3), the reference deploy folder `deploy/compose` (C4) and the image tag (C6). It becomes the current contract when DG-393 completes. Everything below is implemented, with one gap stated under step 3: the edition reaches readiness only with a Microsoft Entra tenant, because Entra is the runtime image's only identity adapter. The other deploy folders, step 4 onwards of the build steps and the workflow file are still planned (DG-393, later milestones).

## Where the template lives

`edition-template/` in this repository is the template. An organization copies it, replaces the values and adds its pack as `pack/<id>/`. It holds no Atlas source.

| File                        | What it is                                                                      |
| --------------------------- | ------------------------------------------------------------------------------- |
| `atlas.edition.json`        | The declaration (below).                                                        |
| `atlas.edition.schema.json` | Its schema.                                                                     |
| `Dockerfile`                | Builds the edition image from the builder (C3).                                 |
| `.dockerignore`             | Admits only `Dockerfile`, `atlas.edition.json` and `pack/`, without its checks. |
| `build.sh`                  | Steps 1 and 2: the check, then the image under its tag (C6).                    |
| `deploy/compose/`           | Step 3: the reference deploy target on one machine (C4).                        |

## `atlas.edition.json`

Schema: `edition-template/atlas.edition.schema.json`. No other keys are allowed.

| Key             | Required | Meaning                                                                   |
| --------------- | -------- | ------------------------------------------------------------------------- |
| `edition`       | yes      | The edition's ID; equals the pack ID.                                     |
| `version`       | yes      | The edition's own semantic version.                                       |
| `atlas.version` | yes      | The exact Atlas release the edition builds from, for example `1.4.2`.     |
| `atlas.builder` | yes      | The builder image, `name:tag@sha256:<64 hex>`. The digest is what builds. |
| `atlas.runtime` | yes      | The runtime base image, `name:tag@sha256:<64 hex>`.                       |
| `pack`          | yes      | Path of the pack folder, `pack/<id>`.                                     |
| `image`         | yes      | The edition image's name without tag.                                     |
| `targets`       | no       | The deploy folders that exist, for example `["compose"]`.                 |

## `atlas pack check --edition <path> [--manifest <file>]`

Step 1 of the edition build. `<path>` is the edition repository's folder (or its `atlas.edition.json`). It never uses the network. Exit 0 valid, 1 a problem, 2 wrong usage (`--manifest` without `--edition`, or `--edition` with `--pack`).

It refuses, one line per problem, naming the file, the key and the value:

| Problem                                                                                  | Line names                                                |
| ---------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Declaration missing, not JSON, a required key missing, an unknown key, a malformed value | the key (`atlas.builder`) and, for a bad value, the value |
| `edition` differs from the pack folder name                                              | both                                                      |
| `pack/<id>/pack.json` missing or not a valid pack                                        | the pack file and the pack loader's message               |
| `atlas.version` outside the pack's `atlas` range                                         | `atlas`, the range and the version                        |
| A `deploy`, `local` or `guard` key in the pack                                           | that key                                                  |
| With `--manifest`: a builder or runtime digest differing from the release manifest       | `atlas.builder` or `atlas.runtime`, both digests          |
| With `--manifest`: `atlas.version` differing from the manifest's `version`               | both versions                                             |
| With `--manifest`: a manifest without an `atlas-builder` digest                          | `atlas.builder`                                           |

`--manifest` is the release manifest of that Atlas version (`docs/release-artifacts.md`, "Release manifest"), read from a file. Without it the digests are checked for shape only and the command prints `digests not compared`. The check does not pull or inspect any image.

`--in-build` is what the template's build stage runs. It also refuses, one line each:

| Problem                                                                                                    | Line names                        |
| ---------------------------------------------------------------------------------------------------------- | --------------------------------- |
| This builder is not the Atlas release `atlas.version` names                                                | `atlas.version` and both versions |
| `atlas.runtime` is not this builder's runtime base (`atlas version`, `runtimeBase`)                        | `atlas.runtime` and both images   |
| A build argument missing, or differing from what `atlas edition args` derives (the build time: shape only) | the argument and both values      |
| A builder without release facts (version, commit, build, source, pack contract, schema, runtime base)      | the missing facts                 |

A release or release-candidate builder carries exactly `atlas.version`. An edge builder (`0.0.0-edge.<commit>`) names no release; as for the pack's range, it stands for the `package.json` version it was built from, and its labels still carry the edge name.

## The Dockerfile (C3)

`edition-template/Dockerfile` has two stages and reads no Atlas source:

1. `build`, `FROM ${ATLAS_BUILDER}` (the builder by digest): copies `atlas.edition.json` and `pack/` to `/edition/`, and `pack/` to the builder's `pack/`; runs step 1 (`atlas pack check --edition /edition`); runs `atlas build --edition /edition --out /out/runtime`, which builds the pack the declaration names; then declares the build arguments and runs `atlas pack check --edition /edition --in-build`. The arguments come after the build, so a new build time does not repeat it.
2. `runtime`, `FROM ${ATLAS_RUNTIME}` (the runtime base by digest): the staged runtime, root-owned, run as `node`, with the core runtime stage's working folder, environment, port, health check and command, and `ATLAS_VERSION`, `ATLAS_BUILD` and `ATLAS_COMMIT` for `GET /api/version`.

The file has no `# syntax=` line: Docker's built-in Dockerfile frontend builds it, so a build pulls nothing besides the two pinned base images. `ATLAS_BUILDER_LOCAL` is one more build argument of the in-build check (see `build.sh`).

The image carries the eight labels of contract A4 (`docs/release-artifacts.md`, "Image labels"), with the values of the Atlas release the builder is and `org.atlas.pack` set to the edition's pack, plus:

| Label                           | Value                                      | Build argument              |
| ------------------------------- | ------------------------------------------ | --------------------------- |
| `org.atlas.edition`             | `edition`                                  | `LABEL_EDITION`             |
| `org.atlas.edition.version`     | `version`                                  | `LABEL_EDITION_VERSION`     |
| `org.atlas.edition.atlas-range` | The pack's `atlas` range, from `pack.json` | `LABEL_EDITION_ATLAS_RANGE` |

The A4 labels take `LABEL_VERSION`, `LABEL_REVISION`, `LABEL_CREATED`, `LABEL_SOURCE`, `LABEL_BUILD`, `LABEL_PACK_CONTRACT`, `LABEL_SCHEMA` and `LABEL_PACK`; the base images take `ATLAS_BUILDER` and `ATLAS_RUNTIME`. The names differ from the builder's baked `ATLAS_*` environment, which would shadow a build argument of the same name. No argument has a default: a `docker build` without them fails at `FROM`, and one with a wrong value fails at `--in-build`. Nobody types them: `atlas edition args <path>` prints them, one `NAME=value` a line, from the declaration, the pack and the builder's own `atlas version` (build time: now, UTC), and exits 1 when the declaration is invalid or the builder is not the declared release.

A label value is a build argument because a Dockerfile cannot read a label from a file; the in-build check is what ties each value to its file.

## The image tag (C6)

`<image>:<edition version>-atlas<atlas version>`, for example `registry.example/acme/acme-atlas:2.3.0-atlas1.4.2`. `atlas edition tag <path>` prints it from the declaration. The tag is never moved; deployments pin the digest.

## Steps 1 and 2: `build.sh`

```sh
./build.sh [docker build options]
```

It reads `atlas.builder` from the declaration (one `"builder": "..."` line), then:

| Step | Command it runs                                                                                      |
| ---- | ---------------------------------------------------------------------------------------------------- |
| 1    | `docker run --rm --network none -v "$PWD:/edition:ro" <builder> atlas pack check --edition /edition` |
| tag  | the same `docker run` with `atlas edition tag /edition` and `atlas edition args /edition`            |
| 2    | `docker build --network none [options] --build-arg NAME=value ... --tag <tag> .`                     |

The last line it prints is the tag. Exit 0 built; 1 a failed step, whatever status Docker or the builder gave, or a `builder` line that names another image than the declaration the builder read (`ATLAS_BUILDER` of `atlas edition args`); 2 no `builder` line, or more than one. It needs Docker and nothing else: no GitHub token, no cloud account, no Atlas checkout. Docker pulls the builder and the runtime base by their digests; every command inside them runs without a network.

`ATLAS_BUILDER_LOCAL=<image> ./build.sh` uses a local builder in place of `atlas.builder`, for a builder that was never pushed: it runs steps 1 and the tag in that image and passes `--build-context <atlas.builder>=docker-image://<image>`, so the Dockerfile's `FROM` resolves to it. It also passes the image name to the builder as `ATLAS_BUILDER_LOCAL` (`docker run -e` and `--build-arg`). It says so on stderr; the declared digest is not used. An edge builder (`0.0.0-edge.<commit>`, never a release) builds only this way: without `ATLAS_BUILDER_LOCAL`, `atlas edition args` and the in-build check refuse it, so an edge build never carries a release tag. A local image has no registry digest; name it by its image ID (`docker image inspect --format '{{.Id}}'`), as in `atlas-builder-test@sha256:<image id>`.

### Digests and the release manifest

The in-build check runs without a release manifest. A wrong `atlas.builder` digest fails at `FROM` when it names no image, at `atlas` when it names no builder, and at `--in-build` when it names a builder of another Atlas release; a wrong `atlas.runtime` always fails at `--in-build`. What it cannot see is a second builder of the same version, or a builder that lies about itself (it runs the check). When you change `atlas.builder`, compare it with the release: `atlas pack check --edition . --manifest release-manifest.json` with the manifest of that version.

### Parity with the in-tree build

`pnpm builder:parity --template` (after `pnpm image:builder`) builds the acme reference pack with this template and `build.sh` against the local builder, checks the image's eleven labels against `atlas edition args`, builds the in-tree runtime of the same commit, and compares `/app` of both file for file (path, SHA-256, permission bits). Exit codes as `pnpm builder:parity` (`docs/release-artifacts.md`).

## Step 3: `deploy/compose` (C4)

```sh
cd deploy/compose
cp env.example .env        # then fill it in; .env is git-ignored and never committed
docker compose up --wait
curl -fsS http://127.0.0.1:$EDITION_PORT/health/ready
```

`deploy/compose/` is the reference deploy target: the edition image, the core's operations (`atlas-ops`) and render (`atlas-render`) images of the same Atlas release, and PostgreSQL 16, on one machine. It holds `compose.yaml`, `env.example`, `settings.json` (the target's names and addresses, no secret), `init-tls.sh` and a `.gitignore` for `.env`.

| Service         | Image                | What it does                                                                                          |
| --------------- | -------------------- | ----------------------------------------------------------------------------------------------------- |
| `tls`           | `postgres:16`        | Once, without a network: a private CA and a certificate for the host `db`; the CA key is dropped.     |
| `db`            | `postgres:16`        | PostgreSQL; network connections only over TLS with a password (`hostssl`, SCRAM).                     |
| `db-roles-init` | `ATLAS_OPS_IMAGE`    | `db-roles-managed.mjs --phase=roles`: the accounts `atlas_migrator`, `atlas_runtime`, `atlas_backup`. |
| `migrate`       | `ATLAS_OPS_IMAGE`    | `migrate-managed.mjs` as `atlas_migrator`.                                                            |
| `db-grants`     | `ATLAS_OPS_IMAGE`    | `db-roles-managed.mjs --phase=grants`: least-privilege grants.                                        |
| `render`        | `ATLAS_RENDER_IMAGE` | Story PDFs and thumbnails; no published port, only the app calls it, with the token.                  |
| `atlas`         | `EDITION_IMAGE`      | The edition, as `atlas_runtime` over verified TLS, published on `127.0.0.1:EDITION_PORT` only.        |

Each service starts only after the one before it succeeded. Every client verifies the database certificate against the stack's CA (`ATLAS_DATABASE_TLS=verify`). The services but `tls` and `db` run with a read-only root file system, no capabilities and `no-new-privileges`. The app's health check is readiness (`/health/ready`), so `up --wait` returns only once the database, identity and policy probes report ready; liveness does not count. People reach Atlas through an https reverse proxy at `ATLAS_PUBLIC_ORIGIN`.

`env.example` names every key `compose.yaml` reads and nothing else. Each key the server or a job needs is written `${KEY:?...}` in `compose.yaml`, so `docker compose` refuses to start without it; the server itself also answers readiness 503 while one is missing or invalid. Secrets are empty there, each with the command that creates one; the images are pinned by digest. `COMPOSE_PROJECT_NAME` keeps two deployments on one machine apart.

Readiness needs a Microsoft Entra tenant today. The runtime image's only identity adapter is Entra (`docs/managed-identity.md`), and its readiness probe asks Entra and Microsoft Graph. Without a reachable tenant the stack comes up (database, accounts, tables, grants, render and a live app) and `/health/ready` answers 503 with the identity probe failing; `up --wait` then fails. A sign-in that needs no cloud account is planned (DG-397, personal sign-in with Better Auth).
