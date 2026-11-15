---
type: "Roadmap Item"
title: "Every stored heading gets its comment id"
description: "The server gives every Markdown heading a {#id} on every write path (REST create and save, Markdown folder import, copy, starter seed), so a reader or publication viewer can comment on every section of any document."
tags: ["roadmap", "DG-317"]
timestamp: "2026-11-11T08:56:59Z"
status: "planned"
mcp: "n/a: server writes stay inside existing calls, no new capability"
---

# Every stored heading gets its comment id

## Goal

The server gives every Markdown heading a {#id} on every write path (REST create and save, Markdown folder import, copy, starter seed), so a reader or publication viewer can comment on every section of any document.

## Why it matters

Today only the browser editor's save, MCP writes and project releases add heading ids. The editor works around a missing id when an editor comments (src/comments/section-ids.ts), but a reader or a publication viewer cannot comment on an id-less section until someone with edit rights saves it. A finished implementation was parked on 2026-10-28 and archived at refs/archive/2026-11-03/wp/comments-heading-ids-server; it now conflicts with main. Found 2026-11-05 in the release-readiness branch audit.

## Milestones

- [ ] Confirm the gap on main: a document created over REST, imported from a Markdown folder, copied and seeded as a starter has headings without ids, and a reader cannot comment on those sections.
- [ ] Rebase or rebuild the parked change onto main: create, save, import, copy and starter seed add a {#id} to every heading without one, keep existing ids and all other bytes, and map refused-write diagnostics back to the sent text.
- [ ] Tests prove each write path stores ids, each failing without the fix; a hosted walk step shows a reader commenting on a section of an imported document.

## Linked research

- [RS-17](/Research/RS-17-collaboration-comments-history-reviews-views/topic.md)
