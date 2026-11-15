---
type: "Roadmap Item"
title: "Open-source split 2d: deploy parameters through the pack"
description: "Tenant, groups, registry, resource names and release task values are read from the pack's deploy parameters; infra and deploy scripts outside pack/ name no organization."
tags: ["roadmap", "DG-349"]
timestamp: "2026-11-14T03:54:12Z"
status: "done"
mcp: "n/a: deployment configuration only, no hosted capability"
---

# Open-source split 2d: deploy parameters through the pack

## Goal

Tenant, groups, registry, resource names and release task values are read from the pack's deploy parameters; infra and deploy scripts outside pack/ name no organization.

## Why it matters

Atlas becomes an open platform: a neutral repository (elabs-atlas) is the main place of development and the source repository becomes a fork that adds one organization pack. A fork changes theme and seed content only, never code (RS-30 plan, owner approval 2026-11-14). A fork must be able to release to its own environment by editing only its pack.

## Milestones

- [x] the organization deploy values (infra/azure parameter files, scripts/deploy settings, local sign-in setup) live under pack/; scripts read them from there
- [x] Release and deploy scripts produce the same resolved values as today with the organization pack (compared without contacting Azure)
- [x] Acceptance check (plan section 6, phase 2): the app starts with the neutral pack and with the organization pack; no release is made as part of this item

## Linked research

- [RS-30](/Research/RS-30-open-source-split/topic.md)
