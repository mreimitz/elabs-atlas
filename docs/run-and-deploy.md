# Run and deploy Atlas

How to run Atlas on a developer machine, in Docker, with Microsoft sign-in, and how to deploy it. The quick start is in the [README](../README.md#try-it-in-five-minutes).

## Current limits

This repository is the neutral core: it names no organization and runs with the neutral organization pack in [`pack/neutral/`](../pack/neutral/). Sign-in in this version is Microsoft Entra ID only, for your own tenant, on Azure or on your own servers with Docker. Other sign-in systems are not supported yet.

## Requirements

Node.js 22.15 or newer, pnpm 9.15.4 (through Corepack) and Docker (for PostgreSQL and the container images).

## Run it on a developer machine

```sh
corepack enable
pnpm install --frozen-lockfile
node scripts/build-managed-engine.mjs   # once per fresh checkout: builds the content engine the tests load
pnpm dev                                # hosted Atlas with test sign-in at http://localhost:<devPort>
```

`pnpm dev` starts PostgreSQL in Docker, the hosted API server and the Vite frontend, and seeds example content. Choose **Sign in** and pick one of the test users (Alex Admin, Bea Author, Chris Colleague, Dana Reviewer); they exist only on your machine. Development secrets are kept in `~/<devStateDir>/`, outside the repository. Ports and Docker names (`<devPort>`, `<devStateDir>` and the others written so here) come from the active organization pack's local settings; the defaults are app 6181, database 55329, Docker stack 9080, Entra stack 9443 ([Local ports and Docker names](organization-pack.md#local-ports-and-docker-names)). It also starts the story PDF renderer and, when the converter image is built (`pnpm image:convert`), PDF and Office file import; the start banner says whether each is on. Use current Chrome or Edge: sign-in relies on secure cookies over `http://localhost`, which Safari drops. Do not expose the development server to the internet. Details: [hosted mode on a developer machine](managed-server.md#hosted-mode-on-a-developer-machine).

```sh
pnpm dev --no-seed               # start without the example content
pnpm dev --no-render --no-convert  # start without the story PDF renderer or the file converter
pnpm dev:managed:reset --yes     # delete the development database
pnpm gate                        # changed-file checks and the unit tests they reach
pnpm check                       # typecheck, lint, all unit tests, production build
```

How the checks are organized: [testing](testing.md).

## Run it in Docker without sign-in

`pnpm local` runs the production image locally against PostgreSQL 16 over TLS, with a thin local layer that signs everyone in as one local administrator. Open http://localhost:<dockerPort> in Chrome or Edge. The port is published on 127.0.0.1 only; anyone who can reach that address can read and change everything.

```sh
pnpm local                     # start or update
pnpm local:stop                # stop; your diagrams stay
pnpm local:stop -v             # stop and delete the database and its secrets
```

Details: [local Docker stack](managed-server.md#local-docker-stack-dg-102) and [local operations](local-operations.md).

## Try Atlas on Docker Desktop (published images)

The current published candidate is **[0.1.0-rc.4](releases/0.1.0-rc.4/release-note.md)**. All five images are available for `linux/amd64` and `linux/arm64`; the [release manifest](releases/0.1.0-rc.4/release-manifest.json) and [immutable image references](releases/0.1.0-rc.4/image-refs.json) identify this exact release.

To try Atlas without a checkout or a build, use the one file [`deploy/docker-desktop/compose.yaml`](../deploy/docker-desktop/compose.yaml) (DG-528). Save it in an empty folder and start it there with a release number; Docker Desktop pulls the release's published images (`ghcr.io/mreimitz/atlas-local`, `atlas-ops` and the stock `postgres:16`) and builds nothing. Then open http://localhost:6190 in Chrome or Edge.

```sh
ATLAS_VERSION=0.1.0-rc.4 docker compose up -d     # start, or update to that release
docker compose down                               # stop; your diagrams stay
docker compose down -v                            # stop and delete the database and its secrets
```

- `ATLAS_VERSION` is required: there is no `latest` tag. A release number pins one release; `rc` or `stable` follows that channel ([versions](release-artifacts.md#versions)).
- `ATLAS_PORT=<port>` moves the app off 6190; the browser address follows it.
- You are signed in automatically as "Local owner", an administrator; change your display name and picture in Settings. There is one person: anyone who can reach this computer's localhost can read and change everything, so the port is published on 127.0.0.1 only.
- The Compose project is always named `atlas`, so the commands work from any folder that holds the file.
- Everything else matches `pnpm local`: PostgreSQL 16 over verified TLS with secrets generated once on first start, the same database jobs, a read-only app container. Updates and backups from the browser are not available here (they need `pnpm local`'s operations service); they answer "not available".

`atlas-local` is the release's own `atlas` image plus the local sign-in layer of `pnpm local` ([release artifacts](release-artifacts.md#images)).

## Run it with Microsoft sign-in

A second stack runs the unchanged production image with Entra ID sign-in at https://localhost:<entraPort>. You need an app registration in your own tenant; copy `infra/local-entra/entra.env.example` to `.env.entra.local` (ignored by Git) and fill in its values, then:

```sh
pnpm local:entra                                    # start or update
pnpm local:entra:admin -- --object-id <object ID>   # make a signed-in person administrator
pnpm local:entra:stop                               # stop; the data stays
```

Details: [local Docker stack with Entra sign-in](managed-server.md#local-docker-stack-with-entra-sign-in) and [identity](managed-identity.md).

## Deploy

- Azure: [Deploy your own copy of Atlas on Azure](deploy-to-azure.md), with the full reference in [managed deployment](managed-deployment.md). You deploy a published release yourself, as in [Deploying a published release](release-artifacts.md#deploying-a-published-release); Atlas's release never deploys. Deployment values (tenant, groups, registry, resource names) are your own installation's.
- Your own servers: build the images with `pnpm image:managed` and `pnpm image:ops` and run them as in [the managed server guide](managed-server.md); operations are in [runbooks](managed-runbooks.md).

## Dependencies

The UI is built on the published `@elabs-ai/components-*` 6.0.0 packages; [`src/compat/`](../src/compat/) and [`patches/`](../patches/) bridge gaps in published dependencies until a release replaces them.
