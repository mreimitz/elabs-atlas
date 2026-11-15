---
type: "Roadmap Item"
title: "Bounded YAML reader for every caller"
description: "One iterative, work-budgeted, cycle-safe YAML walk in parseArchYaml, used by the compile, MCP, viewer and editor, that reports a positioned issue instead of throwing on self-referencing or exploding aliases."
tags: ["roadmap", "DG-98"]
timestamp: "2026-10-26T14:36:32Z"
status: "done"
---

# Bounded YAML reader for every caller

## Goal

One iterative, work-budgeted, cycle-safe YAML walk in parseArchYaml, used by the compile, MCP, viewer and editor, that reports a positioned issue instead of throwing on self-referencing or exploding aliases.

## Why it matters

Today a valid diagram file with a self-referencing YAML alias overflows the stack in the checker, and alias fan-out can freeze it for seconds, on every diagram kind and every surface (editor, local MCP, published viewer). Pre-existing on main; reproduced during the DG-96 P1 and P1d reviews (planning/Roadmap/completed/DG-96-tree-kind/log.md, entries 'P1 merged' and 'P1d not merged').

## Milestones

- [x] Reproduce the self-referencing alias, alias fan-out, key-defined alias chain and large-anchor cases as failing tests against every caller.
- [x] Replace the recursive strict and tolerant walks with one iterative walk with an alias-entry and visited-node budget and cycle detection, reporting a yaml issue instead of throwing; existing compile, managed and layout baselines unchanged.
- [x] Route the editor endpoint metadata through the same walk so tree completions match the compile on valid alias-using files, and fold in the DG-96 P1d leftovers (defensive resolveTree, source/text check, pure idBase).

## Linked research

No linked research yet.
