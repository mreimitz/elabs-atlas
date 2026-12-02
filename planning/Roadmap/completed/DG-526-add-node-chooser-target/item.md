---
type: "Roadmap Item"
title: "Element edit: Add node chooser leaves out the open diagram and its includers"
description: "The element edit modal's add-node chooser opens with the open diagram as its document, so the search window it hands over to asks the reference search with that diagram as target and never offers the diagram itself or a document that includes it."
tags: ["roadmap", "DG-526"]
timestamp: "2026-12-02T12:24:33Z"
status: "done"
depends_on: ["DG-524"]
mcp: "n/a: browser chooser; the reference search already takes target, no API or MCP change"
release: "unscheduled"
---

# Element edit: Add node chooser leaves out the open diagram and its includers

## Goal

The element edit modal's add-node chooser opens with the open diagram as its document, so the search window it hands over to asks the reference search with that diagram as target and never offers the diagram itself or a document that includes it.

## Why it matters

The chooser opens with no document (selfId null), so the handed-over search sends no target: a person can add a node that names the open diagram or one of its includers, an include cycle the save then refuses. DG-524 fixed the same gap for the identity picker (Change…) and found this one.

## Milestones

- [x] The add-node chooser passes the open diagram's id; a rendered test shows the chooser's own reference search carries it as target and its recent list leaves the diagram out, with fail-without-fix proof
- [x] The walk step that adds a node (elementEditAddNodeWalk) checks that an including diagram is not offered while a free one with the same word is

## Linked research

- [RS-38](/Research/RS-38-search-part-index-ranking-objectives/topic.md)
