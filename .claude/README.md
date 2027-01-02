# Atlas Claude Code package

This folder contains repository instructions for Claude Code. `CLAUDE.md` is the always-loaded project entry point. `rules/` loads guidance for matching paths; `skills/` supplies on-demand workflows; `commands/` adds slash commands; `agents/` contains specialists that can implement bounded tasks when delegated; `hooks/` enforces the rules that prose alone does not hold.

| Path                                 | Purpose                                                                |
| ------------------------------------ | ---------------------------------------------------------------------- |
| `rules/dialect-and-data.md`          | YAML, references, schema, and document data                            |
| `rules/local-api-and-mcp.md`         | Local file and MCP boundaries                                          |
| `rules/experience-and-publishing.md` | UI, lenses, stories, and offline viewer                                |
| `rules/managed-server.md`            | Managed production runtime boundary, image and database                |
| `rules/platform-plan.md`             | Internal V1 platform plan, scope and evidence rules                    |
| `agents/dialect-engineer.md`         | Dialect, composition, and schema implementation                        |
| `agents/experience-engineer.md`      | UI, rendering, interaction, and export implementation                  |
| `agents/platform-engineer.md`        | Local API and managed platform implementation                          |
| `skills/atlas-change/`               | Feature delivery and verification workflow                             |
| `skills/atlas-diagram/`              | Diagram authoring through the hosted MCP endpoint                      |
| `skills/next-wp/`                    | Roadmap runner: next DG items in worktree subagents, validate, retire  |
| `skills/repo-cleanup/`               | Read-only audit of tokens, docs and repo bloat (vendored, Biome style) |
| `commands/quality.md`                | `/quality` — all gates, reported honestly                              |
| `commands/release.md`                | `/release` — publish release images, manifest and notes; never deploys |
| `commands/update-brand-ui.md`        | `/update-brand-ui` — six-package design-system bump                    |
| `commands/next-wp.md`                | `/next-wp` — pointer to the roadmap runner skill                       |
| `commands/repo-cleanup.md`           | `/repo-cleanup` — pointer to the audit skill                           |
| `hooks/guard-repo-scope.mjs`         | Blocks writes outside this repository (worktrees of it are allowed)    |
| `hooks/guard-secrets.mjs`            | Blocks staging secrets, `.managed/`, `.local/` and trash, by file      |
| `hooks/agent-call-budget.mjs`        | Counts a subagent's tool calls; asks for a handover at 150             |
| `hooks/format-edited.mjs`            | Prettier on edited files whose committed version was already formatted |
| `hooks/validate-claude-edit.mjs`     | Re-validates this package after an edit under `.claude/`               |
| `hooks/planning-okf.mjs`             | Applies the planning bundle's OKF checks to edits under `planning/`    |
| `hooks/prune-evidence.mjs`           | At session start, deletes `.local/evidence/` files older than 7 days   |
| `skills/research-intake/`            | Interview that scopes a new research topic before it is created        |
| `commands/new-research.md`           | `/new-research` — create an `RS-NN` research topic                     |
| `commands/new-roadmap.md`            | `/new-roadmap` — create a `DG-NN` roadmap item                         |
| `commands/new-docu.md`               | `/new-docu` — create a `DC-NN` delivery-record subject                 |
| `commands/complete-roadmap.md`       | `/complete-roadmap` — record a delivery and retire a finished item     |
| `commands/research-status.md`        | `/research-status` — status table of research and roadmap items        |
| `commands/sync-okf.md`               | `/sync-okf` — regenerate planning indexes and the master roadmap       |
| `commands/validate-okf.md`           | `/validate-okf` — validate the planning bundle                         |
| `okf/`                               | Planning tool `okf.py`, its profile, tag registry, templates and tests |

The OKF planning bundle in `planning/` is pure content. All of its controls are here, and its rules are the "Planning bundle" section of `CLAUDE.md`.

## Checks

Run from the repository root:

```sh
pnpm lint:claude      # validate.mjs + Prettier over .claude/
pnpm hooks:test       # hook tests
pnpm cleanup:test     # repo-cleanup skill tests
pnpm planning:check   # OKF bundle validation + tool tests
```

The validator checks discovery paths, frontmatter, referenced local files, command frontmatter, hook script paths in `settings.json`, and documented script names. It does not run product tests or judge whether project claims are current. For code changes, use `pnpm check` and the affected browser scenarios.

To confirm loading in Claude Code, start a new session from the repository root and use `/context` to inspect Memory files, `/agents` to inspect specialists, `/hooks` to inspect the guards, and `/quality` to run the gates. A session already running when a new `agents/` or `commands/` directory is created may need a restart.
