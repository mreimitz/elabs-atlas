---
type: "Roadmap Item"
title: "MCP: the story flow without a reconnect, approval prompts a person can read"
description: "A fresh API key with the Stories group ticked in a fresh client creates, validates and renders a story without tools_enable and without a restart, and the approval prompt of a call on one document shows that document's title, checked by the server."
tags: ["roadmap", "DG-383"]
timestamp: "2026-11-24T12:00:37Z"
status: "done"
mcp: "in-item"
---

# MCP: the story flow without a reconnect, approval prompts a person can read

## Goal

A fresh API key in a fresh client creates, validates and renders a story without tools_enable and without a restart, and the approval prompt of a call on one document shows that document's title, checked by the server.

## Why it matters

Review of 2026-11-20: the story tools appeared only after Claude Desktop was restarted, and the approval card for Document read showed a bare id. New keys list core only, the endpoint cannot announce a changed list, and clients are reported not to refresh on such a notice, so the flow has to work from what is listed at connect. RS-34 items 2 and 3; takes the story part of DG-343's milestone "Core finishes the flow".

## Milestones

- [x] Dropped by owner decision 2026-11-24 (stories stay opt-in and the 60 KB default tools/list budget stays: the story facade in core measured 82,950 bytes): a story facade in core with the verbs contract, read, create, write, validate and render answers exactly as the six story tools, which stay in the stories group (decision D3 of RS-34)
- [x] The size of tools/list for core is recorded before and after
- [x] Every tool with a documentId input accepts an optional title; a title equal to the document's (case and surrounding space ignored) changes nothing in the answer; a different one is refused with invalid-request before any read or write (decision D4 of RS-34, awaiting the owner)
- [x] The served guide and the server instructions tell a client to send title (naming a story entry in core dropped with the first milestone, owner 2026-11-24: they say how to add the stories group)
- [x] The API key dialog in Settings offers the tool groups and shows the connection snippet for Claude Desktop and Claude Code with the matching Atlas-Tool-Groups header
- [x] Tool contract version bumped; rows in docs/managed-mcp.md; skill references updated
- [ ] In a fresh Claude Desktop connection with a fresh key whose Stories group is ticked (no tools_enable and no restart since stories stay opt-in, owner 2026-11-24): a story is created, validated and rendered, and the approval card of a read shows the title

## Linked research

- [RS-34](/Research/RS-34-user-feedback-solutions/topic.md)

## Scope and references

- Solution: [RS-34 solutions paper](../../../Research/RS-34-user-feedback-solutions/outputs/2026-11-21-feedback-solutions.md), sections 3.2 and 3.3.
- Files: `server/managed/mcp/groups.mjs` (`MEMBERS`, `toolsEnableTool`), `server/managed/mcp/story-tools.mjs`, `server/managed/mcp/document-tools.mjs`, `server/managed/mcp/protocol.mjs`, `server/managed/mcp/guide.mjs`, `server/managed/mcp/story-guide.mjs`, the API key dialog in Settings, `docs/managed-mcp.md`, `mcp/skills/`.
- Boundary: takes the story part of the milestone "Core finishes the flow" of [DG-343](../../DG-343-mcp-first-class-client/item.md), which keeps the rest and is not changed by this entry.
- Open decisions: D3 (facade or the six tools in core) and D4 (a title that does not match is refused). Both parts ship with one contract bump.
- Not in this item: announcing a changed tool list to clients (`listChanged`); the other tool groups' place in core.
