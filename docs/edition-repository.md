# Edition repository: the declaration and the image

An edition is an organization's own build of Atlas: a pack plus a declaration that pins one released Atlas. This page is the proposed contract C for the edition repository: the declaration and its check (C2), the Dockerfile and its labels (C3), the deploy folders `deploy/compose` and `deploy/azure` (C4), the five build, test and release steps with the workflow file that runs them and the deploy kit of step 5 (C5), and the image tag (C6). It becomes the current contract when DG-393 completes. Everything below is implemented and tested against stand-ins for Docker, Azure and curl; the workflow file is left disabled, and neither target has yet been rolled out on a real engine or Azure account by the kit (DG-456).

## Current published core

The current published candidate is **[0.1.0-rc.5](releases/0.1.0-rc.5/release-note.md)**. Use its [release manifest](releases/0.1.0-rc.5/release-manifest.json) and [immutable image references](releases/0.1.0-rc.5/image-refs.json). When updating an edition, change `atlas.version`, `atlas.builder` and the copied release manifest together:

- `atlas.version`: `0.1.0-rc.5`.
- `atlas.builder`: `ghcr.io/mreimitz/atlas-builder:0.1.0-rc.5@sha256:53aa6f231b636d4fb29b24d1026e5c1567a17078a5458876477e9cf7dddd092a`.
- `atlas.runtime`: the manifest's `runtimeBase`, `node:22-bookworm-slim@sha256:43ac6c60b8f89723f746e8a92ce91abd5017e627ce1ddfe4238355d3a30b772c`. This is the Node base, separate from the core's `atlas` application image.

Take the operations and render image digests from that same manifest. It accepts pack contract 2 and supports database schema 137; migrations 130 to 137 are new since rc.4. Pack test kit 2.0.0 removes five names, so an edition check that imports one of them must change (release note, "Contract changes"). Run the edition's own checks before deployment; the release notes retain the candidate's verification limitations. The template's invented example values still need replacing for each edition.

## Where the template lives

`edition-template/` in this repository is the template. An organization copies it, replaces the values and adds its pack as `pack/<id>/`. It holds no Atlas source.

| File                        | What it is                                                                      |
| --------------------------- | ------------------------------------------------------------------------------- |
| `atlas.edition.json`        | The declaration (below).                                                        |
| `atlas.edition.schema.json` | Its schema.                                                                     |
| `Dockerfile`                | Builds the edition image from the builder (C3).                                 |
| `.dockerignore`             | Admits only `Dockerfile`, `atlas.edition.json` and `pack/`, without its checks. |
| `build.sh`                  | Steps 1 and 2: the check, then the image under its tag (C6).                    |
| `smoke.sh`                  | Step 3: the image starts with `deploy/compose`, migrates and answers ready.     |
| `push.sh`                   | Step 4: the tag pushed to the edition's registry; prints the digest.            |
| `deploy/deploy.sh`          | Step 5, the deploy kit: `deploy/deploy.sh <target>` rolls out by digest.        |
| `deploy/compose/`           | The reference deploy target on one machine (C4), and its nightly backup.        |
| `deploy/azure/`             | The target Azure Container Apps (C4): its registry task and rollout.            |
| `.github/workflows/`        | `release.yml`: the same five steps in GitHub Actions, left disabled.            |
| `.gitignore`                | Keeps `.atlas-release/`, what one step records for the next, out of git.        |

## The five steps (C5)

Each step is one command, needs Docker (steps 3 and 5 also curl) and nothing else: no GitHub, no cloud account, no Atlas checkout. Run them in order from the edition repository's folder, by hand or as one line, `./build.sh && ./smoke.sh && ./push.sh && ./deploy/deploy.sh compose`. For the target `azure`, step 5 is `./deploy/deploy.sh azure` and needs the Azure CLI instead ("The target `azure`" below).

| Step | Command                      | Result                                                                       |
| ---- | ---------------------------- | ---------------------------------------------------------------------------- |
| 1, 2 | `./build.sh`                 | The pack and the declaration are valid; the edition image, under its tag.    |
| 3    | `./smoke.sh`                 | The image starts with `deploy/compose`, migrates and answers ready.          |
| 4    | `./push.sh`                  | The tag is in the edition's registry; its digest is printed.                 |
| 5    | `./deploy/deploy.sh compose` | Rolled out by digest on this machine (`./deploy/deploy.sh azure`: to Azure). |

