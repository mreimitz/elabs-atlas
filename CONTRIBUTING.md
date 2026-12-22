# Contributing to Atlas

Thank you for helping with Atlas. This is a community open-source project under the [Apache License 2.0](LICENSE). Contributions are welcome from people who use Atlas, host it, write organization packs, improve the file formats, or work on the hosted server and its MCP endpoint.

By taking part you agree to follow the [Code of Conduct](.github/CODE_OF_CONDUCT.md). Questions go to [Discussions, Q&A](https://github.com/mreimitz/elabs-atlas/discussions/categories/q-a). Ideas and larger proposals go to [Discussions, Ideas](https://github.com/mreimitz/elabs-atlas/discussions/categories/ideas). Bugs go to [issues](https://github.com/mreimitz/elabs-atlas/issues/new/choose). Security reports stay private: follow [SECURITY](.github/SECURITY.md).

## What Atlas is

Atlas is a self-hosted workspace for diagrams, charts, illustrations, whiteboards, documents, tables and stories. YAML and Markdown are the source of truth. People and AI assistants work on the same assets. Atlas itself calls no model and stores no model key.

Read [README.md](README.md) for the product tour and [PRODUCT.md](PRODUCT.md) for product policy. File-format contracts live in [`docs/`](docs/), starting with [dialect v1](docs/dialect-v1.md).

## Local development

You need **Node.js 22.15 or newer**, **pnpm 9.15.4** (through Corepack) and **Docker**. Docker runs the PostgreSQL database that `pnpm dev` starts, and the images that `pnpm local` builds. Use current Chrome or Edge.

```sh
corepack enable
pnpm install --frozen-lockfile
node scripts/build-managed-engine.mjs   # once per fresh checkout: builds the content engine the tests load
pnpm dev                                # hosted Atlas with test sign-in
```

`pnpm dev` starts PostgreSQL in Docker, the hosted API server and the Vite frontend, and seeds example content. Open http://localhost:6181 (the active pack's `devPort`; 6181 is the default). Choose **Sign in** and pick a test user such as **Bea Author**. The example content and the test users exist only on your machine. Do not expose this development server: it signs people in with those test identities.

Useful variants, all listed in [Run and deploy Atlas](docs/run-and-deploy.md):

```sh
pnpm dev --no-seed                 # start without the example content
pnpm dev:managed:reset --yes       # delete the development database
pnpm local                         # production images on Docker, no sign-in, http://localhost:9080 by default
pnpm local:stop                    # stop the Docker stack; the data stays
```

`pnpm local` is the Compose stack in [`compose.yaml`](compose.yaml). Start it with `pnpm local`, which reads the pack's local Docker names and ports. Details: [local Docker stack](docs/managed-server.md#local-docker-stack-dg-102).

## Checks

Start with the narrowest check that covers your change. List every command you ran, and its result, in the pull request.

| Command               | What it does                                                                                           |
| --------------------- | ------------------------------------------------------------------------------------------------------ |
| `pnpm words:check`    | Fails when an organization's name appears outside that organization's pack folder. Run it on any text. |
| `pnpm format:check`   | Prettier. Run `pnpm format` to fix.                                                                    |
| `pnpm gate`           | Checks on the files you changed and the unit tests they reach.                                         |
| `node --test <file>`  | One unit test file, while you debug. Most unit tests live in `scripts/tests/`.                         |
| `pnpm typecheck`      | TypeScript, no emit.                                                                                   |
| `pnpm lint`           | ESLint.                                                                                                |
| `pnpm planning:check` | Validates the planning bundle, when your change touches `planning/`.                                   |
| `pnpm lint:claude`    | Validates the agent instruction package, when you touch `.claude/`.                                    |

`pnpm test` is the whole Node unit suite. `pnpm check` runs typecheck, ESLint, that suite, the production build and the UI audit. Locally those two commands are proof runs: they start only when the test supervisor runs them. Contributors run `pnpm gate` and focused `node --test` files. GitHub Actions runs `pnpm check` in the `verify` job.

The full proof (`pnpm check`, `pnpm gate --full`, the database suites and the browser walk) is long and runs on the maintainers' side before a change lands. GitHub Actions also runs `compat-corpus` on every push and pull request. The PostgreSQL and browser jobs run when a maintainer starts them. [How the checks are organized](docs/testing.md) explains the rest.

Every bug fix comes with a test that fails without the fix. A change to what users see needs a browser check, described in the pull request. If a check you cannot run locally is relevant, say so.

## Where the code lives

`planning/` is the maintainers' Open Knowledge Format ledger (research, roadmap, delivery records). Newcomers can ignore it until a maintainer points you at an item. What the software does, and how to run it, is in `docs/`.

| Path                | What it holds                                                                                                                                                                         |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/`              | The browser app: parsing and validation (`src/spec/`), authoring state, catalog, editor, layout, lenses, stories, documents, whiteboards, charts and the published viewer.            |
| `server/`           | Shared server modules and the production runtime in `server/managed/`.                                                                                                                |
| `mcp/`              | Authoring skills under `mcp/skills/` and the MCP README. The live endpoint is the hosted server's `/mcp`.                                                                             |
| `pack/`             | Organization packs. Upstream ships `pack/neutral/`. A pack holds data and styling only: theme, wording, catalog, icons, starters. See [organization pack](docs/organization-pack.md). |
| `schema/`           | JSON Schema for the file formats, the pack manifest, the hosted API and related contracts. Diagram schemas are generated (`pnpm schema:build`).                                       |
| `services/`         | Sidecar services: `services/render/` (story PDF) and `services/convert/` (document import).                                                                                           |
| `tests/`            | Browser harnesses, layout checks and fixtures. Unit tests are mostly `scripts/tests/*.test.mjs`.                                                                                      |
| `docs/`             | Current contracts: file formats, hosted server, MCP, packs, deploy and testing.                                                                                                       |
| `scripts/`          | Dev, build, gate, release and test runners.                                                                                                                                           |
| `edition-template/` | Template for an organization's own edition repository (pack plus a pinned Atlas release). It holds no Atlas source. See [edition repository](docs/edition-repository.md).             |

`workspace/` and `catalog/` hold real user data. YAML there is the source of truth, including comments and key order.

## Good ways to contribute

- **Bug fixes.** Open an issue with the bug report form, or send a pull request for a small, clear fix with a test.
- **Organization packs and themes.** A pack lives in `pack/<id>/` and follows [organization pack](docs/organization-pack.md). Theme tokens are generated with `pnpm theme:tokens`. The design notes are in [DESIGN.md](DESIGN.md).
- **Icon sets.** Base sets live in `public/icons/<set>/` and are indexed with `pnpm icons:index`. A pack adds its own sets under `pack/<id>/icons/<name>/`.
- **Asset kinds.** Diagrams, charts, illustrations, whiteboards, documents, tables and stories each have a format in `docs/` and a kind in `server/managed/asset-kinds.mjs`. Keep the authored source, the editor and the published view in step.
- **MCP tools and skills.** Hosted tools are documented in [hosted MCP](docs/managed-mcp.md). Skills live in `mcp/skills/`. A new hosted capability needs a matching MCP tool or a recorded reason it does not.
- **Docs and examples.** Fix a command, a path or a contract in `docs/` when the software changes. Starter content belongs in the pack (`pack/neutral/workspace/` upstream).
- **AI-assisted work.** Much of Atlas is built with coding agents. Point your assistant at [AGENTS.md](AGENTS.md). You are responsible for every line you submit.

Small fixes (a typo, a clear bug with a test) can go straight to a pull request. Anything larger — a feature, a file-format change, a new dependency — starts as a thread in [Discussions, Ideas](https://github.com/mreimitz/elabs-atlas/discussions/categories/ideas). A maintainer agrees on the direction before you invest the work. Accepted proposals are recorded in the planning bundle; see [GOVERNANCE](.github/GOVERNANCE.md).

## Pull requests

1. Fork the repository and branch from `main`.
2. Keep one change per pull request, with a short description of what changes for the user and why.
3. Run the checks your change reaches (`pnpm words:check`, `pnpm format:check`, `pnpm gate`, and any focused tests) and list them with their results.
4. Fill in the [pull request template](.github/pull_request_template.md).
5. A maintainer reviews the change, may ask for edits, and merges it when the checks pass. [CODEOWNERS](.github/CODEOWNERS) names who is asked to review.

By submitting a contribution you license it under the Apache License 2.0, the same license as the rest of the repository. Keep third-party notices intact ([NOTICE](NOTICE), [icon notice](THIRD_PARTY_ICONS.md)).

## Getting help

See [SUPPORT](.github/SUPPORT.md). How decisions are made: [GOVERNANCE](.github/GOVERNANCE.md). Who maintains the project: [MAINTAINERS](.github/MAINTAINERS.md).
