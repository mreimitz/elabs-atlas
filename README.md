# Atlas

**One home for the diagrams, illustrations, documents and stories that people and AI assistants make together: in your company's design, under your access control, and outside any single AI tool.**

Atlas is an open-source workspace you host yourself. People create architecture, data and process diagrams, illustrations, written documents and presentable stories, share them folder by folder with colleagues on the same server, review changes and publish them with their full history. AI assistants work on the same assets through Atlas's MCP endpoint, each one acting as the person whose API key it uses.

### Why Atlas

- **Spend tokens on content, not layout.** Diagrams and illustrations are short declarative YAML and documents are Markdown: you, or your assistant, say what exists and how it connects, and Atlas does the layout and the styling. An assistant writes a few dozen lines instead of coordinates, colors and fonts, so the same budget buys more substance.
- **One design across every asset.** The organization's theme, fonts, logo and document designs apply to every diagram, document and story automatically. Whoever wrote it, person or model, it looks like it came from the same company.
- **You own the asset, not the model or the harness.** Diagrams and documents made inside a frontier AI platform's chat or canvas stay in that platform. In Atlas they sit on your own server, with permissions, history and review, and any MCP client can open them. Switch models or assistants tomorrow and your work stays where it is.
- **The right model for each job.** Because the asset lives in Atlas rather than in the assistant, several clients and models can work on the same diagram or document: one drafts, another reviews, a person finishes. Atlas itself calls no model and stores no model key.
- **No lock-in, to an AI vendor or to Atlas.** The source is plain text you can read, compare and download. Published views export as self-contained HTML, SVG or PNG that open without Atlas, and the code is Apache 2.0.

Atlas is licensed under the [Apache License 2.0](LICENSE); see [NOTICE](NOTICE) and the [icon notice](THIRD_PARTY_ICONS.md) for third-party material.

![Atlas home: your personal area, shared folders and the public library beside a welcome page](docs/images/readme-home.png)

## What you can do with Atlas

- **Write a diagram as text, see it drawn.** Each diagram is a short YAML file: zones, nodes and the flows between them. The canvas next to the text updates as you type, and keeps your comments, blank lines and key order when you drag things around.
- **Reuse parts instead of redrawing them.** Pull a cloud service or a product from the catalog, or embed another diagram as a component; when the source changes, every diagram that uses it can follow.
- **Show the same system two ways.** A technical view for engineers and a visual view for everyone else, both drawn from one file, so they never drift apart.
- **Tell a story.** Arrange diagrams, slides and figures into scenes and routes, present them live with a presenter and an audience screen, or print them as a PDF.
- **Work together.** Keep drafts private, share folders, propose a change, review it and publish it with its history. Comments sit on the diagram or document they are about.
- **Publish anywhere.** Export a self-contained interactive HTML page, SVG or PNG that opens without Atlas.
- **Let an AI assistant help.** Connect any MCP client with a personal API key; it reads and writes diagrams, documents and stories as you, under your permissions.

