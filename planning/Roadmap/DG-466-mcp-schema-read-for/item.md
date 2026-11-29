---
type: "Roadmap Item"
title: "MCP schema read for story designs"
description: "An MCP client reads the story-design (story template) schema, every key with its meaning, before drafting a design with story_template_write."
tags: ["roadmap", "DG-466"]
timestamp: "2026-11-29T08:58:00Z"
status: "planned"
mcp: "in-item"
---

# MCP schema read for story designs

## Goal

An MCP client reads the story-design (story template) schema, every key with its meaning, before drafting a design with story_template_write.

## Why it matters

story_template_write validates a design but nothing tells an agent which keys exist, so agents guess panels, outlines, looks and region weights (owner deck report 2026-11-29).

## Milestones

- [ ] a read-only MCP tool returns the story-design JSON Schema generated from the validator's own rules
- [ ] docs/managed-mcp.md row, skill reference and contract version bump

## Linked research

- [RS-37](/Research/RS-37-deck-rebuild-one-to/topic.md)
