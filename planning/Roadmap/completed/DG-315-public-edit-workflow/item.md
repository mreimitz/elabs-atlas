---
type: "Roadmap Item"
title: "Public edit workflow: copy, suggest, approve, no publish step"
description: "What sits in Public is what every signed-in person reads, with no separate publish step. By default a change to a Public asset is made in a Personal copy and suggested back; the asset's owners review and approve it, and approval writes the change into the Public asset. Owners and co-owners may instead edit live in Public after a warning. This works the same in the Atlas UI and over MCP."
tags: ["roadmap", "DG-315"]
timestamp: "2026-11-05T12:30:19Z"
status: "done"
---

# Public edit workflow: copy, suggest, approve, no publish step

## Goal

What sits in Public is what every signed-in person reads, with no separate publish step. By default a change to a Public asset is made in a Personal copy and suggested back; the asset's owners review and approve it, and approval writes the change into the Public asset. Owners and co-owners may instead edit live in Public after a warning. This works the same in the Atlas UI and over MCP.

## Why it matters

Users cannot open Products in Public because owner edits there stay hidden drafts (reported 2026-11-04). The review of 2026-11-05 found that approving a suggestion leaves the Public asset's own content old, so a later owner edit brings the old content back; the sidebar menu never offers publish or propose; MCP cannot copy a Public asset; and nothing warns before a live edit. Owner decisions 2026-11-05: the held auto-publish fix ships with this item; Edit on an own Public asset asks each time (copy first, live with warning); out-of-date suggestions merge automatically; MCP copies automatically.

## Milestones

- [x] Server: approving a suggestion writes the approved content into the Public asset (head and publication agree), so neither an owner save nor the one-time catch-up can undo it; carries the held auto-publish fix from branch fix/public-auto-publish (a3cd9f4b) with a test that an approved suggestion survives the catch-up
- [x] Server: out-of-date suggestions merge automatically against the current Public content for diagrams and Markdown documents; only real clashes go back to the person who suggested
- [x] UI: Edit on a Public asset the person owns opens a dialog (Edit a copy in Personal, default; Edit live in Public, with warning); a reader's Edit makes the Personal copy and opens it
- [x] UI: the sidebar menu, Explorer, Home cards and File menu offer the same publish, suggest and copy items, with plain labels (Copy to Personal, Suggest changes, Publish to Public)
- [x] MCP: a write to a Public asset without an explicit live-edit request saves into an automatic Personal copy and returns how to suggest it; live edit only for owners with explicit confirmation; a copy tool exists; server instructions and skills warn before a live Public change
- [x] Docs: managed policy, server and MCP contracts describe the Public model; stale lines (a person approves every publication, restore never publishes, old Public section list) corrected
- [x] Publish together (owner report 2026-11-05): publishing a project, product, folder or document also publishes the parts it contains or names (its own About page, the author's own Personal drafts it references), in one transaction, in the UI and over MCP; a part the person cannot publish still blocks with a plain reason
- [x] Tree: a project or product shows as one item in the sidebar tree, not with its own About document; a product lists only its sub-products; a new project or product opens its page

## Linked research

No linked research yet.
