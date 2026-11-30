---
type: "Roadmap Item"
title: "Folder listings in alphabetical order"
description: "A folder's documents list alphabetically by title across every page, in the explorer, the side bar tree, the reference picker and MCP, with stable keyset paging on title then id."
tags: ["roadmap", "DG-477"]
timestamp: "2026-11-30T10:13:17Z"
status: "planned"
mcp: "in-item"
---

# Folder listings in alphabetical order

## Goal

A folder's documents list alphabetically by title across every page, in the explorer, the side bar tree, the reference picker and MCP, with stable keyset paging on title then id.

## Why it matters

Listings page 50 at a time ordered by random document id, so a document someone just made in a busy folder can hide behind More documents and nobody can predict where a name appears. Owner decision 2026-11-30: alphabetical by title. The 2026-11-30 whole-walk proof failed the reference picker step for this reason.

## Milestones

- [ ] Hosted listing query pages on (title, id) with a keyset cursor; DB integration test shows a folder of more than 50 documents lists A to Z across pages with no duplicates or gaps
- [ ] Explorer, side bar tree and reference picker follow the server order; a walk check covers a busy folder
- [ ] MCP workspace_tree and listing tools return the same order; docs/managed-mcp.md row states the order; contract version bump

## Linked research

No linked research yet.
