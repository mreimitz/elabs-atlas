---
type: "Roadmap Item"
title: "Hosted UI features that only local mode had"
description: "Every remaining local-only browser feature works in hosted Atlas: documentation reader and open-in-catalog from diagram nodes, Components, Templates and Catalog grids on Home, Import YAML, Promote lens, a command palette and editor completions over hosted documents, and full-text search across everything the person may read."
tags: ["roadmap", "DG-111"]
timestamp: "2026-10-11T20:11:08Z"
status: "done"
depends_on: []
effort: "L (estimate; revalidate before implementation)"
milestone: "M3b"
priority: "P0"
release: "internal-v1"
---

# Hosted UI features that only local mode had

## Goal

Every remaining local-only browser feature works in hosted Atlas: documentation reader and open-in-catalog from diagram nodes, Components, Templates and Catalog grids on Home, Import YAML, Promote lens, a command palette and editor completions over hosted documents, and full-text search across everything the person may read.

## Why it matters

Owner decision 2026-10-10 to retire local file mode. These features exist in local mode only; most were hidden in hosted mode although the server could support them, so the hosted product the owner deploys behaves differently from the one reviewed locally. Analysis of 2026-10-10 (repo-cleanup session) located every gate.

## Rule for every step

Use the component local mode uses and give it the hosted data source; never add a hosted look-alike (owner rule 2026-10-07, "One UI"). Remove the mode check that hid the feature rather than adding a second one.

## Steps and checks

1. Documentation reader and **open in catalog** on hosted diagram nodes and protocol chips: lift the `managed` gates in `src/interaction/details-card.tsx`, `src/edges/protocol-chip.tsx` and the document documentation source, reading `/api/catalog/documentation` and the shared catalog route. Check: render test plus managed e2e opening documentation from a node.
2. Hosted Home shows the Components, Templates and Catalog collection grids with the local grid, list, sort and preview drawer (`src/app.tsx` Home switch, `src/home/browser-*`), over hosted folders. Templates use DG-109's Use template. Check: golden markup or render test comparing hosted and local grids; managed e2e opens each grid.
3. **Import YAML** in the hosted File menu and Home creates a new hosted document from the chosen file in a folder the person can write (default Personal), through the existing document create route. Check: route-level test with comments and whitespace preserved byte for byte; e2e import.
4. **Promote lens** in hosted mode writes the promoted marketecture as a new hosted document next to the source (or Personal when the folder is not writable), with tile references pinned to the source revision. Check: `scripts/tests/promote-lens.test.mjs` extended for the hosted target; e2e promote and drill back.
5. Command palette (`src/shell/diagram-shell.tsx`) lists hosted documents (recents plus server search) and never shows the internal `atlas:managed:` path. Editor `ws/` completions and hover (`src/editor/language-service.ts`) list readable hosted documents and components. Check: unit tests for both providers with a hosted fixture.
6. Server full-text search: a contract operation and route that searches the current text of every document the caller may read (and publications they may read), bounded and paginated, authorized per result. Sidebar and Home search use it, matching local search fields (titles, node IDs, references, icons, descriptions). Check: PostgreSQL suite proving no unreadable document is ever returned; e2e search hit inside diagram text.

## Acceptance

- None of the gates listed in the 2026-10-10 analysis remain for these features; each feature works in hosted mode through the same component as local mode.
- `pnpm check`, `pnpm build:managed`, the database suites and the managed e2e browser run pass.

## Prerequisites and stop conditions

- Soft dependency on DG-109: the Templates grid step needs its Use template; the other steps do not wait.
- Stop and ask if search across publications would expose a document's existence to someone without read access; results must be filtered by read authority in the server.

## Amendment (2026-10-10): Personal, Shared and Public areas

Per the [areas plan](../../plans/2026-10-10-personal-shared-public-areas-plan.md): step 2 reads the Components, Templates and Catalog collections from the Public fixed folders by slot (never by name) and waits for [DG-127](../DG-127-sidebar-personal-shared-public/item.md); step 3 (Import YAML) and step 4 (Promote lens) default to Personal/Diagrams instead of the Personal root; steps 1, 5 and 6 are unchanged.

## Milestones

- [x] Documentation reader and open-in-catalog on hosted diagram nodes
- [x] Components, Templates and Catalog grids on hosted Home
- [x] Import YAML and Promote lens create hosted documents
- [x] Command palette and editor completions list hosted documents
- [x] Server full-text search over readable documents, used by sidebar and Home search

## Linked research

- [RS-07](/Research/RS-07-hosted-platform-architecture/topic.md)
