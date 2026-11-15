---
type: "Research Topic"
title: "Diagram kinds and layout families"
description: "Decide how Atlas supports several diagram kinds (architecture, marketecture, process, sequence, ERD, tree) on one file format, which layout algorithm each kind needs, how components and references work across kinds, how the create dialog lets a user choose a kind, and which catalog facets the new kinds need."
tags: ["research", "RS-08"]
timestamp: "2026-10-04T09:05:00Z"
status: "done"
---

# Diagram kinds and layout families

## Objective

Decide how Atlas supports several diagram kinds (architecture, marketecture, process, sequence, ERD, tree) on one file format, which layout algorithm each kind needs, how components and references work across kinds, how the create dialog lets a user choose a kind, and which catalog facets the new kinds need.

## Why now / what it feeds

The only authored kind is the ELK-layered architecture graph, so presales marketecture slides, HTTPS-style sequences, process flows and data models cannot be built, and the component library cannot act as the drill-down beneath an overview.

## Scope

**In:** Kind model and file format, layout engine registry and per-kind algorithms, cross-kind component references, create dialog, catalog facets, delivery phasing.

**Out:** Implementation, hosted platform work (internal V1), PPTX export, replacing ELK for the existing architecture kind.

## Deliverable

An accepted design proposal with candidate roadmap items.

* [2026-10-04-diagram-kinds-proposal.md](outputs/2026-10-04-diagram-kinds-proposal.md)

## Success criteria

The owner accepts the kind model, the layout family per kind, the create dialog concept and the catalog facets, and the candidate DG items can be allocated without reopening the design. Met on 2026-10-04: decisions recorded in the proposal §10; DG-91…DG-96 allocated.
