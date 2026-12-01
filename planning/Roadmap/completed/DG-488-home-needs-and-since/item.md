---
type: "Roadmap Item"
title: "Home reads: what needs you and what changed since your last visit"
description: "Two reads: the open items that wait on the person, one row per cause, which stay until the cause is dealt with; and the changes around them since their last visit to Home. Both reach MCP."
tags: ["roadmap", "DG-488"]
timestamp: "2026-12-01T08:45:25Z"
status: "done"
mcp: "in-item"
release: "unscheduled"
---

# Home reads: what needs you and what changed since your last visit

## Goal

Two reads: the open items that wait on the person, one row per cause, which stay until the cause is dealt with; and the changes around them since their last visit to Home. Both reach MCP.

## Why it matters

Reviews, mentions and takeover requests only reach the bell, where one template release shows as six unread rows; nothing on Home says what is waiting or what moved.

## Milestones

- [x] Needs read: review requests, mentions and replies, takeover requests, project applications, template and design versions grouped per version, administrator tasks
- [x] A row leaves when its cause is done, never because it was read
- [x] Since read: shares received, changes in shared folders grouped per folder and person, followed projects, watched documents, with the last-visit mark kept on the server
- [x] Both reach MCP and are documented

## Linked research

- [RS-39](/Research/RS-39-home-page/topic.md)

## Steps and checks

Checks stay light while building (owner preference, and step 4 of the `next-wp` skill): an implementer runs only the test files it wrote or changed, with `node --test`, and names every DB suite and walk step it wrote or changed. The lead runs `pnpm gate`, those suites and those walk steps once, on the item's branch before it lands (the "End checks" step). `pnpm gate --full`, `pnpm check`, `pnpm test`, `--db all` and the whole walk are the test supervisor's: send READY with the SHA, what ran, and what changed but did not run. Browser checks are named walk steps at the end, not after every step.

1. **Read first.** The [draft contract](../../../Research/RS-39-home-page/outputs/2026-11-30-contract-home-reads.md) sections 1, 3, 4 and 9; `docs/managed-platform-contract.md` on the inbox (DG-143, DG-210), proposals and folder publications, comments, locks and takeover, project applications, template and design versions (DG-228, DG-326), starter content (DG-109) and orphaned folders; the inbox service and its event list; `src/managed/inbox.ts` (how the browser words and groups entries today); `docs/managed-mcp.md`, the `inbox` facade.
2. **Confirm the contract.** For each kind in draft section 3 name the stored fact that says the cause is still open, or strike the kind and say why (section 9 lists what was not checked: the fields behind `mention` and `reply`, how a takeover request is recorded, whether a product can be followed). Write the confirmed sections 3 and 4 into the platform contract.
3. **Needs.** `GET /api/v1/me/needs`: rows per the confirmed table, grouped by cause key on the server, ordered as the contract says, at most 20 with `total`. DB suite: each kind appears when its cause opens and leaves when it closes; reading the matching inbox entries does not remove a row; six `template-published` entries of one release are one row with `count` 6; administrator kinds are absent for everyone else; a row never names a document the person cannot read.
4. **Since.** `GET /api/v1/me/since` and `POST /api/v1/me/home/seen` with the per-person mark (one additive migration). Changes in a shared folder group per folder and person with a count. DB suite: entries older than the mark are absent; `seen` moves the mark to the request time; an empty answer carries `since`; the MCP read does not move the mark.
5. **MCP.** Verbs on the `inbox` facade (defaults `needs` and `since`), documented, with the skill reference and the contract version bump.
6. **Client.** `listNeeds`, `listSince`, `markHomeSeen` on the managed client with guards and unit tests of the guards. No page uses them yet (DG-489).
7. **End checks.** `pnpm gate`; the DB suites named above.

## Inputs

- [draft contract](../../../Research/RS-39-home-page/outputs/2026-11-30-contract-home-reads.md) sections 1, 3, 4, 9; [concept](../../../Research/RS-39-home-page/outputs/2026-11-30-home-concept.md) section 4.
- `src/managed/inbox.ts`, `src/managed/client.ts`; hosted inbox as read on 2026-11-30 (six `template-published` rows for one release).

## Decisions already taken

- The contract is a draft. Step 2 confirms this item's section against the server and writes the confirmed text into `docs/managed-platform-contract.md` before any code; where the two differ, the platform contract wins.
- Needs is not the inbox: it holds only what still waits and ignores read state.
- One cause is one row, grouped on the server.
- The last-visit mark lives on the server and only Home moves it.

## Boundaries

- No page in this item.
- The inbox popover and its rows do not change.
- No new notification kinds.
- Hosted mode only; nothing may work only in the retiring local mode.

## Stop conditions

1. A kind's open state cannot be told from stored facts without a new table per kind: strike the kind, record it in the finding and continue with the rest.
2. Building the needs answer needs more than one bounded query per kind on the pilot data: stop and report the numbers.

## Delivery track

[Home: order and how one orchestrator runs it](../../plans/2026-11-30-home-plan.md).
