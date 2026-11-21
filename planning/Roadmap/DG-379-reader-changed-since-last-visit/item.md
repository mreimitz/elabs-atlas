---
type: "Roadmap Item"
title: "Document reader: changed since your last visit"
description: "A reader who returns to a document that changed sees which sections changed since they last read it: one line under the masthead with a link to the first change, and a dot on each changed chapter in the outline."
tags: ["roadmap", "DG-379"]
timestamp: "2026-11-21T17:40:03Z"
status: "planned"
mcp: "in-item"
---

# Document reader: changed since your last visit

## Goal

A reader who returns to a document that changed sees which sections changed since they last read it: one line under the masthead with a link to the first change, and a dot on each changed chapter in the outline.

## Why it matters

None of Confluence, SharePoint or Notion tells a returning reader what changed in the page in front of them. Atlas already records each viewer's views with their revision (asset_views, migration 041) and can compare revisions. Decision D9 of RS-33.

## Milestones

- [ ] Server read: the caller's previous user-channel view of the document (ended more than 30 minutes before the current one) and the heading ids whose sections differ between that revision and the one shown; never another reader's views; permission checked on the server
- [ ] Nothing is shown without a previous view, for the same revision, or for the owner's own draft views
- [ ] Line under the masthead and dots in the outline as outline/outline.expected.json (changed)
- [ ] The read is available over MCP with a documented row in docs/managed-mcp.md, or the item records an owner exclusion
- [ ] DB suite for the read; hosted browser proof step with two revisions and two readers

## Linked research

- [RS-33](/Research/RS-33-document-reader/topic.md)

## Contract, fixtures and scope

- Binding: [contract 3, outline and masthead](../../Research/RS-33-document-reader/outputs/2026-11-21-contract-outline-and-masthead.md) section 4; [concept paper](../../Research/RS-33-document-reader/outputs/2026-11-21-document-reader-concept.md) decision D9.
- Fixtures: `tests/fixtures/document-reader/outline/outline.expected.json` (`changed`). The item adds the DB suite's own cases.
- Server: `server/managed/view-services.mjs` (the previous view), the history service's revision compare; data in `asset_views` (migration 041). No new table.
- Design: the [interactive prototype](../../Research/RS-33-document-reader/outputs/document-reader-prototype.md) is the reference for structure, order and sizes. Colours, surfaces and components come from the active theme and brand-ui (RS-20 decision); nothing is hard-coded and no organisation name enters code.
- Depends on [DG-373](../completed/DG-373-reader-masthead-trust-strip/item.md) and [DG-375](../DG-375-reader-outline-rail/item.md). Last in the order.
