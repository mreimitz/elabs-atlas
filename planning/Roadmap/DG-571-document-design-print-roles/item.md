---
type: "Roadmap Item"
title: "Document design print roles"
description: "A document design can set the print roles the released basic whitepaper family lacks: descriptor and contents-row font weight and colour, a light aside drawn as a border, a fixed cover text line, and a cover title offset and maximum width."
tags: ["roadmap", "DG-571"]
timestamp: "2026-12-07T13:53:51Z"
status: "active"
mcp: "in-item"
---

# Document design print roles

## Goal

A document design can set the print roles the released basic whitepaper family lacks: descriptor and contents-row font weight and colour, a light aside drawn as a border, a fixed cover text line, and a cover title offset and maximum width.

## Why it matters

Partner edition, rc.4 production (2026-12-06): its whitepaper template cannot express these four print rules, so its documents cannot match the corporate print design.

## Milestones

- [x] Descriptor and contents-row font weight and colour roles
- [x] Light aside as a border with a stroke colour role instead of a fill
- [x] Cover text zone for a fixed line, bottom left
- [x] Cover title top offset independent of the opening space, and a title maximum width

## Scope

- New roles in the document design (`server/managed/document-design-schema.mjs`, `schema/` regenerated) for the released basic whitepaper family:
  - descriptor and contents-row font weight and colour;
  - a light aside drawn as a 1 pt border with a stroke colour role, as an alternative to its fill;
  - a cover text zone for one fixed line, bottom left;
  - a cover title top offset independent of the opening space, and a title maximum width (the title wraps, up to three lines).
- Every role reaches the paged view, print and the exported PDF; a design without them looks as today.
- Not here: the Web reader layout ([DG-568](/Roadmap/completed/DG-568-document-web-reader-smaller/item.md) owns its files).

## Acceptance (pass/fail)

| # | Action | Observable result | Proof |
| --- | --- | --- | --- |
| W1 | Document design sets each new role | The paged view and the exported PDF show it, light and dark | Unit and walk step |
| W2 ◆ | Existing document designs without the roles | Pixel-identical before and after | Walk screenshots |
| W3 | Long cover title with a maximum width | Wraps to at most three lines | Unit |
| W4 | Design write over MCP with the new roles | Validates and stores them | DB suite |

## MCP slice

- The document design schema rows in `docs/managed-mcp.md` and the design guide name the new roles; contract next minor (schema change).

## Test / gate

`pnpm gate` while building, plus the DB suites and walk steps (`--only`) the change reaches. `pnpm words:check` before READY. Bug-shaped checks carry fail-without-fix proof. The full proof runs once, on merged main, by the test supervisor. Never write the partner edition's name, domain or colour names: use neutral examples.

## Linked research

- [RS-41](/Research/RS-41-complete-theme-ai-operable/topic.md)
