---
type: "Roadmap Item"
title: "MCP comment tools"
description: "Hosted MCP tools comment_list, comment_read, comment_create, comment_reply, comment_resolve, comment_reopen and comment_reattach acting as the key's person, storing via mcp for statistics only."
tags: ["roadmap", "DG-211"]
timestamp: "2026-10-27T14:19:29Z"
status: "done"
---

# MCP comment tools

## Goal

External LLM clients, acting as the key's owner, can list, read, create, reply to, resolve, reopen and re-attach comment threads through the hosted MCP endpoint, so a person can ask their assistant to "work through the open comments on this diagram".

## Why it matters

Atlas's interface for LLMs is its MCP endpoint (it calls no model itself). Plan §6 and §8 criterion 4 (`.review/comments/PLAN-comments.md`) require an assistant to read a comment, fix the diagram and resolve the thread, with the commenter notified naming the person who resolved it.

## Problem

There are no comment tools today. Owner decision 9 (§11 row 9): entries written through MCP store `via = 'mcp'` but no badge is shown; the person is the author. Comment bodies are user data and must never be followed as instructions; the MCP server instructions already say so ([protocol.mjs](../../../../server/managed/mcp/protocol.mjs), line 181), so no instruction change is needed. Prototype: comments prototype scene 3, "Notifications and the MCP loop".

## Design

New tools in `server/managed/mcp/comment-tools.mjs`, each a thin wrapper over [DG-203](../DG-203-comments-core/item.md)'s comment services with the key owner's permissions:

- `comment_list({ assetId, status?, anchor? })` returns threads with anchor labels and first entries.
- `comment_read({ threadId })` returns the thread with entries.
- `comment_create({ assetId, anchor, body, mode? })` with `mode` `comment` or `question`; `suggestion` only for documents, with a patch.
- `comment_reply({ threadId, body, resolve? })`.
- `comment_resolve({ threadId, note? })` and `comment_reopen({ threadId })`.
- `comment_reattach({ threadId, anchor })`.

All writes store `via = 'mcp'`. Costs are added to `TOOL_COSTS` in [tools.mjs](../../../../server/managed/mcp/tools.mjs) and the tools are registered in `createManagedTools`. Errors use the existing MCP error mapping.

## Acceptance criteria

Checked by a new MCP test against the database unless stated otherwise.

- With a Reader's key, `comment_create` on a node creates a thread authored by that Reader with `via = 'mcp'`; the browser shows it with the Reader's name and no badge (browser proof).
- With the owner's key, `comment_list` returns the open thread; after `diagram_write` fixing the node, `comment_reply({ resolve: true })` resolves it; with [DG-210](../DG-210-comment-notifications/item.md) merged, the Reader's inbox shows "resolved by <owner>" (plan §8 criterion 4, amended by decision 9: no badge).
- With a key whose owner cannot read the asset, every tool returns the same refusal as `diagram_read`.
- A Reader's key cannot resolve someone else's thread.
- `tools/list` includes the seven tools with input schemas.

## Milestones

- [x] Tool definitions and handlers over the comment services.
- [x] Registration and costs.
- [x] MCP tests including permission refusals; browser proof step for the no-badge rule.

## Files to touch

New (owned by this item):

- `server/managed/mcp/comment-tools.mjs`
- `scripts/tests/managed-mcp-comments.test.mjs`

Shared (additive): [mcp/tools.mjs](../../../../server/managed/mcp/tools.mjs) (registration and costs), [managed-platform-contract.md](../../../../docs/managed-platform-contract.md) (MCP tool list), [managed-e2e-browser.mjs](../../../../scripts/tests/managed-e2e-browser.mjs).

Source areas: `server/managed/mcp`, `docs`.

## Dependencies

[DG-203](../DG-203-comments-core/item.md). The resolve-notification acceptance step needs [DG-210](../DG-210-comment-notifications/item.md); the rest does not.

## Parallel work

- [DG-201](../DG-201-markdown-folder-import/item.md): must rebase for the contract document only.
- Independent of every other item in DG-186 to DG-202; it can start as soon as DG-203 merges.

## Gates

- `pnpm check`, `pnpm format:check`.
- The database test suite for the MCP test.
- The hosted browser proof (CI job `managed-e2e`) stays green with the step above.

## Out of scope

Changes to the MCP server instructions; a comment tool for catalog entries. Plan-wide exclusions: no realtime sync; no comments in exports (decision 10); no audit or GDPR screens (decision 11); no visible "via MCP" badge (decision 9).

## Decisions needed

None.

## Linked research

- [RS-17](../../../Research/RS-17-collaboration-comments-history-reviews-views/topic.md), Collaboration: comments, history, reviews, views.
