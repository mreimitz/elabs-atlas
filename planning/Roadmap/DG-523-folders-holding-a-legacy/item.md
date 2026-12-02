---
type: "Roadmap Item"
title: "Folders holding a legacy over-long title answer unavailable"
description: "A folder, view or search result that holds a document whose stored title is longer than Atlas now writes (over 512 characters or 2048 bytes, written before the cap) lists and opens instead of answering unavailable, in the browser and through MCP."
tags: ["roadmap", "DG-523"]
timestamp: "2026-12-02T08:59:45Z"
status: "planned"
mcp: "n/a: no new hosted capability; MCP shares the fixed read services"
---

# Folders holding a legacy over-long title answer unavailable

## Goal

A folder, view or search result that holds a document whose stored title is longer than Atlas now writes (over 512 characters or 2048 bytes, written before the cap) lists and opens instead of answering unavailable, in the browser and through MCP.

## Why it matters

The read services validate every listed title against the API schema (maxLength 512) and the projection's 2048-byte title check, so one legacy title makes its whole folder listing fail with unavailable. DG-519 made migration 108 install on such databases; their folders stay unreadable until this is fixed. Found by session 8e on 2026-12-02 while proving DG-519.

## Milestones

- [ ] A DB test with a legacy title over 512 characters and one over 2048 bytes in a folder, red on today's read services
- [ ] A decided fix (for example, show the title shortened to the contract's bound with a marker, or shorten stored legacy titles once in an add-only migration) that keeps the API schema and the page position (the title's first 512 characters) consistent
- [ ] The test is green, and the folder, view, search and MCP listings of that document work

## Linked research

No linked research yet.
