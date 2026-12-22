---
description: Check for a new brand-ui release, read what changed, plan the nine-package pin bump, execute it, and verify it honestly
argument-hint: "[version, e.g. 6.1.0 — omit to take the newest published version]"
allowed-tools: Read, Grep, Glob, Edit, Write, Bash(pnpm:*), Bash(node:*), Bash(npm view:*), Bash(git status:*), Bash(git diff:*), Bash(git log:*), Bash(git show:*), mcp__brand-ui__*
---

Bump brand-ui — the `@elabs-ai/components-*` packages Atlas's UI is built from — to `$ARGUMENTS`,
or to the newest published version if none was given. The procedure of record is
[docs/brand-ui-updates.md](../../docs/brand-ui-updates.md); read it first and append the adoption
section for this version when you finish.

## Standing rules

- **Nine packages, one exact version, no caret:** `components-ai`, `-charts`, `-data`, `-editor`,
  `-flow`, `-icons`, `-tokens`, `-ui` in `dependencies` and `components-cli` in `devDependencies`. The CLI must match so its
  `search`, `docs` and `audit` use the same manifest.
- **The library repository is read-only from here.** A needed library change is a flagged follow-up
  (an issue in that repository), never a fork, a `node_modules` edit, or a new override.
- **`src/compat/` and `patches/` stay** until a reviewed release provably replaces what they
  provide. Remove a compatibility module or patch only with evidence from the new package.
- Honest reporting: "green" means a command you ran and read. Visual checks you could not do are
  named as unverified.

## 1. Find the target

```bash
npm view @elabs-ai/components-ui version
npm view @elabs-ai/components-ui versions --json
grep -n '@elabs-ai/components-' package.json
```

Confirm all nine packages exist at the target version (`npm view @elabs-ai/components-<name>@X.Y.Z
version`). If one is missing, stop and report.

## 2. Read what changed

Read the release notes for every version between the current pin and the target (links pattern in
`docs/brand-ui-updates.md`) and the real component APIs through the brand-ui MCP `docs` tool or
`pnpm exec brand-ui docs <Component>`. List breaking changes, new APIs that could retire a
`src/compat/` module or a patch, and call sites that need adaptation. Present this plan before
editing when it includes any breaking change.

## 3. Bump

```bash
pnpm up @elabs-ai/components-cli@X.Y.Z @elabs-ai/components-ai@X.Y.Z \
  @elabs-ai/components-charts@X.Y.Z @elabs-ai/components-data@X.Y.Z @elabs-ai/components-editor@X.Y.Z \
  @elabs-ai/components-flow@X.Y.Z @elabs-ai/components-icons@X.Y.Z \
  @elabs-ai/components-tokens@X.Y.Z @elabs-ai/components-ui@X.Y.Z
pnpm exec brand-ui info
```

Check `package.json` shows exact versions and that `pnpm install --frozen-lockfile` is clean.

## 4. Verify

- `pnpm gate` and `pnpm audit:ui`. `pnpm check` runs in the test supervisor's nightly proof; report
  it as not run until then.
- Each `src/compat/` module and patch compared with the new package; record keep or remove, with
  the reason.
- Affected screens inspected in light and dark and at phone width, in an isolated checkout if
  a browser script writes `workspace/` or `catalog/`.
- Refresh the agent tools as `docs/brand-ui-updates.md` describes if the plugin changed.

## 5. Report

The version moved from and to, the gate results, compatibility decisions, screens inspected and
anything unverified. Append the adoption section to `docs/brand-ui-updates.md`. Do not commit
unless the owner asked.
