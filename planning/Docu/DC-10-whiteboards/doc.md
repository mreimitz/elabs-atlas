---
type: "Documentation"
title: "Whiteboards"
description: "Hosted whiteboards: the whiteboard source format, the whiteboard asset kind with its scopes, search, create and board view, its MCP tools, and the later drawing, collaboration and placement work of the Whiteboards track."
tags: ["documentation", "DC-10"]
timestamp: "2026-12-07T19:04:03Z"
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

## Source format

The version-one schema accepts an optional `guides` list for reusable editor rulers. An entry such as `{ id: r1, axis: x, at: -125.5 }` is a vertical line at X −125.5 in board units. `axis: y` makes a horizontal line. Up to 100 guides can share a board, and their IDs share the same space as objects, layout cells, areas and steps. The editor omits the key when its last guide is removed. Guides stay out of the reader, search and Fit. An Atlas version from before this change rejects a source containing the `guides` key.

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

### DG-534 — Whiteboard canvas editing: objects, selection, undo and saves

Completed 2026-12-07. Roadmap item: [DG-534](/Roadmap/completed/DG-534-whiteboard-canvas-editing/item.md).

**Shipped:** Authors edit a whiteboard in the browser: text, stickies, shapes, connectors, groups and named frames; selection by click, marquee and keyboard; resize, order, undo and redo; and saves that survive a failure, a stale revision, a lost answer and revoked access. MCP writes the same objects through the whiteboard tool (MCP 4.41.0, API 1.73.0). Speed at 5431fb88b, highest p95: feedback 34.1 ms (limit 50), frame interval 16.8 ms (limit 20), cold open 1,023.6 ms for the editor and 939.5 ms for the view (limit 2,000).

**Planned vs delivered:** Snapping, guides, typed geometry, line styles, Add connected item and Tidy selection moved to DG-545; Paste as stickies moved to DG-536.; The speed run was not on a quiet machine (load 5.0 to 10.5) and is not a baseline. It used a production build, one board (representative-v2, whose 20 placements are drawn as plain boxes at this commit), the light theme and headless Chromium. It is repeated on the release head, where placements show their content (DG-537).

**Known gaps:** Not tested: WebKit, Firefox, text rendering on Windows and Linux, a real tablet with touch and pen, a screen reader, and a real input method.; Edits lost to a reload, a crash or a closed tab are not recovered, and objects cannot be compared or restored one by one (DG-541).; Limits of the save after a lost answer, and of very large ink boards, are listed in the item's log.

**Where the code lives:**

- `src/whiteboard/`
- `src/managed/editing/`
- `server/managed/whiteboard-operations.mjs`
