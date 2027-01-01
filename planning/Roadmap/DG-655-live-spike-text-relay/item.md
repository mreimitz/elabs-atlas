---
type: "Roadmap Item"
title: "Live editing spike A: live text between replicas"
description: "Throwaway code proves or refutes that one live text per draft, carried by Yjs with the server as the only relay and Redis between replicas, stays correct and fast, and says which relay to build."
tags: ["roadmap", "DG-655"]
timestamp: "2026-12-31T15:19:11Z"
status: "planned"
milestone: "R2-C"
mcp: "n/a: throwaway spike code, nothing hosted"
---

# Live editing spike A: live text between replicas

## Goal

Throwaway code proves or refutes that one live text per draft, carried by Yjs with the server as the only relay and Redis between replicas, stays correct and fast, and says which relay to build.

## Why it matters

The whole live-editing plan rests on this engine ([concept](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-concept.md), section 3), and nothing about it is measured. It also settles a choice that became open when Redis was required (D20): Atlas's own relay (requests up, events down, decision D6), or the open-source Yjs server Hocuspocus over WebSocket. The spike decides before any contract is written.

## Setup

Two server processes, one PostgreSQL behind a transaction-mode pooler, Redis between the processes. Four simulated typists at 5 characters a second and one assistant batch every 2 s, for 10 minutes, on a 200 KB Markdown text and on a 2 MB whiteboard text. Each run three times.

## Milestones

Each is a pass mark. The targets are proposals; the owner sets the final ones from the numbers.

- [ ] Correct: every process and client ends on the same text, proven by a hash; killing a process mid-run loses and doubles nothing; a client that returns with an ended epoch gets the text merge, never doubled content; undoing one's own typing never removes another person's
- [ ] Fast: keystroke to another person's screen, p95 at most 250 ms on one process and at most 400 ms across processes
- [ ] Safe: the server reads each update before applying it and refuses content under a client id it did not issue to that session, an oversized update and updates sent too often; shown with a forged update
- [ ] Alone is no worse: one person typing through the live path against today's autosave (`AUTOSAVE_DELAY_MS` in `src/managed/editing/use-managed-editing.ts`): time until saved and requests per minute, both reported, with a verdict whether a draft with one participant stays on today's path
- [ ] Who wrote what: the author of each range of text can be read back after compaction, without a time stored per keystroke
- [ ] Cost: transactions per second on the draft, stored bytes per hour of editing before and after compaction, server memory per live draft; a durable write per batch against writes grouped per second, with what is lost in each when a process dies
- [ ] The relay verdict: the same run on Atlas's own relay (requests up, server-sent events down, with a long-polling fallback) and on Hocuspocus with its Redis extension, and both through a proxy that buffers streams. Compared: every mark above, what each needs changed in `server/managed/app.mjs` (it refuses upgrades today), how the session and CSRF checks carry over, and the licences
- [ ] The finding is written: a Research Output in RS-17 with the verdict per mark, the numbers, what was not tested, and a recommendation on decisions D1 and D6; the raw numbers as JSON beside the code

## Scope

In: throwaway code in `scripts/spikes/rs17/a/`.

Out: any change under `src/` or `server/`; any screen; the visual editor ([DG-656](/Roadmap/DG-656-live-spike-visual-editor/item.md)); assistants' rules ([DG-657](/Roadmap/DG-657-live-spike-assistant/item.md)); load ([DG-658](/Roadmap/DG-658-live-spike-load/item.md)).

**Size:** M: one to two weeks.

**Needs:** nothing. It can start now, beside [DG-656](/Roadmap/DG-656-live-spike-visual-editor/item.md).

**Needed by:** [DG-657](/Roadmap/DG-657-live-spike-assistant/item.md), [DG-658](/Roadmap/DG-658-live-spike-load/item.md), [DG-659](/Roadmap/DG-659-live-editing-contract/item.md).

## Test / gate

No app gate applies, because the app does not change. `pnpm words:check` and `pnpm format:check` on the added files. The runs are the proof.

## For the coding agent

- Decisions it rests on ([plan](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-plan.md), section 1): D1 (Yjs), D2 (a stream of its own), D6 (requests and events), D7 (live state kept 30 days), D19 and D20 (scale, Redis). Read the [concept](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-concept.md), section 3, first.
- The one rule that must hold in every variant: the server creates a draft's Yjs document exactly once, from the head revision's text; no client and no second process ever does.
- This is throwaway code. Nothing under `src/` or `server/` changes, and nothing from the spike is copied into the product later; the contract item ([DG-659](/Roadmap/DG-659-live-editing-contract/item.md)) carries what was learned.
- The spike has its own `package.json` inside its folder. Do not add its libraries to the root `package.json` or the lockfile.
- It starts its own PostgreSQL and Redis in Docker. Never point it at the dev server on port 6181 or at any shared database.
- Report every pass mark as met, missed or not tested, with the number. A missed mark is a finding, not a failure to hide.
- Follow `.claude/CLAUDE.md`: list the checks with time estimates first; `pnpm words:check` before READY, because the spike adds text.

## Linked research

- [RS-17](/Research/RS-17-collaboration-comments-history-reviews-views/topic.md): [concept](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-concept.md), [plan](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-plan.md) section 2, [source note](/Research/RS-17-collaboration-comments-history-reviews-views/sources/2026-12-31-live-collaboration-landscape.md) (L15 to L17, L24 to L27, L30 to L32)
- [Delivery plan](/Roadmap/plans/2026-12-31-live-editing-plan.md)