![A diagram's YAML on the left and the drawn canvas on the right](docs/images/readme-yaml-and-canvas.png)

![A story with two routes, each a row of scenes, ready to present](docs/images/readme-story.png)

## What you can build

Every picture below is a real Atlas diagram or document, drawn from its YAML or Markdown in the hosted app.

**Architecture: a data platform in five stages.** Zones for sources, ingestion, storage, transformation and visualization, with the flows between them.

![Architecture diagram of a data platform: sources, ingestion, storage, transformation and dashboards](docs/images/readme-data-platform.png)

**Architecture with catalog products: real-time analytics.** A streaming pipeline from an operational database through change capture and Kafka into ClickHouse Cloud, using products from the catalog.

![Architecture diagram of a real-time analytics pipeline built from catalog products](docs/images/readme-realtime-analytics.png)

**Data model.** An entity-relationship diagram of an order-to-cash domain, grouped into areas, with keys and relationships.

![Entity-relationship diagram of customers, orders, payments and products](docs/images/readme-data-model.png)

**Process.** A swimlane flow with a role per lane, decisions and loops: here, releasing a data model change.

![Swimlane process diagram for releasing a data model change, with three roles](docs/images/readme-process.png)

**Sequence.** Messages between participants over time: here, the OAuth 2.0 authorization code flow with PKCE.

![Sequence diagram of the OAuth 2.0 authorization code flow with PKCE](docs/images/readme-sequence.png)

**Marketecture.** A capability map for a non-technical audience, edited as YAML on the left and drawn on the right.

![Capability map in the visual view, with its YAML beside it](docs/images/readme-capability-map.png)

**Illustration.** Isometric figures with numbered steps that a reader can walk through one at a time.

![Isometric illustration of a data platform as five stacked layers, with the top layer highlighted](docs/images/readme-illustration.png)

**Document.** A solution design written in Markdown from a template, with guidance for each section and the formatted page beside the editor.

![A solution design document being edited, with its formatted preview beside it](docs/images/readme-document.png)

Atlas also draws trees, and tells stories from any of these; **New asset** lists every kind with a starter.

## Try it in five minutes

You need Node.js 20 or newer, Docker, and Chrome or Edge.

```sh
corepack enable
pnpm install --frozen-lockfile
node scripts/build-managed-engine.mjs
pnpm dev
```

Open http://localhost:6181, choose **Sign in**, pick the test user **Bea Author**, and open a diagram under **Personal**. The example content and the test users exist only on your machine.

## Status

This repository is the neutral core: it names no organization and runs with the neutral organization pack in [`pack/neutral/`](pack/neutral/). Sign-in in this version is Microsoft Entra ID only, for your own tenant, on Azure or on your own servers with Docker. Other sign-in systems are not supported yet.

## Requirements

Node.js 20 or newer, pnpm 9.15.4 (through Corepack) and Docker (for PostgreSQL and the container images).

## Run it on a developer machine

```sh
corepack enable
pnpm install --frozen-lockfile
node scripts/build-managed-engine.mjs   # once per fresh checkout: builds the content engine the tests load
pnpm dev                                # hosted Atlas with test sign-in at http://localhost:<devPort>
```

`pnpm dev` starts PostgreSQL in Docker, the hosted API server and the Vite frontend, and seeds example content. Choose **Sign in** and pick one of the test users (Alex Admin, Bea Author, Chris Colleague, Dana Reviewer); they exist only on your machine. Development secrets are kept in `~/<devStateDir>/`, outside the repository. Ports and Docker names (`<devPort>`, `<devStateDir>` and the others written so here) come from the active organization pack's local settings; the defaults are app 6181, database 55329, Docker stack 9080, Entra stack 9443 ([Local ports and Docker names](docs/organization-pack.md#local-ports-and-docker-names)). It also starts the story PDF renderer and, when the converter image is built (`pnpm image:convert`), PDF and Office file import; the start banner says whether each is on. Use current Chrome or Edge: sign-in relies on secure cookies over `http://localhost`, which Safari drops. Do not expose the development server to the internet. Details: [hosted mode on a developer machine](docs/managed-server.md#hosted-mode-on-a-developer-machine).

```sh
pnpm dev --no-seed               # start without the example content
pnpm dev --no-render --no-convert  # start without the story PDF renderer or the file converter
pnpm dev:managed:reset --yes     # delete the development database
pnpm gate                        # changed-file checks and the unit tests they reach
pnpm check                       # typecheck, lint, all unit tests, production build
```

How the checks are organized: [testing](docs/testing.md).

## Run it in Docker without sign-in

`pnpm local` runs the production image locally against PostgreSQL 16 over TLS, with a thin local layer that signs everyone in as one local administrator. Open http://localhost:<dockerPort> in Chrome or Edge. The port is published on 127.0.0.1 only; anyone who can reach that address can read and change everything.

```sh
pnpm local                     # start or update
pnpm local:stop                # stop; your diagrams stay
pnpm local:stop -v             # stop and delete the database and its secrets
```

Details: [local Docker stack](docs/managed-server.md#local-docker-stack-dg-102) and [local operations](docs/local-operations.md).

## Run it with Microsoft sign-in

A second stack runs the unchanged production image with Entra ID sign-in at https://localhost:<entraPort>. You need an app registration in your own tenant; copy `infra/local-entra/entra.env.example` to `.env.entra.local` (ignored by Git) and fill in its values, then:

```sh
pnpm local:entra                                    # start or update
pnpm local:entra:admin -- --object-id <object ID>   # make a signed-in person administrator
pnpm local:entra:stop                               # stop; the data stays
```

Details: [local Docker stack with Entra sign-in](docs/managed-server.md#local-docker-stack-with-entra-sign-in) and [identity](docs/managed-identity.md).

## Deploy

- Azure: [Deploy Atlas to Azure](docs/deploy-to-azure.md), with the full reference in [managed deployment](docs/managed-deployment.md). Deployment values (tenant, groups, registry, resource names) come from the repository's deploy settings (`deploy/azure/settings.json`), never from code or the pack.
- Your own servers: build the images with `pnpm image:managed` and `pnpm image:ops` and run them as in [the managed server guide](docs/managed-server.md); operations are in [runbooks](docs/managed-runbooks.md).

On GitHub, the CI workflow in `.github/workflows/` checks every push and pull request; the release workflows are switched off.

## Make it yours

An organization changes its **theme** and **seed content** and nothing else. Both live in one folder, `pack/<id>/`: name and product wording, theme, fonts, logo, catalog, icon sets, starters, document decorations and deploy settings. A pack holds data and styling only, never code. The contract, the layering rule and what a fork does are in [organization pack](docs/organization-pack.md).

## Documentation

- [Product description](PRODUCT.md) and [design system](DESIGN.md)
- File format: [YAML dialect v1](docs/dialect-v1.md) (and [v0](docs/dialect-v0.md), [v2](docs/dialect-v2.md))
- Hosted server: [managed server](docs/managed-server.md), [platform contract](docs/managed-platform-contract.md), [storage](docs/managed-storage.md), [policy](docs/managed-policy.md)
- AI clients: [hosted MCP](docs/managed-mcp.md) and [personal API keys](docs/managed-api-keys.md)
- Releases: [release artifacts](docs/release-artifacts.md) (versions, image labels, release manifest and note)
- Catalog: [managed catalog](docs/managed-catalog.md)

The UI is built on the published `@elabs-ai/components-*` 6.0.0 packages; `src/compat/` and `patches/` bridge gaps in published dependencies until a release replaces them.

## Contributing

Work is planned in the [planning bundle](planning/index.md), an Open Knowledge Format folder managed by the tool in `.claude/okf/`. Agent instructions for Claude Code, Codex and other assistants are in [`.claude/CLAUDE.md`](.claude/CLAUDE.md) and [AGENTS.md](AGENTS.md).
