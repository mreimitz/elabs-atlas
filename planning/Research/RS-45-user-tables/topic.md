---
type: "Research Topic"
title: "User tables: the data layer under lists, polls, forms and calculations"
description: "Decide how Atlas stores and manages tables that people define themselves, whether an open-source product, the existing PostgreSQL or an automatic hidden layer carries them, and how every asset kind uses them."
tags: ["research", "RS-45"]
timestamp: "2026-12-18T18:46:52Z"
status: "active"
---

# User tables: the data layer under lists, polls, forms and calculations

## Objective

Decide how Atlas stores and manages tables that people define themselves, whether an open-source product, the existing PostgreSQL or an automatic hidden layer carries them, and how every asset kind uses them.

## Why now / what it feeds

RS-44 found spreadsheets, quizzes and pages with shared data missing. The owner pointed out on 2026-12-17 that lists, calculations, polls, feedback and forms all need one shared foundation, and that it should be settled before the new asset kinds.

## Scope

**In:** Open-source table products and spreadsheet engines; storage designs on PostgreSQL 16 with a benchmark; permissions, history, publishing, limits, backup and MCP for rows; automatic creation from assets; forms and polls; sealed pages writing rows.

**Out:** Connections to outside databases, automations and scripting, application implementation, licence advice, and allocating roadmap items.

## Deliverable

A decision paper with measured evidence, a draft contract and draft roadmap items.

## Success criteria

The owner can choose between adopting, building and hiding on evidence; the riskiest technical promises are tested on real PostgreSQL and in a real browser; the first slice is small enough to build next.

## Outputs

- **[Draft contract](./outputs/2026-12-18-contract.md)**: what a builder needs, from asset kinds to the delivery order, with its [schema](./outputs/2026-12-18-table-format.schema.json) and a [check of 15 fixtures](./outputs/2026-12-18-contract-check.mjs). Waits for the owner.
- **[One concept](./outputs/2026-12-17-one-concept.md)**: the current proposal. Editing in place, connected columns, one home, publishing that moves a table, rights, backend and scale, and the decisions the owner took on 2026-12-17. Read this one first; it replaces parts of the older papers below.
- **[Create window, templates and workbooks](./outputs/2026-12-17-create-templates-workbooks.md)**: how a table starts and how several become one package. Decided on 2026-12-17.
- **[Forms and polls](./outputs/2026-12-17-forms-and-polls.md)**: the form is published, the table stays closed. Decided on 2026-12-17.
- Round of 2026-12-18, waiting for the owner: [the published view and downloads](./outputs/2026-12-18-published-view-and-export.md), [teams working in one table](./outputs/2026-12-18-teams-working-together.md), [several links, formulas and colour](./outputs/2026-12-18-links-formulas-colour.md), [importing Excel workbooks](./outputs/2026-12-18-excel-import.md), and [short concepts for the remaining areas](./outputs/2026-12-18-remaining-areas.md).
- [Ten testers try to break it](./notes/2026-12-17-study-9-break-it.md): what broke, what was repaired, and what tables are worth to an assistant.
- [Script for a test with five people](./outputs/2026-12-17-user-test.md): ready, not done with people.
- [Can it compete with Airtable?](./outputs/2026-12-17-airtable-check.md): not as a replacement, yes as the one table that feeds every asset; six proposed additions and one bet. The bet, a document for every row, is accepted for after version one; three of the six additions go into version one, three into version two.
- Studies behind it: [links](./notes/2026-12-17-study-1-links.md), [scale](./notes/2026-12-17-study-2-scale.md), [governance](./notes/2026-12-17-study-3-governance.md), [experience](./notes/2026-12-17-study-4-experience.md), [market](./notes/2026-12-17-study-5-market.md), and an outsider's attempt to break it, [round one](./notes/2026-12-17-study-6-red-team.md) and [round two](./notes/2026-12-17-study-7-red-team-2.md). Last, [why the editor did not feel right](./notes/2026-12-17-study-8-design.md) and what changed.
- [Connected tables](./outputs/2026-12-17-connected-tables.md): one home, many uses; how charts, documents and tables own and reuse each other, with its [probe](./outputs/2026-12-17-connected-tables-probe.mjs).
- [Concept and verdict](./outputs/2026-12-17-user-tables-concept.md): the answer to adopt, build or hide, the draft contract, the order and six decisions. Waits for the owner.
- [Storage benchmark](./outputs/2026-12-17-table-storage-bench.mjs), [contract probe](./outputs/2026-12-17-table-contract-probe.mjs) and [page to table probe](./outputs/2026-12-17-page-to-table-probe.mjs): the evidence, each runnable against an empty database.
- [Market facts](./sources/2026-12-17-table-products-and-engines.md), each with its evidence grade.

Leads to [DG-582](/Roadmap/completed/DG-582-sharing-changes-turn-under-load/item.md), the repair of refused sharing changes, which comes before tables. Then [the user tables plan](/Roadmap/plans/2026-12-18-user-tables-plan.md): DG-583 to DG-595, created on 2026-12-18, and [DG-596](/Roadmap/completed/DG-596-formula-language/item.md), one formula language for all assets after the [engine research](./outputs/2026-12-18-formula-engines.md), with the [mockups](./outputs/mockups/index.md) and the [prototype](./outputs/prototype/index.md) they point to. Continues [RS-44](/Research/RS-44-artifact-type-coverage/topic.md).
