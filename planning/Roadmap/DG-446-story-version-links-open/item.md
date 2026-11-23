---
type: "Roadmap Item"
title: "Story version links open that version"
description: "A version link (&history=<revision>) to a story opens the story's Versions on that version, as it does for a diagram or a document, instead of being dropped when the story page moves to its story address."
tags: ["roadmap", "DG-446"]
timestamp: "2026-11-23T18:05:14Z"
status: "planned"
mcp: "n/a: an address fix in the browser, no hosted capability"
---

# Story version links open that version

## Goal

A version link (&history=<revision>) to a story opens the story's Versions on that version, as it does for a diagram or a document, instead of being dropped when the story page moves to its story address.

## Why it matters

Copy link on a story's version entry sends the reader to the story without the version they were sent. DG-387 found the same drop for Compare versions (&compare=) and fixed only that one; the story page's redirect in src/managed/document-view.tsx still drops &history=.

## Milestones

- [ ] Opening a story's version link on the hosted server shows Versions on that version; closing it leaves the story page as before.
- [ ] A walk step opens a story's copied version link and checks the version is shown.

## Linked research

No linked research yet.
