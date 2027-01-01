---
type: "Roadmap Item"
title: "Live editing spike C: an assistant in a live draft"
description: "Throwaway code proves or refutes that an assistant writing over MCP can work in a live draft beside people: its writes merge or are refused cleanly, it can be paused, and it never slows or overwrites a person."
tags: ["roadmap", "DG-657"]
timestamp: "2026-12-31T15:19:11Z"
status: "planned"
milestone: "R2-C"
depends_on: ["DG-655"]
mcp: "n/a: throwaway spike code, nothing hosted"
---

# Live editing spike C: an assistant in a live draft

## Goal

Throwaway code proves or refutes that an assistant writing over MCP can work in a live draft beside people: its writes merge or are refused cleanly, it can be paused, and it never slows or overwrites a person.

## Why it matters

Assistants take part from the first release (owner decision D3). An assistant writes 25 to 100 times faster than a person ([source note](/Research/RS-17-collaboration-comments-history-reviews-views/sources/2026-12-31-live-collaboration-landscape.md), L31), and none of the rules for it has been tried: the typing zone (D4), pause (D11), the asset's setting (D12), two assistants in one draft.

## Setup

Two simulated people typing on the relay of [DG-655](/Roadmap/DG-655-live-spike-text-relay/item.md), with two server processes. An assistant client calls the proposed writes: it reads, waits 20 s, then writes.

## Milestones

Each is a pass mark. The targets are proposals; the owner sets the final ones from the numbers.

- [ ] A whole-text write based on the stale read merges when the regions differ and answers `conflict` with the regions when they overlap; nothing a person typed is lost in either case
- [ ] An anchored edit by heading id lands in the right section while someone renames that heading
- [ ] The typing zone (D4): a write into the block a person's caret is in is refused with `busy-range`, naming the person; the hold ends after 30 s without input
- [ ] Pacing: with the limit on, counted once across both processes, people's p95 from [DG-655](/Roadmap/DG-655-live-spike-text-relay/item.md) holds while the assistant writes 4,000 words
- [ ] Pause (D11): a pause set through one process refuses the assistant's next write on the other with `paused`; it ends on resume or after 10 minutes
- [ ] The asset's setting (D12): edit, suggest only and off are each enforced on the server. In suggest only a write lands as a suggestion; a suggestion goes stale when its own words are edited and stays valid when only the text around it changes
- [ ] Two assistants writing the same section converge, and a write that only reverses the other assistant's last write is refused after the second round
- [ ] The assistant's batch is undone as one step and leaves later human edits in place
- [ ] A note a person leaves for the assistant arrives with its next read or refusal
- [ ] The finding is written: a Research Output in RS-17 with the verdict per mark and the tool surface that worked (names, arguments, answers), as input for the contract

## Scope

In: throwaway code in `scripts/spikes/rs17/c/`.

Out: any change under `src/`, `server/` or the hosted MCP endpoint; any real model (the assistant is a script).

**Size:** M: one to two weeks.

**Needs:** [DG-655](/Roadmap/DG-655-live-spike-text-relay/item.md), for the relay it runs on.

**Needed by:** [DG-659](/Roadmap/DG-659-live-editing-contract/item.md).

## Test / gate

No app gate applies. `pnpm words:check` and `pnpm format:check` on the added files. The runs are the proof.

## For the coding agent

- Decisions it rests on ([plan](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-plan.md), section 1): D3, D4, D11, D12. Read the [concept](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-concept.md), section 6, and the [gap review](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-market-gaps.md), G1 and G2.
- Atlas calls no model and stores no model key. The assistant in this spike is a script that calls the proposed tool surface; a note for it is a message it picks up, never a prompt Atlas runs.
- Use the merges Atlas already has for whole-text writes (`server/managed/three-way-text-merge.mjs`) by importing them read-only.
- This is throwaway code. Nothing under `src/` or `server/` changes, and nothing from the spike is copied into the product later; the contract item ([DG-659](/Roadmap/DG-659-live-editing-contract/item.md)) carries what was learned.
- The spike has its own `package.json` inside its folder. Do not add its libraries to the root `package.json` or the lockfile.
- It starts its own PostgreSQL and Redis in Docker. Never point it at the dev server on port 6181 or at any shared database.
- Report every pass mark as met, missed or not tested, with the number. A missed mark is a finding, not a failure to hide.
- Follow `.claude/CLAUDE.md`: list the checks with time estimates first; `pnpm words:check` before READY, because the spike adds text.

## Linked research

- [RS-17](/Research/RS-17-collaboration-comments-history-reviews-views/topic.md): [concept](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-concept.md) section 6, [plan](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-plan.md) section 2, [gap review](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-market-gaps.md)
- [Delivery plan](/Roadmap/plans/2026-12-31-live-editing-plan.md)
