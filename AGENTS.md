# Atlas agent instructions

This repository keeps one set of agent instructions, in `.claude/`. Codex and any other agent use
the same files; nothing here is duplicated for Codex.

1. Read `.claude/CLAUDE.md` first and follow it as if it were this file. It covers the product,
   where documents live, architecture boundaries, the working agreement and the commands.
2. Before editing files in an area, read the matching rule in `.claude/rules/` (each file's
   `paths:` header says which files it governs).
3. Workflows live in `.claude/skills/<name>/SKILL.md` (for example `atlas-change`, `next-wp`,
   `research-intake`, `repo-cleanup`) and `.claude/commands/<name>.md` (`quality`, `release`,
   `sync-okf`, `validate-okf`, `new-roadmap`, `complete-roadmap`, ...). When the user names one,
   read that file and follow it. Paths inside them are relative to the repository root.
4. Specialist roles are defined in `.claude/agents/<name>.md`; `.codex/agents/` only points there.
5. Guard hooks live in `.claude/hooks/`; `.codex/hooks.json` runs the same scripts.
6. Atlas has one runtime (DG-113): `pnpm dev` starts hosted Atlas with test sign-in. An agent
   that authors diagrams connects to its MCP endpoint `http://localhost:<devPort>/mcp` (the pack's local `devPort`,
   6181 by default) with a personal
   API key (`Authorization: Bearer $ATLAS_API_KEY`); setup in `docs/managed-mcp.md`.

Never create agent folders, copies of these instructions, or tool output in the repository root.
Scratch and browser evidence go in `.local/evidence/` (ignored); worktrees go in `.claude/worktrees/`.
