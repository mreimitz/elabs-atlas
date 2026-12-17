# Local Docker updates and GitHub backups

The Docker Desktop installation exposes **Settings → Administration → Updates** and
**GitHub backup** to its local administrator. These operations belong to the local
Docker deployment. Ordinary Vite authoring remains independent; Azure keeps its
own deployment sequence and SSH backup job.

## Setup and normal use

After upgrading the checkout, build the images sequentially, then start the services:

```sh
node scripts/local-stack.mjs local build runtime-image
node scripts/local-stack.mjs local build ops-image
node scripts/local-stack.mjs local build secrets
node scripts/local-stack.mjs local build atlas
node scripts/local-stack.mjs local build operations
pnpm local
```

Open `http://localhost:<dockerPort>`, reload, and open Settings. The initial bootstrap adds
an operations service, two generated secrets and an encrypted configuration volume.
Existing PostgreSQL data and secrets are retained. Never use `down -v` to update.

Updates default to the repository that the installation's deploy settings record (`repository.slug`; empty when none is recorded). Enter a GitHub `owner/repository`; private
repositories need a fine-grained token with Contents read permission. Atlas checks
once a day and when **Check for updates** is pressed. Only stable three-part versions
(`1.2.3` or `v1.2.3`) qualify. Installing requires **Install update… → Install and restart**.
A release is checked again before installation. Equal versions and downgrades are
refused. Release code runs on this installation: choose a trusted source.

For backups, create a separate **empty private** GitHub repository and a fine-grained
token limited to it with Contents read/write permission. Save its owner/repository,
branch and token. **Check repository access** is read-only; the first actual backup
also proves token write permission. **Back up now** works independently of the nightly
switch. Enabled backups run at 02:00 UTC, catching up after downtime. Atlas must be
running. Private drafts, Personal areas, components and editable catalog YAML are
included. Anyone who can read the backup repository can read those documents.

Blank token inputs keep the existing credential. Enter a replacement to rotate it.
The API also accepts an empty token to remove it. Tokens are never returned to the
browser or stored in browser storage. The form's token field clears after saving.

A backup exports exact current YAML bytes, the review history and a manifest, then
makes a commit only when content changed. It stops with `backup-capacity-exceeded`
above 20,000 files: GitHub no longer lists a larger tree completely, so Atlas could
not verify it. Deleted documents leave the new commit but remain in Git
history. Existing unrelated repositories, public repositories and another tenant's
backup are refused. Backup records are written only after the remote branch head is
verified. This readable document backup complements database recovery; it is not a
full database, permissions, secrets or account restore.

## API contract

The public root is `/api/v1/local-operations`; responses follow
[`schema/local-operations.v1.json`](../schema/local-operations.v1.json).

| Method | Suffix             | Request          | Result                      |
| ------ | ------------------ | ---------------- | --------------------------- |
| GET    | (none)             | No body          | 200 public status           |
| PUT    | `/updates`         | `UpdatesConfig`  | 200 public status           |
| POST   | `/updates/check`   | `{}`             | 202 public status; poll GET |
| POST   | `/updates/install` | `InstallRequest` | 202 public status; poll GET |
| PUT    | `/backup`          | `BackupConfig`   | 200 public status           |
| POST   | `/backup/check`    | `{}`             | 202 public status; poll GET |
| POST   | `/backup/run`      | `{}`             | 202 public status; poll GET |

Every request requires a managed browser session and a current administrator check.
Mutations require the exact Origin, session-bound `X-CSRF-Token`, JSON and a body
no larger than 8 KiB. Host must match the local origin. Unknown query strings,
methods and operation paths are refused; there is no general command or proxy API.
Non-administrators receive 404. Azure returns 404 for this unsupported namespace.
Errors use `{error, code, requestId}`; the UI maps fixed codes to user-facing messages.
One worker operation runs at a time; conflicting configuration or job requests
receive 409. Configuration/status updates are serialized and written atomically.

Public status contains only repository settings, credential-presence booleans,
version/check information and operation results. It never contains a token. Both
server gateway and client reject extra status properties. The internal API uses
`/v1/status` and otherwise the same suffixes; it requires a generated bearer token
and publishes no host port. A worker acceptance is not completion: poll until the
state leaves `checking`, `installing` or `running`.

## Runtime and security boundary

The web app has neither the Docker socket, backup database credential nor the key
used to encrypt GitHub tokens. Its local-only gateway delegates a fixed allowlist
to `operations:8091`. Azure runtime modules never import this local implementation.

