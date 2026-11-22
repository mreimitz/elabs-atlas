---
type: "Roadmap Item"
title: "Admin MCP access to story designs and themes"
description: "Administrators' MCP clients can read and write story designs and themes (story_template_read, story_template_write, theme_read, theme_write) through the same validation, revision and audit path as the Design area (RS-36 contract C; owner decision 2026-11-22: read and write)."
tags: ["roadmap", "DG-420"]
timestamp: "2026-11-22T13:36:17Z"
status: "planned"
mcp: "in-item"
---

# Admin MCP access to story designs and themes

## Goal

Administrators' MCP clients can read and write story designs and themes (story_template_read, story_template_write, theme_read, theme_write) through the same validation, revision and audit path as the Design area (RS-36 contract C; owner decision 2026-11-22: read and write).

## Why it matters

Design changes such as the deck tokens can today only be made by hand in the UI; an admin's LLM client cannot inspect or patch them.

## Milestones

- [ ] four tools with server-side admin check and the not-found refusal for others
- [ ] expectedRevision conflict handling, schema validation, audit rows
- [ ] docs/managed-mcp.md rows, skill reference, contract version bump; unit and DB tests

## Linked research

- [RS-36](/Research/RS-36-deck-fidelity-base-features/topic.md)
