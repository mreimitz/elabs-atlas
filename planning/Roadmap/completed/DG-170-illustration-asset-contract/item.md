---
type: "Roadmap Item"
title: "Illustration asset contract, validator and inline drawing"
description: "An uploaded SVG written to the illustration contract (tokens, two stroke weights, named parts, declared hover and slots, no scripts) passes the upload rules and is drawn inline with the page's colours; a plain SVG keeps the picture path."
tags: ["roadmap", "DG-170"]
timestamp: "2026-10-18T21:05:44Z"
status: "done"
---

# Illustration asset contract, validator and inline drawing

## Goal

An uploaded SVG written to the illustration contract (tokens, two stroke weights, named parts, declared hover and slots, no scripts) passes the upload rules and is drawn inline with the page's colours; a plain SVG keeps the picture path.

## Why it matters

Without the contract an uploaded figure cannot follow the page palette, the theme or print, and its parts cannot be addressed by hover, stories or slots.

## Milestones

- [x] The upload validator accepts data-part, data-role, data-hover, data-axis, data-slot and var(--token[, fallback]) for the six contract tokens and still refuses everything it refused before, with accepted and refused unit fixtures.
- [x] docs/illustration-standard.md states the contract and the design standard (tokens, stroke weights 1 and 1.5 px, parts, hover vocabulary, isometric camera).
- [x] A contract asset is drawn inline from a sanitised DOM with tokens resolved from the page theme (owner decision 2026-10-18: theme only, the same approved palette in every diagram style), print resolving to the design's palette; a plain SVG still draws through an image element.
- [x] The hosted walk uploads a contract asset and sees it drawn with the page's colours.

## Linked research

- [RS-15](/Research/RS-15-illustration-assets/topic.md)
