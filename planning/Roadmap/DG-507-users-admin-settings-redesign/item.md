---
type: "Roadmap Item"
title: "Users administration in Settings: list, filters and detail panel"
description: "The Users tab in the Settings window shows three columns (person with email, role, last sign-in with a status dot), counted filter chips, Invite as the accent action, and a detail panel beside the list."
tags: ["roadmap", "DG-507"]
timestamp: "2026-12-01T11:19:39Z"
status: "planned"
mcp: "n/a: administration UI layout only; if the list answer gains fields they reach the MCP user listing in this item"
---

# Users administration in Settings: list, filters and detail panel

## Goal

The Users tab in the Settings window shows three columns (person with email, role, last sign-in with a status dot), counted filter chips, Invite as the accent action, and a detail panel beside the list.

## Why it matters

Owner, 2026-11-30: the admin UI for managing users is terrible. Owner chose to keep it in Settings (concept section 2) on 2026-11-30.

## Milestones

- [ ] Server list answer carries last sign-in and status for each person, if not already present
- [ ] Users tab redesigned with columns, counted filter chips, accent Invite and a side detail panel, using the shared people picker
- [ ] settings-browser and users-tab-flow tests plus the inviteWalk and handoverWalk steps pass on the new layout

## Linked research

No linked research yet.

## Owner decisions (2026-11-30)

From the people-and-sharing concept page the owner reviewed and approved on 2026-11-30 (kept on the owner's machine in the git-ignored local design folder, `people-and-sharing/index.html` and `decisions.md`, with screenshots of today's share dialog and Users tab):

1. The access dialog lists people who reach an item through a parent folder, marked "Through '<folder>'", not removable there (one extra server read).
2. "General access" (Only people listed / Everyone signed in / Same as parent folder) replaces the Restricted checkbox and the Add everyone button.
3. Users administration stays in the Settings window: three columns (person and email, role, last sign-in with status dot), counted filter chips, Invite as the accent action, detail panel beside the list.
4. Personal shows the shared mark on the shared folder or item only; the folder header says it once; an item with extra people of its own shows "+N". Needs a per-item sharing summary from the server and MCP.

The shared people picker (one picker for every people search) already shipped on 2026-11-30; build on it.
