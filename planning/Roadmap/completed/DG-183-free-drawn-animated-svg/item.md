---
type: "Roadmap Item"
title: "Free-drawn animated SVG illustrations"
description: "An illustration file can hold a freely drawn SVG (built with the kit primitives and the design standard) instead of building blocks, with per-part documentation and a walkthrough story over its parts; Atlas draws it fully interactive and animated (hover, scene float, draw-on, flowing lines, pulsing lights and the SVG's own animation code, within safety limits) in the canvas, the viewer, the export and documents, and an AI session creates one through the hosted MCP tools."
tags: ["roadmap", "DG-183"]
timestamp: "2026-10-20T11:52:29Z"
status: "done"
---

# Free-drawn animated SVG illustrations

## Goal

An illustration file can hold a freely drawn SVG (built with the kit primitives and the design standard) instead of building blocks, with per-part documentation and a walkthrough story over its parts; Atlas draws it fully interactive and animated (hover, scene float, draw-on, flowing lines, pulsing lights and the SVG's own animation code, within safety limits) in the canvas, the viewer, the export and documents, and an AI session creates one through the hosted MCP tools.

## Why it matters

Owner, 2026-10-20: illustrations must be freely designed as interactive, animated SVGs, not only composed from deterministic building blocks, and an AI session must be able to create a complete illustration document with an embedded SVG, a story walk path and documentation. This is mandatory now.

## Milestones

- [x] Dialect: an illustration file takes a root svg (a contract SVG source, instead of elements and arrows) and a parts map (title and documentation per data-part id); story targets, callouts and notes name those parts; unknown parts and contract errors are diagnostics with source positions; schema, completions and the editor guide updated; fixtures.
- [x] Drawing: the canvas, the published viewer, the export and a document embed draw the embedded SVG through the inline sanitiser and the runtime; a part's hover card shows its documentation; a walkthrough step holds and highlights its parts; both themes.
- [x] Safety: the hosted save routes and MCP writes refuse an illustration file whose SVG fails the contract, with the same validator as uploads; the contract admits the SVG's own animation (allow-listed SMIL animation elements and attributes, and keyframes scoped to the figure) and nothing that could run script, load a URL or style the page outside the figure; adversarial tests for each refusal.
- [x] Motion: declared draw-on at load, flowing lines and pulsing lights, played by the runtime; every motion, including the SVG's own, stops under reduced motion and in print (rest state).
- [x] Kit and skill: primitives emit the motion markers (flow on pipes and connectors, pulse on lights, draw-on order), a helper wraps a kit build into an illustration file with parts and story; the skill and gallery teach it; fixtures audit clean.
- [x] AI: the MCP kind guide and the diagram skill teach an illustration file with an embedded SVG, part documentation and a story; a test creates one through the hosted MCP tools, validates it and reads it back.
- [x] The hosted walk opens an SVG illustration file, plays its walkthrough, shows a part's documentation, and checks both themes; pnpm check and the hosted proof pass.

## Owner decisions (2026-10-20)

- The free-drawn SVG lives inside the illustration file (a root `svg` block), not in a new document type; the walkthrough, part documentation and hover cards live in the same file, and AI sessions create it with the existing diagram tools.
- Motion beyond hover and the scene float: draw-on at load, flowing lines and pulsing lights, played by Atlas; and the SVG's own animation code is allowed, which the owner chose knowing it widens the safe-SVG rule. It is admitted only within limits that cannot run script, load a URL, escape the figure or ignore reduced motion and print.
- This replaces the 2026-10-18 decision that illustrations "are not written in diagram YAML" for free-drawn figures; uploaded Image assets stay as they are.

## Linked research

- [RS-15](/Research/RS-15-illustration-assets/topic.md)
