---
type: "Roadmap Item"
title: "Story slide layout: stretching columns, middle tiles, region-fit diagrams"
description: "A story design's column utilities share height, u-middle centres a panel's content vertically, and an embedded diagram can fill its slide region; the story guide names fit=region and the corrected utilities."
tags: ["roadmap", "DG-464"]
timestamp: "2026-11-29T08:57:57Z"
status: "planned"
mcp: "in-item"
---

# Story slide layout: stretching columns, middle tiles, region-fit diagrams

## Goal

A story design's column utilities share height, u-middle centres a panel's content vertically, and an embedded diagram can fill its slide region; the story guide names fit=region and the corrected utilities.

## Why it matters

Deck authors work around three layout gaps with grids, nested rows and undersized diagrams (owner deck report 2026-11-29).

## Milestones

- [ ] u-col u-stretch hands its children an equal share of the height, as a u-grid already does
- [ ] u-middle on a panel (a flex column) centres its content vertically
- [ ] ::diagram{ref=… fit=region} scales the drawing to its region and drops the sheet frame, in the player, print and viewer

## Linked research

- [RS-37](/Research/RS-37-deck-rebuild-one-to/topic.md)
