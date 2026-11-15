---
type: "Roadmap Item"
title: "MCP coverage for collaboration, history, media and the Design area"
description: "An LLM client acting as the person can see who holds a draft lock and request or answer a takeover, read and clear its inbox, accept or reject comment suggestions, read a document's history digest and compare two revisions, manage media folders and items, look up people by name, and read, draft and propose themes and designs and their artwork pieces in the Design area, through facade tools with the same server-side permissions as the HTTP and Design routes."
tags: ["roadmap", "DG-335"]
timestamp: "2026-11-12T11:55:00Z"
status: "planned"
depends_on: ["DG-330", "DG-334"]
effort: "L (5 days)"
priority: "P2"
mcp: "in-item"
---

# MCP coverage for collaboration, history, media and the Design area

## Goal

An LLM client acting as the person can see who holds a draft lock and request or answer a takeover, read and clear its inbox, accept or reject comment suggestions, read a document's history digest and compare two revisions, manage media folders and items, look up people by name, and read, draft and propose themes and designs and their artwork pieces in the Design area, through facade tools with the same server-side permissions as the HTTP and Design routes.

## Why it matters

RS-29 measured 114 of 218 contract operations without a tool. Owner decision 2026-11-08: MCP gains the collaboration, history and media-plus-people families; admin, statistics and feedback stay excluded (with announcements, sharing emails and the Markdown folder import excluded earlier). Today MCP only receives a locked refusal it cannot act on, and an AI client that drafts a document stops at media and people.

## Milestones

- [ ] Collaboration facade: locks (get, acquire, release, request and answer takeover, take over), inbox (list, unread, mark), comment suggestions (accept, reject) and thread read or mute; permissions and 403 parity tested against the HTTP routes; the exclusion list moves these operations from planned to covered. Check: DB tests with fail-without-fix proof per refusal.
- [ ] History facade: history list, revision summary, compare two revisions (export request and record excluded by owner decision 2026-11-12, contract 3.1.0); same permissions as the routes; guide topic added. Check: contract and DB tests.
- [ ] Media and people facade: media folders and items (list, create, update, delete) beyond the DG-313 picture upload, and people lookup by name with the same directory limits and consent policy as the web app; guide topic added. Check: contract, DB and negative-security tests; the coverage test shows zero unlisted operations.
- [ ] Design area facade: themes and designs (read, draft, proposal and review, publication, impact report) and artwork pieces (list, add, replace, retire into a draft); same permissions as the Design routes; guide topic added; the MCP reach of DG-178, DG-320, DG-323, DG-326 and DG-328 (owner decision 2026-11-11). Check: contract and DB tests.
- [ ] Remaining operations (owner decision 2026-11-11, from DG-330's coverage test): every implemented operation that had no MCP decision reaches MCP: comment editing and pictures, folder-share preview, proposal reconcile, snapshot and merge, publication read, asset upload and image promotion, story template import, link preview (browser-session only since DG-283; decide how a tool reaches it), document owner read and change, product from catalog, project uses, applications, contributors and owner, used-in and visit, document watch and notification settings, document and personal activity and view counts, deleted folders list, read and restore, story readiness. The list is the `planned` entries with this decision in `x-managed-mcp.exclusions`. Check: each family leaves `exclusions` for a tool or facade verb, and the coverage test stays green.

## Linked research

- [RS-29](/Research/RS-29-hosted-mcp-review/topic.md)
