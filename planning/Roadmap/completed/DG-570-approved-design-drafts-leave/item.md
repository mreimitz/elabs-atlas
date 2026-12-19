---
type: "Roadmap Item"
title: "Approved design drafts leave the Personal list"
description: "Once its proposal is approved, a design draft is archived out of its author's Personal list (or can be moved to Trash), instead of piling up as several 'X (draft)' entries that cannot be deleted."
tags: ["roadmap", "DG-570"]
timestamp: "2026-12-19T09:57:10Z"
status: "done"
mcp: "in-item"
---

# Approved design drafts leave the Personal list

## Goal

Once its proposal is approved, a design draft is archived out of its author's Personal list (or can be moved to Trash), instead of piling up as several 'X (draft)' entries that cannot be deleted.

## Why it matters

Partner edition, rc.4 production (2026-12-06): approved drafts accumulate in Personal and DELETE answers 409 because each is a proposal's submitted document.

## Milestones

- [x] An approved design draft no longer shows in Personal; its proposal and history still open it
- [x] A rejected or withdrawn draft can be moved to Trash; MCP lists match the browser

## Scope

- When a design draft's proposal is approved, the draft is archived: it leaves its author's Personal list and `find`, and stays readable from its proposal and the design's history.
- A draft whose proposal is rejected or withdrawn, or that was never proposed, can be moved to Trash. The refusal 409 stays for a draft whose proposal is still open, and names the reason.
- Coordinate with [DG-326](/Roadmap/completed/DG-326-design-review-impact/item.md), which reworks drafts for packages; this item fixes today's single designs first.

## Acceptance (pass/fail)

| # | Action | Observable result | Proof |
| --- | --- | --- | --- |
| H1 ◆ | Approve three proposals of one design | Personal shows no "(draft)" entries for them; each proposal still opens its draft | DB suite and walk step |
| H2 | Trash a rejected draft | Moved to Trash; restorable | DB suite |
| H3 | Trash a draft with an open proposal | Refused with a reason naming the proposal | DB suite |
| H4 | MCP `find` and workspace listing | Match the browser | DB suite |

## MCP slice

- `find` and the Personal listings leave archived drafts out; the trash tool takes a closed draft. Rows in `docs/managed-mcp.md`, skill reference, contract next minor.

## Test / gate

`pnpm gate` while building, plus the DB suites and walk steps (`--only`) the change reaches. `pnpm words:check` before READY. Bug-shaped checks carry fail-without-fix proof. The full proof runs once, on merged main, by the test supervisor. Never write the partner edition's name, domain or colour names: use neutral examples.

## Linked research

- [RS-41](/Research/RS-41-complete-theme-ai-operable/topic.md)
