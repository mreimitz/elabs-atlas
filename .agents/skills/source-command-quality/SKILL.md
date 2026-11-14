---
name: "source-command-quality"
description: "Run the Atlas quality gates (product, instruction package, planning bundle, hooks) and report honestly"
---

# source-command-quality

Use this skill when the user asks to run the migrated source command `quality`.

## Command Template

Run the definition-of-done gates and report what actually happened.

```bash
pnpm format:check       # Prettier (user data and exact-text fixtures are excluded)
pnpm lint:Codex        # Codex instruction package + its formatting
pnpm planning:check     # OKF planning bundle + its tool tests
pnpm hooks:test         # .Codex/hooks tests
pnpm check              # typecheck, ESLint, Node tests, production build, brand-ui audit
```

With `fast`, run `pnpm typecheck && pnpm lint && pnpm test` instead of `pnpm check` and say the
build and UI audit were skipped. Set `NODE_OPTIONS=--max-old-space-size=4096` if the build runs
out of memory, as CI does.

Reporting rules:

- Lead with a pass/fail line per gate, from output you read. A gate you did not run is "not run",
  never "green".
- `pnpm check` is the product gate CI runs. It does **not** prove browser behaviour, the managed
  image (`pnpm build:managed && pnpm smoke:managed`), database integration
  (`node scripts/test-managed-db.mjs`), or anything in the cloud. Name which of those the change
  needed and whether they ran.
- `pnpm format:check` is a CI gate too; run it when you changed formatting-sensitive files.
- For a real failure, fix forward. Never delete a test or weaken an assertion to go green.
- Confirm `git status --short` shows only intended changes afterwards.
