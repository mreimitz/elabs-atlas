# Contributing to Atlas

Thank you for taking an interest. This page covers how to build and test Atlas, how to propose a change, and how to open a pull request. By taking part you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

Atlas needs **Node.js 20 or newer, pnpm 9.15.4 (through Corepack) and Docker**. Docker runs the PostgreSQL database that `pnpm dev` starts.

## Build and run

```sh
corepack enable
pnpm install --frozen-lockfile
node scripts/build-managed-engine.mjs   # once per fresh checkout: builds the content engine the tests load
pnpm dev                                # hosted Atlas with test sign-in
```

`pnpm dev` seeds example content and offers test users on the sign-in page. The [README](../README.md) lists the options.

## Test

Start with the narrowest check that covers your change.

| Command               | What it does                                                         |
| --------------------- | -------------------------------------------------------------------- |
| `pnpm gate`           | Checks on the files you changed and the unit tests they reach.       |
| `node --test <file>`  | One unit test file, while you debug.                                 |
| `pnpm typecheck`      | TypeScript, no emit.                                                 |
| `pnpm lint`           | ESLint.                                                              |
| `pnpm format:check`   | Prettier (run `pnpm format` to fix).                                 |
| `pnpm planning:check` | Validates the planning bundle, when your change touches `planning/`. |
| `pnpm lint:claude`    | Validates the agent instruction package, when you touch `.claude/`.  |

The full proof (`pnpm check`, `pnpm gate --full`, the database suites and the browser walk) is long and runs on the maintainers' side before a change lands. [How the checks are organized](../docs/testing.md) explains them. If a check you cannot run locally is relevant, say so in your pull request.

Every bug fix comes with a test that fails without the fix. A change to what users see needs a browser check, described in the pull request.

## Propose a change

1. **Small fixes** (a typo, a clear bug with a test): open a pull request directly.
2. **Anything larger** (a feature, a change to the file format, a new dependency): start a thread in [Discussions, Ideas](../../../discussions/categories/ideas) first and describe the problem you want solved. Questions go to [Discussions, Q&A](../../../discussions/categories/q-a); issues are for bugs. A maintainer agrees on the direction before you invest the work. Accepted proposals are recorded by a maintainer in the planning bundle (see [GOVERNANCE](GOVERNANCE.md)).
3. **Security problems** are never reported in public: follow [SECURITY](SECURITY.md).

Read the [file format documents](../docs/dialect-v1.md) and [PRODUCT.md](../PRODUCT.md) before changing how Atlas behaves. Work that is only partly delivered is not described as shipped.

## Open a pull request

1. Fork the repository and branch from `main`.
2. Keep one change per pull request, with a short description of what changes for the user and why.
3. Run the checks above that your change reaches and list them, with their results, in the pull request description.
4. Fill in the pull request template. A maintainer reviews it, may ask for changes, and merges it when the checks pass.

The repository's GitHub Actions workflows are currently switched off, so checks run locally and on the maintainers' side. [CODEOWNERS](CODEOWNERS) names who is asked to review.

## Working with an AI assistant

Much of Atlas is built with coding agents. [AGENTS.md](../AGENTS.md) and the skills under `.claude/` describe the rules they follow; they apply to your assistant too. You are responsible for every line you submit, whoever wrote it.

## Getting help

See [SUPPORT](SUPPORT.md).
