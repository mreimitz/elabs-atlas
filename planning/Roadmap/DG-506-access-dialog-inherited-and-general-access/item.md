---
type: "Roadmap Item"
title: "Who has access: inherited people shown, one General access choice"
description: "The access dialog for a folder or document lists people who reach it through a parent folder, marked Through '<folder>' and not removable there, and one General access choice (Only people listed / Everyone signed in / Same as parent folder) replaces the Restricted folder checkbox and the Add everyone button."
tags: ["roadmap", "DG-506"]
timestamp: "2026-12-01T11:19:38Z"
status: "planned"
mcp: "in-item"
---

# Who has access: inherited people shown, one General access choice

## Goal

The access dialog for a folder or document lists people who reach it through a parent folder, marked Through '<folder>' and not removable there, and one General access choice (Only people listed / Everyone signed in / Same as parent folder) replaces the Restricted folder checkbox and the Add everyone button.

## Why it matters

Owner, 2026-11-30: the access modals are terrible; people cannot see who really has access or set the common cases in one step. Owner approved concept sections 1 and 2 (Show them; Yes, one choice) on 2026-11-30.

## Milestones

- [ ] Server read returns inherited grants with their source folder (one extra read), behind the existing policy checks
- [ ] General access choice stored and enforced on the server, mapping today's restricted flag and everyone grant without data loss
- [ ] Dialog UI: inherited rows marked and not removable, General access control; walk steps accessDialogWalk and singleAssetShareWalk updated
- [ ] MCP: folder_access_get and asset_access_get return inherited rows; folder_access_set takes the General access value; docs/managed-mcp.md rows and contract version bumped

## Linked research

No linked research yet.

## Owner decisions (2026-11-30)

From the people-and-sharing concept page the owner reviewed and approved on 2026-11-30 (kept on the owner's machine in the git-ignored local design folder, `people-and-sharing/index.html` and `decisions.md`, with screenshots of today's share dialog and Users tab):

1. The access dialog lists people who reach an item through a parent folder, marked "Through '<folder>'", not removable there (one extra server read).
2. "General access" (Only people listed / Everyone signed in / Same as parent folder) replaces the Restricted checkbox and the Add everyone button.
3. Users administration stays in the Settings window: three columns (person and email, role, last sign-in with status dot), counted filter chips, Invite as the accent action, detail panel beside the list.
4. Personal shows the shared mark on the shared folder or item only; the folder header says it once; an item with extra people of its own shows "+N". Needs a per-item sharing summary from the server and MCP.

The shared people picker (one picker for every people search) already shipped on 2026-11-30; build on it.
