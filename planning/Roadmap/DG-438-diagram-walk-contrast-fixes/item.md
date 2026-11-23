---
type: "Roadmap Item"
title: "Diagram walk contrast fixes: selected node outline and field edges"
description: "The selected node's outline reads at 3:1 against the light canvas, and text fields' edges read at 3:1 in the light theme, so craftProofWalk and toolbarsWalk pass on main."
tags: ["roadmap", "DG-438"]
timestamp: "2026-11-23T07:50:11Z"
status: "planned"
mcp: "n/a: visual contrast fix, no hosted capability"
---

# Diagram walk contrast fixes: selected node outline and field edges

## Goal

The selected node's outline reads at 3:1 against the light canvas, and text fields' edges read at 3:1 in the light theme, so craftProofWalk and toolbarsWalk pass on main.

## Why it matters

Both walk steps fail reproducibly on main (supervisor proof 2026-11-23, a717fb40 and cf76de18); a failing walk check is a product bug.

## Milestones

- [ ] selected node outline meets 3:1 in light; craftProofWalk passes with --only
- [ ] light field edges meet 3:1; toolbarsWalk passes with --only

## Linked research

No linked research yet.