Each step records its result in `.atlas-release/` (git-ignored) and the next one reads it: `build.sh` the tag (`tag`), `smoke.sh` the tag it showed ready (`ready`), `push.sh` the digest (`digest`). A step first removes the file it writes, and `build.sh` removes all three, so a failed step leaves nothing for the next one and a new build voids an earlier run. Each command also takes its input as an argument: `./smoke.sh <tag>`, `./push.sh <tag>`, `./deploy/deploy.sh <target> <image>@sha256:<digest>`. Without an argument and without the file, it refuses and says which step to run first.

The env file of `deploy/compose` (`deploy/compose/.env`, or the path `ATLAS_ENV_FILE` names, taken from where the command was started) serves steps 3 and 5.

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
| `targets`       | no       | The deploy folders that exist, for example `["compose", "azure"]`.        |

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
2. `runtime`, `FROM ${ATLAS_RUNTIME}` (the runtime base by digest): the staged runtime, root-owned, run as `node`, with the core runtime stage's working folder, environment, port, health check and command, and `ATLAS_VERSION`, `ATLAS_BUILD` and `ATLAS_COMMIT` for `GET /api/version`. A separate line sets `ATLAS_EDITION` and `ATLAS_EDITION_VERSION` from `LABEL_EDITION` and `LABEL_EDITION_VERSION` (DG-522), so `GET /api/version` names the edition's own id and version (`edition`) beside the Atlas release; the core image sets neither, and there both are null.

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

The last line it prints is the tag; it also writes it to `.atlas-release/tag` for step 3, after first removing the `tag`, `ready` and `digest` an earlier run recorded there. Exit 0 built; 1 a failed step, whatever status Docker or the builder gave, or a `builder` line that names another image than the declaration the builder read (`ATLAS_BUILDER` of `atlas edition args`); 2 no `builder` line, or more than one. It needs Docker and nothing else: no GitHub token, no cloud account, no Atlas checkout. Docker pulls the builder and the runtime base by their digests; every command inside them runs without a network.

`ATLAS_BUILDER_LOCAL=<image> ./build.sh` uses a local builder in place of `atlas.builder`, for a builder that was never pushed: it runs steps 1 and the tag in that image and passes `--build-context <atlas.builder>=docker-image://<image>`, so the Dockerfile's `FROM` resolves to it. It also passes the image name to the builder as `ATLAS_BUILDER_LOCAL` (`docker run -e` and `--build-arg`). It says so on stderr; the declared digest is not used. An edge builder (`0.0.0-edge.<commit>`, never a release) passes `atlas edition args` and the in-build check only while `ATLAS_BUILDER_LOCAL` is set; without it both refuse it. They test only that the variable is not empty, not which image it names. With it, the edge builder stands for the `package.json` version it was built from, so the image's tag names that version (for example `2.3.0-atlas0.1.0`) while its labels carry the edge name. A local image has no registry digest; name it by its image ID (`docker image inspect --format '{{.Id}}'`), as in `atlas-builder-test@sha256:<image id>`.

### Digests and the release manifest

The in-build check runs without a release manifest. A wrong `atlas.builder` digest fails at `FROM` when it names no image, at `atlas` when it names no builder, and at `--in-build` when it names a builder of another Atlas release; a wrong `atlas.runtime` always fails at `--in-build`. What it cannot see is a second builder of the same version, or a builder that lies about itself (it runs the check). When you change `atlas.builder`, compare it with the release: `atlas pack check --edition . --manifest release-manifest.json` with the manifest of that version.

### Parity with the in-tree build

`pnpm builder:parity --template` (after `pnpm image:builder`) builds the acme reference pack with this template and `build.sh` against the local builder, checks the image's eleven labels against `atlas edition args`, builds the in-tree runtime of the same commit, and compares `/app` of both file for file (path, SHA-256, permission bits). Exit codes as `pnpm builder:parity` (`docs/release-artifacts.md`).

## The reference deploy target: `deploy/compose` (C4)

```sh
cd deploy/compose
install -m 600 env.example .env   # owner-only from the start; fill it in; .env is git-ignored
docker compose up --wait
curl -fsS http://127.0.0.1:$EDITION_PORT/health/ready
```

