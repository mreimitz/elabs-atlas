---
type: "Roadmap Item"
title: "Home row details the reads do not carry yet"
description: "The Home rows say what the state images show where today's reads lack the fact: the minor version of a template update, who shared a folder and when, a project's move to Released, and the second line of a product update."
tags: ["roadmap", "DG-502"]
timestamp: "2026-12-01T08:45:08Z"
status: "planned"
mcp: "in-item"
---

# Home row details the reads do not carry yet

## Goal

The Home rows say what the state images show where today's reads lack the fact: the minor version of a template update, who shared a folder and when, a project's move to Released, and the second line of a product update.

## Why it matters

Without these facts Home falls back to a plain who-did-what-to-which line, so a template update cannot say how big it is, a folder share cannot name its sharer, and a project's release looks like any other change (lead decision 2026-12-01, DG-489 question c).

## Milestones

- [ ] Template update rows carry the version step (minor or patch) from stored revision facts
- [ ] Folder shares appear in the since read with the sharer and a share time, which needs a stored grant time
- [ ] Project updates say when a project moved to Released, from a stored stage change
- [ ] Product update rows carry a second line from the release notes
- [ ] Each new fact reaches MCP through the inbox verbs and is documented

## Linked research

- [RS-39](/Research/RS-39-home-page/topic.md)
