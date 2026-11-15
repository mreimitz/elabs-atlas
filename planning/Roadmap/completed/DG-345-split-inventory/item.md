---
type: "Roadmap Item"
title: "Open-source split 1: inventory of organization-specific files"
description: "Every tracked file that mentions the organization is classified as neutralize, move to pack, or the organization history in a checked-in list, and the file format (src/spec, schema/) is audited for real dependencies on the organization content."
tags: ["roadmap", "DG-345"]
timestamp: "2026-11-14T00:43:31Z"
status: "done"
mcp: "n/a: classification list and script only, no hosted capability"
---

# Open-source split 1: inventory of organization-specific files

## Goal

Every tracked file that mentions the organization is classified as neutralize, move to pack, or the organization history in a checked-in list, and the file format (src/spec, schema/) is audited for real dependencies on the organization content.

## Why it matters

Atlas becomes an open platform: a neutral repository (elabs-atlas) is the main place of development and the source repository becomes a fork that adds one organization pack. A fork changes theme and seed content only, never code (RS-30 plan, owner approval 2026-11-14). The inventory is the work list for every later phase and decides whether the pack seam needs a file-format change.

## Milestones

- [x] Audit of src/spec and schema/: each mention recorded as sample text or real format dependency; a real dependency is recorded in the RS-30 topic and the later items adjusted
- [x] Checked-in inventory list classifies every the organization-mentioning tracked file as neutralize, move-to-pack or history
- [x] A script regenerates the list and exits non-zero on any unclassified file; acceptance check (plan section 6, phase 1): the list covers all files, zero unclassified

## Linked research

- [RS-30](/Research/RS-30-open-source-split/topic.md)
