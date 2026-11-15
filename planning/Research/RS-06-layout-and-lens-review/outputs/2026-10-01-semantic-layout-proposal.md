---
type: "Research Output"
title: "Semantic technical layout — accepted design and implementation"
description: "Research output of RS-06: Architecture layout and lens review."
tags: ["research","RS-06"]
timestamp: "2026-10-02T00:00:00Z"
status: "final"
---

# Semantic technical layout — accepted design and implementation

The owner selected technical diagrams first, support placement that rotates with flow
orientation, and infrastructure chips on the connection with plain relationship text outside
those chips. There are no outstanding design questions for this slice. The visual lens has
not been redesigned.

## Diagnosis

The customer estate had no sibling-alignment constraint. Existing compaction tests only
checked relative extents, so they could pass with unequal top borders. Shared persistence
and data sources were both generic datastore groups, without contextual support information.
Names and protocols were deliberately measured together as one wide pill. Some examples
used reversed arrow spelling to influence layout rather than expressing composition directly.

## Delivered architecture

Keep ELK and add a pure, deterministic semantic planner. Product identity, deployment
ownership, contextual `layoutRole`, and `supports` targets remain separate concepts.
The [composition contract](../../../../docs/layout-composition.md#semantic-technical-layout) documents
field values, precedence, inference, and validation. Catalog read/write, bundled resolution,
MCP, schema generation, compilation, inline component expansion, and standalone viewer snapshots carry the metadata.

- Align two sibling zones along the leading border, following the diagram direction.
- Compose shared support across the primary flow axis: below in LR, right in TB.
- Preserve real deployment parents and relationship identities; virtual layout groups
  never render as security or ownership boundaries.
- Give data/request edges priority over secondary infrastructure connections during cycle
  breaking. Reverse spelling ranks by semantic direction while preserving rendered arrows.
- Use plain connection names, a protocol/security chip on the line, and plain schedules.
  Measure all rows together and route around nodes and reserved annotation boxes.
- Preserve manual positions and explicit composition. Reference migration pins `auto`
  where adopting catalog defaults would otherwise change an existing drawing.

The alternative was to annotate only the two examples. That would have been cheaper but
would leave other diagrams dependent on manual fixes. Catalog type-only inference was also
rejected: a datastore is not necessarily a source or shared persistence.

## Acceptance and evidence

Acceptance is based on actual geometry and visible behavior: aligned sibling borders within
one diagram pixel; support beyond the consumer tier in both orientations; unchanged authored
parents; correct connection endpoints; no label/leaf collisions; stable repeated layouts;
correct catalog overrides; and preserved manual positions.

Initial browser baseline at 1392 × 1039 (Bright): gateway customer estate 766 × 467 diagram
pixels; on-premises customer data center in LR approximately 1710 × 1158. The original
“Hub and apps / HTTPS 443” label measured approximately 197 pixels wide.

After composition and annotation changes, the gateway estate measured 756 × 414 with equal
sibling top coordinates. The on-premises LR estate measured approximately 950 × 942; its
protocol/name cluster measured approximately 108 pixels wide. These are fixture measurements,
not a promise of a fixed percentage improvement on arbitrary graphs. Final validation results
are recorded in the task handoff.

The browser runs in an isolated working copy. Production source, catalog defaults, and the
on-premises example are edited in the main checkout; browser actions never write its workspace.

## Boundaries

This first implementation supports explicit sibling support targets within one deployment
parent and conservative automatic alignment for pairs of zones. Cross-boundary repositioning,
chained support constraints, arbitrary automatic packing of larger peer groups, and learning
from manual drags are outside this slice. General purpose catalog products remain unclassified
until their defaults can be reviewed. Roles express function, not a universal presentation
order that overrides all real connections.

Tests cover syntax/contracts, multi-site composition, both directions, determinism, reverse
arrow ranking, catalog parity/overrides, and manual layout. A measured-node 200-node benchmark
is useful engine evidence; it does not certify the same latency for every label-heavy nested
browser diagram. Dense technical diagrams still require zooming to read every annotation.

## Final verification

`NODE_OPTIONS=--max-old-space-size=4096 pnpm check` passed: typecheck, lint, all 564 tests,
standalone viewer and application production builds, and the strict UI audit (zero blocking
findings; two existing advisory findings). `git diff --check` passed.

Browser inspection at the default 1392 × 1039 viewport covered gateway and on-premises
examples and the two-site fixture in LR/TB and Bright/Dark, with collapse/expand checks.
The checked technical layouts had no label/leaf intersections. An unrelated lakehouse
smoke check retained all 14 routes without label/leaf intersections.

A self-contained HTML generated from the two-site fixture was also opened in Chrome.
It preserved support placement and the four real routes. A narrow inter-zone caption
corridor initially triggered fallback over a header; the fixed placement search now has
a regression using the measured viewer geometry. Export privacy filters remain covered
by the snapshot tests.

# Citations

* No external sources are cited. This output is the project's own analysis; its repository inputs are linked in the text above. Moved from `docs/reviews/2026-10-01-semantic-layout-proposal.md` on 2026-10-03.
