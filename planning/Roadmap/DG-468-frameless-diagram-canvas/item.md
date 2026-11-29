---
type: "Roadmap Item"
title: "Frameless diagram canvas and one frame per embed"
description: "Architecture and marketecture diagrams take style.canvas: none, which draws no ground panel, border, radius or shadow, so regions and tiles sit on the host surface; and an embed never draws two frames: whenever the document draws its figure frame (plain or card), the embedded diagram drops its own ground panel inside it."
tags: ["roadmap", "DG-468"]
timestamp: "2026-11-29T10:05:00Z"
status: "active"
mcp: "in-item"
---

# Frameless diagram canvas and one frame per embed

## Goal

Architecture and marketecture diagrams take style.canvas: none, which draws no ground panel, border, radius or shadow, so regions and tiles sit on the host surface; and an embed never draws two frames: whenever the document draws its figure frame (plain or card), the embedded diagram drops its own ground panel inside it.

## Why it matters

Owner report 2026-11-29: style.canvas offers only default and dark, both of which draw a framed ground panel, so an author who switches dark to default still sees a panel and reads it as a change that did not reach the document.

## Milestones

- [ ] Dialect: canvas accepts none for architecture and marketecture in v0 and v1; the generated schema's canvas description says plainly that default draws a framed ground panel, dark a dark one, none none; other kinds refuse none with a diagnostic
- [ ] Drawing: canvas none draws no ground panel, border, radius or shadow in the diagram viewer, live view, published viewer and export; regions and tiles draw directly on the host surface in light and dark app themes
- [ ] One frame per embed (owner decision 2026-11-29, 'One frame everywhere'): an embed whose document frame is plain or card draws the diagram without its ground panel; with frame=none the diagram's own canvas is the only frame; the rule is written in the canvas key's description and docs/dialect-v1.md
- [ ] MCP: the guide's write rules for architecture and marketecture name canvas none and the one-frame rule; tool contract version bumped
- [ ] Browser proof: a marketecture diagram with canvas none, embedded with frame=none, renders with no panel around it in the diagram viewer and in the document (walk step with computed-style and screenshot checks)

## Linked research

- [RS-33](/Research/RS-33-document-reader/topic.md)

## Owner decisions

- 2026-11-29, "One frame everywhere": the owner's report asked both that an embed never draw two frames and that embeds without the new attributes look exactly as today. Today's default (the grey figure frame around the diagram's canvas panel) is two frames, so the two conflict. The owner chose one frame: whenever the document draws its frame, the diagram drops its ground panel inside it. Existing documents with embedded diagrams change accordingly; nothing else about them changes.
- Works with [DG-467](../DG-467-embed-frame-choice/item.md) (the `frame` attribute); built on one branch with it.
