---
type: "Research Topic"
title: "Artifact type coverage: Claude, ChatGPT and Gemini against Atlas"
description: "Establish which asset types Claude, ChatGPT and Gemini can create, how each vendor stores, shows, shares and exports them, which of them Atlas can hold today, and what Atlas needs so that work made with any of the three has a home in it."
tags: ["research", "RS-44"]
timestamp: "2026-12-17T14:04:30Z"
status: "active"
---

# Artifact type coverage: Claude, ChatGPT and Gemini against Atlas

## Objective

Establish which asset types Claude, ChatGPT and Gemini can create, how each vendor stores, shows, shares and exports them, which of them Atlas can hold today, and what Atlas needs so that work made with any of the three has a home in it.

## Why now / what it feeds

Atlas is meant to be the shared artifact store for teams that use different models. Each vendor keeps its own store, so work made by one model cannot be shared or maintained by a colleague on another. The result decides which asset kinds are built next.

## Scope

**In:** Asset types a person can create in the Claude, ChatGPT and Gemini apps (Gemini Notebook included) as documented in December 2026; their storage, editing, sharing and export; the Atlas asset kinds, imports, embeds and exports at commit c82d733f84; the gap per type; a recommended order; a browser probe of showing interactive pages safely.

**Out:** Other vendors (Microsoft Copilot, Mistral, Perplexity and others), developer APIs and coding agents as products, vendor pricing, licence questions, application implementation, and allocating roadmap items.

## Deliverable

A decision paper with a coverage matrix, the gap per type and draft roadmap items, plus the probe as evidence.

## Success criteria

Every type a vendor documents is in the matrix with a source; every Atlas verdict names the code or contract it rests on; the owner can decide the open points without further research.

## Outputs

- [Pages always on theme](./outputs/2026-12-17-pages-always-on-theme.md): the owner's decision, what a page is now, and the test. Read this before the coverage paper.
- [Theme lock probe](./outputs/2026-12-17-theme-lock-probe.mjs): attempts to leave the theme, against the installed library.
- [Coverage paper](./outputs/2026-12-17-artifact-type-coverage.md): the matrix, the recommendation, the order and six decisions. Waits for the owner.
- [Browser probe](./outputs/2026-12-17-active-page-probe.mjs): how an interactive page can run inside Atlas without reaching it.
- [Vendor facts](./sources/2026-12-17-vendor-artifact-types.md), each with its evidence grade.