`deploy/compose/` is the reference deploy target: the edition image, the core's operations (`atlas-ops`) and render (`atlas-render`) images of the same Atlas release, and PostgreSQL 16, on one machine. It holds `compose.yaml`, `env.example`, `settings.json` (names the target only, no secret), `init-tls.sh`, the kit's `deploy.sh` (step 5), the backup's `backup.sh`, `backup.cron`, `atlas-backup.service` and `atlas-backup.timer` ("Backup and restore" below) and a `.gitignore` for `.env`.

| Service         | Image                | What it does                                                                                                 |
| --------------- | -------------------- | ------------------------------------------------------------------------------------------------------------ |
| `tls`           | `postgres:16`        | Once, without a network: a private CA and a certificate for the host `db`; the CA key is dropped.            |
| `db`            | `postgres:16`        | PostgreSQL; network connections only over TLS with a password (`hostssl`, SCRAM).                            |
| `db-roles-init` | `ATLAS_OPS_IMAGE`    | `db-roles-managed.mjs --phase=roles`: the accounts `atlas_migrator`, `atlas_runtime`, `atlas_backup`.        |
| `migrate`       | `ATLAS_OPS_IMAGE`    | `migrate-managed.mjs` as `atlas_migrator`.                                                                   |
| `db-grants`     | `ATLAS_OPS_IMAGE`    | `db-roles-managed.mjs --phase=grants`: least-privilege grants; gets only the administrator login and the CA. |
| `render`        | `ATLAS_RENDER_IMAGE` | Story PDFs and thumbnails; no published port, only the app calls it, with the token.                         |
| `atlas`         | `EDITION_IMAGE`      | The edition, as `atlas_runtime` over verified TLS, published on `127.0.0.1:EDITION_PORT` only.               |
| `candidate`     | `EDITION_IMAGE`      | Profile `rollout`: the app's service on the image step 5 checks; it publishes no port (DG-522).              |
| `backup`        | `ATLAS_OPS_IMAGE`    | Profile `backup`: `backup-nightly.mjs` as `atlas_backup`, run by `backup.sh` from the host's schedule.       |

Each service starts only after the one before it succeeded. `candidate` and `backup` belong to a compose profile, so `docker compose up` never starts them. Every client verifies the database certificate against the stack's CA (`ATLAS_DATABASE_TLS=verify`). The services but `tls` and `db` run with a read-only root file system, no capabilities and `no-new-privileges`. People reach Atlas through an https reverse proxy at `ATLAS_PUBLIC_ORIGIN`.

Three networks keep the services apart. `db` is internal, with no route out of the machine: it joins the database, its three jobs, the app, the candidate and the backup. `render` joins the render service and the app, and reaches out, because the render service loads the pages it renders from `ATLAS_PUBLIC_ORIGIN`, through the proxy. `backup` joins only the backup job, which pushes to its Git repository over SSH. `tls` runs without a network. The render service cannot reach the database, and the jobs cannot reach the render service.

The app's health check is readiness (`/health/ready`), not liveness, so `up --wait` returns only once `/health/ready` answers 200. That answer means three things: the app can reach the database and read, as `atlas_runtime`, the tables it uses with the grants it needs; it can read the policy epoch, and `ATLAS_CURSOR_KEYS` is a valid keyring; and its sign-in can reach its own tables (schema `auth` in the same database). Readiness does not check the render service, the reverse proxy or Google.

**Sign-in.** The reference target uses Atlas's own sign-in (`ATLAS_IDENTITY_PROVIDER=better-auth`, `docs/managed-identity.md`, "Better Auth"): email and password, and Google when both `ATLAS_AUTH_GOOGLE_CLIENT_ID` and `ATLAS_AUTH_GOOGLE_CLIENT_SECRET` are set (one alone stops the server). It needs no cloud account, and its readiness needs no network beyond the database. The compose file passes no Entra key; an Entra tenant, client or group key beside this kind keeps readiness 503. Microsoft Entra sign-in for this target, for example as an override file, is later work and not built.

