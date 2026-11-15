---
type: "Roadmap Item"
title: "MCP guidance for diagram kinds"
description: "The local MCP server, its author-diagram prompt, its initialize instructions and the shipped Atlas skill know the six diagram kinds: a read-only diagram_kinds tool lists each kind, whether it draws today, what it is best for and its starters; a request such as 'create a diagram about X' is met with intake (component or diagram, one or two suggested kinds, a starter, the path); compose_* edits refuse non-architecture kinds with a clear message; mcp/README.md lists every tool; drift tests pin guidance to DIAGRAM_KINDS, IMPLEMENTED_KINDS and the registered tools."
tags: ["roadmap", "DG-99"]
timestamp: "2026-10-05T18:10:50Z"
status: "done"
---

# MCP guidance for diagram kinds

## Goal

The local MCP server, its author-diagram prompt, its initialize instructions and the shipped Atlas skill know the six diagram kinds: a read-only diagram_kinds tool lists each kind, whether it draws today, what it is best for and its starters; a request such as 'create a diagram about X' is met with intake (component or diagram, one or two suggested kinds, a starter, the path); compose_* edits refuse non-architecture kinds with a clear message; mcp/README.md lists every tool; drift tests pin guidance to DIAGRAM_KINDS, IMPLEMENTED_KINDS and the registered tools.

## Why it matters

DG-91 to DG-94 added sequence, marketecture and process (and the erd and tree kinds are on the way), but everything an external LLM client reads up front still says architecture, dialect v1: the shipped skill names no kind and no component tool, no tool lists kinds or starters, and compose edits fail indirectly on the new kinds. Clients therefore never suggest the new kinds and cannot discover their starters.

## Owner decisions (2026-10-05)

1. Editing a non-architecture diagram rewrites the whole file (`diagram_read`, then `diagram_write`) for now; `compose_*` refuses those kinds with a clear message. Kind-specific edit tools are later work.
2. The intake guidance reaches every MCP client through the server's `initialize` instructions (Claude Desktop needs no skill for it); the shipped skill carries the full version.
3. Kinds that do not draw yet (erd, tree) are still offered, with a plain warning: the file is saved but Atlas does not draw it until that kind ships. A tree is written in the merged tree vocabulary; an erd file can only be a placeholder (title and description) until DG-95 E1 lands.

## Boundary

- Local MCP server only (`server/mcp/`, `mcp/`). The hosted server (`server/managed/mcp/`, DG-82) is out of scope.
- New read-only tool `diagram_kinds`: every kind with `drawn` (from `IMPLEMENTED_KINDS`), label, a "best for" line shared with the Create dialog, and its starters (id, label, summary).
- `initialize` instructions and the `author-diagram` prompt become kind-aware (intake first; architecture cheat-sheet kept; other kinds start from a starter or `spec_schema { kind }`).
- `compose_*` refuses non-architecture kinds except top-level `compose_set` (target `""`); `compose_add_flows` accepts `direction: back`.
- `diagram_create`'s description stops listing the drawn kinds by hand.
- `mcp/skills/atlas/SKILL.md` gains intake, kind choice, component-or-diagram, the `diagram_kinds` and `component_*` tools, and `references/kinds.md`.
- `mcp/README.md` lists every registered tool.

## Acceptance

- `diagram_kinds` lists exactly `DIAGRAM_KINDS`; `drawn` is true exactly for `IMPLEMENTED_KINDS`; starters match `workspace/starters/<kind>/` and their `# starter-label:` lines.
- On a sequence file, `compose_add_flows`, `compose_add_nodes` and `compose_set <id>` refuse with the new message and leave the file unchanged; `compose_set ""` with a title succeeds.
- Drift tests fail when a kind is missing from the skill's kind reference or the `author-diagram` prompt, or a registered tool is missing from the skill.
- Live: `initialize`, `tools/list`, `diagram_kinds`, `prompts/get author-diagram`, `diagram_create` from a sequence starter and the compose refusal answer as specified on a dev server in an isolated checkout.

## Test / gate

`pnpm check`, `pnpm format:check`, `pnpm planning:check`; live JSON-RPC calls against `pnpm dev` in an isolated checkout. A behaviour run of the skill ("create a diagram about our OAuth login") is evidence, not a pass/fail gate.

## Milestones

- [x] diagram_kinds tool, kind-aware initialize instructions and author-diagram prompt
- [x] compose_* refusal on non-architecture kinds and flow direction back
- [x] Shipped skill rewritten with intake, kind choice and per-kind reference; README tools table complete
- [x] Drift tests and live MCP verification in an isolated checkout

## Linked research

- [RS-08](/Research/RS-08-diagram-kinds-and-layout-families/topic.md)
