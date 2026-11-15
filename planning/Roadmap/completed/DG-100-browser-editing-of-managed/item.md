---
type: "Roadmap Item"
title: "Browser editing of managed diagrams"
description: "An employee who may change a hosted diagram edits its YAML in the browser beside the live picture; every settled change autosaves as a new revision under the document If-Match, stale saves become a conflict that keeps the person's text, and the result can be submitted for approval."
tags: ["roadmap", "DG-100"]
timestamp: "2026-10-11T20:12:02Z"
status: "done"
---

# Browser editing of managed diagrams

## Goal

An employee who may change a hosted diagram edits its YAML in the browser beside the live picture; every settled change autosaves as a new revision under the document If-Match, stale saves become a conflict that keeps the person's text, and the result can be submitted for approval.

## Why it matters

The hosted app could show, share, review and restore diagrams but not edit them (the document page read 'View only'), so the employee workflow of edit, propose, approve and publish worked only through hosted MCP. The owner decided on 2026-10-05 to build browser editing before the first Azure pilot, autosaving on change as local mode does.

## Milestones

- [x] Managed save client, autosave and conflict rules, and the edit view (local editor plus live picture) with status line, conflict banner and compare.
- [x] Unit, render and real-server browser proof: autosave, reload, history, two-tab conflict, broken YAML, submit for approval, Dark and phone width.
- [x] Owner review: closed by owner decision 2026-10-11 to retire the item as built; live pilot observations belong to DG-123 (in the source repository).

## Linked research

- [RS-07](/Research/RS-07-hosted-platform-architecture/topic.md)