`env.example` names every key `compose.yaml` reads and nothing else. Each required key is written `${KEY:?...}` in `compose.yaml`, so `docker compose` refuses to start without it. The required keys are of two kinds. Readiness checks the database (`ATLAS_DB_RUNTIME_PASSWORD`), `ATLAS_CURSOR_KEYS`, `ATLAS_AUTH_SECRET`, `ATLAS_PUBLIC_ORIGIN` and the four session numbers: while one of them is missing or invalid, `/health/ready` answers 503. The target also requires two keys readiness never checks, for features: `ATLAS_API_KEY_PEPPER` (personal API keys, which `/mcp` signs in with; without it the key routes answer 503 and no key authenticates) and `ATLAS_RENDER_SERVICE_TOKEN` (the render service does not start without it). The rest are the images, the port and the passwords the database jobs need. A key written `${KEY:-}` is optional, and empty means the server's default. Secrets are empty there, each with the command that creates one. They are plain values in `.env`; reading them from files (Docker secrets) is not built. The edition, operations and render images are pinned by digest; PostgreSQL is named by the tag `postgres:16`, which follows the 16.x patch releases, so pin it by digest in `compose.yaml` if your policy needs that. `COMPOSE_PROJECT_NAME` keeps two deployments on one machine apart. The target's names and addresses (`COMPOSE_PROJECT_NAME`, `EDITION_PORT`, `ATLAS_PUBLIC_ORIGIN`) are in `.env`, where Docker Compose reads them; `settings.json` names only the target and does not repeat them.

The owner account comes from the first-run setup wizard (DG-401), which is not shipped yet: until then the stack answers ready, but nobody can sign in.

## Step 3: `smoke.sh`

```sh
./smoke.sh [<image>:<tag>] [docker compose up options]      # for example: ./smoke.sh --pull never
```

It starts the image just built as a throwaway stack of `deploy/compose` and asks it for readiness:

1. `docker compose -p <project> --env-file <env file> -f deploy/compose/compose.yaml up --wait [options]`, with `EDITION_IMAGE` set to the tag. The project is `ATLAS_SMOKE_PROJECT`, by default the deployment's project with `-smoke` appended. The deployment's project is read as Docker Compose reads it: a `COMPOSE_PROJECT_NAME` exported in the calling shell, else the env file's (a line may start with `export` and use `:` for `=`; blanks removed; a quoted value up to its closing quote, an unquoted one up to a `#` comment; lower case), else compose.yaml's default `atlas-edition`. Because the smoke stack is removed with its volumes, it refuses a smoke project equal to the shell's or the env file's name, a smoke project that does not end in `-smoke`, and `-p` or `--project-name` among the options.
2. `docker compose ... port atlas 8080`, then `curl -fsS http://<that address>/health/ready`.
3. Always, pass or fail: `docker compose ... down -v --remove-orphans`. The stack's database and certificates go with it; the deployment is not touched.

`up --wait` waits as long as the services' health checks allow, and longer for a container that never starts; pass `--wait-timeout <seconds>` among the options to bound it. `ATLAS_SMOKE_PORT` publishes the stack on another port than the env file's `EDITION_PORT`, which a machine running the deployment needs. A value in the calling shell wins over the env file's. The tag defaults to `.atlas-release/tag`; on success it is written to `.atlas-release/ready` and printed as the last line. On failure it prints the stack's state and the app's last log lines. Exit 0 ready; 1 a failed step (`up --wait`, the port, the smoke request); 2 wrong usage: no tag, a tag not of C6, no env file, no curl, the deployment's project name, a smoke project not ending in `-smoke`, or a project option.

## Step 4: `push.sh`

```sh
docker login <registry>       # once, with the edition registry's credentials
./push.sh [<image>:<tag>]
```

It runs `docker push <image>:<tag>` and prints the digest the image was pushed as, `<image>@sha256:<64 hex>`: the one in `docker push`'s answer, or, if that has none, the single digest Docker recorded for that image (`docker image inspect`, `RepoDigests`). The tag defaults to `.atlas-release/ready`, so by default only an image that passed step 3 is pushed. Only the C6 tag is pushed; it is never moved, and the moving tags `stable` and `edge` are refused, as is any tag not of C6. The digest is written to `.atlas-release/digest` and printed as the last line. Exit 0 pushed; 1 `docker push` failed, or Docker named no single digest; 2 wrong usage: no tag, a tag not of C6, or more than one argument.

