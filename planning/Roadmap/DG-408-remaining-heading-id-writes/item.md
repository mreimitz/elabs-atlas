---
type: "Roadmap Item"
title: "Heading ids on the remaining write paths"
description: "The git-history import, folder-publication copies and the comment, move and component services' prepared saves give every id-less Markdown heading a {#id}, as the five paths DG-317 covered do."
tags: ["roadmap", "DG-408"]
timestamp: "2026-11-22T06:11:02Z"
status: "planned"
mcp: "n/a: server writes stay inside existing calls, no new capability"
---

# Heading ids on the remaining write paths

## Goal

The git-history import, folder-publication copies and the comment, move and component services' prepared saves give every id-less Markdown heading a {#id}, as the five paths DG-317 covered do.

## Why it matters

DG-317 (retired 2026-11-22, main 5f124026) added heading ids on REST and MCP create and save, the Markdown folder import, private copies and the starter seed. Text written by the other paths is still stored without ids, so a reader or publication viewer cannot comment on those sections until an editor saves. Found in DG-317's round 2 review. A refused write's diagnostic mapping (refusedInSent) also has no DB test.

## Milestones

- [ ] Each remaining write path stores ids through addMissingHeadingIds, with a DB test per path that fails without its wiring.
- [ ] A DB test saves an id-less shared document that pins an unknown ws/ target and asserts the refused diagnostic's range selects the directive in the sent text.

## Linked research

- [RS-17](/Research/RS-17-collaboration-comments-history-reviews-views/topic.md)