The operations container runs as root to access Docker Desktop's socket. That
socket grants control of Docker and its host mounts; the service is privileged
in effect despite its read-only filesystem, dropped capabilities and absent host
port. Protect access to the computer and Docker. This deployment is localhost-only
and automatically signs in as one owner, exactly as before.

The secrets bootstrap generates `ATLAS_OPERATIONS_TOKEN` for app-to-worker calls and
a separate 32-byte `ATLAS_OPERATIONS_KEY`. Only the worker mounts the key. Config is
AES-256-GCM encrypted in `operations-state`; status stores no credentials. The worker
gets the existing least-privilege `atlas_backup` account over verified PostgreSQL
TLS. GitHub tokens are transmitted over HTTPS; the backup uses GitHub's Git database
API with non-force branch updates. The existing Azure SSH transport is unchanged.

The updater resolves an approved tag to its commit, fetches that exact commit,
builds runtime, operations-job and local application images sequentially, reruns
roles/migrations/grants and replaces the app. It uses its own trusted Compose
configuration, not a downloaded Compose file. It checks readiness and exact version,
retains the previous image and restores it after a failed replacement. Database
contents are never rolled back. Before building or changing storage, the updater
compares the release's supported schema version with the running app. Releases
that change that version require an operator upgrade and are refused without
changing the app or database. This restriction keeps automatic rollback compatible
with Atlas's current exact-version readiness contract.

The operations controller stays running while the app updates so it can finish or
roll back the operation. Updating the controller itself currently requires the
bootstrap commands above. Before setup starts, an authenticated recovery journal
records the previous app and setup image identities and app environment. Failed
setup restores the previous database grants without restarting the existing app;
a failed replacement restores those grants before restarting the previous image.
On worker restart, a healthy candidate completes the interrupted update; otherwise
the worker restores the prior grants and app and verifies readiness. Recovery
failure retains the journal and blocks further operations until recovery succeeds.
This never restores database contents and does not establish PostgreSQL disaster
recovery.

## Upgrading a release that changes the schema

