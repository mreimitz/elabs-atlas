---
type: "Roadmap Item"
title: "Asset owner hands over ownership"
description: "The owner of a shared asset (in Public or a shared folder) can hand its ownership to another person from the Access dialog, at once, and the new owner is told in the inbox; private drafts are excluded."
tags: ["roadmap", "DG-276"]
timestamp: "2026-10-29T11:56:32Z"
status: "done"
---

# Asset owner hands over ownership

## Goal

The owner of a shared asset (in Public or a shared folder) can hand its ownership to another person from the Access dialog, at once, and the new owner is told in the inbox; private drafts are excluded.

## Why it matters

Owner request 2026-10-29: an asset's owner in Public must be able to hand it over. Until now only folder owners and administrators could change an asset's owner, so a reader of Public who owned a published asset could never pass it on.

## Owner decisions (2026-10-29)

- The asset's current owner can hand it over; folder owners and administrators keep Change owner.
- The handover is immediate after the existing confirmation; the new owner is notified; there is no accept step.
- The previous owner keeps only the access their folder gives them.
- It applies to every shared asset, in Public and in shared folders. Private drafts are excluded.

## Acceptance criteria

- `document.owner.manage` allows a folder owner or the document's owner, for shared documents only; a private draft is refused by the server and offers nothing in the interface.
- The previous owner loses every owner-only right (for example deleting the asset).
- The new owner gets an inbox entry through the existing notification path.
- The existing Change owner panel is reused; every person shown has the shared avatar; a plain reader is not offered it.
- Policy unit tests, PostgreSQL tests and a walk step (Public asset handed over in the interface, the new owner sees it as theirs and the notification, light and dark), each new test failing without the change.

## Milestones

- [x] Policy and server allow the document's own owner to change the owner of a shared document; private drafts refused
- [x] The new owner gets an owner-handover inbox entry
- [x] The Access dialog offers Change owner to the asset's own owner, with avatars; a plain reader is not offered it
- [x] Unit, PostgreSQL and walk proof; contract documents updated

## Linked research

No linked research yet.
