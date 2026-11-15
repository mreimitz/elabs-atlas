---
type: "Roadmap Item"
title: "Document chart comments name their chart"
description: "A comment on a chart in a document stays on that chart when its section holds two or more charts."
tags: ["roadmap", "DG-268"]
timestamp: "2026-11-11T08:56:59Z"
status: "active"
mcp: "n/a: fix to comment identity, no new capability"
---

# Document chart comments name their chart

## Goal

A comment on a chart in a document stays on that chart when its section holds two or more charts.

## Why it matters

A chart anchor in a document names its section, series and category but not the chart, so with two charts in one section a comment can resolve to the wrong chart. The owner deferred this from document comments on 2026-10-27.

## Milestones

- [ ] Chart anchors carry the chart's own id and re-anchor by it, with older anchors still resolving.
- [ ] Database and browser proof with two charts in one section.

## Linked research

- [RS-17](/Research/RS-17-collaboration-comments-history-reviews-views/topic.md)
