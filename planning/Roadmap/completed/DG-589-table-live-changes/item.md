---
type: "Roadmap Item"
title: "Live changes and presence in tables"
description: "People working in one table see each other: who is here (top right, as on every asset) and what they changed; others' changes never move a row under the pointer; a same-cell clash asks the second writer; folder roles decide who may change rows."
tags: ["roadmap", "DG-589"]
timestamp: "2026-12-22T14:29:44Z"
status: "done"
depends_on: ["DG-585"]
mcp: "in-item"
---

# Live changes and presence in tables

## Goal

Two or more people in one table see each other's changes within a second, without losing their own work and without rows jumping, as in the [teams paper](/Research/RS-45-user-tables/outputs/2026-12-18-teams-working-together.md).

## Why it matters

Teams keep lists together; a table that does not show changes live sends them back to Excel or Teams. Atlas's event stream is not suited (off on Azure, 11 statements per open page per event; study 2), so tables get their own stream. This is separate from DG-530, which is about drafts of other kinds; rows are not drafts and need no lock.

## Milestones

- [x] `GET /api/v1/tables/{id}/changes?after=<changeSeq>`: a stream on the browser connection, decided by `document.read` at every delivery, carrying row ids, changed keys, change number, author, and new values only for readers allowed to see them; reconnect from the last change number
- [x] Presence on the same stream (who is in the table, nothing about where); nothing new is stored: it uses the one seen-at row per person and asset that presence on every asset already keeps, and never enters the row changes, history, backups or logs (product call P2); a person leaves within 30 s after their stream closed (a lost network that never closes the connection is a known limit, see the log)
- [x] Who is here: shown in the top right exactly as on every other asset, with the existing `PresenceAvatars` (DG-204, `src/presence/presence-avatars.tsx`, placed by `src/shell/doc-tabs.tsx`), fed by the table's stream instead of the editing locks; no second presence design (owner decision 32, 2026-12-18)
- [x] Grid: a short tint on a cell another person changed
- [x] Sorted or filtered view: a row changed by others stays in place; the bar says "2 rows changed by others" with Show
- [x] Opened row: a field another person changes while I type keeps my text and asks "Cyril Frei changed this to … while you were typing. Keep mine / Use Cyril's"; the grid uses `cell-changed` 409 the same way
- [x] Undo touches only one's own changes (already in DG-585), now proven with real others
- [x] Tables in Shared folders take the folder's roles; the table's row rule can widen them (owner decision 30)
- [x] A person who loses access while the table is open stops receiving within one delivery and their next write is refused
- [x] At most 500 open streams per server; the 501st falls back to polling every 10 s, said in the bar
- [x] Assistant parity (owner rule 2026-12-18: an agent can do over MCP everything a person can do in the UI): every row of "Assistant parity" works over MCP, documented in `docs/managed-mcp.md`, with the contract version raised; the served skill is updated as that section says. The fresh assistant session with only MCP and the served skill (reads the changes since its last call, writes a cell another person changed and handles `cell-changed`) needs a live hosted server and moved to pilot acceptance, [DG-456](../../DG-456-pilot-acceptance/item.md)

## Scope

In: the above. Out: which cell or field another person is in, and typing indicators: a later real-time collaboration package (owner decision 32); working offline (decision 33: not in version one); presence in documents.

## Assistant parity

What a person does in this item: Others' changes, rows changed by others, who is here, the clash on one field, Shared folder roles.

| In the UI | Over MCP |
| --- | --- |
| Others' changes | `table changes {after: changeSeq}` answers the rows changed since, with author and change number, under the same rights (polling; no stream over MCP) |
| The clash | `table write` with `expectedVersion` is refused with `cell-changed` carrying the current value and its author; the agent decides, as "Keep mine / Use theirs" |
| Who is here | `table describe` answers `here` (names of people in the table now) |
| Shared folder roles | The existing `shared_folder_*` and `folder_access_*` tools; `describe` says which role a person has on rows |

Skill: Adds working beside people (changes, clashes) to `references/tables.md`.

## Acceptance (pass/fail)

`planning/Research/RS-45-user-tables/outputs/prototype/checks/team.mjs` (6 steps) rewritten for two real browsers against the hosted build. Plus: two browsers see each other's change within 1 s (median of 20); a revoked person receives nothing after the revocation (test fails when the per-delivery check is removed); a two-server test (two processes) delivers to both.

## Mockups

- [Who is here, and where](/Research/RS-45-user-tables/outputs/mockups/live-01-who-is-here.jpg): build only the tint of changed cells from this picture; the initials beside the tools and the outlines on cells are replaced by the top-right `PresenceAvatars` (owner decision 32)
- [Rows wait in a filtered view](/Research/RS-45-user-tables/outputs/mockups/live-02-rows-wait.jpg)
- [The same field at once: the second is asked](/Research/RS-45-user-tables/outputs/mockups/live-03-same-field.jpg)

## Test / gate

`pnpm gate`, a new two-browser walk step `tables-live`, the stream's DB suite.

## For the coding agent

- The behaviour is specified by this item, the [draft contract](/Research/RS-45-user-tables/outputs/2026-12-18-contract.md) and the prototype. Where they disagree, this item wins, then the contract; the prototype shows behaviour and words, never code to copy. It is a single-page React prototype on the elabs components with all data in the browser: no rights, no server, no persistence.
- Open the prototype: `planning/Research/RS-45-user-tables/outputs/prototype/tables-prototype.html` in a browser. Its source is under `planning/Research/RS-45-user-tables/outputs/prototype/src/`; its Chromium checks under `planning/Research/RS-45-user-tables/outputs/prototype/checks/` (they expect the build at `/home/claude/v3/dist-editor/editor.html` and Playwright; read them as executable scenarios).
- Words shown to people are part of the specification: use the prototype's wording unless this item says otherwise. No "relation", "lookup", "rollup" or "field" in the interface.
- Build and check in hosted mode (`pnpm dev`). Follow `.claude/CLAUDE.md`: list the checks with time estimates first, fail-without-fix proof for every bug-fix test, one squash commit, READY to the supervisor.

## Linked research

- [RS-45](/Research/RS-45-user-tables/topic.md), in particular the [draft contract](/Research/RS-45-user-tables/outputs/2026-12-18-contract.md)
