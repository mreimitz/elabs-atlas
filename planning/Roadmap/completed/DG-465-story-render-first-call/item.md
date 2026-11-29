---
type: "Roadmap Item"
title: "Story render: first call answers, image links last their lifetime"
description: "story verb render answers on the first call with a cold renderer, and each imageUrl serves its picture repeatedly and concurrently for its whole stated lifetime."
tags: ["roadmap", "DG-465"]
timestamp: "2026-11-29T10:45:51Z"
status: "done"
mcp: "in-item"
---

# Story render: first call answers, image links last their lifetime

## Goal

story verb render answers on the first call with a cold renderer, and each imageUrl serves its picture repeatedly and concurrently for its whole stated lifetime.

## Why it matters

Agents see timed-out on almost every first render and broken images when a page loads several links (owner deck report 2026-11-29).

## Milestones

- [x] a cold first story verb render answers with renders instead of timed-out (in code and unit tests: a 45 s long-call budget; the check on the live render service moved to DG-456)
- [x] an imageUrl serves several and concurrent loads for its whole about-5-minute lifetime

## Linked research

- [RS-37](/Research/RS-37-deck-rebuild-one-to/topic.md)
