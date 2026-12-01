---
type: "Roadmap Item"
title: "Search: reference lookup knows its target, answers whole documents, and writes the part's line"
description: "A reference search names the document being written into: the server leaves out that document's own parts and whole row and any document that already includes it, answers whole documents of the kinds a reference may point at, and returns for each part the line that inserts that part, as contract 3 of RS-38 defines once amended."
tags: ["roadmap", "DG-515"]
timestamp: "2026-12-01T20:01:37Z"
status: "planned"
depends_on: ["DG-480"]
release: "unscheduled"
mcp: "in-item"
---

# Search: reference lookup knows its target, answers whole documents, and writes the part's line

## Goal

A reference search names the document being written into: the server leaves out that document's own parts and whole row and any document that already includes it, answers whole documents of the kinds a reference may point at, and returns for each part the line that inserts that part, as contract 3 of RS-38 defines once amended.

## Why it matters

DG-485 stopped on its stop condition 2 (2026-12-01): the search route and the ranked search refuse excludeIds and contract 3 names no target, so a self-reference could only be filtered in the browser, where it would empty a page of the target's own parts. Whole assets are images only, and the server's directive drops the part (a section writes include without section, an element writes diagram), which MCP agents insert as given.

## Milestones

- [ ] Objective reference takes target: the target's own parts and whole row and the documents that already include it (cycle) are never answered, with a DB test each and fail-without-fix proof
- [ ] Part type asset answers whole documents of the kinds a reference may point at, not only images, with a DB test and fail-without-fix proof
- [ ] The directive carries the part: a section writes include with section, an element writes element with node, with a test per part type and fail-without-fix proof
- [ ] Contract 3 amended, API minor bump; MCP find takes target and partTypes, the docs/managed-mcp.md row and the skill reference describe it, MCP contract bump

## Linked research

- [RS-38](/Research/RS-38-search-part-index-ranking-objectives/topic.md)

## Steps and checks

Checks stay light while building (step 4 of the `next-wp` skill): the builder runs only the test files it wrote or changed with `node --test`, at most one DB run (Bash timeout 600 s, never `--db-port`), and names every DB suite it wrote or changed. The lead runs `pnpm gate` and those suites once before READY; the proof runs are the test supervisor's.

1. **Read first.** Contract 3 sections 1 to 3 of [RS-38](../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-contract-search-api-and-mcp.md) (objective `reference`, `partTypes`, the reference item and its `directive`); `referenceStatement` and the `usedIn` statement in `server/managed/search-query.mjs`; `rankedArguments` and the reference branch in `server/managed/read-services.mjs`; the search route's query and `referenceDirective` in `server/managed/routes/proposals.mjs`; the MCP find in `server/managed/mcp/document-tools.mjs` (`itemDirective`). The browser's directive forms are `directiveFor` and `directiveLine` in `src/managed/reference-picker/model.ts`, and the kinds a reference may point at are its `PICKABLE` list.
2. **Target.** Objective `reference` takes `target`, a document id, valid with objective `reference` only (any other objective with `target` is `invalid-input`, as `partTypes` is). The answer never holds the target's own parts or whole row, nor a document that already includes the target through reference edges, directly or through other documents (the cycle the save would refuse). A target the caller cannot read answers as if no document matched; nothing tells whether it exists.
3. **Whole documents.** Part type `asset` answers whole documents of the pickable kinds (diagram, component, doc, project, product, story) and images, each as one item without `part`, matched on its named text.
4. **The part's line.** `directive` carries the part, in the same bytes the browser's `directiveLine(directiveFor(…))` writes for the same choice: a section writes `include` with `section`, an element `element` with `node`, a story step `story` with `step`, a story scene `scene` with `scene`; a part type with no form of its own (flow, card, route, slide) writes its document's line and the contract says so. The MCP find's `itemDirective` uses the same function.
5. **Contract and MCP.** Amend contract 3 (the `target` argument, `asset` kinds, the directive per part type); add `target` to `schema/managed-api.v1.json` and bump the API minor version; the MCP find takes `target` with `partTypes`, its row in `docs/managed-mcp.md` and the skill reference describe it (`pnpm mcp:reference --check`), and the MCP contract version is bumped.
6. **Tests.** One DB test each for steps 2 (self, direct include, include through another document) and 3, a unit test per part type for step 4, each with fail-without-fix proof against a stub seam (never Docker). No existing fixture, validator or cap changes.

## Boundaries

- No change to the directive grammar or to the reference rules a save applies.
- DG-514 (session d1) also changes `server/managed/search-query.mjs` and `server/managed/read-services.mjs`: agree the regions with d1 before editing; whichever lands second rebases and renumbers the versions.

## Stop conditions

1. The cycle rule cannot be computed in the search statement within the search's time budget (contract 2, timing).
2. A part type's line would need a form the browser does not write.

