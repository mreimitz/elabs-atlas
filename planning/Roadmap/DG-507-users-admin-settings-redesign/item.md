---
type: "Roadmap Item"
title: "Users administration in Settings: list, filters and detail panel"
description: "The Users tab in the Settings window shows three columns (person with email, role, last sign-in with a status dot), counted filter chips, Invite as the accent action, and a detail panel beside the list."
tags: ["roadmap", "DG-507"]
timestamp: "2026-12-01T11:19:39Z"
status: "active"
mcp: "in-item"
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

## Design decisions (2026-12-01)

Asked before building; the owner answered Q1 and Q3 (through the supervisor's question on 2026-12-01), the supervisor Q2 and Q4.

1. Email under the name (owner): shown where Atlas already stores it, the personal sign-in account's address. Under the company directory and in development sign-in it is unknown and the row shows the name alone. Storing the address at every sign-in is a later item. The list answer gains an `email` field (null where unknown), which reaches the MCP user listing in this item.
2. Folders in the detail panel (supervisor): a Folders row with the existing "View folders" action, no owned-folder count.
3. Filter chip counts (owner): counted over the people loaded so far, shown as "50+" while more pages exist; no server change.
4. Controls (supervisor):
   - Chips Everyone, Active, Suspended, Administrators, Not signed in yet, and "Needs new owner" only while folders wait for one; they replace the Status, Role and Directory selects.
   - The row menu goes; every action is in the detail panel.
   - "Select" (gray plate beside the search) shows the checkboxes and the bulk bar, replacing the always-on checkbox column.
   - Invite stays the one accent; the Statistics button goes (the Settings menu has Statistics).
   - Person, Role and Last sign-in headers stay sortable.
   - The panel actions keep the approved concept's wording, "Hand over folders…" and "Sign out everywhere…", although they are three words (the two-word rule of the controls rules): two words would name a different action (sign out of this device; hand over one folder). No other label takes this exception.
   - "Load more" and Retry under the list are gray plates, like every other labelled control that is not the accent (review finding 2026-12-01: they were outline buttons, shared with the other lists).

## Acceptance criteria

1. The Users tab shows three columns:
   - Person: avatar, name, the email when known, and "(you)" on the signed-in administrator's own row.
   - Role.
   - Last sign-in: a date or "Never", with a status dot and word only when the person is not active.
   - No tinted rows, no outlined badges, no row menu.
2. The chips filter the list and show their counts; the search matches name and email.
3. Choosing a row opens the detail panel beside the list. It shows Role (including "Through the company group"), Status, Directory, Sessions, API keys and Folders, with the actions. Each action opens the same dialog as before.
4. Select mode shows the checkboxes and the bulk bar; leaving it clears the selection.
5. One accent control (Invite) and no outline buttons in the tab.
6. The list answer carries `email` (administration DB suite); the contract, the MCP listing and its docs are updated.
