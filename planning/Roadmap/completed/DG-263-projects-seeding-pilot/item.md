---
type: "Roadmap Item"
title: "Projects seeding and pilot: Atlas as the first project"
description: "A fresh tenant shows Atlas itself as the first project (logo, about, screenshots, releases from CHANGELOG.md, links to the repository and the hosted instance) and nothing else (owner decision 2026-10-26 11:05); the owner reviews the board and the pages for fidelity and design."
tags: ["roadmap", "DG-263"]
timestamp: "2026-10-27T08:30:25Z"
status: "done"
depends_on: ["DG-261", "DG-262"]
---

# Projects seeding and pilot: Atlas as the first project

## Goal

A fresh tenant shows Atlas itself as the first project (logo, about, screenshots, releases from CHANGELOG.md, links to the repository and the hosted instance) and nothing else (owner decision 2026-10-26 11:05); the owner reviews the board and the pages for fidelity and design.

## Why it matters

RS-23: the board is judged by its cards; a realistic first project proves the design and the release-notes import.

## Milestones

- [x] Starter group `projects` (`STARTER_GROUP_SLOTS`): the Atlas project with logo, about, screenshots, links and a releases document generated from `CHANGELOG.md` at build time; no further starter projects (owner decision 2026-10-26)
- [x] Owner review of the board and the pages for design fidelity against the concept board; findings fixed in the item (moves to DG-123 when the other milestones are met)
- [x] Gates: the starter-content integration test, `pnpm gate --full`, the hosted walk over the seeded board

## Acceptance criteria

Taken from the [contract](../../../Research/RS-23-projects-area/outputs/contract.md) (it wins over the [concept](../../../Research/RS-23-projects-area/outputs/2026-10-26-projects-area-concept.md)); the board `concept-board.html` beside the concept draws the screens; the [reuse spikes](../../../Research/RS-23-projects-area/notes/2026-10-26-reuse-spikes.md) name the modules to extend.

- The Atlas releases document is generated from `CHANGELOG.md` into the contract §6 grammar and renders every entry.

- A fresh tenant's board shows the Atlas project with cover, tags and releases; an existing tenant receives it once.
- The owner records the fidelity review in the item's log.

## Linked research

- [RS-23](/Research/RS-23-projects-area/topic.md)
