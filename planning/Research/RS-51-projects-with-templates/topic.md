---
type: "Research Topic"
title: "Projects with templates: planning work in Atlas"
description: "Decide whether research, plans, specs, mockups and the roadmap can live in Atlas as projects made from templates, with coding agents reading and writing them over MCP, and what the project area would look like."
tags: ["research", "RS-51"]
timestamp: "2026-12-22T18:31:00Z"
status: "active"
---

# Projects with templates: planning work in Atlas

## Objective

Decide whether research, plans, specs, mockups and the roadmap can live in Atlas as projects made from templates, with coding agents reading and writing them over MCP, and what the project area would look like.

## Why now / what it feeds

The owner works in Atlas and asked on 2026-12-21 whether the repository planning workflow could move there; the answer shapes the Projects area, templates, reuse and export.

## Scope

**In:** Fit analysis of the planning folder against Atlas; market scan; project templates (Software delivery, Research, Empty); project area redesign; reuse and version pinning; projects without rules; export and leaving Atlas; core value props.

**Out:** Implementation, roadmap items, migration of the planning folder, pricing, and live trials in a running Atlas.

## Deliverable

A concept with owner decisions, three studies and clickable screen prototypes, for the owner deciding whether to build.

## Success criteria

The owner can decide to build or drop the concept from recorded choices, open questions and prototypes; each study names options, a recommendation and its evidence.

## Outputs

The owner asked for the roadmap items on 2026-12-22: DG-630 to DG-645, in the [delivery plan](/Roadmap/plans/2026-12-22-projects-with-templates-plan.md). A small read-only version (DG-646) and a trial (DG-647) come first; the others wait. Nothing is built yet.

- **[Roadmap structure](./outputs/2026-12-21-roadmap-structure.md)**: sixteen items with needs, screens, proofs and sizes; the source of DG-630 to DG-645.
- **[Fit analysis, market scan and concept log](./notes/2026-12-21-analysis.md)**: read this first. How the planning folder fits Atlas, the market, the Plan concept, templates, the redesign, the value props and the gaps, in the order they were worked out.
- **Prototypes**, each a page that opens in a browser on its own, with [renders](./outputs/renders/) at 1440 and 390 pixels:
  - [Plan concept](./outputs/prototypes/1-plan-concept/): the first sketch of a Plan (Today, item, timeline, review, decisions, intake, last bits). Superseded.
  - [Real look](./outputs/prototypes/2-real-look/): templates, create, project page, roadmap, repository connection, template update, shaping a template from Empty, in Atlas's own look. Replaced by the redesign.
  - [Chosen design](./outputs/prototypes/3-chosen-design/): one project page with three views (Home, Plan, Review); everything else is ordinary folders. Chosen by the owner.
  - [Without rules](./outputs/prototypes/4-without-rules/): Research, customer engagement and Empty projects, and the template's views.
  - [Living map](./outputs/prototypes/5-living-map/): map, timeline and research in three versions, with the sources of the latest; the design of DG-646.
- **[Living map concept](./notes/2026-12-22-living-map-concept.md)**: the latest concept, what was measured, its limits and why a trial comes first.
- Studies: [reuse, which version counts](./notes/2026-12-21-study-reuse.md), [leaving Atlas freely](./notes/2026-12-21-study-leaving-atlas.md), [projects without rules](./notes/2026-12-21-study-without-rules.md), and the [redesign rationale](./notes/2026-12-21-redesign-rationale.md).

### Owner decisions, 2026-12-21

1. Grow the existing Projects; no new asset kind.
2. Built-in templates: Software delivery and Research, plus Empty, from which people shape their own templates with any Atlas content; rules are optional.
3. The project area is one page with three views (Home, Plan, Review); Specs, Research, Mockups and Decisions are ordinary folders.
4. Views come with parts: Home always; Plan and Review only when the project holds the part that feeds them.
5. Project pages show the latest version of embedded parts, with a marker and an "as approved" switch; agents always get the approved version.
6. A small change to a part used by an approved spec keeps agents on the approved version and raises a re-approval card; it does not block them.
7. An export covers everything the person can read.
8. Atlas leads with two value props: reusable assets inside all other assets, and assets kept apart from models (no model inside, open text, self-hosted, any agent through MCP). Having no model inside is a strength, not a gap.

### Owner decisions, 2026-12-22

1. Create the roadmap items from the draft structure.
2. An agent may start an open export over MCP as its person and receives a short-lived download link; this relaxes the exclusion of 2026-11-12 for the open export only.

3. Build a small read-only version first: import a planning folder, see the map, timeline and research, refresh when files change. The other project items wait until it has been used on Atlas for two weeks (DG-634, DG-646, DG-647).
4. Keep every prototype in the repository.

### Open questions

Each question is now listed in the item it affects, under "To settle at the start".

Who re-approves a spec when a pinned part changes; whether decisions referenced from specs stay documents until table rows have versions; whether agents may read unapproved parts as context; whether permissions leave with an export; whether human numbers such as DG-12 become a project feature; whether clickable prototypes become Atlas content or stay links; whether to adopt the OKF v0.3 envelope before it has a release; whether the repository mirror carries comments and approvals; and renaming stage labels per template, which touches the shipped stage contract.
