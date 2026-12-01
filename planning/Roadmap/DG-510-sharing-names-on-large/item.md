---
type: "Roadmap Item"
title: "Sharing names on large pages"
description: "A folder or document listing page with more than 100 shared items still shows up to two names per shared item in Personal, the explorer and the five MCP listing tools, instead of silently dropping every name on the page."
tags: ["roadmap", "DG-510"]
timestamp: "2026-12-01T15:22:05Z"
status: "planned"
mcp: "in-item"
---

# Sharing names on large pages

## Goal

A folder or document listing page with more than 100 shared items still shows up to two names per shared item in Personal, the explorer and the five MCP listing tools, instead of silently dropping every name on the page.

## Why it matters

The people-name lookup refuses more than 200 ids and the sharing summary swallows that error, so on a large page every shared mark loses its names with no error and no log: a user-visible bug left by DG-508.

## Milestones

- [ ] The sharing summary looks names up in batches of at most 200 ids (or caps the ids it asks for), and a lookup failure is logged instead of swallowed silently
- [ ] A unit test with more than 100 shared items on one page fails without the fix and passes with it; HTTP listings and the five MCP listing tools return the names

## Linked research

No linked research yet.
