---
type: "Roadmap Item"
title: "MCP Media changes on Public documents need editLive"
description: "Every MCP media verb that changes a Public document's Media (update-item, delete-item, create-folder, update-folder, delete-folder) follows the Public guard as upload and stage do since contract 4.2.0: 409 public-live-edit-required without editLive, 403 public-live-edit-refused for a non-author, live for an author; and the DG-335 E3 review's open test carry-overs are closed."
tags: ["roadmap", "DG-452"]
timestamp: "2026-11-24T02:38:54Z"
status: "planned"
mcp: "in-item"
---

# MCP Media changes on Public documents need editLive

## Goal

Every MCP media verb that changes a Public document's Media (update-item, delete-item, create-folder, update-folder, delete-folder) follows the Public guard as upload and stage do since contract 4.2.0: 409 public-live-edit-required without editLive, 403 public-live-edit-refused for a non-author, live for an author; and the DG-335 E3 review's open test carry-overs are closed.

## Why it matters

A Public document's Media has no Personal copy, so these five verbs change production content from an assistant without the explicit live-edit confirmation every other Public write needs (DG-335 E3 review round 2, finding 1).

## Milestones

- [ ] update-item, delete-item, create-folder, update-folder and delete-folder are kind live document entries in server/managed/mcp/public-edit.mjs, with registry tests (409 without editLive, 403 non-author, author live), documented rows in docs/managed-mcp.md, the skill reference and a contract minor bump
- [ ] E3 test carry-overs: a from-catalog success compared with the route's 201 (seeded catalog entry); a unit test that MCP story readiness reports demo-framing in notChecked (no link-info, owner decision 2026-11-23); the import-template 3 MiB boundary (IMAGE_DATA_MAX_CHARS accepted, +4 refused); set-contributors and set-owner tool etags checked against the stored etag
- [ ] The remaining-operations DB suite drives the composed MCP adapter (composed.dependencies.mcp) or the unit composition test covers every E3 verb, so composition wiring drift fails a test

## Linked research

No linked research yet.
