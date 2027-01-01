---
type: "Roadmap Item"
title: "Live editing for field pages and the remaining kinds"
description: "Every remaining asset kind becomes live, the one-editor lock and its banner are removed from Atlas, and a new kind can no longer ship without live editing."
tags: ["roadmap", "DG-662"]
timestamp: "2026-12-31T15:20:26Z"
status: "planned"
milestone: "R2-C"
depends_on: ["DG-661"]
mcp: "in-item"
---

# Live editing for field pages and the remaining kinds

## Goal

Every remaining asset kind becomes live, the one-editor lock and its banner are removed from Atlas, and a new kind can no longer ship without live editing.

## Why it matters

Owner requirement of 2026-12-31: live editing covers all current asset kinds and is mandatory for every future one ([concept](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-concept.md), sections 4.1 and 4.2). This item is phase 3 of the [plan](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-plan.md), section 3, together with [DG-627](/Roadmap/DG-627-long-offline-editing-of/item.md).

## Milestones

[DG-659](/Roadmap/DG-659-live-editing-contract/item.md) splits these into work packages; this item stays their parent.

- [ ] The fields surface: an edit to a field is a command. Two people in different fields both keep their change; the same field twice follows the object rule with its notice; a text field shows the other person's cursor while they type. Proof: database suite
- [ ] Live, each completely: catalog entries and story templates (source pane and fields), products, projects, images, themes, document designs, design packages, and the columns and settings of tables and workbooks. Table rows keep the stream they have ([DG-589](/Roadmap/completed/DG-589-table-live-changes/item.md)). Proof: a walk step per kind with two editors, a reader, a removed person and an assistant
- [ ] The list of locked views is empty. The editing banner (`src/presence/editing-banner.tsx`) and "Ask to take over" are removed, and the lock routes of [DG-204](/Roadmap/completed/DG-204-draft-lock-presence/item.md) are retired as the contract of [DG-659](/Roadmap/DG-659-live-editing-contract/item.md) says. Proof: the registry test asserts the empty list; walk step
- [ ] The rule for new kinds is enforced: a kind without declared surfaces fails the registry tests; one check proves that only a surface adapter draws other people; a rule file for asset kinds in `.claude/rules/` and a section in `CONTRIBUTING.md` say so. Proof: a planted kind without surfaces fails the test
- [ ] Assistants: every field a person can edit, an assistant can edit over MCP in the same draft; rows in `docs/managed-mcp.md`, contract version raised. Proof: database suite over MCP

## Acceptance (pass/fail)

For each kind, in the hosted browser proof on three replicas: two editors change different fields and both stay; the same field, and the later change wins with a way back for the other; an assistant's edit lands while both work; a removed person is out within 5 s. No asset kind shows the editing banner any more.

## Mockups

The [prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/live-collaboration-prototype.html): Product, Theme and Table in its kind menu, and the last entry, "All kinds and the rule for new ones".

## Scope

In: the above.

Out: working offline for hours ([DG-627](/Roadmap/DG-627-long-offline-editing-of/item.md)); editing on a phone.

**Size:** L: more than two weeks; about 3 to 4 weeks by rough estimate, together with [DG-627](/Roadmap/DG-627-long-offline-editing-of/item.md). It is split by [DG-659](/Roadmap/DG-659-live-editing-contract/item.md).

**Needs:** [DG-661](/Roadmap/DG-661-live-object-kinds/item.md).

**Needed by:** nothing; it closes [DG-530](/Roadmap/DG-530-real-time-asset-collaboration/item.md).

## MCP

In this item, per kind.

## Test / gate

Per work package: `pnpm gate`, the database suites it reaches, its walk step with `--only`. Once at the end: the walk over every kind.

## For the coding agent

- Build from the contract of [DG-659](/Roadmap/DG-659-live-editing-contract/item.md), then this item. Where they disagree, this item wins. The [prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/live-collaboration-prototype.html) shows behaviour and words, never code to copy.
- Words shown to people are part of the specification. Say "assistant", never "agent" or "bot", on screen.
- Every rule is enforced on the server. A browser check is a convenience, never the proof.
- Build and check in hosted mode (`pnpm dev`). Follow `.claude/CLAUDE.md`: list the checks with time estimates first, fail-without-fix proof for every bug-fix test, one squash commit, READY to the supervisor.
- Run `pnpm words:check` before READY: this work adds text.
- Removing the lock is the last step of the last kind, never earlier. Until then the lock per view protects every view that is not live.

## Linked research

- [RS-17](/Research/RS-17-collaboration-comments-history-reviews-views/topic.md): [plan](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-plan.md), [concept](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-concept.md) sections 4.1 and 4.2, [prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/live-collaboration-prototype.html)
- [Delivery plan](/Roadmap/plans/2026-12-31-live-editing-plan.md)
