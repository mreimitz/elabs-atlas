---
type: "Roadmap Item"
title: "Open-source split 2a: pack manifest, loader, theme and product wording"
description: "A pack/ folder with a versioned manifest, a schema-checked loader and the layering rule exists; theme, fonts, logo and product wording are read through it, with a neutral pack and the organization pack selectable at build and start."
tags: ["roadmap", "DG-346"]
timestamp: "2026-11-14T02:17:56Z"
status: "done"
mcp: "n/a: build-time and start-time configuration seam; no new hosted capability, MCP texts only take their wording from the pack"
---

# Open-source split 2a: pack manifest, loader, theme and product wording

## Goal

A pack/ folder with a versioned manifest, a schema-checked loader and the layering rule exists; theme, fonts, logo and product wording are read through it, with a neutral pack and the organization pack selectable at build and start.

## Why it matters

Atlas becomes an open platform: a neutral repository (elabs-atlas) is the main place of development and the source repository becomes a fork that adds one organization pack. A fork changes theme and seed content only, never code (RS-30 plan, owner approval 2026-11-14). The manifest and loader are the foundation every other pack part plugs into.

## Milestones

- [x] Pack contract: manifest schema with contract version, loader that refuses a malformed or too-old pack with a clear message, layering rule (base always loads, pack adds and overrides by id, never removes)
- [x] Theme, fonts and logo for the organization organization live under pack/ and are selected through the manifest; the neutral pack uses the neutral theme
- [x] Organization name and product wording (shell, settings, home, email text) come from the manifest; core code names no organization
- [x] Acceptance check (plan section 6, phase 2): the app starts with the neutral pack and with the organization pack; the hosted walk passes with the organization pack (supervisor proof)

## Linked research

- [RS-30](/Research/RS-30-open-source-split/topic.md)
