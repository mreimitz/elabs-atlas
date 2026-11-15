---
type: "Roadmap Item"
title: "Reference parity for connections and hover cards"
description: "A connection may name any catalog item or any workspace diagram and draws it as a chip with that item's icon and name; one shared hover card, small for a catalog item and wide with a diagram preview for a diagram, appears on nodes, chips and the referencing elements of every diagram kind, in the technical and visual views and in published pages."
tags: ["roadmap", "DG-114"]
timestamp: "2026-10-14T20:14:36Z"
status: "done"
---

# Reference parity for connections and hover cards

## Goal

A connection may name any catalog item or any workspace diagram and draws it as a chip with that item's icon and name; one shared hover card, small for a catalog item and wide with a diagram preview for a diagram, appears on nodes, chips and the referencing elements of every diagram kind, in the technical and visual views and in published pages.

## Why it matters

Owner decision 2026-10-10: a catalog item and a workspace diagram are the same kind of reference; where it is placed decides how it draws. Today a connection naming a workspace diagram is accepted but never resolved (no icon, no card, no missing-file error), connections may only name catalog protocols, and hover cards exist only on architecture nodes in the technical view.

## Owner decisions (2026-10-10)

- One rule, two sources: `ref: catalog/…` and `ref: ws/…` (and the same two forms in `protocolRef`) mean the same thing. Placement decides appearance: on a connection it is a chip, as an element it is that element, and a diagram referenced as a node can expand and collapse.
- A connection may name any catalog item, not only items tagged `protocol`, and any workspace diagram of any kind.
- One card, two sizes: a catalog item gets today's small card (icon, name, kind, description, documentation, "View in catalog"); a diagram gets a wide card with a large preview, its description, its documentation and "Open diagram". Chips show the same card as nodes.
- Cards on every kind: sequence participants, marketecture tiles and regions, process steps and tree nodes get the card under the same rule as architecture nodes (an element with a reference, a description or a documentation link).
- Both views: the visual view keeps diagram identity on chips and shows the same cards. A visual box that stands for exactly one node shows that node's card; a box that merges several nodes keeps its current summary.
- Delivery in three ordered pieces: this item first, then DG-115 (references on every element, a catalog protocol as a normal node, published-page references), then DG-116 (inline expansion of any kind).
- Approach: one lookup and one card. Connection references join the existing workspace-diagram lookup, and the node card becomes the single card for every host.

## Current state (review 2026-10-10)

Already present:

- One `ref:` key for catalog items and workspace diagrams; same-kind expand and collapse (architecture in architecture, process subprocesses with `expand: true`); cross-kind references drill in.
- Architecture node card with diagram preview and "Open diagram" (`src/interaction/details-card.tsx`), and catalog protocol chips with icon and card (`src/edges/protocol-chip.tsx`).

Gaps this item closes:

1. A `ws/` `protocolRef` is loaded (`diagramRefsOf` in `src/spec/dialect/ids.ts` lists it) but never resolved: `fillProtocol` in `src/spec/dialect/catalog-refs.ts` returns early for it, nothing sets `protocolComponent`, so the chip's diagram branch is unreachable. A missing file is never reported, because `diagramRefIssues` in `src/spec/dialect/validate.ts` checks `.ref` only. `docs/dialect-v1.md` records this as "not yet".
2. A catalog `protocolRef` must carry the `protocol` tag, otherwise `ref-invalid`.
3. Both cards use the same 320-pixel width (`DETAILS_CARD_CLASS`); the diagram variant only adds a 176-pixel preview (`h-44` in `src/interaction/component-preview.tsx`).
4. The chip renders `DetailsCardBody` directly, so its diagram card lacks documentation and "Open diagram"; the node card's `CardBody` has both.
5. Cards exist only on architecture nodes (`detailKind` in `src/interaction/node-details.ts`) and only in the technical view (`InteractionOverlays` from `src/interaction/canvas-overlays.tsx`, mounted only in the technical lens in `src/panes/canvas-pane.tsx`). The visual view's `VisualProtocol` (`src/visual/visual-protocols.ts`) drops `protocolComponent`.
6. Editor completion for `protocolRef` (`src/editor/language-service.ts`) offers catalog protocols only, never `ws/` diagrams.

