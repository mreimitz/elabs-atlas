---
type: "Roadmap Item"
title: "Comment reader anchors follow publication"
description: "When a new version of a document is published, every comment thread's reader-visible anchor and label (published_anchor, published_anchor_label from DG-203) catch up to the thread's current anchor if that anchor exists in the new publication, so publication-only readers stop seeing a comment on an element the new version no longer has."
tags: ["roadmap", "DG-238"]
timestamp: "2026-10-27T08:42:56Z"
status: "done"
---

# Comment reader anchors follow publication

## Goal

When a new version of a document is published, every comment thread's reader-visible anchor and label (published_anchor, published_anchor_label from DG-203) catch up to the thread's current anchor if that anchor exists in the new publication, so publication-only readers stop seeing a comment on an element the new version no longer has.

## Why it matters

DG-203 keeps a separate reader copy of each thread's anchor so draft-only element ids never leak to readers. Publishing writes no revision, so the re-anchoring revision hook never runs and the reader copy only moves on a re-attach. Owner decision 2026-10-24: ship comments without this, follow up as its own item because it touches the publication code in review-services.mjs.

## Milestones

- [x] A publication hook (in the same transaction as the publication insert, both insert sites in review-services.mjs) moves each thread's reader copy to its current anchor when the new publication's revision contains it, and leaves it unchanged otherwise
- [x] DB test: editor re-attaches a publication thread to a draft-only element, a reader still sees the old anchor; after publishing a version that contains it, the reader sees the new anchor and label; fail-without-fix proof
- [x] Contract bullet 'Reader anchors' in docs/managed-platform-contract.md updated; grants still exactly match queries

## Linked research

No linked research yet.
