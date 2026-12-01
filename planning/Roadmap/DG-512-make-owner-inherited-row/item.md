---
type: "Roadmap Item"
title: "Access dialog: Make owner on an inherited person's row"
description: "Outside Public, Catalog and Design, where the viewer may change a diagram's owner, the role menu of an inherited row for a person (someone who reaches the diagram through a folder above) offers Make owner. Choosing it stages that person as the new owner and writes no grant; the row stays not removable, and groups and everyone signed in never get it. The server already accepts such a person: the document.owner.manage rule checks the new owner with the same folder walk the inherited rows come from (grants of the folders above, up to the first restricted folder), so a person granted on a folder above is allowed and one behind a restricted folder is denied (checked on main 60181ddb)."
tags: ["roadmap", "DG-512"]
timestamp: "2026-12-01T16:57:17Z"
status: "planned"
mcp: "n/a: UI only; the owner change already exists in MCP and its rule is unchanged"
---

# Access dialog: Make owner on an inherited person's row

## Goal

Outside Public, Catalog and Design, where the viewer may change a diagram's owner, the role menu of an inherited row for a person (someone who reaches the diagram through a folder above) offers Make owner. Choosing it stages that person as the new owner and writes no grant; the row stays not removable, and groups and everyone signed in never get it. The server already accepts such a person: the document.owner.manage rule checks the new owner with the same folder walk the inherited rows come from (grants of the folders above, up to the first restricted folder), so a person granted on a folder above is allowed and one behind a restricted folder is denied (checked on main 60181ddb).

## Why it matters

DG-506 listed people who reach a diagram through a folder above but left their rows without Make owner (a gap DC-08 records), so handing a diagram to such a person meant adding them again first, which grants them the folder. Lead decision 2026-12-01 (supervisor): offer Make owner on inherited user rows; curated areas keep the owner search as their one entry (DG-506 reading 4).

## Milestones

- [ ] Outside curated areas, an inherited user row's role menu offers Make owner (and nothing that removes it) only where the owner change is allowed; choosing it stages the person with no grant written
- [ ] A mount test fails without the fix, and the owner-transfer walk step checks Make owner on an inherited row

## Linked research

No linked research yet.
