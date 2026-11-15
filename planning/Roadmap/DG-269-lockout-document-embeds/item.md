---
type: "Roadmap Item"
title: "Lockout warning for documents and images that embed a part"
description: "The lockout warning of a move or a narrower folder access list also counts Markdown documents that embed a diagram or component, and image targets, so their readers are not locked out without a warning."
tags: ["roadmap", "DG-269"]
timestamp: "2026-11-11T08:56:59Z"
status: "planned"
mcp: "n/a: warning on existing folder moves, no new capability"
---

# Lockout warning for documents and images that embed a part

## Goal

The lockout warning of a move or a narrower folder access list also counts Markdown documents that embed a diagram or component, and image targets, so their readers are not locked out without a warning.

## Why it matters

DG-132 checks only diagrams and components that pin a moved part. A document that embeds the part becomes unreadable in the same way, and its readers get no warning. Owner decision 2026-10-27: not now, logged as a follow-up.

## Milestones

- [ ] Server: count document embeds and image targets in the lockout decision, with negative-security tests
- [ ] Proof: a DB case where a document's reader loses an embedded part warns, with fail-without-fix proof

## Linked research

- [RS-07](/Research/RS-07-hosted-platform-architecture/topic.md)
