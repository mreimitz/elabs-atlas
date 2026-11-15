---
type: "Roadmap Item"
title: "Open-source split 6 rehearsal: neutral snapshot export"
description: "A script exports the neutral snapshot (no organization pack, no planning history, no docs/findings or docs/releases) into a given folder, and a rehearsal run proves the export is clean and self-sufficient."
tags: ["roadmap", "DG-353"]
timestamp: "2026-11-14T10:12:04Z"
status: "done"
mcp: "n/a: export script and rehearsal only, no hosted capability"
---

# Open-source split 6 rehearsal: neutral snapshot export

## Goal

A script exports the neutral snapshot (no organization pack, no planning history, no docs/findings or docs/releases) into a given folder, and a rehearsal run proves the export is clean and self-sufficient.

## Why it matters

Atlas becomes an open platform: a neutral repository (elabs-atlas) is the main place of development and the source repository becomes a fork that adds one organization pack. A fork changes theme and seed content only, never code (RS-30 plan, owner approval 2026-11-14). The real cut into elabs-atlas is done by another session; the rehearsal proves here, without writing to any other repository, that it will work.

## Milestones

- [x] Export script writes the neutral snapshot into a target folder outside any repository
- [x] On the export: forbidden-word check is empty, no file hash matches pack/<org>/curation/org-catalog-source-inventory.json, secrets scan is clean
- [x] On the export: install and pnpm gate pass
- [x] Handoff prompt for the real cut (phase 6) and the re-rooting (phase 7) written; nothing pushed, no other repository touched

## Linked research

- [RS-30](/Research/RS-30-open-source-split/topic.md)