The chips in the reported screenshot ("Reload / ODBC", "Reload / SAP RFC") are plain `protocol:` text in `workspace/examples/analytics-server-enterprise-onprem.yaml` with no `protocolRef`; the catalog has an ODBC entry and no SAP RFC entry.

## Design

### Resolution

1. `navigationRefsOf` in `src/spec/compose/resolver.ts` also lists the `ws/` `protocolRef` of every drawn connection (`protocolHolders`: architecture flows, sequence messages, marketecture arrows, process next connections and annotations, drawn tree links and cross-links, ERD relations), for the host document and for every inline-expanded child. These resolve through `navigate`: the target's identity one level deep (title, icon, description, kind), none of its own references followed. A connection reference therefore never produces `ref-cycle` or `ref-depth`, and two documents may name each other. The file loader already fetches these paths.
2. A new pure pass in `src/spec/compose/` runs in `checkArchYaml` (`src/spec/dialect/index.ts`) after `buildComponentTable`, and over each expanded child's connections before expansion copies them. For each connection whose `ws/` `protocolRef` resolved, it sets `protocolComponent` and, when `protocol` is omitted, `protocol` to the diagram's title. An explicit `protocol`, including `""`, is kept. `ProtocolComponent` in `src/spec/dialect/protocol.ts` gains `kind`.
3. Chip icon for a diagram: its own `component.icon`, else its kind's icon (`drillMarkIcon` / `DRILL_KIND_ICON` in `src/interaction/drill-refs.ts`), the same mark its drill-in shows.
4. `diagramRefIssues` also checks every drawn connection's `protocolRef`: `ref-missing` for a missing file, `ref-invalid` for an unreadable one, reported at `<connection path>.protocolRef`. A missing reference keeps the authored text and security glyph and shows no icon or card, as a missing catalog reference does today.
5. `fillProtocol` drops the `protocol` tag requirement: any catalog entry resolves. A catalog name that does not exist stays `ref-missing` with its nearby-name suggestion; a value that is neither form stays `bad-ref`.

### One card

