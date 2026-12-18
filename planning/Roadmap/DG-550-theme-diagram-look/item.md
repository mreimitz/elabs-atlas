---
type: "Roadmap Item"
title: "The diagram look in the theme"
description: "The theme carries the technical and visual diagram look (cards, lines, spacing, labels), today's style profiles, so a theme changes how its diagrams and illustrations look and not only their colours; diagram files are unchanged."
tags: ["roadmap", "DG-550"]
timestamp: "2026-12-18T17:06:13Z"
status: "planned"
depends_on: ["DG-547", "DG-324"]
mcp: "in-item"
---

# The diagram look in the theme

## Goal

The theme carries the technical and visual diagram look (cards, lines, spacing, labels), today's style profiles, so a theme changes how its diagrams and illustrations look and not only their colours; diagram files are unchanged.

## Why it matters

Owner 2026-12-05: everything except the app look is part of the theme. Today only diagram colours come from the theme; the shapes are style profiles built into the edition.

## Milestones

- [ ] Theme diagram group carries the technical and visual style; base theme carries the shipped profiles
- [ ] An edition's own profiles become its base package values instead of build files
- [ ] Canvas, stories, documents, PDF and published viewer draw the theme's look; write over MCP

## Scope

- The theme's `diagram` group gains the technical and visual style: what today's style profiles hold (cards, lines, spacing, labels), as overrides of the base.
- The base theme carries the shipped profiles. An edition's own profiles (the pack's `dialect.profiles`) become its base package's values instead of build files.
- A diagram's file is unchanged: its style choice still names the technical or the visual style; the theme supplies the look. Fill names stay as they are.
- Embedded diagrams follow the host story's or document's package; standalone ones their own theme or the default.
- Not here: new fill names or any file-format change (RS-41 scope out).

## Dependencies

- [DG-547](/Roadmap/completed/DG-547-theme-package/item.md): the look is package content.
- [DG-324](/Roadmap/completed/DG-324-diagrams-illustrations-read-theme/item.md): diagrams and illustrations read every colour from the theme first.

## Affected interfaces

Read on 2026-12-05.

- Profiles: `src/style/profiles/`, `src/style/builtins.ts`, `src/style/resolve-style.ts`, `src/style/profile-schema.ts`, `src/style/profile-paint.ts`.
- Edition profiles: `docs/organization-pack.md` (`dialect.profiles`, `dialectStyle`).
- Theme schema: `server/managed/theme-schema.mjs` (`diagram` group).

## Acceptance (pass/fail)

| # | Action | Observable result | Proof |
| --- | --- | --- | --- |
| D1 ◆ | Base theme only | Every diagram pixel-identical before and after, light and dark, canvas, PDF and published viewer | Walk `visualRoundTripWalk` and screenshots |
| D2 | Theme changing the visual style | A standalone diagram on that theme and an embedded one in a story on its package change; a diagram on another theme does not | Walk |
| D3 | Edition with its own profiles | Same look as before, now from its base package | Pack check |
| D4 | Design write over MCP of the diagram style | Validated, stored, previewable | DB suite |

## MCP slice

- The design write verb accepts the new group; the schema read lists it. Rows, contract next minor.

## Test / gate

`pnpm gate` while building, plus the DB suites and walk steps (`--only`) the change reaches. MCP changes: `pnpm mcp:reference --check`, `scripts/tests/managed-contract.test.mjs`, `scripts/tests/managed-authoring-capabilities.test.mjs` and `scripts/tests/managed-mcp-guide-size.test.mjs`. `pnpm words:check` before READY. Bug-shaped checks carry fail-without-fix proof. The full proof runs once, on merged main, by the test supervisor.

## Settled decisions

- Everything except the app look is part of the theme (owner 2026-12-05).

## Linked research

- [RS-41](/Research/RS-41-complete-theme-ai-operable/topic.md)
- [RS-41 plan](/Research/RS-41-complete-theme-ai-operable/outputs/2026-12-05-complete-theme-plan.md)