The in-app updater refuses a release whose supported schema version differs from
the running app ([above](#runtime-and-security-boundary)). Such a release, for
example the DG-126 release (schema 19, `server/managed/migrations/019-areas.sql`),
is an operator upgrade from the checkout: back up, rehearse on a scratch stack,
then upgrade in place. The stack is the Compose project `<dockerProject>` on
`127.0.0.1:8080`; its `db` service is PostgreSQL 16 with the database `atlas`
(tables owned by `atlas_migrator`; `atlas_runtime` and `atlas_backup` are the
other roles), and the superuser `postgres` connects from inside the container
without a password over the local socket (`infra/local/init-secrets.sh` writes
that `pg_hba.conf`). Never `docker compose down -v` the live project: it deletes
the database, the secrets and the state volumes. Migrations are forward only: a
rollback is a database restore and loses every change made after the backup.

A stack seeded before 2026-10-10 (the owner's Docker Desktop stack of 2026-10-06
is one) has the three top-level starter folders Components, Examples and
Templates with only the owner's grant, the file marker `seed-complete.json` on
the state volume, and no `starter_content` row: the database marker arrived
with DG-109 later. At its first start on the new release, before the Public
area, `start-local.mjs` records that marker from the three folders the local
owner owns (`recordLegacyRun`; each gains the reader grant for everyone signed
in, which on this single-user stack is the owner; log line
`starter-marker-recorded` with the groups found; audit
`admin.starter-content.record`), so the Public area adopts them with their ids
and documents instead of creating empty fixed children next to them. A group
whose folder is missing, or ambiguous (two top-level folders of that name), is
left alone and gets a fresh fixed child.

1. **Confirm the state.** `node scripts/local-stack.mjs local ps` lists `db`, `atlas`
   and `operations` as running, and `curl -s http://127.0.0.1:8080/health/ready`
   answers `{"status":"ready",...}` (readiness passes only when the database is at
   exactly the schema version the running image supports; the payload carries no
   version). Record the version, the root folders and the document count:

   ```sh
   node scripts/local-stack.mjs local exec -T db psql -U postgres -d atlas -Atc 'select max(version) from schema_migrations'
   node scripts/local-stack.mjs local exec -T db psql -U postgres -d atlas -Atc 'select id, name from folders where parent_id is null order by name'
   node scripts/local-stack.mjs local exec -T db psql -U postgres -d atlas -Atc 'select count(*) from documents'
   node scripts/local-stack.mjs local exec -T db psql -U postgres -d atlas -Atc 'select state, folder_ids from starter_content'
   ```

   The last query answers one row for a stack seeded on DG-109 or later, and
   nothing for an older stack (the start then records it, above).

2. **Back up.** The nightly Git backup is not a full database, so take a
   database dump:

   ```sh
   mkdir -p ~/atlas-backups
   node scripts/local-stack.mjs local exec -T db pg_dump -U postgres -Fc atlas > ~/atlas-backups/atlas-before-019-$(date +%Y%m%d-%H%M).dump
   node scripts/local-stack.mjs local exec -T db pg_restore --list < ~/atlas-backups/<file>.dump | grep -E 'TABLE public (folders|documents|starter_content|schema_migrations) '
   ```

   The file is not empty and the listing names those four tables.

3. **Build the new release's images** from the upgraded checkout, one at a time
   as in [Setup and normal use](#setup-and-normal-use). Building replaces the
   `latest` tags; the running containers keep their images until `up -d`, so do
   not run `pnpm local` for the live project yet.

4. **Rehearse on a scratch stack.** A second Compose project with its own
   volumes and port, from the same checkout and images; set the project name, the
   images' name prefix (the live project's, `dockerProject` in the pack's local
   settings) and the port as variables so the operations service sees the right project:

   ```sh
   export ATLAS_LOCAL_PROJECT=atlas-rehearsal ATLAS_LOCAL_IMAGES="$(node server/local-settings.mjs --get dockerProject)" ATLAS_LOCAL_PORT=8081
   docker compose up -d db-roles-init
   docker compose exec -T db pg_restore -U postgres -d atlas < ~/atlas-backups/<file>.dump
   docker compose up -d
   curl -s http://127.0.0.1:8081/health/ready
   docker compose exec -T db psql -U postgres -d atlas -Atc 'select max(version) from schema_migrations'
   docker compose exec -T db psql -U postgres -d atlas -Atc 'select id, name, slot, parent_id is null as root from folders where slot is not null order by slot'
   docker compose exec -T db psql -U postgres -d atlas -Atc 'select count(*) from documents'
   docker compose exec -T db psql -U postgres -d atlas -Atc 'select state, folder_ids from starter_content'
   docker compose logs atlas | grep -E 'starter-marker-recorded|public-area-ready|starter-seed'
   ```

   The roles job creates the empty database owned by the migrator; the restore
   fills it at the old version; `up -d` then runs the migration, the grants and
   the app. Expected: readiness `ready`, version `19`, six slot rows (the `Public`
   root and its children Catalog, Components, Diagrams, Examples and Templates),
   the Components, Examples and Templates ids equal to those recorded in step 1,
   the document count unchanged, one complete `starter_content` row naming
   those three ids, and one `public-area-ready` line with `"created":true`
   (after one `starter-marker-recorded` line with the three groups when step 1
   found no marker row). Open `http://localhost:8081` and open one of your
   documents.
   Then remove the scratch project, and only it:

   ```sh
   docker compose down -v
   unset COMPOSE_PROJECT_NAME ATLAS_LOCAL_PORT
   ```

5. **Upgrade in place.** `node scripts/local-stack.mjs local up -d`. The jobs
   `db-roles-init`, `migrate` (applies 019 under its advisory lock) and
   `db-grants` run again, then `atlas` and `operations` restart on the new
   images. The database, secrets and state volumes are untouched.

6. **Verify** as in step 4 against ``node scripts/local-stack.mjs local`and the pack's`dockerPort`; the ids and
the document count match step 1. The live stack's seed marker is already
complete, so the log shows `starter-seed-skipped`next to`public-area-ready`.
Reload `http://localhost:<dockerPort>` and open a document.

7. **Rollback**, only if step 6 fails. Record the failure first. Stop the app,
   recreate the database from the step 2 dump inside the running `db` container
   (never `down -v`), check out the previous release, build its images as in
   step 3 and `node scripts/local-stack.mjs local up -d`:

   ```sh
   node scripts/local-stack.mjs local stop atlas operations
   node scripts/local-stack.mjs local exec -T db psql -U postgres -d postgres -c 'drop database atlas with (force)' -c 'create database atlas owner atlas_migrator'
   node scripts/local-stack.mjs local exec -T db pg_restore -U postgres -d atlas < ~/atlas-backups/<file>.dump
   ```

## Verification boundaries

Unit and HTTP tests cover encryption, request permissions, fixed destinations,
release selection, update failures, backup byte fidelity, unchanged runs, deletion
history and rejected GitHub writes. Their fake GitHub responses do not prove a real
repository's permissions or branch protection. A real release-to-release GitHub
installation and a private-repository backup still require live acceptance evidence.
See the dated findings for the observed local Docker/browser checks.
