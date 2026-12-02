---
type: "Roadmap Item"
title: "Legacy over-long titles: the four gaps left after DG-523"
description: "A document whose stored title is over 512 characters or 2048 bytes (a legacy title, written before the cap) is handled with a clear answer everywhere DG-523 left it: a refused proposal names the fix, a folder publication holding it is handled, the used-in listing shows it, and a folder-trash refusal quotes it within bounds."
tags: ["roadmap", "DG-525"]
timestamp: "2026-12-02T10:33:46Z"
status: "planned"
mcp: "in-item"
---

# Legacy over-long titles: the four gaps left after DG-523

## Goal

A document whose stored title is over 512 characters or 2048 bytes (a legacy title, written before the cap) is handled with a clear answer everywhere DG-523 left it: a refused proposal names the fix, a folder publication holding it is handled, the used-in listing shows it, and a folder-trash refusal quotes it within bounds.

## Why it matters

DG-523 made such documents list, open, save, rename and move to the Trash, but four places still fail or stay silent: proposing one answers the generic Invalid request instead of asking for a rename; publishing a folder that holds one fails on the folder publication item's title CHECK (migration 037) and does not name the document; the used-in listing never lists a source whose title is over 512 characters or 2048 bytes (docs/managed-platform-contract.md, used-in entries); and the folder-trash blocker message (server/managed/folder-trash.mjs) quotes document titles unvalidated and was not tested with one. Recorded as Known gaps in DG-523; found by session 8e on 2026-12-02.

## Milestones

- [ ] A refused proposal of a document with a legacy title answers a specific refusal (a named REFUSAL_RULES rule, a contract and MCP change) asking the person to rename it, in the browser and through MCP
- [ ] Publishing a folder that holds a document with a legacy title either shortens the item's title within migration 037's CHECK or answers a blocker that names the document to rename; a DB test proves it
- [ ] The used-in listing lists a source document with a legacy title (shown shortened) or the contract states why not; a DB test proves it
- [ ] A folder-trash refusal that names a document with a legacy title quotes it shortened (or bounded); a test proves it

## Linked research

No linked research yet.