6. `CardBody` (`src/interaction/details-card.tsx`) becomes the single card body for node cards, chips, the other kinds and the visual view. Size follows content: no diagram keeps `DETAILS_CARD_CLASS` (320 pixels); a diagram uses a wide variant of 480 pixels whose preview is 352 pixels tall (twice today's 176). Both keep the existing caps to available width and height, and the card scrolls when the viewport is shorter.
7. The chip renders `CardBody`, gaining documentation and "Open diagram" (shown or hidden by the node card's existing rule). The chip keeps its lazy loading boundary so the compile-text import cycle stays open. `protocolComponentDetails` (`src/edges/protocol-details.ts`) carries the kind for the card's eyebrow and icon.
8. Opening and closing stay as today: 500 ms hover delay, 150 ms close delay, `?` on a focused element (Enter, Space or ↓ on a focused chip), Escape closes and returns focus, click-to-open in canvas-only preview mode.

### Every kind

9. `detailKind` and `resolveNodeDetails` learn sequence participants, marketecture tiles and regions, process steps and tree nodes. The card shows when the element has a reference (either form), a description or a documentation link; otherwise none. The card mount in `InteractionOverlays` and the hover and `?` handling in `src/interaction/use-canvas-interaction.ts` extend to those node types.
10. Where an element already has a drill-in tooltip, the card replaces it and carries the existing hint line ("Press Enter or double-click to open it read-only"). The tree's long-description popover (`tree-description-popover` in `src/nodes/tree/tree-node.tsx`) becomes this card.

### Visual view

11. `VisualProtocol` keeps `protocolComponent`; aggregation keys include the diagram path, so connections naming different diagrams never merge and connections naming the same diagram do.
12. A capability box with exactly one member shows that member's node card, mounted for the visual view; a box with several members keeps its HoverCard summary (`src/visual/capability-box-node.tsx`).

### Published pages

13. The publisher (`src/viewer/create-snapshot.ts`) already embeds the documents that connections name, because its walk uses `diagramRefsOf`. Its reference rewrite renames `ref` only; it also renames a `ws/` `protocolRef` to the embedded copy (`ws/embedded/component-N.yaml`), and its icon walk adds a diagram chip's own icon. Without this the new missing-file check would reject the published page.

### Authoring surfaces

14. Editor completion for `protocolRef` lists `ws/` diagrams (as `ref:` does) and every catalog entry, protocol-tagged entries first.
15. Update `docs/dialect-v0.md`, `docs/dialect-v1.md` (remove the "not yet" text and the tag rule) and `docs/dialect-v2.md`, the definitions in `src/spec/dialect/definitions.ts` with `pnpm schema:build`, and the local and managed MCP authoring guidance.

## Acceptance criteria

1. In each of the six kinds, a connection with `protocolRef: ws/<existing diagram>` and no `protocol` compiles with no issue and draws a chip labelled with the diagram's title and showing its icon (own icon, else kind icon).
2. With `protocol: JDBC` the same chip reads "JDBC"; with `protocol: ""` it shows the icon and no text.
3. `protocolRef: ws/<missing>` yields exactly one `ref-missing` at `<connection path>.protocolRef`; an unreadable file yields `ref-invalid` there. Both keep the authored text and security glyph.
4. A catalog entry without the `protocol` tag resolves with no issue, icon and card. A value that is neither form is still `bad-ref`.
5. A document whose connection names itself, and two documents whose connections name each other, compile with no `ref-cycle` or `ref-depth`.
6. At a 1440 × 900 viewport the catalog card measures 320 pixels wide (unchanged) and the diagram card 480 pixels wide with a 352-pixel preview. At 390 pixels wide both fit the viewport with no horizontal page scroll.
7. A chip's diagram card shows title, kind, description, preview, the diagram's documentation when it has one, and "Open diagram" wherever the node card shows it.
8. Sequence participants, marketecture tiles and regions, process steps and tree nodes with a reference, description or documentation link open the card after 500 ms hover and with `?`; Escape closes it and returns focus; elements with none open nothing. In canvas-only preview mode a click opens it.
9. Existing chips without a reference render unchanged markup; existing catalog chips keep their measured width; existing node card tests pass unchanged.
10. In the visual view, chips naming a diagram show the diagram card; two connections naming the same diagram aggregate into one chip and two naming different diagrams do not. A single-member box shows its node's card; a merged box shows its summary.
11. A diagram whose connections name other diagrams publishes without error; in the exported offline page such a chip shows the diagram's icon and opens its card with the preview while the network is disabled, and the page makes no external request.
12. Completion at `protocolRef:` offers `ws/` diagrams and all catalog entries, protocol-tagged first.
13. `pnpm check` passes; the real-browser checks run in an isolated checkout cover both themes, desktop and phone widths, keyboard path, canvas-only preview mode and the offline page.

## Out of scope

- ERD tables and process lanes as reference holders, a catalog protocol placed as a node, and keeping participant, tile, region and drill-in subprocess references in published pages: DG-115. Until then those published elements show cards for catalog references and descriptions only.
- Inline expansion of another kind's diagram: DG-116. Dialect v2 section 8.10 stays as written.
- New catalog entries (for example SAP RFC) and changes to existing workspace diagrams.

## Milestones

- [x] Connections resolve workspace diagrams in all six kinds (identity, label fallback, missing and unreadable errors); any catalog item is accepted
- [x] One shared reference card with a small catalog size and a wide diagram size, used by node cards and protocol chips
- [x] Hover cards on sequence participants, marketecture tiles and regions, process steps and tree nodes
- [x] Visual view: chips keep diagram identity; a box standing for one node shows that node's card
- [x] Editor completions, schema, dialect contracts and authoring guidance updated
- [x] Automated tests and real-browser acceptance (themes, widths, keyboard, preview mode, offline published page)

## Linked research

- [RS-08](/Research/RS-08-diagram-kinds-and-layout-families/topic.md)
- [RS-04](/Research/RS-04-visual-lens/topic.md)
