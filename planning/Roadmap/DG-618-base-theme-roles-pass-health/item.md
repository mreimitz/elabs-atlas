---
type: "Roadmap Item"
title: "Base theme roles pass Health"
description: "Give the shipped Base theme ink-strong, surface-dark and accent-2 role values that pass the design system Health contrast pairs in both modes, so Base shows a clean Health block."
tags: ["roadmap", "DG-618"]
timestamp: "2026-12-19T20:27:06Z"
status: "planned"
mcp: "n/a: theme data values only, no new capability"
priority: "P2"
---

# Base theme roles pass Health

## Goal

Give the shipped Base theme ink-strong, surface-dark and accent-2 role values that pass the design system Health contrast pairs in both modes, so Base shows a clean Health block.

## Why it matters

DG-603 hosted check 2026-12-19: Health reports 28 of 52 contrast pairs failing for the built-in Base system, because its ink-strong and surface-dark are the same light blue and accent-2 is a CSS variable instead of a colour. Every organization starts from Base, so its first Health view must not fail.

## Milestones

- [ ] Base ink-strong, surface-dark and accent-2 hold resolvable colours that pass their Health pairs in light and dark
- [ ] Health for Base reports no failing pair; a unit test pins the shipped role values against the contrast pairs

## Linked research

- [RS-50](/Research/RS-50-design-system-first-class/topic.md)