## Step 5: the deploy kit, `deploy/deploy.sh <target>`

```sh
./deploy/deploy.sh <target> [<image>@sha256:<digest>] [target options]
```

One command for every target (DG-402). `<target>` is a folder of `deploy/` (C4) holding `settings.json`, whose `"target"` must be the folder's name, and the target's own `deploy.sh`, which the entry runs with the remaining arguments. A name that is no such folder (lower-case letters, digits and `-` only), no name, or a `settings.json` that names another target exits 2 and lists the targets; nothing runs. Every target refuses a tag: only `<image>@sha256:<64 hex>`. The digest defaults to `.atlas-release/digest`. What each target prints: `compose` the previous and the new `EDITION_IMAGE`; `azure` the digest, the operations and render images of its env file, and the registry task's run ID with the command for its log. No target prints any other value of its env file. The last line printed is the digest. Exit 0 rolled out; 1 a failed step, or (`compose`) another rollout holds the lock; 2 wrong usage.

### The target `compose`

```sh
./deploy/deploy.sh compose [<image>@sha256:<digest>] [docker compose up options]
```

It rolls the edition out by digest on the machine it runs on, and switches the app only to an image that answered first:

1. It checks the env file (`deploy/compose/.env`, or `ATLAS_ENV_FILE`, taken from where the command was started): a symbolic link is refused (the rewrite below would replace the link, not its target), and so is a file with no or several `EDITION_IMAGE` lines. Before it reads the file, it removes any permission the file grants its group or others (`chmod go=`, so `644` becomes `600`) and says so; a file it cannot restrict is refused (exit 2). It then takes the rollout lock (DG-522): the folder `.atlas-rollout.lock` beside the env file, created atomically, with an `owner` file naming the process, its start time (UTC) and the digest it rolls out. While another rollout holds it, the command exits 1 naming that rollout and changes nothing. A lock whose process no longer runs is not taken over: the command exits 1 with the `rm -r` line that removes it. The lock is released however the command ends, by success, failure or interruption (HUP, INT, TERM); only a rollout killed outright (`kill -9`) leaves it. It prints the previous value.
2. **The candidate.** `docker compose --env-file <env file> -f compose.yaml --profile rollout up --wait [options] candidate`, with `EDITION_IMAGE` set to the digest in its own environment (it wins over the env file's) and `COMPOSE_PROJECT_NAME` and `EDITION_PORT` removed, so the env file's project and port are used. The candidate's dependencies start first, so the migration and the grants run with the env file's operations image before the candidate starts. The running app is not touched. It reads the release the image's labels name (`org.opencontainers.image.version`, `org.atlas.build`, `org.opencontainers.image.revision`; `docker image inspect`) and checks that the candidate container runs the digest (`docker inspect`, `.Config.Image`), that `/api/version` answers exactly that release (`"release":{"version":…,"build":…,"commit":…}`) and that `/health/ready` answers. Both requests are asked from inside the candidate's own container (`docker compose exec -T candidate node …`, the image's Node.js fetching `http://127.0.0.1:8080`), since the candidate publishes no port. It then removes the candidate.
3. If anything in step 2 fails, or the command is interrupted (HUP, INT, TERM) before the switch, it removes the candidate and exits 1 saying that the app was not switched: the app keeps running its image, and the env file is unchanged. The migration and the grants may already have run with the env file's operations image, and the render service follows the env file's `ATLAS_RENDER_IMAGE`, as on every `docker compose up`.
4. **The switch.** It replaces the one `EDITION_IMAGE` line of the env file with the digest, through a temporary file renamed over it, so the file is never half written. The rewritten file is a new file: mode 600, owned by the user who ran the command. Every other line stays as it was, and a file with CRLF lines keeps them. `settings.json` names only the target; the env file is where Docker Compose reads the image.
5. `docker compose --env-file <env file> -f compose.yaml up --wait [options]`, with `EDITION_IMAGE`, `COMPOSE_PROJECT_NAME` and `EDITION_PORT` removed from its own environment, so the env file's image, project and port are what start. Other values exported in the calling shell, the `ATLAS_*` keys among them, still win over the env file's, as with any `docker compose up`. Then the app is checked as the candidate was, through its own port on the host with curl: the digest, the release on `/api/version`, `/health/ready`.

A failure after the switch prints how to roll back: the command `deploy/deploy.sh compose <previous EDITION_IMAGE>` (absolute path) when the previous value is a digest, otherwise "set EDITION_IMAGE=<previous value> in <env file, absolute path> and run docker compose up --wait". It does not roll back by itself, because the new release's migrations have run. Exit 0 rolled out; 1 another rollout holds the lock (nothing changed), the candidate failed (the app not switched) or a step after the switch failed; 2 wrong usage: no digest, a tag or a malformed digest, no env file, an env file that is a symbolic link or without exactly one `EDITION_IMAGE` line, or no curl.

### The target `azure`

```sh
./deploy/deploy.sh azure [<image>@sha256:<digest>]
```

It rolls the edition out to an existing Azure Container Apps deployment (`docs/deploy-to-azure.md`) as the edition's own act: it deploys images that are already published, never builds one and never runs because Atlas published a release. The deploy runs as a registry task in the edition's own registry, under that task's managed identity. `deploy/azure/` holds:

| File                | What it is                                                                                                                                        |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `settings.json`     | The deployment's names (subscription, resource group, registry, task, app); no secret, no image.                                                  |
| `env.example`       | `ATLAS_OPS_IMAGE`, `ATLAS_RENDER_IMAGE` and `ATLAS_CONVERT_IMAGE` (or `none`), the Atlas release's images by digest in the deployment's registry. |
| `release-task.yaml` | The registry task: one step, `release.sh`, in the Azure CLI image, under the task's managed identity.                                             |
| `deploy.sh`         | Starts the task and waits for its run.                                                                                                            |
| `release.sh` …      | `release.sh`, `rollout.sh`, `render-release.sh`, `convert-release.sh`, `job.sh`, `current-release.sh`, `lib.sh`: the deploy step.                 |

The deploy step is the code in `edition-template/deploy/azure/`. `scripts/deploy/` of Atlas holds byte-identical copies of all its scripts but `deploy.sh` (regular files, never symbolic links, which a registry task's clone, a build context, an archive or a Windows checkout may drop; `scripts/tests/deploy-scripts.test.mjs` fails on any difference, so a change is made in both). The edition's task is given all three images, the edition image and the Atlas release's operations and render images, each `<login server>/<repository>@sha256:<64 hex>` of the deployment's own registry, and refuses anything else before production changes. The Atlas release's convert image is the fourth, the same way, or `none` when the deployment runs no convert service (`convertService`, off by default); a deployment that runs it while the edition names `none` (or no line) stops before the app changes (DG-578). The operator's sequence around it (read the manifest, back up, stop the writers before a migration, recover by restoring to a new server) is in [release artifacts](release-artifacts.md#deploying-a-published-release).

Once per deployment: push the edition image to the deployment's registry (`push.sh` with `EDITION_REGISTRY` that registry), import the Atlas release's `atlas-ops`, `atlas-render` and, with the convert service, `atlas-convert` by digest (`az acr import`, digests from its release manifest) and name them in `deploy/azure/.env`, fill in `settings.json`, and create the task from the edition repository (the command is at the top of `release-task.yaml`). Steps 2 and 4 are not task steps: the edition image's build arguments come from its builder (`atlas edition args`), which a registry build step cannot run first, so `build.sh`, `smoke.sh` and `push.sh` run on a machine with Docker.

`deploy.sh` reads `subscription`, `resourceGroup`, `registry`, `registryTask` and `containerApp` from `settings.json` (a placeholder or a name with other characters than letters, digits, `.`, `_`, `-` exits 2) and the image lines from the env file (read, never run; `ATLAS_CONVERT_IMAGE` may be missing or `none`). It runs `az acr task run` with those values as `--set` values and waits, with `az acr task show-run`, until the run ends; `ATLAS_DEPLOY_TIMEOUT_SECONDS` (default 9000) and `ATLAS_DEPLOY_POLL_SECONDS` (default 30) bound the wait. In the registry, `release.sh` waits for older runs of the task, names the release `1.<yymmdd>.<hhmmss>` and refuses one not newer than production, runs the migration and the grants with the operations image and points the other jobs at it, moves the render and convert services, then `rollout.sh` starts the digest as a revision without traffic, checks `/health/ready`, `/api/version` (the release it named), `/api/session` and `/mcp`, and moves the traffic only then; a failed check after the switch moves it back. Exit 0 the run succeeded; 1 it failed, was cancelled or did not end in time (it may still be running), with the `az acr task logs` command for its log; 2 wrong usage.

## Backup and restore

Atlas's own daily jobs (`server/managed/daily-jobs.mjs`: retention and the like) run inside the app, once a day, and need no schedule. The backup is different: an operations job outside the app (contract E2), which commits the current YAML of every document to a separate private Git repository over SSH (`scripts/backup-nightly.mjs` in the operations image, as the `atlas_backup` account). Each target runs it daily at 02:00 UTC.

| Target    | Schedule                                                                                                                         | Where it is defined                                                                                                    |
| --------- | -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `compose` | The host's: `atlas-backup.timer` (systemd, `OnCalendar=*-*-* 02:00:00 UTC`, `Persistent=true`) or `backup.cron` (`CRON_TZ=UTC`). | `deploy/compose/`: `backup.sh` runs the service `backup` once.                                                         |
| `azure`   | The Container Apps job `<app>-backup`, cron `0 2 * * *` (UTC), one attempt per day.                                              | The deployment (`infra/azure/main.bicep`, `backupSchedule`); `release.sh` moves it to each release's operations image. |

For `compose`, set `ATLAS_BACKUP_GIT_URL` (an SSH URL) and `ATLAS_BACKUP_GIT_SSH_KEY` (the repository's deploy key with write access, one double-quoted line with `\n` for each line break; `env.example` has the command) in the env file, copy `atlas-backup.service` and `atlas-backup.timer` to `/etc/systemd/system/` with the edition's folder and user filled in, and `systemctl enable --now atlas-backup.timer`; or install `backup.cron` with `crontab -e`. `deploy/compose/backup.sh` runs one backup by hand and exits with its status. The job's database password is `ATLAS_DB_BACKUP_PASSWORD`; its tenant is the fixed one of Atlas's own sign-in.

**Restore.** The documents come back from the backup repository as `docs/managed-runbooks.md`, "8a. Documents from the nightly git backup", describes: `scripts/restore-managed.mjs` previews, then applies a reviewed plan, adding each backed-up document as a new version or bringing back a deleted one; nothing is overwritten in place. It runs from an Atlas checkout on a machine that reaches the database; on `compose` the database has no published port, so it runs on the same machine against a port the operator publishes for the restore only. A lost or corrupted database is restored from a database backup, never from the Git backup: on `azure` the point-in-time restore of runbook 8b; on `compose` a `pg_dump` of the `db` service (`docker compose exec -T db pg_dump -U postgres -Fc atlas > atlas.dump`, scheduled by the operator like the backup; the kit does not schedule it), restored with `pg_restore` into the `db` service with the app stopped (`docs/local-operations.md` shows both commands). Neither restore has run against a deployment rolled out by the kit (DG-456).

## The workflow file

`.github/workflows/release.yml` runs the same five steps in GitHub Actions. It is disabled: the job is `if: false`, and a manual dispatch is its only trigger. An edition enables it in its own repository; in this repository it lies inside `edition-template/`, where GitHub never runs it.

Each `run:` step is exactly one of the four commands above, in their order, with no input argument (step 5 names its target, `compose`), so no step exists only in the workflow; each reads what the step before it recorded in `.atlas-release/`. The only other steps provide what a machine running the steps by hand already has: a checkout (`actions/checkout`) and a registry sign-in (`docker/login-action`), each pinned by commit. The sign-in reads the repository variables `EDITION_REGISTRY` and `EDITION_REGISTRY_USER` and the secret `EDITION_REGISTRY_TOKEN`; the file holds no value.

Before enabling it:

- Steps 3 and 5 run `deploy/compose` on the runner's own Docker, so the job runs on a self-hosted runner on the machine the edition is deployed to, labelled `atlas-edition`. For the target `azure`, step 5 becomes `./deploy/deploy.sh azure` on a runner signed in to Azure.
- The checkout removes files git does not track, so the filled-in env file lives outside it, at the path in the repository variable `ATLAS_ENV_FILE`.
- The repository variable `ATLAS_SMOKE_PORT` names a free port, so the step 3 stack does not take the running deployment's `EDITION_PORT`.
