---
type: "Roadmap Item"
title: "Open-source split 2b: catalog seed and icon packs through the pack"
description: "Catalog seed files, icon packs, per-id icon overrides and the curation baseline are read through the pack; the server accepts any well-formed pack and names no organization, id prefix or icon path."
tags: ["roadmap", "DG-347"]
timestamp: "2026-11-14T03:54:52Z"
status: "done"
mcp: "n/a: existing catalog tools serve the same content from a new location; no new hosted capability"
---

# Open-source split 2b: catalog seed and icon packs through the pack

## Goal

Catalog seed files, icon packs, per-id icon overrides and the curation baseline are read through the pack; the server accepts any well-formed pack and names no organization, id prefix or icon path.

## Why it matters

Atlas becomes an open platform: a neutral repository (elabs-atlas) is the main place of development and the source repository becomes a fork that adds one organization pack. A fork changes theme and seed content only, never code (RS-30 plan, owner approval 2026-11-14). The catalog is the largest the organization-specific area and the server currently refuses a catalog that is not the organization's.

## Milestones

- [x] organization catalog files, icon folders and curation baseline live under pack/ with ids unchanged (qds-*, org/*, org-generic/*)
- [x] server/managed/curated-generic-catalog.mjs and the official-catalog modules check that a pack is well-formed instead of requiring qds- entries and org-generic/ icon paths
- [x] Icon pack registration and the illustration kit take organization packs from the pack manifest
- [x] No database migration depends on pack content
- [x] Acceptance check (plan section 6, phase 2): the app starts with the neutral pack and with the organization pack; catalog output with the organization pack equals the existing baselines

## Linked research

- [RS-30](/Research/RS-30-open-source-split/topic.md)
