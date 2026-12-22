---
description: Run the Atlas quality gates (product, instruction package, planning bundle, hooks) and report honestly
argument-hint: "[fast] — fast checks only what changed (pnpm gate)"
allowed-tools: Bash(pnpm gate), Bash(pnpm gate --full), Bash(pnpm format:check), Bash(pnpm check), Bash(pnpm typecheck), Bash(pnpm lint), Bash(pnpm test), Bash(pnpm lint:claude), Bash(pnpm planning:check), Bash(pnpm hooks:test), Bash(git status:*)
---

Run the definition-of-done gates and report what actually happened.

The full run below belongs to the test supervisor, at night (`.claude/CLAUDE.md`, "Checks"). In any
other session run `pnpm gate`, as with `fast`, and report the full run as not run. Never add the
proof mark yourself.

```bash
pnpm gate --full        # in order, stopping at the first failure:
                        #   words:check, fork:check, format:check, lint:claude,
                        #   planning:check, hooks:test,
                        #   check (typecheck, ESLint, Node tests, production build, brand-ui audit)
```

A green run stamps the exact working tree; on an unchanged tree it reports that stamp instead of
running again. Pass `--force` only when the owner asks for a fresh run. With `fast`, run
`pnpm gate` instead (changed files and the unit tests that reach them) and say the build, the
whole suite and the checks of unchanged folders were not run. Set `NODE_OPTIONS=--max-old-space-size=4096` if the build runs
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
