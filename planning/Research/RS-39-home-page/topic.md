---
type: "Research Topic"
title: "Home page: resume, respond, discover"
description: "Replace the current hosted Home (hero, recent cards, nine library links, folder tiles) with a page that shows what the sidebar and search cannot: the work a person or their assistant touched last, what is waiting on them, what changed around them, and how to start, from one layout whose slots fill by what the person has (new user, returning author, reader)."
tags: ["research", "RS-39"]
timestamp: "2026-12-19T13:04:20Z"
status: "active"
---

# Home page: resume, respond, discover

## Objective

Replace the current hosted Home (hero, recent cards, nine library links, folder tiles) with a page that shows what the sidebar and search cannot: the work a person or their assistant touched last, what is waiting on them, what changed around them, and how to start, from one layout whose slots fill by what the person has (new user, returning author, reader).

## Why now / what it feeds

The owner reviewed Home on the production deployment on 2026-11-30, judged it not enterprise-ready, approved the new concept after three design rounds the same day and asked for the roadmap items.

## Scope

**In:** The hosted Home page: hero, slots and their order per person state, the hairline design elements, the reads the slots need (recents on the server, open items, changes since the last visit, latest and featured publications, published-work figures, pins, setup facts), their MCP reach, covers for documents and stories, quiet, loading, failed and narrow states.

**Out:** The sidebar, the Explorer, the search modal (RS-38), the inbox popover, Settings, statistics pages, a full activity feed, a product tour, application implementation, deployment, and any new colour, font size or shadow in the theme.

## Deliverable

A concept paper, a build specification with the map from the prototype's example values to theme tokens and existing components, a draft contract for the Home reads, an interactive prototype with state images, and roadmap items for the implementing agent.

## Success criteria

Every slot of the prototype has a rule saying when it shows, where its data comes from and which component draws it; every colour, type and spacing role in the prototype maps to a theme token or an existing utility; each roadmap item can be built without a design decision left open; the owner's rulings of 2026-11-30 are recorded.

## Outputs

- [Concept](./outputs/2026-11-30-home-concept.md): the findings, the rule, the person states, every slot, what is removed and the open points.
- [Build specification](./outputs/2026-11-30-home-build-spec.md): layout, the map from the prototype's example values to theme tokens and utilities, components, controls, states, acceptance.
- [Draft contract for the Home reads](./outputs/2026-11-30-contract-home-reads.md): recent, needs, since, featured and announcement, pins, setup facts, published work.
- [Interactive prototype](./outputs/home-prototype.md) (the HTML beside it), five states, an example light and an example dark theme; state images under `scripts/spikes/rs39/states/`.
- [Owner review notes](./notes/2026-11-30-owner-review-of-home.md).

The colours in the prototype and the state images are an example. The application takes every colour, type size, radius, shadow and line measure from the theme (owner ruling, 2026-11-30; build specification sections 2, 4 and 5).

## Roadmap allocation

Allocated on 2026-11-30 at the owner's request; creation is planning authorization, not implementation or release approval. Order and batches: [Home plan](../../Roadmap/plans/2026-11-30-home-plan.md).

- [DG-487](../../Roadmap/completed/DG-487-home-recent-on-server/item.md) Home reads: recent work kept on the server.
- [DG-488](../../Roadmap/completed/DG-488-home-needs-and-since/item.md) Home reads: what needs you and what changed since your last visit.
- [DG-489](../../Roadmap/completed/DG-489-home-page-frame/item.md) Home page: hero, slots and hairline seams.
- [DG-490](../../Roadmap/completed/DG-490-home-covers/item.md) Covers for documents and stories.
- [DG-491](../../Roadmap/completed/DG-491-home-new-user/item.md) Home for a new user: start here, examples and setup.
- [DG-492](../../Roadmap/completed/DG-492-home-reader/item.md) Home for a reader: featured lead, continue reading, products.
- [DG-493](../../Roadmap/completed/DG-493-home-pins/item.md) Pins: a person's own shortcuts on Home.
- [DG-494](../../Roadmap/completed/DG-494-home-featured-and-announcement/item.md) Featured publications and the announcement line on Home.
- [DG-495](../../Roadmap/completed/DG-495-home-published-work/item.md) Your published work on Home.
