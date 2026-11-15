---
type: "Roadmap Item"
title: "Entity-relationship kind with organization data-model import"
description: "An erd kind with schemas, entities and typed columns (pk, fk, nullable, pii), relations with crow's-foot cardinality attached to column-row ports via ELK layered, view modes (all columns, keys, names), a star-schema preset on the concentric algorithm, organization hints (synthetic key, link table, data island) and a From the organization app starter driven by the vendor's MCP server data model; entity nodes and relation edges consumed from the published @elabs-ai/components-data API."
tags: ["roadmap", "DG-95", "v2", "V2", "P2"]
timestamp: "2026-10-06T13:58:02Z"
status: "done"
deferred_by: "V2 by roadmap boundary (owner decision 2026-10-02); allocated 2026-10-04 from RS-08 in delivery order 5 of 6"
depends_on: ["DG-91"]
effort: "L (1 week)"
milestone: "V2"
priority: "P2"
release: "v2"
source: "planning/Research/RS-08-diagram-kinds-and-layout-families/outputs/2026-10-04-diagram-kinds-proposal.md"
track: "v2"
---

# Entity-relationship kind with organization data-model import

> **V2 backlog — allocated from RS-08 on 2026-10-04 by owner decision.** Work starts after the internal platform release (DG-83) and is not a direct or indirect V1 launch gate. The architecture kind never changes behaviour; every kind ships behind `kind:`.

## Goal

An erd kind with schemas, entities and typed columns (pk, fk, nullable, pii), relations with crow's-foot cardinality attached to column-row ports via ELK layered, view modes (all columns, keys, names), a star-schema preset on the concentric algorithm, organization hints (synthetic key, link table, data island) and a From the organization app starter driven by the vendor's MCP server data model; entity nodes and relation edges consumed from the published @elabs-ai/components-data API.

## Why it matters

Data models are half of every the organization conversation and the owner's DataModelViewer block already draws them; Atlas should author and import them rather than screenshot them (RS-08 §4, §6).

## Boundary

- Vocabulary: `schemas`, `entities` with `columns` (`type`, `pk`, `fk`, `nullable`, `pii`), `views`, `relations` with sugar `orders.customer_id -> customers.id: many-one` and per-end cardinality `one | many | zero-one | zero-many`, `identifying`; `org:` hints (`synthetic-key`, `link-table`, `data-island`, `role: fact | dimension`, `source` QVD/connection).
- Layout: `layered` family with `portConstraints: FIXED_SIDE` ports per FK column row, orthogonal routing, schemas as compound nodes; `stress` option for large schemas; star-schema preset on `concentric` from `@elabs-ai/components-flow` with the fact table as `centerId`; view modes *All columns / Keys / Names* re-measure and re-layout.
- Nodes/edges consumed from the published `@elabs-ai/components-data` API (owner decision 2026-10-04 under N10): entity node with row handles, crow's-foot relation edge; any gap goes through `src/compat/` with a recorded harvest note, never a package patch by default.
- Starters: Blank, Star schema, **From the organization app**: `diagram_create(kind: erd, starter: org-app, appId)` calls the vendor's MCP server data model, writes entities, keys, synthetic keys and data islands; Atlas itself calls no model and stores no key.

## Acceptance

- A 20-table schema lays out with every relation attached to its column rows and crow's-foot ends readable at fit-to-screen; switching view modes keeps relations attached.
- The Demo Banking app imports through the vendor's MCP server into a valid `erd` file that renders synthetic keys and data islands with their organization hints and round-trips through save/open unchanged.
- The star-schema starter places the fact table in the centre with dimensions on ring 1.

## Test / gate

`pnpm check`, focused unit tests for the family and dialect tables, `#dev/spec-check` fixtures for the kind, and real browser evidence in both themes; viewer/export parity for every acceptance picture. Local mode, read-only guards and existing architecture behaviour stay unchanged. The owner authorized the authoring track to start on 2026-10-04 as a parallel V2 track; it still never enters a V1 dependency chain and never touches `server/managed/`.

## Steps and checks

Depends on DG-91; `@elabs-ai/components-data` must be added to `package.json` at the pinned brand-ui version (verify the export names with `brand-ui info` first and record them in `docs/verified-apis.md`). Files: `src/spec/dialect/` (erd tables), `src/layout/families/layered.ts` (port options), `src/nodes/erd/` (new; wrappers over the components-data entity node and relation edge, gaps via `src/compat/`), `src/visual/visual-layout-controls.tsx` (view modes), `workspace/starters/erd/{blank,star}.yaml`, `server/mcp/tools/workspace.mjs` (`starter: org-app` builder, data from the caller's the vendor's MCP server result passed in; Atlas makes no outbound call), `scripts/tests/erd-layout.test.mjs` (new), `docs/dialect-v2.md`.
1. Dialect: `schemas[]`, `entities[]` with `columns[]` (`name`, `type`, `pk`, `fk`, `nullable`, `pii`), `views[]`, `relations[]` with sugar `a.col -> b.col: many-one` and per-end cardinality, `identifying`, `org:` hints. Validation: unknown column in a relation, duplicate pk, hint on a non-entity.
2. Layout: ports per FK column (`FIXED_SIDE`), orthogonal routing, schemas as compound nodes; `stress` option; star preset via `layoutGraph({ algorithm: "concentric", centerId })` from `@elabs-ai/components-flow`; view modes re-measure.
3. Import: `diagram_create(kind: "erd", starter: "org-app", model: <data model JSON>)` maps tables, key fields, synthetic keys (`org.synthetic-key`), link tables and data islands into entities and relations; documented in `mcp/README.md` with the vendor's MCP server call the LLM session makes first.
Checks: 20-table fixture lays out with every relation attached to its rows in all three view modes (unit test over port assignments); Demo Banking data model fixture imports into a valid file and renders synthetic keys; browser proof in both themes; `pnpm audit:ui --strict` clean.

## Milestones

- [x] Define the implementation boundary.
- [x] Complete the planned work.
- [x] Verify the acceptance criteria.

## Linked research

- [RS-08](/Research/RS-08-diagram-kinds-and-layout-families/topic.md)
