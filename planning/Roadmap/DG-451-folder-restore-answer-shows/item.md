---
type: "Roadmap Item"
title: "Folder restore answer shows the folder's parent"
description: "Restoring a folder from the Trash answers with the same folder, including its parent folder, that reading the folder afterwards shows, through the browser route and the MCP trash tool alike."
tags: ["roadmap", "DG-451"]
timestamp: "2026-11-24T01:23:26Z"
status: "planned"
mcp: "n/a: fixes an existing answer; the MCP trash restore-folder verb already shares the service"
---

# Folder restore answer shows the folder's parent

## Goal

Restoring a folder from the Trash answers with the same folder, including its parent folder, that reading the folder afterwards shows, through the browser route and the MCP trash tool alike.

## Why it matters

The restore response builds the folder with policy facts loaded for that folder only, so it reports no parent (parentId null) although the folder is back in its parent; a client that trusts the answer places the folder at the top level. Found by the DG-335 E2a DB suite on 2026-11-24.

## Milestones

- [ ] restoreDeletedFolder returns parentId as getFolder does for a reader of the parent; a DB test compares the restore body with the following GET, with fail-without-fix proof; the DG-335 activity-trash suite compares the whole folder again.

## Linked research

No linked research yet.
