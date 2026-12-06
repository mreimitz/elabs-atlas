---
type: "Documentation"
title: "Whiteboards"
description: "Hosted whiteboards: the whiteboard source format, the whiteboard asset kind with its scopes, search, create and board view, its MCP tools, and the later drawing, collaboration and placement work of the Whiteboards track."
tags: ["documentation", "DC-10"]
timestamp: "2026-12-06T08:38:12Z"
status: "current"
---

# Whiteboards

## Subject

Hosted whiteboards: the whiteboard source format, the whiteboard asset kind with its scopes, search, create and board view, its MCP tools, and the later drawing, collaboration and placement work of the Whiteboards track.

## Scope

**In:** Hosted whiteboards: the whiteboard source format, the whiteboard asset kind with its scopes, search, create and board view, its MCP tools, and the later drawing, collaboration and placement work of the Whiteboards track.

**Out:** Diagrams and their canvas (DC-02), the managed platform's shared storage and permissions (DC-08), and the general MCP server (DC-07).

## Where the code lives

- `src/whiteboard/`
- `src/spec/whiteboard-source.mjs`
- `server/managed/whiteboard-operations.mjs`
- `server/managed/mcp/whiteboard-tools.mjs`

## Delivered increments

### DG-533 — Whiteboard asset kind, source contract and lifecycle

Completed 2026-12-06. Roadmap item: [DG-533](/Roadmap/completed/DG-533-whiteboard-asset-kind/item.md).

**Shipped:** Whiteboards are a hosted asset kind (3076cec0c): a versioned whiteboard source format with schema and starters, Personal and Public scopes with proposal and approval, search and find that include boards, a create dialog and a read-only board view, and the opt-in MCP whiteboards group (contract, read, create, validate, write; API 1.68.0, MCP 4.35.0, schema 131). Lead proof on 0a6644fff: pnpm gate exit 0 (896 s, 1,331 unit files), 11 DB suites green, walk whiteboardCreateWalk and keysWalk green; full proof on merged main by the test supervisor.

**Planned vs delivered:** K14's reference-picker leg moved to DG-540, which owns the picker and its scope page; K14 here covers create, open, reload and search.; K10: a stale proposal into Public is refused, as for a story template (owner decision 2026-12-05); combining one is DG-567.; The board view is read only until DG-534 ships tools; a whiteboard shows no Web or Pages switch.; Migration 131 (all stays all) appends the whiteboards group to unrevoked API keys holding all nine earlier groups.

**Known gaps:** Combining a stale proposal (DG-567); a whiteboard save has no rebase-style merge, a stale save is refused.; Backup restore excludes whiteboards; a folder publication's first revision does not inherit the original's declared-ID set.; A no-query mine listing shows only private documents; area search hits do not yet link with &area= (DG-540).

**Where the code lives:**

- `src/whiteboard/`
- `src/spec/whiteboard-source.mjs`
- `server/managed/whiteboard-operations.mjs`
- `server/managed/mcp/whiteboard-tools.mjs`
