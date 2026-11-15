---
type: "Roadmap Item"
title: "History paging survives unrelated tenant changes"
description: "A document's History list keeps paging while other people create documents or sign in elsewhere in the tenant: an open history cursor is refused only by a change that can alter that document's history or who may read it, not by the tenant-wide policy epoch."
tags: ["roadmap", "DG-267"]
timestamp: "2026-11-02T01:06:42Z"
status: "done"
---

# History paging survives unrelated tenant changes

## Goal

A document's History list keeps paging while other people create documents or sign in elsewhere in the tenant: an open history cursor is refused only by a change that can alter that document's history or who may read it, not by the tenant-wide policy epoch.

## Why it matters

Today any document create or sign-in anywhere in the tenant invalidates every open History paging cursor, so the panel shows 'The list changed' and the reader must press Retry; in a busy tenant a long history becomes hard to page. Owner decision 2026-10-27: a new item that does not hold the release. Source: the known gap recorded for DG-213 in DC-08.

## Milestones

- [x] A server design for a narrower, per-document cursor epoch, listing the access and history changes that must still refuse a cursor, agreed with the owner before building
- [x] History cursors are refused only when that document's history or its readers' access changes: a DB test shows an unrelated document create and a sign-in leave an open cursor valid, while a grant change on the document still refuses it
- [x] The hosted walk pages a long history while another person creates a document, without 'The list changed'

## Design (owner decision 2026-11-01)

The owner chose "Only this document's access" (2026-11-01): History paging keeps going through sign-ins, creates and changes elsewhere, and restarts ("The list changed", 400 `invalid-cursor`) only when something changes who may see this document.

Today `history-services.mjs` returns the deployment-wide policy epoch (`policy_state`, advanced by every policy-mutating transaction that changed rows: every sign-in, folder and project creates, grants, administration) as the version its cursors bind. The design replaces it, for `history.list`, `revisions.list` and the MCP tool `history_list`, with a per-document access stamp: `d1:` and a SHA-256 digest, computed in the page's own read transaction from the policy facts that authorized the page, over:

- the document: folder, owner, author, visibility, current publication, trash state and its own grants (migration 065);
- every folder up its ancestry: parent, access mode, area slot, Personal owner, owners and grants;
- this reader's own access outcome: role, folder role, asset role, boundary and draft access.

Still refused: a grant or owner change on the document or any ancestor folder, an access-mode change on those folders, moving the document or an ancestor, a document owner change, a visibility or publication change on the document, and any change in this reader's access. While the document is in the trash every page is 404; a restore to the same place with the same access continues the list (nothing about its readers changed). Session and identity changes stay bound separately in every cursor.

No longer refused: sign-ins and sign-outs, API key changes, any create, grants and moves elsewhere, projects, imports, other people's administration changes, and saves, restores, renames and summary edits of this document (revisions are immutable, so the keyset position stays exact; the client sees a newer head when it loads the list again).

The stamp adds no authority: every page still re-authenticates and authorizes the document and each listed revision. No migration and no cursor format change; cursors issued before the change are refused once after deploy.

## Release scope

Not release-blocking: owner decision 2026-10-27, relayed by the supervisor session, makes this a new item that does not hold the release. Until it ships, Retry on "The list changed" recovers the list.

## Sources

- [DG-213 History release timeline](/Roadmap/completed/DG-213-history-release-timeline/item.md), "Known limits": any document create or sign-in refuses every open history cursor.
- [DC-08 Managed platform](/Docu/DC-08-managed-platform/doc.md), DG-213 increment, "Known gaps": the tenant-wide policy epoch question, now answered by this item.

## Linked research

No linked research yet.
