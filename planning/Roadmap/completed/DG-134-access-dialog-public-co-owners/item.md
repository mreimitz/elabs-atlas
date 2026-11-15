---
type: "Roadmap Item"
title: "One access dialog and folder co-owners inside Public"
description: "Every Access and Share entry opens one fixed-size dialog in which a folder's owners search for colleagues, add them with a role, change roles and remove them, for folders in Personal, Shared and Public; and a person made co-owner of a folder created inside Public manages that folder and everything below it without becoming an administrator."
tags: ["roadmap", "DG-134"]
timestamp: "2026-10-12T06:31:36Z"
status: "done"
---

# One access dialog and folder co-owners inside Public

## Goal

Every Access and Share entry opens one fixed-size dialog in which a folder's owners search for colleagues, add them with a role, change roles and remove them, for folders in Personal, Shared and Public; and a person made co-owner of a folder created inside Public manages that folder and everything below it without becoming an administrator.

## Why it matters

The owner found on the live server (2026-10-12) that the Access dialog of a Public folder offers no way to add a colleague as co-owner to help administer its content, and that access is split across a read-only Access dialog and a separate Share dialog that grows and jumps as people are added. Inside Public the server ignores every grant above Reader for non-administrators (DG-126), so delegating one folder today means making someone an administrator of all of Atlas.

## Milestones

- [x] Policy: inside Public, an explicit user co-owner grant on a folder that is not one of the six fixed area folders counts as folder-owner for that folder and everything below it; grants on the fixed folders still count for nobody but administrators; only the Co-owner role can be granted inside Public; server tests prove allow and deny paths
- [x] One fixed-size Access dialog replaces the Access and Share dialogs: name search with role on top, scrolling people list with role picker and remove, locked rows for Everyone signed in and Administrators in Public, Save with the existing confirmations, read-only for people who do not own the folder
- [x] Reviews and folder actions reach a Public co-owner: proposals into their folder appear in their Reviews and they can approve them, create subfolders and edit there; refused everywhere else in Public
- [x] Hosted browser proof: a second test person made co-owner of a Public folder works there and is refused in a sibling folder; the dialog keeps its size while searching and adding; dark theme, phone width and keyboard-only checks for the dialog
- [x] Docs updated: managed-policy Public area rules and design note, platform contract, and DG-56 amendment

## Owner decisions (2026-10-12)

- A co-owner added to a Public folder is a co-owner of that folder only: they edit and approve proposals into it, create subfolders, and add or remove its people. They gain nothing anywhere else in Public or Atlas. Contributors inside Public were offered and not chosen.
- The Public root and its five fixed folders (Diagrams, Components, Templates, Examples, Catalog) stay administrator-only. Each still records the administrator who set the server up as its owner; counting that record would make that person a permanent owner of all Public content, so co-owners there would need a data cleanup first. That wider scope was offered and not chosen.
- Whoever created an ordinary Public folder is already recorded as its co-owner. That record starts to count, so a creator who later loses the administrator role stays co-owner of the folders they created until someone removes them.
- Access and Share become one fixed-size dialog in which owners search, add and remove people (owner request 2026-10-12, for Public and for shared folders alike).

## Design

### Policy (server)

- `folderRole` inside Public: an administrator with bound evidence stays folder-owner everywhere in the tree. For anyone else the rank stays capped at reader, except that a `user` grant with role `folder-owner` for the actor, held on an ordinary folder (no `slot`) on the walk from the target folder up to the Public root, ranks the actor `folder-owner`. Grants on slot folders, group grants, everyone-signed-in grants and reader or contributor grants still count for nothing above reader inside Public, so no legacy grant changes meaning.
- `folder.manage` on an ordinary Public folder accepts only `user` grants with role `folder-owner` (plus the inherited access mode it already requires); a reader, contributor, group or everyone grant there is refused. The Public root and the fixed folders keep their current rules (administrators only; the root keeps its restricted mode and everyone reader grant).
- The existing rule that a folder keeps at least one owner applies unchanged, so the last recorded co-owner of a Public folder can be replaced but not removed.
- Every action that already asks `folderRole` (create, edit, move, delete, approve, grants, name search) follows from this. Any action that checks administrator evidence directly inside Public is listed and decided in the plan.

### One Access dialog (client)

- One component, opened from every Access… and Share… entry, for a folder in Personal, Shared or Public and for a diagram (which shows its folder's people). The separate Share dialog is removed; one component per screen.
- Fixed size on desktop (about 640 by 600 pixels, never taller than the window), full width on a phone. The header, the add row and the footer never move; only the people list scrolls. Search results open in a popover over the list, so the dialog never grows or jumps.
- Add row: a name search (from two characters, as today) and the role for the people added. In Public only Co-owner is offered. Each result has Add, or a Has access / Added badge. "Add everyone signed in" stays outside Public. Adding by directory ID is shown only when the server offers no name search.
- People list: name, You and Group badges, a role picker, Remove, and "Not saved yet" on unsaved rows. In Public two locked rows head the list: Everyone signed in (Reader, from Public) and Administrators (Owner, by role). An older grant on a Public folder that is not a person's co-owner grant is listed as having no effect there and is dropped by the next save.
- Restricted folder: the checkbox stays at the bottom of the scrolling area, never inside Public.
- Footer: Cancel and Save. Save sends the whole list with the folder's ETag, as today, and still asks first before the person removes themselves as co-owner or changes the restricted setting.
- A person who does not own the folder sees the same dialog read-only: the explanation, the owner names the server gives them, no add row and no remove.
- A diagram's "Change owner…" stays as it is.

### Out of scope

- Co-owners on the Public root or the five fixed folders (decided above).
- Contributors and groups inside Public.
- Showing owner names to readers (still waits on the folder and document access reads listed under DG-56).

### Coordination

- DG-133 (sharing email) is on `main`: the Share dialog's save emails every person added. The one Access dialog's save keeps that step unchanged.
- Plan: [2026-10-12 DG-134 access dialog plan](/Roadmap/plans/2026-10-12-dg-134-access-dialog-plan.md). Milestone 1 landed in `c696aec5`; milestone 2 in `560b65ea` and `63ec2489`, checked against the mocked hosted session by `scripts/tests/settings-browser.mjs`; milestone 5 with this change. Milestone 3 is proven by the database test "a person made co-owner of a Public folder manages it and nothing else in Public" in `scripts/integration/managed-areas.test.mjs` (`node scripts/test-managed-db.mjs --areas-only`). Milestone 4 is proven by `publicCoOwnerWalk` in `scripts/tests/managed-e2e-browser.mjs`, run on 2026-10-12 together with the other Public walks (46 of 46 checks); the owner chose to finish without a run of the whole walk, so the next full run or the CI job `managed-e2e` checks the rest of the hosted app.

## Linked research

- [RS-07](/Research/RS-07-hosted-platform-architecture/topic.md)
