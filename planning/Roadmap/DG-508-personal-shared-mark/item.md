---
type: "Roadmap Item"
title: "Shared mark in Personal"
description: "In Personal, a shared folder or item carries a small shared mark on itself only; a folder header says it once; an item with extra people of its own shows +N."
tags: ["roadmap", "DG-508"]
timestamp: "2026-12-01T11:19:42Z"
status: "planned"
mcp: "in-item"
---

# Shared mark in Personal

## Goal

In Personal, a shared folder or item carries a small shared mark on itself only; a folder header says it once; an item with extra people of its own shows +N.

## Why it matters

Owner, 2026-11-30: there is no way to see in Personal, at folder and document level, whether something has been shared. Owner chose the mark on the shared item only (concept section 3) on 2026-11-30.

## Milestones

- [ ] Server: a per-item sharing summary (shared or not, count of extra people) in the folder listing, inside the existing policy checks
- [ ] Side bar and explorer show the mark, the folder header line and +N; a walk check covers a shared folder and an item with its own extra people
- [ ] MCP: the listing tools return the same sharing summary; docs/managed-mcp.md rows and contract version bumped

## Linked research

No linked research yet.

## Owner decisions (2026-11-30)

From the people-and-sharing concept page the owner reviewed and approved on 2026-11-30 (kept on the owner's machine in the git-ignored local design folder, `people-and-sharing/index.html` and `decisions.md`, with screenshots of today's share dialog and Users tab):

1. The access dialog lists people who reach an item through a parent folder, marked "Through '<folder>'", not removable there (one extra server read).
2. "General access" (Only people listed / Everyone signed in / Same as parent folder) replaces the Restricted checkbox and the Add everyone button.
3. Users administration stays in the Settings window: three columns (person and email, role, last sign-in with status dot), counted filter chips, Invite as the accent action, detail panel beside the list.
4. Personal shows the shared mark on the shared folder or item only; the folder header says it once; an item with extra people of its own shows "+N". Needs a per-item sharing summary from the server and MCP.

The shared people picker (one picker for every people search) already shipped on 2026-11-30; build on it.
