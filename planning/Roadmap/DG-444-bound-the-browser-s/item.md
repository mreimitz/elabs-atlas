---
type: "Roadmap Item"
title: "Bound the browser's front-matter reader"
description: "The browser reads a document's front matter and brand blocks only after holding the text to the YAML write bounds the server uses, so a hostile or oversized front matter never reaches the unbounded parser in the tab."
tags: ["roadmap", "DG-444"]
timestamp: "2026-11-23T13:40:20Z"
status: "planned"
mcp: "n/a: browser-only reader hardening, no hosted capability"
---

# Bound the browser's front-matter reader

## Goal

The browser reads a document's front matter and brand blocks only after holding the text to the YAML write bounds the server uses, so a hostile or oversized front matter never reaches the unbounded parser in the tab.

## Why it matters

DG-443 bounded every server reader of stored YAML; the browser's own front-matter reader (src/managed/document-front-matter.ts readYamlValue, used by brand-blocks.ts) still parses without the bounds and can freeze the tab on a stored document saved before DG-64.

## Milestones

- [ ] readYamlValue and the brand-block reader check the write bounds before parsing and treat a text past one as unreadable
- [ ] A unit test per bound shape fails without the check and passes with it

## Linked research

No linked research yet.
