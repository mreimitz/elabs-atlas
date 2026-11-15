---
type: "Roadmap Item"
title: "Open-source split 4: neutral tests and fixtures"
description: "Fixtures and tests outside pack/ use base ids and neutral sample data; checks that only make sense for the organization content live in the pack and run when the organization pack is active."
tags: ["roadmap", "DG-351"]
timestamp: "2026-11-14T08:52:42Z"
status: "done"
mcp: "n/a: tests and fixtures only, no hosted capability"
---

# Open-source split 4: neutral tests and fixtures

## Goal

Fixtures and tests outside pack/ use base ids and neutral sample data; checks that only make sense for the organization content live in the pack and run when the organization pack is active.

## Why it matters

Atlas becomes an open platform: a neutral repository (elabs-atlas) is the main place of development and the source repository becomes a fork that adds one organization pack. A fork changes theme and seed content only, never code (RS-30 plan, owner approval 2026-11-14). The open repository must pass its own gate with no the organization content present.

## Milestones

- [x] Fixtures and tests outside pack/ reference base ids and neutral sample text only
- [x] the organization-only checks moved under pack/ and still run in this repository with the organization pack, with no assertion lost
- [x] Acceptance check (plan section 6, phase 4): the unit gate passes with the neutral pack alone

## Linked research

- [RS-30](/Research/RS-30-open-source-split/topic.md)
