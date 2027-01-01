---
type: "Roadmap Item"
title: "Design system import of files over 5 MiB"
description: "A person can start a design system from a PowerPoint or PDF file larger than 5 MiB. The browser sends the file as a streamed upload instead of base64 inside a JSON body, with the same permissions, the same import report and a stated upper limit. New file formats and what the readers extract are out of scope."
tags: ["roadmap", "DG-651"]
timestamp: "2026-12-31T12:05:12Z"
status: "planned"
milestone: "Now"
depends_on: ["DG-609"]
mcp: "in-item"
---

# Design system import of files over 5 MiB

## Goal

A person can start a design system from a PowerPoint or PDF file larger than 5 MiB. The browser sends the file as a streamed upload instead of base64 inside a JSON body, with the same permissions, the same import report and a stated upper limit. New file formats and what the readers extract are out of scope.

## Why it matters

The current limit comes from carrying the file as base64 in a JSON body of at most 8 MiB. Company masters with pictures can exceed 5 MiB. No real one has been measured yet, so the DG-609 pilot step on a real master confirms the need and the size before anyone builds this.

## Milestones

- [ ] The need and the size are confirmed on a real company master before the build starts; without that need the item is dropped with a note
- [ ] The upper limit is set from measured memory use and reading time, and stated in the contract
- [ ] The import accepts a streamed upload, reusing the existing upload code where it fits, with the same permissions and import report; tests cover the limit, an aborted upload, a wrong file type and missing rights
- [ ] The browser's file check and messages name the new limit
- [ ] Assistants get an upload path for the same files over MCP, or the contract records an owner exclusion

## Linked research

- [RS-50](/Research/RS-50-design-system-first-class/topic.md)
