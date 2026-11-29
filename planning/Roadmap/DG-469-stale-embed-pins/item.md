---
type: "Roadmap Item"
title: "Stale embed pins are shown to the author and can be updated"
description: "When any embed of a document has a newer readable head than the revision the document pins, the document bar says so ('1 embed changed since this revision pinned it') and offers Update pins, which saves a new document revision with the same text pinned to the current heads; MCP offers the same re-pin without text changes; a proposal lists the embeds whose pin is older than their head."
tags: ["roadmap", "DG-469"]
timestamp: "2026-11-29T10:05:00Z"
status: "active"
mcp: "in-item"
---

# Stale embed pins are shown to the author and can be updated

## Goal

When any embed of a document has a newer readable head than the revision the document pins, the document bar says so ('1 embed changed since this revision pinned it') and offers Update pins, which saves a new document revision with the same text pinned to the current heads; MCP offers the same re-pin without text changes; a proposal lists the embeds whose pin is older than their head.

## Why it matters

Owner report 2026-11-29: the author view resolves embeds live and shows each diagram's head, while readers of the published document get the pinned revisions, so the author never learns that readers will see an older diagram (example: a block view document pinning a 22 November diagram revision whose head is from 29 November).

## Milestones

- [ ] Server: one authorized answer lists, for a document revision, each ws/ embed whose pinned revision differs from its current readable head (reference, pinned and head revision ids and times, no content of an unreadable target); unreadable heads are left out, never named
- [ ] Update pins: a save of the unchanged text with every embed re-pinned to its current head, as one new revision with If-Match on the head; a document with no stale pin offers nothing; a concurrent edit is a 412 the author can reload
- [ ] Document bar: the notice and the Update pins action appear only for a person who can write the document and only while a pin is stale; the state is shown once, in the document bar (ui-controls rule)
- [ ] MCP: a re-pin operation (a document_write option or its own verb) that changes no text, with a documented row in docs/managed-mcp.md, the skill reference and a tool contract version bump; document_read view=pinned afterwards returns the head revision
- [ ] Proposals: the review lists the embeds whose pinned revision is older than their head, so the approver knows what readers will see
- [ ] Proof: DB suite tests for the stale list, the re-pin save and its authorization (a reader gets nothing, a writer of the document who cannot read a target sees no row for it); a hosted browser check edits an embedded diagram, sees the notice, presses Update pins and sees it gone

## Linked research

- [RS-33](/Research/RS-33-document-reader/topic.md)

## Notes

- Owner acceptance (2026-11-29): a document that embeds a diagram edited after the document's last save shows the stale-pin notice, and Update pins makes `document_read` with `view=pinned` return the head revision.
- Pins are derived when a document is saved (`server/managed/document-pins.mjs`, `block-pins.mjs`); readers of a publication see `publication-approved`, the saved pins. This item does not change what readers see; it makes a stale pin visible to the author and updatable.
